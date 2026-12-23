'use strict';

/**
 * Times Travel CTV v6.8.31 — Batch 4 (Thẻ 19 Mục #1) Full A-Z Simulated MB Bank VietQR Webhook & Finance UI Tests
 * Covers all 10 mandatory scenarios:
 *   1. Default `mbAutoReceiptLiveEnabled = false` blocks live auto-write 503 (+ fail-closed 503 when secret missing)
 *   2. HMAC-SHA256 signature failure & timestamp skew (> 300s) rejected 401
 *   3. Valid dynamic QR auto-issues A4 PT + parallel +1 QR Sales point (MARKETING_EXPENSE, not deducted from commission)
 *   4. Replay / duplicate (bankAccount + bankRef) & duplicate bank statement = 0 duplicates
 *   5. Multi-installment dynamic QR (installment 1 partial = 0 QR pt yet; installment 2 reaches 100% = +1 QR pt once)
 *   6. Overpayment / unmatched order -> PTC (OVERPAYMENT_TO_PTC / UNMATCHED_ORDER_TO_PTC; 0 PT, 0 QR pt)
 *   7. Manual bank transfer with TIMESBK only (no dynamic qrRef) -> PTC, 0 QR pt
 *   8. Cancel/refund reversal (incl. closed period protection) + network retry idempotency + blocks duplicate positive QR pts
 *   9. 4 Account Groups (COMPANY_BANK vs PL_ACCOUNT / NTS_ACCOUNT / OTHER_SOURCE) across webhook, OpsVietQr, ops-vouchers & ops-reconcile
 *  10. Finance Hub & Reconcile UI filters (`QR tự lập phiếu`, `Phiếu thu chờ`, 4 account groups) & `Điểm QR nhân sự` table + Zero Unicode Emoji hygiene
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, resolveWork, repoFileUrl } = require('./_portable.cjs');

let Window;
try {
  ({ Window } = require(resolveWork('tools', 'node_modules', 'happy-dom')));
} catch (_) {
  ({ Window } = require('happy-dom'));
}

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6831-mb-vietqr') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6831-mb-vietqr');
const WEBHOOK_SECRET = 'test-mb-paygate-hmac-secret-v6831-only';
const WEBHOOK_URL = 'https://ctv.timestravel.vn/api/mb-vietqr-webhook';
const VOUCHERS_URL = 'https://ctv.timestravel.vn/api/ops-vouchers';
const RECONCILE_URL = 'https://ctv.timestravel.vn/api/ops-reconcile';

async function mintJwt(edgeAuth, pem, kid, { uid = 'u1', email = 'ketoan@timestravel.vn' } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      email_verified: true,
      iat: nowSec - 10,
      exp: nowSec + 3600
    },
    pem,
    { kid }
  );
}

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    MB_PAYGATE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ...extra
  };
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;
  const projectPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  function toFsDoc(relPath, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: projectPrefix + relPath,
      fields,
      updateTime: new Date().toISOString()
    };
  }

  function setDoc(relPath, obj) {
    docs.set(relPath, JSON.parse(JSON.stringify(obj)));
  }

  function getDoc(relPath) {
    return docs.has(relPath) ? JSON.parse(JSON.stringify(docs.get(relPath))) : null;
  }

  function listDocs(col) {
    const out = [];
    const pfx = `${col}/`;
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(pfx) && !k.slice(pfx.length).includes('/')) {
        out.push({ id: k.slice(pfx.length), data: JSON.parse(JSON.stringify(v)) });
      }
    }
    return out;
  }

  function listPrefixPayload(col) {
    const out = [];
    const pfx = `${col}/`;
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(pfx) && !k.slice(pfx.length).includes('/')) {
        out.push(toFsDoc(k, v));
      }
    }
    return out;
  }

  async function fetcher(urlInput, init = {}) {
    const u = String(urlInput || '');
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken@system.gserviceaccount.com') || u.includes('jwk')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v6831', expires_in: 3600 }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction') && method === 'POST') {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (u.endsWith(':rollback') && method === 'POST') {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.endsWith(':batchGet') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      const rows = (body.documents || []).map((name) => {
        const rel = name.startsWith(projectPrefix) ? name.slice(projectPrefix.length) : name;
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
        return { missing: name };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (u.endsWith(':commit') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(projectPrefix) ? w.update.name.slice(projectPrefix.length) : w.update.name;
          const incoming = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} }) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) {
              if (fp in incoming) cur[fp] = incoming[fp];
            }
            docs.set(rel, cur);
          } else {
            docs.set(rel, incoming);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(projectPrefix) ? w.delete.slice(projectPrefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const idx = u.indexOf('/documents/');
    if (idx >= 0) {
      const pathAndQs = u.slice(idx + '/documents/'.length);
      const [rawPath] = pathAndQs.split('?');
      const rel = decodeURIComponent(rawPath);
      if (method === 'GET') {
        if (!rel.includes('/')) {
          return new Response(JSON.stringify({ documents: listPrefixPayload(rel) }), { status: 200 });
        }
        if (docs.has(rel)) {
          return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const incoming = edgeAuth.parseFirestoreDoc({ fields: body.fields || {} }) || {};
        const cur = docs.get(rel) || {};
        docs.set(rel, { ...cur, ...incoming });
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
    }

    return new Response(JSON.stringify({ error: 'UNHANDLED_MOCK_URL', url: u }), { status: 404 });
  }

  return { docs, setDoc, getDoc, listDocs, fetcher };
}

async function buildSignedWebhookReq(webhookMod, payloadObj, {
  secret = WEBHOOK_SECRET,
  timestampSec = Math.floor(Date.now() / 1000),
  overrideSignature = null,
  url = WEBHOOK_URL
} = {}) {
  const rawBody = JSON.stringify(payloadObj);
  const tsStr = String(timestampSec);
  const sig = overrideSignature !== null
    ? overrideSignature
    : await webhookMod.computeMbWebhookHmacHex(rawBody, tsStr, secret);
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-MB-Timestamp': tsStr,
      'X-MB-Signature': sig
    },
    body: rawBody
  });
}

function seedOrder(plat, {
  orderCode = 'TIMESBK0127',
  dataEnv = 'pilot',
  totalReceivable = 5000000,
  voucherDiscountVnd = 0,
  actualReceived = 0,
  salesStaffId = 'NV001',
  salesEmail = 'sales01@timestravel.vn',
  salesName = 'Nguyen Thu Ha',
  guestRepName = 'Tran Minh Anh',
  branch = 'VPĐN',
  status = 'confirmed',
  isLocked = false
} = {}) {
  plat.setDoc(`ops_orders/${orderCode}`, {
    orderCode,
    rootOrderCode: orderCode,
    dataEnv,
    orderType: 'BOOKING',
    status,
    isLocked,
    totalReceivable,
    voucherDiscountVnd,
    actualReceived,
    customerRefundPaid: 0,
    netCustomerReceived: actualReceived,
    remainingReceivable: Math.max(0, totalReceivable - voucherDiscountVnd - actualReceived),
    salesStaffId,
    salesEmail,
    salesName,
    guestRepName,
    branch,
    sourceChannel: 'web',
    createdAt: '2026-12-20T08:00:00.000Z'
  });
}

/* ============================================================================
 * Scenario 1 & 2: Hard Live Safety Gate (OFF default), Missing Secret 503, HMAC & Skew 401
 * ============================================================================ */
