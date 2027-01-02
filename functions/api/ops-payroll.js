/**
 * Times Travel CTV v6.11.92 (The 37 - Dot 3/4 Wave 1A: KT37.03B)
 * Cloudflare Pages Function: /api/ops-payroll
 *
 * Actions (GET):
 *   - bootstrap      : Actor strict CH/CI/CJ/CK/CL capabilities, live safety gate status, availableTabs, counts
 *   - run            : Payroll run lines (live preview for DRAFT, frozen immutable for CLOSED) + IMG_46 summary (CH)
 *   - rules          : Active staff + salary rule doc, validation status & version history[] (CH or CI)
 *   - insurance      : Manual insurance entries (nullable when unentered) + verified paid totals (CH or CI)
 *   - obligations    : ops_payroll_obligations for ym + linked ops_disbursement_proposals & installments (CH)
 *   - my_payslip     : Strictly own CLOSED payslip for actor.staffId only (CL; zero peer / draft leak)
 *   - export_payload : Workbook JSON spec (Bang luong Txx + Bao hiem + Tong hop 4 VP) (CH)
 *   - export_csv     : UTF-8 BOM CSV with formula-injection neutralization (CH)
 *
 * Actions (POST):
 *   - reopen_payroll / unlock_payroll : ALWAYS 403 PAYROLL_PERMANENTLY_LOCKED (even Founder)
 *   - save_rule                       : ACID save of rule + history[] snapshot + recompute draft run (CI)
 *   - save_monthly_inputs             : ACID update of manual additions/deductions/OT/segments/PIT/note (CJ)
 *   - save_insurance_batch            : ACID batch save of manual insurance entries (CJ or CI)
 *   - sync_from_attendance            : ACID refresh draft run from locked closure keeping inputs (CJ)
 *   - close_payroll_run               : ACID permanent lock + obligations + DNC proposals (CK, no Founder bypass)
 *   - create_adjustment               : Immutable differential adjustment linked to closed run (CK or CJ)
 *   - record_obligation_payment       : Verified bank-proof installment + DNC mirror (CH/CJ/payment disburser)
 *   - seed_pilot_demo                 : Strictly Pilot-only IMG_46 demo dataset seeder (CI/CJ/Founder on Pilot)
 *
 * INVARIANTS:
 *   - Fail-Closed 503 on Firestore read errors (never silently convert DB failure to empty data).
 *   - Live Safety Gate: when dataEnv === 'live' && payrollEnabledEffective === false, ONLY GET bootstrap
 *     returns HTTP 200 with payrollEnabledEffective: false; all company & write endpoints return 403 LIVE_PAUSED.
 *   - Strict non-bypassable RBAC: isSuperAdmin NEVER bypasses CI/CJ/CK (only seed_pilot_demo on Pilot accepts Founder).
 *   - Read-only pilot personas blocked from all write endpoints.
 *   - Manual BH (6B) and PIT (12A): unentered values strictly remain null.
 *   - Zero virtual "Da chi": generated DNC proposals start at status "pending_approval" with actualPaidVnd: 0.
 *   - Zero Unicode emoji, zero external dependencies.
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  DISBURSEMENT_PROPOSAL_STATUSES,
  DISBURSEMENT_PROPOSAL_STATUS_LABELS,
  resolveLiveSafetyGates,
  getVnDateParts,
  sanitizeOpsText,
  cleanOpsDocId
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfigStrict,
  fsGetDoc,
  fsBatchGetDocs,
  fsDrainCollection,
  fsDocName,
  runFirestoreTransaction,
  appendOpsAuditInTx,
  isPilotPersonaReadOnly
} from '../_lib/opsFirestore.js';
import {
  ATTENDANCE_OFFICES,
  isValidYearMonth,
  isValidIsoDate,
  isStaffProfileActiveStrict,
  normalizeAttendanceOfficeCode,
  normalizeAttendanceMarkOfficeCode,
  normalizeCostCenterOfficeCode,
  buildAttendanceClosureDocId,
  csvEscapeCell,
  canViewCompanyPayrollStrict,
  canManagePayrollRulesStrict,
  canDraftPayrollStrict,
  canClosePayrollStrict,
  canViewPersonalPayslipStrict
} from '../_lib/opsAttendanceCore.js';
import {
  PAYROLL_COST_UNITS,
  PAYROLL_COST_UNIT_LABELS,
  PAYROLL_RUN_STATUSES,
  PAYROLL_OBLIGATION_TYPES,
  PAYROLL_ERROR_CODES,
  PAYROLL_OVERTIME_DAY_TYPES,
  buildPayrollRuleDocId,
  buildPayrollRunDocId,
  buildPayrollObligationDocId,
  normalizePayrollCostUnit,
  normalizePayrollCostUnitKeyAscii,
  cleanPayrollRoleText,
  isNonAttendancePayrollStaff,
  validatePayrollRuleInput,
  computePayrollLine,
  computePayrollRunSummary,
  buildPayrollObligationsFromClosedRun,
  buildPayrollExcelWorkbookSpec,
  buildPilotPayrollDemoDataset
} from '../_lib/opsPayrollCore.js';

const NO_STORE_CACHE_CONTROL = 'no-store, private, max-age=0';
const MAX_INSURANCE_BATCH_ITEMS = 200;
const MAX_RULE_HISTORY_ENTRIES = 50;
const NV007_PRIMARY_EMAIL = 'ados@timestravel.vn';
const NV007_MIRROR_EMAIL = 'agm.timestravel@gmail.com';
const LIVE_PAUSED_MESSAGE = 'Phân hệ Lương & Bảo hiểm đang tạm khóa trên Live chờ bổ sung cột CH:CL trên Sheet PHÂN QUYỀN và xác nhận của Founder.';
const BATCH_GET_CHUNK_SIZE = 90;

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona, X-TT-Pilot-Test-Mode',
    Vary: 'Origin'
  };
}

function payrollJson(payload, status = 200, corsHeaders = {}, extraHeaders = {}) {
  return jsonResponse(payload, status, {
    ...(corsHeaders || {}),
    ...(extraHeaders || {}),
    'Cache-Control': NO_STORE_CACHE_CONTROL
  });
}

function toPayrollReadError(err, resourceLabel) {
  const upstreamStatus = Number(err?.status) || 0;
  return Object.assign(
    new Error(`Không thể đọc dữ liệu ${resourceLabel} từ Firestore. Vui lòng thử lại sau.`),
    {
      status: 503,
      code: 'PAYROLL_DATA_READ_FAILED',
      ...(upstreamStatus ? { upstreamStatus } : {})
    }
  );
}

function getDefaultYearMonth() {
  const vn = getVnDateParts(new Date());
  if (vn && isValidYearMonth(vn.ym)) return vn.ym;
  const iso = String(vn?.isoDate || '').trim();
  if (isValidIsoDate(iso)) return iso.slice(0, 7);
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getNextYearMonth(ym) {
  if (!isValidYearMonth(ym)) return getDefaultYearMonth();
  let y = Number(ym.slice(0, 4));
  let m = Number(ym.slice(5, 7)) + 1;
  if (m > 12) {
    m = 1;
    y += 1;
  }
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
}

function foldSearchText(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDocId(doc) {
  if (!doc) return '';
  if (doc.id) return String(doc.id).trim();
  if (doc.name) return String(doc.name).split('/').pop().trim();
  if (doc.data?.docId) return String(doc.data.docId).trim();
  return '';
}

function matchesDataEnv(docData, docId, dataEnv) {
  const rawEnv = String(docData?.dataEnv || '').trim().toLowerCase();
  if (rawEnv === 'live' || rawEnv === 'pilot') return rawEnv === dataEnv;
  if (docId && docId.startsWith('live__')) return dataEnv === 'live';
  if (docId && docId.startsWith('pilot__')) return dataEnv === 'pilot';
  return dataEnv === 'pilot';
}

function parseYmFromDoc(docData, docId, dataEnv) {
  const direct = String(docData?.ym || '').trim();
  if (isValidYearMonth(direct)) return direct;
  const prefix = `${dataEnv}__`;
  if (docId && docId.startsWith(prefix)) {
    const seg = docId.slice(prefix.length).split('__')[0] || '';
    if (isValidYearMonth(seg)) return seg;
  }
  return '';
}

function isAttendanceClosureLocked(closureData) {
  if (!closureData || typeof closureData !== 'object') return false;
  if (closureData.closed === false || closureData.locked === false) return false;
  const st = String(closureData.status || '').trim().toLowerCase();
  if (st === 'open' || st === 'reopened') return false;
  return true;
}

function readStrictNullableNumber(val) {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'string' && val.trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : NaN;
}

function readStrictNullableVnd(val) {
  const n = readStrictNullableNumber(val);
  if (n === null) return null;
  if (!Number.isFinite(n)) return NaN;
  const r = Math.round(n);
  return r === 0 ? 0 : r;
}

function readActorBoolStrictForRead(actor, propKey, colKey = '', aliasKey = '') {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.active === false || actor.departed === true || actor.isDeleted === true || actor.loginLocked === true) {
    return false;
  }
  if (actor[propKey] === false) return false;
  if (actor[propKey] === true) return true;
  if (aliasKey) {
    if (actor[aliasKey] === false) return false;
    if (actor[aliasKey] === true) return true;
  }
  const p = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : null;
  if (!p) return false;
  if (p[propKey] === false || (colKey && p[colKey] === false) || (aliasKey && p[aliasKey] === false)) {
    return false;
  }
  return Boolean(p[propKey] === true || (colKey && p[colKey] === true) || (aliasKey && p[aliasKey] === true));
}

function canReadPayrollRulesOrInsurance(actor) {
  return Boolean(
    canViewCompanyPayrollStrict(actor)
    || readActorBoolStrictForRead(actor, 'canManagePayrollRules', 'col_CI')
  );
}

function canDisbursePayrollObligationStrict(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isPilotPersonaReadOnly(actor)) return false;
  if (actor.active === false || actor.departed === true || actor.isDeleted === true || actor.loginLocked === true) {
    return false;
  }
  const sid = String(actor.staffId || '').trim().toUpperCase();
  // Strict non-bypassable RBAC: Founder / SuperAdmin is READ-ONLY on Payroll & Insurance (CH only)
  // and must NEVER inherit payment-accountant write access from generic isSuperAdmin -> canManagePaymentUnc.
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || sid === 'NV001') {
    return false;
  }
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  // Explicit deny always wins; zero implicit bypass by staffId/subrole/isPaymentAccountant
  // Require explicit PHÂN QUYỀN payment-disbursement flag (perms.col_BL / perms.canManagePaymentUnc)
  if (actor.canManagePaymentUnc === false || perms.canManagePaymentUnc === false || perms.col_BL === false) {
    return false;
  }
  return Boolean(
    perms.col_BL === true
    || perms.canManagePaymentUnc === true
  );
}

function canRecordObligationPaymentStrict(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isPilotPersonaReadOnly(actor)) return false;
  if (actor.active === false || actor.departed === true || actor.isDeleted === true || actor.loginLocked === true) {
    return false;
  }
  const sid = String(actor.staffId || '').trim().toUpperCase();
  // Strict non-bypassable RBAC: Founder (CH=true only), Sales, and VP attendance markers
  // without explicit CJ/CK or PHÂN QUYỀN col_BL/canManagePaymentUnc are strictly blocked (403).
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || sid === 'NV001') {
    return false;
  }
  return Boolean(
    canDraftPayrollStrict(actor)
    || canClosePayrollStrict(actor)
    || canDisbursePayrollObligationStrict(actor)
  );
}

function buildPayrollCapabilities(actor) {
  const isReadOnly = Boolean(isPilotPersonaReadOnly(actor));
  const CH = canViewCompanyPayrollStrict(actor);
  const CI_read = readActorBoolStrictForRead(actor, 'canManagePayrollRules', 'col_CI');
  const CJ_read = readActorBoolStrictForRead(actor, 'canDraftPayroll', 'col_CJ');
  const CK_read = readActorBoolStrictForRead(actor, 'canClosePayroll', 'col_CK');
  const CL = canViewPersonalPayslipStrict(actor);
  const CI = !isReadOnly && canManagePayrollRulesStrict(actor);
  const CJ = !isReadOnly && canDraftPayrollStrict(actor);
  const CK = !isReadOnly && canClosePayrollStrict(actor);

  const hasCompanyTabAccess = Boolean(CH || CI_read || CJ_read || CK_read);
  const availableTabs = [];
  if (hasCompanyTabAccess) {
    availableTabs.push('payroll', 'insurance', 'rules');
  }
  if (CL) {
    availableTabs.push('my_payslip');
  }
  const defaultTab = hasCompanyTabAccess ? 'payroll' : (CL ? 'my_payslip' : '');

  return {
    staffId: String(actor?.staffId || '').trim().toUpperCase(),
    name: sanitizeOpsText(actor?.name || actor?.email || '', 120),
    email: String(actor?.email || '').trim().toLowerCase(),
    isPersonaReadOnly: isReadOnly,
    CH,
    CI,
    CJ,
    CK,
    CL,
    canViewCompanyPayroll: CH,
    canManagePayrollRules: CI,
    canDraftPayroll: CJ,
    canClosePayroll: CK,
    canViewPersonalPayslip: CL,
    canRecordObligationPayment: canRecordObligationPaymentStrict(actor),
    availableTabs,
    tabs: availableTabs,
    defaultTab,
    hasCompanyTabAccess
  };
}

function buildDeterministicProposalNo(dataEnv, ym, payrollVersion, entityKey) {
  const ymCompact = String(ym || '').replace('-', '');
  const v = Math.max(1, Math.floor(Number(payrollVersion) || 1));
  const ent = String(entityKey || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 32);
  const envPrefix = dataEnv === 'live' ? '' : 'PILOT-';
  return `DNC-PRL-${envPrefix}${ymCompact}-V${v}-${ent}`;
}

function getRunOptimisticVersion(runDoc) {
  if (!runDoc || typeof runDoc !== 'object') return 0;
  const v = Number(runDoc.version ?? runDoc.payrollVersion);
  return Number.isInteger(v) && v >= 1 ? v : 1;
}

function getRunPayrollVersion(runDoc) {
  if (!runDoc || typeof runDoc !== 'object') return 1;
  const v = Number(runDoc.payrollVersion);
  return Number.isInteger(v) && v >= 1 ? v : 1;
}

function getVerifiedPaidFromObligation(ob) {
  if (!ob || typeof ob !== 'object') return 0;
  const payments = Array.isArray(ob.payments) ? ob.payments : [];
  let sum = 0;
  for (const p of payments) {
    if (!p || typeof p !== 'object') continue;
    if (!String(p.bankTxId || '').trim()) continue;
    const amt = readStrictNullableVnd(p.amountVnd);
    if (amt !== null && Number.isFinite(amt) && amt > 0) sum += amt;
  }
  return sum;
}

async function batchGetDocsChunked(env, saToken, docNames, transaction = null, fetcher = fetch) {
  const unique = Array.from(new Set((Array.isArray(docNames) ? docNames : []).filter(Boolean)));
  const out = new Map();
  for (let i = 0; i < unique.length; i += BATCH_GET_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + BATCH_GET_CHUNK_SIZE);
    const partial = await fsBatchGetDocs(env, saToken, chunk, transaction, fetcher);
    for (const [k, v] of partial.entries()) {
      out.set(k, v);
    }
  }
  return out;
}

function scoreStaffDedupePreference(rec) {
  let score = 0;
  if (rec.isDeleted !== true && rec.status !== 'archived_orphan') score += 1000;
  if (isStaffProfileActiveStrict(rec)) score += 300;
  const emails = [rec.klvEmail, rec.loginEmail, rec.email, rec.workEmail, rec.companyEmail]
    .map((e) => String(e || '').trim().toLowerCase())
    .filter(Boolean);
  if (emails.includes(NV007_PRIMARY_EMAIL)) score += 500;
  else if (emails.includes(NV007_MIRROR_EMAIL)) score -= 100;
  const cg = normalizeAttendanceOfficeCode(
    rec.attendanceOffice ?? rec.permissions?.attendanceOffice ?? rec.permissions?.col_CG
  );
  if (ATTENDANCE_OFFICES.includes(cg)) score += 200;
  if (rec.canMarkAttendance === true || rec.permissions?.canMarkAttendance === true || rec.permissions?.col_CB === true) {
    score += 50;
  }
  return score;
}

function normalizeStaffProfileRecord(raw, docId) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const staffId = String(src.staffId || docId || '').trim().toUpperCase();
  const perms = src.permissions && typeof src.permissions === 'object' ? src.permissions : {};
  const attendanceOffice = normalizeAttendanceOfficeCode(
    src.attendanceOffice ?? perms.attendanceOffice ?? perms.col_CG
  );
  const attendanceMarkOffice = normalizeAttendanceMarkOfficeCode(
    src.attendanceMarkOffice ?? perms.attendanceMarkOffice ?? perms.col_CC
  );
  const costCenterOffice = normalizePayrollCostUnit(
    src.costCenterOffice ?? perms.costCenterOffice ?? normalizeCostCenterOfficeCode(src.branchCode ?? src.branch ?? 'HQ'),
    'HQ'
  );
  const email = String(src.klvEmail || src.loginEmail || src.email || src.workEmail || src.companyEmail || '')
    .trim()
    .toLowerCase();
  const rawOrder = Number(src.sheetOrder);

  const cleanRole = cleanPayrollRoleText(src);
  return {
    ...src,
    staffId,
    name: sanitizeOpsText(src.name || src.fullName || email || staffId, 120),
    email,
    role: cleanRole,
    roleLabel: cleanRole,
    department: sanitizeOpsText(src.department || '', 80),
    sheetOrder: Number.isFinite(rawOrder) && rawOrder > 0 ? rawOrder : 999999,
    attendanceOffice,
    attendanceMarkOffice,
    costCenterOffice,
    permissions: {
      ...perms,
      attendanceOffice,
      col_CG: attendanceOffice,
      attendanceMarkOffice,
      col_CC: attendanceMarkOffice,
      costCenterOffice
    }
  };
}

function sortStaffList(list) {
  list.sort((a, b) => {
    const oa = Number.isFinite(Number(a.sheetOrder)) && Number(a.sheetOrder) > 0 ? Number(a.sheetOrder) : 999999;
    const ob = Number.isFinite(Number(b.sheetOrder)) && Number(b.sheetOrder) > 0 ? Number(b.sheetOrder) : 999999;
    if (oa !== ob) return oa - ob;
    return String(a.staffId || '').localeCompare(String(b.staffId || ''));
  });
  return list;
}

async function loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher) {
  let docs;
  try {
    docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 250, maxDocs: 2000 }, fetcher);
  } catch (err) {
    throw toPayrollReadError(err, 'hồ sơ nhân sự');
  }
  const byStaffId = new Map();
  for (const d of docs) {
    const raw = d?.data || {};
    const docId = extractDocId(d);
    if (raw.isDeleted === true || raw.status === 'archived_orphan') continue;
    if (!matchesDataEnv(raw, docId, dataEnv)) continue;
    const norm = normalizeStaffProfileRecord(raw, docId);
    if (!norm.staffId) continue;
    const prev = byStaffId.get(norm.staffId);
    if (!prev || scoreStaffDedupePreference(norm) > scoreStaffDedupePreference(prev)) {
      byStaffId.set(norm.staffId, norm);
    }
  }
  const allStaff = sortStaffList(Array.from(byStaffId.values()));
  const activeStaff = allStaff.filter((s) => isStaffProfileActiveStrict(s));
  return { allStaff, activeStaff, byStaffId };
}

async function loadPayrollRulesMap(env, saToken, dataEnv, fetcher) {
  let docs;
  try {
    docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.PAYROLL_RULES, { pageSize: 250, maxDocs: 2000 }, fetcher);
  } catch (err) {
    throw toPayrollReadError(err, 'quy tắc bảng lương');
  }
  const byStaffId = new Map();
  for (const d of docs) {
    const raw = d?.data || {};
    const docId = extractDocId(d);
    if (!matchesDataEnv(raw, docId, dataEnv)) continue;
    const sid = String(raw.staffId || docId.split('__').pop() || '').trim().toUpperCase();
    if (!sid) continue;
    byStaffId.set(sid, { ...raw, docId, staffId: sid });
  }
  return byStaffId;
}

async function loadPayrollObligationsForYm(env, saToken, dataEnv, ym, fetcher) {
  let docs;
  try {
    docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, { pageSize: 250, maxDocs: 2000 }, fetcher);
  } catch (err) {
    throw toPayrollReadError(err, 'nghĩa vụ chi lương & bảo hiểm');
  }
  const out = [];
  for (const d of docs) {
    const raw = d?.data || {};
    const docId = extractDocId(d);
    if (!matchesDataEnv(raw, docId, dataEnv)) continue;
    const docYm = parseYmFromDoc(raw, docId, dataEnv);
    if (docYm !== ym) continue;
    const verifiedPaidVnd = getVerifiedPaidFromObligation(raw);
    const amountVnd = readStrictNullableVnd(raw.amountVnd) ?? 0;
    out.push({
      ...raw,
      docId,
      obligationId: raw.obligationId || docId,
      verifiedPaidVnd,
      paidVerifiedVnd: verifiedPaidVnd,
      remainingToPayVnd: raw.obligationType === 'adjustment' && raw.direction === 'deduct_from_staff'
        ? 0
        : Math.max(0, amountVnd - verifiedPaidVnd)
    });
  }
  out.sort((a, b) => String(a.obligationType || '').localeCompare(String(b.obligationType || '')) || String(a.staffId || '').localeCompare(String(b.staffId || '')));
  return out;
}

async function loadRunAndClosure(env, saToken, dataEnv, ym, fetcher) {
  const runDocId = buildPayrollRunDocId(dataEnv, ym);
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const runDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_RUNS, runDocId);
  const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);
  let snapMap;
  try {
    snapMap = await fsBatchGetDocs(env, saToken, [runDocName, closureDocName], null, fetcher);
  } catch (err) {
    throw toPayrollReadError(err, 'kỳ lương và bản chốt công');
  }
  const runSnap = snapMap.get(runDocName) || { exists: false, data: null };
  const closureSnap = snapMap.get(closureDocName) || { exists: false, data: null };
  const runDoc = runSnap.exists && runSnap.data ? { ...runSnap.data, docId: runDocId } : null;
  const closureData = closureSnap.exists && isAttendanceClosureLocked(closureSnap.data)
    ? { ...closureSnap.data, docId: closureDocId }
    : null;
  return { runDocId, closureDocId, runDoc, closureData };
}

function buildClosureSnapMap(closureData) {
  const map = new Map();
  if (!closureData || typeof closureData !== 'object') return map;
  const list = Array.isArray(closureData.staffSnapshots) ? closureData.staffSnapshots : [];
  for (const snap of list) {
    if (!snap || typeof snap !== 'object') continue;
    const sid = String(snap.staffId || '').trim().toUpperCase();
    if (sid) map.set(sid, snap);
  }
  if (closureData.staffSnapshotsById && typeof closureData.staffSnapshotsById === 'object') {
    for (const [k, snap] of Object.entries(closureData.staffSnapshotsById)) {
      if (!snap || typeof snap !== 'object') continue;
      const sid = String(snap.staffId || k || '').trim().toUpperCase();
      if (sid && !map.has(sid)) map.set(sid, snap);
    }
  }
  return map;
}

function buildAttendanceSnapFromExistingLine(line) {
  if (!line || typeof line !== 'object') return null;
  const sid = String(line.staffId || '').trim().toUpperCase();
  if (!sid) return null;
  return {
    staffId: sid,
    name: line.name || '',
    role: line.role || '',
    attendanceOffice: line.attendanceOffice || 'NONE',
    costCenterOffice: line.costCenterOffice || 'HQ',
    paidDays: line.paidDaysE ?? line.paidDays ?? null,
    standardDays: line.standardDaysF ?? line.standardDays ?? null,
    actualWorkDays: line.actualWorkDays ?? 0,
    holidayDays: line.holidayDays ?? 0,
    annualLeaveDays: line.annualLeaveDays ?? 0,
    unpaidLeaveDays: line.unpaidLeaveDays ?? 0,
    overtimeDays: line.overtimeDays ?? 0,
    isTestSample: line.isTestSample === true
  };
}

function buildEffectivePayrollLines({
  ym,
  dataEnv,
  runDoc = null,
  closureData = null,
  activeStaff = [],
  staffById = new Map(),
  rulesById = new Map(),
  obligations = []
}) {
  if (runDoc && runDoc.status === PAYROLL_RUN_STATUSES.CLOSED) {
    const frozenLines = Array.isArray(runDoc.lines) ? runDoc.lines : [];
    const summary = computePayrollRunSummary(frozenLines, obligations);
    return { lines: frozenLines, summary, frozen: true };
  }

  const closureMap = buildClosureSnapMap(closureData);
  const runLineMap = new Map();
  for (const line of Array.isArray(runDoc?.lines) ? runDoc.lines : []) {
    const sid = String(line?.staffId || '').trim().toUpperCase();
    if (sid) runLineMap.set(sid, line);
  }
  const runAttSnapMap = (runDoc?.attendanceSnapsByStaffId && typeof runDoc.attendanceSnapsByStaffId === 'object')
    ? runDoc.attendanceSnapsByStaffId
    : {};
  const insuranceMap = (runDoc?.insuranceEntriesByStaffId && typeof runDoc.insuranceEntriesByStaffId === 'object')
    ? runDoc.insuranceEntriesByStaffId
    : {};
  const monthlyInputMap = (runDoc?.monthlyInputsByStaffId && typeof runDoc.monthlyInputsByStaffId === 'object')
    ? runDoc.monthlyInputsByStaffId
    : {};

  const orderedIds = [];
  const seen = new Set();
  const addId = (rawSid) => {
    const sid = String(rawSid || '').trim().toUpperCase();
    if (!sid || seen.has(sid)) return;
    seen.add(sid);
    orderedIds.push(sid);
  };

  // Preserve exact IMG_46 demo totals when a Pilot demo run is active
  const isScopedPilotDemoRun = Boolean(dataEnv === 'pilot' && runDoc && runDoc.isTestSample === true);
  if (isScopedPilotDemoRun) {
    for (const sid of runLineMap.keys()) addId(sid);
    for (const sid of Object.keys(runAttSnapMap)) addId(sid);
  } else {
    for (const sid of closureMap.keys()) addId(sid);
    for (const s of activeStaff) addId(s.staffId);
    for (const sid of runLineMap.keys()) addId(sid);
  }

  const lines = orderedIds.map((sid) => {
    const staffProfile = staffById.get(sid) || null;
    const ruleDoc = rulesById.get(sid) || null;
    const attendanceSnap = closureMap.get(sid)
      || runAttSnapMap[sid]
      || buildAttendanceSnapFromExistingLine(runLineMap.get(sid))
      || (staffProfile ? {
        staffId: sid,
        name: staffProfile.name,
        role: staffProfile.role || '',
        attendanceOffice: staffProfile.attendanceOffice || 'NONE',
        costCenterOffice: staffProfile.costCenterOffice || 'HQ',
        paidDays: null,
        standardDays: null,
        actualWorkDays: 0,
        holidayDays: 0,
        annualLeaveDays: 0,
        unpaidLeaveDays: 0,
        overtimeDays: 0
      } : null);

    return computePayrollLine({
      attendanceSnap,
      staffProfile,
      ruleDoc,
      insuranceEntry: insuranceMap[sid] || null,
      monthlyInput: monthlyInputMap[sid] || null,
      ym,
      dutySchedule: closureData?.dutySchedule || null
    });
  });

  const summary = computePayrollRunSummary(lines, obligations);
  return { lines, summary, frozen: false };
}

function filterLinesByOfficeAndQuery(lines, officeRaw, qFolded) {
  const officeClean = String(officeRaw || '').trim();
  const filterAll = !officeClean || officeClean.toLowerCase() === 'all';
  const targetUnit = filterAll ? '' : normalizePayrollCostUnit(officeClean, 'HQ');

  return (Array.isArray(lines) ? lines : []).filter((line) => {
    if (targetUnit && normalizePayrollCostUnit(line.costCenterOffice, 'HQ') !== targetUnit) {
      return false;
    }
    if (qFolded) {
      const hay = foldSearchText(`${line.staffId || ''} ${line.name || ''} ${line.role || ''} ${line.costCenterOffice || ''}`);
      if (!hay.includes(qFolded)) return false;
    }
    return true;
  });
}

function buildRuleStatusRow(staff, ruleDoc, ym) {
  const costCenterOffice = normalizePayrollCostUnit(
    ruleDoc?.costCenterOffice ?? staff?.costCenterOffice ?? staff?.attendanceOffice ?? 'HQ',
    'HQ'
  );
  const attendanceOffice = staff.attendanceOffice || ruleDoc?.attendanceOffice || 'NONE';
  const isNoAttendance = isNonAttendancePayrollStaff({ staffId: staff.staffId, attendanceOffice });
  const defaultPayType = isNoAttendance ? 'fixed' : 'by_days';
  const cleanRole = cleanPayrollRoleText(staff, ruleDoc);
  if (!ruleDoc || ruleDoc.active === false) {
    return {
      staffId: staff.staffId,
      name: staff.name || staff.staffId,
      email: staff.email || '',
      role: cleanRole,
      attendanceOffice,
      isNoAttendance,
      defaultPayType,
      costCenterOffice,
      ruleStatus: 'MISSING_RULE',
      rule: null,
      validationErrors: [],
      validationWarnings: [],
      history: Array.isArray(ruleDoc?.history) ? ruleDoc.history : [],
      version: Number(ruleDoc?.version) || 0,
      updatedAt: String(ruleDoc?.updatedAt || ''),
      updatedByName: sanitizeOpsText(ruleDoc?.updatedByName || '', 120),
      isTestSample: Boolean(ruleDoc?.isTestSample || staff?.isTestSample)
    };
  }

  const check = validatePayrollRuleInput({ ...ruleDoc, staffId: staff.staffId, ym });
  const hasSegError = check.errors.some((e) => String(e.code || '').includes('SEGMENT'));
  let ruleStatus = 'READY';
  if (hasSegError) ruleStatus = 'INVALID_SEGMENTS';
  else if (!check.ok) ruleStatus = 'MISSING_RULE';

  return {
    staffId: staff.staffId,
    name: staff.name || ruleDoc.name || staff.staffId,
    email: staff.email || '',
    role: cleanRole,
    attendanceOffice,
    isNoAttendance,
    defaultPayType,
    costCenterOffice,
    ruleStatus,
    rule: check.rule ? { ...ruleDoc, ...check.rule, history: undefined } : ruleDoc,
    validationErrors: check.errors,
    validationWarnings: check.warnings,
    history: Array.isArray(ruleDoc.history) ? ruleDoc.history : [],
    version: Number(ruleDoc.version) || 1,
    updatedAt: String(ruleDoc.updatedAt || ''),
    updatedByName: sanitizeOpsText(ruleDoc.updatedByName || '', 120),
    isTestSample: Boolean(ruleDoc.isTestSample || staff.isTestSample)
  };
}

function buildInsuranceRows(lines, runDoc, obligations) {
  const insMap = (runDoc?.insuranceEntriesByStaffId && typeof runDoc.insuranceEntriesByStaffId === 'object')
    ? runDoc.insuranceEntriesByStaffId
    : {};
  const insObligations = (Array.isArray(obligations) ? obligations : [])
    .filter((o) => String(o.obligationType || '').toLowerCase() === PAYROLL_OBLIGATION_TYPES.INSURANCE);
  const agencyPaidTotal = insObligations.reduce((acc, o) => acc + (Number(o.verifiedPaidVnd) || 0), 0);
  const agencyObligationStatus = insObligations.length === 0
    ? 'NOT_CREATED'
    : (insObligations.every((o) => o.status === 'PAID')
      ? 'PAID'
      : (agencyPaidTotal > 0 ? 'PARTIAL_PAID' : 'UNPAID'));

  const rows = (Array.isArray(lines) ? lines : []).map((line) => {
    const entry = insMap[line.staffId] || null;
    const participatesInsurance = typeof entry?.participatesInsurance === 'boolean'
      ? entry.participatesInsurance
      : (line.participatesInsurance !== false);
    const employerPaysEmployeeShare = typeof entry?.employerPaysEmployeeShare === 'boolean'
      ? entry.employerPaysEmployeeShare
      : (line.employerPaysEmployeeShare === true);

    return {
      staffId: line.staffId,
      name: line.name,
      role: line.role || '',
      attendanceOffice: line.attendanceOffice || 'NONE',
      costCenterOffice: normalizePayrollCostUnit(line.costCenterOffice, 'HQ'),
      participatesInsurance,
      employerPaysEmployeeShare,
      insuranceStatus: line.insuranceStatus || (participatesInsurance ? 'UNENTERED' : 'NOT_PARTICIPATING'),
      employerAmountVnd: entry ? readStrictNullableVnd(entry.employerAmountVnd) : readStrictNullableVnd(line.employerInsuranceVnd),
      employeeAmountVnd: entry ? readStrictNullableVnd(entry.employeeAmountVnd) : readStrictNullableVnd(line.employeeInsuranceRawVnd),
      adjustmentAmountVnd: entry ? readStrictNullableVnd(entry.adjustmentAmountVnd) : readStrictNullableVnd(line.insuranceAdjustmentVnd),
      employerAdjustmentVnd: entry ? readStrictNullableVnd(entry.employerAdjustmentVnd) : readStrictNullableVnd(line.employerAdjustmentVnd),
      employeeInsuranceK: readStrictNullableVnd(line.employeeInsuranceK),
      companyInsuranceExpenseVnd: readStrictNullableVnd(line.companyInsuranceExpenseVnd),
      agencyInsurancePayableVnd: readStrictNullableVnd(line.agencyInsurancePayableVnd),
      note: sanitizeOpsText(entry?.note || '', 300),
      updatedAt: String(entry?.updatedAt || ''),
      updatedByName: sanitizeOpsText(entry?.updatedByName || '', 120),
      isTestSample: Boolean(line.isTestSample)
    };
  });

  return {
    rows,
    agencyPaidTotalVnd: agencyPaidTotal,
    agencyObligationStatus,
    agencyObligationsCount: insObligations.length
  };
}

function buildCloseBlockersList(lines) {
  const blockers = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    if (line.ruleStatus === 'MISSING_RULE') {
      blockers.push({ staffId: line.staffId, name: line.name, code: PAYROLL_ERROR_CODES.MISSING_RULE, message: `${line.name} (${line.staffId}): thiếu quy tắc lương.` });
    } else if (line.ruleStatus === 'INVALID_SEGMENTS') {
      blockers.push({ staffId: line.staffId, name: line.name, code: PAYROLL_ERROR_CODES.INVALID_SEGMENTS, message: `${line.name} (${line.staffId}): đoạn hiệu lực lương không hợp lệ.` });
    } else if (line.ruleStatus === 'MISSING_OT_RULE' || line.overtimeStatus === 'MISSING_OT_RULE') {
      blockers.push({ staffId: line.staffId, name: line.name, code: PAYROLL_ERROR_CODES.MISSING_OT_RULE, message: `${line.name} (${line.staffId}): thiếu hệ số làm thêm.` });
    }
    if (line.insuranceStatus === 'UNENTERED') {
      blockers.push({ staffId: line.staffId, name: line.name, code: PAYROLL_ERROR_CODES.UNENTERED_INSURANCE, message: `${line.name} (${line.staffId}): chưa nhập số tiền bảo hiểm.` });
    }
  }
  return blockers;
}

function sanitizeMonthlyInputPatch(body, existing = {}) {
  const errors = [];
  const next = { ...(existing && typeof existing === 'object' ? existing : {}) };

  // NEVER allow mutating attendance paidDaysE or standardDaysF via payroll monthly inputs!
  delete next.paidDaysE;
  delete next.standardDaysF;

  if (body.monthlyAdditions !== undefined) {
    if (!Array.isArray(body.monthlyAdditions)) {
      errors.push('monthlyAdditions phải là mảng hợp lệ.');
    } else {
      next.monthlyAdditions = body.monthlyAdditions.slice(0, 50).map((item, idx) => ({
        id: cleanOpsDocId(String(item?.id || `add_${idx + 1}`), 48),
        name: sanitizeOpsText(item?.name || item?.label || 'Bổ sung tháng', 120),
        category: sanitizeOpsText(item?.category || item?.kind || '', 64),
        amountVnd: Math.round(Number(item?.amountVnd ?? item?.amount ?? 0) || 0),
        reason: sanitizeOpsText(item?.reason || item?.note || '', 240)
      }));
    }
  }
  if (body.monthlyAdditionsVnd !== undefined) {
    const v = readStrictNullableVnd(body.monthlyAdditionsVnd);
    if (v !== null && !Number.isFinite(v)) errors.push('monthlyAdditionsVnd không hợp lệ.');
    else next.monthlyAdditionsVnd = v;
  }

  if (body.monthlyDeductions !== undefined) {
    if (!Array.isArray(body.monthlyDeductions)) {
      errors.push('monthlyDeductions phải là mảng hợp lệ.');
    } else {
      next.monthlyDeductions = body.monthlyDeductions.slice(0, 50).map((item, idx) => ({
        id: cleanOpsDocId(String(item?.id || `ded_${idx + 1}`), 48),
        name: sanitizeOpsText(item?.name || item?.label || 'Khấu trừ tháng', 120),
        amountVnd: Math.round(Number(item?.amountVnd ?? item?.amount ?? 0) || 0),
        reason: sanitizeOpsText(item?.reason || item?.note || '', 240)
      }));
    }
  }
  if (body.monthlyDeductionsVnd !== undefined) {
    const v = readStrictNullableVnd(body.monthlyDeductionsVnd);
    if (v !== null && !Number.isFinite(v)) errors.push('monthlyDeductionsVnd không hợp lệ.');
    else next.monthlyDeductionsVnd = v;
  }

  const netOverrideField = body.fixedNetPayOverride !== undefined ? body.fixedNetPayOverride : body.netPayOverride;
  if (netOverrideField !== undefined) {
    const v = readStrictNullableVnd(netOverrideField);
    if (v !== null && (!Number.isFinite(v) || v < 0)) {
      errors.push('fixedNetPayOverride phải là số nguyên không âm hoặc null.');
    } else {
      next.fixedNetPayOverride = v;
      next.netPayOverride = v;
    }
  }

  if (body.pitTaxVnd !== undefined) {
    const v = readStrictNullableVnd(body.pitTaxVnd);
    if (v !== null && (!Number.isFinite(v) || v < 0)) {
      errors.push('pitTaxVnd phải là số nguyên không âm hoặc null.');
    } else {
      next.pitTaxVnd = v;
    }
  }

  if (body.otherExtraDeductionsVnd !== undefined) {
    const v = readStrictNullableVnd(body.otherExtraDeductionsVnd);
    if (v !== null && (!Number.isFinite(v) || v < 0)) {
      errors.push('otherExtraDeductionsVnd phải là số nguyên không âm hoặc null.');
    } else {
      next.otherExtraDeductionsVnd = v;
    }
  }

  if (body.timeSalaryOverride !== undefined) {
    const v = readStrictNullableVnd(body.timeSalaryOverride);
    if (v !== null && (!Number.isFinite(v) || v < 0)) {
      errors.push('timeSalaryOverride phải là số nguyên không âm hoặc null.');
    } else {
      next.timeSalaryOverride = v;
    }
  }

  if (body.overtimeDaySalaryBase !== undefined) {
    const v = readStrictNullableVnd(body.overtimeDaySalaryBase);
    if (v !== null && (!Number.isFinite(v) || v <= 0)) {
      errors.push('overtimeDaySalaryBase phải là số dương hoặc null.');
    } else {
      next.overtimeDaySalaryBase = v;
    }
  }

  if (body.overtimeByDayType !== undefined) {
    if (body.overtimeByDayType === null) {
      next.overtimeByDayType = null;
    } else if (typeof body.overtimeByDayType !== 'object' || Array.isArray(body.overtimeByDayType)) {
      errors.push('overtimeByDayType phải là đối tượng hợp lệ.');
    } else {
      const cleanOt = {};
      for (const [k, rawVal] of Object.entries(body.overtimeByDayType)) {
        if (!PAYROLL_OVERTIME_DAY_TYPES.includes(k)) {
          errors.push(`Loại ngày làm thêm không hợp lệ: ${k}.`);
          continue;
        }
        const d = readStrictNullableNumber(rawVal);
        if (d === null) continue;
        if (!Number.isFinite(d) || d < 0) {
          errors.push(`Số công làm thêm "${k}" phải không âm.`);
          continue;
        }
        if (d > 0) cleanOt[k] = d;
      }
      next.overtimeByDayType = cleanOt;
    }
  }

  if (body.segmentDaysByIndex !== undefined) {
    if (body.segmentDaysByIndex === null) {
      next.segmentDaysByIndex = null;
    } else if (Array.isArray(body.segmentDaysByIndex)) {
      const arr = [];
      for (const rawVal of body.segmentDaysByIndex) {
        const d = readStrictNullableNumber(rawVal);
        if (d === null || !Number.isFinite(d) || d < 0) {
          errors.push('segmentDaysByIndex chỉ chấp nhận số không âm.');
          break;
        }
        arr.push(d);
      }
      next.segmentDaysByIndex = arr;
    } else if (typeof body.segmentDaysByIndex === 'object') {
      const obj = {};
      for (const [k, rawVal] of Object.entries(body.segmentDaysByIndex)) {
        const d = readStrictNullableNumber(rawVal);
        if (d === null || !Number.isFinite(d) || d < 0) {
          errors.push('segmentDaysByIndex chỉ chấp nhận số không âm.');
          break;
        }
        obj[cleanOpsDocId(k, 48)] = d;
      }
      next.segmentDaysByIndex = obj;
    } else {
      errors.push('segmentDaysByIndex phải là mảng hoặc đối tượng hợp lệ.');
    }
  }

  const noteField = body.notes !== undefined ? body.notes : body.note;
  if (noteField !== undefined) {
    const cleanNote = sanitizeOpsText(noteField || '', 300);
    next.notes = cleanNote;
    next.note = cleanNote;
  }

  return { ok: errors.length === 0, errors, value: next };
}

function buildRuleSnapshotForHistory(prevRule, actor, nowIso) {
  const copy = { ...(prevRule && typeof prevRule === 'object' ? prevRule : {}) };
  delete copy.history;
  return {
    ...copy,
    archivedAt: nowIso,
    archivedByEmail: String(actor?.email || '').trim().toLowerCase(),
    archivedByName: sanitizeOpsText(actor?.name || actor?.email || '', 120),
    archivedByStaffId: String(actor?.staffId || '').trim().toUpperCase()
  };
}

function initDraftRunFromClosure(dataEnv, ym, closureData, actor, nowIso) {
  return {
    docId: buildPayrollRunDocId(dataEnv, ym),
    dataEnv,
    ym,
    payrollVersion: 1,
    version: 1,
    status: PAYROLL_RUN_STATUSES.DRAFT_FROM_ATTENDANCE,
    sourceClosureDocId: closureData?.docId || buildAttendanceClosureDocId(dataEnv, ym),
    attendanceLockedAt: String(closureData?.closedAt || ''),
    monthlyInputsByStaffId: {},
    insuranceEntriesByStaffId: {},
    lines: [],
    summary: null,
    isTestSample: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdByEmail: String(actor?.email || '').trim().toLowerCase(),
    createdByName: sanitizeOpsText(actor?.name || actor?.email || '', 120),
    createdByStaffId: String(actor?.staffId || '').trim().toUpperCase()
  };
}

async function resolveAuthenticatedPayrollContext(request, env, fetcher, corsHeaders) {
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return {
      ok: false,
      response: payrollJson({ ok: false, error: 'ORIGIN_FORBIDDEN', message: 'Nguồn truy cập không hợp lệ.' }, 403, corsHeaders)
    };
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    const extraHdrs = auth.clearCookieHeader ? { 'Set-Cookie': auth.clearCookieHeader } : {};
    return {
      ok: false,
      response: payrollJson({
        ok: false,
        error: auth.error || 'AUTH_REQUIRED',
        message: auth.message || 'Vui lòng đăng nhập tài khoản nội bộ.'
      }, auth.status || 401, corsHeaders, extraHdrs)
    };
  }

  const sysCfg = await loadOpsSystemConfigStrict(env, auth.saToken, fetcher);
  const dataEnv = sysCfg.activeDataEnv === 'live' ? 'live' : 'pilot';
  let liveGateSource = sysCfg;
  if (dataEnv === 'live' && typeof sysCfg.payrollEnabledLive !== 'boolean') {
    let rawCfgDoc;
    try {
      rawCfgDoc = await fsGetDoc(env, auth.saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher);
    } catch (err) {
      throw toPayrollReadError(err, 'cấu hình hệ thống');
    }
    if (rawCfgDoc?.data && typeof rawCfgDoc.data === 'object') {
      liveGateSource = { ...sysCfg, ...rawCfgDoc.data };
    }
  }
  const gates = resolveLiveSafetyGates(liveGateSource, dataEnv);

  return {
    ok: true,
    actor: auth.actor,
    saToken: auth.saToken,
    sysCfg,
    dataEnv,
    gates
  };
}

function buildLivePausedResponse(corsHeaders) {
  return payrollJson({
    ok: false,
    error: PAYROLL_ERROR_CODES.LIVE_PAUSED,
    message: LIVE_PAUSED_MESSAGE
  }, 403, corsHeaders);
}

function buildForbiddenResponse(message, corsHeaders) {
  return payrollJson({
    ok: false,
    error: PAYROLL_ERROR_CODES.FORBIDDEN,
    message: message || 'Tài khoản không có quyền thực hiện thao tác trên phân hệ Lương & Bảo hiểm.'
  }, 403, corsHeaders);
}

/* ============================================================================
 * GET HANDLERS
 * ============================================================================ */

