'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6823-golive') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6823-golive');

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false, iat = Math.floor(Date.now() / 1000) - 5 }) {
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    pem,
    { kid }
  );
}

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    OPS_OAUTH_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    ...extra
  };
}

function makeReq(url, jwt, body) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const calls = [];
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-22T06:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6823-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const names = Array.isArray(payload.documents) ? payload.documents : [];
      const rows = names.map((fullName) => {
        const rel = fullName.split('/documents/')[1] || '';
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.split('/documents/')[1] || '';
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          docs.set(rel, parsed);
        } else if (w.delete) {
          const rel = w.delete.split('/documents/')[1] || '';
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2026-12-22T06:00:01Z' })) }), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const after = decodeURIComponent(url.split('/documents/')[1].split('?')[0]);
      const parts = after.split('/').filter(Boolean);
      if (method === 'GET' && parts.length === 1) {
        const prefix = `${parts[0]}/`;
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET' && parts.length >= 2) {
        if (!docs.has(after)) return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
      if (method === 'PATCH' && parts.length >= 2) {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc({ name: `projects/timestravelctv/databases/(default)/documents/${after}`, fields: body.fields || {} });
        const prev = docs.get(after) || {};
        docs.set(after, { ...prev, ...parsed });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNHANDLED_URL', url }), { status: 500 });
  }

  return { docs, calls, setDoc, getDoc, fetcher };
}

function seedBaseUsers(plat) {
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Linh',
    role: 'super_admin',
    staffRole: 'founder',
    active: true
  });
  plat.setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn',
    name: 'Lan Anh',
    role: 'accountant',
    staffRole: 'ops_accountant',
    active: true,
    permissions: { ops_access: true }
  });
  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales 1',
    role: 'sales',
    staffRole: 'sales',
    active: true,
    permissions: { ops_access: true }
  });
}

test('v6.8.23 [TC01] ops-config set_kill_switches: Founder-only toggle, 403 for Accountant/Sales, liveAccessPolicy exposed', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const configMod = await importEsm('functions', 'api', 'ops-config.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'live',
    gmailSendMode: 'live',
    counterMode: 'live_locked',
    financeLiveConfig: { voucherPrefixPt: 'PT', voucherPrefixPc: 'PC', vatMethod: 'margin_included' }
  });

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-sales1', email: 'sales1@timestravel.vn', role: 'sales' });

  // Accountant cannot toggle kill switches (403 FOUNDER_ONLY_KILL_SWITCH)
  const rAcc = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', accJwt, {
      action: 'set_kill_switches',
      killSwitchFinanceWrite: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rAcc.status, 403);
  const jAcc = await rAcc.json();
  assert.equal(jAcc.error, 'FOUNDER_ONLY_KILL_SWITCH');

  // Accountant cannot sneak kill switch into save_finance_live_config either
  const rAccSneak = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', accJwt, {
      action: 'save_finance_live_config',
      financeLiveConfig: { killSwitchFinanceWrite: true, voucherPrefixPt: 'PT' }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rAccSneak.status, 403);

  // Sales cannot toggle kill switches
  const rSales = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', salesJwt, {
      action: 'set_kill_switches',
      killSwitchRealEmailSend: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSales.status, 403);

  // Founder turns ON killSwitchFinanceWrite while keeping killSwitchRealEmailSend OFF
  const rOn = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, {
      action: 'set_kill_switches',
      killSwitchFinanceWrite: true,
      killSwitchReason: 'Doi soat cuoi thang'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rOn.status, 200);
  const jOn = await rOn.json();
  assert.equal(jOn.ok, true);
  assert.equal(jOn.killSwitches.killSwitchFinanceWrite, true);
  assert.equal(jOn.killSwitches.killSwitchRealEmailSend, false);
  assert.equal(jOn.killSwitches.killSwitchReason, 'Doi soat cuoi thang');
  assert.equal(jOn.liveAccessPolicy.allAuthorizedSalesAllowed, true);
  assert.equal(jOn.liveAccessPolicy.salesPilotCapDisabledOnLive, true);
  assert.equal(jOn.liveAccessPolicy.separateCommissionToggleRemoved, true);
  assert.equal(jOn.liveAccessPolicy.vatIncludedInSalePrice, true);

  // get_config & golive_status return killSwitches + liveAccessPolicy
  const rGet = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, { action: 'get_config' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rGet.status, 200);
  const jGet = await rGet.json();
  assert.equal(jGet.killSwitches.killSwitchFinanceWrite, true);
  assert.equal(jGet.separateCommissionToggleRemoved, true);

  const rGl = await configMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-config', founderJwt, { action: 'golive_status' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rGl.status, 200);
  const jGl = await rGl.json();
  assert.equal(jGl.killSwitches.killSwitchFinanceWrite, true);
  assert.equal(jGl.liveAccessPolicy.allAuthorizedSalesAllowed, true);
});

