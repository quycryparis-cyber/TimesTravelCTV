'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const importEsm = (...parts) => import(repoFileUrl(...parts));

const SHARED_RSA = (() => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'kid-v6836-e2e-wiring';
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

async function mintJwt(edgeAuth, { uid, email, role, isSuperAdmin = false }) {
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
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeFirestoreMock(edgeAuth) {
  const docs = new Map();
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const toPayload = (pathStr, data) => {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2027-01-10T06:00:00Z'
    };
  };

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-e2e-tok', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const rows = (payload.documents || []).map((fullName) => {
        const rel = fullName.split('/documents/')[1] || '';
        return docs.has(rel) ? { found: toPayload(rel, docs.get(rel)) } : { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.split('/documents/')[1] || '';
          docs.set(rel, edgeAuth.parseFirestoreDoc(w.update));
        } else if (w.delete) {
          docs.delete(w.delete.split('/documents/')[1] || '');
        }
      }
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-10T06:00:01Z' })) }), { status: 200 });
    }
    if (url.endsWith(':runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const colId = payload?.structuredQuery?.from?.[0]?.collectionId || '';
      const prefix = `${colId}/`;
      const out = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          out.push({ document: toPayload(k, v) });
        }
      }
      return new Response(JSON.stringify(out), { status: 200 });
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
        docs.set(after, { ...(docs.get(after) || {}), ...parsed });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNHANDLED', url }), { status: 500 });
  }

  return { docs, setDoc, fetcher };
}

