'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6119-t28-m06') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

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

/**
 * In-memory Firestore mock with optimistic transaction version checking so concurrent
 * transactions writing to the same document (like two Sales picking 1 supplier voucher)
 * behave atomically with Firestore ABORTED retries and 409 conflict enforcement.
 */
function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const versions = new Map();
  const activeTxReadVersions = new Map();
  let txSeq = 1;
  let globalVer = 1;

  const setDoc = (pathStr, data) => {
    docs.set(pathStr, structuredClone(data));
    versions.set(pathStr, ++globalVer);
  };
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-27T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6119-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      const txId = `tx_${txSeq++}`;
      activeTxReadVersions.set(txId, new Map());
      return new Response(JSON.stringify({ transaction: txId }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      const body = JSON.parse(init.body || '{}');
      if (body.transaction) activeTxReadVersions.delete(body.transaction);
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const txMap = body.transaction ? activeTxReadVersions.get(body.transaction) : null;
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (txMap && !txMap.has(rel)) {
          txMap.set(rel, versions.get(rel) || 0);
        }
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const txMap = body.transaction ? activeTxReadVersions.get(body.transaction) : null;
      if (txMap) {
        // Optimistic concurrency check: if any doc read by this tx changed since read, abort (HTTP 409)
        for (const [rel, readVer] of txMap.entries()) {
          if ((versions.get(rel) || 0) !== readVer) {
            activeTxReadVersions.delete(body.transaction);
            return new Response(JSON.stringify({ error: { code: 409, status: 'ABORTED', message: 'Concurrent modification' } }), { status: 409 });
          }
        }
        activeTxReadVersions.delete(body.transaction);
      }
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            setDoc(rel, cur);
          } else {
            setDoc(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
          versions.set(rel, ++globalVer);
        }
      }
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-27T10:00:00Z' })) }), { status: 200 });
    }

    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const [rawRel] = url.slice(idx + marker.length).split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET' && !rel.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${rel}/`) && !k.slice(rel.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${url}` }), { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ...extra
  };
}

function makeReq(url, jwt, bodyObj) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(bodyObj)
  });
}

const ORDERS_URL = 'https://ctv.timestravel.vn/api/ops-orders';
const SUPPLIERS_URL = 'https://ctv.timestravel.vn/api/ops-suppliers';
const EMAIL_URL = 'https://ctv.timestravel.vn/api/ops-email';

