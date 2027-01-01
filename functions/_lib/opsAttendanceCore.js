/**
 * Times Travel CTV v6.11.92 (Thẻ 37 — Wave 0 Core)
 * Pure zero-dependency ES module for Attendance, Duty Schedule, Standard Workdays (Day-Set AN),
 * Office Normalization & Non-Bypassable RBAC Checks (shared by Cloudflare Workers & Node tests).
 *
 * INVARIANTS:
 * - Zero external dependencies, zero side effects, zero Unicode emoji.
 * - Strict Non-Bypassable RBAC: NEVER checks `actor.isSuperAdmin` for BS/CB/CC/CD/CE/CF/CI/CJ/CK.
 * - Day-Set model guarantees a holiday falling on an on-duty Saturday counts as 1 workday (never 2).
 */

export const ATTENDANCE_OFFICES = Object.freeze(['VPHN', 'VPPT', 'VPĐN']);

export const ATTENDANCE_OFFICE_LABELS = Object.freeze({
  VPHN: 'Hà Nội',
  VPPT: 'Phú Thọ',
  'VPĐN': 'Đà Nẵng',
  HQ: 'Trụ sở',
  NONE: 'Không chấm công'
});

export const ATTENDANCE_OFFICE_CODE_MAP = Object.freeze({
  VPHN: 'VPHN',
  HN: 'VPHN',
  HANOI: 'VPHN',
  VPHANOI: 'VPHN',
  VPPT: 'VPPT',
  PT: 'VPPT',
  PHUTHO: 'VPPT',
  VPPHUTHO: 'VPPT',
  VIETTRI: 'VPPT',
  VPDN: 'VPĐN',
  DN: 'VPĐN',
  DANANG: 'VPĐN',
  VPDANANG: 'VPĐN',
  HQ: 'NONE',
  HO: 'NONE',
  HEADOFFICE: 'NONE',
  TRUSO: 'NONE',
  KHONGCHAMCONG: 'NONE',
  KHONG: 'NONE',
  NONE: 'NONE'
});

export const ATTENDANCE_VIEW_SCOPES = Object.freeze(['none', 'own', 'branch', 'all']);

export const ATTENDANCE_CODES = Object.freeze(['X', 'X/2', 'K', 'P', 'NL']);

export const ATTENDANCE_OVERTIME_VALUES = Object.freeze([0, 0.5, 1]);

export const COMPANY_EVENT_TYPES = Object.freeze([
  'HOLIDAY',
  'COMP_OFF_PAID',
  'COMPANY_SWAP_OFF',
  'MAKEUP_WORK'
]);

export const ATTENDANCE_ERROR_CODES = Object.freeze({
  FORBIDDEN: 'ATTENDANCE_FORBIDDEN',
  DUTY_WRITE_FORBIDDEN: 'DUTY_SCHEDULE_WRITE_FORBIDDEN',
  MONTH_LOCKED: 'ATTENDANCE_MONTH_LOCKED',
  STALE_VERSION: 'DUTY_SCHEDULE_STALE_VERSION',
  SCHEDULE_CHANGED: 'DUTY_SCHEDULE_CHANGED_RELOAD_REQUIRED',
  ALREADY_CLOSED: 'ATTENDANCE_ALREADY_CLOSED',
  UNRESOLVED_MISMATCH: 'UNRESOLVED_MISMATCH_REQUESTS',
  INSUFFICIENT_LEAVE: 'INSUFFICIENT_ANNUAL_LEAVE',
  LIVE_PAUSED: 'ATTENDANCE_LIVE_PAUSED'
});

export const ATTENDANCE_TAB_SPECS = Object.freeze([
  Object.freeze({ key: 'my_attendance', label: 'Công của tôi' }),
  Object.freeze({ key: 'daily', label: 'Chấm công ngày' }),
  Object.freeze({ key: 'monthly', label: 'Bảng công tháng' }),
  Object.freeze({ key: 'duty', label: 'Lịch trực' }),
  Object.freeze({ key: 'leave', label: 'Phép năm' }),
  Object.freeze({ key: 'reconcile', label: 'Đối soát & chốt công' })
]);

