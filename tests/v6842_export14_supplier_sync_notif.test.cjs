'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

function makeRsa(kid = 'kid-v6842-w2') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6842-w2-shared');
const LIVE_SUPPLIER_MASTER_SHEET_ID = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';
const BRIDGE_SECRET = 'v6842_bridge_hmac_secret_super_strong_0123456789';

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false, isStaff = true }) {
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      isStaff,
      ctvApproved: true,
      approvalStatus: 'APPROVED',
      iat: now - 5,
      exp: now + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk, opts = {}) {
  const docs = new Map();
  const driveCalls = [];
  const sheetsBatchUpdates = [];
  const sheetsReads = [];
  const storedSheetValues = new Map();
  let txSeq = 1;
  let sheetFileSeq = 1;
  let nextSheetGid = 777001;
  const createdTabs = new Map();

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listPrefix = (prefix) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(prefix)) out.push({ id: k.slice(prefix.length), data: structuredClone(v) });
    }
    return out;
  };

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-25T02:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6842-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }

    // Google Drive mock
    if (url.includes('googleapis.com/drive/v3/files')) {
      const bodyObj = init.body ? JSON.parse(init.body) : null;
      driveCalls.push({ method, url, body: bodyObj });
      if (method === 'GET') {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (method === 'POST' && url.includes('/permissions')) {
        return new Response(JSON.stringify({ id: 'perm_001' }), { status: 200 });
      }
      if (method === 'POST') {
        const id = `live_sheet_${sheetFileSeq++}`;
        return new Response(
          JSON.stringify({
            id,
            name: bodyObj?.name || id,
            webViewLink: `https://docs.google.com/spreadsheets/d/${id}/edit`
          }),
          { status: 200 }
        );
      }
    }

    // Google Sheets mock
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      if (url.includes('/values:batchUpdate') && method === 'POST') {
        const payload = JSON.parse(init.body || '{}');
        sheetsBatchUpdates.push({ url, payload });
        if (opts.failSheetsWriteStatus) {
          return new Response(JSON.stringify({ error: { message: 'PERMISSION_DENIED' } }), { status: opts.failSheetsWriteStatus });
        }
        for (const item of (Array.isArray(payload.data) ? payload.data : [])) {
          if (item?.range) {
            storedSheetValues.set(item.range, structuredClone(item.values || []));
          }
        }
        return new Response(
          JSON.stringify({ spreadsheetId: 'mock_sheet', totalUpdatedCells: 14 }),
          { status: 200 }
        );
      }
      if (url.includes(':batchUpdate') && method === 'POST') {
        const payload = JSON.parse(init.body || '{}');
        const replies = (payload.requests || []).map((r) => {
          if (r?.addSheet?.properties?.title) {
            const title = r.addSheet.properties.title;
            const sheetId = nextSheetGid++;
            createdTabs.set(title, sheetId);
            return { addSheet: { properties: { sheetId, title } } };
          }
          return {};
        });
        return new Response(JSON.stringify({ replies }), { status: 200 });
      }
      if (url.includes('/values/') && method === 'GET') {
        sheetsReads.push({ url });
        const afterValues = url.split('/values/')[1] || '';
        const rawRange = decodeURIComponent(afterValues.split('?')[0]);
        if (opts.sheetReadValuesByRange && Object.prototype.hasOwnProperty.call(opts.sheetReadValuesByRange, rawRange)) {
          return new Response(JSON.stringify({ range: rawRange, values: opts.sheetReadValuesByRange[rawRange] }), { status: 200 });
        }
        if (storedSheetValues.has(rawRange)) {
          return new Response(JSON.stringify({ range: rawRange, values: storedSheetValues.get(rawRange) }), { status: 200 });
        }
        return new Response(JSON.stringify({ range: rawRange, values: [] }), { status: 200 });
      }
      if (method === 'GET') {
        const sheets = Array.from(createdTabs.entries()).map(([title, sheetId]) => ({
          properties: { sheetId, title }
        }));
        const m = /spreadsheets\/([^?]+)/.exec(url);
        const sid = m ? decodeURIComponent(m[1]) : 'live_sheet_1';
        return new Response(
          JSON.stringify({
            spreadsheetId: sid,
            spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sid}/edit`,
            sheets
          }),
          { status: 200 }
        );
      }
    }

    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }

    const prefix = 'projects/timestravelctv/databases/(default)/documents/';
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        } else if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const [rawRel, queryStr] = url.slice(idx + marker.length).split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc(body) || {};
        const params = new URLSearchParams(queryStr || '');
        const maskPaths = params.getAll('updateMask.fieldPaths');
        if (maskPaths.length && docs.has(rel)) {
          const cur = { ...docs.get(rel) };
          for (const fp of maskPaths) cur[fp] = parsed[fp];
          docs.set(rel, cur);
        } else {
          docs.set(rel, parsed);
        }
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'GET' && !rel.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(rel + '/') && !k.slice(rel.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }

    throw new Error(`Unexpected fetch URL: ${method} ${url}`);
  }

  return { docs, driveCalls, sheetsBatchUpdates, sheetsReads, storedSheetValues, setDoc, getDoc, listPrefix, fetcher };
}

function makeBaseEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    TT_BRIDGE_HMAC_SECRET: BRIDGE_SECRET,
    ...extra
  };
}

async function makeSignedBridgeReq({ bridgeMod, edgeAuth, domain, workbookId, payload, nonce = '' }) {
  const rawBody = JSON.stringify({ domain, workbookId, ...payload });
  const ts = String(Math.floor(Date.now() / 1000));
  const useNonce = nonce || `nonce_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const bodySha256 = await edgeAuth.sha256HexEdge(rawBody);
  const canonical = bridgeMod.buildBridgeCanonicalString({ timestamp: ts, nonce: useNonce, domain, workbookId, bodySha256 });
  const sig = await edgeAuth.hmacSha256HexEdge(canonical, BRIDGE_SECRET);
  return new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TT-Timestamp': ts,
      'X-TT-Nonce': useNonce,
      'X-TT-Domain': domain,
      'X-TT-Workbook-Id': workbookId,
      'X-TT-Signature': sig
    },
    body: rawBody
  });
}

