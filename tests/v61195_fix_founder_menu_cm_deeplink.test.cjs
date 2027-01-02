'use strict';

/**
 * Times Travel CTV v6.11.95 — Regression & Verification Suite
 * Covers:
 *  - TC01: Founder (book.timestravel@gmail.com, CA=all, CH=true, CB/CI/CJ/CK=false, CG=NONE)
 *          Management Menu on Desktop (1366x768) & Mobile (390x844):
 *          Chấm công at box 6 (index 5, SVG icon), Cài đặt & Go-Live at box 7 (index 6),
 *          no my-payslip inside Cài đặt cá nhân; opening Chấm công shows daily/monthly/duty/company_payroll
 *          (+ my_payslip if CL=true), strictly NO my_attendance, 0 write buttons anywhere,
 *          and clean unmount on tab switch / destroy. Also CA=none + CH=true still opens Chấm công.
 *  - TC02: Lan Anh (NV005) has all 5 attendance tabs + company_payroll (with write controls) + my_payslip;
 *          Regular staff has my_attendance + duty + my_payslip (NO company_payroll);
 *          NV006 Kế toán thuế has 0-DOM Chấm công (both Desktop & Mobile).
 *  - TC03: Canonical & legacy deep-links (/KLV?order=TIMESBK0327, /?order=TIMESBK0327,
 *          /?orderCode=TIMESBK0327, /#ops/order/TIMESBK0327) parse orderCode properly,
 *          persist across login gate via saveKlvPendingTarget/readKlvPendingTarget,
 *          open order-detail after login, and block unauthorized Sales with 403 (0 data leak)
 *          across BOTH real backend /api/ops-orders handler and OpsWorkspaceApp UI.
 *  - TC04: Hygiene Gate (0 Unicode emoji, 0 external CDN, 0 /functions/_lib/ imports from frontend).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');

const SHARED_RSA_KEYS = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SHARED_RSA_KID = 'kid-v61195-shared';
const SHARED_RSA_PEM = SHARED_RSA_KEYS.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SHARED_RSA_PUB_JWK = {
  ...SHARED_RSA_KEYS.publicKey.export({ format: 'jwk' }),
  kid: SHARED_RSA_KID,
  alg: 'RS256',
  use: 'sig'
};

async function importEsm(...rel) {
  return import(pathToFileURL(path.join(ROOT, ...rel)).href);
}

function withDom(width, height, url, fn) {
  if (typeof url === 'function') {
    fn = url;
    url = 'https://ctv.timestravel.vn/KLV';
  }
  return async () => {
    const win = new Window({ url, width, height });
    const keys = ['window', 'document', 'location', 'history', 'HTMLElement', 'CustomEvent', 'Event', 'localStorage', 'sessionStorage'];
    const prev = {};
    for (const k of keys) prev[k] = globalThis[k];
    globalThis.window = win;
    globalThis.document = win.document;
    globalThis.location = win.location;
    globalThis.history = win.history;
    globalThis.HTMLElement = win.HTMLElement;
    globalThis.CustomEvent = win.CustomEvent;
    globalThis.Event = win.Event;
    globalThis.localStorage = win.localStorage;
    globalThis.sessionStorage = win.sessionStorage;
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) globalThis[k] = prev[k];
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

function tick(ms = 30) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function encodeFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(encodeFsValue) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = encodeFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeFsValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, mv] of Object.entries(v.mapValue.fields || {})) out[k] = decodeFsValue(mv);
    return out;
  }
  return null;
}

function decodeFsDoc(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) out[k] = decodeFsValue(v);
  return out;
}

function createMockFirestoreEnv(edgeAuth, initialDocs = {}) {
  const projectId = 'timestravelctv';
  const basePath = `projects/${projectId}/databases/(default)/documents`;
  const store = new Map();
  for (const [k, v] of Object.entries(initialDocs)) {
    store.set(k, JSON.parse(JSON.stringify(v)));
  }

  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FB_PROJECT_ID: projectId,
    FB_SA_CLIENT_EMAIL: 'mock-sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA_PEM,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  function makeFsDocPayload(relKey, obj) {
    return {
      name: `${basePath}/${relKey}`,
      fields: encodeFsValue(obj).mapValue.fields,
      createTime: '2027-01-01T00:00:00Z',
      updateTime: '2027-01-01T00:00:00Z'
    };
  }

  async function mintJwt({ email, role = 'ops', isSuperAdmin = false }) {
    const iat = Math.floor(Date.now() / 1000) - 5;
    return edgeAuth.signRs256Jwt(
      {
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        sub: `uid_${email.replace(/[^a-z0-9]/gi, '_')}`,
        email,
        role,
        isSuperAdmin,
        iat,
        exp: iat + 3600
      },
      SHARED_RSA_PEM,
      { kid: SHARED_RSA_KID }
    );
  }

  async function fetcher(url, init = {}) {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA_PUB_JWK] }), { status: 200 });
    }
    if (u.includes(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const names = Array.isArray(body.documents) ? body.documents : [];
      const rows = names.map((fullName) => {
        const rel = fullName.replace(`${basePath}/`, '');
        return store.has(rel) ? { found: makeFsDocPayload(rel, store.get(rel)) } : { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (u.includes(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const col = body.structuredQuery?.from?.[0]?.collectionId || '';
      const f = body.structuredQuery?.where?.fieldFilter;
      const docs = [];
      for (const [k, obj] of store.entries()) {
        if (!k.startsWith(`${col}/`)) continue;
        if (f && f.op === 'EQUAL' && obj[f.field.fieldPath] !== decodeFsValue(f.value)) continue;
        if (f && f.op === 'IN' && !(decodeFsValue(f.value) || []).includes(obj[f.field.fieldPath])) continue;
        docs.push({ document: makeFsDocPayload(k, obj) });
      }
      return new Response(JSON.stringify(docs), { status: 200 });
    }
    if (u.includes(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of body.writes || []) {
        if (w.update?.name) {
          const rel = w.update.name.replace(`${basePath}/`, '');
          store.set(rel, decodeFsDoc(w.update));
        } else if (w.delete) {
          const rel = w.delete.replace(`${basePath}/`, '');
          store.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const parsed = new URL(u);
    const marker = '/databases/(default)/documents/';
    const idx = parsed.pathname.indexOf(marker);
    if (idx < 0) return new Response(JSON.stringify({ error: 'UNHANDLED_URL', url: u }), { status: 404 });
    const relPath = decodeURIComponent(parsed.pathname.slice(idx + marker.length)).replace(/^\/+|\/+$/g, '');
    const parts = relPath.split('/').filter(Boolean);

    if (method === 'GET' && parts.length === 1) {
      const col = parts[0];
      const documents = [];
      for (const [k, v] of store.entries()) {
        if (k.startsWith(`${col}/`)) documents.push(makeFsDocPayload(k, v));
      }
      return new Response(JSON.stringify({ documents }), { status: 200 });
    }
    if (method === 'GET' && parts.length === 2) {
      const key = `${parts[0]}/${parts[1]}`;
      if (!store.has(key)) return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      return new Response(JSON.stringify(makeFsDocPayload(key, store.get(key))), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }

  return { env, store, fetcher, mintJwt };
}

function loadPrompt4KlvHelpersInSandbox(win) {
  const src = fs.readFileSync(path.join(ROOT, 'assets', 'prompt4.js'), 'utf8');
  const startMarker = "const KLV_PENDING_TARGET_KEY='tt_klv_pending_target_v1';";
  const endMarker = "const RUNTIME_ERR_KEY='tt-runtime-errors-v1';";
  const sIdx = src.indexOf(startMarker);
  const eIdx = src.indexOf(endMarker);
  assert.ok(sIdx >= 0 && eIdx > sIdx, 'prompt4.js must contain KLV deep-link helper block');
  const block = src
    .slice(sIdx, eIdx)
    .replace(/\bloadPwaDraftBridge\(\);/g, '')
    .replace(/\bexport\s+function\s+/g, 'function ');

  const sandbox = {
    URL,
    URLSearchParams,
    Date,
    Number,
    String,
    Boolean,
    JSON,
    document: win.document,
    location: win.location,
    history: win.history,
    sessionStorage: win.sessionStorage,
    localStorage: win.localStorage,
    globalThis: null
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    `${block}\nthis.__exports = { parseKlvQueryTarget, isKlvEntryMode, saveKlvPendingTarget, readKlvPendingTarget, clearKlvPendingTarget };`,
    sandbox
  );
  return sandbox.__exports;
}

/* ============================================================================
 * TC01 — Founder Menu (Desktop & Mobile 390px) + Attendance Tabs + Company Payroll Read-Only
 * ============================================================================ */