test('v6.8.23 [TC02] ops-vouchers & ops-reconcile enforce 423 killSwitchFinanceWrite, allow reads, preserve Founder 403 RBAC', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'preview_only',
    killSwitchFinanceWrite: true,
    killSwitchRealEmailSend: false,
    killSwitchReason: 'Tam khoa ghi thu chi'
  });

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  // Accountant write to ops-vouchers -> 423 FOUNDER_KILL_SWITCH_FINANCE_WRITE
  const rVWrite = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucher: { voucherType: 'PT', amount: 2000000 }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rVWrite.status, 423);
  const jVWrite = await rVWrite.json();
  assert.equal(jVWrite.error, 'FOUNDER_KILL_SWITCH_FINANCE_WRITE');

  // Accountant read on ops-vouchers (list) -> STILL 200
  const rVRead = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, { action: 'list' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rVRead.status, 200);

  // Founder write on ops-vouchers -> STILL 403 ACCOUNTANT_ONLY_MUTATION
  const rFounderV = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', founderJwt, {
      action: 'create',
      voucher: { voucherType: 'PT', amount: 2000000 }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rFounderV.status, 403);
  const jFounderV = await rFounderV.json();
  assert.equal(jFounderV.error, 'ACCOUNTANT_ONLY_MUTATION');

  // Accountant write on ops-reconcile -> 423 FOUNDER_KILL_SWITCH_FINANCE_WRITE
  const rRecWrite = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'allocate',
      txId: 'GD0001',
      allocations: []
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRecWrite.status, 423);
  const jRecWrite = await rRecWrite.json();
  assert.equal(jRecWrite.error, 'FOUNDER_KILL_SWITCH_FINANCE_WRITE');

  // Accountant read on ops-reconcile -> STILL 200
  const rRecRead = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, { action: 'list_transactions' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRecRead.status, 200);
});

test('v6.8.23 [TC03] ops-email enforces 423 killSwitchRealEmailSend on live send while allowing preview_booking_email', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'live',
    gmailSendMode: 'live',
    killSwitchFinanceWrite: false,
    killSwitchRealEmailSend: true,
    killSwitchReason: 'Tam khoa gui thu that'
  });
  plat.setDoc('ops_orders/TIMESBK9001', {
    orderCode: 'TIMESBK9001',
    dataEnv: 'live',
    status: 'new',
    guestRepName: 'Nguyen Van A',
    salesEmail: 'sales1@timestravel.vn',
    totalReceivable: 5000000,
    actualReceived: 0,
    itemIds: ['item_1']
  });
  plat.setDoc('ops_order_items/item_1', {
    orderCode: 'TIMESBK9001',
    itemId: 'item_1',
    dataEnv: 'live',
    serviceType: 'hotel',
    supplierCode: 'NCC-000001',
    supplierName: 'Shilla Monogram',
    supplierEmail: 'booking@shilla.example.com',
    checkIn: '2026-12-25',
    checkOut: '2026-12-27',
    itemStatus: 'draft'
  });

  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-sales1', email: 'sales1@timestravel.vn', role: 'sales' });

  // Preview still succeeds (200)
  const rPrev = await emailMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-email', salesJwt, {
      action: 'preview_booking_email',
      orderCode: 'TIMESBK9001',
      itemId: 'item_1',
      toEmail: 'booking@shilla.example.com'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPrev.status, 200);

  // Real send blocked with 423 FOUNDER_KILL_SWITCH_REAL_EMAIL
  const rSend = await emailMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-email', salesJwt, {
      action: 'send_item_email',
      orderCode: 'TIMESBK9001',
      itemId: 'item_1',
      to: 'booking@shilla.example.com'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSend.status, 423);
  const jSend = await rSend.json();
  assert.equal(jSend.error, 'FOUNDER_KILL_SWITCH_REAL_EMAIL');
  assert.equal(plat.calls.some((c) => c.url.includes('gmail.googleapis.com')), false, 'Must never call Gmail API when kill-switch is ON');
});