async function setupFullContext() {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const suppliersMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/founder@timestravel.vn', { active: true, staffRole: 'super_admin', isSuperAdmin: true, name: 'Founder', branch: 'HQ' });
  plat.setDoc('portal_admins/product@timestravel.vn', { active: true, staffRole: 'product', isProduct: true, name: 'Phong San Pham', branch: 'HQ' });
  plat.setDoc('portal_admins/ketoan@timestravel.vn', { active: true, staffRole: 'accountant', isAccountant: true, canApproveCancel: true, name: 'Ke Toan', branch: 'HQ' });
  plat.setDoc('portal_admins/operator@timestravel.vn', { active: true, staffRole: 'operator', isOperator: true, name: 'Dieu Hanh', branch: 'HQ' });
  plat.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales Mot', branch: 'VPĐN', staffId: 'NV010' });
  plat.setDoc('portal_admins/sales2@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales Hai', branch: 'VPĐN', staffId: 'NV011' });

  plat.setDoc('ops_suppliers/KS0001', {
    supplierCode: 'KS0001',
    name: 'Sheraton Grand Đà Nẵng',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    bookingEmail: 'booking@sheraton-dn.example.com',
    emailVerified: true,
    emailVerifiedStatus: 'Đã xác minh',
    active: true,
    isAliasRedirect: false,
    catalogProducts: []
  });
  plat.setDoc('ops_suppliers/XE0001', {
    supplierCode: 'XE0001',
    name: 'Nhà xe Hải Vân',
    serviceType: 'car',
    region: 'Đà Nẵng',
    active: true,
    isAliasRedirect: false,
    catalogProducts: []
  });

  const tokens = {
    founder: await mintJwt(edgeAuth, { uid: 'u_founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true }),
    product: await mintJwt(edgeAuth, { uid: 'u_prod', email: 'product@timestravel.vn', role: 'product' }),
    accountant: await mintJwt(edgeAuth, { uid: 'u_kt', email: 'ketoan@timestravel.vn', role: 'accountant' }),
    operator: await mintJwt(edgeAuth, { uid: 'u_op', email: 'operator@timestravel.vn', role: 'operator' }),
    sales1: await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' }),
    sales2: await mintJwt(edgeAuth, { uid: 'u_s2', email: 'sales2@timestravel.vn', role: 'sales' })
  };

  const call = async (mod, url, jwt, payload) => {
    const res = await mod.onRequestPost({
      request: makeReq(url, jwt, payload),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  return { edgeAuth, schema, ordersMod, suppliersMod, emailMod, plat, env, tokens, call };
}

test('v6.11.9 [T28-M06 (a)] 16 service types V10 + strict real catalog supplier requirement for main/group services & sub-product isolation', async () => {
  const { schema, ordersMod, plat, tokens, call } = await setupFullContext();

  // Verify exact 16 V10 service types
  assert.equal(schema.OPS_SERVICE_TYPES.length, 16);
  for (const st of [
    'hotel', 'voucher', 'car', 'ticket', 'restaurant', 'flight', 'ticket_series', 'landtour',
    'tour_guide', 'water', 'mc', 'team_building', 'gala_dinner', 'group_commission', 'surcharge', 'other'
  ]) {
    assert.ok(schema.OPS_SERVICE_TYPES.includes(st), `Missing serviceType: ${st}`);
  }

  // 1. Missing supplierCode on main/group service -> 400 SUPPLIER_CATALOG_REQUIRED
  const missingQuick = await call(ordersMod, ORDERS_URL, tokens.sales1, {
    action: 'create_quick',
    guestRepName: 'Anh Nam',
    items: [{ serviceType: 'hotel', supplierName: 'Khách sạn tự gõ', checkIn: '2027-04-01', checkOut: '2027-04-03', roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 2000000 }] }]
  });
  assert.equal(missingQuick.status, 400);
  assert.equal(missingQuick.body.error, 'SUPPLIER_CATALOG_REQUIRED');
  assert.ok(missingQuick.body.message.includes('Dịch vụ chính/đoàn bắt buộc chọn Nhà cung cấp có thật trong danh mục'));

  const missingGroupSvc = await call(ordersMod, ORDERS_URL, tokens.sales1, {
    action: 'create_detailed',
    order: { guestRepName: 'Đoàn Công Ty A' },
    items: [{ serviceType: 'team_building', supplierName: 'Team tự nhập', checkIn: '2027-04-01', sellingAmount: 5000000, netAmount: 3000000 }]
  });
  assert.equal(missingGroupSvc.status, 400);
  assert.equal(missingGroupSvc.body.error, 'SUPPLIER_CATALOG_REQUIRED');

  // 2. Non-existent supplierCode -> 400 SUPPLIER_NOT_FOUND_IN_CATALOG
  const bogusSup = await call(ordersMod, ORDERS_URL, tokens.sales1, {
    action: 'create_detailed',
    order: { guestRepName: 'Anh Nam' },
    items: [{ serviceType: 'car', supplierCode: 'XE9999', checkIn: '2027-04-01', sellingAmount: 1500000, netAmount: 1000000 }]
  });
  assert.equal(bogusSup.status, 400);
  assert.equal(bogusSup.body.error, 'SUPPLIER_NOT_FOUND_IN_CATALOG');

  // 3. Valid catalog supplier with freeform productDescription (supplier has no catalogProducts) -> succeeds and NEVER mutates ops_suppliers
  const okOrder = await call(ordersMod, ORDERS_URL, tokens.sales1, {
    action: 'create_detailed',
    order: { guestRepName: 'Anh Nam' },
    items: [
      {
        serviceType: 'car',
        supplierCode: 'XE0001',
        productDescription: 'Xe 29 chỗ đón sân bay Đà Nẵng - Hội An',
        routeLabel: 'DAD - Hội An',
        checkIn: '2027-04-01',
        sellingAmount: 2000000,
        netAmount: 1400000
      },
      // Supplement service ('surcharge', 'other') does NOT require supplierCode
      {
        serviceType: 'surcharge',
        title: 'Phụ thu đón đêm',
        sellingAmount: 300000,
        netAmount: 200000
      }
    ]
  });
  assert.equal(okOrder.status, 201);
  assert.equal(okOrder.body.items[0].productDescription, 'Xe 29 chỗ đón sân bay Đà Nẵng - Hội An');
  assert.deepEqual(plat.getDoc('ops_suppliers/XE0001').catalogProducts, [], 'Order-only productDescription must NEVER write into ops_suppliers');

  // 4. upsert_item also enforces catalog supplier
  const badUpsert = await call(ordersMod, ORDERS_URL, tokens.sales1, {
    action: 'upsert_item',
    orderCode: okOrder.body.orderCode,
    item: { serviceType: 'mc', title: 'MC không có NCC', sellingAmount: 2000000, netAmount: 1500000 }
  });
  assert.equal(badUpsert.status, 400);
  assert.equal(badUpsert.body.error, 'SUPPLIER_CATALOG_REQUIRED');

  // 5. allowLegacyTempSupplier backward-compat opt-in succeeds
  const legacyAllowed = await call(ordersMod, ORDERS_URL, tokens.sales1, {
    action: 'create_quick',
    guestRepName: 'Khách cũ',
    allowLegacyTempSupplier: true,
    items: [{ serviceType: 'hotel', tempSupplierName: 'Homestay cũ', checkIn: '2027-04-01', checkOut: '2027-04-02', roomLines: [{ roomName: 'Std', qty: 1, nights: 1, unitNet: 500000 }] }]
  });
  assert.equal(legacyAllowed.status, 201);
});

test('v6.11.9 [T28-M06 (b)] Supplier & Sub-product RBAC: Sales/Accountant/Operator blocked 403; Founder & Product allowed; Sales can list_supplier_products', async () => {
  const { suppliersMod, tokens, call } = await setupFullContext();

  // Sales blocked 403 on create / create_supplier / update / delete / upsert_supplier_product / delete_supplier_product
  for (const [action, payload] of [
    ['create', { action: 'create', name: 'NCC Sales Tạo', serviceType: 'hotel' }],
    ['create_supplier', { action: 'create_supplier', name: 'NCC Sales Tạo 2', serviceType: 'hotel' }],
    ['update', { action: 'update', supplierCode: 'KS0001', patch: { notes: 'hack' } }],
    ['delete', { action: 'delete', supplierCode: 'KS0001' }],
    ['upsert_supplier_product', { action: 'upsert_supplier_product', supplierCode: 'KS0001', product: { name: 'Phòng Deluxe' } }],
    ['delete_supplier_product', { action: 'delete_supplier_product', supplierCode: 'KS0001', productId: 'sp_1' }]
  ]) {
    const res = await call(suppliersMod, SUPPLIERS_URL, tokens.sales1, payload);
    assert.equal(res.status, 403, `Sales MUST be blocked 403 on ${action}`);
  }

  // Accountant & Operator also blocked 403 SUPPLIER_CATALOG_FORBIDDEN on upsert_supplier_product & delete_supplier_product
  for (const [label, tok] of [['Accountant', tokens.accountant], ['Operator', tokens.operator]]) {
    const resUp = await call(suppliersMod, SUPPLIERS_URL, tok, {
      action: 'upsert_supplier_product',
      supplierCode: 'KS0001',
      product: { name: 'Gói Spa' }
    });
    assert.equal(resUp.status, 403, `${label} MUST get 403 on upsert_supplier_product`);
    assert.equal(resUp.body.error, 'SUPPLIER_CATALOG_FORBIDDEN');

    const resDel = await call(suppliersMod, SUPPLIERS_URL, tok, {
      action: 'delete_supplier_product',
      supplierCode: 'KS0001',
      productId: 'sp_x'
    });
    assert.equal(resDel.status, 403, `${label} MUST get 403 on delete_supplier_product`);
    assert.equal(resDel.body.error, 'SUPPLIER_CATALOG_FORBIDDEN');
  }

  // Product creates & updates sub-product -> 201 / 200
  const prodCreate = await call(suppliersMod, SUPPLIERS_URL, tokens.product, {
    action: 'upsert_supplier_product',
    supplierCode: 'KS0001',
    product: { name: 'Deluxe Ocean View', unit: 'phòng/đêm', defaultNetVnd: 3200000, defaultSellVnd: 3800000 }
  });
  assert.equal(prodCreate.status, 201);
  assert.equal(prodCreate.body.ok, true);
  const pid = prodCreate.body.product.productId;
  assert.ok(pid);

  // Founder adds a second sub-product -> 201
  const founderCreate = await call(suppliersMod, SUPPLIERS_URL, tokens.founder, {
    action: 'upsert_supplier_product',
    supplierCode: 'KS0001',
    product: { name: 'Villa 2PN Hướng Biển', unit: 'villa/đêm', defaultNetVnd: 9500000 }
  });
  assert.equal(founderCreate.status, 201);
  assert.equal(founderCreate.body.totalCount, 2);

  // Sales CAN read list_supplier_products (canManageCatalog = false)
  const salesList = await call(suppliersMod, SUPPLIERS_URL, tokens.sales1, {
    action: 'list_supplier_products',
    supplierCode: 'KS0001'
  });
  assert.equal(salesList.status, 200);
  assert.equal(salesList.body.canManageCatalog, false);
  assert.equal(salesList.body.products.length, 2);

  // Product soft-deletes sub-product -> 200, hidden from active list
  const prodDel = await call(suppliersMod, SUPPLIERS_URL, tokens.product, {
    action: 'delete_supplier_product',
    supplierCode: 'KS0001',
    productId: pid
  });
  assert.equal(prodDel.status, 200);
  assert.equal(prodDel.body.products.length, 1);

  // Founder can soft-delete supplier
  const supDel = await call(suppliersMod, SUPPLIERS_URL, tokens.founder, {
    action: 'delete',
    supplierCode: 'XE0001',
    reason: 'Ngưng hợp tác'
  });
  assert.equal(supDel.status, 200);
  assert.equal(supDel.body.deleted, true);
});

test('v6.11.9 [T28-M06 (c)] group_commission (Hoa hồng cho đoàn): adds to totalNet & totalPayable, reduces orderProfit once, NEVER adds to totalReceivable', async () => {
  const { ordersMod, tokens, call } = await setupFullContext();

  const res = await call(ordersMod, ORDERS_URL, tokens.sales1, {
    action: 'create_detailed',
    order: { guestRepName: 'Đoàn Công Ty ABC' },
    items: [
      {
        serviceType: 'hotel',
        supplierCode: 'KS0001',
        checkIn: '2027-05-01',
        checkOut: '2027-05-03',
        sellingAmount: 10000000,
        roomLines: [{ roomName: 'Deluxe', qty: 2, nights: 2, unitNet: 1750000 }] // NET = 7,000,000
      },
      {
        serviceType: 'group_commission',
        title: 'Hoa hồng trưởng đoàn',
        sellingAmount: 999999, // MUST be forced to 0 server-side!
        netAmount: 500000
      }
    ]
  });

  assert.equal(res.status, 201);
  const { order, items } = res.body;
  const gcItem = items.find((it) => it.serviceType === 'group_commission');
  assert.ok(gcItem);
  assert.equal(gcItem.sellingAmount, 0, 'group_commission sellingAmount MUST be forced to 0');
  assert.equal(order.totalReceivable, 10000000, 'group_commission MUST NOT inflate totalReceivable');
  assert.equal(order.totalNet, 7500000, 'group_commission MUST be included in totalNet');
  assert.equal(order.totalPayable, 7500000, 'group_commission MUST be included in totalPayable');
  assert.equal(order.groupCommissionCostVnd, 500000, 'groupCommissionCostVnd MUST be saved on order summary');
  assert.equal(order.orderProfit, 2500000, 'orderProfit MUST be reduced by group_commission exactly once');

  // Adding another group_commission via upsert_item keeps totalReceivable unchanged and updates totalPayable/profit
  const upRes = await call(ordersMod, ORDERS_URL, tokens.sales1, {
    action: 'upsert_item',
    orderCode: order.orderCode,
    item: {
      serviceType: 'group_commission',
      title: 'Hoa hồng điều phối đoàn',
      sellingAmount: 250000,
      netAmount: 200000
    }
  });
  assert.equal(upRes.status, 200);
  assert.equal(upRes.body.order.totalReceivable, 10000000);
  assert.equal(upRes.body.order.totalPayable, 7700000);
  assert.equal(upRes.body.order.groupCommissionCostVnd, 700000);
  assert.equal(upRes.body.order.orderProfit, 2300000);
});

test('v6.11.9 [T28-M06 (d)] Atomic Supplier Voucher attachment: 2 Sales picking same voucher -> 1 wins, 1 gets 409 SUPPLIER_VOUCHER_CONFLICT + rollback', async () => {
  const { ordersMod, plat, tokens, call } = await setupFullContext();

  // Seed 2 supplier vouchers (including leading-zero code "00123")
  plat.setDoc('ops_supplier_commits/SVCH__KS0001__00123', {
    voucherKey: 'SVCH__KS0001__00123',
    recordKind: 'SUPPLIER_VOUCHER_ITEM',
    dataEnv: 'pilot',
    supplierId: 'KS0001',
    supplierCode: 'KS0001',
    supplierName: 'Sheraton Grand Đà Nẵng',
    voucherCode: '00123',
    status: 'AVAILABLE',
    purchasePriceVnd: 2200000,
    netCostVnd: 2200000
  });
  plat.setDoc('ops_supplier_commits/SVCH__KS0001__A12', {
    voucherKey: 'SVCH__KS0001__A12',
    recordKind: 'SUPPLIER_VOUCHER_ITEM',
    dataEnv: 'pilot',
    supplierId: 'KS0001',
    supplierCode: 'KS0001',
    supplierName: 'Sheraton Grand Đà Nẵng',
    voucherCode: 'A12',
    status: 'AVAILABLE',
    purchasePriceVnd: 2200000,
    netCostVnd: 2200000
  });

  // Concurrent race between Sales 1 and Sales 2 for voucher "00123"
  const [r1, r2] = await Promise.all([
    call(ordersMod, ORDERS_URL, tokens.sales1, {
      action: 'create_detailed',
      order: { guestRepName: 'Khách Sales 1' },
      items: [{
        serviceType: 'hotel',
        supplierCode: 'KS0001',
        checkIn: '2027-06-01',
        checkOut: '2027-06-03',
        sellingAmount: 6000000,
        roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 2200000 }],
        supplierVouchers: ['00123', 'A12']
      }]
    }),
    call(ordersMod, ORDERS_URL, tokens.sales2, {
      action: 'create_detailed',
      order: { guestRepName: 'Khách Sales 2' },
      items: [{
        serviceType: 'hotel',
        supplierCode: 'KS0001',
        checkIn: '2027-06-01',
        checkOut: '2027-06-03',
        sellingAmount: 6000000,
        roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 2200000 }],
        supplierVouchers: ['00123']
      }]
    })
  ]);

  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409], 'Exactly 1 Sales must win (201) and 1 must get 409 conflict');
  const winner = r1.status === 201 ? r1 : r2;
  const loser = r1.status === 409 ? r1 : r2;

  assert.equal(loser.body.error, 'SUPPLIER_VOUCHER_CONFLICT');
  assert.equal(winner.body.order.totalReceivable, 6000000, 'Supplier voucher MUST NOT inflate totalReceivable');
  assert.equal(winner.body.items[0].createsBankStatement, false);
  assert.equal(winner.body.items[0].addsToReceivable, false);
  assert.ok(winner.body.items[0].voucherEmailLine.includes('Áp dụng voucher số: 00123'));

  // Confirm only 1 order was persisted (loser rolled back cleanly)
  const orderDocs = [...plat.docs.keys()].filter((k) => k.startsWith('ops_orders/TIMESBK'));
  assert.equal(orderDocs.length, 1);

  const vDoc = plat.getDoc('ops_supplier_commits/SVCH__KS0001__00123');
  assert.equal(vDoc.status, 'HELD_24H');
  assert.equal(vDoc.heldByOrderCode, winner.body.orderCode);
});

