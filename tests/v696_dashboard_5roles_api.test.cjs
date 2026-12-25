/**
 * Times Travel CTV v6.9.6 — Wave 1 (`worker-dash-api`) RS256 API Test Suite
 * Verifies `role_dashboard_v696` in `functions/api/ops-reports.js` (`T23-M01` + `[1.1]` + `[1.2]`):
 *   TC01: Role-gated Firestore reads & subrequest budget (`<= 25` for all 6 roles + Pilot Persona parity)
 *   TC02: [1.1] Sales actual fully-collected Revenue & Profit ranks (branch + company) + 100% zero-peer-leak lock
 *   TC03: [1.2] NV006 Tax Accountant — 0 fake invoices when DB empty + accurate real counts + 0 forbidden keys
 *   TC04: NV007 Payment Accountant — COD due buckets, priorities, cashflow, 4 fund sources, supplier funds + 0 forbidden keys
 *   TC05: NV005 General Accountant — financialOverview, costAndProfit, debts (director book separate), periodEndTasks
 *   TC06: Founder & Manager — 12-month trend T1..T12, 5 branch units, calendar, topSales/topCustomers sort, filters & Manager branch lock
 *   TC07: Legacy 3-role 403 guards preserved + Zero Unicode Emoji / Zero External CDN hygiene
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

async function importEsm(...segments) {
  return import(pathToFileURL(path.join(ROOT, ...segments)).href);
}

function makeRsa(kid = 'kid-v696-dash-api') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function mintJwt(pem, kid, { uid = 'u1', email = 'user@timestravel.vn', isSuperAdmin = false } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const payload = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    isSuperAdmin,
    iat: now - 10,
    exp: now + 3600
  }));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput), pem);
  return `${signingInput}.${b64url(sig)}`;
}

function makeReq(url, jwt, bodyObj, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      ...extraHeaders
    },
    body: JSON.stringify(bodyObj)
  });
}

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v696-dash-api-secret'
  };
}

function makeTrackedMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const firestoreCalls = [];
  const projectPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  function toFsDoc(relPath, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: projectPrefix + relPath,
      fields,
      updateTime: '2026-12-26T00:00:00Z'
    };
  }

  function setDoc(relPath, obj) {
    docs.set(relPath, JSON.parse(JSON.stringify(obj)));
  }

  function listPrefix(col) {
    const out = [];
    const pfx = `${col}/`;
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(pfx) && !k.slice(pfx.length).includes('/')) {
        out.push(toFsDoc(k, v));
      }
    }
    return out;
  }

  function resetCallLog() {
    firestoreCalls.length = 0;
  }

  function getAccessedCollections() {
    const cols = new Set();
    for (const entry of firestoreCalls) {
      for (const c of entry.collections) cols.add(c);
    }
    return cols;
  }

  async function fetcher(input, init = {}) {
    const u = typeof input === 'string' ? input : String(input?.url || '');
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken@system.gserviceaccount.com') || u.includes('jwk')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v696', expires_in: 3600 }), { status: 200 });
    }

    if (u.endsWith(':batchGet') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      const names = Array.isArray(body.documents) ? body.documents : [];
      const cols = new Set();
      const docIds = [];
      const rows = names.map((name) => {
        const rel = name.startsWith(projectPrefix) ? name.slice(projectPrefix.length) : name;
        const [col, id] = rel.split('/');
        if (col) cols.add(col);
        if (id) docIds.push(id);
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
        return { missing: name };
      });
      firestoreCalls.push({ op: 'batchGet', url: u, collections: Array.from(cols), docIds });
      return new Response(JSON.stringify(rows), { status: 200 });
    }

    const idx = u.indexOf('/documents/');
    if (idx >= 0) {
      const pathAndQs = u.slice(idx + '/documents/'.length);
      const [rawPath] = pathAndQs.split('?');
      const rel = decodeURIComponent(rawPath);
      const [col, id] = rel.split('/');
      firestoreCalls.push({ op: id ? `${method}:doc` : `${method}:list`, url: u, collections: col ? [col] : [], docIds: id ? [id] : [] });
      if (method === 'GET') {
        if (!rel.includes('/')) {
          return new Response(JSON.stringify({ documents: listPrefix(rel) }), { status: 200 });
        }
        if (docs.has(rel)) {
          return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
    }

    return new Response(JSON.stringify({ error: 'UNHANDLED_MOCK_URL', url: u }), { status: 404 });
  }

  return { docs, setDoc, fetcher, firestoreCalls, resetCallLog, getAccessedCollections };
}

function collectAllKeysDeep(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectAllKeysDeep(item, out);
    return out;
  }
  for (const [k, v] of Object.entries(node)) {
    out.add(k);
    if (v && typeof v === 'object') collectAllKeysDeep(v, out);
  }
  return out;
}

function seedOrderIndex(plat, opsSchema, dataEnv, orders = []) {
  const monthBuckets = new Map();
  const activeBuckets = new Map();
  for (let i = 0; i < 4; i += 1) activeBuckets.set(`${dataEnv}_active_${i}`, {});

  for (const ord of orders) {
    const code = String(ord.orderCode || '').toUpperCase();
    const booked = String(ord.bookedDate || '2026-12-10').slice(0, 10);
    const ymCompact = booked.slice(0, 7).replace('-', '');
    const shardId = `${dataEnv}_m_${ymCompact}_p1`;
    if (!monthBuckets.has(ymCompact)) monthBuckets.set(ymCompact, {});
    const encoded = opsSchema.encodeOrderIndexEntry(ord);
    // Preserve optional extended fields like codDueDate if provided on test order
    let stored = encoded;
    if (ord.codDueDate || ord.paymentDueDate || ord.supplierName || ord.fundAccountGroup || ord.hasCompanyBankReceipt !== undefined) {
      const parsed = JSON.parse(encoded);
      if (ord.codDueDate) parsed.codDueDate = ord.codDueDate;
      if (ord.paymentDueDate) parsed.paymentDueDate = ord.paymentDueDate;
      if (ord.supplierName) parsed.supplierName = ord.supplierName;
      if (ord.fundAccountGroup) parsed.fundAccountGroup = ord.fundAccountGroup;
      if (ord.hasCompanyBankReceipt !== undefined) parsed.hasCompanyBankReceipt = ord.hasCompanyBankReceipt;
      stored = JSON.stringify(parsed);
    }
    monthBuckets.get(ymCompact)[code] = stored;
    const bIdx = opsSchema.hashOrderCode(code);
    activeBuckets.get(`${dataEnv}_active_${bIdx}`)[code] = stored;
    plat.setDoc(`ops_order_index/${shardId}`, { shardId, dataEnv, ym: ymCompact, entries: monthBuckets.get(ymCompact) });
  }

  const monthParts = {};
  for (const [ymCompact, entries] of monthBuckets.entries()) {
    monthParts[ymCompact] = { activePart: 1, activeCount: Object.keys(entries).length, totalParts: 1 };
  }
  plat.setDoc(`ops_order_index/${dataEnv}_manifest`, {
    dataEnv,
    monthParts,
    totalOrders: orders.length
  });
  for (const [bId, entries] of activeBuckets.entries()) {
    plat.setDoc(`ops_order_index/${bId}`, { shardId: bId, dataEnv, entries });
  }
}

async function seedAllRoleActors(plat, pem, kid) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    financeLiveConfig: { notificationThresholds: { unassignedRequestMinutes: 30 } }
  });

  const users = [
    { email: 'book.timestravel@gmail.com', name: 'Super Admin', staffId: 'NV001', staffRole: 'super_admin', branchCode: 'HQ', isSuperAdmin: true },
    { email: 'founder@timestravel.vn', name: 'Mai Khanh Linh', staffId: 'NV002', staffRole: 'founder', branchCode: 'HQ' },
    { email: 'mgr.dn@timestravel.vn', name: 'Quan Ly Da Nang', staffId: 'NV003', staffRole: 'manager', branchCode: 'VPĐN', branch: 'Đà Nẵng' },
    { email: 'nv005@timestravel.vn', name: 'Ke Toan Tong Hop', staffId: 'NV005', staffRole: 'accountant_general', branchCode: 'HQ', permissions: { ops_finance: true, ops_commissions: true } },
    { email: 'nv006@timestravel.vn', name: 'Ke Toan Thue', staffId: 'NV006', staffRole: 'accountant_tax', branchCode: 'HQ', permissions: { ops_vat_only: true, col_BK: true } },
    { email: 'nv007@timestravel.vn', name: 'Ke Toan Thanh Toan', staffId: 'NV007', staffRole: 'accountant_payment', branchCode: 'HQ', permissions: { ops_payment_only: true, col_BL: true } },
    { email: 'salesa@timestravel.vn', name: 'Nguyễn Văn An', staffId: 'NV010', staffRole: 'sales', branchCode: 'VPĐN', branch: 'Đà Nẵng' },
    { email: 'salesb@timestravel.vn', name: 'Trần Thị Bình', staffId: 'NV011', staffRole: 'sales', branchCode: 'VPĐN', branch: 'Đà Nẵng' },
    { email: 'salesc@timestravel.vn', name: 'Lê Quốc Cường', staffId: 'NV012', staffRole: 'sales', branchCode: 'VPHN', branch: 'Hà Nội' }
  ];

  const jwts = {};
  for (const u of users) {
    plat.setDoc(`portal_admins/${u.email}`, {
      email: u.email,
      name: u.name,
      staffId: u.staffId,
      staffRole: u.staffRole,
      role: u.staffRole,
      branchCode: u.branchCode,
      branch: u.branch || u.branchCode,
      active: true,
      permissions: u.permissions || { ops_access: true, ops_orders: true }
    });
    plat.setDoc(`ops_staff_profiles/${u.staffId}`, {
      staffId: u.staffId,
      fullName: u.name,
      email: u.email,
      staffRole: u.staffRole,
      branchCode: u.branchCode,
      active: true
    });
    jwts[u.staffId] = await mintJwt(pem, kid, {
      uid: `uid_${u.staffId}`,
      email: u.email,
      isSuperAdmin: u.isSuperAdmin === true
    });
  }
  return jwts;
}

const FIXED_NOW_MS = Date.parse('2026-12-26T04:00:00Z'); // 2026-12-26 11:00 VN

test('v6.9.6 [TC01] Role-gated Firestore reads & subrequest budget <= 25 across all 6 roles + Pilot Persona', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const repMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeTrackedMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedAllRoleActors(plat, pem, kid);

  seedOrderIndex(plat, opsSchema, 'pilot', [
    {
      orderCode: 'TIMESBK10126',
      status: 'confirmed',
      bookedDate: '2026-12-10',
      checkIn: '2026-12-20',
      checkOut: '2026-12-22',
      branchCode: 'VPĐN',
      salesEmail: 'salesa@timestravel.vn',
      salesName: 'Nguyễn Văn An',
      salesStaffId: 'NV010',
      guestRepName: 'Khách An',
      totalReceivable: 20000000,
      actualReceived: 20000000,
      totalPayable: 15000000,
      actualPaid: 10000000,
      netMissingCount: 0
    }
  ]);

  const roleCalls = [
    { roleKey: 'founder', jwt: jwts.NV002, forbiddenCols: ['ops_commissions', 'ops_invoice_requests', 'ops_orders'] },
    { roleKey: 'manager', jwt: jwts.NV003, forbiddenCols: ['ops_commissions', 'ops_invoice_requests', 'ops_orders'] },
    { roleKey: 'accountant_general', jwt: jwts.NV005, forbiddenCols: ['ops_commissions', 'ops_invoice_requests', 'ops_orders'] },
    {
      roleKey: 'accountant_tax',
      jwt: jwts.NV006,
      allowedDataCols: ['ops_order_index', 'ops_invoice_requests'],
      forbiddenCols: ['ops_vouchers_cash', 'ops_commissions', 'ops_fund_ledgers', 'ops_supplier_commits', 'ops_bank_transactions', 'ops_kpi_targets', 'ops_orders', 'ops_staff_profiles']
    },
    {
      roleKey: 'accountant_payment',
      jwt: jwts.NV007,
      allowedDataCols: ['ops_order_index', 'ops_vouchers_cash', 'ops_fund_ledgers', 'ops_supplier_commits'],
      forbiddenCols: ['ops_commissions', 'ops_invoice_requests', 'ops_kpi_targets', 'ops_bank_transactions', 'ops_orders', 'ops_staff_profiles']
    },
    {
      roleKey: 'sales',
      jwt: jwts.NV010,
      forbiddenCols: ['ops_vouchers_cash', 'ops_commissions', 'ops_fund_ledgers', 'ops_supplier_commits', 'ops_bank_transactions', 'ops_invoice_requests', 'ops_orders']
    }
  ];

  for (const rc of roleCalls) {
    plat.resetCallLog();
    const res = await repMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reports', rc.jwt, {
        action: 'role_dashboard_v696',
        ym: '2026-12',
        nowMs: FIXED_NOW_MS
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 200, `${rc.roleKey} must return 200`);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.roleKey, rc.roleKey);
    assert.equal(data.subrequestsUsed, plat.firestoreCalls.length, `${rc.roleKey} subrequestsUsed must match actual Firestore reads`);
    assert.ok(data.subrequestsUsed <= 25, `${rc.roleKey} subrequestsUsed=${data.subrequestsUsed} must be <= 25`);

    const cols = plat.getAccessedCollections();
    for (const forbidden of rc.forbiddenCols) {
      assert.equal(cols.has(forbidden), false, `${rc.roleKey} must NOT read forbidden collection ${forbidden}`);
    }
    if (rc.roleKey === 'accountant_tax' || rc.roleKey === 'accountant_payment') {
      const touchedDirectorMeta = plat.firestoreCalls.some((c) => c.docIds.some((id) => id.includes('director_debt')));
      assert.equal(touchedDirectorMeta, false, `${rc.roleKey} must NEVER read director_debt_meta`);
    }
  }

  // Verify Pilot Persona switching on SuperAdmin resolves exact roleKey + enforces strict role reads
  for (const [persona, expectedRoleKey] of [
    ['accountant_tax', 'accountant_tax'],
    ['accountant_payment', 'accountant_payment'],
    ['accountant', 'accountant_general'],
    ['sales', 'sales'],
    ['manager', 'manager'],
    ['founder', 'founder']
  ]) {
    plat.resetCallLog();
    const res = await repMod.onRequestPost({
      request: makeReq(
        'https://ctv.timestravel.vn/api/ops-reports',
        jwts.NV001,
        { action: 'role_dashboard_v696', ym: '2026-12', nowMs: FIXED_NOW_MS },
        { 'X-TT-Pilot-Persona': persona }
      ),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 200, `Persona ${persona} must return 200`);
    const data = await res.json();
    assert.equal(data.roleKey, expectedRoleKey, `Persona ${persona} must resolve to ${expectedRoleKey}`);
    assert.ok(data.subrequestsUsed <= 25, `Persona ${persona} must stay <= 25 subrequests`);
  }
});

test('v6.9.6 [TC02] [1.1] Sales actual fully-collected Revenue & Profit ranks (separate, branch & company) + 100% zero-peer-leak lock', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const repMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeTrackedMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedAllRoleActors(plat, pem, kid);

  seedOrderIndex(plat, opsSchema, 'pilot', [
    // Sales A (NV010, VPĐN): A1 fully collected -> Realized Rev 20M, Realized Profit 6M
    {
      orderCode: 'TIMESBK_A1',
      status: 'completed',
      bookedDate: '2026-12-05',
      checkIn: '2026-12-15',
      checkOut: '2026-12-17',
      branchCode: 'VPĐN',
      salesEmail: 'salesa@timestravel.vn',
      salesName: 'Nguyễn Văn An',
      salesStaffId: 'NV010',
      guestRepName: 'Khách Riêng A1',
      ctvName: 'Đại lý An Phát',
      primarySupplierCodeRef: 'CONF-A1',
      totalReceivable: 20000000,
      actualReceived: 20000000,
      totalPayable: 14000000,
      netMissingCount: 0
    },
    // Sales A: A2 PARTIALLY collected (10M / 50M) -> Projected Profit 10M, Realized = 0 (MUST NOT count in rank!)
    {
      orderCode: 'TIMESBK_A2',
      status: 'waiting_supplier',
      bookedDate: '2026-12-08',
      checkIn: '2026-12-28',
      checkOut: '2026-12-30',
      branchCode: 'VPĐN',
      salesEmail: 'salesa@timestravel.vn',
      salesName: 'Nguyễn Văn An',
      salesStaffId: 'NV010',
      guestRepName: 'Khách Chưa Thu Đủ A2',
      ctvName: 'Đại lý An Phát',
      primarySupplierCodeRef: '',
      totalReceivable: 50000000,
      actualReceived: 10000000,
      totalPayable: 40000000,
      netMissingCount: 0
    },
    // Sales A: A3 MISSING NET (30M fully collected, netMissingCount: 1) -> MUST NOT count in realized rank or profit!
    {
      orderCode: 'TIMESBK_A3',
      status: 'confirmed',
      bookedDate: '2026-12-09',
      checkIn: '2026-12-18',
      checkOut: '2026-12-20',
      branchCode: 'VPĐN',
      salesEmail: 'salesa@timestravel.vn',
      salesName: 'Nguyễn Văn An',
      salesStaffId: 'NV010',
      guestRepName: 'Khách Thiếu NET A3',
      primarySupplierCodeRef: 'CONF-A3',
      totalReceivable: 30000000,
      actualReceived: 30000000,
      totalPayable: 0,
      netMissingCount: 1
    },
    // Sales A: A4 CANCELLED (100M) -> MUST be 100% excluded!
    {
      orderCode: 'TIMESBK_A4_CANCEL',
      status: 'cancelled',
      bookedDate: '2026-12-04',
      checkIn: '2026-12-12',
      checkOut: '2026-12-14',
      branchCode: 'VPĐN',
      salesEmail: 'salesa@timestravel.vn',
      salesName: 'Nguyễn Văn An',
      salesStaffId: 'NV010',
      guestRepName: 'Khách Đã Hủy',
      totalReceivable: 100000000,
      actualReceived: 100000000,
      totalPayable: 50000000,
      netMissingCount: 0
    },
    // Sales B (NV011, VPĐN): B1 fully collected -> Realized Rev 31,234,567 (#1 rev), Realized Profit 4,123,456 (#2 profit in branch)
    {
      orderCode: 'TIMESBK_B1',
      status: 'completed',
      bookedDate: '2026-12-06',
      checkIn: '2026-12-19',
      checkOut: '2026-12-21',
      branchCode: 'VPĐN',
      salesEmail: 'salesb@timestravel.vn',
      salesName: 'Trần Thị Bình',
      salesStaffId: 'NV011',
      guestRepName: 'Khách Đồng Nghiệp B1',
      ctvName: 'CTV Bí Mật B',
      totalReceivable: 31234567,
      actualReceived: 31234567,
      totalPayable: 27111111,
      netMissingCount: 0
    },
    // Sales C (NV012, VPHN): C1 fully collected -> Realized Rev 15,987,654 (#3 rev), Realized Profit 8,111,111 (#1 profit company)
    {
      orderCode: 'TIMESBK_C1',
      status: 'completed',
      bookedDate: '2026-12-07',
      checkIn: '2026-12-22',
      checkOut: '2026-12-24',
      branchCode: 'VPHN',
      salesEmail: 'salesc@timestravel.vn',
      salesName: 'Lê Quốc Cường',
      salesStaffId: 'NV012',
      guestRepName: 'Khách Đồng Nghiệp C1',
      ctvName: 'CTV Bí Mật C',
      totalReceivable: 15987654,
      actualReceived: 15987654,
      totalPayable: 7876543,
      netMissingCount: 0
    }
  ]);

  plat.setDoc('ops_kpi_targets/pilot_2026-12', {
    ym: '2026-12',
    targets: {
      NV010: { staffId: 'NV010', branchCode: 'VPĐN', kpiTargetVnd: 10000000 },
      NV011: { staffId: 'NV011', branchCode: 'VPĐN', kpiTargetVnd: 12345678 }
    }
  });

  plat.setDoc('ops_pilot_ctv_requests/YC_OPEN_1', {
    requestId: 'YC_OPEN_1',
    dataEnv: 'pilot',
    status: 'new',
    createdAt: '2026-12-26T02:00:00Z'
  });
  plat.setDoc('ops_pilot_ctv_requests/YC_CLAIMED_B', {
    requestId: 'YC_CLAIMED_B',
    dataEnv: 'pilot',
    status: 'claimed',
    claimedBySalesEmail: 'salesb@timestravel.vn',
    createdAt: '2026-12-26T02:00:00Z'
  });

  const res = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV010, {
      action: 'role_dashboard_v696',
      ym: '2026-12',
      nowMs: FIXED_NOW_MS
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const data = await res.json();

  assert.equal(data.roleKey, 'sales');
  assert.ok(data.subrequestsUsed <= 25);

  // Own results (A4 cancelled excluded, A3 missing NET excluded from profit, A2 unpaid excluded from realizedProfit)
  assert.deepEqual(data.selfResults, {
    revenue: 100000000,
    received: 60000000,
    remainingReceivable: 40000000,
    ordersCount: 3,
    projectedProfit: 16000000,
    realizedProfit: 6000000
  });

  // KPI Progress strictly for NV010
  assert.deepEqual(data.kpiProgress, {
    pct: 60,
    targetVnd: 10000000,
    actualVnd: 6000000,
    achieved: false
  });

  // Action queue
  assert.deepEqual(data.actionQueue, {
    unclaimedCtvRequests: 1,
    pendingCodeOrders: 1,
    missingNetOrders: 1
  });

  // [1.1] Separate realized revenue & realized profit ranks (unpaid A2 & missing-NET A3 excluded!)
  assert.deepEqual(data.myRanks, {
    branchRevenueRank: 2,
    companyRevenueRank: 2,
    branchProfitRank: 1,
    companyProfitRank: 2,
    basis: 'actual_fully_collected',
    totalBranchSales: 2,
    totalCompanySales: 3
  });

  // Departure calendar contains ONLY Sales A's 3 active orders
  assert.equal(data.departureCalendar.ym, '2026-12');
  const calCodes = data.departureCalendar.days.flatMap((d) => d.orderCodes);
  assert.deepEqual(calCodes.sort(), ['TIMESBK_A1', 'TIMESBK_A2', 'TIMESBK_A3']);

  // Top customers strictly Sales A's own customers
  assert.equal(data.myTopCustomers.length, 2);
  assert.equal(data.myTopCustomers[0].name, 'Đại lý An Phát');
  assert.equal(data.myTopCustomers[0].orderCount, 2);
  assert.equal(data.myTopCustomers[0].revenue, 70000000);

  // ABSOLUTE ZERO-PEER-LEAK SERIALIZATION AUDIT
  const serialized = JSON.stringify(data);
  for (const secretToken of [
    'topSales',
    'Trần Thị Bình',
    'Lê Quốc Cường',
    'salesb@timestravel.vn',
    'salesc@timestravel.vn',
    'NV011',
    'NV012',
    'TIMESBK_B1',
    'TIMESBK_C1',
    'CTV Bí Mật B',
    'CTV Bí Mật C',
    '31234567',
    '27111111',
    '4123456',
    '15987654',
    '7876543',
    '8111111',
    '12345678'
  ]) {
    assert.equal(serialized.includes(secretToken), false, `Sales payload MUST NOT leak peer token "${secretToken}"`);
  }
});

test('v6.9.6 [TC03] [1.2] NV006 Tax Accountant — 0 fake invoices when DB empty + accurate real counts + 0 forbidden fields anywhere', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const repMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeTrackedMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedAllRoleActors(plat, pem, kid);

  // Sub-case A: Orders exist in index (personal bank, NOT TK Công ty), ZERO docs in ops_invoice_requests -> strictly 0!
  seedOrderIndex(plat, opsSchema, 'pilot', [
    {
      orderCode: 'TIMESBK_TAX_1',
      status: 'confirmed',
      bookedDate: '2026-12-10',
      checkIn: '2026-12-15',
      checkOut: '2026-12-17',
      branchCode: 'VPĐN',
      totalReceivable: 18000000,
      actualReceived: 18000000,
      totalPayable: 12000000,
      actualPaid: 12000000,
      confirmedAccountMask: 2, // personal account, NOT company bank
      netMissingCount: 0
    }
  ]);

  const resEmpty = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV006, {
      action: 'role_dashboard_v696',
      ym: '2026-12',
      nowMs: FIXED_NOW_MS
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(resEmpty.status, 200);
  const dEmpty = await resEmpty.json();
  assert.equal(dEmpty.roleKey, 'accountant_tax');
  assert.deepEqual(dEmpty.invoiceOverview, {
    pendingVatRequests: 0,
    issuedInvoices: 0,
    missingSupplierInvoices: 0,
    receivedSupplierInvoices: 0,
    missingVatInfoOrders: 0,
    pendingDocChecks: 0,
    outputCoverageNumerator: 0,
    outputCoverageDenominator: 0
  });
  assert.deepEqual(dEmpty.actionQueue, {
    missingCustomerInfo: 0,
    reconcileSupplierInvoices: 0
  });

  // Sub-case B: Seed real invoice docs + 1 company-bank-paid unrequested order
  seedOrderIndex(plat, opsSchema, 'pilot', [
    {
      orderCode: 'TIMESBK_TAX_1',
      status: 'confirmed',
      bookedDate: '2026-12-10',
      checkIn: '2026-12-15',
      checkOut: '2026-12-17',
      branchCode: 'VPĐN',
      totalReceivable: 18000000,
      actualReceived: 18000000,
      totalPayable: 12000000,
      actualPaid: 12000000,
      confirmedAccountMask: 1,
      netMissingCount: 0
    },
    {
      orderCode: 'TIMESBK_TAX_2',
      status: 'confirmed',
      bookedDate: '2026-12-11',
      checkIn: '2026-12-18',
      checkOut: '2026-12-20',
      branchCode: 'VPHN',
      totalReceivable: 25000000,
      actualReceived: 25000000,
      totalPayable: 20000000,
      actualPaid: 15000000,
      confirmedAccountMask: 1,
      netMissingCount: 0
    },
    {
      orderCode: 'TIMESBK_TAX_3',
      status: 'confirmed',
      bookedDate: '2026-12-12',
      checkIn: '2026-12-21',
      checkOut: '2026-12-22',
      branchCode: 'HQ',
      totalReceivable: 12000000,
      actualReceived: 12000000,
      totalPayable: 9000000,
      actualPaid: 0,
      confirmedAccountMask: 1,
      netMissingCount: 0
    }
  ]);

  plat.setDoc('ops_invoice_requests/VAT-TIMESBK_TAX_1', {
    requestId: 'VAT-TIMESBK_TAX_1',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK_TAX_1',
    branchCode: 'VPĐN',
    status: 'issued',
    issuedDate: '2026-12-17',
    invoiceNumber: '0000123',
    taxCode: '0401234567',
    companyName: 'Công ty TNHH ABC',
    companyAddress: 'Đà Nẵng',
    buyerEmail: 'ketoan@abc.vn',
    fieldsComplete: true,
    verificationStatus: 'verified_gdt',
    inputInvoiceNumber: 'NCC-99881'
  });
  plat.setDoc('ops_invoice_requests/VAT-TIMESBK_TAX_2', {
    requestId: 'VAT-TIMESBK_TAX_2',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK_TAX_2',
    branchCode: 'VPHN',
    status: 'requested',
    requestedAt: '2026-12-18T03:00:00Z',
    taxCode: '0109998887',
    companyName: 'Công ty CP XYZ',
    companyAddress: '',
    buyerEmail: '',
    fieldsComplete: false,
    inputInvoiceStatus: 'missing'
  });

  plat.resetCallLog();
  const resReal = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV006, {
      action: 'role_dashboard_v696',
      ym: '2026-12',
      nowMs: FIXED_NOW_MS
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(resReal.status, 200);
  const dReal = await resReal.json();

  assert.deepEqual(dReal.invoiceOverview, {
    pendingVatRequests: 1,
    issuedInvoices: 1,
    missingSupplierInvoices: 1,
    receivedSupplierInvoices: 1,
    missingVatInfoOrders: 2, // TAX_2 incomplete fields + TAX_3 company bank receipt unrequested
    pendingDocChecks: 1,
    outputCoverageNumerator: 1,
    outputCoverageDenominator: 3
  });
  assert.deepEqual(dReal.actionQueue, {
    missingCustomerInfo: 2,
    reconcileSupplierInvoices: 1
  });

  // Strict forbidden key deep-scan & JSON serialization scan
  const taxForbidden = [
    'totalNet', 'netCost', 'projectedProfit', 'realizedProfit', 'orderProfit',
    'operatingExpense', 'commission', 'salesCommission', 'directorDebt',
    'topSales', 'totalPayable', 'actualPaid'
  ];
  const allKeys = collectAllKeysDeep(dReal);
  const taxJson = JSON.stringify(dReal);
  for (const fk of taxForbidden) {
    assert.equal(allKeys.has(fk), false, `NV006 payload MUST NEVER contain forbidden key "${fk}"`);
    assert.equal(taxJson.includes(fk), false, `NV006 serialized JSON MUST NEVER contain "${fk}"`);
  }
});

test('v6.9.6 [TC04] NV007 Payment Accountant — COD priorities, actual cashflow, 4 fund sources, supplier funds & 0 forbidden fields', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const repMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeTrackedMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedAllRoleActors(plat, pem, kid);

  seedOrderIndex(plat, opsSchema, 'pilot', [
    // Overdue (2026-12-23 < 2026-12-26): remaining 10M
    {
      orderCode: 'TIMESBK_P1',
      status: 'confirmed',
      bookedDate: '2026-12-01',
      checkIn: '2026-12-23',
      codDueDate: '2026-12-23',
      supplierName: 'Furama Resort Đà Nẵng',
      branchCode: 'VPĐN',
      totalReceivable: 15000000,
      actualReceived: 15000000,
      totalPayable: 12000000,
      actualPaid: 2000000,
      netMissingCount: 0
    },
    // Due today (2026-12-26): remaining 8M
    {
      orderCode: 'TIMESBK_P2',
      status: 'confirmed',
      bookedDate: '2026-12-10',
      checkIn: '2026-12-26',
      codDueDate: '2026-12-26',
      supplierName: 'Vinpearl Nha Trang',
      branchCode: 'VPĐN',
      totalReceivable: 10000000,
      actualReceived: 10000000,
      totalPayable: 8000000,
      actualPaid: 0,
      netMissingCount: 0
    },
    // Due within 7 days (2026-12-30): remaining 6M
    {
      orderCode: 'TIMESBK_P3',
      status: 'confirmed',
      bookedDate: '2026-12-12',
      checkIn: '2026-12-30',
      codDueDate: '2026-12-30',
      supplierName: 'InterContinental Phú Quốc',
      branchCode: 'HQ',
      totalReceivable: 9000000,
      actualReceived: 9000000,
      totalPayable: 6000000,
      actualPaid: 0,
      netMissingCount: 0
    },
    // Missing due date (no checkIn, no codDueDate): remaining 4M
    {
      orderCode: 'TIMESBK_P4',
      status: 'confirmed',
      bookedDate: '2026-12-15',
      checkIn: '',
      supplierName: 'Nhà xe Minh Toàn',
      branchCode: 'HQ',
      totalReceivable: 5000000,
      actualReceived: 5000000,
      totalPayable: 4000000,
      actualPaid: 0,
      netMissingCount: 0
    }
  ]);

  // Vouchers: verified PT across 4 fund sources, confirmed PC, PTC pending, payment_request pending/transferred, OPEX (ignored), Director Debt (ignored)
  plat.setDoc('ops_vouchers_cash/PT_01', {
    voucherNo: 'PT_01',
    dataEnv: 'pilot',
    voucherType: 'PT',
    voucherDate: '2026-12-15',
    amount: 50000000,
    fundAccountGroup: 'COMPANY_BANK',
    isVerified: true,
    status: 'confirmed'
  });
  plat.setDoc('ops_vouchers_cash/PT_02', {
    voucherNo: 'PT_02',
    dataEnv: 'pilot',
    voucherType: 'PT',
    voucherDate: '2026-12-16',
    amount: 12000000,
    fundAccountGroup: 'PL_ACCOUNT',
    isVerified: true,
    status: 'confirmed'
  });
  plat.setDoc('ops_vouchers_cash/PT_03', {
    voucherNo: 'PT_03',
    dataEnv: 'pilot',
    voucherType: 'PT',
    voucherDate: '2026-12-17',
    amount: 7000000,
    fundAccountGroup: 'NTS_ACCOUNT',
    isVerified: true,
    status: 'confirmed'
  });
  plat.setDoc('ops_vouchers_cash/PT_04', {
    voucherNo: 'PT_04',
    dataEnv: 'pilot',
    voucherType: 'PT',
    voucherDate: '2026-12-18',
    amount: 3000000,
    fundAccountGroup: 'OTHER_SOURCE',
    isVerified: true,
    status: 'confirmed'
  });
  plat.setDoc('ops_vouchers_cash/PC_01', {
    voucherNo: 'PC_01',
    dataEnv: 'pilot',
    voucherType: 'PC',
    voucherDate: '2026-12-19',
    orderCode: 'TIMESBK_P1',
    amount: 20000000,
    fundAccountGroup: 'COMPANY_BANK',
    status: 'confirmed'
  });
  // OPEX voucher — must NOT leak or affect NV007 supplier cashflow
  plat.setDoc('ops_vouchers_cash/PC_OPEX_IGNORE', {
    voucherNo: 'PC_OPEX_IGNORE',
    dataEnv: 'pilot',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_SALARY',
    voucherDate: '2026-12-20',
    amount: 99000000,
    fundAccountGroup: 'COMPANY_BANK',
    status: 'confirmed'
  });
  // Pending PTC + pending payment_request + transferred waiting statement
  plat.setDoc('ops_vouchers_cash/PTC_01', {
    voucherNo: 'PTC_01',
    dataEnv: 'pilot',
    voucherType: 'PTC',
    voucherDate: '2026-12-22',
    amount: 5500000,
    status: 'pending'
  });
  plat.setDoc('ops_vouchers_cash/PR_01', {
    requestId: 'PR_01',
    dataEnv: 'pilot',
    recordKind: 'payment_request',
    workflowStatus: 'pending_transfer',
    orderCode: 'TIMESBK_P1',
    supplierName: 'Furama Resort Đà Nẵng',
    dueDate: '2026-12-23',
    amountVnd: 10000000
  });
  plat.setDoc('ops_vouchers_cash/PR_02', {
    requestId: 'PR_02',
    dataEnv: 'pilot',
    recordKind: 'payment_request',
    workflowStatus: 'transferred_waiting_statement',
    orderCode: 'TIMESBK_P2',
    supplierName: 'Vinpearl Nha Trang',
    amountVnd: 4500000,
    reconciled: false
  });

  // Supplier funds + Director Debt (must be ignored!)
  plat.setDoc('ops_fund_ledgers/SF_ACC_1', {
    dataEnv: 'pilot',
    recordKind: 'SUPPLIER_FUND_ACCOUNT',
    balanceVnd: 45000000,
    status: 'active'
  });
  plat.setDoc('ops_fund_ledgers/SF_ALLOC_1', {
    dataEnv: 'pilot',
    recordKind: 'SUPPLIER_FUND_ALLOCATION',
    status: 'pending',
    bankVerified: false
  });
  plat.setDoc('ops_fund_ledgers/DIR_DEBT_SECRET', {
    dataEnv: 'pilot',
    ledgerType: 'DIRECTOR_DEBT',
    isDirectorDebt: true,
    balanceVnd: 500000000,
    amountVnd: 500000000
  });
  plat.setDoc('ops_supplier_commits/VC_01', {
    dataEnv: 'pilot',
    recordKind: 'SUPPLIER_VOUCHER_ITEM',
    status: 'AVAILABLE'
  });
  plat.setDoc('ops_supplier_commits/VC_02', {
    dataEnv: 'pilot',
    recordKind: 'SUPPLIER_VOUCHER_ITEM',
    status: 'HELD'
  });
  plat.setDoc('ops_supplier_commits/VC_USED', {
    dataEnv: 'pilot',
    recordKind: 'SUPPLIER_VOUCHER_ITEM',
    status: 'ISSUED'
  });

  plat.resetCallLog();
  const res = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV007, {
      action: 'role_dashboard_v696',
      ym: '2026-12',
      nowMs: FIXED_NOW_MS
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.roleKey, 'accountant_payment');
  assert.ok(data.subrequestsUsed <= 25);

  assert.deepEqual(data.supplierPayments, {
    remainingPayable: 28000000,
    remainingCount: 4,
    dueTodayAmount: 8000000,
    dueTodayCount: 1,
    overdueAmount: 10000000,
    overdueCount: 1,
    dueNext7DaysAmount: 6000000,
    dueNext7DaysCount: 1,
    laterOrNoDueCount: 1
  });

  assert.equal(data.paymentPriorities.length, 3);
  assert.equal(data.paymentPriorities[0].orderCode, 'TIMESBK_P1');
  assert.equal(data.paymentPriorities[0].isOverdue, true);
  assert.equal(data.paymentPriorities[0].amount, 10000000);
  assert.equal(data.paymentPriorities[1].orderCode, 'TIMESBK_P2');
  assert.equal(data.paymentPriorities[1].isOverdue, false);
  assert.equal(data.paymentPriorities[2].orderCode, 'TIMESBK_P3');

  assert.deepEqual(data.actualCashflow, {
    confirmedReceived: 72000000,
    confirmedPaid: 20000000,
    pendingReconcileCash: 10000000,
    pendingDisbursementCount: 1
  });

  assert.deepEqual(data.fundSources, {
    companyBank: 30000000,
    plBank: 12000000,
    ntsBank: 7000000,
    otherBank: 3000000
  });

  assert.deepEqual(data.actionQueue, {
    paymentRequests: 1,
    unreconciledUnc: 2,
    missingDueDate: 1
  });

  assert.deepEqual(data.supplierFunds, {
    prepaidBalance: 45000000,
    activeVouchersCount: 2,
    incompleteAllocationsCount: 1
  });

  // Forbidden keys deep check & JSON serialization scan
  const paymentForbidden = [
    'projectedProfit', 'realizedProfit', 'orderProfit',
    'commission', 'salesCommission', 'directorDebt', 'topSales', 'kpiRank'
  ];
  const allKeys = collectAllKeysDeep(data);
  const payJson = JSON.stringify(data);
  for (const fk of paymentForbidden) {
    assert.equal(allKeys.has(fk), false, `NV007 payload MUST NEVER contain forbidden key "${fk}"`);
    assert.equal(payJson.includes(fk), false, `NV007 serialized JSON MUST NEVER contain "${fk}"`);
  }
});

test('v6.9.6 [TC05] NV005 General Accountant — financialOverview, costAndProfit, debts & periodEndTasks', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const repMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeTrackedMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedAllRoleActors(plat, pem, kid);

  seedOrderIndex(plat, opsSchema, 'pilot', [
    // Fully collected: Rev 40M, Net 30M -> Proj 10M, Realized 10M, remPay 5M
    {
      orderCode: 'TIMESBK_G1',
      status: 'confirmed',
      bookedDate: '2026-12-05',
      checkIn: '2026-12-15',
      branchCode: 'HQ',
      totalReceivable: 40000000,
      actualReceived: 40000000,
      totalPayable: 30000000,
      actualPaid: 25000000,
      commissionStatus: 'pending',
      netMissingCount: 0
    },
    // Partial received: Rev 20M, Rec 10M, Net 15M -> Proj 5M, Realized 0, remRec 10M, remPay 15M
    {
      orderCode: 'TIMESBK_G2',
      status: 'confirmed',
      bookedDate: '2026-12-08',
      checkIn: '2026-12-20',
      branchCode: 'VPĐN',
      totalReceivable: 20000000,
      actualReceived: 10000000,
      totalPayable: 15000000,
      actualPaid: 0,
      commissionStatus: 'approved',
      isLocked: true,
      netMissingCount: 0
    },
    // Missing NET: Rev 15M, Rec 15M -> excluded from profit, missingNetOrdersCount = 1
    {
      orderCode: 'TIMESBK_G3',
      status: 'confirmed',
      bookedDate: '2026-12-09',
      checkIn: '2026-12-22',
      branchCode: 'VPHN',
      totalReceivable: 15000000,
      actualReceived: 15000000,
      totalPayable: 0,
      actualPaid: 0,
      commissionStatus: 'pending',
      netMissingCount: 1
    }
  ]);

  plat.setDoc('ops_vouchers_cash/OPEX_1', {
    voucherNo: 'OPEX_1',
    dataEnv: 'pilot',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_OFFICE',
    voucherDate: '2026-12-10',
    amount: 3500000,
    status: 'confirmed'
  });
  plat.setDoc('ops_vouchers_cash/UNCLASS_1', {
    voucherNo: 'UNCLASS_1',
    dataEnv: 'pilot',
    voucherType: 'PC',
    voucherDate: '2026-12-11',
    amount: 500000,
    status: 'confirmed'
  });
  plat.setDoc('ops_vouchers_cash/PTC_G1', {
    voucherNo: 'PTC_G1',
    dataEnv: 'pilot',
    voucherType: 'PTC',
    voucherDate: '2026-12-12',
    amount: 2000000,
    status: 'pending'
  });
  plat.setDoc('ops_vouchers_cash/ADV_G1', {
    advanceId: 'ADV_G1',
    dataEnv: 'pilot',
    recordKind: 'advance_request',
    status: 'approved',
    settled: false,
    amountVnd: 6000000
  });
  plat.setDoc('ops_bank_transactions/BTX_1', {
    txId: 'BTX_1',
    dataEnv: 'pilot',
    txDate: '2026-12-14',
    amount: 8000000,
    allocatedAmount: 0,
    remainingAmount: 8000000,
    status: 'unallocated'
  });
  plat.setDoc('ops_fund_ledgers/OFF_G1', {
    dataEnv: 'pilot',
    recordType: 'supplier_credit_offset',
    status: 'pending_approval',
    amount: 1000000
  });
  // Director debt MUST NOT mix into staffAdvance
  plat.setDoc('ops_fund_ledgers/DIR_G1', {
    dataEnv: 'pilot',
    ledgerType: 'DIRECTOR_DEBT',
    isDirectorDebt: true,
    amountVnd: 200000000
  });

  const res = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV005, {
      action: 'role_dashboard_v696',
      ym: '2026-12',
      nowMs: FIXED_NOW_MS
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.roleKey, 'accountant_general');
  assert.ok(data.subrequestsUsed <= 25);

  assert.deepEqual(data.financialOverview, {
    totalReceivable: 75000000,
    confirmedReceived: 65000000,
    remainingReceivable: 10000000,
    remainingPayable: 20000000,
    projectedProfit: 15000000,
    realizedProfit: 10000000
  });

  assert.deepEqual(data.costAndProfit, {
    operatingExpense: 3500000,
    realizedProfitAfterOpEx: 6500000,
    missingNetOrdersCount: 1,
    unallocatedCount: 1
  });

  assert.deepEqual(data.debts, {
    customerReceivable: 10000000,
    supplierPayable: 20000000,
    staffAdvance: 6000000,
    hasDirectorDebtBook: true
  });

  assert.deepEqual(data.periodEndTasks, {
    pendingReconcileReceipts: 1,
    unallocatedItems: 2,
    missingNetOrders: 1,
    pendingCommissionApproval: 2,
    unclassifiedExpenses: 1
  });
});

test('v6.9.6 [TC06] Founder & Manager — 12-month trend T1..T12, 5 branch units, calendar, topSales/topCustomers, filters & Manager branch hard-lock', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const repMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeTrackedMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedAllRoleActors(plat, pem, kid);

  seedOrderIndex(plat, opsSchema, 'pilot', [
    // T1 (Jan 2026) HQ order -> shows in monthlyTrend[0] (T1), NOT in Dec 2026 financialSummary
    {
      orderCode: 'TIMESBK_JAN',
      status: 'completed',
      bookedDate: '2026-01-12',
      checkIn: '2026-01-20',
      branchCode: 'HQ',
      salesEmail: 'salesc@timestravel.vn',
      salesName: 'Lê Quốc Cường',
      salesStaffId: 'NV012',
      guestRepName: 'Khách Tháng 1',
      totalReceivable: 12000000,
      actualReceived: 12000000,
      totalPayable: 9000000,
      actualPaid: 9000000,
      netMissingCount: 0
    },
    // Dec 2026 VPĐN order (Sales A: Rev 20M, Net 14M -> Realized Profit 6M)
    {
      orderCode: 'TIMESBK_DN1',
      status: 'completed',
      bookedDate: '2026-12-05',
      checkIn: '2026-12-18',
      branchCode: 'VPĐN',
      salesEmail: 'salesa@timestravel.vn',
      salesName: 'Nguyễn Văn An',
      salesStaffId: 'NV010',
      guestRepName: 'Khách Đà Nẵng 1',
      ctvName: 'CTV Miền Trung',
      totalReceivable: 20000000,
      actualReceived: 20000000,
      totalPayable: 14000000,
      actualPaid: 14000000,
      fundAccountGroup: 'COMPANY_BANK',
      netMissingCount: 0
    },
    // Dec 2026 VPĐN order (Sales B: Rev 35M, Net 31M -> Realized Profit 4M)
    {
      orderCode: 'TIMESBK_DN2',
      status: 'completed',
      bookedDate: '2026-12-09',
      checkIn: '2026-12-18',
      branchCode: 'VPĐN',
      salesEmail: 'salesb@timestravel.vn',
      salesName: 'Trần Thị Bình',
      salesStaffId: 'NV011',
      guestRepName: 'Khách Đà Nẵng 2',
      ctvName: 'CTV Miền Trung',
      totalReceivable: 35000000,
      actualReceived: 35000000,
      totalPayable: 31000000,
      actualPaid: 20000000,
      fundAccountGroup: 'PL_ACCOUNT',
      netMissingCount: 0
    },
    // Dec 2026 VPHN order (Sales C: Rev 25M, Net 15M -> Realized Profit 10M)
    {
      orderCode: 'TIMESBK_HN1',
      status: 'completed',
      bookedDate: '2026-12-10',
      checkIn: '2026-12-25',
      branchCode: 'VPHN',
      salesEmail: 'salesc@timestravel.vn',
      salesName: 'Lê Quốc Cường',
      salesStaffId: 'NV012',
      guestRepName: 'Khách Hà Nội 1',
      ctvName: 'Đại lý Thủ Đô',
      totalReceivable: 25000000,
      actualReceived: 25000000,
      totalPayable: 15000000,
      actualPaid: 15000000,
      fundAccountGroup: 'COMPANY_BANK',
      netMissingCount: 0
    },
    // Dec 2026 ONLINE order (missing NET)
    {
      orderCode: 'TIMESBK_ONL1',
      status: 'confirmed',
      bookedDate: '2026-12-14',
      checkIn: '2026-12-27',
      branchCode: 'ONLINE',
      salesEmail: 'salesc@timestravel.vn',
      salesName: 'Lê Quốc Cường',
      salesStaffId: 'NV012',
      guestRepName: 'Khách Online',
      totalReceivable: 10000000,
      actualReceived: 5000000,
      totalPayable: 0,
      actualPaid: 0,
      netMissingCount: 1
    }
  ]);

  plat.setDoc('ops_vouchers_cash/OPEX_DN', {
    voucherNo: 'OPEX_DN',
    dataEnv: 'pilot',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_OFFICE',
    branchCode: 'VPĐN',
    voucherDate: '2026-12-15',
    amount: 2000000,
    status: 'confirmed'
  });
  plat.setDoc('ops_vouchers_cash/OPEX_HN', {
    voucherNo: 'OPEX_HN',
    dataEnv: 'pilot',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_MARKETING',
    branchCode: 'VPHN',
    voucherDate: '2026-12-16',
    amount: 1000000,
    status: 'confirmed'
  });
  plat.setDoc('ops_vouchers_cash/PTC_FM', {
    voucherNo: 'PTC_FM',
    dataEnv: 'pilot',
    voucherType: 'PTC',
    branchCode: 'VPĐN',
    voucherDate: '2026-12-20',
    amount: 3000000,
    status: 'pending'
  });

  // Overdue CTV request (> 30m before FIXED_NOW_MS 04:00Z)
  plat.setDoc('ops_pilot_ctv_requests/YC_OVERDUE_DN', {
    requestId: 'YC_OVERDUE_DN',
    dataEnv: 'pilot',
    status: 'new',
    branchCode: 'VPĐN',
    createdAt: '2026-12-26T02:00:00Z'
  });
  plat.setDoc('ops_pilot_ctv_requests/YC_OVERDUE_HN', {
    requestId: 'YC_OVERDUE_HN',
    dataEnv: 'pilot',
    status: 'new',
    branchCode: 'VPHN',
    createdAt: '2026-12-26T02:30:00Z'
  });

  // 1) Founder company-wide view
  const rFounder = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV002, {
      action: 'role_dashboard_v696',
      ym: '2026-12',
      topSalesSort: 'realizedProfit',
      nowMs: FIXED_NOW_MS
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rFounder.status, 200);
  const fData = await rFounder.json();
  assert.equal(fData.roleKey, 'founder');
  assert.ok(fData.subrequestsUsed <= 25);

  assert.deepEqual(fData.financialSummary, {
    totalReceivable: 90000000,
    actualReceived: 85000000,
    remainingReceivable: 5000000,
    totalNet: 60000000,
    actualPaid: 49000000,
    remainingPayable: 11000000,
    missingNetOrdersCount: 1
  });
  assert.deepEqual(fData.profitSummary, {
    projectedProfit: 20000000,
    realizedProfit: 20000000,
    operatingExpense: 3000000,
    realizedProfitAfterOpEx: 17000000
  });

  // 12 months T1..T12
  assert.equal(fData.monthlyTrend.length, 12);
  assert.equal(fData.monthlyTrend[0].label, 'T1');
  assert.equal(fData.monthlyTrend[0].revenue, 12000000);
  assert.equal(fData.monthlyTrend[0].cost, 9000000);
  assert.equal(fData.monthlyTrend[0].profit, 3000000);
  assert.equal(fData.monthlyTrend[11].label, 'T12');
  assert.equal(fData.monthlyTrend[11].revenue, 90000000);
  assert.equal(fData.monthlyTrend[11].cost, 63000000); // 60M NET + 3M OpEx
  assert.equal(fData.monthlyTrend[11].profit, 17000000);

  // Exact 5 branch units
  assert.deepEqual(
    fData.branchNetProfits.map((b) => [b.branchCode, b.label, b.netProfit]),
    [
      ['HQ', 'Trụ sở', 0],
      ['VPHN', 'Hà Nội', 9000000], // 10M - 1M OpEx
      ['VPĐN', 'Đà Nẵng', 8000000], // 10M - 2M OpEx
      ['VPPT', 'Phú Thọ', 0],
      ['ONLINE', 'Online', 0]
    ]
  );

  // Action queue & service calendar
  assert.deepEqual(fData.actionQueue, {
    overdueCtvRequests: 2,
    pendingReconcileReceipts: 1,
    missingNetOrders: 1
  });
  const dec18 = fData.serviceCalendar.days.find((d) => d.date === '2026-12-18');
  assert.ok(dec18);
  assert.equal(dec18.count, 2);

  // Top sales default sort by realizedProfit: C (10M) -> A (6M) -> B (4M)
  assert.equal(fData.topSales[0].staffId, 'NV012');
  assert.equal(fData.topSales[1].staffId, 'NV010');
  assert.equal(fData.topSales[2].staffId, 'NV011');

  // Top loyal customers
  assert.equal(fData.topLoyalCustomers[0].name, 'CTV Miền Trung');
  assert.equal(fData.topLoyalCustomers[0].orderCount, 2);
  assert.equal(fData.topLoyalCustomers[0].revenue, 55000000);

  // Founder sort by revenue + filter by fundSource COMPANY_BANK
  const rFounderRev = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV002, {
      action: 'role_dashboard_v696',
      ym: '2026-12',
      topSalesSort: 'revenue',
      fundSource: 'COMPANY_BANK',
      nowMs: FIXED_NOW_MS
    }),
    env,
    fetcher: plat.fetcher
  });
  const fRevData = await rFounderRev.json();
  assert.equal(fRevData.financialSummary.totalReceivable, 45000000); // DN1 (20M) + HN1 (25M)
  assert.equal(fRevData.topSales[0].staffId, 'NV012'); // 25M > 20M

  // 2) Manager (VPĐN) tries to spoof branch='VPHN' -> HARD-LOCKED to VPĐN ONLY!
  const rMgr = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV003, {
      action: 'role_dashboard_v696',
      ym: '2026-12',
      branch: 'VPHN',
      topSalesSort: 'revenue',
      nowMs: FIXED_NOW_MS
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rMgr.status, 200);
  const mData = await rMgr.json();
  assert.equal(mData.roleKey, 'manager');
  assert.equal(mData.filters.branch, 'VPĐN');
  assert.ok(mData.subrequestsUsed <= 25);

  assert.equal(mData.financialSummary.totalReceivable, 55000000); // ONLY DN1 (20M) + DN2 (35M)
  assert.equal(mData.profitSummary.realizedProfit, 10000000);
  assert.equal(mData.profitSummary.operatingExpense, 2000000);
  assert.equal(mData.profitSummary.realizedProfitAfterOpEx, 8000000);
  assert.equal(mData.actionQueue.overdueCtvRequests, 1); // ONLY VPĐN request
  assert.deepEqual(
    mData.topSales.map((s) => s.staffId),
    ['NV011', 'NV010'] // sorted by revenue: B (35M) -> A (20M), ZERO NV012 from VPHN!
  );
  const hnUnit = mData.branchNetProfits.find((b) => b.branchCode === 'VPHN');
  assert.equal(hnUnit.netProfit, 0, 'Manager VPĐN must NEVER see VPHN branch profit');

  // 3) Filter matrix verification: period=this_year, period=last_month, period=custom, dateMode=check_in, topCustomersSort=orderCount
  const rYear = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV002, {
      action: 'role_dashboard_v696',
      period: 'this_year',
      ym: '2026-12',
      nowMs: FIXED_NOW_MS
    }),
    env,
    fetcher: plat.fetcher
  });
  const yData = await rYear.json();
  assert.equal(yData.filters.period, 'this_year');
  assert.equal(yData.financialSummary.totalReceivable, 102000000); // Jan (12M) + Dec (90M)

  const rCustomCheckIn = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV002, {
      action: 'role_dashboard_v696',
      dateMode: 'check_in',
      period: 'custom',
      dateFrom: '2026-12-24',
      dateTo: '2026-12-26',
      topCustomersSort: 'orderCount',
      nowMs: FIXED_NOW_MS
    }),
    env,
    fetcher: plat.fetcher
  });
  const cData = await rCustomCheckIn.json();
  assert.equal(cData.filters.dateMode, 'check_in');
  assert.equal(cData.filters.period, 'custom');
  assert.equal(cData.financialSummary.totalReceivable, 25000000); // ONLY TIMESBK_HN1 (checkIn 2026-12-25)

  const rLastMonth = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV002, {
      action: 'role_dashboard_v696',
      period: 'last_month',
      nowMs: FIXED_NOW_MS
    }),
    env,
    fetcher: plat.fetcher
  });
  const lmData = await rLastMonth.json();
  assert.equal(lmData.filters.ym, '2026-11');
  assert.equal(lmData.financialSummary.totalReceivable, 0);
});

test('v6.9.6 [TC07] Legacy 3-role 403 guards preserved + Zero Unicode Emoji / Zero External CDN hygiene', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const repMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeTrackedMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedAllRoleActors(plat, pem, kid);

  for (const [label, jwt] of [['NV006', jwts.NV006], ['NV007', jwts.NV007]]) {
    for (const action of ['finance_dashboard', 'smart_dashboard', 'report_2027_seven_groups', 'list_kpi_targets', 'excel_export_data']) {
      const r = await repMod.onRequestPost({
        request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwt, { action, ym: '2026-12' }),
        env,
        fetcher: plat.fetcher
      });
      assert.equal(r.status, 403, `${label} must STILL be blocked 403 on ${action}`);
      assert.equal((await r.json()).error, 'ACCOUNTING_SUBROLE_FORBIDDEN');
    }
  }

  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|stackpath\.bootstrapcdn\.com)/i;

  for (const relPath of [
    path.join('functions', 'api', 'ops-reports.js'),
    path.join('tests', 'v696_dashboard_5roles_api.test.cjs')
  ]) {
    if (relPath) {
      const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      assert.equal(emojiRe.test(src), false, `Zero Unicode Emoji required in ${relPath}`);
      assert.equal(cdnRe.test(src), false, `Zero External CDN required in ${relPath}`);
    }
  }
});

test('v6.9.6 [TC08] Verifier QA Round 1 regressions: NV006 tax status filters, NV007 cashflow period under payment_due & SUPPLIER_FUND_OFFSET filter', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const repMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeTrackedMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedAllRoleActors(plat, pem, kid);

  // Seed orders across 2 months + SUPPLIER_FUND_OFFSET + company bank un-invoiced
  seedOrderIndex(plat, opsSchema, 'pilot', [
    {
      orderCode: 'TIMESBK_QA1',
      status: 'confirmed',
      bookedDate: '2026-12-10',
      checkIn: '2026-12-20',
      codDueDate: '2026-12-20',
      branchCode: 'VPĐN',
      fundAccountGroup: 'COMPANY_BANK',
      hasCompanyBankReceipt: true,
      totalReceivable: 100000000,
      actualReceived: 100000000,
      totalPayable: 80000000,
      actualPaid: 0,
      netMissingCount: 0
    },
    {
      orderCode: 'TIMESBK_QA2',
      status: 'confirmed',
      bookedDate: '2026-12-12',
      checkIn: '2026-12-22',
      branchCode: 'VPĐN',
      fundAccountGroup: 'COMPANY_BANK',
      hasCompanyBankReceipt: true,
      totalReceivable: 50000000,
      actualReceived: 50000000,
      totalPayable: 40000000,
      actualPaid: 40000000,
      netMissingCount: 0
    },
    {
      orderCode: 'TIMESBK_QA3_UNINV',
      status: 'confirmed',
      bookedDate: '2026-12-14',
      checkIn: '2026-12-24',
      branchCode: 'HQ',
      fundAccountGroup: 'COMPANY_BANK',
      hasCompanyBankReceipt: true,
      totalReceivable: 30000000,
      actualReceived: 30000000,
      totalPayable: 25000000,
      actualPaid: 25000000,
      netMissingCount: 0
    },
    {
      orderCode: 'TIMESBK_QA4_OFFSET',
      status: 'confirmed',
      bookedDate: '2026-12-15',
      checkIn: '2026-12-25',
      branchCode: 'HQ',
      fundAccountGroup: 'SUPPLIER_FUND_OFFSET',
      totalReceivable: 88777000,
      actualReceived: 88777000,
      totalPayable: 70000000,
      actualPaid: 70000000,
      netMissingCount: 0
    }
  ]);

  // Seed NV006 invoice requests: 1 requested (missing fields + needsDocCheck), 1 verified (complete fields + needsDocCheck), 1 issued (complete + verified_gdt)
  plat.setDoc('ops_invoice_requests/INV_QA1', {
    requestId: 'INV_QA1',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK_QA1',
    branchCode: 'VPĐN',
    status: 'requested',
    requestedAt: '2026-12-11T08:00:00+07:00',
    taxCode: '',
    companyName: '',
    requiresSupplierInvoice: true,
    inputInvoiceStatus: 'missing'
  });
  plat.setDoc('ops_invoice_requests/INV_QA2', {
    requestId: 'INV_QA2',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK_QA2',
    branchCode: 'VPĐN',
    status: 'verified',
    requestedAt: '2026-12-13T08:00:00+07:00',
    taxCode: '0401234567',
    companyName: 'Cong ty QA2',
    companyAddress: 'Da Nang',
    buyerEmail: 'qa2@example.com',
    verificationStatus: 'pending_gdt',
    inputInvoiceNumber: 'HD002'
  });
  plat.setDoc('ops_invoice_requests/INV_QA_ISSUED', {
    requestId: 'INV_QA_ISSUED',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK_QA4_OFFSET',
    branchCode: 'HQ',
    status: 'issued',
    issuedDate: '2026-12-16',
    taxCode: '0109998888',
    companyName: 'Cong ty QA4',
    companyAddress: 'Ha Noi',
    buyerEmail: 'qa4@example.com',
    verificationStatus: 'verified_gdt',
    inputInvoiceNumber: 'HD004'
  });

  // Seed NV007 vouchers in T12 and T11 (including reconciled payment_requests)
  plat.setDoc('ops_vouchers_cash/PT_T12', {
    voucherNo: 'PT_T12', dataEnv: 'pilot', voucherType: 'PT', voucherDate: '2026-12-15',
    amount: 50000000, fundAccountGroup: 'COMPANY_BANK', isVerified: true, status: 'confirmed'
  });
  plat.setDoc('ops_vouchers_cash/PT_T11', {
    voucherNo: 'PT_T11', dataEnv: 'pilot', voucherType: 'PT', voucherDate: '2026-11-18',
    amount: 20000000, fundAccountGroup: 'COMPANY_BANK', isVerified: true, status: 'confirmed'
  });
  plat.setDoc('ops_vouchers_cash/PR_REC_T12', {
    requestId: 'PR_REC_T12', dataEnv: 'pilot', recordKind: 'payment_request',
    workflowStatus: 'reconciled_on_statement', reconciledAt: '2026-12-20T10:00:00+07:00',
    amountVnd: 11000000, fundAccountGroup: 'COMPANY_BANK'
  });
  plat.setDoc('ops_vouchers_cash/PR_REC_T11', {
    requestId: 'PR_REC_T11', dataEnv: 'pilot', recordKind: 'payment_request',
    workflowStatus: 'reconciled_on_statement', reconciledAt: '2026-11-22T10:00:00+07:00',
    amountVnd: 7000000, fundAccountGroup: 'COMPANY_BANK'
  });

  // 1) NV006 tax status filters: missing_info, pending_doc, requested (includes verified), issued
  const callTax = async (status) => {
    const r = await repMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV006, {
        action: 'role_dashboard_v696', ym: '2026-12', period: 'this_month', status, nowMs: FIXED_NOW_MS
      }),
      env, fetcher: plat.fetcher
    });
    assert.equal(r.status, 200);
    return r.json();
  };

  const taxMissing = await callTax('missing_info');
  assert.equal(taxMissing.invoiceOverview.pendingVatRequests, 1, 'missing_info keeps INV_QA1');
  assert.equal(taxMissing.invoiceOverview.missingVatInfoOrders, 2, 'missing_info keeps INV_QA1 + un-invoiced company-bank TIMESBK_QA3_UNINV (excludes complete INV_QA2)');
  assert.equal(taxMissing.invoiceOverview.issuedInvoices, 0, 'missing_info excludes complete issued INV_QA_ISSUED');

  const taxPendingDoc = await callTax('pending_doc');
  assert.equal(taxPendingDoc.invoiceOverview.pendingDocChecks, 2, 'pending_doc keeps INV_QA1 + INV_QA2');
  assert.equal(taxPendingDoc.invoiceOverview.issuedInvoices, 0);
  assert.equal(taxPendingDoc.invoiceOverview.missingVatInfoOrders, 1, 'pending_doc does NOT inject unrelated un-invoiced orders');

  const taxRequested = await callTax('requested');
  assert.equal(taxRequested.invoiceOverview.pendingVatRequests, 2, 'requested matches BOTH requested + verified');
  assert.equal(taxRequested.invoiceOverview.issuedInvoices, 0);

  const taxIssued = await callTax('issued');
  assert.equal(taxIssued.invoiceOverview.issuedInvoices, 1);
  assert.equal(taxIssued.invoiceOverview.pendingVatRequests, 0);
  assert.equal(taxIssued.invoiceOverview.missingVatInfoOrders, 0);

  // 2) NV007 actualCashflow strictly respects this_month vs last_month even on default dateMode='payment_due', while overdue supplierPayments stays intact
  const callPay = async (period) => {
    const r = await repMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV007, {
        action: 'role_dashboard_v696', dateMode: 'payment_due', period, ym: '2026-12', nowMs: FIXED_NOW_MS
      }),
      env, fetcher: plat.fetcher
    });
    assert.equal(r.status, 200);
    return r.json();
  };

  const payThisMonth = await callPay('this_month');
  assert.equal(payThisMonth.actualCashflow.confirmedReceived, 50000000, 'T12 cashflow receives only T12 PT');
  assert.equal(payThisMonth.actualCashflow.confirmedPaid, 11000000, 'T12 cashflow pays only T12 reconciled payment_request');
  assert.equal(payThisMonth.supplierPayments.overdueAmount, 80000000, 'Overdue COD payable remains unclipped');

  const payLastMonth = await callPay('last_month');
  assert.equal(payLastMonth.filters.ym, '2026-11');
  assert.equal(payLastMonth.actualCashflow.confirmedReceived, 20000000, 'T11 cashflow receives only T11 PT');
  assert.equal(payLastMonth.actualCashflow.confirmedPaid, 7000000, 'T11 cashflow pays only T11 reconciled payment_request');

  // 3) Founder fundSource='SUPPLIER_FUND_OFFSET' is preserved and filters strictly
  const rOffset = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwts.NV002, {
      action: 'role_dashboard_v696', ym: '2026-12', period: 'this_month', fundSource: 'SUPPLIER_FUND_OFFSET', nowMs: FIXED_NOW_MS
    }),
    env, fetcher: plat.fetcher
  });
  assert.equal(rOffset.status, 200);
  const dOffset = await rOffset.json();
  assert.equal(dOffset.filters.fundSource, 'SUPPLIER_FUND_OFFSET');
  assert.equal(dOffset.financialSummary.totalReceivable, 88777000);
});
