/**
 * Times Travel CTV v6.11.92 (The 37 - Dot 3/4 Wave 0: KT37.03B)
 * Pure zero-dependency ES module for Payroll, Insurance, Overtime, Mid-Month Split,
 * Obligations/DNC Payload Generation, Accrual/Cash-Outflow Reporting & Excel Workbook Spec.
 *
 * Shared by Cloudflare Workers (Pages Functions) and Node.js unit tests.
 *
 * INVARIANTS:
 * - Zero external dependencies, zero Node built-ins, zero side effects, zero Unicode emoji.
 * - Strict manual Insurance (6B): NEVER defaults unentered BH to 0 or auto-multiplies rates.
 * - Strict manual PIT/deductions (12A): NEVER auto-calculates PIT tax brackets.
 * - Strict Overtime (4A): NEVER fakes 0 or 1x when OT rule/dayType is missing; emits
 *   BELOW_LEGAL_MIN_OT_RATE warning when configured multiplier < legal minimum without mutating it.
 * - Mid-month split (11A): ALWAYS divides by fullMonthStdDays (NEVER segment window days),
 *   sums unrounded parts, and applies a single final Math.round().
 * - Cost center office independence: HQ stays HQ even when attendanceOffice is VPPT/VPĐN/VPHN.
 * - Zero double-counting employeeInsuranceK in totalCompanyCostVnd (grossSalaryJ + companyInsuranceExpenseVnd).
 * - Zero virtual "Da chi" vouchers: generated DNC proposals start at status "approved" ("Đã chốt — chờ chi", requiresFounderApproval: false) with actualPaidVnd: 0.
 * - Cash outflow counts ONLY payments with non-empty bankTxId and statementDate inside periodRange.
 */

/* ============================================================================
 * 1. CONSTANTS & DOC ID BUILDERS
 * ============================================================================ */

export const PAYROLL_COST_UNITS = Object.freeze(['VPPT', 'VPĐN', 'VPHN', 'HQ']);

export const PAYROLL_COST_UNIT_LABELS = Object.freeze({
  VPPT: 'VP Phú Thọ',
  'VPĐN': 'VP Đà Nẵng',
  VPHN: 'VP Hà Nội',
  HQ: 'Trụ sở'
});

export const PAYROLL_TYPES = Object.freeze(['by_days', 'fixed', 'custom']);

export const NON_ATTENDANCE_STAFF_IDS = Object.freeze(['NV001', 'NV002', 'NV005', 'NV006']);

export const PAYROLL_TYPE_LABELS = Object.freeze({
  by_days: 'Theo ngày công',
  fixed: 'Lương cố định',
  custom: 'Tùy chỉnh'
});

export const PAYROLL_OVERTIME_DAY_TYPES = Object.freeze([
  'normal_day',
  'weekly_off',
  'holiday',
  'comp_workday'
]);

export const PAYROLL_OVERTIME_DAY_TYPE_LABELS = Object.freeze({
  normal_day: 'Ngày thường',
  weekly_off: 'Ngày nghỉ hàng tuần',
  holiday: 'Ngày lễ, Tết',
  comp_workday: 'Ngày làm bù'
});

/**
 * Vietnam Labor Code 2019 (BLLĐ) Art. 98 & Decree 145/2020/ND-CP Art. 55.
 * comp_workday is treated as a regular compensated workday (1.0x).
 */
export const PAYROLL_LEGAL_MIN_OT_MULTIPLIERS = Object.freeze({
  normal_day: 1.5,
  weekly_off: 2.0,
  holiday: 3.0,
  comp_workday: 1.0
});

export const PAYROLL_RUN_STATUSES = Object.freeze({
  DRAFT_FROM_ATTENDANCE: 'DRAFT_FROM_ATTENDANCE',
  DRAFT: 'DRAFT',
  CLOSED: 'CLOSED'
});

export const PAYROLL_RUN_STATUS_LABELS = Object.freeze({
  DRAFT_FROM_ATTENDANCE: 'Nháp từ chốt công',
  DRAFT: 'Nháp',
  CLOSED: 'Đã chốt'
});

export const PAYROLL_OBLIGATION_TYPES = Object.freeze({
  SALARY: 'salary',
  INSURANCE: 'insurance',
  PIT_TAX: 'pit_tax'
});

export const PAYROLL_ERROR_CODES = Object.freeze({
  FORBIDDEN: 'PAYROLL_FORBIDDEN',
  LIVE_PAUSED: 'PAYROLL_LIVE_PAUSED',
  ALREADY_CLOSED: 'PAYROLL_ALREADY_CLOSED',
  PERMANENTLY_LOCKED: 'PAYROLL_PERMANENTLY_LOCKED',
  STALE_VERSION: 'PAYROLL_STALE_VERSION',
  ATTENDANCE_NOT_LOCKED: 'ATTENDANCE_NOT_LOCKED',
  MISSING_RULE: 'MISSING_RULE',
  MISSING_OT_RULE: 'MISSING_OT_RULE',
  UNENTERED_INSURANCE: 'UNENTERED_INSURANCE',
  INVALID_SEGMENTS: 'INVALID_SEGMENTS',
  BANK_PROOF_REQUIRED: 'BANK_PROOF_REQUIRED',
  OVERPAYMENT_NOT_ALLOWED: 'OVERPAYMENT_NOT_ALLOWED'
});

const COST_UNIT_MAP = Object.freeze({
  VPPT: 'VPPT',
  PT: 'VPPT',
  PHUTHO: 'VPPT',
  VPPHUTHO: 'VPPT',
  VIETTRI: 'VPPT',
  VPDN: 'VPĐN',
  DN: 'VPĐN',
  DANANG: 'VPĐN',
  VPDANANG: 'VPĐN',
  VPHN: 'VPHN',
  HN: 'VPHN',
  HANOI: 'VPHN',
  VPHANOI: 'VPHN',
  HQ: 'HQ',
  HO: 'HQ',
  HEADOFFICE: 'HQ',
  TRUSO: 'HQ',
  NONE: 'HQ'
});

const EXCLUDED_ADDITION_CATEGORY_TOKENS = Object.freeze([
  'commission',
  'hoa_hong',
  'hoahong',
  'marketing',
  'mkt',
  'ads',
  'quang_cao',
  'quangcao'
]);

const ATTENDANCE_PAID_CREDIT_BY_CODE = Object.freeze({
  X: 1,
  'X/2': 0.5,
  P: 1,
  NL: 1,
  K: 0,
  OFF: 0
});

/* ============================================================================
 * INTERNAL PRIMITIVES
 * ============================================================================ */

function foldCompactUpper(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function foldAsciiLower(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function cleanText(raw, maxLen = 240) {
  const s = String(raw ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function cleanRoleToken(raw, maxLen = 120) {
  if (raw === null || raw === undefined) return '';
  const s = cleanText(raw, maxLen);
  if (!s) return '';
  const low = s.toLowerCase();
  if (low === 'null' || low === 'undefined' || low === 'nan' || low === 'none' || low === 'n/a') return '';
  return s;
}

export function cleanPayrollRoleText(...sources) {
  for (const src of sources) {
    if (!src) continue;
    if (typeof src === 'string') {
      const cleaned = cleanRoleToken(src);
      if (cleaned) return cleaned;
      continue;
    }
    if (typeof src === 'object') {
      const fields = [
        src.position,
        src.roleTitle,
        src.jobTitle,
        src.roleLabel,
        src.title,
        src.role,
        src.staffRole,
        src.department
      ];
      for (const f of fields) {
        const cleaned = cleanRoleToken(f);
        if (cleaned) return cleaned;
      }
    }
  }
  return '';
}

export function isNonAttendancePayrollStaff(info = {}) {
  if (!info || typeof info !== 'object') return false;
  const sid = String(info.staffId || '').trim().toUpperCase();
  if (NON_ATTENDANCE_STAFF_IDS.includes(sid)) return true;
  const rawAo = info.attendanceOffice ?? info.permissions?.attendanceOffice ?? info.permissions?.col_CG ?? '';
  const compact = foldCompactUpper(rawAo);
  if (!compact) return false;
  return (
    compact === 'NONE'
    || compact === 'HQ'
    || compact === 'HO'
    || compact === 'TRUSO'
    || compact === 'KHONGCHAMCONG'
    || compact === 'KHONG'
  );
}

function cleanDocSegment(raw, maxLen = 64) {
  return String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_.:-]/g, '')
    .slice(0, maxLen);
}

function normalizeDataEnv(raw) {
  const env = String(raw ?? 'pilot').trim().toLowerCase();
  if (env === 'live' || env === 'pilot') return env;
  const cleaned = cleanDocSegment(env, 16).toLowerCase();
  return cleaned || 'pilot';
}

function isValidYearMonth(ym) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym ?? '').trim());
}

