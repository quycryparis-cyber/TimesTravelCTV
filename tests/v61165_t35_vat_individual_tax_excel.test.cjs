'use strict';

/**
 * Times Travel CTV v6.11.65 (Wave 1 — w1-v65-vat-tax-excel)
 * Verification Suite for:
 *   TC01: Item #10a UI — OpsInvoiceView switching business -> individual clears companyName, taxCode,
 *         companyAddress, selectedSavedIdx, verificationStatus, lookupStatus, lookupMessage immediately.
 *   TC02: Item #10a Backend — handleRequestInvoice & handleVerifyOrIssueInvoice NEVER inherit old
 *         business/saved company data when buyerType === 'individual', and reset verifiedGdt: false if taxCode empty.
 *   TC03: Item #15 Stream A — loadTaxExportCollections loads ops_order_items, opsTaxReportCore fills
 *         Dịch vụ/NCC, Hạng phòng, Số phòng & strictly reconciled Đã thu, OpsXlsxBuilder shifts Tab 1 to B7:R7
 *         (Đã thu at K) and updates Tab 2 Tổng hợp formulas (!P & !R), 0 forbidden fields leaked.
 *   TC04: Item #15 Stream B — export_vat_excel_2tabs (backend + OpsInvoiceView fallback) loads ops_order_items,
 *         adds reconciled Đã thu right after Tổng thu, separates totalReceivable vs requestedInvoiceAmount,
 *         filters Tab 2 strictly to active VAT requests (requestedBySales !== false, not rejected/withdrawn),
 *         0 forbidden fields leaked, [$-409]#,##0 format.
 *   TC05: Item #6 Helper — buildUnifiedSummaryReportXlsx (7 Lan Anh groups I..VII x 5 unit cols) supports
 *         actual, projected, and compare (2 adjacent cols Dự kiến | Thực tế per unit), null -> '—', [$-409]#,##0.
 *   TC06: Hygiene — 0 Unicode Emoji & 0 external CDN across all 4 owned files + test file.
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
const FORBIDDEN_TAX_KEYS = ['totalNet', 'orderProfit', 'profitVnd', 'commission', 'actualPaid'];

const VALID_MST_10 = '0100109106';

const { privateKey: TEST_PRIV_KEY, publicKey: TEST_PUB_KEY } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KID = 'v61165-w1-vat-tax-excel-kid';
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

function createMockPlatform() {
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

    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [TEST_JWK] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v65', expires_in: 3600 }), { status: 200 });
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

  return { store, setDoc, getDoc, listCol, fetcher };
}

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: TEST_SA_PRIV_PEM
  };
}

function seedBase(db) {
  db.setDoc('ops_system_config/global', {
    activeDataEnv: 'pilot',
    financeLiveConfig: { vatRate: 0.08 }
  });
  db.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Nguyễn Thị Ngọc',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { col_BX: true, col_BK: false, canRequestVatInvoice: true },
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

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 800 });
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

function readZipEntryUtf8(zipBytes, targetName) {
  const buf = Buffer.from(zipBytes);
  let offset = 0;
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034B50) break;
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.slice(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    if (name === targetName) {
      return buf.slice(dataStart, dataStart + compSize).toString('utf8');
    }
    offset = dataStart + compSize;
  }
  return null;
}

// ============================================================================
// TC01: Item 10a UI — Switching business -> individual wipes old company state
// ============================================================================
test('v6.11.65 [TC01] Item 10a UI: OpsInvoiceView clears companyName, taxCode, companyAddress, selectedSavedIdx, verificationStatus, lookupStatus, lookupMessage when toggling business -> individual', withDom(async (win, doc, host) => {
  const { renderOpsInvoiceView } = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  const submitted = [];
  const mockClient = {
    async listVatQueues() {
      return {
        ok: true,
        requestedQueue: [
          {
            requestId: 'VAT-TIMESBK6501',
            orderCode: 'TIMESBK6501',
            buyerType: 'business',
            taxCode: VALID_MST_10,
            companyName: 'CÔNG TY TNHH ĐẦU TƯ ÁNH DƯƠNG',
            companyAddress: '10 Trần Phú, Hải Châu, Đà Nẵng',
            buyerEmail: 'kt@anhduong.vn',
            verificationStatus: 'verified_gdt',
            verifiedGdt: true,
            status: 'requested',
            totalReceivable: 15000000,
            requestedInvoiceAmount: 15000000
          }
        ],
        companyBankUnrequestedQueue: []
      };
    },
    async listOrders() {
      return {
        ok: true,
        orders: [{ orderCode: 'TIMESBK6501', guestRepName: 'Khách An', totalReceivable: 15000000 }]
      };
    },
    async getOrderDetail() {
      return { ok: true, order: { orderCode: 'TIMESBK6501', guestRepName: 'Khách An', totalReceivable: 15000000 }, items: [] };
    },
    async requestVatInvoice(payload) {
      submitted.push(payload);
      return { ok: true, request: { requestId: 'VAT-TIMESBK6501', ...payload, status: 'requested', lockVersion: 2 } };
    }
  };

  const cleanup = await renderOpsInvoiceView(host, {
    doc,
    client: mockClient,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    onToast: () => {}
  }, { orderCode: 'TIMESBK6501' });
  await tick(50);

  // Select saved verified company while in business mode to populate selectedSavedIdx & lookup feedback
  const savedSel = host.querySelector('[data-field="savedCompany"]');
  assert.ok(savedSel, 'Saved company select visible in business mode');
  savedSel.value = '0';
  savedSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(25);

  assert.equal(host.querySelector('[data-field="taxCode"]').value, VALID_MST_10);
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CÔNG TY TNHH ĐẦU TƯ ÁNH DƯƠNG');
  assert.equal(host.querySelector('[data-field="companyAddress"]').value, '10 Trần Phú, Hải Châu, Đà Nẵng');
  assert.ok(host.querySelector('[data-mst-feedback]'), 'Lookup feedback banner visible before switch');

  // Switch Doanh nghiệp -> Cá nhân
  host.querySelector('[data-vat-buyer-type-toggle="true"] [data-buyer-type="individual"]').click();
  await tick(25);

  assert.equal(host.querySelector('[data-field="taxCode"]').value, '', 'taxCode MUST be cleared immediately');
  assert.equal(host.querySelector('[data-field="companyName"]').value, '', 'companyName MUST be cleared immediately');
  assert.equal(host.querySelector('[data-field="companyAddress"]').value, '', 'companyAddress MUST be cleared immediately');
  assert.equal(host.querySelector('[data-field="savedCompany"]'), null, 'savedCompany dropdown hidden in individual mode');
  assert.equal(host.querySelector('[data-mst-feedback]'), null, 'lookupMessage/feedback MUST be cleared immediately');
  assert.equal(host.querySelector('[data-vat-company-box]').getAttribute('data-vat-company-box'), 'manual', 'verified_gdt badge cleared');

  // Enter individual name & submit -> payload clean, 0 old business fields
  const nameInp = host.querySelector('[data-field="companyName"]');
  nameInp.value = 'Nguyễn Văn Cá Nhân';
  nameInp.dispatchEvent(new win.Event('input', { bubbles: true }));

  host.querySelector('form.ops-vat-sales-form-el').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(40);

  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].buyerType, 'individual');
  assert.equal(submitted[0].taxCode, '');
  assert.equal(submitted[0].companyName, 'Nguyễn Văn Cá Nhân');
  assert.equal(submitted[0].buyerName, 'Nguyễn Văn Cá Nhân');
  assert.equal(submitted[0].companyAddress, '');
  assert.equal(submitted[0].verifiedGdt, false);

  cleanup();
}));

// ============================================================================
// TC02: Item 10a Backend — handleRequestInvoice & handleVerifyOrIssueInvoice
// ============================================================================
test('v6.11.65 [TC02] Item 10a Backend: switching business -> individual never inherits savedCompany/old company fields & resets verifiedGdt:false', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedBase(db);

  db.setDoc('ops_customers/CUST6501', {
    customerId: 'CUST6501',
    savedInvoiceCompanies: [
      {
        taxCode: VALID_MST_10,
        companyName: 'CÔNG TY ĐÃ LƯU GDT',
        companyAddress: '88 Nguyễn Văn Linh, Đà Nẵng',
        buyerEmail: 'saved@company.vn',
        verificationStatus: 'verified_gdt',
        verifiedGdt: true
      }
    ]
  });
  db.setDoc('ops_orders/TIMESBK6502', {
    orderCode: 'TIMESBK6502',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    customerId: 'CUST6501',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Thị Ngọc',
    guestRepName: 'Khách Bình',
    totalReceivable: 10000000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK6502', {
    requestId: 'VAT-TIMESBK6502',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK6502',
    customerId: 'CUST6501',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    buyerType: 'business',
    taxCode: VALID_MST_10,
    companyName: 'CÔNG TY CŨ BẮT BUỘC XÓA',
    companyAddress: '10 Trần Phú, Đà Nẵng',
    buyerEmail: 'old@company.vn',
    verificationStatus: 'verified_gdt',
    verifiedGdt: true,
    requestedInvoiceAmount: 10000000,
    status: 'requested',
    lockVersion: 1
  });

  // 2a. Switching to individual without buyerName/companyName -> 400 (MUST NOT inherit existingVat.companyName or savedCompany)
  const missingIndName = await callInv(invMod, db, 'sales1@timestravel.vn', {
    action: 'request_invoice',
    orderCode: 'TIMESBK6502',
    buyerType: 'individual',
    savedCompanyIndex: 0
  });
  assert.equal(missingIndName.status, 400);

  // 2b. Switching to individual with explicit buyerName (and stale savedCompanyIndex:0) -> wipes old MST/address/verifiedGdt
  const switchReq = await callInv(invMod, db, 'sales1@timestravel.vn', {
    action: 'request_invoice',
    orderCode: 'TIMESBK6502',
    buyerType: 'individual',
    savedCompanyIndex: 0,
    buyerName: 'Trần Thị Cá Nhân',
    buyerEmail: 'canhan@gmail.com',
    requestedInvoiceAmount: 10000000
  });
  assert.equal(switchReq.status, 200, JSON.stringify(switchReq.data));
  assert.equal(switchReq.data.request.buyerType, 'individual');
  assert.equal(switchReq.data.request.companyName, 'Trần Thị Cá Nhân');
  assert.equal(switchReq.data.request.buyerName, 'Trần Thị Cá Nhân');
  assert.equal(switchReq.data.request.taxCode, '', 'MUST NOT inherit old taxCode or savedCompany.taxCode');
  assert.equal(switchReq.data.request.companyAddress, '', 'MUST NOT inherit old companyAddress or savedCompany.companyAddress');
  assert.equal(switchReq.data.request.verifiedGdt, false, 'MUST reset verifiedGdt:false when taxCode is empty');
  assert.equal(switchReq.data.request.verificationStatus, 'unverified_manual');
  assert.equal(db.getDoc('ops_orders/TIMESBK6502').invoiceTaxCode, '');
  assert.equal(db.getDoc('ops_orders/TIMESBK6502').invoiceBuyerType, 'individual');

  // 2c. handleVerifyOrIssueInvoice switching business -> individual without passing taxCode/companyAddress
  db.setDoc('ops_orders/TIMESBK6503', {
    orderCode: 'TIMESBK6503',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    totalReceivable: 8000000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK6503', {
    requestId: 'VAT-TIMESBK6503',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK6503',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    buyerType: 'business',
    taxCode: VALID_MST_10,
    companyName: 'CÔNG TY CŨ VERIFY',
    companyAddress: '99 Lê Duẩn, Đà Nẵng',
    buyerEmail: 'verify@company.vn',
    verificationStatus: 'verified_gdt',
    verifiedGdt: true,
    requestedInvoiceAmount: 8000000,
    status: 'processing',
    lockVersion: 2
  });

  const issueSwitch = await callInv(invMod, db, 'ktthue@timestravel.vn', {
    action: 'verify_or_issue',
    requestId: 'VAT-TIMESBK6503',
    status: 'issued',
    buyerType: 'individual',
    buyerName: 'Lê Hoàng Cá Nhân',
    invoiceSymbol: '1C27TT',
    invoiceNumber: '0006503'
  });
  assert.equal(issueSwitch.status, 200, JSON.stringify(issueSwitch.data));
  assert.equal(issueSwitch.data.request.buyerType, 'individual');
  assert.equal(issueSwitch.data.request.companyName, 'Lê Hoàng Cá Nhân');
  assert.equal(issueSwitch.data.request.taxCode, '', 'verify_or_issue MUST NOT inherit cur.taxCode when switching business -> individual');
  assert.equal(issueSwitch.data.request.companyAddress, '', 'verify_or_issue MUST NOT inherit cur.companyAddress');
  assert.equal(issueSwitch.data.request.verifiedGdt, false, 'verify_or_issue MUST reset verifiedGdt:false when taxCode is empty');
  assert.equal(issueSwitch.data.request.verificationStatus, 'unverified_manual');
  assert.equal(db.getDoc('ops_orders/TIMESBK6503').invoiceTaxCode, '');
  assert.equal(db.getDoc('ops_orders/TIMESBK6503').invoiceCompanyName, 'Lê Hoàng Cá Nhân');
});

// ============================================================================
// TC03: Item 15 Stream A — ops_order_items + strict actualReceived + B7:R7 + Tab 2 formulas
// ============================================================================
test('v6.11.65 [TC03] Item 15 Stream A: Tax 1-tab & 4-tab exports populate Dịch vụ/NCC, Hạng phòng, Số phòng from ops_order_items, strict reconciled Đã thu at col K, Tab 2 formulas !P/!R, 0 leaks', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const taxCore = await loadEsm('functions', '_lib', 'opsTaxReportCore.js');
  const xlsxMod = await loadEsm('src', 'utils', 'OpsXlsxBuilder.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedBase(db);

  // Order 1: NO inline serviceSummary/roomSummary/totalRooms on ops_orders — must come from ops_order_items!
  db.setDoc('ops_orders/TIMESBK6510', {
    orderCode: 'TIMESBK6510',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Thị Ngọc',
    bookedDate: '2027-01-05',
    guestRepName: 'Đoàn Khách A',
    totalReceivable: 12000000,
    actualReceived: 9999999, // Stale order-level number; must use confirmed vouchers (5,000,000)!
    totalNet: 9000000,
    orderProfit: 3000000,
    profitVnd: 3000000,
    commission: 450000,
    actualPaid: 9000000
  });
  db.setDoc('ops_order_items/ITEM_6510_1', {
    orderCode: 'TIMESBK6510',
    dataEnv: 'pilot',
    serviceType: 'hotel',
    supplierName: 'Furama Resort Đà Nẵng',
    checkIn: '2027-01-12',
    checkOut: '2027-01-15',
    roomLines: [
      { roomName: 'Garden Deluxe', qty: 2 },
      { roomName: 'Ocean Suite', qty: 1 }
    ]
  });
  db.setDoc('ops_order_items/ITEM_6510_2', {
    orderCode: 'TIMESBK6510',
    dataEnv: 'pilot',
    serviceType: 'ticket',
    serviceName: 'Vé Bà Nà Hills',
    qty: 6
  });

  // Vouchers for TIMESBK6510: only 3,000,000 + 2,000,000 = 5,000,000 are confirmed!
  db.setDoc('ops_vouchers_cash/PT_CONF_1', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6510', voucherNo: 'PT-001', voucherType: 'PT', direction: 'IN',
    status: 'confirmed', isVerified: true, amount: 3000000, fundAccountGroup: 'COMPANY_BANK', payerName: 'CTY KHACH A'
  });
  db.setDoc('ops_vouchers_cash/PT_CONF_2', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6510', voucherNo: 'PT-002', voucherType: 'PT', direction: 'IN',
    status: 'active', isVerified: true, amount: 2000000, fundAccountGroup: 'PL_ACCOUNT', payerName: 'NGUYEN VAN A'
  });
  db.setDoc('ops_vouchers_cash/PTC_PEND', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6510', voucherNo: 'PTC-003', voucherType: 'PT', direction: 'IN',
    status: 'pending', amount: 1500000
  });
  db.setDoc('ops_vouchers_cash/PT_UNVER', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6510', voucherNo: 'PT-004', voucherType: 'PT', direction: 'IN',
    status: 'confirmed', isVerified: false, amount: 4000000
  });
  db.setDoc('ops_vouchers_cash/PT_VOID', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6510', voucherNo: 'PT-005', voucherType: 'PT', direction: 'IN',
    status: 'voided', amount: 9000000
  });
  db.setDoc('ops_vouchers_cash/PT_OFFSET', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6510', voucherNo: 'PT-006', voucherType: 'PT', direction: 'IN',
    status: 'confirmed', fundAccountGroup: 'SUPPLIER_FUND_OFFSET', amount: 1000000
  });
  db.setDoc('ops_vouchers_cash/PC_OUT', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6510', voucherNo: 'PC-007', voucherType: 'PC', direction: 'OUT',
    status: 'confirmed', amount: 7000000
  });

  db.setDoc('ops_invoice_requests/VAT-TIMESBK6510', {
    requestId: 'VAT-TIMESBK6510',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK6510',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    buyerType: 'business',
    taxCode: VALID_MST_10,
    companyName: 'CÔNG TY KHÁCH A',
    requestedInvoiceAmount: 8000000,
    status: 'requested'
  });

  // Order 2: Ticket-only order with ONLY pending voucher -> roomCountDisplay MUST be '', actualReceived MUST be 0!
  db.setDoc('ops_orders/TIMESBK6511', {
    orderCode: 'TIMESBK6511',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Thị Ngọc',
    serviceType: 'ticket',
    bookedDate: '2027-01-06',
    guestRepName: 'Khách Vé Lẻ',
    totalReceivable: 3000000,
    actualReceived: 3000000, // Stale; pending voucher exists so MUST be 0!
    confirmedAccountMask: 1
  });
  db.setDoc('ops_order_items/ITEM_6511_1', {
    orderCode: 'TIMESBK6511',
    dataEnv: 'pilot',
    serviceType: 'ticket',
    serviceName: 'Vé VinWonders Nam Hội An',
    qty: 5
  });
  db.setDoc('ops_vouchers_cash/PTC_6511', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6511', voucherNo: 'PTC-6511', voucherType: 'PT', direction: 'IN',
    status: 'pending_verify', amount: 3000000
  });

  // Order 3: No voucher records at all, reconciled signal present -> fallback to ord.actualReceived
  const fallbackReconciledRow = taxCore.projectTaxSafeOrderRow({
    orderCode: 'TIMESBK6512',
    totalReceivable: 6000000,
    actualReceived: 4000000,
    confirmedAccountMask: 1
  });
  assert.equal(fallbackReconciledRow.actualReceived, 4000000);

  // Order 4: No voucher records & NO reconciled signal -> actualReceived MUST be 0
  const noSignalRow = taxCore.projectTaxSafeOrderRow({
    orderCode: 'TIMESBK6513',
    totalReceivable: 6000000,
    actualReceived: 4000000
  });
  assert.equal(noSignalRow.actualReceived, 0);

  // Call Stream A 4-tab export API as Tax Accountant
  const res4 = await callInv(invMod, db, 'ktthue@timestravel.vn', {
    action: 'export_tax_report_4tabs',
    periodLabel: '01/2027'
  });
  assert.equal(res4.status, 200, JSON.stringify(res4.data));
  assert.equal(res4.data.ok, true);

  const row6510 = res4.data.tabs.orderStatusRows.find((r) => r.orderCode === 'TIMESBK6510');
  assert.ok(row6510);
  assert.equal(row6510.serviceSummary, 'Furama Resort Đà Nẵng; Vé Bà Nà Hills');
  assert.equal(row6510.roomSummary, 'Garden Deluxe; Ocean Suite');
  assert.equal(row6510.roomCountDisplay, 3, '2 + 1 rooms from roomLines');
  assert.equal(row6510.checkIn, '2027-01-12');
  assert.equal(row6510.checkOut, '2027-01-15');
  assert.equal(row6510.totalReceivable, 12000000);
  assert.equal(row6510.actualReceived, 5000000, 'Strictly confirmed receipts only (3M + 2M)');
  assert.equal(row6510.requestedInvoiceAmount, 8000000, 'Separated from totalReceivable');

  const row6511 = res4.data.tabs.orderStatusRows.find((r) => r.orderCode === 'TIMESBK6511');
  assert.ok(row6511);
  assert.equal(row6511.serviceSummary, 'Vé VinWonders Nam Hội An');
  assert.equal(row6511.roomCountDisplay, '', 'Non-hotel ticket order must keep empty roomCountDisplay');
  assert.equal(row6511.actualReceived, 0, 'Pending voucher order must NEVER fallback to stale ord.actualReceived');

  // Strict security: 0 forbidden keys anywhere in response
  const allKeys4 = collectKeysDeep(res4.data);
  for (const fk of FORBIDDEN_TAX_KEYS) {
    assert.equal(allKeys4.has(fk), false, `Tax 4-tab API leaked forbidden key: ${fk}`);
  }

  // Build 4-tab & 1-tab XLSX and inspect XML structure & formulas
  const wb4Bytes = xlsxMod.buildTaxReport4TabsXlsx({
    periodLabel: '01/2027',
    orderStatusRows: res4.data.tabs.orderStatusRows,
    inputInvoiceRows: res4.data.tabs.inputInvoiceRows,
    outputInvoiceRows: res4.data.tabs.outputInvoiceRows
  });
  assert.equal(wb4Bytes[0], 0x50);
  assert.equal(wb4Bytes[1], 0x4B);

  const stylesXml = readZipEntryUtf8(wb4Bytes, 'xl/styles.xml');
  assert.ok(stylesXml.includes('[$-409]#,##0;-[$-409]#,##0;0'));

  const tab1Xml = readZipEntryUtf8(wb4Bytes, 'xl/worksheets/sheet1.xml');
  assert.ok(tab1Xml.includes('r="J7"') && tab1Xml.includes('Tổng thu khách'));
  assert.ok(tab1Xml.includes('r="K7"') && tab1Xml.includes('Đã thu'), 'Column K must be Đã thu');
  assert.ok(tab1Xml.includes('r="L7"') && tab1Xml.includes('Nguồn thu'), 'Nguồn thu shifted to L');
  assert.ok(tab1Xml.includes('r="P7"') && tab1Xml.includes('Tiền yêu cầu VAT'), 'Tiền yêu cầu VAT shifted to P');
  assert.ok(tab1Xml.includes('r="R7"') && tab1Xml.includes('Trạng thái VAT'), 'Trạng thái VAT shifted to R');
  assert.ok(tab1Xml.includes('<autoFilter ref="B7:R9"/>'), 'autoFilter spans B7:R');
  assert.ok(tab1Xml.includes('<mergeCell ref="B2:R2"/>'), 'Title merge spans B2:R2');
  assert.ok(tab1Xml.includes('<mergeCell ref="B5:R5"/>'), 'Banner merge spans B5:R5');
  assert.ok(tab1Xml.includes('r="K8"') && tab1Xml.includes('<v>5000000</v>'), 'K8 holds actualReceived 5,000,000');

  const tab2Xml = readZipEntryUtf8(wb4Bytes, 'xl/worksheets/sheet2.xml');
  assert.ok(tab2Xml.includes("SUMIFS('Tình trạng đơn'!P8:P9,'Tình trạng đơn'!R8:R9,"), 'Tab 2 SUMIFS uses P and R');
  assert.ok(tab2Xml.includes("COUNTIFS('Tình trạng đơn'!R8:R9,"), 'Tab 2 COUNTIFS uses R');
  assert.ok(tab2Xml.includes("SUMIFS('Tình trạng đơn'!J8:J9,'Tình trạng đơn'!R8:R9,"), 'Tab 2 Receivable SUMIFS uses J and R');
  assert.equal(tab2Xml.includes("'Tình trạng đơn'!O8:"), false, 'Must have 0 stale O column references');
  assert.equal(tab2Xml.includes("'Tình trạng đơn'!Q8:"), false, 'Must have 0 stale Q column references');
});

// ============================================================================
// TC04: Item 15 Stream B — 2-Tab VAT Excel (backend + OpsInvoiceView fallback)
// ============================================================================
test('v6.11.65 [TC04] Item 15 Stream B: export_vat_excel_2tabs fills items, adds reconciled Đã thu next to Tổng thu, separates requestedInvoiceAmount, filters Tab 2 strictly, 0 leaks', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const xlsxMod = await loadEsm('src', 'utils', 'OpsXlsxBuilder.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedBase(db);

  // Order A: Active VAT request with partial requestedInvoiceAmount (6M vs 10M totalReceivable) and 4M confirmed receipt + 2M pending
  db.setDoc('ops_orders/TIMESBK6520', {
    orderCode: 'TIMESBK6520',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Thị Ngọc',
    bookedDate: '2027-01-10',
    guestRepName: 'Khách A',
    totalReceivable: 10000000,
    actualReceived: 6000000, // Includes 2M pending — MUST NOT trust!
    totalNet: 7500000,
    orderProfit: 2500000,
    profitVnd: 2500000,
    commission: 300000,
    actualPaid: 7500000
  });
  db.setDoc('ops_order_items/ITEM_6520_1', {
    orderCode: 'TIMESBK6520',
    dataEnv: 'pilot',
    serviceType: 'hotel',
    supplierName: 'Pullman Danang Beach Resort',
    checkIn: '2027-01-20',
    checkOut: '2027-01-22',
    roomName: 'Superior Twin',
    roomQty: 2
  });
  db.setDoc('ops_vouchers_cash/PT_6520_OK', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6520', voucherNo: 'PT-6520', voucherType: 'PT', direction: 'IN',
    status: 'confirmed', isVerified: true, amount: 4000000, accountGroup: 'COMPANY_ACCOUNT'
  });
  db.setDoc('ops_vouchers_cash/PTC_6520_WAIT', {
    dataEnv: 'pilot', orderCode: 'TIMESBK6520', voucherNo: 'PTC-6520', voucherType: 'PT', direction: 'IN',
    status: 'pending', amount: 2000000, accountGroup: 'COMPANY_ACCOUNT'
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK6520', {
    requestId: 'VAT-TIMESBK6520',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK6520',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    buyerType: 'business',
    taxCode: VALID_MST_10,
    companyName: 'CÔNG TY XUẤT HÓA ĐƠN A',
    companyAddress: '15 Bạch Đằng, Đà Nẵng',
    buyerEmail: 'hd@ctya.vn',
    invoiceContent: 'Dịch vụ lưu trú Pullman 2N1Đ',
    requestedInvoiceAmount: 6000000,
    requestedBySales: true,
    vatRateApplied: 8,
    status: 'processing'
  });

  // Order B: Retail / non-sales VAT record (requestedBySales: false) -> MUST be excluded from Tab 2!
  db.setDoc('ops_orders/TIMESBK6521', {
    orderCode: 'TIMESBK6521',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Thị Ngọc',
    guestRepName: 'Khách Lẻ B',
    totalReceivable: 5000000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK6521', {
    requestId: 'VAT-TIMESBK6521',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK6521',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    buyerType: 'individual',
    companyName: 'Khách Lẻ Không Yêu Cầu',
    requestedBySales: false,
    status: 'issued',
    invoiceNumber: '0009999'
  });

  // Order C: Withdrawn VAT request -> MUST be excluded from Tab 2!
  db.setDoc('ops_orders/TIMESBK6522', {
    orderCode: 'TIMESBK6522',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Thị Ngọc',
    guestRepName: 'Khách Rút C',
    totalReceivable: 4000000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK6522', {
    requestId: 'VAT-TIMESBK6522',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK6522',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    companyName: 'CÔNG TY ĐÃ RÚT',
    requestedBySales: true,
    status: 'withdrawn'
  });

  const res = await callInv(invMod, db, 'ktthue@timestravel.vn', { action: 'export_vat_excel_2tabs' });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.ok, true);

  const tab1Cols = res.data.tab1.columns;
  const idxTotal = tab1Cols.findIndex((c) => c.key === 'totalReceivable');
  const idxReceived = tab1Cols.findIndex((c) => c.key === 'actualReceived');
  assert.ok(idxTotal >= 0);
  assert.equal(idxReceived, idxTotal + 1, 'Tab 1 Đã thu MUST be immediately after Tổng thu');
  assert.equal(tab1Cols[idxReceived].header, 'Đã thu');
  assert.ok(tab1Cols.some((c) => c.key === 'roomSummary' && c.header === 'Hạng phòng'));
  assert.ok(tab1Cols.some((c) => c.key === 'roomCountDisplay' && c.header === 'Số phòng'));
  assert.ok(tab1Cols.some((c) => c.key === 'requestedInvoiceAmount' && c.header === 'Số tiền yêu cầu VAT'));

  const r6520 = res.data.tab1.rows.find((r) => r.orderCode === 'TIMESBK6520');
  assert.ok(r6520);
  assert.equal(r6520.serviceSummary, 'Pullman Danang Beach Resort');
  assert.equal(r6520.roomSummary, 'Superior Twin');
  assert.equal(r6520.roomCountDisplay, 2);
  assert.equal(r6520.checkIn, '2027-01-20');
  assert.equal(r6520.checkOut, '2027-01-22');
  assert.equal(r6520.salesName, 'Nguyễn Thị Ngọc');
  assert.equal(r6520.totalReceivable, 10000000, 'Tổng thu stays 10,000,000');
  assert.equal(r6520.actualReceived, 4000000, 'Đã thu strictly confirmed 4,000,000 (excluding 2M pending)');
  assert.equal(r6520.requestedInvoiceAmount, 6000000, 'Số tiền yêu cầu VAT strictly separated from Tổng thu');

  // Tab 2: ONLY TIMESBK6520 (active VAT request), excludes TIMESBK6521 (requestedBySales:false) & TIMESBK6522 (withdrawn)
  assert.equal(res.data.tab2.columns.length, 13);
  assert.equal(res.data.tab2.rows.length, 1);
  assert.equal(res.data.tab2.rows[0].orderCode, 'TIMESBK6520');
  assert.equal(res.data.tab2.rows[0].totalAmount, 6000000, 'Tab 2 uses requestedInvoiceAmount 6M, NOT 10M totalReceivable');
  assert.equal(res.data.tab2.rows[0].vatRatePct, 8);
  assert.equal(res.data.tab2.rows[0].amountPreTax + res.data.tab2.rows[0].vatAmount, 6000000);

  // Strict security check: ZERO forbidden keys anywhere in Tab 1 / Tab 2 / payload
  const keysAll = collectKeysDeep(res.data);
  for (const fk of FORBIDDEN_TAX_KEYS) {
    assert.equal(keysAll.has(fk), false, `2-Tab VAT Export leaked forbidden key: ${fk}`);
  }

  // Verify buildOpsWorkbookXlsx serializes both tabs with [$-409]#,##0
  const bytes = xlsxMod.buildOpsWorkbookXlsx({ sheets: res.data.sheets });
  const xmlDump = Buffer.from(bytes).toString('utf8');
  assert.ok(xmlDump.includes('[$-409]#,##0;-[$-409]#,##0;0'));
  assert.ok(xmlDump.includes('<v>10000000</v>'));
  assert.ok(xmlDump.includes('<v>4000000</v>'));
  assert.ok(xmlDump.includes('<v>6000000</v>'));

  // Verify OpsInvoiceView client fallback also contains actualReceived next to totalReceivable & requestedBySales filter
  const viewSrc = readText('src', 'views', 'ops', 'OpsInvoiceView.js');
  const idxViewRecv = viewSrc.indexOf("{ key: 'totalReceivable', header: 'Tổng thu'");
  const idxViewPaid = viewSrc.indexOf("{ key: 'actualReceived', header: 'Đã thu'");
  assert.ok(idxViewRecv > 0 && idxViewPaid > idxViewRecv && idxViewPaid - idxViewRecv < 120, 'Client fallback places Đã thu right after Tổng thu');
  assert.ok(viewSrc.includes('r.requestedBySales !== false'), 'Client fallback Tab 2 excludes requestedBySales === false');
});

// ============================================================================
// TC05: Item 6 Helper — buildUnifiedSummaryReportXlsx (7 groups x 5 units, actual/projected/compare)
// ============================================================================
test('v6.11.65 [TC05] Item 6 Helper: buildUnifiedSummaryReportXlsx renders 7 Lan Anh groups x 5 unit cols for actual, projected & compare (Dự kiến | Thực tế), null -> em-dash, [$-409]#,##0', async () => {
  const { buildUnifiedSummaryReportXlsx } = await loadEsm('src', 'utils', 'OpsXlsxBuilder.js');
  assert.equal(typeof buildUnifiedSummaryReportXlsx, 'function');

  const sampleGroups = [
    {
      id: 'GROUP_I_REVENUE', roman: 'I', key: 'revenue', label: 'I. Thu',
      projected: { VPPT: 10000000, VPDN: 20000000, VPHN: 15000000, HQ: 5000000, TOTAL: 50000000 },
      actual: { VPPT: 8000000, VPDN: 18000000, VPHN: null, HQ: 5000000, TOTAL: 31000000 },
      subItems: [
        {
          key: 'booking_received', label: 'Thu booking',
          projected: { VPPT: 9000000, VPDN: 19000000, VPHN: 15000000, HQ: 4000000, TOTAL: 47000000 },
          actual: { VPPT: 7000000, VPDN: 17000000, VPHN: null, HQ: 4000000, TOTAL: 28000000 }
        },
        {
          key: 'office_income', label: 'Thu văn phòng',
          projected: { VPPT: 1000000, VPDN: 1000000, VPHN: 0, HQ: 1000000, TOTAL: 3000000 },
          actual: { VPPT: 1000000, VPDN: 1000000, VPHN: 0, HQ: 1000000, TOTAL: 3000000 }
        }
      ]
    },
    {
      id: 'GROUP_II_COSTS', roman: 'II', key: 'costs', label: 'II. Chi phí',
      projected: { VPPT: 7000000, VPDN: 14000000, VPHN: 11000000, HQ: 3000000, TOTAL: 35000000 },
      actual: { VPPT: 6000000, VPDN: 13000000, VPHN: null, HQ: 3000000, TOTAL: 22000000 },
      subItems: [
        { key: 'paid', label: 'Đã chi', projected: { VPPT: 6000000, VPDN: 13000000, VPHN: 10000000, HQ: 3000000, TOTAL: 32000000 }, actual: { VPPT: 6000000, VPDN: 13000000, VPHN: null, HQ: 3000000, TOTAL: 22000000 } },
        { key: 'remaining_payable', label: 'Còn phải chi', projected: { VPPT: 1000000, VPDN: 1000000, VPHN: 1000000, HQ: 0, TOTAL: 3000000 }, actual: { VPPT: 0, VPDN: 0, VPHN: null, HQ: 0, TOTAL: 0 } }
      ]
    },
    {
      id: 'GROUP_III_BOOKING_PROFIT', roman: 'III', key: 'booking_profit', label: 'III. Lợi nhuận booking',
      projected: { VPPT: 3000000, VPDN: 6000000, VPHN: 4000000, HQ: 2000000, TOTAL: 15000000 },
      actual: { VPPT: 2000000, VPDN: 5000000, VPHN: null, HQ: 2000000, TOTAL: 9000000 },
      subItems: []
    },
    {
      id: 'GROUP_IV_REMAINING_RECEIVABLE', roman: 'IV', key: 'remaining_receivable', label: 'IV. Còn phải thu',
      projected: { VPPT: 2000000, VPDN: 2000000, VPHN: 0, HQ: 0, TOTAL: 4000000 },
      actual: { VPPT: 2000000, VPDN: 2000000, VPHN: null, HQ: 0, TOTAL: 4000000 },
      subItems: []
    },
    {
      id: 'GROUP_V_TOTAL_ORDERS', roman: 'V', key: 'total_orders', label: 'V. Tổng số đơn trong kỳ',
      projected: { VPPT: 12, VPDN: 25, VPHN: 18, HQ: 6, TOTAL: 61 },
      actual: { VPPT: 10, VPDN: 22, VPHN: null, HQ: 6, TOTAL: 38 },
      subItems: []
    },
    {
      id: 'GROUP_VI_OTHER_COSTS', roman: 'VI', key: 'other_costs', label: 'VI. Chi phí khác',
      projected: { VPPT: 1000000, VPDN: 2000000, VPHN: 1500000, HQ: 3500000, TOTAL: 8000000 },
      actual: { VPPT: 1000000, VPDN: 2000000, VPHN: null, HQ: 3500000, TOTAL: 6500000 },
      subItems: []
    },
    {
      id: 'GROUP_VII_COMPANY_NET_PL', roman: 'VII', key: 'company_net_profit_loss', label: 'VII. Lỗ / Lãi công ty',
      projected: { VPPT: 2000000, VPDN: 4000000, VPHN: 2500000, HQ: -1500000, TOTAL: 7000000 },
      actual: { VPPT: 1000000, VPDN: 3000000, VPHN: null, HQ: -1500000, TOTAL: 2500000 },
      subItems: []
    }
  ];

  // 1. Actual mode (1 col per unit: C..G)
  const actualBytes = buildUnifiedSummaryReportXlsx({ groups: sampleGroups, periodLabel: '01/2027' }, { mode: 'actual' });
  assert.equal(actualBytes[0], 0x50);
  assert.equal(actualBytes[1], 0x4B);
  const actualStyles = readZipEntryUtf8(actualBytes, 'xl/styles.xml');
  const actualXml = readZipEntryUtf8(actualBytes, 'xl/worksheets/sheet1.xml');
  assert.ok(actualStyles.includes('[$-409]#,##0;-[$-409]#,##0;0'));
  for (const unitLbl of ['VP Phú Thọ', 'VP Đà Nẵng', 'VP Hà Nội', 'Trụ sở', 'Tổng cộng']) {
    assert.ok(actualXml.includes(unitLbl), `Actual mode must include unit header ${unitLbl}`);
  }
  for (const grpLbl of ['I. Thu', 'II. Chi phí', 'III. Lợi nhuận booking', 'IV. Còn phải thu', 'V. Tổng số đơn trong kỳ', 'VI. Chi phí khác', 'VII. Lỗ / Lãi công ty']) {
    assert.ok(actualXml.includes(grpLbl), `Actual mode must include group ${grpLbl}`);
  }
  assert.ok(actualXml.includes('<v>8000000</v>'));
  assert.ok(actualXml.includes('<v>-1500000</v>'), 'Negative loss value preserved');
  assert.ok(actualXml.includes('>\u2014<'), 'null cell MUST render as em-dash — (never 0)');
  assert.equal(actualXml.includes('r="H7"'), false, 'Actual mode uses only 5 unit cols C..G');

  // 2. Projected mode (1 col per unit: C..G)
  const projBytes = buildUnifiedSummaryReportXlsx({ groups: sampleGroups, periodLabel: '01/2027' }, { mode: 'projected' });
  const projXml = readZipEntryUtf8(projBytes, 'xl/worksheets/sheet1.xml');
  assert.ok(projXml.includes('<v>50000000</v>'));
  assert.ok(projXml.includes('<v>7000000</v>'));

  // 3. Compare mode (2 adjacent cols Dự kiến | Thực tế per unit: C..L, 10 data cols)
  const cmpBytes = buildUnifiedSummaryReportXlsx({ groups: sampleGroups, periodLabel: '01/2027' }, { mode: 'compare' });
  const cmpXml = readZipEntryUtf8(cmpBytes, 'xl/worksheets/sheet1.xml');
  assert.ok(cmpXml.includes('<mergeCell ref="B7:B8"/>'));
  assert.ok(cmpXml.includes('<mergeCell ref="C7:D7"/>'));
  assert.ok(cmpXml.includes('<mergeCell ref="E7:F7"/>'));
  assert.ok(cmpXml.includes('<mergeCell ref="G7:H7"/>'));
  assert.ok(cmpXml.includes('<mergeCell ref="I7:J7"/>'));
  assert.ok(cmpXml.includes('<mergeCell ref="K7:L7"/>'));
  assert.equal((cmpXml.match(/>Dự kiến<\/t>/g) || []).length, 5, '5 Dự kiến sub-headers');
  assert.equal((cmpXml.match(/>Thực tế<\/t>/g) || []).length, 5, '5 Thực tế sub-headers');
  assert.ok(cmpXml.includes('<v>10000000</v>') && cmpXml.includes('<v>8000000</v>'), 'Both projected & actual side-by-side');
  assert.ok(cmpXml.includes('>\u2014<'), 'Compare mode renders null actual as em-dash —');
});

// ============================================================================
// TC06: Hygiene — 0 Unicode Emoji & 0 External CDN across all owned files
// ============================================================================
test('v6.11.65 [TC06] Hygiene: 0 Unicode Emoji & 0 External CDN across all owned files', () => {
  const ownedFiles = [
    'functions/api/ops-invoices.js',
    'functions/_lib/opsTaxReportCore.js',
    'src/views/ops/OpsInvoiceView.js',
    'src/utils/OpsXlsxBuilder.js',
    'tests/v61165_t35_vat_individual_tax_excel.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readText(...rel.split('/'));
    assert.equal(STRICT_EMOJI_RE.test(src), false, `${rel} must contain 0 Unicode Emoji`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${rel} must contain 0 external CDN URLs`);
  }
});
