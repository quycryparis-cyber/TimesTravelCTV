'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

async function importEsm(...parts) {
  return import(pathToFileURL(path.join(ROOT, ...parts)).href);
}

function makeRsaKeyPair(kid = 'kid_v6825_export') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signRs256Jwt(privateKeyPem, kid, payload) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const body = b64url(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(data), privateKeyPem);
  return `${data}.${b64url(sig)}`;
}

function makeMockPlatform({ privateKey, pubJwk }) {
  const docs = new Map();
  const driveFiles = [];
  const drivePermissions = [];
  const sheetsBatchUpdates = [];
  const sheetsValuesByRange = new Map();
  const projectId = 'timestravelctv';
  const basePrefix = `projects/${projectId}/databases/(default)/documents/`;

  function toFsVal(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsVal) } };
    if (typeof v === 'object') {
      const fields = {};
      for (const [k, val] of Object.entries(v)) {
        if (val !== undefined) fields[k] = toFsVal(val);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  }

  function fromFsVal(fv) {
    if (!fv || typeof fv !== 'object') return null;
    if ('nullValue' in fv) return null;
    if ('booleanValue' in fv) return Boolean(fv.booleanValue);
    if ('integerValue' in fv) return Number(fv.integerValue);
    if ('doubleValue' in fv) return Number(fv.doubleValue);
    if ('stringValue' in fv) return String(fv.stringValue);
    if ('arrayValue' in fv) return (fv.arrayValue?.values || []).map(fromFsVal);
    if ('mapValue' in fv) {
      const out = {};
      for (const [k, v] of Object.entries(fv.mapValue?.fields || {})) out[k] = fromFsVal(v);
      return out;
    }
    return null;
  }

  function setDoc(docPath, obj) {
    docs.set(docPath, JSON.parse(JSON.stringify(obj)));
  }

  function docJson(docPath) {
    const obj = docs.get(docPath);
    if (!obj) return null;
    const fields = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) fields[k] = toFsVal(v);
    }
    return { name: `${basePrefix}${docPath}`, fields };
  }

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    const bodyText = typeof init.body === 'string' ? init.body : '';

    // Google OAuth token exchange
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock_sa_token', expires_in: 3600 }), { status: 200 });
    }
    // Firebase JWKS public keys
    if (u.includes('securetoken@system.gserviceaccount.com') || u.includes('robot/v1/metadata/x509')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    // Firestore transactions
    if (u.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx_mock_1' }), { status: 200 });
    }
    if (u.includes(':commit')) {
      const parsed = JSON.parse(bodyText || '{}');
      for (const w of (parsed.writes || [])) {
        if (w.update?.name) {
          const docPath = w.update.name.replace(basePrefix, '');
          const obj = {};
          for (const [k, fv] of Object.entries(w.update.fields || {})) obj[k] = fromFsVal(fv);
          docs.set(docPath, obj);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (u.includes(':batchGet')) {
      const parsed = JSON.parse(bodyText || '{}');
      const results = (parsed.documents || []).map((name) => {
        const docPath = name.replace(basePrefix, '');
        const found = docJson(docPath);
        return found ? { found } : { missing: name };
      });
      return new Response(JSON.stringify(results), { status: 200 });
    }
    if (u.includes('firestore.googleapis.com/v1/projects/')) {
      const m = u.match(/\/documents\/([^?]+)/);
      const docPath = m ? decodeURIComponent(m[1]) : '';
      if (method === 'GET') {
        if (!docPath.includes('/')) {
          const prefix = `${docPath}/`;
          const list = [];
          for (const key of docs.keys()) {
            if (key.startsWith(prefix)) list.push(docJson(key));
          }
          return new Response(JSON.stringify({ documents: list }), { status: 200 });
        }
        const found = docJson(docPath);
        return found
          ? new Response(JSON.stringify(found), { status: 200 })
          : new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH') {
        const parsed = JSON.parse(bodyText || '{}');
        const cur = docs.get(docPath) || {};
        for (const [k, fv] of Object.entries(parsed.fields || {})) cur[k] = fromFsVal(fv);
        docs.set(docPath, cur);
        return new Response(JSON.stringify(docJson(docPath)), { status: 200 });
      }
    }

    // Google Drive API
    if (u.includes('googleapis.com/drive/v3/files') && u.includes('/permissions') && method === 'POST') {
      const perm = JSON.parse(bodyText || '{}');
      drivePermissions.push({ url: u, perm });
      return new Response(JSON.stringify({ id: `perm_${drivePermissions.length}`, ...perm }), { status: 200 });
    }
    if (u.includes('googleapis.com/drive/v3/files') && method === 'GET') {
      const qMatch = u.match(/q=([^&]+)/);
      const qStr = qMatch ? decodeURIComponent(qMatch[1]) : '';
      const matched = driveFiles.filter((f) => qStr.includes(`name='${f.name}'`) && qStr.includes(`'${f.parent}' in parents`));
      return new Response(JSON.stringify({ files: matched }), { status: 200 });
    }
    if (u.includes('googleapis.com/drive/v3/files') && method === 'POST') {
      const payload = JSON.parse(bodyText || '{}');
      const id = `sheet_sales_${driveFiles.length + 1}`;
      const file = {
        id,
        name: payload.name,
        parent: payload.parents?.[0] || '',
        webViewLink: `https://docs.google.com/spreadsheets/d/${id}/edit`,
        tabs: [{ sheetId: 0, title: 'Sheet1' }]
      };
      driveFiles.push(file);
      return new Response(JSON.stringify(file), { status: 200 });
    }

    // Google Sheets API
    if (u.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      const idMatch = u.match(/spreadsheets\/([^/:?]+)/);
      const sid = idMatch ? decodeURIComponent(idMatch[1]) : '';
      const file = driveFiles.find((f) => f.id === sid);
      if (u.includes('/values:batchUpdate') && method === 'POST') {
        const parsed = JSON.parse(bodyText || '{}');
        sheetsBatchUpdates.push({ spreadsheetId: sid, ...parsed });
        for (const d of (parsed.data || [])) {
          sheetsValuesByRange.set(`${sid}::${d.range}`, d.values);
        }
        return new Response(JSON.stringify({ totalUpdatedRows: 10 }), { status: 200 });
      }
      if (u.includes('/values/') && method === 'GET') {
        return new Response(JSON.stringify({ values: [] }), { status: 200 });
      }
      if (u.includes(':batchUpdate') && method === 'POST') {
        const parsed = JSON.parse(bodyText || '{}');
        const replies = (parsed.requests || []).map((req) => {
          if (req.addSheet?.properties?.title) {
            const newId = (file?.tabs?.length || 1) * 100;
            const props = { sheetId: newId, title: req.addSheet.properties.title };
            if (file) file.tabs.push(props);
            return { addSheet: { properties: props } };
          }
          return {};
        });
        return new Response(JSON.stringify({ replies }), { status: 200 });
      }
      if (method === 'GET') {
        if (!file) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify({
          spreadsheetId: file.id,
          spreadsheetUrl: file.webViewLink,
          sheets: file.tabs.map((t) => ({ properties: t }))
        }), { status: 200 });
      }
    }

    return new Response(JSON.stringify({ error: 'UNHANDLED_MOCK_URL', url: u }), { status: 404 });
  };

  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privateKey,
    OPS_SALES_EXPORT_ROOT_FOLDER_ID: 'folder_sales_export_root_v6825'
  };

  return {
    env,
    docs,
    setDoc,
    fetcher,
    driveFiles,
    drivePermissions,
    sheetsBatchUpdates,
    sheetsValuesByRange
  };
}