function isValidIsoDate(iso) {
  const s = String(iso ?? '').trim();
  const m = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function getMonthBounds(ym) {
  const s = String(ym ?? '').trim();
  if (!isValidYearMonth(s)) return null;
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return {
    ym: `${y}-${mm}`,
    year: y,
    month: m,
    mm,
    daysInMonth,
    monthStart: `${y}-${mm}-01`,
    monthEnd: `${y}-${mm}-${String(daysInMonth).padStart(2, '0')}`
  };
}

function isoDateDiffDaysInclusive(fromIso, toIso) {
  const a = Date.UTC(Number(fromIso.slice(0, 4)), Number(fromIso.slice(5, 7)) - 1, Number(fromIso.slice(8, 10)));
  const b = Date.UTC(Number(toIso.slice(0, 4)), Number(toIso.slice(5, 7)) - 1, Number(toIso.slice(8, 10)));
  if (b < a) return 0;
  return Math.round((b - a) / 86400000) + 1;
}

function readNullableFiniteNumber(val) {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'string' && val.trim() === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function readNullableManualVnd(val) {
  const n = readNullableFiniteNumber(val);
  if (n === null) return null;
  const r = Math.round(n);
  return r === 0 ? 0 : r;
}

function normalizePositiveVersion(raw) {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function isExcludedAdditionCategory(item) {
  if (!item || typeof item !== 'object') return false;
  const cat = foldAsciiLower(item.category || item.kind || item.type || '');
  if (!cat) return false;
  return EXCLUDED_ADDITION_CATEGORY_TOKENS.some((tok) => cat === tok || cat.includes(tok));
}

function pushUniqueCode(arr, code) {
  if (code && !arr.includes(code)) arr.push(code);
}

/* ============================================================================
 * DOC ID BUILDERS
 * ============================================================================ */

export function buildPayrollRuleDocId(dataEnv, staffId) {
  const env = normalizeDataEnv(dataEnv);
  const sid = cleanDocSegment(String(staffId ?? '').trim().toUpperCase(), 32);
  if (!sid) throw new Error('INVALID_PAYROLL_RULE_STAFF_ID');
  return `${env}__${sid}`;
}

export function buildPayrollRunDocId(dataEnv, ym) {
  const env = normalizeDataEnv(dataEnv);
  const ymClean = String(ym ?? '').trim();
  if (!isValidYearMonth(ymClean)) throw new Error('INVALID_PAYROLL_RUN_YM');
  return `${env}__${ymClean}`;
}

export function buildPayrollObligationDocId(dataEnv, ym, payrollVersion, entityKey, obligationType) {
  const env = normalizeDataEnv(dataEnv);
  const ymClean = String(ym ?? '').trim();
  if (!isValidYearMonth(ymClean)) throw new Error('INVALID_PAYROLL_OBLIGATION_YM');
  const v = normalizePositiveVersion(payrollVersion);
  const ent = cleanDocSegment(String(entityKey ?? '').trim().toUpperCase(), 32);
  if (!ent) throw new Error('INVALID_PAYROLL_OBLIGATION_ENTITY');
  const typ = cleanDocSegment(String(obligationType ?? '').trim().toLowerCase(), 24);
  if (!Object.values(PAYROLL_OBLIGATION_TYPES).includes(typ)) {
    throw new Error('INVALID_PAYROLL_OBLIGATION_TYPE');
  }
  return `${env}__${ymClean}__v${v}__${ent}__${typ}`;
}

/* ============================================================================
 * 2. PURE NORMALIZATION & VALIDATION
 * ============================================================================ */

export function normalizePayrollCostUnit(raw, fallback = 'HQ') {
  const compact = foldCompactUpper(raw);
  if (compact) {
    if (COST_UNIT_MAP[compact]) return COST_UNIT_MAP[compact];
    if (compact.includes('PHUTHO') || compact.includes('VIETTRI')) return 'VPPT';
    if (compact.includes('DANANG')) return 'VPĐN';
    if (compact.includes('HANOI')) return 'VPHN';
    if (compact.includes('TRUSO') || compact.includes('HEADOFFICE')) return 'HQ';
  }
  const fbCompact = foldCompactUpper(fallback);
  if (fbCompact && COST_UNIT_MAP[fbCompact]) return COST_UNIT_MAP[fbCompact];
  return 'HQ';
}

export function normalizePayrollCostUnitKeyAscii(unit) {
  if (String(unit ?? '').trim().toUpperCase() === 'TOTAL') return 'TOTAL';
  const norm = normalizePayrollCostUnit(unit, 'HQ');
  return norm === 'VPĐN' ? 'VPDN' : norm;
}

export function normalizeAllowances(allowances) {
  if (!Array.isArray(allowances)) return [];
  const out = [];
  for (let i = 0; i < allowances.length; i++) {
    const raw = allowances[i];
    if (!raw || typeof raw !== 'object') continue;
    const rawMode = foldAsciiLower(raw.mode || raw.applyMode || 'fixed');
    const mode = (rawMode === 'pro_rated' || rawMode === 'prorated' || rawMode === 'by_days' || rawMode === 'theo_cong')
      ? 'pro_rated'
      : 'fixed';
    const rawAmount = readNullableFiniteNumber(raw.amountVnd ?? raw.amount);
    const amountVnd = rawAmount === null ? null : Math.round(rawAmount);
    const id = cleanDocSegment(raw.id || `allow_${i + 1}`, 48) || `allow_${i + 1}`;
    const name = cleanText(raw.name || raw.label || id, 120);
    const effectiveFrom = raw.effectiveFrom ? String(raw.effectiveFrom).trim() : '';
    const effectiveTo = raw.effectiveTo ? String(raw.effectiveTo).trim() : '';
    const reason = cleanText(raw.reason || raw.note || '', 240);
    out.push({
      id,
      name,
      amountVnd,
      mode,
      effectiveFrom,
      effectiveTo,
      reason
    });
  }
  return out;
}

export function validateOvertimeRates(overtimeRates) {
  const errors = [];
  const warnings = [];
  const rates = {};

  if (overtimeRates === null || overtimeRates === undefined) {
    return { ok: true, rates, errors, warnings };
  }
  if (typeof overtimeRates !== 'object' || Array.isArray(overtimeRates)) {
    errors.push({ code: 'INVALID_OVERTIME_RATES_OBJECT', message: 'Bảng hệ số làm thêm phải là đối tượng.' });
    return { ok: false, rates, errors, warnings };
  }

  for (const [rawKey, rawVal] of Object.entries(overtimeRates)) {
    if (rawKey === 'defaultDayType' || rawKey === 'defaultOtDayType') continue;
    if (rawVal === null || rawVal === undefined || rawVal === '') continue;
    if (!PAYROLL_OVERTIME_DAY_TYPES.includes(rawKey)) {
      warnings.push({
        code: 'UNKNOWN_OT_DAY_TYPE',
        dayType: rawKey,
        message: `Loại ngày làm thêm không xác định: ${rawKey}`
      });
      continue;
    }
    const valObj = (typeof rawVal === 'object' && !Array.isArray(rawVal)) ? rawVal : null;
    if (valObj && valObj.enabled === false) continue;
    const rawMult = valObj ? (valObj.multiplier ?? valObj.rate) : rawVal;
    const mult = readNullableFiniteNumber(rawMult);
    if (mult === null || mult <= 0) {
      errors.push({
        code: 'INVALID_OT_MULTIPLIER',
        dayType: rawKey,
        value: rawMult,
        message: `Hệ số làm thêm cho "${PAYROLL_OVERTIME_DAY_TYPE_LABELS[rawKey]}" phải là số dương.`
      });
      continue;
    }
    rates[rawKey] = mult;
    const legalMin = PAYROLL_LEGAL_MIN_OT_MULTIPLIERS[rawKey];
    if (mult < legalMin) {
      warnings.push({
        code: 'BELOW_LEGAL_MIN_OT_RATE',
        dayType: rawKey,
        configuredMultiplier: mult,
        legalMinMultiplier: legalMin,
        message: `Hệ số làm thêm "${PAYROLL_OVERTIME_DAY_TYPE_LABELS[rawKey]}" (${mult}x) thấp hơn mức tối thiểu theo BLLĐ Art. 98 / NĐ 145/2020 Art. 55 (${legalMin}x).`
      });
    }
  }

  return { ok: errors.length === 0, rates, errors, warnings };
}

export function validateRuleSegments(segments, ym = null) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(segments) || segments.length === 0) {
    return { ok: true, segments: [], overlappingSegments: [], errors, warnings };
  }

  const normalized = [];
  for (let i = 0; i < segments.length; i++) {
    const raw = segments[i];
    if (!raw || typeof raw !== 'object') {
      errors.push({ code: 'INVALID_SEGMENT_ENTRY', index: i, message: `Đoạn quy tắc #${i + 1} không hợp lệ.` });
      continue;
    }
    const id = cleanDocSegment(raw.id || `seg_${i + 1}`, 48) || `seg_${i + 1}`;
    const effectiveFrom = String(raw.effectiveFrom ?? '').trim();
    const effectiveTo = raw.effectiveTo ? String(raw.effectiveTo).trim() : '';

    if (!effectiveFrom || !isValidIsoDate(effectiveFrom)) {
      errors.push({ code: 'INVALID_SEGMENT_START_DATE', index: i, id, value: effectiveFrom, message: `Ngày bắt đầu đoạn "${id}" không hợp lệ.` });
    }
    if (effectiveTo && !isValidIsoDate(effectiveTo)) {
      errors.push({ code: 'INVALID_SEGMENT_END_DATE', index: i, id, value: effectiveTo, message: `Ngày kết thúc đoạn "${id}" không hợp lệ.` });
    }
    if (effectiveFrom && effectiveTo && isValidIsoDate(effectiveFrom) && isValidIsoDate(effectiveTo) && effectiveFrom > effectiveTo) {
      errors.push({ code: 'SEGMENT_DATE_RANGE_REVERSED', index: i, id, effectiveFrom, effectiveTo, message: `Đoạn "${id}" có ngày bắt đầu sau ngày kết thúc.` });
    }

    const baseSalaryRaw = readNullableFiniteNumber(raw.baseSalaryVnd ?? raw.salaryVnd);
    if (baseSalaryRaw === null || baseSalaryRaw <= 0) {
      errors.push({ code: 'INVALID_SEGMENT_SALARY', index: i, id, value: raw.baseSalaryVnd ?? raw.salaryVnd, message: `Lương cơ bản đoạn "${id}" phải lớn hơn 0.` });
    }

    const probationRaw = raw.probationRate === undefined || raw.probationRate === null || raw.probationRate === ''
      ? 1
      : readNullableFiniteNumber(raw.probationRate);
    if (probationRaw === null || probationRaw <= 0 || probationRaw > 2) {
      errors.push({ code: 'INVALID_PROBATION_RATE', index: i, id, value: raw.probationRate, message: `Tỷ lệ hưởng lương đoạn "${id}" phải trong khoảng (0, 2].` });
    }

    let payType = null;
    if (raw.payType !== undefined && raw.payType !== null && String(raw.payType).trim() !== '') {
      const pt = String(raw.payType).trim().toLowerCase();
      if (!PAYROLL_TYPES.includes(pt)) {
        errors.push({ code: 'INVALID_SEGMENT_PAY_TYPE', index: i, id, value: raw.payType, message: `Loại lương đoạn "${id}" không hợp lệ.` });
      } else {
        payType = pt;
      }
    }

    const standardDaysOverrideRaw = readNullableFiniteNumber(raw.standardDaysOverride);
    if (standardDaysOverrideRaw !== null && standardDaysOverrideRaw <= 0) {
      errors.push({ code: 'INVALID_SEGMENT_STANDARD_DAYS', index: i, id, value: raw.standardDaysOverride, message: `Công chuẩn ghi đè đoạn "${id}" phải lớn hơn 0.` });
    }

    normalized.push({
      id,
      effectiveFrom,
      effectiveTo,
      baseSalaryVnd: baseSalaryRaw === null ? null : Math.round(baseSalaryRaw),
      probationRate: probationRaw === null ? 1 : probationRaw,
      payType,
      standardDaysOverride: standardDaysOverrideRaw,
      reason: cleanText(raw.reason || raw.note || '', 240)
    });
  }

  const sorted = [...normalized].sort((a, b) => {
    const cmpFrom = String(a.effectiveFrom || '').localeCompare(String(b.effectiveFrom || ''));
    if (cmpFrom !== 0) return cmpFrom;
    const endA = a.effectiveTo || '9999-12-31';
    const endB = b.effectiveTo || '9999-12-31';
    return endA.localeCompare(endB);
  });

  // Check pairwise overlaps among valid date segments
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (!isValidIsoDate(prev.effectiveFrom) || !isValidIsoDate(curr.effectiveFrom)) continue;
    const prevEnd = prev.effectiveTo && isValidIsoDate(prev.effectiveTo) ? prev.effectiveTo : '9999-12-31';
    if (prevEnd >= curr.effectiveFrom) {
      errors.push({
        code: 'SEGMENT_OVERLAP',
        prevId: prev.id,
        currId: curr.id,
        prevRange: `${prev.effectiveFrom}..${prev.effectiveTo || 'open'}`,
        currRange: `${curr.effectiveFrom}..${curr.effectiveTo || 'open'}`,
        message: `Đoạn "${prev.id}" và "${curr.id}" bị chồng lấn ngày hiệu lực.`
      });
    }
  }

  const bounds = ym ? getMonthBounds(ym) : null;
  let overlappingSegments = [];
  if (bounds) {
    overlappingSegments = sorted
      .filter((seg) => {
        if (!isValidIsoDate(seg.effectiveFrom)) return false;
        const endIso = seg.effectiveTo && isValidIsoDate(seg.effectiveTo) ? seg.effectiveTo : '9999-12-31';
        return seg.effectiveFrom <= bounds.monthEnd && endIso >= bounds.monthStart;
      })
      .map((seg) => {
        const endIso = seg.effectiveTo && isValidIsoDate(seg.effectiveTo) ? seg.effectiveTo : bounds.monthEnd;
        const clippedFrom = seg.effectiveFrom > bounds.monthStart ? seg.effectiveFrom : bounds.monthStart;
        const clippedTo = endIso < bounds.monthEnd ? endIso : bounds.monthEnd;
        return {
          ...seg,
          clippedFrom,
          clippedTo,
          windowDays: isoDateDiffDaysInclusive(clippedFrom, clippedTo),
          daysInMonth: bounds.daysInMonth
        };
      });

    if (overlappingSegments.length === 0) {
      warnings.push({
        code: 'NO_SEGMENT_OVERLAPS_MONTH',
        ym: bounds.ym,
        message: `Không có đoạn quy tắc nào có hiệu lực trong tháng ${bounds.ym}.`
      });
    }
  }

  return {
    ok: errors.length === 0,
    segments: sorted,
    overlappingSegments,
    errors,
    warnings
  };
}

export function validatePayrollRuleInput(input) {
  const errors = [];
  const warnings = [];
  if (!input || typeof input !== 'object') {
    return {
      ok: false,
      rule: null,
      errors: [{ code: 'INVALID_RULE_INPUT', message: 'Dữ liệu quy tắc lương không hợp lệ.' }],
      warnings
    };
  }

  const staffId = cleanDocSegment(String(input.staffId ?? '').trim().toUpperCase(), 32);
  if (!staffId) {
    errors.push({ code: 'MISSING_STAFF_ID', message: 'Thiếu mã nhân viên (staffId).' });
  }

  const defaultPayTypeForInput = isNonAttendancePayrollStaff({
    staffId,
    attendanceOffice: input.attendanceOffice ?? input.permissions?.attendanceOffice ?? input.permissions?.col_CG
  }) ? 'fixed' : 'by_days';
  const rawPayType = (input.payType === undefined || input.payType === null || String(input.payType).trim() === '')
    ? defaultPayTypeForInput
    : String(input.payType).trim().toLowerCase();
  const payType = PAYROLL_TYPES.includes(rawPayType) ? rawPayType : '';
  if (!payType) {
    errors.push({ code: 'INVALID_PAY_TYPE', value: input.payType, message: `Loại lương "${input.payType}" không hợp lệ (chỉ nhận by_days, fixed, custom).` });
  }

  const costCenterOffice = normalizePayrollCostUnit(input.costCenterOffice ?? input.costUnit ?? 'HQ', 'HQ');
  const attendanceOffice = input.attendanceOffice ? cleanText(String(input.attendanceOffice).trim().toUpperCase(), 16) : '';

  const rawSegments = Array.isArray(input.segments) && input.segments.length > 0
    ? input.segments
    : (Array.isArray(input.versions) && input.versions.length > 0 ? input.versions : []);
  const segResult = validateRuleSegments(rawSegments, input.ym || null);
  if (!segResult.ok) errors.push(...segResult.errors);
  warnings.push(...segResult.warnings);

  const rawBaseSalary = readNullableFiniteNumber(input.baseSalaryVnd);
  if (rawSegments.length === 0) {
    if (payType !== 'custom' && (rawBaseSalary === null || rawBaseSalary <= 0)) {
      errors.push({ code: 'INVALID_BASE_SALARY', value: input.baseSalaryVnd, message: 'Lương cơ bản phải lớn hơn 0.' });
    } else if (payType === 'custom' && rawBaseSalary !== null && rawBaseSalary < 0) {
      errors.push({ code: 'INVALID_BASE_SALARY', value: input.baseSalaryVnd, message: 'Lương cơ bản không được âm.' });
    }
  } else if (rawBaseSalary !== null && rawBaseSalary < 0) {
    errors.push({ code: 'INVALID_BASE_SALARY', value: input.baseSalaryVnd, message: 'Lương cơ bản không được âm.' });
  }

  const probationRate = (input.probationRate === undefined || input.probationRate === null || input.probationRate === '')
    ? 1
    : readNullableFiniteNumber(input.probationRate);
  if (probationRate === null || probationRate <= 0 || probationRate > 2) {
    errors.push({ code: 'INVALID_PROBATION_RATE', value: input.probationRate, message: 'Tỷ lệ hưởng lương phải trong khoảng (0, 2].' });
  }

  const effectiveFrom = input.effectiveFrom ? String(input.effectiveFrom).trim() : '';
  const effectiveTo = input.effectiveTo ? String(input.effectiveTo).trim() : '';
  if (effectiveFrom && !isValidIsoDate(effectiveFrom)) {
    errors.push({ code: 'INVALID_EFFECTIVE_FROM', value: effectiveFrom, message: 'Ngày bắt đầu hiệu lực không hợp lệ.' });
  }
  if (effectiveTo && !isValidIsoDate(effectiveTo)) {
    errors.push({ code: 'INVALID_EFFECTIVE_TO', value: effectiveTo, message: 'Ngày kết thúc hiệu lực không hợp lệ.' });
  }
  if (effectiveFrom && effectiveTo && isValidIsoDate(effectiveFrom) && isValidIsoDate(effectiveTo) && effectiveFrom > effectiveTo) {
    errors.push({ code: 'EFFECTIVE_RANGE_REVERSED', message: 'Ngày bắt đầu hiệu lực phải nhỏ hơn hoặc bằng ngày kết thúc.' });
  }

  const fixedDeductionsRaw = input.fixedDeductionsVnd === undefined || input.fixedDeductionsVnd === null || input.fixedDeductionsVnd === ''
    ? 0
    : readNullableFiniteNumber(input.fixedDeductionsVnd);
  if (fixedDeductionsRaw === null || fixedDeductionsRaw < 0) {
    errors.push({ code: 'INVALID_FIXED_DEDUCTIONS', value: input.fixedDeductionsVnd, message: 'Khoản trừ cố định không được âm.' });
  }

  const otDaySalaryBaseRaw = readNullableFiniteNumber(input.overtimeDaySalaryBase);
  if (otDaySalaryBaseRaw !== null && otDaySalaryBaseRaw <= 0) {
    errors.push({ code: 'INVALID_OT_DAY_SALARY_BASE', value: input.overtimeDaySalaryBase, message: 'Đơn giá ngày tính làm thêm phải lớn hơn 0.' });
  }

  const defaultDayTypeRaw = String(input.defaultOtDayType ?? input.defaultDayType ?? input.overtimeRates?.defaultDayType ?? '').trim();
  let defaultOtDayType = '';
  if (defaultDayTypeRaw) {
    if (!PAYROLL_OVERTIME_DAY_TYPES.includes(defaultDayTypeRaw)) {
      errors.push({ code: 'INVALID_DEFAULT_OT_DAY_TYPE', value: defaultDayTypeRaw, message: `Loại ngày làm thêm mặc định không hợp lệ: ${defaultDayTypeRaw}` });
    } else {
      defaultOtDayType = defaultDayTypeRaw;
    }
  }

  const otResult = validateOvertimeRates(input.overtimeRates);
  if (!otResult.ok) errors.push(...otResult.errors);
  warnings.push(...otResult.warnings);

  const allowances = normalizeAllowances(input.allowances);
  for (let i = 0; i < allowances.length; i++) {
    const a = allowances[i];
    if (a.amountVnd === null || a.amountVnd < 0) {
      errors.push({ code: 'INVALID_ALLOWANCE_AMOUNT', id: a.id, value: a.amountVnd, message: `Phụ cấp "${a.name}" phải là số không âm.` });
    }
    if (a.effectiveFrom && !isValidIsoDate(a.effectiveFrom)) {
      errors.push({ code: 'INVALID_ALLOWANCE_START_DATE', id: a.id, value: a.effectiveFrom, message: `Ngày bắt đầu phụ cấp "${a.name}" không hợp lệ.` });
    }
    if (a.effectiveTo && !isValidIsoDate(a.effectiveTo)) {
      errors.push({ code: 'INVALID_ALLOWANCE_END_DATE', id: a.id, value: a.effectiveTo, message: `Ngày kết thúc phụ cấp "${a.name}" không hợp lệ.` });
    }
    if (a.effectiveFrom && a.effectiveTo && isValidIsoDate(a.effectiveFrom) && isValidIsoDate(a.effectiveTo) && a.effectiveFrom > a.effectiveTo) {
      errors.push({ code: 'ALLOWANCE_DATE_RANGE_REVERSED', id: a.id, message: `Khoảng ngày hiệu lực phụ cấp "${a.name}" không hợp lệ.` });
    }
  }

  const standardDaysOverride = readNullableFiniteNumber(input.standardDaysOverride);
  if (standardDaysOverride !== null && standardDaysOverride <= 0) {
    errors.push({ code: 'INVALID_STANDARD_DAYS_OVERRIDE', value: input.standardDaysOverride, message: 'Công chuẩn ghi đè phải lớn hơn 0.' });
  }

  const resolvedBaseSalary = rawBaseSalary !== null
    ? Math.round(rawBaseSalary)
    : (segResult.segments.length > 0 ? segResult.segments[segResult.segments.length - 1].baseSalaryVnd : null);

  const rule = {
    staffId,
    name: cleanText(input.name || '', 120),
    role: cleanText(input.role || '', 120),
    payType: payType || 'by_days',
    costCenterOffice,
    attendanceOffice,
    baseSalaryVnd: resolvedBaseSalary,
    probationRate: probationRate === null ? 1 : probationRate,
    standardDaysOverride,
    overtimeDaySalaryBase: otDaySalaryBaseRaw === null ? null : Math.round(otDaySalaryBaseRaw),
    defaultOtDayType,
    overtimeRates: otResult.rates,
    allowances,
    fixedDeductionsVnd: fixedDeductionsRaw === null ? 0 : Math.round(fixedDeductionsRaw),
    participatesInsurance: input.participatesInsurance !== false,
    employerPaysEmployeeShare: input.employerPaysEmployeeShare === true,
    segments: segResult.segments,
    effectiveFrom,
    effectiveTo,
    active: input.active !== false,
    note: cleanText(input.note || '', 300),
    isTestSample: input.isTestSample === true
  };

  return { ok: errors.length === 0, rule, errors, warnings };
}

