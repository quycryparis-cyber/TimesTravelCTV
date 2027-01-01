/**
 * Times Travel CTV v6.11.92 (Thẻ 37 — Đợt 1/4 KT37.02)
 * Lazy-loaded Attendance & Office Duty Schedule View (src/views/ops/OpsAttendanceView.js)
 *
 * INVARIANTS:
 * - Zero backend server-lib imports (frontend-isolated pure ESM)
 * - Zero Unicode Emoji, Zero external CDN, 100% Arial via assets/ops-attendance.css
 * - Role-based single-row tab bar (chốt 12:33-12:36):
 *     Lan Anh (5 tabs) | Phụ trách/QL/Phương Linh (4 tabs) | Founder/CEO (3 tabs) | NV thường (2 tabs) | Trụ sở không chấm công (1 tab) | NV006 (0 tabs)
 * - Batch 1 default opens tab `Lịch trực` (100% live API + Canvas 1240x700 Zalo PNG 3-tier Safari-safe copy)
 * - Batch 2 tabs render clean role-aware ready states (0 fake data, 0 broken controls)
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
  reconcile: Object.freeze({ key: 'reconcile', labelDesktop: 'Đối soát & chốt công', labelMobile: 'Chốt công' })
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

export function resolveAttendanceTabsUi(actor) {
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

  if (!canViewDuty && scope === 'none' && !canMark && !canReconcile && !canClose && !canAdjustLeave) {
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

function getCurrentVnYearMonthUi() {
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit'
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value || '2027';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const ym = `${y}-${m}`;
    if (isValidYmUi(ym)) return ym;
  } catch {
    // fallback below
  }
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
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

function createCheckSvg(doc) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M3.2 8.4L6.4 11.6L12.8 4.8');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2.2');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

function createCopySvg(doc) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const rect1 = doc.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rect1.setAttribute('x', '7');
  rect1.setAttribute('y', '7');
  rect1.setAttribute('width', '10');
  rect1.setAttribute('height', '10');
  rect1.setAttribute('rx', '2');
  rect1.setAttribute('stroke', 'currentColor');
  rect1.setAttribute('stroke-width', '1.7');
  const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M5 13H4a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4 3h7a1.5 1.5 0 0 1 1.5 1.5V5');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.7');
  path.setAttribute('stroke-linecap', 'round');
  svg.appendChild(rect1);
  svg.appendChild(path);
  return svg;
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
 * Draws the clean 1240x700 PNG Zalo Poster strictly matching IMG_04:
 * - Forest emerald #134E3A header, TIMES TRAVEL, LỊCH ĐI LÀM THỨ BẢY, Tháng MM/YYYY
 * - 2 columns: Ngày | Văn phòng đi làm
 * - Cream-amber row (#FCEFD3) for "Nghỉ toàn công ty"
 * - Bold office names (Hà Nội, Phú Thọ, Đà Nẵng)
 * - Zero buttons, zero personal/attendance data
 */
