/**
 * Times Travel CTV v6.8.4 — Internal Staff Directory, 4-Bucket HR Import & Pilot-Safe Login Lock View (src/views/ops/OpsStaffView.js)
 * Export: mountOpsStaffView(container, ctx) (and alias renderOpsStaffView)
 * Features:
 *   - Staff directory (NV001..NV1000, Name, Role, Canonical Branch VPĐN/VPPT/VPHN/ONLINE, 7-char Referral Code, Linked Emails, Lock status)
 *   - Add Pilot Dummy Staff modal & Profile Detail/Edit modal
 *   - Sensitive HR section (CCCD, personal phone, salary, bank account) rendered ONLY when ctx.actor?.canViewStaffSensitive === true
 *   - Batch HR Import UI (paste CSV/TSV -> 4-bucket preview: Giữ mã / Cấp mới / Cập nhật hồ sơ / Cần đối soát -> Commit safe buckets only)
 *   - Per-profile 'Khóa đăng nhập' / 'Mở khóa' confirmation dialog with Pilot-dummy safety notice
 * Zero Emoji / Dingbat Unicode, Zero external CDN, strictly safe DOM construction.
 */

import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';

const BRANCH_OPTIONS = Object.freeze([
  { code: 'VPĐN', label: 'VPĐN — Văn phòng Đà Nẵng' },
  { code: 'VPPT', label: 'VPPT — Văn phòng Phú Thọ' },
  { code: 'VPHN', label: 'VPHN — Văn phòng Hà Nội' },
  { code: 'ONLINE', label: 'ONLINE — Làm việc từ xa' }
]);

const ROLE_OPTIONS = Object.freeze([
  { value: 'sales', label: 'Sales' },
  { value: 'ops_operator', label: 'Điều hành' },
  { value: 'ops_product', label: 'Sản phẩm / Nguồn hàng' },
  { value: 'ops_accountant', label: 'Kế toán' },
  { value: 'ops_manager', label: 'Quản lý' },
  { value: 'team_lead', label: 'Trưởng nhóm' },
  { value: 'director', label: 'Giám đốc' }
]);

const ROLE_LABEL_MAP = Object.freeze(
  ROLE_OPTIONS.reduce((acc, item) => {
    acc[item.value] = item.label;
    return acc;
  }, {
    super_admin: 'Quản trị',
    founder: 'Founder',
    agm: 'AGM',
    manager: 'Quản lý',
    accountant: 'Kế toán',
    product: 'Sản phẩm',
    operator: 'Điều hành'
  })
);

const REASON_LABELS = Object.freeze({
  MISSING_FULL_NAME: 'Thiếu họ tên',
  INVALID_STAFF_ID_FORMAT: 'Sai định dạng mã NV (NVxxx)',
  DUPLICATE_STAFF_ID: 'Trùng mã NV trong danh sách nhập',
  BLANK_OR_AMBIGUOUS_STATUS: 'Trạng thái làm việc để trống hoặc chưa rõ',
  MULTIPLE_EMAILS_IN_CELL: 'Nhiều hơn 1 email trong cùng một ô',
  MISSING_OR_INVALID_EMAIL: 'Thiếu hoặc sai định dạng email',
  UNVERIFIED_EMAIL: 'Email chưa được xác minh',
  SHARED_OR_HANDOVER_MAILBOX: 'Hộp thư dùng chung / bàn giao',
  EMAIL_COLLIDES_WITH_EXISTING_STAFF: 'Email đã gắn với hồ sơ NV khác',
  EMAIL_COLLIDES_WITH_OTHER_STAFF: 'Email trùng với mã NV khác',
  DUPLICATE_EMAIL_IN_BATCH: 'Trùng email trong đợt nhập'
});

const SAMPLE_IMPORT_TSV = [
  'staffId\tfullName\temail\tbranch\trole\tstatus',
  'NV901\tNguyễn Minh Thử (Pilot)\tnv901.sales@pilot.timestravel.test\tVPĐN\tsales\tactive',
  'NV902\tTrần Thu Thảo (Pilot)\tnv902.ops@pilot.timestravel.test\tVPPT\tops_manager\tactive',
  '\tPhạm Gia Huy (Pilot Mới)\tphamhuy.new@pilot.timestravel.test\tVPHN\tsales\tactive',
  'NV024\tNhân sự trùng mã A\tdup.a@pilot.timestravel.test\tVPĐN\tsales\tactive',
  'NV024\tNhân sự trùng mã B\tdup.b@pilot.timestravel.test\tVPĐN\tsales\tactive',
  'NV018\tNhân sự trống trạng thái\tnv018.blank@pilot.timestravel.test\tVPPT\tsales\t',
  'NV014\tNhân sự 2 email\ta1@pilot.timestravel.test; a2@pilot.timestravel.test\tVPHN\tsales\tactive',
  '\tHộp thư chung\tbooking@timestravel.vn\tONLINE\tsales\tactive'
].join('\n');

function svgIcon(kind) {
  if (kind === 'lock') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
  }
  if (kind === 'unlock') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>';
  }
  if (kind === 'plus') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>';
  }
  if (kind === 'upload') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>';
  }
  if (kind === 'shield') {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>';
  }
  return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>';
}

