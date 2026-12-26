'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const ROOT = path.resolve(__dirname, '..');

function importEsm(...relParts) {
  return import(pathToFileURL(path.join(ROOT, ...relParts)).href);
}

function makeRsa(kid = 'kid-e2e') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { privateKey: pem, pubJwk, kid };
}

function mintJwt(privateKey, payload) {
  const b64u = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
  const h = b64u({ alg: 'RS256', typ: 'JWT', kid: 'kid-e2e' });
  const p = b64u(payload);
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

function encodeFsVal(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return { integerValue: String(v) };
    return { doubleValue: v };
  }
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeFsVal) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = encodeFsVal(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

function decodeFsVal(v) {
  if (!v || typeof v !== 'object') return undefined;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) return Array.isArray(v.arrayValue?.values) ? v.arrayValue.values.map(decodeFsVal) : [];
  if ('mapValue' in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue?.fields || {})) out[k] = decodeFsVal(val);
    return out;
  }
  return undefined;
}

function toFsDoc(projectId, docPath, data, updateTime = '2026-12-26T09:00:00Z') {
  const fields = {};
  for (const [k, val] of Object.entries(data || {})) {
    if (val !== undefined) fields[k] = encodeFsVal(val);
  }
  return {
    name: `projects/${projectId}/databases/(default)/documents/${docPath}`,
    fields,
    updateTime
  };
}

function fromFsDoc(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) out[k] = decodeFsVal(v);
  return out;
}

function makeMockPlatform(projectId, rsaPublicPem) {
  const docs = new Map();
  let rev = 1;
  const setDoc = (docPath, data) => {
    rev += 1;
    docs.set(docPath, {
      data: JSON.parse(JSON.stringify(data)),
      updateTime: `2026-12-26T09:00:${String(rev % 60).padStart(2, '0')}.${String(rev).padStart(3, '0')}Z`
    });
  };
  const getDoc = (docPath) => docs.get(docPath)?.data || null;

  const prefix = `projects/${projectId}/databases/(default)/documents/`;
  const fetcher = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    const jsonRes = (body, status = 200) => new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });

    if (u.includes('oauth2.googleapis.com/token')) {
      return jsonRes({ access_token: 'mock-sa-token', expires_in: 3600 });
    }
    if (u.includes('jwk') || u.includes('robot/v1/metadata')) {
      return jsonRes({ keys: [rsaPublicPem] });
    }
    if (u.endsWith(':beginTransaction')) {
      return jsonRes({ transaction: `tx-${rev++}` });
    }
    if (u.endsWith(':rollback')) {
      return jsonRes({});
    }
    if (u.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const results = (body.documents || []).map((fullName) => {
        const rel = fullName.startsWith(prefix) ? fullName.slice(prefix.length) : fullName;
        const hit = docs.get(rel);
        if (!hit) return { missing: fullName };
        return { found: toFsDoc(projectId, rel, hit.data, hit.updateTime) };
      });
      return jsonRes(results);
    }
    if (u.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const next = fromFsDoc(w.update);
          setDoc(rel, next);
        } else if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return jsonRes({ writeResults: (body.writes || []).map(() => ({ updateTime: new Date().toISOString() })) });
    }
    if (u.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const collId = body.structuredQuery?.from?.[0]?.collectionId || '';
      const out = [];
      for (const [k, v] of docs.entries()) {
        const [c] = k.split('/');
        if (c !== collId) continue;
        out.push({ document: toFsDoc(projectId, k, v.data, v.updateTime) });
      }
      return jsonRes(out.length ? out : [{ readTime: new Date().toISOString() }]);
    }

    const docPrefix = `https://firestore.googleapis.com/v1/${prefix}`;
    if (u.startsWith(docPrefix)) {
      const cleanPath = decodeURIComponent(u.slice(docPrefix.length).split('?')[0]);
      const parts = cleanPath.split('/').filter(Boolean);
      if (method === 'GET' && parts.length === 1) {
        const coll = parts[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          const [c] = k.split('/');
          if (c === coll) documents.push(toFsDoc(projectId, k, v.data, v.updateTime));
        }
        return jsonRes({ documents });
      }
      if (method === 'GET' && parts.length >= 2) {
        const hit = docs.get(cleanPath);
        if (!hit) return jsonRes({ error: { code: 404, message: 'NOT_FOUND' } }, 404);
        return jsonRes(toFsDoc(projectId, cleanPath, hit.data, hit.updateTime));
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const next = fromFsDoc(body);
        setDoc(cleanPath, next);
        return jsonRes(toFsDoc(projectId, cleanPath, next));
      }
      if (method === 'DELETE') {
        docs.delete(cleanPath);
        return jsonRes({});
      }
    }
    return jsonRes({ error: `Unhandled mock URL ${method} ${u}` }, 500);
  };

  return { docs, setDoc, getDoc, fetcher };
}