export function renderDutyScheduleCanvas({ ym, saturdays = [], doc = globalThis.document } = {}) {
  const canvas = doc.createElement('canvas');
  const W = 1240;
  const H = 700;
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext ? canvas.getContext('2d') : null;
  if (!c) return canvas;

  const rows = Array.isArray(saturdays) && saturdays.length
    ? saturdays
    : listSaturdaysInMonthUi(ym).map((date) => ({ date, offices: [] }));

  // Clean outer white canvas
  c.fillStyle = '#FFFFFF';
  c.fillRect(0, 0, W, H);

  const cardX = 24;
  const cardY = 24;
  const cardW = W - 48;
  const cardH = H - 48;
  const cardR = 18;

  // Clip inside rounded card
  c.save();
  drawRoundedRectPath(c, cardX, cardY, cardW, cardH, cardR);
  c.clip();

  // Card white background
  c.fillStyle = '#FFFFFF';
  c.fillRect(cardX, cardY, cardW, cardH);

  // Header band (#134E3A)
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
  c.fillText(formatMonthVi(ym), cardX + 34, cardY + 134);

  // Table header band (#E6F0EC)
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

  // Divider below table header
  c.fillStyle = '#D5E3DC';
  c.fillRect(cardX, tableHeadY + tableHeadH - 1, cardW, 1);

  // Saturday rows
  const footerH = 66;
  const rowsTopY = tableHeadY + tableHeadH;
  const availRowsH = cardH - headerH - tableHeadH - footerH;
  const rowCount = Math.max(1, rows.length);
  const rowH = Math.floor(availRowsH / rowCount);

  rows.forEach((sat, idx) => {
    const ry = rowsTopY + idx * rowH;
    const actualH = idx === rowCount - 1 ? (rowsTopY + availRowsH - ry) : rowH;
    const offices = Array.isArray(sat?.offices) ? sat.offices : [];
    const isCompanyOff = offices.length === 0;

    if (isCompanyOff) {
      c.fillStyle = '#FCEFD3';
    } else {
      c.fillStyle = idx % 2 === 1 ? '#F4F9F6' : '#FFFFFF';
    }
    c.fillRect(cardX, ry, cardW, actualH);

    // Bottom divider
    c.fillStyle = '#E6EFEA';
    c.fillRect(cardX, ry + actualH - 1, cardW, 1);

    const midY = ry + actualH / 2;
    const dateLabel = formatFullDateVi(sat?.date);

    c.textBaseline = 'middle';
    if (isCompanyOff) {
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

  // Footer band
  const footerY = cardY + cardH - footerH;
  c.fillStyle = '#FFFFFF';
  c.fillRect(cardX, footerY, cardW, footerH);
  c.fillStyle = '#DCE6E1';
  c.fillRect(cardX, footerY, cardW, 1);

  c.fillStyle = '#5A6F67';
  c.font = '400 22px Arial, sans-serif';
  c.textBaseline = 'middle';
  c.fillText('VP không có tên trong ngày: nghỉ theo lịch.', colDateX, footerY + footerH / 2);

  c.restore();

  // Outer card crisp border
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
 * 3-Tier Safari-safe PNG copy helper:
 *  Tier 1: Synchronous ClipboardItem({ 'image/png': Promise<Blob> }) (preserves Safari iOS user activation)
 *  Tier 2: Resolved Blob ClipboardItem({ 'image/png': Blob }) (older Chromium/WebView compatibility)
 *  Tier 3: Fallback PNG download + inline preview modal
 */
export async function copyDutyScheduleCanvas3Tier({ canvas, ym, doc = globalThis.document, onFallbackPreview } = {}) {
  const clip = globalThis.navigator?.clipboard;
  const CItem = globalThis.ClipboardItem;
  const canClipboardWrite = Boolean(clip && typeof clip.write === 'function' && typeof CItem === 'function');

  // Tier 1: Promise-wrapped ClipboardItem (Safari-safe synchronous activation)
  if (canClipboardWrite && typeof canvas?.toBlob === 'function') {
    try {
      const pngBlobPromise = canvasToPngBlob(canvas);
      await clip.write([new CItem({ 'image/png': pngBlobPromise })]);
      return { ok: true, tier: 1, method: 'clipboard_promise_png' };
    } catch {
      // Fall through to Tier 2
    }
  }

  // Tier 2: Resolved Blob ClipboardItem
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

  // Tier 3: Fallback PNG download + preview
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

export async function mountOpsAttendanceView(container, ctx = {}, routeParams = {}) {
  const doc = ctx?.doc || container?.ownerDocument || globalThis.document;
  const client = ctx?.client || null;
  const onToast = typeof ctx?.onToast === 'function' ? ctx.onToast : () => {};
  ensureAttendanceStylesheet(doc);

  let isDestroyed = false;
  let loadSeq = 0;

  const initialYm = isValidYmUi(routeParams?.ym) ? String(routeParams.ym).trim() : getCurrentVnYearMonthUi();
  const initialActor = ctx?.actor && typeof ctx.actor === 'object' ? ctx.actor : {};
  const initialTabs = resolveAttendanceTabsUi(initialActor);

  const state = {
    ym: initialYm,
    actor: initialActor,
    tabs: initialTabs,
    canEditDuty: canEditDutyScheduleUi(initialActor),
    activeTab: (() => {
      const requested = String(routeParams?.tab || '').trim().toLowerCase();
      if (requested && initialTabs.includes(requested)) return requested;
      return initialTabs.includes('duty') ? 'duty' : (initialTabs[0] || '');
    })(),
    loading: false,
    saving: false,
    errorMessage: '',
    version: 0,
    monthLocked: false,
    closedAt: '',
    closedByName: '',
    saturdays: listSaturdaysInMonthUi(initialYm).map((date) => ({ date, offices: [] })),
    companyEvents: [],
    savedSnapshot: '',
    updatedAt: '',
    updatedByName: '',
    previewModal: null
  };
  state.savedSnapshot = serializeDutyDraft(state.saturdays, state.companyEvents);

  function isDirty() {
    return serializeDutyDraft(state.saturdays, state.companyEvents) !== state.savedSnapshot;
  }

  function closePreviewModal() {
    if (state.previewModal?.revokeNeeded && state.previewModal?.previewUrl && typeof URL?.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(state.previewModal.previewUrl); } catch { /* noop */ }
    }
    state.previewModal = null;
  }

  function applyScheduleData(scheduleObj, ym) {
    const safeYm = isValidYmUi(scheduleObj?.ym) ? scheduleObj.ym : ym;
    const rawSats = Array.isArray(scheduleObj?.saturdays) && scheduleObj.saturdays.length
      ? cloneSaturdays(scheduleObj.saturdays)
      : listSaturdaysInMonthUi(safeYm).map((date) => ({ date, offices: [] }));
    const rawEvents = cloneEvents(scheduleObj?.companyEvents || []);
    state.ym = safeYm;
    state.version = Number(scheduleObj?.version) || 0;
    state.monthLocked = Boolean(scheduleObj?.monthClosure?.locked === true);
    state.closedAt = String(scheduleObj?.monthClosure?.closedAt || '');
    state.closedByName = String(scheduleObj?.monthClosure?.closedByName || '');
    state.saturdays = rawSats;
    state.companyEvents = rawEvents;
    state.updatedAt = String(scheduleObj?.updatedAt || '');
    state.updatedByName = String(scheduleObj?.updatedByName || '');
    state.savedSnapshot = serializeDutyDraft(state.saturdays, state.companyEvents);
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
      const cap = res?.capabilities || res?.actor || {};
      if (Array.isArray(cap.tabs)) {
        state.tabs = cap.tabs.filter((k) => Boolean(ATTENDANCE_TAB_DEFS_UI[k]));
      }
      if (cap.canEditDutySchedule !== undefined) {
        state.canEditDuty = Boolean(cap.canEditDutySchedule);
      }
      state.actor = { ...state.actor, ...cap };

      const requested = String(routeParams?.tab || '').trim().toLowerCase();
      if (!state.tabs.includes(state.activeTab)) {
        if (requested && state.tabs.includes(requested)) state.activeTab = requested;
        else state.activeTab = state.tabs.includes('duty') ? 'duty' : (state.tabs[0] || '');
      }

      if (res?.dutySchedule) {
        applyScheduleData(res.dutySchedule, ym);
      } else {
        applyScheduleData({ ym, saturdays: [], companyEvents: [], version: 0 }, ym);
      }
      state.loading = false;
      render();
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

  async function handleSaveDuty() {
    if (!state.canEditDuty || state.monthLocked || state.saving || !isDirty()) return;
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
    // Draw synchronously inside click handler to keep Safari user gesture active for Tier 1 ClipboardItem
    const canvas = renderDutyScheduleCanvas({
      ym: state.ym,
      saturdays: state.saturdays,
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
    }

    if (state.errorMessage) {
      const errBanner = doc.createElement('div');
      errBanner.className = 'ops-att-banner ops-att-banner--error';
      errBanner.textContent = state.errorMessage;
      shell.appendChild(errBanner);
    }

    // Section Toolbar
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
        loadDutyMonth(nextYm);
      }
    });
    controls.appendChild(monthSelect);

    // Save button: 0-DOM for non-BS users (matching IMG_03)
    if (state.canEditDuty) {
      const saveBtn = doc.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'ops-att-btn-primary';
      saveBtn.setAttribute('data-ops-att-save-duty', '1');
      saveBtn.disabled = state.loading || state.saving || state.monthLocked || !isDirty();
      saveBtn.textContent = state.saving ? 'Đang lưu...' : 'Lưu thay đổi';
      saveBtn.addEventListener('click', () => handleSaveDuty());
      controls.appendChild(saveBtn);
    }

    toolbar.appendChild(controls);
    shell.appendChild(toolbar);

    // Main 2-column grid (1-column centered when read-only)
    const grid = doc.createElement('div');
    grid.className = `ops-att-duty-grid${state.canEditDuty ? '' : ' is-readonly'}`;

    // LEFT COLUMN — ONLY rendered when canEditDuty === true (0-DOM for read-only staff)
    if (state.canEditDuty) {
      const leftCol = doc.createElement('div');
      leftCol.className = 'ops-att-duty-col';
      leftCol.setAttribute('data-ops-att-edit-panel', '1');

      // Card 1: Saturday Office Checkbox Matrix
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
      note.textContent = 'Bỏ tích cả 3 VP = nghỉ toàn công ty.';
      matrixCard.appendChild(note);
      leftCol.appendChild(matrixCard);

      // 3 Summary Cards (Desktop IMG_01)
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

      // Card 2: Compact Company Holidays / Comp-Off / Makeup Work (BS=TRUE ONLY)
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

    // RIGHT COLUMN — Live Announcement Card + Copy Image (Visible to ALL allowed roles)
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
    pSub.textContent = state.loading ? 'Đang tải lịch trực...' : 'Bảng tự cập nhật theo lịch đã chọn';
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

    // Poster preview mirroring IMG_04 1:1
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
    pMonth.textContent = formatMonthVi(state.ym);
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
      const isOff = !sat.offices.length;
      if (isOff) tr.className = 'is-company-off';

      const tdDate = doc.createElement('td');
      tdDate.textContent = formatFullDateVi(sat.date);

      const tdVal = doc.createElement('td');
      if (isOff) {
        tdVal.textContent = 'Nghỉ toàn công ty';
      } else {
        tdVal.textContent = sat.offices.map((code) => ATTENDANCE_OFFICE_LABEL_MAP_UI[code] || code).join(' + ');
      }
      tr.appendChild(tdDate);
      tr.appendChild(tdVal);
      pTbody.appendChild(tr);
    }
    pTable.appendChild(pTbody);
    poster.appendChild(pTable);

    const pFoot = doc.createElement('div');
    pFoot.className = 'ops-att-poster-foot';
    pFoot.textContent = 'VP không có tên trong ngày: nghỉ theo lịch.';
    poster.appendChild(pFoot);

    previewCard.appendChild(poster);

    // Compact standard workdays strip (shows Day-Set standard days for 3 VPs)
    const stdStrip = doc.createElement('div');
    stdStrip.className = 'ops-att-std-strip';
    stdStrip.setAttribute('data-ops-att-std-strip', '1');
    const stdLabel = doc.createElement('span');
    stdLabel.textContent = `Công chuẩn ${formatMonthVi(state.ym)}: `;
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

    // Read-only view of company holidays/events (if any configured in the month)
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

  function renderBatch2PlaceholderTab(shell, tabKey) {
    const def = ATTENDANCE_TAB_DEFS_UI[tabKey] || { labelDesktop: 'Chấm công' };
    const card = doc.createElement('section');
    card.className = 'ops-att-placeholder';
    card.setAttribute('data-ops-att-placeholder', tabKey);

    const badge = doc.createElement('span');
    badge.className = 'ops-att-placeholder-badge';
    badge.textContent = 'Sẵn sàng cho Đợt 2/4';

    const title = doc.createElement('h2');
    title.className = 'ops-att-placeholder-title';
    title.textContent = def.labelDesktop;

    const scopeMap = {
      all: 'Toàn công ty (3 văn phòng)',
      branch: 'Văn phòng phụ trách',
      own: 'Cá nhân',
      none: 'Chỉ xem Lịch trực'
    };
    const scopeText = scopeMap[normalizeScopeUi(state.actor?.attendanceViewScope)] || 'Theo phân quyền hiện hành';
    const desc = doc.createElement('p');
    desc.className = 'ops-att-placeholder-desc';
    desc.textContent = `Màn hình "${def.labelDesktop}" (phạm vi: ${scopeText}) đã hoàn tất khóa phân quyền và chuẩn bị sẵn cấu trúc cho Đợt 2/4. Không hiển thị số liệu giả lập trên hệ thống. Anh/chị có thể chuyển sang mục Lịch trực để xem và sao chép ảnh Zalo ngay.`;

    card.appendChild(badge);
    card.appendChild(title);
    card.appendChild(desc);

    if (state.tabs.includes('duty')) {
      const goBtn = doc.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'ops-att-btn-secondary';
      goBtn.textContent = 'Mở Lịch trực';
      goBtn.addEventListener('click', () => {
        state.activeTab = 'duty';
        render();
      });
      card.appendChild(goBtn);
    }

    shell.appendChild(card);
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

  function render() {
    if (isDestroyed || !container) return;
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
    sub.textContent = state.canEditDuty
      ? 'Lịch làm việc của các văn phòng'
      : 'Xem lịch trực tất cả văn phòng';

    hLeft.appendChild(h1);
    hLeft.appendChild(sub);
    header.appendChild(hLeft);

    const actorDisplayName = String(state.actor?.name || state.actor?.email || 'Nhân sự').trim();
    const pill = doc.createElement('div');
    pill.className = 'ops-att-role-pill';
    pill.textContent = state.canEditDuty
      ? `${actorDisplayName} · Quyền sửa lịch`
      : `${actorDisplayName} · Chỉ xem`;
    header.appendChild(pill);

    shell.appendChild(header);

    // Zero-tab access guard (e.g., NV006 navigated via direct hash)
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
        if (state.activeTab !== tabKey) {
          state.activeTab = tabKey;
          render();
        }
      });
      tabBar.appendChild(btn);
    }
    shell.appendChild(tabBar);

    if (state.activeTab === 'duty') {
      renderDutyTab(shell);
    } else {
      renderBatch2PlaceholderTab(shell, state.activeTab);
    }

    page.appendChild(shell);
    renderPreviewModal(page);
    container.appendChild(page);
  }

  // Initial synchronous render + live bootstrap fetch
  render();
  loadBootstrap(state.ym);

  return {
    destroy() {
      isDestroyed = true;
      closePreviewModal();
      if (container) container.innerHTML = '';
    }
  };
}

export const renderOpsAttendanceView = mountOpsAttendanceView;
export default mountOpsAttendanceView;
