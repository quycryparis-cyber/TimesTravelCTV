'use strict';

/**
 * Times Travel CTV v6.8.37 (Thẻ 20 Batch 3 — Worker b3-api-ctv-yc-bell)
 * Tests:
 *   1. YC000001 sequential allocation (Pilot ops_pilot_ctv_requests & Live portal_orders) vs TT-XXXXXX support intake + 3-way Bell
 *   2. Unified list_ctv_requests (actionable/all/pending/in_progress/done, yc_booking/support_feedback, search YC/TT/legacy, Sales RBAC, full CTV contact, exact isOverdue30m & counts)
 *   3. claim_ctv_request (claimOnly + CTV Bell + 409 lock) & respond_ctv_request 2-way reply separating publicReplies vs internalNotes + CTV Bell + list_my_pilot_requests strips internalNotes
 *   4. Concurrent convert_ctv_request atomic OCC transaction lock -> strictly 1 TIMESBK + 409 ALREADY_CONVERTED with linkedOrderCode + CTV Bell
 *   5. check_overdue_ctv_requests_30m Manager/Founder escalation Bell idempotency (0 spam)
 *   6. Zalo OTP Live Fail-Closed (503 ZALO_ZNS_NOT_CONFIGURED_ON_LIVE + exact VN message) vs Pilot isolation + ctv-register profileType / otpVerificationOrigin / legacy pre-OTP preservation
 *   7. Hygiene: Zero Emoji Unicode, Zero external CDN, Zero legacy domains across owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

function makeRsa(kid = 'kid-v6837-b3') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6837-b3');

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

/**
 * In-memory Firestore mock with real Optimistic Concurrency Control (OCC) for transactions:
 * tracks per-doc version numbers read inside each transaction and rejects :commit with 409 ABORTED
 * if any doc read by that transaction was mutated by a concurrent transaction before commit.
 */