/* ============================================================================
 * 3. PURE CALCULATION ENGINE
 * ============================================================================ */

export function resolveEffectiveSegmentsForYm(ruleDoc, ym) {
  if (!ruleDoc || typeof ruleDoc !== 'object' || ruleDoc.active === false) return [];
  const bounds = getMonthBounds(ym);
  if (!bounds) return [];

  const rawList = Array.isArray(ruleDoc.segments) && ruleDoc.segments.length > 0
    ? ruleDoc.segments
    : (Array.isArray(ruleDoc.versions) && ruleDoc.versions.length > 0 ? ruleDoc.versions : null);

  if (rawList) {
    const validated = validateRuleSegments(rawList, bounds.ym);
    return validated.overlappingSegments.map((seg) => ({
      ...seg,
      payType: seg.payType || (PAYROLL_TYPES.includes(String(ruleDoc.payType || '').toLowerCase()) ? String(ruleDoc.payType).toLowerCase() : 'by_days')
    }));
  }

  // Single flat rule version
  const effFrom = ruleDoc.effectiveFrom && isValidIsoDate(ruleDoc.effectiveFrom) ? String(ruleDoc.effectiveFrom).trim() : '';
  const effTo = ruleDoc.effectiveTo && isValidIsoDate(ruleDoc.effectiveTo) ? String(ruleDoc.effectiveTo).trim() : '';
  if (effFrom && effFrom > bounds.monthEnd) return [];
  if (effTo && effTo < bounds.monthStart) return [];

  const clippedFrom = effFrom && effFrom > bounds.monthStart ? effFrom : bounds.monthStart;
  const clippedTo = effTo && effTo < bounds.monthEnd ? effTo : bounds.monthEnd;
  const baseSalary = readNullableFiniteNumber(ruleDoc.baseSalaryVnd);
  const probationRate = (ruleDoc.probationRate === undefined || ruleDoc.probationRate === null || ruleDoc.probationRate === '')
    ? 1
    : readNullableFiniteNumber(ruleDoc.probationRate);
  const payType = PAYROLL_TYPES.includes(String(ruleDoc.payType || '').toLowerCase())
    ? String(ruleDoc.payType).toLowerCase()
    : 'by_days';

  return [{
    id: cleanDocSegment(ruleDoc.id || 'default', 48) || 'default',
    effectiveFrom: effFrom || bounds.monthStart,
    effectiveTo: effTo || '',
    clippedFrom,
    clippedTo,
    windowDays: isoDateDiffDaysInclusive(clippedFrom, clippedTo),
    daysInMonth: bounds.daysInMonth,
    baseSalaryVnd: baseSalary === null ? null : Math.round(baseSalary),
    probationRate: probationRate === null ? 1 : probationRate,
    payType,
    standardDaysOverride: readNullableFiniteNumber(ruleDoc.standardDaysOverride),
    reason: cleanText(ruleDoc.note || ruleDoc.reason || '', 240)
  }];
}

export function computeOvertimePayForLine({
  overtimeDays,
  overtimeByDayType = null,
  daySalaryBase = null,
  rule = null
} = {}) {
  const warnings = [];
  const breakdown = [];

  const hasMap = Boolean(overtimeByDayType && typeof overtimeByDayType === 'object' && !Array.isArray(overtimeByDayType));
  const mapEntries = [];
  let mapTotalDays = 0;
  if (hasMap) {
    for (const [dayType, rawDays] of Object.entries(overtimeByDayType)) {
      const d = readNullableFiniteNumber(rawDays);
      if (d !== null && d > 0) {
        mapEntries.push({ dayType, days: d });
        mapTotalDays += d;
      }
    }
  }

  const inputOtDays = readNullableFiniteNumber(overtimeDays);
  const totalOtDays = inputOtDays !== null ? inputOtDays : mapTotalDays;

  if (!(totalOtDays > 0)) {
    return {
      overtimeDays: 0,
      overtimePayVnd: 0,
      rawOvertimePayVnd: 0,
      status: 'NOT_APPLICABLE',
      warnings,
      breakdown,
      missingDayTypes: []
    };
  }

  const rateCheck = validateOvertimeRates(rule?.overtimeRates);
  const rates = rateCheck.rates;
  const activeRateKeys = Object.keys(rates);
  const baseRate = readNullableFiniteNumber(daySalaryBase);

  // Preserve rate validation warnings even before checking missing dayTypes
  if (activeRateKeys.length === 0 || !rateCheck.ok || baseRate === null || baseRate <= 0) {
    warnings.push(...rateCheck.warnings);
    const missingTypes = mapEntries.length > 0
      ? mapEntries.map((e) => e.dayType)
      : [String(rule?.defaultOtDayType || rule?.defaultDayType || 'UNSPECIFIED')];
    return {
      overtimeDays: totalOtDays,
      overtimePayVnd: null,
      rawOvertimePayVnd: null,
      status: 'MISSING_OT_RULE',
      warnings,
      breakdown,
      missingDayTypes: missingTypes
    };
  }

  const defaultDayType = String(rule?.defaultOtDayType ?? rule?.defaultDayType ?? rule?.overtimeRates?.defaultDayType ?? '').trim();

  if (mapEntries.length > 0) {
    const missingDayTypes = [];
    let rawTotal = 0;
    let coveredDays = 0;

    for (const entry of mapEntries) {
      if (!PAYROLL_OVERTIME_DAY_TYPES.includes(entry.dayType) || !(rates[entry.dayType] > 0)) {
        pushUniqueCode(missingDayTypes, entry.dayType);
        continue;
      }
      const mult = rates[entry.dayType];
      const legalMin = PAYROLL_LEGAL_MIN_OT_MULTIPLIERS[entry.dayType];
      if (mult < legalMin) {
        warnings.push({
          code: 'BELOW_LEGAL_MIN_OT_RATE',
          dayType: entry.dayType,
          configuredMultiplier: mult,
          legalMinMultiplier: legalMin,
          message: `Hệ số làm thêm "${PAYROLL_OVERTIME_DAY_TYPE_LABELS[entry.dayType]}" (${mult}x) thấp hơn mức tối thiểu luật định (${legalMin}x).`
        });
      }
      const rawAmt = baseRate * mult * entry.days;
      rawTotal += rawAmt;
      coveredDays += entry.days;
      breakdown.push({
        dayType: entry.dayType,
        dayTypeLabel: PAYROLL_OVERTIME_DAY_TYPE_LABELS[entry.dayType],
        days: entry.days,
        multiplier: mult,
        legalMinMultiplier: legalMin,
        daySalaryBase: baseRate,
        rawAmountVnd: rawAmt,
        amountVnd: Math.round(rawAmt)
      });
    }

    const uncoveredDays = totalOtDays - coveredDays;
    if (uncoveredDays > 1e-6) {
      if (defaultDayType && PAYROLL_OVERTIME_DAY_TYPES.includes(defaultDayType) && rates[defaultDayType] > 0) {
        const mult = rates[defaultDayType];
        const legalMin = PAYROLL_LEGAL_MIN_OT_MULTIPLIERS[defaultDayType];
        if (mult < legalMin) {
          warnings.push({
            code: 'BELOW_LEGAL_MIN_OT_RATE',
            dayType: defaultDayType,
            configuredMultiplier: mult,
            legalMinMultiplier: legalMin,
            message: `Hệ số làm thêm "${PAYROLL_OVERTIME_DAY_TYPE_LABELS[defaultDayType]}" (${mult}x) thấp hơn mức tối thiểu luật định (${legalMin}x).`
          });
        }
        const rawAmt = baseRate * mult * uncoveredDays;
        rawTotal += rawAmt;
        breakdown.push({
          dayType: defaultDayType,
          dayTypeLabel: PAYROLL_OVERTIME_DAY_TYPE_LABELS[defaultDayType],
          days: uncoveredDays,
          multiplier: mult,
          legalMinMultiplier: legalMin,
          daySalaryBase: baseRate,
          rawAmountVnd: rawAmt,
          amountVnd: Math.round(rawAmt),
          source: 'defaultDayType'
        });
      } else {
        pushUniqueCode(missingDayTypes, 'UNSPECIFIED_REMAINDER');
      }
    }

    if (missingDayTypes.length > 0) {
      return {
        overtimeDays: totalOtDays,
        overtimePayVnd: null,
        rawOvertimePayVnd: null,
        status: 'MISSING_OT_RULE',
        warnings,
        breakdown,
        missingDayTypes
      };
    }

    return {
      overtimeDays: totalOtDays,
      overtimePayVnd: Math.round(rawTotal),
      rawOvertimePayVnd: rawTotal,
      status: 'OK',
      warnings,
      breakdown,
      missingDayTypes: []
    };
  }

  // Aggregate overtimeDays > 0 with NO overtimeByDayType breakdown
  if (!defaultDayType || !PAYROLL_OVERTIME_DAY_TYPES.includes(defaultDayType) || !(rates[defaultDayType] > 0)) {
    return {
      overtimeDays: totalOtDays,
      overtimePayVnd: null,
      rawOvertimePayVnd: null,
      status: 'MISSING_OT_RULE',
      warnings,
      breakdown,
      missingDayTypes: [defaultDayType || 'UNSPECIFIED']
    };
  }

  const mult = rates[defaultDayType];
  const legalMin = PAYROLL_LEGAL_MIN_OT_MULTIPLIERS[defaultDayType];
  if (mult < legalMin) {
    warnings.push({
      code: 'BELOW_LEGAL_MIN_OT_RATE',
      dayType: defaultDayType,
      configuredMultiplier: mult,
      legalMinMultiplier: legalMin,
      message: `Hệ số làm thêm "${PAYROLL_OVERTIME_DAY_TYPE_LABELS[defaultDayType]}" (${mult}x) thấp hơn mức tối thiểu luật định (${legalMin}x).`
    });
  }
  const rawTotal = baseRate * mult * totalOtDays;
  breakdown.push({
    dayType: defaultDayType,
    dayTypeLabel: PAYROLL_OVERTIME_DAY_TYPE_LABELS[defaultDayType],
    days: totalOtDays,
    multiplier: mult,
    legalMinMultiplier: legalMin,
    daySalaryBase: baseRate,
    rawAmountVnd: rawTotal,
    amountVnd: Math.round(rawTotal),
    source: 'defaultDayType'
  });

  return {
    overtimeDays: totalOtDays,
    overtimePayVnd: Math.round(rawTotal),
    rawOvertimePayVnd: rawTotal,
    status: 'OK',
    warnings,
    breakdown,
    missingDayTypes: []
  };
}

function resolveSegmentPaidDaysSplit(effectiveSegments, totalPaidDays, attendanceSnap, monthlyInput) {
  const n = effectiveSegments.length;
  // 1. Explicit segmentDaysByIndex (array or map by id)
  const explicit = monthlyInput?.segmentDaysByIndex;
  if (Array.isArray(explicit) && explicit.length === n) {
    const vals = explicit.map((v) => readNullableFiniteNumber(v));
    if (vals.every((v) => v !== null && v >= 0)) {
      return { days: vals, method: 'explicit_index' };
    }
  } else if (explicit && typeof explicit === 'object' && !Array.isArray(explicit)) {
    const vals = effectiveSegments.map((seg, idx) => {
      if (seg.id in explicit) return readNullableFiniteNumber(explicit[seg.id]);
      if (String(idx) in explicit) return readNullableFiniteNumber(explicit[String(idx)]);
      return null;
    });
    if (vals.every((v) => v !== null && v >= 0)) {
      return { days: vals, method: 'explicit_id' };
    }
  }

  // 2. Daily attendance snapshot attribution
  const daysSnap = attendanceSnap?.daysSnapshot || attendanceSnap?.days;
  if (daysSnap && typeof daysSnap === 'object' && !Array.isArray(daysSnap)) {
    const keys = Object.keys(daysSnap);
    if (keys.length > 0) {
      const counts = new Array(n).fill(0);
      let snapTotal = 0;
      for (const dateIso of keys) {
        if (!isValidIsoDate(dateIso)) continue;
        const cell = daysSnap[dateIso];
        const code = String(typeof cell === 'object' ? (cell?.code ?? '') : cell).trim().toUpperCase().replace(/\s+/g, '');
        const credit = code in ATTENDANCE_PAID_CREDIT_BY_CODE ? ATTENDANCE_PAID_CREDIT_BY_CODE[code] : 0;
        if (!(credit > 0)) continue;
        const idx = effectiveSegments.findIndex((s) => dateIso >= s.clippedFrom && dateIso <= s.clippedTo);
        if (idx >= 0) {
          counts[idx] += credit;
          snapTotal += credit;
        }
      }
      if (snapTotal > 0 && Math.abs(snapTotal - totalPaidDays) <= 1e-6) {
        return { days: counts, method: 'attendance_days_snapshot' };
      }
    }
  }

  // 3. Proportional split by calendar window days
  const totalWindowDays = effectiveSegments.reduce((acc, s) => acc + (s.windowDays || 0), 0);
  if (totalWindowDays > 0) {
    return {
      days: effectiveSegments.map((s) => (totalPaidDays * (s.windowDays || 0)) / totalWindowDays),
      method: 'proportional_window_days'
    };
  }
  return {
    days: effectiveSegments.map(() => totalPaidDays / n),
    method: 'equal_split'
  };
}

