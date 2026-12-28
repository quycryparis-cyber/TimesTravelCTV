'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl: __pUrl, resolveWork: __pWork, REPO_ROOT } = require('./_portable.cjs');

function makeTestRsaKeyPair(kid = 'kid-v6108-crm') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

const SHARED_RSA = makeTestRsaKeyPair('kid-v6108-crm');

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

function createMockPlatform({ edgeAuth, pubJwk }) {
  const docs = new Map();
  let txSeq = 1;
  const activeTx = new Map();
  const docPrefix = 'projects/timestravelctv/databases/(default)/documents/';
  const identityToolkitCalls = [];
  let failFirestore500ForLocks = false;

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
      if (k.startsWith(prefix)) out.push({ path: k, id: k.slice(prefix.length), data: structuredClone(rec.data) });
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

  function matchFilter(recData, ff) {
    if (!ff?.field?.fieldPath) return true;
    const fp = ff.field.fieldPath;
    const actual = recData?.[fp];
    const op = String(ff.op || 'EQUAL').toUpperCase();
    if (op === 'IN') {
      const vals = (ff.value?.arrayValue?.values || []).map((v) => String(edgeAuth.parseFirestoreValue(v) ?? ''));
      return vals.includes(String(actual ?? ''));
    }
    const exp = edgeAuth.parseFirestoreValue(ff.value);
    return String(actual ?? '') === String(exp ?? '');
  }

  async function fetcher(urlInput, init = {}) {
    const urlStr = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (urlStr.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v6108', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (urlStr.includes('identitytoolkit.googleapis.com')) {
      const payload = JSON.parse(init.body || '{}');
      identityToolkitCalls.push({ url: urlStr, payload });
      return new Response(JSON.stringify({ localId: payload.localId || 'uid_ok' }), { status: 200 });
    }
    if (failFirestore500ForLocks && urlStr.includes('/ops_account_locks/')) {
      return new Response(JSON.stringify({ error: { code: 503, message: 'SIMULATED_FIRESTORE_OUTAGE' } }), { status: 503 });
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
          if (!matchFilter(rec.data, f.fieldFilter)) {
            ok = false;
            break;
          }
        }
        if (ok) out.push({ document: toPayload(k, rec) });
      }
      return new Response(JSON.stringify(out.length ? out : [{ readTime: '2027-03-15T00:00:00Z' }]), { status: 200 });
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

  return {
    docs,
    setDoc,
    getDoc,
    listDocsByPrefix,
    identityToolkitCalls,
    setFailLocks(flag) { failFirestore500ForLocks = Boolean(flag); },
    fetcher
  };
}