function foldAsciiToken(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function foldCompactUpper(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function cleanText(raw, maxLen = 160) {
  const s = String(raw ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function cleanDocSegment(raw, maxLen = 64) {
  return String(raw ?? '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, maxLen);
}

export function normalizeAttendanceViewScope(raw) {
  const f = foldAsciiToken(raw);
  if (!f) return 'none';
  if (f === 'all' || f === 'all branches' || f.includes('toan cong ty') || f.includes('toan bo') || f.includes('tat ca')) {
    return 'all';
  }
  if (f === 'branch' || f === 'office' || f.includes('vp minh') || f.includes('van phong') || f.includes('chi nhanh')) {
    return 'branch';
  }
  if (f === 'own' || f === 'self' || f.includes('ca nhan')) {
    return 'own';
  }
  if (f === 'none' || f.includes('khong')) {
    return 'none';
  }
  return 'none';
}

export function normalizeAttendanceOfficeCode(raw) {
  const compact = foldCompactUpper(raw);
  if (!compact) return 'NONE';
  if (ATTENDANCE_OFFICE_CODE_MAP[compact]) return ATTENDANCE_OFFICE_CODE_MAP[compact];
  if (compact.includes('HANOI')) return 'VPHN';
  if (compact.includes('PHUTHO') || compact.includes('VIETTRI')) return 'VPPT';
  if (compact.includes('DANANG')) return 'VPĐN';
  if (compact.includes('KHONG') || compact.includes('TRUSO')) return 'NONE';
  return 'NONE';
}

export function normalizeAttendanceMarkOfficeCode(raw) {
  const code = normalizeAttendanceOfficeCode(raw);
  return ATTENDANCE_OFFICES.includes(code) ? code : '';
}

export function normalizeCostCenterOfficeCode(raw) {
  const code = normalizeAttendanceOfficeCode(raw);
  if (ATTENDANCE_OFFICES.includes(code)) return code;
  return 'HQ';
}

export function isValidYearMonth(ym) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym || '').trim());
}

export function isValidIsoDate(iso) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(String(iso || '').trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function normalizeAttendanceCode(raw) {
  const s = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (s === 'X') return 'X';
  if (s === 'X/2' || s === 'X2' || s === '0.5' || s === '0,5') return 'X/2';
  if (s === 'K') return 'K';
  if (s === 'P') return 'P';
  if (s === 'NL') return 'NL';
  return '';
}

export function isValidAttendanceCode(raw) {
  const norm = normalizeAttendanceCode(raw);
  return Boolean(norm && ATTENDANCE_CODES.includes(norm));
}

export function normalizeAttendanceOvertime(raw) {
  if (raw === null || raw === undefined || raw === '') return 0;
  const s = String(raw).trim().replace(',', '.');
  const n = Number(s);
  if (n === 0) return 0;
  if (n === 0.5) return 0.5;
  if (n === 1) return 1;
  return NaN;
}

export function isValidAttendanceOvertime(raw) {
  const n = normalizeAttendanceOvertime(raw);
  return ATTENDANCE_OVERTIME_VALUES.includes(n);
}

export function validateAttendanceCellEntry(entry = {}, { requireOvertimeReason = false } = {}) {
  const src = entry && typeof entry === 'object' ? entry : {};
  const rawCode = src.code !== undefined ? src.code : src.attendanceCode;
  const hasCode = rawCode !== undefined && rawCode !== null && String(rawCode).trim() !== '';
  const code = hasCode ? normalizeAttendanceCode(rawCode) : '';
  if (hasCode && !code) {
    return {
      ok: false,
      error: 'INVALID_ATTENDANCE_CODE',
      code: '',
      overtime: 0,
      overtimeReason: ''
    };
  }
  const overtime = normalizeAttendanceOvertime(src.overtime ?? src.ot ?? 0);
  if (!ATTENDANCE_OVERTIME_VALUES.includes(overtime)) {
    return {
      ok: false,
      error: 'INVALID_OVERTIME_VALUE',
      code,
      overtime: 0,
      overtimeReason: ''
    };
  }
  const overtimeReason = cleanText(src.overtimeReason ?? src.otReason ?? '', 240);
  if (requireOvertimeReason && overtime > 0 && !overtimeReason) {
    return {
      ok: false,
      error: 'OVERTIME_REASON_REQUIRED',
      code,
      overtime,
      overtimeReason: ''
    };
  }
  return {
    ok: true,
    error: '',
    code,
    overtime,
    overtimeReason
  };
}

export function buildDutyScheduleDocId(dataEnv, ym) {
  const env = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanYm = isValidYearMonth(ym) ? String(ym).trim() : cleanDocSegment(ym, 16);
  return `${env}__${cleanYm}`;
}

export function buildAttendanceMonthDocId(dataEnv, ym, staffId) {
  const env = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanYm = isValidYearMonth(ym) ? String(ym).trim() : cleanDocSegment(ym, 16);
  const cleanStaff = cleanDocSegment(String(staffId || '').trim().toUpperCase(), 24);
  return `${env}__${cleanYm}__${cleanStaff}`;
}

export function buildAttendanceClosureDocId(dataEnv, ym) {
  const env = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanYm = isValidYearMonth(ym) ? String(ym).trim() : cleanDocSegment(ym, 16);
  return `${env}__${cleanYm}`;
}

export function buildLeaveLedgerDocId(dataEnv, year, staffId) {
  const env = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanYear = String(Math.floor(Number(year) || 0) || cleanDocSegment(year, 8));
  const cleanStaff = cleanDocSegment(String(staffId || '').trim().toUpperCase(), 24);
  return `${env}__${cleanYear}__${cleanStaff}`;
}

export function buildAttendanceRequestDocId(dataEnv, ym, reqId) {
  const env = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanYm = isValidYearMonth(ym) ? String(ym).trim() : cleanDocSegment(ym, 16);
  const cleanReq = cleanDocSegment(reqId, 48);
  return `${env}__${cleanYm}__${cleanReq}`;
}

export function listDaysInMonth(ym) {
  const s = String(ym || '').trim();
  if (!isValidYearMonth(s)) return [];
  const [yStr, mStr] = s.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const daysCount = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const out = [];
  for (let d = 1; d <= daysCount; d += 1) {
    out.push(`${yStr}-${mStr}-${String(d).padStart(2, '0')}`);
  }
  return out;
}

export function listSaturdaysInMonth(ym) {
  const days = listDaysInMonth(ym);
  const out = [];
  for (const iso of days) {
    const [y, m, d] = iso.split('-').map(Number);
    if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 6) {
      out.push(iso);
    }
  }
  return out;
}

function normalizeOfficeListForDuty(rawOffices) {
  const list = Array.isArray(rawOffices) ? rawOffices : [];
  const set = new Set();
  for (const item of list) {
    const code = normalizeAttendanceOfficeCode(item);
    if (ATTENDANCE_OFFICES.includes(code)) set.add(code);
  }
  return ATTENDANCE_OFFICES.filter((code) => set.has(code));
}

export function normalizeDutyScheduleInput(ym, payload = {}) {
  const cleanYm = String(ym || '').trim();
  if (!isValidYearMonth(cleanYm)) {
    return {
      ok: false,
      error: 'INVALID_YM',
      ym: cleanYm,
      saturdays: [],
      saturdaysByDate: {},
      companyEvents: [],
      note: ''
    };
  }
  const src = payload && typeof payload === 'object' ? payload : {};
  const monthSaturdays = listSaturdaysInMonth(cleanYm);
  const validSatSet = new Set(monthSaturdays);
  const saturdaysByDate = {};
  for (const satDate of monthSaturdays) {
    saturdaysByDate[satDate] = [];
  }

  const rawSats = src.saturdays !== undefined ? src.saturdays : src.saturdaysByDate;
  if (Array.isArray(rawSats)) {
    for (const item of rawSats) {
      if (!item || typeof item !== 'object') continue;
      const date = String(item.date || '').trim();
      if (!validSatSet.has(date)) continue;
      saturdaysByDate[date] = normalizeOfficeListForDuty(item.offices ?? item.officeCodes ?? []);
    }
  } else if (rawSats && typeof rawSats === 'object') {
    for (const [dateKey, officesVal] of Object.entries(rawSats)) {
      const date = String(dateKey || '').trim();
      if (!validSatSet.has(date)) continue;
      saturdaysByDate[date] = normalizeOfficeListForDuty(officesVal);
    }
  }

  const saturdays = monthSaturdays.map((date) => ({
    date,
    offices: saturdaysByDate[date]
  }));

  const rawEvents = Array.isArray(src.companyEvents) ? src.companyEvents : [];
  const seenEventKeys = new Set();
  const companyEvents = [];
  for (const ev of rawEvents) {
    if (!ev || typeof ev !== 'object') continue;
    const date = String(ev.date || '').trim();
    const type = String(ev.type || '').trim().toUpperCase();
    if (!isValidIsoDate(date) || !date.startsWith(`${cleanYm}-`)) continue;
    if (!COMPANY_EVENT_TYPES.includes(type)) continue;
    const dedupKey = `${date}::${type}`;
    if (seenEventKeys.has(dedupKey)) continue;
    seenEventKeys.add(dedupKey);
    companyEvents.push({
      date,
      type,
      label: cleanText(ev.label ?? ev.note ?? '', 120)
    });
  }
  companyEvents.sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));

  return {
    ok: true,
    error: '',
    ym: cleanYm,
    saturdays,
    saturdaysByDate,
    companyEvents,
    note: cleanText(src.note ?? '', 300)
  };
}