async function handleBootstrapGet(ctx, ym, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv, gates } = ctx;
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const capabilities = buildPayrollCapabilities(actor);

  // Clean pause response on Live before CH:CL rollout
  if (dataEnv === 'live' && gates.payrollEnabledEffective === false) {
    return payrollJson({
      ok: true,
      dataEnv,
      ym,
      payrollEnabledEffective: false,
      payrollEnabledLive: false,
      gates: {
        payrollEnabledLive: false,
        payrollEnabledEffective: false
      },
      message: LIVE_PAUSED_MESSAGE,
      permissions: capabilities,
      actor: capabilities,
      availableTabs: [],
      tabs: [],
      defaultTab: '',
      attendanceLocked: false,
      runStatus: null,
      payrollVersion: 0,
      missingRuleCount: 0,
      unenteredInsuranceCount: 0,
      costUnits: PAYROLL_COST_UNITS,
      costUnitLabels: PAYROLL_COST_UNIT_LABELS
    }, 200, corsHeaders);
  }

  if (capabilities.availableTabs.length === 0) {
    return buildForbiddenResponse('Tài khoản chưa được cấp quyền truy cập phân hệ Lương & Bảo hiểm (CH:CL).', corsHeaders);
  }

  const { runDoc, closureData } = await loadRunAndClosure(env, saToken, dataEnv, ym, fetcher);
  const runStatus = runDoc?.status || null;
  const payrollVersion = runDoc ? getRunPayrollVersion(runDoc) : 0;

  let missingRuleCount = 0;
  let unenteredInsuranceCount = 0;
  if (capabilities.hasCompanyTabAccess) {
    const [staffBundle, rulesById] = await Promise.all([
      loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
      loadPayrollRulesMap(env, saToken, dataEnv, fetcher)
    ]);
    const built = buildEffectivePayrollLines({
      ym,
      dataEnv,
      runDoc,
      closureData,
      activeStaff: staffBundle.activeStaff,
      staffById: staffBundle.byStaffId,
      rulesById,
      obligations: []
    });
    missingRuleCount = built.summary.missingRuleCount;
    unenteredInsuranceCount = built.summary.unenteredInsuranceCount;
  }

  return payrollJson({
    ok: true,
    dataEnv,
    ym,
    payrollEnabledEffective: gates.payrollEnabledEffective,
    payrollEnabledLive: gates.payrollEnabledLive,
    gates: {
      payrollEnabledLive: gates.payrollEnabledLive,
      payrollEnabledEffective: gates.payrollEnabledEffective
    },
    permissions: capabilities,
    actor: capabilities,
    availableTabs: capabilities.availableTabs,
    tabs: capabilities.availableTabs,
    defaultTab: capabilities.defaultTab,
    attendanceLocked: Boolean(closureData),
    runStatus: capabilities.hasCompanyTabAccess ? runStatus : (runStatus === PAYROLL_RUN_STATUSES.CLOSED ? 'CLOSED' : null),
    payrollVersion: capabilities.hasCompanyTabAccess ? payrollVersion : 0,
    version: capabilities.hasCompanyTabAccess && runDoc ? getRunOptimisticVersion(runDoc) : 0,
    missingRuleCount,
    unenteredInsuranceCount,
    isTestSample: capabilities.hasCompanyTabAccess ? Boolean(runDoc?.isTestSample) : false,
    costUnits: PAYROLL_COST_UNITS,
    costUnitLabels: PAYROLL_COST_UNIT_LABELS
  }, 200, corsHeaders);
}

