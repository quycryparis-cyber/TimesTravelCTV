'use strict';

/**
 * Times Travel CTV v6.11.98 — Suppliers Alias Map (#9), Opening 2026 Manual API (#14),
 * and CTV Azerai Portal Vault Reconcile (#11c) Test Suite.
 *
 * Covers:
 *  - T1 (Item #9): `handleGetCommit2027Board` populates `aliasToCanonical` with
 *                  `shortSupplierCode` (KS153 <-> NCC-000153), `legacyCodes[]`, `legacySupplierCode`,
 *                  redirect aliases, and `canonicalSupplierCodeKey(...)` variants BEFORE
 *                  calling `loadCommit2027OrdersFromIndex`, aggregating all alias orders accurately.
 *  - T2 (Item #14): `save_commit_2027_opening_manual` RBAC (Founder/Product/General Accountant = 200,
 *                   Sales/CTV/Tax/Payment/Read-Only = 403), validation, `monthlyOpening` preservation,
 *                   audit log with before/after, ZERO writes to orders/vouchers/cashflow/commission/KPI,
 *                   `manualOverride: true` protected from `import_commit_2027_opening_snapshot`
 *                   (reported in `skippedManualOverrides`), and `get_commit_2027_board` loading
 *                   `ops_commit_opening_2027` + returning `canEditOpening2026`.
 *  - T3 (Item #11c): `sync_email_ncc_from_sheet` reconciles ONLY the 2 renamed Azerai hotels
 *                    (`AZERAI KE GA BAY 5*` -> `Ke Ga Bay Resort & Spa`,
 *                     `AZERAI LA RESIDENCE HUE` -> `La Residence Hotel & Spa`) updating `hotelName`
 *                    and `fullHotelName` in `portal_vault/{vaultKey}/meta/index` & `hotels/{id}`
 *                    even when `ops_suppliers` already holds the new names, preserving 100% of
 *                    `id`/`gid`/`supplierCode`/`sheetUrl`/`prices`/`periods`/`history`, leaving
 *                    unrelated hotels untouched, bumping `catalog_edge_epoch:v1`, and idempotently
 *                    supporting `backfillPortalVaultRenamed: true`.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

const RSA_KEYS = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const RSA_KID = 'kid-v61198-suppliers-test';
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
  const commitWriteLog = [];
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
      return new Response(JSON.stringify({ transaction: 'mock-tx-v61198' }), { status: 200 });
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
          const decoded = decodeFsDoc(w.update);
          store.set(rel, decoded);
          commitWriteLog.push({ op: 'set', path: rel, collection: rel.split('/')[0], doc: decoded });
        } else if (w.delete) {
          const rel = w.delete.replace(`${basePath}/`, '');
          store.delete(rel);
          commitWriteLog.push({ op: 'delete', path: rel, collection: rel.split('/')[0] });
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
        if (k.startsWith(`${col}/`) && k.slice(col.length + 1).indexOf('/') === -1) {
          documents.push(makeFsDocPayload(k, v));
        }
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
      commitWriteLog.push({ op: 'patch', path: key, collection: key.split('/')[0], doc: store.get(key) });
      return new Response(JSON.stringify(makeFsDocPayload(key, store.get(key))), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }

  return { env, store, kvStore, commitWriteLog, fetcher, mintJwt };
}

async function callSuppliersApi(opsSuppliers, mock, jwt, body, { edgeCache = null, extraHeaders = {} } = {}) {
  const req = new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
  const res = await opsSuppliers.onRequestPost({
    request: req,
    env: mock.env,
    fetcher: mock.fetcher,
    edgeCache,
    nowMs: Date.parse('2027-01-15T08:00:00Z')
  });
  return { status: res.status, data: await res.json() };
}

/* ============================================================================
 * T1 (Item #9): handleGetCommit2027Board alias map (KS153 <-> NCC-000153, legacyCodes, canonicalSupplierCodeKey)
 * ============================================================================ */
