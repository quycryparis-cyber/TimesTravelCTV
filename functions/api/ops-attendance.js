/**
 * Times Travel CTV v6.11.92 (Thẻ 37 — Đợt 2/4 KT37.01, KT37.02 & KT37.03)
 * Cloudflare Pages Function: /api/ops-attendance
 *
 * Actions (GET):
 *   - bootstrap       : Actor strict attendance capabilities, tabs, todayVnIso, smart defaultTab, dutySchedule
 *   - duty_schedule   : Duty schedule + Day-Set standardWorkdaysByOffice + month closure status (BB=true)
 *   - daily           : Daily attendance grid strictly scoped by CA (branch locked / own denied 403 / all 3 VPs)
 *   - monthly         : Monthly 01..31 matrix + AI/AJ/AK/AL/OT/AM/AN totals + openRequests + editableOffice
 *   - my_attendance   : Personal attendance calendar strictly for actor.staffId (CG in VPHN/VPPT/VPĐN)
 *   - leave_ledger    : Calendar-year annual leave ledger (CF/CD/CE only; auto-syncs usedByMonth from saved P cells)
 *   - reconcile       : Reconciliation table + open mismatch requests + target markers + close readiness (CD/CE only)
 *   - export_monthly  : Monthly attendance CSV UTF-8 BOM export strictly scoped by CA
 *
 * Actions (POST):
 *   - save_duty_schedule       : ACID save of Saturday duty matrix + company events (BS=true only, no bypass)
 *   - save_daily_batch         : ACID save of daily/monthly cell edits + leave P delta + auto-resolve matching OPEN requests
 *   - save_leave_start_date    : ACID update of calendar-year leaveStartDate (CF=true only, Q3=A entitlement)
 *   - save_leave_adjustment    : ACID positive/negative integer leave adjustment (CF=true only, never modifies P/K docs)
 *   - flag_mismatch            : Create OPEN manual mismatch request pointing to VP marker (CD=true only, never modifies cells)
 *   - resolve_mismatch_manual  : Manually resolve an OPEN mismatch request (strictly CD=true, requires resolutionNote >= 2 chars)
 *   - close_company_attendance : ACID permanent lock (7B) + immutable closure snapshot + idempotent draft payroll skeleton (CE=true)
 *   - reopen_attendance / unlock_attendance : ALWAYS 403 ATTENDANCE_PERMANENTLY_LOCKED (even isSuperAdmin)
 *
 * INVARIANTS:
 *   - Strict non-bypassable RBAC: isSuperAdmin NEVER bypasses BS/CB/CC/CD/CE/CF.
 *   - Read-only pilot personas blocked from all write endpoints.
 *   - NV006 (Kế toán thuế) & CTV persona ALWAYS blocked with HTTP 403 ATTENDANCE_FORBIDDEN.
 *   - Staff deduplicated strictly by uppercase staffId (NV007 counted exactly ONCE, preferring ados@timestravel.vn).
 *   - Zero auto-copy from previous month for duty schedules.
 *   - Zero Unicode emoji, zero external CDN.
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  resolveLiveSafetyGates,
  getVnDateParts,
  sanitizeOpsText,
  cleanOpsDocId
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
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
  ATTENDANCE_OFFICE_LABELS,
  ATTENDANCE_TAB_SPECS,
  ATTENDANCE_CODES,
  ATTENDANCE_OVERTIME_VALUES,
  COMPANY_EVENT_TYPES,
  ATTENDANCE_ERROR_CODES,
  isValidYearMonth,
  isValidIsoDate,
  getDaysInMonthMeta,
  isStaffCountedForAttendance,
  isStaffEligibleOnDate,
  isFutureVnDate,
  normalizeAttendanceViewScope,
  normalizeAttendanceOfficeCode,
  normalizeAttendanceMarkOfficeCode,
  normalizeCostCenterOfficeCode,
  normalizeAttendanceCode,
  normalizeAttendanceOvertime,
  normalizeDutyScheduleInput,
  computeOfficeDaySetForMonth,
  computeStandardWorkdaysByOffice,
  validateAttendanceCellEntry,
  computeStaffMonthSummary,
  computeCalendarYearLeaveEntitlement,
  computeLeaveBalance,
  checkMismatchAutoResolution,
  checkPeriodCloseEligibility,
  evaluateStaffReconciliationRow,
  buildCompanyAttendanceClosureSnapshot,
  buildDraftPayrollRunSkeletonFromClosure,
  generateAttendanceMonthlyCsv,
  buildDutyScheduleDocId,
  buildAttendanceMonthDocId,
  buildAttendanceClosureDocId,
  buildLeaveLedgerDocId,
  buildAttendanceRequestDocId,
  canAccessAttendanceModuleStrict,
  canEditDutyScheduleStrict,
  canMarkOfficeAttendanceStrict,
  canReconcileAttendanceStrict,
  canCloseAttendanceStrict,
  canAdjustAnnualLeaveStrict,
  canViewPersonalPayslipStrict,
  resolveAttendanceTabsForActor
} from '../_lib/opsAttendanceCore.js';

const NO_STORE_CACHE_CONTROL = 'no-store, private, max-age=0';
const MAX_BATCH_CHANGES = 200;
const MAX_CELL_AUDIT_ENTRIES = 200;
const NV007_PRIMARY_EMAIL = 'ados@timestravel.vn';
const NV007_MIRROR_EMAIL = 'agm.timestravel@gmail.com';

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

function attJson(payload, status = 200, corsHeaders = {}, extraHeaders = {}) {
  return jsonResponse(payload, status, {
    ...(corsHeaders || {}),
    ...(extraHeaders || {}),
    'Cache-Control': NO_STORE_CACHE_CONTROL
  });
}

function toAttendanceReadError(err, resourceLabel) {
  const upstreamStatus = Number(err?.status) || 0;
  return Object.assign(
    new Error(`Không thể đọc dữ liệu ${resourceLabel} từ Firestore. Vui lòng thử lại sau.`),
    {
      status: 503,
      code: 'ATTENDANCE_DATA_READ_FAILED',
      ...(upstreamStatus ? { upstreamStatus } : {})
    }
  );
}

function getTodayVnIso() {
  const vn = getVnDateParts(new Date());
  if (vn && isValidIsoDate(vn.isoDate)) return vn.isoDate;
  const y = Number(vn?.yyyy || vn?.year) || 2027;
  const m = Number(vn?.mm || vn?.month) || 1;
  const d = Number(vn?.dd || vn?.day) || 1;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function getDefaultYearMonth() {
  const vn = getVnDateParts(new Date());
  if (vn && isValidYearMonth(vn.ym)) return vn.ym;
  return getTodayVnIso().slice(0, 7);
}

function getDefaultYear() {
  return Number(getTodayVnIso().slice(0, 4)) || 2027;
}

function roundTwo(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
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
    const rest = docId.slice(prefix.length);
    const seg = rest.split('__')[0] || '';
    if (isValidYearMonth(seg)) return seg;
  }
  return '';
}

function parseYearFromDoc(docData, docId, dataEnv) {
  const direct = Number(docData?.year);
  if (Number.isInteger(direct) && direct >= 2000 && direct <= 2100) return direct;
  const prefix = `${dataEnv}__`;
  if (docId && docId.startsWith(prefix)) {
    const rest = docId.slice(prefix.length);
    const seg = Number(rest.split('__')[0]);
    if (Number.isInteger(seg) && seg >= 2000 && seg <= 2100) return seg;
  }
  return 0;
}

function parseStaffIdFromCompositeDoc(docData, docId, dataEnv, middleKey) {
  const direct = String(docData?.staffId || '').trim().toUpperCase();
  if (direct) return direct;
  const prefix = `${dataEnv}__${middleKey}__`;
  if (docId && docId.startsWith(prefix)) {
    return docId.slice(prefix.length).trim().toUpperCase();
  }
  return '';
}

function readActorBoolIgnoringReadOnly(actor, propKey, colKey = '') {
  if (!actor || typeof actor !== 'object') return false;
  if (actor[propKey] === false) return false;
  if (actor[propKey] === true) return true;
  const p = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : null;
  if (!p) return false;
  if (p[propKey] === false || (colKey && p[colKey] === false)) return false;
  return Boolean(p[propKey] === true || (colKey && p[colKey] === true));
}

function getActorViewScope(actor) {
  const perms = actor?.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return normalizeAttendanceViewScope(actor?.attendanceViewScope ?? perms.attendanceViewScope ?? perms.col_CA);
}

function getActorOfficeCg(actor) {
  const perms = actor?.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return normalizeAttendanceOfficeCode(actor?.attendanceOffice ?? perms.attendanceOffice ?? perms.col_CG);
}

function getActorMarkOffice(actor) {
  const perms = actor?.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return normalizeAttendanceMarkOfficeCode(actor?.attendanceMarkOffice ?? perms.attendanceMarkOffice ?? perms.col_CC);
}

function isAttendanceMonthClosed(closureEntry) {
  if (!closureEntry) return false;
  if (closureEntry.exists === false) return false;
  const data = closureEntry.data && typeof closureEntry.data === 'object' ? closureEntry.data : null;
  if (!data) return false;
  if (data.closed === false || data.locked === false) return false;
  const status = String(data.status || '').trim().toLowerCase();
  if (status === 'open' || status === 'reopened') return false;
  return true;
}

function hasDutyViewRightStrict(actor) {
  if (!canAccessAttendanceModuleStrict(actor)) return false;
  if (canEditDutyScheduleStrict(actor)) return true;
  return readActorBoolIgnoringReadOnly(actor, 'canViewDutySchedule', 'col_BB');
}

function hasReconcileViewRight(actor) {
  if (!canAccessAttendanceModuleStrict(actor)) return false;
  return Boolean(
    readActorBoolIgnoringReadOnly(actor, 'canReconcileAttendance', 'col_CD')
    || readActorBoolIgnoringReadOnly(actor, 'canCloseCompanyAttendance', 'col_CE')
  );
}

function hasLeaveLedgerViewRight(actor) {
  if (!canAccessAttendanceModuleStrict(actor)) return false;
  return Boolean(
    readActorBoolIgnoringReadOnly(actor, 'canAdjustAnnualLeave', 'col_CF')
    || hasReconcileViewRight(actor)
  );
}

function hasTeamAttendanceViewRight(actor) {
  if (!canAccessAttendanceModuleStrict(actor)) return false;
  const viewScope = getActorViewScope(actor);
  if (viewScope === 'branch' || viewScope === 'all') return true;
  return Boolean(
    readActorBoolIgnoringReadOnly(actor, 'canMarkAttendance', 'col_CB')
    || hasReconcileViewRight(actor)
  );
}

function canFilterAllOfficesForRead(actor) {
  const viewScope = getActorViewScope(actor);
  return Boolean(viewScope === 'all' || hasReconcileViewRight(actor));
}

function resolveActorLockedOfficeForRead(actor) {
  const markOffice = getActorMarkOffice(actor);
  if (ATTENDANCE_OFFICES.includes(markOffice)) return markOffice;
  const cgOffice = getActorOfficeCg(actor);
  if (ATTENDANCE_OFFICES.includes(cgOffice)) return cgOffice;
  return '';
}

function resolveReadOfficeScope(actor, requestedOfficeRaw) {
  const allowedOfficeFilter = canFilterAllOfficesForRead(actor);
  if (allowedOfficeFilter) {
    const cleanReq = String(requestedOfficeRaw || '').trim();
    if (!cleanReq || cleanReq.toLowerCase() === 'all') {
      return { ok: true, allowedOfficeFilter: true, selectedOffice: '' };
    }
    const norm = normalizeAttendanceOfficeCode(cleanReq);
    if (ATTENDANCE_OFFICES.includes(norm)) {
      return { ok: true, allowedOfficeFilter: true, selectedOffice: norm };
    }
    return { ok: true, allowedOfficeFilter: true, selectedOffice: '' };
  }
  const lockedOffice = resolveActorLockedOfficeForRead(actor);
  if (!lockedOffice) {
    return {
      ok: false,
      allowedOfficeFilter: false,
      selectedOffice: '',
      message: 'Tài khoản chưa được gắn văn phòng để xem chấm công.'
    };
  }
  const cleanReq = String(requestedOfficeRaw || '').trim();
  if (cleanReq) {
    const normReq = cleanReq.toLowerCase() === 'all' ? 'ALL' : normalizeAttendanceOfficeCode(cleanReq);
    if (!normReq || normReq !== lockedOffice) {
      return {
        ok: false,
        allowedOfficeFilter: false,
        selectedOffice: '',
        message: `Bạn chỉ được xem chấm công thuộc văn phòng ${lockedOffice} (không có quyền xem ${cleanReq}).`
      };
    }
  }
  return { ok: true, allowedOfficeFilter: false, selectedOffice: lockedOffice };
}

function computeSaturdayCountsByOffice(saturdays = []) {
  const counts = { VPHN: 0, VPPT: 0, 'VPĐN': 0 };
  for (const row of Array.isArray(saturdays) ? saturdays : []) {
    const offices = Array.isArray(row?.offices) ? row.offices : [];
    for (const office of ATTENDANCE_OFFICES) {
      if (offices.includes(office)) counts[office] += 1;
    }
  }
  return counts;
}

function resolveDefaultAttendanceTab({ tabs, canReconcile, canClose, canAdjustLeave, canMarkAny, viewScope }) {
  if (!Array.isArray(tabs) || !tabs.length) return '';
  // Lan Anh (CD/CE/CF) -> monthly
  if ((canReconcile || canClose || canAdjustLeave) && tabs.includes('monthly')) {
    return 'monthly';
  }
  // QL / Phụ trách VP -> daily
  if ((canMarkAny || viewScope === 'branch') && tabs.includes('daily')) {
    return 'daily';
  }
  // Founder / CEO (viewScope=all, non-marker) -> monthly
  if (viewScope === 'all' && tabs.includes('monthly')) {
    return 'monthly';
  }
  // NV thường có CG -> my_attendance
  if (tabs.includes('my_attendance')) {
    return 'my_attendance';
  }
  // Trụ sở không chấm công -> duty
  if (tabs.includes('duty')) {
    return 'duty';
  }
  return tabs[0];
}

function buildActorAttendanceCapabilities(actor) {
  const isReadOnlyPersona = Boolean(actor?.isPersonaReadOnly === true || isPilotPersonaReadOnly(actor));
  const tabs = resolveAttendanceTabsForActor(actor);
  const canEditDuty = !isReadOnlyPersona && canEditDutyScheduleStrict(actor);
  const canViewDuty = hasDutyViewRightStrict(actor);
  const viewScope = getActorViewScope(actor);
  const officeCg = getActorOfficeCg(actor);
  const markOffice = getActorMarkOffice(actor);
  const canMarkAny = Boolean(markOffice && !isReadOnlyPersona && canMarkOfficeAttendanceStrict(actor, markOffice));
  const canReconcileRead = hasReconcileViewRight(actor);
  const canCloseRead = readActorBoolIgnoringReadOnly(actor, 'canCloseCompanyAttendance', 'col_CE');
  const canAdjustLeaveRead = hasLeaveLedgerViewRight(actor);

  return {
    staffId: String(actor?.staffId || '').trim().toUpperCase(),
    name: sanitizeOpsText(actor?.name || actor?.email || '', 80),
    email: String(actor?.email || '').trim().toLowerCase(),
    branch: sanitizeOpsText(actor?.branch || '', 40),
    branchCode: String(actor?.branchCode || '').trim(),
    attendanceViewScope: viewScope,
    attendanceOffice: officeCg,
    attendanceMarkOffice: markOffice,
    canViewDutySchedule: canViewDuty,
    canEditDutySchedule: canEditDuty,
    canManageDutySchedule: canEditDuty,
    canMarkAttendance: canMarkAny,
    canReconcileAttendance: !isReadOnlyPersona && canReconcileAttendanceStrict(actor),
    canCloseCompanyAttendance: !isReadOnlyPersona && canCloseAttendanceStrict(actor),
    canAdjustAnnualLeave: !isReadOnlyPersona && canAdjustAnnualLeaveStrict(actor),
    canViewPersonalPayslip: canViewPersonalPayslipStrict(actor),
    canViewReconcile: canReconcileRead,
    canViewLeaveLedger: canAdjustLeaveRead,
    isPersonaReadOnly: isReadOnlyPersona,
    tabs,
    tabSpecs: ATTENDANCE_TAB_SPECS.filter((spec) => tabs.includes(spec.key)),
    defaultTab: resolveDefaultAttendanceTab({
      tabs,
      canReconcile: canReconcileRead,
      canClose: canCloseRead,
      canAdjustLeave: canAdjustLeaveRead,
      canMarkAny,
      viewScope
    })
  };
}

function isDutySchedulePublished(scheduleEntry) {
  const exists = Boolean(scheduleEntry && (scheduleEntry.exists === true || (scheduleEntry.exists !== false && scheduleEntry.data)));
  if (!exists) return false;
  const rawData = scheduleEntry.data && typeof scheduleEntry.data === 'object' ? scheduleEntry.data : {};
  if (rawData.published === false) return false;
  if (rawData.published === true) return true;
  return Number(rawData.version) >= 1 || Array.isArray(rawData.saturdays) || Boolean(rawData.updatedAt);
}

function buildDutySchedulePayload(dataEnv, ym, scheduleEntry, closureEntry) {
  const exists = Boolean(scheduleEntry && (scheduleEntry.exists === true || (scheduleEntry.exists !== false && scheduleEntry.data)));
  const published = isDutySchedulePublished(scheduleEntry);
  const rawData = exists && scheduleEntry.data && typeof scheduleEntry.data === 'object' ? scheduleEntry.data : {};
  // Zero auto-copy from previous month: blank month returns empty unchecked Saturdays & empty companyEvents
  const norm = normalizeDutyScheduleInput(ym, rawData);
  const standardWorkdaysByOffice = computeStandardWorkdaysByOffice(ym, { ...norm, exists, published });
  const saturdayCountsByOffice = computeSaturdayCountsByOffice(norm.saturdays);
  const locked = isAttendanceMonthClosed(closureEntry);
  const closureData = locked && closureEntry?.data ? closureEntry.data : {};

  return {
    ym,
    dataEnv,
    docId: buildDutyScheduleDocId(dataEnv, ym),
    exists,
    published,
    status: published ? 'PUBLISHED' : 'UNPUBLISHED',
    version: exists ? (Number(rawData.version) || 0) : 0,
    saturdays: norm.saturdays,
    saturdaysByDate: norm.saturdaysByDate,
    companyEvents: norm.companyEvents,
    note: norm.note,
    saturdayCountsByOffice,
    standardWorkdaysByOffice,
    publishedAt: String(rawData.publishedAt || (published ? rawData.updatedAt : '') || ''),
    publishedByName: String(rawData.publishedByName || (published ? rawData.updatedByName : '') || ''),
    publishedByStaffId: String(rawData.publishedByStaffId || (published ? rawData.updatedByStaffId : '') || ''),
    updatedAt: String(rawData.updatedAt || ''),
    updatedByEmail: String(rawData.updatedByEmail || ''),
    updatedByName: String(rawData.updatedByName || ''),
    updatedByStaffId: String(rawData.updatedByStaffId || ''),
    monthClosure: {
      locked,
      closedAt: String(closureData.closedAt || ''),
      closedByName: String(closureData.closedByName || ''),
      closedByEmail: String(closureData.closedByEmail || ''),
      closedByStaffId: String(closureData.closedByStaffId || ''),
      totalCountedStaff: Number(closureData.totalCountedStaff) || 0,
      permanentNoUnlock: closureData.permanentNoUnlock === true,
      isEarlyPilotClose: closureData.isEarlyPilotClose === true
    }
  };
}

function buildMonthClosureSummary(closureEntry) {
  const locked = isAttendanceMonthClosed(closureEntry);
  const d = locked && closureEntry?.data ? closureEntry.data : {};
  return {
    locked,
    status: locked ? String(d.status || 'CLOSED_PERMANENT') : 'OPEN',
    closedAt: String(d.closedAt || ''),
    closedByName: String(d.closedByName || ''),
    closedByEmail: String(d.closedByEmail || ''),
    closedByStaffId: String(d.closedByStaffId || ''),
    totalCountedStaff: Number(d.totalCountedStaff) || 0,
    permanentNoUnlock: locked ? true : false,
    isEarlyPilotClose: locked ? d.isEarlyPilotClose === true : false
  };
}

function scoreStaffDedupePreference(rec) {
  let score = 0;
  if (rec.isDeleted !== true && rec.status !== 'archived_orphan') score += 1000;
  if (isStaffCountedForAttendance(rec)) score += 300;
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
  if (rec.canManageDutySchedule === true || rec.permissions?.canManageDutySchedule === true || rec.permissions?.col_BS === true) {
    score += 25;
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
  const canMarkAttendance = src.canMarkAttendance === true
    || perms.canMarkAttendance === true
    || perms.col_CB === true;
  const email = String(src.klvEmail || src.loginEmail || src.email || src.workEmail || src.companyEmail || '')
    .trim()
    .toLowerCase();
  const rawOrder = Number(src.sheetOrder);

  return {
    ...src,
    staffId,
    name: sanitizeOpsText(src.name || src.fullName || email || staffId, 100),
    email,
    roleLabel: sanitizeOpsText(src.roleLabel || src.title || src.position || src.role || src.staffRole || '', 80),
    department: sanitizeOpsText(src.department || '', 80),
    sheetOrder: Number.isFinite(rawOrder) && rawOrder > 0 ? rawOrder : 999999,
    attendanceOffice,
    attendanceMarkOffice,
    canMarkAttendance,
    permissions: {
      ...perms,
      attendanceOffice,
      col_CG: attendanceOffice,
      attendanceMarkOffice,
      col_CC: attendanceMarkOffice,
      canMarkAttendance,
      col_CB: canMarkAttendance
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
    throw toAttendanceReadError(err, 'hồ sơ nhân sự');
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
    if (!prev) {
      byStaffId.set(norm.staffId, norm);
    } else if (scoreStaffDedupePreference(norm) > scoreStaffDedupePreference(prev)) {
      byStaffId.set(norm.staffId, norm);
    }
  }
  const allStaff = sortStaffList(Array.from(byStaffId.values()));
  const countedStaff = allStaff.filter((s) => isStaffCountedForAttendance(s));
  return { allStaff, countedStaff, byStaffId };
}

function resolveTargetMarkersByOffice(allStaff) {
  const map = { VPHN: null, VPPT: null, 'VPĐN': null };
  for (const office of ATTENDANCE_OFFICES) {
    const found = allStaff.find((s) => canMarkOfficeAttendanceStrict(s, office));
    if (found) {
      map[office] = {
        staffId: found.staffId,
        name: found.name,
        email: found.email
      };
    }
  }
  return map;
}

async function loadAttendanceMonthsMap(env, saToken, dataEnv, fetcher) {
  let docs;
  try {
    docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.ATTENDANCE_MONTHS, { pageSize: 250, maxDocs: 2000 }, fetcher);
  } catch (err) {
    throw toAttendanceReadError(err, 'bảng công tháng');
  }
  const byYmAndStaff = new Map();
  const byStaffAndYear = new Map();
  for (const d of docs) {
    const raw = d?.data || {};
    const docId = extractDocId(d);
    if (!matchesDataEnv(raw, docId, dataEnv)) continue;
    const ym = parseYmFromDoc(raw, docId, dataEnv);
    if (!ym) continue;
    const staffId = parseStaffIdFromCompositeDoc(raw, docId, dataEnv, ym);
    if (!staffId) continue;
    const entry = { docId, ym, staffId, data: raw };
    byYmAndStaff.set(`${ym}__${staffId}`, entry);
    const yearKey = `${staffId}__${ym.slice(0, 4)}`;
    if (!byStaffAndYear.has(yearKey)) byStaffAndYear.set(yearKey, []);
    byStaffAndYear.get(yearKey).push(entry);
  }
  return { byYmAndStaff, byStaffAndYear };
}

async function loadDutySchedulesByYmMap(env, saToken, dataEnv, fetcher) {
  let docs;
  try {
    docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.DUTY_SCHEDULES, { pageSize: 250, maxDocs: 500 }, fetcher);
  } catch (err) {
    throw toAttendanceReadError(err, 'lịch trực');
  }
  const byYm = new Map();
  for (const d of docs) {
    const raw = d?.data || {};
    const docId = extractDocId(d);
    if (!matchesDataEnv(raw, docId, dataEnv)) continue;
    const ym = parseYmFromDoc(raw, docId, dataEnv);
    if (!ym) continue;
    byYm.set(ym, raw);
  }
  return byYm;
}

async function loadAttendanceRequestsForYm(env, saToken, dataEnv, ym, fetcher) {
  let docs;
  try {
    docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.ATTENDANCE_REQUESTS, { pageSize: 250, maxDocs: 2000 }, fetcher);
  } catch (err) {
    throw toAttendanceReadError(err, 'yêu cầu đối soát công');
  }
  const out = [];
  for (const d of docs) {
    const raw = d?.data || {};
    const docId = extractDocId(d);
    if (!matchesDataEnv(raw, docId, dataEnv)) continue;
    const docYm = parseYmFromDoc(raw, docId, dataEnv);
    if (docYm !== ym) continue;
    out.push({
      ...raw,
      docId,
      reqId: String(raw.reqId || docId.split('__').pop() || '').trim(),
      staffId: String(raw.staffId || '').trim().toUpperCase(),
      status: String(raw.status || 'OPEN').trim().toUpperCase()
    });
  }
  out.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return out;
}

async function loadLeaveLedgersForYearMap(env, saToken, dataEnv, year, fetcher) {
  let docs;
  try {
    docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.LEAVE_LEDGERS, { pageSize: 250, maxDocs: 2000 }, fetcher);
  } catch (err) {
    throw toAttendanceReadError(err, 'sổ phép năm');
  }
  const byStaffId = new Map();
  for (const d of docs) {
    const raw = d?.data || {};
    const docId = extractDocId(d);
    if (!matchesDataEnv(raw, docId, dataEnv)) continue;
    const docYear = parseYearFromDoc(raw, docId, dataEnv);
    if (docYear !== year) continue;
    const staffId = parseStaffIdFromCompositeDoc(raw, docId, dataEnv, String(year));
    if (!staffId) continue;
    byStaffId.set(staffId, { docId, data: raw });
  }
  return byStaffId;
}

async function readDutyAndClosureDocs(env, saToken, dataEnv, ym, fetcher) {
  const dutyDocId = buildDutyScheduleDocId(dataEnv, ym);
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const dutyDocName = fsDocName(env, OPS_COLLECTIONS.DUTY_SCHEDULES, dutyDocId);
  const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);

  try {
    const map = await fsBatchGetDocs(env, saToken, [dutyDocName, closureDocName], null, fetcher);
    const dutySnap = map.get(dutyDocName) || { exists: false, data: null };
    const closureSnap = map.get(closureDocName) || { exists: false, data: null };
    return { dutySnap, closureSnap };
  } catch (err) {
    throw toAttendanceReadError(err, 'lịch trực và trạng thái chốt công');
  }
}

function getEffectiveLeaveStartDate(staff, ledgerData) {
  const fromLedger = ledgerData && typeof ledgerData.leaveStartDate === 'string'
    ? ledgerData.leaveStartDate.trim()
    : '';
  if (fromLedger && isValidIsoDate(fromLedger)) return fromLedger;
  const fromStaff = String(
    staff?.leaveStartDate || staff?.hireDate || staff?.startDate || staff?.joinDate || ''
  ).trim();
  if (fromStaff && isValidIsoDate(fromStaff)) return fromStaff;
  return '';
}

function countSavedAnnualLeaveDaysInMonth({ ym, staff, dutySchedule, monthDoc, todayVnIso }) {
  if (!monthDoc || !monthDoc.days || typeof monthDoc.days !== 'object') return 0;
  const summary = computeStaffMonthSummary({
    ym,
    staff,
    dutySchedule: dutySchedule || {},
    monthDoc,
    todayVnIso
  });
  return roundTwo(summary.annualLeaveDays);
}

/**
 * Reconciles usedByMonth for a staff member's calendar year:
 *   - For any month with a loaded ops_attendance_months doc, computes exact P count from saved cells.
 *   - For months without a loaded doc, preserves any positive count from ledgerData.usedByMonth.
 *   - Optional `overrideYm` / `overrideUsedDays` lets ACID transactions apply the updated month count directly.
 */