async function handleRunGet(ctx, url, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!canViewCompanyPayrollStrict(actor)) {
    return buildForbiddenResponse('Tài khoản chưa được cấp quyền xem bảng lương công ty (cột CH).', corsHeaders);
  }
  const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const office = String(url.searchParams.get('office') || 'all').trim();
  const qFolded = foldSearchText(url.searchParams.get('q') || '');

  const [{ runDoc, closureData, runDocId }, staffBundle, rulesById, obligations] = await Promise.all([
    loadRunAndClosure(env, saToken, dataEnv, ym, fetcher),
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadPayrollRulesMap(env, saToken, dataEnv, fetcher),
    loadPayrollObligationsForYm(env, saToken, dataEnv, ym, fetcher)
  ]);

  const built = buildEffectivePayrollLines({
    ym,
    dataEnv,
    runDoc,
    closureData,
    activeStaff: staffBundle.activeStaff,
    staffById: staffBundle.byStaffId,
    rulesById,
    obligations
  });

  const filteredLines = filterLinesByOfficeAndQuery(built.lines, office, qFolded);
  const filteredSummary = (office && office.toLowerCase() !== 'all') || qFolded
    ? computePayrollRunSummary(filteredLines, obligations)
    : built.summary;

  return payrollJson({
    ok: true,
    dataEnv,
    ym,
    docId: runDocId,
    exists: Boolean(runDoc),
    status: runDoc?.status || (closureData ? PAYROLL_RUN_STATUSES.DRAFT_FROM_ATTENDANCE : PAYROLL_RUN_STATUSES.DRAFT),
    payrollVersion: getRunPayrollVersion(runDoc),
    version: getRunOptimisticVersion(runDoc) || 1,
    frozen: built.frozen,
    attendanceLocked: Boolean(closureData),
    attendanceClosure: closureData ? {
      docId: closureData.docId,
      closedAt: String(closureData.closedAt || ''),
      closedByName: sanitizeOpsText(closureData.closedByName || '', 120),
      totalCountedStaff: Number(closureData.totalCountedStaff) || 0,
      isEarlyPilotClose: closureData.isEarlyPilotClose === true
    } : null,
    isTestSample: Boolean(runDoc?.isTestSample),
    closedAt: String(runDoc?.closedAt || ''),
    closedByEmail: String(runDoc?.closedByEmail || ''),
    closedByName: sanitizeOpsText(runDoc?.closedByName || '', 120),
    closedByStaffId: String(runDoc?.closedByStaffId || ''),
    isPublishedToEmployees: runDoc?.isPublishedToEmployees === true,
    lines: filteredLines,
    totalLinesCount: built.lines.length,
    summary: built.summary,
    filteredSummary,
    blockers: buildCloseBlockersList(built.lines),
    obligations,
    adjustments: obligations.filter((o) => String(o?.obligationType || '').toLowerCase() === 'adjustment'),
    costUnits: PAYROLL_COST_UNITS,
    costUnitLabels: PAYROLL_COST_UNIT_LABELS
  }, 200, corsHeaders);
}

