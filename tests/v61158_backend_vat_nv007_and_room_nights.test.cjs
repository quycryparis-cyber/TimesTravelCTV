'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

async function loadEsm(...parts) {
  const abs = path.join(ROOT, ...parts);
  return import(`${pathToFileURL(abs).href}?t=${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
}

const RSA_PAIR = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const RSA_PUB_JWK = RSA_PAIR.publicKey.export({ format: 'jwk' });
const RSA_PRIV_PEM = RSA_PAIR.privateKey.export({ type: 'pkcs8', format: 'pem' });
const SA_KEY_PAIR = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA_PRIV_PEM = SA_KEY_PAIR.privateKey.export({ type: 'pkcs8', format: 'pem' });

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function mintJwt({ uid = 'u-test', email = 'test@timestravel.vn', name = 'Test User', role = 'sales' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'kid-v58-test' }));
  const payload = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    uid,
    email,
    name,
    role,
    iat: now - 30,
    exp: now + 3600
  }));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), RSA_PRIV_PEM);
  return `${signingInput}.${b64url(sig)}`;
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SA_PRIV_PEM,
    OPS_OAUTH_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    GOOGLE_OAUTH_CLIENT_ID: 'test-client.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: 'test-secret',
    ...extra
  };
}

function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return { integerValue: String(v) };
    return { doubleValue: v };
  }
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
  if (!fv || typeof fv !== 'object') return undefined;
  if ('nullValue' in fv) return null;
  if ('booleanValue' in fv) return Boolean(fv.booleanValue);
  if ('integerValue' in fv) return Number(fv.integerValue);
  if ('doubleValue' in fv) return Number(fv.doubleValue);
  if ('stringValue' in fv) return String(fv.stringValue);
  if ('arrayValue' in fv) return Array.isArray(fv.arrayValue?.values) ? fv.arrayValue.values.map(fromFsValue) : [];
  if ('mapValue' in fv) {
    const out = {};
    for (const [k, val] of Object.entries(fv.mapValue?.fields || {})) out[k] = fromFsValue(val);
    return out;
  }
  return undefined;
}

function fromFsFields(fields = {}) {
  const out = {};
  for (const [k, val] of Object.entries(fields || {})) out[k] = fromFsValue(val);
  return out;
}

function makeMockPlatform() {
  const store = new Map();
  const externalCalls = [];
  const docFullName = (p) => `projects/timestravelctv/databases/(default)/documents/${p}`;
  const pathFromName = (name) => {
    const marker = '/documents/';
    const idx = String(name || '').indexOf(marker);
    return idx >= 0 ? String(name).slice(idx + marker.length) : String(name || '');
  };
  const setDoc = (docPath, data) => {
    store.set(docPath, JSON.parse(JSON.stringify(data)));
  };
  const getDoc = (docPath) => {
    const hit = store.get(docPath);
    return hit ? JSON.parse(JSON.stringify(hit)) : null;
  };
  const listCol = (col) => {
    const prefix = `${col}/`;
    const out = [];
    for (const [k, v] of store.entries()) {
      if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
        out.push({ id: k.slice(prefix.length), data: JSON.parse(JSON.stringify(v)) });
      }
    }
    return out;
  };

  const fetcher = async (url, opts = {}) => {
    const u = String(url || '');
    const method = String(opts.method || 'GET').toUpperCase();

    if (u.includes('gmail.googleapis.com')) {
      externalCalls.push({ url: u, method });
    }
    if (u.includes('securetoken') || u.includes('jwk') || u.includes('robot/v1/metadata')) {
      return new Response(JSON.stringify({ keys: [{ ...RSA_PUB_JWK, kid: 'kid-v58-test', alg: 'RS256', use: 'sig' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes(':batchGet')) {
      const body = JSON.parse(opts.body || '{}');
      const docs = Array.isArray(body.documents) ? body.documents : [];
      const rows = docs.map((name) => {
        const p = pathFromName(name);
        if (store.has(p)) {
          return { found: { name, fields: toFsValue(store.get(p)).mapValue.fields } };
        }
        return { missing: name };
      });
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes(':commit')) {
      const body = JSON.parse(opts.body || '{}');
      const writes = Array.isArray(body.writes) ? body.writes : [];
      for (const w of writes) {
        if (w.update) {
          const p = pathFromName(w.update.name);
          const incoming = fromFsFields(w.update.fields || {});
          const maskPaths = w.updateMask?.fieldPaths;
          if (Array.isArray(maskPaths) && maskPaths.length > 0 && store.has(p)) {
            const cur = store.get(p) || {};
            const merged = { ...cur };
            for (const fp of maskPaths) {
              const cleanFp = String(fp || '').replace(/^`|`$/g, '');
              if (Object.prototype.hasOwnProperty.call(incoming, cleanFp)) {
                merged[cleanFp] = incoming[cleanFp];
              } else {
                delete merged[cleanFp];
              }
            }
            store.set(p, merged);
          } else {
            store.set(p, incoming);
          }
        } else if (w.delete) {
          store.delete(pathFromName(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: writes.map(() => ({})) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.includes(':runQuery')) {
      const body = JSON.parse(opts.body || '{}');
      const q = body.structuredQuery || {};
      const colId = q.from?.[0]?.collectionId || '';
      let docs = listCol(colId);
      const ff = q.where?.fieldFilter;
      if (ff) {
        const fp = ff.field?.fieldPath || '';
        const op = ff.op || 'EQUAL';
        const val = fromFsValue(ff.value);
        docs = docs.filter((d) => {
          const dv = d.data?.[fp];
          if (op === 'EQUAL') return dv === val;
          if (op === 'IN' && Array.isArray(val)) return val.includes(dv);
          return true;
        });
      }
      const rows = docs.map((d) => ({
        document: {
          name: docFullName(`${colId}/${d.id}`),
          fields: toFsValue(d.data).mapValue.fields
        }
      }));
      return new Response(JSON.stringify(rows.length ? rows : [{}]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const marker = '/documents/';
    const idx = u.indexOf(marker);
    if (idx >= 0) {
      const after = u.slice(idx + marker.length);
      const [rawPath] = after.split('?');
      const decodedPath = decodeURIComponent(rawPath);
      const segments = decodedPath.split('/').filter(Boolean);
      if (method === 'GET') {
        if (segments.length === 1) {
          const docs = listCol(segments[0]).map((d) => ({
            name: docFullName(`${segments[0]}/${d.id}`),
            fields: toFsValue(d.data).mapValue.fields
          }));
          return new Response(JSON.stringify({ documents: docs }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (store.has(decodedPath)) {
          return new Response(JSON.stringify({
            name: docFullName(decodedPath),
            fields: toFsValue(store.get(decodedPath)).mapValue.fields
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(opts.body || '{}');
        const incoming = fromFsFields(body.fields || {});
        const prev = store.get(decodedPath) || {};
        store.set(decodedPath, { ...prev, ...incoming });
        return new Response(JSON.stringify({
          name: docFullName(decodedPath),
          fields: toFsValue(store.get(decodedPath)).mapValue.fields
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
    }

    return new Response(JSON.stringify({ ok: false, error: 'MOCK_UNHANDLED', url: u }), { status: 404 });
  };

  return { store, externalCalls, setDoc, getDoc, listCol, fetcher };
}

function seedCoreActors(plat) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/linh_nv007@timestravel.vn', {
    email: 'linh_nv007@timestravel.vn',
    name: 'Phương Linh',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    layoutRole: 'Kế toán thanh toán',
    dataScope: 'all',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      canLoginKlv: true,
      canCreateEditOrder: true,
      canSendSupplierEmail: true,
      canManageVatInvoice: false,
      canRequestVatInvoice: true,
      col_BX: true,
      col_BK: false,
      canManagePaymentUnc: true
    }
  });
  plat.setDoc('portal_admins/nv007_nobx@timestravel.vn', {
    email: 'nv007_nobx@timestravel.vn',
    name: 'KTTT Không BX',
    staffId: 'NV097',
    staffRole: 'accountant_payment',
    layoutRole: 'Kế toán thanh toán',
    dataScope: 'all',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      canLoginKlv: true,
      canManageVatInvoice: false,
      canRequestVatInvoice: false,
      col_BX: false,
      col_BK: false,
      canManagePaymentUnc: true
    }
  });
  plat.setDoc('portal_admins/nv007_branch_dn@timestravel.vn', {
    email: 'nv007_branch_dn@timestravel.vn',
    name: 'KTTT Chi Nhánh ĐN',
    staffId: 'NV098',
    staffRole: 'accountant_payment',
    layoutRole: 'Kế toán thanh toán',
    dataScope: 'branch',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      canLoginKlv: true,
      canManageVatInvoice: false,
      canRequestVatInvoice: true,
      col_BX: true,
      col_BK: false,
      canManagePaymentUnc: true
    }
  });
  plat.setDoc('portal_admins/nv007_own@timestravel.vn', {
    email: 'nv007_own@timestravel.vn',
    name: 'KTTT Scope Own',
    staffId: 'NV099',
    staffRole: 'accountant_payment',
    layoutRole: 'Kế toán thanh toán',
    dataScope: 'own',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      canLoginKlv: true,
      canManageVatInvoice: false,
      canRequestVatInvoice: true,
      col_BX: true,
      col_BK: false,
      canManagePaymentUnc: true
    }
  });
  plat.setDoc('portal_admins/tax_nv006@timestravel.vn', {
    email: 'tax_nv006@timestravel.vn',
    name: 'Kế toán Thuế',
    staffId: 'NV006',
    staffRole: 'accountant_tax',
    layoutRole: 'Kế toán thuế',
    dataScope: 'all',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      canLoginKlv: true,
      canCreateEditOrder: false,
      canManageVatInvoice: true,
      canRequestVatInvoice: false,
      col_BK: true,
      col_BX: false
    }
  });
  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Nguyễn Sales 1',
    staffId: 'NV010',
    staffRole: 'sales',
    layoutRole: 'Sales',
    dataScope: 'own',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      canLoginKlv: true,
      canCreateEditOrder: true,
      canSendSupplierEmail: true,
      canRequestVatInvoice: true,
      canManageVatInvoice: false
    }
  });
  plat.setDoc('ops_suppliers/KS0001', {
    supplierCode: 'KS0001',
    name: 'Furama Resort Đà Nẵng',
    serviceType: 'hotel',
    bookingEmail: 'booking@furama.vn',
    emailVerifiedStatus: 'verified'
  });
  plat.setDoc('ops_suppliers/VE0001', {
    supplierCode: 'VE0001',
    name: 'Bà Nà Hills Sun World',
    serviceType: 'ticket',
    bookingEmail: 'ticket@sunworld.vn',
    emailVerifiedStatus: 'verified'
  });
}

async function callPost(mod, url, token, body, fetcher, envOverride = {}) {
  const res = await mod.onRequestPost({
    request: new Request(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    }),
    env: makeEnv(envOverride),
    fetcher
  });
  return { status: res.status, data: await res.json() };
}

test('v6.11.58 [1/5] NV007 (BX=TRUE, BK=FALSE, dataScope=all): full 4-step VAT workflow on assigned-scope order + strict BK isolation + no auto-lock on NV006 view', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform();
  seedCoreActors(plat);
  const callInv = (tok, body) => callPost(invMod, 'https://ctv.timestravel.vn/api/ops-invoices', tok, body, plat.fetcher);

  const VALID_MST = '0100109106';
  // Order belongs to Sales 1 (within NV007's assigned dataScope='all')
  plat.setDoc('ops_orders/TIMESBK5801', {
    orderCode: 'TIMESBK5801',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    salesStaffId: 'NV010',
    guestRepName: 'Khách VAT Scope NV007',
    totalReceivable: 10000000
  });

  const nv007Jwt = mintJwt({ uid: 'u-nv007', email: 'linh_nv007@timestravel.vn', name: 'Phương Linh', role: 'accountant_payment' });
  const taxJwt = mintJwt({ uid: 'u-nv006', email: 'tax_nv006@timestravel.vn', name: 'Kế toán Thuế', role: 'accountant_tax' });

  // Step 1: NV007 creates VAT request on assigned-scope order; requestedAmount defaults to order.totalReceivable
  const rCreate = await callInv(nv007Jwt, {
    action: 'request_invoice',
    orderCode: 'TIMESBK5801',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY TNHH DU LỊCH MINH CHÂU',
    companyAddress: '100 Bạch Đằng, Đà Nẵng',
    buyerEmail: 'kt@minhchau.vn',
    note: 'Xuất HĐ sau check-out'
  });
  assert.equal(rCreate.status, 201, JSON.stringify(rCreate.data));
  assert.equal(rCreate.data.request.status, 'requested');
  assert.equal(rCreate.data.request.requestedAmount, 10000000);
  assert.equal(rCreate.data.request.requestedInvoiceAmount, 10000000);
  assert.equal(rCreate.data.request.lockVersion, 1);

  // Step 1b: NV007 edits pending/requested VAT request with custom editable requestedAmount (> 0 && <= totalReceivable)
  const rEditCustom = await callInv(nv007Jwt, {
    action: 'request_invoice',
    orderCode: 'TIMESBK5801',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY TNHH DU LỊCH MINH CHÂU',
    companyAddress: '100 Bạch Đằng, Hải Châu, Đà Nẵng',
    buyerEmail: 'kt@minhchau.vn',
    requestedAmount: 8500000,
    note: 'Khách yêu cầu xuất 8.5tr'
  });
  assert.equal(rEditCustom.status, 200, JSON.stringify(rEditCustom.data));
  assert.equal(rEditCustom.data.request.requestedAmount, 8500000);
  assert.equal(rEditCustom.data.request.requestedInvoiceAmount, 8500000);
  assert.equal(rEditCustom.data.request.totalAmount, 8500000);
  assert.equal(rEditCustom.data.request.lockVersion, 2);

  // Step 1c: Exceeding order.totalReceivable is rejected
  const rExceed = await callInv(nv007Jwt, {
    action: 'request_invoice',
    orderCode: 'TIMESBK5801',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY TNHH DU LỊCH MINH CHÂU',
    companyAddress: '100 Bạch Đằng, Đà Nẵng',
    buyerEmail: 'kt@minhchau.vn',
    requestedAmount: 12000000
  });
  assert.equal(rExceed.status >= 400 && rExceed.status < 500, true);

  // Step 2: NV006 views via get_invoice, get_invoice_by_order, list, list_vat_queues -> MUST NOT auto-lock!
  const vGet = await callInv(taxJwt, { action: 'get_invoice', requestId: 'VAT-TIMESBK5801' });
  assert.equal(vGet.status, 200);
  assert.equal(vGet.data.request.status, 'requested');
  assert.equal(vGet.data.request.canEditBySales, true);

  const vByOrd = await callInv(taxJwt, { action: 'get_invoice_by_order', orderCode: 'TIMESBK5801' });
  assert.equal(vByOrd.status, 200);
  assert.equal(vByOrd.data.request.status, 'requested');

  const vList = await callInv(taxJwt, { action: 'list' });
  assert.equal(vList.status, 200);
  assert.equal(vList.data.requests[0].status, 'requested');

  const vQueues = await callInv(taxJwt, { action: 'list_vat_queues' });
  assert.equal(vQueues.status, 200);
  assert.equal(vQueues.data.requestedQueue[0].status, 'requested');

  // Verify NV007 is STILL strictly blocked (403) from ALL BK / Tax actions
  const nv007Accept = await callInv(nv007Jwt, { action: 'accept_invoice_request', requestId: 'VAT-TIMESBK5801' });
  assert.equal(nv007Accept.status, 403);
  const nv007Issue = await callInv(nv007Jwt, { action: 'issue', requestId: 'VAT-TIMESBK5801', invoiceNumber: '0009001' });
  assert.equal(nv007Issue.status, 403);
  const nv007Confirm = await callInv(nv007Jwt, { action: 'confirm_vat_issued', requestId: 'VAT-TIMESBK5801', invoiceNumber: '0009001' });
  assert.equal(nv007Confirm.status, 403);
  const nv007Export = await callInv(nv007Jwt, { action: 'export_vat_excel_2tabs' });
  assert.equal(nv007Export.status, 403);

  // Step 3: NV006 accepts (Tiếp nhận) -> processing -> locks creator edit with 409!
  const rAccept = await callInv(taxJwt, { action: 'accept_invoice_request', requestId: 'VAT-TIMESBK5801' });
  assert.equal(rAccept.status, 200);
  assert.equal(rAccept.data.request.status, 'processing');
  assert.equal(rAccept.data.request.canEditBySales, false);

  const rEditLocked = await callInv(nv007Jwt, {
    action: 'request_invoice',
    orderCode: 'TIMESBK5801',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY TNHH DU LỊCH MINH CHÂU',
    companyAddress: 'Sửa khi đang xử lý',
    buyerEmail: 'kt@minhchau.vn',
    requestedAmount: 8000000
  });
  assert.equal(rEditLocked.status, 409, 'Editing during processing must be rejected with 409');
  assert.equal(rEditLocked.data.error, 'VAT_LOCKED_PROCESSING');

  // Step 3b: NV006 returns (Trả lại) -> returned -> NV007 CAN edit & resubmit!
  const rReturn = await callInv(taxJwt, {
    action: 'return_invoice_request',
    requestId: 'VAT-TIMESBK5801',
    reason: 'Kiểm tra lại số tiền xuất'
  });
  assert.equal(rReturn.status, 200);
  assert.equal(rReturn.data.request.status, 'returned');
  assert.equal(rReturn.data.request.canEditBySales, true);

  const rResubmit = await callInv(nv007Jwt, {
    action: 'request_invoice',
    orderCode: 'TIMESBK5801',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY TNHH DU LỊCH MINH CHÂU',
    companyAddress: '100 Bạch Đằng, Hải Châu, Đà Nẵng',
    buyerEmail: 'kt@minhchau.vn',
    requestedAmount: 9000000
  });
  assert.equal(rResubmit.status, 200, JSON.stringify(rResubmit.data));
  assert.equal(rResubmit.data.request.status, 'requested');
  assert.equal(rResubmit.data.request.resubmittedAfterReturn, true);
  assert.equal(rResubmit.data.request.requestedAmount, 9000000);

  // Step 4: NV006 issues VAT -> issued -> permanently locks further edits (409)!
  const rIssued = await callInv(taxJwt, {
    action: 'issue',
    requestId: 'VAT-TIMESBK5801',
    invoiceSymbol: '1C27TT',
    invoiceNumber: '0005801'
  });
  assert.equal(rIssued.status, 200, JSON.stringify(rIssued.data));
  assert.equal(rIssued.data.request.status, 'issued');
  assert.equal(rIssued.data.request.canEditBySales, false);

  const rEditAfterIssued = await callInv(nv007Jwt, {
    action: 'request_invoice',
    orderCode: 'TIMESBK5801',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY TNHH DU LỊCH MINH CHÂU',
    companyAddress: 'Sửa sau khi xuất',
    buyerEmail: 'kt@minhchau.vn'
  });
  assert.equal(rEditAfterIssued.status, 409, 'Editing after issued must be rejected permanently with 409');
});

test('v6.11.58 [2/5] Payment Accountant without BX=TRUE is strictly rejected 403, and branch/own dataScope never leaks out-of-scope orders', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform();
  seedCoreActors(plat);
  const callInv = (tok, body) => callPost(invMod, 'https://ctv.timestravel.vn/api/ops-invoices', tok, body, plat.fetcher);

  const VALID_MST = '0100109106';
  plat.setDoc('ops_orders/TIMESBK5810', {
    orderCode: 'TIMESBK5810',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    guestRepName: 'Khách ĐN',
    totalReceivable: 5000000
  });
  plat.setDoc('ops_orders/TIMESBK5811', {
    orderCode: 'TIMESBK5811',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPHN',
    salesEmail: 'sales_hn@timestravel.vn',
    guestRepName: 'Khách HN',
    totalReceivable: 6000000
  });
  plat.setDoc('ops_orders/TIMESBK5812', {
    orderCode: 'TIMESBK5812',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'HQ',
    salesEmail: 'nv007_own@timestravel.vn',
    guestRepName: 'Khách Own NV007',
    totalReceivable: 7000000
  });

  const noBxJwt = mintJwt({ uid: 'u-nobx', email: 'nv007_nobx@timestravel.vn', role: 'accountant_payment' });
  const branchDnJwt = mintJwt({ uid: 'u-brdn', email: 'nv007_branch_dn@timestravel.vn', role: 'accountant_payment' });
  const ownJwt = mintJwt({ uid: 'u-own', email: 'nv007_own@timestravel.vn', role: 'accountant_payment' });

  // 1. Without BX=TRUE -> strictly 403 across request & reads
  const rNoBxReq = await callInv(noBxJwt, {
    action: 'request_invoice',
    orderCode: 'TIMESBK5810',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY A',
    companyAddress: 'Đà Nẵng',
    buyerEmail: 'a@b.vn'
  });
  assert.equal(rNoBxReq.status, 403);
  assert.equal((await callInv(noBxJwt, { action: 'list' })).status, 403);
  assert.equal((await callInv(noBxJwt, { action: 'get_invoice_by_order', orderCode: 'TIMESBK5810' })).status, 403);

  // 2. dataScope='branch' (VPĐN): allowed on VPĐN, blocked 403 on VPHN
  const rDnOk = await callInv(branchDnJwt, {
    action: 'request_invoice',
    orderCode: 'TIMESBK5810',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY ĐÀ NẴNG',
    companyAddress: 'Đà Nẵng',
    buyerEmail: 'dn@company.vn'
  });
  assert.equal(rDnOk.status, 201, JSON.stringify(rDnOk.data));

  const rHnDenied = await callInv(branchDnJwt, {
    action: 'request_invoice',
    orderCode: 'TIMESBK5811',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY HÀ NỘI',
    companyAddress: 'Hà Nội',
    buyerEmail: 'hn@company.vn'
  });
  assert.equal(rHnDenied.status, 403, 'Branch-scoped payment accountant must NOT access another branch order');

  // 3. dataScope='own': allowed on own order, blocked 403 on another Sales' order
  const rOwnOk = await callInv(ownJwt, {
    action: 'request_invoice',
    orderCode: 'TIMESBK5812',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY RIÊNG',
    companyAddress: 'Đà Nẵng',
    buyerEmail: 'own@company.vn'
  });
  assert.equal(rOwnOk.status, 201, JSON.stringify(rOwnOk.data));

  const rOwnDenied = await callInv(ownJwt, {
    action: 'request_invoice',
    orderCode: 'TIMESBK5810',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY KHÁC',
    companyAddress: 'Đà Nẵng',
    buyerEmail: 'other@company.vn'
  });
  assert.equal(rOwnDenied.status, 403, 'Own-scoped payment accountant must NOT access another Sales order');
});

test('v6.11.58 [3/5] Per-room-line nights preservation & totals (Sell 8.15M, NET 5.95M, Profit 2.2M, RoomNights 3) + Sales add_order_item + bookingEmailOverride/CC (0 auto-email)', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  const opsSchema = await loadEsm('functions', '_lib', 'opsSchema.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform();
  seedCoreActors(plat);
  const callOrders = (tok, body) => callPost(ordersMod, 'https://ctv.timestravel.vn/api/ops-orders', tok, body, plat.fetcher);

  const sales1Jwt = mintJwt({ uid: 'u-s1', email: 'sales1@timestravel.vn', name: 'Nguyễn Sales 1', role: 'sales' });

  // Unit check on computeItemFinancials directly
  const directFin = opsSchema.computeItemFinancials({
    serviceType: 'hotel',
    supplierName: 'Furama Resort Đà Nẵng',
    checkIn: '2027-07-10',
    checkOut: '2027-07-12',
    nights: 2,
    roomLines: [
      { roomName: 'Deluxe Ocean', qty: 1, nights: 2, sellPricePerNight: 2900000, unitNet: 2000000 },
      { roomName: 'Garden Superior', qty: 1, nights: 1, sellPricePerNight: 2350000, unitNet: 1950000 }
    ]
  });
  assert.equal(directFin.itemNetTotal, 5950000);
  assert.equal(directFin.totalRoomNights, 3, 'Must sum 1*2 + 1*1 = 3 room-nights (NOT 4!)');
  assert.equal(directFin.roomNightByMonth['2027-07'], 3);
  assert.equal(directFin.roomLines[0].nights, 2);
  assert.equal(directFin.roomLines[1].nights, 1);

  // End-to-end create_detailed via ops-orders.js
  const createRes = await callOrders(sales1Jwt, {
    action: 'create_detailed',
    guestRepName: 'Trần Minh Quân',
    customerType: 'RETAIL',
    items: [
      {
        serviceType: 'hotel',
        supplierCode: 'KS0001',
        supplierName: 'Furama Resort Đà Nẵng',
        checkIn: '2027-07-10',
        checkOut: '2027-07-12',
        nights: 2,
        roomsCount: 2,
        bookingEmailOverride: 'vip-booking@furama.vn',
        bookingCcOverride: ['cc1@furama.vn', 'cc2@timestravel.vn'],
        roomLines: [
          { roomName: 'Deluxe Ocean', qty: 1, nights: 2, sellPricePerNight: 2900000, unitNet: 2000000, bedType: 'double' },
          { roomName: 'Garden Superior', qty: 1, nights: 1, sellPricePerNight: 2350000, unitNet: 1950000, bedType: 'twin' }
        ]
      }
    ]
  });
  assert.equal(createRes.status, 201, JSON.stringify(createRes.data));
  const orderCode = createRes.data.orderCode;
  assert.equal(createRes.data.order.totalReceivable, 8150000);
  assert.equal(createRes.data.order.totalNet, 5950000);
  assert.equal(createRes.data.order.orderProfit, 2200000);
  assert.equal(createRes.data.order.totalRoomNights, 3);
  assert.equal(createRes.data.items[0].roomLines[0].nights, 2);
  assert.equal(createRes.data.items[0].roomLines[1].nights, 1);
  assert.equal(createRes.data.items[0].bookingEmailOverride, 'vip-booking@furama.vn');
  assert.deepEqual(createRes.data.items[0].bookingCcOverride, ['cc1@furama.vn', 'cc2@timestravel.vn']);

  // Verify reload from Firestore preserves per-room-line nights & email overrides
  const detailRes = await callOrders(sales1Jwt, { action: 'detail', orderCode });
  assert.equal(detailRes.status, 200);
  assert.equal(detailRes.data.items[0].roomLines[0].nights, 2);
  assert.equal(detailRes.data.items[0].roomLines[1].nights, 1);
  assert.equal(detailRes.data.items[0].bookingEmailOverride, 'vip-booking@furama.vn');
  assert.deepEqual(detailRes.data.items[0].bookingCcOverride, ['cc1@furama.vn', 'cc2@timestravel.vn']);
  assert.equal(detailRes.data.order.totalReceivable, 8150000);
  assert.equal(detailRes.data.order.totalNet, 5950000);
  assert.equal(detailRes.data.order.orderProfit, 2200000);
  assert.equal(detailRes.data.order.totalRoomNights, 3);

  // Sales adds a 2nd service via add_order_item on unlocked order with its own bookingEmailOverride/CC
  const addItemRes = await callOrders(sales1Jwt, {
    action: 'add_order_item',
    orderCode,
    item: {
      serviceType: 'ticket',
      supplierCode: 'VE0001',
      supplierName: 'Bà Nà Hills Sun World',
      serviceDate: '2027-07-11',
      sellingAmount: 1400000,
      netAmount: 1300000,
      bookingEmailOverride: 'group-ticket@sunworld.vn',
      bookingCcOverride: 'ops@sunworld.vn, support@timestravel.vn'
    }
  });
  assert.equal(addItemRes.status, 200, JSON.stringify(addItemRes.data));
  assert.equal(addItemRes.data.items.length, 2);
  assert.equal(addItemRes.data.order.totalReceivable, 9550000);
  assert.equal(addItemRes.data.order.totalNet, 7250000);
  assert.equal(addItemRes.data.order.orderProfit, 2300000);
  assert.equal(addItemRes.data.item.bookingEmailOverride, 'group-ticket@sunworld.vn');
  assert.deepEqual(addItemRes.data.item.bookingCcOverride, ['ops@sunworld.vn', 'support@timestravel.vn']);

  // Verify ZERO emails were auto-sent on create_detailed or add_order_item
  assert.equal(plat.listCol('ops_outbound_outbox').length, 0, 'Saving order/item must NEVER auto-send email');
  assert.equal(plat.externalCalls.length, 0, 'Saving order/item must NEVER call Gmail API');

  // Locked order rejects Sales add_order_item with 409 ORDER_LOCKED
  const savedOrder = plat.getDoc(`ops_orders/${orderCode}`);
  plat.setDoc(`ops_orders/${orderCode}`, { ...savedOrder, isLocked: true });
  const lockedAddRes = await callOrders(sales1Jwt, {
    action: 'add_order_item',
    orderCode,
    item: {
      serviceType: 'ticket',
      supplierCode: 'VE0001',
      supplierName: 'Bà Nà Hills Sun World',
      sellingAmount: 500000,
      netAmount: 400000
    }
  });
  assert.equal(lockedAddRes.status, 409);
  assert.equal(lockedAddRes.data.error, 'ORDER_LOCKED');
});

test('v6.11.58 [4/5] ops-email.js OAuth callback: friendly Vietnamese HTML on browser errors (0 XSS, 0 Emoji, 0 CDN) vs JSON when Accept: application/json', async () => {
  const emailMod = await loadEsm('functions', 'api', 'ops-email.js');
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const env = makeEnv();

  const nowSec = Math.floor(Date.now() / 1000);
  const validState = await edgeAuth.signHmacToken({
    purpose: 'ops_gmail_oauth',
    actorEmail: 'sales1@timestravel.vn',
    actorName: 'Nguyễn Sales 1',
    mailboxScope: 'personal',
    allowedLoginEmails: ['sales1@timestravel.vn'],
    nonce: 'abc123def456',
    iat: nowSec,
    exp: nowSec + 600
  }, env.OPS_OAUTH_MASTER_KEY);

  // 1. Browser request with ?error=access_denied & XSS payload in error_description -> Vietnamese HTML, escaped, 0 Emoji, 0 CDN
  const xssDesc = '<script>alert("xss")</script>';
  const rBrowserDenied = await emailMod.onRequestGet({
    request: new Request(
      `https://ctv.timestravel.vn/api/ops-email?action=oauth_callback&error=access_denied&error_description=${encodeURIComponent(xssDesc)}`,
      { headers: { Accept: 'text/html,application/xhtml+xml' } }
    ),
    env,
    fetcher: fetch
  });
  assert.equal(rBrowserDenied.status, 400);
  assert.ok(String(rBrowserDenied.headers.get('Content-Type')).includes('text/html'));
  const htmlDenied = await rBrowserDenied.text();
  assert.ok(htmlDenied.includes('@timestravel.vn'), 'Must instruct user to choose @timestravel.vn');
  assert.ok(htmlDenied.includes('LỖI KẾT NỐI GMAIL'), 'Must show Vietnamese error heading');
  assert.equal(htmlDenied.includes('<script>alert'), false, 'XSS payload must be HTML-escaped');
  assert.ok(htmlDenied.includes('&lt;script&gt;'));
  assert.equal(EMOJI_RE.test(htmlDenied), false, 'HTML error page must have 0 Unicode emoji');
  assert.equal(EXTERNAL_CDN_RE.test(htmlDenied), false, 'HTML error page must have 0 external CDN');

  // 2. JSON request with ?error=org_internal -> preserves JSON response
  const rJsonDenied = await emailMod.onRequestGet({
    request: new Request(
      'https://ctv.timestravel.vn/api/ops-email?action=oauth_callback&error=org_internal',
      { headers: { Accept: 'application/json' } }
    ),
    env,
    fetcher: fetch
  });
  assert.equal(rJsonDenied.status, 400);
  const jDenied = await rJsonDenied.json();
  assert.equal(jDenied.ok, false);
  assert.equal(jDenied.error, 'OAUTH_USER_DENIED');

  // 3. INVALID_COMPANY_MAILBOX (non-@timestravel.vn account) -> Vietnamese HTML for browser, JSON for API
  const personalFetcher = async (url) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'acc-tok', refresh_token: 'ref-tok', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('gmail.googleapis.com/gmail/v1/users/me/profile')) {
      return new Response(JSON.stringify({ emailAddress: 'personal.user@gmail.com' }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };
  const rBrowserPersonal = await emailMod.onRequestGet({
    request: new Request(
      `https://ctv.timestravel.vn/api/ops-email?action=oauth_callback&code=goodcode&state=${encodeURIComponent(validState)}`,
      { headers: { Accept: 'text/html' } }
    ),
    env,
    fetcher: personalFetcher
  });
  assert.equal(rBrowserPersonal.status, 403);
  const htmlPersonal = await rBrowserPersonal.text();
  assert.ok(htmlPersonal.includes('INVALID_COMPANY_MAILBOX'));
  assert.ok(htmlPersonal.includes('personal.user@gmail.com'));
  assert.ok(htmlPersonal.includes('@timestravel.vn'));

  const rJsonPersonal = await emailMod.onRequestGet({
    request: new Request(
      `https://ctv.timestravel.vn/api/ops-email?action=oauth_callback&code=goodcode&state=${encodeURIComponent(validState)}`,
      { headers: { Accept: 'application/json' } }
    ),
    env,
    fetcher: personalFetcher
  });
  assert.equal(rJsonPersonal.status, 403);
  assert.equal((await rJsonPersonal.json()).error, 'INVALID_COMPANY_MAILBOX');

  // 4. MISSING_REFRESH_TOKEN_FROM_GOOGLE -> Vietnamese HTML for browser, JSON for API
  const noRefreshFetcher = async (url) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'acc-tok', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('gmail.googleapis.com/gmail/v1/users/me/profile')) {
      return new Response(JSON.stringify({ emailAddress: 'sales1@timestravel.vn' }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
  };
  const rBrowserNoRef = await emailMod.onRequestGet({
    request: new Request(
      `https://ctv.timestravel.vn/api/ops-email?action=oauth_callback&code=goodcode&state=${encodeURIComponent(validState)}`,
      { headers: { Accept: 'text/html' } }
    ),
    env,
    fetcher: noRefreshFetcher
  });
  assert.equal(rBrowserNoRef.status, 400);
  const htmlNoRef = await rBrowserNoRef.text();
  assert.ok(htmlNoRef.includes('MISSING_REFRESH_TOKEN_FROM_GOOGLE'));
  assert.ok(htmlNoRef.includes('Refresh Token'));

  const rJsonNoRef = await emailMod.onRequestGet({
    request: new Request(
      `https://ctv.timestravel.vn/api/ops-email?action=oauth_callback&code=goodcode&state=${encodeURIComponent(validState)}`,
      { headers: { Accept: 'application/json' } }
    ),
    env,
    fetcher: noRefreshFetcher
  });
  assert.equal(rJsonNoRef.status, 400);
  assert.equal((await rJsonNoRef.json()).error, 'MISSING_REFRESH_TOKEN_FROM_GOOGLE');

  // 5. GOOGLE_OAUTH_EXCHANGE_FAILED -> Vietnamese HTML for browser, JSON for API
  const exchangeFailFetcher = async (url) => {
    if (String(url).includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ error: 'GOOGLE_OAUTH_EXCHANGE_FAILED', error_description: 'Token exchange failed' }), { status: 400 });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };
  const rBrowserExFail = await emailMod.onRequestGet({
    request: new Request(
      `https://ctv.timestravel.vn/api/ops-email?action=oauth_callback&code=badcode&state=${encodeURIComponent(validState)}`,
      { headers: { Accept: 'text/html' } }
    ),
    env,
    fetcher: exchangeFailFetcher
  });
  assert.equal(rBrowserExFail.status, 502);
  const htmlExFail = await rBrowserExFail.text();
  assert.ok(htmlExFail.includes('GOOGLE_OAUTH_EXCHANGE_FAILED'));
  assert.ok(htmlExFail.includes('Không thể đổi mã xác thực'));

  const rJsonExFail = await emailMod.onRequestGet({
    request: new Request(
      `https://ctv.timestravel.vn/api/ops-email?action=oauth_callback&code=badcode&state=${encodeURIComponent(validState)}`,
      { headers: { Accept: 'application/json' } }
    ),
    env,
    fetcher: exchangeFailFetcher
  });
  assert.equal(rJsonExFail.status, 502);
  assert.equal((await rJsonExFail.json()).error, 'GOOGLE_OAUTH_EXCHANGE_FAILED');
});

test('v6.11.58 [5/5] Static Hygiene: ZERO Unicode Emoji and ZERO external CDN across all 5 owned files', () => {
  const ownedFiles = [
    'functions/api/ops-invoices.js',
    'functions/api/ops-orders.js',
    'functions/_lib/opsSchema.js',
    'functions/api/ops-email.js',
    'tests/v61158_backend_vat_nv007_and_room_nights.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(EMOJI_RE.test(src), false, `Zero Unicode Emoji violated in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero external CDN violated in ${rel}`);
  }
});