test('TC01: Founder (CA=all, CH=true, CB/CI/CJ/CK=false, CG=NONE) sees Chấm công at box 6, Go-Live at box 7, company_payroll read-only, 0 my_attendance, 0 write buttons (Desktop & Mobile 390px)', async () => {
  const ws = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const attView = await importEsm('src', 'views', 'ops', 'OpsAttendanceView.js');
  const payrollCore = await importEsm('functions', '_lib', 'opsPayrollCore.js');

  const founderActor = {
    staffId: 'NV001',
    email: 'book.timestravel@gmail.com',
    name: 'Linh Founder',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    canViewStaff: true,
    attendanceViewScope: 'all',
    attendanceOffice: 'NONE',
    canViewDutySchedule: true,
    canManageDutySchedule: false,
    canMarkAttendance: false,
    canReconcileAttendance: false,
    canCloseCompanyAttendance: false,
    canAdjustAnnualLeave: false,
    canViewCompanyPayroll: true,
    canManagePayrollRules: false,
    canDraftPayroll: false,
    canClosePayroll: false,
    canViewPersonalPayslip: true
  };

  // CH-only actor (CA=none, BB=false, CB/CD/CE/CF=false, CG=NONE, CH=true) MUST STILL access Chấm công & company_payroll
  const chOnlyActor = {
    staffId: 'NV099',
    email: 'payroll.viewer@timestravel.vn',
    attendanceViewScope: 'none',
    attendanceOffice: 'NONE',
    canViewDutySchedule: false,
    canMarkAttendance: false,
    canReconcileAttendance: false,
    canCloseCompanyAttendance: false,
    canAdjustAnnualLeave: false,
    canViewCompanyPayroll: true,
    canViewPersonalPayslip: false
  };
  assert.equal(ws.canAccessAttendanceRouteUi(founderActor, { activeDataEnv: 'pilot', attendanceEnabledLive: true, payrollEnabledLive: true }), true);
  assert.equal(ws.canAccessAttendanceRouteUi(chOnlyActor, { activeDataEnv: 'pilot', attendanceEnabledLive: true, payrollEnabledLive: true }), true);
  assert.deepEqual(attView.resolveAttendanceTabsUi(chOnlyActor), ['company_payroll']);
  assert.deepEqual(
    attView.resolveAttendanceTabsUi(founderActor),
    ['daily', 'monthly', 'duty', 'company_payroll', 'my_payslip']
  );

  const sampleLine = payrollCore.computePayrollLine({
    ym: '2027-01',
    staffProfile: {
      staffId: 'NV001',
      name: 'Linh Founder',
      position: 'Founder',
      attendanceOffice: 'NONE',
      costCenterOffice: 'HQ'
    },
    ruleDoc: { staffId: 'NV001', payType: 'fixed', baseSalaryVnd: 20000000, participatesInsurance: false }
  });
  const sampleSummary = payrollCore.computePayrollRunSummary([sampleLine], []);

  for (const [w, h] of [[1366, 768], [390, 844]]) {
    await withDom(w, h, async (_win, doc) => {
      const boot = {
        ok: true,
        actor: founderActor,
        config: {
          activeDataEnv: 'pilot',
          crmEnabledLive: true,
          attendanceEnabledLive: true,
          payrollEnabledLive: true
        }
      };

      let payrollBootCalls = 0;
      const mockClient = {
        getBootstrap: async () => boot,
        getNotifications: async () => ({ ok: true, notifications: [], unreadCount: 0 }),
        getCtvRequestsSummary: async () => ({ ok: true, counts: {} }),
        getDashboardSummary: async () => ({ ok: true, metrics: {} }),
        getAttendanceBootstrap: async ({ ym }) => ({
          ok: true,
          ym,
          todayVnIso: '2027-01-15',
          gates: { attendanceEnabledEffective: true, payrollEnabledEffective: true },
          capabilities: {
            ...founderActor,
            canEditDutySchedule: false,
            tabs: ['daily', 'monthly', 'duty'],
            defaultTab: 'daily'
          },
          dutySchedule: { ym, exists: true, published: true, version: 1, saturdays: [], companyEvents: [] }
        }),
        getDailyAttendance: async ({ date }) => ({
          ok: true,
          date,
          ym: '2027-01',
          dutyScheduleExists: true,
          dutySchedulePublished: true,
          monthLocked: false,
          allowedOfficeFilter: true,
          selectedOffice: '',
          rows: [
            { staffId: 'NV007', name: 'Phương Linh', attendanceOffice: 'VPPT', code: 'X', ot: 0, editable: false }
          ],
          summary: { total: 1, present: 1, half: 0, leave: 0, unpaid: 0, holiday: 0, unmarked: 0 }
        }),
        getMonthlyAttendance: async ({ ym }) => ({
          ok: true,
          ym,
          dutyScheduleExists: true,
          dutySchedulePublished: true,
          monthLocked: false,
          allowedOfficeFilter: true,
          selectedOffice: '',
          editableOffice: '',
          standardWorkdaysByOffice: { VPPT: { standardDays: 23 } },
          daysMeta: [],
          rows: [],
          totalCount: 0
        }),
        getPayrollBootstrap: async () => {
          payrollBootCalls += 1;
          return {
            ok: true,
            dataEnv: 'pilot',
            payrollEnabledEffective: true,
            permissions: { CH: true, CI: false, CJ: false, CK: false, CL: true, canRecordObligationPayment: false }
          };
        },
        getPayrollRun: async () => ({
          ok: true,
          status: 'DRAFT',
          attendanceLocked: false,
          lines: [sampleLine],
          summary: sampleSummary,
          obligations: []
        }),
        getPayrollObligations: async () => ({ ok: true, obligations: [], dncProposals: [], adjustments: [] })
      };

      const handle = await ws.openOpsWorkspace({ doc, client: mockClient, initialRoute: 'dashboard', bootstrapData: boot });
      await tick(40);

      // 1. Check Management Menu order on Desktop & Mobile 390px
      const bizCards = Array.from(doc.querySelectorAll('.ops-manage-biz-grid .ops-manage-biz-card'));
      assert.deepEqual(
        bizCards.map((el) => el.getAttribute('data-manage-route')),
        ['allotment-rooming', 'kpi', 'staff', 'customers', 'loyalty', 'attendance', 'go-live'],
        `Viewport ${w}x${h}: Chấm công MUST be box 6 (index 5) and Cài đặt & Go-Live box 7 (index 6)`
      );
      assert.ok(bizCards[5].querySelector('.ops-manage-icon-box svg path'), `Viewport ${w}x${h}: Chấm công MUST have SVG icon`);
      const personalItems = Array.from(doc.querySelectorAll('.ops-manage-section--personal .ops-manage-item'));
      assert.equal(
        personalItems.some((el) => el.getAttribute('data-manage-route') === 'my-payslip' || (el.textContent || '').includes('Phiếu lương của tôi')),
        false,
        `Viewport ${w}x${h}: Phiếu lương của tôi MUST NOT be in Cài đặt cá nhân`
      );

      // 2. Open Chấm công -> verify tabs & 0 my_attendance & 0 write buttons on daily
      await handle.navigate('attendance', { ym: '2027-01' });
      await tick(70);

      const attTabs = Array.from(doc.querySelectorAll('[data-ops-att-tab]')).map((el) => el.getAttribute('data-ops-att-tab'));
      assert.deepEqual(
        attTabs,
        ['daily', 'monthly', 'duty', 'company_payroll', 'my_payslip'],
        `Viewport ${w}x${h}: Founder tabs MUST include daily, monthly, duty, company_payroll, my_payslip and NEVER my_attendance`
      );
      assert.equal(doc.querySelector('[data-ops-att-tab="my_attendance"]'), null, 'Founder (CG=NONE) MUST NEVER see my_attendance tab');
      assert.equal(doc.querySelector('[data-ops-att-save-daily="1"]'), null, 'Founder MUST see 0 daily save button');
      assert.equal(doc.querySelector('[data-ops-att-close-company="1"]'), null, 'Founder MUST see 0 close attendance button');

      // 3. Click Lương & Bảo hiểm (company_payroll) -> mounts OpsPayrollInsuranceView in company mode, 100% READ-ONLY
      const companyPayrollBtn = doc.querySelector('[data-ops-att-tab="company_payroll"]');
      assert.ok(companyPayrollBtn);
      companyPayrollBtn.click();
      await tick(90);

      assert.ok(payrollBootCalls >= 1, `Viewport ${w}x${h}: company_payroll tab MUST mount OpsPayrollInsuranceView`);
      assert.ok(doc.querySelector('[data-ops-payroll-view="company"]'), `Viewport ${w}x${h}: MUST mount company mode`);
      assert.equal(doc.querySelector('[data-action="close-payroll-run"]'), null, 'Founder MUST see 0 close-payroll-run button');
      assert.equal(doc.querySelector('[data-action="sync-attendance-payroll"]'), null, 'Founder MUST see 0 sync-attendance-payroll button');
      assert.equal(doc.querySelector('[data-action="seed-payroll-pilot-demo"]'), null, 'Founder MUST see 0 seed-payroll-pilot-demo button');
      assert.equal(doc.querySelector('[data-action="save-payroll-rule"]'), null, 'Founder MUST see 0 save-payroll-rule button');

      // 4. Switch to duty tab -> cleanly unmounts embedded payroll view and shows 0 edit controls
      const dutyBtn = doc.querySelector('[data-ops-att-tab="duty"]');
      dutyBtn.click();
      await tick(50);
      assert.equal(doc.querySelector('[data-ops-payroll-view="company"]'), null, 'Switching tab MUST unmount company_payroll cleanly');
      assert.equal(doc.querySelector('[data-ops-att-edit-panel="1"]'), null, 'Founder duty tab MUST be 100% read-only');

      handle?.destroy?.();
    })();
  }
});