function buildAccurateUsedByMonth({
  year,
  staff,
  ledgerData,
  staffYearMonthDocs = [],
  dutyByYmMap = new Map(),
  todayVnIso = '',
  overrideYm = '',
  overrideUsedDays = undefined
}) {
  const yearPrefix = `${year}-`;
  const usedByMonth = {};
  if (ledgerData?.usedByMonth && typeof ledgerData.usedByMonth === 'object') {
    for (const [k, v] of Object.entries(ledgerData.usedByMonth)) {
      if (!String(k).startsWith(yearPrefix)) continue;
      const n = Number(v) || 0;
      if (n > 0) usedByMonth[k] = roundTwo(n);
    }
  }
  for (const mEntry of staffYearMonthDocs) {
    if (!mEntry?.ym || !mEntry.ym.startsWith(yearPrefix)) continue;
    if (overrideYm && mEntry.ym === overrideYm) continue;
    const dutyData = dutyByYmMap.get(mEntry.ym) || {};
    const used = countSavedAnnualLeaveDaysInMonth({
      ym: mEntry.ym,
      staff,
      dutySchedule: dutyData,
      monthDoc: mEntry.data,
      todayVnIso
    });
    if (used > 0) usedByMonth[mEntry.ym] = used;
    else delete usedByMonth[mEntry.ym];
  }
  if (overrideYm && overrideYm.startsWith(yearPrefix) && overrideUsedDays !== undefined) {
    const ov = roundTwo(overrideUsedDays);
    if (ov > 0) usedByMonth[overrideYm] = ov;
    else delete usedByMonth[overrideYm];
  }
  return usedByMonth;
}

function buildLeaveLedgerRow({
  dataEnv,
  year,
  staff,
  ledgerData = null,
  staffYearMonthDocs = [],
  dutyByYmMap = new Map(),
  todayVnIso = '',
  overrideYm = '',
  overrideUsedDays = undefined
}) {
  const staffId = String(staff?.staffId || '').trim().toUpperCase();
  const docId = buildLeaveLedgerDocId(dataEnv, year, staffId);
  const leaveStartDate = getEffectiveLeaveStartDate(staff, ledgerData);
  const entitlement = computeCalendarYearLeaveEntitlement({
    year,
    leaveStartDate
  });
  const usedByMonth = buildAccurateUsedByMonth({
    year,
    staff,
    ledgerData,
    staffYearMonthDocs,
    dutyByYmMap,
    todayVnIso,
    overrideYm,
    overrideUsedDays
  });
  const adjustments = Array.isArray(ledgerData?.adjustments) ? ledgerData.adjustments : [];
  const balance = computeLeaveBalance({
    entitledDays: entitlement.entitledDays,
    adjustments,
    usedByMonth
  });

  return {
    docId,
    dataEnv,
    year,
    staffId,
    name: sanitizeOpsText(staff?.name || ledgerData?.staffName || staffId, 100),
    email: String(staff?.email || '').trim().toLowerCase(),
    role: sanitizeOpsText(staff?.roleLabel || staff?.role || '', 80),
    sheetOrder: Number(staff?.sheetOrder) || 999999,
    attendanceOffice: normalizeAttendanceOfficeCode(staff?.attendanceOffice),
    attendanceOfficeLabel: ATTENDANCE_OFFICE_LABELS[normalizeAttendanceOfficeCode(staff?.attendanceOffice)] || '',
    costCenterOffice: normalizeCostCenterOfficeCode(staff?.costCenterOffice ?? staff?.branchCode ?? 'HQ'),
    leaveStartDate: entitlement.leaveStartDate,
    entitlementStatus: entitlement.status,
    baseDays: entitlement.baseDays,
    eligibleMonths: entitlement.eligibleMonths,
    seniorityYears: entitlement.seniorityYears,
    bonusDays: entitlement.bonusDays,
    entitledDays: balance.entitledDays,
    adjustmentTotal: balance.adjustmentTotal,
    usedTotal: balance.usedTotal,
    remainingDays: balance.remainingDays,
    usedByMonth: balance.usedByMonth,
    adjustments,
    updatedAt: String(ledgerData?.updatedAt || ''),
    updatedByName: sanitizeOpsText(ledgerData?.updatedByName || '', 80),
    updatedByEmail: String(ledgerData?.updatedByEmail || '').trim().toLowerCase()
  };
}

function matchesSearchQuery(staff, qFolded) {
  if (!qFolded) return true;
  const hay = foldSearchText(`${staff?.staffId || ''} ${staff?.name || ''} ${staff?.email || ''} ${staff?.roleLabel || ''}`);
  return hay.includes(qFolded);
}

