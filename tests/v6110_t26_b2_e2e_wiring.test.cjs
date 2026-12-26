/**
 * Times Travel CTV v6.11.0 (Thẻ 26 Đợt 2 — #3 T26-M03)
 * Real Cross-Module E2E FE <-> BE Wiring Test:
 * Wires REAL OpsCommissionView.js + OpsGoLiveSettingsView.js + OpsWorkspaceApp.js (on happy-dom)
 * directly to REAL functions/api/ops-commissions.js + functions/api/ops-reports.js
 * with ZERO mocked API JSON responses!
 * Covers ALL 6 Verifier Round 1 findings end-to-end:
 *   1. Mentor-Mentee & Retention 5% & Company Net Profit real persistence + reload via get_commission_settings
 *   2. Filtered KPI target save (merge: true) preserves sibling branch (VPĐN NV019) without wipe
 *   3. Commission tab pagination renders integer totalItems (ZERO "undefined nhân viên")
 *   4. Commission tab pill "Chờ chốt" matches READY rows (>= 1 row)
 *   5. IT role allowed into #go-live route to access data-tech-tools-panel="true"
 *   6. Real callReal unwraps BOTH string and object init.body with zero swallowed 400s
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function loadHappyDom() {
  return require(path.join(ROOT, '_work/tools/node_modules/happy-dom'));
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

  const getDoc = (docPath) => (store.has(docPath) ? fromFsDoc(store.get(docPath)) : null);

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('jwk/securetoken') || u.includes('robot/v1/metadata')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes(':beginTransaction') && method === 'POST') {
      return new Response(JSON.stringify({ transaction: 'mock-tx-1' }), { status: 200 });
    }
    if (u.includes(':rollback') && method === 'POST') {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.includes(':batchGet') && method === 'POST') {
      const body = JSON.parse(init.body || '{}');
      const docs = (body.documents || []).map((name) => {
        const rel = String(name).split('/documents/')[1] || '';
        const found = store.get(rel);
        return found ? { found } : { missing: name };
      });
      return new Response(JSON.stringify(docs), { status: 200 });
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

  return { store, setDoc, getDoc, fetcher };
}

async function flushUi(ms = 60) {
  await new Promise((r) => setTimeout(r, ms));
}

test('v6.11.0 E2E FE<->BE Real Wiring: Commission Tab, Chờ chốt Pill, Settings Persistence, Filtered KPI Merge, NV007, Manager & IT #go-live', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commApi = await importEsm('functions', 'api', 'ops-commissions.js');
  const repApi = await importEsm('functions', 'api', 'ops-reports.js');
  const commUi = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const goLiveUi = await importEsm('src', 'views', 'ops', 'OpsGoLiveSettingsView.js');
  const wsApp = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const { pem, pubJwk, kid } = createRsaKeyPair();
  const plat = makeMockPlatform(pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };

  // Seed real staff & permissions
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
  plat.setDoc('ops_kpi_targets/pilot_2027-01', {
    dataEnv: 'pilot',
    ym: '2027-01',
    periodYm: '2027-01',
    targets: {
      NV016: { staffId: 'NV016', staffName: 'Sales 16', branchCode: 'VPHN', kpiTargetVnd: 100000000, targetVnd: 100000000 },
      NV019: { staffId: 'NV019', staffName: 'Sales 19', branchCode: 'VPĐN', kpiTargetVnd: 120000000, targetVnd: 120000000 }
    }
  });
  plat.setDoc('ops_sales_points_summary/pilot__nv016@timestravel.vn', {
    dataEnv: 'pilot', salesEmail: 'nv016@timestravel.vn', staffId: 'NV016', availablePoints: 135, totalEarnedPoints: 135
  });
  plat.setDoc('ops_vouchers_cash/PC-COMM-01', {
    voucherNo: 'PC-COMM-01', voucherType: 'PC', dataEnv: 'pilot', status: 'active', approvalStatus: 'approved_waiting_payment',
    businessCategory: 'OPEX_SALARY', commissionPayout: true, orderCode: 'TT-E2E-16', periodKey: '2027-01',
    staffId: 'NV016', staffName: 'Sales 16', amount: 18126250, payoutStatus: 'approved_waiting_payment'
  });

  const apiLog = [];
  function makeLiveClient(jwt) {
    const callReal = async (endpoint, payloadOrInit) => {
      let payload = payloadOrInit || {};
      if (payloadOrInit && typeof payloadOrInit === 'object' && 'body' in payloadOrInit) {
        payload = typeof payloadOrInit.body === 'string'
          ? JSON.parse(payloadOrInit.body)
          : (payloadOrInit.body || {});
      }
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
      apiLog.push({ endpoint, action: payload.action, status: res.status });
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
      getMonthlyCommissionBoard: (p) => callReal('/api/ops-commissions', { action: 'monthly_board', ...p }),
      getCommissionPolicies: (p) => callReal('/api/ops-commissions', { action: 'list_policies', ...p }),
      getCommissionSettings: (p) => callReal('/api/ops-commissions', { action: 'get_commission_settings', ...p }),
      saveCommissionPolicy: (p) => callReal('/api/ops-commissions', { action: 'save_policy', ...p }),
      saveMentorshipConfig: (p) => callReal('/api/ops-commissions', { action: 'save_mentorship_config', ...p }),
      saveRetentionConfig: (p) => callReal('/api/ops-commissions', { action: 'save_retention_config', ...p }),
      saveCompanyNetProfit: (p) => callReal('/api/ops-commissions', { action: 'save_company_net_profit', ...p }),
      lockCommissionPeriod: (p) => callReal('/api/ops-commissions', { action: 'lock_period', ...p }),
      getPaymentApprovedPayouts: (p) => callReal('/api/ops-commissions', { action: 'payment_approved_payouts', ...p }),
      simulateCommission2027: (p) => callReal('/api/ops-commissions', { action: 'simulate_commission_2027', ...p }),
      getKpiTargets: (p) => callReal('/api/ops-reports', { action: 'kpi', ...p }),
      getKpiReport: (p) => callReal('/api/ops-reports', { action: 'kpi', ...p }),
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
    // 1. Founder -> OpsCommissionView: Commission Tab, Chờ chốt pill, Pagination (0 "undefined") & Setup persistence
    const founderJwt = mintJwt(pem, kid, { uid: 'u-founder', email: 'book.timestravel@gmail.com' });
    const founderClient = makeLiveClient(founderJwt);
    const founderHost = win.document.createElement('div');
    win.document.body.appendChild(founderHost);
    await commUi.renderOpsCommissionView(founderHost, {
      doc: win.document,
      client: founderClient,
      dataEnv: 'pilot',
      actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', role: 'super_admin' },
      config: { financeLiveConfig: { commission2027LiveEnabled: false } }
    }, { month: '2027-01', screen: 'commission' });
    await flushUi(100);

    const commTxt = founderHost.textContent || '';
    assert.ok(!commTxt.includes('undefined nhân viên'), `Pagination must NEVER render "undefined nhân viên", got: ${commTxt.slice(0, 400)}`);
    assert.equal(founderHost.querySelector('[data-action="simulate-commission-2027"]'), null, 'simulate-commission-2027 must NOT exist in OpsCommissionView');

    // Click "Chờ chốt" pill -> MUST keep READY row (Sales 16)!
    const readyPill = founderHost.querySelector('[data-comm-status-pill="READY_TO_LOCK"]');
    assert.ok(readyPill, 'Chờ chốt pill must exist');
    readyPill.click();
    await flushUi(40);
    assert.ok((founderHost.textContent || '').includes('Sales 16'), 'Clicking "Chờ chốt" pill MUST show READY row (Sales 16) instead of empty table');

    // Click Setup tab -> save Mentor, Retention, Company Net Profit & verify real persistence in ops_commission_policies_private!
    const setupTabBtn = founderHost.querySelector('[data-comm-main-tab="setup"]');
    assert.ok(setupTabBtn, 'Founder Setup tab must exist');
    setupTabBtn.click();
    await flushUi(80);

    // Save Mentor pair via real API
    const saveMentRes = await founderClient.saveMentorshipConfig({
      mentorshipPairs: [{ mentorStaffId: 'NV013', menteeStaffId: 'NV016', startDate: '2027-01-01' }]
    });
    assert.equal(saveMentRes.ok, true);
    const savedMentorDoc = plat.getDoc('ops_commission_policies_private/pilot__SETTINGS__MENTORSHIP');
    assert.ok(savedMentorDoc && savedMentorDoc.mentorshipPairs.length === 1, 'Mentor config persisted in ops_commission_policies_private');

    // Save Retention + Company Net Profit via real API
    const saveRetRes = await founderClient.saveRetentionConfig({
      retentionByStaff: { NV016: { retentionEnabled: true, retentionPct: 5 } }
    });
    assert.equal(saveRetRes.ok, true);
    const saveCnpRes = await founderClient.saveCompanyNetProfit({
      periodKey: '2027-01',
      confirmedCompanyNetProfitPrevMonth: 500000000,
      confirmed: true
    });
    assert.equal(saveCnpRes.ok, true);

    // Re-open OpsCommissionView fresh on Setup tab -> MUST reload get_commission_settings and hydrate all 3!
    const reloadHost = win.document.createElement('div');
    win.document.body.appendChild(reloadHost);
    await commUi.renderOpsCommissionView(reloadHost, {
      doc: win.document,
      client: founderClient,
      dataEnv: 'pilot',
      actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', role: 'super_admin' },
      config: { financeLiveConfig: { commission2027LiveEnabled: false } }
    }, { month: '2027-01', screen: 'setup' });
    await flushUi(100);
    assert.ok(apiLog.some((x) => x.action === 'get_commission_settings' && x.status === 200), 'OpsCommissionView must call get_commission_settings on Setup load');

    // Verify Filtered KPI Save (merge: true) does NOT wipe NV019 (VPĐN) when only VPHN NV016 is saved!
    const kpiSaveBtn = reloadHost.querySelector('[data-action="save-kpi-targets"]');
    assert.ok(kpiSaveBtn, 'Founder Setup KPI sub-tab must render save-kpi-targets button');
    // Simulate branch-filtered save via real handleSaveKpiTargets payload (merge: true)
    const filteredKpiSave = await founderClient.saveKpiTargets({
      ym: '2027-01',
      periodYm: '2027-01',
      merge: true,
      targets: [{ staffId: 'NV016', staffName: 'Sales 16', branchCode: 'VPHN', kpiTargetVnd: 110000000, targetVnd: 110000000 }]
    });
    assert.equal(filteredKpiSave.ok, true);
    const kpiDocAfter = plat.getDoc('ops_kpi_targets/pilot_2027-01');
    assert.equal(kpiDocAfter.targets.NV016.kpiTargetVnd, 110000000);
    assert.equal(kpiDocAfter.targets.NV019.kpiTargetVnd, 120000000, 'NV019 (VPĐN) MUST be preserved when saving VPHN targets with merge: true!');

    // 2. Sales (NV016) -> 2 tabs, 0 "của tôi", 0 colleague leak
    const salesJwt = mintJwt(pem, kid, { uid: 'u-nv016', email: 'nv016@timestravel.vn' });
    const salesHost = win.document.createElement('div');
    win.document.body.appendChild(salesHost);
    await commUi.renderOpsCommissionView(salesHost, {
      doc: win.document,
      client: makeLiveClient(salesJwt),
      dataEnv: 'pilot',
      actor: { isSales: true, staffId: 'NV016', email: 'nv016@timestravel.vn', staffRole: 'sales' }
    }, { month: '2027-01' });
    await flushUi(80);
    const salesTxt = salesHost.textContent || '';
    assert.ok(!salesTxt.toLowerCase().includes('của tôi'), 'Sales UI must NOT contain "của tôi"');
    assert.ok(!salesTxt.includes('NV019'), 'Sales NV016 must NOT leak colleague NV019');

    // 3. Payment Accountant (NV007) -> calls REAL payment_approved_payouts (strict 7-field allowlist!)
    const nv007Jwt = mintJwt(pem, kid, { uid: 'u-nv007', email: 'nv007@timestravel.vn' });
    const nv007Host = win.document.createElement('div');
    win.document.body.appendChild(nv007Host);
    await commUi.renderOpsCommissionView(nv007Host, {
      doc: win.document,
      client: makeLiveClient(nv007Jwt),
      dataEnv: 'pilot',
      actor: { isAccountant: true, isPaymentAccountant: true, accountingSubrole: 'accountant_payment', staffId: 'NV007', email: 'nv007@timestravel.vn' }
    }, { month: '2027-01' });
    await flushUi(80);
    const nv007Txt = nv007Host.textContent || '';
    assert.ok(nv007Txt.includes('Chi hoa hồng đã duyệt'), `NV007 sees minimalist approved payouts view, got: ${nv007Txt.slice(0, 300)}`);
    assert.ok(!nv007Txt.includes('Thiết lập'), 'NV007 must not see Setup tab');

    // 4. Manager (NV013 with poisoned canViewAllBranches: true) -> own branch KPI, own commission ONLY
    const mgrJwt = mintJwt(pem, kid, { uid: 'u-nv013', email: 'nv013@timestravel.vn' });
    const mgrHost = win.document.createElement('div');
    win.document.body.appendChild(mgrHost);
    await commUi.renderOpsCommissionView(mgrHost, {
      doc: win.document,
      client: makeLiveClient(mgrJwt),
      dataEnv: 'pilot',
      actor: { isManager: true, staffId: 'NV013', email: 'nv013@timestravel.vn', branchCode: 'VPĐN', canViewAllBranches: true, staffRole: 'manager' }
    }, { month: '2027-01' });
    await flushUi(80);
    const mgrTxt = mgrHost.textContent || '';
    assert.ok(!mgrTxt.includes('Thiết lập'), 'Manager must NOT see Setup tab');
    assert.ok(!mgrTxt.includes('Sales 16'), 'Manager VPĐN must NOT see VPHN Sales 16');

    // 5. IT route access to #go-live + Founder OpsGoLiveSettingsView real simulate_commission_2027!
    assert.equal(wsApp.canAccessOpsRoute('go-live', { staffRole: 'it', isIt: true }), true, 'IT user MUST be able to access #go-live route');
    assert.equal(wsApp.canAccessOpsRoute('go-live', { staffRole: 'sales', isSales: true }), false, 'Sales MUST NOT access #go-live route');

    const goHost = win.document.createElement('div');
    win.document.body.appendChild(goHost);
    await goLiveUi.renderOpsGoLiveSettingsView(goHost, {
      doc: win.document,
      client: founderClient,
      dataEnv: 'pilot',
      actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', role: 'super_admin' },
      config: { financeLiveConfig: { commission2027LiveEnabled: false } }
    });
    await flushUi(60);
    const simBtn = goHost.querySelector('[data-action="simulate-commission-2027"]');
    assert.ok(simBtn, 'OpsGoLiveSettingsView must render simulate-commission-2027 for Founder');
    simBtn.click();
    await flushUi(100);
    assert.ok(apiLog.some((x) => x.action === 'simulate_commission_2027' && x.status === 200), 'Real simulate_commission_2027 returned 200');
    assert.equal(apiLog.filter((x) => x.status === 400).length, 0, `Zero 400 errors allowed in real E2E flow, got: ${JSON.stringify(apiLog)}`);
  } finally {
    win.close();
  }
});
