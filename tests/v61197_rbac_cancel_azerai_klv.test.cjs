'use strict';

/**
 * Times Travel CTV v6.11.97 — Shift-Left Audit Remediation Test Suite
 * Covers:
 *  - T1 (Mục 2): Route `#payroll` under Checkbox RBAC strictly enforces `canViewCompanyPayroll` (`CH`),
 *                blocking payment-voucher-only actors while preserving `director_debt`.
 *  - T2 (Mục 11a): Sales blocked with 403 `CANCEL_REFUND_FORBIDDEN` when trying to set
 *                  `itemStatus: 'cancelled'` (or uncancel from `'cancelled'`) via `upsert_item`;
 *                  `confirm_cancel` / `uncancel_order` strictly gated by col `CM` (NV001/NV005 -> 200, Sales -> 403).
 *  - T3 (Mục 11c): `sync_email_ncc_from_sheet` rename sync (Azerai -> KE GA BAY RESORT & SPA 5*,
 *                  LA RESIDENCE HOTEL & SPA) updates `portal_vault/{vaultKey}/meta/index` (`itemsJson`)
 *                  + `portal_vault/{vaultKey}/hotels/{facilityId}` (`productJson`) preserving 100% codes/prices/links/history,
 *                  bumps `catalog_edge_epoch:v1`, invalidates public edge caches, and guarantees Zero-Wipe.
 *  - T4 (Mục 12a): Stale `tt_ops_pilot_persona` on LIVE triggers auto-clear of `tt_ops_pilot_persona` &
 *                  `tt_ops_pilot_test_mode` and retries `bootstrap` exactly once (both OpsClient & prompt4.js).
 *  - T5 (Mục 12b): `_middleware.js` normalizes `/KLV?orderCode=...` & `/klv/?order_code=...` to `/KLV?order=...`
 *                  and preserves `tab`, `requestId`, `comment`.
 *  - T6 (Mục 12c): Founder pair (`book.timestravel@gmail.com` <-> `founder@timestravel.vn`) merges newest
 *                  `CA..CM` / `hasLiveCmHeader` / `rbacSyncedFromSheetAt`; `isAutoRevokeProtectedEmail` safely
 *                  exempts stale auto-revoke locks while preserving manual security locks.
 *  - T7 (Mục 12d): Checkbox RBAC `canActorViewScopedRecord` strictly enforces `dataScope` (`own` / `branch`)
 *                  even when `isOperator: true` (AY/BA ticked) — Sales own order 200, other Sales order 403.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');

const RSA_KEYS = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const RSA_KID = 'kid-v61197-test';
const RSA_PEM = RSA_KEYS.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const RSA_PUB_JWK = {
  ...RSA_KEYS.publicKey.export({ format: 'jwk' }),
  kid: RSA_KID,
  alg: 'RS256',
  use: 'sig'
};

async function importEsm(...rel) {
  return import(pathToFileURL(path.join(ROOT, ...rel)).href);
}

function encodeFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(encodeFsValue) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = encodeFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeFsValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, mv] of Object.entries(v.mapValue.fields || {})) out[k] = decodeFsValue(mv);
    return out;
  }
  return null;
}

function decodeFsDoc(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) out[k] = decodeFsValue(v);
  return out;
}

function createMockFirestoreEnv(edgeAuth, initialDocs = {}, extraEnv = {}) {
  const projectId = 'timestravelctv';
  const basePath = `projects/${projectId}/databases/(default)/documents`;
  const store = new Map();
  for (const [k, v] of Object.entries(initialDocs)) {
    store.set(k, JSON.parse(JSON.stringify(v)));
  }

  const kvStore = new Map();
  const TT_SEC_KV = {
    store: kvStore,
    async get(key) {
      return kvStore.has(key) ? kvStore.get(key) : null;
    },
    async put(key, value) {
      kvStore.set(key, String(value));
    }
  };

  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FB_PROJECT_ID: projectId,
    FB_SA_CLIENT_EMAIL: 'mock-sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: RSA_PEM,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    TT_SEC_KV,
    ...extraEnv
  };

  function makeFsDocPayload(relKey, obj) {
    return {
      name: `${basePath}/${relKey}`,
      fields: encodeFsValue(obj).mapValue.fields,
      createTime: '2027-01-01T00:00:00Z',
      updateTime: '2027-01-01T00:00:00Z'
    };
  }

  async function mintJwt({ email, role = 'ops', isSuperAdmin = false, iatOffsetSec = -5 }) {
    const iat = Math.floor(Date.now() / 1000) + iatOffsetSec;
    return edgeAuth.signRs256Jwt(
      {
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        sub: `uid_${email.replace(/[^a-z0-9]/gi, '_')}`,
        email,
        role,
        isSuperAdmin,
        iat,
        exp: iat + 3600
      },
      RSA_PEM,
      { kid: RSA_KID }
    );
  }

  async function fetcher(url, init = {}) {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [RSA_PUB_JWK] }), { status: 200 });
    }
    if (u.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'mock-tx-v61197' }), { status: 200 });
    }
    if (u.includes(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.includes(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const names = Array.isArray(body.documents) ? body.documents : [];
      const rows = names.map((fullName) => {
        const rel = fullName.replace(`${basePath}/`, '');
        return store.has(rel) ? { found: makeFsDocPayload(rel, store.get(rel)) } : { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (u.includes(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const col = body.structuredQuery?.from?.[0]?.collectionId || '';
      const f = body.structuredQuery?.where?.fieldFilter;
      const docs = [];
      for (const [k, obj] of store.entries()) {
        if (!k.startsWith(`${col}/`)) continue;
        if (f && f.op === 'EQUAL' && obj[f.field.fieldPath] !== decodeFsValue(f.value)) continue;
        if (f && f.op === 'IN' && !(decodeFsValue(f.value) || []).includes(obj[f.field.fieldPath])) continue;
        docs.push({ document: makeFsDocPayload(k, obj) });
      }
      return new Response(JSON.stringify(docs), { status: 200 });
    }
    if (u.includes(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of body.writes || []) {
        if (w.update?.name) {
          const rel = w.update.name.replace(`${basePath}/`, '');
          store.set(rel, decodeFsDoc(w.update));
        } else if (w.delete) {
          const rel = w.delete.replace(`${basePath}/`, '');
          store.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const parsed = new URL(u);
    const marker = '/databases/(default)/documents/';
    const idx = parsed.pathname.indexOf(marker);
    if (idx < 0) return new Response(JSON.stringify({ error: 'UNHANDLED_URL', url: u }), { status: 404 });
    const relPath = decodeURIComponent(parsed.pathname.slice(idx + marker.length)).replace(/^\/+|\/+$/g, '');
    const parts = relPath.split('/').filter(Boolean);

    if (method === 'GET' && parts.length === 1) {
      const col = parts[0];
      const documents = [];
      for (const [k, v] of store.entries()) {
        if (k.startsWith(`${col}/`)) documents.push(makeFsDocPayload(k, v));
      }
      return new Response(JSON.stringify({ documents }), { status: 200 });
    }
    if (method === 'GET' && parts.length >= 2) {
      const key = parts.join('/');
      if (!store.has(key)) return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      return new Response(JSON.stringify(makeFsDocPayload(key, store.get(key))), { status: 200 });
    }
    if (method === 'PATCH' && parts.length >= 2) {
      const key = parts.join('/');
      const body = JSON.parse(init.body || '{}');
      const incoming = decodeFsDoc(body);
      const prev = store.get(key) || {};
      store.set(key, { ...prev, ...incoming });
      return new Response(JSON.stringify(makeFsDocPayload(key, store.get(key))), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }

  return { env, store, kvStore, fetcher, mintJwt };
}

/* ============================================================================
 * T1 (Mục 2): Route #payroll under Checkbox RBAC requires col CH (`canViewCompanyPayroll`)
 * ============================================================================ */
