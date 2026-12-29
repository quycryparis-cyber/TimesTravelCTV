'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v61146-t32-e2e') {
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

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    RECONCILE_2027_SHEET_ID: '1RECONCILE_2027_E2E_MOCK',
    ...extra
  };
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const sheetTabs = new Map();
  const sheetUpdates = [];
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listCol = (col) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${col}/`)) out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
    }
    return out;
  };
  const setSheetTab = (tabName, rows) => sheetTabs.set(tabName, structuredClone(rows));

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2027-01-05T03:00:00Z'
    };
  }

  function matchStructuredFilter(docData, filter) {
    if (!filter) return true;
    if (filter.compositeFilter?.filters) {
      return filter.compositeFilter.filters.every((f) => matchStructuredFilter(docData, f));
    }
    if (filter.fieldFilter) {
      const fp = filter.fieldFilter.field?.fieldPath;
      const op = filter.fieldFilter.op;
      const expected = edgeAuth.fromFirestoreValue(filter.fieldFilter.value);
      const actual = docData?.[fp];
      if (op === 'EQUAL') return actual === expected;
      if (op === 'IN' && Array.isArray(expected)) return expected.includes(actual);
      return true;
    }
    return true;
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-t32-e2e-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      if (url.includes('/values:batchGet')) {
        const u = new URL(url);
        const ranges = u.searchParams.getAll('ranges');
        const valueRanges = ranges.map((r) => {
          const m = r.match(/^'?([^'!]+)'?!/);
          const tab = m ? m[1] : '';
          return { range: r, values: structuredClone(sheetTabs.get(tab) || []) };
        });
        return new Response(JSON.stringify({ valueRanges }), { status: 200 });
      }
      if (url.includes('/values:batchUpdate')) {
        const body = JSON.parse(init.body || '{}');
        sheetUpdates.push(body);
        for (const item of (body.data || [])) {
          const m = String(item.range || '').match(/^'?([^'!]+)'?!([A-Z]+)(\d+)/);
          if (m) {
            const tab = m[1];
            const colIdx = m[2].split('').reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
            const rowIdx = Number(m[3]) - 2; // A2:AD5000 is 0-indexed at row 2
            const rows = sheetTabs.get(tab) || [];
            if (rowIdx >= 0 && rows[rowIdx]) {
              rows[rowIdx][colIdx] = item.values?.[0]?.[0] ?? '';
              sheetTabs.set(tab, rows);
            }
          }
        }
        return new Response(JSON.stringify({ totalUpdatedCells: 1 }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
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
    if (url.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const col = sq.from?.[0]?.collectionId || '';
      const limit = Number(sq.limit) || 2000;
      const rows = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(`${col}/`)) continue;
        if (matchStructuredFilter(v, sq.where)) {
          rows.push({ document: toPayload(k, v) });
          if (rows.length >= limit) break;
        }
      }
      if (!rows.length) return new Response(JSON.stringify([{ readTime: '2027-01-05T03:00:00Z' }]), { status: 200 });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const merged = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) merged[fp] = parsed[fp];
            docs.set(rel, merged);
          } else {
            docs.set(rel, parsed);
          }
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
      const qIdx = rest.indexOf('?');
      const pathPart = decodeURIComponent(qIdx >= 0 ? rest.slice(0, qIdx) : rest);
      const queryPart = qIdx >= 0 ? rest.slice(qIdx + 1) : '';
      const segments = pathPart.split('/').filter(Boolean);

      if (method === 'GET' && segments.length === 1) {
        const col = segments[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) documents.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segments.length >= 2) {
        const rel = segments.join('/');
        if (!docs.has(rel)) return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH' && segments.length >= 2) {
        const rel = segments.join('/');
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}'));
        const params = new URLSearchParams(queryPart);
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(rel)) {
          const merged = { ...docs.get(rel) };
          for (const fp of mask) merged[fp] = parsed[fp];
          docs.set(rel, merged);
        } else {
          docs.set(rel, parsed);
        }
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNHANDLED_MOCK_URL', url }), { status: 404 });
  }

  return { docs, setDoc, getDoc, listCol, setSheetTab, sheetUpdates, fetcher };
}

async function createRealEdgeClient({ jwt, env, plat, vouchersMod, reconcileMod, reportsMod }) {
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');
  const routeMap = {
    '/api/ops-vouchers': vouchersMod.onRequestPost,
    '/api/ops-reconcile': reconcileMod.onRequestPost,
    '/api/ops-reports': reportsMod.onRequestPost
  };

  const client = new OpsClient({
    apiBase: 'https://ctv.timestravel.vn',
    getIdToken: async () => jwt
  });
  client._request = async (path, opts = {}) => {
    const handler = routeMap[path];
    assert.ok(handler, `No real Edge handler wired for ${path}`);
    const req = new Request(`https://ctv.timestravel.vn${path}`, {
      method: opts.method || 'POST',
      headers: {
        Origin: 'https://ctv.timestravel.vn',
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(opts.body || {})
    });
    const res = await handler({ request: req, env, fetcher: plat.fetcher });
    const data = await res.json();
    if (!res.ok) {
      const err = new Error(data?.message || data?.error || `HTTP_${res.status}`);
      err.status = res.status;
      err.code = data?.code || data?.error || '';
      err.payload = data;
      throw err;
    }
    return data;
  };
  return client;
}