test('v6.11.9 [T28-M06 (e) & (f)] Email NCC vs Email Khách isolation, ISSUED lock on send, cancel -> CANCELLED_PENDING_REFUND_REVIEW, and RBAC refund review', async () => {
  const { ordersMod, suppliersMod, emailMod, plat, tokens, call } = await setupFullContext();

  // Seed 2 vouchers
  for (const code of ['00123', 'A12']) {
    plat.setDoc(`ops_supplier_commits/SVCH__KS0001__${code}`, {
      voucherKey: `SVCH__KS0001__${code}`,
      recordKind: 'SUPPLIER_VOUCHER_ITEM',
      dataEnv: 'pilot',
      supplierId: 'KS0001',
      supplierCode: 'KS0001',
      supplierName: 'Sheraton Grand Đà Nẵng',
      voucherCode: code,
      status: 'AVAILABLE',
      purchasePriceVnd: 2000000
    });
  }

  // 1. Create order attaching both vouchers
  const created = await call(ordersMod, ORDERS_URL, tokens.sales1, {
    action: 'create_detailed',
    order: { guestRepName: 'Chị Hương', customerEmail: 'huong.khach@example.com' },
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      checkIn: '2027-07-10',
      checkOut: '2027-07-12',
      adults: 2,
      sellingAmount: 7000000,
      roomLines: [{ roomName: 'Deluxe Ocean', qty: 1, nights: 2, unitNet: 2000000 }],
      supplierVouchers: ['00123', 'A12']
    }]
  });
  assert.equal(created.status, 201);
  const orderCode = created.body.orderCode;
  const itemId = created.body.items[0].itemId;

  // 2. Preview supplier booking email -> contains "Áp dụng voucher số: 00123, A12" EXACTLY ONCE
  const prevSup = await call(emailMod, EMAIL_URL, tokens.sales1, {
    action: 'preview_booking_email',
    orderCode,
    itemId
  });
  assert.equal(prevSup.status, 200);
  const supMatches = prevSup.body.bodyText.match(/Áp dụng voucher số: 00123, A12/g) || [];
  assert.equal(supMatches.length, 1, 'Supplier email preview MUST contain voucher line exactly once');

  // 3. Send supplier email:
  // (a) verify ensureSupplierVoucherLineInBody auto-injects when omitted & never duplicates when kept
  const bodyWithoutVoucher = prevSup.body.bodyText
    .split('\n')
    .filter((ln) => !ln.includes('Áp dụng voucher số'))
    .join('\n');
  const injectedOnce = emailMod.ensureSupplierVoucherLineInBody(bodyWithoutVoucher, created.body.items[0]);
  assert.equal((injectedOnce.match(/Áp dụng voucher số: 00123, A12/g) || []).length, 1);
  const stillOnce = emailMod.ensureSupplierVoucherLineInBody(injectedOnce, created.body.items[0]);
  assert.equal((stillOnce.match(/Áp dụng voucher số: 00123, A12/g) || []).length, 1);

  // (b) send_item_email keeping edited text with existing voucher line -> STILL appears once; and locks vouchers to ISSUED!
  const sentSup = await call(emailMod, EMAIL_URL, tokens.sales1, {
    action: 'send_item_email',
    orderCode,
    itemId,
    to: 'booking@sheraton-dn.example.com',
    bodyText: prevSup.body.bodyText
  });
  assert.equal(sentSup.status, 200);
  assert.equal((sentSup.body.bodyText.match(/Áp dụng voucher số: 00123, A12/g) || []).length, 1, 'Voucher line must NOT duplicate on send');
  assert.deepEqual(sentSup.body.issuedVoucherKeys.sort(), ['SVCH__KS0001__00123', 'SVCH__KS0001__A12']);
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__00123').status, 'ISSUED');
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__00123').autoReleaseLocked, true);

  // 4. Preview & Send customer email -> ZERO occurrences of "Áp dụng voucher số:" or supplier voucher codes
  const prevCus = await call(emailMod, EMAIL_URL, tokens.sales1, {
    action: 'preview_customer_email',
    orderCode,
    includeQr: false
  });
  assert.equal(prevCus.status, 200);
  assert.equal(prevCus.body.bodyText.includes('Áp dụng voucher số'), false);
  assert.equal(prevCus.body.bodyText.includes('00123'), false);
  assert.equal(prevCus.body.bodyText.includes('A12'), false);

  // Even if client accidentally injects a stray voucher line in send_customer_email, server strips it
  const sentCus = await call(emailMod, EMAIL_URL, tokens.sales1, {
    action: 'send_customer_email',
    orderCode,
    to: 'huong.khach@example.com',
    includeQr: false,
    bodyText: `${prevCus.body.bodyText}\n- Áp dụng voucher số: 00123, A12`
  });
  assert.equal(sentCus.status, 200);
  const cusOutbox = [...plat.docs.entries()].find(([k, v]) => k.startsWith('ops_outbound_outbox/') && v.kind === 'customer_email');
  assert.ok(cusOutbox);
  assert.equal(cusOutbox[1].bodyText.includes('Áp dụng voucher số'), false, 'Customer email outbox MUST NEVER contain supplier voucher line');

  // 5. Accountant confirms cancellation -> vouchers transition atomically to CANCELLED_PENDING_REFUND_REVIEW (NOT AVAILABLE!)
  const cancelRes = await call(ordersMod, ORDERS_URL, tokens.accountant, {
    action: 'confirm_cancel',
    orderCode,
    reason: 'Khách đổi kế hoạch'
  });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.body.supplierVoucherCancelTransition.status, 'CANCELLED_PENDING_REFUND_REVIEW');
  assert.equal(cancelRes.body.supplierVoucherCancelTransition.statusLabel, 'Đơn đã hủy – Chờ kiểm tra hoàn kho');

  const v1Cancelled = plat.getDoc('ops_supplier_commits/SVCH__KS0001__00123');
  assert.equal(v1Cancelled.status, 'CANCELLED_PENDING_REFUND_REVIEW');
  assert.equal(v1Cancelled.cancelledFromOrderCode, orderCode);

  // 6. maskSupplierVoucherForActor & list_supplier_vouchers show proper statusLabel & RBAC canReviewRefund
  const salesMasked = suppliersMod.maskSupplierVoucherForActor(v1Cancelled, { staffRole: 'sales', email: 'sales1@timestravel.vn' });
  assert.equal(salesMasked.status, 'CANCELLED_PENDING_REFUND_REVIEW');
  assert.equal(salesMasked.statusLabel, 'Đơn đã hủy – Chờ kiểm tra hoàn kho');
  assert.equal(salesMasked.cancelledFromOrderCode, orderCode);
  assert.equal(salesMasked.canReviewRefund, false);

  const prodList = await call(suppliersMod, SUPPLIERS_URL, tokens.product, {
    action: 'list_supplier_vouchers',
    supplierCode: 'KS0001',
    status: 'CANCELLED_PENDING_REFUND_REVIEW'
  });
  assert.equal(prodList.status, 200);
  assert.equal(prodList.body.vouchers.length, 2);
  assert.equal(prodList.body.vouchers[0].statusLabel, 'Đơn đã hủy – Chờ kiểm tra hoàn kho');
  assert.equal(prodList.body.vouchers[0].canReviewRefund, true);

  // 7. Sales blocked 403 VOUCHER_REFUND_REVIEW_FORBIDDEN on review_cancelled_supplier_voucher
  const salesReview = await call(suppliersMod, SUPPLIERS_URL, tokens.sales1, {
    action: 'review_cancelled_supplier_voucher',
    voucherKey: 'SVCH__KS0001__00123',
    decision: 'restore_to_stock',
    note: 'Sales tự hoàn'
  });
  assert.equal(salesReview.status, 403);
  assert.equal(salesReview.body.error, 'VOUCHER_REFUND_REVIEW_FORBIDDEN');

  // 8. Product restores 00123 to AVAILABLE; Accountant marks A12 as forfeited USED
  const prodRestore = await call(suppliersMod, SUPPLIERS_URL, tokens.product, {
    action: 'review_cancelled_supplier_voucher',
    voucherKey: 'SVCH__KS0001__00123',
    decision: 'restore_to_stock',
    note: 'NCC xác nhận hoàn voucher'
  });
  assert.equal(prodRestore.status, 200);
  assert.equal(prodRestore.body.nextStatus, 'AVAILABLE');
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__00123').status, 'AVAILABLE');
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__00123').autoReleaseLocked, false);

  const accForfeit = await call(suppliersMod, SUPPLIERS_URL, tokens.accountant, {
    action: 'review_cancelled_supplier_voucher',
    voucherKey: 'SVCH__KS0001__A12',
    decision: 'forfeit_used',
    note: 'Hủy sát ngày không hoàn'
  });
  assert.equal(accForfeit.status, 200);
  assert.equal(accForfeit.body.nextStatus, 'USED');
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__A12').status, 'USED');
});

