'use strict';

/**
 * Times Travel CTV v6.11.99 — P0 Item #9 (Sản lượng NCC Web=0: Secret 0327, Hoiana 0627, KOI 0527)
 * & P0 Item #14 (Auto-init Số dư 2026 từ `_WEB_OPENING_2027` A1:AB250 + Fallback + UI Hint)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const RSA_KEYS = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const RSA_KID = 'kid-v61199-ncc-opening-test';
const RSA_PEM = RSA_KEYS.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const RSA_PUB_JWK = {
  ...RSA_KEYS.publicKey.export({ format: 'jwk' }),
  kid: RSA_KID,
  alg: 'RS256',
  use: 'sig'
};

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

function makeOpeningRow28({
  snapshotId = 'OPENING-2027-ICT',
  cutoffIct = '2027-01-01T00:00:00+07:00',
  capturedAtIct = '2027-01-01T00:05:00+07:00',
  sourceModifiedAt = '2026-12-31T23:55:00+07:00',
  sourceProductCode = '',
  supplierName = '',
  legacySupplierCode = '',
  verifiedWebSupplierCode = '',
  contractFundId = '',
  unit = 'Đêm',
  commitAtSource = '',
  openingYear = '',
  months = {},
  sourceSummaryRow = '',
  checkStatus = 'CHỜ XÁC MINH',
  sourceUpdatedAt = '2026-12-31',
  note = ''
} = {}) {
  const row = new Array(28).fill('');
  row[0] = snapshotId;
  row[1] = cutoffIct;
  row[2] = capturedAtIct;
  row[3] = sourceModifiedAt;
  row[4] = sourceProductCode;
  row[5] = supplierName;
  row[6] = legacySupplierCode;
  row[7] = verifiedWebSupplierCode;
  row[8] = contractFundId;
  row[9] = unit;
  row[10] = commitAtSource;
  row[11] = openingYear;
  for (let m = 1; m <= 12; m += 1) {
    const mk = `T${m}`;
    row[11 + m] = months[mk] !== undefined ? months[mk] : '';
  }
  row[24] = sourceSummaryRow;
  row[25] = checkStatus;
  row[26] = sourceUpdatedAt;
  row[27] = note;
  return row;
}

function makeLiveOpeningSheetValues(dataRows = [], b2Status = 'CHỜ XÁC MINH – ĐÃ CHỤP RAW, CHƯA IMPORT WEB') {
  const headerRow5 = [
    'SNAPSHOT_ID', 'CUTOFF_ICT', 'CAPTURED_AT_ICT', 'SOURCE_MODIFIED_AT',
    'MÃ SP NGUỒN', 'TÊN NCC', 'MÃ NCC CŨ', 'MÃ NCC WEB XÁC MINH',
    'ID HĐ/QUỸ WEB', 'ĐƠN VỊ', 'COMMIT/MUA TẠI NGUỒN', 'ĐẦU KỲ NĂM',
    'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12',
    'DÒNG NGUỒN TỔNG HỢP', 'TRẠNG THÁI KIỂM', 'MỐC CẬP NHẬT NGUỒN', 'GHI CHÚ'
  ];
  return [
    ['SNAPSHOT ĐẦU KỲ 2027 (_WEB_OPENING_2027)'],
    ['TRẠNG THÁI', b2Status],
    ['CUTOFF', '2027-01-01T00:00:00+07:00'],
    [],
    headerRow5,
    ...dataRows
  ];
}

function createMockPlatform(edgeAuth, initialDocs = {}, { onSheetsFetch = null } = {}) {
  const projectId = 'timestravelctv';
  const basePath = `projects/${projectId}/databases/(default)/documents`;
  const store = new Map();
  const commitWriteLog = [];
  const sheetsRequests = [];

  for (const [k, v] of Object.entries(initialDocs)) {
    store.set(k, JSON.parse(JSON.stringify(v)));
  }

  const kvStore = new Map();
  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FB_PROJECT_ID: projectId,
    FB_SA_CLIENT_EMAIL: 'mock-sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: RSA_PEM,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    TT_SEC_KV: {
      async get(key) { return kvStore.has(key) ? kvStore.get(key) : null; },
      async put(key, value) { kvStore.set(key, String(value)); }
    }
  };

  function makeFsDocPayload(relKey, obj) {
    return {
      name: `${basePath}/${relKey}`,
      fields: encodeFsValue(obj).mapValue.fields,
      createTime: '2027-01-02T08:00:00Z',
      updateTime: '2027-01-02T09:00:00Z'
    };
  }

  async function mintJwt({ email, role = 'ops', isSuperAdmin = false }) {
    const iat = Math.floor(Date.now() / 1000) - 5;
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
    if (u.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      sheetsRequests.push(u);
      if (typeof onSheetsFetch === 'function') {
        const custom = await onSheetsFetch(u, init);
        if (custom) return custom;
      }
      return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
    }
    if (u.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'mock-tx-v61199' }), { status: 200 });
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
    if (u.includes(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of body.writes || []) {
        if (w.update?.name) {
          const rel = w.update.name.replace(`${basePath}/`, '');
          const decoded = decodeFsDoc(w.update);
          store.set(rel, decoded);
          commitWriteLog.push({ op: 'set', path: rel, collection: rel.split('/')[0], doc: decoded });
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
    return new Response(JSON.stringify({}), { status: 200 });
  }

  return { env, store, commitWriteLog, sheetsRequests, fetcher, mintJwt };
}

async function callSuppliersApi(opsSuppliers, mock, jwt, body) {
  const req = new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify(body)
  });
  const res = await opsSuppliers.onRequestPost({
    request: req,
    env: mock.env,
    fetcher: mock.fetcher,
    nowMs: Date.parse('2027-01-15T08:00:00Z')
  });
  return { status: res.status, data: await res.json() };
}

function withDom(width, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 844 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

/* ============================================================================
 * TC01 (RC9.1): draft_unsent ("Chưa gửi email") & send_error real saved orders count immediately;
 *               true drafts (isDraft/status:'draft'), room_inquiry & cancelled excluded; cancelPending kept!
 * ============================================================================ */