test('v6.8.36 E2E UI<->API Contract Wiring (All 7 Verifier Findings + L3-1 Hardening)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersApi = await importEsm('functions', 'api', 'ops-vouchers.js');
  const reconcileApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const reportsApi = await importEsm('functions', 'api', 'ops-reports.js');
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');

  const plat = makeFirestoreMock(edgeAuth);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveEnabled: true });
  plat.setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn', name: 'Lan Anh', role: 'accountant', staffRole: 'ops_accountant', active: true, permissions: { ops_access: true }
  });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn', name: 'Founder Linh', role: 'super_admin', staffRole: 'founder', active: true, permissions: { ops_access: true }
  });
  plat.setDoc('ops_operating_closures/pilot_period_2027-01', {
    periodKey: '2027-01', dataEnv: 'pilot', status: 'closed', isClosed: true, closedAt: '2027-02-01T00:00:00Z'
  });
  plat.setDoc('ops_orders/TIMESBK9001', {
    orderCode: 'TIMESBK9001', dataEnv: 'pilot', status: 'confirmed', totalReceivable: 10000000, actualReceived: 0, totalNet: 7000000, branch: 'VPDN'
  });
  plat.setDoc('ops_bank_transactions/tx_1', {
    txId: 'tx_1', gdCode: 'GD0001', dataEnv: 'pilot', direction: 'IN', amount: 8000000, fundAccountGroup: 'COMPANY_BANK', txDate: '2027-01-05'
  });
  plat.setDoc('ops_bank_transactions/tx_2', {
    txId: 'tx_2', gdCode: 'GD0002', dataEnv: 'pilot', direction: 'IN', amount: 5000000, fundAccountGroup: 'PL_ACCOUNT', txDate: '2027-01-06'
  });

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'firebase-adminsdk-fbsvc@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    RECONCILE_2027_SHEET_ID: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc'
  };

  const accJwt = await mintJwt(edgeAuth, { uid: 'uid-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });
  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });

  const makeLiveClient = (jwt) => new OpsClient({
    baseUrl: 'https://ctv.timestravel.vn',
    getToken: async () => jwt,
    transport: async (url, init = {}) => {
      const fullUrl = String(url).startsWith('http') ? String(url) : `https://ctv.timestravel.vn${url}`;
      const req = new Request(fullUrl, {
        method: init.method || 'POST',
        headers: { Origin: 'https://ctv.timestravel.vn', ...(init.headers || {}) },
        body: init.body
      });
      const ctx = { request: req, env, fetcher: plat.fetcher };
      if (fullUrl.includes('/api/ops-vouchers')) return vouchersApi.onRequestPost(ctx);
      if (fullUrl.includes('/api/ops-reconcile')) return reconcileApi.onRequestPost(ctx);
      if (fullUrl.includes('/api/ops-reports')) return reportsApi.onRequestPost(ctx);
      return new Response(JSON.stringify({ ok: false, error: 'UNKNOWN_ROUTE' }), { status: 404 });
    }
  });

  const accClient = makeLiveClient(accJwt);
  const founderClient = makeLiveClient(founderJwt);

  // [1] L3-1 Hardening: sync_reconcile_2027_sheet_row blocks arbitrary sheetId & FORBIDDEN_PRICE_SHEET_ID
  await assert.rejects(
    () => accClient.syncReconcile2027SheetRow({
      sheetId: '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY',
      accountGroup: 'COMPANY_BANK',
      rowIndex: 2,
      confirmedCodeCell: 'TIMESBK9001: 5000000',
      dryRun: true
    }),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => accClient.syncReconcile2027SheetRow({
      sheetId: '1ArbitraryUnauthorizedSheetId999999999999999',
      accountGroup: 'COMPANY_BANK',
      rowIndex: 2,
      confirmedCodeCell: 'TIMESBK9001: 5000000',
      dryRun: true
    }),
    (err) => err.status === 403 && /UNAUTHORIZED_RECONCILE_SHEET_ID/i.test(String(err.code || err.message))
  );

  // [2] Mismatch #5: UI payload { accountGroup, confirmedCodeCell, rowIndex } succeeds on real ops-reconcile handler
  const syncRes = await accClient.syncReconcile2027SheetRow({
    accountGroup: 'COMPANY_BANK',
    rowIndex: 5,
    confirmedCodeCell: 'TIMESBK9001: 5000000',
    category30: 'Thanh toán NCC',
    dryRun: true
  });
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.sheetId, '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc');
  assert.ok(syncRes.batchUpdatePayload.data.some((d) => d.range.includes('L5') && d.values[0][0].includes('TIMESBK9001')));

  // [3] Mismatch #1, #2, #3: Director Debt Thu/Chi + Opening Balance VERIFIED + Hide/Show/Unhide
  const mvRes = await accClient.recordDirectorDebtMovement({
    partyName: 'Mai Khánh Linh',
    direction: 'IN',
    amount: 3500000,
    isInterest: false,
    principalAmount: 3500000,
    interestAmount: 0,
    accountGroup: 'OTHER_SOURCE',
    note: 'E2E principal'
  });
  assert.equal(mvRes.ok, true);

  const openRes = await accClient.setDirectorOpeningBalance({
    partyName: 'Mai Khánh Linh',
    openingDate: '2027-01-01',
    openingBalance: 1000000,
    openingBalanceStatus: 'VERIFIED',
    openingStatus: 'VERIFIED',
    reason: 'Đối chiếu sổ 2026'
  });
  assert.equal(openRes.ok, true);
  assert.equal(openRes.party.openingBalanceStatus, 'VERIFIED');

  const hideRes = await founderClient.manageDirectorParty({ operation: 'hide', partyName: 'Phạm Quang Huy' });
  assert.equal(hideRes.ok, true);
  assert.equal(hideRes.party.hidden, true);

  const showRes = await founderClient.manageDirectorParty({ operation: 'show', partyName: 'Phạm Quang Huy' });
  assert.equal(showRes.ok, true);
  assert.equal(showRes.party.hidden, false);

  const listDir = await founderClient.listDirectorDebt({});
  assert.equal(listDir.ok, true);
  const linh = listDir.parties.find((p) => p.name === 'Mai Khánh Linh');
  assert.equal(linh.openingBalanceStatus, 'VERIFIED');
  assert.equal(linh.closingBalance, 4500000);

  // [4] Mismatch #4: Reserve Funds (5 DP) + Report 2027 (7x5) real payload rendered in OpsFinanceHubView DOM
  await accClient.saveReserveFundBudget({
    year: 2027,
    budgets: { 'DP-DULICH': 12000000 }
  });
  const rfRes = await founderClient.listReserveFunds({ year: 2027 });
  assert.equal(rfRes.ok, true);
  assert.ok(Array.isArray(rfRes.items) && rfRes.items.length === 5);
  assert.ok(Array.isArray(rfRes.summary.items) && rfRes.summary.items.length === 5);

  // [5] Mismatch #6: Pagination & Multi-code Preview real responses
  const pageRes = await accClient.listReconcileTransactionsPaginated({ page: 1, pageSize: 1 });
  assert.equal(pageRes.ok, true);
  assert.equal(pageRes.totalItems, 2);
  assert.equal(pageRes.totalPages, 2);

  const prevRes = await accClient.previewMultiCodeAllocation({
    rawCell: 'TIMESBK9001: 3000000',
    amountVnd: 5000000,
    direction: 'IN',
    accountGroup: 'COMPANY_BANK'
  });
  assert.equal(prevRes.ok, true);
  assert.equal(prevRes.totalAllocated, 3000000);
  assert.equal(prevRes.surplusAmount, 2000000);
  assert.equal(prevRes.rowColorState, 'green_partial_surplus');

  // [6] Mismatch #7: Closed-period adjustment & officeCode/branchOffice on OPEX voucher
  const adjRes = await accClient.createPeriodAdjustment({
    closedPeriodKey: '2027-01',
    targetOpenPeriodKey: '2027-02',
    openPeriodKey: '2027-02',
    amount: 500000,
    signedAmount: 500000,
    beforeSnapshot: { closedPeriodKey: '2027-01', amount: 0 },
    afterSnapshot: { targetOpenPeriodKey: '2027-02', amount: 500000 },
    reason: 'Điều chỉnh phí ngân hàng kỳ 2027-01'
  });
  assert.equal(adjRes.ok, true);

  const opexRes = await accClient.createVoucher({
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    businessCategory: 'OPEX_OFFICE',
    opexGroup: 'OPEX_OFFICE',
    category30: 'Thuê văn phòng',
    accountGroup: 'COMPANY_BANK',
    amount: 12000000,
    allocationPeriods: 3,
    allocationStartMonth: '2027-01',
    benefitMonth: '2027-01',
    officeCode: 'VPPT',
    branchOffice: 'VPPT',
    partyName: 'Chủ nhà VPPT',
    reason: 'Thuê văn phòng quý 1'
  });
  assert.equal(opexRes.ok, true);
  assert.equal(opexRes.voucher.branchOffice, 'VPPT');

  // Mount real OpsFinanceHubView on Reports tab against live backend handlers and confirm non-zero rendering!
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  globalThis.window = win;
  globalThis.document = win.document;
  try {
    const { mountOpsFinanceHubView } = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const cleanup = await mountOpsFinanceHubView(
      host,
      {
        doc: win.document,
        actor: { email: 'founder@timestravel.vn', role: 'super_admin', staffRole: 'founder', isSuperAdmin: true, isFounderViewer: true },
        client: founderClient,
        bootstrap: { config: { activeDataEnv: 'pilot' } },
        onToast: () => {}
      },
      { section: 'reports', subTab: 'reserve_funds' }
    );
    await new Promise((r) => setTimeout(r, 80));
    const dpRow = host.querySelector('[data-dp-code="DP-DULICH"]');
    assert.ok(dpRow, 'DP-DULICH row must render from real list_reserve_funds API');
    assert.ok(dpRow.textContent.includes('12.000.000'), `Expected real DP-DULICH budget 12.000.000đ, got: ${dpRow.textContent}`);
    const repTable = host.querySelector('[data-report-2027-table="true"]');
    assert.ok(repTable, 'Report 2027 7x5 table must render from real report_2027_seven_groups API');
    assert.ok(repTable.textContent.includes('12.000.000') || repTable.textContent.includes('4.000.000'), `Expected non-zero real report value from OPEX voucher, got: ${repTable.textContent}`);
    assert.equal(host.querySelectorAll('[data-reports-readonly="true"] form').length, 0);
    cleanup?.();
  } finally {
    win.close();
  }
});
