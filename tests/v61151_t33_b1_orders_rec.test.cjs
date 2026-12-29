'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v61151-t33-b1-orders-rec') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();
const LIVE_RECONCILE_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
const FORBIDDEN_TAX_REGEX = /(totalNet|unitNet|netCost|actualPaid|totalPayable|supplierPaid|orderProfit|commission|paymentSchedules|creditOffset|uncReminders|fundLedgers|crmCustomer|disbursementRequests|paymentVouchers|rawBankTransactions|bankStatement)/i;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    RECONCILE_2027_SHEET_ID: LIVE_RECONCILE_SHEET_ID,
    ...extra
  };
}

function makeReq(url, jwt, body, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(edgeAuth, { sheetsBatchGetHandler = null } = {}) {
  const docs = new Map();
  const calls = [];
  const sheetsBatchUpdates = [];
  const sheetsBatchGets = [];
  const queriedCollections = [];
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const countPrefix = (prefix) => {
    let n = 0;
    for (const k of docs.keys()) {
      if (k.startsWith(prefix)) n += 1;
    }
    return n;
  };

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2027-01-15T06:00:00Z'
    };
  }

  function matchesFilter(docData, filter) {
    if (!filter) return true;
    if (filter.fieldFilter) {
      const fp = filter.fieldFilter.field?.fieldPath || '';
      const op = filter.fieldFilter.op || '';
      const targetVal = edgeAuth.fromFirestoreValue(filter.fieldFilter.value);
      const actualVal = docData?.[fp];
      if (op === 'EQUAL') return actualVal === targetVal;
      if (op === 'IN' && Array.isArray(targetVal)) return targetVal.includes(actualVal);
      return true;
    }
    if (filter.compositeFilter?.filters) {
      return filter.compositeFilter.filters.every((sub) => matchesFilter(docData, sub));
    }
    return true;
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61151-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchGet')) {
      sheetsBatchGets.push({ url });
      if (typeof sheetsBatchGetHandler === 'function') {
        return await sheetsBatchGetHandler(url, init);
      }
      return new Response(JSON.stringify({ valueRanges: [] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchUpdate')) {
      const payload = JSON.parse(init.body || '{}');
      sheetsBatchUpdates.push({ url, payload });
      return new Response(
        JSON.stringify({
          spreadsheetId: LIVE_RECONCILE_SHEET_ID,
          totalUpdatedCells: Array.isArray(payload.data) ? payload.data.length : 0,
          totalUpdatedRows: Array.isArray(payload.data) ? payload.data.length : 0
        }),
        { status: 200 }
      );
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (url.endsWith(':runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const colId = payload?.structuredQuery?.from?.[0]?.collectionId || '';
      queriedCollections.push(colId);
      const where = payload?.structuredQuery?.where || null;
      const prefix = `${colId}/`;
      const results = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(prefix) || k.slice(prefix.length).includes('/')) continue;
        if (matchesFilter(v, where)) {
          results.push({ document: toPayload(k, v) });
        }
      }
      return new Response(JSON.stringify(results.length ? results : [{ readTime: '2027-01-15T06:00:00Z' }]), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const names = Array.isArray(payload.documents) ? payload.documents : [];
      const rows = names.map((fullName) => {
        const rel = fullName.split('/documents/')[1] || '';
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.split('/documents/')[1] || '';
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.split('/documents/')[1] || '';
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-15T06:00:01Z' })) }), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const after = decodeURIComponent(url.split('/documents/')[1].split('?')[0]);
      const parts = after.split('/').filter(Boolean);
      if (method === 'GET' && parts.length === 1) {
        queriedCollections.push(parts[0]);
        const prefix = `${parts[0]}/`;
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET' && parts.length === 2) {
        const key = `${parts[0]}/${parts[1]}`;
        if (!docs.has(key)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(key, docs.get(key))), { status: 200 });
      }
      if (method === 'PATCH' && parts.length === 2) {
        const key = `${parts[0]}/${parts[1]}`;
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}'));
        const cur = docs.get(key) || {};
        docs.set(key, { ...cur, ...parsed });
        return new Response(JSON.stringify(toPayload(key, docs.get(key))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNMOCKED_URL', url }), { status: 404 });
  }

  return { docs, calls, sheetsBatchUpdates, sheetsBatchGets, queriedCollections, setDoc, getDoc, countPrefix, fetcher };
}

function seedTaxCheckboxUsers(plat) {
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    active: true,
    email: 'founder@timestravel.vn',
    name: 'Founder Admin',
    role: 'super_admin',
    isSuperAdmin: true
  });
  // Checkbox RBAC Tax Accountant: col_BK=TRUE, col_AS=FALSE, dataScope='all', ZERO NV006 hardcode
  plat.setDoc('portal_admins/tax.checkbox@timestravel.vn', {
    active: true,
    email: 'tax.checkbox@timestravel.vn',
    name: 'Kế toán Thuế Checkbox',
    staffId: 'TAX01',
    rbacSource: 'phan_quyen_75col_a_bw',
    dataScope: 'all',
    permissions: {
      col_BK: true,
      col_AS: false,
      canManageVatInvoice: true,
      canExportReports: false
    }
  });
  // Checkbox RBAC Sales without col_AS or col_BK -> must be blocked 403 on export_orders
  plat.setDoc('portal_admins/sales.noexp@timestravel.vn', {
    active: true,
    email: 'sales.noexp@timestravel.vn',
    name: 'Sales Không Xuất',
    staffId: 'SL01',
    rbacSource: 'phan_quyen_75col_a_bw',
    dataScope: 'own',
    permissions: {
      col_BK: false,
      col_AS: false,
      canManageVatInvoice: false,
      canExportReports: false,
      canCreateEditOrder: true
    }
  });
  plat.setDoc('portal_admins/ktth@timestravel.vn', {
    active: true,
    email: 'ktth@timestravel.vn',
    name: 'Kế toán Tổng hợp',
    role: 'accountant',
    staffRole: 'accountant_general',
    accountingSubrole: 'accountant_general',
    isAccountant: true,
    isGeneralAccountant: true,
    isStrictAccountant: true,
    permissions: {
      ops_finance: true,
      canCreatePaymentVoucher: true,
      canCreateReceiptVoucher: true,
      canReconcileBank: true
    }
  });
}

test('v6.11.51 [TC01] M05 ops-orders.js: Hard Tax isolation (list/detail/export/lookup) 0 root leak, 0 FUND_LEDGERS query, col_BK export gate without col_AS, verified paymentSources/payerNames only', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth);
  const env = makeEnv();
  seedTaxCheckboxUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });

  const order1 = {
    orderCode: 'TIMESBK33001',
    dataEnv: 'live',
    orderType: 'BOOKING',
    status: 'confirmed',
    serviceType: 'hotel',
    serviceSummary: 'Alba Wellness Resort',
    roomSummary: '2 phòng Deluxe',
    roomsCount: 2,
    bookedDate: '2027-01-10',
    checkIn: '2027-02-01',
    checkOut: '2027-02-04',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    customerType: 'DOANH_NGHIEP',
    guestRepName: 'Nguyễn Minh An',
    salesEmail: 'sales.noexp@timestravel.vn',
    salesName: 'Sales Một',
    salesStaffId: 'SL01',
    totalReceivable: 18500000,
    actualReceived: 18500000,
    totalNet: 14000000,
    unitNet: 7000000,
    netCost: 14000000,
    totalPayable: 14000000,
    actualPaid: 10000000,
    supplierPaid: 10000000,
    orderProfit: 4500000,
    commission: 450000,
    commissionStatus: 'approved',
    crmCustomer: { phone: '0909111222', vipTier: 'GOLD' },
    paymentSchedules: [{ dueDate: '2027-01-25', amountVnd: 14000000, status: 'pending' }],
    services: [
      {
        serviceType: 'hotel',
        supplierName: 'Alba Wellness',
        totalNet: 14000000,
        unitNet: 7000000,
        netCost: 14000000,
        supplierPaid: 10000000,
        commission: 450000,
        crmCustomer: { secret: true }
      }
    ],
    needsInvoice: true,
    vatStatus: 'processing',
    itemIds: ['TIMESBK33001_i1'],
    itemCount: 1,
    updatedAt: '2027-01-15T06:00:00Z',
    updatedAtEpoch: 1800000000000
  };
  plat.setDoc('ops_orders/TIMESBK33001', order1);
  plat.setDoc('ops_order_items/TIMESBK33001_i1', {
    itemId: 'TIMESBK33001_i1',
    orderCode: 'TIMESBK33001',
    serviceType: 'hotel',
    supplierName: 'Alba Wellness Resort',
    roomsCount: 2,
    unitNet: 7000000,
    netCost: 14000000,
    totalNet: 14000000,
    supplierPaid: 10000000,
    roomLines: [{ roomName: 'Deluxe', qty: 2, nights: 3, unitNet: 2333333 }],
    uncDueAt: '2027-01-20',
    uncFiles: []
  });
  plat.setDoc('ops_order_index/live_manifest', {
    activeBuckets: ['live_active_0'],
    monthParts: { '202701': { totalParts: 1 } }
  });
  plat.setDoc('ops_order_index/live_active_0', {
    entries: { TIMESBK33001: opsSchema.encodeOrderIndexEntry(order1) }
  });
  plat.setDoc('ops_order_index/live_m_202701_p1', {
    entries: { TIMESBK33001: opsSchema.encodeOrderIndexEntry(order1) }
  });

  // Seed sensitive FUND_LEDGERS credit offset proposal (MUST NEVER be queried or returned for Tax Accountant)
  plat.setDoc('ops_fund_ledgers/COFF_33001', {
    recordKind: 'SUPPLIER_CREDIT_OFFSET_PROPOSAL',
    dataEnv: 'live',
    targetOrderCode: 'TIMESBK33001',
    status: 'pending_approval',
    amountVnd: 2000000,
    createdAt: '2027-01-12T00:00:00Z'
  });

  // Seed VAT request
  plat.setDoc('ops_invoice_requests/VAT-TIMESBK33001', {
    requestId: 'VAT-TIMESBK33001',
    orderCode: 'TIMESBK33001',
    dataEnv: 'live',
    status: 'processing',
    requestedBySales: true,
    companyName: 'Công ty TNHH Ánh Dương',
    taxCode: '0100109106',
    requestedAmount: 18500000,
    note: 'Xuất gộp phòng và ăn sáng',
    updatedAt: '2027-01-14T08:00:00Z'
  });

  // Seed 2 CONFIRMED receipts + 2 UNVERIFIED/NON-RECEIPT records (only confirmed receipts may appear!)
  plat.setDoc('ops_vouchers_cash/PT3301', {
    voucherNo: 'PT3301',
    voucherType: 'RECEIPT',
    direction: 'IN',
    status: 'confirmed',
    dataEnv: 'live',
    orderCode: 'TIMESBK33001',
    fundAccountGroup: 'COMPANY_BANK',
    paymentMethod: 'bank_transfer',
    amount: 10000000,
    payerName: 'CONG TY ANH DUONG'
  });
  plat.setDoc('ops_vouchers_cash/PT3302', {
    voucherNo: 'PT3302',
    voucherType: 'RECEIPT',
    direction: 'IN',
    status: 'confirmed',
    dataEnv: 'live',
    orderCode: 'TIMESBK33001',
    fundAccountGroup: 'PL_ACCOUNT',
    paymentMethod: 'bank_transfer',
    amount: 8500000,
    payerName: 'NGUYEN MINH AN'
  });
  plat.setDoc('ops_vouchers_cash/PTC3303', {
    voucherNo: 'PTC3303',
    voucherType: 'PENDING_RECEIPT',
    direction: 'IN',
    status: 'pending',
    dataEnv: 'live',
    orderCode: 'TIMESBK33001',
    fundAccountGroup: 'NTS_ACCOUNT',
    paymentMethod: 'bank_transfer',
    amount: 5000000,
    payerName: 'NGUOI CHUA XAC MINH'
  });
  plat.setDoc('ops_vouchers_cash/PC3304', {
    voucherNo: 'PC3304',
    voucherType: 'PAYMENT',
    direction: 'OUT',
    status: 'confirmed',
    dataEnv: 'live',
    orderCode: 'TIMESBK33001',
    fundAccountGroup: 'OTHER_SOURCE',
    paymentMethod: 'bank_transfer',
    amount: 10000000,
    payerName: 'CHI NCC'
  });

  const taxJwt = await mintJwt(edgeAuth, { uid: 'u-tax', email: 'tax.checkbox@timestravel.vn' });
  const salesNoExpJwt = await mintJwt(edgeAuth, { uid: 'u-sales-noexp', email: 'sales.noexp@timestravel.vn' });

  // 1) detail for Tax Accountant (col_BK=TRUE, col_AS=FALSE): 0 FUND_LEDGERS query, 0 forbidden keys anywhere!
  plat.queriedCollections.length = 0;
  const rDet = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', taxJwt, { action: 'detail', orderCode: 'TIMESBK33001' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDet.status, 200);
  const jDet = await rDet.json();
  assert.equal(jDet.ok, true);
  assert.equal(jDet.taxSafeProjection, true);
  assert.equal(plat.queriedCollections.includes('ops_fund_ledgers'), false, 'Tax Accountant detail MUST NOT query ops_fund_ledgers');
  assert.equal(FORBIDDEN_TAX_REGEX.test(JSON.stringify(jDet)), false, `Tax detail leaked forbidden key: ${JSON.stringify(jDet)}`);
  assert.equal(jDet.order.totalReceivable, 18500000);
  assert.deepEqual(jDet.order.paymentSources, ['TK công ty', 'TK PL']);
  assert.deepEqual(jDet.order.payerNames, ['CONG TY ANH DUONG', 'NGUYEN MINH AN']);
  assert.equal(jDet.order.paymentSources.includes('TK NTS'), false, 'Unverified PTC MUST NOT appear in paymentSources');
  assert.equal(jDet.order.payerNames.includes('NGUOI CHUA XAC MINH'), false);
  assert.equal(jDet.order.hasVatRequest, true);
  assert.equal(jDet.order.requestedInvoiceAmount, 18500000);

  // 2) list for Tax Accountant: 0 forbidden keys anywhere
  const rList = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', taxJwt, { action: 'list' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rList.status, 200);
  const jList = await rList.json();
  assert.equal(jList.orders.length, 1);
  assert.equal(FORBIDDEN_TAX_REGEX.test(JSON.stringify(jList)), false, 'Tax list MUST have 0 forbidden keys');
  assert.deepEqual(jList.orders[0].paymentSources, ['TK công ty', 'TK PL']);
  assert.deepEqual(jList.orders[0].payerNames, ['CONG TY ANH DUONG', 'NGUYEN MINH AN']);

  // 3) export_orders for Tax Accountant: ALLOWED via col_BK=TRUE even when col_AS=FALSE!
  const rExpTax = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', taxJwt, { action: 'export_orders' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rExpTax.status, 200);
  const jExpTax = await rExpTax.json();
  assert.equal(jExpTax.exported, true);
  assert.equal(jExpTax.exportScope, 'tax_vat_safe');
  assert.equal(jExpTax.taxSafeProjection, true);
  assert.equal(jExpTax.orders.length, 1);
  assert.equal(FORBIDDEN_TAX_REGEX.test(JSON.stringify(jExpTax)), false, 'Tax export_orders MUST have 0 forbidden keys');

  // 4) Non-tax checkbox user with col_AS=FALSE & col_BK=FALSE -> 403 EXPORT_ORDERS_FORBIDDEN
  const rExpDeny = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', salesNoExpJwt, { action: 'export_orders' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rExpDeny.status, 403);
  assert.equal((await rExpDeny.json()).error, 'EXPORT_ORDERS_FORBIDDEN');
});

