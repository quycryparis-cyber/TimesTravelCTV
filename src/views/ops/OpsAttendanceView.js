/**
 * Times Travel CTV v6.11.92 (Thẻ 37 — Đợt 2/4 KT37.01, KT37.02 & KT37.03)
 * Lazy-loaded Attendance, Leave Ledger, Reconciliation & Office Duty Schedule View
 * (src/views/ops/OpsAttendanceView.js)
 *
 * INVARIANTS:
 * - Zero backend server-lib imports (frontend-isolated pure ESM)
 * - Zero Unicode Emoji, Zero external CDN, 100% Arial via assets/ops-attendance.css
 * - Role-based single-row tab bar (chốt 12:33-12:36):
 *     Lan Anh (5 tabs) | Phụ trách/QL/Phương Linh (4 tabs) | Founder/CEO (3 tabs) | NV thường (2 tabs) | Trụ sở không chấm công (1 tab) | NV006 (0 tabs)
 * - All 6 tabs live-wired via OpsClient:
 *     my_attendance | daily | monthly | duty | leave | reconcile
 * - Permanent lock 7B: single button `Chốt công toàn công ty`, ZERO reopen/unlock button anywhere.
 * - Keeps unsaved edits safe across tab/date/month/year switches via inline confirm banner.
 */

const ATTENDANCE_CSS_HREF = './assets/ops-attendance.css';
const ATTENDANCE_CSS_ID = 'tt-ops-attendance-css';

export const ATTENDANCE_OFFICES_UI = Object.freeze([
  Object.freeze({ code: 'VPHN', label: 'Hà Nội' }),
  Object.freeze({ code: 'VPPT', label: 'Phú Thọ' }),
  Object.freeze({ code: 'VPĐN', label: 'Đà Nẵng' })
]);

export const ATTENDANCE_OFFICE_LABEL_MAP_UI = Object.freeze({
  VPHN: 'Hà Nội',
  VPPT: 'Phú Thọ',
  'VPĐN': 'Đà Nẵng',
  HQ: 'Trụ sở',
  NONE: 'Không chấm công'
});

export const ATTENDANCE_TAB_DEFS_UI = Object.freeze({
  my_attendance: Object.freeze({ key: 'my_attendance', labelDesktop: 'Công của tôi', labelMobile: 'Công của tôi' }),
  daily: Object.freeze({ key: 'daily', labelDesktop: 'Chấm công ngày', labelMobile: 'Chấm ngày' }),
  monthly: Object.freeze({ key: 'monthly', labelDesktop: 'Bảng công tháng', labelMobile: 'Bảng tháng' }),
  duty: Object.freeze({ key: 'duty', labelDesktop: 'Lịch trực', labelMobile: 'Lịch trực' }),
  leave: Object.freeze({ key: 'leave', labelDesktop: 'Phép năm', labelMobile: 'Phép năm' }),
  reconcile: Object.freeze({ key: 'reconcile', labelDesktop: 'Đối soát & chốt công', labelMobile: 'Chốt công' }),
  company_payroll: Object.freeze({ key: 'company_payroll', labelDesktop: 'Lương & Bảo hiểm', labelMobile: 'Lương & BH' }),
  my_payslip: Object.freeze({ key: 'my_payslip', labelDesktop: 'Phiếu lương của tôi', labelMobile: 'Phiếu lương' })
});

export const COMPANY_EVENT_TYPE_DEFS_UI = Object.freeze([
  Object.freeze({ value: 'HOLIDAY', label: 'Nghỉ lễ (NL)', badgeClass: 'holiday' }),
  Object.freeze({ value: 'COMP_OFF_PAID', label: 'Nghỉ bù lễ hưởng lương (NL)', badgeClass: 'holiday' }),
  Object.freeze({ value: 'COMPANY_SWAP_OFF', label: 'Nghỉ chung hoán đổi', badgeClass: 'swap' }),
  Object.freeze({ value: 'MAKEUP_WORK', label: 'Làm bù toàn công ty', badgeClass: 'makeup' })
]);

const COMPANY_EVENT_TYPE_MAP_UI = Object.freeze(
  COMPANY_EVENT_TYPE_DEFS_UI.reduce((acc, item) => {
    acc[item.value] = item;
    return acc;
  }, {})
);

const ATTENDANCE_CODE_OPTIONS_UI = Object.freeze([
  Object.freeze({ code: 'X', shortLabel: 'X', dailyLabel: 'Đủ công', menuLabel: 'Đủ công (X)', tone: 'work' }),
  Object.freeze({ code: 'X/2', shortLabel: '½', dailyLabel: 'Nửa công', menuLabel: 'Nửa công (X/2)', tone: 'half' }),
  Object.freeze({ code: 'K', shortLabel: 'K', dailyLabel: 'Nghỉ không lương', menuLabel: 'Nghỉ không lương (K)', tone: 'unpaid' }),
  Object.freeze({ code: 'P', shortLabel: 'P', dailyLabel: 'Phép năm', menuLabel: 'Phép năm (P)', tone: 'leave' }),
  Object.freeze({ code: 'NL', shortLabel: 'NL', dailyLabel: 'Nghỉ lễ', menuLabel: 'Nghỉ lễ theo quy định (NL)', tone: 'holiday' })
]);

const ATTENDANCE_CODE_MAP_UI = Object.freeze(
  ATTENDANCE_CODE_OPTIONS_UI.reduce((acc, item) => {
    acc[item.code] = item;
    return acc;
  }, {})
);

const OVERTIME_OPTIONS_UI = Object.freeze([
  Object.freeze({ value: 0, label: 'Không', chipLabel: '' }),
  Object.freeze({ value: 0.5, label: '0,5 công', chipLabel: 'OT 0,5' }),
  Object.freeze({ value: 1, label: '1 công', chipLabel: 'OT 1' })
]);

const DOW_CALENDAR_HEADERS_VI = Object.freeze(['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']);

function foldAscii(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeScopeUi(raw) {
  const f = foldAscii(raw);
  if (!f) return 'none';
  if (f === 'all' || f === 'all branches' || f.includes('toan cong ty') || f.includes('toan bo') || f.includes('tat ca')) return 'all';
  if (f === 'branch' || f === 'office' || f.includes('vp minh') || f.includes('van phong') || f.includes('chi nhanh')) return 'branch';
  if (f === 'own' || f === 'self' || f.includes('ca nhan')) return 'own';
  return 'none';
}

function normalizeOfficeUi(raw) {
  const compact = String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!compact) return 'NONE';
  if (compact === 'VPHN' || compact === 'HN' || compact.includes('HANOI')) return 'VPHN';
  if (compact === 'VPPT' || compact === 'PT' || compact.includes('PHUTHO') || compact.includes('VIETTRI')) return 'VPPT';
  if (compact === 'VPDN' || compact === 'DN' || compact.includes('DANANG')) return 'VPĐN';
  return 'NONE';
}

function normalizeCodeUi(raw) {
  const s = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (s === 'X') return 'X';
  if (s === 'X/2' || s === 'X2' || s === '0.5' || s === '0,5' || s === '½') return 'X/2';
  if (s === 'K') return 'K';
  if (s === 'P') return 'P';
  if (s === 'NL') return 'NL';
  if (s === 'OFF') return 'OFF';
  return '';
}

function normalizeOtUi(raw) {
  if (raw === null || raw === undefined || raw === '') return 0;
  const n = Number(String(raw).trim().replace(',', '.'));
  if (n === 0.5) return 0.5;
  if (n === 1) return 1;
  return 0;
}

function isTaxAccountantUi(actor) {
  if (!actor || typeof actor !== 'object') return true;
  const sid = String(actor.staffId || '').trim().toUpperCase();
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  return Boolean(sid === 'NV006' || sub === 'accountant_tax' || persona === 'accountant_tax' || actor.isTaxAccountant === true);
}

function readBoolFlagUi(actor, key, colKey = '') {
  if (!actor || typeof actor !== 'object') return false;
  if (actor[key] === false) return false;
  if (actor[key] === true) return true;
  const p = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : null;
  if (!p) return false;
  if (p[key] === false || (colKey && p[colKey] === false)) return false;
  return Boolean(p[key] === true || (colKey && p[colKey] === true));
}

function canViewPersonalPayslipTabUi(actor, sysConfig = null) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.active === false || actor.departed === true || actor.isDeleted === true || actor.loginLocked === true) return false;
  if (String(actor.pilotPersonaActive || '').trim().toLowerCase() === 'ctv') return false;
  const cfg = sysConfig && typeof sysConfig === 'object' ? sysConfig : null;
  if (cfg && String(cfg.activeDataEnv || '').trim().toLowerCase() === 'live') {
    if (cfg.payrollEnabledLive === false || cfg.payrollEnabledEffective === false) return false;
  }
  return Boolean(
    readBoolFlagUi(actor, 'canViewPersonalPayslip', 'col_CL')
    || readBoolFlagUi(actor, 'canViewOwnPayslip', 'col_CL')
  );
}

function canViewCompanyPayrollTabUi(actor, sysConfig = null) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.active === false || actor.departed === true || actor.isDeleted === true || actor.loginLocked === true) return false;
  if (String(actor.pilotPersonaActive || '').trim().toLowerCase() === 'ctv') return false;
  if (isTaxAccountantUi(actor)) return false;
  const cfg = sysConfig && typeof sysConfig === 'object' ? sysConfig : null;
  if (cfg && String(cfg.activeDataEnv || '').trim().toLowerCase() === 'live') {
    if (cfg.payrollEnabledLive === false || cfg.payrollEnabledEffective === false) return false;
  }
  return Boolean(readBoolFlagUi(actor, 'canViewCompanyPayroll', 'col_CH'));
}

export function resolveAttendanceTabsUi(actor, sysConfig = null) {
  if (!actor || typeof actor !== 'object') return [];
  if (actor.active === false || actor.departed === true || actor.isDeleted === true || actor.loginLocked === true) return [];
  if (String(actor.pilotPersonaActive || '').trim().toLowerCase() === 'ctv') return [];
  if (isTaxAccountantUi(actor)) return [];

  const scope = normalizeScopeUi(actor.attendanceViewScope ?? actor.permissions?.attendanceViewScope ?? actor.permissions?.col_CA);
  const officeCg = normalizeOfficeUi(actor.attendanceOffice ?? actor.permissions?.attendanceOffice ?? actor.permissions?.col_CG);
  const hasCountedOffice = officeCg === 'VPHN' || officeCg === 'VPPT' || officeCg === 'VPĐN';
  const canViewDuty = readBoolFlagUi(actor, 'canViewDutySchedule', 'col_BB')
    || readBoolFlagUi(actor, 'canManageDutySchedule', 'col_BS')
    || readBoolFlagUi(actor, 'canEditDutySchedule', 'col_BS');
  const canMark = readBoolFlagUi(actor, 'canMarkAttendance', 'col_CB');
  const canReconcile = readBoolFlagUi(actor, 'canReconcileAttendance', 'col_CD');
  const canClose = readBoolFlagUi(actor, 'canCloseCompanyAttendance', 'col_CE');
  const canAdjustLeave = readBoolFlagUi(actor, 'canAdjustAnnualLeave', 'col_CF');
  const canCompanyPayroll = canViewCompanyPayrollTabUi(actor, sysConfig);

  if (!canViewDuty && scope === 'none' && !canMark && !canReconcile && !canClose && !canAdjustLeave && !canCompanyPayroll) {
    return [];
  }

  const tabs = [];
  if (hasCountedOffice && scope !== 'none') {
    tabs.push('my_attendance');
  }
  if (scope === 'branch' || scope === 'all' || canMark || canReconcile || canClose) {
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
  if (canCompanyPayroll) {
    tabs.push('company_payroll');
  }
  if (canViewPersonalPayslipTabUi(actor, sysConfig)) {
    tabs.push('my_payslip');
  }
  return tabs;
}

export function canEditDutyScheduleUi(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.active === false || actor.departed === true || actor.isDeleted === true || actor.loginLocked === true) return false;
  if (actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true) return false;
  return Boolean(
    readBoolFlagUi(actor, 'canEditDutySchedule', 'col_BS')
    || readBoolFlagUi(actor, 'canManageDutySchedule', 'col_BS')
  );
}

function isValidYmUi(ym) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym || '').trim());
}

function isValidIsoDateUi(iso) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(String(iso || '').trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function isManualVerifyRequestUi(req) {
  const code = String(req?.expectedCode || '').trim().toUpperCase();
  return !code || code === 'VERIFY_ONLY';
}

function estimateLeaveEntitlementUi(year, leaveStartDate) {
  const y = Math.floor(Number(year) || 0);
  const cleanStart = String(leaveStartDate || '').trim();
  if (!isValidIsoDateUi(cleanStart) || y < 2000 || y > 2100) return null;
  const [sy, sm, sd] = cleanStart.split('-').map(Number);
  const yearStart = `${y}-01-01`;
  const yearEnd = `${y}-12-31`;
  if (cleanStart > yearEnd) return 0;
  let baseDays = 0;
  if (cleanStart <= yearStart) {
    baseDays = 12;
  } else {
    for (let mo = sm; mo <= 12; mo += 1) {
      const daysInMo = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      const workedDays = mo === sm ? (daysInMo - sd + 1) : daysInMo;
      if (workedDays >= 15) baseDays += 1;
    }
  }
  let seniorityYears = 0;
  if (cleanStart < yearEnd) {
    seniorityYears = Math.max(0, y - sy);
  }
  return baseDays + Math.floor(seniorityYears / 5);
}

function getCurrentVnDateIsoUi() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value || '2027';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    const iso = `${y}-${m}-${d}`;
    if (isValidIsoDateUi(iso)) return iso;
  } catch {
    // fallback below
  }
  const dt = new Date();
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function getCurrentVnYearMonthUi() {
  const iso = getCurrentVnDateIsoUi();
  const ym = iso.slice(0, 7);
  return isValidYmUi(ym) ? ym : '2027-01';
}

function listDaysInMonthUi(ym) {
  if (!isValidYmUi(ym)) return [];
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const out = [];
  for (let d = 1; d <= total; d += 1) {
    out.push(`${yStr}-${mStr}-${String(d).padStart(2, '0')}`);
  }
  return out;
}

export function listSaturdaysInMonthUi(ym) {
  const days = listDaysInMonthUi(ym);
  const out = [];
  for (const iso of days) {
    const [y, m, d] = iso.split('-').map(Number);
    if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 6) out.push(iso);
  }
  return out;
}

export function computeStandardWorkdaysUi(ym, saturdays = [], companyEvents = []) {
  const days = listDaysInMonthUi(ym);
  const eventsByDate = new Map();
  for (const ev of Array.isArray(companyEvents) ? companyEvents : []) {
    if (!ev?.date || !ev?.type) continue;
    if (!eventsByDate.has(ev.date)) eventsByDate.set(ev.date, []);
    eventsByDate.get(ev.date).push(ev);
  }
  // Fixed statutory solar holiday 01/01 (Tết Dương lịch) applies by default unless overridden on the same date
  if (isValidYmUi(ym) && ym.endsWith('-01')) {
    const jan1 = `${ym.slice(0, 4)}-01-01`;
    if (!eventsByDate.has(jan1)) {
      eventsByDate.set(jan1, [{ date: jan1, type: 'HOLIDAY', label: 'Tết Dương lịch', isDefaultHoliday: true }]);
    }
  }

  const out = {};
  for (const { code: office } of ATTENDANCE_OFFICES_UI) {
    const onDutySats = new Set();
    for (const sat of Array.isArray(saturdays) ? saturdays : []) {
      if (Array.isArray(sat?.offices) && sat.offices.includes(office)) onDutySats.add(sat.date);
    }
    let standardDays = 0;
    let workdays = 0;
    let holidays = 0;
    let satCount = 0;
    for (const iso of days) {
      const [y, m, d] = iso.split('-').map(Number);
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      const isWeekday = dow >= 1 && dow <= 5;
      const isOnDutySat = dow === 6 && onDutySats.has(iso);
      const evs = eventsByDate.get(iso) || [];
      const hasSwapOff = evs.some((e) => e.type === 'COMPANY_SWAP_OFF');
      const hasHoliday = evs.some((e) => e.type === 'HOLIDAY' || e.type === 'COMP_OFF_PAID');
      const hasMakeup = evs.some((e) => e.type === 'MAKEUP_WORK');

      if (hasSwapOff) {
        continue;
      } else if (hasHoliday) {
        if (isWeekday || isOnDutySat) {
          standardDays += 1;
          holidays += 1;
          if (isOnDutySat) satCount += 1;
        }
      } else if (isWeekday || isOnDutySat || hasMakeup) {
        standardDays += 1;
        workdays += 1;
        if (isOnDutySat) satCount += 1;
      }
    }
    out[office] = { standardDays, workdays, holidays, saturdays: satCount };
  }
  return out;
}

function formatMonthVi(ym) {
  if (!isValidYmUi(ym)) return String(ym || '');
  const [y, m] = ym.split('-');
  return `Tháng ${m}/${y}`;
}

function formatShortDateVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}` : String(iso || '');
}

function formatFullDateVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
}

function formatDateTimeVi(isoTs) {
  if (!isoTs) return '';
  try {
    const dt = new Date(isoTs);
    if (Number.isNaN(dt.getTime())) return String(isoTs);
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(dt);
  } catch {
    return String(isoTs);
  }
}

function formatNumVi(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 100) / 100;
  return String(rounded).replace('.', ',');
}

function roundHalfStepUi(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function formatOtChipLabel(ot) {
  const n = normalizeOtUi(ot);
  if (n === 0.5) return 'OT 0,5';
  if (n === 1) return 'OT 1';
  return '';
}

function getMonthBoundsUi(ym) {
  const days = listDaysInMonthUi(ym);
  return {
    min: days[0] || `${ym}-01`,
    max: days[days.length - 1] || `${ym}-28`
  };
}

function buildMonthOptionsUi(activeYm) {
  const currentYm = getCurrentVnYearMonthUi();
  const currYear = Number(currentYm.split('-')[0]) || 2027;
  const activeYear = isValidYmUi(activeYm) ? Number(activeYm.split('-')[0]) : currYear;
  const startYear = Math.min(2026, currYear, activeYear);
  const endYear = Math.max(2028, currYear + 1, activeYear);
  const opts = [];
  for (let y = startYear; y <= endYear; y += 1) {
    for (let m = 1; m <= 12; m += 1) {
      const ym = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
      opts.push({ ym, label: `Tháng ${String(m).padStart(2, '0')}/${y}` });
    }
  }
  return opts;
}

function buildYearOptionsUi(activeYear) {
  const currYear = Number(getCurrentVnYearMonthUi().split('-')[0]) || 2027;
  const ay = Math.floor(Number(activeYear) || currYear);
  const start = Math.min(2026, currYear, ay);
  const end = Math.max(2028, currYear + 1, ay);
  const out = [];
  for (let y = start; y <= end; y += 1) out.push(y);
  return out;
}

function getOfficeLabelUi(code, fallback = '') {
  const norm = normalizeOfficeUi(code);
  if (norm && ATTENDANCE_OFFICE_LABEL_MAP_UI[norm] && norm !== 'NONE') {
    return ATTENDANCE_OFFICE_LABEL_MAP_UI[norm];
  }
  return fallback || ATTENDANCE_OFFICE_LABEL_MAP_UI[code] || String(code || '');
}

function ensureAttendanceStylesheet(doc) {
  if (!doc || !doc.head) return;
  if (doc.getElementById(ATTENDANCE_CSS_ID)) return;
  const existing = Array.from(doc.querySelectorAll('link[rel="stylesheet"]'))
    .some((el) => String(el.getAttribute('href') || '').includes('ops-attendance.css'));
  if (existing) return;
  const link = doc.createElement('link');
  link.id = ATTENDANCE_CSS_ID;
  link.rel = 'stylesheet';
  link.href = ATTENDANCE_CSS_HREF;
  doc.head.appendChild(link);
}

/* ==================== INLINE SVG ICONS (ZERO EMOJI / ZERO CDN) ==================== */
function makeSvg(doc, viewBox, w, h, childrenBuilder) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', viewBox);
  if (w) svg.setAttribute('width', String(w));
  if (h) svg.setAttribute('height', String(h));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  childrenBuilder(svg);
  return svg;
}

function svgEl(doc, tag, attrs = {}) {
  const el = doc.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function createCheckSvg(doc) {
  return makeSvg(doc, '0 0 16 16', 14, 14, (svg) => {
    svg.appendChild(svgEl(doc, 'path', {
      d: 'M3.2 8.4L6.4 11.6L12.8 4.8',
      stroke: 'currentColor',
      'stroke-width': '2.2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    }));
  });
}

function createCopySvg(doc) {
  return makeSvg(doc, '0 0 20 20', 15, 15, (svg) => {
    svg.appendChild(svgEl(doc, 'rect', {
      x: '7', y: '7', width: '10', height: '10', rx: '2',
      stroke: 'currentColor', 'stroke-width': '1.7'
    }));
    svg.appendChild(svgEl(doc, 'path', {
      d: 'M5 13H4a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4 3h7a1.5 1.5 0 0 1 1.5 1.5V5',
      stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round'
    }));
  });
}

function createChevronDownSvg(doc) {
  return makeSvg(doc, '0 0 16 16', 13, 13, (svg) => {
    svg.appendChild(svgEl(doc, 'path', {
      d: 'M4 6l4 4 4-4',
      stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
    }));
  });
}

function createDownloadSvg(doc) {
  return makeSvg(doc, '0 0 18 18', 14, 14, (svg) => {
    svg.appendChild(svgEl(doc, 'path', {
      d: 'M9 3v8.5M5.5 8.5L9 12l3.5-3.5M3 14.5h12',
      stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
    }));
  });
}

function createFilterSvg(doc) {
  return makeSvg(doc, '0 0 18 18', 14, 14, (svg) => {
    svg.appendChild(svgEl(doc, 'path', {
      d: 'M2.5 4h13M5 9h8M7.5 14h3',
      stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round'
    }));
  });
}

function createArrowRightSvg(doc) {
  return makeSvg(doc, '0 0 16 16', 14, 14, (svg) => {
    svg.appendChild(svgEl(doc, 'path', {
      d: 'M3 8h10M9 4l4 4-4 4',
      stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
    }));
  });
}

function createLockSvg(doc) {
  return makeSvg(doc, '0 0 18 18', 15, 15, (svg) => {
    svg.appendChild(svgEl(doc, 'rect', {
      x: '3.5', y: '8', width: '11', height: '7.5', rx: '2',
      stroke: 'currentColor', 'stroke-width': '1.6'
    }));
    svg.appendChild(svgEl(doc, 'path', {
      d: 'M6 8V5.8a3 3 0 1 1 6 0V8',
      stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round'
    }));
  });
}

function createPlusSvg(doc) {
  return makeSvg(doc, '0 0 14 14', 12, 12, (svg) => {
    svg.appendChild(svgEl(doc, 'path', {
      d: 'M7 2.5v9M2.5 7h9',
      stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round'
    }));
  });
}

function drawRoundedRectPath(ctx2d, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx2d.beginPath();
  ctx2d.moveTo(x + radius, y);
  ctx2d.lineTo(x + w - radius, y);
  ctx2d.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx2d.lineTo(x + w, y + h - radius);
  ctx2d.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx2d.lineTo(x + radius, y + h);
  ctx2d.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx2d.lineTo(x, y + radius);
  ctx2d.quadraticCurveTo(x, y, x + radius, y);
  ctx2d.closePath();
}

/**
 * Draws the clean 1240x700 PNG Zalo Poster strictly matching IMG_04.
 * When `published === false`, unticked Saturdays display `Chưa công bố` (NEVER `Nghỉ toàn công ty`).
 */
export function renderDutyScheduleCanvas({ ym, saturdays = [], published = true, doc = globalThis.document } = {}) {
  const canvas = doc.createElement('canvas');
  const W = 1240;
  const H = 700;
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext ? canvas.getContext('2d') : null;
  if (!c) return canvas;

  const isPublished = published !== false;
  const rows = Array.isArray(saturdays) && saturdays.length
    ? saturdays
    : listSaturdaysInMonthUi(ym).map((date) => ({ date, offices: [] }));

  c.fillStyle = '#FFFFFF';
  c.fillRect(0, 0, W, H);

  const cardX = 24;
  const cardY = 24;
  const cardW = W - 48;
  const cardH = H - 48;
  const cardR = 18;

  c.save();
  drawRoundedRectPath(c, cardX, cardY, cardW, cardH, cardR);
  c.clip();

  c.fillStyle = '#FFFFFF';
  c.fillRect(cardX, cardY, cardW, cardH);

  const headerH = 152;
  c.fillStyle = '#134E3A';
  c.fillRect(cardX, cardY, cardW, headerH);

  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';

  c.fillStyle = '#E6D5A7';
  c.font = 'bold 21px Arial, sans-serif';
  c.fillText('TIMES TRAVEL', cardX + 34, cardY + 46);

  c.fillStyle = '#FFFFFF';
  c.font = 'bold 42px Arial, sans-serif';
  c.fillText('LỊCH ĐI LÀM THỨ BẢY', cardX + 34, cardY + 98);

  c.fillStyle = '#DCECE5';
  c.font = '600 25px Arial, sans-serif';
  c.fillText(isPublished ? formatMonthVi(ym) : `${formatMonthVi(ym)} · Chưa công bố`, cardX + 34, cardY + 134);

  const tableHeadY = cardY + headerH;
  const tableHeadH = 62;
  c.fillStyle = '#E6F0EC';
  c.fillRect(cardX, tableHeadY, cardW, tableHeadH);

  c.fillStyle = '#134E3A';
  c.font = 'bold 24px Arial, sans-serif';
  c.textBaseline = 'middle';
  const colDateX = cardX + 34;
  const colOfficesX = cardX + 410;
  c.fillText('Ngày', colDateX, tableHeadY + tableHeadH / 2);
  c.fillText('Văn phòng đi làm', colOfficesX, tableHeadY + tableHeadH / 2);

  c.fillStyle = '#D5E3DC';
  c.fillRect(cardX, tableHeadY + tableHeadH - 1, cardW, 1);

  const footerH = 66;
  const rowsTopY = tableHeadY + tableHeadH;
  const availRowsH = cardH - headerH - tableHeadH - footerH;
  const rowCount = Math.max(1, rows.length);
  const rowH = Math.floor(availRowsH / rowCount);

  rows.forEach((sat, idx) => {
    const ry = rowsTopY + idx * rowH;
    const actualH = idx === rowCount - 1 ? (rowsTopY + availRowsH - ry) : rowH;
    const offices = Array.isArray(sat?.offices) ? sat.offices : [];
    const isUnpublishedRow = !isPublished && offices.length === 0;
    const isCompanyOff = isPublished && offices.length === 0;

    if (isCompanyOff) {
      c.fillStyle = '#FCEFD3';
    } else if (isUnpublishedRow) {
      c.fillStyle = '#F8FAFC';
    } else {
      c.fillStyle = idx % 2 === 1 ? '#F4F9F6' : '#FFFFFF';
    }
    c.fillRect(cardX, ry, cardW, actualH);

    c.fillStyle = '#E6EFEA';
    c.fillRect(cardX, ry + actualH - 1, cardW, 1);

    const midY = ry + actualH / 2;
    const dateLabel = formatFullDateVi(sat?.date);

    c.textBaseline = 'middle';
    if (isUnpublishedRow) {
      c.fillStyle = '#475569';
      c.font = 'bold 26px Arial, sans-serif';
      c.fillText(dateLabel, colDateX, midY);
      c.fillText('Chưa công bố', colOfficesX, midY);
    } else if (isCompanyOff) {
      c.fillStyle = '#9A5B13';
      c.font = 'bold 26px Arial, sans-serif';
      c.fillText(dateLabel, colDateX, midY);
      c.fillText('Nghỉ toàn công ty', colOfficesX, midY);
    } else {
      const officeNames = offices
        .map((code) => ATTENDANCE_OFFICE_LABEL_MAP_UI[code] || code)
        .join(' + ');
      c.fillStyle = '#122923';
      c.font = 'bold 26px Arial, sans-serif';
      c.fillText(dateLabel, colDateX, midY);
      c.font = 'bold 27px Arial, sans-serif';
      c.fillText(officeNames, colOfficesX, midY);
    }
  });

  const footerY = cardY + cardH - footerH;
  c.fillStyle = '#FFFFFF';
  c.fillRect(cardX, footerY, cardW, footerH);
  c.fillStyle = '#DCE6E1';
  c.fillRect(cardX, footerY, cardW, 1);

  c.fillStyle = '#5A6F67';
  c.font = '400 22px Arial, sans-serif';
  c.textBaseline = 'middle';
  c.fillText(
    isPublished ? 'VP không có tên trong ngày: nghỉ theo lịch.' : 'Lịch trực tháng này chưa công bố chính thức.',
    colDateX,
    footerY + footerH / 2
  );

  c.restore();

  c.strokeStyle = '#D4E1DB';
  c.lineWidth = 2;
  drawRoundedRectPath(c, cardX, cardY, cardW, cardH, cardR);
  c.stroke();

  return canvas;
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    if (!canvas || typeof canvas.toBlob !== 'function') {
      reject(new Error('CANVAS_TO_BLOB_UNSUPPORTED'));
      return;
    }
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('CANVAS_TO_BLOB_EMPTY'));
    }, 'image/png');
  });
}

/**
 * 3-Tier Safari-safe PNG copy helper
 */
export async function copyDutyScheduleCanvas3Tier({ canvas, ym, doc = globalThis.document, onFallbackPreview } = {}) {
  const clip = globalThis.navigator?.clipboard;
  const CItem = globalThis.ClipboardItem;
  const canClipboardWrite = Boolean(clip && typeof clip.write === 'function' && typeof CItem === 'function');

  if (canClipboardWrite && typeof canvas?.toBlob === 'function') {
    try {
      const pngBlobPromise = canvasToPngBlob(canvas);
      await clip.write([new CItem({ 'image/png': pngBlobPromise })]);
      return { ok: true, tier: 1, method: 'clipboard_promise_png' };
    } catch {
      // Fall through to Tier 2
    }
  }

  let resolvedBlob = null;
  try {
    resolvedBlob = await canvasToPngBlob(canvas);
  } catch {
    resolvedBlob = null;
  }

  if (canClipboardWrite && resolvedBlob) {
    try {
      await clip.write([new CItem({ 'image/png': resolvedBlob })]);
      return { ok: true, tier: 2, method: 'clipboard_blob_png' };
    } catch {
      // Fall through to Tier 3
    }
  }

  const fileName = `lich-truc-${String(ym || 'thang').replace(/[^0-9a-zA-Z_-]/g, '-')}.png`;
  let previewUrl = '';
  let revokeNeeded = false;
  if (resolvedBlob && typeof URL?.createObjectURL === 'function') {
    previewUrl = URL.createObjectURL(resolvedBlob);
    revokeNeeded = true;
  } else if (typeof canvas?.toDataURL === 'function') {
    previewUrl = canvas.toDataURL('image/png');
  }

  if (previewUrl && doc?.createElement) {
    try {
      const a = doc.createElement('a');
      a.href = previewUrl;
      a.download = fileName;
      a.style.display = 'none';
      doc.body?.appendChild?.(a);
      a.click?.();
      if (a.parentNode) a.parentNode.removeChild(a);
    } catch {
      // Ignore synthetic download errors in restricted WebViews
    }
  }

  if (typeof onFallbackPreview === 'function') {
    onFallbackPreview({ previewUrl, fileName, revokeNeeded });
  }
  return { ok: true, tier: 3, method: 'download_and_preview_png', fileName, previewUrl };
}

function triggerCsvDownload(doc, filename, csvContent, mimeType = 'text/csv;charset=utf-8') {
  const safeName = String(filename || 'bang-cong.csv').replace(/[^0-9a-zA-Z._-]/g, '-');
  const raw = String(csvContent || '');
  const withBom = raw.startsWith('\uFEFF') ? raw : `\uFEFF${raw}`;
  if (typeof Blob === 'function' && typeof URL?.createObjectURL === 'function' && doc?.createElement) {
    const blob = new Blob([withBom], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = doc.createElement('a');
    a.href = url;
    a.download = safeName;
    a.style.display = 'none';
    doc.body?.appendChild?.(a);
    a.click?.();
    if (a.parentNode) a.parentNode.removeChild(a);
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch { /* noop */ }
    }, 1500);
    return true;
  }
  return false;
}

function cloneSaturdays(list = []) {
  return (Array.isArray(list) ? list : []).map((row) => ({
    date: String(row?.date || ''),
    offices: Array.isArray(row?.offices) ? [...row.offices] : []
  }));
}

function cloneEvents(list = []) {
  return (Array.isArray(list) ? list : []).map((ev) => ({
    date: String(ev?.date || ''),
    type: String(ev?.type || '').toUpperCase(),
    label: String(ev?.label || '')
  }));
}

function serializeDutyDraft(saturdays = [], companyEvents = []) {
  const normSats = (Array.isArray(saturdays) ? saturdays : []).map((s) => ({
    date: String(s?.date || ''),
    offices: ['VPHN', 'VPPT', 'VPĐN'].filter((code) => Array.isArray(s?.offices) && s.offices.includes(code))
  }));
  const normEvs = (Array.isArray(companyEvents) ? companyEvents : [])
    .map((e) => ({ date: String(e?.date || ''), type: String(e?.type || '').toUpperCase(), label: String(e?.label || '').trim() }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));
  return JSON.stringify({ normSats, normEvs });
}

function cellDirtyKey(staffId, date) {
  return `${String(staffId || '').trim().toUpperCase()}::${String(date || '').trim()}`;
}

function readDailyRowNormalized(raw = {}, fallbackDate = '') {
  const cell = raw.cell && typeof raw.cell === 'object' ? raw.cell : raw;
  const code = normalizeCodeUi(cell.code ?? raw.code ?? '');
  const overtime = normalizeOtUi(cell.overtime ?? raw.overtime ?? 0);
  const overtimeReason = String(cell.overtimeReason ?? raw.overtimeReason ?? '').trim();
  const note = String(cell.note ?? raw.note ?? '').trim();
  const kind = String(cell.kind ?? raw.kind ?? '');
  const isOffDay = kind === 'OFF_DAY' || code === 'OFF';
  const isFuture = Boolean(cell.isFuture ?? raw.isFuture);
  const openRequests = Array.isArray(raw.openRequests) ? raw.openRequests.filter((r) => r && r.status !== 'RESOLVED') : [];
  return {
    staffId: String(raw.staffId || '').trim().toUpperCase(),
    name: String(raw.name || raw.fullName || raw.email || '').trim(),
    email: String(raw.email || '').trim().toLowerCase(),
    role: String(raw.role || raw.roleLabel || '').trim(),
    attendanceOffice: normalizeOfficeUi(raw.attendanceOffice || ''),
    attendanceOfficeLabel: getOfficeLabelUi(raw.attendanceOffice, raw.attendanceOfficeLabel || ''),
    date: String(raw.date || cell.date || fallbackDate || '').trim(),
    code: isOffDay ? 'OFF' : code,
    overtime,
    overtimeReason,
    note,
    kind,
    eventLabel: String(cell.eventLabel ?? raw.eventLabel ?? '').trim(),
    isUnpublishedDuty: Boolean(cell.isUnpublishedDuty ?? raw.isUnpublishedDuty),
    isOffDay,
    isFuture,
    editable: Boolean(raw.editable === true && !isOffDay && !isFuture),
    otEditable: Boolean(raw.otEditable === true && !isFuture),
    openRequests,
    leaveRemainingDays: raw.leaveRemainingDays !== undefined ? raw.leaveRemainingDays : null
  };
}

function getEffectiveDailyCell(row, dirtyMap) {
  const key = cellDirtyKey(row.staffId, row.date);
  const d = dirtyMap.get(key);
  if (!d) {
    return {
      code: row.code,
      overtime: row.overtime,
      overtimeReason: row.overtimeReason,
      note: row.note,
      isDirty: false
    };
  }
  return {
    code: d.code,
    overtime: d.overtime,
    overtimeReason: d.overtimeReason,
    note: d.note,
    isDirty: true
  };
}

function getEffectiveMonthlyCell(row, cell, dirtyMap) {
  const key = cellDirtyKey(row.staffId, cell.date);
  const d = dirtyMap.get(key);
  if (!d) {
    return {
      ...cell,
      code: normalizeCodeUi(cell.code) || (cell.code === 'OFF' ? 'OFF' : String(cell.code || '')),
      overtime: normalizeOtUi(cell.overtime),
      overtimeReason: String(cell.overtimeReason || '').trim(),
      note: String(cell.note || '').trim(),
      isDirty: false
    };
  }
  const code = d.code;
  return {
    ...cell,
    code,
    overtime: d.overtime,
    overtimeReason: d.overtimeReason,
    note: d.note,
    creditWork: code === 'X' ? 1 : (code === 'X/2' ? 0.5 : 0),
    creditUnpaid: code === 'K' ? 1 : 0,
    creditHoliday: code === 'NL' ? 1 : 0,
    creditLeave: code === 'P' ? 1 : 0,
    creditPaid: (code === 'X' || code === 'P' || code === 'NL') ? 1 : (code === 'X/2' ? 0.5 : 0),
    isDirty: true
  };
}

function computeLiveMonthlyRowTotals(row, daysMeta, dirtyMap) {
  const metaList = Array.isArray(daysMeta) && daysMeta.length ? daysMeta : [];
  let actual = 0;
  let unpaid = 0;
  let holiday = 0;
  let leave = 0;
  let ot = 0;
  let hasAnyDirty = false;
  let hasException = false;
  let hasOt = false;

  for (const dm of metaList) {
    const rawCell = row.daysByDate?.[dm.date]
      || (Array.isArray(row.cells) ? row.cells.find((c) => c.date === dm.date) : null);
    if (!rawCell) continue;
    const eff = getEffectiveMonthlyCell(row, rawCell, dirtyMap);
    if (eff.isDirty) hasAnyDirty = true;
    if (eff.overtime > 0) hasOt = true;
    if (!eff.isFuture && eff.kind !== 'OFF_DAY' && eff.source !== 'inactive') {
      if (eff.code === 'X') actual += 1;
      else if (eff.code === 'X/2') { actual += 0.5; hasException = true; }
      else if (eff.code === 'K') { unpaid += 1; hasException = true; }
      else if (eff.code === 'P') { leave += 1; hasException = true; }
      else if (eff.code === 'NL') { holiday += 1; hasException = true; }
      ot += normalizeOtUi(eff.overtime);
    }
  }
  if (!hasAnyDirty && !metaList.length) {
    return {
      actualWorkDays: Number(row.actualWorkDays) || 0,
      unpaidLeaveDays: Number(row.unpaidLeaveDays) || 0,
      holidayDays: Number(row.holidayDays) || 0,
      annualLeaveDays: Number(row.annualLeaveDays) || 0,
      overtimeDays: Number(row.overtimeDays) || 0,
      paidDays: Number(row.paidDays) || 0,
      standardDays: Number(row.standardDays) || 0,
      hasException: false,
      hasOt: (Number(row.overtimeDays) || 0) > 0,
      hasAnyDirty: false
    };
  }
  if (!hasAnyDirty) {
    return {
      actualWorkDays: Number(row.actualWorkDays) || 0,
      unpaidLeaveDays: Number(row.unpaidLeaveDays) || 0,
      holidayDays: Number(row.holidayDays) || 0,
      annualLeaveDays: Number(row.annualLeaveDays) || 0,
      overtimeDays: Number(row.overtimeDays) || 0,
      paidDays: Number(row.paidDays) || 0,
      standardDays: Number(row.standardDays) || 0,
      hasException,
      hasOt: hasOt || (Number(row.overtimeDays) || 0) > 0,
      hasAnyDirty: false
    };
  }
  const actualR = roundHalfStepUi(actual);
  const unpaidR = roundHalfStepUi(unpaid);
  const holidayR = roundHalfStepUi(holiday);
  const leaveR = roundHalfStepUi(leave);
  const otR = roundHalfStepUi(ot);
  const paidR = roundHalfStepUi(actualR + holidayR + leaveR);
  return {
    actualWorkDays: actualR,
    unpaidLeaveDays: unpaidR,
    holidayDays: holidayR,
    annualLeaveDays: leaveR,
    overtimeDays: otR,
    paidDays: paidR,
    standardDays: Number(row.standardDays) || 0,
    hasException,
    hasOt,
    hasAnyDirty: true
  };
}

function getToneClassForCode(code) {
  const def = ATTENDANCE_CODE_MAP_UI[code];
  return def ? def.tone : 'off';
}

function getCodeDisplayShort(code) {
  if (code === 'OFF') return '–';
  if (code === 'X/2') return '½';
  return code || '';
}

function getCodeDisplayDaily(code, isOffDay = false, isFuture = false, isUnpublishedDuty = false) {
  if (isUnpublishedDuty) return 'Chưa công bố';
  if (isOffDay || code === 'OFF') return 'Nghỉ';
  if (isFuture && code === 'NL') return 'NL';
  if (isFuture && !code) return 'Chưa đến ngày';
  const def = ATTENDANCE_CODE_MAP_UI[code];
  if (def) return def.dailyLabel;
  return code || 'Chưa chấm';
}

function getCodeDisplayCalendar(code, isOffDay = false, isFuture = false, isUnpublishedDuty = false) {
  if (isUnpublishedDuty) return 'Chưa công bố';
  if (isOffDay || code === 'OFF') return 'Nghỉ';
  if (isFuture && code === 'NL') return 'NL';
  if (isFuture) return '';
  if (code === 'X') return 'Đủ công';
  if (code === 'X/2') return '½ công';
  if (code === 'P') return 'P';
  if (code === 'K') return 'K';
  if (code === 'NL') return 'NL';
  return code || '';
}

function positionFloatingPopover(popoverEl, anchorEl, doc, preferredWidth = 260) {
  if (!popoverEl || !doc) return;
  const win = doc.defaultView || globalThis;
  const vw = Number(win?.innerWidth) || 1366;
  const vh = Number(win?.innerHeight) || 768;

  if (vw <= 640) {
    popoverEl.classList.add('is-sheet');
    popoverEl.style.left = '';
    popoverEl.style.top = '';
    popoverEl.style.bottom = '';
    popoverEl.style.width = '';
    return;
  }

  const rect = anchorEl && typeof anchorEl.getBoundingClientRect === 'function'
    ? anchorEl.getBoundingClientRect()
    : null;
  if (!rect || (rect.width === 0 && rect.height === 0)) {
    popoverEl.classList.add('is-sheet');
    return;
  }

  popoverEl.classList.remove('is-sheet');
  const popW = Math.min(preferredWidth, vw - 16);
  let left = rect.left;
  if (left + popW > vw - 10) {
    left = Math.max(10, vw - popW - 10);
  }
  left = Math.max(10, left);

  const spaceBelow = vh - rect.bottom;
  const estHeight = 270;
  popoverEl.style.width = `${popW}px`;
  popoverEl.style.left = `${Math.round(left)}px`;
  if (spaceBelow < estHeight && rect.top > estHeight * 0.6) {
    popoverEl.classList.add('is-flip-up');
    popoverEl.style.top = 'auto';
    popoverEl.style.bottom = `${Math.max(10, Math.round(vh - rect.top + 6))}px`;
  } else {
    popoverEl.classList.remove('is-flip-up');
    popoverEl.style.bottom = 'auto';
    popoverEl.style.top = `${Math.max(10, Math.round(rect.bottom + 6))}px`;
  }
}

export async function mountOpsAttendanceView(container, ctx = {}, routeParams = {}) {
  const doc = ctx?.doc || container?.ownerDocument || globalThis.document;
  const client = ctx?.client || null;
  const onToast = typeof ctx?.onToast === 'function' ? ctx.onToast : () => {};
  ensureAttendanceStylesheet(doc);

  let isDestroyed = false;
  let loadSeq = 0;
  let embeddedPayrollCleanup = null;
  let embeddedPayrollMountSeq = 0;
  const tabSeq = { my_attendance: 0, daily: 0, monthly: 0, leave: 0, reconcile: 0 };

  function unmountEmbeddedPayrollSubView() {
    embeddedPayrollMountSeq += 1;
    if (typeof embeddedPayrollCleanup === 'function') {
      try { embeddedPayrollCleanup(); } catch { /* noop */ }
    }
    embeddedPayrollCleanup = null;
  }

  const sysConfig = ctx?.sysConfig || ctx?.bootstrap?.config || null;
  const initialToday = getCurrentVnDateIsoUi();
  const initialYm = isValidYmUi(routeParams?.ym) ? String(routeParams.ym).trim() : initialToday.slice(0, 7);
  const initialYear = Number(initialYm.split('-')[0]) || 2027;
  const initialActor = ctx?.actor && typeof ctx.actor === 'object' ? ctx.actor : {};
  const initialTabs = resolveAttendanceTabsUi(initialActor, sysConfig);
  const requestedRouteTab = String(routeParams?.tab || '').trim().toLowerCase();

  function pickFallbackDefaultTab(tabs, caps) {
    if (!tabs.length) return '';
    if (caps?.defaultTab && tabs.includes(caps.defaultTab)) return caps.defaultTab;
    const canRec = Boolean(caps?.canReconcileAttendance || caps?.canCloseCompanyAttendance);
    if (tabs.includes('monthly') && canRec) return 'monthly';
    if (tabs.includes('daily')) return 'daily';
    if (tabs.includes('my_attendance')) return 'my_attendance';
    if (tabs.includes('duty')) return 'duty';
    return tabs[0] || '';
  }

  const state = {
    ym: initialYm,
    todayVnIso: initialToday,
    actor: initialActor,
    capabilities: {
      staffId: String(initialActor.staffId || '').trim().toUpperCase(),
      name: String(initialActor.name || initialActor.email || '').trim(),
      email: String(initialActor.email || '').trim().toLowerCase(),
      attendanceViewScope: normalizeScopeUi(initialActor.attendanceViewScope ?? initialActor.permissions?.attendanceViewScope),
      attendanceOffice: normalizeOfficeUi(initialActor.attendanceOffice ?? initialActor.permissions?.attendanceOffice),
      attendanceMarkOffice: normalizeOfficeUi(initialActor.attendanceMarkOffice ?? initialActor.permissions?.attendanceMarkOffice),
      canEditDutySchedule: canEditDutyScheduleUi(initialActor),
      canMarkAttendance: Boolean(!initialActor.isPersonaReadOnly && readBoolFlagUi(initialActor, 'canMarkAttendance', 'col_CB')),
      canReconcileAttendance: Boolean(!initialActor.isPersonaReadOnly && readBoolFlagUi(initialActor, 'canReconcileAttendance', 'col_CD')),
      canCloseCompanyAttendance: Boolean(!initialActor.isPersonaReadOnly && readBoolFlagUi(initialActor, 'canCloseCompanyAttendance', 'col_CE')),
      canAdjustAnnualLeave: Boolean(!initialActor.isPersonaReadOnly && readBoolFlagUi(initialActor, 'canAdjustAnnualLeave', 'col_CF')),
      isPersonaReadOnly: Boolean(initialActor.isPersonaReadOnly || initialActor.isPilotPersonaReadOnly)
    },
    tabs: initialTabs,
    canEditDuty: canEditDutyScheduleUi(initialActor),
    userPickedTab: Boolean(requestedRouteTab && initialTabs.includes(requestedRouteTab)),
    activeTab: (requestedRouteTab && initialTabs.includes(requestedRouteTab))
      ? requestedRouteTab
      : pickFallbackDefaultTab(initialTabs, initialActor),

    // Shared UI chrome
    pendingConfirm: null,
    activePopover: null, // { type, anchorEl, ... }
    previewModal: null,

    // Tab: duty
    loading: false,
    saving: false,
    errorMessage: '',
    version: 0,
    dutyExists: false,
    dutyPublished: false,
    monthLocked: false,
    closedAt: '',
    closedByName: '',
    saturdays: listSaturdaysInMonthUi(initialYm).map((date) => ({ date, offices: [] })),
    companyEvents: [],
    savedSnapshot: '',
    updatedAt: '',
    updatedByName: '',

    // Tab: my_attendance
    my: {
      ym: initialYm,
      year: initialYear,
      loading: false,
      loaded: false,
      error: '',
      monthLocked: false,
      monthClosure: null,
      dutyScheduleExists: true,
      dutySchedulePublished: true,
      staff: null,
      standardDays: 0,
      daysMeta: [],
      summary: null,
      cells: [],
      leaveLedger: null
    },

    // Tab: daily
    daily: {
      date: isValidIsoDateUi(routeParams?.date) ? String(routeParams.date).trim() : (initialToday.startsWith(initialYm) ? initialToday : `${initialYm}-01`),
      ym: initialYm,
      office: String(routeParams?.office || '').trim(),
      q: '',
      showGuide: false,
      loading: false,
      saving: false,
      loaded: false,
      error: '',
      isFutureDate: false,
      monthLocked: false,
      monthClosure: null,
      dutyScheduleExists: true,
      dutySchedulePublished: true,
      allowedOfficeFilter: false,
      selectedOffice: '',
      rows: [],
      summary: null,
      dirtyMap: new Map()
    },

    // Tab: monthly
    monthly: {
      ym: initialYm,
      office: String(routeParams?.office || '').trim(),
      q: '',
      filters: { exceptionOnly: false, mismatchOnly: false, overtimeOnly: false },
      loading: false,
      saving: false,
      exporting: false,
      loaded: false,
      error: '',
      monthLocked: false,
      monthClosure: null,
      dutyScheduleExists: true,
      dutySchedulePublished: true,
      standardWorkdaysByOffice: {},
      daysMeta: [],
      allowedOfficeFilter: false,
      selectedOffice: '',
      editableOffice: '',
      rows: [],
      totalCount: 0,
      dirtyMap: new Map()
    },

    // Tab: leave
    leave: {
      year: initialYear,
      office: '',
      q: '',
      loading: false,
      loaded: false,
      error: '',
      rows: [],
      savingStartStaffId: '',
      draftStartDates: new Map(),
      modal: null // { staffRow, deltaStr, effectiveDate, reason, saving, error, readOnly }
    },

    // Tab: reconcile
    reconcile: {
      ym: initialYm,
      office: String(routeParams?.office || '').trim(),
      status: 'all', // 'all' | 'KHOP' | 'CHUA_KHOP'
      q: '',
      loading: false,
      saving: false,
      exporting: false,
      loaded: false,
      error: '',
      dutyScheduleExists: true,
      monthLocked: false,
      monthClosure: null,
      counts: { total: 0, matched: 0, unmatched: 0 },
      rows: [],
      canCloseNow: false,
      blockedReasons: [],
      closeModalOpen: false,
      manualNotes: new Map(),
      resolvingReqId: ''
    }
  };
  state.savedSnapshot = serializeDutyDraft(state.saturdays, state.companyEvents);

  function isDutyDirty() {
    return serializeDutyDraft(state.saturdays, state.companyEvents) !== state.savedSnapshot;
  }

  function getTabDirtyCount(tabKey = state.activeTab) {
    if (tabKey === 'duty') return isDutyDirty() ? 1 : 0;
    if (tabKey === 'daily') return state.daily.dirtyMap.size;
    if (tabKey === 'monthly') return state.monthly.dirtyMap.size;
    return 0;
  }

  function clearTabDirty(tabKey) {
    if (tabKey === 'duty') {
      state.savedSnapshot = serializeDutyDraft(state.saturdays, state.companyEvents);
    } else if (tabKey === 'daily') {
      state.daily.dirtyMap.clear();
    } else if (tabKey === 'monthly') {
      state.monthly.dirtyMap.clear();
    }
  }

  function guardUnsaved(tabKey, onProceed, customMsg = '') {
    const count = getTabDirtyCount(tabKey);
    if (count <= 0) {
      onProceed();
      return;
    }
    state.activePopover = null;
    state.pendingConfirm = {
      message: customMsg || (tabKey === 'duty'
        ? 'Lịch trực hiện có thay đổi chưa lưu. Anh/chị muốn bỏ thay đổi để chuyển?'
        : `Còn ${count} thay đổi chưa lưu. Anh/chị muốn tiếp tục mà không lưu?`),
      onProceed: () => {
        clearTabDirty(tabKey);
        state.pendingConfirm = null;
        onProceed();
      }
    };
    render();
  }

  function closePreviewModal() {
    if (state.previewModal?.revokeNeeded && state.previewModal?.previewUrl && typeof URL?.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(state.previewModal.previewUrl); } catch { /* noop */ }
    }
    state.previewModal = null;
  }

  function closePopover(shouldRender = true) {
    if (!state.activePopover) return;
    state.activePopover = null;
    if (shouldRender) render();
  }

  function applyScheduleData(scheduleObj, ym) {
    const safeYm = isValidYmUi(scheduleObj?.ym) ? scheduleObj.ym : ym;
    const rawSats = Array.isArray(scheduleObj?.saturdays) && scheduleObj.saturdays.length
      ? cloneSaturdays(scheduleObj.saturdays)
      : listSaturdaysInMonthUi(safeYm).map((date) => ({ date, offices: [] }));
    const rawEvents = cloneEvents(scheduleObj?.companyEvents || []);
    const existsFlag = Boolean(scheduleObj?.exists === true || Number(scheduleObj?.version) > 0);
    const publishedFlag = scheduleObj?.published === true
      || (scheduleObj?.published !== false && existsFlag);
    state.ym = safeYm;
    state.version = Number(scheduleObj?.version) || 0;
    state.dutyExists = existsFlag;
    state.dutyPublished = publishedFlag;
    state.monthLocked = Boolean(scheduleObj?.monthClosure?.locked === true);
    state.closedAt = String(scheduleObj?.monthClosure?.closedAt || '');
    state.closedByName = String(scheduleObj?.monthClosure?.closedByName || '');
    state.saturdays = rawSats;
    state.companyEvents = rawEvents;
    state.updatedAt = String(scheduleObj?.updatedAt || '');
    state.updatedByName = String(scheduleObj?.updatedByName || '');
    state.savedSnapshot = serializeDutyDraft(state.saturdays, state.companyEvents);
  }

  /* ==================== GLOBAL DISMISS LISTENERS (ESCAPE + OUTSIDE CLICK) ==================== */
  function handleDocKeyDown(ev) {
    if (isDestroyed) return;
    if (ev.key === 'Escape') {
      if (state.activePopover) {
        ev.preventDefault();
        closePopover(true);
      } else if (state.leave.modal && !state.leave.modal.saving) {
        ev.preventDefault();
        state.leave.modal = null;
        render();
      } else if (state.reconcile.closeModalOpen && !state.reconcile.saving) {
        ev.preventDefault();
        state.reconcile.closeModalOpen = false;
        render();
      } else if (state.previewModal) {
        ev.preventDefault();
        closePreviewModal();
        render();
      }
    }
  }

  function handleDocClick(ev) {
    if (isDestroyed || !state.activePopover) return;
    const target = ev.target;
    if (target && typeof target.closest === 'function') {
      if (target.closest('[data-ops-att-popover-box="1"]') || target.closest('[data-ops-att-popover-trigger="1"]')) {
        return;
      }
    }
    closePopover(true);
  }

  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('keydown', handleDocKeyDown);
    doc.addEventListener('click', handleDocClick);
  }

  /* ==================== DATA LOADERS ==================== */
  async function loadActiveTabData(force = false) {
    if (isDestroyed || !state.activeTab) return;
    if (state.activeTab === 'duty') {
      if (force) await loadDutyMonth(state.ym);
      return;
    }
    if (state.activeTab === 'my_attendance') {
      if (force || !state.my.loaded) await loadMyAttendance(state.my.ym);
      return;
    }
    if (state.activeTab === 'daily') {
      if (force || !state.daily.loaded) await loadDailyAttendance(state.daily.date, state.daily.office);
      return;
    }
    if (state.activeTab === 'monthly') {
      if (force || !state.monthly.loaded) await loadMonthlyAttendance(state.monthly.ym, state.monthly.office);
      return;
    }
    if (state.activeTab === 'leave') {
      if (force || !state.leave.loaded) await loadLeaveLedger(state.leave.year, state.leave.office);
      return;
    }
    if (state.activeTab === 'reconcile') {
      if (force || !state.reconcile.loaded) await loadReconcile(state.reconcile.ym, state.reconcile.office, state.reconcile.status);
    }
  }

  async function loadBootstrap(ym) {
    if (!client || typeof client.getAttendanceBootstrap !== 'function') {
      state.loading = false;
      render();
      return;
    }
    const seq = ++loadSeq;
    state.loading = true;
    state.errorMessage = '';
    render();
    try {
      const res = await client.getAttendanceBootstrap({ ym });
      if (isDestroyed || seq !== loadSeq) return;

      if (res?.todayVnIso && isValidIsoDateUi(res.todayVnIso)) {
        state.todayVnIso = res.todayVnIso;
        if (!routeParams?.date && res.todayVnIso.startsWith(ym)) {
          state.daily.date = res.todayVnIso;
        }
      }

      const cap = res?.capabilities || res?.actor || {};
      const payrollGateEnabled = res?.gates?.payrollEnabledEffective !== false;
      const mergedActorForPayroll = {
        ...initialActor,
        ...cap,
        permissions: {
          ...(initialActor?.permissions && typeof initialActor.permissions === 'object' ? initialActor.permissions : {}),
          ...(cap?.permissions && typeof cap.permissions === 'object' ? cap.permissions : {})
        }
      };
      const canSeeCompanyPayroll = Boolean(
        payrollGateEnabled
        && canViewCompanyPayrollTabUi(mergedActorForPayroll, sysConfig)
      );
      const canSeePayslip = Boolean(
        payrollGateEnabled
        && (cap.canViewPersonalPayslip === true
          || cap.canViewOwnPayslip === true
          || canViewPersonalPayslipTabUi(initialActor, sysConfig))
      );
      if (Array.isArray(cap.tabs)) {
        const baseTabs = cap.tabs.filter((k) => Boolean(ATTENDANCE_TAB_DEFS_UI[k]));
        if (canSeeCompanyPayroll && !baseTabs.includes('company_payroll')) {
          const payslipIdx = baseTabs.indexOf('my_payslip');
          if (payslipIdx >= 0) baseTabs.splice(payslipIdx, 0, 'company_payroll');
          else baseTabs.push('company_payroll');
        }
        if (canSeePayslip && baseTabs.length > 0 && !baseTabs.includes('my_payslip')) {
          baseTabs.push('my_payslip');
        }
        state.tabs = baseTabs;
      }
      if (cap.canEditDutySchedule !== undefined) {
        state.canEditDuty = Boolean(cap.canEditDutySchedule);
      }
      state.capabilities = {
        ...state.capabilities,
        ...cap,
        canViewCompanyPayroll: canSeeCompanyPayroll,
        canEditDutySchedule: Boolean(cap.canEditDutySchedule ?? state.canEditDuty),
        canMarkAttendance: Boolean(cap.canMarkAttendance ?? state.capabilities.canMarkAttendance),
        canReconcileAttendance: Boolean(cap.canReconcileAttendance ?? state.capabilities.canReconcileAttendance),
        canCloseCompanyAttendance: Boolean(cap.canCloseCompanyAttendance ?? state.capabilities.canCloseCompanyAttendance),
        canAdjustAnnualLeave: Boolean(cap.canAdjustAnnualLeave ?? state.capabilities.canAdjustAnnualLeave),
        isPersonaReadOnly: Boolean(cap.isPersonaReadOnly ?? state.capabilities.isPersonaReadOnly),
        attendanceMarkOffice: normalizeOfficeUi(cap.attendanceMarkOffice ?? state.capabilities.attendanceMarkOffice),
        attendanceOffice: normalizeOfficeUi(cap.attendanceOffice ?? state.capabilities.attendanceOffice),
        attendanceViewScope: normalizeScopeUi(cap.attendanceViewScope ?? state.capabilities.attendanceViewScope)
      };
      state.actor = { ...state.actor, ...state.capabilities };

      if (!state.userPickedTab) {
        if (requestedRouteTab && state.tabs.includes(requestedRouteTab)) {
          state.activeTab = requestedRouteTab;
        } else {
          state.activeTab = pickFallbackDefaultTab(state.tabs, state.capabilities);
        }
      } else if (!state.tabs.includes(state.activeTab)) {
        state.activeTab = pickFallbackDefaultTab(state.tabs, state.capabilities);
      }

      if (res?.dutySchedule) {
        applyScheduleData(res.dutySchedule, ym);
      } else {
        applyScheduleData({ ym, saturdays: [], companyEvents: [], version: 0 }, ym);
      }
      state.loading = false;
      render();

      if (state.activeTab && state.activeTab !== 'duty') {
        await loadActiveTabData(false);
      }
    } catch (err) {
      if (isDestroyed || seq !== loadSeq) return;
      state.loading = false;
      state.errorMessage = err?.message || 'Không thể tải dữ liệu Chấm công & Lịch trực.';
      render();
    }
  }

  async function loadDutyMonth(ym) {
    state.ym = ym;
    if (!client || typeof client.getDutySchedule !== 'function') {
      applyScheduleData({ ym, saturdays: [], companyEvents: [], version: 0 }, ym);
      render();
      return;
    }
    const seq = ++loadSeq;
    state.loading = true;
    state.errorMessage = '';
    render();
    try {
      const res = await client.getDutySchedule({ ym });
      if (isDestroyed || seq !== loadSeq) return;
      if (res?.canEditDutySchedule !== undefined) {
        state.canEditDuty = Boolean(res.canEditDutySchedule);
        state.capabilities.canEditDutySchedule = state.canEditDuty;
      }
      applyScheduleData(res?.schedule || { ym }, ym);
      state.loading = false;
      render();
    } catch (err) {
      if (isDestroyed || seq !== loadSeq) return;
      state.loading = false;
      state.errorMessage = err?.message || 'Không thể tải lịch trực tháng đã chọn.';
      render();
    }
  }

  async function loadMyAttendance(ym) {
    const cleanYm = isValidYmUi(ym) ? ym : state.todayVnIso.slice(0, 7);
    state.my.ym = cleanYm;
    if (!client || typeof client.getMyAttendance !== 'function') {
      state.my.error = 'Chưa sẵn sàng kết nối API Công của tôi.';
      state.my.loading = false;
      render();
      return;
    }
    const seq = ++tabSeq.my_attendance;
    state.my.loading = true;
    state.my.error = '';
    render();
    try {
      const res = await client.getMyAttendance({ ym: cleanYm });
      if (isDestroyed || seq !== tabSeq.my_attendance) return;
      if (res?.todayVnIso && isValidIsoDateUi(res.todayVnIso)) state.todayVnIso = res.todayVnIso;
      state.my.ym = res?.ym || cleanYm;
      state.my.year = Number(res?.year) || Number(cleanYm.split('-')[0]) || 2027;
      state.my.monthLocked = Boolean(res?.monthLocked);
      state.my.monthClosure = res?.monthClosure || null;
      state.my.dutyScheduleExists = res?.dutyScheduleExists !== false;
      state.my.dutySchedulePublished = res?.dutySchedulePublished !== undefined
        ? Boolean(res.dutySchedulePublished)
        : state.my.dutyScheduleExists;
      state.my.staff = res?.staff || null;
      state.my.standardDays = Number(res?.standardDays ?? res?.summary?.standardDays ?? 0);
      state.my.daysMeta = Array.isArray(res?.daysMeta) ? res.daysMeta : [];
      state.my.summary = res?.summary || null;
      state.my.cells = Array.isArray(res?.cells) ? res.cells : [];
      state.my.leaveLedger = res?.leaveLedger || null;
      state.my.loaded = true;
      state.my.loading = false;
      render();
    } catch (err) {
      if (isDestroyed || seq !== tabSeq.my_attendance) return;
      state.my.loading = false;
      state.my.error = err?.message || 'Không thể tải dữ liệu Công của tôi.';
      render();
    }
  }

  async function loadDailyAttendance(date, office = state.daily.office) {
    const cleanDate = isValidIsoDateUi(date) ? date : state.todayVnIso;
    state.daily.date = cleanDate;
    state.daily.ym = cleanDate.slice(0, 7);
    state.daily.office = office || '';
    if (!client || typeof client.getDailyAttendance !== 'function') {
      state.daily.error = 'Chưa sẵn sàng kết nối API Chấm công ngày.';
      state.daily.loading = false;
      render();
      return;
    }
    const seq = ++tabSeq.daily;
    state.daily.loading = true;
    state.daily.error = '';
    render();
    try {
      const res = await client.getDailyAttendance({
        date: cleanDate,
        office: state.daily.office
      });
      if (isDestroyed || seq !== tabSeq.daily) return;
      if (res?.todayVnIso && isValidIsoDateUi(res.todayVnIso)) state.todayVnIso = res.todayVnIso;
      state.daily.date = res?.date || cleanDate;
      state.daily.ym = res?.ym || cleanDate.slice(0, 7);
      state.daily.isFutureDate = Boolean(res?.isFutureDate);
      state.daily.monthLocked = Boolean(res?.monthLocked);
      state.daily.monthClosure = res?.monthClosure || null;
      state.daily.dutyScheduleExists = res?.dutyScheduleExists !== false;
      state.daily.dutySchedulePublished = res?.dutySchedulePublished !== undefined
        ? Boolean(res.dutySchedulePublished)
        : state.daily.dutyScheduleExists;
      state.daily.allowedOfficeFilter = Boolean(res?.allowedOfficeFilter);
      state.daily.selectedOffice = String(res?.selectedOffice ?? state.daily.office);
      state.daily.rows = (Array.isArray(res?.rows) ? res.rows : []).map((r) => readDailyRowNormalized(r, state.daily.date));
      state.daily.summary = res?.summary || null;
      state.daily.loaded = true;
      state.daily.loading = false;
      render();
    } catch (err) {
      if (isDestroyed || seq !== tabSeq.daily) return;
      state.daily.loading = false;
      state.daily.error = err?.message || 'Không thể tải danh sách chấm công ngày.';
      render();
    }
  }

  async function loadMonthlyAttendance(ym, office = state.monthly.office) {
    const cleanYm = isValidYmUi(ym) ? ym : state.todayVnIso.slice(0, 7);
    state.monthly.ym = cleanYm;
    state.monthly.office = office || '';
    if (!client || typeof client.getMonthlyAttendance !== 'function') {
      state.monthly.error = 'Chưa sẵn sàng kết nối API Bảng công tháng.';
      state.monthly.loading = false;
      render();
      return;
    }
    const seq = ++tabSeq.monthly;
    state.monthly.loading = true;
    state.monthly.error = '';
    render();
    try {
      const res = await client.getMonthlyAttendance({
        ym: cleanYm,
        office: state.monthly.office
      });
      if (isDestroyed || seq !== tabSeq.monthly) return;
      if (res?.todayVnIso && isValidIsoDateUi(res.todayVnIso)) state.todayVnIso = res.todayVnIso;
      state.monthly.ym = res?.ym || cleanYm;
      state.monthly.monthLocked = Boolean(res?.monthLocked);
      state.monthly.monthClosure = res?.monthClosure || null;
      state.monthly.dutyScheduleExists = res?.dutyScheduleExists !== false;
      state.monthly.dutySchedulePublished = res?.dutySchedulePublished !== undefined
        ? Boolean(res.dutySchedulePublished)
        : state.monthly.dutyScheduleExists;
      state.monthly.standardWorkdaysByOffice = res?.standardWorkdaysByOffice || {};
      state.monthly.daysMeta = Array.isArray(res?.daysMeta) ? res.daysMeta : [];
      state.monthly.allowedOfficeFilter = Boolean(res?.allowedOfficeFilter);
      state.monthly.selectedOffice = String(res?.selectedOffice ?? state.monthly.office);
      state.monthly.editableOffice = normalizeOfficeUi(res?.editableOffice || '');
      state.monthly.rows = Array.isArray(res?.rows) ? res.rows : [];
      state.monthly.totalCount = Number(res?.totalCount ?? state.monthly.rows.length);
      state.monthly.loaded = true;
      state.monthly.loading = false;
      render();
    } catch (err) {
      if (isDestroyed || seq !== tabSeq.monthly) return;
      state.monthly.loading = false;
      state.monthly.error = err?.message || 'Không thể tải Bảng công tháng.';
      render();
    }
  }

  async function loadLeaveLedger(year, office = state.leave.office) {
    const cleanYear = Math.floor(Number(year) || Number(state.todayVnIso.slice(0, 4)) || 2027);
    state.leave.year = cleanYear;
    state.leave.office = office || '';
    if (!client || typeof client.getLeaveLedger !== 'function') {
      state.leave.error = 'Chưa sẵn sàng kết nối API Phép năm.';
      state.leave.loading = false;
      render();
      return;
    }
    const seq = ++tabSeq.leave;
    state.leave.loading = true;
    state.leave.error = '';
    render();
    try {
      const res = await client.getLeaveLedger({
        year: cleanYear,
        office: state.leave.office
      });
      if (isDestroyed || seq !== tabSeq.leave) return;
      state.leave.year = Number(res?.year) || cleanYear;
      state.leave.rows = Array.isArray(res?.rows) ? res.rows : [];
      state.leave.loaded = true;
      state.leave.loading = false;
      render();
    } catch (err) {
      if (isDestroyed || seq !== tabSeq.leave) return;
      state.leave.loading = false;
      state.leave.error = err?.message || 'Không thể tải sổ Phép năm.';
      render();
    }
  }

  async function loadReconcile(ym, office = state.reconcile.office, status = state.reconcile.status) {
    const cleanYm = isValidYmUi(ym) ? ym : state.todayVnIso.slice(0, 7);
    state.reconcile.ym = cleanYm;
    state.reconcile.office = office || '';
    state.reconcile.status = status || 'all';
    if (!client || typeof client.getAttendanceReconcile !== 'function') {
      state.reconcile.error = 'Chưa sẵn sàng kết nối API Đối soát & chốt công.';
      state.reconcile.loading = false;
      render();
      return;
    }
    const seq = ++tabSeq.reconcile;
    state.reconcile.loading = true;
    state.reconcile.error = '';
    render();
    try {
      const statusParam = state.reconcile.status === 'all' ? '' : state.reconcile.status;
      const res = await client.getAttendanceReconcile({
        ym: cleanYm,
        office: state.reconcile.office,
        status: statusParam
      });
      if (isDestroyed || seq !== tabSeq.reconcile) return;
      if (res?.todayVnIso && isValidIsoDateUi(res.todayVnIso)) state.todayVnIso = res.todayVnIso;
      state.reconcile.ym = res?.ym || cleanYm;
      state.reconcile.dutyScheduleExists = res?.dutyScheduleExists !== false;
      state.reconcile.dutySchedulePublished = res?.dutySchedulePublished !== undefined
        ? Boolean(res.dutySchedulePublished)
        : state.reconcile.dutyScheduleExists;
      state.reconcile.monthLocked = Boolean(res?.monthLocked);
      state.reconcile.monthClosure = res?.monthClosure || null;
      const rows = Array.isArray(res?.rows) ? res.rows : [];
      state.reconcile.rows = rows;
      state.reconcile.counts = res?.counts && typeof res.counts === 'object'
        ? {
          total: Number(res.counts.total ?? rows.length),
          matched: Number(res.counts.matched ?? rows.filter((r) => r.status === 'KHOP').length),
          unmatched: Number(res.counts.unmatched ?? rows.filter((r) => r.status !== 'KHOP').length)
        }
        : {
          total: rows.length,
          matched: rows.filter((r) => r.status === 'KHOP').length,
          unmatched: rows.filter((r) => r.status !== 'KHOP').length
        };
      state.reconcile.canCloseNow = Boolean(res?.canCloseNow);
      state.reconcile.blockedReasons = Array.isArray(res?.blockedReasons) ? res.blockedReasons : [];
      state.reconcile.loaded = true;
      state.reconcile.loading = false;
      render();
    } catch (err) {
      if (isDestroyed || seq !== tabSeq.reconcile) return;
      state.reconcile.loading = false;
      state.reconcile.error = err?.message || 'Không thể tải danh sách Đối soát công.';
      render();
    }
  }

  /* ==================== ACTION HANDLERS ==================== */
  async function handleSaveDuty() {
    if (!state.canEditDuty || state.monthLocked || state.saving || !isDutyDirty()) return;
    if (!client || typeof client.saveDutySchedule !== 'function') return;

    state.saving = true;
    state.errorMessage = '';
    render();
    try {
      const res = await client.saveDutySchedule({
        ym: state.ym,
        expectedVersion: state.version,
        saturdays: state.saturdays,
        companyEvents: state.companyEvents
      });
      if (isDestroyed) return;
      if (res?.schedule) {
        applyScheduleData(res.schedule, state.ym);
      } else {
        state.version += 1;
        state.savedSnapshot = serializeDutyDraft(state.saturdays, state.companyEvents);
      }
      state.daily.loaded = false;
      state.monthly.loaded = false;
      state.my.loaded = false;
      state.reconcile.loaded = false;
      state.pendingConfirm = null;
      state.saving = false;
      onToast(`Đã lưu Lịch trực ${formatMonthVi(state.ym)}.`, 'success');
      render();
    } catch (err) {
      if (isDestroyed) return;
      state.saving = false;
      const errCode = String(err?.code || '');
      if (err?.status === 409 && errCode === 'ATTENDANCE_MONTH_LOCKED') {
        state.errorMessage = 'Tháng này đã chốt công toàn công ty nên không thể sửa Lịch trực.';
        onToast(state.errorMessage, 'error');
        await loadDutyMonth(state.ym);
        return;
      }
      if (err?.status === 409 && errCode === 'DUTY_SCHEDULE_STALE_VERSION') {
        state.errorMessage = 'Lịch trực vừa được cập nhật ở phiên khác. Hệ thống đã tải lại bản mới nhất.';
        onToast(state.errorMessage, 'warning');
        await loadDutyMonth(state.ym);
        return;
      }
      state.errorMessage = err?.message || 'Không thể lưu Lịch trực. Vui lòng thử lại.';
      onToast(state.errorMessage, 'error');
      render();
    }
  }

  function handleCopyPosterImage() {
    const canvas = renderDutyScheduleCanvas({
      ym: state.ym,
      saturdays: state.saturdays,
      published: state.dutyPublished,
      doc
    });
    copyDutyScheduleCanvas3Tier({
      canvas,
      ym: state.ym,
      doc,
      onFallbackPreview: ({ previewUrl, fileName, revokeNeeded }) => {
        closePreviewModal();
        state.previewModal = { previewUrl, fileName, revokeNeeded };
        render();
      }
    }).then((res) => {
      if (isDestroyed) return;
      if (res?.tier === 1 || res?.tier === 2) {
        onToast('Đã sao chép ảnh lịch trực (1240x700) — sẵn sàng dán vào Zalo.', 'success');
      } else {
        onToast('Trình duyệt không hỗ trợ dán ảnh trực tiếp. Đã tạo ảnh PNG để tải hoặc nhấn giữ lưu.', 'info');
      }
    }).catch(() => {
      if (!isDestroyed) {
        onToast('Không thể tạo ảnh lịch trực. Vui lòng thử lại.', 'error');
      }
    });
  }

  function toggleSaturdayOffice(satDate, officeCode, checked) {
    if (!state.canEditDuty || state.monthLocked || state.saving) return;
    const row = state.saturdays.find((s) => s.date === satDate);
    if (!row) return;
    const set = new Set(row.offices);
    if (checked) set.add(officeCode);
    else set.delete(officeCode);
    row.offices = ['VPHN', 'VPPT', 'VPĐN'].filter((code) => set.has(code));
    render();
  }

  function addCompanyEvent(evDate, evType, evLabel) {
    if (!state.canEditDuty || state.monthLocked || state.saving) return;
    const cleanDate = String(evDate || '').trim();
    const cleanType = String(evType || '').trim().toUpperCase();
    const cleanLabel = String(evLabel || '').trim().slice(0, 120);
    if (!cleanDate || !cleanDate.startsWith(`${state.ym}-`)) {
      onToast(`Vui lòng chọn ngày nằm trong ${formatMonthVi(state.ym)}.`, 'warning');
      return;
    }
    if (!COMPANY_EVENT_TYPE_MAP_UI[cleanType]) {
      onToast('Vui lòng chọn loại sự kiện hợp lệ.', 'warning');
      return;
    }
    const existsIdx = state.companyEvents.findIndex((e) => e.date === cleanDate && e.type === cleanType);
    if (existsIdx >= 0) {
      state.companyEvents[existsIdx] = { date: cleanDate, type: cleanType, label: cleanLabel };
    } else {
      state.companyEvents.push({ date: cleanDate, type: cleanType, label: cleanLabel });
      state.companyEvents.sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));
    }
    render();
  }

  function removeCompanyEvent(idx) {
    if (!state.canEditDuty || state.monthLocked || state.saving) return;
    if (idx < 0 || idx >= state.companyEvents.length) return;
    state.companyEvents.splice(idx, 1);
    render();
  }

  function stageDirtyCell(dirtyMap, origInfo, patch) {
    const key = cellDirtyKey(origInfo.staffId, origInfo.date);
    const prev = dirtyMap.get(key);
    const nextCode = patch.code !== undefined ? patch.code : (prev ? prev.code : origInfo.code);
    const nextOt = patch.overtime !== undefined ? normalizeOtUi(patch.overtime) : (prev ? prev.overtime : origInfo.overtime);
    const nextOtReason = patch.overtimeReason !== undefined
      ? String(patch.overtimeReason).trim()
      : (nextOt === 0 ? '' : (prev ? prev.overtimeReason : origInfo.overtimeReason));
    const nextNote = patch.note !== undefined ? String(patch.note).trim() : (prev ? prev.note : origInfo.note);
    const nextRequestId = patch.requestId !== undefined ? patch.requestId : (prev ? prev.requestId : origInfo.requestId || '');

    const sameAsOrig = (
      nextCode === origInfo.code
      && nextOt === origInfo.overtime
      && nextOtReason === origInfo.overtimeReason
      && nextNote === origInfo.note
    );
    if (sameAsOrig) {
      dirtyMap.delete(key);
    } else {
      dirtyMap.set(key, {
        staffId: origInfo.staffId,
        date: origInfo.date,
        code: nextCode,
        overtime: nextOt,
        overtimeReason: nextOtReason,
        note: nextNote,
        requestId: nextRequestId
      });
    }
  }

  async function handleSaveBatch(tabKey) {
    const targetState = tabKey === 'daily' ? state.daily : state.monthly;
    if (targetState.saving || targetState.monthLocked || !state.capabilities.canMarkAttendance || !targetState.dirtyMap.size) {
      return;
    }
    if (!client || typeof client.saveDailyAttendanceBatch !== 'function') {
      onToast('Chưa sẵn sàng kết nối API lưu chấm công.', 'error');
      return;
    }
    const changes = Array.from(targetState.dirtyMap.values()).map((d) => ({
      staffId: d.staffId,
      date: d.date,
      code: d.code === 'OFF' ? '' : d.code,
      overtime: d.overtime,
      overtimeReason: d.overtime > 0 ? d.overtimeReason : '',
      note: d.note,
      ...(d.requestId ? { requestId: d.requestId } : {})
    }));
    const missingOtReason = changes.find((c) => c.overtime > 0 && !String(c.overtimeReason || '').trim());
    if (missingOtReason) {
      targetState.error = `Nhân viên ${missingOtReason.staffId} (${formatShortDateVi(missingOtReason.date)}) có làm thêm nhưng chưa nhập lý do.`;
      onToast(targetState.error, 'warning');
      render();
      return;
    }

    targetState.saving = true;
    targetState.error = '';
    state.activePopover = null;
    render();
    try {
      const res = await client.saveDailyAttendanceBatch({
        ym: targetState.ym,
        changes
      });
      if (isDestroyed) return;
      targetState.saving = false;
      targetState.dirtyMap.clear();
      state.pendingConfirm = null;
      const savedCount = Number(res?.savedCount ?? changes.length);
      const resolvedCount = Array.isArray(res?.resolvedRequestIds) ? res.resolvedRequestIds.length : 0;
      const msg = resolvedCount > 0
        ? `Đã lưu ${savedCount} thay đổi và tự động giải quyết ${resolvedCount} yêu cầu chỉnh sửa.`
        : `Đã lưu ${savedCount} thay đổi chấm công.`;
      onToast(msg, 'success');

      // Invalidate cross-tabs so fresh totals appear everywhere
      state.my.loaded = false;
      state.leave.loaded = false;
      state.reconcile.loaded = false;
      if (tabKey === 'daily') {
        state.monthly.loaded = false;
        await loadDailyAttendance(state.daily.date, state.daily.office);
      } else {
        state.daily.loaded = false;
        await loadMonthlyAttendance(state.monthly.ym, state.monthly.office);
      }
    } catch (err) {
      if (isDestroyed) return;
      targetState.saving = false;
      // Preserve unsaved edits intact on error!
      targetState.error = err?.message || 'Lưu chấm công thất bại. Các thay đổi chưa lưu vẫn được giữ nguyên.';
      onToast(targetState.error, 'error');
      render();
    }
  }

  async function handleExportExcel(ym, office, targetState) {
    if (!client || typeof client.exportMonthlyAttendanceCsv !== 'function') {
      onToast('Chưa sẵn sàng tính năng Xuất Excel.', 'error');
      return;
    }
    if (targetState.exporting) return;
    targetState.exporting = true;
    render();
    try {
      const res = await client.exportMonthlyAttendanceCsv({ ym, office });
      if (isDestroyed) return;
      targetState.exporting = false;
      const ok = triggerCsvDownload(
        doc,
        res?.filename || `bang-cong-${ym}.csv`,
        res?.csvContent || '',
        res?.mimeType || 'text/csv;charset=utf-8'
      );
      if (ok) {
        onToast(`Đã tải xuống tệp ${res?.filename || `bang-cong-${ym}.csv`}.`, 'success');
      } else {
        onToast('Trình duyệt hiện tại không hỗ trợ tải tệp trực tiếp.', 'warning');
      }
      render();
    } catch (err) {
      if (isDestroyed) return;
      targetState.exporting = false;
      onToast(err?.message || 'Không thể xuất tệp Excel/CSV.', 'error');
      render();
    }
  }

  async function handleSaveLeaveStartDate(staffId, leaveStartDate) {
    if (!state.capabilities.canAdjustAnnualLeave) return;
    if (!client || typeof client.saveLeaveStartDate !== 'function') return;
    const cleanDate = String(leaveStartDate || '').trim();
    if (!isValidIsoDateUi(cleanDate)) {
      onToast('Vui lòng chọn Ngày tính phép hợp lệ (YYYY-MM-DD).', 'warning');
      return;
    }
    state.leave.savingStartStaffId = staffId;
    render();
    try {
      const res = await client.saveLeaveStartDate({
        year: state.leave.year,
        staffId,
        leaveStartDate: cleanDate
      });
      if (isDestroyed) return;
      state.leave.savingStartStaffId = '';
      state.leave.draftStartDates.delete(staffId);
      if (res?.ledger) {
        const idx = state.leave.rows.findIndex((r) => String(r.staffId || '').toUpperCase() === staffId);
        if (idx >= 0) {
          state.leave.rows[idx] = { ...state.leave.rows[idx], ...res.ledger };
        } else {
          await loadLeaveLedger(state.leave.year, state.leave.office);
        }
      } else {
        await loadLeaveLedger(state.leave.year, state.leave.office);
      }
      state.my.loaded = false;
      state.reconcile.loaded = false;
      onToast(`Đã lưu Ngày tính phép cho ${staffId}.`, 'success');
      render();
    } catch (err) {
      if (isDestroyed) return;
      state.leave.savingStartStaffId = '';
      onToast(err?.message || 'Không thể lưu Ngày tính phép.', 'error');
      render();
    }
  }

  async function handleSaveLeaveAdjustment() {
    const m = state.leave.modal;
    if (!m || m.readOnly || m.saving) return;
    const sid = String(m.staffRow?.staffId || '').toUpperCase();
    const origStart = String(m.origStartDate ?? m.staffRow?.leaveStartDate ?? '').trim();
    const nextStart = String(m.leaveStartDate || '').trim();
    const startDateChanged = nextStart !== origStart;
    if (startDateChanged && !isValidIsoDateUi(nextStart)) {
      m.error = 'Vui lòng chọn Ngày bắt đầu tính phép hợp lệ (YYYY-MM-DD).';
      render();
      return;
    }

    const rawDeltaStr = String(m.deltaStr ?? '').trim().replace(',', '.');
    const delta = rawDeltaStr === '' ? 0 : Number(rawDeltaStr);
    const isValidHalfStep = Number.isFinite(delta) && Math.abs(delta * 2 - Math.round(delta * 2)) < 1e-9;
    if (!isValidHalfStep || (delta === 0 && !startDateChanged)) {
      m.error = 'Số ngày tăng/giảm phải là bội số của 0,5 ngày khác 0 (ví dụ: 0.5, 1, 2 hoặc -0.5, -1).';
      render();
      return;
    }

    let reason = '';
    if (delta !== 0) {
      if (!isValidIsoDateUi(m.effectiveDate)) {
        m.error = 'Vui lòng chọn Ngày hiệu lực hợp lệ.';
        render();
        return;
      }
      reason = String(m.reason || '').trim();
      if (!reason) {
        m.error = 'Vui lòng nhập lý do điều chỉnh phép.';
        render();
        return;
      }
      let baseRemaining = Number(m.staffRow?.remainingDays ?? 0);
      if (startDateChanged) {
        const estEnt = estimateLeaveEntitlementUi(state.leave.year, nextStart);
        if (estEnt !== null) {
          baseRemaining = roundHalfStepUi(estEnt + Number(m.staffRow?.adjustmentTotal ?? 0) - Number(m.staffRow?.usedTotal ?? 0));
        }
      }
      if (baseRemaining + delta < 0) {
        m.error = `Không thể điều chỉnh: số phép còn lại sau điều chỉnh (${formatNumVi(baseRemaining + delta)}) nhỏ hơn 0.`;
        render();
        return;
      }
      if (!client || typeof client.saveLeaveAdjustment !== 'function') {
        m.error = 'Chưa sẵn sàng kết nối API điều chỉnh phép.';
        render();
        return;
      }
    }

    if (delta === 0 && startDateChanged && (!client || typeof client.saveLeaveStartDate !== 'function')) {
      m.error = 'Chưa sẵn sàng kết nối API lưu Ngày tính phép.';
      render();
      return;
    }

    m.saving = true;
    m.error = '';
    render();
    try {
      if (startDateChanged && typeof client?.saveLeaveStartDate === 'function') {
        const startRes = await client.saveLeaveStartDate({
          year: state.leave.year,
          staffId: m.staffRow.staffId,
          leaveStartDate: nextStart
        });
        if (isDestroyed) return;
        state.leave.draftStartDates.delete(sid);
        m.origStartDate = nextStart;
        if (startRes?.ledger) {
          m.staffRow = { ...m.staffRow, ...startRes.ledger };
          const sIdx = state.leave.rows.findIndex((r) => String(r.staffId || '').toUpperCase() === sid);
          if (sIdx >= 0) state.leave.rows[sIdx] = { ...state.leave.rows[sIdx], ...startRes.ledger };
        } else {
          m.staffRow = { ...m.staffRow, leaveStartDate: nextStart };
        }
      }

      if (delta === 0) {
        if (!startDateChanged) {
          m.saving = false;
          render();
          return;
        }
        await loadLeaveLedger(state.leave.year, state.leave.office);
        if (isDestroyed) return;
        state.my.loaded = false;
        state.reconcile.loaded = false;
        state.leave.modal = null;
        onToast(`Đã lưu Ngày tính phép cho ${m.staffRow.name || m.staffRow.staffId}.`, 'success');
        render();
        return;
      }

      const res = await client.saveLeaveAdjustment({
        year: state.leave.year,
        staffId: m.staffRow.staffId,
        delta,
        effectiveDate: m.effectiveDate,
        reason
      });
      if (isDestroyed) return;
      if (res?.ledger) {
        const idx = state.leave.rows.findIndex((r) => String(r.staffId || '').toUpperCase() === sid);
        if (idx >= 0) state.leave.rows[idx] = { ...state.leave.rows[idx], ...res.ledger };
      } else {
        await loadLeaveLedger(state.leave.year, state.leave.office);
      }
      state.my.loaded = false;
      state.reconcile.loaded = false;
      state.leave.modal = null;
      onToast(
        startDateChanged
          ? `Đã cập nhật ngày tính phép và điều chỉnh phép năm cho ${m.staffRow.name || m.staffRow.staffId}.`
          : `Đã điều chỉnh phép năm cho ${m.staffRow.name || m.staffRow.staffId}.`,
        'success'
      );
      render();
    } catch (err) {
      if (isDestroyed) return;
      m.saving = false;
      m.error = err?.message || 'Không thể lưu điều chỉnh phép năm.';
      render();
    }
  }

  async function handleResolveMismatchManual(req, noteInputEl) {
    const canReconcile = Boolean(state.capabilities.canReconcileAttendance && !state.capabilities.isPersonaReadOnly);
    if (!canReconcile || state.reconcile.monthLocked) return;
    const reqId = String(req?.reqId || req?.id || '').trim();
    if (!reqId) {
      onToast('Không tìm thấy mã yêu cầu cần xác nhận.', 'warning');
      return;
    }
    const rawNote = noteInputEl ? noteInputEl.value : (state.reconcile.manualNotes.get(reqId) || '');
    const resolutionNote = String(rawNote || '').trim();
    if (!resolutionNote) {
      onToast('Vui lòng ghi kết quả xác minh trước khi xác nhận.', 'warning');
      if (noteInputEl && typeof noteInputEl.focus === 'function') noteInputEl.focus();
      return;
    }
    if (!client || typeof client.resolveAttendanceMismatchManual !== 'function') {
      onToast('Chưa sẵn sàng kết nối API xác nhận thủ công.', 'error');
      return;
    }
    state.reconcile.resolvingReqId = reqId;
    render();
    try {
      await client.resolveAttendanceMismatchManual({
        ym: state.reconcile.ym,
        reqId,
        resolutionNote
      });
      if (isDestroyed) return;
      state.reconcile.resolvingReqId = '';
      state.reconcile.manualNotes.delete(reqId);
      state.activePopover = null;
      state.daily.loaded = false;
      state.monthly.loaded = false;
      onToast('Đã xác nhận hoàn tất yêu cầu.', 'success');
      await loadReconcile(state.reconcile.ym, state.reconcile.office, state.reconcile.status);
    } catch (err) {
      if (isDestroyed) return;
      state.reconcile.resolvingReqId = '';
      onToast(err?.message || 'Không thể xác nhận hoàn tất yêu cầu.', 'error');
      render();
    }
  }

  async function handleConfirmCloseCompany() {
    if (state.reconcile.saving || state.reconcile.monthLocked || !state.capabilities.canCloseCompanyAttendance || !state.reconcile.canCloseNow) {
      return;
    }
    if (!client || typeof client.closeCompanyAttendance !== 'function') return;

    state.reconcile.saving = true;
    render();
    try {
      const res = await client.closeCompanyAttendance({ ym: state.reconcile.ym });
      if (isDestroyed) return;
      state.reconcile.saving = false;
      state.reconcile.closeModalOpen = false;
      state.reconcile.monthLocked = true;
      state.reconcile.monthClosure = res?.closure || { locked: true };
      state.daily.loaded = false;
      state.monthly.loaded = false;
      state.my.loaded = false;
      onToast(`Đã chốt công toàn công ty ${formatMonthVi(state.reconcile.ym)} (khóa vĩnh viễn).`, 'success');
      render();

      const navTarget = res?.navigateTo;
      if (typeof ctx?.navigate === 'function') {
        const params = {
          section: navTarget?.section || 'commissions',
          subTab: navTarget?.subTab || 'payroll',
          payrollTab: navTarget?.payrollTab || 'bang-luong',
          ym: navTarget?.ym || state.reconcile.ym
        };
        ctx.navigate(navTarget?.route || 'finance', params);
      } else {
        await loadReconcile(state.reconcile.ym, state.reconcile.office, state.reconcile.status);
      }
    } catch (err) {
      if (isDestroyed) return;
      state.reconcile.saving = false;
      state.reconcile.closeModalOpen = false;
      state.reconcile.error = err?.message || 'Không thể chốt công toàn công ty.';
      onToast(state.reconcile.error, 'error');
      await loadReconcile(state.reconcile.ym, state.reconcile.office, state.reconcile.status);
    }
  }

  /* ==================== SHARED UI HELPERS ==================== */
  function createOfficeFilterControl(allowed, currentValue, fixedLabel, onChange, ariaLabel) {
    if (!allowed) {
      const badge = doc.createElement('span');
      badge.className = 'ops-att-office-badge';
      badge.textContent = fixedLabel || 'VP mình';
      return badge;
    }
    const sel = doc.createElement('select');
    sel.className = 'ops-att-select ops-att-office-select';
    sel.setAttribute('aria-label', ariaLabel || 'Lọc theo văn phòng');
    const allOpt = doc.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'Tất cả văn phòng';
    sel.appendChild(allOpt);
    for (const { code, label } of ATTENDANCE_OFFICES_UI) {
      const o = doc.createElement('option');
      o.value = code;
      o.textContent = label;
      if (currentValue === code) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => onChange(sel.value));
    return sel;
  }

  function createMonthSelectEl(currentYm, onChange, ariaLabel) {
    const sel = doc.createElement('select');
    sel.className = 'ops-att-month-select';
    sel.setAttribute('aria-label', ariaLabel || 'Chọn tháng');
    for (const optDef of buildMonthOptionsUi(currentYm)) {
      const opt = doc.createElement('option');
      opt.value = optDef.ym;
      opt.textContent = optDef.label;
      if (optDef.ym === currentYm) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', () => {
      if (isValidYmUi(sel.value) && sel.value !== currentYm) onChange(sel.value);
    });
    return sel;
  }

  function createLockedBanner(ym, closure) {
    const div = doc.createElement('div');
    div.className = 'ops-att-banner ops-att-banner--emerald-lock';
    div.setAttribute('data-ops-att-locked', 'true');
    div.appendChild(createLockSvg(doc));
    const span = doc.createElement('span');
    const parts = [`Kỳ công ${formatMonthVi(ym)} đã KHÓA VĨNH VIỄN`];
    if (closure?.closedAt) parts.push(`lúc ${formatDateTimeVi(closure.closedAt)}`);
    if (closure?.closedByName) parts.push(`bởi ${closure.closedByName}`);
    span.textContent = `${parts.join(' ')}.`;
    div.appendChild(span);
    return div;
  }

  function createSearchInput(value, placeholder, onInput, dataAttr) {
    const inp = doc.createElement('input');
    inp.type = 'search';
    inp.className = 'ops-att-input ops-att-search-input';
    inp.placeholder = placeholder || 'Tìm tên nhân viên...';
    inp.value = value || '';
    inp.setAttribute('aria-label', placeholder || 'Tìm tên nhân viên');
    if (dataAttr) inp.setAttribute(dataAttr, '1');
    inp.addEventListener('input', () => {
      onInput(inp.value);
    });
    return inp;
  }

  function matchSearchQuery(row, q) {
    const fq = foldAscii(q);
    if (!fq) return true;
    const hay = foldAscii(`${row.name || ''} ${row.staffId || ''} ${row.email || ''} ${row.attendanceOfficeLabel || ''} ${row.role || ''}`);
    return hay.includes(fq);
  }

  function createStickySaveBar(dirtyCount, saving, disabledReason, onSave, onReset) {
    const bar = doc.createElement('div');
    bar.className = 'ops-att-sticky-bar';
    bar.setAttribute('data-ops-att-save-bar', '1');

    const left = doc.createElement('div');
    left.className = 'ops-att-sticky-bar-info';
    if (disabledReason) {
      left.textContent = disabledReason;
    } else if (dirtyCount > 0) {
      left.textContent = `Đang có ${dirtyCount} thay đổi chưa lưu.`;
    } else {
      left.textContent = 'Chỉ lưu khi có thay đổi.';
    }
    bar.appendChild(left);

    const actions = doc.createElement('div');
    actions.className = 'ops-att-sticky-bar-actions';

    if (dirtyCount > 0 && !saving && typeof onReset === 'function') {
      const resetBtn = doc.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ops-att-btn-ghost';
      resetBtn.textContent = 'Hủy tạm';
      resetBtn.addEventListener('click', onReset);
      actions.appendChild(resetBtn);
    }

    const saveBtn = doc.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'ops-att-btn-primary';
    saveBtn.setAttribute('data-ops-att-save-batch', '1');
    saveBtn.disabled = saving || dirtyCount <= 0 || Boolean(disabledReason);
    saveBtn.textContent = saving
      ? 'Đang lưu...'
      : (dirtyCount > 0 ? `Lưu thay đổi (${dirtyCount})` : 'Lưu thay đổi (0)');
    saveBtn.addEventListener('click', onSave);
    actions.appendChild(saveBtn);

    bar.appendChild(actions);
    return bar;
  }

  /* ==================== TAB 1: CÔNG CỦA TÔI (IMG_09, IMG_24) ==================== */
  function renderMyAttendanceTab(shell) {
    const my = state.my;
    if (my.monthLocked) shell.appendChild(createLockedBanner(my.ym, my.monthClosure));
    if ((!my.dutyScheduleExists || !my.dutySchedulePublished) && my.loaded) {
      const warn = doc.createElement('div');
      warn.className = 'ops-att-banner ops-att-banner--amber';
      warn.setAttribute('data-ops-att-unpublished-banner', '1');
      warn.textContent = `Lịch trực ${formatMonthVi(my.ym)}: Chưa công bố — số công chuẩn có thể chưa đầy đủ.`;
      shell.appendChild(warn);
    }
    if (my.error) {
      const err = doc.createElement('div');
      err.className = 'ops-att-banner ops-att-banner--error';
      err.textContent = my.error;
      shell.appendChild(err);
    }

    // Full-width month selector ONLY (no VP filter, no search box!)
    const toolbar = doc.createElement('div');
    toolbar.className = 'ops-att-my-toolbar';
    const sel = createMonthSelectEl(my.ym, (nextYm) => loadMyAttendance(nextYm), 'Chọn tháng xem công cá nhân');
    sel.classList.add('is-full-width');
    sel.setAttribute('data-ops-att-my-month', '1');
    toolbar.appendChild(sel);
    shell.appendChild(toolbar);

    if (my.loading) {
      const loadingCard = doc.createElement('div');
      loadingCard.className = 'ops-att-card ops-att-empty';
      loadingCard.textContent = 'Đang tải dữ liệu công cá nhân...';
      shell.appendChild(loadingCard);
      return;
    }

    const summary = my.summary || {};
    const actualVal = Number(summary.actualWorkDays ?? 0);
    const holidayVal = Number(summary.holidayDays ?? 0);
    const paidVal = Number(summary.paidDays ?? 0);
    const otVal = Number(summary.overtimeDays ?? 0);

    // 3 KPI cards (+ compact OT badge if > 0)
    const kpiRow = doc.createElement('div');
    kpiRow.className = 'ops-att-my-kpis';
    kpiRow.setAttribute('data-ops-att-my-kpis', '1');
    const kpiDefs = [
      { label: 'Công thực tế', value: formatNumVi(actualVal), tone: 'default' },
      { label: 'Lễ hưởng lương', value: formatNumVi(holidayVal), tone: 'amber' },
      { label: 'Hưởng lương', value: formatNumVi(paidVal), tone: 'emerald' }
    ];
    for (const k of kpiDefs) {
      const card = doc.createElement('div');
      card.className = `ops-att-kpi-card ops-att-kpi-card--${k.tone}`;
      const lbl = doc.createElement('div');
      lbl.className = 'ops-att-kpi-label';
      lbl.textContent = k.label;
      const val = doc.createElement('div');
      val.className = 'ops-att-kpi-value';
      val.textContent = k.value;
      card.appendChild(lbl);
      card.appendChild(val);
      kpiRow.appendChild(card);
    }
    shell.appendChild(kpiRow);

    if (otVal > 0) {
      const otStrip = doc.createElement('div');
      otStrip.className = 'ops-att-my-ot-strip';
      const otBadge = doc.createElement('span');
      otBadge.className = 'ops-att-ot-pill is-active';
      otBadge.textContent = `Làm thêm trong tháng: ${formatNumVi(otVal)} công`;
      otStrip.appendChild(otBadge);
      shell.appendChild(otStrip);
    }

    // T2..CN Monthly Calendar Grid
    const calCard = doc.createElement('section');
    calCard.className = 'ops-att-card ops-att-cal-card';
    const calHead = doc.createElement('div');
    calHead.className = 'ops-att-card-head';
    const calTitle = doc.createElement('h2');
    calTitle.className = 'ops-att-card-title';
    calTitle.textContent = `Lịch công ${formatMonthVi(my.ym)}`;
    calHead.appendChild(calTitle);
    const staffMeta = my.staff;
    if (staffMeta?.attendanceOfficeLabel || staffMeta?.attendanceOffice) {
      const offTag = doc.createElement('span');
      offTag.className = 'ops-att-office-badge';
      offTag.textContent = getOfficeLabelUi(staffMeta.attendanceOffice, staffMeta.attendanceOfficeLabel);
      calHead.appendChild(offTag);
    }
    calCard.appendChild(calHead);

    const calGrid = doc.createElement('div');
    calGrid.className = 'ops-att-cal-grid';
    calGrid.setAttribute('data-ops-att-my-calendar', '1');
    for (const h of DOW_CALENDAR_HEADERS_VI) {
      const hd = doc.createElement('div');
      hd.className = 'ops-att-cal-dow';
      hd.textContent = h;
      calGrid.appendChild(hd);
    }

    const cells = Array.isArray(my.cells) && my.cells.length
      ? my.cells
      : listDaysInMonthUi(my.ym).map((date) => {
        const [y, m, d] = date.split('-').map(Number);
        return { date, day: d, dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), code: '', isFuture: true };
      });
    if (cells.length > 0) {
      const firstDow = cells[0].dow !== undefined
        ? Number(cells[0].dow)
        : new Date(Date.UTC(Number(cells[0].date.slice(0, 4)), Number(cells[0].date.slice(5, 7)) - 1, Number(cells[0].date.slice(8, 10)))).getUTCDay();
      const leadEmpty = (firstDow + 6) % 7; // Monday = 0 .. Sunday = 6
      for (let i = 0; i < leadEmpty; i += 1) {
        const emp = doc.createElement('div');
        emp.className = 'ops-att-cal-cell is-empty';
        calGrid.appendChild(emp);
      }

      for (const cell of cells) {
        const normCode = normalizeCodeUi(cell.code);
        const isOff = cell.kind === 'OFF_DAY' || normCode === 'OFF';
        const isFuture = Boolean(cell.isFuture);
        const isToday = cell.date === state.todayVnIso;
        const ot = normalizeOtUi(cell.overtime);

        const el = doc.createElement('div');
        let modClass = 'is-blank';
        if (isOff) modClass = 'is-off';
        else if (isFuture && normCode === 'NL') modClass = 'is-holiday';
        else if (isFuture) modClass = 'is-future';
        else if (normCode === 'X') modClass = 'is-work';
        else if (normCode === 'X/2') modClass = 'is-half';
        else if (normCode === 'P') modClass = 'is-leave';
        else if (normCode === 'K') modClass = 'is-unpaid';
        else if (normCode === 'NL') modClass = 'is-holiday';
        el.className = `ops-att-cal-cell ${modClass}${isToday ? ' is-today' : ''}`;
        el.setAttribute('data-cal-date', cell.date || '');
        const tips = [formatFullDateVi(cell.date)];
        if (cell.eventLabel) tips.push(cell.eventLabel);
        if (cell.overtimeReason) tips.push(`OT: ${cell.overtimeReason}`);
        if (cell.note) tips.push(cell.note);
        el.title = tips.join(' · ');

        const dayNum = doc.createElement('div');
        dayNum.className = 'ops-att-cal-day';
        dayNum.textContent = String(cell.day ?? Number(String(cell.date || '').slice(8, 10) || 0));
        el.appendChild(dayNum);

        const statusTxt = getCodeDisplayCalendar(normCode, isOff, isFuture, Boolean(cell.isUnpublishedDuty));
        if (statusTxt) {
          const tag = doc.createElement('div');
          tag.className = 'ops-att-cal-tag';
          tag.textContent = statusTxt;
          el.appendChild(tag);
        }

        if (ot > 0) {
          const otPill = doc.createElement('span');
          otPill.className = 'ops-att-cal-ot';
          otPill.textContent = formatOtChipLabel(ot);
          el.appendChild(otPill);
        }

        calGrid.appendChild(el);
      }

      const totalSlots = leadEmpty + cells.length;
      const tailEmpty = (7 - (totalSlots % 7)) % 7;
      for (let i = 0; i < tailEmpty; i += 1) {
        const emp = doc.createElement('div');
        emp.className = 'ops-att-cal-cell is-empty';
        calGrid.appendChild(emp);
      }
    }
    calCard.appendChild(calGrid);
    shell.appendChild(calCard);

    // Công chuẩn: X info card
    const stdCard = doc.createElement('div');
    stdCard.className = 'ops-att-my-std-card';
    stdCard.setAttribute('data-ops-att-my-std', '1');
    const stdStrong = doc.createElement('strong');
    stdStrong.textContent = `Công chuẩn: ${formatNumVi(my.standardDays)}`;
    stdCard.appendChild(stdStrong);
    const stdHint = doc.createElement('span');
    stdHint.textContent = `Áp dụng cho ${formatMonthVi(my.ym)}${my.staff?.attendanceOfficeLabel ? ` · ${my.staff.attendanceOfficeLabel}` : ''}.`;
    stdCard.appendChild(stdHint);
    shell.appendChild(stdCard);

    // Phép năm của tôi · YYYY card
    const leave = my.leaveLedger || {};
    const leaveCard = doc.createElement('section');
    leaveCard.className = 'ops-att-my-leave-card';
    leaveCard.setAttribute('data-ops-att-my-leave', '1');

    const lTitle = doc.createElement('h3');
    lTitle.className = 'ops-att-card-title';
    lTitle.textContent = `Phép năm của tôi · ${my.year}`;
    leaveCard.appendChild(lTitle);

    const needsStart = leave.entitlementStatus === 'NEEDS_START_DATE' || leave.status === 'NEEDS_START_DATE';
    const lMetrics = doc.createElement('div');
    lMetrics.className = 'ops-att-my-leave-metrics';
    const entVal = leave.entitledDays !== undefined && leave.entitledDays !== null ? formatNumVi(leave.entitledDays) : '—';
    const usedVal = leave.usedTotal !== undefined && leave.usedTotal !== null ? formatNumVi(leave.usedTotal) : '0';
    const remVal = leave.remainingDays !== undefined && leave.remainingDays !== null ? formatNumVi(leave.remainingDays) : '—';
    for (const m of [
      { label: 'Được hưởng', value: needsStart ? 'Chưa có' : entVal },
      { label: 'Đã dùng', value: usedVal },
      { label: 'Còn lại', value: needsStart ? 'Chưa có' : remVal }
    ]) {
      const box = doc.createElement('div');
      box.className = 'ops-att-leave-metric';
      const ml = doc.createElement('div');
      ml.className = 'ops-att-leave-metric-lbl';
      ml.textContent = m.label;
      const mv = doc.createElement('div');
      mv.className = 'ops-att-leave-metric-val';
      mv.textContent = m.value;
      box.appendChild(ml);
      box.appendChild(mv);
      lMetrics.appendChild(box);
    }
    leaveCard.appendChild(lMetrics);

    if (needsStart) {
      const note = doc.createElement('div');
      note.className = 'ops-att-banner ops-att-banner--amber';
      note.textContent = 'Chưa có Ngày tính phép năm. Vui lòng liên hệ Kế toán tổng hợp để cập nhật.';
      leaveCard.appendChild(note);
    } else if (Number(leave.adjustmentTotal) !== 0 && leave.adjustmentTotal !== undefined) {
      const note = doc.createElement('p');
      note.className = 'ops-att-card-note';
      const adj = Number(leave.adjustmentTotal);
      note.textContent = `Bao gồm điều chỉnh năm ${my.year}: ${adj > 0 ? `+${formatNumVi(adj)}` : formatNumVi(adj)} ngày.`;
      leaveCard.appendChild(note);
    }

    shell.appendChild(leaveCard);
  }

  /* ==================== TAB 2: CHẤM CÔNG NGÀY (IMG_11, IMG_25, IMG_26, IMG_29, IMG_30, IMG_39) ==================== */
  function renderDailyTab(shell) {
    const dState = state.daily;
    const canMarkRole = Boolean(state.capabilities.canMarkAttendance && !state.capabilities.isPersonaReadOnly);

    if (dState.monthLocked) shell.appendChild(createLockedBanner(dState.ym, dState.monthClosure));
    if ((!dState.dutyScheduleExists || !dState.dutySchedulePublished) && dState.loaded) {
      const warn = doc.createElement('div');
      warn.className = 'ops-att-banner ops-att-banner--amber';
      warn.setAttribute('data-ops-att-unpublished-banner', '1');
      warn.textContent = `Lịch trực ${formatMonthVi(dState.ym)}: Chưa công bố — chờ Phương Linh cập nhật và công bố lịch trực.`;
      shell.appendChild(warn);
    }
    if (dState.isFutureDate && dState.loaded) {
      const info = doc.createElement('div');
      info.className = 'ops-att-banner ops-att-banner--amber';
      info.textContent = 'Ngày trong tương lai chưa được chấm công. Chỉ xem lịch dự kiến.';
      shell.appendChild(info);
    }
    if (dState.error) {
      const err = doc.createElement('div');
      err.className = 'ops-att-banner ops-att-banner--error';
      err.textContent = dState.error;
      shell.appendChild(err);
    }

    // Toolbar
    const toolbar = doc.createElement('div');
    toolbar.className = 'ops-att-filter-toolbar';

    const dateInp = doc.createElement('input');
    dateInp.type = 'date';
    dateInp.className = 'ops-att-input ops-att-date-input';
    dateInp.value = dState.date;
    dateInp.setAttribute('aria-label', 'Chọn ngày chấm công');
    dateInp.setAttribute('data-ops-att-daily-date', '1');
    dateInp.addEventListener('change', () => {
      const nextDate = dateInp.value;
      if (!isValidIsoDateUi(nextDate) || nextDate === dState.date) return;
      guardUnsaved('daily', () => {
        loadDailyAttendance(nextDate, dState.office);
      }, `Còn ${dState.dirtyMap.size} thay đổi chưa lưu ở ngày ${formatFullDateVi(dState.date)}. Bỏ thay đổi để chuyển ngày?`);
    });
    toolbar.appendChild(dateInp);

    const fixedOfficeLabel = dState.selectedOffice
      ? getOfficeLabelUi(dState.selectedOffice)
      : (state.capabilities.attendanceMarkOffice ? getOfficeLabelUi(state.capabilities.attendanceMarkOffice) : 'VP mình');
    toolbar.appendChild(createOfficeFilterControl(
      dState.allowedOfficeFilter,
      dState.office,
      fixedOfficeLabel,
      (val) => {
        guardUnsaved('daily', () => {
          loadDailyAttendance(dState.date, val);
        }, `Còn ${dState.dirtyMap.size} thay đổi chưa lưu. Bỏ thay đổi để đổi văn phòng?`);
      },
      'Lọc văn phòng chấm công ngày'
    ));

    toolbar.appendChild(createSearchInput(
      dState.q,
      'Tìm tên nhân viên...',
      (val) => {
        dState.q = val;
        // Filter rows without wiping dirty edits or losing input focus
        renderDailyListInto(listHost);
      },
      'data-ops-att-daily-search'
    ));

    const helpBtn = doc.createElement('button');
    helpBtn.type = 'button';
    helpBtn.className = `ops-att-btn-help${dState.showGuide ? ' is-active' : ''}`;
    helpBtn.setAttribute('aria-expanded', dState.showGuide ? 'true' : 'false');
    helpBtn.setAttribute('aria-label', 'Hướng dẫn chấm công ngày');
    helpBtn.setAttribute('data-ops-att-daily-help', '1');
    helpBtn.textContent = '?';
    toolbar.appendChild(helpBtn);

    shell.appendChild(toolbar);

    // Inline guide box (toggles in-place without full render, keeping scroll/focus/edits intact)
    const guide = doc.createElement('div');
    guide.className = `ops-att-guide-box${dState.showGuide ? ' is-open' : ''}`;
    guide.setAttribute('data-ops-att-daily-guide', '1');
    guide.hidden = !dState.showGuide;
    if (!dState.showGuide) guide.setAttribute('hidden', '');
    guide.innerHTML = '';
    const gt = doc.createElement('strong');
    gt.textContent = 'Hướng dẫn chấm công nhanh:';
    guide.appendChild(gt);
    const gl = doc.createElement('ul');
    for (const line of [
      'Tích ô vuông để chuyển nhanh giữa Đủ công (X) và Nửa công (X/2).',
      'Bấm vào nhãn trạng thái để chọn 1 trong 5 mã: X, X/2, K, P, NL.',
      'Làm thêm giờ (OT): chọn 0,5 công hoặc 1 công và nhập lý do bắt buộc — không ghi đè mã công chính.',
      'Dòng nền vàng là nhân sự có yêu cầu chỉnh sửa từ Đối soát cần xử lý đúng ngày và trạng thái đích.'
    ]) {
      const li = doc.createElement('li');
      li.textContent = line;
      gl.appendChild(li);
    }
    guide.appendChild(gl);
    shell.appendChild(guide);

    helpBtn.addEventListener('click', () => {
      dState.showGuide = !dState.showGuide;
      const open = Boolean(dState.showGuide);
      helpBtn.className = `ops-att-btn-help${open ? ' is-active' : ''}`;
      helpBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      guide.className = `ops-att-guide-box${open ? ' is-open' : ''}`;
      guide.hidden = !open;
      if (open) guide.removeAttribute('hidden');
      else guide.setAttribute('hidden', '');
    });

    const summaryStripHost = doc.createElement('div');
    summaryStripHost.className = 'ops-att-summary-strip';
    shell.appendChild(summaryStripHost);

    const listHost = doc.createElement('div');
    listHost.className = 'ops-att-daily-list-host';
    shell.appendChild(listHost);

    function renderSummaryStrip(rows) {
      summaryStripHost.innerHTML = '';
      let cX = 0; let cHalf = 0; let cK = 0; let cP = 0; let cNL = 0; let cOff = 0; let cUnpublished = 0; let cOt = 0;
      for (const r of rows) {
        const eff = getEffectiveDailyCell(r, dState.dirtyMap);
        if (eff.overtime > 0) cOt += eff.overtime;
        if (r.isUnpublishedDuty === true) { cUnpublished += 1; continue; }
        if (r.isOffDay) { cOff += 1; continue; }
        if (eff.code === 'X') cX += 1;
        else if (eff.code === 'X/2') cHalf += 1;
        else if (eff.code === 'K') cK += 1;
        else if (eff.code === 'P') cP += 1;
        else if (eff.code === 'NL') cNL += 1;
      }
      const left = doc.createElement('div');
      left.className = 'ops-att-summary-counts';
      const parts = [`${rows.length} nhân viên`];
      if (cX) parts.push(`${cX} đủ công`);
      if (cHalf) parts.push(`${cHalf} nửa công`);
      if (cP) parts.push(`${cP} phép`);
      if (cK) parts.push(`${cK} không lương`);
      if (cNL) parts.push(`${cNL} nghỉ lễ`);
      if (cUnpublished) parts.push(`${cUnpublished} chưa công bố`);
      if (cOff && !cX && !cHalf && !cK && !cP && !cNL) parts.push(`${cOff} nghỉ theo lịch`);
      if (cOt > 0) parts.push(`OT ${formatNumVi(cOt)}`);
      left.textContent = parts.join(' · ');
      summaryStripHost.appendChild(left);

      const right = doc.createElement('div');
      right.className = 'ops-att-summary-hint';
      right.textContent = (canMarkRole && !dState.monthLocked && !dState.isFutureDate)
        ? 'Chỉ lưu khi có thay đổi'
        : 'Chỉ xem';
      summaryStripHost.appendChild(right);
    }

    function renderDailyListInto(host) {
      host.innerHTML = '';
      if (dState.loading) {
        const ld = doc.createElement('div');
        ld.className = 'ops-att-card ops-att-empty';
        ld.textContent = 'Đang tải danh sách nhân viên...';
        host.appendChild(ld);
        renderSummaryStrip([]);
        return;
      }
      const filtered = dState.rows.filter((r) => matchSearchQuery(r, dState.q));
      renderSummaryStrip(filtered);

      if (!filtered.length) {
        const empty = doc.createElement('div');
        empty.className = 'ops-att-card ops-att-empty';
        empty.textContent = dState.q ? 'Không tìm thấy nhân viên phù hợp.' : 'Không có nhân sự chấm công trong phạm vi này.';
        host.appendChild(empty);
        return;
      }

      const wrap = doc.createElement('div');
      wrap.className = 'ops-att-table-wrap';
      const tbl = doc.createElement('table');
      tbl.className = 'ops-att-daily-table';

      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      const headers = [
        { label: 'STT', cls: 'col-stt' },
        { label: 'Họ và tên', cls: 'col-name' },
        { label: 'Công hôm nay', cls: 'col-status' },
        { label: 'Làm thêm', cls: 'col-ot' },
        { label: 'Ghi chú', cls: 'col-note' }
      ];
      for (const h of headers) {
        const th = doc.createElement('th');
        th.className = h.cls;
        th.textContent = h.label;
        hr.appendChild(th);
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      filtered.forEach((row, idx) => {
        const eff = getEffectiveDailyCell(row, dState.dirtyMap);
        const canEditRow = Boolean(
          canMarkRole
          && row.editable
          && !dState.monthLocked
          && !dState.isFutureDate
          && !row.isOffDay
        );
        const canEditOtRow = Boolean(
          canMarkRole
          && !dState.monthLocked
          && !dState.isFutureDate
          && (row.otEditable === true || row.editable === true)
        );
        const hasReq = row.openRequests.length > 0;
        const tr = doc.createElement('tr');
        tr.className = `${hasReq ? 'is-has-request' : ''}${eff.isDirty ? ' is-dirty-row' : ''}`.trim();
        tr.setAttribute('data-daily-staff-id', row.staffId);

        // STT
        const tdStt = doc.createElement('td');
        tdStt.className = 'col-stt';
        tdStt.textContent = String(idx + 1);
        tr.appendChild(tdStt);

        // Họ và tên
        const tdName = doc.createElement('td');
        tdName.className = 'col-name';
        const nm = doc.createElement('div');
        nm.className = 'ops-att-staff-name';
        nm.textContent = row.name || row.staffId;
        tdName.appendChild(nm);

        const meta = doc.createElement('div');
        meta.className = 'ops-att-staff-meta';
        const metaParts = [row.staffId];
        if (row.attendanceOfficeLabel) metaParts.push(row.attendanceOfficeLabel);
        if (row.role) metaParts.push(row.role);
        meta.textContent = metaParts.join(' · ');
        tdName.appendChild(meta);

        if (hasReq) {
          for (const req of row.openRequests) {
            const reqBox = doc.createElement('div');
            reqBox.className = 'ops-att-req-inline';
            const reqParts = [`Yêu cầu sửa (${formatShortDateVi(req.date || row.date)}): ${req.reason || 'Cần kiểm tra lại'}`];
            if (req.expectedCode) reqParts.push(isManualVerifyRequestUi(req) ? 'Chờ xác minh thủ công' : `Đích: ${req.expectedCode}`);
            if (req.expectedOvertime !== undefined && req.expectedOvertime !== null && String(req.expectedOvertime) !== '') {
              reqParts.push(`OT: ${formatNumVi(req.expectedOvertime)}`);
            }
            reqBox.textContent = reqParts.join(' · ');
            tdName.appendChild(reqBox);
          }
        }
        tr.appendChild(tdName);

        // Công hôm nay
        const tdStatus = doc.createElement('td');
        tdStatus.className = 'col-status';
        const statusWrap = doc.createElement('div');
        statusWrap.className = 'ops-att-status-cell';

        if (canEditRow) {
          // Square checkbox toggling X <-> X/2
          const chkLbl = doc.createElement('label');
          chkLbl.className = 'ops-att-chk-label is-compact';
          chkLbl.title = 'Tích để chuyển Đủ công (X) / Nửa công (X/2)';
          const chk = doc.createElement('input');
          chk.type = 'checkbox';
          chk.className = 'ops-att-chk-input';
          chk.checked = eff.code === 'X';
          chk.setAttribute('aria-label', `Chấm nhanh đủ công cho ${row.name || row.staffId}`);
          chk.addEventListener('change', () => {
            const nextCode = eff.code === 'X' ? 'X/2' : 'X';
            stageDirtyCell(dState.dirtyMap, row, {
              code: nextCode,
              requestId: row.openRequests[0]?.id || row.openRequests[0]?.requestId || ''
            });
            render();
          });
          const box = doc.createElement('span');
          box.className = 'ops-att-chk-box';
          box.appendChild(createCheckSvg(doc));
          chkLbl.appendChild(chk);
          chkLbl.appendChild(box);
          statusWrap.appendChild(chkLbl);

          // Wide status pill dropdown trigger
          const pillBtn = doc.createElement('button');
          pillBtn.type = 'button';
          pillBtn.className = `ops-att-status-pill is-editable is-tone-${getToneClassForCode(eff.code)}`;
          pillBtn.setAttribute('data-ops-att-popover-trigger', '1');
          pillBtn.setAttribute('data-daily-status-btn', row.staffId);
          pillBtn.setAttribute('aria-expanded', state.activePopover?.type === 'daily_status' && state.activePopover?.staffId === row.staffId ? 'true' : 'false');
          const lblSpan = doc.createElement('span');
          lblSpan.textContent = getCodeDisplayDaily(eff.code, row.isOffDay, row.isFuture, row.isUnpublishedDuty);
          pillBtn.appendChild(lblSpan);
          pillBtn.appendChild(createChevronDownSvg(doc));
          pillBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (state.activePopover?.type === 'daily_status' && state.activePopover?.staffId === row.staffId) {
              closePopover(true);
              return;
            }
            state.activePopover = {
              type: 'daily_status',
              staffId: row.staffId,
              date: row.date,
              row,
              anchorEl: pillBtn,
              anchorSelector: `[data-daily-status-btn="${row.staffId}"]`
            };
            render();
          });
          statusWrap.appendChild(pillBtn);
        } else {
          // Read-only pill: NO checkbox, NO dropdown arrow
          const roPill = doc.createElement('span');
          const tone = row.isOffDay ? 'off' : (row.isFuture && eff.code !== 'NL' ? 'future' : getToneClassForCode(eff.code));
          roPill.className = `ops-att-status-pill is-readonly is-tone-${tone}`;
          roPill.textContent = getCodeDisplayDaily(eff.code, row.isOffDay, row.isFuture, row.isUnpublishedDuty);
          statusWrap.appendChild(roPill);
        }

        // Mobile inline OT button/pill (shown <= 640px)
        const mobOtWrap = doc.createElement('span');
        mobOtWrap.className = 'ops-att-mob-ot';
        if (canEditOtRow) {
          const otBtnMob = doc.createElement('button');
          otBtnMob.type = 'button';
          otBtnMob.className = `ops-att-ot-btn${eff.overtime > 0 ? ' is-active' : ''}`;
          otBtnMob.setAttribute('data-ops-att-popover-trigger', '1');
          if (eff.overtime > 0) {
            otBtnMob.textContent = formatOtChipLabel(eff.overtime);
          } else {
            otBtnMob.appendChild(createPlusSvg(doc));
            otBtnMob.appendChild(doc.createTextNode(' OT'));
          }
          otBtnMob.addEventListener('click', (ev) => {
            ev.stopPropagation();
            state.activePopover = {
              type: 'daily_ot',
              staffId: row.staffId,
              date: row.date,
              row,
              draftOt: eff.overtime,
              draftReason: eff.overtimeReason,
              error: '',
              anchorEl: otBtnMob,
              anchorSelector: `[data-daily-status-btn="${row.staffId}"]`
            };
            render();
          });
          mobOtWrap.appendChild(otBtnMob);
        } else if (eff.overtime > 0) {
          const otChip = doc.createElement('span');
          otChip.className = 'ops-att-ot-pill is-active';
          otChip.textContent = formatOtChipLabel(eff.overtime);
          mobOtWrap.appendChild(otChip);
        }
        statusWrap.appendChild(mobOtWrap);
        tdStatus.appendChild(statusWrap);
        tr.appendChild(tdStatus);

        // Làm thêm (Desktop column)
        const tdOt = doc.createElement('td');
        tdOt.className = 'col-ot';
        if (canEditOtRow) {
          const otBtn = doc.createElement('button');
          otBtn.type = 'button';
          otBtn.className = `ops-att-ot-btn${eff.overtime > 0 ? ' is-active' : ''}`;
          otBtn.setAttribute('data-ops-att-popover-trigger', '1');
          otBtn.setAttribute('data-daily-ot-btn', row.staffId);
          if (eff.overtime > 0) {
            otBtn.textContent = formatOtChipLabel(eff.overtime);
            otBtn.title = eff.overtimeReason || '';
          } else {
            otBtn.appendChild(createPlusSvg(doc));
            otBtn.appendChild(doc.createTextNode(' Làm thêm'));
          }
          otBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            state.activePopover = {
              type: 'daily_ot',
              staffId: row.staffId,
              date: row.date,
              row,
              draftOt: eff.overtime,
              draftReason: eff.overtimeReason,
              error: '',
              anchorEl: otBtn,
              anchorSelector: `[data-daily-ot-btn="${row.staffId}"]`
            };
            render();
          });
          tdOt.appendChild(otBtn);
        } else if (eff.overtime > 0) {
          const otChip = doc.createElement('span');
          otChip.className = 'ops-att-ot-pill is-active';
          otChip.textContent = formatOtChipLabel(eff.overtime);
          otChip.title = eff.overtimeReason || '';
          tdOt.appendChild(otChip);
        } else {
          const dash = doc.createElement('span');
          dash.className = 'ops-att-muted-dash';
          dash.textContent = '–';
          tdOt.appendChild(dash);
        }
        tr.appendChild(tdOt);

        // Ghi chú
        const tdNote = doc.createElement('td');
        tdNote.className = 'col-note';
        if (canEditRow) {
          const noteInp = doc.createElement('input');
          noteInp.type = 'text';
          noteInp.className = 'ops-att-input ops-att-note-input';
          noteInp.placeholder = eff.overtimeReason ? `OT: ${eff.overtimeReason}` : (row.eventLabel || 'Ghi chú...');
          noteInp.maxLength = 240;
          noteInp.value = eff.note;
          noteInp.setAttribute('aria-label', `Ghi chú chấm công cho ${row.name || row.staffId}`);
          noteInp.addEventListener('input', () => {
            stageDirtyCell(dState.dirtyMap, row, {
              note: noteInp.value,
              requestId: row.openRequests[0]?.id || row.openRequests[0]?.requestId || ''
            });
            updateStickySaveBarInline();
          });
          tdNote.appendChild(noteInp);
        } else {
          const parts = [];
          if (eff.note) parts.push(eff.note);
          if (eff.overtimeReason) parts.push(`OT: ${eff.overtimeReason}`);
          if (row.eventLabel && !parts.length) parts.push(row.eventLabel);
          tdNote.textContent = parts.join(' · ') || '–';
        }
        tr.appendChild(tdNote);

        tbody.appendChild(tr);
      });
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      host.appendChild(wrap);
    }

    function updateStickySaveBarInline() {
      const bar = shell.querySelector('[data-ops-att-save-bar="1"]');
      if (!bar) return;
      const count = dState.dirtyMap.size;
      const btn = bar.querySelector('[data-ops-att-save-batch="1"]');
      const info = bar.querySelector('.ops-att-sticky-bar-info');
      const blocked = dState.monthLocked ? 'Kỳ công đã khóa vĩnh viễn.' : (dState.isFutureDate ? 'Không thể lưu ngày tương lai.' : '');
      if (info) {
        info.textContent = blocked || (count > 0 ? `Đang có ${count} thay đổi chưa lưu.` : 'Chỉ lưu khi có thay đổi.');
      }
      if (btn) {
        btn.disabled = dState.saving || count <= 0 || Boolean(blocked);
        btn.textContent = count > 0 ? `Lưu thay đổi (${count})` : 'Lưu thay đổi (0)';
      }
    }

    renderDailyListInto(listHost);

    // Sticky bottom Save bar rendered ONLY if user has canMarkAttendance === true
    if (canMarkRole) {
      const disabledReason = dState.monthLocked
        ? 'Kỳ công đã khóa vĩnh viễn.'
        : (dState.isFutureDate ? 'Không thể lưu ngày tương lai.' : '');
      shell.appendChild(createStickySaveBar(
        dState.dirtyMap.size,
        dState.saving,
        disabledReason,
        () => handleSaveBatch('daily'),
        () => {
          dState.dirtyMap.clear();
          dState.error = '';
          state.pendingConfirm = null;
          render();
        }
      ));
    }
  }

  /* ==================== TAB 3: BẢNG CÔNG THÁNG (IMG_12, IMG_17, IMG_27..34) ==================== */
  function renderMonthlyTab(shell) {
    const mState = state.monthly;
    const canMarkRole = Boolean(state.capabilities.canMarkAttendance && !state.capabilities.isPersonaReadOnly);
    const canReconcileRole = Boolean(state.capabilities.canReconcileAttendance || state.capabilities.canCloseCompanyAttendance);

    if (mState.monthLocked) shell.appendChild(createLockedBanner(mState.ym, mState.monthClosure));
    if ((!mState.dutyScheduleExists || !mState.dutySchedulePublished) && mState.loaded) {
      const warn = doc.createElement('div');
      warn.className = 'ops-att-banner ops-att-banner--amber';
      warn.setAttribute('data-ops-att-unpublished-banner', '1');
      warn.textContent = `Lịch trực ${formatMonthVi(mState.ym)}: Chưa công bố — số công chuẩn đang ở chế độ tạm tính.`;
      shell.appendChild(warn);
    }
    if (mState.error) {
      const err = doc.createElement('div');
      err.className = 'ops-att-banner ops-att-banner--error';
      err.textContent = mState.error;
      shell.appendChild(err);
    }

    // Toolbar
    const toolbar = doc.createElement('div');
    toolbar.className = 'ops-att-filter-toolbar';

    toolbar.appendChild(createMonthSelectEl(mState.ym, (nextYm) => {
      guardUnsaved('monthly', () => {
        loadMonthlyAttendance(nextYm, mState.office);
      }, `Còn ${mState.dirtyMap.size} thay đổi chưa lưu ở ${formatMonthVi(mState.ym)}. Bỏ thay đổi để chuyển tháng?`);
    }, 'Chọn tháng bảng công'));

    toolbar.appendChild(createOfficeFilterControl(
      mState.allowedOfficeFilter,
      mState.office,
      mState.selectedOffice ? getOfficeLabelUi(mState.selectedOffice) : 'VP mình',
      (val) => {
        guardUnsaved('monthly', () => {
          loadMonthlyAttendance(mState.ym, val);
        }, `Còn ${mState.dirtyMap.size} thay đổi chưa lưu. Bỏ thay đổi để đổi văn phòng?`);
      },
      'Lọc văn phòng bảng công tháng'
    ));

    toolbar.appendChild(createSearchInput(
      mState.q,
      'Tìm tên nhân viên...',
      (val) => {
        mState.q = val;
        renderMonthlyGridInto(gridHost);
      },
      'data-ops-att-monthly-search'
    ));

    const activeFilterCount = (mState.filters.exceptionOnly ? 1 : 0)
      + (mState.filters.mismatchOnly ? 1 : 0)
      + (mState.filters.overtimeOnly ? 1 : 0);
    const filterBtn = doc.createElement('button');
    filterBtn.type = 'button';
    filterBtn.className = `ops-att-btn-copy${activeFilterCount > 0 ? ' is-active-filter' : ''}`;
    filterBtn.setAttribute('data-ops-att-popover-trigger', '1');
    filterBtn.setAttribute('data-ops-att-monthly-filter', '1');
    filterBtn.appendChild(createFilterSvg(doc));
    filterBtn.appendChild(doc.createTextNode(activeFilterCount > 0 ? `Bộ lọc (${activeFilterCount})` : 'Bộ lọc'));
    filterBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (state.activePopover?.type === 'monthly_filter') {
        closePopover(true);
        return;
      }
      state.activePopover = { type: 'monthly_filter', anchorEl: filterBtn, anchorSelector: '[data-ops-att-monthly-filter="1"]' };
      render();
    });
    toolbar.appendChild(filterBtn);

    const exportBtn = doc.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'ops-att-btn-secondary';
    exportBtn.setAttribute('data-ops-att-monthly-export', '1');
    exportBtn.disabled = mState.exporting || mState.loading;
    exportBtn.appendChild(createDownloadSvg(doc));
    exportBtn.appendChild(doc.createTextNode(mState.exporting ? 'Đang xuất...' : 'Xuất Excel'));
    exportBtn.addEventListener('click', () => handleExportExcel(mState.ym, mState.office, mState));
    toolbar.appendChild(exportBtn);

    shell.appendChild(toolbar);

    const summaryStrip = doc.createElement('div');
    summaryStrip.className = 'ops-att-summary-strip ops-att-monthly-strip';
    shell.appendChild(summaryStrip);

    const gridHost = doc.createElement('div');
    gridHost.className = 'ops-att-monthly-host';
    shell.appendChild(gridHost);

    function formatStandardDaysLabel() {
      const stdObj = mState.standardWorkdaysByOffice || {};
      const vals = ATTENDANCE_OFFICES_UI.map(({ code, label }) => ({
        label,
        val: stdObj[code]?.standardDays
      })).filter((x) => x.val !== undefined);
      if (!vals.length) return '';
      const allSame = vals.every((x) => x.val === vals[0].val);
      if (allSame) return `Công chuẩn ${formatNumVi(vals[0].val)}`;
      return `Công chuẩn: ${vals.map((x) => `${x.label} ${formatNumVi(x.val)}`).join(' / ')}`;
    }

    function renderMonthlyGridInto(host) {
      host.innerHTML = '';
      summaryStrip.innerHTML = '';

      const daysMeta = Array.isArray(mState.daysMeta) && mState.daysMeta.length
        ? mState.daysMeta
        : listDaysInMonthUi(mState.ym).map((date) => {
          const [y, m, d] = date.split('-').map(Number);
          const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
          return { date, day: d, dayPadded: String(d).padStart(2, '0'), dow, dowLabel: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][dow] || '' };
        });

      const decoratedRows = mState.rows.map((row) => ({
        row,
        totals: computeLiveMonthlyRowTotals(row, daysMeta, mState.dirtyMap),
        hasMismatch: Array.isArray(row.openRequests) && row.openRequests.some((r) => r && r.status !== 'RESOLVED')
      }));

      const filtered = decoratedRows.filter(({ row, totals, hasMismatch }) => {
        if (!matchSearchQuery(row, mState.q)) return false;
        if (mState.filters.exceptionOnly && !totals.hasException) return false;
        if (mState.filters.mismatchOnly && !hasMismatch) return false;
        if (mState.filters.overtimeOnly && !totals.hasOt) return false;
        return true;
      });

      const leftSum = doc.createElement('div');
      leftSum.className = 'ops-att-summary-counts';
      const stdText = formatStandardDaysLabel();
      leftSum.textContent = stdText ? `${filtered.length} nhân viên · ${stdText}` : `${filtered.length} nhân viên`;
      summaryStrip.appendChild(leftSum);

      const legend = doc.createElement('div');
      legend.className = 'ops-att-legend';
      legend.textContent = 'X đủ công · ½ nửa công · P phép năm · K không lương · NL lễ · – nghỉ theo lịch · ? lịch trực T7 chưa công bố';
      summaryStrip.appendChild(legend);

      if (mState.loading) {
        const ld = doc.createElement('div');
        ld.className = 'ops-att-card ops-att-empty';
        ld.textContent = 'Đang tải Bảng công tháng...';
        host.appendChild(ld);
        return;
      }

      if (!filtered.length) {
        const empty = doc.createElement('div');
        empty.className = 'ops-att-card ops-att-empty';
        empty.textContent = 'Không có dữ liệu phù hợp với bộ lọc hiện tại.';
        host.appendChild(empty);
        return;
      }

      const wrap = doc.createElement('div');
      wrap.className = 'ops-att-month-grid-wrap';
      wrap.setAttribute('data-ops-att-monthly-grid', '1');

      const tbl = doc.createElement('table');
      tbl.className = 'ops-att-month-table';

      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');

      const thName = doc.createElement('th');
      thName.className = 'is-sticky-left';
      thName.textContent = 'Nhân viên / VP';
      hr.appendChild(thName);

      for (const dm of daysMeta) {
        const th = doc.createElement('th');
        const isWknd = dm.dow === 0 || dm.dow === 6;
        const isToday = dm.date === state.todayVnIso;
        th.className = `is-day-col${isWknd ? ' is-weekend' : ''}${isToday ? ' is-today' : ''}`;
        const dTop = doc.createElement('div');
        dTop.className = 'ops-att-th-day';
        dTop.textContent = dm.dayPadded || String(dm.day).padStart(2, '0');
        const dSub = doc.createElement('div');
        dSub.className = 'ops-att-th-dow';
        dSub.textContent = dm.dowLabel || '';
        th.appendChild(dTop);
        th.appendChild(dSub);
        hr.appendChild(th);
      }

      for (const colLabel of ['Công', 'K', 'P', 'Lễ', 'Làm thêm', 'Hưởng lương']) {
        const th = doc.createElement('th');
        th.className = 'is-sum-col';
        th.textContent = colLabel;
        hr.appendChild(th);
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const { row, totals, hasMismatch } of filtered) {
        const tr = doc.createElement('tr');
        if (hasMismatch) tr.className = 'is-has-request';
        tr.setAttribute('data-monthly-staff-id', row.staffId);

        const tdName = doc.createElement('td');
        tdName.className = 'is-sticky-left';
        const nm = doc.createElement('div');
        nm.className = 'ops-att-staff-name';
        nm.textContent = row.name || row.staffId;
        const sub = doc.createElement('div');
        sub.className = 'ops-att-staff-meta';
        sub.textContent = `${row.staffId} · ${getOfficeLabelUi(row.attendanceOffice, row.attendanceOfficeLabel)}`;
        tdName.appendChild(nm);
        tdName.appendChild(sub);
        if (hasMismatch) {
          const mmBadge = doc.createElement('span');
          mmBadge.className = 'ops-att-req-tag';
          mmBadge.textContent = 'Chưa khớp';
          tdName.appendChild(mmBadge);
        }
        tr.appendChild(tdName);

        const rowOpenByDate = new Map();
        for (const req of Array.isArray(row.openRequests) ? row.openRequests : []) {
          if (req && req.status !== 'RESOLVED' && req.date) {
            rowOpenByDate.set(req.date, req);
          }
        }

        const markOffice = (mState.editableOffice && mState.editableOffice !== 'NONE')
          ? mState.editableOffice
          : normalizeOfficeUi(state.capabilities.attendanceMarkOffice);
        const canEditThisOffice = Boolean(
          canMarkRole
          && !mState.monthLocked
          && row.editable !== false
          && markOffice
          && markOffice !== 'NONE'
          && normalizeOfficeUi(row.attendanceOffice) === markOffice
        );

        for (const dm of daysMeta) {
          const rawCell = row.daysByDate?.[dm.date]
            || (Array.isArray(row.cells) ? row.cells.find((c) => c.date === dm.date) : null)
            || { date: dm.date, code: '', kind: 'OFF_DAY', editable: false, isFuture: true };
          const eff = getEffectiveMonthlyCell(row, rawCell, mState.dirtyMap);
          const isUnpublishedDuty = Boolean(eff.isUnpublishedDuty);
          const isOff = eff.kind === 'OFF_DAY' || eff.code === 'OFF';
          const isCellEditable = Boolean(canEditThisOffice && eff.editable && !eff.isFuture && !isOff);
          const openReq = rowOpenByDate.get(dm.date) || null;

          const td = doc.createElement('td');
          td.className = `is-day-cell${dm.date === state.todayVnIso ? ' is-today' : ''}${eff.isDirty ? ' is-dirty-cell' : ''}${openReq ? ' is-req-cell' : ''}`;

          const displayShort = isUnpublishedDuty
            ? '?'
            : (eff.isFuture
              ? (eff.code === 'NL' ? 'NL' : '')
              : getCodeDisplayShort(eff.code));
          const tone = isUnpublishedDuty
            ? 'unpublished'
            : (isOff ? 'off' : (eff.isFuture && eff.code !== 'NL' ? 'future' : getToneClassForCode(eff.code)));

          if (isCellEditable) {
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = `ops-att-cell-btn is-tone-${tone}`;
            btn.setAttribute('data-ops-att-popover-trigger', '1');
            btn.setAttribute('data-monthly-cell', `${row.staffId}:${dm.date}`);
            btn.setAttribute('aria-label', `${row.name || row.staffId} ngày ${formatFullDateVi(dm.date)}: ${getCodeDisplayDaily(eff.code)}`);
            btn.textContent = displayShort;
            if (eff.overtime > 0) {
              const dot = doc.createElement('span');
              dot.className = 'ops-att-cell-ot-dot';
              dot.textContent = eff.overtime === 1 ? '+1' : '+½';
              btn.appendChild(dot);
            }
            if (openReq) {
              btn.title = `Yêu cầu sửa: ${openReq.reason || ''}`;
            } else if (eff.overtimeReason) {
              btn.title = `OT ${formatNumVi(eff.overtime)}: ${eff.overtimeReason}`;
            }
            btn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              state.activePopover = {
                type: 'monthly_cell',
                staffId: row.staffId,
                staffName: row.name || row.staffId,
                date: dm.date,
                origInfo: {
                  staffId: row.staffId,
                  date: dm.date,
                  code: normalizeCodeUi(rawCell.code) || 'X',
                  overtime: normalizeOtUi(rawCell.overtime),
                  overtimeReason: String(rawCell.overtimeReason || '').trim(),
                  note: String(rawCell.note || '').trim(),
                  requestId: openReq?.id || openReq?.requestId || ''
                },
                openReq,
                draftCode: eff.code || 'X',
                draftOt: eff.overtime,
                draftReason: eff.overtimeReason,
                draftNote: eff.note,
                error: '',
                anchorEl: btn,
                anchorSelector: `[data-monthly-cell="${row.staffId}:${dm.date}"]`
              };
              render();
            });
            td.appendChild(btn);
          } else {
            const sp = doc.createElement('span');
            sp.className = `ops-att-cell-static is-tone-${tone}`;
            if (isUnpublishedDuty) {
              sp.setAttribute('data-unpublished-duty', '1');
              sp.style.background = '#FEF8E7';
              sp.style.color = '#8A6D1D';
              sp.style.border = '1px dashed #E2C675';
            }
            sp.textContent = displayShort;
            if (isUnpublishedDuty) {
              sp.title = 'Lịch trực T7 chưa công bố';
            } else if (eff.eventLabel) {
              sp.title = eff.eventLabel;
            }
            if (eff.overtime > 0) {
              const dot = doc.createElement('span');
              dot.className = 'ops-att-cell-ot-dot';
              dot.textContent = eff.overtime === 1 ? '+1' : '+½';
              sp.appendChild(dot);
            }
            td.appendChild(sp);
          }
          tr.appendChild(td);
        }

        // 6 Summary columns
        for (const sVal of [
          { val: formatNumVi(totals.actualWorkDays), cls: 'is-bold' },
          { val: formatNumVi(totals.unpaidLeaveDays), cls: totals.unpaidLeaveDays > 0 ? 'is-unpaid-ink' : '' },
          { val: formatNumVi(totals.annualLeaveDays), cls: totals.annualLeaveDays > 0 ? 'is-amber-ink' : '' },
          { val: formatNumVi(totals.holidayDays), cls: totals.holidayDays > 0 ? 'is-amber-ink' : '' },
          { val: formatNumVi(totals.overtimeDays), cls: totals.overtimeDays > 0 ? 'is-emerald-ink' : '' },
          { val: formatNumVi(totals.paidDays), cls: 'is-paid-col' }
        ]) {
          const td = doc.createElement('td');
          td.className = `is-sum-cell ${sVal.cls}`.trim();
          td.textContent = sVal.val;
          tr.appendChild(td);
        }

        tbody.appendChild(tr);
      }

      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      host.appendChild(wrap);
    }

    renderMonthlyGridInto(gridHost);

    // Bottom bars: marker Save bar + Lan Anh Reconcile CTA
    if (canMarkRole) {
      shell.appendChild(createStickySaveBar(
        mState.dirtyMap.size,
        mState.saving,
        mState.monthLocked ? 'Kỳ công đã khóa vĩnh viễn.' : '',
        () => handleSaveBatch('monthly'),
        () => {
          mState.dirtyMap.clear();
          mState.error = '';
          state.pendingConfirm = null;
          render();
        }
      ));
    }

    if (canReconcileRole && state.tabs.includes('reconcile')) {
      const ctaBar = doc.createElement('div');
      ctaBar.className = 'ops-att-cta-row';
      const goBtn = doc.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'ops-att-btn-primary';
      goBtn.setAttribute('data-ops-att-go-reconcile', '1');
      goBtn.appendChild(doc.createTextNode('Đối soát & chốt công'));
      goBtn.appendChild(createArrowRightSvg(doc));
      goBtn.addEventListener('click', () => {
        guardUnsaved('monthly', () => {
          state.userPickedTab = true;
          state.activeTab = 'reconcile';
          state.reconcile.ym = mState.ym;
          state.reconcile.office = mState.office;
          state.reconcile.loaded = false;
          loadReconcile(mState.ym, mState.office, state.reconcile.status);
        });
      });
      ctaBar.appendChild(goBtn);
      shell.appendChild(ctaBar);
    }
  }

  /* ==================== TAB 4: PHÉP NĂM (IMG_08, IMG_35, IMG_36) ==================== */
  function renderLeaveTab(shell) {
    const lState = state.leave;
    const canAdjust = Boolean(state.capabilities.canAdjustAnnualLeave && !state.capabilities.isPersonaReadOnly);

    if (lState.error) {
      const err = doc.createElement('div');
      err.className = 'ops-att-banner ops-att-banner--error';
      err.textContent = lState.error;
      shell.appendChild(err);
    }

    // Toolbar
    const toolbar = doc.createElement('div');
    toolbar.className = 'ops-att-filter-toolbar';

    const yearSel = doc.createElement('select');
    yearSel.className = 'ops-att-month-select ops-att-year-select';
    yearSel.setAttribute('aria-label', 'Chọn năm sổ phép');
    yearSel.setAttribute('data-ops-att-leave-year', '1');
    for (const y of buildYearOptionsUi(lState.year)) {
      const opt = doc.createElement('option');
      opt.value = String(y);
      opt.textContent = `Năm ${y}`;
      if (y === lState.year) opt.selected = true;
      yearSel.appendChild(opt);
    }
    yearSel.addEventListener('change', () => {
      const ny = Number(yearSel.value);
      if (ny && ny !== lState.year) loadLeaveLedger(ny, lState.office);
    });
    toolbar.appendChild(yearSel);

    toolbar.appendChild(createOfficeFilterControl(
      true,
      lState.office,
      '',
      (val) => loadLeaveLedger(lState.year, val),
      'Lọc văn phòng sổ phép năm'
    ));

    toolbar.appendChild(createSearchInput(
      lState.q,
      'Tìm tên nhân viên...',
      (val) => {
        lState.q = val;
        renderLeaveListInto(listHost);
      },
      'data-ops-att-leave-search'
    ));
    shell.appendChild(toolbar);

    // Formula banner
    const formula = doc.createElement('div');
    formula.className = 'ops-att-banner ops-att-banner--info';
    formula.textContent = 'Phép năm hưởng lương · Còn lại = Được hưởng + Điều chỉnh - Đã dùng · Theo năm dương lịch 01/01–31/12, không tự cộng tồn năm cũ.';
    shell.appendChild(formula);

    const listHost = doc.createElement('div');
    listHost.className = 'ops-att-leave-host';
    shell.appendChild(listHost);

    function openAdjustModal(row, readOnly = false) {
      const todayInYear = state.todayVnIso.startsWith(`${lState.year}-`)
        ? state.todayVnIso
        : `${lState.year}-01-01`;
      const sid = String(row?.staffId || '').toUpperCase();
      const origStart = String(row?.leaveStartDate || '').trim();
      const draftStart = lState.draftStartDates.has(sid)
        ? String(lState.draftStartDates.get(sid) || '').trim()
        : origStart;
      lState.modal = {
        staffRow: row,
        origStartDate: origStart,
        leaveStartDate: draftStart,
        deltaStr: '1',
        effectiveDate: todayInYear,
        reason: '',
        saving: false,
        error: '',
        readOnly
      };
      render();
    }

    function renderLeaveListInto(host) {
      host.innerHTML = '';
      if (lState.loading) {
        const ld = doc.createElement('div');
        ld.className = 'ops-att-card ops-att-empty';
        ld.textContent = 'Đang tải sổ Phép năm...';
        host.appendChild(ld);
        return;
      }
      const filtered = lState.rows.filter((r) => matchSearchQuery(r, lState.q));
      if (!filtered.length) {
        const empty = doc.createElement('div');
        empty.className = 'ops-att-card ops-att-empty';
        empty.textContent = 'Không tìm thấy nhân viên phù hợp.';
        host.appendChild(empty);
        return;
      }

      // Desktop table
      const wrap = doc.createElement('div');
      wrap.className = 'ops-att-table-wrap ops-att-desktop-only';
      const tbl = doc.createElement('table');
      tbl.className = 'ops-att-leave-table';

      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      for (const h of ['Nhân viên', 'Văn phòng', 'Ngày tính phép', 'Được hưởng', 'Điều chỉnh', 'Đã dùng', 'Còn lại', 'Thao tác']) {
        const th = doc.createElement('th');
        th.textContent = h;
        hr.appendChild(th);
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const row of filtered) {
        const sid = String(row.staffId || '').toUpperCase();
        const needsStart = !row.leaveStartDate || row.entitlementStatus === 'NEEDS_START_DATE' || row.status === 'NEEDS_START_DATE';
        const rem = Number(row.remainingDays ?? 0);
        const adj = Number(row.adjustmentTotal ?? 0);

        const tr = doc.createElement('tr');
        tr.setAttribute('data-leave-staff-id', sid);

        const tdName = doc.createElement('td');
        const nm = doc.createElement('div');
        nm.className = 'ops-att-staff-name';
        nm.textContent = row.name || sid;
        const sm = doc.createElement('div');
        sm.className = 'ops-att-staff-meta';
        sm.textContent = sid;
        tdName.appendChild(nm);
        tdName.appendChild(sm);
        tr.appendChild(tdName);

        const tdOff = doc.createElement('td');
        tdOff.textContent = getOfficeLabelUi(row.attendanceOffice, row.attendanceOfficeLabel);
        tr.appendChild(tdOff);

        const tdStart = doc.createElement('td');
        if (canAdjust) {
          const startWrap = doc.createElement('div');
          startWrap.className = 'ops-att-inline-date-edit';
          if (needsStart) {
            const miss = doc.createElement('span');
            miss.className = 'ops-att-event-badge ops-att-event-badge--holiday';
            miss.textContent = 'Chưa nhập';
            startWrap.appendChild(miss);
          }
          const di = doc.createElement('input');
          di.type = 'date';
          di.className = 'ops-att-input ops-att-start-date-input';
          di.value = lState.draftStartDates.has(sid) ? lState.draftStartDates.get(sid) : String(row.leaveStartDate || '');
          di.setAttribute('aria-label', `Ngày tính phép của ${row.name || sid}`);
          di.addEventListener('change', () => {
            lState.draftStartDates.set(sid, di.value);
          });
          const sb = doc.createElement('button');
          sb.type = 'button';
          sb.className = 'ops-att-btn-secondary ops-att-btn-xs';
          sb.textContent = lState.savingStartStaffId === sid ? '...' : 'Lưu';
          sb.disabled = lState.savingStartStaffId === sid;
          sb.addEventListener('click', () => handleSaveLeaveStartDate(sid, di.value));
          startWrap.appendChild(di);
          startWrap.appendChild(sb);
          tdStart.appendChild(startWrap);
        } else if (needsStart) {
          const miss = doc.createElement('span');
          miss.className = 'ops-att-event-badge ops-att-event-badge--holiday';
          miss.textContent = 'Chưa nhập';
          tdStart.appendChild(miss);
        } else {
          tdStart.textContent = formatFullDateVi(row.leaveStartDate);
        }
        tr.appendChild(tdStart);

        const tdEnt = doc.createElement('td');
        tdEnt.className = 'is-num';
        tdEnt.textContent = needsStart ? '–' : formatNumVi(row.entitledDays ?? 0);
        tr.appendChild(tdEnt);

        const tdAdj = doc.createElement('td');
        tdAdj.className = `is-num${adj > 0 ? ' is-emerald-ink' : (adj < 0 ? ' is-unpaid-ink' : '')}`;
        tdAdj.textContent = adj > 0 ? `+${formatNumVi(adj)}` : formatNumVi(adj);
        tr.appendChild(tdAdj);

        const tdUsed = doc.createElement('td');
        tdUsed.className = 'is-num';
        tdUsed.textContent = formatNumVi(row.usedTotal ?? 0);
        tr.appendChild(tdUsed);

        const tdRem = doc.createElement('td');
        tdRem.className = `is-num is-bold${rem < 0 ? ' is-unpaid-ink' : ' is-emerald-ink'}`;
        tdRem.textContent = needsStart ? '–' : formatNumVi(rem);
        tr.appendChild(tdRem);

        const tdAct = doc.createElement('td');
        tdAct.className = 'is-center';
        const actBtn = doc.createElement('button');
        actBtn.type = 'button';
        actBtn.className = canAdjust ? 'ops-att-btn-secondary ops-att-btn-xs' : 'ops-att-btn-copy ops-att-btn-xs';
        actBtn.setAttribute('data-leave-adjust-btn', sid);
        actBtn.textContent = canAdjust ? 'Điều chỉnh' : 'Lịch sử';
        actBtn.addEventListener('click', () => openAdjustModal(row, !canAdjust));
        tdAct.appendChild(actBtn);
        tr.appendChild(tdAct);

        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      host.appendChild(wrap);

      // Mobile stacked cards (IMG_36)
      const cardsWrap = doc.createElement('div');
      cardsWrap.className = 'ops-att-leave-cards ops-att-mobile-only';
      for (const row of filtered) {
        const sid = String(row.staffId || '').toUpperCase();
        const needsStart = !row.leaveStartDate || row.entitlementStatus === 'NEEDS_START_DATE' || row.status === 'NEEDS_START_DATE';
        const rem = Number(row.remainingDays ?? 0);
        const adj = Number(row.adjustmentTotal ?? 0);

        const card = doc.createElement('article');
        card.className = 'ops-att-card ops-att-leave-mob-card';

        const cTop = doc.createElement('div');
        cTop.className = 'ops-att-mob-card-top';
        const left = doc.createElement('div');
        const nm = doc.createElement('div');
        nm.className = 'ops-att-staff-name';
        nm.textContent = row.name || sid;
        const sm = doc.createElement('div');
        sm.className = 'ops-att-staff-meta';
        sm.textContent = `${sid} · ${getOfficeLabelUi(row.attendanceOffice, row.attendanceOfficeLabel)}`;
        left.appendChild(nm);
        left.appendChild(sm);
        cTop.appendChild(left);

        const remBadge = doc.createElement('span');
        remBadge.className = `ops-att-status-pill is-readonly is-tone-${needsStart ? 'holiday' : (rem < 0 ? 'unpaid' : 'work')}`;
        remBadge.textContent = needsStart ? 'Chưa nhập' : `Còn ${formatNumVi(rem)}`;
        cTop.appendChild(remBadge);
        card.appendChild(cTop);

        const kpis = doc.createElement('div');
        kpis.className = 'ops-att-mob-leave-grid';
        for (const m of [
          { lbl: 'Được hưởng', val: needsStart ? '–' : formatNumVi(row.entitledDays ?? 0) },
          { lbl: 'Điều chỉnh', val: adj > 0 ? `+${formatNumVi(adj)}` : formatNumVi(adj) },
          { lbl: 'Đã dùng', val: formatNumVi(row.usedTotal ?? 0) }
        ]) {
          const item = doc.createElement('div');
          item.className = 'ops-att-mob-metric';
          const ml = doc.createElement('span');
          ml.textContent = m.lbl;
          const mv = doc.createElement('strong');
          mv.textContent = m.val;
          item.appendChild(ml);
          item.appendChild(mv);
          kpis.appendChild(item);
        }
        card.appendChild(kpis);

        if (canAdjust) {
          const sRow = doc.createElement('div');
          sRow.className = 'ops-att-inline-date-edit';
          const di = doc.createElement('input');
          di.type = 'date';
          di.className = 'ops-att-input';
          di.value = lState.draftStartDates.has(sid) ? lState.draftStartDates.get(sid) : String(row.leaveStartDate || '');
          di.addEventListener('change', () => lState.draftStartDates.set(sid, di.value));
          const sb = doc.createElement('button');
          sb.type = 'button';
          sb.className = 'ops-att-btn-secondary ops-att-btn-xs';
          sb.textContent = lState.savingStartStaffId === sid ? '...' : 'Lưu ngày';
          sb.disabled = lState.savingStartStaffId === sid;
          sb.addEventListener('click', () => handleSaveLeaveStartDate(sid, di.value));
          sRow.appendChild(di);
          sRow.appendChild(sb);
          card.appendChild(sRow);
        }

        const actBtn = doc.createElement('button');
        actBtn.type = 'button';
        actBtn.className = canAdjust ? 'ops-att-btn-primary ops-att-btn-block' : 'ops-att-btn-copy ops-att-btn-block';
        actBtn.textContent = canAdjust ? 'Điều chỉnh phép năm' : 'Xem lịch sử điều chỉnh';
        actBtn.addEventListener('click', () => openAdjustModal(row, !canAdjust));
        card.appendChild(actBtn);
        cardsWrap.appendChild(card);
      }
      host.appendChild(cardsWrap);
    }

    renderLeaveListInto(listHost);
  }

  /* ==================== TAB 5: ĐỐI SOÁT & CHỐT CÔNG (IMG_05, IMG_06, IMG_37, IMG_38) ==================== */
  function renderReconcileTab(shell) {
    const rState = state.reconcile;
    const canReconcile = Boolean(state.capabilities.canReconcileAttendance && !state.capabilities.isPersonaReadOnly);
    const canClose = Boolean(state.capabilities.canCloseCompanyAttendance && !state.capabilities.isPersonaReadOnly);

    if (rState.monthLocked) shell.appendChild(createLockedBanner(rState.ym, rState.monthClosure));
    if (rState.error) {
      const err = doc.createElement('div');
      err.className = 'ops-att-banner ops-att-banner--error';
      err.textContent = rState.error;
      shell.appendChild(err);
    }

    // Toolbar
    const toolbar = doc.createElement('div');
    toolbar.className = 'ops-att-filter-toolbar';

    toolbar.appendChild(createMonthSelectEl(rState.ym, (nextYm) => {
      state.activePopover = null;
      loadReconcile(nextYm, rState.office, rState.status);
    }, 'Chọn tháng đối soát'));

    toolbar.appendChild(createOfficeFilterControl(
      true,
      rState.office,
      '',
      (val) => {
        state.activePopover = null;
        loadReconcile(rState.ym, val, rState.status);
      },
      'Lọc văn phòng đối soát'
    ));

    toolbar.appendChild(createSearchInput(
      rState.q,
      'Tìm tên nhân viên...',
      (val) => {
        rState.q = val;
        renderReconcileListInto(listHost);
      },
      'data-ops-att-rec-search'
    ));

    const exportBtn = doc.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'ops-att-btn-secondary';
    exportBtn.disabled = rState.exporting || rState.loading;
    exportBtn.appendChild(createDownloadSvg(doc));
    exportBtn.appendChild(doc.createTextNode(rState.exporting ? 'Đang xuất...' : 'Xuất Excel'));
    exportBtn.addEventListener('click', () => handleExportExcel(rState.ym, rState.office, rState));
    toolbar.appendChild(exportBtn);

    shell.appendChild(toolbar);

    // Status filter pills + right hint
    const pillsRow = doc.createElement('div');
    pillsRow.className = 'ops-att-rec-pills-row';

    const pillGroup = doc.createElement('div');
    pillGroup.className = 'ops-att-pill-group';
    const counts = rState.counts || { total: 0, matched: 0, unmatched: 0 };
    for (const p of [
      { key: 'all', label: `Tất cả (${counts.total})` },
      { key: 'KHOP', label: `Khớp (${counts.matched})` },
      { key: 'CHUA_KHOP', label: `Chưa khớp (${counts.unmatched})` }
    ]) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `ops-att-filter-pill${rState.status === p.key ? ' is-active' : ''}${p.key === 'CHUA_KHOP' && counts.unmatched > 0 ? ' is-warn' : ''}`;
      btn.setAttribute('data-rec-status-filter', p.key);
      btn.textContent = p.label;
      btn.addEventListener('click', () => {
        if (rState.status !== p.key) {
          state.activePopover = null;
          loadReconcile(rState.ym, rState.office, p.key);
        }
      });
      pillGroup.appendChild(btn);
    }
    pillsRow.appendChild(pillGroup);

    const hint = doc.createElement('div');
    hint.className = 'ops-att-rec-hint';
    if (rState.monthLocked) {
      hint.classList.add('is-emerald');
      hint.textContent = 'Kỳ công đã chốt toàn công ty';
    } else if (!rState.dutyScheduleExists || rState.dutySchedulePublished === false) {
      hint.classList.add('is-amber');
      hint.textContent = 'Lịch trực tháng này chưa công bố';
    } else if (counts.unmatched > 0) {
      hint.classList.add('is-amber');
      hint.textContent = `Còn ${counts.unmatched} dòng cần VP chỉnh sửa`;
    } else {
      hint.classList.add('is-emerald');
      hint.textContent = 'Mặc định công hợp lệ là Khớp';
    }
    pillsRow.appendChild(hint);
    shell.appendChild(pillsRow);

    if (!rState.monthLocked && Array.isArray(rState.blockedReasons) && rState.blockedReasons.length > 0) {
      const blockBox = doc.createElement('div');
      blockBox.className = 'ops-att-banner ops-att-banner--amber';
      blockBox.textContent = `Chưa thể chốt công: ${rState.blockedReasons.join(' · ')}`;
      shell.appendChild(blockBox);
    }

    const listHost = doc.createElement('div');
    listHost.className = 'ops-att-rec-host';
    shell.appendChild(listHost);

    function openMismatchPopover(row, anchorEl) {
      const bounds = getMonthBoundsUi(rState.ym);
      const defaultDate = state.todayVnIso.startsWith(`${rState.ym}-`) ? state.todayVnIso : bounds.min;
      state.activePopover = {
        type: 'reconcile_mismatch',
        staffId: row.staffId,
        row,
        date: defaultDate,
        expectedCode: '',
        expectedOvertime: '',
        reason: '',
        saving: false,
        error: '',
        anchorEl,
        anchorSelector: `[data-rec-flag-btn="${row.staffId}"]`
      };
      render();
    }

    function renderReconcileListInto(host) {
      host.innerHTML = '';
      if (rState.loading) {
        const ld = doc.createElement('div');
        ld.className = 'ops-att-card ops-att-empty';
        ld.textContent = 'Đang tải danh sách Đối soát...';
        host.appendChild(ld);
        return;
      }
      const filtered = rState.rows.filter((r) => matchSearchQuery(r, rState.q));
      if (!filtered.length) {
        const empty = doc.createElement('div');
        empty.className = 'ops-att-card ops-att-empty';
        empty.textContent = 'Không có dòng đối soát nào phù hợp.';
        host.appendChild(empty);
        return;
      }

      // Desktop table
      const wrap = doc.createElement('div');
      wrap.className = 'ops-att-table-wrap ops-att-desktop-only';
      const tbl = doc.createElement('table');
      tbl.className = 'ops-att-rec-table';

      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      for (const h of ['Nhân viên', 'Văn phòng', 'Công thực tế', 'K', 'Phép năm', 'Nghỉ lễ', 'Làm thêm', 'Hưởng lương', 'Công chuẩn', 'Trạng thái']) {
        const th = doc.createElement('th');
        th.textContent = h;
        hr.appendChild(th);
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const row of filtered) {
        const isMatched = row.status === 'KHOP';
        const openReqs = Array.isArray(row.openRequests) ? row.openRequests : [];
        const autoErrors = Array.isArray(row.autoErrors) ? row.autoErrors : [];
        const tr = doc.createElement('tr');
        tr.className = isMatched ? '' : 'is-unmatched-row';
        tr.setAttribute('data-rec-staff-id', row.staffId);

        const tdName = doc.createElement('td');
        const nm = doc.createElement('div');
        nm.className = 'ops-att-staff-name';
        nm.textContent = row.name || row.staffId;
        const sm = doc.createElement('div');
        sm.className = 'ops-att-staff-meta';
        sm.textContent = row.staffId;
        tdName.appendChild(nm);
        tdName.appendChild(sm);
        tr.appendChild(tdName);

        const tdOff = doc.createElement('td');
        tdOff.textContent = getOfficeLabelUi(row.attendanceOffice, row.attendanceOfficeLabel);
        tr.appendChild(tdOff);

        for (const numVal of [
          { v: formatNumVi(row.actualWorkDays), cls: 'is-bold' },
          { v: formatNumVi(row.unpaidLeaveDays), cls: Number(row.unpaidLeaveDays) > 0 ? 'is-unpaid-ink' : '' },
          { v: formatNumVi(row.annualLeaveDays), cls: '' },
          { v: formatNumVi(row.holidayDays), cls: '' },
          { v: formatNumVi(row.overtimeDays), cls: Number(row.overtimeDays) > 0 ? 'is-emerald-ink' : '' },
          { v: formatNumVi(row.paidDays), cls: 'is-bold is-emerald-ink' },
          { v: formatNumVi(row.standardDays), cls: '' }
        ]) {
          const td = doc.createElement('td');
          td.className = `is-num ${numVal.cls}`.trim();
          td.textContent = numVal.v;
          tr.appendChild(td);
        }

        const tdSt = doc.createElement('td');
        tdSt.className = 'is-center';
        if (canReconcile && !rState.monthLocked) {
          const stBtn = doc.createElement('button');
          stBtn.type = 'button';
          stBtn.className = `ops-att-status-pill is-editable is-compact-pill is-tone-${isMatched ? 'work' : 'unpaid'}`;
          stBtn.setAttribute('data-ops-att-popover-trigger', '1');
          stBtn.setAttribute('data-rec-flag-btn', row.staffId);
          stBtn.textContent = isMatched ? 'Khớp' : 'Chưa khớp';
          stBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openMismatchPopover(row, stBtn);
          });
          tdSt.appendChild(stBtn);
        } else {
          const stSpan = doc.createElement('span');
          stSpan.className = `ops-att-status-pill is-readonly is-compact-pill is-tone-${isMatched ? 'work' : 'unpaid'}`;
          stSpan.textContent = isMatched ? 'Khớp' : 'Chưa khớp';
          tdSt.appendChild(stSpan);
        }
        tr.appendChild(tdSt);
        tbody.appendChild(tr);

        if (autoErrors.length > 0 || openReqs.length > 0) {
          const detailTr = doc.createElement('tr');
          detailTr.className = 'is-rec-detail-row';
          const detailTd = doc.createElement('td');
          detailTd.colSpan = 10;
          const chips = doc.createElement('div');
          chips.className = 'ops-att-rec-chips';
          for (const ae of autoErrors) {
            const c = doc.createElement('span');
            c.className = 'ops-att-req-chip is-error';
            c.textContent = ae;
            chips.appendChild(c);
          }
          for (const rq of openReqs) {
            chips.appendChild(createOpenMismatchReqDetailEl(rq, { canReconcile, monthLocked: rState.monthLocked }));
          }
          detailTd.appendChild(chips);
          detailTr.appendChild(detailTd);
          tbody.appendChild(detailTr);
        }
      }
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      host.appendChild(wrap);

      // Mobile cards
      const cards = doc.createElement('div');
      cards.className = 'ops-att-rec-cards ops-att-mobile-only';
      for (const row of filtered) {
        const isMatched = row.status === 'KHOP';
        const openReqs = Array.isArray(row.openRequests) ? row.openRequests : [];
        const autoErrors = Array.isArray(row.autoErrors) ? row.autoErrors : [];
        const card = doc.createElement('article');
        card.className = `ops-att-card ops-att-rec-mob-card${isMatched ? '' : ' is-unmatched-card'}`;

        const top = doc.createElement('div');
        top.className = 'ops-att-mob-card-top';
        const left = doc.createElement('div');
        const nm = doc.createElement('div');
        nm.className = 'ops-att-staff-name';
        nm.textContent = row.name || row.staffId;
        const sm = doc.createElement('div');
        sm.className = 'ops-att-staff-meta';
        sm.textContent = `${row.staffId} · ${getOfficeLabelUi(row.attendanceOffice, row.attendanceOfficeLabel)}`;
        left.appendChild(nm);
        left.appendChild(sm);
        top.appendChild(left);

        if (canReconcile && !rState.monthLocked) {
          const stBtn = doc.createElement('button');
          stBtn.type = 'button';
          stBtn.className = `ops-att-status-pill is-editable is-compact-pill is-tone-${isMatched ? 'work' : 'unpaid'}`;
          stBtn.setAttribute('data-ops-att-popover-trigger', '1');
          stBtn.textContent = isMatched ? 'Khớp' : 'Chưa khớp';
          stBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openMismatchPopover(row, stBtn);
          });
          top.appendChild(stBtn);
        } else {
          const stSpan = doc.createElement('span');
          stSpan.className = `ops-att-status-pill is-readonly is-compact-pill is-tone-${isMatched ? 'work' : 'unpaid'}`;
          stSpan.textContent = isMatched ? 'Khớp' : 'Chưa khớp';
          top.appendChild(stSpan);
        }
        card.appendChild(top);

        const metrics = doc.createElement('div');
        metrics.className = 'ops-att-mob-leave-grid is-cols-4';
        for (const m of [
          { lbl: 'Thực tế', val: formatNumVi(row.actualWorkDays) },
          { lbl: 'K / P / Lễ', val: `${formatNumVi(row.unpaidLeaveDays)}/${formatNumVi(row.annualLeaveDays)}/${formatNumVi(row.holidayDays)}` },
          { lbl: 'OT', val: formatNumVi(row.overtimeDays) },
          { lbl: 'H.lương/Chuẩn', val: `${formatNumVi(row.paidDays)}/${formatNumVi(row.standardDays)}` }
        ]) {
          const item = doc.createElement('div');
          item.className = 'ops-att-mob-metric';
          const ml = doc.createElement('span');
          ml.textContent = m.lbl;
          const mv = doc.createElement('strong');
          mv.textContent = m.val;
          item.appendChild(ml);
          item.appendChild(mv);
          metrics.appendChild(item);
        }
        card.appendChild(metrics);

        if (autoErrors.length > 0 || openReqs.length > 0) {
          const chips = doc.createElement('div');
          chips.className = 'ops-att-rec-chips';
          for (const ae of autoErrors) {
            const c = doc.createElement('span');
            c.className = 'ops-att-req-chip is-error';
            c.textContent = ae;
            chips.appendChild(c);
          }
          for (const rq of openReqs) {
            chips.appendChild(createOpenMismatchReqDetailEl(rq, { canReconcile, monthLocked: rState.monthLocked }));
          }
          card.appendChild(chips);
        }
        cards.appendChild(card);
      }
      host.appendChild(cards);
    }

    renderReconcileListInto(listHost);

    // Single permanent bottom lock bar (7B): ONLY ONE button `Chốt công toàn công ty`
    const lockBar = doc.createElement('div');
    lockBar.className = 'ops-att-sticky-bar is-lock-bar';
    lockBar.setAttribute('data-ops-att-lock-bar', '1');

    const lockInfo = doc.createElement('div');
    lockInfo.className = 'ops-att-sticky-bar-info';
    if (rState.monthLocked) {
      lockInfo.textContent = `Kỳ công ${formatMonthVi(rState.ym)} đã khóa vĩnh viễn.`;
    } else if (!canClose) {
      lockInfo.textContent = 'Tài khoản không có quyền chốt công toàn công ty.';
    } else if (!rState.dutyScheduleExists || rState.dutySchedulePublished === false) {
      lockInfo.textContent = 'Lịch trực tháng này chưa công bố.';
    } else if (!rState.canCloseNow || counts.unmatched > 0) {
      lockInfo.textContent = `Còn ${counts.unmatched} nhân sự chưa khớp — chưa thể chốt.`;
    } else {
      lockInfo.textContent = '100% nhân sự đã Khớp — sẵn sàng chốt công toàn công ty.';
    }
    lockBar.appendChild(lockInfo);

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ops-att-btn-primary';
    closeBtn.setAttribute('data-ops-att-close-company', '1');
    closeBtn.disabled = Boolean(!rState.canCloseNow || rState.monthLocked || !canClose || rState.saving || rState.loading);
    closeBtn.textContent = rState.saving ? 'Đang chốt công...' : 'Chốt công toàn công ty';
    closeBtn.addEventListener('click', () => {
      if (closeBtn.disabled) return;
      rState.closeModalOpen = true;
      render();
    });
    lockBar.appendChild(closeBtn);
    shell.appendChild(lockBar);
  }

  /* ==================== TAB 6: LỊCH TRỰC (ĐỢT 1/4 — GIỮ NGUYÊN 100%) ==================== */
  function renderDutyTab(shell) {
    const stdByOffice = computeStandardWorkdaysUi(state.ym, state.saturdays, state.companyEvents);
    const satCounts = { VPHN: 0, VPPT: 0, 'VPĐN': 0 };
    for (const sat of state.saturdays) {
      for (const { code } of ATTENDANCE_OFFICES_UI) {
        if (sat.offices.includes(code)) satCounts[code] += 1;
      }
    }

    if (state.monthLocked) {
      const lockBanner = doc.createElement('div');
      lockBanner.className = 'ops-att-banner ops-att-banner--amber';
      lockBanner.setAttribute('data-ops-att-locked', 'true');
      lockBanner.textContent = `Tháng ${state.ym.slice(5)}/${state.ym.slice(0, 4)} đã chốt công toàn công ty. Lịch trực đang ở chế độ khóa chỉ xem.`;
      shell.appendChild(lockBanner);
    } else if (!state.loading && !state.dutyPublished) {
      const unpubBanner = doc.createElement('div');
      unpubBanner.className = 'ops-att-banner ops-att-banner--amber';
      unpubBanner.setAttribute('data-ops-att-unpublished-banner', '1');
      unpubBanner.textContent = `Lịch trực ${formatMonthVi(state.ym)}: Chưa công bố. Chờ Phương Linh (NV007) cập nhật và công bố lịch áp dụng.`;
      shell.appendChild(unpubBanner);
    }

    if (state.errorMessage) {
      const errBanner = doc.createElement('div');
      errBanner.className = 'ops-att-banner ops-att-banner--error';
      errBanner.textContent = state.errorMessage;
      shell.appendChild(errBanner);
    }

    const toolbar = doc.createElement('div');
    toolbar.className = 'ops-att-duty-toolbar';

    const secTitle = doc.createElement('h2');
    secTitle.className = 'ops-att-section-title';
    secTitle.textContent = 'Lịch trực thứ Bảy';
    toolbar.appendChild(secTitle);

    const controls = doc.createElement('div');
    controls.className = `ops-att-toolbar-controls${state.canEditDuty ? '' : ' is-readonly'}`;

    const monthSelect = doc.createElement('select');
    monthSelect.className = 'ops-att-month-select';
    monthSelect.setAttribute('aria-label', 'Chọn tháng lịch trực');
    monthSelect.setAttribute('data-ops-att-month-select', '1');
    for (const optDef of buildMonthOptionsUi(state.ym)) {
      const opt = doc.createElement('option');
      opt.value = optDef.ym;
      opt.textContent = optDef.label;
      if (optDef.ym === state.ym) opt.selected = true;
      monthSelect.appendChild(opt);
    }
    monthSelect.addEventListener('change', () => {
      const nextYm = monthSelect.value;
      if (isValidYmUi(nextYm) && nextYm !== state.ym) {
        guardUnsaved('duty', () => {
          loadDutyMonth(nextYm);
        });
      }
    });
    controls.appendChild(monthSelect);

    if (state.canEditDuty) {
      const saveBtn = doc.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'ops-att-btn-primary';
      saveBtn.setAttribute('data-ops-att-save-duty', '1');
      saveBtn.disabled = state.loading || state.saving || state.monthLocked || (state.dutyPublished && !isDutyDirty());
      saveBtn.textContent = state.saving ? 'Đang lưu...' : (state.dutyPublished ? 'Lưu thay đổi' : 'Lưu & công bố lịch');
      saveBtn.addEventListener('click', () => handleSaveDuty());
      controls.appendChild(saveBtn);
    }

    toolbar.appendChild(controls);
    shell.appendChild(toolbar);

    const grid = doc.createElement('div');
    grid.className = `ops-att-duty-grid${state.canEditDuty ? '' : ' is-readonly'}`;

    if (state.canEditDuty) {
      const leftCol = doc.createElement('div');
      leftCol.className = 'ops-att-duty-col';
      leftCol.setAttribute('data-ops-att-edit-panel', '1');

      const matrixCard = doc.createElement('section');
      matrixCard.className = 'ops-att-card';

      const mHead = doc.createElement('div');
      mHead.className = 'ops-att-card-head';
      const mHeadText = doc.createElement('div');
      const mTitle = doc.createElement('h3');
      mTitle.className = 'ops-att-card-title';
      mTitle.textContent = 'Phân lịch theo văn phòng';
      const mSub = doc.createElement('p');
      mSub.className = 'ops-att-card-sub';
      mSub.textContent = 'Tích văn phòng đi làm thứ Bảy';
      mHeadText.appendChild(mTitle);
      mHeadText.appendChild(mSub);
      mHead.appendChild(mHeadText);
      matrixCard.appendChild(mHead);

      const tblWrap = doc.createElement('div');
      tblWrap.className = 'ops-att-table-wrap';
      const tbl = doc.createElement('table');
      tbl.className = 'ops-att-sat-table';

      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      for (const colLabel of ['Thứ Bảy', 'Hà Nội', 'Phú Thọ', 'Đà Nẵng']) {
        const th = doc.createElement('th');
        th.textContent = colLabel;
        hr.appendChild(th);
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const sat of state.saturdays) {
        const tr = doc.createElement('tr');
        const tdDate = doc.createElement('td');
        tdDate.className = 'ops-att-sat-date';
        tdDate.textContent = formatShortDateVi(sat.date);
        tr.appendChild(tdDate);

        for (const { code, label } of ATTENDANCE_OFFICES_UI) {
          const td = doc.createElement('td');
          const lbl = doc.createElement('label');
          lbl.className = 'ops-att-chk-label';
          lbl.setAttribute('title', `${formatFullDateVi(sat.date)} — ${label}`);

          const inp = doc.createElement('input');
          inp.type = 'checkbox';
          inp.className = 'ops-att-chk-input';
          inp.checked = sat.offices.includes(code);
          inp.disabled = state.loading || state.saving || state.monthLocked;
          inp.setAttribute('aria-label', `Thứ Bảy ${formatShortDateVi(sat.date)} văn phòng ${label}`);
          inp.setAttribute('data-sat-date', sat.date);
          inp.setAttribute('data-sat-office', code);
          inp.addEventListener('change', () => toggleSaturdayOffice(sat.date, code, inp.checked));

          const box = doc.createElement('span');
          box.className = 'ops-att-chk-box';
          box.appendChild(createCheckSvg(doc));

          lbl.appendChild(inp);
          lbl.appendChild(box);
          td.appendChild(lbl);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      tblWrap.appendChild(tbl);
      matrixCard.appendChild(tblWrap);

      const note = doc.createElement('p');
      note.className = 'ops-att-card-note';
      note.textContent = 'Bỏ tích cả 3 VP sau khi công bố = nghỉ toàn công ty.';
      matrixCard.appendChild(note);
      leftCol.appendChild(matrixCard);

      const countRow = doc.createElement('div');
      countRow.className = 'ops-att-sat-counts';
      for (const { code, label } of ATTENDANCE_OFFICES_UI) {
        const cCard = doc.createElement('div');
        cCard.className = 'ops-att-count-card';
        cCard.setAttribute('data-sat-count-office', code);

        const cOff = doc.createElement('div');
        cOff.className = 'ops-att-count-office';
        cOff.textContent = label;

        const cVal = doc.createElement('div');
        cVal.className = 'ops-att-count-val';
        cVal.textContent = `${satCounts[code]} thứ Bảy`;

        const cStd = doc.createElement('div');
        cStd.className = 'ops-att-count-std';
        cStd.textContent = `Công chuẩn: ${stdByOffice[code]?.standardDays ?? 0}`;

        cCard.appendChild(cOff);
        cCard.appendChild(cVal);
        cCard.appendChild(cStd);
        countRow.appendChild(cCard);
      }
      leftCol.appendChild(countRow);

      const evCard = doc.createElement('section');
      evCard.className = 'ops-att-card ops-att-events-card';
      evCard.setAttribute('data-ops-att-events-card', '1');

      const evHead = doc.createElement('div');
      evHead.className = 'ops-att-card-head';
      const evHeadText = doc.createElement('div');
      const evTitle = doc.createElement('h3');
      evTitle.className = 'ops-att-card-title';
      evTitle.textContent = 'Lễ / Nghỉ bù / Làm bù toàn công ty';
      const evSub = doc.createElement('p');
      evSub.className = 'ops-att-card-sub';
      evSub.textContent = 'Áp dụng chung 3 văn phòng để tự tính công chuẩn tháng';
      evHeadText.appendChild(evTitle);
      evHeadText.appendChild(evSub);
      evHead.appendChild(evHeadText);
      evCard.appendChild(evHead);

      const daysInMonth = listDaysInMonthUi(state.ym);
      const minDate = daysInMonth[0] || `${state.ym}-01`;
      const maxDate = daysInMonth[daysInMonth.length - 1] || `${state.ym}-28`;

      const evForm = doc.createElement('div');
      evForm.className = 'ops-att-event-form';

      const dateInp = doc.createElement('input');
      dateInp.type = 'date';
      dateInp.className = 'ops-att-input';
      dateInp.min = minDate;
      dateInp.max = maxDate;
      dateInp.value = minDate;
      dateInp.disabled = state.loading || state.saving || state.monthLocked;
      dateInp.setAttribute('aria-label', 'Chọn ngày lễ hoặc làm bù');
      dateInp.setAttribute('data-ops-att-event-date', '1');

      const typeSel = doc.createElement('select');
      typeSel.className = 'ops-att-select';
      typeSel.disabled = state.loading || state.saving || state.monthLocked;
      typeSel.setAttribute('aria-label', 'Loại ngày toàn công ty');
      typeSel.setAttribute('data-ops-att-event-type', '1');
      for (const td of COMPANY_EVENT_TYPE_DEFS_UI) {
        const o = doc.createElement('option');
        o.value = td.value;
        o.textContent = td.label;
        typeSel.appendChild(o);
      }

      const lblInp = doc.createElement('input');
      lblInp.type = 'text';
      lblInp.className = 'ops-att-input';
      lblInp.placeholder = 'Ghi chú (VD: Tết Dương lịch)';
      lblInp.maxLength = 120;
      lblInp.disabled = state.loading || state.saving || state.monthLocked;
      lblInp.setAttribute('data-ops-att-event-label', '1');

      const addBtn = doc.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'ops-att-btn-secondary';
      addBtn.textContent = 'Thêm ngày';
      addBtn.disabled = state.loading || state.saving || state.monthLocked;
      addBtn.setAttribute('data-ops-att-event-add', '1');
      addBtn.addEventListener('click', () => {
        addCompanyEvent(dateInp.value, typeSel.value, lblInp.value);
      });

      evForm.appendChild(dateInp);
      evForm.appendChild(typeSel);
      evForm.appendChild(lblInp);
      evForm.appendChild(addBtn);
      evCard.appendChild(evForm);

      const evList = doc.createElement('div');
      evList.className = 'ops-att-event-list';
      if (!state.companyEvents.length) {
        const emptyP = doc.createElement('p');
        emptyP.className = 'ops-att-card-note';
        emptyP.textContent = 'Chưa có ngày lễ, nghỉ bù hoặc làm bù toàn công ty trong tháng này.';
        evList.appendChild(emptyP);
      } else {
        state.companyEvents.forEach((ev, idx) => {
          const def = COMPANY_EVENT_TYPE_MAP_UI[ev.type] || { label: ev.type, badgeClass: 'swap' };
          const row = doc.createElement('div');
          row.className = 'ops-att-event-row';

          const meta = doc.createElement('div');
          meta.className = 'ops-att-event-meta';

          const dSpan = doc.createElement('span');
          dSpan.className = 'ops-att-event-date';
          dSpan.textContent = formatFullDateVi(ev.date);

          const bSpan = doc.createElement('span');
          bSpan.className = `ops-att-event-badge ops-att-event-badge--${def.badgeClass}`;
          bSpan.textContent = def.label;

          meta.appendChild(dSpan);
          meta.appendChild(bSpan);
          if (ev.label) {
            const lSpan = doc.createElement('span');
            lSpan.className = 'ops-att-event-label';
            lSpan.textContent = ev.label;
            meta.appendChild(lSpan);
          }

          const delBtn = doc.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'ops-att-event-del';
          delBtn.textContent = 'Xóa';
          delBtn.disabled = state.loading || state.saving || state.monthLocked;
          delBtn.addEventListener('click', () => removeCompanyEvent(idx));

          row.appendChild(meta);
          row.appendChild(delBtn);
          evList.appendChild(row);
        });
      }
      evCard.appendChild(evList);
      leftCol.appendChild(evCard);
      grid.appendChild(leftCol);
    }

    const rightCol = doc.createElement('div');
    rightCol.className = 'ops-att-duty-col';

    const previewCard = doc.createElement('section');
    previewCard.className = 'ops-att-card';

    const pHead = doc.createElement('div');
    pHead.className = 'ops-att-card-head';

    const pHeadText = doc.createElement('div');
    const pTitle = doc.createElement('h3');
    pTitle.className = 'ops-att-card-title';
    pTitle.textContent = 'Thông báo lịch trực';
    const pSub = doc.createElement('p');
    pSub.className = 'ops-att-card-sub';
    pSub.textContent = state.loading
      ? 'Đang tải lịch trực...'
      : (state.dutyPublished ? 'Bảng tự cập nhật theo lịch đã công bố' : 'Trạng thái: Chưa công bố');
    pHeadText.appendChild(pTitle);
    pHeadText.appendChild(pSub);

    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'ops-att-btn-copy';
    copyBtn.setAttribute('data-ops-att-copy-img', '1');
    copyBtn.disabled = state.loading;
    copyBtn.appendChild(createCopySvg(doc));
    const copyTxt = doc.createElement('span');
    copyTxt.textContent = 'Sao chép ảnh';
    copyBtn.appendChild(copyTxt);
    copyBtn.addEventListener('click', () => handleCopyPosterImage());

    pHead.appendChild(pHeadText);
    pHead.appendChild(copyBtn);
    previewCard.appendChild(pHead);

    const poster = doc.createElement('div');
    poster.className = 'ops-att-poster';
    poster.setAttribute('data-ops-att-poster', '1');

    const posterHead = doc.createElement('div');
    posterHead.className = 'ops-att-poster-head';
    const pBrand = doc.createElement('div');
    pBrand.className = 'ops-att-poster-brand';
    pBrand.textContent = 'TIMES TRAVEL';
    const pMainTitle = doc.createElement('div');
    pMainTitle.className = 'ops-att-poster-title';
    pMainTitle.textContent = 'LỊCH ĐI LÀM THỨ BẢY';
    const pMonth = doc.createElement('div');
    pMonth.className = 'ops-att-poster-month';
    pMonth.textContent = state.dutyPublished ? formatMonthVi(state.ym) : `${formatMonthVi(state.ym)} · Chưa công bố`;
    posterHead.appendChild(pBrand);
    posterHead.appendChild(pMainTitle);
    posterHead.appendChild(pMonth);
    poster.appendChild(posterHead);

    const pTable = doc.createElement('table');
    pTable.className = 'ops-att-poster-table';
    const pThead = doc.createElement('thead');
    const pHr = doc.createElement('tr');
    const pTh1 = doc.createElement('th');
    pTh1.textContent = 'Ngày';
    const pTh2 = doc.createElement('th');
    pTh2.textContent = 'Văn phòng đi làm';
    pHr.appendChild(pTh1);
    pHr.appendChild(pTh2);
    pThead.appendChild(pHr);
    pTable.appendChild(pThead);

    const pTbody = doc.createElement('tbody');
    for (const sat of state.saturdays) {
      const tr = doc.createElement('tr');
      const isEmptyOff = !sat.offices.length;
      const isUnpublishedRow = !state.dutyPublished && isEmptyOff;
      const isCompanyOff = state.dutyPublished && isEmptyOff;
      if (isCompanyOff) tr.className = 'is-company-off';
      else if (isUnpublishedRow) tr.className = 'is-unpublished';

      const tdDate = doc.createElement('td');
      tdDate.textContent = formatFullDateVi(sat.date);

      const tdVal = doc.createElement('td');
      tdVal.textContent = isUnpublishedRow
        ? 'Chưa công bố'
        : (isCompanyOff
          ? 'Nghỉ toàn công ty'
          : sat.offices.map((code) => ATTENDANCE_OFFICE_LABEL_MAP_UI[code] || code).join(' + '));
      tr.appendChild(tdDate);
      tr.appendChild(tdVal);
      pTbody.appendChild(tr);
    }
    pTable.appendChild(pTbody);
    poster.appendChild(pTable);

    const pFoot = doc.createElement('div');
    pFoot.className = 'ops-att-poster-foot';
    pFoot.textContent = state.dutyPublished
      ? 'VP không có tên trong ngày: nghỉ theo lịch.'
      : 'Lịch trực tháng này chưa công bố chính thức.';
    poster.appendChild(pFoot);

    previewCard.appendChild(poster);

    const stdStrip = doc.createElement('div');
    stdStrip.className = 'ops-att-std-strip';
    stdStrip.setAttribute('data-ops-att-std-strip', '1');
    const stdLabel = doc.createElement('span');
    stdLabel.textContent = state.dutyPublished
      ? `Công chuẩn ${formatMonthVi(state.ym)}: `
      : `Công chuẩn ${formatMonthVi(state.ym)} (Chưa công bố · tạm tính): `;
    stdStrip.appendChild(stdLabel);
    ATTENDANCE_OFFICES_UI.forEach(({ code, label }, idx) => {
      const item = doc.createElement('span');
      const strong = doc.createElement('strong');
      strong.textContent = `${label} ${stdByOffice[code]?.standardDays ?? 0}`;
      item.appendChild(strong);
      if (idx < ATTENDANCE_OFFICES_UI.length - 1) {
        item.appendChild(doc.createTextNode(' | '));
      }
      stdStrip.appendChild(item);
    });
    previewCard.appendChild(stdStrip);

    if (!state.canEditDuty && state.companyEvents.length > 0) {
      const roEvBox = doc.createElement('div');
      roEvBox.className = 'ops-att-event-list';
      for (const ev of state.companyEvents) {
        const def = COMPANY_EVENT_TYPE_MAP_UI[ev.type] || { label: ev.type, badgeClass: 'swap' };
        const row = doc.createElement('div');
        row.className = 'ops-att-event-row';
        const meta = doc.createElement('div');
        meta.className = 'ops-att-event-meta';
        const dSpan = doc.createElement('span');
        dSpan.className = 'ops-att-event-date';
        dSpan.textContent = formatFullDateVi(ev.date);
        const bSpan = doc.createElement('span');
        bSpan.className = `ops-att-event-badge ops-att-event-badge--${def.badgeClass}`;
        bSpan.textContent = def.label;
        meta.appendChild(dSpan);
        meta.appendChild(bSpan);
        if (ev.label) {
          const lSpan = doc.createElement('span');
          lSpan.className = 'ops-att-event-label';
          lSpan.textContent = ev.label;
          meta.appendChild(lSpan);
        }
        row.appendChild(meta);
        roEvBox.appendChild(row);
      }
      previewCard.appendChild(roEvBox);
    }

    const hint = doc.createElement('p');
    hint.className = 'ops-att-card-note';
    hint.textContent = 'Sao chép ảnh để dán Zalo hoặc nhóm làm việc.';
    previewCard.appendChild(hint);

    rightCol.appendChild(previewCard);
    grid.appendChild(rightCol);
    shell.appendChild(grid);
  }

  /* ==================== FLOATING POPOVERS (AUTO-FLIP + MOBILE SHEET) ==================== */
  function renderActivePopover(pageEl) {
    const pop = state.activePopover;
    if (!pop) return;

    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-att-popover-backdrop';
    backdrop.addEventListener('click', () => closePopover(true));

    const box = doc.createElement('div');
    box.className = 'ops-att-popover';
    box.setAttribute('role', 'dialog');
    box.setAttribute('data-ops-att-popover-box', '1');
    box.setAttribute('data-ops-att-popover-type', pop.type);
    box.addEventListener('click', (ev) => ev.stopPropagation());

    const liveAnchor = (pop.anchorSelector && pageEl.querySelector)
      ? (pageEl.querySelector(pop.anchorSelector) || pop.anchorEl)
      : pop.anchorEl;
    if (pop.type === 'daily_status') {
      box.classList.add('is-menu');
      const title = doc.createElement('div');
      title.className = 'ops-att-popover-title';
      title.textContent = `${pop.row.name || pop.row.staffId} · ${formatShortDateVi(pop.date)}`;
      box.appendChild(title);
      const eff = getEffectiveDailyCell(pop.row, state.daily.dirtyMap);
      for (const opt of ATTENDANCE_CODE_OPTIONS_UI) {
        const item = doc.createElement('button');
        item.type = 'button';
        item.className = `ops-att-menu-item is-tone-${opt.tone}${eff.code === opt.code ? ' is-selected' : ''}`;
        item.setAttribute('data-pick-code', opt.code);
        item.textContent = opt.menuLabel;
        item.addEventListener('click', () => {
          stageDirtyCell(state.daily.dirtyMap, pop.row, {
            code: opt.code,
            requestId: pop.row.openRequests[0]?.id || pop.row.openRequests[0]?.requestId || ''
          });
          state.activePopover = null;
          render();
        });
        box.appendChild(item);
      }
      pageEl.appendChild(backdrop);
      pageEl.appendChild(box);
      positionFloatingPopover(box, liveAnchor, doc, 260);
      return;
    }

    if (pop.type === 'daily_ot') {
      const title = doc.createElement('div');
      title.className = 'ops-att-popover-title';
      title.textContent = `Làm thêm (OT) · ${pop.row.name || pop.row.staffId}`;
      box.appendChild(title);

      const errEl = doc.createElement('div');
      errEl.className = 'ops-att-inline-error';
      if (pop.error) errEl.textContent = pop.error;
      box.appendChild(errEl);

      const radioGroup = doc.createElement('div');
      radioGroup.className = 'ops-att-ot-choices';
      for (const opt of OVERTIME_OPTIONS_UI) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = `ops-att-choice-btn${pop.draftOt === opt.value ? ' is-selected' : ''}`;
        b.textContent = opt.label;
        b.addEventListener('click', () => {
          pop.draftOt = opt.value;
          if (opt.value === 0) pop.error = '';
          render();
        });
        radioGroup.appendChild(b);
      }
      box.appendChild(radioGroup);

      const lbl = doc.createElement('label');
      lbl.className = 'ops-att-field-label';
      lbl.textContent = pop.draftOt > 0 ? 'Lý do làm thêm (bắt buộc)' : 'Lý do làm thêm';
      box.appendChild(lbl);

      const reasonInp = doc.createElement('input');
      reasonInp.type = 'text';
      reasonInp.className = 'ops-att-input';
      reasonInp.placeholder = 'VD: Hỗ trợ chốt đơn khách đoàn...';
      reasonInp.maxLength = 240;
      reasonInp.value = pop.draftReason || '';
      reasonInp.disabled = pop.draftOt === 0;
      reasonInp.addEventListener('input', () => { pop.draftReason = reasonInp.value; });
      box.appendChild(reasonInp);

      const actions = doc.createElement('div');
      actions.className = 'ops-att-popover-actions';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-att-btn-ghost';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', () => closePopover(true));

      const applyBtn = doc.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'ops-att-btn-primary ops-att-btn-sm';
      applyBtn.textContent = 'Lưu tạm';
      applyBtn.addEventListener('click', () => {
        const r = String(pop.draftReason || '').trim();
        if (pop.draftOt > 0 && !r) {
          pop.error = 'Vui lòng nhập lý do khi có làm thêm giờ.';
          render();
          return;
        }
        stageDirtyCell(state.daily.dirtyMap, pop.row, {
          overtime: pop.draftOt,
          overtimeReason: pop.draftOt > 0 ? r : '',
          requestId: pop.row.openRequests[0]?.id || pop.row.openRequests[0]?.requestId || ''
        });
        state.activePopover = null;
        render();
      });
      actions.appendChild(cancelBtn);
      actions.appendChild(applyBtn);
      box.appendChild(actions);

      pageEl.appendChild(backdrop);
      pageEl.appendChild(box);
      positionFloatingPopover(box, liveAnchor, doc, 300);
      return;
    }

    if (pop.type === 'monthly_filter') {
      const title = doc.createElement('div');
      title.className = 'ops-att-popover-title';
      title.textContent = 'Lọc nhanh Bảng công tháng';
      box.appendChild(title);

      for (const f of [
        { key: 'exceptionOnly', label: 'Chỉ hiện có ngoại lệ (½, K, P, NL)' },
        { key: 'mismatchOnly', label: 'Chỉ hiện Chưa khớp' },
        { key: 'overtimeOnly', label: 'Chỉ hiện có Làm thêm (OT)' }
      ]) {
        const lbl = doc.createElement('label');
        lbl.className = 'ops-att-filter-check';
        const chk = doc.createElement('input');
        chk.type = 'checkbox';
        chk.checked = Boolean(state.monthly.filters[f.key]);
        chk.addEventListener('change', () => {
          state.monthly.filters[f.key] = chk.checked;
          render();
        });
        const span = doc.createElement('span');
        span.textContent = f.label;
        lbl.appendChild(chk);
        lbl.appendChild(span);
        box.appendChild(lbl);
      }

      const actions = doc.createElement('div');
      actions.className = 'ops-att-popover-actions';
      const clearBtn = doc.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'ops-att-btn-ghost';
      clearBtn.textContent = 'Bỏ lọc';
      clearBtn.addEventListener('click', () => {
        state.monthly.filters = { exceptionOnly: false, mismatchOnly: false, overtimeOnly: false };
        state.activePopover = null;
        render();
      });
      const doneBtn = doc.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'ops-att-btn-primary ops-att-btn-sm';
      doneBtn.textContent = 'Đóng';
      doneBtn.addEventListener('click', () => closePopover(true));
      actions.appendChild(clearBtn);
      actions.appendChild(doneBtn);
      box.appendChild(actions);

      pageEl.appendChild(backdrop);
      pageEl.appendChild(box);
      positionFloatingPopover(box, liveAnchor, doc, 290);
      return;
    }

    if (pop.type === 'monthly_cell') {
      const title = doc.createElement('div');
      title.className = 'ops-att-popover-title';
      title.textContent = `${pop.staffName} · ${formatFullDateVi(pop.date)}`;
      box.appendChild(title);

      if (pop.openReq) {
        const reqInfo = doc.createElement('div');
        reqInfo.className = 'ops-att-req-inline';
        reqInfo.textContent = `Yêu cầu sửa: ${pop.openReq.reason || ''}${pop.openReq.expectedCode ? (isManualVerifyRequestUi(pop.openReq) ? ' · Chờ xác minh thủ công' : ` · Đích: ${pop.openReq.expectedCode}`) : ''}`;
        box.appendChild(reqInfo);
      }

      if (pop.error) {
        const errEl = doc.createElement('div');
        errEl.className = 'ops-att-inline-error';
        errEl.textContent = pop.error;
        box.appendChild(errEl);
      }

      const codeLbl = doc.createElement('label');
      codeLbl.className = 'ops-att-field-label';
      codeLbl.textContent = 'Mã công';
      box.appendChild(codeLbl);

      const codeGrid = doc.createElement('div');
      codeGrid.className = 'ops-att-code-choices';
      for (const opt of ATTENDANCE_CODE_OPTIONS_UI) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = `ops-att-choice-btn is-tone-${opt.tone}${pop.draftCode === opt.code ? ' is-selected' : ''}`;
        b.textContent = opt.code;
        b.title = opt.menuLabel;
        b.addEventListener('click', () => {
          pop.draftCode = opt.code;
          render();
        });
        codeGrid.appendChild(b);
      }
      box.appendChild(codeGrid);

      const otLbl = doc.createElement('label');
      otLbl.className = 'ops-att-field-label';
      otLbl.textContent = 'Làm thêm (OT)';
      box.appendChild(otLbl);

      const otRow = doc.createElement('div');
      otRow.className = 'ops-att-ot-choices';
      for (const opt of OVERTIME_OPTIONS_UI) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = `ops-att-choice-btn${pop.draftOt === opt.value ? ' is-selected' : ''}`;
        b.textContent = opt.label;
        b.addEventListener('click', () => {
          pop.draftOt = opt.value;
          if (opt.value === 0) pop.error = '';
          render();
        });
        otRow.appendChild(b);
      }
      box.appendChild(otRow);

      const rInp = doc.createElement('input');
      rInp.type = 'text';
      rInp.className = 'ops-att-input';
      rInp.placeholder = pop.draftOt > 0 ? 'Lý do làm thêm (bắt buộc)...' : 'Lý do làm thêm...';
      rInp.maxLength = 240;
      rInp.value = pop.draftReason || '';
      rInp.disabled = pop.draftOt === 0;
      rInp.addEventListener('input', () => { pop.draftReason = rInp.value; });
      box.appendChild(rInp);

      const nInp = doc.createElement('input');
      nInp.type = 'text';
      nInp.className = 'ops-att-input';
      nInp.placeholder = 'Ghi chú ngày công (tùy chọn)';
      nInp.maxLength = 240;
      nInp.value = pop.draftNote || '';
      nInp.addEventListener('input', () => { pop.draftNote = nInp.value; });
      box.appendChild(nInp);

      const actions = doc.createElement('div');
      actions.className = 'ops-att-popover-actions';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-att-btn-ghost';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', () => closePopover(true));
      const applyBtn = doc.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'ops-att-btn-primary ops-att-btn-sm';
      applyBtn.textContent = 'Lưu tạm';
      applyBtn.addEventListener('click', () => {
        const r = String(pop.draftReason || '').trim();
        if (pop.draftOt > 0 && !r) {
          pop.error = 'Vui lòng nhập lý do khi có làm thêm giờ.';
          render();
          return;
        }
        stageDirtyCell(state.monthly.dirtyMap, pop.origInfo, {
          code: pop.draftCode,
          overtime: pop.draftOt,
          overtimeReason: pop.draftOt > 0 ? r : '',
          note: String(pop.draftNote || '').trim(),
          requestId: pop.origInfo.requestId || ''
        });
        state.activePopover = null;
        render();
      });
      actions.appendChild(cancelBtn);
      actions.appendChild(applyBtn);
      box.appendChild(actions);

      pageEl.appendChild(backdrop);
      pageEl.appendChild(box);
      positionFloatingPopover(box, liveAnchor, doc, 320);
      return;
    }

    if (pop.type === 'reconcile_mismatch') {
      const bounds = getMonthBoundsUi(state.reconcile.ym);
      const title = doc.createElement('div');
      title.className = 'ops-att-popover-title';
      title.textContent = `Đánh dấu Chưa khớp · ${pop.row.name || pop.row.staffId}`;
      box.appendChild(title);

      if (pop.row.targetMarkerName || pop.row.targetMarkerEmail) {
        const targetInfo = doc.createElement('div');
        targetInfo.className = 'ops-att-target-marker';
        targetInfo.textContent = `Người chấm công VP: ${pop.row.targetMarkerName || ''}${pop.row.targetMarkerEmail ? ` (${pop.row.targetMarkerEmail})` : ''}`;
        box.appendChild(targetInfo);
      }

      const existingOpenReqs = (Array.isArray(pop.row.openRequests) ? pop.row.openRequests : [])
        .filter((rq) => rq && String(rq.status || 'OPEN').trim().toUpperCase() === 'OPEN');
      if (existingOpenReqs.length > 0) {
        const exBox = doc.createElement('div');
        exBox.className = 'ops-att-popover-existing-reqs';
        const exLbl = doc.createElement('div');
        exLbl.className = 'ops-att-field-label';
        exLbl.textContent = `Yêu cầu đang mở (${existingOpenReqs.length})`;
        exBox.appendChild(exLbl);
        const canRec = Boolean(state.capabilities.canReconcileAttendance && !state.capabilities.isPersonaReadOnly);
        for (const rq of existingOpenReqs) {
          exBox.appendChild(createOpenMismatchReqDetailEl(rq, { canReconcile: canRec, monthLocked: state.reconcile.monthLocked }));
        }
        box.appendChild(exBox);
      }

      if (pop.error) {
        const errEl = doc.createElement('div');
        errEl.className = 'ops-att-inline-error';
        errEl.textContent = pop.error;
        box.appendChild(errEl);
      }

      const dLbl = doc.createElement('label');
      dLbl.className = 'ops-att-field-label';
      dLbl.textContent = 'Ngày cần sửa';
      box.appendChild(dLbl);

      const dInp = doc.createElement('input');
      dInp.type = 'date';
      dInp.className = 'ops-att-input';
      dInp.min = bounds.min;
      dInp.max = bounds.max;
      dInp.value = pop.date;
      dInp.addEventListener('change', () => { pop.date = dInp.value; });
      box.appendChild(dInp);

      const cLbl = doc.createElement('label');
      cLbl.className = 'ops-att-field-label';
      cLbl.textContent = 'Trạng thái đích cần sửa (tùy chọn)';
      box.appendChild(cLbl);

      const cSel = doc.createElement('select');
      cSel.className = 'ops-att-select';
      const emptyCodeOpt = doc.createElement('option');
      emptyCodeOpt.value = '';
      emptyCodeOpt.textContent = 'Không chỉ định';
      cSel.appendChild(emptyCodeOpt);
      const verifyOnlyOpt = doc.createElement('option');
      verifyOnlyOpt.value = 'VERIFY_ONLY';
      verifyOnlyOpt.textContent = 'Giữ cần xác minh (chưa rõ trạng thái)';
      if (pop.expectedCode === 'VERIFY_ONLY') verifyOnlyOpt.selected = true;
      cSel.appendChild(verifyOnlyOpt);
      for (const opt of ATTENDANCE_CODE_OPTIONS_UI) {
        const o = doc.createElement('option');
        o.value = opt.code;
        o.textContent = opt.menuLabel;
        if (pop.expectedCode === opt.code) o.selected = true;
        cSel.appendChild(o);
      }
      cSel.addEventListener('change', () => { pop.expectedCode = cSel.value; });
      box.appendChild(cSel);

      const oLbl = doc.createElement('label');
      oLbl.className = 'ops-att-field-label';
      oLbl.textContent = 'Làm thêm đích cần sửa (tùy chọn)';
      box.appendChild(oLbl);

      const oSel = doc.createElement('select');
      oSel.className = 'ops-att-select';
      for (const opt of [
        { v: '', l: 'Không chỉ định' },
        { v: '0', l: '0 công' },
        { v: '0.5', l: '0,5 công' },
        { v: '1', l: '1 công' }
      ]) {
        const o = doc.createElement('option');
        o.value = opt.v;
        o.textContent = opt.l;
        if (String(pop.expectedOvertime) === opt.v) o.selected = true;
        oSel.appendChild(o);
      }
      oSel.addEventListener('change', () => { pop.expectedOvertime = oSel.value; });
      box.appendChild(oSel);

      const hintEmpty = doc.createElement('p');
      hintEmpty.className = 'ops-att-card-note';
      hintEmpty.textContent = 'Để trống cả 2 ô đích = yêu cầu giữ mở chờ xác minh thủ công, không tự chuyển Khớp khi lưu lại.';
      box.appendChild(hintEmpty);

      const rLbl = doc.createElement('label');
      rLbl.className = 'ops-att-field-label';
      rLbl.textContent = 'Ghi lỗi / lý do cần chỉnh (bắt buộc)';
      box.appendChild(rLbl);

      const rTxt = doc.createElement('textarea');
      rTxt.className = 'ops-att-textarea';
      rTxt.rows = 3;
      rTxt.maxLength = 300;
      rTxt.placeholder = 'Ghi lỗi / lý do cần chỉnh...';
      rTxt.value = pop.reason || '';
      rTxt.addEventListener('input', () => { pop.reason = rTxt.value; });
      box.appendChild(rTxt);

      const actions = doc.createElement('div');
      actions.className = 'ops-att-popover-actions';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-att-btn-ghost';
      cancelBtn.disabled = Boolean(pop.saving);
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', () => closePopover(true));

      const sendBtn = doc.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'ops-att-btn-primary ops-att-btn-sm';
      sendBtn.setAttribute('data-rec-send-flag', '1');
      sendBtn.disabled = Boolean(pop.saving);
      sendBtn.textContent = pop.saving ? 'Đang gửi...' : 'Gửi người chấm công VP';
      sendBtn.addEventListener('click', async () => {
        const cleanDate = String(pop.date || '').trim();
        const cleanReason = String(pop.reason || '').trim();
        if (!isValidIsoDateUi(cleanDate) || !cleanDate.startsWith(`${state.reconcile.ym}-`)) {
          pop.error = `Ngày cần sửa phải nằm trong ${formatMonthVi(state.reconcile.ym)}.`;
          render();
          return;
        }
        if (!cleanReason) {
          pop.error = 'Vui lòng nhập lý do cần chỉnh sửa.';
          render();
          return;
        }
        if (!client || typeof client.flagAttendanceMismatch !== 'function') {
          pop.error = 'Chưa sẵn sàng kết nối API đánh dấu Chưa khớp.';
          render();
          return;
        }
        pop.saving = true;
        pop.error = '';
        render();
        try {
          const payload = {
            ym: state.reconcile.ym,
            staffId: pop.staffId,
            date: cleanDate,
            reason: cleanReason
          };
          if (pop.expectedCode) payload.expectedCode = pop.expectedCode;
          if (pop.expectedOvertime !== '') payload.expectedOvertime = Number(pop.expectedOvertime);
          await client.flagAttendanceMismatch(payload);
          if (isDestroyed) return;
          state.activePopover = null;
          state.daily.loaded = false;
          state.monthly.loaded = false;
          onToast(`Đã gửi yêu cầu chỉnh sửa cho ${pop.row.targetMarkerName || 'người chấm công VP'}.`, 'success');
          await loadReconcile(state.reconcile.ym, state.reconcile.office, state.reconcile.status);
        } catch (err) {
          if (isDestroyed) return;
          pop.saving = false;
          pop.error = err?.message || 'Không thể gửi yêu cầu Chưa khớp.';
          render();
        }
      });
      actions.appendChild(cancelBtn);
      actions.appendChild(sendBtn);
      box.appendChild(actions);

      pageEl.appendChild(backdrop);
      pageEl.appendChild(box);
      positionFloatingPopover(box, liveAnchor, doc, 330);
    }
  }

  function createOpenMismatchReqDetailEl(rq, { canReconcile, monthLocked }) {
    const item = doc.createElement('div');
    item.className = 'ops-att-req-detail-item';

    const isOpen = String(rq?.status || 'OPEN').trim().toUpperCase() === 'OPEN';
    const isManual = isManualVerifyRequestUi(rq);
    const reqId = String(rq?.reqId || rq?.id || '').trim();

    const chip = doc.createElement('span');
    chip.className = 'ops-att-req-chip is-amber';
    const rp = [`Cần sửa ${formatShortDateVi(rq?.date || rq?.targetDate || '')}`];
    if (!isManual && rq?.expectedCode) rp.push(`Đích: ${String(rq.expectedCode).trim()}`);
    if (rq?.expectedOvertime !== undefined && rq?.expectedOvertime !== null && String(rq.expectedOvertime) !== '') {
      rp.push(`OT: ${formatNumVi(rq.expectedOvertime)}`);
    }
    if (rq?.reason) rp.push(rq.reason);
    chip.textContent = rp.join(' · ');
    item.appendChild(chip);

    if (isOpen && isManual) {
      const badge = doc.createElement('span');
      badge.className = 'ops-att-req-chip is-manual-verify';
      badge.setAttribute('data-rec-manual-badge', reqId || '1');
      badge.textContent = 'Chờ xác minh thủ công';
      item.appendChild(badge);

      if (canReconcile && !monthLocked && reqId) {
        const bar = doc.createElement('div');
        bar.className = 'ops-att-manual-resolve-bar';
        bar.addEventListener('click', (ev) => ev.stopPropagation());

        const noteInp = doc.createElement('input');
        noteInp.type = 'text';
        noteInp.className = 'ops-att-input ops-att-manual-note-input';
        noteInp.placeholder = 'Ghi kết quả xác minh...';
        noteInp.maxLength = 300;
        noteInp.value = state.reconcile.manualNotes.get(reqId) || '';
        noteInp.disabled = state.reconcile.resolvingReqId === reqId;
        noteInp.setAttribute('data-rec-manual-note', reqId);
        noteInp.setAttribute('aria-label', 'Ghi kết quả xác minh');
        noteInp.addEventListener('input', () => {
          state.reconcile.manualNotes.set(reqId, noteInp.value);
        });
        noteInp.addEventListener('click', (ev) => ev.stopPropagation());

        const resolveBtn = doc.createElement('button');
        resolveBtn.type = 'button';
        resolveBtn.className = 'ops-att-btn-secondary ops-att-btn-xs';
        resolveBtn.disabled = state.reconcile.resolvingReqId === reqId;
        resolveBtn.setAttribute('data-rec-manual-resolve', reqId);
        resolveBtn.textContent = state.reconcile.resolvingReqId === reqId ? 'Đang lưu...' : 'Xác nhận đã rõ';
        resolveBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          handleResolveMismatchManual(rq, noteInp);
        });

        bar.appendChild(noteInp);
        bar.appendChild(resolveBtn);
        item.appendChild(bar);
      }
    } else if (isOpen) {
      const hintEl = doc.createElement('span');
      hintEl.className = 'ops-att-req-readonly-hint';
      hintEl.textContent = `Chờ người phụ trách VP sửa đúng mã ${String(rq.expectedCode).trim()}`;
      item.appendChild(hintEl);
    }

    return item;
  }

  /* ==================== MODALS (LEAVE ADJUSTMENT + CLOSE CONFIRM + POSTER PREVIEW) ==================== */
  function renderLeaveModal(pageEl) {
    const m = state.leave.modal;
    if (!m) return;
    const row = m.staffRow || {};
    const sid = String(row.staffId || '').toUpperCase();
    const ent = Number(row.entitledDays ?? 0);
    const adjTotal = Number(row.adjustmentTotal ?? 0);
    const used = Number(row.usedTotal ?? 0);
    const rem = Number(row.remainingDays ?? 0);
    const origStart = String(m.origStartDate ?? row.leaveStartDate ?? '').trim();
    const curStart = String(m.leaveStartDate ?? origStart).trim();
    const startChangedInit = curStart !== origStart;
    const validStartInit = !startChangedInit || isValidIsoDateUi(curStart);
    const estEntInit = startChangedInit && validStartInit
      ? estimateLeaveEntitlementUi(state.leave.year, curStart)
      : null;
    const baseRemInit = estEntInit !== null ? roundHalfStepUi(estEntInit + adjTotal - used) : rem;
    const rawDeltaInit = String(m.deltaStr ?? '').trim().replace(',', '.');
    const parsedDelta = rawDeltaInit === '' ? 0 : Number(rawDeltaInit);
    const validDelta = Number.isFinite(parsedDelta) && parsedDelta !== 0 && Math.abs(parsedDelta * 2 - Math.round(parsedDelta * 2)) < 1e-9;
    const previewAfter = validDelta ? roundHalfStepUi(baseRemInit + parsedDelta) : baseRemInit;
    const invalidAfter = validDelta && previewAfter < 0;
    const disableSaveInit = !validStartInit || invalidAfter;

    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-att-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('data-ops-att-leave-modal', '1');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop && !m.saving) {
        state.leave.modal = null;
        render();
      }
    });

    const modal = doc.createElement('div');
    modal.className = 'ops-att-modal ops-att-leave-modal';

    const title = doc.createElement('h3');
    title.className = 'ops-att-card-title';
    title.textContent = m.readOnly ? `Lịch sử điều chỉnh phép · ${state.leave.year}` : `Điều chỉnh phép năm · ${state.leave.year}`;
    modal.appendChild(title);

    const empInfo = doc.createElement('div');
    empInfo.className = 'ops-att-modal-emp';
    const empName = doc.createElement('strong');
    empName.textContent = row.name || sid;
    const empSub = doc.createElement('span');
    empSub.textContent = `${sid} · ${getOfficeLabelUi(row.attendanceOffice, row.attendanceOfficeLabel)}`;
    empInfo.appendChild(empName);
    empInfo.appendChild(empSub);
    modal.appendChild(empInfo);

    // 3 KPI metrics
    const kpiRow = doc.createElement('div');
    kpiRow.className = 'ops-att-modal-kpis';
    let entValEl = null;
    let remValEl = null;
    for (const k of [
      { key: 'ent', label: 'Được hưởng', val: formatNumVi(estEntInit !== null ? estEntInit : ent) },
      { key: 'used', label: 'Đã dùng', val: formatNumVi(used) },
      { key: 'rem', label: 'Còn lại', val: formatNumVi(baseRemInit) }
    ]) {
      const box = doc.createElement('div');
      box.className = 'ops-att-leave-metric';
      const kl = doc.createElement('div');
      kl.className = 'ops-att-leave-metric-lbl';
      kl.textContent = k.label;
      const kv = doc.createElement('div');
      kv.className = 'ops-att-leave-metric-val';
      kv.textContent = k.val;
      if (k.key === 'ent') entValEl = kv;
      if (k.key === 'rem') remValEl = kv;
      box.appendChild(kl);
      box.appendChild(kv);
      kpiRow.appendChild(box);
    }
    modal.appendChild(kpiRow);

    if (!m.readOnly) {
      if (m.error) {
        const err = doc.createElement('div');
        err.className = 'ops-att-banner ops-att-banner--error';
        err.textContent = m.error;
        modal.appendChild(err);
      }

      const fStart = doc.createElement('div');
      const lStart = doc.createElement('label');
      lStart.className = 'ops-att-field-label';
      lStart.textContent = 'Ngày bắt đầu tính phép (tùy chọn)';
      const iStart = doc.createElement('input');
      iStart.type = 'date';
      iStart.className = 'ops-att-input';
      iStart.value = curStart;
      iStart.setAttribute('data-leave-start-input', '1');
      iStart.addEventListener('change', () => {
        m.leaveStartDate = iStart.value;
        updatePreviewOnly();
      });
      iStart.addEventListener('input', () => {
        m.leaveStartDate = iStart.value;
        updatePreviewOnly();
      });
      fStart.appendChild(lStart);
      fStart.appendChild(iStart);
      modal.appendChild(fStart);

      const formGrid = doc.createElement('div');
      formGrid.className = 'ops-att-modal-form-grid';

      const f1 = doc.createElement('div');
      const l1 = doc.createElement('label');
      l1.className = 'ops-att-field-label';
      l1.textContent = 'Số ngày tăng/giảm (bội số 0,5 ngày khác 0)';
      const i1 = doc.createElement('input');
      i1.type = 'number';
      i1.step = '0.5';
      i1.className = 'ops-att-input';
      i1.value = m.deltaStr;
      i1.setAttribute('data-leave-delta-input', '1');
      i1.addEventListener('input', () => {
        m.deltaStr = i1.value;
        updatePreviewOnly();
      });
      f1.appendChild(l1);
      f1.appendChild(i1);
      formGrid.appendChild(f1);

      const f2 = doc.createElement('div');
      const l2 = doc.createElement('label');
      l2.className = 'ops-att-field-label';
      l2.textContent = 'Ngày hiệu lực';
      const i2 = doc.createElement('input');
      i2.type = 'date';
      i2.className = 'ops-att-input';
      i2.value = m.effectiveDate;
      i2.setAttribute('data-leave-effective-input', '1');
      i2.addEventListener('change', () => { m.effectiveDate = i2.value; });
      f2.appendChild(l2);
      f2.appendChild(i2);
      formGrid.appendChild(f2);
      modal.appendChild(formGrid);

      const f3 = doc.createElement('div');
      const l3 = doc.createElement('label');
      l3.className = 'ops-att-field-label';
      l3.textContent = 'Lý do (bắt buộc)';
      const i3 = doc.createElement('textarea');
      i3.className = 'ops-att-textarea';
      i3.rows = 2;
      i3.maxLength = 300;
      i3.placeholder = 'VD: Chuyển tồn phép theo quyết định BGĐ, điều chỉnh bổ sung...';
      i3.value = m.reason;
      i3.setAttribute('data-leave-reason-input', '1');
      i3.addEventListener('input', () => { m.reason = i3.value; });
      f3.appendChild(l3);
      f3.appendChild(i3);
      modal.appendChild(f3);

      const previewBox = doc.createElement('div');
      previewBox.className = `ops-att-leave-preview${(!validStartInit || invalidAfter) ? ' is-error' : ''}`;
      if (!validStartInit) {
        previewBox.textContent = 'Vui lòng chọn Ngày bắt đầu tính phép hợp lệ (YYYY-MM-DD).';
      } else if (validDelta) {
        previewBox.textContent = `Còn lại sau điều chỉnh: ${formatNumVi(previewAfter)} ngày`;
      } else if (startChangedInit) {
        previewBox.textContent = `Còn lại sau cập nhật ngày tính phép: ${formatNumVi(baseRemInit)} ngày`;
      } else {
        previewBox.textContent = 'Nhập số nguyên khác 0 để xem số phép còn lại sau điều chỉnh.';
      }
      modal.appendChild(previewBox);

      const noteZeroEdit = doc.createElement('p');
      noteZeroEdit.className = 'ops-att-card-note';
      noteZeroEdit.textContent = 'Điều chỉnh này chỉ cập nhật hạn mức phép năm, không sửa trực tiếp ngày công P/K.';
      modal.appendChild(noteZeroEdit);

      const saveBtnRef = doc.createElement('button');
      saveBtnRef.type = 'button';
      saveBtnRef.className = 'ops-att-btn-primary';
      saveBtnRef.setAttribute('data-leave-save-btn', '1');
      saveBtnRef.disabled = m.saving || disableSaveInit;
      saveBtnRef.textContent = m.saving ? 'Đang lưu...' : 'Lưu điều chỉnh phép';
      saveBtnRef.addEventListener('click', () => handleSaveLeaveAdjustment());

      function updatePreviewOnly() {
        const nextStartVal = String(m.leaveStartDate ?? origStart).trim();
        const startChanged = nextStartVal !== origStart;
        const startValid = !startChanged || isValidIsoDateUi(nextStartVal);
        const estEnt = (startChanged && startValid)
          ? estimateLeaveEntitlementUi(state.leave.year, nextStartVal)
          : null;
        const baseRem = estEnt !== null ? roundHalfStepUi(estEnt + adjTotal - used) : rem;
        if (entValEl) entValEl.textContent = formatNumVi(estEnt !== null ? estEnt : ent);
        if (remValEl) remValEl.textContent = formatNumVi(baseRem);

        const rawD = String(m.deltaStr ?? '').trim().replace(',', '.');
        const d = rawD === '' ? 0 : Number(rawD);
        const okDelta = Number.isFinite(d) && d !== 0 && Math.abs(d * 2 - Math.round(d * 2)) < 1e-9;
        const after = okDelta ? roundHalfStepUi(baseRem + d) : baseRem;
        const bad = !startValid || (okDelta && after < 0);
        previewBox.className = `ops-att-leave-preview${bad ? ' is-error' : ''}`;
        if (!startValid) {
          previewBox.textContent = 'Vui lòng chọn Ngày bắt đầu tính phép hợp lệ (YYYY-MM-DD).';
        } else if (okDelta) {
          previewBox.textContent = `Còn lại sau điều chỉnh: ${formatNumVi(after)} ngày`;
        } else if (startChanged) {
          previewBox.textContent = `Còn lại sau cập nhật ngày tính phép: ${formatNumVi(baseRem)} ngày`;
        } else {
          previewBox.textContent = 'Nhập số nguyên khác 0 để xem số phép còn lại sau điều chỉnh.';
        }
        saveBtnRef.disabled = m.saving || bad;
      }

      const actions = doc.createElement('div');
      actions.className = 'ops-att-modal-actions';
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-att-btn-ghost';
      closeBtn.disabled = m.saving;
      closeBtn.textContent = 'Đóng';
      closeBtn.addEventListener('click', () => {
        state.leave.modal = null;
        render();
      });
      actions.appendChild(closeBtn);
      actions.appendChild(saveBtnRef);
      modal.appendChild(actions);
    }

    // Audit History List
    const history = Array.isArray(row.adjustments) ? row.adjustments : [];
    const hBox = doc.createElement('div');
    hBox.className = 'ops-att-leave-history';
    const hTitle = doc.createElement('div');
    hTitle.className = 'ops-att-field-label';
    hTitle.textContent = `Lịch sử điều chỉnh (${history.length})`;
    hBox.appendChild(hTitle);

    if (!history.length) {
      const emp = doc.createElement('p');
      emp.className = 'ops-att-card-note';
      emp.textContent = 'Chưa có lịch sử điều chỉnh phép trong năm này.';
      hBox.appendChild(emp);
    } else {
      const list = doc.createElement('div');
      list.className = 'ops-att-history-list';
      for (const adj of [...history].reverse()) {
        const item = doc.createElement('div');
        item.className = 'ops-att-history-item';
        const dVal = Number(adj?.delta ?? adj?.days ?? 0);
        const top = doc.createElement('div');
        top.className = 'ops-att-history-top';
        const badge = doc.createElement('span');
        badge.className = `ops-att-event-badge ${dVal >= 0 ? 'ops-att-event-badge--makeup' : 'ops-att-event-badge--holiday'}`;
        badge.textContent = `${dVal > 0 ? '+' : ''}${formatNumVi(dVal)} ngày`;
        const eff = doc.createElement('span');
        eff.className = 'ops-att-staff-meta';
        eff.textContent = `Hiệu lực: ${formatFullDateVi(adj?.effectiveDate || '')}`;
        top.appendChild(badge);
        top.appendChild(eff);
        item.appendChild(top);

        const rsn = doc.createElement('div');
        rsn.className = 'ops-att-history-reason';
        rsn.textContent = String(adj?.reason || '');
        item.appendChild(rsn);

        const meta = doc.createElement('div');
        meta.className = 'ops-att-staff-meta';
        const mp = [];
        if (adj?.beforeRemaining !== undefined && adj?.afterRemaining !== undefined) {
          mp.push(`${formatNumVi(adj.beforeRemaining)} -> ${formatNumVi(adj.afterRemaining)}`);
        }
        if (adj?.createdByName || adj?.createdByEmail) mp.push(adj.createdByName || adj.createdByEmail);
        if (adj?.createdAt) mp.push(formatDateTimeVi(adj.createdAt));
        meta.textContent = mp.join(' · ');
        item.appendChild(meta);
        list.appendChild(item);
      }
      hBox.appendChild(list);
    }
    modal.appendChild(hBox);

    if (m.readOnly) {
      const actions = doc.createElement('div');
      actions.className = 'ops-att-modal-actions';
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-att-btn-primary';
      closeBtn.textContent = 'Đóng';
      closeBtn.addEventListener('click', () => {
        state.leave.modal = null;
        render();
      });
      actions.appendChild(closeBtn);
      modal.appendChild(actions);
    }

    backdrop.appendChild(modal);
    pageEl.appendChild(backdrop);
  }

  function renderCloseCompanyModal(pageEl) {
    if (!state.reconcile.closeModalOpen) return;
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-att-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('data-ops-att-close-modal', '1');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop && !state.reconcile.saving) {
        state.reconcile.closeModalOpen = false;
        render();
      }
    });

    const modal = doc.createElement('div');
    modal.className = 'ops-att-modal ops-att-close-modal';

    const title = doc.createElement('h3');
    title.className = 'ops-att-card-title';
    title.textContent = `Xác nhận chốt công toàn công ty · ${formatMonthVi(state.reconcile.ym)}`;
    modal.appendChild(title);

    const warnBox = doc.createElement('div');
    warnBox.className = 'ops-att-banner ops-att-banner--error';
    warnBox.textContent = 'Sau khi chốt, kỳ công cả 3 văn phòng sẽ KHÓA VĨNH VIỄN (không có nút mở lại kể cả Founder) và tự chuyển sang Bảng lương đúng kỳ.';
    modal.appendChild(warnBox);

    const sum = doc.createElement('p');
    sum.className = 'ops-att-card-note';
    sum.textContent = 'Toàn bộ 3 văn phòng đã đối soát Khớp 100% và đủ điều kiện chốt công vĩnh viễn.';
    modal.appendChild(sum);

    const actions = doc.createElement('div');
    actions.className = 'ops-att-modal-actions';
    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ops-att-btn-ghost';
    cancelBtn.disabled = state.reconcile.saving;
    cancelBtn.textContent = 'Hủy';
    cancelBtn.addEventListener('click', () => {
      state.reconcile.closeModalOpen = false;
      render();
    });

    const okBtn = doc.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'ops-att-btn-primary';
    okBtn.setAttribute('data-confirm-close-company', '1');
    okBtn.disabled = state.reconcile.saving;
    okBtn.textContent = state.reconcile.saving ? 'Đang chốt...' : 'Xác nhận chốt vĩnh viễn';
    okBtn.addEventListener('click', () => handleConfirmCloseCompany());

    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);
    modal.appendChild(actions);

    backdrop.appendChild(modal);
    pageEl.appendChild(backdrop);
  }

  function renderPreviewModal(pageEl) {
    if (!state.previewModal?.previewUrl) return;
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-att-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) {
        closePreviewModal();
        render();
      }
    });

    const modal = doc.createElement('div');
    modal.className = 'ops-att-modal';

    const title = doc.createElement('h3');
    title.className = 'ops-att-card-title';
    title.textContent = `Ảnh Lịch trực ${formatMonthVi(state.ym)} (1240x700)`;

    const hint = doc.createElement('p');
    hint.className = 'ops-att-card-note';
    hint.textContent = 'Nhấn giữ trực tiếp vào ảnh trên điện thoại để lưu/sao chép, hoặc bấm Tải ảnh PNG bên dưới để gửi lên Zalo.';

    const img = doc.createElement('img');
    img.className = 'ops-att-modal-img';
    img.src = state.previewModal.previewUrl;
    img.alt = `Lịch đi làm thứ Bảy ${formatMonthVi(state.ym)}`;

    const actions = doc.createElement('div');
    actions.className = 'ops-att-modal-actions';

    const dlLink = doc.createElement('a');
    dlLink.className = 'ops-att-btn-secondary';
    dlLink.href = state.previewModal.previewUrl;
    dlLink.download = state.previewModal.fileName || 'lich-truc.png';
    dlLink.style.textDecoration = 'none';
    dlLink.textContent = 'Tải ảnh PNG';

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ops-att-btn-primary';
    closeBtn.textContent = 'Đóng';
    closeBtn.addEventListener('click', () => {
      closePreviewModal();
      render();
    });

    actions.appendChild(dlLink);
    actions.appendChild(closeBtn);

    modal.appendChild(title);
    modal.appendChild(hint);
    modal.appendChild(img);
    modal.appendChild(actions);
    backdrop.appendChild(modal);
    pageEl.appendChild(backdrop);
  }

  /* ==================== MAIN RENDER (WITH SCROLL PRESERVATION) ==================== */
  function getSubtitleForTab() {
    if (state.activeTab === 'duty') {
      return state.canEditDuty ? 'Lịch làm việc của các văn phòng' : 'Xem lịch trực tất cả văn phòng';
    }
    if (state.activeTab === 'my_attendance') return 'Theo dõi công và phép năm cá nhân';
    if (state.activeTab === 'daily') return 'Ghi nhận công hằng ngày và làm thêm giờ';
    if (state.activeTab === 'monthly') return 'Tổng hợp công cả tháng theo văn phòng';
    if (state.activeTab === 'leave') return 'Quản lý quỹ phép năm dương lịch (01/01–31/12)';
    if (state.activeTab === 'reconcile') return 'Đối soát 3 văn phòng và chốt công vĩnh viễn';
    if (state.activeTab === 'company_payroll') return 'Bảng lương, bảo hiểm xã hội và quy tắc lương toàn công ty';
    if (state.activeTab === 'my_payslip') return 'Xem phiếu lương cá nhân sau khi kỳ lương đã chốt';
    return 'Lịch làm việc và chấm công văn phòng';
  }

  function renderEmbeddedPayrollTab(shell, mode) {
    const isCompany = mode === 'company';
    const targetTabKey = isCompany ? 'company_payroll' : 'my_payslip';
    const host = doc.createElement('div');
    host.className = isCompany ? 'ops-att-company-payroll-host' : 'ops-att-my-payslip-host';
    host.setAttribute(isCompany ? 'data-ops-att-company-payroll-host' : 'data-ops-att-my-payslip-host', '1');
    host.textContent = isCompany ? 'Đang tải Lương & Bảo hiểm...' : 'Đang tải Phiếu lương của tôi...';
    shell.appendChild(host);

    const seq = ++embeddedPayrollMountSeq;
    import('./OpsPayrollInsuranceView.js')
      .then((mod) => {
        if (isDestroyed || seq !== embeddedPayrollMountSeq || state.activeTab !== targetTabKey) return null;
        const fn = mod?.mountOpsPayrollInsuranceView || mod?.renderOpsPayrollInsuranceView || mod?.default;
        if (typeof fn !== 'function') throw new Error('PAYROLL_VIEW_UNAVAILABLE');
        return fn(
          host,
          { ...ctx, actor: state.actor || ctx?.actor },
          isCompany
            ? { mode: 'company', initialTab: 'payroll', initialYm: state.ym }
            : { mode: 'personal_only', initialTab: 'my_payslip', initialYm: state.ym }
        );
      })
      .then((cleanup) => {
        const cleanupFn = typeof cleanup === 'function'
          ? cleanup
          : (cleanup && typeof cleanup.destroy === 'function' ? () => cleanup.destroy() : null);
        if (cleanupFn) {
          if (isDestroyed || seq !== embeddedPayrollMountSeq || state.activeTab !== targetTabKey) {
            try { cleanupFn(); } catch { /* noop */ }
          } else {
            embeddedPayrollCleanup = cleanupFn;
          }
        }
      })
      .catch((err) => {
        if (isDestroyed || seq !== embeddedPayrollMountSeq || state.activeTab !== targetTabKey) return;
        host.innerHTML = '';
        const errBox = doc.createElement('div');
        errBox.className = 'ops-att-banner ops-att-banner--error';
        errBox.textContent = isCompany
          ? `Không thể tải Lương & Bảo hiểm (${err?.message || 'lỗi tải module'}).`
          : `Không thể tải Phiếu lương của tôi (${err?.message || 'lỗi tải module'}).`;
        host.appendChild(errBox);
      });
  }

  function render() {
    if (isDestroyed || !container) return;

    unmountEmbeddedPayrollSubView();

    // Preserve horizontal/vertical scroll inside monthly grid & outer scroll container
    const prevGrid = container.querySelector('[data-ops-att-monthly-grid="1"]');
    const savedGridScrollLeft = prevGrid ? prevGrid.scrollLeft : 0;
    const savedGridScrollTop = prevGrid ? prevGrid.scrollTop : 0;
    const win = doc?.defaultView || globalThis;
    const savedWinY = Number(win?.scrollY) || 0;

    container.innerHTML = '';

    const page = doc.createElement('div');
    page.className = 'ops-att-page';
    page.setAttribute('data-ops-attendance-view', '1');
    page.setAttribute('data-ops-att-active-tab', state.activeTab || '');

    const shell = doc.createElement('div');
    shell.className = 'ops-att-shell';

    // Page Header
    const header = doc.createElement('header');
    header.className = 'ops-att-header';

    const hLeft = doc.createElement('div');
    hLeft.className = 'ops-att-header-left';

    const h1 = doc.createElement('h1');
    h1.className = 'ops-att-title';
    h1.textContent = 'Chấm công';

    const sub = doc.createElement('p');
    sub.className = 'ops-att-subtitle';
    sub.textContent = getSubtitleForTab();

    hLeft.appendChild(h1);
    hLeft.appendChild(sub);
    header.appendChild(hLeft);

    const actorDisplayName = String(state.actor?.name || state.actor?.email || 'Nhân sự').trim();
    const roleTag = state.capabilities.canCloseCompanyAttendance
      ? 'Chốt công'
      : (state.canEditDuty
        ? 'Quản lý lịch trực'
        : (state.capabilities.canMarkAttendance ? 'Chấm công VP' : 'Chỉ xem'));
    const pill = doc.createElement('div');
    pill.className = 'ops-att-role-pill';
    pill.textContent = `${actorDisplayName} · ${roleTag}`;
    header.appendChild(pill);
    shell.appendChild(header);

    // Zero-tab access guard (e.g., NV006)
    if (!state.tabs.length) {
      const denied = doc.createElement('div');
      denied.className = 'ops-att-banner ops-att-banner--error';
      denied.setAttribute('data-ops-att-denied', '1');
      denied.textContent = 'Tài khoản hiện tại không có quyền truy cập phân hệ Chấm công & Lịch trực.';
      shell.appendChild(denied);
      page.appendChild(shell);
      container.appendChild(page);
      return;
    }

    // Role-based single-row tab bar
    const tabBar = doc.createElement('nav');
    tabBar.className = 'ops-att-tabbar';
    tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('aria-label', 'Danh mục Chấm công');
    tabBar.setAttribute('data-ops-att-tab-count', String(state.tabs.length));

    for (const tabKey of state.tabs) {
      const def = ATTENDANCE_TAB_DEFS_UI[tabKey];
      if (!def) continue;
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = `ops-att-tab${state.activeTab === tabKey ? ' is-active' : ''}`;
      btn.setAttribute('aria-selected', state.activeTab === tabKey ? 'true' : 'false');
      btn.setAttribute('data-ops-att-tab', tabKey);

      const spanDesk = doc.createElement('span');
      spanDesk.className = 'ops-att-tab-desktop';
      spanDesk.textContent = def.labelDesktop;

      const spanMob = doc.createElement('span');
      spanMob.className = 'ops-att-tab-mobile';
      spanMob.textContent = def.labelMobile;

      btn.appendChild(spanDesk);
      btn.appendChild(spanMob);
      btn.addEventListener('click', () => {
        if (state.activeTab === tabKey) return;
        const fromTab = state.activeTab;
        guardUnsaved(fromTab, () => {
          state.activePopover = null;
          state.userPickedTab = true;
          state.activeTab = tabKey;
          render();
          loadActiveTabData(false);
        });
      });
      tabBar.appendChild(btn);
    }
    shell.appendChild(tabBar);

    // Inline unsaved warning banner (if pending action)
    if (state.pendingConfirm) {
      const warn = doc.createElement('div');
      warn.className = 'ops-att-unsaved-banner';
      warn.setAttribute('data-ops-att-unsaved-confirm', '1');
      const msg = doc.createElement('span');
      msg.textContent = state.pendingConfirm.message;
      warn.appendChild(msg);

      const btns = doc.createElement('div');
      btns.className = 'ops-att-unsaved-actions';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-att-btn-ghost ops-att-btn-xs';
      cancelBtn.textContent = 'Hủy bỏ';
      cancelBtn.addEventListener('click', () => {
        state.pendingConfirm = null;
        render();
      });
      const goBtn = doc.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'ops-att-btn-primary ops-att-btn-xs';
      goBtn.textContent = 'Tiếp tục không lưu';
      goBtn.addEventListener('click', () => {
        const fn = state.pendingConfirm?.onProceed;
        if (typeof fn === 'function') fn();
      });
      btns.appendChild(cancelBtn);
      btns.appendChild(goBtn);
      warn.appendChild(btns);
      shell.appendChild(warn);
    }

    if (state.activeTab === 'duty') {
      renderDutyTab(shell);
    } else if (state.activeTab === 'my_attendance') {
      renderMyAttendanceTab(shell);
    } else if (state.activeTab === 'daily') {
      renderDailyTab(shell);
    } else if (state.activeTab === 'monthly') {
      renderMonthlyTab(shell);
    } else if (state.activeTab === 'leave') {
      renderLeaveTab(shell);
    } else if (state.activeTab === 'reconcile') {
      renderReconcileTab(shell);
    } else if (state.activeTab === 'company_payroll') {
      renderEmbeddedPayrollTab(shell, 'company');
    } else if (state.activeTab === 'my_payslip') {
      renderEmbeddedPayrollTab(shell, 'personal_only');
    }

    page.appendChild(shell);
    renderActivePopover(page);
    renderLeaveModal(page);
    renderCloseCompanyModal(page);
    renderPreviewModal(page);
    container.appendChild(page);

    // Restore scroll positions smoothly
    if (savedGridScrollLeft || savedGridScrollTop) {
      const nextGrid = container.querySelector('[data-ops-att-monthly-grid="1"]');
      if (nextGrid) {
        nextGrid.scrollLeft = savedGridScrollLeft;
        nextGrid.scrollTop = savedGridScrollTop;
      }
    }
    if (savedWinY > 0 && typeof win?.scrollTo === 'function') {
      try { win.scrollTo(0, savedWinY); } catch { /* noop */ }
    }
  }

  // Initial synchronous render + live bootstrap fetch
  render();
  loadBootstrap(state.ym);

  return {
    destroy() {
      isDestroyed = true;
      unmountEmbeddedPayrollSubView();
      closePreviewModal();
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('keydown', handleDocKeyDown);
        doc.removeEventListener('click', handleDocClick);
      }
      if (container) container.innerHTML = '';
    }
  };
}

export const renderOpsAttendanceView = mountOpsAttendanceView;
export default mountOpsAttendanceView;