test('T1 (Mục 2): Route #payroll strictly requires canViewCompanyPayroll (CH) under Checkbox RBAC', async () => {
  const ws = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const paymentOnlyActor = {
    email: 'voucher.only@timestravel.vn',
    rbacSource: 'phan_quyen_75col_v1',
    isSuperAdmin: false,
    canCreatePaymentVoucher: true,
    canApproveDisbursement: true,
    canViewCompanyPayroll: false,
    permissions: { col_CH: false }
  };

  assert.equal(ws.canAccessFinanceSubTab('payroll', paymentOnlyActor), false);
  assert.equal(ws.canAccessOpsRoute('payroll', paymentOnlyActor), false);
  // director_debt must still work for authorized payment voucher / disbursement approvers
  assert.equal(ws.canAccessFinanceSubTab('director_debt', paymentOnlyActor), true);

  const superAdminWithoutCh = {
    email: 'admin.noch@timestravel.vn',
    rbacSource: 'phan_quyen_75col_v1',
    isSuperAdmin: true,
    canViewCompanyPayroll: false,
    permissions: { col_CH: false }
  };
  assert.equal(ws.canAccessFinanceSubTab('payroll', superAdminWithoutCh), false);

  const payrollViewerActor = {
    email: 'book.timestravel@gmail.com',
    rbacSource: 'phan_quyen_75col_v1',
    isSuperAdmin: true,
    canCreatePaymentVoucher: false,
    canApproveDisbursement: false,
    canViewCompanyPayroll: true,
    permissions: { col_CH: true }
  };
  assert.equal(ws.canAccessFinanceSubTab('payroll', payrollViewerActor), true);
  assert.equal(ws.canAccessOpsRoute('payroll', payrollViewerActor), true);

  const colChFlagOnlyActor = {
    email: 'ch.flag@timestravel.vn',
    rbacSource: 'phan_quyen_75col_v1',
    canViewCompanyPayroll: false,
    permissions: { col_CH: true }
  };
  assert.equal(ws.canAccessFinanceSubTab('payroll', colChFlagOnlyActor), true);
});

/* ============================================================================
 * T2 (Mục 11a): Block Sales cancel/uncancel bypass via upsert_item + enforce CM on confirm_cancel / uncancel_order
 * ============================================================================ */