function makeOccFirestore(edgeAuth, pubJwk) {
  const docs = new Map();
  const versions = new Map();
  const txReads = new Map();
  const idpUpdates = new Map();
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
      updateTime: '2026-12-24T09:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6837-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('identitytoolkit.googleapis.com/v1/') && url.includes('accounts:update')) {
      const b = JSON.parse(init.body || '{}');
      idpUpdates.set(b.localId, JSON.parse(b.customAttributes || '{}'));
      return new Response(JSON.stringify({ localId: b.localId }), { status: 200 });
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
      const seenPaths = new Set();
      for (const w of (body.writes || [])) {
        const target = w.delete || w.update?.name || '';
        const rel = target.startsWith(prefix) ? target.slice(prefix.length) : target;
        if (seenPaths.has(rel)) {
          return new Response(
            JSON.stringify({ error: { code: 400, message: `Multiple writes to same document ${rel}` } }),
            { status: 400 }
          );
        }
        seenPaths.add(rel);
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
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')) {
            documents.push(toDocPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segs.length === 2) {
        const rel = `${segs[0]}/${segs[1]}`;
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toDocPayload(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH' && segs.length === 2) {
        const rel = `${segs[0]}/${segs[1]}`;
        if (u.searchParams.get('currentDocument.exists') === 'false' && docs.has(rel)) {
          return new Response(JSON.stringify({ error: { code: 409, status: 'ALREADY_EXISTS' } }), { status: 409 });
        }
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
        const mask = u.searchParams.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(rel)) {
          const cur = structuredClone(docs.get(rel));
          for (const fp of mask) cur[fp] = parsed[fp];
          docs.set(rel, cur);
        } else {
          const prev = docs.has(rel) ? structuredClone(docs.get(rel)) : {};
          docs.set(rel, { ...prev, ...parsed });
        }
        versions.set(rel, (versions.get(rel) || 0) + 1);
        return new Response(JSON.stringify(toDocPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, idpUpdates, setDoc, getDoc, listCol, fetcher };
}

function makeEnv(kv = makeMockKv(), extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    SESSION_HMAC_SECRET: 'v6837-sess-secret',
    OTP_HMAC_SECRET: 'v6837-otp-secret',
    TT_SEC_KV: kv,
    OPS_GMAIL_SEND_MODE: 'preview_only',
    ...extra
  };
}

test('v6.8.37 [TC01] submit-ticket.js: sequential YC000001 allocation (Pilot & Live) vs TT-XXXXXX support intake + deterministic 3-way Bell', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv(makeMockKv());
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/salesa@timestravel.vn', { email: 'salesa@timestravel.vn', name: 'Sales A', branchCode: 'VPĐN', active: true });

  const ctvTok = await mintJwt(edgeAuth, { uid: 'u-ctv-1', email: 'ctv1@gmail.com', name: 'CTV Mot', role: 'ctv' });

  const post = (payload, ip = '198.51.100.11', extra = {}) => submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctvTok}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher,
    ...extra
  });

  // 1. Pilot sample requests allocate sequential GIA0001, GIA0002 via ops_counters/ctv_req_seq_pilot_GIA (Thẻ 31 M04.1/M04.3)
  const p1 = await (await post({
    isPilotTest: true,
    hotelName: 'Shilla Monogram',
    assignedSalesEmail: 'salesa@timestravel.vn',
    ctvPhone: '0912345678',
    ctvZalo: '0912345678'
  })).json();
  assert.equal(p1.ok, true);
  assert.equal(p1.requestCode, 'GIA0001');
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_pilot_GIA').currentSeq, 1);
  assert.equal(db.getDoc(`ops_notifications/${p1.notificationId}`).targetEmail, 'salesa@timestravel.vn');

  const p2 = await (await post({
    isPilotTest: true,
    hotelName: 'InterCon Danang',
    unassigned: true
  })).json();
  assert.equal(p2.ok, true);
  assert.equal(p2.requestCode, 'GIA0002');
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_pilot_GIA').currentSeq, 2);
  assert.equal(db.getDoc(`ops_notifications/${p2.notificationId}`).targetRole, 'founder');

  // 2. Support intake allocates BS0001 for add_price (Thẻ 31 M04.1)
  const sup = await (await post({
    action: 'submit_support_intake',
    typeId: 'add_price',
    title: 'Bo sung gia KS',
    message: 'Nho cap nhat gia 2027'
  })).json();
  assert.equal(sup.ok, true);
  assert.equal(sup.requestCode, 'BS0001');

  // 3. Live portal_orders allocates GIA0001 via ops_counters/ctv_req_seq_live_GIA & idempotent replay does NOT increment counter
  db.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  const liveBody = {
    intent: 'CONFIRM_BOOKING',
    entryPoint: 'hotel',
    clientRequestId: 'REQ_LEGACY_LIVE_01',
    hotelName: 'Pullman Danang',
    assignedSalesEmail: 'salesa@timestravel.vn',
    ctvPhone: '0912345678',
    totalVnd: 4500000
  };
  const l1 = await (await post({ ...liveBody, channel: 'web' }, '198.51.100.12')).json();
  assert.equal(l1.ok, true);
  assert.equal(l1.requestId, 'REQ_LEGACY_LIVE_01');
  assert.equal(l1.requestCode, 'GIA0001');
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_live_GIA').currentSeq, 1);

  // Replay on channel='zalo' keeps GIA0001 & counter stays 1, 0 duplicate bells
  const l2 = await (await post({ ...liveBody, channel: 'zalo' }, '198.51.100.12')).json();
  assert.equal(l2.ok, true);
  assert.equal(l2.idempotentReplay, true);
  assert.equal(l2.requestCode, 'GIA0001');
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_live_GIA').currentSeq, 1);

  const l3 = await (await post({
    intent: 'ROOM_INQUIRY',
    entryPoint: 'hotel',
    clientRequestId: 'REQ_LEGACY_LIVE_02',
    hotelName: 'Furama Resort',
    assignedSalesEmail: 'salesa@timestravel.vn',
    ctvPhone: '0912345678'
  }, '198.51.100.12')).json();
  assert.equal(l3.ok, true);
  assert.equal(l3.requestCode, 'GIA0002');
  assert.equal(db.getDoc('ops_counters/ctv_req_seq_live_GIA').currentSeq, 2);
});