function resolveInsuranceForLine({ ruleDoc, insuranceEntry }) {
  const participatesInsurance = (insuranceEntry && typeof insuranceEntry.participatesInsurance === 'boolean')
    ? insuranceEntry.participatesInsurance
    : (ruleDoc ? ruleDoc.participatesInsurance !== false : true);
  const employerPaysEmployeeShare = Boolean(
    (insuranceEntry && typeof insuranceEntry.employerPaysEmployeeShare === 'boolean')
      ? insuranceEntry.employerPaysEmployeeShare
      : ruleDoc?.employerPaysEmployeeShare === true
  );

  if (!participatesInsurance) {
    return {
      participatesInsurance: false,
      employerPaysEmployeeShare,
      insuranceStatus: 'NOT_PARTICIPATING',
      employeeInsuranceRawVnd: 0,
      employeeInsuranceK: 0,
      employerInsuranceVnd: 0,
      insuranceAdjustmentVnd: 0,
      employerAdjustmentVnd: 0,
      companyInsuranceExpenseVnd: 0,
      agencyInsurancePayableVnd: 0
    };
  }

  const empRaw = readNullableManualVnd(insuranceEntry?.employeeAmountVnd);
  const emprRaw = readNullableManualVnd(insuranceEntry?.employerAmountVnd);
  const adjRaw = readNullableManualVnd(insuranceEntry?.adjustmentAmountVnd) ?? 0;
  const emprAdjRaw = readNullableManualVnd(insuranceEntry?.employerAdjustmentVnd) ?? 0;

  if (empRaw === null || emprRaw === null) {
    return {
      participatesInsurance: true,
      employerPaysEmployeeShare,
      insuranceStatus: 'UNENTERED',
      employeeInsuranceRawVnd: empRaw,
      employeeInsuranceK: null,
      employerInsuranceVnd: emprRaw,
      insuranceAdjustmentVnd: adjRaw,
      employerAdjustmentVnd: emprAdjRaw,
      companyInsuranceExpenseVnd: null,
      agencyInsurancePayableVnd: null
    };
  }

  const employeeInsuranceK = employerPaysEmployeeShare ? 0 : empRaw;
  const companyInsuranceExpenseVnd = emprRaw + (employerPaysEmployeeShare ? empRaw : 0) + emprAdjRaw;
  const agencyInsurancePayableVnd = emprRaw + empRaw + adjRaw;

  return {
    participatesInsurance: true,
    employerPaysEmployeeShare,
    insuranceStatus: 'ENTERED',
    employeeInsuranceRawVnd: empRaw,
    employeeInsuranceK,
    employerInsuranceVnd: emprRaw,
    insuranceAdjustmentVnd: adjRaw,
    employerAdjustmentVnd: emprAdjRaw,
    companyInsuranceExpenseVnd,
    agencyInsurancePayableVnd
  };
}

function resolveDeductionsForLine({ ruleDoc, monthlyInput }) {
  const pitTaxVnd = readNullableManualVnd(monthlyInput?.pitTaxVnd) ?? 0;
  const otherExtraDeductionsVnd = readNullableManualVnd(monthlyInput?.otherExtraDeductionsVnd) ?? 0;
  const fixedDeductionsVnd = readNullableManualVnd(ruleDoc?.fixedDeductionsVnd) ?? 0;
  let monthlyDeductionsVnd = readNullableManualVnd(monthlyInput?.monthlyDeductionsVnd) ?? 0;
  const monthlyDeductions = [];
  if (Array.isArray(monthlyInput?.monthlyDeductions)) {
    let arrSum = 0;
    for (const item of monthlyInput.monthlyDeductions) {
      if (!item || typeof item !== 'object') continue;
      const amt = readNullableManualVnd(item.amountVnd ?? item.amount) ?? 0;
      arrSum += amt;
      monthlyDeductions.push({
        id: cleanDocSegment(item.id || '', 48),
        name: cleanText(item.name || item.label || 'Khấu trừ tháng', 120),
        amountVnd: amt,
        reason: cleanText(item.reason || item.note || '', 240)
      });
    }
    monthlyDeductionsVnd += arrSum;
  }
  const otherDeductionsL = Math.round(pitTaxVnd + otherExtraDeductionsVnd + fixedDeductionsVnd + monthlyDeductionsVnd);
  return {
    pitTaxVnd,
    otherExtraDeductionsVnd,
    fixedDeductionsVnd,
    monthlyDeductionsVnd,
    monthlyDeductions,
    otherDeductionsL
  };
}

