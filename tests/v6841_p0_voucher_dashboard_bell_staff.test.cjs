'use strict';

/**
 * Times Travel CTV v6.8.41 — Wave 1 (`w-sec-staff-fin`) Comprehensive Verification Suite
 * Covers:
 *   TC01 (T22-M01A): P0 PT1000 PDF 403 VOUCHER_NOT_EXPORTABLE + reason UNVERIFIED_OR_PENDING_RECEIPT,
 *                    2-layer requireBankProof lock, valid legacy PT preservation, UI hiding PDF & red badge "CHƯA XÁC NHẬN THU TIỀN" + 0đ Thực thu
 *   TC02 (T22-M01B & T22-M02): Unified computeCanonicalPeriodMetrics (HQ/VPHN/VPĐN/VPPT/ONLINE, HQ!=ONLINE, rawNet null/0/'',
 *                    partially_cancelled .every(), customerRefundPaid, PENDING_PRICE, isVerifiedCashVoucher, 6 blocks in smart_dashboard,
 *                    Founder === Accountant 0đ parity) + RBAC KPI fix (403 KPI_FORBIDDEN for Accountant & Sales, canEditKpi=false)
 *   TC03 (T21-M16A & T22-M01G): Hard 403 on X-TT-Pilot-Persona: ctv & CTV role for all internal ops-comments actions,
 *                    strict targetEmail match on list_ctv_notifications (0 broadcast), 2-way Sales <-> Accountant independent accounts,
 *                    notiFetchEpoch + AbortController + formatPublicStaffTitle in assets/prompt4.js
 *   TC04 (T21-M12 + M23B-D & T22-M01E): PHÂN QUYỀN dynamic headers A:BL (BK/BL ready), @gmail.com & @timestravel.vn W->X->AD,
 *                    EMPTY_EMAIL vs INVALID_EMAIL_FORMAT, HQ (NV001/005/006/007/009), NV003 VPPT, HIST:NV024:29 separated from Thu Hiền NV024,
 *                    0 "thử việc" in public directory across all departments
 *   TC05 (T22-M01F & Hygiene): Security check — ONLY official MB 9991995119999 on CTV/PDF/QR surfaces (0 personal/PL/NTS STK leak)
 *                    + Zero Unicode Emoji hygiene on owned Ops/API files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const { Window } = loadHappyDom();

function makeRsa(kid = 'kid-v6841-sec-staff-fin') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, pem, kid, { uid = 'u1', email = 'user@timestravel.vn', role = 'sales', isSuperAdmin = false } = {}) {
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

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6841-sec-staff-fin-secret',
    ...extra
  };
}

function makeReq(url, jwt, bodyObj, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(bodyObj)
  });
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
      updateTime: '2026-12-24T12:00:00.000Z'
    };
  }

  function setDoc(relPath, obj) {
    docs.set(relPath, structuredClone(obj));
  }

  function getDoc(relPath) {
    return docs.has(relPath) ? structuredClone(docs.get(relPath)) : null;
  }

  function listPrefix(col) {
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
      return new Response(JSON.stringify({ access_token: 'mock-sa-v6841', expires_in: 3600 }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction') && method === 'POST') {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (u.endsWith(':rollback') && method === 'POST') {
      return new Response('{}', { status: 200 });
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
      const [rawPath] = u.slice(idx + '/documents/'.length).split('?');
      const rel = decodeURIComponent(rawPath);
      if (method === 'GET') {
        if (!rel.includes('/')) {
          return new Response(JSON.stringify({ documents: listPrefix(rel) }), { status: 200 });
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
        const next = { ...cur, ...incoming };
        docs.set(rel, next);
        return new Response(JSON.stringify(toFsDoc(rel, next)), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNHANDLED', url: u }), { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

test('v6.8.41 [TC01] T22-M01A (P0 PT1000): 403 VOUCHER_NOT_EXPORTABLE + 2-layer requireBankProof + legacy PT preserved + UI badge & 0đ Thực thu', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const pdfMod = await importEsm('src', 'views', 'ops', 'OpsVoucherPdf.js');
  const { openOpsFinanceDrawer } = await importEsm('src', 'views', 'ops', 'OpsFinanceDrawer.js');
  const { renderOpsReconcileView } = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/kt@timestravel.vn', {
    email: 'kt@timestravel.vn',
    name: 'Kế toán Tổng hợp',
    staffId: 'NV005',
    staffRole: 'ops_accountant',
    branchCode: 'HQ',
    active: true,
    permissions: { ops_access: true, ops_finance: true, ops_orders: true }
  });
  plat.setDoc('ops_orders/TIMESBK1000', {
    orderCode: 'TIMESBK1000',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khách UNC Chưa Xác Nhận',
    totalReceivable: 10000000,
    actualReceived: 5000000,
    remainingReceivable: 5000000,
    totalPayable: 8000000,
    actualPaid: 0
  });

  // Unverified PT1000 (customer sent UNC, NO bankTxId, NO isVerified)
  plat.setDoc('ops_vouchers_cash/PT1000', {
    voucherNo: 'PT1000',
    voucherType: 'PT',
    status: 'active',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK1000',
    amount: 5000000,
    paymentMethod: 'bank_transfer',
    fundAccountGroup: 'COMPANY_BANK'
  });
  // Valid legacy PT with bankTxId
  plat.setDoc('ops_vouchers_cash/PT0999', {
    voucherNo: 'PT0999',
    voucherType: 'PT',
    status: 'active',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK1000',
    amount: 3000000,
    paymentMethod: 'bank_transfer',
    bankTxId: 'GD0999',
    fundAccountGroup: 'COMPANY_BANK'
  });
  // Valid legacy cash PT (approved + createdBy)
  plat.setDoc('ops_vouchers_cash/PT0998', {
    voucherNo: 'PT0998',
    voucherType: 'PT',
    status: 'confirmed',
    approvalStatus: 'approved',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK1000',
    amount: 2000000,
    paymentMethod: 'cash',
    createdBy: 'kt@timestravel.vn'
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_kt', email: 'kt@timestravel.vn', role: 'ops_accountant' });

  // 1. PT1000 get_pdf_data MUST return HTTP 403 + VOUCHER_NOT_EXPORTABLE + UNVERIFIED_OR_PENDING_RECEIPT
  const pt1000Res = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, { action: 'get_pdf_data', voucherNo: 'PT1000' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(pt1000Res.status, 403);
  const pt1000Json = await pt1000Res.json();
  assert.equal(pt1000Json.ok, false);
  assert.equal(pt1000Json.error, 'VOUCHER_NOT_EXPORTABLE');
  assert.equal(pt1000Json.reason, 'UNVERIFIED_OR_PENDING_RECEIPT');
  assert.equal(pt1000Json.exportablePdf, false);

  // 2. Valid legacy PT0999 (bankTxId) & PT0998 (approved cash) MUST still return 200 & render PDF
  for (const okNo of ['PT0999', 'PT0998']) {
    const okRes = await vouchersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, { action: 'get_pdf_data', voucherNo: okNo }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(okRes.status, 200, `Valid legacy ${okNo} must NOT be false-locked`);
    const okJson = await okRes.json();
    assert.equal(okJson.ok, true);
    assert.equal(okJson.exportablePdf, true);
    const html = pdfMod.buildOpsVoucherPrintHtml(okJson);
    assert.ok(html.includes(okNo));
  }

  // 3. Layer 1 UI Lock: create PT bank_transfer with requireBankProof:true & missing bankTxId -> 400 BANK_TX_ID_REQUIRED_FOR_PT
  const uiBlockRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      requireBankProof: true,
      voucherType: 'PT',
      orderCode: 'TIMESBK1000',
      amount: 1000000,
      paymentMethod: 'bank_transfer',
      payerName: 'Khách A',
      reason: 'Thu chuyển khoản thiếu sao kê'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(uiBlockRes.status, 400);
  assert.equal((await uiBlockRes.json()).error, 'BANK_TX_ID_REQUIRED_FOR_PT');

  // 4. Layer 2 Legacy API Compat: create PT bank_transfer WITHOUT requireBankProof & WITHOUT bankTxId -> created as isVerified:false, exportablePdf:false
  const legacyRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucherType: 'PT',
      orderCode: 'TIMESBK1000',
      amount: 1000000,
      paymentMethod: 'bank_transfer',
      payerName: 'Khách Legacy',
      reason: 'Legacy API create without bankTxId'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(legacyRes.status, 200);
  const legacyJson = await legacyRes.json();
  assert.equal(legacyJson.voucher.isVerified, false);
  assert.equal(legacyJson.voucher.exportablePdf, false);
  const legacyPdfTry = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, { action: 'get_pdf_data', voucherNo: legacyJson.voucher.voucherNo }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(legacyPdfTry.status, 403);
  assert.equal((await legacyPdfTry.json()).error, 'VOUCHER_NOT_EXPORTABLE');

  // 5. UI Verification: OpsFinanceDrawer hides PDF for PT1000, shows red badge "CHƯA XÁC NHẬN THU TIỀN" & 0đ Thực thu
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const root = win.document.createElement('div');
  win.document.body.appendChild(root);
  const unverifiedList = [
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'active', orderCode: 'TIMESBK1000', amount: 5000000, paymentMethod: 'bank_transfer' }
  ];
  const createCalls = [];
  const drawer = openOpsFinanceDrawer(
    { orderCode: 'TIMESBK1000', totalReceivable: 10000000, actualReceived: 5000000, totalPayable: 8000000, actualPaid: 0, orderProfit: 2000000, netMissingCount: 0 },
    {
      doc: win.document,
      actor: { email: 'kt@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
      client: {
        listVouchers: async () => ({ ok: true, vouchers: unverifiedList }),
        createVoucher: async (p) => { createCalls.push(p); return { ok: true, voucher: {} }; }
      },
      onToast: () => {}
    },
    root
  );
  await new Promise((r) => setTimeout(r, 40));

  const ptSection = root.querySelector('[data-voucher-section="PT"]');
  assert.ok(ptSection);
  assert.equal(Array.from(ptSection.querySelectorAll('button')).filter((b) => /Xuất/i.test(b.textContent)).length, 0, 'PT1000 must have 0 Export PDF buttons');
  const unvBadge = ptSection.querySelector('[data-unverified-receipt="true"]');
  assert.ok(unvBadge, 'Unverified PT1000 must show red badge');
  assert.equal(unvBadge.textContent.trim(), 'CHƯA XÁC NHẬN THU TIỀN');
  const actualRecRow = root.querySelector('[data-fin-row="actualReceived"]');
  assert.ok(actualRecRow && actualRecRow.textContent.includes('0đ'), `Thực thu must be 0đ when only unverified PT1000 exists, got: ${actualRecRow?.textContent}`);

  // UI create PT sends requireBankProof: true
  const openPtFormBtn = root.querySelector('[data-action="create-pt"]');
  assert.ok(openPtFormBtn);
  openPtFormBtn.click();
  const ptForm = root.querySelector('[data-voucher-form="PT"]');
  assert.ok(ptForm);
  const inputs = ptForm.querySelectorAll('input');
  inputs[0].value = '1000000';
  for (const inp of inputs) {
    if (inp.placeholder && /Họ tên|Nguyễn/i.test(inp.placeholder)) inp.value = 'Khách Test';
  }
  const ta = ptForm.querySelector('textarea');
  if (ta) ta.value = 'Thu tiền đơn';
  ptForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(createCalls.length, 1);
  assert.equal(createCalls[0].requireBankProof, true, 'OpsFinanceDrawer UI create PT must send requireBankProof: true');
  drawer.close();

  // OpsReconcileView moves unverified PT1000 out of PT tab into PTC tab with red badge "CHƯA XÁC NHẬN THU TIỀN" & 0 PDF buttons
  const hostRec = win.document.createElement('div');
  win.document.body.appendChild(hostRec);
  const cleanupRec = await renderOpsReconcileView(hostRec, {
    doc: win.document,
    actor: { email: 'kt@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listVouchers: async () => ({ vouchers: unverifiedList }),
      listBankTransactions: async () => ({ transactions: [] }),
      listOrders: async () => ({ orders: [] }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] })
    }
  }, { mode: 'thuchi', tab: 'PTC' });
  assert.ok(hostRec.textContent.includes('PT1000'));
  assert.ok(hostRec.textContent.includes('CHƯA XÁC NHẬN THU TIỀN'));
  assert.equal(Array.from(hostRec.querySelectorAll('button')).filter((b) => /Xuất PDF/i.test(b.textContent)).length, 0);
  cleanupRec();
  await win.happyDOM.close();
});

test('v6.8.41 [TC02] T22-M01B & T22-M02: Canonical Dashboard (5 branches HQ!=ONLINE, .every() partial cancel, refund, PENDING_PRICE, 6 blocks) & RBAC KPI 403 for Accountant', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const { renderOpsKpiTargetsView } = await importEsm('src', 'views', 'ops', 'OpsFinanceDrawer.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn', name: 'Mai Khánh Linh', staffId: 'NV001', staffRole: 'founder', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/kt@timestravel.vn', {
    email: 'kt@timestravel.vn', name: 'Kế toán Tổng hợp', staffId: 'NV005', staffRole: 'ops_accountant', branchCode: 'HQ', active: true,
    permissions: { ops_access: true, ops_finance: true, ops_orders: true }
  });
  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn', name: 'Sales HQ', staffId: 'NV009', staffRole: 'sales', branchCode: 'HQ', active: true,
    permissions: { ops_access: true, ops_orders: true }
  });
  plat.setDoc('ops_staff_profiles/NV009', {
    staffId: 'NV009', fullName: 'Sales HQ', email: 'sales1@timestravel.vn', branchCode: 'HQ', staffRole: 'sales', active: true
  });

  // 1. HQ order with customerRefundPaid (10M rev, 7M net, 10M received, 2M refunded -> netReceived=8M, receivable=2M)
  plat.setDoc('ops_orders/TIMESBK_HQ1', {
    orderCode: 'TIMESBK_HQ1', dataEnv: 'pilot', status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn', salesStaffId: 'NV009', branch: 'Trụ sở', branchCode: 'HQ',
    totalReceivable: 10000000, actualReceived: 10000000, customerRefundPaid: 2000000,
    totalNet: 7000000, totalPayable: 7000000, actualPaid: 7000000, orderProfit: 3000000, netMissingCount: 0,
    bookedDate: '2026-12-10', checkIn: '2026-12-20'
  });
  // 2. ONLINE order (MUST stay separate from HQ!)
  plat.setDoc('ops_orders/TIMESBK_ONL1', {
    orderCode: 'TIMESBK_ONL1', dataEnv: 'pilot', status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn', salesStaffId: 'NV009', branch: 'Online', branchCode: 'ONLINE',
    totalReceivable: 8000000, actualReceived: 8000000, totalNet: 6000000, totalPayable: 6000000, actualPaid: 6000000,
    orderProfit: 2000000, netMissingCount: 0, bookedDate: '2026-12-11', checkIn: '2026-12-21'
  });
  // 3. partially_cancelled order with 2 active items: item 1 has NET, item 2 missing NET -> .every() MUST mark hasMissingNet=true (0 fake profit!)
  plat.setDoc('ops_orders/TIMESBK_PART1', {
    orderCode: 'TIMESBK_PART1', dataEnv: 'pilot', status: 'partially_cancelled',
    salesEmail: 'sales1@timestravel.vn', salesStaffId: 'NV009', branchCode: 'VPĐN',
    totalReceivable: 12000000, actualReceived: 4000000, totalNet: 0, totalPayable: 0, actualPaid: 0,
    bookedDate: '2026-12-12', checkIn: '2026-12-22'
  });
  plat.setDoc('ops_order_items/TIMESBK_PART1_1', { orderCode: 'TIMESBK_PART1', itemId: 'i1', itemStatus: 'confirmed', lineSellTotal: 5000000, itemNetTotal: 4000000 });
  plat.setDoc('ops_order_items/TIMESBK_PART1_2', { orderCode: 'TIMESBK_PART1', itemId: 'i2', itemStatus: 'confirmed', lineSellTotal: 4000000, itemNetTotal: null });
  plat.setDoc('ops_order_items/TIMESBK_PART1_3', { orderCode: 'TIMESBK_PART1', itemId: 'i3', itemStatus: 'cancelled', lineSellTotal: 3000000, itemNetTotal: 2000000 });
  // 4. Order with rawNet === null (must NOT generate fake profit = revenue!)
  plat.setDoc('ops_orders/TIMESBK_NONET', {
    orderCode: 'TIMESBK_NONET', dataEnv: 'pilot', status: 'confirmed',
    salesEmail: 'sales1@timestravel.vn', salesStaffId: 'NV009', branchCode: 'VPPT',
    totalReceivable: 6000000, actualReceived: 0, totalNet: null, totalPayable: null, actualPaid: 0,
    bookedDate: '2026-12-13', checkIn: '2026-12-23'
  });
  // 5. PENDING_PRICE order (totalReceivable: null -> 0 revenue, 0 fake profit, counted in pending_price attention point)
  plat.setDoc('ops_orders/TIMESBK_PEND1', {
    orderCode: 'TIMESBK_PEND1', dataEnv: 'pilot', status: 'draft_unsent', pricingStatus: 'PENDING_PRICE',
    salesEmail: 'sales1@timestravel.vn', salesStaffId: 'NV009', branchCode: 'VPHN',
    totalReceivable: null, actualReceived: 0, totalNet: null, totalPayable: null, actualPaid: 0,
    bookedDate: '2026-12-14', checkIn: '2026-12-25'
  });

  // Unverified PT1000 voucher vs verified PT2000 voucher in period
  plat.setDoc('ops_vouchers_cash/PT1000', {
    voucherNo: 'PT1000', voucherType: 'PT', status: 'active', dataEnv: 'pilot',
    orderCode: 'TIMESBK_NONET', amount: 6000000, paymentMethod: 'bank_transfer', voucherDate: '2026-12-13'
  });
  plat.setDoc('ops_vouchers_cash/PT2000', {
    voucherNo: 'PT2000', voucherType: 'PT', status: 'active', dataEnv: 'pilot', bankTxId: 'GD2000',
    orderCode: 'TIMESBK_HQ1', amount: 10000000, paymentMethod: 'bank_transfer', voucherDate: '2026-12-10'
  });

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_f', email: 'founder@timestravel.vn', role: 'founder' });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_kt', email: 'kt@timestravel.vn', role: 'ops_accountant' });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s', email: 'sales1@timestravel.vn', role: 'sales' });

  const fRes = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, { action: 'smart_dashboard', period: '2026-12' }),
    env, fetcher: plat.fetcher
  })).json();
  const aRes = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, { action: 'smart_dashboard', period: '2026-12' }),
    env, fetcher: plat.fetcher
  })).json();
  const sRes = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', salesJwt, { action: 'smart_dashboard', period: '2026-12' }),
    env, fetcher: plat.fetcher
  })).json();

  // Exact Founder === Accountant parity (0đ delta)
  assert.deepEqual(aRes.kpis, fRes.kpis);
  assert.deepEqual(aRes.businessDebt, fRes.businessDebt);
  assert.deepEqual(aRes.branchProfitBreakdown, fRes.branchProfitBreakdown);
  assert.deepEqual(aRes.orderBreakdown, fRes.orderBreakdown);

  // Verify exact numbers:
  // Revenue = 10M (HQ) + 8M (ONLINE) + 9M (PART1 active 5M+4M) + 6M (NONET) + 0 (PEND1) = 33M
  // Order Profit = 3M (HQ) + 2M (ONLINE) = 5M (PART1 & NONET excluded due to missing NET!)
  assert.equal(fRes.kpis.revenueVnd, 33000000);
  assert.equal(fRes.kpis.orderProfitVnd, 5000000);
  assert.equal(fRes.kpis.incompleteNetOrdersCount, 2, 'PART1 (.every()) & NONET (null) must both count as incomplete NET');
  // Customer receivable = (10M - (10M - 2M refund)) + (8M - 8M) + (9M - 4M) + (6M - 0) + 0 = 2M + 0 + 5M + 6M = 13M
  assert.equal(fRes.businessDebt.customerReceivableVnd, 13000000);
  // Verified period cashflow excludes unverified PT1000 (6M) -> ONLY PT2000 (10M)!
  assert.equal(fRes.periodCashflow.verifiedReceiptsVnd, 10000000);

  // 5 Canonical branches strictly separating ONLINE from HQ
  assert.deepEqual(fRes.branchProfitBreakdown.map((b) => b.branchCode), ['HQ', 'VPHN', 'VPĐN', 'VPPT', 'ONLINE']);
  const byBr = new Map(fRes.branchProfitBreakdown.map((b) => [b.branchCode, b]));
  assert.equal(byBr.get('HQ').orderProfitVnd, 3000000);
  assert.equal(byBr.get('HQ').branchLabel, 'Trụ sở');
  assert.equal(byBr.get('ONLINE').orderProfitVnd, 2000000);
  assert.equal(byBr.get('ONLINE').branchLabel, 'Online');

  // Filtering by branch='HQ' excludes ONLINE completely!
  const hqOnly = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, { action: 'smart_dashboard', period: '2026-12', branch: 'HQ' }),
    env, fetcher: plat.fetcher
  })).json();
  assert.equal(hqOnly.kpis.revenueVnd, 10000000);
  assert.equal(hqOnly.kpis.orderProfitVnd, 3000000);

  // All 6 operational blocks present
  assert.equal(sRes.actorSummary.branchCode, 'HQ');
  assert.equal(sRes.actorSummary.branchLabel, 'Trụ sở');
  assert.equal(fRes.attentionPoints.length, 7);
  const attnByKey = new Map(fRes.attentionPoints.map((x) => [x.key, x]));
  assert.equal(attnByKey.get('pending_price').count, 1);
  assert.equal(attnByKey.get('missing_net').count, 2);
  assert.ok(attnByKey.get('missing_net').filterParams.dateFrom === '2026-12-01');
  assert.ok(sRes.salesTodo && sRes.salesTodo.todoCounts);
  assert.equal(fRes.orderBreakdown.length, 5);
  assert.equal(typeof fRes.meta.truncatedOrders, 'boolean');

  // RBAC KPI Vulnerability Fix: Accountant & Sales MUST have canEditKpi === false & HTTP 403 KPI_FORBIDDEN!
  assert.equal(fRes.canEditKpi, true, 'Founder can edit KPI');
  assert.equal(aRes.canEditKpi, false, 'Accountant MUST NOT have canEditKpi');
  assert.equal(sRes.canEditKpi, false, 'Sales MUST NOT have canEditKpi');

  const accSaveKpi = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, {
      action: 'save_kpi_targets', staffId: 'NV009', branch: 'HQ', periodYm: '2026-12', targetVnd: 50000000
    }),
    env, fetcher: plat.fetcher
  });
  assert.equal(accSaveKpi.status, 403, 'Accountant save_kpi_targets MUST return HTTP 403');
  assert.equal((await accSaveKpi.json()).error, 'KPI_FORBIDDEN');

  const accListKpi = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, { action: 'list_kpi_targets', ym: '2026-12' }),
    env, fetcher: plat.fetcher
  })).json();
  assert.equal(accListKpi.canEdit, false);

  // UI OpsFinanceDrawer renderOpsKpiTargetsView hides Save KPI button for Accountant
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const hostKpi = win.document.createElement('div');
  win.document.body.appendChild(hostKpi);
  const cleanupKpi = await renderOpsKpiTargetsView(hostKpi, {
    doc: win.document,
    actor: { email: 'kt@timestravel.vn', isStrictAccountant: true, isAccountant: true },
    client: { listKpiTargets: async () => ({ ok: true, canEdit: false, targets: {}, staffList: [], periodHasData: false }) }
  });
  assert.equal(hostKpi.querySelector('[data-action="save-kpi"]'), null, 'Accountant must NOT see Save KPI button');
  cleanupKpi();
  await win.happyDOM.close();
});

test('v6.8.41 [TC03] T21-M16A & T22-M01G: Hard 403 X-TT-Pilot-Persona:ctv, strict targetEmail on CTV bell (0 broadcast), 2-way Sales<->Accountant independent accounts & prompt4.js guards', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commentsMod = await importEsm('functions', 'api', 'ops-comments.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('portal_admins/founder@timestravel.vn', { email: 'founder@timestravel.vn', name: 'Founder', staffRole: 'founder', isSuperAdmin: true, active: true });
  plat.setDoc('portal_admins/sales.indep@timestravel.vn', { email: 'sales.indep@timestravel.vn', name: 'Sales Độc Lập', staffId: 'NV012', staffRole: 'sales', branchCode: 'VPĐN', active: true });
  plat.setDoc('portal_admins/kt.indep@timestravel.vn', { email: 'kt.indep@timestravel.vn', name: 'Kế toán Độc Lập', staffId: 'NV006', staffRole: 'tax_accountant', isAccountant: true, branchCode: 'HQ', active: true, permissions: { ops_access: true, ops_finance: true, ops_orders: true } });
  plat.setDoc('ops_staff_profiles/NV012', { staffId: 'NV012', fullName: 'Sales Độc Lập', email: 'sales.indep@timestravel.vn', branchCode: 'VPĐN', active: true });
  plat.setDoc('ops_orders/TIMESBK_2WAY', {
    orderCode: 'TIMESBK_2WAY', dataEnv: 'pilot', status: 'confirmed',
    salesEmail: 'sales.indep@timestravel.vn', salesStaffId: 'NV012', branchCode: 'VPĐN'
  });

  // Seed 2 CTV notifications: 1 exact targetEmail, 1 missing targetEmail (broadcast trap!)
  plat.setDoc('ops_notifications/notif_ctv_exact', {
    notificationId: 'notif_ctv_exact', dataEnv: 'pilot', type: 'ctv_request_reply',
    audience: 'ctv', internalOnly: false, targetEmail: 'ctv.real@gmail.com', targetRole: 'ctv',
    title: 'Phản hồi riêng cho CTV Real', createdAt: '2026-12-24T10:00:00Z'
  });
  plat.setDoc('ops_notifications/notif_ctv_broadcast_trap', {
    notificationId: 'notif_ctv_broadcast_trap', dataEnv: 'pilot', type: 'ctv_request_reply',
    audience: 'ctv', internalOnly: false, targetEmail: '', targetRole: 'ctv',
    title: 'Broadcast không targetEmail — PHẢI BỊ CHẶN', createdAt: '2026-12-24T10:01:00Z'
  });

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_f', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s12', email: 'sales.indep@timestravel.vn', role: 'sales' });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_kt6', email: 'kt.indep@timestravel.vn', role: 'tax_accountant' });
  const ctvJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_ctv', email: 'ctv.real@gmail.com', role: 'ctv' });

  // 1. X-TT-Pilot-Persona: ctv MUST be hard-blocked 403 on ALL internal ops-comments actions
  for (const internalAction of ['list', 'add', 'update_edit_request', 'list_notifications', 'mark_notifications_read', 'run_threshold_sweep']) {
    const res = await commentsMod.onRequestPost({
      request: makeReq(
        'https://ctv.timestravel.vn/api/ops-comments',
        founderJwt,
        { action: internalAction, orderCode: 'TIMESBK_2WAY', body: 'test' },
        { 'X-TT-Pilot-Persona': 'ctv' }
      ),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `X-TT-Pilot-Persona: ctv must be 403 for internal action "${internalAction}"`);
    assert.equal((await res.json()).error, 'CTV_INTERNAL_BELL_FORBIDDEN');
  }

  // 2. list_ctv_notifications strictly requires targetEmail === actorEmail (0 broadcast)
  const ctvNotiRes = await (await commentsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-comments', ctvJwt, { action: 'list_ctv_notifications', dataEnv: 'pilot' }),
    env, fetcher: plat.fetcher
  })).json();
  assert.equal(ctvNotiRes.ok, true);
  assert.deepEqual(ctvNotiRes.notifications.map((n) => n.notificationId), ['notif_ctv_exact'], 'Missing targetEmail notification must NEVER broadcast to CTV');

  // 3. 2-way comments across 2 independent accounts: Sales -> Accountant (tax_accountant) -> Sales
  const c1 = await (await commentsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-comments', salesJwt, {
      action: 'add', orderCode: 'TIMESBK_2WAY', body: 'Sales gửi kế toán kiểm tra'
    }),
    env, fetcher: plat.fetcher
  })).json();
  assert.equal(c1.ok, true);

  const accBell = await (await commentsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-comments', accJwt, { action: 'list_notifications', dataEnv: 'pilot' }),
    env, fetcher: plat.fetcher
  })).json();
  assert.equal(accBell.unreadCount, 1, 'Independent Accountant must receive Sales comment bell');
  assert.equal(accBell.notifications[0].orderCode, 'TIMESBK_2WAY');

  const c2 = await (await commentsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-comments', accJwt, {
      action: 'add', orderCode: 'TIMESBK_2WAY', body: 'Kế toán phản hồi cho Sales'
    }),
    env, fetcher: plat.fetcher
  })).json();
  assert.equal(c2.ok, true);

  const salesBell = await (await commentsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-comments', salesJwt, { action: 'list_notifications', dataEnv: 'pilot' }),
    env, fetcher: plat.fetcher
  })).json();
  assert.equal(salesBell.unreadCount, 1, 'Independent Sales must receive Accountant reply bell');
  assert.equal(salesBell.notifications[0].commentId, c2.comment.commentId);

  // 4. assets/prompt4.js contains notiFetchEpoch, AbortController & formatPublicStaffTitle in renderContactList
  const p4Src = read('assets/prompt4.js');
  assert.ok(p4Src.includes('notiFetchEpoch'), 'assets/prompt4.js must use notiFetchEpoch anti-race guard');
  assert.ok(p4Src.includes('AbortController'), 'assets/prompt4.js must abort stale notification fetches');
  assert.ok(p4Src.includes('resetOpsNotiStateForCtv'), 'assets/prompt4.js must wipe opsNotiState in CTV/CTV Pilot mode');
  assert.ok(p4Src.includes('formatPublicStaffTitle(s.role'), 'renderContactList must sanitize public staff titles');
});

test('v6.8.41 [TC04] T21-M12 + M23B-D & T22-M01E: PHÂN QUYỀN A:BL (BK/BL), @gmail.com W->X->AD, EMPTY_EMAIL vs INVALID_EMAIL_FORMAT, HQ/VPPT, HIST:NV024:29 & 0 "thử việc" in public directory', async () => {
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');

  assert.equal(staffMod.PHAN_QUYEN_RANGE_A_BL, 'A:BL');
  assert.equal(staffMod.PHAN_QUYEN_MAX_COLS, 64);

  // Build 64-column A:BL header & rows
  const headers64 = Array.from({ length: 64 }, (_, i) => `C${i + 1}`);
  headers64[1] = 'MÃ NV';
  headers64[2] = 'HỌ TÊN';
  headers64[3] = 'VĂN PHÒNG';
  headers64[4] = 'TRẠNG THÁI';
  headers64[17] = 'CHỐT QUYỀN';
  headers64[18] = 'CHỨC VỤ';
  headers64[19] = 'EMAIL ĐĂNG NHẬP';
  headers64[20] = 'EMAIL CÔNG VIỆC';
  headers64[21] = 'SĐT CÔNG VIỆC';
  headers64[22] = 'ZALO CÔNG VIỆC';
  headers64[29] = 'EMAIL BỔ SUNG';
  headers64[36] = 'KHÓA ỔN ĐỊNH';
  headers64[62] = 'BK';
  headers64[63] = 'BL';

  const makeRow64 = (ov = {}) => {
    const row = Array(64).fill('');
    row[1] = ov.staffId || '';
    row[2] = ov.fullName || '';
    row[3] = ov.branch || '';
    row[4] = ov.status || 'ĐANG LÀM';
    row[17] = ov.approvedR !== undefined ? ov.approvedR : true;
    row[18] = ov.title || 'Sales thử việc';
    row[19] = ov.loginEmail || '';
    row[20] = ov.workEmail || '';
    row[21] = ov.workPhone || '0901234567';
    row[22] = ov.workZalo || '0901234567';
    row[29] = ov.colAD || '';
    row[36] = ov.AK || ov.staffId || '';
    row[62] = ov.colBK || '';
    row[63] = ov.colBL || '';
    return row;
  };

  const rawRows = [
    makeRow64({ staffId: 'NV001', fullName: 'Mai Khánh Linh', branch: 'Trụ sở', loginEmail: 'founder@timestravel.vn', colBK: 'sig_v1', colBL: 'ext_meta' }),
    makeRow64({ staffId: 'NV003', fullName: 'Quản lý Phú Thọ', branch: '', loginEmail: 'nv003.pt@gmail.com' }),
    makeRow64({ staffId: 'NV006', fullName: 'Kế toán Thuế', branch: '', colAD: 'ketoanthue.tt@gmail.com', title: 'Kế toán thử việc' }),
    makeRow64({ staffId: 'NV024', fullName: 'Thu Hiền', branch: 'VP Đà Nẵng', loginEmail: 'thuhien@timestravel.vn', AK: 'NV024', title: 'Sales thử việc' }),
    makeRow64({ staffId: 'NV024', fullName: 'Cựu NV024', branch: 'VP Đà Nẵng', status: 'ĐÃ NGHỈ', loginEmail: '', AK: 'HIST:NV024:29' })
  ];

  const parsed = staffMod.parsePhanQuyenRowsByHeaders(headers64, rawRows);
  assert.equal(parsed[0].branchCode, 'HQ');
  assert.equal(parsed[0].colBK, 'sig_v1');
  assert.equal(parsed[0].colBL, 'ext_meta');
  assert.equal(parsed[1].branchCode, 'VPPT', 'NV003 must resolve to VPPT');
  assert.equal(parsed[1].email, 'nv003.pt@gmail.com', 'Active @gmail.com must be accepted');
  assert.equal(parsed[2].branchCode, 'HQ', 'NV006 must resolve to HQ');
  assert.equal(parsed[2].email, 'ketoanthue.tt@gmail.com', 'Email fallback AD must resolve');

  // Classify rows: Thu Hiền NV024 MUST NOT falsely collide with HIST:NV024:29!
  const classified = staffMod.classifyStaffImportRows(
    [
      ...parsed,
      { rowNumber: 30, staffId: 'NV098', fullName: 'NV Thiếu Email', branch: 'VPĐN', status: 'ĐANG LÀM', email: '' },
      { rowNumber: 31, staffId: 'NV099', fullName: 'NV Sai Email', branch: 'VPĐN', status: 'ĐANG LÀM', email: 'not-an-email' }
    ],
    [],
    { strictRequireStaffId: true }
  );
  const keepIds = classified.buckets.keep_code.map((x) => x.staffId);
  assert.ok(keepIds.includes('NV024'), 'Active Thu Hiền NV024 must NOT be falsely locked by HIST:NV024:29');
  assert.ok(keepIds.includes('NV003'));
  assert.ok(keepIds.includes('NV006'));

  // Distinct email error codes: EMPTY_EMAIL vs INVALID_EMAIL_FORMAT
  const errBySid = new Map(classified.errorRows.map((e) => [e.staffId, e]));
  assert.equal(errBySid.get('NV098').reasonCode, 'EMPTY_EMAIL');
  assert.equal(errBySid.get('NV099').reasonCode, 'INVALID_EMAIL_FORMAT');

  // buildPhanQuyenDiffPreview returns A:BL metadata + HQ label + preserves HIST:NV024:29
  const diff = staffMod.buildPhanQuyenDiffPreview(rawRows, [], { headers: headers64 });
  assert.equal(diff.range, 'A:BL');
  assert.equal(diff.schemaVersion, 'phan_quyen_64col_a_bl');
  assert.equal(diff.summary.historicalKeyCount, 1);
  const nv001Diff = diff.rows.find((r) => r.staffId === 'NV001');
  assert.equal(nv001Diff.branchCode, 'HQ');
  assert.equal(nv001Diff.branchLabel, 'Trụ sở');
  assert.equal(nv001Diff.colBK, 'sig_v1');

  // Public work directory strips "thử việc" / "thực tập" / "intern" across ALL departments (while preserving HR title)
  const hrProfiles = [
    { staffId: 'NV024', fullName: 'Thu Hiền', title: 'Sales thử việc', role: 'sales', branch: 'VPĐN', status: 'active', workEmail: 'thuhien@timestravel.vn', workPhone: '0901111111' },
    { staffId: 'NV006', fullName: 'Kế toán Thuế', title: 'Kế toán thử việc', role: 'accountant', branch: 'HQ', status: 'active', workEmail: 'kt@timestravel.vn', workPhone: '0902222222' },
    { staffId: 'NV030', fullName: 'NV Sản phẩm', title: 'Sản phẩm (thử việc)', role: 'product', branch: 'HQ', status: 'active', workEmail: 'sp@timestravel.vn', workPhone: '0903333333' },
    { staffId: 'NV031', fullName: 'NV Marketing', title: 'Marketing Intern', role: 'marketing', branch: 'VPHN', status: 'active', workEmail: 'mkt@timestravel.vn', workPhone: '0904444444' }
  ];
  const pubDir = staffMod.exportCleanWorkDirectory(hrProfiles);
  assert.equal(pubDir.entries.length, 4);
  for (const entry of pubDir.entries) {
    assert.equal(/thử\s*việc|thu\s*viec|thực\s*tập|intern|probation/i.test(entry.title), false, `Public title must have 0 probation words: "${entry.title}"`);
  }
  assert.equal(pubDir.entries[0].title, 'Sales');
  assert.equal(pubDir.entries[1].title, 'Kế toán');
  assert.equal(pubDir.entries[2].title, 'Sản phẩm');
  assert.equal(pubDir.entries[3].title, 'Marketing');
  assert.equal(hrProfiles[0].title, 'Sales thử việc', 'Original HR profile title must remain untouched');
});

test('v6.8.41 [TC05] T22-M01F Security & Hygiene: ONLY official MB 9991995119999 on public CTV/PDF/QR surfaces (0 personal/PL/NTS STK leak) + Zero Emoji on owned Ops files', async () => {
  const qrEdge = await importEsm('functions', '_lib', 'qrSvgEdge.js');
  const vietQr = await importEsm('src', 'utils', 'OpsVietQr.js');

  assert.equal(qrEdge.OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber, '9991995119999');
  assert.equal(qrEdge.OFFICIAL_COMPANY_PAYMENT_ACCOUNT.bankBin, '970422');
  assert.equal(vietQr.OFFICIAL_COMPANY_MB_ACCOUNT.accountNumber, '9991995119999');

  // Public CTV portal, PDF, QR & quote surfaces must NEVER hardcode personal / PL / NTS bank account numbers
  const publicFiles = [
    'assets/prompt4.js',
    'src/views/ops/OpsVoucherPdf.js',
    'src/utils/OpsVietQr.js',
    'functions/_lib/qrSvgEdge.js',
    'functions/q/[[token]].js'
  ];
  const forbiddenPersonalStkPatterns = [
    /\b(?:TK\s*(?:PL|NTS)\s*[:\-]?\s*\d{6,})\b/i,
    /\b(?:190\d{10,}|0041\d{8,})\b/
  ];
  for (const rel of publicFiles) {
    const src = read(rel);
    for (const re of forbiddenPersonalStkPatterns) {
      assert.equal(re.test(src), false, `Forbidden personal/PL/NTS STK pattern ${re} leaked in ${rel}`);
    }
  }

  // Zero Unicode Emoji across all owned Ops/API files
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const ownedOpsFiles = [
    'functions/api/ops-comments.js',
    'functions/api/ops-vouchers.js',
    'functions/api/ops-reports.js',
    'functions/api/ops-staff.js',
    'functions/api/ops-reconcile.js',
    'src/views/ops/OpsVoucherPdf.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsFinanceDrawer.js'
  ];
  for (const rel of ownedOpsFiles) {
    const src = read(rel);
    assert.equal(emojiRe.test(src), false, `Zero Unicode Emoji violated in ${rel}`);
  }
});
