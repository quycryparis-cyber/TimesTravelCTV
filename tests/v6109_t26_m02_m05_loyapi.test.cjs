'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl: __pUrl, REPO_ROOT } = require('./_portable.cjs');

function makeRsaKeyPair(kid = 'kid-v6109-loyapi') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

const SHARED_RSA = makeRsaKeyPair('kid-v6109-loyapi');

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
    return new Date(1_805_000_000_000 + ver * 1000).toISOString();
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
      return new Response(JSON.stringify(out.length ? out : [{ readTime: '2027-01-01T00:00:00Z' }]), { status: 200 });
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
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const platform = createMockFirestorePlatform({ edgeAuth, pubJwk });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6109-test-secret',
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });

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
  platform.setDoc('portal_admins/ketoan.other@timestravel.vn', {
    email: 'ketoan.other@timestravel.vn',
    name: 'Kế toán Khác',
    staffId: 'NV020',
    role: 'accountant',
    staffRole: 'ops_accountant',
    canReconcileOrders: true,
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
    nv020: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv020', email: 'ketoan.other@timestravel.vn', role: 'accountant' }),
    manager: await mintJwt(edgeAuth, pem, kid, { uid: 'u_mgr', email: 'manager@timestravel.vn', role: 'manager' }),
    sales: await mintJwt(edgeAuth, pem, kid, { uid: 'u_sales', email: 'sales01@timestravel.vn', role: 'sales' }),
    ctv1: await mintJwt(edgeAuth, pem, kid, { uid: 'ctv_t26_1', email: 'ctv1@example.com', role: 'ctv' }),
    ctv2: await mintJwt(edgeAuth, pem, kid, { uid: 'ctv_t26_2', email: 'ctv2@example.com', role: 'ctv' })
  };

  function callLedger(token, payload, nowMs = Date.UTC(2027, 0, 15, 5, 0, 0), extraHeaders = {}) {
    return ledgerMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
        method: 'POST',
        headers: {
          Origin: 'https://ctv.timestravel.vn',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...extraHeaders
        },
        body: JSON.stringify(payload)
      }),
      env,
      fetcher: platform.fetcher,
      nowMs,
      _txRetryDelayMs: 1
    });
  }

  return { edgeAuth, ledgerMod, platform, env, tokens, callLedger };
}