function validateRawDutySavePayload(ym, body = {}) {
  if (!isValidYearMonth(ym)) {
    return {
      ok: false,
      error: 'INVALID_YM',
      message: 'Định dạng tháng không hợp lệ (cần YYYY-MM).'
    };
  }
  if (body.saturdays !== undefined && !Array.isArray(body.saturdays) && (typeof body.saturdays !== 'object' || body.saturdays === null)) {
    return {
      ok: false,
      error: 'INVALID_DUTY_PAYLOAD',
      message: 'Danh sách lịch trực thứ Bảy không hợp lệ.'
    };
  }
  if (body.companyEvents !== undefined) {
    if (!Array.isArray(body.companyEvents)) {
      return {
        ok: false,
        error: 'INVALID_DUTY_PAYLOAD',
        message: 'Danh sách ngày lễ / nghỉ bù / làm bù phải là mảng hợp lệ.'
      };
    }
    if (body.companyEvents.length > 40) {
      return {
        ok: false,
        error: 'INVALID_DUTY_PAYLOAD',
        message: 'Số sự kiện toàn công ty trong tháng vượt quá giới hạn cho phép.'
      };
    }
    for (const ev of body.companyEvents) {
      if (!ev || typeof ev !== 'object') {
        return {
          ok: false,
          error: 'INVALID_DUTY_PAYLOAD',
          message: 'Mục sự kiện toàn công ty không hợp lệ.'
        };
      }
      const evDate = String(ev.date || '').trim();
      const evType = String(ev.type || '').trim().toUpperCase();
      if (!isValidIsoDate(evDate) || !evDate.startsWith(`${ym}-`)) {
        return {
          ok: false,
          error: 'INVALID_DUTY_PAYLOAD',
          message: `Ngày sự kiện "${evDate || '(trống)'}" không thuộc tháng ${ym}.`
        };
      }
      if (!COMPANY_EVENT_TYPES.includes(evType)) {
        return {
          ok: false,
          error: 'INVALID_DUTY_PAYLOAD',
          message: `Loại sự kiện "${evType || '(trống)'}" không được hỗ trợ.`
        };
      }
    }
  }
  const hasExpectedVersion = body.expectedVersion !== undefined && body.expectedVersion !== null && body.expectedVersion !== '';
  let expectedVersion = null;
  if (hasExpectedVersion) {
    const parsedVer = Number(body.expectedVersion);
    if (!Number.isInteger(parsedVer) || parsedVer < 0) {
      return {
        ok: false,
        error: 'INVALID_DUTY_PAYLOAD',
        message: 'Phiên bản expectedVersion không hợp lệ.'
      };
    }
    expectedVersion = parsedVer;
  }

  const normalized = normalizeDutyScheduleInput(ym, body);
  if (!normalized.ok) {
    return {
      ok: false,
      error: normalized.error || 'INVALID_DUTY_PAYLOAD',
      message: 'Dữ liệu lịch trực không hợp lệ.'
    };
  }
  return {
    ok: true,
    normalized,
    hasExpectedVersion,
    expectedVersion
  };
}

async function resolveAuthenticatedAttendanceContext(request, env, fetcher, corsHeaders) {
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return {
      ok: false,
      response: attJson({ ok: false, error: 'ORIGIN_FORBIDDEN', message: 'Nguồn truy cập không hợp lệ.' }, 403, corsHeaders)
    };
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    const extraHdrs = auth.clearCookieHeader ? { 'Set-Cookie': auth.clearCookieHeader } : {};
    return {
      ok: false,
      response: attJson({
        ok: false,
        error: auth.error || 'AUTH_REQUIRED',
        message: auth.message || 'Vui lòng đăng nhập tài khoản nội bộ.'
      }, auth.status || 401, corsHeaders, extraHdrs)
    };
  }

  const sysCfg = await loadOpsSystemConfig(env, auth.saToken, fetcher);
  const dataEnv = sysCfg.activeDataEnv === 'live' ? 'live' : 'pilot';
  let liveGateSource = sysCfg;
  if (dataEnv === 'live' && typeof sysCfg.attendanceEnabledLive !== 'boolean') {
    let rawCfgDoc;
    try {
      rawCfgDoc = await fsGetDoc(env, auth.saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher);
    } catch (err) {
      throw toAttendanceReadError(err, 'cấu hình hệ thống');
    }
    if (rawCfgDoc?.data && typeof rawCfgDoc.data === 'object') {
      liveGateSource = { ...sysCfg, ...rawCfgDoc.data };
    }
  }
  const gates = resolveLiveSafetyGates(liveGateSource, dataEnv);

  if (liveGateSource.attendanceEnabledEffective === false || gates.attendanceEnabledEffective === false) {
    return {
      ok: false,
      response: attJson({
        ok: false,
        error: ATTENDANCE_ERROR_CODES.LIVE_PAUSED,
        message: 'Phân hệ Chấm công & Lịch trực đang tạm tắt trên môi trường Live.'
      }, 503, corsHeaders)
    };
  }

  if (!canAccessAttendanceModuleStrict(auth.actor)) {
    return {
      ok: false,
      response: attJson({
        ok: false,
        error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
        message: 'Tài khoản không có quyền truy cập phân hệ Chấm công & Lịch trực.'
      }, 403, corsHeaders)
    };
  }

  return {
    ok: true,
    actor: auth.actor,
    saToken: auth.saToken,
    sysCfg,
    dataEnv,
    gates
  };
}

async function handleBootstrapAction(ctx, ym, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv, gates } = ctx;
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const todayVnIso = getTodayVnIso();
  const capabilities = buildActorAttendanceCapabilities(actor);
  let dutySchedule = null;
  if (capabilities.canViewDutySchedule) {
    const { dutySnap, closureSnap } = await readDutyAndClosureDocs(env, saToken, dataEnv, ym, fetcher);
    dutySchedule = buildDutySchedulePayload(dataEnv, ym, dutySnap, closureSnap);
  }

  return attJson({
    ok: true,
    dataEnv,
    ym,
    todayVnIso,
    batchPhase: 'b2',
    offices: ATTENDANCE_OFFICES.map((code) => ({ code, label: ATTENDANCE_OFFICE_LABELS[code] || code })),
    companyEventTypes: COMPANY_EVENT_TYPES,
    attendanceCodes: ATTENDANCE_CODES,
    overtimeValues: ATTENDANCE_OVERTIME_VALUES,
    gates: {
      attendanceEnabledLive: gates.attendanceEnabledLive,
      attendanceEnabledEffective: gates.attendanceEnabledEffective,
      payrollEnabledLive: gates.payrollEnabledLive,
      payrollEnabledEffective: gates.payrollEnabledEffective
    },
    actor: capabilities,
    capabilities,
    dutySchedule
  }, 200, corsHeaders);
}

async function handleDutyScheduleGetAction(ctx, ym, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!hasDutyViewRightStrict(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Tài khoản chưa được cấp quyền xem Lịch trực (cột BB).'
    }, 403, corsHeaders);
  }
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }

  const { dutySnap, closureSnap } = await readDutyAndClosureDocs(env, saToken, dataEnv, ym, fetcher);
  const schedule = buildDutySchedulePayload(dataEnv, ym, dutySnap, closureSnap);

  return attJson({
    ok: true,
    dataEnv,
    ym,
    todayVnIso: getTodayVnIso(),
    canEditDutySchedule: !isPilotPersonaReadOnly(actor) && canEditDutyScheduleStrict(actor),
    schedule,
    standardWorkdaysByOffice: schedule.standardWorkdaysByOffice
  }, 200, corsHeaders);
}

async function handleDailyGetAction(ctx, url, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!hasTeamAttendanceViewRight(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Tài khoản không có quyền xem bảng chấm công ngày của văn phòng.'
    }, 403, corsHeaders);
  }

  const todayVnIso = getTodayVnIso();
  const date = String(url.searchParams.get('date') || '').trim() || todayVnIso;
  if (!isValidIsoDate(date)) {
    return attJson({ ok: false, error: 'INVALID_DATE', message: 'Định dạng ngày không hợp lệ (cần YYYY-MM-DD).' }, 400, corsHeaders);
  }

  const scope = resolveReadOfficeScope(actor, url.searchParams.get('office'));
  if (!scope.ok) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: scope.message || 'Tài khoản chưa được gắn văn phòng để xem chấm công.'
    }, 403, corsHeaders);
  }

  const ym = date.slice(0, 7);
  const year = Number(date.slice(0, 4));
  const qFolded = foldSearchText(url.searchParams.get('q') || '');
  const isFutureDate = isFutureVnDate(date, todayVnIso);
  const isReadOnlyPersona = isPilotPersonaReadOnly(actor);

  const [{ dutySnap, closureSnap }, staffBundle, monthsBundle, monthRequests, leaveMap, dutyByYmMap] = await Promise.all([
    readDutyAndClosureDocs(env, saToken, dataEnv, ym, fetcher),
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadAttendanceMonthsMap(env, saToken, dataEnv, fetcher),
    loadAttendanceRequestsForYm(env, saToken, dataEnv, ym, fetcher),
    loadLeaveLedgersForYearMap(env, saToken, dataEnv, year, fetcher),
    loadDutySchedulesByYmMap(env, saToken, dataEnv, fetcher)
  ]);

  const dutyScheduleExists = Boolean(dutySnap?.exists && dutySnap.data);
  const dutySchedulePublished = isDutySchedulePublished(dutySnap);
  const dutyNorm = {
    ...normalizeDutyScheduleInput(ym, dutyScheduleExists ? dutySnap.data : {}),
    exists: dutyScheduleExists,
    published: dutySchedulePublished
  };
  const monthClosure = buildMonthClosureSummary(closureSnap);
  const monthLocked = monthClosure.locked;
  const markOffice = getActorMarkOffice(actor);
  const editableOffice = (!isReadOnlyPersona && !monthLocked && markOffice && canMarkOfficeAttendanceStrict(actor, markOffice))
    ? markOffice
    : '';

  const filteredStaff = staffBundle.countedStaff.filter((s) => {
    if (scope.selectedOffice && s.attendanceOffice !== scope.selectedOffice) return false;
    return matchesSearchQuery(s, qFolded);
  });

  const rows = [];
  const summary = {
    total: 0,
    eligible: 0,
    fullWork: 0,
    halfWork: 0,
    unpaidLeave: 0,
    annualLeave: 0,
    holiday: 0,
    offDay: 0,
    futureCount: 0,
    overtimeCount: 0,
    overtimeDays: 0,
    openRequestCount: 0
  };

  for (let i = 0; i < filteredStaff.length; i += 1) {
    const staff = filteredStaff[i];
    const mEntry = monthsBundle.byYmAndStaff.get(`${ym}__${staff.staffId}`) || null;
    const monthSummary = computeStaffMonthSummary({
      ym,
      staff,
      dutySchedule: dutyNorm,
      monthDoc: mEntry?.data || null,
      todayVnIso
    });
    const cell = monthSummary.daysByDate[date] || {
      date,
      kind: 'OFF_DAY',
      eventType: '',
      eventLabel: '',
      isOnDutySaturday: false,
      code: 'OFF',
      source: 'off',
      isFuture: isFutureDate,
      editable: false,
      overtime: 0,
      overtimeReason: '',
      note: '',
      invalidCode: '',
      invalidOt: '',
      updatedAt: '',
      updatedByName: ''
    };
    const eligible = isStaffEligibleOnDate(staff, date);
    const canMarkRow = Boolean(!isReadOnlyPersona && !monthLocked && !isFutureDate && eligible && canMarkOfficeAttendanceStrict(actor, staff.attendanceOffice));
    const leaveEntry = leaveMap.get(staff.staffId) || null;
    const leaveRow = buildLeaveLedgerRow({
      dataEnv,
      year,
      staff,
      ledgerData: leaveEntry?.data || null,
      staffYearMonthDocs: monthsBundle.byStaffAndYear.get(`${staff.staffId}__${year}`) || [],
      dutyByYmMap,
      todayVnIso
    });
    const openRequests = monthRequests.filter(
      (r) => r.status === 'OPEN' && r.staffId === staff.staffId && String(r.date || '').trim() === date
    );

    summary.total += 1;
    if (eligible) summary.eligible += 1;
    if (cell.isFuture) summary.futureCount += 1;
    else if (cell.kind === 'OFF_DAY' || cell.code === 'OFF') summary.offDay += 1;
    else if (cell.code === 'X') summary.fullWork += 1;
    else if (cell.code === 'X/2') summary.halfWork += 1;
    else if (cell.code === 'K') summary.unpaidLeave += 1;
    else if (cell.code === 'P') summary.annualLeave += 1;
    else if (cell.code === 'NL') summary.holiday += 1;
    if (cell.overtime > 0) {
      summary.overtimeCount += 1;
      summary.overtimeDays = roundTwo(summary.overtimeDays + cell.overtime);
    }
    summary.openRequestCount += openRequests.length;

    rows.push({
      stt: i + 1,
      staffId: staff.staffId,
      name: staff.name,
      email: staff.email,
      role: staff.roleLabel,
      department: staff.department,
      sheetOrder: staff.sheetOrder,
      attendanceOffice: staff.attendanceOffice,
      attendanceOfficeLabel: ATTENDANCE_OFFICE_LABELS[staff.attendanceOffice] || staff.attendanceOffice,
      costCenterOffice: normalizeCostCenterOfficeCode(staff?.costCenterOffice ?? staff?.branchCode ?? 'HQ'),
      date,
      kind: cell.kind,
      eventType: cell.eventType,
      eventLabel: cell.eventLabel,
      isOnDutySaturday: Boolean(cell.isOnDutySaturday),
      isUnpublishedDuty: Boolean(cell.isUnpublishedDuty),
      code: cell.code,
      source: cell.source,
      eligible,
      isFuture: Boolean(cell.isFuture),
      editable: Boolean(canMarkRow && cell.kind !== 'OFF_DAY'),
      otEditable: canMarkRow,
      overtime: cell.overtime,
      overtimeReason: cell.overtimeReason,
      note: cell.note,
      invalidCode: cell.invalidCode,
      invalidOt: cell.invalidOt,
      updatedAt: cell.updatedAt,
      updatedByName: cell.updatedByName,
      monthVersion: monthSummary.version,
      leaveRemainingDays: leaveRow.remainingDays,
      leaveEntitlementStatus: leaveRow.entitlementStatus,
      openRequests
    });
  }

  return attJson({
    ok: true,
    dataEnv,
    date,
    ym,
    year,
    todayVnIso,
    isFutureDate,
    monthLocked,
    monthClosure,
    dutyScheduleExists,
    dutySchedulePublished,
    allowedOfficeFilter: scope.allowedOfficeFilter,
    selectedOffice: scope.selectedOffice,
    editableOffice,
    rows,
    summary
  }, 200, corsHeaders);
}

async function handleMonthlyGetAction(ctx, url, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!hasTeamAttendanceViewRight(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Tài khoản không có quyền xem bảng công tháng.'
    }, 403, corsHeaders);
  }

  const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (cần YYYY-MM).' }, 400, corsHeaders);
  }

  const scope = resolveReadOfficeScope(actor, url.searchParams.get('office'));
  if (!scope.ok) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: scope.message || 'Tài khoản chưa được gắn văn phòng để xem bảng công tháng.'
    }, 403, corsHeaders);
  }

  const todayVnIso = getTodayVnIso();
  const year = Number(ym.slice(0, 4));
  const qFolded = foldSearchText(url.searchParams.get('q') || '');
  const isReadOnlyPersona = isPilotPersonaReadOnly(actor);

  const [{ dutySnap, closureSnap }, staffBundle, monthsBundle, monthRequests, leaveMap, dutyByYmMap] = await Promise.all([
    readDutyAndClosureDocs(env, saToken, dataEnv, ym, fetcher),
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadAttendanceMonthsMap(env, saToken, dataEnv, fetcher),
    loadAttendanceRequestsForYm(env, saToken, dataEnv, ym, fetcher),
    loadLeaveLedgersForYearMap(env, saToken, dataEnv, year, fetcher),
    loadDutySchedulesByYmMap(env, saToken, dataEnv, fetcher)
  ]);

  const dutyScheduleExists = Boolean(dutySnap?.exists && dutySnap.data);
  const dutySchedulePublished = isDutySchedulePublished(dutySnap);
  const dutyNorm = {
    ...normalizeDutyScheduleInput(ym, dutyScheduleExists ? dutySnap.data : {}),
    exists: dutyScheduleExists,
    published: dutySchedulePublished
  };
  const standardWorkdaysByOffice = computeStandardWorkdaysByOffice(ym, dutyNorm);
  const daysMeta = getDaysInMonthMeta(ym);
  const monthClosure = buildMonthClosureSummary(closureSnap);
  const monthLocked = monthClosure.locked;
  const markOffice = getActorMarkOffice(actor);
  const editableOffice = (!isReadOnlyPersona && !monthLocked && markOffice && canMarkOfficeAttendanceStrict(actor, markOffice))
    ? markOffice
    : '';

  const filteredStaff = staffBundle.countedStaff.filter((s) => {
    if (scope.selectedOffice && s.attendanceOffice !== scope.selectedOffice) return false;
    return matchesSearchQuery(s, qFolded);
  });

  const rows = filteredStaff.map((staff) => {
    const mEntry = monthsBundle.byYmAndStaff.get(`${ym}__${staff.staffId}`) || null;
    const summary = computeStaffMonthSummary({
      ym,
      staff,
      dutySchedule: dutyNorm,
      monthDoc: mEntry?.data || null,
      todayVnIso
    });
    const rowEditable = Boolean(!isReadOnlyPersona && !monthLocked && canMarkOfficeAttendanceStrict(actor, staff.attendanceOffice));
    const cells = summary.cells.map((c) => ({
      ...c,
      editable: Boolean(rowEditable && c.editable),
      otEditable: Boolean(rowEditable && !c.isFuture && c.source !== 'inactive')
    }));
    const openRequests = monthRequests.filter((r) => r.status === 'OPEN' && r.staffId === staff.staffId);
    const leaveEntry = leaveMap.get(staff.staffId) || null;
    const leaveRow = buildLeaveLedgerRow({
      dataEnv,
      year,
      staff,
      ledgerData: leaveEntry?.data || null,
      staffYearMonthDocs: monthsBundle.byStaffAndYear.get(`${staff.staffId}__${year}`) || [],
      dutyByYmMap,
      todayVnIso
    });

    return {
      ...summary,
      cells,
      daysByDate: Object.fromEntries(cells.map((c) => [c.date, c])),
      editable: rowEditable,
      openRequests,
      leaveRemainingDays: leaveRow.remainingDays,
      leaveEntitlementStatus: leaveRow.entitlementStatus
    };
  });

  return attJson({
    ok: true,
    dataEnv,
    ym,
    year,
    todayVnIso,
    monthLocked,
    monthClosure,
    dutyScheduleExists,
    dutySchedulePublished,
    daysMeta,
    standardWorkdaysByOffice,
    allowedOfficeFilter: scope.allowedOfficeFilter,
    selectedOffice: scope.selectedOffice,
    editableOffice,
    totalCount: rows.length,
    rows
  }, 200, corsHeaders);
}