test('v6.8.25 [1/5]: buildKieuGiang23ExportModel — 23 cols A-W, Row 1 SUM only (0 Cho NET), pure TIMESBK, leading-0 phone, Col U/W, Sales RBAC', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const xlsxMod = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');

  assert.equal(typeof reportsMod.buildKieuGiang23ExportModel, 'function');
  assert.equal(reportsMod.KIEU_GIANG_23_COLUMNS.length, 23);
  assert.deepEqual(
    reportsMod.KIEU_GIANG_23_COLUMNS.map((c) => [c.key, c.header]),
    xlsxMod.KIEU_GIANG_23_COLUMNS.map((c) => [c.key, c.header]),
    'Backend and OpsXlsxBuilder 23 columns A-W must match 100%'
  );

  const sampleOrders = [
    {
      orderCode: 'Mã nội bộ: TIMESBK0726\nCODE NCC: SUP-99',
      bookedDate: '2027-01-05',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      guestRepName: 'Nguyen Van An',
      guestPhone: '0912345678',
      ctvName: 'CTV Minh',
      primaryServiceName: 'Furama Resort Da Nang',
      roomSummary: 'Deluxe Ocean x2',
      primarySupplierCodeRef: 'SUP-99',
      totalRooms: 2,
      totalReceivable: 10000000,
      actualReceived: 6000000,
      remainingReceivable: 4000000,
      totalPayable: 8000000,
      actualPaid: 5000000,
      orderProfit: 2000000,
      creatorName: 'Nguyen Kieu Giang',
      note: 'Khach VIP',
      operatorName: 'Tran Dieu Hanh'
    },
    {
      orderCode: 'Đơn TIMESBK0826',
      bookedDate: '2027-01-09',
      checkIn: '2027-01-20',
      checkOut: '2027-01-21',
      guestRepName: 'Le Thi Binh',
      guestPhone: '0987654321',
      primaryServiceName: 'Vinpearl Nha Trang',
      totalRooms: 1,
      totalReceivable: 5000000,
      actualReceived: 5000000,
      remainingReceivable: 0,
      netMissingCount: 1,
      actualPaid: 3200000,
      salesStaffName: 'Nguyen Kieu Giang',
      operatorName: ''
    },
    // Duplicate orderCode to verify idempotency (must not duplicate!)
    {
      orderCode: 'TIMESBK0726',
      bookedDate: '2027-01-05',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      guestRepName: 'Nguyen Van An',
      guestPhone: '0912345678',
      ctvName: 'CTV Minh',
      primaryServiceName: 'Furama Resort Da Nang',
      roomSummary: 'Deluxe Ocean x2',
      primarySupplierCodeRef: 'SUP-99',
      totalRooms: 2,
      totalReceivable: 10000000,
      actualReceived: 6000000,
      remainingReceivable: 4000000,
      totalPayable: 8000000,
      actualPaid: 5000000,
      orderProfit: 2000000,
      creatorName: 'Nguyen Kieu Giang',
      note: 'Khach VIP',
      operatorName: 'Tran Dieu Hanh'
    }
  ];

  // 1. Sales actor (!canSeeActualPaid)
  const salesModel = reportsMod.buildKieuGiang23ExportModel(sampleOrders, {
    actor: { email: 'giang@timestravel.vn', role: 'sales', isSales: true },
    year: 2027,
    month: 1
  });

  assert.equal(salesModel.columnCount, 23);
  assert.equal(salesModel.tabName, 'T01 EXPORT 2027');
  assert.equal(salesModel.rows.length, 2, 'Duplicate orderCode must be deduplicated cleanly');
  assert.equal(salesModel.canSeeActualPaid, false);

  // Row 1: ONLY SUM formulas, 0 'Chờ NET'
  assert.equal(salesModel.summaryTopRow.totalReceivable.formula, 'SUM(N3:N4)');
  assert.equal(salesModel.summaryTopRow.actualReceived.formula, 'SUM(O3:O4)');
  assert.equal(salesModel.summaryTopRow.remainingReceivable.formula, 'SUM(P3:P4)');
  assert.equal(salesModel.summaryTopRow.totalNet.formula, 'SUM(Q3:Q4)');
  assert.equal(salesModel.summaryTopRow.actualPaid, '', 'Sales Row 1 actualPaid must be strictly empty');
  assert.equal(salesModel.summaryTopRow.remainingPayable, '', 'Sales Row 1 remainingPayable must be strictly empty');
  assert.equal(salesModel.summaryTopRow.orderProfit.formula, 'SUM(T3:T4)');
  assert.equal(JSON.stringify(salesModel.summaryTopRow).includes('Chờ NET'), false, 'Row 1 must have 0 Cho NET banner');
  assert.equal(JSON.stringify(salesModel.sheetValuesMatrix).includes('Chờ NET'), false, 'Matrix must have 0 Cho NET banner');

  // Row 3 & Row 4 checks
  const r1 = salesModel.rows[0];
  const r2 = salesModel.rows[1];
  assert.equal(r1.orderCode, 'TIMESBK0726', 'Col B must carry pure TIMESBK code only');
  assert.equal(r2.orderCode, 'TIMESBK0826', 'Col B must strip prefix text');
  assert.equal(r1.guestPhone, '0912345678', 'Leading zero phone preserved');
  assert.equal(salesModel.sheetValuesMatrix[2][6], "'0912345678", 'Google Sheets USER_ENTERED prefixes leading-zero phone with apostrophe');
  assert.equal(r1.creatorName, 'Nguyen Kieu Giang', 'Col U creatorName populated');
  assert.equal(r1.operatorName, 'Tran Dieu Hanh', 'Col W operatorName populated when assigned');
  assert.equal(r2.operatorName, '', 'Col W operatorName empty when unassigned');

  // Sales RBAC invariant: actualPaid & remainingPayable strictly '' with 0 hidden values
  assert.strictEqual(r1.actualPaid, '');
  assert.strictEqual(r1.remainingPayable, '');
  assert.strictEqual(r2.actualPaid, '');
  assert.strictEqual(r2.remainingPayable, '');
  assert.strictEqual(salesModel.sheetValuesMatrix[0][17], '');
  assert.strictEqual(salesModel.sheetValuesMatrix[0][18], '');
  assert.strictEqual(salesModel.sheetValuesMatrix[2][17], '');
  assert.strictEqual(salesModel.sheetValuesMatrix[2][18], '');

  // Verify XLSX output from shared model
  const xlsxBytes = xlsxMod.buildOpsWorkbookXlsx({
    sheets: [{ name: salesModel.tabName, columns: salesModel.columns, rows: salesModel.rows, summaryTopRow: salesModel.summaryTopRow }],
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: true
  });
  const xlsxXml = Buffer.from(xlsxBytes).toString('utf8');
  assert.ok(xlsxXml.includes('<f>SUM(N3:N4)</f>'));
  assert.equal(xlsxXml.includes('SUM(R3:R4)'), false, 'Sales XLSX must NOT leak actualPaid SUM formula');
  assert.equal(xlsxXml.includes('Chờ NET'), false, 'XLSX must NOT contain Cho NET banner');
  assert.ok(xlsxXml.includes('0912345678'));

  // 2. Accountant actor (canSeeActualPaid === true)
  const accModel = reportsMod.buildKieuGiang23ExportModel(sampleOrders, {
    actor: { email: 'kt@timestravel.vn', isAccountant: true },
    year: 2027,
    month: 1
  });
  assert.equal(accModel.canSeeActualPaid, true);
  assert.equal(accModel.rows[0].actualPaid, 5000000);
  assert.equal(accModel.rows[0].remainingPayable, 3000000);
  assert.equal(accModel.summaryTopRow.actualPaid.formula, 'SUM(R3:R4)');
  assert.equal(accModel.summaryTopRow.remainingPayable.formula, 'SUM(S3:S4)');
  assert.equal(accModel.sheetValuesMatrix[0][17], '=SUM(R3:R4)');
});