async function seedStandardEnv(edgeAuth, plat, pem, kid) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    financeLiveConfig: {
      voucherPrefixPt: 'PT',
      voucherPrefixPc: 'PC',
      reconcile2027SheetId: '1RECONCILE_2027_E2E_MOCK'
    }
  });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    staffId: 'NV001',
    name: 'Nguyễn Thùy Linh',
    staffRole: 'founder',
    role: 'founder',
    isSuperAdmin: true,
    isFounder: true,
    rbacSource: 'phan_quyen_75col_a_bw',
    rbacSchemaVersion: 'phan_quyen_78col_a_bz',
    canCreateDisbursementProposal: true,
    canApproveDisbursement: true,
    canClassifyCashflow: true,
    col_BY: true,
    col_BZ: true,
    col_BT: true,
    col_AO: true,
    col_BL: true,
    permissions: { col_BY: true, col_BZ: true, col_BT: true, col_AO: true, col_BL: true }
  });
  plat.setDoc('portal_admins/lananh@timestravel.vn', {
    email: 'lananh@timestravel.vn',
    staffId: 'NV005',
    name: 'Lan Anh',
    staffRole: 'accountant_general',
    role: 'accountant',
    accountingSubRole: 'accountant_general',
    isAccountant: true,
    rbacSource: 'phan_quyen_75col_a_bw',
    rbacSchemaVersion: 'phan_quyen_78col_a_bz',
    canCreateDisbursementProposal: false,
    canApproveDisbursement: true,
    canIssuePaymentVoucher: true,
    canCollectReconcile: true,
    canClassifyCashflow: true,
    col_BY: false,
    col_BZ: true,
    col_BT: true,
    col_AO: true,
    col_AP: true,
    col_BL: true,
    permissions: { col_BY: false, col_BZ: true, col_BT: true, col_AO: true, col_AP: true, col_BL: true }
  });
  plat.setDoc('portal_admins/phuonglinh@timestravel.vn', {
    email: 'phuonglinh@timestravel.vn',
    staffId: 'NV007',
    name: 'Phương Linh',
    staffRole: 'accountant_payment',
    role: 'accountant',
    accountingSubRole: 'accountant_payment',
    isAccountant: true,
    rbacSource: 'phan_quyen_75col_a_bw',
    rbacSchemaVersion: 'phan_quyen_78col_a_bz',
    canCreateDisbursementProposal: true,
    canApproveDisbursement: false,
    canIssuePaymentVoucher: false,
    canClassifyCashflow: false,
    canAccessPaymentHub: true,
    col_BY: true,
    col_BZ: false,
    col_BT: false,
    col_AO: false,
    col_AP: false,
    col_BL: true,
    permissions: { col_BY: true, col_BZ: false, col_BT: false, col_AO: false, col_AP: false, col_BL: true }
  });

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'uid-nv001', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true });
  const lanAnhJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'uid-nv005', email: 'lananh@timestravel.vn', role: 'accountant' });
  const plJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'uid-nv007', email: 'phuonglinh@timestravel.vn', role: 'accountant' });
  return { founderJwt, lanAnhJwt, plJwt };
}