test('v6.11.99 [TC01] RC9.1: saved draft_unsent & send_error orders count immediately; isDraft/draft/room_inquiry/cancelled excluded; cancelPending kept', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');

  const mock = createMockPlatform(edgeAuth, {
    'ops_order_index/live_manifest': {
      dataEnv: 'live',
      monthParts: { '2027-01': { activePart: 1, totalParts: 1 } }
    },
    'ops_order_index/live_m_2027-01_p1': {
      entries: {
        // Real saved order ("Chưa gửi email") -> MUST COUNT (3 nights)
        TIMESBK0327: opsSchema.encodeOrderIndexEntry({
          orderCode: 'TIMESBK0327',
          status: 'draft_unsent',
          bookedDate: '2027-01-03',
          checkIn: '2027-02-01',
          checkOut: '2027-02-04',
          itemCount: 1,
          totalRooms: 1,
          primarySupplierCode: 'NCC-000326',
          primarySupplierCodeRef: ''
        }),
        // Real saved order with email send_error -> MUST COUNT (2 nights)
        TIMESBK0328: opsSchema.encodeOrderIndexEntry({
          orderCode: 'TIMESBK0328',
          status: 'send_error',
          bookedDate: '2027-01-03',
          checkIn: '2027-02-05',
          checkOut: '2027-02-07',
          itemCount: 1,
          totalRooms: 1,
          primarySupplierCode: 'NCC-000326',
          primarySupplierCodeRef: ''
        }),
        // Real draft (isDraft: true on ops_orders) -> MUST EXCLUDE
        TIMESBK0329: opsSchema.encodeOrderIndexEntry({
          orderCode: 'TIMESBK0329',
          status: 'draft_unsent',
          bookedDate: '2027-01-03',
          checkIn: '2027-02-10',
          checkOut: '2027-02-15',
          itemCount: 1,
          totalRooms: 2,
          primarySupplierCode: 'NCC-000326'
        }),
        // Room inquiry (bookingIntent: 'room_inquiry') -> MUST EXCLUDE
        TIMESBK0330: opsSchema.encodeOrderIndexEntry({
          orderCode: 'TIMESBK0330',
          status: 'draft_unsent',
          bookedDate: '2027-01-03',
          checkIn: '2027-02-10',
          checkOut: '2027-02-14',
          itemCount: 1,
          totalRooms: 1,
          primarySupplierCode: 'NCC-000326'
        }),
        // Cancelled -> MUST EXCLUDE
        TIMESBK0331: opsSchema.encodeOrderIndexEntry({
          orderCode: 'TIMESBK0331',
          status: 'cancelled',
          bookedDate: '2027-01-03',
          checkIn: '2027-02-10',
          checkOut: '2027-02-13',
          itemCount: 1,
          totalRooms: 2,
          primarySupplierCode: 'NCC-000326'
        }),
        // Cancel pending (pending_approval) -> MUST STILL COUNT (2 nights)
        TIMESBK0332: opsSchema.encodeOrderIndexEntry({
          orderCode: 'TIMESBK0332',
          status: 'draft_unsent',
          deleteRequested: true,
          bookedDate: '2027-01-04',
          checkIn: '2027-02-20',
          checkOut: '2027-02-22',
          itemCount: 1,
          totalRooms: 1,
          primarySupplierCode: 'NCC-000326'
        })
      }
    },
    'ops_orders/TIMESBK0327': {
      orderCode: 'TIMESBK0327',
      status: 'draft_unsent',
      isDraft: false,
      bookingIntent: 'booking',
      bookedDate: '2027-01-03',
      itemCount: 1,
      itemIds: ['TIMESBK0327_i1']
    },
    'ops_order_items/TIMESBK0327_i1': {
      itemId: 'TIMESBK0327_i1',
      orderCode: 'TIMESBK0327',
      itemStatus: 'draft_unsent',
      supplierCode: 'NCC-000326',
      checkIn: '2027-02-01',
      checkOut: '2027-02-04',
      totalRooms: 1
    },
    'ops_orders/TIMESBK0328': {
      orderCode: 'TIMESBK0328',
      status: 'send_error',
      bookedDate: '2027-01-03',
      itemCount: 1,
      itemIds: ['TIMESBK0328_i1']
    },
    'ops_order_items/TIMESBK0328_i1': {
      itemId: 'TIMESBK0328_i1',
      orderCode: 'TIMESBK0328',
      itemStatus: 'send_error',
      supplierCode: 'NCC-000326',
      checkIn: '2027-02-05',
      checkOut: '2027-02-07',
      totalRooms: 1
    },
    'ops_orders/TIMESBK0329': {
      orderCode: 'TIMESBK0329',
      status: 'draft_unsent',
      isDraft: true,
      bookedDate: '2027-01-03',
      itemCount: 1
    },
    'ops_orders/TIMESBK0330': {
      orderCode: 'TIMESBK0330',
      status: 'draft_unsent',
      bookingIntent: 'room_inquiry',
      bookedDate: '2027-01-03',
      itemCount: 1
    },
    'ops_orders/TIMESBK0332': {
      orderCode: 'TIMESBK0332',
      status: 'draft_unsent',
      cancelRequestStatus: 'pending_approval',
      bookedDate: '2027-01-04',
      itemCount: 1,
      itemIds: ['TIMESBK0332_i1']
    },
    'ops_order_items/TIMESBK0332_i1': {
      itemId: 'TIMESBK0332_i1',
      orderCode: 'TIMESBK0332',
      itemStatus: 'draft_unsent',
      supplierCode: 'NCC-000326',
      checkIn: '2027-02-20',
      checkOut: '2027-02-22',
      totalRooms: 1
    }
  });

  const agg = await engine.loadCommit2027OrdersFromIndex({
    env: mock.env,
    saToken: 'mock-tok',
    dataEnv: 'live',
    targetYear: 2027,
    includePendingCodeOrders: true,
    fetcher: mock.fetcher
  });

  const bucket = agg.bySupplierCode.get('NCC-000326');
  assert.ok(bucket, 'Secret NCC-000326 must have Web orders');
  // 3 (TIMESBK0327 draft_unsent) + 2 (TIMESBK0328 send_error) + 2 (TIMESBK0332 cancelPending) = 7 nights!
  assert.equal(bucket.nights2027, 7, 'Must count real draft_unsent + send_error + cancelPending, excluding isDraft/room_inquiry/cancelled');
  assert.equal(bucket.cancelPendingNights2027, 2);
  assert.deepEqual(bucket.orders.map((o) => o.orderCode).sort(), ['TIMESBK0327', 'TIMESBK0328', 'TIMESBK0332']);
});