async function setupHarness({ activeDataEnv = 'pilot', crmEnabledLive = false } = {}) {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const custMod = await import(__pUrl('functions', 'api', 'ops-customers.js'));
  const regMod = await import(__pUrl('functions', 'api', 'ctv-register.js'));
  const ordersMod = await import(__pUrl('functions', 'api', 'ops-orders.js'));
  const refreshMod = await import(__pUrl('functions', 'api', 'ctv-refresh.js'));
  const otpMod = await import(__pUrl('functions', 'api', 'ctv-otp.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const platform = createMockPlatform({ edgeAuth, pubJwk });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6108-crm-session-secret',
    OTP_HMAC_SECRET: 'v6108-crm-otp-secret',
    CTV_CODES_JSON: JSON.stringify({ epoch: 2, quickCodeEpoch: 2, codes: { TT2026: { group: 'general', status: 'active' } } }),
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  platform.setDoc('ops_system_config/default', { activeDataEnv, crmEnabledLive });

  // Staff fixtures across all roles
  platform.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Mai Khánh Linh', staffId: 'NV001', staffRole: 'super_admin', branchCode: 'HQ', active: true
  });
  platform.setDoc('portal_admins/salesa@timestravel.vn', {
    email: 'salesa@timestravel.vn', name: 'Sales A', staffId: 'NV011', staffRole: 'sales', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', active: true, staffCode: 'SALESAA'
  });
  platform.setDoc('portal_admins/salesb@timestravel.vn', {
    email: 'salesb@timestravel.vn', name: 'Sales B', staffId: 'NV012', staffRole: 'sales', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', active: true, staffCode: 'SALESBB'
  });
  platform.setDoc('portal_admins/managerdn@timestravel.vn', {
    email: 'managerdn@timestravel.vn', name: 'Quản lý ĐN', staffId: 'NV010', staffRole: 'manager', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', active: true
  });
  platform.setDoc('portal_admins/ketoan.lananh@timestravel.vn', {
    email: 'ketoan.lananh@timestravel.vn', name: 'Lan Anh', staffId: 'NV005', staffRole: 'ops_accountant', accountingSubrole: 'accountant_general', active: true
  });
  platform.setDoc('portal_admins/ketoan.thue@timestravel.vn', {
    email: 'ketoan.thue@timestravel.vn', name: 'Kế toán Thuế', staffId: 'NV006', staffRole: 'accountant_tax', active: true
  });
  platform.setDoc('portal_admins/ketoan.tt@timestravel.vn', {
    email: 'ketoan.tt@timestravel.vn', name: 'Kế toán TT', staffId: 'NV007', staffRole: 'accountant_payment', active: true
  });
  platform.setDoc('portal_admins/product@timestravel.vn', {
    email: 'product@timestravel.vn', name: 'Sản phẩm', staffId: 'NV020', staffRole: 'product', active: true
  });
  platform.setDoc('portal_admins/it@timestravel.vn', {
    email: 'it@timestravel.vn', name: 'IT', staffId: 'NV021', staffRole: 'it', active: true
  });
  platform.setDoc('portal_admins/inactive@timestravel.vn', {
    email: 'inactive@timestravel.vn', name: 'Sales Nghỉ Việc 1', staffId: 'NV098', staffRole: 'sales', active: false, status: 'departed'
  });
  platform.setDoc('portal_admins/departed@timestravel.vn', {
    email: 'departed@timestravel.vn', name: 'Sales Nghỉ Việc 2', staffId: 'NV099', staffRole: 'sales', active: true, departed: true, status: 'nghỉ việc'
  });

  const tokens = {
    founder: await mintJwt(edgeAuth, pem, kid, { uid: 'u_founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true }),
    salesA: await mintJwt(edgeAuth, pem, kid, { uid: 'u_salesa', email: 'salesa@timestravel.vn', role: 'sales' }),
    salesB: await mintJwt(edgeAuth, pem, kid, { uid: 'u_salesb', email: 'salesb@timestravel.vn', role: 'sales' }),
    managerDn: await mintJwt(edgeAuth, pem, kid, { uid: 'u_mgrdn', email: 'managerdn@timestravel.vn', role: 'manager' }),
    nv005: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv005', email: 'ketoan.lananh@timestravel.vn', role: 'accountant' }),
    nv006: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv006', email: 'ketoan.thue@timestravel.vn', role: 'accountant' }),
    nv007: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv007', email: 'ketoan.tt@timestravel.vn', role: 'accountant' }),
    product: await mintJwt(edgeAuth, pem, kid, { uid: 'u_prod', email: 'product@timestravel.vn', role: 'product' }),
    it: await mintJwt(edgeAuth, pem, kid, { uid: 'u_it', email: 'it@timestravel.vn', role: 'it' }),
    ctv: await mintJwt(edgeAuth, pem, kid, { uid: 'ctv_ext_1', email: 'ctv.ext@gmail.com', role: 'ctv' }),
    inactiveStaff: await mintJwt(edgeAuth, pem, kid, { uid: 'u_inact', email: 'inactive@timestravel.vn', role: 'sales' }),
    departedStaff: await mintJwt(edgeAuth, pem, kid, { uid: 'u_dep', email: 'departed@timestravel.vn', role: 'sales' })
  };

  const callCust = (token, payload, nowMs = Date.UTC(2027, 2, 15, 5, 0, 0)) => custMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-customers', {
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

  const callOrders = (token, payload, nowMs = Date.UTC(2027, 2, 15, 5, 0, 0)) => ordersMod.onRequestPost({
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

  return { edgeAuth, custMod, regMod, ordersMod, refreshMod, otpMod, platform, env, tokens, pem, kid, callCust, callOrders };
}

test('TC01: crmEnabledLive === false default blocks ALL CRM actions on Live (including Founder & Sales) + Cache-Control: no-store, private, max-age=0 on 100% responses', async () => {
  const { platform, tokens, callCust } = await setupHarness({ activeDataEnv: 'live', crmEnabledLive: false });

  const actions = [
    { action: 'crm_list' },
    { action: 'search', q: 'test' },
    { action: 'create_crm_customer', customerType: 'CTV', aliasName: 'CTV Live', phone: '0911000111' },
    { action: 'crm_detail', customerId: 'CUS_X' },
    { action: 'crm_founder_monthly_report', periodType: 'month', periodValue: '2027-03' },
    { action: 'crm_lock_ctv_account', ctvUid: 'ctv_1' }
  ];

  // Even Founder & Sales MUST receive 403 CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF on Live when crmEnabledLive !== true
  for (const tok of [tokens.founder, tokens.salesA]) {
    for (const payload of actions) {
      const res = await callCust(tok, payload);
      assert.equal(res.status, 403, `Expected 403 on Live for ${payload.action}`);
      assert.equal(res.headers.get('Cache-Control'), 'no-store, private, max-age=0');
      const body = await res.json();
      assert.equal(body.error, 'CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF');
    }
  }

  // Client cannot bypass Live gate by sending dataEnv: 'pilot' while activeDataEnv === 'live'
  const spoofPilot = await callCust(tokens.founder, { action: 'crm_list', dataEnv: 'pilot' });
  assert.equal(spoofPilot.status, 403);
  assert.equal((await spoofPilot.json()).error, 'CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF');

  // Switch to pilot -> works fully + maintains Cache-Control header
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', crmEnabledLive: false });
  const pilotList = await callCust(tokens.salesA, { action: 'crm_list' });
  assert.equal(pilotList.status, 200);
  assert.equal(pilotList.headers.get('Cache-Control'), 'no-store, private, max-age=0');
  const pilotBody = await pilotList.json();
  assert.equal(pilotBody.ok, true);
  assert.equal(pilotBody.scope, 'self');
});

test('TC02: 5-Role Cross-Security Matrix (Founder, Sales A, Sales B / Branch Manager 0 branch-wide sharing, NV005/NV006/NV007, Product/IT/CTV, Departed/Inactive Staff)', async () => {
  const { tokens, callCust } = await setupHarness({ activeDataEnv: 'pilot' });

  // Sales A creates a private customer
  const createA = await callCust(tokens.salesA, {
    action: 'create_crm_customer',
    customerType: 'RETAIL',
    aliasName: 'Khách Riêng Sales A',
    phone: '0901112233',
    sourceChannel: 'zalo'
  });
  assert.equal(createA.status, 200);
  assert.equal(createA.headers.get('Cache-Control'), 'no-store, private, max-age=0');
  const custAId = (await createA.json()).customer.customerId;

  // Sales B creates their own customer
  const createB = await callCust(tokens.salesB, {
    action: 'create_crm_customer',
    customerType: 'AGENCY',
    aliasName: 'Đại Lý Riêng Sales B',
    phone: '0904445566',
    sourceChannel: 'referral'
  });
  assert.equal(createB.status, 200);
  const custBId = (await createB.json()).customer.customerId;

  // 1. Founder sees ALL customers
  const founderList = await (await callCust(tokens.founder, { action: 'crm_list' })).json();
  assert.equal(founderList.scope, 'all');
  assert.equal(founderList.total, 2);

  // 2. Sales A sees ONLY Sales A's customer; Sales B sees ONLY Sales B's customer
  const listA = await (await callCust(tokens.salesA, { action: 'crm_list' })).json();
  assert.deepEqual(listA.customers.map((c) => c.customerId), [custAId]);

  const listB = await (await callCust(tokens.salesB, { action: 'crm_list' })).json();
  assert.deepEqual(listB.customers.map((c) => c.customerId), [custBId]);

  // 3. Branch Manager (SAME branch VPĐN as Sales A & B!) has scope='self' ONLY -> sees 0 customers of Sales A & B!
  const listMgr = await (await callCust(tokens.managerDn, { action: 'crm_list' })).json();
  assert.equal(listMgr.scope, 'self');
  assert.equal(listMgr.total, 0, 'Branch manager MUST NOT see customers of other sales in the same branch');

  // 4. Cross-Sales detail / care_log / alias / add_phone -> 403 CRM_CUSTOMER_FORBIDDEN, 0 bytes leaked!
  for (const attackerTok of [tokens.salesB, tokens.managerDn]) {
    const det = await callCust(attackerTok, { action: 'crm_detail', customerId: custAId });
    assert.equal(det.status, 403);
    const detTxt = await det.text();
    assert.equal(detTxt.includes('Khách Riêng Sales A'), false);
    assert.equal(detTxt.includes('0901112233'), false);

    const care = await callCust(attackerTok, { action: 'crm_add_care_log', customerId: custAId, careType: 'call', note: 'Thử chèn' });
    assert.equal(care.status, 403);

    const alias = await callCust(attackerTok, { action: 'crm_update_alias', customerId: custAId, aliasName: 'Hack' });
    assert.equal(alias.status, 403);
  }

  // 5. Sales & Manager blocked 403 on Founder-only actions
  for (const nonFounderTok of [tokens.salesA, tokens.managerDn]) {
    const rep = await callCust(nonFounderTok, { action: 'crm_founder_monthly_report' });
    assert.equal(rep.status, 403);
    assert.equal((await rep.json()).error, 'CRM_FOUNDER_ONLY');

    const lck = await callCust(nonFounderTok, { action: 'crm_lock_ctv_account', ctvUid: 'ctv_x' });
    assert.equal(lck.status, 403);
    assert.equal((await lck.json()).error, 'CRM_FOUNDER_ONLY');
  }

  // 6. 3 Accountant roles (NV005, NV006, NV007), Product, IT, CTV -> 403 CRM_FORBIDDEN
  for (const [label, tok] of [
    ['NV005', tokens.nv005],
    ['NV006', tokens.nv006],
    ['NV007', tokens.nv007],
    ['Product', tokens.product],
    ['IT', tokens.it],
    ['CTV', tokens.ctv]
  ]) {
    const res = await callCust(tok, { action: 'crm_list' });
    assert.equal(res.status, 403, `${label} must get 403 on CRM`);
    assert.equal(res.headers.get('Cache-Control'), 'no-store, private, max-age=0');
    const j = await res.json();
    assert.equal(j.error, 'CRM_FORBIDDEN', `${label} must get CRM_FORBIDDEN`);
  }

  // 7. Departed & Inactive staff -> 403 CRM_STAFF_INACTIVE_FORBIDDEN
  for (const [label, tok] of [['inactive(active:false)', tokens.inactiveStaff], ['departed(departed:true)', tokens.departedStaff]]) {
    const res = await callCust(tok, { action: 'crm_list' });
    assert.equal(res.status, 403, `${label} must get 403`);
    assert.equal(res.headers.get('Cache-Control'), 'no-store, private, max-age=0');
    const j = await res.json();
    assert.equal(j.error, 'CRM_STAFF_INACTIVE_FORBIDDEN', `${label} must get CRM_STAFF_INACTIVE_FORBIDDEN`);
  }
});

test('TC03: All 8 T26-M01 Cases (1 Root ID / Multi-Sales / Multi-Phone / Zero-Leak / ST-01 / Single-Unverified OTP Claim / CSKH / 0-PII Report)', async () => {
  const { edgeAuth, regMod, otpMod, platform, env, tokens, pem, kid, callCust, callOrders } = await setupHarness({ activeDataEnv: 'pilot' });
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0); // 2027-03-15 VN

  // Seed verified root CTV customer owned by Sales A
  const createVerified = await callCust(tokens.founder, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    officialName: 'Nguyễn Minh Chính Thức',
    aliasName: 'Chị Minh VIP (Sales A)',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    phone: '0912345678',
    birthDate: '1992-03-20',
    email: 'minh.ctv@example.com',
    taxCode: '0109998887',
    ctvUid: 'ctv_verified_01',
    verified: true,
    sourceChannel: 'web'
  }, tNow);
  assert.equal(createVerified.status, 200);
  const rootCustId = (await createVerified.json()).customer.customerId;

  // --- CASE 1: Sales A creates duplicate phone in OWN list -> 409 CUSTOMER_ALREADY_IN_YOUR_LIST ---
  const dupOwn = await callCust(tokens.salesA, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    aliasName: 'Trùng Số Của A',
    phone: '+84 912.345.678'
  }, tNow);
  assert.equal(dupOwn.status, 409);
  const dupOwnJson = await dupOwn.json();
  assert.equal(dupOwnJson.error, 'CUSTOMER_ALREADY_IN_YOUR_LIST');
  assert.equal(dupOwnJson.message, 'Khách hàng đã có trong danh sách');
  assert.equal(dupOwnJson.existingCustomerId, rootCustId);

  // --- CASE 2: Sales B enters phone matching Sales A's VERIFIED customer -> SAME root ID, own aliasName, 0 leak of Sales A! ---
  const linkSalesB = await callCust(tokens.salesB, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    aliasName: 'Cô Minh Bên Sales B',
    phone: '0912345678',
    sourceChannel: 'zalo'
  }, tNow);
  assert.equal(linkSalesB.status, 200);
  const linkSalesBText = await linkSalesB.text();
  assert.equal(linkSalesBText.includes('salesa@timestravel.vn'), false, 'ZERO LEAK: must not leak Sales A email');
  assert.equal(linkSalesBText.includes('Chị Minh VIP (Sales A)'), false, 'ZERO LEAK: must not leak Sales A aliasName');
  assert.equal(linkSalesBText.includes('Sales A'), false, 'ZERO LEAK: must not leak Sales A name');
  const linkSalesBJson = JSON.parse(linkSalesBText);
  assert.equal(linkSalesBJson.customer.customerId, rootCustId, 'Must link to SAME 1 root customerId');
  assert.equal(linkSalesBJson.link.aliasName, 'Cô Minh Bên Sales B');
  assert.equal(platform.getDoc(`ops_customers/${rootCustId}`).officialName, 'Nguyễn Minh Chính Thức', 'Must NOT overwrite officialName');

  // Sales B attempting to overwrite officialName of verified CTV -> 403 CANNOT_EDIT_VERIFIED_OFFICIAL_NAME
  const badOfficialEdit = await callCust(tokens.salesB, {
    action: 'crm_update_profile',
    customerId: rootCustId,
    patch: { officialName: 'Tên Tự Sửa' }
  }, tNow);
  assert.equal(badOfficialEdit.status, 403);
  assert.equal((await badOfficialEdit.json()).error, 'CANNOT_EDIT_VERIFIED_OFFICIAL_NAME');

  // --- CASE 3: Sales B enters phone matching Sales A's UNVERIFIED profile -> separate unverified profile, 0 leak, silent CRM_DUPLICATE_SUSPECT ---
  const unvA = await (await callCust(tokens.salesA, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    aliasName: 'CTV Chưa Kích Hoạt A',
    phone: '0988777666',
    sourceChannel: 'zalo'
  }, tNow)).json();
  const unvAId = unvA.customer.customerId;

  const unvBRes = await callCust(tokens.salesB, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    aliasName: 'CTV Chưa Kích Hoạt B',
    phone: '0988777666',
    sourceChannel: 'direct'
  }, tNow);
  assert.equal(unvBRes.status, 200);
  const unvBText = await unvBRes.text();
  assert.equal(unvBText.includes('CRM_DUPLICATE_SUSPECT'), false, 'ZERO LEAK: must not expose duplicate suspect ticket to Sales B');
  assert.equal(unvBText.includes(unvAId), false, 'ZERO LEAK: must not leak Sales A customerId');
  assert.equal(unvBText.includes('salesa@timestravel.vn'), false);
  const unvBJson = JSON.parse(unvBText);
  assert.notEqual(unvBJson.customer.customerId, unvAId, 'Unverified collision MUST NOT blind-merge');

  const dupTickets = platform.listDocsByPrefix('ops_reconcile_review_queue/').filter((d) => d.data.type === 'CRM_DUPLICATE_SUSPECT');
  assert.equal(dupTickets.length, 1);
  assert.equal(dupTickets[0].data.targetRole, 'founder');
  assert.ok(dupTickets[0].data.candidateCustomerIds.includes(unvAId));
  assert.ok(dupTickets[0].data.candidateCustomerIds.includes(unvBJson.customer.customerId));

  // --- CASE 4: Multi-phone (verified: false) + Independent Orders & Debts per Sales on SAME Root ID ---
  const addPhoneRes = await callCust(tokens.salesA, {
    action: 'crm_add_phone',
    customerId: rootCustId,
    phone: '0977123456'
  }, tNow);
  assert.equal(addPhoneRes.status, 200);
  const phonesAfterAdd = (await addPhoneRes.json()).customer.phones;
  const secondaryPhone = phonesAfterAdd.find((p) => p.digits === '0977123456');
  assert.ok(secondaryPhone);
  assert.equal(secondaryPhone.verified, false, 'Added secondary phone must stay verified: false until OTP');

  // Sales A & Sales B create orders via ops-orders.js referencing SAME rootCustId
  const ordARes = await callOrders(tokens.salesA, {
    action: 'create_quick',
    dataEnv: 'pilot',
    customerId: rootCustId,
    guestRepName: 'Khách Đoàn A',
    customerType: 'CTV',
    ctvUid: 'ctv_verified_01',
    totalReceivable: 10000000,
    actualReceived: 6000000,
    bookingDate: '2027-03-10',
    items: [{ serviceType: 'hotel', hotelName: 'Resort A', itemStatus: 'confirmed', checkIn: '2027-03-20', checkOut: '2027-03-22', nights: 2, rooms: 1, sellingAmount: 10000000, netAmount: 8000000 }]
  }, tNow);
  assert.equal(ordARes.status, 201);
  const ordACode = (await ordARes.json()).orderCode;

  const ordBRes = await callOrders(tokens.salesB, {
    action: 'create_quick',
    dataEnv: 'pilot',
    customerId: rootCustId,
    guestRepName: 'Khách Đoàn B',
    customerType: 'CTV',
    ctvUid: 'ctv_verified_01',
    totalReceivable: 5000000,
    actualReceived: 5000000,
    bookingDate: '2027-03-12',
    items: [{ serviceType: 'hotel', hotelName: 'Resort B', itemStatus: 'confirmed', checkIn: '2027-03-25', checkOut: '2027-03-26', nights: 1, rooms: 1, sellingAmount: 5000000, netAmount: 4200000 }]
  }, tNow);
  assert.equal(ordBRes.status, 201);
  const ordBCode = (await ordBRes.json()).orderCode;

  // Verify ops-orders.js synced ops_customer_sales_links additively
  assert.equal(platform.getDoc(`ops_customer_sales_links/pilot__${rootCustId}__salesa_timestravel_vn`).ordersCount, 1);
  assert.equal(platform.getDoc(`ops_customer_sales_links/pilot__${rootCustId}__salesb_timestravel_vn`).ordersCount, 1);

  // --- CASE 7: CSKH Care Logs Isolation + Real-Data Internal Suggestions (0 auto-send) + 4-axis filtering ---
  const careA = await callCust(tokens.salesA, {
    action: 'crm_add_care_log',
    customerId: rootCustId,
    careType: 'birthday',
    note: 'Gọi chúc sinh nhật khách VIP',
    hasReminder: true,
    reminderAt: '2027-03-17T09:00:00Z'
  }, tNow);
  assert.equal(careA.status, 200);

  const detA = await (await callCust(tokens.salesA, { action: 'crm_detail', customerId: rootCustId }, tNow)).json();
  assert.deepEqual(detA.orders.map((o) => o.orderCode), [ordACode], 'Sales A MUST see ONLY Sales A orders');
  assert.equal(detA.debts.length, 1);
  assert.equal(detA.debtSummary.remainingDebtVnd, 4000000);
  assert.equal(detA.careLogs.items.length, 1);
  assert.equal(detA.careLogs.upcomingReminders.length, 1);
  assert.equal(detA.profile.gender, undefined, 'gender MUST be removed from CRM output');
  assert.equal(detA.profile.birthDate, '1992-03-20');
  assert.ok(detA.suggestions.some((s) => s.code === 'UPCOMING_BIRTHDAY' && s.autoSend === false));
  assert.ok(detA.suggestions.some((s) => s.code === 'OPEN_DEBT' && s.autoSend === false));

  const detB = await (await callCust(tokens.salesB, { action: 'crm_detail', customerId: rootCustId }, tNow)).json();
  assert.deepEqual(detB.orders.map((o) => o.orderCode), [ordBCode], 'Sales B MUST NOT see Sales A orders on shared root ID');
  assert.equal(detB.debts.length, 0);
  assert.equal(detB.careLogs.items.length, 0, 'Sales B MUST NOT see Sales A care logs');

  // Verify 4-axis filter in crm_list (activationFilter: not_activated & limit: 10/50/'all')
  const listNotAct = await (await callCust(tokens.salesA, { action: 'crm_list', activationFilter: 'not_activated', limit: 'all' }, tNow)).json();
  assert.deepEqual(listNotAct.customers.map((c) => c.customerId), [unvAId]);

  // --- CASE 5 (ST-01): CTV OTP register hits >= 2 unverified profiles (0988777666) ---
  // Seed an unclaimed_loyalty doc for phone 0988777666
  platform.setDoc('ops_lookup_index/unclaimed_loyalty__pilot__ORD_ST01_1', {
    indexId: 'unclaimed_loyalty__pilot__ORD_ST01_1',
    kind: 'unclaimed_loyalty',
    status: 'PENDING_CTV_ACTIVATION',
    dataEnv: 'pilot',
    canonicalLoyaltyKey: 'ORD_ST01_1',
    orderCode: 'TIMESBKST01',
    ctvPhone: '0988777666',
    verifiedRoomNights: 3,
    usablePoints: 15,
    tierPoints: 15
  });

  const st01Uid = 'uid_ctv_st01';
  const st01Email = 'st01.ctv@gmail.com';
  const st01Jwt = await mintJwt(edgeAuth, pem, kid, { uid: st01Uid, email: st01Email, role: 'ctv' });
  const st01TargetHash = await otpMod.computeOtpTargetHash(st01Email, '0988777666');
  const st01Proof = await edgeAuth.signHmacToken({
    typ: 'otp_proof',
    verified: true,
    phone: '0988777666',
    targetHash: st01TargetHash,
    channel: 'zalo_pilot_sim',
    iat: Math.floor(tNow / 1000) - 5,
    exp: Math.floor(tNow / 1000) + 600
  }, env.OTP_HMAC_SECRET);

  const st01Res = await regMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${st01Jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'CTV ST01 Chính Chủ',
        phone: '0988777666',
        email: st01Email,
        staffCode: 'SALESAA',
        otpProofToken: st01Proof
      })
    }),
    env,
    fetcher: platform.fetcher,
    nowMs: tNow
  });
  assert.equal(st01Res.status, 200);
  const st01Text = await st01Res.text();
  assert.equal(st01Text.includes(unvAId), false, 'ZERO LEAK: CTV registration MUST NOT leak Sales A unverified profile ID');
  const st01Json = JSON.parse(st01Text);
  assert.equal(st01Json.ok, true);
  assert.equal(st01Json.approvalStatus, 'APPROVED');
  assert.equal(st01Json.customerId, `CUS_VERIFIED_${st01Uid}`);

  const verSt01Doc = platform.getDoc(`ops_customers/CUS_VERIFIED_${st01Uid}`);
  assert.ok(verSt01Doc);
  assert.equal(verSt01Doc.verified, true);
  assert.equal(verSt01Doc.ctvUid, st01Uid);
  assert.equal(verSt01Doc.activationStatus, 'ACTIVATED');

  // Unclaimed points MUST be preserved as PENDING_FOUNDER_MERGE_CLAIM (NOT lost and NOT blindly credited!)
  assert.equal(platform.getDoc('ops_lookup_index/unclaimed_loyalty__pilot__ORD_ST01_1').status, 'PENDING_FOUNDER_MERGE_CLAIM');
  const st01Tickets = platform.listDocsByPrefix('ops_reconcile_review_queue/').filter((d) => d.data.type === 'CRM_MULTI_UNVERIFIED_CLAIM_CONFLICT');
  assert.equal(st01Tickets.length, 1);
  assert.equal(st01Tickets[0].data.priority, 'HIGH');
  assert.equal(st01Tickets[0].data.targetRole, 'founder');

  // Founder resolves ST-01 conflict via crm_founder_merge_claim -> merges & releases points cleanly!
  const mergeRes = await callCust(tokens.founder, {
    action: 'crm_founder_merge_claim',
    ticketId: st01Tickets[0].id,
    targetCustomerId: `CUS_VERIFIED_${st01Uid}`,
    sourceCustomerIds: [unvAId, unvBJson.customer.customerId],
    decision: 'MERGE',
    note: 'Đã đối chiếu cùng 1 CTV'
  }, tNow);
  assert.equal(mergeRes.status, 200);
  const mergeJson = await mergeRes.json();
  assert.equal(mergeJson.mergedCount, 2);
  assert.equal(mergeJson.releasedUnclaimedCount, 1);
  assert.equal(platform.getDoc('ops_lookup_index/unclaimed_loyalty__pilot__ORD_ST01_1').status, 'CLAIMED');

  // --- CASE 6: Single-unverified OTP claim releases unclaimed_loyalty EXACTLY ONCE (idempotent!) ---
  const singleUnv = await (await callCust(tokens.salesA, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    aliasName: 'CTV Đơn Lẻ Chờ Kích Hoạt',
    phone: '0966555444'
  }, tNow)).json();
  const singleCustId = singleUnv.customer.customerId;
  platform.setDoc('ops_lookup_index/unclaimed_loyalty__pilot__ORD_SINGLE_1', {
    indexId: 'unclaimed_loyalty__pilot__ORD_SINGLE_1',
    kind: 'unclaimed_loyalty',
    status: 'PENDING_CTV_ACTIVATION',
    dataEnv: 'pilot',
    canonicalLoyaltyKey: 'ORD_SINGLE_1',
    orderCode: 'TIMESBKSINGLE1',
    ctvPhone: '0966555444',
    verifiedRoomNights: 4,
    usablePoints: 20,
    tierPoints: 20
  });

  const singleUid = 'uid_ctv_single';
  const singleEmail = 'single.ctv@gmail.com';
  const singleJwt = await mintJwt(edgeAuth, pem, kid, { uid: singleUid, email: singleEmail, role: 'ctv' });
  const singleHash = await otpMod.computeOtpTargetHash(singleEmail, '0966555444');
  const singleProof = await edgeAuth.signHmacToken({
    typ: 'otp_proof',
    verified: true,
    phone: '0966555444',
    targetHash: singleHash,
    channel: 'zalo_pilot_sim',
    iat: Math.floor(tNow / 1000) - 5,
    exp: Math.floor(tNow / 1000) + 600
  }, env.OTP_HMAC_SECRET);

  const regSingle1 = await regMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${singleJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'CTV Single Xác Thực',
        phone: '0966555444',
        email: singleEmail,
        staffCode: 'SALESAA',
        otpProofToken: singleProof
      })
    }),
    env,
    fetcher: platform.fetcher,
    nowMs: tNow
  });
  assert.equal(regSingle1.status, 200);
  const claimedCust = platform.getDoc(`ops_customers/${singleCustId}`);
  assert.equal(claimedCust.ctvUid, singleUid);
  assert.equal(claimedCust.verified, true);
  assert.equal(claimedCust.activationStatus, 'ACTIVATED');
  assert.equal(platform.getDoc('ops_lookup_index/unclaimed_loyalty__pilot__ORD_SINGLE_1').status, 'CLAIMED');
  assert.equal(platform.getDoc(`portal_ctv_rewards/pilot__${singleUid}`).usablePoints, 20);
  assert.equal(platform.getDoc(`portal_ctv_rewards/${singleUid}`).usablePoints, 0, 'Pilot Firewall: Live portal_ctv_rewards usablePoints MUST stay 0 on Pilot claim');

  // Retry registration a 2nd time -> points MUST remain 20 (strictly idempotent 1x!)
  const regSingle2 = await regMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${singleJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'CTV Single Xác Thực',
        phone: '0966555444',
        email: singleEmail,
        staffCode: 'SALESAA',
        otpProofToken: singleProof
      })
    }),
    env,
    fetcher: platform.fetcher,
    nowMs: tNow + 5000
  });
  assert.equal(regSingle2.status, 200);
  assert.equal(platform.getDoc(`portal_ctv_rewards/pilot__${singleUid}`).usablePoints, 20, 'Retry MUST NOT double-credit unclaimed loyalty');

  // --- CASE 8: Founder crm_founder_monthly_report -> 2 tabs (performance & debts), STRICTLY 0 BYTE PII ---
  const repRes = await callCust(tokens.founder, {
    action: 'crm_founder_monthly_report',
    periodType: 'month',
    periodValue: '2027-03'
  }, tNow);
  assert.equal(repRes.status, 200);
  assert.equal(repRes.headers.get('Cache-Control'), 'no-store, private, max-age=0');
  const repText = await repRes.text();
  const repJson = JSON.parse(repText);
  assert.equal(repJson.piiStripped, true);
  assert.ok(repJson.tabs.performance.summary.totalRevenueVnd >= 15000000);
  assert.ok(repJson.tabs.debts.summary.totalRemainingDebtVnd >= 4000000);
  for (const forbiddenPii of [
    '0912345678',
    '0988777666',
    '0966555444',
    'minh.ctv@example.com',
    'salesa@timestravel.vn',
    '1992-03-20',
    '0109998887',
    'Nguyễn Minh Chính Thức',
    '"phone"',
    '"email"',
    '"birthDate"',
    '"cccd"',
    '"taxCode"'
  ]) {
    assert.equal(repText.includes(forbiddenPii), false, `Founder monthly report MUST contain 0 byte PII (leaked: ${forbiddenPii})`);
  }
});

