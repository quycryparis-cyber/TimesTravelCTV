/**
 * Times Travel CTV v6.8.28 — W1F Ops Finance & Dashboard Pilot Fixes Test Suite
 * Verifies:
 *   TC01: Pilot Bug A — Fail-Closed branch scoping in ops-vouchers, ops-commissions, ops-reports
 *         (Da Nang manager sees 0 Phu Tho / 0 missing-branch records, resolves staffBranchByEmail)
 *   TC02: Pilot Bug B — TIMESBK9126 Hybrid Lock + Lazy Pre-flight Hydration (PTC9001 vs PT1000),
 *         409 PENDING_PTC_DUPLICATE_GUARD, audited independent installment bypass, activePendingPtcNos sync
 *         across ops-vouchers & ops-reconcile, and exportablePdf: false + 409 VOUCHER_NOT_EXPORTABLE
 *   TC03: Pilot Bug C — Unified pendingCommissionCount parity across ops-reports (Dashboard),
 *         ops-commissions (Board), and ops-vouchers (Finance Hub) + complete filterParams
 *   TC04: Static hygiene & Zero-Emoji audit on all 4 modified backend files
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

async function importEsm(...segments) {
  const fullPath = path.join(ROOT, ...segments);
  return import(pathToFileURL(fullPath).href);
}

function makeRsa(kid) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function mintJwt(pem, kid, { uid = 'u1', email = 'user@timestravel.vn' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const payload = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    iat: now - 10,
    exp: now + 3600
  }));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput), pem);
  return `${signingInput}.${b64url(sig)}`;
}

function makeReq(url, jwt, bodyObj) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json'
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
      updateTime: new Date().toISOString()
    };
  }

  function setDoc(relPath, obj) {
    docs.set(relPath, JSON.parse(JSON.stringify(obj)));
  }

  function getDoc(relPath) {
    return docs.has(relPath) ? JSON.parse(JSON.stringify(docs.get(relPath))) : null;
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

  async function fetcher(url, init = {}) {
    const u = String(url || '');
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken@system.gserviceaccount.com') || u.includes('jwk')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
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
    if (u.endsWith(':runQuery') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const col = sq.from?.[0]?.collectionId || '';
      const ff = sq.where?.fieldFilter || {};
      const fieldPath = ff.field?.fieldPath || '';
      const op = ff.op || '';
      const rawVal = ff.value || {};
      const all = listPrefix(col);
      const matched = [];
      for (const rawDoc of all) {
        const parsed = edgeAuth.parseFirestoreDoc(rawDoc) || {};
        const actual = parsed[fieldPath];
        if (op === 'EQUAL') {
          const expected = edgeAuth.parseFirestoreDoc({ fields: { v: rawVal } })?.v;
          if (String(actual ?? '') === String(expected ?? '')) {
            matched.push({ document: rawDoc });
          }
        } else if (op === 'IN') {
          const arr = (rawVal.arrayValue?.values || []).map((x) => edgeAuth.parseFirestoreDoc({ fields: { v: x } })?.v);
          if (actual !== undefined && actual !== null && arr.map(String).includes(String(actual))) {
            matched.push({ document: rawDoc });
          }
        }
      }
      return new Response(JSON.stringify(matched.length ? matched : [{ readTime: new Date().toISOString() }]), { status: 200 });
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

    return new Response(JSON.stringify({ error: 'UNHANDLED_MOCK_URL', url: u }), { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

const SHARED_RSA = makeRsa('kid-v6828-w1f');

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6828-w1f-secret'
  };
}

test('v6.8.28 [TC01] Pilot Bug A: Fail-Closed branch scope across ops-vouchers, ops-commissions & ops-reports', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/mgr.dn@timestravel.vn', {
    email: 'mgr.dn@timestravel.vn',
    name: 'Quản lý Đà Nẵng',
    staffRole: 'manager',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true
  });

  // Staff profiles for staffBranchByEmail resolution
  plat.setDoc('ops_staff_profiles/NV010', { staffId: 'NV010', email: 'sales.dn@timestravel.vn', staffEmail: 'sales.dn@timestravel.vn', branchCode: 'VPĐN', branch: 'Đà Nẵng', active: true });
  plat.setDoc('ops_staff_profiles/NV020', { staffId: 'NV020', email: 'sales.pt@timestravel.vn', staffEmail: 'sales.pt@timestravel.vn', branchCode: 'VPPT', branch: 'Phú Thọ', active: true });

  // 1. VPĐN explicit order + voucher + VPĐN OpEx voucher (MUST be visible)
  plat.setDoc('ops_orders/TIMESBK1001', {
    orderCode: 'TIMESBK1001', dataEnv: 'pilot', status: 'confirmed',
    salesEmail: 'sales.dn@timestravel.vn', branch: 'Đà Nẵng', branchCode: 'VPĐN',
    totalReceivable: 10000000, actualReceived: 5000000, totalNet: 8000000, orderProfit: 2000000, netMissingCount: 0,
    bookedDate: '2026-12-10', createdAt: '2026-12-10T03:00:00.000Z'
  });
  plat.setDoc('ops_vouchers_cash/PT2001', {
    voucherNo: 'PT2001', voucherType: 'PT', status: 'active', dataEnv: 'pilot',
    orderCode: 'TIMESBK1001', salesEmail: 'sales.dn@timestravel.vn', branch: 'Đà Nẵng', branchCode: 'VPĐN',
    amount: 5000000, voucherDate: '2026-12-10', createdAt: '2026-12-10T04:00:00.000Z'
  });
  plat.setDoc('ops_vouchers_cash/PC2001', {
    voucherNo: 'PC2001', voucherType: 'PC', voucherScope: 'operating_expense', opexGroup: 'OPEX_OFFICE',
    status: 'active', dataEnv: 'pilot', orderCode: '', branch: 'Đà Nẵng', branchCode: 'VPĐN',
    amount: 1500000, voucherDate: '2026-12-10', createdAt: '2026-12-10T05:00:00.000Z'
  });

  // 2. VPPT order + voucher (MUST be hidden)
  plat.setDoc('ops_orders/TIMESBK2001', {
    orderCode: 'TIMESBK2001', dataEnv: 'pilot', status: 'confirmed',
    salesEmail: 'sales.pt@timestravel.vn', branch: 'Phú Thọ', branchCode: 'VPPT',
    totalReceivable: 12000000, totalNet: 9000000, orderProfit: 3000000, netMissingCount: 0,
    bookedDate: '2026-12-11', createdAt: '2026-12-11T03:00:00.000Z'
  });
  plat.setDoc('ops_vouchers_cash/PT2002', {
    voucherNo: 'PT2002', voucherType: 'PT', status: 'active', dataEnv: 'pilot',
    orderCode: 'TIMESBK2001', salesEmail: 'sales.pt@timestravel.vn', branch: 'Phú Thọ', branchCode: 'VPPT',
    amount: 6000000, voucherDate: '2026-12-11', createdAt: '2026-12-11T04:00:00.000Z'
  });

  // 3. Missing-branch order + missing-branch voucher (Fail-Closed -> MUST be hidden!)
  plat.setDoc('ops_orders/TIMESBK3001', {
    orderCode: 'TIMESBK3001', dataEnv: 'pilot', status: 'confirmed',
    salesEmail: 'unknown.sales@timestravel.vn', branch: '', branchCode: '',
    totalReceivable: 8000000, totalNet: 6000000, orderProfit: 2000000, netMissingCount: 0,
    bookedDate: '2026-12-12', createdAt: '2026-12-12T03:00:00.000Z'
  });
  plat.setDoc('ops_vouchers_cash/PT2003', {
    voucherNo: 'PT2003', voucherType: 'PT', status: 'active', dataEnv: 'pilot',
    orderCode: '', salesEmail: 'unknown.sales@timestravel.vn', branch: '', branchCode: '',
    amount: 4000000, voucherDate: '2026-12-12', createdAt: '2026-12-12T04:00:00.000Z'
  });
  plat.setDoc('ops_vouchers_cash/PC2003', {
    voucherNo: 'PC2003', voucherType: 'PC', voucherScope: 'operating_expense', opexGroup: 'OPEX_OFFICE',
    status: 'active', dataEnv: 'pilot', orderCode: '', branch: '', branchCode: '',
    amount: 2000000, voucherDate: '2026-12-12', createdAt: '2026-12-12T05:00:00.000Z'
  });

  // 4. Missing-branch order owned by VPĐN staff -> resolved via staffBranchByEmail (MUST be visible!)
  plat.setDoc('ops_orders/TIMESBK4001', {
    orderCode: 'TIMESBK4001', dataEnv: 'pilot', status: 'confirmed',
    salesEmail: 'sales.dn@timestravel.vn', branch: '', branchCode: '',
    totalReceivable: 5000000, totalNet: 4000000, orderProfit: 1000000, netMissingCount: 0,
    bookedDate: '2026-12-13', createdAt: '2026-12-13T03:00:00.000Z'
  });

  const mgrJwt = await mintJwt(pem, kid, { uid: 'u_mgr_dn', email: 'mgr.dn@timestravel.vn' });

  // A. ops-vouchers list: only VPĐN vouchers visible (VPPT and missing-branch MUST be blocked)
  const vListRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', mgrJwt, { action: 'list' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(vListRes.status, 200);
  const vList = await vListRes.json();
  assert.deepEqual(vList.vouchers.map((v) => v.voucherNo).sort(), ['PC2001', 'PT2001']);

  // B. ops-vouchers get_pdf_data on missing-branch PT2003 & VPPT PT2002 -> 403 FORBIDDEN
  const pdfMissing = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', mgrJwt, { action: 'get_pdf_data', voucherNo: 'PT2003' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(pdfMissing.status, 403);
  const pdfPt = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', mgrJwt, { action: 'get_pdf_data', voucherNo: 'PT2002' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(pdfPt.status, 403);

  // C. ops-commissions board: only TIMESBK1001 & TIMESBK4001 visible (0 VPPT, 0 unknown missing-branch)
  const commRes = await commMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-commissions', mgrJwt, { action: 'board', ym: '2026-12' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(commRes.status, 200);
  const commJson = await commRes.json();
  const commOrderCodes = commJson.staffBoards.flatMap((s) => s.orders.map((o) => o.orderCode)).sort();
  assert.deepEqual(commOrderCodes, ['TIMESBK1001', 'TIMESBK4001']);

  // D. ops-reports workspace_dashboard: Fail-Closed on both orders and vouchers (0 VPPT, 0 missing-branch)
  const dashRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', mgrJwt, {
      action: 'workspace_dashboard',
      mode: 'custom',
      fromIso: '2026-12-01',
      toIso: '2026-12-31'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(dashRes.status, 200);
  const dashJson = await dashRes.json();
  assert.equal(dashJson.finance4Groups.group1OnOrders.ordersCount, 2, 'Only 2 VPĐN orders counted');
  assert.equal(dashJson.finance4Groups.group1OnOrders.totalReceivable, 15000000, '10M + 5M VPĐN only');
  assert.equal(dashJson.finance4Groups.group2CashAndDebt.actualReceived, 5000000, 'Only VPĐN actualReceived counted');
  assert.equal(dashJson.finance4Groups.group3OperatingExpenses.totalOpex, 1500000, 'Only VPĐN OpEx PC2001 counted (PC2003 missing-branch excluded Fail-Closed)');
});

test('v6.8.28 [TC02] Pilot Bug B: TIMESBK9126 Hybrid Lock + Lazy Pre-flight Hydration, 409 PENDING_PTC_DUPLICATE_GUARD, audited 2nd installment & exportablePdf=false', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const recMod = await importEsm('functions', 'api', 'ops-reconcile.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: { voucherPrefixPt: 'PT' } });
  // TIMESBK9126: 14M total, 0 received, NO activePendingPtcNos yet (legacy state!)
  plat.setDoc('ops_orders/TIMESBK9126', {
    orderCode: 'TIMESBK9126', dataEnv: 'pilot', status: 'confirmed',
    guestRepName: 'Khách Pilot 9126', salesEmail: 'sales@timestravel.vn', branch: 'Đà Nẵng', branchCode: 'VPĐN',
    totalReceivable: 14000000, actualReceived: 0, remainingReceivable: 14000000,
    totalNet: 11000000, totalPayable: 11000000, orderProfit: 3000000, netMissingCount: 0,
    bookedDate: '2026-12-20', createdAt: '2026-12-20T02:00:00.000Z'
  });
  // Legacy PTC9001: 7M pending, NO bankTxId, NOT yet listed in order.activePendingPtcNos
  plat.setDoc('ops_vouchers_cash/PTC9001', {
    voucherNo: 'PTC9001', voucherType: 'PTC', status: 'pending', dataEnv: 'pilot',
    orderCode: 'TIMESBK9126', amount: 7000000, allocatedAmount: 0, remainingAmount: 7000000,
    bankTxId: '', linkedBankTxId: '', voucherDate: '2026-12-20', createdAt: '2026-12-20T03:00:00.000Z'
  });

  const accJwt = await mintJwt(pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });

  // 1. Listing vouchers marks PTC9001 with exportablePdf: false
  const listRes = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, { action: 'list', orderCode: 'TIMESBK9126' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(listRes.ok, true);
  assert.equal(listRes.vouchers[0].voucherNo, 'PTC9001');
  assert.equal(listRes.vouchers[0].exportablePdf, false);

  // 2. get_pdf_data on PTC9001 MUST fail with 403 VOUCHER_NOT_EXPORTABLE & exportablePdf: false
  const ptcPdfRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, { action: 'get_pdf_data', voucherNo: 'PTC9001' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(ptcPdfRes.status, 403);
  const ptcPdfJson = await ptcPdfRes.json();
  assert.equal(ptcPdfJson.error, 'VOUCHER_NOT_EXPORTABLE');
  assert.equal(ptcPdfJson.reason, 'UNVERIFIED_OR_PENDING_RECEIPT');
  assert.equal(ptcPdfJson.exportablePdf, false);

  // 3. Attempt creating duplicate PT 7M on TIMESBK9126 -> blocked by Lazy Pre-flight Hydration with 409 PENDING_PTC_DUPLICATE_GUARD
  const dupPtRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucherType: 'PT',
      orderCode: 'TIMESBK9126',
      amount: 7000000,
      clientRequestId: 'try_dup_pt_7m'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(dupPtRes.status, 409);
  const dupPtJson = await dupPtRes.json();
  assert.equal(dupPtJson.error, 'PENDING_PTC_DUPLICATE_GUARD');
  assert.deepEqual(dupPtJson.pendingPtcNos, ['PTC9001']);
  assert.equal(plat.getDoc('ops_orders/TIMESBK9126').actualReceived, 0, 'Order cash must remain untouched');

  // 4. Attempting confirmIndependentInstallment: true WITHOUT reason -> STILL blocked 409
  const noReasonRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucherType: 'PT',
      orderCode: 'TIMESBK9126',
      amount: 7000000,
      confirmIndependentInstallment: true,
      reason: '',
      clientRequestId: 'try_indep_no_reason'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(noReasonRes.status, 409);
  assert.equal((await noReasonRes.json()).error, 'PENDING_PTC_DUPLICATE_GUARD');

  // 5. Attempting confirmIndependentInstallment: true WITH reason -> succeeds (200), self-heals activePendingPtcNos & logs audit!
  const indepRes = await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'create',
      voucherType: 'PT',
      orderCode: 'TIMESBK9126',
      amount: 7000000,
      paymentMethod: 'cash',
      confirmIndependentInstallment: true,
      reason: 'Thu đợt 2 độc lập 7 triệu tiền mặt',
      clientRequestId: 'indep_ok_7m'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(indepRes.status, 200);
  const indepJson = await indepRes.json();
  assert.equal(indepJson.voucher.exportablePdf, true);
  assert.equal(indepJson.voucher.independentInstallmentConfirmed, true);
  assert.deepEqual(indepJson.voucher.coexistingPendingPtcNos, ['PTC9001']);
  assert.deepEqual(plat.getDoc('ops_orders/TIMESBK9126').activePendingPtcNos, ['PTC9001']);
  const auditLogs = [...plat.docs.entries()]
    .filter(([k]) => k.startsWith('ops_audit_logs/'))
    .map(([, v]) => v);
  assert.ok(
    auditLogs.some((a) => a.action === 'voucher_create' && String(a.detailJson || '').includes('confirmIndependentInstallment')),
    'Independent installment bypass must be written to ops_audit_logs'
  );

  // 6. Reconcile PASS_IN with same 7M while PTC9001 is still pending -> blocked 409 PENDING_PTC_DUPLICATE_GUARD
  const recDupRes = await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'import_reconcile_sheet',
      rows: [{
        bankTxRef: 'FT_TIMESBK9126_7M',
        txDate: '2026-12-21',
        direction: 'IN',
        amount: 7000000,
        accountGroup: 'COMPANY_ACCOUNT',
        confirmedAllocationCell: 'TIMESBK9126: 7,000,000'
      }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(recDupRes.status, 409);
  const recDupJson = await recDupRes.json();
  assert.equal(recDupJson.error, 'PENDING_PTC_DUPLICATE_GUARD');
  assert.deepEqual(recDupJson.pendingPtcNos, ['PTC9001']);

  // 7. Approve PTC9001 -> removes PTC9001 from order.activePendingPtcNos, PT exportablePdf: true, PTC exportablePdf: false
  const appRes = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'approve_pending_receipt',
      voucherNo: 'PTC9001',
      clientRequestId: 'approve_ptc9001'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(appRes.ok, true);
  assert.equal(appRes.pendingVoucher.exportablePdf, false);
  assert.equal(appRes.receiptVoucher.exportablePdf, true);
  assert.deepEqual(plat.getDoc('ops_orders/TIMESBK9126').activePendingPtcNos, []);

  // 8. Reconcile FAIL_IN_PTC adds new PTC to order.activePendingPtcNos with exportablePdf: false; cancel_pending_receipt removes it
  const failRecRes = await (await recMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'import_reconcile_sheet',
      rows: [{
        bankTxRef: 'FT_OVER_9126',
        txDate: '2026-12-22',
        direction: 'IN',
        amount: 2000000,
        accountGroup: 'COMPANY_ACCOUNT',
        confirmedAllocationCell: 'TIMESBK9126: 2,000,000'
      }]
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(failRecRes.ok, true);
  assert.equal(failRecRes.pendingReceipts.length, 1);
  const newPtcNo = failRecRes.pendingReceipts[0].voucherNo;
  assert.equal(failRecRes.pendingReceipts[0].exportablePdf, false);
  assert.deepEqual(plat.getDoc('ops_orders/TIMESBK9126').activePendingPtcNos, [newPtcNo]);

  const cancelRes = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'cancel_pending_receipt',
      voucherNo: newPtcNo,
      reason: 'Hủy phiếu chờ bị dư'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.voucher.status, 'voided');
  assert.equal(cancelRes.voucher.exportablePdf, false);
  assert.deepEqual(plat.getDoc('ops_orders/TIMESBK9126').activePendingPtcNos, []);
});

test('v6.8.28 [TC03] Pilot Bug C: Dashboard pendingCommissionCount matches Commission Board & Finance Hub 100% via unified ym + branchCode + status', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/mgr.dn@timestravel.vn', {
    email: 'mgr.dn@timestravel.vn', name: 'QL Đà Nẵng', staffRole: 'manager', branch: 'Đà Nẵng', branchCode: 'VPĐN', active: true
  });

  // Build realistic orders across 2026-12 (current month) & 2026-11 (prior month), VPĐN & VPPT, pending/approved/rejected/locked/cancelled
  const orders = [
    // 2026-12 VPĐN pending #1 (checkIn in 2027-01 — must still count in 2026-12!)
    { orderCode: 'TIMESBK5001', branch: 'Đà Nẵng', branchCode: 'VPĐN', bookedDate: '2026-12-05', createdAt: '2026-12-05T03:00:00.000Z', checkIn: '2027-01-15', status: 'confirmed', isLocked: false, commissionStatus: 'pending' },
    // 2026-12 VPĐN pending #2
    { orderCode: 'TIMESBK5002', branch: 'Đà Nẵng', branchCode: 'VPĐN', bookedDate: '2026-12-10', createdAt: '2026-12-10T03:00:00.000Z', checkIn: '2026-12-20', status: 'confirmed', isLocked: false, commissionStatus: '' },
    // 2026-12 VPĐN approved (NOT pending)
    { orderCode: 'TIMESBK5003', branch: 'Đà Nẵng', branchCode: 'VPĐN', bookedDate: '2026-12-11', createdAt: '2026-12-11T03:00:00.000Z', checkIn: '2026-12-22', status: 'confirmed', isLocked: false, commissionStatus: 'approved' },
    // 2026-12 VPĐN rejected (NOT pending)
    { orderCode: 'TIMESBK5004', branch: 'Đà Nẵng', branchCode: 'VPĐN', bookedDate: '2026-12-12', createdAt: '2026-12-12T03:00:00.000Z', checkIn: '2026-12-23', status: 'confirmed', isLocked: false, commissionStatus: 'rejected' },
    // 2026-12 VPĐN locked (NOT pending)
    { orderCode: 'TIMESBK5005', branch: 'Đà Nẵng', branchCode: 'VPĐN', bookedDate: '2026-12-13', createdAt: '2026-12-13T03:00:00.000Z', checkIn: '2026-12-24', status: 'completed', isLocked: true, commissionStatus: 'locked' },
    // 2026-12 VPĐN cancelled (NOT pending)
    { orderCode: 'TIMESBK5006', branch: 'Đà Nẵng', branchCode: 'VPĐN', bookedDate: '2026-12-14', createdAt: '2026-12-14T03:00:00.000Z', checkIn: '2026-12-25', status: 'cancelled', isLocked: false, commissionStatus: 'pending' },
    // 2026-12 VPPT pending #3 (visible to Accountant, hidden from VPĐN Manager!)
    { orderCode: 'TIMESBK5007', branch: 'Phú Thọ', branchCode: 'VPPT', bookedDate: '2026-12-15', createdAt: '2026-12-15T03:00:00.000Z', checkIn: '2026-12-26', status: 'confirmed', isLocked: false, commissionStatus: 'pending' },
    // 2026-11 VPĐN pending (PRIOR MONTH — MUST NOT inflate 2026-12 count!)
    { orderCode: 'TIMESBK5008', branch: 'Đà Nẵng', branchCode: 'VPĐN', bookedDate: '2026-11-20', createdAt: '2026-11-20T03:00:00.000Z', checkIn: '2026-11-25', status: 'confirmed', isLocked: false, commissionStatus: 'pending' }
  ];

  const activeBuckets = { 0: {}, 1: {}, 2: {}, 3: {} };
  for (const base of orders) {
    const full = {
      ...base,
      dataEnv: 'pilot',
      salesEmail: 'sales@timestravel.vn',
      totalReceivable: 5000000,
      totalNet: 4000000,
      orderProfit: 1000000,
      netMissingCount: 0
    };
    plat.setDoc(`ops_orders/${full.orderCode}`, full);
    if (!(full.isLocked && (full.status === 'completed' || full.status === 'cancelled'))) {
      const b = opsSchema.hashOrderCode(full.orderCode);
      activeBuckets[b][full.orderCode] = opsSchema.encodeOrderIndexEntry(full);
    }
  }
  for (let i = 0; i < 4; i++) {
    plat.setDoc(`ops_order_index/pilot_active_${i}`, { entries: activeBuckets[i] });
  }

  const accJwt = await mintJwt(pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });
  const mgrJwt = await mintJwt(pem, kid, { uid: 'u_mgr', email: 'mgr.dn@timestravel.vn' });

  // 1. Company scope (Accountant) for 2026-12 -> EXACTLY 3 pending (5001, 5002, 5007) across ALL 3 endpoints!
  const dashAcc = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', accJwt, {
      action: 'workspace_dashboard', mode: 'custom', fromIso: '2026-12-01', toIso: '2026-12-31'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  const pendingItemAcc = dashAcc.attentionPoints.items.find((x) => x.key === 'pending_commission');
  assert.equal(dashAcc.attentionPoints.pendingCommissionCount, 3);
  assert.equal(pendingItemAcc.count, 3);
  assert.equal(pendingItemAcc.filterParams.ym, '2026-12');
  assert.equal(pendingItemAcc.filterParams.month, '2026-12');
  assert.equal(pendingItemAcc.filterParams.status, 'pending');
  assert.equal(pendingItemAcc.filterParams.tab, 'pending');
  assert.equal(pendingItemAcc.filterParams.branchCode, '');

  const boardAcc = await (await commMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-commissions', accJwt, {
      action: 'board',
      ...pendingItemAcc.filterParams
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(boardAcc.totalOrders, 3);
  assert.equal(boardAcc.summary.pendingCommissionCount, 3);

  const hubAcc = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', accJwt, {
      action: 'finance_hub_summary',
      ym: '2026-12'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(hubAcc.summary.pendingCommissionCount, 3);

  // 2. Branch Manager scope (VPĐN) for 2026-12 -> EXACTLY 2 pending (5001, 5002) across ALL 3 endpoints!
  const dashMgr = await (await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', mgrJwt, {
      action: 'workspace_dashboard', mode: 'custom', fromIso: '2026-12-01', toIso: '2026-12-31'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  const pendingItemMgr = dashMgr.attentionPoints.items.find((x) => x.key === 'pending_commission');
  assert.equal(dashMgr.attentionPoints.pendingCommissionCount, 2);
  assert.equal(pendingItemMgr.count, 2);
  assert.equal(pendingItemMgr.filterParams.ym, '2026-12');
  assert.equal(pendingItemMgr.filterParams.status, 'pending');
  assert.equal(pendingItemMgr.filterParams.branchCode, 'VPĐN');

  const boardMgr = await (await commMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-commissions', mgrJwt, {
      action: 'board',
      ...pendingItemMgr.filterParams
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(boardMgr.totalOrders, 2);
  assert.equal(boardMgr.summary.pendingCommissionCount, 2);

  const hubMgr = await (await vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', mgrJwt, {
      action: 'finance_hub_summary',
      ym: '2026-12'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(hubMgr.summary.pendingCommissionCount, 2);
});

test('v6.8.28 [TC04] Static hygiene & Zero-Emoji check on W1F owned files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const files = [
    'functions/api/ops-vouchers.js',
    'functions/api/ops-reconcile.js',
    'functions/api/ops-commissions.js',
    'functions/api/ops-reports.js'
  ];
  for (const f of files) {
    const src = read(f);
    assert.equal(emojiRe.test(src), false, `${f} must contain Zero Emoji`);
  }
});