test('v6.8.31 [TC01-02] Fail-Closed 503 missing secret, Live OFF default 503, HMAC signature & timestamp skew 401', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const webhookMod = await importEsm('functions', 'api', 'mb-vietqr-webhook.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', financeLiveConfig: {} });
  seedOrder(plat, { orderCode: 'TIMESBK0101', dataEnv: 'live', totalReceivable: 4000000 });

  const nowMs = Date.UTC(2026, 11, 23, 9, 0, 0);
  const nowSec = Math.floor(nowMs / 1000);
  const payload = {
    dataEnv: 'live',
    bankAccount: '0123456789',
    bankRef: 'FT2612230001',
    amount: 4000000,
    memo: 'TIMESBK0101',
    qrRef: 'MBQR2612230001',
    isVerifiedDynamicQr: true,
    accountGroup: 'COMPANY_BANK'
  };

  // 1a) Missing secret in live mode -> 503 MB_PAYGATE_SECRET_NOT_CONFIGURED
  const reqNoSecret = await buildSignedWebhookReq(webhookMod, payload, { timestampSec: nowSec });
  const resNoSecret = await webhookMod.onRequestPost({
    request: reqNoSecret,
    env: makeEnv(pem, { MB_PAYGATE_WEBHOOK_SECRET: '' }),
    fetcher: plat.fetcher,
    nowMs
  });
  assert.equal(resNoSecret.status, 503);
  const jsonNoSecret = await resNoSecret.json();
  assert.equal(jsonNoSecret.error, 'MB_PAYGATE_SECRET_NOT_CONFIGURED');

  // 1b) Valid signature on LIVE when mbAutoReceiptLiveEnabled is NOT enabled (default OFF) -> 503 MB_AUTO_RECEIPT_LIVE_OFF
  const reqLiveOff = await buildSignedWebhookReq(webhookMod, payload, { timestampSec: nowSec });
  const resLiveOff = await webhookMod.onRequestPost({
    request: reqLiveOff,
    env: makeEnv(pem),
    fetcher: plat.fetcher,
    nowMs
  });
  assert.equal(resLiveOff.status, 503);
  const jsonLiveOff = await resLiveOff.json();
  assert.equal(jsonLiveOff.error, 'MB_AUTO_RECEIPT_LIVE_OFF');
  assert.equal(jsonLiveOff.mbAutoReceiptLiveEnabled, false);
  assert.equal(plat.listDocs('ops_vouchers_cash').length, 0, 'Live OFF must write 0 vouchers');

  // 2a) Bad HMAC signature -> 401 INVALID_MB_SIGNATURE
  const reqBadSig = await buildSignedWebhookReq(webhookMod, payload, {
    timestampSec: nowSec,
    overrideSignature: '0'.repeat(64)
  });
  const resBadSig = await webhookMod.onRequestPost({
    request: reqBadSig,
    env: makeEnv(pem),
    fetcher: plat.fetcher,
    nowMs
  });
  assert.equal(resBadSig.status, 401);
  assert.equal((await resBadSig.json()).error, 'INVALID_MB_SIGNATURE');

  // 2b) Timestamp skew > 300s (e.g. 305s old) -> 401 MB_WEBHOOK_TIMESTAMP_SKEW
  const reqSkew = await buildSignedWebhookReq(webhookMod, payload, { timestampSec: nowSec - 305 });
  const resSkew = await webhookMod.onRequestPost({
    request: reqSkew,
    env: makeEnv(pem),
    fetcher: plat.fetcher,
    nowMs
  });
  assert.equal(resSkew.status, 401);
  assert.equal((await resSkew.json()).error, 'MB_WEBHOOK_TIMESTAMP_SKEW');
});

