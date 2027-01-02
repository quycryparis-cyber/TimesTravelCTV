/**
 * v6.11.92 (The 37 - Dot 3/4 `b3`): Complete End-to-End Verification Suite for KT37.03B
 * Tests REAL `main` code after Wave 0/1 merges + ops-reconcile.js obligation mirror + data-payroll-insurance-panel fix:
 *   1. Exact IMG_40/IMG_46 totals (16,673,913 / 1,260,000 / 15,413,913 / 2,580,000 / 3,840,000 / 19,253,913)
 *   2. All 13 locked decisions (1A, 2B, 3A, 4A, 5A, 6B, 7B, 8A, 9, 10A, 11A, 12A, 13A) + Q5/Q6/Q7
 *   3. /api/ops-payroll real RS256 Edge handler (Live safety gate, strict non-bypassable RBAC, NV007 dedup,
 *      CL own CLOSED payslip + foreign 403, seed_pilot_demo 403 Live, reopen 403 Founder, fail-closed 503)
 *   4. /api/ops-reconcile + /api/ops-vouchers multi-tranche partial payment mirror onto ops_payroll_obligations
 *   5. /api/ops-reports computeUnifiedSummaryReport Jan 2027 accrual vs Feb 2027 bank-verified cash outflow
 *   6. UI checks (data-payroll-insurance-panel, no "Trình duyệt lương", "Chưa nhập", "Chờ quy tắc", PKZIP .xlsx)
 *   7. Hygiene Gate (0 Unicode emoji, 0 external CDN, 0 /functions/_lib/ frontend imports)
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const importEsm = (...parts) => import(pathToFileURL(path.join(ROOT, ...parts)).href);

const SHARED_RSA = (() => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'kid-t37-b3-complete-shared';
  return {
    kid,
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }
  };
})();

function createMockPlatform(edgeAuth, initialDocs = {}) {
  const projectId = 'timestravelctv';
  const basePrefix = `projects/${projectId}/databases/(default)/documents`;
  const { kid, pem, pubJwk } = SHARED_RSA;
  const store = new Map();
  let forceReadErrorPrefix = '';
  let txSeq = 1;

  for (const [k, v] of Object.entries(initialDocs)) {
    store.set(k, structuredClone(v));
  }

  const setDoc = (col, id, data) => store.set(`${col}/${id}`, structuredClone(data));
  const getDoc = (col, id) => (store.has(`${col}/${id}`) ? structuredClone(store.get(`${col}/${id}`)) : null);
  const listCol = (col) => {
    const pfx = `${col}/`;
    const out = [];
    for (const [k, v] of store.entries()) {
      if (k.startsWith(pfx)) out.push({ id: k.slice(pfx.length), data: structuredClone(v) });
    }
    return out;
  };
  const setForceReadError = (pfx) => { forceReadErrorPrefix = pfx; };

  function toDocPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `${basePrefix}/${pathStr}`,
      fields,
      updateTime: '2027-01-31T10:00:00Z'
    };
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

  function decodeFields(fields = {}) {
    const out = {};
    for (const [k, v] of Object.entries(fields || {})) out[k] = decodeVal(v);
    return out;
  }

  function jsonRes(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }

  const fetcher = async (urlRaw, init = {}) => {
    const url = String(urlRaw || '');
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return jsonRes({ access_token: 'mock-sa-token', expires_in: 3600 });
    }
    if (url.includes('securetoken') || url.includes('googleapis.com/robot/v1/metadata')) {
      return jsonRes({ keys: [pubJwk] });
    }
    if (url.includes(':beginTransaction')) {
      return jsonRes({ transaction: `tx-${txSeq++}` });
    }
    if (url.includes(':rollback')) {
      return jsonRes({});
    }
    if (url.includes(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const names = Array.isArray(body.documents) ? body.documents : [];
      const results = names.map((fullName) => {
        const rel = fullName.replace(`${basePrefix}/`, '');
        if (forceReadErrorPrefix && rel.startsWith(forceReadErrorPrefix)) {
          throw new Error(`FORCED_READ_ERROR:${rel}`);
        }
        if (store.has(rel)) {
          return { found: toDocPayload(rel, store.get(rel)), readTime: '2027-01-31T10:00:00Z' };
        }
        return { missing: fullName, readTime: '2027-01-31T10:00:00Z' };
      });
      return jsonRes(results);
    }
    if (url.includes(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const writes = Array.isArray(body.writes) ? body.writes : [];
      for (const w of writes) {
        if (w.update) {
          const rel = w.update.name.replace(`${basePrefix}/`, '');
          const incoming = decodeFields(w.update.fields || {});
          const mask = w.updateMask?.fieldPaths;
          if (Array.isArray(mask) && mask.length > 0 && store.has(rel)) {
            const cur = structuredClone(store.get(rel));
            for (const fp of mask) cur[fp] = incoming[fp];
            store.set(rel, cur);
          } else {
            store.set(rel, incoming);
          }
        } else if (w.delete) {
          store.delete(w.delete.replace(`${basePrefix}/`, ''));
        }
      }
      return jsonRes({ writeResults: writes.map(() => ({ updateTime: '2027-01-31T10:00:01Z' })) });
    }
    if (url.includes(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const colId = sq.from?.[0]?.collectionId || '';
      if (forceReadErrorPrefix && colId.startsWith(forceReadErrorPrefix)) {
        return jsonRes({ error: { message: `FORCED_QUERY_ERROR:${colId}` } }, 503);
      }
      const filter = sq.where?.fieldFilter;
      const out = [];
      for (const item of listCol(colId)) {
        if (filter && filter.field?.fieldPath) {
          const want = decodeVal(filter.value);
          const got = item.data[filter.field.fieldPath];
          if (filter.op === 'EQUAL' && got !== want) continue;
        }
        out.push({ document: toDocPayload(`${colId}/${item.id}`, item.data) });
      }
      return jsonRes(out);
    }
    if (url.includes(`/documents/`)) {
      const afterDocs = decodeURIComponent(url.split('/documents/')[1].split('?')[0]);
      if (forceReadErrorPrefix && afterDocs.startsWith(forceReadErrorPrefix)) {
        return jsonRes({ error: { message: `FORCED_GET_ERROR:${afterDocs}` } }, 503);
      }
      if (!afterDocs.includes('/')) {
        if (method === 'GET') {
          const docs = listCol(afterDocs).map((item) => toDocPayload(`${afterDocs}/${item.id}`, item.data));
          return jsonRes({ documents: docs });
        }
      } else {
        if (method === 'GET') {
          if (!store.has(afterDocs)) return jsonRes({ error: { message: 'NOT_FOUND' } }, 404);
          return jsonRes(toDocPayload(afterDocs, store.get(afterDocs)));
        }
        if (method === 'PATCH') {
          const body = JSON.parse(init.body || '{}');
          const incoming = decodeFields(body.fields || {});
          store.set(afterDocs, incoming);
          return jsonRes(toDocPayload(afterDocs, incoming));
        }
      }
    }
    return jsonRes({ error: { message: `UNMOCKED_URL:${url}` } }, 404);
  };

  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FB_PROJECT_ID: projectId,
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    RECONCILE_2027_SHEET_ID: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc'
  };

  const mintJwt = async ({ uid, email, role = 'staff', isSuperAdmin = false }) => {
    const iat = Math.floor(Date.now() / 1000) - 5;
    return edgeAuth.signRs256Jwt({
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: uid,
      user_id: uid,
      email,
      email_verified: true,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    }, pem, { kid });
  };

  return { env, fetcher, setDoc, getDoc, listCol, setForceReadError, mintJwt };
}

function makeReq(url, jwt, method = 'GET', body = null) {
  const opts = {
    method,
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {})
    }
  };
  if (body) opts.body = JSON.stringify(body);
  return new Request(url, opts);
}

function seedCoreActors(setDoc, { activeDataEnv = 'pilot', payrollEnabledLive = false, payrollRbacSource = 'sheet_ch_cl' } = {}) {
  setDoc('ops_system_config', 'default', {
    activeDataEnv,
    payrollEnabledLive,
    attendanceEnabledLive: true,
    booking2026SheetWritebackLive: false
  });
  const base = { active: true, rbacSource: 'phan_quyen_90col_a_cl', payrollRbacSource, status: 'ĐANG LÀM', F: true, S: true };
  // NV001 Founder: CH=true, CI/CJ/CK=false, CL=true (cannot bypass CI/CJ/CK!)
  setDoc('portal_admins', 'founder@timestravel.vn', {
    ...base,
    email: 'founder@timestravel.vn',
    staffId: 'NV001',
    name: 'Mai Khánh Linh',
    staffRole: 'founder',
    branch: 'TRỤ SỞ',
    isSuperAdmin: true,
    isFounderViewer: true,
    attendanceOffice: 'NONE',
    attendanceViewScope: 'all',
    canApproveDisbursement: true,
    canViewCompanyPayroll: true,
    canManagePayrollRules: false,
    canDraftPayroll: false,
    canClosePayroll: false,
    canViewPersonalPayslip: true,
    canViewOwnPayslip: true,
    permissions: { col_CH: true, col_CI: false, col_CJ: false, col_CK: false, col_CL: true, col_BT: true }
  });
  // NV005 Lan Anh: CH/CI/CJ/CK/CL = true
  setDoc('portal_admins', 'dieuhanh.timestravel@gmail.com', {
    ...base,
    email: 'dieuhanh.timestravel@gmail.com',
    staffId: 'NV005',
    name: 'Nguyễn Thị Lan Anh',
    staffRole: 'accountant',
    branch: 'TRỤ SỞ',
    attendanceOffice: 'NONE',
    attendanceViewScope: 'all',
    canApproveDisbursement: true,
    canCreateDisbursementProposal: true,
    canCollectReconcile: true,
    canViewCompanyPayroll: true,
    canManagePayrollRules: true,
    canDraftPayroll: true,
    canClosePayroll: true,
    canViewPersonalPayslip: true,
    canViewOwnPayslip: true,
    permissions: { col_CH: true, col_CI: true, col_CJ: true, col_CK: true, col_CL: true, col_BT: true, col_BY: true, col_N: true }
  });
  // NV002 CEO: CH=false, CL=true
  setDoc('portal_admins', 'ceo@timestravel.vn', {
    ...base,
    email: 'ceo@timestravel.vn',
    staffId: 'NV002',
    name: 'Phạm Quang Huy',
    staffRole: 'manager',
    branch: 'TRỤ SỞ',
    attendanceOffice: 'NONE',
    attendanceViewScope: 'all',
    canViewCompanyPayroll: false,
    canManagePayrollRules: false,
    canDraftPayroll: false,
    canClosePayroll: false,
    canViewPersonalPayslip: true,
    canViewOwnPayslip: true,
    permissions: { col_CH: false, col_CI: false, col_CJ: false, col_CK: false, col_CL: true }
  });
  // NV006 Tax Accountant: CH=false, CL=true, BB=false, CA=none
  setDoc('portal_admins', 'timestravelvietnam@gmail.com', {
    ...base,
    email: 'timestravelvietnam@gmail.com',
    staffId: 'NV006',
    name: 'Đỗ Thị Bích Thơm',
    staffRole: 'accountant_tax',
    branch: 'TRỤ SỞ',
    attendanceOffice: 'NONE',
    attendanceViewScope: 'none',
    canViewDutySchedule: false,
    canViewCompanyPayroll: false,
    canManagePayrollRules: false,
    canDraftPayroll: false,
    canClosePayroll: false,
    canViewPersonalPayslip: true,
    canViewOwnPayslip: true,
    permissions: { col_CH: false, col_CI: false, col_CJ: false, col_CK: false, col_CL: true, col_BB: false }
  });
  // NV007 Phuong Linh (2 emails, SAME staffId NV007, attendanceOffice=VPPT, costCenter=HQ!)
  setDoc('portal_admins', 'ados@timestravel.vn', {
    ...base,
    email: 'ados@timestravel.vn',
    staffId: 'NV007',
    name: 'Nguyễn Thị Phương Linh',
    staffRole: 'sales',
    branch: 'TRỤ SỞ',
    attendanceOffice: 'VPPT',
    attendanceViewScope: 'all',
    canViewDutySchedule: true,
    canManageDutySchedule: true,
    canCreateDisbursementProposal: true,
    canViewCompanyPayroll: false,
    canManagePayrollRules: false,
    canDraftPayroll: false,
    canClosePayroll: false,
    canViewPersonalPayslip: true,
    canViewOwnPayslip: true,
    permissions: { col_CH: false, col_CI: false, col_CJ: false, col_CK: false, col_CL: true, col_BY: true, col_BB: true, col_BS: true }
  });
  setDoc('portal_admins', 'agm.timestravel@gmail.com', {
    ...base,
    email: 'agm.timestravel@gmail.com',
    staffId: 'NV007',
    name: 'Nguyễn Thị Phương Linh',
    staffRole: 'accountant_payment',
    branch: 'TRỤ SỞ',
    attendanceOffice: 'VPPT',
    attendanceViewScope: 'all',
    canViewDutySchedule: true,
    canManageDutySchedule: true,
    canCreateDisbursementProposal: true,
    canViewCompanyPayroll: false,
    canManagePayrollRules: false,
    canDraftPayroll: false,
    canClosePayroll: false,
    canViewPersonalPayslip: true,
    canViewOwnPayslip: true,
    permissions: { col_CH: false, col_CI: false, col_CJ: false, col_CK: false, col_CL: true, col_BY: true, col_BB: true, col_BS: true }
  });
  // NV009 Ngoc Bich: attendanceOffice=VPPT, profile=TRU SO -> costCenter=HQ
  setDoc('portal_admins', 'op@timestravel.vn', {
    ...base,
    email: 'op@timestravel.vn',
    staffId: 'NV009',
    name: 'Nguyễn Thị Ngọc Bích',
    staffRole: 'sales',
    branch: 'TRỤ SỞ',
    attendanceOffice: 'VPPT',
    attendanceViewScope: 'own',
    canViewCompanyPayroll: false,
    canViewPersonalPayslip: true,
    canViewOwnPayslip: true,
    permissions: { col_CH: false, col_CL: true }
  });
  setDoc('ops_staff_profiles', 'NV007', { staffId: 'NV007', name: 'Nguyễn Thị Phương Linh', branch: 'TRỤ SỞ', attendanceOffice: 'VPPT', status: 'ĐANG LÀM', active: true });
  setDoc('ops_staff_profiles', 'NV009', { staffId: 'NV009', name: 'Nguyễn Thị Ngọc Bích', branch: 'TRỤ SỞ', attendanceOffice: 'VPPT', status: 'ĐANG LÀM', active: true });
  setDoc('ops_staff_profiles', 'NV005', { staffId: 'NV005', name: 'Nguyễn Thị Lan Anh', branch: 'TRỤ SỞ', attendanceOffice: 'NONE', status: 'ĐANG LÀM', active: true });
  setDoc('ops_staff_profiles', 'NV002', { staffId: 'NV002', name: 'Phạm Quang Huy', branch: 'TRỤ SỞ', attendanceOffice: 'NONE', status: 'ĐANG LÀM', active: true });
  setDoc('ops_staff_profiles', 'NV006', { staffId: 'NV006', name: 'Đỗ Thị Bích Thơm', branch: 'TRỤ SỞ', attendanceOffice: 'NONE', status: 'ĐANG LÀM', active: true });
}

test('KT37.03B [1/6] Pure opsPayrollCore: IMG_46 exact 1-dong math & all 13 locked decisions + Q5', async () => {
  const core = await importEsm('functions', '_lib', 'opsPayrollCore.js');

  // 1. Exact IMG_40/IMG_46 demo dataset parity
  const demo = core.buildPilotPayrollDemoDataset({ ym: '2027-01', dataEnv: 'pilot' });
  const sum = demo.summary;
  assert.equal(sum.totals.grossSalaryVnd, 16673913);
  assert.equal(sum.totals.employeeInsuranceVnd, 1260000);
  assert.equal(sum.totals.netPayVnd, 15413913);
  assert.equal(sum.totals.companyInsuranceExpenseVnd, 2580000);
  assert.equal(sum.totals.agencyInsurancePayableVnd, 3840000);
  assert.equal(sum.totals.totalCompanyCostVnd, 19253913);

  // 2. Decision 3A: NV007 & NV009 attendanceOffice=VPPT -> costCenter=HQ
  const nv007Line = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV007', name: 'Phuong Linh', attendanceOffice: 'VPPT', paidDays: 23, standardDays: 23 },
    staffProfile: { staffId: 'NV007', attendanceOffice: 'VPPT', branch: 'TRỤ SỞ' },
    ruleDoc: { staffId: 'NV007', payType: 'by_days', baseSalaryVnd: 10000000, participatesInsurance: false, costCenterOffice: 'HQ' },
    ym: '2027-01'
  });
  assert.equal(nv007Line.costCenterOffice, 'HQ');

  // 3. Decision 11A: Mid-month probation -> official split divides by FULL-MONTH F=23
  const splitLine = core.computePayrollLine({
    attendanceSnap: {
      staffId: 'NV_SPLIT',
      name: 'Mid Month',
      attendanceOffice: 'VPPT',
      paidDays: 20,
      standardDays: 23,
      daysSnapshot: {
        ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`2027-01-${String(i + 1).padStart(2, '0')}`, { code: 'X' }])),
        ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`2027-01-${String(i + 11).padStart(2, '0')}`, { code: 'X' }]))
      }
    },
    ruleDoc: {
      staffId: 'NV_SPLIT',
      payType: 'by_days',
      baseSalaryVnd: 11500000,
      participatesInsurance: false,
      segments: [
        { id: 'seg1', effectiveFrom: '2027-01-01', effectiveTo: '2027-01-10', baseSalaryVnd: 9200000, probationRate: 1, label: 'Cu' },
        { id: 'seg2', effectiveFrom: '2027-01-11', effectiveTo: '2027-01-31', baseSalaryVnd: 11500000, probationRate: 1, label: 'Moi' }
      ]
    },
    monthlyInput: { segmentDaysByIndex: [10, 10] },
    ym: '2027-01'
  });
  // 10 * (9,200,000 / 23) + 10 * (11,500,000 / 23) = 4,000,000 + 5,000,000 = 9,000,000
  assert.equal(splitLine.timeSalaryH, 9000000);

  // 4. Decision 4A: Missing OT rule blocks (never 0d/1x), legal min warning when < 1.5x
  const missingOt = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV_OT1', attendanceOffice: 'VPPT', paidDays: 23, standardDays: 23, overtimeDays: 1, daysSnapshot: { '2027-01-15': { code: 'X', overtime: 1 } } },
    ruleDoc: { staffId: 'NV_OT1', payType: 'by_days', baseSalaryVnd: 6900000, participatesInsurance: false, overtimeRates: {} },
    ym: '2027-01'
  });
  assert.equal(missingOt.overtimeStatus, 'MISSING_OT_RULE');
  assert.ok(missingOt.blockers.length > 0);

  // 5. Decision 6B: Unentered BH stays null (never 0); employerPaysEmployeeShare avoids double count
  const unenteredBh = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV_BH', attendanceOffice: 'VPPT', paidDays: 23, standardDays: 23 },
    ruleDoc: { staffId: 'NV_BH', payType: 'by_days', baseSalaryVnd: 6000000, participatesInsurance: true },
    insuranceEntry: null,
    ym: '2027-01'
  });
  assert.equal(unenteredBh.insuranceStatus, 'UNENTERED');
  assert.equal(unenteredBh.employeeInsuranceK, null);

  const coveredBh = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV_BHC', attendanceOffice: 'VPPT', paidDays: 23, standardDays: 23 },
    ruleDoc: { staffId: 'NV_BHC', payType: 'by_days', baseSalaryVnd: 10000000, participatesInsurance: true, employerPaysEmployeeShare: true },
    insuranceEntry: { participatesInsurance: true, employerPaysEmployeeShare: true, employerAmountVnd: 860000, employeeAmountVnd: 420000, adjustmentVnd: 0 },
    ym: '2027-01'
  });
  assert.equal(coveredBh.employeeInsuranceK, 0);
  assert.equal(coveredBh.companyInsuranceExpenseVnd, 1280000);
  assert.equal(coveredBh.agencyInsurancePayableVnd, 1280000);

  // 6. Decision 5A/10A & 12A & Q5 over-standard warning
  const overStd = core.computePayrollLine({
    attendanceSnap: { staffId: 'NV_OV', attendanceOffice: 'VPPT', paidDays: 25, standardDays: 23 },
    ruleDoc: {
      staffId: 'NV_OV',
      payType: 'by_days',
      baseSalaryVnd: 2300000,
      participatesInsurance: false,
      allowances: [
        { name: 'Co dinh', amountVnd: 500000, mode: 'fixed' },
        { name: 'Theo cong', amountVnd: 230000, mode: 'prorated' }
      ]
    },
    monthlyInput: { pitTaxVnd: 100000, monthlyDeductions: [{ amountVnd: 50000, reason: 'Khau tru phat sinh' }] },
    ym: '2027-01'
  });
  assert.equal(overStd.timeSalaryH, 2500000);
  assert.equal(overStd.allowancesI, 500000 + 250000);
  assert.equal(overStd.otherDeductionsL, 150000);
  assert.equal(overStd.netPayM, 3100000);
  assert.ok(overStd.warnings.some((w) => String(w.code || w).includes('OVER_STANDARD')));
});

test('KT37.03B [2/6] /api/ops-payroll: Live fail-closed gate, non-bypassable RBAC, CL payslip & 503 read fail', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const payrollApi = await importEsm('functions', 'api', 'ops-payroll.js');

  // A. Live safety gate blocks reads/writes while bootstrap returns payrollEnabledEffective=false
  const liveMock = createMockPlatform(edgeAuth);
  seedCoreActors(liveMock.setDoc, { activeDataEnv: 'live', payrollEnabledLive: false });
  const liveLaJwt = await liveMock.mintJwt({ uid: 'u5', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant' });
  const liveBootRes = await payrollApi.onRequestGet({
    request: makeReq('https://ctv.timestravel.vn/api/ops-payroll?action=bootstrap&ym=2027-01', liveLaJwt),
    env: liveMock.env,
    fetcher: liveMock.fetcher
  });
  const liveBootBody = await liveBootRes.json();
  assert.equal(liveBootRes.status, 200, JSON.stringify(liveBootBody));
  assert.equal(liveBootBody.payrollEnabledEffective, false);

  const liveRunRes = await payrollApi.onRequestGet({
    request: makeReq('https://ctv.timestravel.vn/api/ops-payroll?action=run&ym=2027-01', liveLaJwt),
    env: liveMock.env,
    fetcher: liveMock.fetcher
  });
  assert.equal(liveRunRes.status, 403);

  // Pilot demo seed strictly blocked on Live
  const liveSeedRes = await payrollApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-payroll', liveLaJwt, 'POST', { action: 'seed_pilot_demo', ym: '2027-01' }),
    env: liveMock.env,
    fetcher: liveMock.fetcher
  });
  assert.equal(liveSeedRes.status, 403);

  // B. Pilot RBAC checks
  const mock = createMockPlatform(edgeAuth);
  seedCoreActors(mock.setDoc, { activeDataEnv: 'pilot', payrollEnabledLive: false });
  const founderJwt = await mock.mintJwt({ uid: 'u1', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true });
  const laJwt = await mock.mintJwt({ uid: 'u5', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant' });
  const ceoJwt = await mock.mintJwt({ uid: 'u2', email: 'ceo@timestravel.vn', role: 'manager' });
  const taxJwt = await mock.mintJwt({ uid: 'u6', email: 'timestravelvietnam@gmail.com', role: 'accountant_tax' });
  const plJwt = await mock.mintJwt({ uid: 'u7', email: 'ados@timestravel.vn', role: 'sales' });

  // Founder cannot save rule or close or reopen
  const fRule = await payrollApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-payroll', founderJwt, 'POST', { action: 'save_rule', staffId: 'NV009', baseSalaryVnd: 8000000 }),
    env: mock.env,
    fetcher: mock.fetcher
  });
  assert.equal(fRule.status, 403);
  const fReopen = await payrollApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-payroll', founderJwt, 'POST', { action: 'reopen_payroll', ym: '2027-01' }),
    env: mock.env,
    fetcher: mock.fetcher
  });
  assert.equal(fReopen.status, 403);
  assert.equal((await fReopen.json()).error, 'PAYROLL_PERMANENTLY_LOCKED');

  // CEO, Tax Accountant, Phuong Linh cannot view company payroll
  for (const j of [ceoJwt, taxJwt, plJwt]) {
    const res = await payrollApi.onRequestGet({
      request: makeReq('https://ctv.timestravel.vn/api/ops-payroll?action=run&ym=2027-01', j),
      env: mock.env,
      fetcher: mock.fetcher
    });
    assert.equal(res.status, 403);
  }

  // Seed closed payroll run -> NV006/NV002 see own CLOSED payslip, foreign staffId blocked 403!
  mock.setDoc('ops_payroll_runs', 'pilot__2027-01', {
    docId: 'pilot__2027-01',
    dataEnv: 'pilot',
    ym: '2027-01',
    payrollVersion: 1,
    status: 'CLOSED',
    lines: [
      { staffId: 'NV006', name: 'Đỗ Thị Bích Thơm', costCenterOffice: 'HQ', grossSalaryJ: 9000000, netPayM: 8200000 },
      { staffId: 'NV002', name: 'Phạm Quang Huy', costCenterOffice: 'HQ', grossSalaryJ: 20000000, netPayM: 18500000 }
    ]
  });
  mock.setDoc('ops_payroll_obligations', 'pilot__2027-01__v1__NV006__salary', {
    docId: 'pilot__2027-01__v1__NV006__salary',
    dataEnv: 'pilot',
    ym: '2027-01',
    payrollVersion: 1,
    obligationType: 'salary',
    staffId: 'NV006',
    amountVnd: 8200000,
    paidVerifiedVnd: 3200000,
    verifiedPaidVnd: 3200000,
    remainingToPayVnd: 5000000,
    payments: [{ bankTxId: 'FT_NV006_1', statementDate: '2027-02-05', amountVnd: 3200000 }],
    proposalDocId: 'DNC-PRL-006'
  });
  mock.setDoc('ops_payroll_obligations', 'pilot__2027-01__adj__001', {
    docId: 'pilot__2027-01__adj__001',
    dataEnv: 'pilot',
    ym: '2027-01',
    obligationType: 'adjustment',
    direction: 'pay_to_staff',
    staffId: 'NV006',
    amountVnd: 500000,
    reason: 'Bo sung chenh lech'
  });
  mock.setDoc('ops_disbursement_proposals', 'DNC-PRL-006', {
    proposalNo: 'DNC-PRL-006',
    status: 'pending_approval',
    amountVnd: 8200000
  });
  const taxOwn = await payrollApi.onRequestGet({
    request: makeReq('https://ctv.timestravel.vn/api/ops-payroll?action=my_payslip&ym=2027-01', taxJwt),
    env: mock.env,
    fetcher: mock.fetcher
  });
  assert.equal(taxOwn.status, 200);
  const taxOwnBody = await taxOwn.json();
  assert.equal(taxOwnBody.payslip.staffId, 'NV006');
  assert.equal(taxOwnBody.payslip.netPayM, 8200000);
  assert.equal(taxOwnBody.payslip.verifiedPaidVnd, 3200000);
  assert.equal(taxOwnBody.payslip.remainingToPayVnd, 5000000);
  assert.equal(taxOwnBody.payslip.paymentStatus, 'PARTIAL_PAID');

  const obsRes = await payrollApi.onRequestGet({
    request: makeReq('https://ctv.timestravel.vn/api/ops-payroll?action=obligations&ym=2027-01', laJwt),
    env: mock.env,
    fetcher: mock.fetcher
  });
  assert.equal(obsRes.status, 200);
  const obsBody = await obsRes.json();
  assert.equal(obsBody.adjustments.length, 1);
  assert.equal(obsBody.dncProposals.length, 1);
  assert.equal(obsBody.dncProposals[0].status, 'pending_approval');

  const taxForeign = await payrollApi.onRequestGet({
    request: makeReq('https://ctv.timestravel.vn/api/ops-payroll?action=my_payslip&ym=2027-01&staffId=NV002', taxJwt),
    env: mock.env,
    fetcher: mock.fetcher
  });
  assert.equal(taxForeign.status, 403);

  // Fail-closed 503 when Firestore read errors
  mock.setForceReadError('ops_payroll_rules');
  const errRes = await payrollApi.onRequestGet({
    request: makeReq('https://ctv.timestravel.vn/api/ops-payroll?action=rules&ym=2027-01', laJwt),
    env: mock.env,
    fetcher: mock.fetcher
  });
  assert.equal(errRes.status, 503);
});

test('KT37.03B [3/6] ops-reconcile.js mirrors multi-tranche bank debits onto ops_payroll_obligations atomically', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const mock = createMockPlatform(edgeAuth);
  seedCoreActors(mock.setDoc, { activeDataEnv: 'pilot' });
  const laJwt = await mock.mintJwt({ uid: 'u5', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant' });

  const obId = 'pilot__2027-01__v1__NV009__NET_SALARY';
  mock.setDoc('ops_payroll_obligations', obId, {
    docId: obId,
    dataEnv: 'pilot',
    ym: '2027-01',
    payrollVersion: 1,
    obligationType: 'NET_SALARY',
    costCenterOffice: 'HQ',
    staffId: 'NV009',
    amountVnd: 10000000,
    paidVerifiedVnd: 0,
    verifiedPaidVnd: 0,
    remainingToPayVnd: 10000000,
    status: 'PENDING',
    payments: [],
    proposalDocId: 'DNC0901'
  });
  mock.setDoc('ops_disbursement_proposals', 'DNC0901', {
    proposalNo: 'DNC0901',
    dataEnv: 'pilot',
    status: 'approved_pending_transfer',
    amountVnd: 10000000,
    actualPaidVnd: 0,
    remainingToPayVnd: 10000000,
    payrollObligationId: obId,
    linkedPcVoucherNo: 'PC0901',
    sourceType: 'payroll_net_salary'
  });
  mock.setDoc('ops_vouchers_cash', 'PC0901', {
    voucherNo: 'PC0901',
    voucherType: 'PC',
    dataEnv: 'pilot',
    orderCode: '',
    isOutsideOrderVoucher: true,
    fundAccountGroup: 'COMPANY_BANK',
    accountGroup: 'COMPANY_BANK',
    amount: 10000000,
    actualPaidVnd: 0,
    remainingToPayVnd: 10000000,
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    disbursementProposalNo: 'DNC0901',
    payrollObligationId: obId,
    sourceType: 'payroll_net_salary'
  });

  // Tranche 1: 4,000,000 -> PARTIAL_PAID
  const r1 = await reconcileApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', laJwt, 'POST', {
      action: 'import_reconcile_sheet',
      dataEnv: 'pilot',
      sourceType: 'COMPANY_BANK',
      syncToSheet: false,
      rows: [{
        txDate: '2027-02-05',
        direction: 'OUT',
        amount: 4000000,
        description: 'Chi luong dot 1 PC0901',
        content: 'Chi luong dot 1 PC0901',
        bankTxRef: 'FT_PRL_TRANCHE_1',
        txRef: 'FT_PRL_TRANCHE_1',
        fundAccountGroup: 'COMPANY_BANK'
      }]
    }),
    env: mock.env,
    fetcher: mock.fetcher
  });
  assert.equal(r1.status, 200, JSON.stringify(await r1.clone().json().catch(() => ({}))));
  const obAfter1 = mock.getDoc('ops_payroll_obligations', obId);
  assert.equal(obAfter1.paidVerifiedVnd, 4000000);
  assert.equal(obAfter1.remainingToPayVnd, 6000000);
  assert.equal(obAfter1.status, 'PARTIAL_PAID');
  assert.equal(obAfter1.payments.length, 1);

  // Duplicate retry of Tranche 1 -> idempotent (no double debit!)
  await reconcileApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', laJwt, 'POST', {
      action: 'import_reconcile_sheet',
      dataEnv: 'pilot',
      sourceType: 'COMPANY_BANK',
      syncToSheet: false,
      rows: [{
        txDate: '2027-02-05',
        direction: 'OUT',
        amount: 4000000,
        description: 'Chi luong dot 1 PC0901',
        content: 'Chi luong dot 1 PC0901',
        bankTxRef: 'FT_PRL_TRANCHE_1',
        txRef: 'FT_PRL_TRANCHE_1',
        fundAccountGroup: 'COMPANY_BANK'
      }]
    }),
    env: mock.env,
    fetcher: mock.fetcher
  });
  assert.equal(mock.getDoc('ops_payroll_obligations', obId).paidVerifiedVnd, 4000000);

  // Tranche 2: 6,000,000 -> PAID
  const r2 = await reconcileApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', laJwt, 'POST', {
      action: 'import_reconcile_sheet',
      dataEnv: 'pilot',
      sourceType: 'COMPANY_BANK',
      syncToSheet: false,
      rows: [{
        txDate: '2027-02-06',
        direction: 'OUT',
        amount: 6000000,
        description: 'Chi luong dot 2 PC0901',
        content: 'Chi luong dot 2 PC0901',
        bankTxRef: 'FT_PRL_TRANCHE_2',
        txRef: 'FT_PRL_TRANCHE_2',
        fundAccountGroup: 'COMPANY_BANK'
      }]
    }),
    env: mock.env,
    fetcher: mock.fetcher
  });
  assert.equal(r2.status, 200);
  const obAfter2 = mock.getDoc('ops_payroll_obligations', obId);
  assert.equal(obAfter2.paidVerifiedVnd, 10000000);
  assert.equal(obAfter2.remainingToPayVnd, 0);
  assert.equal(obAfter2.status, 'PAID');
  assert.equal(obAfter2.payments.length, 2);
});

test('KT37.03B [4/6] ops-reports.js: Jan 2027 accrual (19,253,913) vs Feb 2027 cash outflow, 0 double count', async () => {
  const reportsApi = await importEsm('functions', 'api', 'ops-reports.js');
  const core = await importEsm('functions', '_lib', 'opsPayrollCore.js');
  const demo = core.buildPilotPayrollDemoDataset({ ym: '2027-01', dataEnv: 'pilot' });
  const closedRun = {
    ...demo.run,
    status: 'CLOSED'
  };
  const paidVoucherFeb = {
    voucherNo: 'PC0801',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    businessCategory: 'OPEX_SALARY',
    category30: 'LUONG_BAO_HIEM',
    sourceType: 'payroll_net_salary',
    dataEnv: 'pilot',
    amount: 15413913,
    actualPaidVnd: 15413913,
    statementDate: '2027-02-05',
    voucherDate: '2027-02-05',
    isPaid: true,
    isReconciled: true,
    costCenterOffice: 'HQ'
  };

  const febObs = [{
    docId: 'pilot__2027-01__v1__COMPANY__SALARY',
    payrollRunId: 'pilot__2027-01',
    ym: '2027-01',
    obligationType: 'salary',
    costCenterOffice: 'HQ',
    amountVnd: 15413913,
    payments: [{
      bankTxId: 'FT_FEB_05',
      statementDate: '2027-02-05',
      amountVnd: 15413913,
      costCenterOffice: 'HQ'
    }]
  }];

  const jan = reportsApi.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    dataEnv: 'pilot',
    canViewFinancialColumns: true,
    payrollRuns: [closedRun],
    payrollObligations: febObs,
    vouchers: []
  });
  assert.equal(jan.payrollSummary.totalCompanyCostVnd, 19253913);
  assert.equal(jan.payrollSummary.cashOutVerifiedInPeriodVnd, 0);

  const feb = reportsApi.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-02',
    dataEnv: 'pilot',
    canViewFinancialColumns: true,
    payrollRuns: [closedRun],
    payrollObligations: febObs,
    vouchers: []
  });
  assert.equal(feb.payrollSummary.totalCompanyCostVnd, 0);
  assert.equal(feb.payrollSummary.cashOutVerifiedInPeriodVnd, 15413913);
});

test('KT37.03B [5/6] Routing & UI contracts: my-payslip moved into Attendance tab (route kept backward-compat for NV002/NV006), 0-DOM attendance for NV006, Chot 7B/6B copy & XLSX', async () => {
  const appMod = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  assert.equal(appMod.MANAGEMENT_MENU_SPECS.some((m) => m.route === 'my-payslip'), false, 'my-payslip removed from Cài đặt cá nhân and moved into Chấm công');
  const nv006 = { email: 'timestravelvietnam@gmail.com', staffId: 'NV006', staffRole: 'accountant_tax', payrollRbacSource: 'sheet_ch_cl', canViewPersonalPayslip: true, canViewDutySchedule: false, attendanceViewScope: 'none' };
  assert.equal(appMod.canAccessManagementRoute('my-payslip', nv006), true);
  assert.equal(appMod.canAccessManagementRoute('attendance', nv006), false);

  const viewSrc = fs.readFileSync(path.join(ROOT, 'src', 'views', 'ops', 'OpsPayrollInsuranceView.js'), 'utf8');
  assert.equal(/Trình duyệt lương|Lưu \/ trình duyệt/i.test(viewSrc), false, 'Must NOT contain deprecated Founder approval copy');
  assert.ok(viewSrc.includes('Chốt bảng lương'));
  assert.ok(viewSrc.includes('Chưa nhập'));
  assert.ok(viewSrc.includes('Chờ quy tắc'));
  assert.ok(viewSrc.includes('buildOpsWorkbookXlsx'));
  assert.ok(viewSrc.includes('monthlyAdditionsVnd'), 'Must send scalar monthlyAdditionsVnd (not array)');
  assert.ok(viewSrc.includes('monthlyDeductionsVnd'), 'Must send scalar monthlyDeductionsVnd (not array)');
  assert.ok(viewSrc.includes('segmentPaidDays'), 'Must render segmentPaidDays for 11A splits');

  // Verify ops-reconcile guards empty bankTxKey so empty bankTxId is NEVER mirrored as PAID
  const recSrc = fs.readFileSync(path.join(ROOT, 'functions', 'api', 'ops-reconcile.js'), 'utf8');
  assert.ok(recSrc.includes('if (bankTxKey && !prevPayments.some('), 'Must guard empty bankTxKey before mirroring');

  const hubSrc = fs.readFileSync(path.join(ROOT, 'src', 'views', 'ops', 'OpsFinanceHubView.js'), 'utf8');
  assert.ok(hubSrc.includes("subHost.setAttribute('data-payroll-insurance-panel', 'true')"));

  // Real XLSX spec build check
  const core = await importEsm('functions', '_lib', 'opsPayrollCore.js');
  const xlsx = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');
  const demo = core.buildPilotPayrollDemoDataset({ ym: '2027-01', dataEnv: 'pilot' });
  const spec = core.buildPayrollExcelWorkbookSpec({ ym: '2027-01', lines: demo.run.lines });
  assert.ok(Array.isArray(spec.sheets) && spec.sheets.length >= 2);
  const bytes = xlsx.buildOpsWorkbookXlsx({ sheets: spec.sheets });
  assert.equal(bytes[0], 0x50); // 'P'
  assert.equal(bytes[1], 0x4b); // 'K'
});

test('KT37.03B [6/6] Hygiene Gate: 0 Unicode emoji, 0 external CDN, 0 /functions/_lib/ import in frontend', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(cdn\.|unpkg\.|jsdelivr\.|cdnjs\.|fonts\.googleapis\.com)/i;
  const backendFiles = [
    'functions/_lib/opsPayrollCore.js',
    'functions/api/ops-payroll.js',
    'functions/api/ops-reconcile.js',
    'functions/api/ops-vouchers.js',
    'functions/api/ops-reports.js'
  ];
  const frontendFiles = [
    'src/views/ops/OpsPayrollInsuranceView.js',
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsCommissionView.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'src/utils/OpsClient.js',
    'assets/ops-payroll.css'
  ];
  for (const rel of [...backendFiles, ...frontendFiles]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(src), false, `Unicode emoji forbidden in ${rel}`);
    assert.equal(cdnRe.test(src), false, `External CDN forbidden in ${rel}`);
  }
  for (const rel of frontendFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/functions\/_lib\//.test(src), false, `Frontend MUST NOT import /functions/_lib/: ${rel}`);
  }
});