export function computePayrollLine({
  attendanceSnap = null,
  staffProfile = null,
  ruleDoc = null,
  insuranceEntry = null,
  monthlyInput = null,
  ym = '',
  dutySchedule = null
} = {}) {
  const warnings = [];
  const blockers = [];

  const staffId = cleanDocSegment(
    String(attendanceSnap?.staffId || staffProfile?.staffId || ruleDoc?.staffId || '').trim().toUpperCase(),
    32
  );
  const name = cleanText(attendanceSnap?.name || staffProfile?.name || ruleDoc?.name || staffId, 120);
  const role = cleanPayrollRoleText(staffProfile, attendanceSnap, ruleDoc);
  const attendanceOffice = String(
    attendanceSnap?.attendanceOffice || staffProfile?.attendanceOffice || ruleDoc?.attendanceOffice || 'NONE'
  ).trim().toUpperCase() || 'NONE';
  const isNoAttendance = isNonAttendancePayrollStaff({ staffId, attendanceOffice });
  const defaultPayType = isNoAttendance ? 'fixed' : 'by_days';

  // Cost center office is independent from attendance office (keeps NV007 & NV009 in HQ).
  const explicitCostUnit = ruleDoc?.costCenterOffice ?? staffProfile?.costCenterOffice ?? attendanceSnap?.costCenterOffice;
  const costCenterOffice = normalizePayrollCostUnit(
    explicitCostUnit !== undefined && explicitCostUnit !== null && String(explicitCostUnit).trim() !== ''
      ? explicitCostUnit
      : attendanceOffice,
    'HQ'
  );
  const costCenterOfficeAscii = normalizePayrollCostUnitKeyAscii(costCenterOffice);

  const effectiveYm = isValidYearMonth(ym)
    ? String(ym).trim()
    : (isValidYearMonth(attendanceSnap?.ym) ? String(attendanceSnap.ym).trim() : '');
  const bounds = getMonthBounds(effectiveYm);

  const paidDaysRaw = readNullableFiniteNumber(
    attendanceSnap?.paidDays ?? attendanceSnap?.paidDaysE ?? monthlyInput?.paidDaysE
  );
  const standardDaysRaw = readNullableFiniteNumber(
    attendanceSnap?.standardDays
    ?? attendanceSnap?.standardDaysF
    ?? ruleDoc?.standardDaysOverride
    ?? (dutySchedule?.standardWorkdaysByOffice ? dutySchedule.standardWorkdaysByOffice[attendanceOffice] : null)
    ?? monthlyInput?.standardDaysF
  );
  const actualWorkDays = readNullableFiniteNumber(attendanceSnap?.actualWorkDays) ?? 0;
  const holidayDays = readNullableFiniteNumber(attendanceSnap?.holidayDays) ?? 0;
  const annualLeaveDays = readNullableFiniteNumber(attendanceSnap?.annualLeaveDays) ?? 0;
  const unpaidLeaveDays = readNullableFiniteNumber(attendanceSnap?.unpaidLeaveDays) ?? 0;
  const overtimeDays = readNullableFiniteNumber(attendanceSnap?.overtimeDays ?? monthlyInput?.overtimeDays) ?? 0;
  const overtimeByDayType = monthlyInput?.overtimeByDayType || attendanceSnap?.overtimeByDayType || null;

  const insurance = resolveInsuranceForLine({ ruleDoc, insuranceEntry });
  const deductions = resolveDeductionsForLine({ ruleDoc, monthlyInput });

  if (insurance.insuranceStatus === 'UNENTERED') {
    pushUniqueCode(blockers, PAYROLL_ERROR_CODES.UNENTERED_INSURANCE);
  }

  const baseNote = cleanText(monthlyInput?.note || ruleDoc?.note || '', 300);
  const isTestSample = Boolean(ruleDoc?.isTestSample || attendanceSnap?.isTestSample || staffProfile?.isTestSample);

  const buildIncompleteResult = (ruleStatus, extra = {}) => ({
    staffId,
    name,
    role,
    attendanceOffice,
    isNoAttendance,
    costCenterOffice,
    costCenterOfficeAscii,
    payType: extra.payType || (ruleDoc?.payType && PAYROLL_TYPES.includes(ruleDoc.payType) ? ruleDoc.payType : defaultPayType),
    payModeCode: isNoAttendance && (extra.payType || (ruleDoc?.payType && PAYROLL_TYPES.includes(ruleDoc.payType) ? ruleDoc.payType : defaultPayType)) === 'fixed'
      ? 'FIXED_MONTHLY'
      : (extra.payType || (ruleDoc?.payType && PAYROLL_TYPES.includes(ruleDoc.payType) ? ruleDoc.payType : defaultPayType)),
    paidDaysE: paidDaysRaw,
    standardDaysF: standardDaysRaw,
    actualWorkDays,
    holidayDays,
    annualLeaveDays,
    unpaidLeaveDays,
    overtimeDays,
    baseSalaryG: extra.baseSalaryG ?? null,
    probationRate: extra.probationRate ?? null,
    timeSalaryH: extra.timeSalaryH ?? null,
    allowancesI: extra.allowancesI ?? null,
    allowanceBreakdown: extra.allowanceBreakdown || [],
    monthlyAdditions: extra.monthlyAdditions || [],
    overtimePay: extra.overtimePay ?? null,
    overtimeStatus: extra.overtimeStatus || (overtimeDays > 0 ? 'MISSING_OT_RULE' : 'NOT_APPLICABLE'),
    overtimeBreakdown: extra.overtimeBreakdown || [],
    grossSalaryJ: null,
    ...insurance,
    ...deductions,
    netPayM: null,
    isNetPayOverridden: false,
    totalCompanyCostVnd: null,
    segmentBreakdown: extra.segmentBreakdown || [],
    ruleStatus,
    blockers,
    warnings,
    notes: baseNote,
    isTestSample
  });

  if (!ruleDoc || ruleDoc.active === false) {
    pushUniqueCode(blockers, PAYROLL_ERROR_CODES.MISSING_RULE);
    return buildIncompleteResult('MISSING_RULE');
  }

  const hasExplicitSegments = (Array.isArray(ruleDoc.segments) && ruleDoc.segments.length > 0)
    || (Array.isArray(ruleDoc.versions) && ruleDoc.versions.length > 0);
  if (hasExplicitSegments) {
    const rawSegs = Array.isArray(ruleDoc.segments) && ruleDoc.segments.length > 0 ? ruleDoc.segments : ruleDoc.versions;
    const segValidation = validateRuleSegments(rawSegs, bounds?.ym || null);
    if (!segValidation.ok) {
      pushUniqueCode(blockers, PAYROLL_ERROR_CODES.INVALID_SEGMENTS);
      for (const err of segValidation.errors) {
        pushUniqueCode(blockers, err.code);
      }
      return buildIncompleteResult('INVALID_SEGMENTS');
    }
  }

  const effectiveSegments = bounds
    ? resolveEffectiveSegmentsForYm(ruleDoc, bounds.ym)
    : resolveEffectiveSegmentsForYm({ ...ruleDoc, segments: undefined, versions: undefined, effectiveFrom: '', effectiveTo: '' }, '2027-01');

  if (effectiveSegments.length === 0) {
    pushUniqueCode(blockers, PAYROLL_ERROR_CODES.MISSING_RULE);
    warnings.push({ code: 'NO_EFFECTIVE_SEGMENT_FOR_YM', ym: bounds?.ym || effectiveYm });
    return buildIncompleteResult('MISSING_RULE');
  }

  const lastSeg = effectiveSegments[effectiveSegments.length - 1];
  const payType = PAYROLL_TYPES.includes(lastSeg.payType)
    ? lastSeg.payType
    : (PAYROLL_TYPES.includes(ruleDoc.payType) ? ruleDoc.payType : defaultPayType);
  const payModeCode = isNoAttendance && payType === 'fixed' ? 'FIXED_MONTHLY' : payType;
  const baseSalaryG = lastSeg.baseSalaryVnd;
  const probationRate = lastSeg.probationRate ?? 1;

  if (payType !== 'custom' && (baseSalaryG === null || !(baseSalaryG > 0))) {
    pushUniqueCode(blockers, PAYROLL_ERROR_CODES.MISSING_RULE);
    return buildIncompleteResult('MISSING_RULE', { payType, baseSalaryG, probationRate });
  }

  // Resolve standard days F (2B: never force F > 0 for fixed / NONE)
  const effectiveStdDays = readNullableFiniteNumber(lastSeg.standardDaysOverride ?? standardDaysRaw);
  const paidDaysE = paidDaysRaw;
  const standardDaysF = effectiveStdDays;

  let rawTimeSalaryH = 0;
  let daySalaryBase = readNullableFiniteNumber(ruleDoc.overtimeDaySalaryBase ?? monthlyInput?.overtimeDaySalaryBase);
  const segmentBreakdown = [];

  if (payType === 'by_days') {
    if (!(standardDaysF > 0)) {
      pushUniqueCode(blockers, 'INVALID_STANDARD_DAYS');
      pushUniqueCode(blockers, PAYROLL_ERROR_CODES.MISSING_RULE);
      return buildIncompleteResult('MISSING_RULE', { payType, baseSalaryG, probationRate });
    }
    const effectivePaidDays = paidDaysE ?? 0;
    // Q5=A: Still compute G / F * E when E > F and emit warning OVER_STANDARD_DAYS
    if (effectivePaidDays > standardDaysF) {
      warnings.push({
        code: 'OVER_STANDARD_DAYS',
        paidDaysE: effectivePaidDays,
        standardDaysF,
        message: `Số công hưởng lương (${effectivePaidDays}) vượt công chuẩn (${standardDaysF}). Vẫn tính theo công thức G / F * E.`
      });
    }

    if (effectiveSegments.length >= 2) {
      // 11A: Mid-month split ALWAYS divides by fullMonthStdDays, sums unrounded parts
      const split = resolveSegmentPaidDaysSplit(effectiveSegments, effectivePaidDays, attendanceSnap, monthlyInput);
      for (let i = 0; i < effectiveSegments.length; i++) {
        const seg = effectiveSegments[i];
        const segPaidDays = split.days[i];
        const segRate = seg.probationRate ?? 1;
        const segRawAmt = (seg.baseSalaryVnd * segRate / standardDaysF) * segPaidDays;
        rawTimeSalaryH += segRawAmt;
        segmentBreakdown.push({
          id: seg.id,
          effectiveFrom: seg.clippedFrom,
          effectiveTo: seg.clippedTo,
          baseSalaryVnd: seg.baseSalaryVnd,
          probationRate: segRate,
          fullMonthStdDays: standardDaysF,
          segmentPaidDays: segPaidDays,
          splitMethod: split.method,
          rawAmountVnd: segRawAmt,
          amountVnd: Math.round(segRawAmt)
        });
      }
    } else {
      const seg = effectiveSegments[0];
      const segRate = seg.probationRate ?? 1;
      rawTimeSalaryH = (seg.baseSalaryVnd * segRate / standardDaysF) * effectivePaidDays;
      segmentBreakdown.push({
        id: seg.id,
        effectiveFrom: seg.clippedFrom,
        effectiveTo: seg.clippedTo,
        baseSalaryVnd: seg.baseSalaryVnd,
        probationRate: segRate,
        fullMonthStdDays: standardDaysF,
        segmentPaidDays: effectivePaidDays,
        splitMethod: 'single_segment',
        rawAmountVnd: rawTimeSalaryH,
        amountVnd: Math.round(rawTimeSalaryH)
      });
    }

    if (daySalaryBase === null || daySalaryBase <= 0) {
      daySalaryBase = (lastSeg.baseSalaryVnd * (lastSeg.probationRate ?? 1)) / standardDaysF;
    }
  } else if (payType === 'fixed') {
    // 2B: Fixed / CG === NONE never forces F > 0 or fabricates attendance days
    const overrideTime = readNullableFiniteNumber(monthlyInput?.timeSalaryOverride);
    if (overrideTime !== null) {
      rawTimeSalaryH = overrideTime;
    } else if (effectiveSegments.length >= 2 && bounds) {
      for (const seg of effectiveSegments) {
        const segRate = seg.probationRate ?? 1;
        const segRawAmt = (seg.baseSalaryVnd * segRate * seg.windowDays) / bounds.daysInMonth;
        rawTimeSalaryH += segRawAmt;
        segmentBreakdown.push({
          id: seg.id,
          effectiveFrom: seg.clippedFrom,
          effectiveTo: seg.clippedTo,
          baseSalaryVnd: seg.baseSalaryVnd,
          probationRate: segRate,
          windowDays: seg.windowDays,
          daysInMonth: bounds.daysInMonth,
          splitMethod: 'fixed_calendar_days',
          rawAmountVnd: segRawAmt,
          amountVnd: Math.round(segRawAmt)
        });
      }
    } else {
      const seg = effectiveSegments[0];
      const segRate = seg.probationRate ?? 1;
      rawTimeSalaryH = seg.baseSalaryVnd * segRate;
    }
    if ((daySalaryBase === null || daySalaryBase <= 0) && standardDaysF > 0) {
      daySalaryBase = (lastSeg.baseSalaryVnd * (lastSeg.probationRate ?? 1)) / standardDaysF;
    }
  } else {
    // custom
    const overrideTime = readNullableFiniteNumber(monthlyInput?.timeSalaryOverride);
    rawTimeSalaryH = overrideTime !== null
      ? overrideTime
      : ((lastSeg.baseSalaryVnd ?? 0) * (lastSeg.probationRate ?? 1));
    if ((daySalaryBase === null || daySalaryBase <= 0) && standardDaysF > 0 && rawTimeSalaryH > 0) {
      daySalaryBase = rawTimeSalaryH / standardDaysF;
    }
  }

  // Allowances I (5A + 10A)
  let rawAllowancesI = 0;
  const allowanceBreakdown = [];
  const normalizedAllowances = normalizeAllowances(ruleDoc.allowances);
  for (const a of normalizedAllowances) {
    if (a.amountVnd === null || a.amountVnd === 0) continue;
    if (bounds) {
      if (a.effectiveFrom && isValidIsoDate(a.effectiveFrom) && a.effectiveFrom > bounds.monthEnd) continue;
      if (a.effectiveTo && isValidIsoDate(a.effectiveTo) && a.effectiveTo < bounds.monthStart) continue;
    }
    let rawAmt = 0;
    if (a.mode === 'pro_rated') {
      if (standardDaysF > 0) {
        rawAmt = a.amountVnd * ((paidDaysE ?? 0) / standardDaysF);
      } else {
        warnings.push({
          code: 'PRORATED_ALLOWANCE_MISSING_STD_DAYS',
          allowanceId: a.id,
          name: a.name,
          message: `Phụ cấp theo công "${a.name}" thiếu công chuẩn F.`
        });
        rawAmt = 0;
      }
    } else {
      rawAmt = a.amountVnd;
    }
    rawAllowancesI += rawAmt;
    allowanceBreakdown.push({
      id: a.id,
      name: a.name,
      mode: a.mode,
      configuredAmountVnd: a.amountVnd,
      rawAmountVnd: rawAmt,
      amountVnd: Math.round(rawAmt),
      reason: a.reason
    });
  }

  // Monthly additions (strictly excluding commissions/marketing)
  const monthlyAdditions = [];
  const scalarAdd = readNullableFiniteNumber(monthlyInput?.monthlyAdditionsVnd);
  if (scalarAdd !== null && scalarAdd !== 0) {
    rawAllowancesI += scalarAdd;
    monthlyAdditions.push({ id: 'manual_add', name: 'Thưởng / phụ cấp tháng', amountVnd: Math.round(scalarAdd), reason: '' });
  }
  if (Array.isArray(monthlyInput?.monthlyAdditions)) {
    for (const item of monthlyInput.monthlyAdditions) {
      if (!item || typeof item !== 'object') continue;
      if (isExcludedAdditionCategory(item)) {
        warnings.push({
          code: 'EXCLUDED_COMMISSION_OR_MKT_ADDITION',
          itemName: cleanText(item.name || item.label || '', 120),
          category: cleanText(item.category || item.kind || '', 64),
          message: 'Đã loại khoản hoa hồng / marketing khỏi bảng lương.'
        });
        continue;
      }
      const amt = readNullableFiniteNumber(item.amountVnd ?? item.amount);
      if (amt === null || amt === 0) continue;
      rawAllowancesI += amt;
      monthlyAdditions.push({
        id: cleanDocSegment(item.id || '', 48),
        name: cleanText(item.name || item.label || 'Bổ sung tháng', 120),
        amountVnd: Math.round(amt),
        reason: cleanText(item.reason || item.note || '', 240)
      });
    }
  }

  // Overtime (4A) - separate field, NOT merged into E, F, or I
  const otResult = computeOvertimePayForLine({
    overtimeDays,
    overtimeByDayType,
    daySalaryBase,
    rule: ruleDoc
  });
  warnings.push(...otResult.warnings);

  if (otResult.status === 'MISSING_OT_RULE') {
    pushUniqueCode(blockers, PAYROLL_ERROR_CODES.MISSING_OT_RULE);
    return buildIncompleteResult('MISSING_OT_RULE', {
      payType,
      baseSalaryG,
      probationRate,
      timeSalaryH: Math.round(rawTimeSalaryH),
      allowancesI: Math.round(rawAllowancesI),
      allowanceBreakdown,
      monthlyAdditions,
      overtimePay: null,
      overtimeStatus: 'MISSING_OT_RULE',
      overtimeBreakdown: otResult.breakdown,
      segmentBreakdown
    });
  }

  const rawOvertimePay = otResult.rawOvertimePayVnd ?? 0;
  const rawGrossSalaryJ = rawTimeSalaryH + rawAllowancesI + rawOvertimePay;
  const grossSalaryJ = Math.round(rawGrossSalaryJ);
  const timeSalaryH = Math.round(rawTimeSalaryH);
  const allowancesI = Math.round(rawAllowancesI);
  const overtimePay = Math.round(rawOvertimePay);

  // Do not mask missing insurance as 0d net pay
  if (insurance.insuranceStatus === 'UNENTERED') {
    return {
      staffId,
      name,
      role,
      attendanceOffice,
      isNoAttendance,
      costCenterOffice,
      costCenterOfficeAscii,
      payType,
      payModeCode,
      paidDaysE,
      standardDaysF,
      actualWorkDays,
      holidayDays,
      annualLeaveDays,
      unpaidLeaveDays,
      overtimeDays,
      baseSalaryG,
      probationRate,
      timeSalaryH,
      allowancesI,
      allowanceBreakdown,
      monthlyAdditions,
      overtimePay,
      overtimeStatus: otResult.status,
      overtimeBreakdown: otResult.breakdown,
      grossSalaryJ,
      ...insurance,
      ...deductions,
      netPayM: null,
      isNetPayOverridden: false,
      totalCompanyCostVnd: null,
      segmentBreakdown,
      ruleStatus: 'READY',
      blockers,
      warnings,
      notes: baseNote,
      isTestSample
    };
  }

  const rawNetPayM = rawGrossSalaryJ - (insurance.employeeInsuranceK || 0) - deductions.otherDeductionsL;
  let netPayM = Math.round(rawNetPayM);
  let isNetPayOverridden = false;
  if (payType === 'fixed' || payType === 'custom') {
    const netOverride = readNullableManualVnd(
      monthlyInput?.netPayOverride ?? monthlyInput?.fixedNetPayOverride
    );
    if (netOverride !== null) {
      netPayM = netOverride;
      isNetPayOverridden = true;
    }
  }

  // Zero double-counting employeeInsuranceK!
  const totalCompanyCostVnd = Math.round(rawGrossSalaryJ + (insurance.companyInsuranceExpenseVnd || 0));

  return {
    staffId,
    name,
    role,
    attendanceOffice,
    isNoAttendance,
    costCenterOffice,
    costCenterOfficeAscii,
    payType,
    payModeCode,
    paidDaysE,
    standardDaysF,
    actualWorkDays,
    holidayDays,
    annualLeaveDays,
    unpaidLeaveDays,
    overtimeDays,
    baseSalaryG,
    probationRate,
    timeSalaryH,
    allowancesI,
    allowanceBreakdown,
    monthlyAdditions,
    overtimePay,
    overtimeStatus: otResult.status,
    overtimeBreakdown: otResult.breakdown,
    grossSalaryJ,
    ...insurance,
    ...deductions,
    netPayM,
    isNetPayOverridden,
    totalCompanyCostVnd,
    segmentBreakdown,
    ruleStatus: 'READY',
    blockers,
    warnings,
    notes: baseNote,
    isTestSample
  };
}

function createEmptyCostUnitTotals() {
  return {
    staffCount: 0,
    timeSalaryVnd: 0,
    allowancesVnd: 0,
    overtimePayVnd: 0,
    grossSalaryVnd: 0,
    employeeInsuranceVnd: 0,
    employerInsuranceVnd: 0,
    companyInsuranceExpenseVnd: 0,
    agencyInsurancePayableVnd: 0,
    pitTaxVnd: 0,
    otherDeductionsVnd: 0,
    netPayVnd: 0,
    totalCompanyCostVnd: 0
  };
}

function addLineToTotals(bucket, line) {
  bucket.staffCount += 1;
  bucket.timeSalaryVnd += Number.isFinite(line.timeSalaryH) ? line.timeSalaryH : 0;
  bucket.allowancesVnd += Number.isFinite(line.allowancesI) ? line.allowancesI : 0;
  bucket.overtimePayVnd += Number.isFinite(line.overtimePay) ? line.overtimePay : 0;
  bucket.grossSalaryVnd += Number.isFinite(line.grossSalaryJ) ? line.grossSalaryJ : 0;
  bucket.employeeInsuranceVnd += Number.isFinite(line.employeeInsuranceK) ? line.employeeInsuranceK : 0;
  bucket.employerInsuranceVnd += Number.isFinite(line.employerInsuranceVnd) ? line.employerInsuranceVnd : 0;
  bucket.companyInsuranceExpenseVnd += Number.isFinite(line.companyInsuranceExpenseVnd) ? line.companyInsuranceExpenseVnd : 0;
  bucket.agencyInsurancePayableVnd += Number.isFinite(line.agencyInsurancePayableVnd) ? line.agencyInsurancePayableVnd : 0;
  bucket.pitTaxVnd += Number.isFinite(line.pitTaxVnd) ? line.pitTaxVnd : 0;
  bucket.otherDeductionsVnd += Number.isFinite(line.otherDeductionsL) ? line.otherDeductionsL : 0;
  bucket.netPayVnd += Number.isFinite(line.netPayM) ? line.netPayM : 0;
  bucket.totalCompanyCostVnd += Number.isFinite(line.totalCompanyCostVnd) ? line.totalCompanyCostVnd : 0;
}

function sumVerifiedObligationPayments(obligations) {
  let verifiedPaidSalaryVnd = 0;
  let verifiedPaidInsuranceVnd = 0;
  let verifiedPaidPitVnd = 0;
  for (const ob of Array.isArray(obligations) ? obligations : []) {
    if (!ob || typeof ob !== 'object') continue;
    const typ = String(ob.obligationType || '').toLowerCase();
    const payments = Array.isArray(ob.payments) ? ob.payments : [];
    let obPaid = 0;
    for (const p of payments) {
      if (!p || typeof p !== 'object') continue;
      if (!String(p.bankTxId || '').trim()) continue;
      const amt = readNullableManualVnd(p.amountVnd);
      if (amt !== null && amt > 0) obPaid += amt;
    }
    if (typ === PAYROLL_OBLIGATION_TYPES.SALARY) verifiedPaidSalaryVnd += obPaid;
    else if (typ === PAYROLL_OBLIGATION_TYPES.INSURANCE) verifiedPaidInsuranceVnd += obPaid;
    else if (typ === PAYROLL_OBLIGATION_TYPES.PIT_TAX) verifiedPaidPitVnd += obPaid;
  }
  return { verifiedPaidSalaryVnd, verifiedPaidInsuranceVnd, verifiedPaidPitVnd };
}