test('v6.8.37 [TC02] ops-orders.js: unified list_ctv_requests search (YC/TT/legacy), Sales RBAC isolation, full CTV contact, exact isOverdue30m & counts', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv(makeMockKv());
  const baseNow = Date.UTC(2026, 11, 24, 10, 0, 0);

  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/salesa@timestravel.vn', { email: 'salesa@timestravel.vn', name: 'Sales A', staffRole: 'sales', branchCode: 'VPĐN', active: true });
  db.setDoc('portal_admins/salesb@timestravel.vn', { email: 'salesb@timestravel.vn', name: 'Sales B', staffRole: 'sales', branchCode: 'VPĐN', active: true });
  db.setDoc('portal_admins/mgr@timestravel.vn', { email: 'mgr@timestravel.vn', name: 'Manager DN', staffRole: 'manager', branchCode: 'VPĐN', active: true });

  // Seed 4 pilot records:
  // 1) Overdue 45m assigned to Sales A (YC000001)
  db.setDoc('ops_pilot_ctv_requests/PILOTREQ_LEGACY_01', {
    requestId: 'PILOTREQ_LEGACY_01',
    legacyRequestId: 'PILOTREQ_LEGACY_01',
    requestCode: 'YC000001',
    dataEnv: 'pilot',
    requestKind: 'CONFIRM_BOOKING',
    status: 'Mới nhận',
    hotelName: 'Shilla Monogram',
    ctvUid: 'uid-ctv-1',
    ctvName: 'Nguyen CTV A',
    ctvPhone: '0912345678',
    ctvZalo: '0912345678',
    ctvEmail: 'ctva@gmail.com',
    assignedSalesEmail: 'salesa@timestravel.vn',
    branchCode: 'VPĐN',
    createdAt: new Date(baseNow - 45 * 60_000).toISOString()
  });
  // 2) Fresh 10m unassigned (YC000002) - MUST be hidden from normal Sales, visible to Manager!
  db.setDoc('ops_pilot_ctv_requests/PILOTREQ_UNASSIGNED', {
    requestId: 'PILOTREQ_UNASSIGNED',
    requestCode: 'YC000002',
    dataEnv: 'pilot',
    requestKind: 'ROOM_INQUIRY',
    status: 'Chờ kiểm phòng',
    hotelName: 'VOCO Ma Belle',
    ctvName: 'Tran CTV Unassigned',
    ctvPhone: '0988111222',
    ctvZalo: '0988111222',
    ctvEmail: 'ctvu@gmail.com',
    assignedSalesEmail: '',
    branchCode: 'VPĐN',
    createdAt: new Date(baseNow - 10 * 60_000).toISOString()
  });
  // 3) Already done assigned to Sales A (YC000003)
  db.setDoc('ops_pilot_ctv_requests/PILOTREQ_DONE', {
    requestId: 'PILOTREQ_DONE',
    requestCode: 'YC000003',
    dataEnv: 'pilot',
    requestKind: 'CONFIRM_BOOKING',
    status: 'Hoàn thành',
    markedDone: true,
    linkedOrderCode: 'TIMESBK0126',
    hotelName: 'Hyatt Regency',
    ctvName: 'Le CTV Done',
    ctvPhone: '0909333444',
    ctvEmail: 'ctvd@gmail.com',
    assignedSalesEmail: 'salesa@timestravel.vn',
    branchCode: 'VPĐN',
    createdAt: new Date(baseNow - 90 * 60_000).toISOString()
  });
  // 4) Support ticket TT-654321 assigned to Sales A (overdue 35m)
  db.setDoc('portal_support_requests/TT-654321', {
    id: 'TT-654321',
    requestId: 'TT-654321',
    requestCode: 'TT-654321',
    category: 'support_feedback',
    dataEnv: 'pilot',
    status: 'NEW',
    title: 'Hoi chinh sach phu thu tre em',
    ctvName: 'Nguyen CTV A',
    ctvPhone: '0912345678',
    ctvZalo: '0912345678',
    ctvEmail: 'ctva@gmail.com',
    ownerTeam: 'sales',
    assignedOwnerEmail: 'salesa@timestravel.vn',
    branchCode: 'VPĐN',
    createdAt: new Date(baseNow - 35 * 60_000).toISOString()
  });

  const tokA = await mintJwt(edgeAuth, { uid: 'u-sa', email: 'salesa@timestravel.vn', name: 'Sales A', role: 'sales' });
  const tokB = await mintJwt(edgeAuth, { uid: 'u-sb', email: 'salesb@timestravel.vn', name: 'Sales B', role: 'sales' });
  const tokMgr = await mintJwt(edgeAuth, { uid: 'u-mgr', email: 'mgr@timestravel.vn', name: 'Manager DN', role: 'manager' });

  const call = (tok, payload) => ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher,
    nowMs: baseNow
  });

  // Sales A default unified -> statusFilter='actionable' -> sees YC000001 & TT-654321 (excludes DONE & UNASSIGNED)
  const listA = await (await call(tokA, { action: 'list_ctv_requests', unified: true })).json();
  assert.equal(listA.ok, true);
  assert.deepEqual(listA.items.map((x) => x.requestCode).sort(), ['TT-654321', 'YC000001']);
  assert.deepEqual(listA.requests.map((x) => x.requestCode).sort(), ['TT-654321', 'YC000001']);
  assert.deepEqual(listA.counts, {
    actionableCount: 2,
    unassignedCount: 0,
    overdue30mCount: 2,
    ycCount: 2,
    ttCount: 1,
    totalCount: 3
  });
  const yc1 = listA.items.find((x) => x.requestCode === 'YC000001');
  assert.equal(yc1.isOverdue30m, true);
  assert.equal(yc1.ctvName, 'Nguyen CTV A');
  assert.equal(yc1.ctvPhone, '0912345678');
  assert.equal(yc1.ctvZalo, '0912345678');
  assert.equal(yc1.ctvEmail, 'ctva@gmail.com');

  // Sales B sees 0 items (strict RBAC isolation: no Sales A, no unassigned!)
  const listB = await (await call(tokB, { action: 'list_ctv_requests', unified: true, statusFilter: 'all' })).json();
  assert.equal(listB.items.length, 0);
  assert.equal(listB.counts.totalCount, 0);

  // Manager sees unassigned + all 4 records
  const listMgr = await (await call(tokMgr, { action: 'list_ctv_requests', unified: true, statusFilter: 'all' })).json();
  assert.equal(listMgr.items.length, 4);
  assert.equal(listMgr.counts.unassignedCount, 1);
  assert.equal(listMgr.counts.actionableCount, 3);
  assert.equal(listMgr.counts.overdue30mCount, 2);
  assert.equal(listMgr.counts.ycCount, 3);
  assert.equal(listMgr.counts.ttCount, 1);
  const yc2 = listMgr.items.find((x) => x.requestCode === 'YC000002');
  assert.equal(yc2.isOverdue30m, false, '10m old request must NOT be marked overdue');

  // Unified search matches YC shorthand, TT without dash, and legacy ID
  const sYc = await (await call(tokMgr, { action: 'list_ctv_requests', unified: true, statusFilter: 'all', search: 'yc-1' })).json();
  assert.deepEqual(sYc.items.map((x) => x.requestCode), ['YC000001']);

  const sTt = await (await call(tokMgr, { action: 'list_ctv_requests', unified: true, statusFilter: 'all', q: 'tt654321' })).json();
  assert.deepEqual(sTt.items.map((x) => x.requestCode), ['TT-654321']);

  const sLegacy = await (await call(tokMgr, { action: 'list_ctv_requests', unified: true, statusFilter: 'all', search: 'PILOTREQ_LEGACY_01' })).json();
  assert.deepEqual(sLegacy.items.map((x) => x.requestCode), ['YC000001']);

  // Category filters: yc_booking vs support_feedback
  const catYc = await (await call(tokMgr, { action: 'list_ctv_requests', unified: true, statusFilter: 'all', category: 'yc_booking' })).json();
  assert.equal(catYc.items.length, 3);
  const catTt = await (await call(tokMgr, { action: 'list_ctv_requests', unified: true, statusFilter: 'all', category: 'support_feedback' })).json();
  assert.deepEqual(catTt.items.map((x) => x.requestCode), ['TT-654321']);
});