test('T1 (Item #9): get_commit_2027_board maps shortSupplierCode (KS153 <-> NCC-000153), legacyCodes & redirects before loadCommit2027OrdersFromIndex', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  const founderEmail = 'founder@timestravel.vn';
  const salesEmail = 'sales01@timestravel.vn';

  const mock = createMockFirestoreEnv(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'pilot' },
    [`portal_admins/${founderEmail}`]: {
      email: founderEmail,
      staffId: 'NV001',
      name: 'Mrs. Linh Founder',
      staffRole: 'founder',
      isSuperAdmin: true,
      active: true
    },
    [`portal_admins/${salesEmail}`]: {
      email: salesEmail,
      staffId: 'NV010',
      name: 'Sales 01',
      staffRole: 'sales',
      active: true
    },
    // Canonical supplier uses NCC-000153 while orders use KS153 / KS0153 / OLD-PRC-153 / NCC-000153
    'ops_suppliers/NCC-000153': {
      supplierCode: 'NCC-000153',
      shortSupplierCode: 'KS153',
      legacySupplierCode: 'NCC-153',
      legacyCodes: ['OLD-PRC-153'],
      name: 'Prince Resort Phan Thiet',
      facilityId: 'fac_prince_153',
      active: true
    },
    'ops_suppliers/KS0153_ALIAS': {
      supplierCode: 'KS0153_ALIAS',
      isAliasRedirect: true,
      supersededByCode: 'KS153',
      active: false
    },
    'ops_system_config/commit_2027_snapshot': {
      syncedAt: '2027-01-15T07:55:00Z',
      sourceSheetId: 'sheet_commit_2027',
      summaryRows: [
        {
          contractFundId: 'CM27-KS0153',
          productCode: 'PRC',
          sheetSupplierCode: 'KS153',
          hotelName: 'Prince Resort Phan Thiet',
          category: 'commit',
          unit: 'Đêm',
          commitAmount: 200,
          soldAmount: 10,
          remainingAmount: 190
        }
      ],
      monthlyRows: [],
      milestones: []
    },
    'ops_order_index/pilot_manifest': {
      dataEnv: 'pilot',
      shards: ['pilot_m_202702_p1']
    },
    'ops_order_index/pilot_m_202702_p1': {
      entries: {
        TIMESBK2001: {
          c: 'TIMESBK2001',
          t: 'B',
          st: 'confirmed',
          sc: 'KS153',
          cd: 'CONF-KS153',
          ci: '2027-02-01',
          co: '2027-02-04',
          rm: 1,
          bd: '2027-01-10',
          u: 1799571900000
        },
        TIMESBK2002: {
          c: 'TIMESBK2002',
          t: 'B',
          st: 'confirmed',
          sc: 'KS0153',
          cd: 'CONF-KS0153',
          ci: '2027-02-05',
          co: '2027-02-07',
          rm: 1,
          bd: '2027-01-11',
          u: 1799658300000
        },
        TIMESBK2003: {
          c: 'TIMESBK2003',
          t: 'B',
          st: 'confirmed',
          sc: 'NCC-000153',
          cd: 'CONF-NCC153',
          ci: '2027-02-10',
          co: '2027-02-14',
          rm: 1,
          bd: '2027-01-12',
          u: 1799744700000
        },
        TIMESBK2004: {
          c: 'TIMESBK2004',
          t: 'B',
          st: 'confirmed',
          sc: 'OLD-PRC-153',
          cd: 'CONF-OLD',
          ci: '2027-02-15',
          co: '2027-02-16',
          rm: 1,
          bd: '2027-01-13',
          u: 1799831100000
        },
        TIMESBK2005: {
          c: 'TIMESBK2005',
          t: 'B',
          st: 'confirmed',
          sc: 'KS0153_ALIAS',
          cd: 'CONF-REDIR',
          ci: '2027-02-18',
          co: '2027-02-20',
          rm: 1,
          bd: '2027-01-14',
          u: 1799917500000
        },
        // waiting_supplier with empty cd -> MUST count immediately (no waiting for email/CODE/CO/payment)
        TIMESBK2006: {
          c: 'TIMESBK2006',
          t: 'B',
          st: 'waiting_supplier',
          sc: 'KS153',
          cd: '',
          ci: '2027-02-22',
          co: '2027-02-25',
          rm: 1,
          bd: '2027-01-14',
          u: 1799918500000
        }
      }
    }
  });

  const founderJwt = await mock.mintJwt({ email: founderEmail, isSuperAdmin: true });
  const salesJwt = await mock.mintJwt({ email: salesEmail });

  const rFounder = await callSuppliersApi(opsSuppliers, mock, founderJwt, {
    action: 'get_commit_2027_board',
    dataEnv: 'pilot',
    includePendingCodeOrders: true,
    skipReadThrough: true
  });
  assert.equal(rFounder.status, 200);
  assert.equal(rFounder.data.ok, true);
  assert.equal(rFounder.data.canEditOpening2026, true);
  assert.equal(rFounder.data.rows.length, 1);

  const row = rFounder.data.rows[0];
  assert.equal(row.canonicalSupplierCode, 'NCC-000153');
  assert.equal(row.displaySupplierCode, 'KS153');
  // 3 + 2 + 4 + 1 + 2 + 3 (waiting_supplier, empty cd) = 15 nights across all alias variants!
  assert.equal(row.webSold, 15);
  assert.equal(row.webOrdersCount, 6);
  assert.equal(row.remainingWeb, 185);
  assert.ok(row.webOrders.some((o) => o.orderCode === 'TIMESBK2006' && o.nights2027 === 3), 'waiting_supplier empty cd order MUST appear in webOrders');

  const rSales = await callSuppliersApi(opsSuppliers, mock, salesJwt, {
    action: 'get_commit_2027_board',
    dataEnv: 'pilot',
    skipReadThrough: true
  });
  assert.equal(rSales.status, 200);
  assert.equal(rSales.data.canEditOpening2026, false);
});