export function computePayrollRunSummary(lines = [], obligations = []) {
  const list = Array.isArray(lines) ? lines : [];
  const byCostUnit = {
    VPPT: createEmptyCostUnitTotals(),
    'VPĐN': createEmptyCostUnitTotals(),
    VPHN: createEmptyCostUnitTotals(),
    HQ: createEmptyCostUnitTotals(),
    TOTAL: createEmptyCostUnitTotals()
  };

  let missingRuleCount = 0;
  let invalidSegmentsCount = 0;
  let missingOtRuleCount = 0;
  let unenteredInsuranceCount = 0;
  let overStandardDaysCount = 0;
  let incompleteMoneyCount = 0;

  for (const line of list) {
    if (!line || typeof line !== 'object') continue;
    const unit = normalizePayrollCostUnit(line.costCenterOffice, 'HQ');
    addLineToTotals(byCostUnit[unit], line);
    addLineToTotals(byCostUnit.TOTAL, line);

    if (line.ruleStatus === 'MISSING_RULE') missingRuleCount += 1;
    if (line.ruleStatus === 'INVALID_SEGMENTS') invalidSegmentsCount += 1;
    if (line.ruleStatus === 'MISSING_OT_RULE' || line.overtimeStatus === 'MISSING_OT_RULE') missingOtRuleCount += 1;
    if (line.insuranceStatus === 'UNENTERED') unenteredInsuranceCount += 1;
    if (Array.isArray(line.warnings) && line.warnings.some((w) => w && w.code === 'OVER_STANDARD_DAYS')) {
      overStandardDaysCount += 1;
    }
    if (!Number.isFinite(line.grossSalaryJ) || !Number.isFinite(line.netPayM)) {
      incompleteMoneyCount += 1;
    }
  }

  const paid = sumVerifiedObligationPayments(obligations);
  const totals = {
    ...byCostUnit.TOTAL,
    ...paid
  };

  const hasIncompleteRules = (
    missingRuleCount > 0
    || invalidSegmentsCount > 0
    || missingOtRuleCount > 0
  );
  const hasUnenteredInsurance = unenteredInsuranceCount > 0;
  const isSummaryComplete = (
    list.length > 0
    && !hasIncompleteRules
    && !hasUnenteredInsurance
    && incompleteMoneyCount === 0
  );

  const canClose = isSummaryComplete;

  const grossIncomplete = list.length === 0 || hasIncompleteRules || incompleteMoneyCount > 0;
  const insIncomplete = list.length === 0 || hasUnenteredInsurance;
  const netIncomplete = grossIncomplete || insIncomplete;

  const displayTotals = {
    grossSalaryVnd: grossIncomplete ? null : totals.grossSalaryVnd,
    employeeInsuranceVnd: insIncomplete ? null : totals.employeeInsuranceVnd,
    employerInsuranceVnd: insIncomplete ? null : totals.employerInsuranceVnd,
    companyInsuranceExpenseVnd: insIncomplete ? null : totals.companyInsuranceExpenseVnd,
    agencyInsurancePayableVnd: insIncomplete ? null : totals.agencyInsurancePayableVnd,
    netPayVnd: netIncomplete ? null : totals.netPayVnd,
    totalCompanyCostVnd: netIncomplete ? null : totals.totalCompanyCostVnd,
    verifiedPaidSalaryVnd: totals.verifiedPaidSalaryVnd,
    verifiedPaidInsuranceVnd: totals.verifiedPaidInsuranceVnd,
    verifiedPaidPitVnd: totals.verifiedPaidPitVnd
  };

  // IMG_46 exact 5 reconciliation summary rows (preserve numeric amountVnd for backward compat + displayAmountVnd/isIncomplete)
  const reconciliationRows = [
    {
      key: 'gross_salary',
      label: 'Lương trước khấu trừ',
      amountVnd: totals.grossSalaryVnd,
      displayAmountVnd: displayTotals.grossSalaryVnd,
      isIncomplete: grossIncomplete,
      note: 'Tổng cột J (Lương theo công / cố định + phụ cấp + làm thêm)'
    },
    {
      key: 'company_insurance',
      label: 'BH doanh nghiệp chịu',
      amountVnd: totals.companyInsuranceExpenseVnd,
      displayAmountVnd: displayTotals.companyInsuranceExpenseVnd,
      isIncomplete: insIncomplete,
      note: 'BH doanh nghiệp đóng (+ phần NLĐ nếu công ty trả thay)'
    },
    {
      key: 'net_pay',
      label: 'Tiền lương thực lĩnh',
      amountVnd: totals.netPayVnd,
      displayAmountVnd: displayTotals.netPayVnd,
      isIncomplete: netIncomplete,
      note: 'Tổng cột M (J - BH NLĐ - trừ khác)'
    },
    {
      key: 'agency_insurance',
      label: 'BH phải nộp (DN + NLĐ)',
      amountVnd: totals.agencyInsurancePayableVnd,
      displayAmountVnd: displayTotals.agencyInsurancePayableVnd,
      isIncomplete: insIncomplete,
      note: 'Tổng phải nộp cơ quan BHXH (DN + NLĐ + điều chỉnh)'
    },
    {
      key: 'total_company_cost',
      label: 'Tổng chi phí lương + BH DN',
      amountVnd: totals.totalCompanyCostVnd,
      displayAmountVnd: displayTotals.totalCompanyCostVnd,
      isIncomplete: netIncomplete,
      note: 'J + BH DN chịu (không tính trùng BH NLĐ)'
    }
  ];

  return {
    totalLines: list.length,
    totals,
    displayTotals,
    byCostUnit,
    missingRuleCount,
    invalidSegmentsCount,
    missingOtRuleCount,
    unenteredInsuranceCount,
    incompleteMoneyCount,
    overStandardDaysCount,
    hasIncompleteRules,
    hasUnenteredInsurance,
    isSummaryComplete,
    canClose,
    reconciliationRows
  };
}

/* ============================================================================
 * 4. OBLIGATIONS & LINKED DNC PROPOSALS (NO VIRTUAL "DA CHI")
 * ============================================================================ */

export function buildPayrollObligationsFromClosedRun({
  closedRun,
  actor = null,
  nowIso = new Date().toISOString()
} = {}) {
  if (!closedRun || typeof closedRun !== 'object') {
    throw new Error('INVALID_CLOSED_PAYROLL_RUN');
  }
  if (closedRun.status !== PAYROLL_RUN_STATUSES.CLOSED) {
    const err = new Error('PAYROLL_RUN_MUST_BE_CLOSED');
    err.code = 'PAYROLL_NOT_CLOSED';
    throw err;
  }
  const ym = String(closedRun.ym || '').trim();
  if (!isValidYearMonth(ym)) {
    throw new Error('INVALID_CLOSED_PAYROLL_RUN_YM');
  }
  const dataEnv = normalizeDataEnv(closedRun.dataEnv);
  const payrollVersion = normalizePositiveVersion(closedRun.payrollVersion);
  const payrollRunId = closedRun.docId || buildPayrollRunDocId(dataEnv, ym);
  const lines = Array.isArray(closedRun.lines) ? closedRun.lines : [];
  const isTestSample = Boolean(closedRun.isTestSample);

  const createdByEmail = String(actor?.email || closedRun.closedByEmail || '').trim().toLowerCase();
  const createdByName = cleanText(actor?.name || closedRun.closedByName || createdByEmail, 120);
  const createdByStaffId = cleanDocSegment(String(actor?.staffId || closedRun.closedByStaffId || '').trim().toUpperCase(), 32);

  const obligations = [];
  const dncProposals = [];

  let agencyInsuranceTotal = 0;
  let pitTaxTotal = 0;
  const insBreakdownByUnit = { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0 };
  const pitBreakdownByUnit = { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0 };

  const pushObligationAndProposal = ({
    entityKey,
    obligationType,
    sourceType,
    title,
    staffId,
    staffName,
    costCenterOffice,
    amountVnd,
    costBreakdownByUnit = null
  }) => {
    const roundedAmount = Math.round(amountVnd);
    if (!(roundedAmount > 0)) return;
    const obligationKey = `${ym}__v${payrollVersion}__${entityKey}__${obligationType}`;
    const obligationId = buildPayrollObligationDocId(dataEnv, ym, payrollVersion, entityKey, obligationType);
    const proposalDocId = `${dataEnv}__dnc__${obligationKey}`;

    obligations.push({
      docId: obligationId,
      obligationId,
      obligationKey,
      dataEnv,
      ym,
      payrollRunId,
      payrollVersion,
      entityKey,
      obligationType,
      sourceType,
      staffId,
      staffName,
      costCenterOffice,
      costCenterOfficeAscii: normalizePayrollCostUnitKeyAscii(costCenterOffice),
      costBreakdownByUnit,
      amountVnd: roundedAmount,
      verifiedPaidVnd: 0,
      remainingToPayVnd: roundedAmount,
      status: 'UNPAID',
      payments: [],
      proposalDocId,
      title,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdByEmail,
      createdByName,
      createdByStaffId,
      isTestSample
    });

    // Zero virtual "Da chi": payroll close approves directly (0 extra Founder approval step) with actualPaidVnd: 0
    dncProposals.push({
      docId: proposalDocId,
      dataEnv,
      disbursementKind: 'outside_order',
      status: 'approved',
      statusLabel: 'Đã chốt — chờ chi',
      approvalSource: 'lan_anh_payroll_close',
      requiresFounderApproval: false,
      approvedAmountVnd: roundedAmount,
      amountVnd: roundedAmount,
      actualPaidVnd: 0,
      remainingToPayVnd: roundedAmount,
      sourceType,
      payrollRunId,
      payrollVersion,
      ym,
      staffId,
      staffName,
      costCenterOffice,
      costCenterOfficeAscii: normalizePayrollCostUnitKeyAscii(costCenterOffice),
      obligationId,
      obligationKey,
      title,
      description: `${title} - Kỳ lương ${ym} (v${payrollVersion})`,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdByEmail,
      createdByName,
      createdByStaffId,
      isTestSample
    });
  };

  for (const line of lines) {
    if (!line || typeof line !== 'object') continue;
    const sid = cleanDocSegment(String(line.staffId || '').trim().toUpperCase(), 32);
    const sName = cleanText(line.name || sid, 120);
    const unit = normalizePayrollCostUnit(line.costCenterOffice, 'HQ');
    const unitAscii = normalizePayrollCostUnitKeyAscii(unit);

    const net = readNullableManualVnd(line.netPayM);
    if (sid && net !== null && net > 0) {
      pushObligationAndProposal({
        entityKey: sid,
        obligationType: PAYROLL_OBLIGATION_TYPES.SALARY,
        sourceType: 'payroll_salary',
        title: `Chi lương ${sName} (${sid}) - T${ym.slice(5, 7)}/${ym.slice(0, 4)}`,
        staffId: sid,
        staffName: sName,
        costCenterOffice: unit,
        amountVnd: net,
        costBreakdownByUnit: { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0, [unitAscii]: net }
      });
    }

    const insAgency = readNullableManualVnd(line.agencyInsurancePayableVnd);
    if (insAgency !== null && insAgency > 0) {
      agencyInsuranceTotal += insAgency;
      insBreakdownByUnit[unitAscii] += insAgency;
    }

    const pit = readNullableManualVnd(line.pitTaxVnd);
    if (pit !== null && pit > 0) {
      pitTaxTotal += pit;
      pitBreakdownByUnit[unitAscii] += pit;
    }
  }

  if (agencyInsuranceTotal > 0) {
    pushObligationAndProposal({
      entityKey: 'BHXH',
      obligationType: PAYROLL_OBLIGATION_TYPES.INSURANCE,
      sourceType: 'payroll_insurance',
      title: `Nộp bảo hiểm xã hội (DN + NLĐ) - T${ym.slice(5, 7)}/${ym.slice(0, 4)}`,
      staffId: 'BHXH',
      staffName: 'Cơ quan BHXH',
      costCenterOffice: 'HQ',
      amountVnd: agencyInsuranceTotal,
      costBreakdownByUnit: insBreakdownByUnit
    });
  }

  if (pitTaxTotal > 0) {
    pushObligationAndProposal({
      entityKey: 'THUE_TNCN',
      obligationType: PAYROLL_OBLIGATION_TYPES.PIT_TAX,
      sourceType: 'payroll_pit_tax',
      title: `Nộp thuế TNCN - T${ym.slice(5, 7)}/${ym.slice(0, 4)}`,
      staffId: 'THUE_TNCN',
      staffName: 'Cơ quan Thuế',
      costCenterOffice: 'HQ',
      amountVnd: pitTaxTotal,
      costBreakdownByUnit: pitBreakdownByUnit
    });
  }

  return { obligations, dncProposals };
}

/* ============================================================================
 * 5. ACCRUAL COST & CASH OUTFLOW FOR REPORTS (NO DOUBLE-COUNTING)
 * ============================================================================ */

function normalizePeriodRange(periodRange = {}) {
  const pr = periodRange && typeof periodRange === 'object' ? periodRange : {};
  let startDate = pr.startDate && isValidIsoDate(pr.startDate) ? String(pr.startDate).trim() : '';
  let endDate = pr.endDate && isValidIsoDate(pr.endDate) ? String(pr.endDate).trim() : '';
  let startYm = pr.startYm && isValidYearMonth(pr.startYm) ? String(pr.startYm).trim() : '';
  let endYm = pr.endYm && isValidYearMonth(pr.endYm) ? String(pr.endYm).trim() : '';

  if (pr.ym && isValidYearMonth(pr.ym)) {
    startYm = startYm || String(pr.ym).trim();
    endYm = endYm || String(pr.ym).trim();
  }
  if (!startYm && startDate) startYm = startDate.slice(0, 7);
  if (!endYm && endDate) endYm = endDate.slice(0, 7);
  if (!startDate && startYm) {
    const b = getMonthBounds(startYm);
    startDate = b ? b.monthStart : '';
  }
  if (!endDate && endYm) {
    const b = getMonthBounds(endYm);
    endDate = b ? b.monthEnd : '';
  }
  return { startYm, endYm, startDate, endDate };
}

function isYmInRange(ym, startYm, endYm) {
  if (!isValidYearMonth(ym)) return false;
  if (startYm && ym < startYm) return false;
  if (endYm && ym > endYm) return false;
  return true;
}

function isIsoDateInRange(iso, startDate, endDate) {
  if (!isValidIsoDate(iso)) return false;
  if (startDate && iso < startDate) return false;
  if (endDate && iso > endDate) return false;
  return true;
}

function createEmptyAccrualUnitBucket() {
  return {
    grossSalaryVnd: 0,
    companyInsuranceExpenseVnd: 0,
    employeeInsuranceVnd: 0,
    agencyInsurancePayableVnd: 0,
    pitTaxVnd: 0,
    netPayVnd: 0,
    totalCostVnd: 0
  };
}