async function handleMyAttendanceGetAction(ctx, url, corsHeaders, body = null) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  const actorOffice = getActorOfficeCg(actor);
  if (!ATTENDANCE_OFFICES.includes(actorOffice)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Tài khoản không thuộc văn phòng tính công nên không có bảng công cá nhân.'
    }, 403, corsHeaders);
  }

  const selfStaffId = String(actor?.staffId || '').trim().toUpperCase();
  if (!selfStaffId) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Không xác định được mã nhân sự cho tài khoản này.'
    }, 403, corsHeaders);
  }

  const rawRequestedStaffId = String(url?.searchParams?.get('staffId') ?? body?.staffId ?? '').trim().toUpperCase();
  if (rawRequestedStaffId && rawRequestedStaffId !== selfStaffId) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Bạn chỉ được xem bảng công cá nhân của chính mình.'
    }, 403, corsHeaders);
  }

  const ym = String(url?.searchParams?.get('ym') ?? body?.ym ?? '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (cần YYYY-MM).' }, 400, corsHeaders);
  }

  const todayVnIso = getTodayVnIso();
  const year = Number(ym.slice(0, 4));
  const [{ dutySnap, closureSnap }, staffBundle, monthsBundle, leaveMap, dutyByYmMap] = await Promise.all([
    readDutyAndClosureDocs(env, saToken, dataEnv, ym, fetcher),
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadAttendanceMonthsMap(env, saToken, dataEnv, fetcher),
    loadLeaveLedgersForYearMap(env, saToken, dataEnv, year, fetcher),
    loadDutySchedulesByYmMap(env, saToken, dataEnv, fetcher)
  ]);

  const storedStaff = staffBundle.byStaffId.get(selfStaffId) || null;
  const selfStaff = {
    ...(storedStaff || {}),
    staffId: selfStaffId,
    name: sanitizeOpsText(storedStaff?.name || actor?.name || actor?.email || selfStaffId, 100),
    email: String(storedStaff?.email || actor?.email || '').trim().toLowerCase(),
    roleLabel: sanitizeOpsText(storedStaff?.roleLabel || actor?.staffRole || '', 80),
    active: true,
    departed: false,
    isDeleted: false,
    attendanceOffice: actorOffice,
    costCenterOffice: String(storedStaff?.costCenterOffice || actor?.costCenterOffice || 'HQ'),
    permissions: {
      ...(storedStaff?.permissions || {}),
      attendanceOffice: actorOffice,
      col_CG: actorOffice
    }
  };

  const dutyScheduleExists = Boolean(dutySnap?.exists && dutySnap.data);
  const dutySchedulePublished = isDutySchedulePublished(dutySnap);
  const dutyNorm = {
    ...normalizeDutyScheduleInput(ym, dutyScheduleExists ? dutySnap.data : {}),
    exists: dutyScheduleExists,
    published: dutySchedulePublished
  };
  const monthClosure = buildMonthClosureSummary(closureSnap);
  const mEntry = monthsBundle.byYmAndStaff.get(`${ym}__${selfStaffId}`) || null;
  const fullSummary = computeStaffMonthSummary({
    ym,
    staff: selfStaff,
    dutySchedule: dutyNorm,
    monthDoc: mEntry?.data || null,
    todayVnIso
  });

  const cells = fullSummary.cells.map((c) => ({ ...c, editable: false, otEditable: false }));
  const leaveEntry = leaveMap.get(selfStaffId) || null;
  const leaveLedger = buildLeaveLedgerRow({
    dataEnv,
    year,
    staff: selfStaff,
    ledgerData: leaveEntry?.data || null,
    staffYearMonthDocs: monthsBundle.byStaffAndYear.get(`${selfStaffId}__${year}`) || [],
    dutyByYmMap,
    todayVnIso
  });

  return attJson({
    ok: true,
    dataEnv,
    ym,
    year,
    todayVnIso,
    monthLocked: monthClosure.locked,
    monthClosure,
    dutyScheduleExists,
    dutySchedulePublished,
    staff: {
      staffId: selfStaff.staffId,
      name: selfStaff.name,
      email: selfStaff.email,
      role: selfStaff.roleLabel,
      attendanceOffice: actorOffice,
      attendanceOfficeLabel: ATTENDANCE_OFFICE_LABELS[actorOffice] || actorOffice,
      costCenterOffice: selfStaff.costCenterOffice
    },
    standardDays: fullSummary.standardDays,
    daysMeta: getDaysInMonthMeta(ym),
    summary: {
      actualWorkDays: fullSummary.actualWorkDays,
      unpaidLeaveDays: fullSummary.unpaidLeaveDays,
      holidayDays: fullSummary.holidayDays,
      annualLeaveDays: fullSummary.annualLeaveDays,
      paidDays: fullSummary.paidDays,
      standardDays: fullSummary.standardDays,
      overtimeDays: fullSummary.overtimeDays
    },
    cells,
    daysByDate: Object.fromEntries(cells.map((c) => [c.date, c])),
    leaveLedger
  }, 200, corsHeaders);
}

async function handleLeaveLedgerGetAction(ctx, url, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!hasLeaveLedgerViewRight(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Chỉ người có quyền phép năm (CF) hoặc đối soát/chốt công (CD/CE) mới được xem sổ phép năm.'
    }, 403, corsHeaders);
  }

  const rawYear = url.searchParams.get('year');
  const year = rawYear ? Number(rawYear) : getDefaultYear();
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return attJson({ ok: false, error: 'INVALID_YEAR', message: 'Năm không hợp lệ (2000–2100).' }, 400, corsHeaders);
  }

  const rawOffice = String(url.searchParams.get('office') || '').trim();
  const selectedOffice = rawOffice && rawOffice.toLowerCase() !== 'all'
    ? (ATTENDANCE_OFFICES.includes(normalizeAttendanceOfficeCode(rawOffice)) ? normalizeAttendanceOfficeCode(rawOffice) : '')
    : '';
  const qFolded = foldSearchText(url.searchParams.get('q') || '');
  const todayVnIso = getTodayVnIso();

  const [staffBundle, leaveMap, monthsBundle, dutyByYmMap] = await Promise.all([
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadLeaveLedgersForYearMap(env, saToken, dataEnv, year, fetcher),
    loadAttendanceMonthsMap(env, saToken, dataEnv, fetcher),
    loadDutySchedulesByYmMap(env, saToken, dataEnv, fetcher)
  ]);

  const rows = staffBundle.countedStaff
    .filter((s) => (!selectedOffice || s.attendanceOffice === selectedOffice) && matchesSearchQuery(s, qFolded))
    .map((staff) => {
      const ledgerEntry = leaveMap.get(staff.staffId) || null;
      return buildLeaveLedgerRow({
        dataEnv,
        year,
        staff,
        ledgerData: ledgerEntry?.data || null,
        staffYearMonthDocs: monthsBundle.byStaffAndYear.get(`${staff.staffId}__${year}`) || [],
        dutyByYmMap,
        todayVnIso
      });
    });

  return attJson({
    ok: true,
    dataEnv,
    year,
    selectedOffice,
    canAdjustAnnualLeave: !isPilotPersonaReadOnly(actor) && canAdjustAnnualLeaveStrict(actor),
    rows
  }, 200, corsHeaders);
}

async function handleReconcileGetAction(ctx, url, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!hasReconcileViewRight(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Chỉ người có quyền đối soát hoặc chốt công (CD/CE) mới được xem màn hình này.'
    }, 403, corsHeaders);
  }

  const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (cần YYYY-MM).' }, 400, corsHeaders);
  }

  const rawOffice = String(url.searchParams.get('office') || '').trim();
  const selectedOffice = rawOffice && rawOffice.toLowerCase() !== 'all'
    ? (ATTENDANCE_OFFICES.includes(normalizeAttendanceOfficeCode(rawOffice)) ? normalizeAttendanceOfficeCode(rawOffice) : '')
    : '';
  const statusFilter = String(url.searchParams.get('status') || '').trim().toUpperCase();
  const qFolded = foldSearchText(url.searchParams.get('q') || '');
  const year = Number(ym.slice(0, 4));
  const todayVnIso = getTodayVnIso();
  const isReadOnlyPersona = isPilotPersonaReadOnly(actor);

  const [{ dutySnap, closureSnap }, staffBundle, monthsBundle, monthRequests, leaveMap, dutyByYmMap] = await Promise.all([
    readDutyAndClosureDocs(env, saToken, dataEnv, ym, fetcher),
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadAttendanceMonthsMap(env, saToken, dataEnv, fetcher),
    loadAttendanceRequestsForYm(env, saToken, dataEnv, ym, fetcher),
    loadLeaveLedgersForYearMap(env, saToken, dataEnv, year, fetcher),
    loadDutySchedulesByYmMap(env, saToken, dataEnv, fetcher)
  ]);

  const dutyScheduleExists = Boolean(dutySnap?.exists && dutySnap.data);
  const dutySchedulePublished = isDutySchedulePublished(dutySnap);
  const dutyNorm = {
    ...normalizeDutyScheduleInput(ym, dutyScheduleExists ? dutySnap.data : {}),
    exists: dutyScheduleExists,
    published: dutySchedulePublished
  };
  const monthClosure = buildMonthClosureSummary(closureSnap);
  const monthLocked = monthClosure.locked;
  const markersByOffice = resolveTargetMarkersByOffice(staffBundle.allStaff);
  const openRequestsAll = monthRequests.filter((r) => r.status === 'OPEN');

  const allReconcileRows = staffBundle.countedStaff.map((staff) => {
    const mEntry = monthsBundle.byYmAndStaff.get(`${ym}__${staff.staffId}`) || null;
    const summary = computeStaffMonthSummary({
      ym,
      staff,
      dutySchedule: dutyNorm,
      monthDoc: mEntry?.data || null,
      todayVnIso
    });
    const leaveEntry = leaveMap.get(staff.staffId) || null;
    const leaveBalance = buildLeaveLedgerRow({
      dataEnv,
      year,
      staff,
      ledgerData: leaveEntry?.data || null,
      staffYearMonthDocs: monthsBundle.byStaffAndYear.get(`${staff.staffId}__${year}`) || [],
      dutyByYmMap,
      todayVnIso,
      overrideYm: ym,
      overrideUsedDays: summary.annualLeaveDays
    });
    const recRow = evaluateStaffReconciliationRow({
      summary,
      leaveBalance,
      openRequests: openRequestsAll,
      dutyScheduleExists
    });
    const marker = markersByOffice[staff.attendanceOffice] || null;
    return {
      ...recRow,
      email: staff.email,
      role: staff.roleLabel,
      sheetOrder: staff.sheetOrder,
      targetMarkerStaffId: marker?.staffId || '',
      targetMarkerName: marker?.name || '',
      targetMarkerEmail: marker?.email || ''
    };
  });

  const companyCounts = {
    total: allReconcileRows.length,
    matched: allReconcileRows.filter((r) => r.status === 'KHOP').length,
    unmatched: allReconcileRows.filter((r) => r.status !== 'KHOP').length,
    openRequests: openRequestsAll.length
  };

  const eligibility = checkPeriodCloseEligibility(ym, todayVnIso, dataEnv, {
    allowEarlyPilotClose: dataEnv === 'pilot' && url.searchParams.get('allowEarlyPilotClose') !== 'false'
  });

  const blockedReasons = [];
  if (monthLocked) {
    blockedReasons.push('Tháng này đã chốt công toàn công ty (khóa vĩnh viễn).');
  }
  if (!eligibility.eligible) {
    blockedReasons.push(
      eligibility.reason === 'FUTURE_PERIOD_NOT_ALLOWED'
        ? `Không thể chốt công cho kỳ tương lai ${ym}.`
        : `Chưa hết kỳ chấm công ${ym} (chỉ được chốt Live từ ngày ${eligibility.lastDayIso} trở đi).`
    );
  }
  if (!dutyScheduleExists) {
    blockedReasons.push('Chưa lưu Lịch trực tháng này.');
  }
  if (allReconcileRows.length === 0) {
    blockedReasons.push('Chưa có nhân sự tính công nào đang hoạt động.');
  }
  if (companyCounts.unmatched > 0) {
    blockedReasons.push(`Còn ${companyCounts.unmatched} nhân sự ở trạng thái Chưa khớp.`);
  }
  if (companyCounts.openRequests > 0) {
    blockedReasons.push(`Còn ${companyCounts.openRequests} yêu cầu chỉnh sửa công đang mở.`);
  }

  const officeAndQueryRows = allReconcileRows.filter((r) => {
    if (selectedOffice && r.attendanceOffice !== selectedOffice) return false;
    return matchesSearchQuery({ staffId: r.staffId, name: r.name, email: r.email, roleLabel: r.role }, qFolded);
  });

  const counts = {
    total: officeAndQueryRows.length,
    matched: officeAndQueryRows.filter((r) => r.status === 'KHOP').length,
    unmatched: officeAndQueryRows.filter((r) => r.status !== 'KHOP').length,
    openRequests: officeAndQueryRows.reduce((acc, r) => acc + (Array.isArray(r.openRequests) ? r.openRequests.length : 0), 0)
  };

  const rows = officeAndQueryRows.filter((r) => {
    if (!statusFilter || statusFilter === 'ALL') return true;
    return r.status === statusFilter;
  });

  const canCloseFlag = !isReadOnlyPersona && canCloseAttendanceStrict(actor);
  const canCloseNow = Boolean(
    canCloseFlag
    && !monthLocked
    && eligibility.eligible
    && dutyScheduleExists
    && allReconcileRows.length > 0
    && companyCounts.unmatched === 0
    && companyCounts.openRequests === 0
  );

  return attJson({
    ok: true,
    dataEnv,
    ym,
    year,
    todayVnIso,
    dutyScheduleExists,
    dutySchedulePublished,
    monthLocked,
    monthClosure,
    eligibility,
    selectedOffice,
    canReconcileAttendance: !isReadOnlyPersona && canReconcileAttendanceStrict(actor),
    canCloseCompanyAttendance: canCloseFlag,
    counts,
    companyCounts,
    rows,
    canCloseNow,
    blockedReasons
  }, 200, corsHeaders);
}

async function handleExportMonthlyGetAction(ctx, url, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!hasTeamAttendanceViewRight(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Tài khoản không có quyền xuất bảng công tháng.'
    }, 403, corsHeaders);
  }

  const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (cần YYYY-MM).' }, 400, corsHeaders);
  }

  const scope = resolveReadOfficeScope(actor, url.searchParams.get('office'));
  if (!scope.ok) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: scope.message || 'Tài khoản chưa được gắn văn phòng để xuất bảng công.'
    }, 403, corsHeaders);
  }

  const todayVnIso = getTodayVnIso();
  const [{ dutySnap }, staffBundle, monthsBundle] = await Promise.all([
    readDutyAndClosureDocs(env, saToken, dataEnv, ym, fetcher),
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadAttendanceMonthsMap(env, saToken, dataEnv, fetcher)
  ]);
  const dutyScheduleExists = Boolean(dutySnap?.exists && dutySnap.data);
  const dutySchedulePublished = isDutySchedulePublished(dutySnap);
  const dutyNorm = {
    ...normalizeDutyScheduleInput(ym, dutyScheduleExists ? dutySnap.data : {}),
    exists: dutyScheduleExists,
    published: dutySchedulePublished
  };
  const filteredStaff = staffBundle.countedStaff.filter(
    (s) => !scope.selectedOffice || s.attendanceOffice === scope.selectedOffice
  );
  const summaries = filteredStaff.map((staff) => {
    const mEntry = monthsBundle.byYmAndStaff.get(`${ym}__${staff.staffId}`) || null;
    return computeStaffMonthSummary({
      ym,
      staff,
      dutySchedule: dutyNorm,
      monthDoc: mEntry?.data || null,
      todayVnIso
    });
  });

  const csvRows = summaries.map((s) => {
    if (!s || !s.daysByDate) return s;
    const nextDays = {};
    for (const [dt, cell] of Object.entries(s.daysByDate)) {
      nextDays[dt] = cell && cell.isUnpublishedDuty === true
        ? { ...cell, code: '?' }
        : cell;
    }
    return { ...s, daysByDate: nextDays };
  });

  const csvContent = generateAttendanceMonthlyCsv({ ym, rows: csvRows });
  const officeTag = scope.selectedOffice ? scope.selectedOffice.replace(/[^A-Z0-9Đ]/g, '') : 'TatCaVP';
  return attJson({
    ok: true,
    dataEnv,
    ym,
    selectedOffice: scope.selectedOffice,
    filename: `BangCong_${ym}_${officeTag}.csv`,
    mimeType: 'text/csv;charset=utf-8',
    rowCount: summaries.length,
    csvContent
  }, 200, corsHeaders);
}