test('v6.11.51 [TC02] M05 ops-orders.js: Extended Tax filters (checkIn/checkOut independent, booked, customerType, paymentSource, amountField+min/max, hasVatRequest, vatStatus, serviceType, orderStatus, search by company/MST)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth);
  const env = makeEnv();
  seedTaxCheckboxUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });

  const ordA = {
    orderCode: 'TIMESBK33101',
    dataEnv: 'live',
    orderType: 'BOOKING',
    status: 'confirmed',
    serviceType: 'hotel',
    bookedDate: '2027-01-05',
    checkIn: '2027-02-10',
    checkOut: '2027-02-12',
    branch: 'VP Hà Nội',
    branchCode: 'VPHN',
    customerType: 'DOANH_NGHIEP',
    guestRepName: 'Trần Văn A',
    salesEmail: 'sales1@timestravel.vn',
    salesStaffId: 'NV010',
    totalReceivable: 12000000,
    actualReceived: 12000000,
    needsInvoice: true,
    vatStatus: 'requested',
    updatedAtEpoch: 1800000001000
  };
  const ordB = {
    orderCode: 'TIMESBK33102',
    dataEnv: 'live',
    orderType: 'RETAIL_SERVICE',
    status: 'completed',
    serviceType: 'ticket',
    bookedDate: '2027-01-20',
    checkIn: '2027-03-01',
    checkOut: '',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    customerType: 'CTV',
    guestRepName: 'Lê Thị B',
    salesEmail: 'sales2@timestravel.vn',
    salesStaffId: 'NV011',
    totalReceivable: 1328000,
    actualReceived: 1328000,
    needsInvoice: false,
    vatStatus: '',
    updatedAtEpoch: 1800000002000
  };
  plat.setDoc('ops_orders/TIMESBK33101', ordA);
  plat.setDoc('ops_orders/TIMESBK33102', ordB);
  plat.setDoc('ops_order_index/live_manifest', {
    activeBuckets: ['live_active_0'],
    monthParts: { '202701': { totalParts: 1 } }
  });
  plat.setDoc('ops_order_index/live_active_0', {
    entries: {
      TIMESBK33101: opsSchema.encodeOrderIndexEntry(ordA),
      TIMESBK33102: opsSchema.encodeOrderIndexEntry(ordB)
    }
  });
  plat.setDoc('ops_order_index/live_m_202701_p1', {
    entries: {
      TIMESBK33101: opsSchema.encodeOrderIndexEntry(ordA),
      TIMESBK33102: opsSchema.encodeOrderIndexEntry(ordB)
    }
  });
  plat.setDoc('ops_invoice_requests/VAT-TIMESBK33101', {
    requestId: 'VAT-TIMESBK33101',
    orderCode: 'TIMESBK33101',
    dataEnv: 'live',
    status: 'requested',
    resubmittedAfterReturn: true,
    requestedBySales: true,
    companyName: 'Tập đoàn Sao Mai',
    taxCode: '0301234567',
    requestedAmount: 9500000
  });
  plat.setDoc('ops_vouchers_cash/PT33101', {
    voucherNo: 'PT33101',
    voucherType: 'RECEIPT',
    direction: 'IN',
    status: 'confirmed',
    dataEnv: 'live',
    orderCode: 'TIMESBK33101',
    fundAccountGroup: 'COMPANY_BANK',
    paymentMethod: 'bank_transfer',
    amount: 12000000,
    payerName: 'SAO MAI CORP'
  });

  const taxJwt = await mintJwt(edgeAuth, { uid: 'u-tax', email: 'tax.checkbox@timestravel.vn' });
  const callList = async (body) => {
    const r = await ordersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-orders', taxJwt, { action: 'list', ...body }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(r.status, 200);
    return await r.json();
  };

  // Search by MST & Company Name
  const byMst = await callList({ search: '0301234567' });
  assert.deepEqual(byMst.orders.map((o) => o.orderCode), ['TIMESBK33101']);

  const byCompany = await callList({ search: 'Sao Mai' });
  assert.deepEqual(byCompany.orders.map((o) => o.orderCode), ['TIMESBK33101']);

  // hasVatRequest yes / no + vatStatus='sales_updated'
  const vatYes = await callList({ hasVatRequest: 'yes', vatStatus: 'sales_updated' });
  assert.deepEqual(vatYes.orders.map((o) => o.orderCode), ['TIMESBK33101']);

  const vatNo = await callList({ hasVatRequest: 'no', serviceType: 'ticket', orderStatus: 'completed', customerType: 'CTV' });
  assert.deepEqual(vatNo.orders.map((o) => o.orderCode), ['TIMESBK33102']);
  assert.equal(vatNo.orders[0].roomCountDisplay, '', 'Ticket order roomCountDisplay MUST be empty string');

  // amountField = requestedInvoiceAmount vs totalReceivable
  const byReqAmt = await callList({ amountField: 'requestedInvoiceAmount', amountMin: 9000000, amountMax: 10000000 });
  assert.deepEqual(byReqAmt.orders.map((o) => o.orderCode), ['TIMESBK33101']);
  const byReqAmtMiss = await callList({ amountField: 'requestedInvoiceAmount', amountMin: 11000000 });
  assert.deepEqual(byReqAmtMiss.orders, [], 'requestedInvoiceAmount is 9.5M (< 11M), even though totalReceivable is 12M');

  // Independent checkOutFrom/To + paymentSource
  const byCheckOut = await callList({ checkOutFrom: '2027-02-11', checkOutTo: '2027-02-15', paymentSource: 'TK công ty' });
  assert.deepEqual(byCheckOut.orders.map((o) => o.orderCode), ['TIMESBK33101']);
});

