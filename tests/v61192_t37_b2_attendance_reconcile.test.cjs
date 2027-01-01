/**
 * v6.11.92 (Thẻ 37 — Đợt 2/4 `b2`): Comprehensive Integration & Regression Suite
 * Covers KT37.01 (Daily/Monthly/My Attendance/OT 0.5-1/Calendar-Year Leave Q3=A)
 * and KT37.03 (Reconcile/Mismatch Auto-Resolve/Permanent Lock 7B/Payroll Draft Skeleton).
 * Zero external network calls (uses in-memory Firestore REST mock).
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const REPO_ROOT = path.resolve(__dirname, '..');

async function importEsm(...relParts) {
  return import(pathToFileURL(path.join(REPO_ROOT, ...relParts)).href);
}

/* ============================================================================
 * Minimal In-Memory Firestore REST Mock (supports GET/PATCH/batchGet/list/tx)
 * ============================================================================ */
function encodeFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return { integerValue: String(v) };
    return { doubleValue: v };
  }
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeFsValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = encodeFsValue(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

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

function decodeFsDoc(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) {
    out[k] = decodeFsValue(v);
  }
  return out;
}

function createMockFirestoreEnv(edgeAuth, initialDocs = {}) {
  const projectId = 'timestravelctv';
  const basePrefix = `projects/${projectId}/databases/(default)/documents`;
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'kid-t37-b2-att';
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  const store = new Map();
  let failOnceOrMatch = null;
  let txSeq = 1;

  function put(col, id, obj) {
    store.set(`${col}/${id}`, structuredClone(obj));
  }
  for (const [key, obj] of Object.entries(initialDocs)) {
    store.set(key, structuredClone(obj));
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

  let fetchCount = 0;
  const fetcher = async (urlRaw, init = {}) => {
    fetchCount += 1;
    const url = String(urlRaw || '');
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return makeJsonRes({ access_token: 'mock-sa-token', expires_in: 3600 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return makeJsonRes({ keys: [pubJwk] });
    }

    if (typeof failOnceOrMatch === 'function') {
      const injected = failOnceOrMatch(url, method, init);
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
      return makeJsonRes({ writeResults: (body.writes || []).map(() => ({ updateTime: new Date().toISOString() })) });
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
          const expect = decodeFsValue(f.value);
          if (obj[f.field.fieldPath] !== expect) continue;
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
          if (!store.has(`${col}/${id}`)) return makeJsonRes({ error: { status: 'NOT_FOUND' } }, 404);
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
    fetcher,
    mintJwt,
    setFailureHook: (fn) => { failOnceOrMatch = fn; },
    getFetchCount: () => fetchCount,
    resetFetchCount: () => { fetchCount = 0; }
  };
}

function makeAdminDoc(overrides = {}) {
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
    attendanceViewScope: 'own',
    canMarkAttendance: false,
    attendanceMarkOffice: '',
    canReconcileAttendance: false,
    canCloseCompanyAttendance: false,
    canAdjustAnnualLeave: false,
    attendanceOffice: 'VPHN',
    costCenterOffice: 'VPHN',
    canViewDutySchedule: true,
    canManageDutySchedule: false,
    permissions: {},
    ...overrides
  };
}

test('T37-B2 [TC01] Pure Core: X/X/2/K/P/NL, OFF_DAY, future dates, OT 0.5/1 independence & invalid codes', async () => {
  const core = await importEsm('functions', '_lib', 'opsAttendanceCore.js');

  const duty = core.normalizeDutyScheduleInput('2027-01', {
    saturdays: {
      '2027-01-02': [],
      '2027-01-09': ['VPPT'],
      '2027-01-16': ['VPĐN'],
      '2027-01-23': ['VPHN', 'VPPT', 'VPĐN'],
      '2027-01-30': ['VPHN']
    },
    companyEvents: [
      { date: '2027-01-01', type: 'HOLIDAY', label: 'Tết Dương lịch' }
    ]
  });

  const staff = {
    staffId: 'NV007',
    name: 'Nguyễn Thị Phương Linh',
    active: true,
    attendanceOffice: 'VPPT',
    costCenterOffice: 'HQ',
    sheetOrder: 1
  };

  // Suppose today = 2027-01-12 (days 1..12 realized; 13..31 future — must NOT auto-fill X!)
  const summary = core.computeStaffMonthSummary({
    ym: '2027-01',
    staff,
    dutySchedule: duty,
    todayVnIso: '2027-01-12',
    monthDoc: {
      days: {
        '2027-01-04': { code: 'X/2', overtime: 0.5, overtimeReason: 'Trực đơn gấp' },
        '2027-01-05': { code: 'P' },
        '2027-01-06': { code: 'K' },
        '2027-01-07': { code: 'X', overtime: 1, overtimeReason: 'Hỗ trợ đoàn lớn' }
      }
    }
  });

  // Realized days 1..12 in Jan 2027 for VPPT:
  // 01(Fri NL)=NL, 02(Sat off)=OFF, 03(Sun)=OFF, 04=X/2, 05=P, 06=K, 07=X, 08=X, 09(Sat VPPT)=X, 10(Sun)=OFF, 11=X, 12=X
  assert.equal(summary.holidayDays, 1, '01/01 NL = 1');
  assert.equal(summary.annualLeaveDays, 1, '05/01 P = 1');
  assert.equal(summary.unpaidLeaveDays, 1, '06/01 K = 1');
  assert.equal(summary.actualWorkDays, 5.5, '04(0.5)+07(1)+08(1)+09(1)+11(1)+12(1) = 5.5');
  assert.equal(summary.paidDays, 7.5, 'E = 5.5 + 1(NL) + 1(P) = 7.5');
  assert.equal(summary.overtimeDays, 1.5, 'OT = 0.5 + 1 = 1.5 (strictly separate from E)');
  assert.equal(summary.standardDays, 23, 'Jan 2027 VPPT standardDays = 23');
  assert.equal(summary.daysByDate['2027-01-13'].code, '', 'Future workday MUST remain blank, never auto-filled X');
  assert.equal(summary.daysByDate['2027-01-02'].code, 'OFF', 'Unscheduled Saturday MUST be OFF');
  assert.equal(summary.costCenterOffice, 'HQ', 'NV007 costCenterOffice must remain HQ (Trụ sở)');

  // Legacy / invalid codes MUST be flagged and never auto-converted
  const badSummary = core.computeStaffMonthSummary({
    ym: '2027-01',
    staff,
    dutySchedule: duty,
    todayVnIso: '2027-01-12',
    monthDoc: {
      days: {
        '2027-01-08': { code: 'P/2' },
        '2027-01-11': { code: '1/2' }
      }
    }
  });
  assert.equal(badSummary.invalidCodes.length, 2, 'Must flag P/2 and 1/2 as invalid codes');
  assert.ok(badSummary.errorReasons.length >= 1);
});

test('T37-B2 [TC02] Pure Core: Calendar-Year Annual Leave (Q3=A), Seniority +1/5y, Zero Auto-Carry & CSV Safe Escape', async () => {
  const core = await importEsm('functions', '_lib', 'opsAttendanceCore.js');

  assert.equal(core.computeCalendarYearLeaveEntitlement({ year: 2027, leaveStartDate: '' }).status, 'NEEDS_START_DATE');
  // Joined 2027-03-10 -> March has 22 days >= 15 -> 1 + 9 = 10 round days
  const j10 = core.computeCalendarYearLeaveEntitlement({ year: 2027, leaveStartDate: '2027-03-10' });
  assert.equal(j10.status, 'OK');
  assert.equal(j10.entitledDays, 10);
  // Joined 2027-03-25 -> March has 7 days < 15 -> 0 + 9 = 9 round days
  const j25 = core.computeCalendarYearLeaveEntitlement({ year: 2027, leaveStartDate: '2027-03-25' });
  assert.equal(j25.entitledDays, 9);
  // Joined 2022-05-10 -> 5 full years by 2027-12-31 -> 12 + 1 = 13 days
  const sr5 = core.computeCalendarYearLeaveEntitlement({ year: 2027, leaveStartDate: '2022-05-10' });
  assert.equal(sr5.bonusDays, 1);
  assert.equal(sr5.entitledDays, 13);

  // Leave balance formula
  const bal = core.computeLeaveBalance({
    entitledDays: 12,
    adjustments: [{ delta: 1 }, { delta: -2 }],
    usedByMonth: { '01': 3 }
  });
  assert.equal(bal.adjustmentTotal, -1);
  assert.equal(bal.usedTotal, 3);
  assert.equal(bal.remainingDays, 8);

  // KT37.04 #10 exact mismatch auto-resolution rules
  const openReq = {
    status: 'OPEN',
    staffId: 'NV007',
    date: '2027-01-08',
    expectedCode: 'P',
    expectedOvertime: null
  };
  assert.equal(core.doesCellSaveResolveMismatchRequest(openReq, { staffId: 'NV007', date: '2027-01-07', code: 'P', overtime: 0 }), false, 'Different date must NOT resolve');
  assert.equal(core.doesCellSaveResolveMismatchRequest(openReq, { staffId: 'NV007', date: '2027-01-08', code: 'X', overtime: 0 }), false, 'Re-saving X must NOT resolve');
  assert.equal(core.doesCellSaveResolveMismatchRequest(openReq, { staffId: 'NV007', date: '2027-01-08', code: 'K', overtime: 0 }), false, 'Saving K must NOT resolve');
  assert.equal(core.doesCellSaveResolveMismatchRequest(openReq, { staffId: 'NV007', date: '2027-01-08', code: 'P', overtime: 0 }), true, 'Exact NV007 + 2027-01-08 + P MUST resolve');

  // CSV formula-injection neutralization + UTF-8 BOM
  const csv = core.generateAttendanceMonthlyCsv({
    ym: '2027-01',
    rows: [{
      staffId: 'NV007',
      name: '=CMD("calc")',
      attendanceOfficeLabel: 'Phú Thọ',
      daysByDate: { '2027-01-04': { code: 'X/2', overtime: 0.5 } },
      actualWorkDays: 10.5,
      unpaidLeaveDays: 0,
      holidayDays: 1,
      annualLeaveDays: 1,
      overtimeDays: 0.5,
      paidDays: 12.5,
      standardDays: 23
    }]
  });
  assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
  assert.ok(csv.includes("'=CMD"), 'CSV must neutralize leading formula characters');
  assert.ok(csv.includes('X/2 (+0.5 OT)'));
});

test('T37-B2 [TC03] Authenticated API End-to-End: RBAC, NV007 Dedupe (19: 5/6/8), Fail-Closed 503, Early Close, KT37.04 #10, VERIFY_ONLY & Lock 7B', async (t) => {
  // Pin deterministic mid-month date: 2027-01-15 (VN time: 2027-01-15 11:00)
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 15, 4, 0, 0) });

  const opsAtt = await importEsm('functions', 'api', 'ops-attendance.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const C = opsSchema.OPS_COLLECTIONS;

  const mock = createMockFirestoreEnv(edgeAuth);
  mock.put(C.SYSTEM_CONFIG, 'default', { activeDataEnv: 'pilot', attendanceEnabledLive: true });

  // 19 counted active staff (5 VPHN + 6 VPPT + 8 VPĐN) + duplicate NV007 mirror + non-counted HQ roles
  const keyStaff = [
    { staffId: 'NV001', name: 'Mai Khánh Linh', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true, branchCode: 'HQ', attendanceViewScope: 'all', attendanceOffice: 'NONE', costCenterOffice: 'HQ', canViewDutySchedule: true, sheetOrder: 1 },
    { staffId: 'NV005', name: 'Nguyễn Thị Lan Anh', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general', branchCode: 'HQ', attendanceViewScope: 'all', attendanceOffice: 'NONE', costCenterOffice: 'HQ', canViewDutySchedule: true, canReconcileAttendance: true, canCloseCompanyAttendance: true, canAdjustAnnualLeave: true, sheetOrder: 2 },
    { staffId: 'NV006', name: 'Đỗ Thị Bích Thơm', email: 'timestravelvietnam@gmail.com', role: 'accountant_tax', accountingSubrole: 'accountant_tax', branchCode: 'HQ', attendanceViewScope: 'none', attendanceOffice: 'NONE', costCenterOffice: 'HQ', canViewDutySchedule: false, sheetOrder: 3 },
    { staffId: 'NV007', name: 'Nguyễn Thị Phương Linh', email: 'ados@timestravel.vn', role: 'accountant_payment', branchCode: 'HQ', attendanceViewScope: 'all', attendanceOffice: 'VPPT', costCenterOffice: 'HQ', canViewDutySchedule: true, canManageDutySchedule: true, canMarkAttendance: true, attendanceMarkOffice: 'VPPT', leaveStartDate: '2025-01-01', sheetOrder: 4 },
    { docSuffix: 'MIRROR', staffId: 'NV007', name: 'Nguyễn Thị Phương Linh (Mirror)', email: 'agm.timestravel@gmail.com', role: 'accountant_payment', branchCode: 'HQ', attendanceViewScope: 'all', attendanceOffice: 'VPPT', costCenterOffice: 'HQ', canViewDutySchedule: true, canManageDutySchedule: true, canMarkAttendance: true, attendanceMarkOffice: 'VPPT', sheetOrder: 4 },
    // VPHN (5 counted)
    { staffId: 'NV019', name: 'Bùi Thị Thúy Chinh', email: 'ceohn@timestravel.vn', role: 'manager', branchCode: 'VPHN', attendanceViewScope: 'branch', attendanceOffice: 'VPHN', costCenterOffice: 'VPHN', canViewDutySchedule: true, canMarkAttendance: true, attendanceMarkOffice: 'VPHN', sheetOrder: 10 },
    { staffId: 'NV021', name: 'Hoa Hồng Trang', email: 'smhn@timestravel.vn', role: 'sales', branchCode: 'VPHN', attendanceViewScope: 'own', attendanceOffice: 'VPHN', costCenterOffice: 'VPHN', canViewDutySchedule: true, sheetOrder: 11 },
    { staffId: 'NV022', name: 'Sales HN 2', email: 'hn2@timestravel.vn', role: 'sales', branchCode: 'VPHN', attendanceOffice: 'VPHN', costCenterOffice: 'VPHN', sheetOrder: 12 },
    { staffId: 'NV023', name: 'Sales HN 3', email: 'hn3@timestravel.vn', role: 'sales', branchCode: 'VPHN', attendanceOffice: 'VPHN', costCenterOffice: 'VPHN', sheetOrder: 13 },
    { staffId: 'NV024', name: 'Sales HN 4', email: 'hn4@timestravel.vn', role: 'sales', branchCode: 'VPHN', attendanceOffice: 'VPHN', costCenterOffice: 'VPHN', sheetOrder: 14 },
    // VPPT (NV007 + 5 = 6 counted)
    { staffId: 'NV031', name: 'Staff PT 1', email: 'pt1@timestravel.vn', role: 'sales', branchCode: 'VPPT', attendanceOffice: 'VPPT', costCenterOffice: 'VPPT', sheetOrder: 21 },
    { staffId: 'NV032', name: 'Staff PT 2', email: 'pt2@timestravel.vn', role: 'sales', branchCode: 'VPPT', attendanceOffice: 'VPPT', costCenterOffice: 'VPPT', sheetOrder: 22 },
    { staffId: 'NV033', name: 'Staff PT 3', email: 'pt3@timestravel.vn', role: 'sales', branchCode: 'VPPT', attendanceOffice: 'VPPT', costCenterOffice: 'VPPT', sheetOrder: 23 },
    { staffId: 'NV034', name: 'Staff PT 4', email: 'pt4@timestravel.vn', role: 'sales', branchCode: 'VPPT', attendanceOffice: 'VPPT', costCenterOffice: 'VPPT', sheetOrder: 24 },
    { staffId: 'NV035', name: 'Staff PT 5', email: 'pt5@timestravel.vn', role: 'sales', branchCode: 'VPPT', attendanceOffice: 'VPPT', costCenterOffice: 'VPPT', sheetOrder: 25 },
    // VPĐN (8 counted)
    { staffId: 'NV041', name: 'Staff DN 1', email: 'dn1@timestravel.vn', role: 'op', branchCode: 'VPĐN', attendanceOffice: 'VPĐN', costCenterOffice: 'VPĐN', canMarkAttendance: true, attendanceMarkOffice: 'VPĐN', attendanceViewScope: 'branch', sheetOrder: 31 },
    { staffId: 'NV042', name: 'Staff DN 2', email: 'dn2@timestravel.vn', role: 'sales', branchCode: 'VPĐN', attendanceOffice: 'VPĐN', costCenterOffice: 'VPĐN', sheetOrder: 32 },
    { staffId: 'NV043', name: 'Staff DN 3', email: 'dn3@timestravel.vn', role: 'sales', branchCode: 'VPĐN', attendanceOffice: 'VPĐN', costCenterOffice: 'VPĐN', sheetOrder: 33 },
    { staffId: 'NV044', name: 'Staff DN 4', email: 'dn4@timestravel.vn', role: 'sales', branchCode: 'VPĐN', attendanceOffice: 'VPĐN', costCenterOffice: 'VPĐN', sheetOrder: 34 },
    { staffId: 'NV045', name: 'Staff DN 5', email: 'dn5@timestravel.vn', role: 'sales', branchCode: 'VPĐN', attendanceOffice: 'VPĐN', costCenterOffice: 'VPĐN', sheetOrder: 35 },
    { staffId: 'NV046', name: 'Staff DN 6', email: 'dn6@timestravel.vn', role: 'sales', branchCode: 'VPĐN', attendanceOffice: 'VPĐN', costCenterOffice: 'VPĐN', sheetOrder: 36 },
    { staffId: 'NV047', name: 'Staff DN 7', email: 'dn7@timestravel.vn', role: 'sales', branchCode: 'VPĐN', attendanceOffice: 'VPĐN', costCenterOffice: 'VPĐN', sheetOrder: 37 },
    { staffId: 'NV048', name: 'Staff DN 8', email: 'dn8@timestravel.vn', role: 'sales', branchCode: 'VPĐN', attendanceOffice: 'VPĐN', costCenterOffice: 'VPĐN', sheetOrder: 38 }
  ];

  const actorByEmail = new Map();
  for (const s of keyStaff) {
    const { docSuffix, ...fields } = s;
    const pilotDoc = makeAdminDoc({ ...fields, dataEnv: 'pilot', status: 'ĐANG LÀM', active: true });
    const liveDoc = makeAdminDoc({ ...fields, dataEnv: 'live', status: 'ĐANG LÀM', active: true });
    const idBase = docSuffix ? `${s.staffId}_${docSuffix}` : s.staffId;
    mock.put(C.STAFF_PROFILES, `pilot__${idBase}`, pilotDoc);
    mock.put(C.STAFF_PROFILES, `live__${idBase}`, liveDoc);
    mock.put('portal_admins', s.email, pilotDoc);
    actorByEmail.set(s.email, pilotDoc);
  }

  const jwtCache = new Map();
  async function tokenFor(email) {
    if (!jwtCache.has(email)) {
      const a = actorByEmail.get(email) || { email, role: 'sales', isSuperAdmin: false };
      jwtCache.set(email, await mock.mintJwt({ email, role: a.role, isSuperAdmin: a.isSuperAdmin }));
    }
    return jwtCache.get(email);
  }

  async function reqAs(email, method, pathAndQuery, body = null) {
    const headers = new Headers({ Origin: 'https://ctv.timestravel.vn' });
    if (email) {
      const tok = await tokenFor(email);
      headers.set('Authorization', `Bearer ${tok}`);
    }
    if (body !== null) headers.set('Content-Type', 'application/json');
    const req = new Request(`https://ctv.timestravel.vn${pathAndQuery}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined
    });
    const ctx = { request: req, env: mock.env, fetcher: mock.fetcher };
    const res = method === 'GET' ? await opsAtt.onRequestGet(ctx) : await opsAtt.onRequestPost(ctx);
    const json = await res.json();
    return { status: res.status, json };
  }

  // 1. Unauthenticated fails closed 401
  {
    const r = await reqAs('', 'GET', '/api/ops-attendance?action=daily&date=2026-12-08');
    assert.equal(r.status, 401);
    assert.equal(r.json.ok, false);
  }

  // 2. NV006 Tax Accountant -> 403 on ALL actions (GET & POST)
  for (const q of [
    '/api/ops-attendance?action=bootstrap&ym=2026-12',
    '/api/ops-attendance?action=duty_schedule&ym=2026-12',
    '/api/ops-attendance?action=daily&date=2026-12-08',
    '/api/ops-attendance?action=monthly&ym=2026-12',
    '/api/ops-attendance?action=my_attendance&ym=2026-12',
    '/api/ops-attendance?action=leave_ledger&year=2026',
    '/api/ops-attendance?action=reconcile&ym=2026-12',
    '/api/ops-attendance?action=export_monthly&ym=2026-12'
  ]) {
    const r = await reqAs('timestravelvietnam@gmail.com', 'GET', q);
    assert.equal(r.status, 403, `NV006 GET ${q} must be 403`);
    assert.equal(r.json.error, 'ATTENDANCE_FORBIDDEN');
  }
  for (const p of [
    { action: 'save_duty_schedule', ym: '2026-12', saturdays: {}, companyEvents: [] },
    { action: 'save_daily_batch', ym: '2026-12', changes: [{ staffId: 'NV007', date: '2026-12-08', code: 'X' }] },
    { action: 'save_leave_start_date', year: 2026, staffId: 'NV007', leaveStartDate: '2025-01-01' },
    { action: 'save_leave_adjustment', year: 2026, staffId: 'NV007', delta: 1, effectiveDate: '2026-12-01', reason: 'Test' },
    { action: 'flag_mismatch', ym: '2026-12', staffId: 'NV007', date: '2026-12-08', reason: 'Test', expectedCode: 'P' },
    { action: 'resolve_mismatch_manual', ym: '2026-12', reqId: 'REQ_X', resolutionNote: 'Done' },
    { action: 'close_company_attendance', ym: '2026-12' }
  ]) {
    const r = await reqAs('timestravelvietnam@gmail.com', 'POST', '/api/ops-attendance', p);
    assert.equal(r.status, 403, `NV006 POST ${p.action} must be 403`);
  }

  // 3. Founder (isSuperAdmin=true) -> 403 on all write/lock/reopen endpoints (non-bypassable)
  for (const p of [
    { action: 'save_duty_schedule', ym: '2026-12', saturdays: {}, companyEvents: [] },
    { action: 'save_daily_batch', ym: '2026-12', changes: [{ staffId: 'NV007', date: '2026-12-08', code: 'X' }] },
    { action: 'save_leave_adjustment', year: 2026, staffId: 'NV007', delta: 1, effectiveDate: '2026-12-01', reason: 'Bypass try' },
    { action: 'flag_mismatch', ym: '2026-12', staffId: 'NV007', date: '2026-12-08', reason: 'Bypass try', expectedCode: 'P' },
    { action: 'resolve_mismatch_manual', ym: '2026-12', reqId: 'REQ_X', resolutionNote: 'Bypass try' },
    { action: 'close_company_attendance', ym: '2026-12' },
    { action: 'reopen_attendance', ym: '2026-12' },
    { action: 'unlock_attendance', ym: '2026-12' }
  ]) {
    const r = await reqAs('founder@timestravel.vn', 'POST', '/api/ops-attendance', p);
    assert.equal(r.status, 403, `Founder POST ${p.action} must be 403`);
    if (p.action === 'reopen_attendance' || p.action === 'unlock_attendance') {
      assert.equal(r.json.error, 'ATTENDANCE_PERMANENTLY_LOCKED');
    }
  }

  // 4. P1-6 Missing duty schedule guard on save_daily_batch -> 409 DUTY_SCHEDULE_MISSING
  {
    const r = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_daily_batch',
      ym: '2026-12',
      changes: [{ staffId: 'NV007', date: '2026-12-08', code: 'X' }]
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'DUTY_SCHEDULE_MISSING');
  }

  // 5. Phương Linh (NV007, BS=true) saves duty schedules for 2026-12 and 2027-01
  {
    const d12 = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_duty_schedule',
      ym: '2026-12',
      saturdays: {
        '2026-12-05': ['VPHN'],
        '2026-12-12': ['VPPT'],
        '2026-12-19': ['VPĐN'],
        '2026-12-26': ['VPHN', 'VPPT', 'VPĐN']
      },
      companyEvents: []
    });
    assert.equal(d12.status, 200);
    const d01 = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_duty_schedule',
      ym: '2027-01',
      saturdays: {
        '2027-01-02': [],
        '2027-01-09': ['VPPT'],
        '2027-01-16': ['VPĐN'],
        '2027-01-23': ['VPHN', 'VPPT', 'VPĐN'],
        '2027-01-30': ['VPHN']
      },
      companyEvents: [{ date: '2027-01-01', type: 'HOLIDAY', label: 'Tết Dương lịch' }]
    });
    assert.equal(d01.status, 200);
    assert.equal(d01.json.standardWorkdaysByOffice.VPHN.standardDays, 23);
  }

  // 6. NV007 deduplicated roster: 19 active counted staff (5 VPHN / 6 VPPT / 8 VPĐN), prefers ados@timestravel.vn
  {
    const m = await reqAs('founder@timestravel.vn', 'GET', '/api/ops-attendance?action=monthly&ym=2026-12');
    assert.equal(m.status, 200);
    assert.equal(m.json.totalCount, 19);
    const counts = { VPHN: 0, VPPT: 0, 'VPĐN': 0 };
    for (const row of m.json.rows) counts[row.attendanceOffice] += 1;
    assert.deepEqual(counts, { VPHN: 5, VPPT: 6, 'VPĐN': 8 });
    const nv007Rows = m.json.rows.filter((r) => r.staffId === 'NV007');
    assert.equal(nv007Rows.length, 1);
    assert.equal(nv007Rows[0].email, 'ados@timestravel.vn');
    assert.equal(nv007Rows[0].costCenterOffice, 'HQ');
  }

  // 7. Phương Linh marks VPPT OK, gets 403 on VPHN
  {
    const ok = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_daily_batch',
      ym: '2026-12',
      changes: [{ staffId: 'NV007', date: '2026-12-08', code: 'X' }]
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.savedCount, 1);

    const deny = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_daily_batch',
      ym: '2026-12',
      changes: [{ staffId: 'NV019', date: '2026-12-08', code: 'X' }]
    });
    assert.equal(deny.status, 403);
    assert.equal(deny.json.error, 'ATTENDANCE_FORBIDDEN');
  }

  // 8. P1-4 my_attendance foreign staffId -> 403; own -> 200
  {
    const selfOk = await reqAs('smhn@timestravel.vn', 'GET', '/api/ops-attendance?action=my_attendance&ym=2026-12&staffId=NV021');
    assert.equal(selfOk.status, 200);
    assert.equal(selfOk.json.staff.staffId, 'NV021');

    const foreign = await reqAs('smhn@timestravel.vn', 'GET', '/api/ops-attendance?action=my_attendance&ym=2026-12&staffId=NV007');
    assert.equal(foreign.status, 403);
    assert.equal(foreign.json.error, 'ATTENDANCE_FORBIDDEN');
  }

  // 9. P1-5 Branch manager cross-office daily/monthly/export_monthly -> 403 (no silent clamp)
  {
    const okOwn = await reqAs('ceohn@timestravel.vn', 'GET', '/api/ops-attendance?action=daily&date=2026-12-08&office=VPHN');
    assert.equal(okOwn.status, 200);
    assert.equal(okOwn.json.selectedOffice, 'VPHN');

    for (const q of [
      '/api/ops-attendance?action=daily&date=2026-12-08&office=VPPT',
      '/api/ops-attendance?action=monthly&ym=2026-12&office=VPPT',
      '/api/ops-attendance?action=monthly&ym=2026-12&office=all',
      '/api/ops-attendance?action=export_monthly&ym=2026-12&office=VPĐN'
    ]) {
      const deny = await reqAs('ceohn@timestravel.vn', 'GET', q);
      assert.equal(deny.status, 403, `Branch manager ${q} must be 403`);
      assert.equal(deny.json.error, 'ATTENDANCE_FORBIDDEN');
    }
  }

  // 10. P0-1 Transient Firestore 500 Fail-Closed (NEVER locks or fakes data!)
  {
    mock.setFailureHook((url, method) => {
      if (method === 'GET' && url.includes(`/${C.ATTENDANCE_REQUESTS}?`)) {
        return new Response(JSON.stringify({ error: { status: 'UNAVAILABLE' } }), { status: 500 });
      }
      return null;
    });
    const rClose = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'close_company_attendance',
      ym: '2026-12'
    });
    assert.equal(rClose.status, 503);
    assert.equal(rClose.json.error, 'ATTENDANCE_DATA_READ_FAILED');
    assert.equal(mock.store.has(`${C.ATTENDANCE_CLOSURES}/pilot__2026-12`), false, 'Must NOT lock month on transient read failure');

    mock.setFailureHook((url, method) => {
      if (method === 'GET' && url.includes(`/${C.ATTENDANCE_MONTHS}?`)) {
        return new Response(JSON.stringify({ error: { status: 'INTERNAL' } }), { status: 500 });
      }
      return null;
    });
    const rDaily = await reqAs('dieuhanh.timestravel@gmail.com', 'GET', '/api/ops-attendance?action=daily&date=2026-12-08');
    assert.equal(rDaily.status, 503);
    assert.equal(rDaily.json.error, 'ATTENDANCE_DATA_READ_FAILED');
    const rSave = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_daily_batch',
      ym: '2026-12',
      changes: [{ staffId: 'NV007', date: '2026-12-08', code: 'P' }]
    });
    assert.equal(rSave.status, 503);
    assert.equal(rSave.json.error, 'ATTENDANCE_DATA_READ_FAILED');
    mock.setFailureHook(null);
  }

  // 11. P0-3 KT37.04 #10 Loop: X -> P, single-count P deduction, VERIFY_ONLY & resolve_mismatch_manual
  {
    // Bogus code rejected
    const badFlag = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'flag_mismatch',
      ym: '2026-12',
      staffId: 'NV007',
      date: '2026-12-08',
      reason: 'Invalid code test',
      expectedCode: 'N'
    });
    assert.equal(badFlag.status, 400);
    assert.equal(badFlag.json.error, 'INVALID_ATTENDANCE_CODE');

    // Exact mismatch X -> P
    const flagP = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'flag_mismatch',
      ym: '2026-12',
      staffId: 'NV007',
      date: '2026-12-08',
      reason: 'Đơn phép năm đã duyệt',
      expectedCode: 'P'
    });
    assert.equal(flagP.status, 200);
    const reqPId = flagP.json.request.docId;
    assert.equal(flagP.json.request.status, 'OPEN');

    // Wrong date (2026-12-07 = P) -> 2026-12-08 stays OPEN
    const wrongDate = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_daily_batch',
      ym: '2026-12',
      changes: [{ staffId: 'NV007', date: '2026-12-07', code: 'P' }]
    });
    assert.equal(wrongDate.status, 200);
    assert.equal(wrongDate.json.resolvedRequestIds.length, 0);
    assert.equal(mock.store.get(`${C.ATTENDANCE_REQUESTS}/${reqPId}`).status, 'OPEN');
    // Revert 2026-12-07 back to X
    await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_daily_batch',
      ym: '2026-12',
      changes: [{ staffId: 'NV007', date: '2026-12-07', code: 'X' }]
    });

    // Save X on 2026-12-08 -> stays OPEN
    const saveX = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_daily_batch',
      ym: '2026-12',
      changes: [{ staffId: 'NV007', date: '2026-12-08', code: 'X' }]
    });
    assert.equal(saveX.json.resolvedRequestIds.length, 0);
    assert.equal(mock.store.get(`${C.ATTENDANCE_REQUESTS}/${reqPId}`).status, 'OPEN');

    // Save K on 2026-12-08 -> stays OPEN
    const saveK = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_daily_batch',
      ym: '2026-12',
      changes: [{ staffId: 'NV007', date: '2026-12-08', code: 'K' }]
    });
    assert.equal(saveK.json.resolvedRequestIds.length, 0);
    assert.equal(mock.store.get(`${C.ATTENDANCE_REQUESTS}/${reqPId}`).status, 'OPEN');

    // Save exact P on 2026-12-08 -> AUTO-RESOLVES, single-count P deduction (= 1)
    const saveP = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_daily_batch',
      ym: '2026-12',
      changes: [{ staffId: 'NV007', date: '2026-12-08', code: 'P' }]
    });
    assert.equal(saveP.status, 200);
    assert.deepEqual(saveP.json.resolvedRequestIds, [reqPId]);
    assert.equal(mock.store.get(`${C.ATTENDANCE_REQUESTS}/${reqPId}`).status, 'RESOLVED');
    const leaveAfter1 = mock.store.get(`${C.LEAVE_LEDGERS}/pilot__2026__NV007`);
    assert.equal(leaveAfter1.usedByMonth['2026-12'], 1);
    assert.equal(leaveAfter1.usedTotal, 1);

    // Re-save P -> still single-count (= 1)
    await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_daily_batch',
      ym: '2026-12',
      changes: [{ staffId: 'NV007', date: '2026-12-08', code: 'P' }]
    });
    assert.equal(mock.store.get(`${C.LEAVE_LEDGERS}/pilot__2026__NV007`).usedTotal, 1);

    // VERIFY_ONLY & empty expectedCode stay OPEN after valid cell save until resolve_mismatch_manual
    const flagV1 = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'flag_mismatch',
      ym: '2026-12',
      staffId: 'NV007',
      date: '2026-12-09',
      reason: 'Kiểm tra lại chứng từ',
      expectedCode: 'VERIFY_ONLY'
    });
    assert.equal(flagV1.status, 200);
    assert.equal(flagV1.json.request.expectedCode, 'VERIFY_ONLY');

    const flagV2 = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'flag_mismatch',
      ym: '2026-12',
      staffId: 'NV007',
      date: '2026-12-10',
      reason: 'Kiểm tra không có mã đích',
      expectedCode: ''
    });
    assert.equal(flagV2.status, 200);
    assert.equal(flagV2.json.request.expectedCode, 'VERIFY_ONLY');

    const saveV = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'save_daily_batch',
      ym: '2026-12',
      changes: [
        { staffId: 'NV007', date: '2026-12-09', code: 'X' },
        { staffId: 'NV007', date: '2026-12-10', code: 'X' }
      ]
    });
    assert.equal(saveV.status, 200);
    assert.equal(saveV.json.resolvedRequestIds.length, 0);
    assert.equal(mock.store.get(`${C.ATTENDANCE_REQUESTS}/${flagV1.json.request.docId}`).status, 'OPEN');
    assert.equal(mock.store.get(`${C.ATTENDANCE_REQUESTS}/${flagV2.json.request.docId}`).status, 'OPEN');

    // Non-CD denied manual resolve
    const nonCdRes = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
      action: 'resolve_mismatch_manual',
      ym: '2026-12',
      reqId: flagV1.json.request.reqId,
      resolutionNote: 'Tự duyệt'
    });
    assert.equal(nonCdRes.status, 403);

    // Short note rejected
    const badNote = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'resolve_mismatch_manual',
      ym: '2026-12',
      reqId: flagV1.json.request.reqId,
      resolutionNote: 'a'
    });
    assert.equal(badNote.status, 400);

    // Missing req -> 404
    const missRes = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'resolve_mismatch_manual',
      ym: '2026-12',
      reqId: 'REQ_DOES_NOT_EXIST',
      resolutionNote: 'Đã xác minh'
    });
    assert.equal(missRes.status, 404);

    // CD resolves both VERIFY_ONLY requests manually
    const man1 = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'resolve_mismatch_manual',
      ym: '2026-12',
      reqId: flagV1.json.request.reqId,
      resolutionNote: 'Đã đối chiếu chứng từ gốc hợp lệ'
    });
    assert.equal(man1.status, 200);
    assert.equal(man1.json.request.status, 'RESOLVED');
    assert.equal(man1.json.request.resolvedByManual, true);
    assert.ok(Array.isArray(man1.json.request.history) && man1.json.request.history.length >= 1);

    const dupMan1 = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'resolve_mismatch_manual',
      ym: '2026-12',
      reqId: flagV1.json.request.reqId,
      resolutionNote: 'Xử lý lại'
    });
    assert.equal(dupMan1.status, 409);

    const man2 = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'resolve_mismatch_manual',
      ym: '2026-12',
      reqId: flagV2.json.request.reqId,
      resolutionNote: 'Đã xác nhận với quản lý VPPT'
    });
    assert.equal(man2.status, 200);
    assert.equal(man2.json.request.status, 'RESOLVED');
  }

  // 12. P0-2 Early / Future Period Close + Post-Close Permanent Lock 7B
  {
    // Future month blocked on Pilot too
    const recFuture = await reqAs('dieuhanh.timestravel@gmail.com', 'GET', '/api/ops-attendance?action=reconcile&ym=2027-02');
    assert.equal(recFuture.status, 200);
    assert.equal(recFuture.json.canCloseNow, false);
    assert.equal(recFuture.json.eligibility.eligible, false);
    assert.equal(recFuture.json.eligibility.reason, 'FUTURE_PERIOD_NOT_ALLOWED');

    const closeFuture = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'close_company_attendance',
      ym: '2027-02'
    });
    assert.equal(closeFuture.status, 400);
    assert.equal(closeFuture.json.error, 'FUTURE_PERIOD_NOT_ALLOWED');

    // Pilot early close allowed for current month 2027-01 with isEarlyPilotClose: true
    const recPilot = await reqAs('dieuhanh.timestravel@gmail.com', 'GET', '/api/ops-attendance?action=reconcile&ym=2027-01');
    assert.equal(recPilot.status, 200);
    assert.equal(recPilot.json.canCloseNow, true);
    assert.equal(recPilot.json.eligibility.isEarlyPilotClose, true);

    const closePilot = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'close_company_attendance',
      ym: '2027-01'
    });
    assert.equal(closePilot.status, 200);
    assert.equal(closePilot.json.closure.isEarlyPilotClose, true);
    assert.equal(mock.store.get(`${C.ATTENDANCE_CLOSURES}/pilot__2027-01`).isEarlyPilotClose, true);

    // Duplicate close -> 409 ATTENDANCE_ALREADY_CLOSED
    const dupClose = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'close_company_attendance',
      ym: '2027-01'
    });
    assert.equal(dupClose.status, 409);
    assert.equal(dupClose.json.error, 'ATTENDANCE_ALREADY_CLOSED');

    // Post-close mutations ALL -> 409 ATTENDANCE_MONTH_LOCKED
    for (const p of [
      { action: 'save_daily_batch', ym: '2027-01', changes: [{ staffId: 'NV007', date: '2027-01-08', code: 'X' }] },
      { action: 'save_duty_schedule', ym: '2027-01', saturdays: {}, companyEvents: [] },
      { action: 'flag_mismatch', ym: '2027-01', staffId: 'NV007', date: '2027-01-08', reason: 'Post close', expectedCode: 'P' },
      { action: 'resolve_mismatch_manual', ym: '2027-01', reqId: 'REQ_POST_CLOSE', resolutionNote: 'Post close note' }
    ]) {
      const locked = await reqAs(p.action === 'flag_mismatch' || p.action === 'resolve_mismatch_manual' ? 'dieuhanh.timestravel@gmail.com' : 'ados@timestravel.vn', 'POST', '/api/ops-attendance', p);
      assert.equal(locked.status, 409, `Post-close ${p.action} must be 409`);
      assert.equal(locked.json.error, 'ATTENDANCE_MONTH_LOCKED');
    }

    // Live early close before month-end -> 400 PERIOD_NOT_ENDED
    mock.put(C.SYSTEM_CONFIG, 'default', { activeDataEnv: 'live', attendanceEnabledLive: true });
    mock.put(C.DUTY_SCHEDULES, 'live__2027-01', {
      docId: 'live__2027-01', dataEnv: 'live', ym: '2027-01', version: 1,
      saturdays: { '2027-01-02': [], '2027-01-09': ['VPPT'], '2027-01-16': ['VPĐN'], '2027-01-23': ['VPHN', 'VPPT', 'VPĐN'], '2027-01-30': ['VPHN'] },
      companyEvents: [{ date: '2027-01-01', type: 'HOLIDAY', label: 'Tết Dương lịch' }]
    });
    const recLiveEarly = await reqAs('dieuhanh.timestravel@gmail.com', 'GET', '/api/ops-attendance?action=reconcile&ym=2027-01');
    assert.equal(recLiveEarly.status, 200);
    assert.equal(recLiveEarly.json.canCloseNow, false);
    assert.equal(recLiveEarly.json.eligibility.eligible, false);
    assert.equal(recLiveEarly.json.eligibility.reason, 'PERIOD_NOT_ENDED');

    const closeLiveEarly = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'close_company_attendance',
      ym: '2027-01'
    });
    assert.equal(closeLiveEarly.status, 400);
    assert.equal(closeLiveEarly.json.error, 'PERIOD_NOT_ENDED');
    assert.equal(mock.store.has(`${C.ATTENDANCE_CLOSURES}/live__2027-01`), false);

    // Live normal close for ended month 2026-12 -> 200, isEarlyPilotClose: false
    mock.put(C.DUTY_SCHEDULES, 'live__2026-12', {
      docId: 'live__2026-12', dataEnv: 'live', ym: '2026-12', version: 1,
      saturdays: { '2026-12-05': ['VPHN'], '2026-12-12': ['VPPT'], '2026-12-19': ['VPĐN'], '2026-12-26': ['VPHN', 'VPPT', 'VPĐN'] },
      companyEvents: []
    });
    const closeLiveEnded = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
      action: 'close_company_attendance',
      ym: '2026-12'
    });
    assert.equal(closeLiveEnded.status, 200);
    assert.equal(closeLiveEnded.json.closure.isEarlyPilotClose, false);
  }
});

test('T37-B2 [TC04] Real API Handler Mock-Session Check: All 12 actions, RBAC, Leave, KT37.04 #10 & Lock 7B', async () => {
  // Check OpsClient exports all required methods & paths
  const opsClientMod = await importEsm('src', 'utils', 'OpsClient.js');
  const OpsClient = opsClientMod.OpsClient || opsClientMod.default;
  const calls = [];
  const client = new OpsClient({
    baseUrl: 'https://ctv.timestravel.vn',
    getToken: async () => 'mock-id-token',
    transport: async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  const requiredMethods = [
    'getAttendanceBootstrap',
    'getDutySchedule',
    'saveDutySchedule',
    'getDailyAttendance',
    'getMonthlyAttendance',
    'getMyAttendance',
    'getLeaveLedger',
    'saveLeaveStartDate',
    'saveLeaveAdjustment',
    'getAttendanceReconcile',
    'saveDailyAttendanceBatch',
    'flagAttendanceMismatch',
    'resolveAttendanceMismatchManual',
    'closeCompanyAttendance',
    'exportMonthlyAttendanceCsv'
  ];
  for (const m of requiredMethods) {
    assert.equal(typeof client[m], 'function', `OpsClient.${m} must be a function`);
  }

  await client.getDailyAttendance({ date: '2027-01-08', office: 'VPPT' });
  await client.getMonthlyAttendance({ ym: '2027-01', office: 'VPPT' });
  await client.getMyAttendance({ ym: '2027-01' });
  await client.getLeaveLedger({ year: 2027 });
  await client.saveLeaveStartDate({ year: 2027, staffId: 'NV007', leaveStartDate: '2025-01-01' });
  await client.saveLeaveAdjustment({ year: 2027, staffId: 'NV007', delta: 1, effectiveDate: '2027-01-01', reason: 'Bổ sung' });
  await client.getAttendanceReconcile({ ym: '2027-01' });
  await client.saveDailyAttendanceBatch({ ym: '2027-01', changes: [{ staffId: 'NV007', date: '2027-01-08', code: 'P' }] });
  await client.flagAttendanceMismatch({ ym: '2027-01', staffId: 'NV007', date: '2027-01-08', reason: 'Kiểm lại', expectedCode: 'P' });
  await client.resolveAttendanceMismatchManual({ ym: '2027-01', reqId: 'REQ_1', resolutionNote: 'Đã xác minh thủ công' });
  await client.closeCompanyAttendance({ ym: '2027-01' });
  await client.exportMonthlyAttendanceCsv({ ym: '2027-01' });

  assert.equal(calls.length, 12);
  assert.ok(calls[0].url.includes('action=daily') && calls[0].url.includes('date=2027-01-08'));
  assert.ok(calls[1].url.includes('action=monthly') && calls[1].url.includes('ym=2027-01'));
  assert.ok(calls[2].url.includes('action=my_attendance'));
  assert.ok(calls[3].url.includes('action=leave_ledger') && calls[3].url.includes('year=2027'));
  assert.equal(calls[4].body.action, 'save_leave_start_date');
  assert.equal(calls[5].body.action, 'save_leave_adjustment');
  assert.ok(calls[6].url.includes('action=reconcile'));
  assert.equal(calls[7].body.action, 'save_daily_batch');
  assert.equal(calls[8].body.action, 'flag_mismatch');
  assert.equal(calls[9].body.action, 'resolve_mismatch_manual');
  assert.equal(calls[9].body.reqId, 'REQ_1');
  assert.equal(calls[10].body.action, 'close_company_attendance');
  assert.ok(calls[11].url.includes('action=export_monthly'));
});

test('T37-B2 [TC05] Static Hygiene, Final-Batch-Only Lock & OpsAttendanceView Contract Check', async () => {
  const apiSrc = fs.readFileSync(path.join(REPO_ROOT, 'functions', 'api', 'ops-attendance.js'), 'utf8');
  const coreSrc = fs.readFileSync(path.join(REPO_ROOT, 'functions', '_lib', 'opsAttendanceCore.js'), 'utf8');
  const viewSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'views', 'ops', 'OpsAttendanceView.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(REPO_ROOT, 'assets', 'ops-attendance.css'), 'utf8');

  // 1. Zero Unicode emoji & zero external CDN & zero backend import from frontend
  const emojiRe = /\p{Extended_Pictographic}/u;
  for (const [name, txt] of [
    ['ops-attendance.js', apiSrc],
    ['opsAttendanceCore.js', coreSrc],
    ['OpsAttendanceView.js', viewSrc],
    ['ops-attendance.css', cssSrc]
  ]) {
    assert.equal(emojiRe.test(txt), false, `${name} must contain zero Unicode emoji`);
    assert.equal(/fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com/i.test(txt), false, `${name} must contain zero external CDN`);
  }
  assert.equal(/functions\/_lib/i.test(viewSrc), false, 'Frontend view must NEVER import functions/_lib');

  // 2. Permanent lock 7B: zero unlock endpoint, always 403 ATTENDANCE_PERMANENTLY_LOCKED
  assert.ok(apiSrc.includes('reopen_attendance') && apiSrc.includes('unlock_attendance'));
  assert.ok(apiSrc.includes('PERMANENTLY_LOCKED') && coreSrc.includes('ATTENDANCE_PERMANENTLY_LOCKED'));
  assert.ok(apiSrc.includes('INSUFFICIENT_LEAVE') && coreSrc.includes('INSUFFICIENT_ANNUAL_LEAVE'));
  assert.ok(apiSrc.includes('FUTURE_DATE_NOT_ALLOWED') && coreSrc.includes('FUTURE_DATE_NOT_ALLOWED'));
  assert.ok(apiSrc.includes('OFF_DAY_NOT_EDITABLE') && coreSrc.includes('OFF_DAY_NOT_EDITABLE'));
  assert.ok(apiSrc.includes('OVERTIME_REASON_REQUIRED') && coreSrc.includes('OVERTIME_REASON_REQUIRED'));
  assert.ok(apiSrc.includes('UNRESOLVED_MISMATCH') && coreSrc.includes('UNRESOLVED_MISMATCH_REQUESTS'));
  assert.ok(apiSrc.includes('resolve_mismatch_manual'));
  assert.ok(apiSrc.includes('checkPeriodCloseEligibility'));
  assert.ok(apiSrc.includes('checkMismatchAutoResolution'));
  assert.ok(apiSrc.includes('VERIFY_ONLY'));
  assert.ok(apiSrc.includes('ATTENDANCE_DATA_READ_FAILED'));
  assert.equal(/\.catch\(\(\) => \[\]\)/.test(apiSrc), false, 'ops-attendance.js must NEVER swallow Firestore list errors to []');
  assert.equal(/fsGetDoc\([^;]*\.catch\(\(\) => null\)/.test(apiSrc), false, 'ops-attendance.js must NEVER swallow fsGetDoc errors to null');

  // 3. No placeholder text left from Batch 1
  assert.equal(viewSrc.includes('Sẵn sàng cho Đợt 2/4'), false, 'Batch 1 placeholder badge must be completely removed');
  assert.ok(viewSrc.includes('Chốt công toàn công ty'), 'Reconcile lock CTA must exist');
  assert.ok(viewSrc.includes('Lưu thay đổi'), 'Bottom Save bar must exist');
  assert.ok(viewSrc.includes('Ngày tính phép') || viewSrc.includes('Ngày bắt đầu'), 'Leave start date editor must exist');
  assert.ok(viewSrc.includes('Ngày hiệu lực'), 'Leave adjustment effectiveDate field must exist');
  assert.ok(viewSrc.includes('Làm thêm'), 'Overtime 0.5/1 UI must exist');
  assert.ok(viewSrc.includes('Đánh dấu Chưa khớp'), 'Mismatch popover must exist');
  assert.ok(viewSrc.includes('Xuất Excel'), 'Excel CSV export button must exist');
  assert.ok(viewSrc.includes('renderDutyScheduleCanvas') && viewSrc.includes('copyDutyScheduleCanvas3Tier'), 'Duty poster copy must remain intact');

  // 4. Final-Batch-Only: version files remain at v6.11.91 (NOT bumped before Đợt 4/4)
  const verJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'version.json'), 'utf8'));
  assert.equal(verJson.version, '6.11.91', 'version.json MUST remain 6.11.91 during intermediate Batch 2/4');
});

test('T37-B2 [TC06] OFF_DAY OT-only save accepts echoed OFF code & UI strips OFF before POST', async () => {
  const core = await importEsm('functions', '_lib', 'opsAttendanceCore.js');
  const apiSrc = fs.readFileSync(path.join(REPO_ROOT, 'functions', 'api', 'ops-attendance.js'), 'utf8');
  const viewSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'views', 'ops', 'OpsAttendanceView.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(REPO_ROOT, 'assets', 'ops-attendance.css'), 'utf8');

  // UI strips 'OFF' -> '' before sending save_daily_batch
  assert.ok(viewSrc.includes("d.code === 'OFF' ? '' : d.code"), 'handleSaveBatch must omit/strip OFF code for OFF_DAY OT-only saves');
  // Backend accepts echoed 'OFF' on OFF_DAY when OT prop is provided
  assert.ok(apiSrc.includes("rawCodeStr.toUpperCase() !== 'OFF'"), 'save_daily_batch must accept echoed OFF code for OT-only saves on OFF_DAY');
  // Pure core resolves OFF_DAY OT-only mismatch request when expectedOvertime matches & returns false for unspecified requests
  const otReq = { status: 'OPEN', staffId: 'NV007', date: '2026-12-06', expectedCode: '', expectedOvertime: 0.5 };
  assert.equal(core.doesCellSaveResolveMismatchRequest(otReq, { staffId: 'NV007', date: '2026-12-06', code: '', overtime: 0.5 }), true);
  assert.equal(core.doesCellSaveResolveMismatchRequest(otReq, { staffId: 'NV007', date: '2026-12-06', code: '', overtime: 0 }), false);
  const unspecReq = { status: 'OPEN', staffId: 'NV007', date: '2026-12-08', expectedCode: '', expectedOvertime: null };
  assert.equal(core.doesCellSaveResolveMismatchRequest(unspecReq, { staffId: 'NV007', date: '2026-12-08', code: 'X', overtime: 0 }), false);
  // CSS .ops-att-cell-ot-dot has no duplicate font-size declarations
  const dotMatch = cssSrc.match(/\.ops-att-cell-ot-dot\s*\{([^}]*)\}/);
  assert.ok(dotMatch, '.ops-att-cell-ot-dot rule must exist');
  assert.equal((dotMatch[1].match(/font-size\s*:/g) || []).length, 1, 'No duplicate font-size in .ops-att-cell-ot-dot');
});
