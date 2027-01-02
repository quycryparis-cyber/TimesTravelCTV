'use strict';

/**
 * Times Travel CTV v6.11.97 — Verification Suite (worker-att-pay)
 * Covers:
 *  - Mục 1 (Chấm công): 02/01 unpublished vs published 23 công, 01/01 NL = 1 công,
 *    daily summary strip separates `cUnpublished` ("X chưa công bố") from `cOff`,
 *    monthly grid shows `?` + tooltip "Lịch trực T7 chưa công bố" + legend,
 *    export_monthly passes `{ exists, published }` and matches UI.
 *  - Mục 2 (RBAC 4 vai + Excel): strict `canRecordObligationPaymentStrict` (Founder/Sales/VP marker -> 403,
 *    Lan Anh CJ/CK -> 200, NV007 with explicit col_BL/canManagePaymentUnc -> 200, NV007 without explicit flag -> 403),
 *    UI `Xuất Excel` gated by CH, Founder read-only hides `Lưu thay đổi` tab BH & all write buttons.
 *  - Mục 3 (Lương & BH Pilot E2E): close_company_attendance -> draft payroll -> incomplete data shows
 *    "Chưa đủ dữ liệu" on 4 Payroll KPIs, 5 IMG_46 rows & 4 Insurance KPIs -> save rules + insurance
 *    (version bumps > 1) -> UI close modal uses `run.version` (NO 409 PAYROLL_STALE_VERSION!) ->
 *    obligations + DNC created -> record payment -> duplicate bankTxId rejected (409).
 *  - Mục 8 (Hoa hồng): single-source private > legacy dedup by (staffId, effectiveFrom),
 *    NV005 COMPANY_NET_PROFIT_1PCT via exceptionCode/exceptionType, personal PENDING_FORMULA never falls back to ALL,
 *    Chinh (`noPenaltyException: true`) + Trang (`NV021`) 100% consistent between `simulate_commission_2027` & `monthly_board`.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');

const SHARED_RSA = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SHARED_KID = 'kid-v61197-att-pay';
const SHARED_PEM = SHARED_RSA.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SHARED_JWK = {
  ...SHARED_RSA.publicKey.export({ format: 'jwk' }),
  kid: SHARED_KID,
  alg: 'RS256',
  use: 'sig'
};

async function importEsm(...rel) {
  return import(pathToFileURL(path.join(ROOT, ...rel)).href);
}

function tick(ms = 35) {
  return new Promise((r) => setTimeout(r, ms));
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

function createMockPlatform(edgeAuth, initialDocs = {}) {
  const projectId = 'timestravelctv';
  const basePath = `projects/${projectId}/databases/(default)/documents`;
  const store = new Map();
  let txSeq = 1;
  for (const [k, v] of Object.entries(initialDocs)) {
    store.set(k, structuredClone(v));
  }

  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FB_PROJECT_ID: projectId,
    FB_SA_CLIENT_EMAIL: 'mock-sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_PEM,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  function encodeVal(val) {
    return edgeAuth.toFirestoreValue(val);
  }
  function decodeVal(val) {
    if (!val || typeof val !== 'object') return null;
    if ('nullValue' in val) return null;
    if ('booleanValue' in val) return Boolean(val.booleanValue);
    if ('integerValue' in val) return Number(val.integerValue);
    if ('doubleValue' in val) return Number(val.doubleValue);
    if ('stringValue' in val) return String(val.stringValue);
    if ('timestampValue' in val) return String(val.timestampValue);
    if ('arrayValue' in val) return (val.arrayValue?.values || []).map(decodeVal);
    if ('mapValue' in val) {
      const out = {};
      for (const [k, v] of Object.entries(val.mapValue?.fields || {})) out[k] = decodeVal(v);
      return out;
    }
    return null;
  }
  function decodeDoc(doc) {
    const out = {};
    for (const [k, v] of Object.entries(doc?.fields || {})) out[k] = decodeVal(v);
    return out;
  }
  function toFsDoc(relKey, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = encodeVal(v);
    }
    return {
      name: `${basePath}/${relKey}`,
      fields,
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
      SHARED_PEM,
      { kid: SHARED_KID }
    );
  }

  async function fetcher(urlRaw, init = {}) {
    const u = String(urlRaw || '');
    const method = String(init.method || 'GET').toUpperCase();
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_JWK] }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx-${txSeq++}` }), { status: 200 });
    }
    if (u.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const rows = (body.documents || []).map((fullName) => {
        const rel = fullName.replace(`${basePath}/`, '');
        return store.has(rel) ? { found: toFsDoc(rel, store.get(rel)) } : { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (u.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of body.writes || []) {
        if (w.update?.name) {
          const rel = w.update.name.replace(`${basePath}/`, '');
          const incoming = decodeDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && store.has(rel)) {
            const cur = structuredClone(store.get(rel));
            for (const fp of w.updateMask.fieldPaths) cur[fp] = incoming[fp];
            store.set(rel, cur);
          } else {
            store.set(rel, incoming);
          }
        } else if (w.delete) {
          store.delete(w.delete.replace(`${basePath}/`, ''));
        }
      }
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: new Date().toISOString() })) }), { status: 200 });
    }
    if (u.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const col = body.structuredQuery?.from?.[0]?.collectionId || '';
      const f = body.structuredQuery?.where?.fieldFilter;
      const docs = [];
      for (const [k, obj] of store.entries()) {
        if (!k.startsWith(`${col}/`)) continue;
        if (f && f.op === 'EQUAL' && obj[f.field.fieldPath] !== decodeVal(f.value)) continue;
        if (f && f.op === 'IN' && !(decodeVal(f.value) || []).includes(obj[f.field.fieldPath])) continue;
        docs.push({ document: toFsDoc(k, obj) });
      }
      return new Response(JSON.stringify(docs), { status: 200 });
    }
    const marker = '/databases/(default)/documents/';
    const idx = u.indexOf(marker);
    if (idx < 0) return new Response(JSON.stringify({ error: 'UNHANDLED_URL', url: u }), { status: 404 });
    const relPath = decodeURIComponent(u.slice(idx + marker.length).split('?')[0]).replace(/^\/+|\/+$/g, '');
    const parts = relPath.split('/').filter(Boolean);
    if (method === 'GET' && parts.length === 1) {
      const col = parts[0];
      const documents = [];
      for (const [k, v] of store.entries()) {
        if (k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')) {
          documents.push(toFsDoc(k, v));
        }
      }
      return new Response(JSON.stringify({ documents }), { status: 200 });
    }
    if (method === 'GET' && parts.length >= 2) {
      const key = parts.join('/');
      if (!store.has(key)) return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      return new Response(JSON.stringify(toFsDoc(key, store.get(key))), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }

  return { env, store, fetcher, mintJwt };
}

/* ============================================================================
 * TC01 — MỤC 1: Chấm công (02/01 unpublished `?` vs published 23 công + 01/01 NL + export_monthly)
 * ============================================================================ */