async function handleRulesGet(ctx, url, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!canReadPayrollRulesOrInsurance(actor)) {
    return buildForbiddenResponse('Tài khoản chưa được cấp quyền xem quy tắc lương (cột CH hoặc CI).', corsHeaders);
  }
  const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const office = String(url.searchParams.get('office') || 'all').trim();
  const qFolded = foldSearchText(url.searchParams.get('q') || '');
  const missingOnly = String(url.searchParams.get('missingOnly') || '').trim().toLowerCase() === 'true';

  const [staffBundle, rulesById] = await Promise.all([
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadPayrollRulesMap(env, saToken, dataEnv, fetcher)
  ]);

  const seen = new Set();
  const allRows = [];
  for (const staff of staffBundle.activeStaff) {
    seen.add(staff.staffId);
    allRows.push(buildRuleStatusRow(staff, rulesById.get(staff.staffId) || null, ym));
  }
  // Include Pilot sample rules (NV_DEMO_*) that may not live in ops_staff_profiles
  if (dataEnv === 'pilot') {
    for (const [sid, ruleDoc] of rulesById.entries()) {
      if (seen.has(sid) || ruleDoc.isTestSample !== true) continue;
      seen.add(sid);
      allRows.push(buildRuleStatusRow({
        staffId: sid,
        name: ruleDoc.name || sid,
        email: '',
        role: ruleDoc.role || '',
        attendanceOffice: ruleDoc.attendanceOffice || 'NONE',
        costCenterOffice: ruleDoc.costCenterOffice || 'HQ',
        isTestSample: true
      }, ruleDoc, ym));
    }
  }

  const targetUnit = (!office || office.toLowerCase() === 'all') ? '' : normalizePayrollCostUnit(office, 'HQ');
  const rows = allRows.filter((row) => {
    if (missingOnly && row.ruleStatus === 'READY') return false;
    if (targetUnit && row.costCenterOffice !== targetUnit) return false;
    if (qFolded) {
      const hay = foldSearchText(`${row.staffId} ${row.name} ${row.email} ${row.role} ${row.costCenterOffice}`);
      if (!hay.includes(qFolded)) return false;
    }
    return true;
  });

  const counts = {
    total: allRows.length,
    ready: allRows.filter((r) => r.ruleStatus === 'READY').length,
    missing: allRows.filter((r) => r.ruleStatus === 'MISSING_RULE').length,
    invalidSegments: allRows.filter((r) => r.ruleStatus === 'INVALID_SEGMENTS').length
  };

  return payrollJson({
    ok: true,
    dataEnv,
    ym,
    rows,
    counts,
    costUnits: PAYROLL_COST_UNITS,
    costUnitLabels: PAYROLL_COST_UNIT_LABELS
  }, 200, corsHeaders);
}

async function handleInsuranceGet(ctx, url, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!canReadPayrollRulesOrInsurance(actor)) {
    return buildForbiddenResponse('Tài khoản chưa được cấp quyền xem bảng bảo hiểm (cột CH hoặc CI).', corsHeaders);
  }
  const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const office = String(url.searchParams.get('office') || 'all').trim();
  const qFolded = foldSearchText(url.searchParams.get('q') || '');

  const [{ runDoc, closureData }, staffBundle, rulesById, obligations] = await Promise.all([
    loadRunAndClosure(env, saToken, dataEnv, ym, fetcher),
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadPayrollRulesMap(env, saToken, dataEnv, fetcher),
    loadPayrollObligationsForYm(env, saToken, dataEnv, ym, fetcher)
  ]);

  const built = buildEffectivePayrollLines({
    ym,
    dataEnv,
    runDoc,
    closureData,
    activeStaff: staffBundle.activeStaff,
    staffById: staffBundle.byStaffId,
    rulesById,
    obligations
  });

  const insData = buildInsuranceRows(built.lines, runDoc, obligations);
  const targetUnit = (!office || office.toLowerCase() === 'all') ? '' : normalizePayrollCostUnit(office, 'HQ');
  const rows = insData.rows.filter((row) => {
    if (targetUnit && row.costCenterOffice !== targetUnit) return false;
    if (qFolded) {
      const hay = foldSearchText(`${row.staffId} ${row.name} ${row.role} ${row.costCenterOffice}`);
      if (!hay.includes(qFolded)) return false;
    }
    return true;
  });

  return payrollJson({
    ok: true,
    dataEnv,
    ym,
    runStatus: runDoc?.status || null,
    version: getRunOptimisticVersion(runDoc) || 1,
    payrollVersion: getRunPayrollVersion(runDoc),
    frozen: built.frozen,
    rows,
    unenteredCount: insData.rows.filter((r) => r.insuranceStatus === 'UNENTERED').length,
    companyInsuranceExpenseVnd: built.summary.totals.companyInsuranceExpenseVnd,
    employeeInsuranceVnd: built.summary.totals.employeeInsuranceVnd,
    agencyInsurancePayableVnd: built.summary.totals.agencyInsurancePayableVnd,
    verifiedPaidInsuranceVnd: insData.agencyPaidTotalVnd,
    agencyObligationStatus: insData.agencyObligationStatus,
    agencyObligationsCount: insData.agencyObligationsCount
  }, 200, corsHeaders);
}

async function handleObligationsGet(ctx, url, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!canViewCompanyPayrollStrict(actor)) {
    return buildForbiddenResponse('Tài khoản chưa được cấp quyền xem nghĩa vụ chi lương & bảo hiểm (cột CH).', corsHeaders);
  }
  const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }

  const obligations = await loadPayrollObligationsForYm(env, saToken, dataEnv, ym, fetcher);
  const propDocNames = obligations
    .map((o) => String(o.proposalDocId || o.proposalNo || '').trim())
    .filter(Boolean)
    .map((id) => fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, id));

  let propMap = new Map();
  if (propDocNames.length > 0) {
    try {
      propMap = await batchGetDocsChunked(env, saToken, propDocNames, null, fetcher);
    } catch (err) {
      throw toPayrollReadError(err, 'đề nghị chi liên kết');
    }
  }

  const enriched = obligations.map((ob) => {
    const pId = String(ob.proposalDocId || ob.proposalNo || '').trim();
    const pEntry = pId ? propMap.get(fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, pId)) : null;
    const pData = pEntry?.exists && pEntry.data ? pEntry.data : null;
    return {
      ...ob,
      proposal: pData ? {
        proposalNo: pData.proposalNo || pId,
        id: pData.id || pId,
        status: pData.status || 'approved',
        statusLabel: pData.statusLabel || DISBURSEMENT_PROPOSAL_STATUS_LABELS[pData.status] || pData.status,
        approvalSource: String(pData.approvalSource || ''),
        requiresFounderApproval: pData.requiresFounderApproval === true,
        amountVnd: readStrictNullableVnd(pData.amountVnd) ?? 0,
        approvedAmountVnd: readStrictNullableVnd(pData.approvedAmountVnd) ?? 0,
        actualPaidVnd: readStrictNullableVnd(pData.actualPaidVnd) ?? 0,
        remainingToPayVnd: readStrictNullableVnd(pData.remainingToPayVnd) ?? 0,
        linkedPcVoucherNo: String(pData.linkedPcVoucherNo || '')
      } : null
    };
  });

  const totals = {
    totalAmountVnd: 0,
    totalVerifiedPaidVnd: 0,
    totalRemainingVnd: 0,
    byType: {
      salary: { amountVnd: 0, paidVnd: 0, remainingVnd: 0 },
      insurance: { amountVnd: 0, paidVnd: 0, remainingVnd: 0 },
      pit_tax: { amountVnd: 0, paidVnd: 0, remainingVnd: 0 },
      adjustment: { amountVnd: 0, paidVnd: 0, remainingVnd: 0 }
    }
  };

  for (const ob of enriched) {
    const t = String(ob.obligationType || '').toLowerCase();
    const amt = readStrictNullableVnd(ob.amountVnd) ?? 0;
    const paid = readStrictNullableVnd(ob.verifiedPaidVnd) ?? 0;
    const rem = readStrictNullableVnd(ob.remainingToPayVnd) ?? 0;
    if (t === 'adjustment' && ob.direction === 'deduct_from_staff') {
      totals.byType.adjustment.amountVnd -= amt;
      continue;
    }
    totals.totalAmountVnd += amt;
    totals.totalVerifiedPaidVnd += paid;
    totals.totalRemainingVnd += rem;
    if (totals.byType[t]) {
      totals.byType[t].amountVnd += amt;
      totals.byType[t].paidVnd += paid;
      totals.byType[t].remainingVnd += rem;
    }
  }

  const adjustments = enriched.filter((ob) => String(ob.obligationType || '').toLowerCase() === 'adjustment');
  const dncProposals = enriched.map((ob) => ob.proposal).filter(Boolean);

  return payrollJson({
    ok: true,
    dataEnv,
    ym,
    obligations: enriched,
    dncProposals,
    adjustments,
    totals
  }, 200, corsHeaders);
}