test('v6.11.9 [T28-M06 (g)] Partial cancel -> restore -> reattach to Order B -> full cancel Order A MUST NOT hijack Order B voucher', async () => {
  const { ordersMod, suppliersMod, plat, tokens, call } = await setupFullContext();

  for (const code of ['V001', 'V002']) {
    plat.setDoc(`ops_supplier_commits/SVCH__KS0001__${code}`, {
      voucherKey: `SVCH__KS0001__${code}`,
      recordKind: 'SUPPLIER_VOUCHER_ITEM',
      dataEnv: 'pilot',
      supplierId: 'KS0001',
      supplierCode: 'KS0001',
      supplierName: 'Sheraton Grand Đà Nẵng',
      voucherCode: code,
      status: 'AVAILABLE',
      purchasePriceVnd: 2000000
    });
  }

  // Order A has Item 1 (V001) + Item 2 (V002)
  const orderARes = await call(ordersMod, ORDERS_URL, tokens.sales1, {
    action: 'create_detailed',
    order: { guestRepName: 'Khách Đơn A' },
    items: [
      {
        serviceType: 'hotel',
        supplierCode: 'KS0001',
        checkIn: '2026-12-29',
        checkOut: '2026-12-30',
        sellingAmount: 5000000,
        roomLines: [{ roomName: 'Deluxe 1', qty: 1, nights: 1, unitNet: 4000000 }],
        supplierVouchers: ['V001']
      },
      {
        serviceType: 'hotel',
        supplierCode: 'KS0001',
        checkIn: '2026-12-29',
        checkOut: '2026-12-30',
        sellingAmount: 5000000,
        roomLines: [{ roomName: 'Deluxe 2', qty: 1, nights: 1, unitNet: 4000000 }],
        supplierVouchers: ['V002']
      }
    ]
  });
  assert.equal(orderARes.status, 201);
  const orderACode = orderARes.body.orderCode;
  const item1Id = orderARes.body.items[0].itemId;

  // 1. Partial cancel Item 1 -> ONLY V001 moves to CANCELLED_PENDING_REFUND_REVIEW; V002 stays HELD_24H on Order A
  const partialCancel = await call(ordersMod, ORDERS_URL, tokens.accountant, {
    action: 'confirm_cancel',
    orderCode: orderACode,
    itemIds: [item1Id],
    reason: 'Hủy bớt 1 phòng'
  });
  assert.equal(partialCancel.status, 200);
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__V001').status, 'CANCELLED_PENDING_REFUND_REVIEW');
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__V002').status, 'HELD_24H');

  // 2. Accountant restores V001 to AVAILABLE
  const restoreRes = await call(suppliersMod, SUPPLIERS_URL, tokens.accountant, {
    action: 'review_cancelled_supplier_voucher',
    voucherKey: 'SVCH__KS0001__V001',
    decision: 'restore_to_stock',
    note: 'NCC hoàn V001'
  });
  assert.equal(restoreRes.status, 200);
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__V001').status, 'AVAILABLE');

  // 3. Sales 2 attaches V001 to Order B
  const orderBRes = await call(ordersMod, ORDERS_URL, tokens.sales2, {
    action: 'create_quick',
    order: { guestRepName: 'Khách Đơn B', totalReceivable: 5000000 },
    item: {
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      checkIn: '2026-12-30',
      checkOut: '2026-12-31',
      sellingAmount: 5000000,
      roomLines: [{ roomName: 'Deluxe B', qty: 1, nights: 1, unitNet: 4000000 }],
      supplierVouchers: ['V001']
    }
  });
  assert.equal(orderBRes.status, 201);
  const orderBCode = orderBRes.body.orderCode;
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__V001').status, 'HELD_24H');
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__V001').heldByOrderCode, orderBCode);

  // 4. Full cancel Order A -> V002 moves to CANCELLED_PENDING_REFUND_REVIEW, while V001 STAYS HELD_24H on Order B!
  const fullCancelA = await call(ordersMod, ORDERS_URL, tokens.accountant, {
    action: 'confirm_cancel',
    orderCode: orderACode,
    reason: 'Hủy nốt đơn A'
  });
  assert.equal(fullCancelA.status, 200);
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__V002').status, 'CANCELLED_PENDING_REFUND_REVIEW');
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__V002').cancelledFromOrderCode, orderACode);
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__V001').status, 'HELD_24H', 'V001 belongs to Order B and MUST NOT be hijacked');
  assert.equal(plat.getDoc('ops_supplier_commits/SVCH__KS0001__V001').heldByOrderCode, orderBCode);
});