test('v6.8.25 [2/5]: Per-Sales/Year Drive file naming (TimesTravel_DonHang_<MaNV>_<HoTen>_<YYYY>), tab T01 EXPORT 2027, idempotent re-export & private per-Sales permission', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const keys = makeRsaKeyPair('kid_v6825_t2');
  const plat = makeMockPlatform(keys);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/giang@timestravel.vn', {
    email: 'giang@timestravel.vn',
    name: 'Nguyễn Kiều Giang',
    staffId: 'NV017',
    staffRole: 'sales',
    active: true
  });
  plat.setDoc('ops_staff_profiles/NV017', {
    staffId: 'NV017',
    fullName: 'Nguyễn Kiều Giang',
    email: 'giang@timestravel.vn',
    role: 'sales',
    status: 'active'
  });
  plat.setDoc('ops_orders/TIMESBK0726', {
    orderCode: 'TIMESBK0726',
    dataEnv: 'live',
    status: 'confirmed',
    salesEmail: 'giang@timestravel.vn',
    salesStaffId: 'NV017',
    salesStaffName: 'Nguyễn Kiều Giang',
    bookedDate: '2027-01-05',
    checkIn: '2027-01-10',
    checkOut: '2027-01-12',
    guestRepName: 'Khach A',
    guestPhone: '0912345678',
    primaryServiceName: 'Furama Resort',
    totalRooms: 1,
    totalReceivable: 9000000,
    actualReceived: 9000000,
    totalPayable: 7500000,
    actualPaid: 7500000,
    orderProfit: 1500000,
    operatorName: ''
  });

  const salesJwt = signRs256Jwt(keys.privateKey, keys.kid, {
    aud: 'timestravelctv',
    iss: 'https://securetoken.google.com/timestravelctv',
    sub: 'uid_nv017',
    email: 'giang@timestravel.vn',
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000) - 10
  });

  const callSave = async () => (await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_orders_to_google_sheet',
        ym: '2027-01'
      })
    }),
    env: plat.env,
    fetcher: plat.fetcher
  })).json();

  const res1 = await callSave();
  assert.equal(res1.ok, true);
  assert.equal(res1.driver, 'google_sheets_api');
  assert.equal(res1.fileName, 'TimesTravel_DonHang_NV017_Nguyen_Kieu_Giang_2027');
  assert.equal(res1.tabName, 'T01 EXPORT 2027');
  assert.equal(res1.spec.columnCount, 23);
  assert.equal(res1.spec.rows.length, 1);
  assert.strictEqual(res1.spec.rows[0].actualPaid, '');
  assert.equal(plat.driveFiles.length, 1);
  assert.equal(plat.driveFiles[0].parent, 'folder_sales_export_root_v6825');
  assert.equal(plat.drivePermissions.length, 1);
  assert.equal(plat.drivePermissions[0].perm.type, 'user');
  assert.equal(plat.drivePermissions[0].perm.emailAddress, 'giang@timestravel.vn');
  assert.equal(plat.drivePermissions.some((p) => p.perm.type === 'anyone'), false, 'NEVER grant anyoneWithLink');

  // Re-export same month -> reuses SAME spreadsheet & overwrites same tab cleanly (0 duplicate files, 0 duplicate orders)
  const res2 = await callSave();
  assert.equal(res2.ok, true);
  assert.equal(res2.spreadsheetId, res1.spreadsheetId);
  assert.equal(plat.driveFiles.length, 1, 'Idempotent re-export must NOT create duplicate Drive file');
  assert.equal(res2.spec.rows.length, 1, 'Idempotent re-export must NOT duplicate orders');

  // Verify Sheets API received USER_ENTERED with =SUM(...) on Row 1 and '0912345678 on Row 3
  const lastWrite = plat.sheetsBatchUpdates[plat.sheetsBatchUpdates.length - 1];
  assert.equal(lastWrite.valueInputOption, 'USER_ENTERED');
  const matrix = lastWrite.data[0].values;
  assert.equal(matrix[0][13], '=SUM(N3:N3)');
  assert.equal(matrix[0][17], '');
  assert.equal(matrix[1].length, 23);
  assert.equal(matrix[2][1], 'TIMESBK0726');
  assert.equal(matrix[2][6], "'0912345678");
});