async function handleMyPayslipGet(ctx, url, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!canViewPersonalPayslipStrict(actor)) {
    return buildForbiddenResponse('Tài khoản chưa được cấp quyền xem phiếu lương cá nhân (cột CL).', corsHeaders);
  }
  const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const myStaffId = String(actor?.staffId || '').trim().toUpperCase();
  const requestedStaffId = String(url.searchParams.get('staffId') || '').trim().toUpperCase();
  if (requestedStaffId && myStaffId && requestedStaffId !== myStaffId) {
    return payrollJson({
      ok: false,
      error: 'FOREIGN_PAYSLIP_FORBIDDEN',
      message: 'Bạn chỉ được phép xem phiếu lương cá nhân của chính mình.'
    }, 403, corsHeaders);
  }
  if (!myStaffId) {
    return payrollJson({
      ok: true,
      dataEnv,
      ym,
      available: false,
      status: 'MISSING_STAFF_ID',
      payslip: null,
      message: 'Tài khoản chưa được gắn mã nhân viên để tra cứu phiếu lương.'
    }, 200, corsHeaders);
  }

  const runDocId = buildPayrollRunDocId(dataEnv, ym);
  let runSnap;
  try {
    runSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.PAYROLL_RUNS, runDocId, fetcher);
  } catch (err) {
    throw toPayrollReadError(err, 'phiếu lương cá nhân');
  }
  const runData = runSnap?.data || null;
  // Strictly hide draft or unpublished payroll runs from employees!
  if (!runData || runData.status !== PAYROLL_RUN_STATUSES.CLOSED) {
    return payrollJson({
      ok: true,
      dataEnv,
      ym,
      available: false,
      status: 'NOT_CLOSED',
      payslip: null,
      message: 'Kỳ lương này chưa được chốt / chưa công bố phiếu lương cá nhân.'
    }, 200, corsHeaders);
  }

  const myLine = (Array.isArray(runData.lines) ? runData.lines : []).find(
    (l) => String(l?.staffId || '').trim().toUpperCase() === myStaffId
  );
  if (!myLine) {
    return payrollJson({
      ok: true,
      dataEnv,
      ym,
      available: false,
      status: 'NO_LINE',
      payslip: null,
      message: 'Không tìm thấy phiếu lương của bạn trong kỳ đã chốt này.'
    }, 200, corsHeaders);
  }

  // Load actor's own salary obligation doc to expose verified bank payout status (8A/Q6)
  const myPayrollVersion = getRunPayrollVersion(runData);
  const myObId = buildPayrollObligationDocId(dataEnv, ym, myPayrollVersion, myStaffId, PAYROLL_OBLIGATION_TYPES.SALARY);
  let myObligation = null;
  try {
    const obSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, myObId, fetcher);
    if (obSnap?.data && matchesDataEnv(obSnap.data, myObId, dataEnv)) {
      myObligation = obSnap.data;
    }
  } catch (err) {
    throw toPayrollReadError(err, 'trạng thái chi trả phiếu lương cá nhân');
  }
  if (!myObligation) {
    try {
      const ymObs = await loadPayrollObligationsForYm(env, saToken, dataEnv, ym, fetcher);
      myObligation = ymObs.find((o) => (
        String(o?.staffId || '').trim().toUpperCase() === myStaffId
        && String(o?.obligationType || '').toLowerCase() === 'salary'
      )) || null;
    } catch (_) {}
  }
  const myPayments = Array.isArray(myObligation?.payments) ? myObligation.payments : [];
  const verifiedPaidVnd = getVerifiedPaidFromObligation(myObligation);
  const netPayAmount = readStrictNullableVnd(myLine.netPayM);
  const obAmount = readStrictNullableVnd(myObligation?.amountVnd) ?? netPayAmount ?? 0;
  const remainingToPayVnd = myObligation
    ? Math.max(0, obAmount - verifiedPaidVnd)
    : (netPayAmount !== null ? Math.max(0, netPayAmount) : null);
  const paymentStatus = verifiedPaidVnd <= 0
    ? 'UNPAID'
    : (remainingToPayVnd === 0 ? 'PAID' : 'PARTIAL_PAID');

  // Strictly own-only projection (ZERO peer info, ZERO company totals)
  const payslip = {
    ym,
    payrollVersion: myPayrollVersion,
    closedAt: String(runData.closedAt || ''),
    closedByName: sanitizeOpsText(runData.closedByName || '', 120),
    staffId: myLine.staffId,
    name: myLine.name,
    role: myLine.role || '',
    attendanceOffice: myLine.attendanceOffice || 'NONE',
    costCenterOffice: normalizePayrollCostUnit(myLine.costCenterOffice, 'HQ'),
    payType: myLine.payType || 'by_days',
    paidDaysE: myLine.paidDaysE ?? null,
    standardDaysF: myLine.standardDaysF ?? null,
    actualWorkDays: myLine.actualWorkDays ?? 0,
    holidayDays: myLine.holidayDays ?? 0,
    annualLeaveDays: myLine.annualLeaveDays ?? 0,
    unpaidLeaveDays: myLine.unpaidLeaveDays ?? 0,
    overtimeDays: myLine.overtimeDays ?? 0,
    baseSalaryG: myLine.baseSalaryG ?? null,
    probationRate: myLine.probationRate ?? 1,
    timeSalaryH: myLine.timeSalaryH ?? null,
    allowancesI: myLine.allowancesI ?? null,
    allowanceBreakdown: Array.isArray(myLine.allowanceBreakdown) ? myLine.allowanceBreakdown : [],
    monthlyAdditions: Array.isArray(myLine.monthlyAdditions) ? myLine.monthlyAdditions : [],
    overtimePay: myLine.overtimePay ?? null,
    overtimeBreakdown: Array.isArray(myLine.overtimeBreakdown) ? myLine.overtimeBreakdown : [],
    grossSalaryJ: myLine.grossSalaryJ ?? null,
    employeeInsuranceK: myLine.employeeInsuranceK ?? null,
    employerPaysEmployeeShare: myLine.employerPaysEmployeeShare === true,
    participatesInsurance: myLine.participatesInsurance !== false,
    pitTaxVnd: myLine.pitTaxVnd ?? 0,
    otherDeductionsL: myLine.otherDeductionsL ?? 0,
    monthlyDeductions: Array.isArray(myLine.monthlyDeductions) ? myLine.monthlyDeductions : [],
    netPayM: myLine.netPayM ?? null,
    segmentBreakdown: Array.isArray(myLine.segmentBreakdown) ? myLine.segmentBreakdown : [],
    notes: myLine.notes || '',
    verifiedPaidVnd,
    paidVerifiedVnd: verifiedPaidVnd,
    remainingToPayVnd,
    paymentStatus,
    payments: myPayments,
    isTestSample: Boolean(myLine.isTestSample || runData.isTestSample)
  };

  return payrollJson({
    ok: true,
    dataEnv,
    ym,
    available: true,
    status: 'CLOSED',
    payslip
  }, 200, corsHeaders);
}

async function loadExportSpecForYm(ctx, ym) {
  const { env, fetcher, saToken, dataEnv } = ctx;
  const [{ runDoc, closureData }, staffBundle, rulesById, obligations] = await Promise.all([
    loadRunAndClosure(env, saToken, dataEnv, ym, fetcher),
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadPayrollRulesMap(env, saToken, dataEnv, fetcher),
    loadPayrollObligationsForYm(env, saToken, dataEnv, ym, fetcher)
  ]);

  const built = buildEffectivePayrollLines({
    ym,
    dataEnv,
    runDoc,
    closureData,
    activeStaff: staffBundle.activeStaff,
    staffById: staffBundle.byStaffId,
    rulesById,
    obligations
  });
  const insData = buildInsuranceRows(built.lines, runDoc, obligations);

  return buildPayrollExcelWorkbookSpec({
    run: {
      ...(runDoc || {}),
      ym,
      lines: built.lines,
      obligations
    },
    insuranceRows: insData.rows,
    ym
  });
}

async function handleExportPayloadGet(ctx, url, corsHeaders) {
  if (!canViewCompanyPayrollStrict(ctx.actor)) {
    return buildForbiddenResponse('Tài khoản chưa được cấp quyền xuất bảng lương (cột CH).', corsHeaders);
  }
  const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const spec = await loadExportSpecForYm(ctx, ym);
  return payrollJson({
    ok: true,
    dataEnv: ctx.dataEnv,
    ym,
    filename: spec.filename,
    sheets: spec.sheets
  }, 200, corsHeaders);
}

