/**
 * Times Travel CTV v6.11.25 — Founder-Only Web-Native 76-Column RBAC & Directory Order Console
 * (src/views/ops/OpsFounderRbacTab.js)
 *
 * Single Source of Truth directly on Web (/KLV -> Nhân sự -> Phân quyền gốc 76 cột):
 *   - STRICT FOUNDER ONLY: 0-DOM hidden for non-Founder accounts (also enforced 403 FOUNDER_ONLY_FORBIDDEN on server)
 *   - Direct 76-column (A:BX) checkbox editor: 14 Parent Groups (F:S), 19 Child Flags (AL:BD) with visual Parent-OFF guard,
 *     and 14 Independent Special Flags (BK:BX including BO/BP/BW CRM & BX Yêu cầu xuất VAT)
 *   - Instant 1:1 Web Directory Reorder (↑ / ↓) saving straight to portal_public/directory + portal_public/stamp (< 0.5s)
 *   - Add New Staff + Assign 76 Permissions directly on Web (0 Google Sheet needed)
 *   - 1-Click Read-Only CSV/Excel Export (all 76 columns A:BX) + Immutable Audit Trail
 *   - Zero Unicode Emoji, Zero External CDN, Crisp SVG Icons
 */

const FOUNDER_EMAILS = new Set(['founder@timestravel.vn', 'book.timestravel@gmail.com']);

const CANONICAL_TITLES = Object.freeze([
  'Founder&Dos',
  'CEO',
  'Director of sales',
  'SALES MANAGER',
  'Sales Executive',
  'Sales',
  'OP',
  'TOUR OPERATOR',
  'Kế toán tổng hợp',
  'Kế toán thuế',
  'AGM / Kế toán thanh toán'
]);

const CANONICAL_BRANCHES = Object.freeze([
  { value: 'Trụ sở', code: 'HQ' },
  { value: 'VP Phú Thọ', code: 'VPPT' },
  { value: 'VP Đà Nẵng', code: 'VPĐN' },
  { value: 'VP Hà Nội', code: 'VPHN' },
  { value: 'Online', code: 'ONLINE' }
]);

const CANONICAL_LAYOUT_ROLES = Object.freeze([
  'Quản trị tối cao',
  'Quản lý',
  'Quản lý Sales',
  'Sales',
  'Điều hành',
  'Sản phẩm',
  'Kế toán tổng hợp',
  'Kế toán thanh toán',
  'Kế toán thuế',
  'Chờ xác nhận'
]);

const ATTENDANCE_VIEW_SCOPE_OPTIONS = Object.freeze([
  { value: 'none', label: 'Không', sheetLabel: 'Không' },
  { value: 'own', label: 'Cá nhân', sheetLabel: 'Cá nhân' },
  { value: 'branch', label: 'VP mình', sheetLabel: 'VP mình' },
  { value: 'all', label: 'Toàn công ty', sheetLabel: 'Toàn công ty' }
]);

const ATTENDANCE_MARK_OFFICE_OPTIONS = Object.freeze([
  { value: '', label: 'Không chọn', sheetLabel: '' },
  { value: 'VPHN', label: 'HÀ NỘI (VPHN)', sheetLabel: 'HÀ NỘI' },
  { value: 'VPPT', label: 'PHÚ THỌ (VPPT)', sheetLabel: 'PHÚ THỌ' },
  { value: 'VPĐN', label: 'ĐÀ NẴNG (VPĐN)', sheetLabel: 'ĐÀ NẴNG' }
]);

const ATTENDANCE_OFFICE_OPTIONS = Object.freeze([
  { value: 'NONE', label: 'Không chấm công', sheetLabel: 'Không chấm công' },
  { value: 'VPHN', label: 'HÀ NỘI (VPHN)', sheetLabel: 'HÀ NỘI' },
  { value: 'VPPT', label: 'PHÚ THỌ (VPPT)', sheetLabel: 'PHÚ THỌ' },
  { value: 'VPĐN', label: 'ĐÀ NẴNG (VPĐN)', sheetLabel: 'ĐÀ NẴNG' }
]);

const DEFAULT_ATTENDANCE_CATALOG = Object.freeze([
  Object.freeze({ col: 'CA', key: 'attendanceViewScope', label: 'Phạm vi xem công', kind: 'dropdown' }),
  Object.freeze({ col: 'CB', key: 'canMarkAttendance', label: 'Chấm công', kind: 'boolean' }),
  Object.freeze({ col: 'CC', key: 'attendanceMarkOffice', label: 'VP được chấm', kind: 'dropdown' }),
  Object.freeze({ col: 'CD', key: 'canReconcileAttendance', label: 'Đối soát công', kind: 'boolean' }),
  Object.freeze({ col: 'CE', key: 'canCloseCompanyAttendance', label: 'Chốt công toàn công ty', kind: 'boolean' }),
  Object.freeze({ col: 'CF', key: 'canAdjustAnnualLeave', label: 'Điều chỉnh phép năm', kind: 'boolean' }),
  Object.freeze({ col: 'CG', key: 'attendanceOffice', label: 'VP tính công', kind: 'dropdown' })
]);

const DEFAULT_PAYROLL_CATALOG = Object.freeze([
  Object.freeze({ col: 'CH', key: 'canViewCompanyPayroll', label: 'Xem lương/BH toàn công ty', kind: 'boolean' }),
  Object.freeze({ col: 'CI', key: 'canManagePayrollRules', label: 'Thiết lập quy tắc lương/BH', kind: 'boolean' }),
  Object.freeze({ col: 'CJ', key: 'canDraftPayroll', label: 'Lập bảng lương dự kiến', kind: 'boolean' }),
  Object.freeze({ col: 'CK', key: 'canClosePayroll', label: 'Chốt bảng lương', kind: 'boolean' }),
  Object.freeze({ col: 'CL', key: 'canViewPersonalPayslip', label: 'Xem phiếu lương cá nhân', kind: 'boolean' })
]);

function formatAttendanceCsvValue(col, rawVal) {
  if (col === 'CA') {
    const hit = ATTENDANCE_VIEW_SCOPE_OPTIONS.find((o) => o.value === String(rawVal || 'none'));
    return hit ? hit.sheetLabel : String(rawVal || 'Không');
  }
  if (col === 'CC') {
    const hit = ATTENDANCE_MARK_OFFICE_OPTIONS.find((o) => o.value === String(rawVal || ''));
    return hit ? hit.sheetLabel : String(rawVal || '');
  }
  if (col === 'CG') {
    const hit = ATTENDANCE_OFFICE_OPTIONS.find((o) => o.value === String(rawVal || 'NONE'));
    return hit ? hit.sheetLabel : String(rawVal || 'Không chấm công');
  }
  return rawVal === true ? 'TRUE' : 'FALSE';
}