function ensureScopedStyles(doc) {
  const head = doc.head || doc.getElementsByTagName('head')[0];
  if (!head || head.querySelector('style[data-tt-ops-staff-css="1"]')) return;
  const style = doc.createElement('style');
  style.setAttribute('data-tt-ops-staff-css', '1');
  style.textContent = `
#tt-ops-root .ops-staff-page { display: flex; flex-direction: column; gap: 14px; width: 100%; max-width: 100%; }
#tt-ops-root .ops-staff-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }
#tt-ops-root .ops-staff-title { margin: 0; font-size: 20px; font-weight: 800; color: var(--ops-ink); }
#tt-ops-root .ops-staff-sub { margin: 4px 0 0; font-size: 13px; color: var(--ops-muted); }
#tt-ops-root .ops-staff-actions { display: flex; flex-wrap: wrap; gap: 8px; }
#tt-ops-root .ops-staff-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 13px; border-radius: 10px; border: 1px solid var(--ops-border-strong); background: var(--ops-card); color: var(--ops-ink); font-weight: 600; font-size: 13px; }
#tt-ops-root .ops-staff-btn:hover { border-color: var(--ops-brand); color: var(--ops-brand); }
#tt-ops-root .ops-staff-btn.is-primary { background: var(--ops-brand); border-color: var(--ops-brand); color: #fff; }
#tt-ops-root .ops-staff-btn.is-primary:hover { background: var(--ops-brand-hover); color: #fff; }
#tt-ops-root .ops-staff-btn.is-danger { background: var(--ops-red-bg); border-color: var(--ops-red-border); color: var(--ops-red-ink); }
#tt-ops-root .ops-staff-btn.is-success { background: var(--ops-green-bg); border-color: var(--ops-green-border); color: var(--ops-green-ink); }
#tt-ops-root .ops-staff-btn.is-sm { padding: 5px 10px; font-size: 12px; }
#tt-ops-root .ops-staff-banner { display: flex; align-items: flex-start; gap: 10px; padding: 11px 14px; border-radius: 12px; background: var(--ops-amber-bg); border: 1px solid var(--ops-amber-border); color: var(--ops-amber-ink); font-size: 13px; }
#tt-ops-root .ops-staff-card { background: var(--ops-card); border: 1px solid var(--ops-border); border-radius: var(--ops-radius); padding: 14px; box-shadow: var(--ops-shadow); }
#tt-ops-root .ops-staff-filters { display: grid; grid-template-columns: minmax(0, 1fr) 150px 150px; gap: 10px; }
#tt-ops-root .ops-staff-input, #tt-ops-root .ops-staff-select, #tt-ops-root .ops-staff-textarea { width: 100%; border: 1px solid var(--ops-border-strong); border-radius: 10px; background: var(--ops-card); padding: 8px 11px; font-size: 13.5px; color: var(--ops-ink); }
#tt-ops-root .ops-staff-textarea { min-height: 120px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; resize: vertical; }
#tt-ops-root .ops-staff-table-wrap { width: 100%; overflow-x: auto; }
#tt-ops-root .ops-staff-table { width: 100%; border-collapse: collapse; font-size: 13px; min-width: 720px; }
#tt-ops-root .ops-staff-table th { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--ops-border); color: var(--ops-muted); font-weight: 700; font-size: 12px; text-transform: uppercase; letter-spacing: 0.03em; }
#tt-ops-root .ops-staff-table td { padding: 10px 8px; border-bottom: 1px solid var(--ops-border); vertical-align: middle; }
#tt-ops-root .ops-staff-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }
#tt-ops-root .ops-staff-pill.is-id { background: var(--ops-brand-soft); color: var(--ops-brand); border: 1px solid var(--ops-brand-border); }
#tt-ops-root .ops-staff-pill.is-branch { background: var(--ops-blue-bg); color: var(--ops-blue); border: 1px solid var(--ops-blue-border); }
#tt-ops-root .ops-staff-pill.is-active { background: var(--ops-green-bg); color: var(--ops-green-ink); border: 1px solid var(--ops-green-border); }
#tt-ops-root .ops-staff-pill.is-locked { background: var(--ops-red-bg); color: var(--ops-red-ink); border: 1px solid var(--ops-red-border); }
#tt-ops-root .ops-staff-pill.is-dummy { background: var(--ops-amber-bg); color: var(--ops-amber-ink); border: 1px solid var(--ops-amber-border); }
#tt-ops-root .ops-staff-pill.is-code { background: var(--ops-input); color: var(--ops-ink); border: 1px solid var(--ops-border-strong); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
#tt-ops-root .ops-staff-bucket-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 12px 0; }
#tt-ops-root .ops-staff-bucket { border-radius: 12px; padding: 10px 12px; border: 1px solid var(--ops-border); background: var(--ops-input); }
#tt-ops-root .ops-staff-bucket.is-keep { background: var(--ops-blue-bg); border-color: var(--ops-blue-border); color: var(--ops-blue); }
#tt-ops-root .ops-staff-bucket.is-new { background: var(--ops-green-bg); border-color: var(--ops-green-border); color: var(--ops-green-ink); }
#tt-ops-root .ops-staff-bucket.is-upd { background: var(--ops-amber-bg); border-color: var(--ops-amber-border); color: var(--ops-amber-ink); }
#tt-ops-root .ops-staff-bucket.is-rec { background: var(--ops-red-bg); border-color: var(--ops-red-border); color: var(--ops-red-ink); }
#tt-ops-root .ops-staff-bucket-num { font-size: 22px; font-weight: 800; line-height: 1.1; }
#tt-ops-root .ops-staff-bucket-lbl { font-size: 12px; font-weight: 700; margin-top: 3px; }
#tt-ops-root .ops-staff-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
#tt-ops-root .ops-staff-field { display: flex; flex-direction: column; gap: 4px; }
#tt-ops-root .ops-staff-field.is-full { grid-column: 1 / -1; }
#tt-ops-root .ops-staff-label { font-size: 12px; font-weight: 700; color: var(--ops-ink-soft); }
#tt-ops-root .ops-staff-sensitive-box { margin-top: 12px; padding: 12px; border-radius: 12px; border: 1px dashed var(--ops-border-strong); background: var(--ops-bg); }
#tt-ops-root .ops-staff-modal-foot { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
#tt-ops-root .ops-staff-mobile-cards { display: none; flex-direction: column; gap: 10px; }
#tt-ops-root .ops-staff-mcard { border: 1px solid var(--ops-border); border-radius: 12px; padding: 12px; background: var(--ops-card); display: flex; flex-direction: column; gap: 8px; }
@media (max-width: 760px) {
  #tt-ops-root .ops-staff-filters { grid-template-columns: 1fr; }
  #tt-ops-root .ops-staff-bucket-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  #tt-ops-root .ops-staff-form-grid { grid-template-columns: 1fr; }
  #tt-ops-root .ops-staff-table-wrap { display: none; }
  #tt-ops-root .ops-staff-mobile-cards { display: flex; }
}
`;
  head.appendChild(style);
}

