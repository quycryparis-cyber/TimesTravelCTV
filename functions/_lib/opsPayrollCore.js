/**
 * Times Travel CTV v6.11.92 (The 37 — Dot 3/4 KT37.03B)
 * Shared Pure Payroll, Insurance, Overtime, Mid-Month Split & Obligations Engine.
 *
 * Implements ALL 13 locked Founder decisions (1A, 2B, 3A, 4A, 5A, 6B, 7B, 8A, 9, 10A, 11A, 12A, 13A)
 * plus Q5 (Math.round final VND + over-standard-days warning), Q6 (Personal payslip CL + T11 Excel),
 * and Q7 (Lan Anh direct lock 7B -> DNC pending approval -> multi-tranche bank reconcile -> 7-group report).
 *
 * INVARIANTS:
 *   - Pure ES module (0 external deps, 0 Firestore I/O, 0 DOM, 0 Unicode emoji).
 *   - Single Math.round ONLY on final VND outputs (no repeated intermediate rounding).
 *   - Missing rule / unentered BH NEVER silently coerced to 0 VND.
 *   - Employee BH deduction (K) NEVER double-counted in company cost (`grossSalaryJ + employerCostInsuranceVnd`).
 *   - Closing payroll NEVER creates `Da chi` vouchers (only obligations + pending DNC proposals).
 */
import {
  sanitizeOpsText,
  cleanOpsDocId,
  normalizeCanonicalStaffId
} from './opsSchema.js';
import {
  ATTENDANCE_OFFICES,
  ATTENDANCE_OFFICE_LABELS,
  getDaysInMonthMeta,
  normalizeAttendanceOfficeCode,
  normalizeAttendanceCode,
  normalizeCostCenterOfficeCode,
  isValidYearMonth,
  isValidIsoDate,
  csvEscapeCell
} from './opsAttendanceCore.js';

export const COST_CENTER_OFFICES = Object.freeze(['VPPT', 'VPĐN', 'VPHN', 'HQ']);

export const COST_CENTER_LABELS = Object.freeze({
  VPPT: 'Phú Thọ',
  'VPĐN': 'Đà Nẵng',
  VPHN: 'Hà Nội',
  HQ: 'Trụ sở'
});

// Decision 3A (12:56): NV007 (Phuong Linh) & NV009 (Ngoc Bich) count attendance in VPPT
// but report payroll/insurance cost in HQ (Tru so), keeping profile V = TRU SO intact.
export const HQ_COST_CENTER_OVERRIDE_STAFF_IDS = Object.freeze(['NV007', 'NV009']);

export const SALARY_MODES = Object.freeze({
  ATTENDANCE_BASED: 'ATTENDANCE_BASED',
  FIXED_NON_ATTENDANCE: 'FIXED_NON_ATTENDANCE',
  CUSTOM: 'CUSTOM'
});

export const SALARY_MODE_LABELS = Object.freeze({
  ATTENDANCE_BASED: 'Theo công',
  FIXED_NON_ATTENDANCE: 'Cố định (không chấm công)',
  CUSTOM: 'Chế độ riêng'
});

export const ALLOWANCE_MODES = Object.freeze({
  FULL: 'FULL',
  PRORATED: 'PRORATED'
});

export const ALLOWANCE_MODE_LABELS = Object.freeze({
  FULL: 'Hưởng đủ cố định',
  PRORATED: 'Tỷ lệ theo công (E/F)'
});

export const OT_DAY_TYPES = Object.freeze([
  'WEEKDAY',
  'WEEKEND',
  'HOLIDAY',
  'COMP_OFF_MAKEUP',
  'NIGHT_EXTRA'
]);

export const OT_DAY_TYPE_LABELS = Object.freeze({
  WEEKDAY: 'Ngày thường',
  WEEKEND: 'Ngày nghỉ cuối tuần',
  HOLIDAY: 'Ngày lễ / Tết',
  COMP_OFF_MAKEUP: 'Ngày làm bù theo lịch',
  NIGHT_EXTRA: 'Phụ trội làm đêm'
});

// Legal reference minimums (Dieu 98 BLLD & Dieu 55 ND145/2020) — warning only, Lan Anh configures valid rates
export const OT_STATUTORY_MIN_MULTIPLIERS = Object.freeze({
  WEEKDAY: 1.5,
  WEEKEND: 2.0,
  HOLIDAY: 3.0,
  COMP_OFF_MAKEUP: 1.0,
  NIGHT_EXTRA: 0.3
});

export const HISTORICAL_T11_BH_REFERENCE = Object.freeze({
  employerRatePct: 21.5,
  employeeRatePct: 10.5,
  label: 'Tham chiếu lịch sử T11/2026 (21,5% DN / 10,5% NLĐ) — không tự nhân tỷ lệ cho năm 2027'
});

export const PAYROLL_RUN_STATUSES = Object.freeze({
  DRAFT_FROM_ATTENDANCE: 'DRAFT_FROM_ATTENDANCE',
  CLOSED: 'CLOSED'
});

export const PAYROLL_RUN_STATUS_LABELS = Object.freeze({
  DRAFT_FROM_ATTENDANCE: 'Bản dự kiến',
  CLOSED: 'Đã chốt khóa vĩnh viễn'
});

export const OBLIGATION_TYPES = Object.freeze({
  NET_SALARY: 'NET_SALARY',
  SOCIAL_INSURANCE: 'SOCIAL_INSURANCE',
  PIT_TAX: 'PIT_TAX'
});

export const OBLIGATION_TYPE_LABELS = Object.freeze({
  NET_SALARY: 'Lương thực lĩnh',
  SOCIAL_INSURANCE: 'Bảo hiểm phải nộp (DN + NLĐ)',
  PIT_TAX: 'Thuế TNCN phải nộp'
});

export const OBLIGATION_STATUSES = Object.freeze({
  PENDING_PAYMENT: 'PENDING_PAYMENT',
  PARTIAL_PAID: 'PARTIAL_PAID',
  PAID: 'PAID'
});

export const OBLIGATION_STATUS_LABELS = Object.freeze({
  PENDING_PAYMENT: 'Chưa chi',
  PARTIAL_PAID: 'Chi một phần',
  PAID: 'Đã chi'
});

export const PAYROLL_ERROR_CODES = Object.freeze({
  FORBIDDEN: 'PAYROLL_FORBIDDEN',
  LIVE_DISABLED: 'PAYROLL_LIVE_DISABLED',
  INVALID_YM: 'INVALID_YM',
  INVALID_STAFF_ID: 'INVALID_STAFF_ID',
  ATTENDANCE_NOT_CLOSED: 'ATTENDANCE_NOT_CLOSED',
  ALREADY_CLOSED: 'PAYROLL_ALREADY_CLOSED',
  PERMANENTLY_LOCKED: 'PAYROLL_PERMANENTLY_LOCKED',
  MISSING_RULE: 'PAYROLL_MISSING_RULE',
  MISSING_OT_RULE: 'PAYROLL_MISSING_OT_RULE',
  MISSING_BH_INPUT: 'PAYROLL_MISSING_BH_INPUT',
  INVALID_RULE_SEGMENTS: 'PAYROLL_INVALID_RULE_SEGMENTS',
  FOREIGN_PAYSLIP_FORBIDDEN: 'FOREIGN_PAYSLIP_FORBIDDEN',
  PAYSLIP_NOT_CLOSED: 'PAYSLIP_NOT_CLOSED',
  PILOT_ONLY: 'PAYROLL_PILOT_ONLY'
});

export const PAYROLL_WARNING_CODES = Object.freeze({
  OVER_STANDARD_DAYS: 'OVER_STANDARD_DAYS_WARNING',
  OT_BELOW_STATUTORY_MIN: 'OT_BELOW_STATUTORY_MIN_WARNING',
  MISSING_OT_RULE: 'MISSING_OT_RULE_WARNING',
  BH_NOT_ENTERED: 'BH_NOT_ENTERED_WARNING',
  MISSING_RULE: 'MISSING_RULE_WARNING',
  MISSING_STANDARD_DAYS: 'MISSING_STANDARD_DAYS_WARNING',
  NEGATIVE_NET_PAY: 'NEGATIVE_NET_PAY_WARNING'
});

function roundVnd(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n);
}

function round1(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10) / 10;
}