/* ==================== 1. T21-M08: 14-COLUMN SALES EXPORT + PILOT/LIVE + PARITY ==================== */

test('v6.8.42 [M08-1]: buildSalesExport14Model outputs exact 14 cols, hard-strips all 13 forbidden cols, handles Chờ NET & multi-room single-row', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');

  const orders = [
    // Multi-room order with 2 items, multiple NCC CODEs, retail guest, complete NET + approved commission rule
    {
      orderCode: 'TIMESBK0127',
      bookedDate: '2027-01-12',
      checkIn: '2027-01-20',
      checkOut: '2027-01-23',
      guestRepName: 'Nguyễn Minh Quân',
      guestPhone: '0909111222',
      guestEmail: 'quan@example.com',
      customerGroup: 'Khách lẻ VIP',
      branchCode: 'VPĐN',
      customerSource: 'Facebook',
      manualPrivateNote: 'Ghi chú nội bộ phải bị loại bỏ',
      creatorName: 'Thảo Sales',
      operatorName: 'Điều hành A',
      totalRooms: 3,
      totalRoomNights: 9,
      totalReceivable: 18000000,
      actualReceived: 10000000,
      remainingReceivable: 8000000,
      totalNet: 15000000,
      totalPayable: 15000000,
      actualPaid: 15000000,
      remainingPayable: 0,
      orderProfit: 3000000,
      netMissingCount: 0,
      status: 'confirmed'
    },
    // Order missing NET -> totalPayableVnd, profitVnd, estimatedCommissionDisplay MUST be 'Chờ NET' (NEVER fake 0)
    {
      orderCode: 'TIMESBK0227',
      bookedDate: '2027-01-15',
      checkIn: '2027-01-25',
      checkOut: '2027-01-27',
      guestRepName: 'Trần Lan',
      ctvName: 'Đại lý Minh Châu',
      customerSource: 'Zalo CTV',
      totalReceivable: 12000000,
      actualReceived: 4000000,
      remainingReceivable: 8000000,
      totalNet: null,
      orderProfit: null,
      netMissingCount: 1,
      status: 'waiting_supplier'
    },
    // Duplicate entry of TIMESBK0127 (must deduplicate to single row per order)
    {
      orderCode: 'TIMESBK0127',
      bookedDate: '2027-01-12',
      checkIn: '2027-01-20',
      checkOut: '2027-01-23',
      guestRepName: 'Nguyễn Minh Quân',
      totalReceivable: 18000000,
      actualReceived: 10000000,
      totalNet: 15000000,
      orderProfit: 3000000,
      netMissingCount: 0,
      status: 'confirmed'
    }
  ];

  const itemsByOrder = new Map([
    [
      'TIMESBK0127',
      [
        { itemId: 'TIMESBK0127_i1', supplierName: 'Bliss Hội An', roomSummary: 'Deluxe x2', supplierCodes: ['BLISS-01', 'BLISS-02'], itemStatus: 'confirmed' },
        { itemId: 'TIMESBK0127_i2', supplierName: 'KOI Resort', roomSummary: 'Bungalow x1', supplierCodeRef: 'KOI-88, TIMESBK0127', itemStatus: 'confirmed' }
      ]
    ],
    [
      'TIMESBK0227',
      [
        { itemId: 'TIMESBK0227_i1', supplierName: 'Garrya Mù Cang Chải', supplierCodeRef: '', netStatus: 'missing', itemStatus: 'waiting_supplier' }
      ]
    ]
  ]);

  const spec = reportsMod.buildSalesExport14Model(orders, {
    ym: '2027-01',
    itemsByOrder,
    financeLiveConfig: { commissionRuleConfigured: true, salesCommissionRatePct: 30, companyRetainPct: 70 }
  });

  // Exact 14 headers in exact order
  assert.equal(spec.columnCount, 14);
  assert.deepEqual(spec.headers, schema.SALES_EXPORT_14_COLUMNS.map((c) => c.header));
  assert.equal(spec.sheetValuesMatrix[0].length, 14);
  assert.deepEqual(spec.sheetValuesMatrix[0], spec.headers);

  // Zero forbidden columns in headers, CSV, values matrix, or JSON row keys
  for (const banned of schema.SALES_EXPORT_FORBIDDEN_COLUMNS) {
    assert.equal(spec.headers.includes(banned), false, `Forbidden header leaked: ${banned}`);
    assert.equal(spec.csvPayload.split('\r\n')[0].includes(banned), false, `Forbidden CSV header leaked: ${banned}`);
  }
  const allowedKeys = new Set(schema.SALES_EXPORT_14_COLUMNS.map((c) => c.key));
  for (const r of spec.rows) {
    assert.deepEqual(Object.keys(r).sort(), Array.from(allowedKeys).sort());
    for (const forbiddenKey of ['guestPhone', 'guestEmail', 'actualReceived', 'actualPaid', 'remainingPayable', 'note', 'manualPrivateNote', 'creatorName', 'operatorName', 'roomSummary', 'qty', 'roomNights', 'customerGroup', 'marketGroup']) {
      assert.equal(Object.prototype.hasOwnProperty.call(r, forbiddenKey), false, `Forbidden key ${forbiddenKey} present on row`);
    }
  }

  // Single row per order (no double-counting multi-room order)
  assert.equal(spec.rows.length, 2);
  const r1 = spec.rows.find((r) => r.orderCode === 'TIMESBK0127');
  assert.equal(r1.supplierSummary, 'Bliss Hội An · KOI Resort');
  assert.equal(r1.supplierCodeRef, 'BLISS-01, BLISS-02, KOI-88'); // comma-separated, NEVER concatenated with TIMESBK0127
  assert.equal(r1.totalReceivableVnd, 18000000);
  assert.equal(r1.totalPayableVnd, 15000000);
  assert.equal(r1.profitVnd, 3000000);
  assert.equal(r1.estimatedCommissionDisplay, 900000); // 30% of 3,000,000
  assert.equal(r1.remainingReceivableVnd, 8000000);
  assert.equal(r1.buyerDisplayName, 'Nguyễn Minh Quân'); // retail guest name
  assert.equal(r1.customerSource, 'Facebook');
  assert.equal(r1.bookingDate, '2027-01-12');

  const r2 = spec.rows.find((r) => r.orderCode === 'TIMESBK0227');
  assert.equal(r2.totalPayableVnd, 'Chờ NET');
  assert.equal(r2.profitVnd, 'Chờ NET');
  assert.equal(r2.estimatedCommissionDisplay, 'Chờ NET');
  assert.equal(r2.buyerDisplayName, 'Đại lý Minh Châu');

  // When commission rule is NOT configured -> 'Chờ đủ dữ liệu' (NEVER fake 0)
  const specNoRule = reportsMod.buildSalesExport14Model(orders, {
    ym: '2027-01',
    itemsByOrder,
    financeLiveConfig: { commissionRuleConfigured: false }
  });
  assert.equal(specNoRule.rows.find((r) => r.orderCode === 'TIMESBK0127').estimatedCommissionDisplay, 'Chờ đủ dữ liệu');
  assert.equal(specNoRule.rows.find((r) => r.orderCode === 'TIMESBK0227').estimatedCommissionDisplay, 'Chờ NET');
});

