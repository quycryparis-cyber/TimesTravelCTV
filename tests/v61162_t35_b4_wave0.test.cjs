/**
 * Times Travel CTV v6.11.62 — Thẻ 35 Đợt 4/5 Wave 0 (Orders Core, 6 Customer Sources, Uncancel 5 Hard-Blocks & Payment Schedule Cap)
 * Covers:
 *   - TC01: opsSchema.js 6 canonical customer sources ('Nguồn Fanpage', 'Nguồn Zalo OA'), strict preserve-empty for legacy orders, index roundtrip
 *   - TC02: M35.08 handleSavePaymentSchedule hard-blocks scheduledTotal > remainingPayable (400 SCHEDULE_EXCEEDS_REMAINING_PAYABLE, 0 Firestore writes, 0 PC created)
 *   - TC03: M35.15 uncancel_order 5 Hard-Blocks (403 RBAC, 409 not cancelled, 409 locked, 409 period closed, 409 active refund PC) + 3 Soft-Warnings + Zero Side Effects
 *   - TC04: M35.15/16/17 Order customerSource create/edit/preserve-empty, list filter (6 sources + 'all'), and compact vatSummary (NEVER falls back to guestRepName)
 *   - TC05: M35.17 ops-customers.js 6 sources + strict 4 required fields + duplicate phone protection
 *   - TC06: OpsClient.js uncancelOrder + getOrderVatSummary + ZERO Unicode Emoji
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function loadEsm(...parts) {
  return import(pathToFileURL(path.join(ROOT, ...parts)).href);
}

const SHARED_RSA = (() => {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privKey: pair.privateKey,
    pubJwk: { ...pair.publicKey.export({ format: 'jwk' }), kid: 'kid_t35_b4_w0', alg: 'RS256', use: 'sig' }
  };
})();

async function mintJwt(edgeAuth, { uid, email, role = 'staff', isSuperAdmin = false }) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.pubJwk.kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravel-ctv',
    aud: 'timestravel-ctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    role,
    isSuperAdmin,
    iat: now - 30,
    exp: now + 3600
  })).toString('base64url');
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), SHARED_RSA.privKey).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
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
  if (!fv || typeof fv !== 'object') return null;
  if ('nullValue' in fv) return null;
  if ('booleanValue' in fv) return Boolean(fv.booleanValue);
  if ('integerValue' in fv) return Number(fv.integerValue);
  if ('doubleValue' in fv) return Number(fv.doubleValue);
  if ('stringValue' in fv) return String(fv.stringValue);
  if ('arrayValue' in fv) return (fv.arrayValue?.values || []).map(fromFsValue);
  if ('mapValue' in fv) {
    const out = {};
    for (const [k, v] of Object.entries(fv.mapValue?.fields || {})) out[k] = fromFsValue(v);
    return out;
  }
  return null;
}

function toFsDoc(fullName, data) {
  const fields = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v !== undefined) fields[k] = toFsValue(v);
  }
  return { name: fullName, fields };
}

function fromFsDoc(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) out[k] = fromFsValue(v);
  return out;
}

function makeEnv() {
  const saPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    FIREBASE_PROJECT_ID: 'timestravel-ctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravel-ctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: saPair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };
}

function makeReq(jwt, body, url = 'https://ctv.timestravel.vn/api/ops-orders') {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(pubJwk) {
  const docs = new Map();
  const prefix = 'projects/timestravel-ctv/databases/(default)/documents/';
  const relFromName = (name) => String(name || '').replace(prefix, '');
  let writeCount = 0;

  const setDoc = (relPath, data) => docs.set(relPath, structuredClone(data));
  const getDoc = (relPath) => (docs.has(relPath) ? structuredClone(docs.get(relPath)) : null);
  const listByCol = (col) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${col}/`)) out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
    }
    return out;
  };
  const getWriteCount = () => writeCount;

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken.google.com') || u.includes('jwk') || u.includes('googleapis.com/robot/v1/metadata/jwk')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock_sa_tok', expires_in: 3600 }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx_mock_1' }), { status: 200 });
    }
    if (u.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((name) => {
        const rel = relFromName(name);
        if (docs.has(rel)) return { found: toFsDoc(name, docs.get(rel)) };
        return { missing: name };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (u.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = relFromName(w.update.name);
          const next = fromFsDoc(w.update);
          if (w.updateMask?.fieldPaths) {
            const cur = docs.get(rel) || {};
            for (const fp of w.updateMask.fieldPaths) cur[fp] = next[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, next);
          }
          writeCount += 1;
        } else if (w.delete) {
          docs.delete(relFromName(w.delete));
          writeCount += 1;
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (u.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const col = sq.from?.[0]?.collectionId || '';
      const ff = sq.where?.fieldFilter;
      const results = [];
      for (const [rel, data] of docs.entries()) {
        if (!rel.startsWith(`${col}/`)) continue;
        let match = true;
        if (ff) {
          const field = ff.field?.fieldPath;
          const op = ff.op;
          const val = fromFsValue(ff.value);
          if (op === 'EQUAL') match = data[field] === val;
          else if (op === 'IN' && Array.isArray(val)) match = val.includes(data[field]);
        }
        if (match) {
          results.push({ document: toFsDoc(`${prefix}${rel}`, data) });
        }
      }
      return new Response(JSON.stringify(results.length ? results : [{ readTime: new Date().toISOString() }]), { status: 200 });
    }
    if (u.includes('/documents/')) {
      const cleanUrl = u.split('?')[0];
      const idx = cleanUrl.indexOf('/documents/');
      const rel = decodeURIComponent(cleanUrl.slice(idx + '/documents/'.length));
      if (method === 'GET') {
        if (!rel.includes('/')) {
          const colDocs = [];
          for (const [k, v] of docs.entries()) {
            if (k.startsWith(`${rel}/`)) colDocs.push(toFsDoc(`${prefix}${k}`, v));
          }
          return new Response(JSON.stringify({ documents: colDocs }), { status: 200 });
        }
        if (!docs.has(rel)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toFsDoc(`${prefix}${rel}`, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const incoming = fromFsDoc(body);
        const cur = docs.get(rel) || {};
        docs.set(rel, { ...cur, ...incoming });
        writeCount += 1;
        return new Response(JSON.stringify(toFsDoc(`${prefix}${rel}`, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'MOCK_NOT_HANDLED', url: u }), { status: 404 });
  };

  return { setDoc, getDoc, listByCol, getWriteCount, fetcher };
}

async function seedActorsAndTokens(edgeAuth, plat) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', crmEnabledLive: true });
  const actors = [
    { email: 'founder@timestravel.vn', name: 'Founder', staffId: 'NV001', staffRole: 'founder', isSuperAdmin: true, branch: 'Trụ sở', branchCode: 'HQ', active: true },
    { email: 'ktth@timestravel.vn', name: 'KTTH', staffId: 'NV005', staffRole: 'accountant_general', accountingSubrole: 'accountant_general', isGeneralAccountant: true, isAccountant: true, canApproveCancel: true, canLockOrder: true, branch: 'Trụ sở', branchCode: 'HQ', active: true },
    { email: 'kttt@timestravel.vn', name: 'KTTT', staffId: 'NV007', staffRole: 'accountant_payment', accountingSubrole: 'accountant_payment', isPaymentAccountant: true, isAccountant: true, permissions: { ops_access: true, col_BL: true, ops_payment_only: true }, branch: 'Đà Nẵng', branchCode: 'VPĐN', active: true },
    { email: 'ktt@timestravel.vn', name: 'KT Thue', staffId: 'NV006', staffRole: 'accountant_tax', accountingSubrole: 'accountant_tax', isTaxAccountant: true, isAccountant: true, permissions: { ops_access: true, col_BK: true, ops_vat_only: true }, branch: 'Đà Nẵng', branchCode: 'VPĐN', active: true },
    { email: 'ops@timestravel.vn', name: 'Dieu Hanh', staffId: 'NV009', staffRole: 'operator', isOperator: true, branch: 'Đà Nẵng', branchCode: 'VPĐN', active: true },
    { email: 'ceo@timestravel.vn', name: 'CEO', staffId: 'NV002', staffRole: 'ceo', branch: 'Trụ sở', branchCode: 'HQ', active: true },
    { email: 'sales1@timestravel.vn', name: 'Sales 1', staffId: 'NV010', staffRole: 'sales', branch: 'Đà Nẵng', branchCode: 'VPĐN', active: true }
  ];
  for (const a of actors) plat.setDoc(`portal_admins/${a.email}`, a);
  return {
    founder: await mintJwt(edgeAuth, { uid: 'u_founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true }),
    ktth: await mintJwt(edgeAuth, { uid: 'u_ktth', email: 'ktth@timestravel.vn', role: 'accountant_general' }),
    kttt: await mintJwt(edgeAuth, { uid: 'u_kttt', email: 'kttt@timestravel.vn', role: 'accountant_payment' }),
    ktt: await mintJwt(edgeAuth, { uid: 'u_ktt', email: 'ktt@timestravel.vn', role: 'accountant_tax' }),
    operator: await mintJwt(edgeAuth, { uid: 'u_ops', email: 'ops@timestravel.vn', role: 'operator' }),
    ceo: await mintJwt(edgeAuth, { uid: 'u_ceo', email: 'ceo@timestravel.vn', role: 'ceo' }),
    sales: await mintJwt(edgeAuth, { uid: 'u_sales', email: 'sales1@timestravel.vn', role: 'sales' })
  };
}

test('TC01: opsSchema.js 6 canonical customer sources, preserve-empty for legacy orders, index roundtrip', async () => {
  const opsSchema = await loadEsm('functions', '_lib', 'opsSchema.js');

  assert.equal(opsSchema.CRM_CUSTOMER_SOURCES_6_T35.length, 6);
  assert.deepEqual(
    opsSchema.CRM_CUSTOMER_SOURCES_6_T35.map((s) => [s.key, s.label]),
    [
      ['company', 'Nguồn công ty'],
      ['personal', 'Nguồn cá nhân'],
      ['online_web', 'Nguồn online (từ Web)'],
      ['tiktok', 'Nguồn TikTok'],
      ['fanpage', 'Nguồn Fanpage'],
      ['zalo_oa', 'Nguồn Zalo OA']
    ]
  );
  assert.equal(opsSchema.CRM_CUSTOMER_SOURCES_T31.length, 7);
  assert.equal(opsSchema.CRM_CUSTOMER_SOURCE_LABELS.fanpage, 'Nguồn Fanpage');
  assert.equal(opsSchema.CRM_CUSTOMER_SOURCE_LABELS.zalo_oa, 'Nguồn Zalo OA');

  // Legacy empty / null / undefined / outside_web / all MUST stay '' (NEVER auto-assign 'personal')
  for (const emptyLike of ['', null, undefined, '   ', 'all', 'Tất cả', 'outside_web', 'ngoai_web', 'unknown_xyz']) {
    assert.equal(opsSchema.getStrictOrderCustomerSourceKey(emptyLike), '', `Expected '' for ${String(emptyLike)}`);
    assert.equal(opsSchema.normalizeOrderCustomerSourcePreserveEmpty(emptyLike), '', `Expected '' label for ${String(emptyLike)}`);
  }

  assert.equal(opsSchema.normalizeOrderCustomerSourcePreserveEmpty('Nguồn FanPage'), 'Nguồn Fanpage');
  assert.equal(opsSchema.normalizeOrderCustomerSourcePreserveEmpty('Zalo OA'), 'Nguồn Zalo OA');
  assert.equal(opsSchema.normalizeOrderCustomerSourcePreserveEmpty('tiktok', { returnKey: true }), 'tiktok');

  // Order index preserves empty customerSource for legacy orders & roundtrips 6 valid sources
  const legacyEncoded = opsSchema.encodeOrderIndexEntry({ orderCode: 'TIMESBK0001', status: 'confirmed', totalReceivable: 1000000 });
  const legacyDecoded = opsSchema.decodeOrderIndexEntry(legacyEncoded);
  assert.equal(legacyDecoded.customerSource, '');
  assert.equal(legacyDecoded.customerSourceLabel, '');

  const srcEncoded = opsSchema.encodeOrderIndexEntry({ orderCode: 'TIMESBK0002', status: 'confirmed', customerSource: 'zalo_oa', totalReceivable: 1000000 });
  const srcDecoded = opsSchema.decodeOrderIndexEntry(srcEncoded);
  assert.equal(srcDecoded.customerSource, 'zalo_oa');
  assert.equal(srcDecoded.customerSourceLabel, 'Nguồn Zalo OA');
});

test('TC02: M35.08 handleSavePaymentSchedule hard-blocks scheduledTotal > remainingPayable with 400 and 0 writes', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  const env = makeEnv();
  const tokens = await seedActorsAndTokens(edgeAuth, plat);

  const call = async (jwt, body) => {
    const res = await ordersMod.onRequestPost({ request: makeReq(jwt, body), env, fetcher: plat.fetcher });
    return { status: res.status, body: await res.json() };
  };

  // Case A (IMG_04 exact scenario): remainingPayable = 46,000, user enters 46,000 + 46,000 = 92,000
  plat.setDoc('ops_orders/TIMESBK3826', {
    orderCode: 'TIMESBK3826',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khach M3508',
    salesEmail: 'sales1@timestravel.vn',
    totalReceivable: 100000,
    totalPayable: 46000,
    totalNet: 46000,
    actualPaid: 0,
    itemIds: []
  });

  const writesBefore = plat.getWriteCount();
  const overImg04 = await call(tokens.ktth, {
    action: 'save_payment_schedule',
    orderCode: 'TIMESBK3826',
    schedules: [
      { label: 'Đợt 1', dueDate: '2027-02-01', amountVnd: 46000 },
      { label: 'Đợt 2', dueDate: '2027-02-05', amountVnd: 46000 }
    ]
  });
  assert.equal(overImg04.status, 400);
  assert.equal(overImg04.body.error, 'SCHEDULE_EXCEEDS_REMAINING_PAYABLE');
  assert.equal(overImg04.body.remainingPayable, 46000);
  assert.equal(overImg04.body.scheduledTotal, 92000);
  assert.equal(overImg04.body.excessAmount, 46000);
  assert.equal(plat.getWriteCount(), writesBefore, 'Must NOT write Firestore when over remainingPayable');
  assert.equal(plat.listByCol('ops_vouchers_cash').length, 0, 'Must NOT create any payment voucher');

  // Case B: Order with partial payment (totalPayable=10M, actualPaid=4M => remainingPayable=6M)
  plat.setDoc('ops_orders/TIMESBK3827', {
    orderCode: 'TIMESBK3827',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khach M3508 B',
    salesEmail: 'sales1@timestravel.vn',
    totalReceivable: 12000000,
    totalPayable: 10000000,
    totalNet: 10000000,
    actualPaid: 4000000,
    itemIds: []
  });

  const overPartial = await call(tokens.kttt, {
    action: 'save_payment_schedule',
    orderCode: 'TIMESBK3827',
    schedules: [
      { label: 'Đợt 1', dueDate: '2027-02-10', amountVnd: 4000000 },
      { label: 'Đợt 2', dueDate: '2027-02-15', amountVnd: 3000000 }
    ]
  });
  assert.equal(overPartial.status, 400);
  assert.equal(overPartial.body.error, 'SCHEDULE_EXCEEDS_REMAINING_PAYABLE');
  assert.equal(overPartial.body.remainingPayable, 6000000);
  assert.equal(overPartial.body.scheduledTotal, 7000000);
  assert.equal(overPartial.body.excessAmount, 1000000);

  // Case C: Valid schedule (3M + 3M = 6M <= remainingPayable 6M) succeeds with 0 PC vouchers created
  const okSched = await call(tokens.kttt, {
    action: 'save_payment_schedule',
    orderCode: 'TIMESBK3827',
    schedules: [
      { label: 'Đợt 1', dueDate: '2027-02-10', amountVnd: 3000000 },
      { label: 'Đợt 2', dueDate: '2027-02-15', amountVnd: 3000000 }
    ]
  });
  assert.equal(okSched.status, 200);
  assert.equal(okSched.body.scheduledTotal, 6000000);
  assert.equal(okSched.body.remainingPayable, 6000000);
  assert.equal(okSched.body.nextPaymentDueDate, '2027-02-10');
  assert.equal(plat.getDoc('ops_orders/TIMESBK3827').actualPaid, 4000000, 'Must NOT mutate actualPaid');
  assert.equal(plat.listByCol('ops_vouchers_cash').length, 0, 'Must NOT create payment voucher when saving schedule');
});

test('TC03: M35.15 uncancel_order enforces 5 Hard-Blocks, 3 Soft-Warnings & Zero Side Effects', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  const env = makeEnv();
  const tokens = await seedActorsAndTokens(edgeAuth, plat);

  const call = async (jwt, body) => {
    const res = await ordersMod.onRequestPost({ request: makeReq(jwt, body), env, fetcher: plat.fetcher });
    return { status: res.status, body: await res.json() };
  };

  // Seed cancelled order (clean)
  plat.setDoc('ops_orders/TIMESBK5001', {
    orderCode: 'TIMESBK5001',
    dataEnv: 'pilot',
    status: 'cancelled',
    previousStatusBeforeCancel: 'confirmed',
    guestRepName: 'Khach Clean',
    salesEmail: 'sales1@timestravel.vn',
    primarySupplierCodeRef: 'SUPCODE-88',
    totalReceivable: 5000000,
    actualReceived: 0,
    actualPaid: 0,
    customerRefundPaid: 0,
    loyaltySyncState: 'NONE',
    isLocked: false,
    checkOut: '2027-05-10',
    itemIds: []
  });

  // Hard-Block #1: 403 for Sales, KTTT, KT Thue, Operator, CEO
  for (const roleKey of ['sales', 'kttt', 'ktt', 'operator', 'ceo']) {
    const res = await call(tokens[roleKey], { action: 'uncancel_order', orderCode: 'TIMESBK5001', reason: 'Thu quyen' });
    assert.equal(res.status, 403, `Role ${roleKey} must be blocked 403`);
    assert.equal(res.body.error, 'UNCANCEL_ORDER_FORBIDDEN');
  }

  // Hard-Block #2: 409 ORDER_NOT_CANCELLED for active order
  plat.setDoc('ops_orders/TIMESBK5002', {
    orderCode: 'TIMESBK5002',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khach Active',
    salesEmail: 'sales1@timestravel.vn',
    itemIds: []
  });
  const notCancelled = await call(tokens.ktth, { action: 'uncancel_order', orderCode: 'TIMESBK5002', reason: 'Test' });
  assert.equal(notCancelled.status, 409);
  assert.equal(notCancelled.body.error, 'ORDER_NOT_CANCELLED');

  // Hard-Block #3: 409 ORDER_LOCKED_UNLOCK_FIRST
  plat.setDoc('ops_orders/TIMESBK5003', {
    orderCode: 'TIMESBK5003',
    dataEnv: 'pilot',
    status: 'cancelled',
    isLocked: true,
    guestRepName: 'Khach Locked',
    salesEmail: 'sales1@timestravel.vn',
    itemIds: []
  });
  const lockedRes = await call(tokens.ktth, { action: 'uncancel_order', orderCode: 'TIMESBK5003', reason: 'Test' });
  assert.equal(lockedRes.status, 409);
  assert.equal(lockedRes.body.error, 'ORDER_LOCKED_UNLOCK_FIRST');

  // Hard-Block #4: 409 PERIOD_CLOSED_UNCANCEL_FORBIDDEN
  plat.setDoc('ops_commission_closures/pilot__2027-01', {
    closureId: 'pilot__2027-01',
    dataEnv: 'pilot',
    periodYm: '2027-01',
    status: 'locked',
    isLocked: true
  });
  plat.setDoc('ops_orders/TIMESBK5004', {
    orderCode: 'TIMESBK5004',
    dataEnv: 'pilot',
    status: 'cancelled',
    isLocked: false,
    checkOut: '2027-01-20',
    guestRepName: 'Khach Closed Period',
    salesEmail: 'sales1@timestravel.vn',
    itemIds: []
  });
  const closedRes = await call(tokens.founder, { action: 'uncancel_order', orderCode: 'TIMESBK5004', reason: 'Test' });
  assert.equal(closedRes.status, 409);
  assert.equal(closedRes.body.error, 'PERIOD_CLOSED_UNCANCEL_FORBIDDEN');

  // Hard-Block #5: 409 UNCANCEL_BLOCKED_REFUND_DISBURSED when active customer refund PC exists
  plat.setDoc('ops_orders/TIMESBK5005', {
    orderCode: 'TIMESBK5005',
    dataEnv: 'pilot',
    status: 'cancelled',
    isLocked: false,
    checkOut: '2027-05-15',
    actualReceived: 3000000,
    customerRefundPaid: 0,
    guestRepName: 'Khach Refunded',
    salesEmail: 'sales1@timestravel.vn',
    itemIds: []
  });
  plat.setDoc('ops_vouchers_cash/PC_REFUND_5005', {
    voucherNo: 'PC0099',
    voucherType: 'PC',
    direction: 'OUT',
    businessCategory: 'customer_refund',
    category30: 'HOAN_TIEN_KHACH',
    orderCode: 'TIMESBK5005',
    dataEnv: 'pilot',
    amount: 3000000,
    status: 'confirmed'
  });
  const refundBlocked = await call(tokens.ktth, { action: 'uncancel_order', orderCode: 'TIMESBK5005', reason: 'Thu hoan huy' });
  assert.equal(refundBlocked.status, 409);
  assert.equal(refundBlocked.body.error, 'UNCANCEL_BLOCKED_REFUND_DISBURSED');

  // Soft-Warnings (3 warnings: commit/room, existing PT+VAT, attached supplier voucher) -> requires confirmation
  plat.setDoc('ops_orders/TIMESBK5006', {
    orderCode: 'TIMESBK5006',
    dataEnv: 'pilot',
    status: 'cancelled',
    isLocked: false,
    checkOut: '2027-06-10',
    primarySupplierCodeRef: 'CONF-5006',
    supplierRoomReleased: true,
    allotmentTag: 'COMMIT_2027',
    actualReceived: 4000000,
    actualPaid: 1000000,
    customerRefundPaid: 0,
    loyaltySyncState: 'NONE',
    needsInvoice: true,
    vatStatus: 'requested',
    supplierVoucherRefundReviewStatus: 'PENDING_REVIEW',
    guestRepName: 'Khach Warnings',
    salesEmail: 'sales1@timestravel.vn',
    itemIds: []
  });
  plat.setDoc('ops_vouchers_cash/PT_5006', {
    voucherNo: 'PT0506',
    voucherType: 'PT',
    direction: 'IN',
    orderCode: 'TIMESBK5006',
    dataEnv: 'pilot',
    amount: 4000000,
    status: 'confirmed'
  });

  // Without acknowledgeWarnings -> returns 200 requiresConfirmation=true, 3 warnings, status stays cancelled
  const warnPreview = await call(tokens.ktth, { action: 'uncancel_order', orderCode: 'TIMESBK5006', reason: 'Khach giu lai phong' });
  assert.equal(warnPreview.status, 200);
  assert.equal(warnPreview.body.ok, false);
  assert.equal(warnPreview.body.requiresConfirmation, true);
  assert.equal(warnPreview.body.warnings.length, 3);
  assert.equal(plat.getDoc('ops_orders/TIMESBK5006').status, 'cancelled');

  // With acknowledgeWarnings but short reason -> 400
  const shortReason = await call(tokens.ktth, { action: 'uncancel_order', orderCode: 'TIMESBK5006', acknowledgeWarnings: true, reason: 'ok' });
  assert.equal(shortReason.status, 400);
  assert.equal(shortReason.body.error, 'UNCANCEL_REASON_TOO_SHORT');

  // Confirmed uncancel by KTTH -> restores status, logs audit, ZERO side effects
  const vouchersBefore = plat.listByCol('ops_vouchers_cash').length;
  const outboxBefore = plat.listByCol('ops_outbound_outbox').length;
  const loyaltyBefore = plat.listByCol('ops_sales_points_ledger').length;

  const okUncancel = await call(tokens.ktth, {
    action: 'uncancel_order',
    orderCode: 'TIMESBK5006',
    acknowledgeWarnings: true,
    reason: 'Khách xác nhận vẫn đi đúng lịch'
  });
  assert.equal(okUncancel.status, 200);
  assert.equal(okUncancel.body.ok, true);
  assert.equal(okUncancel.body.restoredStatus, 'confirmed');
  assert.deepEqual(okUncancel.body.sideEffects, { vouchersMutated: false, loyaltyMutated: false, emailSent: false });

  const updatedDoc = plat.getDoc('ops_orders/TIMESBK5006');
  assert.equal(updatedDoc.status, 'confirmed');
  assert.equal(updatedDoc.actualReceived, 4000000, 'Money must NOT be reversed');
  assert.equal(updatedDoc.actualPaid, 1000000, 'Supplier payment must NOT be reversed');
  assert.equal(updatedDoc.loyaltySyncState, 'NONE', 'Loyalty must NOT be credited');
  assert.equal(updatedDoc.uncancelledBy, 'ktth@timestravel.vn');
  assert.equal(updatedDoc.uncancelReason, 'Khách xác nhận vẫn đi đúng lịch');
  assert.ok(updatedDoc.uncancelledAt);
  assert.equal(plat.listByCol('ops_vouchers_cash').length, vouchersBefore, '0 new vouchers created');
  assert.equal(plat.listByCol('ops_outbound_outbox').length, outboxBefore, '0 emails queued');
  assert.equal(plat.listByCol('ops_sales_points_ledger').length, loyaltyBefore, '0 loyalty points touched');
  assert.ok(plat.listByCol('ops_audit_logs').some((l) => l.data.action === 'uncancel_order' && l.data.entityId === 'TIMESBK5006'));

  // Clean order without warnings can be uncancelled directly by Founder -> restoredStatus 'confirmed'
  const cleanOk = await call(tokens.founder, {
    action: 'uncancel_order',
    orderCode: 'TIMESBK5001',
    reason: 'Khôi phục đơn sạch'
  });
  assert.equal(cleanOk.status, 200);
  assert.equal(cleanOk.body.restoredStatus, 'confirmed');
});

test('TC04: M35.15/16/17 Order customerSource create/edit/filter/preserve-empty & compact vatSummary (no guestRepName fallback)', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  const env = makeEnv();
  const tokens = await seedActorsAndTokens(edgeAuth, plat);

  const call = async (jwt, body) => {
    const res = await ordersMod.onRequestPost({ request: makeReq(jwt, body), env, fetcher: plat.fetcher });
    return { status: res.status, body: await res.json() };
  };

  // Seed supplier so create_quick / create_detailed pass catalog supplier check
  plat.setDoc('ops_suppliers/KS0001', {
    supplierCode: 'KS0001',
    name: 'Khach San Test',
    serviceType: 'hotel',
    active: true
  });

  // 1. Strict create without customerSource -> 400 CUSTOMER_SOURCE_REQUIRED
  const missingSrc = await call(tokens.sales, {
    action: 'create_quick',
    strictCustomerSource: true,
    guestRepName: 'Nguyen Van A',
    supplierCode: 'KS0001',
    checkIn: '2027-04-01',
    checkOut: '2027-04-03',
    roomsCount: 1,
    totalReceivable: 3000000
  });
  assert.equal(missingSrc.status, 400);
  assert.equal(missingSrc.body.error, 'CUSTOMER_SOURCE_REQUIRED');

  // 2. Invalid customerSource='all' -> 400 INVALID_CUSTOMER_SOURCE
  const invalidSrc = await call(tokens.sales, {
    action: 'create_quick',
    strictCustomerSource: true,
    customerSource: 'all',
    guestRepName: 'Nguyen Van A',
    supplierCode: 'KS0001',
    checkIn: '2027-04-01',
    checkOut: '2027-04-03',
    roomsCount: 1,
    totalReceivable: 3000000
  });
  assert.equal(invalidSrc.status, 400);
  assert.equal(invalidSrc.body.error, 'INVALID_CUSTOMER_SOURCE');

  // 3. Create with fanpage & online_web (from CTV request) & legacy (empty source)
  const fpOrder = await call(tokens.sales, {
    action: 'create_quick',
    strictCustomerSource: true,
    customerSource: 'Nguồn FanPage',
    guestRepName: 'Khach Luu Tru Ten Khac',
    supplierCode: 'KS0001',
    checkIn: '2027-04-01',
    checkOut: '2027-04-03',
    roomsCount: 1,
    totalReceivable: 4000000
  });
  assert.equal(fpOrder.status, 201);
  assert.equal(fpOrder.body.order.customerSource, 'fanpage');
  assert.equal(fpOrder.body.order.customerSourceLabel, 'Nguồn Fanpage');
  const fpCode = fpOrder.body.orderCode;

  const webOrder = await call(tokens.sales, {
    action: 'create_quick',
    sourceCtvRequestId: 'REQ_CTV_001',
    guestRepName: 'Khach Web CTV',
    supplierCode: 'KS0001',
    checkIn: '2027-04-02',
    checkOut: '2027-04-04',
    roomsCount: 1,
    totalReceivable: 5000000
  });
  assert.equal(webOrder.status, 201);
  assert.equal(webOrder.body.order.customerSource, 'online_web');
  assert.equal(webOrder.body.order.customerSourceLabel, 'Nguồn online (từ Web)');

  const legacyOrder = await call(tokens.sales, {
    action: 'create_quick',
    guestRepName: 'Khach Don Cu',
    supplierCode: 'KS0001',
    checkIn: '2027-04-05',
    checkOut: '2027-04-06',
    roomsCount: 1,
    totalReceivable: 2000000
  });
  assert.equal(legacyOrder.status, 201);
  assert.equal(legacyOrder.body.order.customerSource, '', 'Legacy order without source must stay empty, NEVER personal');
  const legacyCode = legacyOrder.body.orderCode;

  // Editing legacy order header without touching customerSource keeps it ''
  const editLegacy = await call(tokens.sales, {
    action: 'update_header',
    orderCode: legacyCode,
    patch: { guestRepName: 'Khach Don Cu Sua' }
  });
  assert.equal(editLegacy.status, 200);
  assert.equal(plat.getDoc(`ops_orders/${legacyCode}`).customerSource, '');

  // Attach VAT request to fpCode with recipient name DIFFERENT from guestRepName
  const fpDoc = plat.getDoc(`ops_orders/${fpCode}`);
  plat.setDoc(`ops_orders/${fpCode}`, { ...fpDoc, needsInvoice: true, vatStatus: 'requested', invoiceRequestId: `VAT-${fpCode}` });
  plat.setDoc(`ops_invoice_requests/VAT-${fpCode}`, {
    requestId: `VAT-${fpCode}`,
    orderCode: fpCode,
    dataEnv: 'pilot',
    status: 'requested',
    buyerType: 'business',
    companyName: 'CONG TY TNHH HOA DON VAT',
    taxCode: '0100109106',
    requestedAmount: 4000000,
    invoiceContent: 'Dịch vụ lưu trú khách sạn'
  });

  // List filtered by customerSource='fanpage' returns ONLY fpCode + compact vatSummary (companyName != guestRepName)
  const listFp = await call(tokens.ktth, { action: 'list', customerSource: 'fanpage' });
  assert.equal(listFp.status, 200);
  assert.equal(listFp.body.orders.length, 1);
  assert.equal(listFp.body.orders[0].orderCode, fpCode);
  assert.equal(listFp.body.orders[0].customerSource, 'fanpage');
  assert.equal(listFp.body.orders[0].customerSourceLabel, 'Nguồn Fanpage');
  assert.ok(listFp.body.orders[0].vatSummary, 'Must include compact vatSummary');
  assert.equal(listFp.body.orders[0].vatSummary.companyName, 'CONG TY TNHH HOA DON VAT');
  assert.equal(listFp.body.orders[0].vatSummary.taxCode, '0100109106');
  assert.equal(listFp.body.orders[0].vatSummary.requestedInvoiceAmount, 4000000);
  assert.equal(listFp.body.orders[0].vatSummary.buyerType, 'business');
  assert.equal(listFp.body.orders[0].vatSummary.invoiceContent, 'Dịch vụ lưu trú khách sạn');
  assert.notEqual(listFp.body.orders[0].vatSummary.buyerName, 'Khach Luu Tru Ten Khac');

  // List filtered by customerSource='personal' MUST NOT include legacy empty order
  const listPersonal = await call(tokens.ktth, { action: 'list', customerSource: 'personal' });
  assert.equal(listPersonal.status, 200);
  assert.equal(listPersonal.body.orders.length, 0);

  // List filtered by customerSource='all' returns all 3 orders
  const listAll = await call(tokens.ktth, { action: 'list', customerSource: 'all' });
  assert.equal(listAll.status, 200);
  assert.equal(listAll.body.orders.length, 3);
});

test('TC05: M35.17 ops-customers.js 6 sources, strict 4 required fields & duplicate phone check', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const custMod = await loadEsm('functions', 'api', 'ops-customers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(SHARED_RSA.pubJwk);
  const env = makeEnv();
  const tokens = await seedActorsAndTokens(edgeAuth, plat);

  const callCust = async (jwt, body) => {
    const res = await custMod.onRequestPost({
      request: makeReq(jwt, body, 'https://ctv.timestravel.vn/api/ops-customers'),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  // Missing customerType in strictRequired mode -> 400
  const noType = await callCust(tokens.sales, {
    action: 'create',
    strictRequired: true,
    customer: { name: 'Khach A', phone: '0905123456', customerSource: 'zalo_oa' }
  });
  assert.equal(noType.status, 400);
  assert.equal(noType.body.error, 'CUSTOMER_TYPE_REQUIRED');

  // Missing phone in strictRequired mode -> 400
  const noPhone = await callCust(tokens.sales, {
    action: 'create',
    strictRequired: true,
    customer: { customerType: 'RETAIL', name: 'Khach A', phone: '', customerSource: 'zalo_oa' }
  });
  assert.equal(noPhone.status, 400);
  assert.equal(noPhone.body.error, 'CUSTOMER_PHONE_REQUIRED');

  // Missing customerSource in strictRequired mode -> 400
  const noSrc = await callCust(tokens.sales, {
    action: 'create',
    strictRequired: true,
    customer: { customerType: 'RETAIL', name: 'Khach A', phone: '0905123456', customerSource: '' }
  });
  assert.equal(noSrc.status, 400);
  assert.equal(noSrc.body.error, 'CUSTOMER_SOURCE_REQUIRED');

  // Invalid customerSource='all' in strictRequired mode -> 400
  const badSrc = await callCust(tokens.sales, {
    action: 'create',
    strictRequired: true,
    customer: { customerType: 'RETAIL', name: 'Khach A', phone: '0905123456', customerSource: 'all' }
  });
  assert.equal(badSrc.status, 400);
  assert.equal(badSrc.body.error, 'INVALID_CUSTOMER_SOURCE');

  // Valid create with all 4 required fields -> 200 with canonical label 'Nguồn Zalo OA'
  const okCust = await callCust(tokens.sales, {
    action: 'create',
    strictRequired: true,
    customer: { customerType: 'RETAIL', name: 'Khach Zalo OA', phone: '0905123456', customerSource: 'Zalo OA' }
  });
  assert.equal(okCust.status, 200);
  assert.equal(okCust.body.customer.customerSource, 'zalo_oa');
  assert.equal(okCust.body.customer.customerSourceLabel, 'Nguồn Zalo OA');
  assert.equal(okCust.body.customer.sourceChannelLabel, 'Nguồn Zalo OA');

  // Duplicate phone in same Sales list -> 409 CUSTOMER_ALREADY_IN_YOUR_LIST
  const dupCust = await callCust(tokens.sales, {
    action: 'create',
    strictRequired: true,
    customer: { customerType: 'RETAIL', name: 'Khach Trung SDT', phone: '0905123456', customerSource: 'fanpage' }
  });
  assert.equal(dupCust.status, 409);
  assert.equal(dupCust.body.error, 'CUSTOMER_ALREADY_IN_YOUR_LIST');
});

test('TC06: OpsClient.js uncancelOrder & getOrderVatSummary + ZERO Unicode Emoji', async () => {
  const { OpsClient } = await loadEsm('src', 'utils', 'OpsClient.js');
  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'tok_test',
    transport: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body || '{}') });
      return new Response(JSON.stringify({ ok: true, echoed: true }), { status: 200 });
    }
  });

  await client.uncancelOrder('TIMESBK99', { reason: 'Khach giu phong', acknowledgeWarnings: true });
  await client.getOrderVatSummary('TIMESBK99');

  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.endsWith('/api/ops-orders'));
  assert.equal(calls[0].body.action, 'uncancel_order');
  assert.equal(calls[0].body.orderCode, 'TIMESBK99');
  assert.equal(calls[0].body.acknowledgeWarnings, true);

  assert.ok(calls[1].url.endsWith('/api/ops-invoices'));
  assert.equal(calls[1].body.action, 'get_order_vat_summary');
  assert.equal(calls[1].body.orderCode, 'TIMESBK99');

  // ZERO Unicode Emoji check in src/utils/OpsClient.js
  const srcText = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'OpsClient.js'), 'utf8');
  const emojiMatch = srcText.match(/\p{Extended_Pictographic}/gu);
  assert.equal(emojiMatch, null, `src/utils/OpsClient.js must contain ZERO Unicode Emoji, found: ${JSON.stringify(emojiMatch)}`);
});