/* ============================================================================
 * TC02 — Lan Anh (NV005), Regular Staff & NV006 Tax Accountant 0-DOM Isolation
 * ============================================================================ */

test('TC02: Lan Anh (NV005) gets 5 attendance tabs + company_payroll (write) + my_payslip; regular staff has no company_payroll; NV006 has 0-DOM Chấm công', async () => {
  const ws = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const attView = await importEsm('src', 'views', 'ops', 'OpsAttendanceView.js');
  const payrollCore = await importEsm('functions', '_lib', 'opsPayrollCore.js');

  const lanAnh = {
    staffId: 'NV005',
    email: 'lananh@timestravel.vn',
    name: 'Lan Anh',
    staffRole: 'accountant_general',
    accountingSubrole: 'accountant_general',
    attendanceViewScope: 'all',
    attendanceOffice: 'NONE',
    canViewDutySchedule: true,
    canReconcileAttendance: true,
    canCloseCompanyAttendance: true,
    canAdjustAnnualLeave: true,
    canViewCompanyPayroll: true,
    canManagePayrollRules: true,
    canDraftPayroll: true,
    canClosePayroll: true,
    canViewPersonalPayslip: true
  };
  const regularStaff = {
    staffId: 'NV021',
    email: 'trang@timestravel.vn',
    name: 'Hoa Hồng Trang',
    staffRole: 'sales',
    attendanceViewScope: 'own',
    attendanceOffice: 'VPĐN',
    canViewDutySchedule: true,
    canViewCompanyPayroll: false,
    canViewPersonalPayslip: true
  };
  const nv006Tax = {
    staffId: 'NV006',
    email: 'thue@timestravel.vn',
    name: 'Kế toán Thuế',
    staffRole: 'accountant_tax',
    accountingSubrole: 'accountant_tax',
    isTaxAccountant: true,
    attendanceViewScope: 'none',
    attendanceOffice: 'NONE',
    canViewDutySchedule: false,
    canViewCompanyPayroll: true, // Even if misconfigured CH=true, NV006 MUST remain 0-DOM on Chấm công
    canViewPersonalPayslip: true
  };

  assert.deepEqual(
    attView.resolveAttendanceTabsUi(lanAnh),
    ['daily', 'monthly', 'duty', 'leave', 'reconcile', 'company_payroll', 'my_payslip']
  );
  assert.deepEqual(
    attView.resolveAttendanceTabsUi(regularStaff),
    ['my_attendance', 'duty', 'my_payslip']
  );
  assert.deepEqual(attView.resolveAttendanceTabsUi(nv006Tax), []);
  assert.equal(ws.canAccessAttendanceRouteUi(nv006Tax), false, 'NV006 MUST be blocked from Chấm công');

  // Mount OpsAttendanceView for Lan Anh and verify company_payroll tab mounts with CI/CJ/CK write buttons
  await withDom(1366, 768, async (_win, doc) => {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const sampleLine = payrollCore.computePayrollLine({
      ym: '2027-01',
      staffProfile: { staffId: 'NV005', name: 'Lan Anh', position: 'Kế toán tổng hợp', attendanceOffice: 'NONE', costCenterOffice: 'HQ' },
      ruleDoc: { staffId: 'NV005', payType: 'fixed', baseSalaryVnd: 15000000, participatesInsurance: false }
    });
    const handle = await attView.mountOpsAttendanceView(host, {
      doc,
      actor: lanAnh,
      activeDataEnv: 'pilot',
      client: {
        getAttendanceBootstrap: async ({ ym }) => ({
          ok: true,
          ym,
          todayVnIso: '2027-01-15',
          gates: { attendanceEnabledEffective: true, payrollEnabledEffective: true },
          capabilities: {
            ...lanAnh,
            tabs: ['daily', 'monthly', 'duty', 'leave', 'reconcile'],
            defaultTab: 'monthly'
          },
          dutySchedule: { ym, exists: true, published: true, version: 1, saturdays: [], companyEvents: [] }
        }),
        getMonthlyAttendance: async ({ ym }) => ({
          ok: true, ym, dutyScheduleExists: true, dutySchedulePublished: true, monthLocked: false,
          allowedOfficeFilter: true, selectedOffice: '', editableOffice: '', standardWorkdaysByOffice: {}, daysMeta: [], rows: [], totalCount: 0
        }),
        getPayrollBootstrap: async () => ({
          ok: true,
          dataEnv: 'pilot',
          payrollEnabledEffective: true,
          permissions: { CH: true, CI: true, CJ: true, CK: true, CL: true, canRecordObligationPayment: true }
        }),
        getPayrollRun: async () => ({
          ok: true, status: 'DRAFT', attendanceLocked: true, lines: [sampleLine],
          summary: payrollCore.computePayrollRunSummary([sampleLine], []), obligations: []
        }),
        getPayrollObligations: async () => ({ ok: true, obligations: [], dncProposals: [], adjustments: [] })
      }
    }, { ym: '2027-01' });
    await tick(60);

    const tabs = Array.from(host.querySelectorAll('[data-ops-att-tab]')).map((el) => el.getAttribute('data-ops-att-tab'));
    assert.deepEqual(tabs, ['daily', 'monthly', 'duty', 'leave', 'reconcile', 'company_payroll', 'my_payslip']);

    host.querySelector('[data-ops-att-tab="company_payroll"]').click();
    await tick(90);
    assert.ok(host.querySelector('[data-ops-payroll-view="company"]'), 'Lan Anh MUST see company payroll view');
    assert.ok(host.querySelector('[data-action="close-payroll-run"]'), 'Lan Anh (CK=true) MUST see Chốt bảng lương');
    assert.ok(host.querySelector('[data-action="sync-attendance-payroll"]'), 'Lan Anh (CJ=true) MUST see Đồng bộ công');
    handle?.destroy?.();
  })();

  // Mount OpsWorkspaceApp for NV006 Tax Accountant on Desktop & Mobile -> 0-DOM for Chấm công
  for (const [w, h] of [[1366, 768], [390, 844]]) {
    await withDom(w, h, async (_win, doc) => {
      const boot = {
        ok: true,
        actor: nv006Tax,
        config: { activeDataEnv: 'pilot', attendanceEnabledLive: true, payrollEnabledLive: true }
      };
      const handle = await ws.openOpsWorkspace({
        doc,
        initialRoute: 'dashboard',
        bootstrapData: boot,
        client: {
          getBootstrap: async () => boot,
          getNotifications: async () => ({ ok: true, notifications: [], unreadCount: 0 }),
          getCtvRequestsSummary: async () => ({ ok: true, counts: {} }),
          getDashboardSummary: async () => ({ ok: true, metrics: {} })
        }
      });
      await tick(40);
      assert.equal(
        doc.querySelector('[data-manage-route="attendance"]'),
        null,
        `Viewport ${w}x${h}: NV006 MUST have 0-DOM for Chấm công`
      );
      handle?.destroy?.();
    })();
  }
});

