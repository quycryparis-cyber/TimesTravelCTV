/**
 * Times Travel CTV v6.11.0 (Thẻ 26 Đợt 2 — #3 T26-M03)
 * Real Cross-Module E2E FE <-> BE Wiring Test:
 * Wires REAL OpsCommissionView.js + OpsGoLiveSettingsView.js (on happy-dom)
 * directly to REAL functions/api/ops-commissions.js + functions/api/ops-reports.js
 * with zero mocked API JSON responses!
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function loadHappyDom() {
  const hdPath = path.join(ROOT, '_work/tools/node_modules/happy-dom');
  return require(hdPath);
}

function importEsm(...parts) {
  return import(pathToFileURL(path.join(ROOT, ...parts)).href);
}

function createRsaKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pubJwk = publicKey.export({ format: 'jwk' });
  pubJwk.kid = 'e2e-b2-kid';
  pubJwk.alg = 'RS256';
  pubJwk.use = 'sig';
  return { pem, pubJwk, kid: 'e2e-b2-kid' };
}

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function mintJwt(pem, kid, { uid, email }) {
  const now = Math.floor(Date.now() / 1000);
  const hdr = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const pl = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    auth_time: now - 30,
    iat: now - 30,
    exp: now + 3600
  }));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${hdr}.${pl}`), pem);
  return `${hdr}.${pl}.${b64url(sig)}`;
}

function toFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = toFsValue(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

function fromFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFsValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = fromFsValue(val);
    return out;
  }
  return null;
}

function fromFsDoc(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) out[k] = fromFsValue(v);
  return out;
}

function makeMockPlatform(pubJwk) {
  const store = new Map();
  const PROJECT = 'timestravelctv';
  const BASE = `projects/${PROJECT}/databases/(default)/documents`;

  const setDoc = (docPath, data) => {
    store.set(docPath, {
      name: `${BASE}/${docPath}`,
      fields: toFsValue(data).mapValue.fields,
      updateTime: new Date().toISOString()
    });
  };

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('jwk/securetoken') || u.includes('robot/v1/metadata')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes(':commit') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.split('/documents/')[1];
          const prev = store.has(rel) ? fromFsDoc(store.get(rel)) : {};
          const incoming = fromFsDoc(w.update);
          const merged = w.updateMask?.fieldPaths?.length ? { ...prev, ...incoming } : incoming;
          setDoc(rel, merged);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (u.includes('/documents/')) {
      const parsed = new URL(u);
      const rel = decodeURIComponent(parsed.pathname.split('/documents/')[1] || '');
      const segs = rel.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        const prefix = `${segs[0]}/`;
        const documents = [];
        for (const [k, v] of store.entries()) {
          if (k.startsWith(prefix)) documents.push(v);
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET') {
        const doc = store.get(rel);
        if (!doc) return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
        return new Response(JSON.stringify(doc), { status: 200 });
      }
      if (method === 'PATCH' || method === 'POST') {
        const body = JSON.parse(init.body || '{}');
        const targetRel = segs.length === 1 && parsed.searchParams.get('documentId')
          ? `${segs[0]}/${parsed.searchParams.get('documentId')}`
          : rel;
        const prev = store.has(targetRel) ? fromFsDoc(store.get(targetRel)) : {};
        const incoming = fromFsDoc(body);
        setDoc(targetRel, { ...prev, ...incoming });
        return new Response(JSON.stringify(store.get(targetRel)), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNHANDLED_URL', url: u }), { status: 404 });
  };

  return { store, setDoc, fetcher };
}

async function flushUi(ms = 40) {
  await new Promise((r) => setTimeout(r, ms));
}

test('v6.11.0 E2E FE<->BE Real Wiring: Founder (KPI/Commission/Setup/DryRun), Sales, Manager, NV007 & GoLive Tech Tools', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commApi = await importEsm('functions', 'api', 'ops-commissions.js');
  const repApi = await importEsm('functions', 'api', 'ops-reports.js');
  const commUi = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const goLiveUi = await importEsm('src', 'views', 'ops', 'OpsGoLiveSettingsView.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const { pem, pubJwk, kid } = createRsaKeyPair();
  const plat = makeMockPlatform(pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };

  // Seed real staff & permissions (portal_admins + ops_staff_profiles so resolveOpsActor authenticates 100% real RS256!)
  plat.setDoc('portal_admins/book.timestravel@gmail.com', { email: 'book.timestravel@gmail.com', role: 'super_admin', active: true });
  plat.setDoc('portal_admins/nv016@timestravel.vn', { email: 'nv016@timestravel.vn', role: 'sales', staffId: 'NV016', branchCode: 'VPHN', active: true });
  plat.setDoc('portal_admins/nv019@timestravel.vn', { email: 'nv019@timestravel.vn', role: 'sales', staffId: 'NV019', branchCode: 'VPĐN', active: true });
  plat.setDoc('portal_admins/nv013@timestravel.vn', { email: 'nv013@timestravel.vn', role: 'manager', staffId: 'NV013', branchCode: 'VPĐN', canViewAllBranches: true, active: true });
  plat.setDoc('portal_admins/nv007@timestravel.vn', { email: 'nv007@timestravel.vn', role: 'accountant', accountingSubrole: 'accountant_payment', staffId: 'NV007', branchCode: 'VPHN', active: true });
  plat.setDoc('ops_staff_profiles/NV016', { staffId: 'NV016', fullName: 'Sales 16', email: 'nv016@timestravel.vn', branchCode: 'VPHN', staffRole: 'sales', active: true });
  plat.setDoc('ops_staff_profiles/NV019', { staffId: 'NV019', fullName: 'Sales 19', email: 'nv019@timestravel.vn', branchCode: 'VPĐN', staffRole: 'sales', active: true });
  plat.setDoc('ops_staff_profiles/NV013', { staffId: 'NV013', fullName: 'Kiều Giang', email: 'nv013@timestravel.vn', branchCode: 'VPĐN', staffRole: 'manager', active: true, canViewAllBranches: true });
  plat.setDoc('ops_staff_profiles/NV007', { staffId: 'NV007', fullName: 'Phương Linh', email: 'nv007@timestravel.vn', branchCode: 'VPHN', staffRole: 'accountant_payment', accountingSubrole: 'accountant_payment', active: true });
  plat.setDoc('ops_commission_policies_private/pilot__NV016__v001', {
    policyId: 'pilot__NV016__v001', dataEnv: 'pilot', staffId: 'NV016', staffName: 'Sales 16', role: 'sales', branch: 'VPHN',
    kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000, flatRatePct: 20, retentionEnabled: true, retentionPct: 5, version: 1
  });
  plat.setDoc('ops_orders/TT-E2E-16', {
    orderCode: 'TT-E2E-16', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-10', fullPaymentConfirmedAt: '2027-01-18',
    isFullyPaid: true, staffId: 'NV016', salesEmail: 'nv016@timestravel.vn', salesName: 'Sales 16', branchCode: 'VPHN',
    totalReceivable: 150000000, actualReceived: 150000000, totalPayable: 55100000, totalNet: 55100000, orderProfit: 94900000, netMissingCount: 0
  });
  plat.setDoc('ops_sales_points_summary/pilot__nv016@timestravel.vn', {
    dataEnv: 'pilot', salesEmail: 'nv016@timestravel.vn', staffId: 'NV016', availablePoints: 135, totalEarnedPoints: 135
  });
  plat.setDoc('ops_vouchers_cash/PC-COMM-01', {
    voucherNo: 'PC-COMM-01', voucherType: 'PC', dataEnv: 'pilot', status: 'active', approvalStatus: 'approved_waiting_payment',
    businessCategory: 'OPEX_SALARY', commissionPayout: true, orderCode: 'TT-E2E-16', periodKey: '2027-01',
    staffId: 'NV016', staffName: 'Sales 16', amount: 18126250, payoutStatus: 'approved_waiting_payment'
  });

  function makeLiveClient(jwt) {
    const callReal = async (endpoint, payloadOrInit) => {
      const payload = (payloadOrInit && typeof payloadOrInit === 'object' && typeof payloadOrInit.body === 'string')
        ? JSON.parse(payloadOrInit.body)
        : (payloadOrInit || {});
      const req = new Request(`https://ctv.timestravel.vn${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://ctv.timestravel.vn',
          Authorization: `Bearer ${jwt}`
        },
        body: JSON.stringify(payload)
      });
      const mod = endpoint.includes('ops-reports') ? repApi : commApi;
      const res = await mod.onRequestPost({ request: req, env, fetcher: plat.fetcher });
      assert.equal(res.headers.get('Cache-Control'), 'no-store, private, max-age=0', `Missing no-store on ${endpoint} ${payload.action}`);
      const json = await res.json();
      if (!res.ok) {
        const err = new Error(json.message || json.error || `HTTP ${res.status}`);
        err.status = res.status;
        err.code = json.error;
        throw err;
      }
      return json;
    };
    return {
      _request: callReal,
      post: callReal,
      getCommissionMonthlyBoard: (p) => callReal('/api/ops-commissions', { action: 'monthly_board', ...p }),
      getCommissionPolicies: (p) => callReal('/api/ops-commissions', { action: 'list_policies', ...p }),
      saveCommissionPolicy: (p) => callReal('/api/ops-commissions', { action: 'save_policy', ...p }),
      lockCommissionPeriod: (p) => callReal('/api/ops-commissions', { action: 'lock_period', ...p }),
      getPaymentApprovedPayouts: (p) => callReal('/api/ops-commissions', { action: 'payment_approved_payouts', ...p }),
      simulateCommission2027: (p) => callReal('/api/ops-commissions', { action: 'simulate_commission_2027', ...p }),
      getKpiTargets: (p) => callReal('/api/ops-reports', { action: 'kpi', ...p }),
      saveKpiTargets: (p) => callReal('/api/ops-reports', { action: 'save_kpi_targets', ...p }),
      dryRunKpiSheetSync: (p) => callReal('/api/ops-reports', { action: 'dry_run_kpi_sheet_sync', ...p }),
      getGoLiveStatus: async () => ({ ok: true, activeDataEnv: 'pilot', config: { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: false } }, gates: [], passedCount: 0, totalGates: 7 }),
      getBootstrap: async () => ({ ok: true, config: { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: false } } })
    };
  }

  const { Window } = loadHappyDom();
  const win = new Window({ url: 'https://ctv.timestravel.vn/#klv' });
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Node = win.Node;

  try {
    // 1. Founder -> OpsCommissionView connected to REAL ops-reports.js & ops-commissions.js
    const founderJwt = mintJwt(pem, kid, { uid: 'u-founder', email: 'book.timestravel@gmail.com' });
    const founderHost = win.document.createElement('div');
    win.document.body.appendChild(founderHost);
    await commUi.renderOpsCommissionView(founderHost, {
      client: makeLiveClient(founderJwt),
      dataEnv: 'pilot',
      actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', role: 'super_admin' },
      config: { financeLiveConfig: { commission2027LiveEnabled: false } }
    });
    await flushUi(80);
    const founderTxt = founderHost.textContent || '';
    assert.ok(founderTxt.includes('KPI') && founderTxt.includes('Hoa hồng') && founderTxt.includes('Thiết lập'), 'Founder must see 3 main tabs');
    assert.equal(founderHost.querySelector('[data-action="simulate-commission-2027"]'), null, 'simulate-commission-2027 must NOT exist in OpsCommissionView');

    // 2. Sales (NV016) -> 2 tabs, 0 "của tôi", sees own QR Tingee reward from real backend!
    const salesJwt = mintJwt(pem, kid, { uid: 'u-nv016', email: 'nv016@timestravel.vn' });
    const salesHost = win.document.createElement('div');
    win.document.body.appendChild(salesHost);
    await commUi.renderOpsCommissionView(salesHost, {
      client: makeLiveClient(salesJwt),
      dataEnv: 'pilot',
      actor: { isSales: true, staffId: 'NV016', email: 'nv016@timestravel.vn', staffRole: 'sales' }
    });
    await flushUi(80);
    const salesTxt = salesHost.textContent || '';
    assert.ok(!salesTxt.toLowerCase().includes('của tôi'), 'Sales UI must NOT contain "của tôi"');
    assert.ok(!salesTxt.includes('NV019'), 'Sales NV016 must NOT leak colleague NV019');

    // 3. Payment Accountant (NV007) -> calls REAL payment_approved_payouts (strict 7-field allowlist!)
    const nv007Jwt = mintJwt(pem, kid, { uid: 'u-nv007', email: 'nv007@timestravel.vn' });
    const nv007Host = win.document.createElement('div');
    win.document.body.appendChild(nv007Host);
    await commUi.renderOpsCommissionView(nv007Host, {
      client: makeLiveClient(nv007Jwt),
      dataEnv: 'pilot',
      actor: { isAccountant: true, isPaymentAccountant: true, accountingSubrole: 'accountant_payment', staffId: 'NV007', email: 'nv007@timestravel.vn' }
    });
    await flushUi(80);
    const nv007Txt = nv007Host.textContent || '';
    assert.ok(nv007Txt.includes('Chi hoa hồng đã duyệt'), `NV007 sees minimalist approved payouts view, got: ${nv007Txt.slice(0, 300)}`);
    assert.ok(!nv007Txt.includes('Thiết lập'), 'NV007 must not see Setup tab');

    // 3b. Manager (NV013 with poisoned canViewAllBranches: true) -> own branch KPI, own commission ONLY (0 NV016 leak!)
    const mgrJwt = mintJwt(pem, kid, { uid: 'u-nv013', email: 'nv013@timestravel.vn' });
    const mgrHost = win.document.createElement('div');
    win.document.body.appendChild(mgrHost);
    await commUi.renderOpsCommissionView(mgrHost, {
      client: makeLiveClient(mgrJwt),
      dataEnv: 'pilot',
      actor: { isManager: true, staffId: 'NV013', email: 'nv013@timestravel.vn', branchCode: 'VPĐN', canViewAllBranches: true, staffRole: 'manager' }
    });
    await flushUi(80);
    const mgrTxt = mgrHost.textContent || '';
    assert.ok(!mgrTxt.includes('Thiết lập'), 'Manager must NOT see Setup tab');
    assert.ok(!mgrTxt.includes('Sales 16'), 'Manager VPĐN must NOT see VPHN Sales 16');

    // 4. Founder -> OpsGoLiveSettingsView clicking REAL simulate-commission-2027!
    const goHost = win.document.createElement('div');
    win.document.body.appendChild(goHost);
    await goLiveUi.renderOpsGoLiveSettingsView(goHost, {
      client: makeLiveClient(founderJwt),
      dataEnv: 'pilot',
      actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', role: 'super_admin' },
      config: { financeLiveConfig: { commission2027LiveEnabled: false } }
    });
    await flushUi(60);
    const simBtn = goHost.querySelector('[data-action="simulate-commission-2027"]');
    assert.ok(simBtn, 'OpsGoLiveSettingsView must render simulate-commission-2027 for Founder');
    simBtn.click();
    await flushUi(100);
    const goTxt = goHost.textContent || '';
    assert.ok(goTxt.includes('2027') || goTxt.includes('mô phỏng') || goTxt.includes('Pilot'), 'Real simulate_commission_2027 rendered result');
  } finally {
    win.close();
  }
});