async function handleExportCsvGet(ctx, url, corsHeaders) {
  if (!canViewCompanyPayrollStrict(ctx.actor)) {
    return buildForbiddenResponse('Tài khoản chưa được cấp quyền xuất CSV bảng lương (cột CH).', corsHeaders);
  }
  const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const spec = await loadExportSpecForYm(ctx, ym);
  const sheet1 = spec.sheets[0];
  const cols = sheet1.columns || [];

  const csvLines = [];
  csvLines.push(cols.map((c) => csvEscapeCell(c.header)).join(','));
  if (sheet1.summaryTopRow) {
    csvLines.push(cols.map((c) => {
      const val = sheet1.summaryTopRow[c.key];
      return val === null || val === undefined ? '' : csvEscapeCell(val);
    }).join(','));
  }
  for (const row of sheet1.rows || []) {
    csvLines.push(cols.map((c) => {
      const val = row[c.key];
      return val === null || val === undefined ? '' : csvEscapeCell(val);
    }).join(','));
  }

  const csvText = `\uFEFF${csvLines.join('\r\n')}\r\n`;
  return new Response(csvText, {
    status: 200,
    headers: {
      ...(corsHeaders || {}),
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="TimesTravel_BangLuong_${ym}.csv"`,
      'Cache-Control': NO_STORE_CACHE_CONTROL
    }
  });
}

/* ============================================================================
 * POST HANDLERS
 * ============================================================================ */

async function handleSaveRulePost(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (isPilotPersonaReadOnly(actor) || !canManagePayrollRulesStrict(actor)) {
    return buildForbiddenResponse('Chỉ người có quyền quản lý quy tắc lương (cột CI) mới được lưu quy tắc.', corsHeaders);
  }

  const ym = String(body.ym || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }

  const validation = validatePayrollRuleInput({ ...body, ym });
  if (!validation.ok || !validation.rule) {
    return payrollJson({
      ok: false,
      error: 'INVALID_RULE_INPUT',
      message: validation.errors[0]?.message || 'Dữ liệu quy tắc lương không hợp lệ.',
      errors: validation.errors,
      warnings: validation.warnings
    }, 400, corsHeaders);
  }

  const staffId = validation.rule.staffId;
  const ruleDocId = buildPayrollRuleDocId(dataEnv, staffId);
  const runDocId = buildPayrollRunDocId(dataEnv, ym);
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const [staffBundle, rulesById] = await Promise.all([
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadPayrollRulesMap(env, saToken, dataEnv, fetcher)
  ]);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const ruleDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_RULES, ruleDocId);
    const runDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_RUNS, runDocId);
    const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);
    const snap = await tx.batchGet([ruleDocName, runDocName, closureDocName]);

    const prevRuleEntry = snap.get(ruleDocName);
    const prevRule = prevRuleEntry?.exists && prevRuleEntry.data ? prevRuleEntry.data : null;
    const nowIso = new Date().toISOString();
    const prevHistory = Array.isArray(prevRule?.history) ? prevRule.history : [];
    const nextHistory = prevRule
      ? [...prevHistory, buildRuleSnapshotForHistory(prevRule, actor, nowIso)].slice(-MAX_RULE_HISTORY_ENTRIES)
      : [];
    const nextVersion = prevRule ? ((Number(prevRule.version) || 1) + 1) : 1;

    const nextRuleDoc = {
      ...validation.rule,
      docId: ruleDocId,
      dataEnv,
      version: nextVersion,
      history: nextHistory,
      createdAt: String(prevRule?.createdAt || nowIso),
      createdByEmail: String(prevRule?.createdByEmail || actor.email || '').trim().toLowerCase(),
      updatedAt: nowIso,
      updatedByEmail: String(actor.email || '').trim().toLowerCase(),
      updatedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
      updatedByStaffId: String(actor.staffId || '').trim().toUpperCase()
    };

    tx.set(OPS_COLLECTIONS.PAYROLL_RULES, ruleDocId, nextRuleDoc);

    // Recompute unclosed draft run if one exists (NEVER touch CLOSED runs!)
    let draftRunUpdated = false;
    const runEntry = snap.get(runDocName);
    if (runEntry?.exists && runEntry.data && runEntry.data.status !== PAYROLL_RUN_STATUSES.CLOSED) {
      const closureEntry = snap.get(closureDocName);
      const closureData = closureEntry?.exists && isAttendanceClosureLocked(closureEntry.data)
        ? { ...closureEntry.data, docId: closureDocId }
        : null;
      const freshRules = new Map(rulesById);
      freshRules.set(staffId, nextRuleDoc);
      const built = buildEffectivePayrollLines({
        ym,
        dataEnv,
        runDoc: { ...runEntry.data, docId: runDocId },
        closureData,
        activeStaff: staffBundle.activeStaff,
        staffById: staffBundle.byStaffId,
        rulesById: freshRules,
        obligations: []
      });
      const nextRunDoc = {
        ...runEntry.data,
        docId: runDocId,
        dataEnv,
        ym,
        lines: built.lines,
        summary: built.summary,
        missingRuleCount: built.summary.missingRuleCount,
        totalLines: built.lines.length,
        version: getRunOptimisticVersion(runEntry.data) + 1,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.PAYROLL_RUNS, runDocId, nextRunDoc);
      draftRunUpdated = true;
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_payroll_rule',
      entityType: 'payroll_rule',
      entityId: ruleDocId,
      dataEnv,
      detail: {
        staffId,
        ym,
        version: nextVersion,
        payType: nextRuleDoc.payType,
        costCenterOffice: nextRuleDoc.costCenterOffice,
        draftRunUpdated
      }
    });

    return { rule: nextRuleDoc, draftRunUpdated };
  }, { fetcher });

  return payrollJson({
    ok: true,
    dataEnv,
    ym,
    rule: txOut.rule,
    draftRunUpdated: txOut.draftRunUpdated,
    warnings: validation.warnings
  }, 200, corsHeaders);
}

async function handleSaveMonthlyInputsPost(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (isPilotPersonaReadOnly(actor) || !canDraftPayrollStrict(actor)) {
    return buildForbiddenResponse('Chỉ người có quyền lập nháp bảng lương (cột CJ) mới được cập nhật khoản tháng.', corsHeaders);
  }

  const ym = String(body.ym || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const staffId = cleanOpsDocId(String(body.staffId || '').trim().toUpperCase(), 32);
  if (!staffId) {
    return payrollJson({ ok: false, error: 'MISSING_STAFF_ID', message: 'Thiếu mã nhân viên (staffId).' }, 400, corsHeaders);
  }

  const runDocId = buildPayrollRunDocId(dataEnv, ym);
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const [staffBundle, rulesById] = await Promise.all([
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadPayrollRulesMap(env, saToken, dataEnv, fetcher)
  ]);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const runDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_RUNS, runDocId);
    const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);
    const ruleDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_RULES, buildPayrollRuleDocId(dataEnv, staffId));
    const snap = await tx.batchGet([runDocName, closureDocName, ruleDocName]);

    const runEntry = snap.get(runDocName);
    const closureEntry = snap.get(closureDocName);
    const closureData = closureEntry?.exists && isAttendanceClosureLocked(closureEntry.data)
      ? { ...closureEntry.data, docId: closureDocId }
      : null;

    if (runEntry?.exists && runEntry.data?.status === PAYROLL_RUN_STATUSES.CLOSED) {
      throw Object.assign(
        new Error('Kỳ lương này đã chốt vĩnh viễn, không thể chỉnh sửa khoản tháng.'),
        { status: 409, code: PAYROLL_ERROR_CODES.ALREADY_CLOSED }
      );
    }

    const nowIso = new Date().toISOString();
    let runBase = runEntry?.exists && runEntry.data ? { ...runEntry.data, docId: runDocId } : null;
    if (!runBase) {
      if (!closureData) {
        throw Object.assign(
          new Error(`Kỳ chấm công ${ym} chưa chốt nên chưa thể khởi tạo nháp lương.`),
          { status: 409, code: PAYROLL_ERROR_CODES.ATTENDANCE_NOT_LOCKED }
        );
      }
      runBase = initDraftRunFromClosure(dataEnv, ym, closureData, actor, nowIso);
    }

    const prevMap = (runBase.monthlyInputsByStaffId && typeof runBase.monthlyInputsByStaffId === 'object')
      ? { ...runBase.monthlyInputsByStaffId }
      : {};
    const patchCheck = sanitizeMonthlyInputPatch(body, prevMap[staffId] || {});
    if (!patchCheck.ok) {
      throw Object.assign(
        new Error(patchCheck.errors[0] || 'Dữ liệu đầu vào tháng không hợp lệ.'),
        { status: 400, code: 'INVALID_MONTHLY_INPUT', errors: patchCheck.errors }
      );
    }

    prevMap[staffId] = {
      ...patchCheck.value,
      updatedAt: nowIso,
      updatedByEmail: String(actor.email || '').trim().toLowerCase(),
      updatedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
      updatedByStaffId: String(actor.staffId || '').trim().toUpperCase()
    };

    const freshRules = new Map(rulesById);
    const ruleEntry = snap.get(ruleDocName);
    if (ruleEntry?.exists && ruleEntry.data) freshRules.set(staffId, { ...ruleEntry.data, staffId });

    const updatedBase = { ...runBase, monthlyInputsByStaffId: prevMap };
    const built = buildEffectivePayrollLines({
      ym,
      dataEnv,
      runDoc: updatedBase,
      closureData,
      activeStaff: staffBundle.activeStaff,
      staffById: staffBundle.byStaffId,
      rulesById: freshRules,
      obligations: []
    });

    const nextVersion = getRunOptimisticVersion(runBase) + 1;
    const nextRunDoc = {
      ...updatedBase,
      status: runBase.status === PAYROLL_RUN_STATUSES.DRAFT_FROM_ATTENDANCE
        ? PAYROLL_RUN_STATUSES.DRAFT
        : (runBase.status || PAYROLL_RUN_STATUSES.DRAFT),
      lines: built.lines,
      summary: built.summary,
      missingRuleCount: built.summary.missingRuleCount,
      totalLines: built.lines.length,
      version: nextVersion,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.PAYROLL_RUNS, runDocId, nextRunDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_payroll_monthly_inputs',
      entityType: 'payroll_run',
      entityId: runDocId,
      dataEnv,
      detail: { ym, staffId, version: nextVersion }
    });

    return {
      line: built.lines.find((l) => l.staffId === staffId) || null,
      summary: built.summary,
      version: nextVersion,
      payrollVersion: getRunPayrollVersion(nextRunDoc)
    };
  }, { fetcher });

  return payrollJson({
    ok: true,
    dataEnv,
    ym,
    staffId,
    line: txOut.line,
    summary: txOut.summary,
    version: txOut.version,
    payrollVersion: txOut.payrollVersion
  }, 200, corsHeaders);
}

async function handleSaveInsuranceBatchPost(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  const allowed = !isPilotPersonaReadOnly(actor) && (canDraftPayrollStrict(actor) || canManagePayrollRulesStrict(actor));
  if (!allowed) {
    return buildForbiddenResponse('Chỉ người có quyền lập nháp lương (CJ) hoặc quản lý quy tắc (CI) mới được nhập bảo hiểm.', corsHeaders);
  }

  const ym = String(body.ym || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }

  const rawEntries = Array.isArray(body.entries)
    ? body.entries
    : (Array.isArray(body.items) ? body.items : (Array.isArray(body.rows) ? body.rows : null));
  if (!rawEntries || rawEntries.length === 0) {
    return payrollJson({ ok: false, error: 'EMPTY_INSURANCE_BATCH', message: 'Danh sách bảo hiểm cần lưu đang trống.' }, 400, corsHeaders);
  }
  if (rawEntries.length > MAX_INSURANCE_BATCH_ITEMS) {
    return payrollJson({ ok: false, error: 'INSURANCE_BATCH_TOO_LARGE', message: `Tối đa ${MAX_INSURANCE_BATCH_ITEMS} dòng bảo hiểm mỗi lần lưu.` }, 400, corsHeaders);
  }

  const validatedEntries = [];
  for (let i = 0; i < rawEntries.length; i += 1) {
    const item = rawEntries[i];
    if (!item || typeof item !== 'object') {
      return payrollJson({ ok: false, error: 'INVALID_INSURANCE_ENTRY', message: `Dòng bảo hiểm #${i + 1} không hợp lệ.` }, 400, corsHeaders);
    }
    const sid = cleanOpsDocId(String(item.staffId || '').trim().toUpperCase(), 32);
    if (!sid) {
      return payrollJson({ ok: false, error: 'MISSING_STAFF_ID', message: `Dòng bảo hiểm #${i + 1} thiếu mã nhân viên.` }, 400, corsHeaders);
    }
    const employerAmountVnd = readStrictNullableVnd(item.employerAmountVnd);
    const employeeAmountVnd = readStrictNullableVnd(item.employeeAmountVnd);
    const adjustmentAmountVnd = readStrictNullableVnd(item.adjustmentAmountVnd);
    const employerAdjustmentVnd = readStrictNullableVnd(item.employerAdjustmentVnd);
    if (employerAmountVnd !== null && (!Number.isFinite(employerAmountVnd) || employerAmountVnd < 0)) {
      return payrollJson({ ok: false, error: 'INVALID_INSURANCE_AMOUNT', message: `${sid}: BH DN đóng phải là số không âm hoặc để trống.` }, 400, corsHeaders);
    }
    if (employeeAmountVnd !== null && (!Number.isFinite(employeeAmountVnd) || employeeAmountVnd < 0)) {
      return payrollJson({ ok: false, error: 'INVALID_INSURANCE_AMOUNT', message: `${sid}: BH NLĐ đóng phải là số không âm hoặc để trống.` }, 400, corsHeaders);
    }
    if (adjustmentAmountVnd !== null && !Number.isFinite(adjustmentAmountVnd)) {
      return payrollJson({ ok: false, error: 'INVALID_INSURANCE_AMOUNT', message: `${sid}: điều chỉnh cơ quan BH không hợp lệ.` }, 400, corsHeaders);
    }
    if (employerAdjustmentVnd !== null && !Number.isFinite(employerAdjustmentVnd)) {
      return payrollJson({ ok: false, error: 'INVALID_INSURANCE_AMOUNT', message: `${sid}: điều chỉnh BH DN không hợp lệ.` }, 400, corsHeaders);
    }

    validatedEntries.push({
      staffId: sid,
      hasParticipates: typeof item.participatesInsurance === 'boolean',
      participatesInsurance: item.participatesInsurance,
      hasEmployerPays: typeof item.employerPaysEmployeeShare === 'boolean',
      employerPaysEmployeeShare: item.employerPaysEmployeeShare,
      hasEmployerAmt: item.employerAmountVnd !== undefined,
      employerAmountVnd,
      hasEmployeeAmt: item.employeeAmountVnd !== undefined,
      employeeAmountVnd,
      hasAdjAmt: item.adjustmentAmountVnd !== undefined,
      adjustmentAmountVnd,
      hasEmprAdjAmt: item.employerAdjustmentVnd !== undefined,
      employerAdjustmentVnd,
      hasNote: item.note !== undefined,
      note: sanitizeOpsText(item.note || '', 300)
    });
  }

  const runDocId = buildPayrollRunDocId(dataEnv, ym);
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const [staffBundle, rulesById] = await Promise.all([
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadPayrollRulesMap(env, saToken, dataEnv, fetcher)
  ]);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const runDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_RUNS, runDocId);
    const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);
    const snap = await tx.batchGet([runDocName, closureDocName]);

    const runEntry = snap.get(runDocName);
    const closureEntry = snap.get(closureDocName);
    const closureData = closureEntry?.exists && isAttendanceClosureLocked(closureEntry.data)
      ? { ...closureEntry.data, docId: closureDocId }
      : null;

    if (runEntry?.exists && runEntry.data?.status === PAYROLL_RUN_STATUSES.CLOSED) {
      throw Object.assign(
        new Error('Kỳ lương này đã chốt vĩnh viễn, không thể cập nhật bảo hiểm.'),
        { status: 409, code: PAYROLL_ERROR_CODES.ALREADY_CLOSED }
      );
    }

    const nowIso = new Date().toISOString();
    let runBase = runEntry?.exists && runEntry.data ? { ...runEntry.data, docId: runDocId } : null;
    if (!runBase) {
      if (!closureData) {
        throw Object.assign(
          new Error(`Kỳ chấm công ${ym} chưa chốt nên chưa thể lưu bảng bảo hiểm.`),
          { status: 409, code: PAYROLL_ERROR_CODES.ATTENDANCE_NOT_LOCKED }
        );
      }
      runBase = initDraftRunFromClosure(dataEnv, ym, closureData, actor, nowIso);
    }

    const insMap = (runBase.insuranceEntriesByStaffId && typeof runBase.insuranceEntriesByStaffId === 'object')
      ? { ...runBase.insuranceEntriesByStaffId }
      : {};

    for (const v of validatedEntries) {
      const prev = insMap[v.staffId] && typeof insMap[v.staffId] === 'object' ? insMap[v.staffId] : {};
      insMap[v.staffId] = {
        ...prev,
        staffId: v.staffId,
        participatesInsurance: v.hasParticipates ? v.participatesInsurance : (typeof prev.participatesInsurance === 'boolean' ? prev.participatesInsurance : true),
        employerPaysEmployeeShare: v.hasEmployerPays ? v.employerPaysEmployeeShare : (prev.employerPaysEmployeeShare === true),
        employerAmountVnd: v.hasEmployerAmt ? v.employerAmountVnd : (prev.employerAmountVnd !== undefined ? prev.employerAmountVnd : null),
        employeeAmountVnd: v.hasEmployeeAmt ? v.employeeAmountVnd : (prev.employeeAmountVnd !== undefined ? prev.employeeAmountVnd : null),
        adjustmentAmountVnd: v.hasAdjAmt ? v.adjustmentAmountVnd : (prev.adjustmentAmountVnd !== undefined ? prev.adjustmentAmountVnd : null),
        employerAdjustmentVnd: v.hasEmprAdjAmt ? v.employerAdjustmentVnd : (prev.employerAdjustmentVnd !== undefined ? prev.employerAdjustmentVnd : null),
        note: v.hasNote ? v.note : String(prev.note || ''),
        updatedAt: nowIso,
        updatedByEmail: String(actor.email || '').trim().toLowerCase(),
        updatedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
        updatedByStaffId: String(actor.staffId || '').trim().toUpperCase()
      };
    }

    const updatedBase = { ...runBase, insuranceEntriesByStaffId: insMap };
    const built = buildEffectivePayrollLines({
      ym,
      dataEnv,
      runDoc: updatedBase,
      closureData,
      activeStaff: staffBundle.activeStaff,
      staffById: staffBundle.byStaffId,
      rulesById,
      obligations: []
    });

    const nextVersion = getRunOptimisticVersion(runBase) + 1;
    const nextRunDoc = {
      ...updatedBase,
      status: runBase.status === PAYROLL_RUN_STATUSES.DRAFT_FROM_ATTENDANCE
        ? PAYROLL_RUN_STATUSES.DRAFT
        : (runBase.status || PAYROLL_RUN_STATUSES.DRAFT),
      lines: built.lines,
      summary: built.summary,
      unenteredInsuranceCount: built.summary.unenteredInsuranceCount,
      version: nextVersion,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.PAYROLL_RUNS, runDocId, nextRunDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_payroll_insurance_batch',
      entityType: 'payroll_run',
      entityId: runDocId,
      dataEnv,
      detail: {
        ym,
        savedCount: validatedEntries.length,
        unenteredCount: built.summary.unenteredInsuranceCount,
        version: nextVersion
      }
    });

    return {
      savedCount: validatedEntries.length,
      summary: built.summary,
      version: nextVersion,
      payrollVersion: getRunPayrollVersion(nextRunDoc)
    };
  }, { fetcher });

  return payrollJson({
    ok: true,
    dataEnv,
    ym,
    savedCount: txOut.savedCount,
    summary: txOut.summary,
    version: txOut.version,
    payrollVersion: txOut.payrollVersion
  }, 200, corsHeaders);
}

async function handleSyncFromAttendancePost(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (isPilotPersonaReadOnly(actor) || !canDraftPayrollStrict(actor)) {
    return buildForbiddenResponse('Chỉ người có quyền lập nháp bảng lương (cột CJ) mới được đồng bộ từ chốt công.', corsHeaders);
  }
  const ym = String(body.ym || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }

  const runDocId = buildPayrollRunDocId(dataEnv, ym);
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const [staffBundle, rulesById] = await Promise.all([
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadPayrollRulesMap(env, saToken, dataEnv, fetcher)
  ]);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const runDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_RUNS, runDocId);
    const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);
    const snap = await tx.batchGet([runDocName, closureDocName]);

    const closureEntry = snap.get(closureDocName);
    if (!closureEntry?.exists || !isAttendanceClosureLocked(closureEntry.data)) {
      throw Object.assign(
        new Error(`Kỳ chấm công ${ym} chưa được chốt toàn công ty nên không thể đồng bộ sang bảng lương.`),
        { status: 409, code: PAYROLL_ERROR_CODES.ATTENDANCE_NOT_LOCKED }
      );
    }

    const runEntry = snap.get(runDocName);
    if (runEntry?.exists && runEntry.data?.status === PAYROLL_RUN_STATUSES.CLOSED) {
      throw Object.assign(
        new Error('Kỳ lương đã chốt vĩnh viễn, không thể đồng bộ ghi đè từ chốt công.'),
        { status: 409, code: PAYROLL_ERROR_CODES.ALREADY_CLOSED }
      );
    }

    const nowIso = new Date().toISOString();
    const closureData = { ...closureEntry.data, docId: closureDocId };
    const existing = runEntry?.exists && runEntry.data ? runEntry.data : initDraftRunFromClosure(dataEnv, ym, closureData, actor, nowIso);
    // Preserve already-entered monthlyInputsByStaffId & insuranceEntriesByStaffId!
    const mergedBase = {
      ...existing,
      docId: runDocId,
      dataEnv,
      ym,
      isTestSample: false,
      sourceClosureDocId: closureDocId,
      attendanceLockedAt: String(closureData.closedAt || ''),
      monthlyInputsByStaffId: existing.monthlyInputsByStaffId || {},
      insuranceEntriesByStaffId: existing.insuranceEntriesByStaffId || {}
    };

    const built = buildEffectivePayrollLines({
      ym,
      dataEnv,
      runDoc: mergedBase,
      closureData,
      activeStaff: staffBundle.activeStaff,
      staffById: staffBundle.byStaffId,
      rulesById,
      obligations: []
    });

    const nextVersion = getRunOptimisticVersion(existing) + 1;
    const nextRunDoc = {
      ...mergedBase,
      status: PAYROLL_RUN_STATUSES.DRAFT_FROM_ATTENDANCE,
      lines: built.lines,
      summary: built.summary,
      missingRuleCount: built.summary.missingRuleCount,
      unenteredInsuranceCount: built.summary.unenteredInsuranceCount,
      totalLines: built.lines.length,
      version: nextVersion,
      lastSyncedFromAttendanceAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.PAYROLL_RUNS, runDocId, nextRunDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'sync_payroll_from_attendance',
      entityType: 'payroll_run',
      entityId: runDocId,
      dataEnv,
      detail: { ym, totalLines: built.lines.length, closureDocId, version: nextVersion }
    });

    return { run: nextRunDoc, summary: built.summary };
  }, { fetcher });

  return payrollJson({
    ok: true,
    dataEnv,
    ym,
    run: txOut.run,
    summary: txOut.summary
  }, 200, corsHeaders);
}