/* ============================================================================
 * TC03 — Deep-Link Normalization (3 URL Formats), Login Preservation & Sales 403 Guard
 * ============================================================================ */

test('TC03 [1/2]: Deep-link helpers in OpsWorkspaceApp.js & prompt4.js parse all 3 URL formats and preserve target across login gate', async () => {
  const ws = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  // 1. OpsWorkspaceApp exported helpers
  const urls = [
    ['https://ctv.timestravel.vn/KLV?order=TIMESBK0327', 'TIMESBK0327', ''],
    ['https://ctv.timestravel.vn/?order=timesbk0327', 'TIMESBK0327', ''],
    ['https://ctv.timestravel.vn/?orderCode=TIMESBK0327', 'TIMESBK0327', ''],
    ['https://ctv.timestravel.vn/#ops/order/TIMESBK0327', 'TIMESBK0327', ''],
    ['https://ctv.timestravel.vn/#ops/order/TIMESBK0327?comment=cmt_88', 'TIMESBK0327', 'cmt_88']
  ];
  for (const [u, expOrder, expComment] of urls) {
    const parsed = ws.parseOpsOrderDeepLink(u);
    assert.equal(parsed.isOrderDeepLink, true, `Must recognize deep-link: ${u}`);
    assert.equal(parsed.order, expOrder, `Order code mismatch for ${u}`);
    assert.equal(parsed.comment, expComment, `Comment mismatch for ${u}`);
    assert.equal(
      parsed.canonicalUrl,
      expComment ? `https://ctv.timestravel.vn/KLV?order=${expOrder}&comment=${expComment}` : `https://ctv.timestravel.vn/KLV?order=${expOrder}`
    );
  }
  const badParsed = ws.parseOpsOrderDeepLink('https://ctv.timestravel.vn/?order=<script>alert(1)</script>');
  assert.equal(badParsed.isOrderDeepLink, false, 'Malicious order query MUST be rejected');
  assert.equal(badParsed.order, '');

  // 2. Real prompt4.js KLV deep-link block executed in Happy DOM sandbox
  for (const entryUrl of [
    'https://ctv.timestravel.vn/KLV?order=TIMESBK0327',
    'https://ctv.timestravel.vn/?orderCode=TIMESBK0327',
    'https://ctv.timestravel.vn/#ops/order/TIMESBK0327'
  ]) {
    await withDom(1366, 768, entryUrl, async (win, doc) => {
      const helpers = loadPrompt4KlvHelpersInSandbox(win);

      // Boot block MUST automatically detect KLV entry mode, save pending target before login, and canonicalize URL
      assert.equal(doc.documentElement.dataset.entry, 'klv', `Boot MUST set entry=klv for ${entryUrl}`);
      assert.equal(helpers.isKlvEntryMode(), true, `isKlvEntryMode() MUST be true for ${entryUrl}`);

      const pending = helpers.readKlvPendingTarget();
      assert.ok(pending, `Pending target MUST be persisted across login gate for ${entryUrl}`);
      assert.equal(pending.path, '/KLV');
      assert.equal(pending.order, 'TIMESBK0327');

      // Even after sessionStorage is wiped (e.g. OAuth redirect), localStorage mirror restores pending target
      win.sessionStorage.removeItem('tt_klv_pending_target_v1');
      const restored = helpers.readKlvPendingTarget();
      assert.equal(restored?.order, 'TIMESBK0327', 'Pending target MUST survive login redirect via mirror');

      // Direct calls with explicit URL inputs
      assert.equal(helpers.parseKlvQueryTarget('https://ctv.timestravel.vn/?orderCode=TIMESBK0327').order, 'TIMESBK0327');
      assert.equal(helpers.parseKlvQueryTarget('https://ctv.timestravel.vn/#ops/order/TIMESBK0327').order, 'TIMESBK0327');
      assert.equal(helpers.isKlvEntryMode('https://ctv.timestravel.vn/?orderCode=TIMESBK0327'), true);
      assert.equal(helpers.isKlvEntryMode('https://ctv.timestravel.vn/#ops/order/TIMESBK0327'), true);
      assert.equal(helpers.isKlvEntryMode('https://ctv.timestravel.vn/#hotel/vinpearl-pq'), false);

      helpers.clearKlvPendingTarget();
      assert.equal(helpers.readKlvPendingTarget(), null);
    })();
  }
});

