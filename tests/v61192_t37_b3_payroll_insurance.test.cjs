/**
 * v6.11.92 (The 37 - Dot 3/4 `b3` KT37.03B): Comprehensive Integration & Regression Suite
 * Covers ALL 13 locked decisions (1A..13A) + Q5=A + Q6=A + Q7=A + IMG_40..46:
 *   - Pure core calculation engine (`functions/_lib/opsPayrollCore.js`)
 *   - Authenticated edge API (`functions/api/ops-payroll.js`) via RS256 JWT + in-memory Firestore mock
 *   - 7-group Unified Summary Report integration (`functions/api/ops-reports.js`)
 *   - Disbursement proposal & voucher lock (`functions/api/ops-vouchers.js`)
 *   - Real OOXML `.xlsx` PKZIP export (`src/utils/OpsXlsxBuilder.js`)
 *   - `my-payslip` RBAC route guard (`src/views/ops/OpsWorkspaceApp.js`)
 *   - Happy DOM UI smoke (`src/views/ops/OpsPayrollInsuranceView.js`)
 *   - Zero Unicode emoji & zero external CDN hygiene gate across all 10 Batch 3 files
 *
 * Zero external network calls.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const REPO_ROOT = path.resolve(__dirname, '..');

async function importEsm(...relParts) {
  return import(pathToFileURL(path.join(REPO_ROOT, ...relParts)).href);
}

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const BATCH_3_FILES = [
  'functions/_lib/opsPayrollCore.js',
  'functions/api/ops-payroll.js',
  'src/utils/OpsClient.js',
  'functions/api/ops-reports.js',
  'functions/api/ops-vouchers.js',
  'src/views/ops/OpsPayrollInsuranceView.js',
  'assets/ops-payroll.css',
  'src/views/ops/OpsFinanceHubView.js',
  'src/views/ops/OpsCommissionView.js',
  'src/views/ops/OpsWorkspaceApp.js'
];

const STRICT_EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

/* ============================================================================
 * Minimal In-Memory Firestore REST Mock (RS256 JWT + batchGet + tx + list)
 * ============================================================================ */
function decodeFsValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('arrayValue' in val) return (val.arrayValue?.values || []).map(decodeFsValue);
  if ('mapValue' in val) {
    const out = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields || {})) {
      out[k] = decodeFsValue(v);
    }
    return out;
  }
  return null;
}

const SHARED_RSA_KEYS = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SHARED_RSA_KID = `kid-t37-b3-shared`;
const SHARED_RSA_PEM = SHARED_RSA_KEYS.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SHARED_RSA_PUB_JWK = { ...SHARED_RSA_KEYS.publicKey.export({ format: 'jwk' }), kid: SHARED_RSA_KID, alg: 'RS256', use: 'sig' };

