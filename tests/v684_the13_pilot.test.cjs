'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const { Window } = loadHappyDom();

function makeRsa(kid = 'kid-v684') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'ctv', isSuperAdmin = false, iat = Math.floor(Date.now() / 1000) - 5, extra = {} }) {
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600,
      ...extra
    },
    pem,
    { kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const calls = [];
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
      updateTime: '2026-12-20T05:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method });
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v684' }), { status: 200 });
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

  return { docs, calls, setDoc, getDoc, fetcher };
}

test('v6.8.4 [#2 & #10] 7-char referral One-Truth (Founder pair BOOKTIM, no auto-pad) + 2-tier lock guard & tt_ctv_sess clear', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const { pem, pubJwk, kid } = makeRsa('kid-v684-lock');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v684-secret'
  };

  edgeAuth.clearEdgeAuthCachesForTest();
  // Founder pair unified to BOOKTIM without conflict
  const resolved = edgeAuth.resolveStaffCodeAssignments([
    { name: 'Mai Khánh Linh 1', email: 'book.timestravel@gmail.com', active: true, emailVerified: true },
    { name: 'Mai Khánh Linh 2', email: 'founder@timestravel.vn', active: true, emailVerified: true },
    { name: 'Unknown Short', email: 'abc@timestravel.vn', active: true, emailVerified: true },
    { name: 'Shared Box', email: 'booking@timestravel.vn', active: true, emailVerified: true, isSharedMailbox: true }
  ]);
  assert.equal(resolved[0].staffCode, 'BOOKTIM');
  assert.equal(resolved[0].staffCodeConflict, false);
  assert.equal(resolved[1].staffCode, 'BOOKTIM');
  assert.equal(resolved[1].staffCodeConflict, false);
  assert.equal(resolved[2].staffCode, '');
  assert.equal(resolved[2].needsExplicitCode7, true);
  assert.equal(resolved[3].staffCode, '');

  // Lock registry blocks locked account + clears exact cookie tt_ctv_sess + enforces minIatSec after unlock
  const nowSec = Math.floor(Date.now() / 1000);
  plat.setDoc('ops_account_locks/pilot_registry', {
    byEmail: {
      'dummy1@pilot.timestravel.test': { locked: true, staffId: 'NV901', reason: 'Pilot locked' },
      'dummy2@pilot.timestravel.test': { locked: false, staffId: 'NV902', minIatSec: nowSec }
    },
    byUid: {}
  });
  const locked = await edgeAuth.assertNotLoginLockedEdge(env, {
    email: 'dummy1@pilot.timestravel.test',
    uid: 'u_d1',
    iatSec: nowSec + 10,
    bypassCache: true
  }, plat.fetcher);
  assert.equal(locked.locked, true);
  assert.equal(locked.error, 'ACCOUNT_LOGIN_LOCKED');
  assert.ok(locked.clearCookieHeader.startsWith('tt_ctv_sess=;'));

  const staleOldSess = await edgeAuth.assertNotLoginLockedEdge(env, {
    email: 'dummy2@pilot.timestravel.test',
    uid: 'u_d2',
    iatSec: nowSec - 60,
    bypassCache: true
  }, plat.fetcher);
  assert.equal(staleOldSess.locked, true, 'Pre-unlock session (iat < minIatSec) must NOT revive');

  const freshSess = await edgeAuth.assertNotLoginLockedEdge(env, {
    email: 'dummy2@pilot.timestravel.test',
    uid: 'u_d2',
    iatSec: nowSec + 5,
    bypassCache: true
  }, plat.fetcher);
  assert.equal(freshSess.locked, false, 'Fresh session after unlock (iat >= minIatSec) must pass');

  // Verify backdoor endpoints block locked JWTs with 403 ACCOUNT_LOGIN_LOCKED
  const lockedJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_d1', email: 'dummy1@pilot.timestravel.test', isSuperAdmin: true });
  for (const apiRel of ['voucher-catalog.js', 'hotel-media.js', 'ctv-export.js', 'media-upload.js']) {
    const mod = await importEsm('functions', 'api', apiRel);
    const res = await mod.onRequestPost({
      request: new Request(`https://ctv.timestravel.vn/api/${apiRel}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${lockedJwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `${apiRel} must block locked account with 403`);
    const body = await res.json();
    assert.equal(body.error, 'ACCOUNT_LOGIN_LOCKED');
    assert.ok(String(res.headers.get('Set-Cookie') || '').includes('tt_ctv_sess=;'));
  }
});

test('v6.8.4 [#3, #4, #5, #6] Scheme C codes, TIMESBK0126 GMT+7, VPPT=Phu Tho, 3-Tier Commit+LOCK & encodeOrderIndexEntry <= 350B', async () => {
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  assert.equal(schema.formatSupplierCodeByType('hotel', 1), 'KS0001');
  assert.equal(schema.formatSupplierCodeByType('car', 12), 'XE0012');
  assert.equal(schema.formatSupplierCodeByType('ticket', 3), 'VE0003');
  assert.equal(schema.formatSupplierCodeByType('flight', 7), 'MB0007');
  assert.equal(schema.formatSupplierCodeByType('landtour', 9), 'LT0009');
  assert.equal(schema.formatSupplierCodeByType('other', 4), 'KHAC0004');
  assert.equal(schema.formatBookingOrderCode(1, '26'), 'TIMESBK0126');
  assert.equal(schema.formatBookingOrderCode(100, '27'), 'TIMESBK10027');
  assert.equal(schema.formatCanonicalBranchCode('Phú Thọ'), 'VPPT');
  assert.equal(schema.formatCanonicalBranchCode('Đà Nẵng'), 'VPĐN');
  assert.equal(schema.formatCanonicalBranchCode('Hà Nội'), 'VPHN');
  assert.equal(schema.formatCanonicalBranchCode('ONLINE'), 'ONLINE');
  assert.equal(schema.buildVatDocId('TIMESBK0126'), 'VAT-TIMESBK0126');
  assert.equal(schema.buildCommissionDocId('TIMESBK0126'), 'HH-TIMESBK0126');
  assert.equal(schema.formatStaffInternalId(1), 'NV001');
  assert.equal(schema.formatStaffInternalId(1000), 'NV1000');
  assert.equal(schema.formatCtvDisplayCode(1), 'CTV0001');
  assert.equal(schema.formatCustomerDisplayCode(1), 'KH0001');

  // Sparse encodeOrderIndexEntry <= 350B even with all 6 sparse flags
  const encoded = schema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK0126',
    orderType: 'BOOKING',
    status: 'confirmed',
    guestRepName: 'Nguyen Van An',
    guestPhone: '0912345678',
    ctvName: 'CTV Minh Anh',
    salesEmail: 'sales06@timestravel.vn',
    salesName: 'Phung Duc Toan',
    salesStaffId: 'NV004',
    branch: 'Phú Thọ',
    branchCode: 'VPPT',
    primaryServiceName: 'Shilla Monogram',
    itemCount: 2,
    checkIn: '2026-12-22',
    checkOut: '2026-12-24',
    totalRooms: 2,
    primarySupplierCodeRef: 'CONF8899',
    totalReceivable: 9800000,
    actualReceived: 5000000,
    totalPayable: 8200000,
    actualPaid: 0,
    isLocked: true,
    commissionStatus: 'approved',
    invoiceStatus: 'issued',
    deleteRequested: true,
    netMissingCount: 1
  });
  const bytes = Buffer.byteLength(encoded, 'utf8');
  assert.ok(bytes <= 350, `encodeOrderIndexEntry with all sparse flags must stay <= 350B (got ${bytes}B)`);

  // 3-Tier Commit & LOCK Reconciliation: zero double-deduction, unsold LOCK not in actualSoldNights
  const commitRes = fin.reconcileSupplierCommitPool(
    {
      supplierCode: 'KS0001',
      hasCommitContract: true,
      totalCommitQuota: 50,
      unit: 'phòng',
      lockBatches: [
        { lockId: 'L1', codeRef: 'LOCK-88', roomName: 'Deluxe Ocean', rooms: 5, checkIn: '2026-12-20', checkOut: '2026-12-22', confirmed: true }
      ]
    },
    [
      // Tier 3 Auto-Absorption: individual guest CODE sold from LOCK nights -> 2 rooms x 2 nights = 4 nights
      { orderCode: 'TIMESBK0126', serviceType: 'hotel', supplierCode: 'KS0001', supplierCodeRef: 'GUEST-99', itemStatus: 'confirmed', roomLines: [{ roomName: 'Deluxe Ocean', qty: 2, checkIn: '2026-12-20', checkOut: '2026-12-22' }] },
      // Unconfirmed order (no CODE) -> pendingConfirmationNights ONLY, never deducted!
      { orderCode: 'TIMESBK0226', serviceType: 'hotel', supplierCode: 'KS0001', supplierCodeRef: '', itemStatus: 'waiting_supplier', roomLines: [{ roomName: 'Deluxe Ocean', qty: 3, checkIn: '2026-12-25', checkOut: '2026-12-26' }] }
    ]
  );
  assert.equal(commitRes.lockReservedNights, 10);
  assert.equal(commitRes.soldFromLockNights, 4);
  assert.equal(commitRes.lockUnsoldNights, 6);
  assert.equal(commitRes.commitDeductedNights, 10, 'LOCK sale with individual guest CODE must NOT double-deduct Commit');
  assert.equal(commitRes.actualSoldNights, 4, 'Unsold LOCK nights must NOT be counted as actual sold nights');
  assert.equal(commitRes.pendingConfirmationNights, 3);
  assert.equal(commitRes.remainingCommitNights, 40);

  // Non-Commit hotel NEVER reports remainingCommitNights === 0
  const nonCommit = fin.reconcileSupplierCommitPool({ supplierCode: 'KS0002', hasCommitContract: false }, []);
  assert.equal(nonCommit.hasCommitContract, false);
  assert.equal(nonCommit.remainingCommitNights, null);
});

test('v6.8.4 [#7, #8, #10, #11] Sales Dashboard zero-peer-leak, OpEx anti-double-count, VAT 1-1 independent of lock, Lan Anh 1-click HH, Sales 403 delete & Pilot dummy-only staff lock', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const invoicesMod = await importEsm('functions', 'api', 'ops-invoices.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v684-e2e');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v684-secret'
  };
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only', financeLiveConfig: { vatRuleConfigured: false, commissionRuleConfigured: false } });
  plat.setDoc('portal_admins/sales06@timestravel.vn', { email: 'sales06@timestravel.vn', name: 'Phùng Đức Toàn', staffRole: 'sales', branch: 'Phú Thọ', active: true });
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', { email: 'dieuhanh.timestravel@gmail.com', name: 'Nguyễn Thị Lan Anh', staffRole: 'ops_accountant', branch: 'Đà Nẵng', active: true, permissions: { ops_finance: true, ops_commissions: true, ops_delete_orders: true } });
  plat.setDoc('ops_orders/TIMESBK0126', {
    orderCode: 'TIMESBK0126', dataEnv: 'pilot', status: 'confirmed', orderType: 'BOOKING',
    salesEmail: 'sales06@timestravel.vn', salesName: 'Phùng Đức Toàn', branch: 'Phú Thọ', branchCode: 'VPPT',
    guestRepName: 'Khách A', totalReceivable: 10000000, actualReceived: 0, totalNet: 0, totalPayable: 0, actualPaid: 0,
    netMissingCount: 1, orderProfit: null, isLocked: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  });

  // 1. OpEx anti-double-count + fail-closed missing NET
  const metrics = fin.computeThreeFinancialMetrics(
    [{ orderCode: 'TIMESBK0126', status: 'confirmed', totalReceivable: 10000000, totalNet: 0, netMissingCount: 1, orderProfit: null }],
    [
      { voucherType: 'PC', voucherScope: 'order_payment', orderCode: 'TIMESBK0126', amount: 8000000, status: 'active' },
      { voucherType: 'PC', voucherScope: 'operating_expense', opexGroup: 'OPEX_OFFICE', amount: 1500000, status: 'active' }
    ]
  );
  assert.equal(metrics.orderProfitOperational, 0, 'Missing-NET order must NOT inflate operational profit');
  assert.equal(metrics.operatingExpenseTotal, 1500000, 'Supplier payment PC must NEVER be double-counted into operatingExpenseTotal');

  // 2. Sales Dashboard returns ONLY { myRank, branchPeerCount } — zero peer leaks
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s6', email: 'sales06@timestravel.vn', role: 'sales' });
  const dashRes = await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'workspace_dashboard', mode: 'this_month' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(dashRes.status, 200);
  const dashJson = await dashRes.json();
  assert.equal(dashJson.viewMode, 'sales');
  assert.equal(dashJson.topStaff, undefined, 'Sales dashboard must NEVER leak topStaff array');
  assert.equal(dashJson.staffRanking, undefined, 'Sales dashboard must NEVER leak staffRanking');
  assert.ok(dashJson.myBranchRank && 'myRank' in dashJson.myBranchRank && 'branchPeerCount' in dashJson.myBranchRank);

  // 3. Lan Anh 1-click approve on missing-NET order -> 200, HH-TIMESBK0126 with calcStatus='missing_data', salesCommissionAmount=null, NO reason required
  const lanAnhJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com', role: 'admin' });
  const appRes = await commMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-commissions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${lanAnhJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_commission_decision', orderCode: 'TIMESBK0126', decision: 'approved', reason: '' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(appRes.status, 200, 'Lan Anh approving missing-NET order must succeed without 409');
  const hhDoc = plat.getDoc('ops_commissions/HH-TIMESBK0126');
  assert.ok(hhDoc);
  assert.equal(hhDoc.calcStatus, 'missing_data');
  assert.equal(hhDoc.salesCommissionAmount, null);

  // 4. VAT 1-1 VAT-TIMESBK0126 succeeds even AFTER commission locked the order; then blocks Sales after issued
  const vatReq = await invoicesMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-invoices', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'request', orderCode: 'TIMESBK0126', companyName: 'Cty TNHH ABC', taxCode: '0100100103' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.ok(vatReq.status === 200 || vatReq.status === 201, `VAT request must NOT be blocked by order.isLocked (got ${vatReq.status})`);
  assert.ok(plat.getDoc('ops_invoice_requests/VAT-TIMESBK0126'));

  // Issue VAT, then Sales edit blocked 409 INVOICE_ALREADY_ISSUED
  await invoicesMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-invoices', {
      method: 'POST',
      headers: { Authorization: `Bearer ${lanAnhJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verify_or_issue', reqId: 'VAT-TIMESBK0126', status: 'issued', invoiceNumber: 'HD-001' })
    }),
    env,
    fetcher: plat.fetcher
  });
  const vatEditAfterIssued = await invoicesMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-invoices', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'request', orderCode: 'TIMESBK0126', companyName: 'Cty Khac', taxCode: '0100100103' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(vatEditAfterIssued.status, 409);
  assert.equal((await vatEditAfterIssued.json()).error, 'INVOICE_ALREADY_ISSUED');

  // 5. Server-side RBAC: Sales strictly blocked 403 ORDER_DELETE_FORBIDDEN
  const salesDel = await ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'confirm_delete_order', orderCode: 'TIMESBK0126' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(salesDel.status, 403);
  // Updated for Thẻ 19 #7.1: soft_delete / confirm_delete_order returns Admin-only guard SOFT_DELETE_ADMIN_ONLY
  assert.ok(['ORDER_DELETE_FORBIDDEN', 'SOFT_DELETE_ADMIN_ONLY'].includes((await salesDel.json()).error));

  // 6. Pilot dummy-only staff lock blocks non-dummy live staff profiles
  const superJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  plat.setDoc('ops_staff_profiles/NV004', { staffId: 'NV004', dataEnv: 'pilot', fullName: 'Live Staff', linkedEmails: ['sales06@timestravel.vn'], isPilotDummy: false });
  const liveLockAttempt = await staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'lock_login', staffId: 'NV004' })
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(liveLockAttempt.status, 403);
  assert.equal((await liveLockAttempt.json()).error, 'PILOT_DUMMY_ONLY_GUARD');
});