test('v6.8.25 [3/5]: Fail-Closed EXPORT_DRIVE_FOLDER_NOT_CONFIGURED when OPS_SALES_EXPORT_ROOT_FOLDER_ID missing (xlsx_data still works)', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const keys = makeRsaKeyPair('kid_v6825_t3');
  const plat = makeMockPlatform(keys);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/giang@timestravel.vn', {
    email: 'giang@timestravel.vn',
    name: 'Nguyễn Kiều Giang',
    staffId: 'NV017',
    staffRole: 'sales',
    active: true
  });
  plat.setDoc('ops_staff_profiles/NV017', {
    staffId: 'NV017',
    fullName: 'Nguyễn Kiều Giang',
    email: 'giang@timestravel.vn',
    role: 'sales',
    status: 'active'
  });

  const salesJwt = signRs256Jwt(keys.privateKey, keys.kid, {
    aud: 'timestravelctv',
    iss: 'https://securetoken.google.com/timestravelctv',
    sub: 'uid_nv017',
    email: 'giang@timestravel.vn',
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000) - 10
  });

  const envNoFolder = { ...plat.env, OPS_SALES_EXPORT_ROOT_FOLDER_ID: '' };

  const gsheetRes = await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'export_my_orders_google_sheet', ym: '2027-01' })
    }),
    env: envNoFolder,
    fetcher: plat.fetcher
  });
  assert.equal(gsheetRes.status, 503);
  const gsheetJson = await gsheetRes.json();
  assert.equal(gsheetJson.ok, false);
  assert.equal(gsheetJson.error, 'EXPORT_DRIVE_FOLDER_NOT_CONFIGURED');

  // .xlsx 23-col export still works even when Drive folder is not configured
  const xlsxRes = await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'export_my_orders_monthly', mode: 'xlsx_data', format: 'kieu_giang_23', ym: '2027-01' })
    }),
    env: envNoFolder,
    fetcher: plat.fetcher
  });
  assert.equal(xlsxRes.status, 200);
  const xlsxJson = await xlsxRes.json();
  assert.equal(xlsxJson.ok, true);
  assert.equal(xlsxJson.spec.columnCount, 23);
});

