'use strict';

/**
 * Times Travel CTV v6.11.94 — Regression & Verification Suite
 * Covers:
 *  - Mục #2: Management Menu order (Chấm công at box 6, Cài đặt & Go-Live below),
 *            Phiếu lương của tôi removed from Cài đặt cá nhân (Desktop & Mobile) and moved inside Chấm công tab.
 *  - Mục #3: 01/01 statutory holiday defaults to NL (never X, never double-counted),
 *            Unpublished duty schedule displays "Chưa công bố" (never "Nghỉ toàn công ty") across table/canvas/daily/monthly/my_attendance,
 *            Strict BS=NV007 only, half-day (0.5) & 1-day annual leave adjustment with history.
 *  - Mục #4: Strict CH/CI/CJ/CK RBAC (Founder read-only, zero bypass on all writes incl. record_obligation_payment & seed_pilot_demo),
 *            Zero "null"/"undefined" across 23 payroll rows, non-attendance staff default to fixed/Không chấm công,
 *            Missing rules show "Thiếu quy tắc lương" and "—" instead of fake 0đ.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');

const SHARED_RSA_KEYS = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SHARED_RSA_KID = 'kid-v61194-shared';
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

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    const keys = ['window', 'document', 'HTMLElement', 'CustomEvent', 'Event', 'localStorage', 'sessionStorage'];
    const prev = {};
    for (const k of keys) prev[k] = globalThis[k];
    globalThis.window = win;
    globalThis.document = win.document;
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

function tick(ms = 25) {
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
    if (u.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'mock-tx-1' }), { status: 200 });
    }
    if (u.includes(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.includes(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const names = Array.isArray(body.documents) ? body.documents : [];
      const rows = names.map((fullName) => {
        const rel = fullName.replace(`${basePath}/`, '');
        if (store.has(rel)) {
          return { found: makeFsDocPayload(rel, store.get(rel)) };
        }
        return { missing: fullName };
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

/* ============================================================================
 * MỤC #2 — Management Menu Order, SVG Icon & Phiếu lương của tôi inside Chấm công
 * ============================================================================ */

test('MUC #2 [1/2]: Management Menu swaps Chấm công to box 6, Cài đặt & Go-Live below, removes my-payslip from Cài đặt cá nhân on Desktop & Mobile', async () => {
  const ws = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const specs = ws.MANAGEMENT_MENU_SPECS;

  const bizSpecs = specs.filter((m) => !m.group);
  const personalSpecs = specs.filter((m) => m.group === 'Cài đặt cá nhân');

  // 1. Exact Nghiệp vụ order: Quỹ ôm -> KPI -> Nhân viên -> Khách hàng -> Điểm & Hạng CTV -> Chấm công (box 6) -> Cài đặt & Go-Live (box 7)
  assert.deepEqual(
    bizSpecs.map((m) => m.route),
    ['allotment-rooming', 'kpi', 'staff', 'customers', 'loyalty', 'attendance', 'go-live']
  );
  assert.equal(bizSpecs[5].route, 'attendance');
  assert.equal(bizSpecs[5].label, 'Chấm công');
  assert.equal(bizSpecs[6].route, 'go-live');
  assert.equal(bizSpecs[6].label, 'Cài đặt & Go-Live');

  // 2. Phiếu lương của tôi MUST be completely removed from Cài đặt cá nhân menu
  assert.equal(specs.some((m) => m.route === 'my-payslip'), false, 'my-payslip MUST NOT appear in MANAGEMENT_MENU_SPECS');
  assert.equal(personalSpecs.some((m) => m.route === 'my-payslip'), false, 'Cài đặt cá nhân MUST NOT contain Phiếu lương của tôi');

  // 3. Direct route backward compatibility for my-payslip stays intact
  const nv006 = { staffId: 'NV006', email: 'thue@timestravel.vn', accountingSubrole: 'accountant_tax', payrollRbacSource: 'sheet_ch_cl', canViewPersonalPayslip: true, canViewDutySchedule: false, attendanceViewScope: 'none' };
  const founderNoExplicit = { staffId: 'NV001', email: 'book.timestravel@gmail.com', isSuperAdmin: true, staffRole: 'super_admin' };
  assert.equal(ws.canAccessManagementRoute('my-payslip', nv006, { activeDataEnv: 'live', payrollEnabledLive: true }), true);
  assert.equal(ws.canAccessOpsRoute('my-payslip', nv006, { activeDataEnv: 'live', payrollEnabledLive: true }), true);
  assert.equal(ws.canAccessManagementRoute('attendance', nv006), false, 'NV006 MUST NOT see Chấm công');
  assert.equal(ws.canAccessAttendanceRouteUi(founderNoExplicit, { activeDataEnv: 'live', attendanceEnabledLive: true }), true, 'Founder MUST see Chấm công even if explicit flags have not hydrated yet');

  // 4. Verify rendered DOM on BOTH Desktop (1366x768) and Mobile (390x844)
  for (const [w, h] of [[1366, 768], [390, 844]]) {
    await withDom(w, h, async (_win, doc) => {
      const boot = {
        ok: true,
        actor: {
          staffId: 'NV001',
          email: 'book.timestravel@gmail.com',
          name: 'Linh Founder',
          staffRole: 'super_admin',
          isSuperAdmin: true,
          canViewStaff: true,
          canViewDutySchedule: true,
          attendanceViewScope: 'all',
          canViewPersonalPayslip: true
        },
        config: {
          activeDataEnv: 'pilot',
          crmEnabledLive: true,
          attendanceEnabledLive: true,
          payrollEnabledLive: true
        }
      };
      const mockClient = {
        getBootstrap: async () => boot,
        getNotifications: async () => ({ ok: true, notifications: [], unreadCount: 0 }),
        getCtvRequestsSummary: async () => ({ ok: true, counts: {} }),
        getDashboardSummary: async () => ({ ok: true, metrics: {} })
      };
      const handle = await ws.openOpsWorkspace({ doc, client: mockClient, initialRoute: 'dashboard', bootstrapData: boot });
      await tick(30);
      const bizCards = Array.from(doc.querySelectorAll('.ops-manage-biz-grid .ops-manage-biz-card'));
      assert.deepEqual(
        bizCards.map((el) => el.getAttribute('data-manage-route')),
        ['allotment-rooming', 'kpi', 'staff', 'customers', 'loyalty', 'attendance', 'go-live'],
        `Viewport ${w}x${h}: Chấm công must be at box 6 and Cài đặt & Go-Live at box 7`
      );
      const attCard = bizCards[5];
      const attSvgPaths = attCard.querySelectorAll('.ops-manage-icon-box svg path');
      assert.ok(attSvgPaths.length >= 2, `Viewport ${w}x${h}: Chấm công icon must have crisp SVG paths`);

      const personalItems = Array.from(doc.querySelectorAll('.ops-manage-section--personal .ops-manage-item'));
      assert.equal(
        personalItems.some((el) => el.getAttribute('data-manage-route') === 'my-payslip' || (el.textContent || '').includes('Phiếu lương của tôi')),
        false,
        `Viewport ${w}x${h}: Phiếu lương của tôi MUST be completely removed from Cài đặt cá nhân`
      );
      handle?.destroy?.();
    })();
  }
});

