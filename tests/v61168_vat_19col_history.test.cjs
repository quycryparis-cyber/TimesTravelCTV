'use strict';

/**
 * Times Travel CTV v6.11.68 (Worker 4 — w1-v68-vat-19col-history)
 * Verification Suite for Item 9 & Item 10:
 *   TC01: Cancelled Orders (TIMESBK3726) — handleConfirmCancel syncs VAT-<orderCode>,
 *         unissued -> cancelled_order & 400 ORDER_CANCELLED_VAT_STOPPED & excluded from CHI TIẾT XUẤT HÓA ĐƠN;
 *         already issued -> keeps history with warning 'Đơn đã hủy sau khi xuất HĐ'.
 *   TC02: Blank Số HĐ (4926) — invoiceNumber fallback req||order, confirm_vat_issued optional/inline update,
 *         OpsTaxQueueView & OpsInvoiceView 'Chưa nhập số HĐ' inline input + save & optional confirm input.
 *   TC03: Đơn vị chuyển tiền — opsSchema Col H / TK PL Col O, ops-reconcile preserves real bankPayerName
 *         & outside-PC match (approved_pending_transfer -> paid/isVerified/actualPaidVnd), mb-vietqr-webhook
 *         unverified_qr without fabricating guestRepName, classifyPayerEntity & needsVatWarning (warning only).
 *   TC04: Exact 19-Column Tình trạng đơn (A:S) Tax Export (02-Excel-Tinh-trang-don-19-cot-CHOT.png),
 *         drops Chi nhánh & Ngày đặt only in Tax Export, Row 1/2/3 #174A3B, '@' text for Số HĐ/MST,
 *         auto 'NƯỚC NGOÀI - ' burgundy tag (0 false positives on Mỹ Khê / Lào Cai), Tab 2 formulas A:S,
 *         13-col CHI TIẾT XUẤT HÓA ĐƠN excluding unissued cancelled orders, 0 forbidden keys.
 *   TC05: Item 10 Buyer VAT Profile History & ADOS Sales VAT Support — persists on EVERY successful VAT request
 *         (not only verified_gdt), get_buyer_vat_history for Sales/ADOS/KT without crmEnabledLive,
 *         OpsInvoiceView ADOS access (request OK, issue blocked), auto-fill most recent + multi-entity selector
 *         WITHOUT copying amount or invoiceContent.
 *   TC06: Hygiene — 0 Unicode Emoji & 0 external CDN across all owned files.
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
const readText = (...segs) => fs.readFileSync(path.join(ROOT, ...segs), 'utf8');
const tick = (ms = 35) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|stackpath\.bootstrapcdn\.com)/i;
const FORBIDDEN_TAX_KEYS = ['totalNet', 'orderProfit', 'profitVnd', 'commission', 'actualPaid'];

const VALID_MST_1 = '0100109106';
const VALID_MST_2 = '0100109106-001';

const { privateKey: TEST_PRIV_KEY, publicKey: TEST_PUB_KEY } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_KID = 'v61168-w4-vat-19col-history-kid';
const TEST_JWK = { ...TEST_PUB_KEY.export({ format: 'jwk' }), kid: TEST_KID, alg: 'RS256', use: 'sig' };
const TEST_SA_PRIV_PEM = TEST_PRIV_KEY.export({ type: 'pkcs8', format: 'pem' });

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signTestJwt({ uid = 'u1', email = 'sales1@timestravel.vn', name = 'Sales 1' } = {}) {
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

function createMockPlatform() {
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
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v68', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }), { status: 200 });
    }
    if (u.includes(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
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
    if (u.includes(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const colId = body?.structuredQuery?.from?.[0]?.collectionId || '';
      const docs = listCol(colId).map((d) => ({
        document: encodeDoc(`${basePrefix}${colId}/${d.id}`, d.data)
      }));
      return new Response(JSON.stringify(docs.length ? docs : [{ readTime: new Date().toISOString() }]), { status: 200 });
    }
    if (u.includes(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = toRel(w.update.name);
          const nextObj = decodeDoc(w.update);
          if (Array.isArray(w.updateMask?.fieldPaths) && w.updateMask.fieldPaths.length > 0 && store.has(rel)) {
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

  return { store, setDoc, getDoc, listCol, fetcher };
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: TEST_SA_PRIV_PEM,
    MB_PAYGATE_WEBHOOK_SECRET: 'test-mb-webhook-secret-v68',
    ...extra
  };
}

function seedBaseUsers(db) {
  db.setDoc('ops_system_config/global', {
    activeDataEnv: 'pilot',
    crmEnabledLive: false,
    financeLiveConfig: { vatRate: 0.08 }
  });
  db.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    crmEnabledLive: false,
    mbAutoReceiptLiveEnabled: false,
    financeLiveConfig: { vatRate: 0.08 }
  });
  db.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales Mẫu A',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, col_BX: true, col_BK: false, canRequestVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/ados@timestravel.vn', {
    email: 'ados@timestravel.vn',
    name: 'ADOS Times Travel',
    staffRole: 'sales',
    accountingSubrole: 'accountant_payment',
    branchCode: 'VPHN',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, col_BL: true, col_BX: true, col_BK: false, canManagePaymentUnc: true, canRequestVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/ktthue@timestravel.vn', {
    email: 'ktthue@timestravel.vn',
    name: 'Kế toán Thuế',
    staffRole: 'accountant_tax',
    dataScope: 'all',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, ops_vat_only: true, col_BK: true, col_AS: false, canManageVatInvoice: true },
    active: true
  });
  db.setDoc('portal_admins/ktth@timestravel.vn', {
    email: 'ktth@timestravel.vn',
    name: 'Kế toán Tổng hợp',
    role: 'super_admin',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    isAccountant: true,
    isGeneralAccountant: true,
    canApproveCancel: true,
    dataScope: 'all',
    branchCode: 'HQ',
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, col_AS: true, col_BK: true, col_BD: true, canApproveCancel: true, canReconcileBank: true, canManageVatInvoice: true },
    active: true
  });
}

async function callApi(mod, db, endpointPath, email, body) {
  const token = signTestJwt({ uid: `uid_${email}`, email, name: email });
  const req = new Request(`https://ctv.timestravel.vn${endpointPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify(body)
  });
  const res = await mod.onRequestPost({ request: req, env: makeEnv(), fetcher: db.fetcher });
  return { status: res.status, data: await res.json() };
}

function collectKeysDeep(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectKeysDeep(item, out);
    return out;
  }
  for (const [k, v] of Object.entries(node)) {
    out.add(k);
    if (v && typeof v === 'object') collectKeysDeep(v, out);
  }
  return out;
}

function readZipEntryUtf8(zipBytes, targetName) {
  const buf = Buffer.from(zipBytes);
  let offset = 0;
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034B50) break;
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.slice(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    if (name === targetName) {
      return buf.slice(dataStart, dataStart + compSize).toString('utf8');
    }
    offset = dataStart + compSize;
  }
  return null;
}

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 800 });
    const doc = win.document;
    const root = doc.createElement('div');
    root.id = 'tt-ops-root';
    const host = doc.createElement('div');
    root.appendChild(host);
    doc.body.appendChild(root);

    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = doc;
    for (const k of keys.slice(2)) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, doc, host, root);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

// ============================================================================
// TC01: Cancelled Orders (TIMESBK3726) — Cancel Sync + Stop New VAT + Exclude Tab 2
// ============================================================================
test('v6.11.68 [TC01] Cancelled Orders (TIMESBK3726): confirm_cancel syncs VAT-<orderCode>, rejects unissued VAT issue with 400 ORDER_CANCELLED_VAT_STOPPED & excludes from CHI TIẾT XUẤT HÓA ĐƠN while keeping issued history warning', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedBaseUsers(db);

  // Order 1: TIMESBK3726 with UNISSUED VAT request
  db.setDoc('ops_orders/TIMESBK3726', {
    orderCode: 'TIMESBK3726',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Sales Mẫu A',
    guestRepName: 'Khách Hủy 3726',
    totalReceivable: 6500000,
    actualReceived: 0
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK3726', {
    requestId: 'VAT-TIMESBK3726',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK3726',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    buyerType: 'business',
    taxCode: VALID_MST_1,
    companyName: 'CÔNG TY ĐƠN HỦY 3726',
    requestedInvoiceAmount: 6500000,
    status: 'requested',
    lockVersion: 1
  });

  // Order 2: TIMESBK3727 with ALREADY ISSUED VAT invoice
  db.setDoc('ops_orders/TIMESBK3727', {
    orderCode: 'TIMESBK3727',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Sales Mẫu A',
    guestRepName: 'Khách Hủy Sau Xuất 3727',
    totalReceivable: 8000000,
    invoiceNumber: '0003727'
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK3727', {
    requestId: 'VAT-TIMESBK3727',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK3727',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    buyerType: 'business',
    taxCode: VALID_MST_1,
    companyName: 'CÔNG TY ĐÃ XUẤT 3727',
    requestedInvoiceAmount: 8000000,
    status: 'issued',
    invoiceNumber: '0003727',
    lockVersion: 2
  });

  // Order 3: Active uncancelled VAT request (should stay in Tab 2)
  db.setDoc('ops_orders/TIMESBK3728', {
    orderCode: 'TIMESBK3728',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Sales Mẫu A',
    guestRepName: 'Khách Hoạt Động 3728',
    totalReceivable: 5000000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK3728', {
    requestId: 'VAT-TIMESBK3728',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK3728',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    buyerType: 'business',
    taxCode: VALID_MST_1,
    companyName: 'CÔNG TY HOẠT ĐỘNG 3728',
    requestedInvoiceAmount: 5000000,
    status: 'processing',
    lockVersion: 1
  });

  // 1a. Confirm cancel TIMESBK3726 -> unissued VAT transitions to cancelled_order
  const cancelRes1 = await callApi(ordersMod, db, '/api/ops-orders', 'ktth@timestravel.vn', {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK3726',
    reason: 'Khách báo hủy chuyến'
  });
  assert.equal(cancelRes1.status, 200, JSON.stringify(cancelRes1.data));
  const vat3726 = db.getDoc('ops_invoice_requests/VAT-TIMESBK3726');
  assert.equal(vat3726.status, 'cancelled_order');
  assert.equal(vat3726.orderCancelled, true);
  assert.equal(vat3726.orderStatus, 'cancelled');
  assert.ok(vat3726.cancelledAt);

  // 1b. Confirm cancel TIMESBK3727 -> issued VAT stays issued with orderCancelledAfterIssue=true + KT warning notif
  const cancelRes2 = await callApi(ordersMod, db, '/api/ops-orders', 'ktth@timestravel.vn', {
    action: 'confirm_cancel',
    orderCode: 'TIMESBK3727',
    reason: 'Hủy sau khi đã phát hành HĐĐT'
  });
  assert.equal(cancelRes2.status, 200, JSON.stringify(cancelRes2.data));
  const vat3727 = db.getDoc('ops_invoice_requests/VAT-TIMESBK3727');
  assert.equal(vat3727.status, 'issued');
  assert.equal(vat3727.orderCancelledAfterIssue, true);
  assert.equal(vat3727.orderStatus, 'cancelled');
  const notifs = db.listCol('ops_notifications').map((n) => n.data);
  assert.ok(notifs.some((n) => n.orderCode === 'TIMESBK3727' && n.type === 'vat_order_cancelled_after_issue'));

  // 1c. Reject verify_or_issue & confirm_vat_issued on unissued cancelled order with 400 ORDER_CANCELLED_VAT_STOPPED
  const rejVerify = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', {
    action: 'verify_or_issue',
    requestId: 'VAT-TIMESBK3726',
    status: 'issued',
    invoiceNumber: '0009999'
  });
  assert.equal(rejVerify.status, 400);
  assert.equal(rejVerify.data.error, 'ORDER_CANCELLED_VAT_STOPPED');

  const rejConfirm = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', {
    action: 'confirm_vat_issued',
    orderCode: 'TIMESBK3726'
  });
  assert.equal(rejConfirm.status, 400);
  assert.equal(rejConfirm.data.error, 'ORDER_CANCELLED_VAT_STOPPED');

  // 1d. list_vat_queues, list, summary & export_vat_excel_2tabs exclude unissued cancelled from CHI TIẾT XUẤT HÓA ĐƠN & pending count
  const qRes = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', { action: 'list_vat_queues' });
  assert.equal(qRes.status, 200);
  const q3726 = qRes.data.requestedQueue.find((r) => r.orderCode === 'TIMESBK3726');
  assert.equal(q3726.isOrderCancelled, true);
  assert.equal(q3726.canIssueNewVat, false);
  assert.equal(qRes.data.counts.requestedPending, 1, 'Only TIMESBK3728 is pending (TIMESBK3726 cancelled excluded)');

  const sumRes = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', { action: 'summary' });
  assert.equal(sumRes.status, 200);
  assert.equal(sumRes.data.pendingVatCount, 1);
  assert.equal(sumRes.data.summary.cancelled_order, 1);

  const exp2 = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', { action: 'export_vat_excel_2tabs' });
  assert.equal(exp2.status, 200);
  const tab2Codes = exp2.data.tab2.rows.map((r) => r.orderCode);
  assert.equal(tab2Codes.includes('TIMESBK3726'), false, 'Unissued cancelled TIMESBK3726 MUST be excluded from CHI TIẾT XUẤT HÓA ĐƠN');
  assert.equal(tab2Codes.includes('TIMESBK3728'), true, 'Active request included in Tab 2');
  const tab2Row3727 = exp2.data.tab2.rows.find((r) => r.orderCode === 'TIMESBK3727');
  assert.ok(tab2Row3727, 'Already-issued cancelled order kept in Tab 2 history');
  assert.ok(tab2Row3727.invoiceContent.includes('Đơn đã hủy sau khi xuất HĐ'));
});

// ============================================================================
// TC02: Blank Số HĐ (4926) Fallback + Inline Quick Save in UI
// ============================================================================
test('v6.11.68 [TC02] Blank Số HĐ (4926): backend fallback req||order, confirm_vat_issued saves optional & inline Số HĐ, OpsTaxQueueView & OpsInvoiceView display Chưa nhập số HĐ + inline save', withDom(async (win, doc, host) => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const taxCore = await loadEsm('functions', '_lib', 'opsTaxReportCore.js');
  const taxView = await loadEsm('src', 'views', 'ops', 'OpsTaxQueueView.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedBaseUsers(db);

  // Order 4926: issued VAT with invoiceNumber stored only on order -> fallback works;
  // Order 4927: issued VAT with blank invoiceNumber -> can be patched inline via confirm_vat_issued
  db.setDoc('ops_orders/TIMESBK4926', {
    orderCode: 'TIMESBK4926',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    totalReceivable: 9000000,
    invoiceNumber: '0004926'
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK4926', {
    requestId: 'VAT-TIMESBK4926',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK4926',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    companyName: 'CÔNG TY 4926',
    taxCode: VALID_MST_1,
    status: 'issued',
    invoiceNumber: ''
  });

  db.setDoc('ops_orders/TIMESBK4927', {
    orderCode: 'TIMESBK4927',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    totalReceivable: 4500000
  });
  db.setDoc('ops_invoice_requests/VAT-TIMESBK4927', {
    requestId: 'VAT-TIMESBK4927',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK4927',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    companyName: 'CÔNG TY 4927',
    taxCode: VALID_MST_1,
    status: 'issued',
    invoiceNumber: ''
  });

  // Fallback on opsTaxReportCore & ops-invoices list
  const proj4926 = taxCore.projectTaxSafeOrderRow(
    db.getDoc('ops_orders/TIMESBK4926'),
    { vatRequest: db.getDoc('ops_invoice_requests/VAT-TIMESBK4926') }
  );
  assert.equal(proj4926.invoiceNumber, '0004926');

  const listRes = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', { action: 'list' });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.requests.find((r) => r.orderCode === 'TIMESBK4926').invoiceNumber, '0004926');

  // Inline update blank Số HĐ on already-issued 4927 via confirm_vat_issued
  const patchInvNo = await callApi(invMod, db, '/api/ops-invoices', 'ktthue@timestravel.vn', {
    action: 'confirm_vat_issued',
    orderCode: 'TIMESBK4927',
    invoiceNumber: '0004927'
  });
  assert.equal(patchInvNo.status, 200);
  assert.equal(patchInvNo.data.request.invoiceNumber, '0004927');
  assert.equal(db.getDoc('ops_orders/TIMESBK4927').invoiceNumber, '0004927');

  // UI check: OpsTaxQueueView Tab 1 detail shows 'Chưa nhập số HĐ' + quick inline input/save, and optional input before confirm
  const savedCalls = [];
  const cleanup = await taxView.renderOpsTaxQueueView(host, {
    doc,
    actor: {
      email: 'ktthue@timestravel.vn',
      staffRole: 'accountant_tax',
      permissions: { col_BK: true, col_AS: false, canManageVatInvoice: true }
    },
    client: {
      listVatQueues: async () => ({
        ok: true,
        requestedQueue: [
          {
            requestId: 'VAT-TIMESBK4926',
            orderCode: 'TIMESBK4926',
            companyName: 'CÔNG TY 4926',
            taxCode: VALID_MST_1,
            status: 'issued',
            invoiceNumber: '',
            totalReceivable: 9000000,
            requestedInvoiceAmount: 9000000
          },
          {
            requestId: 'VAT-TIMESBK4928',
            orderCode: 'TIMESBK4928',
            companyName: 'CÔNG TY CHỜ XUẤT',
            taxCode: VALID_MST_1,
            status: 'processing',
            invoiceNumber: '',
            totalReceivable: 5000000,
            requestedInvoiceAmount: 5000000
          },
          {
            requestId: 'VAT-TIMESBK3726',
            orderCode: 'TIMESBK3726',
            companyName: 'CÔNG TY ĐƠN HỦY',
            taxCode: VALID_MST_1,
            status: 'cancelled_order',
            isOrderCancelled: true,
            orderStatus: 'cancelled',
            totalReceivable: 6500000
          }
        ],
        companyBankUnrequestedQueue: []
      }),
      upsertTaxOutputInvoice: async (p) => {
        savedCalls.push({ fn: 'upsert', p });
        return { ok: true, item: p };
      },
      confirmVatIssued: async (p) => {
        savedCalls.push({ fn: 'confirm', p });
        return { ok: true, request: { ...p, status: 'issued' } };
      }
    }
  }, { initialBucket: 'issued', orderCode: 'TIMESBK4926' });
  await tick(40);

  assert.ok(host.querySelector('[data-tax-missing-invoice-no="TIMESBK4926"]'), 'Shows Chưa nhập số HĐ for issued blank invoiceNumber');
  const inlineInp = host.querySelector('[data-tax-inline-invoice-no="TIMESBK4926"]');
  inlineInp.value = '0004926';
  inlineInp.dispatchEvent(new win.Event('input'));
  host.querySelector('[data-tax-inline-invoice-save="TIMESBK4926"]').click();
  await tick(30);
  assert.equal(savedCalls.find((c) => c.fn === 'upsert').p.invoiceNumber, '0004926');

  // Switch to open queue -> enter optional Số HĐ before clicking Xác nhận đã xuất VAT
  host.querySelector('[data-tax-bucket-filter="OPEN_ALL"]').click();
  await tick(25);
  host.querySelector('[data-tax-item-toggle="TIMESBK4928"]').click();
  await tick(25);
  const optConfirmInp = host.querySelector('[data-tax-confirm-invoice-no="TIMESBK4928"]');
  assert.ok(optConfirmInp, 'Optional Số HĐ input shown next to Xác nhận đã xuất VAT');
  optConfirmInp.value = '0004928';
  optConfirmInp.dispatchEvent(new win.Event('input'));
  host.querySelector('[data-tax-action="confirm-issued"][data-order-code="TIMESBK4928"]').click();
  await tick(30);
  assert.equal(savedCalls.find((c) => c.fn === 'confirm').p.invoiceNumber, '0004928');

  cleanup();
}));

// ============================================================================
// TC03: Đơn vị chuyển tiền (Col H / TK PL Col O, BankRef, Unverified QR, Cần xuất VAT)
// ============================================================================
test('v6.11.68 [TC03] Đơn vị chuyển tiền: opsSchema Col H/O, ops-reconcile preserves bankPayerName + outside-PC approved_pending_transfer, mb-vietqr-webhook unverified_qr, classifyPayerEntity & needsVatWarning', async () => {
  const schemaMod = await loadEsm('functions', '_lib', 'opsSchema.js');
  const recMod = await loadEsm('functions', 'api', 'ops-reconcile.js');
  const qrMod = await loadEsm('functions', 'api', 'mb-vietqr-webhook.js');
  const taxCore = await loadEsm('functions', '_lib', 'opsTaxReportCore.js');
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 3a. opsSchema RECONCILE_2027_4TAB_COLS partnerCol
  assert.equal(schemaMod.RECONCILE_2027_4TAB_COLS.COMPANY_BANK.partnerCol, 'H');
  assert.equal(schemaMod.RECONCILE_2027_4TAB_COLS.NTS_ACCOUNT.partnerCol, 'H');
  assert.equal(schemaMod.RECONCILE_2027_4TAB_COLS.OTHER_SOURCE.partnerCol, 'H');
  assert.equal(schemaMod.RECONCILE_2027_4TAB_COLS.PL_ACCOUNT.partnerCol, 'O');

  // 3b. ops-reconcile parseReconcile2027SheetTabRow & validateReconcile2027StatementRow read Col H / Col O
  assert.equal(recMod.RECONCILE_2027_4TAB_SCHEMA.tabs.COMPANY_BANK.partnerCol, 'H');
  assert.equal(recMod.RECONCILE_2027_4TAB_SCHEMA.tabs.PL_ACCOUNT.partnerCol, 'O');

  const parsedCo = recMod.parseReconcile2027SheetTabRow('TK công ty', {
    cells: { C: '2026-12-15', F: '2800000', H: 'CONG TY TNHH MAU A', I: 'TT TIMESBK0101', J: 'FT26121501', L: 'TIMESBK0101' }
  });
  assert.equal(parsedCo.ok, true);
  assert.equal(parsedCo.bankPayerName, 'CONG TY TNHH MAU A');

  const plRowArr = new Array(31).fill('');
  plRowArr[3] = '15/12/2026'; // D
  plRowArr[5] = 'FTPL0001'; // F
  plRowArr[9] = '4980000'; // J credit
  plRowArr[10] = 'CK TIMESBK0102'; // K desc
  plRowArr[14] = 'NGUYEN VAN B'; // O partner
  plRowArr[22] = 'TIMESBK0102'; // W confirm
  const valPl = recMod.validateReconcile2027StatementRow('TK PL', plRowArr, 5);
  assert.equal(valPl.ok, true);
  assert.equal(valPl.bankPayerName, 'NGUYEN VAN B');

  // 3c. mb-vietqr-webhook preserves bankRef and marks unverified_qr WITHOUT fabricating guestRepName when remitter absent
  const db = createMockPlatform();
  seedBaseUsers(db);
  db.setDoc('ops_orders/TIMESBK0106', {
    orderCode: 'TIMESBK0106',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales1@timestravel.vn',
    guestRepName: 'Khách Mẫu F',
    totalReceivable: 4460000,
    actualReceived: 0
  });
  const qrPayload = JSON.stringify({
    simulatedMode: true,
    dataEnv: 'pilot',
    bankAccount: '1900123456',
    bankRef: 'MBQR261215999',
    qrRef: 'TTQR0106',
    isVerifiedDynamicQr: true,
    amount: 2000000,
    txDate: '2026-12-15',
    memo: 'TT TIMESBK0106'
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = await qrMod.computeMbWebhookHmacHex(qrPayload, ts, 'test-mb-webhook-secret-v68');
  const qrRes = await qrMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/mb-vietqr-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-MB-Timestamp': ts,
        'X-MB-Signature': sig
      },
      body: qrPayload
    }),
    env: makeEnv(),
    fetcher: db.fetcher
  });
  assert.equal(qrRes.status, 200);
  const qrJson = await qrRes.json();
  assert.equal(qrJson.voucher.bankRef, 'MBQR261215999');
  assert.equal(qrJson.voucher.payerVerificationStatus, 'unverified_qr');
  assert.equal(qrJson.voucher.bankPayerName, '');
  assert.equal(qrJson.voucher.payerName, '', 'Must NOT fabricate guestRepName as verified bank remitter');

  // 3d. classifyPayerEntity & needsVatWarning (warning ONLY, never auto-creates VAT request)
  const clsCompany = taxCore.classifyPayerEntity({
    actualReceived: 2800000,
    confirmedReceipts: [{ bankPayerName: 'CÔNG TY TNHH MẪU A', amount: 2800000 }]
  });
  assert.equal(clsCompany.entityType, 'company');
  assert.equal(clsCompany.isCompany, true);
  assert.equal(clsCompany.displayText, 'Công ty\nCÔNG TY TNHH MẪU A');

  const clsPersonal = taxCore.classifyPayerEntity({
    actualReceived: 4980000,
    confirmedReceipts: [{ bankPayerName: 'Nguyễn Văn B', amount: 4980000 }]
  });
  assert.equal(clsPersonal.entityType, 'personal');
  assert.equal(clsPersonal.displayText, 'Cá nhân\nNguyễn Văn B');

  const clsUnpaid = taxCore.classifyPayerEntity({ actualReceived: 0, confirmedReceipts: [] });
  assert.equal(clsUnpaid.entityType, 'unpaid');
  assert.equal(clsUnpaid.displayText, 'Chưa thu');

  const clsQrUnverified = taxCore.classifyPayerEntity({
    actualReceived: 2000000,
    confirmedReceipts: [qrJson.voucher]
  });
  assert.equal(clsQrUnverified.entityType, 'unverified');
  assert.ok(clsQrUnverified.displayText.includes('Chưa xác minh người chuyển'));
  assert.ok(clsQrUnverified.displayText.includes('MBQR261215999'));

  const projNeedsVat = taxCore.projectTaxSafeOrderRow(
    { orderCode: 'TIMESBK0101', status: 'confirmed', guestRepName: 'Minh Anh', totalReceivable: 2800000 },
    {
      vatRequest: null,
      confirmedReceipts: [{
        orderCode: 'TIMESBK0101', voucherNo: 'PT-01', voucherType: 'PT', direction: 'IN',
        status: 'active', isVerified: true, amount: 2800000, fundAccountGroup: 'COMPANY_BANK',
        bankPayerName: 'CÔNG TY TNHH MẪU A'
      }]
    }
  );
  assert.equal(projNeedsVat.needsVatWarning, true);
  assert.equal(projNeedsVat.hasVatRequest, false, 'Warning ONLY — never auto-creates VAT request');
  assert.equal(projNeedsVat.vatStatusLabel, 'Chưa yêu cầu\nCần xuất VAT');
  assert.ok(projNeedsVat.effectiveNote.includes('Công ty đã chuyển'));

  // 3e. Legacy outside-PC match supports approved_pending_transfer & sets status:'paid', isVerified:true, actualPaidVnd
  const recSrc = readText('functions', 'api', 'ops-reconcile.js');
  assert.ok(recSrc.includes("status: 'paid'") && recSrc.includes('isVerified: true') && recSrc.includes('actualPaidVnd: matchedAmt'));
  assert.ok(recSrc.includes('APPROVED_PENDING_TRANSFER'));
});

// ============================================================================
// TC04: Exact 19-Column Tình trạng đơn (A:S) + NƯỚC NGOÀI + Tab 2 Formulas + 13-Col CHI TIẾT
// ============================================================================
test('v6.11.68 [TC04] Exact 19-Column A:S Tax Export (02-Excel-Tinh-trang-don-19-cot-CHOT.png), NƯỚC NGOÀI auto-tag, cancelled red Đã hủy, Tab 2 A:S formulas & 13-col CHI TIẾT XUẤT HÓA ĐƠN', async () => {
  const taxCore = await loadEsm('functions', '_lib', 'opsTaxReportCore.js');
  const xlsxMod = await loadEsm('src', 'utils', 'OpsXlsxBuilder.js');

  const expected19Headers = [
    'Mã đơn',
    'CODE NCC',
    'Nhân viên phụ trách',
    'Check-in',
    'Check-out',
    'Dịch vụ / NCC',
    'Hạng phòng',
    'Số phòng',
    'Tổng thu khách',
    'Đã thu',
    'Nguồn thu',
    'Tên khách / đơn vị',
    'Tên người / đơn vị chuyển tiền',
    'Trạng thái VAT',
    'Tiền yêu cầu VAT',
    'Số hóa đơn',
    'Ghi chú',
    'Tên đơn hàng',
    'Trạng thái đơn'
  ];
  assert.deepEqual([...taxCore.TAX_ORDER_STATUS_19_HEADERS], expected19Headers);
  assert.deepEqual([...xlsxMod.TAX_TAB1_19_HEADERS], expected19Headers);
  assert.equal(expected19Headers.includes('Chi nhánh'), false, 'Tax Export MUST drop Chi nhánh');
  assert.equal(expected19Headers.includes('Ngày đặt'), false, 'Tax Export MUST drop Ngày đặt');

  // International detector precision (Singapore/Tokyo/Dubai true; Mỹ Khê / Lào Cai / Đà Nẵng false!)
  assert.equal(taxCore.isInternationalOrderForTax({ orderName: 'Tour Singapore 4N3Đ' }), true);
  assert.equal(taxCore.isInternationalOrderForTax({ orderName: 'Khách sạn Tokyo Bay' }), true);
  assert.equal(taxCore.isInternationalOrderForTax({ orderName: 'Tour Mỹ Bờ Tây 7N6Đ' }), true);
  assert.equal(taxCore.isInternationalOrderForTax({ orderName: 'Khách sạn Bãi biển Mỹ Khê Đà Nẵng' }), false, 'Mỹ Khê must NOT trigger international');
  assert.equal(taxCore.isInternationalOrderForTax({ orderName: 'Silk Path Sapa Lào Cai' }), false, 'Lào Cai must NOT trigger international');
  assert.equal(taxCore.isInternationalOrderForTax({ orderName: 'Regent Phú Quốc', guestRepName: 'Minh Anh' }), false);

  const report = taxCore.buildTaxReport4TabsPayload({
    periodLabel: '12/2026',
    orders: [
      {
        orderCode: 'TIMESTD0103',
        status: 'confirmed',
        branchCode: 'VPHN',
        bookedDate: '2026-12-02',
        salesName: 'Sales mẫu C',
        supplierCodeRef: 'SGP987',
        checkIn: '2027-01-05',
        checkOut: '2027-01-08',
        orderName: 'Singapore - Tour 4N3Đ',
        serviceType: 'tour',
        serviceSummary: 'Tour Singapore',
        guestRepName: 'Đại lý mẫu C',
        totalReceivable: 15000000,
        totalNet: 11000000,
        orderProfit: 4000000,
        actualPaid: 11000000,
        commission: 600000
      },
      {
        orderCode: 'TIMESBK0104',
        status: 'confirmed',
        branchCode: 'VPĐN',
        salesName: 'Sales mẫu D',
        supplierCodeRef: 'HCN67890',
        checkIn: '2026-12-31',
        checkOut: '2027-01-02',
        orderName: 'Sheraton - 2 phòng',
        serviceSummary: 'Sheraton Grand Đà Nẵng',
        roomSummary: 'Deluxe Ocean View',
        totalRooms: 2,
        guestRepName: 'Hà Anh',
        totalReceivable: 8000000,
        invoiceNumber: '0000123'
      },
      {
        orderCode: 'TIMESBK3726',
        status: 'cancelled',
        branchCode: 'VPĐN',
        salesName: 'Sales mẫu A',
        checkIn: '2026-12-31',
        checkOut: '2027-01-01',
        orderName: 'Regent Phú Quốc',
        serviceSummary: 'Regent Phú Quốc',
        roomSummary: 'Ocean Suite',
        totalRooms: 1,
        guestRepName: 'Khách mẫu E',
        totalReceivable: 6500000
      }
    ],
    invoiceRequests: [
      {
        requestId: 'VAT-TIMESTD0103',
        orderCode: 'TIMESTD0103',
        companyName: 'CÔNG TY CP MẪU C',
        taxCode: VALID_MST_1,
        requestedInvoiceAmount: 8000000,
        status: 'requested'
      },
      {
        requestId: 'VAT-TIMESBK0104',
        orderCode: 'TIMESBK0104',
        companyName: 'CÔNG TY TNHH MẪU D',
        taxCode: VALID_MST_1,
        requestedInvoiceAmount: 8000000,
        status: 'issued',
        invoiceNumber: '' // Tests fallback from order.invoiceNumber '0000123'
      },
      {
        requestId: 'VAT-TIMESBK3726',
        orderCode: 'TIMESBK3726',
        companyName: 'CÔNG TY ĐƠN HỦY',
        taxCode: VALID_MST_1,
        requestedInvoiceAmount: 6500000,
        status: 'requested' // Unissued on cancelled order -> stopped & excluded from output!
      }
    ],
    confirmedVouchers: [
      {
        orderCode: 'TIMESTD0103', voucherNo: 'PT-103', voucherType: 'PT', direction: 'IN',
        status: 'active', isVerified: true, amount: 8000000, fundAccountGroup: 'COMPANY_BANK',
        bankPayerName: 'CÔNG TY CP MẪU C'
      },
      {
        orderCode: 'TIMESBK0104', voucherNo: 'PT-104', voucherType: 'PT', direction: 'IN',
        status: 'active', isVerified: true, amount: 8000000, fundAccountGroup: 'COMPANY_BANK',
        bankPayerName: 'CÔNG TY TNHH MẪU D'
      }
    ]
  });

  // 0 forbidden keys in payload
  const allKeys = collectKeysDeep(report);
  for (const fk of FORBIDDEN_TAX_KEYS) {
    assert.equal(allKeys.has(fk), false, `Tax report leaked forbidden key: ${fk}`);
  }

  const rowIntl = report.tabs.orderStatusRows.find((r) => r.orderCode === 'TIMESTD0103');
  assert.equal(rowIntl.isInternational, true);
  assert.equal(rowIntl.orderDisplayName, 'NƯỚC NGOÀI - Singapore - Tour 4N3Đ');

  const rowIssued = report.tabs.orderStatusRows.find((r) => r.orderCode === 'TIMESBK0104');
  assert.equal(rowIssued.invoiceNumber, '0000123', 'Fallback from order.invoiceNumber');

  const rowCancel = report.tabs.orderStatusRows.find((r) => r.orderCode === 'TIMESBK3726');
  assert.equal(rowCancel.orderStatusLabelVi, 'Đã hủy');
  assert.equal(rowCancel.vatStatusLabel, 'Chưa yêu cầu\nDừng xuất');
  assert.equal(rowCancel.supplierCodeDisplay, 'Chờ CODE');

  // Tab 4 outputInvoiceRows excludes unissued cancelled TIMESBK3726
  assert.equal(report.tabs.outputInvoiceRows.some((r) => r.orderCode === 'TIMESBK3726'), false);
  assert.equal(report.tabs.outputInvoiceRows.find((r) => r.orderCode === 'TIMESBK0104').invoiceNumber, '0000123');

  // Build 4-tab XLSX & verify A3:S3 headers, Row 1/2, #174A3B, '@', burgundy international style & Tab 2 formulas
  const wbBytes = xlsxMod.buildTaxReport4TabsXlsx({
    periodLabel: '12/2026',
    orderStatusRows: report.tabs.orderStatusRows,
    inputInvoiceRows: [],
    outputInvoiceRows: report.tabs.outputInvoiceRows
  });
  const stylesXml = readZipEntryUtf8(wbBytes, 'xl/styles.xml');
  assert.ok(stylesXml.includes('FF174A3B'), 'Dark forest green #174A3B header fill');
  assert.ok(stylesXml.includes('formatCode="@"'), 'Text @ format defined for Số hóa đơn / MST');
  assert.ok(stylesXml.includes('FF9B1C31'), 'Bold burgundy font defined for NƯỚC NGOÀI');
  assert.ok(stylesXml.includes('[$-409]#,##0;-[$-409]#,##0;0'));

  const sheet1Xml = readZipEntryUtf8(wbBytes, 'xl/worksheets/sheet1.xml');
  assert.ok(sheet1Xml.includes('TIMES TRAVEL | TÌNH TRẠNG ĐƠN'));
  assert.ok(sheet1Xml.includes('Tháng 12/2026 (VND) · Bảng tình trạng đơn phục vụ theo dõi hóa đơn VAT'));
  assert.ok(sheet1Xml.includes('<autoFilter ref="A3:S6"/>'));
  assert.ok(sheet1Xml.includes('<mergeCell ref="A1:S1"/>'));
  assert.ok(sheet1Xml.includes('<mergeCell ref="A2:S2"/>'));
  assert.ok(sheet1Xml.includes('ySplit="3"'));
  expected19Headers.forEach((hdr, idx) => {
    const colLetter = String.fromCharCode(65 + idx);
    assert.ok(sheet1Xml.includes(`r="${colLetter}3"`) && sheet1Xml.includes(`>${hdr}<`), `Header ${colLetter}3 must be ${hdr}`);
  });
  assert.ok(sheet1Xml.includes('NƯỚC NGOÀI - Singapore - Tour 4N3Đ'));
  assert.ok(sheet1Xml.includes('0000123'));
  assert.ok(sheet1Xml.includes('Đã hủy'));
  assert.ok(sheet1Xml.includes('Chưa yêu cầu\nDừng xuất'));

  // Tab 2 summary formulas reference A:S columns (I, N, O, S)
  const sheet2Xml = readZipEntryUtf8(wbBytes, 'xl/worksheets/sheet2.xml');
  assert.ok(sheet2Xml.includes("COUNTIFS('Tình trạng đơn'!N4:N6,"));
  assert.ok(sheet2Xml.includes("SUMIFS('Tình trạng đơn'!I4:I6,'Tình trạng đơn'!N4:N6,"));
  assert.ok(sheet2Xml.includes("SUMIFS('Tình trạng đơn'!O4:O6,'Tình trạng đơn'!N4:N6,"));
  assert.ok(sheet2Xml.includes("'Tình trạng đơn'!S4:S6,\"&lt;&gt;Đã hủy\""));

  // Build 2-tab VAT Excel (Tình trạng đơn 19-col + CHI TIẾT XUẤT HÓA ĐƠN 13-col)
  const wb2Bytes = xlsxMod.buildVatExcel2TabsXlsx({
    periodLabel: '12/2026',
    orderStatusRows: report.tabs.orderStatusRows,
    detailRows: [{ stt: 1, orderCode: 'TIMESBK0104', companyName: 'CÔNG TY TNHH MẪU D', taxCode: VALID_MST_1, invoiceNumber: '0000123', totalAmount: 8000000 }]
  });
  const wb2Meta = readZipEntryUtf8(wb2Bytes, 'xl/workbook.xml');
  assert.ok(wb2Meta.includes('Tình trạng đơn') && wb2Meta.includes('CHI TIẾT XUẤT HÓA ĐƠN'));
  const wb2Sheet2 = readZipEntryUtf8(wb2Bytes, 'xl/worksheets/sheet2.xml');
  assert.ok(wb2Sheet2.includes('<autoFilter ref="A3:M4"/>'));
  assert.ok(wb2Sheet2.includes('0000123'));
});

// ============================================================================
// TC05: Item 10 — Buyer VAT Profile History & ADOS Sales VAT Support
// ============================================================================
test('v6.11.68 [TC05] Item 10: persists buyer VAT profile on EVERY successful VAT request (even unverified_manual), get_buyer_vat_history works for Sales/ADOS/KT without crmEnabledLive, ADOS requests VAT (cannot issue), UI auto-fill & multi-entity switch without copying amount/content', withDom(async (win, doc, host) => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await loadEsm('functions', 'api', 'ops-invoices.js');
  const invView = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = createMockPlatform();
  seedBaseUsers(db);

  db.setDoc('ops_customers/CUST_V68', {
    customerId: 'CUST_V68',
    name: 'Khách Doanh Nghiệp Lâu Năm',
    phone: '0905123456',
    savedInvoiceCompanies: []
  });
  db.setDoc('ops_orders/TIMESBK6801', {
    orderCode: 'TIMESBK6801',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPHN',
    customerId: 'CUST_V68',
    guestPhone: '0905123456',
    salesEmail: 'ados@timestravel.vn',
    salesName: 'ADOS Times Travel',
    guestRepName: 'Anh Hoàng',
    totalReceivable: 12000000
  });
  db.setDoc('ops_orders/TIMESBK6802', {
    orderCode: 'TIMESBK6802',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPHN',
    customerId: 'CUST_V68',
    guestPhone: '0905123456',
    salesEmail: 'ados@timestravel.vn',
    salesName: 'ADOS Times Travel',
    guestRepName: 'Anh Hoàng',
    totalReceivable: 7500000
  });

  // 5a. ADOS requests VAT with unverified_manual (NOT verified_gdt!) -> MUST persist into ops_customers.savedInvoiceCompanies[]!
  const adosReq1 = await callApi(invMod, db, '/api/ops-invoices', 'ados@timestravel.vn', {
    action: 'request_invoice',
    orderCode: 'TIMESBK6801',
    buyerType: 'business',
    taxCode: VALID_MST_1,
    companyName: 'CÔNG TY DU LỊCH HOÀNG LONG',
    companyAddress: '120 Hoàng Hoa Thám, Hà Nội',
    buyerEmail: 'ketoan@hoanglong.vn',
    requestedInvoiceAmount: 12000000,
    invoiceContent: 'Dịch vụ phòng đơn 6801 cũ',
    verificationStatus: 'unverified_manual'
  });
  assert.equal(adosReq1.status, 201, JSON.stringify(adosReq1.data));
  assert.equal(adosReq1.data.buyerVatHistorySaved, true);

  // Add second entity on 6802 so customer has 2 legal entities (most recent first!)
  const adosReq2 = await callApi(invMod, db, '/api/ops-invoices', 'ados@timestravel.vn', {
    action: 'request_invoice',
    orderCode: 'TIMESBK6802',
    buyerType: 'business',
    taxCode: VALID_MST_2,
    companyName: 'CHI NHÁNH HOÀNG LONG ĐÀ NẴNG',
    companyAddress: '88 Bạch Đằng, Đà Nẵng',
    buyerEmail: 'dn@hoanglong.vn',
    requestedInvoiceAmount: 7500000,
    invoiceContent: 'Dịch vụ phòng đơn 6802'
  });
  assert.equal(adosReq2.status, 201, JSON.stringify(adosReq2.data));

  const custAfter = db.getDoc('ops_customers/CUST_V68');
  assert.equal(custAfter.savedInvoiceCompanies.length, 2);
  assert.equal(custAfter.savedInvoiceCompanies[0].taxCode, VALID_MST_2, 'Most recent profile first');
  assert.equal(custAfter.savedInvoiceCompanies[1].taxCode, VALID_MST_1);

  // 5b. ADOS CANNOT issue VAT (403)
  const adosIssueBlocked = await callApi(invMod, db, '/api/ops-invoices', 'ados@timestravel.vn', {
    action: 'confirm_vat_issued',
    orderCode: 'TIMESBK6801'
  });
  assert.equal(adosIssueBlocked.status, 403);

  // 5c. get_buyer_vat_history works for ADOS, Sales, and KT when crmEnabledLive: false, and NEVER leaks amount or description
  for (const email of ['ados@timestravel.vn', 'sales1@timestravel.vn', 'ktthue@timestravel.vn']) {
    const hRes = await callApi(invMod, db, '/api/ops-invoices', email, {
      action: 'get_buyer_vat_history',
      customerId: 'CUST_V68'
    });
    assert.equal(hRes.status, 200, `${email} must access get_buyer_vat_history`);
    assert.equal(hRes.data.profiles.length, 2);
    assert.equal(hRes.data.profiles[0].taxCode, VALID_MST_2);
    assert.equal(hRes.data.profiles[0].requestedInvoiceAmount, undefined);
    assert.equal(hRes.data.profiles[0].invoiceContent, undefined);
    assert.equal(hRes.data.profiles[0].amount, undefined);
  }

  // 5d. OpsInvoiceView UI: ADOS excluded from accountant_payment (can request VAT, cannot issue),
  //     auto-fills most recent profile on new order 6803, shows multi-entity dropdown, NEVER copies amount/invoiceContent!
  const adosActor = {
    email: 'ados@timestravel.vn',
    staffRole: 'sales',
    accountingSubrole: 'accountant_payment',
    isPaymentAccountant: true,
    permissions: { col_BL: true, col_BX: true, canRequestVatInvoice: true }
  };
  assert.equal(invView.isInvoiceAccountant(adosActor), false, 'ADOS cannot issue VAT');

  const cleanup = await invView.renderOpsInvoiceView(host, {
    doc,
    actor: adosActor,
    client: {
      listVatQueues: async () => ({ ok: true, requestedQueue: [], companyBankUnrequestedQueue: [] }),
      listOrders: async () => ({
        ok: true,
        orders: [{ orderCode: 'TIMESBK6803', customerId: 'CUST_V68', guestRepName: 'Anh Hoàng', totalReceivable: 9900000 }]
      }),
      getOrderDetail: async () => ({
        ok: true,
        order: { orderCode: 'TIMESBK6803', customerId: 'CUST_V68', guestRepName: 'Anh Hoàng', totalReceivable: 9900000 },
        items: []
      }),
      getBuyerVatHistory: async () => ({
        ok: true,
        profiles: [
          {
            id: 'p2', buyerType: 'business', taxCode: VALID_MST_2,
            companyName: 'CHI NHÁNH HOÀNG LONG ĐÀ NẴNG', companyAddress: '88 Bạch Đằng, Đà Nẵng',
            buyerEmail: 'dn@hoanglong.vn', verificationStatus: 'unverified_manual', verifiedGdt: false
          },
          {
            id: 'p1', buyerType: 'business', taxCode: VALID_MST_1,
            companyName: 'CÔNG TY DU LỊCH HOÀNG LONG', companyAddress: '120 Hoàng Hoa Thám, Hà Nội',
            buyerEmail: 'ketoan@hoanglong.vn', verificationStatus: 'verified_gdt', verifiedGdt: true
          }
        ]
      })
    }
  }, { orderCode: 'TIMESBK6803' });
  await tick(60);

  // ADOS must NOT see the accountant_payment readonly strip and MUST see the form
  assert.equal(host.querySelector('[data-readonly-finance="true"]'), null, 'ADOS must not be treated as accountant_payment');
  assert.equal(host.querySelector('[data-field="taxCode"]').value, VALID_MST_2, 'Auto-filled most recent buyer profile MST');
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CHI NHÁNH HOÀNG LONG ĐÀ NẴNG');
  assert.equal(host.querySelector('[data-field="buyerEmail"]').value, 'dn@hoanglong.vn');
  // Current order totalReceivable (9.900.000) used, invoiceContent remains blank (NEVER copied from old order!)
  const amtField = host.querySelector('[data-field="requestedInvoiceAmount"]');
  assert.equal(amtField.value, '9.900.000', 'Amount stays from current order 6803, never copied from prior order');
  const contentField = host.querySelector('[data-field="invoiceContent"]');
  assert.equal(contentField.value, '', 'invoiceContent NEVER auto-copied from prior order');

  // Switch entity using multi-entity dropdown -> updates company/MST/address/email, preserves current amount & blank content
  const histSel = host.querySelector('[data-field="buyerVatHistory"]');
  assert.ok(histSel, 'Multi-entity buyer VAT history selector rendered for >= 2 profiles');
  histSel.value = '1';
  histSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(30);
  assert.equal(host.querySelector('[data-field="taxCode"]').value, VALID_MST_1);
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CÔNG TY DU LỊCH HOÀNG LONG');
  assert.equal(host.querySelector('[data-field="requestedInvoiceAmount"]').value, '9.900.000');
  assert.equal(host.querySelector('[data-field="invoiceContent"]').value, '');

  cleanup();
}));

// ============================================================================
// TC06: Hygiene — 0 Unicode Emoji & 0 External CDN across all owned files
// ============================================================================
test('v6.11.68 [TC06] Hygiene: 0 Unicode Emoji & 0 External CDN across all owned files', () => {
  const ownedFiles = [
    'functions/_lib/opsSchema.js',
    'functions/api/ops-reconcile.js',
    'functions/api/mb-vietqr-webhook.js',
    'functions/api/ops-orders.js',
    'functions/api/ops-invoices.js',
    'functions/_lib/opsTaxReportCore.js',
    'src/utils/OpsXlsxBuilder.js',
    'src/views/ops/OpsInvoiceView.js',
    'src/views/ops/OpsTaxQueueView.js',
    'tests/v61168_vat_19col_history.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readText(...rel.split('/'));
    assert.equal(STRICT_EMOJI_RE.test(src), false, `${rel} must contain 0 Unicode Emoji`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${rel} must contain 0 external CDN URLs`);
  }
});
