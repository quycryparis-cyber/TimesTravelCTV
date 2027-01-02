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
  PERMANENTLY_LOCKED: 'ATTENDANCE_PERMANENTLY_LOCKED',
  STALE_VERSION: 'DUTY_SCHEDULE_STALE_VERSION',
  SCHEDULE_CHANGED: 'DUTY_SCHEDULE_CHANGED_RELOAD_REQUIRED',
  DUTY_SCHEDULE_MISSING: 'DUTY_SCHEDULE_MISSING',
  ALREADY_CLOSED: 'ATTENDANCE_ALREADY_CLOSED',
  UNRESOLVED_MISMATCH: 'UNRESOLVED_MISMATCH_REQUESTS',
  INSUFFICIENT_LEAVE: 'INSUFFICIENT_ANNUAL_LEAVE',
  FUTURE_DATE_NOT_ALLOWED: 'FUTURE_DATE_NOT_ALLOWED',
  OFF_DAY_NOT_EDITABLE: 'OFF_DAY_NOT_EDITABLE',
  OVERTIME_REASON_REQUIRED: 'OVERTIME_REASON_REQUIRED',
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
 * Fixed statutory solar holidays that apply by default unless overridden by an explicit companyEvent
 * on the same date (e.g. MAKEUP_WORK / COMPANY_SWAP_OFF / custom HOLIDAY label).
 * Prevents 01/01 (Tết Dương lịch) from ever defaulting to 'X' (full workday) when not yet entered.
 */
export function getDefaultStatutoryHolidaysForMonth(ym) {
  const cleanYm = String(ym || '').trim();
  if (!isValidYearMonth(cleanYm)) return [];
  const [yStr, mStr] = cleanYm.split('-');
  if (mStr === '01') {
    return [{
      date: `${yStr}-01-01`,
      type: 'HOLIDAY',
      label: 'Tết Dương lịch',
      isDefaultHoliday: true
    }];
  }
  return [];
}

/**
 * Day-Set Model (debate_r2_A Câu 3):
 * Each calendar date `d` for `officeCode` resolves to exactly ONE status:
 *   1) COMPANY_SWAP_OFF -> OFF_DAY (stdCredit: 0, defaultCode: 'OFF')
 *   2) HOLIDAY or COMP_OFF_PAID (explicit or statutory default 01/01) ->
 *        - if Mon..Fri OR on-duty Saturday for `officeCode` -> HOLIDAY_PAID_STD (stdCredit: 1, defaultCode: 'NL')
 *        - else (Sunday or off-duty Saturday) -> OFF_DAY (stdCredit: 0, defaultCode: 'OFF')
 *   3) Mon..Fri OR on-duty Saturday for `officeCode` OR MAKEUP_WORK -> WORKDAY_STD (stdCredit: 1, defaultCode: 'X')
 *   4) Otherwise -> OFF_DAY (stdCredit: 0, defaultCode: 'OFF')
 */
