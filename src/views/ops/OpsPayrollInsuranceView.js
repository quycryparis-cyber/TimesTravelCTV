/**
 * Times Travel CTV v6.11.92 (The 37 - Dot 3/4 KT37.03B)
 * Lazy-loaded Payroll, Insurance, Salary Rules & Personal Payslip View
 * (src/views/ops/OpsPayrollInsuranceView.js)
 *
 * DESIGN & INVARIANTS:
 * - Zero backend server-lib imports (frontend-isolated pure ESM)
 * - Zero Unicode Emoji (pure inline SVG icons only), Zero external CDN
 * - 100% XSS-safe DOM APIs (createElement / textContent / createElementNS)
 * - Exact visual palette matching IMG_40..IMG_46 & assets/ops-payroll.css
 * - IMG_47 is OBSOLETE: NO Founder approval button; ONLY CK (Lan Anh) has `Chốt bảng lương`
 * - Strict Live safety gate: ZERO fake data on Live; `Nạp dữ liệu giả` strictly Pilot only
 * - Strict 6B manual insurance: null/empty displays placeholder `Chưa nhập` (never `0`)
 * - Strict Q6/CL personal payslip: works for ALL active staff incl. CEO NV002 & NV006
 */

const PAYROLL_CSS_HREF = './assets/ops-payroll.css';
const PAYROLL_CSS_ID = 'tt-ops-payroll-css';
const SVG_NS = 'http://www.w3.org/2000/svg';

const COST_UNITS = Object.freeze([
  Object.freeze({ code: 'VPPT', label: 'VP Phú Thọ' }),
  Object.freeze({ code: 'VPĐN', label: 'VP Đà Nẵng' }),
  Object.freeze({ code: 'VPHN', label: 'VP Hà Nội' }),
  Object.freeze({ code: 'HQ', label: 'Trụ sở' })
]);

const COST_UNIT_LABEL_MAP = Object.freeze({
  VPPT: 'VP Phú Thọ',
  'VPĐN': 'VP Đà Nẵng',
  VPDN: 'VP Đà Nẵng',
  VPHN: 'VP Hà Nội',
  HQ: 'Trụ sở'
});

const PAY_TYPE_LABELS = Object.freeze({
  by_days: 'Theo công',
  fixed: 'Cố định',
  custom: 'Riêng'
});

const NON_ATTENDANCE_STAFF_IDS_UI = Object.freeze(['NV001', 'NV002', 'NV005', 'NV006']);

function cleanDisplayToken(val) {
  if (val === null || val === undefined) return '';
  const s = String(val).trim();
  if (!s) return '';
  const low = s.toLowerCase();
  if (low === 'null' || low === 'undefined' || low === 'nan' || low === 'none' || low === 'n/a') return '';
  return s;
}

function cleanStaffRoleUi(row) {
  if (!row || typeof row !== 'object') return '';
  const r = row.rule && typeof row.rule === 'object' ? row.rule : {};
  const candidates = [
    row.position,
    row.roleTitle,
    row.jobTitle,
    row.roleLabel,
    row.title,
    row.role,
    row.staffRole,
    row.department,
    r.position,
    r.roleTitle,
    r.jobTitle,
    r.roleLabel,
    r.role,
    r.department
  ];
  for (const c of candidates) {
    const clean = cleanDisplayToken(c);
    if (clean) return clean;
  }
  return '';
}

function isNonAttendanceStaffUi(row) {
  if (!row || typeof row !== 'object') return false;
  if (row.isNoAttendance === true) return true;
  const sid = String(row.staffId || row.rule?.staffId || '').trim().toUpperCase();
  if (NON_ATTENDANCE_STAFF_IDS_UI.includes(sid)) return true;
  const rawAo = row.attendanceOffice ?? row.rule?.attendanceOffice ?? row.permissions?.attendanceOffice ?? row.permissions?.col_CG ?? '';
  const compact = String(rawAo)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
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

function resolveEffectivePayTypeUi(row) {
  const r = row?.rule && typeof row.rule === 'object' ? row.rule : row;
  const raw = cleanDisplayToken(r?.payType || row?.payType).toLowerCase();
  if (raw === 'by_days' || raw === 'fixed' || raw === 'custom') return raw;
  return isNonAttendanceStaffUi(row) ? 'fixed' : 'by_days';
}

function formatPayTypeLabelUi(row) {
  const pt = resolveEffectivePayTypeUi(row);
  if (pt === 'fixed' && isNonAttendanceStaffUi(row)) return 'Cố định (không chấm công)';
  return PAY_TYPE_LABELS[pt] || 'Theo công';
}

const OT_DAY_TYPES = Object.freeze([
  Object.freeze({ key: 'normal_day', label: 'Ngày thường', legalMin: 1.5 }),
  Object.freeze({ key: 'weekly_off', label: 'Ngày nghỉ tuần', legalMin: 2.0 }),
  Object.freeze({ key: 'holiday', label: 'Ngày lễ / Tết', legalMin: 3.0 }),
  Object.freeze({ key: 'comp_workday', label: 'Ngày làm bù', legalMin: 1.0 })
]);

const OBLIGATION_TYPE_LABELS = Object.freeze({
  salary: 'Lương thực lĩnh',
  insurance: 'BHXH (DN + NLĐ)',
  pit_tax: 'Thuế TNCN',
  adjustment: 'Điều chỉnh kỳ sau'
});

const DNC_STATUS_LABELS = Object.freeze({
  pending_approval: 'Chờ duyệt',
  approved: 'Đã duyệt',
  partial_paid: 'Chi một phần',
  paid: 'Đã chi',
  rejected: 'Từ chối',
  cancelled: 'Đã hủy',
  UNPAID: 'Chưa chi',
  PARTIAL_PAID: 'Chi một phần',
  PAID: 'Đã chi'
});

/* ==================== PURE HELPERS ==================== */
function el(doc, tag, className = '', text = undefined) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function makeSvgIcon(doc, kind, size = 15) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const add = (tag, attrs) => {
    const child = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) child.setAttribute(k, String(v));
    svg.appendChild(child);
  };

  if (kind === 'lock') {
    add('rect', { x: 4, y: 11, width: 16, height: 10, rx: 2 });
    add('path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' });
  } else if (kind === 'alert') {
    add('path', { d: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' });
    add('line', { x1: 12, y1: 9, x2: 12, y2: 13 });
    add('line', { x1: 12, y1: 17, x2: 12.01, y2: 17 });
  } else if (kind === 'check') {
    add('circle', { cx: 12, cy: 12, r: 9 });
    add('path', { d: 'm9 12 2 2 4-4' });
  } else if (kind === 'download') {
    add('path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' });
    add('polyline', { points: '7 10 12 15 17 10' });
    add('line', { x1: 12, y1: 15, x2: 12, y2: 3 });
  } else if (kind === 'refresh') {
    add('polyline', { points: '23 4 23 10 17 10' });
    add('polyline', { points: '1 20 1 14 7 14' });
    add('path', { d: 'M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15' });
  } else if (kind === 'plus') {
    add('line', { x1: 12, y1: 5, x2: 12, y2: 19 });
    add('line', { x1: 5, y1: 12, x2: 19, y2: 12 });
  } else if (kind === 'close') {
    add('line', { x1: 18, y1: 6, x2: 6, y2: 18 });
    add('line', { x1: 6, y1: 6, x2: 18, y2: 18 });
  } else if (kind === 'chevron') {
    add('polyline', { points: '9 18 15 12 9 6' });
  } else if (kind === 'shield') {
    add('path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' });
  } else if (kind === 'trash') {
    add('polyline', { points: '3 6 5 6 21 6' });
    add('path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' });
    add('path', { d: 'M10 11v6M14 11v6' });
  } else if (kind === 'bank') {
    add('line', { x1: 3, y1: 21, x2: 21, y2: 21 });
    add('line', { x1: 3, y1: 10, x2: 21, y2: 10 });
    add('polygon', { points: '12 3 2 8 22 8' });
    add('line', { x1: 6, y1: 10, x2: 6, y2: 21 });
    add('line', { x1: 12, y1: 10, x2: 12, y2: 21 });
    add('line', { x1: 18, y1: 10, x2: 18, y2: 21 });
  } else {
    add('circle', { cx: 12, cy: 12, r: 9 });
  }
  return svg;
}

function ensurePayrollStylesheet(doc) {
  if (!doc || !doc.head) return;
  if (doc.getElementById(PAYROLL_CSS_ID)) return;
  const existing = Array.from(doc.querySelectorAll('link[rel="stylesheet"]'))
    .some((node) => String(node.getAttribute('href') || '').includes('ops-payroll.css'));
  if (existing) return;
  const link = doc.createElement('link');
  link.id = PAYROLL_CSS_ID;
  link.rel = 'stylesheet';
  link.href = PAYROLL_CSS_HREF;
  doc.head.appendChild(link);
}

function isValidYm(raw) {
  return /^\d{4}-\d{2}$/.test(String(raw || '').trim());
}

function getCurrentYmVn() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit'
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    if (y && m) return `${y}-${m}`;
  } catch (_) {}
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getTodayIsoVn() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch (_) {}
  return new Date().toISOString().slice(0, 10);
}

function formatYmVi(ym) {
  const s = String(ym || '').trim();
  if (!isValidYm(s)) return s;
  return `${s.slice(5, 7)}/${s.slice(0, 4)}`;
}

function formatIsoDateVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  if (!m) return String(iso || '—');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatIntComma(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '0';
  const rounded = Math.round(num);
  const abs = Math.abs(rounded).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return rounded < 0 ? `-${abs}` : abs;
}

function formatVnd(val, { fallback = '—' } = {}) {
  if (val === null || val === undefined || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return `${formatIntComma(num)}đ`;
}

function formatVndPlain(val, { fallback = '—' } = {}) {
  if (val === null || val === undefined || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return formatIntComma(num);
}

function formatDaysVi(val) {
  if (val === null || val === undefined || val === '') return '—';
  const num = Number(val);
  if (!Number.isFinite(num)) return '—';
  const rounded = Math.round(num * 100) / 100;
  return String(rounded).replace('.', ',');
}

function normalizeCostUnit(raw, fallback = 'HQ') {
  const compact = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!compact) return fallback;
  if (compact === 'VPPT' || compact === 'PT' || compact.includes('PHUTHO')) return 'VPPT';
  if (compact === 'VPDN' || compact === 'DN' || compact.includes('DANANG')) return 'VPĐN';
  if (compact === 'VPHN' || compact === 'HN' || compact.includes('HANOI')) return 'VPHN';
  if (compact === 'HQ' || compact.includes('TRUSO')) return 'HQ';
  return fallback;
}

function getCostUnitLabel(raw) {
  const u = normalizeCostUnit(raw, 'HQ');
  return COST_UNIT_LABEL_MAP[u] || u;
}

function normalizeInitialTab(raw) {
  const t = String(raw || '').trim().toLowerCase();
  if (t === 'insurance' || t === 'bao-hiem' || t === 'bao_hiem') return 'insurance';
  if (t === 'rules' || t === 'quy-tac' || t === 'quy_tac') return 'rules';
  if (t === 'my_payslip' || t === 'my-payslip' || t === 'phieu-luong' || t === 'phieu_luong') return 'my_payslip';
  return 'payroll';
}

function foldSearch(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function parseNullableVndInput(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const cleaned = s.replace(/[đ₫vnd\s,._]/gi, '');
  if (!cleaned) return null;
  if (!/^-?\d+$/.test(cleaned)) return NaN;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : NaN;
}

function parseNullableDecimalInput(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const cleaned = s.replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function nullableVndToInputValue(val) {
  if (val === null || val === undefined || val === '') return '';
  const n = Number(val);
  return Number.isFinite(n) ? String(Math.round(n)) : '';
}

function isIsoDate(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || '').trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === mo && dt.getUTCDate() === d;
}

function getMonthBounds(ym) {
  if (!isValidYm(ym)) return { start: '', end: '' };
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${ym}-01`,
    end: `${ym}-${String(lastDay).padStart(2, '0')}`
  };
}

function validateSegmentsLocal(segments) {
  const errors = [];
  if (!Array.isArray(segments) || segments.length === 0) return errors;
  const normalized = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i] || {};
    const from = String(seg.effectiveFrom || seg.fromDate || '').trim();
    const to = String(seg.effectiveTo || seg.toDate || '').trim();
    const sal = parseNullableVndInput(seg.baseSalaryVnd);
    const rate = parseNullableDecimalInput(seg.probationRate === '' ? '1' : seg.probationRate);
    if (!isIsoDate(from) || !isIsoDate(to)) {
      errors.push(`Giai đoạn #${i + 1}: ngày bắt đầu/kết thúc không hợp lệ.`);
      continue;
    }
    if (from > to) {
      errors.push(`Giai đoạn #${i + 1}: ngày bắt đầu lớn hơn ngày kết thúc.`);
    }
    if (sal === null || Number.isNaN(sal) || sal <= 0) {
      errors.push(`Giai đoạn #${i + 1}: lương cơ bản phải > 0.`);
    }
    if (rate === null || Number.isNaN(rate) || rate <= 0 || rate > 2) {
      errors.push(`Giai đoạn #${i + 1}: tỷ lệ hưởng lương phải trong khoảng (0, 2].`);
    }
    normalized.push({ idx: i + 1, from, to });
  }
  const sorted = [...normalized].sort((a, b) => a.from.localeCompare(b.from));
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].from <= sorted[i - 1].to) {
      errors.push(`Giai đoạn #${sorted[i - 1].idx} và #${sorted[i].idx} bị chồng lấn ngày.`);
    }
  }
  return errors;
}

function getOtLegalWarnings(otRatesObj) {
  const warns = [];
  for (const dt of OT_DAY_TYPES) {
    const raw = otRatesObj?.[dt.key];
    if (raw === '' || raw === null || raw === undefined) continue;
    const val = parseNullableDecimalInput(raw);
    if (val === null || Number.isNaN(val)) continue;
    if (val <= 0) {
      warns.push(`${dt.label}: hệ số phải > 0.`);
    } else if (val < dt.legalMin) {
      warns.push(`${dt.label}: hệ số ${val}x thấp hơn mức tối thiểu luật định ${dt.legalMin}x (BLLĐ Điều 98 / NĐ 145 Điều 55).`);
    }
  }
  return warns;
}

function resolveDefaultCostUnitForStaff(staffId, currentUnit) {
  if (currentUnit) return normalizeCostUnit(currentUnit, 'HQ');
  const sid = String(staffId || '').trim().toUpperCase();
  if (sid === 'NV007' || sid === 'NV009') return 'HQ';
  return 'HQ';
}

function extractPayrollPermissions(bootstrap, actor) {
  const p = (bootstrap?.permissions && typeof bootstrap.permissions === 'object')
    ? bootstrap.permissions
    : {};
  const ap = (actor?.permissions && typeof actor.permissions === 'object')
    ? actor.permissions
    : {};
  const pick = (k1, k2, col) => {
    if (typeof p[k1] === 'boolean') return p[k1];
    if (typeof p[k2] === 'boolean') return p[k2];
    if (typeof bootstrap?.[k1] === 'boolean') return bootstrap[k1];
    if (typeof bootstrap?.[k2] === 'boolean') return bootstrap[k2];
    if (typeof actor?.[k1] === 'boolean') return actor[k1];
    if (typeof ap[k1] === 'boolean') return ap[k1];
    if (typeof ap[col] === 'boolean') return ap[col];
    return false;
  };
  const cj = pick('canDraftPayroll', 'CJ', 'col_CJ');
  const ck = pick('canClosePayroll', 'CK', 'col_CK');
  const explicitRecordPay = (
    typeof p.canRecordObligationPayment === 'boolean'
      ? p.canRecordObligationPayment
      : (typeof p.canRecordPayment === 'boolean'
        ? p.canRecordPayment
        : (typeof bootstrap?.canRecordObligationPayment === 'boolean'
          ? bootstrap.canRecordObligationPayment
          : (typeof bootstrap?.canRecordPayment === 'boolean' ? bootstrap.canRecordPayment : null)))
  );
  const sidUpper = String(actor?.staffId || '').trim().toUpperCase();
  const isFounderLike = Boolean(actor?.isSuperAdmin === true || actor?.isFounderViewer === true || sidUpper === 'NV001');
  return {
    CH: pick('canViewCompanyPayroll', 'CH', 'col_CH'),
    CI: pick('canManagePayrollRules', 'CI', 'col_CI'),
    CJ: cj,
    CK: ck,
    CL: pick('canViewPersonalPayslip', 'CL', 'col_CL')
      || Boolean(bootstrap?.permissions?.canViewOwnPayslip === true || bootstrap?.canViewOwnPayslip === true || actor?.canViewOwnPayslip === true),
    // Strict RBAC: Founder (CH=true only) is strictly READ-ONLY and CANNOT record payments.
    // Non-Founder requires explicit CJ/CK or PHÂN QUYỀN col_BL/canManagePaymentUnc (no subrole bypass).
    canRecordPayment: explicitRecordPay !== null
      ? explicitRecordPay
      : Boolean(
        !isFounderLike && (
          cj
          || ck
          || (actor?.canManagePaymentUnc !== false && ap.canManagePaymentUnc !== false && ap.col_BL !== false
            && (actor?.canManagePaymentUnc === true || ap.canManagePaymentUnc === true || ap.col_BL === true))
        )
      )
  };
}

function computeInsRowDisplay(row, draft) {
  const participates = draft ? draft.participatesInsurance : (row.participatesInsurance !== false);
  const dnPays = draft ? draft.employerPaysEmployeeShare : (row.employerPaysEmployeeShare === true);
  const emp = draft ? parseNullableVndInput(draft.employerAmountVnd) : (row.employerAmountVnd ?? row.employerInsuranceVnd ?? null);
  const eeRaw = draft ? parseNullableVndInput(draft.employeeAmountVnd) : (row.employeeAmountVnd ?? row.employeeInsuranceRawVnd ?? null);
  const adj = draft ? parseNullableVndInput(draft.adjustmentAmountVnd) : (row.adjustmentAmountVnd ?? row.insuranceAdjustmentVnd ?? null);
  const empAdj = row.employerAdjustmentVnd ?? null;
  const paid = Number.isFinite(Number(row.verifiedPaidVnd ?? row.paidAmountVnd)) ? Number(row.verifiedPaidVnd ?? row.paidAmountVnd) : 0;

  if (!participates) {
    return {
      statusCode: 'NOT_PARTICIPATING',
      statusLabel: 'Không tham gia',
      pillClass: 'ops-prl-pill--gray',
      agencyTotal: 0,
      companyExpense: 0,
      employeeDeduct: 0,
      paid,
      remaining: 0
    };
  }
  const hasEmp = emp !== null && !Number.isNaN(emp);
  const hasEe = eeRaw !== null && !Number.isNaN(eeRaw);
  if (!hasEmp || !hasEe) {
    return {
      statusCode: 'UNENTERED',
      statusLabel: 'Chưa nhập',
      pillClass: 'ops-prl-pill--amber',
      agencyTotal: null,
      companyExpense: null,
      employeeDeduct: null,
      paid,
      remaining: null
    };
  }
  const adjVal = (adj !== null && !Number.isNaN(adj)) ? adj : 0;
  const empAdjVal = (empAdj !== null && !Number.isNaN(empAdj)) ? empAdj : 0;
  const agencyTotal = Math.max(0, emp + eeRaw + adjVal + empAdjVal);
  const companyExpense = emp + empAdjVal + (dnPays ? eeRaw : 0);
  const employeeDeduct = dnPays ? 0 : eeRaw;
  const remaining = Math.max(0, agencyTotal - paid);

  let statusCode = 'UNPAID';
  let statusLabel = 'Chưa nộp';
  let pillClass = 'ops-prl-pill--amber';
  if (agencyTotal === 0 || (paid >= agencyTotal && agencyTotal > 0)) {
    statusCode = 'PAID';
    statusLabel = 'Đã nộp';
    pillClass = 'ops-prl-pill--mint';
  } else if (paid > 0) {
    statusCode = 'PARTIAL_PAID';
    statusLabel = 'Nộp một phần';
    pillClass = 'ops-prl-pill--blush';
  }
  return {
    statusCode,
    statusLabel,
    pillClass,
    agencyTotal,
    companyExpense,
    employeeDeduct,
    paid,
    remaining
  };
}