test('v6.11.51 [TC03] 08.2 ops-reconcile.js: Fail-Closed 409 when formulaSampleRows===null or formula "=" found in U/V or AC/AD', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth);
  const env = makeEnv();
  seedTaxCheckboxUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });

  const ktthJwt = await mintJwt(edgeAuth, { uid: 'u-ktth', email: 'ktth@timestravel.vn', role: 'accountant' });
  const founderJwt = await mintJwt(edgeAuth, { uid: 'u-founder-rec', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const callRec = async (body, jwt = ktthJwt) => {
    const r = await recMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, body),
      env,
      fetcher: plat.fetcher
    });
    return { status: r.status, body: await r.json() };
  };

  const companyHeader = new Array(24).fill('');
  companyHeader[8] = 'Nội dung';
  companyHeader[9] = 'Bút toán';
  companyHeader[11] = 'Mã xác nhận';
  companyHeader[12] = 'Gợi ý';
  companyHeader[13] = 'Mục thu chi';
  companyHeader[14] = 'Ghi chú';
  companyHeader[20] = 'MÃ PHIẾU (WEB)';
  companyHeader[21] = 'TRẠNG THÁI PHIẾU (WEB)';

  // 1) probe_reconcile_2027_headers with formulaSampleRows omitted (null) -> 409 Fail-Closed!
  const rProbeNull = await callRec({
    action: 'probe_reconcile_2027_headers',
    sourceGroup: 'COMPANY_BANK',
    headerRows: [companyHeader]
  }, founderJwt);
  assert.equal(rProbeNull.status, 409);
  assert.equal(rProbeNull.body.error, 'SHEET_FORMULA_SAMPLE_UNAVAILABLE');

  // 2) sync_reconcile_2027_sheet_row with explicit formulaSampleRows: null -> 409 Fail-Closed (0 writes)!
  const rSyncNull = await callRec({
    action: 'sync_reconcile_2027_sheet_row',
    sourceGroup: 'COMPANY_BANK',
    rowIndex: 10,
    webVoucherCode: 'PC0010',
    webSyncStatus: 'Đã chi',
    formulaSampleRows: null,
    dryRun: false
  });
  assert.equal(rSyncNull.status, 409);
  assert.equal(rSyncNull.body.error, 'SHEET_FORMULA_SAMPLE_UNAVAILABLE');
  assert.equal(plat.sheetsBatchUpdates.length, 0);

  // 3) sync_reconcile_2027_sheet_row writing U/V with dryRun:false and NO formulaSampleRows -> 409 Fail-Closed!
  const rSyncVoucherNoSamples = await callRec({
    action: 'sync_reconcile_2027_sheet_row',
    sourceGroup: 'COMPANY_BANK',
    rowIndex: 10,
    webVoucherCode: 'PC0011',
    webSyncStatus: 'Đã chi',
    dryRun: false
  });
  assert.equal(rSyncVoucherNoSamples.status, 409);
  assert.equal(rSyncVoucherNoSamples.body.error, 'SHEET_FORMULA_SAMPLE_UNAVAILABLE');
  assert.equal(plat.sheetsBatchUpdates.length, 0);

  // 4) Formula '=' inside U on COMPANY_BANK -> 409 SHEET_FORMULA_CELL_PROTECTED!
  const formulaU = new Array(24).fill('');
  formulaU[20] = '=VLOOKUP(A3,Sheet2!A:B,2,FALSE)';
  const rFormulaU = await callRec({
    action: 'sync_reconcile_2027_sheet_row',
    sourceGroup: 'COMPANY_BANK',
    rowIndex: 10,
    webVoucherCode: 'PC0012',
    headerRows: [companyHeader],
    formulaSampleRows: [formulaU],
    dryRun: false
  });
  assert.equal(rFormulaU.status, 409);
  assert.equal(rFormulaU.body.error, 'SHEET_FORMULA_CELL_PROTECTED');
  assert.equal(rFormulaU.body.blockedColumns[0].col, 'U');
  assert.equal(plat.sheetsBatchUpdates.length, 0);

  // 5) Formula '=' inside AC on TK PL -> 409 SHEET_FORMULA_CELL_PROTECTED!
  const formulaAc = new Array(32).fill('');
  formulaAc[28] = '=IF(W3="","",W3)';
  const rFormulaAc = await callRec({
    action: 'sync_reconcile_2027_sheet_row',
    sourceGroup: 'PL_ACCOUNT',
    rowIndex: 12,
    webVoucherCode: 'PC0013',
    webSyncStatus: 'Đã chi',
    formulaSampleRows: [formulaAc],
    dryRun: false
  });
  assert.equal(rFormulaAc.status, 409);
  assert.equal(rFormulaAc.body.error, 'SHEET_FORMULA_CELL_PROTECTED');
  assert.equal(rFormulaAc.body.blockedColumns[0].col, 'AC');
  assert.equal(plat.sheetsBatchUpdates.length, 0);

  // 6) Clean formulaSampleRows on TK PL writes strictly AC/AD (never U/V!) -> 200 OK
  const cleanPl = new Array(32).fill('');
  const rPlOk = await callRec({
    action: 'sync_reconcile_2027_sheet_row',
    sourceGroup: 'PL_ACCOUNT',
    rowIndex: 12,
    webVoucherCode: 'PC0014',
    webSyncStatus: 'Đã chi',
    formulaSampleRows: [cleanPl],
    dryRun: false
  });
  assert.equal(rPlOk.status, 200);
  assert.equal(rPlOk.body.pushed, true);
  const writtenRanges = plat.sheetsBatchUpdates[0].payload.data.map((d) => d.range);
  assert.deepEqual(writtenRanges.sort(), ["'TK PL'!AC12", "'TK PL'!AD12"]);
});