async function handleClosePayrollRunPost(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  // Strict CK only per 7B: NO Founder bypass!
  if (isPilotPersonaReadOnly(actor) || !canClosePayrollStrict(actor)) {
    return buildForbiddenResponse('Chỉ người có quyền chốt bảng lương (cột CK) mới được chốt kỳ lương (không bypass kể cả Founder).', corsHeaders);
  }
  const ym = String(body.ym || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const hasExpectedVersion = body.expectedVersion !== undefined && body.expectedVersion !== null && body.expectedVersion !== '';
  const expectedVersion = hasExpectedVersion ? Number(body.expectedVersion) : null;
  if (hasExpectedVersion && (!Number.isInteger(expectedVersion) || expectedVersion < 1)) {
    return payrollJson({ ok: false, error: 'INVALID_EXPECTED_VERSION', message: 'expectedVersion không hợp lệ.' }, 400, corsHeaders);
  }

  const runDocId = buildPayrollRunDocId(dataEnv, ym);
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const [staffBundle, rulesByIdPreload] = await Promise.all([
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadPayrollRulesMap(env, saToken, dataEnv, fetcher)
  ]);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const runDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_RUNS, runDocId);
    const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);
    const allRuleStaffIds = new Set([...staffBundle.activeStaff.map((s) => s.staffId), ...rulesByIdPreload.keys()]);
    const ruleDocNames = Array.from(allRuleStaffIds).map((sid) => fsDocName(env, OPS_COLLECTIONS.PAYROLL_RULES, buildPayrollRuleDocId(dataEnv, sid)));
    const snap = await tx.batchGet([runDocName, closureDocName, ...ruleDocNames]);

    const runEntry = snap.get(runDocName);
    const closureEntry = snap.get(closureDocName);
    const existingRun = runEntry?.exists && runEntry.data ? { ...runEntry.data, docId: runDocId } : null;
    const closureData = closureEntry?.exists && isAttendanceClosureLocked(closureEntry.data)
      ? { ...closureEntry.data, docId: closureDocId }
      : null;

    if (existingRun && existingRun.status === PAYROLL_RUN_STATUSES.CLOSED) {
      throw Object.assign(
        new Error('Kỳ lương này đã chốt vĩnh viễn trước đó.'),
        { status: 409, code: PAYROLL_ERROR_CODES.ALREADY_CLOSED }
      );
    }

    const currentVersion = existingRun ? getRunOptimisticVersion(existingRun) : 1;
    if (hasExpectedVersion && existingRun && currentVersion !== expectedVersion) {
      throw Object.assign(
        new Error(`Phiên bản kỳ lương đã thay đổi (hiện tại v${currentVersion}, gửi lên v${expectedVersion}). Vui lòng tải lại trước khi chốt.`),
        { status: 409, code: PAYROLL_ERROR_CODES.STALE_VERSION, currentVersion }
      );
    }

    const isPilotDemoBypassClosure = Boolean(dataEnv === 'pilot' && existingRun && existingRun.isTestSample === true);
    if (!closureData && !isPilotDemoBypassClosure) {
      throw Object.assign(
        new Error(`Kỳ chấm công ${ym} chưa chốt toàn công ty nên chưa thể chốt lương.`),
        { status: 409, code: PAYROLL_ERROR_CODES.ATTENDANCE_NOT_LOCKED }
      );
    }

    const freshRulesById = new Map();
    for (const sid of allRuleStaffIds) {
      const rEntry = snap.get(fsDocName(env, OPS_COLLECTIONS.PAYROLL_RULES, buildPayrollRuleDocId(dataEnv, sid)));
      if (rEntry?.exists && rEntry.data) {
        freshRulesById.set(sid, { ...rEntry.data, staffId: sid });
      }
    }

    const nowIso = new Date().toISOString();
    const runBase = existingRun || initDraftRunFromClosure(dataEnv, ym, closureData, actor, nowIso);
    const built = buildEffectivePayrollLines({
      ym,
      dataEnv,
      runDoc: runBase,
      closureData,
      activeStaff: staffBundle.activeStaff,
      staffById: staffBundle.byStaffId,
      rulesById: freshRulesById,
      obligations: []
    });

    const blockers = buildCloseBlockersList(built.lines);
    if (!built.summary.canClose || blockers.length > 0) {
      const primaryCode = built.summary.missingRuleCount > 0
        ? PAYROLL_ERROR_CODES.MISSING_RULE
        : (built.summary.invalidSegmentsCount > 0
          ? PAYROLL_ERROR_CODES.INVALID_SEGMENTS
          : (built.summary.missingOtRuleCount > 0
            ? PAYROLL_ERROR_CODES.MISSING_OT_RULE
            : (built.summary.unenteredInsuranceCount > 0
              ? PAYROLL_ERROR_CODES.UNENTERED_INSURANCE
              : 'PAYROLL_NOT_READY_TO_CLOSE')));
      throw Object.assign(
        new Error(`Chưa thể chốt kỳ lương ${ym}: còn ${blockers.length} điểm chặn chưa hoàn tất.`),
        { status: 409, code: primaryCode, blockers, summary: built.summary }
      );
    }

    const payrollVersion = getRunPayrollVersion(runBase);
    const closedRun = {
      ...runBase,
      docId: runDocId,
      dataEnv,
      ym,
      payrollVersion,
      version: currentVersion + 1,
      status: PAYROLL_RUN_STATUSES.CLOSED,
      lines: built.lines,
      summary: built.summary,
      missingRuleCount: 0,
      unenteredInsuranceCount: 0,
      totalLines: built.lines.length,
      closedAt: nowIso,
      closedByEmail: String(actor.email || '').trim().toLowerCase(),
      closedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
      closedByStaffId: String(actor.staffId || '').trim().toUpperCase(),
      isPublishedToEmployees: true,
      permanentNoUnlock: true,
      updatedAt: nowIso
    };

    const { obligations, dncProposals } = buildPayrollObligationsFromClosedRun({
      closedRun,
      actor,
      nowIso
    });

    // Deterministic idempotent doc IDs for obligations + DNC proposals (zero duplicates on retry)
    const propNoByObId = new Map();
    const obNames = obligations.map((ob) => fsDocName(env, OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, ob.docId));
    const propNames = dncProposals.map((prop) => {
      const propNo = buildDeterministicProposalNo(dataEnv, ym, payrollVersion, prop.staffId);
      propNoByObId.set(prop.obligationId, propNo);
      return fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, propNo);
    });
    const existingLinksSnap = (obNames.length + propNames.length > 0)
      ? await tx.batchGet([...obNames, ...propNames])
      : new Map();

    let obligationsCreated = 0;
    let proposalsCreated = 0;
    const writtenObligations = [];

    for (const ob of obligations) {
      const propNo = propNoByObId.get(ob.docId) || '';
      const obDoc = {
        ...ob,
        paidVerifiedVnd: 0,
        verifiedPaidVnd: 0,
        remainingToPayVnd: ob.amountVnd,
        status: 'UNPAID',
        proposalDocId: propNo,
        proposalNo: propNo
      };
      if (!existingLinksSnap.get(fsDocName(env, OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, ob.docId))?.exists) {
        tx.set(OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, ob.docId, obDoc);
        obligationsCreated += 1;
      }
      writtenObligations.push(obDoc);
    }

    for (const prop of dncProposals) {
      const proposalNo = propNoByObId.get(prop.obligationId);
      const proposalDoc = {
        ...prop,
        docId: proposalNo,
        proposalNo,
        id: proposalNo,
        recordKind: 'disbursement_proposal',
        supplierName: prop.staffName || 'Chi lương nội bộ',
        isManualSupplierName: true,
        content: prop.title || '',
        branch: prop.costCenterOffice || 'HQ',
        approvedAmountVnd: prop.amountVnd,
        actualPaidVnd: 0,
        remainingToPayVnd: prop.amountVnd,
        status: 'approved',
        statusLabel: 'Đã chốt lương · Chờ chi',
        approvalSource: 'lan_anh_payroll_close',
        requiresFounderApproval: false,
        approvedByEmail: String(actor.email || '').trim().toLowerCase(),
        approvedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
        approvedByStaffId: String(actor.staffId || '').trim().toUpperCase(),
        approvedAt: nowIso,
        contentLocked: true,
        linkedPcVoucherNo: ''
      };
      if (!existingLinksSnap.get(fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalNo))?.exists) {
        tx.set(OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalNo, proposalDoc);
        proposalsCreated += 1;
      }
    }

    tx.set(OPS_COLLECTIONS.PAYROLL_RUNS, runDocId, closedRun);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'close_payroll_run',
      entityType: 'payroll_run',
      entityId: runDocId,
      dataEnv,
      detail: {
        ym,
        payrollVersion,
        totalLines: built.lines.length,
        grossSalaryVnd: built.summary.totals.grossSalaryVnd,
        netPayVnd: built.summary.totals.netPayVnd,
        agencyInsurancePayableVnd: built.summary.totals.agencyInsurancePayableVnd,
        totalCompanyCostVnd: built.summary.totals.totalCompanyCostVnd,
        obligationsCreated,
        proposalsCreated
      }
    });

    return {
      run: closedRun,
      summary: built.summary,
      obligations: writtenObligations,
      obligationsCreated,
      proposalsCreated
    };
  }, { fetcher });

  return payrollJson({
    ok: true,
    dataEnv,
    ym,
    run: txOut.run,
    version: txOut.run.version,
    payrollVersion: txOut.run.payrollVersion,
    summary: txOut.summary,
    obligationsCreated: txOut.obligationsCreated,
    proposalsCreated: txOut.proposalsCreated,
    obligationsCount: txOut.obligations.length
  }, 200, corsHeaders);
}