test('T2 (Mục 11a): upsert_item blocks itemStatus=cancelled (and uncancel) with 403 CANCEL_REFUND_FORBIDDEN; confirm_cancel/uncancel_order allow only CM=true (NV001/NV005)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsOrders = await importEsm('functions', 'api', 'ops-orders.js');

  const salesEmail = 'sales01@timestravel.vn';
  const founderEmail = 'founder@timestravel.vn';
  const ktthEmail = 'dieuhanh.timestravel@gmail.com';
  const orderCode = 'TIMESBK0901';
  const activeItemId = `${orderCode}_i1`;
  const cancelledOrderCode = 'TIMESBK0902';
  const cancelledItemId = `${cancelledOrderCode}_i1`;

  const mock = createMockFirestoreEnv(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'live' },
    [`portal_admins/${salesEmail}`]: {
      email: salesEmail,
      staffId: 'NV010',
      name: 'Sales 01',
      active: true,
      branch: 'Đà Nẵng',
      branchCode: 'DN',
      dataScope: 'own',
      rbacSource: 'phan_quyen_75col_v1',
      rbacColumnCount: 91,
      hasLiveCmHeader: true,
      canCancelRefundOrder: false,
      permissions: {
        canLoginKlv: true,
        canCreateEditOrder: true,
        col_CM: false
      }
    },
    [`portal_admins/${founderEmail}`]: {
      email: founderEmail,
      staffId: 'NV001',
      name: 'Founder NV001',
      active: true,
      branch: 'Trụ sở',
      branchCode: 'HQ',
      dataScope: 'all',
      rbacSource: 'phan_quyen_75col_v1',
      rbacColumnCount: 91,
      hasLiveCmHeader: true,
      canCancelRefundOrder: true,
      permissions: {
        canLoginKlv: true,
        canCreateEditOrder: true,
        col_CM: true
      }
    },
    [`portal_admins/${ktthEmail}`]: {
      email: ktthEmail,
      staffId: 'NV005',
      name: 'Lan Anh KTTH',
      active: true,
      branch: 'Trụ sở',
      branchCode: 'HQ',
      dataScope: 'all',
      rbacSource: 'phan_quyen_75col_v1',
      rbacColumnCount: 91,
      hasLiveCmHeader: true,
      canCancelRefundOrder: true,
      permissions: {
        canLoginKlv: true,
        canCreateReceiptVoucher: true,
        canCreatePaymentVoucher: true,
        col_CM: true
      }
    },
    [`ops_orders/${orderCode}`]: {
      orderCode,
      dataEnv: 'live',
      status: 'confirmed',
      salesEmail,
      salesName: 'Sales 01',
      branch: 'Đà Nẵng',
      branchCode: 'DN',
      guestRepName: 'Khách A',
      totalReceivable: 5000000,
      itemIds: [activeItemId],
      checkIn: '2027-02-10',
      checkOut: '2027-02-12'
    },
    [`ops_order_items/${activeItemId}`]: {
      itemId: activeItemId,
      orderCode,
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Khách sạn Test',
      title: 'Khách sạn Test',
      checkIn: '2027-02-10',
      checkOut: '2027-02-12',
      nights: 2,
      roomsCount: 1,
      sellingAmount: 5000000,
      itemStatus: 'confirmed'
    },
    [`ops_orders/${cancelledOrderCode}`]: {
      orderCode: cancelledOrderCode,
      dataEnv: 'live',
      status: 'cancelled',
      salesEmail,
      salesName: 'Sales 01',
      branch: 'Đà Nẵng',
      branchCode: 'DN',
      guestRepName: 'Khách B',
      totalReceivable: 3000000,
      itemIds: [cancelledItemId],
      checkIn: '2027-02-15',
      checkOut: '2027-02-16'
    },
    [`ops_order_items/${cancelledItemId}`]: {
      itemId: cancelledItemId,
      orderCode: cancelledOrderCode,
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Khách sạn Test',
      title: 'Khách sạn Test',
      checkIn: '2027-02-15',
      checkOut: '2027-02-16',
      nights: 1,
      roomsCount: 1,
      sellingAmount: 3000000,
      itemStatus: 'cancelled'
    },
    'ops_suppliers/KS0001': {
      supplierCode: 'KS0001',
      name: 'Khách sạn Test',
      serviceType: 'hotel',
      active: true
    }
  });

  const postOrders = async (jwt, body) => {
    const req = new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json',
        Origin: 'https://ctv.timestravel.vn'
      },
      body: JSON.stringify(body)
    });
    const res = await opsOrders.onRequestPost({ request: req, env: mock.env, fetcher: mock.fetcher });
    return { status: res.status, data: await res.json() };
  };

  const salesJwt = await mock.mintJwt({ email: salesEmail });
  const founderJwt = await mock.mintJwt({ email: founderEmail, isSuperAdmin: true });
  const ktthJwt = await mock.mintJwt({ email: ktthEmail });

  // 1) Sales tries to cancel via upsert_item -> MUST 403 CANCEL_REFUND_FORBIDDEN
  const rBypassCancel = await postOrders(salesJwt, {
    action: 'upsert_item',
    orderCode,
    item: {
      itemId: activeItemId,
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      roomsCount: 1,
      itemStatus: 'cancelled'
    }
  });
  assert.equal(rBypassCancel.status, 403);
  assert.equal(rBypassCancel.data.error, 'CANCEL_REFUND_FORBIDDEN');
  assert.equal(mock.store.get(`ops_order_items/${activeItemId}`).itemStatus, 'confirmed');

  // 2) Sales tries to uncancel a cancelled item via upsert_item -> MUST 403 CANCEL_REFUND_FORBIDDEN
  const rBypassUncancel = await postOrders(salesJwt, {
    action: 'upsert_item',
    orderCode: cancelledOrderCode,
    item: {
      itemId: cancelledItemId,
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      roomsCount: 1,
      itemStatus: 'confirmed'
    }
  });
  assert.equal(rBypassUncancel.status, 403);
  assert.equal(rBypassUncancel.data.error, 'CANCEL_REFUND_FORBIDDEN');
  assert.equal(mock.store.get(`ops_order_items/${cancelledItemId}`).itemStatus, 'cancelled');

  // 3) Sales calls confirm_cancel / uncancel_order (col_CM=false) -> 403 CANCEL_REFUND_FORBIDDEN
  const rSalesCancel = await postOrders(salesJwt, { action: 'confirm_cancel', orderCode, reason: 'Sales thử hủy' });
  assert.equal(rSalesCancel.status, 403);
  assert.equal(rSalesCancel.data.error, 'CANCEL_REFUND_FORBIDDEN');

  const rSalesUncancel = await postOrders(salesJwt, { action: 'uncancel_order', orderCode: cancelledOrderCode, reason: 'Sales thử hoàn hủy' });
  assert.equal(rSalesUncancel.status, 403);
  assert.equal(rSalesUncancel.data.error, 'CANCEL_REFUND_FORBIDDEN');

  // 4) NV001 (Founder, col_CM=true) calls confirm_cancel -> 200 OK
  const rFounderCancel = await postOrders(founderJwt, {
    action: 'confirm_cancel',
    orderCode,
    reason: 'Khách báo hủy hợp lệ'
  });
  assert.equal(rFounderCancel.status, 200);
  assert.equal(rFounderCancel.data.ok, true);
  assert.equal(mock.store.get(`ops_orders/${orderCode}`).status, 'cancelled');

  // 5) NV005 (Lan Anh KTTH, col_CM=true) calls uncancel_order -> 200 OK
  const rKtthUncancel = await postOrders(ktthJwt, {
    action: 'uncancel_order',
    orderCode,
    reason: 'Khách xác nhận đi lại',
    acknowledgeWarnings: true
  });
  assert.equal(rKtthUncancel.status, 200);
  assert.equal(rKtthUncancel.data.ok, true);
  assert.notEqual(mock.store.get(`ops_orders/${orderCode}`).status, 'cancelled');
});