test('v6.11.97 [TC01] Mục 1 Chấm công: 02/01 unpublished -> strip "X chưa công bố", monthly "?" + tooltip + legend, export_monthly matches UI, published -> 23 công', withDom(1366, 768, async (_win, doc) => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const attApi = await importEsm('functions', 'api', 'ops-attendance.js');
  const attView = await importEsm('src', 'views', 'ops', 'OpsAttendanceView.js');

  const plProfile = {
    dataEnv: 'pilot', staffId: 'NV007', name: 'Phương Linh', email: 'ados@timestravel.vn', klvEmail: 'ados@timestravel.vn',
    active: true, status: 'ĐANG LÀM', role: 'accountant_payment', staffRole: 'accountant_payment',
    attendanceOffice: 'VPPT', costCenterOffice: 'HQ',
    attendanceViewScope: 'all', canViewDutySchedule: true, canManageDutySchedule: true,
    canMarkAttendance: true, attendanceMarkOffice: 'VPPT',
    hireDate: '2025-01-01', leaveStartDate: '2025-01-01'
  };
  const salesPt = {
    dataEnv: 'pilot', staffId: 'NV010', name: 'Sales Phú Thọ', email: 'salespt@timestravel.vn', klvEmail: 'salespt@timestravel.vn',
    active: true, status: 'ĐANG LÀM', role: 'sales', staffRole: 'sales',
    attendanceOffice: 'VPPT', costCenterOffice: 'VPPT',
    attendanceViewScope: 'own', canViewDutySchedule: true,
    hireDate: '2025-01-01', leaveStartDate: '2025-01-01'
  };

  const plat = createMockPlatform(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'pilot', attendanceEnabledLive: true, payrollEnabledLive: true },
    'ops_staff_profiles/pilot__NV007': plProfile,
    'ops_staff_profiles/pilot__NV010': salesPt,
    'portal_admins/ados@timestravel.vn': plProfile,
    'portal_admins/salespt@timestravel.vn': salesPt
  });

  const callAtt = async (email, method, pathQ, bodyObj = null) => {
    const tok = await plat.mintJwt({ email });
    const req = new Request(`https://ctv.timestravel.vn${pathQ}`, {
      method,
      headers: {
        Origin: 'https://ctv.timestravel.vn',
        Authorization: `Bearer ${tok}`,
        ...(bodyObj ? { 'Content-Type': 'application/json' } : {})
      },
      ...(bodyObj ? { body: JSON.stringify(bodyObj) } : {})
    });
    const res = method === 'GET'
      ? await attApi.onRequestGet({ request: req, env: plat.env, fetcher: plat.fetcher })
      : await attApi.onRequestPost({ request: req, env: plat.env, fetcher: plat.fetcher });
    return { status: res.status, data: await res.json() };
  };

  // 1. Before publish: daily (2027-01-02), monthly (2027-01), export_monthly (2027-01)
  const dailyUnpub = await callAtt('ados@timestravel.vn', 'GET', '/api/ops-attendance?action=daily&date=2027-01-02&office=VPPT');
  assert.equal(dailyUnpub.status, 200);
  assert.equal(dailyUnpub.data.rows.length, 2);
  assert.equal(dailyUnpub.data.rows[0].isUnpublishedDuty, true);

  const monthlyUnpub = await callAtt('ados@timestravel.vn', 'GET', '/api/ops-attendance?action=monthly&ym=2027-01&office=VPPT');
  assert.equal(monthlyUnpub.status, 200);
  assert.equal(monthlyUnpub.data.standardWorkdaysByOffice.VPPT.standardDays, 21, 'Unpublished Jan 2027 standard days = 21');
  assert.equal(monthlyUnpub.data.rows[0].daysByDate['2027-01-01'].code, 'NL', '01/01 = NL (1 công lễ)');
  assert.equal(monthlyUnpub.data.rows[0].daysByDate['2027-01-02'].isUnpublishedDuty, true, '02/01 Saturday unpublished');

  const exportUnpub = await callAtt('ados@timestravel.vn', 'GET', '/api/ops-attendance?action=export_monthly&ym=2027-01&office=VPPT');
  assert.equal(exportUnpub.status, 200);
  assert.ok(exportUnpub.data.csvContent.includes(',?,'), 'Exported CSV MUST show "?" for unpublished Saturday matching UI');
  assert.ok(exportUnpub.data.csvContent.includes(',NL,'), 'Exported CSV MUST show NL on 01/01');
  assert.ok(exportUnpub.data.csvContent.includes(',21\r\n') || exportUnpub.data.csvContent.endsWith(',21'), 'Exported CSV MUST reflect provisional 21 standard days');

  // 2. Render OpsAttendanceView Daily tab on 2027-01-02 & Monthly tab on 2027-01 (unpublished)
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const mockClient = {
    getAttendanceBootstrap: async ({ ym }) => ({
      ok: true, ym, todayVnIso: '2027-01-10',
      capabilities: { ...plProfile, canEditDutySchedule: true, tabs: ['my_attendance', 'daily', 'monthly', 'duty'], defaultTab: 'daily' },
      dutySchedule: { ym, exists: false, published: false, version: 0, saturdays: [], companyEvents: [] }
    }),
    getDailyAttendance: async () => dailyUnpub.data,
    getMonthlyAttendance: async () => monthlyUnpub.data
  };

  const handle = await attView.mountOpsAttendanceView(host, { doc, client: mockClient, actor: plProfile }, { ym: '2027-01', tab: 'daily', date: '2027-01-02' });
  await tick(60);

  const stripText = host.querySelector('.ops-att-summary-counts')?.textContent || '';
  assert.ok(stripText.includes('2 chưa công bố'), `Daily strip MUST show "2 chưa công bố", got: ${stripText}`);
  assert.equal(stripText.includes('nghỉ theo lịch'), false, `Daily strip MUST NOT count unpublished duty in "nghỉ theo lịch", got: ${stripText}`);

  // Switch to Monthly tab
  const monthlyTabBtn = host.querySelector('[data-ops-att-tab="monthly"]');
  assert.ok(monthlyTabBtn);
  monthlyTabBtn.click();
  await tick(60);

  const legendText = host.querySelector('.ops-att-legend')?.textContent || '';
  assert.ok(legendText.includes('? lịch trực T7 chưa công bố'), `Legend MUST include "? lịch trực T7 chưa công bố", got: ${legendText}`);

  const unpubCells = Array.from(host.querySelectorAll('[data-unpublished-duty="1"]'));
  assert.ok(unpubCells.length >= 2, 'Monthly grid MUST render unpublished Saturday cells with data-unpublished-duty="1"');
  assert.equal(unpubCells[0].textContent.trim(), '?', 'Unpublished Saturday cell MUST display "?"');
  assert.equal(unpubCells[0].title, 'Lịch trực T7 chưa công bố', 'Unpublished Saturday cell tooltip MUST be "Lịch trực T7 chưa công bố"');
  handle?.destroy?.();

  // 3. Publish duty schedule (2 Saturdays on duty for VPPT -> 23 standard days)
  const pubRes = await callAtt('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_duty_schedule',
    ym: '2027-01',
    saturdays: { '2027-01-02': [], '2027-01-09': ['VPPT'], '2027-01-16': [], '2027-01-23': ['VPPT'], '2027-01-30': [] },
    companyEvents: []
  });
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.data.schedule.published, true);
  assert.equal(pubRes.data.schedule.standardWorkdaysByOffice.VPPT.standardDays, 23, 'Published Jan 2027 standard days = 23');

  const exportPub = await callAtt('ados@timestravel.vn', 'GET', '/api/ops-attendance?action=export_monthly&ym=2027-01&office=VPPT');
  assert.equal(exportPub.status, 200);
  assert.equal(exportPub.data.csvContent.includes(',?,'), false, 'Published CSV MUST NOT contain "?"');
  assert.ok(exportPub.data.csvContent.includes(',23'), 'Published CSV MUST reflect 23 standard days');
}));