test('v6.11.51 [TC04] 08.2 ops-reconcile.js: normalize_reconcile_2027_headers (Founder-only, dryRun default true, AC2:AD50 empty check, preserves L/W/M/X/AA/AE, audit log & idempotent)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const buildCleanCompanyRows = (u1 = 'MÃ PHIẾU THU') => {
    const r1 = new Array(31).fill('');
    r1[11] = 'MÃ XÁC NHẬN';
    r1[12] = 'GỢI Ý';
    r1[20] = u1;
    r1[21] = 'TRẠNG THÁI PHIẾU (WEB)';
    r1[26] = 'CỘT AA';
    r1[30] = 'ĐÃ PHÂN BỔ (VND)';
    const r2 = new Array(31).fill('');
    r2[11] = 'TIMESBK01';
    r2[12] = '=IF(I2="","",I2)';
    return [r1, r2];
  };
  const buildCleanPlRows = ({ ac1 = '', ad1 = '', ac2 = '' } = {}) => {
    const r1 = new Array(31).fill('');
    r1[22] = 'MÃ XÁC NHẬN';
    r1[23] = 'GỢI Ý';
    r1[26] = 'CỘT AA';
    r1[28] = ac1;
    r1[29] = ad1;
    r1[30] = 'ĐÃ PHÂN BỔ (VND)';
    const r2 = new Array(31).fill('');
    r2[22] = 'TIMESBK02';
    r2[28] = ac2;
    return [r1, r2];
  };

  let mockCompanyRows = buildCleanCompanyRows('MÃ PHIẾU THU');
  let mockPlRows = buildCleanPlRows();

  const plat = makeMockPlatform(edgeAuth, {
    sheetsBatchGetHandler: async () => new Response(
      JSON.stringify({
        valueRanges: [
          { range: "'TK công ty'!A1:AE50", values: mockCompanyRows },
          { range: "'TK PL'!A1:AE50", values: mockPlRows }
        ]
      }),
      { status: 200 }
    )
  });
  const env = makeEnv();
  seedTaxCheckboxUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u-f', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const ktthJwt = await mintJwt(edgeAuth, { uid: 'u-k', email: 'ktth@timestravel.vn', role: 'accountant' });
  const taxJwt = await mintJwt(edgeAuth, { uid: 'u-t', email: 'tax.checkbox@timestravel.vn' });

  // 1) Non-Founder (KTTH, Tax Accountant, Pilot Persona) -> 403!
  for (const [label, jwt, hdrs] of [
    ['KTTH', ktthJwt, {}],
    ['Tax', taxJwt, {}],
    ['Persona', founderJwt, { 'X-TT-Pilot-Persona': 'accountant' }]
  ]) {
    const r = await recMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, { action: 'normalize_reconcile_2027_headers' }, hdrs),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(r.status, 403, `${label} MUST be blocked 403 on normalize_reconcile_2027_headers`);
  }

  // 2) Default dryRun is TRUE (0 Sheets writes), plans strictly U1, AC1, AD1
  const rDry = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', founderJwt, { action: 'normalize_reconcile_2027_headers' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDry.status, 200);
  const jDry = await rDry.json();
  assert.equal(jDry.dryRun, true);
  assert.equal(jDry.pushed, false);
  assert.equal(plat.sheetsBatchUpdates.length, 0);
  assert.deepEqual(
    jDry.batchUpdatePayload.data.map((d) => [d.range, d.values[0][0]]),
    [
      ["'TK công ty'!U1", 'MÃ PHIẾU (WEB)'],
      ["'TK PL'!AC1", 'MÃ PHIẾU (WEB)'],
      ["'TK PL'!AD1", 'TRẠNG THÁI PHIẾU (WEB)']
    ]
  );

  // 3) Non-empty cell in TK PL AC2:AD50 -> 409 RECONCILE_PL_TARGET_RANGE_NOT_EMPTY (0 writes!)
  mockPlRows = buildCleanPlRows({ ac2: 'EXISTING_DATA' });
  const rNonEmpty = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', founderJwt, { action: 'normalize_reconcile_2027_headers', dryRun: false }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rNonEmpty.status, 409);
  assert.equal((await rNonEmpty.json()).error, 'RECONCILE_PL_TARGET_RANGE_NOT_EMPTY');
  assert.equal(plat.sheetsBatchUpdates.length, 0);

  // 4) Formula cell in TK công ty U2 -> 409 SHEET_FORMULA_CELL_PROTECTED (0 writes!)
  mockPlRows = buildCleanPlRows();
  mockCompanyRows = buildCleanCompanyRows('MÃ PHIẾU THU');
  mockCompanyRows[1][20] = '=SUM(A2:B2)';
  const rFormula = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', founderJwt, { action: 'normalize_reconcile_2027_headers', dryRun: false }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rFormula.status, 409);
  assert.equal((await rFormula.json()).error, 'SHEET_FORMULA_CELL_PROTECTED');
  assert.equal(plat.sheetsBatchUpdates.length, 0);

  // 5) Clean apply (dryRun: false) writes ONLY U1, AC1, AD1 & records audit log
  mockCompanyRows = buildCleanCompanyRows('MÃ PHIẾU THU');
  mockPlRows = buildCleanPlRows();
  const rApply = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', founderJwt, { action: 'normalize_reconcile_2027_headers', dryRun: false }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rApply.status, 200);
  const jApply = await rApply.json();
  assert.equal(jApply.pushed, true);
  assert.equal(jApply.auditLogged, true);
  assert.equal(plat.sheetsBatchUpdates.length, 1);
  const writtenRanges = plat.sheetsBatchUpdates[0].payload.data.map((d) => d.range);
  assert.deepEqual(writtenRanges, ["'TK công ty'!U1", "'TK PL'!AC1", "'TK PL'!AD1"]);
  assert.ok(plat.countPrefix('ops_audit_logs/') >= 1, 'MUST record audit log in ops_audit_logs');

  // 6) Idempotent second run when headers are already normalized -> pushed: false, 0 new Sheets writes
  mockCompanyRows = buildCleanCompanyRows('MÃ PHIẾU (WEB)');
  mockPlRows = buildCleanPlRows({ ac1: 'MÃ PHIẾU (WEB)', ad1: 'TRẠNG THÁI PHIẾU (WEB)' });
  const rIdem = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', founderJwt, { action: 'normalize_reconcile_2027_headers', dryRun: false }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rIdem.status, 200);
  const jIdem = await rIdem.json();
  assert.equal(jIdem.pushed, false);
  assert.equal(jIdem.alreadyNormalized, true);
  assert.equal(plat.sheetsBatchUpdates.length, 1);
});