test('TC03 [2/2]: Backend /api/ops-orders returns 403 for Sales opening another Sales order and OpsWorkspaceApp displays clean forbidden notice with 0 data leak', async () => {
  const opsOrdersApi = await importEsm('functions', 'api', 'ops-orders.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ws = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const salesAProfile = {
    dataEnv: 'pilot',
    staffId: 'NV010',
    name: 'Sales A',
    email: 'sales.a@timestravel.vn',
    klvEmail: 'sales.a@timestravel.vn',
    active: true,
    status: 'ĐANG LÀM',
    role: 'sales',
    staffRole: 'sales',
    branchCode: 'VPPT',
    canCreateEditOrder: true
  };
  const salesBProfile = {
    dataEnv: 'pilot',
    staffId: 'NV011',
    name: 'Sales B',
    email: 'sales.b@timestravel.vn',
    klvEmail: 'sales.b@timestravel.vn',
    active: true,
    status: 'ĐANG LÀM',
    role: 'sales',
    staffRole: 'sales',
    branchCode: 'VPHN',
    canCreateEditOrder: true
  };
  const privateOrderDoc = {
    orderCode: 'TIMESBK0327',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales.b@timestravel.vn',
    salesStaffId: 'NV011',
    salesName: 'Sales B',
    branchCode: 'VPHN',
    customerName: 'KHACH_BI_MAT_999',
    guestRepName: 'NGUYEN_VAN_BI_MAT',
    guestRepPhone: '0988777666',
    hotelName: 'RESORT_BI_MAT_VIP',
    totalReceivable: 45000000,
    totalNet: 38000000,
    items: []
  };

  const { env, fetcher, mintJwt } = createMockFirestoreEnv(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'pilot' },
    'ops_staff_profiles/pilot__NV010': salesAProfile,
    'ops_staff_profiles/pilot__NV011': salesBProfile,
    'portal_admins/sales.a@timestravel.vn': salesAProfile,
    'portal_admins/sales.b@timestravel.vn': salesBProfile,
    'ops_orders/TIMESBK0327': privateOrderDoc
  });

  // 1. Real backend handler: Sales A requesting Sales B's order -> 403 FORBIDDEN, 0 order leak
  const tokenSalesA = await mintJwt({ email: 'sales.a@timestravel.vn', role: 'sales' });
  const req403 = new Request('https://ctv.timestravel.vn/api/ops-orders', {
    method: 'POST',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${tokenSalesA}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ action: 'detail', orderCode: 'TIMESBK0327' })
  });
  const res403 = await opsOrdersApi.onRequestPost({ request: req403, env, fetcher });
  const body403 = await res403.json();
  assert.equal(res403.status, 403, 'Backend MUST return 403 when Sales A requests Sales B order');
  assert.equal(body403.error, 'FORBIDDEN');
  assert.equal(body403.order, undefined, 'Backend 403 response MUST leak 0 order data');

  // 2. OpsWorkspaceApp deep-link flow with #ops/order/TIMESBK0327 wired to real 403 response
  await withDom(390, 844, 'https://ctv.timestravel.vn/#ops/order/TIMESBK0327', async (_win, doc) => {
    let detailCallCount = 0;
    const boot = {
      ok: true,
      actor: salesAProfile,
      config: { activeDataEnv: 'pilot' }
    };
    const handle = await ws.openOpsWorkspace({
      doc,
      initialRoute: 'dashboard',
      bootstrapData: boot,
      client: {
        getBootstrap: async () => boot,
        getNotifications: async () => ({ ok: true, notifications: [], unreadCount: 0 }),
        getCtvRequestsSummary: async () => ({ ok: true, counts: {} }),
        getDashboardSummary: async () => ({ ok: true, metrics: {} }),
        getOrderDetail: async (orderCode) => {
          detailCallCount += 1;
          const r = new Request('https://ctv.timestravel.vn/api/ops-orders', {
            method: 'POST',
            headers: {
              Origin: 'https://ctv.timestravel.vn',
              Authorization: `Bearer ${tokenSalesA}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ action: 'detail', orderCode })
          });
          const resp = await opsOrdersApi.onRequestPost({ request: r, env, fetcher });
          const payload = await resp.json();
          if (!resp.ok) {
            throw Object.assign(new Error(payload.message || payload.error || 'FORBIDDEN'), {
              status: resp.status,
              code: payload.error,
              payload
            });
          }
          return payload;
        }
      }
    });
    await tick(70);

    assert.equal(detailCallCount, 1, 'getOrderDetail MUST be called exactly once');
    const forbiddenEl = doc.querySelector('[data-ops-order-forbidden="1"]');
    assert.ok(forbiddenEl, 'OpsWorkspaceApp MUST render [data-ops-order-forbidden="1"] on 403');
    const renderedText = doc.body.textContent || '';
    assert.ok(renderedText.includes('Không có quyền xem đơn hàng'), 'MUST show clear Vietnamese forbidden heading');
    assert.ok(renderedText.includes('TIMESBK0327'), 'MUST identify denied order code');
    assert.equal(renderedText.includes('KHACH_BI_MAT_999'), false, 'MUST leak 0 customerName');
    assert.equal(renderedText.includes('NGUYEN_VAN_BI_MAT'), false, 'MUST leak 0 guestRepName');
    assert.equal(renderedText.includes('0988777666'), false, 'MUST leak 0 guest phone');
    assert.equal(renderedText.includes('RESORT_BI_MAT_VIP'), false, 'MUST leak 0 hotelName');
    assert.equal(renderedText.includes('38,000,000'), false, 'MUST leak 0 NET amount');

    handle?.destroy?.();
  })();
});

/* ============================================================================
 * TC04 — Hygiene Gate (0 Unicode Emoji, 0 External CDN, 0 /functions/_lib/ imports)
 * ============================================================================ */

test('TC04: Hygiene Gate — 0 Unicode emoji, 0 external CDN, 0 /functions/_lib/ imports in frontend owned files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(cdn\.|unpkg\.|jsdelivr\.|cdnjs\.|fonts\.googleapis\.com)/i;

  for (const rel of ['src/views/ops/OpsWorkspaceApp.js', 'src/views/ops/OpsAttendanceView.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(src), false, `Unicode emoji forbidden in ${rel}`);
    assert.equal(cdnRe.test(src), false, `External CDN forbidden in ${rel}`);
    assert.equal(/functions\/_lib\//.test(src), false, `Frontend MUST NOT import functions/_lib/: ${rel}`);
  }

  const p4Src = fs.readFileSync(path.join(ROOT, 'assets', 'prompt4.js'), 'utf8');
  assert.equal(cdnRe.test(p4Src), false, 'External CDN forbidden in assets/prompt4.js');
  assert.equal(/functions\/_lib\//.test(p4Src), false, 'Frontend MUST NOT import functions/_lib/: assets/prompt4.js');
  const klvStart = p4Src.indexOf("const KLV_PENDING_TARGET_KEY='tt_klv_pending_target_v1';");
  const klvEnd = p4Src.indexOf("const RUNTIME_ERR_KEY='tt-runtime-errors-v1';");
  assert.ok(klvStart >= 0 && klvEnd > klvStart);
  assert.equal(emojiRe.test(p4Src.slice(klvStart, klvEnd)), false, 'Unicode emoji forbidden in prompt4.js KLV deep-link block');
});