/* ============================================================================
 * T2 (Item #14): save_commit_2027_opening_manual RBAC, audit, manualOverride protection & board integration
 * ============================================================================ */
test('T2 (Item #14): save_commit_2027_opening_manual RBAC, validation, monthly preservation, audit, manualOverride skip on import, zero side-effect writes & board load', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  const founderEmail = 'founder@timestravel.vn';
  const productEmail = 'product@timestravel.vn';
  const ktthEmail = 'dieuhanh.timestravel@gmail.com';
  const salesEmail = 'sales01@timestravel.vn';
  const taxEmail = 'ketoanthue@timestravel.vn';
  const paymentEmail = 'agm.timestravel@gmail.com';

  const mock = createMockFirestoreEnv(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'pilot' },
    [`portal_admins/${founderEmail}`]: {
      email: founderEmail,
      staffId: 'NV001',
      name: 'Mrs. Linh Founder',
      staffRole: 'founder',
      isSuperAdmin: true,
      active: true
    },
    [`portal_admins/${productEmail}`]: {
      email: productEmail,
      staffId: 'NV004',
      name: 'San Pham',
      staffRole: 'product',
      isProduct: true,
      active: true
    },
    [`portal_admins/${ktthEmail}`]: {
      email: ktthEmail,
      staffId: 'NV005',
      name: 'Lan Anh KTTH',
      staffRole: 'accountant',
      isAccountant: true,
      isGeneralAccountant: true,
      active: true
    },
    [`portal_admins/${salesEmail}`]: {
      email: salesEmail,
      staffId: 'NV010',
      name: 'Sales 01',
      staffRole: 'sales',
      active: true
    },
    [`portal_admins/${taxEmail}`]: {
      email: taxEmail,
      staffId: 'NV006',
      name: 'Ke Toan Thue',
      staffRole: 'accountant_tax',
      isTaxAccountant: true,
      active: true
    },
    [`portal_admins/${paymentEmail}`]: {
      email: paymentEmail,
      staffId: 'NV007',
      name: 'KT Thanh Toan',
      staffRole: 'accountant_payment',
      isPaymentAccountant: true,
      active: true
    },
    'ops_suppliers/NCC-000153': {
      supplierCode: 'NCC-000153',
      shortSupplierCode: 'KS153',
      name: 'Prince Resort Phan Thiet',
      active: true
    },
    'ops_suppliers/KS0200': {
      supplierCode: 'KS0200',
      shortSupplierCode: 'KS200',
      name: 'Other Resort 200',
      active: true
    },
    'ops_system_config/commit_2027_snapshot': {
      syncedAt: '2027-01-15T07:55:00Z',
      sourceSheetId: 'sheet_commit_2027',
      summaryRows: [
        {
          contractFundId: 'CM27-KS0153',
          productCode: 'PRC',
          sheetSupplierCode: 'KS153',
          hotelName: 'Prince Resort Phan Thiet',
          category: 'commit',
          unit: 'Đêm',
          commitAmount: 200,
          soldAmount: 65,
          remainingAmount: 135
        },
        {
          contractFundId: 'CM27-KS0200',
          productCode: 'OTR',
          sheetSupplierCode: 'KS200',
          hotelName: 'Other Resort 200',
          category: 'commit',
          unit: 'Đêm',
          commitAmount: 100,
          soldAmount: 30,
          remainingAmount: 70
        }
      ],
      monthlyRows: [],
      milestones: []
    },
    'ops_order_index/pilot_manifest': {
      dataEnv: 'pilot',
      shards: ['pilot_m_202701_p1', 'pilot_m_202702_p1']
    },
    'ops_order_index/pilot_m_202701_p1': {
      entries: {
        // Pre-cutoff order (booked 2026-12-20) -> MUST be excluded from double-counting once opening applies!
        TIMESBK1900: {
          c: 'TIMESBK1900',
          t: 'B',
          st: 'confirmed',
          sc: 'KS153',
          cd: 'CONF-PRE',
          ci: '2027-01-10',
          co: '2027-01-15',
          rm: 1,
          bd: '2026-12-20',
          u: 1797757500000
        }
      }
    },
    'ops_order_index/pilot_m_202702_p1': {
      entries: {
        // Post-cutoff order (booked 2027-01-10) -> 10 nights (2 rooms x 5 nights) adds on top of opening 55 = 65!
        TIMESBK2100: {
          c: 'TIMESBK2100',
          t: 'B',
          st: 'confirmed',
          sc: 'KS153',
          cd: 'CONF-POST',
          ci: '2027-02-01',
          co: '2027-02-06',
          rm: 2,
          bd: '2027-01-10',
          u: 1799571900000
        }
      }
    }
  });

  const founderJwt = await mock.mintJwt({ email: founderEmail, isSuperAdmin: true });
  const productJwt = await mock.mintJwt({ email: productEmail });
  const ktthJwt = await mock.mintJwt({ email: ktthEmail });
  const salesJwt = await mock.mintJwt({ email: salesEmail });
  const taxJwt = await mock.mintJwt({ email: taxEmail });
  const paymentJwt = await mock.mintJwt({ email: paymentEmail });

  const basePayload = {
    action: 'save_commit_2027_opening_manual',
    contractFundId: 'CM27-KS0153',
    productCode: 'PRC',
    supplierCode: 'KS153',
    supplierName: 'Prince Resort Phan Thiet',
    unit: 'Đêm',
    openingValue: 40,
    monthlyOpening: { T1: 15, T2: 25 },
    note: 'Chốt số dư 2026 lần 1',
    dataEnv: 'pilot'
  };

  // 1) Unauthorized roles -> 403
  for (const [label, jwt] of [['Sales', salesJwt], ['Tax Accountant', taxJwt], ['Payment Accountant', paymentJwt]]) {
    const rDeny = await callSuppliersApi(opsSuppliers, mock, jwt, basePayload);
    assert.equal(rDeny.status, 403, `${label} must get 403`);
    assert.equal(rDeny.data.error, 'COMMIT_2027_OPENING_FORBIDDEN');
  }

  // Read-only persona (preview mode) -> 403 PERSONA_PREVIEW_READ_ONLY
  const rReadOnly = await callSuppliersApi(opsSuppliers, mock, founderJwt, basePayload, {
    extraHeaders: { 'X-TT-Pilot-Persona': 'accountant', 'X-TT-Pilot-Test-Mode': 'preview' }
  });
  assert.equal(rReadOnly.status, 403);
  assert.equal(rReadOnly.data.error, 'PERSONA_PREVIEW_READ_ONLY');

  // 2) Validation: negative / non-numeric -> 400
  const rNeg = await callSuppliersApi(opsSuppliers, mock, founderJwt, { ...basePayload, openingValue: -1 });
  assert.equal(rNeg.status, 400);
  assert.equal(rNeg.data.error, 'INVALID_OPENING_VALUE');

  const rEmpty = await callSuppliersApi(opsSuppliers, mock, founderJwt, { ...basePayload, openingValue: '' });
  assert.equal(rEmpty.status, 400);
  assert.equal(rEmpty.data.error, 'INVALID_OPENING_VALUE');

  // 3) Product saves initial manual opening (200)
  const writeCountBefore = mock.commitWriteLog.length;
  const rProd = await callSuppliersApi(opsSuppliers, mock, productJwt, basePayload);
  assert.equal(rProd.status, 200);
  assert.equal(rProd.data.ok, true);
  assert.equal(rProd.data.manualOverride, true);
  assert.equal(rProd.data.openingValue, 40);
  assert.equal(rProd.data.writesOrders, false);
  assert.equal(rProd.data.writesCashflow, false);
  assert.equal(rProd.data.writesCommission, false);
  assert.equal(rProd.data.writesKpi, false);

  // Assert ZERO writes outside ops_commit_opening_2027 and ops_audit_logs!
  const newWrites1 = mock.commitWriteLog.slice(writeCountBefore);
  assert.ok(newWrites1.length >= 2, 'must write opening doc + audit log');
  for (const w of newWrites1) {
    assert.ok(
      w.collection === 'ops_commit_opening_2027' || w.collection === 'ops_audit_logs',
      `Unexpected write to collection: ${w.collection}`
    );
  }

  // 4) General Accountant (NV005) updates openingValue to 50 omitting monthlyOpening -> preserves monthlyOpening!
  const rKtth = await callSuppliersApi(opsSuppliers, mock, ktthJwt, {
    action: 'save_commit_2027_opening_manual',
    contractFundId: 'CM27-KS0153',
    productCode: 'PRC',
    supplierCode: 'KS153',
    unit: 'Đêm',
    openingValue: 50,
    note: 'KTTH điều chỉnh',
    dataEnv: 'pilot'
  });
  assert.equal(rKtth.status, 200);
  assert.equal(rKtth.data.openingValue, 50);
  assert.deepEqual(rKtth.data.opening.monthlyOpening, { T1: 15, T2: 25 });

  // 5) Founder updates openingValue to 55 omitting monthlyOpening -> preserves monthlyOpening & logs before/after!
  const rFounderSave = await callSuppliersApi(opsSuppliers, mock, founderJwt, {
    action: 'save_commit_2027_opening_manual',
    contractFundId: 'CM27-KS0153',
    productCode: 'PRC',
    supplierCode: 'KS153',
    unit: 'Đêm',
    openingValue: 55,
    note: 'Founder chốt cuối',
    dataEnv: 'pilot'
  });
  assert.equal(rFounderSave.status, 200);
  assert.equal(rFounderSave.data.opening.openingValue, 55);
  assert.equal(rFounderSave.data.opening.manualOverride, true);
  assert.equal(rFounderSave.data.opening.manualUpdatedBy, founderEmail);
  assert.equal(rFounderSave.data.opening.manualUpdatedByName, 'Mrs. Linh Founder');
  assert.ok(rFounderSave.data.opening.manualUpdatedAt);
  assert.deepEqual(rFounderSave.data.opening.monthlyOpening, { T1: 15, T2: 25 });

  // Check audit log before/after snapshot
  const manualAudits = mock.commitWriteLog
    .filter((w) => w.collection === 'ops_audit_logs' && w.doc?.action === 'save_commit_2027_opening_manual')
    .map((w) => w.doc);
  assert.equal(manualAudits.length, 3);
  const lastAudit = manualAudits[manualAudits.length - 1];
  const lastDetail = JSON.parse(lastAudit.detailJson);
  assert.equal(lastDetail.before.openingValue, 50);
  assert.equal(lastDetail.after.openingValue, 55);
  assert.equal(lastDetail.after.manualOverride, true);

  // 6) import_commit_2027_opening_snapshot MUST SKIP overwriting manualOverride: true!
  const rImport = await callSuppliersApi(opsSuppliers, mock, ktthJwt, {
    action: 'import_commit_2027_opening_snapshot',
    dataEnv: 'pilot',
    rows: [
      ['Mã HĐ', 'Mã NCC', 'Tên NCC', 'Nhóm', 'ĐVT', 'Mục tiêu 2027', 'Số đầu kỳ', 'Trạng thái', 'Ngày chốt', 'Ghi chú'],
      ['CM27-KS0153', 'KS153', 'Prince Resort Phan Thiet', 'Commit', 'Đêm', 200, 12, 'Đã chốt', '2026-12-31', 'Sheet cũ'],
      ['CM27-KS0200', 'KS200', 'Other Resort 200', 'Commit', 'Đêm', 100, 30, 'Đã chốt', '2026-12-31', 'Sheet mới']
    ]
  });
  assert.equal(rImport.status, 200);
  assert.equal(rImport.data.ok, true);
  assert.equal(rImport.data.createdCount, 1);
  assert.equal(rImport.data.updatedCount, 0);
  assert.equal(rImport.data.skippedManualOverrides.length, 1);
  assert.equal(rImport.data.skippedManualOverrides[0].contractFundId, 'CM27-KS0153');
  assert.equal(rImport.data.skippedManualOverrides[0].existingOpeningValue, 55);
  assert.equal(rImport.data.skippedManualOverrides[0].sheetOpeningValue, 12);
  assert.equal(mock.store.get('ops_commit_opening_2027/pilot__CM27-KS0153').openingValue, 55);
  assert.equal(mock.store.get('ops_commit_opening_2027/pilot__CM27-KS0153').manualOverride, true);
  assert.equal(mock.store.get('ops_commit_opening_2027/pilot__CM27-KS0200').openingValue, 30);

  // 7) get_commit_2027_board loads ops_commit_opening_2027 and applies unified opening formula!
  const rBoard = await callSuppliersApi(opsSuppliers, mock, founderJwt, {
    action: 'get_commit_2027_board',
    dataEnv: 'pilot',
    skipReadThrough: true
  });
  assert.equal(rBoard.status, 200);
  assert.equal(rBoard.data.canEditOpening2026, true);
  assert.equal(rBoard.data.opening2026Count, 2);

  const princeRow = rBoard.data.rows.find((r) => r.contractFundId === 'CM27-KS0153');
  assert.ok(princeRow, 'Prince row must exist');
  assert.equal(princeRow.openingApplied, true);
  assert.equal(princeRow.verifiedOpeningValue, 55);
  assert.equal(princeRow.opening2026Value, 55);
  assert.equal(princeRow.openingManualOverride, true);
  assert.equal(princeRow.preCutoffExcludedOrdersCount, 1);
  assert.equal(princeRow.eligibleNewWebSold, 10);
  // webSold = 55 (opening 2026) + 10 (eligible new 2027) = 65!
  assert.equal(princeRow.webSold, 65);
  assert.equal(princeRow.remainingWeb, 135);

  const otherRow = rBoard.data.rows.find((r) => r.contractFundId === 'CM27-KS0200');
  assert.ok(otherRow, 'Other row must exist');
  assert.equal(otherRow.openingApplied, true);
  assert.equal(otherRow.opening2026Value, 30);
  assert.equal(otherRow.openingManualOverride, false);
  assert.equal(otherRow.webSold, 30);

  // Confirm canEditOpening2026 is false for Tax Accountant
  const rTaxBoard = await callSuppliersApi(opsSuppliers, mock, taxJwt, {
    action: 'get_commit_2027_board',
    dataEnv: 'pilot',
    skipReadThrough: true
  });
  assert.equal(rTaxBoard.status, 200);
  assert.equal(rTaxBoard.data.canEditOpening2026, false);
});