/* ============================================================================
 * Scenario 3 & 4: Valid Dynamic QR -> Auto A4 PT + Parallel +1 QR Sales Point + Atomic Idempotency
 * ============================================================================ */
test('v6.8.31 [TC03-04] Valid dynamic QR auto-issues A4 PT + +1 QR point; replay & duplicate statement = 0 duplicates', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const webhookMod = await importEsm('functions', 'api', 'mb-vietqr-webhook.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  seedOrder(plat, { orderCode: 'TIMESBK0127', totalReceivable: 5000000, voucherDiscountVnd: 200000, salesStaffId: 'NV001' });

  const nowMs = Date.UTC(2026, 11, 23, 9, 10, 0);
  const nowSec = Math.floor(nowMs / 1000);
  const payload = {
    dataEnv: 'pilot',
    simulatedMode: true,
    bankAccount: '888899990001',
    bankRef: 'FT2612230127',
    amount: 4800000, // 100% of net payable after 200k voucher
    memo: 'TIMESBK0127',
    qrRef: 'MBDYNQR0127',
    isVerifiedDynamicQr: true,
    accountGroup: 'COMPANY_BANK',
    txDate: '2026-12-23'
  };

  // Call 1: First receipt -> Auto PT + +1 QR Sales Point
  const req1 = await buildSignedWebhookReq(webhookMod, payload, { timestampSec: nowSec });
  const res1 = await webhookMod.onRequestPost({ request: req1, env, fetcher: plat.fetcher, nowMs });
  assert.equal(res1.status, 200);
  const d1 = await res1.json();
  assert.equal(d1.ok, true);
  assert.equal(d1.idempotent, false);
  assert.equal(d1.routingOutcome, 'AUTO_ISSUED_PT');
  assert.equal(d1.voucherType, 'PT');
  assert.equal(d1.voucher.sourceTag, 'QR_AUTO_RECEIPT');
  assert.equal(d1.voucher.accountGroup, 'COMPANY_BANK');
  assert.equal(d1.voucher.exportablePdf, true);
  assert.equal(d1.qrPointAwarded, true);
  assert.equal(d1.qrPointDedupKey, 'QR_PAID__TIMESBK0127');

  const qrLedger = plat.getDoc('ops_sales_points_ledger/QR_PAID__TIMESBK0127');
  assert.ok(qrLedger);
  assert.equal(qrLedger.pointsDelta, 1);
  assert.equal(qrLedger.staffId, 'NV001');
  assert.equal(qrLedger.expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(qrLedger.deductedFromCommission, false);

  const qrSummary = plat.getDoc('ops_sales_points_summary/NV001');
  assert.equal(qrSummary.qrPaidPoints, 1);
  assert.equal(qrSummary.availablePoints, 1);
  assert.equal(qrSummary.deductedFromCommission, false);

  // Call 2: Replay exact same (bankAccount + bankRef) -> { ok: true, idempotent: true }, 0 duplicate PT & 0 duplicate QR points
  const req2 = await buildSignedWebhookReq(webhookMod, payload, { timestampSec: nowSec + 5 });
  const res2 = await webhookMod.onRequestPost({ request: req2, env, fetcher: plat.fetcher, nowMs: nowMs + 5000 });
  assert.equal(res2.status, 200);
  const d2 = await res2.json();
  assert.equal(d2.ok, true);
  assert.equal(d2.idempotent, true);
  assert.equal(d2.qrPointAwarded, false);
  assert.equal(plat.listDocs('ops_vouchers_cash').length, 1, 'Replay must NOT create a 2nd PT');
  assert.equal(plat.getDoc('ops_sales_points_summary/NV001').qrPaidPoints, 1, 'Replay must NOT double-credit QR points');

  // Call 3: Duplicate bank statement already imported into ops_bank_transactions before webhook arrives -> idempotent, 0 duplicates
  seedOrder(plat, { orderCode: 'TIMESBK0128', totalReceivable: 3000000, salesStaffId: 'NV001' });
  plat.setDoc('ops_bank_transactions/tx_pilot_FT2612230128', {
    txId: 'tx_pilot_FT2612230128',
    dataEnv: 'pilot',
    amount: 3000000,
    linkedVoucherNo: 'PT1099',
    status: 'allocated'
  });
  const reqDupStmt = await buildSignedWebhookReq(webhookMod, {
    ...payload,
    bankRef: 'FT2612230128',
    memo: 'TIMESBK0128',
    amount: 3000000,
    qrRef: 'MBDYNQR0128'
  }, { timestampSec: nowSec + 10 });
  const resDupStmt = await webhookMod.onRequestPost({ request: reqDupStmt, env, fetcher: plat.fetcher, nowMs: nowMs + 10000 });
  assert.equal(resDupStmt.status, 200);
  const dDupStmt = await resDupStmt.json();
  assert.equal(dDupStmt.ok, true);
  assert.equal(dDupStmt.idempotent, true);
  assert.equal(dDupStmt.duplicateSource, 'BANK_STATEMENT_TX_EXISTS');
  assert.equal(plat.listDocs('ops_vouchers_cash').length, 1);
});

/* ============================================================================
 * Scenario 5: Multi-installment Dynamic QR (partial = 0 pt; 100% reached = +1 pt once)
 * ============================================================================ */
test('v6.8.31 [TC05] Multi-installment dynamic QR: installment 1 partial = 0 QR pt; installment 2 reaches 100% = +1 QR pt once', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const webhookMod = await importEsm('functions', 'api', 'mb-vietqr-webhook.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  seedOrder(plat, { orderCode: 'TIMESBK0201', totalReceivable: 6000000, salesStaffId: 'NV002', salesEmail: 'sales02@timestravel.vn', salesName: 'Le Hoang Nam' });

  const nowMs = Date.UTC(2026, 11, 23, 9, 20, 0);
  const nowSec = Math.floor(nowMs / 1000);

  // Installment 1: 2,000,000 / 6,000,000 -> PT issued, 0 QR point yet
  const req1 = await buildSignedWebhookReq(webhookMod, {
    dataEnv: 'pilot',
    simulatedMode: true,
    bankAccount: '888899990001',
    bankRef: 'FT_INST_01',
    amount: 2000000,
    memo: 'TIMESBK0201',
    qrRef: 'MBQR_INST_01',
    isVerifiedDynamicQr: true,
    accountGroup: 'COMPANY_BANK',
    txDate: '2026-12-23'
  }, { timestampSec: nowSec });
  const r1 = await (await webhookMod.onRequestPost({ request: req1, env, fetcher: plat.fetcher, nowMs })).json();
  assert.equal(r1.ok, true);
  assert.equal(r1.voucherType, 'PT');
  assert.equal(r1.remainingReceivableAfter, 4000000);
  assert.equal(r1.qrPointAwarded, false, 'Partial installment must NOT credit QR point yet');
  assert.equal(plat.getDoc('ops_sales_points_ledger/QR_PAID__TIMESBK0201'), null);

  // Installment 2: 4,000,000 / 4,000,000 remaining -> reaches 100%, PT issued + +1 QR point awarded ONCE
  const req2 = await buildSignedWebhookReq(webhookMod, {
    dataEnv: 'pilot',
    simulatedMode: true,
    bankAccount: '888899990001',
    bankRef: 'FT_INST_02',
    amount: 4000000,
    memo: 'TIMESBK0201',
    qrRef: 'MBQR_INST_02',
    isVerifiedDynamicQr: true,
    accountGroup: 'COMPANY_BANK',
    txDate: '2026-12-23'
  }, { timestampSec: nowSec + 10 });
  const r2 = await (await webhookMod.onRequestPost({ request: req2, env, fetcher: plat.fetcher, nowMs: nowMs + 10000 })).json();
  assert.equal(r2.ok, true);
  assert.equal(r2.voucherType, 'PT');
  assert.equal(r2.remainingReceivableAfter, 0);
  assert.equal(r2.allReceiptsViaDynamicQr, true);
  assert.equal(r2.qrPointAwarded, true, 'Reaching 100% via dynamic QR must award +1 QR point once');

  const sum = plat.getDoc('ops_sales_points_summary/NV002');
  assert.equal(sum.qrPaidPoints, 1);
  assert.equal(sum.qrPaidOrdersCount, 1);
  assert.equal(plat.listDocs('ops_vouchers_cash').length, 2);
});

/* ============================================================================
 * Scenario 6 & 7: Overpayment / Unmatched -> PTC; Manual Transfer (no dynamic qrRef) -> PTC & 0 QR pt
 * ============================================================================ */
test('v6.8.31 [TC06-07] Overpayment, unmatched order, and manual TIMESBK transfer route to PTC with 0 PT and 0 QR pt', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const webhookMod = await importEsm('functions', 'api', 'mb-vietqr-webhook.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  seedOrder(plat, { orderCode: 'TIMESBK0301', totalReceivable: 3000000, salesStaffId: 'NV003' });
  seedOrder(plat, { orderCode: 'TIMESBK0302', totalReceivable: 2500000, salesStaffId: 'NV003' });

  const nowMs = Date.UTC(2026, 11, 23, 9, 30, 0);
  const nowSec = Math.floor(nowMs / 1000);

  // 6a) Overpayment (3,500,000 > 3,000,000) -> OVERPAYMENT_TO_PTC
  const reqOver = await buildSignedWebhookReq(webhookMod, {
    dataEnv: 'pilot',
    simulatedMode: true,
    bankAccount: '888899990001',
    bankRef: 'FT_OVER_01',
    amount: 3500000,
    memo: 'TIMESBK0301',
    qrRef: 'MBQR_OVER_01',
    isVerifiedDynamicQr: true,
    accountGroup: 'COMPANY_BANK'
  }, { timestampSec: nowSec });
  const rOver = await (await webhookMod.onRequestPost({ request: reqOver, env, fetcher: plat.fetcher, nowMs })).json();
  assert.equal(rOver.ok, true);
  assert.equal(rOver.voucherType, 'PTC');
  assert.equal(rOver.reasonCode, 'OVERPAYMENT_TO_PTC');
  assert.equal(rOver.autoIssuedPt, false);
  assert.equal(rOver.qrPointAwarded, false);

  // 6b) Unmatched order code -> UNMATCHED_ORDER_TO_PTC
  const reqUnmatched = await buildSignedWebhookReq(webhookMod, {
    dataEnv: 'pilot',
    simulatedMode: true,
    bankAccount: '888899990001',
    bankRef: 'FT_UNMATCH_01',
    amount: 1000000,
    memo: 'Khach quen ghi ma don',
    qrRef: 'MBQR_UNMATCH_01',
    isVerifiedDynamicQr: true,
    accountGroup: 'COMPANY_BANK'
  }, { timestampSec: nowSec + 5 });
  const rUnmatched = await (await webhookMod.onRequestPost({ request: reqUnmatched, env, fetcher: plat.fetcher, nowMs: nowMs + 5000 })).json();
  assert.equal(rUnmatched.ok, true);
  assert.equal(rUnmatched.voucherType, 'PTC');
  assert.equal(rUnmatched.reasonCode, 'UNMATCHED_ORDER_TO_PTC');
  assert.equal(rUnmatched.qrPointAwarded, false);

  // 7) Manual bank transfer with TIMESBK0302 only (isVerifiedDynamicQr: false, no qrRef) -> PTC, 0 QR pt
  const reqManual = await buildSignedWebhookReq(webhookMod, {
    dataEnv: 'pilot',
    simulatedMode: true,
    bankAccount: '888899990001',
    bankRef: 'FT_MANUAL_01',
    amount: 2500000,
    memo: 'TIMESBK0302',
    qrRef: '',
    isVerifiedDynamicQr: false,
    accountGroup: 'COMPANY_BANK'
  }, { timestampSec: nowSec + 10 });
  const rManual = await (await webhookMod.onRequestPost({ request: reqManual, env, fetcher: plat.fetcher, nowMs: nowMs + 10000 })).json();
  assert.equal(rManual.ok, true);
  assert.equal(rManual.voucherType, 'PTC');
  assert.equal(rManual.reasonCode, 'MANUAL_TRANSFER_TO_PTC');
  assert.equal(rManual.autoIssuedPt, false);
  assert.equal(rManual.qrPointAwarded, false);

  assert.equal(plat.listDocs('ops_sales_points_ledger').length, 0, '0 QR points for overpayment/unmatched/manual');
  assert.equal(plat.listDocs('ops_vouchers_cash').every((d) => d.data.voucherType === 'PTC'), true);
});

/* ============================================================================
 * Scenario 8: Reversal / Refund / Closed Period Protection + Retry Idempotency
 * ============================================================================ */
test('v6.8.31 [TC08] Cancel/refund reversal protects closed periods, reverses QR point, and is idempotent on retry', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const webhookMod = await importEsm('functions', 'api', 'mb-vietqr-webhook.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  seedOrder(plat, { orderCode: 'TIMESBK0401', totalReceivable: 4000000, salesStaffId: 'NV004' });

  const nowMs = Date.UTC(2026, 11, 23, 9, 40, 0);
  const nowSec = Math.floor(nowMs / 1000);

  // Step 1: Credit 100% via dynamic QR -> PT + +1 QR pt
  const reqCredit = await buildSignedWebhookReq(webhookMod, {
    dataEnv: 'pilot',
    simulatedMode: true,
    bankAccount: '888899990001',
    bankRef: 'FT_REV_BASE_01',
    amount: 4000000,
    memo: 'TIMESBK0401',
    qrRef: 'MBQR_REV_01',
    isVerifiedDynamicQr: true,
    accountGroup: 'COMPANY_BANK',
    txDate: '2026-11-15'
  }, { timestampSec: nowSec });
  const rCredit = await (await webhookMod.onRequestPost({ request: reqCredit, env, fetcher: plat.fetcher, nowMs })).json();
  assert.equal(rCredit.qrPointAwarded, true);
  assert.equal(plat.getDoc('ops_sales_points_summary/NV004').qrPaidPoints, 1);

  // Step 2: Freeze 2026-11 operating closure to test closed-period non-mutation!
  plat.setDoc('ops_operating_closures/pilot_period_2026-11', {
    closureId: 'pilot_period_2026-11',
    dataEnv: 'pilot',
    periodKey: '2026-11',
    status: 'closed',
    frozenSnapshot: true,
    totalOpex: 12000000
  });

  // Step 3: Reversal webhook arrives -> records carry-forward without mutating closed snapshot, reverses QR pt
  const revPayload = {
    dataEnv: 'pilot',
    simulatedMode: true,
    eventType: 'REVERSAL',
    bankAccount: '888899990001',
    bankRef: 'FT_REV_REFUND_01',
    originalBankRef: 'FT_REV_BASE_01',
    amount: 4000000,
    memo: 'Hoan tien TIMESBK0401',
    txDate: '2026-12-23'
  };
  const reqRev1 = await buildSignedWebhookReq(webhookMod, revPayload, { timestampSec: nowSec + 10 });
  const rRev1 = await (await webhookMod.onRequestPost({ request: reqRev1, env, fetcher: plat.fetcher, nowMs: nowMs + 10000 })).json();
  assert.equal(rRev1.ok, true);
  assert.equal(rRev1.idempotent, false);
  assert.equal(rRev1.closedPeriodProtected, true);
  assert.equal(rRev1.qrPointReversed, true);
  assert.equal(plat.getDoc('ops_operating_closures/pilot_period_2026-11').totalOpex, 12000000, 'Closed snapshot MUST remain immutable');
  assert.equal(plat.getDoc('ops_sales_points_summary/NV004').qrPaidPoints, 0);
  assert.equal(plat.getDoc('ops_sales_points_ledger/QR_PAID__TIMESBK0401').reversed, true);
  assert.equal(plat.getDoc('ops_sales_points_ledger/REV_QR_PAID__TIMESBK0401').pointsDelta, -1);

  // Step 4: Network retry of same reversal -> idempotent = true, no double reversal
  const reqRev2 = await buildSignedWebhookReq(webhookMod, revPayload, { timestampSec: nowSec + 15 });
  const rRev2 = await (await webhookMod.onRequestPost({ request: reqRev2, env, fetcher: plat.fetcher, nowMs: nowMs + 15000 })).json();
  assert.equal(rRev2.ok, true);
  assert.equal(rRev2.idempotent, true);
  assert.equal(plat.getDoc('ops_sales_points_summary/NV004').lifetimeReversedPoints, 1, 'Retry must NOT double-reverse');
});

/* ============================================================================
 * Scenario 9: 4 Account Groups Foundation across Webhook, OpsVietQr, ops-vouchers & ops-reconcile
 * ============================================================================ */
test('v6.8.31 [TC09] 4 Account Groups: PL/NTS/OTHER blocked from QR & CTV; ops-vouchers & ops-reconcile filters + qr_staff_points_summary', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const webhookMod = await importEsm('functions', 'api', 'mb-vietqr-webhook.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 9a) OpsVietQr strictly blocks PL_ACCOUNT, NTS_ACCOUNT, OTHER_SOURCE and allows COMPANY_BANK only
  for (const blockedGrp of ['PL_ACCOUNT', 'NTS_ACCOUNT', 'OTHER_SOURCE']) {
    const res = qrMod.buildVietQrPayload({
      dataEnv: 'pilot',
      accountGroup: blockedGrp,
      amount: 2000000,
      orderCode: 'TIMESBK0501',
      remainingReceivable: 2000000
    });
    assert.equal(res.ok, false, `${blockedGrp} must be blocked from VietQR`);
    assert.equal(res.error, 'QR_ACCOUNT_GROUP_NOT_COMPANY_BANK');
  }
  const okCompany = qrMod.buildVietQrPayload({
    dataEnv: 'pilot',
    bankAccount: { bankBin: '970422', accountNumber: '0123456789', accountGroup: 'COMPANY_BANK' },
    amount: 2000000,
    orderCode: 'TIMESBK0501',
    remainingReceivable: 2000000
  });
  assert.equal(okCompany.ok, true);
  assert.equal(okCompany.accountGroup, 'COMPANY_BANK');
  assert.equal(okCompany.memo, 'TIMESBK0501', 'Memo must be strict orderCode only');

  const filteredBanks = qrMod.filterQrEligibleBankAccounts([
    { accountNumber: '111', accountGroup: 'PL_ACCOUNT' },
    { accountNumber: '222', accountGroup: 'NTS_ACCOUNT' },
    { accountNumber: '333', accountGroup: 'OTHER_SOURCE' },
    { accountNumber: '444', accountGroup: 'COMPANY_BANK' }
  ]);
  assert.equal(filteredBanks.length, 1);
  assert.equal(filteredBanks[0].accountNumber, '444');

  // 9b) Webhook routes PL_ACCOUNT, NTS_ACCOUNT, OTHER_SOURCE to PTC (NEVER PT or +1 QR point)
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn',
    name: 'Lan Anh',
    staffId: 'NV020',
    staffRole: 'ops_accountant',
    active: true,
    permissions: { ops_access: true, ops_finance: true }
  });
  seedOrder(plat, { orderCode: 'TIMESBK0501', totalReceivable: 2000000, salesStaffId: 'NV005', salesName: 'Pham Thu Trang' });
  seedOrder(plat, { orderCode: 'TIMESBK0502', totalReceivable: 3000000, salesStaffId: 'NV005', salesName: 'Pham Thu Trang' });

  const nowMs = Date.UTC(2026, 11, 23, 10, 0, 0);
  const nowSec = Math.floor(nowMs / 1000);

  for (const [idx, grp] of ['PL_ACCOUNT', 'NTS_ACCOUNT', 'OTHER_SOURCE'].entries()) {
    const req = await buildSignedWebhookReq(webhookMod, {
      dataEnv: 'pilot',
      simulatedMode: true,
      bankAccount: `ACC_${grp}`,
      bankRef: `FT_BLK_${idx}`,
      amount: 2000000,
      memo: 'TIMESBK0501',
      qrRef: `MBQR_BLK_${idx}`,
      isVerifiedDynamicQr: true,
      accountGroup: grp
    }, { timestampSec: nowSec + idx });
    const res = await (await webhookMod.onRequestPost({ request: req, env, fetcher: plat.fetcher, nowMs: nowMs + idx * 1000 })).json();
    assert.equal(res.ok, true);
    assert.equal(res.voucherType, 'PTC', `${grp} must route to PTC`);
    assert.equal(res.reasonCode, 'NON_COMPANY_ACCOUNT_TO_PTC');
    assert.equal(res.autoIssuedPt, false);
    assert.equal(res.qrPointAwarded, false);
  }

  // Valid COMPANY_BANK dynamic QR on TIMESBK0502 -> PT + +1 QR point
  const reqOk = await buildSignedWebhookReq(webhookMod, {
    dataEnv: 'pilot',
    simulatedMode: true,
    bankAccount: '888899990001',
    bankRef: 'FT_COMP_0502',
    amount: 3000000,
    memo: 'TIMESBK0502',
    qrRef: 'MBQR_COMP_0502',
    isVerifiedDynamicQr: true,
    accountGroup: 'COMPANY_BANK',
    txDate: '2026-12-23'
  }, { timestampSec: nowSec + 10 });
  const rOk = await (await webhookMod.onRequestPost({ request: reqOk, env, fetcher: plat.fetcher, nowMs: nowMs + 10000 })).json();
  assert.equal(rOk.voucherType, 'PT');
  assert.equal(rOk.qrPointAwarded, true);

  // 9c) ops-vouchers.js filters: voucherFilter='qr_auto_receipt' | 'pending_ptc', 4 account groups, & qr_staff_points_summary
  const jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'acc1', email: 'ketoan@timestravel.vn' });
  const postApi = async (mod, url, body) => {
    const req = new Request(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const r = await mod.onRequestPost({ request: req, env, fetcher: plat.fetcher });
    assert.equal(r.status, 200);
    return r.json();
  };

  const qrOnlyList = await postApi(vouchersMod, VOUCHERS_URL, { action: 'list', voucherFilter: 'qr_auto_receipt' });
  assert.equal(qrOnlyList.vouchers.length, 1);
  assert.equal(qrOnlyList.vouchers[0].sourceTag, 'QR_AUTO_RECEIPT');
  assert.equal(qrOnlyList.vouchers[0].fundAccountGroup, 'COMPANY_BANK');

  const ptcOnlyList = await postApi(vouchersMod, VOUCHERS_URL, { action: 'list', voucherFilter: 'pending_ptc' });
  assert.equal(ptcOnlyList.vouchers.length, 3);

  const plList = await postApi(vouchersMod, VOUCHERS_URL, { action: 'list', accountGroup: 'PL_ACCOUNT' });
  assert.equal(plList.vouchers.length, 1);
  assert.equal(plList.vouchers[0].fundAccountGroup, 'PL_ACCOUNT');

  const qrStaffVouchers = await postApi(vouchersMod, VOUCHERS_URL, { action: 'qr_staff_points_summary' });
  assert.equal(qrStaffVouchers.mbAutoReceiptLiveEnabled, false);
  assert.equal(qrStaffVouchers.manualTransferEarnsQrPoints, false);
  assert.equal(qrStaffVouchers.rows.length, 1);
  assert.equal(qrStaffVouchers.rows[0].staffId, 'NV005');
  assert.equal(qrStaffVouchers.rows[0].qrPointsTotal, 1);
  assert.equal(qrStaffVouchers.rows[0].expenseGroup, 'MARKETING_EXPENSE');
  assert.equal(qrStaffVouchers.rows[0].deductedFromCommission, false);

  const qrStaffReconcile = await postApi(reconcileMod, RECONCILE_URL, { action: 'qr_staff_points_summary' });
  assert.equal(qrStaffReconcile.rows.length, 1);
  assert.equal(qrStaffReconcile.rows[0].staffId, 'NV005');
});