async function handleSaveDutyScheduleAction(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;

  // Non-bypassable BS=true check (Founder isSuperAdmin CANNOT bypass; read-only persona blocked)
  if (isPilotPersonaReadOnly(actor) || !canEditDutyScheduleStrict(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.DUTY_WRITE_FORBIDDEN,
      message: 'Chỉ người được phân quyền sửa Lịch trực (cột BS — Phương Linh) mới được lưu thay đổi.'
    }, 403, corsHeaders);
  }

  const ym = String(body?.ym || '').trim();
  const validated = validateRawDutySavePayload(ym, body);
  if (!validated.ok) {
    return attJson({
      ok: false,
      error: validated.error,
      message: validated.message
    }, 400, corsHeaders);
  }

  const { normalized, hasExpectedVersion, expectedVersion } = validated;
  const dutyDocId = buildDutyScheduleDocId(dataEnv, ym);
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const dutyDocName = fsDocName(env, OPS_COLLECTIONS.DUTY_SCHEDULES, dutyDocId);
  const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);

  try {
    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const snap = await tx.batchGet([closureDocName, dutyDocName]);
      const closureEntry = snap.get(closureDocName);
      if (isAttendanceMonthClosed(closureEntry)) {
        throw Object.assign(
          new Error('Tháng này đã chốt công toàn công ty nên không thể chỉnh sửa Lịch trực.'),
          { status: 409, code: ATTENDANCE_ERROR_CODES.MONTH_LOCKED }
        );
      }

      const existingEntry = snap.get(dutyDocName);
      const currentVersion = existingEntry?.exists ? (Number(existingEntry.data?.version) || 0) : 0;
      if (hasExpectedVersion && expectedVersion !== currentVersion) {
        throw Object.assign(
          new Error('Lịch trực đã được cập nhật từ phiên khác. Vui lòng tải lại trước khi lưu.'),
          { status: 409, code: ATTENDANCE_ERROR_CODES.STALE_VERSION, currentVersion }
        );
      }

      const standardWorkdaysByOffice = computeStandardWorkdaysByOffice(ym, normalized);
      const saturdayCountsByOffice = computeSaturdayCountsByOffice(normalized.saturdays);
      const nextVersion = currentVersion + 1;
      const nowIso = new Date().toISOString();

      const isPublished = body?.published === false ? false : true;
      const nextDoc = {
        docId: dutyDocId,
        dataEnv,
        ym,
        version: nextVersion,
        published: isPublished,
        status: isPublished ? 'PUBLISHED' : 'UNPUBLISHED',
        saturdays: normalized.saturdays,
        saturdaysByDate: normalized.saturdaysByDate,
        companyEvents: normalized.companyEvents,
        note: normalized.note,
        saturdayCountsByOffice,
        standardWorkdaysByOffice,
        createdAt: String(existingEntry?.data?.createdAt || nowIso),
        publishedAt: isPublished ? nowIso : String(existingEntry?.data?.publishedAt || ''),
        publishedByEmail: isPublished ? String(actor.email || '').trim().toLowerCase() : String(existingEntry?.data?.publishedByEmail || ''),
        publishedByName: isPublished ? sanitizeOpsText(actor.name || actor.email || '', 80) : String(existingEntry?.data?.publishedByName || ''),
        publishedByStaffId: isPublished ? String(actor.staffId || '').trim().toUpperCase() : String(existingEntry?.data?.publishedByStaffId || ''),
        updatedAt: nowIso,
        updatedByEmail: String(actor.email || '').trim().toLowerCase(),
        updatedByName: sanitizeOpsText(actor.name || actor.email || '', 80),
        updatedByStaffId: String(actor.staffId || '').trim().toUpperCase()
      };

      tx.set(OPS_COLLECTIONS.DUTY_SCHEDULES, dutyDocId, nextDoc);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'save_duty_schedule',
        entityType: 'duty_schedule',
        entityId: dutyDocId,
        dataEnv,
        detail: {
          ym,
          version: nextVersion,
          saturdayCountsByOffice,
          companyEventsCount: normalized.companyEvents.length,
          standardWorkdaysByOffice
        }
      });

      return { savedDoc: nextDoc };
    }, { fetcher });

    const schedule = buildDutySchedulePayload(dataEnv, ym, { exists: true, data: txOut.savedDoc }, { exists: false, data: null });
    return attJson({
      ok: true,
      dataEnv,
      ym,
      schedule,
      standardWorkdaysByOffice: schedule.standardWorkdaysByOffice
    }, 200, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const code = String(err?.code || 'DUTY_SCHEDULE_SAVE_FAILED');
    if (status === 409) {
      return attJson({
        ok: false,
        error: code,
        message: err?.message || 'Xung đột phiên bản hoặc kỳ chấm công đã bị khóa.',
        ...(err?.currentVersion !== undefined ? { currentVersion: err.currentVersion } : {})
      }, 409, corsHeaders);
    }
    return attJson({
      ok: false,
      error: code,
      message: err?.message || 'Không thể lưu Lịch trực. Vui lòng thử lại.'
    }, status >= 400 && status < 600 ? status : 500, corsHeaders);
  }
}