/* ============================================================================
 * TC02 — Mục 2: RBAC 4 vai (canRecordObligationPaymentStrict) + UI Excel & Founder read-only
 * ============================================================================ */
test('v6.11.97 [TC02] Mục 2 RBAC: 4 roles on record_obligation_payment (Founder/Sales/VP-marker -> 403; Lan Anh CJ/CK & NV007 explicit col_BL -> 200) + UI Excel CH gate & Founder hides Save', withDom(1366, 768, async (_win, doc) => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const payrollApi = await importEsm('functions', 'api', 'ops-payroll.js');
  const payrollView = await importEsm('src', 'views', 'ops', 'OpsPayrollInsuranceView.js');

  const founderDoc = {
    dataEnv: 'pilot', staffId: 'NV001', name: 'Linh Founder', email: 'founder@timestravel.vn', klvEmail: 'founder@timestravel.vn',
    active: true, status: 'ĐANG LÀM', isSuperAdmin: true, isFounderViewer: true, role: 'founder', staffRole: 'founder',
    payrollRbacSource: 'sheet_ch_cl',
    canViewCompanyPayroll: true, canManagePayrollRules: false, canDraftPayroll: false, canClosePayroll: false, canViewPersonalPayslip: true,
    canManagePaymentUnc: true // even if legacy superadmin sets this, Founder MUST STILL be 403!
  };
  const salesDoc = {
    dataEnv: 'pilot', staffId: 'NV021', name: 'Hoa Hồng Trang', email: 'smhn@timestravel.vn', klvEmail: 'smhn@timestravel.vn',
    active: true, status: 'ĐANG LÀM', role: 'sales', staffRole: 'sales',
    payrollRbacSource: 'sheet_ch_cl',
    canViewCompanyPayroll: false, canManagePayrollRules: false, canDraftPayroll: false, canClosePayroll: false, canViewPersonalPayslip: true
  };
  const vpMarkerNoBlDoc = {
    dataEnv: 'pilot', staffId: 'NV007', name: 'Phương Linh (chấm công không có cờ BL)', email: 'marker@timestravel.vn', klvEmail: 'marker@timestravel.vn',
    active: true, status: 'ĐANG LÀM', role: 'accountant_payment', staffRole: 'accountant_payment', accountingSubrole: 'accountant_payment',
    canMarkAttendance: true, attendanceMarkOffice: 'VPPT',
    payrollRbacSource: 'sheet_ch_cl',
    canViewCompanyPayroll: false, canManagePayrollRules: false, canDraftPayroll: false, canClosePayroll: false, canViewPersonalPayslip: true,
    canManagePaymentUnc: false
  };
  const ktThanhToanExplicitBlDoc = {
    dataEnv: 'pilot', staffId: 'NV007', name: 'Phương Linh (KT thanh toán có col_BL)', email: 'agm.timestravel@gmail.com', klvEmail: 'agm.timestravel@gmail.com',
    active: true, status: 'ĐANG LÀM', role: 'accountant_payment', staffRole: 'accountant_payment', accountingSubrole: 'accountant_payment',
    payrollRbacSource: 'sheet_ch_cl',
    canViewCompanyPayroll: false, canManagePayrollRules: false, canDraftPayroll: false, canClosePayroll: false, canViewPersonalPayslip: true,
    canManagePaymentUnc: true, permissions: { col_BL: true, canManagePaymentUnc: true }
  };
  const lanAnhDoc = {
    dataEnv: 'pilot', staffId: 'NV005', name: 'Lan Anh', email: 'lananh@timestravel.vn', klvEmail: 'lananh@timestravel.vn',
    active: true, status: 'ĐANG LÀM', role: 'accountant_general', staffRole: 'accountant_general',
    payrollRbacSource: 'sheet_ch_cl',
    canViewCompanyPayroll: true, canManagePayrollRules: true, canDraftPayroll: true, canClosePayroll: true, canViewPersonalPayslip: true
  };

  const obId = 'pilot__2027-01__v1__NV010__salary';
  const plat = createMockPlatform(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'pilot', attendanceEnabledLive: true, payrollEnabledLive: true },
    'ops_staff_profiles/pilot__NV001': founderDoc,
    'ops_staff_profiles/pilot__NV021': salesDoc,
    'ops_staff_profiles/pilot__NV005': lanAnhDoc,
    'portal_admins/founder@timestravel.vn': founderDoc,
    'portal_admins/smhn@timestravel.vn': salesDoc,
    'portal_admins/marker@timestravel.vn': vpMarkerNoBlDoc,
    'portal_admins/agm.timestravel@gmail.com': ktThanhToanExplicitBlDoc,
    'portal_admins/lananh@timestravel.vn': lanAnhDoc,
    [`ops_payroll_obligations/${obId}`]: {
      docId: obId, dataEnv: 'pilot', ym: '2027-01', staffId: 'NV010', obligationType: 'salary',
      amountVnd: 10000000, paidVerifiedVnd: 0, remainingToPayVnd: 10000000, payments: []
    }
  });

  const postPay = async (email, txId, amt) => {
    const tok = await plat.mintJwt({ email, isSuperAdmin: email === 'founder@timestravel.vn' });
    const req = new Request('https://ctv.timestravel.vn/api/ops-payroll', {
      method: 'POST',
      headers: { Origin: 'https://ctv.timestravel.vn', Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'record_obligation_payment',
        obligationId: obId,
        bankTxId: txId,
        statementDate: '2027-02-05',
        amountVnd: amt
      })
    });
    const res = await payrollApi.onRequestPost({ request: req, env: plat.env, fetcher: plat.fetcher });
    return { status: res.status, data: await res.json() };
  };

  // Founder, Sales, and VP marker without explicit BL flag MUST ALL be 403!
  assert.equal((await postPay('founder@timestravel.vn', 'TX-F', 1000000)).status, 403, 'Founder MUST get 403');
  assert.equal((await postPay('smhn@timestravel.vn', 'TX-S', 1000000)).status, 403, 'Sales MUST get 403');
  assert.equal((await postPay('marker@timestravel.vn', 'TX-M', 1000000)).status, 403, 'VP marker / NV007 without explicit BL flag MUST get 403 (zero implicit bypass)');

  // Lan Anh (CJ/CK) succeeds -> 200
  assert.equal((await postPay('lananh@timestravel.vn', 'TX-LA-1', 4000000)).status, 200, 'Lan Anh CJ/CK MUST succeed (200)');
  // NV007 WITH explicit PHÂN QUYỀN col_BL / canManagePaymentUnc succeeds -> 200
  assert.equal((await postPay('agm.timestravel@gmail.com', 'TX-PL-2', 6000000)).status, 200, 'NV007 with explicit col_BL MUST succeed (200)');

  // UI Test A: Founder read-only (CH=true, CI=false, CJ=false, CK=false) -> HAS Excel, HIDES Save in Insurance tab
  const hostA = doc.createElement('div');
  doc.body.appendChild(hostA);
  const cleanupA = await payrollView.mountOpsPayrollInsuranceView(hostA, {
    activeDataEnv: 'pilot',
    actor: founderDoc,
    client: {
      getPayrollBootstrap: async () => ({
        ok: true, dataEnv: 'pilot', payrollEnabledEffective: true,
        permissions: { CH: true, CI: false, CJ: false, CK: false, CL: true, canRecordObligationPayment: false }
      }),
      getPayrollRun: async () => ({
        ok: true, status: 'DRAFT', version: 1, payrollVersion: 1, lines: [],
        summary: { totalLines: 0, totals: {}, missingRuleCount: 0, unenteredInsuranceCount: 0, hasIncompleteRules: false, hasUnenteredInsurance: false, isSummaryComplete: false, canClose: false }
      }),
      getPayrollObligations: async () => ({ ok: true, obligations: [], dncProposals: [], adjustments: [] }),
      getPayrollInsurance: async () => ({
        ok: true, runStatus: 'DRAFT', version: 1, payrollVersion: 1,
        rows: [{ staffId: 'NV010', name: 'Sales PT', costCenterOffice: 'VPPT', participatesInsurance: true, employerAmountVnd: null, employeeAmountVnd: null }]
      })
    }
  }, { initialYm: '2027-01', initialTab: 'payroll' });
  await tick(40);
  assert.ok(hostA.querySelector('[data-action="export-payroll-excel"]'), 'Founder (CH=true) MUST see Xuất Excel on Payroll tab');
  const insTabBtnA = hostA.querySelector('[data-payroll-subtab="insurance"]');
  insTabBtnA.click();
  await tick(40);
  assert.ok(hostA.querySelector('[data-action="export-payroll-excel"]'), 'Founder (CH=true) MUST see Xuất Excel on Insurance tab');
  assert.equal(hostA.querySelector('[data-action="save-insurance-batch"]'), null, 'Founder read-only MUST HIDE Lưu thay đổi on Insurance tab (NOT merely disabled)');
  cleanupA();
  hostA.remove();

  // UI Test B: Actor with CI=true ONLY (CH=false) -> MUST NOT see Xuất Excel on Payroll or Insurance tab
  const hostB = doc.createElement('div');
  doc.body.appendChild(hostB);
  const cleanupB = await payrollView.mountOpsPayrollInsuranceView(hostB, {
    activeDataEnv: 'pilot',
    actor: { staffId: 'NV009', name: 'Rule Editor', canViewCompanyPayroll: false, canManagePayrollRules: true },
    client: {
      getPayrollBootstrap: async () => ({
        ok: true, dataEnv: 'pilot', payrollEnabledEffective: true,
        permissions: { CH: false, CI: true, CJ: false, CK: false, CL: false, canRecordObligationPayment: false }
      }),
      getPayrollRun: async () => ({ ok: true, status: 'DRAFT', version: 1, payrollVersion: 1, lines: [], summary: { totalLines: 0, totals: {}, canClose: false } }),
      getPayrollObligations: async () => ({ ok: true, obligations: [], dncProposals: [], adjustments: [] }),
      getPayrollInsurance: async () => ({ ok: true, runStatus: 'DRAFT', rows: [] })
    }
  }, { initialYm: '2027-01', initialTab: 'payroll' });
  await tick(40);
  assert.equal(hostB.querySelector('[data-action="export-payroll-excel"]'), null, 'Actor without CH MUST NOT see Xuất Excel on Payroll tab');
  hostB.querySelector('[data-payroll-subtab="insurance"]').click();
  await tick(40);
  assert.equal(hostB.querySelector('[data-action="export-payroll-excel"]'), null, 'Actor without CH MUST NOT see Xuất Excel on Insurance tab');
  assert.ok(hostB.querySelector('[data-action="save-insurance-batch"]'), 'Actor with CI=true CAN see Lưu thay đổi on Insurance tab');
  cleanupB();
  hostB.remove();
}));