test('TC04: 4-Layer Hybrid O(1) CTV Lock (Pilot Firewall vs Live Identity Toolkit) + /api/ctv-refresh 403 exact VI msg + Fail-Closed 503 + firestore.rules audit', async () => {
  const { edgeAuth, refreshMod, platform, env, tokens, callCust } = await setupHarness({ activeDataEnv: 'pilot' });
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);
  const ctvUid = 'ctv_lock_target_1';
  const expectedLockMsg = 'Tài khoản thành viên của bạn đang tạm khóa. Vui lòng liên hệ Times Travel để được hỗ trợ.';

  platform.setDoc(`portal_ctv_accounts/${ctvUid}`, {
    uid: ctvUid,
    email: 'lockedctv@gmail.com',
    fullName: 'CTV Bị Khóa',
    approvalStatus: 'APPROVED',
    ctvApproved: true
  });
  platform.setDoc('ops_customers/CUS_LOCK_1', {
    customerId: 'CUS_LOCK_1',
    profileCode: 'C0777',
    customerCode: 'C0777',
    dataEnv: 'pilot',
    customerType: 'CTV',
    ctvUid,
    officialName: 'CTV Bị Khóa',
    verified: true,
    activationStatus: 'ACTIVATED',
    active: true
  });

  // 1. Lock on PILOT -> O(1) doc < 450B, NO registry bloat, 0 Identity Toolkit calls (Pilot Firewall!)
  const lockPilot = await callCust(tokens.founder, {
    action: 'crm_lock_ctv_account',
    ctvUid,
    customerId: 'CUS_LOCK_1',
    reason: 'Vi phạm chính sách'
  }, tNow);
  assert.equal(lockPilot.status, 200);
  const lockPilotJson = await lockPilot.json();
  assert.equal(lockPilotJson.lockDocId, `ctv_pilot__${ctvUid}`);
  assert.ok(lockPilotJson.lockPayloadBytes < 450, `Per-CTV lock doc must be < 450B, got ${lockPilotJson.lockPayloadBytes}`);
  assert.equal(lockPilotJson.identityToolkit.skipped, true);
  assert.match(lockPilotJson.identityToolkit.reason, /PILOT_FIREWALL/);
  assert.equal(platform.identityToolkitCalls.length, 0, 'Pilot lock MUST NOT call Identity Toolkit');
  assert.equal(platform.getDoc('ops_account_locks/pilot_registry'), null, 'Must NOT bloat pilot_registry');
  assert.equal(platform.getDoc(`ops_account_locks/ctv_pilot__${ctvUid}`).locked, true);
  assert.equal(platform.getDoc(`portal_ctv_accounts/${ctvUid}`).approvalStatus, 'APPROVED', 'Pilot Firewall: Pilot lock MUST NOT overwrite global Live portal_ctv_accounts doc');
  assert.equal(platform.getDoc('ops_customers/CUS_LOCK_1').activationStatus, 'LOCKED');

  // 2. Immediately call /api/ctv-refresh -> 403 ACCOUNT_LOGIN_LOCKED with exact VI message + Set-Cookie clear!
  const sessCookieVal = await edgeAuth.signHmacToken({
    uid: ctvUid,
    email: 'lockedctv@gmail.com',
    role: 'ctv',
    group: 'personal',
    kind: 'personal',
    approved: true,
    ctvAccess: true,
    ctvApproved: true,
    approvalStatus: 'APPROVED',
    epoch: 2,
    iat: Math.floor(tNow / 1000) - 60,
    exp: Math.floor(tNow / 1000) + 3600
  }, env.SESSION_HMAC_SECRET);

  const refLocked = await refreshMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-refresh', {
      method: 'POST',
      headers: { Cookie: `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(sessCookieVal)}` }
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(refLocked.status, 403);
  const refLockedJson = await refLocked.json();
  assert.equal(refLockedJson.error, 'ACCOUNT_LOGIN_LOCKED');
  assert.equal(refLockedJson.message, expectedLockMsg);
  assert.ok((refLocked.headers.get('Set-Cookie') || '').includes('Max-Age=0'), 'Must clear session cookie immediately');

  // 3. Simulated Firestore 5xx outage during lock check -> Fail-Closed 503 AUTH_LOCK_CHECK_UNAVAILABLE!
  platform.setFailLocks(true);
  const refOutage = await refreshMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-refresh', {
      method: 'POST',
      headers: { Cookie: `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(sessCookieVal)}` }
    }),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(refOutage.status, 503);
  assert.equal((await refOutage.json()).error, 'AUTH_LOCK_CHECK_UNAVAILABLE');

  // 3b. Fail-Closed 503 on resolveOpsActor & authenticateEdgeReader too!
  const opsFirestore = await import(__pUrl('functions', '_lib', 'opsFirestore.js'));
  const opsOutageRes = await opsFirestore.resolveOpsActor(
    new Request('https://ctv.timestravel.vn/api/ops-customers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.founder}` }
    }),
    env,
    platform.fetcher
  );
  assert.equal(opsOutageRes.ok, false);
  assert.equal(opsOutageRes.status, 503);
  assert.equal(opsOutageRes.error, 'AUTH_LOCK_CHECK_UNAVAILABLE');

  edgeAuth.clearEdgeAuthCachesForTest();
  const readerOutageRes = await edgeAuth.authenticateEdgeReader(
    new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index', {
      method: 'GET',
      headers: { Cookie: `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(sessCookieVal)}` }
    }),
    env,
    platform.fetcher
  );
  assert.equal(readerOutageRes.ok, false);
  assert.equal(readerOutageRes.status, 503);
  assert.equal(readerOutageRes.error, 'AUTH_LOCK_CHECK_UNAVAILABLE');
  platform.setFailLocks(false);

  // 4. Switch to LIVE with crmEnabledLive: true -> Lock MUST call Identity Toolkit disableUser: true!
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live', crmEnabledLive: true });
  platform.setDoc('ops_customers/CUS_LOCK_LIVE', {
    customerId: 'CUS_LOCK_LIVE',
    profileCode: 'C0778',
    customerCode: 'C0778',
    dataEnv: 'live',
    customerType: 'CTV',
    ctvUid,
    officialName: 'CTV Live',
    verified: true,
    activationStatus: 'ACTIVATED',
    active: true
  });
  const lockLive = await callCust(tokens.founder, {
    action: 'crm_lock_ctv_account',
    ctvUid,
    customerId: 'CUS_LOCK_LIVE',
    reason: 'Khóa tài khoản Live'
  }, tNow + 10000);
  assert.equal(lockLive.status, 200);
  assert.equal(platform.getDoc(`ops_account_locks/ctv_live__${ctvUid}`).locked, true);
  assert.equal(platform.getDoc(`portal_ctv_accounts/${ctvUid}`).approvalStatus, 'LOCKED');
  assert.equal(platform.getDoc('ops_account_locks/live_registry'), null, 'Must NOT bloat live_registry');
  assert.equal(platform.identityToolkitCalls.length, 1);
  assert.equal(platform.identityToolkitCalls[0].payload.localId, ctvUid);
  assert.equal(platform.identityToolkitCalls[0].payload.disableUser, true);

  // Unlock on Live -> disableUser: false & restores APPROVED / ACTIVATED
  const unlockLive = await callCust(tokens.founder, {
    action: 'crm_unlock_ctv_account',
    ctvUid,
    customerId: 'CUS_LOCK_LIVE'
  }, tNow + 20000);
  assert.equal(unlockLive.status, 200);
  assert.equal(platform.getDoc(`ops_account_locks/ctv_live__${ctvUid}`).locked, false);
  assert.equal(platform.getDoc(`portal_ctv_accounts/${ctvUid}`).approvalStatus, 'APPROVED');
  assert.equal(platform.getDoc('ops_customers/CUS_LOCK_LIVE').activationStatus, 'ACTIVATED');
  assert.equal(platform.identityToolkitCalls.length, 2);
  assert.equal(platform.identityToolkitCalls[1].payload.disableUser, false);

  // 5. Verify _work/RC6/SOURCE-PRIVATE/firebase/firestore.rules contains required security hardening
  const rulesPath = __pWork('RC6', 'SOURCE-PRIVATE', 'firebase', 'firestore.rules');
  const rulesRaw = fs.readFileSync(rulesPath, 'utf8');
  const activeRules = rulesRaw
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
  assert.match(activeRules, /'LOCKED'/);
  assert.match(activeRules, /function\s+isNotCtvLiveLocked\s*\(\)/);
  assert.match(activeRules, /function\s+isApprovedCtvDoc\s*\(\)/);
  const approvedCtvUsages = activeRules.match(/isApprovedCtvDoc\s*\(\)/g) || [];
  assert.ok(approvedCtvUsages.length >= 6, `Expected isApprovedCtvDoc() on >= 6 CTV collections, got ${approvedCtvUsages.length}`);
  assert.match(activeRules, /match\s+\/portal_ctv_accounts\/\{uid\}[\s\S]*?allow\s+list:\s*if\s+isSuperAdmin\(\);/);
  assert.match(activeRules, /match\s+\/ops_customer_sales_links\/\{docId\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/);
  assert.match(activeRules, /match\s+\/ops_customer_care_logs\/\{docId\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/);
});

test('TC05: Hygiene (0 Unicode Emoji, 0 External CDN links in CRM backend & test files)', () => {
  const files = [
    path.join(REPO_ROOT, 'functions', 'api', 'ops-customers.js'),
    path.join(REPO_ROOT, 'functions', 'api', 'ctv-register.js'),
    path.join(REPO_ROOT, 'functions', 'api', 'ops-orders.js'),
    path.join(REPO_ROOT, 'tests', 'v6108_crm_security.test.cjs')
  ];
  const externalCdnRe = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;
  for (const fp of files) {
    const src = fs.readFileSync(fp, 'utf8');
    assert.equal(/\p{Extended_Pictographic}/u.test(src), false, `Must have 0 Unicode Emoji in ${path.basename(fp)}`);
    assert.equal(externalCdnRe.test(src), false, `Must have 0 external CDN links in ${path.basename(fp)}`);
  }
});