function makeInsuranceDraftFromRow(row) {
  return {
    participatesInsurance: row.participatesInsurance !== false,
    employerPaysEmployeeShare: row.employerPaysEmployeeShare === true,
    employerAmountVnd: nullableVndToInputValue(row.employerAmountVnd ?? row.employerInsuranceVnd),
    employeeAmountVnd: nullableVndToInputValue(row.employeeAmountVnd ?? row.employeeInsuranceRawVnd),
    adjustmentAmountVnd: nullableVndToInputValue(row.adjustmentAmountVnd ?? row.insuranceAdjustmentVnd),
    note: String(row.note ?? row.notes ?? '')
  };
}

function isInsuranceDraftEqual(a, b) {
  return (
    Boolean(a.participatesInsurance) === Boolean(b.participatesInsurance)
    && Boolean(a.employerPaysEmployeeShare) === Boolean(b.employerPaysEmployeeShare)
    && String(a.employerAmountVnd).trim() === String(b.employerAmountVnd).trim()
    && String(a.employeeAmountVnd).trim() === String(b.employeeAmountVnd).trim()
    && String(a.adjustmentAmountVnd).trim() === String(b.adjustmentAmountVnd).trim()
    && String(a.note).trim() === String(b.note).trim()
  );
}

/* ==================== MAIN MOUNT ==================== */
export async function mountOpsPayrollInsuranceView(host, ctx = {}, params = {}) {
  if (!host) return () => {};
  const doc = host.ownerDocument || document;
  ensurePayrollStylesheet(doc);

  const personalOnly = params?.mode === 'personal_only';
  const sysConfig = ctx.sysConfig || ctx.bootstrap?.config || null;
  const actor = ctx.actor || ctx.bootstrap?.actor || {};
  const client = ctx.client || null;

  const initialYmRaw = String(params?.initialYm || params?.ym || params?.month || '').trim();
  const initialYm = isValidYm(initialYmRaw) ? initialYmRaw : getCurrentYmVn();

  const initialEnv = String(
    ctx.activeDataEnv
    || sysConfig?.activeDataEnv
    || actor?.dataEnv
    || 'pilot'
  ).trim().toLowerCase();

  let destroyed = false;
  let loadSeq = 0;
  let activeModalBackdrop = null;

  const state = {
    ym: initialYm,
    office: 'ALL',
    query: '',
    missingOnly: false,
    activeTab: personalOnly ? 'my_payslip' : normalizeInitialTab(params?.initialTab || params?.payrollTab || params?.tab),
    dataEnv: initialEnv,
    isReadOnly: Boolean(actor?.isReadOnly === true || (actor?.pilotPersonaActive && actor?.pilotPersonaReadOnly === true)),
    livePaused: false,
    livePauseMessage: '',
    loading: true,
    busy: false,
    error: '',
    toast: null, // { tone: 'mint'|'amber'|'red', text: '' }
    bootstrap: null,
    perms: { CH: false, CI: false, CJ: false, CK: false, CL: personalOnly, canRecordPayment: false },
    availableTabs: personalOnly ? ['my_payslip'] : [],
    // Tab 1 data
    run: null,
    lines: [],
    summary: null,
    attendanceLocked: false,
    obligations: [],
    dncProposals: [],
    adjustments: [],
    // Tab 2 data
    insuranceRows: [],
    insuranceOriginal: new Map(),
    insuranceDrafts: new Map(),
    pendingNavAction: null,
    // Tab 3 data
    rulesRows: [],
    selectedRuleStaffId: '',
    ruleDraft: null,
    // Tab 4 data
    myPayslipRes: null
  };

  const page = el(doc, 'div', `ops-prl-page${personalOnly ? ' is-personal-only' : ''}`);
  page.setAttribute('data-ops-payroll-view', personalOnly ? 'personal_only' : 'company');
  host.innerHTML = '';
  host.appendChild(page);

  function closeModal() {
    if (activeModalBackdrop && activeModalBackdrop.parentNode) {
      activeModalBackdrop.parentNode.removeChild(activeModalBackdrop);
    }
    activeModalBackdrop = null;
  }

  function onKeyDown(ev) {
    if (ev.key === 'Escape' && activeModalBackdrop) {
      closeModal();
    }
  }
  doc.addEventListener('keydown', onKeyDown);

  function showToast(text, tone = 'mint') {
    state.toast = { text: String(text || ''), tone };
    render();
  }

  async function callApi(methodName, action, { method = 'GET', payload = {} } = {}) {
    if (!client) throw new Error('OPS_CLIENT_UNAVAILABLE');
    if (typeof client[methodName] === 'function') {
      return client[methodName](payload);
    }
    if (typeof client._request === 'function') {
      if (method === 'GET') {
        return client._request('/api/ops-payroll', { method: 'GET', query: { action, ...payload } });
      }
      return client._request('/api/ops-payroll', { method: 'POST', body: { action, ...payload } });
    }
    throw new Error(`API_METHOD_MISSING_${methodName}`);
  }

  function getDirtyInsuranceEntries() {
    const dirty = [];
    for (const [staffId, draft] of state.insuranceDrafts.entries()) {
      const orig = state.insuranceOriginal.get(staffId);
      if (!orig || !isInsuranceDraftEqual(draft, orig)) {
        dirty.push({ staffId, draft });
      }
    }
    return dirty;
  }

  function isRunClosed() {
    return String(state.run?.status || '').toUpperCase() === 'CLOSED';
  }

  function filterRowsByOfficeAndQuery(rows) {
    const q = foldSearch(state.query);
    return (Array.isArray(rows) ? rows : []).filter((row) => {
      if (state.office !== 'ALL') {
        const unit = normalizeCostUnit(row.costCenterOffice ?? row.costUnit ?? row.attendanceOffice, 'HQ');
        if (unit !== state.office) return false;
      }
      if (q) {
        const hay = foldSearch(`${row.staffId || ''} ${row.name || row.staffName || ''} ${row.role || ''}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  /* ==================== DATA LOADERS ==================== */
  async function loadBootstrapAndActiveTab() {
    const seq = ++loadSeq;
    state.loading = true;
    state.error = '';
    render();

    if (personalOnly) {
      if (
        sysConfig
        && String(sysConfig.activeDataEnv || '').trim().toLowerCase() === 'live'
        && (sysConfig.payrollEnabledLive === false || sysConfig.payrollEnabledEffective === false)
      ) {
        state.livePaused = true;
        state.livePauseMessage = 'Phân hệ Lương & Bảo hiểm đang tạm khóa trên Live chờ bổ sung cột CH:CL trên Sheet PHÂN QUYỀN và xác nhận của Founder.';
        state.loading = false;
        render();
        return;
      }
      state.activeTab = 'my_payslip';
      state.perms = { CH: false, CI: false, CJ: false, CK: false, CL: true, canRecordPayment: false };
      state.availableTabs = ['my_payslip'];
      await loadMyPayslip(seq);
      return;
    }

    try {
      const boot = await callApi('getPayrollBootstrap', 'bootstrap', { method: 'GET', payload: { ym: state.ym } });
      if (destroyed || seq !== loadSeq) return;
      state.bootstrap = boot || {};
      if (boot?.dataEnv) state.dataEnv = String(boot.dataEnv).trim().toLowerCase();
      if (typeof boot?.isReadOnly === 'boolean') state.isReadOnly = boot.isReadOnly;

      if (boot?.payrollEnabledEffective === false) {
        state.livePaused = true;
        state.livePauseMessage = boot?.message
          || 'Phân hệ Lương & Bảo hiểm đang tạm khóa trên Live chờ bổ sung cột CH:CL trên Sheet PHÂN QUYỀN và xác nhận của Founder.';
        state.loading = false;
        state.availableTabs = [];
        render();
        return;
      }

      state.livePaused = false;
      state.perms = extractPayrollPermissions(boot, actor);
      const hasCompanyRole = state.perms.CH || state.perms.CI || state.perms.CJ || state.perms.CK;

      const tabs = [];
      if (hasCompanyRole) {
        tabs.push('payroll', 'insurance', 'rules');
        if (state.perms.CL) tabs.push('my_payslip');
      } else if (state.perms.CL) {
        tabs.push('my_payslip');
      }
      state.availableTabs = tabs;

      if (tabs.length === 0) {
        state.loading = false;
        render();
        return;
      }
      if (!tabs.includes(state.activeTab)) {
        state.activeTab = tabs[0];
      }

      await loadActiveTabData(seq);
    } catch (err) {
      if (destroyed || seq !== loadSeq) return;
      state.error = err?.message || 'Không thể tải cấu hình phân hệ Lương & Bảo hiểm.';
      state.loading = false;
      render();
    }
  }

  async function loadActiveTabData(seq = ++loadSeq) {
    state.loading = true;
    state.error = '';
    render();
    if (state.activeTab === 'payroll') {
      await loadPayrollRun(seq);
    } else if (state.activeTab === 'insurance') {
      await loadInsurance(seq);
    } else if (state.activeTab === 'rules') {
      await loadRules(seq);
    } else if (state.activeTab === 'my_payslip') {
      await loadMyPayslip(seq);
    } else {
      state.loading = false;
      render();
    }
  }

  async function loadPayrollRun(seq) {
    try {
      const [runRes, obRes] = await Promise.all([
        callApi('getPayrollRun', 'run', { method: 'GET', payload: { ym: state.ym } }),
        callApi('getPayrollObligations', 'obligations', { method: 'GET', payload: { ym: state.ym } }).catch(() => null)
      ]);
      if (destroyed || seq !== loadSeq) return;
      state.run = runRes?.run || (runRes?.lines ? runRes : null);
      state.lines = Array.isArray(runRes?.lines) ? runRes.lines : (Array.isArray(state.run?.lines) ? state.run.lines : []);
      state.summary = runRes?.summary || state.run?.summary || null;
      state.attendanceLocked = Boolean(
        runRes?.attendanceLocked
        ?? state.bootstrap?.attendanceLocked
        ?? state.run?.attendanceLocked
        ?? (state.run?.sourceClosureDocId && !state.run?.isTestSample)
      );
      state.obligations = Array.isArray(obRes?.obligations)
        ? obRes.obligations
        : (Array.isArray(runRes?.obligations) ? runRes.obligations : []);
      state.dncProposals = Array.isArray(obRes?.dncProposals)
        ? obRes.dncProposals
        : (Array.isArray(obRes?.proposals) ? obRes.proposals : []);
      state.adjustments = Array.isArray(obRes?.adjustments)
        ? obRes.adjustments
        : (Array.isArray(runRes?.adjustments) ? runRes.adjustments : []);
      state.loading = false;
      render();
    } catch (err) {
      if (destroyed || seq !== loadSeq) return;
      state.error = err?.message || 'Không thể tải Bảng lương.';
      state.loading = false;
      render();
    }
  }

  async function loadInsurance(seq) {
    try {
      const res = await callApi('getPayrollInsurance', 'insurance', { method: 'GET', payload: { ym: state.ym } });
      if (destroyed || seq !== loadSeq) return;
      const rows = Array.isArray(res?.rows)
        ? res.rows
        : (Array.isArray(res?.insuranceRows) ? res.insuranceRows : (Array.isArray(res?.items) ? res.items : []));
      state.insuranceRows = rows;
      if (res?.runStatus || res?.run || res?.version !== undefined || res?.payrollVersion !== undefined) {
        state.run = res.run || {
          ...(state.run || {}),
          ...(res?.runStatus ? { status: res.runStatus } : {}),
          ...(res?.version !== undefined ? { version: res.version } : {}),
          ...(res?.payrollVersion !== undefined ? { payrollVersion: res.payrollVersion } : {})
        };
      }
      if (res?.summary) state.summary = res.summary;
      state.insuranceOriginal = new Map();
      state.insuranceDrafts = new Map();
      for (const r of rows) {
        const sid = String(r.staffId || '').trim().toUpperCase();
        if (!sid) continue;
        const snap = makeInsuranceDraftFromRow(r);
        state.insuranceOriginal.set(sid, { ...snap });
        state.insuranceDrafts.set(sid, { ...snap });
      }
      state.loading = false;
      render();
    } catch (err) {
      if (destroyed || seq !== loadSeq) return;
      state.error = err?.message || 'Không thể tải dữ liệu Bảo hiểm.';
      state.loading = false;
      render();
    }
  }

  async function loadRules(seq) {
    try {
      const res = await callApi('getPayrollRules', 'rules', {
        method: 'GET',
        payload: { ym: state.ym }
      });
      if (destroyed || seq !== loadSeq) return;
      const rows = Array.isArray(res?.rows)
        ? res.rows
        : (Array.isArray(res?.rules) ? res.rules : (Array.isArray(res?.items) ? res.items : []));
      state.rulesRows = rows;
      if (state.selectedRuleStaffId) {
        const found = rows.find((r) => String(r.staffId || '').toUpperCase() === state.selectedRuleStaffId);
        if (found) state.ruleDraft = buildRuleDraft(found);
        else {
          state.selectedRuleStaffId = '';
          state.ruleDraft = null;
        }
      }
      state.loading = false;
      render();
    } catch (err) {
      if (destroyed || seq !== loadSeq) return;
      state.error = err?.message || 'Không thể tải danh sách Quy tắc tính lương.';
      state.loading = false;
      render();
    }
  }

  async function loadMyPayslip(seq) {
    try {
      const res = await callApi('getMyPayslip', 'my_payslip', { method: 'GET', payload: { ym: state.ym } });
      if (destroyed || seq !== loadSeq) return;
      state.myPayslipRes = res || null;
      state.loading = false;
      render();
    } catch (err) {
      if (destroyed || seq !== loadSeq) return;
      state.error = err?.message || 'Không thể tải Phiếu lương cá nhân.';
      state.myPayslipRes = null;
      state.loading = false;
      render();
    }
  }

  function guardDirtyNavigation(proceed) {
    if (state.activeTab === 'insurance' && getDirtyInsuranceEntries().length > 0) {
      state.pendingNavAction = proceed;
      render();
      return;
    }
    proceed();
  }

  /* ==================== ACTIONS ==================== */
  async function handleExportExcel() {
    if (state.busy) return;
    state.busy = true;
    render();
    try {
      const [spec, xlsxMod] = await Promise.all([
        callApi('exportPayrollWorkbook', 'export_payload', { method: 'GET', payload: { ym: state.ym } }),
        import('../../utils/OpsXlsxBuilder.js')
      ]);
      const sheets = Array.isArray(spec?.sheets) ? spec.sheets : [];
      if (sheets.length === 0) {
        throw new Error('Máy chủ không trả về dữ liệu bảng tính Excel.');
      }
      const coerce = xlsxMod.coerceAccountingNumberCell;
      const preparedSheets = sheets.map((s) => {
        const cols = Array.isArray(s.columns) ? s.columns : [];
        const numberKeys = new Set(cols.filter((c) => c.type === 'number').map((c) => c.key));
        const decimalKeys = new Set(cols.filter((c) => c.type === 'decimal').map((c) => c.key));
        const mappedRows = (Array.isArray(s.rows) ? s.rows : []).map((row) => {
          const out = { ...row };
          for (const k of numberKeys) {
            out[k] = coerce(row[k]);
          }
          for (const k of decimalKeys) {
            const raw = row[k];
            out[k] = (raw === null || raw === undefined || raw === '') ? null : (Number.isFinite(Number(raw)) ? Number(raw) : null);
          }
          return out;
        });
        let mappedSummary = null;
        if (s.summaryTopRow && typeof s.summaryTopRow === 'object') {
          mappedSummary = { ...s.summaryTopRow };
          for (const k of numberKeys) {
            if (mappedSummary[k] !== undefined) mappedSummary[k] = coerce(mappedSummary[k]);
          }
        }
        return {
          name: s.name || 'Sheet',
          columns: cols,
          rows: mappedRows,
          summaryTopRow: mappedSummary,
          freezeRows: Number.isInteger(s.freezeRows) ? s.freezeRows : 1
        };
      });
      const bytes = xlsxMod.buildOpsWorkbookXlsx({
        sheets: preparedSheets,
        canViewFinancialColumns: true,
        canViewNet: true,
        canViewCommission: true,
        canViewActualPaid: true
      });
      const fileName = spec?.filename || `TimesTravel_BangLuong_${state.ym}.xlsx`;
      xlsxMod.triggerXlsxDownload(bytes, fileName);
      showToast(`Đã xuất file Excel: ${fileName}`, 'mint');
    } catch (err) {
      showToast(`Xuất Excel thất bại: ${err?.message || 'Lỗi tạo tệp .xlsx'}`, 'red');
    } finally {
      state.busy = false;
      render();
    }
  }

  async function handleSyncAttendance() {
    if (state.busy || isRunClosed() || !state.perms.CJ || state.isReadOnly) return;
    state.busy = true;
    render();
    try {
      await callApi('syncPayrollFromAttendance', 'sync_from_attendance', {
        method: 'POST',
        payload: { ym: state.ym }
      });
      state.toast = { tone: 'mint', text: `Đã đồng bộ công đã chốt tháng ${formatYmVi(state.ym)} vào bảng lương nháp.` };
      await loadPayrollRun(++loadSeq);
    } catch (err) {
      showToast(`Đồng bộ công thất bại: ${err?.message || 'Chưa có kỳ công đã chốt'}`, 'red');
    } finally {
      state.busy = false;
      render();
    }
  }

  async function handleSeedPilotDemo() {
    if (state.busy || state.dataEnv !== 'pilot' || state.isReadOnly || !(state.perms.CI || state.perms.CJ)) return;
    state.busy = true;
    render();
    try {
      await callApi('seedPayrollPilotDemo', 'seed_pilot_demo', {
        method: 'POST',
        payload: { ym: state.ym }
      });
      state.toast = { tone: 'mint', text: `Đã nạp dữ liệu giả kiểm thử tháng ${formatYmVi(state.ym)} (môi trường Pilot).` };
      await loadActiveTabData(++loadSeq);
    } catch (err) {
      showToast(`Nạp dữ liệu giả thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'red');
    } finally {
      state.busy = false;
      render();
    }
  }

  async function handleSaveInsuranceBatch() {
    if (state.busy || isRunClosed() || state.isReadOnly || !(state.perms.CI || state.perms.CJ)) return;
    const dirty = getDirtyInsuranceEntries();
    if (dirty.length === 0) return;

    const entries = [];
    for (const { staffId, draft } of dirty) {
      const emp = draft.participatesInsurance ? parseNullableVndInput(draft.employerAmountVnd) : 0;
      const ee = draft.participatesInsurance ? parseNullableVndInput(draft.employeeAmountVnd) : 0;
      const adj = draft.participatesInsurance ? parseNullableVndInput(draft.adjustmentAmountVnd) : 0;
      if (Number.isNaN(emp) || Number.isNaN(ee) || Number.isNaN(adj)) {
        showToast(`Mã ${staffId}: số tiền bảo hiểm không hợp lệ.`, 'red');
        return;
      }
      if ((emp !== null && emp < 0) || (ee !== null && ee < 0)) {
        showToast(`Mã ${staffId}: tiền BH công ty chịu / NLĐ chịu không được âm.`, 'red');
        return;
      }
      entries.push({
        staffId,
        participatesInsurance: draft.participatesInsurance,
        employerPaysEmployeeShare: draft.employerPaysEmployeeShare,
        employerAmountVnd: emp,
        employeeAmountVnd: ee,
        adjustmentAmountVnd: adj,
        note: draft.note.trim()
      });
    }

    state.busy = true;
    render();
    try {
      await callApi('savePayrollInsuranceBatch', 'save_insurance_batch', {
        method: 'POST',
        payload: { ym: state.ym, entries }
      });
      state.toast = { tone: 'mint', text: `Đã lưu bảo hiểm cho ${entries.length} nhân sự tháng ${formatYmVi(state.ym)}.` };
      await loadInsurance(++loadSeq);
    } catch (err) {
      showToast(`Lưu bảo hiểm thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'red');
    } finally {
      state.busy = false;
      render();
    }
  }

  /* ==================== MODALS ==================== */
  function openModalFrame(titleText, subtitleText, bodyBuilder, footBuilder) {
    closeModal();
    const backdrop = el(doc, 'div', 'ops-prl-modal-backdrop');
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    const modal = el(doc, 'div', 'ops-prl-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'ops-prl-modal-head');
    const titleWrap = el(doc, 'div');
    titleWrap.appendChild(el(doc, 'h3', 'ops-prl-modal-title', titleText));
    if (subtitleText) titleWrap.appendChild(el(doc, 'p', 'ops-prl-subtitle', subtitleText));
    const closeBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--xs ops-prl-btn--ghost');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng hộp thoại');
    closeBtn.appendChild(makeSvgIcon(doc, 'close', 14));
    closeBtn.addEventListener('click', closeModal);
    head.append(titleWrap, closeBtn);

    const body = el(doc, 'div', 'ops-prl-modal-body');
    bodyBuilder(body);

    const foot = el(doc, 'div', 'ops-prl-modal-foot');
    footBuilder(foot);

    modal.append(head, body, foot);
    backdrop.appendChild(modal);
    page.appendChild(backdrop);
    activeModalBackdrop = backdrop;
  }

  function openClosePayrollConfirmModal() {
    if (!state.perms.CK || state.isReadOnly || isRunClosed() || state.summary?.canClose !== true) return;
    const totals = state.summary?.totals || {};
    const expectedVersion = Number(state.run?.version ?? state.run?.payrollVersion ?? 1);

    openModalFrame(
      `Chốt bảng lương tháng ${formatYmVi(state.ym)}`,
      `Phiên bản v${state.run?.payrollVersion || 1} (cập nhật #${expectedVersion}) - Khóa bất biến sau khi chốt`,
      (body) => {
        const warn = el(doc, 'div', 'ops-prl-banner ops-prl-banner--amber');
        warn.textContent = 'Sau khi chốt: bảng lương khóa bất biến, phát hành Phiếu lương cá nhân (CL) và sinh Đề nghị chi (ĐNC) ở trạng thái Chờ duyệt (actualPaid = 0, không ghi Đã chi ảo). Sai sót phát sinh sau này xử lý bằng Điều chỉnh chênh lệch kỳ sau.';
        body.appendChild(warn);

        const kv = el(doc, 'div', 'ops-prl-kv-grid');
        [
          ['Lương trước khấu trừ (J)', formatVnd(totals.grossSalaryVnd)],
          ['BH DN chịu', formatVnd(totals.companyInsuranceExpenseVnd)],
          ['Thực lĩnh (M)', formatVnd(totals.netPayVnd)],
          ['BH NLĐ khấu trừ (K)', formatVnd(totals.employeeInsuranceVnd)],
          ['BH phải nộp cơ quan BH', formatVnd(totals.agencyInsurancePayableVnd)],
          ['Tổng chi phí (J + BH DN)', formatVnd(totals.totalCompanyCostVnd)]
        ].forEach(([lbl, val]) => {
          const item = el(doc, 'div', 'ops-prl-kv');
          item.append(el(doc, 'span', '', lbl), el(doc, 'strong', '', val));
          kv.appendChild(item);
        });
        body.appendChild(kv);
      },
      (foot) => {
        const cancelBtn = el(doc, 'button', 'ops-prl-btn', 'Hủy');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', closeModal);

        const confirmBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--primary', 'Xác nhận chốt bảng lương');
        confirmBtn.type = 'button';
        confirmBtn.setAttribute('data-action', 'confirm-close-payroll');
        confirmBtn.addEventListener('click', async () => {
          confirmBtn.disabled = true;
          confirmBtn.textContent = 'Đang chốt...';
          try {
            await callApi('closePayrollRun', 'close_payroll_run', {
              method: 'POST',
              payload: { ym: state.ym, expectedVersion }
            });
            closeModal();
            state.toast = { tone: 'mint', text: `Đã chốt bảng lương tháng ${formatYmVi(state.ym)} (v${expectedVersion}) và tạo Đề nghị chi (Chờ duyệt).` };
            await loadPayrollRun(++loadSeq);
          } catch (err) {
            confirmBtn.disabled = false;
            confirmBtn.textContent = 'Xác nhận chốt bảng lương';
            showToast(`Chốt bảng lương thất bại: ${err?.message || 'Kiểm tra lại các mục chặn chốt'}`, 'red');
          }
        });
        foot.append(cancelBtn, confirmBtn);
      }
    );
  }

  function openAdjustmentModal(defaultStaffId = '') {
    if (!isRunClosed() || state.isReadOnly || !(state.perms.CK || state.perms.CJ)) return;
    const staffInp = el(doc, 'select', 'ops-prl-select');
    state.lines.forEach((l) => {
      const opt = el(doc, 'option', '', `${l.staffId} - ${l.name || l.staffId}`);
      opt.value = l.staffId;
      if (defaultStaffId && l.staffId === defaultStaffId) opt.selected = true;
      staffInp.appendChild(opt);
    });
    const deltaInp = el(doc, 'input', 'ops-prl-input');
    deltaInp.type = 'text';
    deltaInp.placeholder = 'Ví dụ: 500000 hoặc -200000';
    const targetYmInp = el(doc, 'input', 'ops-prl-input');
    targetYmInp.type = 'month';
    const reasonInp = el(doc, 'textarea', 'ops-prl-textarea');
    reasonInp.placeholder = 'Ghi rõ lý do điều chỉnh chênh lệch kỳ sau...';
    const errEl = el(doc, 'div', 'ops-prl-banner ops-prl-banner--red');
    errEl.hidden = true;

    openModalFrame(
      'Điều chỉnh chênh lệch kỳ sau',
      `Tham chiếu kỳ đã chốt ${formatYmVi(state.ym)} (v${state.run?.payrollVersion || 1})`,
      (body) => {
        const info = el(doc, 'div', 'ops-prl-banner ops-prl-banner--mint');
        info.textContent = 'Bảng lương đã chốt không được sửa đè. Mọi sai sót được ghi nhận thành bản ghi điều chỉnh bất biến cho kỳ sau.';
        const grid = el(doc, 'div', 'ops-prl-form-grid');

        const fStaff = el(doc, 'div', 'ops-prl-field');
        fStaff.append(el(doc, 'label', '', 'Nhân viên'), staffInp);
        const fTarget = el(doc, 'div', 'ops-prl-field');
        fTarget.append(el(doc, 'label', '', 'Kỳ áp dụng (tùy chọn)'), targetYmInp);
        const fDelta = el(doc, 'div', 'ops-prl-field is-full');
        fDelta.append(el(doc, 'label', '', 'Số tiền chênh lệch (VNĐ, âm hoặc dương)'), deltaInp);
        const fReason = el(doc, 'div', 'ops-prl-field is-full');
        fReason.append(el(doc, 'label', '', 'Lý do điều chỉnh (bắt buộc)'), reasonInp);

        grid.append(fStaff, fTarget, fDelta, fReason);
        body.append(info, grid, errEl);
      },
      (foot) => {
        const cancelBtn = el(doc, 'button', 'ops-prl-btn', 'Hủy');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', closeModal);

        const saveBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--primary', 'Lưu điều chỉnh');
        saveBtn.type = 'button';
        saveBtn.addEventListener('click', async () => {
          const delta = parseNullableVndInput(deltaInp.value);
          const reason = reasonInp.value.trim();
          if (delta === null || Number.isNaN(delta) || delta === 0) {
            errEl.hidden = false;
            errEl.textContent = 'Vui lòng nhập số tiền chênh lệch khác 0.';
            return;
          }
          if (!reason) {
            errEl.hidden = false;
            errEl.textContent = 'Vui lòng nhập lý do điều chỉnh.';
            return;
          }
          saveBtn.disabled = true;
          try {
            await callApi('createPayrollAdjustment', 'create_adjustment', {
              method: 'POST',
              payload: {
                ym: state.ym,
                payrollVersion: Number(state.run?.payrollVersion || 1),
                staffId: staffInp.value,
                deltaAmountVnd: delta,
                targetYm: targetYmInp.value || undefined,
                reason
              }
            });
            closeModal();
            state.toast = { tone: 'mint', text: `Đã tạo điều chỉnh chênh lệch cho ${staffInp.value}.` };
            await loadPayrollRun(++loadSeq);
          } catch (err) {
            errEl.hidden = false;
            errEl.textContent = err?.message || 'Không thể lưu điều chỉnh.';
            saveBtn.disabled = false;
          }
        });
        foot.append(cancelBtn, saveBtn);
      }
    );
  }

  function openRecordPaymentModal(ob) {
    if (state.isReadOnly || !state.perms.canRecordPayment) return;
    const rem = Number(ob.remainingToPayVnd ?? Math.max(0, Number(ob.amountVnd || 0) - Number(ob.paidVerifiedVnd || 0)));
    const txInp = el(doc, 'input', 'ops-prl-input');
    txInp.type = 'text';
    txInp.placeholder = 'Ví dụ: VCB-FT27020500123';
    const dateInp = el(doc, 'input', 'ops-prl-input');
    dateInp.type = 'date';
    dateInp.value = getTodayIsoVn();
    const amtInp = el(doc, 'input', 'ops-prl-input');
    amtInp.type = 'text';
    amtInp.value = rem > 0 ? String(Math.round(rem)) : '';
    const noteInp = el(doc, 'textarea', 'ops-prl-textarea');
    noteInp.placeholder = 'Số UNC / ghi chú sao kê...';
    const errEl = el(doc, 'div', 'ops-prl-banner ops-prl-banner--red');
    errEl.hidden = true;

    openModalFrame(
      'Ghi nhận đã chi (sao kê)',
      `${OBLIGATION_TYPE_LABELS[ob.obligationType] || ob.obligationType} · ${ob.staffName || ob.entityKey || ob.staffId || ''}`,
      (body) => {
        const kv = el(doc, 'div', 'ops-prl-kv-grid');
        [
          ['Tổng phải trả', formatVnd(ob.amountVnd)],
          ['Đã chi đối soát', formatVnd(ob.paidVerifiedVnd ?? 0)],
          ['Còn phải trả', formatVnd(rem)]
        ].forEach(([l, v]) => {
          const item = el(doc, 'div', 'ops-prl-kv');
          item.append(el(doc, 'span', '', l), el(doc, 'strong', '', v));
          kv.appendChild(item);
        });
        const grid = el(doc, 'div', 'ops-prl-form-grid');
        const fTx = el(doc, 'div', 'ops-prl-field');
        fTx.append(el(doc, 'label', '', 'Mã giao dịch ngân hàng (bankTxId) *'), txInp);
        const fDt = el(doc, 'div', 'ops-prl-field');
        fDt.append(el(doc, 'label', '', 'Ngày sao kê (statementDate) *'), dateInp);
        const fAmt = el(doc, 'div', 'ops-prl-field is-full');
        fAmt.append(el(doc, 'label', '', 'Số tiền đã chi (VNĐ) *'), amtInp);
        const fNote = el(doc, 'div', 'ops-prl-field is-full');
        fNote.append(el(doc, 'label', '', 'Ghi chú'), noteInp);
        grid.append(fTx, fDt, fAmt, fNote);
        body.append(kv, grid, errEl);
      },
      (foot) => {
        const cancelBtn = el(doc, 'button', 'ops-prl-btn', 'Hủy');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', closeModal);
        const saveBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--primary', 'Xác nhận đã chi');
        saveBtn.type = 'button';
        saveBtn.addEventListener('click', async () => {
          const bankTxId = txInp.value.trim();
          const statementDate = dateInp.value.trim();
          const amountVnd = parseNullableVndInput(amtInp.value);
          if (!bankTxId) {
            errEl.hidden = false;
            errEl.textContent = 'Bắt buộc nhập mã giao dịch ngân hàng (bankTxId).';
            return;
          }
          if (!isIsoDate(statementDate)) {
            errEl.hidden = false;
            errEl.textContent = 'Bắt buộc nhập ngày sao kê hợp lệ.';
            return;
          }
          if (amountVnd === null || Number.isNaN(amountVnd) || amountVnd <= 0) {
            errEl.hidden = false;
            errEl.textContent = 'Số tiền đã chi phải lớn hơn 0.';
            return;
          }
          if (amountVnd > rem) {
            errEl.hidden = false;
            errEl.textContent = `Số tiền vượt quá phần còn phải trả (${formatVnd(rem)}).`;
            return;
          }
          saveBtn.disabled = true;
          try {
            await callApi('recordPayrollObligationPayment', 'record_obligation_payment', {
              method: 'POST',
              payload: {
                obligationId: ob.docId || ob.id || ob.obligationId,
                obligationKey: ob.obligationKey,
                ym: state.ym,
                bankTxId,
                statementDate,
                amountVnd,
                note: noteInp.value.trim()
              }
            });
            closeModal();
            state.toast = { tone: 'mint', text: `Đã ghi nhận sao kê ${bankTxId} (${formatVnd(amountVnd)}).` };
            await loadPayrollRun(++loadSeq);
          } catch (err) {
            errEl.hidden = false;
            errEl.textContent = err?.message || 'Ghi nhận thanh toán thất bại.';
            saveBtn.disabled = false;
          }
        });
        foot.append(cancelBtn, saveBtn);
      }
    );
  }

  function openLineDetailModal(line) {
    const closed = isRunClosed();
    const canEdit = !closed && state.perms.CJ && !state.isReadOnly;
    const mi = line.monthlyInput || {};

    const addInp = el(doc, 'input', 'ops-prl-input');
    addInp.type = 'text';
    const rawAddScalar = mi.monthlyAdditionsVnd ?? line.monthlyAdditionsVnd ?? (typeof mi.monthlyAdditions === 'number' ? mi.monthlyAdditions : 0);
    addInp.value = nullableVndToInputValue(rawAddScalar);
    addInp.disabled = !canEdit;

    const dedInp = el(doc, 'input', 'ops-prl-input');
    dedInp.type = 'text';
    const rawDedScalar = mi.monthlyDeductionsVnd ?? line.monthlyDeductionsVnd ?? (typeof mi.monthlyDeductions === 'number' ? mi.monthlyDeductions : 0);
    dedInp.value = nullableVndToInputValue(rawDedScalar);
    dedInp.disabled = !canEdit;

    const pitInp = el(doc, 'input', 'ops-prl-input');
    pitInp.type = 'text';
    pitInp.placeholder = 'Nhập tay (nếu có)';
    pitInp.value = nullableVndToInputValue(mi.pitTaxVnd ?? line.pitTaxVnd);
    pitInp.disabled = !canEdit;

    const extraDedInp = el(doc, 'input', 'ops-prl-input');
    extraDedInp.type = 'text';
    extraDedInp.placeholder = 'Tạm ứng / phạt / khác';
    extraDedInp.value = nullableVndToInputValue(mi.otherExtraDeductionsVnd ?? line.otherExtraDeductionsVnd);
    extraDedInp.disabled = !canEdit;

    const netOverrideInp = el(doc, 'input', 'ops-prl-input');
    netOverrideInp.type = 'text';
    netOverrideInp.placeholder = 'Để trống nếu tính theo công thức';
    netOverrideInp.value = nullableVndToInputValue(mi.fixedNetPayOverride ?? (line.isNetPayOverridden ? line.netPayM : null));
    netOverrideInp.disabled = !canEdit;

    const otSrc = (mi.overtimeByDayType && typeof mi.overtimeByDayType === 'object')
      ? mi.overtimeByDayType
      : (line.overtimeByDayType && typeof line.overtimeByDayType === 'object' ? line.overtimeByDayType : {});
    const otInputs = {};
    OT_DAY_TYPES.forEach((dt) => {
      const inp = el(doc, 'input', 'ops-prl-input');
      inp.type = 'text';
      inp.placeholder = '0';
      inp.value = otSrc[dt.key] !== undefined && otSrc[dt.key] !== null ? String(otSrc[dt.key]) : '';
      inp.disabled = !canEdit;
      otInputs[dt.key] = inp;
    });

    const noteInp = el(doc, 'textarea', 'ops-prl-textarea');
    noteInp.value = String(mi.notes ?? line.notes ?? '');
    noteInp.placeholder = 'Ghi chú / lý do điều chỉnh tháng...';
    noteInp.disabled = !canEdit;

    const errEl = el(doc, 'div', 'ops-prl-banner ops-prl-banner--red');
    errEl.hidden = true;

    const cleanRole = cleanStaffRoleUi(line);
    const effPayType = resolveEffectivePayTypeUi(line);
    const payLabel = formatPayTypeLabelUi(line);
    const subParts = [getCostUnitLabel(line.costCenterOffice)];
    if (cleanRole) subParts.push(cleanRole);
    subParts.push(payLabel, `Kỳ ${formatYmVi(state.ym)}`);

    openModalFrame(
      `${line.staffId} - ${line.name || line.staffId}`,
      subParts.join(' · '),
      (body) => {
        const kv = el(doc, 'div', 'ops-prl-kv-grid');
        const isMissingRuleLine = line.ruleStatus === 'MISSING_RULE';
        [
          ['Công hưởng / chuẩn (E/F - khóa)', effPayType === 'fixed' || isNonAttendanceStaffUi(line) ? 'Không chấm công (Cố định)' : `${formatDaysVi(line.paidDaysE)} / ${formatDaysVi(line.standardDaysF)}`],
          ['Lương cơ bản (G)', isMissingRuleLine ? '—' : formatVnd(line.baseSalaryG)],
          ['Lương công / cố định (H)', isMissingRuleLine ? '—' : formatVnd(line.timeSalaryH)],
          ['Phụ cấp bổ sung (I)', isMissingRuleLine ? '—' : formatVnd(line.allowancesI)],
          ['Tiền làm thêm', isMissingRuleLine ? '—' : (line.overtimeStatus === 'MISSING_OT_RULE' ? 'Chờ quy tắc' : formatVnd(line.overtimePay))],
          ['Tổng lương gộp (J)', isMissingRuleLine ? '—' : formatVnd(line.grossSalaryJ)],
          ['BH NLĐ khấu trừ (K)', line.insuranceStatus === 'UNENTERED' ? 'Chưa nhập' : (isMissingRuleLine ? '—' : formatVnd(line.employeeInsuranceK))],
          ['BH DN chịu', line.insuranceStatus === 'UNENTERED' ? 'Chưa nhập' : (isMissingRuleLine ? '—' : formatVnd(line.companyInsuranceExpenseVnd))],
          ['Thực lĩnh (M)', isMissingRuleLine ? '—' : formatVnd(line.netPayM)]
        ].forEach(([l, v]) => {
          const item = el(doc, 'div', 'ops-prl-kv');
          item.append(el(doc, 'span', '', l), el(doc, 'strong', '', v));
          kv.appendChild(item);
        });
        body.appendChild(kv);

        if (Array.isArray(line.segmentBreakdown) && line.segmentBreakdown.length > 0) {
          const segBox = el(doc, 'div', 'ops-prl-subbox');
          segBox.appendChild(el(doc, 'h4', 'ops-prl-subbox-title', 'Tách giai đoạn lương trong tháng (11A)'));
          line.segmentBreakdown.forEach((sb) => {
            segBox.appendChild(el(doc, 'div', 'ops-prl-field-hint',
              `${formatIsoDateVi(sb.effectiveFrom || sb.fromDate)} - ${formatIsoDateVi(sb.effectiveTo || sb.toDate)}: ${formatDaysVi(sb.segmentPaidDays ?? sb.days)} công x ${formatVnd(sb.baseSalaryVnd)} x ${sb.probationRate ?? 1} = ${formatVnd(sb.amountVnd)}`));
          });
          body.appendChild(segBox);
        }

        if (Array.isArray(line.warnings) && line.warnings.length > 0) {
          const wBox = el(doc, 'div', 'ops-prl-banner ops-prl-banner--amber');
          wBox.textContent = line.warnings.map((w) => (typeof w === 'object' ? (w.message || w.code) : String(w))).join(' | ');
          body.appendChild(wBox);
        }

        const editBox = el(doc, 'div', 'ops-prl-subbox');
        editBox.appendChild(el(doc, 'h4', 'ops-prl-subbox-title', canEdit
          ? 'Nhập điều chỉnh tháng (không sửa được công E/F)'
          : 'Chi tiết điều chỉnh tháng (chỉ xem)'));

        const grid = el(doc, 'div', 'ops-prl-form-grid');
        const addF = el(doc, 'div', 'ops-prl-field');
        addF.append(el(doc, 'label', '', 'Cộng thêm tháng (VNĐ)'), addInp);
        const dedF = el(doc, 'div', 'ops-prl-field');
        dedF.append(el(doc, 'label', '', 'Khấu trừ khác tháng (VNĐ)'), dedInp);
        const pitF = el(doc, 'div', 'ops-prl-field');
        pitF.append(el(doc, 'label', '', 'Thuế TNCN nhập tay (12A)'), pitInp);
        const extraF = el(doc, 'div', 'ops-prl-field');
        extraF.append(el(doc, 'label', '', 'Khấu trừ bổ sung / tạm ứng (12A)'), extraDedInp);
        const ovF = el(doc, 'div', 'ops-prl-field is-full');
        ovF.append(
          el(doc, 'label', '', 'Ghi đè thực lĩnh cố định (2B - tùy chọn)'),
          netOverrideInp,
          el(doc, 'span', 'ops-prl-field-hint', 'Chỉ áp dụng khi nhân sự lương cố định / riêng cần ấn định thực lĩnh tháng này.')
        );
        grid.append(addF, dedF, pitF, extraF, ovF);
        editBox.appendChild(grid);

        const otTitle = el(doc, 'h4', 'ops-prl-subbox-title', 'Phân loại công làm thêm theo loại ngày (4A)');
        const otGrid = el(doc, 'div', 'ops-prl-form-grid');
        OT_DAY_TYPES.forEach((dt) => {
          const f = el(doc, 'div', 'ops-prl-field');
          f.append(el(doc, 'label', '', `${dt.label} (luật tối thiểu ${dt.legalMin}x)`), otInputs[dt.key]);
          otGrid.appendChild(f);
        });
        editBox.append(otTitle, otGrid);

        const noteF = el(doc, 'div', 'ops-prl-field');
        noteF.append(el(doc, 'label', '', 'Ghi chú / lý do'), noteInp);
        editBox.appendChild(noteF);

        body.append(editBox, errEl);
      },
      (foot) => {
        if (closed && !state.isReadOnly && (state.perms.CK || state.perms.CJ)) {
          const adjBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--amber', 'Điều chỉnh chênh lệch kỳ sau');
          adjBtn.type = 'button';
          adjBtn.addEventListener('click', () => openAdjustmentModal(line.staffId));
          foot.appendChild(adjBtn);
        }
        const closeBtn = el(doc, 'button', 'ops-prl-btn', 'Đóng');
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', closeModal);
        foot.appendChild(closeBtn);

        if (canEdit) {
          const saveBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--primary', 'Lưu điều chỉnh tháng');
          saveBtn.type = 'button';
          saveBtn.addEventListener('click', async () => {
            const monthlyAdditionsVnd = parseNullableVndInput(addInp.value) ?? 0;
            const monthlyDeductionsVnd = parseNullableVndInput(dedInp.value) ?? 0;
            const pitTaxVnd = parseNullableVndInput(pitInp.value);
            const otherExtraDeductionsVnd = parseNullableVndInput(extraDedInp.value);
            const fixedNetPayOverride = parseNullableVndInput(netOverrideInp.value);

            if ([monthlyAdditionsVnd, monthlyDeductionsVnd, pitTaxVnd, otherExtraDeductionsVnd, fixedNetPayOverride].some((v) => Number.isNaN(v))) {
              errEl.hidden = false;
              errEl.textContent = 'Một hoặc nhiều trường số tiền không hợp lệ.';
              return;
            }
            const overtimeByDayType = {};
            for (const dt of OT_DAY_TYPES) {
              const v = parseNullableDecimalInput(otInputs[dt.key].value);
              if (Number.isNaN(v) || (v !== null && v < 0)) {
                errEl.hidden = false;
                errEl.textContent = `Số công làm thêm "${dt.label}" không hợp lệ.`;
                return;
              }
              if (v !== null && v > 0) overtimeByDayType[dt.key] = v;
            }

            saveBtn.disabled = true;
            try {
              await callApi('savePayrollMonthlyInputs', 'save_monthly_inputs', {
                method: 'POST',
                payload: {
                  ym: state.ym,
                  staffId: line.staffId,
                  monthlyAdditionsVnd,
                  monthlyDeductionsVnd,
                  pitTaxVnd,
                  otherExtraDeductionsVnd,
                  fixedNetPayOverride,
                  overtimeByDayType,
                  notes: noteInp.value.trim()
                }
              });
              closeModal();
              state.toast = { tone: 'mint', text: `Đã cập nhật điều chỉnh tháng cho ${line.staffId}.` };
              await loadPayrollRun(++loadSeq);
            } catch (err) {
              errEl.hidden = false;
              errEl.textContent = err?.message || 'Không thể lưu điều chỉnh tháng.';
              saveBtn.disabled = false;
            }
          });
          foot.appendChild(saveBtn);
        }
      }
    );
  }

  /* ==================== TAB 1: BẢNG LƯƠNG (IMG_40 / IMG_41 / IMG_46) ==================== */
  function getCloseBlockReasons() {
    const reasons = [];
    const s = state.summary;
    if (isRunClosed()) return ['Bảng lương kỳ này đã chốt bất biến.'];
    if (!state.attendanceLocked && !state.run?.isTestSample) {
      reasons.push('Chưa có kỳ chấm công đã chốt cho tháng này.');
    }
    if (!s || Number(s.totalLines || state.lines.length) === 0) {
      reasons.push('Chưa có dòng lương nào trong kỳ.');
    } else {
      if (s.missingRuleCount > 0) reasons.push(`Thiếu quy tắc lương: ${s.missingRuleCount} nhân viên.`);
      if (s.invalidSegmentsCount > 0) reasons.push(`Đoạn ngày lương không hợp lệ: ${s.invalidSegmentsCount} nhân viên.`);
      if (s.missingOtRuleCount > 0) reasons.push(`Thiếu quy tắc làm thêm: ${s.missingOtRuleCount} nhân viên.`);
      if (s.unenteredInsuranceCount > 0) reasons.push(`Chưa nhập bảo hiểm: ${s.unenteredInsuranceCount} nhân viên.`);
      if (s.canClose !== true && reasons.length === 0) reasons.push('Còn dòng chưa đủ dữ liệu để chốt.');
    }
    return reasons;
  }

  function renderPayrollTab(container) {
    const closed = isRunClosed();
    const s = state.summary || {
      totals: {},
      missingRuleCount: 0,
      missingOtRuleCount: 0,
      unenteredInsuranceCount: 0,
      invalidSegmentsCount: 0,
      overStandardDaysCount: 0,
      canClose: false
    };
    const totals = s.totals || {};
    const filteredLines = filterRowsByOfficeAndQuery(state.lines);
    const closeReasons = getCloseBlockReasons();
    const canClickClose = state.perms.CK && !state.isReadOnly && !closed && s.canClose === true;

    // Toolbar
    const bar = el(doc, 'div', 'ops-prl-toolbar');
    bar.append(buildMonthInput(), buildOfficeSelect(), buildSearchInput());
    bar.appendChild(el(doc, 'div', 'ops-prl-toolbar-spacer'));

    if (state.perms.CH) {
      const exportBtn = el(doc, 'button', 'ops-prl-btn');
      exportBtn.type = 'button';
      exportBtn.setAttribute('data-action', 'export-payroll-excel');
      exportBtn.disabled = state.busy;
      exportBtn.append(makeSvgIcon(doc, 'download', 14), el(doc, 'span', '', 'Xuất Excel'));
      exportBtn.addEventListener('click', handleExportExcel);
      bar.appendChild(exportBtn);
    }

    if (!closed && state.perms.CJ && !state.isReadOnly) {
      const syncBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--ghost');
      syncBtn.type = 'button';
      syncBtn.disabled = state.busy;
      syncBtn.setAttribute('data-action', 'sync-attendance-payroll');
      syncBtn.append(makeSvgIcon(doc, 'refresh', 14), el(doc, 'span', '', 'Đồng bộ công'));
      syncBtn.addEventListener('click', handleSyncAttendance);
      bar.appendChild(syncBtn);
    }

    if (state.dataEnv === 'pilot' && !closed && !state.isReadOnly && (state.perms.CI || state.perms.CJ)) {
      const seedBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--amber');
      seedBtn.type = 'button';
      seedBtn.disabled = state.busy;
      seedBtn.setAttribute('data-action', 'seed-payroll-pilot-demo');
      seedBtn.textContent = 'Nạp dữ liệu giả';
      seedBtn.addEventListener('click', handleSeedPilotDemo);
      bar.appendChild(seedBtn);
    }

    if (closed && !state.isReadOnly && (state.perms.CK || state.perms.CJ)) {
      const adjBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--amber', 'Điều chỉnh chênh lệch kỳ sau');
      adjBtn.type = 'button';
      adjBtn.addEventListener('click', () => openAdjustmentModal(''));
      bar.appendChild(adjBtn);
    }

    // ONLY CK (Lan Anh) gets `Chốt bảng lương` — NO Founder approval button (IMG_47 obsolete!)
    if (state.perms.CK && !state.isReadOnly) {
      const closeBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--primary', closed ? 'Đã chốt bảng lương' : 'Chốt bảng lương');
      closeBtn.type = 'button';
      closeBtn.setAttribute('data-action', 'close-payroll-run');
      closeBtn.disabled = !canClickClose || state.busy;
      if (!canClickClose && closeReasons.length > 0) {
        closeBtn.title = closeReasons.join(' ');
      }
      closeBtn.addEventListener('click', openClosePayrollConfirmModal);
      bar.appendChild(closeBtn);
    }
    container.appendChild(bar);

    // 4 KPI Cards — show "Chưa đủ dữ liệu" (with missing counts) instead of misleading 0đ / —
    const totalStaffCount = state.lines.length;
    const missingRulesCount = Number(s.missingRuleCount || 0) + Number(s.invalidSegmentsCount || 0);
    const missingOtCount = Number(s.missingOtRuleCount || 0);
    const unenteredInsCount = Number(s.unenteredInsuranceCount || 0);
    const hasIncompleteRules = Boolean(
      s.hasIncompleteRules ?? (missingRulesCount > 0 || missingOtCount > 0)
    );
    const hasUnenteredIns = Boolean(
      s.hasUnenteredInsurance ?? (unenteredInsCount > 0)
    );
    const isGrossIncomplete = totalStaffCount === 0 || hasIncompleteRules || s.displayTotals?.grossSalaryVnd === null;
    const isInsIncomplete = totalStaffCount === 0 || hasUnenteredIns || s.displayTotals?.employeeInsuranceVnd === null;
    const isNetIncomplete = isGrossIncomplete || isInsIncomplete || s.displayTotals?.netPayVnd === null;

    const ruleSubLabel = totalStaffCount === 0
      ? 'Chưa có dữ liệu kỳ lương'
      : (missingRulesCount > 0
        ? `thiếu ${missingRulesCount}/${totalStaffCount} quy tắc`
        : (missingOtCount > 0 ? `thiếu ${missingOtCount}/${totalStaffCount} quy tắc OT` : `${totalStaffCount} nhân sự`));
    const insSubLabel = totalStaffCount === 0
      ? 'Chưa có dữ liệu kỳ lương'
      : (unenteredInsCount > 0 ? `chưa nhập ${unenteredInsCount}/${totalStaffCount} BH` : 'Khấu trừ cột K (nhập tay)');
    const netIncompleteParts = [];
    if (missingRulesCount > 0) netIncompleteParts.push(`thiếu ${missingRulesCount}/${totalStaffCount} quy tắc`);
    else if (missingOtCount > 0) netIncompleteParts.push(`thiếu ${missingOtCount}/${totalStaffCount} quy tắc OT`);
    if (unenteredInsCount > 0) netIncompleteParts.push(`chưa nhập ${unenteredInsCount}/${totalStaffCount} BH`);
    const netSubLabel = totalStaffCount === 0
      ? 'Chưa có dữ liệu kỳ lương'
      : (netIncompleteParts.length > 0 ? netIncompleteParts.join(' · ') : 'Tổng cột M');
    const compInsSubLabel = totalStaffCount === 0
      ? 'Chưa có dữ liệu kỳ lương'
      : (unenteredInsCount > 0 ? `chưa nhập ${unenteredInsCount}/${totalStaffCount} BH` : 'DN đóng (+ trả thay nếu có)');

    const kpiGrid = el(doc, 'div', 'ops-prl-kpi-grid');
    [
      {
        label: closed ? 'Lương gộp đã chốt' : 'Lương gộp tạm tính',
        value: isGrossIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(totals.grossSalaryVnd ?? 0),
        sub: ruleSubLabel,
        cls: ''
      },
      {
        label: 'BH người lao động',
        value: isInsIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(totals.employeeInsuranceVnd ?? 0),
        sub: insSubLabel,
        cls: ''
      },
      {
        label: closed ? 'Thực lĩnh đã chốt' : 'Thực lĩnh tạm tính',
        value: isNetIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(totals.netPayVnd ?? 0),
        sub: netSubLabel,
        cls: 'is-blush'
      },
      {
        label: 'BH công ty chịu',
        value: isInsIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(totals.companyInsuranceExpenseVnd ?? 0),
        sub: compInsSubLabel,
        cls: 'is-highlight'
      }
    ].forEach((k) => {
      const card = el(doc, 'div', `ops-prl-kpi-card ${k.cls}`.trim());
      card.append(
        el(doc, 'span', 'ops-prl-kpi-label', k.label),
        el(doc, 'strong', 'ops-prl-kpi-value', k.value),
        el(doc, 'span', 'ops-prl-kpi-sub', k.sub)
      );
      kpiGrid.appendChild(card);
    });
    container.appendChild(kpiGrid);

    // Warning strip & Status badges
    const warns = [];
    if (s.missingRuleCount > 0) warns.push(`Thiếu quy tắc lương: ${s.missingRuleCount} nhân viên`);
    if (s.invalidSegmentsCount > 0) warns.push(`Đoạn ngày lương lỗi: ${s.invalidSegmentsCount} nhân viên`);
    if (s.missingOtRuleCount > 0) warns.push(`Chưa đủ quy tắc làm thêm: ${s.missingOtRuleCount} nhân viên (Tổng tạm tính chưa gồm tiền làm thêm)`);
    if (s.unenteredInsuranceCount > 0) warns.push(`Bảo hiểm chưa nhập: ${s.unenteredInsuranceCount} nhân viên`);
    if (s.overStandardDaysCount > 0) warns.push(`Vượt công chuẩn (E > F -> tính G/F*E): ${s.overStandardDaysCount} nhân viên`);

    const strip = el(doc, 'div', `ops-prl-banner ${warns.length > 0 ? 'ops-prl-banner--amber' : 'ops-prl-banner--mint'}`);
    strip.appendChild(el(doc, 'span', '', warns.length > 0 ? warns.join(' | ') : 'Tất cả quy tắc lương, làm thêm và bảo hiểm đã đầy đủ cho kỳ này.'));

    const badges = el(doc, 'div', 'ops-prl-banner-badges');
    badges.appendChild(el(doc, 'span', `ops-prl-pill ${state.attendanceLocked ? 'ops-prl-pill--mint' : 'ops-prl-pill--amber'}`,
      state.attendanceLocked ? 'Công đã chốt' : 'Chờ công chốt'));
    badges.appendChild(el(doc, 'span', `ops-prl-pill ${closed ? 'ops-prl-pill--forest' : 'ops-prl-pill--gray'}`,
      closed ? `Lương đã chốt (v${state.run?.payrollVersion || 1})` : `Bản nháp (v${state.run?.payrollVersion || 1})`));
    if (state.run?.isTestSample) {
      badges.appendChild(el(doc, 'span', 'ops-prl-pill ops-prl-pill--amber', 'Dữ liệu mẫu kiểm thử'));
    }
    strip.appendChild(badges);
    container.appendChild(strip);

    // Desktop Table (IMG_40)
    if (filteredLines.length === 0) {
      container.appendChild(el(doc, 'div', 'ops-prl-empty', 'Chưa có dữ liệu bảng lương cho kỳ/bộ lọc đang chọn.'));
    } else {
      const card = el(doc, 'div', 'ops-prl-card');
      const wrap = el(doc, 'div', 'ops-prl-table-wrap is-responsive-cards');
      const tbl = el(doc, 'table', 'ops-prl-table');
      const thead = el(doc, 'thead');
      const hr = el(doc, 'tr');
      [
        ['Nhân viên', ''],
        ['Văn phòng báo cáo', ''],
        ['Công hưởng / chuẩn', 'is-center'],
        ['Công làm thêm', 'is-center'],
        ['Lương cơ bản', 'is-num'],
        ['Lương theo công/cố định', 'is-num'],
        ['Phụ cấp bổ sung', 'is-num'],
        ['Tiền làm thêm', 'is-num'],
        ['Tổng lương', 'is-num'],
        ['BH NLĐ', 'is-num'],
        ['Trừ khác', 'is-num'],
        ['Thực lĩnh', 'is-num'],
        ['Chi tiết', 'is-center']
      ].forEach(([label, cls]) => {
        hr.appendChild(el(doc, 'th', cls, label));
      });
      thead.appendChild(hr);

      const tbody = el(doc, 'tbody');
      filteredLines.forEach((line) => {
        const isMissingRule = line.ruleStatus === 'MISSING_RULE';
        const isNoAtt = isNonAttendanceStaffUi(line);
        const effPayType = resolveEffectivePayTypeUi(line);
        const cleanRole = cleanStaffRoleUi(line);
        const tr = el(doc, 'tr', 'is-clickable');
        tr.addEventListener('click', () => openLineDetailModal(line));

        const tdStaff = el(doc, 'td');
        const subTokens = [line.staffId];
        if (cleanRole) subTokens.push(cleanRole);
        subTokens.push(formatPayTypeLabelUi(line));
        tdStaff.append(
          el(doc, 'span', 'ops-prl-staff-main', line.name || line.staffId),
          el(doc, 'span', 'ops-prl-staff-sub', subTokens.join(' · '))
        );
        if (isMissingRule) {
          tdStaff.appendChild(el(doc, 'span', 'ops-prl-pill ops-prl-pill--amber', 'Thiếu quy tắc lương'));
        }
        const tdOff = el(doc, 'td', '', getCostUnitLabel(line.costCenterOffice));
        const tdDays = el(doc, 'td', 'is-center', (effPayType === 'fixed' || isNoAtt)
          ? 'Không chấm công'
          : `${formatDaysVi(line.paidDaysE)}/${formatDaysVi(line.standardDaysF)}`);
        const tdOtDays = el(doc, 'td', 'is-center', isNoAtt ? '—' : formatDaysVi(line.overtimeDays));
        const tdBase = el(doc, 'td', 'is-num', isMissingRule ? '—' : formatVndPlain(line.baseSalaryG));
        const tdTime = el(doc, 'td', 'is-num', isMissingRule ? '—' : formatVndPlain(line.timeSalaryH));
        const tdAllow = el(doc, 'td', 'is-num', isMissingRule ? '—' : formatVndPlain(line.allowancesI));

        const tdOtPay = el(doc, 'td', 'is-num');
        if (isMissingRule) {
          tdOtPay.textContent = '—';
        } else if (line.overtimeStatus === 'MISSING_OT_RULE') {
          tdOtPay.appendChild(el(doc, 'span', 'ops-prl-pill ops-prl-pill--amber', 'Chờ quy tắc'));
        } else {
          tdOtPay.textContent = formatVndPlain(line.overtimePay, { fallback: '0' });
        }

        const tdGross = el(doc, 'td', 'is-num');
        tdGross.appendChild(el(doc, 'strong', '', isMissingRule ? '—' : formatVndPlain(line.grossSalaryJ)));

        const tdInsEe = el(doc, 'td', 'is-num');
        if (line.insuranceStatus === 'UNENTERED') {
          tdInsEe.appendChild(el(doc, 'span', 'ops-prl-pill ops-prl-pill--amber', 'Chưa nhập'));
        } else if (isMissingRule) {
          tdInsEe.textContent = '—';
        } else {
          tdInsEe.textContent = formatVndPlain(line.employeeInsuranceK, { fallback: '0' });
        }

        const tdDed = el(doc, 'td', 'is-num', isMissingRule ? '—' : formatVndPlain(line.otherDeductionsL, { fallback: '0' }));
        const tdNet = el(doc, 'td', 'is-num');
        tdNet.appendChild(el(doc, 'strong', '', isMissingRule ? '—' : formatVndPlain(line.netPayM)));

        const tdAct = el(doc, 'td', 'is-center');
        const detBtn = el(doc, 'button', 'ops-prl-btn--link', 'Chi tiết');
        detBtn.type = 'button';
        detBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openLineDetailModal(line);
        });
        tdAct.appendChild(detBtn);

        tr.append(tdStaff, tdOff, tdDays, tdOtDays, tdBase, tdTime, tdAllow, tdOtPay, tdGross, tdInsEe, tdDed, tdNet, tdAct);
        tbody.appendChild(tr);
      });
      tbl.append(thead, tbody);
      wrap.appendChild(tbl);
      card.appendChild(wrap);
      card.appendChild(el(doc, 'p', 'ops-prl-footnote',
        'Không chấm công -> tính theo quy tắc riêng (ví dụ lương cố định). Thiếu quy tắc thì chưa chốt bảng lương. Không cộng trùng phần BH NLĐ vào chi phí công ty.'));
      container.appendChild(card);

      // Mobile Cards (IMG_41)
      const mList = el(doc, 'div', 'ops-prl-mobile-list');
      filteredLines.forEach((line) => {
        const isMissingRule = line.ruleStatus === 'MISSING_RULE';
        const isNoAtt = isNonAttendanceStaffUi(line);
        const effPayType = resolveEffectivePayTypeUi(line);
        const cleanRole = cleanStaffRoleUi(line);
        const mc = el(doc, 'div', 'ops-prl-mcard');
        const top = el(doc, 'div', 'ops-prl-mcard-top');
        const left = el(doc, 'div');
        const mSubTokens = [line.staffId];
        if (cleanRole) mSubTokens.push(cleanRole);
        mSubTokens.push(getCostUnitLabel(line.costCenterOffice));
        left.append(
          el(doc, 'span', 'ops-prl-staff-main', line.name || line.staffId),
          el(doc, 'span', 'ops-prl-staff-sub', mSubTokens.join(' · '))
        );
        const right = el(doc, 'div');
        right.append(
          el(doc, 'div', 'ops-prl-mcard-val', isMissingRule ? '—' : formatVnd(line.netPayM)),
          isMissingRule
            ? el(doc, 'span', 'ops-prl-pill ops-prl-pill--amber', 'Thiếu quy tắc lương')
            : el(doc, 'span', 'ops-prl-staff-sub', closed ? 'Thực lĩnh đã chốt' : 'Thực lĩnh tạm tính')
        );
        top.append(left, right);

        const foot = el(doc, 'div', 'ops-prl-mcard-foot');
        const infoTxt = el(doc, 'div');
        const dayStr = (effPayType === 'fixed' || isNoAtt)
          ? 'Không chấm công (Cố định)'
          : `Công ${formatDaysVi(line.paidDaysE)}/${formatDaysVi(line.standardDaysF)}`;
        const otStr = isNoAtt
          ? ''
          : (line.overtimeStatus === 'MISSING_OT_RULE'
            ? ' · Chờ quy tắc OT'
            : (Number(line.overtimeDays) > 0 ? ` · OT ${formatDaysVi(line.overtimeDays)}` : ' · Không làm thêm'));
        infoTxt.textContent = `${dayStr}${otStr}`;

        const detBtn = el(doc, 'button', 'ops-prl-btn--link');
        detBtn.type = 'button';
        detBtn.append(el(doc, 'span', '', 'Chi tiết'), makeSvgIcon(doc, 'chevron', 13));
        detBtn.addEventListener('click', () => openLineDetailModal(line));
        foot.append(infoTxt, detBtn);
        mc.append(top, foot);
        mList.appendChild(mc);
      });
      container.appendChild(mList);

      if (state.perms.CK && !state.isReadOnly) {
        const mSticky = el(doc, 'div', 'ops-prl-mobile-sticky-cta');
        const mCloseBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--primary', closed ? 'Đã chốt bảng lương' : 'Chốt bảng lương');
        mCloseBtn.type = 'button';
        mCloseBtn.disabled = !canClickClose || state.busy;
        if (!canClickClose && closeReasons.length > 0) mCloseBtn.title = closeReasons.join(' ');
        mCloseBtn.addEventListener('click', openClosePayrollConfirmModal);
        mSticky.appendChild(mCloseBtn);
        container.appendChild(mSticky);
      }
    }

    // IMG_46 4-Step Strip + 5-Row Reconciliation Summary Table + DNC Linkages
    renderReconciliationSection(container, s, closed);
  }

  function renderReconciliationSection(container, summary, closed) {
    const totals = summary?.totals || {};
    const verifiedSal = Number(totals.verifiedPaidSalaryVnd || 0);
    const verifiedIns = Number(totals.verifiedPaidInsuranceVnd || 0);
    const netTotal = Number(totals.netPayVnd || 0);
    const agencyInsTotal = Number(totals.agencyInsurancePayableVnd || 0);
    const allPaid = closed && verifiedSal >= netTotal && verifiedIns >= agencyInsTotal && (netTotal + agencyInsTotal > 0);

    const stepWrap = el(doc, 'div', 'ops-prl-steps');
    [
      { title: '1. Chốt công', sub: 'Kế toán tổng hợp · đủ 3 VP', cls: state.attendanceLocked ? 'is-done' : '' },
      { title: '2. Tính lương', sub: 'Theo quy tắc từng NV', cls: state.lines.length > 0 ? 'is-done' : '' },
      { title: '3. Chốt bảng lương', sub: 'Kế toán tổng hợp (CK) · khóa phiên bản', cls: closed ? 'is-done' : 'is-active' },
      { title: '4. Đối soát thực chi', sub: 'Sao kê ngân hàng · không ghi ảo', cls: allPaid ? 'is-done' : '' }
    ].forEach((st) => {
      const box = el(doc, 'div', `ops-prl-step ${st.cls}`.trim());
      box.append(el(doc, 'div', 'ops-prl-step-title', st.title), el(doc, 'div', 'ops-prl-step-sub', st.sub));
      stepWrap.appendChild(box);
    });
    container.appendChild(stepWrap);

    const ymVi = formatYmVi(state.ym);
    const recCard = el(doc, 'div', 'ops-prl-card');
    const recHead = el(doc, 'div', 'ops-prl-card-head');
    recHead.append(
      el(doc, 'h3', 'ops-prl-card-title', `Đối soát chi phí & thực chi kỳ ${ymVi}`),
      el(doc, 'span', 'ops-prl-pill ops-prl-pill--mint', 'Chuẩn IMG_46')
    );
    recCard.appendChild(recHead);

    const recWrap = el(doc, 'div', 'ops-prl-table-wrap');
    const recTbl = el(doc, 'table', 'ops-prl-table is-compact');
    const rh = el(doc, 'thead');
    const rhr = el(doc, 'tr');
    [
      [`Chỉ tiêu kỳ ${ymVi}`, ''],
      ['Chi phí dự kiến', 'is-num'],
      ['Phải trả còn lại', 'is-num'],
      ['Đã chi đối soát', 'is-num'],
      ['Kỳ chi phí', 'is-center']
    ].forEach(([l, c]) => rhr.appendChild(el(doc, 'th', c, l)));
    rh.appendChild(rhr);

    const rb = el(doc, 'tbody');
    const totalN = Number(summary?.totalLines ?? state.lines.length ?? 0);
    const missR = Number(summary?.missingRuleCount || 0) + Number(summary?.invalidSegmentsCount || 0);
    const missOt = Number(summary?.missingOtRuleCount || 0);
    const missIns = Number(summary?.unenteredInsuranceCount || 0);
    const recGrossIncomplete = totalN === 0
      || Boolean(summary?.hasIncompleteRules ?? (missR > 0 || missOt > 0))
      || summary?.displayTotals?.grossSalaryVnd === null;
    const recInsIncomplete = totalN === 0
      || Boolean(summary?.hasUnenteredInsurance ?? (missIns > 0))
      || summary?.displayTotals?.companyInsuranceExpenseVnd === null;
    const recNetIncomplete = recGrossIncomplete || recInsIncomplete || summary?.displayTotals?.netPayVnd === null;

    const ruleHint = missR > 0 ? `thiếu ${missR}/${totalN} quy tắc` : (missOt > 0 ? `thiếu ${missOt}/${totalN} quy tắc OT` : '');
    const insHint = missIns > 0 ? `chưa nhập ${missIns}/${totalN} BH` : '';
    const bothHint = [ruleHint, insHint].filter(Boolean).join(' · ');

    [
      {
        label: 'Lương trước khấu trừ',
        sub: recGrossIncomplete ? ruleHint : '',
        cost: recGrossIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(totals.grossSalaryVnd ?? 0),
        rem: '—',
        paid: '—',
        isTotal: false
      },
      {
        label: 'BH doanh nghiệp chịu',
        sub: recInsIncomplete ? insHint : '',
        cost: recInsIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(totals.companyInsuranceExpenseVnd ?? 0),
        rem: '—',
        paid: '—',
        isTotal: false
      },
      {
        label: 'Tiền lương thực lĩnh',
        sub: recNetIncomplete ? bothHint : '',
        cost: '—',
        rem: recNetIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(Math.max(0, netTotal - verifiedSal)),
        paid: (recNetIncomplete && verifiedSal === 0) ? 'Chưa đủ dữ liệu' : formatVnd(verifiedSal),
        isTotal: false
      },
      {
        label: 'BH phải nộp (DN + NLĐ)',
        sub: recInsIncomplete ? insHint : '',
        cost: '—',
        rem: recInsIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(Math.max(0, agencyInsTotal - verifiedIns)),
        paid: (recInsIncomplete && verifiedIns === 0) ? 'Chưa đủ dữ liệu' : formatVnd(verifiedIns),
        isTotal: false
      },
      {
        label: 'Tổng chi phí lương + BH DN',
        sub: recNetIncomplete ? bothHint : '',
        cost: recNetIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(totals.totalCompanyCostVnd ?? 0),
        rem: '—',
        paid: '—',
        isTotal: true
      }
    ].forEach((r) => {
      const tr = el(doc, 'tr', r.isTotal ? 'is-total-row' : '');
      const tdLbl = el(doc, 'td');
      tdLbl.appendChild(el(doc, 'span', '', r.label));
      if (r.sub) {
        tdLbl.appendChild(el(doc, 'span', 'ops-prl-staff-sub', r.sub));
      }
      tr.append(
        tdLbl,
        el(doc, 'td', 'is-num', r.cost),
        el(doc, 'td', 'is-num', r.rem),
        el(doc, 'td', 'is-num', r.paid),
        el(doc, 'td', 'is-center', ymVi)
      );
      rb.appendChild(tr);
    });
    recTbl.append(rh, rb);
    recWrap.appendChild(recTbl);
    recCard.appendChild(recWrap);
    recCard.appendChild(el(doc, 'p', 'ops-prl-footnote',
      'Phần NLĐ khấu trừ đã nằm trong lương gộp (không cộng trùng BH NLĐ); kỳ chi phí và ngày tiền ra ngân hàng tách riêng.'));
    container.appendChild(recCard);

    // Linked DNC / Obligations
    if (state.obligations.length > 0 || state.dncProposals.length > 0) {
      const obCard = el(doc, 'div', 'ops-prl-card');
      const obHead = el(doc, 'div', 'ops-prl-card-head');
      obHead.append(
        el(doc, 'h3', 'ops-prl-card-title', `Nghĩa vụ thanh toán & Đề nghị chi (ĐNC) kỳ ${ymVi}`),
        el(doc, 'span', 'ops-prl-pill ops-prl-pill--gray', `${state.obligations.length} khoản`)
      );
      obCard.appendChild(obHead);
      const obWrap = el(doc, 'div', 'ops-prl-table-wrap');
      const obTbl = el(doc, 'table', 'ops-prl-table is-compact');
      const oh = el(doc, 'thead');
      const ohr = el(doc, 'tr');
      [
        ['Khoản mục / Mã ĐNC', ''],
        ['Đơn vị chi phí', ''],
        ['Tổng phải trả', 'is-num'],
        ['Đã chi (sao kê)', 'is-num'],
        ['Còn phải trả', 'is-num'],
        ['Trạng thái', 'is-center'],
        ['Thao tác', 'is-center']
      ].forEach(([l, c]) => ohr.appendChild(el(doc, 'th', c, l)));
      oh.appendChild(ohr);
      const obBody = el(doc, 'tbody');
      state.obligations.forEach((ob) => {
        const paid = Number(ob.paidVerifiedVnd ?? ob.actualPaidVnd ?? 0);
        const total = Number(ob.amountVnd || 0);
        const rem = Number(ob.remainingToPayVnd ?? Math.max(0, total - paid));
        const dnc = state.dncProposals.find((d) => d.obligationId === (ob.docId || ob.id) || (ob.obligationKey && d.obligationKey === ob.obligationKey));
        const stKey = dnc?.status || ob.status || (paid >= total && total > 0 ? 'PAID' : (paid > 0 ? 'PARTIAL_PAID' : 'pending_approval'));
        const stLbl = dnc?.statusLabel || DNC_STATUS_LABELS[stKey] || stKey;
        const stCls = stKey === 'paid' || stKey === 'PAID' ? 'ops-prl-pill--mint' : (stKey === 'partial_paid' || stKey === 'PARTIAL_PAID' ? 'ops-prl-pill--blush' : 'ops-prl-pill--amber');

        const tr = el(doc, 'tr');
        const tdName = el(doc, 'td');
        tdName.append(
          el(doc, 'span', 'ops-prl-staff-main', `${OBLIGATION_TYPE_LABELS[ob.obligationType] || ob.obligationType} · ${ob.staffName || ob.entityKey || ob.staffId || ''}`),
          el(doc, 'span', 'ops-prl-staff-sub', dnc?.proposalNo || ob.proposalNo || ob.obligationKey || '')
        );
        const tdAct = el(doc, 'td', 'is-center');
        if (rem > 0 && state.perms.canRecordPayment && !state.isReadOnly) {
          const payBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--xs ops-prl-btn--forest', 'Ghi nhận đã chi (sao kê)');
          payBtn.type = 'button';
          payBtn.addEventListener('click', () => openRecordPaymentModal(ob));
          tdAct.appendChild(payBtn);
        } else {
          tdAct.textContent = rem === 0 ? 'Đã tất toán' : '—';
        }
        tr.append(
          tdName,
          el(doc, 'td', '', getCostUnitLabel(ob.costCenterOffice)),
          el(doc, 'td', 'is-num', formatVnd(total)),
          el(doc, 'td', 'is-num', formatVnd(paid)),
          el(doc, 'td', 'is-num', formatVnd(rem)),
          (() => { const td = el(doc, 'td', 'is-center'); td.appendChild(el(doc, 'span', `ops-prl-pill ${stCls}`, stLbl)); return td; })(),
          tdAct
        );
        obBody.appendChild(tr);
      });
      obTbl.append(oh, obBody);
      obWrap.appendChild(obTbl);
      obCard.appendChild(obWrap);
      container.appendChild(obCard);
    }

    if (state.adjustments.length > 0) {
      const adjCard = el(doc, 'div', 'ops-prl-card');
      const ah = el(doc, 'div', 'ops-prl-card-head');
      ah.appendChild(el(doc, 'h3', 'ops-prl-card-title', 'Lịch sử điều chỉnh chênh lệch kỳ sau'));
      adjCard.appendChild(ah);
      const list = el(doc, 'div', 'ops-prl-card-pad');
      const inner = el(doc, 'div', 'ops-prl-history-list');
      state.adjustments.forEach((a) => {
        inner.appendChild(el(doc, 'div', 'ops-prl-history-item',
          `${a.staffId || ''}: ${formatVnd(a.deltaAmountVnd ?? a.amountVnd)} · ${a.reason || ''}${a.targetYm ? ` (áp dụng ${formatYmVi(a.targetYm)})` : ''}`));
      });
      list.appendChild(inner);
      adjCard.appendChild(list);
      container.appendChild(adjCard);
    }
  }

  /* ==================== TAB 2: BẢO HIỂM (IMG_44 / IMG_45) ==================== */
  function renderInsuranceTab(container) {
    const closed = isRunClosed();
    const canEdit = !closed && !state.isReadOnly && (state.perms.CI || state.perms.CJ);
    const dirtyEntries = getDirtyInsuranceEntries();
    const filteredRows = filterRowsByOfficeAndQuery(state.insuranceRows);

    // Live KPI totals calculated from current drafts (updated in-place on typing without stealing focus)
    const kpiNodes = {};
    const kpiSubNodes = {};
    const kpiDefaultSubs = {
      company: 'DN đóng (+ trả thay nếu có)',
      employee: 'Trừ cột K bảng lương',
      agency: 'DN + NLĐ + điều chỉnh',
      paid: 'Có mã sao kê ngân hàng'
    };
    let saveBtn = null;
    const refreshInsuranceLiveUi = () => {
      let c = 0;
      let e = 0;
      let a = 0;
      let p = 0;
      let unentered = 0;
      const totalIns = state.insuranceRows.length;
      state.insuranceRows.forEach((r) => {
        const sid = String(r.staffId || '').trim().toUpperCase();
        const calc = computeInsRowDisplay(r, state.insuranceDrafts.get(sid));
        if (calc.statusCode === 'UNENTERED' || calc.companyExpense === null || calc.employeeDeduct === null || calc.agencyTotal === null) {
          unentered += 1;
        } else {
          c += calc.companyExpense;
          e += calc.employeeDeduct;
          a += calc.agencyTotal;
        }
        p += calc.paid;
      });
      const insIncomplete = totalIns === 0 || unentered > 0;
      const incompleteSub = totalIns === 0 ? 'Chưa có dữ liệu bảo hiểm' : `chưa nhập ${unentered}/${totalIns} BH`;
      if (kpiNodes.company) kpiNodes.company.textContent = insIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(c);
      if (kpiNodes.employee) kpiNodes.employee.textContent = insIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(e);
      if (kpiNodes.agency) kpiNodes.agency.textContent = insIncomplete ? 'Chưa đủ dữ liệu' : formatVnd(a);
      if (kpiNodes.paid) kpiNodes.paid.textContent = (insIncomplete && p === 0) ? 'Chưa đủ dữ liệu' : formatVnd(p);
      ['company', 'employee', 'agency', 'paid'].forEach((k) => {
        if (kpiSubNodes[k]) {
          kpiSubNodes[k].textContent = (insIncomplete && (k !== 'paid' || p === 0)) ? incompleteSub : kpiDefaultSubs[k];
        }
      });
      if (saveBtn) {
        const dirtyNow = getDirtyInsuranceEntries();
        saveBtn.textContent = dirtyNow.length > 0 ? `Lưu thay đổi (${dirtyNow.length})` : 'Lưu thay đổi';
        saveBtn.disabled = !canEdit || dirtyNow.length === 0 || state.busy;
      }
    };

    const bar = el(doc, 'div', 'ops-prl-toolbar');
    bar.append(buildMonthInput(), buildOfficeSelect(), buildSearchInput());
    bar.appendChild(el(doc, 'div', 'ops-prl-toolbar-spacer'));

    if (state.perms.CH) {
      const exportBtn = el(doc, 'button', 'ops-prl-btn');
      exportBtn.type = 'button';
      exportBtn.setAttribute('data-action', 'export-payroll-excel');
      exportBtn.disabled = state.busy;
      exportBtn.append(makeSvgIcon(doc, 'download', 14), el(doc, 'span', '', 'Xuất Excel'));
      exportBtn.addEventListener('click', handleExportExcel);
      bar.appendChild(exportBtn);
    }

    if (canEdit) {
      saveBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--primary',
        dirtyEntries.length > 0 ? `Lưu thay đổi (${dirtyEntries.length})` : 'Lưu thay đổi');
      saveBtn.type = 'button';
      saveBtn.setAttribute('data-action', 'save-insurance-batch');
      saveBtn.disabled = dirtyEntries.length === 0 || state.busy;
      saveBtn.addEventListener('click', handleSaveInsuranceBatch);
      bar.appendChild(saveBtn);
    }
    container.appendChild(bar);

    const kpiGrid = el(doc, 'div', 'ops-prl-kpi-grid');
    [
      { key: 'company', label: 'BH doanh nghiệp chịu', sub: kpiDefaultSubs.company, cls: '' },
      { key: 'employee', label: 'BH khấu trừ NLĐ', sub: kpiDefaultSubs.employee, cls: '' },
      { key: 'agency', label: 'Cần nộp cơ quan BH', sub: kpiDefaultSubs.agency, cls: 'is-blush' },
      { key: 'paid', label: 'Đã nộp (đối soát)', sub: kpiDefaultSubs.paid, cls: 'is-highlight' }
    ].forEach((k) => {
      const card = el(doc, 'div', `ops-prl-kpi-card ${k.cls}`.trim());
      const valEl = el(doc, 'strong', 'ops-prl-kpi-value', 'Chưa đủ dữ liệu');
      const subEl = el(doc, 'span', 'ops-prl-kpi-sub', k.sub);
      kpiNodes[k.key] = valEl;
      kpiSubNodes[k.key] = subEl;
      card.append(el(doc, 'span', 'ops-prl-kpi-label', k.label), valEl, subEl);
      kpiGrid.appendChild(card);
    });
    container.appendChild(kpiGrid);
    refreshInsuranceLiveUi();

    if (closed) {
      const cNote = el(doc, 'div', 'ops-prl-banner ops-prl-banner--mint');
      cNote.textContent = `Kỳ lương ${formatYmVi(state.ym)} đã chốt. Số bảo hiểm ở chế độ chỉ xem.`;
      container.appendChild(cNote);
    }

    if (filteredRows.length === 0) {
      container.appendChild(el(doc, 'div', 'ops-prl-empty', 'Không có dòng bảo hiểm phù hợp với bộ lọc.'));
      return;
    }

    const card = el(doc, 'div', 'ops-prl-card');
    const wrap = el(doc, 'div', 'ops-prl-table-wrap is-responsive-cards');
    const tbl = el(doc, 'table', 'ops-prl-table');
    const thead = el(doc, 'thead');
    const hr = el(doc, 'tr');
    [
      ['Nhân viên', ''],
      ['Văn phòng', ''],
      ['Không tham gia', 'is-center'],
      ['Công ty chịu', 'is-num'],
      ['NLĐ chịu', 'is-num'],
      ['DN đóng thay NLĐ', 'is-center'],
      ['Truy thu / điều chỉnh', 'is-num'],
      ['Tổng phải nộp', 'is-num'],
      ['Đã nộp', 'is-num'],
      ['Còn phải nộp', 'is-num'],
      ['Trạng thái', 'is-center']
    ].forEach(([l, c]) => hr.appendChild(el(doc, 'th', c, l)));
    thead.appendChild(hr);

    const tbody = el(doc, 'tbody');
    filteredRows.forEach((row) => {
      const sid = String(row.staffId || '').trim().toUpperCase();
      const draft = state.insuranceDrafts.get(sid) || makeInsuranceDraftFromRow(row);
      const orig = state.insuranceOriginal.get(sid);
      const isDirty = Boolean(orig && !isInsuranceDraftEqual(draft, orig));
      const calc = computeInsRowDisplay(row, draft);

      const tr = el(doc, 'tr', isDirty ? 'is-dirty' : '');
      const tdStaff = el(doc, 'td');
      tdStaff.append(el(doc, 'span', 'ops-prl-staff-main', row.name || sid), el(doc, 'span', 'ops-prl-staff-sub', sid));

      const notPartChk = el(doc, 'input');
      notPartChk.type = 'checkbox';
      notPartChk.checked = !draft.participatesInsurance;
      notPartChk.disabled = !canEdit;
      notPartChk.addEventListener('change', () => {
        draft.participatesInsurance = !notPartChk.checked;
        state.insuranceDrafts.set(sid, draft);
        render();
      });
      const tdNotPart = el(doc, 'td', 'is-center');
      tdNotPart.appendChild(notPartChk);

      const tdAgency = el(doc, 'td', 'is-num', calc.agencyTotal === null ? 'Chưa nhập' : formatVndPlain(calc.agencyTotal));
      const tdPaid = el(doc, 'td', 'is-num', formatVndPlain(calc.paid));
      const tdRem = el(doc, 'td', 'is-num', calc.remaining === null ? 'Chưa nhập' : formatVndPlain(calc.remaining));
      const tdSt = el(doc, 'td', 'is-center');
      const stPillEl = el(doc, 'span', `ops-prl-pill ${calc.pillClass}`, calc.statusLabel);
      tdSt.appendChild(stPillEl);

      const syncRowDisplay = () => {
        const nextCalc = computeInsRowDisplay(row, draft);
        const nowDirty = Boolean(orig && !isInsuranceDraftEqual(draft, orig));
        tr.className = nowDirty ? 'is-dirty' : '';
        tdAgency.textContent = nextCalc.agencyTotal === null ? 'Chưa nhập' : formatVndPlain(nextCalc.agencyTotal);
        tdPaid.textContent = formatVndPlain(nextCalc.paid);
        tdRem.textContent = nextCalc.remaining === null ? 'Chưa nhập' : formatVndPlain(nextCalc.remaining);
        stPillEl.className = `ops-prl-pill ${nextCalc.pillClass}`;
        stPillEl.textContent = nextCalc.statusLabel;
        refreshInsuranceLiveUi();
      };

      const makeNumCell = (fieldKey, disabledExtra) => {
        const td = el(doc, 'td', 'is-num');
        const inp = el(doc, 'input', 'ops-prl-num-input');
        inp.type = 'text';
        inp.placeholder = 'Chưa nhập';
        inp.value = draft[fieldKey];
        inp.disabled = !canEdit || disabledExtra;
        inp.addEventListener('input', () => {
          draft[fieldKey] = inp.value;
          state.insuranceDrafts.set(sid, draft);
          syncRowDisplay();
        });
        td.appendChild(inp);
        return td;
      };

      const dnChk = el(doc, 'input');
      dnChk.type = 'checkbox';
      dnChk.checked = draft.employerPaysEmployeeShare;
      dnChk.disabled = !canEdit || !draft.participatesInsurance;
      dnChk.addEventListener('change', () => {
        draft.employerPaysEmployeeShare = dnChk.checked;
        state.insuranceDrafts.set(sid, draft);
        render();
      });
      const tdDn = el(doc, 'td', 'is-center');
      tdDn.appendChild(dnChk);

      tr.append(
        tdStaff,
        el(doc, 'td', '', getCostUnitLabel(row.costCenterOffice)),
        tdNotPart,
        makeNumCell('employerAmountVnd', !draft.participatesInsurance),
        makeNumCell('employeeAmountVnd', !draft.participatesInsurance),
        tdDn,
        makeNumCell('adjustmentAmountVnd', !draft.participatesInsurance),
        tdAgency,
        tdPaid,
        tdRem,
        tdSt
      );
      tbody.appendChild(tr);
    });
    tbl.append(thead, tbody);
    wrap.appendChild(tbl);
    card.appendChild(wrap);
    card.appendChild(el(doc, 'p', 'ops-prl-footnote',
      'Quy tắc 6B: Số bảo hiểm nhập tay theo chứng từ kế toán (không tự nhân tỷ lệ). Ô trống hiển thị "Chưa nhập", không tự điền 0. Không cộng trùng phần NLĐ vào chi phí công ty.'));
    container.appendChild(card);

    // Mobile Cards (IMG_45)
    const mList = el(doc, 'div', 'ops-prl-mobile-list');
    filteredRows.forEach((row) => {
      const sid = String(row.staffId || '').trim().toUpperCase();
      const draft = state.insuranceDrafts.get(sid) || makeInsuranceDraftFromRow(row);
      const orig = state.insuranceOriginal.get(sid);
      const isDirty = Boolean(orig && !isInsuranceDraftEqual(draft, orig));
      const calc = computeInsRowDisplay(row, draft);

      const mc = el(doc, 'div', `ops-prl-mcard ${isDirty ? 'is-dirty' : ''}`.trim());
      const top = el(doc, 'div', 'ops-prl-mcard-top');
      const left = el(doc, 'div');
      left.append(el(doc, 'span', 'ops-prl-staff-main', row.name || sid), el(doc, 'span', 'ops-prl-staff-sub', `${sid} · ${getCostUnitLabel(row.costCenterOffice)}`));
      const right = el(doc, 'div');
      const mValEl = el(doc, 'div', 'ops-prl-mcard-val', calc.agencyTotal === null ? 'Chưa nhập' : formatVnd(calc.agencyTotal));
      const mPillEl = el(doc, 'span', `ops-prl-pill ${calc.pillClass}`, calc.statusLabel);
      right.append(mValEl, mPillEl);
      top.append(left, right);

      const grid = el(doc, 'div', 'ops-prl-mcard-grid');
      const addMField = (label, key, dis) => {
        const f = el(doc, 'div', 'ops-prl-mcard-field');
        const inp = el(doc, 'input', 'ops-prl-num-input');
        inp.type = 'text';
        inp.placeholder = 'Chưa nhập';
        inp.value = draft[key];
        inp.disabled = !canEdit || dis;
        inp.addEventListener('input', () => {
          draft[key] = inp.value;
          state.insuranceDrafts.set(sid, draft);
          const nextCalc = computeInsRowDisplay(row, draft);
          const nowDirty = Boolean(orig && !isInsuranceDraftEqual(draft, orig));
          mc.className = `ops-prl-mcard ${nowDirty ? 'is-dirty' : ''}`.trim();
          mValEl.textContent = nextCalc.agencyTotal === null ? 'Chưa nhập' : formatVnd(nextCalc.agencyTotal);
          mPillEl.className = `ops-prl-pill ${nextCalc.pillClass}`;
          mPillEl.textContent = nextCalc.statusLabel;
          refreshInsuranceLiveUi();
        });
        f.append(el(doc, 'label', '', label), inp);
        grid.appendChild(f);
      };
      addMField('Công ty chịu', 'employerAmountVnd', !draft.participatesInsurance);
      addMField('NLĐ chịu', 'employeeAmountVnd', !draft.participatesInsurance);
      addMField('Truy thu / điều chỉnh', 'adjustmentAmountVnd', !draft.participatesInsurance);

      const flags = el(doc, 'div', 'ops-prl-mcard-foot');
      const lblNot = el(doc, 'label', 'ops-prl-check-label');
      const cNot = el(doc, 'input');
      cNot.type = 'checkbox';
      cNot.checked = !draft.participatesInsurance;
      cNot.disabled = !canEdit;
      cNot.addEventListener('change', () => {
        draft.participatesInsurance = !cNot.checked;
        state.insuranceDrafts.set(sid, draft);
        render();
      });
      lblNot.append(cNot, el(doc, 'span', '', 'Không tham gia'));

      const lblDn = el(doc, 'label', 'ops-prl-check-label');
      const cDn = el(doc, 'input');
      cDn.type = 'checkbox';
      cDn.checked = draft.employerPaysEmployeeShare;
      cDn.disabled = !canEdit || !draft.participatesInsurance;
      cDn.addEventListener('change', () => {
        draft.employerPaysEmployeeShare = cDn.checked;
        state.insuranceDrafts.set(sid, draft);
        render();
      });
      lblDn.append(cDn, el(doc, 'span', '', 'DN đóng thay'));
      flags.append(lblNot, lblDn);

      mc.append(top, grid, flags);
      mList.appendChild(mc);
    });
    container.appendChild(mList);
  }

  /* ==================== TAB 3: QUY TẮC TÍNH LƯƠNG (IMG_42 / IMG_43) ==================== */
  function buildRuleDraft(row) {
    const r = row.rule || row;
    const sid = String(row.staffId || r.staffId || '').trim().toUpperCase();
    const ot = (r.overtimeRates && typeof r.overtimeRates === 'object') ? r.overtimeRates : {};
    const segs = Array.isArray(r.segments) ? r.segments.map((sg) => ({
      effectiveFrom: String(sg.effectiveFrom || sg.fromDate || ''),
      effectiveTo: String(sg.effectiveTo || sg.toDate || ''),
      baseSalaryVnd: nullableVndToInputValue(sg.baseSalaryVnd),
      probationRate: sg.probationRate !== undefined && sg.probationRate !== null ? String(sg.probationRate) : '1',
      note: String(sg.note || '')
    })) : [];
    const allowances = Array.isArray(r.allowances) ? r.allowances.map((al, i) => ({
      id: String(al.id || `pc_${i + 1}`),
      name: String(al.name || ''),
      amountVnd: nullableVndToInputValue(al.amountVnd),
      mode: al.mode === 'pro_rated' ? 'pro_rated' : 'fixed',
      effectiveFrom: String(al.effectiveFrom || ''),
      effectiveTo: String(al.effectiveTo || ''),
      reason: String(al.reason || '')
    })) : [];

    return {
      staffId: sid,
      name: String(row.name || r.name || sid),
      role: cleanStaffRoleUi(row),
      attendanceOffice: String(row.attendanceOffice || r.attendanceOffice || 'NONE'),
      isNoAttendance: isNonAttendanceStaffUi(row),
      effectiveFrom: String(r.effectiveFrom || `${state.ym}-01`),
      effectiveTo: String(r.effectiveTo || ''),
      costCenterOffice: resolveDefaultCostUnitForStaff(sid, r.costCenterOffice || row.costCenterOffice),
      payType: resolveEffectivePayTypeUi(row),
      baseSalaryVnd: nullableVndToInputValue(r.baseSalaryVnd),
      probationRate: r.probationRate !== undefined && r.probationRate !== null ? String(r.probationRate) : '1',
      segments: segs,
      allowances,
      participatesInsurance: r.participatesInsurance !== false,
      employerPaysEmployeeShare: r.employerPaysEmployeeShare === true,
      insuranceBase: nullableVndToInputValue(r.insuranceBase ?? r.insuranceSalaryBaseVnd),
      refEmployerRate: r.refEmployerRate !== undefined && r.refEmployerRate !== null ? String(r.refEmployerRate) : '',
      refEmployeeRate: r.refEmployeeRate !== undefined && r.refEmployeeRate !== null ? String(r.refEmployeeRate) : '',
      overtimeRates: {
        normal_day: ot.normal_day !== undefined && ot.normal_day !== null ? String(ot.normal_day) : '',
        weekly_off: ot.weekly_off !== undefined && ot.weekly_off !== null ? String(ot.weekly_off) : '',
        holiday: ot.holiday !== undefined && ot.holiday !== null ? String(ot.holiday) : '',
        comp_workday: ot.comp_workday !== undefined && ot.comp_workday !== null ? String(ot.comp_workday) : ''
      },
      note: String(r.note || r.evidence || ''),
      history: Array.isArray(row.history) ? row.history : (Array.isArray(r.history) ? r.history : []),
      status: String(row.ruleStatus || row.status || (r.baseSalaryVnd ? 'READY' : 'MISSING_RULE'))
    };
  }

  function renderRuleEditorPanel(hostEl) {
    const d = state.ruleDraft;
    if (!d) return;
    const canSave = state.perms.CI && !state.isReadOnly;

    const card = el(doc, 'div', 'ops-prl-editor-card');
    const head = el(doc, 'div', 'ops-prl-subbox-head');
    const titleWrap = el(doc, 'div');
    titleWrap.append(
      el(doc, 'h3', 'ops-prl-card-title', `${d.staffId} - ${d.name}`),
      el(doc, 'span', 'ops-prl-staff-sub', `${getCostUnitLabel(d.costCenterOffice)}${d.role ? ` · ${d.role}` : ''}`)
    );
    const closeBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--xs ops-prl-btn--ghost');
    closeBtn.type = 'button';
    closeBtn.appendChild(makeSvgIcon(doc, 'close', 13));
    closeBtn.addEventListener('click', () => {
      state.selectedRuleStaffId = '';
      state.ruleDraft = null;
      render();
    });
    head.append(titleWrap, closeBtn);
    card.appendChild(head);

    const grid = el(doc, 'div', 'ops-prl-form-grid');
    const addField = (label, inputNode, full = false, hint = '') => {
      const f = el(doc, 'div', `ops-prl-field${full ? ' is-full' : ''}`);
      f.append(el(doc, 'label', '', label), inputNode);
      if (hint) f.appendChild(el(doc, 'span', 'ops-prl-field-hint', hint));
      grid.appendChild(f);
    };

    const efFrom = el(doc, 'input', 'ops-prl-input');
    efFrom.type = 'date';
    efFrom.value = d.effectiveFrom;
    efFrom.disabled = !canSave;
    efFrom.addEventListener('input', () => { d.effectiveFrom = efFrom.value; });
    addField('Hiệu lực từ', efFrom);

    const efTo = el(doc, 'input', 'ops-prl-input');
    efTo.type = 'date';
    efTo.value = d.effectiveTo;
    efTo.disabled = !canSave;
    efTo.addEventListener('input', () => { d.effectiveTo = efTo.value; });
    addField('Hiệu lực đến (tùy chọn)', efTo);

    const unitSel = el(doc, 'select', 'ops-prl-select');
    unitSel.disabled = !canSave;
    COST_UNITS.forEach((u) => {
      const opt = el(doc, 'option', '', `${u.code} - ${u.label}`);
      opt.value = u.code;
      if (d.costCenterOffice === u.code) opt.selected = true;
      unitSel.appendChild(opt);
    });
    unitSel.addEventListener('change', () => { d.costCenterOffice = unitSel.value; });
    addField('Văn phòng báo cáo chi phí', unitSel, false, 'NV007 & NV009 mặc định hạch toán HQ (Trụ sở).');

    const typeSel = el(doc, 'select', 'ops-prl-select');
    typeSel.disabled = !canSave;
    [['by_days', 'Theo công'], ['fixed', 'Cố định'], ['custom', 'Riêng']].forEach(([v, l]) => {
      const opt = el(doc, 'option', '', l);
      opt.value = v;
      if (d.payType === v) opt.selected = true;
      typeSel.appendChild(opt);
    });
    typeSel.addEventListener('change', () => { d.payType = typeSel.value; });
    addField(
      'Kiểu tính lương',
      typeSel,
      false,
      d.isNoAttendance ? 'Nhân sự không chấm công: mặc định Lương cố định (nhập mức thực lĩnh tháng theo thiết lập).' : ''
    );

    const baseInp = el(doc, 'input', 'ops-prl-input');
    baseInp.type = 'text';
    baseInp.placeholder = 'Ví dụ: 6000000';
    baseInp.value = d.baseSalaryVnd;
    baseInp.disabled = !canSave;
    baseInp.addEventListener('input', () => { d.baseSalaryVnd = baseInp.value; });
    addField('Lương cơ bản (VNĐ)', baseInp);

    const probInp = el(doc, 'input', 'ops-prl-input');
    probInp.type = 'text';
    probInp.placeholder = '1 (100%) hoặc 0.85';
    probInp.value = d.probationRate;
    probInp.disabled = !canSave;
    probInp.addEventListener('input', () => { d.probationRate = probInp.value; });
    addField('Tỷ lệ hưởng lương', probInp);

    card.appendChild(grid);

    // 11A Segments Editor
    const segBox = el(doc, 'div', 'ops-prl-subbox');
    const segHead = el(doc, 'div', 'ops-prl-subbox-head');
    segHead.appendChild(el(doc, 'h4', 'ops-prl-subbox-title', 'Tách mức lương giữa tháng (11A)'));
    if (canSave) {
      const addSegBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--xs');
      addSegBtn.type = 'button';
      addSegBtn.append(makeSvgIcon(doc, 'plus', 12), el(doc, 'span', '', 'Thêm giai đoạn'));
      addSegBtn.addEventListener('click', () => {
        const mb = getMonthBounds(state.ym);
        d.segments.push({ effectiveFrom: mb.start, effectiveTo: mb.end, baseSalaryVnd: d.baseSalaryVnd || '', probationRate: '1', note: '' });
        render();
      });
      segHead.appendChild(addSegBtn);
    }
    segBox.appendChild(segHead);
    let saveRuleBtn = null;
    const segErrEl = el(doc, 'div', 'ops-prl-banner ops-prl-banner--red');
    segErrEl.hidden = true;
    const syncRuleSegWarnings = () => {
      const errs = validateSegmentsLocal(d.segments);
      if (errs.length > 0) {
        segErrEl.hidden = false;
        segErrEl.textContent = errs.join(' | ');
      } else {
        segErrEl.hidden = true;
        segErrEl.textContent = '';
      }
      if (saveRuleBtn) saveRuleBtn.disabled = state.busy || errs.length > 0;
    };

    if (d.segments.length === 0) {
      segBox.appendChild(el(doc, 'span', 'ops-prl-field-hint', 'Chưa chia giai đoạn (dùng lương cơ bản & tỷ lệ ở trên cho cả tháng).'));
    } else {
      d.segments.forEach((sg, idx) => {
        const rowEl = el(doc, 'div', 'ops-prl-dyn-row');
        const makeSegInp = (label, key, type = 'text', ph = '') => {
          const f = el(doc, 'div', 'ops-prl-field');
          const inp = el(doc, 'input', 'ops-prl-input');
          inp.type = type;
          inp.placeholder = ph;
          inp.value = sg[key];
          inp.disabled = !canSave;
          inp.addEventListener('input', () => {
            sg[key] = inp.value;
            syncRuleSegWarnings();
          });
          f.append(el(doc, 'label', '', label), inp);
          return f;
        };
        rowEl.append(
          makeSegInp('Từ ngày', 'effectiveFrom', 'date'),
          makeSegInp('Đến ngày', 'effectiveTo', 'date'),
          makeSegInp('Lương cơ bản', 'baseSalaryVnd', 'text', '6000000'),
          makeSegInp('Tỷ lệ hưởng', 'probationRate', 'text', '1 hoặc 0.85')
        );
        if (canSave) {
          const act = el(doc, 'div', 'ops-prl-dyn-row-actions');
          const del = el(doc, 'button', 'ops-prl-btn ops-prl-btn--xs ops-prl-btn--ghost');
          del.type = 'button';
          del.append(makeSvgIcon(doc, 'trash', 12), el(doc, 'span', '', `Xóa #${idx + 1}`));
          del.addEventListener('click', () => { d.segments.splice(idx, 1); render(); });
          act.appendChild(del);
          rowEl.appendChild(act);
        }
        segBox.appendChild(rowEl);
      });
    }
    segBox.appendChild(segErrEl);
    syncRuleSegWarnings();
    card.appendChild(segBox);

    // 5A + 10A Dynamic Allowances Editor
    const alBox = el(doc, 'div', 'ops-prl-subbox');
    const alHead = el(doc, 'div', 'ops-prl-subbox-head');
    alHead.appendChild(el(doc, 'h4', 'ops-prl-subbox-title', 'Phụ cấp bổ sung (tách riêng hoa hồng & marketing)'));
    if (canSave) {
      const addAlBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--xs');
      addAlBtn.type = 'button';
      addAlBtn.append(makeSvgIcon(doc, 'plus', 12), el(doc, 'span', '', 'Thêm phụ cấp'));
      addAlBtn.addEventListener('click', () => {
        d.allowances.push({ id: `pc_${Date.now()}`, name: '', amountVnd: '', mode: 'fixed', effectiveFrom: d.effectiveFrom || `${state.ym}-01`, effectiveTo: '', reason: '' });
        render();
      });
      alHead.appendChild(addAlBtn);
    }
    alBox.appendChild(alHead);
    if (d.allowances.length === 0) {
      alBox.appendChild(el(doc, 'span', 'ops-prl-field-hint', 'Không có phụ cấp cấu hình.'));
    } else {
      d.allowances.forEach((al, idx) => {
        const rowEl = el(doc, 'div', 'ops-prl-dyn-row');
        const fName = el(doc, 'div', 'ops-prl-field');
        const nInp = el(doc, 'input', 'ops-prl-input');
        nInp.type = 'text';
        nInp.placeholder = 'Tên phụ cấp';
        nInp.value = al.name;
        nInp.disabled = !canSave;
        nInp.addEventListener('input', () => { al.name = nInp.value; });
        fName.append(el(doc, 'label', '', 'Tên phụ cấp'), nInp);

        const fAmt = el(doc, 'div', 'ops-prl-field');
        const aInp = el(doc, 'input', 'ops-prl-input');
        aInp.type = 'text';
        aInp.placeholder = '500000';
        aInp.value = al.amountVnd;
        aInp.disabled = !canSave;
        aInp.addEventListener('input', () => { al.amountVnd = aInp.value; });
        fAmt.append(el(doc, 'label', '', 'Số tiền (VNĐ)'), aInp);

        const fMode = el(doc, 'div', 'ops-prl-field');
        const mSel = el(doc, 'select', 'ops-prl-select');
        mSel.disabled = !canSave;
        [['fixed', 'Cố định'], ['pro_rated', 'Theo công']].forEach(([v, l]) => {
          const opt = el(doc, 'option', '', l);
          opt.value = v;
          if (al.mode === v) opt.selected = true;
          mSel.appendChild(opt);
        });
        mSel.addEventListener('change', () => { al.mode = mSel.value; });
        fMode.append(el(doc, 'label', '', 'Cách tính (10A)'), mSel);

        const fReason = el(doc, 'div', 'ops-prl-field');
        const rInp = el(doc, 'input', 'ops-prl-input');
        rInp.type = 'text';
        rInp.placeholder = 'Lý do / căn cứ';
        rInp.value = al.reason;
        rInp.disabled = !canSave;
        rInp.addEventListener('input', () => { al.reason = rInp.value; });
        fReason.append(el(doc, 'label', '', 'Lý do'), rInp);

        rowEl.append(fName, fAmt, fMode, fReason);
        if (canSave) {
          const act = el(doc, 'div', 'ops-prl-dyn-row-actions');
          const del = el(doc, 'button', 'ops-prl-btn ops-prl-btn--xs ops-prl-btn--ghost');
          del.type = 'button';
          del.append(makeSvgIcon(doc, 'trash', 12), el(doc, 'span', '', `Xóa phụ cấp #${idx + 1}`));
          del.addEventListener('click', () => { d.allowances.splice(idx, 1); render(); });
          act.appendChild(del);
          rowEl.appendChild(act);
        }
        alBox.appendChild(rowEl);
      });
    }
    card.appendChild(alBox);

    // Insurance Reference Box
    const insBox = el(doc, 'div', 'ops-prl-subbox');
    insBox.appendChild(el(doc, 'h4', 'ops-prl-subbox-title', 'Bảo hiểm (tham chiếu)'));
    const flagRow = el(doc, 'div', 'ops-prl-toolbar');
    const lblP = el(doc, 'label', 'ops-prl-check-label');
    const chkP = el(doc, 'input');
    chkP.type = 'checkbox';
    chkP.checked = d.participatesInsurance;
    chkP.disabled = !canSave;
    chkP.addEventListener('change', () => { d.participatesInsurance = chkP.checked; });
    lblP.append(chkP, el(doc, 'span', '', 'Tham gia BH'));

    const lblDn = el(doc, 'label', 'ops-prl-check-label');
    const chkDn = el(doc, 'input');
    chkDn.type = 'checkbox';
    chkDn.checked = d.employerPaysEmployeeShare;
    chkDn.disabled = !canSave;
    chkDn.addEventListener('change', () => { d.employerPaysEmployeeShare = chkDn.checked; });
    lblDn.append(chkDn, el(doc, 'span', '', 'DN đóng thay phần NLĐ'));
    flagRow.append(lblP, lblDn);
    insBox.appendChild(flagRow);

    const insGrid = el(doc, 'div', 'ops-prl-form-grid');
    [
      ['Mức đóng BH tham chiếu (VNĐ)', 'insuranceBase', '4000000'],
      ['Tỷ lệ DN tham chiếu (%)', 'refEmployerRate', '21.5'],
      ['Tỷ lệ NLĐ tham chiếu (%)', 'refEmployeeRate', '10.5']
    ].forEach(([lbl, key, ph]) => {
      const f = el(doc, 'div', 'ops-prl-field');
      const inp = el(doc, 'input', 'ops-prl-input');
      inp.type = 'text';
      inp.placeholder = ph;
      inp.value = d[key];
      inp.disabled = !canSave;
      inp.addEventListener('input', () => { d[key] = inp.value; });
      f.append(el(doc, 'label', '', lbl), inp);
      insGrid.appendChild(f);
    });
    insBox.append(insGrid, el(doc, 'span', 'ops-prl-field-hint', 'Chỉ tham chiếu, không tự nhân tỷ lệ. Số thực tế nhập tay tại tab Bảo hiểm (6B).'));
    card.appendChild(insBox);

    // 4A Overtime Rates Box
    const otBox = el(doc, 'div', 'ops-prl-subbox');
    otBox.appendChild(el(doc, 'h4', 'ops-prl-subbox-title', 'Quy đổi tiền làm thêm (4A - hệ số nhân)'));
    const otWarnEl = el(doc, 'div', 'ops-prl-banner ops-prl-banner--amber');
    otWarnEl.hidden = true;
    const syncOtWarnings = () => {
      const otWarnsNow = getOtLegalWarnings(d.overtimeRates);
      if (otWarnsNow.length > 0) {
        otWarnEl.hidden = false;
        otWarnEl.textContent = otWarnsNow.join(' | ');
      } else {
        otWarnEl.hidden = true;
        otWarnEl.textContent = '';
      }
    };
    const otGrid = el(doc, 'div', 'ops-prl-form-grid');
    OT_DAY_TYPES.forEach((dt) => {
      const f = el(doc, 'div', 'ops-prl-field');
      const inp = el(doc, 'input', 'ops-prl-input');
      inp.type = 'text';
      inp.placeholder = `Tối thiểu ${dt.legalMin}x`;
      inp.value = d.overtimeRates[dt.key];
      inp.disabled = !canSave;
      inp.addEventListener('input', () => {
        d.overtimeRates[dt.key] = inp.value;
        syncOtWarnings();
      });
      f.append(el(doc, 'label', '', dt.label), inp);
      otGrid.appendChild(f);
    });
    otBox.append(otGrid, otWarnEl);
    syncOtWarnings();
    card.appendChild(otBox);

    // Note / Evidence
    const noteInp = el(doc, 'textarea', 'ops-prl-textarea');
    noteInp.value = d.note;
    noteInp.placeholder = 'Ghi chú / căn cứ quyết định lương...';
    noteInp.disabled = !canSave;
    noteInp.addEventListener('input', () => { d.note = noteInp.value; });
    const fNote = el(doc, 'div', 'ops-prl-field');
    fNote.append(el(doc, 'label', '', 'Ghi chú / căn cứ quyết định'), noteInp);
    card.appendChild(fNote);

    // Version History
    if (d.history.length > 0) {
      const det = el(doc, 'details', 'ops-prl-details');
      det.appendChild(el(doc, 'summary', '', `Lịch sử phiên bản (${d.history.length})`));
      const hl = el(doc, 'div', 'ops-prl-history-list');
      d.history.forEach((h) => {
        hl.appendChild(el(doc, 'div', 'ops-prl-history-item',
          `v${h.version || '?'} · ${formatIsoDateVi(h.updatedAt || h.effectiveFrom)} · ${h.updatedByEmail || ''} · ${formatVnd(h.baseSalaryVnd)}`));
      });
      det.appendChild(hl);
      card.appendChild(det);
    }

    if (canSave) {
      saveRuleBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--primary', 'Lưu quy tắc');
      const saveBtn = saveRuleBtn;
      saveBtn.type = 'button';
      saveBtn.setAttribute('data-action', 'save-payroll-rule');
      saveBtn.disabled = state.busy || validateSegmentsLocal(d.segments).length > 0;
      saveBtn.addEventListener('click', async () => {
        const base = parseNullableVndInput(d.baseSalaryVnd);
        const prob = parseNullableDecimalInput(d.probationRate || '1');
        if (d.segments.length === 0 && d.payType !== 'custom' && (base === null || Number.isNaN(base) || base <= 0)) {
          showToast('Lương cơ bản phải lớn hơn 0.', 'red');
          return;
        }
        if (prob === null || Number.isNaN(prob) || prob <= 0 || prob > 2) {
          showToast('Tỷ lệ hưởng lương phải trong khoảng (0, 2].', 'red');
          return;
        }
        const overtimeRates = {};
        for (const dt of OT_DAY_TYPES) {
          const val = parseNullableDecimalInput(d.overtimeRates[dt.key]);
          if (Number.isNaN(val)) {
            showToast(`Hệ số "${dt.label}" không hợp lệ.`, 'red');
            return;
          }
          if (val !== null) overtimeRates[dt.key] = val;
        }
        const segments = d.segments.map((sg) => ({
          effectiveFrom: String(sg.effectiveFrom || sg.fromDate || '').trim(),
          effectiveTo: String(sg.effectiveTo || sg.toDate || '').trim(),
          baseSalaryVnd: parseNullableVndInput(sg.baseSalaryVnd),
          probationRate: parseNullableDecimalInput(sg.probationRate || '1') ?? 1,
          note: (sg.note || '').trim()
        }));
        const allowances = d.allowances.filter((al) => al.name.trim()).map((al) => ({
          id: al.id,
          name: al.name.trim(),
          amountVnd: parseNullableVndInput(al.amountVnd) ?? 0,
          mode: al.mode === 'pro_rated' ? 'pro_rated' : 'fixed',
          effectiveFrom: al.effectiveFrom || '',
          effectiveTo: al.effectiveTo || '',
          reason: al.reason || ''
        }));

        state.busy = true;
        render();
        try {
          await callApi('savePayrollRule', 'save_rule', {
            method: 'POST',
            payload: {
              ym: state.ym,
              staffId: d.staffId,
              effectiveFrom: d.effectiveFrom,
              effectiveTo: d.effectiveTo,
              costCenterOffice: d.costCenterOffice,
              payType: d.payType,
              baseSalaryVnd: base ?? 0,
              probationRate: prob,
              segments,
              allowances,
              participatesInsurance: d.participatesInsurance,
              employerPaysEmployeeShare: d.employerPaysEmployeeShare,
              insuranceBase: parseNullableVndInput(d.insuranceBase),
              refEmployerRate: parseNullableDecimalInput(d.refEmployerRate),
              refEmployeeRate: parseNullableDecimalInput(d.refEmployeeRate),
              overtimeRates,
              note: d.note.trim()
            }
          });
          state.toast = { tone: 'mint', text: `Đã lưu quy tắc lương cho ${d.staffId}.` };
          await loadRules(++loadSeq);
        } catch (err) {
          showToast(`Lưu quy tắc thất bại: ${err?.message || 'Dữ liệu không hợp lệ'}`, 'red');
        } finally {
          state.busy = false;
          render();
        }
      });
      card.appendChild(saveBtn);
    }
    hostEl.appendChild(card);
  }

  function renderRulesTab(container) {
    const missingCount = state.rulesRows.filter((r) => {
      const st = String(r.ruleStatus || r.status || '').toUpperCase();
      return st === 'MISSING_RULE' || st === 'INVALID_SEGMENTS' || st === 'MISSING_OT_RULE' || !r.rule?.baseSalaryVnd && !r.baseSalaryVnd;
    }).length;

    const bar = el(doc, 'div', 'ops-prl-toolbar');
    const ymWrap = buildMonthInput('Hiệu lực ');
    bar.append(ymWrap, buildOfficeSelect(), buildSearchInput());
    bar.appendChild(el(doc, 'div', 'ops-prl-toolbar-spacer'));

    const missBtn = el(doc, 'button', `ops-prl-btn ops-prl-btn--amber${state.missingOnly ? ' is-active' : ''}`,
      `Quy tắc thiếu (${missingCount})`);
    missBtn.type = 'button';
    missBtn.addEventListener('click', () => {
      state.missingOnly = !state.missingOnly;
      render();
    });
    bar.appendChild(missBtn);
    container.appendChild(bar);

    let rows = filterRowsByOfficeAndQuery(state.rulesRows);
    if (state.missingOnly) {
      rows = rows.filter((r) => {
        const st = String(r.ruleStatus || r.status || '').toUpperCase();
        return st === 'MISSING_RULE' || st === 'INVALID_SEGMENTS' || st === 'MISSING_OT_RULE' || (!r.rule?.baseSalaryVnd && !r.baseSalaryVnd);
      });
    }

    const layout = el(doc, 'div', `ops-prl-rules-layout${state.ruleDraft ? ' has-editor' : ''}`);
    const listCol = el(doc, 'div');

    if (rows.length === 0) {
      listCol.appendChild(el(doc, 'div', 'ops-prl-empty', 'Không có quy tắc lương phù hợp bộ lọc.'));
    } else {
      const card = el(doc, 'div', 'ops-prl-card');
      const wrap = el(doc, 'div', 'ops-prl-table-wrap is-responsive-cards');
      const tbl = el(doc, 'table', 'ops-prl-table is-compact');
      const thead = el(doc, 'thead');
      const hr = el(doc, 'tr');
      [
        ['Mã NV', ''],
        ['VP báo cáo', ''],
        ['Kiểu lương', ''],
        ['Lương cơ bản', 'is-num'],
        ['Phụ cấp', 'is-num'],
        ['Mức đóng BH', 'is-num'],
        ['Quy tắc làm thêm', 'is-center'],
        ['Ngày hiệu lực', 'is-center'],
        ['Trạng thái', 'is-center'],
        ['Chi tiết', 'is-center']
      ].forEach(([l, c]) => hr.appendChild(el(doc, 'th', c, l)));
      thead.appendChild(hr);

      const tbody = el(doc, 'tbody');
      rows.forEach((row) => {
        const r = row.rule || row;
        const sid = String(row.staffId || r.staffId || '').toUpperCase();
        const hasOt = Boolean(r.overtimeRates && Object.values(r.overtimeRates).some((v) => Number(v) > 0));
        const stRaw = String(row.ruleStatus || row.status || (r.baseSalaryVnd ? 'READY' : 'MISSING_RULE')).toUpperCase();
        const stPill = stRaw === 'READY'
          ? ['ops-prl-pill--mint', 'Đã đủ']
          : (stRaw === 'INVALID_SEGMENTS' ? ['ops-prl-pill--blush', 'Đoạn ngày lỗi'] : ['ops-prl-pill--amber', 'Thiếu quy tắc']);
        const alSum = Array.isArray(r.allowances) ? r.allowances.reduce((acc, a) => acc + (Number(a.amountVnd) || 0), 0) : 0;

        const tr = el(doc, 'tr', 'is-clickable');
        tr.addEventListener('click', () => {
          state.selectedRuleStaffId = sid;
          state.ruleDraft = buildRuleDraft(row);
          render();
        });

        const tdOt = el(doc, 'td', 'is-center');
        tdOt.appendChild(el(doc, 'span', `ops-prl-pill ${hasOt ? 'ops-prl-pill--mint' : 'ops-prl-pill--amber'}`,
          hasOt ? 'Đã cấu hình' : 'Chưa thiết lập'));

        const tdSt = el(doc, 'td', 'is-center');
        tdSt.appendChild(el(doc, 'span', `ops-prl-pill ${stPill[0]}`, stPill[1]));

        const tdAct = el(doc, 'td', 'is-center');
        const btn = el(doc, 'button', 'ops-prl-btn--link', 'Chi tiết');
        btn.type = 'button';
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          state.selectedRuleStaffId = sid;
          state.ruleDraft = buildRuleDraft(row);
          render();
        });
        tdAct.appendChild(btn);

        const tdStaff = el(doc, 'td');
        const cleanRole = cleanStaffRoleUi(row);
        const rSub = [row.name || r.name || '', cleanRole].filter(Boolean).join(' · ');
        tdStaff.append(el(doc, 'span', 'ops-prl-staff-main', sid), el(doc, 'span', 'ops-prl-staff-sub', rSub));

        const isRowMissing = stRaw === 'MISSING_RULE';
        tr.append(
          tdStaff,
          el(doc, 'td', '', getCostUnitLabel(resolveDefaultCostUnitForStaff(sid, r.costCenterOffice || row.costCenterOffice))),
          el(doc, 'td', '', formatPayTypeLabelUi(row)),
          el(doc, 'td', 'is-num', isRowMissing ? '—' : formatVndPlain(r.baseSalaryVnd)),
          el(doc, 'td', 'is-num', isRowMissing ? '—' : formatVndPlain(alSum, { fallback: '0' })),
          el(doc, 'td', 'is-num', isRowMissing ? '—' : formatVndPlain(r.insuranceBase ?? r.insuranceSalaryBaseVnd)),
          tdOt,
          el(doc, 'td', 'is-center', r.effectiveFrom ? formatIsoDateVi(r.effectiveFrom) : '—'),
          tdSt,
          tdAct
        );
        tbody.appendChild(tr);
      });
      tbl.append(thead, tbody);
      wrap.appendChild(tbl);
      card.appendChild(wrap);
      card.appendChild(el(doc, 'p', 'ops-prl-footnote',
        'Không lấy mức tháng trước làm mặc định. Không tự tính lương 0 cho người không có công. Mức đóng và tỷ lệ BH chỉ tham chiếu, không tự nhân tỷ lệ.'));
      listCol.appendChild(card);

      // Mobile Cards
      const mList = el(doc, 'div', 'ops-prl-mobile-list');
      rows.forEach((row) => {
        const r = row.rule || row;
        const sid = String(row.staffId || r.staffId || '').toUpperCase();
        const stRaw = String(row.ruleStatus || row.status || (r.baseSalaryVnd ? 'READY' : 'MISSING_RULE')).toUpperCase();
        const stCls = stRaw === 'READY' ? 'ops-prl-pill--mint' : 'ops-prl-pill--amber';
        const stLbl = stRaw === 'READY' ? 'Đã đủ' : 'Thiếu quy tắc';

        const mc = el(doc, 'div', 'ops-prl-mcard');
        const top = el(doc, 'div', 'ops-prl-mcard-top');
        const left = el(doc, 'div');
        left.append(
          el(doc, 'span', 'ops-prl-staff-main', `${sid} - ${row.name || r.name || ''}`),
          el(doc, 'span', 'ops-prl-staff-sub', `${getCostUnitLabel(resolveDefaultCostUnitForStaff(sid, r.costCenterOffice || row.costCenterOffice))} · ${formatPayTypeLabelUi(row)}`)
        );
        const right = el(doc, 'div');
        right.append(
          el(doc, 'div', 'ops-prl-mcard-val', stRaw === 'MISSING_RULE' ? '—' : formatVnd(r.baseSalaryVnd)),
          el(doc, 'span', `ops-prl-pill ${stCls}`, stLbl)
        );
        top.append(left, right);
        const foot = el(doc, 'div', 'ops-prl-mcard-foot');
        foot.appendChild(el(doc, 'span', '', r.effectiveFrom ? `Hiệu lực ${formatIsoDateVi(r.effectiveFrom)}` : 'Chưa có ngày hiệu lực'));
        const det = el(doc, 'button', 'ops-prl-btn--link');
        det.type = 'button';
        det.append(el(doc, 'span', '', 'Chi tiết'), makeSvgIcon(doc, 'chevron', 13));
        det.addEventListener('click', () => {
          state.selectedRuleStaffId = sid;
          state.ruleDraft = buildRuleDraft(row);
          render();
        });
        foot.appendChild(det);
        mc.append(top, foot);
        mList.appendChild(mc);
      });
      listCol.appendChild(mList);
    }

    layout.appendChild(listCol);
    if (state.ruleDraft) {
      const editorCol = el(doc, 'div');
      renderRuleEditorPanel(editorCol);
      layout.appendChild(editorCol);
    }
    container.appendChild(layout);
  }

  /* ==================== TAB 4: PHIẾU LƯƠNG CỦA TÔI (8A / Q6=A) ==================== */
  function renderMyPayslipTab(container) {
    const bar = el(doc, 'div', 'ops-prl-toolbar');
    bar.appendChild(buildMonthInput());
    container.appendChild(bar);

    const res = state.myPayslipRes;
    const slip = res?.payslip || null;
    if (!res || res.available === false || res.status === 'NOT_CLOSED' || !slip) {
      const empty = el(doc, 'div', 'ops-prl-empty');
      empty.appendChild(el(doc, 'strong', '', 'Kỳ lương chưa được chốt / chưa công bố phiếu lương cá nhân'));
      empty.appendChild(el(doc, 'p', 'ops-prl-subtitle', `Tháng ${formatYmVi(state.ym)} chưa có bản chốt lương đã công bố cho tài khoản của bạn.`));
      container.appendChild(empty);
      return;
    }

    const card = el(doc, 'div', 'ops-prl-payslip-card');
    const hero = el(doc, 'div', 'ops-prl-payslip-hero');
    const hl = el(doc, 'div');
    hl.append(
      el(doc, 'h3', 'ops-prl-payslip-hero-title', `Phiếu lương tháng ${formatYmVi(state.ym)}`),
      el(doc, 'p', 'ops-prl-payslip-hero-sub', `${slip.staffId || actor.staffId || ''} - ${slip.name || actor.name || ''} · Đơn vị chi phí: ${getCostUnitLabel(slip.costCenterOffice)}`)
    );
    hero.append(hl, el(doc, 'span', 'ops-prl-pill ops-prl-pill--mint', `Đã chốt (v${slip.payrollVersion || res.payrollVersion || 1})`));
    card.appendChild(hero);

    const rowsEl = el(doc, 'div', 'ops-prl-payslip-rows');
    const paid = Number(slip.verifiedPaidVnd ?? res.verifiedPaidVnd ?? 0);
    const net = Number(slip.netPayM ?? 0);
    const rem = Number(slip.remainingToPayVnd ?? res.remainingToPayVnd ?? Math.max(0, net - paid));

    [
      ['Công hưởng / chuẩn (E/F)', slip.payType === 'fixed' ? 'Lương cố định' : `${formatDaysVi(slip.paidDaysE)} / ${formatDaysVi(slip.standardDaysF)}`],
      ['Lương cơ bản (G)', formatVnd(slip.baseSalaryG)],
      ['Lương theo công / cố định (H)', formatVnd(slip.timeSalaryH)],
      ['Phụ cấp bổ sung (I)', formatVnd(slip.allowancesI)],
      ['Công làm thêm', formatDaysVi(slip.overtimeDays)],
      ['Tiền làm thêm', formatVnd(slip.overtimePay, { fallback: '0đ' })],
      ['Tổng lương gộp (J)', formatVnd(slip.grossSalaryJ)],
      ['BH NLĐ khấu trừ (K)', formatVnd(slip.employeeInsuranceK, { fallback: '0đ' })],
      ['Trừ khác - TNCN / điều chỉnh (L)', formatVnd(slip.otherDeductionsL, { fallback: '0đ' })]
    ].forEach(([l, v]) => {
      const r = el(doc, 'div', 'ops-prl-payslip-row');
      r.append(el(doc, 'span', '', l), el(doc, 'strong', '', v));
      rowsEl.appendChild(r);
    });

    const totalRow = el(doc, 'div', 'ops-prl-payslip-row is-total');
    totalRow.append(el(doc, 'span', '', 'Thực lĩnh (M)'), el(doc, 'strong', '', formatVnd(net)));
    rowsEl.appendChild(totalRow);

    [
      ['Đã chi (sao kê)', formatVnd(paid)],
      ['Còn phải trả', formatVnd(rem)]
    ].forEach(([l, v]) => {
      const r = el(doc, 'div', 'ops-prl-payslip-row');
      r.append(el(doc, 'span', '', l), el(doc, 'strong', '', v));
      rowsEl.appendChild(r);
    });

    card.appendChild(rowsEl);
    container.appendChild(card);
  }

  /* ==================== SHARED FILTER CONTROLS ==================== */
  function buildMonthInput(ariaPrefix = 'Tháng ') {
    const inp = el(doc, 'input', 'ops-prl-input ops-prl-month-input');
    inp.type = 'month';
    inp.value = state.ym;
    inp.setAttribute('aria-label', `${ariaPrefix}${state.ym}`);
    inp.addEventListener('change', () => {
      const nextYm = String(inp.value || '').trim();
      if (!isValidYm(nextYm) || nextYm === state.ym) return;
      guardDirtyNavigation(() => {
        state.ym = nextYm;
        state.selectedRuleStaffId = '';
        state.ruleDraft = null;
        loadBootstrapAndActiveTab();
      });
    });
    return inp;
  }

  function buildOfficeSelect() {
    const sel = el(doc, 'select', 'ops-prl-select ops-prl-office-select');
    sel.setAttribute('aria-label', 'Lọc văn phòng báo cáo');
    const allOpt = el(doc, 'option', '', 'Tất cả văn phòng');
    allOpt.value = 'ALL';
    if (state.office === 'ALL') allOpt.selected = true;
    sel.appendChild(allOpt);
    COST_UNITS.forEach((u) => {
      const opt = el(doc, 'option', '', u.label);
      opt.value = u.code;
      if (state.office === u.code) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', () => {
      state.office = sel.value;
      render();
    });
    return sel;
  }

  function buildSearchInput() {
    const inp = el(doc, 'input', 'ops-prl-input ops-prl-search-input');
    inp.type = 'search';
    inp.placeholder = 'Tìm mã/tên NV...';
    inp.value = state.query;
    inp.setAttribute('data-prl-search-input', 'true');
    inp.addEventListener('input', () => {
      const start = inp.selectionStart;
      const end = inp.selectionEnd;
      state.query = inp.value;
      render();
      const restored = page.querySelector('[data-prl-search-input="true"]');
      if (restored && typeof restored.focus === 'function') {
        restored.focus();
        try {
          if (typeof start === 'number' && typeof end === 'number') {
            restored.setSelectionRange(start, end);
          }
        } catch (_) {}
      }
    });
    return inp;
  }

  /* ==================== MAIN RENDER ==================== */
  function render() {
    if (destroyed) return;
    page.innerHTML = '';

    // Header
    const head = el(doc, 'div', 'ops-prl-header');
    const hl = el(doc, 'div');
    if (personalOnly) {
      hl.append(
        el(doc, 'h1', 'ops-prl-title', 'Phiếu lương của tôi'),
        el(doc, 'p', 'ops-prl-subtitle', 'Chỉ hiển thị phiếu lương cá nhân sau khi kỳ lương đã được chốt.')
      );
    } else {
      hl.append(
        el(doc, 'h2', 'ops-prl-title', 'Lương & Bảo hiểm'),
        el(doc, 'p', 'ops-prl-subtitle', `Kỳ ${formatYmVi(state.ym)} · Tách riêng Marketing & Hoa hồng`)
      );
    }
    head.appendChild(hl);
    if (state.dataEnv === 'pilot' && !personalOnly) {
      head.appendChild(el(doc, 'span', 'ops-prl-pill ops-prl-pill--amber', 'Môi trường Pilot'));
    }
    page.appendChild(head);

    // Toast
    if (state.toast && state.toast.text) {
      const tCls = state.toast.tone === 'red' ? 'ops-prl-banner--red' : (state.toast.tone === 'amber' ? 'ops-prl-banner--amber' : 'ops-prl-banner--mint');
      const tb = el(doc, 'div', `ops-prl-banner ${tCls}`);
      tb.appendChild(el(doc, 'span', '', state.toast.text));
      const xBtn = el(doc, 'button', 'ops-prl-btn ops-prl-btn--xs ops-prl-btn--ghost');
      xBtn.type = 'button';
      xBtn.appendChild(makeSvgIcon(doc, 'close', 12));
      xBtn.addEventListener('click', () => { state.toast = null; render(); });
      tb.appendChild(xBtn);
      page.appendChild(tb);
    }

    // Pending dirty-navigation warning
    if (state.pendingNavAction) {
      const db = el(doc, 'div', 'ops-prl-banner ops-prl-banner--amber');
      db.appendChild(el(doc, 'span', '', 'Bạn có thay đổi bảo hiểm chưa lưu. Rời đi sẽ hủy các thay đổi này.'));
      const acts = el(doc, 'div', 'ops-prl-banner-badges');
      const stay = el(doc, 'button', 'ops-prl-btn ops-prl-btn--xs', 'Ở lại lưu');
      stay.type = 'button';
      stay.addEventListener('click', () => { state.pendingNavAction = null; render(); });
      const go = el(doc, 'button', 'ops-prl-btn ops-prl-btn--xs ops-prl-btn--primary', 'Hủy thay đổi & tiếp tục');
      go.type = 'button';
      go.addEventListener('click', () => {
        const fn = state.pendingNavAction;
        state.pendingNavAction = null;
        for (const [k, v] of state.insuranceOriginal.entries()) state.insuranceDrafts.set(k, { ...v });
        fn();
      });
      acts.append(stay, go);
      db.appendChild(acts);
      page.appendChild(db);
    }

    // Live safety gate card
    if (state.livePaused) {
      const gate = el(doc, 'div', 'ops-prl-gate-card');
      gate.setAttribute('data-payroll-live-gate', 'true');
      const gh = el(doc, 'div', 'ops-prl-gate-head');
      gh.append(makeSvgIcon(doc, 'lock', 18), el(doc, 'span', '', 'Phân hệ Lương & Bảo hiểm đang tạm khóa trên Live'));
      gate.append(gh, el(doc, 'p', 'ops-prl-gate-body', state.livePauseMessage));
      page.appendChild(gate);
      return;
    }

    if (state.error) {
      const errBox = el(doc, 'div', 'ops-prl-banner ops-prl-banner--red');
      errBox.appendChild(el(doc, 'span', '', state.error));
      const retry = el(doc, 'button', 'ops-prl-btn ops-prl-btn--xs', 'Thử lại');
      retry.type = 'button';
      retry.addEventListener('click', () => loadBootstrapAndActiveTab());
      errBox.appendChild(retry);
      page.appendChild(errBox);
    }

    // No permission
    if (!state.loading && state.availableTabs.length === 0) {
      const deny = el(doc, 'div', 'ops-prl-gate-card is-denied');
      deny.setAttribute('data-payroll-access-denied', 'true');
      const dh = el(doc, 'div', 'ops-prl-gate-head');
      dh.append(makeSvgIcon(doc, 'shield', 18), el(doc, 'span', '', 'Chưa được cấp quyền truy cập Lương & Bảo hiểm'));
      deny.append(dh, el(doc, 'p', 'ops-prl-gate-body', 'Tài khoản của bạn chưa được bật quyền CH/CI/CJ/CK hoặc CL trên Sheet PHÂN QUYỀN.'));
      page.appendChild(deny);
      return;
    }

    // Sub-tab bar (strictly when company mode & > 1 tab)
    if (!personalOnly && state.availableTabs.length > 1) {
      const tabDefs = [
        { key: 'payroll', label: 'Bảng lương' },
        { key: 'insurance', label: 'Bảo hiểm' },
        { key: 'rules', label: 'Quy tắc tính lương' },
        { key: 'my_payslip', label: 'Phiếu lương của tôi' }
      ].filter((t) => state.availableTabs.includes(t.key));

      const bar = el(doc, 'div', 'ops-prl-tabbar');
      bar.setAttribute('role', 'tablist');
      tabDefs.forEach((t) => {
        const b = el(doc, 'button', `ops-prl-tab${state.activeTab === t.key ? ' is-active' : ''}`, t.label);
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', state.activeTab === t.key ? 'true' : 'false');
        b.setAttribute('data-payroll-subtab', t.key);
        b.addEventListener('click', () => {
          if (state.activeTab === t.key) return;
          guardDirtyNavigation(() => {
            state.activeTab = t.key;
            state.error = '';
            loadActiveTabData(++loadSeq);
          });
        });
        bar.appendChild(b);
      });
      page.appendChild(bar);
    }

    if (state.loading) {
      page.appendChild(el(doc, 'div', 'ops-prl-loading', 'Đang tải dữ liệu Lương & Bảo hiểm...'));
      return;
    }

    const bodyHost = el(doc, 'div', 'ops-form-stack');
    bodyHost.style.display = 'flex';
    bodyHost.style.flexDirection = 'column';
    bodyHost.style.gap = '12px';

    if (state.activeTab === 'payroll') {
      renderPayrollTab(bodyHost);
    } else if (state.activeTab === 'insurance') {
      renderInsuranceTab(bodyHost);
    } else if (state.activeTab === 'rules') {
      renderRulesTab(bodyHost);
    } else if (state.activeTab === 'my_payslip') {
      renderMyPayslipTab(bodyHost);
    }
    page.appendChild(bodyHost);
  }

  await loadBootstrapAndActiveTab();

  return () => {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', onKeyDown);
  };
}

export const renderOpsPayrollInsuranceView = mountOpsPayrollInsuranceView;
export default mountOpsPayrollInsuranceView;