/* ============================================================================
 * T3 (Mục 11c): Azerai rename sync -> portal_vault (itemsJson + productJson) + bump catalog_edge_epoch:v1 + Zero-Wipe
 * ============================================================================ */
test('T3 (Mục 11c): sync_email_ncc_from_sheet syncs renamed Azerai hotels into portal_vault itemsJson & productJson preserving all fields + bumps catalog_edge_epoch:v1 + Zero-Wipe', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  const vaultKey = 'vault_test_key_2027';
  const founderEmail = 'founder@timestravel.vn';

  const originalIndexItems = [
    {
      id: 'fac_azerai_kega',
      facilityId: 'fac_azerai_kega',
      supplierCode: 'KS0021',
      name: 'AZERAI KE GA BAY',
      region: 'Bình Thuận',
      minPrice: 4500000,
      sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_kega/edit#gid=101',
      effectiveRateWindows: [{ from: '2027-01-01', to: '2027-12-31', minPrice: 4500000 }],
      history: [{ at: '2026-06-01', note: 'Giá mùa hè' }]
    },
    {
      id: 'fac_azerai_hue',
      supplierCode: 'KS0022',
      name: 'AZERAI LA RESIDENCE HUE',
      region: 'Huế',
      minPrice: 3800000,
      sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_hue/edit#gid=202',
      history: [{ at: '2026-07-01', note: 'Hợp đồng 2026' }]
    },
    {
      id: 'fac_other_hotel',
      supplierCode: 'KS0099',
      name: 'INTERCONTINENTAL DANANG',
      region: 'Đà Nẵng',
      minPrice: 9900000
    }
  ];

  const originalKegaProduct = {
    id: 'fac_azerai_kega',
    facilityId: 'fac_azerai_kega',
    supplierCode: 'KS0021',
    gid: '101',
    name: 'AZERAI KE GA BAY',
    sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_kega/edit#gid=101',
    prices: [{ room: 'Deluxe Suite', ctvPrice: 4500000 }],
    periods: [{ from: '2027-01-01', to: '2027-12-31' }],
    history: [{ at: '2026-06-01', price: 4200000 }]
  };

  const originalHueProduct = {
    id: 'fac_azerai_hue',
    supplierCode: 'KS0022',
    gid: '202',
    name: 'AZERAI LA RESIDENCE HUE',
    sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_hue/edit#gid=202',
    prices: [{ room: 'Superior River View', ctvPrice: 3800000 }],
    history: [{ at: '2026-07-01', price: 3600000 }]
  };

  const mock = createMockFirestoreEnv(
    edgeAuth,
    {
      'ops_system_config/default': { activeDataEnv: 'live' },
      [`portal_admins/${founderEmail}`]: {
        email: founderEmail,
        staffId: 'NV001',
        name: 'Founder',
        active: true,
        rbacSource: 'phan_quyen_75col_v1',
        permissions: { canLoginKlv: true, canCreateEditSupplier: true }
      },
      'ops_suppliers/KS0021': {
        supplierCode: 'KS0021',
        facilityId: 'fac_azerai_kega',
        name: 'AZERAI KE GA BAY',
        supplierName: 'AZERAI KE GA BAY',
        bookingEmail: 'old.kega@azerai.com',
        active: true
      },
      'ops_suppliers/KS0022': {
        supplierCode: 'KS0022',
        facilityId: 'fac_azerai_hue',
        name: 'AZERAI LA RESIDENCE HUE',
        supplierName: 'AZERAI LA RESIDENCE HUE',
        bookingEmail: 'old.hue@azerai.com',
        active: true
      },
      [`portal_vault/${vaultKey}/meta/index`]: {
        itemsJson: JSON.stringify(originalIndexItems),
        revision: '2026-12-01T00:00:00Z',
        schemaVersion: 2
      },
      [`portal_vault/${vaultKey}/meta/stamp`]: {
        revision: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z'
      },
      [`portal_vault/${vaultKey}/hotels/fac_azerai_kega`]: {
        productJson: JSON.stringify(originalKegaProduct),
        revision: '2026-12-01T00:00:00Z'
      },
      [`portal_vault/${vaultKey}/hotels/fac_azerai_hue`]: {
        productJson: JSON.stringify(originalHueProduct),
        revision: '2026-12-01T00:00:00Z'
      }
    },
    { CTV_VAULT_KEY: vaultKey }
  );

  const deletedEdgeCacheKeys = [];
  const mockEdgeCache = {
    async delete(req) {
      deletedEdgeCacheKeys.push(String(req?.url || req));
      return true;
    }
  };

  const founderJwt = await mock.mintJwt({ email: founderEmail, isSuperAdmin: true });
  const req = new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${founderJwt}`,
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify({
      action: 'sync_email_ncc_from_sheet',
      emailNccValues: [
        ['Mã NCC', 'Tên cơ sở', '', '', 'Email đặt phòng', 'CC', 'Trạng thái', 'ID TTKS', 'ID Web'],
        ['KS0021', 'KE GA BAY RESORT & SPA 5*', '', '', 'res@kegabay.vn', '', 'Đã xác minh', '', 'fac_azerai_kega'],
        ['KS0022', 'LA RESIDENCE HOTEL & SPA', '', '', 'res@laresidence.vn', '', 'Đã xác minh', '', 'fac_azerai_hue']
      ]
    })
  });

  const res = await opsSuppliers.onRequestPost({
    request: req,
    env: mock.env,
    fetcher: mock.fetcher,
    edgeCache: mockEdgeCache
  });
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.renamedCount, 2);
  assert.equal(data.portalVaultSync.updatedIndexCount, 2);
  assert.deepEqual(data.portalVaultSync.updatedHotelIds.sort(), ['fac_azerai_hue', 'fac_azerai_kega']);
  assert.ok(Number(data.portalVaultSync.edgeEpoch) > 0, 'edgeEpoch must be bumped');

  // Verify ops_suppliers updated
  assert.equal(mock.store.get('ops_suppliers/KS0021').name, 'KE GA BAY RESORT & SPA 5*');
  assert.deepEqual(mock.store.get('ops_suppliers/KS0021').previousNames, ['AZERAI KE GA BAY']);
  assert.equal(mock.store.get('ops_suppliers/KS0022').name, 'LA RESIDENCE HOTEL & SPA');

  // Verify portal_vault/{vaultKey}/meta/index preserved 100% fields while updating name
  const updatedIdx = JSON.parse(mock.store.get(`portal_vault/${vaultKey}/meta/index`).itemsJson);
  assert.equal(updatedIdx.length, 3);
  assert.equal(updatedIdx[0].name, 'KE GA BAY RESORT & SPA 5*');
  assert.equal(updatedIdx[0].minPrice, 4500000);
  assert.equal(updatedIdx[0].sheetUrl, originalIndexItems[0].sheetUrl);
  assert.deepEqual(updatedIdx[0].history, originalIndexItems[0].history);
  assert.equal(updatedIdx[1].name, 'LA RESIDENCE HOTEL & SPA');
  assert.equal(updatedIdx[1].minPrice, 3800000);
  assert.equal(updatedIdx[2].name, 'INTERCONTINENTAL DANANG');

  // Verify portal_vault/{vaultKey}/hotels/{facilityId} preserved 100% prices/codes/links/history
  const updatedKega = JSON.parse(mock.store.get(`portal_vault/${vaultKey}/hotels/fac_azerai_kega`).productJson);
  assert.equal(updatedKega.name, 'KE GA BAY RESORT & SPA 5*');
  assert.equal(updatedKega.supplierCode, 'KS0021');
  assert.equal(updatedKega.gid, '101');
  assert.deepEqual(updatedKega.prices, originalKegaProduct.prices);
  assert.deepEqual(updatedKega.periods, originalKegaProduct.periods);
  assert.deepEqual(updatedKega.history, originalKegaProduct.history);
  assert.equal(updatedKega.sheetUrl, originalKegaProduct.sheetUrl);

  const updatedHue = JSON.parse(mock.store.get(`portal_vault/${vaultKey}/hotels/fac_azerai_hue`).productJson);
  assert.equal(updatedHue.name, 'LA RESIDENCE HOTEL & SPA');
  assert.deepEqual(updatedHue.prices, originalHueProduct.prices);
  assert.deepEqual(updatedHue.history, originalHueProduct.history);

  // Verify catalog_edge_epoch:v1 KV bumped & edgeCache invalidated
  assert.ok(mock.kvStore.has('catalog_edge_epoch:v1'));
  assert.equal(mock.kvStore.get('catalog_edge_epoch:v1'), data.portalVaultSync.edgeEpoch);
  assert.ok(deletedEdgeCacheKeys.length > 0, 'invalidatePublicEdgeCaches must delete edge cache keys');

  // Zero-Wipe guard: corrupt itemsJson must NOT be overwritten with empty array
  mock.store.set(`portal_vault/${vaultKey}/meta/index`, { itemsJson: '{CORRUPT_JSON', revision: 'keep-me' });
  const req2 = new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${founderJwt}`,
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify({
      action: 'sync_email_ncc_from_sheet',
      emailNccValues: [
        ['Mã NCC', 'Tên cơ sở', '', '', 'Email đặt phòng', 'CC', 'Trạng thái', 'ID TTKS', 'ID Web'],
        ['KS0021', 'KE GA BAY RESORT & SPA 5* NEW', '', '', 'res@kegabay.vn', '', 'Đã xác minh', '', 'fac_azerai_kega']
      ]
    })
  });
  const res2 = await opsSuppliers.onRequestPost({ request: req2, env: mock.env, fetcher: mock.fetcher, edgeCache: mockEdgeCache });
  assert.equal(res2.status, 200);
  assert.equal(mock.store.get(`portal_vault/${vaultKey}/meta/index`).itemsJson, '{CORRUPT_JSON');
});

