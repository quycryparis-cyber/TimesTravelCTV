'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl: __pUrl } = require('./_portable.cjs');

function makeTestRsaKeyPair(kid = 'test-kid-v6830') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

async function mintSignedIdToken(edgeAuth, pem, kid, { uid, email, role = 'ctv', isSuperAdmin = false }) {
  const nowSec = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat: nowSec - 10,
      exp: nowSec + 3600
    },
    pem,
    { kid }
  );
}

function createMockFirestorePlatform({ edgeAuth, pubJwk }) {
  const docs = new Map();
  let txSeq = 1;
  const activeTx = new Map();

  function makeUpdateTime(ver) {
    return new Date(1_760_000_000_000 + ver * 1000).toISOString();
  }

  function setDoc(docPath, dataObj) {
    const prev = docs.get(docPath);
    const ver = (prev ? prev.version : 0) + 1;
    docs.set(docPath, {
      data: structuredClone(dataObj),
      version: ver,
      updateTime: makeUpdateTime(ver)
    });
  }

  function getDoc(docPath) {
    const rec = docs.get(docPath);
    return rec ? structuredClone(rec.data) : null;
  }

  function toFsDocPayload(docPath, rec) {
    const fields = {};
    for (const [k, v] of Object.entries(rec.data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${docPath}`,
      fields,
      updateTime: rec.updateTime
    };
  }

  function extractDocPath(urlStr) {
    const marker = '/databases/(default)/documents/';
    const idx = urlStr.indexOf(marker);
    if (idx < 0) return '';
    return decodeURIComponent(urlStr.slice(idx + marker.length).split('?')[0]);
  }

  async function fetcher(urlInput, init = {}) {
    const urlStr = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (urlStr.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v6830', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (urlStr.endsWith('/documents:beginTransaction') && method === 'POST') {
      const txId = `tx_${txSeq++}`;
      activeTx.set(txId, { readVersions: new Map() });
      return new Response(JSON.stringify({ transaction: txId }), { status: 200 });
    }
    if (urlStr.endsWith('/documents:rollback') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      activeTx.delete(reqBody.transaction);
      return new Response('{}', { status: 200 });
    }
    if (urlStr.endsWith('/documents:batchGet') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      const tx = activeTx.get(reqBody.transaction);
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      const out = [];
      for (const fullName of (reqBody.documents || [])) {
        const rel = fullName.startsWith(prefix) ? fullName.slice(prefix.length) : fullName;
        const rec = docs.get(rel);
        if (tx) tx.readVersions.set(rel, rec ? rec.version : 0);
        if (rec) out.push({ found: toFsDocPayload(rel, rec) });
        else out.push({ missing: fullName });
      }
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (urlStr.endsWith('/documents:commit') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      const tx = activeTx.get(reqBody.transaction);
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      const writes = Array.isArray(reqBody.writes) ? reqBody.writes : [];

      if (tx) {
        for (const [pathRead, verAtRead] of tx.readVersions.entries()) {
          const curVer = docs.has(pathRead) ? docs.get(pathRead).version : 0;
          if (curVer !== verAtRead) {
            activeTx.delete(reqBody.transaction);
            return new Response(JSON.stringify({ error: { code: 409, status: 'ABORTED' } }), { status: 409 });
          }
        }
      }

      for (const w of writes) {
        if (!w?.update?.name) continue;
        const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
        const rec = docs.get(rel);
        const cd = w.currentDocument;
        if (cd?.exists === false && rec) {
          activeTx.delete(reqBody.transaction);
          return new Response(JSON.stringify({ error: { code: 409, status: 'ALREADY_EXISTS' } }), { status: 409 });
        }
        if (cd?.exists === true && !rec) {
          activeTx.delete(reqBody.transaction);
          return new Response(JSON.stringify({ error: { code: 409, status: 'FAILED_PRECONDITION' } }), { status: 409 });
        }
        if (cd?.updateTime && (!rec || rec.updateTime !== cd.updateTime)) {
          activeTx.delete(reqBody.transaction);
          return new Response(JSON.stringify({ error: { code: 409, status: 'ABORTED' } }), { status: 409 });
        }
      }

      for (const w of writes) {
        if (!w?.update?.name) continue;
        const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
        const parsed = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} }) || {};
        const prev = docs.get(rel);
        let nextData;
        if (w.updateMask?.fieldPaths?.length && prev) {
          nextData = { ...prev.data };
          for (const fp of w.updateMask.fieldPaths) {
            if (Object.prototype.hasOwnProperty.call(parsed, fp)) nextData[fp] = parsed[fp];
          }
        } else {
          nextData = parsed;
        }
        setDoc(rel, nextData);
      }
      activeTx.delete(reqBody.transaction);
      return new Response(JSON.stringify({ writeResults: writes.map(() => ({})) }), { status: 200 });
    }

    if (urlStr.includes('firestore.googleapis.com/v1/projects/')) {
      const rel = extractDocPath(urlStr);
      const u = new URL(urlStr);
      if (method === 'GET') {
        const segs = rel.split('/').filter(Boolean);
        if (segs.length % 2 === 1) {
          const prefix = `${rel}/`;
          const matched = [];
          for (const [k, rec] of docs.entries()) {
            if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
              matched.push(toFsDocPayload(k, rec));
            }
          }
          return new Response(JSON.stringify({ documents: matched }), { status: 200 });
        }
        const rec = docs.get(rel);
        if (!rec) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toFsDocPayload(rel, rec)), { status: 200 });
      }
      if (method === 'PATCH') {
        const rawBody = JSON.parse(init.body || '{}');
        const prev = docs.get(rel);
        const cdExists = u.searchParams.get('currentDocument.exists');
        if (cdExists === 'false' && prev) {
          return new Response(JSON.stringify({ error: { code: 409, status: 'ALREADY_EXISTS' } }), { status: 409 });
        }
        const parsed = edgeAuth.parseFirestoreDoc({ fields: rawBody.fields || {} }) || {};
        const maskPaths = u.searchParams.getAll('updateMask.fieldPaths');
        let nextData;
        if (maskPaths.length && prev) {
          nextData = { ...prev.data };
          for (const fp of maskPaths) {
            if (Object.prototype.hasOwnProperty.call(parsed, fp)) nextData[fp] = parsed[fp];
          }
        } else {
          nextData = parsed;
        }
        setDoc(rel, nextData);
        return new Response(JSON.stringify(toFsDocPayload(rel, docs.get(rel))), { status: 200 });
      }
    }

    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

async function setupHarness() {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const ledgerMod = await import(__pUrl('functions', 'api', 'loyalty-ledger.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = makeTestRsaKeyPair('kid-v6830');
  const platform = createMockFirestorePlatform({ edgeAuth, pubJwk });
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6830-test-secret'
  };

  platform.setDoc('portal_admins/sales01@timestravel.vn', {
    email: 'sales01@timestravel.vn',
    staffId: 'NV001',
    staffRole: 'sales',
    active: true
  });
  platform.setDoc('portal_admins/sales02@timestravel.vn', {
    email: 'sales02@timestravel.vn',
    staffId: 'NV002',
    staffRole: 'sales',
    active: true
  });
  platform.setDoc('portal_admins/manager@timestravel.vn', {
    email: 'manager@timestravel.vn',
    staffId: 'NV010',
    staffRole: 'manager',
    active: true
  });
  platform.setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn',
    staffId: 'NV020',
    staffRole: 'accountant',
    canReconcileOrders: true,
    active: true
  });

  const tokens = {
    superAdmin: await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'super_1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true }),
    manager: await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'mgr_1', email: 'manager@timestravel.vn', role: 'manager' }),
    accountant: await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'acct_1', email: 'ketoan@timestravel.vn', role: 'accountant' }),
    sales1: await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'sales_1', email: 'sales01@timestravel.vn', role: 'sales' }),
    sales2: await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'sales_2', email: 'sales02@timestravel.vn', role: 'sales' }),
    ctv1: await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'ctv_u1', email: 'ctv1@example.com', role: 'ctv' }),
    ctv2: await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'ctv_u2', email: 'ctv2@example.com', role: 'ctv' })
  };

  function callApi(token, payload, nowMs = Date.UTC(2026, 11, 15, 5, 0, 0)) {
    return ledgerMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }),
      env,
      fetcher: platform.fetcher,
      nowMs,
      _txRetryDelayMs: 1
    });
  }

  return { edgeAuth, ledgerMod, platform, env, tokens, callApi };
}

test('TC01 (#2): Isolated Sales Points 4-Key Ledger, First Web Order after Outside-Web, Voucher 4.8M 100% Paid, Parallel QR Line & Isolation', async () => {
  const { platform, tokens, callApi } = await setupHarness();

  // Reject non-canonical staffId (email instead of NV...)
  const badStaff = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'sales01@timestravel.vn',
    eventType: 'REFERRAL',
    ctvId: 'C0001'
  });
  assert.equal(badStaff.status, 400);
  assert.equal((await badStaff.json()).error, 'INVALID_STAFF_ID');

  // 1. REFERRAL (+5) with atomic dedup key REFERRAL__C0001
  const r1 = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'NV001',
    salesEmail: 'sales01@timestravel.vn',
    salesName: 'Sales 01',
    eventType: 'REFERRAL',
    ctvId: 'C0001',
    periodKey: '2026-12'
  });
  assert.equal(r1.status, 200);
  const r1Json = await r1.json();
  assert.equal(r1Json.dedupKey, 'REFERRAL__C0001');
  assert.equal(r1Json.pointsAwarded, 5);
  assert.equal(r1Json.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(r1Json.deductedFromCommission, false);

  // Duplicate REFERRAL for same C0001 -> idempotent duplicateBlocked, 0 double credit
  const r1Dup = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'NV001',
    eventType: 'REFERRAL',
    ctvId: 'C0001',
    periodKey: '2026-12'
  });
  assert.equal(r1Dup.status, 200);
  const r1DupJson = await r1Dup.json();
  assert.equal(r1DupJson.idempotent, true);
  assert.equal(r1DupJson.duplicateBlocked, true);

  // 2. Outside-Web order FIRST for C0001 (+1 pt on NEXT_ORDER__TIMESBK0001)
  const outWeb = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'NV001',
    eventType: 'NEXT_ORDER',
    ctvId: 'C0001',
    rootOrderCode: 'TIMESBK0001',
    sourceChannel: 'outside_web',
    order: { totalReceivable: 3000000, voucherDiscountVnd: 0, actualReceived: 3000000 },
    periodKey: '2026-12'
  });
  assert.equal(outWeb.status, 200);
  const outWebJson = await outWeb.json();
  assert.equal(outWebJson.dedupKey, 'NEXT_ORDER__TIMESBK0001');
  assert.equal(outWebJson.pointsAwarded, 1);

  // 3. First WEB order for C0001 AFTER outside-Web order MUST STILL award +20!
  //    Also verify paid-after-voucher rule: 5,000,000 - 200,000 = 4,800,000 paid qualifies IMMEDIATELY (no check-out wait)!
  const underpaid = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'NV001',
    eventType: 'FIRST_WEB_ORDER',
    ctvId: 'C0001',
    rootOrderCode: 'TIMESBK0002',
    sourceChannel: 'web',
    order: { totalReceivable: 5000000, voucherDiscountVnd: 200000, actualReceived: 4799999 },
    periodKey: '2026-12'
  });
  assert.equal(underpaid.status, 400);
  assert.equal((await underpaid.json()).error, 'Q5_NOT_PAID_100PCT');

  const firstWeb = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'NV001',
    eventType: 'FIRST_WEB_ORDER',
    ctvId: 'C0001',
    rootOrderCode: 'TIMESBK0002',
    sourceChannel: 'web',
    order: { totalReceivable: 5000000, voucherDiscountVnd: 200000, actualReceived: 4800000, checkOut: '2027-06-01' },
    periodKey: '2026-12'
  });
  assert.equal(firstWeb.status, 200);
  const firstWebJson = await firstWeb.json();
  assert.equal(firstWebJson.dedupKey, 'FIRST_WEB_ORDER__C0001');
  assert.equal(firstWebJson.pointsAwarded, 20);

  // Attempting NEXT_ORDER on the SAME rootOrderCode TIMESBK0002 -> Q4_DUPLICATE_ROOT_ORDER (409)
  const dupRoot = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'NV001',
    eventType: 'NEXT_ORDER',
    ctvId: 'C0001',
    rootOrderCode: 'TIMESBK0002',
    sourceChannel: 'web',
    order: { totalReceivable: 5000000, voucherDiscountVnd: 200000, actualReceived: 4800000 },
    periodKey: '2026-12'
  });
  assert.equal(dupRoot.status, 409);
  assert.equal((await dupRoot.json()).error, 'Q4_DUPLICATE_ROOT_ORDER');

  // 4. Parallel separate QR_PAID (+1) ledger line on the SAME rootOrderCode TIMESBK0002
  const qrLine = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'NV001',
    eventType: 'QR_PAID',
    ctvId: 'C0001',
    rootOrderCode: 'TIMESBK0002',
    sourceChannel: 'web',
    paidViaQr: true,
    order: { totalReceivable: 5000000, voucherDiscountVnd: 200000, actualReceived: 4800000 },
    periodKey: '2026-12'
  });
  assert.equal(qrLine.status, 200);
  const qrLineJson = await qrLine.json();
  assert.equal(qrLineJson.dedupKey, 'QR_PAID__TIMESBK0002');
  assert.equal(qrLineJson.pointsAwarded, 1);

  // 5. Subsequent Web order (+5) on NEXT_ORDER__TIMESBK0003
  const nextWeb = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'NV001',
    eventType: 'NEXT_ORDER',
    ctvId: 'C0001',
    rootOrderCode: 'TIMESBK0003',
    sourceChannel: 'web',
    order: { totalReceivable: 2000000, voucherDiscountVnd: 0, actualReceived: 2000000 },
    periodKey: '2026-12'
  });
  assert.equal(nextWeb.status, 200);
  assert.equal((await nextWeb.json()).pointsAwarded, 5);

  // Total NV001 = 5 + 1 + 20 + 1 + 5 = 32 points; 100% isolated from portal_ctv_rewards & ops_commissions
  const sumDoc = platform.getDoc('ops_sales_points_summary/NV001');
  assert.equal(sumDoc.availablePoints, 32);
  assert.equal(sumDoc.referralPoints, 5);
  assert.equal(sumDoc.outsideWebOrderPoints, 1);
  assert.equal(sumDoc.firstWebOrderPoints, 20);
  assert.equal(sumDoc.qrPaidPoints, 1);
  assert.equal(sumDoc.nextWebOrderPoints, 5);
  assert.equal(platform.getDoc('portal_ctv_rewards/NV001'), null);
  assert.equal(platform.getDoc('ops_commissions/TIMESBK0002'), null);

  // Sales Dashboard RBAC: Sales 01 sees own NV001; cannot inspect NV002 (403)
  const dashSelf = await callApi(tokens.sales1, { action: 'sales_points_dashboard' });
  assert.equal(dashSelf.status, 200);
  const dashSelfJson = await dashSelf.json();
  assert.equal(dashSelfJson.staffId, 'NV001');
  assert.equal(dashSelfJson.summary.availablePoints, 32);
  assert.equal(dashSelfJson.payoutPreview.payoutVnd, 0);
  assert.equal(dashSelfJson.payoutPreview.carriedForwardPoints, 32);

  const dashOther = await callApi(tokens.sales1, { action: 'sales_points_dashboard', staffId: 'NV002' });
  assert.equal(dashOther.status, 403);
});

test('TC02 (#2 & #16.5): Accountant 100k Multiple Payout Closure + Carry-Over + Locked Period + Next-Period Reversal', async () => {
  const { platform, tokens, callApi } = await setupHarness();

  // Seed NV001 with 235 points in 2026-12 and one traceable ledger entry of +20
  platform.setDoc('ops_sales_points_summary/NV001', {
    staffId: 'NV001',
    salesEmail: 'sales01@timestravel.vn',
    salesName: 'Sales 01',
    availablePoints: 235,
    pendingReversalDebt: 0,
    lifetimeEarnedPoints: 235,
    lifetimeReversedPoints: 0,
    lifetimeRedeemedPoints: 0,
    lifetimePayoutVnd: 0,
    verifiedCtvCount: 10,
    expenseGroup: 'MARKETING_EXPENSE',
    deductedFromCommission: false
  });
  platform.setDoc('ops_sales_points_ledger/FIRST_WEB_ORDER__C0010', {
    entryId: 'FIRST_WEB_ORDER__C0010',
    dedupKey: 'FIRST_WEB_ORDER__C0010',
    type: 'CREDIT',
    eventType: 'FIRST_WEB_ORDER',
    staffId: 'NV001',
    ctvId: 'C0010',
    rootOrderCode: 'TIMESBK0099',
    periodKey: '2026-12',
    pointsDelta: 20,
    expenseGroup: 'MARKETING_EXPENSE',
    deductedFromCommission: false,
    createdAt: '2026-12-10T00:00:00.000Z'
  });

  // Sales cannot open accountant board or close payout
  assert.equal((await callApi(tokens.sales1, { action: 'accountant_sales_points_board' })).status, 403);
  assert.equal((await callApi(tokens.sales1, { action: 'close_sales_points_payout', staffId: 'NV001', periodKey: '2026-12' })).status, 403);

  // Accountant board preview: 235 pts -> 200,000 VND + 35 pts carry-over
  const boardRes = await callApi(tokens.accountant, { action: 'accountant_sales_points_board', periodKey: '2026-12' });
  assert.equal(boardRes.status, 200);
  const boardJson = await boardRes.json();
  assert.equal(boardJson.rows[0].payoutPreview.payoutVnd, 200000);
  assert.equal(boardJson.rows[0].payoutPreview.carriedForwardPoints, 35);
  assert.equal(boardJson.totals.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(boardJson.totals.deductedFromCommission, false);

  // Close period 2026-12 -> strict multiple of 100,000 VND = 200,000 VND, carry 35 pts, lock period
  const closeRes = await callApi(tokens.accountant, {
    action: 'close_sales_points_payout',
    staffId: 'NV001',
    periodKey: '2026-12',
    note: 'Chot ky T12/2026'
  });
  assert.equal(closeRes.status, 200);
  const closeJson = await closeRes.json();
  assert.equal(closeJson.pointsRedeemed, 200);
  assert.equal(closeJson.payoutVnd, 200000);
  assert.equal(closeJson.carriedForwardPoints, 35);
  assert.equal(closeJson.locked, true);
  assert.equal(closeJson.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(closeJson.deductedFromCommission, false);
  assert.equal(platform.getDoc('ops_sales_points_summary/NV001').availablePoints, 35);

  // Re-closing locked period returns 409 PERIOD_ALREADY_CLOSED
  const reClose = await callApi(tokens.accountant, {
    action: 'close_sales_points_payout',
    staffId: 'NV001',
    periodKey: '2026-12'
  });
  assert.equal(reClose.status, 409);
  assert.equal((await reClose.json()).error, 'PERIOD_ALREADY_CLOSED');

  // Crediting directly into locked 2026-12 returns 409 PERIOD_LOCKED
  const creditLocked = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'NV001',
    eventType: 'REFERRAL',
    ctvId: 'C0099',
    periodKey: '2026-12'
  });
  assert.equal(creditLocked.status, 409);
  assert.equal((await creditLocked.json()).error, 'PERIOD_LOCKED');

  // Refund/cancel of 2026-12 entry creates NEXT-PERIOD reversal (2027-01), NEVER mutating original entry or 2026-12 payout!
  const closedSnapshotBefore = platform.getDoc('ops_sales_points_payouts/NV001__2026-12');
  const origLedgerBefore = platform.getDoc('ops_sales_points_ledger/FIRST_WEB_ORDER__C0010');

  const revRes = await callApi(tokens.accountant, {
    action: 'reverse_sales_points',
    originalEntryId: 'FIRST_WEB_ORDER__C0010',
    reason: 'Khach huy don hoan tien sau ky T12'
  });
  assert.equal(revRes.status, 200);
  const revJson = await revRes.json();
  assert.equal(revJson.originalPeriodKey, '2026-12');
  assert.equal(revJson.periodKey, '2027-01');
  assert.equal(revJson.pointsReversed, 20);
  assert.equal(revJson.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(revJson.deductedFromCommission, false);
  assert.equal(platform.getDoc('ops_sales_points_summary/NV001').availablePoints, 15);
  assert.deepEqual(platform.getDoc('ops_sales_points_payouts/NV001__2026-12'), closedSnapshotBefore);
  assert.deepEqual(platform.getDoc('ops_sales_points_ledger/FIRST_WEB_ORDER__C0010'), origLedgerBefore);
});

test('TC03 (#2): 100-CTV Milestone (1,000,000 VND) First-by-Timestamp Winner & Manager/Founder Approval Gate', async () => {
  const { platform, tokens, callApi } = await setupHarness();

  // Seed NV001 and NV002 both at 99 verified CTVs
  platform.setDoc('ops_sales_points_summary/NV001', {
    staffId: 'NV001', salesEmail: 'sales01@timestravel.vn', salesName: 'Sales 01',
    availablePoints: 495, pendingReversalDebt: 0, verifiedCtvCount: 99,
    expenseGroup: 'MARKETING_EXPENSE', deductedFromCommission: false
  });
  platform.setDoc('ops_sales_points_summary/NV002', {
    staffId: 'NV002', salesEmail: 'sales02@timestravel.vn', salesName: 'Sales 02',
    availablePoints: 495, pendingReversalDebt: 0, verifiedCtvCount: 99,
    expenseGroup: 'MARKETING_EXPENSE', deductedFromCommission: false
  });

  // NV001 reaches 100 first (t1)
  const hit1 = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'NV001',
    eventType: 'REFERRAL',
    ctvId: 'C0100',
    periodKey: '2026-12'
  }, Date.UTC(2026, 11, 20, 8, 0, 0));
  assert.equal(hit1.status, 200);
  const hit1Json = await hit1.json();
  assert.ok(hit1Json.milestoneTriggered);
  assert.equal(hit1Json.milestoneTriggered.staffId, 'NV001');
  assert.equal(hit1Json.milestoneTriggered.bonusVnd, 1000000);
  assert.equal(hit1Json.milestoneTriggered.status, 'PENDING_MANAGER_APPROVAL');
  assert.equal(hit1Json.milestoneTriggered.readyForAccountantDisbursement, false);
  assert.equal(hit1Json.milestoneTriggered.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(hit1Json.milestoneTriggered.deductedFromCommission, false);

  // NV002 reaches 100 later (t2) -> MUST NOT overwrite NV001 as first winner!
  const hit2 = await callApi(tokens.accountant, {
    action: 'credit_sales_points',
    staffId: 'NV002',
    eventType: 'REFERRAL',
    ctvId: 'C0200',
    periodKey: '2026-12'
  }, Date.UTC(2026, 11, 20, 9, 0, 0));
  assert.equal(hit2.status, 200);
  assert.equal((await hit2.json()).milestoneTriggered, null);
  assert.equal(platform.getDoc('ops_sales_points_payouts/milestone_100ctv_winner').staffId, 'NV001');

  // Sales and Accountant CANNOT approve milestone (403)
  assert.equal((await callApi(tokens.sales1, { action: 'approve_100ctv_milestone', staffId: 'NV001' })).status, 403);
  assert.equal((await callApi(tokens.accountant, { action: 'approve_100ctv_milestone', staffId: 'NV001' })).status, 403);

  // Manager approves milestone -> APPROVED & readyForAccountantDisbursement: true
  const apprRes = await callApi(tokens.manager, {
    action: 'approve_100ctv_milestone',
    staffId: 'NV001',
    decision: 'approve',
    note: 'Xac nhan NV001 dat 100 CTV dau tien'
  });
  assert.equal(apprRes.status, 200);
  const apprJson = await apprRes.json();
  assert.equal(apprJson.milestone.status, 'APPROVED');
  assert.equal(apprJson.milestone.readyForAccountantDisbursement, true);
  assert.equal(apprJson.milestone.bonusVnd, 1000000);
  assert.equal(apprJson.milestone.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(apprJson.milestone.deductedFromCommission, false);
});

test('TC04 (#3.3 & #3.4): CTV Channel-Aware 2/1 Room-Night Points (Hotel/Villa Only) & Q1-Q7 Server Anti-Fraud', async () => {
  const { platform, tokens, callApi } = await setupHarness();

  platform.setDoc('portal_ctv_accounts/ctv_u1', {
    uid: 'ctv_u1', email: 'ctv1@example.com', fullName: 'CTV Mot',
    approvalStatus: 'APPROVED', otpVerified: true, ctvShortCode: 'C0001'
  });

  const mixedItems = [
    { serviceType: 'hotel', itemStatus: 'confirmed', checkIn: '2026-12-01', checkOut: '2026-12-04', roomLines: [{ qty: 2 }, { qty: 1, isExtraBedOnly: true }] },
    { serviceType: 'ticket', itemStatus: 'confirmed', roomsCount: 4, nights: 2 },
    { serviceType: 'car', itemStatus: 'confirmed', roomsCount: 1, nights: 3 },
    { serviceType: 'landtour', itemStatus: 'confirmed', roomsCount: 2, nights: 2 }
  ];

  // Web order: 2 rooms x 3 nights = 6 hotel nights x 2 pts/night = 12 pts (12,000 VND)
  platform.setDoc('portal_orders/ord_web_1', {
    orderId: 'ord_web_1', orderCode: 'TIMESBK1001', ctvUid: 'ctv_u1',
    sourceChannel: 'web', items: mixedItems, status: 'Mới nhận', paymentReconciled: false
  });
  const webRes = await callApi(tokens.superAdmin, { action: 'reconcile_and_credit', orderId: 'ord_web_1' });
  assert.equal(webRes.status, 200);
  const webJson = await webRes.json();
  assert.equal(webJson.verifiedRoomNights, 6);
  assert.equal(webJson.ratePerNight, 2);
  assert.equal(webJson.earnedPoints, 12);
  assert.equal(webJson.earnedValueVnd, 12000);

  // Outside-Web order: 6 hotel nights x 1 pt/night = 6 pts (6,000 VND)
  platform.setDoc('portal_orders/ord_zalo_1', {
    orderId: 'ord_zalo_1', orderCode: 'TIMESBK1002', ctvUid: 'ctv_u1',
    sourceChannel: 'outside_web', items: mixedItems, status: 'Mới nhận', paymentReconciled: false
  });
  const outRes = await callApi(tokens.superAdmin, { action: 'reconcile_and_credit', orderId: 'ord_zalo_1' });
  assert.equal(outRes.status, 200);
  const outJson = await outRes.json();
  assert.equal(outJson.verifiedRoomNights, 6);
  assert.equal(outJson.ratePerNight, 1);
  assert.equal(outJson.earnedPoints, 6);
  assert.equal(outJson.earnedValueVnd, 6000);

  // Q1-Q6 anti-fraud checks on reconcile_and_credit
  platform.setDoc('portal_orders/ord_af_1', {
    orderId: 'ord_af_1', orderCode: 'TIMESBK1003', ctvUid: 'ctv_u1',
    sourceChannel: 'web', roomsCount: 1, nightsCount: 2, status: 'Mới nhận'
  });

  const q1 = await callApi(tokens.superAdmin, { action: 'reconcile_and_credit', orderId: 'ord_af_1', duplicatePhone: true });
  assert.equal(q1.status, 400);
  assert.equal((await q1.json()).error, 'Q1_DUPLICATE_PHONE');

  const q2 = await callApi(tokens.superAdmin, { action: 'reconcile_and_credit', orderId: 'ord_af_1', otpVerified: false });
  assert.equal(q2.status, 400);
  assert.equal((await q2.json()).error, 'Q2_UNVERIFIED_OR_UNAPPROVED_CTV');

  const q3 = await callApi(tokens.superAdmin, { action: 'reconcile_and_credit', orderId: 'ord_af_1', isSelfReferral: true });
  assert.equal(q3.status, 400);
  assert.equal((await q3.json()).error, 'Q3_SELF_REFERRAL_BLOCKED');

  const q4 = await callApi(tokens.superAdmin, { action: 'reconcile_and_credit', orderId: 'ord_af_1', duplicateRootOrder: true });
  assert.equal(q4.status, 400);
  assert.equal((await q4.json()).error, 'Q4_DUPLICATE_ROOT_ORDER');

  const q5 = await callApi(tokens.superAdmin, {
    action: 'reconcile_and_credit', orderId: 'ord_af_1',
    totalReceivable: 5000000, voucherDiscountVnd: 200000, actualReceived: 4000000
  });
  assert.equal(q5.status, 400);
  assert.equal((await q5.json()).error, 'Q5_NOT_PAID_100PCT');

  const q6 = await callApi(tokens.superAdmin, { action: 'reconcile_and_credit', orderId: 'ord_af_1', isCancelledOrRefunded: true });
  assert.equal(q6.status, 400);
  assert.equal((await q6.json()).error, 'Q6_CANCELLED_ORDER_REVERSAL_ONLY');
});

test('TC05 (#16): 2-Source Voucher Engine Default OFF, Non-Retroactive policyVersion, 8-Layer Anti-Fraud, 24h Hold & Cancel Return', async () => {
  const { platform, tokens, callApi } = await setupHarness();
  const t0 = Date.UTC(2026, 11, 1, 2, 0, 0);

  platform.setDoc('portal_ctv_accounts/ctv_u1', {
    uid: 'ctv_u1', email: 'ctv1@example.com', fullName: 'CTV Mot',
    approvalStatus: 'APPROVED', otpVerified: true, ctvShortCode: 'C0001'
  });
  platform.setDoc('portal_ctv_accounts/ctv_u2', {
    uid: 'ctv_u2', email: 'ctv2@example.com', fullName: 'CTV Hai',
    approvalStatus: 'APPROVED', otpVerified: true, ctvShortCode: 'C0002'
  });
  platform.setDoc('portal_ctv_rewards/ctv_u1', {
    uid: 'ctv_u1', usablePoints: 250, tierPoints: 250, pointDebt: 0, tierKey: 'GOLD', tierLabel: 'Hạng Vàng'
  });
  platform.setDoc('portal_ctv_rewards/ctv_u2', {
    uid: 'ctv_u2', usablePoints: 100, tierPoints: 100, pointDebt: 15, tierKey: 'GOLD', tierLabel: 'Hạng Vàng'
  });

  // 1. Default OFF 100%
  const defRes = await callApi(tokens.ctv1, { action: 'get_voucher_campaigns' }, t0);
  assert.equal(defRes.status, 200);
  const defJson = await defRes.json();
  assert.equal(defJson.campaigns.WELCOME.enabled, false);
  assert.equal(defJson.campaigns.WELCOME.valueVnd, 200000);
  assert.equal(defJson.campaigns.WELCOME.expiryDays, 60);
  assert.equal(defJson.campaigns.WELCOME.maxRedemptions, 100);
  assert.equal(defJson.campaigns.WELCOME.budgetVnd, 20000000);
  assert.equal(defJson.campaigns.WELCOME.productScope, 'COMMIT_VOUCHER_ONLY');
  assert.equal(defJson.campaigns.POINT_REDEEM.enabled, false);
  assert.equal(defJson.campaigns.POINT_REDEEM.expiryDays, 180);
  assert.equal(defJson.campaigns.POINT_REDEEM.productScope, 'ALL_SYSTEM');
  assert.deepEqual(defJson.campaigns.POINT_REDEEM.tiers.map((t) => t.points), [50, 100, 150, 200]);

  // Layer 6: Campaign disabled blocks both Welcome & Point Redeem
  const offWelcome = await callApi(tokens.ctv1, { action: 'issue_welcome_voucher' }, t0);
  assert.equal(offWelcome.status, 403);
  assert.equal((await offWelcome.json()).error, 'VOUCHER_CAMPAIGN_DISABLED');

  const offRedeem = await callApi(tokens.ctv1, { action: 'redeem_points_for_voucher', points: 100 }, t0);
  assert.equal(offRedeem.status, 403);
  assert.equal((await offRedeem.json()).error, 'VOUCHER_CAMPAIGN_DISABLED');

  // Admin enables both campaigns (separate budgets!)
  const enW = await callApi(tokens.superAdmin, {
    action: 'save_voucher_campaign',
    sourceType: 'WELCOME',
    enabled: true,
    maxRedemptions: 1,
    budgetVnd: 200000
  }, t0);
  assert.equal(enW.status, 200);
  assert.equal((await enW.json()).campaign.policyVersion, 2);

  const enR = await callApi(tokens.superAdmin, {
    action: 'save_voucher_campaign',
    sourceType: 'POINT_REDEEM',
    enabled: true,
    budgetVnd: 5000000
  }, t0);
  assert.equal(enR.status, 200);
  assert.equal((await enR.json()).campaign.policyVersion, 2);

  // 2. Issue Welcome Voucher VC000001 (60d, COMMIT_VOUCHER_ONLY, 200k)
  const wRes = await callApi(tokens.ctv1, { action: 'issue_welcome_voucher', idempotencyKey: 'idem_w1' }, t0);
  assert.equal(wRes.status, 200);
  const wJson = await wRes.json();
  assert.equal(wJson.voucherCode, 'VC000001');
  assert.equal(wJson.voucher.sourceType, 'WELCOME');
  assert.equal(wJson.voucher.valueVnd, 200000);
  assert.equal(wJson.voucher.expiryDays, 60);
  assert.equal(wJson.voucher.productScope, 'COMMIT_VOUCHER_ONLY');
  assert.equal(wJson.voucher.policyVersion, 2);
  assert.equal(wJson.voucher.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(wJson.voucher.deductedFromCommission, false);

  // Layer 8: Replay idempotency on Welcome returns 200 idempotent
  const wReplay = await callApi(tokens.ctv1, { action: 'issue_welcome_voucher', idempotencyKey: 'idem_w1' }, t0);
  assert.equal(wReplay.status, 200);
  assert.equal((await wReplay.json()).idempotent, true);

  // Layer 5: Budget / quota exceeded for CTV 2 (maxRedemptions = 1 already hit!)
  const wQuota = await callApi(tokens.ctv2, { action: 'issue_welcome_voucher' }, t0);
  assert.equal(wQuota.status, 409);
  assert.equal((await wQuota.json()).error, 'VOUCHER_BUDGET_OR_QUOTA_EXCEEDED');

  // Admin edits Welcome campaign -> policyVersion bumps to 3, NEVER retroactively alters VC000001!
  const editW = await callApi(tokens.superAdmin, {
    action: 'save_voucher_campaign',
    sourceType: 'WELCOME',
    valueVnd: 150000,
    expiryDays: 30
  }, t0 + 1000);
  assert.equal(editW.status, 200);
  const editWJson = await editW.json();
  assert.equal(editWJson.campaign.policyVersion, 3);
  assert.equal(editWJson.retroactiveAlteredCount, 0);
  assert.equal(platform.getDoc('ctv_vouchers/VC000001').valueVnd, 200000);
  assert.equal(platform.getDoc('ctv_vouchers/VC000001').expiryDays, 60);
  assert.equal(platform.getDoc('ctv_vouchers/VC000001').policyVersion, 2);

  // Layer 7 (Q7): Negative balance / pointDebt > 0 blocks point redemption for ctv_u2!
  const q7Block = await callApi(tokens.ctv2, { action: 'redeem_points_for_voucher', points: 50 }, t0);
  assert.equal(q7Block.status, 403);
  assert.equal((await q7Block.json()).error, 'Q7_NEGATIVE_BALANCE_REDEEM_LOCKED');

  // 3. Point Redeem Voucher VC000002 (100 pts -> 100k, 180d, ALL_SYSTEM, tierPoints untouched)
  const rRes = await callApi(tokens.ctv1, { action: 'redeem_points_for_voucher', points: 100, idempotencyKey: 'idem_r1' }, t0);
  assert.equal(rRes.status, 200);
  const rJson = await rRes.json();
  assert.equal(rJson.voucherCode, 'VC000002');
  assert.equal(rJson.voucher.sourceType, 'POINT_REDEEM');
  assert.equal(rJson.voucher.valueVnd, 100000);
  assert.equal(rJson.voucher.expiryDays, 180);
  assert.equal(rJson.voucher.productScope, 'ALL_SYSTEM');
  assert.equal(rJson.usablePointsAfter, 150);
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_u1').tierPoints, 250);

  // Layer 8: Replay redeem idempotency does NOT double-deduct points
  const rReplay = await callApi(tokens.ctv1, { action: 'redeem_points_for_voucher', points: 100, idempotencyKey: 'idem_r1' }, t0);
  assert.equal(rReplay.status, 200);
  assert.equal((await rReplay.json()).idempotent, true);
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_u1').usablePoints, 150);

  // Layer 1: Wrong CTV owner blocked
  const wrongOwner = await callApi(tokens.ctv2, {
    action: 'hold_voucher', voucherCode: 'VC000001', productGroup: 'commit', sourceChannel: 'web'
  }, t0);
  assert.equal(wrongOwner.status, 403);
  assert.equal((await wrongOwner.json()).error, 'VOUCHER_WRONG_CTV_OWNER');

  // Layer 2: Welcome Voucher blocked on regular (non-Commit/Voucher) product & on 2nd Web order
  const badScope = await callApi(tokens.ctv1, {
    action: 'hold_voucher', voucherCode: 'VC000001', productGroup: 'regular', sourceChannel: 'web'
  }, t0);
  assert.equal(badScope.status, 400);
  assert.equal((await badScope.json()).error, 'VOUCHER_PRODUCT_SCOPE_MISMATCH');

  const notFirstWeb = await callApi(tokens.ctv1, {
    action: 'hold_voucher', voucherCode: 'VC000001', productGroup: 'commit', sourceChannel: 'web', isFirstWebOrder: false
  }, t0);
  assert.equal(notFirstWeb.status, 400);
  assert.equal((await notFirstWeb.json()).error, 'WELCOME_VOUCHER_FIRST_WEB_ORDER_ONLY');

  // 4. 24h Hold without order/deposit -> stays held at +23h, auto-releases at +25h!
  const hold1 = await callApi(tokens.ctv1, {
    action: 'hold_voucher', voucherCode: 'VC000001', productGroup: 'commit', sourceChannel: 'web', requestId: 'REQ001'
  }, t0);
  assert.equal(hold1.status, 200);

  // Layer 4: Already held blocks second hold with different key
  const holdDup = await callApi(tokens.ctv1, {
    action: 'hold_voucher', voucherCode: 'VC000001', productGroup: 'commit', sourceChannel: 'web', requestId: 'REQ002'
  }, t0 + 3600 * 1000);
  assert.equal(holdDup.status, 409);
  assert.equal((await holdDup.json()).error, 'VOUCHER_ALREADY_HELD');

  // At +23h: NOT expired yet -> 0 released
  const rel23 = await callApi(tokens.accountant, { action: 'release_expired_voucher_holds' }, t0 + 23 * 3600 * 1000);
  assert.equal((await rel23.json()).releasedCount, 0);

  // At +25h: no order & no deposit -> auto-released back to AVAILABLE!
  const rel25 = await callApi(tokens.accountant, { action: 'release_expired_voucher_holds' }, t0 + 25 * 3600 * 1000);
  const rel25Json = await rel25.json();
  assert.equal(rel25Json.releasedCount, 1);
  assert.deepEqual(rel25Json.releasedCodes, ['VC000001']);
  assert.equal(platform.getDoc('ctv_vouchers/VC000001').status, 'AVAILABLE');

  // 5. Hold then server-side order/deposit confirmed -> NEVER auto-released even after 30h (follows order lifecycle!)
  // (ST-03 v6.10.7: client payload depositPaid/orderCreated in hold_voucher is ignored; only server state transitions mark orderCreated/depositPaid)
  const holdDep = await callApi(tokens.ctv1, {
    action: 'hold_voucher', voucherCode: 'VC000002', productGroup: 'regular', depositPaid: true, orderCreated: true
  }, t0);
  assert.equal(holdDep.status, 200);
  assert.equal(platform.getDoc('voucher_holds/VC000002').orderCreated, false);
  assert.equal(platform.getDoc('voucher_holds/VC000002').depositPaid, false);
  platform.setDoc('voucher_holds/VC000002', {
    ...platform.getDoc('voucher_holds/VC000002'),
    orderCreated: true,
    depositPaid: true
  });
  const rel30 = await callApi(tokens.accountant, { action: 'release_expired_voucher_holds' }, t0 + 30 * 3600 * 1000);
  const rel30Json = await rel30.json();
  assert.equal(rel30Json.releasedCount, 0);
  assert.equal(rel30Json.skippedOrderLifecycleCount, 1);
  assert.deepEqual(rel30Json.skippedOrderLifecycleCodes, ['VC000002']);
  assert.equal(platform.getDoc('ctv_vouchers/VC000002').status, 'HELD');

  // 6. Consume VC000002 on ALL_SYSTEM regular hotel -> USED; replay same order -> idempotent; different order -> 409
  const cons = await callApi(tokens.ctv1, {
    action: 'consume_voucher', voucherCode: 'VC000002', orderCode: 'TIMESBK5001', productGroup: 'regular'
  }, t0 + 31 * 3600 * 1000);
  assert.equal(cons.status, 200);
  assert.equal((await cons.json()).discountVnd, 100000);

  const consSame = await callApi(tokens.ctv1, {
    action: 'consume_voucher', voucherCode: 'VC000002', orderCode: 'TIMESBK5001', productGroup: 'regular'
  }, t0 + 31 * 3600 * 1000);
  assert.equal(consSame.status, 200);
  assert.equal((await consSame.json()).idempotent, true);

  const consOther = await callApi(tokens.ctv1, {
    action: 'consume_voucher', voucherCode: 'VC000002', orderCode: 'TIMESBK5002', productGroup: 'regular'
  }, t0 + 31 * 3600 * 1000);
  assert.equal(consOther.status, 409);
  assert.equal((await consOther.json()).error, 'VOUCHER_ALREADY_USED');

  // 7. Cancel Return:
  //    a) Partial cancel -> keeps USED, 0 extra points refunded
  const partRet = await callApi(tokens.accountant, {
    action: 'return_voucher_on_cancel', voucherCode: 'VC000002', orderCode: 'TIMESBK5001', isFullCancel: false
  }, t0 + 40 * 3600 * 1000);
  assert.equal(partRet.status, 200);
  const partRetJson = await partRet.json();
  assert.equal(partRetJson.nextStatus, 'USED');
  assert.equal(partRetJson.refundPoints, 0);

  //    b) Unconfirmed request full cancel while unexpired -> returns EXACT voucher code VC000002 (AVAILABLE), 0 extra points refunded!
  //       (T26-M02 v6.10.9: confirmed order cancel moves to PENDING_REFUND_REVIEW; unconfirmed orderConfirmed:false auto-releases)
  const fullRet = await callApi(tokens.accountant, {
    action: 'return_voucher_on_cancel', voucherCode: 'VC000002', orderCode: 'TIMESBK5001', isFullCancel: true, orderConfirmed: false
  }, t0 + 50 * 3600 * 1000);
  assert.equal(fullRet.status, 200);
  const fullRetJson = await fullRet.json();
  assert.equal(fullRetJson.action, 'RETURN_EXACT_VOUCHER_CODE');
  assert.equal(fullRetJson.voucherCode, 'VC000002');
  assert.equal(fullRetJson.nextStatus, 'AVAILABLE');
  assert.equal(fullRetJson.refundPoints, 0);
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_u1').usablePoints, 150);

  //    c) Unconfirmed request full cancel after 181 days (expired) -> EXPIRED, 0 extra points refunded!
  const expTime = t0 + 181 * 86400 * 1000;
  const expRet = await callApi(tokens.accountant, {
    action: 'return_voucher_on_cancel', voucherCode: 'VC000002', orderCode: 'TIMESBK5001', isFullCancel: true, orderConfirmed: false
  }, expTime);
  assert.equal(expRet.status, 200);
  const expRetJson = await expRet.json();
  assert.equal(expRetJson.action, 'MARK_EXPIRED_NO_POINT_REFUND');
  assert.equal(expRetJson.nextStatus, 'EXPIRED');
  assert.equal(expRetJson.refundPoints, 0);

  // Layer 3: Expired voucher blocked on hold/consume
  const expHold = await callApi(tokens.ctv1, {
    action: 'hold_voucher', voucherCode: 'VC000001', productGroup: 'commit', sourceChannel: 'web'
  }, t0 + 61 * 86400 * 1000);
  assert.equal(expHold.status, 400);
  assert.equal((await expHold.json()).error, 'VOUCHER_EXPIRED');

  // list_ctv_vouchers returns both vouchers & accurate expired count
  const listRes = await callApi(tokens.ctv1, { action: 'list_ctv_vouchers' }, expTime);
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.vouchers.length, 2);
  assert.equal(listJson.counts.expired, 2);
});

test('TC06 (Hygiene): Zero Unicode Emoji in loyalty-ledger.js & v6830 test file', () => {
  const repoRoot = path.resolve(__dirname, '..');
  const files = [
    path.join(repoRoot, 'functions/api/loyalty-ledger.js'),
    path.join(repoRoot, 'tests/v6830_sales_loyalty_vouchers.test.cjs')
  ];
  const emojiRe = /\p{Extended_Pictographic}/u;
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    const hit = content.match(emojiRe);
    assert.equal(hit, null, `Found forbidden Unicode Emoji in ${path.basename(f)}: ${hit ? hit[0] : ''}`);
  }
});