test('T32 E2E [TC01] Real UI<->API (P0-1 & P1-1): OpsDashboardView Smart Dashboard only_test toggle + testDataRecords + set_test_data_flag HTTP 200 (0 deletions)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const dashUi = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { founderJwt } = await seedStandardEnv(edgeAuth, plat, pem, kid);

  const todayIso = new Date().toISOString().slice(0, 10);
  plat.setDoc('ops_orders/TIMESBK9001', {
    orderCode: 'TIMESBK9001',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khách thật A',
    bookedDate: todayIso,
    totalReceivable: 10000000,
    totalPayable: 8000000,
    actualReceived: 10000000,
    actualPaid: 0,
    branchCode: 'VPĐN',
    isTestData: false
  });
  plat.setDoc('ops_orders/TIMESBK9002', {
    orderCode: 'TIMESBK9002',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khách TEST Tingee',
    bookedDate: todayIso,
    totalReceivable: 4000,
    totalPayable: 0,
    actualReceived: 4000,
    actualPaid: 0,
    branchCode: 'VPĐN',
    isTestData: true
  });
  plat.setDoc('ops_vouchers_cash/PT1002', {
    voucherNo: 'PT1002',
    voucherType: 'PT',
    orderCode: 'TIMESBK9002',
    dataEnv: 'pilot',
    status: 'confirmed',
    voucherDate: todayIso,
    statementDate: todayIso,
    fundAccountGroup: 'COMPANY_BANK',
    amount: 4000,
    reconciled: true,
    isTestData: true
  });

  const client = await createRealEdgeClient({ jwt: founderJwt, env, plat, vouchersMod, reconcileMod, reportsMod });
  // Ensure OpsDashboardView renders Smart Dashboard directly (not 5-role sidecar) to exercise P1-1 + P0-1 end-to-end
  client.getRoleDashboardV696 = undefined;
  const win = new Window({ url: 'https://ctv.timestravel.vn/#ops/dashboard' });
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const toasts = [];

  const cleanup = await dashUi.renderOpsDashboardView(host, {
    doc: win.document,
    actor: {
      email: 'founder@timestravel.vn',
      staffId: 'NV001',
      staffRole: 'founder',
      isSuperAdmin: true,
      isFounder: true,
      isPilotPersona: false
    },
    bootstrap: { config: { activeDataEnv: 'pilot' } },
    opsClient: client,
    client,
    onToast: (msg, type) => toasts.push({ msg, type })
  }, { period: 'this_month' });
  await new Promise((r) => setTimeout(r, 40));

  // 1) Default excludes TEST: shows 10.000.000đ (real), NOT 10.004.000đ
  assert.ok(host.textContent.includes('10.000.000'), 'Default Smart Dashboard must show real revenue 10.000.000');
  assert.equal(host.querySelector('[data-test-data-panel="true"]'), null, 'TEST panel hidden by default');

  // 2) Toggle "Xem dữ liệu TEST" -> calls real smart_dashboard with testDataMode='only_test'
  const toggleBtn = host.querySelector('[data-test-data-toggle="true"]');
  assert.ok(toggleBtn, 'Real Founder sees Xem dữ liệu TEST button');
  toggleBtn.click();
  await new Promise((r) => setTimeout(r, 60));

  const panel = host.querySelector('[data-test-data-panel="true"]');
  assert.ok(panel, 'TEST lookup panel opens');
  assert.ok(panel.textContent.includes('TIMESBK9002'), 'Smart Dashboard returns testDataRecords with TIMESBK9002');
  assert.ok(panel.textContent.includes('4.000'), 'UI reads rec.amountVnd cleanly (4.000đ)');
  assert.ok(!host.textContent.includes('10.000.000'), 'only_test mode strictly excludes REAL 10.000.000 order');

  // 3) Click "Gỡ cờ TEST" on TIMESBK9002 -> calls REAL ops-vouchers.js set_test_data_flag (HTTP 200, NO 400 TARGET_IDS_REQUIRED!)
  const unflagBtn = panel.querySelector('[data-test-record-id="TIMESBK9002"] [data-action="set-test-data-flag"]');
  assert.ok(unflagBtn, '1-click Gỡ cờ TEST button rendered for TIMESBK9002');
  unflagBtn.click();
  await new Promise((r) => setTimeout(r, 60));

  assert.equal(toasts.some((t) => t.type === 'error'), false, `Unexpected error toast: ${JSON.stringify(toasts)}`);
  assert.equal(plat.getDoc('ops_orders/TIMESBK9002').isTestData, false, 'Order TIMESBK9002 unflagged cleanly');
  assert.equal(plat.getDoc('ops_vouchers_cash/PT1002').isTestData, false, 'Cascaded voucher PT1002 unflagged cleanly with 0 deletions');

  cleanup?.();
  await win.happyDOM.close();
});