test('v6.8.23 [TC04] Contract L1 approve_pending_receipt: HOLD_PENDING (missing order / overpaid), ISSUE_RECEIPT, then REOPEN_EXISTING (0 duplicate PT)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'preview_only',
    killSwitchFinanceWrite: false,
    killSwitchRealEmailSend: false
  });
  plat.setDoc('ops_orders/TIMESBK8001', {
    orderCode: 'TIMESBK8001',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khach L1',
    salesEmail: 'sales1@timestravel.vn',
    totalReceivable: 3000000,
    actualReceived: 0,
    remainingReceivable: 3000000,
    itemIds: []
  });
  plat.setDoc('ops_vouchers_cash/PTC0001', {
    voucherNo: 'PTC0001',
    voucherType: 'PTC',
    status: 'pending',
    dataEnv: 'pilot',
    amount: 4500000,
    remainingAmount: 4500000,
    bankAccount: 'TCB-001',
    bankTxRef: 'FT261222001',
    txDate: '2026-12-22',
    orderCode: ''
  });
  plat.setDoc('ops_vouchers_cash/PTC0002', {
    voucherNo: 'PTC0002',
    voucherType: 'PTC',
    status: 'pending',
    dataEnv: 'pilot',
    amount: 3000000,
    remainingAmount: 3000000,
    bankAccount: 'TCB-001',
    bankTxRef: 'FT261222002',
    txDate: '2026-12-22',
    orderCode: 'TIMESBK8001'
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  // 1) Missing orderCode -> HOLD_PENDING, no PT created
  const rMissing = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'confirm_pending_receipt',
      voucherNo: 'PTC0001'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rMissing.status, 200);
  const jMissing = await rMissing.json();
  assert.equal(jMissing.holdPending, true);
  assert.equal(jMissing.action, 'HOLD_PENDING');
  assert.equal(jMissing.receiptVoucher, null);

  // 2) Overpaid (4.5M > 3M remaining) -> HOLD_PENDING, no PT created
  const rOver = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'confirm_pending_receipt',
      voucherNo: 'PTC0001',
      orderCode: 'TIMESBK8001'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rOver.status, 200);
  const jOver = await rOver.json();
  assert.equal(jOver.holdPending, true);
  assert.equal(jOver.evaluation.reason, 'OVERPAID_OR_MISMATCH');
  assert.equal(jOver.receiptVoucher, null);

  // 3) Exact match (3M == 3M) -> ISSUE_RECEIPT
  const rIssue = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'confirm_pending_receipt',
      voucherNo: 'PTC0002',
      orderCode: 'TIMESBK8001'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rIssue.status, 200);
  const jIssue = await rIssue.json();
  assert.equal(jIssue.reopenedExisting, false);
  assert.equal(jIssue.holdPending, false);
  assert.equal(jIssue.action, 'ISSUE_RECEIPT');
  assert.ok(jIssue.receiptVoucher?.voucherNo);
  assert.ok(jIssue.reconcileIdemKey.startsWith('rec_'));

  // 4) Re-confirm same PTC0002 -> REOPEN_EXISTING (returns same voucherNo, 0 duplicate PT!)
  const rReopen = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'confirm_pending_receipt',
      voucherNo: 'PTC0002',
      orderCode: 'TIMESBK8001'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rReopen.status, 200);
  const jReopen = await rReopen.json();
  assert.equal(jReopen.reopenedExisting, true);
  assert.equal(jReopen.action, 'REOPEN_EXISTING');
  assert.equal(jReopen.voucherNo, jIssue.receiptVoucher.voucherNo);
});

test('v6.8.23 [TC05] Static UI & Zero-Emoji checks across OpsGoLiveSettingsView, OpsReconcileView, OpsFinanceDrawer', () => {
  const glSrc = read('src/views/ops/OpsGoLiveSettingsView.js');
  const recSrc = read('src/views/ops/OpsReconcileView.js');
  const drwSrc = read('src/views/ops/OpsFinanceDrawer.js');

  // Founder kill-switch card & Go-Live policy notes present in OpsGoLiveSettingsView
  assert.ok(glSrc.includes('Phanh khẩn cấp Founder (Kill-Switch)'));
  assert.ok(glSrc.includes('Tạm khóa ghi thu/chi'));
  assert.ok(glSrc.includes('Tạm khóa gửi thư thật'));
  assert.ok(glSrc.includes('Mở toàn bộ Sales đang có quyền khi bật Live'));
  assert.ok(glSrc.includes('2 mẫu A4 Phiếu thu / Phiếu chi đang chờ đối chiếu'));
  assert.ok(glSrc.includes('VAT đã bao gồm trong giá bán'));

  // 3-step Pending Receipt workflow present in OpsReconcileView & OpsFinanceDrawer
  assert.ok(recSrc.includes('1. Chọn/tìm mã đơn'));
  assert.ok(recSrc.includes('2. Xem phân bổ, chênh lệch và còn phải thu'));
  assert.ok(recSrc.includes('3. Xác nhận & lập phiếu'));
  assert.ok(drwSrc.includes('1. Chọn/tìm mã đơn'));
  assert.ok(drwSrc.includes('2. Xem phân bổ, chênh lệch và còn phải thu'));
  assert.ok(drwSrc.includes('3. Xác nhận & lập phiếu'));

  // Zero Emoji across all 7 owned files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const rel of [
    'functions/api/ops-config.js',
    'functions/api/ops-vouchers.js',
    'functions/api/ops-email.js',
    'functions/api/ops-reconcile.js',
    'src/views/ops/OpsGoLiveSettingsView.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsFinanceDrawer.js'
  ]) {
    const content = read(rel);
    assert.equal(emojiRe.test(content), false, `Zero-Emoji violation in ${rel}`);
  }
});
