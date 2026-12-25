'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { loadHappyDom, repoFileUrl, REPO_ROOT } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

function settle(ms = 35) {
  return new Promise((r) => setTimeout(r, ms));
}

function makeRsa(kid = 'kid-v693-loyalty') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v693-loyalty');

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false }) {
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

function createMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;
  const activeTx = new Map();
  const docPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  function makeUpdateTime(ver) {
    return new Date(1_798_000_000_000 + ver * 1000).toISOString();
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
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v693', expires_in: 3600 }), { status: 200 });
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
      const writes = Array.isArray(reqBody.writes) ? reqBody.writes : [];
      for (const w of writes) {
        if (w?.delete) {
          const rel = w.delete.startsWith(docPrefix) ? w.delete.slice(docPrefix.length) : w.delete;
          docs.delete(rel);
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
      }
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

  return { docs, setDoc, getDoc, fetcher };
}

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v693-test-secret',
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };
}

async function withDom(url, fn) {
  const win = new Window({ url });
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent
  };
  globalThis.document = win.document;
  globalThis.window = win;
  globalThis.Node = win.Node;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  try {
    const root = win.document.createElement('div');
    root.id = 'tt-ops-root';
    const host = win.document.createElement('div');
    root.appendChild(host);
    win.document.body.appendChild(root);
    return await fn({ win, doc: win.document, root, host });
  } finally {
    globalThis.document = prev.document;
    globalThis.window = prev.window;
    globalThis.Node = prev.Node;
    globalThis.Event = prev.Event;
    globalThis.CustomEvent = prev.CustomEvent;
    await win.happyDOM.close();
  }
}