/**
 * Day-Set Model (debate_r2_A Câu 3):
 * Each calendar date `d` for `officeCode` resolves to exactly ONE status:
 *   1) COMPANY_SWAP_OFF -> OFF_DAY (stdCredit: 0, defaultCode: 'OFF')
 *   2) HOLIDAY or COMP_OFF_PAID ->
 *        - if Mon..Fri OR on-duty Saturday for `officeCode` -> HOLIDAY_PAID_STD (stdCredit: 1, defaultCode: 'NL')
 *        - else (Sunday or off-duty Saturday) -> OFF_DAY (stdCredit: 0, defaultCode: 'OFF')
 *   3) Mon..Fri OR on-duty Saturday for `officeCode` OR MAKEUP_WORK -> WORKDAY_STD (stdCredit: 1, defaultCode: 'X')
 *   4) Otherwise -> OFF_DAY (stdCredit: 0, defaultCode: 'OFF')
 */
export function computeOfficeDaySetForMonth(ym, dutySchedule, officeCode) {
  const cleanYm = String(ym || '').trim();
  const office = normalizeAttendanceOfficeCode(officeCode);
  if (!isValidYearMonth(cleanYm) || !ATTENDANCE_OFFICES.includes(office)) return {};

  const norm = normalizeDutyScheduleInput(cleanYm, dutySchedule || {});
  if (!norm.ok) return {};

  const onDutySatSet = new Set();
  for (const sat of norm.saturdays) {
    if (sat.offices.includes(office)) onDutySatSet.add(sat.date);
  }

  const eventsByDate = new Map();
  for (const ev of norm.companyEvents) {
    if (!eventsByDate.has(ev.date)) eventsByDate.set(ev.date, []);
    eventsByDate.get(ev.date).push(ev);
  }

  const daySet = {};
  for (const iso of listDaysInMonth(cleanYm)) {
    const [y, m, d] = iso.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const isWeekday = dow >= 1 && dow <= 5;
    const isSaturday = dow === 6;
    const isOnDutySat = isSaturday && onDutySatSet.has(iso);

    const dayEvents = eventsByDate.get(iso) || [];
    const swapOffEv = dayEvents.find((e) => e.type === 'COMPANY_SWAP_OFF');
    const holidayEv = dayEvents.find((e) => e.type === 'HOLIDAY')
      || dayEvents.find((e) => e.type === 'COMP_OFF_PAID');
    const makeupEv = dayEvents.find((e) => e.type === 'MAKEUP_WORK');

    if (swapOffEv) {
      daySet[iso] = {
        kind: 'OFF_DAY',
        stdCredit: 0,
        defaultCode: 'OFF',
        eventType: 'COMPANY_SWAP_OFF',
        eventLabel: swapOffEv.label || 'Nghỉ chung toàn công ty',
        isOnDutySaturday: false
      };
    } else if (holidayEv) {
      if (isWeekday || isOnDutySat) {
        daySet[iso] = {
          kind: 'HOLIDAY_PAID_STD',
          stdCredit: 1,
          defaultCode: 'NL',
          eventType: holidayEv.type,
          eventLabel: holidayEv.label || (holidayEv.type === 'COMP_OFF_PAID' ? 'Nghỉ bù lễ hưởng lương' : 'Nghỉ lễ'),
          isOnDutySaturday: isOnDutySat
        };
      } else {
        daySet[iso] = {
          kind: 'OFF_DAY',
          stdCredit: 0,
          defaultCode: 'OFF',
          eventType: holidayEv.type,
          eventLabel: holidayEv.label || '',
          isOnDutySaturday: false
        };
      }
    } else if (isWeekday || isOnDutySat || makeupEv) {
      daySet[iso] = {
        kind: 'WORKDAY_STD',
        stdCredit: 1,
        defaultCode: 'X',
        eventType: makeupEv ? 'MAKEUP_WORK' : '',
        eventLabel: makeupEv ? (makeupEv.label || 'Ngày làm bù') : '',
        isOnDutySaturday: isOnDutySat
      };
    } else {
      daySet[iso] = {
        kind: 'OFF_DAY',
        stdCredit: 0,
        defaultCode: 'OFF',
        eventType: '',
        eventLabel: '',
        isOnDutySaturday: false
      };
    }
  }
  return daySet;
}