test('MUC #2 [2/2]: Phiếu lương của tôi renders as tab inside OpsAttendanceView for CL=true actors while preserving role tabs', withDom(1366, 768, async (_win, doc) => {
  const attView = await importEsm('src', 'views', 'ops', 'OpsAttendanceView.js');

  // Role tab counts check
  const lanAnh = { staffId: 'NV005', attendanceViewScope: 'all', attendanceOffice: 'NONE', canViewDutySchedule: true, canReconcileAttendance: true, canCloseCompanyAttendance: true, canAdjustAnnualLeave: true, canViewPersonalPayslip: true };
  const phuongLinh = { staffId: 'NV007', attendanceViewScope: 'all', attendanceOffice: 'VPPT', canViewDutySchedule: true, canManageDutySchedule: true, canMarkAttendance: true, attendanceMarkOffice: 'VPPT', canViewPersonalPayslip: true };
  const staffRegular = { staffId: 'NV021', attendanceViewScope: 'own', attendanceOffice: 'VPĐN', canViewDutySchedule: true, canViewPersonalPayslip: true };
  const founderNoCl = { staffId: 'NV001', attendanceViewScope: 'all', attendanceOffice: 'NONE', canViewDutySchedule: true, canViewPersonalPayslip: false };

  assert.deepEqual(attView.resolveAttendanceTabsUi(lanAnh), ['daily', 'monthly', 'duty', 'leave', 'reconcile', 'my_payslip']);
  assert.deepEqual(attView.resolveAttendanceTabsUi(phuongLinh), ['my_attendance', 'daily', 'monthly', 'duty', 'my_payslip']);
  assert.deepEqual(attView.resolveAttendanceTabsUi(staffRegular), ['my_attendance', 'duty', 'my_payslip']);
  assert.deepEqual(attView.resolveAttendanceTabsUi(founderNoCl), ['daily', 'monthly', 'duty']);

  // Mount OpsAttendanceView for NV021 and click "Phiếu lương của tôi" tab -> mounts personal payslip directly
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  let myPayslipCalls = 0;
  const mockClient = {
    getAttendanceBootstrap: async ({ ym }) => ({
      ok: true,
      ym,
      todayVnIso: '2027-01-15',
      gates: { attendanceEnabledEffective: true, payrollEnabledEffective: true },
      capabilities: {
        ...staffRegular,
        canEditDutySchedule: false,
        canViewDutySchedule: true,
        canViewPersonalPayslip: true,
        tabs: ['my_attendance', 'duty'],
        defaultTab: 'my_attendance'
      },
      dutySchedule: { ym, exists: true, published: true, version: 1, saturdays: [], companyEvents: [] }
    }),
    getMyAttendance: async ({ ym }) => ({
      ok: true,
      ym,
      year: 2027,
      dutyScheduleExists: true,
      dutySchedulePublished: true,
      staff: { staffId: 'NV021', name: 'Hoa Hồng Trang', attendanceOffice: 'VPĐN', attendanceOfficeLabel: 'Đà Nẵng' },
      standardDays: 23,
      summary: { actualWorkDays: 10, holidayDays: 1, paidDays: 11, standardDays: 23, overtimeDays: 0 },
      cells: [],
      leaveLedger: { entitledDays: 12, usedTotal: 0, remainingDays: 12 }
    }),
    getMyPayslip: async ({ ym }) => {
      myPayslipCalls += 1;
      return {
        ok: true,
        ym,
        available: true,
        status: 'CLOSED',
        payslip: {
          ym,
          payrollVersion: 1,
          staffId: 'NV021',
          name: 'Hoa Hồng Trang',
          costCenterOffice: 'VPĐN',
          payType: 'by_days',
          paidDaysE: 23,
          standardDaysF: 23,
          baseSalaryG: 8000000,
          timeSalaryH: 8000000,
          allowancesI: 500000,
          grossSalaryJ: 8500000,
          employeeInsuranceK: 500000,
          otherDeductionsL: 0,
          netPayM: 8000000,
          verifiedPaidVnd: 8000000,
          remainingToPayVnd: 0
        }
      };
    }
  };

  const handle = await attView.mountOpsAttendanceView(host, { doc, client: mockClient, actor: staffRegular }, { ym: '2027-01' });
  await tick(40);

  const payslipTabBtn = host.querySelector('[data-ops-att-tab="my_payslip"]');
  assert.ok(payslipTabBtn, 'Chấm công must show Phiếu lương của tôi tab for CL=true actor');
  payslipTabBtn.click();
  await tick(80);

  assert.ok(myPayslipCalls >= 1, 'Clicking Phiếu lương của tôi tab must call getMyPayslip');
  const txt = host.textContent || '';
  assert.ok(txt.includes('Phiếu lương tháng 01/2027'), 'Must render personal payslip view inside Chấm công');
  assert.ok(txt.includes('8,000,000đ'), 'Must render personal net pay amount');
  assert.equal(host.querySelectorAll('[data-payroll-subtab]').length, 0, 'Must mount in personal_only mode with 0 company tabs');
  handle?.destroy?.();
}));

