'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

async function loadEsm(...parts) {
  const abs = path.join(ROOT, ...parts);
  return import(`${pathToFileURL(abs).href}?t=${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
}

// Shared RSA keypair for strict RS256 Firebase Bearer verification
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
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'kid-b1-test' }));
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

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SA_PRIV_PEM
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

    if (u.includes('securetoken') || u.includes('jwk') || u.includes('robot/v1/metadata')) {
      return new Response(JSON.stringify({ keys: [{ ...RSA_PUB_JWK, kid: 'kid-b1-test', alg: 'RS256', use: 'sig' }] }), {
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
          return {
            found: {
              name,
              fields: toFsValue(store.get(p)).mapValue.fields
            }
          };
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

    // Standard document GET / PATCH / collection LIST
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

  return { store, setDoc, getDoc, listCol, fetcher };
}

function seedCoreActors(plat) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Founder Admin',
    staffId: 'NV001',
    staffRole: 'founder',
    layoutRole: 'Quản trị tối cao',
    dataScope: 'all',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true,
    rbacSource: 'phan_quyen_76col_a_bx',
    permissions: {
      canLoginKlv: true,
      canCreateEditOrder: true,
      canSendSupplierEmail: true,
      canCreateReceiptVoucher: true,
      canCreatePaymentVoucher: true,
      canReconcileBank: true,
      canLockUnlockOrder: true,
      canApproveCommission: true,
      canManageVatInvoice: true,
      canRequestVatInvoice: true,
      canManagePaymentUnc: true,
      canApproveDisbursement: true,
      canUsePersonalCrm: true,
      canReadCompanyCrm: true,
      canManageMasterCrm: true
    }
  });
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
    rbacSource: 'phan_quyen_76col_a_bx',
    permissions: {
      canLoginKlv: true,
      canCreateEditOrder: true,
      canSendSupplierEmail: true,
      canCreateReceiptVoucher: false,
      canCreatePaymentVoucher: false,
      canReconcileBank: false,
      canLockUnlockOrder: false,
      canApproveCommission: false,
      canManageVatInvoice: false,
      canRequestVatInvoice: true,
      canManagePaymentUnc: true,
      canApproveDisbursement: false,
      canUsePersonalCrm: true,
      canReadCompanyCrm: false,
      canManageMasterCrm: false
    }
  });
  plat.setDoc('portal_admins/lananh_nv005@timestravel.vn', {
    email: 'lananh_nv005@timestravel.vn',
    name: 'Lan Anh KTTH',
    staffId: 'NV005',
    staffRole: 'accountant_general',
    layoutRole: 'Kế toán tổng hợp',
    dataScope: 'all',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true,
    rbacSource: 'phan_quyen_76col_a_bx',
    permissions: {
      canLoginKlv: true,
      canCreateEditOrder: false,
      canCreateReceiptVoucher: true,
      canCreatePaymentVoucher: true,
      canReconcileBank: true,
      canLockUnlockOrder: true,
      canApproveCommission: true,
      canManageVatInvoice: true,
      canRequestVatInvoice: false,
      canReadCompanyCrm: true,
      canManageMasterCrm: false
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
    rbacSource: 'phan_quyen_76col_a_bx',
    permissions: {
      canLoginKlv: true,
      canCreateEditOrder: false,
      canManageVatInvoice: true,
      canRequestVatInvoice: false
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
    rbacSource: 'phan_quyen_76col_a_bx',
    permissions: {
      canLoginKlv: true,
      canCreateEditOrder: true,
      canSendSupplierEmail: true,
      canRequestVatInvoice: true,
      canManageVatInvoice: false,
      canUsePersonalCrm: true
    }
  });
  plat.setDoc('ops_suppliers/KS0001', {
    supplierCode: 'KS0001',
    name: 'Furama Resort Đà Nẵng',
    serviceType: 'hotel',
    bookingEmail: 'booking@furama.vn',
    emailVerifiedStatus: 'verified'
  });
  plat.setDoc('ops_suppliers/XE01', {
    supplierCode: 'XE01',
    name: 'Nhà xe Đưa Đón Đà Nẵng',
    serviceType: 'car',
    bookingEmail: 'xe@timestravel.vn',
    emailVerifiedStatus: 'verified'
  });
}

async function callEndpoint(mod, url, token, body, fetcher) {
  const res = await mod.onRequestPost({
    request: new Request(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    }),
    env: makeEnv(),
    fetcher
  });
  return { status: res.status, data: await res.json() };
}

test('B1 [1/8] ops-orders.js: 0 double-count on ops_customer_sales_links & 0 outside_web junk on create_quick and create_detailed', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform();
  seedCoreActors(plat);
  const callOrders = (tok, body) => callEndpoint(ordersMod, 'https://ctv.timestravel.vn/api/ops-orders', tok, body, plat.fetcher);

  // Static check: 0 manual tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, ...) left in ops-orders.js
  const ordersSrc = fs.readFileSync(path.join(ROOT, 'functions', 'api', 'ops-orders.js'), 'utf8');
  assert.equal(/tx\.set\(\s*OPS_COLLECTIONS\.CUSTOMER_SALES_LINKS\b/.test(ordersSrc), false, 'Manual double-count CUSTOMER_SALES_LINKS writes must be completely removed');

  const salesJwt = mintJwt({ uid: 'u-s1', email: 'sales1@timestravel.vn', name: 'Nguyễn Sales 1', role: 'sales' });

  // Create Quick order with customerId -> draft_unsent is excluded from CRM stats until confirmed (0 double-count)
  const qRes = await callOrders(salesJwt, {
    action: 'create_quick',
    guestRepName: 'Khách M09 Quick',
    customerId: 'K0001',
    customerType: 'RETAIL',
    totalReceivable: 10000000,
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Furama Resort Đà Nẵng',
      checkIn: '2027-02-01',
      checkOut: '2027-02-03',
      roomsCount: 1,
      unitNet: 4000000,
      netAmount: 8000000,
      sellingAmount: 10000000
    }]
  });
  assert.equal(qRes.status, 201, JSON.stringify(qRes.data));
  // Confirm order by setting supplier CODE -> triggers syncOrderAndIndexInTx -> exact 1x count in ops_customer_sales_links!
  const qCodeRes = await callOrders(salesJwt, {
    action: 'set_supplier_code',
    orderCode: qRes.data.orderCode,
    itemId: qRes.data.items[0].itemId,
    supplierCodeRef: 'CONF-M09-1'
  });
  assert.equal(qCodeRes.status, 200, JSON.stringify(qCodeRes.data));

  const linksAfterQuick = plat.listCol('ops_customer_sales_links');
  assert.equal(linksAfterQuick.length, 1);
  assert.equal(linksAfterQuick[0].data.ordersCount, 1, 'Must count EXACTLY 1 (0 double-count)');
  assert.equal(linksAfterQuick[0].data.totalRevenueVnd, 10000000);
  assert.equal(linksAfterQuick[0].data.remainingDebtVnd, 10000000);
  assert.equal(linksAfterQuick[0].data.sourceChannel === 'outside_web', false, 'CRM link must NEVER store outside_web junk');

  // Create Detailed order with customerId & confirm -> verify exact count === 2 (never 3 or 4!)
  const dRes = await callOrders(salesJwt, {
    action: 'create_detailed',
    guestRepName: 'Khách M09 Detail',
    customerId: 'K0001',
    customerType: 'RETAIL',
    totalReceivable: 12000000,
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Furama Resort Đà Nẵng',
      checkIn: '2027-03-01',
      checkOut: '2027-03-03',
      roomsCount: 1,
      unitNet: 5000000,
      netAmount: 10000000,
      sellingAmount: 12000000
    }]
  });
  assert.equal(dRes.status, 201, JSON.stringify(dRes.data));
  const dCodeRes = await callOrders(salesJwt, {
    action: 'set_supplier_code',
    orderCode: dRes.data.orderCode,
    itemId: dRes.data.items[0].itemId,
    supplierCodeRef: 'CONF-M09-2'
  });
  assert.equal(dCodeRes.status, 200, JSON.stringify(dCodeRes.data));
  const linkAfterDetail = plat.listCol('ops_customer_sales_links')[0].data;
  assert.equal(linkAfterDetail.ordersCount, 2, 'Must count EXACTLY 2 after 2 confirmed orders (0 double-count)');
  assert.equal(linkAfterDetail.totalRevenueVnd, 22000000);
  assert.equal(linkAfterDetail.remainingDebtVnd, 22000000);
  assert.notEqual(linkAfterDetail.sourceChannel, 'outside_web');
});

test('B1 [2/8] NV007 (76-col G+AL+AM+BO+BX=TRUE): full access on OWN order vs 403 edit & 100% profit/commission strip on OTHER Sales order', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform();
  seedCoreActors(plat);
  const callOrders = (tok, body) => callEndpoint(ordersMod, 'https://ctv.timestravel.vn/api/ops-orders', tok, body, plat.fetcher);

  const nv007Jwt = mintJwt({ uid: 'u-nv007', email: 'linh_nv007@timestravel.vn', name: 'Phương Linh', role: 'accountant_payment' });
  const sales1Jwt = mintJwt({ uid: 'u-s1', email: 'sales1@timestravel.vn', name: 'Nguyễn Sales 1', role: 'sales' });

  // 1. NV007 creates her own Quick & Detailed orders (previously hardcoded 403!)
  const ownQuick = await callOrders(nv007Jwt, {
    action: 'create_quick',
    guestRepName: 'Khách Riêng Phương Linh',
    customerType: 'RETAIL',
    totalReceivable: 15000000,
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Furama Resort Đà Nẵng',
      checkIn: '2027-04-01',
      checkOut: '2027-04-03',
      roomsCount: 1,
      unitNet: 6000000,
      netAmount: 12000000,
      sellingAmount: 15000000
    }]
  });
  assert.equal(ownQuick.status, 201, JSON.stringify(ownQuick.data));
  const ownCode = ownQuick.data.orderCode;

  // NV007 edits her own order & reads detail -> SEES orderProfit & totalNet!
  const ownEdit = await callOrders(nv007Jwt, {
    action: 'update_header',
    orderCode: ownCode,
    patch: { guestRepName: 'Khách Riêng Phương Linh (Đã sửa)' }
  });
  assert.equal(ownEdit.status, 200);

  const ownDetail = await callOrders(nv007Jwt, {
    action: 'detail',
    orderCode: ownCode
  });
  assert.equal(ownDetail.status, 200);
  assert.equal(ownDetail.data.order.orderProfit, 3000000, 'NV007 MUST see orderProfit on her own order');
  assert.equal(ownDetail.data.order.totalNet, 12000000, 'NV007 MUST see totalNet on her own order');
  assert.equal(ownDetail.data.order.hasCompleteNet, true);

  // 2. Sales 1 creates an order -> NV007 tries to edit -> 403; NV007 reads detail -> orderProfit & commission* 100% STRIPPED!
  const otherCreate = await callOrders(sales1Jwt, {
    action: 'create_detailed',
    guestRepName: 'Khách Sales 1',
    customerType: 'RETAIL',
    totalReceivable: 20000000,
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Furama Resort Đà Nẵng',
      checkIn: '2027-05-01',
      checkOut: '2027-05-03',
      roomsCount: 1,
      unitNet: 8000000,
      netAmount: 16000000,
      sellingAmount: 20000000
    }]
  });
  assert.equal(otherCreate.status, 201);
  const otherCode = otherCreate.data.orderCode;

  const nv007EditOther = await callOrders(nv007Jwt, {
    action: 'update_header',
    orderCode: otherCode,
    patch: { guestRepName: 'Hack Sales 1' }
  });
  assert.equal(nv007EditOther.status, 403, 'NV007 MUST be blocked 403 editing another Sales order');

  const nv007UpsertOther = await callOrders(nv007Jwt, {
    action: 'upsert_item',
    orderCode: otherCode,
    item: {
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Furama Resort Đà Nẵng',
      checkIn: '2027-05-01',
      checkOut: '2027-05-03',
      roomsCount: 1,
      netAmount: 15000000
    }
  });
  assert.equal(nv007UpsertOther.status, 403, 'NV007 MUST be blocked 403 mutating services on another Sales order');

  const nv007DetailOther = await callOrders(nv007Jwt, {
    action: 'detail',
    orderCode: otherCode
  });
  assert.equal(nv007DetailOther.status, 200);
  assert.equal(nv007DetailOther.data.order.orderProfit, undefined, 'NV007 MUST NOT see orderProfit on another Sales order');
  assert.equal(nv007DetailOther.data.order.commissionStatus, undefined, 'NV007 MUST NOT see commissionStatus on another Sales order');
  assert.equal(nv007DetailOther.data.order.commissionAmount, undefined);
});

test('B1 [3/8] M02 RETAIL vs CTV_AGENCY mutual exclusion + M01 accountingNote (409 locked / 403 accountant overwrite) + hasCompleteNet + propose_payment_due_date', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform();
  seedCoreActors(plat);
  const callOrders = (tok, body) => callEndpoint(ordersMod, 'https://ctv.timestravel.vn/api/ops-orders', tok, body, plat.fetcher);

  const sales1Jwt = mintJwt({ uid: 'u-s1', email: 'sales1@timestravel.vn', name: 'Nguyễn Sales 1', role: 'sales' });
  const ktthJwt = mintJwt({ uid: 'u-nv005', email: 'lananh_nv005@timestravel.vn', name: 'Lan Anh KTTH', role: 'accountant_general' });
  const nv007Jwt = mintJwt({ uid: 'u-nv007', email: 'linh_nv007@timestravel.vn', name: 'Phương Linh', role: 'accountant_payment' });

  // 1. RETAIL forces ctvUid/ctvName/ctvProfileCode/partnerCustomerId/agencyId to empty string!
  const retailCreate = await callOrders(sales1Jwt, {
    action: 'create_quick',
    guestRepName: 'Khách Lẻ M02',
    customerType: 'RETAIL',
    ctvUid: 'ctv-should-be-cleared',
    ctvName: 'CTV Should Be Cleared',
    ctvProfileCode: 'C0099',
    partnerCustomerId: 'P0099',
    agencyId: 'AG0099',
    accountingNote: 'Khách cọc 50%, phần còn lại thu trước CI 3 ngày.',
    totalReceivable: 18000000,
    items: [
      {
        serviceType: 'hotel',
        supplierCode: 'KS0001',
        supplierName: 'Furama Resort Đà Nẵng',
        checkIn: '2027-06-01',
        checkOut: '2027-06-03',
        roomsCount: 1,
        unitNet: 6000000,
        netAmount: 12000000,
        sellingAmount: 15000000
      },
      {
        serviceType: 'car',
        supplierCode: 'XE01',
        supplierName: 'Nhà xe Đưa Đón Đà Nẵng',
        checkIn: '2027-06-01',
        checkOut: '2027-06-01',
        roomsCount: 1,
        // Missing NET intentionally!
        sellingAmount: 3000000
      }
    ]
  });
  assert.equal(retailCreate.status, 201, JSON.stringify(retailCreate.data));
  const ord = retailCreate.data.order;
  assert.equal(ord.customerType, 'RETAIL');
  assert.equal(ord.ctvUid, '');
  assert.equal(ord.ctvName, '');
  assert.equal(ord.ctvProfileCode, '');
  assert.equal(ord.partnerCustomerId, '');
  assert.equal(ord.agencyId, '');
  assert.equal(ord.accountingNote, 'Khách cọc 50%, phần còn lại thu trước CI 3 ngày.');
  assert.equal(ord.hasAccountingNote, true);
  // Missing NET on 2nd service -> hasCompleteNet MUST be false & orderProfit MUST be null!
  assert.equal(ord.hasCompleteNet, false, 'Any service missing NET must yield hasCompleteNet = false');
  assert.equal(ord.orderProfit, null, 'Missing NET must yield orderProfit = null (never treat 0 as profit)');

  // 2. CTV_AGENCY accepted cleanly & keeps partner links
  const ctvCreate = await callOrders(sales1Jwt, {
    action: 'create_quick',
    guestRepName: 'Khách CTV Agency',
    customerType: 'CTV_AGENCY',
    ctvUid: 'ctv-100',
    ctvName: 'Đại lý Minh Anh',
    ctvProfileCode: 'D0012',
    totalReceivable: 10000000,
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Furama Resort Đà Nẵng',
      checkIn: '2027-06-10',
      checkOut: '2027-06-12',
      roomsCount: 1,
      unitNet: 4000000,
      netAmount: 8000000,
      sellingAmount: 10000000
    }]
  });
  assert.equal(ctvCreate.status, 201);
  assert.equal(ctvCreate.data.order.customerMode, 'CTV_AGENCY');
  assert.equal(ctvCreate.data.order.ctvUid, 'ctv-100');

  // 3. Sales proposes supplier payment due date (M01 [1.3]) without auto-approving/creating PC
  const proposeRes = await callOrders(sales1Jwt, {
    action: 'propose_payment_due_date',
    orderCode: ord.orderCode,
    proposedPaymentDueDate: '2027-05-25',
    amountVnd: 12000000,
    note: 'NCC yêu cầu cọc trước 25/05'
  });
  assert.equal(proposeRes.status, 200);
  assert.equal(proposeRes.data.proposedPaymentDueDate, '2027-05-25');
  assert.equal(proposeRes.data.autoApproved, false);
  assert.equal(proposeRes.data.voucherCreated, false);

  // Sales is STILL blocked 403 from authoritative save_payment_schedule
  const blockedSched = await callOrders(sales1Jwt, {
    action: 'save_payment_schedule',
    orderCode: ord.orderCode,
    schedules: [{ dueDate: '2027-05-25', amountVnd: 12000000 }]
  });
  assert.equal(blockedSched.status, 403);

  // 4. KTTH & KTTT attempting to overwrite accountingNote -> 403 ACCOUNTING_NOTE_READONLY_FOR_ACCOUNTANT
  const ktthOverwrite = await callOrders(ktthJwt, {
    action: 'update_header',
    orderCode: ord.orderCode,
    patch: { accountingNote: 'KTTH ghi đè ghi chú của Sales' }
  });
  assert.equal(ktthOverwrite.status, 403);
  assert.equal(ktthOverwrite.data.error, 'ACCOUNTING_NOTE_READONLY_FOR_ACCOUNTANT');

  const ktttOverwrite = await callOrders(nv007Jwt, {
    action: 'update_header',
    orderCode: ord.orderCode,
    patch: { accountingNote: 'KTTT ghi đè ghi chú của Sales' }
  });
  assert.equal(ktttOverwrite.status, 403);
  assert.equal(ktttOverwrite.data.error, 'ACCOUNTING_NOTE_READONLY_FOR_ACCOUNTANT');

  // 5. Lock order -> Sales editing accountingNote gets 409 ORDER_LOCKED
  const savedOrder = plat.getDoc(`ops_orders/${ord.orderCode}`);
  plat.setDoc(`ops_orders/${ord.orderCode}`, { ...savedOrder, isLocked: true });
  const lockedEdit = await callOrders(sales1Jwt, {
    action: 'update_header',
    orderCode: ord.orderCode,
    patch: { accountingNote: 'Sales cố sửa sau khi khóa' }
  });
  assert.equal(lockedEdit.status, 409);
  assert.equal(lockedEdit.data.error, 'ORDER_LOCKED');
});

test('B1 [4/8] ops-invoices.js: VAT 4-state + lockVersion + 409 VAT_LOCKED_PROCESSING/VAT_STALE_VERSION + NV007 (BX=TRUE) reads 200', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform();
  seedCoreActors(plat);
  const callInv = (tok, body) => callEndpoint(invMod, 'https://ctv.timestravel.vn/api/ops-invoices', tok, body, plat.fetcher);

  const VALID_MST = '0100109106';
  plat.setDoc('ops_orders/TIMESBK7701', {
    orderCode: 'TIMESBK7701',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'linh_nv007@timestravel.vn',
    salesName: 'Phương Linh',
    salesStaffId: 'NV007',
    guestRepName: 'Khách VAT NV007',
    totalReceivable: 10000000
  });
  plat.setDoc('ops_orders/TIMESBK7702', {
    orderCode: 'TIMESBK7702',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    salesStaffId: 'NV010',
    guestRepName: 'Khách VAT Sales 1',
    totalReceivable: 20000000
  });

  const nv007Jwt = mintJwt({ uid: 'u-nv007', email: 'linh_nv007@timestravel.vn', name: 'Phương Linh', role: 'accountant_payment' });
  const sales1Jwt = mintJwt({ uid: 'u-s1', email: 'sales1@timestravel.vn', name: 'Nguyễn Sales 1', role: 'sales' });
  const taxJwt = mintJwt({ uid: 'u-nv006', email: 'tax_nv006@timestravel.vn', name: 'Kế toán Thuế', role: 'accountant_tax' });

  // 1. NV007 (BX=TRUE) requests VAT on own order -> 201, lockVersion=1
  const reqNv007 = await callInv(nv007Jwt, {
    action: 'request',
    orderCode: 'TIMESBK7701',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY TNHH DU LỊCH BÌNH MINH',
    companyAddress: '10 Lê Lợi, Đà Nẵng',
    buyerEmail: 'kt@binhminh.vn'
  });
  assert.equal(reqNv007.status, 201, JSON.stringify(reqNv007.data));
  assert.equal(reqNv007.data.request.lockVersion, 1);

  // Sales 1 requests VAT on Sales 1's order -> 201
  const reqSales1 = await callInv(sales1Jwt, {
    action: 'request',
    orderCode: 'TIMESBK7702',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY CP BIỂN ĐÔNG',
    companyAddress: '20 Trần Phú, Đà Nẵng',
    buyerEmail: 'kt@biendong.vn'
  });
  assert.equal(reqSales1.status, 201);

  // 2. NV007 (BX=TRUE, dataScope=all per v6.11.58 PDF) reads 200 across all 4 read handlers within assigned scope (never gets BK issue rights!)
  const listRes = await callInv(nv007Jwt, { action: 'list' });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.requests.length, 2);

  const getRes = await callInv(nv007Jwt, { action: 'get_invoice', requestId: 'VAT-TIMESBK7701' });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.data.request.orderCode, 'TIMESBK7701');

  const getByOrdRes = await callInv(nv007Jwt, { action: 'get_invoice_by_order', orderCode: 'TIMESBK7701' });
  assert.equal(getByOrdRes.status, 200);
  assert.equal(getByOrdRes.data.request.orderCode, 'TIMESBK7701');

  const getOtherByOrd = await callInv(nv007Jwt, { action: 'get_invoice_by_order', orderCode: 'TIMESBK7702' });
  assert.equal(getOtherByOrd.status, 200, 'NV007 with BX=TRUE and dataScope=all can view/request VAT on assigned-scope order (v6.11.58)');

  const sumRes = await callInv(nv007Jwt, { action: 'summary' });
  assert.equal(sumRes.status, 200);
  assert.equal(sumRes.data.pendingVatCount, 2);

  // 3. Sales / NV007 blocked 403 from accept / return / verify_or_issue
  const salesAccept = await callInv(sales1Jwt, {
    action: 'accept_invoice_request',
    requestId: 'VAT-TIMESBK7702'
  });
  assert.equal(salesAccept.status, 403);

  const salesIssue = await callInv(sales1Jwt, {
    action: 'verify_or_issue',
    requestId: 'VAT-TIMESBK7702',
    status: 'issued',
    invoiceNumber: '0009999'
  });
  assert.equal(salesIssue.status, 403);

  // 4. Tax Accountant (BK=TRUE) accepts -> processing (lockVersion 2) -> Sales edit blocked 409 VAT_LOCKED_PROCESSING
  const acceptRes = await callInv(taxJwt, {
    action: 'open_processing_invoice',
    requestId: 'VAT-TIMESBK7702'
  });
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.data.request.status, 'processing');
  assert.equal(acceptRes.data.request.lockVersion, 2);
  assert.equal(acceptRes.data.request.canEditBySales, false);

  const salesBlockedEdit = await callInv(sales1Jwt, {
    action: 'request',
    orderCode: 'TIMESBK7702',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY CP BIỂN ĐÔNG (SỬA LÚC ĐANG XỬ LÝ)',
    companyAddress: '20 Trần Phú',
    buyerEmail: 'kt@biendong.vn',
    lockVersion: 2
  });
  assert.equal(salesBlockedEdit.status, 409);
  assert.equal(salesBlockedEdit.data.error, 'VAT_LOCKED_PROCESSING');

  // 5. Tax Accountant returns -> returned (lockVersion 3) -> stale lockVersion=1 -> 409 VAT_STALE_VERSION; fresh lockVersion=3 -> 200 (lockVersion 4)
  const returnRes = await callInv(taxJwt, {
    action: 'return_invoice_request',
    requestId: 'VAT-TIMESBK7702',
    reason: 'Thiếu địa chỉ phường/quận'
  });
  assert.equal(returnRes.status, 200);
  assert.equal(returnRes.data.request.status, 'returned');
  assert.equal(returnRes.data.request.lockVersion, 3);
  assert.equal(returnRes.data.request.canEditBySales, true);

  const staleEdit = await callInv(sales1Jwt, {
    action: 'request',
    orderCode: 'TIMESBK7702',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY CP BIỂN ĐÔNG',
    companyAddress: '20 Trần Phú, Hải Châu, Đà Nẵng',
    buyerEmail: 'kt@biendong.vn',
    expectedLockVersion: 1
  });
  assert.equal(staleEdit.status, 409);
  assert.equal(staleEdit.data.error, 'VAT_STALE_VERSION');

  const freshEdit = await callInv(sales1Jwt, {
    action: 'request',
    orderCode: 'TIMESBK7702',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY CP BIỂN ĐÔNG',
    companyAddress: '20 Trần Phú, Hải Châu, Đà Nẵng',
    buyerEmail: 'kt@biendong.vn',
    expectedLockVersion: 3
  });
  assert.equal(freshEdit.status, 200);
  assert.equal(freshEdit.data.request.lockVersion, 4);

  // 6. Tax Accountant issues -> issued (lockVersion 5) -> Sales edit blocked 409
  const issueRes = await callInv(taxJwt, {
    action: 'verify_or_issue',
    requestId: 'VAT-TIMESBK7702',
    status: 'issued',
    invoiceSymbol: '1C27TT',
    invoiceNumber: '0001234',
    expectedLockVersion: 4
  });
  assert.equal(issueRes.status, 200);
  assert.equal(issueRes.data.request.status, 'issued');
  assert.equal(issueRes.data.request.lockVersion, 5);

  const editAfterIssued = await callInv(sales1Jwt, {
    action: 'request',
    orderCode: 'TIMESBK7702',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY CP BIỂN ĐÔNG',
    companyAddress: '20 Trần Phú',
    buyerEmail: 'kt@biendong.vn'
  });
  assert.equal(editAfterIssued.status, 409);
});

test('B1 [5/8] ops-staff.js: 76-col A:BX (BO/BP/BW/BX) parser + portal_admins sync preserves canRequestVatInvoice & col_BX', async () => {
  const opsSchema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const staffMod = await loadEsm('functions', 'api', 'ops-staff.js');

  assert.ok(staffMod.PHAN_QUYEN_RANGE_A_BX === 'A:BX' || staffMod.PHAN_QUYEN_RANGE_A_BX === 'A:BZ');
  assert.ok(staffMod.PHAN_QUYEN_76_MAX_COLS >= 76);
  assert.ok(opsSchema.PHAN_QUYEN_76_COLUMNS.length >= 76);

  const headerRow = opsSchema.PHAN_QUYEN_76_COLUMNS.map((c) => c.header);
  const nv007Row = new Array(opsSchema.PHAN_QUYEN_76_COLUMNS.length).fill('');
  const setCol = (colLetter, val) => {
    const def = opsSchema.PHAN_QUYEN_76_COLUMNS.find((c) => c.col === colLetter);
    assert.ok(def, `Column ${colLetter} must exist in 76-col schema`);
    nv007Row[def.index] = val;
  };
  setCol('A', 'Kế toán');
  setCol('B', 'NV007 - Phương Linh');
  setCol('C', 'Kế toán thanh toán');
  setCol('D', 'linh_nv007@timestravel.vn');
  setCol('E', 'ĐANG LÀM');
  setCol('F', 'TRUE');
  setCol('G', 'TRUE');
  setCol('H', 'TRUE');
  setCol('S', 'TRUE');
  setCol('T', 'NV007');
  setCol('U', 'Phương Linh');
  setCol('V', 'Trụ sở');
  setCol('W', 'linh_nv007@timestravel.vn');
  setCol('Y', 'Kế toán thanh toán');
  setCol('Z', 'Toàn công ty');
  setCol('AL', 'TRUE');
  setCol('AM', 'TRUE');
  setCol('BL', 'TRUE');
  setCol('BO', 'TRUE');
  setCol('BP', 'FALSE');
  setCol('BW', 'FALSE');
  setCol('BX', 'TRUE');

  const parsed = staffMod.parsePhanQuyen75SheetValues([[], [], [], headerRow, nv007Row]);
  assert.equal(parsed.range, 'A:BX');
  assert.equal(parsed.expectedColCount, 76);
  assert.equal(parsed.rows.length, 1);
  const row0 = parsed.rows[0];
  assert.equal(row0.effectivePermissions.canUsePersonalCrm, true, 'BO must parse TRUE');
  assert.equal(row0.effectivePermissions.canReadCompanyCrm, false, 'BP must parse FALSE');
  assert.equal(row0.effectivePermissions.canManageMasterCrm, false, 'BW must parse FALSE');
  assert.equal(row0.effectivePermissions.canRequestVatInvoice, true, 'BX must parse TRUE');

  const adminDoc = staffMod.buildPortalAdminRecordFromPhanQuyen75Row(row0);
  assert.equal(adminDoc.permissions.canRequestVatInvoice, true);
  assert.equal(adminDoc.permissions.col_BX, true);
  assert.equal(adminDoc.permissions.canUsePersonalCrm, true);
  assert.equal(adminDoc.permissions.col_BO, true);
  assert.equal(opsSchema.isCheckboxRbacSource(adminDoc.rbacSource), true);
});

test('B1 [6/8] 0-Byte accountingNote & hasAccountingNote strip across all 4 leak points (ops-email, quote-share, OpsVoucherPdf, OpsEmailPreviewView)', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await loadEsm('functions', 'api', 'ops-email.js');
  const quoteMod = await loadEsm('functions', 'api', 'quote-share.js');
  const voucherPdfMod = await loadEsm('src', 'views', 'ops', 'OpsVoucherPdf.js');
  const emailPrevMod = await loadEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const SECRET_NOTE = 'INTERNAL_ACCOUNTING_SECRET_XYZ_9988';

  // 1. ops-email.js: preview_booking_email & preview_customer_email & send_customer_email -> 0 bytes of SECRET_NOTE
  const plat = makeMockPlatform();
  seedCoreActors(plat);
  const callEmail = (tok, body) => callEndpoint(emailMod, 'https://ctv.timestravel.vn/api/ops-email', tok, body, plat.fetcher);

  plat.setDoc('ops_orders/TIMESBK8801', {
    orderCode: 'TIMESBK8801',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Trần Văn Khách',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nguyễn Sales 1',
    branchCode: 'VPĐN',
    totalReceivable: 10000000,
    actualReceived: 2000000,
    remainingReceivable: 8000000,
    accountingNote: SECRET_NOTE,
    hasAccountingNote: true,
    itemIds: ['TIMESBK8801_i1']
  });
  plat.setDoc('ops_order_items/TIMESBK8801_i1', {
    itemId: 'TIMESBK8801_i1',
    orderCode: 'TIMESBK8801',
    serviceType: 'hotel',
    supplierCode: 'KS0001',
    supplierName: 'Furama Resort Đà Nẵng',
    checkIn: '2027-07-01',
    checkOut: '2027-07-03',
    nights: 2,
    roomsCount: 1,
    adults: 2,
    accountingNote: SECRET_NOTE
  });

  const sales1Jwt = mintJwt({ uid: 'u-s1', email: 'sales1@timestravel.vn', name: 'Nguyễn Sales 1', role: 'sales' });
  const supPrev = await callEmail(sales1Jwt, {
    action: 'preview_booking_email',
    orderCode: 'TIMESBK8801',
    itemId: 'TIMESBK8801_i1',
    customNote: `Xin phòng tầng cao\nGhi chú cho kế toán: ${SECRET_NOTE}`
  });
  assert.equal(supPrev.status, 200);
  assert.equal(JSON.stringify(supPrev.data).includes(SECRET_NOTE), false, 'Supplier email preview must contain 0 bytes of accountingNote');
  assert.equal(JSON.stringify(supPrev.data).includes('hasAccountingNote'), false);

  const custPrev = await callEmail(sales1Jwt, {
    action: 'preview_customer_email',
    orderCode: 'TIMESBK8801'
  });
  assert.equal(custPrev.status, 200);
  assert.equal(JSON.stringify(custPrev.data).includes(SECRET_NOTE), false, 'Customer email preview must contain 0 bytes of accountingNote');

  const custSend = await callEmail(sales1Jwt, {
    action: 'send_customer_email',
    orderCode: 'TIMESBK8801',
    to: 'khach@example.com',
    bodyText: `Xác nhận đơn\nGhi chú cho kế toán: ${SECRET_NOTE}`
  });
  assert.equal(custSend.status, 200);
  const outboxDocs = plat.listCol('ops_outbound_outbox');
  assert.equal(outboxDocs.some((d) => JSON.stringify(d.data).includes(SECRET_NOTE)), false, 'Outbound customer email must strip accountingNote 100%');

  // 2. quote-share.js: FORBIDDEN_SENSITIVE_KEY_RE blocks accountingNote & hasAccountingNote
  const quoteSrc = fs.readFileSync(path.join(ROOT, 'functions', 'api', 'quote-share.js'), 'utf8');
  assert.ok(quoteSrc.includes('accountingnote|hasaccountingnote'), 'quote-share.js FORBIDDEN_SENSITIVE_KEY_RE must include accountingNote & hasAccountingNote');
  const sanitizedQuote = quoteMod.sanitizePublicQuoteSnapshot({
    hotelName: 'Furama Resort',
    accountingNote: SECRET_NOTE,
    hasAccountingNote: true,
    notes: `Khách cần ăn sáng\nGhi chú cho kế toán: ${SECRET_NOTE}`,
    grandTotal: 10000000
  });
  assert.equal(JSON.stringify(sanitizedQuote).includes(SECRET_NOTE), false, 'quote-share snapshot must strip accountingNote');
  assert.equal(sanitizedQuote.accountingNote, undefined);
  assert.equal(sanitizedQuote.hasAccountingNote, undefined);

  // 3. OpsVoucherPdf.js: 0 bytes of accountingNote in voucher PDF HTML
  const pdfHtml = voucherPdfMod.buildOpsVoucherPrintHtml({
    voucher: {
      voucherNo: 'PT2027-01',
      voucherType: 'PT',
      status: 'confirmed',
      isVerified: true,
      bankTxId: 'BTX_2027_01',
      verificationStatus: 'confirmed',
      confirmedBy: 'lananh_nv005@timestravel.vn',
      amount: 5000000,
      payerName: 'Trần Văn Khách',
      orderCode: 'TIMESBK8801',
      reason: `Thanh toán đợt 1 ${SECRET_NOTE}\nGhi chú cho kế toán: ${SECRET_NOTE}`,
      accountingNote: SECRET_NOTE,
      hasAccountingNote: true
    },
    order: {
      orderCode: 'TIMESBK8801',
      guestRepName: 'Trần Văn Khách',
      totalReceivable: 10000000,
      actualReceived: 5000000,
      accountingNote: SECRET_NOTE,
      hasAccountingNote: true
    }
  });
  assert.equal(pdfHtml.includes(SECRET_NOTE), false, 'OpsVoucherPdf HTML must contain 0 bytes of accountingNote');
  assert.equal(pdfHtml.includes('hasAccountingNote'), false);

  // 4. OpsEmailPreviewView.js: stripAccountingNoteFromEmailPreview strips 100%
  const cleanedPrevText = emailPrevMod.stripAccountingNoteFromEmailPreview(
    `Dear Team,\nXin giữ phòng.\nGhi chú cho kế toán: ${SECRET_NOTE}\nTrân trọng.`,
    SECRET_NOTE
  );
  assert.equal(cleanedPrevText.includes(SECRET_NOTE), false, 'OpsEmailPreviewView must strip accountingNote 100%');
  assert.equal(cleanedPrevText.includes('Ghi chú cho kế toán'), false);
});

test('B1 [7/8] Thin delegator CTV requests via /api/ops-orders -> functions/_lib/ctvRequestsCore.js', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform();
  seedCoreActors(plat);
  const callOrders = (tok, body) => callEndpoint(ordersMod, 'https://ctv.timestravel.vn/api/ops-orders', tok, body, plat.fetcher);

  const founderJwt = mintJwt({ uid: 'u-f', email: 'book.timestravel@gmail.com', name: 'Founder Admin', role: 'founder' });
  const sales1Jwt = mintJwt({ uid: 'u-s1', email: 'sales1@timestravel.vn', name: 'Nguyễn Sales 1', role: 'sales' });

  // 1. get_ctv_reply_templates & save_ctv_reply_templates (Founder 200 vs Sales 403)
  const tplGet = await callOrders(sales1Jwt, {
    action: 'get_ctv_reply_templates'
  });
  assert.equal(tplGet.status, 200);
  assert.ok(tplGet.data.templates?.available);

  const tplSaveBlocked = await callOrders(sales1Jwt, {
    action: 'save_ctv_reply_templates',
    templates: { available: 'Sales hack' }
  });
  assert.equal(tplSaveBlocked.status, 403);

  const tplSaveFounder = await callOrders(founderJwt, {
    action: 'save_ctv_reply_templates',
    templates: { available: 'Dạ {hotelName} còn {roomName} ngày {stayDates} cho {guestCount} ạ.' }
  });
  assert.equal(tplSaveFounder.status, 200);

  // 2. backfill_ctv_request_short_codes (dryRun) + check_overdue_30m alias + convert_ctv_request_to_booking alias
  plat.setDoc('ops_pilot_ctv_requests/ORD_LEGACY_01', {
    requestId: 'ORD_LEGACY_01',
    dataEnv: 'pilot',
    hotelName: 'Furama Resort Đà Nẵng',
    checkIn: '2027-08-01',
    checkOut: '2027-08-03',
    roomsCount: 1,
    adults: 2,
    guestRepName: 'Khách CTV Delegator',
    assignedSalesEmail: 'sales1@timestravel.vn',
    createdAt: '2026-12-01T08:00:00.000Z'
  });
  plat.setDoc('portal_orders/ORD_LEGACY_01', {
    requestId: 'ORD_LEGACY_01',
    dataEnv: 'pilot',
    hotelName: 'Furama Resort Đà Nẵng',
    checkIn: '2027-08-01',
    checkOut: '2027-08-03',
    roomsCount: 1,
    adults: 2,
    guestRepName: 'Khách CTV Delegator',
    assignedSalesEmail: 'sales1@timestravel.vn',
    createdAt: '2026-12-01T08:00:00.000Z'
  });

  const bfRes = await callOrders(founderJwt, {
    action: 'backfill_ctv_request_short_codes',
    dryRun: true
  });
  assert.equal(bfRes.status, 200);
  assert.equal(bfRes.data.assignments[0].shortCode, 'GIA0001');

  const overdueRes = await callOrders(founderJwt, {
    action: 'check_overdue_30m'
  });
  assert.equal(overdueRes.status, 200);

  const convRes = await callOrders(sales1Jwt, {
    action: 'convert_ctv_request_to_booking',
    requestId: 'ORD_LEGACY_01',
    orderDraft: {
      guestRepName: 'Khách CTV Delegator',
      totalReceivable: 9000000
    }
  });
  assert.equal(convRes.status === 200 || convRes.status === 201, true, JSON.stringify(convRes.data));
  assert.match(String(convRes.data.orderCode || ''), /^TIMESBK/);
});

test('B1 [8/8] Hygiene & Zero hardcoded phan_quyen_75col_a_bw checks across all 7 owned files', () => {
  const owned = [
    'functions/api/ops-orders.js',
    'functions/api/ops-invoices.js',
    'functions/api/ops-staff.js',
    'functions/api/ops-email.js',
    'functions/api/quote-share.js',
    'src/views/ops/OpsVoucherPdf.js',
    'src/views/ops/OpsEmailPreviewView.js'
  ];
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const hardRbacRe = /===?\s*['"]phan_quyen_75col_a_bw['"]/;

  for (const rel of owned) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(src), false, `${rel} must contain 0 Unicode emoji`);
    assert.equal(cdnRe.test(src), false, `${rel} must contain 0 external CDN links`);
    assert.equal(hardRbacRe.test(src), false, `${rel} must use isCheckboxRbacSource() instead of hardcoded === 'phan_quyen_75col_a_bw'`);
  }
});