export function computeStandardWorkdaysByOffice(ym, dutySchedule) {
  const result = {};
  for (const office of ATTENDANCE_OFFICES) {
    const daySet = computeOfficeDaySetForMonth(ym, dutySchedule, office);
    let standardDays = 0;
    let workdays = 0;
    let holidays = 0;
    let saturdays = 0;
    let makeupDays = 0;
    let swapOffDays = 0;

    for (const info of Object.values(daySet)) {
      standardDays += info.stdCredit;
      if (info.kind === 'WORKDAY_STD') workdays += 1;
      if (info.kind === 'HOLIDAY_PAID_STD') holidays += 1;
      if (info.isOnDutySaturday && info.stdCredit === 1) saturdays += 1;
      if (info.eventType === 'MAKEUP_WORK' && info.stdCredit === 1) makeupDays += 1;
      if (info.eventType === 'COMPANY_SWAP_OFF') swapOffDays += 1;
    }

    result[office] = {
      standardDays,
      workdays,
      holidays,
      saturdays,
      makeupDays,
      swapOffDays
    };
  }
  return result;
}

/* ============================================================================
 * Strict Non-Bypassable RBAC Helpers
 * RULE: NEVER consult `actor.isSuperAdmin` for BS / CB / CC / CD / CE / CF / CH / CI / CJ / CK / CL.
 * ============================================================================ */