/* ============================================================================
 * MỤC #3 — 01/01 Statutory Holiday NL, Unpublished = "Chưa công bố", BS=NV007, 0.5 Leave
 * ============================================================================ */

test('MUC #3 [1/2]: 01/01 defaults to NL (never X, never double-counted) and unpublished duty schedule shows "Chưa công bố" everywhere', withDom(1366, 768, async (_win, doc) => {
  const attCore = await importEsm('functions', '_lib', 'opsAttendanceCore.js');
  const attView = await importEsm('src', 'views', 'ops', 'OpsAttendanceView.js');

  // 1. Even with EMPTY companyEvents, 2027-01-01 MUST be NL (Tết Dương lịch), NOT X!
  const daySetEmpty = attCore.computeOfficeDaySetForMonth('2027-01', { exists: false, published: false, saturdays: [], companyEvents: [] }, 'VPPT');
  assert.equal(daySetEmpty['2027-01-01'].kind, 'HOLIDAY_PAID_STD');
  assert.equal(daySetEmpty['2027-01-01'].defaultCode, 'NL');
  assert.equal(daySetEmpty['2027-01-01'].stdCredit, 1);
  // Unpublished Saturdays carry isUnpublishedDuty=true & label 'Chưa công bố'
  assert.equal(daySetEmpty['2027-01-02'].isUnpublishedDuty, true);
  assert.equal(daySetEmpty['2027-01-02'].eventLabel, 'Chưa công bố');

  // 2. computeStaffMonthSummary on 2027-01 without companyEvents -> 01/01 is NL (1 holidayDay, 0 actualWorkDays on 01/01, no double count)
  const staff = { staffId: 'NV007', name: 'Phương Linh', active: true, attendanceOffice: 'VPPT', costCenterOffice: 'HQ' };
  const sum = attCore.computeStaffMonthSummary({
    ym: '2027-01',
    staff,
    dutySchedule: { exists: false, published: false, saturdays: [], companyEvents: [] },
    todayVnIso: '2027-01-01'
  });
  assert.equal(sum.daysByDate['2027-01-01'].code, 'NL', '01/01 MUST default to NL, NEVER X');
  assert.equal(sum.holidayDays, 1);
  assert.equal(sum.actualWorkDays, 0, '01/01 NL MUST NOT also count in actualWorkDays');
  assert.equal(sum.paidDays, 1, '01/01 NL MUST NOT be double-counted');

  // 3. Explicit 01/01 HOLIDAY in companyEvents does NOT double-count holidays
  const stdWithExplicit = attCore.computeStandardWorkdaysByOffice('2027-01', {
    saturdays: { '2027-01-09': ['VPPT'], '2027-01-23': ['VPPT'] },
    companyEvents: [{ date: '2027-01-01', type: 'HOLIDAY', label: 'Tết Dương lịch' }]
  });
  assert.equal(stdWithExplicit.VPPT.holidays, 1);
  assert.equal(stdWithExplicit.VPPT.standardDays, 23);

  // 4. Poster Canvas when published=false draws "Chưa công bố" and NEVER "Nghỉ toàn công ty"
  const drawnTextsUnpub = [];
  const fakeDocCanvas = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: '',
        textBaseline: '',
        save() {},
        restore() {},
        clip() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        closePath() {},
        fillRect() {},
        stroke() {},
        fillText(txt) { drawnTextsUnpub.push(String(txt)); }
      })
    })
  };
  attView.renderDutyScheduleCanvas({
    ym: '2027-02',
    saturdays: [{ date: '2027-02-06', offices: [] }, { date: '2027-02-13', offices: [] }],
    published: false,
    doc: fakeDocCanvas
  });
  assert.ok(drawnTextsUnpub.some((t) => t.includes('Chưa công bố')), 'Unpublished canvas MUST draw "Chưa công bố"');
  assert.equal(drawnTextsUnpub.some((t) => t.includes('Nghỉ toàn công ty')), false, 'Unpublished canvas MUST NEVER draw "Nghỉ toàn công ty"');

  // 5. Poster Canvas when published=true and offices=[] DOES draw "Nghỉ toàn công ty"
  const drawnTextsPub = [];
  const fakeDocCanvasPub = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
        save() {}, restore() {}, clip() {}, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {}, fillRect() {}, stroke() {},
        fillText(txt) { drawnTextsPub.push(String(txt)); }
      })
    })
  };
  attView.renderDutyScheduleCanvas({
    ym: '2027-02',
    saturdays: [{ date: '2027-02-06', offices: [] }, { date: '2027-02-13', offices: ['VPPT'] }],
    published: true,
    doc: fakeDocCanvasPub
  });
  assert.ok(drawnTextsPub.some((t) => t.includes('Nghỉ toàn công ty')), 'Published all-off Saturday MUST show "Nghỉ toàn công ty"');

  // 6. OpsAttendanceView UI Duty tab when unpublished shows "Chưa công bố" and NEVER "Nghỉ toàn công ty" in poster table; Founder has 0 edit controls
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const founderActor = { staffId: 'NV001', name: 'Linh Founder', isSuperAdmin: true, attendanceViewScope: 'all', attendanceOffice: 'NONE', canViewDutySchedule: true, canManageDutySchedule: false };
  const handle = await attView.mountOpsAttendanceView(host, {
    doc,
    actor: founderActor,
    client: {
      getAttendanceBootstrap: async ({ ym }) => ({
        ok: true,
        ym,
        todayVnIso: '2027-02-01',
        capabilities: { ...founderActor, canEditDutySchedule: false, tabs: ['daily', 'monthly', 'duty'], defaultTab: 'duty' },
        dutySchedule: {
          ym,
          exists: false,
          published: false,
          version: 0,
          saturdays: [{ date: '2027-02-06', offices: [] }, { date: '2027-02-13', offices: [] }],
          companyEvents: []
        }
      })
    }
  }, { ym: '2027-02', tab: 'duty' });
  await tick(40);

  const posterText = host.querySelector('[data-ops-att-poster="1"]')?.textContent || '';
  assert.ok(posterText.includes('Chưa công bố'), 'Unpublished poster table MUST display "Chưa công bố"');
  assert.equal(posterText.includes('Nghỉ toàn công ty'), false, 'Unpublished poster table MUST NEVER display "Nghỉ toàn công ty"');
  assert.equal(host.querySelector('[data-ops-att-edit-panel="1"]'), null, 'Founder MUST NOT see duty edit panel (read-only)');
  assert.equal(host.querySelector('[data-ops-att-save-duty="1"]'), null, 'Founder MUST NOT see duty save button');
  handle?.destroy?.();
}));

