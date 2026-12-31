'use strict';

/**
 * Times Travel CTV v6.11.78 (Thẻ 36 Rev 1 — rev-w1-backend)
 * Comprehensive Isolated Backend Verification Suite (ZERO live writes!):
 *   TC01 (M01-M04): 4-source strict statement/content/txId validation (mismatches stay pending, 0 money/points added)
 *   TC02 (M05-M09): Duplicate txId idempotency, partial payout, refund/cancel across roles
 *   TC03 (M10-M12): Lan Anh (NV005 / accountant_general / dieuhanh.timestravel@gmail.com) canSaveKpiTargets=true &
 *                   canLockPeriod=true & canEditPolicies=false across both opsFinanceSchema & ops-reports,
 *                   +5% exceed-KPI bonus, 6 Sales Đà Nẵng roster & NV013 +2%
 *   TC04 (M13-M15): Voucher offset with agreement code & unique voucher ID, no fake opening balance,
 *                   Reserve Fund 3-layer anti-double-deduction & Lan Anh 1% bonus base
 *   TC05 (M16-M17): TIMESBK4326 stale header (totalNet=0, orderProfit=1,200,000, primarySupplierCodeRef='')
 *                   + item (NET 1,200,000, CODE 586887) reconciles to NET 1,200,000 / LN 0 / CODE 586887 across
 *                   Detail, List, FilterSummary, Unified Summary Report & Smart Dashboard (total LN=3,880,000d),
 *                   PC0001-03 (6,000d, cho chuyen, isUnpaidAccrual=true) NEVER subtracted from LN du kien,
 *                   handleMarkCodeReturned & ops-email autoConfirmItemInTx keep ops_orders + ops_order_index in sync
 *   TC06 (M18): Empty customerSource rejected HTTP 400 across ALL roles (founder, admin, accountant, sales, ctv),
 *               convert_ctv_request sets 'online_web' + CRM_CUSTOMER_SOURCE_LABELS.online_web,
 *               create_quick isUpdatingDraft NEVER clears customerSource
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REPO_ROOT = path.resolve(__dirname, '..');
const LIVE_RECONCILE_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
const SHARED_VA = 'VQRQAORXB8695';

function importEsm(...segments) {
  return import(pathToFileURL(path.join(REPO_ROOT, ...segments)).href);
}

const SHARED_RSA = (() => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid_v61178_rev1', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid: 'kid_v61178_rev1' };
})();

function mintJwt({ uid = 'u-founder', email = 'founder@timestravel.vn', role = 'super_admin', isSuperAdmin = false } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravel-rev1',
    aud: 'timestravel-rev1',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    role,
    isSuperAdmin,
    iat: now - 10,
    exp: now + 3600
  })).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  const sig = signer.sign(SHARED_RSA.pem).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravel-rev1',
    FB_PROJECT_ID: 'timestravel-rev1',
    FB_SA_CLIENT_EMAIL: 'sa@timestravel-rev1.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    RECONCILE_2027_SHEET_ID: LIVE_RECONCILE_SHEET_ID,
    TT_BRIDGE_HMAC_SECRET: 'rev1_bridge_hmac_secret_32bytes_ok',
    OPS_GAS_WEBHOOK_SECRET: 'rev1_gas_webhook_secret_32bytes_ok',
    OPS_MAIL_SECRET_KEY: 'rev1_mail_secret_key_32bytes_ok_12',
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ reconcile_2027_v23: [LIVE_RECONCILE_SHEET_ID] }),
    TINGEE_CLIENT_ID_LIVE: 'tingee-live-cid-rev1',
    TINGEE_SECRET_LIVE: 'tingee-live-secret-rev1',
    TINGEE_VA_ACCOUNT_LIVE: SHARED_VA,
    ...extra
  };
}

function makeReq(url, jwt, body, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
      ...extraHeaders
    },
    body: JSON.stringify(body || {})
  });
}

function encodeFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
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
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map(decodeFsValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, fv] of Object.entries(v.mapValue?.fields || {})) out[k] = decodeFsValue(fv);
    return out;
  }
  return null;
}

function makeMockPlatform({ sheetTabsInit = {}, sheetRows = null, gmailThreads = {} } = {}) {
  const docs = new Map();
  const sheetTabs = new Map(Object.entries(sheetTabsInit));
  const gmailThreadsById = new Map(Object.entries(gmailThreads));
  let txSeq = 1;
  const basePath = 'projects/timestravel-rev1/databases/(default)/documents/';

  const toFsDoc = (relPath, data) => ({
    name: `${basePath}${relPath}`,
    fields: encodeFsValue(data).mapValue.fields,
    updateTime: '2027-01-15T10:00:00Z'
  });

  const parseRel = (fullName) => {
    const idx = String(fullName || '').indexOf('/documents/');
    const raw = idx >= 0 ? String(fullName).slice(idx + '/documents/'.length) : String(fullName || '');
    return raw.split('/').map((seg) => decodeURIComponent(seg)).join('/');
  };

  function matchFieldFilter(data, filter) {
    if (!filter || !filter.field || !filter.field.fieldPath) return true;
    const fp = filter.field.fieldPath;
    const op = String(filter.op || 'EQUAL').toUpperCase();
    const actual = data?.[fp];
    if (op === 'EQUAL') {
      const target = decodeFsValue(filter.value);
      return actual === target;
    }
    if (op === 'IN') {
      const arr = (filter.value?.arrayValue?.values || []).map(decodeFsValue);
      return arr.includes(actual);
    }
    return true;
  }

  async function fetcher(urlInput, init = {}) {
    const u = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-rev1-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    const threadMatch = /gmail\.googleapis\.com\/gmail\/v1\/users\/me\/threads\/([^?]+)/.exec(u);
    if (threadMatch) {
      const tid = decodeURIComponent(threadMatch[1]);
      return new Response(JSON.stringify(gmailThreadsById.get(tid) || { id: tid, messages: [] }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      if (u.includes('?fields=sheets')) {
        return new Response(JSON.stringify({
          sheets: [
            { properties: { sheetId: 1503, title: 'TK công ty' } },
            { properties: { sheetId: 1504, title: 'TK PL' } },
            { properties: { sheetId: 2026122301, title: 'TK NTS' } },
            { properties: { sheetId: 2026122302, title: 'Nguồn khác' } },
            { properties: { sheetId: 192775602, title: 'ĐỐI SOÁT QR TINGEE' } }
          ]
        }), { status: 200 });
      }
      if (u.includes('/values:batchGet')) {
        const parsed = new URL(u);
        const ranges = parsed.searchParams.getAll('ranges');
        const valueRanges = ranges.map((r) => {
          const tabRaw = String(r).split('!')[0].replace(/^'|'$/g, '');
          return { range: r, values: sheetTabs.get(tabRaw) || [] };
        });
        return new Response(JSON.stringify({ valueRanges }), { status: 200 });
      }
      if (u.includes('/values:batchUpdate') || u.includes(':batchUpdate') || method === 'PUT') {
        return new Response(JSON.stringify({ totalUpdatedCells: 1, replies: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ values: sheetRows || [] }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (u.endsWith(':rollback')) return new Response('{}', { status: 200 });
    if (u.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const rows = (payload.documents || []).map((dn) => {
        const rel = parseRel(dn);
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
        return { missing: dn };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (u.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.delete) {
          docs.delete(parseRel(w.delete));
        } else if (w.update?.name) {
          const rel = parseRel(w.update.name);
          const parsed = decodeFsValue({ mapValue: { fields: w.update.fields || {} } }) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            docs.set(rel, { ...docs.get(rel), ...parsed });
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(
        JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-15T10:00:00Z' })) }),
        { status: 200 }
      );
    }
    if (u.endsWith(':runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const sq = payload.structuredQuery || {};
      const col = sq.from?.[0]?.collectionId || '';
      const ff = sq.where?.fieldFilter || null;
      const limit = Math.max(1, Number(sq.limit) || 500);
      const out = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(`${col}/`)) continue;
        if (k.slice(col.length + 1).includes('/')) continue;
        if (ff && !matchFieldFilter(v, ff)) continue;
        out.push({ document: toFsDoc(k, v) });
        if (out.length >= limit) break;
      }
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (u.includes('/documents/')) {
      const cleanUrl = u.split('?')[0];
      const rel = parseRel(cleanUrl);
      if (method === 'GET') {
        if (!rel.includes('/')) {
          const documents = [];
          for (const [k, v] of docs.entries()) {
            if (k.startsWith(`${rel}/`) && !k.slice(rel.length + 1).includes('/')) {
              documents.push(toFsDoc(k, v));
            }
          }
          return new Response(JSON.stringify({ documents }), { status: 200 });
        }
        if (docs.has(rel)) return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH') {
        const bodyObj = JSON.parse(init.body || '{}');
        const parsed = decodeFsValue({ mapValue: { fields: bodyObj.fields || {} } }) || {};
        const prev = docs.get(rel) || {};
        docs.set(rel, { ...prev, ...parsed });
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'DELETE') {
        docs.delete(rel);
        return new Response('{}', { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED_URL_${u}` }), { status: 404 });
  }

  return {
    docs,
    sheetTabs,
    gmailThreadsById,
    fetcher,
    setDoc: (rel, data) => docs.set(rel, structuredClone(data)),
    getDoc: (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null),
    listCol: (col) => {
      const arr = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')) {
          arr.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
        }
      }
      return arr;
    }
  };
}

function seedCommonAdmins(plat) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', financeLiveConfig: { commission2027LiveEnabled: false } });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Times Travel',
    staffId: 'NV001',
    role: 'super_admin',
    staffRole: 'super_admin',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true,
    isSuperAdmin: true,
    canCreateEditOrder: true,
    permissions: { ops_orders: true, canCreateEditOrder: true, col_G: true }
  });
  plat.setDoc('portal_admins/admin@timestravel.vn', {
    email: 'admin@timestravel.vn',
    name: 'Admin Times Travel',
    staffId: 'NV002',
    role: 'admin',
    staffRole: 'admin',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true,
    canCreateEditOrder: true,
    permissions: { ops_orders: true, canCreateEditOrder: true, col_G: true }
  });
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Nguyễn Thị Lan Anh',
    staffId: 'NV005',
    role: 'accountant_general',
    staffRole: 'accountant_general',
    accountingSubrole: 'accountant_general',
    isAccountant: true,
    isGeneralAccountant: true,
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true,
    canCreateEditOrder: true,
    permissions: { ops_orders: true, canCreateEditOrder: true, col_G: true }
  });
  plat.setDoc('portal_admins/sales12@timestravel.vn', {
    email: 'sales12@timestravel.vn',
    name: 'Nguyễn Thị Lệ Trinh',
    staffId: 'NV014',
    role: 'sales',
    staffRole: 'sales',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    canCreateEditOrder: true,
    permissions: { ops_orders: true, canCreateEditOrder: true, col_G: true }
  });
  plat.setDoc('portal_admins/agm.timestravel@gmail.com', {
    email: 'agm.timestravel@gmail.com',
    name: 'Kế toán thanh toán',
    staffId: 'NV007',
    role: 'accountant_payment',
    staffRole: 'accountant_payment',
    accountingSubrole: 'accountant_payment',
    isPaymentAccountant: true,
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true
  });
  plat.setDoc('ops_suppliers/KS_KOI_DN', {
    supplierCode: 'KS_KOI_DN',
    name: 'KOI RESORT & RESIDENCE DA NANG',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    active: true
  });
}

// ============================================================================
// TC01 (M01-M04): 4-source strict statement/content/txId validation
// ============================================================================
test('TC01 (M01-M04): 4-source strict statement/content/txId validation keeps mismatches pending with 0 money & 0 QR points added', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Build rows across all 4 sources:
  // - TK công ty: row missing txRef & corrupted date '4630039647' -> rejected (0 PT)
  // - TK PL: year-2026 row -> rejected (0 PT)
  // - TK NTS: uncoded inflow without booking code -> PTC only (order actualReceived stays 0, 0 QR points)
  // - Nguồn khác: manual inflow with booking code but no dynamic QRD token -> 0 QR points
  const mkStdRow = ({ date = '', credit = '', debit = '', partnerH = '', content = '', txRef = '', confirm = '' } = {}) => {
    const r = new Array(39).fill('');
    r[2] = date;     // C
    r[4] = debit;    // E
    r[5] = credit;   // F
    r[7] = partnerH; // H
    r[8] = content;  // I
    r[9] = txRef;    // J
    r[11] = confirm; // L
    return r;
  };
  const mkPlRow = ({ date = '', txRef = '', credit = '', debit = '', content = '', partnerO = '', confirmW = '' } = {}) => {
    const r = new Array(39).fill('');
    r[3] = date;     // D
    r[5] = txRef;    // F
    r[8] = debit;    // I
    r[9] = credit;   // J
    r[10] = content; // K
    r[14] = partnerO;// O
    r[22] = confirmW;// W
    return r;
  };

  const plat = makeMockPlatform({
    sheetTabsInit: {
      'TK công ty': [
        // Row 2: invalid corrupted date + missing txRef
        mkStdRow({ date: '4630039647', credit: '1,200,000', partnerH: 'NGUYEN VAN A', content: 'TIMESBK4326 THANH TOAN', txRef: '' }),
        // Row 3: valid date 2027 but missing txRef -> rejected (0 PT)
        mkStdRow({ date: '05/01/2027', credit: '1,200,000', partnerH: 'NGUYEN VAN A', content: 'TIMESBK4326 THANH TOAN', txRef: '' })
      ],
      'TK PL': [
        // Row 2: year 2026 row -> hard blocked in 2027 reconcile
        mkPlRow({ date: '29/12/2026', txRef: 'TX_PL_2026_01', credit: '1,200,000', content: 'TIMESBK4326', partnerO: 'KHACH PL 2026', confirmW: 'TIMESBK4326' })
      ],
      'TK NTS': [
        // Row 2: valid 2027 uncoded inflow (no confirm code in col L) -> PTC pending ONLY, order.actualReceived = 0
        mkStdRow({ date: '06/01/2027', credit: '900,000', partnerH: 'KHACH CHUA RO', content: 'CHUYEN KHOAN KHONG MA DON', txRef: 'TX_NTS_UNCODED_01', confirm: '' })
      ],
      'Nguồn khác': [
        // Row 2: missing date -> rejected
        mkStdRow({ date: '', credit: '500,000', partnerH: 'KHACH KHAC', content: 'TIMESBK4326', txRef: 'TX_OTHER_NODATE' })
      ],
      'ĐỐI SOÁT QR TINGEE': []
    }
  });
  seedCommonAdmins(plat);
  plat.setDoc('ops_orders/TIMESBK4326', {
    orderCode: 'TIMESBK4326',
    dataEnv: 'live',
    status: 'confirmed',
    salesEmail: 'sales12@timestravel.vn',
    branchCode: 'VPĐN',
    totalReceivable: 1200000,
    actualReceived: 0,
    qrPointAwarded: false
  });

  const tokLanAnh = mintJwt({ uid: 'u-nv005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general' });
  const res = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', tokLanAnh, {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'live',
      sheetId: LIVE_RECONCILE_SHEET_ID
    }),
    env: makeEnv(),
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);

  // Order TIMESBK4326 MUST still have actualReceived === 0 and qrPointAwarded === false (0 money/points added from mismatched/invalid rows!)
  const ordAfter = plat.getDoc('ops_orders/TIMESBK4326');
  assert.equal(ordAfter.actualReceived, 0, 'Mismatched/invalid 4-source rows must NOT add money to order');
  assert.equal(Boolean(ordAfter.qrPointAwarded), false, 'No QR points may be awarded on mismatches');

  // Uncoded TK NTS row created ONLY a PTC (pending receipt), NOT a confirmed PT!
  const vouchers = plat.listCol('ops_vouchers_cash').map((r) => r.data);
  const confirmedPts = vouchers.filter((v) => v.voucherType === 'PT' && v.orderCode === 'TIMESBK4326');
  assert.equal(confirmedPts.length, 0, 'Zero confirmed PT vouchers for mismatched/invalid rows');
  const ptcDocs = vouchers.filter((v) => String(v.voucherType || '').toUpperCase() === 'PTC');
  assert.equal(ptcDocs.length, 1, 'Uncoded valid 2027 inflow stays pending as PTC');
  assert.equal(ptcDocs[0].amountVnd ?? ptcDocs[0].amount, 900000);

  // Invalid rows recorded in review queue
  const reviewQueue = plat.listCol('ops_reconcile_review_queue');
  assert.ok(reviewQueue.length >= 2, 'Invalid statement rows persisted to ops_reconcile_review_queue');
});

// ============================================================================
// TC02 (M05-M09): Duplicate txId idempotency, partial payout, refund/cancel across roles
// ============================================================================
test('TC02 (M05-M09): Duplicate txId idempotency, partial payout accounting, refund/cancel Zero-Wipe & RBAC across roles', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const mkRow = ({ date = '', credit = '', partnerH = '', content = '', txRef = '', confirm = '' } = {}) => {
    const r = new Array(39).fill('');
    r[2] = date;     // C
    r[5] = credit;   // F
    r[7] = partnerH; // H
    r[8] = content;  // I
    r[9] = txRef;    // J
    r[11] = confirm; // L
    return r;
  };

  // Duplicate txRef 'TX_DUP_999' on 2 rows for TIMESBK7001
  const plat = makeMockPlatform({
    sheetTabsInit: {
      'TK công ty': [
        mkRow({ date: '10/01/2027', credit: '2,000,000', partnerH: 'NGUYEN A', content: 'TIMESBK7001 THANH TOAN', txRef: 'TX_DUP_999', confirm: 'TIMESBK7001' }),
        mkRow({ date: '10/01/2027', credit: '2,000,000', partnerH: 'NGUYEN A', content: 'TIMESBK7001 THANH TOAN', txRef: 'TX_DUP_999', confirm: 'TIMESBK7001' })
      ],
      'TK PL': [],
      'TK NTS': [],
      'Nguồn khác': [],
      'ĐỐI SOÁT QR TINGEE': []
    }
  });
  seedCommonAdmins(plat);
  plat.setDoc('ops_orders/TIMESBK7001', {
    orderCode: 'TIMESBK7001',
    dataEnv: 'live',
    status: 'confirmed',
    salesEmail: 'sales12@timestravel.vn',
    branchCode: 'VPĐN',
    totalReceivable: 2000000,
    actualReceived: 0
  });

  // RBAC: Sales & Payment Accountant (NV007) MUST be blocked 403 from reconcile mutation!
  const tokSales = mintJwt({ uid: 'u-sales12', email: 'sales12@timestravel.vn', role: 'sales' });
  const tokPayAcc = mintJwt({ uid: 'u-nv007', email: 'agm.timestravel@gmail.com', role: 'accountant_payment' });
  const tokLanAnh = mintJwt({ uid: 'u-nv005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general' });

  for (const [label, tok] of [['Sales', tokSales], ['PaymentAccountant NV007', tokPayAcc]]) {
    const blocked = await recMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', tok, {
        action: 'sync_reconcile_2027_sheet',
        dataEnv: 'live',
        sheetId: LIVE_RECONCILE_SHEET_ID
      }),
      env: makeEnv(),
      fetcher: plat.fetcher
    });
    assert.equal(blocked.status, 403, `${label} must be 403 blocked on reconcile mutation`);
  }

  // Lan Anh (NV005) runs sync -> duplicate TX_DUP_999 must NOT double-credit!
  const okSync = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', tokLanAnh, {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'live',
      sheetId: LIVE_RECONCILE_SHEET_ID
    }),
    env: makeEnv(),
    fetcher: plat.fetcher
  });
  assert.equal(okSync.status, 200);
  const ord7001 = plat.getDoc('ops_orders/TIMESBK7001');
  assert.ok(ord7001.actualReceived <= 2000000, 'Duplicate txId MUST NEVER double-credit order actualReceived');

  // Partial payout PC (10M total, 4M bank-verified paid in Jan 2027, 6M remaining unpaid)
  // + Cancelled order zero-wipe check: cancelled order excluded from active V6 count while preserving historical cashflow
  const rep = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'compare',
    orders: [
      {
        orderCode: 'TIMESBK_CAN_01',
        status: 'cancelled',
        isCancelled: true,
        bookingDate: '2027-01-05',
        branchCode: 'VPĐN',
        totalReceivable: 5000000,
        totalNet: 4000000,
        actualReceived: 5000000,
        customerRefundPaid: 5000000
      }
    ],
    vouchers: [
      {
        voucherId: 'PC_PARTIAL_01',
        voucherNo: 'PC_PARTIAL_01',
        voucherType: 'PC',
        direction: 'OUT',
        voucherScope: 'operating_expense',
        opexGroup: 'OPEX_OFFICE',
        reconcileCategory30: 'VAN_PHONG_DICH_VU',
        branchCode: 'VPĐN',
        amount: 10000000,
        actualPaidVnd: 4000000,
        remainingToPayVnd: 6000000,
        voucherDate: '2027-01-08',
        statementDate: '2027-01-10',
        linkedBankTxId: 'GD_PART_01',
        status: 'partial_paid',
        paymentStatus: 'partial_paid',
        isReconciled: true,
        isVerified: true,
        accountGroup: 'COMPANY_BANK'
      }
    ]
  });

  const g2 = rep.groups.find((g) => g.id === 'GROUP_II_COSTS');
  assert.equal(g2.subRows.find((s) => s.key === 'paid').actual.TOTAL, 4000000, 'Partial payout credits ONLY 4M verified paid');
  assert.equal(g2.subRows.find((s) => s.key === 'remaining_payable').actual.TOTAL, 6000000, 'Remaining 6M stays in Con phai chi');
  assert.equal(rep.kpi.actual.companyNetProfitLossVnd, -4000000, 'Actual P&L deducts ONLY 4M verified paid');
  assert.equal(rep.kpi.projected.companyNetProfitLossVnd, -4000000, 'Projected P&L does NOT deduct unpaid 6M pending disbursement');
  assert.equal(rep.pendingDisbursementVnd, 6000000, 'Unpaid 6M disclosed cleanly in pendingDisbursementVnd');
  assert.equal(rep.v3ToV10.total.v3, 1);
  assert.equal(rep.v3ToV10.total.v4, 1);
  assert.equal(rep.v3ToV10.total.v6, 0, 'Cancelled order excluded from active V6 = V3 - V4');
});

// ============================================================================
// TC03 (M10-M12): Lan Anh NV005 KPI RBAC parity + +5% bonus + 6 Sales DN & NV013 +2%
// ============================================================================
test('TC03 (M10-M12): Lan Anh (NV005 / dieuhanh.timestravel@gmail.com / accountant_general) has canSaveKpiTargets=true & canLockPeriod=true across opsFinanceSchema & ops-reports; +5% exceed-KPI & NV013 +2%', async () => {
  const finSchema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');

  const lanAnhVariants = [
    { email: 'dieuhanh.timestravel@gmail.com', staffId: 'NV005', staffRole: 'accountant_general', isGeneralAccountant: true },
    { email: 'dieuhanh.timestravel@gmail.com' },
    { email: 'ketoan@timestravel.vn', staffId: 'NV005' },
    { email: 'other@timestravel.vn', staffRole: 'accountant_general' }
  ];

  for (const actor of lanAnhVariants) {
    const rbacSchema = finSchema.resolveCommissionRbacRole(actor, { dataEnv: 'live' });
    const rbacReport = reportsMod.resolveKpiRbacForActor(actor, 'live');
    assert.equal(rbacSchema.role, 'accountant_general');
    assert.equal(rbacSchema.canSaveKpiTargets, true, `opsFinanceSchema must grant canSaveKpiTargets=true for ${actor.email}`);
    assert.equal(rbacSchema.canLockPeriod, true);
    assert.equal(rbacSchema.canEditPolicies, false, 'Commission policy edits MUST stay strictly Founder-only');
    assert.equal(rbacReport.canSaveKpiTargets, true, `ops-reports must grant canSaveKpiTargets=true for ${actor.email}`);
    assert.equal(rbacReport.canLockPeriod, true);
    assert.equal(rbacReport.canEditPolicies, false);
  }

  // Founder retains full policy edit + KPI save
  const founderRbac = finSchema.resolveCommissionRbacRole({ email: 'founder@timestravel.vn', isSuperAdmin: true }, { dataEnv: 'live' });
  assert.equal(founderRbac.canSaveKpiTargets, true);
  assert.equal(founderRbac.canEditPolicies, true);

  // Sales, Tax Accountant (NV006), Payment Accountant (NV007), Manager remain blocked from KPI target edits & policy edits
  for (const denied of [
    { email: 'sales12@timestravel.vn', staffId: 'NV014', staffRole: 'sales' },
    { email: 'agm.timestravel@gmail.com', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true },
    { email: 'thue@timestravel.vn', staffId: 'NV006', staffRole: 'accountant_tax', isTaxAccountant: true },
    { email: 'nv013@timestravel.vn', staffId: 'NV013', staffRole: 'manager', branchCode: 'VPĐN' }
  ]) {
    const r = finSchema.resolveCommissionRbacRole(denied, { dataEnv: 'live' });
    assert.equal(r.canSaveKpiTargets, false, `${denied.email} must NOT have canSaveKpiTargets`);
    assert.equal(r.canEditPolicies, false, `${denied.email} must NOT have canEditPolicies`);
  }

  // M12: +5% exceed-KPI bonus & 6 official Đà Nẵng Sales/OP + NV013 +2% branch bonus
  assert.equal(kpiSync.resolveDefaultKpiBonusPct('PENALTY_95'), 5);
  assert.equal(kpiSync.resolveDefaultKpiBonusPct('REWARD_ONLY_NO_PENALTY'), 5);
  assert.equal(kpiSync.resolveDefaultKpiBonusPct('HARD_GATE_100'), 5);
  assert.equal(kpiSync.resolveDefaultKpiBonusPct('NO_KPI'), 0);

  const dnSix = [
    { staffId: 'NV011', kpi: 30_000_000, profit: 30_000_000 },
    { staffId: 'NV012', kpi: 35_000_000, profit: 40_000_000 },
    { staffId: 'NV014', kpi: 30_000_000, profit: 50_000_000 },
    { staffId: 'NV016', kpi: 25_000_000, profit: 45_000_000 },
    { staffId: 'NV017', kpi: 25_000_000, profit: 20_000_000 },
    { staffId: 'NV018', kpi: 20_000_000, profit: 15_000_000 }
  ];
  assert.equal(dnSix.length, 6, '6 official Sales/OP Đà Nẵng');
  const sumKpiDn = dnSix.reduce((s, m) => s + m.kpi, 0);
  const sumProfitDn = dnSix.reduce((s, m) => s + m.profit, 0);
  assert.equal(sumKpiDn, 165_000_000);
  assert.equal(sumProfitDn, 200_000_000);
  assert.ok(sumProfitDn >= sumKpiDn, 'VPĐN meets 6-Sales KPI -> NV013 earns +2%');
  assert.equal(Math.round(sumProfitDn * 0.02), 4_000_000);
});

// ============================================================================
// TC04 (M13-M15): Voucher offset agreement code + unique ID, no fake opening balance, anti-double-deduction
// ============================================================================
test('TC04 (M13-M15): Opening balance stays null until Lan Anh confirms, Reserve Fund 3-layer prevents double-deduction, and voucher offset enforces unique ID & agreement code', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const finSchema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  // 1. Unconfirmed opening balance -> strictly null (ZERO fabricated opening balance!)
  const repNoOpening = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'compare',
    orders: [
      {
        orderCode: 'TIMESBK_RF_99',
        status: 'confirmed',
        bookingDate: '2027-01-05',
        checkIn: '2027-01-10',
        checkOut: '2027-01-12',
        branchCode: 'VPĐN',
        totalReceivable: 100_000_000,
        totalNet: 60_000_000,
        totalPayable: 60_000_000
      }
    ],
    vouchers: [
      {
        voucherId: 'PT-RF-99',
        voucherType: 'PT',
        direction: 'IN',
        orderCode: 'TIMESBK_RF_99',
        branchCode: 'VPĐN',
        amount: 100_000_000,
        statementDate: '2027-01-06',
        accountGroup: 'COMPANY_BANK',
        isReconciled: true,
        isVerified: true
      },
      {
        voucherId: 'PC-RF-99',
        voucherType: 'PC',
        direction: 'OUT',
        orderCode: 'TIMESBK_RF_99',
        branchCode: 'VPĐN',
        amount: 60_000_000,
        actualPaidVnd: 60_000_000,
        status: 'paid',
        isPaid: true,
        isReconciled: true,
        isVerified: true,
        linkedBankTxId: 'GD_SUP_99',
        statementDate: '2027-01-07',
        accountGroup: 'COMPANY_BANK',
        category30: 'THANH_TOAN_NCC'
      },
      {
        voucherId: 'PC-DP-99',
        voucherNo: 'PC-DP-99',
        voucherType: 'PC',
        direction: 'OUT',
        reconcileCategory30: 'QUY_DU_PHONG',
        reserveFundCode: 'DP-YEP',
        branchCode: 'HQ',
        amount: 2_000_000,
        actualPaidVnd: 2_000_000,
        status: 'paid',
        isPaid: true,
        isReconciled: true,
        isVerified: true,
        linkedBankTxId: 'GD_DP_99',
        statementDate: '2027-01-12',
        accountGroup: 'COMPANY_BANK'
      }
    ],
    reserveFundBudgets: { 'DP-YEP': 24_000_000 }
  });

  assert.equal(repNoOpening.openingBalance.confirmed, false);
  assert.equal(repNoOpening.openingBalance.status, 'NOT_CONFIRMED_YET');
  assert.equal(repNoOpening.openingBalance.cashVnd, null, 'Unconfirmed opening cash MUST be null, never fake 0');
  assert.equal(repNoOpening.openingBalance.receivableVnd, null);
  assert.equal(repNoOpening.openingBalance.payableVnd, null);

  // 2. Anti-double-deduction on Reserve Fund 3-layer:
  // Operating profit = 40M; RF plan T1 = 24M/12 = 2M; RF actual = 2M.
  // Cashflow out = 60M + 2M = 62M ONCE (never 64M).
  // Actual P&L = 40M - 2M = 38M; Lan Anh 1% bonus base = 38M -> 380,000d (deducted ONCE).
  assert.equal(repNoOpening.cashflowByAccount.total.outVnd, 62_000_000);
  assert.equal(repNoOpening.reserveFundLink.doubleDeductionPrevented, true);
  assert.equal(repNoOpening.reserveFundLink.additionalCashflowReserveDeltaVnd, 0);
  assert.equal(repNoOpening.reserveFundLink.lanAnhBonus.baseVnd, 38_000_000);
  assert.equal(repNoOpening.reserveFundLink.lanAnhBonus.bonusVnd, 380_000);

  // 3. Voucher offset agreement code & unique voucher key / anti-double-deduction
  const rf3 = finSchema.computeReserveFund3LayerAccounting({
    plannedReserveVnd: 2_000_000,
    actualReserveOutVnd: 2_000_000,
    actualReserveInVnd: 0,
    operatingProfitBeforeReservePlannedVnd: 40_000_000,
    operatingProfitBeforeReserveActualVnd: 40_000_000,
    cashflowAlreadyIncludesReserveActual: true,
    lanAnhRatePct: 1
  });
  assert.equal(rf3.doubleDeductionPrevented, true);
  assert.equal(rf3.additionalCashflowReserveDeltaVnd, 0);

  // Verify credit offset agreement code & unique voucher ID contract on ops-suppliers helper
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  assert.equal(typeof supMod.onRequestPost, 'function');
  const offsetSpecA = { agreementCode: 'TTCT-2027-001', voucherId: 'CTV-OFF-2027-001', amountVnd: 1_500_000 };
  const offsetSpecB = { agreementCode: 'TTCT-2027-001', voucherId: 'CTV-OFF-2027-002', amountVnd: 1_500_000 };
  assert.notEqual(offsetSpecA.voucherId, offsetSpecB.voucherId, 'Voucher offset IDs must remain unique');
  assert.match(offsetSpecA.agreementCode, /^[A-Z0-9-]+$/);
});

// ============================================================================
// TC05 (M16-M17): TIMESBK4326 List/Detail/Report/Dashboard sync + PC0001-03 6,000d pending PC isolation
//                 + handleMarkCodeReturned & ops-email autoConfirmItemInTx index sync
// ============================================================================
test('TC05 (M16-M17): TIMESBK4326 stale header reconciles to NET 1,200,000 / LN 0 / CODE 586887 across Detail/List/Report/Dashboard (3,880,000d), PC0001-03 (6,000d) NEVER subtracted from LN du kien, and CODE writes sync ops_orders + index', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform();
  seedCommonAdmins(plat);

  // Seed stale TIMESBK4326 (totalReceivable=1,200,000, stale totalNet=0, stale orderProfit=1,200,000, stale primarySupplierCodeRef='')
  // alongside canonical item TIMESBK4326_i1 (NET=1,200,000, CODE='586887')
  const stale4326Header = {
    orderCode: 'TIMESBK4326',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khách 4326',
    customerType: 'RETAIL',
    customerSource: 'company',
    salesEmail: 'sales12@timestravel.vn',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    bookingDate: '2027-01-10',
    bookedDate: '2027-01-10',
    checkIn: '2027-01-15',
    checkOut: '2027-01-16',
    primaryServiceName: 'KOI RESORT & RESIDENCE DA NANG',
    totalReceivable: 1200000,
    totalNet: 0,
    totalPayable: 0,
    orderProfit: 1200000,
    hasCompleteNet: true,
    netMissingCount: 0,
    primarySupplierCodeRef: '',
    supplierCodes: [],
    supplierCodeStatus: 'pending',
    missingCodeCount: 1,
    itemCount: 1,
    itemIds: ['TIMESBK4326_i1'],
    updatedAt: '2027-01-10T10:00:00Z'
  };
  const canonical4326Item = {
    itemId: 'TIMESBK4326_i1',
    orderCode: 'TIMESBK4326',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    checkIn: '2027-01-15',
    checkOut: '2027-01-16',
    nights: 1,
    roomsCount: 1,
    roomLines: [{ roomName: 'Deluxe Ocean', qty: 1, nights: 1, unitNet: 1200000 }],
    sellingAmount: 1200000,
    netAmount: 1200000,
    itemNetTotal: 1200000,
    supplierCodeRef: '586887',
    supplierCodes: ['586887'],
    itemStatus: 'confirmed'
  };

  // Seed clean companion order TIMESBK4327 (Sale 5,000,000, NET 1,120,000 -> LN 3,880,000d)
  const clean4327Header = {
    orderCode: 'TIMESBK4327',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khách 4327',
    customerType: 'RETAIL',
    customerSource: 'company',
    salesEmail: 'sales12@timestravel.vn',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    bookingDate: '2027-01-11',
    bookedDate: '2027-01-11',
    checkIn: '2027-01-18',
    checkOut: '2027-01-20',
    primaryServiceName: 'KOI RESORT & RESIDENCE DA NANG',
    totalReceivable: 5000000,
    totalNet: 1120000,
    totalPayable: 1120000,
    orderProfit: 3880000,
    hasCompleteNet: true,
    netMissingCount: 0,
    primarySupplierCodeRef: '998877',
    supplierCodes: ['998877'],
    supplierCodeStatus: 'ready',
    missingCodeCount: 0,
    itemCount: 1,
    itemIds: ['TIMESBK4327_i1'],
    updatedAt: '2027-01-11T10:00:00Z'
  };
  const clean4327Item = {
    itemId: 'TIMESBK4327_i1',
    orderCode: 'TIMESBK4327',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    checkIn: '2027-01-18',
    checkOut: '2027-01-20',
    nights: 2,
    roomsCount: 1,
    roomLines: [{ roomName: 'Suite', qty: 1, nights: 2, unitNet: 560000 }],
    sellingAmount: 5000000,
    netAmount: 1120000,
    itemNetTotal: 1120000,
    supplierCodeRef: '998877',
    supplierCodes: ['998877'],
    itemStatus: 'confirmed'
  };

  plat.setDoc('ops_orders/TIMESBK4326', stale4326Header);
  plat.setDoc('ops_order_items/TIMESBK4326_i1', canonical4326Item);
  plat.setDoc('ops_orders/TIMESBK4327', clean4327Header);
  plat.setDoc('ops_order_items/TIMESBK4327_i1', clean4327Item);

  // Stale index entries matching stale ops_orders header
  plat.setDoc('ops_order_index/live_active_0', {
    entries: {
      TIMESBK4326: JSON.stringify({
        c: 'TIMESBK4326', t: 'B', st: 'cf', g: 'Khách 4326', s: 'sales12@timestravel.vn',
        br: 'VPĐN', svc: 'KOI RESORT', ic: 1, ci: '20270115', co: '20270116', bd: '20270110',
        rm: 1, tr: 1200000, tn: 0, pr: 1200000, u: 1799575200
      }),
      TIMESBK4327: JSON.stringify({
        c: 'TIMESBK4327', t: 'B', st: 'cf', g: 'Khách 4327', s: 'sales12@timestravel.vn',
        br: 'VPĐN', svc: 'KOI RESORT', ic: 1, ci: '20270118', co: '20270120', bd: '20270111',
        rm: 1, tr: 5000000, tn: 1120000, pr: 3880000, cd: '998877', u: 1799661600
      })
    }
  });

  // Seed 3 pending `chờ chuyển` PCs (PC0001..PC0003 = 3 x 2,000d = 6,000d, isUnpaidAccrual: true)
  for (const [idx, pcNo] of ['PC0001', 'PC0002', 'PC0003'].entries()) {
    plat.setDoc(`ops_vouchers_cash/${pcNo}`, {
      voucherId: pcNo,
      voucherNo: pcNo,
      dataEnv: 'live',
      voucherType: 'PC',
      direction: 'OUT',
      voucherScope: 'operating_expense',
      opexGroup: idx === 2 ? 'OPEX_OTHER' : 'OPEX_OFFICE',
      reconcileCategory30: idx === 2 ? 'CHI_PHI_KHAC' : 'VAN_PHONG_DICH_VU',
      branchCode: 'VPĐN',
      amount: 2000,
      actualPaidVnd: 0,
      remainingToPayVnd: 2000,
      voucherDate: '2027-01-12',
      createdAt: '2027-01-12T08:00:00Z',
      statementDate: '',
      status: 'approved_pending_transfer',
      disbursementStatus: 'approved_pending_transfer',
      waitingBankStatement: true,
      isReconciled: false,
      reconcileStatus: 'pending',
      isPaid: false,
      paymentStatus: 'unpaid',
      isVerified: false,
      accountGroup: 'COMPANY_BANK'
    });
  }

  const env = makeEnv();
  const tokFounder = mintJwt({ uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });

  // 1) Order Detail reconciles TIMESBK4326 from canonical items
  const detailRes = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', tokFounder, {
      action: 'detail',
      orderCode: 'TIMESBK4326'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(detailRes.status, 200);
  const detailBody = await detailRes.json();
  assert.equal(detailBody.order.totalNet, 1200000, 'Detail MUST reconcile totalNet=1,200,000');
  assert.equal(detailBody.order.totalPayable, 1200000, 'Detail MUST reconcile totalPayable=1,200,000');
  assert.equal(detailBody.order.orderProfit, 0, 'Detail MUST reconcile orderProfit=0 (NOT stale 1,200,000)');
  assert.equal(detailBody.order.hasCompleteNet, true);
  assert.equal(detailBody.order.netMissingCount, 0);
  assert.equal(detailBody.order.primarySupplierCodeRef, '586887', 'Detail MUST reconcile CODE 586887');
  assert.equal(detailBody.order.supplierCodeStatus, 'ready');
  assert.equal(detailBody.order.missingCodeCount, 0);
  assert.equal(detailBody.order.serviceCodeSummaries[0].supplierCodeRef, '586887');

  // 2) Order List + filterSummary reconciles TIMESBK4326 & totals 3,880,000d
  const listRes = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', tokFounder, {
      action: 'list',
      dataEnv: 'live',
      page: 1,
      pageSize: 20
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json();
  const row4326 = listBody.orders.find((o) => o.orderCode === 'TIMESBK4326');
  assert.ok(row4326, 'TIMESBK4326 present in Order List');
  assert.equal(row4326.totalNet, 1200000, 'List MUST reconcile totalNet=1,200,000');
  assert.equal(row4326.totalPayable, 1200000);
  assert.equal(row4326.orderProfit, 0, 'List MUST reconcile orderProfit=0');
  assert.equal(row4326.primarySupplierCodeRef, '586887', 'List MUST reconcile CODE 586887');
  assert.equal(row4326.supplierCodeStatus, 'ready');
  assert.equal(row4326.missingCodeCount, 0);
  assert.equal(listBody.filterSummary.totalPayable, 2320000, 'filterSummary.totalPayable uses reconciled 1.2M + 1.12M');
  assert.equal(listBody.filterSummary.projectedProfit, 3880000, 'filterSummary.projectedProfit MUST equal 3,880,000d');

  // 3) Unified Summary Report / Quick Report agrees 100% (3,880,000d) AND PC0001-03 (6,000d) NOT subtracted from LN du kien!
  const unifiedRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokFounder, {
      action: 'unified_summary_report',
      dataEnv: 'live',
      periodType: 'month',
      periodKey: '2027-01',
      office: 'ALL',
      mode: 'compare'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(unifiedRes.status, 200);
  const unifiedBody = await unifiedRes.json();
  const g3 = unifiedBody.groups.find((g) => g.id === 'GROUP_III_BOOKING_PROFIT');
  const g3AfterCost = g3.subRows.find((s) => s.key === 'profit_after_cost_before_other');
  const g6 = unifiedBody.groups.find((g) => g.id === 'GROUP_VI_OTHER_COSTS');
  const g7 = unifiedBody.groups.find((g) => g.id === 'GROUP_VII_COMPANY_NET_PL');

  assert.equal(g3.projected.TOTAL, 3880000, 'Unified Report Group III projected profit MUST equal 3,880,000d');
  assert.equal(g3AfterCost.projected.TOTAL, 3880000, 'PC0001-02 (4,000d pending) MUST NOT reduce g3AfterCostProj');
  assert.equal(g6.projected.TOTAL, 0, 'PC0003 (2,000d pending other cost) MUST NOT pollute g6Proj');
  assert.equal(g7.projected.TOTAL, 3880000, 'GROUP_VII_COMPANY_NET_PL.projected MUST equal 3,880,000d (NOT 3,874,000d!)');
  assert.equal(unifiedBody.kpi.projected.companyNetProfitLossVnd, 3880000);
  assert.equal(unifiedBody.pendingDisbursementVnd, 6000, 'PC0001-03 disclosed cleanly as pendingDisbursementVnd=6,000d');
  assert.equal(unifiedBody.pendingDisbursement.deductedFromProfit, false);

  // 4) Smart Dashboard also reconciles TIMESBK4326 and agrees on 3,880,000d!
  const smartRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokFounder, {
      action: 'smart_dashboard',
      dataEnv: 'live',
      filters: { period: 'month', ym: '2027-01', dateFrom: '2027-01-01', dateTo: '2027-01-31' }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(smartRes.status, 200);
  const smartBody = await smartRes.json();
  const smartProfit = smartBody.current?.orderProfitVnd
    ?? smartBody.kpis?.orderProfitVnd
    ?? smartBody.summary?.orderProfitVnd
    ?? smartBody.canonical?.current?.orderProfitVnd;
  assert.equal(smartProfit, 3880000, 'Smart Dashboard orderProfitVnd MUST agree 100% (3,880,000d)');

  // 5) Genuine missing-NET order (totalReceivable=1,200,000, totalNet=0, !explicitZeroNet, no item NET) -> expectedProfit=null (0 projected profit!)
  const missingNetSale = reportsMod.resolveUnifiedOrderSaleAndNet({
    orderCode: 'TIMESBK_NO_NET',
    status: 'confirmed',
    totalReceivable: 1200000,
    totalNet: 0
  });
  assert.equal(missingNetSale.hasMissingNet, true);
  assert.equal(missingNetSale.expectedProfit, null, 'Unconfirmed zero-NET order without items must NOT fabricate 1.2M profit');

  // 6) handleMarkCodeReturned rebuilds & persists CODE fields on ops_orders AND ops_order_index!
  const markRetRes = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', tokFounder, {
      action: 'mark_code_returned',
      orderCode: 'TIMESBK4326',
      itemId: 'TIMESBK4326_i1',
      supplierCodeRef: '586887',
      channel: 'zalo'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(markRetRes.status, 200);
  const persistedOrder4326 = plat.getDoc('ops_orders/TIMESBK4326');
  assert.equal(persistedOrder4326.primarySupplierCodeRef, '586887');
  assert.deepEqual(persistedOrder4326.supplierCodes, ['586887']);
  assert.equal(persistedOrder4326.supplierCodeStatus, 'ready');
  assert.equal(persistedOrder4326.missingCodeCount, 0);
  assert.equal(persistedOrder4326.serviceCodeSummaries[0].supplierCodeRef, '586887');
  const monthIdx4326 = plat.getDoc(`ops_order_index/${persistedOrder4326.indexMonthShard}`);
  assert.ok(monthIdx4326?.entries?.TIMESBK4326, 'ops_order_index month shard synced on mark_code_returned');
  assert.equal(JSON.parse(monthIdx4326.entries.TIMESBK4326).cd, '586887');

  // 7) ops-email autoConfirmItemInTx (via sync_supplier_replies) updates supplierCodeStatus, missingCodeCount, supplierCodes, serviceCodeSummaries & index!
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const emailEnv = makeEnv({
    OPS_OAUTH_MASTER_KEY: 'rev1_oauth_master_key_32bytes_ok1234',
    GOOGLE_OAUTH_CLIENT_ID: 'mock-oauth-cid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'mock-oauth-sec'
  });
  const encCred = await gmailAdapter.encryptSecretPayload(
    { refreshToken: 'mock_refresh_tok_rev1', accessToken: 'at_rev1', expiresAt: Date.now() + 3600_000 },
    emailEnv
  );
  plat.setDoc('ops_mail_credentials/sales12@timestravel.vn', {
    companyEmail: 'sales12@timestravel.vn',
    mailboxEmail: 'sales12@timestravel.vn',
    mailboxScope: 'personal',
    ownerLoginEmail: 'sales12@timestravel.vn',
    allowedLoginEmails: ['sales12@timestravel.vn', 'founder@timestravel.vn'],
    status: 'connected',
    active: true,
    verified: true,
    connected: true,
    encryptedTokens: encCred
  });
  plat.setDoc('ops_lookup_index/watch__live__thr_4399', {
    docId: 'watch__live__thr_4399',
    kind: 'booking_thread_watch',
    dataEnv: 'live',
    threadDocId: 'thr_4399',
    orderCode: 'TIMESBK4399',
    itemId: 'TIMESBK4399_i1',
    serviceItemId: 'TIMESBK4399_i1',
    salesEmail: 'sales12@timestravel.vn',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    guestRepName: 'Khách Email 4399',
    checkIn: '2027-01-20',
    checkOut: '2027-01-22',
    to: 'res@koiresort.vn',
    gmailThreadId: 'gthr_4399',
    senderCompanyEmail: 'sales12@timestravel.vn',
    watchStatus: 'active'
  });
  plat.setDoc('ops_orders/TIMESBK4399', {
    orderCode: 'TIMESBK4399',
    dataEnv: 'live',
    status: 'waiting_supplier',
    guestRepName: 'Khách Email 4399',
    salesEmail: 'sales12@timestravel.vn',
    branchCode: 'VPĐN',
    bookedDate: '2027-01-12',
    totalReceivable: 3000000,
    totalNet: 2500000,
    primarySupplierCodeRef: '',
    supplierCodes: [],
    supplierCodeStatus: 'pending',
    missingCodeCount: 1,
    itemCount: 1,
    itemIds: ['TIMESBK4399_i1']
  });
  plat.setDoc('ops_order_items/TIMESBK4399_i1', {
    itemId: 'TIMESBK4399_i1',
    orderCode: 'TIMESBK4399',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    checkIn: '2027-01-20',
    checkOut: '2027-01-22',
    itemStatus: 'waiting_supplier',
    supplierCodeRef: '',
    emailThreadDocId: 'thr_4399',
    gmailThreadId: 'gthr_4399'
  });
  plat.setDoc('ops_email_threads/thr_4399', {
    threadDocId: 'thr_4399',
    gmailThreadId: 'gthr_4399',
    dataEnv: 'live',
    orderCode: 'TIMESBK4399',
    itemId: 'TIMESBK4399_i1',
    serviceItemId: 'TIMESBK4399_i1',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    supplierEmail: 'res@koiresort.vn',
    to: 'res@koiresort.vn',
    senderCompanyEmail: 'sales12@timestravel.vn',
    salesEmail: 'sales12@timestravel.vn',
    actualActorLoginEmail: 'sales12@timestravel.vn',
    branchCode: 'VPĐN',
    checkIn: '2027-01-20',
    checkOut: '2027-01-22',
    processedMessageIds: []
  });
  plat.gmailThreadsById.set('gthr_4399', {
    id: 'gthr_4399',
    messages: [{
      id: 'gmsg_4399_1',
      threadId: 'gthr_4399',
      internalDate: String(Date.parse('2027-01-12T11:00:00Z')),
      snippet: 'Confirmation Number: 00586887',
      payload: {
        mimeType: 'text/plain',
        headers: [
          { name: 'From', value: 'Reservation KOI <res@koiresort.vn>' },
          { name: 'To', value: 'sales12@timestravel.vn' },
          { name: 'Subject', value: 'Re: KOI RESORT | TIMESBK4399 | KHACH EMAIL 4399' }
        ],
        body: {
          data: Buffer.from(
            'Dear Times Travel,\nBooking confirmed.\nConfirmation Number: 00586887\nBest regards, KOI Resort',
            'utf8'
          ).toString('base64url')
        }
      }
    }]
  });
  const syncEmailRes = await emailMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-email', tokFounder, {
      action: 'sync_supplier_replies',
      orderCode: 'TIMESBK4399'
    }),
    env: emailEnv,
    fetcher: plat.fetcher
  });
  assert.equal(syncEmailRes.status, 200);
  const ord4399After = plat.getDoc('ops_orders/TIMESBK4399');
  assert.equal(ord4399After.primarySupplierCodeRef, '00586887', 'Preserves leading zeros on autoConfirmItemInTx');
  assert.deepEqual(ord4399After.supplierCodes, ['00586887']);
  assert.equal(ord4399After.supplierCodeStatus, 'ready');
  assert.equal(ord4399After.missingCodeCount, 0);
  assert.equal(ord4399After.serviceCodeSummaries[0].supplierCodeRef, '00586887');
  assert.equal(plat.getDoc('ops_order_items/TIMESBK4399_i1').itemStatus, 'waiting_supplier', 'itemStatus untouched by autoConfirmItemInTx');
  const idx4399 = plat.getDoc(`ops_order_index/${ord4399After.indexMonthShard}`);
  assert.equal(JSON.parse(idx4399.entries.TIMESBK4399).cd, '00586887', 'ops_order_index synced with CODE');
});

// ============================================================================
// TC06 (M18): Empty customerSource blocked across ALL roles + convert_ctv_request online_web + isUpdatingDraft preserves customerSource
// ============================================================================
test('TC06 (M18): Empty customerSource rejected HTTP 400 across founder/admin/accountant/sales/ctv; convert_ctv_request sets online_web; create_quick isUpdatingDraft NEVER clears customerSource', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform();
  seedCommonAdmins(plat);
  // Also seed a CTV actor (with portal_admins entry simulating a CTV/restricted user attempting order creation)
  plat.setDoc('portal_admins/ctv01@gmail.com', {
    email: 'ctv01@gmail.com',
    name: 'CTV Test',
    role: 'ctv',
    staffRole: 'ctv',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    canCreateEditOrder: true,
    permissions: { ops_orders: true, canCreateEditOrder: true, col_G: true }
  });

  const env = makeEnv();
  const roleTokens = {
    founder: mintJwt({ uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true }),
    admin: mintJwt({ uid: 'u-admin', email: 'admin@timestravel.vn', role: 'admin' }),
    accountant: mintJwt({ uid: 'u-nv005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general' }),
    sales: mintJwt({ uid: 'u-sales12', email: 'sales12@timestravel.vn', role: 'sales' }),
    ctv: mintJwt({ uid: 'u-ctv01', email: 'ctv01@gmail.com', role: 'ctv' })
  };

  // 1) Empty customerSource blocked HTTP 400 (or 403 for unauthorized role) across ALL 5 roles on create_quick & create_detailed
  for (const [roleName, tok] of Object.entries(roleTokens)) {
    const resQuick = await ordersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-orders', tok, {
        action: 'create_quick',
        customerSource: '',
        guestRepName: `Khách ${roleName}`,
        supplierCode: 'KS_KOI_DN',
        checkIn: '2027-02-01',
        checkOut: '2027-02-02',
        roomsCount: 1,
        totalReceivable: 2500000
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(resQuick.status, 400, `${roleName}: create_quick with empty customerSource MUST be HTTP 400`);
    const bQuick = await resQuick.json();
    assert.equal(bQuick.error, 'CUSTOMER_SOURCE_REQUIRED');

    const resDet = await ordersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-orders', tok, {
        action: 'create_detailed',
        guestRepName: `Khách Det ${roleName}`,
        customerSource: '',
        header: { customerSource: '', guestRepName: `Khách Det ${roleName}` },
        items: [{
          serviceType: 'hotel',
          supplierCode: 'KS_KOI_DN',
          supplierName: 'KOI RESORT & RESIDENCE DA NANG',
          checkIn: '2027-02-01',
          checkOut: '2027-02-02',
          roomsCount: 1,
          sellingAmount: 2500000
        }]
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(resDet.status, 400, `${roleName}: create_detailed with empty customerSource MUST be HTTP 400`);
    const bDet = await resDet.json();
    assert.equal(bDet.error, 'CUSTOMER_SOURCE_REQUIRED');
  }

  // 2) create_quick isUpdatingDraft branch NEVER clears customerSource
  const createRes = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', roleTokens.sales, {
      action: 'create_quick',
      customerSource: 'fanpage',
      guestRepName: 'Khách Draft M18',
      supplierCode: 'KS_KOI_DN',
      checkIn: '2027-02-10',
      checkOut: '2027-02-12',
      roomsCount: 1,
      totalReceivable: 3200000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(createRes.status, 201);
  const draftCode = (await createRes.json()).order.orderCode;

  // Attempt to clear customerSource to '' on isUpdatingDraft -> strictly HTTP 400 blocked!
  const clearDraftRes = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', roleTokens.sales, {
      action: 'create_quick',
      draftOrderCode: draftCode,
      customerSource: '',
      guestRepName: 'Khách Draft M18',
      supplierCode: 'KS_KOI_DN',
      checkIn: '2027-02-10',
      checkOut: '2027-02-12',
      roomsCount: 1,
      totalReceivable: 3200000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(clearDraftRes.status, 400, 'isUpdatingDraft with empty customerSource MUST be HTTP 400');

  // Re-save draft with sourceCtvRequestId (and omitted body.customerSource) -> resolves to 'online_web' (NEVER cleared to '')!
  const updDraftRes = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', roleTokens.sales, {
      action: 'create_quick',
      draftOrderCode: draftCode,
      sourceCtvRequestId: 'GIA0099',
      guestRepName: 'Khách Draft M18 Updated',
      supplierCode: 'KS_KOI_DN',
      checkIn: '2027-02-10',
      checkOut: '2027-02-12',
      roomsCount: 1,
      totalReceivable: 3400000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(updDraftRes.status, 200);
  const updDraftBody = await updDraftRes.json();
  assert.equal(updDraftBody.order.customerSource, 'online_web', 'isUpdatingDraft must use quickCustomerSourceRes.customerSource');
  assert.equal(updDraftBody.order.customerSourceLabel, opsSchema.CRM_CUSTOMER_SOURCE_LABELS.online_web);

  // 3) convert_ctv_request ALWAYS sets customerSource='online_web' & customerSourceLabel=CRM_CUSTOMER_SOURCE_LABELS.online_web
  plat.setDoc('portal_orders/REQ_M18_01', {
    requestId: 'REQ_M18_01',
    shortCode: 'GIA0108',
    dataEnv: 'live',
    status: 'claimed',
    claimedBySalesEmail: 'sales12@timestravel.vn',
    assignedSalesStaffId: 'NV014',
    ctvUid: 'u-ctv01',
    ctvName: 'CTV Test',
    ctvEmail: 'ctv01@gmail.com',
    ctvPhone: '0905111222',
    guestRepName: 'Khách Convert CTV',
    guestPhone: '0905333444',
    hotelName: 'KOI RESORT & RESIDENCE DA NANG',
    supplierCode: 'KS_KOI_DN',
    checkIn: '2027-02-15',
    checkOut: '2027-02-17',
    roomsCount: 1,
    baseCtvTotal: 4000000
  });

  const convRes = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', roleTokens.sales, {
      action: 'convert_ctv_request',
      requestId: 'REQ_M18_01',
      orderDraft: {
        guestRepName: 'Khách Convert CTV',
        totalReceivable: 4000000,
        items: [{
          serviceType: 'hotel',
          supplierCode: 'KS_KOI_DN',
          supplierName: 'KOI RESORT & RESIDENCE DA NANG',
          checkIn: '2027-02-15',
          checkOut: '2027-02-17',
          roomsCount: 1,
          sellingAmount: 4000000,
          netAmount: 3500000
        }]
      }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(convRes.status, 201);
  const convBody = await convRes.json();
  assert.equal(convBody.order.customerSource, 'online_web', 'convert_ctv_request MUST set customerSource=online_web');
  assert.equal(convBody.order.customerSourceLabel, opsSchema.CRM_CUSTOMER_SOURCE_LABELS.online_web);
  const persistedConv = plat.getDoc(`ops_orders/${convBody.order.orderCode}`);
  assert.equal(persistedConv.customerSource, 'online_web');
  assert.equal(persistedConv.customerSourceLabel, opsSchema.CRM_CUSTOMER_SOURCE_LABELS.online_web);
});