function isActorInactiveStrict(actor) {
  if (!actor || typeof actor !== 'object') return true;
  if (actor.active === false || actor.departed === true || actor.isDeleted === true || actor.loginLocked === true) {
    return true;
  }
  const st = foldAsciiToken(actor.status || actor.trangThai || '');
  if (st && ['inactive', 'departed', 'resigned', 'locked', 'deleted', 'disabled', 'nghi viec', 'da nghi', 'tam nghi', 'paused'].includes(st)) {
    return true;
  }
  return false;
}

function isActorWriteBlockedStrict(actor) {
  if (isActorInactiveStrict(actor)) return true;
  if (actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true) return true;
  return false;
}

function isTaxAccountantBlockedFromAttendance(actor) {
  if (!actor || typeof actor !== 'object') return true;
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  return Boolean(
    staffId === 'NV006'
    || subrole === 'accountant_tax'
    || persona === 'accountant_tax'
    || actor.isTaxAccountant === true
  );
}

function readStrictBoolFlag(actor, propKey, permColKey = '', aliasKey = '') {
  if (!actor || typeof actor !== 'object') return false;
  if (actor[propKey] === false) return false;
  if (actor[propKey] === true) return true;
  if (aliasKey) {
    if (actor[aliasKey] === false) return false;
    if (actor[aliasKey] === true) return true;
  }
  const p = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : null;
  if (!p) return false;
  if (p[propKey] === false || (permColKey && p[permColKey] === false) || (aliasKey && p[aliasKey] === false)) {
    return false;
  }
  return Boolean(
    p[propKey] === true
    || (permColKey && p[permColKey] === true)
    || (aliasKey && p[aliasKey] === true)
  );
}

