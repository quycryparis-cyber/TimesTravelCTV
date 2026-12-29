'use strict';

/**
 * Times Travel CTV v6.11.8 (Thẻ 28 — #9 & #8)
 * Comprehensive verification suite for:
 *   1. functions/api/tingee-payment.js: strict separation of ORDER_PENDING_PRICE vs ORDER_ALREADY_PAID
 *   2. src/utils/OpsVietQr.js: buildTransferCopyText [8.1], buildQrFooterLines [9.1],
 *      5-state machine, zero static QR when connected to opsClient, ClipboardItem Promise<Blob>,
 *      disable & clear QR on amount change, singleton modal switching orders
 *   3. 3 Ops UI call sites (OpsOrderDetailView, OpsEmailPreviewView, OpsQuickOrderView):
 *      preserve null / pricingStatus without coercing null -> 0 or mislabeling 0đ as already paid
 *   4. functions/api/tingee-webhook.js: loadOpsSystemConfig sync + Pilot E2E real HMAC-SHA512
 *      (Call 1 -> code '00' PT + +1 QR point + Sheet sync; Call 2 replay -> code '02' idempotent, 0 duplicates)
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const loadEsm = (...parts) => import(repoFileUrl(...parts));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createInMemoryFirestoreAndSheetsHarness(seedDocs = {}) {
  const store = new Map();
  for (const [k, v] of Object.entries(seedDocs)) {
    if (k === '__mockJwk') continue;
    store.set(k, JSON.parse(JSON.stringify(v)));
  }

  const tingeeApiCalls = [];
  const sheetAppendCalls = [];
  const sheetAddTabCalls = [];
  const existingSheetTabs = new Set(['ĐỐI SOÁT QR TINGEE']);

  function toFsVal(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsVal) } };
    if (typeof v === 'object') {
      const fields = {};
      for (const [k, fv] of Object.entries(v)) {
        if (fv !== undefined) fields[k] = toFsVal(fv);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  }

  function fromFsVal(node) {
    if (!node || typeof node !== 'object') return null;
    if ('nullValue' in node) return null;
    if ('booleanValue' in node) return Boolean(node.booleanValue);
    if ('integerValue' in node) return Number(node.integerValue);
    if ('doubleValue' in node) return Number(node.doubleValue);
    if ('stringValue' in node) return String(node.stringValue);
    if ('arrayValue' in node) return (node.arrayValue.values || []).map(fromFsVal);
    if ('mapValue' in node) {
      const out = {};
      for (const [k, fv] of Object.entries(node.mapValue.fields || {})) out[k] = fromFsVal(fv);
      return out;
    }
    return null;
  }

  function makeFsDoc(name, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = toFsVal(v);
    }
    return { name, fields, updateTime: '2026-12-27T06:00:00.000Z' };
  }

  function parseRelFromName(fullName) {
    const idx = String(fullName || '').indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  async function fetcher(url, opts = {}) {
    const u = String(url);
    const method = String(opts.method || 'GET').toUpperCase();

    if (u.includes('tingee.vn/v1/')) {
      const reqBody = opts.body ? JSON.parse(opts.body) : {};
      tingeeApiCalls.push({ url: u, headers: opts.headers || {}, body: reqBody });
      if (u.endsWith('/v1/generate-dynamic-qr')) {
        const billId = `QRD20261227_${tingeeApiCalls.length}_${reqBody.amount}`;
        return new Response(JSON.stringify({
          code: '00',
          message: 'Success',
          data: {
            billId,
            qrAccount: reqBody.vaAccountNumber || '9991995119999',
            referenceLabelCode: reqBody.purpose || reqBody.content,
            qrCode: `00020101021238570010A00000072701270006970422011399919951199990208QRIBFTTA53037045406${reqBody.amount}5802VN62150811${reqBody.purpose || 'TIMESBK2126'}6304ABCD`,
            qrCodeImage: '',
            expiresAt: '2026-12-28T12:00:00.000Z'
          }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ code: '00', message: 'OK', data: {} }), { status: 200 });
    }

    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [seedDocs.__mockJwk] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v6118', expires_in: 3600 }), { status: 200 });
    }

    if (u.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      if (method === 'GET' && u.includes('fields=sheets')) {
        return new Response(JSON.stringify({
          sheets: [...existingSheetTabs].map((title, idx) => ({ properties: { sheetId: idx + 1, title } }))
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (method === 'POST' && u.includes(':batchUpdate')) {
        const reqBody = JSON.parse(opts.body || '{}');
        sheetAddTabCalls.push(reqBody);
        for (const r of (reqBody.requests || [])) {
          if (r?.addSheet?.properties?.title) existingSheetTabs.add(r.addSheet.properties.title);
        }
        return new Response(JSON.stringify({ replies: [] }), { status: 200 });
      }
      if (method === 'PUT' && u.includes('/values/')) {
        return new Response(JSON.stringify({ updatedRange: "'ĐỐI SOÁT QR TINGEE'!A1:O1" }), { status: 200 });
      }
      if (method === 'POST' && u.includes(':append')) {
        const reqBody = JSON.parse(opts.body || '{}');
        sheetAppendCalls.push({ url: u, values: reqBody.values || [] });
        const rowNum = sheetAppendCalls.length + 1;
        return new Response(JSON.stringify({
          updates: { updatedRange: `'ĐỐI SOÁT QR TINGEE'!A${rowNum}:O${rowNum}` }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
    }

    if (u.includes('firestore.googleapis.com/v1/')) {
      if (u.includes(':beginTransaction')) {
        return new Response(JSON.stringify({ transaction: 'mock-tx-v6118' }), { status: 200 });
      }
      if (u.includes(':batchGet')) {
        const reqBody = JSON.parse(opts.body || '{}');
        const out = (reqBody.documents || []).map((dn) => {
          const rel = parseRelFromName(dn);
          if (store.has(rel)) return { found: makeFsDoc(dn, store.get(rel)) };
          return { missing: dn };
        });
        return new Response(JSON.stringify(out), { status: 200 });
      }
      if (u.includes(':commit')) {
        const reqBody = JSON.parse(opts.body || '{}');
        for (const w of (reqBody.writes || [])) {
          if (w.update) {
            const rel = parseRelFromName(w.update.name);
            const obj = {};
            for (const [k, fv] of Object.entries(w.update.fields || {})) obj[k] = fromFsVal(fv);
            if (w.updateMask?.fieldPaths?.length && store.has(rel)) {
              const merged = { ...store.get(rel) };
              for (const fp of w.updateMask.fieldPaths) merged[fp] = obj[fp];
              store.set(rel, merged);
            } else {
              store.set(rel, obj);
            }
          } else if (w.delete) {
            store.delete(parseRelFromName(w.delete));
          }
        }
        return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
      }
      if (u.includes(':rollback')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      const [docPathRaw, queryStr = ''] = (u.split('/documents/')[1] || '').split('?');
      const docPart = decodeURIComponent(docPathRaw || '');
      const segs = docPart.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = [];
        for (const [k, v] of store.entries()) {
          if (k.startsWith(`${col}/`)) {
            documents.push(makeFsDoc(`projects/timestravelctv/databases/(default)/documents/${k}`, v));
          }
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segs.length >= 2) {
        const rel = segs.join('/');
        if (!store.has(rel)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(makeFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, store.get(rel))), { status: 200 });
      }
      if (method === 'PATCH' && segs.length >= 2) {
        const rel = segs.join('/');
        const reqBody = JSON.parse(opts.body || '{}');
        const obj = {};
        for (const [k, fv] of Object.entries(reqBody.fields || {})) obj[k] = fromFsVal(fv);
        const mask = new URLSearchParams(queryStr).getAll('updateMask.fieldPaths');
        if (mask.length && store.has(rel)) {
          const merged = { ...store.get(rel) };
          for (const fp of mask) merged[fp] = obj[fp];
          store.set(rel, merged);
        } else {
          store.set(rel, obj);
        }
        return new Response(JSON.stringify(makeFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, store.get(rel))), { status: 200 });
      }
    }

    throw new Error(`Unexpected fetch in v6118 mock: ${method} ${u}`);
  }

  return { store, fetcher, tingeeApiCalls, sheetAppendCalls, sheetAddTabCalls };
}

function makeMockEnv(overrides = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'mock-v6118-kid', alg: 'RS256', use: 'sig' };
  const signJwt = (email, uid) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const header = b64u({ alg: 'RS256', typ: 'JWT', kid: 'mock-v6118-kid' });
    const payload = b64u({
      iss: 'https://securetoken.google.com/timestravelctv',
      aud: 'timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      email_verified: true,
      auth_time: nowSec - 60,
      iat: nowSec - 60,
      exp: nowSec + 3600
    });
    const sig = crypto.createSign('RSA-SHA256').update(`${header}.${payload}`).sign(privateKey).toString('base64url');
    return `${header}.${payload}.${sig}`;
  };
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_WEB_API_KEY: 'mock-web-api-key',
    FB_SA_CLIENT_EMAIL: 'mock@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TINGEE_CLIENT_ID_UAT: 'uat-client-v6118',
    TINGEE_SECRET_UAT: 'uat-secret-v6118-token',
    TINGEE_CLIENT_ID_LIVE: 'live-client-v6118',
    TINGEE_SECRET_LIVE: 'live-secret-v6118-token',
    RECONCILE_2027_SHEET_ID: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc',
    __mockJwk: pubJwk,
    __signJwt: signJwt,
    ...overrides
  };
}

test('v6.11.8 [1/6] tingee-payment.js: separates ORDER_PENDING_PRICE (PENDING_PRICE / null / 0đ unpaid) from ORDER_ALREADY_PAID and allows valid partial QR', async () => {
  const paymentApi = await loadEsm('functions', 'api', 'tingee-payment.js');
  const env = makeMockEnv();
  const nowMs = Date.UTC(2026, 11, 27, 6, 0, 0);

  const harness = createInMemoryFirestoreAndSheetsHarness({
    __mockJwk: env.__mockJwk,
    'ops_system_config/default': { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false },
    'portal_admins/sales1@timestravel.vn': {
      email: 'sales1@timestravel.vn',
      name: 'Sales Mot',
      staffRole: 'sales',
      staffId: 'NV001',
      active: true,
      canAccessOps: true
    },
    'ops_orders/TIMESBK2126A': {
      orderCode: 'TIMESBK2126A',
      dataEnv: 'pilot',
      status: 'confirmed',
      pricingStatus: 'PENDING_PRICE',
      totalReceivable: null,
      actualReceived: 0
    },
    'ops_orders/TIMESBK2126B': {
      orderCode: 'TIMESBK2126B',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: null,
      actualReceived: 0
    },
    'ops_orders/TIMESBK2126C': {
      orderCode: 'TIMESBK2126C',
      dataEnv: 'pilot',
      status: 'confirmed',
      pricingStatus: 'COMPLETE',
      totalReceivable: 0,
      actualReceived: 0
    },
    'ops_orders/TIMESBK2126PAID': {
      orderCode: 'TIMESBK2126PAID',
      dataEnv: 'pilot',
      status: 'confirmed',
      pricingStatus: 'COMPLETE',
      totalReceivable: 500000,
      actualReceived: 500000
    },
    'ops_orders/TIMESBK2126OK': {
      orderCode: 'TIMESBK2126OK',
      dataEnv: 'pilot',
      status: 'confirmed',
      pricingStatus: 'COMPLETE',
      totalReceivable: 500000,
      actualReceived: 0
    }
  });
  const salesTok = env.__signJwt('sales1@timestravel.vn', 'u-sales-1');

  async function callPayment(orderCode, amount) {
    const req = new Request('https://ctv.timestravel.vn/api/tingee-payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${salesTok}` },
      body: JSON.stringify({ action: 'create_dynamic_qr', orderCode, amount })
    });
    const res = await paymentApi.onRequestPost({ request: req, env, fetcher: harness.fetcher, nowMs });
    return { status: res.status, json: await res.json() };
  }

  // 1) pricingStatus === 'PENDING_PRICE' -> 400 ORDER_PENDING_PRICE
  const rA = await callPayment('TIMESBK2126A', 100000);
  assert.equal(rA.status, 400);
  assert.equal(rA.json.ok, false);
  assert.equal(rA.json.error, 'ORDER_PENDING_PRICE');
  assert.equal(
    rA.json.message,
    'Đơn TIMESBK2126A chưa có Tổng phải thu (Chờ giá bán / 0đ) — vui lòng cập nhật giá bán trước khi tạo mã QR động Tingee.'
  );

  // 2) totalReceivable === null -> 400 ORDER_PENDING_PRICE
  const rB = await callPayment('TIMESBK2126B', 100000);
  assert.equal(rB.status, 400);
  assert.equal(rB.json.error, 'ORDER_PENDING_PRICE');

  // 3) totalReceivable === 0 && actualReceived === 0 -> 400 ORDER_PENDING_PRICE (NEVER ORDER_ALREADY_PAID!)
  const rC = await callPayment('TIMESBK2126C', 100000);
  assert.equal(rC.status, 400);
  assert.equal(rC.json.error, 'ORDER_PENDING_PRICE');
  assert.ok(rC.json.message.includes('TIMESBK2126C'));

  // 4) totalReceivable: 500000, actualReceived: 500000 -> 400 ORDER_ALREADY_PAID
  const rPaid = await callPayment('TIMESBK2126PAID', 100000);
  assert.equal(rPaid.status, 400);
  assert.equal(rPaid.json.error, 'ORDER_ALREADY_PAID');

  // 5) totalReceivable: 500000, actualReceived: 0, amount: 100000 -> 200 ok
  const rOk = await callPayment('TIMESBK2126OK', 100000);
  assert.equal(rOk.status, 200);
  assert.equal(rOk.json.ok, true);
  assert.equal(rOk.json.amount, 100000);
  assert.equal(rOk.json.orderCode, 'TIMESBK2126OK');
  assert.equal(rOk.json.companyAccount.accountNumber, '9991995119999');
  assert.ok(rOk.json.qrCode.length > 20);
});

test('v6.11.8 [2/6] OpsVietQr.js: buildTransferCopyText matches exact [8.1] template & blocks invalid/0đ/pending/paid; buildQrFooterLines matches exact [9.1]', async () => {
  const qrMod = await loadEsm('src', 'utils', 'OpsVietQr.js');

  const expected81 = [
    'Em gửi anh/chị thông tin chuyển khoản của Times Travel ạ:',
    '',
    'Số tài khoản: 9991995119999',
    'Chủ tài khoản: CTY TNHH TIMES TRAVEL VIET NAM',
    'Ngân hàng: MB Bank – Chi nhánh Việt Trì',
    'Số tiền: 3.500.000đ',
    'Nội dung CK: TIMESBK2126',
    '',
    'Lưu ý: Booking không hoàn, không hủy.',
    '',
    'Đối với booking có yêu cầu xuất hóa đơn, anh/chị vui lòng liên hệ Sales trước khi đặt phòng và thanh toán để được hỗ trợ ạ.'
  ].join('\n');

  const okCopy = qrMod.buildTransferCopyText({
    orderCode: 'timesbk2126',
    amount: 3500000,
    remainingReceivable: 5000000
  });
  assert.equal(okCopy.ok, true);
  assert.equal(okCopy.text, expected81);

  // Blocked states
  assert.equal(qrMod.buildTransferCopyText({ orderCode: 'TIMESBK2126', amount: 0 }).error, 'INVALID_AMOUNT');
  assert.equal(qrMod.buildTransferCopyText({ orderCode: 'TIMESBK2126', amount: 100000, isPendingPrice: true }).error, 'ORDER_PENDING_PRICE');
  assert.equal(qrMod.buildTransferCopyText({ orderCode: 'TIMESBK2126', amount: 100000, isAlreadyPaid: true }).error, 'ORDER_ALREADY_PAID');
  assert.equal(qrMod.buildTransferCopyText({ orderCode: 'TIMESBK2126', amount: 100000, remainingReceivable: 0 }).error, 'ORDER_ALREADY_PAID');
  assert.equal(qrMod.buildTransferCopyText({ orderCode: 'TIMESBK2126', amount: 600000, remainingReceivable: 500000 }).error, 'AMOUNT_EXCEEDS_REMAINING');
  assert.equal(qrMod.buildTransferCopyText({ orderCode: 'PENDING_1', amount: 100000 }).error, 'ORDER_CODE_REQUIRED');
  assert.equal(
    qrMod.buildTransferCopyText({
      orderCode: 'TIMESBK2126',
      amount: 100000,
      bankAccount: { accountNumber: '11111111', fundAccountGroup: 'PL_ACCOUNT' }
    }).error,
    'NON_COMPANY_ACCOUNT_FORBIDDEN'
  );

  // [9.1 -> v6.11.53 M07.5] 2-line PNG footer: Amount|Memo + reminder (line3 === '', orderCode passed via dual-MIME text/plain)
  const lines = qrMod.buildQrFooterLines({ amount: 1500000, orderCode: 'timesbk2126' });
  assert.equal(lines.line1, 'Số tiền: 1.500.000đ | Nội dung CK: TIMESBK2126');
  assert.equal(lines.line2, 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.');
  assert.equal(lines.line3, '');
});

test('v6.11.8 [3/6] OpsVietQr.js: mountInlineOrderPaymentQr with opsClient NEVER draws static QR, copies PNG via globalThis.ClipboardItem + Promise<Blob>, clears/disables on amount change, and singleton modal replaces previous order', async () => {
  const qrMod = await loadEsm('src', 'utils', 'OpsVietQr.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  // Mock canvas 2D + toBlob cleanly in happy-dom
  const origCreateEl = doc.createElement.bind(doc);
  const drawnTexts = [];
  doc.createElement = (tagName) => {
    const el = origCreateEl(tagName);
    if (String(tagName).toLowerCase() === 'canvas') {
      el.getContext = () => ({
        fillStyle: '',
        font: '',
        textAlign: '',
        fillRect: () => {},
        fillText: (txt) => { drawnTexts.push(String(txt)); }
      });
      el.toBlob = (cb, type) => {
        cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type || 'image/png' }));
      };
      el.toDataURL = () => 'data:image/png;base64,iVBORw0KGgo=';
    }
    return el;
  };

  // Mock globalThis.ClipboardItem and navigator.clipboard
  const origClipboardItem = globalThis.ClipboardItem;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const clipWrites = [];
  const clipTextWrites = [];
  class MockClipboardItem {
    constructor(items) {
      this.items = items;
    }
  }
  globalThis.ClipboardItem = MockClipboardItem;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        write: async (arr) => {
          clipWrites.push(arr);
          for (const item of arr) {
            const p = item?.items?.['image/png'];
            assert.ok(p && typeof p.then === 'function', 'ClipboardItem must receive Promise<Blob> for iOS Safari sync activation');
            const blob = await p;
            assert.equal(blob.type, 'image/png');
            assert.ok(blob.size > 0);
            const tp = item?.items?.['text/plain'];
            assert.ok(tp && typeof tp.then === 'function', 'Dual-MIME ClipboardItem must include text/plain Promise<Blob>');
            const tBlob = await tp;
            assert.equal(tBlob.type, 'text/plain');
            assert.equal(await tBlob.text(), 'TIMESBK2126');
          }
        },
        writeText: async (txt) => { clipTextWrites.push(txt); }
      }
    }
  });

  try {
    const createCalls = [];
    const mockOpsClient = {
      createTingeeDynamicQr: async (args) => {
        createCalls.push(args);
        const built = qrMod.buildVietQrPayload({
          dataEnv: 'live',
          bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
          amount: args.amount,
          orderCode: args.orderCode,
          allowOverRemaining: true
        });
        return {
          ok: true,
          paymentIntentId: `intent_${createCalls.length}`,
          billId: `QRD_TEST_${createCalls.length}`,
          amount: args.amount,
          memo: args.orderCode,
          qrCode: built.qrPayload,
          qrCodeImage: '',
          tingeeEnv: 'uat',
          simulatedUat: true,
          status: 'PENDING_PAYMENT',
          statusLabel: 'Chờ thanh toán',
          companyAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT
        };
      }
    };

    // 1) Pending price / 0đ unpaid order -> BLOCKED_PENDING_PRICE, 0 static QR
    const hostPending = doc.createElement('div');
    doc.body.appendChild(hostPending);
    const pendingCtrl = qrMod.mountInlineOrderPaymentQr({
      container: hostPending,
      order: { orderCode: 'TIMESBK2126', pricingStatus: '', totalReceivable: 0, actualReceived: 0, remainingReceivable: 0 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc
    });
    assert.equal(pendingCtrl.root.dataset.qrState, 'BLOCKED_PENDING_PRICE');
    assert.equal(hostPending.querySelector('svg'), null);
    assert.equal(hostPending.querySelector('[data-qr-already-paid-blocked="1"]'), null);
    assert.ok(hostPending.querySelector('[data-qr-pending-price-blocked="1"]'));
    pendingCtrl.destroy();

    // 2) Valid unpaid order -> initially READY_NO_QR, 0 static <svg>, copyQr disabled, copyMemo enabled
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const ctrl = qrMod.mountInlineOrderPaymentQr({
      container: host,
      order: { orderCode: 'TIMESBK2126', pricingStatus: 'COMPLETE', totalReceivable: 5000000, actualReceived: 0, remainingReceivable: 5000000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc
    });
    assert.equal(ctrl.root.dataset.qrState, 'READY_NO_QR');
    assert.equal(host.querySelector('svg'), null, 'MUST NOT auto-render static SVG QR when opsClient exists');
    const copyQrBtn = host.querySelector('[data-qr-copy-image="1"]');
    const copyMemoBtn = host.querySelector('[data-qr-copy-memo="1"]');
    const createBtn = host.querySelector('[data-tingee-create-dynamic-qr="1"]');
    const amtInput = host.querySelector('[data-qr-amount-input="1"]');
    assert.equal(copyQrBtn.disabled, true);
    assert.equal(copyMemoBtn.disabled, false);

    // Click copy transfer text before QR creation -> copies exact [8.1] text for 5.000.000đ
    copyMemoBtn.click();
    await sleep(30);
    assert.equal(clipTextWrites.length, 1);
    assert.ok(clipTextWrites[0].includes('Số tiền: 5.000.000đ'));
    assert.ok(clipTextWrites[0].includes('Nội dung CK: TIMESBK2126'));

    // Click create dynamic QR -> transitions to QR_ACTIVE, enables Sao chép QR CODE
    createBtn.click();
    await sleep(40);
    assert.equal(createCalls.length, 1);
    assert.equal(ctrl.root.dataset.qrState, 'QR_ACTIVE');
    assert.ok(host.querySelector('svg'), 'Dynamic QR SVG rendered after API success');
    assert.equal(copyQrBtn.disabled, false);
    assert.ok(host.querySelector('[data-qr-info-line="1"]').textContent.includes('Số tiền: 5.000.000đ | Nội dung CK: TIMESBK2126'));
    assert.ok(host.querySelector('[data-qr-info-line="1"]').textContent.includes('Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.'));

    // Click Sao chép QR CODE -> writes dual-MIME Promise<Blob> via globalThis.ClipboardItem + draws strictly 2 lines on PNG canvas (v6.11.53 M07.5)
    drawnTexts.length = 0;
    copyQrBtn.click();
    await sleep(40);
    assert.equal(clipWrites.length, 1);
    assert.ok(clipWrites[0][0] instanceof MockClipboardItem);
    assert.deepEqual(drawnTexts, [
      'Số tiền: 5.000.000đ | Nội dung CK: TIMESBK2126',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.'
    ]);

    // Change amount -> immediately clears QR, goes back to READY_NO_QR, disables Sao chép QR CODE
    amtInput.value = '2000000';
    amtInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(20);
    assert.equal(ctrl.root.dataset.qrState, 'READY_NO_QR');
    assert.equal(host.querySelector('svg'), null, 'Stale QR cleared immediately on amount change');
    assert.equal(copyQrBtn.disabled, true, 'Sao chép QR CODE disabled until new QR is generated');
    ctrl.destroy();

    // 3) Singleton modal guard: opening Order B removes Order A modal cleanly
    const mA = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK_ORDER_A', totalReceivable: 2000000, actualReceived: 0, remainingReceivable: 2000000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc
    });
    assert.equal(doc.querySelectorAll('[data-tt-ops-qr-modal-backdrop="1"]').length, 1);
    assert.ok(doc.querySelector('[data-tt-ops-qr-modal-backdrop="1"]').textContent.includes('TIMESBK_ORDER_A'));

    const mB = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK_ORDER_B', totalReceivable: 3000000, actualReceived: 0, remainingReceivable: 3000000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc
    });
    const modals = doc.querySelectorAll('[data-tt-ops-qr-modal-backdrop="1"]');
    assert.equal(modals.length, 1, 'Singleton modal must never stack Order A + Order B');
    assert.equal(modals[0].textContent.includes('TIMESBK_ORDER_A'), false);
    assert.equal(modals[0].textContent.includes('TIMESBK_ORDER_B'), true);
    mA.close();
    mB.close();
  } finally {
    globalThis.ClipboardItem = origClipboardItem;
    if (origNavigatorDesc) Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    await win.happyDOM.close();
  }
});

test('v6.11.8 [4/6] OpsOrderDetailView.js & OpsEmailPreviewView.js & OpsQuickOrderView.js: preserve pricingStatus & null/0đ without mislabeling already paid', async () => {
  const detailMod = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const emailMod = await loadEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  try {
    // 1) OpsOrderDetailView with totalReceivable: 0, actualReceived: 0 (TIMESBK2126 scenario)
    const detailHost = doc.createElement('div');
    doc.body.appendChild(detailHost);
    const detailOrderZero = {
      orderCode: 'TIMESBK2126',
      dataEnv: 'live',
      status: 'confirmed',
      pricingStatus: 'COMPLETE',
      totalReceivable: 0,
      actualReceived: 0,
      remainingReceivable: 0,
      guestRepName: 'Khach Test',
      salesEmail: 'sales1@timestravel.vn',
      salesName: 'Sales Mot'
    };
    const disposeDetail = detailMod.renderOpsOrderDetailView(detailHost, {
      doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canAccessOps: true },
      bootstrap: { config: { activeDataEnv: 'live' }, actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' } },
      client: {
        getOrderDetail: async () => ({ order: detailOrderZero, items: [{ itemId: 'item_01', serviceType: 'hotel', supplierName: 'KS Test', itemStatus: 'confirmed' }] }),
        listOrderComments: async () => ({ comments: [], unreadCount: 0 }),
        listSuppliers: async () => ({ suppliers: [] })
      },
      onToast: () => {},
      navigate: () => {},
      onOpenFinanceDrawer: () => {},
      onOpenEmailPreview: () => {}
    }, { orderCode: 'TIMESBK2126' });
    await sleep(80);

    const remEl = detailHost.querySelector('[data-ops-remaining-receivable="true"]');
    const qrBtn = detailHost.querySelector('[data-action="open-payment-qr"]');
    assert.ok(remEl, 'remaining receivable display exists');
    assert.equal(remEl.textContent.trim(), 'Chờ bổ sung giá', '0đ unpaid order must display Chờ bổ sung giá, never settled 0đ');
    assert.equal(remEl.classList.contains('is-settled'), false, '0đ unpaid order must NOT have is-settled class');
    assert.ok(qrBtn && qrBtn.disabled === true, 'QR button must be disabled when totalReceivable <= 0');
    assert.equal(qrBtn.title.includes('Đơn đã thu đủ tiền'), false, 'QR tooltip must NOT falsely say Đơn đã thu đủ tiền');
    disposeDetail();

    // 2) OpsEmailPreviewView with Quick Order inline QR on PENDING_PRICE (totalReceivable: null)
    const emailHost = doc.createElement('div');
    doc.body.appendChild(emailHost);
    const disposeEmail = emailMod.renderOpsEmailPreviewView(emailHost, {
      doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canAccessOps: true },
      bootstrap: { config: { activeDataEnv: 'live', gmailSendMode: 'preview_only' } },
      client: {
        previewBookingEmail: async () => ({
          preview: {
            subject: 'KS Test | TIMESBK2126',
            bodyText: 'Dear Team,\n- Mã nội bộ: TIMESBK2126',
            to: 'ks@example.com',
            itemStatus: 'draft_unsent',
            dataEnv: 'live',
            cc: []
          }
        }),
        getOrderDetail: async () => ({
          order: { orderCode: 'TIMESBK2126', pricingStatus: 'PENDING_PRICE', totalReceivable: null, actualReceived: 0 },
          items: [{ itemId: 'item_01', supplierName: 'KS Test' }]
        }),
        createTingeeDynamicQr: async () => ({ ok: true })
      },
      onToast: () => {},
      onOpenOrderDetail: () => {},
      navigate: () => {}
    }, {
      orderCode: 'TIMESBK2126',
      itemId: 'item_01',
      items: [{ itemId: 'item_01', supplierName: 'KS Test' }],
      fromQuickOrder: true,
      pricingStatus: 'PENDING_PRICE',
      totalReceivable: null,
      remainingReceivable: 0
    });
    await sleep(80);
    const qrBlock = emailHost.querySelector('[data-qr-block="order-payment-qr"]');
    assert.ok(qrBlock, 'inline QR block mounted');
    assert.equal(qrBlock.dataset.qrState, 'BLOCKED_PENDING_PRICE', 'Email preview must pass null/PENDING_PRICE verbatim to OpsVietQr');
    assert.equal(emailHost.querySelector('[data-qr-already-paid-blocked="1"]'), null);
    disposeEmail();

    // 3) Static contract verify OpsQuickOrderView passes pricingStatus & preserves null totalReceivable
    const quickSrc = fs.readFileSync(resolveRepo('src/views/ops/OpsQuickOrderView.js'), 'utf8');
    assert.ok(quickSrc.includes('svIsPendingPrice'));
    assert.ok(quickSrc.includes("pricingStatus: sv.pricingStatus || (rawTotal === null ? 'PENDING_PRICE' : '')"));
    assert.ok(quickSrc.includes('pricingStatus: linkedPricingStatus'));
    assert.ok(quickSrc.includes('pricingStatus: savedPricingStatus'));
  } finally {
    await win.happyDOM.close();
  }
});

test('v6.11.8 [5/6] tingee-webhook.js: uses loadOpsSystemConfig (sync with commit 562a3a9) and keeps safe fallback when system config is empty', async () => {
  const webhookSrc = fs.readFileSync(resolveRepo('functions/api/tingee-webhook.js'), 'utf8');
  assert.match(webhookSrc, /import\s*\{[\s\S]*loadOpsSystemConfig[\s\S]*\}\s*from\s*'\.\.\/_lib\/opsFirestore\.js'/);
  assert.ok(webhookSrc.includes('loadOpsSystemConfig(env, saToken, fetcher)'));

  const client = await loadEsm('functions', '_lib', 'tingeeClient.js');
  const webhook = await loadEsm('functions', 'api', 'tingee-webhook.js');
  const env = makeMockEnv();
  const nowMs = Date.UTC(2026, 11, 27, 6, 0, 0);

  // Empty ops_system_config/default -> safe fallback tingeeAutoReceiptLiveEnabled = false -> 503 for Live non-acceptance
  const emptyHarness = createInMemoryFirestoreAndSheetsHarness({});
  const payload = {
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_EMPTY_CFG_001',
    amount: 500000,
    content: 'TIMESBK9999',
    dataEnv: 'live'
  };
  const rawBody = JSON.stringify(payload);
  const hdrs = await client.buildTingeeAuthHeaders('live-client-v6118', 'live-secret-v6118-token', rawBody, nowMs);
  const res = await webhook.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', { method: 'POST', headers: hdrs, body: rawBody }),
    env,
    fetcher: emptyHarness.fetcher,
    nowMs
  });
  assert.equal(res.status, 503);
  const json = await res.json();
  assert.equal(json.error, 'TINGEE_AUTO_RECEIPT_LIVE_OFF');
});

test('v6.11.8 [6/6] tingee-webhook.js Pilot E2E: real HMAC-SHA512 -> Call 1 code 00 (PT + +1 QR point + Sheet sync), Call 2 replay code 02 (idempotent, 0 duplicate PT/point/Sheet/audit)', async () => {
  const client = await loadEsm('functions', '_lib', 'tingeeClient.js');
  const webhook = await loadEsm('functions', 'api', 'tingee-webhook.js');
  const env = makeMockEnv();
  const nowMs = Date.UTC(2026, 11, 27, 6, 30, 0);

  const harness = createInMemoryFirestoreAndSheetsHarness({
    'ops_system_config/default': {
      activeDataEnv: 'live',
      tingeeAutoReceiptLiveEnabled: false,
      financeLiveConfig: { voucherPrefixPt: 'PT', tingeeAutoReceiptLiveEnabled: false }
    },
    'ops_orders/TIMESBK_PILOT_2126': {
      orderCode: 'TIMESBK_PILOT_2126',
      rootOrderCode: 'TIMESBK_PILOT_2126',
      dataEnv: 'pilot',
      status: 'confirmed',
      pricingStatus: 'COMPLETE',
      totalReceivable: 1000000,
      actualReceived: 0,
      customerRefundPaid: 0,
      remainingReceivable: 1000000,
      dynamicQrReceivedTotal: 0,
      salesEmail: 'sales1@timestravel.vn',
      salesName: 'Nguyen Van Sales',
      salesStaffId: 'NV001',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPDN'
    },
    'ops_qr_webhook_events/TINGEE_INTENT__PILOT_INT_1': {
      recordType: 'TINGEE_QR_INTENT',
      paymentIntentId: 'PILOT_INT_1',
      dataEnv: 'pilot',
      orderCode: 'TIMESBK_PILOT_2126',
      billId: 'QRD_PILOT_E2E_01',
      qrAccount: 'VQRQ_PILOT_01',
      amount: 1000000,
      expiresAt: '2026-12-28T12:00:00.000Z',
      status: 'PENDING_PAYMENT'
    }
  });

  const webhookPayload = {
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: 'VQRQ_PILOT_01',
    transactionCode: 'FT_PILOT_E2E_001',
    amount: 1000000,
    content: 'TIMESBK_PILOT_2126',
    billId: 'QRD_PILOT_E2E_01',
    transactionDate: '20261227133000'
  };

  async function fireSignedWebhook() {
    const rawBody = JSON.stringify(webhookPayload);
    // Even with Live Tingee clientId, matchedIntentDataEnv === 'pilot' safely routes to pilot!
    const hdrs = await client.buildTingeeAuthHeaders('live-client-v6118', 'live-secret-v6118-token', rawBody, nowMs);
    const req = new Request('https://ctv.timestravel.vn/api/tingee-webhook', {
      method: 'POST',
      headers: hdrs,
      body: rawBody
    });
    const res = await webhook.onRequestPost({ request: req, env, fetcher: harness.fetcher, nowMs });
    return { status: res.status, json: await res.json() };
  }

  // Call 1: exact match -> code '00', auto PT, +1 QR point, Sheet synced
  const call1 = await fireSignedWebhook();
  assert.equal(call1.status, 200);
  assert.equal(call1.json.ok, true);
  assert.equal(call1.json.code, '00');
  assert.equal(call1.json.dataEnv, 'pilot', 'Must safely route to pilot via matchedIntentDataEnv');
  assert.equal(call1.json.idempotent, false);
  assert.equal(call1.json.autoIssuedPt, true);
  assert.match(call1.json.voucherNo, /^PT\d+$/);
  assert.equal(call1.json.qrPointAwarded, true);
  assert.equal(call1.json.sheetSync.ok, true);
  assert.equal(harness.sheetAppendCalls.length, 1);

  const ptDocsAfter1 = [...harness.store.keys()].filter((k) => k.startsWith('ops_vouchers_cash/'));
  const auditDocsAfter1 = [...harness.store.keys()].filter((k) => k.startsWith('ops_audit_logs/'));
  const ledgerDocsAfter1 = [...harness.store.keys()].filter((k) => k.startsWith('ops_sales_points_ledger/'));
  assert.equal(ptDocsAfter1.length, 1);
  assert.equal(ledgerDocsAfter1.length, 1);
  assert.equal(harness.store.get('ops_sales_points_summary/NV001').qrPaidPoints, 1);
  assert.equal(harness.store.get('ops_orders/TIMESBK_PILOT_2126').actualReceived, 1000000);
  assert.equal(harness.store.get('ops_orders/TIMESBK_PILOT_2126').remainingReceivable, 0);
  assert.equal(harness.store.get('ops_qr_webhook_events/TINGEE_INTENT__PILOT_INT_1').status, 'PAID');

  // Call 2: exact replay -> code '02', idempotent: true, qrPointAwarded: false, 0 duplicate PT/point/Sheet/audit
  const call2 = await fireSignedWebhook();
  assert.equal(call2.status, 200);
  assert.equal(call2.json.ok, true);
  assert.equal(call2.json.code, '02');
  assert.equal(call2.json.idempotent, true);
  assert.equal(call2.json.qrPointAwarded, false);
  assert.equal(call2.json.sheetSync.skipped, true);

  assert.equal(harness.sheetAppendCalls.length, 1, '0 duplicate Google Sheet row on replay');
  assert.equal([...harness.store.keys()].filter((k) => k.startsWith('ops_vouchers_cash/')).length, ptDocsAfter1.length, '0 duplicate PT voucher on replay');
  assert.equal([...harness.store.keys()].filter((k) => k.startsWith('ops_sales_points_ledger/')).length, ledgerDocsAfter1.length, '0 duplicate QR point ledger on replay');
  assert.equal([...harness.store.keys()].filter((k) => k.startsWith('ops_audit_logs/')).length, auditDocsAfter1.length, '0 duplicate audit log on replay');
  assert.equal(harness.store.get('ops_sales_points_summary/NV001').qrPaidPoints, 1, 'QR points remain strictly 1');
  assert.equal(harness.store.get('ops_orders/TIMESBK_PILOT_2126').actualReceived, 1000000, 'Order actualReceived never double-counted');
});