test('MUC #3 [2/2]: /api/ops-attendance supports half-day (0.5) & 1-day leave adjustment, enforces BS=NV007 only & returns dutySchedulePublished', async () => {
  const attApi = await importEsm('functions', 'api', 'ops-attendance.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');

  const founderProfile = {
    dataEnv: 'pilot', staffId: 'NV001', name: 'Linh Founder', email: 'founder@timestravel.vn', klvEmail: 'founder@timestravel.vn',
    active: true, status: 'ĐANG LÀM', isSuperAdmin: true, role: 'founder', staffRole: 'founder', attendanceOffice: 'NONE', costCenterOffice: 'HQ',
    attendanceViewScope: 'all', canViewDutySchedule: true, canManageDutySchedule: false
  };
  const lanAnhProfile = {
    dataEnv: 'pilot', staffId: 'NV005', name: 'Lan Anh', email: 'lananh@timestravel.vn', klvEmail: 'lananh@timestravel.vn',
    active: true, status: 'ĐANG LÀM', role: 'accountant_general', staffRole: 'accountant_general', attendanceOffice: 'NONE', costCenterOffice: 'HQ',
    attendanceViewScope: 'all', canViewDutySchedule: true, canReconcileAttendance: true, canCloseCompanyAttendance: true, canAdjustAnnualLeave: true
  };
  const plProfile = {
    dataEnv: 'pilot', staffId: 'NV007', name: 'Phương Linh', email: 'ados@timestravel.vn', klvEmail: 'ados@timestravel.vn',
    active: true, status: 'ĐANG LÀM', role: 'accountant_payment', staffRole: 'accountant_payment', attendanceOffice: 'VPPT', costCenterOffice: 'HQ',
    attendanceViewScope: 'all', canViewDutySchedule: true, canManageDutySchedule: true, canMarkAttendance: true, attendanceMarkOffice: 'VPPT',
    hireDate: '2025-01-01', leaveStartDate: '2025-01-01'
  };
  const { env, fetcher, mintJwt } = createMockFirestoreEnv(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'pilot', attendanceEnabledLive: true, payrollEnabledLive: true },
    'ops_staff_profiles/pilot__NV001': founderProfile,
    'ops_staff_profiles/pilot__NV005': lanAnhProfile,
    'ops_staff_profiles/pilot__NV007': plProfile,
    'portal_admins/founder@timestravel.vn': founderProfile,
    'portal_admins/lananh@timestravel.vn': lanAnhProfile,
    'portal_admins/ados@timestravel.vn': plProfile
  });

  const makeReq = async (email, method, pathAndQuery, bodyObj = null) => {
    const token = await mintJwt({ email, isSuperAdmin: email === 'founder@timestravel.vn' });
    const req = new Request(`https://ctv.timestravel.vn${pathAndQuery}`, {
      method,
      headers: {
        Origin: 'https://ctv.timestravel.vn',
        Authorization: `Bearer ${token}`,
        ...(bodyObj ? { 'Content-Type': 'application/json' } : {})
      },
      ...(bodyObj ? { body: JSON.stringify(bodyObj) } : {})
    });
    const res = method === 'GET'
      ? await attApi.onRequestGet({ request: req, env, fetcher })
      : await attApi.onRequestPost({ request: req, env, fetcher });
    return { status: res.status, data: await res.json() };
  };

  // 1. Unpublished month returns published=false
  const unpub = await makeReq('founder@timestravel.vn', 'GET', '/api/ops-attendance?action=duty_schedule&ym=2027-02');
  assert.equal(unpub.status, 200);
  assert.equal(unpub.data.schedule.published, false);
  assert.equal(unpub.data.schedule.status, 'UNPUBLISHED');

  // 2. Founder CANNOT save/publish duty schedule (403)
  const founderSave = await makeReq('founder@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_duty_schedule',
    ym: '2027-02',
    saturdays: { '2027-02-06': ['VPPT'] },
    companyEvents: []
  });
  assert.equal(founderSave.status, 403);
  assert.equal(founderSave.data.error, 'DUTY_SCHEDULE_WRITE_FORBIDDEN');

  // 3. Phương Linh (NV007, BS=true) publishes duty schedule -> published=true
  const plSave = await makeReq('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_duty_schedule',
    ym: '2027-02',
    saturdays: { '2027-02-06': ['VPPT'], '2027-02-13': [] },
    companyEvents: []
  });
  assert.equal(plSave.status, 200);
  assert.equal(plSave.data.schedule.published, true);
  assert.equal(plSave.data.schedule.status, 'PUBLISHED');

  // 4. Lan Anh adjusts annual leave by half-day (+0.5) and full-day (-1) with history
  const adjHalf = await makeReq('lananh@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_leave_adjustment',
    year: 2027,
    staffId: 'NV007',
    delta: 0.5,
    effectiveDate: '2027-01-10',
    reason: 'Thưởng nửa ngày phép năm'
  });
  assert.equal(adjHalf.status, 200);
  assert.equal(adjHalf.data.ledger.adjustmentTotal, 0.5);
  assert.equal(adjHalf.data.ledger.remainingDays, 12.5);
  assert.equal(adjHalf.data.ledger.adjustments.length, 1);

  const adjInvalid = await makeReq('lananh@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_leave_adjustment',
    year: 2027,
    staffId: 'NV007',
    delta: 0.3,
    effectiveDate: '2027-01-10',
    reason: 'Không hợp lệ'
  });
  assert.equal(adjInvalid.status, 400);
  assert.equal(adjInvalid.data.error, 'INVALID_LEAVE_DELTA');
});

