'use strict';

/**
 * Times Travel CTV v6.8.43 (T21-M01 VAT / Hóa đơn điện tử + NV006 Tax Isolation + M15B #3)
 * Comprehensive tests covering:
 *   1. Hygiene: Zero Emoji Unicode & Zero external CDN URLs in owned source files
 *   2. Strict Vietnam MST validator on lookup_mst, request, verify_or_issue (0000000000 -> 400 FAKE_TAX_CODE_REJECTED, bad checksum -> 400 INVALID_TAX_CODE_CHECKSUM, fieldsComplete vs verificationStatus, never saving unverified/TEST company into customer directory)
 *   3. M15B #3 controls in verify_or_issue: duplicate invoiceNumber+invoiceSymbol -> 409 DUPLICATE_INVOICE_NUMBER, total > order totalReceivable -> 409 INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL, real invoiceNumber required, optional input-invoice tracking, 2-way comments & bell notifications
 *   4. list_vat_queues 2-queue split: requestedQueue + companyBankUnrequestedQueue + payerMismatchWarning (refundAndRecollectSuggested) + checkout overdue/dueSoon alerts
 *   5. export_vat_excel_2tabs: exact 14 + 13 columns matching VAT_EXCEL_2TABS_SCHEMA with ZERO actualReceived/totalNet/orderProfit/commission/actualPaid + OWASP formula neutralization
 *   6. NV006 Tax Accountant field stripping on ALL responses & NV007 Payment Accountant blocked 403 from issuing/listing VAT queues
 *   7. OpsInvoiceView UI (2 queues, strict MST feedback, payer mismatch banner, 2-way comments, Excel 2-tab button, NV006/NV007 isolation)
 *   8. OpsOrderListView UI (white bordered vs red VAT badge + NV006/NV007 accounting subrole column isolation)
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
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const OWNED_SOURCE_FILES = [
  'functions/api/ops-invoices.js',
  'src/views/ops/OpsInvoiceView.js',
  'src/views/ops/OpsOrderListView.js'
];

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|stackpath\.bootstrapcdn\.com)/i;

// Compute valid Vietnam GDT MST dynamically using official weights [31,29,23,19,17,13,7,5,3]
function makeValidVnMst(prefix9 = '010987655') {
  const weights = [31, 29, 23, 19, 17, 13, 7, 5, 3];
  const sum = prefix9.split('').reduce((acc, ch, i) => acc + Number(ch) * weights[i], 0);
  const checkDigit = 10 - (sum % 11);
  assert.ok(checkDigit >= 0 && checkDigit <= 9, `Choose prefix9 with valid checkDigit, got ${checkDigit}`);
  return `${prefix9}${checkDigit}`;
}

const VALID_MST_1 = makeValidVnMst('010987655');
const BAD_CHECKSUM_MST = `010987655${(Number(VALID_MST_1[9]) + 1) % 10}`;

// ---- Mock RS256 Firebase Auth + In-Memory Firestore ----
const { privateKey: TEST_PRIV_KEY, publicKey: TEST_PUB_KEY } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KID = 'v6843-w3-vat-kid';
const TEST_JWK = { ...TEST_PUB_KEY.export({ format: 'jwk' }), kid: TEST_KID, alg: 'RS256', use: 'sig' };
const TEST_SA_PRIV_PEM = TEST_PRIV_KEY.export({ type: 'pkcs8', format: 'pem' });

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signTestIdToken({ uid = 'u1', email = 'sales1@timestravel.vn', name = 'Sales 1' } = {}) {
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

function createMockFirestore({ mstLookupHandler = null } = {}) {
  const store = new Map();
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
    if (u.includes('api.vietqr.io/v2/business/')) {
      if (typeof mstLookupHandler === 'function') {
        return mstLookupHandler(u, init);
      }
      return new Response(JSON.stringify({
        code: '00',
        data: {
          id: VALID_MST_1,
          name: 'CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG',
          address: '123 Nguyễn Huệ, Quận 1, TP.HCM'
        }
      }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [TEST_JWK] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx_mock_1' }), { status: 200 });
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
          if (Array.isArray(w.updateMask?.fieldPaths) && w.updateMask.fieldPaths.length > 0) {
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

  return { setDoc, getDoc, listCol, fetcher };
}

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: TEST_SA_PRIV_PEM
  };
}

function seedBaseStaffAndConfig(db) {
  db.setDoc('ops_system_config/global', {
    activeDataEnv: 'pilot',
    financeLiveConfig: { vatRate: 0.08 }
  });
  db.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Nguyễn Sales 1',
    staffId: 'NV010',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true
  });
  db.setDoc('portal_admins/tax_nv006@timestravel.vn', {
    email: 'tax_nv006@timestravel.vn',
    name: 'Kế toán Thuế NV006',
    staffId: 'NV006',
    staffRole: 'accountant_tax',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    permissions: { ops_vat_only: true, col_BK: true },
    active: true
  });
  db.setDoc('portal_admins/pay_nv007@timestravel.vn', {
    email: 'pay_nv007@timestravel.vn',
    name: 'Kế toán Thanh toán NV007',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    permissions: { ops_payment_only: true, col_BL: true },
    active: true
  });
  db.setDoc('portal_admins/gen_nv005@timestravel.vn', {
    email: 'gen_nv005@timestravel.vn',
    name: 'Kế toán Tổng hợp NV005',
    staffId: 'NV005',
    staffRole: 'ops_accountant',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    permissions: { ops_finance: true },
    active: true
  });
}

async function callInvoicesApi(mod, db, { email, name, body }) {
  const token = signTestIdToken({ uid: `uid_${email}`, email, name: name || email });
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
  const data = await res.json();
  return { status: res.status, data };
}

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 800 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'Blob', 'URL'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage']) {
      if (win[k]) {
        Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
      }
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

// ============================================================================
// 1. HYGIENE
// ============================================================================

test('v6.8.43 VAT [1/8]: Hygiene — ZERO Emoji Unicode & ZERO external CDN URLs in owned source files', () => {
  for (const rel of OWNED_SOURCE_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(EMOJI_RE.test(src), false, `${rel} must not contain Emoji Unicode`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${rel} must not reference external CDN URLs`);
  }
});

// ============================================================================
// 2. STRICT MST VALIDATION + DIRECTORY POLLUTION GUARD
// ============================================================================

test('v6.8.43 VAT [2/8]: Strict MST blocks 0000000000 (400 FAKE_TAX_CODE_REJECTED) & bad checksum (400), separates fieldsComplete vs verificationStatus, never saves TEST/unverified into directory', async () => {
  const mod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const db = createMockFirestore();
  seedBaseStaffAndConfig(db);

  db.setDoc('ops_orders/TIMESBK000501', {
    orderCode: 'TIMESBK000501',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    branchCode: 'VPĐN',
    customerId: 'CUS001',
    guestRepName: 'Trần Minh Quân',
    totalReceivable: 12000000,
    totalNet: 9500000,
    orderProfit: 2500000
  });
  db.setDoc('ops_customers/CUS001', {
    customerId: 'CUS001',
    name: 'Trần Minh Quân',
    savedInvoiceCompanies: []
  });

  // 2a. lookup_mst rejects 0000000000 with 400 FAKE_TAX_CODE_REJECTED
  const fakeLookup = await callInvoicesApi(mod, db, {
    email: 'sales1@timestravel.vn',
    body: { action: 'lookup_mst', taxCode: '0000000000' }
  });
  assert.equal(fakeLookup.status, 400);
  assert.equal(fakeLookup.data.error, 'FAKE_TAX_CODE_REJECTED');
  assert.equal(fakeLookup.data.verificationStatus, 'failed');

  // 2b. lookup_mst rejects bad checksum with 400 INVALID_TAX_CODE_CHECKSUM
  const badCkLookup = await callInvoicesApi(mod, db, {
    email: 'sales1@timestravel.vn',
    body: { action: 'lookup_mst', taxCode: BAD_CHECKSUM_MST }
  });
  assert.equal(badCkLookup.status, 400);
  assert.equal(badCkLookup.data.error, 'INVALID_TAX_CODE_CHECKSUM');

  // 2c. lookup_mst succeeds for valid GDT MST -> verified_gdt
  const okLookup = await callInvoicesApi(mod, db, {
    email: 'sales1@timestravel.vn',
    body: { action: 'lookup_mst', taxCode: VALID_MST_1 }
  });
  assert.equal(okLookup.status, 200);
  assert.equal(okLookup.data.found, true);
  assert.equal(okLookup.data.verificationStatus, 'verified_gdt');

  // 2d. request rejects 0000000000 with 400 FAKE_TAX_CODE_REJECTED
  const fakeReq = await callInvoicesApi(mod, db, {
    email: 'sales1@timestravel.vn',
    body: {
      action: 'request',
      orderCode: 'TIMESBK000501',
      taxCode: '0000000000',
      companyName: 'CÔNG TY TEST',
      companyAddress: 'Hà Nội',
      buyerEmail: 'a@b.vn'
    }
  });
  assert.equal(fakeReq.status, 400);
  assert.equal(fakeReq.data.error, 'FAKE_TAX_CODE_REJECTED');

  // 2e. request with valid MST but unverified_manual / TEST company: fieldsComplete=true, verificationStatus='unverified_manual', NEVER saved into ops_customers.savedInvoiceCompanies
  const unverifiedReq = await callInvoicesApi(mod, db, {
    email: 'sales1@timestravel.vn',
    body: {
      action: 'request',
      orderCode: 'TIMESBK000501',
      taxCode: VALID_MST_1,
      companyName: 'CÔNG TY TEST DEMO',
      companyAddress: '123 Đường Test',
      buyerEmail: 'test@demo.vn',
      verifiedGdt: true // Attempt to spoof verifiedGdt on TEST company -> must still be unverified_manual!
    }
  });
  assert.equal(unverifiedReq.status, 201);
  assert.equal(unverifiedReq.data.request.fieldsComplete, true);
  assert.equal(unverifiedReq.data.request.verificationStatus, 'unverified_manual');
  assert.equal(unverifiedReq.data.savedCompanyAdded, false);
  const custAfterTest = db.getDoc('ops_customers/CUS001');
  assert.equal(custAfterTest.savedInvoiceCompanies.length, 0, 'TEST/unverified company MUST NOT be saved to verified directory');

  // 2f. request with verified_gdt real company -> savedCompanyAdded=true
  const verifiedReq = await callInvoicesApi(mod, db, {
    email: 'sales1@timestravel.vn',
    body: {
      action: 'request',
      orderCode: 'TIMESBK000501',
      taxCode: VALID_MST_1,
      companyName: 'CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG',
      companyAddress: '123 Nguyễn Huệ, Quận 1, TP.HCM',
      buyerEmail: 'ketoan@anhduong.vn',
      verificationStatus: 'verified_gdt'
    }
  });
  assert.equal(verifiedReq.status, 200);
  assert.equal(verifiedReq.data.request.verificationStatus, 'verified_gdt');
  assert.equal(verifiedReq.data.savedCompanyAdded, true);
  const custAfterReal = db.getDoc('ops_customers/CUS001');
  assert.equal(custAfterReal.savedInvoiceCompanies.length, 1);
  assert.equal(custAfterReal.savedInvoiceCompanies[0].taxCode, VALID_MST_1);
});

// ============================================================================
// 3. M15B #3 CONTROLS (DUPLICATE INVOICE 409, EXCEEDS ORDER TOTAL 409, INPUT INVOICE + COMMENTS + BELL)
// ============================================================================

test('v6.8.43 VAT [3/8]: M15B #3 blocks duplicate invoice (409), invoice > order total (409), fake invoice number (400), and saves input-invoice + comments + notification', async () => {
  const mod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const db = createMockFirestore();
  seedBaseStaffAndConfig(db);

  db.setDoc('ops_orders/TIMESBK000601', {
    orderCode: 'TIMESBK000601',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    totalReceivable: 10000000,
    totalNet: 8000000,
    orderProfit: 2000000
  });
  db.setDoc('ops_orders/TIMESBK000602', {
    orderCode: 'TIMESBK000602',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    totalReceivable: 15000000,
    totalNet: 12000000,
    orderProfit: 3000000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK000601', {
    requestId: 'VAT-TIMESBK000601',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK000601',
    salesEmail: 'sales1@timestravel.vn',
    taxCode: VALID_MST_1,
    companyName: 'CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG',
    companyAddress: '123 Nguyễn Huệ',
    buyerEmail: 'kt@anhduong.vn',
    totalReceivable: 10000000,
    status: 'requested'
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK000602', {
    requestId: 'VAT-TIMESBK000602',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK000602',
    salesEmail: 'sales1@timestravel.vn',
    taxCode: VALID_MST_1,
    companyName: 'CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG',
    companyAddress: '123 Nguyễn Huệ',
    buyerEmail: 'kt@anhduong.vn',
    totalReceivable: 15000000,
    status: 'requested'
  });

  // 3a. Issuing with all-zero fake invoiceNumber -> 400 INVOICE_NUMBER_REQUIRED
  const badInvNo = await callInvoicesApi(mod, db, {
    email: 'tax_nv006@timestravel.vn',
    body: {
      action: 'verify_or_issue',
      requestId: 'VAT-TIMESBK000601',
      status: 'issued',
      invoiceSymbol: '1C27TTT',
      invoiceNumber: '0000000'
    }
  });
  assert.equal(badInvNo.status, 400);
  assert.equal(badInvNo.data.error, 'INVOICE_NUMBER_REQUIRED');

  // 3b. Issuing with amount > order totalReceivable (12,000,000 > 10,000,000) -> 409 INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL
  const exceedRes = await callInvoicesApi(mod, db, {
    email: 'tax_nv006@timestravel.vn',
    body: {
      action: 'verify_or_issue',
      requestId: 'VAT-TIMESBK000601',
      status: 'issued',
      invoiceSymbol: '1C27TTT',
      invoiceNumber: '0000881',
      totalAmount: 12000000
    }
  });
  assert.equal(exceedRes.status, 409);
  assert.equal(exceedRes.data.error, 'INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL');

  // 3c. Valid issue on TIMESBK000601 with input-invoice tracking + 2-way comment
  const okIssue = await callInvoicesApi(mod, db, {
    email: 'tax_nv006@timestravel.vn',
    body: {
      action: 'verify_or_issue',
      requestId: 'VAT-TIMESBK000601',
      status: 'issued',
      invoiceSymbol: '1C27TTT',
      invoiceNumber: '0000881',
      totalAmount: 10000000,
      vatRateApplied: 8,
      inputInvoiceSymbol: '1C27KS',
      inputInvoiceNumber: '0004321',
      inputInvoiceAmount: 7800000,
      inputInvoiceSupplierName: 'Khách sạn Biển Xanh',
      inputInvoiceReceivedAt: '2026-12-20',
      comment: 'Đã xuất HĐĐT và gửi email cho khách.'
    }
  });
  assert.equal(okIssue.status, 200);
  assert.equal(okIssue.data.request.status, 'issued');
  assert.equal(okIssue.data.request.invoiceNumber, '0000881');
  assert.equal(okIssue.data.request.inputInvoiceNumber, '0004321');
  assert.equal(okIssue.data.request.inputInvoiceSupplierName, 'Khách sạn Biển Xanh');
  assert.equal(okIssue.data.request.comments.length, 1);

  // Check bell notification written into ops_notifications
  const notifs = db.listCol('ops_notifications');
  assert.ok(notifs.some((n) => n.data.orderCode === 'TIMESBK000601' && n.data.type === 'vat_issued'), 'Bell notification must be written');

  // 3d. Duplicate invoiceSymbol + invoiceNumber on TIMESBK000602 -> 409 DUPLICATE_INVOICE_NUMBER
  const dupRes = await callInvoicesApi(mod, db, {
    email: 'tax_nv006@timestravel.vn',
    body: {
      action: 'verify_or_issue',
      requestId: 'VAT-TIMESBK000602',
      status: 'issued',
      invoiceSymbol: '1C27TTT',
      invoiceNumber: '0000881',
      totalAmount: 15000000
    }
  });
  assert.equal(dupRes.status, 409);
  assert.equal(dupRes.data.error, 'DUPLICATE_INVOICE_NUMBER');
});

// ============================================================================
// 4. 2-QUEUE SPLIT (REQUESTED + COMPANY BANK UNREQUESTED) + PAYER MISMATCH + DUE ALERTS
// ============================================================================

test('v6.8.43 VAT [4/8]: list_vat_queues returns 2 distinct queues with payer mismatch warning & overdue checkout alert', async () => {
  const mod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const db = createMockFirestore();
  seedBaseStaffAndConfig(db);

  // Order 1: Has VAT request + bank payer differs from guest/company + past checkout -> Queue 1 with payerMismatchWarning & overdue
  db.setDoc('ops_orders/TIMESBK000701', {
    orderCode: 'TIMESBK000701',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    guestRepName: 'Lê Thu Hà',
    primaryServiceName: 'InterContinental Đà Nẵng',
    bookingDate: '2026-10-01',
    checkIn: '2026-10-10',
    checkOut: '2026-10-12',
    totalReceivable: 20000000,
    actualReceived: 20000000,
    totalNet: 16000000,
    orderProfit: 4000000,
    commission: 400000,
    totalPayable: 16000000,
    actualPaid: 16000000,
    supplierFunds: 5000000,
    directorDebt: 1000000,
    reserveFunds: 500000,
    cashflow: 4000000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK000701', {
    requestId: 'VAT-TIMESBK000701',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK000701',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    guestRepName: 'Lê Thu Hà',
    taxCode: VALID_MST_1,
    companyName: 'CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG',
    companyAddress: '123 Nguyễn Huệ',
    buyerEmail: 'kt@anhduong.vn',
    totalReceivable: 20000000,
    totalNet: 16000000,
    orderProfit: 4000000,
    commission: 400000,
    totalPayable: 16000000,
    actualPaid: 16000000,
    supplierFunds: 5000000,
    directorDebt: 1000000,
    reserveFunds: 500000,
    cashflow: 4000000,
    status: 'requested'
  });
  db.setDoc('ops_vouchers_cash/PT0001', {
    voucherNo: 'PT0001',
    dataEnv: 'pilot',
    voucherType: 'PT',
    status: 'confirmed',
    orderCode: 'TIMESBK000701',
    accountGroup: 'COMPANY_ACCOUNT',
    amount: 20000000,
    payerName: 'PHAM VAN LA'
  });

  // Order 2: Received money into COMPANY_ACCOUNT but NO VAT request -> Queue 2
  db.setDoc('ops_orders/TIMESBK000702', {
    orderCode: 'TIMESBK000702',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    guestRepName: 'Đỗ Hoàng Nam',
    primaryServiceName: 'Vinpearl Nha Trang',
    bookingDate: '2026-10-05',
    checkIn: '2026-10-15',
    checkOut: '2026-10-17',
    totalReceivable: 14000000,
    actualReceived: 14000000,
    totalNet: 11000000,
    orderProfit: 3000000,
    totalPayable: 11000000,
    actualPaid: 5000000
  });
  db.setDoc('ops_vouchers_cash/PT0002', {
    voucherNo: 'PT0002',
    dataEnv: 'pilot',
    voucherType: 'PT',
    status: 'confirmed',
    orderCode: 'TIMESBK000702',
    accountGroup: 'COMPANY_ACCOUNT',
    amount: 14000000,
    payerName: 'DO HOANG NAM'
  });

  // Order 3: Received money into PERSONAL_ACCOUNT only, no VAT request -> NOT in Queue 2
  db.setDoc('ops_orders/TIMESBK000703', {
    orderCode: 'TIMESBK000703',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    guestRepName: 'Bùi Thị Lan',
    totalReceivable: 6000000,
    actualReceived: 6000000
  });
  db.setDoc('ops_vouchers_cash/PT0003', {
    voucherNo: 'PT0003',
    dataEnv: 'pilot',
    voucherType: 'PT',
    status: 'confirmed',
    orderCode: 'TIMESBK000703',
    accountGroup: 'PERSONAL_ACCOUNT',
    amount: 6000000,
    payerName: 'BUI THI LAN'
  });

  // Call as NV006 Tax Accountant
  const res = await callInvoicesApi(mod, db, {
    email: 'tax_nv006@timestravel.vn',
    body: { action: 'list_vat_queues' }
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.requestedQueue.length, 1);
  assert.equal(res.data.companyBankUnrequestedQueue.length, 1);

  const q1 = res.data.requestedQueue[0];
  assert.equal(q1.orderCode, 'TIMESBK000701');
  assert.equal(q1.payerMismatchWarning, true);
  assert.equal(q1.refundAndRecollectSuggested, true);
  assert.equal(q1.overdue, true);
  assert.equal(q1.totalReceivable, 20000000);

  // NV006 strict field isolation check on Queue 1
  for (const forbidden of [
    'totalNet', 'unitNet', 'orderProfit', 'commission',
    'totalPayable', 'actualPaid', 'supplierFunds', 'directorDebt',
    'reserveFunds', 'cashflow'
  ]) {
    assert.equal(q1[forbidden], undefined, `NV006 must NEVER see ${forbidden} in requestedQueue`);
  }

  const q2 = res.data.companyBankUnrequestedQueue[0];
  assert.equal(q2.orderCode, 'TIMESBK000702');
  assert.equal(q2.companyBankReceivedAmount, 14000000);
  assert.equal(q2.payerMismatchWarning, false);
  for (const forbidden of ['totalNet', 'orderProfit', 'totalPayable', 'actualPaid']) {
    assert.equal(q2[forbidden], undefined, `NV006 must NEVER see ${forbidden} in companyBankUnrequestedQueue`);
  }
});

// ============================================================================
// 5. EXPORT VAT EXCEL 2 TABS (EXACT 14 + 13 COLS, ZERO FORBIDDEN COLS, FORMULA SANITIZED)
// ============================================================================

test('v6.8.43 VAT [5/8]: export_vat_excel_2tabs returns exact 14+13 columns with ZERO actualReceived/NET/Profit/Commission & sanitizes formulas', async () => {
  const mod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const db = createMockFirestore();
  seedBaseStaffAndConfig(db);

  db.setDoc('ops_orders/TIMESBK000801', {
    orderCode: 'TIMESBK000801',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    guestRepName: '=SUM(A1:A5)',
    primaryServiceName: 'Furama Resort Đà Nẵng',
    bookingDate: '2026-11-01',
    checkIn: '2026-11-10',
    checkOut: '2026-11-12',
    totalReceivable: 10800000,
    actualReceived: 10800000,
    totalNet: 8500000,
    orderProfit: 2300000,
    commission: 230000,
    actualPaid: 8500000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK000801', {
    requestId: 'VAT-TIMESBK000801',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK000801',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    guestRepName: '=SUM(A1:A5)',
    taxCode: VALID_MST_1,
    companyName: '+CÔNG TY DU LỊCH ÁNH DƯƠNG',
    companyAddress: '123 Nguyễn Huệ',
    buyerEmail: 'kt@anhduong.vn',
    totalReceivable: 10800000,
    totalAmount: 10800000,
    vatRateApplied: 8,
    invoiceSymbol: '1C27TTT',
    invoiceNumber: '0000999',
    status: 'issued'
  });

  const res = await callInvoicesApi(mod, db, {
    email: 'tax_nv006@timestravel.vn',
    body: { action: 'export_vat_excel_2tabs' }
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.tab1.name, 'DANH SÁCH BOOKING');
  assert.equal(res.data.tab1.columns.length, 14);
  assert.equal(res.data.tab2.name, 'CHI TIẾT XUẤT HÓA ĐƠN');
  assert.equal(res.data.tab2.columns.length, 13);

  const row1 = res.data.tab1.rows[0];
  assert.equal(Object.keys(row1).length, 14);
  for (const forbidden of ['actualReceived', 'totalNet', 'orderProfit', 'profitVnd', 'commission', 'actualPaid', 'totalPayable']) {
    assert.equal(Object.prototype.hasOwnProperty.call(row1, forbidden), false, `Tab 1 row must NEVER include ${forbidden}`);
  }
  assert.equal(row1.guestRepName, "'=SUM(A1:A5)", 'Formula injection must be neutralized in Tab 1');
  assert.equal(row1.totalReceivable, 10800000);

  const row2 = res.data.tab2.rows[0];
  assert.equal(Object.keys(row2).length, 13);
  assert.equal(row2.companyName, "'+CÔNG TY DU LỊCH ÁNH DƯƠNG", 'Formula injection must be neutralized in Tab 2');
  assert.equal(row2.amountPreTax, 10000000);
  assert.equal(row2.vatRatePct, 8);
  assert.equal(row2.vatAmount, 800000);
  assert.equal(row2.totalAmount, 10800000);
  assert.equal(row2.invoiceSymbol, '1C27TTT');
  assert.equal(row2.invoiceNumber, '0000999');
});

// ============================================================================
// 6. NV007 PAYMENT ACCOUNTANT BLOCKED 403 FROM VAT ISSUE / QUEUES / EXPORT
// ============================================================================

test('v6.8.43 VAT [6/8]: NV007 Payment Accountant is blocked 403 from verify_or_issue, list_vat_queues & export_vat_excel_2tabs', async () => {
  const mod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const db = createMockFirestore();
  seedBaseStaffAndConfig(db);

  db.setDoc('ops_invoice_requests/VAT-TIMESBK000901', {
    requestId: 'VAT-TIMESBK000901',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK000901',
    taxCode: VALID_MST_1,
    companyName: 'CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG',
    status: 'requested'
  });

  const issueRes = await callInvoicesApi(mod, db, {
    email: 'pay_nv007@timestravel.vn',
    body: {
      action: 'verify_or_issue',
      requestId: 'VAT-TIMESBK000901',
      status: 'issued',
      invoiceNumber: '0000777'
    }
  });
  assert.equal(issueRes.status, 403);
  assert.equal(issueRes.data.error, 'ACCOUNTING_SUBROLE_FORBIDDEN');

  const queuesRes = await callInvoicesApi(mod, db, {
    email: 'pay_nv007@timestravel.vn',
    body: { action: 'list_vat_queues' }
  });
  assert.equal(queuesRes.status, 403);

  const exportRes = await callInvoicesApi(mod, db, {
    email: 'pay_nv007@timestravel.vn',
    body: { action: 'export_vat_excel_2tabs' }
  });
  assert.equal(exportRes.status, 403);
});

// ============================================================================
// 7. OpsInvoiceView UI: 2 QUEUES, STRICT MST FEEDBACK, PAYER MISMATCH, EXCEL 2-TAB BUTTON
// ============================================================================

test('v6.8.43 VAT [7/8]: OpsInvoiceView renders 2 queues, strict MST rejection (no green for 0000000000), payer mismatch banner & 2-tab Excel export', withDom(async (win, doc) => {
  const { renderOpsInvoiceView, validateVietnamTaxCodeStrictClient } = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  assert.equal(validateVietnamTaxCodeStrictClient('0000000000').ok, false);
  assert.equal(validateVietnamTaxCodeStrictClient('0000000000').errorCode, 'FAKE_TAX_CODE_REJECTED');
  assert.equal(validateVietnamTaxCodeStrictClient(VALID_MST_1).ok, true);

  let exportCalled = 0;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const mockClient = {
    async listVatQueues() {
      return {
        ok: true,
        requestedQueue: [
          {
            requestId: 'VAT-TIMESBK001101',
            orderCode: 'TIMESBK001101',
            status: 'requested',
            taxCode: VALID_MST_1,
            companyName: 'CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG',
            companyAddress: '123 Nguyễn Huệ',
            buyerEmail: 'kt@anhduong.vn',
            totalReceivable: 18000000,
            verificationStatus: 'unverified_manual',
            payerMismatchWarning: true,
            refundAndRecollectSuggested: true,
            payerName: 'NGUYEN VAN KHAC',
            payerMismatchReason: 'Người chuyển khoản (NGUYEN VAN KHAC) khác tên khách.',
            overdue: true,
            dueLabel: 'Quá hạn xuất HĐ (3 ngày sau check-out)',
            comments: []
          }
        ],
        companyBankUnrequestedQueue: [
          {
            orderCode: 'TIMESBK001102',
            guestRepName: 'Phạm Quỳnh Anh',
            serviceSummary: 'Pullman Đà Nẵng',
            totalReceivable: 12000000,
            companyBankReceivedAmount: 12000000,
            salesName: 'Nguyễn Sales 1',
            payerMismatchWarning: false
          }
        ]
      };
    },
    async listInvoiceRequests() {
      return { ok: true, requests: [] };
    },
    async listOrders() {
      return { ok: true, orders: [{ orderCode: 'TIMESBK001102', guestRepName: 'Phạm Quỳnh Anh', totalReceivable: 12000000 }] };
    },
    async exportVatExcel2Tabs() {
      exportCalled += 1;
      return {
        ok: true,
        fileName: 'TimesTravel_VAT_2Tabs_test.xlsx',
        sheets: [
          { name: 'DANH SÁCH BOOKING', columns: [{ key: 'orderCode', header: 'Mã booking' }], rows: [{ orderCode: 'TIMESBK001101' }] },
          { name: 'CHI TIẾT XUẤT HÓA ĐƠN', columns: [{ key: 'orderCode', header: 'Mã booking' }], rows: [{ orderCode: 'TIMESBK001101' }] }
        ]
      };
    }
  };

  const cleanup = await renderOpsInvoiceView(host, {
    doc,
    client: mockClient,
    actor: { staffId: 'NV006', staffRole: 'accountant_tax', accountingSubrole: 'accountant_tax', isTaxAccountant: true, isAccountant: true }
  }, { orderCode: 'TIMESBK001101' });
  await tick(40);

  // Verify 2 queue tabs rendered
  const tabReq = host.querySelector('[data-vat-queue-tab="REQUESTED"]');
  const tabUnreq = host.querySelector('[data-vat-queue-tab="UNREQUESTED_COMPANY"]');
  assert.ok(tabReq && tabReq.textContent.includes('Có yêu cầu VAT'));
  assert.ok(tabUnreq && tabUnreq.textContent.includes('TK Công ty chưa yêu cầu VAT'));

  // Verify verification badge shows Chưa xác thực GDT & payer mismatch warning banner with Đề xuất hoàn & thu lại đúng TK
  const verBadge = host.querySelector('[data-mst-verification="unverified_manual"]');
  assert.ok(verBadge && verBadge.textContent.includes('Chưa xác thực GDT'));
  const mismatchBanner = host.querySelector('[data-payer-mismatch="true"]');
  assert.ok(mismatchBanner && mismatchBanner.textContent.includes('Đề xuất hoàn & thu lại đúng TK'));

  // Test fake MST 0000000000 lookup -> red alert, NEVER green
  const mstInput = host.querySelector('[data-field="taxCode"]');
  const lookupBtn = host.querySelector('[data-action="lookup-mst"]');
  mstInput.value = '0000000000';
  mstInput.dispatchEvent(new win.Event('input', { bubbles: true }));
  lookupBtn.click();
  await tick(20);
  const mstFb = host.querySelector('[data-mst-feedback="failed"]');
  assert.ok(mstFb, 'Fake MST 0000000000 must display failed feedback');
  assert.ok(mstFb.className.includes('ops-alert-red'), 'Fake MST must show red alert');
  assert.equal(mstFb.className.includes('ops-alert-green'), false, 'Fake MST must NEVER show green check');

  // Switch to Queue 2 (TK Công ty chưa yêu cầu VAT)
  tabUnreq.click();
  await tick(20);
  assert.ok(host.querySelector('[data-unrequested-order="TIMESBK001102"]'), 'Queue 2 must show unrequested company bank order');

  // Click Xuất Excel VAT 2 tab button
  const exportBtn = host.querySelector('[data-action="export-vat-excel-2tabs"]');
  assert.ok(exportBtn);
  exportBtn.click();
  await tick(40);
  assert.equal(exportCalled, 1, 'exportVatExcel2Tabs API must be called');

  cleanup();
}));

// ============================================================================
// 8. OpsOrderListView UI: WHITE VS RED VAT BADGE + NV006/NV007 COLUMN ISOLATION
// ============================================================================

test('v6.8.43 VAT [8/8]: OpsOrderListView renders white bordered vs red VAT badges and enforces NV006/NV007 column isolation', withDom(async (win, doc) => {
  const { renderOpsOrderListView, resolveOrderVatBadgeState, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  // Pure helper assertions (compatible with 1-click confirmed VAT badge in Thẻ 33 OpsVatShared)
  assert.equal(resolveOrderVatBadgeState({ vatStatus: 'requested' }).variant, 'requested');
  assert.equal(resolveOrderVatBadgeState({ vatStatus: 'requested' }).className, 'ops-vat-badge ops-vat-badge--requested');
  const issuedNoNum = resolveOrderVatBadgeState({ vatStatus: 'issued', invoiceNumber: '' });
  assert.equal(issuedNoNum.visible, true);
  assert.ok(issuedNoNum.variant === 'issued' || issuedNoNum.variant === 'requested');
  const issuedZeroNum = resolveOrderVatBadgeState({ vatStatus: 'issued', invoiceNumber: '0000000' });
  assert.equal(issuedZeroNum.visible, true);
  assert.ok(issuedZeroNum.variant === 'issued' || issuedZeroNum.variant === 'requested');
  assert.equal(resolveOrderVatBadgeState({ vatStatus: 'issued', invoiceNumber: '00001248' }).variant, 'issued');
  assert.equal(resolveOrderVatBadgeState({ vatStatus: 'issued', invoiceNumber: '00001248' }).className, 'ops-vat-badge ops-vat-badge--issued');
  assert.equal(resolveOrderVatBadgeState({ vatStatus: '' }).visible, false);

  const sampleOrders = [
    {
      orderCode: 'TIMESBK002001',
      orderType: 'BOOKING',
      status: 'confirmed',
      guestRepName: 'Khách VAT Chờ',
      primaryServiceName: 'Hotel A',
      bookingDate: '2026-12-01',
      checkIn: '2026-12-10',
      checkOut: '2026-12-12',
      totalReceivable: 10000000,
      actualReceived: 5000000,
      remainingReceivable: 5000000,
      totalPayable: 8000000,
      actualPaid: 4000000,
      orderProfit: 2000000,
      netMissingCount: 1,
      vatStatus: 'requested',
      invoiceStatus: 'requested'
    },
    {
      orderCode: 'TIMESBK002002',
      orderType: 'BOOKING',
      status: 'confirmed',
      guestRepName: 'Khách VAT Đã Xuất',
      primaryServiceName: 'Hotel B',
      bookingDate: '2026-12-02',
      checkIn: '2026-12-14',
      checkOut: '2026-12-16',
      totalReceivable: 15000000,
      actualReceived: 15000000,
      remainingReceivable: 0,
      totalPayable: 12000000,
      actualPaid: 12000000,
      orderProfit: 3000000,
      vatStatus: 'issued',
      invoiceStatus: 'issued',
      invoiceNumber: '00001248'
    }
  ];

  const makeMockClient = () => ({
    async listOrders() {
      return { ok: true, orders: sampleOrders, total: sampleOrders.length };
    },
    async listPendingAttachVouchers() { return { ok: true, items: [] }; }
  });

  // 8a. Render as NV006 Tax Accountant
  resetOpsOrderListState();
  const hostTax = doc.createElement('div');
  doc.body.appendChild(hostTax);
  const hTax = await renderOpsOrderListView(hostTax, {
    doc,
    client: makeMockClient(),
    actor: {
      email: 'tax_nv006@timestravel.vn',
      staffId: 'NV006',
      staffRole: 'accountant_tax',
      accountingSubrole: 'accountant_tax',
      isTaxAccountant: true,
      isAccountant: true,
      canSeeActualPaid: false
    }
  });
  await tick(60);

  const taxHeaders = Array.from(hostTax.querySelectorAll('table thead th')).map((th) => th.textContent.trim());
  const taxBodyText = hostTax.querySelector('table tbody')?.textContent || '';
  assert.ok(taxHeaders.includes('Phải thu') || (taxHeaders.includes('Thu khách') && taxBodyText.includes('Phải thu')), 'NV006 must see Phải thu');
  assert.ok(taxHeaders.includes('Đã thu') || (taxHeaders.includes('Thu khách') && taxBodyText.includes('Đã thu')), 'NV006 must see Đã thu');
  assert.equal(taxHeaders.includes('Tổng chi'), false, 'NV006 must NOT see Tổng chi (NET)');
  assert.equal(taxHeaders.includes('Chi NCC'), false, 'NV006 must NOT see Chi NCC (NET)');
  assert.equal(taxHeaders.includes('Đã chi'), false, 'NV006 must NOT see Đã chi (Thực chi)');
  assert.equal(taxHeaders.includes('Lợi nhuận'), false, 'NV006 must NOT see Lợi nhuận');
  assert.equal(hostTax.querySelectorAll('[data-comm-status]').length, 0, 'NV006 must NOT see commission badges');
  assert.equal(hostTax.querySelectorAll('.tt-ol-net-warn-chip').length, 0, 'NV006 must NOT see Thiếu NET chip');

  // Verify white vs red VAT badges in DOM
  const reqRow = hostTax.querySelector('tr[data-order-code="TIMESBK002001"]');
  const issuedRow = hostTax.querySelector('tr[data-order-code="TIMESBK002002"]');
  const whiteBadge = reqRow?.querySelector('.ops-vat-badge--requested');
  const redBadge = issuedRow?.querySelector('.ops-vat-badge--issued');
  assert.ok(whiteBadge && whiteBadge.textContent === 'VAT', 'Pending VAT order must show white bordered VAT badge');
  assert.ok(redBadge && redBadge.textContent === 'VAT', 'Issued VAT order with real invoiceNumber must show red VAT badge');
  hTax.destroy();

  // 8b. Render as NV007 Payment Accountant (T29-M04 M04-04 7-column 1316px layout)
  resetOpsOrderListState();
  const hostPay = doc.createElement('div');
  doc.body.appendChild(hostPay);
  const hPay = await renderOpsOrderListView(hostPay, {
    doc,
    client: makeMockClient(),
    actor: {
      email: 'pay_nv007@timestravel.vn',
      staffId: 'NV007',
      staffRole: 'accountant_payment',
      accountingSubrole: 'accountant_payment',
      isPaymentAccountant: true,
      isAccountant: true,
      canSeeActualPaid: true
    }
  });
  await tick(60);

  const payHeaders = Array.from(hostPay.querySelectorAll('table thead th')).map((th) => th.textContent.trim());
  const payBodyText = hostPay.querySelector('table tbody')?.textContent || '';
  assert.ok(payHeaders.includes('Thu khách') && payBodyText.includes('Phải thu') && payBodyText.includes('Đã thu'), 'NV007 must see Thu khách (Phải thu & Đã thu)');
  assert.ok(payHeaders.includes('Chi NCC') && payBodyText.includes('Phải chi') && payBodyText.includes('Đã chi'), 'NV007 must see Chi NCC (Phải chi & Đã chi)');
  assert.ok(payHeaders.includes('Hạn thanh toán'), 'NV007 must see Hạn thanh toán');
  assert.equal(payHeaders.includes('Lợi nhuận'), false, 'NV007 must NOT see Lợi nhuận');
  assert.equal(hostPay.querySelectorAll('[data-comm-status]').length, 0, 'NV007 must NOT see commission badges');
  assert.equal(hostPay.querySelectorAll('.tt-ol-net-warn-chip').length, 0, 'NV007 must NOT see Thiếu NET chip');
  hPay.destroy();
}));