async function handleCreateAdjustmentPost(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  const allowed = !isPilotPersonaReadOnly(actor) && (canClosePayrollStrict(actor) || canDraftPayrollStrict(actor));
  if (!allowed) {
    return buildForbiddenResponse('Chỉ người có quyền chốt (CK) hoặc lập nháp lương (CJ) mới được tạo điều chỉnh chênh lệch.', corsHeaders);
  }

  const ym = String(body.ym || '').trim();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Kỳ lương gốc (ym) không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const staffId = cleanOpsDocId(String(body.staffId || '').trim().toUpperCase(), 32);
  if (!staffId) {
    return payrollJson({ ok: false, error: 'MISSING_STAFF_ID', message: 'Thiếu mã nhân viên (staffId).' }, 400, corsHeaders);
  }
  const deltaAmountVnd = readStrictNullableVnd(body.deltaAmountVnd);
  if (deltaAmountVnd === null || !Number.isFinite(deltaAmountVnd) || deltaAmountVnd === 0) {
    return payrollJson({ ok: false, error: 'INVALID_DELTA_AMOUNT', message: 'deltaAmountVnd phải là số nguyên khác 0.' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body.reason || '', 300);
  if (reason.length < 2) {
    return payrollJson({ ok: false, error: 'REASON_REQUIRED', message: 'Vui lòng nhập lý do điều chỉnh chênh lệch (>= 2 ký tự).' }, 400, corsHeaders);
  }
  const targetYm = body.targetYm && isValidYearMonth(String(body.targetYm).trim())
    ? String(body.targetYm).trim()
    : getNextYearMonth(ym);

  const runDocId = buildPayrollRunDocId(dataEnv, ym);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const runDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_RUNS, runDocId);
    const snap = await tx.batchGet([runDocName]);
    const runEntry = snap.get(runDocName);
    if (!runEntry?.exists || !runEntry.data || runEntry.data.status !== PAYROLL_RUN_STATUSES.CLOSED) {
      throw Object.assign(
        new Error('Chỉ tạo điều chỉnh chênh lệch tham chiếu tới kỳ lương đã chốt (CLOSED). Kỳ lương nháp vui lòng sửa trực tiếp.'),
        { status: 409, code: 'PAYROLL_NOT_CLOSED' }
      );
    }

    const closedRun = runEntry.data;
    const payrollVersion = getRunPayrollVersion(closedRun);
    const line = (Array.isArray(closedRun.lines) ? closedRun.lines : []).find(
      (l) => String(l?.staffId || '').trim().toUpperCase() === staffId
    );
    const nowIso = new Date().toISOString();
    const adjToken = cleanOpsDocId(`${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, 24);
    const adjDocId = cleanOpsDocId(`${dataEnv}__${ym}__v${payrollVersion}__${staffId}__adjustment__${adjToken}`, 120);
    const absAmount = Math.abs(deltaAmountVnd);
    const isPayable = deltaAmountVnd > 0;
    const unit = normalizePayrollCostUnit(line?.costCenterOffice || 'HQ', 'HQ');

    const adjDoc = {
      docId: adjDocId,
      obligationId: adjDocId,
      obligationKey: `${ym}__v${payrollVersion}__${staffId}__adjustment__${adjToken}`,
      dataEnv,
      ym: targetYm,
      referenceYm: ym,
      referencePayrollVersion: payrollVersion,
      payrollRunId: runDocId,
      payrollVersion,
      entityKey: staffId,
      obligationType: 'adjustment',
      sourceType: 'payroll_adjustment',
      staffId,
      staffName: sanitizeOpsText(line?.name || body.staffName || staffId, 120),
      costCenterOffice: unit,
      costCenterOfficeAscii: normalizePayrollCostUnitKeyAscii(unit),
      deltaAmountVnd,
      amountVnd: absAmount,
      direction: isPayable ? 'payable_to_staff' : 'deduct_from_staff',
      verifiedPaidVnd: 0,
      paidVerifiedVnd: 0,
      remainingToPayVnd: isPayable ? absAmount : 0,
      status: isPayable ? 'UNPAID' : 'TO_DEDUCT_NEXT_RUN',
      payments: [],
      reason,
      title: `Điều chỉnh lương ${staffId} (gốc ${ym} v${payrollVersion}): ${deltaAmountVnd > 0 ? '+' : ''}${deltaAmountVnd}đ`,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdByEmail: String(actor.email || '').trim().toLowerCase(),
      createdByName: sanitizeOpsText(actor.name || actor.email || '', 120),
      createdByStaffId: String(actor.staffId || '').trim().toUpperCase(),
      isTestSample: Boolean(closedRun.isTestSample)
    };

    tx.set(OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, adjDocId, adjDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_payroll_adjustment',
      entityType: 'payroll_obligation',
      entityId: adjDocId,
      dataEnv,
      detail: { referenceYm: ym, targetYm, payrollVersion, staffId, deltaAmountVnd, reason }
    });

    return adjDoc;
  }, { fetcher });

  return payrollJson({
    ok: true,
    dataEnv,
    adjustment: txOut
  }, 200, corsHeaders);
}

async function handleRecordObligationPaymentPost(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!canRecordObligationPaymentStrict(actor)) {
    return buildForbiddenResponse('Tài khoản không có quyền ghi nhận thanh toán nghĩa vụ lương / bảo hiểm.', corsHeaders);
  }

  const obligationId = cleanOpsDocId(String(body.obligationId || body.docId || '').trim(), 120);
  if (!obligationId) {
    return payrollJson({ ok: false, error: 'MISSING_OBLIGATION_ID', message: 'Thiếu mã nghĩa vụ (obligationId).' }, 400, corsHeaders);
  }
  const bankTxId = sanitizeOpsText(body.bankTxId || '', 96);
  const statementDate = String(body.statementDate || '').trim();
  if (!bankTxId || !isValidIsoDate(statementDate)) {
    return payrollJson({
      ok: false,
      error: PAYROLL_ERROR_CODES.BANK_PROOF_REQUIRED,
      message: 'Bắt buộc nhập mã giao dịch ngân hàng (bankTxId) và ngày sao kê hợp lệ (YYYY-MM-DD).'
    }, 400, corsHeaders);
  }
  const amountVnd = readStrictNullableVnd(body.amountVnd);
  if (amountVnd === null || !Number.isFinite(amountVnd) || amountVnd <= 0) {
    return payrollJson({
      ok: false,
      error: 'INVALID_PAYMENT_AMOUNT',
      message: 'Số tiền thanh toán phải là số nguyên lớn hơn 0.'
    }, 400, corsHeaders);
  }
  const note = sanitizeOpsText(body.note || '', 240);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const obDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, obligationId);
    const snap1 = await tx.batchGet([obDocName]);
    const obEntry = snap1.get(obDocName);
    if (!obEntry?.exists || !obEntry.data || !matchesDataEnv(obEntry.data, obligationId, dataEnv)) {
      throw Object.assign(
        new Error('Không tìm thấy nghĩa vụ thanh toán lương / bảo hiểm.'),
        { status: 404, code: 'OBLIGATION_NOT_FOUND' }
      );
    }

    const ob = obEntry.data;
    const existingPayments = Array.isArray(ob.payments) ? ob.payments : [];
    const bankTxKey = bankTxId.toLowerCase();
    if (existingPayments.some((p) => String(p?.bankTxId || '').trim().toLowerCase() === bankTxKey)) {
      throw Object.assign(
        new Error(`Mã giao dịch ngân hàng "${bankTxId}" đã được ghi nhận trước đó.`),
        { status: 409, code: 'DUPLICATE_BANK_TX' }
      );
    }

    const obligationAmount = readStrictNullableVnd(ob.amountVnd) ?? 0;
    const currentPaid = getVerifiedPaidFromObligation(ob);
    if (currentPaid + amountVnd > obligationAmount) {
      throw Object.assign(
        new Error(`Số tiền chi (${amountVnd}đ) vượt quá số còn phải trả (${Math.max(0, obligationAmount - currentPaid)}đ).`),
        { status: 409, code: PAYROLL_ERROR_CODES.OVERPAYMENT_NOT_ALLOWED }
      );
    }

    const nowIso = new Date().toISOString();
    const installment = {
      bankTxId,
      statementDate,
      amountVnd,
      note,
      costCenterOffice: ob.costCenterOffice || 'HQ',
      recordedByEmail: String(actor.email || '').trim().toLowerCase(),
      recordedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
      recordedByStaffId: String(actor.staffId || '').trim().toUpperCase(),
      recordedAt: nowIso
    };
    const nextPayments = [...existingPayments, installment];
    const paidVerifiedVnd = currentPaid + amountVnd;
    const remainingToPayVnd = obligationAmount - paidVerifiedVnd;
    const nextStatus = remainingToPayVnd === 0 ? 'PAID' : 'PARTIAL_PAID';

    const nextObDoc = {
      ...ob,
      docId: obligationId,
      payments: nextPayments,
      paidVerifiedVnd,
      verifiedPaidVnd: paidVerifiedVnd,
      remainingToPayVnd,
      status: nextStatus,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, obligationId, nextObDoc);

    // Mirror onto linked ops_disbursement_proposals doc
    const proposalDocId = String(ob.proposalDocId || ob.proposalNo || '').trim();
    let proposalMirrored = false;
    if (proposalDocId) {
      const propDocName = fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalDocId);
      const snap2 = await tx.batchGet([propDocName]);
      const propEntry = snap2.get(propDocName);
      if (propEntry?.exists && propEntry.data) {
        const dncStatus = remainingToPayVnd === 0
          ? DISBURSEMENT_PROPOSAL_STATUSES.PAID
          : DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID;
        tx.set(OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalDocId, {
          ...propEntry.data,
          actualPaidVnd: paidVerifiedVnd,
          remainingToPayVnd,
          status: dncStatus,
          statusLabel: DISBURSEMENT_PROPOSAL_STATUS_LABELS[dncStatus] || (remainingToPayVnd === 0 ? 'Đã chi' : 'Chi một phần'),
          updatedAt: nowIso
        });
        proposalMirrored = true;
      }
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'record_payroll_obligation_payment',
      entityType: 'payroll_obligation',
      entityId: obligationId,
      dataEnv,
      detail: { bankTxId, statementDate, amountVnd, paidVerifiedVnd, remainingToPayVnd, status: nextStatus, proposalDocId, proposalMirrored }
    });

    return { obligation: nextObDoc, proposalMirrored };
  }, { fetcher });

  return payrollJson({
    ok: true,
    dataEnv,
    obligation: txOut.obligation,
    proposalMirrored: txOut.proposalMirrored
  }, 200, corsHeaders);
}

async function handleSeedPilotDemoPost(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (dataEnv !== 'pilot') {
    return buildForbiddenResponse('Chỉ cho phép nạp dữ liệu mẫu lương (IMG_46) trên môi trường Pilot.', corsHeaders);
  }
  // Strict CI/CJ only: NO Founder/SuperAdmin bypass!
  const allowed = !isPilotPersonaReadOnly(actor) && (
    canManagePayrollRulesStrict(actor)
    || canDraftPayrollStrict(actor)
  );
  if (!allowed) {
    return buildForbiddenResponse('Chỉ quyền CI/CJ (Lan Anh) mới được nạp dữ liệu mẫu lương trên Pilot.', corsHeaders);
  }

  const ym = String(body.ym || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return payrollJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }

  const dataset = buildPilotPayrollDemoDataset({ ym, dataEnv: 'pilot' });
  const runDocId = buildPayrollRunDocId('pilot', ym);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const runDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_RUNS, runDocId);
    const snap = await tx.batchGet([runDocName]);
    const existing = snap.get(runDocName);
    if (existing?.exists && existing.data?.status === PAYROLL_RUN_STATUSES.CLOSED) {
      throw Object.assign(
        new Error('Kỳ lương Pilot này đã chốt vĩnh viễn, không thể ghi đè bằng dữ liệu mẫu.'),
        { status: 409, code: PAYROLL_ERROR_CODES.ALREADY_CLOSED }
      );
    }

    const nowIso = new Date().toISOString();
    for (const rule of dataset.rules) {
      const ruleDocId = buildPayrollRuleDocId('pilot', rule.staffId);
      tx.set(OPS_COLLECTIONS.PAYROLL_RULES, ruleDocId, {
        ...rule,
        docId: ruleDocId,
        dataEnv: 'pilot',
        version: 1,
        history: [],
        isTestSample: true,
        createdAt: nowIso,
        updatedAt: nowIso,
        updatedByEmail: String(actor.email || '').trim().toLowerCase(),
        updatedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
        updatedByStaffId: String(actor.staffId || '').trim().toUpperCase()
      });
    }

    const attendanceSnapsByStaffId = {};
    for (const snapItem of dataset.attendanceSnaps) {
      attendanceSnapsByStaffId[snapItem.staffId] = snapItem;
    }

    const demoRunDoc = {
      ...dataset.run,
      docId: runDocId,
      dataEnv: 'pilot',
      ym,
      payrollVersion: 1,
      version: 1,
      status: PAYROLL_RUN_STATUSES.DRAFT,
      attendanceSnapsByStaffId,
      insuranceEntriesByStaffId: dataset.insuranceEntriesById,
      monthlyInputsByStaffId: {},
      isTestSample: true,
      updatedAt: nowIso,
      createdAt: nowIso,
      createdByEmail: String(actor.email || '').trim().toLowerCase(),
      createdByName: sanitizeOpsText(actor.name || actor.email || '', 120),
      createdByStaffId: String(actor.staffId || '').trim().toUpperCase()
    };

    tx.set(OPS_COLLECTIONS.PAYROLL_RUNS, runDocId, demoRunDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'seed_payroll_pilot_demo',
      entityType: 'payroll_run',
      entityId: runDocId,
      dataEnv: 'pilot',
      detail: {
        ym,
        rulesCount: dataset.rules.length,
        grossSalaryVnd: dataset.summary.totals.grossSalaryVnd,
        netPayVnd: dataset.summary.totals.netPayVnd,
        totalCompanyCostVnd: dataset.summary.totals.totalCompanyCostVnd
      }
    });

    return demoRunDoc;
  }, { fetcher });

  return payrollJson({
    ok: true,
    dataEnv: 'pilot',
    ym,
    run: txOut,
    summary: dataset.summary,
    rulesCount: dataset.rules.length
  }, 200, corsHeaders);
}

/* ============================================================================
 * CLOUDFLARE PAGES FUNCTION ENTRYPOINTS
 * ============================================================================ */

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

export async function onRequestGet(context) {
  const { request, env } = context || {};
  const fetcher = context?.fetcher || fetch;
  const origin = request?.headers?.get('Origin') || '';
  const corsHeaders = buildCorsHeaders(origin);

  try {
    const ctx = await resolveAuthenticatedPayrollContext(request, env, fetcher, corsHeaders);
    if (!ctx.ok) return ctx.response;

    const url = new URL(request.url);
    const action = String(url.searchParams.get('action') || 'bootstrap').trim().toLowerCase();
    const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
    const fullCtx = { ...ctx, env, fetcher };

    if (action === 'bootstrap') {
      return await handleBootstrapGet(fullCtx, ym, corsHeaders);
    }

    // Live Safety Gate: block ALL non-bootstrap endpoints while paused on Live
    if (ctx.dataEnv === 'live' && ctx.gates.payrollEnabledEffective === false) {
      return buildLivePausedResponse(corsHeaders);
    }

    if (action === 'run') {
      return await handleRunGet(fullCtx, url, corsHeaders);
    }
    if (action === 'rules') {
      return await handleRulesGet(fullCtx, url, corsHeaders);
    }
    if (action === 'insurance') {
      return await handleInsuranceGet(fullCtx, url, corsHeaders);
    }
    if (action === 'obligations') {
      return await handleObligationsGet(fullCtx, url, corsHeaders);
    }
    if (action === 'my_payslip') {
      return await handleMyPayslipGet(fullCtx, url, corsHeaders);
    }
    if (action === 'export_payload') {
      return await handleExportPayloadGet(fullCtx, url, corsHeaders);
    }
    if (action === 'export_csv') {
      return await handleExportCsvGet(fullCtx, url, corsHeaders);
    }

    return payrollJson({
      ok: false,
      error: 'UNKNOWN_PAYROLL_ACTION',
      message: `Không hỗ trợ hành động GET "${action}".`
    }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status);
    return payrollJson({
      ok: false,
      error: String(err?.code || 'PAYROLL_INTERNAL_ERROR'),
      message: err?.message || 'Lỗi xử lý yêu cầu Lương & Bảo hiểm.',
      ...(err?.blockers ? { blockers: err.blockers } : {})
    }, status >= 400 && status < 600 ? status : 500, corsHeaders);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context || {};
  const fetcher = context?.fetcher || fetch;
  const origin = request?.headers?.get('Origin') || '';
  const corsHeaders = buildCorsHeaders(origin);

  try {
    const ctx = await resolveAuthenticatedPayrollContext(request, env, fetcher, corsHeaders);
    if (!ctx.ok) return ctx.response;

    // Live Safety Gate: block ALL writes while paused on Live
    if (ctx.dataEnv === 'live' && ctx.gates.payrollEnabledEffective === false) {
      return buildLivePausedResponse(corsHeaders);
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return payrollJson({
        ok: false,
        error: 'INVALID_JSON',
        message: 'Nội dung yêu cầu không phải JSON hợp lệ.'
      }, 400, corsHeaders);
    }

    const action = String(body.action || '').trim().toLowerCase();
    const fullCtx = { ...ctx, env, fetcher };

    // Permanent lock 7B: ALWAYS reject reopen/unlock even for Founder
    if (action === 'reopen_payroll' || action === 'unlock_payroll') {
      return payrollJson({
        ok: false,
        error: PAYROLL_ERROR_CODES.PERMANENTLY_LOCKED,
        message: 'Kỳ lương sau khi chốt đã KHÓA VĨNH VIỄN, không thể mở lại kể cả Founder. Vui lòng tạo điều chỉnh chênh lệch cho kỳ kế tiếp.'
      }, 403, corsHeaders);
    }

    if (action === 'save_rule') {
      return await handleSaveRulePost(fullCtx, body, corsHeaders);
    }
    if (action === 'save_monthly_inputs') {
      return await handleSaveMonthlyInputsPost(fullCtx, body, corsHeaders);
    }
    if (action === 'save_insurance_batch') {
      return await handleSaveInsuranceBatchPost(fullCtx, body, corsHeaders);
    }
    if (action === 'sync_from_attendance') {
      return await handleSyncFromAttendancePost(fullCtx, body, corsHeaders);
    }
    if (action === 'close_payroll_run') {
      return await handleClosePayrollRunPost(fullCtx, body, corsHeaders);
    }
    if (action === 'create_adjustment') {
      return await handleCreateAdjustmentPost(fullCtx, body, corsHeaders);
    }
    if (action === 'record_obligation_payment') {
      return await handleRecordObligationPaymentPost(fullCtx, body, corsHeaders);
    }
    if (action === 'seed_pilot_demo') {
      return await handleSeedPilotDemoPost(fullCtx, body, corsHeaders);
    }

    return payrollJson({
      ok: false,
      error: 'UNKNOWN_PAYROLL_ACTION',
      message: `Không hỗ trợ hành động POST "${action}".`
    }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status);
    return payrollJson({
      ok: false,
      error: String(err?.code || 'PAYROLL_INTERNAL_ERROR'),
      message: err?.message || 'Lỗi xử lý yêu cầu Lương & Bảo hiểm.',
      ...(err?.blockers ? { blockers: err.blockers } : {}),
      ...(err?.summary ? { summary: err.summary } : {}),
      ...(err?.errors ? { errors: err.errors } : {}),
      ...(err?.currentVersion !== undefined ? { currentVersion: err.currentVersion } : {})
    }, status >= 400 && status < 600 ? status : 500, corsHeaders);
  }
}