async function handleSaveDailyBatchAction(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  const isReadOnlyPersona = isPilotPersonaReadOnly(actor);
  if (isReadOnlyPersona) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Phiên xem thử chỉ đọc không được phép lưu chấm công.'
    }, 403, corsHeaders);
  }

  const rawChanges = Array.isArray(body?.changes) ? body.changes : null;
  if (!rawChanges || rawChanges.length === 0) {
    return attJson({
      ok: false,
      error: 'EMPTY_CHANGES',
      message: 'Không có thay đổi chấm công nào để lưu.'
    }, 400, corsHeaders);
  }
  if (rawChanges.length > MAX_BATCH_CHANGES) {
    return attJson({
      ok: false,
      error: 'TOO_MANY_CHANGES',
      message: `Mỗi lượt chỉ lưu tối đa ${MAX_BATCH_CHANGES} ô chấm công.`
    }, 400, corsHeaders);
  }

  const todayVnIso = getTodayVnIso();
  const explicitYm = String(body?.ym || '').trim();
  const firstDate = String(rawChanges[0]?.date || '').trim();
  const ym = explicitYm || (isValidIsoDate(firstDate) ? firstDate.slice(0, 7) : '');
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (cần YYYY-MM).' }, 400, corsHeaders);
  }
  const year = Number(ym.slice(0, 4));

  // Normalize & statically validate request shape before hitting Firestore
  const parsedChanges = [];
  const touchedStaffIdsSet = new Set();
  const touchedPairKeys = new Set();
  for (const raw of rawChanges) {
    if (!raw || typeof raw !== 'object') {
      return attJson({ ok: false, error: 'INVALID_CHANGE_ENTRY', message: 'Mục chấm công không hợp lệ.' }, 400, corsHeaders);
    }
    const staffId = String(raw.staffId || '').trim().toUpperCase();
    const date = String(raw.date || '').trim();
    if (!staffId) {
      return attJson({ ok: false, error: 'STAFF_ID_REQUIRED', message: 'Thiếu mã nhân viên.' }, 400, corsHeaders);
    }
    if (!isValidIsoDate(date) || !date.startsWith(`${ym}-`)) {
      return attJson({ ok: false, error: 'INVALID_DATE', message: `Ngày "${date || '(trống)'}" không thuộc tháng ${ym}.` }, 400, corsHeaders);
    }
    if (isFutureVnDate(date, todayVnIso)) {
      return attJson({
        ok: false,
        error: ATTENDANCE_ERROR_CODES.FUTURE_DATE_NOT_ALLOWED,
        message: `Không thể chấm công trước cho ngày tương lai ${date}.`
      }, 400, corsHeaders);
    }
    parsedChanges.push({
      staffId,
      date,
      hasCodeProp: raw.code !== undefined || raw.attendanceCode !== undefined,
      rawCode: raw.code !== undefined ? raw.code : raw.attendanceCode,
      hasOtProp: raw.overtime !== undefined || raw.ot !== undefined,
      rawOt: raw.overtime !== undefined ? raw.overtime : raw.ot,
      hasOtReasonProp: raw.overtimeReason !== undefined || raw.otReason !== undefined,
      rawOtReason: raw.overtimeReason !== undefined ? raw.overtimeReason : raw.otReason,
      hasNoteProp: raw.note !== undefined,
      rawNote: raw.note,
      requestId: String(raw.requestId || '').trim()
    });
    touchedStaffIdsSet.add(staffId);
    touchedPairKeys.add(`${staffId}__${date}`);
  }

  const [staffBundle, monthsBundle, monthRequests, dutyByYmMap] = await Promise.all([
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadAttendanceMonthsMap(env, saToken, dataEnv, fetcher),
    loadAttendanceRequestsForYm(env, saToken, dataEnv, ym, fetcher),
    loadDutySchedulesByYmMap(env, saToken, dataEnv, fetcher)
  ]);

  // Verify every target staff exists, is counted, and actor has STRICT non-bypassable CB/CC right on their VP
  const touchedStaffIds = Array.from(touchedStaffIdsSet);
  const staffMap = new Map();
  for (const staffId of touchedStaffIds) {
    const staff = staffBundle.byStaffId.get(staffId);
    if (!staff) {
      return attJson({
        ok: false,
        error: 'STAFF_NOT_FOUND',
        message: `Không tìm thấy nhân sự ${staffId}.`
      }, 404, corsHeaders);
    }
    if (!isStaffCountedForAttendance(staff)) {
      return attJson({
        ok: false,
        error: 'STAFF_NOT_COUNTED',
        message: `Nhân sự ${staffId} không thuộc diện chấm công văn phòng.`
      }, 400, corsHeaders);
    }
    if (!canMarkOfficeAttendanceStrict(actor, staff.attendanceOffice)) {
      return attJson({
        ok: false,
        error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
        message: `Bạn chỉ được chấm công cho nhân sự thuộc văn phòng mình phụ trách (không có quyền ghi ${staff.attendanceOffice}).`
      }, 403, corsHeaders);
    }
    staffMap.set(staffId, staff);
  }

  // Collect OPEN request docs matching touched (staffId, date) pairs so we can read & resolve them atomically
  const matchingOpenReqDocs = monthRequests.filter(
    (r) => r.status === 'OPEN' && touchedPairKeys.has(`${r.staffId}__${String(r.date || '').trim()}`)
  );

  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const dutyDocId = buildDutyScheduleDocId(dataEnv, ym);
  const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);
  const dutyDocName = fsDocName(env, OPS_COLLECTIONS.DUTY_SCHEDULES, dutyDocId);
  const monthDocNames = touchedStaffIds.map((sid) => fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_MONTHS, buildAttendanceMonthDocId(dataEnv, ym, sid)));
  const leaveDocNames = touchedStaffIds.map((sid) => fsDocName(env, OPS_COLLECTIONS.LEAVE_LEDGERS, buildLeaveLedgerDocId(dataEnv, year, sid)));
  const openReqDocNames = matchingOpenReqDocs.map((r) => fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_REQUESTS, r.docId));

  try {
    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const snap = await tx.batchGet([
        closureDocName,
        dutyDocName,
        ...monthDocNames,
        ...leaveDocNames,
        ...openReqDocNames
      ]);

      if (isAttendanceMonthClosed(snap.get(closureDocName))) {
        throw Object.assign(
          new Error('Tháng này đã chốt công toàn công ty nên không thể chỉnh sửa.'),
          { status: 409, code: ATTENDANCE_ERROR_CODES.MONTH_LOCKED }
        );
      }

      const dutyEntry = snap.get(dutyDocName);
      if (!dutyEntry?.exists || !dutyEntry.data) {
        throw Object.assign(
          new Error(`Chưa lưu Lịch trực tháng ${ym}. Vui lòng lưu Lịch trực trước khi chấm công.`),
          { status: 409, code: ATTENDANCE_ERROR_CODES.DUTY_SCHEDULE_MISSING }
        );
      }
      const dutyNorm = normalizeDutyScheduleInput(ym, dutyEntry.data);
      const nowIso = new Date().toISOString();
      const actorEmail = String(actor.email || '').trim().toLowerCase();
      const actorName = sanitizeOpsText(actor.name || actor.email || '', 80);
      const actorStaffId = String(actor.staffId || '').trim().toUpperCase();

      const changesByStaff = new Map();
      for (const ch of parsedChanges) {
        if (!changesByStaff.has(ch.staffId)) changesByStaff.set(ch.staffId, []);
        changesByStaff.get(ch.staffId).push(ch);
      }

      const daySetCache = new Map();
      const finalCellStateByPair = new Map();
      const updatedStaffSummaries = [];
      let savedCount = 0;

      for (const staffId of touchedStaffIds) {
        const staff = staffMap.get(staffId);
        const office = staff.attendanceOffice;
        if (!daySetCache.has(office)) {
          daySetCache.set(office, computeOfficeDaySetForMonth(ym, dutyNorm, office));
        }
        const daySet = daySetCache.get(office);

        const monthDocId = buildAttendanceMonthDocId(dataEnv, ym, staffId);
        const monthDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_MONTHS, monthDocId);
        const existingMonthEntry = snap.get(monthDocName);
        const existingMonthData = existingMonthEntry?.exists && existingMonthEntry.data ? existingMonthEntry.data : {};
        const prevDays = existingMonthData.days && typeof existingMonthData.days === 'object' ? existingMonthData.days : {};
        const nextDays = {};
        for (const [dk, dv] of Object.entries(prevDays)) {
          nextDays[dk] = dv && typeof dv === 'object' ? { ...dv } : dv;
        }
        const prevAudit = Array.isArray(existingMonthData.audit) ? existingMonthData.audit.slice() : [];
        const beforeSummary = computeStaffMonthSummary({
          ym,
          staff,
          dutySchedule: dutyNorm,
          monthDoc: existingMonthData,
          todayVnIso
        });

        for (const ch of changesByStaff.get(staffId)) {
          if (!isStaffEligibleOnDate(staff, ch.date)) {
            throw Object.assign(
              new Error(`Nhân sự ${staffId} không thuộc diện chấm công ngày ${ch.date}.`),
              { status: 400, code: 'STAFF_NOT_ELIGIBLE_ON_DATE' }
            );
          }

          const dayInfo = daySet[ch.date] || { kind: 'OFF_DAY', defaultCode: 'OFF' };
          const prevCellRaw = nextDays[ch.date] && typeof nextDays[ch.date] === 'object' ? nextDays[ch.date] : null;
          const prevEff = beforeSummary.daysByDate[ch.date];
          const rawCodeStr = ch.hasCodeProp ? String(ch.rawCode ?? '').trim() : '';

          if (dayInfo.kind === 'OFF_DAY') {
            // Reject any regular code edit on scheduled OFF_DAY; allow overtime-only edits (empty or echoed 'OFF') with valid reason
            if ((rawCodeStr !== '' && rawCodeStr.toUpperCase() !== 'OFF') || !ch.hasOtProp) {
              throw Object.assign(
                new Error(`Ngày ${ch.date} là ngày nghỉ theo lịch, không thể chỉnh mã công thường.`),
                { status: 400, code: ATTENDANCE_ERROR_CODES.OFF_DAY_NOT_EDITABLE }
              );
            }
            const otCheck = validateAttendanceCellEntry({
              code: '',
              overtime: ch.rawOt,
              overtimeReason: ch.hasOtReasonProp ? ch.rawOtReason : (prevCellRaw?.overtimeReason || '')
            }, { requireOvertimeReason: true });
            if (!otCheck.ok) {
              const codeErr = otCheck.error === 'OVERTIME_REASON_REQUIRED'
                ? ATTENDANCE_ERROR_CODES.OVERTIME_REASON_REQUIRED
                : otCheck.error;
              throw Object.assign(
                new Error(codeErr === ATTENDANCE_ERROR_CODES.OVERTIME_REASON_REQUIRED
                  ? `Cần nhập lý do làm thêm cho ngày ${ch.date}.`
                  : `Giá trị làm thêm không hợp lệ ở ngày ${ch.date}.`),
                { status: 400, code: codeErr }
              );
            }
            const nextNote = ch.hasNoteProp ? sanitizeOpsText(ch.rawNote, 240) : sanitizeOpsText(prevCellRaw?.note || '', 240);
            const nextCell = {
              ...(prevCellRaw || {}),
              code: '',
              overtime: otCheck.overtime,
              overtimeReason: otCheck.overtime > 0 ? otCheck.overtimeReason : '',
              note: nextNote,
              updatedAt: nowIso,
              updatedByEmail: actorEmail,
              updatedByName: actorName,
              updatedByStaffId: actorStaffId
            };
            nextDays[ch.date] = nextCell;
            prevAudit.push({
              at: nowIso,
              date: ch.date,
              staffId,
              before: {
                code: prevCellRaw?.code || 'OFF',
                overtime: prevCellRaw?.overtime || 0,
                overtimeReason: prevCellRaw?.overtimeReason || '',
                note: prevCellRaw?.note || ''
              },
              after: {
                code: 'OFF',
                overtime: nextCell.overtime,
                overtimeReason: nextCell.overtimeReason,
                note: nextCell.note
              },
              reason: nextCell.overtimeReason || nextCell.note || '',
              updatedByEmail: actorEmail,
              updatedByName: actorName,
              updatedByStaffId: actorStaffId
            });
            finalCellStateByPair.set(`${staffId}__${ch.date}`, {
              date: ch.date,
              code: '',
              overtime: nextCell.overtime
            });
            savedCount += 1;
            continue;
          }

          // Regular workday or paid holiday
          const mergedRawCode = ch.hasCodeProp && rawCodeStr !== ''
            ? rawCodeStr
            : (prevCellRaw?.code || dayInfo.defaultCode || 'X');
          const mergedRawOt = ch.hasOtProp
            ? ch.rawOt
            : (prevCellRaw?.overtime ?? 0);
          const parsedOtCandidate = normalizeAttendanceOvertime(mergedRawOt);
          const mergedRawOtReason = ch.hasOtReasonProp
            ? ch.rawOtReason
            : (ch.hasOtProp && parsedOtCandidate === 0 ? '' : (prevCellRaw?.overtimeReason || ''));

          const check = validateAttendanceCellEntry({
            code: mergedRawCode,
            overtime: mergedRawOt,
            overtimeReason: mergedRawOtReason
          }, { requireOvertimeReason: true });

          if (!check.ok) {
            const errCode = check.error === 'OVERTIME_REASON_REQUIRED'
              ? ATTENDANCE_ERROR_CODES.OVERTIME_REASON_REQUIRED
              : check.error;
            const errMsg = errCode === ATTENDANCE_ERROR_CODES.OVERTIME_REASON_REQUIRED
              ? `Vui lòng nhập lý do làm thêm cho ${staff.name} ngày ${ch.date}.`
              : (errCode === 'INVALID_OVERTIME_VALUE'
                ? `Giá trị làm thêm chỉ chấp nhận 0, 0.5 hoặc 1 (ngày ${ch.date}).`
                : `Mã công "${mergedRawCode}" không hợp lệ (chỉ nhận X, X/2, K, P, NL).`);
            throw Object.assign(new Error(errMsg), { status: 400, code: errCode });
          }

          if (dayInfo.kind === 'HOLIDAY_PAID_STD' && (check.code === 'K' || check.code === 'P')) {
            throw Object.assign(
              new Error(`Ngày ${ch.date} là ngày lễ hưởng lương (NL), không thể chấm mã ${check.code}.`),
              { status: 400, code: 'HOLIDAY_CODE_NOT_ALLOWED' }
            );
          }

          const nextNote = ch.hasNoteProp ? sanitizeOpsText(ch.rawNote, 240) : sanitizeOpsText(prevCellRaw?.note || '', 240);
          const nextCell = {
            ...(prevCellRaw || {}),
            code: check.code,
            overtime: check.overtime,
            overtimeReason: check.overtime > 0 ? check.overtimeReason : '',
            note: nextNote,
            updatedAt: nowIso,
            updatedByEmail: actorEmail,
            updatedByName: actorName,
            updatedByStaffId: actorStaffId
          };
          nextDays[ch.date] = nextCell;
          prevAudit.push({
            at: nowIso,
            date: ch.date,
            staffId,
            before: {
              code: prevEff?.code || prevCellRaw?.code || dayInfo.defaultCode || '',
              overtime: prevCellRaw?.overtime ?? prevEff?.overtime ?? 0,
              overtimeReason: prevCellRaw?.overtimeReason || '',
              note: prevCellRaw?.note || ''
            },
            after: {
              code: nextCell.code,
              overtime: nextCell.overtime,
              overtimeReason: nextCell.overtimeReason,
              note: nextCell.note
            },
            reason: nextCell.note || nextCell.overtimeReason || '',
            updatedByEmail: actorEmail,
            updatedByName: actorName,
            updatedByStaffId: actorStaffId
          });
          finalCellStateByPair.set(`${staffId}__${ch.date}`, {
            date: ch.date,
            code: nextCell.code,
            overtime: nextCell.overtime
          });
          savedCount += 1;
        }

        const nextVersion = (Number(existingMonthData.version) || 0) + 1;
        const nextMonthDoc = {
          ...existingMonthData,
          docId: monthDocId,
          dataEnv,
          ym,
          staffId,
          staffName: staff.name,
          attendanceOffice: staff.attendanceOffice,
          costCenterOffice: normalizeCostCenterOfficeCode(staff?.costCenterOffice ?? staff?.branchCode ?? 'HQ'),
          days: nextDays,
          version: nextVersion,
          audit: prevAudit.slice(-MAX_CELL_AUDIT_ENTRIES),
          createdAt: String(existingMonthData.createdAt || nowIso),
          updatedAt: nowIso,
          updatedByEmail: actorEmail,
          updatedByName: actorName,
          updatedByStaffId: actorStaffId
        };

        const afterSummary = computeStaffMonthSummary({
          ym,
          staff,
          dutySchedule: dutyNorm,
          monthDoc: nextMonthDoc,
          todayVnIso
        });

        // Annual leave delta check & update in the SAME transaction (never negative, never auto-convert P to K)
        const leaveDocId = buildLeaveLedgerDocId(dataEnv, year, staffId);
        const leaveDocName = fsDocName(env, OPS_COLLECTIONS.LEAVE_LEDGERS, leaveDocId);
        const leaveEntry = snap.get(leaveDocName);
        const existingLeaveData = leaveEntry?.exists && leaveEntry.data ? leaveEntry.data : {};
        const staffYearMonthDocs = monthsBundle.byStaffAndYear.get(`${staffId}__${year}`) || [];

        const beforeLeaveRow = buildLeaveLedgerRow({
          dataEnv,
          year,
          staff,
          ledgerData: existingLeaveData,
          staffYearMonthDocs,
          dutyByYmMap,
          todayVnIso,
          overrideYm: ym,
          overrideUsedDays: beforeSummary.annualLeaveDays
        });
        const afterLeaveRow = buildLeaveLedgerRow({
          dataEnv,
          year,
          staff,
          ledgerData: existingLeaveData,
          staffYearMonthDocs,
          dutyByYmMap,
          todayVnIso,
          overrideYm: ym,
          overrideUsedDays: afterSummary.annualLeaveDays
        });

        const leaveDelta = roundTwo(afterSummary.annualLeaveDays - beforeSummary.annualLeaveDays);
        if (leaveDelta > 0 && afterLeaveRow.remainingDays < 0) {
          throw Object.assign(
            new Error(`Nhân sự ${staff.name} (${staffId}) không đủ phép năm còn lại (còn ${beforeLeaveRow.remainingDays} ngày, cần thêm ${leaveDelta} ngày). Không thể tự chuyển sang K hoặc âm phép.`),
            {
              status: 409,
              code: ATTENDANCE_ERROR_CODES.INSUFFICIENT_LEAVE,
              staffId,
              remainingDays: beforeLeaveRow.remainingDays
            }
          );
        }

        const prevStoredUsedYm = roundTwo(existingLeaveData?.usedByMonth?.[ym] || 0);
        if (leaveDelta !== 0 || (leaveEntry?.exists && prevStoredUsedYm !== roundTwo(afterSummary.annualLeaveDays))) {
          const nextLeaveDoc = {
            ...existingLeaveData,
            docId: leaveDocId,
            dataEnv,
            year,
            staffId,
            staffName: staff.name,
            attendanceOffice: staff.attendanceOffice,
            leaveStartDate: afterLeaveRow.leaveStartDate,
            entitlementStatus: afterLeaveRow.entitlementStatus,
            entitledDays: afterLeaveRow.entitledDays,
            adjustments: afterLeaveRow.adjustments,
            adjustmentTotal: afterLeaveRow.adjustmentTotal,
            usedByMonth: afterLeaveRow.usedByMonth,
            usedTotal: afterLeaveRow.usedTotal,
            remainingDays: afterLeaveRow.remainingDays,
            createdAt: String(existingLeaveData.createdAt || nowIso),
            updatedAt: nowIso,
            updatedByEmail: actorEmail,
            updatedByName: actorName,
            updatedByStaffId: actorStaffId
          };
          tx.set(OPS_COLLECTIONS.LEAVE_LEDGERS, leaveDocId, nextLeaveDoc);
        }

        // Persist aggregated totals on month doc (Zero-Wipe days map kept intact)
        nextMonthDoc.actualWorkDays = afterSummary.actualWorkDays;
        nextMonthDoc.unpaidLeaveDays = afterSummary.unpaidLeaveDays;
        nextMonthDoc.holidayDays = afterSummary.holidayDays;
        nextMonthDoc.annualLeaveDays = afterSummary.annualLeaveDays;
        nextMonthDoc.paidDays = afterSummary.paidDays;
        nextMonthDoc.standardDays = afterSummary.standardDays;
        nextMonthDoc.overtimeDays = afterSummary.overtimeDays;

        tx.set(OPS_COLLECTIONS.ATTENDANCE_MONTHS, monthDocId, nextMonthDoc);
        updatedStaffSummaries.push({
          staffId,
          name: staff.name,
          attendanceOffice: staff.attendanceOffice,
          actualWorkDays: afterSummary.actualWorkDays,
          unpaidLeaveDays: afterSummary.unpaidLeaveDays,
          holidayDays: afterSummary.holidayDays,
          annualLeaveDays: afterSummary.annualLeaveDays,
          paidDays: afterSummary.paidDays,
          standardDays: afterSummary.standardDays,
          overtimeDays: afterSummary.overtimeDays,
          leaveRemainingDays: afterLeaveRow.remainingDays,
          version: nextVersion
        });
      }

      // Re-evaluate ALL matching OPEN mismatch requests strictly inside the same transaction
      const resolvedRequestIds = [];
      for (const reqInfo of matchingOpenReqDocs) {
        const reqDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_REQUESTS, reqInfo.docId);
        const freshReqEntry = snap.get(reqDocName);
        if (!freshReqEntry?.exists || !freshReqEntry.data) continue;
        const freshReq = freshReqEntry.data;
        if (String(freshReq.status || '').trim().toUpperCase() !== 'OPEN') continue;

        const pairKey = `${String(freshReq.staffId || '').trim().toUpperCase()}__${String(freshReq.targetDate || freshReq.date || '').trim()}`;
        const savedState = finalCellStateByPair.get(pairKey);
        if (!savedState) continue;

        const reqForCheck = {
          ...freshReq,
          targetDate: freshReq.targetDate || freshReq.date
        };
        const cellCodeValid = Boolean(normalizeAttendanceCode(savedState.code));
        const resolution = checkMismatchAutoResolution(reqForCheck, savedState.date, savedState.code, cellCodeValid);
        let shouldResolve = resolution.shouldResolve;
        if (shouldResolve && freshReq.expectedOvertime !== undefined && freshReq.expectedOvertime !== null && String(freshReq.expectedOvertime).trim() !== '') {
          const expOt = normalizeAttendanceOvertime(freshReq.expectedOvertime);
          const savedOt = normalizeAttendanceOvertime(savedState.overtime);
          if (!ATTENDANCE_OVERTIME_VALUES.includes(expOt) || savedOt !== expOt) {
            shouldResolve = false;
          }
        }
        if (shouldResolve) {
          tx.set(OPS_COLLECTIONS.ATTENDANCE_REQUESTS, reqInfo.docId, {
            ...freshReq,
            status: 'RESOLVED',
            resolvedAt: nowIso,
            resolvedByEmail: actorEmail,
            resolvedByName: actorName,
            resolvedByStaffId: actorStaffId,
            resolvedCode: savedState.code,
            resolvedOvertime: savedState.overtime,
            version: (Number(freshReq.version) || 0) + 1
          });
          resolvedRequestIds.push(reqInfo.docId);
        }
      }

      appendOpsAuditInTx(tx, {
        actor,
        action: 'save_daily_batch',
        entityType: 'attendance_month',
        entityId: `${dataEnv}__${ym}`,
        dataEnv,
        detail: {
          ym,
          savedCount,
          staffIds: touchedStaffIds,
          resolvedRequestIds
        }
      });

      return { savedCount, resolvedRequestIds, updatedStaffSummaries };
    }, { fetcher });

    return attJson({
      ok: true,
      dataEnv,
      ym,
      savedCount: txOut.savedCount,
      resolvedRequestIds: txOut.resolvedRequestIds,
      updatedStaffSummaries: txOut.updatedStaffSummaries
    }, 200, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const code = String(err?.code || 'ATTENDANCE_SAVE_FAILED');
    return attJson({
      ok: false,
      error: code,
      message: err?.message || 'Không thể lưu chấm công. Vui lòng thử lại.',
      ...(err?.staffId ? { staffId: err.staffId } : {}),
      ...(err?.remainingDays !== undefined ? { remainingDays: err.remainingDays } : {})
    }, status >= 400 && status < 600 ? status : 500, corsHeaders);
  }
}

async function handleSaveLeaveStartDateAction(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (isPilotPersonaReadOnly(actor) || !canAdjustAnnualLeaveStrict(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Chỉ người có quyền điều chỉnh phép năm (cột CF) mới được cập nhật ngày tính phép.'
    }, 403, corsHeaders);
  }

  const year = Number(body?.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return attJson({ ok: false, error: 'INVALID_YEAR', message: 'Năm không hợp lệ (2000–2100).' }, 400, corsHeaders);
  }
  const staffId = String(body?.staffId || '').trim().toUpperCase();
  if (!staffId) {
    return attJson({ ok: false, error: 'STAFF_ID_REQUIRED', message: 'Thiếu mã nhân viên.' }, 400, corsHeaders);
  }
  const leaveStartDate = String(body?.leaveStartDate || '').trim();
  if (!isValidIsoDate(leaveStartDate)) {
    return attJson({
      ok: false,
      error: 'INVALID_LEAVE_START_DATE',
      message: 'Ngày bắt đầu tính phép không hợp lệ (cần YYYY-MM-DD).'
    }, 400, corsHeaders);
  }

  const [staffBundle, monthsBundle, dutyByYmMap] = await Promise.all([
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadAttendanceMonthsMap(env, saToken, dataEnv, fetcher),
    loadDutySchedulesByYmMap(env, saToken, dataEnv, fetcher)
  ]);

  const staff = staffBundle.byStaffId.get(staffId);
  if (!staff || !isStaffCountedForAttendance(staff)) {
    return attJson({
      ok: false,
      error: 'STAFF_NOT_FOUND',
      message: `Không tìm thấy nhân sự tính công ${staffId}.`
    }, 404, corsHeaders);
  }

  const todayVnIso = getTodayVnIso();
  const leaveDocId = buildLeaveLedgerDocId(dataEnv, year, staffId);
  const leaveDocName = fsDocName(env, OPS_COLLECTIONS.LEAVE_LEDGERS, leaveDocId);

  try {
    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const snap = await tx.batchGet([leaveDocName]);
      const existingEntry = snap.get(leaveDocName);
      const existingData = existingEntry?.exists && existingEntry.data ? existingEntry.data : {};
      const nowIso = new Date().toISOString();

      const ledgerRow = buildLeaveLedgerRow({
        dataEnv,
        year,
        staff,
        ledgerData: { ...existingData, leaveStartDate },
        staffYearMonthDocs: monthsBundle.byStaffAndYear.get(`${staffId}__${year}`) || [],
        dutyByYmMap,
        todayVnIso
      });

      const nextDoc = {
        ...existingData,
        docId: leaveDocId,
        dataEnv,
        year,
        staffId,
        staffName: staff.name,
        attendanceOffice: staff.attendanceOffice,
        leaveStartDate: ledgerRow.leaveStartDate,
        entitlementStatus: ledgerRow.entitlementStatus,
        baseDays: ledgerRow.baseDays,
        eligibleMonths: ledgerRow.eligibleMonths,
        seniorityYears: ledgerRow.seniorityYears,
        bonusDays: ledgerRow.bonusDays,
        entitledDays: ledgerRow.entitledDays,
        adjustments: ledgerRow.adjustments,
        adjustmentTotal: ledgerRow.adjustmentTotal,
        usedByMonth: ledgerRow.usedByMonth,
        usedTotal: ledgerRow.usedTotal,
        remainingDays: ledgerRow.remainingDays,
        createdAt: String(existingData.createdAt || nowIso),
        updatedAt: nowIso,
        updatedByEmail: String(actor.email || '').trim().toLowerCase(),
        updatedByName: sanitizeOpsText(actor.name || actor.email || '', 80),
        updatedByStaffId: String(actor.staffId || '').trim().toUpperCase()
      };

      tx.set(OPS_COLLECTIONS.LEAVE_LEDGERS, leaveDocId, nextDoc);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'save_leave_start_date',
        entityType: 'leave_ledger',
        entityId: leaveDocId,
        dataEnv,
        detail: {
          year,
          staffId,
          leaveStartDate,
          entitledDays: ledgerRow.entitledDays,
          remainingDays: ledgerRow.remainingDays
        }
      });

      return { ledger: { ...ledgerRow, updatedAt: nowIso, updatedByName: nextDoc.updatedByName, updatedByEmail: nextDoc.updatedByEmail } };
    }, { fetcher });

    return attJson({ ok: true, dataEnv, year, ledger: txOut.ledger }, 200, corsHeaders);
  } catch (err) {
    return attJson({
      ok: false,
      error: String(err?.code || 'SAVE_LEAVE_START_DATE_FAILED'),
      message: err?.message || 'Không thể lưu ngày tính phép.'
    }, Number(err?.status) >= 400 && Number(err?.status) < 600 ? Number(err.status) : 500, corsHeaders);
  }
}