/* ============================================================================
 * TC02 (RC9.2 + RC9.3 + RC9.4): KOI 0527 (sellingAmount fallback when itemNetTotal=0, zero night->revenue),
 *   Hoiana 0627 (facilityId -> KS0008 fallback + roomLines dates), Secret 0327 (inactive redirect + missing bd)
 * ============================================================================ */
test('v6.11.99 [TC02] RC9.2/9.3/9.4: KOI 0527 sellingAmount (0 ?? fix), Hoiana 0627 facilityId->KS0008 + roomLines dates, Secret 0327 inactive mergedInto redirect + missing bd hydration', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');

  const founderEmail = 'founder@timestravel.vn';
  const mock = createMockPlatform(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'live' },
    [`portal_admins/${founderEmail}`]: {
      email: founderEmail,
      staffId: 'NV001',
      name: 'Mai Khánh Linh',
      staffRole: 'founder',
      isSuperAdmin: true,
      active: true
    },
    'ops_suppliers/NCC-000021': {
      supplierCode: 'NCC-000021',
      shortSupplierCode: 'KS021',
      name: 'KOI Resort & Spa Hội An',
      active: true
    },
    'ops_suppliers/KS0008': {
      supplierCode: 'KS0008',
      shortSupplierCode: 'KS0008',
      name: 'Hoiana Residences',
      facilityId: 'fac_hoiana_0008',
      active: true
    },
    'ops_suppliers/NCC-000326': {
      supplierCode: 'NCC-000326',
      shortSupplierCode: 'KS403',
      name: 'The Secret Côn Đảo',
      active: true
    },
    // Inactive redirect doc using `mergedInto` + `tourkitCode` (RC9.3!)
    'ops_suppliers/OLD-SECRET-ALIAS': {
      supplierCode: 'OLD-SECRET-ALIAS',
      tourkitCode: 'TTKS403',
      mergedInto: 'NCC-000326',
      active: false
    },
    'ops_system_config/commit_2027_snapshot': {
      syncedAt: '2027-01-15T07:50:00Z',
      sourceSheetId: 'sheet_commit_2027',
      summaryRows: [
        {
          productCode: 'KOI',
          hotelName: 'KOI Resort & Spa Hội An',
          webSupplierCode: 'NCC-000021',
          category: 'commit',
          unit: 'VND',
          commitAmount: 1000000000,
          soldAmount: 0
        },
        {
          productCode: 'KS374',
          hotelName: 'Hoiana Residences',
          webSupplierCode: 'KS0008',
          category: 'commit',
          unit: 'Đêm',
          commitAmount: 400,
          soldAmount: 0
        },
        {
          productCode: 'KS403',
          hotelName: 'The Secret Côn Đảo',
          webSupplierCode: 'NCC-000326',
          category: 'commit',
          unit: 'Đêm',
          commitAmount: 300,
          soldAmount: 0
        }
      ],
      monthlyRows: [],
      milestones: []
    },
    'ops_order_index/live_manifest': {
      dataEnv: 'live',
      monthParts: { '2027-01': { activePart: 1, totalParts: 1 } }
    },
    'ops_order_index/live_m_2027-01_p1': {
      entries: {
        // KOI 0527: draft_unsent, tp=0 in index, itemNetTotal=0 on item, sellingAmount=18_500_000 on item!
        TIMESBK0527: opsSchema.encodeOrderIndexEntry({
          orderCode: 'TIMESBK0527',
          status: 'draft_unsent',
          bookedDate: '2027-01-05',
          checkIn: '2027-02-10',
          checkOut: '2027-02-12',
          itemCount: 1,
          totalRooms: 2,
          totalPayable: 0,
          totalReceivable: 18500000,
          primarySupplierCode: 'NCC-000021'
        }),
        // Hoiana 0627: missing sc, missing ci/co in index (dates in roomLines!), item only has facilityId!
        TIMESBK0627: JSON.stringify({
          c: 'TIMESBK0627',
          t: 'B',
          st: 'draft_unsent',
          ic: 1,
          bd: '20270106',
          u: 1799220000
        }),
        // Secret 0327: missing bd in index, uses tourkitCode TTKS403 from inactive mergedInto redirect!
        TIMESBK0327: JSON.stringify({
          c: 'TIMESBK0327',
          t: 'B',
          st: 'draft_unsent',
          sc: 'TTKS403',
          ci: '20270301',
          co: '20270304',
          rm: 1,
          ic: 1,
          u: 1799000000
        })
      }
    },
    'ops_orders/TIMESBK0527': {
      orderCode: 'TIMESBK0527',
      status: 'draft_unsent',
      bookedDate: '2027-01-05',
      createdAt: '2027-01-05T10:00:00+07:00',
      itemCount: 1,
      itemIds: ['TIMESBK0527_i1']
    },
    'ops_order_items/TIMESBK0527_i1': {
      itemId: 'TIMESBK0527_i1',
      orderCode: 'TIMESBK0527',
      itemStatus: 'draft_unsent',
      supplierCode: 'NCC-000021',
      checkIn: '2027-02-10',
      checkOut: '2027-02-12',
      totalRooms: 2,
      itemNetTotal: 0,
      sellingAmount: 18500000
    },
    'ops_orders/TIMESBK0627': {
      orderCode: 'TIMESBK0627',
      status: 'draft_unsent',
      bookedDate: '2027-01-06',
      createdAt: '2027-01-06T11:00:00+07:00',
      itemCount: 1,
      itemIds: ['TIMESBK0627_i1']
    },
    'ops_order_items/TIMESBK0627_i1': {
      itemId: 'TIMESBK0627_i1',
      orderCode: 'TIMESBK0627',
      itemStatus: 'draft_unsent',
      supplierCode: '',
      facilityId: 'fac_hoiana_0008',
      roomLines: [
        { roomType: '1BR Suite', checkIn: '2027-04-10', checkOut: '2027-04-12', roomsCount: 1 }
      ]
    },
    'ops_orders/TIMESBK0327': {
      orderCode: 'TIMESBK0327',
      status: 'draft_unsent',
      createdAt: '2027-01-03T08:30:00+07:00',
      itemCount: 1,
      itemIds: ['TIMESBK0327_i1']
    },
    'ops_order_items/TIMESBK0327_i1': {
      itemId: 'TIMESBK0327_i1',
      orderCode: 'TIMESBK0327',
      itemStatus: 'draft_unsent',
      supplierCode: 'TTKS403',
      checkIn: '2027-03-01',
      checkOut: '2027-03-04',
      totalRooms: 1
    }
  });

  const founderJwt = await mock.mintJwt({ email: founderEmail, isSuperAdmin: true });
  const res = await callSuppliersApi(opsSuppliers, mock, founderJwt, {
    action: 'get_commit_2027_board',
    dataEnv: 'live',
    skipReadThrough: true
  });

  assert.equal(res.status, 200);
  const rows = res.data.rows;

  const koi = rows.find((r) => r.productCode === 'KOI');
  assert.equal(koi.webSold, 18.5, 'KOI 0527 MUST compute 18.5 trđ from sellingAmount (not 0 from itemNetTotal=0 ?? ...)');
  assert.equal(koi.monthlyWeb.T2, 18.5);
  assert.equal(koi.webOrdersCount, 1);

  const hoiana = rows.find((r) => r.productCode === 'KS374');
  assert.equal(hoiana.canonicalSupplierCode, 'KS0008');
  assert.equal(hoiana.webSold, 2, 'Hoiana 0627 MUST resolve via facilityId->KS0008 & roomLines dates (2 nights)');
  assert.equal(hoiana.monthlyWeb.T4, 2);

  const secret = rows.find((r) => r.productCode === 'KS403');
  assert.equal(secret.webSold, 3, 'Secret 0327 MUST resolve via inactive mergedInto/tourkitCode & hydrate createdAt (3 nights)');
  assert.equal(secret.monthlyWeb.T3, 3);
  assert.equal(secret.webOrders[0].cutoffClass, 'POST_CUTOFF_NEW_WEB');
});