test('v6.8.42 [M08-2]: export_my_orders_monthly sales_14 Pilot mirror preview (0 Live Drive writes) vs Live Drive readback + tabUrl + Firestore link + Parity', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  db.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'preview_only',
    financeLiveConfig: { commissionRuleConfigured: true, salesCommissionRatePct: 25, companyRetainPct: 75 }
  });
  db.setDoc('portal_admins/thao@timestravel.vn', {
    email: 'thao@timestravel.vn',
    name: 'Kiều Phương Thảo',
    staffId: 'NV003',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    active: true
  });
  db.setDoc('ops_staff_profiles/NV003', {
    staffId: 'NV003',
    fullName: 'Kiều Phương Thảo',
    email: 'thao@timestravel.vn',
    role: 'sales',
    branchCode: 'VPĐN',
    status: 'active'
  });
  db.setDoc('ops_orders/TIMESBK1127', {
    orderCode: 'TIMESBK1127',
    dataEnv: 'pilot',
    salesEmail: 'thao@timestravel.vn',
    salesStaffId: 'NV003',
    branchCode: 'VPĐN',
    bookedDate: '2027-02-10',
    checkIn: '2027-02-18',
    checkOut: '2027-02-20',
    guestRepName: 'Khách Pilot',
    primaryServiceName: 'Bliss Hội An',
    primarySupplierCodeRef: 'BL-999',
    unreturnedCodeItemsCount: 1,
    codeReturnedToCustomer: false,
    totalReceivable: 10000000,
    actualReceived: 3000000,
    totalNet: 8000000,
    orderProfit: 2000000,
    netMissingCount: 0,
    status: 'confirmed'
  });
  db.setDoc('ops_orders/TIMESBK1227', {
    orderCode: 'TIMESBK1227',
    dataEnv: 'pilot',
    salesEmail: 'thao@timestravel.vn',
    salesStaffId: 'NV003',
    branchCode: 'VPĐN',
    bookedDate: '2027-02-11',
    checkIn: '2027-02-21',
    checkOut: '2027-02-22',
    guestRepName: 'Khách Hủy',
    primarySupplierCodeRef: 'CANCEL-CODE',
    unreturnedCodeItemsCount: 1,
    codeReturnedToCustomer: false,
    totalReceivable: 5000000,
    totalNet: null,
    orderProfit: null,
    netMissingCount: 1,
    status: 'cancelled'
  });

  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_nv003', email: 'thao@timestravel.vn', role: 'sales' });
  const envWithDrive = makeBaseEnv({ OPS_SALES_EXPORT_ROOT_FOLDER_ID: 'drv_sales_export_root_01' });

  // 1. Pilot gsheet sales_14 -> mode: 'pilot_mirror_preview', 0 Drive API calls, workbook & tab naming exact
  const pilotRes = await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'export_my_orders_monthly', mode: 'gsheet', format: 'sales_14', ym: '2027-02' })
    }),
    env: envWithDrive,
    fetcher: db.fetcher
  });
  assert.equal(pilotRes.status, 200);
  const pilotJson = await pilotRes.json();
  assert.equal(pilotJson.ok, true);
  assert.equal(pilotJson.mode, 'pilot_mirror_preview');
  assert.equal(pilotJson.isPreviewOnly, true);
  assert.equal(pilotJson.fileName, 'TimesTravel_DonHang_NV003_Kieu_Phuong_Thao_2027');
  assert.equal(pilotJson.tabName, 'T02 EXPORT 2027');
  assert.equal(pilotJson.spec.columnCount, 14);
  assert.equal(db.driveCalls.length, 0, 'Pilot export MUST NEVER touch Live Google Drive!');
  assert.equal(db.listPrefix('ops_commissions/').length, 0, 'Export MUST NEVER mutate commission ledger');

  // 2. Dashboard parity check: cancelled order NEVER counted in missing_net or has_code_unreturned
  const dashRes = await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'workspace_dashboard', dataEnv: 'pilot', mode: 'this_month' })
    }),
    env: envWithDrive,
    fetcher: db.fetcher
  });
  const dashJson = await dashRes.json();
  assert.equal(dashJson.todoCounts.hasCodeUnreturnedCount, 1);
  assert.equal(dashJson.todoCounts.missingNetCount, 0);

  // 3. Live mode without Drive folder -> fails honestly 503 EXPORT_DRIVE_FOLDER_NOT_CONFIGURED
  db.setDoc('ops_system_config/default', {
    activeDataEnv: 'live',
    gmailSendMode: 'live',
    financeLiveConfig: { commissionRuleConfigured: true, salesCommissionRatePct: 25, companyRetainPct: 75 }
  });
  db.setDoc('ops_orders/TIMESBK2127', {
    orderCode: 'TIMESBK2127',
    dataEnv: 'live',
    salesEmail: 'thao@timestravel.vn',
    salesStaffId: 'NV003',
    branchCode: 'VPĐN',
    bookedDate: '2027-02-14',
    checkIn: '2027-02-20',
    checkOut: '2027-02-22',
    guestRepName: 'Khách Live',
    primaryServiceName: 'KOI Resort',
    primarySupplierCodeRef: 'KOI-LIVE-01',
    totalReceivable: 12000000,
    actualReceived: 12000000,
    totalNet: 10000000,
    orderProfit: 2000000,
    netMissingCount: 0,
    status: 'confirmed'
  });

  const noFolderRes = await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'export_my_orders_monthly', mode: 'gsheet', format: 'sales_14', ym: '2027-02', dataEnv: 'live' })
    }),
    env: makeBaseEnv({ OPS_SALES_EXPORT_ROOT_FOLDER_ID: '' }),
    fetcher: db.fetcher
  });
  assert.equal(noFolderRes.status, 503);
  assert.equal((await noFolderRes.json()).error, 'EXPORT_DRIVE_FOLDER_NOT_CONFIGURED');

  // 4. Live mode WITH Drive folder -> writes 14-col matrix, verifies readback, persists link, returns spreadsheetUrl + tabUrl
  const liveRes = await reportsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'export_my_orders_monthly', mode: 'gsheet', format: 'sales_14', ym: '2027-02', dataEnv: 'live' })
    }),
    env: envWithDrive,
    fetcher: db.fetcher
  });
  assert.equal(liveRes.status, 200);
  const liveJson = await liveRes.json();
  assert.equal(liveJson.ok, true);
  assert.equal(liveJson.mode, 'gsheet');
  assert.equal(liveJson.driver, 'google_sheets_api');
  assert.equal(liveJson.verifiedReadback, true);
  assert.ok(liveJson.spreadsheetUrl.startsWith('https://docs.google.com/spreadsheets/d/'));
  assert.ok(liveJson.tabUrl.includes('#gid='));
  assert.equal(db.sheetsBatchUpdates.length, 1);
  assert.equal(db.sheetsBatchUpdates[0].payload.data[0].values[0].length, 14);
  assert.ok(db.getDoc('ops_staff_profiles/NV003')?.monthlyExportSheets?.['2027']?.tabUrl);
  assert.ok(db.getDoc('ops_system_config/sales_export_workbook_NV003_2027')?.spreadsheetUrl);
});