test('TC01 (T26-M05): Boundary 2026-12-31T16:59:59Z vs 2026-12-31T17:00:00Z across 0/99/100/199/200/999/1000 pts, stale legacy 100/500 Firestore config & recognizedMinTierKey preservation', async () => {
  const { ledgerMod, platform, tokens, callLedger } = await setupHarness();
  const PRE_2027 = Date.UTC(2026, 11, 31, 16, 59, 59);  // 2026-12-31T23:59:59+07:00
  const POST_2027 = Date.UTC(2026, 11, 31, 17, 0, 0);   // 2027-01-01T00:00:00+07:00

  // Seed STALE legacy Firestore config (100/500, NO tierPolicyVersion >= 2)
  const staleLegacyCfg = {
    pointsPerRoomNight: 1,
    webPointsPerRoomNight: 5,
    webPointsEffectiveFrom: '2027-01-01',
    tiers: [
      { key: 'SILVER', label: 'Hạng Bạc', minPoints: 0, configured: true },
      { key: 'GOLD', label: 'Hạng Vàng', minPoints: 100, configured: true },
      { key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 500, configured: true }
    ]
  };
  platform.setDoc('portal_loyalty_config/default', staleLegacyCfg);
  platform.setDoc('ops_system_config/loyalty_config', staleLegacyCfg);

  // 1. Unit matrix across ALL 7 milestones at PRE_2027 & POST_2027 with stale legacy config
  const preMatrix = [
    { pts: 0, key: 'SILVER', nextKey: 'GOLD', nextMin: 100, toNext: 100 },
    { pts: 99, key: 'SILVER', nextKey: 'GOLD', nextMin: 100, toNext: 1 },
    { pts: 100, key: 'GOLD', nextKey: 'DIAMOND', nextMin: 500, toNext: 400 },
    { pts: 199, key: 'GOLD', nextKey: 'DIAMOND', nextMin: 500, toNext: 301 },
    { pts: 200, key: 'GOLD', nextKey: 'DIAMOND', nextMin: 500, toNext: 300 },
    { pts: 999, key: 'DIAMOND', nextKey: null, nextMin: null, toNext: 0 },
    { pts: 1000, key: 'DIAMOND', nextKey: null, nextMin: null, toNext: 0 }
  ];
  for (const row of preMatrix) {
    const r = ledgerMod.resolveCtvTier(row.pts, staleLegacyCfg, { nowMs: PRE_2027 });
    assert.equal(r.key, row.key, `PRE_2027 ${row.pts} pts -> expected ${row.key}`);
    assert.equal(r.nextTier ? r.nextTier.key : null, row.nextKey, `PRE_2027 ${row.pts} pts nextTier`);
    assert.equal(r.nextTier ? r.nextTier.minPoints : null, row.nextMin, `PRE_2027 ${row.pts} pts nextTier.minPoints`);
    assert.equal(r.pointsToNextTier, row.toNext, `PRE_2027 ${row.pts} pts pointsToNextTier`);
    assert.equal(r.activeSchedule, 'LEGACY_2026');
    assert.equal(r.effectiveFrom, '2027-01-01');
    assert.ok(r.transitionBannerVi.includes('01/01/2027'), 'PRE_2027 must expose transitionBannerVi');
    assert.ok(r.upcomingSchedule && r.upcomingSchedule.effectiveFrom === '2027-01-01');
  }

  const postMatrix = [
    { pts: 0, key: 'SILVER', nextKey: 'GOLD', nextMin: 200, toNext: 200 },
    { pts: 99, key: 'SILVER', nextKey: 'GOLD', nextMin: 200, toNext: 101 },
    { pts: 100, key: 'SILVER', nextKey: 'GOLD', nextMin: 200, toNext: 100 },
    { pts: 199, key: 'SILVER', nextKey: 'GOLD', nextMin: 200, toNext: 1 },
    { pts: 200, key: 'GOLD', nextKey: 'DIAMOND', nextMin: 1000, toNext: 800 },
    { pts: 999, key: 'GOLD', nextKey: 'DIAMOND', nextMin: 1000, toNext: 1 },
    { pts: 1000, key: 'DIAMOND', nextKey: null, nextMin: null, toNext: 0 }
  ];
  for (const row of postMatrix) {
    const r = ledgerMod.resolveCtvTier(row.pts, staleLegacyCfg, { nowMs: POST_2027 });
    assert.equal(r.key, row.key, `POST_2027 ${row.pts} pts -> expected ${row.key}`);
    assert.equal(r.nextTier ? r.nextTier.key : null, row.nextKey, `POST_2027 ${row.pts} pts nextTier`);
    assert.equal(r.nextTier ? r.nextTier.minPoints : null, row.nextMin, `POST_2027 ${row.pts} pts nextTier.minPoints`);
    assert.equal(r.pointsToNextTier, row.toNext, `POST_2027 ${row.pts} pts pointsToNextTier`);
    assert.equal(r.activeSchedule, 'POLICY_2027');
    assert.equal(r.effectiveFrom, '2027-01-01');
    assert.equal(r.transitionBannerVi, '');
    assert.equal(r.upcomingSchedule, null);
  }

  // 2. End-to-end API ctv_header_summary & ctv_detail at PRE_2027 vs POST_2027 with stale Firestore config
  platform.setDoc('portal_ctv_accounts/ctv_t26_1', {
    uid: 'ctv_t26_1', email: 'ctv1@example.com', fullName: 'CTV Mốc 199', ctvShortCode: 'C0199', approvalStatus: 'APPROVED', otpVerified: true
  });
  platform.setDoc('portal_ctv_rewards/ctv_t26_1', {
    uid: 'ctv_t26_1', usablePoints: 199, tierPoints: 199, pointDebt: 0, tierKey: 'GOLD', tierLabel: 'Hạng Vàng', recognizedMinTierKey: 'GOLD'
  });

  // CTV with 99 pts (no floor) to check progress consistency before/after midnight
  platform.setDoc('portal_ctv_accounts/ctv_t26_2', {
    uid: 'ctv_t26_2', email: 'ctv2@example.com', fullName: 'CTV Mốc 99', ctvShortCode: 'C0099', approvalStatus: 'APPROVED', otpVerified: true
  });
  platform.setDoc('portal_ctv_rewards/ctv_t26_2', {
    uid: 'ctv_t26_2', usablePoints: 99, tierPoints: 99, pointDebt: 0, tierKey: 'SILVER', tierLabel: 'Hạng Bạc'
  });

  const preHdr99 = await (await callLedger(tokens.ctv2, { action: 'ctv_header_summary' }, PRE_2027)).json();
  assert.equal(preHdr99.summary.tierKey, 'SILVER');
  assert.equal(preHdr99.summary.nextTier.key, 'GOLD');
  assert.equal(preHdr99.summary.nextTier.minPoints, 100);
  assert.equal(preHdr99.summary.pointsToNextTier, 1);
  assert.equal(preHdr99.summary.tiers.find((t) => t.key === 'GOLD').minPoints, 100);
  assert.equal(preHdr99.summary.tiers.find((t) => t.key === 'DIAMOND').minPoints, 500);
  assert.equal(preHdr99.summary.activeTiers.find((t) => t.key === 'GOLD').minPoints, 100);
  assert.equal(preHdr99.summary.upcomingSchedule.tiers.find((t) => t.key === 'GOLD').minPoints, 200);
  assert.equal(preHdr99.summary.upcomingSchedule.tiers.find((t) => t.key === 'DIAMOND').minPoints, 1000);
  assert.ok(preHdr99.summary.transitionBannerVi.includes('01/01/2027'));
  assert.equal(preHdr99.summary.effectiveFrom, '2027-01-01');
  assert.equal(preHdr99.config.tierSchedule.activeSchedule, 'LEGACY_2026');
  assert.equal(preHdr99.summary.tiers.find((t) => t.key === 'PLATINUM').minPoints, undefined);

  const postHdr99 = await (await callLedger(tokens.ctv2, { action: 'ctv_header_summary' }, POST_2027)).json();
  assert.equal(postHdr99.summary.tierKey, 'SILVER');
  assert.equal(postHdr99.summary.nextTier.key, 'GOLD');
  assert.equal(postHdr99.summary.nextTier.minPoints, 200);
  assert.equal(postHdr99.summary.pointsToNextTier, 101);
  assert.equal(postHdr99.summary.tiers.find((t) => t.key === 'GOLD').minPoints, 200);
  assert.equal(postHdr99.summary.tiers.find((t) => t.key === 'DIAMOND').minPoints, 1000);
  assert.equal(postHdr99.summary.activeTiers.find((t) => t.key === 'GOLD').minPoints, 200);
  assert.equal(postHdr99.summary.upcomingSchedule, null);
  assert.equal(postHdr99.summary.transitionBannerVi, '');
  assert.equal(postHdr99.config.tierSchedule.activeSchedule, 'POLICY_2027');

  // 3. recognizedMinTierKey preservation: 199 pts CTV who was GOLD in 2026 MUST NOT downgrade on 2027-01-01, and points MUST NOT mutate!
  const postDetail199 = await (await callLedger(tokens.ctv1, { action: 'ctv_detail' }, POST_2027)).json();
  assert.equal(postDetail199.summary.tierKey, 'GOLD');
  assert.equal(postDetail199.summary.protectedByRecognizedFloor, true);
  assert.equal(postDetail199.summary.recognizedMinTierKey, 'GOLD');
  assert.equal(postDetail199.summary.tierPoints, 199, 'Server must NEVER mutate CTV tierPoints');
  assert.equal(postDetail199.summary.usablePoints, 199, 'Server must NEVER mutate CTV usablePoints');
  assert.equal(postDetail199.summary.nextTier.key, 'DIAMOND');
  assert.equal(postDetail199.summary.nextTier.minPoints, 1000);
  assert.equal(postDetail199.summary.pointsToNextTier, 801);

  // 4. threshold_impact_report still computes old (100/500) vs new (200/1000) cleanly with stale config
  const impactRes = await callLedger(tokens.founder, { action: 'threshold_impact_report' }, POST_2027);
  assert.equal(impactRes.status, 200);
  const impactJson = await impactRes.json();
  assert.equal(impactJson.zeroRetroactiveDowngrade, true);
  assert.equal(impactJson.affectedCount, 1);
  assert.equal(impactJson.affected[0].ctvUid, 'ctv_t26_1');
  assert.equal(impactJson.affected[0].preservedTierKey, 'GOLD');
  assert.equal(impactJson.oldTiers.find((t) => t.key === 'GOLD').minPoints, 100);
  assert.equal(impactJson.newTiers.find((t) => t.key === 'GOLD').minPoints, 200);
});