/* ============================================================================
 * TC03 (RC9.5): 3 core tabs values:batchGet separated from _WEB_OPENING_2027 (fail-soft)
 * ============================================================================ */
test('v6.11.99 [TC03] RC9.5: refreshCommit2027SnapshotFromSheets separates 3 core tabs from _WEB_OPENING_2027; missing/400 secondary tab does NOT freeze snapshot', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  const founderEmail = 'founder@timestravel.vn';
  const mock = createMockPlatform(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'live' },
    [`portal_admins/${founderEmail}`]: {
      email: founderEmail,
      staffId: 'NV001',
      name: 'Mai Khánh Linh',
      staffRole: 'founder',
      isSuperAdmin: true,
      active: true
    },
    'ops_suppliers/NCC-000195': {
      supplierCode: 'NCC-000195',
      shortSupplierCode: 'KS195',
      name: 'Prince Đà Nẵng',
      active: true
    },
    'ops_order_index/live_manifest': { dataEnv: 'live', monthParts: {} }
  }, {
    onSheetsFetch: async (url) => {
      if (url.includes('/values:batchGet')) {
        // Assert _WEB_OPENING_2027 is NOT bundled in core batchGet!
        assert.equal(decodeURIComponent(url).includes('_WEB_OPENING_2027'), false, 'Core batchGet must read ONLY the 3 core tabs');
        return new Response(JSON.stringify({
          valueRanges: [
            {
              range: "'Tổng hợp'!A1:P250",
              values: [
                ['THEO DÕI COMMIT 2027'],
                [],
                [],
                ['MÃ SP', 'Khách sạn', 'MÃ NCC WEB', 'Commit', 'Đã bán', 'Còn lại', '%', 'Tình trạng', 'Nguồn', 'Ghi chú', 'Đơn vị'],
                ['PRC', 'Prince Đà Nẵng', 'NCC-000195', '1.000', '47', '953', '4,7%', 'Đã chốt', 'Commit', '', 'Đêm']
              ]
            },
            { range: "'Theo tháng'!A1:P250", values: [] },
            { range: "'Mốc HĐ'!A1:P250", values: [] }
          ]
        }), { status: 200 });
      }
      if (url.includes('_WEB_OPENING_2027')) {
        // Simulate renamed/missing secondary tab -> HTTP 400!
        return new Response(JSON.stringify({ error: { code: 400, message: 'Unable to parse range: _WEB_OPENING_2027' } }), { status: 400 });
      }
      return null;
    }
  });

  const founderJwt = await mock.mintJwt({ email: founderEmail, isSuperAdmin: true });
  const res = await callSuppliersApi(opsSuppliers, mock, founderJwt, {
    action: 'get_commit_2027_board',
    dataEnv: 'live',
    forceRefresh: true
  });

  assert.equal(res.status, 200);
  assert.equal(res.data.sheetDegraded, false, 'Missing _WEB_OPENING_2027 MUST NOT freeze/degrade commit_2027_snapshot');
  assert.equal(res.data.readThroughStatus, 'refreshed');
  assert.equal(res.data.rows.length, 1);
  assert.equal(res.data.rows[0].productCode, 'PRC');
  assert.equal(mock.store.get('ops_system_config/commit_2027_snapshot').summaryRows.length, 1);
});

/* ============================================================================
 * TC04 (Item #14): Auto-init all live `_WEB_OPENING_2027` 2026 balances (B2 = "CHỜ XÁC MINH – ĐÃ CHỤP RAW",
 *   empty col I, KS0008 + NCC-xxxxxx), fallback max(0, sheetSold - newWebSold), manualOverride protection,
 *   pre-cutoff anti-double-count, 0 side-effect writes, and loadCommit2027OpeningSourceRows A1:AB250
 * ============================================================================ */
