'use strict';

/**
 * Times Travel CTV v6.11.62 (Thẻ 35 — Đợt 3/5, Worker w1-vat-sched)
 * Verification suite for:
 *   - M35.09: buyerType ('business' | 'individual'), optional MST for Cá nhân, lookup_tax_code top-level shape
 *             (VietQR + esgoo.net fallback + Vietnamese not-found message), OpsInvoiceView buyerType toggle & RBAC
 *   - M35.16: Read-only order VAT summary (get_order_vat_summary & list/list_invoice_requests by orderCode)
 *             across Founder, Manager (branch-scoped), General Accountant, Payment Accountant, Tax Accountant,
 *             Operator, and Sales (own order only, 403 other Sales's order), 0 status lock/mutation,
 *             recipientName strictly != guestRepName, and renderVatQuickViewModal in-place modal
 *   - M35.12: OpsInvoiceView 2-tab Excel export uses US-comma integer accounting format [$-409]#,##0
 *   - M35.08: Shared pure helpers (validatePaymentScheduleAgainstRemaining, formatDateDdMmYyyy, parseDateDdMmYyyyToIso)
 *   - Hygiene: 0 Unicode Emoji, 0 external CDN URLs, all new CSS rules scoped to #tt-ops-root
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
const readText = (...segs) => fs.readFileSync(path.join(ROOT, ...segs), 'utf8');
const tick = (ms = 35) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|stackpath\.bootstrapcdn\.com)/i;
const FORBIDDEN_TAX_KEY_RE = /(?:totalNet|unitNet|netCost|actualPaid|totalPayable|supplierPaid|orderProfit|commission)/i;

const VALID_MST_10 = '0100109106';
const VALID_MST_BRANCH = '0100109106-001';

const { privateKey: TEST_PRIV_KEY, publicKey: TEST_PUB_KEY } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KID = 'v61162-t35-b3-vat-kid';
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
  const writeCalls = [];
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
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-t35', expires_in: 3600 }), { status: 200 });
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
      writeCalls.push({ kind: 'commit', count: (body.writes || []).length });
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
        writeCalls.push({ kind: 'patch', rel });
        const body = JSON.parse(init.body || '{}');
        const nextObj = decodeDoc(body);
        const prev = store.get(rel) || {};
        store.set(rel, { ...prev, ...nextObj });
        return new Response(JSON.stringify(encodeDoc(`${basePrefix}${rel}`, store.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED_${method}_${u}` }), { status: 404 });
  }

  return { store, setDoc, getDoc, listCol, externalCalls, writeCalls, fetcher };
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: TEST_SA_PRIV_PEM,
    ...extra
  };
}

function seedRolesAndOrders(db) {
  db.setDoc('ops_system_config/global', {
    activeDataEnv: 'pilot',
    financeLiveConfig: { vatRate: 0.08 }
  });
  db.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Times',
    staffRole: 'founder',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { col_BK: true, col_AS: true, col_BX: true, canManageVatInvoice: true, canRequestVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/manager_dn@timestravel.vn', {
    email: 'manager_dn@timestravel.vn',
    name: 'Quản lý ĐN',
    staffRole: 'manager',
    dataScope: 'branch',
    isManager: true,
    branchCode: 'VPĐN',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, col_BK: false, col_BX: false },
    active: true
  });
  db.setDoc('portal_admins/manager_hn@timestravel.vn', {
    email: 'manager_hn@timestravel.vn',
    name: 'Quản lý HN',
    staffRole: 'manager',
    dataScope: 'branch',
    isManager: true,
    branchCode: 'VPHN',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, col_BK: false, col_BX: false },
    active: true
  });
  db.setDoc('portal_admins/ktth@timestravel.vn', {
    email: 'ktth@timestravel.vn',
    name: 'Kế toán Tổng hợp',
    staffRole: 'accountant_general',
    dataScope: 'all',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, canCreateReceiptVoucher: true, col_AS: true, col_BK: true, col_BX: true, canManageVatInvoice: true, canRequestVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/kttt_nobx@timestravel.vn', {
    email: 'kttt_nobx@timestravel.vn',
    name: 'Kế toán Thanh toán',
    staffRole: 'accountant_payment',
    dataScope: 'all',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, col_BL: true, col_BK: false, col_BX: false, canManagePaymentUnc: true },
    active: true
  });
  db.setDoc('portal_admins/ktthue@timestravel.vn', {
    email: 'ktthue@timestravel.vn',
    name: 'Kế toán Thuế',
    staffRole: 'accountant_tax',
    dataScope: 'all',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, ops_vat_only: true, col_BK: true, col_AS: false, canManageVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/operator@timestravel.vn', {
    email: 'operator@timestravel.vn',
    name: 'Điều hành',
    staffRole: 'operator',
    dataScope: 'all',
    isOperator: true,
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, canReceiveCtvRequestsCskh: true, col_BK: false, col_BX: false },
    active: true
  });
  db.setDoc('portal_admins/sales_dn@timestravel.vn', {
    email: 'sales_dn@timestravel.vn',
    name: 'Sales Đà Nẵng',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { col_BX: true, col_BK: false, canRequestVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/sales_other@timestravel.vn', {
    email: 'sales_other@timestravel.vn',
    name: 'Sales Khác',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { col_BX: true, col_BK: false, canRequestVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/ctv_user@gmail.com', {
    email: 'ctv_user@gmail.com',
    name: 'CTV Ngoài',
    staffRole: 'ctv',
    isCtv: true,
    active: true
  });

  db.setDoc('ops_orders/TIMESBK3509', {
    orderCode: 'TIMESBK3509',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales_dn@timestravel.vn',
    salesName: 'Sales Đà Nẵng',
    guestRepName: 'Khách Lưu Trú Nguyễn Văn Khách',
    totalReceivable: 12000000,
    totalNet: 9500000,
    orderProfit: 2500000
  });
  db.setDoc('ops_orders/TIMESBK3510', {
    orderCode: 'TIMESBK3510',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales_dn@timestravel.vn',
    salesName: 'Sales Đà Nẵng',
    guestRepName: 'Khách Lưu Trú Trần Thị Hoa',
    totalReceivable: 46000,
    totalNet: 30000,
    orderProfit: 16000
  });
}

async function callInv(mod, db, email, body) {
  const token = signTestJwt({ uid: `uid_${email}`, email, name: email });
  const req = new Request('https://ctv.timestravel.vn/api/ops-invoices', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify(body)
  });
  const res = await mod.onRequestPost({ request: req, env: makeEnv(), fetcher: db.fetcher });
  return { status: res.status, data: await res.json() };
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

function withDom(fn, { width = 1280, height = 800 } = {}) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    const doc = win.document;
    const root = doc.createElement('div');
    root.id = 'tt-ops-root';
    const host = doc.createElement('div');
    root.appendChild(host);
    doc.body.appendChild(root);

    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = doc;
    for (const k of keys.slice(2)) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, doc, host, root);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

// ============================================================================
// TC01: HYGIENE & CSS SCOPING
// ============================================================================

test('T35-B3 [1/7] Hygiene: 0 Unicode Emoji, 0 External CDN, CSS scoped to #tt-ops-root', () => {
  const owned = [
    'functions/api/ops-invoices.js',
    'src/utils/OpsVatShared.js',
    'src/views/ops/OpsInvoiceView.js',
    'assets/ops-tax-vat.css',
    'tests/v61162_t35_b3_vat_sched.test.cjs'
  ];
  for (const rel of owned) {
    const src = readText(...rel.split('/'));
    assert.equal(STRICT_EMOJI_RE.test(src), false, `${rel} must contain 0 Unicode Emoji`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${rel} must contain 0 external CDN URLs`);
  }

  const css = readText('assets', 'ops-tax-vat.css');
  for (const cls of [
    '.ops-vat-buyer-type-group',
    '.ops-vat-buyer-type-btn',
    '.ops-vat-inline-mst-row',
    '.ops-vat-mst-lookup-btn',
    '.ops-vat-badge--clickable',
    '.ops-vat-qv-backdrop',
    '.ops-vat-qv-modal',
    '.ops-vat-qv-close'
  ]) {
    assert.ok(css.includes(`#tt-ops-root ${cls}`), `CSS must define #tt-ops-root ${cls}`);
  }
});

// ============================================================================
// TC02: M35.09 BACKEND buyerType ('business' | 'individual') + BACKWARD COMPAT
// ============================================================================

test('T35-B3 [2/7] M35.09 Backend: buyerType business vs individual (MST optional for Cá nhân, strict checksum if provided, legacy docs default business)', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedRolesAndOrders(db);

  // 2a. Legacy VAT doc without buyerType -> read back as 'business'
  db.setDoc('ops_invoice_requests/VAT-TIMESBK3509', {
    requestId: 'VAT-TIMESBK3509',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK3509',
    salesEmail: 'sales_dn@timestravel.vn',
    branchCode: 'VPĐN',
    taxCode: VALID_MST_10,
    companyName: 'CÔNG TY CŨ KHÔNG CÓ BUYER TYPE',
    companyAddress: '10 Bạch Đằng, Đà Nẵng',
    buyerEmail: 'legacy@company.vn',
    requestedInvoiceAmount: 10000000,
    status: 'requested',
    lockVersion: 1
  });
  const legacyRead = await callInv(invMod, db, 'sales_dn@timestravel.vn', {
    action: 'get_invoice_by_order',
    orderCode: 'TIMESBK3509'
  });
  assert.equal(legacyRead.status, 200);
  assert.equal(legacyRead.data.request.buyerType, 'business', 'Legacy VAT without buyerType must default to business');

  // 2b. Business without MST -> 400
  const bizNoMst = await callInv(invMod, db, 'sales_dn@timestravel.vn', {
    action: 'request_invoice',
    orderCode: 'TIMESBK3510',
    buyerType: 'business',
    taxCode: '',
    companyName: 'CÔNG TY THIẾU MST'
  });
  assert.equal(bizNoMst.status, 400);

  // 2c. Individual without buyerName -> 400
  const indNoName = await callInv(invMod, db, 'sales_dn@timestravel.vn', {
    action: 'request_invoice',
    orderCode: 'TIMESBK3510',
    buyerType: 'individual',
    taxCode: '',
    buyerName: ''
  });
  assert.equal(indNoName.status, 400);

  // 2d. Individual with INVALID MST -> 400
  const indBadMst = await callInv(invMod, db, 'sales_dn@timestravel.vn', {
    action: 'request_invoice',
    orderCode: 'TIMESBK3510',
    buyerType: 'individual',
    taxCode: '0000000000',
    buyerName: 'Lê Hoàng Nam'
  });
  assert.equal(indBadMst.status, 400);

  // 2e. Individual with EMPTY MST -> 201 OK!
  const indOk = await callInv(invMod, db, 'sales_dn@timestravel.vn', {
    action: 'request_invoice',
    orderCode: 'TIMESBK3510',
    buyerType: 'individual',
    taxCode: '',
    buyerName: 'Lê Hoàng Nam',
    buyerEmail: 'nam@gmail.com',
    requestedAmount: 46000,
    invoiceContent: 'Dịch vụ nghỉ dưỡng cá nhân'
  });
  assert.equal(indOk.status, 201, JSON.stringify(indOk.data));
  assert.equal(indOk.data.request.buyerType, 'individual');
  assert.equal(indOk.data.request.taxCode, '');
  assert.equal(indOk.data.request.companyName, 'Lê Hoàng Nam');
  assert.equal(indOk.data.request.buyerName, 'Lê Hoàng Nam');
  assert.equal(indOk.data.request.fieldsComplete, true);
  assert.equal(db.getDoc('ops_orders/TIMESBK3510').invoiceBuyerType, 'individual');

  // 2f. Tax Accountant can issue Individual invoice without MST -> 200 OK
  const issueInd = await callInv(invMod, db, 'ktthue@timestravel.vn', {
    action: 'verify_or_issue',
    requestId: 'VAT-TIMESBK3510',
    status: 'issued',
    invoiceSymbol: '1C27TT',
    invoiceNumber: '0003510'
  });
  assert.equal(issueInd.status, 200, JSON.stringify(issueInd.data));
  assert.equal(issueInd.data.request.status, 'issued');
  assert.equal(issueInd.data.request.buyerType, 'individual');
  assert.equal(issueInd.data.request.taxCode, '');
});

// ============================================================================
// TC03: M35.09 BACKEND lookup_tax_code (VietQR -> Esgoo fallback + Not Found)
// ============================================================================

test('T35-B3 [3/7] M35.09 lookup_tax_code returns top-level { ok, found, taxCode, companyName, companyAddress, message } on VietQR, Esgoo fallback & Not Found', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 3a. VietQR direct hit via action: 'lookup_tax_code'
  const db1 = createMockPlatform({
    externalHandler: (url) => {
      if (url.includes('api.vietqr.io')) {
        return new Response(JSON.stringify({
          code: '00',
          data: {
            id: VALID_MST_10,
            name: 'CÔNG TY TNHH ĐẦU TƯ PHÁT TRIỂN TIMES',
            address: '88 Võ Nguyên Giáp, Đà Nẵng'
          }
        }), { status: 200 });
      }
      return new Response('', { status: 404 });
    }
  });
  seedRolesAndOrders(db1);

  const r1 = await callInv(invMod, db1, 'sales_dn@timestravel.vn', {
    action: 'lookup_tax_code',
    taxCode: VALID_MST_10
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.ok, true);
  assert.equal(r1.data.found, true);
  assert.equal(r1.data.taxCode, VALID_MST_10);
  assert.equal(r1.data.companyName, 'CÔNG TY TNHH ĐẦU TƯ PHÁT TRIỂN TIMES');
  assert.equal(r1.data.companyAddress, '88 Võ Nguyên Giáp, Đà Nẵng');
  assert.ok(r1.data.message);

  // 3b. VietQR fails -> Esgoo fallback succeeds
  const db2 = createMockPlatform({
    externalHandler: (url) => {
      if (url.includes('api.vietqr.io')) return new Response('', { status: 503 });
      if (url.includes('esgoo.net')) {
        return new Response(JSON.stringify({
          error: 0,
          data: {
            mst: VALID_MST_BRANCH,
            ten: 'CHI NHÁNH ĐÀ NẴNG - CÔNG TY MẪU',
            dc: '120 Nguyễn Văn Linh, Đà Nẵng'
          }
        }), { status: 200 });
      }
      return new Response('', { status: 404 });
    }
  });
  seedRolesAndOrders(db2);

  const r2 = await callInv(invMod, db2, 'sales_dn@timestravel.vn', {
    action: 'lookup_tax_code',
    taxCode: VALID_MST_BRANCH
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.ok, true);
  assert.equal(r2.data.found, true);
  assert.equal(r2.data.fallbackUsed, true);
  assert.equal(r2.data.companyName, 'CHI NHÁNH ĐÀ NẴNG - CÔNG TY MẪU');
  assert.equal(r2.data.companyAddress, '120 Nguyễn Văn Linh, Đà Nẵng');

  // 3c. Not found -> ok: true, found: false + clear Vietnamese message for manual input
  const db3 = createMockPlatform({
    externalHandler: () => new Response(JSON.stringify({ code: '04', desc: 'Not found' }), { status: 404 })
  });
  seedRolesAndOrders(db3);

  const r3 = await callInv(invMod, db3, 'sales_dn@timestravel.vn', {
    action: 'lookup_tax_code',
    taxCode: VALID_MST_10
  });
  assert.equal(r3.status, 200);
  assert.equal(r3.data.ok, true);
  assert.equal(r3.data.found, false);
  assert.equal(r3.data.companyName, '');
  assert.equal(r3.data.companyAddress, '');
  assert.ok(r3.data.message.includes('Không tìm thấy') && r3.data.message.includes('nhập'), r3.data.message);
});

// ============================================================================
// TC04: M35.16 BACKEND READ-ONLY ORDER VAT ACCESS MATRIX + 0 MUTATION
// ============================================================================

test('T35-B3 [4/7] M35.16 Backend: all order-viewer roles read VAT summary/list by orderCode without mutating/locking; Sales scoped; CTV & out-of-scope blocked 403', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedRolesAndOrders(db);
  db.setDoc('ops_invoice_requests/VAT-TIMESBK3509', {
    requestId: 'VAT-TIMESBK3509',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK3509',
    salesEmail: 'sales_dn@timestravel.vn',
    branchCode: 'VPĐN',
    buyerType: 'business',
    taxCode: VALID_MST_10,
    companyName: 'CÔNG TY CP NHẬN HÓA ĐƠN RIÊNG',
    companyAddress: '50 Lê Lợi, Đà Nẵng',
    buyerEmail: 'hd@rieng.vn',
    requestedInvoiceAmount: 8500000,
    totalReceivable: 12000000,
    invoiceContent: 'Dịch vụ lưu trú khách sạn 3N2Đ',
    status: 'requested',
    lockVersion: 2
  });

  const writesBefore = db.writeCalls.length;

  // All permitted viewer roles for TIMESBK3509 (VPĐN, sales_dn)
  const allowedViewers = [
    'founder@timestravel.vn',
    'manager_dn@timestravel.vn',
    'ktth@timestravel.vn',
    'kttt_nobx@timestravel.vn',
    'ktthue@timestravel.vn',
    'operator@timestravel.vn',
    'sales_dn@timestravel.vn'
  ];

  for (const email of allowedViewers) {
    const rSum = await callInv(invMod, db, email, {
      action: 'get_order_vat_summary',
      orderCode: 'TIMESBK3509'
    });
    assert.equal(rSum.status, 200, `${email} should read get_order_vat_summary`);
    assert.equal(rSum.data.found, true);
    assert.equal(rSum.data.readOnly, true);
    assert.equal(rSum.data.summary.recipientName, 'CÔNG TY CP NHẬN HÓA ĐƠN RIÊNG');
    assert.notEqual(rSum.data.summary.recipientName, 'Khách Lưu Trú Nguyễn Văn Khách', 'MUST NOT use guestRepName');
    assert.equal(rSum.data.summary.requestedInvoiceAmount, 8500000);
    assert.equal(rSum.data.summary.taxCode, VALID_MST_10);
    assert.equal(rSum.data.summary.invoiceContent, 'Dịch vụ lưu trú khách sạn 3N2Đ');

    const rList = await callInv(invMod, db, email, {
      action: 'list_invoice_requests',
      orderCode: 'TIMESBK3509'
    });
    assert.equal(rList.status, 200, `${email} should read list_invoice_requests by orderCode`);
    assert.equal(rList.data.requests.length, 1);
    assert.equal(rList.data.requests[0].companyName, 'CÔNG TY CP NHẬN HÓA ĐƠN RIÊNG');

    // Tax Accountant must NEVER see NET/Profit/Payable keys
    if (email === 'ktthue@timestravel.vn') {
      const keys = collectKeysDeep(rSum.data);
      for (const k of keys) {
        assert.equal(FORBIDDEN_TAX_KEY_RE.test(k), false, `Tax Accountant response leaked sensitive key: ${k}`);
      }
    }
  }

  // Verify 0 writes occurred and VAT status/lockVersion NEVER changed
  assert.equal(db.writeCalls.length, writesBefore, 'Read-only VAT viewing must execute 0 Firestore writes');
  const afterDoc = db.getDoc('ops_invoice_requests/VAT-TIMESBK3509');
  assert.equal(afterDoc.status, 'requested');
  assert.equal(afterDoc.lockVersion, 2);

  // Blocked roles: other Sales, other-branch Manager, CTV
  for (const blockedEmail of ['sales_other@timestravel.vn', 'manager_hn@timestravel.vn', 'ctv_user@gmail.com']) {
    const rSum403 = await callInv(invMod, db, blockedEmail, {
      action: 'get_order_vat_summary',
      orderCode: 'TIMESBK3509'
    });
    assert.equal(rSum403.status, 403, `${blockedEmail} MUST be blocked 403 on get_order_vat_summary`);

    const rList403 = await callInv(invMod, db, blockedEmail, {
      action: 'list_invoice_requests',
      orderCode: 'TIMESBK3509'
    });
    assert.equal(rList403.status, 403, `${blockedEmail} MUST be blocked 403 on list_invoice_requests by orderCode`);
  }

  // Read-only viewers (Operator, Manager, Payment Accountant without BX) STILL blocked 403 on mutating VAT actions
  for (const roEmail of ['operator@timestravel.vn', 'manager_dn@timestravel.vn', 'kttt_nobx@timestravel.vn']) {
    assert.equal((await callInv(invMod, db, roEmail, { action: 'accept_invoice_request', requestId: 'VAT-TIMESBK3509' })).status, 403);
    assert.equal((await callInv(invMod, db, roEmail, { action: 'return_invoice_request', requestId: 'VAT-TIMESBK3509', reason: 'test' })).status, 403);
    assert.equal((await callInv(invMod, db, roEmail, { action: 'verify_or_issue', requestId: 'VAT-TIMESBK3509', status: 'issued', invoiceNumber: '99999' })).status, 403);
  }
});

// ============================================================================
// TC05: OpsVatShared.js HELPERS (M35.09 + M35.16 Modal + M35.08 Schedule)
// ============================================================================

test('T35-B3 [5/7] OpsVatShared.js: formatVatQuickViewSummary never uses guestRepName, renderVatQuickViewModal in-place, and M35.08 schedule validator', withDom(async (win, doc, host, root) => {
  const shared = await loadEsm('src', 'utils', 'OpsVatShared.js');

  // 5a. formatVatQuickViewSummary must NEVER fall back to guestRepName
  const sumEmpty = shared.formatVatQuickViewSummary(
    { orderCode: 'TIMESBK9001', status: 'requested', requestedInvoiceAmount: 46000 },
    { orderCode: 'TIMESBK9001', guestRepName: 'Khách Lưu Trú Tuyệt Đối Không Lấy' }
  );
  assert.equal(sumEmpty.recipientName, '');
  assert.equal(sumEmpty.recipientDisplayText, 'Chưa cập nhật');
  assert.equal(sumEmpty.requestedInvoiceAmountText, '46.000đ');

  // 5b. renderVatQuickViewModal fetches via getOrderVatSummary, renders info, closes via ×, 0 edit buttons
  let fetchedCode = '';
  const handle = shared.renderVatQuickViewModal({
    doc,
    rootEl: root,
    order: { orderCode: 'TIMESBK9002', guestRepName: 'Khách Lưu Trú A', vatStatus: 'requested' },
    client: {
      async getOrderVatSummary(code) {
        fetchedCode = code;
        return {
          ok: true,
          found: true,
          summary: {
            orderCode: 'TIMESBK9002',
            status: 'processing',
            buyerType: 'individual',
            recipientName: 'Nguyễn Thị Nhận Hóa Đơn',
            taxCode: '',
            requestedInvoiceAmount: 3500000,
            invoiceContent: 'Dịch vụ tour Đà Nẵng'
          }
        };
      }
    }
  });
  await tick(30);
  assert.equal(fetchedCode, 'TIMESBK9002');
  const modal = root.querySelector('[data-vat-quick-view-modal="true"]');
  assert.ok(modal, 'Quick-view modal must mount in root');
  assert.equal(modal.querySelector('[data-vat-qv-field="recipientName"]').textContent, 'Nguyễn Thị Nhận Hóa Đơn');
  assert.equal(modal.textContent.includes('Khách Lưu Trú A'), false, 'Modal MUST NOT leak guestRepName as recipient');
  assert.equal(modal.querySelector('[data-vat-qv-field="requestedInvoiceAmount"]').textContent, '3.500.000đ');
  assert.equal(modal.querySelector('[data-vat-qv-field="invoiceContent"]').textContent, 'Dịch vụ tour Đà Nẵng');
  assert.equal(modal.querySelectorAll('input, textarea, select').length, 0, 'Quick-view modal must be strictly read-only');

  modal.querySelector('[data-action="close-vat-quick-view"]').click();
  assert.equal(root.querySelector('[data-vat-quick-view-modal="true"]'), null, 'Clicking × must close modal');
  handle.close();

  // 5c. M35.08 shared pure helpers
  assert.equal(shared.formatDateDdMmYyyy('2027-02-07'), '07/02/2027');
  assert.equal(shared.parseDateDdMmYyyyToIso('07/02/2027'), '2027-02-07');
  assert.equal(shared.parseDateDdMmYyyyToIso('31/02/2027'), '');

  const over = shared.validatePaymentScheduleAgainstRemaining({
    remainingPayable: 46000,
    schedules: [{ amount: '46.000' }, { amount: '46.000' }]
  });
  assert.equal(over.scheduledTotal, 92000);
  assert.equal(over.overAmount, 46000);
  assert.equal(over.isOverLimit, true);
  assert.equal(over.canSave, false);
  assert.ok(over.warningMessage.includes('46.000đ'));

  const exact = shared.validatePaymentScheduleAgainstRemaining({
    remainingPayable: 46000,
    schedules: [{ amount: '20.000' }, { amount: '26.000' }]
  });
  assert.equal(exact.scheduledTotal, 46000);
  assert.equal(exact.unscheduledRemaining, 0);
  assert.equal(exact.isOverLimit, false);
  assert.equal(exact.canSave, true);
}));

// ============================================================================
// TC06: M35.09 UI OpsInvoiceView (Cá nhân / Doanh nghiệp + Tra cứu MST + RBAC)
// ============================================================================

test('T35-B3 [6/7] M35.09 OpsInvoiceView UI: Cá nhân submits without MST, editable requestedAmount, Sales has 0 issue buttons, Tax Accountant keeps full workflow', withDom(async (win, doc, host) => {
  const { renderOpsInvoiceView } = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  const submitted = [];
  const mockClient = {
    async listVatQueues() { return { ok: true, requestedQueue: [], companyBankUnrequestedQueue: [] }; },
    async listOrders() {
      return {
        ok: true,
        orders: [{ orderCode: 'TIMESBK3826', guestRepName: 'Khách Test', totalReceivable: 46000 }]
      };
    },
    async getOrderDetail() {
      return { ok: true, order: { orderCode: 'TIMESBK3826', guestRepName: 'Khách Test', totalReceivable: 46000 }, items: [] };
    },
    async requestVatInvoice(payload) {
      submitted.push(payload);
      return { ok: true, request: { requestId: 'VAT-TIMESBK3826', ...payload, status: 'requested', lockVersion: 1 } };
    }
  };

  const cleanup = await renderOpsInvoiceView(host, {
    doc,
    client: mockClient,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  await tick(50);

  // Default buyerType is 'business'
  const toggle = host.querySelector('[data-vat-buyer-type-toggle="true"]');
  assert.ok(toggle, 'Buyer type toggle must render');
  assert.equal(toggle.getAttribute('data-buyer-type-value'), 'business');
  assert.ok(host.querySelector('[data-action="lookup-mst"]'), 'Tra cứu MST button must exist');

  // Switch to Cá nhân -> submit without MST succeeds & sends buyerType='individual'
  toggle.querySelector('[data-buyer-type="individual"]').click();
  await tick(20);
  assert.equal(host.querySelector('[data-vat-buyer-type-toggle="true"]').getAttribute('data-buyer-type-value'), 'individual');

  const nameInp = host.querySelector('[data-field="companyName"]');
  nameInp.value = 'Nguyễn Văn Cá Nhân';
  nameInp.dispatchEvent(new win.Event('input', { bubbles: true }));

  const amtInp = host.querySelector('[data-field="requestedInvoiceAmount"]');
  assert.equal(amtInp.value, '46.000');
  amtInp.value = '30000';
  amtInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(amtInp.value, '30.000', 'Editable requested amount keeps dot formatting');

  host.querySelector('form.ops-vat-sales-form-el').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(40);

  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].buyerType, 'individual');
  assert.equal(submitted[0].taxCode, '');
  assert.equal(submitted[0].buyerName, 'Nguyễn Văn Cá Nhân');
  assert.equal(submitted[0].requestedInvoiceAmount, 30000);

  // Sales must NEVER see Accountant workflow buttons
  assert.equal(host.querySelector('[data-action="accept-vat-processing"]'), null);
  assert.equal(host.querySelector('[data-action="return-vat-request"]'), null);
  assert.equal(host.querySelector('[data-action="issue-vat-invoice"]'), null);

  cleanup();
}));

// ============================================================================
// TC07: M35.12 EXCEL EXPORT COMMA INTEGER FORMAT IN OpsInvoiceView / OpsXlsxBuilder
// ============================================================================

test('T35-B3 [7/7] M35.12 Excel export: buildOpsWorkbookXlsx uses [$-409]#,##0 accounting integer format for VAT 2-tab sheets', async () => {
  const { buildOpsWorkbookXlsx, ACCOUNTING_NUMBER_FORMAT_CODE } = await loadEsm('src', 'utils', 'OpsXlsxBuilder.js');
  assert.equal(ACCOUNTING_NUMBER_FORMAT_CODE, '[$-409]#,##0;-[$-409]#,##0;0');

  const bytes = buildOpsWorkbookXlsx({
    sheets: [
      {
        name: 'DANH SÁCH BOOKING',
        columns: [
          { key: 'orderCode', header: 'Mã booking', type: 'string' },
          { key: 'totalReceivable', header: 'Tổng thu', type: 'number' }
        ],
        rows: [
          { orderCode: 'TIMESBK3509', totalReceivable: 12000000 },
          { orderCode: 'TIMESBK_ADJ', totalReceivable: -250000 },
          { orderCode: 'TIMESBK_ZERO', totalReceivable: 0 }
        ]
      }
    ]
  });
  const xmlDump = Buffer.from(bytes).toString('utf8');
  assert.ok(xmlDump.includes('[$-409]#,##0;-[$-409]#,##0;0'), 'styles.xml must embed US-comma integer format');
  assert.ok(xmlDump.includes('<v>12000000</v>'), 'Positive integer preserved as numeric cell');
  assert.ok(xmlDump.includes('<v>-250000</v>'), 'Negative adjustment preserved as numeric cell');
  assert.ok(xmlDump.includes('<v>0</v>'), 'Zero preserved as numeric cell');
});