test('v6.11.51 [TC05] 08.3 ctvRequestsCore.js + ops-orders.js: 2 vé cáp treo Sa Pa 1.328.000đ -> serviceType=ticket, roomsCount=0, qty=2, preserves ctvId/ownerStaffId/createdBy & links TIMESBK back to same GIA doc', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ctvCore = await importEsm('functions', '_lib', 'ctvRequestsCore.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 1) Pure unit check on buildDefaultItemsFromCtvRequest
  const sapaReq = {
    requestId: 'GIA_SAPA_01',
    shortCode: 'GIA0042',
    serviceType: 'ticket',
    ticketName: 'Vé Cáp Treo Fansipan Sa Pa',
    supplierName: 'Sun World Fansipan Legend',
    ticketQty: 2,
    serviceDate: '2027-02-14',
    baseCtvTotal: 1328000,
    ctvId: 'CTV-088',
    ctvUid: 'uid-ctv-088',
    ctvName: 'CTV Lan Hương',
    ctvEmail: 'ctv.lanhuong@example.com',
    ownerStaffId: 'NV014',
    createdBy: 'ctv.lanhuong@example.com',
    guestRepName: 'Phạm Quốc Bảo',
    guestPhone: '0912345678',
    dataEnv: 'live',
    status: 'Mới nhận'
  };
  const defaultItems = ctvCore.buildDefaultItemsFromCtvRequest(sapaReq, {});
  assert.equal(defaultItems.length, 1);
  assert.equal(defaultItems[0].serviceType, 'ticket');
  assert.equal(defaultItems[0].roomsCount, 0, 'Ticket item MUST have roomsCount=0 (NEVER 1 phòng!)');
  assert.equal(defaultItems[0].ticketQty, 2);
  assert.equal(defaultItems[0].quantity, 2);
  assert.equal(defaultItems[0].qty, 2);
  assert.deepEqual(defaultItems[0].roomLines, []);
  assert.equal(defaultItems[0].roomSummary, '2 vé');
  assert.equal(defaultItems[0].sellingAmount, 1328000);

  // 2) Full E2E convert_ctv_request via ops-orders.js
  const plat = makeMockPlatform(edgeAuth);
  const env = makeEnv();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  plat.setDoc('portal_admins/sales14@timestravel.vn', {
    active: true,
    email: 'sales14@timestravel.vn',
    name: 'Lê Trinh',
    staffId: 'NV014',
    role: 'sales',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN'
  });
  plat.setDoc('portal_orders/GIA_SAPA_01', sapaReq);

  const salesJwt = await mintJwt(edgeAuth, { uid: 'u-s14', email: 'sales14@timestravel.vn', role: 'sales' });
  const rConv = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', salesJwt, {
      action: 'convert_ctv_request',
      requestId: 'GIA_SAPA_01',
      orderDraft: {
        totalReceivable: 1328000,
        guestRepName: 'Phạm Quốc Bảo'
      }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.ok([200, 201].includes(rConv.status), `convert_ctv_request for ticket with roomsCount=0 MUST succeed 200/201, got ${rConv.status}`);
  const jConv = await rConv.json();
  assert.equal(jConv.ok, true);
  assert.ok(/^TIMES/.test(jConv.orderCode), `Expected internal orderCode, got ${jConv.orderCode}`);
  assert.equal(jConv.linkedOrderCode, jConv.orderCode);

  const savedOrder = plat.getDoc(`ops_orders/${jConv.orderCode}`);
  assert.ok(savedOrder);
  assert.equal(savedOrder.serviceType, 'ticket');
  assert.equal(savedOrder.totalRooms, 0, 'Order totalRooms MUST be 0 for ticket booking');
  assert.equal(savedOrder.ticketQty, 2);
  assert.equal(savedOrder.roomSummary, '2 vé');
  assert.equal(savedOrder.totalReceivable, 1328000);
  assert.equal(savedOrder.ctvId, 'CTV-088');
  assert.equal(savedOrder.ownerStaffId, 'NV014');
  assert.equal(savedOrder.createdBy, 'ctv.lanhuong@example.com');

  const savedItem = plat.getDoc(`ops_order_items/${jConv.orderCode}_i1`);
  assert.ok(savedItem);
  assert.equal(savedItem.serviceType, 'ticket');
  assert.equal(savedItem.roomsCount, 0);
  assert.equal(savedItem.ticketQty, 2);
  assert.equal(savedItem.quantity, 2);
  assert.deepEqual(savedItem.roomLines, []);

  // Same GIA request doc is updated with linkedOrderCode (0 duplicate rows in portal_orders!)
  const updatedReq = plat.getDoc('portal_orders/GIA_SAPA_01');
  assert.equal(updatedReq.linkedOrderCode, jConv.orderCode);
  assert.equal(updatedReq.linkedOpsOrderCode, jConv.orderCode);
  assert.equal(plat.countPrefix('portal_orders/'), 1, 'MUST update the SAME portal_orders record, never duplicate');
});