test('v6.11.99 [TC04] Item #14: Auto-init from live _WEB_OPENING_2027 (Prince 47, Empyrean 98+4=102, KOI 49.84M, Secret 16, Hoiana 28, Shilla 9->manual 15, Sheraton 32, MNN 368.27M, ANYA 300) + sheetSold fallback + 0 side-effect writes', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');

  const liveOpeningSheet = makeLiveOpeningSheetValues([
    makeOpeningRow28({ sourceProductCode: 'PRC', supplierName: 'Prince Đà Nẵng', verifiedWebSupplierCode: 'NCC-000195', contractFundId: '', unit: 'Đêm', commitAtSource: 1000, openingYear: 47, months: { T1: 42, T2: 5 } }),
    makeOpeningRow28({ sourceProductCode: 'EMP', supplierName: 'THE EMPYREAN NHA TRANG', verifiedWebSupplierCode: 'NCC-000153', contractFundId: '', unit: 'Đêm', commitAtSource: 3000, openingYear: 98, months: { T1: 98 } }),
    makeOpeningRow28({ sourceProductCode: 'KOI', supplierName: 'KOI Resort & Spa Hội An', verifiedWebSupplierCode: 'NCC-000021', contractFundId: '', unit: 'VND', commitAtSource: 1000000000, openingYear: 49840000, months: { T1: 49840000 } }),
    makeOpeningRow28({ sourceProductCode: 'KS403', supplierName: 'The Secret Côn Đảo', verifiedWebSupplierCode: 'NCC-000326', contractFundId: '', unit: 'Đêm', commitAtSource: 300, openingYear: 16, months: { T1: 10, T2: 6 } }),
    makeOpeningRow28({ sourceProductCode: 'KS374', supplierName: 'Hoiana Residences', verifiedWebSupplierCode: 'KS0008', contractFundId: '', unit: 'Đêm', commitAtSource: 400, openingYear: 28, months: { T1: 20, T2: 8 } }),
    makeOpeningRow28({ sourceProductCode: 'KS379', supplierName: 'Shilla Monogram Đà Nẵng', verifiedWebSupplierCode: 'NCC-000070', contractFundId: '', unit: 'Đêm', commitAtSource: 1500, openingYear: 9, months: { T1: 9 } }),
    makeOpeningRow28({ sourceProductCode: 'KS404', supplierName: 'Sheraton Grand Đà Nẵng', verifiedWebSupplierCode: 'NCC-000112', contractFundId: '', unit: 'Đêm', commitAtSource: 500, openingYear: 32, months: { T1: 32 } }),
    makeOpeningRow28({ sourceProductCode: 'MNN', supplierName: 'Marriott Non Nước Beach Villas', verifiedWebSupplierCode: 'NCC-000242', contractFundId: '', unit: 'VND', commitAtSource: 6720000000, openingYear: 368273875, months: { T1: 168273875, T2: 200000000 } }),
    makeOpeningRow28({ sourceProductCode: 'KS373', supplierName: 'ANYA Premier Quy Nhơn', verifiedWebSupplierCode: 'NCC-000168', contractFundId: '', unit: 'VC', commitAtSource: 500, openingYear: 300, months: { T1: 300 } })
  ]);

  const parsedOpening = engine.parseCommit2027OpeningTabValues(liveOpeningSheet);
  assert.equal(parsedOpening.isRawCaptured, true, 'Must recognize "CHỜ XÁC MINH – ĐÃ CHỤP RAW" as raw-captured');

  const founderEmail = 'founder@timestravel.vn';
  const mock = createMockPlatform(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'live' },
    [`portal_admins/${founderEmail}`]: {
      email: founderEmail,
      staffId: 'NV001',
      name: 'Mai Khánh Linh',
      staffRole: 'founder',
      isSuperAdmin: true,
      active: true
    },
    'ops_suppliers/NCC-000195': { supplierCode: 'NCC-000195', name: 'Prince Đà Nẵng', active: true },
    'ops_suppliers/NCC-000153': { supplierCode: 'NCC-000153', name: 'THE EMPYREAN NHA TRANG', active: true },
    'ops_suppliers/NCC-000021': { supplierCode: 'NCC-000021', name: 'KOI Resort & Spa Hội An', active: true },
    'ops_suppliers/NCC-000326': { supplierCode: 'NCC-000326', name: 'The Secret Côn Đảo', active: true },
    'ops_suppliers/KS0008': { supplierCode: 'KS0008', shortSupplierCode: 'KS0008', name: 'Hoiana Residences', active: true },
    'ops_suppliers/NCC-000070': { supplierCode: 'NCC-000070', name: 'Shilla Monogram Đà Nẵng', active: true },
    'ops_suppliers/NCC-000112': { supplierCode: 'NCC-000112', name: 'Sheraton Grand Đà Nẵng', active: true },
    'ops_suppliers/NCC-000242': { supplierCode: 'NCC-000242', name: 'Marriott Non Nước Beach Villas', active: true },
    'ops_suppliers/NCC-000168': { supplierCode: 'NCC-000168', name: 'ANYA Premier Quy Nhơn', active: true },
    'ops_suppliers/NCC-000500': { supplierCode: 'NCC-000500', name: 'Sel de Mer Hotel & Suites', active: true },
    // Existing manualOverride: true for Shilla (15) MUST NEVER be overwritten by Sheet auto-init (9)!
    'ops_commit_opening_2027/live__NCC-000070': {
      docId: 'live__NCC-000070',
      dataEnv: 'live',
      productCode: 'KS379',
      supplierCode: 'NCC-000070',
      unit: 'Đêm',
      openingValue: 15,
      effectiveOpeningValue: 15,
      monthlyOpening: { T1: 15 },
      manualOverride: true,
      manualUpdatedBy: founderEmail,
      manualUpdatedByName: 'Mai Khánh Linh',
      manualUpdatedAt: '2027-01-10T10:00:00+07:00'
    },
    'ops_system_config/commit_2027_snapshot': {
      syncedAt: '2027-01-15T07:50:00Z',
      sourceSheetId: 'sheet_commit_2027',
      opening2027: parsedOpening,
      summaryRows: [
        { productCode: 'PRC', hotelName: 'Prince Đà Nẵng', webSupplierCode: 'NCC-000195', category: 'commit', unit: 'Đêm', commitAmount: 1000, soldAmount: 47 },
        { productCode: 'EMP', hotelName: 'THE EMPYREAN NHA TRANG', webSupplierCode: 'NCC-000153', category: 'commit', unit: 'Đêm', commitAmount: 3000, soldAmount: 102 },
        { productCode: 'KOI', hotelName: 'KOI Resort & Spa Hội An', webSupplierCode: 'NCC-000021', category: 'commit', unit: 'VND', commitAmount: 1000000000, soldAmount: 49840000 },
        { productCode: 'KS403', hotelName: 'The Secret Côn Đảo', webSupplierCode: 'NCC-000326', category: 'commit', unit: 'Đêm', commitAmount: 300, soldAmount: 16 },
        { productCode: 'KS374', hotelName: 'Hoiana Residences', webSupplierCode: 'KS0008', category: 'commit', unit: 'Đêm', commitAmount: 400, soldAmount: 28 },
        { productCode: 'KS379', hotelName: 'Shilla Monogram Đà Nẵng', webSupplierCode: 'NCC-000070', category: 'commit', unit: 'Đêm', commitAmount: 1500, soldAmount: 9 },
        { productCode: 'KS404', hotelName: 'Sheraton Grand Đà Nẵng', webSupplierCode: 'NCC-000112', category: 'commit', unit: 'Đêm', commitAmount: 500, soldAmount: 32 },
        { productCode: 'MNN', hotelName: 'Marriott Non Nước Beach Villas', webSupplierCode: 'NCC-000242', category: 'commit', unit: 'VND', commitAmount: 6720000000, soldAmount: 368273875 },
        { productCode: 'KS373', hotelName: 'ANYA Premier Quy Nhơn', webSupplierCode: 'NCC-000168', category: 'voucher', unit: 'VC', commitAmount: 500, soldAmount: 300 },
        // Missing from _WEB_OPENING_2027 -> MUST use fallback max(0, sheetSold - newWebSold) = max(0, 25 - 5) = 20!
        { productCode: 'SDM', hotelName: 'Sel de Mer Hotel & Suites', webSupplierCode: 'NCC-000500', category: 'commit', unit: 'Đêm', commitAmount: 200, soldAmount: 25 }
      ],
      monthlyRows: [
        { productCode: 'SDM', hotelName: 'Sel de Mer Hotel & Suites', unit: 'Đêm', monthsByStayDate: { T1: 15, T2: 10 } }
      ],
      milestones: []
    },
    'ops_order_index/live_manifest': {
      dataEnv: 'live',
      monthParts: { '2026-12': { activePart: 1, totalParts: 1 }, '2027-01': { activePart: 1, totalParts: 1 } }
    },
    'ops_order_index/live_m_2026-12_p1': {
      entries: {
        // Pre-cutoff 2026 order for Empyrean -> MUST NOT double-count on top of opening 98!
        TIMESBK9926: opsSchema.encodeOrderIndexEntry({
          orderCode: 'TIMESBK9926',
          status: 'confirmed',
          bookedDate: '2026-12-20',
          checkIn: '2027-01-15',
          checkOut: '2027-01-18',
          itemCount: 1,
          totalRooms: 1,
          primarySupplierCode: 'NCC-000153',
          primarySupplierCodeRef: 'EMP-PRE26'
        })
      }
    },
    'ops_order_index/live_m_2027-01_p1': {
      entries: {
        // Empyrean post-cutoff 4 nights -> 98 + 4 = 102!
        TIMESBK0227: opsSchema.encodeOrderIndexEntry({
          orderCode: 'TIMESBK0227',
          status: 'confirmed',
          bookedDate: '2027-01-02',
          checkIn: '2027-01-10',
          checkOut: '2027-01-12',
          itemCount: 1,
          totalRooms: 2,
          primarySupplierCode: 'NCC-000153',
          primarySupplierCodeRef: 'EMP-0227'
        }),
        // Sel de Mer post-cutoff 5 nights in T1 -> fallback opening = 25 - 5 = 20 (T1: 10, T2: 10) -> total = 25!
        TIMESBK0827: opsSchema.encodeOrderIndexEntry({
          orderCode: 'TIMESBK0827',
          status: 'confirmed',
          bookedDate: '2027-01-08',
          checkIn: '2027-01-20',
          checkOut: '2027-01-25',
          itemCount: 1,
          totalRooms: 1,
          primarySupplierCode: 'NCC-000500',
          primarySupplierCodeRef: 'SDM-0827'
        })
      }
    }
  }, {
    onSheetsFetch: async (url) => {
      if (url.includes('_WEB_OPENING_2027')) {
        assert.ok(decodeURIComponent(url).includes('A1:AB250'), 'loadCommit2027OpeningSourceRows MUST read full A1:AB250 (28 cols)');
        return new Response(JSON.stringify({ values: liveOpeningSheet }), { status: 200 });
      }
      return null;
    }
  });

  const founderJwt = await mock.mintJwt({ email: founderEmail, isSuperAdmin: true });
  const writesBefore = mock.commitWriteLog.length;

  const res = await callSuppliersApi(opsSuppliers, mock, founderJwt, {
    action: 'get_commit_2027_board',
    dataEnv: 'live',
    skipReadThrough: true
  });

  assert.equal(res.status, 200);
  // ZERO writes to Firestore (no orders/cashflow/commission/KPI/opening overwrites)!
  assert.equal(mock.commitWriteLog.length, writesBefore, 'Auto-init board read MUST perform ZERO Firestore writes');

  const byProd = Object.fromEntries(res.data.rows.map((r) => [r.productCode, r]));

  assert.equal(byProd.PRC.opening2026Value, 47);
  assert.equal(byProd.PRC.openingSource, 'sheet_opening_auto');
  assert.equal(byProd.PRC.openingAutoInitialized, true);
  assert.equal(byProd.PRC.openingManualOverride, false);
  assert.equal(byProd.PRC.webSold, 47);
  assert.equal(byProd.PRC.remainingWeb, 953);
  assert.equal(byProd.PRC.monthlyWeb.T1, 42);
  assert.equal(byProd.PRC.monthlyWeb.T2, 5);

  assert.equal(byProd.EMP.opening2026Value, 98);
  assert.equal(byProd.EMP.preCutoffExcludedOrdersCount, 1, 'Pre-cutoff 2026 order MUST NOT double-count');
  assert.equal(byProd.EMP.eligibleNewWebSold, 4);
  assert.equal(byProd.EMP.webSold, 102);
  assert.equal(byProd.EMP.remainingWeb, 2898);

  assert.equal(byProd.KOI.opening2026Value, 49.84);
  assert.equal(byProd.KOI.opening2026RawVnd, 49840000);
  assert.equal(byProd.KOI.webSold, 49.84);

  assert.equal(byProd.KS403.opening2026Value, 16);
  assert.equal(byProd.KS403.webSold, 16);

  assert.equal(byProd.KS374.opening2026Value, 28);
  assert.equal(byProd.KS374.canonicalSupplierCode, 'KS0008');
  assert.equal(byProd.KS374.webSold, 28);

  // Shilla manual override (15) MUST win over Sheet auto-init (9)!
  assert.equal(byProd.KS379.opening2026Value, 15, 'manualOverride:true MUST NOT be overwritten by Sheet auto-init');
  assert.equal(byProd.KS379.openingManualOverride, true);
  assert.equal(byProd.KS379.openingAutoInitialized, false);
  assert.equal(byProd.KS379.openingSource, 'manual_override');
  assert.equal(byProd.KS379.webSold, 15);

  assert.equal(byProd.KS404.opening2026Value, 32);
  assert.equal(byProd.KS404.webSold, 32);

  assert.equal(byProd.MNN.opening2026Value, 368.27);
  assert.equal(byProd.MNN.opening2026RawVnd, 368273875);
  assert.equal(byProd.MNN.webSold, 368.27);

  assert.equal(byProd.KS373.opening2026Value, 300);
  assert.equal(byProd.KS373.webSold, 300);

  // Fallback for SDM not in _WEB_OPENING_2027: max(0, 25 - 5) = 20, monthly T1=10, T2=10 -> webSold=25 (T1=15, T2=10)
  assert.equal(byProd.SDM.opening2026Value, 20);
  assert.equal(byProd.SDM.openingSource, 'sheet_sold_fallback_auto');
  assert.equal(byProd.SDM.openingAutoInitialized, true);
  assert.equal(byProd.SDM.opening2026Monthly.T1, 10);
  assert.equal(byProd.SDM.opening2026Monthly.T2, 10);
  assert.equal(byProd.SDM.webSold, 25);
  assert.equal(byProd.SDM.monthlyWeb.T1, 15);
  assert.equal(byProd.SDM.monthlyWeb.T2, 10);

  // Verify preview_commit_2027_opening_snapshot reads A1:AB250 (28 cols), allows empty contractFundId, supports KS0008!
  const previewRes = await callSuppliersApi(opsSuppliers, mock, founderJwt, {
    action: 'preview_commit_2027_opening_snapshot',
    dataEnv: 'live'
  });
  assert.equal(previewRes.status, 200);
  assert.equal(previewRes.data.summary.confirmedCount, 9);
  const hoianaPrev = previewRes.data.rows.find((r) => r.supplierCode === 'KS0008');
  assert.ok(hoianaPrev, 'Preview must parse KS0008 from 28-col _WEB_OPENING_2027 without contractFundId');
  assert.equal(hoianaPrev.openingValue, 28);
  assert.equal(hoianaPrev.monthlyOpening.T1, 20);
});