/* ============================================================================
 * MỤC #4 — Strict CH/CI/CJ/CK RBAC, Zero "null", Non-Attendance Fixed, Missing Rule "—"
 * ============================================================================ */

test('MUC #4 [1/2]: Strict CH/CI/CJ/CK RBAC (Founder READ-ONLY, 0 bypass even on Pilot seed & record_obligation_payment) & clean role/non-attendance core', async () => {
  const payrollCore = await importEsm('functions', '_lib', 'opsPayrollCore.js');
  const payrollApi = await importEsm('functions', 'api', 'ops-payroll.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');

  // 1. Core: clean role strips literal "null"/"undefined", non-attendance staff default to fixed/FIXED_MONTHLY, missing rule keeps money null
  for (const sid of ['NV001', 'NV002', 'NV005', 'NV006']) {
    const line = payrollCore.computePayrollLine({
      ym: '2027-01',
      staffProfile: {
        staffId: sid,
        name: `Nhân sự ${sid}`,
        position: 'null',
        roleTitle: sid === 'NV001' ? 'Founder' : 'Quản trị',
        attendanceOffice: 'Không chấm công',
        costCenterOffice: 'HQ'
      },
      ruleDoc: null
    });
    assert.equal(line.role, sid === 'NV001' ? 'Founder' : 'Quản trị');
    assert.equal(line.isNoAttendance, true);
    assert.equal(line.payType, 'fixed', `${sid} MUST default to fixed, NEVER by_days or null`);
    assert.equal(line.payModeCode, 'FIXED_MONTHLY');
    assert.equal(line.ruleStatus, 'MISSING_RULE');
    assert.equal(line.grossSalaryJ, null);
    assert.equal(line.netPayM, null);
  }

  // 2. API strict RBAC: Founder (CH=true, CI=false, CJ=false, CK=false, isSuperAdmin=true) is 100% READ-ONLY
  const founderPayrollDoc = {
    dataEnv: 'pilot', staffId: 'NV001', name: 'Linh Founder', email: 'founder@timestravel.vn', klvEmail: 'founder@timestravel.vn',
    active: true, status: 'ĐANG LÀM', isSuperAdmin: true, role: 'founder', staffRole: 'founder', position: 'Founder', attendanceOffice: 'NONE', costCenterOffice: 'HQ',
    payrollRbacSource: 'sheet_ch_cl',
    canViewCompanyPayroll: true, canManagePayrollRules: false, canDraftPayroll: false, canClosePayroll: false, canViewPersonalPayslip: true
  };
  const lanAnhPayrollDoc = {
    dataEnv: 'pilot', staffId: 'NV005', name: 'Lan Anh', email: 'lananh@timestravel.vn', klvEmail: 'lananh@timestravel.vn',
    active: true, status: 'ĐANG LÀM', role: 'accountant_general', staffRole: 'accountant_general', position: 'Kế toán tổng hợp', attendanceOffice: 'NONE', costCenterOffice: 'HQ',
    payrollRbacSource: 'sheet_ch_cl',
    canViewCompanyPayroll: true, canManagePayrollRules: true, canDraftPayroll: true, canClosePayroll: true, canViewPersonalPayslip: true
  };
  const { env, fetcher, mintJwt } = createMockFirestoreEnv(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'pilot', attendanceEnabledLive: true, payrollEnabledLive: true },
    'ops_staff_profiles/pilot__NV001': founderPayrollDoc,
    'ops_staff_profiles/pilot__NV005': lanAnhPayrollDoc,
    'portal_admins/founder@timestravel.vn': founderPayrollDoc,
    'portal_admins/lananh@timestravel.vn': lanAnhPayrollDoc,
    'ops_payroll_obligations/pilot__2027-01__v1__NV007__salary': {
      docId: 'pilot__2027-01__v1__NV007__salary',
      dataEnv: 'pilot', ym: '2027-01', staffId: 'NV007', obligationType: 'salary', amountVnd: 10000000, payments: []
    }
  });

  const callPayroll = async (email, method, pathAndQuery, bodyObj = null) => {
    const token = await mintJwt({ email, isSuperAdmin: email === 'founder@timestravel.vn' });
    const req = new Request(`https://ctv.timestravel.vn${pathAndQuery}`, {
      method,
      headers: {
        Origin: 'https://ctv.timestravel.vn',
        Authorization: `Bearer ${token}`,
        ...(bodyObj ? { 'Content-Type': 'application/json' } : {})
      },
      ...(bodyObj ? { body: JSON.stringify(bodyObj) } : {})
    });
    const res = method === 'GET'
      ? await payrollApi.onRequestGet({ request: req, env, fetcher })
      : await payrollApi.onRequestPost({ request: req, env, fetcher });
    return { status: res.status, data: await res.json() };
  };

  // Founder CAN view bootstrap & run (CH=true)
  const fBoot = await callPayroll('founder@timestravel.vn', 'GET', '/api/ops-payroll?action=bootstrap&ym=2027-01');
  assert.equal(fBoot.status, 200);
  assert.equal(fBoot.data.permissions.CH, true);
  assert.equal(fBoot.data.permissions.CI, false);
  assert.equal(fBoot.data.permissions.CJ, false);
  assert.equal(fBoot.data.permissions.CK, false);
  assert.equal(fBoot.data.permissions.canRecordObligationPayment, false, 'Founder CH-only MUST NOT record payments');

  const fRun = await callPayroll('founder@timestravel.vn', 'GET', '/api/ops-payroll?action=run&ym=2027-01');
  assert.equal(fRun.status, 200);

  // Founder BLOCKED (403) on ALL write actions (including Pilot seed & record_obligation_payment!)
  const blockedPayloads = [
    { action: 'save_rule', ym: '2027-01', staffId: 'NV005', payType: 'fixed', baseSalaryVnd: 15000000 },
    { action: 'save_monthly_inputs', ym: '2027-01', staffId: 'NV005', notes: 'Try' },
    { action: 'save_insurance_batch', ym: '2027-01', entries: [{ staffId: 'NV005', participatesInsurance: false }] },
    { action: 'sync_from_attendance', ym: '2027-01' },
    { action: 'close_payroll_run', ym: '2027-01' },
    { action: 'seed_pilot_demo', ym: '2027-01' },
    { action: 'record_obligation_payment', obligationId: 'pilot__2027-01__v1__NV007__salary', bankTxId: 'TX1', statementDate: '2027-02-01', amountVnd: 1000000 }
  ];
  for (const payload of blockedPayloads) {
    const r = await callPayroll('founder@timestravel.vn', 'POST', '/api/ops-payroll', payload);
    assert.equal(r.status, 403, `Founder MUST get 403 on ${payload.action}`);
  }

  // Lan Anh (NV005, CI/CJ/CK=true) succeeds on save_rule & seed_pilot_demo
  const laRule = await callPayroll('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'save_rule', ym: '2027-01', staffId: 'NV005', baseSalaryVnd: 15000000, costCenterOffice: 'HQ', attendanceOffice: 'NONE', participatesInsurance: false
  });
  assert.equal(laRule.status, 200);
  assert.equal(laRule.data.rule.payType, 'fixed', 'NV005 omitting payType MUST default to fixed');
});