test('v6.8.37 [TC03] claim_ctv_request + respond_ctv_request 2-way reply separating publicReply vs internalNote + CTV Bell + CTV list hides internalNotes', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv(makeMockKv());

  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/salesa@timestravel.vn', { email: 'salesa@timestravel.vn', name: 'Sales A', staffRole: 'sales', branchCode: 'VPĐN', active: true });
  db.setDoc('portal_admins/salesb@timestravel.vn', { email: 'salesb@timestravel.vn', name: 'Sales B', staffRole: 'sales', branchCode: 'VPĐN', active: true });

  db.setDoc('ops_pilot_ctv_requests/PILOTREQ_2WAY', {
    requestId: 'PILOTREQ_2WAY',
    requestCode: 'YC000010',
    dataEnv: 'pilot',
    requestKind: 'CONFIRM_BOOKING',
    status: 'Mới nhận',
    hotelName: 'Silk Path',
    ctvUid: 'uid-ctv-2way',
    ctvEmail: 'ctv2way@gmail.com',
    ctvName: 'CTV 2 Chieu',
    assignedSalesEmail: '',
    createdAt: '2026-12-24T08:00:00Z'
  });

  const tokA = await mintJwt(edgeAuth, { uid: 'u-sa', email: 'salesa@timestravel.vn', name: 'Sales A', role: 'sales' });
  const tokB = await mintJwt(edgeAuth, { uid: 'u-sb', email: 'salesb@timestravel.vn', name: 'Sales B', role: 'sales' });
  const tokCtv = await mintJwt(edgeAuth, { uid: 'uid-ctv-2way', email: 'ctv2way@gmail.com', name: 'CTV 2 Chieu', role: 'ctv' });

  const callOrders = (tok, payload) => ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher
  });

  // 1. Sales A claims with claimOnly: true -> assigns Sales A + notifies CTV; Sales B gets 409
  const claimRes = await callOrders(tokA, { action: 'claim_ctv_request', requestId: 'YC000010', claimOnly: true });
  assert.equal(claimRes.status, 200);
  const claimJson = await claimRes.json();
  assert.equal(claimJson.ok, true);
  assert.equal(claimJson.requestId, 'PILOTREQ_2WAY');
  assert.equal(claimJson.requestCode, 'YC000010');
  assert.equal(claimJson.assignedSalesEmail, 'salesa@timestravel.vn');
  assert.equal(claimJson.ctvBellNotified, true);

  const claimConflict = await callOrders(tokB, { action: 'claim_ctv_request', requestId: 'PILOTREQ_2WAY', claimOnly: true });
  assert.equal(claimConflict.status, 409);

  // 2. Sales B cannot respond to Sales A's claimed request -> 403 FORBIDDEN
  const replyForbidden = await callOrders(tokB, {
    action: 'respond_ctv_request',
    requestId: 'PILOTREQ_2WAY',
    publicReply: 'Sales B khong duoc phep'
  });
  assert.equal(replyForbidden.status, 403);

  // 3. Sales A saves internalNote ONLY -> NO CTV Bell notification!
  const intOnly = await (await callOrders(tokA, {
    action: 'respond_ctv_request',
    requestId: 'PILOTREQ_2WAY',
    internalNote: 'Gia NET noi bo 2.000.000d - khong gui CTV'
  })).json();
  assert.equal(intOnly.ok, true);
  assert.equal(intOnly.publicReplySaved, false);
  assert.equal(intOnly.internalNoteSaved, true);
  assert.equal(intOnly.ctvBellNotified, false);

  // 4. Sales A saves publicReply + internalNote -> CTV Bell fires ONLY with publicReply
  const twoWay = await (await callOrders(tokA, {
    action: 'respond_ctv_request',
    requestId: 'PILOTREQ_2WAY',
    publicReply: 'Da kiem phong, con 2 phong Deluxe gia tot nhe anh/chi.',
    internalNote: 'Ghi chu noi bo: xin them uu dai NCC',
    markDone: false
  })).json();
  assert.equal(twoWay.ok, true);
  assert.equal(twoWay.requestCode, 'YC000010');
  assert.equal(twoWay.publicReplySaved, true);
  assert.equal(twoWay.internalNoteSaved, true);
  assert.equal(twoWay.ctvBellNotified, true);
  assert.equal(twoWay.publicReplies.length, 1);
  assert.equal(twoWay.internalNotes.length, 2);

  const ctvBell = db.getDoc(`ops_notifications/${twoWay.ctvNotificationId}`);
  assert.ok(ctvBell);
  assert.equal(opsSchema.isNotificationVisibleToCtv(ctvBell), true);
  assert.equal(ctvBell.audience, 'ctv');
  assert.equal(ctvBell.internalOnly, false);
  assert.ok(ctvBell.message.includes('Da kiem phong'));
  assert.equal(ctvBell.message.includes('noi bo'), false, 'CTV Bell must NEVER leak internalNote');

  // 5. CTV reading their own pilot requests via submit-ticket list_my_pilot_requests sees publicReplies and ZERO internalNotes!
  const ctvListRes = await submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokCtv}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list_my_pilot_requests' })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(ctvListRes.status, 200);
  const ctvListJson = await ctvListRes.json();
  assert.equal(ctvListJson.requests.length, 1);
  assert.equal(ctvListJson.requests[0].publicReplies.length, 1);
  assert.equal(ctvListJson.requests[0].internalNotes, undefined, 'CTV MUST NEVER receive internalNotes');
});

