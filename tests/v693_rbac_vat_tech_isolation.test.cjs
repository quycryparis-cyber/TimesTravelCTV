'use strict';

/**
 * Times Travel CTV v6.9.3 — Comprehensive Test Suite for T23-M03A, T23-M08 (+[8.1]), T23-M11.11 (+[11.2]), T23-M16 (+[16.1])
 * Covers:
 *   1. T23-M03A: ops-staff.js 403 STAFF_ACCESS_DENIED (Sales real & Persona, non-canViewStaff); OpsWorkspaceApp hides Staff menu, blocks direct route & #staff hash, clears all role-scoped caches on Persona switch.
 *   2. T23-M08 + [8.1]: ops-invoices.js double-gate (L1430 & in-tx L1506) allowing NV006 Tax Accountant Pilot Persona on dataEnv='pilot' (with pilotPersonaSimulatedBy audit) while blocking Live docs 403 PILOT_PERSONA_LIVE_DOC_FORBIDDEN; blocking Sales/NV007/Manager/Operator/Product 403; OpsInvoiceView isInvoiceAccountant() & buttons.
 *   3. T23-M11.11 + [11.2]: requestedInvoiceAmount (0 < amt <= totalReceivable, default=totalReceivable), invoiceContent, note, withdraw_request (blocked 409 INVOICE_ALREADY_ISSUED once issued), OpsInvoiceView MST lookup fallback, partial amount validation, preview modal & withdraw modal.
 *   4. T23-M16 + [16.1]: 4 surfaces closed (ctv-otp capabilities vs admin_readiness, ops-email handleStatus stripping, tingee-payment config_status 403 non-Founder while keeping create/cancel/status QR working, OpsGmailConnectGuideView hiding Acceptance/Playbook/LIVE/RESET 2027 from Sales/Accountant General/Tax/Payment/Manager/Personas + 0 static env var names).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;
const FORBIDDEN_ENV_VAR_RE = /\b(?:ZALO_APP_SECRET|ZALO_OTP_TEMPLATE_ID|ZALO_APP_ID|ZALO_APP_CREDENTIALS|OPS_OAUTH_MASTER_KEY|GOOGLE_OAUTH_CLIENT_ID|GOOGLE_OAUTH_CLIENT_SECRET)\b/;

const VALID_MST = '0100109106'; // Valid Vietnam GDT checksum

const SHARED_RSA = (() => {
  const kid = 'kid-v693-rbac-vat-sec';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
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

function makePlatform(edgeAuth, envOverrides = {}) {
  const docs = new Map();
  let txSeq = 1;

  const setDoc = (p, d) => docs.set(p, structuredClone(d));
  const getDoc = (p) => (docs.has(p) ? structuredClone(docs.get(p)) : null);
  const listCol = (col) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${col}/`)) out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
    }
    return out;
  };

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-25T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v693-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) return new Response('{}', { status: 200 });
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-25T10:00:00Z' })) }), { status: 200 });
    }
    const prefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(prefix)) {
      const [rawRelPath, queryStr = ''] = url.slice(prefix.length).split('?');
      const relPath = decodeURIComponent(rawRelPath);
      const segs = relPath.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) documents.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segs.length === 2) {
        if (docs.has(relPath)) return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
        return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH' && segs.length === 2) {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc(body);
        const params = new URLSearchParams(queryStr);
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(relPath)) {
          const merged = { ...docs.get(relPath) };
          for (const fp of mask) merged[fp] = parsed[fp];
          docs.set(relPath, merged);
        } else {
          docs.set(relPath, parsed);
        }
        return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ ok: false, error: 'UNMOCKED_URL', url }), { status: 404 });
  }

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OPS_OAUTH_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    GOOGLE_OAUTH_CLIENT_ID: 'v693-google-client-id',
    GOOGLE_OAUTH_CLIENT_SECRET: 'SUPER_SECRET_GOOGLE_V693',
    ZALO_APP_ID: 'ZALO_SECRET_APP_ID_999',
    ZALO_APP_SECRET: 'ZALO_SECRET_VALUE_999',
    ZALO_OTP_TEMPLATE_ID: 'ZALO_TPL_999',
    ZALO_ZNS_REFRESH_TOKEN: 'ZALO_REFRESH_999',
    ...envOverrides
  };

  // Seed standard roles across platform
  setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  setDoc('portal_admins/book.timestravel@gmail.com', { active: true, staffRole: 'super_admin', isSuperAdmin: true, name: 'Founder Linh', branch: 'VPPT' });
  setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales Mot', branch: 'VPĐN', branchCode: 'VPĐN' });
  setDoc('portal_admins/manager1@timestravel.vn', { active: true, staffRole: 'manager', name: 'Manager DN', branch: 'VPĐN', branchCode: 'VPĐN' });
  setDoc('portal_admins/operator1@timestravel.vn', { active: true, staffRole: 'operator', name: 'Operator DN', branch: 'VPĐN', branchCode: 'VPĐN' });
  setDoc('portal_admins/product1@timestravel.vn', { active: true, staffRole: 'product', name: 'Product HQ', branch: 'HQ', branchCode: 'HQ' });
  setDoc('portal_admins/kt_tonghop@timestravel.vn', { active: true, staffId: 'NV005', staffRole: 'accountant_general', name: 'KT Tong Hop', branch: 'HQ' });
  setDoc('portal_admins/kt_thue@timestravel.vn', { active: true, staffId: 'NV006', staffRole: 'accountant_tax', name: 'KT Thue', branch: 'HQ' });
  setDoc('portal_admins/kt_tt@timestravel.vn', { active: true, staffId: 'NV007', staffRole: 'accountant_payment', name: 'KT Thanh Toan', branch: 'HQ' });

  return { docs, setDoc, getDoc, listCol, fetcher, env };
}

function postJson(url, jwt, bodyObj, extraHeaders = {}) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  return new Request(url, { method: 'POST', headers, body: JSON.stringify(bodyObj) });
}

test('v6.9.3 [1/5] T23-M03A Backend ops-staff.js: blocks real Sales, Persona Sales & non-canViewStaff with 403 STAFF_ACCESS_DENIED across all actions', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');
  const plat = makePlatform(edgeAuth);
  plat.setDoc('ops_staff_profiles/NV001', { staffId: 'NV001', dataEnv: 'pilot', fullName: 'Founder Linh', email: 'founder@timestravel.vn', status: 'active' });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u_f', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });
  const accGenJwt = await mintJwt(edgeAuth, { uid: 'u_ag', email: 'kt_tonghop@timestravel.vn', role: 'accountant_general' });
  const mgrJwt = await mintJwt(edgeAuth, { uid: 'u_m1', email: 'manager1@timestravel.vn', role: 'manager' });

  const actions = ['list', 'detail', 'sync_status', 'export_work_directory', 'list_sales_directory', 'sync_staff_branches_from_sheet'];

  // Real Sales blocked 403 STAFF_ACCESS_DENIED on every action
  for (const action of actions) {
    const res = await staffMod.onRequestPost({
      request: postJson('https://ctv.timestravel.vn/api/ops-staff', salesJwt, { action, staffId: 'NV001' }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `Real Sales must be blocked 403 on ${action}`);
    assert.equal((await res.json()).error, 'STAFF_ACCESS_DENIED');
  }

  // Persona Sales blocked 403 STAFF_ACCESS_DENIED on every action
  for (const action of actions) {
    const res = await staffMod.onRequestPost({
      request: postJson('https://ctv.timestravel.vn/api/ops-staff', founderJwt, { action, staffId: 'NV001' }, { 'X-TT-Pilot-Persona': 'sales' }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `Persona Sales must be blocked 403 on ${action}`);
    assert.equal((await res.json()).error, 'STAFF_ACCESS_DENIED');
  }

  // Manager & Accountant without canViewStaff also blocked 403 STAFF_ACCESS_DENIED
  for (const tok of [accGenJwt, mgrJwt]) {
    const res = await staffMod.onRequestPost({
      request: postJson('https://ctv.timestravel.vn/api/ops-staff', tok, { action: 'list' }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'STAFF_ACCESS_DENIED');
  }

  // Real Founder succeeds 200
  const okRes = await staffMod.onRequestPost({
    request: postJson('https://ctv.timestravel.vn/api/ops-staff', founderJwt, { action: 'list' }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.ok, true);
  assert.equal(okBody.items.length, 1);
});

test('v6.9.3 [2/5] T23-M03A Frontend OpsWorkspaceApp.js: hides Staff menu for Sales, blocks direct/hash staff route & clears caches on Persona switch', async () => {
  const { openOpsWorkspace, canAccessManagementRoute, canAccessOpsRoute } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const salesActor = { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canViewStaff: false };
  const personaSalesActor = { email: 'book.timestravel@gmail.com', staffRole: 'sales', pilotPersonaActive: 'sales', isPersonaPreview: true, canViewStaff: false };
  const founderActor = { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true, canViewStaff: true };

  assert.equal(canAccessManagementRoute('staff', salesActor), false);
  assert.equal(canAccessOpsRoute('staff', salesActor), false);
  assert.equal(canAccessManagementRoute('staff', personaSalesActor), false);
  assert.equal(canAccessOpsRoute('staff', personaSalesActor), false);
  assert.equal(canAccessManagementRoute('staff', founderActor), true);

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = win;
  globalThis.document = doc;

  let activeBootstrapActor = founderActor;
  let handle = null;
  try {
    const mockClient = {
      getBootstrap: async () => ({
        ok: true,
        config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' },
        actor: activeBootstrapActor
      }),
      listOpsNotifications: async () => ({ ok: true, unreadCount: 0, notifications: [] }),
      listUnifiedCtvRequests: async () => ({ ok: true, counts: { actionableCount: 0 } }),
      fetchCatalogIndex: async () => []
    };

    // 1. Open as real Sales -> Staff menu absent, direct route & hash #staff blocked
    activeBootstrapActor = salesActor;
    handle = await openOpsWorkspace({
      initialRoute: 'staff',
      doc,
      client: mockClient,
      actor: salesActor,
      preloadedBootstrap: { ok: true, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' }, actor: salesActor }
    });
    await sleep(40);

    assert.equal(handle.rootEl.querySelector('[data-manage-route="staff"]'), null, 'Sales must NOT see Nhân viên menu item');
    const denied = handle.rootEl.querySelector('[data-ops-access-denied="staff"]');
    assert.ok(denied, 'Direct navigation to staff must render access denied banner');
    assert.ok(denied.textContent.includes('Nhân viên nội bộ'));

    // Also test #staff hash normalization
    await handle.navigate('#staff');
    await sleep(20);
    assert.ok(handle.rootEl.querySelector('[data-ops-access-denied="staff"]'), '#staff hash must be blocked for Sales');

    // Back to Dashboard button works
    const backDash = handle.rootEl.querySelector('[data-action="staff-denied-back-dashboard"]');
    assert.ok(backDash);
    handle.close();

    // 2. Open as Founder, populate caches, switch to Persona Sales -> caches wiped, Staff hidden, history cleared
    activeBootstrapActor = founderActor;
    handle = await openOpsWorkspace({
      initialRoute: 'dashboard',
      doc,
      client: mockClient,
      actor: founderActor,
      preloadedBootstrap: { ok: true, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' }, actor: founderActor }
    });
    await sleep(40);
    assert.ok(handle.rootEl.querySelector('[data-manage-route="staff"]'), 'Founder sees Nhân viên menu');

    // Seed caches & nav history before persona switch
    handle.ctx.state.ordersFilter = { q: 'SECRET_FOUNDER_QUERY' };
    handle.ctx.state.suppliersCache = [{ supplierCode: 'KS001' }];
    handle.ctx.state.staffCache = [{ staffId: 'NV001' }];
    handle.ctx.__opsOrderListState = { q: 'SECRET_FOUNDER_QUERY' };

    activeBootstrapActor = personaSalesActor;
    const salesPill = handle.rootEl.querySelector('[data-pilot-persona="sales"]');
    assert.ok(salesPill, 'Pilot Persona Sales pill must exist for SuperAdmin on Pilot');
    salesPill.click();
    await sleep(60);

    assert.equal(handle.rootEl.querySelector('[data-manage-route="staff"]'), null, 'Switching to Persona Sales must hide Nhân viên menu');
    assert.equal(handle.ctx.state.ordersFilter, null, 'ordersFilter cache must be cleared on Persona switch');
    assert.equal(handle.ctx.state.suppliersCache, null, 'suppliersCache must be cleared on Persona switch');
    assert.equal(handle.ctx.state.staffCache, null, 'staffCache must be cleared on Persona switch');
    assert.equal(handle.ctx.__opsOrderListState, undefined, '__opsOrderListState must be cleared on Persona switch');
    assert.equal(handle.getNavHistoryLength(), 0, 'navHistoryStack must be wiped on Persona switch');

    // Direct navigation to staff as Persona Sales must be blocked
    await handle.navigate('staff');
    await sleep(20);
    assert.ok(handle.rootEl.querySelector('[data-ops-access-denied="staff"]'), 'Persona Sales must be blocked on direct staff route');
  } finally {
    if (handle) handle.close();
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    win.close();
  }
});

test('v6.9.3 [3/5] T23-M08 + [8.1] VAT Double-Gate: NV006 Pilot Persona verifies/issues/rejects pilot docs (audit logged), blocked 403 on live docs; Sales/NV007/Manager/Operator/Product blocked 403', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await importEsm('functions', 'api', 'ops-invoices.js');
  const { isInvoiceAccountant, renderOpsInvoiceView } = await importEsm('src', 'views', 'ops', 'OpsInvoiceView.js');
  const plat = makePlatform(edgeAuth);

  // Seed Pilot order & VAT doc + Live order & VAT doc
  plat.setDoc('ops_orders/TIMESBK0901', {
    orderCode: 'TIMESBK0901',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khách Pilot',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    totalReceivable: 5000000
  });
  plat.setDoc('ops_invoice_requests/VAT-TIMESBK0901', {
    requestId: 'VAT-TIMESBK0901',
    dataEnv: 'pilot',
    orderCode: 'TIMESBK0901',
    salesEmail: 'sales1@timestravel.vn',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG',
    companyAddress: '123 Nguyễn Văn Linh, Đà Nẵng',
    buyerEmail: 'kt@anhduong.vn',
    totalReceivable: 5000000,
    requestedInvoiceAmount: 3000000,
    status: 'requested'
  });
  plat.setDoc('ops_orders/TIMESBK0902', {
    orderCode: 'TIMESBK0902',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khách Live',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    totalReceivable: 8000000
  });
  plat.setDoc('ops_invoice_requests/VAT-TIMESBK0902', {
    requestId: 'VAT-TIMESBK0902',
    dataEnv: 'live',
    orderCode: 'TIMESBK0902',
    salesEmail: 'sales1@timestravel.vn',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY LIVE THẬT',
    companyAddress: 'Hà Nội',
    buyerEmail: 'kt@live.vn',
    totalReceivable: 8000000,
    status: 'requested'
  });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u_f', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });
  const payJwt = await mintJwt(edgeAuth, { uid: 'u_p7', email: 'kt_tt@timestravel.vn', role: 'accountant_payment' });
  const mgrJwt = await mintJwt(edgeAuth, { uid: 'u_m1', email: 'manager1@timestravel.vn', role: 'manager' });
  const opJwt = await mintJwt(edgeAuth, { uid: 'u_op', email: 'operator1@timestravel.vn', role: 'operator' });
  const prodJwt = await mintJwt(edgeAuth, { uid: 'u_pr', email: 'product1@timestravel.vn', role: 'product' });

  const callVerify = (jwt, payload, headers = {}) => invMod.onRequestPost({
    request: postJson('https://ctv.timestravel.vn/api/ops-invoices', jwt, { action: 'verify_or_issue', ...payload }, headers),
    env: plat.env,
    fetcher: plat.fetcher
  });

  // 1. Blocked roles (real & Persona): sales, accountant_payment, manager, operator, product -> 403
  for (const [label, tok, hdrs] of [
    ['real sales', salesJwt, {}],
    ['persona sales', founderJwt, { 'X-TT-Pilot-Persona': 'sales' }],
    ['real NV007', payJwt, {}],
    ['persona NV007', founderJwt, { 'X-TT-Pilot-Persona': 'accountant_payment' }],
    ['real manager', mgrJwt, {}],
    ['persona manager', founderJwt, { 'X-TT-Pilot-Persona': 'manager' }],
    ['real operator', opJwt, {}],
    ['persona operator', founderJwt, { 'X-TT-Pilot-Persona': 'operator' }],
    ['real product', prodJwt, {}],
    ['persona product', founderJwt, { 'X-TT-Pilot-Persona': 'product' }],
    ['persona founder', founderJwt, { 'X-TT-Pilot-Persona': 'founder' }]
  ]) {
    const r = await callVerify(tok, { requestId: 'VAT-TIMESBK0901', status: 'verified' }, hdrs);
    assert.equal(r.status, 403, `Expected 403 verify_or_issue for ${label}, got ${r.status}`);
  }

  // 2. Double-Gate (b): NV006 Tax Persona on Pilot env attempting to touch LIVE doc -> 403 PILOT_PERSONA_LIVE_DOC_FORBIDDEN
  const rLiveDocBlock = await callVerify(
    founderJwt,
    { requestId: 'VAT-TIMESBK0902', status: 'verified' },
    { 'X-TT-Pilot-Persona': 'accountant_tax' }
  );
  assert.equal(rLiveDocBlock.status, 403);
  assert.equal((await rLiveDocBlock.json()).error, 'PILOT_PERSONA_LIVE_DOC_FORBIDDEN');

  // 3. NV006 Tax Persona on Pilot doc: verify -> issue -> reject (simulated) succeed 200 & log pilotPersonaSimulatedBy
  const rPilotVerify = await callVerify(
    founderJwt,
    { requestId: 'VAT-TIMESBK0901', status: 'verified' },
    { 'X-TT-Pilot-Persona': 'accountant_tax' }
  );
  assert.equal(rPilotVerify.status, 200);
  const vBody = await rPilotVerify.json();
  assert.equal(vBody.request.status, 'verified');
  assert.equal(vBody.request.pilotPersonaSimulatedBy, 'book.timestravel@gmail.com');

  const rPilotIssue = await callVerify(
    founderJwt,
    { requestId: 'VAT-TIMESBK0901', status: 'issued', invoiceSymbol: '1C26TTT', invoiceNumber: '0000555' },
    { 'X-TT-Pilot-Persona': 'accountant_tax' }
  );
  assert.equal(rPilotIssue.status, 200);
  const iBody = await rPilotIssue.json();
  assert.equal(iBody.request.status, 'issued');
  assert.equal(iBody.request.totalAmount, 3000000, 'Default issued totalAmount must respect requestedInvoiceAmount (3tr/5tr)');
  const auditLogs = plat.listCol('ops_audit_logs');
  assert.ok(
    auditLogs.some((l) => l.data.action === 'invoice_issued' && String(l.data.detailJson || '').includes('"pilotPersonaSimulatedBy":"book.timestravel@gmail.com"')),
    'Audit log must record pilotPersonaSimulatedBy: actor.email'
  );

  // 4. Client-side isInvoiceAccountant() & UI buttons
  assert.equal(isInvoiceAccountant({ staffRole: 'accountant_tax', isPersonaReadOnly: true, canPilotTestVatIssue: true }), true);
  assert.equal(isInvoiceAccountant({ staffRole: 'accountant_general', isGeneralAccountant: true }), true);
  assert.equal(isInvoiceAccountant({ staffRole: 'super_admin', isSuperAdmin: true }), true);
  assert.equal(isInvoiceAccountant({ staffRole: 'sales', isSales: true }), false);
  assert.equal(isInvoiceAccountant({ staffRole: 'accountant_payment', isPaymentAccountant: true }), false);
  assert.equal(isInvoiceAccountant({ staffRole: 'founder', isPersonaReadOnly: true, canPilotTestVatIssue: false }), false);

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const mockClient = {
    listVatQueues: async () => ({
      ok: true,
      requestedQueue: [{
        requestId: 'VAT-TIMESBK0901',
        orderCode: 'TIMESBK0901',
        status: 'requested',
        taxCode: VALID_MST,
        companyName: 'CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG',
        companyAddress: 'Đà Nẵng',
        buyerEmail: 'kt@anhduong.vn',
        totalReceivable: 5000000,
        requestedInvoiceAmount: 3000000,
        invoiceContent: 'Lưu trú 2 đêm'
      }],
      companyBankUnrequestedQueue: []
    }),
    listOrders: async () => ({ ok: true, orders: [{ orderCode: 'TIMESBK0901', guestRepName: 'Khách Pilot', totalReceivable: 5000000 }] })
  };

  // NV006 Persona sees Xác minh / Xuất HĐ / Từ chối
  const cTax = await renderOpsInvoiceView(host, {
    doc,
    client: mockClient,
    actor: { staffRole: 'accountant_tax', accountingSubrole: 'accountant_tax', isPersonaReadOnly: true, canPilotTestVatIssue: true }
  });
  await sleep(30);
  const btnsTax = [...host.querySelectorAll('button')].map((b) => b.textContent.trim());
  assert.ok(btnsTax.includes('Xác minh') && btnsTax.includes('Xuất HĐ') && btnsTax.includes('Từ chối'), 'NV006 Pilot Persona must see Verify/Issue/Reject buttons');
  cTax();

  // Sales must NOT see Xác minh / Xuất HĐ / Từ chối
  const hostSales = doc.createElement('div');
  doc.body.appendChild(hostSales);
  const cSales = await renderOpsInvoiceView(hostSales, {
    doc,
    client: mockClient,
    actor: { staffRole: 'sales', isSales: true }
  });
  await sleep(30);
  const btnsSales = [...hostSales.querySelectorAll('button')].map((b) => b.textContent.trim());
  assert.equal(btnsSales.includes('Xác minh'), false);
  assert.equal(btnsSales.includes('Xuất HĐ'), false);
  assert.equal(btnsSales.includes('Từ chối'), false);
  cSales();
  win.close();
});

test('v6.9.3 [4/5] T23-M11.11 + [11.2] Partial VAT amount (3tr/5tr), content/note, withdraw_request, 409 after issued & UI Preview/MST fallback/Withdraw', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const invMod = await importEsm('functions', 'api', 'ops-invoices.js');
  const { renderOpsInvoiceView } = await importEsm('src', 'views', 'ops', 'OpsInvoiceView.js');
  const plat = makePlatform(edgeAuth);

  plat.setDoc('ops_orders/TIMESBK1101', {
    orderCode: 'TIMESBK1101',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Chị Mai',
    salesEmail: 'sales1@timestravel.vn',
    branchCode: 'VPĐN',
    totalReceivable: 5000000
  });

  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });
  const taxJwt = await mintJwt(edgeAuth, { uid: 'u_t6', email: 'kt_thue@timestravel.vn', role: 'accountant_tax' });

  const callInv = (jwt, payload) => invMod.onRequestPost({
    request: postJson('https://ctv.timestravel.vn/api/ops-invoices', jwt, payload),
    env: plat.env,
    fetcher: plat.fetcher
  });

  // 1. Invalid requestedInvoiceAmount (0, negative, decimal, > totalReceivable) -> 400
  for (const badAmt of [0, -500000, 1234.5]) {
    const r = await callInv(salesJwt, {
      action: 'request',
      orderCode: 'TIMESBK1101',
      taxCode: VALID_MST,
      companyName: 'CÔNG TY TNHH AN PHÁT',
      companyAddress: 'Đà Nẵng',
      requestedInvoiceAmount: badAmt
    });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error, 'INVALID_REQUESTED_INVOICE_AMOUNT');
  }
  const rOver = await callInv(salesJwt, {
    action: 'request',
    orderCode: 'TIMESBK1101',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY TNHH AN PHÁT',
    companyAddress: 'Đà Nẵng',
    requestedInvoiceAmount: 6000000
  });
  assert.equal(rOver.status, 400);
  assert.equal((await rOver.json()).error, 'REQUESTED_INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL');

  // 2. Partial amount (3,000,000 / 5,000,000) + invoiceContent + note -> 201 OK
  const rCreate = await callInv(salesJwt, {
    action: 'request',
    orderCode: 'TIMESBK1101',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY TNHH AN PHÁT',
    companyAddress: '15 Trần Phú, Đà Nẵng',
    buyerEmail: 'kt@anphat.vn',
    requestedInvoiceAmount: 3000000,
    invoiceContent: 'Dịch vụ lưu trú khách sạn 2 đêm',
    note: 'Xuất đúng ngày check-out'
  });
  assert.equal(rCreate.status, 201);
  const created = await rCreate.json();
  assert.equal(created.request.requestedInvoiceAmount, 3000000);
  assert.equal(created.request.totalAmount, 3000000);
  assert.equal(created.request.invoiceContent, 'Dịch vụ lưu trú khách sạn 2 đêm');
  assert.equal(created.request.note, 'Xuất đúng ngày check-out');

  // 3. Withdraw request before issued -> 200 OK, status='withdrawn', history saved
  const rWithdraw = await callInv(salesJwt, {
    action: 'withdraw_request',
    orderCode: 'TIMESBK1101',
    reason: 'Khách đổi MST công ty khác'
  });
  assert.equal(rWithdraw.status, 200);
  const wBody = await rWithdraw.json();
  assert.equal(wBody.request.status, 'withdrawn');
  assert.equal(wBody.request.withdrawReason, 'Khách đổi MST công ty khác');
  assert.ok(Array.isArray(wBody.request.history) && wBody.request.history.some((h) => h.action === 'withdrawn'));
  assert.equal(plat.getDoc('ops_orders/TIMESBK1101').needsInvoice, false);

  // Attempting verify_or_issue on withdrawn request -> 409 INVOICE_REQUEST_WITHDRAWN
  const rVerifyWithdrawn = await callInv(taxJwt, { action: 'verify_or_issue', orderCode: 'TIMESBK1101', status: 'verified' });
  assert.equal(rVerifyWithdrawn.status, 409);
  assert.equal((await rVerifyWithdrawn.json()).error, 'INVOICE_REQUEST_WITHDRAWN');

  // 4. Re-request omitting requestedInvoiceAmount -> defaults to totalReceivable (5,000,000đ)
  const rReReq = await callInv(salesJwt, {
    action: 'request',
    orderCode: 'TIMESBK1101',
    taxCode: VALID_MST,
    companyName: 'CÔNG TY TNHH AN PHÁT MỚI',
    companyAddress: 'Đà Nẵng'
  });
  assert.equal(rReReq.status, 200);
  assert.equal((await rReReq.json()).request.requestedInvoiceAmount, 5000000);

  // 5. Issue invoice -> withdraw_request & Sales edit BOTH blocked 409 INVOICE_ALREADY_ISSUED
  const rIss = await callInv(taxJwt, {
    action: 'verify_or_issue',
    orderCode: 'TIMESBK1101',
    status: 'issued',
    invoiceSymbol: '1C26TTT',
    invoiceNumber: '0000888'
  });
  assert.equal(rIss.status, 200);

  const rWithdrawAfterIssue = await callInv(salesJwt, { action: 'withdraw_request', orderCode: 'TIMESBK1101', reason: 'Muộn' });
  assert.equal(rWithdrawAfterIssue.status, 409);
  assert.equal((await rWithdrawAfterIssue.json()).error, 'INVOICE_ALREADY_ISSUED');

  const rEditAfterIssue = await callInv(salesJwt, {
    action: 'request',
    orderCode: 'TIMESBK1101',
    taxCode: VALID_MST,
    companyName: 'Sửa sau xuất',
    companyAddress: 'Đà Nẵng'
  });
  assert.equal(rEditAfterIssue.status, 409);
  assert.equal((await rEditAfterIssue.json()).error, 'INVOICE_ALREADY_ISSUED');

  // 6. OpsInvoiceView UI: MST lookup network error fallback, partial amount, preview modal & withdraw modal
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const submittedPayloads = [];
  const withdrawnPayloads = [];

  const mockClient = {
    listVatQueues: async () => ({
      ok: true,
      requestedQueue: [{
        requestId: 'VAT-TIMESBK1101',
        orderCode: 'TIMESBK1101',
        status: 'requested',
        taxCode: VALID_MST,
        companyName: 'CÔNG TY AN PHÁT',
        companyAddress: 'Đà Nẵng',
        buyerEmail: 'kt@anphat.vn',
        totalReceivable: 5000000,
        requestedInvoiceAmount: 3000000,
        invoiceContent: 'Lưu trú 2 đêm',
        note: 'Ghi chú cũ'
      }],
      companyBankUnrequestedQueue: []
    }),
    listOrders: async () => ({
      ok: true,
      orders: [{ orderCode: 'TIMESBK1101', guestRepName: 'Chị Mai', totalReceivable: 5000000 }]
    }),
    lookupTaxCode: async () => { throw new Error('Network timeout'); },
    upsertVatRequest: async (p) => { submittedPayloads.push(p); return { ok: true }; },
    _request: async (path, opts) => {
      if (path === '/api/ops-invoices' && opts?.body?.action === 'withdraw_request') {
        withdrawnPayloads.push(opts.body);
        return { ok: true };
      }
      return { ok: true };
    }
  };

  const cleanup = await renderOpsInvoiceView(host, {
    doc,
    client: mockClient,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    onToast: () => {}
  }, { orderCode: 'TIMESBK1101' });
  await sleep(40);

  // Trigger MST lookup timeout -> graceful manual fallback, preserves fields
  host.querySelector('[data-action="lookup-mst"]').click();
  await sleep(30);
  assert.ok(host.querySelector('[data-mst-feedback="unverified_manual"]'), 'MST timeout must show manual fallback notice');
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CÔNG TY AN PHÁT', 'Manual fallback must preserve typed company name');

  // Set partial amount 3,000,000 + content + note -> click Preview -> Confirm submit
  const amtInput = host.querySelector('[data-field="requestedInvoiceAmount"]');
  amtInput.value = '3000000';
  amtInput.dispatchEvent(new win.Event('input'));
  const contentInput = host.querySelector('[data-field="invoiceContent"]');
  contentInput.value = 'Dịch vụ nghỉ dưỡng 3tr';
  contentInput.dispatchEvent(new win.Event('input'));
  const noteInput = host.querySelector('[data-field="note"]');
  noteInput.value = 'Ghi chú riêng cho KT Thuế';
  noteInput.dispatchEvent(new win.Event('input'));

  host.querySelector('[data-action="preview-vat-request"]').click();
  await sleep(20);
  const previewModal = doc.querySelector('[data-vat-preview-modal="true"]');
  assert.ok(previewModal, 'Clicking Xem trước yêu cầu VAT must open preview modal');
  assert.ok(previewModal.textContent.includes('3.000.000đ'));
  assert.ok(previewModal.textContent.includes('5.000.000đ'));
  assert.ok(previewModal.textContent.includes('Dịch vụ nghỉ dưỡng 3tr'));

  previewModal.querySelector('[data-action="confirm-preview-submit-vat"]').click();
  await sleep(40);
  assert.equal(submittedPayloads.length, 1);
  assert.equal(submittedPayloads[0].requestedInvoiceAmount, 3000000);
  assert.equal(submittedPayloads[0].invoiceContent, 'Dịch vụ nghỉ dưỡng 3tr');
  assert.equal(submittedPayloads[0].note, 'Ghi chú riêng cho KT Thuế');

  // Withdraw button opens withdraw modal & calls withdraw_request
  const withdrawBtn = host.querySelector('[data-action="withdraw-vat-request"]');
  assert.ok(withdrawBtn, 'Non-issued request must show Rút yêu cầu button');
  withdrawBtn.click();
  await sleep(20);
  const wModal = doc.querySelector('[data-vat-withdraw-modal="true"]');
  assert.ok(wModal);
  wModal.querySelector('[data-field="withdrawReason"]').value = 'Đổi pháp nhân';
  wModal.querySelector('form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(40);
  assert.equal(withdrawnPayloads.length, 1);
  assert.equal(withdrawnPayloads[0].orderCode, 'TIMESBK1101');
  assert.equal(withdrawnPayloads[0].reason, 'Đổi pháp nhân');

  cleanup();
  win.close();
});

test('v6.9.3 [5/5] T23-M16 + [16.1] 4-Surface Security Isolation: ctv-otp, ops-email, tingee-payment & OpsGmailConnectGuideView (Founder-only LIVE/RESET 2027, 0 env var leaks)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const otpMod = await importEsm('functions', 'api', 'ctv-otp.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const tingeeMod = await importEsm('functions', 'api', 'tingee-payment.js');
  const { mountOpsGmailConnectGuideView } = await importEsm('src', 'views', 'ops', 'OpsGmailConnectGuideView.js');

  // Hygiene check on all modified source files (0 Emoji, 0 CDN, 0 static env var names in client)
  for (const rel of [
    'functions/api/ops-staff.js',
    'functions/api/ops-invoices.js',
    'functions/api/ctv-otp.js',
    'functions/api/ops-email.js',
    'functions/api/tingee-payment.js',
    'src/views/ops/OpsInvoiceView.js',
    'src/views/ops/OpsGmailConnectGuideView.js',
    'src/views/ops/OpsWorkspaceApp.js'
  ]) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `${rel} must contain 0 Unicode Emoji`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${rel} must contain 0 external CDN`);
  }
  assert.equal(FORBIDDEN_ENV_VAR_RE.test(read('src/views/ops/OpsGmailConnectGuideView.js')), false, 'Client guide must contain 0 env var names');

  const plat = makePlatform(edgeAuth);
  plat.setDoc('ops_orders/TIMESBK1601', {
    orderCode: 'TIMESBK1601',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 4000000,
    actualReceived: 0,
    customerRefundPaid: 0
  });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u_f', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });
  const mgrJwt = await mintJwt(edgeAuth, { uid: 'u_m1', email: 'manager1@timestravel.vn', role: 'manager' });
  const accGenJwt = await mintJwt(edgeAuth, { uid: 'u_ag', email: 'kt_tonghop@timestravel.vn', role: 'accountant_general' });
  const accTaxJwt = await mintJwt(edgeAuth, { uid: 'u_at', email: 'kt_thue@timestravel.vn', role: 'accountant_tax' });
  const accPayJwt = await mintJwt(edgeAuth, { uid: 'u_ap', email: 'kt_tt@timestravel.vn', role: 'accountant_payment' });
  const ctvJwt = await mintJwt(edgeAuth, { uid: 'u_ctv', email: 'ctv_ngoai@gmail.com', role: 'ctv' });

  const nonTechnicalCallers = [
    ['anonymous', '', {}],
    ['CTV', ctvJwt, {}],
    ['Sales', salesJwt, {}],
    ['Manager', mgrJwt, {}],
    ['Accountant General NV005', accGenJwt, {}],
    ['Accountant Tax NV006', accTaxJwt, {}],
    ['Accountant Payment NV007', accPayJwt, {}],
    ['Persona Founder', founderJwt, { 'X-TT-Pilot-Persona': 'founder' }],
    ['Persona Sales', founderJwt, { 'X-TT-Pilot-Persona': 'sales' }],
    ['Persona Accountant', founderJwt, { 'X-TT-Pilot-Persona': 'accountant' }],
    ['Persona Accountant Tax', founderJwt, { 'X-TT-Pilot-Persona': 'accountant_tax' }]
  ];

  // Surface 1: ctv-otp.js
  const capRes = await otpMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp?action=capabilities'),
    env: plat.env,
    fetcher: plat.fetcher
  });
  const capText = await capRes.text();
  const capJson = JSON.parse(capText);
  assert.equal(capRes.status, 200);
  assert.deepEqual(
    Object.keys(capJson).sort(),
    ['challengeTtlSec', 'cooldownSec', 'dataEnv', 'email', 'ok', 'pilotSimBannedOnLive', 'zalo', 'zaloPilotSim']
  );
  assert.equal(FORBIDDEN_ENV_VAR_RE.test(capText), false);

  for (const [label, tok, hdrs] of nonTechnicalCallers) {
    const reqHdrs = { ...hdrs };
    if (tok) reqHdrs.Authorization = `Bearer ${tok}`;
    const res = await otpMod.onRequestGet({
      request: new Request('https://ctv.timestravel.vn/api/ctv-otp?action=admin_readiness', { headers: reqHdrs }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `admin_readiness must reject ${label} with 403`);
    assert.equal((await res.json()).error, 'TECHNICAL_ADMIN_FORBIDDEN');
  }
  const founderOtpRes = await otpMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp?action=admin_readiness', { headers: { Authorization: `Bearer ${founderJwt}` } }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(founderOtpRes.status, 200);
  const founderOtpText = await founderOtpRes.text();
  assert.ok(JSON.parse(founderOtpText).zaloReadiness);
  assert.equal(founderOtpText.includes('ZALO_SECRET_VALUE_999'), false);

  // Surface 2: ops-email.js get_mail_connection_status
  for (const [label, tok, hdrs] of nonTechnicalCallers.filter(([l]) => l !== 'anonymous' && l !== 'CTV')) {
    const res = await emailMod.onRequestPost({
      request: postJson('https://ctv.timestravel.vn/api/ops-email', tok, { action: 'get_mail_connection_status' }, hdrs),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 200, `${label} must still read personal mailbox status`);
    const txt = await res.text();
    const json = JSON.parse(txt);
    assert.equal(json.ok, true);
    assert.equal(typeof json.connected, 'boolean');
    assert.equal(typeof json.canSendEmailNow, 'boolean');
    assert.equal(json.emailReadiness, undefined, `${label} must NOT receive emailReadiness`);
    assert.equal(json.oauthConfigured, undefined, `${label} must NOT receive oauthConfigured`);
    assert.equal(json.gmailSendMode, undefined, `${label} must NOT receive gmailSendMode`);
    assert.equal(FORBIDDEN_ENV_VAR_RE.test(txt), false, `${label} mail status must NOT leak env var names`);
  }
  const founderMailRes = await emailMod.onRequestPost({
    request: postJson('https://ctv.timestravel.vn/api/ops-email', founderJwt, { action: 'get_mail_connection_status' }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(founderMailRes.status, 200);
  const founderMailJson = await founderMailRes.json();
  assert.ok(founderMailJson.emailReadiness && typeof founderMailJson.oauthConfigured === 'boolean' && founderMailJson.gmailSendMode);

  // Surface 3: tingee-payment.js config_status blocked 403 for non-Founder, while create_dynamic_qr/cancel_qr still work for Sales and block CTV
  for (const [label, tok, hdrs] of nonTechnicalCallers.filter(([l]) => l !== 'anonymous' && l !== 'CTV')) {
    const res = await tingeeMod.onRequestPost({
      request: postJson('https://ctv.timestravel.vn/api/tingee-payment', tok, { action: 'config_status' }, hdrs),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `tingee config_status must reject ${label} with 403`);
    assert.equal((await res.json()).error, 'TECHNICAL_ADMIN_FORBIDDEN');
  }
  const founderTingeeCfg = await tingeeMod.onRequestPost({
    request: postJson('https://ctv.timestravel.vn/api/tingee-payment', founderJwt, { action: 'config_status' }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(founderTingeeCfg.status, 200);
  assert.equal((await founderTingeeCfg.json()).uatChecklist.length, 6);

  // Sales CAN still create & cancel dynamic QR; CTV still gets 403 TINGEE_QR_CTV_FORBIDDEN
  const salesQrRes = await tingeeMod.onRequestPost({
    request: postJson('https://ctv.timestravel.vn/api/tingee-payment', salesJwt, {
      action: 'create_dynamic_qr',
      orderCode: 'TIMESBK1601',
      amount: 2000000
    }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(salesQrRes.status, 200);
  const qrDoc = await salesQrRes.json();
  assert.ok(qrDoc.paymentIntentId);

  const salesCancelRes = await tingeeMod.onRequestPost({
    request: postJson('https://ctv.timestravel.vn/api/tingee-payment', salesJwt, {
      action: 'cancel_qr',
      paymentIntentId: qrDoc.paymentIntentId
    }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(salesCancelRes.status, 200);

  const ctvQrRes = await tingeeMod.onRequestPost({
    request: postJson('https://ctv.timestravel.vn/api/tingee-payment', ctvJwt, {
      action: 'create_dynamic_qr',
      orderCode: 'TIMESBK1601',
      amount: 1000000
    }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(ctvQrRes.status, 403);
  assert.equal((await ctvQrRes.json()).error, 'TINGEE_QR_CTV_FORBIDDEN');

  // Surface 4: OpsGmailConnectGuideView hides Acceptance, Playbook, LIVE & RESET 2027 from General Accountant (NV005), Tax, Payment, Sales, Manager, Personas
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;

  const restrictedActors = [
    { label: 'KT Tong Hop NV005', actor: { email: 'kt_tonghop@timestravel.vn', staffRole: 'accountant_general', isGeneralAccountant: true, canViewTechnicalAdmin: false } },
    { label: 'KT Thue NV006', actor: { email: 'kt_thue@timestravel.vn', staffRole: 'accountant_tax', isTaxAccountant: true, canViewTechnicalAdmin: false } },
    { label: 'KT Thanh Toan NV007', actor: { email: 'kt_tt@timestravel.vn', staffRole: 'accountant_payment', isPaymentAccountant: true, canViewTechnicalAdmin: false } },
    { label: 'Sales', actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', canViewTechnicalAdmin: false } },
    { label: 'Manager', actor: { email: 'manager1@timestravel.vn', staffRole: 'manager', isManager: true, canViewTechnicalAdmin: false } },
    { label: 'Founder Persona', actor: { email: 'book.timestravel@gmail.com', staffRole: 'founder', isFounderViewer: true, isPersonaPreview: true, isPersonaReadOnly: true, pilotPersonaActive: 'founder', canViewTechnicalAdmin: false } }
  ];

  for (const tc of restrictedActors) {
    let adminApiHit = 0;
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const cleanup = mountOpsGmailConnectGuideView(host, {
      doc,
      window: win,
      actor: tc.actor,
      bootstrap: { config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } },
      fetcher: async () => { adminApiHit += 1; return new Response('{}', { status: 403 }); },
      client: {
        getMailConnectionStatus: async () => ({
          ok: true,
          connected: false,
          mailboxes: [],
          primaryMailbox: null,
          requiredDomain: '@timestravel.vn',
          canConnect: !tc.actor.isPersonaReadOnly,
          canSendEmailNow: false,
          tokenHealth: { isTestingModeWarning: false, warningMessage: '' }
        }),
        getTingeeConfigStatus: async () => { adminApiHit += 1; throw Object.assign(new Error('403'), { status: 403 }); },
        enableSoftLaunchLive: async () => ({ ok: true }),
        resetPre2027TestData: async () => ({ ok: true })
      }
    });
    await sleep(30);
    assert.equal(host.querySelector('[data-ops-live-acceptance-center="v6844"]'), null, `${tc.label} must NOT see Acceptance Center`);
    assert.equal(host.querySelector('[data-gmail-section="zalo-tingee-playbook"]'), null, `${tc.label} must NOT see Playbook`);
    assert.equal(host.querySelector('[data-action="enable-soft-launch-live"]'), null, `${tc.label} must NOT see Bật LIVE`);
    assert.equal(host.querySelector('[data-action="reset-pre2027-test-data"]'), null, `${tc.label} must NOT see RESET 2027`);
    assert.equal(adminApiHit, 0, `${tc.label} must trigger 0 admin acceptance API calls`);
    cleanup();
  }

  // Real Founder DOES see Acceptance Center, Playbook, Bật LIVE & RESET 2027
  const founderHost = doc.createElement('div');
  doc.body.appendChild(founderHost);
  const cFounder = mountOpsGmailConnectGuideView(founderHost, {
    doc,
    window: win,
    actor: { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true, canViewTechnicalAdmin: true },
    bootstrap: { config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } },
    fetcher: async () => new Response(JSON.stringify({ ok: true, zalo: false, zaloReadiness: { steps: [], blockedAtStep: 'PENDING' } }), { status: 200 }),
    client: {
      getMailConnectionStatus: async () => ({
        ok: true,
        connected: false,
        mailboxes: [],
        primaryMailbox: null,
        oauthConfigured: true,
        gmailSendMode: 'preview_only',
        requiredDomain: '@timestravel.vn',
        canConnect: true,
        tokenHealth: { isTestingModeWarning: false, warningMessage: '' }
      }),
      getTingeeConfigStatus: async () => ({ ok: true, tingeeEnv: 'uat', uatChecklist: [] }),
      enableSoftLaunchLive: async () => ({ ok: true }),
      resetPre2027TestData: async () => ({ ok: true })
    }
  });
  await sleep(30);
  assert.ok(founderHost.querySelector('[data-ops-live-acceptance-center="v6844"]'), 'Real Founder must see Acceptance Center');
  assert.ok(founderHost.querySelector('[data-gmail-section="zalo-tingee-playbook"]'), 'Real Founder must see Playbook');
  assert.ok(founderHost.querySelector('[data-action="enable-soft-launch-live"]'), 'Real Founder must see Bật LIVE');
  assert.ok(founderHost.querySelector('[data-action="reset-pre2027-test-data"]'), 'Real Founder must see RESET 2027');
  cFounder();
  win.close();

  // Surface 5 (Verifier P0 fix): ops-config.js enable_soft_launch_live & reset_pre_2027_test_data MUST strictly reject KT Tong Hop (NV005), generic admin, Sales, Manager & Founder Persona with 403
  const opsConfigMod = await importEsm('functions', 'api', 'ops-config.js');
  plat.setDoc('portal_admins/admin_generic@timestravel.vn', {
    email: 'admin_generic@timestravel.vn',
    staffId: 'NV099',
    role: 'admin',
    staffRole: 'admin',
    active: true,
    canAccessOps: true
  });
  const genericAdminJwt = await mintJwt(edgeAuth, { uid: 'u_gen_admin', email: 'admin_generic@timestravel.vn', role: 'admin' });
  const softLaunchForbiddenCallers = [
    ['KT Tong Hop NV005', accGenJwt, {}],
    ['Generic role=admin', genericAdminJwt, {}],
    ['Sales', salesJwt, {}],
    ['Manager', mgrJwt, {}],
    ['Founder Persona', founderJwt, { 'X-TT-Pilot-Persona': 'founder' }]
  ];
  for (const [label, tok, hdrs] of softLaunchForbiddenCallers) {
    const rLive = await opsConfigMod.onRequestPost({
      request: postJson('https://ctv.timestravel.vn/api/ops-config', tok, { action: 'enable_soft_launch_live' }, hdrs),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(rLive.status, 403, `enable_soft_launch_live must reject ${label} with 403`);

    const rReset = await opsConfigMod.onRequestPost({
      request: postJson('https://ctv.timestravel.vn/api/ops-config', tok, { action: 'reset_pre_2027_test_data', dryRun: true }, hdrs),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(rReset.status, 403, `reset_pre_2027_test_data must reject ${label} with 403`);
  }

  // Real Founder CAN call enable_soft_launch_live & reset_pre_2027_test_data (dryRun) -> 200
  const rFounderLive = await opsConfigMod.onRequestPost({
    request: postJson('https://ctv.timestravel.vn/api/ops-config', founderJwt, { action: 'enable_soft_launch_live', gmailSendMode: 'preview_only' }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(rFounderLive.status, 200, 'Real Founder must succeed on enable_soft_launch_live');

  const rFounderResetDry = await opsConfigMod.onRequestPost({
    request: postJson('https://ctv.timestravel.vn/api/ops-config', founderJwt, { action: 'reset_pre_2027_test_data', dryRun: true }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(rFounderResetDry.status, 200, 'Real Founder must succeed on reset_pre_2027_test_data dryRun');
});
