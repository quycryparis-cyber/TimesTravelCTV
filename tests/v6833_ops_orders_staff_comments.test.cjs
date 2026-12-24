'use strict';

/**
 * Times Travel CTV v6.8.33 (Thẻ 20 Batch 1 — Worker w1-ops-orders-staff)
 * Covers:
 *   - #12 Public 'Sales' title for probationary Sales in export_work_directory & list_sales_directory (preserves internal HR, excludes departed/locked)
 *   - #13.1 & #16 submit-ticket.js: strict RS256 verification (forged JWT -> 401), list_my_pilot_requests BEFORE rl:ticket (60/10m/uid),
 *     create_pilot_sample_request (403 on Live, writes ops_pilot_ctv_requests, named Sales vs unassigned Manager queue + bell),
 *     submit_support_intake (TT-XXXXXX, 4 standard fields, SLA 30p/4h/24h, strictly 1 bell to 1 owner)
 *   - #15 Immutable server GMT+7 bookingDate across all 4 create/convert/claim paths (year-boundary DI context.nowMs),
 *     update_header blocks bookingDate change (400 BOOKING_DATE_IMMUTABLE), backfillReferenceDate independent,
 *     roomsCount <= 0 or non-integer -> 400 INVALID_ROOMS_COUNT
 *   - #17 Shared isOrderHasCodeUnreturned between ops-reports.js & ops-orders.js (todoFilter: 'has_code_unreturned'),
 *     handleMarkCodeReturned 4 steps (idempotent, unreturnedCodeItemsCount + codeReturnedToCustomer, syncOrderAndIndexInTx, deterministic CTV bell),
 *     handleListCtvRequests strict dataEnv isolation (ops_pilot_ctv_requests vs portal_orders), isCtvRequestVisibleToSales (hides unassigned & other Sales), removes slice(0,50)
 *   - #18 Shared resolveCtvRequestDocInTx & atomic claim/convert lock (prevents 2 Sales creating 2 TIMESBK), ROOM_INQUIRY lock, checkIn/checkOut/bookingDate preserved,
 *     3 support ticket actions (claim_support, respond_support, resolve_support) with 2-way CTV bell & internal notes separation
 *   - #18.1 ops-comments.js: 4-condition AND Accountant Pilot Persona 2-way comments & edit_request on Pilot orders ONLY (0 email, 0 Live touch, Live/missing -> 403 PERSONA_PREVIEW_READ_ONLY)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

function makeRsa(kid = 'kid-v6833-w1') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6833-w1');
const ROGUE_RSA = makeRsa('kid-v6833-w1');

async function mintJwt(edgeAuth, pem, kid, { uid, email, name = '', role = 'sales', isSuperAdmin = false }) {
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
    pem,
    { kid }
  );
}

function makeMockKv() {
  const store = new Map();
  return {
    store,
    async get(key) { return store.has(key) ? store.get(key) : null; },
    async put(key, val) { store.set(key, String(val)); },
    async delete(key) { store.delete(key); }
  };
}

function makeMockFirestore(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listCol = (colName) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${colName}/`)) {
        out.push({ id: k.slice(colName.length + 1), data: structuredClone(v) });
      }
    }
    return out;
  };

  function toDocPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-24T05:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6833-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const rows = (payload.documents || []).map((fullName) => {
        const idx = fullName.indexOf('/documents/');
        const rel = idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
        if (docs.has(rel)) return { found: toDocPayload(rel, docs.get(rel)) };
        return { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of payload.writes || []) {
        if (w.update?.name) {
          const idx = w.update.name.indexOf('/documents/');
          const rel = w.update.name.slice(idx + '/documents/'.length);
          const parsed = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} }) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const prev = structuredClone(docs.get(rel));
            for (const fp of w.updateMask.fieldPaths) prev[fp] = parsed[fp];
            docs.set(rel, prev);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const idx = w.delete.indexOf('/documents/');
          const rel = w.delete.slice(idx + '/documents/'.length);
          docs.delete(rel);
        }
      }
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
          if (k.startsWith(`${col}/`)) documents.push(toDocPayload(k, v));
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
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc({ fields: body.fields || {} }) || {};
        const prev = docs.has(rel) ? structuredClone(docs.get(rel)) : {};
        docs.set(rel, { ...prev, ...parsed });
        return new Response(JSON.stringify(toDocPayload(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'POST' && segs.length === 1) {
        const docId = u.searchParams.get('documentId') || `doc_${Date.now()}`;
        const rel = `${segs[0]}/${docId}`;
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc({ fields: body.fields || {} }) || {};
        docs.set(rel, parsed);
        return new Response(JSON.stringify(toDocPayload(rel, parsed)), { status: 200 });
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
    TT_SEC_KV: kv,
    OPS_GMAIL_SEND_MODE: 'preview_only'
  };
}

test('v6.8.33 [#12] ops-staff.js: public Sales title for probation Sales in export_work_directory & list_sales_directory, preserves HR internal status, filters departed/locked', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/book.timestravel@gmail.com', { email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', active: true });

  db.setDoc('ops_staff_profiles/NV010', {
    staffId: 'NV010',
    dataEnv: 'pilot',
    fullName: 'Trần Minh Thử Việc',
    title: 'Sales thử việc',
    role: 'sales',
    status: 'ĐANG LÀM',
    branch: 'VPĐN',
    branchCode: 'VPĐN',
    email: 'minhtv@timestravel.vn',
    workEmail: 'minhtv@timestravel.vn',
    workPhone: '0901112222',
    workZalo: '0901112222'
  });
  db.setDoc('ops_staff_profiles/NV011', {
    staffId: 'NV011',
    dataEnv: 'pilot',
    fullName: 'Lê Đã Nghỉ',
    title: 'Sales thử việc',
    role: 'sales',
    status: 'ĐÃ NGHỈ',
    branch: 'VPĐN',
    email: 'danghi@timestravel.vn',
    workEmail: 'danghi@timestravel.vn'
  });
  db.setDoc('ops_staff_profiles/NV012', {
    staffId: 'NV012',
    dataEnv: 'pilot',
    fullName: 'Phạm Bị Khóa',
    title: 'Nhân viên kinh doanh thử việc',
    role: 'sales',
    status: 'active',
    branch: 'VPHN',
    email: 'bikhoa@timestravel.vn',
    workEmail: 'bikhoa@timestravel.vn'
  });
  db.setDoc('ops_account_locks/pilot_registry', {
    byEmail: { 'bikhoa@timestravel.vn': { locked: true, reason: 'Khóa test' } },
    byUid: {}
  });

  const adminTok = await mintJwt(edgeAuth, SHARED_RSA.pem, SHARED_RSA.kid, {
    uid: 'u-admin',
    email: 'book.timestravel@gmail.com',
    isSuperAdmin: true
  });

  const post = (payload) => staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher
  });

  const dirRes = await (await post({ action: 'export_work_directory', dataEnv: 'pilot' })).json();
  assert.equal(dirRes.ok, true);
  assert.equal(dirRes.totalActive, 1, 'Departed NV011 & locked NV012 must be excluded');
  assert.equal(dirRes.entries[0].name, 'Trần Minh Thử Việc');
  assert.equal(dirRes.entries[0].title, 'Sales', 'Public directory must show Sales instead of Sales thử việc');

  const salesRes = await (await post({ action: 'list_sales_directory', dataEnv: 'pilot' })).json();
  assert.equal(salesRes.ok, true);
  assert.equal(salesRes.total, 1);
  assert.equal(salesRes.sales[0].title, 'Sales');

  // Internal HR list MUST still preserve original probation title
  const hrRes = await (await post({ action: 'list', dataEnv: 'pilot' })).json();
  const hrNv010 = hrRes.items.find((x) => x.staffId === 'NV010');
  assert.equal(hrNv010.title, 'Sales thử việc', 'Internal HR profile must retain original probation title');
});

test('v6.8.33 [#13.1 & #16] submit-ticket.js: RS256 strict auth, list_my_pilot_requests (60/10m, before rl:ticket), ops_pilot_ctv_requests (403 Live), TT-XXXXXX + 1 bell + SLA', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const kv = makeMockKv();
  const db = makeMockFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv(kv);
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/sales01@timestravel.vn', { email: 'sales01@timestravel.vn', name: 'Ngọc Hoa', branchCode: 'VPĐN', active: true });

  const ctvTok = await mintJwt(edgeAuth, SHARED_RSA.pem, SHARED_RSA.kid, {
    uid: 'uid-ctv-99',
    email: 'ctv99@gmail.com',
    name: 'CTV Chín Chín',
    role: 'ctv'
  });
  const forgedTok = await mintJwt(edgeAuth, ROGUE_RSA.pem, ROGUE_RSA.kid, {
    uid: 'uid-spoof',
    email: 'book.timestravel@gmail.com',
    role: 'super_admin'
  });

  const postTicket = (payload, token, extra = {}) => submitMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.77'
      },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher,
    ...extra
  });

  // 1. Forged JWT -> 401 on list_my_pilot_requests & isPilotTest
  assert.equal((await postTicket({ action: 'list_my_pilot_requests' }, forgedTok)).status, 401);
  assert.equal((await postTicket({ action: 'list_my_pilot_requests' }, 'x')).status, 401);
  assert.equal((await postTicket({ isPilotTest: true, hotelName: 'Test' }, forgedTok)).status, 401);

  // 2. Create Pilot sample request (assigned to Sales) -> writes ops_pilot_ctv_requests (0 writes to portal_orders)
  const p1 = await postTicket({
    isPilotTest: true,
    hotelName: 'Shilla Monogram Pilot',
    assignedSalesEmail: 'sales01@timestravel.vn',
    totalVnd: 5200000
  }, ctvTok);
  assert.equal(p1.status, 201);
  const j1 = await p1.json();
  assert.equal(j1.collection, 'ops_pilot_ctv_requests');
  assert.equal(j1.assignedSalesEmail, 'sales01@timestravel.vn');
  assert.equal(j1.bellNotified, true);
  assert.equal(db.listCol('portal_orders').length, 0, 'Pilot sample must NEVER write to live portal_orders');
  assert.equal(db.listCol('ops_pilot_ctv_requests').length, 1);

  // 3. Create Pilot sample request (unassigned -> Manager queue)
  const p2 = await postTicket({
    isPilotTest: true,
    hotelName: 'Radisson Blu Unassigned',
    unassigned: true
  }, ctvTok);
  assert.equal(p2.status, 201);
  const j2 = await p2.json();
  assert.equal(j2.assignedSalesEmail, '');
  assert.equal(j2.assignmentStatus, 'UNASSIGNED');
  const n2 = db.getDoc(`ops_notifications/${j2.notificationId}`);
  assert.equal(n2.targetRole, 'manager');

  // 4. list_my_pilot_requests runs BEFORE rl:ticket -> 12 consecutive F5 refreshes MUST NOT hit 429!
  for (let i = 0; i < 12; i += 1) {
    const lr = await postTicket({ action: 'list_my_pilot_requests' }, ctvTok);
    assert.equal(lr.status, 200, `Refresh #${i + 1} must not hit 429`);
    const lj = await lr.json();
    assert.equal(lj.requests.length, 2);
  }

  // 5. On Live, isPilotTest -> 403 PILOT_ONLY_BLOCKED & list_my_pilot_requests -> []
  db.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  const liveBlock = await postTicket({ isPilotTest: true, hotelName: 'Blocked' }, ctvTok);
  assert.equal(liveBlock.status, 403);
  assert.equal((await liveBlock.json()).error, 'PILOT_ONLY_BLOCKED');
  const liveList = await (await postTicket({ action: 'list_my_pilot_requests' }, ctvTok)).json();
  assert.deepEqual(liveList.requests, []);

  // 6. submit_support_intake -> TT-XXXXXX + 4 standard fields + SLA + strictly 1 bell to 1 owner
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  const notifsBefore = db.listCol('ops_notifications').length;
  const fixedNow = Date.UTC(2026, 11, 24, 3, 0, 0);
  const supRes = await postTicket({
    action: 'submit_support_intake',
    typeId: 'add_price',
    title: 'Xin thêm bảng giá KS mới',
    message: 'Nhờ phòng Sản phẩm cập nhật giá 2027'
  }, ctvTok, { nowMs: fixedNow });
  assert.equal(supRes.status, 201);
  const supJson = await supRes.json();
  assert.match(supJson.requestCode, /^TT-\d{6}$/);
  assert.equal(supJson.category, 'support_feedback');
  assert.equal(supJson.ownerTeam, 'product');
  assert.equal(supJson.slaMinutes, 240);
  assert.equal(supJson.slaDueAt, new Date(fixedNow + 240 * 60_000).toISOString());
  assert.equal(db.listCol('ops_notifications').length, notifsBefore + 1, 'Must fire strictly ONE bell notification to ONE owner');
});

test('v6.8.33 [#15, #17, #18] ops-orders.js & ops-reports.js: immutable bookingDate (year boundary), roomsCount<=0 400, mark_code_returned 4 steps, dataEnv & Sales isolation, atomic claim/convert, ROOM_INQUIRY lock, support actions', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  db.setDoc('portal_admins/salesa@timestravel.vn', { email: 'salesa@timestravel.vn', name: 'Sales A', staffRole: 'sales', branchCode: 'VPĐN', active: true });
  db.setDoc('portal_admins/salesb@timestravel.vn', { email: 'salesb@timestravel.vn', name: 'Sales B', staffRole: 'sales', branchCode: 'VPĐN', active: true });
  db.setDoc('portal_admins/mgr@timestravel.vn', { email: 'mgr@timestravel.vn', name: 'Manager DN', staffRole: 'manager', branchCode: 'VPĐN', active: true });

  const salesATok = await mintJwt(edgeAuth, SHARED_RSA.pem, SHARED_RSA.kid, { uid: 'u-sa', email: 'salesa@timestravel.vn', name: 'Sales A', role: 'sales' });
  const salesBTok = await mintJwt(edgeAuth, SHARED_RSA.pem, SHARED_RSA.kid, { uid: 'u-sb', email: 'salesb@timestravel.vn', name: 'Sales B', role: 'sales' });
  const mgrTok = await mintJwt(edgeAuth, SHARED_RSA.pem, SHARED_RSA.kid, { uid: 'u-mgr', email: 'mgr@timestravel.vn', name: 'Manager DN', role: 'manager' });

  const callOrders = (tok, payload, extra = {}) => ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher,
    ...extra
  });
  const callReports = (tok, payload) => reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher
  });

  // 1. Year-boundary DI test for immutable server GMT+7 bookingDate:
  //    2026-12-31 23:59:50+07:00 = 2026-12-31T16:59:50Z
  //    2027-01-01 00:00:10+07:00 = 2026-12-31T17:00:10Z
  const tsEnd2026 = Date.parse('2026-12-31T16:59:50Z');
  const tsStart2027 = Date.parse('2026-12-31T17:00:10Z');
  const baseItem = {
    serviceType: 'hotel',
    supplierName: 'Silk Path Sa Pa',
    checkIn: '2027-01-10',
    checkOut: '2027-01-12',
    roomsCount: 1,
    roomLines: [{ roomName: 'Duplex', qty: 1, nights: 2, unitNet: 2500000 }]
  };

  const q2026 = await (await callOrders(salesATok, {
    action: 'create_quick',
    guestRepName: 'Khach Cuoi Nam',
    bookingDate: '2026-01-01', // spoofed client date must be ignored
    backfillReferenceDate: '2026-12-20',
    ctvEmail: 'ctv.a@gmail.com',
    ctvUid: 'uid-ctv-a',
    items: [baseItem]
  }, { nowMs: tsEnd2026 })).json();
  assert.equal(q2026.ok, true);
  assert.equal(q2026.order.bookingDate, '2026-12-31');
  // v6.8.41 (T22-M03 [8.1]): legacy backfillReferenceDate from older clients is silently ignored on create
  assert.equal(q2026.order.backfillReferenceDate, undefined);
  assert.match(q2026.orderCode, /26$/);

  const q2027 = await (await callOrders(salesATok, {
    action: 'create_detailed',
    order: { guestRepName: 'Khach Dau Nam', bookingDate: '2026-12-31' },
    items: [baseItem]
  }, { nowMs: tsStart2027 })).json();
  assert.equal(q2027.ok, true);
  assert.equal(q2027.order.bookingDate, '2027-01-01');
  assert.match(q2027.orderCode, /27$/);

  // update_header blocks bookingDate change -> 400 BOOKING_DATE_IMMUTABLE
  const updBad = await callOrders(salesATok, {
    action: 'update_header',
    orderCode: q2026.orderCode,
    patch: { bookingDate: '2027-01-05' }
  });
  assert.equal(updBad.status, 400);
  assert.equal((await updBad.json()).error, 'BOOKING_DATE_IMMUTABLE');

  // 2. roomsCount <= 0 or non-integer -> 400 INVALID_ROOMS_COUNT
  for (const badRooms of [0, -1, 1.5]) {
    const rBad = await callOrders(salesATok, {
      action: 'create_quick',
      guestRepName: 'Khach Loi Phong',
      items: [{ ...baseItem, roomsCount: badRooms }]
    });
    assert.equal(rBad.status, 400);
    assert.equal((await rBad.json()).error, 'INVALID_ROOMS_COUNT');
  }

  // 3. #17: set_supplier_code -> Dashboard hasCodeUnreturnedCount === 1 & list(todoFilter:'has_code_unreturned') === 1
  const itemId = q2026.items[0].itemId;
  const setCodeRes = await callOrders(salesATok, {
    action: 'set_supplier_code',
    orderCode: q2026.orderCode,
    itemId,
    supplierCodeRef: 'CONF-2026-88'
  });
  assert.equal(setCodeRes.status, 200);
  const setCodeJson = await setCodeRes.json();
  assert.equal(setCodeJson.order.unreturnedCodeItemsCount, 1);
  assert.equal(setCodeJson.order.codeReturnedToCustomer, false);

  const dashBefore = await (await callReports(salesATok, { action: 'workspace_dashboard', dataEnv: 'pilot' })).json();
  assert.equal(dashBefore.todoCounts.hasCodeUnreturnedCount, 1);

  const listUnretBefore = await (await callOrders(salesATok, {
    action: 'list',
    dataEnv: 'pilot',
    todoFilter: 'has_code_unreturned'
  })).json();
  assert.equal(listUnretBefore.orders.length, 1);
  assert.equal(listUnretBefore.orders[0].orderCode, q2026.orderCode);

  // 4. handleMarkCodeReturned 4 steps: decrements dashboard, updates index, fires 1 deterministic CTV bell, idempotent on replay
  const mark1 = await (await callOrders(salesATok, {
    action: 'mark_code_returned',
    orderCode: q2026.orderCode,
    itemId,
    channel: 'zalo'
  })).json();
  assert.equal(mark1.ok, true);
  assert.equal(mark1.idempotent, false);
  assert.equal(mark1.unreturnedCodeItemsCount, 0);
  assert.equal(mark1.codeReturnedToCustomer, true);
  assert.equal(mark1.ctvNotificationId, `notif_coderet__${q2026.orderCode}__${itemId}`);
  const ctvNotif = db.getDoc(`ops_notifications/${mark1.ctvNotificationId}`);
  assert.ok(ctvNotif);
  assert.equal(ctvNotif.audience, 'ctv');
  assert.equal(ctvNotif.internalOnly, false);
  assert.equal(ctvNotif.type, 'code_returned');

  const dashAfter = await (await callReports(salesATok, { action: 'workspace_dashboard', dataEnv: 'pilot' })).json();
  assert.equal(dashAfter.todoCounts.hasCodeUnreturnedCount, 0);
  const listUnretAfter = await (await callOrders(salesATok, {
    action: 'list',
    dataEnv: 'pilot',
    todoFilter: 'has_code_unreturned'
  })).json();
  assert.equal(listUnretAfter.orders.length, 0);

  // Replay mark_code_returned -> idempotent: true, preserves original timestamp & no extra audit/notif
  const auditCountBefore = db.listCol('ops_audit_logs').length;
  const mark2 = await (await callOrders(salesATok, {
    action: 'mark_code_returned',
    orderCode: q2026.orderCode,
    itemId
  })).json();
  assert.equal(mark2.ok, true);
  assert.equal(mark2.idempotent, true);
  assert.equal(mark2.alreadyReturned, true);
  assert.equal(mark2.item.codeReturnedAt, mark1.item.codeReturnedAt);
  assert.equal(db.listCol('ops_audit_logs').length, auditCountBefore);

  // 5. #17.3 & #18: Strict Pilot dataEnv isolation + Sales visibility + atomic cross-action claim/convert + ROOM_INQUIRY lock
  db.setDoc('portal_orders/LIVE_REQ_ONLY', {
    requestId: 'LIVE_REQ_ONLY',
    dataEnv: 'live',
    requestKind: 'CONFIRM_BOOKING',
    assignedSalesEmail: 'salesa@timestravel.vn',
    hotelName: 'Live Hotel Must Not Leak To Pilot',
    createdAt: '2026-12-24T01:00:00Z'
  });
  db.setDoc('ops_pilot_ctv_requests/PILOT_UNASSIGNED', {
    requestId: 'PILOT_UNASSIGNED',
    dataEnv: 'pilot',
    requestKind: 'CONFIRM_BOOKING',
    assignedSalesEmail: '',
    hotelName: 'Unassigned Hotel',
    createdAt: '2026-12-24T02:00:00Z'
  });
  db.setDoc('ops_pilot_ctv_requests/PILOT_SALES_A', {
    requestId: 'PILOT_SALES_A',
    dataEnv: 'pilot',
    requestKind: 'CONFIRM_BOOKING',
    assignedSalesEmail: 'salesa@timestravel.vn',
    hotelName: 'Four Points Pilot',
    checkIn: '2027-02-19',
    checkOut: '2027-02-22',
    roomsCount: 1,
    guestRepName: 'Khach Pilot A',
    createdAt: '2026-12-24T03:00:00Z'
  });
  db.setDoc('ops_pilot_ctv_requests/PILOT_INQUIRY', {
    requestId: 'PILOT_INQUIRY',
    dataEnv: 'pilot',
    requestKind: 'ROOM_INQUIRY',
    assignedSalesEmail: 'salesa@timestravel.vn',
    hotelName: 'VOCO Inquiry',
    ctvEmail: 'ctv.a@gmail.com',
    createdAt: '2026-12-24T04:00:00Z'
  });

  // Sales A sees ONLY PILOT_SALES_A & PILOT_INQUIRY (NOT LIVE_REQ_ONLY, NOT PILOT_UNASSIGNED)
  const listA = await (await callOrders(salesATok, { action: 'list_ctv_requests', dataEnv: 'pilot', statusFilter: 'all' })).json();
  assert.deepEqual(listA.requests.map((r) => r.requestId).sort(), ['PILOT_INQUIRY', 'PILOT_SALES_A']);
  // Sales B sees 0 (unassigned hidden from normal Sales)
  const listB = await (await callOrders(salesBTok, { action: 'list_ctv_requests', dataEnv: 'pilot', statusFilter: 'all' })).json();
  assert.equal(listB.requests.length, 0);
  // Manager sees unassigned + all 3 pilot requests (0 Live leakage)
  const listMgr = await (await callOrders(mgrTok, { action: 'list_ctv_requests', dataEnv: 'pilot', statusFilter: 'all' })).json();
  assert.equal(listMgr.requests.length, 3);

  // ROOM_INQUIRY blocked from claim & convert (400), responds cleanly without creating TIMESBK
  assert.equal((await callOrders(salesATok, { action: 'claim_ctv_request', requestId: 'PILOT_INQUIRY' })).status, 400);
  assert.equal((await callOrders(salesATok, { action: 'convert_ctv_request', requestId: 'PILOT_INQUIRY' })).status, 400);
  const respInq = await (await callOrders(salesATok, {
    action: 'respond_ctv_inquiry',
    requestId: 'PILOT_INQUIRY',
    result: 'CON_PHONG',
    note: 'Còn 2 phòng view biển'
  })).json();
  assert.equal(respInq.ok, true);
  assert.equal(respInq.orderCodeCreated, false);
  assert.equal(db.getDoc('ops_pilot_ctv_requests/PILOT_INQUIRY').inquiryResult, 'CON_PHONG');

  // Claim PILOT_SALES_A preserves checkIn/checkOut/bookingDate, then cross-action convert_ctv_request MUST return 409!
  const claimOk = await (await callOrders(salesATok, {
    action: 'claim_ctv_request',
    requestId: 'PILOT_SALES_A'
  }, { nowMs: tsStart2027 })).json();
  assert.equal(claimOk.ok, true);
  assert.equal(claimOk.order.bookingDate, '2027-01-01');
  assert.equal(claimOk.order.checkIn, '2027-02-19');
  assert.equal(claimOk.order.checkOut, '2027-02-22');

  const dupConvert = await callOrders(salesBTok, {
    action: 'convert_ctv_request',
    requestId: 'PILOT_SALES_A'
  }, { nowMs: tsStart2027 });
  assert.equal(dupConvert.status, 409);
  assert.equal((await dupConvert.json()).error, 'ALREADY_CLAIMED_BY_SALES');

  // 6. #16 Support ticket actions: claim_support -> respond_support -> resolve_support
  db.setDoc('portal_support_requests/TT-123456', {
    id: 'TT-123456',
    requestId: 'TT-123456',
    requestCode: 'TT-123456',
    category: 'support_feedback',
    dataEnv: 'pilot',
    status: 'NEW',
    ctvEmail: 'ctv.a@gmail.com',
    ownerTeam: 'sales',
    assignedOwnerEmail: 'salesa@timestravel.vn',
    publicReplies: [],
    internalNotes: []
  });
  const sClaim = await (await callOrders(salesATok, { action: 'claim_support', requestId: 'TT-123456' })).json();
  assert.equal(sClaim.status, 'IN_PROGRESS');
  const sReply = await (await callOrders(salesATok, {
    action: 'respond_support',
    requestId: 'TT-123456',
    publicReply: 'Đã cập nhật giá mới cho anh/chị ạ.',
    internalNote: 'Đã kiểm lại hợp đồng nội bộ'
  })).json();
  assert.equal(sReply.ctvBellNotified, true);
  assert.equal(sReply.ticket.publicReplies.length, 1);
  assert.equal(sReply.ticket.internalNotes.length, 1);
  const sResolve = await (await callOrders(salesATok, {
    action: 'resolve_support',
    requestId: 'TT-123456',
    publicReply: 'Hoàn tất hỗ trợ.'
  })).json();
  assert.equal(sResolve.status, 'RESOLVED');
  assert.equal(sResolve.ctvBellNotified, true);
});

test('v6.8.33 [#18.1] ops-comments.js: Accountant Pilot Persona 2-way comments allowed ONLY when activeDataEnv===pilot && order.dataEnv===pilot (0 email, 0 Live)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commentsMod = await importEsm('functions', 'api', 'ops-comments.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockFirestore(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  db.setDoc('ops_orders/TIMESBK_PILOT_1', {
    orderCode: 'TIMESBK_PILOT_1',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'salesa@timestravel.vn',
    branchCode: 'VPĐN',
    isLocked: false
  });
  db.setDoc('ops_orders/TIMESBK_LIVE_1', {
    orderCode: 'TIMESBK_LIVE_1',
    dataEnv: 'live',
    status: 'confirmed',
    salesEmail: 'salesa@timestravel.vn',
    branchCode: 'VPĐN',
    isLocked: false
  });

  const superTok = await mintJwt(edgeAuth, SHARED_RSA.pem, SHARED_RSA.kid, {
    uid: 'u-founder',
    email: 'book.timestravel@gmail.com',
    name: 'Founder',
    isSuperAdmin: true
  });

  const callComments = (payload, persona) => commentsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${superTok}`,
        'Content-Type': 'application/json',
        ...(persona ? { 'X-TT-Pilot-Persona': persona } : {})
      },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: db.fetcher
  });

  // 1. Accountant Persona on Pilot order in Pilot env -> 201 OK (emailSent: false)
  const okPilot = await callComments({
    action: 'add',
    orderCode: 'TIMESBK_PILOT_1',
    body: 'Kế toán Pilot kiểm tra công nợ đơn thử nghiệm'
  }, 'accountant');
  assert.equal(okPilot.status, 201);
  const okJson = await okPilot.json();
  assert.equal(okJson.ok, true);
  assert.equal(okJson.pilotPersonaComment, true);
  assert.equal(okJson.emailSent, false);
  assert.equal(okJson.notificationsCreated.length, 1);

  // 2. Accountant Persona update_edit_request on Pilot order -> 200 OK
  const okEdit = await callComments({
    action: 'update_edit_request',
    orderCode: 'TIMESBK_PILOT_1',
    state: 'open',
    note: 'Nhờ Sales bổ sung MST'
  }, 'accountant');
  assert.equal(okEdit.status, 200);
  assert.equal((await okEdit.json()).editRequestState, 'open');

  // 3. Accountant Persona on Live order -> 403 PERSONA_PREVIEW_READ_ONLY
  const blockLiveOrder = await callComments({
    action: 'add',
    orderCode: 'TIMESBK_LIVE_1',
    body: 'Must fail on live order'
  }, 'accountant');
  assert.equal(blockLiveOrder.status, 403);
  assert.equal((await blockLiveOrder.json()).reason, 'PERSONA_PREVIEW_READ_ONLY');

  // 4. Accountant Persona on missing order -> 403 PERSONA_PREVIEW_READ_ONLY (preserves v687 TC06!)
  const blockMissing = await callComments({
    action: 'add',
    orderCode: 'TIMESBK_UNKNOWN',
    body: 'Must fail on missing order'
  }, 'accountant');
  assert.equal(blockMissing.status, 403);
  assert.equal((await blockMissing.json()).reason, 'PERSONA_PREVIEW_READ_ONLY');

  // 5. Founder Persona on Pilot order -> still 403 PERSONA_PREVIEW_READ_ONLY
  const blockFounder = await callComments({
    action: 'add',
    orderCode: 'TIMESBK_PILOT_1',
    body: 'Founder persona remains read-only'
  }, 'founder');
  assert.equal(blockFounder.status, 403);
  assert.equal((await blockFounder.json()).reason, 'PERSONA_PREVIEW_READ_ONLY');
});

test('v6.8.33 [HYGIENE] Zero Emoji Unicode & Zero external CDN across all w1-ops-orders-staff owned files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/ops-staff.js',
    'functions/api/submit-ticket.js',
    'functions/api/ops-orders.js',
    'functions/api/ops-comments.js',
    'functions/api/ops-reports.js'
  ]) {
    const src = read(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