test('TC02 (T26-M02): Confirmed order cancel -> PENDING_REFUND_REVIEW (idempotent, 0 cash), unconfirmed cancel -> auto-release, review_voucher_refund (Founder/NV005 only, reason >= 5, audit log)', async () => {
  const { platform, tokens, callLedger } = await setupHarness();
  const t0 = Date.UTC(2027, 2, 10, 4, 0, 0);

  platform.setDoc('portal_ctv_accounts/ctv_t26_1', {
    uid: 'ctv_t26_1', email: 'ctv1@example.com', fullName: 'CTV Mot', ctvShortCode: 'C0001',
    birthDate: '1992-03-10', approvalStatus: 'APPROVED', otpVerified: true
  });
  platform.setDoc('portal_ctv_rewards/ctv_t26_1', {
    uid: 'ctv_t26_1', usablePoints: 500, tierPoints: 500, pointDebt: 0, tierKey: 'GOLD'
  });

  await callLedger(tokens.founder, {
    action: 'save_voucher_campaign', sourceType: 'POINT_REDEEM', enabled: true, budgetVnd: 10000000
  }, t0);

  const v1 = (await (await callLedger(tokens.ctv1, { action: 'redeem_points_to_voucher', points: 100 }, t0)).json()).voucherCode;
  const v2 = (await (await callLedger(tokens.ctv1, { action: 'redeem_points_to_voucher', points: 100 }, t0 + 1000)).json()).voucherCode;
  const v3 = (await (await callLedger(tokens.ctv1, { action: 'redeem_points_to_voucher', points: 50 }, t0 + 2000)).json()).voucherCode;

  // Hold & consume v1 and v2 on confirmed orders; hold v3 on unconfirmed web request
  await callLedger(tokens.ctv1, { action: 'hold_voucher', voucherCode: v1, requestId: 'REQ_CONF_1', sourceChannel: 'web' }, t0 + 5000);
  await callLedger(tokens.ctv1, { action: 'consume_voucher', voucherCode: v1, orderCode: 'TIMESBK_CONF_1', requestId: 'REQ_CONF_1' }, t0 + 6000);

  await callLedger(tokens.ctv1, { action: 'hold_voucher', voucherCode: v2, requestId: 'REQ_CONF_2', sourceChannel: 'web' }, t0 + 7000);
  await callLedger(tokens.ctv1, { action: 'consume_voucher', voucherCode: v2, orderCode: 'TIMESBK_CONF_2', requestId: 'REQ_CONF_2' }, t0 + 8000);

  await callLedger(tokens.ctv1, { action: 'hold_voucher', voucherCode: v3, requestId: 'REQ_DRAFT_3', sourceChannel: 'web' }, t0 + 9000);

  const pointsBeforeCancel = platform.getDoc('portal_ctv_rewards/ctv_t26_1').usablePoints;

  // 1. Confirmed order full cancel (orderConfirmed omitted -> defaults to true) -> PENDING_REFUND_REVIEW, NOT AVAILABLE!
  const cancelConf1 = await callLedger(tokens.nv005, {
    action: 'return_voucher_on_cancel',
    voucherCode: v1,
    orderCode: 'TIMESBK_CONF_1',
    isFullCancel: true,
    reason: 'Khách hủy đơn đã xác nhận do đổi lịch bay'
  }, t0 + 10000);
  assert.equal(cancelConf1.status, 200);
  const c1Json = await cancelConf1.json();
  assert.equal(c1Json.nextStatus, 'PENDING_REFUND_REVIEW');
  assert.equal(c1Json.requiresManualReview, true);
  assert.equal(c1Json.refundCashVnd, 0);
  assert.equal(c1Json.refundPoints, 0);
  assert.ok(c1Json.auditId);
  assert.equal(platform.getDoc(`ctv_vouchers/${v1}`).status, 'PENDING_REFUND_REVIEW');
  assert.equal(platform.getDoc(`ops_audit_logs/${c1Json.auditId}`).action, 'VOUCHER_PENDING_REFUND_REVIEW');
  assert.equal(platform.getDoc(`ops_audit_logs/${c1Json.auditId}`).refundCashVnd, 0);
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_t26_1').usablePoints, pointsBeforeCancel);

  // Idempotent repeat cancel on same confirmed order -> 200 idempotent: true, stays PENDING_REFUND_REVIEW
  const cancelConf1Again = await callLedger(tokens.nv005, {
    action: 'return_voucher_on_cancel',
    voucherCode: v1,
    orderCode: 'TIMESBK_CONF_1',
    isFullCancel: true
  }, t0 + 11000);
  assert.equal(cancelConf1Again.status, 200);
  const c1AgainJson = await cancelConf1Again.json();
  assert.equal(c1AgainJson.idempotent, true);
  assert.equal(c1AgainJson.alreadyPendingReview, true);
  assert.equal(c1AgainJson.nextStatus, 'PENDING_REFUND_REVIEW');
  assert.equal(c1AgainJson.refundCashVnd, 0);

  // Move v2 to PENDING_REFUND_REVIEW too
  const cancelConf2 = await callLedger(tokens.founder, {
    action: 'return_voucher_on_cancel',
    voucherCode: v2,
    orderCode: 'TIMESBK_CONF_2',
    orderConfirmed: true,
    isFullCancel: true,
    reason: 'Hủy đơn đã chốt khách không đi'
  }, t0 + 12000);
  assert.equal(cancelConf2.status, 200);
  assert.equal((await cancelConf2.json()).nextStatus, 'PENDING_REFUND_REVIEW');

  // 2. Unconfirmed request cancel (orderConfirmed: false) -> auto-releases to AVAILABLE & clears req_vc lock
  const cancelDraft3 = await callLedger(tokens.nv005, {
    action: 'return_voucher_on_cancel',
    voucherCode: v3,
    orderConfirmed: false,
    isFullCancel: true
  }, t0 + 13000);
  assert.equal(cancelDraft3.status, 200);
  const d3Json = await cancelDraft3.json();
  assert.equal(d3Json.nextStatus, 'AVAILABLE');
  assert.equal(d3Json.refundCashVnd, 0);
  assert.equal(d3Json.refundPoints, 0);
  assert.equal(platform.getDoc(`ctv_vouchers/${v3}`).status, 'AVAILABLE');
  assert.equal(platform.getDoc('ops_lookup_index/req_vc__live__REQ_DRAFT_3').status, 'RELEASED_ORDER_CANCELLED');

  // list_ctv_vouchers counts include pendingRefundReview = 2
  const listPending = await (await callLedger(tokens.ctv1, { action: 'list_ctv_vouchers' }, t0 + 14000)).json();
  assert.equal(listPending.counts.pendingRefundReview, 2);
  assert.equal(listPending.counts.available, 1);

  // 3. review_voucher_refund RBAC 403 Matrix: ONLY Founder & NV005 Lan Anh allowed!
  for (const deniedTok of [tokens.sales, tokens.manager, tokens.nv006, tokens.nv007, tokens.nv020, tokens.ctv1]) {
    const denyRes = await callLedger(deniedTok, {
      action: 'review_voucher_refund',
      voucherCode: v1,
      decision: 'APPROVE_RETURN_VOUCHER',
      reason: 'Thử duyệt vượt quyền trái phép'
    }, t0 + 15000);
    assert.equal(denyRes.status, 403, 'Unauthorized actor MUST get 403 on review_voucher_refund');
    assert.equal((await denyRes.json()).error, 'REVIEW_VOUCHER_REFUND_FORBIDDEN');
  }

  // Pilot Persona read-only header MUST also be blocked 403
  const personaRes = await callLedger(tokens.founder, {
    action: 'review_voucher_refund',
    voucherCode: v1,
    decision: 'APPROVE_RETURN_VOUCHER',
    reason: 'Xem thử vai trò không được ghi'
  }, t0 + 15000, { 'X-TT-Pilot-Persona': 'sales' });
  assert.equal(personaRes.status, 403);

  // 4. Validation: reason < 5 chars -> 400 REASON_REQUIRED; invalid decision -> 400 INVALID_DECISION
  const shortReason = await callLedger(tokens.nv005, {
    action: 'review_voucher_refund',
    voucherCode: v1,
    decision: 'APPROVE_RETURN_VOUCHER',
    reason: '1234'
  }, t0 + 16000);
  assert.equal(shortReason.status, 400);
  assert.equal((await shortReason.json()).error, 'REASON_REQUIRED');

  const badDecision = await callLedger(tokens.founder, {
    action: 'review_voucher_refund',
    voucherCode: v1,
    decision: 'REFUND_CASH',
    reason: 'Cố hoàn tiền mặt phải bị chặn'
  }, t0 + 16000);
  assert.equal(badDecision.status, 400);
  assert.equal((await badDecision.json()).error, 'INVALID_DECISION');

  // 5. NV005 Lan Anh approves APPROVE_RETURN_VOUCHER on v1 -> AVAILABLE, 0 cash, 0 points, audit log recorded!
  const approveV1 = await callLedger(tokens.nv005, {
    action: 'review_voucher_refund',
    voucherCode: v1,
    decision: 'APPROVE_RETURN_VOUCHER',
    reason: 'Đơn hủy bất khả kháng từ NCC, hoàn lại mã voucher cho CTV',
    idempotencyKey: 'idem_rev_v1'
  }, t0 + 17000);
  assert.equal(approveV1.status, 200);
  const ap1Json = await approveV1.json();
  assert.equal(ap1Json.nextStatus, 'AVAILABLE');
  assert.equal(ap1Json.decision, 'APPROVE_RETURN_VOUCHER');
  assert.equal(ap1Json.refundCashVnd, 0);
  assert.equal(ap1Json.refundPoints, 0);
  assert.equal(ap1Json.reviewedBy, 'ketoan.lananh@timestravel.vn');
  assert.equal(ap1Json.reviewedByStaffId, 'NV005');
  assert.ok(ap1Json.auditId);
  const audit1 = platform.getDoc(`ops_audit_logs/${ap1Json.auditId}`);
  assert.equal(audit1.action, 'VOUCHER_REFUND_REVIEW_APPROVE_RETURN_VOUCHER');
  assert.equal(audit1.actorStaffId, 'NV005');
  assert.equal(audit1.refundCashVnd, 0);
  assert.equal(audit1.refundPoints, 0);
  assert.equal(platform.getDoc(`ctv_vouchers/${v1}`).status, 'AVAILABLE');
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_t26_1').usablePoints, pointsBeforeCancel);

  // Replay with same idempotencyKey -> 200 idempotent; calling without it -> 409 VOUCHER_NOT_PENDING_REFUND_REVIEW
  const replayV1 = await callLedger(tokens.nv005, {
    action: 'review_voucher_refund',
    voucherCode: v1,
    decision: 'APPROVE_RETURN_VOUCHER',
    reason: 'Đơn hủy bất khả kháng từ NCC, hoàn lại mã voucher cho CTV',
    idempotencyKey: 'idem_rev_v1'
  }, t0 + 17500);
  assert.equal(replayV1.status, 200);
  assert.equal((await replayV1.json()).idempotent, true);

  const dupV1 = await callLedger(tokens.founder, {
    action: 'review_voucher_refund',
    voucherCode: v1,
    decision: 'REVOKE_VOUCHER',
    reason: 'Gọi lại sau khi đã xử lý xong'
  }, t0 + 18000);
  assert.equal(dupV1.status, 409);
  assert.equal((await dupV1.json()).error, 'VOUCHER_NOT_PENDING_REFUND_REVIEW');

  // 6. Founder executes REVOKE_VOUCHER on v2 -> REVOKED, 0 cash, 0 points, audit log recorded!
  const revokeV2 = await callLedger(tokens.founder, {
    action: 'review_voucher_refund',
    voucherCode: v2,
    decision: 'REVOKE_VOUCHER',
    reason: 'Khách hủy sát giờ phạt 100%, thu hồi voucher theo quy chế'
  }, t0 + 19000);
  assert.equal(revokeV2.status, 200);
  const rv2Json = await revokeV2.json();
  assert.equal(rv2Json.nextStatus, 'REVOKED');
  assert.equal(rv2Json.decision, 'REVOKE_VOUCHER');
  assert.equal(rv2Json.refundCashVnd, 0);
  assert.equal(rv2Json.refundPoints, 0);
  assert.equal(platform.getDoc(`ctv_vouchers/${v2}`).status, 'REVOKED');
  const audit2 = platform.getDoc(`ops_audit_logs/${rv2Json.auditId}`);
  assert.equal(audit2.action, 'VOUCHER_REFUND_REVIEW_REVOKE_VOUCHER');
  assert.equal(audit2.refundCashVnd, 0);
  assert.equal(platform.getDoc('portal_ctv_rewards/ctv_t26_1').usablePoints, pointsBeforeCancel);

  const listAfter = await (await callLedger(tokens.ctv1, { action: 'list_ctv_vouchers' }, t0 + 20000)).json();
  assert.equal(listAfter.counts.pendingRefundReview, 0);
  assert.equal(listAfter.counts.revoked, 1);
  assert.equal(listAfter.counts.available, 2);
});