function createMockFirestoreEnv(edgeAuth, initialDocs = {}) {
  const projectId = 'timestravelctv';
  const basePrefix = `projects/${projectId}/databases/(default)/documents`;
  const kid = SHARED_RSA_KID;
  const pem = SHARED_RSA_PEM;
  const pubJwk = SHARED_RSA_PUB_JWK;
  const store = new Map();
  let failHook = null;
  let txSeq = 1;

  function put(col, id, obj) {
    store.set(`${col}/${id}`, structuredClone(obj));
  }
  function get(col, id) {
    return store.has(`${col}/${id}`) ? structuredClone(store.get(`${col}/${id}`)) : null;
  }
  function listCol(col) {
    const out = [];
    for (const [k, v] of store.entries()) {
      if (k.startsWith(`${col}/`)) {
        out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
      }
    }
    return out;
  }
  for (const [k, v] of Object.entries(initialDocs)) {
    store.set(k, structuredClone(v));
  }

  function makeJsonRes(body, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  function extractColId(docName) {
    const idx = docName.indexOf('/documents/');
    const rel = idx >= 0 ? docName.slice(idx + '/documents/'.length) : docName;
    const parts = rel.split('/');
    return { col: parts[0], id: parts.slice(1).join('/') };
  }

  function makeFsDoc(col, id, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `${basePrefix}/${col}/${id}`,
      fields,
      createTime: '2027-01-01T00:00:00Z',
      updateTime: '2027-01-01T00:00:00Z'
    };
  }

  const fetcher = async (urlRaw, init = {}) => {
    const url = String(urlRaw || '');
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return makeJsonRes({ access_token: 'mock-sa-token', expires_in: 3600 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return makeJsonRes({ keys: [pubJwk] });
    }
    if (typeof failHook === 'function') {
      const injected = failHook(url, method, init);
      if (injected) return injected;
    }
    if (url.endsWith(':beginTransaction')) {
      return makeJsonRes({ transaction: `mock-tx-${txSeq++}` });
    }
    if (url.endsWith(':rollback')) {
      return makeJsonRes({});
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of body.writes || []) {
        if (w.update?.name) {
          const { col, id } = extractColId(w.update.name);
          const decoded = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length) {
            const existing = store.get(`${col}/${id}`) || {};
            for (const fp of w.updateMask.fieldPaths) {
              existing[fp] = decoded[fp];
            }
            store.set(`${col}/${id}`, existing);
          } else {
            store.set(`${col}/${id}`, decoded);
          }
        } else if (w.delete) {
          const { col, id } = extractColId(w.delete);
          store.delete(`${col}/${id}`);
        }
      }
      return makeJsonRes({
        writeResults: (body.writes || []).map(() => ({ updateTime: new Date().toISOString() }))
      });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = [];
      for (const name of body.documents || []) {
        const { col, id } = extractColId(name);
        if (store.has(`${col}/${id}`)) {
          out.push({ found: makeFsDoc(col, id, store.get(`${col}/${id}`)) });
        } else {
          out.push({ missing: name });
        }
      }
      return makeJsonRes(out);
    }
    if (url.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const col = body.structuredQuery?.from?.[0]?.collectionId || '';
      const f = body.structuredQuery?.where?.fieldFilter;
      const docs = [];
      for (const [k, obj] of store.entries()) {
        if (!k.startsWith(`${col}/`)) continue;
        const id = k.slice(col.length + 1);
        if (f && f.op === 'EQUAL') {
          if (obj[f.field.fieldPath] !== decodeFsValue(f.value)) continue;
        } else if (f && f.op === 'IN') {
          const expects = decodeFsValue(f.value) || [];
          if (!expects.includes(obj[f.field.fieldPath])) continue;
        }
        docs.push({ document: makeFsDoc(col, id, obj) });
      }
      return makeJsonRes(docs);
    }

    const idx = url.indexOf('/documents/');
    if (idx >= 0) {
      const after = url.slice(idx + '/documents/'.length).split('?')[0];
      const parts = after.split('/').filter(Boolean);
      if (parts.length === 1 && method === 'GET') {
        const col = parts[0];
        const documents = [];
        for (const [k, obj] of store.entries()) {
          if (!k.startsWith(`${col}/`)) continue;
          const id = k.slice(col.length + 1);
          documents.push(makeFsDoc(col, id, obj));
        }
        return makeJsonRes({ documents });
      }
      if (parts.length >= 2) {
        const col = parts[0];
        const id = decodeURIComponent(parts.slice(1).join('/'));
        if (method === 'GET') {
          if (!store.has(`${col}/${id}`)) {
            return makeJsonRes({ error: { status: 'NOT_FOUND' } }, 404);
          }
          return makeJsonRes(makeFsDoc(col, id, store.get(`${col}/${id}`)));
        }
        if (method === 'PATCH') {
          const body = JSON.parse(init.body || '{}');
          const decoded = edgeAuth.parseFirestoreDoc(body) || {};
          store.set(`${col}/${id}`, { ...(store.get(`${col}/${id}`) || {}), ...decoded });
          return makeJsonRes(makeFsDoc(col, id, store.get(`${col}/${id}`)));
        }
      }
    }
    return makeJsonRes({ error: `UNMOCKED_URL ${method} ${url}` }, 500);
  };

  async function mintJwt({ uid, email, role = 'sales', isSuperAdmin = false }) {
    const iat = Math.floor(Date.now() / 1000) - 5;
    return edgeAuth.signRs256Jwt(
      {
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        sub: uid || `uid_${email.replace(/[^a-z0-9]/gi, '_')}`,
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

  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FB_PROJECT_ID: projectId,
    FB_SA_CLIENT_EMAIL: 'mock-sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  return {
    env,
    store,
    put,
    get,
    listCol,
    fetcher,
    mintJwt,
    setFailureHook: (fn) => { failHook = fn; }
  };
}

function makeStaffDoc(overrides = {}) {
  return {
    active: true,
    status: 'ĐANG LÀM',
    staffId: 'NV099',
    name: 'Test User',
    email: 'test@timestravel.vn',
    role: 'sales',
    staffRole: 'sales',
    branchCode: 'VPHN',
    branch: 'Hà Nội',
    isSuperAdmin: false,
    rbacSource: 'phan_quyen_75col_a_bw',
    attendanceOffice: 'VPHN',
    costCenterOffice: 'VPHN',
    canViewCompanyPayroll: false,
    canManagePayrollRules: false,
    canDraftPayroll: false,
    canClosePayroll: false,
    canViewPersonalPayslip: true,
    canViewOwnPayslip: true,
    permissions: {
      col_CH: false,
      col_CI: false,
      col_CJ: false,
      col_CK: false,
      col_CL: true
    },
    ...overrides
  };
}

function extractZipEntries(uint8) {
  const buf = Buffer.from(uint8);
  const out = {};
  let off = 0;
  while (off + 30 <= buf.length) {
    if (buf.readUInt32LE(off) !== 0x04034b50) break;
    const compMethod = buf.readUInt16LE(off + 8);
    const compSize = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const name = buf.toString('utf8', off + 30, off + 30 + nameLen);
    const dataStart = off + 30 + nameLen + extraLen;
    if (compMethod === 0) {
      out[name] = buf.toString('utf8', dataStart, dataStart + compSize);
    } else {
      out[name] = buf.subarray(dataStart, dataStart + compSize);
    }
    off = dataStart + compSize;
  }
  return out;
}

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'navigator', 'Event', 'Node',
      'HTMLElement', 'Element', 'MouseEvent', 'KeyboardEvent',
      'CustomEvent', 'sessionStorage', 'localStorage', 'Blob', 'URL'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (k === 'window' || k === 'document') continue;
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

function makeMockUiClient(core, {
  dataEnv = 'pilot',
  livePaused = false,
  permissions = { CH: true, CI: true, CJ: true, CK: true, CL: true },
  includeUnenteredIns = false,
  runStatus = 'DRAFT'
} = {}) {
  const ds = core.buildPilotPayrollDemoDataset({ ym: '2027-01', dataEnv });
  const lines = structuredClone(ds.run.lines);
  const rulesRows = ds.rules.map((r) => ({
    staffId: r.staffId,
    name: r.name,
    role: r.role,
    attendanceOffice: r.attendanceOffice,
    costCenterOffice: r.costCenterOffice,
    ruleStatus: 'READY',
    rule: r,
    validationErrors: [],
    validationWarnings: [],
    history: [],
    version: 1
  }));
  const insRows = ds.run.lines.map((l, idx) => ({
    staffId: l.staffId,
    name: l.name,
    role: l.role,
    attendanceOffice: l.attendanceOffice,
    costCenterOffice: l.costCenterOffice,
    participatesInsurance: idx === 0 && includeUnenteredIns ? true : l.participatesInsurance,
    employerPaysEmployeeShare: l.employerPaysEmployeeShare,
    insuranceStatus: idx === 0 && includeUnenteredIns ? 'UNENTERED' : l.insuranceStatus,
    employerAmountVnd: idx === 0 && includeUnenteredIns ? null : l.employerInsuranceVnd,
    employeeAmountVnd: idx === 0 && includeUnenteredIns ? null : l.employeeInsuranceRawVnd,
    adjustmentAmountVnd: 0,
    employerAdjustmentVnd: 0,
    employeeInsuranceK: idx === 0 && includeUnenteredIns ? null : l.employeeInsuranceK,
    companyInsuranceExpenseVnd: idx === 0 && includeUnenteredIns ? null : l.companyInsuranceExpenseVnd,
    agencyInsurancePayableVnd: idx === 0 && includeUnenteredIns ? null : l.agencyInsurancePayableVnd,
    note: ''
  }));

  const availableTabs = [];
  if (permissions.CH || permissions.CI || permissions.CJ || permissions.CK) {
    availableTabs.push('payroll', 'insurance', 'rules');
  }
  if (permissions.CL) availableTabs.push('my_payslip');

  return {
    getPayrollBootstrap: async () => ({
      ok: true,
      dataEnv,
      ym: '2027-01',
      payrollEnabledEffective: !livePaused,
      payrollEnabledLive: !livePaused,
      message: livePaused ? 'Phân hệ Lương & Bảo hiểm đang tạm khóa trên Live.' : '',
      permissions: {
        canViewCompanyPayroll: permissions.CH,
        canManagePayrollRules: permissions.CI,
        canDraftPayroll: permissions.CJ,
        canClosePayroll: permissions.CK,
        canViewPersonalPayslip: permissions.CL,
        ...permissions
      },
      availableTabs: livePaused ? [] : availableTabs,
      tabs: livePaused ? [] : availableTabs,
      attendanceLocked: true,
      runStatus,
      payrollVersion: 1,
      missingRuleCount: 0,
      unenteredInsuranceCount: includeUnenteredIns ? 1 : 0
    }),
    getPayrollRun: async () => ({
      ok: true,
      dataEnv,
      ym: '2027-01',
      status: runStatus,
      payrollVersion: 1,
      version: 1,
      frozen: runStatus === 'CLOSED',
      attendanceLocked: true,
      isTestSample: dataEnv === 'pilot',
      lines,
      totalLinesCount: lines.length,
      summary: ds.summary,
      filteredSummary: ds.summary,
      blockers: []
    }),
    getPayrollObligations: async () => ({ ok: true, obligations: [], totals: { totalAmountVnd: 0 } }),
    getPayrollInsurance: async () => ({
      ok: true,
      dataEnv,
      ym: '2027-01',
      rows: insRows,
      agencyPaidTotalVnd: 0,
      agencyObligationStatus: 'NOT_CREATED'
    }),
    getPayrollRules: async () => ({
      ok: true,
      dataEnv,
      ym: '2027-01',
      rows: rulesRows,
      counts: { total: rulesRows.length, ready: rulesRows.length, missing: 0, invalidSegments: 0 }
    }),
    getMyPayslip: async () => ({
      ok: true,
      dataEnv,
      ym: '2027-01',
      available: runStatus === 'CLOSED',
      status: runStatus === 'CLOSED' ? 'CLOSED' : 'NOT_CLOSED',
      payslip: runStatus === 'CLOSED' ? ds.run.lines[0] : null,
      message: 'Kỳ lương này chưa được chốt / chưa công bố phiếu lương cá nhân.'
    }),
    exportPayrollWorkbook: async () => ({
      ok: true,
      ...core.buildPayrollExcelWorkbookSpec({ run: ds.run, insuranceRows: insRows, ym: '2027-01' })
    })
  };
}

/* ============================================================================
 * 1. PURE CORE: IMG_46, 2B, 3A, 4A, 5A+10A, 6B, 11A, Q5=A, 12A, 13A
 * ============================================================================ */
test('T37-B3 [TC01] Pure Core: exact IMG_46 totals, zero double-counting & 4-unit cost sum === TOTAL', async () => {
  const core = await importEsm('functions', '_lib', 'opsPayrollCore.js');
  const ds = core.buildPilotPayrollDemoDataset({ ym: '2027-01', dataEnv: 'pilot' });
  const t = ds.summary.totals;

  assert.equal(t.grossSalaryVnd, 16673913);
  assert.equal(t.employeeInsuranceVnd, 1260000);
  assert.equal(t.netPayVnd, 15413913);
  assert.equal(t.companyInsuranceExpenseVnd, 2580000);
  assert.equal(t.agencyInsurancePayableVnd, 3840000);
  assert.equal(t.totalCompanyCostVnd, 19253913);
  assert.equal(t.grossSalaryVnd - t.employeeInsuranceVnd, t.netPayVnd);
  assert.equal(t.grossSalaryVnd + t.companyInsuranceExpenseVnd, t.totalCompanyCostVnd);

  // Verify IMG_46 5 reconciliation rows
  assert.equal(ds.summary.reconciliationRows.length, 5);
  assert.equal(ds.summary.reconciliationRows[0].amountVnd, 16673913);
  assert.equal(ds.summary.reconciliationRows[1].amountVnd, 2580000);
  assert.equal(ds.summary.reconciliationRows[2].amountVnd, 15413913);
  assert.equal(ds.summary.reconciliationRows[3].amountVnd, 3840000);
  assert.equal(ds.summary.reconciliationRows[4].amountVnd, 19253913);

  // 3A: 4-unit sum (VPPT + VPĐN + VPHN + HQ) strictly equals TOTAL
  const bu = ds.summary.byCostUnit;
  for (const field of ['grossSalaryVnd', 'employeeInsuranceVnd', 'companyInsuranceExpenseVnd', 'agencyInsurancePayableVnd', 'netPayVnd', 'totalCompanyCostVnd']) {
    const sum4 = bu.VPPT[field] + bu['VPĐN'][field] + bu.VPHN[field] + bu.HQ[field];
    assert.equal(sum4, bu.TOTAL[field], `4-unit sum mismatch for ${field}`);
  }

  // 3A: NV007 & NV009 keep attendanceOffice='VPPT' while costCenterOffice='HQ'
  for (const sid of ['NV007', 'NV009']) {
    const line = core.computePayrollLine({
      attendanceSnap: { staffId: sid, name: sid, attendanceOffice: 'VPPT', costCenterOffice: 'HQ', paidDays: 23, standardDays: 23 },
      staffProfile: { staffId: sid, attendanceOffice: 'VPPT', costCenterOffice: 'HQ' },
      ruleDoc: { staffId: sid, payType: 'by_days', baseSalaryVnd: 10000000, costCenterOffice: 'HQ', participatesInsurance: false, active: true },
      insuranceEntry: { participatesInsurance: false },
      ym: '2027-01'
    });
    assert.equal(line.attendanceOffice, 'VPPT', `${sid} must preserve attendanceOffice=VPPT`);
    assert.equal(line.costCenterOffice, 'HQ', `${sid} must keep costCenterOffice=HQ`);
  }
});

test('T37-B3 [TC02] Pure Core: 2B fixed HQ, 4A OT day types, 5A+10A allowances, 6B manual BH, 11A split, Q5=A & 12A PIT', async () => {
  const core = await importEsm('functions', '_lib', 'opsPayrollCore.js');

  // 2B: CG='NONE' fixed-salary HQ staff never forces F > 0 and supports manual netPayOverride
  // Note: computePayrollLine reads monthlyInput.netPayOverride directly (API also normalizes fixedNetPayOverride -> netPayOverride).
  const fixedHq = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV002', name: 'CEO', attendanceOffice: 'NONE', costCenterOffice: 'HQ', paidDays: 0, standardDays: 0 },
    ruleDoc: { staffId: 'NV002', payType: 'fixed', baseSalaryVnd: 25000000, costCenterOffice: 'HQ', participatesInsurance: false, active: true },
    insuranceEntry: { participatesInsurance: false },
    monthlyInput: { netPayOverride: 24000000 },
    ym: '2027-01'
  });
  assert.equal(fixedHq.ruleStatus, 'READY');
  assert.equal(fixedHq.netPayM, 24000000);
  assert.equal(fixedHq.costCenterOffice, 'HQ');

  // 4A: OT multipliers, MISSING_OT_RULE when missing rule/dayType, BELOW_LEGAL_MIN_OT_RATE warning
  const missingOt = core.computeOvertimePayForLine({
    overtimeDays: 1,
    overtimeByDayType: null,
    daySalaryBase: 400000,
    rule: { overtimeRates: {} }
  });
  assert.equal(missingOt.status, 'MISSING_OT_RULE');
  assert.equal(missingOt.overtimePayVnd, null);

  const missingDayType = core.computeOvertimePayForLine({
    overtimeDays: 1,
    overtimeByDayType: { holiday: 1 },
    daySalaryBase: 400000,
    rule: { overtimeRates: { normal_day: 1.5 } }
  });
  assert.equal(missingDayType.status, 'MISSING_OT_RULE');
  assert.equal(missingDayType.overtimePayVnd, null);

  const okOt = core.computeOvertimePayForLine({
    overtimeDays: 2.5,
    overtimeByDayType: { normal_day: 0.5, weekly_off: 0.5, holiday: 0.5, comp_workday: 1.0 },
    daySalaryBase: 400000,
    rule: { overtimeRates: { normal_day: 1.5, weekly_off: 2.0, holiday: 3.0, comp_workday: 1.0 } }
  });
  assert.equal(okOt.status, 'OK');
  // 400,000 * (0.5*1.5 + 0.5*2.0 + 0.5*3.0 + 1.0*1.0) = 400,000 * 4.25 = 1,700,000
  assert.equal(okOt.overtimePayVnd, 1700000);

  const belowMin = core.validateOvertimeRates({ normal_day: 1.2, weekly_off: 1.5, holiday: 2.0, comp_workday: 1.0 });
  const warnCodes = belowMin.warnings.map((w) => w.code);
  assert.ok(warnCodes.includes('BELOW_LEGAL_MIN_OT_RATE'), 'Must warn BELOW_LEGAL_MIN_OT_RATE without auto-bumping');
  assert.equal(belowMin.rates.normal_day, 1.2, 'Must preserve configured multiplier');

  // 5A + 10A: Fixed vs pro-rated allowances + monthly additions excluding commission & marketing
  const allowLine = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV050', name: 'NV Allowances', attendanceOffice: 'VPPT', costCenterOffice: 'VPPT', paidDays: 10, standardDays: 20 },
    ruleDoc: {
      staffId: 'NV050',
      payType: 'by_days',
      baseSalaryVnd: 10000000,
      costCenterOffice: 'VPPT',
      participatesInsurance: false,
      allowances: [
        { id: 'a1', name: 'Trách nhiệm', amountVnd: 1000000, mode: 'fixed', effectiveFrom: '2027-01-01' },
        { id: 'a2', name: 'Ăn trưa', amountVnd: 1000000, mode: 'pro_rated', effectiveFrom: '2027-01-01' }
      ],
      active: true
    },
    monthlyInput: {
      monthlyAdditions: [
        { id: 'm1', name: 'Thưởng nóng nội bộ', category: 'bonus', amountVnd: 300000 },
        { id: 'm2', name: 'Hoa hồng bán hàng', category: 'commission', amountVnd: 9999999 },
        { id: 'm3', name: 'Chi phí Marketing', category: 'marketing', amountVnd: 5555555 }
      ]
    },
    insuranceEntry: { participatesInsurance: false },
    ym: '2027-01'
  });
  // H = 10M * 10/20 = 5,000,000; I = 1,000,000 (fixed) + 500,000 (pro-rated) + 300,000 (excl comm & mkt) = 1,800,000
  assert.equal(allowLine.timeSalaryH, 5000000);
  assert.equal(allowLine.allowancesI, 1800000);
  assert.equal(allowLine.grossSalaryJ, 6800000);

  // 6B: Strict manual BH (null stays UNENTERED; employerPaysEmployeeShare=true deducts 0 from employee)
  const uninsLine = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV051', name: 'Unentered BH', attendanceOffice: 'VPPT', costCenterOffice: 'VPPT', paidDays: 23, standardDays: 23 },
    ruleDoc: { staffId: 'NV051', payType: 'by_days', baseSalaryVnd: 10000000, participatesInsurance: true, active: true },
    insuranceEntry: { participatesInsurance: true, employeeAmountVnd: null, employerAmountVnd: null },
    ym: '2027-01'
  });
  assert.equal(uninsLine.insuranceStatus, 'UNENTERED');
  assert.equal(uninsLine.employeeInsuranceK, null);
  assert.equal(uninsLine.employerInsuranceVnd, null);

  const dnPaysLine = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV052', name: 'DN Pays BH', attendanceOffice: 'VPHN', costCenterOffice: 'HQ', paidDays: 23, standardDays: 23 },
    ruleDoc: { staffId: 'NV052', payType: 'by_days', baseSalaryVnd: 10000000, costCenterOffice: 'HQ', participatesInsurance: true, employerPaysEmployeeShare: true, active: true },
    insuranceEntry: { participatesInsurance: true, employerPaysEmployeeShare: true, employeeAmountVnd: 1050000, employerAmountVnd: 2150000 },
    ym: '2027-01'
  });
  assert.equal(dnPaysLine.employeeInsuranceK, 0, 'DN pays employee share -> K=0');
  assert.equal(dnPaysLine.companyInsuranceExpenseVnd, 3200000, 'Company pays 2,150,000 + 1,050,000 = 3,200,000');
  assert.equal(dnPaysLine.agencyInsurancePayableVnd, 3200000);
  assert.equal(dnPaysLine.netPayM, 10000000);

  // 11A: Mid-month split divides by fullMonthStdDays (23) with SINGLE final Math.round()
  const splitLine = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV053', name: 'Split Single Round', attendanceOffice: 'VPPT', costCenterOffice: 'VPPT', paidDays: 2, standardDays: 23 },
    ruleDoc: {
      staffId: 'NV053',
      payType: 'by_days',
      costCenterOffice: 'VPPT',
      participatesInsurance: false,
      segments: [
        { id: 's1', effectiveFrom: '2027-01-01', effectiveTo: '2027-01-15', baseSalaryVnd: 2309.2, probationRate: 1 },
        { id: 's2', effectiveFrom: '2027-01-16', effectiveTo: '2027-01-31', baseSalaryVnd: 2309.2, probationRate: 1 }
      ],
      active: true
    },
    monthlyInput: { segmentDaysByIndex: [1, 1] },
    insuranceEntry: { participatesInsurance: false },
    ym: '2027-01'
  });
  // Per segment unrounded: 100.4 + 100.4 = 200.8 -> single round = 201 (double-round would give 200!)
  assert.equal(splitLine.timeSalaryH, 201, '11A must divide by fullMonthStdDays and round ONCE at the end');

  // Q5=A: E > F computes G/F*E and emits OVER_STANDARD_DAYS warning
  const overLine = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV054', name: 'Over Std', attendanceOffice: 'VPĐN', costCenterOffice: 'VPĐN', paidDays: 25, standardDays: 23 },
    ruleDoc: { staffId: 'NV054', payType: 'by_days', baseSalaryVnd: 9200000, costCenterOffice: 'VPĐN', participatesInsurance: false, active: true },
    insuranceEntry: { participatesInsurance: false },
    ym: '2027-01'
  });
  assert.equal(overLine.timeSalaryH, 10000000, '9,200,000 / 23 * 25 = 10,000,000');
  assert.ok(overLine.warnings.some((w) => (typeof w === 'object' ? w.code : w) === 'OVER_STANDARD_DAYS'));

  // 12A: Manual PIT tax & other deductions subtracted in L (zero auto tax brackets)
  const pitLine = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV055', name: 'Manual PIT', attendanceOffice: 'VPPT', costCenterOffice: 'VPPT', paidDays: 23, standardDays: 23 },
    ruleDoc: { staffId: 'NV055', payType: 'by_days', baseSalaryVnd: 30000000, costCenterOffice: 'VPPT', participatesInsurance: false, active: true },
    monthlyInput: { pitTaxVnd: 1250000, otherExtraDeductionsVnd: 250000 },
    insuranceEntry: { participatesInsurance: false },
    ym: '2027-01'
  });
  assert.equal(pitLine.pitTaxVnd, 1250000);
  assert.equal(pitLine.otherDeductionsL, 1500000);
  assert.equal(pitLine.netPayM, 28500000);
});