async function handleSaveLeaveAdjustmentAction(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (isPilotPersonaReadOnly(actor) || !canAdjustAnnualLeaveStrict(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Chỉ người có quyền điều chỉnh phép năm (cột CF) mới được thực hiện.'
    }, 403, corsHeaders);
  }

  const year = Number(body?.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return attJson({ ok: false, error: 'INVALID_YEAR', message: 'Năm không hợp lệ (2000–2100).' }, 400, corsHeaders);
  }
  const staffId = String(body?.staffId || '').trim().toUpperCase();
  if (!staffId) {
    return attJson({ ok: false, error: 'STAFF_ID_REQUIRED', message: 'Thiếu mã nhân viên.' }, 400, corsHeaders);
  }
  const rawDelta = Number(body?.delta);
  const isHalfStep = Number.isFinite(rawDelta) && rawDelta !== 0 && Math.abs(rawDelta * 2 - Math.round(rawDelta * 2)) < 1e-9;
  if (!isHalfStep) {
    return attJson({
      ok: false,
      error: 'INVALID_LEAVE_DELTA',
      message: 'Số ngày điều chỉnh phải là bội số của 0,5 ngày và khác 0 (VD: +0,5, +1, -0,5, -1).'
    }, 400, corsHeaders);
  }
  const effectiveDate = String(body?.effectiveDate || '').trim();
  if (!isValidIsoDate(effectiveDate) || !effectiveDate.startsWith(`${year}-`)) {
    return attJson({
      ok: false,
      error: 'INVALID_EFFECTIVE_DATE',
      message: `Ngày hiệu lực phải có định dạng YYYY-MM-DD và nằm trong năm ${year}.`
    }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason || '', 400);
  if (!reason) {
    return attJson({
      ok: false,
      error: 'LEAVE_ADJUSTMENT_REASON_REQUIRED',
      message: 'Vui lòng nhập lý do điều chỉnh phép năm.'
    }, 400, corsHeaders);
  }

  const [staffBundle, monthsBundle, dutyByYmMap] = await Promise.all([
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadAttendanceMonthsMap(env, saToken, dataEnv, fetcher),
    loadDutySchedulesByYmMap(env, saToken, dataEnv, fetcher)
  ]);

  const staff = staffBundle.byStaffId.get(staffId);
  if (!staff || !isStaffCountedForAttendance(staff)) {
    return attJson({
      ok: false,
      error: 'STAFF_NOT_FOUND',
      message: `Không tìm thấy nhân sự tính công ${staffId}.`
    }, 404, corsHeaders);
  }

  const todayVnIso = getTodayVnIso();
  const leaveDocId = buildLeaveLedgerDocId(dataEnv, year, staffId);
  const leaveDocName = fsDocName(env, OPS_COLLECTIONS.LEAVE_LEDGERS, leaveDocId);

  try {
    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const snap = await tx.batchGet([leaveDocName]);
      const existingEntry = snap.get(leaveDocName);
      const existingData = existingEntry?.exists && existingEntry.data ? existingEntry.data : {};
      const staffYearMonthDocs = monthsBundle.byStaffAndYear.get(`${staffId}__${year}`) || [];

      const beforeRow = buildLeaveLedgerRow({
        dataEnv,
        year,
        staff,
        ledgerData: existingData,
        staffYearMonthDocs,
        dutyByYmMap,
        todayVnIso
      });

      const nowIso = new Date().toISOString();
      const actorEmail = String(actor.email || '').trim().toLowerCase();
      const actorName = sanitizeOpsText(actor.name || actor.email || '', 80);
      const actorStaffId = String(actor.staffId || '').trim().toUpperCase();

      const adjEntry = {
        id: cleanOpsDocId(`ADJ_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, 48),
        delta: rawDelta,
        effectiveDate,
        reason,
        beforeRemaining: beforeRow.remainingDays,
        afterRemaining: roundTwo(beforeRow.remainingDays + rawDelta),
        createdAt: nowIso,
        createdByEmail: actorEmail,
        createdByName: actorName,
        createdByStaffId: actorStaffId
      };

      const nextAdjustments = [...(Array.isArray(existingData.adjustments) ? existingData.adjustments : []), adjEntry];
      const afterRow = buildLeaveLedgerRow({
        dataEnv,
        year,
        staff,
        ledgerData: { ...existingData, adjustments: nextAdjustments },
        staffYearMonthDocs,
        dutyByYmMap,
        todayVnIso
      });

      if (afterRow.remainingDays < 0) {
        throw Object.assign(
          new Error(`Điều chỉnh làm số phép còn lại bị âm (${afterRow.remainingDays} ngày). Vui lòng kiểm tra lại.`),
          { status: 400, code: ATTENDANCE_ERROR_CODES.INSUFFICIENT_LEAVE, remainingDays: afterRow.remainingDays }
        );
      }

      adjEntry.afterRemaining = afterRow.remainingDays;

      const nextDoc = {
        ...existingData,
        docId: leaveDocId,
        dataEnv,
        year,
        staffId,
        staffName: staff.name,
        attendanceOffice: staff.attendanceOffice,
        leaveStartDate: afterRow.leaveStartDate,
        entitlementStatus: afterRow.entitlementStatus,
        baseDays: afterRow.baseDays,
        eligibleMonths: afterRow.eligibleMonths,
        seniorityYears: afterRow.seniorityYears,
        bonusDays: afterRow.bonusDays,
        entitledDays: afterRow.entitledDays,
        adjustments: nextAdjustments,
        adjustmentTotal: afterRow.adjustmentTotal,
        usedByMonth: afterRow.usedByMonth,
        usedTotal: afterRow.usedTotal,
        remainingDays: afterRow.remainingDays,
        createdAt: String(existingData.createdAt || nowIso),
        updatedAt: nowIso,
        updatedByEmail: actorEmail,
        updatedByName: actorName,
        updatedByStaffId: actorStaffId
      };

      // NEVER modifies ops_attendance_months P/K docs
      tx.set(OPS_COLLECTIONS.LEAVE_LEDGERS, leaveDocId, nextDoc);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'save_leave_adjustment',
        entityType: 'leave_ledger',
        entityId: leaveDocId,
        dataEnv,
        detail: {
          year,
          staffId,
          delta: rawDelta,
          effectiveDate,
          beforeRemaining: beforeRow.remainingDays,
          afterRemaining: afterRow.remainingDays,
          reason
        }
      });

      return { ledger: { ...afterRow, updatedAt: nowIso, updatedByName: actorName, updatedByEmail: actorEmail } };
    }, { fetcher });

    return attJson({ ok: true, dataEnv, year, ledger: txOut.ledger }, 200, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return attJson({
      ok: false,
      error: String(err?.code || 'SAVE_LEAVE_ADJUSTMENT_FAILED'),
      message: err?.message || 'Không thể lưu điều chỉnh phép năm.',
      ...(err?.remainingDays !== undefined ? { remainingDays: err.remainingDays } : {})
    }, status >= 400 && status < 600 ? status : 500, corsHeaders);
  }
}

async function handleFlagMismatchAction(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (isPilotPersonaReadOnly(actor) || !canReconcileAttendanceStrict(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Chỉ người có quyền đối soát công (cột CD) mới được đánh dấu chưa khớp.'
    }, 403, corsHeaders);
  }

  const ym = String(body?.ym || '').trim();
  const date = String(body?.date || '').trim();
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (cần YYYY-MM).' }, 400, corsHeaders);
  }
  if (!isValidIsoDate(date) || !date.startsWith(`${ym}-`)) {
    return attJson({ ok: false, error: 'INVALID_DATE', message: `Ngày cần sửa "${date || '(trống)'}" không thuộc tháng ${ym}.` }, 400, corsHeaders);
  }
  const staffId = String(body?.staffId || '').trim().toUpperCase();
  if (!staffId) {
    return attJson({ ok: false, error: 'STAFF_ID_REQUIRED', message: 'Thiếu mã nhân viên.' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason || '', 400);
  if (!reason) {
    return attJson({ ok: false, error: 'MISMATCH_REASON_REQUIRED', message: 'Vui lòng nhập lý do cần chỉnh sửa.' }, 400, corsHeaders);
  }

  let expectedCode = 'VERIFY_ONLY';
  const rawExpCode = body?.expectedCode;
  if (rawExpCode !== undefined && rawExpCode !== null && String(rawExpCode).trim() !== '') {
    const trimmedExp = String(rawExpCode).trim().toUpperCase();
    if (trimmedExp === 'VERIFY_ONLY') {
      expectedCode = 'VERIFY_ONLY';
    } else {
      expectedCode = normalizeAttendanceCode(rawExpCode);
      if (!expectedCode) {
        return attJson({
          ok: false,
          error: 'INVALID_ATTENDANCE_CODE',
          message: 'Mã công đích không hợp lệ (chỉ nhận X, X/2, K, P, NL hoặc VERIFY_ONLY).'
        }, 400, corsHeaders);
      }
    }
  }

  let hasExpectedOt = false;
  let expectedOvertime = null;
  const rawExpOt = body?.expectedOvertime;
  if (rawExpOt !== undefined && rawExpOt !== null && String(rawExpOt).trim() !== '') {
    const normOt = normalizeAttendanceOvertime(rawExpOt);
    if (!ATTENDANCE_OVERTIME_VALUES.includes(normOt)) {
      return attJson({
        ok: false,
        error: 'INVALID_OVERTIME_VALUE',
        message: 'Giá trị làm thêm đích không hợp lệ (chỉ nhận 0, 0.5 hoặc 1).'
      }, 400, corsHeaders);
    }
    hasExpectedOt = true;
    expectedOvertime = normOt;
  }

  const staffBundle = await loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher);
  const targetStaff = staffBundle.byStaffId.get(staffId);
  if (!targetStaff || !isStaffCountedForAttendance(targetStaff)) {
    return attJson({
      ok: false,
      error: 'STAFF_NOT_FOUND',
      message: `Không tìm thấy nhân sự tính công ${staffId}.`
    }, 404, corsHeaders);
  }
  const markersByOffice = resolveTargetMarkersByOffice(staffBundle.allStaff);
  const targetMarker = markersByOffice[targetStaff.attendanceOffice] || null;
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);

  try {
    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const snap = await tx.batchGet([closureDocName]);
      if (isAttendanceMonthClosed(snap.get(closureDocName))) {
        throw Object.assign(
          new Error('Tháng này đã chốt công toàn công ty nên không thể tạo yêu cầu chỉnh sửa.'),
          { status: 409, code: ATTENDANCE_ERROR_CODES.MONTH_LOCKED }
        );
      }

      const nowIso = new Date().toISOString();
      const reqId = cleanOpsDocId(`REQ_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, 48);
      const docId = buildAttendanceRequestDocId(dataEnv, ym, reqId);
      const actorEmail = String(actor.email || '').trim().toLowerCase();
      const actorName = sanitizeOpsText(actor.name || actor.email || '', 80);
      const actorStaffId = String(actor.staffId || '').trim().toUpperCase();

      const requestDoc = {
        docId,
        id: docId,
        reqId,
        dataEnv,
        ym,
        staffId,
        staffName: targetStaff.name,
        attendanceOffice: targetStaff.attendanceOffice,
        date,
        targetDate: date,
        reason,
        expectedCode,
        expectedOvertime: hasExpectedOt ? expectedOvertime : null,
        status: 'OPEN',
        version: 1,
        targetMarkerStaffId: targetMarker?.staffId || '',
        targetMarkerName: targetMarker?.name || '',
        targetMarkerEmail: targetMarker?.email || '',
        createdAt: nowIso,
        createdByEmail: actorEmail,
        createdByName: actorName,
        createdByStaffId: actorStaffId
      };

      // NEVER modifies ops_attendance_months cells
      tx.set(OPS_COLLECTIONS.ATTENDANCE_REQUESTS, docId, requestDoc);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'flag_mismatch',
        entityType: 'attendance_request',
        entityId: docId,
        dataEnv,
        detail: {
          ym,
          staffId,
          date,
          expectedCode,
          expectedOvertime: hasExpectedOt ? expectedOvertime : null,
          targetMarkerEmail: requestDoc.targetMarkerEmail
        }
      });

      return { request: requestDoc };
    }, { fetcher });

    return attJson({ ok: true, dataEnv, ym, request: txOut.request }, 200, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return attJson({
      ok: false,
      error: String(err?.code || 'FLAG_MISMATCH_FAILED'),
      message: err?.message || 'Không thể đánh dấu chưa khớp.'
    }, status >= 400 && status < 600 ? status : 500, corsHeaders);
  }
}

