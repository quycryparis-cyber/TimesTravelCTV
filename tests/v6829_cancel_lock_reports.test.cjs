/**
 * Times Travel CTV v6.8.29 — Batch 2 The 19 Muc #7 Backend Test Suite
 * Verifies:
 *   TC01: Admin-only soft-delete guard (#7.1): Sales/non-Admin blocked (403 SOFT_DELETE_ADMIN_ONLY),
 *         missing/short reason blocked (400 SOFT_DELETE_REASON_REQUIRED), CODE NCC blocked
 *         (409 SOFT_DELETE_BLOCKED_HAS_SUPPLIER_CODE), receipts/payments/vouchers blocked
 *         (409 SOFT_DELETE_BLOCKED_HAS_FINANCE), clean draft allowed for Admin with audit log.
 *   TC02: Cancel workflow (#7.2-#7.4): request_cancel (pending_approval, no status/money/inventory deduction)
 *         -> reject_cancel (mandatory reason CANCEL_REJECT_REASON_REQUIRED)
 *         -> confirm_cancel / approve_cancel (full & partial, supplier/customer fees, supplierRoomReleased
 *         inventory metadata, customerRefundRequired + pending_disbursement refund task WITHOUT auto-transfer,
 *         preserving all prior PT/PC vouchers & receipt/payment history).
 *   TC03: Reporting & Dashboard exclusion (#7.4): Full cancelled order = 0 contribution to Revenue/NET/Profit/
 *         Receivable/Payable/Room-Nights across finance_dashboard, workspace_dashboard (Manager & Sales),
 *         hotel_room_nights, excel_export_data, ops-commissions board & 2027 engine, and ops-vouchers;
 *         partially_cancelled excludes ONLY cancelled portion; cancelledOrdersSummary tracks actualReceived,
 *         actualPaid (RBAC-guarded), cancelFeeSupplierVnd, cancelFeeCustomerVnd, customerRefundRequired.
 *   TC04: Independent Lock vs Commission — all 4 combinations (#7.5):
 *         UNLOCKED x COMM_UNAPPROVED, LOCKED x COMM_UNAPPROVED (blocks Sales edits 409 ORDER_LOCKED),
 *         LOCKED x COMM_APPROVED, UNLOCKED x COMM_APPROVED; lock/unlock NEVER mutates commissionStatus;
 *         approve/reject/reset commission NEVER mutates isLocked.
 *   TC05: Static Zero Unicode Emoji hygiene on all 4 owned API files + this test file.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

async function importEsm(...segments) {
  return import(pathToFileURL(path.join(ROOT, ...segments)).href);
}

function makeRsa(kid = 'kid-v6829-w2b') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function mintJwt(pem, kid, { uid = 'u1', email = 'user@timestravel.vn' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const payload = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    iat: now - 10,
    exp: now + 3600
  }));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput), pem);
  return `${signingInput}.${b64url(sig)}`;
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

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;
  const projectPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  function toFsDoc(relPath, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: projectPrefix + relPath,
      fields,
      updateTime: new Date().toISOString()
    };
  }

  function setDoc(relPath, obj) {
    docs.set(relPath, JSON.parse(JSON.stringify(obj)));
  }

  function getDoc(relPath) {
    return docs.has(relPath) ? JSON.parse(JSON.stringify(docs.get(relPath))) : null;
  }

  function listPrefix(col) {
    const out = [];
    const pfx = `${col}/`;
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(pfx) && !k.slice(pfx.length).includes('/')) {
        out.push(toFsDoc(k, v));
      }
    }
    return out;
  }

  async function fetcher(url, init = {}) {
    const u = String(url || '');
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken@system.gserviceaccount.com') || u.includes('jwk')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction') && method === 'POST') {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (u.endsWith(':rollback') && method === 'POST') {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.endsWith(':batchGet') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      const rows = (body.documents || []).map((name) => {
        const rel = name.startsWith(projectPrefix) ? name.slice(projectPrefix.length) : name;
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
        return { missing: name };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (u.endsWith(':runQuery') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const col = sq.from?.[0]?.collectionId || '';
      const ff = sq.where?.fieldFilter || {};
      const fieldPath = ff.field?.fieldPath || '';
      const op = ff.op || '';
      const rawVal = ff.value || {};
      const all = listPrefix(col);
      const matched = [];
      for (const rawDoc of all) {
        const parsed = edgeAuth.parseFirestoreDoc(rawDoc) || {};
        const actual = parsed[fieldPath];
        if (op === 'EQUAL') {
          const expected = edgeAuth.parseFirestoreDoc({ fields: { v: rawVal } })?.v;
          if (String(actual ?? '') === String(expected ?? '')) {
            matched.push({ document: rawDoc });
          }
        } else if (op === 'IN') {
          const arr = (rawVal.arrayValue?.values || []).map((x) => edgeAuth.parseFirestoreDoc({ fields: { v: x } })?.v);
          if (actual !== undefined && actual !== null && arr.map(String).includes(String(actual))) {
            matched.push({ document: rawDoc });
          }
        }
      }
      return new Response(JSON.stringify(matched.length ? matched : [{ readTime: new Date().toISOString() }]), { status: 200 });
    }
    if (u.endsWith(':commit') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(projectPrefix) ? w.update.name.slice(projectPrefix.length) : w.update.name;
          const incoming = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} }) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) {
              if (fp in incoming) cur[fp] = incoming[fp];
            }
            docs.set(rel, cur);
          } else {
            docs.set(rel, incoming);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(projectPrefix) ? w.delete.slice(projectPrefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const idx = u.indexOf('/documents/');
    if (idx >= 0) {
      const pathAndQs = u.slice(idx + '/documents/'.length);
      const [rawPath] = pathAndQs.split('?');
      const rel = decodeURIComponent(rawPath);
      if (method === 'GET') {
        if (!rel.includes('/')) {
          return new Response(JSON.stringify({ documents: listPrefix(rel) }), { status: 200 });
        }
        if (docs.has(rel)) {
          return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const incoming = edgeAuth.parseFirestoreDoc({ fields: body.fields || {} }) || {};
        const cur = docs.get(rel) || {};
        const next = { ...cur, ...incoming };
        docs.set(rel, next);
        return new Response(JSON.stringify(toFsDoc(rel, next)), { status: 200 });
      }
    }

    return new Response(JSON.stringify({ error: 'UNHANDLED_MOCK_URL', url: u }), { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

const SHARED_RSA = makeRsa('kid-v6829-w2b');

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6829-w2b-secret'
  };
}

function seedCommonStaff(plat) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'preview_only',
    financeLiveConfig: {
      commissionRuleConfigured: true,
      salesCommissionRatePct: 20,
      companyRetainPct: 80,
      vatRuleConfigured: false
    }
  });
  plat.setDoc('portal_admins/sales01@timestravel.vn', {
    email: 'sales01@timestravel.vn',
    name: 'Sales Mot',
    staffId: 'NV010',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    permissions: { ops_access: true, ops_orders: true }
  });
  plat.setDoc('portal_admins/kt@timestravel.vn', {
    email: 'kt@timestravel.vn',
    name: 'Ke Toan Truong',
    staffId: 'NV005',
    staffRole: 'ops_accountant',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    permissions: {
      ops_access: true,
      ops_orders: true,
      ops_finance: true,
      ops_commissions: true,
      canApproveCancel: true,
      canLockOrder: true
    }
  });
}

test('v6.8.29 [TC01] Soft-delete strict Admin-only guard (#7.1): Sales/Accountant blocked, CODE NCC blocked, Finance blocked, Reason required, Admin clean draft allowed', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  edgeAuth.clearEdgeAuthCachesForTest();
  seedCommonStaff(plat);

  const salesJwt = await mintJwt(pem, kid, { uid: 'u_sales', email: 'sales01@timestravel.vn' });
  const accJwt = await mintJwt(pem, kid, { uid: 'u_acc', email: 'kt@timestravel.vn' });
  const adminJwt = await mintJwt(pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com' });

  const callOrders = (jwt, payload) => ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', jwt, payload),
    env,
    fetcher: plat.fetcher
  });

  // Clean draft order (no CODE, no finance)
  plat.setDoc('ops_orders/TIMESBK7101', {
    orderCode: 'TIMESBK7101', dataEnv: 'pilot', status: 'draft_unsent',
    salesEmail: 'sales01@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 5000000, actualReceived: 0, actualPaid: 0,
    primarySupplierCodeRef: '', supplierCodeConfirmed: false,
    itemIds: ['TIMESBK7101_i1'], bookedDate: '2026-12-20', createdAt: '2026-12-20T02:00:00.000Z'
  });
  plat.setDoc('ops_order_items/TIMESBK7101_i1', {
    itemId: 'TIMESBK7101_i1', orderCode: 'TIMESBK7101', serviceType: 'hotel',
    supplierName: 'Draft Hotel', supplierCodeRef: '', itemStatus: 'draft_unsent'
  });

  // Order with CODE NCC
  plat.setDoc('ops_orders/TIMESBK7102', {
    orderCode: 'TIMESBK7102', dataEnv: 'pilot', status: 'confirmed',
    salesEmail: 'sales01@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 5000000, actualReceived: 0, actualPaid: 0,
    primarySupplierCodeRef: 'CONF-8899',
    itemIds: ['TIMESBK7102_i1'], bookedDate: '2026-12-20', createdAt: '2026-12-20T02:00:00.000Z'
  });
  plat.setDoc('ops_order_items/TIMESBK7102_i1', {
    itemId: 'TIMESBK7102_i1', orderCode: 'TIMESBK7102', serviceType: 'hotel',
    supplierName: 'Confirmed Hotel', supplierCodeRef: 'CONF-8899', itemStatus: 'confirmed'
  });

  // Order with actualReceived > 0
  plat.setDoc('ops_orders/TIMESBK7103', {
    orderCode: 'TIMESBK7103', dataEnv: 'pilot', status: 'draft_unsent',
    salesEmail: 'sales01@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 5000000, actualReceived: 2000000, actualPaid: 0,
    itemIds: [], bookedDate: '2026-12-20', createdAt: '2026-12-20T02:00:00.000Z'
  });

  // Order with active voucher even if actualReceived === 0 (e.g. pending PTC)
  plat.setDoc('ops_orders/TIMESBK7104', {
    orderCode: 'TIMESBK7104', dataEnv: 'pilot', status: 'draft_unsent',
    salesEmail: 'sales01@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 5000000, actualReceived: 0, actualPaid: 0,
    itemIds: [], bookedDate: '2026-12-20', createdAt: '2026-12-20T02:00:00.000Z'
  });
  plat.setDoc('ops_vouchers_cash/PTC7104', {
    voucherNo: 'PTC7104', voucherType: 'PTC', status: 'pending', dataEnv: 'pilot',
    orderCode: 'TIMESBK7104', amount: 1000000
  });

  // 1. Sales blocked 403 SOFT_DELETE_ADMIN_ONLY
  const rSales = await callOrders(salesJwt, { action: 'soft_delete', orderCode: 'TIMESBK7101', reason: 'Tao nham don' });
  assert.equal(rSales.status, 403);
  assert.equal((await rSales.json()).error, 'SOFT_DELETE_ADMIN_ONLY');

  // 2. Accountant without canAdminSoftDelete blocked 403 SOFT_DELETE_ADMIN_ONLY
  const rAcc = await callOrders(accJwt, { action: 'soft_delete', orderCode: 'TIMESBK7101', reason: 'Tao nham don' });
  assert.equal(rAcc.status, 403);
  assert.equal((await rAcc.json()).error, 'SOFT_DELETE_ADMIN_ONLY');

  // 3. Admin without reason (or < 3 chars) blocked 400 SOFT_DELETE_REASON_REQUIRED
  const rNoReason = await callOrders(adminJwt, { action: 'soft_delete', orderCode: 'TIMESBK7101', reason: 'ab' });
  assert.equal(rNoReason.status, 400);
  assert.equal((await rNoReason.json()).error, 'SOFT_DELETE_REASON_REQUIRED');

  // 4. Admin blocked when supplier CODE exists -> 409 SOFT_DELETE_BLOCKED_HAS_SUPPLIER_CODE
  const rCode = await callOrders(adminJwt, { action: 'soft_delete', orderCode: 'TIMESBK7102', reason: 'Muon xoa don co code' });
  assert.equal(rCode.status, 409);
  assert.equal((await rCode.json()).error, 'SOFT_DELETE_BLOCKED_HAS_SUPPLIER_CODE');

  // 5. Admin blocked when receipt/payment exists -> 409 SOFT_DELETE_BLOCKED_HAS_FINANCE
  const rFin = await callOrders(adminJwt, { action: 'soft_delete', orderCode: 'TIMESBK7103', reason: 'Muon xoa don co tien' });
  assert.equal(rFin.status, 409);
  assert.equal((await rFin.json()).error, 'SOFT_DELETE_BLOCKED_HAS_FINANCE');

  // 6. Admin blocked when active voucher exists -> 409 SOFT_DELETE_BLOCKED_HAS_FINANCE
  const rVch = await callOrders(adminJwt, { action: 'soft_delete', orderCode: 'TIMESBK7104', reason: 'Muon xoa don co phieu' });
  assert.equal(rVch.status, 409);
  assert.equal((await rVch.json()).error, 'SOFT_DELETE_BLOCKED_HAS_FINANCE');

  // 7. Admin allowed on clean draft order with valid reason -> 200 + audit log recorded
  const rOk = await callOrders(adminJwt, { action: 'soft_delete', orderCode: 'TIMESBK7101', reason: 'Tao nham trung don nhap' });
  assert.equal(rOk.status, 200);
  const okJson = await rOk.json();
  assert.equal(okJson.ok, true);
  assert.equal(okJson.order.isDeleted, true);
  assert.equal(okJson.order.status, 'deleted');
  assert.equal(okJson.order.deleteReason, 'Tao nham trung don nhap');

  const auditLogs = [...plat.docs.entries()].filter(([k]) => k.startsWith('ops_audit_logs/')).map(([, v]) => v);
  assert.ok(
    auditLogs.some((a) => a.action === 'soft_delete' && a.entityId === 'TIMESBK7101' && String(a.detailJson || '').includes('Tao nham trung don nhap')),
    'Soft-delete audit log must record mandatory reason'
  );
});

test('v6.8.29 [TC02] Cancel workflow (#7.2-#7.4): request_cancel -> reject_cancel -> approve_cancel (full & partial), fees, room release, pending refund task, preserves PT/PC history', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  edgeAuth.clearEdgeAuthCachesForTest();
  seedCommonStaff(plat);

  const salesJwt = await mintJwt(pem, kid, { uid: 'u_sales', email: 'sales01@timestravel.vn' });
  const accJwt = await mintJwt(pem, kid, { uid: 'u_acc', email: 'kt@timestravel.vn' });

  const callOrders = (jwt, payload) => ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', jwt, payload),
    env,
    fetcher: plat.fetcher
  });

  // Order 1 (Full cancel test): 10M receivable, 8M NET, customer already paid 6M (PT7201), company paid NCC 4M (PC7201)
  plat.setDoc('ops_orders/TIMESBK7201', {
    orderCode: 'TIMESBK7201', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khach Huy Toan Phan', salesEmail: 'sales01@timestravel.vn', salesName: 'Sales Mot',
    branch: 'Đà Nẵng', branchCode: 'VPĐN',
    totalReceivable: 10000000, actualReceived: 6000000, totalNet: 8000000, totalPayable: 8000000, actualPaid: 4000000,
    orderProfit: 2000000, netMissingCount: 0, totalRooms: 1, totalRoomNights: 2,
    loyaltySyncState: 'NONE', itemIds: ['TIMESBK7201_i1'],
    bookedDate: '2026-12-15', checkIn: '2026-12-20', checkOut: '2026-12-22',
    createdAt: '2026-12-15T02:00:00.000Z'
  });
  plat.setDoc('ops_order_items/TIMESBK7201_i1', {
    itemId: 'TIMESBK7201_i1', orderCode: 'TIMESBK7201', serviceType: 'hotel',
    supplierCode: 'KS0001', supplierName: 'Furama Resort', supplierCodeRef: 'FUR-9901',
    checkIn: '2026-12-20', checkOut: '2026-12-22', nights: 2, roomsCount: 1, totalRooms: 1, totalRoomNights: 2,
    sellingAmount: 10000000, itemNetTotal: 8000000,
    roomLines: [{ roomName: 'Garden Deluxe', qty: 1, nights: 2, unitNet: 4000000 }],
    itemStatus: 'confirmed'
  });
  plat.setDoc('ops_vouchers_cash/PT7201', {
    voucherNo: 'PT7201', voucherType: 'PT', status: 'active', dataEnv: 'pilot',
    orderCode: 'TIMESBK7201', amount: 6000000, voucherDate: '2026-12-15'
  });
  plat.setDoc('ops_vouchers_cash/PC7201', {
    voucherNo: 'PC7201', voucherType: 'PC', status: 'active', dataEnv: 'pilot',
    orderCode: 'TIMESBK7201', amount: 4000000, voucherDate: '2026-12-16'
  });

  // Step 1: Sales requests full cancel -> pending_approval, status UNCHANGED, money & nights UNCHANGED
  const reqRes = await callOrders(salesJwt, {
    action: 'request_cancel',
    orderCode: 'TIMESBK7201',
    reason: 'Khach bi om dot xuat xin huy',
    supplierEvidenceRef: 'MAIL-FUR-CANCEL-01'
  });
  assert.equal(reqRes.status, 200);
  const reqJson = await reqRes.json();
  assert.equal(reqJson.order.cancelRequestStatus, 'pending_approval');
  assert.equal(reqJson.order.status, 'confirmed', 'request_cancel MUST NOT change order.status yet');
  assert.equal(reqJson.order.actualReceived, 6000000);
  assert.equal(reqJson.order.totalRoomNights, 2);
  assert.equal(reqJson.order.cancelHistory.length, 1);
  assert.equal(reqJson.order.cancelHistory[0].supplierEvidenceRef, 'MAIL-FUR-CANCEL-01');
  assert.equal(plat.getDoc('ops_order_items/TIMESBK7201_i1').itemStatus, 'confirmed');

  // Step 2: Sales CANNOT reject cancel (403); Accountant without reason blocked (400 CANCEL_REJECT_REASON_REQUIRED)
  const rejSales = await callOrders(salesJwt, { action: 'reject_cancel', orderCode: 'TIMESBK7201', reason: 'Tu choi' });
  assert.equal(rejSales.status, 403);

  const rejNoReason = await callOrders(accJwt, { action: 'reject_cancel', orderCode: 'TIMESBK7201', reason: '   ' });
  assert.equal(rejNoReason.status, 400);
  assert.equal((await rejNoReason.json()).error, 'CANCEL_REJECT_REASON_REQUIRED');

  // Step 3: Accountant rejects cancel with reason -> cancelRequestStatus = 'rejected', status stays 'confirmed'
  const rejOk = await callOrders(accJwt, {
    action: 'reject_cancel',
    orderCode: 'TIMESBK7201',
    reason: 'Thieu email xac nhan mien phi huy tu NCC'
  });
  assert.equal(rejOk.status, 200);
  const rejJson = await rejOk.json();
  assert.equal(rejJson.order.cancelRequestStatus, 'rejected');
  assert.equal(rejJson.order.status, 'confirmed');
  assert.equal(rejJson.order.cancelHistory.length, 2);

  // Step 4: Sales re-requests with evidence -> Accountant approves full cancel via alias approve_cancel
  await callOrders(salesJwt, {
    action: 'request_cancel',
    orderCode: 'TIMESBK7201',
    reason: 'Da bo sung email xac nhan tu Furama',
    supplierEvidenceRef: 'MAIL-FUR-CANCEL-02'
  });

  // Sales CANNOT approve cancel -> 403
  const appSales = await callOrders(salesJwt, { action: 'approve_cancel', orderCode: 'TIMESBK7201' });
  assert.equal(appSales.status, 403);

  const appRes = await callOrders(accJwt, {
    action: 'approve_cancel',
    orderCode: 'TIMESBK7201',
    cancelFeeSupplierVnd: 1000000,
    cancelFeeCustomerVnd: 1500000,
    supplierRoomReleased: true,
    inventoryReleaseSource: 'commit',
    reason: 'NCC xac nhan nha phong, phi huy khach 1.5tr'
  });
  assert.equal(appRes.status, 200);
  const appJson = await appRes.json();
  assert.equal(appJson.order.status, 'cancelled');
  assert.equal(appJson.order.cancelRequestStatus, 'approved');
  assert.equal(appJson.order.cancelFeeSupplierVnd, 1000000);
  assert.equal(appJson.order.cancelFeeCustomerVnd, 1500000);
  assert.equal(appJson.order.supplierRoomReleased, true);
  assert.equal(appJson.inventoryReleaseMeta.releasedNights, 2);
  assert.equal(appJson.inventoryReleaseMeta.source, 'commit');
  assert.equal(appJson.inventoryReleaseMeta.perNight.length, 2);
  // Refund calculation: actualReceived (6,000,000) - cancelFeeCustomerVnd (1,500,000) = 4,500,000
  assert.equal(appJson.order.customerRefundRequired, 4500000);
  assert.equal(appJson.order.refundTaskStatus, 'pending_disbursement');
  assert.equal(appJson.refundTask.autoTransferred, false);
  // Prior PT/PC history 100% preserved (NEVER auto-deducted or auto-created PC!)
  assert.equal(appJson.order.actualReceived, 6000000);
  assert.equal(appJson.order.actualPaid, 4000000);
  assert.ok(plat.getDoc('ops_vouchers_cash/PT7201'));
  assert.ok(plat.getDoc('ops_vouchers_cash/PC7201'));
  const allVoucherDocs = [...plat.docs.keys()].filter((k) => k.startsWith('ops_vouchers_cash/'));
  assert.equal(allVoucherDocs.length, 2, 'Approve cancel MUST NEVER auto-create a PC disbursement voucher');

  // Order 2 (Partial cancel test): 2 hotel items (i1 = 6M sell / 4.5M net / 2 nights; i2 = 4M sell / 3.5M net / 2 nights)
  // Customer paid 10M, cancel i2 with cancelFeeCustomerVnd = 500k -> active 6M, refund = 10M - 6M - 0.5M = 3.5M
  plat.setDoc('ops_orders/TIMESBK7202', {
    orderCode: 'TIMESBK7202', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khach Huy Mot Phan', salesEmail: 'sales01@timestravel.vn', salesName: 'Sales Mot',
    branch: 'Đà Nẵng', branchCode: 'VPĐN',
    totalReceivable: 10000000, actualReceived: 10000000, totalNet: 8000000, totalPayable: 8000000, actualPaid: 5000000,
    orderProfit: 2000000, netMissingCount: 0, totalRooms: 2, totalRoomNights: 4,
    itemIds: ['TIMESBK7202_i1', 'TIMESBK7202_i2'],
    bookedDate: '2026-12-15', checkIn: '2026-12-20', checkOut: '2026-12-24',
    createdAt: '2026-12-15T02:00:00.000Z'
  });
  plat.setDoc('ops_order_items/TIMESBK7202_i1', {
    itemId: 'TIMESBK7202_i1', orderCode: 'TIMESBK7202', serviceType: 'hotel',
    supplierCode: 'KS0001', supplierName: 'Hotel Active', supplierCodeRef: 'ACT-1',
    checkIn: '2026-12-20', checkOut: '2026-12-22', nights: 2, roomsCount: 1, totalRooms: 1, totalRoomNights: 2,
    sellingAmount: 6000000, lineSellTotal: 6000000,
    roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 2250000 }],
    itemStatus: 'confirmed'
  });
  plat.setDoc('ops_order_items/TIMESBK7202_i2', {
    itemId: 'TIMESBK7202_i2', orderCode: 'TIMESBK7202', serviceType: 'hotel',
    supplierCode: 'KS0002', supplierName: 'Hotel Cancelled', supplierCodeRef: 'CAN-2',
    checkIn: '2026-12-22', checkOut: '2026-12-24', nights: 2, roomsCount: 1, totalRooms: 1, totalRoomNights: 2,
    sellingAmount: 4000000, lineSellTotal: 4000000,
    roomLines: [{ roomName: 'Superior', qty: 1, nights: 2, unitNet: 1750000 }],
    itemStatus: 'confirmed'
  });

  const partialReq = await callOrders(salesJwt, {
    action: 'request_cancel',
    orderCode: 'TIMESBK7202',
    itemIds: ['TIMESBK7202_i2'],
    reason: 'Khach bo chang 2'
  });
  assert.equal(partialReq.status, 200);
  const partialReqJson = await partialReq.json();
  assert.equal(partialReqJson.cancelRequest.cancelScope, 'partial');
  assert.equal(partialReqJson.order.status, 'confirmed');

  const partialApp = await callOrders(accJwt, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK7202',
    itemIds: ['TIMESBK7202_i2'],
    cancelFeeSupplierVnd: 300000,
    cancelFeeCustomerVnd: 500000,
    supplierRoomReleased: true,
    reason: 'Duyet huy chang 2'
  });
  assert.equal(partialApp.status, 200);
  const pJson = await partialApp.json();
  assert.equal(pJson.order.status, 'partially_cancelled');
  assert.equal(pJson.order.cancelRequestStatus, 'approved');
  assert.equal(pJson.order.totalReceivable, 6000000, 'Partial cancel keeps only active item receivable');
  assert.equal(pJson.order.totalNet, 4500000, 'Partial cancel keeps only active item NET');
  assert.equal(pJson.order.orderProfit, 1500000, 'Partial cancel profit = 6M - 4.5M');
  assert.equal(pJson.order.totalRoomNights, 2, 'Partial cancel keeps only active item nights');
  assert.equal(pJson.order.customerRefundRequired, 3500000, '10M paid - 6M active - 0.5M fee = 3.5M refund');
  assert.equal(pJson.order.refundTaskStatus, 'pending_disbursement');
  assert.equal(plat.getDoc('ops_order_items/TIMESBK7202_i1').itemStatus, 'confirmed');
  assert.equal(plat.getDoc('ops_order_items/TIMESBK7202_i2').itemStatus, 'cancelled');
});

test('v6.8.29 [TC03] Reports, Dashboard, Room-Nights, Commissions & Vouchers exclude full cancelled (0 contribution) and cancelled part of partial_cancelled while tracking cancelledOrdersSummary', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  edgeAuth.clearEdgeAuthCachesForTest();
  seedCommonStaff(plat);

  const accJwt = await mintJwt(pem, kid, { uid: 'u_acc', email: 'kt@timestravel.vn' });
  const salesJwt = await mintJwt(pem, kid, { uid: 'u_sales', email: 'sales01@timestravel.vn' });

  // 1. Active normal order: 10M rev, 7M NET, 3M profit, 8M received, 5M paid, 3 nights
  const ordActive = {
    orderCode: 'TIMESBK7301', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khach Active', salesEmail: 'sales01@timestravel.vn', salesName: 'Sales Mot', salesStaffId: 'NV010',
    branch: 'Đà Nẵng', branchCode: 'VPĐN',
    totalReceivable: 10000000, actualReceived: 8000000, totalNet: 7000000, totalPayable: 7000000, actualPaid: 5000000,
    orderProfit: 3000000, netMissingCount: 0, totalRooms: 1, totalRoomNights: 3,
    isLocked: false, commissionStatus: 'pending',
    itemIds: ['TIMESBK7301_i1'], bookedDate: '2026-12-10', checkIn: '2026-12-12', checkOut: '2026-12-15',
    createdAt: '2026-12-10T02:00:00.000Z'
  };
  plat.setDoc('ops_orders/TIMESBK7301', ordActive);
  plat.setDoc('ops_order_items/TIMESBK7301_i1', {
    itemId: 'TIMESBK7301_i1', orderCode: 'TIMESBK7301', serviceType: 'hotel',
    supplierCode: 'KS0010', supplierName: 'Active Resort',
    checkIn: '2026-12-12', checkOut: '2026-12-15', nights: 3, roomsCount: 1,
    roomLines: [{ roomName: 'Ocean', qty: 1, nights: 3, unitNet: 2333333 }],
    itemStatus: 'confirmed'
  });

  // 2. Full cancelled order: 50M original rev, 40M NET -> MUST contribute 0 to ALL active KPIs/nights/commissions!
  //    Still tracks actualReceived=20M, actualPaid=10M, cancelFeeSupplier=2M, cancelFeeCustomer=3M, refundRequired=17M in cancelledOrdersSummary!
  const ordCancelled = {
    orderCode: 'TIMESBK7302', dataEnv: 'pilot', status: 'cancelled',
    guestRepName: 'Khach Da Huy', salesEmail: 'sales01@timestravel.vn', salesName: 'Sales Mot', salesStaffId: 'NV010',
    branch: 'Đà Nẵng', branchCode: 'VPĐN',
    totalReceivable: 50000000, actualReceived: 20000000, totalNet: 40000000, totalPayable: 40000000, actualPaid: 10000000,
    orderProfit: 10000000, netMissingCount: 0, totalRooms: 5, totalRoomNights: 10,
    cancelFeeSupplierVnd: 2000000, cancelFeeCustomerVnd: 3000000,
    customerRefundRequired: 17000000, customerRefundRemaining: 17000000,
    refundTaskStatus: 'pending_disbursement', hasPendingRefund: true,
    isLocked: false, commissionStatus: 'pending',
    itemIds: ['TIMESBK7302_i1'], bookedDate: '2026-12-11', checkIn: '2026-12-16', checkOut: '2026-12-18',
    createdAt: '2026-12-11T02:00:00.000Z'
  };
  plat.setDoc('ops_orders/TIMESBK7302', ordCancelled);
  plat.setDoc('ops_order_items/TIMESBK7302_i1', {
    itemId: 'TIMESBK7302_i1', orderCode: 'TIMESBK7302', serviceType: 'hotel',
    supplierCode: 'KS0010', supplierName: 'Active Resort',
    checkIn: '2026-12-16', checkOut: '2026-12-18', nights: 2, roomsCount: 5,
    roomLines: [{ roomName: 'Villa', qty: 5, nights: 2, unitNet: 4000000 }],
    itemStatus: 'cancelled'
  });
  plat.setDoc('ops_vouchers_cash/PT7302', {
    voucherNo: 'PT7302', voucherType: 'PT', status: 'active', dataEnv: 'pilot',
    orderCode: 'TIMESBK7302', amount: 20000000, voucherDate: '2026-12-11'
  });

  // 3. Partially cancelled order: header still carries legacy 12M/9M, items have i1 active (6M rev / 4M NET / 2 nights) & i2 cancelled (6M rev / 5M NET / 2 nights)
  //    MUST contribute ONLY active portion (6M rev, 4M NET, 2M profit, 2 nights)!
  const ordPartial = {
    orderCode: 'TIMESBK7303', dataEnv: 'pilot', status: 'partially_cancelled',
    guestRepName: 'Khach Huy Mot Phan', salesEmail: 'sales01@timestravel.vn', salesName: 'Sales Mot', salesStaffId: 'NV010',
    branch: 'Đà Nẵng', branchCode: 'VPĐN',
    totalReceivable: 12000000, actualReceived: 12000000, totalNet: 9000000, totalPayable: 9000000, actualPaid: 4000000,
    orderProfit: 3000000, netMissingCount: 0, totalRooms: 2, totalRoomNights: 4,
    cancelFeeSupplierVnd: 500000, cancelFeeCustomerVnd: 1000000,
    customerRefundRequired: 5000000, customerRefundRemaining: 5000000,
    refundTaskStatus: 'pending_disbursement', hasPendingRefund: true,
    isLocked: false, commissionStatus: 'pending',
    itemIds: ['TIMESBK7303_i1', 'TIMESBK7303_i2'], bookedDate: '2026-12-12', checkIn: '2026-12-20', checkOut: '2026-12-22',
    createdAt: '2026-12-12T02:00:00.000Z'
  };
  plat.setDoc('ops_orders/TIMESBK7303', ordPartial);
  plat.setDoc('ops_order_items/TIMESBK7303_i1', {
    itemId: 'TIMESBK7303_i1', orderCode: 'TIMESBK7303', serviceType: 'hotel',
    supplierCode: 'KS0010', supplierName: 'Active Resort',
    checkIn: '2026-12-20', checkOut: '2026-12-22', nights: 2, roomsCount: 1,
    lineSellTotal: 6000000, itemNetTotal: 4000000,
    roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 2000000 }],
    itemStatus: 'confirmed'
  });
  plat.setDoc('ops_order_items/TIMESBK7303_i2', {
    itemId: 'TIMESBK7303_i2', orderCode: 'TIMESBK7303', serviceType: 'hotel',
    supplierCode: 'KS0010', supplierName: 'Active Resort',
    checkIn: '2026-12-20', checkOut: '2026-12-22', nights: 2, roomsCount: 1,
    lineSellTotal: 6000000, itemNetTotal: 5000000,
    roomLines: [{ roomName: 'Deluxe Cancelled', qty: 1, nights: 2, unitNet: 2500000 }],
    itemStatus: 'cancelled'
  });

  // Seed active index buckets for finance_hub_summary
  const buckets = { 0: {}, 1: {}, 2: {}, 3: {} };
  for (const o of [ordActive, ordCancelled, ordPartial]) {
    buckets[opsSchema.hashOrderCode(o.orderCode)][o.orderCode] = opsSchema.encodeOrderIndexEntry(o);
  }
  for (let i = 0; i < 4; i++) {
    plat.setDoc(`ops_order_index/pilot_active_${i}`, { entries: buckets[i] });
  }

  // Expected active totals: Active (10M rev / 7M net / 3M profit / 3 nights) + Partial active (6M rev / 4M net / 2M profit / 2 nights)
  // = 16M rev, 11M net/payable, 5M profit, 5 nights! (Full cancelled 50M/40M/10 nights = ZERO!)

  // A. finance_dashboard (Accountant)
  const finRes = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, {
      action: 'finance_dashboard', periodMode: 'month', month: '2026-12'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(finRes.ok, true);
  assert.equal(finRes.metrics.totalReceivable, 16000000, 'finance_dashboard must exclude full cancelled & cancelled part of partial');
  assert.equal(finRes.metrics.totalPayable, 11000000);
  assert.equal(finRes.metrics.orderProfitOperational, 5000000);
  assert.equal(finRes.cancelledOrdersSummary.cancelledCount, 1);
  assert.equal(finRes.cancelledOrdersSummary.partiallyCancelledCount, 1);
  assert.equal(finRes.cancelledOrdersSummary.totalActualReceived, 32000000);
  assert.equal(finRes.cancelledOrdersSummary.totalActualPaid, 14000000);
  assert.equal(finRes.cancelledOrdersSummary.totalCancelFeeSupplierVnd, 2500000);
  assert.equal(finRes.cancelledOrdersSummary.totalCancelFeeCustomerVnd, 4000000);
  assert.equal(finRes.cancelledOrdersSummary.totalCustomerRefundRequired, 22000000);

  // B. workspace_dashboard (Manager/Accountant)
  const dashAcc = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, {
      action: 'workspace_dashboard', mode: 'custom', fromIso: '2026-12-01', toIso: '2026-12-31'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(dashAcc.ok, true);
  assert.equal(dashAcc.finance4Groups.group1OnOrders.totalReceivable, 16000000);
  assert.equal(dashAcc.finance4Groups.group1OnOrders.totalPayable, 11000000);
  assert.equal(dashAcc.heroOrderProfit.value, 5000000);
  assert.equal(dashAcc.cancelledOrdersSummary.cancelledCount, 1);
  assert.equal(dashAcc.cancelledOrdersSummary.totalCustomerRefundRequired, 22000000);
  assert.equal(dashAcc.cancelledOrdersSummary.totalActualPaid, 14000000);

  // C. workspace_dashboard (Sales) -> same active totals, actualPaid STRIPPED from cancelledOrdersSummary!
  const dashSales = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', salesJwt, {
      action: 'workspace_dashboard', mode: 'custom', fromIso: '2026-12-01', toIso: '2026-12-31'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(dashSales.ok, true);
  assert.equal(dashSales.myMetrics.totalReceivable, 16000000);
  assert.equal(dashSales.myMetrics.orderProfit, 5000000);
  assert.equal(dashSales.cancelledOrdersSummary.cancelledCount, 1);
  assert.equal(dashSales.cancelledOrdersSummary.totalActualPaid, undefined, 'Sales must NEVER see actualPaid in cancelledOrdersSummary');

  // D. hotel_room_nights -> ONLY 3 + 2 = 5 nights (0 from full cancelled 10 nights, 0 from cancelled item 2 nights)
  const rnRes = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, {
      action: 'hotel_room_nights', year: '2026', month: '12'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(rnRes.ok, true);
  assert.equal(rnRes.totalRoomNights, 5);
  assert.equal(rnRes.cancelledOrdersSummary.cancelledCount, 1);

  // E. ops-commissions board (even with includeCancelled: true -> cancelled contributes 0 to totals; partial uses active 2M profit!)
  const commRes = await (await commMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-commissions', accJwt, {
      action: 'board', ym: '2026-12', includeCancelled: true
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(commRes.ok, true);
  assert.equal(commRes.summary.totalBaseProfit, 5000000, '3M active + 2M partial active (0 from cancelled 10M)');
  assert.equal(commRes.summary.totalSalesCommission, 1000000, '20% of 5M = 1M');
  assert.equal(commRes.summary.totalCompanyRetained, 4000000, '80% of 5M = 4M');

  // F. ops-vouchers list (preserves PT7302 on cancelled order & shows active totalReceivable=0 while preserving actualReceived/fees/refund)
  const vList = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'list', orderCode: 'TIMESBK7302'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(vList.ok, true);
  assert.equal(vList.vouchers.length, 1, 'PT7302 history preserved on cancelled order');
  assert.equal(vList.order.totalReceivable, 0);
  assert.equal(vList.order.remainingReceivable, 0);
  assert.equal(vList.order.actualReceived, 20000000);
  assert.equal(vList.order.customerRefundRequired, 17000000);

  // G. ops-vouchers finance_hub_summary -> excludes cancelled from pendingCommissionCount, tracks pendingRefundOrdersCount & cancelledOrdersSummary
  const hubRes = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'finance_hub_summary', ym: '2026-12'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(hubRes.ok, true);
  assert.equal(hubRes.summary.pendingCommissionCount, 2, 'Active + partial only (cancelled excluded)');
  assert.equal(hubRes.summary.pendingRefundOrdersCount, 2, 'Both full cancelled & partial cancelled have pending refund tasks');
  assert.equal(hubRes.cancelledOrdersSummary.cancelledCount, 1);
  assert.equal(hubRes.cancelledOrdersSummary.partiallyCancelledCount, 1);
  assert.equal(hubRes.cancelledOrdersSummary.totalCustomerRefundRequired, 22000000);
});

test('v6.8.29 [TC04] Independent Lock vs Commission — all 4 combinations (#7.5): locking never approves commission; approving/rejecting/resetting commission never locks/unlocks order; 409 ORDER_LOCKED for Sales', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  edgeAuth.clearEdgeAuthCachesForTest();
  seedCommonStaff(plat);

  const salesJwt = await mintJwt(pem, kid, { uid: 'u_sales', email: 'sales01@timestravel.vn' });
  const accJwt = await mintJwt(pem, kid, { uid: 'u_acc', email: 'kt@timestravel.vn' });

  const callOrders = (jwt, payload) => ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', jwt, payload),
    env,
    fetcher: plat.fetcher
  });
  const callComm = (jwt, payload) => commMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-commissions', jwt, payload),
    env,
    fetcher: plat.fetcher
  });

  // Seed order starting in Combo 1: UNLOCKED x COMM_UNAPPROVED
  plat.setDoc('ops_orders/TIMESBK7501', {
    orderCode: 'TIMESBK7501', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khach Doc Lap', salesEmail: 'sales01@timestravel.vn', salesName: 'Sales Mot',
    branch: 'Đà Nẵng', branchCode: 'VPĐN',
    totalReceivable: 10000000, actualReceived: 10000000, totalNet: 8000000, totalPayable: 8000000,
    orderProfit: 2000000, netMissingCount: 0,
    isLocked: false, commissionStatus: 'pending',
    itemIds: [], bookedDate: '2026-12-18', createdAt: '2026-12-18T02:00:00.000Z'
  });

  // Combo 1 (UNLOCKED x COMM_UNAPPROVED): Sales can edit unlocked order
  const editUnlocked = await callOrders(salesJwt, {
    action: 'update_header', orderCode: 'TIMESBK7501', patch: { internalNote: 'Sales edit ok' }
  });
  assert.equal(editUnlocked.status, 200);

  // Transition to Combo 2 (LOCKED x COMM_UNAPPROVED): lock_order MUST NOT approve commission!
  const lockRes = await (await callOrders(accJwt, {
    action: 'lock_order', orderCode: 'TIMESBK7501', reason: 'Khoa de doi soat'
  })).json();
  assert.equal(lockRes.ok, true);
  assert.equal(lockRes.order.isLocked, true);
  assert.equal(lockRes.order.commissionStatus, 'pending', 'Locking order MUST NEVER overwrite commissionStatus');
  assert.equal(lockRes.lockCommissionCombo.comboCode, 'LOCKED__COMM_UNAPPROVED');

  // Sales attempting edit while LOCKED -> 409 ORDER_LOCKED!
  const editLocked = await callOrders(salesJwt, {
    action: 'update_header', orderCode: 'TIMESBK7501', patch: { internalNote: 'Should be blocked' }
  });
  assert.equal(editLocked.status, 409);
  assert.equal((await editLocked.json()).error, 'ORDER_LOCKED');

  // Transition to Combo 3 (LOCKED x COMM_APPROVED): approve commission keeps isLocked === true
  const appLocked = await (await callComm(accJwt, {
    action: 'approve', orderCode: 'TIMESBK7501', reason: 'Duyet HH khi don dang khoa'
  })).json();
  assert.equal(appLocked.ok, true);
  assert.equal(appLocked.order.isLocked, true, 'Approving commission preserves isLocked=true');
  assert.equal(appLocked.order.commissionStatus, 'approved');
  assert.equal(appLocked.lockCommissionCombo.comboCode, 'LOCKED__COMM_APPROVED');

  // Transition to Combo 4 (UNLOCKED x COMM_APPROVED): unlock_order MUST NOT reset commissionStatus!
  const unlockRes = await (await callOrders(accJwt, {
    action: 'unlock_order', orderCode: 'TIMESBK7501', reason: 'Mo khoa sua ghi chu'
  })).json();
  assert.equal(unlockRes.ok, true);
  assert.equal(unlockRes.order.isLocked, false);
  assert.equal(unlockRes.order.commissionStatus, 'approved', 'Unlocking order MUST NEVER overwrite commissionStatus');
  assert.equal(unlockRes.lockCommissionCombo.comboCode, 'UNLOCKED__COMM_APPROVED');

  // Also verify ops-commissions reject/reset on an UNLOCKED order keeps isLocked=false, and approving on UNLOCKED keeps isLocked=false!
  const resetRes = await (await callComm(accJwt, {
    action: 'reset', orderCode: 'TIMESBK7501', reason: 'Dat lai cho duyet'
  })).json();
  assert.equal(resetRes.ok, true);
  assert.equal(resetRes.order.isLocked, false);
  assert.equal(resetRes.order.commissionStatus, 'pending');
  assert.equal(resetRes.lockCommissionCombo.comboCode, 'UNLOCKED__COMM_UNAPPROVED');

  const appUnlocked = await (await callComm(accJwt, {
    action: 'approve', orderCode: 'TIMESBK7501', reason: 'Duyet HH khi don KHONG khoa'
  })).json();
  assert.equal(appUnlocked.ok, true);
  assert.equal(appUnlocked.order.isLocked, false, 'Approving commission MUST NEVER force isLocked=true');
  assert.equal(appUnlocked.order.commissionStatus, 'approved');
  assert.equal(appUnlocked.lockCommissionCombo.comboCode, 'UNLOCKED__COMM_APPROVED');

  // Lock via ops-commissions lock_order then reject commission -> isLocked MUST remain true!
  const lockViaComm = await (await callComm(accJwt, {
    action: 'lock_order', orderCode: 'TIMESBK7501', reason: 'Khoa qua ops-commissions'
  })).json();
  assert.equal(lockViaComm.ok, true);
  assert.equal(lockViaComm.order.isLocked, true);
  assert.equal(lockViaComm.order.commissionStatus, 'approved');

  const rejLocked = await (await callComm(accJwt, {
    action: 'reject', orderCode: 'TIMESBK7501', reason: 'Khong duyet HH nhung van giu khoa'
  })).json();
  assert.equal(rejLocked.ok, true);
  assert.equal(rejLocked.order.isLocked, true, 'Rejecting commission MUST NEVER force isLocked=false');
  assert.equal(rejLocked.order.commissionStatus, 'rejected');
  assert.equal(rejLocked.lockCommissionCombo.comboCode, 'LOCKED__COMM_UNAPPROVED');

  // Unlock via ops-commissions unlock_order -> commissionStatus MUST remain 'rejected' (NOT overwritten to 'unlocked')
  const unlockViaComm = await (await callComm(accJwt, {
    action: 'unlock_order', orderCode: 'TIMESBK7501', reason: 'Mo khoa qua ops-commissions'
  })).json();
  assert.equal(unlockViaComm.ok, true);
  assert.equal(unlockViaComm.order.isLocked, false);
  assert.equal(unlockViaComm.order.commissionStatus, 'rejected', 'ops-commissions unlock_order MUST preserve commissionStatus');
});

test('v6.8.29 [TC05] Zero Unicode Emoji hygiene on all owned files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const files = [
    'functions/api/ops-orders.js',
    'functions/api/ops-reports.js',
    'functions/api/ops-commissions.js',
    'functions/api/ops-vouchers.js',
    'tests/v6829_cancel_lock_reports.test.cjs'
  ];
  for (const rel of files) {
    const src = readText(rel);
    assert.equal(emojiRe.test(src), false, `${rel} must contain ZERO Unicode Emoji`);
  }
});