/* ============================================================================
 * T4 (Mục 12a): Book stale tt_ops_pilot_persona on LIVE auto-clears & retries bootstrap once (OpsClient + prompt4.js)
 * ============================================================================ */
test('T4 (Mục 12a): OpsClient.getBootstrap & prompt4.js runKlvEntryFlow auto-clear stale tt_ops_pilot_persona on LIVE 403 PILOT_PERSONA_DISABLED_ON_LIVE and retry exactly once', async () => {
  const opsClientMod = await importEsm('src', 'utils', 'OpsClient.js');

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 800 });
  const prevSession = globalThis.sessionStorage;
  const prevWindow = globalThis.window;
  globalThis.sessionStorage = win.sessionStorage;
  globalThis.window = win;

  try {
    // Part A: OpsClient.getBootstrap()
    win.sessionStorage.setItem('tt_ops_pilot_persona', 'sales');
    win.sessionStorage.setItem('tt_ops_pilot_test_mode', 'interactive');

    const seenHeaders = [];
    const client = new opsClientMod.OpsClient({
      getToken: async () => 'mock-book-token',
      transport: async (_url, init) => {
        seenHeaders.push({ ...(init?.headers || {}) });
        if (init?.headers?.['X-TT-Pilot-Persona']) {
          return new Response(JSON.stringify({ ok: false, error: 'PILOT_PERSONA_DISABLED_ON_LIVE' }), { status: 403 });
        }
        return new Response(JSON.stringify({ ok: true, actor: { email: 'book.timestravel@gmail.com', staffId: 'NV001' } }), { status: 200 });
      }
    });

    const boot = await client.getBootstrap();
    assert.equal(boot.ok, true);
    assert.equal(boot.actor.email, 'book.timestravel@gmail.com');
    assert.equal(seenHeaders.length, 2, 'must retry exactly once');
    assert.equal(seenHeaders[0]['X-TT-Pilot-Persona'], 'sales');
    assert.equal(seenHeaders[1]['X-TT-Pilot-Persona'], undefined);
    assert.equal(win.sessionStorage.getItem('tt_ops_pilot_persona'), null);
    assert.equal(win.sessionStorage.getItem('tt_ops_pilot_test_mode'), null);

    // Non-matching 403 (OPS_FORBIDDEN) must NOT retry
    win.sessionStorage.setItem('tt_ops_pilot_persona', 'ctv');
    let forbiddenCalls = 0;
    const client2 = new opsClientMod.OpsClient({
      getToken: async () => 'mock-ctv-token',
      transport: async () => {
        forbiddenCalls += 1;
        return new Response(JSON.stringify({ ok: false, error: 'OPS_FORBIDDEN' }), { status: 403 });
      }
    });
    await assert.rejects(() => client2.getBootstrap(), (err) => err.code === 'OPS_FORBIDDEN');
    assert.equal(forbiddenCalls, 1, 'OPS_FORBIDDEN must NEVER retry');

    // Part B: Verify prompt4.js runKlvEntryFlow exact retry behavior in sandbox
    const prompt4Src = fs.readFileSync(path.join(ROOT, 'assets', 'prompt4.js'), 'utf8');
    const fnStart = prompt4Src.indexOf('async function runKlvEntryFlow(userState){');
    const fnEnd = prompt4Src.indexOf("if($('tt-hdr-workspace-btn'))", fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart, 'runKlvEntryFlow block must exist in prompt4.js');
    const fnSrc = prompt4Src.slice(fnStart, fnEnd);

    win.sessionStorage.setItem('tt_ops_pilot_persona', 'sales');
    win.sessionStorage.setItem('tt_ops_pilot_test_mode', 'interactive');
    const p4Calls = [];
    let openedWorkspace = null;

    const sandbox = {
      URL,
      URLSearchParams,
      CustomEvent: win.CustomEvent,
      window: win,
      document: win.document,
      sessionStorage: win.sessionStorage,
      klvFlowSeq: 0,
      fbUserState: { authBootDone: true, logged: true, email: 'book.timestravel@gmail.com', getToken: async () => 'tok-book' },
      isKlvEntryMode: () => true,
      parseKlvQueryTarget: () => ({ order: 'TIMESBK0227', comment: '' }),
      readKlvPendingTarget: () => null,
      saveKlvPendingTarget: () => {},
      clearKlvPendingTarget: () => {},
      setLoading: () => {},
      showKlvDeniedScreen: () => { throw new Error('Should NOT show denied screen after retry succeeds'); },
      recordRuntimeError: () => {},
      $: () => null,
      openLazyOpsWorkspace: async (route, params, opts) => {
        openedWorkspace = { route, params, opts };
      },
      fetch: async (_url, init) => {
        p4Calls.push({ ...(init?.headers || {}) });
        if (init?.headers?.['X-TT-Pilot-Persona']) {
          return new Response(JSON.stringify({ ok: false, error: 'PILOT_PERSONA_DISABLED_ON_LIVE' }), { status: 403 });
        }
        return new Response(JSON.stringify({ ok: true, actor: { email: 'book.timestravel@gmail.com' } }), { status: 200 });
      }
    };
    vm.createContext(sandbox);
    vm.runInContext(`${fnSrc}\nthis.runKlvEntryFlow = runKlvEntryFlow;`, sandbox);
    await sandbox.runKlvEntryFlow(sandbox.fbUserState);

    assert.equal(p4Calls.length, 2);
    assert.equal(p4Calls[0]['X-TT-Pilot-Persona'], 'sales');
    assert.equal(p4Calls[1]['X-TT-Pilot-Persona'], undefined);
    assert.equal(win.sessionStorage.getItem('tt_ops_pilot_persona'), null);
    assert.equal(win.sessionStorage.getItem('tt_ops_pilot_test_mode'), null);
    assert.equal(openedWorkspace.route, 'order-detail');
    assert.equal(openedWorkspace.params.orderCode, 'TIMESBK0227');
  } finally {
    globalThis.sessionStorage = prevSession;
    globalThis.window = prevWindow;
    try { await win.happyDOM.close(); } catch (_) {}
  }
});