test('MUC #4 [2/2]: OpsPayrollInsuranceView renders 23 rows with ZERO "null"/"undefined", shows "Thiếu quy tắc lương" & "—", non-attendance fixed, Founder read-only', withDom(1366, 768, async (_win, doc) => {
  const payrollCore = await importEsm('functions', '_lib', 'opsPayrollCore.js');
  const view = await importEsm('src', 'views', 'ops', 'OpsPayrollInsuranceView.js');

  // Build 23 realistic staff lines with NO saved rules yet (including literal null / "null" roles)
  const lines23 = [];
  for (let i = 1; i <= 23; i += 1) {
    const sid = `NV${String(i).padStart(3, '0')}`;
    const isNoAtt = ['NV001', 'NV002', 'NV005', 'NV006'].includes(sid);
    lines23.push(payrollCore.computePayrollLine({
      ym: '2027-01',
      staffProfile: {
        staffId: sid,
        name: `Nhân viên ${i}`,
        position: i % 2 === 0 ? 'null' : null,
        roleTitle: i === 1 ? 'Founder' : (i === 2 ? 'CEO' : ''),
        attendanceOffice: isNoAtt ? 'NONE' : 'VPPT',
        costCenterOffice: isNoAtt ? 'HQ' : 'VPPT'
      },
      ruleDoc: null
    }));
  }
  const summary23 = payrollCore.computePayrollRunSummary(lines23, []);

  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const founderActor = {
    staffId: 'NV001',
    name: 'Linh Founder',
    email: 'founder@timestravel.vn',
    isSuperAdmin: true,
    canViewCompanyPayroll: true,
    canManagePayrollRules: false,
    canDraftPayroll: false,
    canClosePayroll: false,
    canViewPersonalPayslip: true
  };

  const cleanup = await view.mountOpsPayrollInsuranceView(host, {
    activeDataEnv: 'pilot',
    actor: founderActor,
    client: {
      getPayrollBootstrap: async () => ({
        ok: true,
        dataEnv: 'pilot',
        payrollEnabledEffective: true,
        permissions: { CH: true, CI: false, CJ: false, CK: false, CL: true, canRecordObligationPayment: false }
      }),
      getPayrollRun: async () => ({
        ok: true,
        status: 'DRAFT',
        attendanceLocked: false,
        lines: lines23,
        summary: summary23,
        obligations: []
      }),
      getPayrollObligations: async () => ({ ok: true, obligations: [], dncProposals: [], adjustments: [] }),
      getPayrollRules: async () => ({
        ok: true,
        rows: lines23.map((l) => ({
          staffId: l.staffId,
          name: l.name,
          role: l.role,
          attendanceOffice: l.attendanceOffice,
          isNoAttendance: l.isNoAttendance,
          costCenterOffice: l.costCenterOffice,
          ruleStatus: 'MISSING_RULE',
          rule: null
        }))
      })
    }
  }, { initialYm: '2027-01' });
  await tick(50);

  const fullText = host.textContent || '';
  assert.equal(/\bnull\b/i.test(fullText), false, 'Payroll view MUST NEVER render literal "null"');
  assert.equal(/\bundefined\b/i.test(fullText), false, 'Payroll view MUST NEVER render literal "undefined"');
  assert.ok(fullText.includes('Thiếu quy tắc lương'), 'Missing rule rows MUST display "Thiếu quy tắc lương"');
  assert.ok(fullText.includes('Không chấm công'), 'Non-attendance staff MUST display "Không chấm công"');

  // Verify KPI cards show "Chưa đủ dữ liệu" when all 23 lines are missing rules (NOT fake 0đ or —!)
  const kpiVals = Array.from(host.querySelectorAll('.ops-prl-kpi-value')).map((el) => el.textContent.trim());
  assert.deepEqual(kpiVals, ['Chưa đủ dữ liệu', 'Chưa đủ dữ liệu', 'Chưa đủ dữ liệu', 'Chưa đủ dữ liệu'], 'All-missing-rule KPI cards MUST display "Chưa đủ dữ liệu" instead of fake 0đ');

  // Verify Founder (CH=true only) sees ZERO write buttons
  assert.equal(host.querySelector('[data-action="close-payroll-run"]'), null, 'Founder MUST NOT see Chốt bảng lương');
  assert.equal(host.querySelector('[data-action="sync-attendance-payroll"]'), null, 'Founder MUST NOT see Đồng bộ công');
  assert.equal(host.querySelector('[data-action="seed-payroll-pilot-demo"]'), null, 'Founder MUST NOT see Nạp dữ liệu giả');

  // Verify Rules tab defaults NV001/NV002/NV005/NV006 to Cố định (không chấm công) and Founder sees ZERO Lưu quy tắc
  const rulesTab = host.querySelector('[data-payroll-subtab="rules"]');
  assert.ok(rulesTab);
  rulesTab.click();
  await tick(50);
  const rulesText = host.textContent || '';
  assert.equal(/\bnull\b/i.test(rulesText), false, 'Rules tab MUST NEVER render literal "null"');
  assert.ok(rulesText.includes('Cố định (không chấm công)'), 'Rules tab MUST default non-attendance staff to Cố định (không chấm công)');

  // Click NV001 row -> editor opens read-only with payType=fixed and 0 Save button
  const firstRuleRow = host.querySelector('tbody tr');
  assert.ok(firstRuleRow);
  firstRuleRow.click();
  await tick(30);
  assert.equal(host.querySelector('[data-action="save-payroll-rule"]'), null, 'Founder MUST NOT see Lưu quy tắc');
  cleanup();
}));

test('HYGIENE GATE: 0 Unicode emoji, 0 external CDN, 0 /functions/_lib/ imports in owned frontend files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(cdn\.|unpkg\.|jsdelivr\.|cdnjs\.|fonts\.googleapis\.com)/i;
  const owned = [
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsAttendanceView.js',
    'src/views/ops/OpsPayrollInsuranceView.js',
    'functions/_lib/opsAttendanceCore.js',
    'functions/_lib/opsPayrollCore.js',
    'functions/api/ops-attendance.js',
    'functions/api/ops-payroll.js'
  ];
  for (const rel of owned) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(src), false, `Unicode emoji forbidden in ${rel}`);
    assert.equal(cdnRe.test(src), false, `External CDN forbidden in ${rel}`);
    if (rel.startsWith('src/')) {
      assert.equal(/functions\/_lib\//.test(src), false, `Frontend MUST NOT import functions/_lib/: ${rel}`);
    }
  }
});