test('v6.8.25 [4/5]: Hard 403 block on ANY attempt to write to Kieu Giang template sheet (1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc)', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  const keys = makeRsaKeyPair('kid_v6825_t4');
  const plat = makeMockPlatform(keys);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/giang@timestravel.vn', {
    email: 'giang@timestravel.vn',
    name: 'Nguyễn Kiều Giang',
    staffId: 'NV017',
    staffRole: 'sales',
    active: true
  });
  plat.setDoc('ops_staff_profiles/NV017', {
    staffId: 'NV017',
    fullName: 'Nguyễn Kiều Giang',
    email: 'giang@timestravel.vn',
    role: 'sales',
    status: 'active'
  });

  const salesJwt = signRs256Jwt(keys.privateKey, keys.kid, {
    aud: 'timestravelctv',
    iss: 'https://securetoken.google.com/timestravelctv',
    sub: 'uid_nv017',
    email: 'giang@timestravel.vn',
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000) - 10
  });

  const res = await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_orders_to_google_sheet',
        ym: '2027-01',
        targetSpreadsheetId: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc'
      })
    }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 403);
  const json = await res.json();
  assert.equal(json.ok, false);
  assert.equal(json.error, 'FORBIDDEN_TEMPLATE_SHEET_WRITE');
  assert.equal(plat.sheetsBatchUpdates.length, 0, 'Must perform ZERO Google Sheets writes');
});