/* ============================================================================
 * TC03 — Mục 3 Pilot End-to-End: Chốt công -> Tự sinh lương -> "Chưa đủ dữ liệu"
 *        -> Nhập đủ quy tắc + BH -> Chốt lương hết 409 STALE_VERSION -> Obligation + ĐNC -> Record Payment
 * ============================================================================ */
test('v6.11.97 [TC03] Mục 3 Pilot E2E: close_attendance -> "Chưa đủ dữ liệu" KPI/IMG_46/BH -> save rules+BH (v>1) -> close_payroll_run 200 (0 STALE_VERSION) -> DNC & payment', withDom(1366, 768, async (_win, doc) => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const attApi = await importEsm('functions', 'api', 'ops-attendance.js');
  const payrollApi = await importEsm('functions', 'api', 'ops-payroll.js');
  const payrollView = await importEsm('src', 'views', 'ops', 'OpsPayrollInsuranceView.js');

  const lanAnhDoc = {
    dataEnv: 'pilot', staffId: 'NV005', name: 'Lan Anh', email: 'lananh@timestravel.vn', klvEmail: 'lananh@timestravel.vn',
    active: true, status: 'ĐANG LÀM', role: 'accountant_general', staffRole: 'accountant_general',
    attendanceOffice: 'NONE', costCenterOffice: 'HQ',
    attendanceViewScope: 'all', canViewDutySchedule: true, canReconcileAttendance: true, canCloseCompanyAttendance: true, canAdjustAnnualLeave: true,
    payrollRbacSource: 'sheet_ch_cl',
    canViewCompanyPayroll: true, canManagePayrollRules: true, canDraftPayroll: true, canClosePayroll: true, canViewPersonalPayslip: true
  };
  const plDoc = {
    dataEnv: 'pilot', staffId: 'NV007', name: 'Phương Linh', email: 'ados@timestravel.vn', klvEmail: 'ados@timestravel.vn',
    active: true, status: 'ĐANG LÀM', role: 'accountant_payment', staffRole: 'accountant_payment',
    attendanceOffice: 'VPPT', costCenterOffice: 'HQ',
    attendanceViewScope: 'all', canViewDutySchedule: true, canManageDutySchedule: true, canMarkAttendance: true, attendanceMarkOffice: 'VPPT',
    hireDate: '2025-01-01', leaveStartDate: '2025-01-01',
    payrollRbacSource: 'sheet_ch_cl', canViewPersonalPayslip: true
  };

  const plat = createMockPlatform(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'pilot', attendanceEnabledLive: true, payrollEnabledLive: true },
    'ops_staff_profiles/pilot__NV005': lanAnhDoc,
    'ops_staff_profiles/pilot__NV007': plDoc,
    'portal_admins/lananh@timestravel.vn': lanAnhDoc,
    'portal_admins/ados@timestravel.vn': plDoc
  });

  const callApi = async (mod, email, method, pathQ, bodyObj = null) => {
    const tok = await plat.mintJwt({ email });
    const req = new Request(`https://ctv.timestravel.vn${pathQ}`, {
      method,
      headers: {
        Origin: 'https://ctv.timestravel.vn',
        Authorization: `Bearer ${tok}`,
        ...(bodyObj ? { 'Content-Type': 'application/json' } : {})
      },
      ...(bodyObj ? { body: JSON.stringify(bodyObj) } : {})
    });
    const res = method === 'GET'
      ? await mod.onRequestGet({ request: req, env: plat.env, fetcher: plat.fetcher })
      : await mod.onRequestPost({ request: req, env: plat.env, fetcher: plat.fetcher });
    return { status: res.status, data: await res.json() };
  };

  // Step 1: Publish duty schedule & close attendance for 2027-01
  const pub = await callApi(attApi, 'ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_duty_schedule',
    ym: '2027-01',
    saturdays: { '2027-01-09': ['VPPT'], '2027-01-23': ['VPPT'] },
    companyEvents: []
  });
  assert.equal(pub.status, 200);

  const closeAtt = await callApi(attApi, 'lananh@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'close_company_attendance',
    ym: '2027-01',
    confirmEarlyPilotClose: true
  });
  assert.equal(closeAtt.status, 200);
  assert.equal(closeAtt.data.payrollRunCreated, true, 'Closing attendance MUST create draft payroll skeleton');

  // Step 2: Check draft payroll run BEFORE rules & insurance -> incomplete flags + UI displays "Chưa đủ dữ liệu"
  const runBefore = await callApi(payrollApi, 'lananh@timestravel.vn', 'GET', '/api/ops-payroll?action=run&ym=2027-01');
  assert.equal(runBefore.status, 200);
  assert.equal(runBefore.data.summary.hasIncompleteRules, true);
  assert.equal(runBefore.data.summary.hasUnenteredInsurance, true);
  assert.equal(runBefore.data.summary.isSummaryComplete, false);
  assert.equal(runBefore.data.summary.displayTotals.grossSalaryVnd, null);
  assert.equal(runBefore.data.summary.displayTotals.netPayVnd, null);

  const insBefore = await callApi(payrollApi, 'lananh@timestravel.vn', 'GET', '/api/ops-payroll?action=insurance&ym=2027-01');
  assert.equal(insBefore.status, 200);

  // Build real API-backed client for OpsPayrollInsuranceView
  let lastClosePayload = null;
  const liveClient = {
    getPayrollBootstrap: async ({ ym }) => (await callApi(payrollApi, 'lananh@timestravel.vn', 'GET', `/api/ops-payroll?action=bootstrap&ym=${ym}`)).data,
    getPayrollRun: async ({ ym }) => (await callApi(payrollApi, 'lananh@timestravel.vn', 'GET', `/api/ops-payroll?action=run&ym=${ym}`)).data,
    getPayrollObligations: async ({ ym }) => (await callApi(payrollApi, 'lananh@timestravel.vn', 'GET', `/api/ops-payroll?action=obligations&ym=${ym}`)).data,
    getPayrollInsurance: async ({ ym }) => (await callApi(payrollApi, 'lananh@timestravel.vn', 'GET', `/api/ops-payroll?action=insurance&ym=${ym}`)).data,
    closePayrollRun: async (payload) => {
      lastClosePayload = payload;
      const r = await callApi(payrollApi, 'lananh@timestravel.vn', 'POST', '/api/ops-payroll', { action: 'close_payroll_run', ...payload });
      if (r.status >= 400) throw Object.assign(new Error(r.data.message || r.data.error), { status: r.status, code: r.data.error });
      return r.data;
    }
  };

  // Mount UI before rules/BH -> verify 4 Payroll KPIs, 5 IMG_46 rows, and 4 Insurance KPIs ALL show "Chưa đủ dữ liệu"
  const host1 = doc.createElement('div');
  doc.body.appendChild(host1);
  const clean1 = await payrollView.mountOpsPayrollInsuranceView(host1, { activeDataEnv: 'pilot', actor: lanAnhDoc, client: liveClient }, { initialYm: '2027-01' });
  await tick(60);

  const kpiValsBefore = Array.from(host1.querySelectorAll('.ops-prl-kpi-value')).map((n) => n.textContent.trim());
  assert.deepEqual(kpiValsBefore, ['Chưa đủ dữ liệu', 'Chưa đủ dữ liệu', 'Chưa đủ dữ liệu', 'Chưa đủ dữ liệu']);
  const kpiSubsBefore = Array.from(host1.querySelectorAll('.ops-prl-kpi-sub')).map((n) => n.textContent.trim()).join(' | ');
  assert.ok(kpiSubsBefore.includes('thiếu 2/2 quy tắc'), `KPI sub MUST mention thiếu quy tắc, got: ${kpiSubsBefore}`);
  assert.ok(kpiSubsBefore.includes('chưa nhập 2/2 BH'), `KPI sub MUST mention chưa nhập BH, got: ${kpiSubsBefore}`);

  // Verify 5 IMG_46 reconciliation rows show "Chưa đủ dữ liệu" (0 fake 0đ)
  const recTables = Array.from(host1.querySelectorAll('table.ops-prl-table.is-compact'));
  const recRows = Array.from(recTables[0].querySelectorAll('tbody tr'));
  assert.equal(recRows.length, 5);
  for (const tr of recRows) {
    assert.ok((tr.textContent || '').includes('Chưa đủ dữ liệu'), `IMG_46 row MUST show "Chưa đủ dữ liệu", got: ${tr.textContent}`);
    assert.equal((tr.textContent || '').includes('0đ'), false, `IMG_46 row MUST NOT show 0đ when incomplete: ${tr.textContent}`);
  }

  // Switch to Insurance tab -> 4 KPI cards MUST show "Chưa đủ dữ liệu"
  host1.querySelector('[data-payroll-subtab="insurance"]').click();
  await tick(60);
  const insKpiValsBefore = Array.from(host1.querySelectorAll('.ops-prl-kpi-value')).map((n) => n.textContent.trim());
  assert.deepEqual(insKpiValsBefore, ['Chưa đủ dữ liệu', 'Chưa đủ dữ liệu', 'Chưa đủ dữ liệu', 'Chưa đủ dữ liệu']);
  clean1();
  host1.remove();

  // Step 3: Save rules for NV005 & NV007 (bumps run.version!)
  const r1 = await callApi(payrollApi, 'lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'save_rule', ym: '2027-01', staffId: 'NV005', payType: 'fixed', baseSalaryVnd: 15000000, costCenterOffice: 'HQ', attendanceOffice: 'NONE', participatesInsurance: false
  });
  assert.equal(r1.status, 200);
  const r2 = await callApi(payrollApi, 'lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'save_rule', ym: '2027-01', staffId: 'NV007', payType: 'by_days', baseSalaryVnd: 11500000, costCenterOffice: 'HQ', attendanceOffice: 'VPPT', participatesInsurance: true
  });
  assert.equal(r2.status, 200);

  // Step 4: Save insurance batch (bumps run.version further, e.g. version >= 4 while payrollVersion === 1!)
  const insSave = await callApi(payrollApi, 'lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'save_insurance_batch',
    ym: '2027-01',
    entries: [
      { staffId: 'NV005', participatesInsurance: false },
      { staffId: 'NV007', participatesInsurance: true, employerAmountVnd: 1075000, employeeAmountVnd: 525000, adjustmentAmountVnd: 0 }
    ]
  });
  assert.equal(insSave.status, 200);
  assert.ok(insSave.data.version > 1, `run.version MUST have incremented (>1), got ${insSave.data.version}`);
  assert.equal(insSave.data.payrollVersion, 1);

  // Step 5: Mount UI now that rules + BH are complete -> exact VND shown -> click Chốt bảng lương -> MUST succeed 200 (NO 409!)
  const host2 = doc.createElement('div');
  doc.body.appendChild(host2);
  const clean2 = await payrollView.mountOpsPayrollInsuranceView(host2, { activeDataEnv: 'pilot', actor: lanAnhDoc, client: liveClient }, { initialYm: '2027-01' });
  await tick(60);

  const kpiValsReady = Array.from(host2.querySelectorAll('.ops-prl-kpi-value')).map((n) => n.textContent.trim());
  assert.equal(kpiValsReady.some((v) => v === 'Chưa đủ dữ liệu'), false, `Ready payroll KPIs MUST show VND, got: ${kpiValsReady.join(', ')}`);
  assert.ok(kpiValsReady.every((v) => v.endsWith('đ')), `Ready payroll KPIs MUST end with đ: ${kpiValsReady.join(', ')}`);

  const closeBtn = host2.querySelector('[data-action="close-payroll-run"]');
  assert.ok(closeBtn && !closeBtn.disabled, 'Close payroll button MUST be enabled when rules + BH are complete');
  closeBtn.click();
  await tick(30);

  const confirmBtn = host2.querySelector('[data-action="confirm-close-payroll"]');
  assert.ok(confirmBtn, 'Confirm close modal button MUST open');
  confirmBtn.click();
  await tick(80);

  assert.ok(lastClosePayload, 'closePayrollRun MUST have been called');
  assert.equal(lastClosePayload.expectedVersion, insSave.data.version, 'UI MUST send run.version (NOT stale payrollVersion=1)');

  const runAfterClose = await callApi(payrollApi, 'lananh@timestravel.vn', 'GET', '/api/ops-payroll?action=run&ym=2027-01');
  assert.equal(runAfterClose.status, 200);
  assert.equal(runAfterClose.data.status, 'CLOSED', 'Payroll run MUST now be CLOSED (zero 409 STALE_VERSION)');
  assert.ok(runAfterClose.data.obligations.length >= 2, 'Obligations MUST be created on close');

  // Step 6: Retry close -> 409 ALREADY_CLOSED (no duplicate obligations/DNC)
  const retryClose = await callApi(payrollApi, 'lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'close_payroll_run', ym: '2027-01', expectedVersion: runAfterClose.data.version
  });
  assert.equal(retryClose.status, 409);

  // Step 7: Record payment + reject duplicate bankTxId
  const targetOb = runAfterClose.data.obligations.find((o) => o.staffId === 'NV005' && o.obligationType === 'salary');
  assert.ok(targetOb, 'NV005 salary obligation MUST exist');
  const pay1 = await callApi(payrollApi, 'lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'record_obligation_payment',
    obligationId: targetOb.docId,
    bankTxId: 'VCB-PILOT-E2E-01',
    statementDate: '2027-02-05',
    amountVnd: targetOb.amountVnd
  });
  assert.equal(pay1.status, 200);
  assert.equal(pay1.data.obligation.status, 'PAID');

  const payDup = await callApi(payrollApi, 'lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'record_obligation_payment',
    obligationId: targetOb.docId,
    bankTxId: 'VCB-PILOT-E2E-01',
    statementDate: '2027-02-05',
    amountVnd: 100000
  });
  assert.equal(payDup.status, 409);
  assert.equal(payDup.data.error, 'DUPLICATE_BANK_TX');

  clean2();
  host2.remove();
}));