test('v6.8.37 [TC04] Concurrent convert_ctv_request produces strictly 1 TIMESBK + 409 ALREADY_CONVERTED with linkedOrderCode + CTV Bell', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv(makeMockKv());

  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/salesa@timestravel.vn', { email: 'salesa@timestravel.vn', name: 'Sales A', staffRole: 'sales', branchCode: 'VPĐN', active: true });
  db.setDoc('portal_admins/salesb@timestravel.vn', { email: 'salesb@timestravel.vn', name: 'Sales B', staffRole: 'sales', branchCode: 'VPĐN', active: true });

  db.setDoc('ops_pilot_ctv_requests/PILOTREQ_RACE', {
    requestId: 'PILOTREQ_RACE',
    requestCode: 'YC000055',
    dataEnv: 'pilot',
    requestKind: 'CONFIRM_BOOKING',
    status: 'Mới nhận',
    hotelName: 'Furama Villas',
    checkIn: '2027-04-01',
    checkOut: '2027-04-03',
    roomsCount: 1,
    guestRepName: 'Khach Race',
    ctvUid: 'uid-ctv-race',
    ctvEmail: 'ctvrace@gmail.com',
    ctvName: 'CTV Race',
    assignedSalesEmail: 'salesa@timestravel.vn',
    createdAt: '2026-12-24T08:00:00Z'
  });

  const tokA = await mintJwt(edgeAuth, { uid: 'u-sa', email: 'salesa@timestravel.vn', name: 'Sales A', role: 'sales' });
  const tokB = await mintJwt(edgeAuth, { uid: 'u-sb', email: 'salesb@timestravel.vn', name: 'Sales B', role: 'sales' });

  const invokeConvert = (tok) => ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'convert_ctv_request', requestId: 'PILOTREQ_RACE' })
    }),
    env,
    fetcher: db.fetcher
  });

  // Fire 2 concurrent Sales convert_ctv_request calls simultaneously!
  const [res1, res2] = await Promise.all([invokeConvert(tokA), invokeConvert(tokB)]);
  const [j1, j2] = await Promise.all([res1.json(), res2.json()]);

  const statuses = [res1.status, res2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409], `Expected [201, 409] under concurrent convert, got ${JSON.stringify([res1.status, res2.status])}`);

  const winner = res1.status === 201 ? j1 : j2;
  const loser = res1.status === 409 ? j1 : j2;

  assert.match(winner.orderCode, /^TIMESBK\d+/);
  assert.equal(winner.linkedOrderCode, winner.orderCode);
  assert.equal(winner.ctvBellNotified, true);
  assert.equal(loser.ok, false);
  assert.equal(loser.error, 'ALREADY_CONVERTED');
  assert.equal(loser.linkedOrderCode, winner.orderCode);

  // Double-click by the winning Sales ALSO returns 409 ALREADY_CONVERTED with winning linkedOrderCode
  const dblRes = await invokeConvert(tokA);
  assert.equal(dblRes.status, 409);
  const dblJson = await dblRes.json();
  assert.equal(dblJson.error, 'ALREADY_CONVERTED');
  assert.equal(dblJson.linkedOrderCode, winner.orderCode);

  // Strictly ONE ops_orders document created
  assert.equal(db.listCol('ops_orders').length, 1);

  // CTV Bell confirming booking conversion exists & is visible to CTV
  const convBell = db.getDoc(`ops_notifications/${winner.ctvNotificationId}`);
  assert.ok(convBell);
  assert.equal(opsSchema.isNotificationVisibleToCtv(convBell), true);
  assert.equal(convBell.orderCode, winner.orderCode);
});