export function canAccessAttendanceModuleStrict(actor) {
  if (isActorInactiveStrict(actor)) return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'ctv') return false;
  if (isTaxAccountantBlockedFromAttendance(actor)) return false;

  const scope = normalizeAttendanceViewScope(
    actor.attendanceViewScope ?? actor.permissions?.attendanceViewScope ?? actor.permissions?.col_CA
  );
  const canViewDuty = readStrictBoolFlag(actor, 'canViewDutySchedule', 'col_BB');
  const canManageDuty = readStrictBoolFlag(actor, 'canManageDutySchedule', 'col_BS');
  const canMark = readStrictBoolFlag(actor, 'canMarkAttendance', 'col_CB');
  const canReconcile = readStrictBoolFlag(actor, 'canReconcileAttendance', 'col_CD');
  const canClose = readStrictBoolFlag(actor, 'canCloseCompanyAttendance', 'col_CE');
  const canAdjustLeave = readStrictBoolFlag(actor, 'canAdjustAnnualLeave', 'col_CF');

  return Boolean(
    canViewDuty
    || canManageDuty
    || scope !== 'none'
    || canMark
    || canReconcile
    || canClose
    || canAdjustLeave
  );
}

export function canEditDutyScheduleStrict(actor) {
  if (isActorWriteBlockedStrict(actor)) return false;
  return readStrictBoolFlag(actor, 'canManageDutySchedule', 'col_BS');
}

export function canMarkOfficeAttendanceStrict(actor, targetOfficeCode) {
  if (isActorWriteBlockedStrict(actor)) return false;
  const target = normalizeAttendanceOfficeCode(targetOfficeCode);
  if (!ATTENDANCE_OFFICES.includes(target)) return false;
  if (!readStrictBoolFlag(actor, 'canMarkAttendance', 'col_CB')) return false;
  const markOffice = normalizeAttendanceMarkOfficeCode(
    actor.attendanceMarkOffice ?? actor.permissions?.attendanceMarkOffice ?? actor.permissions?.col_CC
  );
  return Boolean(markOffice && markOffice === target);
}

export function canReconcileAttendanceStrict(actor) {
  if (isActorWriteBlockedStrict(actor)) return false;
  return readStrictBoolFlag(actor, 'canReconcileAttendance', 'col_CD');
}

export function canCloseAttendanceStrict(actor) {
  if (isActorWriteBlockedStrict(actor)) return false;
  return readStrictBoolFlag(actor, 'canCloseCompanyAttendance', 'col_CE');
}

export function canAdjustAnnualLeaveStrict(actor) {
  if (isActorWriteBlockedStrict(actor)) return false;
  return readStrictBoolFlag(actor, 'canAdjustAnnualLeave', 'col_CF');
}

