/**
 * Times Travel CTV v6.8.42 (Đợt 2/4 — Worker w2-code-cancel)
 * End-to-end tests covering:
 *   1. T21-M10: quick_save_supplier_code (multi-CODE, reject TIMESBK*, manual priority over AI, dismiss AI no-resurrect,
 *      locked-order & missing-NET CODE edit without unlocking money/commission/dates, index sync + audit) + List & Detail UI
 *   2. T21-M14 & T21-M18A: Dashboard -> List resets stale tab/status & matches 1:1 for has_code_unreturned & missing_net
 *   3. T21-M07: Zero redundant top summary row (Hạng phòng / Chưa chọn hạng phòng / Giá bán / NET / CODE / + Thêm)
 *      above Loại dịch vụ in OpsDetailedOrderView & OpsOrderDetailView
 *   4. T21-M11: Cancel request (amber Chờ duyệt hủy, block duplicate, withdraw_cancel, partial cancel, Accountant red Đã hủy, Sales RBAC)
 *   5. T21-M08 Client Wiring: Sales 14-column Excel export (exact 14 headers, 0 forbidden cols, Chờ NET / Chờ đủ dữ liệu)
 *      + Live Google Sheets link vs Pilot preview badge
 *   6. Hygiene: Zero Unicode Emoji & Zero external CDN across all 5 owned source files
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const OWNED_SOURCE_FILES = [
  'functions/api/ops-orders.js',
  'src/views/ops/OpsOrderListView.js',
  'src/views/ops/OpsOrderDetailView.js',
  'src/views/ops/OpsDetailedOrderView.js',
  'src/views/ops/OpsDashboardView.js'
];

// ---- Mock RS256 Firebase Auth + In-Memory Firestore (identical pattern to v6833 tests) ----
const { privateKey: TEST_PRIV_KEY, publicKey: TEST_PUB_KEY } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KID = 'v6842-w2-kid';
const TEST_JWK = { ...TEST_PUB_KEY.export({ format: 'jwk' }), kid: TEST_KID, alg: 'RS256', use: 'sig' };
const TEST_SA_PRIV_PEM = TEST_PRIV_KEY.export({ type: 'pkcs8', format: 'pem' });

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signTestIdToken({ uid = 'u1', email = 'sales1@timestravel.vn', name = 'Sales 1' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const hdr = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: TEST_KID }));
  const pl = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    name,
    iat: now - 10,
    exp: now + 3600
  }));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${hdr}.${pl}`), TEST_PRIV_KEY);
  return `${hdr}.${pl}.${b64url(sig)}`;
}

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

function fromFsVal(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFsVal);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = fromFsVal(val);
    return out;
  }
  return null;
}

function encodeDoc(fullName, obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = toFsVal(v);
  }
  return { name: fullName, fields };
}

function decodeDoc(docObj) {
  const out = {};
  for (const [k, v] of Object.entries(docObj?.fields || {})) out[k] = fromFsVal(v);
  return out;
}

function createMockFirestore() {
  const store = new Map();
  const basePrefix = 'projects/timestravelctv/databases/(default)/documents/';
  const toRel = (fullName) => {
    const s = String(fullName || '');
    const idx = s.indexOf('/documents/');
    return idx >= 0 ? s.slice(idx + '/documents/'.length) : s.replace(/^\/+/, '');
  };

  function setDoc(relPath, data) {
    store.set(relPath, JSON.parse(JSON.stringify(data)));
  }
  function getDoc(relPath) {
    const d = store.get(relPath);
    return d ? JSON.parse(JSON.stringify(d)) : null;
  }
  function listCol(colName) {
    const prefix = `${colName}/`;
    const out = [];
    for (const [k, v] of store.entries()) {
      if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
        out.push({ id: k.slice(prefix.length), data: JSON.parse(JSON.stringify(v)) });
      }
    }
    return out;
  }

  async function fetcher(url, init = {}) {
    const u = String(url || '');
    const method = String(init.method || 'GET').toUpperCase();
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [TEST_JWK] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx_mock_1' }), { status: 200 });
    }
    if (u.includes(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const results = (body.documents || []).map((name) => {
        const rel = toRel(name);
        if (store.has(rel)) return { found: encodeDoc(name, store.get(rel)) };
        return { missing: name };
      });
      return new Response(JSON.stringify(results), { status: 200 });
    }
    if (u.includes(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = toRel(w.update.name);
          const nextObj = decodeDoc(w.update);
          if (Array.isArray(w.updateMask?.fieldPaths) && w.updateMask.fieldPaths.length > 0) {
            const prev = store.get(rel) || {};
            for (const fp of w.updateMask.fieldPaths) prev[fp] = nextObj[fp];
            store.set(rel, prev);
          } else {
            store.set(rel, nextObj);
          }
        } else if (w.delete) {
          store.delete(toRel(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (u.includes(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const colId = body?.structuredQuery?.from?.[0]?.collectionId || '';
      const ff = body?.structuredQuery?.where?.fieldFilter || null;
      const docs = listCol(colId).filter((r) => {
        if (!ff) return true;
        const field = ff.field?.fieldPath;
        const expected = fromFsVal(ff.value);
        if (ff.op === 'EQUAL') return r.data?.[field] === expected;
        return true;
      });
      return new Response(
        JSON.stringify(docs.map((d) => ({ document: encodeDoc(`${basePrefix}${colId}/${d.id}`, d.data) }))),
        { status: 200 }
      );
    }
    if (u.includes('/databases/(default)/documents/')) {
      const cleanUrl = u.split('?')[0];
      const rel = decodeURIComponent(cleanUrl.split('/databases/(default)/documents/')[1] || '');
      if (method === 'GET') {
        if (!rel.includes('/')) {
          const docs = listCol(rel).map((d) => encodeDoc(`${basePrefix}${rel}/${d.id}`, d.data));
          return new Response(JSON.stringify({ documents: docs }), { status: 200 });
        }
        if (!store.has(rel)) return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
        return new Response(JSON.stringify(encodeDoc(`${basePrefix}${rel}`, store.get(rel))), { status: 200 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const nextObj = decodeDoc(body);
        const prev = store.get(rel) || {};
        store.set(rel, { ...prev, ...nextObj });
        return new Response(JSON.stringify(encodeDoc(`${basePrefix}${rel}`, store.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED_${method}_${u}` }), { status: 404 });
  }

  return { setDoc, getDoc, listCol, fetcher };
}

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: TEST_SA_PRIV_PEM
  };
}

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1024, height: 800 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'confirm'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    globalThis.confirm = () => true;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage']) {
      if (win[k]) {
        Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
      }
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

test('v6.8.42 [T21-M10 Backend]: quick_save_supplier_code multi-CODE, reject TIMESBK*, manual override over AI, dismiss no-resurrect, locked-order CODE edit preserves money/lock & syncs index', async () => {
  const ordersApi = await loadEsm('functions', 'api', 'ops-orders.js');
  const db = createMockFirestore();
  const env = makeEnv();

  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', pilotMode: true });
  db.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    staffId: 'NV003',
    fullName: 'Kiều Phương Thảo',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    active: true
  });

  const salesTok = signTestIdToken({ uid: 'sales-1', email: 'sales1@timestravel.vn', name: 'Kiều Phương Thảo' });
  const callOrders = (tok, body) => ordersApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: db.fetcher
  });

  // Create a 2-service order (missing NET on item 2)
  const createRes = await (await callOrders(salesTok, {
    action: 'create_detailed',
    order: { guestRepName: 'Anh Tuấn', totalReceivable: 12000000 },
    items: [
      {
        serviceType: 'hotel',
        supplierCode: 'KS0001',
        supplierName: 'Sheraton Grand Đà Nẵng',
        checkIn: '2026-12-28',
        checkOut: '2026-12-30',
        roomsCount: 1,
        roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 3500000 }]
      },
      {
        serviceType: 'hotel',
        supplierCode: 'KS0002',
        supplierName: 'Furama Resort Đà Nẵng',
        checkIn: '2026-12-30',
        checkOut: '2027-01-01',
        roomsCount: 1,
        roomLines: [{ roomName: 'Garden Suite', qty: 1, nights: 2, unitNet: null, netStatus: 'missing' }]
      }
    ]
  })).json();
  assert.equal(createRes.ok, true);
  const orderCode = createRes.orderCode;
  const item1Id = createRes.items[0].itemId;
  const item2Id = createRes.items[1].itemId;

  // Reject missing itemId on multi-service order
  const missingItemRes = await callOrders(salesTok, {
    action: 'quick_save_supplier_code',
    orderCode,
    supplierCodes: ['669698']
  });
  assert.equal(missingItemRes.status, 400);
  assert.equal((await missingItemRes.json()).error, 'ITEM_ID_REQUIRED');

  // Reject TIMESBK* internal code mistaken as supplier CODE
  const badCodeRes = await callOrders(salesTok, {
    action: 'quick_save_supplier_code',
    orderCode,
    itemId: item1Id,
    supplierCodeRef: orderCode
  });
  assert.equal(badCodeRes.status, 400);
  assert.equal((await badCodeRes.json()).error, 'INVALID_SUPPLIER_CODE');

  // Save multiple CODEs on item 1 (mixed with TIMESBK which gets stripped)
  const saveMultiRes = await (await callOrders(salesTok, {
    action: 'quick_save_supplier_code',
    orderCode,
    itemId: item1Id,
    supplierCodeRef: `CODE: 669698, ${orderCode}; BK1373751`,
    source: 'manual'
  })).json();
  assert.equal(saveMultiRes.ok, true);
  assert.deepEqual(saveMultiRes.item.supplierCodes, ['669698', 'BK1373751']);
  assert.equal(saveMultiRes.item.supplierCodeRef, '669698, BK1373751');
  assert.equal(saveMultiRes.item.supplierCodeSource, 'manual');
  assert.equal(saveMultiRes.item.supplierCodeHistory.length, 1);
  assert.deepEqual(saveMultiRes.item.supplierCodeHistory[0].nextCodes, ['669698', 'BK1373751']);
  assert.equal(saveMultiRes.order.unreturnedCodeItemsCount, 1);

  // Manual priority: AI cannot overwrite manually saved CODE -> 409 MANUAL_CODE_PROTECTED
  const aiOverwriteRes = await callOrders(salesTok, {
    action: 'quick_save_supplier_code',
    orderCode,
    itemId: item1Id,
    supplierCodes: ['AI-WRONG-99'],
    source: 'ai_accepted'
  });
  assert.equal(aiOverwriteRes.status, 409);
  assert.equal((await aiOverwriteRes.json()).error, 'MANUAL_CODE_PROTECTED');

  // Seed AI suggestion on item 2 and dismiss it -> dismissedAiSuggestionIds recorded & never resurrects
  const item2Doc = db.getDoc(`ops_order_items/${item2Id}`);
  item2Doc.emailCodeSuggestion = { bestCode: 'AI-FURAMA-77', sourceMessageId: 'msg_email_999', status: 'pending' };
  db.setDoc(`ops_order_items/${item2Id}`, item2Doc);

  const dismissRes = await (await callOrders(salesTok, {
    action: 'quick_save_supplier_code',
    orderCode,
    itemId: item2Id,
    dismissAiSuggestionId: 'msg_email_999'
  })).json();
  assert.equal(dismissRes.ok, true);
  assert.ok(dismissRes.item.dismissedAiSuggestionIds.includes('msg_email_999'));
  const item2Summary = dismissRes.order.serviceCodeSummaries.find((s) => s.itemId === item2Id);
  assert.equal(item2Summary.aiSuggestion, undefined, 'Dismissed AI suggestion must NOT resurrect in summary');

  // Lock the order and verify Sales can STILL save CODE on item 2 (which is also missing NET) WITHOUT unlocking money/commission/dates!
  const ordDoc = db.getDoc(`ops_orders/${orderCode}`);
  ordDoc.isLocked = true;
  ordDoc.lockedBy = 'kt@timestravel.vn';
  ordDoc.commissionStatus = 'approved';
  ordDoc.totalReceivable = 12000000;
  db.setDoc(`ops_orders/${orderCode}`, ordDoc);

  const lockedSaveRes = await (await callOrders(salesTok, {
    action: 'quick_save_supplier_code',
    orderCode,
    itemId: item2Id,
    supplierCodes: ['FUR-2027-01'],
    source: 'manual'
  })).json();
  assert.equal(lockedSaveRes.ok, true);
  assert.equal(lockedSaveRes.item.supplierCodeRef, 'FUR-2027-01');
  assert.equal(lockedSaveRes.order.isLocked, true, 'Locked order must stay locked');
  assert.equal(lockedSaveRes.order.totalReceivable, 12000000, 'Money must remain untouched');
  assert.equal(lockedSaveRes.order.commissionStatus, 'approved', 'Commission status must remain untouched');
  assert.equal(lockedSaveRes.order.unreturnedCodeItemsCount, 2, 'Index/order unreturned count updated immediately');

  // Verify sharded order index synced immediately
  const listUnret = await (await callOrders(salesTok, {
    action: 'list',
    dataEnv: 'pilot',
    todoFilter: 'has_code_unreturned'
  })).json();
  assert.equal(listUnret.orders.length, 1);
  assert.equal(listUnret.orders[0].orderCode, orderCode);
});

test('v6.8.42 [T21-M10 List UI]: OpsOrderListView clickable quick-code-open for single-service (AI pill + manual save) and multi-service (stacked CODE lines + x/y progress + service picker)', withDom(async (win, doc) => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const savedCalls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = await renderOpsOrderListView(host, {
    doc,
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', isSales: true },
    client: {
      listOrders: async () => ({
        ok: true,
        orders: [
          {
            orderCode: 'TIMESBK1026',
            status: 'waiting_supplier',
            primaryServiceName: 'Sheraton',
            itemCount: 1,
            serviceCodeSummaries: [{
              itemId: 'TIMESBK1026_i1',
              supplierName: 'Sheraton',
              checkIn: '2026-12-28',
              checkOut: '2026-12-30',
              supplierCodes: [],
              supplierCodeRef: '',
              aiSuggestion: { code: 'AI-555', suggestionId: 'msg_ai_555' }
            }]
          },
          {
            orderCode: 'TIMESBK2026',
            status: 'confirmed',
            primaryServiceName: 'Sheraton',
            itemCount: 2,
            serviceCodeSummaries: [
              { itemId: 'TIMESBK2026_i1', supplierName: 'Sheraton', checkIn: '2026-12-28', checkOut: '2026-12-30', supplierCodes: ['SH-101'], supplierCodeRef: 'SH-101' },
              { itemId: 'TIMESBK2026_i2', supplierName: 'Furama', checkIn: '2026-12-30', checkOut: '2027-01-01', supplierCodes: [], supplierCodeRef: '' }
            ]
          }
        ]
      }),
      quickSaveSupplierCode: async (pl) => {
        savedCalls.push(pl);
        return { ok: true };
      }
    },
    onToast: () => {}
  }, { tab: 'all' });
  await tick(60);

  // Single-service order: open quick CODE popover -> dismiss AI -> manual multi-CODE save
  const singleRow = host.querySelector('tr[data-order-code="TIMESBK1026"]');
  singleRow.querySelector('[data-action="quick-code-open"]').click();
  await tick(20);
  assert.ok(singleRow.querySelector('[data-ai-code-pill="true"]'), 'AI gợi ý pill shown in inline popover');
  singleRow.querySelector('[data-action="quick-code-dismiss-ai"]').click();
  await tick(30);
  assert.equal(savedCalls[0].dismissAiSuggestionId, 'msg_ai_555');
  assert.equal(singleRow.querySelector('[data-ai-code-pill="true"]'), null, 'AI pill hidden after dismiss');

  const inp = singleRow.querySelector('[data-field="quick-code-input"]');
  inp.value = '669698, BK1373751';
  singleRow.querySelector('[data-action="quick-code-save"]').click();
  await tick(30);
  assert.deepEqual(savedCalls[1].supplierCodes, ['669698', 'BK1373751']);
  assert.equal(savedCalls[1].itemId, 'TIMESBK1026_i1');
  assert.equal(savedCalls[1].source, 'manual');

  // Multi-service order: stacked CODE lines + 1/2 progress + service picker prevents pasting on wrong service
  const multiRow = host.querySelector('tr[data-order-code="TIMESBK2026"]');
  assert.ok(multiRow.querySelector('[data-code-progress="1/2"]'), 'Multi-service shows 1/2 CODE progress');
  multiRow.querySelector('[data-action="quick-code-open"]').click();
  await tick(20);
  assert.ok(multiRow.querySelector('[data-quick-code-picker="TIMESBK2026"]'), 'Multi-service opens service picker');
  const pickFurama = multiRow.querySelector('[data-action="quick-code-pick-service"][data-item-id="TIMESBK2026_i2"]');
  assert.ok(pickFurama);
  pickFurama.click();
  await tick(20);
  multiRow.querySelector('[data-field="quick-code-input"]').value = 'FUR-888';
  multiRow.querySelector('[data-action="quick-code-save"]').click();
  await tick(30);
  assert.equal(savedCalls[2].itemId, 'TIMESBK2026_i2');
  assert.deepEqual(savedCalls[2].supplierCodes, ['FUR-888']);

  handle.destroy();
}));

test('v6.8.42 [T21-M14 & T21-M18A Backend + UI]: Dashboard -> List resets stale tab & matches count 1:1 for has_code_unreturned & missing_net (excluding cancelled)', withDom(async (win, doc) => {
  const ordersApi = await loadEsm('functions', 'api', 'ops-orders.js');
  const reportsApi = await loadEsm('functions', 'api', 'ops-reports.js');
  const { renderOpsDashboardView } = await loadEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const db = createMockFirestore();
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', pilotMode: true });
  db.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    staffId: 'NV003',
    fullName: 'Sales 1',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    active: true
  });
  db.setDoc('portal_admins/kt@timestravel.vn', {
    email: 'kt@timestravel.vn',
    staffId: 'NV001',
    fullName: 'Kế toán 1',
    staffRole: 'accountant',
    isAccountant: true,
    canApproveCancel: true,
    canViewAllBranches: true,
    active: true
  });

  const salesTok = signTestIdToken({ uid: 's1', email: 'sales1@timestravel.vn', name: 'Sales 1' });
  const ktTok = signTestIdToken({ uid: 'k1', email: 'kt@timestravel.vn', name: 'Kế toán 1' });
  const callOrders = (tok, body) => ordersApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: db.fetcher
  });
  const callReports = (tok, body) => reportsApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: db.fetcher
  });

  // Order 1: complete NET + has CODE unreturned
  const o1 = await (await callOrders(salesTok, {
    action: 'create_quick',
    guestRepName: 'Khách Đủ NET',
    totalReceivable: 5000000,
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Hotel Full Net',
      checkIn: '2026-12-28',
      checkOut: '2026-12-30',
      roomsCount: 1,
      roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 2000000 }]
    }]
  })).json();
  await callOrders(salesTok, {
    action: 'quick_save_supplier_code',
    orderCode: o1.orderCode,
    itemId: o1.items[0].itemId,
    supplierCodes: ['CODE-O1']
  });

  // Order 2: missing NET (active)
  const o2 = await (await callOrders(salesTok, {
    action: 'create_quick',
    guestRepName: 'Khách Thiếu NET',
    totalReceivable: 6000000,
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0002',
      supplierName: 'Hotel Missing Net',
      checkIn: '2026-12-28',
      checkOut: '2026-12-30',
      roomsCount: 1,
      roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: null, netStatus: 'missing' }]
    }]
  })).json();

  // Order 3: missing NET but CANCELLED -> MUST NOT be counted in missing_net!
  const o3 = await (await callOrders(salesTok, {
    action: 'create_quick',
    guestRepName: 'Khách Hủy Thiếu NET',
    totalReceivable: 4000000,
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0003',
      supplierName: 'Hotel Cancelled',
      checkIn: '2026-12-28',
      checkOut: '2026-12-30',
      roomsCount: 1,
      roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: null, netStatus: 'missing' }]
    }]
  })).json();
  await callOrders(ktTok, { action: 'confirm_cancel', orderCode: o3.orderCode, reason: 'Khách hủy' });

  // Verify 1:1 backend parity between ops-reports.js & ops-orders.js
  const dashRes = await (await callReports(ktTok, { action: 'workspace_dashboard', dataEnv: 'pilot' })).json();
  const listMissingNet = await (await callOrders(ktTok, {
    action: 'list',
    dataEnv: 'pilot',
    netFilter: 'missing_net'
  })).json();
  assert.equal(dashRes.attentionPoints.missingNetCount, 1);
  assert.equal(listMissingNet.orders.length, 1);
  assert.equal(listMissingNet.orders[0].orderCode, o2.orderCode);

  const listUnret = await (await callOrders(ktTok, {
    action: 'list',
    dataEnv: 'pilot',
    todoFilter: 'has_code_unreturned'
  })).json();
  assert.equal(dashRes.attentionPoints.hasCodeUnreturnedCount, 1);
  assert.equal(listUnret.orders.length, 1);
  assert.equal(listUnret.orders[0].orderCode, o1.orderCode);

  // UI check: Dashboard attention click passes tab:'all', orderType:'ALL', status:'' & resets stale CTV_REQUESTS tab!
  const navCalls = [];
  const dashHost = doc.createElement('div');
  doc.body.appendChild(dashHost);
  const dashHandle = await renderOpsDashboardView(dashHost, {
    doc,
    actor: { email: 'kt@timestravel.vn', name: 'KT', isAccountant: true, canViewAllBranches: true },
    client: {
      getSmartDashboard: async () => ({
        ok: true,
        roleView: 'accountant',
        attentionPoints: [
          { key: 'missing_net', label: 'Đơn thiếu giá NET', count: 1, targetRoute: 'orders', filterParams: { netFilter: 'missing_net' } },
          { key: 'has_code_unreturned', label: 'Có CODE chưa trả khách', count: 1, targetRoute: 'orders', filterParams: { todoFilter: 'has_code_unreturned' } }
        ]
      })
    },
    navigate: (route, params) => navCalls.push({ route, params }),
    onToast: () => {}
  }, {});
  await tick(50);

  dashHost.querySelector('[data-attention-key="missing_net"]').click();
  dashHost.querySelector('[data-attention-key="has_code_unreturned"]').click();
  assert.equal(navCalls.length, 2);
  assert.equal(navCalls[0].params.tab, 'all');
  assert.equal(navCalls[0].params.orderType, 'ALL');
  assert.equal(navCalls[0].params.status, '');
  assert.equal(navCalls[0].params.netFilter, 'missing_net');
  assert.equal(navCalls[1].params.tab, 'all');
  assert.equal(navCalls[1].params.orderType, 'ALL');
  assert.equal(navCalls[1].params.status, '');
  assert.equal(navCalls[1].params.todoFilter, 'has_code_unreturned');
  dashHandle?.destroy?.();

  // Simulate stale tab='CTV_REQUESTS' in shared state, then mount with netFilter='missing_net' -> resets to ALL & shows ONLY missing NET non-cancelled order!
  const listHost = doc.createElement('div');
  doc.body.appendChild(listHost);
  const sharedCtx = {
    doc,
    actor: { email: 'kt@timestravel.vn', name: 'KT', isAccountant: true, canViewAllBranches: true },
    __opsOrderListState: { orderType: 'CTV_REQUESTS', status: 'confirmed', todoFilter: '', netFilter: '', q: '', accountGroups: [], pageSize: '10' },
    client: {
      listOrders: async () => ({
        ok: true,
        orders: [
          { orderCode: o1.orderCode, status: 'confirmed', totalReceivable: 5000000, totalPayable: 4000000, netMissingCount: 0, orderProfit: 1000000, primarySupplierCodeRef: 'CODE-O1', unreturnedCodeItemsCount: 1 },
          { orderCode: o2.orderCode, status: 'waiting_supplier', totalReceivable: 6000000, totalPayable: 0, netMissingCount: 1, orderProfit: null },
          { orderCode: o3.orderCode, status: 'cancelled', totalReceivable: 4000000, totalPayable: 0, netMissingCount: 1, orderProfit: null }
        ]
      })
    },
    onToast: () => {}
  };
  const listHandle = await renderOpsOrderListView(listHost, sharedCtx, navCalls[0].params);
  await tick(60);
  assert.equal(sharedCtx.__opsOrderListState.orderType, 'ALL', 'Stale CTV_REQUESTS tab must reset to ALL');
  assert.equal(sharedCtx.__opsOrderListState.status, '', 'Stale status must reset to empty');
  assert.ok(listHost.querySelector(`[data-order-code="${o2.orderCode}"]`), 'Missing NET order visible');
  assert.equal(listHost.querySelector(`[data-order-code="${o1.orderCode}"]`), null, 'Complete NET order excluded');
  assert.equal(listHost.querySelector(`[data-order-code="${o3.orderCode}"]`), null, 'Cancelled order excluded');
  assert.ok(listHost.querySelector('[data-chip-key="netFilter"]'), 'netFilter chip rendered');
  listHandle.destroy();
}));

test('v6.8.42 [T21-M07]: OpsDetailedOrderView removes redundant top summary/metrics row above Loại dịch vụ & preserves clean 1->2->3 order + Thêm hạng phòng', withDom(async (win, doc) => {
  const { renderOpsDetailedOrderView } = await loadEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', isSales: true },
    client: {
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      searchCustomers: async () => ({ ok: true, customers: [] })
    },
    onToast: () => {},
    navigate: () => {}
  }, {
    items: [{
      serviceType: 'hotel',
      supplierName: 'Sheraton Đà Nẵng',
      checkIn: '2026-12-28',
      checkOut: '2026-12-30',
      adults: 2,
      children: 0,
      roomLines: [{ roomName: '', qty: 1 }],
      expanded: true
    }]
  });
  await tick(50);

  // ZERO redundant 4-column metrics row (Hạng phòng / Chưa chọn hạng phòng / Giá bán / NET / CODE / + Thêm)
  assert.equal(host.querySelector('.ops-do-svc-metrics'), null, 'Redundant ops-do-svc-metrics row must be completely removed');
  assert.equal(host.textContent.includes('Chưa chọn hạng phòng'), false, 'Redundant "Chưa chọn hạng phòng" summary must not appear');
  // Collapsed summary row is hidden while expanded
  const collapsedSummary = host.querySelector('.ops-do-svc-summary-row');
  assert.ok(!collapsedSummary || collapsedSummary.hidden === true, 'Summary row must be hidden while expanded');

  // Exact clean order inside expanded editor: (1) Loại dịch vụ | NCC -> (2) Nhận – Trả / Pax -> (3) Danh sách hạng phòng
  const editor = host.querySelector('.ops-do-svc-editor');
  assert.ok(editor);
  const children = Array.from(editor.children);
  assert.ok(children[0].classList.contains('ops-do-sup-row'), 'Section 1 is Loại dịch vụ | Khách sạn/NCC');
  assert.ok(children[1].classList.contains('ops-do-date-pax-row'), 'Section 2 is Nhận phòng – Trả phòng | Pax');
  const roomsSec = editor.querySelector('.ops-do-subsec');
  assert.ok(roomsSec, 'Section 3 is Danh sách hạng phòng');
  assert.ok(roomsSec.textContent.includes('Danh sách hạng phòng'));
  const addRoomBtn = roomsSec.querySelector('[data-action="add-room-line"]');
  assert.ok(addRoomBtn, '+ Thêm hạng phòng button preserved inside Danh sách hạng phòng');
  addRoomBtn.click();
  await tick(20);
  assert.equal(host.querySelectorAll('[data-room-line-index]').length, 2, 'Clicking + Thêm hạng phòng adds a 2nd room line');

  handle.destroy();
}));

test('v6.8.42 [T21-M11 Backend + UI]: Amber Chờ duyệt hủy -> block duplicate -> withdraw_cancel -> Accountant confirm red Đã hủy + Sales RBAC', withDom(async (win, doc) => {
  const ordersApi = await loadEsm('functions', 'api', 'ops-orders.js');
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  resetOpsOrderListState();

  const db = createMockFirestore();
  const env = makeEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', pilotMode: true });
  db.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    staffId: 'NV003',
    fullName: 'Sales 1',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    active: true
  });
  db.setDoc('portal_admins/kt@timestravel.vn', {
    email: 'kt@timestravel.vn',
    staffId: 'NV001',
    fullName: 'Kế toán 1',
    staffRole: 'accountant',
    isAccountant: true,
    canApproveCancel: true,
    canViewAllBranches: true,
    active: true
  });

  const salesTok = signTestIdToken({ uid: 's1', email: 'sales1@timestravel.vn', name: 'Sales 1' });
  const ktTok = signTestIdToken({ uid: 'k1', email: 'kt@timestravel.vn', name: 'Kế toán 1' });
  const callOrders = (tok, body) => ordersApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    env,
    fetcher: db.fetcher
  });

  const created = await (await callOrders(salesTok, {
    action: 'create_quick',
    guestRepName: 'Khách Hủy Test',
    totalReceivable: 8000000,
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Melia Vinpearl',
      checkIn: '2026-12-28',
      checkOut: '2026-12-30',
      roomsCount: 1,
      roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 3000000 }]
    }]
  })).json();
  const orderCode = created.orderCode;

  // 1) Sales requests cancel -> status stays untouched, cancelRequestStatus='pending_approval'
  const req1 = await (await callOrders(salesTok, {
    action: 'request_cancel',
    orderCode,
    reason: 'Khách đổi lịch bay'
  })).json();
  assert.equal(req1.ok, true);
  assert.equal(req1.order.cancelRequestStatus, 'pending_approval');
  assert.notEqual(req1.order.status, 'cancelled', 'request_cancel must NEVER mark status=cancelled');
  assert.equal(req1.order.totalReceivable, 8000000, 'request_cancel must NEVER alter revenue');

  // 2) Duplicate request_cancel blocked with 409
  const dupReq = await callOrders(salesTok, {
    action: 'request_cancel',
    orderCode,
    reason: 'Gửi trùng'
  });
  assert.equal(dupReq.status, 409);
  assert.equal((await dupReq.json()).error, 'CANCEL_REQUEST_ALREADY_PENDING');

  // 3) Sales withdraws cancel request -> back to active status without deleting order
  const wdrRes = await (await callOrders(salesTok, {
    action: 'withdraw_cancel',
    orderCode,
    reason: 'Khách giữ lịch cũ'
  })).json();
  assert.equal(wdrRes.ok, true);
  assert.equal(wdrRes.order.cancelRequestStatus, 'withdrawn');
  assert.equal(wdrRes.order.hasPendingCancelRequest, false);
  assert.notEqual(wdrRes.order.status, 'cancelled');
  assert.notEqual(wdrRes.order.isDeleted, true);

  // 4) Re-request cancel -> Accountant confirms -> status='cancelled'
  const req2 = await (await callOrders(salesTok, {
    action: 'request_cancel',
    orderCode,
    reason: 'Khách chắc chắn hủy'
  })).json();
  assert.equal(req2.ok, true);
  // Sales cannot call confirm_cancel -> 403
  const salesConfirm = await callOrders(salesTok, { action: 'confirm_cancel', orderCode });
  assert.equal(salesConfirm.status, 403);

  const ktConfirm = await (await callOrders(ktTok, { action: 'confirm_cancel', orderCode, reason: 'Duyệt hủy' })).json();
  assert.equal(ktConfirm.ok, true);
  assert.equal(ktConfirm.order.status, 'cancelled');

  // 5) UI: OpsOrderListView renders amber is-cancel-pending + Chờ duyệt hủy + Rút yêu cầu hủy in '...' and red is-cancel-approved + Đã hủy, and Sales RBAC never sees direct Hủy đơn/Xóa
  const listHost = doc.createElement('div');
  doc.body.appendChild(listHost);
  let withdrawnCalled = '';
  const listHandle = await renderOpsOrderListView(listHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', isSales: true },
    client: {
      listOrders: async () => ({
        ok: true,
        orders: [
          { orderCode: 'TIMESBK0126', status: 'confirmed', cancelRequestStatus: 'pending_approval', primaryServiceName: 'Hotel Amber', totalReceivable: 5000000, totalPayable: 4000000 },
          { orderCode: 'TIMESBK0226', status: 'cancelled', cancelRequestStatus: 'approved', primaryServiceName: 'Hotel Red', totalReceivable: 5000000, totalPayable: 4000000 },
          { orderCode: 'TIMESBK0326', status: 'confirmed', primaryServiceName: 'Hotel Normal', totalReceivable: 5000000, totalPayable: 4000000 }
        ]
      }),
      withdrawCancelRequest: async (code) => { withdrawnCalled = code; return { ok: true }; }
    },
    onToast: () => {}
  }, { tab: 'all' });
  await tick(60);

  const amberRow = listHost.querySelector('tr[data-order-code="TIMESBK0126"]');
  assert.ok(amberRow.classList.contains('is-cancel-pending'), 'Pending cancel row has is-cancel-pending class');
  assert.match(amberRow.querySelector('[data-cancel-badge="pending_approval"]').textContent.trim(), /^chờ duyệt hủy$/i);

  const redRow = listHost.querySelector('tr[data-order-code="TIMESBK0226"]');
  assert.ok(redRow.classList.contains('is-cancel-approved'), 'Approved cancel row has is-cancel-approved class');
  assert.match(redRow.querySelector('[data-cancel-badge="cancelled"]').textContent.trim(), /^đã hủy$/i);

  // Open '...' on pending row -> shows Rút yêu cầu hủy (no direct Hủy đơn / Xóa)
  amberRow.querySelector('.tt-ol-more-btn').click();
  await tick(20);
  const menuItemsPending = Array.from(listHost.querySelectorAll('.tt-ol-action-item')).map((b) => b.textContent);
  assert.ok(menuItemsPending.includes('Rút yêu cầu hủy'));
  assert.ok(!menuItemsPending.some((t) => /^Hủy đơn$|^Xóa$/i.test(t)));
  listHost.querySelector('[data-menu-action="withdraw-cancel"]').click();
  await tick(30);
  assert.equal(withdrawnCalled, 'TIMESBK0126');

  // Open '...' on normal active row -> Sales ONLY sees Yêu cầu hủy (NEVER direct Hủy đơn / Xóa)
  const normalRow = listHost.querySelector('tr[data-order-code="TIMESBK0326"]');
  normalRow.querySelector('.tt-ol-more-btn').click();
  await tick(20);
  const menuItemsNormal = Array.from(listHost.querySelectorAll('.tt-ol-action-item')).map((b) => b.textContent);
  assert.ok(menuItemsNormal.includes('Yêu cầu hủy'));
  assert.ok(!menuItemsNormal.some((t) => /^Hủy đơn$|^Xóa$/i.test(t)));
  listHandle.destroy();

  // 6) UI: OpsOrderDetailView allows locked-order multi-CODE save & renders amber Chờ duyệt hủy + Rút yêu cầu hủy
  const detHost = doc.createElement('div');
  doc.body.appendChild(detHost);
  let quickCodePayload = null;
  const detHandle = await renderOpsOrderDetailView(detHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', isSales: true },
    client: {
      getOrderDetail: async () => ({
        ok: true,
        order: {
          orderCode: 'TIMESBK0926',
          status: 'confirmed',
          cancelRequestStatus: 'pending_approval',
          isLocked: true,
          guestRepName: 'Khách Detail',
          totalReceivable: 9000000,
          salesEmail: 'sales1@timestravel.vn'
        },
        items: [{
          itemId: 'TIMESBK0926_i1',
          serviceType: 'hotel',
          supplierName: 'Sheraton',
          checkIn: '2026-12-28',
          checkOut: '2026-12-30',
          itemStatus: 'waiting_supplier',
          supplierCodeRef: '',
          emailCodeSuggestion: { bestCode: 'AI-7788', sourceMessageId: 'msg_77', status: 'pending' },
          roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 3000000 }]
        }]
      }),
      listOrderComments: async () => ({ ok: true, comments: [] }),
      quickSaveSupplierCode: async (pl) => { quickCodePayload = pl; return { ok: true }; }
    },
    onToast: () => {},
    navigate: () => {}
  }, { orderCode: 'TIMESBK0926' });
  await tick(60);

  assert.ok(detHost.querySelector('.is-cancel-pending'), 'Detail view renders amber is-cancel-pending');
  assert.ok(detHost.querySelector('[data-action="withdraw-cancel-request"]'), 'Detail view shows Rút yêu cầu hủy button');
  assert.ok(detHost.querySelector('[data-ai-code-pill="TIMESBK0926_i1"]'), 'Detail view shows AI gợi ý pill even when order is locked');
  const codeInp = detHost.querySelector('[data-ops-code-editor="TIMESBK0926_i1"] [data-field="supplierCodeRef"]');
  codeInp.value = '669698, BK1373751';
  codeInp.dispatchEvent(new win.Event('input'));
  detHost.querySelector('[data-action="save-service-code"]').click();
  await tick(40);
  assert.deepEqual(quickCodePayload.supplierCodes, ['669698', 'BK1373751']);
  assert.equal(quickCodePayload.source, 'manual');
  detHandle?.destroy?.();
}));

test('v6.8.42 [T21-M08 Client Wiring]: Sales 14-column Excel export (exact 14 headers, 0 forbidden cols, Chờ NET / Chờ đủ dữ liệu) + Live Google Sheets link vs Pilot preview', withDom(async (win, doc) => {
  const schema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const {
    SALES_EXPORT_14_COLUMNS,
    buildSalesExport14WorkbookSpec,
    renderOpsOrderListView,
    resetOpsOrderListState
  } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  // Exact 14 headers match opsSchema.js 1:1 and contain 0 forbidden columns
  assert.deepEqual(
    SALES_EXPORT_14_COLUMNS.map((c) => c.header),
    schema.SALES_EXPORT_14_COLUMNS.map((c) => c.header)
  );
  const spec14 = buildSalesExport14WorkbookSpec([
    {
      orderCode: 'TIMESBK0126',
      primaryServiceName: 'Sheraton',
      supplierCodeRef: '669698',
      guestRepName: 'Anh Tuấn',
      checkIn: '2026-12-28',
      checkOut: '2026-12-30',
      totalReceivable: 10000000,
      totalNet: 8000000,
      orderProfit: 2000000,
      estimatedCommissionVnd: 400000,
      actualReceived: 5000000,
      actualPaid: 8000000,
      guestPhone: '0901234567',
      ctvName: 'CTV Lan',
      customerSource: 'Zalo',
      bookedDate: '2026-12-20'
    },
    {
      orderCode: 'TIMESBK0226',
      primaryServiceName: 'Furama',
      supplierCodeRef: '',
      guestRepName: 'Chị Hoa',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      totalReceivable: 6000000,
      netMissingCount: 1,
      orderProfit: null,
      bookedDate: '2026-12-21'
    },
    {
      orderCode: 'TIMESBK0326',
      primaryServiceName: 'Melia',
      guestRepName: 'Anh Nam',
      totalReceivable: 7000000,
      totalNet: 5500000,
      orderProfit: 1500000,
      estimatedCommissionVnd: null,
      bookedDate: '2026-12-22'
    }
  ], { tabName: 'T12 EXPORT 2026' });

  assert.equal(spec14.columns.length, 14);
  for (const banned of schema.SALES_EXPORT_FORBIDDEN_COLUMNS) {
    assert.ok(!spec14.columns.some((c) => c.header === banned), `Forbidden header ${banned} leaked`);
  }
  assert.equal(spec14.rows[0].estimatedCommissionDisplay, 400000);
  assert.equal(spec14.rows[1].estimatedCommissionDisplay, 'Chờ NET', 'Missing NET must show Chờ NET, never 0đ');
  assert.equal(spec14.rows[2].estimatedCommissionDisplay, 'Chờ đủ dữ liệu', 'Null commission must show Chờ đủ dữ liệu, never 0đ');
  assert.equal(spec14.rows[0].actualPaid, undefined, 'actualPaid must NOT exist on Sales 14-col row');
  assert.equal(spec14.rows[0].guestPhone, undefined, 'guestPhone must NOT exist on Sales 14-col row');

  // Test Live Google Sheets link vs Pilot preview in OpsOrderListView
  const listHost = doc.createElement('div');
  doc.body.appendChild(listHost);
  let gsheetMode = 'live';
  const gsheetCalls = [];
  const handle = await renderOpsOrderListView(listHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', isSales: true },
    client: {
      listOrders: async () => ({ ok: true, orders: [] }),
      exportMyOrdersMonthly: async (payload) => {
        gsheetCalls.push(payload);
        if (gsheetMode === 'live') {
          return {
            ok: true,
            mode: 'gsheet',
            driver: 'google_sheets_api',
            isPreviewOnly: false,
            fileName: 'TimesTravel_DonHang_NV003_Sales_1_2026',
            tabName: 'T12 EXPORT 2026',
            spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/live123/edit',
            verifiedReadback: true,
            spec: { rows: [] }
          };
        }
        return {
          ok: true,
          mode: 'pilot_mirror_preview',
          driver: 'pilot_sheet_mirror',
          isPreviewOnly: true,
          fileName: 'TimesTravel_DonHang_NV003_Sales_1_2026',
          tabName: 'T12 EXPORT 2026',
          spec: { rows: [] }
        };
      }
    },
    onToast: () => {}
  }, { tab: 'all' });
  await tick(50);

  // Live write -> renders clickable 'Mở Google Trang tính' with target="_blank" rel="noopener noreferrer"
  listHost.querySelector('[data-action="export-my-orders-gsheet"]').click();
  await tick(50);
  assert.equal(gsheetCalls[0].format, 'sales_14');
  const liveLink = listHost.querySelector('[data-action="open-live-gsheet"]');
  assert.ok(liveLink, 'Live Google Sheets link rendered');
  assert.equal(liveLink.getAttribute('href'), 'https://docs.google.com/spreadsheets/d/live123/edit');
  assert.equal(liveLink.getAttribute('target'), '_blank');
  assert.equal(liveLink.getAttribute('rel'), 'noopener noreferrer');

  // Pilot preview -> labels Pilot preview & renders NO fake Live link
  gsheetMode = 'pilot';
  listHost.querySelector('[data-action="export-my-orders-gsheet"]').click();
  await tick(50);
  assert.equal(listHost.querySelector('[data-action="open-live-gsheet"]'), null, 'Pilot preview must NOT render fake Live Google Drive link');
  assert.ok(listHost.querySelector('[data-pilot-preview-banner="true"]'), 'Pilot preview banner rendered');
  handle.destroy();
}));

test('v6.8.42 [HYGIENE]: Zero Unicode Emoji & Zero external CDN across all 5 owned source files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
  const cdnRe = /https?:\/\/(?:cdn\.|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|jsdelivr\.net)/i;
  for (const rel of OWNED_SOURCE_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(cdnRe.test(src), false, `External CDN URL found in ${rel}`);
  }
});