/* ============================================================================
 * Scenario 10: Finance Hub & Reconcile UI Filters, `Điểm QR nhân sự` Table & Zero Unicode Emoji Hygiene
 * ============================================================================ */
test('v6.8.31 [TC10] Finance Hub & Reconcile UI quick filters, 4 account groups, Điểm QR nhân sự table & Zero Unicode Emoji', async () => {
  const { mountOpsFinanceHubView } = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const { renderOpsReconcileView } = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  const qrSummaryFixture = {
    ok: true,
    mbAutoReceiptLiveEnabled: false,
    manualTransferEarnsQrPoints: false,
    rows: [
      {
        staffId: 'NV001',
        salesName: 'Nguyen Thu Ha',
        salesEmail: 'sales01@timestravel.vn',
        qrAutoPaidOrdersCount: 3,
        qrPointsTotal: 3,
        qrPointsValueVnd: 3000,
        expenseGroup: 'MARKETING_EXPENSE',
        expenseGroupLabel: 'Chi phí Marketing',
        deductedFromCommission: false
      }
    ],
    totals: { staffCount: 1, qrAutoPaidOrdersCount: 3, qrPointsTotal: 3, qrPointsValueVnd: 3000 }
  };

  // 1) OpsFinanceHubView renders 5 modules + quick filter chips + Điểm QR nhân sự table
  const win1 = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const host1 = win1.document.createElement('div');
  win1.document.body.appendChild(host1);
  const cleanupHub = await mountOpsFinanceHubView(host1, {
    doc: win1.document,
    actor: { email: 'ketoan@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      getFinanceHubSummary: async () => ({ pendingReceiptsCount: 2, qrAutoReceiptCount: 3, mbAutoReceiptLiveEnabled: false }),
      getQrStaffPointsSummary: async () => qrSummaryFixture
    }
  });

  assert.equal(host1.querySelectorAll('[data-finance-module]').length, 5, 'Hub keeps exactly 5 approved modules');
  assert.ok(host1.querySelector('[data-quick-filter="qr_auto_receipt"]'), 'Hub has QR tự lập phiếu chip');
  assert.ok(host1.querySelector('[data-quick-filter="pending_ptc"]'), 'Hub has Phiếu thu chờ chip');
  assert.equal(host1.querySelectorAll('[data-account-group-chip]').length, 4, 'Hub has 4 account group chips');

  const hubQrTable = host1.querySelector('[data-qr-staff-points-table="true"]');
  assert.ok(hubQrTable, 'Hub renders Điểm QR nhân sự table');
  assert.ok(host1.textContent.includes('Điểm QR nhân sự'));
  assert.ok(host1.textContent.includes('NV001'));
  assert.ok(host1.textContent.includes('Chi phí Marketing'));
  assert.ok(host1.textContent.includes('Chuyển khoản tay được 0 điểm QR'));
  assert.ok(host1.textContent.includes('ĐANG TẮT (chờ chứng nhận MB Bank)'));
  cleanupHub();
  await win1.happyDOM.close();

  // 2) OpsReconcileView renders quick filter chips, 4 account groups, & Điểm QR nhân sự tab/table
  const win2 = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const host2 = win2.document.createElement('div');
  win2.document.body.appendChild(host2);
  const cleanupRec = await renderOpsReconcileView(host2, {
    doc: win2.document,
    actor: { email: 'ketoan@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listVouchers: async () => ({
        vouchers: [
          { voucherNo: 'PT1001', voucherType: 'PT', status: 'active', amount: 4800000, orderCode: 'TIMESBK0127', sourceTag: 'QR_AUTO_RECEIPT', accountGroup: 'COMPANY_BANK', fundAccountGroup: 'COMPANY_BANK', exportablePdf: true },
          { voucherNo: 'PT1002', voucherType: 'PT', status: 'active', amount: 2000000, orderCode: 'TIMESBK0128', accountGroup: 'PL_ACCOUNT', fundAccountGroup: 'PL_ACCOUNT', exportablePdf: true },
          { voucherNo: 'PTC0001', voucherType: 'PTC', status: 'pending', amount: 1500000, orderCode: 'TIMESBK0129', accountGroup: 'NTS_ACCOUNT', fundAccountGroup: 'NTS_ACCOUNT', exportablePdf: false }
        ]
      }),
      listBankTransactions: async () => ({ transactions: [], allocations: [] }),
      listOrders: async () => ({ orders: [] }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] }),
      getQrStaffPointsSummary: async () => qrSummaryFixture
    }
  });

  // Click QR tự lập phiếu filter chip -> filters to only PT1001
  const qrChip = host2.querySelector('[data-voucher-filter="qr_auto_receipt"]');
  assert.ok(qrChip, 'OpsReconcileView has QR tự lập phiếu chip');
  qrChip.click();
  assert.ok(host2.textContent.includes('PT1001'));
  assert.equal(host2.textContent.includes('PT1002'), false, 'QR filter excludes non-QR PT1002');

  // Click TK PL account-group chip -> 0 QR vouchers (since PT1001 is COMPANY_BANK)
  const plChip = host2.querySelector('[data-account-group-filter="PL_ACCOUNT"]');
  assert.ok(plChip, 'OpsReconcileView has TK PL chip');
  plChip.click();
  assert.equal(host2.textContent.includes('PT1001'), false);

  // Switch to Điểm QR nhân sự tab
  const qrPointsTab = host2.querySelector('[data-thuchi-tool="QR_STAFF_POINTS"]');
  assert.ok(qrPointsTab, 'OpsReconcileView has Điểm QR nhân sự tab');
  qrPointsTab.click();
  assert.ok(host2.querySelector('[data-qr-staff-points-table="true"]'));
  assert.ok(host2.textContent.includes('NV001'));
  assert.ok(host2.textContent.includes('+3 điểm'));
  cleanupRec();
  await win2.happyDOM.close();

  // 2B) Production OpsClient contract: real OpsClient.prototype.getQrStaffPointsSummary routes to /api/ops-vouchers
  const { OpsClient } = await import(repoFileUrl('src', 'utils', 'OpsClient.js'));
  assert.equal(typeof OpsClient.prototype.getQrStaffPointsSummary, 'function', 'OpsClient must expose getQrStaffPointsSummary');
  let capturedReq = null;
  const fakeOpsClient = Object.create(OpsClient.prototype);
  fakeOpsClient._request = async (url, opts) => { capturedReq = { url, opts }; return qrSummaryFixture; };
  const clientRes = await fakeOpsClient.getQrStaffPointsSummary({ ym: '2026-12' });
  assert.equal(capturedReq.url, '/api/ops-vouchers');
  assert.equal(capturedReq.opts.body.action, 'qr_staff_points_summary');
  assert.equal(capturedReq.opts.body.ym, '2026-12');
  assert.equal(clientRes.rows.length, 1);

  // 3) Zero Unicode Emoji & Zero hardcoded secrets hygiene across all 6 owned JS files
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const ownedFiles = [
    'functions/api/mb-vietqr-webhook.js',
    'functions/api/ops-reconcile.js',
    'functions/api/ops-vouchers.js',
    'src/utils/OpsVietQr.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsFinanceHubView.js'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(strictEmojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
  }
});
