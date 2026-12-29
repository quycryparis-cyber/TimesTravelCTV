'use strict';

/**
 * Times Travel CTV v6.11.51 (Thẻ 33 — Wave 1 w1-b1-vat-api)
 * Comprehensive API tests for M03, M04, M05:
 *   1. Hygiene: 0 Emoji Unicode, 0 external CDN URLs in owned files
 *   2. M03 lookup_mst: 10 & 10-3 branch codes, standard UA, retry 1x, esgoo.net fallback,
 *      Firestore ops_mst_cache TTL 30 days (verified_gdt only), clear reason/message/upstreamStatus/provider
 *   3. M04 submit_request/update_request: blocks requestedInvoiceAmount > currentOrderTotalReceivable,
 *      independent of order.isLocked, locked separately on processing/issued, resubmittedAfterReturn=true from returned
 *   4. M05 confirm_vat_issued: 1-click (0 invoiceNumber/date/PDF required), Sales & retail (requestedBySales=false),
 *      idempotent double-click (1 deterministic bell notification), ops_orders.invoiceStatus='issued', RBAC 403
 *   5. M05 workflow actions: update_internal_deadline, check_diff_reason, remind_sales (web bell ONLY, 0 email)
 *   6. M05 CRUD ops_tax_input_invoices & list/upsert_tax_output_invoices (col_BK/Founder OK, accountant_payment 403)
 *   7. M05 3 Excel exports (col_BK=true & col_AS=false OK, <=20 subrequests, 0 NET/NCC/Profit/Commission, OWASP safe)
 *   8. M05 Tax Dashboard (ops-reports.js role_dashboard_v696 & tax_dashboard_overview): 4 kpiCards, priorityToday,
 *      orderReconciliation, deepStripRestrictedFieldsForTaxAccountant 0 sensitive keys
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|stackpath\.bootstrapcdn\.com)/i;
const FORBIDDEN_TAX_KEY_RE = /(?:totalNet|unitNet|netCost|actualPaid|totalPayable|supplierPaid|orderProfit|commission|paymentSchedules|creditOffset|uncReminders|fundLedgers|crmCustomer|rawBankTransactions|bankStatement)/i;

// Valid GDT MST: 0100109106 (0*31+1*29+0*23+0*19+1*17+0*13+9*7+1*5+0*3 = 114, 114%11=4, 10-4=6)
const VALID_MST_10 = '0100109106';
const VALID_MST_BRANCH = '0100109106-001';
const VALID_MST_2 = '0109876550'; // Check below dynamically

function makeValidVnMst(prefix9) {
  const w = [31, 29, 23, 19, 17, 13, 7, 5, 3];
  const s = prefix9.split('').reduce((acc, ch, idx) => acc + Number(ch) * w[idx], 0);
  const d = 10 - (s % 11);
  assert.ok(d >= 0 && d <= 9, `Invalid prefix9 ${prefix9}, got check digit ${d}`);
  return `${prefix9}${d}`;
}

const VALID_MST_ALT = makeValidVnMst('010987655');

const { privateKey: TEST_PRIV_KEY, publicKey: TEST_PUB_KEY } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KID = 'v61151-t33-b1-vat-kid';
const TEST_JWK = { ...TEST_PUB_KEY.export({ format: 'jwk' }), kid: TEST_KID, alg: 'RS256', use: 'sig' };
const TEST_SA_PRIV_PEM = TEST_PRIV_KEY.export({ type: 'pkcs8', format: 'pem' });

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signTestJwt({ uid = 'u1', email = 'sales1@timestravel.vn', name = 'Sales 1' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const hdr = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: TEST_KID }));
  const pl = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    name,
    iat: now - 10,
    exp: now + 3600
  }));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${hdr}.${pl}`), TEST_PRIV_KEY);
  return `${hdr}.${pl}.${b64url(sig)}`;
}

function toFsVal(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsVal) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = toFsVal(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

function fromFsVal(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFsVal);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = fromFsVal(val);
    return out;
  }
  return null;
}

function encodeDoc(fullName, obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = toFsVal(v);
  }
  return { name: fullName, fields };
}

function decodeDoc(docObj) {
  const out = {};
  for (const [k, v] of Object.entries(docObj?.fields || {})) out[k] = fromFsVal(v);
  return out;
}

function createMockPlatform({ externalHandler = null } = {}) {
  const store = new Map();
  const externalCalls = [];
  const firestoreCalls = [];
  const basePrefix = 'projects/timestravelctv/databases/(default)/documents/';

  const toRel = (fullName) => {
    const s = String(fullName || '');
    const idx = s.indexOf('/documents/');
    return idx >= 0 ? s.slice(idx + '/documents/'.length) : s.replace(/^\/+/, '');
  };

  function setDoc(relPath, data) {
    store.set(relPath, JSON.parse(JSON.stringify(data)));
  }
  function getDoc(relPath) {
    const d = store.get(relPath);
    return d ? JSON.parse(JSON.stringify(d)) : null;
  }
  function listCol(colName) {
    const prefix = `${colName}/`;
    const out = [];
    for (const [k, v] of store.entries()) {
      if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
        out.push({ id: k.slice(prefix.length), data: JSON.parse(JSON.stringify(v)) });
      }
    }
    return out;
  }

  async function fetcher(url, init = {}) {
    const u = String(url || '');
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('api.vietqr.io') || u.includes('esgoo.net')) {
      externalCalls.push({ url: u, headers: init.headers || {} });
      if (typeof externalHandler === 'function') {
        return externalHandler(u, init, externalCalls.length);
      }
      return new Response(JSON.stringify({
        code: '00',
        data: {
          id: VALID_MST_10,
          name: 'CÔNG TY TNHH DU LỊCH TIMES TRAVEL',
          address: 'Số 10 Trần Phú, Đà Nẵng'
        }
      }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [TEST_JWK] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-t33', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('firestore.googleapis.com')) {
      firestoreCalls.push({ method, url: u });
    }
    if (u.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }), { status: 200 });
    }
    if (u.includes(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.includes(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const results = (body.documents || []).map((name) => {
        const rel = toRel(name);
        if (store.has(rel)) return { found: encodeDoc(name, store.get(rel)) };
        return { missing: name };
      });
      return new Response(JSON.stringify(results), { status: 200 });
    }
    if (u.includes(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = toRel(w.update.name);
          const nextObj = decodeDoc(w.update);
          if (Array.isArray(w.updateMask?.fieldPaths) && w.updateMask.fieldPaths.length > 0 && store.has(rel)) {
            const prev = store.get(rel) || {};
            for (const fp of w.updateMask.fieldPaths) prev[fp] = nextObj[fp];
            store.set(rel, prev);
          } else {
            store.set(rel, nextObj);
          }
        } else if (w.delete) {
          store.delete(toRel(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (u.includes('/databases/(default)/documents/')) {
      const cleanUrl = u.split('?')[0];
      const rel = decodeURIComponent(cleanUrl.split('/databases/(default)/documents/')[1] || '');
      if (method === 'GET') {
        if (!rel.includes('/')) {
          const docs = listCol(rel).map((d) => encodeDoc(`${basePrefix}${rel}/${d.id}`, d.data));
          return new Response(JSON.stringify({ documents: docs }), { status: 200 });
        }
        if (!store.has(rel)) return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
        return new Response(JSON.stringify(encodeDoc(`${basePrefix}${rel}`, store.get(rel))), { status: 200 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const nextObj = decodeDoc(body);
        const prev = store.get(rel) || {};
        store.set(rel, { ...prev, ...nextObj });
        return new Response(JSON.stringify(encodeDoc(`${basePrefix}${rel}`, store.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED_${method}_${u}` }), { status: 404 });
  }

  return { store, setDoc, getDoc, listCol, externalCalls, firestoreCalls, fetcher };
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: TEST_SA_PRIV_PEM,
    ...extra
  };
}

function seedActors(db) {
  db.setDoc('ops_system_config/global', {
    activeDataEnv: 'pilot',
    financeLiveConfig: { vatRate: 0.08 }
  });
  db.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Times',
    staffRole: 'founder',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_76col_a_bx',
    permissions: { col_BK: true, col_AS: true, canManageVatInvoice: true, canRequestVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/tax_bk@timestravel.vn', {
    email: 'tax_bk@timestravel.vn',
    name: 'Kế toán Thuế',
    staffRole: 'accountant_tax',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_76col_a_bx',
    permissions: { ops_vat_only: true, col_BK: true, col_AS: false, canManageVatInvoice: true, canRequestVatInvoice: false },
    active: true
  });
  db.setDoc('portal_admins/pay_bl@timestravel.vn', {
    email: 'pay_bl@timestravel.vn',
    name: 'Kế toán Thanh toán',
    staffRole: 'accountant_payment',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_76col_a_bx',
    permissions: { ops_payment_only: true, col_BL: true, col_BK: false, col_BX: true, canRequestVatInvoice: true, canManageVatInvoice: false },
    active: true
  });
  db.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Nguyễn Sales 1',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    rbacSource: 'phan_quyen_76col_a_bx',
    permissions: { col_BX: true, col_BK: false, canRequestVatInvoice: true, canManageVatInvoice: false },
    active: true
  });
}

async function callApi(mod, db, endpoint, { email, name, body, envExtra = {} }) {
  const token = signTestJwt({ uid: `uid_${email}`, email, name: name || email });
  const req = new Request(`https://ctv.timestravel.vn${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify(body)
  });
  const res = await mod.onRequestPost({ request: req, env: makeEnv(envExtra), fetcher: db.fetcher });
  const data = await res.json();
  return { status: res.status, data };
}

function collectKeysDeep(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectKeysDeep(item, out);
    return out;
  }
  for (const [k, v] of Object.entries(node)) {
    out.add(k);
    if (v && typeof v === 'object') collectKeysDeep(v, out);
  }
  return out;
}

// ============================================================================
// 1. HYGIENE
// ============================================================================

test('T33-B1 [1/8] Hygiene: 0 Emoji Unicode & 0 External CDN URLs in owned files', () => {
  const owned = [
    'functions/api/ops-invoices.js',
    'functions/api/ops-reports.js',
    'tests/v61151_t33_b1_vat_api.test.cjs'
  ];
  for (const rel of owned) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(EMOJI_RE.test(src), false, `${rel} must contain 0 Emoji Unicode`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${rel} must contain 0 external CDN URLs`);
  }
});

// ============================================================================
// 2. M03 TRA CỨU MST: 10 & 10-3, UA, RETRY 1x, FALLBACK ESGOO, CACHE 30 DAYS
// ============================================================================

test('T33-B1 [2/8] M03 lookup_mst: 10 & 10-3 branch, standard UA, retry 1x, esgoo.net fallback, 30-day cache (verified_gdt only), clear failure metadata', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 2a. Primary 503 on attempt 1 -> retry 1x -> 200 found -> cached in ops_mst_cache -> 2nd call hits cache with 0 external calls
  let vietqrCount = 0;
  let sawUserAgent = '';
  const db1 = createMockPlatform({
    externalHandler: (url, init) => {
      if (url.includes('api.vietqr.io')) {
        vietqrCount += 1;
        sawUserAgent = String(init?.headers?.['User-Agent'] || '');
        if (vietqrCount === 1) {
          return new Response(JSON.stringify({ message: 'Service Unavailable' }), { status: 503 });
        }
        return new Response(JSON.stringify({
          code: '00',
          data: {
            id: VALID_MST_10,
            name: 'CÔNG TY CỔ PHẦN HÀNG KHÔNG VIỆT NAM',
            address: '200 Nguyễn Sơn, Long Biên, Hà Nội'
          }
        }), { status: 200 });
      }
      return new Response('', { status: 404 });
    }
  });
  seedActors(db1);

  const rRetry = await callApi(invMod, db1, '/api/ops-invoices', {
    email: 'sales1@timestravel.vn',
    body: { action: 'lookup_mst', taxCode: VALID_MST_10 }
  });
  assert.equal(rRetry.status, 200);
  assert.equal(rRetry.data.found, true);
  assert.equal(rRetry.data.verifiedGdt, true);
  assert.equal(rRetry.data.retried, true);
  assert.equal(rRetry.data.provider, 'vietqr');
  assert.equal(rRetry.data.providerUsed, 'vietqr');
  assert.equal(rRetry.data.upstreamStatus, 200);
  assert.ok(rRetry.data.reason && rRetry.data.message);
  assert.ok(sawUserAgent.includes('TimesTravelCTV-VAT'), 'Must send standard User-Agent header');
  assert.equal(vietqrCount, 2, 'Primary must retry exactly 1 time on 5xx');

  const cachedDoc = db1.getDoc(`ops_mst_cache/${VALID_MST_10}`);
  assert.ok(cachedDoc && cachedDoc.found === true && cachedDoc.verifiedGdt === true, 'Must cache verified_gdt result');

  // 2nd call hits Firestore cache (0 new external calls!)
  const extCallsBefore = db1.externalCalls.length;
  const rCache = await callApi(invMod, db1, '/api/ops-invoices', {
    email: 'sales1@timestravel.vn',
    body: { action: 'lookup_mst', taxCode: VALID_MST_10 }
  });
  assert.equal(rCache.status, 200);
  assert.equal(rCache.data.found, true);
  assert.equal(rCache.data.fromCache, true);
  assert.equal(rCache.data.reason, 'CACHE_HIT');
  assert.equal(db1.externalCalls.length, extCallsBefore, 'Cache hit must make 0 external HTTP requests');

  // 2b. Branch 10-3 MST: primary returns 429 twice -> fallback esgoo.net returns 200 found -> cached
  const db2 = createMockPlatform({
    externalHandler: (url) => {
      if (url.includes('api.vietqr.io')) {
        return new Response(JSON.stringify({ code: '429', desc: 'Too many requests' }), { status: 429 });
      }
      if (url.includes('esgoo.net/api-mst/')) {
        assert.ok(url.includes(`${VALID_MST_BRANCH}.htm`), 'Must pass full 10-3 branch MST to fallback');
        return new Response(JSON.stringify({
          error: 0,
          data: {
            id: VALID_MST_BRANCH,
            name: 'CHI NHÁNH CÔNG TY CP HÀNG KHÔNG VIỆT NAM - MIỀN TRUNG',
            address: '15 Quang Trung, Hải Châu, Đà Nẵng'
          }
        }), { status: 200 });
      }
      return new Response('', { status: 404 });
    }
  });
  seedActors(db2);

  const rBranch = await callApi(invMod, db2, '/api/ops-invoices', {
    email: 'sales1@timestravel.vn',
    body: { action: 'lookup_mst', taxCode: VALID_MST_BRANCH }
  });
  assert.equal(rBranch.status, 200);
  assert.equal(rBranch.data.found, true);
  assert.equal(rBranch.data.fallbackUsed, true);
  assert.equal(rBranch.data.provider, 'esgoo');
  assert.equal(rBranch.data.providerUsed, 'esgoo');
  assert.equal(rBranch.data.reason, 'FOUND_FALLBACK');
  assert.equal(rBranch.data.company.taxCode, VALID_MST_BRANCH);
  assert.ok(db2.getDoc(`ops_mst_cache/${VALID_MST_BRANCH}`), 'Verified fallback 10-3 MST must be cached');

  // 2c. Both primary (429) and fallback (503) fail -> NOT cached, returns clear reason/message/upstreamStatus/provider
  const db3 = createMockPlatform({
    externalHandler: (url) => {
      if (url.includes('api.vietqr.io')) {
        return new Response(JSON.stringify({ desc: 'Rate limited' }), { status: 429 });
      }
      return new Response('Upstream busy', { status: 503 });
    }
  });
  seedActors(db3);

  const rFail = await callApi(invMod, db3, '/api/ops-invoices', {
    email: 'sales1@timestravel.vn',
    body: { action: 'lookup_mst', taxCode: VALID_MST_ALT }
  });
  assert.equal(rFail.status, 200);
  assert.equal(rFail.data.found, false);
  assert.equal(rFail.data.manualRequired, true);
  assert.equal(rFail.data.reason, 'LOOKUP_RATE_LIMITED');
  assert.equal(rFail.data.upstreamStatus, 429);
  assert.equal(rFail.data.provider, 'vietqr');
  assert.equal(rFail.data.providerUsed, 'vietqr');
  assert.ok(rFail.data.message.includes('giữ nguyên'), 'Message must reassure user that entered data is preserved');
  assert.equal(db3.getDoc(`ops_mst_cache/${VALID_MST_ALT}`), null, 'Failed lookup must NEVER be cached');

  // 2d. TEST placeholder company from upstream -> unverified_manual and NEVER cached
  const db4 = createMockPlatform({
    externalHandler: () => new Response(JSON.stringify({
      code: '00',
      data: { id: VALID_MST_ALT, name: 'CÔNG TY TEST DEMO', address: '123 Test' }
    }), { status: 200 })
  });
  seedActors(db4);
  const rTestCo = await callApi(invMod, db4, '/api/ops-invoices', {
    email: 'sales1@timestravel.vn',
    body: { action: 'lookup_mst', taxCode: VALID_MST_ALT }
  });
  assert.equal(rTestCo.status, 200);
  assert.equal(rTestCo.data.verifiedGdt, false);
  assert.equal(db4.getDoc(`ops_mst_cache/${VALID_MST_ALT}`), null, 'Unverified/TEST company must NEVER be cached');
});

// ============================================================================
// 3. M04 SALES VAT REQUEST: AMOUNT CAP, INDEPENDENT LOCK, RESUBMIT AFTER RETURN
// ============================================================================

test('T33-B1 [3/8] M04 submit_request/update_request: blocks > currentOrderTotalReceivable, independent of order.isLocked, locks on processing, marks resubmittedAfterReturn=true from returned', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedActors(db);

  // Order is commission-locked (isLocked: true) — VAT request MUST still work!
  db.setDoc('ops_orders/TIMESBK3301', {
    orderCode: 'TIMESBK3301',
    dataEnv: 'pilot',
    status: 'confirmed',
    isLocked: true,
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    branchCode: 'VPĐN',
    guestRepName: 'Trần Minh Khôi',
    totalReceivable: 10000000,
    totalNet: 8000000,
    orderProfit: 2000000
  });

  // 3a. submit_request exceeding currentOrderTotalReceivable -> 409 INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL
  const rOver = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'sales1@timestravel.vn',
    body: {
      action: 'submit_request',
      orderCode: 'TIMESBK3301',
      taxCode: VALID_MST_10,
      companyName: 'CÔNG TY CP ÁNH SÁNG',
      companyAddress: '10 Trần Phú, Đà Nẵng',
      buyerEmail: 'kt@anhsang.vn',
      requestedInvoiceAmount: 12000000
    }
  });
  assert.equal(rOver.status, 409);
  assert.equal(rOver.data.error, 'INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL');
  assert.equal(rOver.data.currentOrderTotalReceivable, 10000000);

  // 3b. Valid submit_request on commission-locked order -> 201 OK
  const rSub = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'sales1@timestravel.vn',
    body: {
      action: 'submit_request',
      orderCode: 'TIMESBK3301',
      taxCode: VALID_MST_10,
      companyName: 'CÔNG TY CP ÁNH SÁNG',
      companyAddress: '10 Trần Phú, Đà Nẵng',
      buyerEmail: 'kt@anhsang.vn',
      requestedInvoiceAmount: 9000000
    }
  });
  assert.equal(rSub.status, 201);
  assert.equal(rSub.data.request.status, 'requested');
  assert.equal(rSub.data.request.resubmittedAfterReturn, false);
  assert.equal(rSub.data.request.requestedInvoiceAmount, 9000000);
  assert.equal(rSub.data.request.requestedAmount, 9000000);

  // 3c. Tax Accountant accepts (accept_request -> processing) -> Sales edit blocked 409 VAT_LOCKED_PROCESSING
  const rAcc = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'accept_request', orderCode: 'TIMESBK3301' }
  });
  assert.equal(rAcc.status, 200);
  assert.equal(rAcc.data.request.status, 'processing');

  const rBlocked = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'sales1@timestravel.vn',
    body: {
      action: 'update_request',
      orderCode: 'TIMESBK3301',
      taxCode: VALID_MST_10,
      companyName: 'CÔNG TY CP ÁNH SÁNG MỚI',
      companyAddress: '10 Trần Phú',
      buyerEmail: 'kt@anhsang.vn',
      requestedInvoiceAmount: 8500000
    }
  });
  assert.equal(rBlocked.status, 409);
  assert.equal(rBlocked.data.error, 'VAT_LOCKED_PROCESSING');

  // 3d. Tax Accountant returns -> Sales resubmits via update_request -> status='requested' & resubmittedAfterReturn=true
  const rRet = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'return_request', orderCode: 'TIMESBK3301', reason: 'Cần bổ sung email kế toán' }
  });
  assert.equal(rRet.status, 200);
  assert.equal(rRet.data.request.status, 'returned');

  const rResub = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'sales1@timestravel.vn',
    body: {
      action: 'update_request',
      orderCode: 'TIMESBK3301',
      taxCode: VALID_MST_10,
      companyName: 'CÔNG TY CP ÁNH SÁNG',
      companyAddress: '10 Trần Phú, Hải Châu, Đà Nẵng',
      buyerEmail: 'ketoan@anhsang.vn',
      requestedInvoiceAmount: 9000000
    }
  });
  assert.equal(rResub.status, 200);
  assert.equal(rResub.data.request.status, 'requested', 'Must keep canonical enum status=requested');
  assert.equal(rResub.data.request.resubmittedAfterReturn, true, 'Must set resubmittedAfterReturn=true');

  // Verify bucket resolves to sales_updated in list
  const rList = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'list', orderCode: 'TIMESBK3301' }
  });
  assert.equal(rList.status, 200);
  assert.equal(rList.data.requests[0].vatBucket.bucket, 'sales_updated');
});

// ============================================================================
// 4. M05 CONFIRM_VAT_ISSUED (1-CLICK, IDEMPOTENT, SALES & RETAIL)
// ============================================================================

test('T33-B1 [4/8] M05 confirm_vat_issued: 1-click without invoiceNumber/PDF, Sales & retail (requestedBySales=false), idempotent single bell, RBAC 403', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedActors(db);

  db.setDoc('ops_orders/TIMESBK3302', {
    orderCode: 'TIMESBK3302',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    branchCode: 'VPĐN',
    guestRepName: 'Lê Hoàng Minh',
    totalReceivable: 15000000,
    totalNet: 12000000,
    orderProfit: 3000000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK3302', {
    requestId: 'VAT-TIMESBK3302',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK3302',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    branchCode: 'VPĐN',
    taxCode: VALID_MST_10,
    companyName: 'CÔNG TY CP BIỂN XANH',
    totalReceivable: 15000000,
    requestedInvoiceAmount: 15000000,
    requestedBySales: true,
    status: 'processing',
    lockVersion: 2
  });
  // Retail order with NO Sales VAT request
  db.setDoc('ops_orders/TIMESBK3303', {
    orderCode: 'TIMESBK3303',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    branchCode: 'VPĐN',
    guestRepName: 'Khách Lẻ Nguyễn Hà',
    totalReceivable: 5500000,
    totalNet: 4500000,
    orderProfit: 1000000
  });

  // 4a. Payment Accountant & Sales blocked 403
  for (const email of ['pay_bl@timestravel.vn', 'sales1@timestravel.vn']) {
    const r403 = await callApi(invMod, db, '/api/ops-invoices', {
      email,
      body: { action: 'confirm_vat_issued', orderCode: 'TIMESBK3302' }
    });
    assert.equal(r403.status, 403, `${email} must be blocked 403 from confirm_vat_issued`);
  }

  // 4b. Tax Accountant clicks 1-button confirm_vat_issued (0 invoiceNumber, 0 issuedDate, 0 PDF)
  const rConf1 = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'confirm_vat_issued', orderCode: 'TIMESBK3302' }
  });
  assert.equal(rConf1.status, 200);
  assert.equal(rConf1.data.alreadyConfirmed, false);
  assert.equal(rConf1.data.notificationSent, true);
  assert.equal(rConf1.data.request.status, 'issued');
  assert.equal(rConf1.data.request.requestedBySales, true);
  assert.ok(rConf1.data.request.vatConfirmedAt);
  assert.equal(rConf1.data.request.vatConfirmedBy, 'tax_bk@timestravel.vn');
  assert.equal(rConf1.data.request.vatConfirmedByName, 'Kế toán Thuế');
  assert.equal(rConf1.data.request.invoiceNumber, '', 'Must NOT require or fabricate invoiceNumber');
  assert.equal(rConf1.data.request.vatRate, null, 'Must NOT fabricate or reverse-divide vatRate');
  assert.equal(rConf1.data.request.amountBeforeVat, null, 'Must NOT fabricate amountBeforeVat');

  // Verify ops_orders updated + sensitive fields stripped from response
  const ordAfter = db.getDoc('ops_orders/TIMESBK3302');
  assert.equal(ordAfter.invoiceStatus, 'issued');
  assert.equal(FORBIDDEN_TAX_KEY_RE.test(JSON.stringify(rConf1.data)), false, 'Tax response must strip all forbidden keys');

  // 4c. Idempotent double-click -> 200 alreadyConfirmed=true, still ONLY 1 bell notification!
  const rConf2 = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'confirm_vat_issued', orderCode: 'TIMESBK3302' }
  });
  assert.equal(rConf2.status, 200);
  assert.equal(rConf2.data.alreadyConfirmed, true);
  assert.equal(rConf2.data.notificationSent, false);
  const notifs3302 = db.listCol('ops_notifications').filter((n) => n.data.orderCode === 'TIMESBK3302');
  assert.equal(notifs3302.length, 1, 'Double-clicking confirm_vat_issued must emit strictly 1 deterministic bell notification');

  // 4d. Retail order (NO Sales VAT request) -> creates VAT-TIMESBK3303 with requestedBySales=false & status='issued'
  const rRetail = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'confirm_vat_issued', orderCode: 'TIMESBK3303' }
  });
  assert.equal(rRetail.status, 200);
  assert.equal(rRetail.data.request.requestId, 'VAT-TIMESBK3303');
  assert.equal(rRetail.data.request.status, 'issued');
  assert.equal(rRetail.data.request.requestedBySales, false);
  assert.equal(db.getDoc('ops_orders/TIMESBK3303').invoiceStatus, 'issued');
});

// ============================================================================
// 5. M05 WORKFLOW ACTIONS: DEADLINE, DIFF REASON CHECK, REMIND SALES (WEB BELL ONLY)
// ============================================================================

test('T33-B1 [5/8] M05 update_internal_deadline, check_diff_reason, remind_sales (web bell ONLY, 0 email outbox)', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedActors(db);

  db.setDoc('ops_orders/TIMESBK3304', {
    orderCode: 'TIMESBK3304',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    branchCode: 'VPĐN',
    checkOut: '2026-12-28',
    totalReceivable: 10000000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK3304', {
    requestId: 'VAT-TIMESBK3304',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK3304',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    taxCode: VALID_MST_10,
    companyName: 'CÔNG TY CP MINH ANH',
    totalReceivable: 10000000,
    requestedInvoiceAmount: 8000000,
    status: 'processing',
    lockVersion: 1
  });

  // 5a. update_internal_deadline
  const rDl = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'update_internal_deadline', orderCode: 'TIMESBK3304', internalDeadline: '2026-12-26' }
  });
  assert.equal(rDl.status, 200);
  assert.equal(rDl.data.request.internalDeadline, '2026-12-26');
  assert.equal(rDl.data.effectiveDeadline.source, 'manual');

  // 5b. check_diff_reason opens discussion + marks diffReasonChecked=true
  const rDiff = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: {
      action: 'check_diff_reason',
      orderCode: 'TIMESBK3304',
      checked: true,
      note: 'Khách yêu cầu tách 2 triệu vé không lấy VAT'
    }
  });
  assert.equal(rDiff.status, 200);
  assert.equal(rDiff.data.request.diffReasonChecked, true);
  assert.ok(rDiff.data.comments.some((c) => c.text.includes('Kiểm tra chênh lệch')));

  // 5c. remind_sales -> web bell ONLY, 0 outbox writes
  const rRem = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'remind_sales', orderCode: 'TIMESBK3304', message: 'Nhờ em xác nhận lại email nhận HĐ' }
  });
  assert.equal(rRem.status, 200);
  assert.equal(rRem.data.channel, 'web_bell_only');
  assert.equal(rRem.data.emailSent, false);
  assert.equal(rRem.data.notifiedEmail, 'sales1@timestravel.vn');
  assert.equal(db.listCol('ops_outbound_outbox').length, 0, 'remind_sales MUST NEVER send or queue emails');
  assert.ok(db.listCol('ops_notifications').some((n) => n.data.type === 'vat_remind_sales' && n.data.orderCode === 'TIMESBK3304'));

  // Payment Accountant blocked 403 on all 3 actions
  for (const act of ['update_internal_deadline', 'check_diff_reason', 'remind_sales']) {
    const r403 = await callApi(invMod, db, '/api/ops-invoices', {
      email: 'pay_bl@timestravel.vn',
      body: { action: act, orderCode: 'TIMESBK3304', internalDeadline: '2026-12-26' }
    });
    assert.equal(r403.status, 403, `accountant_payment must get 403 on ${act}`);
  }
});

// ============================================================================
// 6. M05 CRUD TAX INPUT INVOICES & OUTPUT INVOICES (col_BK / Founder vs 403)
// ============================================================================

test('T33-B1 [6/8] M05 CRUD ops_tax_input_invoices (0..N per order, no NET fallback) & list/upsert_tax_output_invoices', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedActors(db);

  db.setDoc('ops_orders/TIMESBK3305', {
    orderCode: 'TIMESBK3305',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    guestRepName: 'Khách Đoàn A',
    totalReceivable: 20000000,
    totalNet: 16500000,
    actualPaid: 16500000
  });

  // Payment Accountant blocked 403 on input/output invoice CRUD
  for (const act of [
    'list_tax_input_invoices',
    'upsert_tax_input_invoice',
    'delete_tax_input_invoice',
    'list_tax_output_invoices',
    'upsert_tax_output_invoice'
  ]) {
    const r403 = await callApi(invMod, db, '/api/ops-invoices', {
      email: 'pay_bl@timestravel.vn',
      body: { action: act, orderCode: 'TIMESBK3305', inputInvoiceId: 'TIN-1', supplierName: 'NCC' }
    });
    assert.equal(r403.status, 403, `accountant_payment must get 403 on ${act}`);
  }

  // Create 2 input invoices on same order (0..N per order, even with NO output VAT request!)
  const rIn1 = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: {
      action: 'upsert_tax_input_invoice',
      orderCode: 'TIMESBK3305',
      supplierName: 'Furama Resort Đà Nẵng',
      supplierTaxCode: VALID_MST_10,
      invoiceNumber: 'HDV-001',
      invoiceDate: '2026-12-20',
      description: 'Phòng lưu trú 2 đêm',
      amountBeforeVat: 10000000,
      vatRate: 8
    }
  });
  assert.equal(rIn1.status, 201);
  assert.equal(rIn1.data.item.docStatus, 'received');
  assert.equal(rIn1.data.item.vatRate, 0.08);
  assert.equal(rIn1.data.item.vatAmount, 800000);
  assert.equal(rIn1.data.item.totalAmount, 10800000);

  const rIn2 = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'founder@timestravel.vn',
    body: {
      action: 'upsert_tax_input_invoice',
      orderCode: 'TIMESBK3305',
      supplierName: 'Xe Du Lịch Miền Trung',
      docStatus: 'missing',
      note: 'Chờ nhà xe gửi hóa đơn'
    }
  });
  assert.equal(rIn2.status, 201);
  assert.equal(rIn2.data.item.docStatus, 'missing');
  assert.equal(rIn2.data.item.amountBeforeVat, null, 'Must NEVER auto-fill amountBeforeVat from order.totalNet');

  // List input invoices
  const rListIn = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'list_tax_input_invoices', orderCode: 'TIMESBK3305' }
  });
  assert.equal(rListIn.status, 200);
  assert.equal(rListIn.data.items.length, 2);
  assert.equal(rListIn.data.summary.receivedCount, 1);
  assert.equal(rListIn.data.summary.missingCount, 1);

  // Delete 2nd input invoice
  const rDel = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'delete_tax_input_invoice', inputInvoiceId: rIn2.data.item.inputInvoiceId }
  });
  assert.equal(rDel.status, 200);
  assert.equal(rDel.data.deleted, true);

  // Upsert & list output invoice on retail order
  const rOut = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: {
      action: 'upsert_tax_output_invoice',
      orderCode: 'TIMESBK3305',
      invoiceNumber: 'HDR-888',
      issuedDate: '2026-12-22',
      buyerName: 'Khách Đoàn A',
      amountBeforeVat: 15000000,
      vatRate: 8
    }
  });
  assert.equal(rOut.status, 201);
  assert.equal(rOut.data.item.invoiceNumber, 'HDR-888');
  assert.equal(rOut.data.item.vatAmount, 1200000);
  assert.equal(rOut.data.item.totalAmount, 16200000);

  const rListOut = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'list_tax_output_invoices' }
  });
  assert.equal(rListOut.status, 200);
  assert.equal(rListOut.data.items.length, 1);
  assert.equal(rListOut.data.items[0].invoiceNumber, 'HDR-888');
});

// ============================================================================
// 7. M05 3 TAX EXCEL EXPORTS (col_BK=TRUE, col_AS=FALSE, <=20 SUBREQUESTS, 0 NET)
// ============================================================================

test('T33-B1 [7/8] M05 3 Excel exports: col_BK=true & col_AS=false OK, accountant_payment 403, <=20 subrequests, 0 forbidden keys, 0 reverse VAT rate', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedActors(db);

  // Order 1: Sales requested + 1-click confirmed issued (no vatRate/amountBeforeVat -> MUST stay null!)
  db.setDoc('ops_orders/TIMESBK3310', {
    orderCode: 'TIMESBK3310',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    bookedDate: '2026-12-05',
    checkIn: '2026-12-10',
    checkOut: '2026-12-12',
    serviceType: 'hotel',
    serviceSummary: 'Furama Resort Đà Nẵng',
    roomsCount: 2,
    guestRepName: '=SUM(A1:A9)',
    totalReceivable: 10800000,
    totalNet: 8000000,
    netCost: 8000000,
    actualPaid: 8000000,
    supplierPaid: 8000000,
    orderProfit: 2800000,
    commission: 280000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK3310', {
    requestId: 'VAT-TIMESBK3310',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK3310',
    branchCode: 'VPĐN',
    taxCode: VALID_MST_10,
    companyName: 'CÔNG TY CP BIỂN ĐÔNG',
    totalReceivable: 10800000,
    requestedAmount: 10800000,
    requestedBySales: true,
    status: 'issued',
    vatConfirmedAt: '2026-12-12T08:00:00Z',
    vatConfirmedByName: 'Kế toán Thuế',
    invoiceNumber: ''
  });
  // Order 2: Ticket order (no VAT request, company bank receipt)
  db.setDoc('ops_orders/TIMESBK3311', {
    orderCode: 'TIMESBK3311',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPHN',
    bookedDate: '2026-12-06',
    serviceDate: '2026-12-15',
    serviceType: 'ticket',
    serviceSummary: 'Vé cáp treo Fansipan',
    roomsCount: 1,
    guestRepName: 'Phạm Quốc Bảo',
    totalReceivable: 3200000,
    totalNet: 2800000,
    actualPaid: 2800000,
    orderProfit: 400000
  });
  db.setDoc('ops_vouchers_cash/PT3311', {
    voucherNo: 'PT3311',
    dataEnv: 'pilot',
    voucherType: 'PT',
    status: 'confirmed',
    isVerified: true,
    orderCode: 'TIMESBK3311',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 3200000,
    payerName: 'PHAM QUOC BAO'
  });
  db.setDoc('ops_tax_input_invoices/TIN-3310-1', {
    inputInvoiceId: 'TIN-3310-1',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK3310',
    branchCode: 'VPĐN',
    supplierName: 'Furama Resort Đà Nẵng',
    invoiceNumber: 'NCC-0099',
    invoiceDate: '2026-12-12',
    amountBeforeVat: 7000000,
    vatRate: 0.08,
    docStatus: 'received'
  });

  // Payment Accountant blocked 403
  for (const act of ['export_tax_order_status_1tab', 'export_vat_requests_1tab', 'export_tax_report_4tabs']) {
    const r403 = await callApi(invMod, db, '/api/ops-invoices', {
      email: 'pay_bl@timestravel.vn',
      body: { action: act }
    });
    assert.equal(r403.status, 403, `accountant_payment must get 403 on ${act}`);
  }

  // Tax Accountant (col_BK=true, col_AS=false) succeeds on all 3 exports
  db.firestoreCalls.length = 0;
  const r1 = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'export_tax_order_status_1tab', ym: '2026-12' }
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.onlyVatRequested, false);
  assert.equal(r1.data.rows.length, 2, '1-tab order status must include both VAT-requested and non-requested orders');
  const ticketRow = r1.data.rows.find((r) => r.orderCode === 'TIMESBK3311');
  assert.equal(ticketRow.roomCountDisplay, '', 'Ticket order must have blank roomCountDisplay');
  assert.ok(db.firestoreCalls.length <= 20, `Subrequests ${db.firestoreCalls.length} must be <= 20`);

  const r2 = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'export_vat_requests_1tab', ym: '2026-12' }
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.onlyVatRequested, true);
  assert.equal(r2.data.rows.length, 1, 'VAT requests export must only include orders with Sales VAT requests');
  assert.equal(r2.data.rows[0].orderCode, 'TIMESBK3310');

  db.firestoreCalls.length = 0;
  const r4 = await callApi(invMod, db, '/api/ops-invoices', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'export_tax_report_4tabs', ym: '2026-12', periodLabel: 'Tháng 12/2026' }
  });
  assert.equal(r4.status, 200);
  assert.ok(db.firestoreCalls.length <= 20, `4-tab export subrequests ${db.firestoreCalls.length} must be <= 20`);
  assert.equal(r4.data.tabs.orderStatusRows.length, 2);
  assert.equal(r4.data.tabs.summaryMeta.unissuedBreakdown.length, 5);
  assert.equal(r4.data.tabs.inputInvoiceRows.length, 1);
  assert.equal(r4.data.tabs.outputInvoiceRows.length, 1);
  // 1-click confirmed output row MUST NOT reverse-divide VAT rate!
  const outRow = r4.data.tabs.outputInvoiceRows[0];
  assert.equal(outRow.amountBeforeVat, null, '1-click output row must NOT fabricate amountBeforeVat');
  assert.equal(outRow.vatRate, null, '1-click output row must NOT fabricate vatRate');
  assert.equal(outRow.vatAmount, null, '1-click output row must NOT fabricate vatAmount');
  assert.equal(outRow.totalAmount, 10800000);

  // Zero forbidden keys across all 3 export payloads
  for (const res of [r1, r2, r4]) {
    const keys = collectKeysDeep(res.data);
    for (const k of keys) {
      assert.equal(FORBIDDEN_TAX_KEY_RE.test(k), false, `Export payload leaked forbidden key "${k}"`);
    }
  }
});

// ============================================================================
// 8. M05 TAX DASHBOARD IN OPS-REPORTS.JS (role_dashboard_v696 & tax_dashboard_overview)
// ============================================================================

test('T33-B1 [8/8] M05 ops-reports.js: accountant_tax receives kpiCards (4), priorityToday, orderReconciliation with 0 forbidden keys', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const repMod = await loadEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedActors(db);

  const FIXED_NOW_MS = Date.parse('2026-12-26T04:00:00Z'); // 2026-12-26 11:00 VN

  const orders = [
    // Overdue & resubmittedAfterReturn
    {
      orderCode: 'TIMESBK_D1',
      dataEnv: 'pilot',
      status: 'confirmed',
      bookedDate: '2026-11-20',
      checkIn: '2026-11-28',
      checkOut: '2026-11-30',
      branchCode: 'VPĐN',
      guestRepName: 'Khách D1',
      totalReceivable: 18000000,
      actualReceived: 18000000,
      totalPayable: 14000000,
      totalNet: 14000000,
      actualPaid: 14000000,
      orderProfit: 4000000,
      confirmedAccountMask: 1,
      netMissingCount: 0
    },
    // Due today (2026-12-26) + amount diff
    {
      orderCode: 'TIMESBK_D2',
      dataEnv: 'pilot',
      status: 'confirmed',
      bookedDate: '2026-12-10',
      checkIn: '2026-12-24',
      checkOut: '2026-12-26',
      branchCode: 'VPHN',
      guestRepName: 'Khách D2',
      totalReceivable: 12000000,
      actualReceived: 12000000,
      totalPayable: 9000000,
      totalNet: 9000000,
      actualPaid: 5000000,
      orderProfit: 3000000,
      confirmedAccountMask: 1,
      netMissingCount: 0
    },
    // Company bank receipt, unrequested
    {
      orderCode: 'TIMESBK_D3',
      dataEnv: 'pilot',
      status: 'confirmed',
      bookedDate: '2026-12-15',
      checkIn: '2026-12-27',
      checkOut: '2026-12-29',
      branchCode: 'HQ',
      guestRepName: 'Khách D3',
      totalReceivable: 8000000,
      actualReceived: 8000000,
      totalPayable: 6000000,
      totalNet: 6000000,
      actualPaid: 0,
      orderProfit: 2000000,
      confirmedAccountMask: 1,
      netMissingCount: 0
    }
  ];

  // Seed ops_orders + ops_order_index
  const activeEntries = {};
  for (const o of orders) {
    db.setDoc(`ops_orders/${o.orderCode}`, o);
    activeEntries[o.orderCode] = opsSchema.encodeOrderIndexEntry(o);
  }
  db.setDoc('ops_order_index/pilot_manifest', { dataEnv: 'pilot', monthParts: { '202612': { activePart: 1, totalParts: 1 } } });
  db.setDoc('ops_order_index/pilot_active_0', { shardId: 'pilot_active_0', dataEnv: 'pilot', entries: activeEntries });
  db.setDoc('ops_order_index/pilot_m_202612_p1', { shardId: 'pilot_m_202612_p1', dataEnv: 'pilot', entries: activeEntries });

  db.setDoc('ops_invoice_requests/VAT-TIMESBK_D1', {
    requestId: 'VAT-TIMESBK_D1',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK_D1',
    branchCode: 'VPĐN',
    status: 'requested',
    resubmittedAfterReturn: true,
    companyName: 'CÔNG TY D1',
    taxCode: VALID_MST_10,
    requestedAmount: 18000000,
    totalReceivable: 18000000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK_D2', {
    requestId: 'VAT-TIMESBK_D2',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK_D2',
    branchCode: 'VPHN',
    status: 'processing',
    companyName: 'CÔNG TY D2',
    taxCode: VALID_MST_10,
    requestedAmount: 10000000,
    totalReceivable: 12000000,
    diffReasonChecked: false
  });
  db.setDoc('ops_vouchers_cash/PT_D3', {
    voucherNo: 'PT_D3',
    dataEnv: 'pilot',
    voucherType: 'PT',
    status: 'confirmed',
    isVerified: true,
    orderCode: 'TIMESBK_D3',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 8000000,
    payerName: 'KHACH D3'
  });

  // 8a. role_dashboard_v696 for accountant_tax -> includes kpiCards (4), priorityToday, orderReconciliation + legacy fields
  const rV696 = await callApi(repMod, db, '/api/ops-reports', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'role_dashboard_v696', ym: '2026-12', nowMs: FIXED_NOW_MS }
  });
  assert.equal(rV696.status, 200);
  assert.equal(rV696.data.roleKey, 'accountant_tax');
  assert.deepEqual(rV696.data.kpiCards, {
    openAllPeriodsCount: 2,
    overdueCount: 1,
    dueTodayCount: 1,
    salesUpdatedCount: 1
  });
  assert.equal(rV696.data.priorityToday.length, 2);
  assert.equal(rV696.data.priorityToday[0].orderCode, 'TIMESBK_D1', 'Overdue item must sort first in priorityToday');
  assert.equal(rV696.data.priorityToday[1].orderCode, 'TIMESBK_D2', 'Due today item must sort second');
  assert.ok(rV696.data.orderReconciliation);
  assert.equal(rV696.data.orderReconciliation.companyBankUnrequestedCount, 1);
  assert.equal(rV696.data.orderReconciliation.pendingDiffCheckCount, 1);

  // 8b. tax_dashboard_overview action for accountant_tax & Founder; 403 for payment & sales
  const rTax = await callApi(repMod, db, '/api/ops-reports', {
    email: 'tax_bk@timestravel.vn',
    body: { action: 'tax_dashboard_overview', ym: '2026-12', nowMs: FIXED_NOW_MS }
  });
  assert.equal(rTax.status, 200);
  assert.deepEqual(rTax.data.kpiCards, {
    openAllPeriodsCount: 2,
    overdueCount: 1,
    dueTodayCount: 1,
    salesUpdatedCount: 1
  });
  assert.equal(rTax.data.orderReconciliation.companyBankUnrequestedCount, 1);

  for (const blockedEmail of ['pay_bl@timestravel.vn', 'sales1@timestravel.vn']) {
    const r403 = await callApi(repMod, db, '/api/ops-reports', {
      email: blockedEmail,
      body: { action: 'tax_dashboard_overview', ym: '2026-12', nowMs: FIXED_NOW_MS }
    });
    assert.equal(r403.status, 403, `${blockedEmail} must get 403 on tax_dashboard_overview`);
  }

  // Zero sensitive keys anywhere in both tax dashboard responses
  for (const res of [rV696, rTax]) {
    const keys = collectKeysDeep(res.data);
    for (const k of keys) {
      assert.equal(FORBIDDEN_TAX_KEY_RE.test(k), false, `Tax dashboard leaked forbidden key "${k}"`);
    }
  }
});
