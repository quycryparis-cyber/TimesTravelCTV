'use strict';

/**
 * v6.10.9 (The 26 Dot 1 — #1 / T26-M01)
 * Pilot 5-Role CRM Security & Zero-Leak Delta Verification Suite:
 *   - Section F (all 8 security scenarios):
 *       F1: Sales A (3 orders) + Sales B (2 orders) -> Founder sees 5 orders on 1 Root ID; A sees 3, B sees 2
 *       F2: Cross-Sales Zero-Leak (A & B cannot see each other's aliasName, email, orders, debts, careLogs)
 *       F3: Unverified phone Zero-Leak (line 315 fix): Sales B receives phone === '' & phones === []
 *           for Sales A's unverified phone (ZERO fallback to doc.phone!); Founder (scope='all') sees full data
 *       F4: normalizeCustomerPhonesList preserves & unions addedBySalesEmails[] (lowercase, deduped)
 *           across crm_add_phone, Founder crm_update_profile, and Founder crm_founder_merge_claim
 *       F5: Changing CTV phone preserves root customerId, profileCode, ctvUid & loyalty wallet balance
 *       F6: Concurrent creates by 2 Sales (and duplicate concurrent create by same Sales) are idempotent
 *           with 0 duplicate root customers and 0 leak
 *       F7: Branch Manager (same branch as Sales A & B) gets scope='self' ONLY (cannot open subordinates' data)
 *       F8: All 3 Accountant subroles (NV005 Lan Anh, NV006 KT Thue, NV007 Phuong Linh) blocked 403 CRM_FORBIDDEN
 *   - Section G: Unregistered CTV profile + pending loyalty points held in PENDING_CTV_ACTIVATION,
 *       then released idempotently 1x on OTP activation into Pilot wallet (Live wallet untouched)
 *   - Live Gate: crmEnabledLive === false default blocks 100% CRM actions on Live (403) + Cache-Control: no-store
 *   - Hygiene: 0 Unicode Emoji, 0 External CDN
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl: __pUrl, REPO_ROOT } = require('./_portable.cjs');

function makeTestRsaKeyPair(kid = 'kid-v6109-crm-pilot5') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

const SHARED_RSA = makeTestRsaKeyPair('kid-v6109-crm-pilot5');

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
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v6109', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (urlStr.includes('identitytoolkit.googleapis.com')) {
      const payload = JSON.parse(init.body || '{}');
      return new Response(JSON.stringify({ localId: payload.localId || 'uid_ok' }), { status: 200 });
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

  return { docs, setDoc, getDoc, listDocsByPrefix, fetcher };
}

async function setupPilot5Harness({ activeDataEnv = 'pilot', crmEnabledLive = false } = {}) {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const custMod = await import(__pUrl('functions', 'api', 'ops-customers.js'));
  const ordersMod = await import(__pUrl('functions', 'api', 'ops-orders.js'));
  const regMod = await import(__pUrl('functions', 'api', 'ctv-register.js'));
  const otpMod = await import(__pUrl('functions', 'api', 'ctv-otp.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const platform = createMockPlatform({ edgeAuth, pubJwk });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6109-crm-pilot5-session-secret',
    OTP_HMAC_SECRET: 'v6109-crm-pilot5-otp-secret',
    CTV_CODES_JSON: JSON.stringify({ epoch: 2, quickCodeEpoch: 2, codes: { TT2026: { group: 'general', status: 'active' } } }),
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  platform.setDoc('ops_system_config/default', { activeDataEnv, crmEnabledLive });

  // 5 Pilot Roles + Extra Sales C for multi-sales tests
  platform.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Mai Khánh Linh', staffId: 'NV001', staffRole: 'super_admin', branchCode: 'HQ', active: true
  });
  platform.setDoc('portal_admins/salesa@timestravel.vn', {
    email: 'salesa@timestravel.vn', name: 'Sales A', staffId: 'NV011', staffRole: 'sales', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', active: true, staffCode: 'SALESAA'
  });
  platform.setDoc('portal_admins/salesb@timestravel.vn', {
    email: 'salesb@timestravel.vn', name: 'Sales B', staffId: 'NV012', staffRole: 'sales', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', active: true, staffCode: 'SALESBB'
  });
  platform.setDoc('portal_admins/salesc@timestravel.vn', {
    email: 'salesc@timestravel.vn', name: 'Sales C', staffId: 'NV014', staffRole: 'sales', branch: 'VP Hà Nội', branchCode: 'VPHN', active: true, staffCode: 'SALESCC'
  });
  platform.setDoc('portal_admins/managerdn@timestravel.vn', {
    email: 'managerdn@timestravel.vn', name: 'Quản lý ĐN', staffId: 'NV013', staffRole: 'manager', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', active: true
  });
  platform.setDoc('portal_admins/ketoan.lananh@timestravel.vn', {
    email: 'ketoan.lananh@timestravel.vn', name: 'Lan Anh', staffId: 'NV005', staffRole: 'ops_accountant', accountingSubrole: 'accountant_general', active: true
  });
  platform.setDoc('portal_admins/ketoan.thue@timestravel.vn', {
    email: 'ketoan.thue@timestravel.vn', name: 'Kế toán Thuế', staffId: 'NV006', staffRole: 'accountant_tax', accountingSubrole: 'accountant_tax', active: true
  });
  platform.setDoc('portal_admins/ketoan.phuonglinh@timestravel.vn', {
    email: 'ketoan.phuonglinh@timestravel.vn', name: 'Phương Linh', staffId: 'NV007', staffRole: 'accountant_payment', accountingSubrole: 'accountant_payment', active: true
  });

  const tokens = {
    founder: await mintJwt(edgeAuth, pem, kid, { uid: 'u_founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true }),
    salesA: await mintJwt(edgeAuth, pem, kid, { uid: 'u_salesa', email: 'salesa@timestravel.vn', role: 'sales' }),
    salesB: await mintJwt(edgeAuth, pem, kid, { uid: 'u_salesb', email: 'salesb@timestravel.vn', role: 'sales' }),
    salesC: await mintJwt(edgeAuth, pem, kid, { uid: 'u_salesc', email: 'salesc@timestravel.vn', role: 'sales' }),
    managerDn: await mintJwt(edgeAuth, pem, kid, { uid: 'u_mgrdn', email: 'managerdn@timestravel.vn', role: 'manager' }),
    nv005: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv005', email: 'ketoan.lananh@timestravel.vn', role: 'accountant' }),
    nv006: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv006', email: 'ketoan.thue@timestravel.vn', role: 'accountant' }),
    nv007: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv007', email: 'ketoan.phuonglinh@timestravel.vn', role: 'accountant' })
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

  return { edgeAuth, custMod, ordersMod, regMod, otpMod, platform, env, tokens, pem, kid, callCust, callOrders };
}

test('T26-M01 [F1+F2] Multi-Sales 1 Root ID: Sales A (3 orders) + Sales B (2 orders) -> Founder sees 5 orders, A & B 0% leak', async () => {
  const { tokens, callCust, callOrders } = await setupPilot5Harness({ activeDataEnv: 'pilot' });
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);

  // Seed verified root CTV under Sales A
  const createRes = await callCust(tokens.founder, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    officialName: 'Trần Thu Hà Chính Chủ',
    aliasName: 'Chị Hà VIP (Sales A)',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    phone: '0918001122',
    ctvUid: 'ctv_pilot5_ha',
    verified: true,
    sourceChannel: 'web'
  }, tNow);
  assert.equal(createRes.status, 200);
  const rootId = (await createRes.json()).customer.customerId;

  // Sales B adds same verified phone -> links to exact SAME root ID with own aliasName, 0 leak of Sales A
  const linkBRes = await callCust(tokens.salesB, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    aliasName: 'Cô Hà Đối Tác (Sales B)',
    phone: '0918001122',
    sourceChannel: 'zalo'
  }, tNow);
  assert.equal(linkBRes.status, 200);
  const linkBText = await linkBRes.text();
  assert.equal(linkBText.includes('salesa@timestravel.vn'), false);
  assert.equal(linkBText.includes('Chị Hà VIP (Sales A)'), false);
  assert.equal(JSON.parse(linkBText).customer.customerId, rootId);

  // Sales A creates 3 orders
  const aCodes = [];
  for (let i = 1; i <= 3; i += 1) {
    const r = await callOrders(tokens.salesA, {
      action: 'create_quick',
      dataEnv: 'pilot',
      customerId: rootId,
      guestRepName: `Đoàn Sales A #${i}`,
      customerType: 'CTV',
      ctvUid: 'ctv_pilot5_ha',
      totalReceivable: 4000000 * i,
      actualReceived: 4000000 * i,
      bookingDate: `2027-03-0${i}`,
      items: [{ serviceType: 'hotel', hotelName: `KS A${i}`, checkIn: '2027-03-20', checkOut: '2027-03-21', nights: 1, rooms: 1, sellingAmount: 4000000 * i, netAmount: 3200000 * i }]
    }, tNow + i * 1000);
    assert.equal(r.status, 201);
    aCodes.push((await r.json()).orderCode);
  }

  // Sales B creates 2 orders
  const bCodes = [];
  for (let j = 1; j <= 2; j += 1) {
    const r = await callOrders(tokens.salesB, {
      action: 'create_quick',
      dataEnv: 'pilot',
      customerId: rootId,
      guestRepName: `Đoàn Sales B #${j}`,
      customerType: 'CTV',
      ctvUid: 'ctv_pilot5_ha',
      totalReceivable: 3000000 * j,
      actualReceived: 2000000 * j,
      bookingDate: `2027-03-1${j}`,
      items: [{ serviceType: 'hotel', hotelName: `KS B${j}`, checkIn: '2027-03-22', checkOut: '2027-03-23', nights: 1, rooms: 1, sellingAmount: 3000000 * j, netAmount: 2500000 * j }]
    }, tNow + 10000 + j * 1000);
    assert.equal(r.status, 201);
    bCodes.push((await r.json()).orderCode);
  }

  // Sales A adds a private care log
  const careARes = await callCust(tokens.salesA, {
    action: 'crm_add_care_log',
    customerId: rootId,
    careType: 'call',
    note: 'Ghi chú nội bộ chỉ Sales A thấy'
  }, tNow);
  assert.equal(careARes.status, 200);

  // Verify A sees 3 orders, B sees 2 orders, Founder sees all 5 orders
  const detAText = await (await callCust(tokens.salesA, { action: 'crm_detail', customerId: rootId }, tNow)).text();
  const detA = JSON.parse(detAText);
  assert.equal(detA.orders.length, 3, 'Sales A must see exactly 3 orders');
  assert.deepEqual(new Set(detA.orders.map((o) => o.orderCode)), new Set(aCodes));
  assert.equal(detA.profile.aliasName, 'Chị Hà VIP (Sales A)');
  assert.equal(detAText.includes('Cô Hà Đối Tác (Sales B)'), false, 'Sales A must NOT see Sales B alias');
  assert.equal(detAText.includes('salesb@timestravel.vn'), false, 'Sales A must NOT see Sales B email');
  for (const bc of bCodes) assert.equal(detAText.includes(bc), false, `Sales A must NOT see Sales B order ${bc}`);

  const detBText = await (await callCust(tokens.salesB, { action: 'crm_detail', customerId: rootId }, tNow)).text();
  const detB = JSON.parse(detBText);
  assert.equal(detB.orders.length, 2, 'Sales B must see exactly 2 orders');
  assert.deepEqual(new Set(detB.orders.map((o) => o.orderCode)), new Set(bCodes));
  assert.equal(detB.profile.aliasName, 'Cô Hà Đối Tác (Sales B)');
  assert.equal(detB.careLogs.items.length, 0, 'Sales B must NOT see Sales A care logs');
  assert.equal(detBText.includes('Ghi chú nội bộ chỉ Sales A thấy'), false);
  assert.equal(detBText.includes('Chị Hà VIP (Sales A)'), false, 'Sales B must NOT see Sales A alias');
  assert.equal(detBText.includes('salesa@timestravel.vn'), false, 'Sales B must NOT see Sales A email');
  for (const ac of aCodes) assert.equal(detBText.includes(ac), false, `Sales B must NOT see Sales A order ${ac}`);

  const detFounder = await (await callCust(tokens.founder, { action: 'crm_detail', customerId: rootId }, tNow)).json();
  assert.equal(detFounder.orders.length, 5, 'Founder must see all 5 orders combined across Sales A + Sales B');
  assert.deepEqual(new Set(detFounder.orders.map((o) => o.orderCode)), new Set([...aCodes, ...bCodes]));
});

test('T26-M01 [F3] Zero-Leak primaryPhone fix (ops-customers.js:315): Sales B receives phone === "" & phones === [] for Sales A unverified phone', async () => {
  const { platform, tokens, callCust } = await setupPilot5Harness({ activeDataEnv: 'pilot' });
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);

  // Seed a shared root customer where the ONLY phone on doc.phone & doc.phones[] is an UNVERIFIED phone added by Sales A
  const sharedId = 'CUS_ZEROLEAK_UNVERIFIED_1';
  platform.setDoc(`ops_customers/${sharedId}`, {
    customerId: sharedId,
    profileCode: 'K0501',
    customerCode: 'K0501',
    dataEnv: 'pilot',
    customerType: 'RETAIL',
    officialName: 'Khách Chung Chưa Xác Thực SĐT',
    defaultGuestRepName: 'Khách Chung Chưa Xác Thực SĐT',
    phone: '0977555444',
    phones: [
      {
        digits: '0977555444',
        raw: '0977555444',
        verified: false,
        addedBySalesEmail: 'salesa@timestravel.vn',
        addedBySalesEmails: ['salesa@timestravel.vn'],
        addedAt: '2027-03-10T00:00:00.000Z'
      }
    ],
    verified: false,
    activationStatus: 'UNREGISTERED',
    active: true,
    createdBy: 'salesa@timestravel.vn',
    createdAt: '2027-03-10T00:00:00.000Z',
    updatedAt: '2027-03-10T00:00:00.000Z'
  });
  platform.setDoc(`ops_customer_sales_links/pilot__${sharedId}__salesa_timestravel_vn`, {
    linkId: `pilot__${sharedId}__salesa_timestravel_vn`,
    dataEnv: 'pilot',
    customerId: sharedId,
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    aliasName: 'Khách K0501 (A)',
    active: true
  });
  platform.setDoc(`ops_customer_sales_links/pilot__${sharedId}__salesb_timestravel_vn`, {
    linkId: `pilot__${sharedId}__salesb_timestravel_vn`,
    dataEnv: 'pilot',
    customerId: sharedId,
    salesEmail: 'salesb@timestravel.vn',
    salesName: 'Sales B',
    aliasName: 'Khách K0501 (B)',
    active: true
  });

  // 1) Sales B on crm_detail, crm_list, and search MUST get phone === '' and phones: [] (0 leak of 0977555444!)
  const detBRes = await callCust(tokens.salesB, { action: 'crm_detail', customerId: sharedId }, tNow);
  assert.equal(detBRes.status, 200);
  const detBText = await detBRes.text();
  assert.equal(detBText.includes('0977555444'), false, 'ZERO LEAK: Sales B crm_detail must NOT contain Sales A unverified phone');
  const detB = JSON.parse(detBText);
  assert.equal(detB.profile.phone, '', 'Sales B primaryPhone MUST be empty string (no fallback to doc.phone)');
  assert.deepEqual(detB.profile.phones, [], 'Sales B phones MUST be empty array');

  const listBRes = await callCust(tokens.salesB, { action: 'crm_list' }, tNow);
  const listBText = await listBRes.text();
  assert.equal(listBText.includes('0977555444'), false, 'ZERO LEAK: Sales B crm_list must NOT contain Sales A unverified phone');
  const listB = JSON.parse(listBText);
  assert.equal(listB.customers.length, 1);
  assert.equal(listB.customers[0].phone, '');
  assert.deepEqual(listB.customers[0].phones, []);

  const searchBRes = await callCust(tokens.salesB, { action: 'search', q: '0977555444' }, tNow);
  const searchB = await searchBRes.json();
  assert.equal(searchB.customers.length, 0, 'Sales B searching Sales A unverified phone must return 0 matches');

  // 2) Sales A DOES see own unverified phone (without leaking addedBySalesEmails metadata)
  const detA = await (await callCust(tokens.salesA, { action: 'crm_detail', customerId: sharedId }, tNow)).json();
  assert.equal(detA.profile.phone, '0977555444');
  assert.equal(detA.profile.phones.length, 1);
  assert.equal(detA.profile.phones[0].digits, '0977555444');

  // 3) Founder (scope === 'all') DOES see doc.phone fallback & full phone entry
  const detF = await (await callCust(tokens.founder, { action: 'crm_detail', customerId: sharedId }, tNow)).json();
  assert.equal(detF.profile.phone, '0977555444');
  assert.equal(detF.profile.phones.length, 1);
  assert.deepEqual(detF.profile.phones[0].addedBySalesEmails, ['salesa@timestravel.vn']);
});

test('T26-M01 [F4] normalizeCustomerPhonesList preserves & unions addedBySalesEmails[] on Founder update and Founder merge', async () => {
  const { platform, tokens, callCust } = await setupPilot5Harness({ activeDataEnv: 'pilot' });
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);

  // Create verified root CTV linked to Sales A, Sales B, and Sales C
  const rootRes = await callCust(tokens.founder, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    officialName: 'Nguyễn Văn Hợp Nhất',
    aliasName: 'Anh Nhất (A)',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    phone: '0911223344',
    ctvUid: 'ctv_union_01',
    verified: true
  }, tNow);
  const rootId = (await rootRes.json()).customer.customerId;

  await callCust(tokens.salesB, { action: 'create_crm_customer', customerType: 'CTV', aliasName: 'Anh Nhất (B)', phone: '0911223344' }, tNow);
  await callCust(tokens.salesC, { action: 'create_crm_customer', customerType: 'CTV', aliasName: 'Anh Nhất (C)', phone: '0911223344' }, tNow);

  // Sales A adds secondary unverified phone 0977888999, then Sales B adds the SAME phone 0977888999
  const addA = await callCust(tokens.salesA, { action: 'crm_add_phone', customerId: rootId, phone: '0977888999' }, tNow);
  assert.equal(addA.status, 200);
  const addB = await callCust(tokens.salesB, { action: 'crm_add_phone', customerId: rootId, phone: '0977888999' }, tNow);
  assert.equal(addB.status, 200);

  // Confirm stored doc has both Sales A & Sales B in addedBySalesEmails[]
  let storedPhone = platform.getDoc(`ops_customers/${rootId}`).phones.find((p) => p.digits === '0977888999');
  assert.deepEqual(storedPhone.addedBySalesEmails, ['salesa@timestravel.vn', 'salesb@timestravel.vn']);

  // 1) Founder updates profile (including phone field!) -> MUST preserve addedBySalesEmails[] on 0977888999!
  const updRes = await callCust(tokens.founder, {
    action: 'crm_update_profile',
    customerId: rootId,
    patch: {
      phone: '0911223344',
      notes: 'Founder cập nhật ghi chú & kiểm tra bảo toàn SĐT'
    }
  }, tNow + 2000);
  assert.equal(updRes.status, 200);

  storedPhone = platform.getDoc(`ops_customers/${rootId}`).phones.find((p) => p.digits === '0977888999');
  assert.deepEqual(
    storedPhone.addedBySalesEmails,
    ['salesa@timestravel.vn', 'salesb@timestravel.vn'],
    'Founder crm_update_profile MUST preserve addedBySalesEmails[] on secondary phones'
  );

  // Sales A & Sales B STILL see 0977888999; Sales C still does NOT see 0977888999!
  const detA = await (await callCust(tokens.salesA, { action: 'crm_detail', customerId: rootId }, tNow + 3000)).json();
  const detB = await (await callCust(tokens.salesB, { action: 'crm_detail', customerId: rootId }, tNow + 3000)).json();
  const detC = await (await callCust(tokens.salesC, { action: 'crm_detail', customerId: rootId }, tNow + 3000)).json();
  assert.ok(detA.profile.phones.some((p) => p.digits === '0977888999'), 'Sales A keeps visibility after Founder update');
  assert.ok(detB.profile.phones.some((p) => p.digits === '0977888999'), 'Sales B keeps visibility after Founder update');
  assert.equal(detC.profile.phones.some((p) => p.digits === '0977888999'), false, 'Sales C must NOT see unverified phone added by A & B');

  // 2) Founder merges a duplicate source profile that has the SAME phone 0977888999 added by Sales C (uppercase to test lowercase + dedupe)
  const srcDupId = 'CUS_DUP_MERGE_SRC';
  platform.setDoc(`ops_customers/${srcDupId}`, {
    customerId: srcDupId,
    profileCode: 'C0991',
    customerCode: 'C0991',
    dataEnv: 'pilot',
    customerType: 'CTV',
    officialName: 'Trùng Hợp Nhất',
    phone: '0977888999',
    phones: [
      {
        digits: '0977888999',
        raw: '0977888999',
        verified: false,
        addedBySalesEmail: 'SALESC@TIMESTRAVEL.VN',
        addedBySalesEmails: ['SALESC@TIMESTRAVEL.VN', 'salesa@timestravel.vn'],
        addedAt: '2027-03-11T00:00:00.000Z'
      }
    ],
    verified: false,
    active: true,
    createdBy: 'salesc@timestravel.vn'
  });
  platform.setDoc('ops_reconcile_review_queue/ticket_merge_union_1', {
    id: 'ticket_merge_union_1',
    dataEnv: 'pilot',
    type: 'CRM_DUPLICATE_SUSPECT',
    status: 'OPEN',
    targetRole: 'founder',
    candidateCustomerIds: [rootId, srcDupId]
  });

  const mergeRes = await callCust(tokens.founder, {
    action: 'crm_founder_merge_claim',
    ticketId: 'ticket_merge_union_1',
    targetCustomerId: rootId,
    sourceCustomerIds: [srcDupId],
    decision: 'MERGE',
    note: 'Gộp hồ sơ & kiểm union addedBySalesEmails'
  }, tNow + 5000);
  assert.equal(mergeRes.status, 200);

  const mergedPhone = platform.getDoc(`ops_customers/${rootId}`).phones.find((p) => p.digits === '0977888999');
  assert.deepEqual(
    mergedPhone.addedBySalesEmails,
    ['salesa@timestravel.vn', 'salesb@timestravel.vn', 'salesc@timestravel.vn'],
    'Founder merge MUST union addedBySalesEmails[] in lowercase with zero duplicates'
  );

  // Now Sales A, B, AND C all see 0977888999
  const detCAfter = await (await callCust(tokens.salesC, { action: 'crm_detail', customerId: rootId }, tNow + 6000)).json();
  assert.ok(detCAfter.profile.phones.some((p) => p.digits === '0977888999'), 'Sales C sees phone after Founder merge union');
});

test('T26-M01 [F5] Changing CTV phone keeps root customerId, profileCode, ctvUid & loyalty wallet intact', async () => {
  const { platform, tokens, callCust } = await setupPilot5Harness({ activeDataEnv: 'pilot' });
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);

  const createRes = await callCust(tokens.founder, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    officialName: 'Lê Hoàng Bảo',
    aliasName: 'Bảo CTV',
    salesEmail: 'salesa@timestravel.vn',
    phone: '0903111222',
    ctvUid: 'ctv_keep_wallet_01',
    verified: true
  }, tNow);
  assert.equal(createRes.status, 200);
  const created = (await createRes.json()).customer;
  const origCustomerId = created.customerId;
  const origProfileCode = created.profileCode;

  // Seed Pilot loyalty wallet for this CTV
  platform.setDoc('portal_ctv_rewards/pilot__ctv_keep_wallet_01', {
    uid: 'ctv_keep_wallet_01',
    ctvUid: 'ctv_keep_wallet_01',
    dataEnv: 'pilot',
    usablePoints: 185,
    tierPoints: 340,
    pointDebt: 0
  });

  // Founder updates CTV phone to new number 0903999888
  const updRes = await callCust(tokens.founder, {
    action: 'crm_update_profile',
    customerId: origCustomerId,
    patch: { phone: '0903999888' }
  }, tNow + 2000);
  assert.equal(updRes.status, 200);

  const afterDoc = platform.getDoc(`ops_customers/${origCustomerId}`);
  assert.equal(afterDoc.customerId, origCustomerId, 'Root customerId must stay identical');
  assert.equal(afterDoc.profileCode, origProfileCode, 'Canonical profileCode must stay identical');
  assert.equal(afterDoc.ctvUid, 'ctv_keep_wallet_01', 'ctvUid must stay identical');
  assert.equal(afterDoc.phone, '0903999888');
  assert.ok(afterDoc.phones.some((p) => p.digits === '0903111222'), 'Old verified phone retained in phones[]');
  assert.ok(afterDoc.phones.some((p) => p.digits === '0903999888'), 'New phone added to phones[]');

  // Loyalty wallet untouched
  const wallet = platform.getDoc('portal_ctv_rewards/pilot__ctv_keep_wallet_01');
  assert.equal(wallet.usablePoints, 185);
  assert.equal(wallet.tierPoints, 340);
});

test('T26-M01 [F6] Concurrent creates by 2 Sales (and same-Sales double click) are idempotent with 0 duplicate root', async () => {
  const { platform, tokens, callCust } = await setupPilot5Harness({ activeDataEnv: 'pilot' });
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);

  // 1) Seed verified customer, then Sales A & Sales B concurrently call create_crm_customer on SAME phone
  const seed = await callCust(tokens.founder, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    officialName: 'CTV Đồng Thời',
    aliasName: 'CTV Đồng Thời (Founder)',
    salesEmail: 'salesc@timestravel.vn',
    phone: '0933445566',
    ctvUid: 'ctv_concurrent_01',
    verified: true
  }, tNow);
  const rootId = (await seed.json()).customer.customerId;

  const [resA, resB] = await Promise.all([
    callCust(tokens.salesA, { action: 'create_crm_customer', customerType: 'CTV', aliasName: 'CTV ĐT (A)', phone: '0933445566' }, tNow),
    callCust(tokens.salesB, { action: 'create_crm_customer', customerType: 'CTV', aliasName: 'CTV ĐT (B)', phone: '0933445566' }, tNow)
  ]);
  assert.equal(resA.status, 200);
  assert.equal(resB.status, 200);
  const [bodyA, bodyB] = await Promise.all([resA.json(), resB.json()]);
  assert.equal(bodyA.customer.customerId, rootId, 'Sales A linked to SAME root ID');
  assert.equal(bodyB.customer.customerId, rootId, 'Sales B linked to SAME root ID');

  // Exactly 1 customer doc exists for phone 0933445566
  const matchingDocs = platform.listDocsByPrefix('ops_customers/').filter((d) => d.data.phone === '0933445566');
  assert.equal(matchingDocs.length, 1);

  // 2) Same Sales A fires 2 concurrent create requests for brand-new phone 0933778899 -> 1 succeeds (200), 1 gets 409
  const [dup1, dup2] = await Promise.all([
    callCust(tokens.salesA, { action: 'create_crm_customer', customerType: 'RETAIL', aliasName: 'Khách Double Click', phone: '0933778899' }, tNow),
    callCust(tokens.salesA, { action: 'create_crm_customer', customerType: 'RETAIL', aliasName: 'Khách Double Click', phone: '0933778899' }, tNow)
  ]);
  const statuses = [dup1.status, dup2.status].sort((x, y) => x - y);
  assert.deepEqual(statuses, [200, 409], 'Concurrent duplicate create by same Sales MUST yield exactly one 200 and one 409');
  const createdForNew = platform.listDocsByPrefix('ops_customers/').filter((d) => d.data.phone === '0933778899');
  assert.equal(createdForNew.length, 1, 'Zero duplicate customer doc on concurrent double-click');
});

test('T26-M01 [F7+F8] Manager cannot open subordinate Sales data; all 3 Accountant subroles (NV005/NV006/NV007) blocked 403 CRM_FORBIDDEN', async () => {
  const { tokens, callCust } = await setupPilot5Harness({ activeDataEnv: 'pilot' });
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);

  const createdA = await (await callCust(tokens.salesA, {
    action: 'create_crm_customer',
    customerType: 'RETAIL',
    aliasName: 'Khách Riêng VPĐN Sales A',
    phone: '0944556677'
  }, tNow)).json();
  const custAId = createdA.customer.customerId;

  // F7: Manager in SAME branch (VPĐN) has scope='self' ONLY -> 0 subordinate customers & 403 on detail/update/care
  const mgrList = await (await callCust(tokens.managerDn, { action: 'crm_list' }, tNow)).json();
  assert.equal(mgrList.scope, 'self');
  assert.equal(mgrList.total, 0);

  const mgrDet = await callCust(tokens.managerDn, { action: 'crm_detail', customerId: custAId }, tNow);
  assert.equal(mgrDet.status, 403);
  const mgrDetTxt = await mgrDet.text();
  assert.equal(mgrDetTxt.includes('0944556677'), false);
  assert.equal(mgrDetTxt.includes('Khách Riêng VPĐN Sales A'), false);

  // F8: All 3 Accountant subroles (NV005 Lan Anh, NV006 KT Thue, NV007 Phuong Linh) blocked 403 CRM_FORBIDDEN
  const blockedActions = [
    { action: 'crm_list' },
    { action: 'search', q: '0944556677' },
    { action: 'crm_detail', customerId: custAId },
    { action: 'create_crm_customer', customerType: 'CTV', aliasName: 'KT Test', phone: '0944000111' },
    { action: 'crm_founder_monthly_report', periodType: 'month', periodValue: '2027-03' }
  ];
  for (const [label, tok] of [['NV005 Lan Anh', tokens.nv005], ['NV006 KT Thuế', tokens.nv006], ['NV007 Phương Linh', tokens.nv007]]) {
    for (const payload of blockedActions) {
      const res = await callCust(tok, payload, tNow);
      assert.equal(res.status, 403, `${label} must be blocked 403 on ${payload.action}`);
      assert.equal(res.headers.get('Cache-Control'), 'no-store, private, max-age=0');
      assert.equal((await res.json()).error, 'CRM_FORBIDDEN');
    }
  }
});

test('T26-M01 [G + Live Gate] Unregistered CTV + pending loyalty points claim on OTP activation + crmEnabledLive === false on Live', async () => {
  const { edgeAuth, regMod, otpMod, platform, env, tokens, pem, kid, callCust } = await setupPilot5Harness({
    activeDataEnv: 'pilot',
    crmEnabledLive: false
  });
  const tNow = Date.UTC(2027, 2, 15, 5, 0, 0);

  // Section G: Sales A creates UNREGISTERED CTV -> shows up under activationFilter='not_activated'
  const unregRes = await callCust(tokens.salesA, {
    action: 'create_crm_customer',
    customerType: 'CTV',
    aliasName: 'CTV Chưa Kích Hoạt Mục G',
    phone: '0968123456',
    sourceChannel: 'zalo'
  }, tNow);
  assert.equal(unregRes.status, 200);
  const unregCust = (await unregRes.json()).customer;
  assert.equal(unregCust.activationStatus, 'UNREGISTERED');
  assert.equal(unregCust.verified, false);

  const notActList = await (await callCust(tokens.salesA, {
    action: 'crm_list',
    activationFilter: 'not_activated'
  }, tNow)).json();
  assert.deepEqual(notActList.customers.map((c) => c.customerId), [unregCust.customerId]);

  // Seed pending unclaimed loyalty points from verified room nights while CTV is not yet activated
  platform.setDoc('ops_lookup_index/unclaimed_loyalty__pilot__ORD_MUC_G_1', {
    indexId: 'unclaimed_loyalty__pilot__ORD_MUC_G_1',
    kind: 'unclaimed_loyalty',
    status: 'PENDING_CTV_ACTIVATION',
    dataEnv: 'pilot',
    canonicalLoyaltyKey: 'ORD_MUC_G_1',
    orderCode: 'TIMESBKMUCG1',
    ctvPhone: '0968123456',
    verifiedRoomNights: 5,
    usablePoints: 25,
    tierPoints: 25
  });

  // CTV registers with verified OTP -> activates profile & claims pending points exactly once into Pilot wallet
  const ctvUid = 'uid_ctv_muc_g';
  const ctvEmail = 'ctv.mucg@gmail.com';
  const ctvJwt = await mintJwt(edgeAuth, pem, kid, { uid: ctvUid, email: ctvEmail, role: 'ctv' });
  const targetHash = await otpMod.computeOtpTargetHash(ctvEmail, '0968123456');
  const otpProof = await edgeAuth.signHmacToken({
    typ: 'otp_proof',
    verified: true,
    phone: '0968123456',
    targetHash,
    channel: 'zalo_pilot_sim',
    iat: Math.floor(tNow / 1000) - 5,
    exp: Math.floor(tNow / 1000) + 600
  }, env.OTP_HMAC_SECRET);

  const regRes = await regMod.onRequestPost({
    request: new Request('http://localhost:8788/api/ctv-register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctvJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'CTV Mục G Đã Xác Thực',
        phone: '0968123456',
        email: ctvEmail,
        staffCode: 'SALESAA',
        otpProofToken: otpProof
      })
    }),
    env,
    fetcher: platform.fetcher,
    nowMs: tNow
  });
  assert.equal(regRes.status, 200);

  const activatedDoc = platform.getDoc(`ops_customers/${unregCust.customerId}`);
  assert.equal(activatedDoc.activationStatus, 'ACTIVATED');
  assert.equal(activatedDoc.verified, true);
  assert.equal(activatedDoc.ctvUid, ctvUid);
  assert.equal(platform.getDoc('ops_lookup_index/unclaimed_loyalty__pilot__ORD_MUC_G_1').status, 'CLAIMED');
  assert.equal(platform.getDoc(`portal_ctv_rewards/pilot__${ctvUid}`).usablePoints, 25);
  assert.equal(platform.getDoc(`portal_ctv_rewards/${ctvUid}`).usablePoints, 0, 'Pilot Firewall: Live wallet stays 0');

  // Verify Live Gate: crmEnabledLive === false on Live blocks ALL roles including Founder
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live', crmEnabledLive: false });
  for (const tok of [tokens.founder, tokens.salesA, tokens.managerDn]) {
    const liveRes = await callCust(tok, { action: 'crm_list' }, tNow);
    assert.equal(liveRes.status, 403);
    assert.equal(liveRes.headers.get('Cache-Control'), 'no-store, private, max-age=0');
    assert.equal((await liveRes.json()).error, 'CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF');
  }
});

test('T26-M01 [Hygiene] 0 Unicode Emoji & 0 External CDN in ops-customers.js and v6109_t26_m01_crm_pilot5.test.cjs', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const externalCdnRe = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;
  for (const rel of [
    path.join('functions', 'api', 'ops-customers.js'),
    path.join('tests', 'v6109_t26_m01_crm_pilot5.test.cjs')
  ]) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(strictEmojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(externalCdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
