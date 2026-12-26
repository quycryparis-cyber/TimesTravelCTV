'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl: __pUrl, REPO_ROOT } = require('./_portable.cjs');

function makeTestRsaKeyPair(kid = 'kid-v6107-loy') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

const SHARED_RSA = makeTestRsaKeyPair('kid-v6107-loy');

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'ctv', isSuperAdmin = false }) {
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
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v6107', expires_in: 3600 }), { status: 200 });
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

      for (const w of writes) {
        if (!w?.update?.name) continue;
        const rel = w.update.name.startsWith(docPrefix) ? w.update.name.slice(docPrefix.length) : w.update.name;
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
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, listDocsByPrefix, fetcher };
}

async function setupHarness() {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const ledgerMod = await import(__pUrl('functions', 'api', 'loyalty-ledger.js'));
  const ordersMod = await import(__pUrl('functions', 'api', 'ops-orders.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const platform = createMockFirestorePlatform({ edgeAuth, pubJwk });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6107-test-secret',
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });

  // Staff RBAC fixtures: Founder, NV005 Lan Anh (General Acct), NV006 Tax, NV007 Payment, Manager, Sales
  platform.setDoc('portal_admins/ketoan.lananh@timestravel.vn', {
    email: 'ketoan.lananh@timestravel.vn',
    name: 'Nguyễn Thị Lan Anh',
    staffId: 'NV005',
    role: 'accountant',
    staffRole: 'ops_accountant',
    accountingSubrole: 'general',
    canReconcileOrders: true,
    active: true,
    permissions: { ops_access: true }
  });
  platform.setDoc('portal_admins/ketoan.thue@timestravel.vn', {
    email: 'ketoan.thue@timestravel.vn',
    name: 'Kế toán Thuế',
    staffId: 'NV006',
    role: 'accountant',
    staffRole: 'ops_accountant',
    accountingSubrole: 'tax',
    active: true,
    permissions: { ops_access: true }
  });
  platform.setDoc('portal_admins/ketoan.tt@timestravel.vn', {
    email: 'ketoan.tt@timestravel.vn',
    name: 'Phương Linh',
    staffId: 'NV007',
    role: 'accountant',
    staffRole: 'ops_accountant',
    accountingSubrole: 'payment',
    active: true,
    permissions: { ops_access: true }
  });
  platform.setDoc('portal_admins/manager@timestravel.vn', {
    email: 'manager@timestravel.vn',
    name: 'Quản lý ĐN',
    staffId: 'NV010',
    role: 'manager',
    staffRole: 'manager',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    permissions: { ops_access: true }
  });
  platform.setDoc('portal_admins/sales01@timestravel.vn', {
    email: 'sales01@timestravel.vn',
    name: 'Sales 01',
    staffId: 'NV001',
    role: 'sales',
    staffRole: 'sales',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    permissions: { ops_access: true }
  });

  const tokens = {
    founder: await mintJwt(edgeAuth, pem, kid, { uid: 'super_1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true }),
    nv005: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv005', email: 'ketoan.lananh@timestravel.vn', role: 'accountant' }),
    nv006: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv006', email: 'ketoan.thue@timestravel.vn', role: 'accountant' }),
    nv007: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv007', email: 'ketoan.tt@timestravel.vn', role: 'accountant' }),
    manager: await mintJwt(edgeAuth, pem, kid, { uid: 'u_mgr', email: 'manager@timestravel.vn', role: 'manager' }),
    sales: await mintJwt(edgeAuth, pem, kid, { uid: 'u_sales', email: 'sales01@timestravel.vn', role: 'sales' }),
    ctvSilver: await mintJwt(edgeAuth, pem, kid, { uid: 'ctv_silver', email: 'silver@example.com', role: 'ctv' }),
    ctvGold: await mintJwt(edgeAuth, pem, kid, { uid: 'ctv_gold', email: 'gold@example.com', role: 'ctv' }),
    ctvDiamond: await mintJwt(edgeAuth, pem, kid, { uid: 'ctv_diamond', email: 'diamond@example.com', role: 'ctv' })
  };

  function callLedger(token, payload, nowMs = Date.UTC(2027, 2, 15, 5, 0, 0)) {
    return ledgerMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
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
      nowMs,
      _txRetryDelayMs: 1
    });
  }

  function callOrders(token, payload, nowMs = Date.UTC(2027, 2, 15, 5, 0, 0)) {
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

  return { edgeAuth, ledgerMod, ordersMod, platform, env, tokens, callLedger, callOrders };
}

test('TC01 (T25-M07): 5/6/7 Tier Policy, Platinum Locked & Hidden from CTV, Split tierPoints(5)/usablePoints(6|7), Outside-Web 1pt, recognizedMinTierKey, threshold_impact_report & Unclaimed Loyalty', async () => {
  const { platform, tokens, callLedger } = await setupHarness();
  const t2027 = Date.UTC(2027, 2, 15, 5, 0, 0);

  platform.setDoc('portal_ctv_accounts/ctv_gold', {
    uid: 'ctv_gold', email: 'gold@example.com', fullName: 'CTV Vàng', ctvShortCode: 'C0200', approvalStatus: 'APPROVED', otpVerified: true
  });
  platform.setDoc('portal_ctv_accounts/ctv_diamond', {
    uid: 'ctv_diamond', email: 'diamond@example.com', fullName: 'CTV Kim cương', ctvShortCode: 'C1000', approvalStatus: 'APPROVED', otpVerified: true
  });
  platform.setDoc('portal_ctv_accounts/ctv_legacy_gold', {
    uid: 'ctv_legacy_gold', email: 'legacygold@example.com', fullName: 'CTV Vàng 2026', ctvShortCode: 'C0120', approvalStatus: 'APPROVED', otpVerified: true
  });

  // Seed rewards: Gold at 220 tierPoints, Diamond at 1050 tierPoints, Legacy 2026 Gold at 130 tierPoints (recognizedMinTierKey=GOLD)
  platform.setDoc('portal_ctv_rewards/ctv_gold', {
    uid: 'ctv_gold', usablePoints: 220, tierPoints: 220, pointDebt: 0, tierKey: 'GOLD', tierLabel: 'Hạng Vàng', recognizedMinTierKey: 'GOLD'
  });
  platform.setDoc('portal_ctv_rewards/ctv_diamond', {
    uid: 'ctv_diamond', usablePoints: 1050, tierPoints: 1050, pointDebt: 0, tierKey: 'DIAMOND', tierLabel: 'Hạng Kim cương', recognizedMinTierKey: 'DIAMOND'
  });
  platform.setDoc('portal_ctv_rewards/ctv_legacy_gold', {
    uid: 'ctv_legacy_gold', usablePoints: 130, tierPoints: 130, pointDebt: 0, tierKey: 'GOLD', tierLabel: 'Hạng Vàng', recognizedMinTierKey: 'GOLD'
  });

  // 1. CTV header summary: shows Bạc 0/5đ/50k, Vàng 200/6đ/100k, Kim cương 1000/7đ/200k; Platinum locked & hides minPoints/plannedWebRate!
  const hdrRes = await callLedger(tokens.ctvGold, { action: 'ctv_header_summary' }, t2027);
  assert.equal(hdrRes.status, 200);
  const hdrJson = await hdrRes.json();
  const tiersByKey = new Map(hdrJson.summary.tiers.map((t) => [t.key, t]));
  assert.equal(tiersByKey.get('SILVER').minPoints, 0);
  assert.equal(tiersByKey.get('SILVER').webRatePerNight, 5);
  assert.equal(tiersByKey.get('SILVER').birthdayVoucherVnd, 50000);
  assert.equal(tiersByKey.get('GOLD').minPoints, 200);
  assert.equal(tiersByKey.get('GOLD').webRatePerNight, 6);
  assert.equal(tiersByKey.get('GOLD').birthdayVoucherVnd, 100000);
  assert.equal(tiersByKey.get('DIAMOND').minPoints, 1000);
  assert.equal(tiersByKey.get('DIAMOND').webRatePerNight, 7);
  assert.equal(tiersByKey.get('DIAMOND').birthdayVoucherVnd, 200000);
  const platCtv = tiersByKey.get('PLATINUM');
  assert.equal(platCtv.locked, true);
  assert.equal(platCtv.comingSoon, true);
  assert.equal(platCtv.minPoints, undefined, 'Platinum threshold must be hidden on CTV response');
  assert.equal(platCtv.plannedWebRate, undefined, 'Platinum plannedWebRate must be hidden on CTV response');
  assert.equal(platCtv.webRatePerNight, undefined);
  assert.equal(platCtv.birthdayVoucherVnd, undefined);
  assert.equal(hdrJson.summary.outsideWebPolicyNoteVi, 'Đặt ngoài Web: 1 điểm/đêm phòng, áp dụng cho mọi hạng.');
  assert.equal(hdrJson.summary.tierSchedule.activeSchedule, 'POLICY_2027');
  assert.equal(hdrJson.summary.effectiveFrom, '2027-01-01');
  assert.equal(hdrJson.summary.transitionBannerVi, '');

  // 2. Block activating Platinum if minPoints <= 1000
  const badPlat = await callLedger(tokens.founder, {
    action: 'save_config',
    config: {
      tiers: [
        { key: 'SILVER', label: 'Hạng Bạc', minPoints: 0 },
        { key: 'GOLD', label: 'Hạng Vàng', minPoints: 200 },
        { key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 1000 },
        { key: 'PLATINUM', label: 'Hạng Platinum', minPoints: 900, locked: false, comingSoon: false, configured: true }
      ]
    }
  }, t2027);
  assert.equal(badPlat.status, 400);
  assert.equal((await badPlat.json()).error, 'PLATINUM_MIN_POINTS_REQUIRED');

  // 3. Split tierPoints (5/night) vs usablePoints (6/night for Gold, 7/night for Diamond) on 2027 Web orders
  const fourNightsItems = [
    { serviceType: 'hotel', itemStatus: 'confirmed', checkIn: '2027-03-10', checkOut: '2027-03-12', roomLines: [{ qty: 2 }] }
  ];
  platform.setDoc('portal_orders/ord_gold_web', {
    orderId: 'ord_gold_web', orderCode: 'TIMESBK27G1', ctvUid: 'ctv_gold',
    sourceChannel: 'web', bookingDate: '2027-03-01', loyaltyTierSnapshot: 'GOLD', items: fourNightsItems, status: 'Mới nhận'
  });
  const goldCred = await callLedger(tokens.founder, { action: 'reconcile_and_credit', orderId: 'ord_gold_web' }, t2027);
  assert.equal(goldCred.status, 200);
  const goldJson = await goldCred.json();
  assert.equal(goldJson.verifiedRoomNights, 4);
  assert.equal(goldJson.usableRatePerNight, 6);
  assert.equal(goldJson.tierRatePerNight, 5);
  assert.equal(goldJson.earnedPoints, 24);
  assert.equal(goldJson.earnedTierPoints, 20);
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_gold').usablePoints, 244); // 220 + 24
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_gold').tierPoints, 240);   // 220 + 20

  platform.setDoc('portal_orders/ord_dia_web', {
    orderId: 'ord_dia_web', orderCode: 'TIMESBK27D1', ctvUid: 'ctv_diamond',
    sourceChannel: 'web', bookingDate: '2027-03-01', loyaltyTierSnapshot: 'DIAMOND', items: fourNightsItems, status: 'Mới nhận'
  });
  const diaCred = await callLedger(tokens.founder, { action: 'reconcile_and_credit', orderId: 'ord_dia_web' }, t2027);
  assert.equal(diaCred.status, 200);
  const diaJson = await diaCred.json();
  assert.equal(diaJson.usableRatePerNight, 7);
  assert.equal(diaJson.tierRatePerNight, 5);
  assert.equal(diaJson.earnedPoints, 28);
  assert.equal(diaJson.earnedTierPoints, 20);
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_diamond').usablePoints, 1078);
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_diamond').tierPoints, 1070);

  // 4. Outside-Web = 1 pt/night for ALL tiers (even Diamond!)
  platform.setDoc('portal_orders/ord_dia_out', {
    orderId: 'ord_dia_out', orderCode: 'TIMESBK27D2', ctvUid: 'ctv_diamond',
    sourceChannel: 'outside_web', bookingDate: '2027-03-01', loyaltyTierSnapshot: 'DIAMOND', items: fourNightsItems, status: 'Mới nhận'
  });
  const diaOut = await callLedger(tokens.founder, { action: 'reconcile_and_credit', orderId: 'ord_dia_out' }, t2027);
  assert.equal(diaOut.status, 200);
  const diaOutJson = await diaOut.json();
  assert.equal(diaOutJson.usableRatePerNight, 1);
  assert.equal(diaOutJson.tierRatePerNight, 1);
  assert.equal(diaOutJson.earnedPoints, 4);
  assert.equal(diaOutJson.earnedTierPoints, 4);

  // 5. threshold_impact_report: Founder & NV005 allowed; Sales/Manager/NV006/NV007/CTV blocked 403!
  for (const deniedTok of [tokens.sales, tokens.manager, tokens.nv006, tokens.nv007, tokens.ctvGold]) {
    const denyRes = await callLedger(deniedTok, { action: 'threshold_impact_report' }, t2027);
    assert.equal(denyRes.status, 403);
  }
  const repFounder = await callLedger(tokens.founder, { action: 'threshold_impact_report' }, t2027);
  assert.equal(repFounder.status, 200);
  const repJson = await repFounder.json();
  assert.equal(repJson.zeroRetroactiveDowngrade, true);
  assert.equal(repJson.downgradedCount, 0);
  assert.equal(repJson.affectedCount, 1);
  assert.equal(repJson.affected[0].ctvUid, 'ctv_legacy_gold');
  assert.equal(repJson.affected[0].recognizedMinTierKey, 'GOLD');
  assert.equal(repJson.affected[0].preservedTierKey, 'GOLD');

  const repNv005 = await callLedger(tokens.nv005, { action: 'threshold_impact_report' }, t2027);
  assert.equal(repNv005.status, 200);

  // 6. Unclaimed loyalty parked in ops_lookup_index/unclaimed_loyalty__live__{canonicalKey} when ctvUid is empty
  platform.setDoc('portal_orders/ord_unclaimed_1', {
    orderId: 'ord_unclaimed_1', orderCode: 'TIMESBK27U1', ctvUid: '',
    customerType: 'CTV', ctvProfileCode: 'C9999', ctvPhone: '0912345678',
    sourceChannel: 'outside_web', bookingDate: '2027-03-01', items: fourNightsItems, status: 'Mới nhận'
  });
  const unclRes = await callLedger(tokens.founder, { action: 'reconcile_and_credit', orderId: 'ord_unclaimed_1' }, t2027);
  assert.equal(unclRes.status, 200);
  const unclJson = await unclRes.json();
  assert.equal(unclJson.unclaimed, true);
  assert.equal(unclJson.unclaimedDocId, 'unclaimed_loyalty__live__TIMESBK27U1');
  const unclDoc = platform.getDoc('ops_lookup_index/unclaimed_loyalty__live__TIMESBK27U1');
  assert.ok(unclDoc);
  assert.equal(unclDoc.status, 'PENDING_CTV_ACTIVATION');
  assert.equal(unclDoc.usablePoints, 4);
  assert.equal(unclDoc.ctvCode, 'C9999');
});

test('TC02 (T25-M07 + T26-M02): Birthday Voucher BDAY<YYYY>-<MaCTV> (50k/100k/200k, >=1M, Hotel/Villa/Combo, 30d, 1/yr) & Hard Block 403 CTV_WEB_ONLY_VOUCHER for Sales/Zalo', async () => {
  const { platform, tokens, callLedger } = await setupHarness();
  const tBday = Date.UTC(2027, 4, 15, 5, 0, 0); // 2027-05-15 VN

  platform.setDoc('portal_ctv_accounts/ctv_silver', {
    uid: 'ctv_silver', email: 'silver@example.com', fullName: 'CTV Bạc', ctvShortCode: 'C0011',
    birthDate: '1995-05-10', approvalStatus: 'APPROVED', otpVerified: true
  });
  platform.setDoc('portal_ctv_accounts/ctv_gold', {
    uid: 'ctv_gold', email: 'gold@example.com', fullName: 'CTV Vàng', ctvShortCode: 'C0022',
    birthDate: '1992-05-15', approvalStatus: 'APPROVED', otpVerified: true
  });
  platform.setDoc('portal_ctv_accounts/ctv_diamond', {
    uid: 'ctv_diamond', email: 'diamond@example.com', fullName: 'CTV Kim cương', ctvShortCode: 'C0033',
    birthDate: '1990-05-01', approvalStatus: 'APPROVED', otpVerified: true
  });
  platform.setDoc('portal_ctv_rewards/ctv_silver', { uid: 'ctv_silver', usablePoints: 100, tierPoints: 50, pointDebt: 0 });
  platform.setDoc('portal_ctv_rewards/ctv_gold', { uid: 'ctv_gold', usablePoints: 250, tierPoints: 250, pointDebt: 0 });
  platform.setDoc('portal_ctv_rewards/ctv_diamond', { uid: 'ctv_diamond', usablePoints: 1200, tierPoints: 1200, pointDebt: 0 });

  // Enable POINT_REDEEM campaign for redeem_points_to_voucher test
  await callLedger(tokens.founder, { action: 'save_voucher_campaign', sourceType: 'POINT_REDEEM', enabled: true, budgetVnd: 10000000 }, tBday);

  // 1. Sales/Staff/Zalo blocked 403 CTV_WEB_ONLY_VOUCHER on issue_birthday_voucher, redeem_points_to_voucher, hold_voucher
  const salesBday = await callLedger(tokens.sales, { action: 'issue_birthday_voucher', ctvUid: 'ctv_gold' }, tBday);
  assert.equal(salesBday.status, 403);
  assert.equal((await salesBday.json()).error, 'CTV_WEB_ONLY_VOUCHER');

  const zaloBday = await callLedger(tokens.ctvGold, { action: 'issue_birthday_voucher', sourceChannel: 'zalo' }, tBday);
  assert.equal(zaloBday.status, 403);
  assert.equal((await zaloBday.json()).error, 'CTV_WEB_ONLY_VOUCHER');

  const salesRedeem = await callLedger(tokens.sales, { action: 'redeem_points_to_voucher', ctvUid: 'ctv_gold', points: 50 }, tBday);
  assert.equal(salesRedeem.status, 403);
  assert.equal((await salesRedeem.json()).error, 'CTV_WEB_ONLY_VOUCHER');

  const outsideRedeem = await callLedger(tokens.ctvGold, { action: 'redeem_points_to_voucher', points: 50, sourceChannel: 'outside_web' }, tBday);
  assert.equal(outsideRedeem.status, 403);
  assert.equal((await outsideRedeem.json()).error, 'CTV_WEB_ONLY_VOUCHER');

  // CTV redeeming points on Web deducts ONLY usablePoints, NEVER tierPoints!
  const okRedeem = await callLedger(tokens.ctvGold, { action: 'redeem_points_to_voucher', points: 50, sourceChannel: 'web' }, tBday);
  assert.equal(okRedeem.status, 200);
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_gold').usablePoints, 200);
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_gold').tierPoints, 250, 'Redeeming points MUST NOT reduce tierPoints');

  // 2. Birthday voucher checks: minOrderVnd >= 1,000,000, serviceType hotel/villa/combo, 30-day window
  const tooLow = await callLedger(tokens.ctvSilver, { action: 'issue_birthday_voucher', orderTotalVnd: 950000, serviceType: 'hotel' }, tBday);
  assert.equal(tooLow.status, 400);
  assert.equal((await tooLow.json()).error, 'BELOW_MIN_ORDER_VND');

  const badSvc = await callLedger(tokens.ctvSilver, { action: 'issue_birthday_voucher', orderTotalVnd: 1500000, serviceType: 'ticket' }, tBday);
  assert.equal(badSvc.status, 400);
  assert.equal((await badSvc.json()).error, 'INELIGIBLE_SERVICE_SCOPE');

  const outWindow = await callLedger(tokens.ctvSilver, { action: 'issue_birthday_voucher', orderTotalVnd: 1500000, serviceType: 'hotel' }, Date.UTC(2027, 6, 20, 5, 0, 0));
  assert.equal(outWindow.status, 400);
  assert.equal((await outWindow.json()).error, 'OUTSIDE_BIRTHDAY_WINDOW');

  // 3. Issue valid Birthday Vouchers for Silver (50k), Gold (100k), Diamond (200k)
  const bSilver = await callLedger(tokens.ctvSilver, { action: 'issue_birthday_voucher', orderTotalVnd: 1200000, serviceType: 'hotel' }, tBday);
  assert.equal(bSilver.status, 200);
  const bSilverJson = await bSilver.json();
  assert.equal(bSilverJson.voucherCode, 'BDAY2027-C0011');
  assert.equal(bSilverJson.voucher.valueVnd, 50000);
  assert.equal(bSilverJson.voucher.minOrderVnd, 1000000);
  assert.deepEqual(bSilverJson.voucher.eligibleServiceTypes, ['hotel', 'villa', 'combo']);
  assert.equal(bSilverJson.voucher.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(bSilverJson.voucher.deductedFromSalesCommission, false);

  const bGold = await callLedger(tokens.ctvGold, { action: 'issue_birthday_voucher', orderTotalVnd: 2000000, serviceType: 'villa' }, tBday);
  assert.equal(bGold.status, 200);
  const bGoldJson = await bGold.json();
  assert.equal(bGoldJson.voucherCode, 'BDAY2027-C0022');
  assert.equal(bGoldJson.voucher.valueVnd, 100000);

  const bDia = await callLedger(tokens.ctvDiamond, { action: 'issue_birthday_voucher', orderTotalVnd: 3000000, serviceType: 'combo' }, tBday);
  assert.equal(bDia.status, 200);
  const bDiaJson = await bDia.json();
  assert.equal(bDiaJson.voucherCode, 'BDAY2027-C0033');
  assert.equal(bDiaJson.voucher.valueVnd, 200000);

  // 4. Max 1/year enforced atomically
  const bGoldDup = await callLedger(tokens.ctvGold, { action: 'issue_birthday_voucher', orderTotalVnd: 2000000, serviceType: 'hotel' }, tBday + 86400000);
  assert.equal(bGoldDup.status, 409);
  assert.equal((await bGoldDup.json()).error, 'BIRTHDAY_VOUCHER_ALREADY_ISSUED_THIS_YEAR');
});

test('TC03 (ST-03 Anti-Double-Spend 24h): Ignore client orderCreated/depositPaid, Atomic 1-Voucher/Order Lock (409), Strict consume_voucher (409), Lazy-Release in list_ctv_vouchers', async () => {
  const { platform, tokens, callLedger } = await setupHarness();
  const t0 = Date.UTC(2027, 4, 15, 2, 0, 0);

  platform.setDoc('portal_ctv_accounts/ctv_gold', {
    uid: 'ctv_gold', email: 'gold@example.com', fullName: 'CTV Vàng', ctvShortCode: 'C0022',
    birthDate: '1992-05-15', approvalStatus: 'APPROVED', otpVerified: true
  });
  platform.setDoc('portal_ctv_rewards/ctv_gold', { uid: 'ctv_gold', usablePoints: 300, tierPoints: 300, pointDebt: 0 });
  await callLedger(tokens.founder, { action: 'save_voucher_campaign', sourceType: 'POINT_REDEEM', enabled: true, budgetVnd: 10000000 }, t0);

  const r1 = await (await callLedger(tokens.ctvGold, { action: 'redeem_points_to_voucher', points: 50 }, t0)).json();
  const r2 = await (await callLedger(tokens.ctvGold, { action: 'redeem_points_to_voucher', points: 100 }, t0 + 1000)).json();
  const vc1 = r1.voucherCode;
  const vc2 = r2.voucherCode;

  // 1. Sales blocked from calling hold_voucher on behalf of CTV
  const salesHold = await callLedger(tokens.sales, {
    action: 'hold_voucher', voucherCode: vc1, ctvUid: 'ctv_gold', requestId: 'REQ_ST03_1', sourceChannel: 'web'
  }, t0);
  assert.equal(salesHold.status, 403);
  assert.equal((await salesHold.json()).error, 'CTV_WEB_ONLY_VOUCHER');

  // 2. Client tries to spoof orderCreated: true & depositPaid: true -> server HARDCODES both to false!
  const holdSpoof = await callLedger(tokens.ctvGold, {
    action: 'hold_voucher',
    voucherCode: vc1,
    requestId: 'REQ_ST03_1',
    orderCreated: true,
    depositPaid: true,
    sourceChannel: 'web'
  }, t0);
  assert.equal(holdSpoof.status, 200);
  const holdSpoofJson = await holdSpoof.json();
  assert.equal(holdSpoofJson.hold.orderCreated, false, 'Server MUST hardcode orderCreated: false');
  assert.equal(holdSpoofJson.hold.depositPaid, false, 'Server MUST hardcode depositPaid: false');
  assert.equal(platform.getDoc(`voucher_holds/${vc1}`).orderCreated, false);
  assert.equal(platform.getDoc(`voucher_holds/${vc1}`).depositPaid, false);

  // 3. Atomic 1-voucher-per-order lock: holding a 2nd voucher on SAME requestId -> 409 SINGLE_VOUCHER_PER_ORDER_ONLY!
  const holdSecond = await callLedger(tokens.ctvGold, {
    action: 'hold_voucher',
    voucherCode: vc2,
    requestId: 'REQ_ST03_1',
    sourceChannel: 'web'
  }, t0 + 5000);
  assert.equal(holdSecond.status, 409);
  assert.equal((await holdSecond.json()).error, 'SINGLE_VOUCHER_PER_ORDER_ONLY');

  // 4. consume_voucher with mismatched requestId -> 409 VOUCHER_HOLD_EXPIRED_OR_REASSIGNED!
  const consWrongReq = await callLedger(tokens.ctvGold, {
    action: 'consume_voucher',
    voucherCode: vc1,
    orderCode: 'TIMESBK9001',
    requestId: 'REQ_OTHER_999'
  }, t0 + 3600 * 1000);
  assert.equal(consWrongReq.status, 409);
  assert.equal((await consWrongReq.json()).error, 'VOUCHER_HOLD_EXPIRED_OR_REASSIGNED');

  // 5. consume_voucher AFTER 24h expiry -> 409 VOUCHER_HOLD_EXPIRED_OR_REASSIGNED!
  const consExpired = await callLedger(tokens.ctvGold, {
    action: 'consume_voucher',
    voucherCode: vc1,
    orderCode: 'TIMESBK9001',
    requestId: 'REQ_ST03_1'
  }, t0 + 25 * 3600 * 1000);
  assert.equal(consExpired.status, 409);
  assert.equal((await consExpired.json()).error, 'VOUCHER_HOLD_EXPIRED_OR_REASSIGNED');

  // 6. Lazy-release in list_ctv_vouchers at +25h releases vc1 back to AVAILABLE & clears req_vc__live__REQ_ST03_1!
  const listAfter25h = await callLedger(tokens.ctvGold, { action: 'list_ctv_vouchers' }, t0 + 25 * 3600 * 1000);
  assert.equal(listAfter25h.status, 200);
  const listJson = await listAfter25h.json();
  assert.ok(listJson.lazyReleasedCodes.includes(vc1));
  assert.equal(platform.getDoc(`ctv_vouchers/${vc1}`).status, 'AVAILABLE');
  assert.equal(platform.getDoc('ops_lookup_index/req_vc__live__REQ_ST03_1').status, 'RELEASED_EXPIRED');

  // After lazy-release, vc2 CAN now hold REQ_ST03_1 and consume cleanly within 24h!
  const t1 = t0 + 26 * 3600 * 1000;
  const holdVc2Ok = await callLedger(tokens.ctvGold, {
    action: 'hold_voucher', voucherCode: vc2, requestId: 'REQ_ST03_1', sourceChannel: 'web'
  }, t1);
  assert.equal(holdVc2Ok.status, 200);
  const consVc2Ok = await callLedger(tokens.ctvGold, {
    action: 'consume_voucher', voucherCode: vc2, orderCode: 'TIMESBK9002', requestId: 'REQ_ST03_1'
  }, t1 + 3600 * 1000);
  assert.equal(consVc2Ok.status, 200);
  assert.equal((await consVc2Ok.json()).discountVnd, 100000);
});

test('TC04 (T25-M07): ops-orders Frozen Tier Snapshot + Lock/Unlock/Revoke CTV Order Loyalty (RBAC 403 Matrix, Reason Required, Zero-Debt Revoke -> Founder Queue, Zero Financial Mutation)', async () => {
  const { platform, tokens, callOrders, callLedger } = await setupHarness();
  const t2027 = Date.UTC(2027, 3, 20, 5, 0, 0); // 2027-04-20 VN

  // Seed GOLD CTV (tierPoints=300)
  platform.setDoc('portal_ctv_rewards/ctv_gold', {
    uid: 'ctv_gold', ctvUid: 'ctv_gold', dataEnv: 'live',
    usablePoints: 300, tierPoints: 300, pointDebt: 0, tierKey: 'GOLD', tierLabel: 'Hạng Vàng', recognizedMinTierKey: 'GOLD'
  });

  // 1. Creating a Web CTV order freezes loyaltyTierSnapshot=GOLD, usableRate=6, tierRate=5, policyVersion=2
  const createRes = await callOrders(tokens.sales, {
    action: 'create_quick',
    dataEnv: 'live',
    guestRepName: 'Khách Đoàn A',
    customerType: 'CTV',
    ctvUid: 'ctv_gold',
    sourceChannel: 'web',
    sourceCtvRequestId: 'YCBG27001',
    bookingDate: '2027-04-01',
    totalReceivable: 12000000,
    actualReceived: 12000000,
    items: [
      {
        serviceType: 'hotel',
        hotelName: 'Resort A',
        checkIn: '2027-04-10',
        checkOut: '2027-04-12',
        nights: 2,
        rooms: 2,
        roomLines: [{ roomType: 'Deluxe', qty: 2, nights: 2 }],
        sellingAmount: 12000000
      }
    ]
  }, t2027);
  assert.equal(createRes.status, 201);
  const createJson = await createRes.json();
  const orderCode = createJson.orderCode;
  assert.equal(createJson.order.loyaltyTierSnapshot, 'GOLD');
  assert.equal(createJson.order.loyaltyPointsPerRoomNightSnapshot, 6);
  assert.equal(createJson.order.loyaltyTierPointsPerRoomNightSnapshot, 5);
  assert.equal(createJson.order.loyaltyPolicyVersion, 2);

  // 2. RBAC 403 Matrix on lock_order_ctv_loyalty / unlock_order_ctv_loyalty / revoke_order_ctv_loyalty
  for (const act of ['lock_order_ctv_loyalty', 'unlock_order_ctv_loyalty', 'revoke_order_ctv_loyalty']) {
    for (const deniedTok of [tokens.nv006, tokens.nv007, tokens.sales, tokens.manager, tokens.ctvGold]) {
      const denyRes = await callOrders(deniedTok, { action: act, orderCode, reason: 'Thử vượt quyền' }, t2027);
      assert.equal(denyRes.status, 403, `${act} MUST block unauthorized actor with 403`);
    }
  }

  // 3. Reason is MANDATORY for lock & revoke (400 REASON_REQUIRED)
  const lockNoReason = await callOrders(tokens.nv005, { action: 'lock_order_ctv_loyalty', orderCode, reason: '   ' }, t2027);
  assert.equal(lockNoReason.status, 400);
  assert.equal((await lockNoReason.json()).error, 'REASON_REQUIRED');

  const revNoReason = await callOrders(tokens.founder, { action: 'revoke_order_ctv_loyalty', orderCode, reason: '' }, t2027);
  assert.equal(revNoReason.status, 400);
  assert.equal((await revNoReason.json()).error, 'REASON_REQUIRED');

  // 4. NV005 Lan Anh locks CTV loyalty -> LOCKED_NO_POINTS, zero financial mutation!
  const beforeLock = platform.getDoc(`ops_orders/${orderCode}`);
  const lockRes = await callOrders(tokens.nv005, {
    action: 'lock_order_ctv_loyalty',
    orderCode,
    reason: 'Đơn ngoại lệ giá đặc biệt không tích điểm'
  }, t2027);
  assert.equal(lockRes.status, 200);
  const lockJson = await lockRes.json();
  assert.equal(lockJson.ctvLoyaltyLocked, true);
  assert.equal(lockJson.loyaltySyncState, 'LOCKED_NO_POINTS');
  const afterLock = platform.getDoc(`ops_orders/${orderCode}`);
  assert.equal(afterLock.totalReceivable, beforeLock.totalReceivable);
  assert.equal(afterLock.actualReceived, beforeLock.actualReceived);
  assert.equal(afterLock.ctvLoyaltyLockReason, 'Đơn ngoại lệ giá đặc biệt không tích điểm');
  assert.equal(afterLock.ctvLoyaltyLockedBy, 'ketoan.lananh@timestravel.vn');

  // Pending checkout maturation MUST skip locked order!
  platform.setDoc(`ops_lookup_index/loyalty_pending__live__YCBG27001`, {
    indexId: 'loyalty_pending__live__YCBG27001',
    kind: 'loyalty_pending',
    dataEnv: 'live',
    status: 'PENDING_CHECKOUT',
    ctvUid: 'ctv_gold',
    orderCode,
    sourceCtvRequestId: 'YCBG27001',
    canonicalLoyaltyKey: 'YCBG27001',
    checkOut: '2027-04-12',
    roomNights: 4,
    pendingPoints: 24,
    pointsPerRoomNight: 6
  });
  const drainLocked = await callLedger(tokens.founder, { action: 'drain_matured_loyalty', dataEnv: 'live' }, t2027);
  assert.equal(drainLocked.status, 200);
  assert.equal((await drainLocked.json()).matured, 0, 'Locked order MUST NOT auto-mature points after check-out');

  // 5. NV005 unlocks CTV loyalty -> order already checked-out (2027-04-12 < 2027-04-20) & 100% paid -> auto-credits ONCE using frozen GOLD snapshot (+24 usable, +20 tier)!
  const unlockRes = await callOrders(tokens.nv005, {
    action: 'unlock_order_ctv_loyalty',
    orderCode,
    reason: 'Xác nhận đủ điều kiện tích điểm lại'
  }, t2027);
  assert.equal(unlockRes.status, 200);
  const unlockJson = await unlockRes.json();
  assert.equal(unlockJson.ctvLoyaltyLocked, false);
  assert.equal(unlockJson.autoCredited, true);
  assert.equal(unlockJson.creditedPoints, 24);
  assert.equal(unlockJson.creditedTierPoints, 20);
  assert.equal(unlockJson.loyaltySyncState, 'CREDITED');
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_gold').usablePoints, 324); // 300 + 24
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_gold').tierPoints, 320);   // 300 + 20

  // Second unlock is strictly idempotent -> NO double credit!
  const unlockAgain = await callOrders(tokens.nv005, { action: 'unlock_order_ctv_loyalty', orderCode, reason: 'Gọi lại' }, t2027);
  assert.equal(unlockAgain.status, 200);
  assert.equal((await unlockAgain.json()).autoCredited, false);
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_gold').usablePoints, 324);

  // 6. Simulate CTV spent almost all usable points (usablePoints = 10 < 24), then Founder revokes order points!
  //    MUST clamp usablePoints = 0, pointDebt = 0 (ZERO debt!), append REVOKE_BY_ADMIN ledger (0 history deletion),
  //    push LOYALTY_REVOKE_INSUFFICIENT_POINTS into ops_reconcile_review_queue for Founder, and keep financial totals UNCHANGED!
  const rwBeforeRevoke = platform.getDoc('portal_ctv_rewards/ctv_gold');
  platform.setDoc('portal_ctv_rewards/ctv_gold', { ...rwBeforeRevoke, usablePoints: 10, pointDebt: 0 });
  const ordBeforeRevoke = platform.getDoc(`ops_orders/${orderCode}`);

  const revRes = await callOrders(tokens.founder, {
    action: 'revoke_order_ctv_loyalty',
    orderCode,
    reason: 'Phát hiện gian lận tích điểm đơn nội bộ'
  }, t2027);
  assert.equal(revRes.status, 200);
  const revJson = await revRes.json();
  assert.equal(revJson.loyaltySyncState, 'REVOKED');
  assert.equal(revJson.ctvLoyaltyLocked, true);
  assert.equal(revJson.usablePointsAfter, 0);
  assert.equal(revJson.pointDebt, 0, 'MUST NOT create pointDebt on insufficient-points revocation');
  assert.equal(revJson.actualDeductedUsable, 10);
  assert.equal(revJson.shortfallPoints, 14);
  assert.ok(revJson.reviewQueueId);

  const rwAfterRevoke = platform.getDoc('portal_ctv_rewards/ctv_gold');
  assert.equal(rwAfterRevoke.usablePoints, 0);
  assert.equal(rwAfterRevoke.pointDebt, 0);
  assert.equal(rwAfterRevoke.tierPoints, 300); // 320 - 20

  // Append-only REVOKE_BY_ADMIN ledger exists & original CREDIT ledger still intact!
  const revLedger = platform.getDoc(`portal_loyalty_ledger/${revJson.revId}`);
  assert.ok(revLedger);
  assert.equal(revLedger.type, 'REVOKE_BY_ADMIN');
  assert.equal(revLedger.shortfallPoints, 14);
  assert.ok(platform.getDoc('portal_loyalty_ledger/ctv_ord_YCBG27001'), 'Original CREDIT ledger history MUST NOT be deleted');

  // Review queue item for Founder exists!
  const reviewItem = platform.getDoc(`ops_reconcile_review_queue/${revJson.reviewQueueId}`);
  assert.ok(reviewItem);
  assert.equal(reviewItem.type, 'LOYALTY_REVOKE_INSUFFICIENT_POINTS');
  assert.equal(reviewItem.targetRole, 'founder');
  assert.equal(reviewItem.shortfallPoints, 14);
  assert.equal(reviewItem.pointDebtCreated, 0);

  // Order financials 100% untouched!
  const ordAfterRevoke = platform.getDoc(`ops_orders/${orderCode}`);
  assert.equal(ordAfterRevoke.totalReceivable, ordBeforeRevoke.totalReceivable);
  assert.equal(ordAfterRevoke.actualReceived, ordBeforeRevoke.actualReceived);
  assert.equal(ordAfterRevoke.totalNet, ordBeforeRevoke.totalNet);
  assert.equal(ordAfterRevoke.loyaltySyncState, 'REVOKED');
});

test('TC05 (Hygiene): Zero Unicode Emoji & Zero External CDN URLs in owned files', () => {
  const files = [
    path.join(REPO_ROOT, 'functions/api/loyalty-ledger.js'),
    path.join(REPO_ROOT, 'functions/api/ops-orders.js'),
    path.join(REPO_ROOT, 'tests/v6107_loyalty_api.test.cjs')
  ];
  const emojiRe = /\p{Extended_Pictographic}/u;
  const cdnRe = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|cdn\.tailwindcss\.com)/i;
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    const emojiHit = content.match(emojiRe);
    assert.equal(emojiHit, null, `Found forbidden Unicode Emoji in ${path.basename(f)}: ${emojiHit ? emojiHit[0] : ''}`);
    const cdnHit = content.match(cdnRe);
    assert.equal(cdnHit, null, `Found forbidden external CDN in ${path.basename(f)}: ${cdnHit ? cdnHit[0] : ''}`);
  }
});