export function isStrictFounderUiActor(actor = {}, activeDataEnv = 'live') {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPersonaReadOnly === true || actor.pilotPersonaActive) return false;
  const email = String(actor.email || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (
    FOUNDER_EMAILS.has(email)
    || role === 'founder'
  ) {
    return true;
  }
  if (activeDataEnv !== 'live' && actor.isSuperAdmin === true) return true;
  return false;
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function formatTimeVn(iso) {
  const s = String(iso || '').trim();
  if (!s) return 'Chưa có';
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return s;
  const vn = new Date(dt.getTime() + 7 * 3600_000);
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mi = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

function ensureFounderRbacStyles(doc) {
  if (doc.getElementById('ops-founder-rbac-css')) return;
  const style = doc.createElement('style');
  style.id = 'ops-founder-rbac-css';
  style.textContent = `
    .ops-frbac-wrap { display: flex; flex-direction: column; gap: 14px; }
    .ops-frbac-hero { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 14px 16px; border-radius: 14px; background: linear-gradient(135deg, #0f2f28 0%, #17493e 100%); color: #fff; }
    .ops-frbac-hero h3 { margin: 0; font-size: 16px; font-weight: 800; letter-spacing: -.01em; }
    .ops-frbac-hero p { margin: 4px 0 0; font-size: 12.5px; color: rgba(255,255,255,.84); }
    .ops-frbac-hero-acts { display: flex; flex-wrap: wrap; gap: 8px; }
    .ops-frbac-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 13px; border-radius: 10px; border: 1px solid #d1d5db; background: #fff; color: #0f2f28; font-size: 12.5px; font-weight: 700; cursor: pointer; min-height: 36px; }
    .ops-frbac-btn:hover { background: #f3f7f5; }
    .ops-frbac-btn:disabled { opacity: .55; cursor: not-allowed; }
    .ops-frbac-btn.is-primary { background: #14532d; color: #fff; border-color: #14532d; }
    .ops-frbac-btn.is-primary:hover { background: #166534; }
    .ops-frbac-btn.is-accent { background: #b45309; color: #fff; border-color: #b45309; }
    .ops-frbac-btn.is-ghost { background: rgba(255,255,255,.14); color: #fff; border-color: rgba(255,255,255,.28); }
    .ops-frbac-btn.is-ghost:hover { background: rgba(255,255,255,.22); }
    .ops-frbac-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
    .ops-frbac-input { flex: 1; min-width: 220px; padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 13px; background: #fff; color: #0f172a; }
    .ops-frbac-select { padding: 8px 11px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 13px; background: #fff; color: #0f172a; }
    .ops-frbac-layout { display: grid; grid-template-columns: minmax(320px, 1.05fr) minmax(380px, 1.35fr); gap: 14px; align-items: start; }
    @media (max-width: 980px) { .ops-frbac-layout { grid-template-columns: 1fr; } }
    .ops-frbac-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; box-shadow: 0 2px 10px rgba(15,47,40,.04); }
    .ops-frbac-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 11px 14px; background: #f8faf9; border-bottom: 1px solid #e2e8f0; font-size: 13px; font-weight: 800; color: #0f2f28; }
    .ops-frbac-list { max-height: 680px; overflow-y: auto; }
    .ops-frbac-row { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-bottom: 1px solid #f1f5f9; cursor: pointer; transition: background .12s; }
    .ops-frbac-row:hover { background: #f8fafc; }
    .ops-frbac-row.is-selected { background: #ecfdf5; border-left: 3px solid #059669; }
    .ops-frbac-ord { width: 26px; text-align: center; font-size: 12px; font-weight: 800; color: #64748b; flex-shrink: 0; }
    .ops-frbac-main { flex: 1; min-width: 0; }
    .ops-frbac-name { font-size: 13.5px; font-weight: 700; color: #0f172a; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .ops-frbac-meta { font-size: 11.5px; color: #64748b; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ops-frbac-pill { display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 999px; font-size: 10.5px; font-weight: 700; }
    .ops-frbac-pill.is-active { background: #dcfce7; color: #166534; }
    .ops-frbac-pill.is-paused { background: #fef3c7; color: #92400e; }
    .ops-frbac-pill.is-departed { background: #e2e8f0; color: #475569; }
    .ops-frbac-pill.is-id { background: #e0f2fe; color: #0369a1; }
    .ops-frbac-move { display: flex; flex-direction: column; gap: 3px; flex-shrink: 0; }
    .ops-frbac-mv-btn { width: 26px; height: 22px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; color: #334155; font-size: 11px; font-weight: 800; cursor: pointer; padding: 0; }
    .ops-frbac-mv-btn:hover:not(:disabled) { background: #e2e8f0; }
    .ops-frbac-mv-btn:disabled { opacity: .35; cursor: not-allowed; }
    .ops-frbac-editor { padding: 14px; display: flex; flex-direction: column; gap: 14px; max-height: 760px; overflow-y: auto; }
    .ops-frbac-grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    @media (max-width: 640px) { .ops-frbac-grid2 { grid-template-columns: 1fr; } }
    .ops-frbac-field { display: flex; flex-direction: column; gap: 4px; }
    .ops-frbac-field label { font-size: 11.5px; font-weight: 700; color: #475569; }
    .ops-frbac-field input, .ops-frbac-field select { padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 12.5px; color: #0f172a; background: #fff; }
    .ops-frbac-sec-title { font-size: 12.5px; font-weight: 800; color: #0f2f28; text-transform: uppercase; letter-spacing: .03em; padding-bottom: 6px; border-bottom: 1px solid #e2e8f0; margin: 4px 0 2px; }
    .ops-frbac-group-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    @media (max-width: 700px) { .ops-frbac-group-grid { grid-template-columns: 1fr; } }
    .ops-frbac-group-box { border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px; background: #f8faf9; }
    .ops-frbac-group-box.is-on { border-color: #86efac; background: #f0fdf4; }
    .ops-frbac-chk { display: flex; align-items: flex-start; gap: 8px; font-size: 12.5px; color: #0f172a; cursor: pointer; user-select: none; }
    .ops-frbac-chk input { margin-top: 2px; width: 15px; height: 15px; accent-color: #0f766e; cursor: pointer; }
    .ops-frbac-chk.is-parent { font-weight: 800; color: #0f2f28; }
    .ops-frbac-children { margin-top: 8px; padding-left: 14px; border-left: 2px solid #cbd5e1; display: flex; flex-direction: column; gap: 6px; }
    .ops-frbac-children.is-dimmed { opacity: .48; }
    .ops-frbac-col-tag { display: inline-block; padding: 1px 5px; border-radius: 5px; background: #e2e8f0; color: #334155; font-size: 10px; font-weight: 800; margin-right: 4px; }
    .ops-frbac-special-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    @media (max-width: 640px) { .ops-frbac-special-grid { grid-template-columns: 1fr; } }
    .ops-frbac-special-item { border: 1px solid #e2e8f0; border-radius: 9px; padding: 8px 10px; background: #fff; }
    .ops-frbac-special-item.is-on { border-color: #86efac; background: #f0fdf4; }
    .ops-frbac-sticky-foot { position: sticky; bottom: 0; background: #fff; border-top: 1px solid #e2e8f0; padding: 10px 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; z-index: 2; }
    .ops-frbac-audit { padding: 10px 14px; display: flex; flex-direction: column; gap: 6px; max-height: 240px; overflow-y: auto; }
    .ops-frbac-audit-row { font-size: 12px; color: #334155; padding: 6px 8px; border-radius: 8px; background: #f8fafc; border: 1px solid #e2e8f0; }
  `;
  doc.head.appendChild(style);
}

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadFounder76Csv(doc, staffRows = [], flagCatalog = {}, meta = {}) {
  const groups = Array.isArray(flagCatalog.groups) ? flagCatalog.groups : [];
  const children = Array.isArray(flagCatalog.children) ? flagCatalog.children : [];
  const specials = Array.isArray(flagCatalog.specials) ? flagCatalog.specials : [];
  const attendanceCols = Array.isArray(flagCatalog.attendance) && flagCatalog.attendance.length
    ? flagCatalog.attendance
    : DEFAULT_ATTENDANCE_CATALOG;
  const payrollCols = Array.isArray(flagCatalog.payroll) ? flagCatalog.payroll : [];
  const includePayroll = payrollCols.length > 0 && (
    meta.hasLiveChClHeaders === true
    || staffRows.some((r) => r?.payrollFlags && Object.keys(r.payrollFlags).length > 0)
  );
  const headers = [
    'STT', 'MÃ NV', 'HỌ TÊN', 'PHÒNG BAN', 'CHỨC VỤ', 'VĂN PHÒNG', 'TRẠNG THÁI',
    'EMAIL KLV (W)', 'SĐT CÔNG VIỆC', 'EMAIL DANH BẠ', 'VAI TRÒ KLV (Y)', 'PHẠM VI ĐƠN (Z)', 'KHÓA ỔN ĐỊNH (AK)',
    ...groups.map((g) => `${g.col}: ${g.label}`),
    ...children.map((c) => `${c.col}: ${c.label}`),
    ...specials.map((s) => `${s.col}: ${s.label}`),
    ...attendanceCols.map((a) => `${a.col}: ${a.label}`),
    ...(includePayroll ? payrollCols.map((p) => `${p.col}: ${p.label}`) : [])
  ];
  const lines = [headers.map(csvEscape).join(',')];
  staffRows.forEach((r, idx) => {
    const row = [
      idx + 1, r.staffId, r.fullName, r.department, r.title, r.branch, r.status,
      r.klvEmail, r.workPhone, r.verifiedWorkEmail, r.layoutRole, r.dataScope, r.stableKey,
      ...groups.map((g) => (r.groups?.[g.col] ? 'TRUE' : 'FALSE')),
      ...children.map((c) => (r.detailFlags?.[c.col] ? 'TRUE' : 'FALSE')),
      ...specials.map((s) => (r.specialFlags?.[s.col] ? 'TRUE' : 'FALSE')),
      ...attendanceCols.map((a) => formatAttendanceCsvValue(
        a.col,
        r.attendanceFlags?.[a.col] !== undefined ? r.attendanceFlags[a.col] : r[a.key]
      )),
      ...(includePayroll ? payrollCols.map((p) => (
        (r.payrollFlags?.[p.col] !== undefined ? r.payrollFlags[p.col] : r[p.key]) ? 'TRUE' : 'FALSE'
      )) : [])
    ];
    lines.push(row.map(csvEscape).join(','));
  });
  const colCountTag = includePayroll ? '90Cot' : '85Cot';
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = doc.createElement('a');
  a.href = url;
  a.download = `TimesTravel_PhanQuyen_${colCountTag}_WebMaster_${new Date().toISOString().slice(0, 10)}.csv`;
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mountOpsFounderRbacTab(hostEl, ctx = {}) {
  const doc = ctx.doc || globalThis.document;
  ensureFounderRbacStyles(doc);

  let destroyed = false;
  let loading = true;
  let saving = false;
  let savingOrder = false;
  let errorMsg = '';
  let searchQ = '';
  let statusFilter = 'all';
  let showAudit = false;
  let orderDirty = false;
  let staffRows = [];
  let flagCatalog = { groups: [], children: [], specials: [], attendance: [...DEFAULT_ATTENDANCE_CATALOG], payroll: [] };
  let matrixColCount = 85;
  let matrixRange = 'A:CG';
  let hasLiveChClHeaders = false;
  let liveSafetyGates = null;
  let auditLogs = [];
  let directoryUpdatedAt = '';
  let selectedId = '';
  let draft = null;

  function makeDraftFromRow(row) {
    if (!row) return null;
    const af = row.attendanceFlags && typeof row.attendanceFlags === 'object' ? row.attendanceFlags : {};
    const pf = row.payrollFlags && typeof row.payrollFlags === 'object' ? row.payrollFlags : {};
    return {
      isNew: false,
      staffId: row.staffId || '',
      fullName: row.fullName || '',
      title: row.title || '',
      department: row.department || '',
      branch: row.branch || 'Trụ sở',
      branchCode: row.branchCode || 'HQ',
      status: row.status || 'ĐANG LÀM',
      klvEmail: row.klvEmail || '',
      ctvEmail: row.ctvEmail || '',
      supportEmail: row.supportEmail || '',
      workPhone: row.workPhone || '',
      verifiedWorkEmail: row.verifiedWorkEmail || '',
      layoutRole: row.layoutRole || 'Sales',
      dataScope: row.dataScope || 'own',
      sheetOrder: row.sheetOrder || staffRows.length + 1,
      groups: { ...(row.groups || {}) },
      detailFlags: { ...(row.detailFlags || {}) },
      specialFlags: { ...(row.specialFlags || {}) },
      attendanceFlags: {
        CA: String(af.CA ?? row.attendanceViewScope ?? 'none'),
        CB: Boolean(af.CB ?? row.canMarkAttendance),
        CC: String(af.CC ?? row.attendanceMarkOffice ?? ''),
        CD: Boolean(af.CD ?? row.canReconcileAttendance),
        CE: Boolean(af.CE ?? row.canCloseCompanyAttendance),
        CF: Boolean(af.CF ?? row.canAdjustAnnualLeave),
        CG: String(af.CG ?? row.attendanceOffice ?? 'NONE')
      },
      payrollFlags: {
        CH: Boolean(pf.CH ?? row.canViewCompanyPayroll),
        CI: Boolean(pf.CI ?? row.canManagePayrollRules),
        CJ: Boolean(pf.CJ ?? row.canDraftPayroll),
        CK: Boolean(pf.CK ?? row.canClosePayroll),
        CL: Boolean(pf.CL ?? row.canViewPersonalPayslip ?? row.canViewOwnPayslip)
      },
      payrollRbacSource: String(row.payrollRbacSource || row.payrollPermissionSource || 'fallback_1254')
    };
  }

  function makeNewStaffDraft() {
    const groups = { F: true, G: true, H: true, I: true, S: true };
    const detailFlags = { AL: true, AM: true, AS: true, BB: true };
    const specialFlags = { BO: true, BX: true };
    return {
      isNew: true,
      staffId: '',
      fullName: '',
      title: 'Sales Executive',
      department: 'Phòng Sales',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      status: 'ĐANG LÀM',
      klvEmail: '',
      ctvEmail: '',
      supportEmail: '',
      workPhone: '',
      verifiedWorkEmail: '',
      layoutRole: 'Sales',
      dataScope: 'own',
      sheetOrder: staffRows.length + 1,
      groups,
      detailFlags,
      specialFlags,
      attendanceFlags: {
        CA: 'own',
        CB: false,
        CC: '',
        CD: false,
        CE: false,
        CF: false,
        CG: 'VPĐN'
      },
      payrollFlags: {
        CH: false,
        CI: false,
        CJ: false,
        CK: false,
        CL: true
      },
      payrollRbacSource: hasLiveChClHeaders ? 'sheet_ch_cl' : 'fallback_1254'
    };
  }

  async function requestApi(body) {
    if (typeof ctx.client?._request === 'function') {
      return await ctx.client._request('/api/ops-staff', { method: 'POST', body });
    }
    throw new Error('Client API chưa sẵn sàng.');
  }

  async function loadMatrix(preserveSelectedId = '') {
    loading = true;
    errorMsg = '';
    render();
    try {
      const res = await requestApi({ action: 'get_founder_rbac_matrix' });
      if (destroyed) return;
      staffRows = Array.isArray(res?.staff) ? res.staff : [];
      const rawCatalog = res?.flagCatalog || { groups: [], children: [], specials: [] };
      flagCatalog = {
        groups: Array.isArray(rawCatalog.groups) ? rawCatalog.groups : [],
        children: Array.isArray(rawCatalog.children) ? rawCatalog.children : [],
        specials: Array.isArray(rawCatalog.specials) ? rawCatalog.specials : [],
        attendance: Array.isArray(rawCatalog.attendance) && rawCatalog.attendance.length
          ? rawCatalog.attendance
          : [...DEFAULT_ATTENDANCE_CATALOG],
        payroll: Array.isArray(rawCatalog.payroll) ? rawCatalog.payroll : [...DEFAULT_PAYROLL_CATALOG]
      };
      matrixColCount = Number(res?.columnCount || 85);
      matrixRange = String(res?.range || (matrixColCount >= 90 ? 'A:CL' : (matrixColCount >= 85 ? 'A:CG' : 'A:BZ')));
      hasLiveChClHeaders = res?.hasLiveChClHeaders === true || matrixColCount >= 90;
      liveSafetyGates = res?.liveSafetyGates || null;
      auditLogs = Array.isArray(res?.auditLogs) ? res.auditLogs : [];
      directoryUpdatedAt = String(res?.directoryUpdatedAt || '');
      orderDirty = false;
      const targetId = preserveSelectedId || selectedId || staffRows[0]?.staffId || '';
      const hit = staffRows.find((r) => r.staffId === targetId) || staffRows[0] || null;
      selectedId = hit ? hit.staffId : '';
      draft = hit ? makeDraftFromRow(hit) : null;
    } catch (err) {
      if (destroyed) return;
      errorMsg = err?.message || 'Không thể tải dữ liệu Phân quyền gốc (76 cột).';
    } finally {
      if (!destroyed) {
        loading = false;
        render();
      }
    }
  }

  async function handleSaveDraft() {
    if (!draft || saving) return;
    if (!String(draft.fullName || '').trim()) {
      ctx.onToast?.('Vui lòng nhập họ tên nhân sự.', 'warning');
      return;
    }
    saving = true;
    render();
    try {
      const res = await requestApi({
        action: 'save_founder_staff_rbac',
        ...draft
      });
      if (destroyed) return;
      const wbMode = res?.sheetWriteback?.mode || '';
      const wbSuffix = wbMode === 'direct_sheets_api'
        ? ' · Đã ghi 2 chiều vào Sheet PHÂN QUYỀN.'
        : (wbMode === 'queued_for_gas_writeback'
          ? ' · Đã xếp hàng Apps Script ghi ngược vào Sheet PHÂN QUYỀN.'
          : '');
      ctx.onToast?.(
        `Đã lưu & áp dụng Live ngay cho ${res.staffId} (${draft.fullName}) · ${Number(res.grantedCount || 0)} quyền hiệu lực · Danh bạ Web: ${Number(res.directoryCount || 0)} người${wbSuffix}`,
        'success'
      );
      await loadMatrix(res.staffId || draft.staffId);
      ctx.onSaved?.();
    } catch (err) {
      if (!destroyed) {
        ctx.onToast?.(err?.message || 'Lỗi khi lưu phân quyền.', 'error');
      }
    } finally {
      if (!destroyed) {
        saving = false;
        render();
      }
    }
  }

  async function handleSaveOrder() {
    if (savingOrder || !staffRows.length) return;
    savingOrder = true;
    render();
    try {
      const orderedStaffIds = staffRows.map((r) => r.staffId).filter(Boolean);
      const res = await requestApi({
        action: 'save_founder_directory_order',
        orderedStaffIds
      });
      if (destroyed) return;
      orderDirty = false;
      ctx.onToast?.(
        `Đã cập nhật thứ tự Danh bạ gốc lên Web Live (${Number(res.directoryCount || 0)} nhân sự hiển thị).`,
        'success'
      );
      await loadMatrix(selectedId);
      ctx.onSaved?.();
    } catch (err) {
      if (!destroyed) {
        ctx.onToast?.(err?.message || 'Lỗi khi lưu thứ tự Danh bạ.', 'error');
      }
    } finally {
      if (!destroyed) {
        savingOrder = false;
        render();
      }
    }
  }

  function moveRow(staffId, delta) {
    const idx = staffRows.findIndex((r) => r.staffId === staffId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= staffRows.length) return;
    const copy = [...staffRows];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    copy.forEach((r, i) => { r.sheetOrder = i + 1; });
    staffRows = copy;
    orderDirty = true;
    render();
  }

  function renderEditor(card) {
    const head = el(doc, 'div', 'ops-frbac-card-head');
    head.appendChild(el(doc, 'span', '', draft.isNew
      ? `Thêm nhân sự mới & Cấp phân quyền (${matrixColCount} cột ${matrixRange})`
      : `Chỉnh phân quyền gốc (${matrixColCount} cột ${matrixRange}): ${draft.staffId} · ${draft.fullName}`));
    const statusPill = el(doc, 'span', `ops-frbac-pill ${draft.status === 'ĐANG LÀM' ? 'is-active' : (draft.status === 'TẠM NGHỈ' ? 'is-paused' : 'is-departed')}`, draft.status);
    head.appendChild(statusPill);
    card.appendChild(head);

    const body = el(doc, 'div', 'ops-frbac-editor');

    // Section 1: Core Profile & Directory
    body.appendChild(el(doc, 'div', 'ops-frbac-sec-title', '1. Hồ sơ nhân sự & Danh bạ Web (Lưu thẳng Firestore)'));
    const g1 = el(doc, 'div', 'ops-frbac-grid2');

    const addInput = (label, key, placeholder = '') => {
      const f = el(doc, 'div', 'ops-frbac-field');
      f.appendChild(el(doc, 'label', '', label));
      const inp = doc.createElement('input');
      inp.value = draft[key] || '';
      inp.placeholder = placeholder;
      inp.addEventListener('input', () => { draft[key] = inp.value; });
      f.appendChild(inp);
      g1.appendChild(f);
    };

    const addSelect = (label, key, options = [], onChangeExtra = null) => {
      const f = el(doc, 'div', 'ops-frbac-field');
      f.appendChild(el(doc, 'label', '', label));
      const sel = doc.createElement('select');
      const curVal = String(draft[key] || '');
      const hasCur = options.some((o) => (typeof o === 'string' ? o : o.value) === curVal);
      if (curVal && !hasCur) {
        const o = doc.createElement('option');
        o.value = curVal;
        o.textContent = curVal;
        sel.appendChild(o);
      }
      for (const opt of options) {
        const o = doc.createElement('option');
        o.value = typeof opt === 'string' ? opt : opt.value;
        o.textContent = typeof opt === 'string' ? opt : opt.label;
        if (o.value === curVal) o.selected = true;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => {
        draft[key] = sel.value;
        if (onChangeExtra) onChangeExtra(sel.value);
      });
      f.appendChild(sel);
      g1.appendChild(f);
    };

    addInput('Họ và tên', 'fullName', 'VD: Nguyễn Văn A');
    addSelect('Chức vụ (Cột C)', 'title', CANONICAL_TITLES);
    addInput('Phòng ban (Cột A)', 'department', 'VD: Phòng Sales / Điều hành / Kế toán');
    addSelect('Văn phòng (Cột V)', 'branch', CANONICAL_BRANCHES.map((b) => ({ value: b.value, label: b.value })), (val) => {
      const hit = CANONICAL_BRANCHES.find((b) => b.value === val);
      if (hit) draft.branchCode = hit.code;
    });
    addSelect('Trạng thái làm việc (Cột E)', 'status', [
      { value: 'ĐANG LÀM', label: 'ĐANG LÀM (Hiện Danh bạ & Đăng nhập)' },
      { value: 'TẠM NGHỈ', label: 'TẠM NGHỈ (Thu hồi phiên, giữ mã NV)' },
      { value: 'ĐÃ NGHỈ', label: 'ĐÃ NGHỈ (Đóng băng HIST vĩnh viễn)' }
    ], () => render());
    addInput('Email đăng nhập KLV (Cột W)', 'klvEmail', 'VD: sales08@timestravel.vn');
    addInput('SĐT công việc (Hiện Danh bạ)', 'workPhone', 'VD: 0969.024.222');
    addInput('Email công việc hiển thị Danh bạ', 'verifiedWorkEmail', 'VD: sales08@timestravel.vn');
    addSelect('Vai trò giao diện KLV (Cột Y)', 'layoutRole', CANONICAL_LAYOUT_ROLES);
    addSelect('Phạm vi xem đơn (Cột Z)', 'dataScope', [
      { value: 'own', label: 'Cá nhân (Chỉ xem đơn của mình)' },
      { value: 'branch', label: 'Chi nhánh (Xem đơn văn phòng)' },
      { value: 'all', label: 'Toàn công ty (Xem mọi đơn)' }
    ]);

    body.appendChild(g1);

    // Section 2: 14 Parent Groups (F:S) + 19 Child Flags (AL:BD)
    body.appendChild(el(doc, 'div', 'ops-frbac-sec-title', '2. 14 Nhóm quyền Cha (F:S) & 19 Quyền Con (AL:BD) — Tắt Cha tự khóa Con'));
    const grpGrid = el(doc, 'div', 'ops-frbac-group-grid');
    const groups = Array.isArray(flagCatalog.groups) ? flagCatalog.groups : [];
    const children = Array.isArray(flagCatalog.children) ? flagCatalog.children : [];

    for (const g of groups) {
      const isOn = draft.groups?.[g.col] === true;
      const box = el(doc, 'div', `ops-frbac-group-box${isOn ? ' is-on' : ''}`);
      const pLbl = el(doc, 'label', 'ops-frbac-chk is-parent');
      const pChk = doc.createElement('input');
      pChk.type = 'checkbox';
      pChk.checked = isOn;
      pChk.setAttribute('data-frbac-group', g.col);
      pChk.addEventListener('change', () => {
        draft.groups[g.col] = pChk.checked;
        render();
      });
      const pSpan = doc.createElement('span');
      const tag = el(doc, 'span', 'ops-frbac-col-tag', g.col);
      pSpan.append(tag, doc.createTextNode(g.label));
      pLbl.append(pChk, pSpan);
      box.appendChild(pLbl);

      const groupChildren = children.filter((c) => c.groupCol === g.col);
      if (groupChildren.length > 0) {
        const chWrap = el(doc, 'div', `ops-frbac-children${isOn ? '' : ' is-dimmed'}`);
        for (const c of groupChildren) {
          const cLbl = el(doc, 'label', 'ops-frbac-chk');
          const cChk = doc.createElement('input');
          cChk.type = 'checkbox';
          cChk.checked = draft.detailFlags?.[c.col] === true;
          cChk.setAttribute('data-frbac-child', c.col);
          cChk.addEventListener('change', () => {
            draft.detailFlags[c.col] = cChk.checked;
            render();
          });
          const cSpan = doc.createElement('span');
          cSpan.append(el(doc, 'span', 'ops-frbac-col-tag', c.col), doc.createTextNode(c.label));
          cLbl.append(cChk, cSpan);
          chWrap.appendChild(cLbl);
        }
        box.appendChild(chWrap);
      }
      grpGrid.appendChild(box);
    }

    // Independent child flags decoupled from any parent group (e.g. BB Lịch trực decoupled from M)
    const independentChildren = children.filter((c) => !c.groupCol);
    if (independentChildren.length > 0) {
      const indBox = el(doc, 'div', 'ops-frbac-group-box is-on');
      indBox.appendChild(el(doc, 'div', 'ops-frbac-chk is-parent', 'Quyền độc lập (không bị khóa bởi nhóm Cha)'));
      const indWrap = el(doc, 'div', 'ops-frbac-children');
      for (const c of independentChildren) {
        const cLbl = el(doc, 'label', 'ops-frbac-chk');
        const cChk = doc.createElement('input');
        cChk.type = 'checkbox';
        cChk.checked = draft.detailFlags?.[c.col] === true;
        cChk.setAttribute('data-frbac-child', c.col);
        cChk.addEventListener('change', () => {
          draft.detailFlags[c.col] = cChk.checked;
          render();
        });
        const cSpan = doc.createElement('span');
        cSpan.append(el(doc, 'span', 'ops-frbac-col-tag', c.col), doc.createTextNode(c.label));
        cLbl.append(cChk, cSpan);
        indWrap.appendChild(cLbl);
      }
      indBox.appendChild(indWrap);
      grpGrid.appendChild(indBox);
    }
    body.appendChild(grpGrid);

    // Section 3: 16 Independent Special Flags (BK:BZ)
    body.appendChild(el(doc, 'div', 'ops-frbac-sec-title', '3. 16 Quyền Đặc biệt Độc lập (BK:BZ — gồm CRM BO/BP/BW, BX Xuất VAT, BY Đề nghị chi, BZ Phân loại thu/chi)'));
    const spGrid = el(doc, 'div', 'ops-frbac-special-grid');
    const specials = Array.isArray(flagCatalog.specials) ? flagCatalog.specials : [];
    for (const s of specials) {
      const isOn = draft.specialFlags?.[s.col] === true;
      const item = el(doc, 'div', `ops-frbac-special-item${isOn ? ' is-on' : ''}`);
      const sLbl = el(doc, 'label', 'ops-frbac-chk');
      const sChk = doc.createElement('input');
      sChk.type = 'checkbox';
      sChk.checked = isOn;
      sChk.setAttribute('data-frbac-special', s.col);
      sChk.addEventListener('change', () => {
        draft.specialFlags[s.col] = sChk.checked;
        render();
      });
      const sSpan = doc.createElement('span');
      sSpan.append(el(doc, 'span', 'ops-frbac-col-tag', s.col), doc.createTextNode(s.label));
      sLbl.append(sChk, sSpan);
      item.appendChild(sLbl);
      spGrid.appendChild(item);
    }
    body.appendChild(spGrid);

    // Section 4: Attendance & Duty Schedule RBAC (CA:CG — 7 independent columns: 3 dropdowns + 4 checkboxes)
    body.appendChild(el(doc, 'div', 'ops-frbac-sec-title', '4. Phân quyền Chấm công & Phép năm (CA:CG — 7 cột độc lập, không bypass bởi Founder/CEO)'));
    const attDropGrid = el(doc, 'div', 'ops-frbac-grid2');
    attDropGrid.setAttribute('data-frbac-section-ca-cg', 'true');
    const attCatalog = Array.isArray(flagCatalog.attendance) && flagCatalog.attendance.length
      ? flagCatalog.attendance
      : DEFAULT_ATTENDANCE_CATALOG;
    const dropdownMetaByCol = {
      CA: ATTENDANCE_VIEW_SCOPE_OPTIONS,
      CC: ATTENDANCE_MARK_OFFICE_OPTIONS,
      CG: ATTENDANCE_OFFICE_OPTIONS
    };
    for (const a of attCatalog.filter((x) => x.kind === 'dropdown')) {
      const f = el(doc, 'div', 'ops-frbac-field');
      const lbl = el(doc, 'label');
      lbl.append(el(doc, 'span', 'ops-frbac-col-tag', a.col), doc.createTextNode(a.label));
      f.appendChild(lbl);
      const sel = doc.createElement('select');
      sel.setAttribute('data-frbac-attendance', a.col);
      const optsList = dropdownMetaByCol[a.col] || [];
      const curVal = String(draft.attendanceFlags?.[a.col] ?? '');
      for (const opt of optsList) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (o.value === curVal) o.selected = true;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => {
        draft.attendanceFlags[a.col] = sel.value;
        render();
      });
      f.appendChild(sel);
      attDropGrid.appendChild(f);
    }
    body.appendChild(attDropGrid);

    const attChkGrid = el(doc, 'div', 'ops-frbac-special-grid');
    for (const a of attCatalog.filter((x) => x.kind !== 'dropdown')) {
      const isOn = draft.attendanceFlags?.[a.col] === true;
      const item = el(doc, 'div', `ops-frbac-special-item${isOn ? ' is-on' : ''}`);
      const aLbl = el(doc, 'label', 'ops-frbac-chk');
      const aChk = doc.createElement('input');
      aChk.type = 'checkbox';
      aChk.checked = isOn;
      aChk.setAttribute('data-frbac-attendance', a.col);
      aChk.addEventListener('change', () => {
        draft.attendanceFlags[a.col] = aChk.checked;
        if (a.col === 'CB' && !aChk.checked) {
          draft.attendanceFlags.CC = '';
        }
        render();
      });
      const aSpan = doc.createElement('span');
      aSpan.append(el(doc, 'span', 'ops-frbac-col-tag', a.col), doc.createTextNode(a.label));
      aLbl.append(aChk, aSpan);
      item.appendChild(aLbl);
      attChkGrid.appendChild(item);
    }
    body.appendChild(attChkGrid);

    // Section 5: Payroll & Insurance RBAC (CH:CL — 5 independent checkboxes, shown when CH:CL catalog present)
    const payCatalog = Array.isArray(flagCatalog.payroll) ? flagCatalog.payroll : [];
    if (payCatalog.length > 0) {
      const payModeLabel = hasLiveChClHeaders
        ? 'Đang đọc trực tiếp từ cột CH:CL trên Sheet'
        : 'Chế độ chờ cột CH:CL thật (Live khóa Fail-Closed cho tới khi bật payrollEnabledLive)';
      body.appendChild(el(doc, 'div', 'ops-frbac-sec-title', `5. Phân quyền Lương & Bảo hiểm (CH:CL — ${payModeLabel})`));
      const payGrid = el(doc, 'div', 'ops-frbac-special-grid');
      payGrid.setAttribute('data-frbac-section-ch-cl', 'true');
      for (const pr of payCatalog) {
        const isOn = draft.payrollFlags?.[pr.col] === true;
        const item = el(doc, 'div', `ops-frbac-special-item${isOn ? ' is-on' : ''}`);
        const pLbl = el(doc, 'label', 'ops-frbac-chk');
        const pChk = doc.createElement('input');
        pChk.type = 'checkbox';
        pChk.checked = isOn;
        pChk.setAttribute('data-frbac-payroll', pr.col);
        pChk.addEventListener('change', () => {
          draft.payrollFlags[pr.col] = pChk.checked;
          render();
        });
        const pSpan = doc.createElement('span');
        pSpan.append(el(doc, 'span', 'ops-frbac-col-tag', pr.col), doc.createTextNode(pr.label));
        pLbl.append(pChk, pSpan);
        item.appendChild(pLbl);
        payGrid.appendChild(item);
      }
      body.appendChild(payGrid);
    }
    card.appendChild(body);

    const foot = el(doc, 'div', 'ops-frbac-sticky-foot');
    foot.appendChild(el(doc, 'span', '', 'Lưu trực tiếp vào Firestore & cập nhật Danh bạ Web Live tức thì (0 cần Google Sheet).'));
    const saveBtn = el(doc, 'button', 'ops-frbac-btn is-primary', saving ? 'Đang lưu Live...' : 'Lưu & Áp dụng Live ngay');
    saveBtn.type = 'button';
    saveBtn.disabled = saving;
    saveBtn.setAttribute('data-frbac-save-btn', 'true');
    saveBtn.addEventListener('click', handleSaveDraft);
    foot.appendChild(saveBtn);
    card.appendChild(foot);
  }

  function render() {
    if (destroyed) return;
    hostEl.innerHTML = '';
    const wrap = el(doc, 'div', 'ops-frbac-wrap');
    wrap.setAttribute('data-ops-founder-rbac-console', 'true');

    // Hero Header
    const hero = el(doc, 'div', 'ops-frbac-hero');
    const heroInfo = el(doc, 'div');
    const gateNote = liveSafetyGates
      ? ` · Gates Live: Chấm công=${liveSafetyGates.attendanceEnabledLive ? 'Bật' : 'Tạm dừng'}, Lương=${liveSafetyGates.payrollEnabledLive ? 'Bật' : 'Khóa'}`
      : '';
    heroInfo.append(
      el(doc, 'h3', '', `Quản trị Phân quyền Gốc (${matrixColCount} cột ${matrixRange}) & Thứ tự Danh bạ · Chỉ Founder`),
      el(doc, 'p', '', `Chỉnh sửa trực tiếp trên Web, lưu thẳng Firestore (< 1 giây) và tự cập nhật Danh bạ Live${directoryUpdatedAt ? ` · Danh bạ cập nhật: ${formatTimeVn(directoryUpdatedAt)}` : ''}${gateNote}.`)
    );
    const heroActs = el(doc, 'div', 'ops-frbac-hero-acts');

    const newBtn = el(doc, 'button', 'ops-frbac-btn is-ghost', '+ Thêm nhân sự mới');
    newBtn.type = 'button';
    newBtn.setAttribute('data-frbac-new-staff', 'true');
    newBtn.addEventListener('click', () => {
      selectedId = '__new__';
      draft = makeNewStaffDraft();
      render();
    });

    const expBtn = el(doc, 'button', 'ops-frbac-btn is-ghost', `Xuất bảng ${Math.max(85, matrixColCount)} cột (CSV/Excel)`);
    expBtn.type = 'button';
    expBtn.setAttribute('data-frbac-export-csv', 'true');
    expBtn.addEventListener('click', () => downloadFounder76Csv(doc, staffRows, flagCatalog, { hasLiveChClHeaders }));

    const auditBtn = el(doc, 'button', 'ops-frbac-btn is-ghost', showAudit ? 'Ẩn nhật ký' : `Nhật ký (${auditLogs.length})`);
    auditBtn.type = 'button';
    auditBtn.addEventListener('click', () => { showAudit = !showAudit; render(); });

    heroActs.append(newBtn, expBtn, auditBtn);
    hero.append(heroInfo, heroActs);
    wrap.appendChild(hero);

    if (loading) {
      wrap.appendChild(el(doc, 'div', 'ops-frbac-card', ''));
      wrap.lastChild.style.padding = '18px';
      wrap.lastChild.textContent = 'Đang tải ma trận Phân quyền gốc 76 cột từ Firestore...';
      hostEl.appendChild(wrap);
      return;
    }

    if (errorMsg) {
      const errCard = el(doc, 'div', 'ops-frbac-card');
      errCard.style.padding = '16px';
      errCard.style.color = '#991b1b';
      errCard.textContent = errorMsg;
      wrap.appendChild(errCard);
      hostEl.appendChild(wrap);
      return;
    }

    if (showAudit) {
      const aCard = el(doc, 'div', 'ops-frbac-card');
      aCard.appendChild(el(doc, 'div', 'ops-frbac-card-head', 'Nhật ký thay đổi Phân quyền gốc & Thứ tự Danh bạ (25 lượt gần nhất)'));
      const aBody = el(doc, 'div', 'ops-frbac-audit');
      if (!auditLogs.length) {
        aBody.appendChild(el(doc, 'div', 'ops-frbac-audit-row', 'Chưa có lượt chỉnh sửa nào từ giao diện Founder.'));
      } else {
        for (const a of auditLogs) {
          aBody.appendChild(el(doc, 'div', 'ops-frbac-audit-row', `[${formatTimeVn(a.at)}] ${a.actorEmail}: ${a.summary}`));
        }
      }
      aCard.appendChild(aBody);
      wrap.appendChild(aCard);
    }

    // Toolbar
    const tb = el(doc, 'div', 'ops-frbac-toolbar');
    const searchInp = doc.createElement('input');
    searchInp.className = 'ops-frbac-input';
    searchInp.placeholder = 'Tìm nhanh theo tên, Mã NV, chức vụ hoặc email...';
    searchInp.value = searchQ;
    searchInp.addEventListener('input', () => { searchQ = searchInp.value; render(); });

    const stSel = doc.createElement('select');
    stSel.className = 'ops-frbac-select';
    for (const [val, lbl] of [['all', 'Tất cả trạng thái'], ['active', 'Đang làm'], ['paused', 'Tạm nghỉ'], ['departed', 'Đã nghỉ']]) {
      const o = doc.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (val === statusFilter) o.selected = true;
      stSel.appendChild(o);
    }
    stSel.addEventListener('change', () => { statusFilter = stSel.value; render(); });

    tb.append(searchInp, stSel);
    if (orderDirty) {
      const saveOrdBtn = el(doc, 'button', 'ops-frbac-btn is-accent', savingOrder ? 'Đang lưu thứ tự...' : 'Lưu thứ tự Danh bạ lên Web ngay');
      saveOrdBtn.type = 'button';
      saveOrdBtn.disabled = savingOrder;
      saveOrdBtn.setAttribute('data-frbac-save-order', 'true');
      saveOrdBtn.addEventListener('click', handleSaveOrder);
      tb.appendChild(saveOrdBtn);
    }
    wrap.appendChild(tb);

    // Master-Detail Layout
    const layout = el(doc, 'div', 'ops-frbac-layout');

    // Left: Staff List with 1:1 Order Controls
    const leftCard = el(doc, 'div', 'ops-frbac-card');
    const filtered = staffRows.filter((r) => {
      if (statusFilter === 'active' && !r.isWorking) return false;
      if (statusFilter === 'paused' && !r.isPaused) return false;
      if (statusFilter === 'departed' && !r.isDeparted) return false;
      if (searchQ.trim()) {
        const hay = `${r.staffId} ${r.fullName} ${r.title} ${r.department} ${r.klvEmail} ${r.branch}`.toLowerCase();
        if (!hay.includes(searchQ.trim().toLowerCase())) return false;
      }
      return true;
    });
    leftCard.appendChild(el(doc, 'div', 'ops-frbac-card-head', `Thứ tự Danh bạ & Nhân sự (${filtered.length}/${staffRows.length}) · Dùng ↑ ↓ để đổi vị trí`));
    const listWrap = el(doc, 'div', 'ops-frbac-list');
    filtered.forEach((r, idx) => {
      const row = el(doc, 'div', `ops-frbac-row${selectedId === r.staffId ? ' is-selected' : ''}`);
      row.setAttribute('data-frbac-staff-row', r.staffId);
      row.addEventListener('click', () => {
        selectedId = r.staffId;
        draft = makeDraftFromRow(r);
        render();
      });

      row.appendChild(el(doc, 'div', 'ops-frbac-ord', String(r.sheetOrder || idx + 1)));

      const main = el(doc, 'div', 'ops-frbac-main');
      const nameRow = el(doc, 'div', 'ops-frbac-name');
      nameRow.append(
        el(doc, 'span', 'ops-frbac-pill is-id', r.staffId || 'NV'),
        doc.createTextNode(r.fullName || '—'),
        el(doc, 'span', `ops-frbac-pill ${r.isWorking ? 'is-active' : (r.isPaused ? 'is-paused' : 'is-departed')}`, r.status)
      );
      const meta = el(doc, 'div', 'ops-frbac-meta', `${r.title || '—'} · ${r.branch || '—'} · ${r.klvEmail || 'Chưa có email'} · ${r.grantedCount}/${r.totalFlagsCount} quyền`);
      main.append(nameRow, meta);
      row.appendChild(main);

      if (!searchQ.trim() && statusFilter === 'all') {
        const mv = el(doc, 'div', 'ops-frbac-move');
        const up = el(doc, 'button', 'ops-frbac-mv-btn', '↑');
        up.type = 'button';
        up.disabled = idx === 0;
        up.setAttribute('aria-label', `Đẩy ${r.fullName} lên`);
        up.addEventListener('click', (e) => { e.stopPropagation(); moveRow(r.staffId, -1); });
        const dn = el(doc, 'button', 'ops-frbac-mv-btn', '↓');
        dn.type = 'button';
        dn.disabled = idx === filtered.length - 1;
        dn.setAttribute('aria-label', `Đẩy ${r.fullName} xuống`);
        dn.addEventListener('click', (e) => { e.stopPropagation(); moveRow(r.staffId, 1); });
        mv.append(up, dn);
        row.appendChild(mv);
      }

      listWrap.appendChild(row);
    });
    leftCard.appendChild(listWrap);
    layout.appendChild(leftCard);

    // Right: 76-Column Permission Editor
    const rightCard = el(doc, 'div', 'ops-frbac-card');
    if (draft) {
      renderEditor(rightCard);
    } else {
      rightCard.style.padding = '24px';
      rightCard.textContent = 'Chọn một nhân sự bên trái hoặc bấm "+ Thêm nhân sự mới" để chỉnh sửa 76 quyền trực tiếp.';
    }
    layout.appendChild(rightCard);
    wrap.appendChild(layout);
    hostEl.appendChild(wrap);
  }

  loadMatrix();

  return () => {
    destroyed = true;
  };
}