async function withDom(url, fn) {
  const win = new Window({ url });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    navigator: globalThis.navigator
  };
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Node = win.Node;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true });
  const host = win.document.createElement('div');
  host.id = 'tt-ops-root';
  win.document.body.appendChild(host);
  try {
    return await fn({ win, doc: win.document, host });
  } finally {
    globalThis.window = prev.window;
    globalThis.document = prev.document;
    globalThis.HTMLElement = prev.HTMLElement;
    globalThis.Node = prev.Node;
    globalThis.Event = prev.Event;
    globalThis.CustomEvent = prev.CustomEvent;
    Object.defineProperty(globalThis, 'navigator', { value: prev.navigator, configurable: true });
    win.close();
  }
}

const settle = (ms = 35) => new Promise((r) => setTimeout(r, ms));

test('v6.10.9 E2E FE<->BE Real Wiring (Live & Pilot): handleConfirmCancel -> ops_loyalty_board -> OpsLoyaltyView -> review_voucher_refund + OpsOrderDetailView', async () => {
  const { pubJwk, privateKey } = makeRsa();
  const projectId = 'timestravelctv';
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const loyaltyMod = await importEsm('functions', 'api', 'loyalty-ledger.js');
  const opsLoyUi = await importEsm('src', 'views', 'ops', 'OpsLoyaltyView.js');
  const opsOrderUi = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  for (const dataEnv of ['pilot', 'live']) {
    edgeAuth.clearEdgeAuthCachesForTest();
    const plat = makeMockPlatform(projectId, pubJwk);
    const nowSec = Math.floor(Date.now() / 1000);
    const founderEmail = 'book.timestravel@gmail.com';
    const founderJwt = mintJwt(privateKey, {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid-founder',
      email: founderEmail,
      email_verified: true,
      iat: nowSec - 60,
      exp: nowSec + 3600
    });
    const env = {
      FIREBASE_PROJECT_ID: projectId,
      FB_PROJECT_ID: projectId,
      FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
      FB_SA_PRIVATE_KEY: privateKey,
      SESSION_HMAC_SECRET: 'v6109-e2e-wiring-secret',
      ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
    };
    plat.setDoc('ops_system_config/default', { activeDataEnv: dataEnv, killSwitchFinanceWrite: false });

    const orderCode = dataEnv === 'pilot' ? 'TIMESBK27P1' : 'TIMESBK27L1';
    const voucherCode = dataEnv === 'pilot' ? 'BDAY2027-CP01' : 'BDAY2027-CL01';

    plat.setDoc('portal_admins/book.timestravel@gmail.com', {
      email: founderEmail,
      role: 'super_admin',
      staffId: 'NV001',
      active: true
    });
    plat.setDoc('ops_staff_profiles/NV001', {
      staffId: 'NV001',
      email: founderEmail,
      fullName: 'Mai Khánh Linh',
      role: 'founder',
      status: 'active',
      active: true
    });
    plat.setDoc('portal_ctv_accounts/ctv_e2e_1', {
      uid: 'ctv_e2e_1',
      ctvShortCode: 'C0099',
      fullName: 'CTV E2E Test',
      phone: '0909123456',
      assignedSalesEmail: founderEmail,
      status: 'approved'
    });
    // Voucher stored at raw code (exactly how loyalty-ledger.js creates vouchers in both Pilot & Live!)
    plat.setDoc(`ctv_vouchers/${voucherCode}`, {
      voucherCode,
      ctvUid: 'ctv_e2e_1',
      ctvShortCode: 'C0099',
      ctvName: 'CTV E2E Test',
      sourceType: 'BIRTHDAY',
      valueVnd: 100000,
      minOrderVnd: 1000000,
      status: 'USED',
      usedOrderCode: orderCode,
      expiresAt: '2027-12-31T23:59:59Z',
      dataEnv
    });
    plat.setDoc(`ops_orders/${orderCode}`, {
      orderCode,
      dataEnv,
      status: 'pending_cancel',
      cancelState: 'pending_approval',
      ctvUid: 'ctv_e2e_1',
      ctvShortCode: 'C0099',
      ctvName: 'CTV E2E Test',
      salesEmail: founderEmail,
      ctvVoucherCode: voucherCode,
      ctvVoucherValueVnd: 100000,
      ctvVoucherStatus: 'USED',
      totalReceivable: 3000000,
      actualReceived: 0,
      checkIn: '2027-02-10',
      checkOut: '2027-02-12',
      bookedDate: '2027-01-15'
    });

    const callOrders = async (payload) => {
      const req = new Request('https://ctv.timestravel.vn/api/ops-orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://ctv.timestravel.vn',
          Authorization: `Bearer ${founderJwt}`
        },
        body: JSON.stringify(payload)
      });
      const res = await ordersMod.onRequestPost({ request: req, env, fetcher: plat.fetcher });
      return { status: res.status, data: await res.json() };
    };

    const callLoyalty = async (payload) => {
      const req = new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://ctv.timestravel.vn',
          Authorization: `Bearer ${founderJwt}`
        },
        body: JSON.stringify(payload)
      });
      const res = await loyaltyMod.onRequestPost({ request: req, env, fetcher: plat.fetcher });
      return { status: res.status, data: await res.json() };
    };

    // Step 1: Real handleConfirmCancel in ops-orders.js transitions raw-ID voucher atomically (BOTH Pilot & Live!)
    const cancelRes = await callOrders({
      action: 'confirm_cancel',
      orderCode,
      dataEnv,
      reason: 'Khách đổi lịch bay đột xuất'
    });
    assert.equal(cancelRes.status, 200, `[${dataEnv}] confirm_cancel must succeed`);
    assert.equal(cancelRes.data.voucherRefundTransition?.transitioned, true, `[${dataEnv}] voucher must transition`);
    assert.equal(plat.getDoc(`ctv_vouchers/${voucherCode}`)?.status, 'PENDING_REFUND_REVIEW');
    assert.equal(plat.getDoc(`ops_orders/${orderCode}`)?.ctvVoucherStatus, 'PENDING_REFUND_REVIEW');
    assert.equal(plat.getDoc(`ops_orders/${orderCode}`)?.voucherRefundReviewStatus, 'PENDING_REFUND_REVIEW');

    // Step 2: Real ops_loyalty_board in loyalty-ledger.js surfaces pendingRefundVouchers & permissions.canReviewVoucherRefund
    const boardRes = await callLoyalty({ action: 'ops_loyalty_board', dataEnv });
    assert.equal(boardRes.status, 200, `[${dataEnv}] ops_loyalty_board must return 200`);
    assert.equal(boardRes.data.permissions?.canReviewVoucherRefund, true);
    assert.ok(
      boardRes.data.pendingRefundVouchers.some((v) => v.voucherCode === voucherCode && v.orderCode === orderCode),
      `[${dataEnv}] ops_loyalty_board must include pendingRefundVouchers row`
    );
    const boardOrder = boardRes.data.orders.find((o) => o.orderCode === orderCode);
    assert.equal(boardOrder?.ctvVoucherStatus, 'PENDING_REFUND_REVIEW');

    // Step 3: Real OpsOrderDetailView renders PENDING_REFUND_REVIEW badge directly from saved order doc
    await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
      const savedOrd = plat.getDoc(`ops_orders/${orderCode}`);
      const h = await opsOrderUi.renderOpsOrderDetailView(host, {
        doc,
        dataEnv,
        actor: { staffId: 'NV001', email: founderEmail, staffRole: 'founder', isFounder: true },
        client: {
          getOrderDetail: async () => ({ ok: true, order: savedOrd, items: [], vouchers: [], comments: [] }),
          listOrderComments: async () => ({ ok: true, comments: [] }),
          listSuppliers: async () => ({ ok: true, suppliers: [] }),
          listStaff: async () => ({ ok: true, staff: [] })
        },
        onToast: () => {},
        navigate: () => {}
      }, { orderCode });
      await settle(50);
      assert.ok(
        host.querySelector('[data-voucher-refund-status="PENDING_REFUND_REVIEW"]'),
        `[${dataEnv}] OpsOrderDetailView must show PENDING_REFUND_REVIEW badge from real order doc`
      );
      h?.destroy?.();
    });

    // Step 4: Real OpsLoyaltyView renders queue from real ops_loyalty_board and invokes REAL review_voucher_refund (200 OK!)
    await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
      let lastReviewStatus = 0;
      let lastReviewBody = null;
      const h = await opsLoyUi.renderOpsLoyaltyView(host, {
        doc,
        dataEnv,
        actor: { staffId: 'NV001', email: founderEmail, staffRole: 'founder', isFounder: true, isSuperAdmin: true },
        client: {
          getOpsLoyaltyBoard: async (params) => {
            const out = await callLoyalty({ action: 'ops_loyalty_board', ...(params || {}), dataEnv });
            if (out.status >= 400) throw new Error(out.data?.message || out.data?.error || `HTTP ${out.status}`);
            return out.data;
          },
          _request: async (_url, init) => {
            const body = typeof init?.body === 'string' ? JSON.parse(init.body) : (init?.body || {});
            const out = await callLoyalty(body);
            if (body?.action === 'review_voucher_refund') {
              lastReviewStatus = out.status;
              lastReviewBody = out.data;
            }
            if (out.status >= 400) throw new Error(out.data?.message || out.data?.error || `HTTP ${out.status}`);
            return out.data;
          }
        },
        onToast: () => {}
      }, { tab: 'orders' });
      await settle(50);

      const actionBtn = host.querySelector(`button[data-loy-action="review_voucher_refund"][data-voucher-code="${voucherCode}"]`);
      assert.ok(actionBtn, `[${dataEnv}] OpsLoyaltyView must render review_voucher_refund button from real board`);
      actionBtn.click();
      await settle(25);

      const modal = doc.querySelector('.ops-loy-modal');
      assert.ok(modal);
      modal.querySelector('[data-field="refundReason"]').value = 'Khách đổi ngày, Founder duyệt hoàn lại mã';
      modal.querySelector('button.ops-loy-btn.is-primary').click();
      await settle(60);

      assert.equal(lastReviewStatus, 200, `[${dataEnv}] REAL review_voucher_refund must return 200 OK (not 400/404!)`);
      assert.equal(lastReviewBody?.ok, true);
      assert.equal(lastReviewBody?.decision, 'APPROVE_RETURN_VOUCHER');
      assert.equal(lastReviewBody?.nextStatus, 'AVAILABLE');
      assert.equal(lastReviewBody?.refundCashVnd, 0);
      assert.equal(plat.getDoc(`ctv_vouchers/${voucherCode}`)?.status, 'AVAILABLE');
      assert.equal(plat.getDoc(`ops_orders/${orderCode}`)?.ctvVoucherStatus, 'AVAILABLE');
      assert.equal(plat.getDoc(`ops_orders/${orderCode}`)?.voucherRefundReviewStatus, 'REFUNDED');
      assert.equal(
        host.querySelector('[data-ops-pending-voucher-refunds]'),
        null,
        `[${dataEnv}] Pending refund queue card must clear after review + loadBoard()`
      );
      h.destroy();
    });
  }
});
