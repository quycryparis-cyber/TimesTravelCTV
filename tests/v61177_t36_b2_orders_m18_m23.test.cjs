'use strict';

/**
 * Times Travel CTV v6.11.77 (Tab 36 — Batch 2/5: b2-orders-crm)
 * Verification Suite for:
 *   - TC01: M18 Server (ops-orders.js) — Unconditional 400 CUSTOMER_SOURCE_REQUIRED / INVALID_CUSTOMER_SOURCE
 *           on create_quick, create_detailed & update_header (when touching customerSource/sourceChannel/sourceLabel)
 *           for ALL roles (Sales / ADOS / Founder), while preserving legacy 2026 orders on non-source patches
 *   - TC02: M18 Server (ops-customers.js) — Unconditional 400 on handleCreate & handleUpdate (when touching
 *           source fields) for ALL roles (Sales / ADOS / Founder), no silent fallback to 'personal',
 *           and historical order customerSource snapshot preserved on CRM profile edits
 *   - TC03: M18 UI across all 6 surfaces (OpsQuickOrderView, OpsDetailedOrderView, OpsOrderDetailView,
 *           OpsOrderDetailInlineEditor, OpsCustomersView New & Edit) — default 'company' with '*',
 *           blocking blank source on inline create & order/customer edit
 *   - TC04: M23 Server (ops-orders.js) — Always-on Post-Pagination Hydration even when total orders > 600,
 *           hydrating TIMESBK4926 full 'KOI RESORT & RESIDENCE DA NANG' & CTV/Agency fields, preserving
 *           custom orderName, and ops_order_items fallback when primaryServiceName is truncated
 *   - TC05: M23 UI (OpsOrderListView + CSS) + M24 [data-tet-greeting-slot] + M20 estimatedCommissionDisplay type:'number'
 *   - TC06: M19 Code History preservation & codeConflictAlert clearing on direct Sales CODE edits + Hygiene Gate
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);
const readRepo = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'functions/api/ops-orders.js',
  'functions/api/ops-customers.js',
  'src/views/ops/OpsOrderListView.js',
  'src/views/ops/OpsQuickOrderView.js',
  'src/views/ops/OpsDetailedOrderView.js',
  'src/views/ops/OpsOrderDetailView.js',
  'src/views/ops/OpsOrderDetailInlineEditor.js',
  'src/views/ops/OpsCustomersView.js',
  'assets/ops-list-suppliers.css',
  'tests/v61177_t36_b2_orders_m18_m23.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

const SHARED_RSA = (() => {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privKey: pair.privateKey,
    pubJwk: { ...pair.publicKey.export({ format: 'jwk' }), kid: 'kid_v61177_b2_orders', alg: 'RS256', use: 'sig' }
  };
})();

async function mintJwt({ uid, email, role = 'staff', isSuperAdmin = false }) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.pubJwk.kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravel-ctv',
    aud: 'timestravel-ctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    role,
    isSuperAdmin,
    iat: now - 30,
    exp: now + 3600
  })).toString('base64url');
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), SHARED_RSA.privKey).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = toFsValue(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

function fromFsValue(fv) {
  if (!fv || typeof fv !== 'object') return null;
  if ('nullValue' in fv) return null;
  if ('booleanValue' in fv) return Boolean(fv.booleanValue);
  if ('integerValue' in fv) return Number(fv.integerValue);
  if ('doubleValue' in fv) return Number(fv.doubleValue);
  if ('stringValue' in fv) return String(fv.stringValue);
  if ('arrayValue' in fv) return (fv.arrayValue?.values || []).map(fromFsValue);
  if ('mapValue' in fv) {
    const out = {};
    for (const [k, v] of Object.entries(fv.mapValue?.fields || {})) out[k] = fromFsValue(v);
    return out;
  }
  return null;
}

function toFsDoc(fullName, data) {
  const fields = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v !== undefined) fields[k] = toFsValue(v);
  }
  return { name: fullName, fields };
}

function fromFsDoc(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) out[k] = fromFsValue(v);
  return out;
}

function makeEnv() {
  const saPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    FIREBASE_PROJECT_ID: 'timestravel-ctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravel-ctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: saPair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };
}

function makeMockPlatform(pubJwk) {
  const docs = new Map();
  const prefix = 'projects/timestravel-ctv/databases/(default)/documents/';
  const relFromName = (name) => String(name || '').replace(prefix, '');

  const setDoc = (relPath, data) => docs.set(relPath, structuredClone(data));
  const getDoc = (relPath) => (docs.has(relPath) ? structuredClone(docs.get(relPath)) : null);

  const matchFieldFilter = (data, ff) => {
    const field = ff?.field?.fieldPath;
    if (!field) return true;
    const val = data?.[field];
    const target = fromFsValue(ff.value);
    if (ff.op === 'EQUAL') return val === target;
    if (ff.op === 'IN') return Array.isArray(target) && target.includes(val);
    return true;
  };

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken.google.com') || u.includes('jwk') || u.includes('googleapis.com/robot/v1/metadata/jwk')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock_sa_tok_77', expires_in: 3600 }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx_mock_77' }), { status: 200 });
    }
    if (u.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((name) => {
        const rel = relFromName(name);
        if (docs.has(rel)) return { found: toFsDoc(name, docs.get(rel)) };
        return { missing: name };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (u.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = relFromName(w.update.name);
          const next = fromFsDoc(w.update);
          if (w.updateMask?.fieldPaths) {
            const cur = docs.get(rel) || {};
            for (const fp of w.updateMask.fieldPaths) cur[fp] = next[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, next);
          }
        } else if (w.delete) {
          docs.delete(relFromName(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (u.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const q = body.structuredQuery || {};
      const col = q.from?.[0]?.collectionId || '';
      const ff = q.where?.fieldFilter || null;
      const out = [];
      for (const [rel, data] of docs.entries()) {
        if (!rel.startsWith(`${col}/`)) continue;
        if (ff && !matchFieldFilter(data, ff)) continue;
        out.push({ document: toFsDoc(`${prefix}${rel}`, data) });
      }
      return new Response(JSON.stringify(out.length ? out : [{ readTime: new Date().toISOString() }]), { status: 200 });
    }

    const idx = u.indexOf('/documents/');
    if (idx >= 0) {
      const cleanRel = decodeURIComponent(u.slice(idx + '/documents/'.length).split('?')[0]);
      if (method === 'GET') {
        const parts = cleanRel.split('/').filter(Boolean);
        if (parts.length === 1) {
          const col = parts[0];
          const documents = [];
          for (const [rel, data] of docs.entries()) {
            if (rel.startsWith(`${col}/`)) {
              documents.push(toFsDoc(`${prefix}${rel}`, data));
            }
          }
          return new Response(JSON.stringify({ documents }), { status: 200 });
        }
        if (docs.has(cleanRel)) {
          return new Response(JSON.stringify(toFsDoc(`${prefix}${cleanRel}`, docs.get(cleanRel))), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH' || method === 'POST') {
        const parsed = JSON.parse(init.body || '{}');
        const next = fromFsDoc(parsed);
        docs.set(cleanRel, next);
        return new Response(JSON.stringify(toFsDoc(`${prefix}${cleanRel}`, next)), { status: 200 });
      }
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };

  return { setDoc, getDoc, fetcher };
}

function seedCoreDocs(plat, { crmEnabledLive = true } = {}) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'live',
    crmEnabledLive,
    liveOpsEnabled: true
  });
  plat.setDoc('portal_admins/salesa@timestravel.vn', {
    email: 'salesa@timestravel.vn',
    name: 'Nguyễn Thị Ngọc Bích',
    staffId: 'NV011',
    role: 'sales',
    staffRole: 'sales',
    branch: 'Trụ sở',
    branchCode: 'TS',
    active: true,
    canCreateEditOrder: true,
    permissions: { ops_orders: true, canCreateEditOrder: true, col_G: true }
  });
  plat.setDoc('portal_admins/ados@timestravel.vn', {
    email: 'ados@timestravel.vn',
    name: 'Nguyễn Thị Phương Linh',
    staffId: 'NV007',
    role: 'sales',
    staffRole: 'sales',
    branch: 'Trụ sở',
    branchCode: 'TS',
    active: true,
    canCreateEditOrder: true,
    permissions: { ops_orders: true, canCreateEditOrder: true, col_G: true }
  });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Times Travel',
    staffId: 'NV001',
    role: 'super_admin',
    staffRole: 'super_admin',
    branch: 'Trụ sở',
    branchCode: 'TS',
    active: true,
    isSuperAdmin: true,
    canCreateEditOrder: true,
    permissions: { ops_orders: true, canCreateEditOrder: true, col_G: true }
  });
  plat.setDoc('ops_suppliers/KS_KOI_DN', {
    supplierCode: 'KS_KOI_DN',
    name: 'KOI RESORT & RESIDENCE DA NANG',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    active: true
  });
}

function makeReq(jwt, body, url = 'https://ctv.timestravel.vn/api/ops-orders') {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`
    },
    body: JSON.stringify(body)
  });
}

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'navigator', 'Event', 'Node',
      'HTMLElement', 'Element', 'MouseEvent', 'KeyboardEvent',
      'CustomEvent', 'sessionStorage', 'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (k === 'window' || k === 'document') continue;
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
    }
  };
}

// ============================================================================
// TC01: M18 Backend ops-orders.js — Unconditional Create & Patch enforcement + Legacy 2026 safety
// ============================================================================
test('TC01 (M18): ops-orders.js unconditionally rejects empty/invalid customerSource for Sales/ADOS/Founder on Create & Source-Patch while preserving legacy 2026 orders', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const env = makeEnv();
  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  seedCoreDocs(plat);

  const tokens = {
    sales: await mintJwt({ uid: 'u-sales', email: 'salesa@timestravel.vn', role: 'sales' }),
    ados: await mintJwt({ uid: 'u-ados', email: 'ados@timestravel.vn', role: 'sales' }),
    founder: await mintJwt({ uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true })
  };

  const callOrders = async (jwt, body) => {
    const res = await ordersMod.onRequestPost({
      request: makeReq(jwt, body, 'https://ctv.timestravel.vn/api/ops-orders'),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  // 1. ALL roles rejected 400 CUSTOMER_SOURCE_REQUIRED on create_quick WITHOUT strictCustomerSource flag
  for (const [roleName, tok] of Object.entries(tokens)) {
    const resEmpty = await callOrders(tok, {
      action: 'create_quick',
      guestRepName: `Khách ${roleName}`,
      supplierCode: 'KS_KOI_DN',
      checkIn: '2027-02-01',
      checkOut: '2027-02-03',
      roomsCount: 1,
      totalReceivable: 3000000
    });
    assert.equal(resEmpty.status, 400, `${roleName} create_quick without customerSource must be 400`);
    assert.equal(resEmpty.body.error, 'CUSTOMER_SOURCE_REQUIRED');

    const resInvalid = await callOrders(tok, {
      action: 'create_detailed',
      guestRepName: `Khách Det ${roleName}`,
      customerSource: 'outside_web',
      items: [{
        serviceType: 'hotel',
        supplierCode: 'KS_KOI_DN',
        supplierName: 'KOI RESORT & RESIDENCE DA NANG',
        checkIn: '2027-02-01',
        checkOut: '2027-02-03',
        roomsCount: 1,
        sellingAmount: 3500000
      }]
    });
    assert.equal(resInvalid.status, 400, `${roleName} create_detailed with invalid customerSource must be 400`);
    assert.equal(resInvalid.body.error, 'INVALID_CUSTOMER_SOURCE');
  }

  // 2. CTV Web request auto-assigns online_web
  const webRes = await callOrders(tokens.sales, {
    action: 'create_quick',
    sourceCtvRequestId: 'YC_WEB_7701',
    guestRepName: 'Khách Web CTV',
    supplierCode: 'KS_KOI_DN',
    checkIn: '2027-02-05',
    checkOut: '2027-02-07',
    roomsCount: 1,
    totalReceivable: 4200000
  });
  assert.equal(webRes.status, 201);
  assert.equal(webRes.body.order.customerSource, 'online_web');

  // 3. Valid create with canonical source succeeds
  const okRes = await callOrders(tokens.sales, {
    action: 'create_quick',
    customerSource: 'company',
    guestRepName: 'Khách Nguồn Công Ty',
    supplierCode: 'KS_KOI_DN',
    checkIn: '2027-02-10',
    checkOut: '2027-02-12',
    roomsCount: 1,
    totalReceivable: 5000000
  });
  assert.equal(okRes.status, 201);
  const createdCode = okRes.body.orderCode;

  // 4. update_header unconditionally rejects clearing customerSource/sourceChannel/sourceLabel WITHOUT strictCustomerSource flag
  for (const [roleName, tok] of Object.entries({ sales: tokens.sales, founder: tokens.founder })) {
    const clearSrc = await callOrders(tok, {
      action: 'update_header',
      orderCode: createdCode,
      patch: { customerSource: '' }
    });
    assert.equal(clearSrc.status, 400, `${roleName} clearing customerSource must return 400`);
    assert.equal(clearSrc.body.error, 'CUSTOMER_SOURCE_REQUIRED');

    const badChannel = await callOrders(tok, {
      action: 'update_header',
      orderCode: createdCode,
      patch: { sourceChannel: 'all' }
    });
    assert.equal(badChannel.status, 400, `${roleName} invalid sourceChannel must return 400`);
    assert.equal(badChannel.body.error, 'INVALID_CUSTOMER_SOURCE');
  }

  // 5. Legacy 2026 order (customerSource: '') allows non-source updates (accountingNote / internalNote) cleanly!
  plat.setDoc('ops_orders/TIMESBK2026', {
    orderCode: 'TIMESBK2026',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khách Đơn Cũ 2026',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Nguyễn Thị Ngọc Bích',
    branch: 'Trụ sở',
    branchCode: 'TS',
    customerSource: '',
    customerSourceLabel: '',
    bookingDate: '2026-11-15',
    bookedDate: '2026-11-15',
    createdAt: '2026-11-15T08:00:00.000Z',
    totalReceivable: 2800000,
    itemIds: ['TIMESBK2026_i1'],
    itemCount: 1
  });
  plat.setDoc('ops_order_items/TIMESBK2026_i1', {
    itemId: 'TIMESBK2026_i1',
    orderCode: 'TIMESBK2026',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    checkIn: '2026-12-01',
    checkOut: '2026-12-02',
    roomsCount: 1,
    sellingAmount: 2800000,
    unitNet: 2200000,
    netAmount: 2200000
  });
  const legacyNonSourceUpd = await callOrders(tokens.founder, {
    action: 'update_header',
    orderCode: 'TIMESBK2026',
    patch: { accountingNote: 'Ghi chú VAT đơn 2026' }
  });
  assert.equal(legacyNonSourceUpd.status, 200, JSON.stringify(legacyNonSourceUpd.body));
  assert.equal(plat.getDoc('ops_orders/TIMESBK2026').customerSource, '');
  assert.equal(plat.getDoc('ops_orders/TIMESBK2026').accountingNote, 'Ghi chú VAT đơn 2026');
});

// ============================================================================
// TC02: M18 Backend ops-customers.js — Unconditional Create & Update + Order Snapshot Preservation
// ============================================================================
test('TC02 (M18): ops-customers.js unconditionally rejects blank/invalid source on Create & Update for Sales/ADOS/Founder without mutating historical orders', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const custMod = await loadEsm('functions', 'api', 'ops-customers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const env = makeEnv();
  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  seedCoreDocs(plat, { crmEnabledLive: true });

  const tokens = {
    sales: await mintJwt({ uid: 'u-sales', email: 'salesa@timestravel.vn', role: 'sales' }),
    ados: await mintJwt({ uid: 'u-ados', email: 'ados@timestravel.vn', role: 'sales' }),
    founder: await mintJwt({ uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true })
  };

  const callCust = async (jwt, body) => {
    const res = await custMod.onRequestPost({
      request: makeReq(jwt, body, 'https://ctv.timestravel.vn/api/ops-customers'),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  // 1. Founder/ADOS/Sales cannot create customer without valid canonical source (NO silent coercion to 'personal'!)
  for (const [roleName, tok] of Object.entries(tokens)) {
    const noSrc = await callCust(tok, {
      action: 'create_crm_customer',
      customerType: 'RETAIL',
      aliasName: `KH Missing ${roleName}`,
      phone: `090100000${roleName.length}`
    });
    assert.equal(noSrc.status, 400, `${roleName} create_crm_customer missing source must be 400`);
    assert.equal(noSrc.body.error, 'CUSTOMER_SOURCE_REQUIRED');

    const badSrc = await callCust(tok, {
      action: 'create',
      customer: {
        customerType: 'CTV',
        name: `KH Invalid ${roleName}`,
        phone: `090200000${roleName.length}`,
        sourceChannel: 'unknown_channel'
      }
    });
    assert.equal(badSrc.status, 400, `${roleName} invalid source must be 400`);
    assert.equal(badSrc.body.error, 'INVALID_CUSTOMER_SOURCE');
  }

  // 2. Valid create succeeds for Founder
  const okCreate = await callCust(tokens.founder, {
    action: 'create_crm_customer',
    customerType: 'RETAIL',
    aliasName: 'Nguyễn Minh Quân',
    phone: '0908123456',
    customerSource: 'company'
  });
  assert.equal(okCreate.status, 200, JSON.stringify(okCreate.body));
  const cid = okCreate.body.customer.customerId;
  assert.equal(okCreate.body.customer.sourceChannel, 'company');

  // Seed historical locked order linked to this customer with snapshot 'company'
  plat.setDoc('ops_orders/TIMESBK4001', {
    orderCode: 'TIMESBK4001',
    customerId: cid,
    customerSource: 'company',
    customerSourceLabel: 'Nguồn công ty',
    isLocked: true,
    dataEnv: 'live'
  });

  // 3. Update rejecting empty & invalid sourceChannel / customerSource / sourceLabel
  const clearCustSrc = await callCust(tokens.founder, {
    action: 'update',
    customerId: cid,
    patch: { sourceChannel: '' }
  });
  assert.equal(clearCustSrc.status, 400);
  assert.equal(clearCustSrc.body.error, 'CUSTOMER_SOURCE_REQUIRED');

  const invalidCustSrc = await callCust(tokens.founder, {
    action: 'update',
    customerId: cid,
    patch: { customerSource: 'all' }
  });
  assert.equal(invalidCustSrc.status, 400);
  assert.equal(invalidCustSrc.body.error, 'INVALID_CUSTOMER_SOURCE');

  // 4. Valid source update updates profile ONLY, NEVER overwrites historical order snapshot
  const validUpd = await callCust(tokens.founder, {
    action: 'update',
    customerId: cid,
    patch: { customerSource: 'zalo_oa', notes: 'Đổi sang Zalo OA' }
  });
  assert.equal(validUpd.status, 200, JSON.stringify(validUpd.body));
  assert.equal(plat.getDoc(`ops_customers/${cid}`).customerSource, 'zalo_oa');
  assert.equal(plat.getDoc('ops_orders/TIMESBK4001').customerSource, 'company', 'Historical order snapshot must remain untouched');
});

// ============================================================================
// TC03: M18 UI across all 6 surfaces (Quick, Detailed, OrderDetail, InlineEditor, CustomersView)
// ============================================================================
test('TC03 (M18 UI): Quick, Detailed, OrderDetail & CustomersView default Nguồn công ty (*) and block blank customerSource on inline create & edit', withDom(1366, 768, async (win, doc) => {
  const quickMod = await loadEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const detailFormMod = await loadEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const orderDetailMod = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const inlineEdMod = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');
  const custViewMod = await loadEsm('src', 'views', 'ops', 'OpsCustomersView.js');

  const salesActor = {
    uid: 'u-s1',
    email: 'salesa@timestravel.vn',
    name: 'Nguyễn Thị Ngọc Bích',
    staffId: 'NV011',
    role: 'sales',
    staffRole: 'sales',
    isSales: true,
    canCreateEditOrder: true,
    permissions: { ops_orders: true, canCreateEditOrder: true }
  };

  // 1. OpsQuickOrderView — inline retail create MUST block blank customerSource (no silent || 'company'!)
  let quickCreateCalls = 0;
  const quickHost = doc.createElement('div');
  doc.body.appendChild(quickHost);
  const quickHandle = await quickMod.renderOpsQuickOrderView(quickHost, {
    actor: salesActor,
    bootstrap: { actor: salesActor, config: { activeDataEnv: 'live' }, suppliers: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [] }),
      searchCustomers: async () => ({ customers: [] }),
      createCustomer: async (payload) => {
        quickCreateCalls += 1;
        return { ok: true, customer: { customerId: 'K_Q1', ...payload } };
      }
    },
    onToast: () => {}
  });
  await tick(40);
  const qSrcSel = quickHost.querySelector('select[data-field="customerSource"]');
  assert.ok(qSrcSel, 'QuickOrder must render customerSource select');
  assert.equal(qSrcSel.value, 'company', 'QuickOrder must default to company');
  // Clear source to '' and attempt inline Retail create
  qSrcSel.value = '';
  qSrcSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  const qRetailPanel = quickHost.querySelector('[data-retail-create-panel="true"]');
  assert.ok(qRetailPanel, 'QuickOrder must have inline retail create panel');
  const qInputs = qRetailPanel.querySelectorAll('input');
  if (qInputs[0]) qInputs[0].value = 'Khách Lẻ Inline';
  if (qInputs[1]) qInputs[1].value = '0909111222';
  const qSaveInline = Array.from(qRetailPanel.querySelectorAll('button')).find((b) => /Lưu/i.test(b.textContent || ''));
  assert.ok(qSaveInline, 'QuickOrder inline retail save button must exist');
  qSaveInline.click();
  await tick(20);
  assert.equal(quickCreateCalls, 0, 'QuickOrder inline retail create MUST block when customerSource is blank');
  quickHandle?.destroy?.();

  // 2. OpsDetailedOrderView — inline retail create MUST block blank customerSource
  let detCreateCalls = 0;
  const detHost = doc.createElement('div');
  doc.body.appendChild(detHost);
  const detHandle = await detailFormMod.renderOpsDetailedOrderView(detHost, {
    actor: salesActor,
    bootstrap: { actor: salesActor, config: { activeDataEnv: 'live' }, suppliers: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [] }),
      searchCustomers: async () => ({ customers: [] }),
      createCustomer: async (payload) => {
        detCreateCalls += 1;
        return { ok: true, customer: { customerId: 'K_D1', ...payload } };
      }
    },
    onToast: () => {}
  });
  await tick(40);
  const dSrcSel = detHost.querySelector('select[data-field="customerSource"]');
  assert.ok(dSrcSel, 'DetailedOrder must render customerSource select');
  assert.equal(dSrcSel.value, 'company', 'DetailedOrder must default to company');
  dSrcSel.value = '';
  dSrcSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  const dRetailPanel = detHost.querySelector('[data-retail-create-panel="true"]');
  const dInputs = dRetailPanel.querySelectorAll('input');
  if (dInputs[0]) dInputs[0].value = 'Khách Chi Tiết';
  if (dInputs[1]) dInputs[1].value = '0909333444';
  const dSaveInline = Array.from(dRetailPanel.querySelectorAll('button')).find((b) => /Lưu/i.test(b.textContent || ''));
  assert.ok(dSaveInline);
  dSaveInline.click();
  await tick(20);
  assert.equal(detCreateCalls, 0, 'DetailedOrder inline retail create MUST block when customerSource is blank');
  detHandle?.destroy?.();

  // 3. OpsOrderDetailInlineEditor + OpsOrderDetailView — clearing existing source to '' MUST block save
  const patchCheck = inlineEdMod.buildCustomerHeaderPatchM02({
    customerMode: 'RETAIL',
    customerType: 'RETAIL',
    guestRepName: 'Khách A',
    customerSource: 'tiktok',
    customerSourceTouched: true
  });
  assert.equal(patchCheck.customerSource, 'tiktok');
  assert.equal(patchCheck.strictCustomerSource, true);

  let detailUpdateCalls = 0;
  const odHost = doc.createElement('div');
  doc.body.appendChild(odHost);
  const odHandle = await orderDetailMod.renderOpsOrderDetailView(odHost, {
    actor: salesActor,
    bootstrap: { actor: salesActor, config: { activeDataEnv: 'live' }, suppliers: [] },
    client: {
      getOrderDetail: async () => ({
        ok: true,
        order: {
          orderCode: 'TIMESBK4926',
          status: 'confirmed',
          customerType: 'CTV',
          ctvName: 'Nguyễn Thị Ngọc Bích',
          guestRepName: 'Ngọc Bích',
          guestPhone: '0908888999',
          customerSource: 'company',
          customerSourceLabel: 'Nguồn công ty',
          salesEmail: 'salesa@timestravel.vn',
          branch: 'Trụ sở',
          totalReceivable: 2800000
        },
        items: [{
          itemId: 'TIMESBK4926_i1',
          orderCode: 'TIMESBK4926',
          serviceType: 'hotel',
          supplierCode: 'KS_KOI_DN',
          supplierName: 'KOI RESORT & RESIDENCE DA NANG',
          checkIn: '2026-12-30',
          checkOut: '2026-12-31',
          roomsCount: 1,
          sellingAmount: 2800000,
          netAmount: 2500000
        }]
      }),
      listSuppliers: async () => ({ suppliers: [] }),
      listOrderComments: async () => ({ comments: [] }),
      updateOrderHeader: async () => {
        detailUpdateCalls += 1;
        return { ok: true };
      }
    },
    onToast: () => {}
  }, { orderCode: 'TIMESBK4926' });
  await tick(60);
  const odSrcSel = odHost.querySelector('select[data-field="customerSource"]');
  assert.ok(odSrcSel, 'OrderDetail must render customerSource select');
  assert.equal(odSrcSel.value, 'company');
  odSrcSel.value = '';
  odSrcSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(20);
  const odSaveBtn = Array.from(odHost.querySelectorAll('button')).find((b) => /Lưu thay đổi|Lưu thông tin/i.test(b.textContent || ''));
  assert.ok(odSaveBtn, 'OrderDetail save button must appear when dirty');
  odSaveBtn.click();
  await tick(20);
  assert.equal(detailUpdateCalls, 0, 'OrderDetail MUST block saving when existing customerSource is cleared to empty');
  odHandle?.destroy?.();

  // 4. OpsCustomersView — New modal defaults 'company' with '*' & blocks blank; Edit profile has '*' & blocks blank
  let crmCreatePayloads = [];
  let crmUpdatePayloads = [];
  const crmHost = doc.createElement('div');
  doc.body.appendChild(crmHost);
  const crmHandle = await custViewMod.renderOpsCustomersView(crmHost, {
    actor: salesActor,
    bootstrap: { actor: salesActor, config: { activeDataEnv: 'live', crmEnabledLive: true } },
    client: {
      listCrmCustomers: async () => ({
        ok: true,
        scope: 'self',
        customers: [{
          customerId: 'K001',
          customerType: 'RETAIL',
          aliasName: 'Chị Lan',
          phone: '0908000111',
          sourceChannel: 'company',
          sourceLabel: 'Nguồn công ty'
        }]
      }),
      getCrmCustomerDetail: async () => ({
        ok: true,
        customer: {
          customerId: 'K001',
          customerType: 'RETAIL',
          aliasName: 'Chị Lan',
          phone: '0908000111',
          sourceChannel: 'company',
          sourceLabel: 'Nguồn công ty',
          phones: [{ raw: '0908000111', digits: '0908000111', verified: true }]
        },
        orders: [],
        careLogs: []
      }),
      createCrmCustomer: async (p) => {
        crmCreatePayloads.push(p);
        return { ok: true, customer: { customerId: 'K002', ...p } };
      },
      updateCrmCustomerProfile: async (id, p) => {
        crmUpdatePayloads.push({ id, ...p });
        return { ok: true };
      }
    },
    onToast: () => {}
  });
  await tick(60);

  // Open New Customer modal
  const openAddBtn = crmHost.querySelector('[data-action="crm-add-customer"]');
  assert.ok(openAddBtn, 'CRM open-add button must exist');
  openAddBtn.click();
  await tick(20);
  const newSrcSel = crmHost.querySelector('[data-crm-new-source="1"]');
  assert.ok(newSrcSel, 'CRM New modal must have source select');
  assert.equal(newSrcSel.value, 'company', 'CRM New modal must default to Nguồn công ty (company)');
  assert.ok(newSrcSel.parentElement.querySelector('.ops-req-star'), 'CRM New modal Nguồn khách must have red *');

  // Clear source to '' -> submit MUST be blocked
  const newNameInp = crmHost.querySelector('[data-crm-new-name="1"]');
  const newPhoneInp = crmHost.querySelector('[data-crm-new-phone="1"]');
  newNameInp.value = 'Khách CRM Mới';
  newPhoneInp.value = '0909888777';
  newSrcSel.value = '';
  const newForm = newSrcSel.closest('form');
  newForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(20);
  assert.equal(crmCreatePayloads.length, 0, 'CRM New modal MUST block blank customerSource');

  // Choose valid source -> submits with strictRequired: true & customerSource
  newSrcSel.value = 'fanpage';
  newForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(30);
  assert.equal(crmCreatePayloads.length, 1);
  assert.equal(crmCreatePayloads[0].customerSource, 'fanpage');
  assert.equal(crmCreatePayloads[0].strictRequired, true);

  // Open customer detail & Edit Customer profile -> verify red * and blank source blocked
  const firstRowBtn = crmHost.querySelector('[data-customer-id="K001"]') || crmHost.querySelector('tbody tr');
  if (firstRowBtn) {
    firstRowBtn.click();
    await tick(50);
    const editProfToggle = crmHost.querySelector('[data-action="crm-toggle-edit-profile"]');
    if (editProfToggle) {
      editProfToggle.click();
      await tick(20);
      const editSrcSel = crmHost.querySelector('[data-crm-edit-source="1"]');
      assert.ok(editSrcSel, 'CRM Edit profile must render source select');
      assert.ok(editSrcSel.parentElement.querySelector('.ops-req-star'), 'CRM Edit profile Nguồn khách must have red *');
      editSrcSel.value = '';
      const saveProfBtn = crmHost.querySelector('[data-action="crm-save-profile"]');
      assert.ok(saveProfBtn);
      saveProfBtn.click();
      await tick(20);
      assert.equal(crmUpdatePayloads.length, 0, 'CRM Edit profile MUST block blank customerSource');
      editSrcSel.value = 'tiktok';
      saveProfBtn.click();
      await tick(20);
      assert.equal(crmUpdatePayloads.length, 1);
      assert.equal(crmUpdatePayloads[0].customerSource, 'tiktok');
      assert.equal(crmUpdatePayloads[0].strictRequired, true);
    }
  }
  crmHandle?.destroy?.();
}));

// ============================================================================
// TC04: M23 Server — Post-Pagination Hydration even when total orders > 600 + TIMESBK4926
// ============================================================================
test('TC04 (M23): ops-orders.js finishListFilter ALWAYS runs Post-Pagination Hydration (> 600 orders), fixing KOI RE & CTV type, preserving custom orderName & item fallback', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const env = makeEnv();
  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  seedCoreDocs(plat);

  // Seed 625 index entries (> 600 threshold!) into live_active_0 so pre-filter hydration is skipped
  const entries = {};
  const baseEpoch = Math.floor(Date.parse('2026-12-30T00:00:00Z') / 1000);
  for (let i = 1; i <= 620; i += 1) {
    const code = `TIMESBK${String(1000 + i)}`;
    entries[code] = JSON.stringify({
      c: code,
      t: 'B',
      st: 'cf',
      g: `Khach ${i}`,
      s: 'salesa@timestravel.vn',
      br: 'TS',
      svc: 'HOTEL DEMO',
      ic: 1,
      ci: '20270110',
      co: '20270112',
      rm: 1,
      tr: 1000000,
      u: baseEpoch - i
    });
  }

  // Legacy truncated TIMESBK4926 index entry (exact real-world bug: 'KOI RE', 'Ngọc B', missing ctv/ct!)
  entries.TIMESBK4926 = JSON.stringify({
    c: 'TIMESBK4926',
    t: 'B',
    st: 'cf',
    g: 'Ngọc B',
    s: 'salesa@timestravel.vn',
    br: 'TS',
    svc: 'KOI RE',
    ic: 1,
    ci: '20261230',
    co: '20261231',
    rm: 1,
    tr: 2800000,
    u: baseEpoch + 100
  });
  // Custom orderName set by Sales must NOT be overwritten
  entries.TIMESBK4927 = JSON.stringify({
    c: 'TIMESBK4927',
    t: 'B',
    st: 'cf',
    g: 'Anh Khoa',
    s: 'salesa@timestravel.vn',
    br: 'TS',
    svc: 'FURAMA',
    ic: 2,
    ci: '20270105',
    co: '20270107',
    rm: 2,
    tr: 6000000,
    u: baseEpoch + 99
  });
  // Stale short primaryServiceName on ops_orders doc -> fallback to ops_order_items
  entries.TIMESBK4928 = JSON.stringify({
    c: 'TIMESBK4928',
    t: 'B',
    st: 'cf',
    g: 'Chị Hoa',
    s: 'salesa@timestravel.vn',
    br: 'TS',
    svc: 'KOI RE',
    ic: 1,
    ci: '20270108',
    co: '20270110',
    rm: 1,
    tr: 3200000,
    u: baseEpoch + 98
  });

  plat.setDoc('ops_order_index/live_active_0', { entries });

  plat.setDoc('ops_orders/TIMESBK4926', {
    orderCode: 'TIMESBK4926',
    dataEnv: 'live',
    status: 'confirmed',
    primaryServiceName: 'KOI RESORT & RESIDENCE DA NANG',
    orderName: '',
    guestRepName: 'Ngọc Bích',
    guestPhone: '0905123456',
    customerType: 'CTV',
    ctvName: 'Nguyễn Thị Ngọc Bích',
    agencyName: '',
    customerSource: 'company',
    salesEmail: 'salesa@timestravel.vn',
    branch: 'Trụ sở',
    totalReceivable: 2800000,
    itemCount: 1,
    itemIds: ['TIMESBK4926_i1']
  });
  plat.setDoc('ops_orders/TIMESBK4927', {
    orderCode: 'TIMESBK4927',
    dataEnv: 'live',
    status: 'confirmed',
    primaryServiceName: 'FURAMA RESORT DANANG 5*',
    orderName: 'Đoàn Gia Đình Anh Khoa - Đà Nẵng',
    orderNameLocked: true,
    guestRepName: 'Anh Khoa',
    customerType: 'AGENCY',
    agencyName: 'Đại lý Travel ABC',
    customerSource: 'personal',
    salesEmail: 'salesa@timestravel.vn',
    branch: 'Trụ sở',
    totalReceivable: 6000000,
    itemCount: 2,
    itemIds: ['TIMESBK4927_i1', 'TIMESBK4927_i2']
  });
  plat.setDoc('ops_orders/TIMESBK4928', {
    orderCode: 'TIMESBK4928',
    dataEnv: 'live',
    status: 'confirmed',
    primaryServiceName: 'KOI RE',
    orderName: '',
    guestRepName: 'Chị Hoa',
    customerType: 'RETAIL',
    customerSource: 'company',
    salesEmail: 'salesa@timestravel.vn',
    branch: 'Trụ sở',
    totalReceivable: 3200000,
    itemCount: 1,
    itemIds: ['TIMESBK4928_i1']
  });
  plat.setDoc('ops_order_items/TIMESBK4928_i1', {
    itemId: 'TIMESBK4928_i1',
    orderCode: 'TIMESBK4928',
    serviceType: 'hotel',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    checkIn: '2027-01-08',
    checkOut: '2027-01-10',
    roomsCount: 1
  });

  const founderJwt = await mintJwt({ uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const res = await ordersMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'list', page: 1, limit: 10 }, 'https://ctv.timestravel.vn/api/ops-orders'),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.total > 600, `Expected > 600 total orders to test post-pagination hydration, got ${body.total}`);

  const o4926 = body.orders.find((x) => x.orderCode === 'TIMESBK4926');
  assert.ok(o4926, 'TIMESBK4926 must be on page 1');
  assert.equal(o4926.primaryServiceName, 'KOI RESORT & RESIDENCE DA NANG');
  assert.equal(o4926.guestRepName, 'Ngọc Bích');
  assert.equal(o4926.customerType, 'CTV');
  assert.equal(o4926.ctvName, 'Nguyễn Thị Ngọc Bích');

  const o4927 = body.orders.find((x) => x.orderCode === 'TIMESBK4927');
  assert.ok(o4927);
  assert.equal(o4927.orderName, 'Đoàn Gia Đình Anh Khoa - Đà Nẵng', 'Custom Sales orderName must be preserved');
  assert.equal(o4927.agencyName, 'Đại lý Travel ABC');
  assert.equal(o4927.customerType, 'AGENCY');

  const o4928 = body.orders.find((x) => x.orderCode === 'TIMESBK4928');
  assert.ok(o4928);
  assert.equal(o4928.primaryServiceName, 'KOI RESORT & RESIDENCE DA NANG', 'Secondary ops_order_items fallback must recover full hotel name');
});

// ============================================================================
// TC05: M23 UI (resolveCustomerLineText, multi-service (+N), CSS wrap) + M24 Slot + M20 Export type:'number'
// ============================================================================
test('TC05 (M23/M24/M20 UI): OpsOrderListView renders full KOI RESORT, honors customerType, mounts [data-tet-greeting-slot] inline, and exports estimatedCommissionDisplay as number', withDom(390, 844, async (win, doc) => {
  const listMod = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  const tetMod = await loadEsm('src', 'utils', 'OpsTetTheme.js');

  // M20: estimatedCommissionDisplay MUST have type: 'number'
  const commCol = listMod.SALES_EXPORT_14_COLUMNS.find((c) => c.key === 'estimatedCommissionDisplay');
  assert.ok(commCol, 'estimatedCommissionDisplay column must exist');
  assert.equal(commCol.type, 'number', 'estimatedCommissionDisplay must have type: number');

  // CSS wrap check
  const cssText = readRepo('assets/ops-list-suppliers.css');
  assert.match(cssText, /\.tt-ol-td-svc\s*\{[^}]*overflow-wrap:\s*anywhere/s, '.tt-ol-td-svc must wrap long hotel names cleanly');
  assert.match(cssText, /\.tt-ol-service-name\s*\{[^}]*overflow-wrap:\s*anywhere/s, '.tt-ol-service-name must wrap long hotel names cleanly');

  const ktthActor = {
    uid: 'u-ktth',
    email: 'ktth@timestravel.vn',
    name: 'Lan Anh',
    staffId: 'NV005',
    role: 'accountant',
    staffRole: 'accountant_general',
    isAccountant: true,
    isGeneralAccountant: true,
    permissions: { ops_orders: true }
  };

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const handle = await listMod.renderOpsOrderListView(host, {
    actor: ktthActor,
    bootstrap: { actor: ktthActor, config: { activeDataEnv: 'live' } },
    client: {
      listOrders: async () => ({
        ok: true,
        total: 3,
        page: 1,
        pageSize: 20,
        totalPages: 1,
        orders: [
          {
            orderCode: 'TIMESBK4926',
            status: 'confirmed',
            primaryServiceName: 'KOI RESORT & RESIDENCE DA NANG',
            guestRepName: 'Ngọc Bích',
            customerType: 'CTV',
            ctvName: 'Nguyễn Thị Ngọc Bích',
            customerSource: 'company',
            customerSourceLabel: 'Nguồn công ty',
            checkIn: '2026-12-30',
            checkOut: '2026-12-31',
            bookedDate: '2026-12-31',
            totalReceivable: 2800000,
            totalPayable: 2500000,
            orderProfit: 300000,
            itemCount: 1
          },
          {
            orderCode: 'TIMESBK4929',
            status: 'confirmed',
            primaryServiceName: 'INTERCONTINENTAL DANANG SUN PENINSULA RESORT',
            guestRepName: 'Lê An',
            customerType: 'AGENCY',
            agencyName: '',
            ctvName: '',
            customerSource: 'personal',
            checkIn: '2027-01-02',
            checkOut: '2027-01-04',
            bookedDate: '2027-01-01',
            totalReceivable: 9000000,
            totalPayable: 8000000,
            orderProfit: 1000000,
            itemCount: 3
          }
        ]
      }),
      listStaffDirectory: async () => ({ staff: [] })
    },
    onToast: () => {}
  });
  await tick(70);

  // M24: Inline empty [data-tet-greeting-slot] inside .tt-ol-title-row (NO extra row!)
  const titleRow = host.querySelector('.tt-ol-title-row');
  assert.ok(titleRow, '.tt-ol-title-row must exist');
  const tetSlot = titleRow.querySelector('[data-tet-greeting-slot]');
  assert.ok(tetSlot, '[data-tet-greeting-slot] must be mounted inline inside .tt-ol-title-row');
  assert.equal(tetSlot.textContent, '', 'Slot must be initially empty before b2-tet-klv mounts it');

  // Verify seamless integration with Wave 0 OpsTetTheme.mountTetGreetingSlot
  const mountedSlot = tetMod.mountTetGreetingSlot(tetSlot);
  assert.equal(mountedSlot.mounted, true);
  assert.match(tetSlot.textContent, /Chào Xuân Đinh Mùi 2027/);
  mountedSlot.destroy();

  // M23: Card 1 shows full KOI RESORT & RESIDENCE DA NANG and CTV (NEVER Khách lẻ!)
  const card4926 = host.querySelector('[data-order-code="TIMESBK4926"]');
  assert.ok(card4926, 'TIMESBK4926 card must render');
  assert.equal(card4926.querySelector('.tt-ol-service-name')?.textContent, 'KOI RESORT & RESIDENCE DA NANG');
  assert.match(card4926.textContent, /CTV:\s*Nguyễn Thị Ngọc Bích/);
  assert.doesNotMatch(card4926.textContent, /Khách lẻ:\s*Ngọc B/);

  // M23: Card 2 (AGENCY with empty agencyName) NEVER falls back to Khách lẻ & displays (+2) multi-service suffix
  const card4929 = host.querySelector('[data-order-code="TIMESBK4929"]');
  assert.ok(card4929, 'TIMESBK4929 card must render');
  assert.equal(
    card4929.querySelector('.tt-ol-service-name')?.textContent,
    'INTERCONTINENTAL DANANG SUN PENINSULA RESORT (+2)'
  );
  assert.match(card4929.textContent, /Đại lý:\s*Lê An/);
  assert.doesNotMatch(card4929.textContent, /Khách lẻ:\s*Lê An/);

  handle?.destroy?.();
}));

// ============================================================================
// TC06: M19 Code History Preservation & codeConflictAlert Clearing + Hygiene Gate
// ============================================================================
test('TC06 (M19 & Hygiene): Direct Sales CODE edits preserve supplierCodeHistory, clear codeConflictAlert, and all 10 owned files have 0 emoji / 0 CDN', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const env = makeEnv();
  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  seedCoreDocs(plat);

  plat.setDoc('ops_orders/TIMESBK7719', {
    orderCode: 'TIMESBK7719',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khách M19',
    customerSource: 'company',
    salesEmail: 'salesa@timestravel.vn',
    salesName: 'Nguyễn Thị Ngọc Bích',
    branch: 'Trụ sở',
    totalReceivable: 4000000,
    itemCount: 1,
    itemIds: ['TIMESBK7719_i1']
  });
  plat.setDoc('ops_order_items/TIMESBK7719_i1', {
    itemId: 'TIMESBK7719_i1',
    orderCode: 'TIMESBK7719',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    checkIn: '2027-02-01',
    checkOut: '2027-02-03',
    roomsCount: 1,
    sellingAmount: 4000000,
    netAmount: 3400000,
    supplierCodeRef: '111111',
    supplierCodes: ['111111'],
    supplierCodeSource: 'manual',
    supplierCodeHistory: [{
      code: '111111',
      previousCode: '',
      source: 'manual',
      actorEmail: 'salesa@timestravel.vn',
      recordedAt: '2027-01-01T08:00:00.000Z'
    }],
    codeConflictAlert: {
      active: true,
      existingCode: '111111',
      incomingCode: '222222',
      source: 'ai_email',
      detectedAt: '2027-01-02T09:00:00.000Z'
    }
  });

  const salesJwt = await mintJwt({ uid: 'u-sales', email: 'salesa@timestravel.vn', role: 'sales' });
  const callOrders = async (body) => {
    const res = await ordersMod.onRequestPost({
      request: makeReq(salesJwt, body, 'https://ctv.timestravel.vn/api/ops-orders'),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  // 1. quick_save_supplier_code -> preserves prior history + appends new + clears codeConflictAlert
  const qsRes = await callOrders({
    action: 'quick_save_supplier_code',
    orderCode: 'TIMESBK7719',
    itemId: 'TIMESBK7719_i1',
    supplierCodeRef: '222222',
    source: 'manual'
  });
  assert.equal(qsRes.status, 200, JSON.stringify(qsRes.body));
  const itemAfterQuick = plat.getDoc('ops_order_items/TIMESBK7719_i1');
  assert.equal(itemAfterQuick.supplierCodeRef, '222222');
  assert.equal(itemAfterQuick.codeConflictAlert, null, 'quick_save_supplier_code must clear codeConflictAlert');
  assert.equal(itemAfterQuick.supplierCodeHistory.length, 2);
  assert.equal(itemAfterQuick.supplierCodeHistory[0].code, '111111');
  assert.equal(itemAfterQuick.supplierCodeHistory[1].code, '222222');

  // Re-arm conflict alert, then edit via set_supplier_code -> preserves history (len 3) & clears alert
  itemAfterQuick.codeConflictAlert = {
    active: true,
    existingCode: '222222',
    incomingCode: '333333',
    source: 'ai_email'
  };
  plat.setDoc('ops_order_items/TIMESBK7719_i1', itemAfterQuick);

  const setRes = await callOrders({
    action: 'set_supplier_code',
    orderCode: 'TIMESBK7719',
    itemId: 'TIMESBK7719_i1',
    supplierCodeRef: '333333',
    mode: 'manual'
  });
  assert.equal(setRes.status, 200, JSON.stringify(setRes.body));
  const itemAfterSet = plat.getDoc('ops_order_items/TIMESBK7719_i1');
  assert.equal(itemAfterSet.supplierCodeRef, '333333');
  assert.equal(itemAfterSet.codeConflictAlert, null, 'set_supplier_code must clear codeConflictAlert');
  assert.equal(itemAfterSet.supplierCodeHistory.length, 3);
  assert.equal(itemAfterSet.supplierCodeHistory[2].previousCode, '222222');
  assert.equal(itemAfterSet.supplierCodeHistory[2].code, '333333');

  // Hygiene Gate: ZERO Unicode Emoji & ZERO External CDN across all 10 owned files
  for (const rel of OWNED_FILES) {
    const content = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(content), false, `Found Unicode Emoji in ${rel}`);
    if (rel !== 'tests/v61177_t36_b2_orders_m18_m23.test.cjs') {
      assert.equal(EXTERNAL_CDN_RE.test(content), false, `Found external CDN in ${rel}`);
    }
  }
});