test('v6.9.3 TC01 (T23-M02 / [2.1][2.2]): loyalty-ledger 5đ Web 2027 (2p×3đ=30đ), 1đ outside-Web (=6đ), transitional 2026-12-28 -> 2027-01-03 = 2đ/đêm, Founder effectiveFrom & exact reversal (0 debt)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ledgerMod = await importEsm('functions', 'api', 'loyalty-ledger.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = createMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  plat.setDoc('portal_ctv_accounts/ctv_2027', {
    uid: 'ctv_2027',
    email: 'ctv2027@example.com',
    fullName: 'CTV 2027',
    approvalStatus: 'APPROVED',
    otpVerified: true,
    ctvShortCode: 'C0207',
    assignedSalesEmail: 'sales01@timestravel.vn'
  });

  const superTok = await mintJwt(edgeAuth, pem, kid, {
    uid: 'super_1',
    email: 'book.timestravel@gmail.com',
    role: 'super_admin',
    isSuperAdmin: true
  });

  const callLedger = (token, payload, nowMs = Date.UTC(2027, 0, 10, 5, 0, 0), extraHeaders = {}) =>
    ledgerMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...extraHeaders
        },
        body: JSON.stringify(payload)
      }),
      env,
      fetcher: plat.fetcher,
      nowMs,
      _txRetryDelayMs: 1
    });

  // 1) 2027 Web order: 2 rooms × 3 nights = 6 nights × 5 pts = 30 pts (30,000 VND)
  const items2027 = [
    { serviceType: 'hotel', itemStatus: 'confirmed', checkIn: '2027-01-06', checkOut: '2027-01-09', roomLines: [{ qty: 2 }] }
  ];
  plat.setDoc('portal_orders/ord_web_2027', {
    orderId: 'ord_web_2027',
    orderCode: 'TIMESBK2701',
    ctvUid: 'ctv_2027',
    sourceChannel: 'web',
    bookingDate: '2027-01-05',
    items: items2027,
    status: 'Mới nhận',
    paymentReconciled: false
  });
  const web2027Res = await callLedger(superTok, { action: 'reconcile_and_credit', orderId: 'ord_web_2027' });
  assert.equal(web2027Res.status, 200);
  const web2027Json = await web2027Res.json();
  assert.equal(web2027Json.verifiedRoomNights, 6);
  assert.equal(web2027Json.ratePerNight, 5);
  assert.equal(web2027Json.earnedPoints, 30);
  assert.equal(web2027Json.earnedValueVnd, 30000);
  assert.equal(web2027Json.loyaltyPolicyVersion, 2);
  assert.equal(web2027Json.loyaltyPointsPerRoomNightSnapshot, 5);
  assert.equal(web2027Json.loyaltyCreditedPoints, 30);
  const savedOrd2027 = plat.getDoc('portal_orders/ord_web_2027');
  assert.equal(savedOrd2027.loyaltyPolicyVersion, 2);
  assert.equal(savedOrd2027.loyaltyPointsPerRoomNightSnapshot, 5);
  assert.equal(savedOrd2027.loyaltyCreditedPoints, 30);

  // 2) 2027 Outside-Web order: 2 rooms × 3 nights = 6 nights × 1 pt = 6 pts (6,000 VND)
  plat.setDoc('portal_orders/ord_out_2027', {
    orderId: 'ord_out_2027',
    orderCode: 'TIMESBK2702',
    ctvUid: 'ctv_2027',
    sourceChannel: 'outside_web',
    bookingDate: '2027-01-05',
    items: items2027,
    status: 'Mới nhận',
    paymentReconciled: false
  });
  const out2027Res = await callLedger(superTok, { action: 'reconcile_and_credit', orderId: 'ord_out_2027' });
  assert.equal(out2027Res.status, 200);
  const out2027Json = await out2027Res.json();
  assert.equal(out2027Json.verifiedRoomNights, 6);
  assert.equal(out2027Json.ratePerNight, 1);
  assert.equal(out2027Json.earnedPoints, 6);
  assert.equal(out2027Json.earnedValueVnd, 6000);

  // 3) Transitional Web order: bookingDate 2026-12-28, checkOut 2027-01-03 (2 rooms × 2 nights = 4 nights) -> MUST stay 2 pts/night = 8 pts!
  plat.setDoc('portal_orders/ord_trans_2026', {
    orderId: 'ord_trans_2026',
    orderCode: 'TIMESBK2699',
    ctvUid: 'ctv_2027',
    sourceChannel: 'web',
    bookingDate: '2026-12-28',
    items: [{ serviceType: 'hotel', itemStatus: 'confirmed', checkIn: '2027-01-01', checkOut: '2027-01-03', roomLines: [{ qty: 2 }] }],
    status: 'Mới nhận',
    paymentReconciled: false
  });
  const transRes = await callLedger(superTok, { action: 'reconcile_and_credit', orderId: 'ord_trans_2026' }, Date.UTC(2027, 0, 10, 5, 0, 0));
  assert.equal(transRes.status, 200);
  const transJson = await transRes.json();
  assert.equal(transJson.verifiedRoomNights, 4);
  assert.equal(transJson.ratePerNight, 2);
  assert.equal(transJson.earnedPoints, 8);
  assert.equal(transJson.loyaltyPolicyVersion, 1);
  assert.equal(transJson.loyaltyPointsPerRoomNightSnapshot, 2);
  assert.equal(transJson.loyaltyCreditedPoints, 8);

  // 4) Founder updates effectiveFrom to 2027-03-01 via save_config -> persists to ops_system_config/loyalty_config + policyHistory
  const cfgRes = await callLedger(superTok, {
    action: 'save_config',
    config: {
      webPointsPerRoomNight: 5,
      legacyWebPointsPerRoomNight: 2,
      outsideWebPointsPerRoomNight: 1,
      webPointsEffectiveFrom: '2027-03-01'
    }
  });
  assert.equal(cfgRes.status, 200);
  const cfgJson = await cfgRes.json();
  assert.equal(cfgJson.webPointsEffectiveFrom, '2027-03-01');
  assert.equal(cfgJson.policyVersion, 3);
  const opsSysCfg = plat.getDoc('ops_system_config/loyalty_config');
  assert.ok(opsSysCfg, 'Must write ops_system_config/loyalty_config');
  assert.equal(opsSysCfg.webPointsPerRoomNight, 5);
  assert.equal(opsSysCfg.webPointsEffectiveFrom, '2027-03-01');
  assert.equal(opsSysCfg.policyHistory.length, 1);

  // 5) Reversing transitional 2026 order reverses EXACTLY 8 pts (0 phantom debt)
  const revTransRes = await callLedger(superTok, { action: 'reverse_order_loyalty', orderId: 'ord_trans_2026', reason: 'Huy don giao thoi' });
  assert.equal(revTransRes.status, 200);
  const revTransJson = await revTransRes.json();
  assert.equal(revTransJson.reversedPoints, 8);
  assert.equal(revTransJson.shortfall, 0);
  assert.equal(revTransJson.summary.pointDebt, 0);
  assert.equal(revTransJson.summary.usablePoints, 36); // 30 + 6
});

