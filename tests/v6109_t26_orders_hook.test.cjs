'use strict';

/**
 * Times Travel CTV v6.10.9 (The 26 Dot 1 — Worker b1-w1-orders-hook)
 * Verifies the 2 surgical hooks in functions/api/ops-orders.js:
 *   1. resolveOrderLoyaltySnapshotInTx (T26-M05):
 *      - Uses resolveEffectiveLoyaltyTiersByDate(loyaltyCfg, nowMs) across 2027-01-01T00:00:00+07:00
 *      - Ignores stale 100/500 Firestore config on/after 2027-01-01, preserves recognizedMinTierKey
 *      - Wrapped in fail-safe try/catch so order creation never crashes if loyalty config read fails
 *   2. handleConfirmCancel (T26-M02):
 *      - Atomically invokes transitionOrderVoucherToPendingRefundInTx inside the same Firestore tx
 *      - Handles full cancel, partial cancel above/below minOrderVnd, ineligible service partial cancel,
 *        and double-cancel on quick orders (computedItems.length === 0)
 *      - 100% idempotent on repeat cancel calls and never overwrites already-reviewed (REFUNDED/REVOKED) vouchers
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl: __pUrl, REPO_ROOT } = require('./_portable.cjs');

function makeTestRsaKeyPair(kid = 'kid-v6109-orders-hook') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

const SHARED_RSA = makeTestRsaKeyPair('kid-v6109-orders-hook');

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'staff', isSuperAdmin = false }) {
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

function createMockFirestorePlatform({ edgeAuth, pubJwk, onBatchGet = null }) {
  const docs = new Map();
  let txSeq = 1;
  const activeTx = new Map();
  const commits = [];
  const docPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  function makeUpdateTime(ver) {
    return new Date(1_800_000_000_000 + ver * 1000).toISOString();
  }

  function setDoc(rel, dataObj) {
    const prev = docs.get(rel);
    const ver = (prev ? prev.version : 0) + 1;
    docs.set(rel, {
      data: structuredClone(dataObj),
      version: ver,
      updateTime: makeUpdateTime(ver)
    });
  }

  function getDoc(rel) {
    const rec = docs.get(rel);
    return rec ? structuredClone(rec.data) : null;
  }

  function listDocsByPrefix(prefix) {
    const out = [];
    for (const [k, rec] of docs.entries()) {
      if (k.startsWith(prefix)) out.push({ path: k, data: structuredClone(rec.data) });
    }
    return out;
  }

  function toPayload(rel, rec) {
    const fields = {};
    for (const [k, v] of Object.entries(rec.data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `${docPrefix}${rel}`,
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
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v6109', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (urlStr.endsWith(':beginTransaction') && method === 'POST') {
      const txId = `tx_${txSeq++}`;
      activeTx.set(txId, { readVersions: new Map() });
      return new Response(JSON.stringify({ transaction: txId }), { status: 200 });
    }
    if (urlStr.endsWith(':rollback') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      activeTx.delete(reqBody.transaction);
      return new Response('{}', { status: 200 });
    }
    if (urlStr.endsWith(':batchGet') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      if (typeof onBatchGet === 'function') {
        const customRes = await onBatchGet(reqBody.documents || []);
        if (customRes) return customRes;
      }
      const tx = activeTx.get(reqBody.transaction);
      const out = [];
      for (const fullName of (reqBody.documents || [])) {
        const rel = fullName.startsWith(docPrefix) ? fullName.slice(docPrefix.length) : fullName;
        const rec = docs.get(rel);
        if (tx) tx.readVersions.set(rel, rec ? rec.version : 0);
        if (rec) out.push({ found: toPayload(rel, rec) });
        else out.push({ missing: fullName });
      }
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (urlStr.endsWith(':commit') && method === 'POST') {
      const reqBody = JSON.parse(init.body || '{}');
      const tx = activeTx.get(reqBody.transaction);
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

      const committedPaths = [];
      for (const w of writes) {
        if (w?.delete) {
          const rel = w.delete.startsWith(docPrefix) ? w.delete.slice(docPrefix.length) : w.delete;
          docs.delete(rel);
          committedPaths.push(`DELETE:${rel}`);
          continue;
        }
        if (!w?.update?.name) continue;
        const rel = w.update.name.startsWith(docPrefix) ? w.update.name.slice(docPrefix.length) : w.update.name;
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
        committedPaths.push(rel);
      }
      commits.push({ txId: reqBody.transaction, paths: committedPaths });
      activeTx.delete(reqBody.transaction);
      return new Response(JSON.stringify({ writeResults: writes.map(() => ({})) }), { status: 200 });
    }
    if (urlStr.includes(':runQuery') && method === 'POST') {
      const payload = JSON.parse(init.body || '{}');
      const q = payload.structuredQuery || {};
      const colId = q.from?.[0]?.collectionId || '';
      const filters = q.where?.compositeFilter?.filters || (q.where?.fieldFilter ? [{ fieldFilter: q.where.fieldFilter }] : []);
      const out = [];
      for (const [k, rec] of docs.entries()) {
        if (!k.startsWith(`${colId}/`) || k.slice(colId.length + 1).includes('/')) continue;
        let ok = true;
        for (const f of filters) {
          const ff = f.fieldFilter;
          if (!ff?.field?.fieldPath) continue;
          const exp = ff.value?.stringValue ?? ff.value?.integerValue ?? ff.value?.booleanValue;
          if (String(rec.data?.[ff.field.fieldPath] ?? '') !== String(exp ?? '')) {
            ok = false;
            break;
          }
        }
        if (ok) out.push({ document: toPayload(k, rec) });
      }
      return new Response(JSON.stringify(out.length ? out : [{ readTime: '2027-01-10T00:00:00Z' }]), { status: 200 });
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
              matched.push(toPayload(k, rec));
            }
          }
          return new Response(JSON.stringify({ documents: matched }), { status: 200 });
        }
        const rec = docs.get(rel);
        if (!rec) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, rec)), { status: 200 });
      }
      if (method === 'PATCH') {
        const rawBody = JSON.parse(init.body || '{}');
        const prev = docs.get(rel);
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
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, commits, setDoc, getDoc, listDocsByPrefix, fetcher };
}

async function setupHarness({ activeDataEnv = 'pilot', onBatchGet = null } = {}) {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const loyaltyCore = await import(__pUrl('functions', '_lib', 'loyaltyCore.js'));
  const ordersMod = await import(__pUrl('functions', 'api', 'ops-orders.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const platform = createMockFirestorePlatform({ edgeAuth, pubJwk, onBatchGet });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6109-orders-hook-secret',
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  platform.setDoc('ops_system_config/default', { activeDataEnv, killSwitchFinanceWrite: false });
  platform.setDoc('portal_admins/sales01@timestravel.vn', {
    email: 'sales01@timestravel.vn',
    name: 'Sales Mot',
    staffId: 'NV010',
    role: 'sales',
    staffRole: 'sales',
    branch: 'Da Nang',
    branchCode: 'VPĐN',
    active: true,
    permissions: { ops_access: true, ops_orders: true }
  });
  platform.setDoc('portal_admins/ketoan.lananh@timestravel.vn', {
    email: 'ketoan.lananh@timestravel.vn',
    name: 'Nguyen Thi Lan Anh',
    staffId: 'NV005',
    role: 'accountant',
    staffRole: 'ops_accountant',
    accountingSubrole: 'general',
    canReconcileOrders: true,
    active: true,
    permissions: {
      ops_access: true,
      ops_orders: true,
      ops_finance: true,
      canApproveCancel: true,
      canLockOrder: true
    }
  });

  const tokens = {
    founder: await mintJwt(edgeAuth, pem, kid, { uid: 'super_1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true }),
    nv005: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv005', email: 'ketoan.lananh@timestravel.vn', role: 'accountant' }),
    sales: await mintJwt(edgeAuth, pem, kid, { uid: 'u_sales', email: 'sales01@timestravel.vn', role: 'sales' })
  };

  function callOrders(token, payload, nowMs = Date.UTC(2027, 0, 15, 5, 0, 0)) {
    return ordersMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
        method: 'POST',
        headers: {
          Origin: 'https://ctv.timestravel.vn',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      }),
      env,
      fetcher: platform.fetcher,
      nowMs
    });
  }

  return { edgeAuth, loyaltyCore, ordersMod, platform, env, tokens, callOrders };
}

test('TC01 (T26-M05): resolveOrderLoyaltySnapshotInTx matches resolveEffectiveLoyaltyTiersByDate across 2027-01-01T00:00:00+07:00, ignores stale 100/500 config & preserves recognizedMinTierKey', async () => {
  const { platform, loyaltyCore, tokens, callOrders } = await setupHarness({ activeDataEnv: 'live' });

  // Seed STALE legacy 2026 Firestore tiers (100/500 without tierPolicyVersion >= 2)
  const staleCfg = {
    webPointsEffectiveFrom: '2027-01-01',
    tiersEffectiveFrom: '2027-01-01',
    tiers: [
      { key: 'SILVER', label: 'Hang Bac', minPoints: 0, configured: true },
      { key: 'GOLD', label: 'Hang Vang', minPoints: 100, configured: true },
      { key: 'DIAMOND', label: 'Hang Kim cuong', minPoints: 500, configured: true }
    ]
  };
  platform.setDoc('ops_system_config/loyalty_config', staleCfg);
  platform.setDoc('portal_loyalty_config/default', staleCfg);

  const cases = [
    { uid: 'ctv_p0', pts: 0, floor: '', preTier: 'SILVER', postTier: 'SILVER', postRate: 5 },
    { uid: 'ctv_p99', pts: 99, floor: '', preTier: 'SILVER', postTier: 'SILVER', postRate: 5 },
    { uid: 'ctv_p100', pts: 100, floor: '', preTier: 'GOLD', postTier: 'SILVER', postRate: 5 },
    { uid: 'ctv_p150_floor', pts: 150, floor: 'GOLD', preTier: 'GOLD', postTier: 'GOLD', postRate: 6 },
    { uid: 'ctv_p199', pts: 199, floor: '', preTier: 'GOLD', postTier: 'SILVER', postRate: 5 },
    { uid: 'ctv_p200', pts: 200, floor: '', preTier: 'GOLD', postTier: 'GOLD', postRate: 6 },
    { uid: 'ctv_p500', pts: 500, floor: '', preTier: 'DIAMOND', postTier: 'GOLD', postRate: 6 },
    { uid: 'ctv_p999', pts: 999, floor: '', preTier: 'DIAMOND', postTier: 'GOLD', postRate: 6 },
    { uid: 'ctv_p1000', pts: 1000, floor: '', preTier: 'DIAMOND', postTier: 'DIAMOND', postRate: 7 }
  ];

  for (const c of cases) {
    platform.setDoc(`portal_ctv_rewards/${c.uid}`, {
      uid: c.uid,
      tierPoints: c.pts,
      usablePoints: c.pts,
      tierKey: c.floor,
      recognizedMinTierKey: c.floor
    });
  }

  // 1 second BEFORE 2027-01-01 00:00:00+07:00 -> 2026-12-31T16:59:59Z
  const preMidnightMs = Date.parse('2026-12-31T16:59:59Z');
  // Exact 2027-01-01 00:00:00+07:00 -> 2026-12-31T17:00:00Z
  const postMidnightMs = Date.parse('2026-12-31T17:00:00Z');

  const preSchedule = loyaltyCore.resolveEffectiveLoyaltyTiersByDate(staleCfg, preMidnightMs);
  const postSchedule = loyaltyCore.resolveEffectiveLoyaltyTiersByDate(staleCfg, postMidnightMs);
  assert.equal(preSchedule.activeSchedule, 'LEGACY_2026');
  assert.equal(postSchedule.activeSchedule, 'POLICY_2027');

  for (const c of cases) {
    // Before midnight VN (2026-12-31 23:59:59+07:00)
    const preRes = await callOrders(tokens.sales, {
      action: 'create_quick',
      guestRepName: `Khach Pre ${c.uid}`,
      customerType: 'CTV',
      ctvUid: c.uid,
      sourceChannel: 'web',
      sourceCtvRequestId: `YC_PRE_${c.uid}`,
      supplierName: 'Furama Resort',
      checkIn: '2027-01-05',
      checkOut: '2027-01-07',
      totalReceivable: 5000000
    }, preMidnightMs);
    assert.equal(preRes.status, 201, `pre-midnight create_quick failed for ${c.uid}`);
    const preJson = await preRes.json();
    const expectedPre = loyaltyCore.resolveTierForPointsV6813(c.pts, preSchedule.activeTiers, {
      recognizedMinTierKey: c.floor
    });
    assert.equal(preJson.order.loyaltyTierSnapshot, c.preTier, `Pre-midnight tier mismatch for ${c.uid}`);
    assert.equal(preJson.order.loyaltyTierSnapshot, expectedPre.key);
    assert.equal(preJson.order.loyaltyTierScheduleSnapshot, 'LEGACY_2026');
    assert.equal(preJson.order.loyaltyPointsPerRoomNightSnapshot, 2, 'Pre-2027 web order must keep legacy 2 pts/night');

    // At/After midnight VN (2027-01-01 00:00:00+07:00)
    const postRes = await callOrders(tokens.sales, {
      action: 'create_quick',
      guestRepName: `Khach Post ${c.uid}`,
      customerType: 'CTV',
      ctvUid: c.uid,
      sourceChannel: 'web',
      sourceCtvRequestId: `YC_POST_${c.uid}`,
      supplierName: 'Furama Resort',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      totalReceivable: 5000000
    }, postMidnightMs);
    assert.equal(postRes.status, 201, `post-midnight create_quick failed for ${c.uid}`);
    const postJson = await postRes.json();
    const expectedPost = loyaltyCore.resolveTierForPointsV6813(c.pts, postSchedule.activeTiers, {
      recognizedMinTierKey: c.floor
    });
    assert.equal(postJson.order.loyaltyTierSnapshot, c.postTier, `Post-midnight tier mismatch for ${c.uid}`);
    assert.equal(postJson.order.loyaltyTierSnapshot, expectedPost.key);
    assert.equal(postJson.order.loyaltyTierScheduleSnapshot, 'POLICY_2027');
    assert.equal(postJson.order.loyaltyPointsPerRoomNightSnapshot, c.postRate, `Post-2027 usable rate mismatch for ${c.uid}`);
    assert.equal(postJson.order.loyaltyTierPointsPerRoomNightSnapshot, 5, 'Post-2027 tier rate must stay 5 pts/night');
  }
});

test('TC02 (T26-M05): Fail-safe try/catch in resolveOrderLoyaltySnapshotInTx never breaks order creation when loyalty config batchGet fails', async () => {
  const { tokens, callOrders } = await setupHarness({
    activeDataEnv: 'live',
    onBatchGet: (docNames) => {
      if (docNames.some((n) => String(n).includes('loyalty_config') || String(n).includes('portal_loyalty_config'))) {
        return new Response(JSON.stringify({ error: { code: 500, message: 'SIMULATED_LOYALTY_CONFIG_FAILURE' } }), { status: 500 });
      }
      return null;
    }
  });

  const postMidnightMs = Date.parse('2026-12-31T17:00:00Z');
  const res = await callOrders(tokens.sales, {
    action: 'create_quick',
    guestRepName: 'Khach FailSafe',
    customerType: 'CTV',
    ctvUid: 'ctv_broken_lookup',
    sourceChannel: 'web',
    sourceCtvRequestId: 'YC_FAILSAFE_01',
    supplierName: 'Pullman Danang',
    checkIn: '2027-01-10',
    checkOut: '2027-01-12',
    totalReceivable: 4000000
  }, postMidnightMs);

  assert.equal(res.status, 201, 'Order creation MUST succeed even when loyalty config read fails');
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.order.loyaltyTierSnapshot, 'SILVER');
  assert.equal(json.order.loyaltyTierScheduleSnapshot, 'FALLBACK_SAFE');
  assert.equal(json.order.loyaltyPointsPerRoomNightSnapshot, 5);
});

test('TC03 (T26-M02): handleConfirmCancel atomically transitions CTV voucher to PENDING_REFUND_REVIEW on full cancel, partial cancel below minOrderVnd, ineligible service & 2-step detailed cancel', async () => {
  const { platform, tokens, callOrders } = await setupHarness({ activeDataEnv: 'pilot' });
  const nowMs = Date.parse('2027-02-15T04:00:00Z');

  // Seed a live voucher with the same code to prove strict Pilot isolation (live doc MUST stay untouched)
  platform.setDoc('ctv_vouchers/BDAY2027-C0001', {
    voucherCode: 'BDAY2027-C0001',
    dataEnv: 'live',
    sourceType: 'BIRTHDAY',
    status: 'USED',
    ctvUid: 'ctv_live_1',
    usedOrderCode: 'LIVE_ORD_1',
    minOrderVnd: 1000000
  });

  // 3A. Full cancel on detailed order with ctvVoucherCode
  platform.setDoc('ctv_vouchers/pilot__BDAY2027-C0001', {
    voucherCode: 'BDAY2027-C0001',
    dataEnv: 'pilot',
    sourceType: 'BIRTHDAY',
    status: 'USED',
    ctvUid: 'ctv_p1',
    usedOrderCode: 'TIMESBK9101',
    minOrderVnd: 1000000,
    eligibleServiceTypes: ['hotel', 'villa', 'combo']
  });
  platform.setDoc('ops_orders/TIMESBK9101', {
    orderCode: 'TIMESBK9101',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khach Full Cancel Voucher',
    salesEmail: 'sales01@timestravel.vn',
    branchCode: 'VPĐN',
    totalReceivable: 3000000,
    actualReceived: 3000000,
    totalNet: 2400000,
    totalPayable: 2400000,
    totalRoomNights: 2,
    ctvUid: 'ctv_p1',
    ctvVoucherCode: 'BDAY2027-C0001',
    itemIds: ['TIMESBK9101_i1'],
    bookedDate: '2027-02-01',
    createdAt: '2027-02-01T02:00:00.000Z'
  });
  platform.setDoc('ops_order_items/TIMESBK9101_i1', {
    itemId: 'TIMESBK9101_i1',
    orderCode: 'TIMESBK9101',
    serviceType: 'hotel',
    supplierName: 'Furama Resort',
    checkIn: '2027-02-20',
    checkOut: '2027-02-22',
    nights: 2,
    roomsCount: 1,
    sellingAmount: 3000000,
    lineSellTotal: 3000000,
    itemNetTotal: 2400000,
    itemStatus: 'confirmed'
  });

  const commitsBefore = platform.commits.length;
  const fullRes = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9101',
    reason: 'Khach huy toan bo chuyen di'
  }, nowMs);
  assert.equal(fullRes.status, 200);
  const fullJson = await fullRes.json();
  assert.equal(fullJson.order.status, 'cancelled');
  assert.equal(fullJson.order.voucherRefundReviewStatus, 'PENDING_REFUND_REVIEW');
  assert.equal(fullJson.voucherRefundTransition.transitioned, true);
  assert.equal(fullJson.voucherRefundTransition.nextStatus, 'PENDING_REFUND_REVIEW');
  assert.equal(fullJson.voucherRefundTransition.cancelScope, 'FULL_CANCEL');

  // Verify single atomic Firestore commit wrote BOTH ops_orders/TIMESBK9101 AND ctv_vouchers/pilot__BDAY2027-C0001
  assert.equal(platform.commits.length, commitsBefore + 1, 'Order cancel and voucher transition must commit in ONE transaction');
  const lastCommitPaths = platform.commits[platform.commits.length - 1].paths;
  assert.ok(lastCommitPaths.includes('ops_orders/TIMESBK9101'));
  assert.ok(lastCommitPaths.includes('ctv_vouchers/pilot__BDAY2027-C0001'));

  const vcAfterFull = platform.getDoc('ctv_vouchers/pilot__BDAY2027-C0001');
  assert.equal(vcAfterFull.status, 'PENDING_REFUND_REVIEW');
  assert.equal(vcAfterFull.refundCashVnd, 0);
  assert.equal(vcAfterFull.pendingRefundOrderCode, 'TIMESBK9101');
  assert.equal(vcAfterFull.pendingRefundCancelScope, 'FULL_CANCEL');
  assert.equal(platform.getDoc('ctv_vouchers/BDAY2027-C0001').status, 'USED', 'Live voucher MUST NOT be touched by pilot cancel');
  assert.ok(platform.getDoc('ops_audit_logs/vcref_pilot_TIMESBK9101_BDAY2027-C0001'), 'Voucher review audit log must exist');

  // 3B + 3E. Detailed order with 2 hotel items (2M + 1.5M):
  //   Step 1 partial cancel item 2 -> active 2M >= 1M -> voucher stays USED
  //   Step 2 partial cancel item 1 -> 0 remaining active -> promotes to full cancel -> PENDING_REFUND_REVIEW
  platform.setDoc('ctv_vouchers/pilot__BDAY2027-C0002', {
    voucherCode: 'BDAY2027-C0002',
    dataEnv: 'pilot',
    sourceType: 'BIRTHDAY',
    status: 'USED',
    ctvUid: 'ctv_p2',
    usedOrderCode: 'TIMESBK9102',
    minOrderVnd: 1000000,
    eligibleServiceTypes: ['hotel', 'villa', 'combo']
  });
  platform.setDoc('ops_orders/TIMESBK9102', {
    orderCode: 'TIMESBK9102',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khach 2 Chang',
    salesEmail: 'sales01@timestravel.vn',
    branchCode: 'VPĐN',
    totalReceivable: 3500000,
    actualReceived: 3500000,
    totalNet: 2800000,
    totalPayable: 2800000,
    totalRoomNights: 2,
    ctvUid: 'ctv_p2',
    ctvVoucherCode: 'BDAY2027-C0002',
    itemIds: ['TIMESBK9102_i1', 'TIMESBK9102_i2'],
    bookedDate: '2027-02-01',
    createdAt: '2027-02-01T02:00:00.000Z'
  });
  platform.setDoc('ops_order_items/TIMESBK9102_i1', {
    itemId: 'TIMESBK9102_i1', orderCode: 'TIMESBK9102', serviceType: 'hotel',
    supplierName: 'Hotel A', checkIn: '2027-02-20', checkOut: '2027-02-21', nights: 1, roomsCount: 1,
    sellingAmount: 2000000, lineSellTotal: 2000000, itemNetTotal: 1600000, itemStatus: 'confirmed'
  });
  platform.setDoc('ops_order_items/TIMESBK9102_i2', {
    itemId: 'TIMESBK9102_i2', orderCode: 'TIMESBK9102', serviceType: 'hotel',
    supplierName: 'Hotel B', checkIn: '2027-02-21', checkOut: '2027-02-22', nights: 1, roomsCount: 1,
    sellingAmount: 1500000, lineSellTotal: 1500000, itemNetTotal: 1200000, itemStatus: 'confirmed'
  });

  const p1Res = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9102',
    itemIds: ['TIMESBK9102_i2'],
    reason: 'Huy chang 2, giu chang 1 (2tr >= 1tr)'
  }, nowMs);
  assert.equal(p1Res.status, 200);
  const p1Json = await p1Res.json();
  assert.equal(p1Json.order.status, 'partially_cancelled');
  assert.equal(p1Json.order.totalReceivable, 2000000);
  assert.equal(p1Json.voucherRefundTransition.transitioned, false);
  assert.equal(p1Json.voucherRefundTransition.nextStatus, 'USED');
  assert.equal(platform.getDoc('ctv_vouchers/pilot__BDAY2027-C0002').status, 'USED');

  const p2Res = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9102',
    itemIds: ['TIMESBK9102_i1'],
    cancelScope: 'partial',
    reason: 'Huy not chang 1'
  }, nowMs + 60000);
  assert.equal(p2Res.status, 200);
  const p2Json = await p2Res.json();
  assert.equal(p2Json.order.status, 'cancelled');
  assert.equal(p2Json.order.voucherRefundReviewStatus, 'PENDING_REFUND_REVIEW');
  assert.equal(p2Json.voucherRefundTransition.transitioned, true);
  assert.equal(p2Json.voucherRefundTransition.cancelScope, 'FULL_CANCEL');
  assert.equal(platform.getDoc('ctv_vouchers/pilot__BDAY2027-C0002').status, 'PENDING_REFUND_REVIEW');

  // 3C. Partial cancel breaching minOrderVnd (active 800k < 1M)
  platform.setDoc('ctv_vouchers/pilot__BDAY2027-C0003', {
    voucherCode: 'BDAY2027-C0003',
    dataEnv: 'pilot',
    sourceType: 'BIRTHDAY',
    status: 'USED',
    ctvUid: 'ctv_p3',
    usedOrderCode: 'TIMESBK9103',
    minOrderVnd: 1000000,
    eligibleServiceTypes: ['hotel', 'villa', 'combo']
  });
  platform.setDoc('ops_orders/TIMESBK9103', {
    orderCode: 'TIMESBK9103', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khach Breach MinOrder', salesEmail: 'sales01@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 2300000, actualReceived: 2300000, totalNet: 1800000, totalPayable: 1800000, totalRoomNights: 2,
    ctvUid: 'ctv_p3', appliedVoucherCode: 'BDAY2027-C0003',
    itemIds: ['TIMESBK9103_i1', 'TIMESBK9103_i2'], bookedDate: '2027-02-01', createdAt: '2027-02-01T02:00:00.000Z'
  });
  platform.setDoc('ops_order_items/TIMESBK9103_i1', {
    itemId: 'TIMESBK9103_i1', orderCode: 'TIMESBK9103', serviceType: 'hotel',
    supplierName: 'Hotel Small', checkIn: '2027-02-20', checkOut: '2027-02-21', nights: 1, roomsCount: 1,
    sellingAmount: 800000, lineSellTotal: 800000, itemNetTotal: 600000, itemStatus: 'confirmed'
  });
  platform.setDoc('ops_order_items/TIMESBK9103_i2', {
    itemId: 'TIMESBK9103_i2', orderCode: 'TIMESBK9103', serviceType: 'hotel',
    supplierName: 'Hotel Main', checkIn: '2027-02-21', checkOut: '2027-02-22', nights: 1, roomsCount: 1,
    sellingAmount: 1500000, lineSellTotal: 1500000, itemNetTotal: 1200000, itemStatus: 'confirmed'
  });

  const breachRes = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9103',
    itemIds: ['TIMESBK9103_i2'],
    reason: 'Huy chang 1.5tr, con lai 800k < 1tr'
  }, nowMs);
  assert.equal(breachRes.status, 200);
  const breachJson = await breachRes.json();
  assert.equal(breachJson.order.status, 'partially_cancelled');
  assert.equal(breachJson.order.totalReceivable, 800000);
  assert.equal(breachJson.order.voucherRefundReviewStatus, 'PENDING_REFUND_REVIEW');
  assert.equal(breachJson.voucherRefundTransition.transitioned, true);
  assert.equal(breachJson.voucherRefundTransition.cancelScope, 'PARTIAL_CANCEL_BREACH_MIN_ORDER');
  assert.equal(platform.getDoc('ctv_vouchers/pilot__BDAY2027-C0003').status, 'PENDING_REFUND_REVIEW');

  // 3D. Partial cancel leaving only ineligible serviceType ('ticket')
  platform.setDoc('ctv_vouchers/pilot__BDAY2027-C0004', {
    voucherCode: 'BDAY2027-C0004',
    dataEnv: 'pilot',
    sourceType: 'BIRTHDAY',
    status: 'USED',
    ctvUid: 'ctv_p4',
    usedOrderCode: 'TIMESBK9104',
    minOrderVnd: 1000000,
    eligibleServiceTypes: ['hotel', 'villa', 'combo']
  });
  platform.setDoc('ops_orders/TIMESBK9104', {
    orderCode: 'TIMESBK9104', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khach Con Ve Khong Con Phong', salesEmail: 'sales01@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 3500000, actualReceived: 3500000, totalNet: 2900000, totalPayable: 2900000, totalRoomNights: 1,
    ctvUid: 'ctv_p4', voucherCode: 'BDAY2027-C0004',
    itemIds: ['TIMESBK9104_i1', 'TIMESBK9104_i2'], bookedDate: '2027-02-01', createdAt: '2027-02-01T02:00:00.000Z'
  });
  platform.setDoc('ops_order_items/TIMESBK9104_i1', {
    itemId: 'TIMESBK9104_i1', orderCode: 'TIMESBK9104', serviceType: 'hotel',
    supplierName: 'Hotel Cancelled', checkIn: '2027-02-20', checkOut: '2027-02-21', nights: 1, roomsCount: 1,
    sellingAmount: 2000000, lineSellTotal: 2000000, itemNetTotal: 1600000, itemStatus: 'confirmed'
  });
  platform.setDoc('ops_order_items/TIMESBK9104_i2', {
    itemId: 'TIMESBK9104_i2', orderCode: 'TIMESBK9104', serviceType: 'ticket',
    supplierName: 'Ba Na Hills', checkIn: '2027-02-20', checkOut: '2027-02-20', nights: 0, roomsCount: 1,
    sellingAmount: 1500000, lineSellTotal: 1500000, itemNetTotal: 1300000, itemStatus: 'confirmed'
  });

  const ineligRes = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9104',
    itemIds: ['TIMESBK9104_i1'],
    reason: 'Huy khach san, chi con ve vui choi'
  }, nowMs);
  assert.equal(ineligRes.status, 200);
  const ineligJson = await ineligRes.json();
  assert.equal(ineligJson.order.status, 'partially_cancelled');
  assert.equal(ineligJson.order.voucherRefundReviewStatus, 'PENDING_REFUND_REVIEW');
  assert.equal(ineligJson.voucherRefundTransition.cancelScope, 'PARTIAL_CANCEL_INELIGIBLE_SERVICE');
  assert.equal(platform.getDoc('ctv_vouchers/pilot__BDAY2027-C0004').status, 'PENDING_REFUND_REVIEW');
});

test('TC04 (T26-M02): Quick order (computedItems.length === 0) cancelled twice consecutively promotes to full cancel & transitions voucher cleanly', async () => {
  const { platform, tokens, callOrders } = await setupHarness({ activeDataEnv: 'pilot' });
  const nowMs = Date.parse('2027-02-15T04:00:00Z');

  // 4A. Quick order (itemIds: []) cancelled in 2 partial steps exhausting receivable (2.5M -> 1.5M -> 0)
  platform.setDoc('ctv_vouchers/pilot__BDAY2027-QUICK1', {
    voucherCode: 'BDAY2027-QUICK1',
    dataEnv: 'pilot',
    sourceType: 'BIRTHDAY',
    status: 'USED',
    ctvUid: 'ctv_q1',
    usedOrderCode: 'TIMESBK9201',
    minOrderVnd: 1000000,
    eligibleServiceTypes: ['hotel', 'villa', 'combo']
  });
  platform.setDoc('ops_orders/TIMESBK9201', {
    orderCode: 'TIMESBK9201',
    dataEnv: 'pilot',
    orderType: 'BOOKING',
    status: 'confirmed',
    guestRepName: 'Don Nhanh Huy 2 Lan',
    salesEmail: 'sales01@timestravel.vn',
    branchCode: 'VPĐN',
    totalReceivable: 2500000,
    actualReceived: 2500000,
    totalNet: 2000000,
    totalPayable: 2000000,
    totalRoomNights: 2,
    checkIn: '2027-02-20',
    checkOut: '2027-02-22',
    ctvUid: 'ctv_q1',
    ctvVoucherCode: 'BDAY2027-QUICK1',
    itemIds: [],
    bookedDate: '2027-02-01',
    createdAt: '2027-02-01T02:00:00.000Z'
  });

  // Cancel #1: partial cancel 1M -> active 1.5M (>= 1M minOrderVnd) -> stays partially_cancelled & voucher stays USED
  const q1Res = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9201',
    cancelScope: 'partial',
    cancelledReceivableVnd: 1000000,
    cancelledNetVnd: 800000,
    reason: 'Huy 1 dem dau (con 1.5tr)'
  }, nowMs);
  assert.equal(q1Res.status, 200);
  const q1Json = await q1Res.json();
  assert.equal(q1Json.order.status, 'partially_cancelled');
  assert.equal(q1Json.order.totalReceivable, 1500000);
  assert.equal(q1Json.voucherRefundTransition.transitioned, false);
  assert.equal(platform.getDoc('ctv_vouchers/pilot__BDAY2027-QUICK1').status, 'USED');

  // Cancel #2: partial cancel remaining 1.5M -> activeReceivable = 0 -> MUST promote to cancelled & PENDING_REFUND_REVIEW!
  const q2Res = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9201',
    cancelScope: 'partial',
    cancelledReceivableVnd: 1500000,
    cancelledNetVnd: 1200000,
    reason: 'Huy not 1.5tr con lai'
  }, nowMs + 60000);
  assert.equal(q2Res.status, 200);
  const q2Json = await q2Res.json();
  assert.equal(q2Json.order.status, 'cancelled', 'Quick order with 0 active receivable MUST promote to cancelled');
  assert.equal(q2Json.order.totalReceivable, 0);
  assert.equal(q2Json.order.voucherRefundReviewStatus, 'PENDING_REFUND_REVIEW');
  assert.equal(q2Json.voucherRefundTransition.transitioned, true);
  assert.equal(q2Json.voucherRefundTransition.cancelScope, 'FULL_CANCEL');
  assert.equal(platform.getDoc('ctv_vouchers/pilot__BDAY2027-QUICK1').status, 'PENDING_REFUND_REVIEW');

  // 4B. Quick order (itemIds: []) cancelled in 2 partial steps exhausting room nights (2 -> 1 -> 0)
  platform.setDoc('ctv_vouchers/pilot__BDAY2027-QUICK2', {
    voucherCode: 'BDAY2027-QUICK2',
    dataEnv: 'pilot',
    sourceType: 'BIRTHDAY',
    status: 'USED',
    ctvUid: 'ctv_q2',
    usedOrderCode: 'TIMESBK9202',
    minOrderVnd: 1000000,
    eligibleServiceTypes: ['hotel', 'villa', 'combo']
  });
  platform.setDoc('ops_orders/TIMESBK9202', {
    orderCode: 'TIMESBK9202',
    dataEnv: 'pilot',
    orderType: 'BOOKING',
    status: 'confirmed',
    guestRepName: 'Don Nhanh Huy 2 Dem',
    salesEmail: 'sales01@timestravel.vn',
    branchCode: 'VPĐN',
    totalReceivable: 2400000,
    actualReceived: 2400000,
    totalNet: 2000000,
    totalPayable: 2000000,
    totalRooms: 1,
    totalRoomNights: 2,
    checkIn: '2027-02-20',
    checkOut: '2027-02-22',
    ctvUid: 'ctv_q2',
    appliedVoucherCode: 'BDAY2027-QUICK2',
    itemIds: [],
    bookedDate: '2027-02-01',
    createdAt: '2027-02-01T02:00:00.000Z'
  });

  const qn1 = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9202',
    cancelScope: 'partial',
    supplierRoomReleased: true,
    cancelRoomCount: 1,
    cancelDates: ['2027-02-20'],
    cancelledReceivableVnd: 1200000,
    reason: 'Huy dem 1'
  }, nowMs);
  assert.equal(qn1.status, 200);
  assert.equal((await qn1.json()).order.status, 'partially_cancelled');
  assert.equal(platform.getDoc('ctv_vouchers/pilot__BDAY2027-QUICK2').status, 'USED');

  // 2nd partial cancel releases last remaining night (no cancelledReceivableVnd passed!) -> exhausted -> full cancel!
  const qn2 = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9202',
    cancelScope: 'partial',
    supplierRoomReleased: true,
    cancelRoomCount: 1,
    cancelDates: ['2027-02-21'],
    reason: 'Huy not dem 2'
  }, nowMs + 60000);
  assert.equal(qn2.status, 200);
  const qn2Json = await qn2.json();
  assert.equal(qn2Json.order.status, 'cancelled');
  assert.equal(qn2Json.order.voucherRefundReviewStatus, 'PENDING_REFUND_REVIEW');
  assert.equal(qn2Json.voucherRefundTransition.transitioned, true);
  assert.equal(platform.getDoc('ctv_vouchers/pilot__BDAY2027-QUICK2').status, 'PENDING_REFUND_REVIEW');
});

test('TC05 (T26-M02): 100% idempotency on duplicate cancel calls & never overwrites already-reviewed (REFUNDED / REVOKED) voucher status + zero emoji hygiene', async () => {
  const { platform, tokens, callOrders } = await setupHarness({ activeDataEnv: 'pilot' });
  const nowMs = Date.parse('2027-02-15T04:00:00Z');

  platform.setDoc('ctv_vouchers/pilot__BDAY2027-IDEM1', {
    voucherCode: 'BDAY2027-IDEM1',
    dataEnv: 'pilot',
    sourceType: 'BIRTHDAY',
    status: 'USED',
    ctvUid: 'ctv_idem1',
    usedOrderCode: 'TIMESBK9301',
    minOrderVnd: 1000000
  });
  platform.setDoc('ops_orders/TIMESBK9301', {
    orderCode: 'TIMESBK9301',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khach Idempotent',
    salesEmail: 'sales01@timestravel.vn',
    branchCode: 'VPĐN',
    totalReceivable: 3000000,
    actualReceived: 3000000,
    ctvUid: 'ctv_idem1',
    ctvVoucherCode: 'BDAY2027-IDEM1',
    itemIds: [],
    bookedDate: '2027-02-01',
    createdAt: '2027-02-01T02:00:00.000Z'
  });

  // 1st full cancel -> transitions to PENDING_REFUND_REVIEW
  const r1 = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9301',
    reason: 'Huy lan 1'
  }, nowMs);
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.voucherRefundTransition.transitioned, true);
  assert.equal(j1.order.voucherRefundReviewStatus, 'PENDING_REFUND_REVIEW');

  // 2nd duplicate cancel call -> 200 OK, zero 500, alreadyPendingReview=true
  const r2 = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9301',
    reason: 'Huy lap lan 2'
  }, nowMs + 10000);
  assert.equal(r2.status, 200);
  const j2 = await r2.json();
  assert.equal(j2.order.status, 'cancelled');
  assert.equal(j2.voucherRefundTransition.transitioned, false);
  assert.equal(j2.voucherRefundTransition.alreadyPendingReview, true);
  assert.equal(j2.order.voucherRefundReviewStatus, 'PENDING_REFUND_REVIEW');

  // Simulate Founder approving refund -> status = 'REFUNDED' on voucher and order
  const vcDoc = platform.getDoc('ctv_vouchers/pilot__BDAY2027-IDEM1');
  platform.setDoc('ctv_vouchers/pilot__BDAY2027-IDEM1', { ...vcDoc, status: 'REFUNDED' });
  const ordDoc = platform.getDoc('ops_orders/TIMESBK9301');
  platform.setDoc('ops_orders/TIMESBK9301', { ...ordDoc, voucherRefundReviewStatus: 'REFUNDED' });

  // 3rd duplicate cancel call after REFUNDED -> MUST NOT overwrite REFUNDED!
  const r3 = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9301',
    reason: 'Huy lap sau khi da duyet hoan'
  }, nowMs + 20000);
  assert.equal(r3.status, 200);
  const j3 = await r3.json();
  assert.equal(j3.voucherRefundTransition.transitioned, false);
  assert.equal(j3.voucherRefundTransition.alreadyResolved, true);
  assert.equal(j3.voucherRefundTransition.nextStatus, 'REFUNDED');
  assert.equal(platform.getDoc('ctv_vouchers/pilot__BDAY2027-IDEM1').status, 'REFUNDED');
  assert.equal(j3.order.voucherRefundReviewStatus, 'REFUNDED');

  // Simulate REVOKED -> MUST NOT overwrite REVOKED!
  platform.setDoc('ctv_vouchers/pilot__BDAY2027-IDEM1', { ...vcDoc, status: 'REVOKED' });
  platform.setDoc('ops_orders/TIMESBK9301', { ...ordDoc, voucherRefundReviewStatus: 'REVOKED' });
  const r4 = await callOrders(tokens.nv005, {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK9301',
    reason: 'Huy lap sau khi da thu hoi'
  }, nowMs + 30000);
  assert.equal(r4.status, 200);
  const j4 = await r4.json();
  assert.equal(j4.voucherRefundTransition.alreadyResolved, true);
  assert.equal(j4.voucherRefundTransition.nextStatus, 'REVOKED');
  assert.equal(platform.getDoc('ctv_vouchers/pilot__BDAY2027-IDEM1').status, 'REVOKED');
  assert.equal(j4.order.voucherRefundReviewStatus, 'REVOKED');

  // Zero Unicode Emoji hygiene on owned files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const rel of ['functions/api/ops-orders.js', 'tests/v6109_t26_orders_hook.test.cjs']) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(src), false, `Zero Unicode Emoji violation in ${rel}`);
  }
});