export function buildPayrollAccrualForReportPeriod({
  payrollRuns = [],
  payrollObligations = [],
  periodRange = {},
  officeFilter = 'ALL'
} = {}) {
  const normRange = normalizePeriodRange(periodRange);
  const rawFilter = String(officeFilter ?? 'ALL').trim();
  const normalizedFilter = (!rawFilter || foldCompactUpper(rawFilter) === 'ALL' || foldCompactUpper(rawFilter) === 'TATCA')
    ? 'ALL'
    : normalizePayrollCostUnitKeyAscii(rawFilter);

  const accrualByCostUnit = {
    VPPT: createEmptyAccrualUnitBucket(),
    VPDN: createEmptyAccrualUnitBucket(),
    VPHN: createEmptyAccrualUnitBucket(),
    HQ: createEmptyAccrualUnitBucket(),
    TOTAL: createEmptyAccrualUnitBucket()
  };

  let closedRunsCount = 0;
  let draftRunsCount = 0;
  const closedRunIds = [];
  const closedRunYms = [];
  const draftRunYms = [];

  for (const run of Array.isArray(payrollRuns) ? payrollRuns : []) {
    if (!run || typeof run !== 'object') continue;
    const runYm = String(run.ym || '').trim();
    if (!isYmInRange(runYm, normRange.startYm, normRange.endYm)) continue;

    if (run.status !== PAYROLL_RUN_STATUSES.CLOSED) {
      draftRunsCount += 1;
      draftRunYms.push(runYm);
      continue;
    }

    closedRunsCount += 1;
    if (run.docId) closedRunIds.push(run.docId);
    closedRunYms.push(runYm);

    for (const line of Array.isArray(run.lines) ? run.lines : []) {
      if (!line || typeof line !== 'object') continue;
      const unitAscii = normalizePayrollCostUnitKeyAscii(line.costCenterOffice || 'HQ');
      const gross = Number.isFinite(line.grossSalaryJ) ? line.grossSalaryJ : 0;
      const companyIns = Number.isFinite(line.companyInsuranceExpenseVnd) ? line.companyInsuranceExpenseVnd : 0;
      const empIns = Number.isFinite(line.employeeInsuranceK) ? line.employeeInsuranceK : 0;
      const agencyIns = Number.isFinite(line.agencyInsurancePayableVnd) ? line.agencyInsurancePayableVnd : 0;
      const pit = Number.isFinite(line.pitTaxVnd) ? line.pitTaxVnd : 0;
      const net = Number.isFinite(line.netPayM) ? line.netPayM : 0;
      // Zero double-counting employeeInsuranceK!
      const cost = gross + companyIns;

      for (const key of [unitAscii, 'TOTAL']) {
        const b = accrualByCostUnit[key];
        b.grossSalaryVnd += gross;
        b.companyInsuranceExpenseVnd += companyIns;
        b.employeeInsuranceVnd += empIns;
        b.agencyInsurancePayableVnd += agencyIns;
        b.pitTaxVnd += pit;
        b.netPayVnd += net;
        b.totalCostVnd += cost;
      }
    }
  }

  const cashOutflowByType = { salary: 0, insurance: 0, pit_tax: 0, total: 0 };
  const cashOutflowByCostUnit = { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0, TOTAL: 0 };
  let unverifiedPaymentsIgnoredCount = 0;
  const linkedVoucherNoSet = new Set();
  const linkedObligationIdSet = new Set();

  for (const ob of Array.isArray(payrollObligations) ? payrollObligations : []) {
    if (!ob || typeof ob !== 'object') continue;
    const obId = String(ob.docId || ob.obligationId || '').trim();
    if (obId) linkedObligationIdSet.add(obId);
    for (const v of [ob.voucherNo, ob.pcVoucherNo]) {
      const vc = String(v || '').trim().toUpperCase();
      if (vc) linkedVoucherNoSet.add(vc);
    }

    const typ = String(ob.obligationType || '').toLowerCase();
    const obUnitAscii = normalizePayrollCostUnitKeyAscii(ob.costCenterOffice || 'HQ');
    const payments = Array.isArray(ob.payments) ? ob.payments : [];

    for (const p of payments) {
      if (!p || typeof p !== 'object') continue;
      for (const v of [p.voucherNo, p.pcVoucherNo]) {
        const vc = String(v || '').trim().toUpperCase();
        if (vc) linkedVoucherNoSet.add(vc);
      }
      const bankTxId = String(p.bankTxId || '').trim();
      const stmtDate = String(p.statementDate || '').trim();
      const amt = readNullableManualVnd(p.amountVnd);
      if (!bankTxId) {
        unverifiedPaymentsIgnoredCount += 1;
        continue;
      }
      if (!stmtDate || !isIsoDateInRange(stmtDate, normRange.startDate, normRange.endDate)) {
        continue;
      }
      if (amt === null || !(amt > 0)) continue;

      if (typ === PAYROLL_OBLIGATION_TYPES.SALARY) cashOutflowByType.salary += amt;
      else if (typ === PAYROLL_OBLIGATION_TYPES.INSURANCE) cashOutflowByType.insurance += amt;
      else if (typ === PAYROLL_OBLIGATION_TYPES.PIT_TAX) cashOutflowByType.pit_tax += amt;
      cashOutflowByType.total += amt;

      const payUnitAscii = p.costCenterOffice
        ? normalizePayrollCostUnitKeyAscii(p.costCenterOffice)
        : obUnitAscii;
      cashOutflowByCostUnit[payUnitAscii] += amt;
      cashOutflowByCostUnit.TOTAL += amt;
    }
  }

  const filteredAccrualTotals = normalizedFilter === 'ALL'
    ? { ...accrualByCostUnit.TOTAL }
    : { ...(accrualByCostUnit[normalizedFilter] || createEmptyAccrualUnitBucket()) };

  return {
    periodRange: normRange,
    officeFilter: normalizedFilter,
    closedRunsCount,
    closedRunIds,
    closedRunYms,
    draftRunsCount,
    draftRunYms,
    accrualByCostUnit,
    accrualTotals: { ...accrualByCostUnit.TOTAL },
    filteredAccrualTotals,
    cashOutflowByType,
    cashOutflowByCostUnit,
    cashOutflowTotalVnd: cashOutflowByType.total,
    unverifiedPaymentsIgnoredCount,
    linkedVoucherNos: Array.from(linkedVoucherNoSet).sort(),
    linkedObligationIds: Array.from(linkedObligationIdSet).sort()
  };
}

/* ============================================================================
 * 6. EXCEL WORKBOOK SPEC (OpsXlsxBuilder.buildOpsWorkbookXlsx compatible)
 * ============================================================================ */

function formatPayrollLineStatusLabel(line) {
  if (line.ruleStatus === 'MISSING_RULE') return 'Thiếu quy tắc';
  if (line.ruleStatus === 'INVALID_SEGMENTS') return 'Lỗi đoạn hiệu lực';
  if (line.ruleStatus === 'MISSING_OT_RULE' || line.overtimeStatus === 'MISSING_OT_RULE') return 'Thiếu hệ số OT';
  if (line.insuranceStatus === 'UNENTERED') return 'Chưa nhập BH';
  return 'Sẵn sàng';
}

function formatInsuranceStatusLabel(status) {
  if (status === 'NOT_PARTICIPATING') return 'Không tham gia';
  if (status === 'ENTERED') return 'Đã nhập tay';
  return 'Chưa nhập';
}

export function buildPayrollExcelWorkbookSpec({
  run = null,
  insuranceRows = null,
  ym = ''
} = {}) {
  const targetYm = isValidYearMonth(ym)
    ? String(ym).trim()
    : (isValidYearMonth(run?.ym) ? String(run.ym).trim() : '2027-01');
  const mm = targetYm.slice(5, 7);
  const lines = Array.isArray(run?.lines) ? run.lines : [];
  const summary = computePayrollRunSummary(lines, run?.obligations || []);

  const sheet1Columns = [
    { key: 'staffId', header: 'Mã NV', type: 'string', width: 12 },
    { key: 'name', header: 'Họ tên', type: 'string', width: 22 },
    { key: 'roleOffice', header: 'Chức vụ / VP báo cáo', type: 'string', width: 26 },
    { key: 'paidDaysE', header: 'Công hưởng lương (E)', type: 'decimal', width: 16 },
    { key: 'standardDaysF', header: 'Công chuẩn (F)', type: 'decimal', width: 14 },
    { key: 'baseSalaryG', header: 'Lương cơ bản (G)', type: 'number', width: 18 },
    { key: 'timeSalaryH', header: 'Lương theo công / cố định (H)', type: 'number', width: 20 },
    { key: 'allowancesI', header: 'Phụ cấp bổ sung (I)', type: 'number', width: 18 },
    { key: 'overtimeDays', header: 'Công làm thêm', type: 'decimal', width: 14 },
    { key: 'overtimePay', header: 'Tiền làm thêm', type: 'number', width: 16 },
    { key: 'grossSalaryJ', header: 'Tổng lương gộp (J)', type: 'number', width: 18 },
    { key: 'employeeInsuranceK', header: 'BH NLĐ khấu trừ (K)', type: 'number', width: 18 },
    { key: 'otherDeductionsL', header: 'Trừ khác - TNCN/điều chỉnh (L)', type: 'number', width: 20 },
    { key: 'netPayM', header: 'Thực lĩnh (M)', type: 'number', width: 18 },
    { key: 'companyInsuranceExpenseVnd', header: 'BH DN chịu', type: 'number', width: 18 },
    { key: 'totalCompanyCostVnd', header: 'Tổng chi phí (J + BH DN)', type: 'number', width: 20 },
    { key: 'statusLabel', header: 'Trạng thái', type: 'string', width: 18 },
    { key: 'notes', header: 'Ghi chú', type: 'string', width: 32, wrapText: true }
  ];

  // Keep numeric cells as raw numbers (or null when unentered; never fake "0" string)
  const sheet1Rows = lines.map((line) => {
    const unit = normalizePayrollCostUnit(line.costCenterOffice, 'HQ');
    const roleOffice = line.role ? `${line.role} / ${unit}` : unit;
    const warnTexts = Array.isArray(line.warnings)
      ? line.warnings.map((w) => (typeof w === 'object' ? (w.message || w.code) : String(w))).filter(Boolean)
      : [];
    const notesParts = [];
    if (line.notes) notesParts.push(line.notes);
    if (warnTexts.length) notesParts.push(warnTexts.join('; '));
    return {
      staffId: line.staffId || '',
      name: line.name || '',
      roleOffice,
      paidDaysE: readNullableFiniteNumber(line.paidDaysE),
      standardDaysF: readNullableFiniteNumber(line.standardDaysF),
      baseSalaryG: readNullableManualVnd(line.baseSalaryG),
      timeSalaryH: readNullableManualVnd(line.timeSalaryH),
      allowancesI: readNullableManualVnd(line.allowancesI),
      overtimeDays: readNullableFiniteNumber(line.overtimeDays),
      overtimePay: readNullableManualVnd(line.overtimePay),
      grossSalaryJ: readNullableManualVnd(line.grossSalaryJ),
      employeeInsuranceK: readNullableManualVnd(line.employeeInsuranceK),
      otherDeductionsL: readNullableManualVnd(line.otherDeductionsL),
      netPayM: readNullableManualVnd(line.netPayM),
      companyInsuranceExpenseVnd: readNullableManualVnd(line.companyInsuranceExpenseVnd),
      totalCompanyCostVnd: readNullableManualVnd(line.totalCompanyCostVnd),
      statusLabel: formatPayrollLineStatusLabel(line),
      notes: notesParts.join(' | ')
    };
  });

  const sheet1SummaryRow = {
    staffId: 'TỔNG',
    name: `${lines.length} nhân sự`,
    roleOffice: `Kỳ ${targetYm}`,
    grossSalaryJ: summary.totals.grossSalaryVnd,
    employeeInsuranceK: summary.totals.employeeInsuranceVnd,
    otherDeductionsL: summary.totals.otherDeductionsVnd,
    netPayM: summary.totals.netPayVnd,
    companyInsuranceExpenseVnd: summary.totals.companyInsuranceExpenseVnd,
    totalCompanyCostVnd: summary.totals.totalCompanyCostVnd
  };

  const sheet2Columns = [
    { key: 'staffId', header: 'Mã NV', type: 'string', width: 12 },
    { key: 'name', header: 'Họ tên', type: 'string', width: 22 },
    { key: 'costCenterOffice', header: 'VP báo cáo', type: 'string', width: 14 },
    { key: 'participatesLabel', header: 'Tham gia BH', type: 'string', width: 14 },
    { key: 'dnPaysLabel', header: 'DN trả thay NLĐ', type: 'string', width: 16 },
    { key: 'insuranceStatusLabel', header: 'Trạng thái BH', type: 'string', width: 16 },
    { key: 'employeeInsuranceRawVnd', header: 'BH NLĐ nhập tay', type: 'number', width: 18 },
    { key: 'employeeInsuranceK', header: 'BH NLĐ khấu trừ (K)', type: 'number', width: 18 },
    { key: 'employerInsuranceVnd', header: 'BH DN đóng', type: 'number', width: 18 },
    { key: 'employerAdjustmentVnd', header: 'Điều chỉnh DN', type: 'number', width: 16 },
    { key: 'insuranceAdjustmentVnd', header: 'Điều chỉnh cơ quan BH', type: 'number', width: 18 },
    { key: 'companyInsuranceExpenseVnd', header: 'BH DN chịu', type: 'number', width: 18 },
    { key: 'agencyInsurancePayableVnd', header: 'Tổng nộp cơ quan BH', type: 'number', width: 20 },
    { key: 'notes', header: 'Ghi chú', type: 'string', width: 28, wrapText: true }
  ];

  const sourceInsRows = Array.isArray(insuranceRows) && insuranceRows.length > 0 ? insuranceRows : lines;
  const sheet2Rows = sourceInsRows.map((row) => ({
    staffId: row.staffId || '',
    name: row.name || '',
    costCenterOffice: normalizePayrollCostUnit(row.costCenterOffice, 'HQ'),
    participatesLabel: row.participatesInsurance === false ? 'Không' : 'Có',
    dnPaysLabel: row.employerPaysEmployeeShare === true ? 'Có' : 'Không',
    insuranceStatusLabel: formatInsuranceStatusLabel(row.insuranceStatus),
    employeeInsuranceRawVnd: readNullableManualVnd(row.employeeInsuranceRawVnd ?? row.employeeAmountVnd),
    employeeInsuranceK: readNullableManualVnd(row.employeeInsuranceK),
    employerInsuranceVnd: readNullableManualVnd(row.employerInsuranceVnd ?? row.employerAmountVnd),
    employerAdjustmentVnd: readNullableManualVnd(row.employerAdjustmentVnd),
    insuranceAdjustmentVnd: readNullableManualVnd(row.insuranceAdjustmentVnd ?? row.adjustmentAmountVnd),
    companyInsuranceExpenseVnd: readNullableManualVnd(row.companyInsuranceExpenseVnd),
    agencyInsurancePayableVnd: readNullableManualVnd(row.agencyInsurancePayableVnd),
    notes: cleanText(row.notes || row.note || '', 240)
  }));

  const sheet3Columns = [
    { key: 'metric', header: 'Chỉ tiêu', type: 'string', width: 32 },
    { key: 'VPPT', header: 'VPPT', type: 'number', width: 18 },
    { key: 'VPĐN', header: 'VPĐN', type: 'number', width: 18 },
    { key: 'VPHN', header: 'VPHN', type: 'number', width: 18 },
    { key: 'HQ', header: 'HQ', type: 'number', width: 18 },
    { key: 'TOTAL', header: 'Tổng cộng', type: 'number', width: 20 },
    { key: 'note', header: 'Ghi chú', type: 'string', width: 36, wrapText: true }
  ];

  const bu = summary.byCostUnit;
  const pickMetric = (metric, field, note) => ({
    metric,
    VPPT: bu.VPPT[field],
    'VPĐN': bu['VPĐN'][field],
    VPHN: bu.VPHN[field],
    HQ: bu.HQ[field],
    TOTAL: bu.TOTAL[field],
    note
  });

  const sheet3Rows = [
    pickMetric('Số nhân sự', 'staffCount', 'Đếm theo VP báo cáo chi phí'),
    pickMetric('Lương trước khấu trừ', 'grossSalaryVnd', 'Tổng cột J'),
    pickMetric('BH NLĐ khấu trừ (K)', 'employeeInsuranceVnd', 'Khấu trừ từ lương NLĐ (nhập tay)'),
    pickMetric('BH doanh nghiệp chịu', 'companyInsuranceExpenseVnd', 'BH DN đóng (+ phần NLĐ nếu DN trả thay)'),
    pickMetric('Trừ khác - TNCN/điều chỉnh (L)', 'otherDeductionsVnd', 'Nhập tay, không tự tính biểu thuế'),
    pickMetric('Tiền lương thực lĩnh', 'netPayVnd', 'Tổng cột M (J - BH NLĐ - L)'),
    pickMetric('BH phải nộp (DN + NLĐ)', 'agencyInsurancePayableVnd', 'Tổng phải nộp cơ quan BHXH'),
    pickMetric('Tổng chi phí lương + BH DN', 'totalCompanyCostVnd', 'J + BH DN chịu (không tính trùng BH NLĐ)')
  ];

  return {
    filename: `TimesTravel_BangLuong_${targetYm}.xlsx`,
    sheets: [
      {
        name: `Bang luong T${mm}`,
        columns: sheet1Columns,
        rows: sheet1Rows,
        summaryTopRow: sheet1SummaryRow,
        freezeRows: 2
      },
      {
        name: 'Bao hiem',
        columns: sheet2Columns,
        rows: sheet2Rows,
        freezeRows: 1
      },
      {
        name: 'Tong hop 4 VP',
        columns: sheet3Columns,
        rows: sheet3Rows,
        freezeRows: 1
      }
    ]
  };
}