function toFiniteNumberOrNull(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/\s+/g, '').replace(/,/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function toNonNegVndOrNull(val) {
  const n = toFiniteNumberOrNull(val);
  if (n === null) return null;
  return n < 0 ? 0 : roundVnd(n);
}

function toSignedVndOrNull(val) {
  const n = toFiniteNumberOrNull(val);
  if (n === null) return null;
  return roundVnd(n);
}

function safeEnvTag(dataEnv) {
  return String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
}

export function buildPayrollRuleDocId(dataEnv, staffId) {
  const sid = normalizeCanonicalStaffId(staffId) || String(staffId || '').trim().toUpperCase();
  return cleanOpsDocId(`${safeEnvTag(dataEnv)}__${sid}`, 80);
}

export function buildPayrollRunDocId(dataEnv, ym) {
  return cleanOpsDocId(`${safeEnvTag(dataEnv)}__${String(ym || '').trim()}`, 64);
}

export function buildPayrollObligationDocId(dataEnv, ym, payrollVersion, staffId, obligationType) {
  const sid = obligationType === OBLIGATION_TYPES.NET_SALARY
    ? (normalizeCanonicalStaffId(staffId) || String(staffId || '').trim().toUpperCase())
    : 'COMPANY';
  const ver = Math.max(1, Math.floor(Number(payrollVersion) || 1));
  const typ = String(obligationType || '').trim().toUpperCase();
  return cleanOpsDocId(`${safeEnvTag(dataEnv)}__${String(ym || '').trim()}__v${ver}__${sid}__${typ}`, 120);
}

export function normalizeCostCenterOfficeStrict(raw, fallback = 'HQ') {
  const code = normalizeCostCenterOfficeCode(raw || '');
  if (COST_CENTER_OFFICES.includes(code)) return code;
  const f = String(raw || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().trim();
  if (f.includes('phu tho') || f === 'pt' || f === 'vppt') return 'VPPT';
  if (f.includes('da nang') || f === 'dn' || f === 'vpdn') return 'VPĐN';
  if (f.includes('ha noi') || f === 'hn' || f === 'vphn') return 'VPHN';
  if (f.includes('tru so') || f === 'hq' || f === 'ts') return 'HQ';
  return COST_CENTER_OFFICES.includes(fallback) ? fallback : 'HQ';
}

export function resolveDefaultCostCenterOffice(staff = {}) {
  const sid = normalizeCanonicalStaffId(staff?.staffId || staff?.T || '') || String(staff?.staffId || '').trim().toUpperCase();
  if (HQ_COST_CENTER_OVERRIDE_STAFF_IDS.includes(sid)) return 'HQ';
  const explicit = staff?.costCenterOffice || staff?.costCenter;
  if (explicit) return normalizeCostCenterOfficeStrict(explicit, 'HQ');
  const profileV = staff?.profileOfficeV || staff?.branch || staff?.branchCode || staff?.V || '';
  if (profileV) return normalizeCostCenterOfficeStrict(profileV, 'HQ');
  const attCg = normalizeAttendanceOfficeCode(staff?.attendanceOffice || staff?.attendanceOfficeCg || '');
  if (ATTENDANCE_OFFICES.includes(attCg)) return attCg;
  return 'HQ';
}

export function normalizeSalaryMode(raw, attendanceOffice = '') {
  const s = String(raw || '').trim().toUpperCase();
  if (s === SALARY_MODES.FIXED_NON_ATTENDANCE || s === 'FIXED' || s === 'CO_DINH') {
    return SALARY_MODES.FIXED_NON_ATTENDANCE;
  }
  if (s === SALARY_MODES.CUSTOM || s === 'RIENG') {
    return SALARY_MODES.CUSTOM;
  }
  if (s === SALARY_MODES.ATTENDANCE_BASED || s === 'BY_ATTENDANCE' || s === 'THEO_CONG') {
    return SALARY_MODES.ATTENDANCE_BASED;
  }
  const attCode = normalizeAttendanceOfficeCode(attendanceOffice);
  return ATTENDANCE_OFFICES.includes(attCode)
    ? SALARY_MODES.ATTENDANCE_BASED
    : SALARY_MODES.FIXED_NON_ATTENDANCE;
}

export function normalizeAllowanceItem(item = {}, idx = 0) {
  const src = item && typeof item === 'object' ? item : {};
  const id = sanitizeOpsText(src.id || `alw_${idx + 1}`, 48).replace(/[^a-zA-Z0-9_-]/g, '') || `alw_${idx + 1}`;
  const label = sanitizeOpsText(src.label || src.name || `Khoản ${idx + 1}`, 120);
  const amountVnd = toNonNegVndOrNull(src.amountVnd ?? src.amount) ?? 0;
  const rawMode = String(src.mode || ALLOWANCE_MODES.FULL).trim().toUpperCase();
  const mode = rawMode === ALLOWANCE_MODES.PRORATED || rawMode === 'BY_ATTENDANCE' || rawMode === 'THEO_CONG'
    ? ALLOWANCE_MODES.PRORATED
    : ALLOWANCE_MODES.FULL;
  const effectiveFrom = isValidIsoDate(src.effectiveFrom) ? String(src.effectiveFrom).trim() : '';
  const effectiveTo = isValidIsoDate(src.effectiveTo) ? String(src.effectiveTo).trim() : '';
  const reason = sanitizeOpsText(src.reason || src.note || '', 240);
  return { id, label, amountVnd, mode, effectiveFrom, effectiveTo, reason };
}

export function normalizeOtMultipliers(raw = null) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  let hasAnyConfigured = false;
  for (const dt of OT_DAY_TYPES) {
    const val = toFiniteNumberOrNull(raw[dt]);
    if (val !== null && val >= 0) {
      out[dt] = Math.round(val * 100) / 100;
      hasAnyConfigured = true;
    } else {
      out[dt] = null;
    }
  }
  return hasAnyConfigured ? out : null;
}

export function checkOtMultiplierWarnings(otMultipliers = null) {
  if (!otMultipliers || typeof otMultipliers !== 'object') return [];
  const warnings = [];
  for (const dt of ['WEEKDAY', 'WEEKEND', 'HOLIDAY']) {
    const val = otMultipliers[dt];
    if (val === null || val === undefined) continue;
    const min = OT_STATUTORY_MIN_MULTIPLIERS[dt];
    if (Number(val) < min) {
      warnings.push({
        code: PAYROLL_WARNING_CODES.OT_BELOW_STATUTORY_MIN,
        dayType: dt,
        configured: Number(val),
        statutoryMin: min,
        message: `Hệ số làm thêm ${OT_DAY_TYPE_LABELS[dt]} (${val}x) thấp hơn mức tối thiểu pháp luật (${min}x theo Điều 98 BLLĐ).`
      });
    }
  }
  return warnings;
}

export function normalizeSalarySegment(seg = {}, idx = 0, defaultFrom = '2027-01-01', defaultBase = 0) {
  const src = seg && typeof seg === 'object' ? seg : {};
  const fromDate = isValidIsoDate(src.fromDate || src.effectiveFrom) ? String(src.fromDate || src.effectiveFrom).trim() : defaultFrom;
  const toDate = isValidIsoDate(src.toDate || src.effectiveTo) ? String(src.toDate || src.effectiveTo).trim() : '';
  const baseSalaryVnd = toNonNegVndOrNull(src.baseSalaryVnd ?? src.baseSalary) ?? defaultBase;
  const rawFactor = toFiniteNumberOrNull(src.probationFactor ?? src.factor);
  const probationFactor = rawFactor !== null && rawFactor > 0 ? Math.round(rawFactor * 1000) / 1000 : 1;
  const label = sanitizeOpsText(src.label || (probationFactor < 1 ? 'Thử việc' : 'Chính thức'), 80);
  return {
    id: sanitizeOpsText(src.id || `seg_${idx + 1}`, 40),
    fromDate,
    toDate,
    baseSalaryVnd,
    probationFactor,
    label
  };
}

export function validateNonOverlappingSegments(segments = []) {
  if (!Array.isArray(segments) || segments.length === 0) return { ok: true, segments: [] };
  const sorted = [...segments].sort((a, b) => String(a.fromDate || '').localeCompare(String(b.fromDate || '')));
  for (let i = 0; i < sorted.length; i += 1) {
    const cur = sorted[i];
    if (!isValidIsoDate(cur.fromDate)) {
      return { ok: false, error: `Khoảng lương #${i + 1} thiếu ngày bắt đầu hợp lệ.` };
    }
    if (cur.toDate && !isValidIsoDate(cur.toDate)) {
      return { ok: false, error: `Khoảng lương #${i + 1} có ngày kết thúc không hợp lệ.` };
    }
    if (cur.toDate && cur.toDate < cur.fromDate) {
      return { ok: false, error: `Khoảng lương #${i + 1} có ngày kết thúc nhỏ hơn ngày bắt đầu.` };
    }
    if (cur.baseSalaryVnd === null || cur.baseSalaryVnd < 0) {
      return { ok: false, error: `Khoảng lương #${i + 1} có mức lương cơ bản không hợp lệ.` };
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      if (!prev.toDate || cur.fromDate <= prev.toDate) {
        return {
          ok: false,
          error: `Khoảng lương #${i} và #${i + 1} bị chồng lấn ngày hiệu lực (${prev.fromDate}..${prev.toDate || 'mở'} và ${cur.fromDate}).`
        };
      }
    }
  }
  return { ok: true, segments: sorted };
}

export function normalizePayrollRuleInput(raw = {}, existing = null, { staff = {}, actor = {}, nowIso = new Date().toISOString() } = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const prev = existing && typeof existing === 'object' ? existing : null;
  const staffId = normalizeCanonicalStaffId(src.staffId || prev?.staffId || staff?.staffId || '')
    || String(src.staffId || prev?.staffId || staff?.staffId || '').trim().toUpperCase();
  if (!staffId) {
    return { ok: false, code: PAYROLL_ERROR_CODES.INVALID_STAFF_ID, message: 'Thiếu mã nhân viên hợp lệ.' };
  }

  const attendanceOffice = normalizeAttendanceOfficeCode(src.attendanceOffice ?? prev?.attendanceOffice ?? staff?.attendanceOffice ?? '');
  const salaryMode = normalizeSalaryMode(src.salaryMode ?? prev?.salaryMode ?? '', attendanceOffice);
  const effectiveFrom = isValidIsoDate(src.effectiveFrom)
    ? String(src.effectiveFrom).trim()
    : (isValidIsoDate(prev?.effectiveFrom) ? prev.effectiveFrom : `${nowIso.slice(0, 7)}-01`);
  const effectiveTo = src.effectiveTo === ''
    ? ''
    : (isValidIsoDate(src.effectiveTo) ? String(src.effectiveTo).trim() : (isValidIsoDate(prev?.effectiveTo) ? prev.effectiveTo : ''));
  if (effectiveTo && effectiveTo < effectiveFrom) {
    return { ok: false, code: PAYROLL_ERROR_CODES.INVALID_RULE_SEGMENTS, message: 'Ngày kết thúc hiệu lực không được nhỏ hơn ngày bắt đầu.' };
  }

  const baseSalaryVnd = toNonNegVndOrNull(src.baseSalaryVnd ?? src.baseSalary ?? prev?.baseSalaryVnd);
  if (baseSalaryVnd === null || baseSalaryVnd <= 0) {
    return { ok: false, code: PAYROLL_ERROR_CODES.MISSING_RULE, message: 'Lương cơ bản phải là số nguyên dương (> 0).' };
  }

  const rawProbFactor = toFiniteNumberOrNull(src.probationFactor ?? prev?.probationFactor ?? 1);
  const probationFactor = rawProbFactor !== null && rawProbFactor > 0 ? Math.round(rawProbFactor * 1000) / 1000 : 1;

  const costCenterOffice = normalizeCostCenterOfficeStrict(
    src.costCenterOffice ?? prev?.costCenterOffice ?? resolveDefaultCostCenterOffice({ ...staff, staffId }),
    resolveDefaultCostCenterOffice({ ...staff, staffId })
  );

  const customStandardDays = toFiniteNumberOrNull(src.customStandardDays ?? prev?.customStandardDays);
  const fixedAllowances = Array.isArray(src.fixedAllowances)
    ? src.fixedAllowances.map((it, idx) => normalizeAllowanceItem(it, idx)).filter((it) => it.label && it.amountVnd >= 0)
    : (Array.isArray(prev?.fixedAllowances) ? prev.fixedAllowances.map((it, idx) => normalizeAllowanceItem(it, idx)) : []);
  const fixedDeductions = Array.isArray(src.fixedDeductions)
    ? src.fixedDeductions.map((it, idx) => normalizeAllowanceItem(it, idx)).filter((it) => it.label && it.amountVnd >= 0)
    : (Array.isArray(prev?.fixedDeductions) ? prev.fixedDeductions.map((it, idx) => normalizeAllowanceItem(it, idx)) : []);

  const rawSegments = Array.isArray(src.salarySegments)
    ? src.salarySegments
    : (Array.isArray(prev?.salarySegments) ? prev.salarySegments : []);
  const normalizedSegments = rawSegments.map((s, i) => normalizeSalarySegment(s, i, effectiveFrom, baseSalaryVnd));
  const segCheck = validateNonOverlappingSegments(normalizedSegments);
  if (!segCheck.ok) {
    return { ok: false, code: PAYROLL_ERROR_CODES.INVALID_RULE_SEGMENTS, message: segCheck.error };
  }

  const otEnabled = src.otEnabled !== undefined
    ? Boolean(src.otEnabled)
    : (prev?.otEnabled !== undefined ? Boolean(prev.otEnabled) : salaryMode === SALARY_MODES.ATTENDANCE_BASED);
  const otMultipliers = src.otMultipliers !== undefined
    ? normalizeOtMultipliers(src.otMultipliers)
    : normalizeOtMultipliers(prev?.otMultipliers || null);
  const otWarnings = otEnabled ? checkOtMultiplierWarnings(otMultipliers) : [];

  const bhParticipates = src.bhParticipates !== undefined
    ? Boolean(src.bhParticipates)
    : (prev?.bhParticipates !== undefined ? Boolean(prev.bhParticipates) : true);
  const bhReferenceBaseVnd = toNonNegVndOrNull(src.bhReferenceBaseVnd ?? prev?.bhReferenceBaseVnd);
  const bhEmployerRateRefPct = toFiniteNumberOrNull(src.bhEmployerRateRefPct ?? prev?.bhEmployerRateRefPct);
  const bhEmployeeRateRefPct = toFiniteNumberOrNull(src.bhEmployeeRateRefPct ?? prev?.bhEmployeeRateRefPct);
  const companyCoversEmployeeBhDefault = src.companyCoversEmployeeBhDefault !== undefined
    ? Boolean(src.companyCoversEmployeeBhDefault)
    : Boolean(prev?.companyCoversEmployeeBhDefault);

  const note = sanitizeOpsText(src.note ?? prev?.note ?? '', 600);
  const evidenceRef = sanitizeOpsText(src.evidenceRef ?? prev?.evidenceRef ?? '', 240);

  const nextVersion = (Number(prev?.version) || 0) + 1;
  const prevHistory = Array.isArray(prev?.history) ? prev.history : [];
  const auditEntry = {
    version: nextVersion,
    savedAt: nowIso,
    savedByEmail: String(actor?.email || '').trim().toLowerCase(),
    savedByName: sanitizeOpsText(actor?.name || actor?.email || '', 120),
    savedByStaffId: String(actor?.staffId || '').trim().toUpperCase(),
    effectiveFrom,
    effectiveTo,
    baseSalaryVnd,
    salaryMode,
    costCenterOffice,
    reason: sanitizeOpsText(src.reason || 'Cập nhật quy tắc lương', 240)
  };

  // Preserve previous snapshots inside history[] (Decision 1A: never lose past effective rules)
  const ruleRecord = {
    staffId,
    name: sanitizeOpsText(src.name || prev?.name || staff?.name || staffId, 120),
    role: sanitizeOpsText(src.role || prev?.role || staff?.role || '', 120),
    profileOfficeV: sanitizeOpsText(src.profileOfficeV || prev?.profileOfficeV || staff?.profileOfficeV || staff?.branch || '', 40),
    attendanceOffice,
    costCenterOffice,
    salaryMode,
    effectiveFrom,
    effectiveTo,
    baseSalaryVnd,
    probationFactor,
    customStandardDays: (customStandardDays !== null && customStandardDays > 0) ? customStandardDays : null,
    fixedAllowances,
    fixedDeductions,
    salarySegments: segCheck.segments,
    otEnabled,
    otMultipliers,
    otRuleConfigured: Boolean(otMultipliers && OT_DAY_TYPES.some((dt) => ['WEEKDAY', 'WEEKEND', 'HOLIDAY'].includes(dt) && otMultipliers[dt] !== null)),
    otWarnings,
    bhParticipates,
    bhReferenceBaseVnd,
    bhEmployerRateRefPct,
    bhEmployeeRateRefPct,
    companyCoversEmployeeBhDefault,
    note,
    evidenceRef,
    active: src.active !== false,
    version: nextVersion,
    history: [...prevHistory.slice(-49), auditEntry],
    createdAt: prev?.createdAt || nowIso,
    updatedAt: nowIso,
    updatedByEmail: auditEntry.savedByEmail,
    updatedByName: auditEntry.savedByName,
    updatedByStaffId: auditEntry.savedByStaffId
  };

  return { ok: true, rule: ruleRecord };
}

/**
 * Resolves the effective rule segments covering a target month YYYY-MM (Decision 1A + 11A).
 * If a mid-month change/probation split is defined via `salarySegments`, returns those non-overlapping
 * segments clipped to [monthStart, monthEnd]. Otherwise returns a single segment covering the rule's
 * intersection with [monthStart, monthEnd].
 */
export function resolveEffectiveRuleSegmentsForMonth(ruleDoc, ym) {
  if (!ruleDoc || ruleDoc.active === false || !isValidYearMonth(ym)) return [];
  const daysMeta = getDaysInMonthMeta(ym);
  if (!daysMeta.length) return [];
  const monthStart = daysMeta[0].date;
  const monthEnd = daysMeta[daysMeta.length - 1].date;

  const baseFrom = isValidIsoDate(ruleDoc.effectiveFrom) ? ruleDoc.effectiveFrom : monthStart;
  const baseTo = isValidIsoDate(ruleDoc.effectiveTo) ? ruleDoc.effectiveTo : '';

  const segList = Array.isArray(ruleDoc.salarySegments) && ruleDoc.salarySegments.length > 0
    ? ruleDoc.salarySegments
    : [{
      id: 'default',
      fromDate: baseFrom,
      toDate: baseTo,
      baseSalaryVnd: Number(ruleDoc.baseSalaryVnd) || 0,
      probationFactor: Number(ruleDoc.probationFactor) > 0 ? Number(ruleDoc.probationFactor) : 1,
      label: Number(ruleDoc.probationFactor) < 1 ? 'Thử việc' : 'Chính thức'
    }];

  const active = [];
  for (const seg of segList) {
    const sStart = seg.fromDate && seg.fromDate > monthStart ? seg.fromDate : monthStart;
    const sEndRaw = seg.toDate && seg.toDate < monthEnd ? seg.toDate : monthEnd;
    if (sStart > monthEnd || sEndRaw < monthStart || sEndRaw < sStart) continue;
    active.push({
      id: seg.id || `seg_${active.length + 1}`,
      fromDate: sStart,
      toDate: sEndRaw,
      baseSalaryVnd: Number(seg.baseSalaryVnd) || 0,
      probationFactor: Number(seg.probationFactor) > 0 ? Number(seg.probationFactor) : 1,
      label: seg.label || 'Chính thức'
    });
  }
  active.sort((a, b) => a.fromDate.localeCompare(b.fromDate));
  return active;
}

function paidWeightForCode(rawCode) {
  const code = normalizeAttendanceCode(rawCode);
  if (code === 'X' || code === 'P' || code === 'NL') return 1;
  if (code === 'X/2') return 0.5;
  return 0;
}

/**
 * Classifies an overtime date into WEEKDAY / WEEKEND / HOLIDAY / COMP_OFF_MAKEUP
 * using the locked duty schedule's companyEvents (Decision 4A).
 */
export function classifyOtDayType(isoDate, dutySchedule = null) {
  if (!isValidIsoDate(isoDate)) return 'WEEKDAY';
  const events = Array.isArray(dutySchedule?.companyEvents) ? dutySchedule.companyEvents : [];
  for (const ev of events) {
    if (!ev || String(ev.date || '').trim() !== isoDate) continue;
    const evType = String(ev.type || ev.eventType || '').trim().toUpperCase();
    if (evType === 'HOLIDAY' || evType === 'NL') return 'HOLIDAY';
    if (evType === 'COMP_OFF' || evType === 'MAKEUP_WORK' || evType === 'LAM_BU') return 'COMP_OFF_MAKEUP';
  }
  const [y, m, d] = isoDate.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (dow === 0 || dow === 6) return 'WEEKEND';
  return 'WEEKDAY';
}

/**
 * Splits locked attendance days across non-overlapping effective segments (Decision 11A).
 * NEVER divides by segment days alone; caller always divides by full-month standardDaysF!
 */
export function splitAttendanceDaysBySegments(closureStaffSnap = {}, dutySchedule = null, segments = [], ym = '') {
  const segs = Array.isArray(segments) ? segments : [];
  if (segs.length === 0) return [];
  const daysSnap = (closureStaffSnap?.daysSnapshot && typeof closureStaffSnap.daysSnapshot === 'object')
    ? closureStaffSnap.daysSnapshot
    : null;
  const totalPaid = Number(closureStaffSnap?.paidDays ?? closureStaffSnap?.paidDaysE) || 0;

  if (segs.length === 1) {
    return [{
      ...segs[0],
      paidDays: round1(totalPaid)
    }];
  }

  if (daysSnap && Object.keys(daysSnap).length > 0) {
    return segs.map((seg) => {
      let segPaid = 0;
      for (const [iso, cell] of Object.entries(daysSnap)) {
        if (iso < seg.fromDate || iso > seg.toDate) continue;
        segPaid += paidWeightForCode(cell?.code);
      }
      return {
        ...seg,
        paidDays: round1(segPaid)
      };
    });
  }

  // Fallback when closure snapshot has summary totals only: distribute proportionally by calendar span
  const daysMeta = getDaysInMonthMeta(ym);
  const totalSpan = segs.reduce((acc, seg) => {
    const count = daysMeta.filter((d) => d.date >= seg.fromDate && d.date <= seg.toDate).length;
    return acc + count;
  }, 0) || 1;
  let allocated = 0;
  return segs.map((seg, idx) => {
    if (idx === segs.length - 1) {
      return { ...seg, paidDays: round1(Math.max(0, totalPaid - allocated)) };
    }
    const span = daysMeta.filter((d) => d.date >= seg.fromDate && d.date <= seg.toDate).length;
    const share = round1((totalPaid * span) / totalSpan);
    allocated += share;
    return { ...seg, paidDays: share };
  });
}

function isAllowanceEffectiveForMonth(item, ym) {
  if (!item || !isValidYearMonth(ym)) return true;
  const daysMeta = getDaysInMonthMeta(ym);
  if (!daysMeta.length) return true;
  const monthStart = daysMeta[0].date;
  const monthEnd = daysMeta[daysMeta.length - 1].date;
  if (item.effectiveFrom && item.effectiveFrom > monthEnd) return false;
  if (item.effectiveTo && item.effectiveTo < monthStart) return false;
  return true;
}

/**
 * Computes a single employee's payroll line for period `ym`.
 * - Single Math.round on final VND outputs (Decision Q5).
 * - Never masks missing rules / missing OT rules / unentered BH with 0 VND.
 * - Never double-counts employee BH deduction inside company cost.
 */
export function computePayrollLineForStaff({
  closureSnap = null,
  staff = {},
  ruleDoc = null,
  monthlyInput = null,
  insuranceInput = null,
  dutySchedule = null,
  ym = '',
  obligation = null
} = {}) {
  const staffId = normalizeCanonicalStaffId(staff?.staffId || closureSnap?.staffId || ruleDoc?.staffId || '')
    || String(staff?.staffId || closureSnap?.staffId || ruleDoc?.staffId || '').trim().toUpperCase();
  const name = sanitizeOpsText(staff?.name || closureSnap?.name || ruleDoc?.name || staffId, 120);
  const role = sanitizeOpsText(staff?.role || staff?.title || closureSnap?.role || ruleDoc?.role || '', 120);
  const profileOfficeV = sanitizeOpsText(staff?.profileOfficeV || staff?.branch || ruleDoc?.profileOfficeV || '', 40);
  const attendanceOffice = normalizeAttendanceOfficeCode(
    closureSnap?.attendanceOffice || staff?.attendanceOffice || ruleDoc?.attendanceOffice || ''
  );
  const isAttendanceStaff = ATTENDANCE_OFFICES.includes(attendanceOffice);
  const costCenterOffice = normalizeCostCenterOfficeStrict(
    ruleDoc?.costCenterOffice || resolveDefaultCostCenterOffice({ ...staff, staffId, attendanceOffice }),
    'HQ'
  );
  const salaryMode = normalizeSalaryMode(ruleDoc?.salaryMode, attendanceOffice);

  const warnings = [];
  const blockingIssues = [];
  const hasBaseRule = Boolean(ruleDoc && ruleDoc.active !== false && Number(ruleDoc.baseSalaryVnd) > 0);
  const segments = hasBaseRule ? resolveEffectiveRuleSegmentsForMonth(ruleDoc, ym) : [];
  const hasEffectiveRule = hasBaseRule && segments.length > 0;

  // Attendance metrics (E/F/OT)
  const paidDaysE = isAttendanceStaff ? Number(closureSnap?.paidDays ?? closureSnap?.paidDaysE ?? 0) : null;
  const rawStdF = isAttendanceStaff ? Number(closureSnap?.standardDays ?? closureSnap?.standardDaysF ?? 0) : null;
  const standardDaysF = (ruleDoc?.customStandardDays && Number(ruleDoc.customStandardDays) > 0)
    ? Number(ruleDoc.customStandardDays)
    : rawStdF;
  const actualWorkDays = isAttendanceStaff ? Number(closureSnap?.actualWorkDays ?? 0) : null;
  const holidayDays = isAttendanceStaff ? Number(closureSnap?.holidayDays ?? 0) : null;
  const annualLeaveDays = isAttendanceStaff ? Number(closureSnap?.annualLeaveDays ?? 0) : null;
  const unpaidLeaveDays = isAttendanceStaff ? Number(closureSnap?.unpaidLeaveDays ?? 0) : null;
  const overtimeDays = isAttendanceStaff ? Number(closureSnap?.overtimeDays ?? 0) : 0;

  if (isAttendanceStaff && paidDaysE !== null && standardDaysF !== null && standardDaysF > 0 && paidDaysE > standardDaysF) {
    warnings.push({
      code: PAYROLL_WARNING_CODES.OVER_STANDARD_DAYS,
      message: `Công hưởng lương (${paidDaysE}) vượt công chuẩn (${standardDaysF}) — tính tỷ lệ G/F×E để Lan Anh kiểm tra.`
    });
  }

  // Monthly ad-hoc adjustments (Decision 5A/10A/12A/2B)
  const mIn = monthlyInput && typeof monthlyInput === 'object' ? monthlyInput : {};
  const adhocAllowances = Array.isArray(mIn.adhocAllowances)
    ? mIn.adhocAllowances.map((it) => ({
      label: sanitizeOpsText(it?.label || 'Phụ cấp phát sinh', 120),
      amountVnd: roundVnd(Math.max(0, toFiniteNumberOrNull(it?.amountVnd ?? it?.amount) ?? 0)),
      reason: sanitizeOpsText(it?.reason || '', 240)
    }))
    : [];
  const adhocBonusTotal = adhocAllowances.reduce((s, x) => s + x.amountVnd, 0);
  const manualPeriodAdjustmentVnd = roundVnd(toFiniteNumberOrNull(mIn.periodAdjustmentVnd) ?? 0);
  const manualAdjustmentReason = sanitizeOpsText(mIn.periodAdjustmentReason || mIn.adjustmentReason || '', 240);
  const manualFixedNetOverrideVnd = (salaryMode === SALARY_MODES.FIXED_NON_ATTENDANCE && toNonNegVndOrNull(mIn.fixedNetOverrideVnd) !== null)
    ? toNonNegVndOrNull(mIn.fixedNetOverrideVnd)
    : null;
  const manualFixedGrossOverrideVnd = (salaryMode === SALARY_MODES.FIXED_NON_ATTENDANCE && toNonNegVndOrNull(mIn.fixedGrossOverrideVnd) !== null)
    ? toNonNegVndOrNull(mIn.fixedGrossOverrideVnd)
    : null;

  const pitTaxVnd = Math.max(0, roundVnd(toFiniteNumberOrNull(mIn.pitTaxVnd) ?? 0));
  const pitTaxRef = sanitizeOpsText(mIn.pitTaxRef || '', 120);
  const otherDeductionsVnd = Math.max(0, roundVnd(toFiniteNumberOrNull(mIn.otherDeductionsVnd) ?? 0));
  const otherDeductionsReason = sanitizeOpsText(mIn.otherDeductionsReason || '', 240);

  // Base salary G & time salary H (unrounded intermediate float)
  let baseSalaryG = null;
  let timeSalaryRaw = null;
  let segmentBreakdown = [];

  if (!hasEffectiveRule) {
    blockingIssues.push(PAYROLL_ERROR_CODES.MISSING_RULE);
    warnings.push({
      code: PAYROLL_WARNING_CODES.MISSING_RULE,
      message: 'Thiếu quy tắc lương có hiệu lực cho kỳ này.'
    });
  } else {
    baseSalaryG = roundVnd(segments[segments.length - 1].baseSalaryVnd * (segments[segments.length - 1].probationFactor || 1));

    if (salaryMode === SALARY_MODES.FIXED_NON_ATTENDANCE || salaryMode === SALARY_MODES.CUSTOM) {
      if (manualFixedGrossOverrideVnd !== null) {
        timeSalaryRaw = manualFixedGrossOverrideVnd;
      } else {
        timeSalaryRaw = segments[segments.length - 1].baseSalaryVnd * (segments[segments.length - 1].probationFactor || 1);
      }
      segmentBreakdown = [{
        id: 'fixed',
        label: SALARY_MODE_LABELS[salaryMode],
        fromDate: segments[0].fromDate,
        toDate: segments[segments.length - 1].toDate,
        baseSalaryVnd: roundVnd(baseSalaryG),
        probationFactor: segments[segments.length - 1].probationFactor || 1,
        paidDays: null,
        amountRaw: timeSalaryRaw,
        amountVnd: roundVnd(timeSalaryRaw)
      }];
    } else if (!standardDaysF || standardDaysF <= 0) {
      blockingIssues.push(PAYROLL_WARNING_CODES.MISSING_STANDARD_DAYS);
      warnings.push({
        code: PAYROLL_WARNING_CODES.MISSING_STANDARD_DAYS,
        message: 'Công chuẩn F bằng 0 hoặc chưa xác định — không thể tính lương theo công.'
      });
    } else {
      const splitSegs = splitAttendanceDaysBySegments(closureSnap, dutySchedule, segments, ym);
      let acc = 0;
      segmentBreakdown = splitSegs.map((seg) => {
        const effBase = seg.baseSalaryVnd * (seg.probationFactor || 1);
        const amtRaw = (effBase / standardDaysF) * seg.paidDays;
        acc += amtRaw;
        return {
          id: seg.id,
          label: seg.label,
          fromDate: seg.fromDate,
          toDate: seg.toDate,
          baseSalaryVnd: roundVnd(seg.baseSalaryVnd),
          probationFactor: seg.probationFactor || 1,
          paidDays: seg.paidDays,
          amountRaw: amtRaw,
          amountVnd: roundVnd(amtRaw)
        };
      });
      timeSalaryRaw = acc;
    }
  }

  // Fixed allowances & deductions (Decision 5A + 10A)
  let fixedAllowanceRaw = 0;
  let fixedDeductionRaw = 0;
  const allowanceBreakdown = [];
  const fixedDeductionBreakdown = [];

  if (hasEffectiveRule) {
    const ratio = (isAttendanceStaff && standardDaysF && standardDaysF > 0 && paidDaysE !== null)
      ? (paidDaysE / standardDaysF)
      : 1;
    for (const alw of (Array.isArray(ruleDoc.fixedAllowances) ? ruleDoc.fixedAllowances : [])) {
      if (!isAllowanceEffectiveForMonth(alw, ym)) continue;
      const amtRaw = alw.mode === ALLOWANCE_MODES.PRORATED ? (alw.amountVnd * ratio) : alw.amountVnd;
      fixedAllowanceRaw += amtRaw;
      allowanceBreakdown.push({
        id: alw.id,
        label: alw.label,
        mode: alw.mode,
        configuredVnd: alw.amountVnd,
        amountVnd: roundVnd(amtRaw)
      });
    }
    for (const ded of (Array.isArray(ruleDoc.fixedDeductions) ? ruleDoc.fixedDeductions : [])) {
      if (!isAllowanceEffectiveForMonth(ded, ym)) continue;
      const amtRaw = ded.mode === ALLOWANCE_MODES.PRORATED ? (ded.amountVnd * ratio) : ded.amountVnd;
      fixedDeductionRaw += amtRaw;
      fixedDeductionBreakdown.push({
        id: ded.id,
        label: ded.label,
        mode: ded.mode,
        configuredVnd: ded.amountVnd,
        amountVnd: roundVnd(amtRaw)
      });
    }
  }

  const totalAllowancesRaw = fixedAllowanceRaw + adhocBonusTotal + manualPeriodAdjustmentVnd;

  // Overtime pay (Decision 4A — never defaults to 1.0x or 0d if missing rule when OT > 0!)
  let otStatus = 'NONE';
  let otPayRaw = 0;
  const otBreakdown = [];
  if (overtimeDays > 0) {
    const otMult = ruleDoc?.otMultipliers || null;
    if (!hasEffectiveRule || !otMult || (salaryMode === SALARY_MODES.ATTENDANCE_BASED && (!standardDaysF || standardDaysF <= 0))) {
      otStatus = 'MISSING_OT_RULE';
      otPayRaw = null;
      blockingIssues.push(PAYROLL_ERROR_CODES.MISSING_OT_RULE);
      warnings.push({
        code: PAYROLL_WARNING_CODES.MISSING_OT_RULE,
        message: `Chưa có quy tắc tiền làm thêm cho ${overtimeDays} công thêm — không tự tính 0đ hoặc 1x.`
      });
    } else {
      const regularDailyRate = (salaryMode === SALARY_MODES.ATTENDANCE_BASED && standardDaysF > 0)
        ? ((baseSalaryG || 0) / standardDaysF)
        : ((baseSalaryG || 0) / 26);

      // Extract per-day OT entries from locked daysSnapshot when present
      const otEntries = [];
      const daysSnap = (closureSnap?.daysSnapshot && typeof closureSnap.daysSnapshot === 'object')
        ? closureSnap.daysSnapshot
        : {};
      for (const [iso, cell] of Object.entries(daysSnap)) {
        const otVal = Number(cell?.overtime) || 0;
        if (otVal <= 0) continue;
        otEntries.push({
          date: iso,
          days: otVal,
          dayType: classifyOtDayType(iso, dutySchedule),
          reason: sanitizeOpsText(cell?.overtimeReason || '', 160)
        });
      }
      if (otEntries.length === 0) {
        otEntries.push({
          date: '',
          days: overtimeDays,
          dayType: 'WEEKDAY',
          reason: 'Tổng công làm thêm kỳ'
        });
      }

      let missingDayTypeMult = false;
      let totalOtAmt = 0;
      for (const entry of otEntries) {
        const mult = toFiniteNumberOrNull(otMult[entry.dayType]);
        if (mult === null || mult < 0) {
          missingDayTypeMult = true;
          otBreakdown.push({ ...entry, multiplier: null, amountVnd: null });
          continue;
        }
        const amtRaw = regularDailyRate * entry.days * mult;
        totalOtAmt += amtRaw;
        otBreakdown.push({ ...entry, multiplier: mult, amountVnd: roundVnd(amtRaw) });
        const minStat = OT_STATUTORY_MIN_MULTIPLIERS[entry.dayType];
        if (minStat && entry.dayType !== 'COMP_OFF_MAKEUP' && mult < minStat) {
          warnings.push({
            code: PAYROLL_WARNING_CODES.OT_BELOW_STATUTORY_MIN,
            message: `Ngày ${entry.date || ''} (${OT_DAY_TYPE_LABELS[entry.dayType]}): hệ số ${mult}x < mức tối thiểu ${minStat}x.`
          });
        }
      }
      if (missingDayTypeMult) {
        otStatus = 'MISSING_OT_RULE';
        otPayRaw = null;
        blockingIssues.push(PAYROLL_ERROR_CODES.MISSING_OT_RULE);
        warnings.push({
          code: PAYROLL_WARNING_CODES.MISSING_OT_RULE,
          message: 'Thiếu hệ số tiền làm thêm cho loại ngày phát sinh.'
        });
      } else {
        otStatus = 'CALCULATED';
        otPayRaw = totalOtAmt;
      }
    }
  }

  // Insurance manual inputs (Decision 6B — unentered is null "Chưa nhập", NEVER coerced to 0!)
  const bhSrc = insuranceInput && typeof insuranceInput === 'object' ? insuranceInput : {};
  const bhParticipates = bhSrc.bhParticipates !== undefined
    ? Boolean(bhSrc.bhParticipates)
    : (ruleDoc?.bhParticipates !== undefined ? Boolean(ruleDoc.bhParticipates) : true);
  const bhReferenceBaseVnd = toNonNegVndOrNull(bhSrc.bhReferenceBaseVnd ?? ruleDoc?.bhReferenceBaseVnd);
  const bhCompanyCoversEmployee = bhSrc.companyCoversEmployee !== undefined
    ? Boolean(bhSrc.companyCoversEmployee)
    : Boolean(ruleDoc?.companyCoversEmployeeBhDefault);
  const bhEmployerRaw = bhParticipates ? toNonNegVndOrNull(bhSrc.employerPaidVnd) : 0;
  const bhEmployeeRaw = bhParticipates ? toNonNegVndOrNull(bhSrc.employeePaidVnd) : 0;
  const bhRetroRaw = bhParticipates ? (toSignedVndOrNull(bhSrc.retroAdjustVnd) ?? 0) : 0;
  const bhReason = sanitizeOpsText(bhSrc.reason || bhSrc.note || '', 240);

  let insuranceStatus = 'NOT_PARTICIPATING';
  let employerInsuranceVnd = null;
  let employeeInsuranceRawForDisplay = null;
  let employeeInsuranceDeductedK = null;
  let employerCostInsuranceVnd = null;
  let totalInsuranceRemittanceVnd = null;

  if (!bhParticipates) {
    insuranceStatus = 'NOT_PARTICIPATING';
    employerInsuranceVnd = 0;
    employeeInsuranceRawForDisplay = 0;
    employeeInsuranceDeductedK = 0;
    employerCostInsuranceVnd = 0;
    totalInsuranceRemittanceVnd = 0;
  } else if (bhEmployerRaw === null || bhEmployeeRaw === null) {
    insuranceStatus = 'NOT_ENTERED';
    employerInsuranceVnd = bhEmployerRaw;
    employeeInsuranceRawForDisplay = bhEmployeeRaw;
    employeeInsuranceDeductedK = null;
    employerCostInsuranceVnd = null;
    totalInsuranceRemittanceVnd = null;
    warnings.push({
      code: PAYROLL_WARNING_CODES.BH_NOT_ENTERED,
      message: 'Chưa nhập số tiền BH thực tế DN/NLĐ tháng này (không tự mặc định 0đ).'
    });
  } else {
    insuranceStatus = 'ENTERED';
    employerInsuranceVnd = bhEmployerRaw;
    employeeInsuranceRawForDisplay = bhEmployeeRaw;
    // Decision 6B + §05: If company covers employee BH, do NOT deduct K from salary; add to employer cost instead (0 double-count!)
    employeeInsuranceDeductedK = bhCompanyCoversEmployee ? 0 : bhEmployeeRaw;
    employerCostInsuranceVnd = bhCompanyCoversEmployee ? (bhEmployerRaw + bhEmployeeRaw) : bhEmployerRaw;
    totalInsuranceRemittanceVnd = Math.max(0, bhEmployerRaw + bhEmployeeRaw + bhRetroRaw);
  }

  // Final single Math.round outputs (Columns H..M)
  const timeSalaryH = timeSalaryRaw === null ? null : roundVnd(timeSalaryRaw);
  const allowancesI = hasEffectiveRule ? roundVnd(totalAllowancesRaw) : null;
  const overtimePayVnd = otPayRaw === null ? null : roundVnd(otPayRaw);
  const effectiveOtForGross = overtimePayVnd === null ? 0 : overtimePayVnd;

  // J = H + I + OT (if H is ready; provisional preview excludes missing OT clearly flagged as partial)
  const grossSalaryJ = (timeSalaryRaw === null)
    ? null
    : roundVnd(timeSalaryRaw + totalAllowancesRaw + (otPayRaw === null ? 0 : otPayRaw));

  const otherDeductionsL = roundVnd(fixedDeductionRaw + pitTaxVnd + otherDeductionsVnd);
  const employeeInsuranceKForCalc = employeeInsuranceDeductedK === null ? 0 : employeeInsuranceDeductedK;

  let netPayM = null;
  if (manualFixedNetOverrideVnd !== null) {
    netPayM = manualFixedNetOverrideVnd;
  } else if (grossSalaryJ !== null) {
    netPayM = roundVnd(grossSalaryJ - employeeInsuranceKForCalc - otherDeductionsL);
    if (netPayM < 0) {
      warnings.push({
        code: PAYROLL_WARNING_CODES.NEGATIVE_NET_PAY,
        message: 'Thực lĩnh âm — Lan Anh cần rà lại khoản trừ hoặc bổ sung.'
      });
    }
  }

  // Company cost = Gross + Employer-borne BH (NEVER double-counts employee-deducted BH!)
  const totalCompanyCostVnd = (grossSalaryJ !== null)
    ? roundVnd(grossSalaryJ + (employerCostInsuranceVnd === null ? 0 : employerCostInsuranceVnd))
    : null;

  const isProvisionalMissingOt = otStatus === 'MISSING_OT_RULE';
  const ruleStatus = !hasEffectiveRule
    ? 'MISSING_RULE'
    : (isProvisionalMissingOt ? 'MISSING_OT_RULE' : (blockingIssues.length > 0 ? 'INCOMPLETE' : 'RULE_READY'));

  const paidAmountVnd = Math.max(0, roundVnd(obligation?.actualPaidVnd ?? 0));
  const remainingPayableVnd = netPayM !== null ? Math.max(0, netPayM - paidAmountVnd) : null;
  const paymentStatus = obligation?.status
    || (paidAmountVnd <= 0 ? OBLIGATION_STATUSES.PENDING_PAYMENT
      : (netPayM !== null && paidAmountVnd >= netPayM ? OBLIGATION_STATUSES.PAID : OBLIGATION_STATUSES.PARTIAL_PAID));

  return {
    staffId,
    name,
    role,
    profileOfficeV,
    attendanceOffice,
    costCenterOffice,
    costCenterLabel: COST_CENTER_LABELS[costCenterOffice] || costCenterOffice,
    salaryMode,
    salaryModeLabel: SALARY_MODE_LABELS[salaryMode] || salaryMode,
    isAttendanceStaff,
    // Attendance cols E/F + OT
    paidDaysE,
    standardDaysF,
    actualWorkDays,
    holidayDays,
    annualLeaveDays,
    unpaidLeaveDays,
    overtimeDays,
    // Payroll T11 cols G..M + OT separated
    baseSalaryG,
    timeSalaryH,
    allowancesI,
    overtimePay: overtimePayVnd,
    otStatus,
    otBreakdown,
    grossSalaryJ,
    employeeInsuranceK: employeeInsuranceDeductedK,
    otherDeductionsL,
    netPayM,
    // Manual adjustment / tax breakdown
    fixedAllowancesVnd: roundVnd(fixedAllowanceRaw),
    allowanceBreakdown,
    adhocAllowances,
    adhocBonusTotal,
    manualPeriodAdjustmentVnd,
    manualAdjustmentReason,
    fixedDeductionsVnd: roundVnd(fixedDeductionRaw),
    fixedDeductionBreakdown,
    pitTaxVnd,
    pitTaxRef,
    otherDeductionsManualVnd: otherDeductionsVnd,
    otherDeductionsReason,
    manualFixedNetOverrideVnd,
    manualFixedGrossOverrideVnd,
    // Insurance detail (6B)
    bhParticipates,
    bhReferenceBaseVnd,
    bhCompanyCoversEmployee,
    bhEmployerVnd: employerInsuranceVnd,
    bhEmployeeVnd: employeeInsuranceRawForDisplay,
    bhRetroAdjustVnd: bhRetroRaw,
    bhReason,
    insuranceStatus,
    employerCostInsuranceVnd,
    totalInsuranceRemittanceVnd,
    totalCompanyCostVnd,
    // Segments & provenance
    ruleVersion: Number(ruleDoc?.version) || 0,
    ruleEffectiveFrom: ruleDoc?.effectiveFrom || '',
    segmentBreakdown,
    ruleStatus,
    hasMissingRule: !hasEffectiveRule || isProvisionalMissingOt,
    isProvisionalMissingOt,
    blockingIssues,
    warnings,
    // Payment tracking (updated from ops_payroll_obligations via bank reconcile)
    paidAmountVnd,
    remainingPayableVnd,
    paymentStatus,
    paymentStatusLabel: OBLIGATION_STATUS_LABELS[paymentStatus] || 'Chưa chi',
    isFakeTestData: Boolean(ruleDoc?.isFakeTestData || mIn?.isFakeTestData || bhSrc?.isFakeTestData),
    effectiveOtForGross
  };
}

export function computePayrollRunSummary(lines = []) {
  const list = Array.isArray(lines) ? lines : [];
  const createBucket = (office) => ({
    office,
    label: COST_CENTER_LABELS[office] || office,
    staffCount: 0,
    grossTotalVnd: 0,
    employeeInsuranceTotalVnd: 0,
    employerInsuranceTotalVnd: 0,
    totalInsuranceRemittanceVnd: 0,
    pitTaxTotalVnd: 0,
    otherDeductionsTotalVnd: 0,
    netTotalVnd: 0,
    totalCompanyCostVnd: 0,
    paidTotalVnd: 0,
    remainingPayableTotalVnd: 0
  });

  const byOffice = {};
  for (const off of COST_CENTER_OFFICES) {
    byOffice[off] = createBucket(off);
  }
  const totals = createBucket('TOTAL');
  totals.label = 'Tổng công ty';

  let missingRuleCount = 0;
  let missingOtRuleCount = 0;
  let missingBhInputCount = 0;
  let overStandardDaysCount = 0;

  for (const ln of list) {
    const off = normalizeCostCenterOfficeStrict(ln?.costCenterOffice, 'HQ');
    const b = byOffice[off] || byOffice.HQ;
    const gross = Number(ln?.grossSalaryJ) || 0;
    const empBhK = Number(ln?.employeeInsuranceK) || 0;
    const erBhCost = Number(ln?.employerCostInsuranceVnd) || 0;
    const bhRemit = Number(ln?.totalInsuranceRemittanceVnd) || 0;
    const pit = Number(ln?.pitTaxVnd) || 0;
    const oth = Number(ln?.otherDeductionsL) || 0;
    const net = Number(ln?.netPayM) || 0;
    const compCost = Number(ln?.totalCompanyCostVnd) || (gross + erBhCost);
    const paid = Number(ln?.paidAmountVnd) || 0;
    const rem = ln?.remainingPayableVnd !== null && ln?.remainingPayableVnd !== undefined
      ? Number(ln.remainingPayableVnd)
      : Math.max(0, net - paid);

    for (const target of [b, totals]) {
      target.staffCount += 1;
      target.grossTotalVnd += gross;
      target.employeeInsuranceTotalVnd += empBhK;
      target.employerInsuranceTotalVnd += erBhCost;
      target.totalInsuranceRemittanceVnd += bhRemit;
      target.pitTaxTotalVnd += pit;
      target.otherDeductionsTotalVnd += oth;
      target.netTotalVnd += net;
      target.totalCompanyCostVnd += compCost;
      target.paidTotalVnd += paid;
      target.remainingPayableTotalVnd += rem;
    }

    if (ln?.ruleStatus === 'MISSING_RULE') missingRuleCount += 1;
    if (ln?.otStatus === 'MISSING_OT_RULE') missingOtRuleCount += 1;
    if (ln?.bhParticipates && ln?.insuranceStatus === 'NOT_ENTERED') missingBhInputCount += 1;
    if ((ln?.warnings || []).some((w) => w?.code === PAYROLL_WARNING_CODES.OVER_STANDARD_DAYS)) overStandardDaysCount += 1;
  }

  // Integrity check: sum of 4 offices MUST equal company total (0 double count!)
  const sumOfficeCost = COST_CENTER_OFFICES.reduce((s, off) => s + byOffice[off].totalCompanyCostVnd, 0);
  const sumOfficeNet = COST_CENTER_OFFICES.reduce((s, off) => s + byOffice[off].netTotalVnd, 0);
  const doubleCountCheckOk = (sumOfficeCost === totals.totalCompanyCostVnd) && (sumOfficeNet === totals.netTotalVnd);

  return {
    ...totals,
    missingRuleCount,
    missingOtRuleCount,
    missingBhInputCount,
    overStandardDaysCount,
    canClose: missingRuleCount === 0 && missingOtRuleCount === 0 && missingBhInputCount === 0 && list.length > 0,
    byCostCenterOffice: byOffice,
    doubleCountCheckOk
  };
}

/**
 * Generates idempotent payable obligations from a CLOSED payroll run (Decision 13A + Q7).
 * NEVER creates `Da chi` vouchers!
 */
export function buildPayrollObligationsFromClosedRun(closedRun = {}) {
  if (!closedRun || closedRun.status !== PAYROLL_RUN_STATUSES.CLOSED) {
    throw Object.assign(
      new Error('Chỉ sinh nghĩa vụ phải chi từ bảng lương đã được Lan Anh chốt khóa.'),
      { status: 409, code: PAYROLL_ERROR_CODES.PERMANENTLY_LOCKED }
    );
  }
  const dataEnv = safeEnvTag(closedRun.dataEnv);
  const ym = String(closedRun.ym || '').trim();
  const payrollVersion = Math.max(1, Math.floor(Number(closedRun.payrollVersion) || 1));
  const nowIso = closedRun.closedAt || new Date().toISOString();
  const lines = Array.isArray(closedRun.lines) ? closedRun.lines : [];
  const obligations = [];

  for (const ln of lines) {
    const netPay = roundVnd(Number(ln?.netPayM) || 0);
    if (netPay <= 0) continue;
    const sid = normalizeCanonicalStaffId(ln.staffId) || String(ln.staffId || '').trim().toUpperCase();
    const docId = buildPayrollObligationDocId(dataEnv, ym, payrollVersion, sid, OBLIGATION_TYPES.NET_SALARY);
    obligations.push({
      docId,
      obligationId: docId,
      dataEnv,
      ym,
      payrollPeriod: ym,
      payrollVersion,
      payrollRunDocId: buildPayrollRunDocId(dataEnv, ym),
      obligationType: OBLIGATION_TYPES.NET_SALARY,
      obligationTypeLabel: OBLIGATION_TYPE_LABELS.NET_SALARY,
      staffId: sid,
      payeeName: sanitizeOpsText(ln.name || sid, 140),
      costCenterOffice: normalizeCostCenterOfficeStrict(ln.costCenterOffice, 'HQ'),
      amountVnd: netPay,
      totalPayableVnd: netPay,
      actualPaidVnd: 0,
      remainingToPayVnd: netPay,
      status: OBLIGATION_STATUSES.PENDING_PAYMENT,
      statusLabel: OBLIGATION_STATUS_LABELS.PENDING_PAYMENT,
      paymentTranches: [],
      linkedDncNo: '',
      content: `Lương thực lĩnh kỳ ${ym} — ${sid} ${ln.name || ''}`.trim(),
      isFakeTestData: Boolean(closedRun.isFakeTestData || ln.isFakeTestData),
      createdAt: nowIso,
      updatedAt: nowIso
    });
  }

  // Aggregated Social Insurance remittance obligation (DN + NLĐ + retroAdjust)
  const totalBh = lines.reduce((s, ln) => s + Math.max(0, roundVnd(Number(ln?.totalInsuranceRemittanceVnd) || 0)), 0);
  if (totalBh > 0) {
    const byOffice = {};
    for (const off of COST_CENTER_OFFICES) byOffice[off] = 0;
    for (const ln of lines) {
      const off = normalizeCostCenterOfficeStrict(ln?.costCenterOffice, 'HQ');
      byOffice[off] += Math.max(0, roundVnd(Number(ln?.totalInsuranceRemittanceVnd) || 0));
    }
    const bhDocId = buildPayrollObligationDocId(dataEnv, ym, payrollVersion, 'COMPANY', OBLIGATION_TYPES.SOCIAL_INSURANCE);
    obligations.push({
      docId: bhDocId,
      obligationId: bhDocId,
      dataEnv,
      ym,
      payrollPeriod: ym,
      payrollVersion,
      payrollRunDocId: buildPayrollRunDocId(dataEnv, ym),
      obligationType: OBLIGATION_TYPES.SOCIAL_INSURANCE,
      obligationTypeLabel: OBLIGATION_TYPE_LABELS.SOCIAL_INSURANCE,
      staffId: '',
      payeeName: 'Cơ quan Bảo hiểm xã hội',
      costCenterOffice: 'HQ',
      byCostCenterOffice: byOffice,
      amountVnd: totalBh,
      totalPayableVnd: totalBh,
      actualPaidVnd: 0,
      remainingToPayVnd: totalBh,
      status: OBLIGATION_STATUSES.PENDING_PAYMENT,
      statusLabel: OBLIGATION_STATUS_LABELS.PENDING_PAYMENT,
      paymentTranches: [],
      linkedDncNo: '',
      content: `Nộp BHXH/BHYT/BHTN kỳ ${ym} (DN + NLĐ)`,
      isFakeTestData: Boolean(closedRun.isFakeTestData),
      createdAt: nowIso,
      updatedAt: nowIso
    });
  }

  // Aggregated PIT Tax obligation (if > 0)
  const totalPit = lines.reduce((s, ln) => s + Math.max(0, roundVnd(Number(ln?.pitTaxVnd) || 0)), 0);
  if (totalPit > 0) {
    const byOffice = {};
    for (const off of COST_CENTER_OFFICES) byOffice[off] = 0;
    for (const ln of lines) {
      const off = normalizeCostCenterOfficeStrict(ln?.costCenterOffice, 'HQ');
      byOffice[off] += Math.max(0, roundVnd(Number(ln?.pitTaxVnd) || 0));
    }
    const pitDocId = buildPayrollObligationDocId(dataEnv, ym, payrollVersion, 'COMPANY', OBLIGATION_TYPES.PIT_TAX);
    obligations.push({
      docId: pitDocId,
      obligationId: pitDocId,
      dataEnv,
      ym,
      payrollPeriod: ym,
      payrollVersion,
      payrollRunDocId: buildPayrollRunDocId(dataEnv, ym),
      obligationType: OBLIGATION_TYPES.PIT_TAX,
      obligationTypeLabel: OBLIGATION_TYPE_LABELS.PIT_TAX,
      staffId: '',
      payeeName: 'Cơ quan Thuế (Thuế TNCN)',
      costCenterOffice: 'HQ',
      byCostCenterOffice: byOffice,
      amountVnd: totalPit,
      totalPayableVnd: totalPit,
      actualPaidVnd: 0,
      remainingToPayVnd: totalPit,
      status: OBLIGATION_STATUSES.PENDING_PAYMENT,
      statusLabel: OBLIGATION_STATUS_LABELS.PENDING_PAYMENT,
      paymentTranches: [],
      linkedDncNo: '',
      content: `Nộp Thuế TNCN khấu trừ kỳ ${ym}`,
      isFakeTestData: Boolean(closedRun.isFakeTestData),
      createdAt: nowIso,
      updatedAt: nowIso
    });
  }

  return obligations;
}

/**
 * Exact T11/2026 columns (B..M) + separated Overtime columns + Company BH for CSV / XLSX export.
 */
export const PAYROLL_T11_EXPORT_COLUMNS = Object.freeze([
  { key: 'staffId', header: 'Mã NV (B)', type: 'string', width: 12 },
  { key: 'name', header: 'Họ tên (C)', type: 'string', width: 26 },
  { key: 'roleAndOffice', header: 'Chức vụ / VP báo cáo (D)', type: 'string', width: 28 },
  { key: 'paidDaysE', header: 'Công hưởng lương (E)', type: 'number', width: 16 },
  { key: 'standardDaysF', header: 'Công chuẩn (F)', type: 'number', width: 14 },
  { key: 'baseSalaryG', header: 'Lương cơ bản (G)', type: 'currency', width: 16 },
  { key: 'timeSalaryH', header: 'Lương thời gian / cố định (H)', type: 'currency', width: 20 },
  { key: 'allowancesI', header: 'Phụ cấp & bổ sung (I)', type: 'currency', width: 18 },
  { key: 'overtimeDays', header: 'Công làm thêm (OT)', type: 'number', width: 14 },
  { key: 'overtimePay', header: 'Tiền làm thêm (OT VND)', type: 'currency', width: 18 },
  { key: 'grossSalaryJ', header: 'Tổng lương gộp (J)', type: 'currency', width: 18 },
  { key: 'employeeInsuranceK', header: 'BH NLĐ khấu trừ (K)', type: 'currency', width: 18 },
  { key: 'otherDeductionsL', header: 'Thuế TNCN & trừ khác (L)', type: 'currency', width: 18 },
  { key: 'netPayM', header: 'Thực lĩnh (M)', type: 'currency', width: 18 },
  { key: 'employerCostInsuranceVnd', header: 'BH công ty chịu', type: 'currency', width: 18 },
  { key: 'totalInsuranceRemittanceVnd', header: 'BH phải nộp (DN+NLĐ)', type: 'currency', width: 18 },
  { key: 'ruleStatusLabel', header: 'Trạng thái quy tắc', type: 'string', width: 18 },
  { key: 'paymentStatusLabel', header: 'Trạng thái chi trả', type: 'string', width: 16 }
]);

export function mapPayrollLineToExportRow(line = {}) {
  const offLabel = COST_CENTER_LABELS[line.costCenterOffice] || line.costCenterOffice || '';
  const roleOff = [line.role, offLabel].filter(Boolean).join(' · ');
  const ruleLabel = line.ruleStatus === 'MISSING_RULE'
    ? 'Thiếu quy tắc'
    : (line.otStatus === 'MISSING_OT_RULE' ? 'Chờ quy tắc OT' : 'Đã đủ');
  return {
    staffId: line.staffId || '',
    name: line.name || '',
    roleAndOffice: roleOff,
    paidDaysE: line.isAttendanceStaff ? (line.paidDaysE ?? '') : 'Cố định',
    standardDaysF: line.isAttendanceStaff ? (line.standardDaysF ?? '') : 'Cố định',
    baseSalaryG: line.baseSalaryG ?? '',
    timeSalaryH: line.timeSalaryH ?? '',
    allowancesI: line.allowancesI ?? '',
    overtimeDays: line.overtimeDays ?? 0,
    overtimePay: line.otStatus === 'MISSING_OT_RULE' ? 'Chờ quy tắc' : (line.overtimePay ?? 0),
    grossSalaryJ: line.grossSalaryJ ?? '',
    employeeInsuranceK: line.employeeInsuranceK ?? (line.bhParticipates ? 'Chưa nhập' : 0),
    otherDeductionsL: line.otherDeductionsL ?? 0,
    netPayM: line.netPayM ?? '',
    employerCostInsuranceVnd: line.employerCostInsuranceVnd ?? (line.bhParticipates ? 'Chưa nhập' : 0),
    totalInsuranceRemittanceVnd: line.totalInsuranceRemittanceVnd ?? (line.bhParticipates ? 'Chưa nhập' : 0),
    ruleStatusLabel: ruleLabel,
    paymentStatusLabel: line.paymentStatusLabel || 'Chưa chi'
  };
}

export function generatePayrollCsv({ ym = '', lines = [] } = {}) {
  const header = PAYROLL_T11_EXPORT_COLUMNS.map((c) => csvEscapeCell(c.header)).join(',');
  const body = (Array.isArray(lines) ? lines : []).map((ln) => {
    const row = mapPayrollLineToExportRow(ln);
    return PAYROLL_T11_EXPORT_COLUMNS.map((c) => csvEscapeCell(row[c.key])).join(',');
  });
  return `\uFEFF${[header, ...body].join('\r\n')}`;
}

/**
 * Generates Pilot-ONLY fake test dataset matching the EXACT figures from IMG_40..IMG_46:
 *   Gross: 16,673,913 | BH NLĐ: 1,260,000 | Net: 15,413,913 | BH DN: 2,580,000
 *   BH payable: 3,840,000 | Total company cost: 19,253,913
 * Strictly rejected when called on Live!
 */
export function buildPilotFakePayrollDataset({ ym = '2027-01', nowIso = new Date().toISOString() } = {}) {
  const staff = [
    {
      staffId: 'NVM01',
      name: 'NV mẫu 01',
      role: 'Nhân viên kinh doanh',
      profileOfficeV: 'PHÚ THỌ',
      attendanceOffice: 'VPPT',
      costCenterOffice: 'VPPT'
    },
    {
      staffId: 'NVM02',
      name: 'NV mẫu 02',
      role: 'Nhân viên điều hành',
      profileOfficeV: 'HÀ NỘI',
      attendanceOffice: 'VPHN',
      costCenterOffice: 'VPHN'
    },
    {
      staffId: 'NVM03',
      name: 'NV mẫu 03',
      role: 'Kế toán nội bộ',
      profileOfficeV: 'TRỤ SỞ',
      attendanceOffice: 'NONE',
      costCenterOffice: 'HQ'
    }
  ];

  const rules = [
    {
      staffId: 'NVM01',
      name: 'NV mẫu 01',
      role: 'Nhân viên kinh doanh',
      profileOfficeV: 'PHÚ THỌ',
      attendanceOffice: 'VPPT',
      costCenterOffice: 'VPPT',
      salaryMode: SALARY_MODES.ATTENDANCE_BASED,
      effectiveFrom: `${ym}-01`,
      effectiveTo: '',
      baseSalaryVnd: 6000000,
      probationFactor: 1,
      fixedAllowances: [{ id: 'alw_1', label: 'Phụ cấp ăn trưa & đi lại', amountVnd: 500000, mode: ALLOWANCE_MODES.FULL }],
      fixedDeductions: [],
      salarySegments: [],
      otEnabled: true,
      otMultipliers: null, // Intentionally missing OT rule to mirror IMG_40 "Chờ quy tắc"!
      otRuleConfigured: false,
      bhParticipates: true,
      bhReferenceBaseVnd: 4000000,
      bhEmployerRateRefPct: 21.5,
      bhEmployeeRateRefPct: 10.5,
      companyCoversEmployeeBhDefault: false,
      note: 'Dữ liệu giả thử nghiệm Pilot (khớp mẫu IMG_40 — thiếu quy tắc OT).',
      isFakeTestData: true,
      active: true,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      staffId: 'NVM02',
      name: 'NV mẫu 02',
      role: 'Nhân viên điều hành',
      profileOfficeV: 'HÀ NỘI',
      attendanceOffice: 'VPHN',
      costCenterOffice: 'VPHN',
      salaryMode: SALARY_MODES.ATTENDANCE_BASED,
      effectiveFrom: `${ym}-01`,
      effectiveTo: '',
      baseSalaryVnd: 5000000,
      probationFactor: 1,
      fixedAllowances: [],
      fixedDeductions: [],
      salarySegments: [],
      otEnabled: true,
      otMultipliers: { WEEKDAY: 1.5, WEEKEND: 2.0, HOLIDAY: 3.0, COMP_OFF_MAKEUP: 1.0, NIGHT_EXTRA: 0.3 },
      otRuleConfigured: true,
      bhParticipates: true,
      bhReferenceBaseVnd: 4000000,
      bhEmployerRateRefPct: 21.5,
      bhEmployeeRateRefPct: 10.5,
      companyCoversEmployeeBhDefault: false,
      note: 'Dữ liệu giả thử nghiệm Pilot (đủ quy tắc OT theo Điều 98 BLLĐ).',
      isFakeTestData: true,
      active: true,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      staffId: 'NVM03',
      name: 'NV mẫu 03',
      role: 'Kế toán nội bộ',
      profileOfficeV: 'TRỤ SỞ',
      attendanceOffice: 'NONE',
      costCenterOffice: 'HQ',
      salaryMode: SALARY_MODES.FIXED_NON_ATTENDANCE,
      effectiveFrom: `${ym}-01`,
      effectiveTo: '',
      baseSalaryVnd: 5000000,
      probationFactor: 1,
      fixedAllowances: [{ id: 'alw_1', label: 'Bổ sung tháng', amountVnd: 304348, mode: ALLOWANCE_MODES.FULL }],
      fixedDeductions: [],
      salarySegments: [],
      otEnabled: false,
      otMultipliers: null,
      otRuleConfigured: false,
      bhParticipates: true,
      bhReferenceBaseVnd: 4000000,
      bhEmployerRateRefPct: 21.5,
      bhEmployeeRateRefPct: 10.5,
      companyCoversEmployeeBhDefault: false,
      note: 'Dữ liệu giả thử nghiệm Pilot (không chấm công — lương cố định 2B).',
      isFakeTestData: true,
      active: true,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso
    }
  ];

  const closureSnaps = [
    { staffId: 'NVM01', name: 'NV mẫu 01', attendanceOffice: 'VPPT', costCenterOffice: 'VPPT', paidDays: 22.5, standardDays: 23, actualWorkDays: 21.5, holidayDays: 1, annualLeaveDays: 0, unpaidLeaveDays: 0, overtimeDays: 0.5 },
    { staffId: 'NVM02', name: 'NV mẫu 02', attendanceOffice: 'VPHN', costCenterOffice: 'VPHN', paidDays: 23, standardDays: 23, actualWorkDays: 22, holidayDays: 1, annualLeaveDays: 0, unpaidLeaveDays: 0, overtimeDays: 0 },
    { staffId: 'NVM03', name: 'NV mẫu 03', attendanceOffice: 'NONE', costCenterOffice: 'HQ', paidDays: null, standardDays: null, actualWorkDays: null, holidayDays: null, annualLeaveDays: null, unpaidLeaveDays: null, overtimeDays: 0 }
  ];

  const insuranceByStaffId = {
    NVM01: { bhParticipates: true, bhReferenceBaseVnd: 4000000, employerPaidVnd: 860000, employeePaidVnd: 420000, companyCoversEmployee: false, retroAdjustVnd: 0, isFakeTestData: true },
    NVM02: { bhParticipates: true, bhReferenceBaseVnd: 4000000, employerPaidVnd: 860000, employeePaidVnd: 420000, companyCoversEmployee: false, retroAdjustVnd: 0, isFakeTestData: true },
    NVM03: { bhParticipates: true, bhReferenceBaseVnd: 4000000, employerPaidVnd: 860000, employeePaidVnd: 420000, companyCoversEmployee: false, retroAdjustVnd: 0, isFakeTestData: true }
  };

  return { staff, rules, closureSnaps, insuranceByStaffId, isFakeTestData: true };
}
