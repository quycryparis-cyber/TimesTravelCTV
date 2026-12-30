'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const REPO_ROOT = path.resolve(__dirname, '..');
const LIVE_RECONCILE_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';

function importEsm(...segments) {
  return import(pathToFileURL(path.join(REPO_ROOT, ...segments)).href);
}

function generateRsaKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = publicKey.export({ format: 'jwk' });
  const kid = 'kid_t35_b1_rec';
  pubJwk.kid = kid;
  pubJwk.alg = 'RS256';
  pubJwk.use = 'sig';
  return { pem, pubJwk, kid };
}

const SHARED_RSA = generateRsaKeyPair();

async function mintJwt(edgeAuth, pem, kid, { uid = 'u-nv005', email = 'dieuhanh.timestravel@gmail.com', role = 'accountant_general' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravel-test',
    aud: 'timestravel-test',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    role,
    iat: now - 10,
    exp: now + 3600
  })).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  const sig = signer.sign(pem).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravel-test',
    FB_PROJECT_ID: 'timestravel-test',
    FB_SA_CLIENT_EMAIL: 'sa@timestravel-test.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    RECONCILE_2027_SHEET_ID: LIVE_RECONCILE_SHEET_ID,
    ...extra
  };
}

function makeReq(url, jwt, body) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt}`
    },
    body: JSON.stringify(body || {})
  });
}

function encodeFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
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
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map(decodeFsValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, fv] of Object.entries(v.mapValue?.fields || {})) out[k] = decodeFsValue(fv);
    return out;
  }
  return null;
}

function makeMockPlatform(pubJwk, sheetTabs = {}) {
  const docs = new Map();
  const sheetsValueUpdates = [];
  const sheetsColorUpdates = [];
  const calls = [];
  let txSeq = 1;

  const basePath = 'projects/timestravel-test/databases/(default)/documents/';
  const toFsDoc = (relPath, data) => ({
    name: `${basePath}${relPath}`,
    fields: encodeFsValue(data).mapValue.fields
  });
  const parseRel = (fullName) => {
    const idx = String(fullName || '').indexOf('/documents/');
    const raw = idx >= 0 ? String(fullName).slice(idx + '/documents/'.length) : String(fullName || '');
    return raw.split('/').map((seg) => decodeURIComponent(seg)).join('/');
  };

  async function fetcher(url, init = {}) {
    const u = String(url);
    calls.push({ url: u, method: init.method || 'GET' });
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-t35-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      if (u.includes('/values:batchGet')) {
        const parsed = new URL(u);
        const ranges = parsed.searchParams.getAll('ranges');
        const valueRanges = ranges.map((r) => {
          const m = r.match(/^'([^']+)'!/);
          const tab = m ? m[1] : '';
          return { range: r, values: sheetTabs[tab] || [] };
        });
        return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID, valueRanges }), { status: 200 });
      }
      if (u.includes('/values:batchUpdate')) {
        const payload = JSON.parse(init.body || '{}');
        sheetsValueUpdates.push(payload);
        return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID, totalUpdatedCells: (payload.data || []).length }), { status: 200 });
      }
      if (u.includes(':batchUpdate')) {
        const payload = JSON.parse(init.body || '{}');
        sheetsColorUpdates.push(payload);
        return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID, replies: (payload.requests || []).map(() => ({})) }), { status: 200 });
      }
      return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (u.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const out = (payload.documents || []).map((docName) => {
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
      if ((init.method || 'GET').toUpperCase() === 'GET') {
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
      if ((init.method || '').toUpperCase() === 'PATCH' || (init.method || '').toUpperCase() === 'POST') {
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
    calls,
    sheetsValueUpdates,
    sheetsColorUpdates,
    setDoc: (rel, data) => docs.set(rel, data),
    getDoc: (rel) => docs.get(rel),
    fetcher
  };
}

function seedAccountant(plat) {
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Lan Anh (KTTH)',
    staffId: 'NV005',
    role: 'accountant_general',
    staffRole: 'accountant_general',
    active: true,
    permissions: { ops_access: true, ops_finance: true, col_AO: true, col_BZ: true }
  });
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'live',
    killSwitchFinanceWrite: false,
    reconcile2027SheetId: LIVE_RECONCILE_SHEET_ID
  });
}

function makeStandardRow({ date = '', debit = '', credit = '', content = '', txRef = '', confirm = '', category = '' } = {}) {
  const arr = new Array(31).fill('');
  arr[2] = date;     // C
  arr[4] = debit;    // E
  arr[5] = credit;   // F
  arr[8] = content;  // I
  arr[9] = txRef;    // J
  arr[11] = confirm; // L
  arr[13] = category;// N
  return arr;
}

function makePlRow({ date = '', txRef = '', debit = '', credit = '', content = '', colU = 'MBB', confirmW = '', categoryY = '' } = {}) {
  const arr = new Array(31).fill('');
  arr[3] = date;       // D
  arr[5] = txRef;      // F
  arr[8] = debit;      // I
  arr[9] = credit;     // J
  arr[10] = content;   // K
  arr[20] = colU;      // U (protected partner bank)
  arr[22] = confirmW;  // W (confirmed code)
  arr[24] = categoryY; // Y
  return arr;
}

// ============================================================================
// TC01: M35.11 Unified Parser (opsFinanceSchema + ops-reconcile + ops-sheet-bridge)
// ============================================================================
test('v6.11.62 T35-B1 [TC01]: M35.11 unified parser — single bare code hard-block SINGLE_CODE_EXCEEDS_REMAINING, multi-code :/= & ;/newline + bridge guard', async () => {
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const bridgeApi = await importEsm('functions', 'api', 'ops-sheet-bridge.js');

  // 1. Single bare code <= remaining -> OK
  const okSingle = recApi.parseMultiTypeOrderAllocationCell('TIMESBK4126', {
    expectedAmount: 2500000,
    orderRemainingVnd: 3000000,
    allowPartialSurplus: true
  });
  assert.equal(okSingle.ok, true);
  assert.equal(okSingle.singleCodeImplicit, true);
  assert.equal(okSingle.allocations.length, 1);
  assert.equal(okSingle.allocations[0].amount, 2500000);

  // 2. Single bare code > remaining -> HARD BLOCK SINGLE_CODE_EXCEEDS_REMAINING (never alters amount!)
  const blockedSingle = recApi.parseMultiTypeOrderAllocationCell('TIMESBK4126', {
    expectedAmount: 3500000,
    orderRemainingVnd: 3000000,
    allowPartialSurplus: true
  });
  assert.equal(blockedSingle.ok, false);
  assert.equal(blockedSingle.errorCode, 'SINGLE_CODE_EXCEEDS_REMAINING');
  assert.equal(blockedSingle.rowColorState, 'red');
  assert.equal(blockedSingle.allocations.length, 0);

  // 3. Multi-code with ':' / '=' & ';' / newline + surplus -> surplus held, color spec maps to light red (#FCE8E6)
  const multiSurplus = recApi.parseMultiTypeOrderAllocationCell('TIMESBK0127: 2,000,000; TIMESBK0227 = 1,500,000', {
    expectedAmount: 4000000,
    allowPartialSurplus: true
  });
  assert.equal(multiSurplus.ok, true);
  assert.equal(multiSurplus.totalAllocated, 3500000);
  assert.equal(multiSurplus.isPartialSurplus, true);
  assert.equal(multiSurplus.surplusAmount, 500000);
  assert.equal(recApi.resolveReconcile2027SheetRowColorSpec(multiSurplus.rowColorState).hex, '#FCE8E6');

  // 4. Bridge row rejects corrupted serial date 4,630,039,647 & missing txRef when requireTxRef=true
  const badDateRow = bridgeApi.parseReconcile2027V23BridgeRow({
    sheetTab: 'TK công ty',
    txDate: '4,630,039,647',
    credit: 3120000,
    L: 'TIMESBK4126'
  });
  assert.equal(badDateRow.ok, false);
  assert.equal(badDateRow.error, 'INVALID_AMOUNT_OR_DATE');

  const missingRefRow = bridgeApi.parseReconcile2027V23BridgeRow({
    sheetTab: 'TK công ty',
    txDate: '05/10/2026 09:41:20',
    debit: 950000,
    L: 'TIMESBK4126',
    requireTxRef: true
  });
  assert.equal(missingRefRow.ok, false);
  assert.equal(missingRefRow.error, 'MISSING_TX_REF');

  // 5. Bridge row supports dynamic DP-* reserve code and preserves TK PL protected columns
  const plBridge = bridgeApi.parseReconcile2027V23BridgeRow({
    sheetTab: 'TK PL',
    txDate: '12/01/2027',
    credit: 1500000,
    txRef: 'FT_PL_001',
    U: 'Vietcombank',
    W: 'TIMESBK4126',
    AJ: 'DP-DAO-TAO-2027',
    orderRemainingVnd: 1000000
  });
  assert.equal(plBridge.ok, true);
  assert.equal(plBridge.reserveFundCode, 'DP-DAO-TAO-2027');
  assert.equal(plBridge.plProtectedColsLocked, true);
  assert.equal(plBridge.allocErrorCode, 'SINGLE_CODE_EXCEEDS_REMAINING');
  assert.equal(plBridge.rowColorState, 'red');
  assert.equal(plBridge.rowColorHex, '#FCE8E6');
});

// ============================================================================
// TC02: M35.11 Full 2-Way 4-Tab Sync (sync_reconcile_2027_sheet) + 3-Color Shading
// ============================================================================
test('v6.11.62 T35-B1 [TC02]: sync_reconcile_2027_sheet 2-way 4 tabs, protects 2 test rows TIMESBK4126, blocks exceed/dup/closed, U/V/W vs AC/AD, 3-color batch <= 12 subrequests', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  edgeAuth.clearEdgeAuthCachesForTest();

  const sheetTabs = {
    'TK công ty': [
      // Row 2: Live test row 1 — missing col J (txRef) -> MUST NOT become real transaction (white #FFFFFF)
      makeStandardRow({ date: '05/10/2026 09:41:20', debit: '950,000', txRef: '', confirm: 'TIMESBK4126', category: 'Thanh toán NCC' }),
      // Row 3: Live test row 2 — corrupted date 4,630,039,647 & missing txRef -> MUST NOT become real transaction (red #FCE8E6)
      makeStandardRow({ date: '4,630,039,647', credit: '3,120,000', txRef: '', confirm: 'TIMESBK4126' }),
      // Row 4: Valid single bare code <= remaining -> issues PT + green (#E6F4EA) + writes U4:W4
      makeStandardRow({ date: '15/01/2027', credit: '2,000,000', txRef: 'FT_CTY_OK_01', confirm: 'TIMESBK5001' }),
      // Row 5: Single bare code EXCEEDS remaining (5M > 3M) -> SINGLE_CODE_EXCEEDS_REMAINING + red (#FCE8E6) + 0 voucher
      makeStandardRow({ date: '15/01/2027', credit: '5,000,000', txRef: 'FT_CTY_OVER_02', confirm: 'TIMESBK5002' }),
      // Row 6: Multi-code with ';' & '=' + surplus 500k -> issues PT + surplus PTC + red (#FCE8E6)
      makeStandardRow({ date: '16/01/2027', credit: '3,500,000', txRef: 'FT_CTY_MULTI_03', confirm: 'TIMESBK5002: 2,000,000; TIMESBK5003 = 1,000,000' }),
      // Row 7: Duplicate account+txRef of Row 4 -> DUPLICATE_TX_REF + red (#FCE8E6) + 0 duplicate voucher
      makeStandardRow({ date: '15/01/2027', credit: '2,000,000', txRef: 'FT_CTY_OK_01', confirm: 'TIMESBK5001' }),
      // Row 8: Closed period 2026-11 -> PERIOD_CLOSED_ADJUSTMENT_REQUIRED + red (#FCE8E6)
      makeStandardRow({ date: '10/11/2026', credit: '1,000,000', txRef: 'FT_CTY_CLOSED_04', confirm: 'TIMESBK5003' })
    ],
    'TK PL': [
      // Row 2: Valid TK PL credit -> writes ONLY AC2:AD2 (NEVER U/V/W!) + green (#E6F4EA)
      makePlRow({ date: '17/01/2027', txRef: 'FT_PL_OK_01', credit: '1,000,000', colU: 'Techcombank', confirmW: 'TIMESBK5003' })
    ],
    'TK NTS': [
      // Row 2: Valid outgoing PC on TK NTS -> writes U2:W2 + green (#E6F4EA)
      makeStandardRow({ date: '18/01/2027', debit: '1,500,000', txRef: 'FT_NTS_OUT_01', confirm: 'TIMESBK5001', category: 'Thanh toán NCC' })
    ],
    'Nguồn khác': [
      // Row 2: Missing confirmed code -> MISSING_CONFIRMED_CODE + white (#FFFFFF)
      makeStandardRow({ date: '19/01/2027', credit: '500,000', txRef: 'FT_OTHER_MISS_01', confirm: '' })
    ]
  };

  const plat = makeMockPlatform(pubJwk, sheetTabs);
  const env = makeEnv(pem);
  seedAccountant(plat);
  plat.setDoc('ops_operating_closures/live_period_2026-11', { status: 'closed', period: '2026-11' });
  plat.setDoc('ops_orders/TIMESBK5001', {
    orderCode: 'TIMESBK5001', dataEnv: 'live', status: 'confirmed', guestRepName: 'Khach 5001',
    salesEmail: 'sales12@timestravel.vn', salesUid: 'u-sales12',
    totalReceivable: 2000000, actualReceived: 0, remainingReceivable: 2000000,
    totalPayable: 1500000, totalNet: 1500000, actualPaid: 0, remainingPayable: 1500000
  });
  plat.setDoc('ops_orders/TIMESBK5002', {
    orderCode: 'TIMESBK5002', dataEnv: 'live', status: 'confirmed', guestRepName: 'Khach 5002',
    salesEmail: 'sales12@timestravel.vn', salesUid: 'u-sales12',
    totalReceivable: 3000000, actualReceived: 0, remainingReceivable: 3000000
  });
  plat.setDoc('ops_orders/TIMESBK5003', {
    orderCode: 'TIMESBK5003', dataEnv: 'live', status: 'confirmed', guestRepName: 'Khach 5003',
    salesEmail: 'sales12@timestravel.vn', salesUid: 'u-sales12',
    totalReceivable: 4000000, actualReceived: 0, remainingReceivable: 4000000
  });

  const jwt = await mintJwt(edgeAuth, pem, kid);
  const res = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'live'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.tabsProcessed.length, 4);
  assert.ok(json.subrequestCount <= 12, `Subrequest count ${json.subrequestCount} must be <= 12`);
  assert.equal(json.valuesPushed, true);
  assert.equal(json.colorsPushed, true);

  // Verify test rows 2 & 3 on TK công ty NEVER became real vouchers
  const r2 = json.rows.find((r) => r.sheetTab === 'TK công ty' && r.rowIndex === 2);
  const r3 = json.rows.find((r) => r.sheetTab === 'TK công ty' && r.rowIndex === 3);
  assert.equal(r2.errorCode, 'MISSING_TX_REF');
  assert.equal(r2.rowColorHex, '#FFFFFF');
  assert.equal(r2.voucherNo, '');
  assert.equal(r3.errorCode, 'INVALID_TX_DATE');
  assert.equal(r3.rowColorHex, '#FCE8E6');
  assert.equal(r3.voucherNo, '');

  // Row 4: Matched single code -> green #E6F4EA + PT issued
  const r4 = json.rows.find((r) => r.sheetTab === 'TK công ty' && r.rowIndex === 4);
  assert.equal(r4.outcome, 'ISSUED');
  assert.equal(r4.rowColorHex, '#E6F4EA');
  assert.ok(r4.voucherNo.startsWith('PT'));

  // Row 5: Single code exceeds remaining -> hard blocked SINGLE_CODE_EXCEEDS_REMAINING + red #FCE8E6
  const r5 = json.rows.find((r) => r.sheetTab === 'TK công ty' && r.rowIndex === 5);
  assert.equal(r5.errorCode, 'SINGLE_CODE_EXCEEDS_REMAINING');
  assert.equal(r5.rowColorHex, '#FCE8E6');
  assert.equal(r5.voucherNo, '');

  // Row 6: Multi-code with surplus 500k -> PTC created + red #FCE8E6
  const r6 = json.rows.find((r) => r.sheetTab === 'TK công ty' && r.rowIndex === 6);
  assert.equal(r6.outcome, 'ISSUED_WITH_SURPLUS');
  assert.equal(r6.surplusAmount, 500000);
  assert.ok(r6.surplusPendingVoucherNo.startsWith('PTC'));
  assert.equal(r6.rowColorHex, '#FCE8E6');

  // Row 7: Duplicate txRef -> DUPLICATE_TX_REF + red #FCE8E6
  const r7 = json.rows.find((r) => r.sheetTab === 'TK công ty' && r.rowIndex === 7);
  assert.equal(r7.errorCode, 'DUPLICATE_TX_REF');
  assert.equal(r7.rowColorHex, '#FCE8E6');

  // Row 8: Closed period -> requires open period adjustment
  const r8 = json.rows.find((r) => r.sheetTab === 'TK công ty' && r.rowIndex === 8);
  assert.equal(r8.errorCode, 'PERIOD_CLOSED_ADJUSTMENT_REQUIRED');
  assert.equal(r8.requiresOpenPeriodAdjustment, true);
  assert.equal(r8.rowColorHex, '#FCE8E6');

  // Verify Sheets value write ranges: U:W on standard tabs, AC:AD ONLY on TK PL (0 touches to TK PL U/V/W!)
  const writtenRanges = plat.sheetsValueUpdates[0].data.map((d) => d.range);
  assert.ok(writtenRanges.includes("'TK công ty'!U4:W4"));
  assert.ok(writtenRanges.includes("'TK NTS'!U2:W2"));
  assert.ok(writtenRanges.includes("'TK PL'!AC2:AD2"));
  assert.equal(writtenRanges.some((rg) => rg.includes("'TK PL'!U") || rg.includes("'TK PL'!V") || rg.includes("'TK PL'!W")), false);

  // Verify 1 single spreadsheets:batchUpdate shaded all 10 non-blank rows
  assert.equal(plat.sheetsColorUpdates.length, 1);
  assert.equal(plat.sheetsColorUpdates[0].requests.length, 10);

  // Verify replay idempotency: running sync again produces 0 new vouchers (3-layer ops_reconcile_locks)
  const res2 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'live'
    }),
    env,
    fetcher: plat.fetcher
  });
  const json2 = await res2.json();
  assert.equal(json2.issuedCount, 0, 'Replay sync MUST issue 0 duplicate vouchers via 3-layer locks');
});

// ============================================================================
// TC03: M35.11 TK PL 403 Protection, QR Tingee vs Manual Transfer vs Replaced QR
// ============================================================================
test('v6.11.62 T35-B1 [TC03]: TK PL 403 block on U/V, row color dryRun, QR Tingee +1 max/order vs manual 0 vs REPLACED PTC & webhook 3-layer lock', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  edgeAuth.clearEdgeAuthCachesForTest();

  // 1. QR Tingee & Points policy checks
  const tingeeFirst = recApi.evaluateReconcile2027QrAndPointsPolicy({
    fundAccountGroup: 'COMPANY_BANK', direction: 'IN', isTingeeQr: true, exactCodeAndAmountMatched: true, priorOrderQrPointsAwarded: false
  });
  assert.equal(tingeeFirst.route, 'PT');
  assert.equal(tingeeFirst.notifySales, true);
  assert.equal(tingeeFirst.qrPointsDelta, 1);

  const tingeeSecond = recApi.evaluateReconcile2027QrAndPointsPolicy({
    fundAccountGroup: 'COMPANY_BANK', direction: 'IN', isTingeeQr: true, exactCodeAndAmountMatched: true, priorOrderQrPointsAwarded: true
  });
  assert.equal(tingeeSecond.qrPointsDelta, 0, 'Max +1 QR point per original order');

  const replacedQr = recApi.evaluateReconcile2027QrAndPointsPolicy({
    fundAccountGroup: 'COMPANY_BANK', direction: 'IN', isTingeeQr: true, qrIntentStatus: 'REPLACED', exactCodeAndAmountMatched: true
  });
  assert.equal(replacedQr.route, 'PTC');
  assert.equal(replacedQr.autoIssueVoucher, false);
  assert.equal(replacedQr.qrPointsDelta, 0);

  const manualLanAnh = recApi.evaluateReconcile2027QrAndPointsPolicy({
    fundAccountGroup: 'COMPANY_BANK', direction: 'IN', isTingeeQr: false, exactCodeAndAmountMatched: true
  });
  assert.equal(manualLanAnh.route, 'PT');
  assert.equal(manualLanAnh.notifySales, true);
  assert.equal(manualLanAnh.qrPointsDelta, 0);

  const pcPolicy = recApi.evaluateReconcile2027QrAndPointsPolicy({
    fundAccountGroup: 'COMPANY_BANK', direction: 'OUT', hasApprovedDisbursementDoc: true
  });
  assert.equal(pcPolicy.route, 'PC');
  assert.equal(pcPolicy.voucherIssuedEqualsTransferred, false);
  assert.equal(pcPolicy.qrPointsDelta, 0);

  // 2. sync_reconcile_2027_sheet_row blocks TK PL U/V with 403 & supports W + colorBatchUpdatePayload on standard tabs
  const plat = makeMockPlatform(pubJwk);
  const env = makeEnv(pem);
  seedAccountant(plat);
  const jwt = await mintJwt(edgeAuth, pem, kid);

  const rBlockPl = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'sync_reconcile_2027_sheet_row',
      sheetTab: 'TK PL',
      rowIndex: 2,
      dryRun: true,
      cells: { U: 'SHOULD_BLOCK' }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBlockPl.status, 403);
  const jBlockPl = await rBlockPl.json();
  assert.equal(jBlockPl.error, 'PROTECTED_PL_BANK_COLUMN_FORBIDDEN');
  assert.equal(jBlockPl.code, 'PL_PROTECTED_COLUMN_WRITE_BLOCKED');

  const rStdRow = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'sync_reconcile_2027_sheet_row',
      sheetTab: 'TK công ty',
      rowIndex: 4,
      dryRun: true,
      confirmedCode: 'TIMESBK5001',
      webVoucherCode: 'PT1001',
      webSyncStatus: 'Đã khớp & lập PT',
      voucherAmount: 2000000,
      rowColorState: 'green'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rStdRow.status, 200);
  const jStdRow = await rStdRow.json();
  assert.ok(jStdRow.updatedColumns.includes('U'));
  assert.ok(jStdRow.updatedColumns.includes('V'));
  assert.ok(jStdRow.updatedColumns.includes('W'));
  assert.equal(jStdRow.rowColorHex, '#E6F4EA');
  assert.equal(jStdRow.colorBatchUpdatePayload.requests.length, 1);

  // 3. 3-layer lock: pre-existing ops_qr_webhook_events blocks duplicate PT in handleConfirmYellowCell
  plat.setDoc('ops_orders/TIMESBK6001', {
    orderCode: 'TIMESBK6001', dataEnv: 'live', status: 'confirmed', guestRepName: 'Khach QR',
    totalReceivable: 2000000, actualReceived: 0, remainingReceivable: 2000000
  });
  plat.setDoc('ops_qr_webhook_events/qr_COMPANYBANK__FT_QR_DONE_99', {
    voucherNo: 'PT9999', routingOutcome: 'AUTO_PT', status: 'done'
  });
  const rDupQr = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      direction: 'IN',
      amountVnd: 2000000,
      yellowCellValue: 'TIMESBK6001',
      txDateIso: '2027-01-20',
      bankAccountKey: 'COMPANY_BANK',
      txRefNormalized: 'FT_QR_DONE_99'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDupQr.status, 200);
  const jDupQr = await rDupQr.json();
  assert.equal(jDupQr.reopenedExisting, true);
  assert.equal(jDupQr.voucherNo, 'PT9999');
});

// ============================================================================
// TC04: M35.11 GAS OpsEdgeSheetBridge.gs — selective unblock, 15s debounce, 25s lock, test row guard
// ============================================================================
test('v6.11.62 T35-B1 [TC04]: GAS OpsEdgeSheetBridge.gs selectively unblocks 1XWUP for reconcile_2027_v23, blocks test rows TIMESBK4126, 15s debounce + 25s lock + 60s retry', () => {
  const candidates = [
    path.join(REPO_ROOT, '_work', 'RC6', 'SOURCE-PRIVATE', 'gas', 'OpsEdgeSheetBridge.gs'),
    'D:\\làm web\\TimesTravelCTV\\_work\\RC6\\SOURCE-PRIVATE\\gas\\OpsEdgeSheetBridge.gs'
  ];
  const gasPath = candidates.find((p) => fs.existsSync(p));
  assert.ok(gasPath, 'OpsEdgeSheetBridge.gs must exist');
  const gasSrc = fs.readFileSync(gasPath, 'utf8');
  new vm.Script(gasSrc, { filename: 'OpsEdgeSheetBridge.gs' });

  const propsMap = new Map([
    ['TT_EDGE_BRIDGE_URL', 'https://ctv.timestravel.vn/api/ops-sheet-bridge'],
    ['TT_BRIDGE_HMAC_SECRET', 'super_secret_32_bytes_minimum_key_123456']
  ]);
  const cacheMap = new Map();
  const fetchCalls = [];
  const createdTriggers = [];

  const rowsCty = [
    ['STT', 'B', 'NGÀY', 'D', 'NỢ', 'CÓ', 'G', 'H', 'I', 'BÚT TOÁN', 'K', 'MÃ XN', 'M', 'MỤC', 'O'],
    ['1', '', '05/10/2026 09:41:20', '', '950,000', '0', '', '', 'Test 1', '', '', 'TIMESBK4126', '', 'Thanh toán NCC', ''],
    ['2', '', '4,630,039,647', '', '0', '3,120,000', '', '', 'Test 2', '', '', 'TIMESBK4126', '', '', ''],
    ['3', '', '15/01/2027', '', '0', '2,000,000', '', '', 'Real tx', 'FT_GAS_01', '', 'TIMESBK5001', '', '', '']
  ];
  const makeMockSheet = (name, data) => ({
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => Math.max(...data.map((r) => r.length)),
    getRange: (r1, c1, nr, nc) => ({
      getDisplayValues: () => data.slice(r1 - 1, r1 - 1 + nr).map((row) => {
        const padded = row.slice();
        while (padded.length < c1 - 1 + nc) padded.push('');
        return padded.slice(c1 - 1, c1 - 1 + nc);
      })
    })
  });
  const sheetsByName = { 'TK công ty': makeMockSheet('TK công ty', rowsCty) };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    isFinite,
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
  new vm.Script(gasSrc, { filename: 'OpsEdgeSheetBridge.gs' }).runInContext(sandbox);

  // 1. Selective unblock checks
  assert.throws(() => sandbox.assertAllowedSourceWorkbook_(LIVE_RECONCILE_SHEET_ID), /FORBIDDEN_OR_TEMPLATE_SHEET_BLOCKED/);
  assert.throws(() => sandbox.assertAllowedSourceWorkbook_(LIVE_RECONCILE_SHEET_ID, 'supplier_emails'), /FORBIDDEN_OR_TEMPLATE_SHEET_BLOCKED/);
  assert.equal(sandbox.assertAllowedSourceWorkbook_(LIVE_RECONCILE_SHEET_ID, 'reconcile_2027_v23'), true);
  assert.throws(() => sandbox.assertAllowedSourceWorkbook_('1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY', 'reconcile_2027_v23'), /FORBIDDEN_PRICE_SHEET_BLOCKED/);

  // 2. syncReconcile2027Tabs skips the 2 test rows TIMESBK4126 and sends only the 1 valid row
  const r1 = sandbox.syncReconcile2027Tabs('TK công ty', { forceSync: false });
  assert.equal(r1.status, 200);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].body.domain, 'reconcile_2027_v23');
  assert.equal(fetchCalls[0].body.rows.length, 1, 'MUST skip both incomplete TIMESBK4126 test rows');
  assert.equal(fetchCalls[0].body.rows[0].bankTxRef, 'FT_GAS_01');
  assert.equal(fetchCalls[0].body.meta.skippedIncompleteTestRows, 2);

  // 3. Immediate second call within 15s is debounced & queues 60s auto-retry
  const r2 = sandbox.syncReconcile2027Tabs('TK công ty', { forceSync: false });
  assert.equal(r2.skipped, true);
  assert.equal(r2.body.reason, 'DEBOUNCED_15S_QUEUED_RETRY');
  assert.ok(createdTriggers.some((t) => t.fn === 'onBridgeRetryPending_' && t.afterMs === 60000));
});

// ============================================================================
// TC05: M35.19 Backend (ops-vouchers.js) + Frontend (OpsReconcileView.js) + Excel Export
// ============================================================================
test('v6.11.62 T35-B1 [TC05]: M35.19 Loại thu / Loại chi filter (backend + UI + tab reset + dual-direction + Excel M35.12 comma format + Zero Emoji)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersApi = await importEsm('functions', 'api', 'ops-vouchers.js');
  const recView = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const xlsxMod = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  edgeAuth.clearEdgeAuthCachesForTest();

  // 1. Backend ops-vouchers.js direction-aware category filtering
  const plat = makeMockPlatform(pubJwk);
  const env = makeEnv(pem);
  seedAccountant(plat);
  plat.setDoc('ops_vouchers_cash/PT1001', {
    voucherNo: 'PT1001', voucherType: 'PT', dataEnv: 'live', status: 'active', isVerified: true,
    orderCode: 'TIMESBK5001', businessCategory: 'ORDER_RECEIPT', amount: 2000000, voucherDate: '2027-01-15',
    fundAccountGroup: 'COMPANY_BANK', branchOffice: 'VPHN', partyName: 'Khach A'
  });
  plat.setDoc('ops_vouchers_cash/PT1002', {
    voucherNo: 'PT1002', voucherType: 'PT', dataEnv: 'live', status: 'active', isVerified: true,
    category30Id: 'CONG_NO_GIAM_DOC', category30Label: 'Công nợ Giám đốc', amount: 1500000, voucherDate: '2027-01-16',
    fundAccountGroup: 'COMPANY_BANK', branchOffice: 'VPĐN', partyName: 'Giam doc A'
  });
  plat.setDoc('ops_vouchers_cash/PC0001', {
    voucherNo: 'PC0001', voucherType: 'PC', dataEnv: 'live', status: 'active',
    category30Id: 'CONG_NO_GIAM_DOC', category30Label: 'Công nợ Giám đốc', amount: 3000000, voucherDate: '2027-01-16',
    fundAccountGroup: 'COMPANY_BANK', branchOffice: 'VPĐN', partyName: 'Giam doc A'
  });
  plat.setDoc('ops_vouchers_cash/PC0002', {
    voucherNo: 'PC0002', voucherType: 'PC', dataEnv: 'live', status: 'active',
    category30Id: 'MARKETING', category30Label: 'Marketing', amount: 800000, voucherDate: '2027-01-17',
    fundAccountGroup: 'COMPANY_BANK', branchOffice: 'VPHN', partyName: 'Agency MKT'
  });

  const jwt = await mintJwt(edgeAuth, pem, kid);
  // PT filtered by THU_TIEN_DON -> only PT1001
  const rPtOrder = await vouchersApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, {
      action: 'list', voucherType: 'PT', categoryFilter: 'THU_TIEN_DON'
    }),
    env,
    fetcher: plat.fetcher
  });
  const jPtOrder = await rPtOrder.json();
  assert.equal(jPtOrder.vouchers.length, 1);
  assert.equal(jPtOrder.vouchers[0].voucherNo, 'PT1001');

  // Dual-direction CONG_NO_GIAM_DOC on PT -> ONLY PT1002 (Báo Có), NOT PC0001!
  const rPtDual = await vouchersApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, {
      action: 'list', voucherType: 'PT', categoryFilter: 'CONG_NO_GIAM_DOC'
    }),
    env,
    fetcher: plat.fetcher
  });
  const jPtDual = await rPtDual.json();
  assert.equal(jPtDual.vouchers.length, 1);
  assert.equal(jPtDual.vouchers[0].voucherNo, 'PT1002');

  // Dual-direction CONG_NO_GIAM_DOC on PC -> ONLY PC0001 (Báo Nợ), NOT PT1002!
  const rPcDual = await vouchersApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, {
      action: 'list', voucherType: 'PC', categoryFilter: 'CONG_NO_GIAM_DOC'
    }),
    env,
    fetcher: plat.fetcher
  });
  const jPcDual = await rPcDual.json();
  assert.equal(jPcDual.vouchers.length, 1);
  assert.equal(jPcDual.vouchers[0].voucherNo, 'PC0001');

  // 2. Frontend pure helpers: PT options vs PC options, direction matching & Excel export M35.12 comma format
  const ptOpts = recView.getVoucherCategoryFilterOptionsUi('PT');
  const pcOpts = recView.getVoucherCategoryFilterOptionsUi('PC');
  assert.equal(ptOpts[0].id, 'ALL');
  assert.equal(ptOpts[0].label, 'Tất cả');
  assert.equal(ptOpts[1].id, 'THU_TIEN_DON');
  assert.equal(ptOpts[1].label, 'Thu tiền đơn');
  assert.equal(pcOpts.some((o) => o.id === 'THU_TIEN_DON'), false, 'PC Loại chi must NOT contain Thu tiền đơn');
  assert.equal(pcOpts.some((o) => o.id === 'MARKETING'), true);
  assert.equal(ptOpts.some((o) => o.id === 'MARKETING'), false, 'OUT-only category must NOT appear in PT Loại thu');
  assert.equal(ptOpts.some((o) => o.id === 'CONG_NO_GIAM_DOC'), true, 'BOTH category MUST appear in PT');
  assert.equal(pcOpts.some((o) => o.id === 'CONG_NO_GIAM_DOC'), true, 'BOTH category MUST appear in PC');

  // Filtered Excel build preserves negative adjustments, exact totals, and uses M35.12 comma formatCode
  const filteredSpec = recView.buildFilteredVouchersXlsxSpec([
    { voucherNo: 'PC0001', voucherType: 'PC', category30Id: 'CONG_NO_GIAM_DOC', amount: 3000000, voucherDate: '2027-01-16', fundAccountGroup: 'COMPANY_BANK', branchOffice: 'VPĐN', partyName: 'Giam doc A' },
    { voucherNo: 'ADJ001', voucherType: 'ADJ', category30Id: 'CONG_NO_GIAM_DOC', signedAmount: -250000, amount: 250000, voucherDate: '2027-01-17', fundAccountGroup: 'COMPANY_BANK', branchOffice: 'VPĐN', partyName: 'Dieu chinh' }
  ], { tabKey: 'PC', categoryFilterLabel: 'Công nợ Giám đốc' });
  assert.equal(filteredSpec.filteredCount, 2);
  assert.equal(filteredSpec.totalAmount, 2750000);
  const xlsxBytes = xlsxMod.buildOpsWorkbookXlsx({
    sheets: [{
      name: filteredSpec.sheetName,
      columns: filteredSpec.columns,
      rows: filteredSpec.rows,
      summaryTopRow: filteredSpec.summaryTopRow
    }],
    canViewFinancialColumns: true,
    canViewActualPaid: true
  });
  const xlsxText = Buffer.from(xlsxBytes).toString('utf8');
  assert.ok(xlsxText.includes('[$-409]#,##0;-[$-409]#,##0;0'), 'Excel export MUST use M35.12 US-comma format code');
  assert.ok(xlsxText.includes('<v>-250000</v>'), 'Excel export MUST preserve negative adjustments as numeric cells');
  assert.ok(xlsxText.includes('<f>SUM(I3:I4)</f><v>2750000</v>'), 'Excel export MUST include matching SUM formula');

  // 3. ZERO Unicode Emoji policy check across all 5 owned files
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
  const ownedFiles = [
    path.join(REPO_ROOT, 'functions', 'api', 'ops-reconcile.js'),
    path.join(REPO_ROOT, 'functions', 'api', 'ops-sheet-bridge.js'),
    path.join(REPO_ROOT, 'functions', 'api', 'ops-vouchers.js'),
    path.join(REPO_ROOT, 'src', 'views', 'ops', 'OpsReconcileView.js')
  ];
  for (const fp of ownedFiles) {
    const content = fs.readFileSync(fp, 'utf8');
    assert.equal(emojiRe.test(content), false, `Owned file ${path.basename(fp)} MUST contain ZERO Unicode Emoji`);
  }
});

// ============================================================================
// TC06: Happy DOM E2E UI verification for M35.19 (Loại thu/Loại chi + tab reset + Excel) & M35.11 (4-tab sync button)
// ============================================================================
test('v6.11.62 T35-B1 [TC06]: OpsReconcileView Happy DOM E2E — 4th filter slot Loại thu/Loại chi, auto-reset across PT/PC/PTC, filtered summary + Excel button & 4-tab sync button', async () => {
  const { loadHappyDom } = require('./_portable.cjs');
  const { Window } = loadHappyDom();
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = win;
  globalThis.document = win.document;

  try {
    const recView = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);

    const syncCalls = [];
    const mockVouchers = [
      {
        voucherNo: 'PT2001', voucherType: 'PT', status: 'active', isVerified: true,
        orderCode: 'TIMESBK5001', businessCategory: 'ORDER_RECEIPT',
        amount: 2000000, voucherDate: '2027-01-15', fundAccountGroup: 'COMPANY_BANK', branch: 'VPHN', partyName: 'Khach Mot'
      },
      {
        voucherNo: 'PT2002', voucherType: 'PT', status: 'active', isVerified: true,
        category30Id: 'CONG_NO_GIAM_DOC', category30Label: 'Công nợ Giám đốc',
        amount: 1500000, voucherDate: '2027-01-16', fundAccountGroup: 'COMPANY_BANK', branch: 'VPĐN', partyName: 'Giam doc'
      },
      {
        voucherNo: 'PC2001', voucherType: 'PC', status: 'active',
        category30Id: 'CONG_NO_GIAM_DOC', category30Label: 'Công nợ Giám đốc',
        amount: 3000000, voucherDate: '2027-01-16', fundAccountGroup: 'COMPANY_BANK', branch: 'VPĐN', partyName: 'Giam doc'
      },
      {
        voucherNo: 'PC2002', voucherType: 'PC', status: 'active',
        category30Id: 'MARKETING', category30Label: 'Marketing',
        amount: 900000, voucherDate: '2027-01-17', fundAccountGroup: 'COMPANY_BANK', branch: 'VPHN', partyName: 'Agency Ads'
      }
    ];
    const mockServerRows = [
      {
        txId: 'GD0001', gdCode: 'GD0001', txDate: '2027-01-15', direction: 'IN', amount: 2000000,
        fundAccountGroup: 'COMPANY_BANK', confirmedCodeCell: 'TIMESBK5001', webVoucherCode: 'PT2001',
        webSyncStatus: 'Đã khớp & lập PT', allocatedAmount: 2000000, rowColorState: 'green', sheetRowIndex: 4
      },
      {
        txId: 'GD0002', gdCode: 'GD0002', txDate: '2027-01-16', direction: 'IN', amount: 1500000,
        fundAccountGroup: 'PL_ACCOUNT', confirmedCodeCell: 'TIMESBK5002', webVoucherCode: 'PT2002',
        webSyncStatus: 'Đã khớp & lập PT', allocatedAmount: 1500000, rowColorState: 'green', sheetRowIndex: 2
      }
    ];

    const ctx = {
      actor: {
        email: 'dieuhanh.timestravel@gmail.com',
        name: 'Lan Anh',
        staffId: 'NV005',
        role: 'accountant_general',
        staffRole: 'accountant_general',
        canMutateFinanceVouchers: true,
        canSeeActualPaid: true,
        permissions: { ops_access: true, ops_finance: true, col_AO: true, col_BZ: true }
      },
      bootstrap: { config: { activeDataEnv: 'live', reconcile2027SheetId: LIVE_RECONCILE_SHEET_ID } },
      toast: () => {},
      client: {
        listVouchers: async () => ({ vouchers: mockVouchers }),
        listReconcileTransactions: async () => ({ transactions: [], allocations: [] }),
        listOrders: async () => ({ orders: [] }),
        listFundLedgers: async () => ({ ledgers: [] }),
        listReviewQueue: async () => ({ items: [] }),
        getQrStaffPointsSummary: async () => ({ rows: [], totals: { qrPointsTotal: 0 } }),
        listReconcileTransactionsPaginated: async () => ({
          rows: mockServerRows, totalRows: 2, combinedTotalRows: 2, page: 1, totalPages: 1
        }),
        syncReconcile2027Sheet: async (payload) => {
          syncCalls.push(payload);
          return { ok: true, issuedCount: 2, errorCount: 0, missingInfoCount: 0, duplicateCount: 0 };
        },
        syncReconcile2027SheetRow: async (payload) => {
          syncCalls.push({ rowSync: true, ...payload });
          return { ok: true };
        }
      }
    };

    const view = await recView.renderOpsReconcileView(host, ctx, { mode: 'thuchi', tab: 'PT' });
    await new Promise((r) => setTimeout(r, 30));

    // Open filter panel
    const filtBtn = host.querySelector('.ops-fin-filter-btn');
    assert.ok(filtBtn, 'Filter toggle button must exist');
    filtBtn.click();

    // 1. Check 4th slot in ops-grid-2 is 'Loại thu' on PT tab right after 'Văn phòng'
    const fPanel = host.querySelector('.ops-card.ops-grid-2');
    assert.ok(fPanel, 'Filter panel ops-grid-2 must exist');
    const fields = Array.from(fPanel.querySelectorAll('.ops-field'));
    assert.equal(fields.length, 4, 'Filter panel on PT tab must have exactly 4 fields (slot 4 next to Văn phòng)');
    assert.equal(fields[2].querySelector('.ops-label').textContent.trim(), 'Văn phòng');
    assert.equal(fields[3].querySelector('.ops-label').textContent.trim(), 'Loại thu');

    const catSelPt = host.querySelector('[data-reconcile-filter="voucher-category"]');
    assert.equal(catSelPt.getAttribute('data-voucher-category-mode'), 'PT');
    assert.equal(catSelPt.value, 'ALL');

    // Summary before filter: 2 PT = 3,500,000
    const sumBefore = host.querySelector('[data-voucher-filtered-summary="true"]');
    assert.equal(sumBefore.getAttribute('data-filtered-count'), '2');
    assert.equal(sumBefore.getAttribute('data-filtered-total'), '3500000');
    assert.ok(host.querySelector('[data-action="export-vouchers-xlsx"]'), 'Export Excel button must exist on PT tab');

    // Filter PT by THU_TIEN_DON -> only 1 PT (2,000,000)
    catSelPt.value = 'THU_TIEN_DON';
    catSelPt.dispatchEvent(new win.Event('change'));
    const sumAfterPt = host.querySelector('[data-voucher-filtered-summary="true"]');
    assert.equal(sumAfterPt.getAttribute('data-filtered-count'), '1');
    assert.equal(sumAfterPt.getAttribute('data-filtered-total'), '2000000');

    // 2. Switch to PC tab -> MUST auto-reset voucherCategoryFilter to 'ALL' and switch label to 'Loại chi'
    const pcTabBtn = host.querySelector('[data-thuchi-tab="PC"]');
    assert.ok(pcTabBtn);
    pcTabBtn.click();
    const catSelPc = host.querySelector('[data-reconcile-filter="voucher-category"]');
    assert.equal(catSelPc.getAttribute('data-voucher-category-mode'), 'PC');
    assert.equal(catSelPc.value, 'ALL', 'Switching PT -> PC MUST auto-reset category filter to ALL');
    const pcFields = Array.from(host.querySelector('.ops-card.ops-grid-2').querySelectorAll('.ops-field'));
    assert.equal(pcFields[3].querySelector('.ops-label').textContent.trim(), 'Loại chi');

    // Filter PC by dual-direction CONG_NO_GIAM_DOC -> 1 PC (3,000,000)
    catSelPc.value = 'CONG_NO_GIAM_DOC';
    catSelPc.dispatchEvent(new win.Event('change'));
    const sumAfterPc = host.querySelector('[data-voucher-filtered-summary="true"]');
    assert.equal(sumAfterPc.getAttribute('data-filtered-count'), '1');
    assert.equal(sumAfterPc.getAttribute('data-filtered-total'), '3000000');

    // 3. Switch PC -> PTC -> PT -> filter MUST be reset to ALL
    host.querySelector('[data-thuchi-tab="PTC"]').click();
    assert.equal(host.querySelector('[data-reconcile-filter="voucher-category"]'), null, 'PTC tab should not show PT/PC category select');
    host.querySelector('[data-thuchi-tab="PT"]').click();
    assert.equal(host.querySelector('[data-reconcile-filter="voucher-category"]').value, 'ALL');

    // 4. Switch to RECONCILE_2027 tab -> verify 4-tab sync button, 3-color legend, U/V/W vs AC/AD/AE badges
    const view2 = await recView.renderOpsReconcileView(host, ctx, { mode: 'thuchi', tab: 'RECONCILE_2027' });
    await new Promise((r) => setTimeout(r, 30));
    const sync4Btn = host.querySelector('[data-action="sync-reconcile-2027-4tabs"]');
    assert.ok(sync4Btn, 'Đồng bộ 2 chiều 4 tài khoản button must render on RECONCILE_2027 tab');
    assert.ok(host.querySelector('[data-reconcile-color-legend="true"]'), '3-color legend must render');
    assert.ok(host.querySelector('[data-std-uvw="GD0001"]'), 'Standard tab row must show U/V/W voucher info');
    assert.ok(host.querySelector('[data-pl-ac-ad="GD0002"]'), 'TK PL row must show AC/AD/AE voucher info');

    sync4Btn.click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(syncCalls.length, 1);
    assert.deepEqual(syncCalls[0].tabs, ['COMPANY_BANK', 'PL_ACCOUNT', 'NTS_ACCOUNT', 'OTHER_SOURCE']);

    if (view?.destroy) view.destroy();
    if (view2?.destroy) view2.destroy();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    win.close();
  }
});