test('v6.8.37 [TC05] check_overdue_ctv_requests_30m: Manager/Founder escalation Bell idempotency (0 spam on repeated runs)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv(makeMockKv());
  const nowMs = Date.UTC(2026, 11, 24, 11, 0, 0);

  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/salesa@timestravel.vn', { email: 'salesa@timestravel.vn', name: 'Sales A', staffRole: 'sales', branchCode: 'VPĐN', active: true });
  db.setDoc('portal_admins/mgrdn@timestravel.vn', { email: 'mgrdn@timestravel.vn', name: 'Manager DN', staffRole: 'manager', branchCode: 'VPĐN', active: true });
  db.setDoc('portal_admins/book.timestravel@gmail.com', { email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', active: true });

  // 1) Overdue 40m pending YC request
  db.setDoc('ops_pilot_ctv_requests/REQ_OVERDUE_1', {
    requestId: 'REQ_OVERDUE_1',
    requestCode: 'YC000091',
    dataEnv: 'pilot',
    requestKind: 'CONFIRM_BOOKING',
    status: 'Mới nhận',
    hotelName: 'Meliá Danang',
    ctvName: 'CTV Overdue',
    branchCode: 'VPĐN',
    createdAt: new Date(nowMs - 40 * 60_000).toISOString()
  });
  // 2) Fresh 15m pending YC request (must NOT escalate)
  db.setDoc('ops_pilot_ctv_requests/REQ_FRESH_2', {
    requestId: 'REQ_FRESH_2',
    requestCode: 'YC000092',
    dataEnv: 'pilot',
    requestKind: 'CONFIRM_BOOKING',
    status: 'Mới nhận',
    hotelName: 'Naman Retreat',
    ctvName: 'CTV Fresh',
    branchCode: 'VPĐN',
    createdAt: new Date(nowMs - 15 * 60_000).toISOString()
  });
  // 3) Responded 50m old request (must NOT escalate)
  db.setDoc('ops_pilot_ctv_requests/REQ_RESPONDED_3', {
    requestId: 'REQ_RESPONDED_3',
    requestCode: 'YC000093',
    dataEnv: 'pilot',
    requestKind: 'CONFIRM_BOOKING',
    status: 'Đang xử lý',
    publicReplies: [{ replyId: 'pub_1', body: 'Da nhan' }],
    branchCode: 'VPĐN',
    createdAt: new Date(nowMs - 50 * 60_000).toISOString()
  });

  const tokSales = await mintJwt(edgeAuth, { uid: 'u-sa', email: 'salesa@timestravel.vn', name: 'Sales A', role: 'sales' });

  const runSweep = () => ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokSales}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'check_overdue_ctv_requests_30m', nowMs })
    }),
    env,
    fetcher: db.fetcher
  });

  // First sweep notifies Manager DN + Founder (2 notifications)
  const r1 = await runSweep();
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.overdueCount, 1);
  assert.deepEqual(j1.overdueRequestCodes, ['YC000091']);
  assert.deepEqual(j1.notifiedManagerIds.sort(), ['book.timestravel@gmail.com', 'mgrdn@timestravel.vn']);
  assert.equal(j1.newlyNotifiedCount, 2);
  const notifCountAfterRun1 = db.listCol('ops_notifications').length;
  assert.equal(notifCountAfterRun1, 2);

  // Mark one notification read to prove replay does NOT overwrite/reset read state
  const firstNotif = db.listCol('ops_notifications')[0];
  db.setDoc(`ops_notifications/${firstNotif.id}`, { ...firstNotif.data, isRead: true });

  // Second & third sweep MUST be 100% idempotent (0 new notifications, 0 spam, read state preserved)
  const j2 = await (await runSweep()).json();
  assert.equal(j2.ok, true);
  assert.equal(j2.overdueCount, 1);
  assert.equal(j2.newlyNotifiedCount, 0);
  assert.deepEqual(j2.notifiedManagerIds, []);
  assert.equal(db.listCol('ops_notifications').length, notifCountAfterRun1);
  assert.equal(db.getDoc(`ops_notifications/${firstNotif.id}`).isRead, true);
});