/* ============================================================================
 * T5 (Mục 12b): _middleware.js normalizes /KLV?orderCode=... -> /KLV?order=... & preserves tab/requestId/comment
 * ============================================================================ */
test('T5 (Mục 12b): functions/_middleware.js normalizes orderCode/order_code to order and preserves tab, requestId, comment', async () => {
  const mw = await importEsm('functions', '_middleware.js');
  const nextOk = async () => new Response('OK', { status: 200 });

  // 1) /KLV?orderCode=TIMESBK0227 -> 301 /KLV?order=TIMESBK0227
  const r1 = await mw.onRequest({
    request: new Request('https://ctv.timestravel.vn/KLV?orderCode=TIMESBK0227'),
    env: {},
    next: nextOk
  });
  assert.equal(r1.status, 301);
  assert.equal(r1.headers.get('Location'), 'https://ctv.timestravel.vn/KLV?order=TIMESBK0227');

  // 2) /klv/?order_code=TIMESBK0227&comment=c99&utm=drop -> 301 /KLV?order=TIMESBK0227&comment=c99
  const r2 = await mw.onRequest({
    request: new Request('https://ctv.timestravel.vn/klv/?order_code=TIMESBK0227&comment=c99&utm=drop'),
    env: {},
    next: nextOk
  });
  assert.equal(r2.status, 301);
  assert.equal(r2.headers.get('Location'), 'https://ctv.timestravel.vn/KLV?order=TIMESBK0227&comment=c99');

  // 3) /KLV?tab=ctv_requests&requestId=REQ01 -> pass-through 200 (no strip!)
  const r3 = await mw.onRequest({
    request: new Request('https://ctv.timestravel.vn/KLV?tab=ctv_requests&requestId=REQ01'),
    env: {},
    next: nextOk
  });
  assert.equal(r3.status, 200);

  // 4) /klv?orderCode=TIMESBK0227&tab=orders&requestId=REQ02 -> 301 preserving order + tab + requestId
  const r4 = await mw.onRequest({
    request: new Request('https://ctv.timestravel.vn/klv?orderCode=TIMESBK0227&tab=orders&requestId=REQ02'),
    env: {},
    next: nextOk
  });
  assert.equal(r4.status, 301);
  const loc4 = new URL(r4.headers.get('Location'));
  assert.equal(loc4.pathname, '/KLV');
  assert.equal(loc4.searchParams.get('order'), 'TIMESBK0227');
  assert.equal(loc4.searchParams.get('tab'), 'orders');
  assert.equal(loc4.searchParams.get('requestId'), 'REQ02');
});