test('v6.11.99 [TC04b] Production mirror: empty ops_commit_opening_2027 + raw-captured WAITING_CUTOFF snapshot.opening2027 MUST auto-init (rank 2 > rank 1)', async () => {
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');
  const rawOpening = makeLiveOpeningSheetValues([
    makeOpeningRow28({ sourceProductCode: 'PRC', supplierName: 'Prince Đà Nẵng', verifiedWebSupplierCode: 'NCC-000195', contractFundId: '', unit: 'Đêm', commitAtSource: 1000, openingYear: 47, months: { T1: 42, T2: 5 } }),
    makeOpeningRow28({ sourceProductCode: 'EMP', supplierName: 'THE EMPYREAN NHA TRANG', verifiedWebSupplierCode: 'NCC-000153', contractFundId: '', unit: 'Đêm', commitAtSource: 3000, openingYear: 98, months: { T1: 98 } })
  ]);
  const parsed = engine.parseCommit2027OpeningTabValues(rawOpening, { allowRawCaptured: false, allowMissingContractFundId: false });
  assert.equal(parsed.status, 'WAITING_CUTOFF');
  assert.equal(parsed.isRawCaptured, true);
  const board = engine.buildCommit2027EngineBoard({
    snapshot: {
      summaryRows: [
        { productCode: 'PRC', hotelName: 'Prince Đà Nẵng', webSupplierCode: 'NCC-000195', category: 'commit', unit: 'Đêm', commitAmount: 1000, soldAmount: 47 },
        { productCode: 'EMP', hotelName: 'THE EMPYREAN NHA TRANG', webSupplierCode: 'NCC-000153', category: 'commit', unit: 'Đêm', commitAmount: 3000, soldAmount: 102 }
      ],
      monthlyRows: [],
      milestones: [],
      opening2027: parsed
    },
    openingStore: null,
    autoInitOpening2026: true,
    suppliersByCode: {
      'NCC-000195': { supplierCode: 'NCC-000195', shortSupplierCode: 'KS195', supplierName: 'Prince Đà Nẵng' },
      'NCC-000153': { supplierCode: 'NCC-000153', shortSupplierCode: 'KS153', supplierName: 'The Empyrean Nha Trang' }
    },
    webIndexAggregation: { bySupplierCode: new Map(), confirmedOrders: [] },
    actor: { isSuperAdmin: true },
    targetYear: 2027,
    dataEnv: 'live'
  });
  const byProd = Object.fromEntries(board.rows.map((r) => [r.productCode, r]));
  assert.equal(byProd.PRC.verifiedOpeningValue, 47, 'Prince MUST auto-init 47 even when openingStore is null');
  assert.equal(byProd.PRC.openingAutoInitialized, true);
  assert.equal(byProd.PRC.remainingWeb, 953);
  assert.equal(byProd.EMP.verifiedOpeningValue, 98, 'Empyrean MUST auto-init 98 even when openingStore is null');
  assert.equal(byProd.EMP.openingAutoInitialized, true);
});

