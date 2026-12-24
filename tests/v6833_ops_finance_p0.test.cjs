'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6833-fin-p0') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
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

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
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
      updateTime: '2026-12-24T05:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6833-fin', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          docs.set(rel, edgeAuth.parseFirestoreDoc(w.update));
        } else if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const docPrefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(docPrefix)) {
      const rest = url.slice(docPrefix.length);
      const [pathPart] = rest.split('?');
      const segs = pathPart.split('/').map((s) => decodeURIComponent(s));
      if (segs.length === 1 && method === 'GET') {
        const col = segs[0];
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) list.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (segs.length === 2 && method === 'GET') {
        const rel = `${segs[0]}/${segs[1]}`;
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${url}` }), { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };
}

function makeReq(token, body) {
  return new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
}

test('v6.8.33 #14 P0.2 [TC01]: Hard 2-layer separation of PTC/pending/pending_verify/unverified from Phiếu thu (PT) + exportablePdf=false lock', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const { renderOpsReconcileView } = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const pdfMod = await importEsm('src', 'views', 'ops', 'OpsVoucherPdf.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/ktthanh@timestravel.vn', {
    email: 'ktthanh@timestravel.vn',
    name: 'Kế toán thanh toán',
    staffRole: 'ops_accountant',
    active: true,
    permissions: { ops_access: true, ops_finance: true, canDisbursePayment: true }
  });
  plat.setDoc('ops_orders/TIMESBK1401', {
    orderCode: 'TIMESBK1401',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Nguyễn Minh Quân',
    totalReceivable: 10000000,
    actualReceived: 4000000,
    remainingReceivable: 6000000,
    totalPayable: 8000000,
    actualPaid: 0
  });

  const seededVouchers = [
    { voucherNo: 'PT2001', voucherType: 'PT', status: 'active', bankTxId: 'GD2001', isVerified: true, dataEnv: 'pilot', orderCode: 'TIMESBK1401', amount: 4000000, paymentMethod: 'bank_transfer', fundAccountGroup: 'COMPANY_BANK' },
    { voucherNo: 'PTC2001', voucherType: 'PTC', status: 'pending', dataEnv: 'pilot', orderCode: 'TIMESBK1401', amount: 2000000, paymentMethod: 'bank_transfer', fundAccountGroup: 'COMPANY_BANK' },
    { voucherNo: 'PT2002', voucherType: 'PT', status: 'pending', dataEnv: 'pilot', orderCode: 'TIMESBK1401', amount: 1500000, paymentMethod: 'bank_transfer', fundAccountGroup: 'PL_ACCOUNT' },
    { voucherNo: 'PT2003', voucherType: 'PT', status: 'pending_verify', dataEnv: 'pilot', orderCode: 'TIMESBK1401', amount: 1200000, paymentMethod: 'bank_transfer', fundAccountGroup: 'NTS_ACCOUNT' },
    { voucherNo: 'PT2004', voucherType: 'PT', status: 'unverified', dataEnv: 'pilot', orderCode: 'TIMESBK1401', amount: 900000, paymentMethod: 'bank_transfer', fundAccountGroup: 'OTHER_SOURCE' },
    { voucherNo: 'PT2005', voucherType: 'PT', status: 'active', isVerified: false, dataEnv: 'pilot', orderCode: 'TIMESBK1401', amount: 800000, paymentMethod: 'cash', fundAccountGroup: 'OTHER_SOURCE' }
  ];
  for (const v of seededVouchers) {
    plat.setDoc(`ops_vouchers_cash/${v.voucherNo}`, v);
  }

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_ktt', email: 'ktthanh@timestravel.vn' });

  // Layer 1 (Server): list with voucherType='PT' and tab='receipts' MUST return ONLY confirmed PT2001
  for (const payload of [{ action: 'list', voucherType: 'PT' }, { action: 'list', tab: 'receipts' }]) {
    const res = await vouchersMod.onRequestPost({ request: makeReq(accJwt, payload), env, fetcher: plat.fetcher });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.vouchers.map((x) => x.voucherNo), ['PT2001'], `Only confirmed PT2001 allowed for ${JSON.stringify(payload)}`);
    assert.equal(data.vouchers[0].exportablePdf, true);
  }

  // Layer 1 (Server): list PTC tab includes PTC2001 & pending/pending_verify/unverified receipts, all with exportablePdf=false
  const ptcListRes = await (await vouchersMod.onRequestPost({
    request: makeReq(accJwt, { action: 'list', voucherType: 'PTC' }),
    env,
    fetcher: plat.fetcher
  })).json();
  const ptcNos = ptcListRes.vouchers.map((x) => x.voucherNo).sort();
  assert.deepEqual(ptcNos, ['PT2002', 'PT2003', 'PT2004', 'PT2005', 'PTC2001']);
  for (const v of ptcListRes.vouchers) {
    assert.equal(v.exportablePdf, false, `${v.voucherNo} MUST keep exportablePdf=false`);
  }

  // Layer 1 (Server): get_pdf_data hard blocks PTC & pending/pending_verify/unverified/isVerified:false with 403
  for (const blockedNo of ['PTC2001', 'PT2002', 'PT2003', 'PT2004', 'PT2005']) {
    const pdfRes = await vouchersMod.onRequestPost({
      request: makeReq(accJwt, { action: 'get_pdf_data', voucherNo: blockedNo }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(pdfRes.status, 403, `${blockedNo} must be blocked 403 on get_pdf_data`);
    const body = await pdfRes.json();
    assert.equal(body.error, 'VOUCHER_NOT_EXPORTABLE');
    assert.equal(body.reason, 'UNVERIFIED_OR_PENDING_RECEIPT');
    assert.equal(body.exportablePdf, false);
  }

  // OpsVoucherPdf direct check blocks pending_verify, unverified, isVerified:false
  for (const sample of [
    { voucherType: 'PT', voucherNo: 'PT2003', status: 'pending_verify', amount: 1200000 },
    { voucherType: 'PT', voucherNo: 'PT2004', status: 'unverified', amount: 900000 },
    { voucherType: 'PT', voucherNo: 'PT2005', status: 'active', isVerified: false, amount: 800000 }
  ]) {
    assert.equal(pdfMod.isVoucherPdfExportable(sample), false);
    assert.throws(() => pdfMod.buildOpsVoucherPrintHtml(sample), /VOUCHER_NOT_EXPORTABLE/);
  }

  // Layer 2 (UI): OpsReconcileView tab PT renders ONLY PT2001; tab PTC renders all pending with 0 PDF buttons
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const cleanup = await renderOpsReconcileView(host, {
    doc: win.document,
    actor: { email: 'ktthanh@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listVouchers: async () => ({ vouchers: seededVouchers }),
      listBankTransactions: async () => ({ transactions: [] }),
      listOrders: async () => ({ orders: [] }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] })
    }
  }, { mode: 'thuchi', tab: 'PT' });

  const ptText = host.textContent;
  assert.ok(ptText.includes('PT2001'), 'Confirmed PT2001 must render in PT tab');
  for (const excluded of ['PTC2001', 'PT2002', 'PT2003', 'PT2004', 'PT2005']) {
    assert.equal(ptText.includes(excluded), false, `${excluded} must NEVER appear in Phiếu thu (PT) tab`);
  }
  const ptPdfBtns = Array.from(host.querySelectorAll('.ops-fin-m-card button')).filter((b) => b.textContent.trim() === 'Xuất PDF');
  assert.equal(ptPdfBtns.length, 1);

  // Switch to PTC tab: all 5 pending vouchers appear and ZERO PDF buttons exist
  const ptcTabBtn = host.querySelector('[data-thuchi-tab="PTC"]');
  assert.ok(ptcTabBtn);
  ptcTabBtn.click();
  const ptcText = host.textContent;
  for (const expectedPtc of ['PTC2001', 'PT2002', 'PT2003', 'PT2004', 'PT2005']) {
    assert.ok(ptcText.includes(expectedPtc), `${expectedPtc} must appear in Phiếu thu chờ (PTC) tab`);
  }
  const ptcPdfBtns = Array.from(host.querySelectorAll('.ops-fin-m-card button')).filter((b) => /PDF/i.test(b.textContent));
  assert.equal(ptcPdfBtns.length, 0, 'PTC tab must render 0 PDF buttons');

  cleanup();
  await win.happyDOM.close();
});

test('v6.8.33 #14 P1 [TC02]: VN GMT+7 0-3 day due classification & 24h payment reminder restricted to Payment Accountant (blocked for Sales & Lan Anh)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const recMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 2026-12-23T17:30:00Z = 2026-12-24 00:30:00 GMT+7 (Vietnam day is ALREADY 2026-12-24!)
  const vnMidnightPlus30Ms = Date.parse('2026-12-23T17:30:00Z');
  for (const fn of [schema.classifyDueStatusVn, hubMod.classifyDueStatusVn, recMod.classifyDueStatusVn]) {
    assert.equal(fn('2026-12-23', vnMidnightPlus30Ms).status, 'overdue');
    assert.equal(fn('2026-12-23', vnMidnightPlus30Ms).label, 'Quá hạn');

    assert.equal(fn('2026-12-24', vnMidnightPlus30Ms).status, 'due_soon'); // 0 days
    assert.equal(fn('2026-12-24', vnMidnightPlus30Ms).label, 'Sắp đến hạn');

    assert.equal(fn('2026-12-27', vnMidnightPlus30Ms).status, 'due_soon'); // 3 days
    assert.equal(fn('2026-12-27', vnMidnightPlus30Ms).label, 'Sắp đến hạn');

    assert.equal(fn('2026-12-28', vnMidnightPlus30Ms).status, 'upcoming'); // 4 days
    assert.equal(fn('2026-12-28', vnMidnightPlus30Ms).label, 'Chưa đến hạn');

    // 12..28 days away MUST NEVER be labeled 'Sắp đến hạn'
    assert.equal(fn('2027-01-05', vnMidnightPlus30Ms).status, 'upcoming');
    assert.equal(fn('2027-01-05', vnMidnightPlus30Ms).label, 'Chưa đến hạn');
    assert.equal(fn('2027-01-21', vnMidnightPlus30Ms).status, 'upcoming');
    assert.equal(fn('2027-01-21', vnMidnightPlus30Ms).label, 'Chưa đến hạn');
  }

  // Server finance_hub_summary + 24h reminder RBAC: Payment Accountant vs Lan Anh vs Sales
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/ktthanh@timestravel.vn', {
    email: 'ktthanh@timestravel.vn',
    name: 'Kế toán thanh toán',
    staffRole: 'ops_accountant',
    active: true,
    permissions: { ops_access: true, ops_finance: true, canDisbursePayment: true }
  });
  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales A',
    staffRole: 'sales',
    active: true,
    permissions: { ops_access: true }
  });

  const baseNowMs = Date.parse('2026-12-24T03:00:00Z'); // 10:00 GMT+7 on 2026-12-24
  plat.setDoc('ops_orders/TIMESBK_DUE_OVER', {
    orderCode: 'TIMESBK_DUE_OVER', dataEnv: 'pilot', status: 'confirmed', salesEmail: 'sales1@timestravel.vn',
    primaryServiceName: 'Resort A', totalReceivable: 5000000, actualReceived: 5000000, totalPayable: 4000000, actualPaid: 0,
    paymentDueDate: '2026-12-22'
  });
  plat.setDoc('ops_orders/TIMESBK_DUE_24H', {
    orderCode: 'TIMESBK_DUE_24H', dataEnv: 'pilot', status: 'confirmed', salesEmail: 'sales1@timestravel.vn',
    primaryServiceName: 'Resort B', totalReceivable: 6000000, actualReceived: 6000000, totalPayable: 5000000, actualPaid: 0,
    paymentDueDate: '2026-12-25',
    paymentDeadline: '2026-12-24T15:00:00Z' // 12h away -> within 24h!
  });
  plat.setDoc('ops_orders/TIMESBK_DUE_20D', {
    orderCode: 'TIMESBK_DUE_20D', dataEnv: 'pilot', status: 'confirmed', salesEmail: 'sales1@timestravel.vn',
    primaryServiceName: 'Resort C', totalReceivable: 7000000, actualReceived: 7000000, totalPayable: 5500000, actualPaid: 0,
    paymentDueDate: '2027-01-13' // 20 days away -> Chưa đến hạn
  });

  const payAccJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_pay', email: 'ktthanh@timestravel.vn' });
  const lanAnhJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s1', email: 'sales1@timestravel.vn' });

  const payHub = await (await vouchersMod.onRequestPost({
    request: makeReq(payAccJwt, { action: 'finance_hub_summary', nowMs: baseNowMs }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(payHub.summary.overdueDebtCount, 1);
  assert.equal(payHub.summary.dueSoonDebtCount, 1);
  assert.equal(payHub.summary.upcomingDebtCount, 1);
  assert.equal(payHub.canReceivePaymentDueReminder, true);
  assert.equal(payHub.paymentDueReminder24hCount, 1);
  assert.equal(payHub.paymentDueReminders24h[0].orderCode, 'TIMESBK_DUE_24H');

  // Lan Anh (internal accountant) MUST NOT receive 24h payment reminder
  const lanAnhHub = await (await vouchersMod.onRequestPost({
    request: makeReq(lanAnhJwt, { action: 'finance_hub_summary', nowMs: baseNowMs }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(lanAnhHub.canReceivePaymentDueReminder, false);
  assert.equal(lanAnhHub.paymentDueReminder24hCount, 0);
  assert.deepEqual(lanAnhHub.paymentDueReminders24h, []);

  // Sales MUST NOT receive 24h payment reminder
  const salesHub = await (await vouchersMod.onRequestPost({
    request: makeReq(salesJwt, { action: 'finance_hub_summary', nowMs: baseNowMs }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(salesHub.canReceivePaymentDueReminder, false);
  assert.equal(salesHub.paymentDueReminder24hCount, 0);
  assert.deepEqual(salesHub.paymentDueReminders24h, []);

  // UI: OpsFinanceHubView renders 24h reminder for Payment Accountant, hides for Lan Anh & Sales
  const winHub = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const hostPay = winHub.document.createElement('div');
  const cPay = await hubMod.mountOpsFinanceHubView(hostPay, {
    doc: winHub.document,
    actor: { email: 'ktthanh@timestravel.vn', isStrictAccountant: true, canDisbursePayment: true, canMutateFinanceVouchers: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: { getFinanceHubSummary: async () => ({ summary: { overdueDebtCount: 0, dueSoonDebtCount: 1, paymentDueReminder24hCount: 1 } }) }
  });
  assert.ok(hostPay.querySelector('[data-payment-due-reminder-24h="true"]'), 'Payment Accountant sees 24h reminder strip');
  assert.ok(hostPay.textContent.includes('1 sắp đến hạn'));
  cPay();

  const hostLa = winHub.document.createElement('div');
  const cLa = await hubMod.mountOpsFinanceHubView(hostLa, {
    doc: winHub.document,
    actor: { email: 'dieuhanh.timestravel@gmail.com', isStrictAccountant: true, canMutateFinanceVouchers: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: { getFinanceHubSummary: async () => ({ summary: { overdueDebtCount: 0, dueSoonDebtCount: 1, paymentDueReminder24hCount: 1 } }) }
  });
  assert.equal(hostLa.querySelector('[data-payment-due-reminder-24h="true"]'), null, 'Lan Anh must NOT see 24h reminder strip');
  cLa();
  await winHub.happyDOM.close();

  // UI: OpsReconcileView Cong No renders exact status pills (Quá hạn / Sắp đến hạn / Chưa đến hạn)
  const winRec = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const hostRec = winRec.document.createElement('div');
  const cRec = await recMod.renderOpsReconcileView(hostRec, {
    doc: winRec.document,
    nowMs: baseNowMs,
    actor: { email: 'ktthanh@timestravel.vn', isStrictAccountant: true, canDisbursePayment: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listVouchers: async () => ({ vouchers: [] }),
      listBankTransactions: async () => ({ transactions: [] }),
      listOrders: async () => ({
        orders: [
          { orderCode: 'ORD_OVER', status: 'confirmed', primaryServiceName: 'KS Qua Han', totalPayable: 4000000, actualPaid: 0, paymentDueDate: '2026-12-22' },
          { orderCode: 'ORD_SOON', status: 'confirmed', primaryServiceName: 'KS Sap Han', totalPayable: 5000000, actualPaid: 0, paymentDueDate: '2026-12-26', paymentDeadline: '2026-12-24T15:00:00Z' },
          { orderCode: 'ORD_FAR20', status: 'confirmed', primaryServiceName: 'KS 20 Ngay Nua', totalPayable: 6000000, actualPaid: 0, paymentDueDate: '2027-01-13' }
        ]
      }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] })
    }
  }, { mode: 'congno', debtTab: 'PAYABLE' });

  const overPill = hostRec.querySelector('[data-debt-order="ORD_OVER"] [data-due-status]');
  const soonPill = hostRec.querySelector('[data-debt-order="ORD_SOON"] [data-due-status]');
  const farPill = hostRec.querySelector('[data-debt-order="ORD_FAR20"] [data-due-status]');
  assert.equal(overPill.getAttribute('data-due-status'), 'overdue');
  assert.equal(overPill.textContent.trim(), 'Quá hạn');
  assert.equal(soonPill.getAttribute('data-due-status'), 'due_soon');
  assert.equal(soonPill.textContent.trim(), 'Sắp đến hạn');
  assert.equal(farPill.getAttribute('data-due-status'), 'upcoming');
  assert.equal(farPill.textContent.trim(), 'Chưa đến hạn');
  assert.ok(hostRec.querySelector('[data-payment-due-reminder-24h="true"]'));
  cRec();
  await winRec.happyDOM.close();
});

test('v6.8.33 #14 P1 & P2 [TC03]: 4-source paste guide + separated SUPPLIER_FUND_OFFSET + ellipsis/hover/click-expand on long supplier/customer names', async () => {
  const { renderOpsReconcileView } = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const { mountOpsFinanceHubView } = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  // 1) Paste guide displays 4 standard sources + separated SUPPLIER_FUND_OFFSET
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const host = win.document.createElement('div');
  const cleanup = await renderOpsReconcileView(host, {
    doc: win.document,
    actor: { email: 'ktthanh@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listVouchers: async () => ({
        vouchers: [
          { voucherNo: 'PT3001', voucherType: 'PT', status: 'active', bankTxId: 'GD3001', isVerified: true, amount: 1000000, fundAccountGroup: 'SUPPLIER_FUND_OFFSET', accountGroup: 'SUPPLIER_FUND_OFFSET', exportablePdf: true },
          { voucherNo: 'PT3002', voucherType: 'PT', status: 'active', bankTxId: 'GD3002', isVerified: true, amount: 2000000, fundAccountGroup: 'OTHER_SOURCE', accountGroup: 'OTHER_SOURCE', exportablePdf: true }
        ]
      }),
      listBankTransactions: async () => ({ transactions: [] }),
      listOrders: async () => ({ orders: [] }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] })
    }
  }, { mode: 'thuchi', tab: 'PT' });

  const guide = host.querySelector('[data-reconcile-4-sources-guide="true"]');
  assert.ok(guide, '4-source guide box must render in OpsReconcileView');
  const guideTxt = guide.textContent;
  assert.ok(guideTxt.includes('TK Công ty'));
  assert.ok(guideTxt.includes('TK PL'));
  assert.ok(guideTxt.includes('TK NTS'));
  assert.ok(guideTxt.includes('Nguồn khác'));
  assert.ok(guideTxt.includes('Bù trừ Quỹ/Công nợ NCC'));
  assert.ok(guideTxt.includes('SUPPLIER_FUND_OFFSET'));

  // Clicking SUPPLIER_FUND_OFFSET chip filters ONLY PT3001 and excludes OTHER_SOURCE PT3002
  const offsetChip = host.querySelector('[data-account-group-filter="SUPPLIER_FUND_OFFSET"]');
  assert.ok(offsetChip);
  offsetChip.click();
  assert.ok(host.textContent.includes('PT3001'));
  assert.equal(host.textContent.includes('PT3002'), false, 'SUPPLIER_FUND_OFFSET must be separated from OTHER_SOURCE');
  cleanup();

  // Hub keeps 4 standard chips + separated offset chip
  const hostHub = win.document.createElement('div');
  const cHub = await mountOpsFinanceHubView(hostHub, {
    doc: win.document,
    actor: { email: 'ktthanh@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: { getFinanceHubSummary: async () => ({}) }
  });
  assert.equal(hostHub.querySelectorAll('[data-account-group-chip]').length, 4);
  assert.ok(hostHub.querySelector('[data-offset-group-chip="SUPPLIER_FUND_OFFSET"]'));
  cHub();

  // 2) Long supplier/customer names render ellipsis + title tooltip + click-to-expand
  const longSupplier = 'CÔNG TY CỔ PHẦN KHÁCH SẠN NGHỈ DƯỠNG BIỂN ĐẸP QUỐC TẾ ĐÀ NẴNG — CHI NHÁNH SƠN TRÀ MỞ RỘNG 2027';
  const hostDebt = win.document.createElement('div');
  const cDebt = await renderOpsReconcileView(hostDebt, {
    doc: win.document,
    nowMs: Date.parse('2026-12-24T03:00:00Z'),
    actor: { email: 'ktthanh@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listVouchers: async () => ({ vouchers: [] }),
      listBankTransactions: async () => ({ transactions: [] }),
      listOrders: async () => ({
        orders: [{
          orderCode: 'TIMESBK_LONG',
          status: 'confirmed',
          primaryServiceName: longSupplier,
          guestRepName: 'Nguyễn Trần Bảo Ngọc — Đoàn Công ty TNHH Thương Mại Quốc Tế Á Châu',
          totalReceivable: 12000000,
          actualReceived: 2000000,
          totalPayable: 9000000,
          actualPaid: 0,
          paymentDueDate: '2027-01-10'
        }]
      }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] })
    }
  }, { mode: 'congno', debtTab: 'PAYABLE' });

  const partyEl = hostDebt.querySelector('[data-debt-order="TIMESBK_LONG"] [data-party-full-name]');
  assert.ok(partyEl, 'Long supplier name element must have data-party-full-name');
  assert.equal(partyEl.getAttribute('title'), longSupplier);
  assert.equal(partyEl.style.textOverflow, 'ellipsis');
  assert.equal(partyEl.style.overflow, 'hidden');
  assert.equal(partyEl.style.whiteSpace, 'nowrap');
  assert.equal(partyEl.getAttribute('data-expanded'), 'false');

  // Click expands full name cleanly
  partyEl.click();
  assert.equal(partyEl.getAttribute('data-expanded'), 'true');
  assert.equal(partyEl.style.whiteSpace, 'normal');

  cDebt();
  await win.happyDOM.close();
});

test('v6.8.33 #14 P2 [TC04]: Zero raw bank_transfer / cash / supplier_fund on PDF (OpsVoucherPdf.js & ops-vouchers.js get_pdf_data)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const pdfMod = await importEsm('src', 'views', 'ops', 'OpsVoucherPdf.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Direct OpsVoucherPdf.js formatting checks
  assert.equal(pdfMod.formatPaymentMethodVi('bank_transfer', 'COMPANY_BANK'), 'Chuyển khoản / TK Công ty');
  assert.equal(pdfMod.formatPaymentMethodVi('bank_transfer', 'PL_ACCOUNT'), 'Chuyển khoản / TK PL');
  assert.equal(pdfMod.formatPaymentMethodVi('bank_transfer', 'NTS_ACCOUNT'), 'Chuyển khoản / TK NTS');
  assert.equal(pdfMod.formatPaymentMethodVi('bank_transfer', 'OTHER_SOURCE'), 'Chuyển khoản / Nguồn khác');
  assert.equal(pdfMod.formatPaymentMethodVi('cash'), 'Tiền mặt');
  assert.equal(pdfMod.formatPaymentMethodVi('supplier_fund'), 'Bù trừ Quỹ/Công nợ NCC');
  assert.equal(pdfMod.formatPaymentMethodVi('bank_transfer', 'SUPPLIER_FUND_OFFSET'), 'Bù trừ Quỹ/Công nợ NCC');

  const htmlPt = pdfMod.buildOpsVoucherPrintHtml({
    voucherType: 'PT',
    voucherNo: 'PT8801',
    amount: 5000000,
    status: 'active',
    bankTxId: 'GD8801',
    isVerified: true,
    paymentMethod: 'bank_transfer',
    fundAccountGroup: 'COMPANY_BANK',
    payerName: 'Trần Văn Nam'
  });
  assert.ok(htmlPt.includes('Chuyển khoản / TK Công ty'));
  assert.equal(htmlPt.includes('bank_transfer'), false, 'PDF HTML must contain 0 raw bank_transfer');

  const htmlPcOffset = pdfMod.buildOpsVoucherPrintHtml({
    voucherType: 'PC',
    voucherNo: 'PC8801',
    amount: 3500000,
    status: 'active',
    paymentMethod: 'supplier_fund',
    fundAccountGroup: 'SUPPLIER_FUND_OFFSET',
    receiverName: 'NCC Silk Path'
  });
  assert.ok(htmlPcOffset.includes('Bù trừ Quỹ/Công nợ NCC'));
  assert.equal(htmlPcOffset.includes('supplier_fund'), false);

  // Server get_pdf_data replaces bank_transfer with Vietnamese label
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/ktthanh@timestravel.vn', {
    email: 'ktthanh@timestravel.vn',
    name: 'Kế toán thanh toán',
    staffRole: 'ops_accountant',
    active: true,
    permissions: { ops_access: true, ops_finance: true, canDisbursePayment: true }
  });
  plat.setDoc('ops_orders/TIMESBK8801', {
    orderCode: 'TIMESBK8801',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Trần Văn Nam',
    totalReceivable: 5000000,
    actualReceived: 5000000,
    remainingReceivable: 0
  });
  plat.setDoc('ops_vouchers_cash/PT8801', {
    voucherNo: 'PT8801',
    voucherType: 'PT',
    status: 'active',
    bankTxId: 'GD8801',
    isVerified: true,
    dataEnv: 'pilot',
    orderCode: 'TIMESBK8801',
    amount: 5000000,
    payerName: 'Trần Văn Nam',
    paymentMethod: 'bank_transfer',
    fundAccountGroup: 'PL_ACCOUNT',
    remainingReceivableAfter: 0
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_ktt', email: 'ktthanh@timestravel.vn' });
  const pdfData = await (await vouchersMod.onRequestPost({
    request: makeReq(accJwt, { action: 'get_pdf_data', voucherNo: 'PT8801' }),
    env,
    fetcher: plat.fetcher
  })).json();

  assert.equal(pdfData.ok, true);
  assert.equal(pdfData.receiptPdf.paymentMethod, 'Chuyển khoản / TK PL');
  assert.equal(pdfData.voucher.paymentMethod, 'Chuyển khoản / TK PL');
  assert.equal(JSON.stringify(pdfData).includes('bank_transfer'), false, 'get_pdf_data response must contain 0 raw bank_transfer');

  const renderedFromApi = pdfMod.buildOpsVoucherPrintHtml(pdfData);
  assert.ok(renderedFromApi.includes('Chuyển khoản / TK PL'));
  assert.equal(renderedFromApi.includes('bank_transfer'), false);
});

test('v6.8.33 #14 Hygiene [TC05]: Zero Emoji Unicode & Zero CDN across all 4 owned finance files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/ops-vouchers.js',
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsVoucherPdf.js'
  ]) {
    const src = read(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