export function computeOfficeDaySetForMonth(ym, dutySchedule, officeCode) {
  const cleanYm = String(ym || '').trim();
  const office = normalizeAttendanceOfficeCode(officeCode);
  if (!isValidYearMonth(cleanYm) || !ATTENDANCE_OFFICES.includes(office)) return {};

  const isUnpublishedDuty = Boolean(
    dutySchedule
    && typeof dutySchedule === 'object'
    && (dutySchedule.published === false || dutySchedule.exists === false)
  );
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
  for (const defHol of getDefaultStatutoryHolidaysForMonth(cleanYm)) {
    if (!eventsByDate.has(defHol.date)) {
      eventsByDate.set(defHol.date, [defHol]);
    }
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
        isOnDutySaturday: false,
        isUnpublishedDuty: false
      };
    } else if (holidayEv) {
      if (isWeekday || isOnDutySat) {
        daySet[iso] = {
          kind: 'HOLIDAY_PAID_STD',
          stdCredit: 1,
          defaultCode: 'NL',
          eventType: holidayEv.type,
          eventLabel: holidayEv.label || (holidayEv.type === 'COMP_OFF_PAID' ? 'Nghỉ bù lễ hưởng lương' : 'Nghỉ lễ'),
          isOnDutySaturday: isOnDutySat,
          isUnpublishedDuty: false
        };
      } else {
        daySet[iso] = {
          kind: 'OFF_DAY',
          stdCredit: 0,
          defaultCode: 'OFF',
          eventType: holidayEv.type,
          eventLabel: holidayEv.label || '',
          isOnDutySaturday: false,
          isUnpublishedDuty: false
        };
      }
    } else if (isWeekday || isOnDutySat || makeupEv) {
      daySet[iso] = {
        kind: 'WORKDAY_STD',
        stdCredit: 1,
        defaultCode: 'X',
        eventType: makeupEv ? 'MAKEUP_WORK' : '',
        eventLabel: makeupEv ? (makeupEv.label || 'Ngày làm bù') : '',
        isOnDutySaturday: isOnDutySat,
        isUnpublishedDuty: false
      };
    } else {
      const satUnpublished = isSaturday && isUnpublishedDuty;
      daySet[iso] = {
        kind: 'OFF_DAY',
        stdCredit: 0,
        defaultCode: 'OFF',
        eventType: '',
        eventLabel: satUnpublished ? 'Chưa công bố' : '',
        isOnDutySaturday: false,
        isUnpublishedDuty: satUnpublished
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

/* ============================================================================
 * Batch 2 (KT37.01 & KT37.03): Daily/Monthly Grid, Overtime 0.5/1,
 * Calendar-Year Annual Leave Ledger (Q3=A), Reconciliation, Permanent Lock 7B
 * & CSV/Excel Export (Pure Zero-Dependency Helpers)
 * ============================================================================ */

export const DOW_LABELS_VI = Object.freeze(['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']);

export function getDaysInMonthMeta(ym) {
  const days = listDaysInMonth(ym);
  return days.map((iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return {
      date: iso,
      day: d,
      dayPadded: String(d).padStart(2, '0'),
      dow,
      dowLabel: DOW_LABELS_VI[dow] || ''
    };
  });
}

export function isStaffProfileActiveStrict(staff) {
  if (!staff || typeof staff !== 'object') return false;
  if (staff.active === false || staff.departed === true || staff.isDeleted === true) return false;
  const st = foldAsciiToken(staff.status || staff.trangThai || 'dang lam');
  if (!st) return true;
  if (['inactive', 'departed', 'resigned', 'locked', 'deleted', 'disabled', 'nghi viec', 'da nghi', 'tam nghi', 'paused'].includes(st)) {
    return false;
  }
  return true;
}

export function isStaffCountedForAttendance(staff) {
  if (!isStaffProfileActiveStrict(staff)) return false;
  const cg = normalizeAttendanceOfficeCode(
    staff.attendanceOffice ?? staff.permissions?.attendanceOffice ?? staff.permissions?.col_CG
  );
  return ATTENDANCE_OFFICES.includes(cg);
}

export function isStaffEligibleOnDate(staff, isoDate) {
  if (!isStaffCountedForAttendance(staff)) return false;
  if (!isValidIsoDate(isoDate)) return false;
  const hireDate = String(staff.hireDate || staff.startDate || staff.joinDate || '').trim();
  if (hireDate && isValidIsoDate(hireDate) && isoDate < hireDate) return false;
  const departDate = String(staff.departDate || staff.endDate || staff.resignDate || '').trim();
  if (departDate && isValidIsoDate(departDate) && isoDate > departDate) return false;
  return true;
}

export function isFutureVnDate(isoDate, todayVnIso) {
  if (!isValidIsoDate(isoDate) || !isValidIsoDate(todayVnIso)) return false;
  return isoDate > todayVnIso;
}

export function getStaffDisplayOfficeLabel(officeCode) {
  const norm = normalizeAttendanceOfficeCode(officeCode);
  return ATTENDANCE_OFFICE_LABELS[norm] || String(officeCode || '');
}

/**
 * Resolves the effective state of a single (staff, date) cell.
 * Invariants:
 *  - Scheduled OFF_DAY cannot hold K/P/X (returns status='OFF_DAY', code='OFF', credits=0).
 *  - Future dates NEVER auto-fill X (only NL holiday marker is shown if company holiday).
 *  - Invalid/legacy override codes (N, P/2, 1/2) are flagged in `invalidCode` — NEVER auto-converted.
 *  - Overtime (0 | 0.5 | 1) is strictly decoupled from regular attendance codes and paid days E/F.
 */
export function resolveDayCellEffective({
  isoDate,
  daySetEntry,
  overrideEntry = null,
  todayVnIso = '',
  staffEligible = true
} = {}) {
  const ov = overrideEntry && typeof overrideEntry === 'object' ? overrideEntry : null;
  const rawOt = ov && (ov.overtime !== undefined ? ov.overtime : ov.ot);
  const parsedOt = rawOt === undefined || rawOt === null || rawOt === '' ? 0 : normalizeAttendanceOvertime(rawOt);
  const validOt = ATTENDANCE_OVERTIME_VALUES.includes(parsedOt) ? parsedOt : 0;
  const invalidOt = !ATTENDANCE_OVERTIME_VALUES.includes(parsedOt) ? String(rawOt) : '';
  const overtimeReason = cleanText(ov?.overtimeReason ?? ov?.otReason ?? '', 240);
  const note = cleanText(ov?.note ?? '', 240);
  const updatedAt = String(ov?.updatedAt || '');
  const updatedByName = cleanText(ov?.updatedByName || '', 80);
  const updatedByEmail = String(ov?.updatedByEmail || '').trim().toLowerCase();

  const ds = daySetEntry && typeof daySetEntry === 'object'
    ? daySetEntry
    : { kind: 'OFF_DAY', stdCredit: 0, defaultCode: 'OFF', eventType: '', eventLabel: '', isOnDutySaturday: false };

  const base = {
    date: isoDate,
    kind: ds.kind,
    eventType: ds.eventType || '',
    eventLabel: ds.eventLabel || '',
    isOnDutySaturday: Boolean(ds.isOnDutySaturday),
    isUnpublishedDuty: Boolean(ds.isUnpublishedDuty),
    stdCredit: ds.stdCredit || 0,
    code: '',
    source: 'inactive',
    isFuture: Boolean(todayVnIso && isFutureVnDate(isoDate, todayVnIso)),
    editable: false,
    creditWork: 0,
    creditUnpaid: 0,
    creditHoliday: 0,
    creditLeave: 0,
    creditPaid: 0,
    overtime: validOt,
    overtimeReason,
    invalidCode: '',
    invalidOt,
    note,
    updatedAt,
    updatedByName,
    updatedByEmail
  };

  if (!staffEligible) {
    return { ...base, stdCredit: 0, code: '', source: 'inactive', editable: false, overtime: 0 };
  }

  if (ds.kind === 'OFF_DAY') {
    const hasRawCode = ov && ov.code !== undefined && ov.code !== null && String(ov.code).trim() !== '' && String(ov.code).trim().toUpperCase() !== 'OFF';
    return {
      ...base,
      code: 'OFF',
      source: 'off',
      editable: false,
      invalidCode: hasRawCode ? String(ov.code).trim() : '',
      overtime: base.isFuture ? 0 : validOt
    };
  }

  // Raw code check
  const rawCode = ov && (ov.code !== undefined ? ov.code : ov.attendanceCode);
  const hasRawCode = rawCode !== undefined && rawCode !== null && String(rawCode).trim() !== '';
  const normCode = hasRawCode ? normalizeAttendanceCode(rawCode) : '';

  if (hasRawCode && !normCode) {
    return {
      ...base,
      code: String(rawCode).trim(),
      source: 'override',
      editable: !base.isFuture,
      invalidCode: String(rawCode).trim()
    };
  }

  if (base.isFuture) {
    // NEVER auto-fill X on future dates! Holidays show NL badge without accruing realized work.
    if (ds.kind === 'HOLIDAY_PAID_STD') {
      return {
        ...base,
        code: 'NL',
        source: 'future',
        editable: false,
        creditWork: 0,
        creditHoliday: 0,
        creditPaid: 0,
        overtime: 0
      };
    }
    return {
      ...base,
      code: '',
      source: 'future',
      editable: false,
      creditWork: 0,
      creditPaid: 0,
      overtime: 0
    };
  }

  // Past or Today (eligible workday or paid holiday)
  const effectiveCode = normCode || (ds.kind === 'HOLIDAY_PAID_STD' ? 'NL' : 'X');
  const source = normCode ? 'override' : 'default';
  const editable = true;

  if (effectiveCode === 'X') {
    return { ...base, code: 'X', source, editable, creditWork: 1, creditPaid: 1 };
  }
  if (effectiveCode === 'X/2') {
    return { ...base, code: 'X/2', source, editable, creditWork: 0.5, creditPaid: 0.5 };
  }
  if (effectiveCode === 'K') {
    return { ...base, code: 'K', source, editable, creditUnpaid: 1, creditPaid: 0 };
  }
  if (effectiveCode === 'P') {
    return { ...base, code: 'P', source, editable, creditLeave: 1, creditPaid: 1 };
  }
  if (effectiveCode === 'NL') {
    return { ...base, code: 'NL', source, editable, creditHoliday: 1, creditPaid: 1 };
  }
  return { ...base, code: effectiveCode, source, editable, invalidCode: effectiveCode };
}

export function roundHalfStep(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export function computeStaffMonthSummary({
  ym,
  staff,
  dutySchedule,
  monthDoc = null,
  todayVnIso = ''
} = {}) {
  const cleanYm = String(ym || '').trim();
  const officeCode = normalizeAttendanceOfficeCode(
    staff?.attendanceOffice ?? staff?.permissions?.attendanceOffice ?? staff?.permissions?.col_CG
  );
  const costCenterOffice = normalizeCostCenterOfficeCode(
    staff?.costCenterOffice ?? staff?.branchCode ?? 'HQ'
  );
  const daySet = ATTENDANCE_OFFICES.includes(officeCode)
    ? computeOfficeDaySetForMonth(cleanYm, dutySchedule || {}, officeCode)
    : {};
  const daysMeta = getDaysInMonthMeta(cleanYm);
  const overrides = monthDoc && monthDoc.days && typeof monthDoc.days === 'object' ? monthDoc.days : {};

  // Check duplicate/malformed date keys inside raw doc (e.g., whitespace variants)
  const seenNormalizedDates = new Set();
  const duplicateDates = [];
  for (const k of Object.keys(overrides)) {
    const cleanKey = String(k || '').trim();
    if (seenNormalizedDates.has(cleanKey)) duplicateDates.push(cleanKey);
    seenNormalizedDates.add(cleanKey);
  }

  const cells = [];
  const invalidCodes = [];
  const invalidOtEntries = [];
  let actualWorkDays = 0;
  let unpaidLeaveDays = 0;
  let holidayDays = 0;
  let annualLeaveDays = 0;
  let paidDays = 0;
  let standardDays = 0;
  let overtimeDays = 0;

  for (const dm of daysMeta) {
    const eligible = isStaffEligibleOnDate(staff, dm.date);
    const cell = resolveDayCellEffective({
      isoDate: dm.date,
      daySetEntry: daySet[dm.date],
      overrideEntry: overrides[dm.date] || null,
      todayVnIso,
      staffEligible: eligible
    });
    cells.push({
      ...cell,
      day: dm.day,
      dayPadded: dm.dayPadded,
      dow: dm.dow,
      dowLabel: dm.dowLabel
    });

    if (eligible) {
      standardDays += cell.stdCredit;
      actualWorkDays += cell.creditWork;
      unpaidLeaveDays += cell.creditUnpaid;
      holidayDays += cell.creditHoliday;
      annualLeaveDays += cell.creditLeave;
      paidDays += cell.creditPaid;
      overtimeDays += cell.overtime;
    }
    if (cell.invalidCode) {
      invalidCodes.push({ date: dm.date, code: cell.invalidCode });
    }
    if (cell.invalidOt) {
      invalidOtEntries.push({ date: dm.date, value: cell.invalidOt });
    }
  }

  const actualRounded = roundHalfStep(actualWorkDays);
  const holidayRounded = roundHalfStep(holidayDays);
  const leaveRounded = roundHalfStep(annualLeaveDays);
  const unpaidRounded = roundHalfStep(unpaidLeaveDays);
  const paidRounded = roundHalfStep(actualRounded + holidayRounded + leaveRounded);
  const stdRounded = roundHalfStep(standardDays);
  const otRounded = roundHalfStep(overtimeDays);

  const errorReasons = [];
  if (invalidCodes.length) {
    errorReasons.push(`Mã công không hợp lệ: ${invalidCodes.map((i) => `${i.date.slice(8, 10)}/${i.date.slice(5, 7)}="${i.code}"`).join(', ')}`);
  }
  if (invalidOtEntries.length) {
    errorReasons.push(`Giá trị làm thêm không hợp lệ: ${invalidOtEntries.map((i) => `${i.date.slice(8, 10)}/${i.date.slice(5, 7)}="${i.value}"`).join(', ')}`);
  }
  if (duplicateDates.length) {
    errorReasons.push(`Trùng dữ liệu ngày: ${duplicateDates.join(', ')}`);
  }

  return {
    ym: cleanYm,
    staffId: String(staff?.staffId || '').trim().toUpperCase(),
    name: cleanText(staff?.name || staff?.fullName || staff?.email || '', 100),
    email: String(staff?.email || '').trim().toLowerCase(),
    role: cleanText(staff?.roleLabel || staff?.position || staff?.staffRole || '', 80),
    department: cleanText(staff?.department || '', 80),
    sheetOrder: Number(staff?.sheetOrder) || 999,
    attendanceOffice: officeCode,
    attendanceOfficeLabel: getStaffDisplayOfficeLabel(officeCode),
    costCenterOffice,
    costCenterOfficeLabel: getStaffDisplayOfficeLabel(costCenterOffice),
    cells,
    daysByDate: Object.fromEntries(cells.map((c) => [c.date, c])),
    actualWorkDays: actualRounded,
    unpaidLeaveDays: unpaidRounded,
    holidayDays: holidayRounded,
    annualLeaveDays: leaveRounded,
    paidDays: paidRounded,
    standardDays: stdRounded,
    overtimeDays: otRounded,
    version: Number(monthDoc?.version) || 0,
    updatedAt: String(monthDoc?.updatedAt || ''),
    updatedByName: cleanText(monthDoc?.updatedByName || '', 80),
    invalidCodes,
    invalidOtEntries,
    duplicateDates,
    errorReasons
  };
}

/**
 * Calendar-Year Annual Leave Entitlement (Điều 113-114 BLLĐ + Q3=A):
 * - Calendar year: 01/01..31/12; zero auto-carry from previous year.
 * - Full year / started before year-01-01: 12 days (+1 per full 5 years worked by year-12-31).
 * - Started during `year` (under 12 months): each month with >= 15 calendar days worked from startDate = 1 round day.
 * - Missing/invalid startDate returns status='NEEDS_START_DATE' (never silently fakes 12 or 0).
 */
export function computeCalendarYearLeaveEntitlement({
  year,
  leaveStartDate,
  annualPolicyDays = 12,
  seniorityBonus = true
} = {}) {
  const y = Math.floor(Number(year) || 0);
  if (y < 2000 || y > 2100) {
    return { status: 'INVALID_YEAR', year: y, leaveStartDate: '', entitledDays: 0, baseDays: 0, eligibleMonths: 0, seniorityYears: 0, bonusDays: 0 };
  }
  const cleanStart = String(leaveStartDate || '').trim();
  if (!cleanStart || !isValidIsoDate(cleanStart)) {
    return { status: 'NEEDS_START_DATE', year: y, leaveStartDate: '', entitledDays: 0, baseDays: 0, eligibleMonths: 0, seniorityYears: 0, bonusDays: 0 };
  }
  const [sy, sm, sd] = cleanStart.split('-').map(Number);
  const yearStart = `${y}-01-01`;
  const yearEnd = `${y}-12-31`;

  if (cleanStart > yearEnd) {
    return { status: 'NOT_STARTED', year: y, leaveStartDate: cleanStart, entitledDays: 0, baseDays: 0, eligibleMonths: 0, seniorityYears: 0, bonusDays: 0 };
  }

  let eligibleMonths = 0;
  let baseDays = 0;
  if (cleanStart <= yearStart) {
    eligibleMonths = 12;
    baseDays = Math.max(0, Math.floor(Number(annualPolicyDays) || 12));
  } else {
    // Started during `y`: count calendar days in each month from startDate through month end
    for (let m = sm; m <= 12; m += 1) {
      const daysInMo = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const workedDays = m === sm ? (daysInMo - sd + 1) : daysInMo;
      if (workedDays >= 15) {
        eligibleMonths += 1;
      }
    }
    baseDays = eligibleMonths;
  }

  // Seniority bonus (Điều 114): +1 day per full 5 years worked as of Dec 31 of `year`
  let seniorityYears = 0;
  if (cleanStart < yearEnd) {
    let diff = y - sy;
    if (sm > 12 || (sm === 12 && sd > 31)) diff -= 1;
    // Exact anniversary check against Dec 31 (started on or before Dec 31, so full years = y - sy)
    if (sm === 12 && sd === 31) seniorityYears = Math.max(0, y - sy);
    else seniorityYears = Math.max(0, diff);
  }
  const bonusDays = seniorityBonus ? Math.floor(seniorityYears / 5) : 0;
  const entitledDays = baseDays + bonusDays;

  return {
    status: 'OK',
    year: y,
    leaveStartDate: cleanStart,
    entitledDays,
    baseDays,
    eligibleMonths,
    seniorityYears,
    bonusDays
  };
}

export function computeLeaveBalance({
  entitledDays = 0,
  adjustments = [],
  usedByMonth = {}
} = {}) {
  const ent = Number(entitledDays) || 0;
  const adjList = Array.isArray(adjustments) ? adjustments : [];
  let adjustmentTotal = 0;
  for (const a of adjList) {
    const d = Number(a?.delta ?? a?.days ?? 0);
    if (Number.isFinite(d)) adjustmentTotal += d;
  }
  adjustmentTotal = Math.round(adjustmentTotal * 100) / 100;

  const cleanUsedByMonth = {};
  let usedTotal = 0;
  if (usedByMonth && typeof usedByMonth === 'object') {
    for (const [k, v] of Object.entries(usedByMonth)) {
      const num = Number(v) || 0;
      if (num > 0) {
        cleanUsedByMonth[k] = num;
        usedTotal += num;
      }
    }
  }
  usedTotal = Math.round(usedTotal * 100) / 100;
  const remainingDays = Math.round((ent + adjustmentTotal - usedTotal) * 100) / 100;

  return {
    entitledDays: ent,
    adjustmentTotal,
    usedTotal,
    remainingDays,
    usedByMonth: cleanUsedByMonth
  };
}

/**
 * Checks whether saving a single cell resolves a manual OPEN mismatch request.
 * Invariants (KT37.04 #10):
 *  - Must match EXACT staffId + date.
 *  - Saving a different date, re-saving old X, or saving K when P is expected MUST return false.
 */
export function doesCellSaveResolveMismatchRequest(req, { staffId, date, code, overtime } = {}) {
  if (!req || req.status !== 'OPEN') return false;
  const reqStaff = String(req.staffId || '').trim().toUpperCase();
  const reqDate = String(req.date || '').trim();
  const savedStaff = String(staffId || '').trim().toUpperCase();
  const savedDate = String(date || '').trim();
  if (!reqStaff || !reqDate || reqStaff !== savedStaff || reqDate !== savedDate) return false;

  const hasExpectedCode = req.expectedCode !== undefined && req.expectedCode !== null && String(req.expectedCode).trim() !== '';
  const hasExpectedOt = req.expectedOvertime !== undefined && req.expectedOvertime !== null && String(req.expectedOvertime).trim() !== '';

  // P1-1 fix (KT37.03 / KT37.04 #10): unspecified target requests NEVER auto-resolve silently on unrelated/re-saved cells.
  if (!hasExpectedCode && !hasExpectedOt) return false;

  const normSavedOt = normalizeAttendanceOvertime(overtime);
  if (!ATTENDANCE_OVERTIME_VALUES.includes(normSavedOt)) return false;

  // P1-2 fix: allow empty `code` for OFF_DAY OT-only saves when only `expectedOvertime` is targeted.
  const hasSavedCode = code !== undefined && code !== null && String(code).trim() !== '';
  const normSavedCode = hasSavedCode ? normalizeAttendanceCode(code) : '';
  if (hasExpectedCode) {
    const expCode = normalizeAttendanceCode(req.expectedCode);
    if (!expCode || !normSavedCode || normSavedCode !== expCode) return false;
  } else if (hasSavedCode && !normSavedCode) {
    return false;
  }

  if (hasExpectedOt) {
    const expOt = normalizeAttendanceOvertime(req.expectedOvertime);
    if (!ATTENDANCE_OVERTIME_VALUES.includes(expOt) || normSavedOt !== expOt) return false;
  }

  return true;
}

export function evaluateStaffReconciliationRow({
  summary,
  leaveBalance = null,
  openRequests = [],
  dutyScheduleExists = true
} = {}) {
  const autoErrors = Array.isArray(summary?.errorReasons) ? [...summary.errorReasons] : [];
  if (!summary?.staffId) {
    autoErrors.push('Thiếu mã nhân viên hợp lệ');
  }
  if (!ATTENDANCE_OFFICES.includes(normalizeAttendanceOfficeCode(summary?.attendanceOffice))) {
    autoErrors.push('VP tính công không hợp lệ');
  }
  if (leaveBalance && typeof leaveBalance.remainingDays === 'number' && leaveBalance.remainingDays < 0) {
    autoErrors.push(`Vượt số phép năm còn lại (${leaveBalance.remainingDays} ngày)`);
  }
  if (!dutyScheduleExists) {
    autoErrors.push('Chưa lưu Lịch trực tháng này');
  }

  const staffOpenReqs = (Array.isArray(openRequests) ? openRequests : [])
    .filter((r) => r && r.status === 'OPEN' && String(r.staffId || '').trim().toUpperCase() === summary?.staffId);

  const isUnmatched = autoErrors.length > 0 || staffOpenReqs.length > 0;
  return {
    staffId: summary?.staffId || '',
    name: summary?.name || '',
    attendanceOffice: summary?.attendanceOffice || '',
    attendanceOfficeLabel: summary?.attendanceOfficeLabel || '',
    costCenterOffice: summary?.costCenterOffice || 'HQ',
    actualWorkDays: summary?.actualWorkDays ?? 0,
    unpaidLeaveDays: summary?.unpaidLeaveDays ?? 0,
    holidayDays: summary?.holidayDays ?? 0,
    annualLeaveDays: summary?.annualLeaveDays ?? 0,
    overtimeDays: summary?.overtimeDays ?? 0,
    paidDays: summary?.paidDays ?? 0,
    standardDays: summary?.standardDays ?? 0,
    leaveRemainingDays: leaveBalance ? leaveBalance.remainingDays : null,
    status: isUnmatched ? 'CHUA_KHOP' : 'KHOP',
    autoErrors,
    openRequests: staffOpenReqs
  };
}

export function buildCompanyAttendanceClosureSnapshot({
  ym,
  dataEnv,
  actor,
  dutySchedule,
  staffSummaries = [],
  reconciliationRows = [],
  closedAt = new Date().toISOString()
} = {}) {
  const unmatched = (Array.isArray(reconciliationRows) ? reconciliationRows : []).filter((r) => r.status !== 'KHOP');
  if (unmatched.length > 0) {
    throw Object.assign(
      new Error(`Còn ${unmatched.length} nhân sự chưa khớp, chưa thể chốt công toàn công ty.`),
      { status: 409, code: ATTENDANCE_ERROR_CODES.UNRESOLVED_MISMATCH, unmatchedCount: unmatched.length }
    );
  }

  const seenIds = new Set();
  const staffSnapshotsById = {};
  const staffSnapshots = [];
  const countByOffice = { VPHN: 0, VPPT: 0, 'VPĐN': 0 };

  for (const s of Array.isArray(staffSummaries) ? staffSummaries : []) {
    const sid = String(s?.staffId || '').trim().toUpperCase();
    if (!sid || seenIds.has(sid)) continue;
    seenIds.add(sid);
    if (ATTENDANCE_OFFICES.includes(s.attendanceOffice)) {
      countByOffice[s.attendanceOffice] += 1;
    }
    const snapItem = {
      staffId: sid,
      name: s.name,
      role: s.role || '',
      department: s.department || '',
      sheetOrder: s.sheetOrder ?? 999,
      attendanceOffice: s.attendanceOffice,
      costCenterOffice: s.costCenterOffice || 'HQ',
      actualWorkDays: s.actualWorkDays,
      unpaidLeaveDays: s.unpaidLeaveDays,
      holidayDays: s.holidayDays,
      annualLeaveDays: s.annualLeaveDays,
      paidDays: s.paidDays, // T11 col E
      standardDays: s.standardDays, // T11 col F
      overtimeDays: s.overtimeDays, // Separated OT (0.5 / 1)
      daysSnapshot: Object.fromEntries(
        (s.cells || []).map((c) => [c.date, { code: c.code, overtime: c.overtime || 0, overtimeReason: c.overtimeReason || '' }])
      )
    };
    staffSnapshotsById[sid] = snapItem;
    staffSnapshots.push(snapItem);
  }
  staffSnapshots.sort((a, b) => (a.sheetOrder - b.sheetOrder) || a.staffId.localeCompare(b.staffId));

  const standardWorkdaysByOffice = computeStandardWorkdaysByOffice(ym, dutySchedule || {});
  const docId = buildAttendanceClosureDocId(dataEnv, ym);

  return {
    docId,
    dataEnv,
    ym,
    status: 'CLOSED_PERMANENT',
    closed: true,
    locked: true,
    permanentNoUnlock: true,
    version: 1,
    totalCountedStaff: staffSnapshots.length,
    countByOffice,
    standardWorkdaysByOffice,
    dutyScheduleVersion: Number(dutySchedule?.version) || 0,
    staffSnapshots,
    staffSnapshotsById,
    closedAt,
    closedByEmail: String(actor?.email || '').trim().toLowerCase(),
    closedByName: cleanText(actor?.name || actor?.email || '', 80),
    closedByStaffId: String(actor?.staffId || '').trim().toUpperCase()
  };
}

/**
 * Builds idempotent draft payroll run skeleton linked strictly to a locked attendance closure.
 * - Zero fake 0đ values when a rule is missing (`ruleStatus: 'MISSING_RULE'`).
 * - Zero `Đã chi` vouchers created.
 */
export function buildDraftPayrollRunSkeletonFromClosure({
  closure,
  existingPayrollRulesById = {}
} = {}) {
  if (!closure || !closure.docId || !closure.ym) {
    throw new Error('INVALID_CLOSURE_FOR_PAYROLL_DRAFT');
  }
  const rulesMap = existingPayrollRulesById && typeof existingPayrollRulesById === 'object' ? existingPayrollRulesById : {};
  const lines = (closure.staffSnapshots || []).map((snap) => {
    const rule = rulesMap[snap.staffId] || null;
    const hasRule = Boolean(rule && (rule.active !== false) && Number(rule.baseSalaryVnd) > 0);
    return {
      staffId: snap.staffId,
      name: snap.name,
      role: snap.role || '',
      attendanceOffice: snap.attendanceOffice,
      costCenterOffice: snap.costCenterOffice || 'HQ',
      paidDaysE: snap.paidDays,
      standardDaysF: snap.standardDays,
      actualWorkDays: snap.actualWorkDays,
      holidayDays: snap.holidayDays,
      annualLeaveDays: snap.annualLeaveDays,
      unpaidLeaveDays: snap.unpaidLeaveDays,
      overtimeDays: snap.overtimeDays,
      ruleStatus: hasRule ? 'RULE_READY' : 'MISSING_RULE',
      baseSalaryG: hasRule ? Number(rule.baseSalaryVnd) : null,
      timeSalaryH: null,
      allowancesI: null,
      overtimePay: null,
      grossSalaryJ: null,
      employeeInsuranceK: null,
      otherDeductionsL: null,
      netPayM: null
    };
  });

  return {
    docId: `${closure.dataEnv}__${closure.ym}`,
    dataEnv: closure.dataEnv,
    ym: closure.ym,
    payrollVersion: 1,
    status: 'DRAFT_FROM_ATTENDANCE',
    sourceClosureDocId: closure.docId,
    attendanceLockedAt: closure.closedAt,
    missingRuleCount: lines.filter((l) => l.ruleStatus === 'MISSING_RULE').length,
    totalLines: lines.length,
    lines,
    createdAt: closure.closedAt,
    updatedAt: closure.closedAt,
    createdByEmail: closure.closedByEmail,
    createdByStaffId: closure.closedByStaffId,
    createdByName: closure.closedByName
  };
}

export function csvEscapeCell(val) {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function generateAttendanceMonthlyCsv({ ym, rows = [] } = {}) {
  const daysMeta = getDaysInMonthMeta(ym);
  const header = [
    'Mã NV',
    'Họ tên',
    'VP tính công',
    ...daysMeta.map((d) => `${d.dayPadded} (${d.dowLabel})`),
    'Công thực tế (AI)',
    'Nghỉ không lương (AJ)',
    'Nghỉ lễ (AK)',
    'Phép năm (AL)',
    'Làm thêm (OT)',
    'Hưởng lương (AM/E)',
    'Công chuẩn (AN/F)'
  ];
  const lines = [header.map(csvEscapeCell).join(',')];
  for (const r of Array.isArray(rows) ? rows : []) {
    const dayVals = daysMeta.map((dm) => {
      const c = r.daysByDate?.[dm.date];
      if (!c) return '';
      const code = c.code === 'OFF' ? '-' : (c.code || '');
      const otSuffix = c.overtime > 0 ? ` (+${c.overtime} OT)` : '';
      return `${code}${otSuffix}`.trim();
    });
    const rowArr = [
      r.staffId || '',
      r.name || '',
      r.attendanceOfficeLabel || r.attendanceOffice || '',
      ...dayVals,
      r.actualWorkDays ?? 0,
      r.unpaidLeaveDays ?? 0,
      r.holidayDays ?? 0,
      r.annualLeaveDays ?? 0,
      r.overtimeDays ?? 0,
      r.paidDays ?? 0,
      r.standardDays ?? 0
    ];
    lines.push(rowArr.map(csvEscapeCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

/* ============================================================================
 * Batch 2 (Thẻ 37 — Đợt 2/4 | Wave 0): Default Tab, Period Close Eligibility,
 * Calendar-Year Leave Policy, Monthly Attendance Engine, Reconciliation,
 * Mismatch Auto-Resolution (KT37.04 #10) & Batch-3 Payroll Draft Line
 * ============================================================================ */

const RECONCILIATION_ERROR_MESSAGES = Object.freeze({
  INVALID_CODE: 'Mã công không hợp lệ',
  INVALID_OVERTIME: 'Giá trị làm thêm không hợp lệ',
  OVERTIME_REASON_REQUIRED: 'Thiếu lý do làm thêm',
  OVERRIDE_ON_OFF_DAY: 'Có ghi đè công vào ngày nghỉ',
  OVERRIDE_ON_HOLIDAY: 'Có ghi đè K/P vào ngày nghỉ lễ',
  DUTY_SCHEDULE_MISSING: 'Chưa lưu Lịch trực tháng này',
  INVALID_STANDARD_DAYS: 'Số công chuẩn tháng không hợp lệ',
  INSUFFICIENT_ANNUAL_LEAVE: 'Vượt số ngày phép năm còn lại',
  INVALID_ATTENDANCE_OFFICE: 'Văn phòng tính công không hợp lệ'
});

function round1(val) {
  return Math.round((Number(val) || 0) * 10) / 10;
}

function getCalendarMonthLastDay(yearNum, monthNum) {
  return new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate();
}

export function resolveDefaultAttendanceTabForActor(actor) {
  const tabs = resolveAttendanceTabsForActor(actor);
  if (!tabs.length) return '';

  const scope = normalizeAttendanceViewScope(
    actor?.attendanceViewScope ?? actor?.permissions?.attendanceViewScope ?? actor?.permissions?.col_CA
  );
  const officeCg = normalizeAttendanceOfficeCode(
    actor?.attendanceOffice ?? actor?.permissions?.attendanceOffice ?? actor?.permissions?.col_CG
  );
  const hasCountedOffice = ATTENDANCE_OFFICES.includes(officeCg);
  const canMark = readStrictBoolFlag(actor, 'canMarkAttendance', 'col_CB');
  const canReconcile = readStrictBoolFlag(actor, 'canReconcileAttendance', 'col_CD');
  const canClose = readStrictBoolFlag(actor, 'canCloseCompanyAttendance', 'col_CE');
  const canAdjustLeave = readStrictBoolFlag(actor, 'canAdjustAnnualLeave', 'col_CF');
  const hasTeamView = scope === 'branch' || scope === 'all' || canMark || canReconcile || canClose;

  if (canReconcile || canClose || canAdjustLeave) {
    if (tabs.includes('monthly')) return 'monthly';
    if (tabs.includes('duty')) return 'duty';
    return tabs[0] || '';
  }

  if (canMark || scope === 'branch') {
    if (tabs.includes('daily')) return 'daily';
    if (tabs.includes('monthly')) return 'monthly';
    return tabs[0] || '';
  }

  if (scope === 'all' && !hasCountedOffice && !canReconcile && !canClose && !canAdjustLeave) {
    if (tabs.includes('monthly')) return 'monthly';
    return tabs[0] || '';
  }

  if (tabs.includes('my_attendance') && !hasTeamView) {
    return 'my_attendance';
  }

  if (tabs.length === 1 && tabs[0] === 'duty') {
    return 'duty';
  }

  return tabs[0] || '';
}

export function getLastDayOfMonthIso(ym) {
  const cleanYm = String(ym || '').trim();
  if (!isValidYearMonth(cleanYm)) return '';
  const [y, m] = cleanYm.split('-').map(Number);
  const lastDay = getCalendarMonthLastDay(y, m);
  return `${cleanYm}-${String(lastDay).padStart(2, '0')}`;
}

export function checkPeriodCloseEligibility(ym, todayIso, dataEnv = 'pilot', opts = {}) {
  const cleanYm = String(ym || '').trim();
  if (!isValidYearMonth(cleanYm)) {
    return { eligible: false, reason: 'INVALID_YM', isEarlyPilotClose: false, lastDayIso: '' };
  }
  const lastDayIso = getLastDayOfMonthIso(cleanYm);
  const cleanToday = String(todayIso || '').trim();
  if (!isValidIsoDate(cleanToday)) {
    return { eligible: false, reason: 'INVALID_TODAY_DATE', isEarlyPilotClose: false, lastDayIso };
  }
  if (cleanYm > cleanToday.slice(0, 7)) {
    return { eligible: false, reason: 'FUTURE_PERIOD_NOT_ALLOWED', isEarlyPilotClose: false, lastDayIso };
  }
  const env = String(dataEnv ?? 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  if (env === 'live') {
    if (cleanToday >= lastDayIso) {
      return { eligible: true, reason: 'OK', isEarlyPilotClose: false, lastDayIso };
    }
    return { eligible: false, reason: 'PERIOD_NOT_ENDED', isEarlyPilotClose: false, lastDayIso };
  }
  if (cleanToday < lastDayIso) {
    if (opts && opts.allowEarlyPilotClose !== false) {
      return { eligible: true, reason: 'PILOT_EARLY_CLOSE_ALLOWED', isEarlyPilotClose: true, lastDayIso };
    }
    return { eligible: false, reason: 'PERIOD_NOT_ENDED', isEarlyPilotClose: false, lastDayIso };
  }
  return { eligible: true, reason: 'OK', isEarlyPilotClose: false, lastDayIso };
}

function countEligibleMonthsInCalendarYear(year, startDate, departedDate) {
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const hasDepart = Boolean(departedDate && isValidIsoDate(departedDate));
  const [dy, dm, dd] = hasDepart ? departedDate.split('-').map(Number) : [0, 0, 0];
  if (sy > year) return 0;
  if (hasDepart && dy < year) return 0;

  let eligibleMonths = 0;
  for (let m = 1; m <= 12; m += 1) {
    if (sy === year && m < sm) continue;
    if (hasDepart && dy === year && m > dm) continue;
    const daysInM = getCalendarMonthLastDay(year, m);
    const activeStart = sy === year && m === sm ? sd : 1;
    const activeEnd = hasDepart && dy === year && m === dm ? dd : daysInM;
    if (activeEnd < activeStart) continue;
    if (activeEnd - activeStart + 1 >= 15) {
      eligibleMonths += 1;
    }
  }
  return eligibleMonths;
}

function countCompletedMonthsBetween(startDate, endDate) {
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  if (ey < sy || (ey === sy && em < sm)) return 0;
  if (ey === sy && em === sm) {
    return ed - sd + 1 >= 15 ? 1 : 0;
  }
  const startCredit = getCalendarMonthLastDay(sy, sm) - sd + 1 >= 15 ? 1 : 0;
  const endCredit = ed >= 15 ? 1 : 0;
  const middleFullMonths = Math.max(0, (ey - sy) * 12 + (em - sm) - 1);
  return startCredit + middleFullMonths + endCredit;
}

/**
 * Calendar-year Annual Leave Policy (01/01..31/12, ZERO auto-carry from prior years).
 * Supports manual override, startDate + >=15 day rule, optional departedDate proration,
 * and Điều 114 seniority bonus (+1 day per 5 full years).
 */
export function computeAnnualLeavePolicy(year, ledgerDoc = null, todayIso = '') {
  void todayIso;
  const y = Math.floor(Number(year) || 0);
  const doc = ledgerDoc && typeof ledgerDoc === 'object' ? ledgerDoc : {};
  const rawStartDate = String(doc.startDate ?? doc.leaveStartDate ?? '').trim();
  const startDate = isValidIsoDate(rawStartDate) ? rawStartDate : '';
  const rawDepartDate = String(doc.departedDate ?? doc.departDate ?? '').trim();
  const departedDate = isValidIsoDate(rawDepartDate) ? rawDepartDate : '';
  const hasManualOverride = typeof doc.manualBaseEntitled === 'number'
    && Number.isFinite(doc.manualBaseEntitled)
    && doc.manualBaseEntitled >= 0;

  let baseEntitled = 0;
  let seniorityBonus = 0;
  let eligibleMonths = 0;
  let needsStartDateConfirm = false;
  let policySource = 'default_unconfirmed_12';

  if (hasManualOverride) {
    baseEntitled = Math.round(doc.manualBaseEntitled);
    seniorityBonus = 0;
    eligibleMonths = startDate
      ? countEligibleMonthsInCalendarYear(y, startDate, departedDate)
      : 12;
    needsStartDateConfirm = false;
    policySource = 'manual_override';
  } else if (startDate) {
    const [sy] = startDate.split('-').map(Number);
    const hasDepart = Boolean(departedDate);
    const [dy] = hasDepart ? departedDate.split('-').map(Number) : [0];
    if (sy > y || (hasDepart && dy < y)) {
      baseEntitled = 0;
      eligibleMonths = 0;
      seniorityBonus = 0;
    } else {
      eligibleMonths = countEligibleMonthsInCalendarYear(y, startDate, departedDate);
      const yearEndIso = `${y}-12-31`;
      const tenureEndIso = hasDepart && departedDate < yearEndIso ? departedDate : yearEndIso;
      const totalMonthsByYearEnd = countCompletedMonthsBetween(startDate, tenureEndIso);
      const seniorityYears = Math.max(0, Math.floor(totalMonthsByYearEnd / 12));
      const computedBonus = Math.floor(seniorityYears / 5);

      if (hasDepart && dy === y && eligibleMonths < 12) {
        baseEntitled = eligibleMonths;
        seniorityBonus = 0;
      } else if (eligibleMonths === 12 && totalMonthsByYearEnd >= 12) {
        seniorityBonus = computedBonus;
        baseEntitled = 12 + seniorityBonus;
      } else if (!hasDepart && totalMonthsByYearEnd >= 12 && sy < y) {
        seniorityBonus = computedBonus;
        baseEntitled = 12 + seniorityBonus;
      } else {
        baseEntitled = eligibleMonths;
        seniorityBonus = 0;
      }
    }
    needsStartDateConfirm = false;
    policySource = 'start_date';
  } else {
    baseEntitled = 12;
    seniorityBonus = 0;
    eligibleMonths = 12;
    needsStartDateConfirm = true;
    policySource = 'default_unconfirmed_12';
  }

  const adjustments = Array.isArray(doc.adjustments) ? doc.adjustments : [];
  let adjustmentTotal = 0;
  for (const adj of adjustments) {
    const d = Number(adj?.delta ?? adj?.days ?? 0);
    if (Number.isFinite(d)) adjustmentTotal += d;
  }
  adjustmentTotal = roundHalfStep(adjustmentTotal);

  const hasUsedMap = Boolean(doc.usedPByMonth && typeof doc.usedPByMonth === 'object' && !Array.isArray(doc.usedPByMonth));
  const usedPByMonth = {};
  let usedP = 0;
  if (hasUsedMap) {
    for (let m = 1; m <= 12; m += 1) {
      const key = String(m).padStart(2, '0');
      if (Object.prototype.hasOwnProperty.call(doc.usedPByMonth, key)) {
        const val = Number(doc.usedPByMonth[key]);
        const safeVal = Number.isFinite(val) && val > 0 ? roundHalfStep(val) : 0;
        usedPByMonth[key] = safeVal;
        usedP += safeVal;
      }
    }
    usedP = roundHalfStep(usedP);
  } else {
    const fallbackUsed = Number(doc.usedP);
    usedP = Number.isFinite(fallbackUsed) ? roundHalfStep(fallbackUsed) : 0;
  }

  const totalEntitled = roundHalfStep(baseEntitled + adjustmentTotal);
  const remaining = roundHalfStep(baseEntitled + adjustmentTotal - usedP);

  return {
    year: y,
    startDate,
    baseEntitled,
    seniorityBonus,
    eligibleMonths,
    adjustmentTotal,
    totalEntitled,
    usedP,
    usedPByMonth,
    remaining,
    needsStartDateConfirm,
    policySource,
    adjustments
  };
}

export function computeStaffMonthAttendance({
  ym,
  staff,
  monthDoc = null,
  dutySchedule = null,
  todayIso = '',
  openRequests = [],
  leaveSummary = null,
  dutyScheduleExists = false
} = {}) {
  void leaveSummary;
  void dutyScheduleExists;
  const cleanYm = String(ym || '').trim();
  const safeStaff = staff && typeof staff === 'object' ? staff : {};
  const staffId = String(safeStaff.staffId || '').trim().toUpperCase();
  const name = cleanText(safeStaff.name || safeStaff.fullName || safeStaff.email || '', 100);
  const attendanceOfficeCg = normalizeAttendanceOfficeCode(
    safeStaff.attendanceOffice ?? safeStaff.permissions?.attendanceOffice ?? safeStaff.permissions?.col_CG
  );
  const profileOfficeV = String(
    safeStaff.profileOfficeV ?? safeStaff.branch ?? safeStaff.costCenterOffice ?? ''
  ).trim();
  const sheetOrder = Number(safeStaff.sheetOrder) || 999;

  const startDateRaw = String(safeStaff.startDate ?? safeStaff.hireDate ?? safeStaff.joinDate ?? '').trim();
  const startDate = isValidIsoDate(startDateRaw) ? startDateRaw : '';
  const departedDateRaw = String(safeStaff.departedDate ?? safeStaff.departDate ?? safeStaff.endDate ?? safeStaff.resignDate ?? '').trim();
  const departedDate = isValidIsoDate(departedDateRaw) ? departedDateRaw : '';
  const cleanToday = isValidIsoDate(String(todayIso || '').trim()) ? String(todayIso).trim() : '';

  const daySet = ATTENDANCE_OFFICES.includes(attendanceOfficeCg)
    ? computeOfficeDaySetForMonth(cleanYm, dutySchedule || {}, attendanceOfficeCg)
    : {};
  const rawCells = (monthDoc && monthDoc.cells && typeof monthDoc.cells === 'object')
    ? monthDoc.cells
    : ((monthDoc && monthDoc.days && typeof monthDoc.days === 'object') ? monthDoc.days : {});

  const staffOpenRequests = (Array.isArray(openRequests) ? openRequests : []).filter((r) => {
    if (!r || String(r.status || '').toUpperCase() !== 'OPEN') return false;
    const reqStaff = String(r.staffId || '').trim().toUpperCase();
    return !reqStaff || !staffId || reqStaff === staffId;
  });
  const openMismatchDates = new Set(
    staffOpenRequests
      .map((r) => String(r.targetDate || r.date || '').trim())
      .filter(Boolean)
  );

  const days = {};
  const errors = [];
  let standardDays = 0;
  let actualDays = 0;
  let unpaidDays = 0;
  let holidayDays = 0;
  let leaveDays = 0;
  let overtimeDays = 0;
  let isDirtyFromAuto = false;

  for (const iso of listDaysInMonth(cleanYm)) {
    const dayInfo = daySet[iso] || {
      kind: 'OFF_DAY',
      stdCredit: 0,
      defaultCode: 'OFF',
      eventType: '',
      eventLabel: '',
      isOnDutySaturday: false
    };
    const isFuture = Boolean(cleanToday && iso > cleanToday);
    const isBeforeStart = Boolean(startDate && iso < startDate);
    const isAfterDepart = Boolean(departedDate && iso > departedDate);
    const isEmployedOnDate = !isBeforeStart && !isAfterDepart;

    const rawEntry = Object.prototype.hasOwnProperty.call(rawCells, iso) ? rawCells[iso] : null;
    const raw = typeof rawEntry === 'string'
      ? { code: rawEntry }
      : (rawEntry && typeof rawEntry === 'object' ? rawEntry : null);

    const rawCodeVal = raw
      ? (raw.code !== undefined
        ? raw.code
        : (raw.attendanceCode !== undefined
          ? raw.attendanceCode
          : (raw.unknownRaw !== undefined ? raw.unknownRaw : '')))
      : '';
    const rawCodeStr = rawCodeVal === null || rawCodeVal === undefined ? '' : String(rawCodeVal).trim();
    const hasExplicitCode = rawCodeStr !== '';
    const normCode = hasExplicitCode ? normalizeAttendanceCode(rawCodeStr) : '';

    const note = cleanText(raw?.note ?? '', 240);
    const overtimeReason = cleanText(raw?.overtimeReason ?? raw?.otReason ?? '', 240);
    const rawOt = raw && (raw.overtime !== undefined ? raw.overtime : raw.ot);
    const parsedOt = rawOt === undefined || rawOt === null || rawOt === ''
      ? 0
      : normalizeAttendanceOvertime(rawOt);
    let overtime = 0;
    let otError = '';
    if (!ATTENDANCE_OVERTIME_VALUES.includes(parsedOt)) {
      otError = 'INVALID_OVERTIME';
      errors.push({
        date: iso,
        code: 'INVALID_OVERTIME',
        raw: String(rawOt),
        message: `${RECONCILIATION_ERROR_MESSAGES.INVALID_OVERTIME} (${iso}: ${String(rawOt)})`
      });
      isDirtyFromAuto = true;
    } else {
      overtime = parsedOt;
      if (overtime > 0) {
        isDirtyFromAuto = true;
        if (!overtimeReason) {
          otError = 'OVERTIME_REASON_REQUIRED';
          errors.push({
            date: iso,
            code: 'OVERTIME_REASON_REQUIRED',
            message: `${RECONCILIATION_ERROR_MESSAGES.OVERTIME_REASON_REQUIRED} (${iso})`
          });
        }
      }
    }

    let code = '';
    let kind = dayInfo.kind;
    let display = '';
    let isOverride = false;
    let unknownRaw = '';
    let cellError = '';

    if (!isEmployedOnDate) {
      code = '';
      kind = 'NOT_EMPLOYED';
      display = '–';
    } else if (dayInfo.kind === 'OFF_DAY') {
      const isOffLiteral = hasExplicitCode && rawCodeStr.toUpperCase() === 'OFF';
      if (hasExplicitCode && !isOffLiteral) {
        isOverride = true;
        isDirtyFromAuto = true;
        cellError = 'OVERRIDE_ON_OFF_DAY';
        errors.push({
          date: iso,
          code: 'OVERRIDE_ON_OFF_DAY',
          raw: rawCodeStr,
          message: `${RECONCILIATION_ERROR_MESSAGES.OVERRIDE_ON_OFF_DAY} (${iso}: ${rawCodeStr})`
        });
        if (!normCode) {
          unknownRaw = rawCodeStr;
          errors.push({
            date: iso,
            code: 'INVALID_CODE',
            raw: rawCodeStr,
            message: `${RECONCILIATION_ERROR_MESSAGES.INVALID_CODE} (${iso}: ${rawCodeStr})`
          });
        }
        code = normCode || rawCodeStr;
        display = normCode || rawCodeStr;
      } else {
        code = 'OFF';
        display = '–';
      }
    } else if (dayInfo.kind === 'HOLIDAY_PAID_STD') {
      if (hasExplicitCode) {
        isOverride = true;
        isDirtyFromAuto = true;
        if (!normCode) {
          unknownRaw = rawCodeStr;
          cellError = 'INVALID_CODE';
          code = '';
          display = rawCodeStr;
          errors.push({
            date: iso,
            code: 'INVALID_CODE',
            raw: rawCodeStr,
            message: `${RECONCILIATION_ERROR_MESSAGES.INVALID_CODE} (${iso}: ${rawCodeStr})`
          });
        } else {
          code = normCode;
          display = normCode;
          if (normCode === 'K' || normCode === 'P') {
            cellError = 'OVERRIDE_ON_HOLIDAY';
            errors.push({
              date: iso,
              code: 'OVERRIDE_ON_HOLIDAY',
              raw: rawCodeStr,
              message: `${RECONCILIATION_ERROR_MESSAGES.OVERRIDE_ON_HOLIDAY} (${iso}: ${normCode})`
            });
          }
        }
      } else {
        code = 'NL';
        display = 'NL';
      }
    } else {
      // WORKDAY_STD
      if (hasExplicitCode) {
        isOverride = true;
        isDirtyFromAuto = true;
        if (!normCode) {
          unknownRaw = rawCodeStr;
          cellError = 'INVALID_CODE';
          code = '';
          display = rawCodeStr;
          errors.push({
            date: iso,
            code: 'INVALID_CODE',
            raw: rawCodeStr,
            message: `${RECONCILIATION_ERROR_MESSAGES.INVALID_CODE} (${iso}: ${rawCodeStr})`
          });
        } else {
          code = normCode;
          display = normCode;
        }
      } else if (!isFuture) {
        code = 'X';
        display = 'X';
      } else {
        code = '';
        display = '';
      }
    }

    if (note) isDirtyFromAuto = true;

    if (isEmployedOnDate) {
      standardDays += dayInfo.stdCredit;
      overtimeDays = roundHalfStep(overtimeDays + overtime);

      if (dayInfo.kind !== 'OFF_DAY') {
        const shouldCountHoliday = !(dayInfo.kind === 'HOLIDAY_PAID_STD' && !isOverride && isFuture);
        if (shouldCountHoliday) {
          if (code === 'X') actualDays += 1;
          else if (code === 'X/2') actualDays += 0.5;
          else if (code === 'K') unpaidDays += 1;
          else if (code === 'P') leaveDays += 1;
          else if (code === 'NL') holidayDays += 1;
        }
      }
    }

    days[iso] = {
      date: iso,
      kind,
      code,
      display,
      isFuture,
      isEmployedOnDate,
      isOverride,
      stdCredit: isEmployedOnDate ? dayInfo.stdCredit : 0,
      overtime: isEmployedOnDate ? overtime : 0,
      overtimeReason,
      note,
      unknownRaw,
      error: cellError || otError,
      hasOpenMismatch: openMismatchDates.has(iso),
      eventType: dayInfo.eventType || '',
      eventLabel: dayInfo.eventLabel || '',
      isOnDutySaturday: Boolean(dayInfo.isOnDutySaturday),
      updatedAt: String(raw?.updatedAt || ''),
      updatedByEmail: String(raw?.updatedByEmail || '').trim().toLowerCase(),
      updatedByName: cleanText(raw?.updatedByName || '', 80),
      updatedByStaffId: String(raw?.updatedByStaffId || '').trim().toUpperCase()
    };
  }

  const actualRounded = round1(actualDays);
  const unpaidRounded = round1(unpaidDays);
  const holidayRounded = round1(holidayDays);
  const leaveRounded = round1(leaveDays);
  const paidDays = round1(actualRounded + holidayRounded + leaveRounded);
  const stdRounded = round1(standardDays);

  return {
    staffId,
    name,
    profileOfficeV,
    attendanceOfficeCg,
    sheetOrder,
    ym: cleanYm,
    standardDays: stdRounded,
    scheduledStandardDays: stdRounded,
    actualDays: actualRounded,
    unpaidDays: unpaidRounded,
    holidayDays: holidayRounded,
    leaveDays: leaveRounded,
    paidDays,
    overtimeDays: roundHalfStep(overtimeDays),
    days,
    errors,
    openRequestsCount: staffOpenRequests.length,
    isDirtyFromAuto
  };
}

export function evaluateReconciliationRow(
  computedRow,
  openRequests = [],
  leaveSummary = null,
  { dutyScheduleExists = false } = {}
) {
  const row = computedRow && typeof computedRow === 'object' ? computedRow : {};
  const autoErrors = [];
  const reasons = [];

  for (const err of (Array.isArray(row.errors) ? row.errors : [])) {
    const errCode = typeof err === 'string' ? err : String(err?.code || 'UNKNOWN_ERROR');
    autoErrors.push(errCode);
    const errMsg = typeof err === 'string'
      ? (RECONCILIATION_ERROR_MESSAGES[err] || err)
      : (err?.message || RECONCILIATION_ERROR_MESSAGES[errCode] || errCode);
    reasons.push(errMsg);
  }

  if (!dutyScheduleExists) {
    autoErrors.push('DUTY_SCHEDULE_MISSING');
    reasons.push(RECONCILIATION_ERROR_MESSAGES.DUTY_SCHEDULE_MISSING);
  }

  const dayValues = row.days && typeof row.days === 'object' ? Object.values(row.days) : [];
  const isActiveFullMonth = dayValues.length === 0
    ? true
    : dayValues.every((d) => d && d.isEmployedOnDate !== false);
  if ((Number(row.standardDays) || 0) <= 0 && isActiveFullMonth) {
    autoErrors.push('INVALID_STANDARD_DAYS');
    reasons.push(RECONCILIATION_ERROR_MESSAGES.INVALID_STANDARD_DAYS);
  }

  const remainingVal = leaveSummary && typeof leaveSummary === 'object'
    ? (typeof leaveSummary.remaining === 'number' ? leaveSummary.remaining : leaveSummary.remainingDays)
    : null;
  if (typeof remainingVal === 'number' && remainingVal < 0) {
    autoErrors.push('INSUFFICIENT_ANNUAL_LEAVE');
    reasons.push(`${RECONCILIATION_ERROR_MESSAGES.INSUFFICIENT_ANNUAL_LEAVE} (${remainingVal})`);
  }

  if (!ATTENDANCE_OFFICES.includes(row.attendanceOfficeCg)) {
    autoErrors.push('INVALID_ATTENDANCE_OFFICE');
    reasons.push(RECONCILIATION_ERROR_MESSAGES.INVALID_ATTENDANCE_OFFICE);
  }

  const rowStaffId = String(row.staffId || '').trim().toUpperCase();
  const activeOpenRequests = (Array.isArray(openRequests) ? openRequests : []).filter((r) => {
    if (!r || String(r.status || '').toUpperCase() !== 'OPEN') return false;
    const reqStaff = String(r.staffId || '').trim().toUpperCase();
    return !reqStaff || !rowStaffId || reqStaff === rowStaffId;
  });

  for (const req of activeOpenRequests) {
    const dt = String(req.targetDate || req.date || '').trim();
    const note = cleanText(req.reason || req.message || 'Phản hồi chưa khớp', 160);
    reasons.push(dt ? `Yêu cầu mở (${dt}): ${note}` : `Yêu cầu mở: ${note}`);
  }

  const status = (autoErrors.length === 0 && activeOpenRequests.length === 0) ? 'MATCHED' : 'MISMATCH';
  const statusLabel = status === 'MATCHED' ? 'Khớp' : 'Chưa khớp';

  return {
    status,
    statusLabel,
    autoErrors,
    openRequests: activeOpenRequests,
    reasons
  };
}

/**
 * Strictly implements KT37.04 #10 mismatch auto-resolution check.
 */
export function checkMismatchAutoResolution(openReq, savedDate, savedCode, cellIsValid) {
  if (!openReq || String(openReq.status || '').toUpperCase() !== 'OPEN') {
    return { shouldResolve: false, reason: 'NOT_OPEN' };
  }
  const targetDate = String(openReq.targetDate || '').trim();
  const cleanSavedDate = String(savedDate || '').trim();
  if (!targetDate || !cleanSavedDate || targetDate !== cleanSavedDate) {
    return { shouldResolve: false, reason: 'DIFFERENT_DATE' };
  }
  if (!cellIsValid) {
    return { shouldResolve: false, reason: 'INVALID_SAVED_CELL' };
  }
  const expected = normalizeAttendanceCode(openReq.expectedCode);
  if (!expected) {
    return { shouldResolve: false, reason: 'MANUAL_VERIFICATION_REQUIRED' };
  }
  const actual = normalizeAttendanceCode(savedCode);
  if (actual !== expected) {
    return { shouldResolve: false, reason: 'CODE_MISMATCH' };
  }
  return { shouldResolve: true, reason: 'MATCHED_EXPECTED_CODE' };
}

/**
 * Produces an idempotent Batch-3-ready payroll draft line WITHOUT fake 0d salary or Da chi.
 */
export function buildPayrollDraftLineFromAttendanceSnapshot(row) {
  const src = row && typeof row === 'object' ? row : {};
  return {
    staffId: String(src.staffId || '').trim().toUpperCase(),
    name: cleanText(src.name || '', 100),
    profileOfficeV: String(src.profileOfficeV ?? src.costCenterOffice ?? '').trim(),
    attendanceOfficeCg: normalizeAttendanceOfficeCode(src.attendanceOfficeCg ?? src.attendanceOffice ?? ''),
    paidDays: Number(src.paidDays) || 0,
    standardDays: Number(src.standardDays) || 0,
    actualDays: Number(src.actualDays ?? src.actualWorkDays) || 0,
    unpaidDays: Number(src.unpaidDays ?? src.unpaidLeaveDays) || 0,
    holidayDays: Number(src.holidayDays) || 0,
    leaveDays: Number(src.leaveDays ?? src.annualLeaveDays) || 0,
    overtimeDays: Number(src.overtimeDays) || 0,
    hasMissingRule: true,
    payrollStatus: 'PENDING_RULES',
    grossSalary: null,
    netSalary: null,
    paidAmount: 0,
    disbursementCreated: false
  };
}