/* ==================== 2. T21-M18B: DETERMINISTIC EMAIL NCC SYNC (BLISS / KOI / GARRYA) ==================== */

test('v6.8.42 [M18B-1]: resolveSupplierEmailMatch matches Bliss/KOI (Col I) & Garrya (unique Col H) with BLANK Col A, rejects fuzzy & Col I/H conflicts', async () => {
  const suppliersMod = await importEsm('functions', 'api', 'ops-suppliers.js');

  const supplierDocs = [
    { id: 'KS0042', data: { supplierCode: 'KS0042', shortSupplierCode: 'KS042', name: 'Bliss Hội An Beach Resort', facilityId: '02522e6df34faa5fbfe2b51382c2f97f', ttksId: 'TTKS-BLISS', serviceType: 'hotel' } },
    { id: 'KS0108', data: { supplierCode: 'KS0108', shortSupplierCode: 'KS108', name: 'KOI Resort & Residence Đà Nẵng', facilityId: '113413dda2ad84b9ef681311afd9ae3f', ttksId: 'TTKS-KOI', serviceType: 'hotel' } },
    { id: 'KS0215', data: { supplierCode: 'KS0215', shortSupplierCode: 'KS215', name: 'Garrya Mù Cang Chải', facilityId: '', ttksId: 'TTKS-GARRYA-UNIQUE', serviceType: 'hotel' } },
    { id: 'KS0301', data: { supplierCode: 'KS0301', name: 'Dup TTKS Hotel A', facilityId: 'fac-dup-a', ttksId: 'TTKS-DUP', serviceType: 'hotel' } },
    { id: 'KS0302', data: { supplierCode: 'KS0302', name: 'Dup TTKS Hotel B', facilityId: 'fac-dup-b', ttksId: 'TTKS-DUP', serviceType: 'hotel' } }
  ];
  const maps = suppliersMod.buildSupplierEmailLookupMaps(supplierDocs, []);

  // Bliss blank Col A -> matches deterministically via Col I facilityId
  const bliss = suppliersMod.resolveSupplierEmailMatch({
    row: { inputCode: '', supplierName: 'Bliss', facilityId: '02522e6df34faa5fbfe2b51382c2f97f', ttksId: 'TTKS-BLISS' },
    ...maps
  });
  assert.equal(bliss.ok, true);
  assert.equal(bliss.supplierCode, 'KS0042');
  assert.equal(bliss.matchedBy, 'facility_id');
  assert.equal(bliss.needsColAWriteback, true);

  // KOI blank Col A -> matches via Col I facilityId
  const koi = suppliersMod.resolveSupplierEmailMatch({
    row: { inputCode: '', supplierName: 'KOI', facilityId: '113413dda2ad84b9ef681311afd9ae3f', ttksId: '' },
    ...maps
  });
  assert.equal(koi.ok, true);
  assert.equal(koi.supplierCode, 'KS0108');
  assert.equal(koi.matchedBy, 'facility_id');

  // Garrya blank Col A & blank Col I -> matches via UNIQUE Col H ttksId
  const garrya = suppliersMod.resolveSupplierEmailMatch({
    row: { inputCode: '', supplierName: 'Garrya Mù Cang Chải', facilityId: '', ttksId: 'TTKS-GARRYA-UNIQUE' },
    ...maps
  });
  assert.equal(garrya.ok, true);
  assert.equal(garrya.supplierCode, 'KS0215');
  assert.equal(garrya.matchedBy, 'unique_ttks_id');
  assert.equal(garrya.needsColAWriteback, true);

  // Conflict: Bliss Col I + KOI Col H -> MUST reject as FACILITY_TTKS_MISMATCH
  const conflict = suppliersMod.resolveSupplierEmailMatch({
    row: { inputCode: '', facilityId: '02522e6df34faa5fbfe2b51382c2f97f', ttksId: 'TTKS-KOI' },
    ...maps
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.reason, 'FACILITY_TTKS_MISMATCH');

  // Duplicate non-unique ttksId -> MUST reject
  const dupTtks = suppliersMod.resolveSupplierEmailMatch({
    row: { inputCode: '', facilityId: '', ttksId: 'TTKS-DUP' },
    ...maps
  });
  assert.equal(dupTtks.ok, false);
  assert.equal(dupTtks.reason, 'AMBIGUOUS_OR_UNKNOWN_TTKS_ID');

  // Fuzzy name/domain ONLY -> MUST NEVER match
  const fuzzy = suppliersMod.resolveSupplierEmailMatch({
    row: { inputCode: '', supplierName: 'Bliss Hội An Beach Resort', rawTo: 'rsvn@blisshoian.com', facilityId: '', ttksId: '' },
    ...maps
  });
  assert.equal(fuzzy.ok, false);
  assert.equal(fuzzy.reason, 'MISSING_SUPPLIER_CODE');
});

test('v6.8.42 [M18B-2]: ops-sheet-bridge supplier_emails & ops-suppliers sync_supplier_emails_from_sheet sync Bliss/KOI/Garrya, drop Col J, return writebackCodes & enforce RBAC', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  const suppliersMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const sheetValuesA4ToI = [
    ['', 'Bliss Hội An Beach Resort', 'Quảng Nam', 'hotel', 'rsvn@blisshoian.com', 'dos@blisshoian.com; sales@blisshoian.com', 'Đã xác minh', 'TTKS-BLISS', '02522e6df34faa5fbfe2b51382c2f97f', 'COL_J_SECRET_MUST_DROP'],
    ['', 'KOI Resort Đà Nẵng', 'Đà Nẵng', 'hotel', 'booking@koiresort.vn', 'cc@koiresort.vn', 'Đã xác minh', 'TTKS-KOI', '113413dda2ad84b9ef681311afd9ae3f', 'COL_J_IGNORED'],
    ['', 'Garrya Mù Cang Chải', 'Yên Bái', 'hotel', 'rsvn@garrya.com', '', 'Chờ xác minh', 'TTKS-GARRYA-UNIQUE', '', 'COL_J_IGNORED'],
    ['', 'Conflict Hotel', 'Đà Nẵng', 'hotel', 'bad@conflict.vn', '', 'Đã xác minh', 'TTKS-KOI', '02522e6df34faa5fbfe2b51382c2f97f', 'COL_J_IGNORED']
  ];

  const db = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    sheetReadValuesByRange: {
      "'EMAIL NHÀ CUNG CẤP'!A4:I2000": sheetValuesA4ToI
    }
  });
  const env = makeBaseEnv({
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ supplier_emails: [LIVE_SUPPLIER_MASTER_SHEET_ID] })
  });

  db.setDoc('ops_system_config/default', { activeDataEnv: 'live', supplierMasterSheetId: LIVE_SUPPLIER_MASTER_SHEET_ID });
  db.setDoc('portal_admins/founder@timestravel.vn', { email: 'founder@timestravel.vn', name: 'Founder', staffRole: 'founder', isSuperAdmin: true, active: true });
  db.setDoc('portal_admins/sales@timestravel.vn', { email: 'sales@timestravel.vn', name: 'Sales', staffRole: 'sales', active: true });
  db.setDoc('portal_admins/ketoan@timestravel.vn', { email: 'ketoan@timestravel.vn', name: 'Kế toán', staffRole: 'accountant', active: true });

  db.setDoc('ops_suppliers/KS0042', { supplierCode: 'KS0042', shortSupplierCode: 'KS042', name: 'Bliss Hội An', facilityId: '02522e6df34faa5fbfe2b51382c2f97f', ttksId: 'TTKS-BLISS', serviceType: 'hotel' });
  db.setDoc('ops_suppliers/KS0108', { supplierCode: 'KS0108', shortSupplierCode: 'KS108', name: 'KOI Resort', facilityId: '113413dda2ad84b9ef681311afd9ae3f', ttksId: 'TTKS-KOI', serviceType: 'hotel' });
  db.setDoc('ops_suppliers/KS0215', { supplierCode: 'KS0215', shortSupplierCode: 'KS215', name: 'Garrya', facilityId: '', ttksId: 'TTKS-GARRYA-UNIQUE', serviceType: 'hotel' });
  db.setDoc('ops_orders/TIMESBK9926', { orderCode: 'TIMESBK9926', supplierEmail: 'old-sent@bliss.com', status: 'confirmed' });

  // 1. ops-sheet-bridge supplier_emails with BLANK Col A
  const bridgeReq = await makeSignedBridgeReq({
    bridgeMod,
    edgeAuth,
    domain: 'supplier_emails',
    workbookId: LIVE_SUPPLIER_MASTER_SHEET_ID,
    payload: {
      rowOffset: 3,
      rows: sheetValuesA4ToI
    }
  });
  const bridgeRes = await bridgeMod.onRequestPost({ request: bridgeReq, env, fetcher: db.fetcher });
  assert.equal(bridgeRes.status, 200);
  const bridgeJson = await bridgeRes.json();
  assert.equal(bridgeJson.ok, true);
  assert.equal(bridgeJson.writtenCount, 3);
  assert.equal(bridgeJson.verifiedCount, 2);
  assert.equal(bridgeJson.ambiguousCount, 1);
  assert.equal(bridgeJson.writebackCodes.length, 3);
  assert.deepEqual(bridgeJson.writebackCodes.map((w) => [w.rowNumber, w.supplierCode, w.shortSupplierCode]), [
    [4, 'KS0042', 'KS042'],
    [5, 'KS0108', 'KS108'],
    [6, 'KS0215', 'KS215']
  ]);

  const savedBliss = db.getDoc('ops_suppliers/KS0042');
  assert.equal(savedBliss.bookingEmail, 'rsvn@blisshoian.com');
  assert.deepEqual(savedBliss.bookingCcEmails, ['dos@blisshoian.com', 'sales@blisshoian.com']);
  assert.equal(savedBliss.emailVerified, true);
  assert.equal(savedBliss.shortSupplierCode, 'KS042');
  assert.equal(JSON.stringify(savedBliss).includes('COL_J_SECRET'), false, 'Col J MUST be hard-dropped');

  // 2. RBAC on sync_supplier_emails_from_sheet: Sales (403), Accountant (403)
  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_s', email: 'sales@timestravel.vn', role: 'sales' });
  const accJwt = await mintJwt(edgeAuth, { uid: 'u_a', email: 'ketoan@timestravel.vn', role: 'accountant' });
  const founderJwt = await mintJwt(edgeAuth, { uid: 'u_f', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true });

  for (const deniedJwt of [salesJwt, accJwt]) {
    const r = await suppliersMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
        method: 'POST',
        headers: { Authorization: `Bearer ${deniedJwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_supplier_emails_from_sheet', dryRun: false })
      }),
      env,
      fetcher: db.fetcher
    });
    assert.equal(r.status, 403);
  }

  // 3. Founder dryRun=true -> reads Sheet A4:I400, 0 writes
  const dryRes = await suppliersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync_supplier_emails_from_sheet', dryRun: true })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(dryRes.status, 200);
  const dryJson = await dryRes.json();
  assert.equal(dryJson.dryRun, true);
  assert.equal(dryJson.matchedCount, 3);
  assert.equal(dryJson.writtenCount, 0);
  assert.equal(dryJson.verifiedCount, 2);

  // 4. Founder dryRun=false + writebackColA=true -> syncs Firestore, writes ONLY Col A (never Col J), never touches orders
  const syncRes = await suppliersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync_supplier_emails_from_sheet', dryRun: false, writebackColA: true })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(syncRes.status, 200);
  const syncJson = await syncRes.json();
  assert.equal(syncJson.ok, true);
  assert.equal(syncJson.writtenCount, 3);
  assert.equal(syncJson.verifiedCount, 2);
  assert.equal(syncJson.ambiguousCount, 1);
  assert.equal(syncJson.writebackAppliedCount, 3);
  assert.equal(syncJson.writebackSkippedReason, '');
  assert.equal(db.getDoc('ops_orders/TIMESBK9926').supplierEmail, 'old-sent@bliss.com', 'Already-sent order email MUST NEVER be overwritten');
  const wbPayload = db.sheetsBatchUpdates[0].payload.data;
  assert.deepEqual(wbPayload.map((d) => d.range), [
    "'EMAIL NHÀ CUNG CẤP'!A4",
    "'EMAIL NHÀ CUNG CẤP'!A5",
    "'EMAIL NHÀ CUNG CẤP'!A6"
  ]);

  // 5. Graceful writeback fallback when SA lacks Sheets write permission (403) -> Firestore sync STILL succeeds!
  const dbReadOnlySheet = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    sheetReadValuesByRange: { "'EMAIL NHÀ CUNG CẤP'!A4:I2000": sheetValuesA4ToI },
    failSheetsWriteStatus: 403
  });
  dbReadOnlySheet.setDoc('ops_system_config/default', { activeDataEnv: 'live', supplierMasterSheetId: LIVE_SUPPLIER_MASTER_SHEET_ID });
  dbReadOnlySheet.setDoc('portal_admins/founder@timestravel.vn', { email: 'founder@timestravel.vn', name: 'Founder', staffRole: 'founder', isSuperAdmin: true, active: true });
  dbReadOnlySheet.setDoc('ops_suppliers/KS0042', { supplierCode: 'KS0042', shortSupplierCode: 'KS042', name: 'Bliss', facilityId: '02522e6df34faa5fbfe2b51382c2f97f', serviceType: 'hotel' });
  const roSyncRes = await suppliersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync_supplier_emails_from_sheet', dryRun: false, writebackColA: true })
    }),
    env,
    fetcher: dbReadOnlySheet.fetcher
  });
  assert.equal(roSyncRes.status, 200);
  const roSyncJson = await roSyncRes.json();
  assert.equal(roSyncJson.ok, true);
  assert.equal(roSyncJson.writtenCount, 1);
  assert.equal(roSyncJson.writebackAppliedCount, 0);
  assert.equal(roSyncJson.writebackSkippedReason, 'SHEETS_WRITEBACK_HTTP_403');
});

/* ==================== 3. T21-M16G: CLEAR_ALL_NOTIFICATIONS ==================== */

test('v6.8.42 [M16G]: clear_all_notifications hides only actor scope, preserves orders/other users, blocks read-only persona & shows new notifications afterwards', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commentsMod = await importEsm('functions', 'api', 'ops-comments.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeBaseEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/salesa@timestravel.vn', { email: 'salesa@timestravel.vn', name: 'Sales A', staffRole: 'sales', active: true });
  db.setDoc('portal_admins/acc1@timestravel.vn', { email: 'acc1@timestravel.vn', name: 'KT 1', staffRole: 'accountant', active: true });
  db.setDoc('portal_admins/acc2@timestravel.vn', { email: 'acc2@timestravel.vn', name: 'KT 2', staffRole: 'accountant', active: true });

  // Important records that MUST NEVER be deleted
  db.setDoc('ops_orders/TIMESBK5526', { orderCode: 'TIMESBK5526', dataEnv: 'pilot', salesEmail: 'salesa@timestravel.vn', status: 'confirmed' });
  db.setDoc('ops_order_comments/CMT-TIMESBK5526-001', { commentId: 'CMT-TIMESBK5526-001', orderCode: 'TIMESBK5526', body: 'Keep forever' });

  // Seed notifications: 1 personal for salesA, 1 shared role_accountant, 1 personal for CTV
  db.setDoc('ops_notifications/n_sales_old', {
    notificationId: 'n_sales_old',
    dataEnv: 'pilot',
    audience: 'internal',
    internalOnly: true,
    type: 'order_comment',
    targetEmail: 'salesa@timestravel.vn',
    targetRole: 'sales',
    orderCode: 'TIMESBK5526',
    title: 'Old Sales Notif',
    createdAt: '2026-12-25T01:00:00.000Z'
  });
  db.setDoc('ops_notifications/n_acc_shared', {
    notificationId: 'n_acc_shared',
    dataEnv: 'pilot',
    audience: 'internal',
    internalOnly: true,
    type: 'order_comment',
    targetRole: 'accountant',
    orderCode: 'TIMESBK5526',
    title: 'Shared Accountant Queue Notif',
    createdAt: '2026-12-25T01:05:00.000Z'
  });
  db.setDoc('ops_notifications/n_ctv_old', {
    notificationId: 'n_ctv_old',
    dataEnv: 'pilot',
    audience: 'ctv',
    internalOnly: false,
    type: 'code_returned',
    targetEmail: 'ctv.user@gmail.com',
    targetRole: 'ctv',
    orderCode: 'TIMESBK5526',
    title: 'Old CTV Code Returned',
    createdAt: '2026-12-25T01:10:00.000Z'
  });

  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_sa', email: 'salesa@timestravel.vn', role: 'sales' });
  const acc1Jwt = await mintJwt(edgeAuth, { uid: 'u_a1', email: 'acc1@timestravel.vn', role: 'accountant' });
  const acc2Jwt = await mintJwt(edgeAuth, { uid: 'u_a2', email: 'acc2@timestravel.vn', role: 'accountant' });
  const ctvJwt = await mintJwt(edgeAuth, { uid: 'u_ctv', email: 'ctv.user@gmail.com', role: 'ctv', isStaff: false });

  const callComments = (jwt, body, extraHeaders = {}, nowMs = Date.parse('2026-12-25T02:00:00.000Z')) => commentsMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-comments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json', ...extraHeaders },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: db.fetcher,
    nowMs
  });

  // 1. Read-only Pilot Persona -> safely blocked 403
  const roRes = await callComments(salesJwt, { action: 'clear_all_notifications' }, { 'X-TT-Pilot-Persona': 'sales' });
  assert.equal(roRes.status, 403);

  // 2. Accountant 1 clears all -> hides shared notif ONLY for acc1, while acc2 STILL sees it!
  const clearAcc1 = await (await callComments(acc1Jwt, { action: 'clear_all_notifications', dataEnv: 'pilot' })).json();
  assert.equal(clearAcc1.ok, true);
  assert.equal(clearAcc1.clearedCount, 1);
  assert.equal(clearAcc1.unreadCount, 0);

  const listAcc1After = await (await callComments(acc1Jwt, { action: 'list_notifications', dataEnv: 'pilot' })).json();
  assert.equal(listAcc1After.notifications.length, 0);
  assert.equal(listAcc1After.unreadCount, 0);

  const listAcc2After = await (await callComments(acc2Jwt, { action: 'list_notifications', dataEnv: 'pilot' })).json();
  assert.equal(listAcc2After.notifications.length, 1);
  assert.equal(listAcc2After.notifications[0].notificationId, 'n_acc_shared');

  // 3. CTV clears all CTV notifications -> hides n_ctv_old, leaves salesA untouched
  const clearCtv = await (await callComments(ctvJwt, { action: 'clear_all_notifications', dataEnv: 'pilot', audience: 'ctv' })).json();
  assert.equal(clearCtv.ok, true);
  assert.equal(clearCtv.clearedCount, 1);
  const listCtvAfter = await (await callComments(ctvJwt, { action: 'list_ctv_notifications', dataEnv: 'pilot' })).json();
  assert.equal(listCtvAfter.notifications.length, 0);
  assert.equal(listCtvAfter.unreadCount, 0);

  // Sales A still has their notification untouched
  const listSalesBefore = await (await callComments(salesJwt, { action: 'list_notifications', dataEnv: 'pilot' })).json();
  assert.equal(listSalesBefore.notifications.length, 1);

  // 4. New notification created AFTER clearedAt appears IMMEDIATELY for CTV & Acc1
  db.setDoc('ops_notifications/n_ctv_new', {
    notificationId: 'n_ctv_new',
    dataEnv: 'pilot',
    audience: 'ctv',
    internalOnly: false,
    type: 'code_returned',
    targetEmail: 'ctv.user@gmail.com',
    targetRole: 'ctv',
    title: 'Brand New CTV Notif',
    createdAt: '2026-12-25T02:05:00.000Z'
  });
  const listCtvNew = await (await callComments(ctvJwt, { action: 'list_ctv_notifications', dataEnv: 'pilot' })).json();
  assert.equal(listCtvNew.notifications.length, 1);
  assert.equal(listCtvNew.notifications[0].notificationId, 'n_ctv_new');
  assert.equal(listCtvNew.unreadCount, 1);

  // 5. Orders & comments are 100% preserved (NEVER deleted!)
  assert.ok(db.getDoc('ops_orders/TIMESBK5526'));
  assert.ok(db.getDoc('ops_order_comments/CMT-TIMESBK5526-001'));
});

/* ==================== 4. UI WIRING + ZERO EMOJI / ZERO CDN HYGIENE ==================== */

test('v6.8.42 [Hygiene]: OpsSuppliersView button wiring + Zero Unicode Emoji & Zero External CDN across all owned files', () => {
  const ownedFiles = [
    'functions/api/ops-reports.js',
    'functions/api/ops-sheet-bridge.js',
    'functions/api/ops-suppliers.js',
    'functions/api/ops-comments.js',
    'src/views/ops/OpsSuppliersView.js'
  ];

  const supViewSrc = readText('src/views/ops/OpsSuppliersView.js');
  assert.ok(supViewSrc.includes('data-action\', \'sync-supplier-emails-sheet\''), 'OpsSuppliersView must include data-action="sync-supplier-emails-sheet"');
  assert.ok(supViewSrc.includes('Đồng bộ Email NCC từ Sheet'), 'OpsSuppliersView must render button label "Đồng bộ Email NCC từ Sheet"');
  assert.ok(supViewSrc.includes('syncSupplierEmailsFromSheet'), 'OpsSuppliersView must invoke ctx.client.syncSupplierEmailsFromSheet');
  assert.ok(supViewSrc.includes('Đã đồng bộ ${syncedCount} NCC, ${verifiedCount} email đã xác minh, ${ambiguousCount} dòng chờ kiểm'), 'OpsSuppliersView must display clear sync summary toast/banner');

  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of ownedFiles) {
    const src = readText(rel);
    assert.equal(strictEmojiRe.test(src), false, `${rel} must contain ZERO Unicode Emoji`);
    assert.equal(cdnRe.test(src), false, `${rel} must contain ZERO external CDN references`);
  }
});