test('v6.11.51 [TC06] Hygiene Gate: 0 Emoji Unicode & 0 hardcoded staff IDs in owned files', () => {
  const recSrc = fs.readFileSync(path.join(ROOT, 'functions', 'api', 'ops-reconcile.js'), 'utf8');
  const testSrc = fs.readFileSync(path.join(ROOT, 'tests', 'v61151_t33_b1_orders_rec.test.cjs'), 'utf8');
  const ordersSrc = fs.readFileSync(path.join(ROOT, 'functions', 'api', 'ops-orders.js'), 'utf8');

  assert.equal(EMOJI_RE.test(recSrc), false, 'Zero Emoji in functions/api/ops-reconcile.js');
  assert.equal(EMOJI_RE.test(testSrc), false, 'Zero Emoji in tests/v61151_t33_b1_orders_rec.test.cjs');

  // Verify isActorTaxAccountantRole has 0 hardcoded 'NV006'
  const fnMatch = ordersSrc.match(/function isActorTaxAccountantRole\([\s\S]*?\n\}/);
  assert.ok(fnMatch, 'isActorTaxAccountantRole must exist');
  assert.equal(/NV006|NV007/.test(fnMatch[0]), false, 'isActorTaxAccountantRole MUST NOT hardcode NV006/NV007');
});