test('T32 E2E [TC02] Real UI<->API (P0-2 & P2): OpsOutsideVoucherModal Mẫu 1/2/3 <-> ops-vouchers.js full lifecycle (0 dup DNC, dueAt, alreadyPaid, Return, Approve -> PC0001 + Mẫu 4 proposer)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const modalUi = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');
  const recUi = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { founderJwt, plJwt } = await seedStandardEnv(edgeAuth, plat, pem, kid);

  plat.setDoc('ops_orders/TIMESBK2626', {
    orderCode: 'TIMESBK2626',
    dataEnv: 'pilot',
    status: 'confirmed',
    branch: 'VPĐN',
    totalReceivable: 18000000,
    actualReceived: 3000000,
    totalPayable: 15000000,
    items: [
      { supplierCode: 'NCC_A', supplierName: 'Khách sạn A', totalNet: 10000000 },
      { supplierCode: 'NCC_B', supplierName: 'Khách sạn B', totalNet: 5000000 }
    ]
  });
  plat.setDoc('ops_vouchers_cash/PC0099', {
    voucherNo: 'PC0099',
    voucherType: 'PC',
    orderCode: 'TIMESBK2626',
    supplierCode: 'NCC_A',
    supplierName: 'Khách sạn A',
    dataEnv: 'pilot',
    status: 'paid',
    disbursementStatus: 'paid',
    amount: 2000000
  });

  const plClient = await createRealEdgeClient({ jwt: plJwt, env, plat, vouchersMod, reconcileMod, reportsMod });
  const founderClient = await createRealEdgeClient({ jwt: founderJwt, env, plat, vouchersMod, reconcileMod, reportsMod });
  const win = new Window({ url: 'https://ctv.timestravel.vn/#ops/finance' });

  // 1) Phương Linh (NV007) saves draft -> edits same draft -> quick submits -> creates & directly submits 2nd proposal (0 dup DNC!)
  const hostPl = win.document.createElement('div');
  win.document.body.appendChild(hostPl);
  const toastsPl = [];
  const cleanupPl = modalUi.mountOpsDisbursementSection(hostPl, {
    doc: win.document,
    actor: {
      email: 'phuonglinh@timestravel.vn',
      staffId: 'NV007',
      name: 'Phương Linh',
      staffRole: 'accountant_payment',
      accountingSubRole: 'accountant_payment',
      rbacSource: 'phan_quyen_75col_a_bw',
      canCreateDisbursementProposal: true,
      canApproveDisbursement: false,
      canIssuePaymentVoucher: false,
      canAccessPaymentHub: true,
      col_BY: true,
      col_BL: true,
      col_BT: false,
      col_AO: false
    },
    client: plClient,
    orderOptions: [{
      orderCode: 'TIMESBK2626',
      supplierOptions: [
        { supplierCode: 'NCC_A', supplierName: 'Khách sạn A', payableVnd: 10000000, alreadyPaidVnd: 2000000, remainingToPayVnd: 8000000 },
        { supplierCode: 'NCC_B', supplierName: 'Khách sạn B', payableVnd: 5000000, alreadyPaidVnd: 0, remainingToPayVnd: 5000000 }
      ],
      totalReceivable: 18000000,
      customerPaidVnd: 3000000,
      customerShortfallVnd: 15000000,
      insufficientCustomerReceipt: true
    }],
    onToast: (msg, type) => toastsPl.push({ msg, type })
  });
  await new Promise((r) => setTimeout(r, 40));

  const setVal = (sel, val, ev = 'input') => {
    const el = hostPl.querySelector(sel);
    assert.ok(el, `Missing selector ${sel}`);
    el.value = val;
    el.dispatchEvent(new win.Event(ev, { bubbles: true }));
  };

  setVal('[data-dnc-field="orderCode"]', 'TIMESBK2626', 'change');
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(hostPl.querySelector('[data-dnc-remaining-payable]')?.textContent.includes('2.000.000'), 'UI shows alreadyPaidVnd 2.000.000đ');

  setVal('[data-dnc-field="amount"]', '3000000');
  setVal('[data-dnc-field="dueAt"]', '2027-01-15T14:30');
  setVal('[data-dnc-field="content"]', 'Đặt cọc đợt 1 Khách sạn A');
  hostPl.querySelector('[data-action="dnc-save-draft"]').click();
  await new Promise((r) => setTimeout(r, 60));

  assert.equal(plat.listCol('ops_disbursement_proposals').length, 1, 'Exactly 1 DNC saved');
  const dnc1 = plat.getDoc('ops_disbursement_proposals/DNC0001');
  assert.equal(dnc1.status, 'draft');
  assert.equal(dnc1.dueDate, '2027-01-15');
  assert.equal(dnc1.dueTime, '14:30');
  assert.equal(dnc1.supplierAlreadyPaidBeforeVnd, 2000000);
  assert.equal(plat.getDoc('ops_vouchers_cash/DNC0001'), null, 'ZERO DNC ever written to ops_vouchers_cash');

  // Edit existing draft DNC0001 -> must UPDATE DNC0001 (still 1 DNC, NOT 2!)
  hostPl.querySelector('[data-action="dnc-edit-proposal"][data-dnc-no="DNC0001"]').click();
  await new Promise((r) => setTimeout(r, 30));
  setVal('[data-dnc-field="amount"]', '3500000');
  hostPl.querySelector('[data-action="dnc-save-draft"]').click();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(plat.listCol('ops_disbursement_proposals').length, 1, 'Editing draft MUST NOT create duplicate DNC');
  assert.equal(plat.getDoc('ops_disbursement_proposals/DNC0001').amountVnd, 3500000);

  // Quick-submit existing draft DNC0001 -> must succeed (NO 400 INVALID_AMOUNT!)
  hostPl.querySelector('[data-action="dnc-quick-submit"][data-dnc-no="DNC0001"]').click();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(plat.getDoc('ops_disbursement_proposals/DNC0001').status, 'pending_approval');

  // Direct create + submit new proposal -> must create ONLY DNC0002 (NOT DNC0002 + DNC0003!)
  setVal('[data-dnc-field="orderCode"]', 'TIMESBK2626', 'change');
  await new Promise((r) => setTimeout(r, 40));
  setVal('[data-dnc-field="amount"]', '4000000');
  setVal('[data-dnc-field="dueAt"]', '2027-01-20T09:00');
  setVal('[data-dnc-field="content"]', 'Thanh toán đợt 2 Khách sạn A');
  hostPl.querySelector('[data-action="dnc-submit-proposal"]').click();
  await new Promise((r) => setTimeout(r, 80));

  assert.equal(plat.listCol('ops_disbursement_proposals').length, 2, 'Direct submit MUST create strictly 1 new DNC (0 duplicate draft!)');
  const dnc2 = plat.getDoc('ops_disbursement_proposals/DNC0002');
  assert.equal(dnc2.status, 'pending_approval');
  assert.equal(dnc2.dueDate, '2027-01-20');
  assert.equal(dnc2.dueTime, '09:00');
  assert.equal(toastsPl.some((t) => t.type === 'error'), false, `Unexpected PL error toast: ${JSON.stringify(toastsPl)}`);
  cleanupPl?.destroy?.();

  // 2) Founder (NV001) returns DNC0001 & approves DNC0002 -> issues PC0001
  const hostF = win.document.createElement('div');
  win.document.body.appendChild(hostF);
  const toastsF = [];
  const cleanupF = modalUi.mountOpsDisbursementSection(hostF, {
    doc: win.document,
    actor: {
      email: 'founder@timestravel.vn',
      staffId: 'NV001',
      name: 'Nguyễn Thùy Linh',
      staffRole: 'founder',
      isSuperAdmin: true,
      isFounder: true,
      canCreateDisbursementProposal: true,
      canApproveDisbursement: true
    },
    client: founderClient,
    onToast: (msg, type) => toastsF.push({ msg, type })
  });
  await new Promise((r) => setTimeout(r, 50));

  // Select DNC0001 & return with mandatory reason (NO 400 PROPOSAL_NO_REQUIRED!)
  hostF.querySelector('[data-dnc-select-id="DNC0001"]').click();
  await new Promise((r) => setTimeout(r, 20));
  hostF.querySelector('[data-action="dnc-open-return"]').click();
  await new Promise((r) => setTimeout(r, 20));
  const reasonBox = hostF.querySelector('[data-dnc-field="returnReason"]');
  reasonBox.value = 'Bổ sung file xác nhận từ NCC A';
  reasonBox.dispatchEvent(new win.Event('input', { bubbles: true }));
  hostF.querySelector('[data-action="dnc-confirm-return"]').click();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(plat.getDoc('ops_disbursement_proposals/DNC0001').status, 'returned');

  // Approve DNC0002 -> issues PC0001 (approved_pending_transfer)
  hostF.querySelector('[data-dnc-select-id="DNC0002"]').click();
  await new Promise((r) => setTimeout(r, 20));
  hostF.querySelector('[data-action="dnc-approve"]').click();
  await new Promise((r) => setTimeout(r, 60));

  assert.equal(toastsF.some((t) => t.type === 'error'), false, `Unexpected Founder error toast: ${JSON.stringify(toastsF)}`);
  const approvedDnc2 = plat.getDoc('ops_disbursement_proposals/DNC0002');
  assert.equal(approvedDnc2.status, 'approved_pending_transfer');
  assert.equal(approvedDnc2.linkedPcVoucherNo, 'PC0001');
  const issuedPc = plat.getDoc('ops_vouchers_cash/PC0001');
  assert.ok(issuedPc);

  // P2 check: Mẫu 4 shows Phương Linh (proposalCreatedByName), NOT Founder approver!
  const mau4 = recUi.resolvePcMau4AutoReconcileState(issuedPc, null);
  assert.ok(mau4.proposalSummary.includes('DNC0002'));
  assert.ok(mau4.proposalSummary.includes('Phương Linh'), `Expected proposer Phương Linh in "${mau4.proposalSummary}"`);

  cleanupF?.destroy?.();
  await win.happyDOM.close();
});

