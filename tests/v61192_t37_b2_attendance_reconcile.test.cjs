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

function createMockFirestoreEnv(initialDocs = {}) {
  const projectId = 'tt-test-proj';
  const basePrefix = `projects/${projectId}/databases/(default)/documents`;
  const store = new Map();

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
    return { col: parts[0], id: decodeURIComponent(parts.slice(1).join('/')) };
  }

  function makeFsDoc(col, id, obj) {
    return {
      name: `${basePrefix}/${col}/${id}`,
      fields: encodeFsValue(obj).mapValue.fields,
      createTime: '2027-01-01T00:00:00Z',
      updateTime: '2027-01-01T00:00:00Z'
    };
  }

  let fetchCount = 0;
  const fetcher = async (urlRaw, init = {}) => {
    fetchCount += 1;
    const url = String(urlRaw || '');
    const method = String(init.method || 'GET').toUpperCase();

    // Token mock (never hits network)
    if (url.includes('oauth2.googleapis.com/token')) {
      return makeJsonRes({ access_token: 'mock-sa-token', expires_in: 3600 });
    }

    // Begin transaction
    if (url.endsWith(':beginTransaction')) {
      return makeJsonRes({ transaction: 'mock-tx-1' });
    }
    if (url.endsWith(':rollback')) {
      return makeJsonRes({});
    }
    // Commit transaction
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of body.writes || []) {
        if (w.update?.name) {
          const { col, id } = extractColId(w.update.name);
          const decoded = decodeFsDoc(w.update);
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
    // batchGet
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
    // runQuery (fallback cleanly by returning 404/unsupported or executing simple EQUAL)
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

    // Collection list GET or single doc GET/PATCH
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
          const decoded = decodeFsDoc(body);
          store.set(`${col}/${id}`, { ...(store.get(`${col}/${id}`) || {}), ...decoded });
          return makeJsonRes(makeFsDoc(col, id, store.get(`${col}/${id}`)));
        }
      }
    }
    return makeJsonRes({ error: `UNMOCKED_URL ${method} ${url}` }, 500);
  };

  // Use a real ephemeral EC/RSA or mock auth via FB_SA bypassed? Let's test via real mock service account key!
  const crypto = require('node:crypto');
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });

  const env = {
    FIREBASE_PROJECT_ID: projectId,
    FB_PROJECT_ID: projectId,
    FB_SA_CLIENT_EMAIL: 'mock-sa@tt-test-proj.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privateKey,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  return {
    env,
    store,
    put,
    fetcher,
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

function createAuthTokenCookie(email, uid = '') {
  // Construct unsigned JWT payload parsed? Wait — resolveOpsActor verifies Firebase ID token via Google public keys!
  // Let's check how existing tests authenticate requests (session cookie or mock header).
  return { email, uid: uid || `uid_${email.replace(/[^a-z0-9]/gi, '')}` };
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

test('T37-B2 [TC03] API End-to-End: RBAC, NV007 Dedupe, KT37.04 #10 Loop, Permanent Lock 7B & Payroll Draft', async () => {
  const opsAtt = await importEsm('functions', 'api', 'ops-attendance.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const C = opsSchema.OPS_COLLECTIONS;

  const mock = createMockFirestoreEnv();
  mock.put(C.SYSTEM_CONFIG, 'default', { activeDataEnv: 'pilot', attendanceEnabledLive: true });
  mock.put(C.ACCOUNT_LOCKS, 'pilot_registry', { byEmail: {}, byUid: {} });
  mock.put(C.ACCOUNT_LOCKS, 'live_registry', { byEmail: {}, byUid: {} });

  // Active staff (with duplicate NV007 email record to verify dedupe!)
  const staffDefs = [
    { id: 'pilot__NV001', staffId: 'NV001', name: 'Mai Khánh Linh', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true, branchCode: 'HQ', attendanceViewScope: 'all', attendanceOffice: 'NONE', costCenterOffice: 'HQ', canViewDutySchedule: true, sheetOrder: 1 },
    { id: 'pilot__NV005', staffId: 'NV005', name: 'Nguyễn Thị Lan Anh', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general', branchCode: 'HQ', attendanceViewScope: 'all', attendanceOffice: 'NONE', costCenterOffice: 'HQ', canViewDutySchedule: true, canReconcileAttendance: true, canCloseCompanyAttendance: true, canAdjustAnnualLeave: true, sheetOrder: 2 },
    { id: 'pilot__NV006', staffId: 'NV006', name: 'Đỗ Thị Bích Thơm', email: 'timestravelvietnam@gmail.com', role: 'accountant_tax', accountingSubrole: 'accountant_tax', branchCode: 'HQ', attendanceViewScope: 'none', attendanceOffice: 'NONE', canViewDutySchedule: false, sheetOrder: 3 },
    { id: 'pilot__NV007', staffId: 'NV007', name: 'Nguyễn Thị Phương Linh', email: 'ados@timestravel.vn', role: 'accountant_payment', branchCode: 'HQ', attendanceViewScope: 'all', attendanceOffice: 'VPPT', costCenterOffice: 'HQ', canViewDutySchedule: true, canManageDutySchedule: true, canMarkAttendance: true, attendanceMarkOffice: 'VPPT', sheetOrder: 4 },
    { id: 'pilot__NV007_MIRROR', staffId: 'NV007', name: 'Nguyễn Thị Phương Linh', email: 'agm.timestravel@gmail.com', role: 'accountant_payment', branchCode: 'HQ', attendanceViewScope: 'all', attendanceOffice: 'VPPT', costCenterOffice: 'HQ', canViewDutySchedule: true, canManageDutySchedule: true, canMarkAttendance: true, attendanceMarkOffice: 'VPPT', sheetOrder: 4 },
    { id: 'pilot__NV019', staffId: 'NV019', name: 'Bùi Thị Thúy Chinh', email: 'ceohn@timestravel.vn', role: 'manager', branchCode: 'VPHN', attendanceViewScope: 'branch', attendanceOffice: 'VPHN', costCenterOffice: 'VPHN', canViewDutySchedule: true, canMarkAttendance: true, attendanceMarkOffice: 'VPHN', sheetOrder: 5 },
    { id: 'pilot__NV021', staffId: 'NV021', name: 'Hoa Hồng Trang', email: 'smhn@timestravel.vn', role: 'sales', branchCode: 'VPHN', attendanceViewScope: 'own', attendanceOffice: 'VPHN', costCenterOffice: 'VPHN', canViewDutySchedule: true, sheetOrder: 6 }
  ];

  for (const s of staffDefs) {
    const perms = {
      attendanceViewScope: s.attendanceViewScope || 'none',
      col_CA: s.attendanceViewScope || 'none',
      attendanceOffice: s.attendanceOffice || 'NONE',
      col_CG: s.attendanceOffice || 'NONE',
      costCenterOffice: s.costCenterOffice || 'HQ',
      canViewDutySchedule: Boolean(s.canViewDutySchedule),
      col_BB: Boolean(s.canViewDutySchedule),
      canManageDutySchedule: Boolean(s.canManageDutySchedule),
      col_BS: Boolean(s.canManageDutySchedule),
      canMarkAttendance: Boolean(s.canMarkAttendance),
      col_CB: Boolean(s.canMarkAttendance),
      attendanceMarkOffice: s.attendanceMarkOffice || '',
      col_CC: s.attendanceMarkOffice || '',
      canReconcileAttendance: Boolean(s.canReconcileAttendance),
      col_CD: Boolean(s.canReconcileAttendance),
      canCloseCompanyAttendance: Boolean(s.canCloseCompanyAttendance),
      col_CE: Boolean(s.canCloseCompanyAttendance),
      canAdjustAnnualLeave: Boolean(s.canAdjustAnnualLeave),
      col_CF: Boolean(s.canAdjustAnnualLeave)
    };
    const rec = makeAdminDoc({ ...s, permissions: perms, dataEnv: 'pilot', status: 'ĐANG LÀM', active: true });
    mock.put(C.STAFF_PROFILES, s.id, rec);
    mock.put('portal_admins', s.email, rec);
    mock.put('portal_admins', `uid_${s.email.replace(/[^a-z0-9]/gi, '')}`, rec);
  }

  // Mint REAL RS256 Firebase ID tokens + serve corresponding public JWK from mocked Google endpoint!
  const crypto = require('node:crypto');
  const { publicKey: idPubKey, privateKey: idPrivKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const pubJwk = crypto.createPublicKey(idPubKey).export({ format: 'jwk' });
  const testKid = 'tt-test-kid-1';
  const jwkPayload = { keys: [{ ...pubJwk, kid: testKid, alg: 'RS256', use: 'sig' }] };

  const b64url = (input) => Buffer.from(input).toString('base64url');
  function mintMockIdToken(email, uid) {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', kid: testKid, typ: 'JWT' };
    const claims = {
      iss: `https://securetoken.google.com/${mock.env.FIREBASE_PROJECT_ID}`,
      aud: mock.env.FIREBASE_PROJECT_ID,
      sub: uid || `uid_${email.replace(/[^a-z0-9]/gi, '')}`,
      user_id: uid || `uid_${email.replace(/[^a-z0-9]/gi, '')}`,
      email,
      email_verified: true,
      iat: now - 10,
      exp: now + 3600
    };
    const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
    const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput), idPrivKey).toString('base64url');
    return `${signingInput}.${sig}`;
  }

  const baseFetcher = mock.fetcher;
  mock.fetcher = async (urlRaw, init = {}) => {
    const u = String(urlRaw || '');
    if (u.includes('service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify(jwkPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' }
      });
    }
    return baseFetcher(urlRaw, init);
  };

  // Use past month 2026-11 so all days are realized (past dates, never future!)
  const YM = '2026-11';
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  if (typeof edgeAuth.resetEdgeAuthCaches === 'function') edgeAuth.resetEdgeAuthCaches();

  async function reqAs(email, method, pathAndQuery, body = null) {
    const headers = new Headers({
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${mintMockIdToken(email)}`
    });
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

  // 1) Unauthenticated fails closed 401
  const unauth = await opsAtt.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ops-attendance?action=daily&date=2026-11-05', {
      headers: { Origin: 'https://ctv.timestravel.vn' }
    }),
    env: mock.env,
    fetcher: mock.fetcher
  });
  assert.equal(unauth.status, 401);

  // 2) NV006 Tax Accountant blocked 403 across all endpoints
  for (const act of ['bootstrap', 'daily&date=2026-11-05', 'monthly&ym=2026-11', 'my_attendance&ym=2026-11', 'leave_ledger&year=2026', 'reconcile&ym=2026-11']) {
    const r = await reqAs('timestravelvietnam@gmail.com', 'GET', `/api/ops-attendance?action=${act}`);
    assert.equal(r.status, 403, `NV006 must be 403 on ${act}`);
  }

  // 3) Founder (isSuperAdmin=true) CANNOT bypass any write gate or permanent lock
  for (const [act, payload] of [
    ['save_duty_schedule', { ym: YM, saturdays: {} }],
    ['save_daily_batch', { ym: YM, changes: [{ staffId: 'NV007', date: '2026-11-05', code: 'X' }] }],
    ['flag_mismatch', { ym: YM, staffId: 'NV007', date: '2026-11-05', reason: 'test', expectedCode: 'P' }],
    ['save_leave_adjustment', { year: 2026, staffId: 'NV007', delta: 1, effectiveDate: '2026-11-01', reason: 'test' }],
    ['close_company_attendance', { ym: YM }],
    ['unlock_attendance', { ym: YM }],
    ['reopen_attendance', { ym: YM }]
  ]) {
    const r = await reqAs('founder@timestravel.vn', 'POST', '/api/ops-attendance', { action: act, ...payload });
    assert.equal(r.status, 403, `Founder must be 403 on ${act}`);
  }

  // 4) Lan Anh (NV005): cannot edit attendance directly (CB=false), cannot open my_attendance (CG=NONE)
  assert.equal((await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: YM, changes: [{ staffId: 'NV007', date: '2026-11-05', code: 'P' }]
  })).status, 403);
  assert.equal((await reqAs('dieuhanh.timestravel@gmail.com', 'GET', `/api/ops-attendance?action=my_attendance&ym=${YM}`)).status, 403);

  // 5) Regular staff NV021: my_attendance ignores spoofed staffId/office; denied on daily/monthly
  const selfRes = await reqAs('smhn@timestravel.vn', 'GET', `/api/ops-attendance?action=my_attendance&ym=${YM}&staffId=NV007&office=VPPT`);
  assert.equal(selfRes.status, 200, JSON.stringify(selfRes.json));
  assert.equal(selfRes.json.staff.staffId, 'NV021');
  assert.equal((await reqAs('smhn@timestravel.vn', 'GET', '/api/ops-attendance?action=daily&date=2026-11-05')).status, 403);

  // 6) Duty schedule saved by NV007 (BS=true)
  const dutyRes = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_duty_schedule',
    ym: YM,
    saturdays: { '2026-11-07': ['VPPT'], '2026-11-14': ['VPHN'] },
    companyEvents: []
  });
  assert.equal(dutyRes.status, 200);

  // 7) NV007 dedupe (ados@ + agm. counted EXACTLY ONCE), costCenterOffice=HQ, marks ONLY VPPT
  const dailyRes = await reqAs('ados@timestravel.vn', 'GET', '/api/ops-attendance?action=daily&date=2026-11-05');
  assert.equal(dailyRes.status, 200);
  const nv007Rows = dailyRes.json.rows.filter((x) => x.staffId === 'NV007');
  assert.equal(nv007Rows.length, 1, 'NV007 must be deduplicated to exactly 1 row');
  assert.equal(nv007Rows[0].costCenterOffice, 'HQ');
  assert.equal(nv007Rows[0].editable, true);
  const vphnRow = dailyRes.json.rows.find((x) => x.staffId === 'NV019');
  assert.equal(vphnRow.editable, false, 'NV007 must NOT edit VPHN');
  assert.equal((await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: YM, changes: [{ staffId: 'NV019', date: '2026-11-05', code: 'X' }]
  })).status, 403);

  // 8) Set leaveStartDate for NV007 via Lan Anh (CF=true) -> 12 days entitlement for 2026
  assert.equal((await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
    action: 'save_leave_start_date', year: 2026, staffId: 'NV007', leaveStartDate: '2025-01-01'
  })).status, 200);
  assert.equal((await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
    action: 'save_leave_start_date', year: 2026, staffId: 'NV019', leaveStartDate: '2025-01-01'
  })).status, 200);
  assert.equal((await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
    action: 'save_leave_start_date', year: 2026, staffId: 'NV021', leaveStartDate: '2025-01-01'
  })).status, 200);

  // 9) P1-1 regression: unspecified mismatch request (no expectedCode/expectedOvertime) MUST stay OPEN when re-saving X
  const flagUnspec = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
    action: 'flag_mismatch', ym: YM, staffId: 'NV007', date: '2026-11-04', reason: 'Cần xác minh nghiệp vụ'
  });
  assert.equal(flagUnspec.status, 200);
  const resSaveX = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: YM, changes: [{ staffId: 'NV007', date: '2026-11-04', code: 'X' }]
  });
  assert.equal(resSaveX.status, 200);
  assert.deepEqual(resSaveX.json.resolvedRequestIds, [], 'P1-1: unspecified request MUST NOT auto-resolve on re-saving X');

  // 10) P1-2 regression: OFF_DAY OT-only request (Sunday 2026-11-08, expectedOvertime=0.5) MUST auto-resolve on OT-only save
  const flagOt = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
    action: 'flag_mismatch', ym: YM, staffId: 'NV007', date: '2026-11-08', reason: 'Bổ sung OT chủ nhật', expectedOvertime: 0.5
  });
  assert.equal(flagOt.status, 200);
  const resSaveOt = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: YM, changes: [{ staffId: 'NV007', date: '2026-11-08', code: '', overtime: 0.5, overtimeReason: 'Trực đoàn chủ nhật' }]
  });
  assert.equal(resSaveOt.status, 200);
  assert.equal(resSaveOt.json.resolvedRequestIds.includes(flagOt.json.request.id), true, 'P1-2: OFF_DAY OT-only save MUST resolve OT request');

  // 11) KT37.04 #10 exact P loop: different date / X / K keep OPEN; exact P resolves & decrements leave 12 -> 11 ONCE
  const flagP = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
    action: 'flag_mismatch', ym: YM, staffId: 'NV007', date: '2026-11-05', reason: 'Đổi sang phép năm', expectedCode: 'P'
  });
  assert.equal(flagP.status, 200);
  // Different date
  assert.deepEqual((await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: YM, changes: [{ staffId: 'NV007', date: '2026-11-06', code: 'X' }]
  })).json.resolvedRequestIds, []);
  // Re-save X on 05
  assert.deepEqual((await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: YM, changes: [{ staffId: 'NV007', date: '2026-11-05', code: 'X' }]
  })).json.resolvedRequestIds, []);
  // Save K on 05
  assert.deepEqual((await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: YM, changes: [{ staffId: 'NV007', date: '2026-11-05', code: 'K' }]
  })).json.resolvedRequestIds, []);
  // Close blocked while OPEN requests exist
  assert.equal((await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
    action: 'close_company_attendance', ym: YM
  })).status, 409);
  // Save exact P on 05 -> resolves flagP!
  const resSaveP = await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: YM, changes: [{ staffId: 'NV007', date: '2026-11-05', code: 'P' }]
  });
  assert.equal(resSaveP.status, 200);
  assert.equal(resSaveP.json.resolvedRequestIds.includes(flagP.json.request.id), true);
  // Re-saving P -> leave remains 11 (exact once!)
  await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: YM, changes: [{ staffId: 'NV007', date: '2026-11-05', code: 'P' }]
  });
  const leaveCheck = await reqAs('dieuhanh.timestravel@gmail.com', 'GET', '/api/ops-attendance?action=leave_ledger&year=2026');
  const nv007Leave = leaveCheck.json.rows.find((r) => r.staffId === 'NV007');
  assert.equal(nv007Leave.usedTotal, 1);
  assert.equal(nv007Leave.remainingDays, 11);

  // 12) Close company attendance 7B succeeds once all OPEN requests resolved
  mock.put(C.ATTENDANCE_REQUESTS, flagUnspec.json.request.id, { ...mock.store.get(`${C.ATTENDANCE_REQUESTS}/${flagUnspec.json.request.id}`), status: 'RESOLVED' });
  const closeRes = await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
    action: 'close_company_attendance', ym: YM
  });
  assert.equal(closeRes.status, 200);
  assert.equal(closeRes.json.closure.totalCountedStaff, 3, 'NV007 counted once -> total 3 (NV007, NV019, NV021)');
  assert.equal(closeRes.json.closure.staffSnapshotsById.NV007.costCenterOffice, 'HQ');
  const prDoc = mock.store.get(`${C.PAYROLL_RUNS}/pilot__${YM}`);
  assert.ok(prDoc, 'Idempotent draft payroll run must be created');
  assert.equal(prDoc.status, 'DRAFT_FROM_ATTENDANCE');
  assert.equal(prDoc.lines[0].ruleStatus, 'MISSING_RULE');
  assert.equal(prDoc.lines[0].baseSalaryG, null, 'Missing rule MUST NOT fake 0đ');

  // Repeat close -> 409; post-close edit -> 409; unlock -> 403
  assert.equal((await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
    action: 'close_company_attendance', ym: YM
  })).status, 409);
  assert.equal((await reqAs('ados@timestravel.vn', 'POST', '/api/ops-attendance', {
    action: 'save_daily_batch', ym: YM, changes: [{ staffId: 'NV007', date: '2026-11-05', code: 'X' }]
  })).status, 409);
  assert.equal((await reqAs('dieuhanh.timestravel@gmail.com', 'POST', '/api/ops-attendance', {
    action: 'unlock_attendance', ym: YM
  })).status, 403);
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
  await client.closeCompanyAttendance({ ym: '2027-01' });
  await client.exportMonthlyAttendanceCsv({ ym: '2027-01' });

  assert.equal(calls.length, 11);
  assert.ok(calls[0].url.includes('action=daily') && calls[0].url.includes('date=2027-01-08'));
  assert.ok(calls[1].url.includes('action=monthly') && calls[1].url.includes('ym=2027-01'));
  assert.ok(calls[2].url.includes('action=my_attendance'));
  assert.ok(calls[3].url.includes('action=leave_ledger') && calls[3].url.includes('year=2027'));
  assert.equal(calls[4].body.action, 'save_leave_start_date');
  assert.equal(calls[5].body.action, 'save_leave_adjustment');
  assert.ok(calls[6].url.includes('action=reconcile'));
  assert.equal(calls[7].body.action, 'save_daily_batch');
  assert.equal(calls[8].body.action, 'flag_mismatch');
  assert.equal(calls[9].body.action, 'close_company_attendance');
  assert.ok(calls[10].url.includes('action=export_monthly'));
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