/* ============================================================================
 * TC05 (UI OpsCommit2027View.js + Hygiene): 1-line Số dư 2026 shows auto value + exact hint
 * ============================================================================ */
test('v6.11.99 [TC05] OpsCommit2027View: 1-line Số dư 2026 displays auto-initialized Sheet value with exact hint "Tự lấy từ Sheet (sửa tay sẽ khóa ghi đè)"', withDom(1280, async (win, doc) => {
  const commitView = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');

  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const board = {
    syncStatus: 'synced',
    syncedAt: '2027-01-15T08:00:00Z',
    targetYear: 2027,
    canEditOpening2026: true,
    canViewPerformanceAndMilestones: true,
    rows: [
      {
        recordKey: 'PRC',
        productCode: 'PRC',
        canonicalSupplierCode: 'NCC-000195',
        displaySupplierCode: 'KS195',
        supplierName: 'Prince Đà Nẵng',
        category: 'commit',
        unit: 'Đêm',
        unitDisplay: 'Đêm',
        commitDisplay: 1000,
        webSold: 47,
        sheetSold: 47,
        remainingWeb: 953,
        remainingSheet: 953,
        openingApplied: true,
        openingStatus: 'VERIFIED',
        openingSource: 'sheet_opening_auto',
        openingAutoInitialized: true,
        opening2026Value: 47,
        opening2026ManualOverride: false,
        isMapped: true,
        webOrders: []
      },
      {
        recordKey: 'KS379',
        productCode: 'KS379',
        canonicalSupplierCode: 'NCC-000070',
        displaySupplierCode: 'KS379',
        supplierName: 'Shilla Monogram Đà Nẵng',
        category: 'commit',
        unit: 'Đêm',
        unitDisplay: 'Đêm',
        commitDisplay: 1500,
        webSold: 15,
        sheetSold: 9,
        remainingWeb: 1485,
        remainingSheet: 1491,
        openingApplied: true,
        openingStatus: 'VERIFIED',
        openingSource: 'manual_override',
        openingAutoInitialized: false,
        opening2026Value: 15,
        opening2026ManualOverride: true,
        isMapped: true,
        webOrders: []
      }
    ],
    milestones: [],
    unitTotals: {
      nights: { commitTotal: 2500, webSoldTotal: 62, sheetSoldTotal: 56 },
      revenue: { commitMillion: null, webSoldMillion: 0, sheetSoldMillion: null },
      voucher: { commitTotal: null, webSoldTotal: 0, sheetSoldTotal: null }
    }
  };

  // 1) Open Prince detail modal (auto-initialized from Sheet)
  commitView.renderOpsCommit2027View(host, {
    doc,
    board,
    actor: { isSuperAdmin: true },
    state: { commitDetailProductCode: 'PRC', commitDetailTab: 'volume' },
    onSaveOpening2026: async () => {}
  });

  const princeInp = host.querySelector('[data-commit2027-opening-input="true"]');
  assert.ok(princeInp, 'Founder must see 1-line Số dư 2026 input');
  assert.equal(princeInp.value, '47');
  const autoHint = host.querySelector('[data-commit2027-opening-source="sheet_auto"]');
  assert.ok(autoHint, 'Auto-initialized opening MUST render sheet_auto hint');
  assert.equal(autoHint.textContent, 'Tự lấy từ Sheet (sửa tay sẽ khóa ghi đè)');

  // 2) Open Shilla detail modal (manual override)
  host.innerHTML = '';
  commitView.renderOpsCommit2027View(host, {
    doc,
    board,
    actor: { isSuperAdmin: true },
    state: { commitDetailProductCode: 'KS379', commitDetailTab: 'volume' },
    onSaveOpening2026: async () => {}
  });
  const shillaInp = host.querySelector('[data-commit2027-opening-input="true"]');
  assert.equal(shillaInp.value, '15');
  const manualHint = host.querySelector('[data-commit2027-opening-source="manual_override"]');
  assert.ok(manualHint, 'Manual override opening MUST render manual_override hint');

  // 3) Read-only Sales role sees value + hint, ZERO input/save button
  host.innerHTML = '';
  commitView.renderOpsCommit2027View(host, {
    doc,
    board: { ...board, canEditOpening2026: false },
    actor: { isSales: true },
    state: { commitDetailProductCode: 'PRC', commitDetailTab: 'volume' }
  });
  assert.equal(host.querySelector('[data-commit2027-opening-input="true"]'), null, 'Sales must NOT see edit input');
  const roSpan = host.querySelector('[data-commit2027-opening-readonly="true"]');
  assert.ok(roSpan && roSpan.textContent.includes('47'), 'Sales must see read-only auto opening value 47');
  assert.equal(host.querySelector('[data-commit2027-opening-source="sheet_auto"]')?.textContent, 'Tự lấy từ Sheet (sửa tay sẽ khóa ghi đè)');
}));

test('v6.11.99 [TC06] Hygiene: Zero Unicode Emoji & Zero External CDN in owned production files', () => {
  for (const rel of [
    'functions/_lib/commit2027Engine.js',
    'src/views/ops/OpsCommit2027View.js'
  ]) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `${rel} MUST contain zero Unicode Emoji`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${rel} MUST contain zero external CDN URLs`);
  }
});