test('v6.9.3 TC02 (T23-M02 / [2.2]): ops-reconcile 2027 5đ/1đ + transitional pending->mature 2đ + cancel 2026 order (L4283 & L4404) reverses exact 6đ with 0 phantom pointDebt', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = createMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  plat.setDoc('ops_system_config/loyalty_config', {
    webPointsPerRoomNight: 5,
    legacyWebPointsPerRoomNight: 2,
    outsideWebPointsPerRoomNight: 1,
    webPointsEffectiveFrom: '2027-01-01',
    policyVersion: 2
  });
  plat.setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn',
    name: 'Kế toán Tổng hợp',
    role: 'accountant',
    staffRole: 'ops_accountant',
    active: true,
    permissions: { ops_access: true }
  });

  const accTok = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });
  const callReconcile = (payload, nowMs) =>
    reconcileMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-reconcile', {
        method: 'POST',
        headers: {
          Origin: 'https://ctv.timestravel.vn',
          Authorization: `Bearer ${accTok}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      }),
      env,
      fetcher: plat.fetcher,
      nowMs
    });

  // A) 2027 Web order (2p×3đ=6 nights) + 2027 outside-Web order (6 nights) settled in 2027
  plat.setDoc('ops_orders/TIMESBK2711', {
    orderCode: 'TIMESBK2711',
    dataEnv: 'live',
    status: 'confirmed',
    ctvUid: 'ctv_rec_1',
    sourceChannel: 'web',
    bookedDate: '2027-01-02',
    checkIn: '2027-01-03',
    checkOut: '2027-01-06',
    totalRoomNights: 6,
    totalReceivable: 10000000,
    actualReceived: 0
  });
  plat.setDoc('ops_orders/TIMESBK2712', {
    orderCode: 'TIMESBK2712',
    dataEnv: 'live',
    status: 'confirmed',
    ctvUid: 'ctv_rec_1',
    sourceChannel: 'zalo',
    bookedDate: '2027-01-02',
    checkIn: '2027-01-03',
    checkOut: '2027-01-06',
    totalRoomNights: 6,
    totalReceivable: 10000000,
    actualReceived: 0
  });
  plat.setDoc('ops_bank_transactions/TX_2027_MIX', {
    txId: 'TX_2027_MIX',
    dataEnv: 'live',
    direction: 'IN',
    amount: 20000000,
    allocatedAmount: 0,
    remainingAmount: 20000000,
    txDate: '2027-01-10',
    accountGroup: 'COMPANY_BANK'
  });

  const alloc2027 = await callReconcile({
    action: 'allocate',
    txId: 'TX_2027_MIX',
    allocations: [
      { orderCode: 'TIMESBK2711', amount: 10000000 },
      { orderCode: 'TIMESBK2712', amount: 10000000 }
    ]
  }, Date.UTC(2027, 0, 10, 5, 0, 0));
  assert.equal(alloc2027.status, 200);
  const ordWeb27 = plat.getDoc('ops_orders/TIMESBK2711');
  const ordOut27 = plat.getDoc('ops_orders/TIMESBK2712');
  assert.equal(ordWeb27.loyaltyPolicyVersion, 2);
  assert.equal(ordWeb27.loyaltyPointsPerRoomNightSnapshot, 5);
  assert.equal(ordWeb27.loyaltyCreditedPoints, 30);
  assert.equal(ordOut27.loyaltyPolicyVersion, 2);
  assert.equal(ordOut27.loyaltyPointsPerRoomNightSnapshot, 1);
  assert.equal(ordOut27.loyaltyCreditedPoints, 6);
  assert.equal(plat.getDoc('portal_ctv_rewards/ctv_rec_1').usablePoints, 36);

  // B) Transitional Web order: bookedDate 2026-12-28, checkOut 2027-01-03 (3 nights) -> paid on 2027-01-02 (queued 6 pending pts at 2đ/đêm), matured on 2027-01-04 (credits exact 6 pts!)
  plat.setDoc('ops_orders/TIMESBK2698', {
    orderCode: 'TIMESBK2698',
    dataEnv: 'live',
    status: 'confirmed',
    ctvUid: 'ctv_trans',
    sourceChannel: 'web',
    bookedDate: '2026-12-28',
    checkIn: '2026-12-31',
    checkOut: '2027-01-03',
    totalRoomNights: 3,
    totalReceivable: 5000000,
    actualReceived: 0
  });
  plat.setDoc('ops_bank_transactions/TX_TRANS', {
    txId: 'TX_TRANS',
    dataEnv: 'live',
    direction: 'IN',
    amount: 5000000,
    allocatedAmount: 0,
    remainingAmount: 5000000,
    txDate: '2027-01-02',
    accountGroup: 'COMPANY_BANK'
  });
  const allocTrans = await callReconcile({
    action: 'allocate',
    txId: 'TX_TRANS',
    allocations: [{ orderCode: 'TIMESBK2698', amount: 5000000 }]
  }, Date.UTC(2027, 0, 2, 5, 0, 0));
  assert.equal(allocTrans.status, 200);
  const ordTransQueued = plat.getDoc('ops_orders/TIMESBK2698');
  assert.equal(ordTransQueued.loyaltyAwaitCheckout, true);
  assert.equal(ordTransQueued.loyaltyPendingPoints, 6);
  assert.equal(ordTransQueued.loyaltyPointsPerRoomNightSnapshot, 2);
  assert.equal(ordTransQueued.loyaltyPolicyVersion, 1);
  assert.equal(plat.getDoc('portal_ctv_rewards/ctv_trans').pendingPoints, 6);
  assert.equal(plat.getDoc('portal_ctv_rewards/ctv_trans').usablePoints, 0);

  const drainTrans = await callReconcile({
    action: 'drain_pending_loyalty',
    orderCodes: ['TIMESBK2698']
  }, Date.UTC(2027, 0, 4, 5, 0, 0));
  assert.equal(drainTrans.status, 200);
  const ordTransMatured = plat.getDoc('ops_orders/TIMESBK2698');
  assert.equal(ordTransMatured.loyaltySyncState, 'CREDITED');
  assert.equal(ordTransMatured.loyaltyCreditedPoints, 6);
  assert.equal(ordTransMatured.loyaltyPointsPerRoomNightSnapshot, 2);
  assert.equal(plat.getDoc('portal_ctv_rewards/ctv_trans').usablePoints, 6);
  assert.equal(plat.getDoc('portal_ctv_rewards/ctv_trans').pendingPoints, 0);

  // C) L4283 (reverse_allocation REVERSE_NOW): legacy 2026 order credited 6 pts (3 nights × 2đ, NO loyaltyCreditedPoints on order, ONLY ledger entry pointsDelta: 6)
  // Cancelling in 2027 MUST deduct exact 6 pts -> usablePoints=0, pointDebt=0 (NOT 3×5=15 -> pointDebt=9!)
  plat.setDoc('portal_ctv_rewards/ctv_old_2026', {
    uid: 'ctv_old_2026',
    ctvUid: 'ctv_old_2026',
    dataEnv: 'live',
    usablePoints: 6,
    tierPoints: 6,
    pointDebt: 0,
    verifiedNights: 3,
    completedOrdersCount: 1,
    lifetimeEarnedPoints: 6,
    lifetimeReversedPoints: 0
  });
  plat.setDoc('portal_loyalty_ledger/ctv_ord_TIMESBK2601', {
    entryId: 'ctv_ord_TIMESBK2601',
    ctvUid: 'ctv_old_2026',
    orderCode: 'TIMESBK2601',
    type: 'CREDIT',
    roomNights: 3,
    pointsDelta: 6
  });
  plat.setDoc('ops_orders/TIMESBK2601', {
    orderCode: 'TIMESBK2601',
    dataEnv: 'live',
    status: 'completed',
    ctvUid: 'ctv_old_2026',
    sourceChannel: 'web',
    bookedDate: '2026-11-15',
    totalRoomNights: 3,
    creditedRoomNights: 3,
    loyaltyCycle: 1,
    loyaltySyncState: 'CREDITED',
    loyaltyLastEntryId: 'ctv_ord_TIMESBK2601',
    totalReceivable: 6000000,
    actualReceived: 6000000
  });
  plat.setDoc('ops_bank_transactions/TX_OLD_2601', {
    txId: 'TX_OLD_2601',
    dataEnv: 'live',
    direction: 'IN',
    amount: 6000000,
    allocatedAmount: 6000000,
    remainingAmount: 0,
    status: 'allocated',
    txDate: '2026-11-16'
  });
  plat.setDoc('ops_payment_allocations/ALLOC_2601', {
    allocationId: 'ALLOC_2601',
    txId: 'TX_OLD_2601',
    orderCode: 'TIMESBK2601',
    direction: 'IN',
    amount: 6000000,
    status: 'active'
  });

  const revAllocRes = await callReconcile({
    action: 'reverse_allocation',
    allocationId: 'ALLOC_2601',
    reversalMode: 'REVERSE_NOW',
    reason: 'Khach huy don 2026 trong nam 2027'
  }, Date.UTC(2027, 0, 15, 5, 0, 0));
  assert.equal(revAllocRes.status, 200);
  const revAllocJson = await revAllocRes.json();
  assert.equal(revAllocJson.loyaltyReversal.pointsReversed, 6);
  assert.equal(revAllocJson.loyaltyReversal.reversalSource, 'ledger_doc_delta');
  const rwAfterRevAlloc = plat.getDoc('portal_ctv_rewards/ctv_old_2026');
  assert.equal(rwAfterRevAlloc.usablePoints, 0);
  assert.equal(rwAfterRevAlloc.pointDebt, 0, 'MUST NOT create phantom pointDebt when cancelling 2026 order in 2027');

  // D) L4404 (resolve_grace_order REVERSE_NOW): legacy 2026 order in grace review with NO loyaltyCreditedPoints AND NO ledger doc -> falls back to bookedDate 2026-10-10 (2đ/đêm × 3 = 6đ), 0 pointDebt!
  plat.setDoc('portal_ctv_rewards/ctv_grace_2026', {
    uid: 'ctv_grace_2026',
    ctvUid: 'ctv_grace_2026',
    dataEnv: 'live',
    usablePoints: 6,
    tierPoints: 6,
    pointDebt: 0,
    verifiedNights: 3,
    completedOrdersCount: 1,
    lifetimeEarnedPoints: 6,
    lifetimeReversedPoints: 0
  });
  plat.setDoc('ops_orders/TIMESBK2602', {
    orderCode: 'TIMESBK2602',
    dataEnv: 'live',
    status: 'confirmed',
    ctvUid: 'ctv_grace_2026',
    sourceChannel: 'web',
    bookedDate: '2026-10-10',
    totalRoomNights: 3,
    creditedRoomNights: 3,
    loyaltyCycle: 1,
    loyaltySyncState: 'REVERSAL_PENDING_REVIEW'
  });

  const revGraceRes = await callReconcile({
    action: 'resolve_grace_order',
    orderCode: 'TIMESBK2602',
    decision: 'REVERSE_NOW',
    reason: 'Xac nhan huy don 2026 het an han'
  }, Date.UTC(2027, 0, 16, 5, 0, 0));
  assert.equal(revGraceRes.status, 200);
  const revGraceJson = await revGraceRes.json();
  assert.equal(revGraceJson.loyaltyReversal.pointsReversed, 6);
  const rwAfterGrace = plat.getDoc('portal_ctv_rewards/ctv_grace_2026');
  assert.equal(rwAfterGrace.usablePoints, 0);
  assert.equal(rwAfterGrace.pointDebt, 0, 'resolve_grace_order MUST NOT create phantom pointDebt on legacy 2026 order');
});

test('v6.9.3 TC03 (T23-M03B / [3.1]): Unified resolveLoyaltyRbac (7 Personas incl. accountant_tax & accountant_payment), Sales scope lock + allowedCtvUids after reassignment, 403 admin actions, read-only promos', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ledgerMod = await importEsm('functions', 'api', 'loyalty-ledger.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = createMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  // 1) Pure RBAC contract checks for all 7 Personas including accountant_tax & accountant_payment
  const superActor = { isSuperAdmin: true, staffRole: 'super_admin', email: 'book.timestravel@gmail.com' };
  const pSales = ledgerMod.resolveLoyaltyRbac(superActor, 'sales');
  assert.equal(pSales.role, 'sales');
  assert.equal(pSales.scope, 'self');
  assert.equal(pSales.canSaveConfig, false);
  assert.equal(pSales.canMaturePending, false);
  assert.equal(pSales.canApprove, false);
  assert.equal(pSales.canReadPublishedPromos, true);
  assert.equal(pSales.canManagePromos, false);

  for (const restrictedPersona of ['accountant_tax', 'accountant_payment']) {
    const pr = ledgerMod.resolveLoyaltyRbac(superActor, restrictedPersona);
    assert.equal(pr.role, 'accountant_restricted');
    assert.equal(pr.readOnly, true);
    assert.equal(pr.canView, false);
    assert.equal(pr.canSaveConfig, false);
    assert.equal(pr.canMaturePending, false);
    assert.equal(pr.canApprove, false);
    assert.equal(pr.canReadPublishedPromos, true);
    assert.equal(pr.canManagePromos, false);
  }

  // 2) Seed staff & CTV accounts (ctv_reassigned was referred by sales1, now assigned to sales2!)
  plat.setDoc('portal_admins/sales01@timestravel.vn', { email: 'sales01@timestravel.vn', staffId: 'NV001', staffRole: 'sales', active: true });
  plat.setDoc('portal_admins/sales02@timestravel.vn', { email: 'sales02@timestravel.vn', staffId: 'NV002', staffRole: 'sales', active: true });
  plat.setDoc('portal_admins/nv006@timestravel.vn', { email: 'nv006@timestravel.vn', staffId: 'NV006', staffRole: 'accountant_tax', active: true });
  plat.setDoc('portal_admins/nv007@timestravel.vn', { email: 'nv007@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', active: true });
  // Verifier P1 regression: real portal_admins docs with staffRole='accountant'/'admin' + NV006/NV007 or ops_vat_only/col_BL without accountingSubrole
  plat.setDoc('portal_admins/nv006_legacy@timestravel.vn', {
    email: 'nv006_legacy@timestravel.vn',
    staffId: 'NV006',
    staffRole: 'accountant',
    permissions: { ops_vat_only: true },
    active: true
  });
  plat.setDoc('portal_admins/nv007_alias@timestravel.vn', {
    email: 'nv007_alias@timestravel.vn',
    staffId: 'NV007',
    role: 'admin',
    staffRole: 'admin',
    permissions: { col_BL: true },
    active: true
  });

  const taxLegacyTok = await mintJwt(edgeAuth, pem, kid, { uid: 'u_tax_leg', email: 'nv006_legacy@timestravel.vn', role: 'accountant' });
  const payAliasTok = await mintJwt(edgeAuth, pem, kid, { uid: 'u_pay_alias', email: 'nv007_alias@timestravel.vn', role: 'admin' });
  for (const [lbl, t] of [['NV006 staffRole=accountant + ops_vat_only', taxLegacyTok], ['NV007 role=admin + col_BL', payAliasTok]]) {
    const rBlocked = await ledgerMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
        method: 'POST',
        headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'admin_overview' })
      }),
      env,
      fetcher: plat.fetcher,
      nowMs: Date.UTC(2027, 0, 10, 5, 0, 0)
    });
    assert.equal(rBlocked.status, 403, `${lbl} MUST be classified accountant_restricted and get 403 on admin_overview`);
  }

  plat.setDoc('portal_ctv_accounts/ctv_s1', {
    uid: 'ctv_s1', fullName: 'CTV Sales 1', approvalStatus: 'APPROVED',
    assignedSalesEmail: 'sales01@timestravel.vn', referredBySalesEmail: 'sales01@timestravel.vn'
  });
  plat.setDoc('portal_ctv_accounts/ctv_reassigned', {
    uid: 'ctv_reassigned', fullName: 'CTV Chuyen Sang Sales 2', approvalStatus: 'APPROVED',
    assignedSalesEmail: 'sales02@timestravel.vn', referredBySalesEmail: 'sales01@timestravel.vn'
  });
  // Intentionally omit assignedSalesEmail on portal_ctv_rewards to verify allowedCtvUids scoping!
  plat.setDoc('portal_ctv_rewards/ctv_s1', { uid: 'ctv_s1', usablePoints: 50, tierPoints: 50 });
  plat.setDoc('portal_ctv_rewards/ctv_reassigned', { uid: 'ctv_reassigned', usablePoints: 120, tierPoints: 120, assignedSalesEmail: 'sales01@timestravel.vn' });

  const superTok = await mintJwt(edgeAuth, pem, kid, { uid: 'super_1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const sales1Tok = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s1', email: 'sales01@timestravel.vn', role: 'sales' });
  const sales2Tok = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s2', email: 'sales02@timestravel.vn', role: 'sales' });
  const taxTok = await mintJwt(edgeAuth, pem, kid, { uid: 'u_tax', email: 'nv006@timestravel.vn', role: 'accountant_tax' });
  const payTok = await mintJwt(edgeAuth, pem, kid, { uid: 'u_pay', email: 'nv007@timestravel.vn', role: 'accountant_payment' });

  const callApi = (token, payload, extraHeaders = {}) =>
    ledgerMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...extraHeaders },
        body: JSON.stringify(payload)
      }),
      env,
      fetcher: plat.fetcher,
      nowMs: Date.UTC(2027, 0, 10, 5, 0, 0)
    });

  // Sales 1 admin_overview -> ONLY ctv_s1 & ctv_s1 rewards (NOT ctv_reassigned even though stale reward doc still had sales01!)
  const ovS1 = await callApi(sales1Tok, { action: 'admin_overview' });
  assert.equal(ovS1.status, 200);
  const ovS1Json = await ovS1.json();
  assert.equal(ovS1Json.scope, 'self');
  assert.deepEqual(ovS1Json.accounts.map((a) => a.uid), ['ctv_s1']);
  assert.deepEqual(ovS1Json.rewards.map((r) => r.uid), ['ctv_s1']);

  // Sales 2 admin_overview -> gets ctv_reassigned & its 120 pts reward via allowedCtvUids!
  const ovS2 = await callApi(sales2Tok, { action: 'admin_overview' });
  assert.equal(ovS2.status, 200);
  const ovS2Json = await ovS2.json();
  assert.deepEqual(ovS2Json.accounts.map((a) => a.uid), ['ctv_reassigned']);
  assert.deepEqual(ovS2Json.rewards.map((r) => r.uid), ['ctv_reassigned']);

  // Sales 1 cannot read ctv_reassigned via ctv_detail
  assert.equal((await callApi(sales1Tok, { action: 'ctv_detail', uid: 'ctv_reassigned' })).status, 403);

  // Sales (real & Persona) strictly blocked 403 on all admin/config/mature/approve/promo-edit actions
  const forbiddenSalesActions = [
    { action: 'save_config', config: { webPointsPerRoomNight: 9 } },
    { action: 'save_loyalty_config', config: { webPointsPerRoomNight: 9 } },
    { action: 'mature_pending' },
    { action: 'drain_matured_loyalty' },
    { action: 'approve_loyalty_adjustment', proposalId: 'p1' },
    { action: 'approve_sales_reward', rewardId: 'r1' },
    { action: 'approve_ctv_account', uid: 'ctv_s1' },
    { action: 'approve_100ctv_milestone', staffId: 'NV001' },
    { action: 'save_voucher_campaign', sourceType: 'WELCOME', enabled: true },
    { action: 'accountant_sales_points_board' }
  ];
  for (const payload of forbiddenSalesActions) {
    assert.equal((await callApi(sales1Tok, payload)).status, 403, `Real Sales must get 403 on ${payload.action}`);
    assert.equal(
      (await callApi(superTok, payload, { 'X-TT-Pilot-Persona': 'sales' })).status,
      403,
      `Persona Sales must get 403 on ${payload.action}`
    );
  }

  // [3.1] Sales CAN read published promo/voucher campaigns in READ-ONLY mode!
  const promoS1 = await callApi(sales1Tok, { action: 'get_voucher_campaigns' });
  assert.equal(promoS1.status, 200);
  const promoS1Json = await promoS1.json();
  assert.equal(promoS1Json.readOnly, true);
  assert.equal(promoS1Json.permissions.canReadPublishedPromos, true);
  assert.equal(promoS1Json.permissions.canManagePromos, false);

  // accountant_tax & accountant_payment (real & Persona) -> 403 on admin_overview, ops_loyalty_board, save_config, mature_pending; 200 read-only on get_voucher_campaigns
  for (const [label, tok, hdrs] of [
    ['real_tax', taxTok, {}],
    ['real_payment', payTok, {}],
    ['persona_tax', superTok, { 'X-TT-Pilot-Persona': 'accountant_tax' }],
    ['persona_payment', superTok, { 'X-TT-Pilot-Persona': 'accountant_payment' }]
  ]) {
    assert.equal((await callApi(tok, { action: 'admin_overview' }, hdrs)).status, 403, `${label} must get 403 on admin_overview`);
    assert.equal((await callApi(tok, { action: 'ops_loyalty_board' }, hdrs)).status, 403, `${label} must get 403 on ops_loyalty_board`);
    assert.equal((await callApi(tok, { action: 'save_config', config: {} }, hdrs)).status, 403, `${label} must get 403 on save_config`);
    assert.equal((await callApi(tok, { action: 'mature_pending' }, hdrs)).status, 403, `${label} must get 403 on mature_pending`);
    assert.equal((await callApi(tok, { action: 'save_voucher_campaign', sourceType: 'WELCOME', enabled: true }, hdrs)).status, 403, `${label} must get 403 on save_voucher_campaign`);
    const pRes = await callApi(tok, { action: 'get_voucher_campaigns' }, hdrs);
    assert.equal(pRes.status, 200, `${label} can read published promos read-only`);
    const pJson = await pRes.json();
    assert.equal(pJson.readOnly, true);
    assert.equal(pJson.permissions.canManagePromos, false);
  }
});

test('v6.9.3 TC04 (UI): OpsLoyaltyView hides Sales filter/drain/admin tabs for Sales (read-only offers), exposes Founder 5đ/2027-01-01 config; CtvHub shows 5đ/1đ/30đ guide & order preview', async () => {
  const opsLoy = await importEsm('src', 'views', 'ops', 'OpsLoyaltyView.js');
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');

  // 1) OpsLoyaltyView as Sales: hides "Mọi Sales / Sales phụ trách", hides "Chốt điểm đến hạn", hides admin/config tabs, shows Offers read-only (0 save buttons!)
  await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
    const handle = await opsLoy.renderOpsLoyaltyView(host, {
      doc,
      actor: { email: 'sales01@timestravel.vn', staffRole: 'sales' },
      client: {
        getOpsLoyaltyBoard: async () => ({
          ok: true,
          actorRole: 'sales',
          actorRoleLabel: 'Sales',
          scope: 'self',
          permissions: {
            canView: true,
            canViewAdminBoards: false,
            canReadPublishedPromos: true,
            canManagePromos: false,
            canMaturePending: false,
            canSaveConfig: false,
            canPropose: false,
            canApprove: false
          },
          totals: { ctvCount: 1, usablePoints: 30, pendingPoints: 0 },
          ctvs: [{ ctvUid: 'c1', ctvShortCode: 'C0001', fullName: 'CTV 1', usablePoints: 30, pendingPoints: 0, tierPoints: 30, tierKey: 'SILVER', tierLabel: 'Hạng Bạc', assignedSalesEmail: 'sales01@timestravel.vn' }],
          orders: [],
          proposals: [],
          config: { webPointsPerRoomNight: 5, webPointsEffectiveFrom: '2027-01-01', tiers: [{ key: 'SILVER', label: 'Hạng Bạc', minPoints: 0 }] }
        })
      }
    }, { tab: 'config' }); // Even if attempting to open 'config', must clamp away for Sales!
    await settle(40);

    assert.equal(host.querySelector('[data-loy-filter="salesEmail"]'), null, 'Sales MUST NOT see Mọi Sales filter');
    assert.equal(host.textContent.includes('Mọi Sales'), false);
    assert.equal(host.querySelector('[data-loy-action="drain"]'), null, 'Sales MUST NOT see Chốt điểm đến hạn button');
    assert.equal(host.textContent.includes('Chốt điểm đến hạn'), false);
    assert.equal(host.querySelector('[data-loy-tab="config"]'), null, 'Sales MUST NOT see Cấu hình tab');
    assert.equal(host.querySelector('[data-loy-tab="proposals"]'), null, 'Sales MUST NOT see Đề xuất tab');
    assert.equal(host.querySelector('[data-loy-tab="sales_points"]'), null, 'Sales MUST NOT see Điểm thưởng Sales admin tab');
    assert.equal(host.querySelector('[data-loy-config="1"]'), null, 'Sales MUST NOT render config panel even when params.tab="config"');

    // Click Kho ưu đãi & Deal Hot tab -> read-only mode with ZERO save buttons!
    const offersTab = host.querySelector('[data-loy-tab="offers"]');
    assert.ok(offersTab, 'Sales MUST see Kho ưu đãi tab in read-only mode');
    offersTab.click();
    await settle(20);
    assert.ok(host.querySelector('[data-offers-readonly="1"]'), 'Offers tab must show read-only banner for Sales');
    assert.equal(host.querySelectorAll('[data-campaign-save], [data-deal-save]').length, 0, 'Sales MUST see 0 save buttons in Offers tab');
    const offerInputs = Array.from(host.querySelectorAll('[data-ops-offers-editor="1"] input, [data-ops-offers-editor="1"] select, [data-ops-offers-editor="1"] textarea'));
    assert.ok(offerInputs.length > 0 && offerInputs.every((el) => el.disabled === true), 'All offer fields must be disabled for Sales');
    handle.destroy();
  });

  // 2) OpsLoyaltyView as Founder: sees 5 pts/night Web & editable effectiveFrom date (default 2027-01-01)
  await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host, win }) => {
    const savedConfigs = [];
    const handle = await opsLoy.renderOpsLoyaltyView(host, {
      doc,
      actor: { email: 'book.timestravel@gmail.com', isSuperAdmin: true },
      client: {
        getOpsLoyaltyBoard: async () => ({
          ok: true,
          actorRole: 'founder_admin',
          actorRoleLabel: 'Founder / Admin',
          scope: 'all',
          permissions: { canSaveConfig: true, canMaturePending: true, canManagePromos: true, canApprove: true, canPropose: true },
          totals: {},
          ctvs: [],
          orders: [],
          proposals: [],
          config: {
            pointsPerRoomNight: 1,
            webPointsPerRoomNight: 5,
            legacyWebPointsPerRoomNight: 2,
            outsideWebPointsPerRoomNight: 1,
            webPointsEffectiveFrom: '2027-01-01',
            policyVersion: 2,
            pointValueVnd: 1000,
            tiers: [
              { key: 'SILVER', label: 'Hạng Bạc', minPoints: 0, configured: true },
              { key: 'GOLD', label: 'Hạng Vàng', minPoints: 100, configured: true }
            ]
          }
        }),
        saveOpsLoyaltyConfig: async (payload) => { savedConfigs.push(payload); return { ok: true }; }
      }
    }, { tab: 'config' });
    await settle(40);

    const webRateInp = host.querySelector('[data-loy-cfg="webPointsPerRoomNight"]');
    const effInp = host.querySelector('[data-loy-cfg="webPointsEffectiveFrom"]');
    const preview = host.querySelector('[data-loy-cfg-preview="1"]');
    assert.equal(webRateInp.value, '5');
    assert.equal(effInp.value, '2027-01-01');
    assert.match(preview.textContent, /01\/01\/2027/);
    assert.match(preview.textContent, /2 phòng × 3 đêm = 30 điểm = 30\.000đ/);

    effInp.value = '2027-04-01';
    effInp.dispatchEvent(new win.Event('change', { bubbles: true }));
    host.querySelector('[data-loy-action="save_config"]').click();
    await settle(30);
    assert.equal(savedConfigs.length, 1);
    assert.equal(savedConfigs[0].config.webPointsPerRoomNight, 5);
    assert.equal(savedConfigs[0].config.webPointsEffectiveFrom, '2027-04-01');
    handle.destroy();
  });

  // 3) CtvHub rewards & orders tabs display 5 pts/night from 01/01/2027, 1 pt outside Web, 1 pt = 1.000đ, example 2 phòng × 3 đêm = 30 điểm
  await withDom('https://ctv.timestravel.vn/', async ({ doc, host, win }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    const rewHost = doc.createElement('div');
    host.appendChild(rewHost);
    ctvHub.renderCtvCorner(rewHost, {
      store,
      hotels: [],
      initialTab: 'rewards',
      loyaltyDetail: {
        summary: { usablePoints: 30, tierPoints: 30, pendingPoints: 0 },
        config: { webPointsPerRoomNight: 5, legacyWebPointsPerRoomNight: 2, outsideWebPointsPerRoomNight: 1, webPointsEffectiveFrom: '2027-01-01', pointValueVnd: 1000 }
      }
    });
    assert.match(rewHost.textContent, /5 điểm\s*\/\s*đêm phòng/i);
    assert.match(rewHost.textContent, /01\/01\/2027/);
    assert.match(rewHost.textContent, /1 điểm\s*\/\s*đêm phòng/i);
    assert.match(rewHost.textContent, /1 điểm\s*=\s*1\.000đ/i);
    assert.match(rewHost.textContent, /2 phòng\s*×\s*3 đêm\s*=\s*30 điểm/i);

    const ordHost = doc.createElement('div');
    host.appendChild(ordHost);
    ctvHub.renderCtvCorner(ordHost, {
      store,
      hotels: [],
      initialTab: 'orders',
      bookings: [
        { orderCode: 'TIMESBK2701', hotelName: 'Furama Resort', quotedRoomNights: 6, sourceChannel: 'web', bookingDate: '2027-01-05' },
        { orderCode: 'TIMESBK2698', hotelName: 'Shilla Monogram', quotedRoomNights: 6, sourceChannel: 'web', bookingDate: '2026-12-28' }
      ],
      loyaltyDetail: {
        config: { webPointsPerRoomNight: 5, legacyWebPointsPerRoomNight: 2, outsideWebPointsPerRoomNight: 1, webPointsEffectiveFrom: '2027-01-01', pointValueVnd: 1000 }
      }
    });
    assert.match(ordHost.textContent, /Dự kiến \+30 điểm \(5 điểm\/đêm\)/);
    assert.match(ordHost.textContent, /Dự kiến \+12 điểm \(2 điểm\/đêm\)/);
  });
});

test('v6.9.3 TC05 (Hygiene): Zero Unicode Emoji & Zero External CDN across all 5 owned files', () => {
  const ownedFiles = [
    'functions/api/loyalty-ledger.js',
    'functions/api/ops-reconcile.js',
    'src/views/ops/OpsLoyaltyView.js',
    'src/views/CtvHub.js',
    'tests/v693_loyalty_5pts_no_retro.test.cjs'
  ];
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\uFE0F]/u;
  const cdnRe = /https?:\/\/(?:cdn\.|unpkg\.com|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(emojiRe.test(src), false, `${rel} must contain ZERO Unicode Emoji`);
    assert.equal(cdnRe.test(src), false, `${rel} must contain ZERO External CDN URLs`);
  }
});