test('TC03 (T26-M02 Mục F): 2-device concurrent hold & consume anti-double-spend + Sales spoofing sourceChannel=web blocked 403 + Marketing expense counted once', async () => {
  const { platform, tokens, callLedger } = await setupHarness();
  const t0 = Date.UTC(2027, 4, 15, 5, 0, 0);

  platform.setDoc('portal_ctv_accounts/ctv_t26_1', {
    uid: 'ctv_t26_1', email: 'ctv1@example.com', fullName: 'CTV Mot', ctvShortCode: 'C0001',
    birthDate: '1990-05-15', approvalStatus: 'APPROVED', otpVerified: true
  });
  platform.setDoc('portal_ctv_rewards/ctv_t26_1', {
    uid: 'ctv_t26_1', usablePoints: 300, tierPoints: 300, pointDebt: 0, tierKey: 'GOLD'
  });

  await callLedger(tokens.founder, {
    action: 'save_voucher_campaign', sourceType: 'POINT_REDEEM', enabled: true, budgetVnd: 10000000
  }, t0);
  await callLedger(tokens.founder, {
    action: 'save_voucher_campaign', sourceType: 'WELCOME', enabled: true, maxRedemptions: 50, budgetVnd: 10000000
  }, t0);

  const vc = (await (await callLedger(tokens.ctv1, { action: 'redeem_points_to_voucher', points: 100 }, t0)).json()).voucherCode;

  // 1. Sales spoofing sourceChannel: 'web' on ALL 4 CTV voucher/redeem actions -> HARD BLOCK 403 CTV_WEB_ONLY_VOUCHER!
  const spoofActions = [
    { action: 'hold_voucher', voucherCode: vc, ctvUid: 'ctv_t26_1', requestId: 'REQ_SPOOF', sourceChannel: 'web' },
    { action: 'redeem_points_to_voucher', ctvUid: 'ctv_t26_1', points: 50, sourceChannel: 'web' },
    { action: 'issue_birthday_voucher', ctvUid: 'ctv_t26_1', orderTotalVnd: 2000000, serviceType: 'hotel', sourceChannel: 'web' },
    { action: 'issue_welcome_voucher', ctvUid: 'ctv_t26_1', sourceChannel: 'web' }
  ];
  for (const payload of spoofActions) {
    const res = await callLedger(tokens.sales, payload, t0 + 1000);
    assert.equal(res.status, 403, `Sales spoofing Web on ${payload.action} MUST be blocked 403`);
    assert.equal((await res.json()).error, 'CTV_WEB_ONLY_VOUCHER');
  }

  // 2. 2 devices concurrently calling hold_voucher for the SAME voucher on 2 different requests -> strictly 1 succeeds (200), 1 blocked (409)!
  const [holdDevA, holdDevB] = await Promise.all([
    callLedger(tokens.ctv1, { action: 'hold_voucher', voucherCode: vc, requestId: 'REQ_DEV_A', sourceChannel: 'web' }, t0 + 2000),
    callLedger(tokens.ctv1, { action: 'hold_voucher', voucherCode: vc, requestId: 'REQ_DEV_B', sourceChannel: 'web' }, t0 + 2000)
  ]);
  const holdStatuses = [holdDevA.status, holdDevB.status].sort();
  assert.deepEqual(holdStatuses, [200, 409], '2-device concurrent hold MUST yield strictly 1x 200 + 1x 409');
  const winnerReqId = holdDevA.status === 200 ? 'REQ_DEV_A' : 'REQ_DEV_B';
  assert.equal(platform.getDoc(`ctv_vouchers/${vc}`).holdRequestId, winnerReqId);

  // 3. 2 devices concurrently calling consume_voucher for the SAME voucher on 2 different orders -> strictly 1 succeeds (200), 1 blocked (409)!
  const [consA, consB] = await Promise.all([
    callLedger(tokens.ctv1, { action: 'consume_voucher', voucherCode: vc, orderCode: 'TIMESBK_DEV_A', requestId: winnerReqId }, t0 + 3000),
    callLedger(tokens.ctv1, { action: 'consume_voucher', voucherCode: vc, orderCode: 'TIMESBK_DEV_B', requestId: winnerReqId }, t0 + 3000)
  ]);
  const consStatuses = [consA.status, consB.status].sort();
  assert.deepEqual(consStatuses, [200, 409], '2-device concurrent consume MUST yield strictly 1x 200 + 1x 409');
  const winConsJson = consA.status === 200 ? await consA.json() : await consB.json();
  assert.equal(winConsJson.discountVnd, 100000);
  assert.equal(winConsJson.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(winConsJson.deductedFromCommission, false);
  const usedOrder = platform.getDoc(`ctv_vouchers/${vc}`).usedOrderCode;
  assert.ok(usedOrder === 'TIMESBK_DEV_A' || usedOrder === 'TIMESBK_DEV_B');
});

test('TC04 (T26-M02): salesQrTingeeSummary (100 pts = 100,000 VND, carry-over, isolated from non-QR & CTV wallet, subjectToRetention5Pct: false)', async () => {
  const { platform, tokens, callLedger } = await setupHarness();
  const tJan2027 = Date.UTC(2027, 0, 20, 5, 0, 0);

  // Seed NV001 with 40 QR carry-in from 2026-12 + 25 non-QR points (REFERRAL + FIRST_WEB_ORDER) + 85 QR orders in 2027-01
  platform.setDoc('ops_sales_points_summary/NV001', {
    staffId: 'NV001',
    salesEmail: 'sales01@timestravel.vn',
    salesName: 'Sales 01',
    availablePoints: 150, // 40 carry-in QR + 85 current QR + 25 non-QR
    pendingReversalDebt: 0,
    referralPoints: 5,
    firstWebOrderPoints: 20,
    qrPaidPoints: 125,
    qrPointsCarryIn: 40,
    verifiedCtvCount: 1,
    expenseGroup: 'MARKETING_EXPENSE',
    deductedFromCommission: false
  });
  platform.setDoc('ops_sales_points_ledger/REFERRAL__C0001', {
    entryId: 'REFERRAL__C0001', dedupKey: 'REFERRAL__C0001', type: 'CREDIT', eventType: 'REFERRAL',
    staffId: 'NV001', periodKey: '2027-01', pointsDelta: 5, createdAt: '2027-01-02T01:00:00Z'
  });
  platform.setDoc('ops_sales_points_ledger/FIRST_WEB_ORDER__C0001', {
    entryId: 'FIRST_WEB_ORDER__C0001', dedupKey: 'FIRST_WEB_ORDER__C0001', type: 'CREDIT', eventType: 'FIRST_WEB_ORDER',
    staffId: 'NV001', periodKey: '2027-01', pointsDelta: 20, createdAt: '2027-01-03T01:00:00Z'
  });
  for (let i = 1; i <= 85; i++) {
    const code = `TIMESBKQR${String(i).padStart(4, '0')}`;
    platform.setDoc(`ops_sales_points_ledger/QR_PAID__${code}`, {
      entryId: `QR_PAID__${code}`, dedupKey: `QR_PAID__${code}`, type: 'CREDIT', eventType: 'QR_PAID',
      staffId: 'NV001', rootOrderCode: code, periodKey: '2027-01', pointsDelta: 1, createdAt: '2027-01-10T01:00:00Z'
    });
  }

  // 1. Sales dashboard exposes salesQrTingeeSummary cleanly separated from non-QR & CTV wallet
  const dashRes = await callLedger(tokens.sales, { action: 'sales_points_dashboard', periodKey: '2027-01' }, tJan2027);
  assert.equal(dashRes.status, 200);
  const dashJson = await dashRes.json();
  const qr = dashJson.salesQrTingeeSummary;
  assert.ok(qr, 'sales_points_dashboard must return salesQrTingeeSummary');
  assert.equal(qr.staffId, 'NV001');
  assert.equal(qr.periodKey, '2027-01');
  assert.equal(qr.qrOrdersCount, 85);
  assert.equal(qr.qrPointsEarnedThisPeriod, 85);
  assert.equal(qr.qrPointsCarryIn, 40);
  assert.equal(qr.qrPointsTotalAvailable, 125, 'Must equal 40 + 85 = 125 (excluding 25 non-QR points)');
  assert.equal(qr.qrPointsRedeemed, 100);
  assert.equal(qr.qrPayoutVnd, 100000);
  assert.equal(qr.qrPointsCarryOut, 25);
  assert.equal(qr.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(qr.deductedFromCommission, false);
  assert.equal(qr.subjectToRetention5Pct, false);
  // Zero CTV wallet pollution
  assert.equal(platform.getDoc('portal_ctv_rewards/NV001'), null);

  // 2. Accountant board also exposes per-row salesQrTingeeSummary and aggregate QR totals
  const boardRes = await callLedger(tokens.nv005, { action: 'accountant_sales_points_board', periodKey: '2027-01' }, tJan2027);
  assert.equal(boardRes.status, 200);
  const boardJson = await boardRes.json();
  assert.equal(boardJson.rows[0].salesQrTingeeSummary.qrPayoutVnd, 100000);
  assert.equal(boardJson.rows[0].salesQrTingeeSummary.qrPointsCarryOut, 25);
  assert.equal(boardJson.rows[0].salesQrTingeeSummary.subjectToRetention5Pct, false);
  assert.equal(boardJson.totals.totalQrPointsAvailable, 125);
  assert.equal(boardJson.totals.totalQrPayoutVnd, 100000);
  assert.equal(boardJson.totals.totalQrCarryOutPoints, 25);
});

test('TC05 (Hygiene): Zero Unicode Emoji & Zero External CDN URLs in all owned files', () => {
  const files = [
    path.join(REPO_ROOT, 'functions/api/loyalty-ledger.js'),
    path.join(REPO_ROOT, 'tests/v6107_loyalty_api.test.cjs'),
    path.join(REPO_ROOT, 'tests/v6830_sales_loyalty_vouchers.test.cjs'),
    path.join(REPO_ROOT, 'tests/v6109_t26_m02_m05_loyapi.test.cjs')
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