/* ============================================================================
 * 2. AUTHENTICATED EDGE API: 1A, 6B, 7B, 8A, 13A, LIVE GATE & SEED PILOT
 * ============================================================================ */
test('T37-B3 [TC03] Authenticated API: Live safety gate, 1A history[], 6B blocker, 7B CK-only close, 8A my_payslip & 13A payments', async () => {
  const opsPayroll = await importEsm('functions', 'api', 'ops-payroll.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const core = await importEsm('functions', '_lib', 'opsPayrollCore.js');
  const C = opsSchema.OPS_COLLECTIONS;

  const mock = createMockFirestoreEnv(edgeAuth);
  // Start on Live with payrollEnabledLive: false
  mock.put(C.SYSTEM_CONFIG, 'default', { activeDataEnv: 'live', payrollEnabledLive: false });

  const staff = [
    { staffId: 'NV001', name: 'Founder', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true, branchCode: 'HQ', attendanceOffice: 'NONE', costCenterOffice: 'HQ', canViewCompanyPayroll: true, canManagePayrollRules: false, canDraftPayroll: false, canClosePayroll: false, canViewPersonalPayslip: true, permissions: { col_CH: true, col_CI: false, col_CJ: false, col_CK: false, col_CL: true } },
    { staffId: 'NV002', name: 'CEO', email: 'ceo@timestravel.vn', role: 'ceo', branchCode: 'HQ', attendanceOffice: 'NONE', costCenterOffice: 'HQ', canViewCompanyPayroll: false, canManagePayrollRules: false, canDraftPayroll: false, canClosePayroll: false, canViewPersonalPayslip: true, permissions: { col_CH: false, col_CI: false, col_CJ: false, col_CK: false, col_CL: true } },
    { staffId: 'NV005', name: 'Lan Anh', email: 'lananh@timestravel.vn', role: 'accountant_general', branchCode: 'HQ', attendanceOffice: 'NONE', costCenterOffice: 'HQ', canViewCompanyPayroll: true, canManagePayrollRules: true, canDraftPayroll: true, canClosePayroll: true, canViewPersonalPayslip: true, permissions: { col_CH: true, col_CI: true, col_CJ: true, col_CK: true, col_CL: true } },
    { staffId: 'NV006', name: 'Thuế Thơm', email: 'thue@timestravel.vn', role: 'accountant_tax', accountingSubrole: 'accountant_tax', branchCode: 'HQ', attendanceOffice: 'NONE', costCenterOffice: 'HQ', canViewCompanyPayroll: false, canManagePayrollRules: false, canDraftPayroll: false, canClosePayroll: false, canViewPersonalPayslip: true, permissions: { col_CH: false, col_CI: false, col_CJ: false, col_CK: false, col_CL: true } },
    { staffId: 'NV007', name: 'Phương Linh', email: 'ados@timestravel.vn', role: 'accountant_payment', branchCode: 'HQ', attendanceOffice: 'VPPT', costCenterOffice: 'HQ', canViewCompanyPayroll: false, canManagePayrollRules: false, canDraftPayroll: false, canClosePayroll: false, canViewPersonalPayslip: true, permissions: { col_CH: false, col_CI: false, col_CJ: false, col_CK: false, col_CL: true } }
  ];
  for (const s of staff) {
    mock.put(C.STAFF_PROFILES, `live__${s.staffId}`, makeStaffDoc({ ...s, dataEnv: 'live' }));
    mock.put(C.STAFF_PROFILES, `pilot__${s.staffId}`, makeStaffDoc({ ...s, dataEnv: 'pilot' }));
    mock.put('portal_admins', s.email, makeStaffDoc({ ...s, dataEnv: 'pilot' }));
  }

  const jwtCache = new Map();
  async function tokenFor(email) {
    if (!jwtCache.has(email)) {
      const s = staff.find((x) => x.email === email);
      jwtCache.set(email, await mock.mintJwt({ email, role: s.role, isSuperAdmin: Boolean(s.isSuperAdmin) }));
    }
    return jwtCache.get(email);
  }
  async function reqAs(email, method, pathAndQuery, body = null) {
    const headers = new Headers({ Origin: 'https://ctv.timestravel.vn' });
    if (email) headers.set('Authorization', `Bearer ${await tokenFor(email)}`);
    if (body !== null) headers.set('Content-Type', 'application/json');
    const req = new Request(`https://ctv.timestravel.vn${pathAndQuery}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined
    });
    const ctx = { request: req, env: mock.env, fetcher: mock.fetcher };
    const res = method === 'GET' ? await opsPayroll.onRequestGet(ctx) : await opsPayroll.onRequestPost(ctx);
    return { status: res.status, json: await res.json() };
  }

  // Live safety gate: bootstrap -> 200 paused, everything else -> 403 LIVE_PAUSED
  const liveBoot = await reqAs('lananh@timestravel.vn', 'GET', '/api/ops-payroll?action=bootstrap&ym=2027-01');
  assert.equal(liveBoot.status, 200);
  assert.equal(liveBoot.json.payrollEnabledEffective, false);
  assert.deepEqual(liveBoot.json.tabs, []);

  for (const ep of ['/api/ops-payroll?action=run&ym=2027-01', '/api/ops-payroll?action=my_payslip&ym=2027-01']) {
    const r = await reqAs('lananh@timestravel.vn', 'GET', ep);
    assert.equal(r.status, 403);
    assert.equal(r.json.error, core.PAYROLL_ERROR_CODES.LIVE_PAUSED);
  }

  // Even when Live gate is turned ON, seed_pilot_demo MUST be 403 on Live!
  mock.put(C.SYSTEM_CONFIG, 'default', { activeDataEnv: 'live', payrollEnabledLive: true });
  const liveSeed = await reqAs('founder@timestravel.vn', 'POST', '/api/ops-payroll', { action: 'seed_pilot_demo', ym: '2027-01' });
  assert.equal(liveSeed.status, 403);

  // Switch to Pilot
  mock.put(C.SYSTEM_CONFIG, 'default', { activeDataEnv: 'pilot', payrollEnabledLive: false });

  // Seed IMG_46 demo dataset on Pilot
  const seed = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', { action: 'seed_pilot_demo', ym: '2027-01' });
  assert.equal(seed.status, 200);
  assert.equal(seed.json.summary.totals.grossSalaryVnd, 16673913);
  assert.equal(seed.json.summary.totals.netPayVnd, 15413913);
  assert.equal(seed.json.summary.totals.totalCompanyCostVnd, 19253913);

  // 1A: save_rule preserves history[] across versions
  const r1 = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'save_rule', ym: '2027-01', staffId: 'NV007', costCenterOffice: 'HQ',
    payType: 'by_days', baseSalaryVnd: 10000000, participatesInsurance: false
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.rule.version, 1);

  const r2 = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'save_rule', ym: '2027-01', staffId: 'NV007', costCenterOffice: 'HQ',
    payType: 'by_days', baseSalaryVnd: 12000000, participatesInsurance: false, effectiveFrom: '2027-02-01'
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.rule.version, 2);
  assert.equal(r2.json.rule.history.length, 1);
  assert.equal(r2.json.rule.history[0].baseSalaryVnd, 10000000);
  // 1A: effectiveFrom 2027-02-01 applies cleanly in future month 2027-02
  const futureSegs = core.resolveEffectiveSegmentsForYm(r2.json.rule, '2027-02');
  assert.ok(futureSegs.length >= 1 && futureSegs[0].baseSalaryVnd === 12000000, 'Future rule effectiveFrom must apply to 2027-02');

  // 2B via API (on non-demo month 2027-02 with locked attendance closure so 2027-01 IMG_46 demo remains pure):
  // save_monthly_inputs normalizes fixedNetPayOverride -> netPayOverride (applies to payType='fixed'/'custom')
  mock.put(C.ATTENDANCE_CLOSURES, 'pilot__2027-02', {
    docId: 'pilot__2027-02', dataEnv: 'pilot', ym: '2027-02',
    status: 'closed', closed: true, locked: true, closedAt: '2027-02-28T10:00:00Z',
    staffSnapshots: [{ staffId: 'NV002', name: 'CEO', attendanceOffice: 'NONE', costCenterOffice: 'HQ', paidDays: 0, standardDays: 0 }]
  });
  const fixedRuleRes = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'save_rule', ym: '2027-02', staffId: 'NV002', costCenterOffice: 'HQ',
    payType: 'fixed', baseSalaryVnd: 25000000, participatesInsurance: false
  });
  assert.equal(fixedRuleRes.status, 200);
  const fixedOverrideRes = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'save_monthly_inputs', ym: '2027-02', staffId: 'NV002', fixedNetPayOverride: 24000000
  });
  assert.equal(fixedOverrideRes.status, 200);
  assert.equal(fixedOverrideRes.json.line.netPayM, 24000000);
  assert.equal(fixedOverrideRes.json.line.isNetPayOverridden, true);

  // 8A: Draft run -> my_payslip returns NOT_CLOSED (zero draft salary leak)
  const draftSlip = await reqAs('ceo@timestravel.vn', 'GET', '/api/ops-payroll?action=my_payslip&ym=2027-01');
  assert.equal(draftSlip.status, 200);
  assert.equal(draftSlip.json.available, false);
  assert.equal(draftSlip.json.status, 'NOT_CLOSED');
  assert.equal(draftSlip.json.payslip, null);

  // 6B: Setting BH to null blocks close with UNENTERED_INSURANCE
  const nullBh = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'save_insurance_batch',
    ym: '2027-01',
    entries: [{ staffId: 'NV_DEMO_01', participatesInsurance: true, employeeAmountVnd: null, employerAmountVnd: null }]
  });
  assert.equal(nullBh.status, 200);
  const blockedClose = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', { action: 'close_payroll_run', ym: '2027-01' });
  assert.equal(blockedClose.status, 409);
  assert.equal(blockedClose.json.error, core.PAYROLL_ERROR_CODES.UNENTERED_INSURANCE);

  // Restore exact IMG_46 manual BH
  await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'save_insurance_batch',
    ym: '2027-01',
    entries: [{ staffId: 'NV_DEMO_01', participatesInsurance: true, employeeAmountVnd: 735000, employerAmountVnd: 1505000 }]
  });

  // 7B: Founder (isSuperAdmin=true WITHOUT CK=true) gets 403 on close!
  const founderClose = await reqAs('founder@timestravel.vn', 'POST', '/api/ops-payroll', { action: 'close_payroll_run', ym: '2027-01' });
  assert.equal(founderClose.status, 403);

  // 7B: Stale expectedVersion gets 409 STALE_VERSION
  const staleClose = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'close_payroll_run', ym: '2027-01', expectedVersion: 999
  });
  assert.equal(staleClose.status, 409);
  assert.equal(staleClose.json.error, core.PAYROLL_ERROR_CODES.STALE_VERSION);

  // 7B + 13A: Lan Anh (CK=true) closes directly -> idempotent obligations + DNCs at pending_approval / actualPaidVnd=0
  const okClose = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', { action: 'close_payroll_run', ym: '2027-01' });
  assert.equal(okClose.status, 200);
  assert.equal(okClose.json.run.status, 'CLOSED');
  assert.equal(okClose.json.obligationsCreated, 4); // 3 salary + 1 agency BH
  assert.equal(okClose.json.proposalsCreated, 4);

  const dncList = mock.listCol(C.DISBURSEMENT_PROPOSALS);
  assert.equal(dncList.length, 4);
  for (const { data: d } of dncList) {
    assert.equal(d.status, 'pending_approval');
    assert.equal(d.actualPaidVnd, 0, 'Zero virtual Da chi on payroll close');
    assert.ok(String(d.sourceType || '').startsWith('payroll_'));
  }

  // 7B: reopen_payroll / unlock_payroll -> 403 PERMANENTLY_LOCKED even for Founder
  for (const act of ['reopen_payroll', 'unlock_payroll']) {
    const r = await reqAs('founder@timestravel.vn', 'POST', '/api/ops-payroll', { action: act, ym: '2027-01' });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, core.PAYROLL_ERROR_CODES.PERMANENTLY_LOCKED);
  }

  // 13A: Partial bank-proof installment payments + DNC mirror (400 missing proof, 409 dup, 409 overpayment)
  const obDocs = mock.listCol(C.PAYROLL_OBLIGATIONS);
  const nv1Ob = obDocs.find((x) => x.data.staffId === 'NV_DEMO_01' && x.data.obligationType === 'salary');
  assert.ok(nv1Ob);

  const noProof = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'record_obligation_payment', obligationId: nv1Ob.id, bankTxId: '', statementDate: '2027-02-05', amountVnd: 1000000
  });
  assert.equal(noProof.status, 400);

  const p1 = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'record_obligation_payment', obligationId: nv1Ob.id, bankTxId: 'VCB-TX-001', statementDate: '2027-02-05', amountVnd: 3000000
  });
  assert.equal(p1.status, 200);
  assert.equal(p1.json.obligation.status, 'PARTIAL_PAID');
  assert.equal(mock.get(C.DISBURSEMENT_PROPOSALS, nv1Ob.data.proposalDocId).status, 'partial_paid');
  assert.equal(mock.get(C.DISBURSEMENT_PROPOSALS, nv1Ob.data.proposalDocId).actualPaidVnd, 3000000);

  const dup = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'record_obligation_payment', obligationId: nv1Ob.id, bankTxId: 'VCB-TX-001', statementDate: '2027-02-05', amountVnd: 100000
  });
  assert.equal(dup.status, 409);

  const over = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'record_obligation_payment', obligationId: nv1Ob.id, bankTxId: 'VCB-TX-002', statementDate: '2027-02-06', amountVnd: 5000000
  });
  assert.equal(over.status, 409);

  const p2 = await reqAs('lananh@timestravel.vn', 'POST', '/api/ops-payroll', {
    action: 'record_obligation_payment', obligationId: nv1Ob.id, bankTxId: 'VCB-TX-003', statementDate: '2027-02-07', amountVnd: 3265000
  });
  assert.equal(p2.status, 200);
  assert.equal(p2.json.obligation.status, 'PAID');
  assert.equal(mock.get(C.DISBURSEMENT_PROPOSALS, nv1Ob.data.proposalDocId).status, 'paid');
  assert.equal(mock.get(C.DISBURSEMENT_PROPOSALS, nv1Ob.data.proposalDocId).actualPaidVnd, 6265000);

  // 8A: Peer isolation — CEO NV002 & Tax Accountant NV006 see ZERO demo salary leak
  for (const em of ['ceo@timestravel.vn', 'thue@timestravel.vn']) {
    const r = await reqAs(em, 'GET', '/api/ops-payroll?action=my_payslip&ym=2027-01');
    assert.equal(r.status, 200);
    assert.equal(r.json.available, false);
    assert.equal(r.json.payslip, null);
  }
});

/* ============================================================================
 * 3. 7-GROUP REPORT INTEGRATION (ops-reports.js) & VOUCHER LOCK (ops-vouchers.js)
 * ============================================================================ */
test('T37-B3 [TC04] 7-Group Report Integration: Jan cost accrual vs Feb cash outflow, zero double-count & empty baseline unchanged', async () => {
  const reports = await importEsm('functions', 'api', 'ops-reports.js');
  const core = await importEsm('functions', '_lib', 'opsPayrollCore.js');

  const ds = core.buildPilotPayrollDemoDataset({ ym: '2027-01', dataEnv: 'pilot' });
  const closedRun = { ...ds.run, status: 'CLOSED', closedAt: '2027-01-31T10:00:00Z', isPublishedToEmployees: true };
  const obligations = core.buildPayrollObligationsFromClosedRun({ closedRun, actor: { email: 'lananh@timestravel.vn' }, nowIso: '2027-01-31T10:00:00Z' }).obligations;
  const nv1Ob = obligations.find((o) => o.staffId === 'NV_DEMO_01' && o.obligationType === 'salary');
  nv1Ob.payments = [{ bankTxId: 'VCB-FEB-01', statementDate: '2027-02-05', amountVnd: 6265000, costCenterOffice: 'VPPT' }];
  nv1Ob.linkedVoucherNo = 'PC-PRL-001';

  const linkedPc = {
    voucherNo: 'PC-PRL-001',
    voucherType: 'PC',
    category: 'LUONG_BAO_HIEM',
    amountVnd: 6265000,
    date: '2027-02-05',
    statementDate: '2027-02-05',
    status: 'verified',
    branchCode: 'VPPT',
    dataEnv: 'pilot',
    sourceType: 'payroll_salary',
    payrollObligationId: nv1Ob.docId
  };

  const baseJan = reports.computeUnifiedSummaryReport({
    periodType: 'month', periodKey: '2027-01', office: 'ALL', mode: 'actual',
    orders: [], itemsByOrder: {}, vouchers: [], bankTransactions: [], paymentAllocations: [],
    dataEnv: 'pilot', canViewFinancialColumns: true
  });
  const emptyJan = reports.computeUnifiedSummaryReport({
    periodType: 'month', periodKey: '2027-01', office: 'ALL', mode: 'actual',
    orders: [], itemsByOrder: {}, vouchers: [], bankTransactions: [], paymentAllocations: [],
    payrollRuns: [], payrollObligations: [],
    dataEnv: 'pilot', canViewFinancialColumns: true
  });
  assert.deepEqual(emptyJan.groups, baseJan.groups, 'Empty payrollRuns must leave report output unchanged');

  const jan = reports.computeUnifiedSummaryReport({
    periodType: 'month', periodKey: '2027-01', office: 'ALL', mode: 'actual',
    orders: [], itemsByOrder: {}, vouchers: [linkedPc], bankTransactions: [], paymentAllocations: [],
    payrollRuns: [closedRun], payrollObligations: obligations,
    dataEnv: 'pilot', canViewFinancialColumns: true
  });
  assert.equal(jan.payrollSummary.totalCompanyCostVnd, 19253913, 'Jan accrual = 16,673,913 + 2,580,000 (0 double-count BH NLD)');
  assert.equal(jan.payrollSummary.grossSalaryVnd, 16673913);
  assert.equal(jan.payrollSummary.companyInsuranceExpenseVnd, 2580000);
  assert.equal(jan.payrollSummary.cashOutVerifiedInPeriodVnd, 0, 'Feb 5 payment must NOT appear in Jan cashflow');

  const feb = reports.computeUnifiedSummaryReport({
    periodType: 'month', periodKey: '2027-02', office: 'ALL', mode: 'actual',
    orders: [], itemsByOrder: {}, vouchers: [linkedPc], bankTransactions: [], paymentAllocations: [],
    payrollRuns: [closedRun], payrollObligations: obligations,
    dataEnv: 'pilot', canViewFinancialColumns: true
  });
  assert.equal(feb.payrollSummary.totalCompanyCostVnd, 0, 'Jan payroll cost must NOT repeat in Feb');
  assert.equal(feb.payrollSummary.cashOutVerifiedInPeriodVnd, 6265000, 'Feb 5 verified outflow appears once (no PC double-count)');
});

test('T37-B3 [TC05] Voucher & DNC Lock (ops-vouchers.js): 409 PAYROLL_DNC_LOCKED, priority-only allowed & 409 PAYROLL_VOUCHER_LOCKED', async () => {
  const opsVouchers = await importEsm('functions', 'api', 'ops-vouchers.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const C = opsSchema.OPS_COLLECTIONS;

  const mock = createMockFirestoreEnv(edgeAuth);
  mock.put(C.SYSTEM_CONFIG, 'default', { activeDataEnv: 'pilot' });
  const founder = makeStaffDoc({
    staffId: 'NV001', email: 'founder@timestravel.vn', name: 'Founder', role: 'founder', staffRole: 'founder',
    rbacSource: 'legacy_founder', isSuperAdmin: true, canApproveDisbursement: true, canCreateDisbursementProposal: true
  });
  const accountant = makeStaffDoc({
    staffId: 'NV005', email: 'lananh@timestravel.vn', name: 'Lan Anh', role: 'accountant_general',
    staffRole: 'accountant_general', accountingSubrole: 'accountant_general', rbacSource: 'legacy_ops',
    permissions: { ops_finance: true, ops_voucher_create: true, ops_voucher_void: true }
  });
  mock.put(C.STAFF_PROFILES, 'pilot__NV001', founder);
  mock.put('portal_admins', founder.email, founder);
  mock.put(C.STAFF_PROFILES, 'pilot__NV005', accountant);
  mock.put('portal_admins', accountant.email, accountant);

  const dncId = 'DNC-PRL-PILOT-202701-V1-NV_DEMO_01';
  mock.put(C.DISBURSEMENT_PROPOSALS, dncId, {
    docId: dncId, proposalNo: dncId, id: dncId, recordKind: 'disbursement_proposal',
    dataEnv: 'pilot', sourceType: 'payroll_salary', amountVnd: 6265000,
    actualPaidVnd: 0, status: 'pending_approval', contentLocked: true, isPriority: false
  });
  mock.put(C.VOUCHERS_CASH, 'PC-PRL-LOCK-01', {
    voucherNo: 'PC-PRL-LOCK-01', voucherType: 'PC', dataEnv: 'pilot',
    sourceType: 'payroll_salary', payrollObligationId: 'ob_1', amountVnd: 6265000, status: 'verified'
  });

  const founderTok = await mock.mintJwt({ email: founder.email, role: 'founder', isSuperAdmin: true });
  const acctTok = await mock.mintJwt({ email: accountant.email, role: 'accountant_general', isSuperAdmin: false });
  async function postVoucher(body, tok = founderTok) {
    const req = new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { Origin: 'https://ctv.timestravel.vn', Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const res = await opsVouchers.onRequestPost({ request: req, env: mock.env, fetcher: mock.fetcher });
    return { status: res.status, json: await res.json() };
  }

  const editRes = await postVoucher({ action: 'save_disbursement_proposal', proposalNo: dncId, amountVnd: 1000000, content: 'Hack' }, founderTok);
  assert.equal(editRes.status, 409);
  assert.equal(editRes.json.error, 'PAYROLL_DNC_LOCKED');

  const prioRes = await postVoucher({ action: 'save_disbursement_proposal', proposalNo: dncId, isPriority: true, priorityOrder: 1 }, founderTok);
  assert.equal(prioRes.status, 200, 'isPriorityOnlyUpdate must remain allowed');

  const voidRes = await postVoucher({ action: 'void_voucher', voucherNo: 'PC-PRL-LOCK-01', reason: 'Test void' }, acctTok);
  assert.equal(voidRes.status, 409);
  assert.equal(voidRes.json.error, 'PAYROLL_VOUCHER_LOCKED');
});

/* ============================================================================
 * 4. EXCEL EXPORT (OpsXlsxBuilder.js) & WORKSPACE ROUTE GUARD (OpsWorkspaceApp.js)
 * ============================================================================ */
test('T37-B3 [TC06] Excel Export: valid PKZIP .xlsx with T11 B..M+OT, Bao hiem, Tong hop 4 VP, null blank & formula-safe', async () => {
  const core = await importEsm('functions', '_lib', 'opsPayrollCore.js');
  const xlsx = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');

  const ds = core.buildPilotPayrollDemoDataset({ ym: '2027-01', dataEnv: 'pilot' });
  const rows = structuredClone(ds.run.lines);
  rows[0].employeeInsuranceK = null; // Simulate unentered BH -> must stay blank, NOT 0
  rows[0].notes = '=CMD("calc")';
  const spec = core.buildPayrollExcelWorkbookSpec({
    run: { ...ds.run, lines: rows },
    insuranceRows: rows,
    ym: '2027-01'
  });

  const bytes = xlsx.buildOpsWorkbookXlsx({ sheets: spec.sheets });
  assert.equal(bytes[0], 0x50); // P
  assert.equal(bytes[1], 0x4b); // K
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  const entries = extractZipEntries(bytes);
  const wbXml = String(entries['xl/workbook.xml'] || '');
  assert.ok(wbXml.includes('Bang luong T01'), 'Sheet 1 present');
  assert.ok(wbXml.includes('Bao hiem'), 'Sheet 2 present');
  assert.ok(wbXml.includes('Tong hop 4 VP'), 'Sheet 3 present');

  const s1Xml = String(entries['xl/worksheets/sheet1.xml'] || '');
  assert.ok(s1Xml.includes('Mã NV') && s1Xml.includes('Tổng lương gộp (J)') && s1Xml.includes('Thực lĩnh (M)') && s1Xml.includes('Công làm thêm'));
  assert.ok(s1Xml.includes('<v>16673913</v>') || s1Xml.includes('<v>7000000</v>'), 'Numeric cells must be pure OOXML <v>');
  assert.equal(s1Xml.includes('>=CMD'), false, 'Formula injection MUST be neutralized');
});

test('T37-B3 [TC07] Q6=A Route Guard: CEO NV002 & Tax NV006 access my-payslip; blocked on Live off & CTV', async () => {
  const ws = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const ceo = { staffId: 'NV002', email: 'ceo@timestravel.vn', payrollRbacSource: 'sheet_ch_cl', canViewPersonalPayslip: true, permissions: { col_CL: true } };
  const tax = { staffId: 'NV006', email: 'thue@timestravel.vn', accountingSubrole: 'accountant_tax', payrollRbacSource: 'sheet_ch_cl', canViewPersonalPayslip: true, permissions: { col_CL: true } };
  const ctv = { staffId: '', email: 'ctv@gmail.com', pilotPersonaActive: 'ctv', permissions: { col_CL: true } };

  assert.equal(ws.canAccessManagementRoute('my-payslip', ceo, { activeDataEnv: 'pilot', payrollEnabledLive: false }), true);
  assert.equal(ws.canAccessManagementRoute('my-payslip', tax, { activeDataEnv: 'pilot', payrollEnabledLive: false }), true);
  assert.equal(ws.canAccessManagementRoute('my-payslip', ceo, { activeDataEnv: 'live', payrollEnabledLive: false }), false);
  assert.equal(ws.canAccessManagementRoute('my-payslip', tax, { activeDataEnv: 'live', payrollEnabledLive: true }), true);
  assert.equal(ws.canAccessManagementRoute('my-payslip', ctv, { activeDataEnv: 'pilot', payrollEnabledLive: true }), false);
});

/* ============================================================================
 * 5. HAPPY DOM UI SMOKE (OpsPayrollInsuranceView.js)
 * ============================================================================ */
test('T37-B3 [TC08] Happy DOM UI: 4 tabs, IMG_46 5 rows, Chưa nhập, no Founder approval, CK close button, personal_only & Live hides seed', withDom(1366, 768, async (_win, doc) => {
  const core = await importEsm('functions', '_lib', 'opsPayrollCore.js');
  const view = await importEsm('src', 'views', 'ops', 'OpsPayrollInsuranceView.js');

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  // A. Full CK Pilot user -> 4 tabs + IMG_46 + CK close button + NO Founder approval button
  const cleanup1 = await view.mountOpsPayrollInsuranceView(host, {
    activeDataEnv: 'pilot',
    actor: { staffId: 'NV005', email: 'lananh@timestravel.vn', canClosePayroll: true },
    sysConfig: { activeDataEnv: 'pilot', payrollEnabledLive: false },
    client: makeMockUiClient(core, { dataEnv: 'pilot', includeUnenteredIns: true })
  }, { initialYm: '2027-01' });
  await tick();

  const text1 = host.textContent || '';
  assert.ok(text1.includes('Bảng lương') && text1.includes('Bảo hiểm') && text1.includes('Quy tắc tính lương') && text1.includes('Phiếu lương của tôi'));
  assert.ok(text1.includes('Chốt bảng lương'), 'CK=true must see Chốt bảng lương');
  assert.equal(/Duyệt bảng lương|Trình Founder|Founder duyệt/i.test(text1), false, 'NO obsolete Founder approval button (IMG_47)');
  assert.ok(text1.includes('16,673,913') && text1.includes('15,413,913') && text1.includes('19,253,913'), 'IMG_46 totals rendered');

  // Switch to Insurance tab -> check `Chưa nhập` placeholder
  const insTab = host.querySelector('[data-payroll-subtab="insurance"]');
  assert.ok(insTab);
  insTab.click();
  await tick();
  const insInputs = Array.from(host.querySelectorAll('input'));
  assert.ok(insInputs.some((i) => String(i.getAttribute('placeholder') || '').includes('Chưa nhập')), 'Strict 6B Chưa nhập placeholder');
  cleanup1();

  // B. personal_only draft -> exact NOT_CLOSED copy, zero company tabs
  host.innerHTML = '';
  const cleanup2 = await view.mountOpsPayrollInsuranceView(host, {
    activeDataEnv: 'pilot',
    actor: { staffId: 'NV002', email: 'ceo@timestravel.vn', canViewPersonalPayslip: true },
    client: makeMockUiClient(core, { dataEnv: 'pilot', permissions: { CH: false, CI: false, CJ: false, CK: false, CL: true }, runStatus: 'DRAFT' })
  }, { mode: 'personal_only', initialYm: '2027-01' });
  await tick();
  const text2 = host.textContent || '';
  assert.ok(text2.includes('chưa được chốt') && text2.includes('chưa công bố'), 'Draft personal_only must show NOT_CLOSED copy');
  assert.equal(host.querySelectorAll('[data-payroll-subtab]').length, 0, 'Zero company tabs in personal_only');
  cleanup2();

  // C. Live paused -> safety gate card & ZERO seed button
  host.innerHTML = '';
  const cleanup3 = await view.mountOpsPayrollInsuranceView(host, {
    activeDataEnv: 'live',
    actor: { staffId: 'NV005', email: 'lananh@timestravel.vn' },
    sysConfig: { activeDataEnv: 'live', payrollEnabledLive: false },
    client: makeMockUiClient(core, { dataEnv: 'live', livePaused: true })
  }, { initialYm: '2027-01' });
  await tick();
  assert.ok(host.querySelector('[data-payroll-live-gate="true"]'));
  assert.equal((host.textContent || '').includes('Nạp dữ liệu giả'), false, 'Seed button strictly hidden on Live');
  cleanup3();

  // D. Live enabled -> Nạp dữ liệu giả STILL hidden on Live
  host.innerHTML = '';
  const cleanup4 = await view.mountOpsPayrollInsuranceView(host, {
    activeDataEnv: 'live',
    actor: { staffId: 'NV005', email: 'lananh@timestravel.vn', canDraftPayroll: true, canClosePayroll: true },
    sysConfig: { activeDataEnv: 'live', payrollEnabledLive: true },
    client: makeMockUiClient(core, { dataEnv: 'live', livePaused: false })
  }, { initialYm: '2027-01' });
  await tick();
  assert.equal((host.textContent || '').includes('Nạp dữ liệu giả'), false, 'Seed button strictly hidden on Live even when active');
  cleanup4();
}));

/* ============================================================================
 * 6. HYGIENE GATE: ZERO UNICODE EMOJI & ZERO EXTERNAL CDN (ALL 10 BATCH 3 FILES)
 * ============================================================================ */
test('T37-B3 [TC09] Hygiene Gate: zero Unicode emoji & zero external CDN across all 10 Batch 3 files', () => {
  const findings = [];
  for (const rel of BATCH_3_FILES) {
    const abs = path.join(REPO_ROOT, rel);
    assert.ok(fs.existsSync(abs), `Missing Batch 3 file: ${rel}`);
    const content = fs.readFileSync(abs, 'utf8');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const em = line.match(STRICT_EMOJI_RE);
      if (em) findings.push(`EMOJI ${rel}:${i + 1} (${em[0]})`);
      const cdn = line.match(CDN_RE);
      if (cdn) findings.push(`CDN ${rel}:${i + 1} (${cdn[0]})`);
    }
  }
  assert.equal(findings.length, 0, `Hygiene violations:\n${findings.join('\n')}`);
});