/* ============================================================================
 * TC04 — Mục 8 Hoa hồng: Single source private > legacy, NV005 1% LN CTY,
 *        PENDING_FORMULA no fallback to ALL, Chinh/Trang simulate === monthly_board
 * ============================================================================ */
test('v6.11.97 [TC04] Mục 8 Hoa hồng: private > legacy dedup, NV005 1% company profit (exceptionCode), PENDING_FORMULA stays pending (no ALL fallback), simulate === monthly_board for Chinh & Trang', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commApi = await importEsm('functions', 'api', 'ops-commissions.js');

  const founderDoc = {
    email: 'founder@timestravel.vn', name: 'Linh Founder', staffId: 'NV001',
    role: 'super_admin', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true, active: true
  };
  const plat = createMockPlatform(edgeAuth, {
    'ops_system_config/global': { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: true } },
    'portal_admins/founder@timestravel.vn': founderDoc,
    'ops_staff_profiles/NV005': { staffId: 'NV005', fullName: 'Nguyễn Thị Lan Anh', email: 'lananh@timestravel.vn', branchCode: 'HQ', staffRole: 'accountant_general', role: 'accountant_general', status: 'ĐANG LÀM' },
    'ops_staff_profiles/NV019': { staffId: 'NV019', fullName: 'Chinh', email: 'chinh@timestravel.vn', branchCode: 'VPĐN', staffRole: 'sales', role: 'sales', status: 'ĐANG LÀM', kpiTargetVnd: 100000000 },
    'ops_staff_profiles/NV021': { staffId: 'NV021', fullName: 'Hoa Hồng Trang', email: 'trang@timestravel.vn', branchCode: 'VPHN', staffRole: 'sales', role: 'sales', status: 'ĐANG LÀM', kpiTargetVnd: 100000000 },
    'ops_staff_profiles/NV099': { staffId: 'NV099', fullName: 'Nhân sự chờ công thức', email: 'pending@timestravel.vn', branchCode: 'VPPT', staffRole: 'sales', role: 'sales', status: 'ĐANG LÀM' },
    // Company net profit prev month confirmed = 200,000,000 -> NV005 1% = 2,000,000
    'ops_commission_policies_private/pilot__company_net_profit__2027-02': {
      docType: 'company_net_profit',
      dataEnv: 'pilot',
      periodKey: '2027-02',
      confirmed: true,
      confirmedCompanyNetProfitPrevMonth: 200000000
    },
    // Shared ALL policy (20%) — MUST NOT leak into NV099 PENDING_FORMULA!
    'ops_commission_policies_private/pilot__ALL__t27_20270101': {
      docType: 'policy', policyId: 'pilot__ALL__t27_20270101', dataEnv: 'pilot',
      staffId: 'ALL', effectiveFrom: '2027-01-01', flatRatePct: 20, kpiGroup: 'NO_KPI',
      source: 'thong_so_hoa_hong_2027_sheet_sync', version: 1
    },
    // Canonical NV005 private policy storing ONLY exceptionCode (not exceptionType) & version: 1
    'ops_commission_policies_private/pilot__NV005__t27_20270101': {
      docType: 'policy', policyId: 'pilot__NV005__t27_20270101', dataEnv: 'pilot',
      staffId: 'NV005', staffName: 'Lan Anh', salesEmail: 'lananh@timestravel.vn',
      effectiveFrom: '2027-01-01', kpiGroup: 'NO_KPI', exceptionCode: 'COMPANY_NET_PROFIT_1PCT',
      retentionEnabled: false, retentionPct: 0,
      source: 'thong_so_hoa_hong_2027_sheet_sync', version: 1
    },
    // Legacy conflicting NV005 doc with HIGHER version=9 -> MUST NEVER shadow private canonical doc!
    'ops_commission_policies/pilot__NV005__v009': {
      docType: 'policy', policyId: 'pilot__NV005__v009', dataEnv: 'pilot',
      staffId: 'NV005', staffName: 'Lan Anh Legacy', salesEmail: 'lananh@timestravel.vn',
      effectiveFrom: '2027-01-01', flatRatePct: 10, kpiGroup: 'NO_KPI', version: 9
    },
    // Chinh (NV019): noPenaltyException=true + kpiGroup=PENALTY_95, KPI=100tr, profit=120tr -> exceeds KPI -> +5% bonus!
    'ops_commission_policies_private/pilot__NV019__t27_20270101': {
      docType: 'policy', policyId: 'pilot__NV019__t27_20270101', dataEnv: 'pilot',
      staffId: 'NV019', staffName: 'Chinh', salesEmail: 'chinh@timestravel.vn',
      effectiveFrom: '2027-01-01', flatRatePct: 20, kpiGroup: 'PENALTY_95', noPenaltyException: true,
      kpiTargetVnd: 100000000, retentionEnabled: false, retentionPct: 0,
      source: 'thong_so_hoa_hong_2027_sheet_sync', version: 1
    },
    // Trang (NV021): HARD_GATE_100, KPI=100tr, profit=80tr -> below 100% hard gate -> 0đ!
    'ops_commission_policies_private/pilot__NV021__t27_20270101': {
      docType: 'policy', policyId: 'pilot__NV021__t27_20270101', dataEnv: 'pilot',
      staffId: 'NV021', staffName: 'Hoa Hồng Trang', salesEmail: 'trang@timestravel.vn',
      effectiveFrom: '2027-01-01', flatRatePct: 20, kpiGroup: 'HARD_GATE_100', noPenaltyException: false,
      kpiTargetVnd: 100000000, retentionEnabled: false, retentionPct: 0,
      source: 'thong_so_hoa_hong_2027_sheet_sync', version: 1
    },
    // NV099: personal PENDING_FORMULA -> MUST stay PENDING_FORMULA, NEVER fall back to ALL!
    'ops_commission_policies_private/pilot__NV099__t27_20270101': {
      docType: 'policy', policyId: 'pilot__NV099__t27_20270101', dataEnv: 'pilot',
      staffId: 'NV099', staffName: 'Nhân sự chờ công thức', salesEmail: 'pending@timestravel.vn',
      effectiveFrom: '2027-01-01', ruleStatus: 'PENDING_FORMULA', policyMissing: true,
      source: 'thong_so_hoa_hong_2027_sheet_sync', version: 1
    },
    // Orders in 2027-02 (fully paid, complete NET)
    'ops_orders/ORD-CHINH-1': {
      orderCode: 'ORD-CHINH-1', dataEnv: 'pilot', status: 'confirmed',
      staffId: 'NV019', salesEmail: 'chinh@timestravel.vn', branch: 'VPĐN',
      bookedDate: '2027-02-05', bookingMonth: '2027-02', checkIn: '2027-02-10', checkOut: '2027-02-12',
      totalReceivable: 220000000, totalPayable: 100000000, totalNet: 100000000, orderProfit: 120000000,
      actualReceived: 220000000, isFullyPaid: true, eligibleDate: '2027-02-06', eligibleMonth: '2027-02'
    },
    'ops_orders/ORD-TRANG-1': {
      orderCode: 'ORD-TRANG-1', dataEnv: 'pilot', status: 'confirmed',
      staffId: 'NV021', salesEmail: 'trang@timestravel.vn', branch: 'VPHN',
      bookedDate: '2027-02-06', bookingMonth: '2027-02', checkIn: '2027-02-10', checkOut: '2027-02-12',
      totalReceivable: 180000000, totalPayable: 100000000, totalNet: 100000000, orderProfit: 80000000,
      actualReceived: 180000000, isFullyPaid: true, eligibleDate: '2027-02-07', eligibleMonth: '2027-02'
    },
    'ops_orders/ORD-PEND-1': {
      orderCode: 'ORD-PEND-1', dataEnv: 'pilot', status: 'confirmed',
      staffId: 'NV099', salesEmail: 'pending@timestravel.vn', branch: 'VPPT',
      bookedDate: '2027-02-08', bookingMonth: '2027-02', checkIn: '2027-02-12', checkOut: '2027-02-14',
      totalReceivable: 50000000, totalPayable: 30000000, totalNet: 30000000, orderProfit: 20000000,
      actualReceived: 50000000, isFullyPaid: true, eligibleDate: '2027-02-09', eligibleMonth: '2027-02'
    }
  });

  const tok = await plat.mintJwt({ email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const prevFetch = globalThis.fetch;
  globalThis.fetch = plat.fetcher;
  try {
    const callComm = async (bodyObj) => {
      const req = new Request('https://ctv.timestravel.vn/api/ops-commissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://ctv.timestravel.vn', Authorization: `Bearer ${tok}` },
        body: JSON.stringify(bodyObj)
      });
      const res = await commApi.onRequestPost({ request: req, env: plat.env, fetcher: plat.fetcher });
      return { status: res.status, data: await res.json() };
    };

    // 1. list_policies: deduplicates NV005 (2027-01-01) so canonical private wins over legacy v9
    const listRes = await callComm({ action: 'list_policies', dataEnv: 'pilot', skipAutoSync: true });
    assert.equal(listRes.status, 200);
    const nv5Policies = listRes.data.policies.filter((p) => p.staffId === 'NV005');
    assert.equal(nv5Policies.length, 1, 'NV005 MUST deduplicate to 1 authoritative policy per (staffId, effectiveFrom)');
    assert.equal(nv5Policies[0].policyId, 'pilot__NV005__t27_20270101', 'Private canonical THONG_SO_HOA_HONG_2027 MUST win over legacy v9');

    // 2. monthly_board: NV005 gets 1% of 200M = 2,000,000; NV099 stays PENDING_FORMULA; Chinh gets +5% exceed-KPI bonus; Trang gets 0 (hard gate)
    const boardRes = await callComm({ action: 'monthly_board', dataEnv: 'pilot', ym: '2027-02', skipAutoSync: true });
    assert.equal(boardRes.status, 200);
    const byStaff = new Map(boardRes.data.rows.map((r) => [r.staffId, r]));

    const rowNv5 = byStaff.get('NV005');
    assert.ok(rowNv5, 'NV005 Lan Anh MUST appear on monthly_board');
    assert.equal(rowNv5.netPayableThisPeriodVnd ?? rowNv5.netPayout, 2000000, 'NV005 MUST receive 1% of 200,000,000 = 2,000,000đ');

    const rowPend = byStaff.get('NV099');
    assert.ok(rowPend, 'NV099 MUST appear on monthly_board');
    assert.equal(rowPend.statusCode, 'PENDING_FORMULA', 'Personal PENDING_FORMULA MUST NEVER fall back to ALL');

    const rowChinhBoard = byStaff.get('NV019');
    const rowTrangBoard = byStaff.get('NV021');
    assert.ok(rowChinhBoard && rowTrangBoard);
    // Chinh: 120M profit, KPI 100M, base 20% = 24M + 5% exceed-KPI bonus -> strictly > 24M!
    const chinhBoardAmt = rowChinhBoard.netPayableThisPeriodVnd ?? rowChinhBoard.grossCommissionVnd;
    assert.ok(chinhBoardAmt > 24000000, `Chinh with noPenaltyException=true MUST still receive exceed-KPI reward (>24,000,000), got ${chinhBoardAmt}`);
    assert.equal(rowTrangBoard.netPayableThisPeriodVnd ?? rowTrangBoard.grossCommissionVnd, 0, 'Trang below 100% HARD_GATE_100 MUST get 0đ');

    // 3. simulate_commission_2027 with the EXACT SAME rules & orders -> 100% consistent with monthly_board!
    const simRes = await callComm({
      action: 'simulate_commission_2027',
      dataEnv: 'pilot',
      mode: 'simulation',
      payoutPeriod: '2027-02',
      confirmedCompanyNetProfitPrevMonth: 200000000,
      companyNetProfitPrevMonthConfirmed: true,
      rules: [
        { staffId: 'NV005', staffName: 'Lan Anh', effectiveFrom: '2027-01-01', kpiGroup: 'NO_KPI', exceptionCode: 'COMPANY_NET_PROFIT_1PCT', retentionEnabled: false, retentionPct: 0 },
        { staffId: 'NV019', staffName: 'Chinh', effectiveFrom: '2027-01-01', flatRatePct: 20, kpiGroup: 'PENALTY_95', noPenaltyException: true, kpiTargetVnd: 100000000, retentionEnabled: false, retentionPct: 0 },
        { staffId: 'NV021', staffName: 'Hoa Hồng Trang', effectiveFrom: '2027-01-01', flatRatePct: 20, kpiGroup: 'HARD_GATE_100', noPenaltyException: false, kpiTargetVnd: 100000000, retentionEnabled: false, retentionPct: 0 }
      ],
      orders: [
        { orderCode: 'ORD-CHINH-1', staffId: 'NV019', branch: 'VPĐN', bookingDate: '2027-02-05', bookingMonth: '2027-02', eligibleDate: '2027-02-06', eligibleMonth: '2027-02', totalReceivable: 220000000, totalNet: 100000000, isFullyPaid: true },
        { orderCode: 'ORD-TRANG-1', staffId: 'NV021', branch: 'VPHN', bookingDate: '2027-02-06', bookingMonth: '2027-02', eligibleDate: '2027-02-07', eligibleMonth: '2027-02', totalReceivable: 180000000, totalNet: 100000000, isFullyPaid: true }
      ]
    });
    assert.equal(simRes.status, 200);
    const simByStaff = new Map(simRes.data.rows.map((r) => [r.staffId, r]));
    const chinhSimAmt = simByStaff.get('NV019')?.netPayableThisPeriodVnd ?? simByStaff.get('NV019')?.grossCommissionVnd;
    const trangSimAmt = simByStaff.get('NV021')?.netPayableThisPeriodVnd ?? simByStaff.get('NV021')?.grossCommissionVnd;
    const nv5SimAmt = simByStaff.get('NV005')?.netPayableThisPeriodVnd ?? simByStaff.get('NV005')?.grossCommissionVnd;

    assert.equal(chinhSimAmt, chinhBoardAmt, `Chinh simulate (${chinhSimAmt}) MUST equal monthly_board (${chinhBoardAmt})`);
    assert.equal(trangSimAmt, rowTrangBoard.netPayableThisPeriodVnd ?? rowTrangBoard.grossCommissionVnd, 'Trang simulate MUST equal monthly_board');
    assert.equal(nv5SimAmt, 2000000, 'NV005 simulate MUST equal 2,000,000đ');
  } finally {
    globalThis.fetch = prevFetch;
  }
});