function splitDelimitedLine(line, delimiter) {
  if (delimiter === '\t') return line.split('\t').map((c) => c.trim());
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/**
 * Parse pasted CSV or TSV HR rows into structured objects for preview_import / commit_import.
 * Always preserves the status key (even when blank) so blank-status rows like NV018 are caught.
 */
export function parseStaffImportText(rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  if (!lines.length) return [];

  const delimiter = lines[0].includes('\t') ? '\t' : ',';
  const firstCols = splitDelimitedLine(lines[0], delimiter);
  const normHeader = firstCols.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const hasHeader = normHeader.some((h) => ['staffid', 'manv', 'fullname', 'hoten', 'email', 'workemail', 'status', 'trangthai'].includes(h));

  const mapHeaderKey = (norm) => {
    if (['staffid', 'manv', 'code', 'id'].includes(norm)) return 'staffId';
    if (['fullname', 'name', 'hoten', 'ten'].includes(norm)) return 'fullName';
    if (['email', 'workemail', 'emails', 'mail'].includes(norm)) return 'email';
    if (['branch', 'branchcode', 'office', 'chinhanh', 'vanphong'].includes(norm)) return 'branch';
    if (['role', 'staffrole', 'chucvu', 'vaitro', 'position'].includes(norm)) return 'role';
    if (['status', 'trangthai'].includes(norm)) return 'status';
    if (['emailverified', 'xacminhemail'].includes(norm)) return 'emailVerified';
    if (['issharedmailbox', 'shared', 'dungchung'].includes(norm)) return 'isSharedMailbox';
    if (['ispilotdummy', 'pilotdummy'].includes(norm)) return 'isPilotDummy';
    return '';
  };

  const defaultCols = ['staffId', 'fullName', 'email', 'branch', 'role', 'status'];
  const headerKeys = hasHeader ? normHeader.map(mapHeaderKey) : defaultCols;
  const dataLines = hasHeader ? lines.slice(1) : lines;

  return dataLines.map((line) => {
    const cols = splitDelimitedLine(line, delimiter);
    const obj = {
      staffId: '',
      fullName: '',
      email: '',
      branch: '',
      role: 'sales',
      status: ''
    };
    headerKeys.forEach((key, idx) => {
      if (!key) return;
      const val = cols[idx] !== undefined ? cols[idx] : '';
      obj[key] = val;
    });
    return obj;
  });
}

function normalizeStaffFold(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function formatReasonsVi(reasons = []) {
  if (!Array.isArray(reasons) || !reasons.length) return 'Hợp lệ';
  return reasons.map((r) => REASON_LABELS[r] || r).join('; ');
}

export async function mountOpsStaffView(container, ctx = {}) {
  const doc = ctx.doc || globalThis.document;
  if (!container || !doc) return () => {};
  ensureScopedStyles(doc);

  const actor = ctx.actor || {};
  const canViewStaff = actor.canViewStaff === true || actor.isSuperAdmin === true;
  const canViewSensitive = actor.canViewStaffSensitive === true;
  const activeDataEnv = String(ctx.bootstrap?.config?.activeDataEnv || 'pilot').toLowerCase();

  let destroyed = false;
  let staffList = [];
  let loading = false;
  let loadError = '';
  let filterQ = '';
  let filterBranch = '';
  let filterStatus = '';
  let activeModalBackdrop = null;
  const pageState = createOpsPageSizeState({ defaultSize: '10', batchSize: 100 });

  function getFilteredStaff() {
    const qFold = normalizeStaffFold(filterQ);
    const seen = new Set();
    return staffList.filter((prof) => {
      if (!prof || typeof prof !== 'object') return false;
      const dedupeKey = String(prof.staffId || prof.email || '').trim().toUpperCase();
      if (dedupeKey) {
        if (seen.has(dedupeKey)) return false;
        seen.add(dedupeKey);
      }
      if (filterBranch) {
        const br = String(prof.branchCode || prof.branch || '').trim().toUpperCase();
        if (br !== filterBranch.toUpperCase()) return false;
      }
      if (filterStatus) {
        const st = String(prof.status || 'active').trim().toLowerCase();
        if (st !== filterStatus.toLowerCase()) return false;
      }
      if (qFold) {
        const hay = normalizeStaffFold([
          prof.staffId,
          prof.fullName,
          prof.email,
          Array.isArray(prof.linkedEmails) ? prof.linkedEmails.join(' ') : '',
          prof.referralCode,
          prof.legacyReferralCode,
          prof.branchCode,
          prof.branch,
          prof.role,
          ROLE_LABEL_MAP[String(prof.role || '').toLowerCase()] || ''
        ].join(' '));
        if (!hay.includes(qFold)) return false;
      }
      return true;
    });
  }

  container.innerHTML = '';

  if (!canViewStaff) {
    const deny = doc.createElement('div');
    deny.className = 'ops-alert ops-alert-red';
    deny.textContent = 'Tài khoản của bạn không có quyền xem mục Nhân viên nội bộ (yêu cầu quyền ops_staff_view hoặc Founder).';
    container.appendChild(deny);
    return () => { destroyed = true; };
  }

  const root = doc.createElement('div');
  root.className = 'ops-staff-page';
  container.appendChild(root);

  function closeModal() {
    if (activeModalBackdrop && activeModalBackdrop.parentNode) {
      activeModalBackdrop.parentNode.removeChild(activeModalBackdrop);
    }
    activeModalBackdrop = null;
  }

  function onKeyDown(ev) {
    if (ev.key === 'Escape' && activeModalBackdrop) closeModal();
  }
  doc.addEventListener('keydown', onKeyDown);

  function openModal(titleText, buildBodyFn) {
    closeModal();
    const host = ctx.rootEl || container;
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-modal-backdrop';
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    const modal = doc.createElement('div');
    modal.className = 'ops-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', titleText);
    modal.style.maxWidth = '680px';
    modal.style.width = 'min(94vw, 680px)';
    modal.style.maxHeight = '88vh';
    modal.style.overflowY = 'auto';

    const head = doc.createElement('div');
    head.className = 'ops-modal-head';
    const h3 = doc.createElement('h3');
    h3.className = 'ops-modal-title';
    h3.textContent = titleText;
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ops-modal-close';
    closeBtn.setAttribute('aria-label', 'Đóng');
    closeBtn.textContent = 'x';
    closeBtn.addEventListener('click', closeModal);
    head.append(h3, closeBtn);

    const body = doc.createElement('div');
    buildBodyFn(body);

    modal.append(head, body);
    backdrop.appendChild(modal);
    host.appendChild(backdrop);
    activeModalBackdrop = backdrop;
  }

  async function loadStaff() {
    if (destroyed) return;
    loading = true;
    loadError = '';
    render();
    try {
      const res = await ctx.client.listStaffProfiles({
        q: filterQ || undefined,
        branchCode: filterBranch || undefined,
        status: filterStatus || undefined
      });
      if (destroyed) return;
      staffList = Array.isArray(res?.items) ? res.items : [];
      loading = false;
      render();
    } catch (err) {
      if (destroyed) return;
      loading = false;
      loadError = err?.message || 'Không thể tải danh sách nhân viên.';
      render();
    }
  }

  function openProfileModal(existingProfile = null) {
    const isEdit = Boolean(existingProfile && existingProfile.staffId);
    const prof = existingProfile || {
      fullName: '',
      role: 'sales',
      branchCode: 'VPĐN',
      email: activeDataEnv === 'pilot' ? 'nhanvien.test@pilot.timestravel.test' : '',
      linkedEmails: [],
      status: 'active',
      isPilotDummy: activeDataEnv === 'pilot'
    };

    const title = isEdit
      ? `Hồ sơ nhân viên · ${prof.staffId}`
      : (activeDataEnv === 'pilot' ? 'Thêm nhân sự thử nghiệm (Pilot Dummy)' : 'Thêm hồ sơ nhân viên mới');

    openModal(title, (body) => {
      const form = doc.createElement('form');
      const grid = doc.createElement('div');
      grid.className = 'ops-staff-form-grid';

      const makeField = (labelText, inputEl, full = false) => {
        const wrap = doc.createElement('label');
        wrap.className = `ops-staff-field${full ? ' is-full' : ''}`;
        const lbl = doc.createElement('span');
        lbl.className = 'ops-staff-label';
        lbl.textContent = labelText;
        wrap.append(lbl, inputEl);
        return wrap;
      };

      if (isEdit) {
        const idRead = doc.createElement('input');
        idRead.className = 'ops-staff-input';
        idRead.value = `${prof.staffId} (Bất biến — không thay đổi khi sửa hồ sơ)`;
        idRead.disabled = true;
        grid.appendChild(makeField('Mã nhân viên', idRead, true));
      }

      const nameIn = doc.createElement('input');
      nameIn.className = 'ops-staff-input';
      nameIn.required = true;
      nameIn.value = prof.fullName || '';
      nameIn.placeholder = 'Ví dụ: Nguyễn Minh Thử (Pilot)';
      grid.appendChild(makeField('Họ và tên *', nameIn));

      const roleSel = doc.createElement('select');
      roleSel.className = 'ops-staff-select';
      for (const opt of ROLE_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if ((prof.role || 'sales') === opt.value) o.selected = true;
        roleSel.appendChild(o);
      }
      grid.appendChild(makeField('Vai trò', roleSel));

      const branchSel = doc.createElement('select');
      branchSel.className = 'ops-staff-select';
      for (const b of BRANCH_OPTIONS) {
        const o = doc.createElement('option');
        o.value = b.code;
        o.textContent = b.label;
        if ((prof.branchCode || 'VPĐN') === b.code) o.selected = true;
        branchSel.appendChild(o);
      }
      grid.appendChild(makeField('Chi nhánh chuẩn', branchSel));

      const statusSel = doc.createElement('select');
      statusSel.className = 'ops-staff-select';
      for (const st of [
        { v: 'active', l: 'Đang làm việc' },
        { v: 'inactive', l: 'Tạm ngưng' },
        { v: 'departed', l: 'Đã nghỉ việc' }
      ]) {
        const o = doc.createElement('option');
        o.value = st.v;
        o.textContent = st.l;
        if ((prof.status || 'active') === st.v) o.selected = true;
        statusSel.appendChild(o);
      }
      grid.appendChild(makeField('Trạng thái công tác', statusSel));

      const emailIn = doc.createElement('input');
      emailIn.type = 'email';
      emailIn.required = true;
      emailIn.className = 'ops-staff-input';
      emailIn.value = prof.email || '';
      emailIn.placeholder = activeDataEnv === 'pilot' ? 'ten@pilot.timestravel.test' : 'ten@timestravel.vn';
      grid.appendChild(makeField('Email công việc chính *', emailIn, true));

      const linkedIn = doc.createElement('input');
      linkedIn.className = 'ops-staff-input';
      linkedIn.value = Array.isArray(prof.linkedEmails) ? prof.linkedEmails.join(', ') : '';
      linkedIn.placeholder = 'Nhiều email cá nhân phân cách bởi dấu phẩy (tùy chọn)';
      grid.appendChild(makeField('Danh sách email liên kết (cùng 1 mã NV)', linkedIn, true));

      let dummyChk = null;
      if (activeDataEnv === 'pilot') {
        const dummyWrap = doc.createElement('label');
        dummyWrap.style.display = 'flex';
        dummyWrap.style.alignItems = 'center';
        dummyWrap.style.gap = '8px';
        dummyWrap.style.gridColumn = '1 / -1';
        dummyWrap.style.fontSize = '13px';
        dummyChk = doc.createElement('input');
        dummyChk.type = 'checkbox';
        dummyChk.checked = prof.isPilotDummy !== false;
        const dummyTxt = doc.createElement('span');
        dummyTxt.textContent = 'Đánh dấu hồ sơ thử nghiệm Pilot (isPilotDummy = true) để cho phép test Khóa/Mở khóa đăng nhập an toàn';
        dummyWrap.append(dummyChk, dummyTxt);
        grid.appendChild(dummyWrap);
      }

      form.appendChild(grid);

      // Sensitive HR Section — strictly RBAC-gated
      const sensBox = doc.createElement('div');
      sensBox.className = 'ops-staff-sensitive-box';
      const sensTitle = doc.createElement('div');
      sensTitle.style.fontWeight = '700';
      sensTitle.style.marginBottom = '8px';
      sensTitle.textContent = 'Thông tin nhạy cảm (CCCD · SĐT cá nhân · Lương)';
      sensBox.appendChild(sensTitle);

      let cccdIn = null;
      let phoneIn = null;
      let salaryIn = null;
      let bankIn = null;

      if (canViewSensitive) {
        const sGrid = doc.createElement('div');
        sGrid.className = 'ops-staff-form-grid';

        cccdIn = doc.createElement('input');
        cccdIn.className = 'ops-staff-input';
        cccdIn.value = prof.cccd || prof.idCardNumber || '';
        cccdIn.placeholder = 'Số CCCD';
        sGrid.appendChild(makeField('Số CCCD', cccdIn));

        phoneIn = doc.createElement('input');
        phoneIn.className = 'ops-staff-input';
        phoneIn.value = prof.personalPhone || '';
        phoneIn.placeholder = 'Số điện thoại cá nhân';
        sGrid.appendChild(makeField('SĐT cá nhân', phoneIn));

        salaryIn = doc.createElement('input');
        salaryIn.className = 'ops-staff-input';
        salaryIn.value = prof.salary || '';
        salaryIn.placeholder = 'Mức lương / thỏa thuận';
        sGrid.appendChild(makeField('Lương', salaryIn));

        bankIn = doc.createElement('input');
        bankIn.className = 'ops-staff-input';
        bankIn.value = prof.bankAccountNumber || '';
        bankIn.placeholder = 'Số tài khoản nhận lương';
        sGrid.appendChild(makeField('Số tài khoản ngân hàng', bankIn));

        sensBox.appendChild(sGrid);
      } else {
        const notice = doc.createElement('div');
        notice.style.fontSize = '12.5px';
        notice.style.color = 'var(--ops-muted)';
        notice.textContent = 'Thông tin nhạy cảm (CCCD, SĐT cá nhân, lương) đã được ẩn ở tầng API theo phân quyền (yêu cầu quyền ops_staff_sensitive).';
        sensBox.appendChild(notice);
      }
      form.appendChild(sensBox);

      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.hidden = true;
      errBox.style.marginTop = '10px';
      form.appendChild(errBox);

      const foot = doc.createElement('div');
      foot.className = 'ops-staff-modal-foot';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-staff-btn';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', closeModal);

      const saveBtn = doc.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.className = 'ops-staff-btn is-primary';
      saveBtn.textContent = isEdit ? 'Lưu thay đổi' : 'Cấp mã NV mới';
      foot.append(cancelBtn, saveBtn);
      form.appendChild(foot);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errBox.hidden = true;
        saveBtn.disabled = true;
        try {
          const linkedArr = linkedIn.value
            .split(/[,;\n]+/)
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
          const payload = {
            ...(isEdit ? { staffId: prof.staffId } : {}),
            fullName: nameIn.value.trim(),
            role: roleSel.value,
            branchCode: branchSel.value,
            branch: branchSel.value,
            status: statusSel.value,
            email: emailIn.value.trim().toLowerCase(),
            linkedEmails: linkedArr,
            ...(dummyChk ? { isPilotDummy: dummyChk.checked } : {})
          };
          if (canViewSensitive) {
            payload.cccd = cccdIn.value.trim();
            payload.personalPhone = phoneIn.value.trim();
            payload.salary = salaryIn.value.trim();
            payload.bankAccountNumber = bankIn.value.trim();
          }
          const res = await ctx.client.upsertStaffProfile(payload);
          const sid = res?.staff?.staffId || prof.staffId || '';
          ctx.onToast?.(isEdit ? `Đã cập nhật hồ sơ ${sid}.` : `Đã cấp mã nhân viên ${sid}.`, 'success');
          closeModal();
          await loadStaff();
        } catch (err) {
          errBox.textContent = err?.message || 'Không thể lưu hồ sơ nhân viên.';
          errBox.hidden = false;
          saveBtn.disabled = false;
        }
      });

      body.appendChild(form);
    });
  }

  function openLockDialog(profile) {
    const nextLocked = !profile.loginLocked;
    const actionLabel = nextLocked ? 'Khóa đăng nhập' : 'Mở khóa đăng nhập';
    openModal(`${actionLabel} · ${profile.staffId}`, (body) => {
      const safety = doc.createElement('div');
      safety.className = 'ops-staff-banner';
      safety.style.marginBottom = '12px';
      const iconWrap = doc.createElement('span');
      iconWrap.innerHTML = svgIcon('shield');
      const txt = doc.createElement('div');
      txt.textContent = activeDataEnv === 'pilot'
        ? 'An toàn Pilot: chỉ cho phép khóa/mở khóa trên hồ sơ thử nghiệm (isPilotDummy = true hoặc @pilot.timestravel.test). Tuyệt đối không tác động tài khoản Google/Live thật. Toàn bộ lịch sử đơn hàng, phiếu thu/chi và hoa hồng được giữ nguyên 100%.'
        : 'Khóa đăng nhập sẽ thu hồi ngay phiên hiện tại và yêu cầu đăng nhập lại sau khi mở khóa. Toàn bộ lịch sử đơn hàng, phiếu thu/chi và hoa hồng được giữ nguyên 100%.';
      safety.append(iconWrap, txt);
      body.appendChild(safety);

      const summary = doc.createElement('div');
      summary.style.fontSize = '13px';
      summary.style.marginBottom = '10px';
      summary.textContent = `Nhân sự: ${profile.fullName} (${profile.staffId}) · Email: ${(profile.linkedEmails || [profile.email]).filter(Boolean).join(', ')}`;
      body.appendChild(summary);

      const reasonField = doc.createElement('label');
      reasonField.className = 'ops-staff-field';
      const rLbl = doc.createElement('span');
      rLbl.className = 'ops-staff-label';
      rLbl.textContent = nextLocked ? 'Lý do khóa đăng nhập' : 'Ghi chú mở khóa (người dùng phải đăng nhập lại phiên mới)';
      const rInput = doc.createElement('input');
      rInput.className = 'ops-staff-input';
      rInput.value = nextLocked ? 'Tạm khóa tài khoản nhân sự thử nghiệm Pilot' : 'Mở khóa tài khoản (yêu cầu đăng nhập lại)';
      reasonField.append(rLbl, rInput);
      body.appendChild(reasonField);

      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.hidden = true;
      errBox.style.marginTop = '10px';
      body.appendChild(errBox);

      const foot = doc.createElement('div');
      foot.className = 'ops-staff-modal-foot';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-staff-btn';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', closeModal);

      const confirmBtn = doc.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = `ops-staff-btn ${nextLocked ? 'is-danger' : 'is-success'}`;
      confirmBtn.innerHTML = `${svgIcon(nextLocked ? 'lock' : 'unlock')}<span>Xác nhận ${actionLabel}</span>`;
      confirmBtn.addEventListener('click', async () => {
        errBox.hidden = true;
        confirmBtn.disabled = true;
        try {
          await ctx.client.toggleStaffLoginLock(profile.staffId, nextLocked, {
            reason: rInput.value.trim()
          });
          ctx.onToast?.(
            nextLocked
              ? `Đã khóa đăng nhập ${profile.staffId} và thu hồi phiên ngay lập tức.`
              : `Đã mở khóa ${profile.staffId} (yêu cầu đăng nhập lại, không hồi sinh phiên cũ).`,
            'success'
          );
          closeModal();
          await loadStaff();
        } catch (err) {
          errBox.textContent = err?.message || `Không thể ${actionLabel.toLowerCase()}.`;
          errBox.hidden = false;
          confirmBtn.disabled = false;
        }
      });

      foot.append(cancelBtn, confirmBtn);
      body.appendChild(foot);
    });
  }

  function openBatchImportModal() {
    let previewData = null;
    let parsedRows = [];

    openModal('Nhập hàng loạt Nhân sự (Xem trước 4 rổ)', (body) => {
      const hint = doc.createElement('p');
      hint.style.margin = '0 0 8px';
      hint.style.fontSize = '13px';
      hint.style.color = 'var(--ops-muted)';
      hint.textContent = 'Dán dữ liệu CSV hoặc TSV theo các cột: staffId, fullName, email, branch, role, status. Hệ thống phân loại tự động 4 rổ và tuyệt đối bỏ qua nhóm Cần đối soát.';

      const textarea = doc.createElement('textarea');
      textarea.className = 'ops-staff-textarea';
      textarea.placeholder = 'staffId,fullName,email,branch,role,status';

      const toolRow = doc.createElement('div');
      toolRow.style.display = 'flex';
      toolRow.style.flexWrap = 'wrap';
      toolRow.style.gap = '8px';
      toolRow.style.marginTop = '8px';

      const sampleBtn = doc.createElement('button');
      sampleBtn.type = 'button';
      sampleBtn.className = 'ops-staff-btn is-sm';
      sampleBtn.textContent = 'Điền dữ liệu mẫu 4 rổ (Pilot)';
      sampleBtn.addEventListener('click', () => {
        textarea.value = SAMPLE_IMPORT_TSV;
      });

      const previewBtn = doc.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'ops-staff-btn is-primary is-sm';
      previewBtn.textContent = 'Xem trước phân loại 4 rổ';

      const commitBtn = doc.createElement('button');
      commitBtn.type = 'button';
      commitBtn.className = 'ops-staff-btn is-success is-sm';
      commitBtn.textContent = 'Áp dụng các rổ an toàn';
      commitBtn.disabled = true;

      toolRow.append(sampleBtn, previewBtn, commitBtn);

      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.hidden = true;
      errBox.style.marginTop = '10px';

      const previewHost = doc.createElement('div');
      previewHost.style.marginTop = '12px';

      function renderPreview() {
        previewHost.innerHTML = '';
        if (!previewData) return;
        const c = previewData.counts || {};
        const grid = doc.createElement('div');
        grid.className = 'ops-staff-bucket-grid';
        const specs = [
          { key: 'keep_code', label: 'Giữ mã', cls: 'is-keep', count: c.keep_code || 0 },
          { key: 'issue_new', label: 'Cấp mới', cls: 'is-new', count: c.issue_new || 0 },
          { key: 'update_profile', label: 'Cập nhật hồ sơ', cls: 'is-upd', count: c.update_profile || 0 },
          { key: 'needs_reconcile', label: 'Cần đối soát', cls: 'is-rec', count: c.needs_reconcile || 0 }
        ];
        for (const sp of specs) {
          const box = doc.createElement('div');
          box.className = `ops-staff-bucket ${sp.cls}`;
          box.setAttribute('data-import-bucket', sp.key);
          const num = doc.createElement('div');
          num.className = 'ops-staff-bucket-num';
          num.textContent = String(sp.count);
          const lbl = doc.createElement('div');
          lbl.className = 'ops-staff-bucket-lbl';
          lbl.textContent = sp.label;
          box.append(num, lbl);
          grid.appendChild(box);
        }
        previewHost.appendChild(grid);

        if ((c.needs_reconcile || 0) > 0) {
          const warn = doc.createElement('div');
          warn.className = 'ops-alert ops-alert-red';
          warn.style.marginBottom = '10px';
          warn.textContent = `Có ${c.needs_reconcile} dòng thuộc nhóm Cần đối soát (trùng mã NV, thiếu trạng thái, nhiều email hoặc hộp thư chung). Nhóm này sẽ bị bỏ qua hoàn toàn khi áp dụng.`;
          previewHost.appendChild(warn);
        }

        const list = Array.isArray(previewData.rows) ? previewData.rows : [];
        if (list.length) {
          const wrap = doc.createElement('div');
          wrap.className = 'ops-staff-table-wrap';
          const tbl = doc.createElement('table');
          tbl.className = 'ops-staff-table';
          tbl.style.minWidth = '540px';
          tbl.innerHTML = '<thead><tr><th>Rổ phân loại</th><th>Mã NV</th><th>Họ tên</th><th>Email</th><th>Ghi chú</th></tr></thead>';
          const tbody = doc.createElement('tbody');
          for (const row of list) {
            const tr = doc.createElement('tr');
            const tdB = doc.createElement('td');
            const badge = doc.createElement('span');
            badge.className = `ops-staff-pill ${row.bucket === 'needs_reconcile' ? 'is-locked' : (row.bucket === 'issue_new' ? 'is-active' : 'is-branch')}`;
            badge.textContent = row.bucketLabel || row.bucket;
            tdB.appendChild(badge);

            const tdId = doc.createElement('td');
            tdId.textContent = row.normalized?.staffId || '(Cấp mới)';
            const tdName = doc.createElement('td');
            tdName.textContent = row.normalized?.fullName || '—';
            const tdEmail = doc.createElement('td');
            tdEmail.textContent = row.normalized?.email || '—';
            const tdNote = doc.createElement('td');
            tdNote.textContent = row.bucket === 'needs_reconcile'
              ? formatReasonsVi(row.reasons)
              : (row.changedFields?.length ? `Cập nhật: ${row.changedFields.join(', ')}` : 'An toàn');
            tr.append(tdB, tdId, tdName, tdEmail, tdNote);
            tbody.appendChild(tr);
          }
          tbl.appendChild(tbody);
          wrap.appendChild(tbl);
          previewHost.appendChild(wrap);
        }

        const safeCount = (c.keep_code || 0) + (c.issue_new || 0) + (c.update_profile || 0);
        commitBtn.disabled = safeCount === 0;
      }

      previewBtn.addEventListener('click', async () => {
        errBox.hidden = true;
        parsedRows = parseStaffImportText(textarea.value);
        if (!parsedRows.length) {
          errBox.textContent = 'Vui lòng dán ít nhất 1 dòng dữ liệu nhân sự.';
          errBox.hidden = false;
          return;
        }
        previewBtn.disabled = true;
        try {
          previewData = await ctx.client.previewStaffImport(parsedRows);
          renderPreview();
        } catch (err) {
          errBox.textContent = err?.message || 'Không thể xem trước phân loại 4 rổ.';
          errBox.hidden = false;
        } finally {
          previewBtn.disabled = false;
        }
      });

      commitBtn.addEventListener('click', async () => {
        if (!parsedRows.length) return;
        errBox.hidden = true;
        commitBtn.disabled = true;
        try {
          const res = await ctx.client.commitStaffImport({ rows: parsedRows });
          const c = res?.committed || {};
          const skipped = Number(res?.skippedNeedsReconcileCount || 0);
          ctx.onToast?.(
            `Đã nhập an toàn: Giữ mã ${c.keep_code?.length || 0}, Cấp mới ${c.issue_new?.length || 0}, Cập nhật ${c.update_profile?.length || 0}. Đã bỏ qua ${skipped} dòng Cần đối soát.`,
            'success'
          );
          closeModal();
          await loadStaff();
        } catch (err) {
          errBox.textContent = err?.message || 'Không thể áp dụng danh sách nhập.';
          errBox.hidden = false;
          commitBtn.disabled = false;
        }
      });

      body.append(hint, textarea, toolRow, errBox, previewHost);
    });
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';

    // 1. Header
    const head = doc.createElement('div');
    head.className = 'ops-staff-head';
    const titleWrap = doc.createElement('div');
    const h2 = doc.createElement('h2');
    h2.className = 'ops-staff-title';
    h2.textContent = 'Nhân viên nội bộ';
    const sub = doc.createElement('p');
    sub.className = 'ops-staff-sub';
    sub.textContent = 'Quản lý mã NV bất biến (NV001..NV1000), nhập danh sách 4 rổ an toàn và khóa đăng nhập thu hồi phiên tức thì.';
    titleWrap.append(h2, sub);

    const actions = doc.createElement('div');
    actions.className = 'ops-staff-actions';

    const addBtn = doc.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'ops-staff-btn is-primary';
    addBtn.setAttribute('data-ops-staff-add', 'true');
    addBtn.innerHTML = `${svgIcon('plus')}<span>${activeDataEnv === 'pilot' ? 'Thêm NV Pilot Dummy' : 'Thêm nhân viên'}</span>`;
    addBtn.addEventListener('click', () => openProfileModal(null));

    const importBtn = doc.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'ops-staff-btn';
    importBtn.setAttribute('data-ops-staff-import', 'true');
    importBtn.innerHTML = `${svgIcon('upload')}<span>Nhập hàng loạt (4 rổ)</span>`;
    importBtn.addEventListener('click', () => openBatchImportModal());

    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'ops-staff-btn';
    refreshBtn.innerHTML = `${svgIcon('refresh')}<span>Tải lại</span>`;
    refreshBtn.addEventListener('click', () => loadStaff());

    actions.append(addBtn, importBtn, refreshBtn);
    head.append(titleWrap, actions);
    root.appendChild(head);

    // 2. Pilot safety notice
    if (activeDataEnv === 'pilot') {
      const banner = doc.createElement('div');
      banner.className = 'ops-staff-banner';
      const ic = doc.createElement('span');
      ic.innerHTML = svgIcon('shield');
      const bText = doc.createElement('div');
      bText.textContent = 'Chế độ Pilot an toàn: nút Khóa / Mở khóa đăng nhập chỉ kích hoạt trên hồ sơ thử nghiệm (isPilotDummy = true hoặc @pilot.timestravel.test), chỉ khóa qua bảng Edge nội bộ và bảo vệ 100% tài khoản nhân sự Live.';
      banner.append(ic, bText);
      root.appendChild(banner);
    }

    // 3. Sensitive RBAC status notice
    if (!canViewSensitive) {
      const sensNote = doc.createElement('div');
      sensNote.className = 'ops-alert ops-alert-blue';
      sensNote.style.marginBottom = '0';
      sensNote.textContent = 'Phân quyền đọc thông tin nhạy cảm (CCCD, SĐT cá nhân, lương) đang tắt với tài khoản này — các trường nhạy cảm đã được loại bỏ từ máy chủ.';
      root.appendChild(sensNote);
    }

    // 4. Filter bar
    const filterCard = doc.createElement('div');
    filterCard.className = 'ops-staff-card';
    const filters = doc.createElement('div');
    filters.className = 'ops-staff-filters';

    const qIn = doc.createElement('input');
    qIn.className = 'ops-staff-input';
    qIn.placeholder = 'Tìm theo mã NV (NV001), họ tên, email, mã giới thiệu...';
    qIn.value = filterQ;
    qIn.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        filterQ = qIn.value.trim();
        pageState.resetVisibleLimit();
        loadStaff();
      }
    });
    qIn.addEventListener('blur', () => {
      const next = qIn.value.trim();
      if (next !== filterQ) {
        filterQ = next;
        pageState.resetVisibleLimit();
        loadStaff();
      }
    });

    const brSel = doc.createElement('select');
    brSel.className = 'ops-staff-select';
    const brAll = doc.createElement('option');
    brAll.value = '';
    brAll.textContent = 'Tất cả chi nhánh';
    brSel.appendChild(brAll);
    for (const b of BRANCH_OPTIONS) {
      const o = doc.createElement('option');
      o.value = b.code;
      o.textContent = b.code;
      if (filterBranch === b.code) o.selected = true;
      brSel.appendChild(o);
    }
    brSel.addEventListener('change', () => {
      filterBranch = brSel.value;
      pageState.resetVisibleLimit();
      loadStaff();
    });

    const stSel = doc.createElement('select');
    stSel.className = 'ops-staff-select';
    for (const st of [
      { v: '', l: 'Mọi trạng thái' },
      { v: 'active', l: 'Đang làm việc' },
      { v: 'inactive', l: 'Tạm ngưng' },
      { v: 'departed', l: 'Đã nghỉ việc' }
    ]) {
      const o = doc.createElement('option');
      o.value = st.v;
      o.textContent = st.l;
      if (filterStatus === st.v) o.selected = true;
      stSel.appendChild(o);
    }
    stSel.addEventListener('change', () => {
      filterStatus = stSel.value;
      pageState.resetVisibleLimit();
      loadStaff();
    });

    filters.append(qIn, brSel, stSel);
    filterCard.appendChild(filters);
    root.appendChild(filterCard);

    // 5. Directory body
    const listCard = doc.createElement('div');
    listCard.className = 'ops-staff-card';

    if (loading) {
      const ld = doc.createElement('div');
      ld.className = 'ops-loading-box';
      ld.textContent = 'Đang tải danh sách nhân viên...';
      listCard.appendChild(ld);
      root.appendChild(listCard);
      return;
    }

    if (loadError) {
      const err = doc.createElement('div');
      err.className = 'ops-alert ops-alert-red';
      err.textContent = loadError;
      listCard.appendChild(err);
      root.appendChild(listCard);
      return;
    }

    const filteredStaff = getFilteredStaff();
    const sliced = pageState.slice(filteredStaff);

    listCard.appendChild(
      renderOpsPageSizeBar({
        doc,
        totalCount: sliced.totalCount,
        shownCount: sliced.shownCount,
        unitLabel: 'nhân viên',
        pageSize: sliced.pageSize,
        extraClass: 'ops-fin-page-size-bar',
        onPageSizeChange: (nextSize) => {
          pageState.setPageSize(nextSize);
          render();
        }
      })
    );

    if (!filteredStaff.length) {
      const empty = doc.createElement('div');
      empty.style.padding = '16px 4px';
      empty.style.color = 'var(--ops-muted)';
      empty.textContent = 'Chưa có hồ sơ nhân viên nào khớp bộ lọc. Bạn có thể bấm "Thêm NV Pilot Dummy" hoặc "Nhập hàng loạt (4 rổ)".';
      listCard.appendChild(empty);
      root.appendChild(listCard);
      return;
    }

    // Desktop table
    const tableWrap = doc.createElement('div');
    tableWrap.className = 'ops-staff-table-wrap';
    const table = doc.createElement('table');
    table.className = 'ops-staff-table';
    table.innerHTML = '<thead><tr><th>Mã NV</th><th>Họ tên & Vai trò</th><th>Chi nhánh</th><th>Mã GT 7 ký tự</th><th>Email liên kết</th><th>Đăng nhập</th><th>Thao tác</th></tr></thead>';
    const tbody = doc.createElement('tbody');

    // Mobile cards container
    const mobileCards = doc.createElement('div');
    mobileCards.className = 'ops-staff-mobile-cards';

    for (const prof of sliced.items) {
      const emailsText = (Array.isArray(prof.linkedEmails) && prof.linkedEmails.length
        ? prof.linkedEmails
        : [prof.email].filter(Boolean)).join(', ');
      const roleLabel = ROLE_LABEL_MAP[String(prof.role || '').toLowerCase()] || prof.role || 'Sales';

      // Table row
      const tr = doc.createElement('tr');
      tr.setAttribute('data-staff-id', prof.staffId);

      const tdId = doc.createElement('td');
      const idPill = doc.createElement('span');
      idPill.className = 'ops-staff-pill is-id';
      idPill.textContent = prof.staffId;
      tdId.appendChild(idPill);
      if (prof.isPilotDummy) {
        const dPill = doc.createElement('span');
        dPill.className = 'ops-staff-pill is-dummy';
        dPill.style.marginLeft = '4px';
        dPill.textContent = 'Pilot';
        tdId.appendChild(dPill);
      }

      const tdName = doc.createElement('td');
      const nameStrong = doc.createElement('div');
      nameStrong.style.fontWeight = '700';
      nameStrong.textContent = prof.fullName || '—';
      const roleDiv = doc.createElement('div');
      roleDiv.style.fontSize = '12px';
      roleDiv.style.color = 'var(--ops-muted)';
      roleDiv.textContent = roleLabel;
      tdName.append(nameStrong, roleDiv);

      const tdBr = doc.createElement('td');
      const brPill = doc.createElement('span');
      brPill.className = 'ops-staff-pill is-branch';
      brPill.textContent = prof.branchCode || '—';
      tdBr.appendChild(brPill);

      const tdRef = doc.createElement('td');
      if (prof.referralCode) {
        const refPill = doc.createElement('span');
        refPill.className = 'ops-staff-pill is-code';
        refPill.textContent = prof.referralCode;
        tdRef.appendChild(refPill);
      } else {
        tdRef.textContent = '—';
      }

      const tdMail = doc.createElement('td');
      tdMail.style.wordBreak = 'break-word';
      tdMail.textContent = emailsText || '—';

      const tdLock = doc.createElement('td');
      const lockBadge = doc.createElement('span');
      lockBadge.className = `ops-staff-pill ${prof.loginLocked ? 'is-locked' : 'is-active'}`;
      lockBadge.textContent = prof.loginLocked ? 'Đã khóa đăng nhập' : 'Đang hoạt động';
      tdLock.appendChild(lockBadge);

      const tdAct = doc.createElement('td');
      const actWrap = doc.createElement('div');
      actWrap.style.display = 'flex';
      actWrap.style.flexWrap = 'wrap';
      actWrap.style.gap = '6px';

      const detailBtn = doc.createElement('button');
      detailBtn.type = 'button';
      detailBtn.className = 'ops-staff-btn is-sm';
      detailBtn.textContent = 'Chi tiết';
      detailBtn.addEventListener('click', () => openProfileModal(prof));

      const lockBtn = doc.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = `ops-staff-btn is-sm ${prof.loginLocked ? 'is-success' : 'is-danger'}`;
      lockBtn.setAttribute('data-staff-lock-btn', prof.staffId);
      lockBtn.innerHTML = `${svgIcon(prof.loginLocked ? 'unlock' : 'lock')}<span>${prof.loginLocked ? 'Mở khóa' : 'Khóa đăng nhập'}</span>`;
      lockBtn.addEventListener('click', () => openLockDialog(prof));

      actWrap.append(detailBtn, lockBtn);
      tdAct.appendChild(actWrap);

      tr.append(tdId, tdName, tdBr, tdRef, tdMail, tdLock, tdAct);
      tbody.appendChild(tr);

      // Mobile card
      const mcard = doc.createElement('div');
      mcard.className = 'ops-staff-mcard';
      const mHead = doc.createElement('div');
      mHead.style.display = 'flex';
      mHead.style.justifyContent = 'space-between';
      mHead.style.alignItems = 'center';
      mHead.style.gap = '6px';
      const mLeft = doc.createElement('div');
      mLeft.style.display = 'flex';
      mLeft.style.gap = '6px';
      mLeft.style.flexWrap = 'wrap';
      const mId = doc.createElement('span');
      mId.className = 'ops-staff-pill is-id';
      mId.textContent = prof.staffId;
      const mBr = doc.createElement('span');
      mBr.className = 'ops-staff-pill is-branch';
      mBr.textContent = prof.branchCode || '—';
      mLeft.append(mId, mBr);
      const mLock = doc.createElement('span');
      mLock.className = `ops-staff-pill ${prof.loginLocked ? 'is-locked' : 'is-active'}`;
      mLock.textContent = prof.loginLocked ? 'Đã khóa' : 'Hoạt động';
      mHead.append(mLeft, mLock);

      const mName = doc.createElement('div');
      mName.style.fontWeight = '700';
      mName.textContent = `${prof.fullName || '—'} · ${roleLabel}`;
      const mMeta = doc.createElement('div');
      mMeta.style.fontSize = '12.5px';
      mMeta.style.color = 'var(--ops-muted)';
      mMeta.style.wordBreak = 'break-word';
      mMeta.textContent = `Email: ${emailsText || '—'}${prof.referralCode ? ` · Mã GT: ${prof.referralCode}` : ''}`;

      const mActs = doc.createElement('div');
      mActs.style.display = 'flex';
      mActs.style.gap = '8px';
      mActs.style.flexWrap = 'wrap';
      const mDetailBtn = doc.createElement('button');
      mDetailBtn.type = 'button';
      mDetailBtn.className = 'ops-staff-btn is-sm';
      mDetailBtn.textContent = 'Chi tiết';
      mDetailBtn.addEventListener('click', () => openProfileModal(prof));
      const mLockBtn = doc.createElement('button');
      mLockBtn.type = 'button';
      mLockBtn.className = `ops-staff-btn is-sm ${prof.loginLocked ? 'is-success' : 'is-danger'}`;
      mLockBtn.innerHTML = `${svgIcon(prof.loginLocked ? 'unlock' : 'lock')}<span>${prof.loginLocked ? 'Mở khóa' : 'Khóa đăng nhập'}</span>`;
      mLockBtn.addEventListener('click', () => openLockDialog(prof));
      mActs.append(mDetailBtn, mLockBtn);

      mcard.append(mHead, mName, mMeta, mActs);
      mobileCards.appendChild(mcard);
    }

    table.appendChild(tbody);
    tableWrap.appendChild(table);
    listCard.append(tableWrap, mobileCards);
    if (sliced.isProgressiveAll && sliced.hasMore) {
      const moreBtn = renderOpsLoadMoreButton({
        doc,
        remainingCount: sliced.remainingCount,
        batchSize: 100,
        unitLabel: 'nhân viên',
        onLoadMore: () => {
          pageState.loadMore();
          render();
        }
      });
      if (moreBtn) listCard.appendChild(moreBtn);
    }
    root.appendChild(listCard);
  }

  await loadStaff();

  return () => {
    destroyed = true;
    doc.removeEventListener('keydown', onKeyDown);
    closeModal();
  };
}

export const renderOpsStaffView = mountOpsStaffView;