test('v6.8.37 [TC06] Zalo OTP Live Fail-Closed (503 + exact VN message) vs Pilot isolation + ctv-register profileType / otpVerificationOrigin / legacy pre-OTP preservation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const otpMod = await importEsm('functions', 'api', 'ctv-otp.js');
  const regMod = await importEsm('functions', 'api', 'ctv-register.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  otpMod.clearOtpRamCacheForTest();

  const kv = makeMockKv();
  const db = makeOccFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const pilotEnv = makeEnv(kv, { DATA_ENV: 'pilot', APP_ENV: 'pilot' });
  const liveNoZnsEnv = makeEnv(kv, { DATA_ENV: 'live', APP_ENV: 'live', ZALO_ZNS_ACCESS_TOKEN: '' });

  // 1. Live without ZALO_ZNS_ACCESS_TOKEN -> strict 503 ZALO_ZNS_NOT_CONFIGURED_ON_LIVE with exact VN message
  const liveFail = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'send',
        email: 'live.fail@example.com',
        phone: '0912345678',
        channel: 'zalo_pilot_sim'
      })
    }),
    env: liveNoZnsEnv,
    nowMs: 1_771_000_000_000
  });
  assert.equal(liveFail.status, 503);
  const liveFailJson = await liveFail.json();
  assert.equal(liveFailJson.ok, false);
  assert.equal(liveFailJson.error, 'ZALO_ZNS_NOT_CONFIGURED_ON_LIVE');
  assert.equal(liveFailJson.message, 'Chưa cấu hình token Zalo ZNS trên Live — không thể gửi OTP thật');
  assert.equal(liveFailJson.pilotOtp, undefined);
  assert.equal(liveFailJson.fallbackToken, undefined);

  // 2. Pilot OTP simulation works cleanly, produces otpVerificationOrigin='zalo_pilot_sim'
  const sendPilot = await (await otpMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'send',
        email: 'ctv.ref7@example.com',
        phone: '0913111222',
        staffCode: 'SALES08',
        channel: 'zalo_pilot_sim'
      })
    }),
    env: pilotEnv,
    fetcher: db.fetcher,
    nowMs: 1_771_000_010_000
  })).json();
  assert.equal(sendPilot.ok, true);
  assert.equal(sendPilot.deliveryMode, 'PILOT_SIMULATED');

  const verifyPilot = await (await otpMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'verify',
        email: 'ctv.ref7@example.com',
        phone: '0913111222',
        otpCode: sendPilot.pilotOtp,
        otpChallengeToken: sendPilot.otpChallengeToken
      })
    }),
    env: pilotEnv,
    nowMs: 1_771_000_020_000
  })).json();
  assert.equal(verifyPilot.verified, true);
  assert.equal(verifyPilot.otpVerificationOrigin, 'zalo_pilot_sim');

  // 2b. Attempting to use Pilot-simulated OTP proof to register on Live MUST fail closed (503)!
  const jwtRef7 = await mintJwt(edgeAuth, { uid: 'uid-ref7', email: 'ctv.ref7@example.com', role: 'ctv' });
  const crossEnvBlock = await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwtRef7}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'CTV Cross Env',
        phone: '0913111222',
        staffCode: 'SALES08',
        otpProofToken: verifyPilot.otpProofToken
      })
    }),
    env: liveNoZnsEnv,
    fetcher: db.fetcher,
    nowMs: 1_771_000_025_000
  });
  assert.equal(crossEnvBlock.status, 503);
  assert.equal((await crossEnvBlock.json()).error, 'ZALO_ZNS_NOT_CONFIGURED_ON_LIVE');

  // 3. Valid 7-char referral + OTP on Pilot -> AUTO_APPROVED_REFERRAL + otpVerificationOrigin='zalo_pilot_sim'
  const regRef7 = await (await regMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwtRef7}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'CTV Referral 7',
        phone: '0913111222',
        staffCode: 'SALES08',
        otpProofToken: verifyPilot.otpProofToken
      })
    }),
    env: pilotEnv,
    fetcher: db.fetcher,
    nowMs: 1_771_000_030_000
  })).json();
  assert.equal(regRef7.ok, true);
  assert.equal(regRef7.approvalStatus, 'APPROVED');
  assert.equal(regRef7.profileType, 'AUTO_APPROVED_REFERRAL');
  assert.equal(regRef7.otpVerificationOrigin, 'zalo_pilot_sim');
  assert.equal(db.getDoc('portal_ctv_accounts/uid-ref7').profileType, 'AUTO_APPROVED_REFERRAL');

  // 4. No referral + valid Live ZNS OTP -> PENDING_APPROVAL + profileType='PENDING_APPROVAL_WITH_OTP' + otpVerificationOrigin='zalo_zns_live'
  const liveZnsEnv = makeEnv(kv, {
    DATA_ENV: 'live',
    APP_ENV: 'live',
    ZALO_ZNS_ACCESS_TOKEN: 'live-zns-token',
    ZALO_OTP_TEMPLATE_ID: 'tpl-zns-1'
  });
  let sentLiveOtp = '';
  const liveZnsFetcher = async (url, init = {}) => {
    if (String(url).includes('business.openapi.zalo.me/message/template')) {
      const b = JSON.parse(init.body || '{}');
      sentLiveOtp = String(b.template_data?.otp || '');
      return new Response(JSON.stringify({ error: 0, message: 'Success' }), { status: 200 });
    }
    return db.fetcher(url, init);
  };
  const sendLive = await (await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'send',
        email: 'ctv.live.noref@example.com',
        phone: '0914222333',
        channel: 'zalo'
      })
    }),
    env: liveZnsEnv,
    fetcher: liveZnsFetcher,
    nowMs: 1_771_000_040_000
  })).json();
  assert.equal(sendLive.ok, true);
  assert.equal(sendLive.pilotOtp, undefined);
  assert.match(sentLiveOtp, /^\d{6}$/);

  const verifyLive = await (await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'verify',
        email: 'ctv.live.noref@example.com',
        phone: '0914222333',
        otpCode: sentLiveOtp,
        otpChallengeToken: sendLive.otpChallengeToken
      })
    }),
    env: liveZnsEnv,
    nowMs: 1_771_000_050_000
  })).json();
  assert.equal(verifyLive.verified, true);
  assert.equal(verifyLive.otpVerificationOrigin, 'zalo_zns_live');

  const jwtNoRef = await mintJwt(edgeAuth, { uid: 'uid-live-noref', email: 'ctv.live.noref@example.com', role: 'ctv' });
  const regNoRef = await (await regMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwtNoRef}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'CTV Live No Ref',
        phone: '0914222333',
        staffCode: '',
        otpProofToken: verifyLive.otpProofToken
      })
    }),
    env: liveZnsEnv,
    fetcher: db.fetcher,
    nowMs: 1_771_000_060_000
  })).json();
  assert.equal(regNoRef.ok, true);
  assert.equal(regNoRef.approvalStatus, 'PENDING_APPROVAL');
  assert.equal(regNoRef.profileType, 'PENDING_APPROVAL_WITH_OTP');
  assert.equal(regNoRef.otpVerificationOrigin, 'zalo_zns_live');

  // 5. Legacy pre-OTP CTV profile retry NEVER overwrites/deletes legacy pre-OTP history!
  db.setDoc('portal_ctv_accounts/uid-legacy-1', {
    uid: 'uid-legacy-1',
    email: 'legacy.ctv@example.com',
    fullName: 'CTV Cu Truoc OTP',
    phone: '0915333444',
    ctvCode: 'CTV0088',
    approvalStatus: 'APPROVED',
    approvedBy: 'legacy_admin@timestravel.vn',
    approvedAt: '2025-06-01T00:00:00Z',
    legacyPreOtp: true,
    migratedFromLegacy: true,
    legacyHistory: [{ year: 2025, orders: 12 }],
    createdAt: '2025-05-01T00:00:00Z'
  });
  const sendLeg = await (await otpMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'send',
        email: 'legacy.ctv@example.com',
        phone: '0915333444',
        channel: 'zalo_pilot_sim'
      })
    }),
    env: pilotEnv,
    nowMs: 1_771_000_070_000
  })).json();
  const verLeg = await (await otpMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'verify',
        email: 'legacy.ctv@example.com',
        phone: '0915333444',
        otpCode: sendLeg.pilotOtp,
        otpChallengeToken: sendLeg.otpChallengeToken
      })
    }),
    env: pilotEnv,
    nowMs: 1_771_000_080_000
  })).json();
  const jwtLeg = await mintJwt(edgeAuth, { uid: 'uid-legacy-1', email: 'legacy.ctv@example.com', role: 'ctv' });
  const regLeg = await (await regMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwtLeg}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Name Attempt Overwrite',
        phone: '0915333444',
        otpProofToken: verLeg.otpProofToken
      })
    }),
    env: pilotEnv,
    fetcher: db.fetcher,
    nowMs: 1_771_000_090_000
  })).json();
  assert.equal(regLeg.ok, true);
  assert.equal(regLeg.legacyHistoryPreserved, true);
  const legSaved = db.getDoc('portal_ctv_accounts/uid-legacy-1');
  assert.equal(legSaved.legacyPreOtp, true);
  assert.deepEqual(legSaved.legacyHistory, [{ year: 2025, orders: 12 }]);
  assert.ok(legSaved.legacyCustomerCodes.includes('CTV0088'));
  assert.equal(legSaved.approvedBy, 'legacy_admin@timestravel.vn');
  assert.equal(legSaved.createdAt, '2025-05-01T00:00:00Z');
  assert.equal(legSaved.fullName, 'CTV Cu Truoc OTP');
});

test('v6.8.37 [TC07] Hygiene: Zero Emoji, Zero External CDN, Zero Legacy Domains across all owned files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/submit-ticket.js',
    'functions/api/ops-orders.js',
    'functions/api/ctv-otp.js',
    'functions/api/ctv-register.js',
    'tests/v6837_api_ctv_yc_bell_otp.test.cjs'
  ]) {
    const src = readText(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violated in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violated in ${rel}`);
    assert.equal(/github\.io|www\.timestravel\.vn/i.test(src), false, `Legacy domain found in ${rel}`);
  }
});
