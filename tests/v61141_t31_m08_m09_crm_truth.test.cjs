'use strict';

/**
 * Times Travel CTV v6.11.41 (T31-4, T31-5, T31-6 — M08, M09, Reconcile 2027 4-Tab, CRM RBAC 1:1)
 * Verification Suite:
 *   - TC01: M09 K0001 Single Source of Truth (3 drafts 2626/2426/2126 + 2526 2.000d paid + 2326 12.000.000d unpaid
 *           + stale link 29.002.000d) -> crm_list === crm_detail === 12.002.000d / 2.000d / 12.000.000d & Cho NET (2 don)
 *           + UI Order History (Ngay dat, Nhan phong / Tra phong from items[0], Vietnamese status, Cho NET never 0d)
 *   - TC02: M08 backfill_crm_live dryRun + batched apply from portal_ctv_accounts + ops_orders -> all 7 summary counts
 *           + K0001 preview + backupSnapshot + zero-wipe + Founder-only 2-step UI modal (0-DOM for BP/BO)
 *   - TC03: T31-5 ops-reconcile.js 4-tab File Doi soat 2027 (TK cong ty, TK NTS, Nguon khac -> L; TK PL -> W)
 *           strictly rejects suggestion cols M/X & unreconciled rows; only confirmed L/W updates crmCashEvents & actualReceived
 *   - TC04: T31-6 CRM RBAC 1:1 (BO / BP / BW / no-flag role) on shared customer (3 orders Sales A + 2 orders Sales B)
 *           -> Founder 5, Sales A 3, Sales B 2, Lan Anh BP read-only 0-write/403-export, 0 cross-Sales leak
 *   - TC05: Static Hygiene (0 Unicode Emoji, 0 External CDN across all 4 owned files)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

function makeTestRsaKeyPair(kid = 'kid-v61141-crm-truth') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

const SHARED_RSA = makeTestRsaKeyPair('kid-v61141-crm-truth');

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
  const writeLog = [];

  function makeUpdateTime(ver) {
    return new Date(1_810_000_000_000 + ver * 1000).toISOString();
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
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v61141', expires_in: 3600 }), { status: 200 });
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
        if (w?.delete) {
          const rel = w.delete.startsWith(docPrefix) ? w.delete.slice(docPrefix.length) : w.delete;
          writeLog.push({ op: 'delete', path: rel });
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
        writeLog.push({ op: 'set', path: rel });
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
        writeLog.push({ op: 'patch', path: rel });
        setDoc(rel, nextData);
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher, writeLog };
}

async function setupHarness({ activeDataEnv = 'pilot', crmEnabledLive = true } = {}) {
  const edgeAuth = await import(repoFileUrl('functions/_lib/edgeAuth.js'));
  const custMod = await import(repoFileUrl('functions/api/ops-customers.js'));
  const reconcileMod = await import(repoFileUrl('functions/api/ops-reconcile.js'));

  const { pem, pubJwk, kid } = SHARED_RSA;
  const platform = createMockPlatform({ edgeAuth, pubJwk });

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    ALLOWED_ORIGINS: 'http://localhost:8788,https://ctv.timestravel.vn'
  };

  platform.setDoc('ops_system_config/default', {
    activeDataEnv,
    crmEnabledLive,
    financeLiveConfig: {
      voucherPrefixPt: 'PT',
      voucherPrefixPc: 'PC'
    }
  });

  // RBAC actors (78-col A:BZ checkbox source)
  platform.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Linh Khanh',
    staffId: 'NV001',
    role: 'super_admin',
    staffRole: 'founder',
    isSuperAdmin: true,
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    canUsePersonalCrm: true,
    canReadCompanyCrm: true,
    canManageMasterCrm: true,
    permissions: {
      canLoginKlv: true,
      canUsePersonalCrm: true,
      canReadCompanyCrm: true,
      canManageMasterCrm: true,
      col_BO: true,
      col_BP: true,
      col_BW: true
    }
  });
  platform.setDoc('portal_admins/salesa@timestravel.vn', {
    email: 'salesa@timestravel.vn',
    name: 'Sales A',
    staffId: 'NV010',
    role: 'sales',
    staffRole: 'sales',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    canUsePersonalCrm: true,
    canReadCompanyCrm: false,
    canManageMasterCrm: false,
    permissions: {
      canLoginKlv: true,
      canUsePersonalCrm: true,
      canReadCompanyCrm: false,
      canManageMasterCrm: false,
      col_BO: true,
      col_BP: false,
      col_BW: false
    }
  });
  platform.setDoc('portal_admins/salesb@timestravel.vn', {
    email: 'salesb@timestravel.vn',
    name: 'Sales B',
    staffId: 'NV011',
    role: 'sales',
    staffRole: 'sales',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    canUsePersonalCrm: true,
    canReadCompanyCrm: false,
    canManageMasterCrm: false,
    permissions: {
      canLoginKlv: true,
      canUsePersonalCrm: true,
      canReadCompanyCrm: false,
      canManageMasterCrm: false,
      col_BO: true,
      col_BP: false,
      col_BW: false
    }
  });
  platform.setDoc('portal_admins/lananh@timestravel.vn', {
    email: 'lananh@timestravel.vn',
    name: 'Lan Anh KTTH',
    staffId: 'NV005',
    role: 'accountant',
    staffRole: 'accountant_general',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    canUsePersonalCrm: false,
    canReadCompanyCrm: true,
    canManageMasterCrm: false,
    permissions: {
      canLoginKlv: true,
      canReconcileBank: true,
      canCreateReceiptVoucher: true,
      canCreatePaymentVoucher: true,
      canUsePersonalCrm: false,
      canReadCompanyCrm: true,
      canManageMasterCrm: false,
      col_BO: false,
      col_BP: true,
      col_BW: false
    }
  });
  platform.setDoc('portal_admins/noflagmgr@timestravel.vn', {
    email: 'noflagmgr@timestravel.vn',
    name: 'Manager No CRM Flag',
    staffId: 'NV099',
    role: 'manager',
    staffRole: 'manager',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    canUsePersonalCrm: false,
    canReadCompanyCrm: false,
    canManageMasterCrm: false,
    permissions: {
      canLoginKlv: true,
      canUsePersonalCrm: false,
      canReadCompanyCrm: false,
      canManageMasterCrm: false,
      col_BO: false,
      col_BP: false,
      col_BW: false
    }
  });

  const tokens = {
    founder: await mintJwt(edgeAuth, pem, kid, { uid: 'uid_founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true }),
    salesA: await mintJwt(edgeAuth, pem, kid, { uid: 'uid_sa', email: 'salesa@timestravel.vn', role: 'sales' }),
    salesB: await mintJwt(edgeAuth, pem, kid, { uid: 'uid_sb', email: 'salesb@timestravel.vn', role: 'sales' }),
    lanAnhBp: await mintJwt(edgeAuth, pem, kid, { uid: 'uid_la', email: 'lananh@timestravel.vn', role: 'accountant' }),
    noFlagMgr: await mintJwt(edgeAuth, pem, kid, { uid: 'uid_nfm', email: 'noflagmgr@timestravel.vn', role: 'manager' })
  };

  const callJsonApi = (mod, url, token, body, nowMs = Date.UTC(2027, 2, 20, 5, 0, 0)) => mod.onRequestPost({
    request: new Request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:8788',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: platform.fetcher,
    nowMs
  });

  return {
    custMod,
    reconcileMod,
    platform,
    tokens,
    callCust: (token, body, nowMs) => callJsonApi(custMod, 'http://localhost:8788/api/ops-customers', token, body, nowMs),
    callReconcile: (token, body, nowMs) => callJsonApi(reconcileMod, 'http://localhost:8788/api/ops-reconcile', token, body, nowMs)
  };
}

function seedK0001RealCase(platform) {
  platform.setDoc('ops_customers/CUS_K0001', {
    customerId: 'CUS_K0001',
    masterId: 'CUS_K0001',
    profileCode: 'K0001',
    customerCode: 'K0001',
    dataEnv: 'pilot',
    customerType: 'RETAIL',
    officialName: 'Khach K0001 Nghiem Thu',
    phone: '0901000001',
    phones: [{ digits: '0901000001', raw: '0901000001', verified: true }],
    verified: true,
    sourceChannel: 'personal',
    active: true,
    createdAt: '2027-03-01T00:00:00Z'
  });

  // Intentionally STALE cached link with 29.002.000d (exact bug reported by Linh Khanh!)
  platform.setDoc('ops_customer_sales_links/pilot__CUS_K0001__salesa_timestravel_vn', {
    linkId: 'pilot__CUS_K0001__salesa_timestravel_vn',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    aliasName: 'Khach K0001 Nghiem Thu',
    sourceChannel: 'personal',
    ordersCount: 5,
    totalRevenueVnd: 29004000,
    actualReceivedVnd: 2000,
    remainingDebtVnd: 29002000,
    totalProfitVnd: 0,
    pendingNetCount: 0,
    active: true
  });

  // 3 Draft orders (2626 / 2426 / 2126) -> MUST NOT be counted in List OR Detail!
  platform.setDoc('ops_orders/TIMESBK2626', {
    orderCode: 'TIMESBK2626',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    status: 'draft_unsent',
    bookingDate: '2027-03-10',
    totalReceivable: 8000000,
    actualReceived: 0,
    createdAt: '2027-03-10T01:00:00Z'
  });
  platform.setDoc('ops_orders/TIMESBK2426', {
    orderCode: 'TIMESBK2426',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    status: 'draft',
    bookingDate: '2027-03-09',
    totalReceivable: 5000000,
    actualReceived: 0,
    createdAt: '2027-03-09T01:00:00Z'
  });
  platform.setDoc('ops_orders/TIMESBK2126', {
    orderCode: 'TIMESBK2126',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    status: 'draft_unsent',
    bookingDate: '2027-03-08',
    totalReceivable: 4000000,
    actualReceived: 0,
    createdAt: '2027-03-08T01:00:00Z'
  });

  // Order 2526: 2.000d receivable, 2.000d received (via crmCashEvents), missing NET -> Cho NET
  platform.setDoc('ops_orders/TIMESBK2526', {
    orderCode: 'TIMESBK2526',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    status: 'confirmed',
    bookingDate: '2027-03-11',
    checkIn: '2027-03-20',
    checkOut: '2027-03-22',
    serviceName: 'InterContinental Da Nang',
    totalReceivable: 2000,
    actualReceived: 2000,
    totalNet: null,
    orderProfit: null,
    hasCompleteNet: false,
    crmCashEvents: [{ id: 'PT2526', type: 'RECEIPT', date: '2027-03-11', amountVnd: 2000 }],
    createdAt: '2027-03-11T02:00:00Z'
  });

  // Order 2326: 12.000.000d receivable, 0 received, missing NET -> 12.000.000d remaining debt, Cho NET; dates in items[0]
  platform.setDoc('ops_orders/TIMESBK2326', {
    orderCode: 'TIMESBK2326',
    dataEnv: 'pilot',
    customerId: 'CUS_K0001',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    status: 'waiting_supplier',
    bookedDate: '2027-03-12',
    items: [{
      serviceName: 'Vinpearl Resort Nha Trang',
      checkIn: '2027-04-10',
      checkOut: '2027-04-13'
    }],
    totalReceivable: 12000000,
    actualReceived: 0,
    totalNet: null,
    orderProfit: null,
    hasCompleteNet: false,
    crmCashEvents: [],
    createdAt: '2027-03-12T03:00:00Z'
  });
}

function withDom(fn, { width = 390, height = 844 } = {}) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'Blob', 'URL'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys.slice(2)) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

test('TC01 [M09 K0001 Truth]: crm_list === crm_detail BEFORE detail/backfill (12.002.000d / 2.000d / 12.000.000d & Cho NET 2 don) + UI dates/profit', withDom(async (_win, doc) => {
  const { platform, tokens, callCust } = await setupHarness();
  seedK0001RealCase(platform);

  // 1) Call crm_list FIRST (both Founder & Sales A) BEFORE crm_detail has ever touched K0001!
  const listFounder = await (await callCust(tokens.founder, { action: 'crm_list', limit: 'all' })).json();
  const listSalesA = await (await callCust(tokens.salesA, { action: 'crm_list', limit: 'all' })).json();
  const kFounder = listFounder.customers.find((c) => c.profileCode === 'K0001');
  const kSalesA = listSalesA.customers.find((c) => c.profileCode === 'K0001');

  for (const row of [kFounder, kSalesA]) {
    assert.ok(row, 'K0001 must appear in crm_list');
    assert.equal(row.validOrdersCount, 2, '3 draft orders (2626/2426/2126) MUST be excluded');
    assert.equal(row.totalRevenueVnd, 12002000, 'Total receivable must be 12.002.000d');
    assert.equal(row.actualReceivedVnd, 2000, 'Actual received must be 2.000d');
    assert.equal(row.remainingDebtVnd, 12000000, 'Remaining debt must be 12.000.000d (NEVER stale 29.002.000d!)');
    assert.equal(row.pendingNetCount, 2);
    assert.equal(row.allPendingNet, true);
    assert.equal(row.displayProfitLabel, 'Chờ NET (2 đơn)');
  }

  // 2) Call crm_detail and verify 100% 0d parity with crm_list + items[0] checkIn/checkOut extraction
  const det = await (await callCust(tokens.founder, { action: 'crm_detail', customerId: 'CUS_K0001' })).json();
  assert.equal(det.ok, true);
  assert.equal(det.debtSummary.validOrdersCount, kFounder.validOrdersCount);
  assert.equal(det.debtSummary.totalReceivableVnd, 12002000);
  assert.equal(det.debtSummary.totalReceivedVnd, 2000);
  assert.equal(det.debtSummary.remainingDebtVnd, 12000000);
  assert.equal(det.debtSummary.pendingNetCount, 2);
  assert.equal(det.debtSummary.allPendingNet, true);
  assert.equal(det.debtSummary.displayProfitLabel, 'Chờ NET (2 đơn)');

  const ord2326 = det.orders.find((o) => o.orderCode === 'TIMESBK2326');
  assert.equal(ord2326.bookingDate, '2027-03-12');
  assert.equal(ord2326.checkIn, '2027-04-10');
  assert.equal(ord2326.checkOut, '2027-04-13');
  assert.equal(ord2326.serviceName, 'Vinpearl Resort Nha Trang');
  assert.equal(ord2326.statusVi, 'Chờ NCC xác nhận');

  // 3) Verify OpsCustomersView renders Ngày đặt, Nhận phòng, Trả phòng & Chờ NET (2 đơn) (NEVER 0đ profit!)
  const { renderOpsCustomersView } = await import(repoFileUrl('src/views/ops/OpsCustomersView.js'));
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const destroy = await renderOpsCustomersView(host, {
    doc,
    actor: {
      email: 'founder@timestravel.vn',
      name: 'Founder',
      staffRole: 'founder',
      isSuperAdmin: true,
      rbacSource: 'phan_quyen_78col_a_bz',
      canUsePersonalCrm: true,
      canReadCompanyCrm: true,
      canManageMasterCrm: true
    },
    bootstrap: { config: { activeDataEnv: 'pilot', crmEnabledLive: true } },
    client: {
      listCrmCustomers: async () => listFounder,
      getCrmCustomerDetail: async () => det
    },
    onToast: () => {}
  });
  await tick(50);

  const listCard = host.querySelector('[data-crm-customer-row="CUS_K0001"]');
  assert.ok(listCard);
  assert.ok(listCard.textContent.includes('12.000.000đ'), 'List card must show 12.000.000đ debt');
  assert.ok(listCard.textContent.includes('Chờ NET (2 đơn)'), 'List card must show Chờ NET (2 đơn), never 0đ');

  listCard.click();
  await tick(50);
  assert.ok(host.textContent.includes('Chờ NET (2 đơn)'), 'Detail KPI must show Chờ NET (2 đơn)');
  const order2326Card = host.querySelector('[data-crm-order-item="TIMESBK2326"]');
  assert.ok(order2326Card);
  assert.ok(order2326Card.textContent.includes('Ngày đặt: 12/03/2027'), 'Order card must display Ngày đặt');
  assert.ok(order2326Card.textContent.includes('Nhận phòng: 10/04/2027'), 'Order card must display Nhận phòng from items[0]');
  assert.ok(order2326Card.textContent.includes('Trả phòng: 13/04/2027'), 'Order card must display Trả phòng from items[0]');
  assert.ok(order2326Card.textContent.includes('Chờ NCC xác nhận'), 'Order card must display Vietnamese status');
  assert.ok(order2326Card.textContent.includes('Chờ NET'), 'Order card profit must show Chờ NET');
  destroy();
}));

test('TC02 [M08 Backfill Live]: dryRun from portal_ctv_accounts + ops_orders returns all 7 summary fields + backupSnapshot + zero-wipe + Founder-only 2-step UI', withDom(async (_win, doc) => {
  const { platform, tokens, callCust } = await setupHarness();
  seedK0001RealCase(platform);

  // Add duplicate phone existing customer + near-match name customer (MUST NOT be deleted or auto-merged!)
  platform.setDoc('ops_customers/CUS_DUP_A', {
    customerId: 'CUS_DUP_A',
    profileCode: 'K0002',
    customerCode: 'K0002',
    dataEnv: 'pilot',
    customerType: 'RETAIL',
    officialName: 'Nguyen Van Trung',
    phone: '0902222222',
    phones: [{ digits: '0902222222', raw: '0902222222', verified: false }],
    active: true,
    createdAt: '2027-03-01T00:00:00Z'
  });
  platform.setDoc('ops_customers/CUS_DUP_B', {
    customerId: 'CUS_DUP_B',
    profileCode: 'K0003',
    customerCode: 'K0003',
    dataEnv: 'pilot',
    customerType: 'RETAIL',
    officialName: 'Nguyễn Văn Trùng',
    phone: '0902222222',
    phones: [{ digits: '0902222222', raw: '0902222222', verified: false }],
    active: true,
    createdAt: '2027-03-02T00:00:00Z'
  });

  // portal_ctv_accounts: 1 matching K0001 verified phone + 1 brand-new CTV
  platform.setDoc('portal_ctv_accounts/uid_ctv_k1', {
    uid: 'uid_ctv_k1',
    dataEnv: 'pilot',
    fullName: 'Khach K0001 CTV',
    phone: '0901000001',
    ctvCode: 'C0099',
    approvalStatus: 'APPROVED',
    assignedSalesEmail: 'salesb@timestravel.vn',
    assignedSalesName: 'Sales B',
    active: true
  });
  platform.setDoc('portal_ctv_accounts/uid_ctv_new', {
    uid: 'uid_ctv_new',
    dataEnv: 'pilot',
    fullName: 'CTV Moi Tren Web',
    phone: '0908888777',
    ctvCode: 'C0101',
    approvalStatus: 'APPROVED',
    assignedSalesEmail: 'salesa@timestravel.vn',
    assignedSalesName: 'Sales A',
    active: true
  });

  // Unlinked order with brand-new phone (should be added via ops_orders source)
  platform.setDoc('ops_orders/TIMESBK9901', {
    orderCode: 'TIMESBK9901',
    dataEnv: 'pilot',
    guestRepName: 'Khach Moi Tu Don',
    guestPhone: '0907777666',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    customerType: 'RETAIL',
    status: 'confirmed',
    bookingDate: '2027-03-14',
    totalReceivable: 5000000,
    actualReceived: 1000000,
    totalNet: 4000000,
    orderProfit: 1000000,
    hasCompleteNet: true,
    createdAt: '2027-03-14T00:00:00Z'
  });

  // Unlinked order missing phone (ambiguous -> Founder review, never auto-merged!)
  platform.setDoc('ops_orders/TIMESBK9902', {
    orderCode: 'TIMESBK9902',
    dataEnv: 'pilot',
    guestRepName: 'Khach Khong SDT',
    salesEmail: 'salesb@timestravel.vn',
    salesName: 'Sales B',
    status: 'confirmed',
    bookingDate: '2027-03-14',
    totalReceivable: 2000000,
    actualReceived: 0,
    createdAt: '2027-03-14T01:00:00Z'
  });

  // RBAC: Sales BO & Lan Anh BP MUST get 403 CRM_FOUNDER_ONLY!
  assert.equal((await callCust(tokens.salesA, { action: 'backfill_crm_live', dryRun: true })).status, 403);
  assert.equal((await callCust(tokens.lanAnhBp, { action: 'backfill_crm_live', dryRun: true })).status, 403);

  // Step 1: dryRun === true
  const dryRes = await (await callCust(tokens.founder, { action: 'backfill_crm_live', dryRun: true, chunkSize: 15 })).json();
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.zeroWipeGuaranteed, true);

  const s = dryRes.summary;
  assert.ok(s && typeof s === 'object', 'summary object MUST be returned on dryRun');
  assert.equal(s.ctvAccountsCount, 2, 'ctvAccountsCount from portal_ctv_accounts');
  assert.ok(s.orderCustomersCount >= 3, 'orderCustomersCount from ops_orders');
  assert.equal(s.existingCustomersCount, 3, 'existingCustomersCount from ops_customers');
  assert.equal(s.toAddCount, 2, 'toAddCount = 1 new CTV + 1 new order customer');
  assert.ok(s.toReconcileMetricsCount >= 1, 'toReconcileMetricsCount must detect stale K0001 link');
  assert.equal(s.duplicateGroupsCount, 1, 'duplicateGroupsCount must detect 0902222222 duplicate group');
  assert.ok(s.ambiguousCount >= 1, 'ambiguousCount must include near-match / missing-phone items');
  assert.ok(Array.isArray(s.backupSnapshot) && s.backupSnapshot.length >= 4, 'backupSnapshot must capture ops_customers + ops_customer_sales_links');

  const k1Prev = s.reconcileMetricsPreview.find((x) => x.profileCode === 'K0001');
  assert.ok(k1Prev, 'K0001 must appear in reconcileMetricsPreview');
  assert.equal(k1Prev.beforeRemainingDebtVnd, 29002000);
  assert.equal(k1Prev.afterRemainingDebtVnd, 12000000);
  assert.equal(k1Prev.validOrdersCount, 2);
  assert.equal(k1Prev.draftExcludedCount, 3);
  assert.equal(k1Prev.pendingNetCount, 2);

  // Step 2: Apply safely in chunks -> verify Zero-Wipe & K0001 healed & new order customer created
  const apply1 = await (await callCust(tokens.founder, { action: 'backfill_crm_live', dryRun: false, chunkSize: 15 })).json();
  assert.equal(apply1.ok, true);
  assert.ok(apply1.stats.appliedCount > 0);
  assert.ok(platform.getDoc('ops_customers/CUS_K0001'), 'Zero-wipe: CUS_K0001 intact');
  assert.ok(platform.getDoc('ops_customers/CUS_DUP_A'), 'Zero-wipe: CUS_DUP_A intact');
  assert.ok(platform.getDoc('ops_customers/CUS_DUP_B'), 'Zero-wipe: CUS_DUP_B intact & NOT auto-merged');
  assert.equal(platform.getDoc('ops_customer_sales_links/pilot__CUS_K0001__salesa_timestravel_vn').remainingDebtVnd, 12000000);
  const ord9901After = platform.getDoc('ops_orders/TIMESBK9901');
  assert.ok(ord9901After.customerId, 'Unlinked order with new phone must be attached to new customerId');
  assert.equal(platform.writeLog.some((w) => w.op === 'delete'), false, 'Backfill MUST NEVER delete any document');

  // Step 3: Verify OpsCustomersView 2-step Backfill modal (Founder BW ONLY; 0-DOM for Lan Anh BP & Sales BO!)
  const { renderOpsCustomersView } = await import(repoFileUrl('src/views/ops/OpsCustomersView.js'));
  const hostF = doc.createElement('div');
  doc.body.appendChild(hostF);
  let calledDry = 0;
  let calledApply = 0;
  const destroyF = await renderOpsCustomersView(hostF, {
    doc,
    actor: {
      email: 'founder@timestravel.vn',
      name: 'Founder',
      staffRole: 'founder',
      isSuperAdmin: true,
      rbacSource: 'phan_quyen_78col_a_bz',
      canUsePersonalCrm: true,
      canReadCompanyCrm: true,
      canManageMasterCrm: true
    },
    bootstrap: { config: { activeDataEnv: 'pilot', crmEnabledLive: true } },
    client: {
      listCrmCustomers: async () => ({ ok: true, customers: [], total: 0 }),
      backfillCrmLive: async (payload) => {
        if (payload.dryRun) { calledDry += 1; return dryRes; }
        calledApply += 1;
        return apply1;
      }
    },
    onToast: () => {}
  });
  await tick(40);
  const openBfBtn = hostF.querySelector('[data-action="crm-open-backfill"]');
  assert.ok(openBfBtn, 'Founder (BW) MUST see Backfill CRM button');
  openBfBtn.click();
  await tick(20);
  assert.ok(hostF.querySelector('[data-crm-backfill-modal="1"]'));
  assert.equal(hostF.querySelector('[data-action="crm-backfill-apply"]').disabled, true, 'Step 2 Apply must be disabled until dryRun runs');
  hostF.querySelector('[data-action="crm-backfill-dry-run"]').click();
  await tick(40);
  assert.equal(calledDry, 1);
  assert.ok(hostF.querySelector('[data-crm-backfill-summary="1"]').textContent.includes('portal_ctv_accounts'));
  assert.equal(hostF.querySelector('[data-action="crm-backfill-download-backup"]').disabled, false);
  assert.equal(hostF.querySelector('[data-action="crm-backfill-apply"]').disabled, false);
  hostF.querySelector('[data-action="crm-backfill-apply"]').click();
  await tick(40);
  assert.equal(calledApply, 1);
  destroyF();

  // Lan Anh (BP) & Sales (BO) MUST have 0-DOM Backfill button!
  for (const nonFounderActor of [
    { email: 'lananh@timestravel.vn', staffRole: 'accountant_general', rbacSource: 'phan_quyen_78col_a_bz', canReadCompanyCrm: true, canManageMasterCrm: false, canUsePersonalCrm: false },
    { email: 'salesa@timestravel.vn', staffRole: 'sales', rbacSource: 'phan_quyen_78col_a_bz', canReadCompanyCrm: false, canManageMasterCrm: false, canUsePersonalCrm: true }
  ]) {
    const h = doc.createElement('div');
    doc.body.appendChild(h);
    const d = await renderOpsCustomersView(h, {
      doc,
      actor: nonFounderActor,
      bootstrap: { config: { activeDataEnv: 'pilot', crmEnabledLive: true } },
      client: { listCrmCustomers: async () => ({ ok: true, customers: [], total: 0 }) },
      onToast: () => {}
    });
    await tick(30);
    assert.equal(h.querySelector('[data-action="crm-open-backfill"]'), null, 'Non-BW actor MUST have 0-DOM Backfill CRM button');
    d();
  }
}));

test('TC03 [T31-5 Reconcile 2027 4-Tab]: ONLY confirmed L/W credits actualReceived & crmCashEvents; suggestion M/X & unreconciled strictly rejected', async () => {
  const { reconcileMod, platform, tokens, callReconcile, callCust } = await setupHarness();

  // Verify exact 4-tab File Đối soát 2027 schema constants
  const schema = reconcileMod.RECONCILE_2027_4TAB_SCHEMA;
  assert.equal(schema.spreadsheetId, '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc');
  assert.equal(schema.tabs.COMPANY_BANK.gid, 1503);
  assert.equal(schema.tabs.COMPANY_BANK.confirmCol, 'L');
  assert.equal(schema.tabs.COMPANY_BANK.suggestCol, 'M');
  assert.equal(schema.tabs.NTS_ACCOUNT.gid, 2026122301);
  assert.equal(schema.tabs.NTS_ACCOUNT.confirmCol, 'L');
  assert.equal(schema.tabs.OTHER_SOURCE.gid, 2026122302);
  assert.equal(schema.tabs.OTHER_SOURCE.confirmCol, 'L');
  assert.equal(schema.tabs.PL_ACCOUNT.gid, 1504);
  assert.equal(schema.tabs.PL_ACCOUNT.confirmCol, 'W');
  assert.equal(schema.tabs.PL_ACCOUNT.suggestCol, 'X');
  assert.equal(schema.tabs.PL_ACCOUNT.creditCol, 'J');
  assert.equal(schema.tabs.PL_ACCOUNT.debitCol, 'I');

  // Seed customer + order TIMESBK2326 (12.000.000d receivable, 0 received)
  platform.setDoc('ops_customers/CUS_REC_1', {
    customerId: 'CUS_REC_1',
    profileCode: 'K0090',
    customerCode: 'K0090',
    dataEnv: 'pilot',
    customerType: 'RETAIL',
    officialName: 'Khach Doi Soat 2027',
    phone: '0909000090',
    active: true,
    createdAt: '2027-03-01T00:00:00Z'
  });
  platform.setDoc('ops_customer_sales_links/pilot__CUS_REC_1__salesa_timestravel_vn', {
    linkId: 'pilot__CUS_REC_1__salesa_timestravel_vn',
    dataEnv: 'pilot',
    customerId: 'CUS_REC_1',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    aliasName: 'Khach Doi Soat 2027',
    sourceChannel: 'personal',
    ordersCount: 1,
    totalRevenueVnd: 12000000,
    actualReceivedVnd: 0,
    remainingDebtVnd: 12000000,
    active: true
  });
  platform.setDoc('ops_orders/TIMESBK2326', {
    orderCode: 'TIMESBK2326',
    dataEnv: 'pilot',
    customerId: 'CUS_REC_1',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    guestRepName: 'Khach Doi Soat 2027',
    status: 'confirmed',
    bookingDate: '2027-03-10',
    totalReceivable: 12000000,
    actualReceived: 0,
    remainingReceivable: 12000000,
    totalNet: 10000000,
    orderProfit: 2000000,
    hasCompleteNet: true,
    crmCashEvents: [],
    createdAt: '2027-03-10T00:00:00Z'
  });

  // 1) Explicit suggestion columns M (standard) and X (TK PL) MUST be rejected 400 SUGGESTION_COLUMN_READONLY!
  for (const [tabName, badCol] of [['TK công ty', 'M'], ['TK NTS', 'M'], ['Nguồn khác', 'M'], ['TK PL', 'X']]) {
    const r = await callReconcile(tokens.lanAnhBp, {
      action: 'reconcile_confirm_yellow_cell',
      sheetTab: tabName,
      sourceColumn: badCol,
      yellowCellValue: 'TIMESBK2326',
      amountVnd: 3000000,
      txDateIso: '2027-03-15',
      txRef: `SUG_${badCol}`
    });
    assert.equal(r.status, 400, `${tabName} col ${badCol} must be rejected 400`);
    const j = await r.json();
    assert.equal(j.error, 'SUGGESTION_COLUMN_READONLY');
  }

  // 2) Wrong confirm column for tab (TK công ty with W, TK PL with L) MUST be rejected 400 INVALID_CONFIRM_COLUMN!
  assert.equal((await callReconcile(tokens.lanAnhBp, {
    action: 'reconcile_confirm_yellow_cell',
    sheetTab: 'TK công ty',
    sourceColumn: 'W',
    yellowCellValue: 'TIMESBK2326',
    amountVnd: 3000000,
    txDateIso: '2027-03-15'
  })).status, 400);
  assert.equal((await callReconcile(tokens.lanAnhBp, {
    action: 'reconcile_confirm_yellow_cell',
    sheetTab: 'TK PL',
    sourceColumn: 'L',
    yellowCellValue: 'TIMESBK2326',
    amountVnd: 3000000,
    txDateIso: '2027-03-15'
  })).status, 400);

  // 3) Raw 4-tab import_reconcile_sheet where ONLY suggestion column M / X is filled (L / W empty) -> 0 actualReceived, 0 crmCashEvents!
  const impSuggestOnly = await (await callReconcile(tokens.lanAnhBp, {
    action: 'import_reconcile_sheet',
    rows: [
      {
        sheetTab: 'TK công ty',
        colC: '2027-03-15',
        colF: 2000000,
        colI: 'CK goi y TIMESBK2326',
        colJ: 'FT_SUG_M_1',
        colL: '',
        colM: 'TIMESBK2326',
        colN: 'Thu tiền khách hàng'
      },
      {
        gid: 1504,
        colD: '2027-03-15',
        colF: 'FT_SUG_X_1',
        colJ: 2000000,
        colK: 'CK PL goi y TIMESBK2326',
        colW: '',
        colX: 'TIMESBK2326',
        colY: 'Thu tiền khách hàng'
      }
    ]
  })).json();
  assert.equal(impSuggestOnly.ok, true);
  assert.equal(impSuggestOnly.createdPtCount, 0, 'Suggestion M/X MUST NEVER create verified PT');
  assert.equal(impSuggestOnly.createdPtcCount, 2, 'Unconfirmed rows stay pending PTC (appliedToOrderCash=false)');
  assert.equal(platform.getDoc('ops_orders/TIMESBK2326').actualReceived, 0, 'Suggestion M/X MUST NOT credit actualReceived');
  assert.equal(platform.getDoc('ops_orders/TIMESBK2326').crmCashEvents.length, 0, 'Suggestion M/X MUST NOT append crmCashEvents');

  // 4) Unreconciled row MUST NOT credit actualReceived or crmCashEvents!
  const unrecRes = await (await callReconcile(tokens.lanAnhBp, {
    action: 'reconcile_confirm_yellow_cell',
    sheetTab: 'TK công ty',
    sourceColumn: 'L',
    isUnreconciled: true,
    yellowCellValue: 'TIMESBK2326',
    amountVnd: 1000000,
    txDateIso: '2027-03-15'
  })).json();
  assert.equal(unrecRes.holdPending, true);
  assert.equal(unrecRes.reason, 'UNRECONCILED_NOT_ELIGIBLE_FOR_RECEIPT');
  assert.equal(platform.getDoc('ops_orders/TIMESBK2326').actualReceived, 0);

  // 5) Confirmed L on TK công ty (3M) + Confirmed L on TK NTS (2M) + Confirmed L on Nguồn khác (1M) + Confirmed W on TK PL (4M) = 10M!
  const impConfirmed = await (await callReconcile(tokens.lanAnhBp, {
    action: 'import_reconcile_sheet',
    rows: [
      { gid: 1503, colC: '2027-03-16', colF: 3000000, colI: 'Thu CTY', colJ: 'FT_CONF_CTY', colL: 'TIMESBK2326', colM: 'WRONG_ORDER', colN: 'Thu tiền khách hàng', colAC: 'ROW_1' },
      { gid: 2026122301, colC: '2027-03-16', colF: 2000000, colI: 'Thu NTS', colJ: 'FT_CONF_NTS', colL: 'TIMESBK2326', colN: 'Thu tiền khách hàng', colAC: 'ROW_2' },
      { gid: 2026122302, colC: '2027-03-16', colF: 1000000, colI: 'Thu Khac', colJ: 'FT_CONF_OTH', colL: 'TIMESBK2326', colN: 'Thu tiền khách hàng', colAC: 'ROW_3' },
      { gid: 1504, colD: '2027-03-16', colF: 'FT_CONF_PL', colJ: 4000000, colK: 'Thu PL', colW: 'TIMESBK2326', colX: 'WRONG_ORDER', colY: 'Thu tiền khách hàng' }
    ]
  })).json();
  assert.equal(impConfirmed.ok, true);
  assert.equal(impConfirmed.createdPtCount, 4);

  const ordAfter = platform.getDoc('ops_orders/TIMESBK2326');
  assert.equal(ordAfter.actualReceived, 10000000, 'Sum of 4 confirmed tabs = 10.000.000d');
  assert.equal(ordAfter.remainingReceivable, 2000000);
  assert.equal(ordAfter.crmCashEvents.length, 4);
  assert.equal(ordAfter.crmCashEvents.reduce((s, e) => s + e.amountVnd, 0), 10000000);

  // Verify CRM List & Detail both reflect 2.000.000d remaining debt immediately (0d drift)
  const listCrm = await (await callCust(tokens.salesA, { action: 'crm_list', limit: 'all' })).json();
  const rowCrm = listCrm.customers.find((c) => c.customerId === 'CUS_REC_1');
  assert.equal(rowCrm.actualReceivedVnd, 10000000);
  assert.equal(rowCrm.remainingDebtVnd, 2000000);
});

test('TC04 [T31-6 RBAC Matrix BO/BP/BW]: Shared customer 3 orders Sales A + 2 orders Sales B -> Founder 5, A 3, B 2, Lan Anh BP read-only & 0 auto-grant by role', async () => {
  const { platform, tokens, callCust } = await setupHarness();

  platform.setDoc('ops_customers/CUS_SHARED', {
    customerId: 'CUS_SHARED',
    masterId: 'CUS_SHARED',
    profileCode: 'C0500',
    customerCode: 'C0500',
    dataEnv: 'pilot',
    customerType: 'CTV',
    officialName: 'CTV Chung 2 Sales',
    phone: '0905000500',
    phones: [{ digits: '0905000500', raw: '0905000500', verified: true }],
    verified: true,
    activationStatus: 'ACTIVATED',
    sourceChannel: 'online_web',
    active: true,
    createdAt: '2027-03-01T00:00:00Z'
  });

  // Deliberately STALE links to prove live Single Source of Truth + isolation!
  platform.setDoc('ops_customer_sales_links/pilot__CUS_SHARED__salesa_timestravel_vn', {
    linkId: 'pilot__CUS_SHARED__salesa_timestravel_vn',
    dataEnv: 'pilot',
    customerId: 'CUS_SHARED',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Sales A',
    aliasName: 'Chi Chung (Sales A)',
    sourceChannel: 'online_web',
    ordersCount: 99,
    remainingDebtVnd: 999999999,
    active: true
  });
  platform.setDoc('ops_customer_sales_links/pilot__CUS_SHARED__salesb_timestravel_vn', {
    linkId: 'pilot__CUS_SHARED__salesb_timestravel_vn',
    dataEnv: 'pilot',
    customerId: 'CUS_SHARED',
    salesEmail: 'salesb@timestravel.vn',
    salesName: 'Sales B',
    aliasName: 'Chi Chung (Sales B)',
    sourceChannel: 'online_web',
    ordersCount: 88,
    remainingDebtVnd: 888888888,
    active: true
  });

  // 3 orders for Sales A (total 30M, received 10M -> 20M debt, 6M profit)
  for (let i = 1; i <= 3; i++) {
    platform.setDoc(`ops_orders/TIMESBK_A${i}`, {
      orderCode: `TIMESBK_A${i}`,
      dataEnv: 'pilot',
      customerId: 'CUS_SHARED',
      salesEmail: 'salesa@timestravel.vn',
      salesName: 'Sales A',
      status: 'confirmed',
      bookingDate: `2027-03-0${i}`,
      totalReceivable: 10000000,
      actualReceived: i === 1 ? 10000000 : 0,
      totalNet: 8000000,
      orderProfit: 2000000,
      hasCompleteNet: true,
      crmCashEvents: i === 1 ? [{ id: 'PT_A1', type: 'RECEIPT', date: '2027-03-01', amountVnd: 10000000 }] : [],
      createdAt: `2027-03-0${i}T01:00:00Z`
    });
  }

  // 2 orders for Sales B (total 20M, received 15M -> 5M debt, 4M profit)
  platform.setDoc('ops_orders/TIMESBK_B1', {
    orderCode: 'TIMESBK_B1',
    dataEnv: 'pilot',
    customerId: 'CUS_SHARED',
    salesEmail: 'salesb@timestravel.vn',
    salesName: 'Sales B',
    status: 'confirmed',
    bookingDate: '2027-03-04',
    totalReceivable: 10000000,
    actualReceived: 10000000,
    totalNet: 8000000,
    orderProfit: 2000000,
    hasCompleteNet: true,
    crmCashEvents: [{ id: 'PT_B1', type: 'RECEIPT', date: '2027-03-04', amountVnd: 10000000 }],
    createdAt: '2027-03-04T01:00:00Z'
  });
  platform.setDoc('ops_orders/TIMESBK_B2', {
    orderCode: 'TIMESBK_B2',
    dataEnv: 'pilot',
    customerId: 'CUS_SHARED',
    salesEmail: 'salesb@timestravel.vn',
    salesName: 'Sales B',
    status: 'confirmed',
    bookingDate: '2027-03-05',
    totalReceivable: 10000000,
    actualReceived: 5000000,
    totalNet: 8000000,
    orderProfit: 2000000,
    hasCompleteNet: true,
    crmCashEvents: [{ id: 'PT_B2', type: 'RECEIPT', date: '2027-03-05', amountVnd: 5000000 }],
    createdAt: '2027-03-05T01:00:00Z'
  });

  // 1) Founder (BW): sees all 5 orders, 50M rev, 25M rec, 25M debt, 10M profit (List === Detail)
  const fList = await (await callCust(tokens.founder, { action: 'crm_list', limit: 'all' })).json();
  const fDet = await (await callCust(tokens.founder, { action: 'crm_detail', customerId: 'CUS_SHARED' })).json();
  assert.equal(fList.customers[0].validOrdersCount, 5);
  assert.equal(fList.customers[0].remainingDebtVnd, 25000000);
  assert.equal(fList.customers[0].completeNetProfitVnd, 10000000);
  assert.equal(fDet.orders.length, 5);
  assert.equal(fDet.debtSummary.remainingDebtVnd, 25000000);
  assert.equal(fDet.debtSummary.completeNetProfitVnd, 10000000);

  // 2) Sales A (BO): sees ONLY 3 orders, 30M rev, 20M debt, 6M profit; ZERO Sales B orders!
  const aList = await (await callCust(tokens.salesA, { action: 'crm_list', limit: 'all' })).json();
  const aDet = await (await callCust(tokens.salesA, { action: 'crm_detail', customerId: 'CUS_SHARED' })).json();
  assert.equal(aList.customers[0].validOrdersCount, 3);
  assert.equal(aList.customers[0].remainingDebtVnd, 20000000);
  assert.equal(aList.customers[0].completeNetProfitVnd, 6000000);
  assert.equal(aDet.orders.length, 3);
  assert.equal(aDet.orders.some((o) => o.orderCode.startsWith('TIMESBK_B')), false, 'ZERO cross-Sales leak for Sales A');
  assert.equal(aDet.debtSummary.remainingDebtVnd, 20000000);
  assert.equal(aDet.debtSummary.completeNetProfitVnd, 6000000);

  // 3) Sales B (BO): sees ONLY 2 orders, 20M rev, 5M debt, 4M profit; ZERO Sales A orders!
  const bList = await (await callCust(tokens.salesB, { action: 'crm_list', limit: 'all' })).json();
  const bDet = await (await callCust(tokens.salesB, { action: 'crm_detail', customerId: 'CUS_SHARED' })).json();
  assert.equal(bList.customers[0].validOrdersCount, 2);
  assert.equal(bList.customers[0].remainingDebtVnd, 5000000);
  assert.equal(bList.customers[0].completeNetProfitVnd, 4000000);
  assert.equal(bDet.orders.length, 2);
  assert.equal(bDet.orders.some((o) => o.orderCode.startsWith('TIMESBK_A')), false, 'ZERO cross-Sales leak for Sales B');
  assert.equal(bDet.debtSummary.remainingDebtVnd, 5000000);
  assert.equal(bDet.debtSummary.completeNetProfitVnd, 4000000);

  // 4) Lan Anh (BP): read-only company view (5 orders, 0 Firestore writes) + 403 on write/export/backfill!
  const writesBeforeBp = platform.writeLog.length;
  const laList = await (await callCust(tokens.lanAnhBp, { action: 'crm_list', limit: 'all' })).json();
  const laDet = await (await callCust(tokens.lanAnhBp, { action: 'crm_detail', customerId: 'CUS_SHARED' })).json();
  assert.equal(laList.customers[0].validOrdersCount, 5);
  assert.equal(laDet.orders.length, 5);
  assert.equal(platform.writeLog.length, writesBeforeBp, 'BP read-only actor MUST perform 0 Firestore writes');
  assert.equal((await callCust(tokens.lanAnhBp, { action: 'create_crm_customer', aliasName: 'Test', phone: '0901112223' })).status, 403);
  assert.equal((await callCust(tokens.lanAnhBp, { action: 'crm_update_profile', customerId: 'CUS_SHARED', patch: { notes: 'x' } })).status, 403);
  assert.equal((await callCust(tokens.lanAnhBp, { action: 'crm_founder_monthly_report', year: 2027, month: 3 })).status, 403);
  assert.equal((await callCust(tokens.lanAnhBp, { action: 'backfill_crm_live', dryRun: true })).status, 403);

  // 5) Manager with BO=BP=BW=false MUST get 403 CRM_FORBIDDEN (no auto-grant by job title!)
  assert.equal((await callCust(tokens.noFlagMgr, { action: 'crm_list' })).status, 403);
});

test('TC06 [Backfill Code Uniqueness]: multi-CTV single-tx allocation never collides C0002 & self-heals duplicate profileCodes', async () => {
  const { platform, tokens, callCust } = await setupHarness();
  platform.setDoc('ops_counters/pilot_PROFILE_C', {
    counterId: 'pilot_PROFILE_C',
    dataEnv: 'pilot',
    prefix: 'PROFILE_C',
    startNumber: 1,
    currentSeq: 1
  });
  platform.setDoc('ops_customers/CUS_COLL_1', {
    customerId: 'CUS_COLL_1',
    dataEnv: 'pilot',
    active: true,
    customerType: 'CTV',
    profileCode: 'C0002',
    customerCode: 'C0002',
    ctvCode: 'C0002',
    officialName: 'CTV Mot',
    ctvUid: 'uid_c1',
    createdAt: '2026-12-28T01:00:00Z'
  });
  platform.setDoc('ops_customers/CUS_COLL_2', {
    customerId: 'CUS_COLL_2',
    dataEnv: 'pilot',
    active: true,
    customerType: 'CTV',
    profileCode: 'C0002',
    customerCode: 'C0002',
    ctvCode: 'C0002',
    officialName: 'CTV Hai',
    ctvUid: 'uid_c2',
    createdAt: '2026-12-28T02:00:00Z'
  });
  platform.setDoc('ops_customers/CUS_COLL_3', {
    customerId: 'CUS_COLL_3',
    dataEnv: 'pilot',
    active: true,
    customerType: 'CTV',
    profileCode: 'C0002',
    customerCode: 'C0002',
    ctvCode: 'C0002',
    officialName: 'CTV Ba',
    ctvUid: 'uid_c3',
    createdAt: '2026-12-28T03:00:00Z'
  });
  for (const [uid, name] of [['uid_new_1', 'CTV Bon'], ['uid_new_2', 'CTV Nam'], ['uid_new_3', 'CTV Sau']]) {
    platform.setDoc(`portal_ctv_accounts/${uid}`, {
      uid,
      dataEnv: 'pilot',
      fullName: name,
      phone: '',
      approvalStatus: 'PENDING',
      active: true
    });
  }
  const res = await callCust(tokens.founder, { action: 'backfill_crm_live', dryRun: false, chunkSize: 15 });
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.ok, true);
  const custs = [];
  for (const k of platform.docs.keys()) {
    if (k.startsWith('ops_customers/')) custs.push(platform.getDoc(k));
  }
  assert.equal(custs.length, 6, '3 existing + 3 new CTVs');
  const codes = custs.map((c) => c.profileCode);
  assert.equal(new Set(codes).size, 6, `Every customer MUST have a strictly unique profileCode (got ${codes.join(', ')})`);
  assert.equal(platform.getDoc('ops_customers/CUS_COLL_1').profileCode, 'C0002', 'Earliest C0002 stays intact');
});

test('TC05 [Hygiene]: 0 Unicode Emoji & 0 External CDN across all 4 owned files', () => {
  const owned = [
    'functions/api/ops-customers.js',
    'functions/api/ops-reconcile.js',
    'src/views/ops/OpsCustomersView.js',
    'tests/v61141_t31_m08_m09_crm_truth.test.cjs'
  ];
  for (const rel of owned) {
    const src = fs.readFileSync(resolveRepo(rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `External CDN found in ${rel}`);
  }
});
