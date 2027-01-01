'use strict';

/**
 * Times Travel CTV v6.11.77 (Tab 36 Batch 1/5 — P0 File Doi Soat 2027 Backend & GAS)
 * Isolated 12-Case Acceptance Suite (C01..C12) + GAS AutoSync VM Verification + Hygiene Gate.
 * Runs 100% isolated in-memory (0 writes to Live 2027 Firestore/Sheets).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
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
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid_t36_b1', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid: 'kid_t36_b1' };
})();

function mintJwt({ uid = 'u-nv005', email = 'dieuhanh.timestravel@gmail.com', role = 'accountant_general', isSuperAdmin = false } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravel-t36',
    aud: 'timestravel-t36',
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
    FIREBASE_PROJECT_ID: 'timestravel-t36',
    FB_PROJECT_ID: 'timestravel-t36',
    FB_SA_CLIENT_EMAIL: 'sa@timestravel-t36.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    RECONCILE_2027_SHEET_ID: LIVE_RECONCILE_SHEET_ID,
    TT_BRIDGE_HMAC_SECRET: 't36_super_secret_bridge_hmac_key_32bytes',
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ reconcile_2027_v23: [LIVE_RECONCILE_SHEET_ID] }),
    TINGEE_CLIENT_ID_LIVE: 'tingee-live-cid-t36',
    TINGEE_SECRET_LIVE: 'tingee-live-secret-t36-key',
    TINGEE_VA_ACCOUNT_LIVE: SHARED_VA,
    ...extra
  };
}

function makeReq(url, jwt, body, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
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

function makeMockPlatform(sheetTabsInit = {}) {
  const docs = new Map();
  const sheetTabs = new Map(Object.entries(sheetTabsInit));
  const sheetsBatchGetRanges = [];
  const sheetsValueUpdates = [];
  const sheetsColorUpdates = [];
  const qrSheetPuts = [];
  const firestoreBatchGetDocLists = [];
  let forceSheetsWriteErrorStatus = 0;
  let txSeq = 1;

  const basePath = 'projects/timestravel-t36/databases/(default)/documents/';
  const toFsDoc = (relPath, data) => ({
    name: `${basePath}${relPath}`,
    fields: encodeFsValue(data).mapValue.fields
  });
  const parseRel = (fullName) => {
    const idx = String(fullName || '').indexOf('/documents/');
    const raw = idx >= 0 ? String(fullName).slice(idx + '/documents/'.length) : String(fullName || '');
    return raw.split('/').map((seg) => decodeURIComponent(seg)).join('/');
  };

  async function fetcher(urlInput, init = {}) {
    const u = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-t36-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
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
        sheetsBatchGetRanges.push(...ranges);
        const valueRanges = ranges.map((r) => {
          const m = r.match(/^'([^']+)'!/);
          const tab = m ? m[1] : '';
          return { range: r, values: structuredClone(sheetTabs.get(tab) || []) };
        });
        return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID, valueRanges }), { status: 200 });
      }
      if (u.includes('/values:batchUpdate')) {
        if (forceSheetsWriteErrorStatus > 0) {
          return new Response(JSON.stringify({ error: { code: forceSheetsWriteErrorStatus, message: 'SIMULATED_503' } }), { status: forceSheetsWriteErrorStatus });
        }
        const payload = JSON.parse(init.body || '{}');
        sheetsValueUpdates.push(payload);
        return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID, totalUpdatedCells: (payload.data || []).length }), { status: 200 });
      }
      if (u.includes(':batchUpdate')) {
        if (forceSheetsWriteErrorStatus > 0) {
          return new Response(JSON.stringify({ error: { code: forceSheetsWriteErrorStatus, message: 'SIMULATED_503' } }), { status: forceSheetsWriteErrorStatus });
        }
        const payload = JSON.parse(init.body || '{}');
        sheetsColorUpdates.push(payload);
        return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID, replies: (payload.requests || []).map(() => ({})) }), { status: 200 });
      }
      if (u.includes('/values/') && method === 'GET') {
        const existingQrRows = sheetTabs.get('ĐỐI SOÁT QR TINGEE') || [];
        return new Response(JSON.stringify({
          range: "'ĐỐI SOÁT QR TINGEE'!A2:O100",
          majorDimension: 'ROWS',
          values: structuredClone(existingQrRows)
        }), { status: 200 });
      }
      if (u.includes('/values/') && method === 'PUT') {
        const payload = JSON.parse(init.body || '{}');
        qrSheetPuts.push({ url: u, payload });
        const cur = sheetTabs.get('ĐỐI SOÁT QR TINGEE') || [];
        if (Array.isArray(payload.values) && payload.values[0]) {
          cur.push(payload.values[0]);
          sheetTabs.set('ĐỐI SOÁT QR TINGEE', cur);
        }
        return new Response(JSON.stringify({ updatedRange: payload.range || '' }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (u.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const docNames = payload.documents || [];
      firestoreBatchGetDocLists.push(docNames.map(parseRel));
      const out = docNames.map((docName) => {
        const rel = parseRel(docName);
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
        return { missing: docName };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (u.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.update?.name) {
          const rel = parseRel(w.update.name);
          const obj = decodeFsValue({ mapValue: { fields: w.update.fields || {} } });
          docs.set(rel, obj);
        } else if (w.delete) {
          docs.delete(parseRel(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({})) }), { status: 200 });
    }
    if (u.endsWith(':runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const colId = payload?.structuredQuery?.from?.[0]?.collectionId || '';
      const matched = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${colId}/`)) matched.push({ document: toFsDoc(k, v) });
      }
      return new Response(JSON.stringify(matched.length ? matched : [{ readTime: new Date().toISOString() }]), { status: 200 });
    }
    if (u.includes('/documents/')) {
      const afterRaw = u.split('/documents/')[1].split('?')[0];
      const after = afterRaw.split('/').map((seg) => decodeURIComponent(seg)).join('/');
      const parts = after.split('/').filter(Boolean);
      if (method === 'GET') {
        if (parts.length === 1) {
          const col = parts[0];
          const list = [];
          for (const [k, v] of docs.entries()) {
            if (k.startsWith(`${col}/`)) list.push(toFsDoc(k, v));
          }
          return new Response(JSON.stringify({ documents: list }), { status: 200 });
        }
        if (docs.has(after)) return new Response(JSON.stringify(toFsDoc(after, docs.get(after))), { status: 200 });
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH' || method === 'POST') {
        const bodyObj = JSON.parse(init.body || '{}');
        const decoded = decodeFsValue({ mapValue: { fields: bodyObj.fields || {} } });
        const prev = docs.get(after) || {};
        docs.set(after, { ...prev, ...decoded });
        return new Response(JSON.stringify(toFsDoc(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }

  return {
    docs,
    sheetTabs,
    sheetsBatchGetRanges,
    sheetsValueUpdates,
    sheetsColorUpdates,
    qrSheetPuts,
    firestoreBatchGetDocLists,
    setDoc: (rel, data) => docs.set(rel, structuredClone(data)),
    getDoc: (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null),
    listCol: (col) => {
      const out = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${col}/`)) out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
      }
      return out;
    },
    setSheetTab: (tab, rows) => sheetTabs.set(tab, structuredClone(rows)),
    setSheetsWriteError: (code) => { forceSheetsWriteErrorStatus = code; },
    fetcher
  };
}

function seedRolesAndConfig(plat, { dataEnv = 'pilot', tingeeAutoReceiptLiveEnabled = false } = {}) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: dataEnv,
    killSwitchFinanceWrite: false,
    tingeeAutoReceiptLiveEnabled,
    reconcile2027SheetId: LIVE_RECONCILE_SHEET_ID
  });
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Lan Anh (KTTH)',
    staffId: 'NV005',
    role: 'accountant_general',
    staffRole: 'accountant_general',
    active: true,
    permissions: { ops_access: true, ops_finance: true, col_AO: true, col_AP: true, col_BT: true, col_BZ: true }
  });
  plat.setDoc('portal_admins/thanhtoan@timestravel.vn', {
    email: 'thanhtoan@timestravel.vn',
    name: 'Phuong Linh (KTTT)',
    staffId: 'NV007',
    role: 'accountant_payment',
    staffRole: 'accountant_payment',
    active: true,
    permissions: { ops_access: true, col_BL: true, col_BY: true, col_BZ: false }
  });
  plat.setDoc('portal_admins/sales12@timestravel.vn', {
    email: 'sales12@timestravel.vn',
    name: 'Le Trinh (Sales)',
    staffId: 'NV014',
    role: 'sales',
    staffRole: 'sales',
    active: true,
    permissions: { ops_access: true, col_BZ: false }
  });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Founder',
    staffId: 'NV001',
    role: 'super_admin',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    active: true,
    permissions: { ops_access: true, ops_finance: true, col_BY: true, col_BZ: true }
  });
  plat.setDoc('ops_staff_profiles/NV014', {
    staffId: 'NV014',
    fullName: 'Le Trinh',
    email: 'sales12@timestravel.vn',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN'
  });
}

function makeStandardRow({
  date = '',
  postingDate = '',
  debit = '',
  credit = '',
  partnerH = '',
  content = '',
  txRef = '',
  confirm = '',
  category = '',
  colU = '',
  colV = '',
  directorAI = '',
  reserveAJ = ''
} = {}) {
  const arr = new Array(39).fill('');
  arr[2] = date;        // C
  arr[3] = postingDate; // D
  arr[4] = debit;       // E
  arr[5] = credit;      // F
  arr[7] = partnerH;    // H (bankPayerName)
  arr[8] = content;     // I
  arr[9] = txRef;       // J
  arr[11] = confirm;    // L
  arr[13] = category;   // N
  arr[20] = colU;       // U
  arr[21] = colV;       // V
  arr[34] = directorAI; // AI
  arr[35] = reserveAJ;  // AJ
  return arr;
}

function makePlRow({
  date = '',
  txRef = '',
  debit = '',
  credit = '',
  content = '',
  partnerO = '',
  colU = 'MBB_PROTECTED',
  colV = 'V_PROTECTED',
  confirmW = '',
  categoryY = '',
  colAC = '',
  colAD = '',
  directorAI = '',
  reserveAJ = ''
} = {}) {
  const arr = new Array(39).fill('');
  arr[3] = date;        // D
  arr[5] = txRef;       // F
  arr[8] = debit;       // I
  arr[9] = credit;      // J
  arr[10] = content;    // K
  arr[14] = partnerO;   // O (bankPayerName)
  arr[20] = colU;       // U (PROTECTED)
  arr[21] = colV;       // V (PROTECTED)
  arr[22] = confirmW;   // W (confirmed code — PROTECTED from voucher writeback)
  arr[24] = categoryY;  // Y
  arr[28] = colAC;      // AC
  arr[29] = colAD;      // AD
  arr[34] = directorAI; // AI
  arr[35] = reserveAJ;  // AJ
  return arr;
}

async function postTingeeSigned(webhookApi, plat, env, payload, nowMs) {
  const raw = JSON.stringify(payload);
  const ts = String(nowMs);
  const sig = crypto.createHmac('sha512', env.TINGEE_SECRET_LIVE).update(`${ts}:${raw}`).digest('hex');
  const req = new Request('https://ctv.timestravel.vn/api/tingee-webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-client-id': env.TINGEE_CLIENT_ID_LIVE,
      'x-request-timestamp': ts,
      'x-signature': sig
    },
    body: raw
  });
  const res = await webhookApi.onRequestPost({ request: req, env, fetcher: plat.fetcher, nowMs });
  return { status: res.status, json: await res.json() };
}

// ============================================================================
// C01: Tingee QR Branch 3 (Shared VA VQRQAORXB8695 + QRD in memo) + Retry + Statement Cross-Reconcile (0 Dual-PT!)
// ============================================================================
test('C01: Tingee QR shared VA VQRQAORXB8695 (Branch 3) issues 1 PT, fills col E, +1 QR point, dedups retry, & cross-reconciles TK công ty statement via CanonicalTxLockId with 0 Dual-PT', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const webhookApi = await importEsm('functions', 'api', 'tingee-webhook.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform();
  const env = makeEnv();
  seedRolesAndConfig(plat, { dataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: true });

  plat.setDoc('ops_orders/TIMESBK9001', {
    orderCode: 'TIMESBK9001',
    rootOrderCode: 'TIMESBK9001',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Nguyen Van C01',
    salesEmail: 'sales12@timestravel.vn',
    salesStaffId: 'NV014',
    salesName: 'Le Trinh',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    totalReceivable: 2500000,
    actualReceived: 0,
    remainingReceivable: 2500000,
    dynamicQrReceivedTotal: 0
  });
  plat.setDoc('ops_qr_webhook_events/TINGEE_INTENT__INT_C01', {
    recordType: 'TINGEE_QR_INTENT',
    paymentIntentId: 'INT_C01',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9001',
    amount: 2500000,
    billId: 'QRD9EAA88F2F02',
    qrAccount: SHARED_VA,
    status: 'PENDING_PAYMENT',
    expiresAt: '2027-02-01T00:00:00.000Z',
    expiresAtMs: Date.parse('2027-02-01T00:00:00.000Z')
  });

  const nowMs = Date.parse('2027-01-10T10:00:00.000Z');
  // 1) Branch 3 webhook: MB shared VA VQRQAORXB8695 omitting JSON billId, carrying QRD9EAA88F2F02 in content
  const r1 = await postTingeeSigned(webhookApi, plat, env, {
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: SHARED_VA,
    transactionCode: 'FT270110C01001',
    amount: 2500000,
    content: 'TIMESBK9001 QRD9EAA88F2F02 THANH TOAN',
    transactionDate: '2027-01-10',
    dataEnv: 'pilot'
  }, nowMs);
  assert.equal(r1.status, 200);
  assert.equal(r1.json.code, '00');
  assert.equal(r1.json.autoIssuedPt, true);
  assert.equal(r1.json.matchedQrBranch, 3);
  assert.equal(r1.json.tingeeBillId, 'QRD9EAA88F2F02', 'Branch 3 MUST resolve effectiveBillId from verified intent');
  assert.equal(r1.json.qrPointAwarded, true, '+1 QR point on 100% QR payment');
  assert.equal(plat.getDoc('ops_sales_points_summary/NV014').qrPaidPoints, 1);

  // Verify col E (index 4) on 'ĐỐI SOÁT QR TINGEE' was written via PUT findNextEmptyQrRow (safe from Q:AE)
  assert.equal(plat.qrSheetPuts.length, 1);
  assert.equal(plat.qrSheetPuts[0].payload.values[0][4], 'QRD9EAA88F2F02', 'Col E (Mã Bill QR) MUST be populated!');

  const ptNo = r1.json.voucherNo;
  assert.ok(ptNo.startsWith('PT'));

  // 2) Webhook retry -> HTTP 200 code '02', 0 new PT, 0 extra QR point
  const rRetry = await postTingeeSigned(webhookApi, plat, env, {
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: SHARED_VA,
    transactionCode: 'FT270110C01001',
    amount: 2500000,
    content: 'TIMESBK9001 QRD9EAA88F2F02 THANH TOAN',
    transactionDate: '2027-01-10',
    dataEnv: 'pilot'
  }, nowMs);
  assert.equal(rRetry.status, 200);
  assert.equal(rRetry.json.code, '02');
  assert.equal(rRetry.json.qrPointAwarded, false);
  assert.equal(plat.getDoc('ops_sales_points_summary/NV014').qrPaidPoints, 1);

  // 3) Later paste TK công ty statement row with SAME FT270110C01001 -> matches CanonicalTxLockId -> statementVerified=true, 0 Dual-PT!
  plat.setSheetTab('TK công ty', [
    makeStandardRow({
      date: '10/01/2027',
      credit: '2,500,000',
      partnerH: 'NGUYEN VAN C01',
      content: 'TIMESBK9001 QRD9EAA88F2F02',
      txRef: 'FT270110C01001',
      confirm: 'TIMESBK9001'
    })
  ]);
  const jwt = mintJwt();
  const rSync = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot',
      tabs: ['TK công ty']
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSync.status, 200);
  const jSync = await rSync.json();
  assert.equal(jSync.issuedCount, 0, 'MUST NOT create a 2nd PT when Tingee already issued PT via CanonicalTxLockId');
  assert.equal(jSync.statementVerifiedCount, 1);
  assert.equal(jSync.rows[0].outcome, 'STATEMENT_VERIFIED_EXISTING_PT');
  assert.equal(jSync.rows[0].statusLabel, `Đã đối chiếu sao kê (${ptNo})`);
  assert.equal(plat.getDoc(`ops_vouchers_cash/${ptNo}`).statementVerified, true);
  assert.equal(plat.getDoc('ops_orders/TIMESBK9001').actualReceived, 2500000, 'Zero double-counted actualReceived');
  assert.equal(plat.listCol('ops_vouchers_cash').filter((v) => v.data.voucherType === 'PT').length, 1);
});

// ============================================================================
// C02: Manual transfer to 9991995119999 (matching orderCode+amount of open intent) -> 0 auto-PT, 0 QR point
// ============================================================================
test('C02: Manual transfer to raw STK 9991995119999 or VA without QRD token has isDynamicQrMatch=false, 0 QR points, and regular statement PT has qrPointsAwarded=0', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const webhookApi = await importEsm('functions', 'api', 'tingee-webhook.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform();
  const env = makeEnv();
  seedRolesAndConfig(plat, { dataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: true });

  plat.setDoc('ops_orders/TIMESBK9002', {
    orderCode: 'TIMESBK9002',
    rootOrderCode: 'TIMESBK9002',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khach CK Thuong',
    salesEmail: 'sales12@timestravel.vn',
    salesStaffId: 'NV014',
    totalReceivable: 3000000,
    actualReceived: 0,
    remainingReceivable: 3000000
  });
  plat.setDoc('ops_qr_webhook_events/TINGEE_INTENT__INT_C02', {
    recordType: 'TINGEE_QR_INTENT',
    paymentIntentId: 'INT_C02',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9002',
    amount: 3000000,
    billId: 'QRD20270111REAL88',
    qrAccount: SHARED_VA,
    status: 'PENDING_PAYMENT',
    expiresAt: '2027-02-01T00:00:00.000Z'
  });

  const nowMs = Date.parse('2027-01-11T10:00:00.000Z');
  // 1) Manual transfer into raw STK 9991995119999 with exact matching orderCode + amount (NO VA, NO billId)
  const rManual = await postTingeeSigned(webhookApi, plat, env, {
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT270111MANUAL01',
    amount: 3000000,
    content: 'TIMESBK9002 CHUYEN KHOAN TAY',
    transactionDate: '2027-01-11',
    dataEnv: 'pilot'
  }, nowMs);
  assert.equal(rManual.status, 200);
  assert.equal(rManual.json.isDynamicQrMatch, false, 'Manual CK into 9991995119999 MUST have isDynamicQrMatch=false');
  assert.equal(rManual.json.autoIssuedPt, false, 'Manual CK MUST NOT auto-issue QR PT');
  assert.equal(rManual.json.qrPointAwarded, false);
  assert.equal(plat.getDoc('ops_orders/TIMESBK9002').actualReceived, 0);

  // 2) Transfer to shared VA WITHOUT matching QRD token in memo -> also blocked from auto-PT & 0 QR points
  const rNoToken = await postTingeeSigned(webhookApi, plat, env, {
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: SHARED_VA,
    transactionCode: 'FT270111NOTOK02',
    amount: 3000000,
    content: 'TIMESBK9002 KHONG CO MA QRD',
    transactionDate: '2027-01-11',
    dataEnv: 'pilot'
  }, nowMs);
  assert.equal(rNoToken.status, 200);
  assert.equal(rNoToken.json.isDynamicQrMatch, false);
  assert.equal(rNoToken.json.autoIssuedPt, false);
  assert.equal(rNoToken.json.qrPointAwarded, false);

  // 3) Statement row with confirmed col L issues regular PT with 0 QR points
  plat.setSheetTab('TK công ty', [
    makeStandardRow({
      date: '11/01/2027',
      credit: '3,000,000',
      partnerH: 'NGUYEN VAN MANUAL',
      txRef: 'FT270111REG03',
      confirm: 'TIMESBK9002'
    })
  ]);
  const rReg = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot',
      tabs: ['TK công ty']
    }),
    env,
    fetcher: plat.fetcher
  });
  const jReg = await rReg.json();
  assert.equal(jReg.issuedCount, 1);
  const regPt = plat.getDoc(`ops_vouchers_cash/${jReg.rows[0].voucherNo}`);
  assert.equal(regPt.qrPointsAwarded, 0);
  assert.equal(plat.getDoc('ops_sales_points_summary/NV014'), null, 'Manual statement PT awards 0 QR points');
});

// ============================================================================
// C03: Incomplete / Corrupted Date / Missing txRef / Wrong Year 2026 / Duplicate txRef -> 0 vouchers + ALL queued in ops_reconcile_review_queue
// ============================================================================
test('C03: Invalid/missing-date/corrupted-4630039647/missing-txRef/year-2026/duplicate rows emit 0 vouchers & persist into ops_reconcile_review_queue (both sync & bridge)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const bridgeApi = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform({
    'TK công ty': [
      makeStandardRow({ date: '', credit: '1,000,000', txRef: 'FT_NODATE', confirm: 'TIMESBK9003' }),
      makeStandardRow({ date: '4,630,039,647', credit: '3,120,000', txRef: 'FT_BADDATE', confirm: 'TIMESBK9003' }),
      makeStandardRow({ date: '15/01/2027', debit: '950,000', txRef: '', confirm: 'TIMESBK9003' }),
      makeStandardRow({ date: '05/10/2026', credit: '2,000,000', txRef: 'FT_YEAR_2026', confirm: 'TIMESBK9003' }),
      makeStandardRow({ date: '15/01/2027', credit: '1,000,000', txRef: 'FT_DUP_C03', confirm: 'TIMESBK9003' }),
      makeStandardRow({ date: '15/01/2027', credit: '1,000,000', txRef: 'FT_DUP_C03', confirm: 'TIMESBK9003' })
    ]
  });
  const env = makeEnv();
  seedRolesAndConfig(plat, { dataEnv: 'pilot' });
  plat.setDoc('ops_orders/TIMESBK9003', {
    orderCode: 'TIMESBK9003',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 10000000,
    actualReceived: 0,
    remainingReceivable: 10000000
  });

  const res = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot',
      tabs: ['TK công ty']
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const j = await res.json();
  // Rows 2..5 MUST NOT issue any voucher; Row 6 (first occurrence) issues 1 PT, Row 7 (duplicate) MUST NOT issue & is queued!
  assert.equal(j.rows[0].errorCode, 'MISSING_TX_DATE');
  assert.equal(j.rows[1].errorCode, 'INVALID_TX_DATE');
  assert.equal(j.rows[2].errorCode, 'MISSING_TX_REF');
  assert.equal(j.rows[3].errorCode, 'WRONG_YEAR_NOT_2027');
  assert.equal(j.rows[5].errorCode, 'DUPLICATE_TX_REF');
  assert.equal(j.queuedReviewCount, 5);

  const reviewItems = plat.listCol('ops_reconcile_review_queue');
  const errCodes = reviewItems.map((it) => it.data.errorCode);
  assert.ok(errCodes.includes('MISSING_TX_DATE'));
  assert.ok(errCodes.includes('INVALID_TX_DATE'));
  assert.ok(errCodes.includes('MISSING_TX_REF'));
  assert.ok(errCodes.includes('WRONG_YEAR_NOT_2027'));
  assert.ok(errCodes.includes('DUPLICATE_TX_REF'));

  // Bridge parity: error rows & 2026 rows sent to ops-sheet-bridge are queued into ops_reconcile_review_queue (0 silent drop)
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = 'nonce_c03_bridge_test_001';
  const bBody = JSON.stringify({
    domain: 'reconcile_2027_v23',
    workbookId: LIVE_RECONCILE_SHEET_ID,
    dataEnv: 'pilot',
    forceUpsert: true,
    rows: [
      { sheetTab: 'TK công ty', sheetRowIndex: 2, txDate: '2026-10-05', direction: 'IN', amountVnd: 1000000, bankTxRef: 'FT_2026_BR', H: 'PAYER 2026' }
    ],
    errorRows: [
      { sheetTab: 'TK công ty', sheetRowIndex: 3, rawDate: '4,630,039,647', errorCode: 'INVALID_TX_DATE', H: 'PAYER BAD' }
    ]
  });
  const bodySha = crypto.createHash('sha256').update(bBody).digest('hex');
  const sig = crypto.createHmac('sha256', env.TT_BRIDGE_HMAC_SECRET).update(`${ts}\n${nonce}\nreconcile_2027_v23\n${LIVE_RECONCILE_SHEET_ID}\n${bodySha}`).digest('hex');
  const bRes = await bridgeApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TT-Timestamp': ts,
        'X-TT-Nonce': nonce,
        'X-TT-Domain': 'reconcile_2027_v23',
        'X-TT-Workbook-Id': LIVE_RECONCILE_SHEET_ID,
        'X-TT-Signature': sig
      },
      body: bBody
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(bRes.status, 200);
  const bj = await bRes.json();
  assert.equal(bj.txCount, 0, '2026 row MUST NOT become 2027 bank_transaction');
  assert.equal(bj.queuedReviewCount, 2, 'Both 2026 row and explicit errorRow MUST enter ops_reconcile_review_queue');
});

// ============================================================================
// C04: Valid 2027 inflows across all 4 sources without col L/W -> Auto-PTC (actualReceived=0), then Re-open PTC -> PT
// ============================================================================
test('C04: Valid 2027 uncoded inflows on all 4 sources auto-create PTC (order actualReceived=0), and Re-open PTC converts to PT once col L/W is filled', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform({
    'TK công ty': [makeStandardRow({ date: '12/01/2027', credit: '1,000,000', partnerH: 'KHACH CTY', txRef: 'FT_PTC_CTY_01', confirm: '' })],
    'TK PL': [makePlRow({ date: '12/01/2027', credit: '1,200,000', partnerO: 'KHACH PL', txRef: 'FT_PTC_PL_02', confirmW: '' })],
    'TK NTS': [makeStandardRow({ date: '12/01/2027', credit: '800,000', partnerH: 'KHACH NTS', txRef: 'FT_PTC_NTS_03', confirm: '' })],
    'Nguồn khác': [makeStandardRow({ date: '12/01/2027', credit: '500,000', partnerH: 'KHACH KHAC', txRef: 'FT_PTC_OTH_04', confirm: '' })]
  });
  const env = makeEnv();
  seedRolesAndConfig(plat, { dataEnv: 'pilot' });
  plat.setDoc('ops_orders/TIMESBK9004', {
    orderCode: 'TIMESBK9004',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales12@timestravel.vn',
    salesUid: 'u-sales12',
    totalReceivable: 5000000,
    actualReceived: 0,
    remainingReceivable: 5000000
  });

  // Turn 1: Empty col L/W -> auto-create 4 PTCs, order.actualReceived stays 0!
  const r1 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.issuedPtcCount, 4, 'All 4 real sources MUST auto-create PTC');
  assert.equal(j1.issuedCount, 0);
  assert.equal(plat.getDoc('ops_orders/TIMESBK9004').actualReceived, 0, 'PTC MUST NOT credit order actualReceived');
  const ptcCty = j1.rows.find((r) => r.sheetTab === 'TK công ty').voucherNo;
  assert.ok(ptcCty.startsWith('PTC'));

  // Turn 2: Lan Anh fills col L on TK công ty & col W on TK PL -> Re-open PTC converts to PT & increments actualReceived!
  plat.setSheetTab('TK công ty', [makeStandardRow({ date: '12/01/2027', credit: '1,000,000', partnerH: 'KHACH CTY', txRef: 'FT_PTC_CTY_01', confirm: 'TIMESBK9004', colU: ptcCty, colV: 'PTC Chờ mã đơn' })]);
  plat.setSheetTab('TK PL', [makePlRow({ date: '12/01/2027', credit: '1,200,000', partnerO: 'KHACH PL', txRef: 'FT_PTC_PL_02', confirmW: 'TIMESBK9004' })]);

  const r2 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r2.status, 200);
  const j2 = await r2.json();
  assert.equal(j2.issuedCount, 2, '2 reopened PTCs converted to PT');
  assert.equal(plat.getDoc('ops_orders/TIMESBK9004').actualReceived, 2200000);
  assert.equal(plat.getDoc(`ops_vouchers_cash/${ptcCty}`).status, 'allocated', 'Old PTC marked allocated after conversion');
  assert.equal(plat.listCol('ops_notifications').length >= 2, true, 'Sales notification dispatched after PT commit');
});

// ============================================================================
// C05: Multi-order split (exact, surplus -> PTC, over-allocation hard-blocked ALLOCATION_EXCEEDS_AMOUNT)
// ============================================================================
test('C05: Multi-order allocation handles exact split, surplus -> PTC, and hard-blocks sum > amount with ALLOCATION_EXCEEDS_AMOUNT', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform({
    'TK công ty': [
      // Exact split: 2M + 1.5M = 3.5M
      makeStandardRow({ date: '13/01/2027', credit: '3,500,000', txRef: 'FT_SPLIT_EXACT', confirm: 'TIMESBK9011:2000000; TIMESBK9012:1500000' }),
      // Surplus split: 1M + 1M = 2M out of 2.5M -> 500k PTC
      makeStandardRow({ date: '13/01/2027', credit: '2,500,000', txRef: 'FT_SPLIT_SURPLUS', confirm: 'TIMESBK9011:1000000; TIMESBK9012:1000000' }),
      // Over-allocation: 2M + 1.5M = 3.5M > 3M -> BLOCKED!
      makeStandardRow({ date: '13/01/2027', credit: '3,000,000', txRef: 'FT_SPLIT_OVER', confirm: 'TIMESBK9011:2000000; TIMESBK9012:1500000' })
    ]
  });
  const env = makeEnv();
  seedRolesAndConfig(plat, { dataEnv: 'pilot' });
  plat.setDoc('ops_orders/TIMESBK9011', { orderCode: 'TIMESBK9011', dataEnv: 'pilot', status: 'confirmed', totalReceivable: 10000000, actualReceived: 0, remainingReceivable: 10000000 });
  plat.setDoc('ops_orders/TIMESBK9012', { orderCode: 'TIMESBK9012', dataEnv: 'pilot', status: 'confirmed', totalReceivable: 10000000, actualReceived: 0, remainingReceivable: 10000000 });

  const res = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot',
      tabs: ['TK công ty']
    }),
    env,
    fetcher: plat.fetcher
  });
  const j = await res.json();
  assert.equal(j.rows[0].outcome, 'ISSUED');
  assert.equal(j.rows[0].surplusAmount, 0);
  assert.equal(j.rows[1].outcome, 'ISSUED_WITH_SURPLUS');
  assert.equal(j.rows[1].surplusAmount, 500000);
  assert.ok(j.rows[1].surplusPendingVoucherNo.startsWith('PTC'));
  assert.equal(j.rows[2].outcome, 'ERROR');
  assert.equal(j.rows[2].errorCode, 'ALLOCATION_EXCEEDS_AMOUNT');
  assert.equal(j.rows[2].voucherNo, '');
  assert.equal(plat.getDoc('ops_orders/TIMESBK9011').actualReceived, 3000000);
  assert.equal(plat.getDoc('ops_orders/TIMESBK9012').actualReceived, 2500000);
});

// ============================================================================
// C06: DNC -> Approved -> PC (approved_pending_transfer) -> UNC (transferred_waiting_statement) WITHOUT bank statement => 0 actualPaid & 0 verified OPEX
// ============================================================================
test('C06: Approved/UNC PC without bank statement keeps order.actualPaid=0 and isVerifiedCashVoucher=false (0 actual expense)', async () => {
  const schema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const order = {
    orderCode: 'TIMESBK9006',
    status: 'confirmed',
    totalReceivable: 10000000,
    totalNet: 7000000,
    totalPayable: 7000000,
    actualReceived: 10000000,
    actualPaid: 0,
    netMissingCount: 0,
    orderProfit: 3000000
  };
  const pcPendingTransfer = {
    voucherNo: 'PC0006',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    orderCode: '',
    amount: 4000000,
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    waitingBankStatement: true
  };
  const pcUncWaiting = {
    voucherNo: 'PC0007',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    orderCode: '',
    amount: 3000000,
    status: 'active',
    disbursementStatus: 'transferred_waiting_statement',
    waitingBankStatement: true
  };
  assert.equal(schema.isVerifiedCashVoucher(pcPendingTransfer), false);
  assert.equal(schema.isVerifiedCashVoucher(pcUncWaiting), false);
  const metrics = schema.computeThreeFinancialMetrics([order], [pcPendingTransfer, pcUncWaiting], {});
  assert.equal(metrics.actualPaid, 0);
  assert.equal(metrics.operatingExpenseTotal, 0, 'Unreconciled approved/UNC PCs MUST count as 0 in actual expenses');
});

// ============================================================================
// C07: Match-First PCxxxx (partial -> full paid, source mismatch blocked, 0 duplicate PC) + Internal expense without booking code
// ============================================================================
test('C07: Match-First PC0001 (partial -> full paid, 0 duplicate PC, source mismatch blocked) & Internal expense outflow without booking code', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform({
    'TK công ty': [
      // Partial match 3M of 5M on PC0001
      makeStandardRow({ date: '14/01/2027', debit: '3,000,000', partnerH: 'NCC KHACH SAN A', content: 'TT PC0001 DOT 1', txRef: 'FT_PC_PART_01', confirm: 'PC0001' }),
      // Remaining 2M of 5M on PC0001 -> paid!
      makeStandardRow({ date: '15/01/2027', debit: '2,000,000', partnerH: 'NCC KHACH SAN A', content: 'TT PC0001 DOT 2', txRef: 'FT_PC_FULL_02', confirm: 'PC0001' }),
      // Internal operating expense without booking code (Marketing)
      makeStandardRow({ date: '15/01/2027', debit: '1,200,000', partnerH: 'AGENCY QUANG CAO', content: 'CHI MARKETING T01', txRef: 'FT_OPEX_MKT_03', confirm: '', category: 'Marketing' })
    ],
    'TK PL': [
      // Source mismatch: PC0002 belongs to COMPANY_BANK, pasted on TK PL -> BLOCKED!
      makePlRow({ date: '15/01/2027', debit: '1,000,000', partnerO: 'NCC B', content: 'PC0002 SAI NGUON', txRef: 'FT_PC_WRONGSRC', confirmW: 'PC0002' })
    ]
  });
  const env = makeEnv();
  seedRolesAndConfig(plat, { dataEnv: 'pilot' });

  plat.setDoc('ops_orders/TIMESBK9007', {
    orderCode: 'TIMESBK9007',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 8000000,
    totalPayable: 5000000,
    totalNet: 5000000,
    actualPaid: 0,
    remainingPayable: 5000000
  });
  plat.setDoc('ops_counters/pilot_PC', { prefix: 'PC', currentSeq: 2, dataEnv: 'pilot' });
  plat.setDoc('ops_vouchers_cash/PC0001', {
    voucherNo: 'PC0001',
    voucherType: 'PC',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9007',
    linkedDncNo: 'DNC0001',
    fundAccountGroup: 'COMPANY_BANK',
    accountGroup: 'COMPANY_BANK',
    amount: 5000000,
    actualPaidVnd: 0,
    remainingToPayVnd: 5000000,
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    waitingBankStatement: true
  });
  plat.setDoc('ops_disbursement_proposals/DNC0001', {
    proposalNo: 'DNC0001',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9007',
    linkedPcVoucherNo: 'PC0001',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 5000000,
    status: 'approved_pending_transfer'
  });
  plat.setDoc('ops_vouchers_cash/PC0002', {
    voucherNo: 'PC0002',
    voucherType: 'PC',
    dataEnv: 'pilot',
    fundAccountGroup: 'COMPANY_BANK',
    accountGroup: 'COMPANY_BANK',
    amount: 1000000,
    actualPaidVnd: 0,
    remainingToPayVnd: 1000000,
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    waitingBankStatement: true
  });

  const res = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot',
      tabs: ['TK công ty', 'TK PL']
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.matchedExistingPcCount, 2);
  assert.equal(j.issuedCount, 1, 'Only 1 new internal OPEX PC created; 0 duplicate PC for PC0001');

  const rPart = j.rows.find((r) => r.txRef === 'FT_PC_PART_01');
  const rFull = j.rows.find((r) => r.txRef === 'FT_PC_FULL_02');
  const rOpex = j.rows.find((r) => r.txRef === 'FT_OPEX_MKT_03');
  const rWrongSrc = j.rows.find((r) => r.txRef === 'FT_PC_WRONGSRC');

  assert.equal(rPart.voucherNo, 'PC0001');
  assert.match(rPart.webVoucherLink, /^https:\/\/ctv\.timestravel\.vn\/\?opsView=reconcile&voucher=PC0001$/);
  assert.equal(rFull.voucherNo, 'PC0001');
  assert.equal(plat.getDoc('ops_vouchers_cash/PC0001').status, 'paid');
  assert.equal(plat.getDoc('ops_vouchers_cash/PC0001').actualPaidVnd, 5000000);
  assert.equal(plat.getDoc('ops_disbursement_proposals/DNC0001').status, 'paid');
  assert.equal(plat.getDoc('ops_orders/TIMESBK9007').actualPaid, 5000000);

  // Internal expense PC without booking code
  assert.equal(rOpex.outcome, 'ISSUED');
  assert.ok(rOpex.voucherNo.startsWith('PC'));
  const opexDoc = plat.getDoc(`ops_vouchers_cash/${rOpex.voucherNo}`);
  assert.equal(opexDoc.orderCode, '');
  assert.equal(opexDoc.voucherScope, 'operating_expense');
  assert.equal(opexDoc.status, 'paid');
  assert.equal(opexDoc.bankPayerName, 'AGENCY QUANG CAO');

  // Source mismatch blocked!
  assert.equal(rWrongSrc.outcome, 'ERROR');
  assert.equal(rWrongSrc.errorCode, 'SOURCE_ACCOUNT_MISMATCH');
  assert.equal(plat.getDoc('ops_vouchers_cash/PC0002').status, 'approved_pending_transfer');
});

// ============================================================================
// C08: Cancelled order customer refund PC (Zero-Wipe historical PT) + bankPayerName strictly from col H / col O
// ============================================================================
test('C08: Cancelled-order refund PC preserves historical PT (Zero-Wipe), updates customerRefundPaid only after bank statement, and extracts bankPayerName strictly from col H / col O', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const bridgeApi = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform({
    'TK công ty': [
      makeStandardRow({
        date: '16/01/2027',
        debit: '2,000,000',
        partnerH: 'TRAN THI HOAN KHACH',
        content: 'HOAN TIEN PC0008',
        txRef: 'FT_REFUND_C08',
        confirm: 'PC0008'
      })
    ],
    'TK PL': [
      makePlRow({
        date: '16/01/2027',
        credit: '1,500,000',
        partnerO: 'NGUYEN MINH PAYER PL',
        content: 'TIMESBK9009',
        txRef: 'FT_PAYER_PL_C08',
        confirmW: 'TIMESBK9009'
      })
    ]
  });
  const env = makeEnv();
  seedRolesAndConfig(plat, { dataEnv: 'pilot' });

  // Cancelled order with historical PT already received (2,000,000), refund PC0008 waiting bank statement
  plat.setDoc('ops_vouchers_cash/PT1008', {
    voucherNo: 'PT1008',
    voucherType: 'PT',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9008',
    amount: 2000000,
    status: 'active'
  });
  plat.setDoc('ops_orders/TIMESBK9008', {
    orderCode: 'TIMESBK9008',
    dataEnv: 'pilot',
    status: 'cancelled',
    totalReceivable: 2000000,
    actualReceived: 2000000,
    customerRefundRequired: 2000000,
    customerRefundPaid: 0,
    netCustomerReceived: 2000000
  });
  plat.setDoc('ops_vouchers_cash/PC0008', {
    voucherNo: 'PC0008',
    voucherType: 'PC',
    businessCategory: 'CUSTOMER_REFUND',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK9008',
    fundAccountGroup: 'COMPANY_BANK',
    accountGroup: 'COMPANY_BANK',
    amount: 2000000,
    actualPaidVnd: 0,
    remainingToPayVnd: 2000000,
    status: 'approved_pending_transfer',
    disbursementStatus: 'transferred_waiting_statement',
    waitingBankStatement: true
  });
  plat.setDoc('ops_orders/TIMESBK9009', {
    orderCode: 'TIMESBK9009',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khach Tren Don',
    totalReceivable: 1500000,
    actualReceived: 0,
    remainingReceivable: 1500000
  });

  // Before bank statement: customerRefundPaid === 0
  assert.equal(plat.getDoc('ops_orders/TIMESBK9008').customerRefundPaid, 0);

  const res = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot',
      tabs: ['TK công ty', 'TK PL']
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const j = await res.json();

  // Historical PT1008 preserved Zero-Wipe, refund paid updated to 2,000,000!
  assert.equal(plat.getDoc('ops_vouchers_cash/PT1008').status, 'active');
  assert.equal(plat.getDoc('ops_orders/TIMESBK9008').actualReceived, 2000000);
  assert.equal(plat.getDoc('ops_orders/TIMESBK9008').customerRefundPaid, 2000000);
  assert.equal(plat.getDoc('ops_orders/TIMESBK9008').netCustomerReceived, 0);
  assert.equal(plat.getDoc('ops_vouchers_cash/PC0008').bankPayerName, 'TRAN THI HOAN KHACH');

  // Col O on TK PL extracted strictly into PT voucher & bank tx
  const plRowOut = j.rows.find((r) => r.sheetTab === 'TK PL');
  assert.equal(plRowOut.bankPayerName, 'NGUYEN MINH PAYER PL');
  const plPtDoc = plat.getDoc(`ops_vouchers_cash/${plRowOut.voucherNo}`);
  assert.equal(plPtDoc.bankPayerName, 'NGUYEN MINH PAYER PL');
  assert.equal(plPtDoc.payerVerificationStatus, 'verified_bank_statement');

  // Bridge parser extracts col H (standard) & col O (TK PL)
  const bStd = bridgeApi.parseReconcile2027V23BridgeRow({ sheetTab: 'TK công ty', txDate: '2027-01-16', credit: 1000000, H: 'CONG TY ABC', txRef: 'FT_H' });
  const bPl = bridgeApi.parseReconcile2027V23BridgeRow({ sheetTab: 'TK PL', txDate: '2027-01-16', credit: 1000000, O: 'NGUYEN VAN O', txRef: 'FT_O' });
  assert.equal(bStd.bankPayerName, 'CONG TY ABC');
  assert.equal(bPl.bankPayerName, 'NGUYEN VAN O');
});

// ============================================================================
// C09: Read A2:AM5000 across ALL 4 real sources, preserve TK PL!U:W 100%, capture col AI & AJ, <= 9 subrequests
// ============================================================================
test('C09: Reads A2:AM5000 across all 4 real sources (capturing AI & AJ), preserves TK PL!U:W 100% untouched, and keeps <= 9 subrequests', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform({
    'TK công ty': [makeStandardRow({ date: '17/01/2027', debit: '1,000,000', partnerH: 'YEP', txRef: 'FT_C09_CTY', category: 'Quỹ dự phòng', reserveAJ: 'DP-YEP' })],
    'TK PL': [makePlRow({ date: '17/01/2027', debit: '2,000,000', partnerO: 'LINH', txRef: 'FT_C09_PL', colU: 'MBB_KEEP', colV: 'V_KEEP', confirmW: '', categoryY: 'Công nợ Giám đốc', directorAI: 'Mai Khánh Linh' })],
    'TK NTS': [makeStandardRow({ date: '17/01/2027', debit: '500,000', partnerH: 'VP', txRef: 'FT_C09_NTS', category: 'Chi phí văn phòng' })],
    'Nguồn khác': [makeStandardRow({ date: '17/01/2027', credit: '700,000', partnerH: 'KHAC', txRef: 'FT_C09_OTH', confirm: 'TIMESBK9019' })]
  });
  const env = makeEnv();
  seedRolesAndConfig(plat, { dataEnv: 'pilot' });
  plat.setDoc('ops_orders/TIMESBK9019', { orderCode: 'TIMESBK9019', dataEnv: 'pilot', status: 'confirmed', totalReceivable: 700000, actualReceived: 0, remainingReceivable: 700000 });

  const res = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.deepEqual(j.tabsProcessed, ['TK công ty', 'TK PL', 'TK NTS', 'Nguồn khác']);
  assert.ok(j.subrequestCount <= 9, `Subrequests ${j.subrequestCount} MUST be <= 9`);

  // Verify ALL 4 batchGet ranges read A2:AO5000 (KT37.05 dynamic 39/40/41-col support)!
  for (const tab of ['TK công ty', 'TK PL', 'TK NTS', 'Nguồn khác']) {
    assert.ok(
      plat.sheetsBatchGetRanges.includes(`'${tab}'!A2:AO5000`)
        || plat.sheetsBatchGetRanges.includes(`'${tab}'!A2:AN5000`)
        || plat.sheetsBatchGetRanges.includes(`'${tab}'!A2:AM5000`),
      `Must read '${tab}'!A2:AO5000 (or fallback AN/AM)`
    );
  }
  assert.equal(j.rows.find((r) => r.sheetTab === 'TK công ty').reserveFundCode, 'DP-YEP');
  assert.equal(j.rows.find((r) => r.sheetTab === 'TK PL').directorParty, 'Mai Khánh Linh');

  // Verify TK PL writes ONLY AC:AD and NEVER touches U/V/W!
  const writtenRanges = plat.sheetsValueUpdates[0].data.map((d) => d.range);
  assert.ok(writtenRanges.includes("'TK PL'!AC2:AD2"));
  assert.equal(writtenRanges.some((r) => /'TK PL'![UVW]\d/.test(r)), false, 'TK PL!U:W MUST NEVER be modified');
});

// ============================================================================
// C10: RBAC across 4 real roles (NV005 Lan Anh, NV007 Payment, Sales, Founder)
// ============================================================================
test('C10: RBAC across 4 real roles — Sales blocked 403, NV007 blocked from reconcile mutation, NV005 Lan Anh authorized', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const schema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform({ 'TK công ty': [] });
  const env = makeEnv();
  seedRolesAndConfig(plat, { dataEnv: 'pilot' });

  const salesJwt = mintJwt({ uid: 'u-sales12', email: 'sales12@timestravel.vn', role: 'sales' });
  const nv007Jwt = mintJwt({ uid: 'u-nv007', email: 'thanhtoan@timestravel.vn', role: 'accountant_payment' });
  const nv005Jwt = mintJwt({ uid: 'u-nv005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general' });
  const founderJwt = mintJwt({ uid: 'u-founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });

  // Sales blocked 403 on reconcile sync & CEO Debt
  const rSales = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', salesJwt, { action: 'sync_reconcile_2027_sheet', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSales.status, 403);
  assert.equal(schema.canMutateCeoDebt({ staffRole: 'sales', role: 'sales' }, { openingBalanceStatus: 'VERIFIED' }).status, 403);

  // NV007 (accountant_payment) blocked 403 from reconcile bank statement writeback & CEO Debt
  const rNv007 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv007Jwt, { action: 'sync_reconcile_2027_sheet', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rNv007.status, 403);
  assert.equal(schema.canMutateCeoDebt({ staffRole: 'accountant_payment', staffId: 'NV007' }, { openingBalanceStatus: 'VERIFIED' }).status, 403);

  // NV005 (Lan Anh) allowed on reconcile sync & CEO Debt (when opening verified)
  const rNv005 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, { action: 'sync_reconcile_2027_sheet', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rNv005.status, 200);
  assert.equal(schema.canMutateCeoDebt({ staffRole: 'accountant_general', staffId: 'NV005' }, { openingBalanceStatus: 'VERIFIED' }).allowed, true);

  // Founder allowed on CEO Debt (when opening verified) and read-only view of reconcile review queue
  const rFounderRead = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', founderJwt, { action: 'list_review_queue', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rFounderRead.status, 200);
  assert.equal(schema.canMutateCeoDebt({ isSuperAdmin: true, staffRole: 'super_admin' }, { openingBalanceStatus: 'VERIFIED' }).allowed, true);
});

// ============================================================================
// C11 (Stress Recovery): Half-Committed Firestore PT + Sheets 503 -> Sheet-Truth Count Recovery (0 Dual-PT, 0 false red) vs Real Duplicate
// ============================================================================
test('C11 (Stress Recovery): Half-Committed Firestore PT after Sheets 503 recovers cleanly via Sheet-Truth Count (totalOccurrences=1), while real duplicate row triggers DUPLICATE_TX_REF red', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform({
    'TK công ty': [
      makeStandardRow({ date: '18/01/2027', credit: '2,000,000', partnerH: 'KHACH C11', txRef: 'FT_HALF_COMMIT_11', confirm: 'TIMESBK9011' })
    ]
  });
  const env = makeEnv();
  seedRolesAndConfig(plat, { dataEnv: 'pilot' });
  plat.setDoc('ops_orders/TIMESBK9011', {
    orderCode: 'TIMESBK9011',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 2000000,
    actualReceived: 0,
    remainingReceivable: 2000000
  });

  // Run 1: Simulate Sheets API 503 on values:batchUpdate AFTER Firestore commits PT!
  plat.setSheetsWriteError(503);
  const r1 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot',
      tabs: ['TK công ty']
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.issuedCount, 1);
  assert.equal(j1.valuesPushed, false, 'Sheets writeback simulated 503 failure');
  const ptNo = j1.rows[0].voucherNo;
  const lockId = j1.rows[0].canonicalTxLockId;
  assert.equal(plat.getDoc(`ops_reconcile_locks/${lockId}`).writebackState, 'PENDING_SHEET_WRITEBACK');

  // Run 2 (60s later, Sheets recovered): Sheet still has empty col U, totalOccurrencesInTab === 1 -> Branch 3 Recovery!
  plat.setSheetsWriteError(0);
  const r2 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot',
      tabs: ['TK công ty']
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r2.status, 200);
  const j2 = await r2.json();
  assert.equal(j2.issuedCount, 0, 'MUST NOT create a 2nd PT during Half-Committed recovery');
  assert.equal(j2.recoveredWritebackCount, 1);
  assert.equal(j2.errorCount, 0, 'MUST NOT report false red error during recovery');
  assert.equal(j2.rows[0].outcome, 'RECOVERED_SHEET_WRITEBACK');
  assert.equal(j2.rows[0].voucherNo, ptNo);
  assert.equal(j2.rows[0].rowColorHex, '#E6F4EA');
  assert.equal(j2.valuesPushed, true);
  assert.equal(plat.getDoc(`ops_reconcile_locks/${lockId}`).writebackState, 'SHEET_SYNCED');
  assert.equal(plat.listCol('ops_vouchers_cash').filter((v) => v.data.voucherType === 'PT').length, 1);

  // Run 3: Pasting a 2nd duplicate row with the same txRef -> immediately caught as DUPLICATE_TX_REF red!
  plat.setSheetTab('TK công ty', [
    makeStandardRow({ date: '18/01/2027', credit: '2,000,000', partnerH: 'KHACH C11', txRef: 'FT_HALF_COMMIT_11', confirm: 'TIMESBK9011', colU: ptNo, colV: 'Đã khớp & lập PT' }),
    makeStandardRow({ date: '18/01/2027', credit: '2,000,000', partnerH: 'KHACH C11', txRef: 'FT_HALF_COMMIT_11', confirm: 'TIMESBK9011' })
  ]);
  const r3 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot',
      tabs: ['TK công ty']
    }),
    env,
    fetcher: plat.fetcher
  });
  const j3 = await r3.json();
  const dupRow = j3.rows.find((r) => r.rowIndex === 3);
  assert.equal(dupRow.errorCode, 'DUPLICATE_TX_REF');
  assert.equal(dupRow.rowColorHex, '#FCE8E6');
});

// ============================================================================
// C12 (Stress Starvation): 40 green + 20 red + 5 valid on TK công ty, + 5 valid each on 3 other tabs -> <= 9 subreq, <= 2 turns
// ============================================================================
test('C12 (Stress Starvation): Skips 40 green rows (0 Firestore reads), processes all 4 tabs fairly with <= 9 subrequests/turn, and finishes 100% in <= 2 turns via cursor', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const ctyRows = [];
  // 40 already-green rows (MUST be skipped in RAM with 0 Firestore reads!)
  for (let i = 1; i <= 40; i++) {
    ctyRows.push(makeStandardRow({
      date: '02/01/2027',
      credit: '500,000',
      txRef: `FT_GREEN_${String(i).padStart(3, '0')}`,
      confirm: `TIMESBK_DONE_${i}`,
      colU: `PT${1000 + i}`,
      colV: 'Đã khớp & lập PT'
    }));
  }
  // 20 red error rows (corrupted date)
  for (let i = 1; i <= 20; i++) {
    ctyRows.push(makeStandardRow({
      date: '4,630,039,647',
      credit: '100,000',
      txRef: `FT_RED_${String(i).padStart(3, '0')}`,
      confirm: 'TIMESBK9100'
    }));
  }
  // 5 new valid rows on TK công ty
  for (let i = 1; i <= 5; i++) {
    ctyRows.push(makeStandardRow({
      date: '19/01/2027',
      credit: '100,000',
      txRef: `FT_NEW_CTY_${i}`,
      confirm: 'TIMESBK9100'
    }));
  }

  const make5NewStd = (prefix) => Array.from({ length: 5 }, (_, idx) => makeStandardRow({
    date: '19/01/2027',
    credit: '100,000',
    txRef: `FT_NEW_${prefix}_${idx + 1}`,
    confirm: 'TIMESBK9100'
  }));
  const make5NewPl = () => Array.from({ length: 5 }, (_, idx) => makePlRow({
    date: '19/01/2027',
    credit: '100,000',
    txRef: `FT_NEW_PL_${idx + 1}`,
    confirmW: 'TIMESBK9100'
  }));

  const plat = makeMockPlatform({
    'TK công ty': ctyRows,
    'TK PL': make5NewPl(),
    'TK NTS': make5NewStd('NTS'),
    'Nguồn khác': make5NewStd('OTH')
  });
  const env = makeEnv();
  seedRolesAndConfig(plat, { dataEnv: 'pilot' });
  plat.setDoc('ops_orders/TIMESBK9100', {
    orderCode: 'TIMESBK9100',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 50000000,
    actualReceived: 0,
    remainingReceivable: 50000000
  });

  // Turn 1
  const r1 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.skippedTerminalGreenCount, 40, 'MUST skip all 40 already-green rows in RAM');
  assert.ok(j1.subrequestCount <= 9, `Turn 1 subrequests (${j1.subrequestCount}) MUST be <= 9`);
  assert.equal(j1.hasMore, true);
  assert.ok(j1.nextCursor, 'Turn 1 MUST return nextCursor');

  // Verify 0 Firestore reads for any of the 40 green rows!
  const allReadDocs = plat.firestoreBatchGetDocLists.flat();
  assert.equal(allReadDocs.some((d) => d.includes('FT_GREEN_') || d.includes('TIMESBK_DONE_')), false, '0 Firestore reads on 40 green rows!');

  // Verify Turn 1 made fair progress across ALL 4 tabs (all 20 valid rows issued across 4 tabs on Turn 1!)
  const tabsInTurn1 = new Set(j1.rows.map((r) => r.sheetTab));
  assert.equal(tabsInTurn1.size, 4, 'Turn 1 MUST fairly cover all 4 tabs without starvation');
  assert.equal(j1.issuedCount, 20, 'All 20 new valid rows across 4 tabs issued on Turn 1');

  // Turn 2 with cursor -> finishes remaining 10 red error rows!
  const r2 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', mintJwt(), {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'pilot',
      cursor: j1.nextCursor
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r2.status, 200);
  const j2 = await r2.json();
  assert.ok(j2.subrequestCount <= 9, `Turn 2 subrequests (${j2.subrequestCount}) MUST be <= 9`);
  assert.equal(j2.hasMore, false, 'Must finish 100% in <= 2 turns');
  assert.equal(j2.nextCursor, null);
  assert.equal(j1.totalRowsScanned + j2.totalRowsScanned, 40, 'Processed all 40 non-green rows across 2 turns');
});

// ============================================================================
// GAS AutoSync VM Test + Zero Unicode Emoji Hygiene Gate across all 6 owned files
// ============================================================================
test('GAS scripts/gas_reconcile_2027_autosync.gs: Lock Isolation, 15s debounce + 60s retry, col H/O payer, errorRows forwarding, forceUpsert:true, CAS Row-Guard & Zero Emoji', () => {
  const gasPath = path.join(REPO_ROOT, 'scripts', 'gas_reconcile_2027_autosync.gs');
  assert.ok(fs.existsSync(gasPath), 'scripts/gas_reconcile_2027_autosync.gs MUST exist');
  const gasSrc = fs.readFileSync(gasPath, 'utf8');
  new vm.Script(gasSrc, { filename: 'gas_reconcile_2027_autosync.gs' });

  const propsMap = new Map([
    ['TT_EDGE_BRIDGE_URL', 'https://ctv.timestravel.vn/api/ops-sheet-bridge'],
    ['TT_BRIDGE_HMAC_SECRET', 't36_super_secret_bridge_hmac_key_32bytes']
  ]);
  const cacheMap = new Map();
  const fetchCalls = [];
  const createdTriggers = [];
  const writtenCells = [];

  const rowsCty = [
    new Array(39).fill('H'),
    // Row 2: already green -> skipped by fast pre-filter!
    makeStandardRow({ date: '02/01/2027', credit: '500,000', partnerH: 'DONE', txRef: 'FT_G1', confirm: 'TIMESBK1', colU: 'PT1001', colV: 'Đã khớp & lập PT' }),
    // Row 3: corrupted date -> forwarded in errorRows[]!
    makeStandardRow({ date: '4,630,039,647', credit: '3,120,000', partnerH: 'BAD DATE PAYER', txRef: '', confirm: 'TIMESBK4126' }),
    // Row 4: valid 2027 row with col H bankPayerName
    makeStandardRow({ date: '15/01/2027', credit: '2,000,000', partnerH: 'NGUYEN VAN GAS', txRef: 'FT_GAS_OK_01', confirm: 'TIMESBK5001' })
  ];
  const rowsPl = [
    new Array(39).fill('H'),
    makePlRow({ date: '16/01/2027', credit: '1,500,000', partnerO: 'PAYER PL GAS', txRef: 'FT_GAS_PL_02', colU: 'TECHCOMBANK', confirmW: 'TIMESBK5002' })
  ];

  const makeMockSheet = (name, data) => ({
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => 39,
    getRange: (r1, c1, nr, nc) => ({
      getDisplayValues: () => data.slice(r1 - 1, r1 - 1 + nr).map((row) => {
        const padded = row.slice();
        while (padded.length < c1 - 1 + nc) padded.push('');
        return padded.slice(c1 - 1, c1 - 1 + nc);
      }),
      setValues: (vals) => {
        writtenCells.push({ name, r1, c1, nr, nc, vals });
      }
    })
  });
  const sheetsByName = {
    'TK công ty': makeMockSheet('TK công ty', rowsCty),
    'TK PL': makeMockSheet('TK PL', rowsPl)
  };

  const sandbox = {
    console, Date, Math, JSON, Number, String, Boolean, Array, Object, RegExp, Error, isFinite,
    Logger: { log: () => {} },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (_alg, str) => Array.from(crypto.createHash('sha256').update(str).digest()),
      computeHmacSha256Signature: (str, sec) => Array.from(crypto.createHmac('sha256', sec).update(str).digest()),
      newBlob: (s) => ({ getBytes: () => Array.from(Buffer.from(s, 'utf8')) }),
      getUuid: () => crypto.randomUUID(),
      sleep: () => {}
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsMap.has(k) ? propsMap.get(k) : null),
        setProperty: (k, v) => propsMap.set(k, String(v)),
        deleteProperty: (k) => propsMap.delete(k)
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
        put: (k, v) => cacheMap.set(k, String(v)),
        remove: (k) => cacheMap.delete(k)
      })
    },
    LockService: {
      getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} })
    },
    ScriptApp: {
      getProjectTriggers: () => [],
      deleteTrigger: () => {},
      newTrigger: (fn) => ({
        timeBased: () => ({
          after: (ms) => ({ create: () => createdTriggers.push({ fn, afterMs: ms }) }),
          everyMinutes: (m) => ({ create: () => createdTriggers.push({ fn, everyMinutes: m }) })
        }),
        forSpreadsheet: () => ({
          onEdit: () => ({ create: () => createdTriggers.push({ fn, kind: 'onEdit' }) }),
          onChange: () => ({ create: () => createdTriggers.push({ fn, kind: 'onChange' }) })
        })
      })
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getId: () => LIVE_RECONCILE_SHEET_ID,
        getSheetByName: (n) => sheetsByName[n] || null
      }),
      getActiveSheet: () => sheetsByName['TK công ty']
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchCalls.push({ url, opts, body: JSON.parse(opts.payload) });
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true }) };
      }
    }
  };
  vm.createContext(sandbox);
  new vm.Script(gasSrc, { filename: 'gas_reconcile_2027_autosync.gs' }).runInContext(sandbox);

  // 1) Sync all tabs -> skips 1 green row, forwards 1 errorRow, sends 2 valid rows with col H/O bankPayerName & forceUpsert: true
  const r1 = sandbox.syncReconcile2027AutoSync(null, { forceSync: false });
  assert.equal(r1.status, 200);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].body.forceUpsert, true);
  assert.equal(fetchCalls[0].body.meta.skippedTerminalGreenCount, 1);
  assert.equal(fetchCalls[0].body.errorRows.length, 1);
  assert.equal(fetchCalls[0].body.errorRows[0].errorCode, 'INVALID_TX_DATE');
  assert.equal(fetchCalls[0].body.rows.length, 2);
  assert.equal(fetchCalls[0].body.rows[0].bankPayerName, 'NGUYEN VAN GAS');
  assert.equal(fetchCalls[0].body.rows[1].bankPayerName, 'PAYER PL GAS');

  // 2) Immediate 2nd call within 15s -> debounced & schedules 60s retry trigger
  const r2 = sandbox.syncReconcile2027AutoSync('TK công ty', { forceSync: false });
  assert.equal(r2.skipped, true);
  assert.equal(r2.body.reason, 'DEBOUNCED_15S_QUEUED_RETRY');
  assert.ok(createdTriggers.some((t) => t.fn === 'onReconcile2027RetryPending_' && t.afterMs === 60000));

  // 3) CAS Row-Guard protects TK PL!U:W (writes col 29..30 AC:AD) & aborts on Row-Drift!
  const casOk = sandbox.writeBackReconcileRowCas_('TK PL', 2, 'FT_GAS_PL_02', 1500000, 'PT2001', 'Đã khớp & lập PT', 1500000);
  assert.equal(casOk.ok, true);
  assert.equal(casOk.writtenRange, 'AC2:AD2');
  assert.equal(writtenCells[0].c1, 29, 'TK PL write MUST start at col AC (29), NEVER U:W');

  const casDrift = sandbox.writeBackReconcileRowCas_('TK PL', 2, 'FT_WRONG_ROW', 1500000, 'PT2001', 'Đã khớp & lập PT', 1500000);
  assert.equal(casDrift.ok, false);
  assert.equal(casDrift.error, 'ROW_DRIFT_CAS_ABORT');

  // 4) Version-agnostic triggers
  const trigRes = sandbox.setupReconcile2027Triggers();
  assert.deepEqual(Array.from(trigRes.installed), ['onReconcile2027Edit', 'onReconcile2027Change', 'onReconcile2027PeriodicSync']);

  // 5) Zero Unicode Emoji across all 6 owned files
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
  const ownedFiles = [
    'functions/api/ops-reconcile.js',
    'functions/api/ops-sheet-bridge.js',
    'functions/api/tingee-webhook.js',
    'functions/_lib/debitAutoPcEngine.js',
    'scripts/gas_reconcile_2027_autosync.gs',
    'tests/v61177_t36_b1_reconcile_10cases.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(content), false, `Owned file ${rel} MUST contain ZERO Unicode Emoji`);
  }
});