async function handleResolveMismatchManualAction(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (isPilotPersonaReadOnly(actor) || !canReconcileAttendanceStrict(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Chỉ người có quyền đối soát công (cột CD) mới được xác nhận thủ công yêu cầu chưa khớp.'
    }, 403, corsHeaders);
  }

  const ym = String(body?.ym || '').trim();
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (cần YYYY-MM).' }, 400, corsHeaders);
  }
  const rawReqId = String(body?.reqId || '').trim();
  if (!rawReqId) {
    return attJson({ ok: false, error: 'REQ_ID_REQUIRED', message: 'Thiếu mã yêu cầu đối soát.' }, 400, corsHeaders);
  }
  const resolutionNote = sanitizeOpsText(body?.resolutionNote || '', 400);
  if (resolutionNote.length < 2) {
    return attJson({
      ok: false,
      error: 'RESOLUTION_NOTE_REQUIRED',
      message: 'Vui lòng nhập ghi chú xác nhận xử lý (tối thiểu 2 ký tự).'
    }, 400, corsHeaders);
  }

  const expectedPrefix = `${dataEnv}__${ym}__`;
  const normalizedReqId = rawReqId.startsWith(expectedPrefix)
    ? cleanOpsDocId(rawReqId.slice(expectedPrefix.length), 48)
    : cleanOpsDocId(rawReqId, 48);
  if (!normalizedReqId) {
    return attJson({ ok: false, error: 'REQ_ID_REQUIRED', message: 'Mã yêu cầu đối soát không hợp lệ.' }, 400, corsHeaders);
  }

  const docId = buildAttendanceRequestDocId(dataEnv, ym, normalizedReqId);
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);
  const reqDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_REQUESTS, docId);

  try {
    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const snap = await tx.batchGet([closureDocName, reqDocName]);
      if (isAttendanceMonthClosed(snap.get(closureDocName))) {
        throw Object.assign(
          new Error('Tháng này đã chốt công toàn công ty nên không thể xử lý yêu cầu đối soát.'),
          { status: 409, code: ATTENDANCE_ERROR_CODES.MONTH_LOCKED }
        );
      }

      const reqEntry = snap.get(reqDocName);
      if (!reqEntry?.exists || !reqEntry.data) {
        throw Object.assign(
          new Error(`Không tìm thấy yêu cầu đối soát ${normalizedReqId}.`),
          { status: 404, code: 'MISMATCH_REQUEST_NOT_FOUND' }
        );
      }

      const freshReq = reqEntry.data;
      if (!matchesDataEnv(freshReq, docId, dataEnv) || parseYmFromDoc(freshReq, docId, dataEnv) !== ym) {
        throw Object.assign(
          new Error(`Không tìm thấy yêu cầu đối soát ${normalizedReqId} trong kỳ ${ym}.`),
          { status: 404, code: 'MISMATCH_REQUEST_NOT_FOUND' }
        );
      }
      if (String(freshReq.status || '').trim().toUpperCase() !== 'OPEN') {
        throw Object.assign(
          new Error('Yêu cầu đối soát này đã được xử lý trước đó.'),
          { status: 409, code: 'MISMATCH_REQUEST_ALREADY_RESOLVED' }
        );
      }

      const nowIso = new Date().toISOString();
      const actorEmail = String(actor.email || '').trim().toLowerCase();
      const actorName = sanitizeOpsText(actor.name || actor.email || '', 80);
      const actorStaffId = String(actor.staffId || '').trim().toUpperCase();
      const nextHistory = [
        ...(Array.isArray(freshReq.history) ? freshReq.history : []),
        {
          at: nowIso,
          action: 'resolve_mismatch_manual',
          fromStatus: 'OPEN',
          toStatus: 'RESOLVED',
          resolutionNote,
          byEmail: actorEmail,
          byName: actorName,
          byStaffId: actorStaffId
        }
      ];

      const nextReqDoc = {
        ...freshReq,
        status: 'RESOLVED',
        resolvedByManual: true,
        resolutionNote,
        resolvedAt: nowIso,
        resolvedByEmail: actorEmail,
        resolvedByName: actorName,
        resolvedByStaffId: actorStaffId,
        history: nextHistory,
        version: (Number(freshReq.version) || 0) + 1
      };

      tx.set(OPS_COLLECTIONS.ATTENDANCE_REQUESTS, docId, nextReqDoc);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'resolve_mismatch_manual',
        entityType: 'attendance_request',
        entityId: docId,
        dataEnv,
        detail: {
          ym,
          reqId: freshReq.reqId || normalizedReqId,
          staffId: freshReq.staffId || '',
          date: freshReq.date || freshReq.targetDate || '',
          expectedCode: freshReq.expectedCode || '',
          resolutionNote
        }
      });

      return { request: nextReqDoc };
    }, { fetcher });

    return attJson({ ok: true, dataEnv, ym, request: txOut.request }, 200, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return attJson({
      ok: false,
      error: String(err?.code || 'RESOLVE_MISMATCH_MANUAL_FAILED'),
      message: err?.message || 'Không thể xác nhận thủ công yêu cầu đối soát.'
    }, status >= 400 && status < 600 ? status : 500, corsHeaders);
  }
}

async function handleCloseCompanyAttendanceAction(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (isPilotPersonaReadOnly(actor) || !canCloseAttendanceStrict(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Chỉ người có quyền chốt công toàn công ty (cột CE) mới được thực hiện.'
    }, 403, corsHeaders);
  }

  const ym = String(body?.ym || '').trim();
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (cần YYYY-MM).' }, 400, corsHeaders);
  }
  const year = Number(ym.slice(0, 4));
  const todayVnIso = getTodayVnIso();
  const eligibility = checkPeriodCloseEligibility(ym, todayVnIso, dataEnv, {
    allowEarlyPilotClose: dataEnv === 'pilot' && body?.allowEarlyPilotClose !== false
  });
  if (!eligibility.eligible) {
    const message = eligibility.reason === 'FUTURE_PERIOD_NOT_ALLOWED'
      ? `Không thể chốt công cho kỳ tương lai ${ym}.`
      : `Chưa hết kỳ chấm công ${ym} (chỉ được chốt Live từ ngày ${eligibility.lastDayIso} trở đi).`;
    return attJson({
      ok: false,
      error: eligibility.reason || 'PERIOD_NOT_ENDED',
      message,
      eligibility
    }, 400, corsHeaders);
  }

  const [staffBundle, monthsBundle, monthRequests, dutyByYmMap, payrollRuleDocs] = await Promise.all([
    loadDeduplicatedStaffProfiles(env, saToken, dataEnv, fetcher),
    loadAttendanceMonthsMap(env, saToken, dataEnv, fetcher),
    loadAttendanceRequestsForYm(env, saToken, dataEnv, ym, fetcher),
    loadDutySchedulesByYmMap(env, saToken, dataEnv, fetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.PAYROLL_RULES, { pageSize: 250, maxDocs: 1000 }, fetcher)
      .catch((err) => {
        throw toAttendanceReadError(err, 'quy tắc bảng lương');
      })
  ]);

  const existingPayrollRulesById = {};
  for (const d of payrollRuleDocs) {
    const raw = d?.data || {};
    const docId = extractDocId(d);
    if (!matchesDataEnv(raw, docId, dataEnv)) continue;
    const sid = String(raw.staffId || docId.split('__').pop() || '').trim().toUpperCase();
    if (sid) existingPayrollRulesById[sid] = raw;
  }

  const countedStaff = staffBundle.countedStaff;
  const openRequestsPreload = monthRequests.filter((r) => r.status === 'OPEN');

  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const dutyDocId = buildDutyScheduleDocId(dataEnv, ym);
  const payrollRunId = `${dataEnv}__${ym}`;
  const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);
  const dutyDocName = fsDocName(env, OPS_COLLECTIONS.DUTY_SCHEDULES, dutyDocId);
  const payrollRunDocName = fsDocName(env, OPS_COLLECTIONS.PAYROLL_RUNS, payrollRunId);
  const monthDocNames = countedStaff.map((s) => fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_MONTHS, buildAttendanceMonthDocId(dataEnv, ym, s.staffId)));
  const leaveDocNames = countedStaff.map((s) => fsDocName(env, OPS_COLLECTIONS.LEAVE_LEDGERS, buildLeaveLedgerDocId(dataEnv, year, s.staffId)));
  const openReqDocNames = openRequestsPreload.map((r) => fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_REQUESTS, r.docId));

  try {
    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const snap = await tx.batchGet([
        closureDocName,
        dutyDocName,
        payrollRunDocName,
        ...monthDocNames,
        ...leaveDocNames,
        ...openReqDocNames
      ]);

      if (isAttendanceMonthClosed(snap.get(closureDocName))) {
        throw Object.assign(
          new Error('Tháng này đã chốt công toàn công ty trước đó (khóa vĩnh viễn).'),
          { status: 409, code: ATTENDANCE_ERROR_CODES.ALREADY_CLOSED }
        );
      }

      const dutyEntry = snap.get(dutyDocName);
      if (!dutyEntry?.exists || !dutyEntry.data) {
        throw Object.assign(
          new Error('Chưa lưu Lịch trực tháng này nên không thể chốt công toàn công ty.'),
          { status: 409, code: ATTENDANCE_ERROR_CODES.DUTY_SCHEDULE_MISSING }
        );
      }

      if (countedStaff.length === 0) {
        throw Object.assign(
          new Error('Chưa có nhân sự tính công nào đang hoạt động để chốt công.'),
          { status: 409, code: ATTENDANCE_ERROR_CODES.UNRESOLVED_MISMATCH }
        );
      }

      const freshOpenRequests = [];
      for (const reqInfo of openRequestsPreload) {
        const reqEntry = snap.get(fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_REQUESTS, reqInfo.docId));
        if (reqEntry?.exists && reqEntry.data && String(reqEntry.data.status || '').trim().toUpperCase() === 'OPEN') {
          freshOpenRequests.push({
            ...reqEntry.data,
            docId: reqInfo.docId,
            staffId: String(reqEntry.data.staffId || '').trim().toUpperCase(),
            status: 'OPEN'
          });
        }
      }

      const dutyNorm = normalizeDutyScheduleInput(ym, dutyEntry.data);
      const dutyWithVersion = { ...dutyEntry.data, ...dutyNorm, version: Number(dutyEntry.data?.version) || 0 };
      const staffSummaries = [];
      const reconciliationRows = [];

      for (const staff of countedStaff) {
        const mDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_MONTHS, buildAttendanceMonthDocId(dataEnv, ym, staff.staffId));
        const mEntry = snap.get(mDocName);
        const summary = computeStaffMonthSummary({
          ym,
          staff,
          dutySchedule: dutyNorm,
          monthDoc: mEntry?.exists ? mEntry.data : null,
          todayVnIso
        });
        const lDocName = fsDocName(env, OPS_COLLECTIONS.LEAVE_LEDGERS, buildLeaveLedgerDocId(dataEnv, year, staff.staffId));
        const lEntry = snap.get(lDocName);
        const leaveBalance = buildLeaveLedgerRow({
          dataEnv,
          year,
          staff,
          ledgerData: lEntry?.exists ? lEntry.data : null,
          staffYearMonthDocs: monthsBundle.byStaffAndYear.get(`${staff.staffId}__${year}`) || [],
          dutyByYmMap,
          todayVnIso,
          overrideYm: ym,
          overrideUsedDays: summary.annualLeaveDays
        });
        const recRow = evaluateStaffReconciliationRow({
          summary,
          leaveBalance,
          openRequests: freshOpenRequests,
          dutyScheduleExists: true
        });
        staffSummaries.push(summary);
        reconciliationRows.push(recRow);
      }

      const unmatchedCount = reconciliationRows.filter((r) => r.status !== 'KHOP').length;
      if (unmatchedCount > 0 || freshOpenRequests.length > 0) {
        throw Object.assign(
          new Error(`Còn ${unmatchedCount} nhân sự chưa khớp (${freshOpenRequests.length} yêu cầu đang mở), chưa thể chốt công toàn công ty.`),
          {
            status: 409,
            code: ATTENDANCE_ERROR_CODES.UNRESOLVED_MISMATCH,
            unmatchedCount,
            openRequestCount: freshOpenRequests.length
          }
        );
      }

      const closedAt = new Date().toISOString();
      const closure = buildCompanyAttendanceClosureSnapshot({
        ym,
        dataEnv,
        actor,
        dutySchedule: dutyWithVersion,
        staffSummaries,
        reconciliationRows,
        closedAt
      });
      closure.isEarlyPilotClose = Boolean(eligibility.isEarlyPilotClose);

      tx.set(OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId, closure);

      // Idempotent draft payroll skeleton linked to locked attendance closure (never overwrite existing run!)
      let payrollRunCreated = false;
      const existingPayrollRun = snap.get(payrollRunDocName);
      if (!existingPayrollRun?.exists) {
        const draftRun = buildDraftPayrollRunSkeletonFromClosure({
          closure,
          existingPayrollRulesById
        });
        tx.set(OPS_COLLECTIONS.PAYROLL_RUNS, payrollRunId, draftRun);
        payrollRunCreated = true;
      }

      appendOpsAuditInTx(tx, {
        actor,
        action: 'close_company_attendance',
        entityType: 'attendance_closure',
        entityId: closureDocId,
        dataEnv,
        detail: {
          ym,
          totalCountedStaff: closure.totalCountedStaff,
          countByOffice: closure.countByOffice,
          isEarlyPilotClose: closure.isEarlyPilotClose,
          payrollRunId,
          payrollRunCreated
        }
      });

      return { closure, payrollRunId, payrollRunCreated };
    }, { fetcher });

    return attJson({
      ok: true,
      dataEnv,
      ym,
      closure: txOut.closure,
      payrollRunId: txOut.payrollRunId,
      payrollRunCreated: txOut.payrollRunCreated,
      navigateTo: {
        route: 'finance',
        section: 'commissions',
        subTab: 'payroll',
        payrollTab: 'bang-luong',
        ym
      }
    }, 200, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return attJson({
      ok: false,
      error: String(err?.code || 'CLOSE_ATTENDANCE_FAILED'),
      message: err?.message || 'Không thể chốt công toàn công ty.',
      ...(err?.unmatchedCount !== undefined ? { unmatchedCount: err.unmatchedCount } : {}),
      ...(err?.openRequestCount !== undefined ? { openRequestCount: err.openRequestCount } : {})
    }, status >= 400 && status < 600 ? status : 500, corsHeaders);
  }
}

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
    const ctx = await resolveAuthenticatedAttendanceContext(request, env, fetcher, corsHeaders);
    if (!ctx.ok) return ctx.response;

    const url = new URL(request.url);
    const action = String(url.searchParams.get('action') || 'bootstrap').trim().toLowerCase();
    const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();
    const fullCtx = { ...ctx, env, fetcher };

    if (action === 'bootstrap') {
      return await handleBootstrapAction(fullCtx, ym, corsHeaders);
    }
    if (action === 'duty_schedule') {
      return await handleDutyScheduleGetAction(fullCtx, ym, corsHeaders);
    }
    if (action === 'daily') {
      return await handleDailyGetAction(fullCtx, url, corsHeaders);
    }
    if (action === 'monthly') {
      return await handleMonthlyGetAction(fullCtx, url, corsHeaders);
    }
    if (action === 'my_attendance') {
      return await handleMyAttendanceGetAction(fullCtx, url, corsHeaders);
    }
    if (action === 'leave_ledger') {
      return await handleLeaveLedgerGetAction(fullCtx, url, corsHeaders);
    }
    if (action === 'reconcile') {
      return await handleReconcileGetAction(fullCtx, url, corsHeaders);
    }
    if (action === 'export_monthly') {
      return await handleExportMonthlyGetAction(fullCtx, url, corsHeaders);
    }
    return attJson({
      ok: false,
      error: 'UNKNOWN_ATTENDANCE_ACTION',
      message: `Không hỗ trợ hành động GET "${action}".`
    }, 400, corsHeaders);
  } catch (err) {
    return attJson({
      ok: false,
      error: err?.code || 'ATTENDANCE_INTERNAL_ERROR',
      message: err?.message || 'Lỗi xử lý yêu cầu Chấm công & Lịch trực.'
    }, Number(err?.status) >= 400 && Number(err?.status) < 600 ? Number(err.status) : 500, corsHeaders);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context || {};
  const fetcher = context?.fetcher || fetch;
  const origin = request?.headers?.get('Origin') || '';
  const corsHeaders = buildCorsHeaders(origin);

  try {
    const ctx = await resolveAuthenticatedAttendanceContext(request, env, fetcher, corsHeaders);
    if (!ctx.ok) return ctx.response;

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return attJson({
        ok: false,
        error: 'INVALID_JSON',
        message: 'Nội dung yêu cầu không phải JSON hợp lệ.'
      }, 400, corsHeaders);
    }

    const action = String(body.action || '').trim().toLowerCase();
    const fullCtx = { ...ctx, env, fetcher };

    // Permanent lock 7B: ALWAYS reject reopen/unlock even for isSuperAdmin / Founder
    if (action === 'reopen_attendance' || action === 'unlock_attendance') {
      return attJson({
        ok: false,
        error: ATTENDANCE_ERROR_CODES.PERMANENTLY_LOCKED,
        message: 'Kỳ chấm công sau khi chốt toàn công ty đã KHÓA VĨNH VIỄN, không thể mở lại kể cả Founder.'
      }, 403, corsHeaders);
    }

    if (action === 'bootstrap') {
      const ym = String(body.ym || '').trim() || getDefaultYearMonth();
      return await handleBootstrapAction(fullCtx, ym, corsHeaders);
    }
    if (action === 'duty_schedule') {
      const ym = String(body.ym || '').trim() || getDefaultYearMonth();
      return await handleDutyScheduleGetAction(fullCtx, ym, corsHeaders);
    }
    if (action === 'save_duty_schedule') {
      return await handleSaveDutyScheduleAction(fullCtx, body, corsHeaders);
    }
    if (action === 'save_daily_batch') {
      return await handleSaveDailyBatchAction(fullCtx, body, corsHeaders);
    }
    if (action === 'save_leave_start_date') {
      return await handleSaveLeaveStartDateAction(fullCtx, body, corsHeaders);
    }
    if (action === 'save_leave_adjustment') {
      return await handleSaveLeaveAdjustmentAction(fullCtx, body, corsHeaders);
    }
    if (action === 'flag_mismatch') {
      return await handleFlagMismatchAction(fullCtx, body, corsHeaders);
    }
    if (action === 'resolve_mismatch_manual') {
      return await handleResolveMismatchManualAction(fullCtx, body, corsHeaders);
    }
    if (action === 'close_company_attendance') {
      return await handleCloseCompanyAttendanceAction(fullCtx, body, corsHeaders);
    }

    return attJson({
      ok: false,
      error: 'UNKNOWN_ATTENDANCE_ACTION',
      message: `Không hỗ trợ hành động POST "${action}".`
    }, 400, corsHeaders);
  } catch (err) {
    return attJson({
      ok: false,
      error: err?.code || 'ATTENDANCE_INTERNAL_ERROR',
      message: err?.message || 'Lỗi xử lý yêu cầu Chấm công & Lịch trực.'
    }, Number(err?.status) >= 400 && Number(err?.status) < 600 ? Number(err.status) : 500, corsHeaders);
  }
}
