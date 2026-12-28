'use strict';

/**
 * Times Travel CTV v6.11.34 (Thẻ 31 — Batch 2/2 Worker w2-ctv-requests-m04)
 * Comprehensive verification for M04.1, M04.2 & M04.3:
 *  1. M04.1: 3 independent atomic counters GIA/HT/BS in ops_counters (pilot & live), >9999 -> 10000,
 *     neverResetYearly, better_price -> GIA, urgent_support -> HT (preserving content), add_price -> BS,
 *     idempotencyKey in same Firestore Transaction (0 double-increment), legacy IDs hidden & shortCode synced into requestCode.
 *  2. M04.3 [4.4]: 100% disable auto-route HT->IT & BS->Product; CTV with supporter -> supporter, unassigned -> Founder.
 *  3. M04.3 Screens 1 & 2 (IMG_06..IMG_09): Header + 4 status tabs (no Thông tin gấp tab), red overdue-30m banner + Lọc from real createdAt,
 *     short codes GIA/HT/BS, Chi tiết expands without claiming, Nhận & phản hồi claims -> Bạn phụ trách + Đang xử lý + inline Screen 2,
 *     0 'hạng hạng phòng', block unresolved {...}, HT/BS free-form without 3 room buttons or Tạo booking,
 *     Trả lời preserves existing text, Gửi keeps Đang xử lý (+ Đánh dấu Đã xong), Đóng collapses without cancelling.
 *  4. M04.3 Screen 3 (IMG_10, IMG_11): Founder-only (0-DOM for Sales) Sửa kịch bản at BOTH header (works when list empty) & inline,
 *     3 template tabs, 4 cursor-insert variable chips, Lưu kịch bản -> saveCtvReplyTemplates.
 *  5. M04.2: Tạo booking lazy-loads OpsOrderDetailInlineEditor contract inline below card (no navigation, 0 TIMESBK until Save, reopens existing linkedOrderCode without duplicate).
 *  6. Hygiene: 0 Unicode Emoji, 0 External CDN across all 3 owned files.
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

function makeRsa(kid = 'kid-v61134-m04') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v61134-m04');

async function mintJwt(edgeAuth, { uid, email, name = '', role = 'ctv', isSuperAdmin = false }) {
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
      updateTime: '2026-12-28T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-m04-token', expires_in: 3600 }), { status: 200 });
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
        if (readMap && !readMap.has(rel)) readMap.set(rel, versions.get(rel) || 0);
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
            return new Response(JSON.stringify({ error: { code: 409, status: 'ABORTED' } }), { status: 409 });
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
    SESSION_HMAC_SECRET: 'm04-sess-secret',
    TT_SEC_KV: kv,
    OPS_GMAIL_SEND_MODE: 'preview_only'
  };
}

function withDom(fn, width = 1280) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 900 });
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

test('T31-M04 [TC01] submit-ticket.js: 3 independent atomic counters GIA/HT/BS (>9999 -> 10000, better_price -> GIA, urgent_support -> HT, idempotencyKey no dup)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/sales1@timestravel.vn', { email: 'sales1@timestravel.vn', name: 'Sales Một', active: true, branchCode: 'VPĐN' });

  const ctvTok = await mintJwt(edgeAuth, { uid: 'uid-ctv-m04', email: 'ctv.m04@gmail.com', name: 'CTV Kiều Giang', role: 'ctv' });

  const post = (payload, ip) => submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctvTok}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher
  });

  // 1. GIA counter: booking request -> GIA0001
  const rGia1 = await (await post({
    isPilotTest: true,
    clientRequestId: 'ORD_UUID_0001_RAW',
    hotelName: 'Hoi An Marriott Resort & Spa',
    assignedSalesEmail: 'sales1@timestravel.vn'
  }, '198.51.100.1')).json();
  assert.equal(rGia1.ok, true);
  assert.equal(rGia1.shortCode, 'GIA0001');
  assert.equal(rGia1.requestCode, 'GIA0001');
  assert.equal(rGia1.legacyRequestId, 'ORD_UUID_0001_RAW');
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_pilot_GIA').currentSeq, 1);
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_pilot_GIA').neverResetYearly, true);

  // Replay with SAME idempotencyKey MUST NOT increment counter!
  const rGia1Replay = await (await post({
    isPilotTest: true,
    clientRequestId: 'ORD_UUID_0001_RAW',
    hotelName: 'Hoi An Marriott Resort & Spa',
    assignedSalesEmail: 'sales1@timestravel.vn'
  }, '198.51.100.1')).json();
  assert.equal(rGia1Replay.ok, true);
  assert.equal(rGia1Replay.idempotentReplay, true);
  assert.equal(rGia1Replay.shortCode, 'GIA0001');
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_pilot_GIA').currentSeq, 1);

  // 2. better_price via submit_support_intake -> allocates GIA0002 (same GIA sequence!)
  const rBetter = await (await post({
    action: 'submit_support_intake',
    typeId: 'better_price',
    idempotencyKey: 'idem_better_price_1',
    title: 'Tìm giá tốt hơn Shilla',
    message: 'Khách cần giá tốt hơn cho 3 phòng',
    assignedSalesEmail: 'sales1@timestravel.vn'
  }, '198.51.100.2')).json();
  assert.equal(rBetter.ok, true);
  assert.equal(rBetter.shortPrefix, 'GIA');
  assert.equal(rBetter.shortCode, 'GIA0002');
  assert.equal(rBetter.requestCode, 'GIA0002');
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_pilot_GIA').currentSeq, 2);

  // Replay better_price with same idempotencyKey -> stays GIA0002!
  const rBetterReplay = await (await post({
    action: 'submit_support_intake',
    typeId: 'better_price',
    idempotencyKey: 'idem_better_price_1',
    title: 'Tìm giá tốt hơn Shilla',
    message: 'Khách cần giá tốt hơn cho 3 phòng',
    assignedSalesEmail: 'sales1@timestravel.vn'
  }, '198.51.100.2')).json();
  assert.equal(rBetterReplay.idempotentReplay, true);
  assert.equal(rBetterReplay.shortCode, 'GIA0002');
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_pilot_GIA').currentSeq, 2);

  // 3. urgent_support -> merged into HT counter (HT0001) preserving urgent content!
  const rUrgent = await (await post({
    action: 'submit_support_intake',
    requestType: 'urgent_support',
    priority: 'urgent',
    idempotencyKey: 'idem_urgent_ht_1',
    title: 'Khách check-in sớm cần hỗ trợ gấp',
    message: 'Khách đến lúc 11h cần nhận phòng trước'
  }, '198.51.100.3')).json();
  assert.equal(rUrgent.ok, true);
  assert.equal(rUrgent.shortPrefix, 'HT');
  assert.equal(rUrgent.shortCode, 'HT0001');
  assert.equal(rUrgent.requestCode, 'HT0001');
  const savedUrgent = db.getDoc(`portal_support_requests/${rUrgent.requestId}`);
  assert.equal(savedUrgent.message, 'Khách đến lúc 11h cần nhận phòng trước');
  assert.equal(savedUrgent.priority, 'urgent');
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_pilot_HT').currentSeq, 1);

  // 4. add_price -> independent BS counter (BS0001)
  const rBs = await (await post({
    action: 'submit_support_intake',
    typeId: 'add_price',
    idempotencyKey: 'idem_bs_1',
    title: 'Bổ sung bảng giá Wyndham',
    message: 'Nhờ bổ sung bảng giá 2027'
  }, '198.51.100.4')).json();
  assert.equal(rBs.ok, true);
  assert.equal(rBs.shortPrefix, 'BS');
  assert.equal(rBs.shortCode, 'BS0001');
  assert.equal(rBs.requestCode, 'BS0001');
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_pilot_BS').currentSeq, 1);

  // 5. >9999 -> 10000 overflow check on Live counters (GIA10000, HT10000, BS10000)
  db.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  db.setDoc('ops_counters/ctv_req_seq_live_GIA', { counterId: 'ctv_req_seq_live_GIA', dataEnv: 'live', prefix: 'GIA', currentSeq: 9999 });
  db.setDoc('ops_counters/ctv_req_seq_live_HT', { counterId: 'ctv_req_seq_live_HT', dataEnv: 'live', prefix: 'HT', currentSeq: 9999 });
  db.setDoc('ops_counters/ctv_req_seq_live_BS', { counterId: 'ctv_req_seq_live_BS', dataEnv: 'live', prefix: 'BS', currentSeq: 9999 });

  const liveGia10k = await (await post({
    intent: 'CONFIRM_BOOKING',
    entryPoint: 'hotel',
    clientRequestId: 'ORD_LIVE_10K',
    hotelName: 'Furama Resort',
    ctvPhone: '0912345678'
  }, '198.51.100.5')).json();
  assert.equal(liveGia10k.shortCode, 'GIA10000');
  assert.equal(liveGia10k.requestCode, 'GIA10000');
  assert.equal(liveGia10k.legacyRequestId, 'ORD_LIVE_10K');

  const liveHt10k = await (await post({
    action: 'submit_support_intake',
    typeId: 'report_bug',
    idempotencyKey: 'idem_live_ht_10k',
    title: 'Không mở được album ảnh',
    message: 'Bấm vào ảnh không phóng to được'
  }, '198.51.100.6')).json();
  assert.equal(liveHt10k.shortCode, 'HT10000');

  const liveBs10k = await (await post({
    action: 'submit_support_intake',
    typeId: 'add_price',
    idempotencyKey: 'idem_live_bs_10k',
    title: 'Thêm KS mới',
    message: 'Cần thêm bảng giá Đà Lạt'
  }, '198.51.100.7')).json();
  assert.equal(liveBs10k.shortCode, 'BS10000');
});

test('T31-M04 [TC02] submit-ticket.js: 100% disable auto-route IT/Product — supporter gets assigned CTV, Founder gets unassigned CTV', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/supporter.hoa@timestravel.vn', { email: 'supporter.hoa@timestravel.vn', name: 'Ngọc Hoa', active: true });
  db.setDoc('portal_users/uid-ctv-assigned', { email: 'ctv.assigned@gmail.com', supporterEmail: 'supporter.hoa@timestravel.vn' });
  db.setDoc('portal_users/uid-ctv-unassigned', { email: 'ctv.unassigned@gmail.com' });

  const tokAssigned = await mintJwt(edgeAuth, { uid: 'uid-ctv-assigned', email: 'ctv.assigned@gmail.com', name: 'CTV Có Hỗ Trợ', role: 'ctv' });
  const tokUnassigned = await mintJwt(edgeAuth, { uid: 'uid-ctv-unassigned', email: 'ctv.unassigned@gmail.com', name: 'CTV Chưa Phân Công', role: 'ctv' });

  const postWith = (tok, payload, ip) => submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher
  });

  // 1. Assigned CTV sends web bug (HT) & add_price (BS) -> BOTH go to supporter.hoa@timestravel.vn (NEVER IT or Product!)
  const bugAssigned = await (await postWith(tokAssigned, {
    action: 'submit_support_intake',
    typeId: 'web_bug',
    title: 'Lỗi hiển thị album',
    message: 'Không mở được ảnh'
  }, '198.51.100.21')).json();
  assert.equal(bugAssigned.shortPrefix, 'HT');
  assert.equal(bugAssigned.ownerTeam, 'sales');
  assert.equal(bugAssigned.assignedOwnerEmail, 'supporter.hoa@timestravel.vn');
  assert.equal(bugAssigned.routedToFounder, false);
  assert.notEqual(bugAssigned.ownerTeam, 'web_admin');
  assert.equal(db.getDoc(`ops_notifications/${bugAssigned.notificationId}`).targetEmail, 'supporter.hoa@timestravel.vn');

  const bsAssigned = await (await postWith(tokAssigned, {
    action: 'submit_support_intake',
    typeId: 'add_price',
    title: 'Thêm bảng giá',
    message: 'Xin giá KS mới'
  }, '198.51.100.22')).json();
  assert.equal(bsAssigned.shortPrefix, 'BS');
  assert.equal(bsAssigned.ownerTeam, 'sales');
  assert.equal(bsAssigned.assignedOwnerEmail, 'supporter.hoa@timestravel.vn');
  assert.notEqual(bsAssigned.ownerTeam, 'product');
  assert.equal(db.getDoc(`ops_notifications/${bsAssigned.notificationId}`).targetEmail, 'supporter.hoa@timestravel.vn');

  // 2. Unassigned CTV sends web_bug (HT), add_price (BS), and booking (GIA) -> ALL default to Founder!
  const bugUnassigned = await (await postWith(tokUnassigned, {
    action: 'submit_support_intake',
    typeId: 'report_bug',
    title: 'Lỗi web',
    message: 'Nút bị chậm'
  }, '198.51.100.23')).json();
  assert.equal(bugUnassigned.ownerTeam, 'founder');
  assert.equal(bugUnassigned.routedToFounder, true);
  assert.equal(bugUnassigned.assignedOwnerEmail, 'book.timestravel@gmail.com');
  assert.equal(db.getDoc(`ops_notifications/${bugUnassigned.notificationId}`).targetEmail, 'book.timestravel@gmail.com');

  const bsUnassigned = await (await postWith(tokUnassigned, {
    action: 'submit_support_intake',
    typeId: 'add_price',
    title: 'Thêm bảng giá Phú Quốc',
    message: 'Nhờ thêm bảng giá'
  }, '198.51.100.24')).json();
  assert.equal(bsUnassigned.ownerTeam, 'founder');
  assert.equal(bsUnassigned.routedToFounder, true);
  assert.equal(bsUnassigned.assignedOwnerEmail, 'book.timestravel@gmail.com');
  assert.notEqual(bsUnassigned.ownerTeam, 'product');

  const giaUnassigned = await (await postWith(tokUnassigned, {
    isPilotTest: true,
    hotelName: 'Wyndham Hoi An',
    unassigned: true
  }, '198.51.100.25')).json();
  assert.equal(giaUnassigned.shortPrefix, 'GIA');
  assert.equal(giaUnassigned.ownerTeam, 'founder');
  assert.equal(giaUnassigned.routedToFounder, true);
  assert.equal(db.getDoc(`ops_notifications/${giaUnassigned.notificationId}`).targetEmail, 'book.timestravel@gmail.com');
  assert.equal(db.getDoc(`ops_notifications/${giaUnassigned.notificationId}`).targetRole, 'founder');
});

test('T31-M04 [TC03] OpsCtvRequestsView Screens 1 & 2 (IMG_06..IMG_09): 4 status tabs, red overdue banner, Chi tiết non-claim, Nhận & phản hồi inline, 0 hạng hạng phòng, Trả lời preserves text, Gửi keeps Đang xử lý', withDom(async (win, doc) => {
  const {
    renderOpsCtvRequestsView,
    sanitizeAndFillCtvReplyTemplate,
    CTV_QUICK_REPLY_TEMPLATES
  } = await importEsm('src', 'views', 'ops', 'OpsCtvRequestsView.js');

  // Unit check: anti-duplication 'hạng hạng phòng' & unresolved placeholder guard
  const clean1 = sanitizeAndFillCtvReplyTemplate(
    'Dạ, hạng {Hạng phòng} tại {Khách sạn} cho {Số khách} từ {Ngày ở} còn phòng.',
    { hotelName: 'Hoi An Marriott Resort & Spa', roomName: 'hạng phòng Deluxe', adults: 2, checkIn: '2027-01-08', checkOut: '2027-01-10' }
  );
  assert.equal(clean1.ok, true);
  assert.equal(/hạng\s+hạng\s+phòng/i.test(clean1.text), false, 'Must eliminate "hạng hạng phòng"');
  assert.ok(clean1.text.includes('Hoi An Marriott Resort & Spa'));
  assert.ok(clean1.text.includes('2 người lớn'));
  assert.ok(clean1.text.includes('08–10/01/2027'));

  const legacyTplText = CTV_QUICK_REPLY_TEMPLATES.booking_inquiry[0].buildText({
    hotelName: 'Marriott',
    roomName: 'hạng phòng Deluxe',
    adults: 2,
    checkIn: '2027-01-08',
    checkOut: '2027-01-10'
  });
  assert.equal(/hạng\s+hạng\s+phòng/i.test(legacyTplText), false);

  const missingVar = sanitizeAndFillCtvReplyTemplate(
    '{Khách sạn} còn phòng {Hạng phòng} cho {Số khách}.',
    { hotelName: 'Marriott', adults: 2 }
  );
  assert.equal(missingVar.ok, false);
  assert.deepEqual(missingVar.unresolvedTokens, ['{Hạng phòng}']);

  const nowMs = Date.UTC(2026, 11, 28, 7, 0, 0); // 14:00 VN
  const claimCalls = [];
  const replyCalls = [];
  const requests = [
    {
      requestId: 'ORD_0B483B49-B913-486F-AE27-DB0F005C4F69',
      shortCode: 'GIA0001',
      shortPrefix: 'GIA',
      requestCode: 'GIA0001',
      hotelName: 'Hoi An Marriott Resort & Spa 5 sao',
      roomName: 'Deluxe',
      checkIn: '2027-01-08',
      checkOut: '2027-01-10',
      adults: 2,
      ctvName: 'Kiều Giang',
      note: 'Nhờ kiểm tra phòng Deluxe cho 2 người lớn, 08–10/01/2027.',
      status: 'Mới nhận',
      createdAt: new Date(nowMs - 45 * 60_000).toISOString() // 45m ago -> overdue!
    },
    {
      requestId: 'TT-07B387',
      shortCode: 'HT0001',
      shortPrefix: 'HT',
      requestCode: 'HT0001',
      requestType: 'urgent_support',
      title: 'Không mở được album ảnh khách sạn',
      ctvName: 'CTV Minh Anh',
      note: 'Khách cần xem ảnh gấp',
      status: 'NEW',
      createdAt: new Date(nowMs - 10 * 60_000).toISOString() // 10m ago -> not overdue
    },
    {
      requestId: 'TT-07B388',
      shortCode: 'BS0001',
      shortPrefix: 'BS',
      requestCode: 'BS0001',
      typeId: 'add_price',
      title: 'Bổ sung bảng giá Wyndham',
      ctvName: 'CTV Lan',
      note: 'Cần giá quý 1/2027',
      status: 'NEW',
      createdAt: new Date(nowMs - 5 * 60_000).toISOString()
    }
  ];

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = renderOpsCtvRequestsView(host, {
    doc,
    nowMs,
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', staffRole: 'sales', isSales: true },
    requests,
    client: {
      async getCtvReplyTemplates() {
        return {
          ok: true,
          templates: {
            available: '{Khách sạn} còn phòng {Hạng phòng} cho {Số khách} từ {Ngày ở}. Anh/chị muốn giữ phòng thì phản hồi giúp em nhé.',
            sold_out: '{Khách sạn} hết phòng {Hạng phòng} từ {Ngày ở}.',
            changed: '{Khách sạn} có thay đổi cho {Hạng phòng}.'
          }
        };
      },
      async claimCtvRequest(payload) {
        claimCalls.push(payload);
        return { ok: true, claimedByEmail: 'sales1@timestravel.vn', claimedByName: 'Sales 1', status: 'Đang xử lý' };
      },
      async respondCtvRequest(payload) {
        replyCalls.push(payload);
        return { ok: true, status: payload.markDone ? 'Đã xong' : 'Đang xử lý' };
      }
    }
  });

  // 1. Header & 4 status tabs (NO Thông tin gấp tab!)
  assert.ok(host.querySelector('[data-ctv-header="1"]').textContent.includes('Yêu cầu CTV'));
  assert.equal(host.querySelectorAll('[data-ctv-status-tab]').length, 4);
  assert.equal(host.textContent.includes('Thông tin gấp'), false, 'Separate Thông tin gấp tab must be removed');
  assert.equal(host.querySelector('[data-ctv-unified-search="1"]').placeholder, 'Tìm mã, CTV, khách sạn');

  // 2. Short codes displayed (ORD_ / TT- hidden)
  const giaRow = host.querySelector('[data-ctv-request-id="ORD_0B483B49-B913-486F-AE27-DB0F005C4F69"]');
  assert.equal(giaRow.querySelector('[data-ctv-display-code]').textContent.trim(), 'GIA0001');
  assert.equal(giaRow.textContent.includes('ORD_0B483B49'), false);
  assert.equal(host.querySelector('[data-ctv-request-id="TT-07B387"] [data-ctv-display-code]').textContent.trim(), 'HT0001');
  assert.equal(host.querySelector('[data-ctv-request-id="TT-07B388"] [data-ctv-display-code]').textContent.trim(), 'BS0001');

  // 3. Red overdue 30m banner shows 1 overdue + Lọc filters down to 1 item
  const overdueBar = host.querySelector('[data-ctv-overdue-banner="1"]');
  assert.equal(overdueBar.hidden, false);
  assert.ok(overdueBar.textContent.includes('1 yêu cầu quá 30 phút'));
  overdueBar.querySelector('[data-action="filter-overdue-30m"]').click();
  assert.equal(host.querySelectorAll('[data-ctv-request-id]').length, 1);
  overdueBar.querySelector('[data-action="filter-overdue-30m"]').click();
  assert.equal(host.querySelectorAll('[data-ctv-request-id]').length, 3);

  // 4. Clicking Chi tiết expands read-only detail WITHOUT claiming!
  giaRow.querySelector('[data-action="toggle-expand-detail"]').click();
  assert.ok(host.querySelector('[data-ctv-expand-detail="ORD_0B483B49-B913-486F-AE27-DB0F005C4F69"]'));
  assert.equal(claimCalls.length, 0, 'Expanding Chi tiết must NEVER claim the request');

  // 5. Clicking Nhận & phản hồi claims -> Bạn phụ trách, Đang xử lý, overdue count drops to 0, opens Screen 2 inline!
  host.querySelector('[data-ctv-request-id="ORD_0B483B49-B913-486F-AE27-DB0F005C4F69"] [data-action="claim-ctv-request"]').click();
  await tick(40);
  assert.equal(claimCalls.length, 1);
  assert.equal(host.querySelector('[data-ctv-row-owner="ORD_0B483B49-B913-486F-AE27-DB0F005C4F69"]').textContent.trim(), 'Bạn phụ trách');
  assert.equal(host.querySelector('[data-ctv-row-status="ORD_0B483B49-B913-486F-AE27-DB0F005C4F69"]').textContent.trim(), 'Đang xử lý');
  assert.equal(host.querySelector('[data-ctv-overdue-banner="1"]').hidden, true, 'Overdue banner hides once overdue request is claimed');

  const panel = host.querySelector('[data-ctv-inline-reply-panel="ORD_0B483B49-B913-486F-AE27-DB0F005C4F69"]');
  assert.ok(panel, 'Screen 2 must expand inline below the row without page navigation');

  // 6. Selecting quick-reply template fills textarea ONLY (0 reply API calls yet!)
  panel.querySelector('[data-quick-outcome="sold_out"]').click();
  assert.equal(replyCalls.length, 0, 'Clicking template button must NOT auto-send');
  const ta1 = host.querySelector('[data-ctv-inline-reply-panel="ORD_0B483B49-B913-486F-AE27-DB0F005C4F69"] [data-field="publicReply"]');
  assert.ok(ta1.value.includes('Hoi An Marriott Resort & Spa 5 sao hết phòng Deluxe'));

  // 7. Clicking "Trả lời" PRESERVES existing text in textarea ([4.4])!
  const beforeReplyClickText = ta1.value;
  host.querySelector('[data-action="reply-edit-mode"]').click();
  assert.equal(ta1.value, beforeReplyClickText, 'Clicking Trả lời MUST preserve existing textarea content');

  // 8. Blocking send if unresolved {...} placeholder remains!
  ta1.value = 'Còn phòng {Hạng phòng chưa điền} nhé anh/chị';
  ta1.dispatchEvent(new win.Event('input', { bubbles: true }));
  host.querySelector('[data-action="submit-ctv-reply"]').click();
  await tick(20);
  assert.equal(replyCalls.length, 0, 'Must block sending when unresolved {...} token exists');
  assert.ok(host.querySelector('[data-ctv-reply-error="1"]'));

  // 9. Sending valid reply KEEPS status "Đang xử lý" (keepInProgress: true, markDone: false)!
  const ta2 = host.querySelector('[data-field="publicReply"]');
  ta2.value = 'Hoi An Marriott Resort & Spa còn phòng Deluxe cho 2 người lớn từ 08–10/01/2027.';
  ta2.dispatchEvent(new win.Event('input', { bubbles: true }));
  host.querySelector('[data-action="submit-ctv-reply"]').click();
  await tick(30);
  assert.equal(replyCalls.length, 1);
  assert.equal(replyCalls[0].markDone, false);
  assert.equal(replyCalls[0].keepInProgress, true);
  assert.equal(host.querySelector('[data-ctv-row-status="ORD_0B483B49-B913-486F-AE27-DB0F005C4F69"]').textContent.trim(), 'Đang xử lý');

  // 10. Clicking Đóng collapses Screen 2 without deleting/cancelling request (moves cleanly to Đang xử lý per v6.11.41)
  host.querySelector('[data-action="close-inline-reply"]').click();
  assert.equal(host.querySelector('[data-ctv-inline-reply-panel="ORD_0B483B49-B913-486F-AE27-DB0F005C4F69"]'), null);
  host.querySelector('[data-ctv-status-tab="in_progress"]').click();
  assert.ok(host.querySelector('[data-ctv-request-id="ORD_0B483B49-B913-486F-AE27-DB0F005C4F69"]'));
  host.querySelector('[data-ctv-status-tab="actionable"]').click();

  // 11. HT & BS rows open free-form Screen 2 with ZERO 3 room buttons and ZERO Tạo booking button!
  host.querySelector('[data-ctv-request-id="TT-07B387"] [data-action="claim-ctv-request"]').click();
  await tick(30);
  const htPanel = host.querySelector('[data-ctv-inline-reply-panel="TT-07B387"]');
  assert.ok(htPanel);
  assert.equal(htPanel.querySelector('[data-quick-outcome="available"]'), null, 'HT must NOT show 3 room buttons');
  assert.equal(htPanel.querySelector('[data-action="open-inline-booking"]'), null, 'HT must NOT show Tạo booking');

  handle.destroy();
}));

test('T31-M04 [TC04] OpsCtvRequestsView Screen 3 (IMG_10, IMG_11): Founder-ONLY Sửa kịch bản at BOTH header (works when list empty) & inline, Sales 0-DOM', withDom(async (win, doc) => {
  const { renderOpsCtvRequestsView } = await importEsm('src', 'views', 'ops', 'OpsCtvRequestsView.js');

  // 1. Sales -> 0-DOM for Sửa kịch bản everywhere
  const salesHost = doc.createElement('div');
  doc.body.appendChild(salesHost);
  const salesHandle = renderOpsCtvRequestsView(salesHost, {
    doc,
    statusFilter: 'in_progress',
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', staffRole: 'sales', isSales: true },
    requests: [{
      requestId: 'req_gia_s1',
      shortCode: 'GIA0001',
      shortPrefix: 'GIA',
      hotelName: 'Shilla Monogram',
      claimedByEmail: 'sales1@timestravel.vn',
      status: 'Đang xử lý',
      createdAt: '2026-12-28T05:00:00Z'
    }]
  });
  assert.equal(salesHost.querySelector('[data-action="open-template-editor-header"]'), null, 'Sales must have 0-DOM for header Sửa kịch bản');
  salesHost.querySelector('[data-action="open-inline-reply"]').click();
  assert.equal(salesHost.querySelector('[data-action="open-template-editor-inline"]'), null, 'Sales must have 0-DOM for inline Sửa kịch bản');
  assert.equal(salesHost.querySelector('[data-ctv-template-editor]'), null);
  salesHandle.destroy();

  // 2. Founder with EMPTY request list -> header Sửa kịch bản opens Screen 3, inserts variable chip at cursor, saves via saveCtvReplyTemplates!
  const savedPayloads = [];
  const founderHost = doc.createElement('div');
  doc.body.appendChild(founderHost);
  const founderHandle = renderOpsCtvRequestsView(founderHost, {
    doc,
    actor: { email: 'book.timestravel@gmail.com', name: 'Chị Linh', staffRole: 'super_admin', isSuperAdmin: true },
    requests: [], // EMPTY LIST!
    client: {
      async getCtvReplyTemplates() {
        return {
          ok: true,
          templates: {
            available: 'Còn phòng {Khách sạn}',
            sold_out: 'Hết phòng {Khách sạn}',
            changed: 'Có thay đổi {Khách sạn}'
          }
        };
      },
      async saveCtvReplyTemplates(templates) {
        savedPayloads.push(structuredClone(templates));
        return { ok: true, templates };
      }
    }
  });

  const hdrBtn = founderHost.querySelector('[data-action="open-template-editor-header"]');
  assert.ok(hdrBtn, 'Founder MUST see Sửa kịch bản button at page header even when list is empty');
  hdrBtn.click();
  await tick(25);

  const editor = founderHost.querySelector('[data-ctv-template-editor="header"]');
  assert.ok(editor);
  assert.equal(editor.querySelectorAll('[data-tpl-key]').length, 3);
  assert.deepEqual(
    Array.from(editor.querySelectorAll('[data-tpl-var]')).map((n) => n.getAttribute('data-tpl-var')),
    ['Khách sạn', 'Hạng phòng', 'Số khách', 'Ngày ở']
  );

  // Insert {Hạng phòng} at cursor position 10
  const ta = editor.querySelector('[data-field="templateContent"]');
  ta.value = 'Xác nhận:  tại {Khách sạn}';
  ta.selectionStart = 10;
  ta.selectionEnd = 10;
  editor.querySelector('[data-tpl-var="Hạng phòng"]').click();
  assert.equal(ta.value, 'Xác nhận: {Hạng phòng} tại {Khách sạn}');

  // Click Lưu kịch bản
  editor.querySelector('[data-action="save-template-editor"]').click();
  await tick(25);
  assert.equal(savedPayloads.length, 1);
  assert.equal(savedPayloads[0].available, 'Xác nhận: {Hạng phòng} tại {Khách sạn}');

  // 3. Founder also sees Sửa kịch bản Position 2 inside Screen 2 inline!
  founderHandle.update({
    statusFilter: 'in_progress',
    requests: [{
      requestId: 'req_gia_f1',
      shortCode: 'GIA0005',
      shortPrefix: 'GIA',
      hotelName: 'Furama Resort',
      claimedByEmail: 'book.timestravel@gmail.com',
      status: 'Đang xử lý',
      createdAt: '2026-12-28T05:00:00Z'
    }]
  });
  founderHost.querySelector('[data-action="open-inline-reply"]').click();
  const inlineBtn = founderHost.querySelector('[data-action="open-template-editor-inline"]');
  assert.ok(inlineBtn, 'Founder MUST also see Sửa kịch bản inside Screen 2');
  inlineBtn.click();
  assert.ok(founderHost.querySelector('[data-ctv-template-editor="inline"]'));

  founderHandle.destroy();
}));

test('T31-M04 [TC05] M04.2 Tạo booking inline: lazy-imports OpsOrderDetailInlineEditor below card, 0 TIMESBK until Save, reopens existing without duplicate', withDom(async (win, doc) => {
  const { renderOpsCtvRequestsView } = await importEsm('src', 'views', 'ops', 'OpsCtvRequestsView.js');

  let lazyLoadCount = 0;
  const mountedPropsHistory = [];
  const saveBookingCalls = [];
  let destroyedHandles = 0;

  const fakeInlineEditorMod = {
    mountOpsOrderDetailInlineEditor(container, props) {
      mountedPropsHistory.push(props);
      container.innerHTML = '';
      const box = doc.createElement('div');
      box.setAttribute('data-fake-m01-inline-editor', props.mode);
      const saveBtn = doc.createElement('button');
      saveBtn.type = 'button';
      saveBtn.setAttribute('data-fake-m01-save', '1');
      saveBtn.addEventListener('click', async () => {
        const res = await props.client.saveBookingFromCtvRequest(props.ctvRequest.requestId, {
          guestRepName: props.order.guestRepName,
          totalReceivable: props.order.totalReceivable
        });
        await props.onSaved(res);
      });
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.setAttribute('data-fake-m01-cancel', '1');
      cancelBtn.addEventListener('click', () => props.onCancel());
      box.append(saveBtn, cancelBtn);
      container.appendChild(box);
      return {
        destroy() { destroyedHandles += 1; container.innerHTML = ''; },
        getDirtyState() { return false; },
        setOrder() {}
      };
    }
  };

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = renderOpsCtvRequestsView(host, {
    doc,
    statusFilter: 'in_progress',
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', staffRole: 'sales', isSales: true },
    requests: [{
      requestId: 'req_m042_bk',
      shortCode: 'GIA0010',
      shortPrefix: 'GIA',
      hotelName: 'Wyndham Hoi An',
      roomName: 'Superior Room',
      checkIn: '2026-12-30',
      checkOut: '2027-01-01',
      adults: 2,
      ctvName: 'CTV Kiều Giang',
      guestRepName: 'Nguyễn Văn A',
      baseCtvTotal: 3800000,
      claimedByEmail: 'sales1@timestravel.vn',
      status: 'Đang xử lý',
      createdAt: '2026-12-28T06:00:00Z'
    }],
    loadInlineEditor: async () => {
      lazyLoadCount += 1;
      return fakeInlineEditorMod;
    },
    client: {
      async saveBookingFromCtvRequest(requestId, orderDraft) {
        saveBookingCalls.push({ requestId, orderDraft });
        return { ok: true, orderCode: 'TIMESBK2699', linkedOrderCode: 'TIMESBK2699' };
      },
      async getOrderDetail(orderCode) {
        return { ok: true, order: { orderCode, guestRepName: 'Nguyễn Văn A', totalReceivable: 3800000 }, items: [] };
      }
    }
  });

  // 0 KB before clicking Tạo booking
  assert.equal(lazyLoadCount, 0, 'Must NOT load OpsOrderDetailInlineEditor until Sales clicks Tạo booking');

  host.querySelector('[data-action="open-inline-reply"]').click();
  host.querySelector('[data-action="open-inline-booking"]').click();
  await tick(30);

  // Mounted inline right below card on same page; ZERO TIMESBK allocated yet!
  assert.equal(lazyLoadCount, 1);
  assert.equal(saveBookingCalls.length, 0, 'Opening Tạo booking MUST NOT allocate TIMESBK yet');
  assert.ok(host.querySelector('[data-ctv-inline-booking-host="req_m042_bk"]'));
  assert.ok(host.querySelector('[data-fake-m01-inline-editor="create_from_ctv_request"]'));
  assert.equal(mountedPropsHistory[0].mode, 'create_from_ctv_request');
  assert.equal(mountedPropsHistory[0].order.orderCode, '');
  assert.equal(mountedPropsHistory[0].order.guestRepName, 'Nguyễn Văn A');
  assert.equal(mountedPropsHistory[0].order.totalReceivable, 3800000);

  // Clicking Save allocates TIMESBK2699 via saveBookingFromCtvRequest!
  host.querySelector('[data-fake-m01-save="1"]').click();
  await tick(30);
  assert.equal(saveBookingCalls.length, 1);
  assert.equal(saveBookingCalls[0].requestId, 'req_m042_bk');

  // Close & reopen on SAME request -> opens mode 'edit_existing' with TIMESBK2699 (0 duplicate booking!)
  host.querySelector('[data-fake-m01-cancel="1"]').click();
  assert.equal(destroyedHandles, 1);
  host.querySelector('[data-action="open-inline-booking"]').click();
  await tick(30);
  assert.equal(mountedPropsHistory[1].mode, 'edit_existing');
  assert.equal(mountedPropsHistory[1].order.orderCode, 'TIMESBK2699');
  assert.equal(saveBookingCalls.length, 1, 'Reopening existing linked booking must NOT create duplicate');

  handle.destroy();
}));

test('T31-M04 [TC06] Policy Hygiene: Zero Unicode Emoji & Zero External CDN across all 3 owned files', () => {
  const ownedFiles = [
    'functions/api/submit-ticket.js',
    'src/views/ops/OpsCtvRequestsView.js',
    'tests/v61134_t31_b2_ctv_requests_m04.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readText(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Disallowed Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Disallowed External CDN found in ${rel}`);
  }
});