/* ============================================================================
 * T3 (Item #11c): sync_email_ncc_from_sheet reconciles ONLY the 2 renamed Azerai hotels
 *                 updating hotelName + fullHotelName even when ops_suppliers already has new names
 * ============================================================================ */
test('T3 (Item #11c): sync_email_ncc_from_sheet reconciles ONLY the 2 Azerai hotels (hotelName + fullHotelName) even when ops_suppliers already holds new names, leaving all other hotels untouched', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  const vaultKey = 'vault_live_v61198';
  const founderEmail = 'founder@timestravel.vn';

  // Real CTV portal_vault schema uses `hotelName` and `fullHotelName` (NO `.name` field!)
  const initialIndexItems = [
    {
      id: 'fac_azerai_kega',
      gid: '101',
      supplierCode: 'KS0021',
      hotelName: 'AZERAI KE GA BAY 5*',
      fullHotelName: 'AZERAI KE GA BAY 5*',
      region: 'Bình Thuận',
      minPrice: 4500000,
      sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_kega/edit#gid=101',
      prices: [{ room: 'Deluxe Suite', ctvPrice: 4500000 }],
      history: [{ at: '2026-06-01', note: 'Giá mùa hè' }]
    },
    {
      id: 'fac_azerai_hue',
      gid: '202',
      supplierCode: 'KS0022',
      hotelName: 'AZERAI LA RESIDENCE HUE',
      fullHotelName: 'AZERAI LA RESIDENCE HUE',
      region: 'Huế',
      minPrice: 3800000,
      sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_hue/edit#gid=202',
      prices: [{ room: 'Superior River View', ctvPrice: 3800000 }],
      history: [{ at: '2026-07-01', note: 'Hợp đồng 2026' }]
    },
    {
      id: 'fac_other_hotel',
      gid: '303',
      supplierCode: 'KS0099',
      hotelName: 'INTERCONTINENTAL DANANG',
      fullHotelName: 'INTERCONTINENTAL DANANG SUN PENINSULA RESORT',
      region: 'Đà Nẵng',
      minPrice: 9900000
    },
    {
      id: 'fac_custom_ctv',
      gid: '404',
      supplierCode: 'KS0088',
      hotelName: 'Custom CTV Display Name',
      fullHotelName: 'Custom CTV Display Name 5*',
      region: 'Phú Quốc',
      minPrice: 3200000
    }
  ];

  const initialKegaProduct = {
    id: 'fac_azerai_kega',
    facilityId: 'fac_azerai_kega',
    supplierCode: 'KS0021',
    gid: '101',
    hotelName: 'AZERAI KE GA BAY 5*',
    fullHotelName: 'AZERAI KE GA BAY 5*',
    sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_kega/edit#gid=101',
    prices: [{ room: 'Deluxe Suite', ctvPrice: 4500000 }],
    periods: [{ from: '2027-01-01', to: '2027-12-31' }],
    history: [{ at: '2026-06-01', price: 4200000 }]
  };

  const initialHueProduct = {
    id: 'fac_azerai_hue',
    facilityId: 'fac_azerai_hue',
    supplierCode: 'KS0022',
    gid: '202',
    hotelName: 'AZERAI LA RESIDENCE HUE',
    fullHotelName: 'AZERAI LA RESIDENCE HUE',
    sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_hue/edit#gid=202',
    prices: [{ room: 'Superior River View', ctvPrice: 3800000 }],
    periods: [{ from: '2027-01-01', to: '2027-12-31' }],
    history: [{ at: '2026-07-01', price: 3600000 }]
  };

  const initialOtherProduct = {
    id: 'fac_other_hotel',
    supplierCode: 'KS0099',
    gid: '303',
    hotelName: 'INTERCONTINENTAL DANANG',
    fullHotelName: 'INTERCONTINENTAL DANANG SUN PENINSULA RESORT',
    prices: [{ room: 'Resort Classic', ctvPrice: 9900000 }]
  };

  const initialCustomProduct = {
    id: 'fac_custom_ctv',
    supplierCode: 'KS0088',
    gid: '404',
    hotelName: 'Custom CTV Display Name',
    fullHotelName: 'Custom CTV Display Name 5*',
    prices: [{ room: 'Garden Villa', ctvPrice: 3200000 }]
  };

  const mock = createMockFirestoreEnv(
    edgeAuth,
    {
      'ops_system_config/default': { activeDataEnv: 'live' },
      [`portal_admins/${founderEmail}`]: {
        email: founderEmail,
        staffId: 'NV001',
        name: 'Founder',
        staffRole: 'founder',
        isSuperAdmin: true,
        active: true
      },
      // ops_suppliers ALREADY holds the new names (so `updates.length === 0` during sheet sync!)
      'ops_suppliers/KS0021': {
        supplierCode: 'KS0021',
        facilityId: 'fac_azerai_kega',
        name: 'Ke Ga Bay Resort & Spa',
        supplierName: 'Ke Ga Bay Resort & Spa',
        previousNames: ['AZERAI KE GA BAY 5*'],
        bookingEmail: 'res@kegabay.vn',
        bookingCc: '',
        bookingCcText: '',
        bookingCcEmails: [],
        emailVerified: true,
        emailVerifiedStatus: 'Đã xác minh',
        active: true
      },
      'ops_suppliers/KS0022': {
        supplierCode: 'KS0022',
        facilityId: 'fac_azerai_hue',
        name: 'La Residence Hotel & Spa',
        supplierName: 'La Residence Hotel & Spa',
        // Intentionally NO previousNames field to verify known Azerai rebrand transition matching!
        bookingEmail: 'res@laresidence.vn',
        bookingCc: '',
        bookingCcText: '',
        bookingCcEmails: [],
        emailVerified: true,
        emailVerifiedStatus: 'Đã xác minh',
        active: true
      },
      'ops_suppliers/KS0099': {
        supplierCode: 'KS0099',
        facilityId: 'fac_other_hotel',
        name: 'InterContinental Danang Sun Peninsula',
        supplierName: 'InterContinental Danang Sun Peninsula',
        bookingEmail: 'res@icdn.vn',
        bookingCc: '',
        bookingCcText: '',
        bookingCcEmails: [],
        emailVerified: true,
        emailVerifiedStatus: 'Đã xác minh',
        active: true
      },
      // Has previousNames, but portal_vault does NOT carry the old name -> MUST NOT be overwritten!
      'ops_suppliers/KS0088': {
        supplierCode: 'KS0088',
        facilityId: 'fac_custom_ctv',
        name: 'Renamed Internal Name Only',
        supplierName: 'Renamed Internal Name Only',
        previousNames: ['Completely Different Old Name'],
        bookingEmail: 'res@custom.vn',
        bookingCc: '',
        bookingCcText: '',
        bookingCcEmails: [],
        emailVerified: true,
        emailVerifiedStatus: 'Đã xác minh',
        active: true
      },
      [`portal_vault/${vaultKey}/meta/index`]: {
        itemsJson: JSON.stringify(initialIndexItems),
        revision: '2026-12-01T00:00:00Z'
      },
      [`portal_vault/${vaultKey}/meta/stamp`]: {
        revision: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z'
      },
      [`portal_vault/${vaultKey}/hotels/fac_azerai_kega`]: {
        productJson: JSON.stringify(initialKegaProduct),
        revision: '2026-12-01T00:00:00Z'
      },
      [`portal_vault/${vaultKey}/hotels/fac_azerai_hue`]: {
        productJson: JSON.stringify(initialHueProduct),
        revision: '2026-12-01T00:00:00Z'
      },
      [`portal_vault/${vaultKey}/hotels/fac_other_hotel`]: {
        productJson: JSON.stringify(initialOtherProduct),
        revision: '2026-12-01T00:00:00Z'
      },
      [`portal_vault/${vaultKey}/hotels/fac_custom_ctv`]: {
        productJson: JSON.stringify(initialCustomProduct),
        revision: '2026-12-01T00:00:00Z'
      }
    },
    { CTV_VAULT_KEY: vaultKey }
  );

  const deletedCacheKeys = [];
  const mockEdgeCache = {
    async delete(req) {
      deletedCacheKeys.push(String(req?.url || req));
      return true;
    }
  };

  const founderJwt = await mock.mintJwt({ email: founderEmail, isSuperAdmin: true });

  // Sync with sheet rows that ALREADY match ops_suppliers -> updatedCount === 0, renamedCount === 0,
  // yet portal_vault MUST still reconcile ONLY the 2 Azerai hotels!
  const res1 = await callSuppliersApi(
    opsSuppliers,
    mock,
    founderJwt,
    {
      action: 'sync_email_ncc_from_sheet',
      emailNccValues: [
        ['Mã NCC', 'Tên cơ sở', '', '', 'Email đặt phòng', 'CC', 'Trạng thái', 'ID TTKS', 'ID Web'],
        ['KS0021', 'Ke Ga Bay Resort & Spa', '', '', 'res@kegabay.vn', '', 'Đã xác minh', '', 'fac_azerai_kega'],
        ['KS0022', 'La Residence Hotel & Spa', '', '', 'res@laresidence.vn', '', 'Đã xác minh', '', 'fac_azerai_hue'],
        ['KS0099', 'InterContinental Danang Sun Peninsula', '', '', 'res@icdn.vn', '', 'Đã xác minh', '', 'fac_other_hotel']
      ]
    },
    { edgeCache: mockEdgeCache }
  );

  assert.equal(res1.status, 200);
  assert.equal(res1.data.ok, true);
  assert.equal(res1.data.updatedCount, 0, 'ops_suppliers already had new names');
  assert.equal(res1.data.renamedCount, 0);
  assert.equal(res1.data.portalVaultUpdatedIndexCount, 2);
  assert.equal(res1.data.portalVaultUpdatedHotels, 2);
  assert.deepEqual(res1.data.portalVaultUpdatedHotelIds.slice().sort(), ['fac_azerai_hue', 'fac_azerai_kega']);
  assert.equal(res1.data.portalVaultSkippedReason, '');
  assert.ok(Number(res1.data.portalVaultSync.edgeEpoch) > 0, 'catalog_edge_epoch:v1 must be bumped');
  assert.equal(mock.kvStore.get('catalog_edge_epoch:v1'), res1.data.portalVaultSync.edgeEpoch);
  assert.ok(deletedCacheKeys.length > 0, 'public edge caches must be invalidated');

  // Verify meta/index: ONLY the 2 Azerai hotels updated (hotelName + fullHotelName), all fields preserved
  const updatedIdx = JSON.parse(mock.store.get(`portal_vault/${vaultKey}/meta/index`).itemsJson);
  assert.equal(updatedIdx.length, 4);

  assert.equal(updatedIdx[0].hotelName, 'Ke Ga Bay Resort & Spa');
  assert.equal(updatedIdx[0].fullHotelName, 'Ke Ga Bay Resort & Spa');
  assert.equal(updatedIdx[0].id, 'fac_azerai_kega');
  assert.equal(updatedIdx[0].gid, '101');
  assert.equal(updatedIdx[0].supplierCode, 'KS0021');
  assert.equal(updatedIdx[0].sheetUrl, initialIndexItems[0].sheetUrl);
  assert.deepEqual(updatedIdx[0].prices, initialIndexItems[0].prices);
  assert.deepEqual(updatedIdx[0].history, initialIndexItems[0].history);

  assert.equal(updatedIdx[1].hotelName, 'La Residence Hotel & Spa');
  assert.equal(updatedIdx[1].fullHotelName, 'La Residence Hotel & Spa');
  assert.equal(updatedIdx[1].id, 'fac_azerai_hue');
  assert.equal(updatedIdx[1].gid, '202');
  assert.equal(updatedIdx[1].supplierCode, 'KS0022');
  assert.equal(updatedIdx[1].sheetUrl, initialIndexItems[1].sheetUrl);
  assert.deepEqual(updatedIdx[1].prices, initialIndexItems[1].prices);
  assert.deepEqual(updatedIdx[1].history, initialIndexItems[1].history);

  // Unrelated hotels MUST remain 100% untouched!
  assert.deepEqual(updatedIdx[2], initialIndexItems[2]);
  assert.deepEqual(updatedIdx[3], initialIndexItems[3]);

  // Verify hotels/{id} productJson
  const updatedKega = JSON.parse(mock.store.get(`portal_vault/${vaultKey}/hotels/fac_azerai_kega`).productJson);
  assert.equal(updatedKega.hotelName, 'Ke Ga Bay Resort & Spa');
  assert.equal(updatedKega.fullHotelName, 'Ke Ga Bay Resort & Spa');
  assert.equal(updatedKega.id, 'fac_azerai_kega');
  assert.equal(updatedKega.gid, '101');
  assert.equal(updatedKega.supplierCode, 'KS0021');
  assert.equal(updatedKega.sheetUrl, initialKegaProduct.sheetUrl);
  assert.deepEqual(updatedKega.prices, initialKegaProduct.prices);
  assert.deepEqual(updatedKega.periods, initialKegaProduct.periods);
  assert.deepEqual(updatedKega.history, initialKegaProduct.history);

  const updatedHue = JSON.parse(mock.store.get(`portal_vault/${vaultKey}/hotels/fac_azerai_hue`).productJson);
  assert.equal(updatedHue.hotelName, 'La Residence Hotel & Spa');
  assert.equal(updatedHue.fullHotelName, 'La Residence Hotel & Spa');
  assert.equal(updatedHue.gid, '202');
  assert.deepEqual(updatedHue.prices, initialHueProduct.prices);
  assert.deepEqual(updatedHue.periods, initialHueProduct.periods);
  assert.deepEqual(updatedHue.history, initialHueProduct.history);

  // Unrelated hotel docs were NEVER rewritten (revision unchanged)
  assert.equal(mock.store.get(`portal_vault/${vaultKey}/hotels/fac_other_hotel`).revision, '2026-12-01T00:00:00Z');
  assert.equal(mock.store.get(`portal_vault/${vaultKey}/hotels/fac_custom_ctv`).revision, '2026-12-01T00:00:00Z');

  // Re-run backfill mode -> idempotent 0 writes!
  const writesBeforeReplay = mock.commitWriteLog.length;
  const resReplay = await callSuppliersApi(
    opsSuppliers,
    mock,
    founderJwt,
    {
      action: 'sync_email_ncc_from_sheet',
      backfillPortalVaultRenamed: true,
      skipSheetRead: true
    },
    { edgeCache: mockEdgeCache }
  );
  assert.equal(resReplay.status, 200);
  assert.equal(resReplay.data.portalVaultUpdatedIndexCount, 0);
  assert.equal(resReplay.data.portalVaultUpdatedHotels, 0);
  assert.equal(resReplay.data.portalVaultSkippedReason, 'NO_MATCHING_VAULT_CHANGES');
  assert.equal(mock.commitWriteLog.length, writesBeforeReplay, 'idempotent replay must do 0 Firestore writes');
});