test('v6.8.4 [#9 & Hygiene] DateRangePicker Clear button, 24/24 firestore.rules locked, Zero-Emoji/Dingbats & Version 6.8.4 synced', async () => {
  const drpMod = await importEsm('src', 'utils', 'DateRangePicker.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/', width: 375, height: 812 });
  const prev = { window: globalThis.window, document: globalThis.document, Event: globalThis.Event };
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.Event = win.Event;
  try {
    const host = win.document.createElement('div');
    win.document.body.append(host);
    const drp = drpMod.mountDateRangePicker(host, { fromDate: '2026-12-20', toDate: '2026-12-22' });
    drp.open();
    const pop = host.querySelector('.tt-drp-popover');
    const clearBtn = host.querySelector('.tt-drp-clear');
    assert.ok(clearBtn && clearBtn.textContent.trim() === 'Xóa ngày', 'DateRangePicker must render "Xóa ngày" beside "Hủy"');
    clearBtn.click();
    assert.equal(pop.hidden, false, 'Clicking "Xóa ngày" must keep calendar open');
    assert.equal(host.querySelectorAll('.tt-drp-day.is-start, .tt-drp-day.is-end, .tt-drp-day.is-in-range').length, 0, 'Clicking "Xóa ngày" must clear draft highlights');
    const cancelBtn = host.querySelector('.tt-drp-cancel');
    cancelBtn.click();
    assert.equal(pop.hidden, true, 'Clicking "Hủy" must close calendar');
    assert.equal(drp.fromInput.value, '2026-12-20', 'Clicking "Hủy" must restore committed fromDate');
    assert.equal(drp.toInput.value, '2026-12-22', 'Clicking "Hủy" must restore committed toDate');
  } finally {
    globalThis.window = prev.window;
    globalThis.document = prev.document;
    globalThis.Event = prev.Event;
    try { win.close(); } catch (_) {}
  }

  // Zero-Emoji / Zero-Dingbats & Zero-CDN across all new & Wave 0/1 Ops files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const checkFiles = [
    'functions/_lib/edgeAuth.js',
    'functions/_lib/opsSchema.js',
    'functions/_lib/opsFinanceSchema.js',
    'functions/_lib/opsFirestore.js',
    'functions/_middleware.js',
    'functions/api/ops-suppliers.js',
    'functions/api/ops-orders.js',
    'functions/api/ops-invoices.js',
    'functions/api/ops-commissions.js',
    'functions/api/ops-reports.js',
    'functions/api/ops-vouchers.js',
    'functions/api/ops-customers.js',
    'functions/api/ops-staff.js',
    'functions/api/ops-config.js',
    'src/utils/OpsClient.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsSuppliersView.js',
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsOrderListView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsInvoiceView.js',
    'src/views/ops/OpsCommissionView.js',
    'src/views/ops/OpsDashboardView.js',
    'src/views/ops/OpsFinanceDrawer.js',
    'src/views/ops/OpsStaffView.js',
    'assets/ops-workspace.css',
    'assets/ops-list-suppliers.css',
    'assets/ops-finance.css',
    'assets/ops-suppliers-commit.css'
  ];
  for (const rel of checkFiles) {
    const content = read(rel);
    assert.ok(!emojiRe.test(content), `Zero-Emoji/Dingbat violation in ${rel}`);
    assert.ok(!/fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i.test(content), `Zero-CDN violation in ${rel}`);
  }

  // 24/24 ops_* collections locked in firestore.rules
  const rulesPath = resolveRepo('_work', 'RC6', 'SOURCE-PRIVATE', 'firebase', 'firestore.rules');
  if (fs.existsSync(rulesPath)) {
    const rules = fs.readFileSync(rulesPath, 'utf8');
    const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
    for (const col of Object.values(opsSchema.OPS_COLLECTIONS)) {
      assert.ok(rules.includes(`match /${col}/{docId} { allow read, write: if false; }`), `firestore.rules must lock ${col}`);
    }
  }

  // Version >= 6.8.4 synced across 4 PWA files
  const ver = JSON.parse(read('version.json')).version;
  assert.match(ver, /^6\.8\.(?:[4-9]|[1-9]\d+)$|^6\.9\.|^7\./, `version.json must be >= 6.8.4 (got ${ver})`);
  assert.ok(read('assets/pwa.js').includes(`const APP_VERSION='${ver}'`));
  assert.ok(read('src/utils/lazyVendor.js').includes(`VENDOR_VER = '${ver}'`));
  const sw = read('sw.js');
  assert.ok(sw.includes(`VENDOR_CACHE='timestravel-ctv-vendor-v${ver}'`));
  assert.ok(sw.includes("'v6.8.4'") && sw.includes(`'v${ver}'`) && sw.includes(`'v${ver}-pro'`));
  assert.ok(!sw.includes('OpsStaffView') && !sw.includes('ops-suppliers-commit.css'));
});