test('v6.8.25 [5/5]: OpsOrderListView wiring for 23-col Kieu Giang export + Zero Emoji & Zero CDN hygiene', () => {
  const listSrc = fs.readFileSync(path.join(ROOT, 'src', 'views', 'ops', 'OpsOrderListView.js'), 'utf8');
  const reportsSrc = fs.readFileSync(path.join(ROOT, 'functions', 'api', 'ops-reports.js'), 'utf8');

  assert.ok(listSrc.includes("format: 'kieu_giang_23'"), 'OpsOrderListView must request kieu_giang_23 format');
  assert.ok(listSrc.includes('KIEU_GIANG_23_COLUMNS'), 'OpsOrderListView must use KIEU_GIANG_23_COLUMNS');
  assert.ok(listSrc.includes('EXPORT_DRIVE_FOLDER_NOT_CONFIGURED'), 'OpsOrderListView must handle EXPORT_DRIVE_FOLDER_NOT_CONFIGURED');
  assert.equal(listSrc.includes('đơn Chờ NET'), false, 'OpsOrderListView export UI must NOT emit Cho NET banner');

  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const [name, src] of [['OpsOrderListView.js', listSrc], ['ops-reports.js', reportsSrc]]) {
    assert.equal(strictEmojiRe.test(src), false, `${name} must have Zero Emoji`);
    assert.equal(cdnRe.test(src), false, `${name} must have Zero CDN`);
  }
});