/* ============================================================================
 * T6 (Mục 12c): Founder pair CA..CM merge + safe auto-lock exemption vs manual lock
 * ============================================================================ */
test('T6 (Mục 12c): resolveOpsActor merges newer CA..CM between book & founder pair and exempts only stale auto-revoke locks (keeps manual security locks)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsFs = await importEsm('functions', '_lib', 'opsFirestore.js');

  // Case A: book doc is stale (missing hasLiveCmHeader & older sync timestamp), founder doc is newer 91-col
  const mockA = createMockFirestoreEnv(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'live' },
    'ops_account_locks/live_registry': {
      byEmail: {
        'book.timestravel@gmail.com': {
          locked: true,
          reason: 'Tự động thu hồi theo Sheet PHÂN QUYỀN (auto_revoke)'
        }
      },
      byUid: {}
    },
    'portal_admins/book.timestravel@gmail.com': {
      email: 'book.timestravel@gmail.com',
      uid: 'uid_book_original',
      staffId: 'NV001',
      active: true,
      rbacSource: 'phan_quyen_75col_v1',
      rbacColumnCount: 78,
      rbacSyncedFromSheetAt: '2026-12-01T00:00:00Z',
      permissions: { canLoginKlv: true }
    },
    'portal_admins/founder@timestravel.vn': {
      email: 'founder@timestravel.vn',
      staffId: 'NV001',
      active: true,
      dataScope: 'all',
      rbacSource: 'phan_quyen_75col_v1',
      rbacColumnCount: 91,
      hasLiveCmHeader: true,
      rbacSyncedFromSheetAt: '2027-01-02T00:00:00Z',
      attendanceViewScope: 'all',
      canViewCompanyPayroll: true,
      canCancelRefundOrder: true,
      permissions: {
        canLoginKlv: true,
        col_CA: 'all',
        col_CH: true,
        col_CL: true,
        col_CM: true
      }
    }
  });

  const bookJwtA = await mockA.mintJwt({ email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const reqA = new Request('https://ctv.timestravel.vn/api/ops-config', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bookJwtA}` }
  });
  const resA = await opsFs.resolveOpsActor(reqA, mockA.env, mockA.fetcher);
  assert.equal(resA.ok, true, 'stale auto_revoke lock on Founder pair must be safely exempted');
  assert.equal(resA.actor.email, 'book.timestravel@gmail.com');
  assert.equal(resA.actor.staffId, 'NV001');
  assert.equal(resA.actor.isSuperAdmin, true);
  assert.equal(resA.actor.hasLiveCmHeader, true);
  assert.equal(resA.actor.attendanceViewScope, 'all');
  assert.equal(resA.actor.canViewCompanyPayroll, true);
  assert.equal(resA.actor.canCancelRefundOrder, true);
  assert.equal(resA.actor.permissions.col_CM, true);

  // Case B: Active manual security lock on Founder MUST STILL block with 403 ACCOUNT_LOGIN_LOCKED!
  const mockB = createMockFirestoreEnv(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'live' },
    'ops_account_locks/live_registry': {
      byEmail: {
        'book.timestravel@gmail.com': {
          locked: true,
          reason: 'Quản trị khóa đăng nhập khẩn cấp do nghi lộ mật khẩu'
        }
      },
      byUid: {}
    }
  });
  const bookJwtB = await mockB.mintJwt({ email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const reqB = new Request('https://ctv.timestravel.vn/api/ops-config', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bookJwtB}` }
  });
  const resB = await opsFs.resolveOpsActor(reqB, mockB.env, mockB.fetcher);
  assert.equal(resB.ok, false);
  assert.equal(resB.status, 403);
  assert.equal(resB.error, 'ACCOUNT_LOGIN_LOCKED');
});