/* ============================================================================
 * 7. PILOT DEMO DATASET (EXACT IMG_46 TOTALS + LABELED EDGE-CASE FIXTURES)
 * ============================================================================ */

/**
 * Exact IMG_46 totals for the 3 primary demo lines:
 * - grossSalaryVnd:             16,673,913
 * - employeeInsuranceVnd:        1,260,000
 * - netPayVnd:                  15,413,913
 * - companyInsuranceExpenseVnd:  2,580,000
 * - agencyInsurancePayableVnd:   3,840,000
 * - totalCompanyCostVnd:        19,253,913
 */
export function buildPilotPayrollDemoDataset({
  ym = '2027-01',
  dataEnv = 'pilot'
} = {}) {
  const targetYm = isValidYearMonth(ym) ? String(ym).trim() : '2027-01';
  const env = normalizeDataEnv(dataEnv);
  const nowIso = `${targetYm}-28T10:00:00.000Z`;
  const monthStart = `${targetYm}-01`;
  const monthEnd = (getMonthBounds(targetYm)?.monthEnd) || `${targetYm}-28`;

  const demoRules = [
    {
      staffId: 'NV_DEMO_01',
      name: 'Nguyễn Minh An (mẫu kiểm thử)',
      role: 'Điều hành',
      attendanceOffice: 'VPPT',
      costCenterOffice: 'VPPT',
      payType: 'by_days',
      baseSalaryVnd: 7000000,
      probationRate: 1,
      overtimeRates: { normal_day: 1.5, weekly_off: 2.0, holiday: 3.0, comp_workday: 1.0 },
      allowances: [],
      fixedDeductionsVnd: 0,
      participatesInsurance: true,
      employerPaysEmployeeShare: false,
      active: true,
      isTestSample: true,
      note: 'Nhân sự mẫu kiểm thử đối soát IMG_46 (VPPT).'
    },
    {
      staffId: 'NV_DEMO_02',
      name: 'Trần Thu Hà (mẫu kiểm thử)',
      role: 'Kinh doanh',
      attendanceOffice: 'VPĐN',
      costCenterOffice: 'VPĐN',
      payType: 'by_days',
      baseSalaryVnd: 5000000,
      probationRate: 1,
      overtimeRates: { normal_day: 1.5, weekly_off: 2.0, holiday: 3.0, comp_workday: 1.0 },
      allowances: [
        {
          id: 'pc_trach_nhiem',
          name: 'Phụ cấp trách nhiệm',
          amountVnd: 500000,
          mode: 'fixed',
          effectiveFrom: monthStart,
          effectiveTo: '',
          reason: 'Phụ cấp cố định mẫu'
        }
      ],
      fixedDeductionsVnd: 0,
      participatesInsurance: true,
      employerPaysEmployeeShare: false,
      active: true,
      isTestSample: true,
      note: 'Nhân sự mẫu kiểm thử đối soát IMG_46 (VPĐN).'
    },
    {
      staffId: 'NV_DEMO_03',
      name: 'Lê Hoàng Nam (mẫu kiểm thử)',
      role: 'Chuyên viên',
      attendanceOffice: 'NONE',
      costCenterOffice: 'HQ',
      payType: 'by_days',
      baseSalaryVnd: 4800000,
      probationRate: 1,
      overtimeRates: { normal_day: 1.5, weekly_off: 2.0, holiday: 3.0, comp_workday: 1.0 },
      allowances: [],
      fixedDeductionsVnd: 0,
      participatesInsurance: false,
      employerPaysEmployeeShare: false,
      active: true,
      isTestSample: true,
      note: 'Nhân sự mẫu kiểm thử đối soát IMG_46 (HQ, không tham gia BH).'
    }
  ];

  const demoAttendanceSnaps = [
    {
      staffId: 'NV_DEMO_01',
      name: 'Nguyễn Minh An (mẫu kiểm thử)',
      role: 'Điều hành',
      attendanceOffice: 'VPPT',
      costCenterOffice: 'VPPT',
      ym: targetYm,
      paidDays: 23,
      standardDays: 23,
      actualWorkDays: 23,
      holidayDays: 0,
      annualLeaveDays: 0,
      unpaidLeaveDays: 0,
      overtimeDays: 0,
      isTestSample: true
    },
    {
      staffId: 'NV_DEMO_02',
      name: 'Trần Thu Hà (mẫu kiểm thử)',
      role: 'Kinh doanh',
      attendanceOffice: 'VPĐN',
      costCenterOffice: 'VPĐN',
      ym: targetYm,
      paidDays: 23,
      standardDays: 23,
      actualWorkDays: 23,
      holidayDays: 0,
      annualLeaveDays: 0,
      unpaidLeaveDays: 0,
      overtimeDays: 0,
      isTestSample: true
    },
    {
      staffId: 'NV_DEMO_03',
      name: 'Lê Hoàng Nam (mẫu kiểm thử)',
      role: 'Chuyên viên',
      attendanceOffice: 'NONE',
      costCenterOffice: 'HQ',
      ym: targetYm,
      paidDays: 20,
      standardDays: 23,
      actualWorkDays: 20,
      holidayDays: 0,
      annualLeaveDays: 0,
      unpaidLeaveDays: 3,
      overtimeDays: 0,
      isTestSample: true
    }
  ];

  // Manual insurance inputs (NOT auto-calculated rates)
  const demoInsuranceEntriesById = {
    NV_DEMO_01: {
      participatesInsurance: true,
      employerPaysEmployeeShare: false,
      employeeAmountVnd: 735000,
      employerAmountVnd: 1505000,
      adjustmentAmountVnd: 0,
      employerAdjustmentVnd: 0,
      note: 'Số nhập tay mẫu đối soát IMG_46'
    },
    NV_DEMO_02: {
      participatesInsurance: true,
      employerPaysEmployeeShare: false,
      employeeAmountVnd: 525000,
      employerAmountVnd: 1075000,
      adjustmentAmountVnd: 0,
      employerAdjustmentVnd: 0,
      note: 'Số nhập tay mẫu đối soát IMG_46'
    },
    NV_DEMO_03: {
      participatesInsurance: false,
      employerPaysEmployeeShare: false,
      employeeAmountVnd: 0,
      employerAmountVnd: 0,
      adjustmentAmountVnd: 0,
      employerAdjustmentVnd: 0,
      note: 'Không tham gia BH'
    }
  };

  const lines = demoAttendanceSnaps.map((snap, idx) => computePayrollLine({
    attendanceSnap: snap,
    staffProfile: demoRules[idx],
    ruleDoc: demoRules[idx],
    insuranceEntry: demoInsuranceEntriesById[snap.staffId],
    monthlyInput: null,
    ym: targetYm
  }));
  const summary = computePayrollRunSummary(lines, []);

  const run = {
    docId: buildPayrollRunDocId(env, targetYm),
    dataEnv: env,
    ym: targetYm,
    payrollVersion: 1,
    status: PAYROLL_RUN_STATUSES.DRAFT,
    sourceClosureDocId: `${env}__${targetYm}__closure`,
    lines,
    summary,
    createdAt: nowIso,
    updatedAt: nowIso,
    isTestSample: true
  };

  // Optional edge-case test fixtures clearly labeled (mau kiem thu)
  const midDay = `${targetYm}-15`;
  const nextDay = `${targetYm}-16`;
  const edgeCaseFixtures = {
    missingOtRule: {
      attendanceSnap: {
        staffId: 'NV_EDGE_OT',
        name: 'Phạm Kiểm Thử OT (mẫu kiểm thử)',
        attendanceOffice: 'VPHN',
        costCenterOffice: 'VPHN',
        paidDays: 23,
        standardDays: 23,
        overtimeDays: 1,
        isTestSample: true
      },
      ruleDoc: {
        staffId: 'NV_EDGE_OT',
        payType: 'by_days',
        baseSalaryVnd: 9200000,
        costCenterOffice: 'VPHN',
        overtimeRates: {},
        active: true,
        isTestSample: true
      },
      insuranceEntry: { participatesInsurance: false },
      ym: targetYm
    },
    midMonthSplit: {
      attendanceSnap: {
        staffId: 'NV_EDGE_SPLIT',
        name: 'Đỗ Kiểm Thử Đổi Lương (mẫu kiểm thử)',
        attendanceOffice: 'VPPT',
        costCenterOffice: 'VPPT',
        paidDays: 23,
        standardDays: 23,
        isTestSample: true
      },
      ruleDoc: {
        staffId: 'NV_EDGE_SPLIT',
        payType: 'by_days',
        costCenterOffice: 'VPPT',
        segments: [
          { id: 'prob', effectiveFrom: monthStart, effectiveTo: midDay, baseSalaryVnd: 8000000, probationRate: 0.85, reason: 'Thử việc' },
          { id: 'official', effectiveFrom: nextDay, effectiveTo: monthEnd, baseSalaryVnd: 10000000, probationRate: 1, reason: 'Chính thức' }
        ],
        active: true,
        isTestSample: true
      },
      insuranceEntry: { participatesInsurance: false },
      monthlyInput: { segmentDaysByIndex: [11, 12] },
      ym: targetYm
    },
    overStandardDays: {
      attendanceSnap: {
        staffId: 'NV_EDGE_OVER',
        name: 'Vũ Kiểm Thử Vượt Công (mẫu kiểm thử)',
        attendanceOffice: 'VPĐN',
        costCenterOffice: 'VPĐN',
        paidDays: 25,
        standardDays: 23,
        isTestSample: true
      },
      ruleDoc: {
        staffId: 'NV_EDGE_OVER',
        payType: 'by_days',
        baseSalaryVnd: 9200000,
        costCenterOffice: 'VPĐN',
        active: true,
        isTestSample: true
      },
      insuranceEntry: { participatesInsurance: false },
      ym: targetYm
    },
    fixedHq: {
      attendanceSnap: {
        staffId: 'NV_EDGE_HQ',
        name: 'Hoàng Kiểm Thử Cố Định HQ (mẫu kiểm thử)',
        attendanceOffice: 'NONE',
        costCenterOffice: 'HQ',
        paidDays: 0,
        standardDays: 0,
        isTestSample: true
      },
      ruleDoc: {
        staffId: 'NV_EDGE_HQ',
        payType: 'fixed',
        baseSalaryVnd: 20000000,
        costCenterOffice: 'HQ',
        active: true,
        isTestSample: true
      },
      insuranceEntry: { participatesInsurance: false },
      ym: targetYm
    },
    dnPaysEmployeeShare: {
      attendanceSnap: {
        staffId: 'NV_EDGE_DN_PAY',
        name: 'Ngô Kiểm Thử DN Trả Thay BH (mẫu kiểm thử)',
        attendanceOffice: 'VPHN',
        costCenterOffice: 'HQ',
        paidDays: 23,
        standardDays: 23,
        isTestSample: true
      },
      ruleDoc: {
        staffId: 'NV_EDGE_DN_PAY',
        payType: 'by_days',
        baseSalaryVnd: 10000000,
        costCenterOffice: 'HQ',
        participatesInsurance: true,
        employerPaysEmployeeShare: true,
        active: true,
        isTestSample: true
      },
      insuranceEntry: {
        participatesInsurance: true,
        employerPaysEmployeeShare: true,
        employeeAmountVnd: 1050000,
        employerAmountVnd: 2150000,
        adjustmentAmountVnd: 0,
        employerAdjustmentVnd: 0
      },
      ym: targetYm
    },
    unenteredInsurance: {
      attendanceSnap: {
        staffId: 'NV_EDGE_UNINS',
        name: 'Bùi Kiểm Thử Chưa Nhập BH (mẫu kiểm thử)',
        attendanceOffice: 'VPPT',
        costCenterOffice: 'VPPT',
        paidDays: 23,
        standardDays: 23,
        isTestSample: true
      },
      ruleDoc: {
        staffId: 'NV_EDGE_UNINS',
        payType: 'by_days',
        baseSalaryVnd: 9000000,
        costCenterOffice: 'VPPT',
        participatesInsurance: true,
        active: true,
        isTestSample: true
      },
      insuranceEntry: {
        participatesInsurance: true,
        employeeAmountVnd: null,
        employerAmountVnd: null
      },
      ym: targetYm
    }
  };

  return {
    dataEnv: env,
    ym: targetYm,
    isTestSample: true,
    rules: demoRules,
    attendanceSnaps: demoAttendanceSnaps,
    insuranceEntriesById: demoInsuranceEntriesById,
    run,
    summary,
    edgeCaseFixtures
  };
}