export function canViewCompanyPayrollStrict(actor) {
  if (isActorInactiveStrict(actor)) return false;
  return readStrictBoolFlag(actor, 'canViewCompanyPayroll', 'col_CH');
}

export function canManagePayrollRulesStrict(actor) {
  if (isActorWriteBlockedStrict(actor)) return false;
  return readStrictBoolFlag(actor, 'canManagePayrollRules', 'col_CI');
}

export function canDraftPayrollStrict(actor) {
  if (isActorWriteBlockedStrict(actor)) return false;
  return readStrictBoolFlag(actor, 'canDraftPayroll', 'col_CJ');
}

export function canClosePayrollStrict(actor) {
  if (isActorWriteBlockedStrict(actor)) return false;
  return readStrictBoolFlag(actor, 'canClosePayroll', 'col_CK');
}

export function canViewPersonalPayslipStrict(actor) {
  if (isActorInactiveStrict(actor)) return false;
  return readStrictBoolFlag(actor, 'canViewPersonalPayslip', 'col_CL', 'canViewOwnPayslip');
}

export const canViewOwnPayslipStrict = canViewPersonalPayslipStrict;

/**
 * Resolves the exact attendance tab bar for each role (chốt 12:33-12:36):
 * - Lan Anh (NV005: CA='all', CD/CE/CF=true, CG='NONE', BB=true) -> ['daily', 'monthly', 'duty', 'leave', 'reconcile'] (5 tabs)
 * - Phụ trách VP / QL / Phương Linh (CA='branch'|'all', CG in VPHN/VPPT/VPĐN, BB=true) -> ['my_attendance', 'daily', 'monthly', 'duty'] (4 tabs)
 * - Founder / CEO (CA='all', CG='NONE', BB=true) -> ['daily', 'monthly', 'duty'] (3 tabs)
 * - NV thường có CG (CA='own', CG in VPHN/VPPT/VPĐN, BB=true) -> ['my_attendance', 'duty'] (2 tabs)
 * - Trụ sở không tính công (CG='NONE', BB=true, CA='none'|'own') -> ['duty'] (1 tab)
 * - NV006 Kế toán thuế -> [] (0 tabs, hidden from DOM)
 */
export function resolveAttendanceTabsForActor(actor) {
  if (!canAccessAttendanceModuleStrict(actor)) return [];

  const scope = normalizeAttendanceViewScope(
    actor.attendanceViewScope ?? actor.permissions?.attendanceViewScope ?? actor.permissions?.col_CA
  );
  const officeCg = normalizeAttendanceOfficeCode(
    actor.attendanceOffice ?? actor.permissions?.attendanceOffice ?? actor.permissions?.col_CG
  );
  const hasCountedOffice = ATTENDANCE_OFFICES.includes(officeCg);
  const canViewDuty = readStrictBoolFlag(actor, 'canViewDutySchedule', 'col_BB')
    || readStrictBoolFlag(actor, 'canManageDutySchedule', 'col_BS');
  const canMark = readStrictBoolFlag(actor, 'canMarkAttendance', 'col_CB');
  const canReconcile = readStrictBoolFlag(actor, 'canReconcileAttendance', 'col_CD');
  const canClose = readStrictBoolFlag(actor, 'canCloseCompanyAttendance', 'col_CE');
  const canAdjustLeave = readStrictBoolFlag(actor, 'canAdjustAnnualLeave', 'col_CF');

  const tabs = [];
  if (hasCountedOffice && scope !== 'none') {
    tabs.push('my_attendance');
  }
  const canViewTeamAttendance = scope === 'branch' || scope === 'all' || canMark || canReconcile || canClose;
  if (canViewTeamAttendance) {
    tabs.push('daily', 'monthly');
  }
  if (canViewDuty) {
    tabs.push('duty');
  }
  if (canAdjustLeave || canReconcile || canClose) {
    tabs.push('leave');
  }
  if (canReconcile || canClose) {
    tabs.push('reconcile');
  }
  return tabs;
}