/* ============================================================================
 * T7 (Mục 12d): Sales dataScope='own' (even with isOperator=true from AY/BA) -> own order 200, other Sales 403
 * ============================================================================ */
test('T7 (Mục 12d): Checkbox RBAC Sales dataScope=own with AY/BA (isOperator=true) views own order 200 and gets 403 on other Sales order', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsFs = await importEsm('functions', '_lib', 'opsFirestore.js');
  const opsOrders = await importEsm('functions', 'api', 'ops-orders.js');

  const salesA = 'sales.a@timestravel.vn';
  const salesB = 'sales.b@timestravel.vn';

  // Direct unit check on canActorViewScopedRecord
  const salesAActor = {
    email: salesA,
    uid: 'uid_sales_a',
    rbacSource: 'phan_quyen_75col_v1',
    dataScope: 'own',
    isSuperAdmin: false,
    isGeneralAccountant: false,
    isTaxAccountant: false,
    isOperator: true,
    canApproveCtvAssignSales: true,
    canReceiveCtvRequestsCskh: true
  };
  assert.equal(opsFs.canActorViewScopedRecord(salesAActor, { salesEmail: salesA, branchCode: 'DN' }), true);
  assert.equal(opsFs.canActorViewScopedRecord(salesAActor, { salesEmail: salesB, branchCode: 'DN' }), false);

  // Branch manager with dataScope='branch' + isOperator=true: own branch allowed, other branch blocked
  const branchMgrActor = {
    email: 'smdn@timestravel.vn',
    rbacSource: 'phan_quyen_75col_v1',
    dataScope: 'branch',
    branchCode: 'DN',
    isSuperAdmin: false,
    isManager: true,
    isOperator: true
  };
  assert.equal(opsFs.canActorViewScopedRecord(branchMgrActor, { salesEmail: salesB, branchCode: 'DN' }), true);
  assert.equal(opsFs.canActorViewScopedRecord(branchMgrActor, { salesEmail: salesB, branchCode: 'VPPT' }), false);

  // Full end-to-end check via /api/ops-orders action=get
  const mock = createMockFirestoreEnv(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'live' },
    [`portal_admins/${salesA}`]: {
      email: salesA,
      staffId: 'NV011',
      name: 'Sales A',
      active: true,
      branch: 'Đà Nẵng',
      branchCode: 'DN',
      dataScope: 'own',
      rbacSource: 'phan_quyen_75col_v1',
      permissions: {
        canLoginKlv: true,
        canCreateEditOrder: true,
        canApproveCtvAssignSales: true,
        canReceiveCtvRequestsCskh: true
      }
    },
    'ops_orders/TIMESBK0701': {
      orderCode: 'TIMESBK0701',
      dataEnv: 'live',
      status: 'confirmed',
      salesEmail: salesA,
      branchCode: 'DN',
      guestRepName: 'Khách của Sales A',
      itemIds: []
    },
    'ops_orders/TIMESBK0702': {
      orderCode: 'TIMESBK0702',
      dataEnv: 'live',
      status: 'confirmed',
      salesEmail: salesB,
      branchCode: 'DN',
      guestRepName: 'Khách của Sales B',
      itemIds: []
    }
  });

  const jwtA = await mock.mintJwt({ email: salesA });
  const getOrder = async (code) => {
    const req = new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwtA}`,
        'Content-Type': 'application/json',
        Origin: 'https://ctv.timestravel.vn'
      },
      body: JSON.stringify({ action: 'detail', orderCode: code })
    });
    const res = await opsOrders.onRequestPost({ request: req, env: mock.env, fetcher: mock.fetcher });
    return { status: res.status, data: await res.json() };
  };

  const ownRes = await getOrder('TIMESBK0701');
  assert.equal(ownRes.status, 200);
  assert.equal(ownRes.data.ok, true);
  assert.equal(ownRes.data.order.orderCode, 'TIMESBK0701');

  const otherRes = await getOrder('TIMESBK0702');
  assert.equal(otherRes.status, 403);
  assert.equal(otherRes.data.ok, false);
});