test('T32 E2E [TC03] Real UI<->API (P0-3): OpsOutsideVoucherModal Mẫu 5 Phân loại chi <-> ops-reconcile.js (OUT-only cats, classified tab, note persist & 409 keep_sheet)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const modalUi = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { lanAnhJwt } = await seedStandardEnv(edgeAuth, plat, pem, kid);

  // Row 2 of tab 'TK công ty': col N (index 13) holds category
  const rowUncl = new Array(30).fill('');
  rowUncl[1] = '2027-01-10';
  rowUncl[4] = '1500000';
  rowUncl[9] = 'FT_OUT_UNCL';
  rowUncl[13] = '';

  const rowClas = new Array(30).fill('');
  rowClas[1] = '2027-01-11';
  rowClas[4] = '2500000';
  rowClas[9] = 'FT_OUT_CLAS';
  rowClas[13] = 'Thanh toán NCC';
  plat.setSheetTab('TK công ty', [rowUncl, rowClas]);

  plat.setDoc('ops_bank_transactions/TX_OUT_UNCL', {
    txId: 'TX_OUT_UNCL',
    dataEnv: 'pilot',
    direction: 'OUT',
    amount: 1500000,
    txDate: '2027-01-10',
    statementDate: '2027-01-10',
    bankTxRef: 'FT_OUT_UNCL',
    txFingerprint: 'FT_OUT_UNCL',
    fundAccountGroup: 'COMPANY_BANK',
    sheetTab: 'TK công ty',
    sourceTabGid: '1503',
    linkedVoucherNo: 'PC0010',
    description: 'Chi văn phòng phẩm'
  });
  plat.setDoc('ops_bank_transactions/TX_OUT_CLAS', {
    txId: 'TX_OUT_CLAS',
    dataEnv: 'pilot',
    direction: 'OUT',
    amount: 2500000,
    txDate: '2027-01-11',
    statementDate: '2027-01-11',
    bankTxRef: 'FT_OUT_CLAS',
    txFingerprint: 'FT_OUT_CLAS',
    fundAccountGroup: 'COMPANY_BANK',
    sheetTab: 'TK công ty',
    sourceTabGid: '1503',
    linkedVoucherNo: 'PC0011',
    description: 'Chi đặt phòng NCC',
    category30Id: 'THANH_TOAN_NCC',
    category30Label: 'Thanh toán NCC',
    lastSyncedSheetCategory: 'Thanh toán NCC',
    categorySyncStatus: 'synced'
  });

  const lanAnhClient = await createRealEdgeClient({ jwt: lanAnhJwt, env, plat, vouchersMod, reconcileMod, reportsMod });
  const win = new Window({ url: 'https://ctv.timestravel.vn/#ops/finance' });
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const toasts = [];

  const cleanup = modalUi.mountOpsCashflowClassifySection(host, {
    doc: win.document,
    actor: {
      email: 'lananh@timestravel.vn',
      staffId: 'NV005',
      name: 'Lan Anh',
      staffRole: 'accountant_general',
      rbacSource: 'phan_quyen_75col_a_bw',
      canClassifyCashflow: true,
      col_BZ: true
    },
    client: lanAnhClient,
    onToast: (msg, type) => toasts.push({ msg, type })
  });
  await new Promise((r) => setTimeout(r, 60));

  // 1) Dropdown ONLY lists OUT categories (0 IN-only categories)
  const catOpts = [...host.querySelectorAll('[data-cf-field="category"] option')].map((o) => o.value).filter(Boolean);
  assert.ok(catOpts.length > 0, 'Dropdown populated from res.outCategories');
  assert.ok(!catOpts.includes('THU_KHACH_HANG'), 'IN-only categories must not pollute OUT dropdown');

  // 2) Switch to tab "Đã phân loại" -> MUST show PC0011 (TX_OUT_CLAS) cleanly!
  host.querySelector('[data-cf-tab="classified"]').click();
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(host.querySelector('[data-cf-active-card="PC0011"]'), 'Classified item TX_OUT_CLAS (PC0011) visible on classified tab');

  // 3) Edit TX_OUT_CLAS with matching Sheet -> HTTP 200 (NO false 409 conflict!), persists note
  const sel = host.querySelector('[data-cf-field="category"]');
  const altCat = catOpts.find((id) => id !== 'THANH_TOAN_NCC') || catOpts[0];
  sel.value = altCat;
  sel.dispatchEvent(new win.Event('change', { bubbles: true }));
  const noteInp = host.querySelector('[data-cf-field="note"]');
  noteInp.value = 'Ghi chú đối soát tháng 01/2027';
  noteInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  host.querySelector('[data-action="cf-save-classify"]').click();
  await new Promise((r) => setTimeout(r, 80));

  assert.equal(host.querySelector('[data-cf-conflict-dialog="true"]'), null, 'Must NOT trigger false 409 when Sheet unchanged');
  assert.equal(plat.getDoc('ops_bank_transactions/TX_OUT_CLAS').classifyNote, 'Ghi chú đối soát tháng 01/2027');

  // 4) Simulate external edit on Sheet col N to free text -> save triggers 409 -> "Giữ bản Sheet" succeeds HTTP 200 (NO 400!)
  assert.ok(plat.sheetUpdates.length > 0, 'Sheet batchUpdate executed on valid save');
  const mutatedRowClas = [...rowClas];
  mutatedRowClas[13] = 'Chi phí đối ngoại đặc thù';
  plat.setSheetTab('TK công ty', [rowUncl, mutatedRowClas]);

  const sel2 = host.querySelector('[data-cf-field="category"]');
  sel2.value = 'THANH_TOAN_NCC';
  sel2.dispatchEvent(new win.Event('change', { bubbles: true }));
  host.querySelector('[data-action="cf-save-classify"]').click();
  await new Promise((r) => setTimeout(r, 80));

  const conflictDlg = host.querySelector('[data-cf-conflict-dialog="true"]') || host.querySelector('[data-action="cf-conflict-keep-sheet"]')?.closest('div');
  assert.ok(conflictDlg, 'Real 409 SHEET_CATEGORY_CONFLICT dialog opens when live Sheet changed');
  assert.ok(host.textContent.includes('Chi phí đối ngoại đặc thù'));

  host.querySelector('[data-action="cf-conflict-keep-sheet"]').click();
  await new Promise((r) => setTimeout(r, 80));

  assert.equal(host.querySelector('[data-action="cf-conflict-keep-sheet"]'), null, 'Dialog closed after keep_sheet');
  assert.equal(plat.getDoc('ops_bank_transactions/TX_OUT_CLAS').category30Label, 'Chi phí đối ngoại đặc thù');
  assert.equal(toasts.some((t) => t.type === 'error'), false, `Unexpected classify error toast: ${JSON.stringify(toasts)}`);

  cleanup?.destroy?.();
  await win.happyDOM.close();
});
