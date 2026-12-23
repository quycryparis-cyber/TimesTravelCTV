'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6828-w1e') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false }) {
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
    pem,
    { kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-23T02:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6828-token', expires_in: 3600 }), { status: 200 });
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
        if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        } else if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const relWithQ = url.slice(idx + marker.length);
      const [rawRel, qs] = relWithQ.split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET' && !rel.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(rel + '/') && !k.slice(rel.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH') {
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
        const params = new URLSearchParams(qs || '');
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(rel)) {
          const cur = docs.get(rel);
          for (const fp of mask) cur[fp] = parsed[fp];
          docs.set(rel, cur);
        } else {
          docs.set(rel, parsed);
        }
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

function postApi(mod, url, jwt, payload) {
  return mod.onRequestPost({
    request: new Request(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    }),
    env: payload.__env,
    fetcher: payload.__fetcher
  });
}

test('v6.8.28 [Pilot A] Fail-Closed branch RBAC: Da Nang Manager sees 0 Phu Tho & 0 orphan orders across ops-orders, ops-invoices, ops-email, ops-comments + historical branchCode priority', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const invoicesMod = await importEsm('functions', 'api', 'ops-invoices.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const commentsMod = await importEsm('functions', 'api', 'ops-comments.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v6828-pilot-a');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6828-secret'
  };
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/smdn@timestravel.vn', {
    email: 'smdn@timestravel.vn',
    name: 'Nguyễn Thị Kiều Giang',
    staffRole: 'manager',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true
  });
  plat.setDoc('portal_admins/smpt@timestravel.vn', {
    email: 'smpt@timestravel.vn',
    name: 'Kiều Phương Thảo',
    staffRole: 'manager',
    branch: 'Phú Thọ',
    branchCode: 'VPPT',
    active: true
  });

  // Staff directory: sales_transfer moved to VPĐN now, but has an old historical order in VPPT
  plat.setDoc('ops_staff_profiles/NV010', {
    staffId: 'NV010',
    dataEnv: 'pilot',
    fullName: 'Sales Chuyển VP',
    email: 'sales.transfer@timestravel.vn',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    status: 'active'
  });
  plat.setDoc('ops_staff_profiles/NV011', {
    staffId: 'NV011',
    dataEnv: 'pilot',
    fullName: 'Sales Đà Nẵng',
    email: 'sales.dn@timestravel.vn',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    status: 'active'
  });
  plat.setDoc('ops_staff_profiles/NV012', {
    staffId: 'NV012',
    dataEnv: 'pilot',
    fullName: 'Sales Phú Thọ',
    email: 'sales.pt@timestravel.vn',
    branch: 'Phú Thọ',
    branchCode: 'VPPT',
    status: 'active'
  });

  const ordDn = {
    orderCode: 'TIMESBK1026',
    orderType: 'BOOKING',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khách Đà Nẵng',
    salesEmail: 'sales.dn@timestravel.vn',
    salesStaffId: 'NV011',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    itemIds: ['TIMESBK1026_i1'],
    updatedAt: '2026-12-20T08:00:00Z'
  };
  const ordPt = {
    orderCode: 'TIMESBK1126',
    orderType: 'BOOKING',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khách Phú Thọ',
    salesEmail: 'sales.pt@timestravel.vn',
    salesStaffId: 'NV012',
    branch: 'Phú Thọ',
    branchCode: 'VPPT',
    itemIds: ['TIMESBK1126_i1'],
    updatedAt: '2026-12-20T08:01:00Z'
  };
  // Historical VPPT order owned by sales who later moved to VPĐN — MUST keep historical VPPT!
  const ordHistPt = {
    orderCode: 'TIMESBK1226',
    orderType: 'BOOKING',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khách Lịch Sử Phú Thọ',
    salesEmail: 'sales.transfer@timestravel.vn',
    salesStaffId: 'NV010',
    branch: 'Phú Thọ',
    branchCode: 'VPPT',
    itemIds: ['TIMESBK1226_i1'],
    updatedAt: '2026-12-20T08:02:00Z'
  };
  // Orphan order missing branchCode & unmapped sales -> MUST be Fail-Closed (invisible to VPĐN manager)
  const ordOrphan = {
    orderCode: 'TIMESBK1326',
    orderType: 'BOOKING',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khách Thiếu Chi Nhánh',
    salesEmail: 'unknown.staff@timestravel.vn',
    branch: '',
    branchCode: '',
    itemIds: ['TIMESBK1326_i1'],
    updatedAt: '2026-12-20T08:03:00Z'
  };
  // Legacy order missing branchCode on doc, but salesEmail belongs to VPĐN in staff directory
  const ordLegacyDn = {
    orderCode: 'TIMESBK1426',
    orderType: 'BOOKING',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khách Legacy ĐN',
    salesEmail: 'sales.dn@timestravel.vn',
    branch: '',
    branchCode: '',
    itemIds: ['TIMESBK1426_i1'],
    updatedAt: '2026-12-20T08:04:00Z'
  };

  for (const o of [ordDn, ordPt, ordHistPt, ordOrphan, ordLegacyDn]) {
    plat.setDoc(`ops_orders/${o.orderCode}`, o);
    plat.setDoc(`ops_order_items/${o.orderCode}_i1`, {
      itemId: `${o.orderCode}_i1`,
      orderCode: o.orderCode,
      serviceType: 'hotel',
      supplierName: 'Test Hotel',
      checkIn: '2026-12-24',
      checkOut: '2026-12-26'
    });
  }

  // Seed active index bucket 0 with all 5 orders
  plat.setDoc('ops_order_index/pilot_active_0', {
    shardId: 'pilot_active_0',
    dataEnv: 'pilot',
    entries: {
      TIMESBK1026: opsSchema.encodeOrderIndexEntry(ordDn),
      TIMESBK1126: opsSchema.encodeOrderIndexEntry(ordPt),
      TIMESBK1226: opsSchema.encodeOrderIndexEntry(ordHistPt),
      TIMESBK1326: opsSchema.encodeOrderIndexEntry(ordOrphan),
      TIMESBK1426: opsSchema.encodeOrderIndexEntry(ordLegacyDn)
    }
  });

  // Seed invoice requests
  plat.setDoc('ops_invoice_requests/VAT-TIMESBK1026', {
    requestId: 'VAT-TIMESBK1026',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK1026',
    salesEmail: 'sales.dn@timestravel.vn',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    status: 'requested',
    taxCode: '0101234567',
    companyName: 'CTY ĐN'
  });
  plat.setDoc('ops_invoice_requests/VAT-TIMESBK1126', {
    requestId: 'VAT-TIMESBK1126',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK1126',
    salesEmail: 'sales.pt@timestravel.vn',
    branch: 'Phú Thọ',
    branchCode: 'VPPT',
    status: 'requested',
    taxCode: '0101234568',
    companyName: 'CTY PT'
  });
  plat.setDoc('ops_invoice_requests/VAT-TIMESBK1326', {
    requestId: 'VAT-TIMESBK1326',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK1326',
    salesEmail: 'unknown.staff@timestravel.vn',
    branch: '',
    branchCode: '',
    status: 'requested',
    taxCode: '0101234569',
    companyName: 'CTY ORPHAN'
  });

  // Seed pending-attach email threads
  plat.setDoc('ops_email_threads/pend_dn', {
    threadDocId: 'pend_dn',
    dataEnv: 'pilot',
    pendingAttach: true,
    attachedOrderCode: '',
    salesEmail: 'sales.dn@timestravel.vn',
    branchCode: 'VPĐN',
    gmailThreadId: 'pilot_thr_dn',
    createdAt: '2026-12-20T09:00:00Z'
  });
  plat.setDoc('ops_email_threads/pend_pt', {
    threadDocId: 'pend_pt',
    dataEnv: 'pilot',
    pendingAttach: true,
    attachedOrderCode: '',
    salesEmail: 'sales.pt@timestravel.vn',
    branchCode: 'VPPT',
    gmailThreadId: 'pilot_thr_pt',
    createdAt: '2026-12-20T09:01:00Z'
  });

  const dnMgrJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_smdn', email: 'smdn@timestravel.vn', role: 'manager' });
  const callApi = (mod, path, body) => mod.onRequestPost({
    request: new Request(`https://ctv.timestravel.vn${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dnMgrJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: plat.fetcher
  });

  // 1. ops-orders list: Da Nang manager sees ONLY TIMESBK1026 & TIMESBK1426; ZERO VPPT, ZERO historical VPPT, ZERO orphan
  const listRes = await (await callApi(ordersMod, '/api/ops-orders', { action: 'list', dataEnv: 'pilot' })).json();
  assert.equal(listRes.ok, true);
  const codes = listRes.orders.map((o) => o.orderCode).sort();
  assert.deepEqual(codes, ['TIMESBK1026', 'TIMESBK1426'], 'Da Nang manager must see ONLY VPĐN orders (0 Phu Tho, 0 historical VPPT, 0 orphan)');

  // 2. ops-orders detail: 403 on VPPT, historical VPPT, and orphan; 200 on VPĐN
  assert.equal((await callApi(ordersMod, '/api/ops-orders', { action: 'detail', orderCode: 'TIMESBK1126' })).status, 403);
  assert.equal((await callApi(ordersMod, '/api/ops-orders', { action: 'detail', orderCode: 'TIMESBK1226' })).status, 403);
  assert.equal((await callApi(ordersMod, '/api/ops-orders', { action: 'detail', orderCode: 'TIMESBK1326' })).status, 403);
  assert.equal((await callApi(ordersMod, '/api/ops-orders', { action: 'detail', orderCode: 'TIMESBK1026' })).status, 200);
  assert.equal((await callApi(ordersMod, '/api/ops-orders', { action: 'detail', orderCode: 'TIMESBK1426' })).status, 200);

  // Also verify historical order keeps branchCode === 'VPPT' even when viewed by Phu Tho manager!
  const ptMgrJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_smpt', email: 'smpt@timestravel.vn', role: 'manager' });
  const histDetailRes = await (await ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ptMgrJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'detail', orderCode: 'TIMESBK1226' })
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(histDetailRes.ok, true);
  assert.equal(histDetailRes.order.branchCode, 'VPPT', 'Historical order branchCode VPPT MUST NOT be overwritten by staff profile current branch VPĐN');

  // 3. ops-invoices list & summary & request: Fail-Closed branch isolation
  const invList = await (await callApi(invoicesMod, '/api/ops-invoices', { action: 'list', dataEnv: 'pilot' })).json();
  assert.deepEqual(invList.requests.map((r) => r.orderCode), ['TIMESBK1026']);
  const invSum = await (await callApi(invoicesMod, '/api/ops-invoices', { action: 'summary', dataEnv: 'pilot' })).json();
  assert.equal(invSum.pendingVatCount, 1);
  const invReqPt = await callApi(invoicesMod, '/api/ops-invoices', {
    action: 'request',
    orderCode: 'TIMESBK1126',
    taxCode: '0109998887',
    companyName: 'Blocked PT Co'
  });
  assert.equal(invReqPt.status, 403);

  // 4. ops-email canActorAccessOrder + preview_booking_email + list_pending_attach_threads: Fail-Closed
  const dnMgrActor = { email: 'smdn@timestravel.vn', isManager: true, branch: 'Đà Nẵng', branchCode: 'VPĐN' };
  assert.equal(emailMod.canActorAccessOrder(dnMgrActor, ordPt), false);
  assert.equal(emailMod.canActorAccessOrder(dnMgrActor, ordOrphan), false);
  assert.equal(emailMod.canActorAccessOrder(dnMgrActor, ordDn), true);
  assert.equal((await callApi(emailMod, '/api/ops-email', { action: 'preview_booking_email', orderCode: 'TIMESBK1126', itemId: 'TIMESBK1126_i1' })).status, 403);
  assert.equal((await callApi(emailMod, '/api/ops-email', { action: 'preview_booking_email', orderCode: 'TIMESBK1326', itemId: 'TIMESBK1326_i1' })).status, 403);
  assert.equal((await callApi(emailMod, '/api/ops-email', { action: 'preview_booking_email', orderCode: 'TIMESBK1026', itemId: 'TIMESBK1026_i1' })).status, 200);
  const pendRes = await (await callApi(emailMod, '/api/ops-email', { action: 'list_pending_attach_threads', dataEnv: 'pilot' })).json();
  assert.deepEqual(pendRes.threads.map((t) => t.threadDocId), ['pend_dn']);

  // 5. ops-comments list & add: Fail-Closed
  assert.equal((await callApi(commentsMod, '/api/ops-comments', { action: 'list', orderCode: 'TIMESBK1126' })).status, 403);
  assert.equal((await callApi(commentsMod, '/api/ops-comments', { action: 'list', orderCode: 'TIMESBK1326' })).status, 403);
  assert.equal((await callApi(commentsMod, '/api/ops-comments', { action: 'add', orderCode: 'TIMESBK1126', body: 'Blocked' })).status, 403);
  assert.equal((await callApi(commentsMod, '/api/ops-comments', { action: 'list', orderCode: 'TIMESBK1026' })).status, 200);
});

test('v6.8.28 [Pilot A + #6] ops-staff & ctv-otp: zero VPĐN fallback on missing branch + unified 3-email AUTO_REVOKE_PROTECTED_EMAILS allowlist', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');
  const otpMod = await importEsm('functions', 'api', 'ctv-otp.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v6828-staff');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6828-secret'
  };
  edgeAuth.clearEdgeAuthCachesForTest();

  // Verify exact 3-email allowlist and strict separation from 2-email FOUNDER_PAIR_EMAILS
  assert.deepEqual(
    [...staffMod.AUTO_REVOKE_PROTECTED_EMAILS].sort(),
    ['book.timestravel@gmail.com', 'founder@timestravel.vn', 'quycryparis@gmail.com']
  );
  assert.deepEqual(
    [...otpMod.AUTO_REVOKE_PROTECTED_EMAILS].sort(),
    ['book.timestravel@gmail.com', 'founder@timestravel.vn', 'quycryparis@gmail.com']
  );
  assert.deepEqual(
    [...otpMod.FOUNDER_PAIR_EMAILS].sort(),
    ['book.timestravel@gmail.com', 'founder@timestravel.vn']
  );
  assert.equal(otpMod.isAutoRevokeProtectedEmail('quycryparis@gmail.com'), true);
  assert.equal(otpMod.isAutoRevokeProtectedEmail('random@timestravel.vn'), false);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('ops_staff_profiles/NV099', {
    staffId: 'NV099',
    dataEnv: 'pilot',
    fullName: 'Quý Protected',
    email: 'quycryparis@gmail.com',
    linkedEmails: ['quycryparis@gmail.com'],
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    role: 'sales',
    status: 'active',
    isPilotDummy: true
  });
  plat.setDoc('ops_staff_profiles/NV098', {
    staffId: 'NV098',
    dataEnv: 'pilot',
    fullName: 'Dummy Lockable',
    email: 'dummy98@pilot.timestravel.test',
    linkedEmails: ['dummy98@pilot.timestravel.test'],
    branch: '',
    branchCode: '',
    role: 'sales',
    status: 'active',
    isPilotDummy: true
  });

  const saJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const postStaff = (body) => staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: plat.fetcher
  });

  // 1. Locking quycryparis@gmail.com MUST be blocked (403 CANNOT_LOCK_SELF_OR_FOUNDER)
  const lockQuyRes = await postStaff({ action: 'lock_login', staffId: 'NV099', dataEnv: 'pilot' });
  assert.equal(lockQuyRes.status, 403);
  assert.equal((await lockQuyRes.json()).error, 'CANNOT_LOCK_SELF_OR_FOUNDER');

  // 2. Normal pilot dummy can still be locked
  const lockDummyRes = await postStaff({ action: 'lock_login', staffId: 'NV098', dataEnv: 'pilot' });
  assert.equal(lockDummyRes.status, 200);

  // 3. Upsert staff with missing branch MUST persist branchCode: '' (NEVER default to VPĐN!)
  const upsertRes = await (await postStaff({
    action: 'upsert',
    dataEnv: 'pilot',
    profile: {
      fullName: 'Nhân sự chưa gán VP',
      email: 'nobranch@pilot.timestravel.test',
      role: 'sales',
      branch: '',
      branchCode: ''
    }
  })).json();
  assert.equal(upsertRes.ok, true);
  assert.equal(upsertRes.staff.branchCode, '', 'Missing branch on upsert MUST stay empty string (Fail-Closed), never VPĐN');
  assert.equal(upsertRes.staff.branch, '');

  // 4. commit_import & sync_from_staging_now with missing branch MUST persist branchCode: ''
  const commitRes = await (await postStaff({
    action: 'commit_import',
    dataEnv: 'pilot',
    rows: [
      { staffId: 'NV201', fullName: 'Import No Branch', email: 'imp201@pilot.timestravel.test', branch: '', role: 'sales', status: 'active' }
    ]
  })).json();
  assert.equal(commitRes.ok, true);
  assert.equal(plat.getDoc('ops_staff_profiles/NV201').branchCode, '');
  assert.equal(plat.getDoc('ops_staff_profiles/NV201').branch, '');

  plat.setDoc('ops_system_config/staff_roster_staging', {
    workbookId: 'sheet-test',
    rows: [
      { rowNumber: 4, staffId: 'NV099', fullName: 'Quý Protected', email: 'quycryparis@gmail.com', branch: 'VPĐN', role: 'sales', status: 'active' },
      { rowNumber: 5, staffId: 'NV098', fullName: 'Dummy Lockable', email: 'dummy98@pilot.timestravel.test', branch: '', role: 'sales', status: 'active' },
      { rowNumber: 6, staffId: 'NV201', fullName: 'Import No Branch', email: 'imp201@pilot.timestravel.test', branch: '', role: 'sales', status: 'active' },
      { rowNumber: 7, staffId: 'NV202', fullName: 'Stage No Branch', email: 'stg202@pilot.timestravel.test', branch: '', role: 'sales', status: 'active' }
    ]
  });
  const syncRes = await (await postStaff({ action: 'sync_from_staging_now', dataEnv: 'pilot' })).json();
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.applied, true);
  assert.equal(plat.getDoc('ops_staff_profiles/NV202').branchCode, '');
  assert.equal(plat.getDoc('ops_staff_profiles/NV202').branch, '');
});

test('v6.8.28 [#15] ops-orders server-side checkOutFrom/checkOutTo filter on activeHotelCheckOuts, deduplicated 1-order=1-row, cancelled guard, AND with other filters', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v6828-checkout');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6828-secret'
  };
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });

  const saJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const callOrders = (body) => ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: plat.fetcher
  });

  // Order A: 2 active hotel items with checkOut 2026-12-10 and 2026-12-15 (VPĐN)
  const createA = await (await callOrders({
    action: 'create_quick',
    orderCode: 'TIMESBK2026',
    guestRepName: 'Khách Hai Phòng',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    items: [
      {
        serviceType: 'hotel',
        supplierName: 'Radisson Blu',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 2000000 }]
      },
      {
        serviceType: 'hotel',
        supplierName: 'M Village',
        checkIn: '2026-12-12',
        checkOut: '2026-12-15',
        roomLines: [{ roomName: 'Studio', qty: 1, nights: 3, unitNet: 1500000 }]
      }
    ]
  })).json();
  assert.equal(createA.ok, true);
  assert.deepEqual(createA.order.activeHotelCheckOuts, ['2026-12-10', '2026-12-15']);

  // Order B: 1 active hotel item checkOut 2026-12-20 (VPPT)
  const createB = await (await callOrders({
    action: 'create_quick',
    orderCode: 'TIMESBK2126',
    guestRepName: 'Khách Phú Thọ',
    branch: 'Phú Thọ',
    branchCode: 'VPPT',
    items: [
      {
        serviceType: 'hotel',
        supplierName: 'Wyndham Thanh Thủy',
        checkIn: '2026-12-18',
        checkOut: '2026-12-20',
        roomLines: [{ roomName: 'Onsen', qty: 1, nights: 2, unitNet: 3000000 }]
      }
    ]
  })).json();
  assert.equal(createB.ok, true);
  assert.deepEqual(createB.order.activeHotelCheckOuts, ['2026-12-20']);

  // Order C: Cancelled order with checkOut 2026-12-10
  const createC = await (await callOrders({
    action: 'create_quick',
    orderCode: 'TIMESBK2226',
    guestRepName: 'Khách Đã Hủy',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    items: [
      {
        serviceType: 'hotel',
        supplierName: 'Furama',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        roomLines: [{ roomName: 'Garden', qty: 1, nights: 2, unitNet: 4000000 }]
      }
    ]
  })).json();
  assert.equal(createC.ok, true);
  const cancelC = await (await callOrders({
    action: 'confirm_cancel',
    orderCode: 'TIMESBK2226',
    itemId: createC.items[0].itemId,
    reason: 'Khách đổi lịch'
  })).json();
  assert.equal(cancelC.ok, true);
  assert.equal(cancelC.order.status, 'cancelled');
  assert.deepEqual(cancelC.order.activeHotelCheckOuts, []);
  assert.deepEqual(cancelC.order.cancelledHotelCheckOuts, ['2026-12-10']);

  // Order D: Retail service (no hotel) -> must NOT match check-out filter
  const createD = await (await callOrders({
    action: 'create_quick',
    orderCode: 'TIMESDVL2326',
    orderType: 'RETAIL_SERVICE',
    guestRepName: 'Khách Xe Đưa Đón',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    items: [
      {
        serviceType: 'car',
        supplierName: 'Xe Sân Bay',
        checkIn: '2026-12-10',
        checkOut: '2026-12-10'
      }
    ]
  })).json();
  assert.equal(createD.ok, true);

  // 1. Filter checkOutFrom=2026-12-10..2026-12-10 -> matches Order A (via its 1st active room), excludes Order B, C (cancelled), D (retail)
  const q1 = await (await callOrders({
    action: 'list',
    dataEnv: 'pilot',
    checkOutFrom: '2026-12-10',
    checkOutTo: '2026-12-10'
  })).json();
  assert.deepEqual(q1.orders.map((o) => o.orderCode), ['TIMESBK2026']);

  // 2. Filter checkOutFrom=2026-12-09..2026-12-16 -> Order A matches BOTH rooms (12-10 & 12-15) -> deduplicated 1 order = 1 row!
  const q2 = await (await callOrders({
    action: 'list',
    dataEnv: 'pilot',
    checkOutFrom: '2026-12-09',
    checkOutTo: '2026-12-16'
  })).json();
  assert.deepEqual(q2.orders.map((o) => o.orderCode), ['TIMESBK2026']);

  // 3. Filter status='cancelled' + checkOutFrom=2026-12-10..2026-12-10 -> matches cancelled Order C
  const q3 = await (await callOrders({
    action: 'list',
    dataEnv: 'pilot',
    status: 'cancelled',
    checkOutFrom: '2026-12-10',
    checkOutTo: '2026-12-10'
  })).json();
  assert.deepEqual(q3.orders.map((o) => o.orderCode), ['TIMESBK2226']);

  // 4. Combined AND filter: checkOutFrom=2026-12-09..2026-12-25 AND branch='VPPT' -> ONLY Order B
  const q4 = await (await callOrders({
    action: 'list',
    dataEnv: 'pilot',
    checkOutFrom: '2026-12-09',
    checkOutTo: '2026-12-25',
    branch: 'VPPT'
  })).json();
  assert.deepEqual(q4.orders.map((o) => o.orderCode), ['TIMESBK2126']);

  // 5. Combined AND filter: checkInFrom=2026-12-08..2026-12-08 AND checkOutFrom=2026-12-15..2026-12-15 -> Order A (has checkIn 12-08 AND checkOut 12-15)
  const q5 = await (await callOrders({
    action: 'list',
    dataEnv: 'pilot',
    checkInFrom: '2026-12-08',
    checkInTo: '2026-12-08',
    checkOutFrom: '2026-12-15',
    checkOutTo: '2026-12-15'
  })).json();
  assert.deepEqual(q5.orders.map((o) => o.orderCode), ['TIMESBK2026']);
});
