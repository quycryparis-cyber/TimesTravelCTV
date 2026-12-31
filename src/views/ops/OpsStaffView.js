/**
 * Times Travel CTV v6.8.21 — Internal Staff Directory, Sheet #3 1-Way Sync Status,
 * 4-Bucket HR Import, Column F & PII Firewall & Pilot-Safe Login Lock View (src/views/ops/OpsStaffView.js)
 * Export: mountOpsStaffView(container, ctx) (and alias renderOpsStaffView)
 * Features:
 *   - Canonical Staff ID /^NV\d{3,}$/ (NV001..NV999..NV1000) as primary immutable identifier (never email-keyed)
 *   - Source Google Sheet sync status bar: last updated time, valid count, Cần đối soát count + detailed error rows,
 *     Zero-Wipe preservation banner & "Đồng bộ ngay" button (authorized roles only; hidden/locked in read-only mode)
 *   - Hard Firewall: ZERO PII (tab THÔNG TIN) and ZERO Column F commission rule displayed or editable on web
 *   - Batch HR Import UI (paste CSV/TSV -> 4-bucket preview -> Commit safe buckets only)
 *   - Per-profile 'Khóa đăng nhập' / 'Mở khóa' confirmation dialog with Pilot-dummy safety notice
 * Zero Emoji / Dingbat Unicode, Zero external CDN, strictly safe DOM construction.
 */

import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';
import {
  isStrictFounderUiActor,
  mountOpsFounderRbacTab
} from './OpsFounderRbacTab.js';

const BRANCH_OPTIONS = Object.freeze([
  { code: 'HQ', label: 'HQ — Trụ sở' },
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

const COL_F_POLICY_NOTE = 'Quy tắc hoa hồng cột F đang được Kế toán quản lý trên Sheet, chưa mở hiển thị trên web ở đợt này.';

const REASON_LABELS = Object.freeze({
  MISSING_STAFF_ID: 'Thiếu mã NV (bắt buộc NV + tối thiểu 3 chữ số)',
  MISSING_FULL_NAME: 'Thiếu họ tên',
  INVALID_STAFF_ID_FORMAT: 'Sai cấu trúc mã NV (yêu cầu NV + tối thiểu 3 chữ số, không dùng email)',
  DUPLICATE_STAFF_ID: 'Trùng mã NV trong danh sách nguồn — khóa ghép tự động',
  BLANK_OR_AMBIGUOUS_STATUS: 'Trạng thái làm việc để trống hoặc chưa rõ',
  MULTIPLE_EMAILS_IN_CELL: 'Nhiều hơn 1 email trong cùng một ô',
  MISSING_OR_INVALID_EMAIL: 'Thiếu hoặc sai định dạng email',
  UNVERIFIED_EMAIL: 'Email chưa được xác minh',
  SHARED_OR_HANDOVER_MAILBOX: 'Hộp thư dùng chung / bàn giao — giữ tách lịch sử đơn/KPI',
  EMAIL_COLLIDES_WITH_EXISTING_STAFF: 'Email đã gắn với hồ sơ NV khác — giữ tách lịch sử đơn/KPI',
  EMAIL_COLLIDES_WITH_OTHER_STAFF: 'Email bàn giao / trùng mã NV khác — giữ tách lịch sử đơn/KPI',
  DUPLICATE_EMAIL_IN_BATCH: 'Trùng email trong đợt đồng bộ'
});

const ZERO_WIPE_REASON_LABELS = Object.freeze({
  STAGING_READ_FAILED: 'Không đọc được dữ liệu nguồn Sheet',
  STAGING_NOT_FOUND: 'Chưa có bản staging từ Google Sheet',
  STAGING_EMPTY_ZERO_WIPE: 'Nguồn Sheet rỗng bất thường',
  STAGING_ALL_INVALID_ZERO_WIPE: 'Toàn bộ dòng từ Sheet đều cần đối soát',
  ABNORMAL_SHRINK_ZERO_WIPE: 'Số lượng hồ sơ hợp lệ sụt giảm bất thường (>50%)'
});

const PHAN_QUYEN_CATEGORY_LABELS = Object.freeze({
  verified_active: 'Đã chốt (R=TRUE)',
  pending_role: 'Chờ duyệt vai trò (R=FALSE)',
  departed: 'Đã nghỉ / Lịch sử',
  needs_reconcile: 'Cần đối soát'
});

const PHAN_QUYEN_CHANGE_LABELS = Object.freeze({
  new: 'Hồ sơ mới',
  updated: 'Có cập nhật',
  unchanged: 'Không đổi',
  pending_approval: 'Chờ Founder tick R=TRUE',
  departed_lock_candidate: 'Đã nghỉ — đề xuất khóa',
  departed_preserved: 'Đã nghỉ / Giữ lịch sử',
  needs_reconcile: 'Khóa ghép — cần đối soát'
});

const WORK_DIRECTORY_COLUMNS = Object.freeze([
  { key: 'name', label: 'Họ tên' },
  { key: 'title', label: 'Chức vụ' },
  { key: 'branch', label: 'Chi nhánh' },
  { key: 'workEmail', label: 'Email công việc' },
  { key: 'workPhone', label: 'SĐT công việc' },
  { key: 'workZalo', label: 'Zalo công việc' }
]);

export function formatWorkDirectoryTsv(entries = []) {
  const header = WORK_DIRECTORY_COLUMNS.map((c) => c.label).join('\t');
  const lines = [header];
  for (const row of (Array.isArray(entries) ? entries : [])) {
    if (!row || typeof row !== 'object') continue;
    lines.push(
      WORK_DIRECTORY_COLUMNS
        .map((c) => String(row[c.key] ?? '').replace(/[\t\r\n]+/g, ' ').trim())
        .join('\t')
    );
  }
  return lines.join('\n');
}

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
  if (kind === 'list') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>';
  }
  if (kind === 'copy') {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  }
  return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>';
}

function ensureScopedStyles(doc) {
  const head = doc.head || doc.getElementsByTagName('head')[0];
  if (!head || head.querySelector('style[data-tt-ops-staff-css="1"]')) return;
  const style = doc.createElement('style');
  style.setAttribute('data-tt-ops-staff-css', '1');
  style.textContent = `
#tt-ops-root .ops-staff-page { display: flex; flex-direction: column; gap: 7px; width: 100%; max-width: 100%; }
#tt-ops-root .ops-staff-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px; }
#tt-ops-root .ops-staff-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
#tt-ops-root .ops-staff-title { margin: 0; font-size: 20px; font-weight: 800; color: var(--ops-ink); }
#tt-ops-root .ops-staff-sub { margin: 2px 0 0; font-size: 13px; color: var(--ops-muted); }
#tt-ops-root .ops-staff-actions { display: flex; flex-wrap: wrap; gap: 6px; }
#tt-ops-root .ops-staff-btn { display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 10px; border: 1px solid var(--ops-border-strong); background: var(--ops-card); color: var(--ops-ink); font-weight: 600; font-size: 13px; }
#tt-ops-root .ops-staff-btn:hover { border-color: var(--ops-brand); color: var(--ops-brand); }
#tt-ops-root .ops-staff-btn.is-primary { background: var(--ops-brand); border-color: var(--ops-brand); color: #fff; }
#tt-ops-root .ops-staff-btn.is-primary:hover { background: var(--ops-brand-hover); color: #fff; }
#tt-ops-root .ops-staff-btn.is-danger { background: var(--ops-red-bg); border-color: var(--ops-red-border); color: var(--ops-red-ink); }
#tt-ops-root .ops-staff-btn.is-success { background: var(--ops-green-bg); border-color: var(--ops-green-border); color: var(--ops-green-ink); }
#tt-ops-root .ops-staff-btn.is-sm { padding: 5px 10px; font-size: 12px; }
#tt-ops-root .ops-staff-banner { display: flex; align-items: flex-start; gap: 8px; padding: 7px 11px; border-radius: 10px; background: var(--ops-amber-bg); border: 1px solid var(--ops-amber-border); color: var(--ops-amber-ink); font-size: 13px; }
#tt-ops-root .ops-staff-card { background: var(--ops-card); border: 1px solid var(--ops-border); border-radius: var(--ops-radius); padding: 9px 11px; box-shadow: var(--ops-shadow); }
#tt-ops-root .ops-staff-filters { display: grid; grid-template-columns: minmax(0, 1fr) 150px 150px; gap: 8px; }
#tt-ops-root .ops-staff-input, #tt-ops-root .ops-staff-select, #tt-ops-root .ops-staff-textarea { width: 100%; border: 1px solid var(--ops-border-strong); border-radius: 10px; background: var(--ops-card); padding: 7px 10px; font-size: 13.5px; color: var(--ops-ink); }
#tt-ops-root .ops-staff-textarea { min-height: 120px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; resize: vertical; }
#tt-ops-root .ops-staff-table-wrap { width: 100%; overflow-x: auto; }
#tt-ops-root .ops-staff-table { width: 100%; border-collapse: collapse; font-size: 13px; min-width: 720px; }
#tt-ops-root .ops-staff-table th { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--ops-border); color: var(--ops-muted); font-weight: 700; font-size: 12px; text-transform: uppercase; letter-spacing: 0.03em; }
#tt-ops-root .ops-staff-table td { padding: 6px 8px; border-bottom: 1px solid var(--ops-border); vertical-align: middle; }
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
#tt-ops-root .ops-staff-sync-card { background: var(--ops-card); border: 1px solid var(--ops-border); border-radius: var(--ops-radius); padding: 8px 11px; box-shadow: var(--ops-shadow); display: flex; flex-direction: column; gap: 6px; }
#tt-ops-root .ops-staff-sync-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
#tt-ops-root .ops-staff-sync-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: var(--ops-ink); }
#tt-ops-root .ops-staff-sync-note { font-size: 12.5px; color: var(--ops-muted); line-height: 1.4; }
#tt-ops-root .ops-staff-policy-bar { display: flex; align-items: flex-start; gap: 8px; padding: 6px 10px; border-radius: 10px; background: var(--ops-input); border: 1px solid var(--ops-border); color: var(--ops-muted); font-size: 12.5px; line-height: 1.4; }
#tt-ops-root .ops-staff-err-box { border: 1px solid var(--ops-red-border); border-radius: 10px; background: var(--ops-red-bg); padding: 10px 12px; color: var(--ops-red-ink); font-size: 12.5px; }
#tt-ops-root .ops-staff-err-table-wrap { width: 100%; overflow-x: auto; margin-top: 8px; background: var(--ops-card); border-radius: 8px; border: 1px solid var(--ops-red-border); }
#tt-ops-root .ops-staff-err-table { width: 100%; border-collapse: collapse; font-size: 12.5px; color: var(--ops-ink); min-width: 560px; }
#tt-ops-root .ops-staff-err-table th { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--ops-border); font-size: 11.5px; color: var(--ops-muted); text-transform: uppercase; }
#tt-ops-root .ops-staff-err-table td { padding: 7px 8px; border-bottom: 1px solid var(--ops-border); vertical-align: top; }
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

export function formatStaffSyncTimestamp(isoStr) {
  const s = String(isoStr || '').trim();
  if (!s) return 'Chưa đồng bộ';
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

function canActorSyncFromActorObj(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPersonaReadOnly === true || actor.readOnly === true) return false;
  if (actor.isSuperAdmin === true) return true;
  if (actor.permissions?.ops_staff_sync === true || actor.permissions?.ops_staff_manage === true) return true;
  if (
    actor.canViewStaff === true
    && (actor.isManager === true || actor.staffRole === 'founder' || actor.staffRole === 'director' || actor.staffRole === 'agm')
  ) {
    return true;
  }
  return false;
}

export async function mountOpsStaffView(container, ctx = {}) {
  const doc = ctx.doc || globalThis.document;
  if (!container || !doc) return () => {};
  ensureScopedStyles(doc);

  const actor = ctx.actor || {};
  const canViewStaff = actor.canViewStaff === true || actor.isSuperAdmin === true;
  const isReadOnly = actor.isPersonaReadOnly === true || actor.readOnly === true;
  let canSyncStaff = canActorSyncFromActorObj(actor);
  const activeDataEnv = String(ctx.bootstrap?.config?.activeDataEnv || 'pilot').toLowerCase();
  const canOpenFounderRbacTab = isStrictFounderUiActor(actor, activeDataEnv);

  let destroyed = false;
  let activeSubTab = 'list';
  let founderRbacUnmount = null;
  let staffList = [];
  let syncStatus = null;
  let syncingNow = false;
  let syncingDirectoryNow = false;
  let syncBannerMsg = '';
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

  async function invokeSyncFromStaging() {
    if (typeof ctx.client?.syncStaffFromStaging === 'function') {
      return ctx.client.syncStaffFromStaging();
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-staff', {
        method: 'POST',
        body: { action: 'sync_from_staging_now' }
      });
    }
    throw new Error('Phiên bản máy khách chưa hỗ trợ thao tác Đồng bộ ngay.');
  }

  async function invokePreviewPhanQuyenDiff() {
    if (typeof ctx.client?.previewPhanQuyenDiff === 'function') {
      return ctx.client.previewPhanQuyenDiff();
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-staff', {
        method: 'POST',
        body: { action: 'preview_phan_quyen_diff' }
      });
    }
    throw new Error('Phiên bản máy khách chưa hỗ trợ Đối chiếu PHÂN QUYỀN (A:BJ).');
  }

  async function invokePreviewPhanQuyen66() {
    if (typeof ctx.client?.previewPhanQuyen66 === 'function') {
      return ctx.client.previewPhanQuyen66();
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-staff', {
        method: 'POST',
        body: { action: 'preview_phan_quyen_66' }
      });
    }
    throw new Error('Phiên bản máy khách chưa hỗ trợ Xem trước 66 cột PHÂN QUYỀN (A:BN).');
  }

  async function invokeSyncDirectoryFromSheets() {
    if (typeof ctx.client?.syncDirectoryFromSheets === 'function') {
      return ctx.client.syncDirectoryFromSheets();
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-staff', {
        method: 'POST',
        body: { action: 'sync_public_directory_from_sheets' }
      });
    }
    throw new Error('Phiên bản máy khách chưa hỗ trợ Đồng bộ Danh bạ công khai từ Sheet.');
  }

  async function invokeApplyPhanQuyenLive() {
    if (typeof ctx.client?.applyPhanQuyenLive === 'function') {
      return ctx.client.applyPhanQuyenLive();
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-staff', {
        method: 'POST',
        body: { action: 'apply_phan_quyen_live' }
      });
    }
    throw new Error('Cổng đồng bộ phân quyền Live đang khóa cứng chờ Founder duyệt.');
  }

  async function invokeExportWorkDirectory() {
    if (typeof ctx.client?.exportWorkDirectory === 'function') {
      return ctx.client.exportWorkDirectory();
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-staff', {
        method: 'POST',
        body: { action: 'export_work_directory' }
      });
    }
    throw new Error('Phiên bản máy khách chưa hỗ trợ xuất Danh bạ liên hệ 6 cột.');
  }

  function openPhanQuyen66PreviewModal() {
    openModal('Xem trước 78 cột PHÂN QUYỀN (A:BZ · gid=2026122219)', (body) => {
      const lockBanner = doc.createElement('div');
      lockBanner.className = 'ops-staff-banner';
      lockBanner.style.marginBottom = '12px';
      lockBanner.setAttribute('data-ops-pq66-lock-banner', 'true');
      const lockIco = doc.createElement('span');
      lockIco.innerHTML = svgIcon('lock');
      const lockTxt = doc.createElement('div');
      lockTxt.textContent = 'Đang kiểm tra trạng thái đồng bộ Live 78 cột PHÂN QUYỀN (A:BZ · gid=2026122219)...';
      lockBanner.append(lockIco, lockTxt);
      body.appendChild(lockBanner);

      const host = doc.createElement('div');
      host.textContent = 'Đang đọc & phân tích 78 cột PHÂN QUYỀN (A:BZ)...';
      body.appendChild(host);

      const foot = doc.createElement('div');
      foot.className = 'ops-staff-modal-foot';

      let liveSyncActiveMode = false;
      const applyLockedBtn = doc.createElement('button');
      applyLockedBtn.type = 'button';
      applyLockedBtn.className = 'ops-staff-btn is-danger';
      applyLockedBtn.setAttribute('data-ops-pq66-apply-live', 'true');
      applyLockedBtn.innerHTML = `${svgIcon('lock')}<span>Áp dụng Live RBAC (Đang khóa chờ duyệt)</span>`;
      applyLockedBtn.addEventListener('click', async () => {
        applyLockedBtn.disabled = true;
        try {
          if (liveSyncActiveMode && typeof ctx.client?._request === 'function') {
            const syncRes = await ctx.client._request('/api/ops-staff', {
              method: 'POST',
              body: { action: 'sync_phan_quyen_75', targetEnv: 'live', founderExplainTabApproved: true }
            });
            ctx.onToast?.(`Đã đồng bộ Live 76 cột thành công (${Number(syncRes?.syncedAdmins || 0)} tài khoản, ${Number(syncRes?.directoryCount || 0)} danh bạ).`, 'success');
            closeModal();
            loadStaff();
          } else {
            await invokeApplyPhanQuyenLive();
          }
        } catch (err) {
          ctx.onToast?.(
            err?.message || 'Cổng đồng bộ Live RBAC đang khóa cứng (403 RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL) chờ Founder duyệt tab GIẢI THÍCH PHÂN QUYỀN (gid=2026122729).',
            'warning'
          );
        } finally {
          applyLockedBtn.disabled = false;
        }
      });

      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-staff-btn';
      closeBtn.textContent = 'Đóng';
      closeBtn.addEventListener('click', closeModal);
      foot.append(applyLockedBtn, closeBtn);
      body.appendChild(foot);

      invokePreviewPhanQuyen66().then((res) => {
        if (destroyed) return;
        host.innerHTML = '';
        const sum = res?.summary || {};
        const rows = Array.isArray(res?.rows) ? res.rows : [];
        const cols = Array.isArray(res?.columns) ? res.columns : [];
        const rescued = Array.isArray(res?.rescuedRows) ? res.rescuedRows : [];
        const colRangeLabel = res?.range || (cols.length >= 78 ? 'A:BZ' : (cols.length >= 76 ? 'A:BX' : 'A:BN'));
        const colCountNum = Number(res?.columnCount || cols.length || 78);
        const isLiveSynced = res?.liveSyncActive === true || res?.liveSyncLocked === false;
        const lastSyncLabel = res?.lastLiveSyncedAt ? formatStaffSyncTimestamp(res.lastLiveSyncedAt) : '';

        if (isLiveSynced) {
          liveSyncActiveMode = true;
          lockIco.innerHTML = svgIcon('shield');
          lockBanner.style.background = '#ecfdf5';
          lockBanner.style.borderColor = '#6ee7b7';
          lockBanner.style.color = '#065f46';
          lockTxt.textContent = `Đồng bộ Live RBAC (${colCountNum} cột ${colRangeLabel}): ĐÃ ĐỒNG BỘ THÀNH CÔNG${lastSyncLabel ? ` lúc ${lastSyncLabel}` : ''} — mọi thao tác tick/untick trên Sheet PHÂN QUYỀN tự động đồng bộ 1:1 lên Web Live qua Apps Script.`;
          applyLockedBtn.className = 'ops-staff-btn is-success';
          applyLockedBtn.innerHTML = `${svgIcon('refresh')}<span>Đồng bộ Live ${colCountNum} cột ngay</span>`;
        } else {
          lockTxt.textContent = 'Cổng đồng bộ Live RBAC đang khóa cứng an toàn (HTTP 403 RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL) chờ Founder hoàn tất & duyệt tab GIẢI THÍCH PHÂN QUYỀN (gid=2026122729). Bản xem trước dưới đây chỉ đọc (spreadsheets.readonly), 0 chạm portal_admins.';
        }

        const metaRow = doc.createElement('div');
        metaRow.style.display = 'flex';
        metaRow.style.flexWrap = 'wrap';
        metaRow.style.gap = '6px';
        metaRow.style.marginBottom = '10px';
        const metaItems = [
          `Dải cột: ${colRangeLabel} (${colCountNum} cột)`,
          `Dòng tiêu đề: Hàng ${Number(res?.headerRowNumber || 3)}`,
          res?.semanticStoppedAtRow ? `Dừng ngữ nghĩa bảng kỹ thuật: Hàng ${res.semanticStoppedAtRow}` : 'Chưa gặp bảng kỹ thuật',
          isLiveSynced
            ? `Đồng bộ Live RBAC: ĐÃ KÍCH HOẠT${lastSyncLabel ? ` (${lastSyncLabel})` : ''}`
            : 'Khóa Live RBAC: ĐANG KHÓA (gid=2026122729)'
        ];
        for (const txt of metaItems) {
          const p = doc.createElement('span');
          p.className = 'ops-staff-pill is-branch';
          p.textContent = txt;
          metaRow.appendChild(p);
        }
        host.appendChild(metaRow);

        const grid = doc.createElement('div');
        grid.className = 'ops-staff-bucket-grid';
        for (const sp of [
          { key: 'total', label: 'Tổng nhân sự', cls: 'is-keep', count: sum.total || rows.length || 0 },
          { key: 'verified_active', label: 'Đang làm (S=TRUE)', cls: 'is-new', count: sum.verifiedActive || 0 },
          { key: 'needs_email', label: 'Cần bổ sung email', cls: 'is-upd', count: sum.needsEmailSupplementCount || 0 },
          { key: 'paused', label: 'Tạm nghỉ (giữ mã)', cls: 'is-upd', count: sum.pausedCount || 0 },
          { key: 'historical', label: 'Đã nghỉ / HIST', cls: 'is-rec', count: sum.historicalKeyCount || sum.departed || 0 }
        ]) {
          const card = doc.createElement('div');
          card.className = `ops-staff-bucket ${sp.cls}`;
          card.setAttribute('data-pq66-summary', sp.key);
          const num = doc.createElement('div');
          num.className = 'ops-staff-bucket-num';
          num.textContent = String(sp.count);
          const lbl = doc.createElement('div');
          lbl.className = 'ops-staff-bucket-lbl';
          lbl.textContent = sp.label;
          card.append(num, lbl);
          grid.appendChild(card);
        }
        host.appendChild(grid);

        if (rescued.length > 0) {
          const rNote = doc.createElement('div');
          rNote.className = 'ops-staff-policy-bar';
          rNote.style.marginBottom = '10px';
          rNote.setAttribute('data-ops-pq66-rescued', 'true');
          const names = rescued.map((r) => `Hàng ${r.rowNumber}: ${r.staffId || 'NV'} ${r.fullName || ''}${r.needsEmailSupplement ? ' (cần bổ sung email, 0 tự tạo TK)' : ''}`).join('; ');
          rNote.textContent = `Đã giữ an toàn ${rescued.length} dòng nằm phía trên Hàng tiêu đề: ${names}`;
          host.appendChild(rNote);
        }

        if (cols.length > 0) {
          const detailsEl = doc.createElement('details');
          detailsEl.style.marginBottom = '12px';
          const sumEl = doc.createElement('summary');
          sumEl.style.cursor = 'pointer';
          sumEl.style.fontWeight = '700';
          sumEl.style.fontSize = '13px';
          sumEl.textContent = `Bảng ánh xạ ${colCountNum} cột ${colRangeLabel} (${cols.length} cột · bấm để mở/đóng)`;
          detailsEl.appendChild(sumEl);

          const colWrap = doc.createElement('div');
          colWrap.className = 'ops-staff-table-wrap';
          colWrap.style.marginTop = '8px';
          const colTbl = doc.createElement('table');
          colTbl.className = 'ops-staff-table';
          colTbl.setAttribute('data-ops-pq66-columns-table', 'true');
          colTbl.style.minWidth = '520px';
          colTbl.innerHTML = '<thead><tr><th>Cột</th><th>Tiêu đề nhận diện</th><th>Khóa hệ thống</th><th>Lớp</th></tr></thead>';
          const colTbody = doc.createElement('tbody');
          for (const col of cols) {
            const tr = doc.createElement('tr');
            const tdC = doc.createElement('td');
            tdC.textContent = col.col || '';
            const tdH = doc.createElement('td');
            tdH.textContent = col.detectedHeader || col.header || '';
            const tdK = doc.createElement('td');
            tdK.textContent = col.key || '';
            const tdL = doc.createElement('td');
            tdL.textContent = col.layer || '';
            tr.append(tdC, tdH, tdK, tdL);
            colTbody.appendChild(tr);
          }
          colTbl.appendChild(colTbody);
          colWrap.appendChild(colTbl);
          detailsEl.appendChild(colWrap);
          host.appendChild(detailsEl);
        }

        if (!rows.length) {
          const empty = doc.createElement('div');
          empty.style.color = 'var(--ops-muted)';
          empty.style.fontSize = '13px';
          empty.textContent = 'Chưa có dòng nhân sự từ tab PHÂN QUYỀN (A:BN).';
          host.appendChild(empty);
          return;
        }

        const wrap = doc.createElement('div');
        wrap.className = 'ops-staff-table-wrap';
        const tbl = doc.createElement('table');
        tbl.className = 'ops-staff-table';
        tbl.setAttribute('data-ops-pq66-staff-table', 'true');
        tbl.style.minWidth = '720px';
        tbl.innerHTML = '<thead><tr><th>Hàng / Mã NV</th><th>Họ tên · Chức vụ (C) · VP (V)</th><th>Email (W/X/AC/AD)</th><th>Vai trò KLV (Y) & Phạm vi (Z)</th><th>Quyền chi tiết hiệu lực (AL:BD + BK:BZ)</th></tr></thead>';
        const tbody = doc.createElement('tbody');

        for (const r of rows) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-pq66-staff-key', r.stableKey || r.staffId || '');
          if (r.rescuedAboveHeader) tr.setAttribute('data-pq66-rescued-row', 'true');

          const tdId = doc.createElement('td');
          const idBadge = doc.createElement('span');
          idBadge.className = 'ops-staff-pill is-id';
          idBadge.textContent = r.staffId || '(Thiếu mã)';
          tdId.appendChild(idBadge);
          const rowInfo = doc.createElement('div');
          rowInfo.style.fontSize = '11.5px';
          rowInfo.style.color = 'var(--ops-muted)';
          rowInfo.style.marginTop = '3px';
          rowInfo.textContent = `Hàng ${r.rowNumber || '—'}${r.stableKey && r.stableKey !== r.staffId ? ` · AK: ${r.stableKey}` : ''}`;
          tdId.appendChild(rowInfo);

          const tdWho = doc.createElement('td');
          const nDiv = doc.createElement('div');
          nDiv.style.fontWeight = '700';
          nDiv.textContent = r.fullName || '—';
          const tDiv = doc.createElement('div');
          tDiv.style.fontSize = '12px';
          tDiv.style.color = 'var(--ops-muted)';
          tDiv.textContent = [r.title || '—', r.branchLabel || r.branchCode || '—', r.status || ''].filter(Boolean).join(' · ');
          tdWho.append(nDiv, tDiv);

          const tdMail = doc.createElement('td');
          tdMail.style.wordBreak = 'break-word';
          if (r.needsEmailSupplement) {
            const needPill = doc.createElement('span');
            needPill.className = 'ops-staff-pill is-dummy';
            needPill.textContent = 'Cần bổ sung email (0 tự tạo TK)';
            tdMail.appendChild(needPill);
          } else {
            const lines = [];
            if (r.klvEmail) lines.push(`KLV(W): ${r.klvEmail}`);
            if (r.ctvEmail && r.ctvEmail !== r.klvEmail) lines.push(`CTV(X): ${r.ctvEmail}`);
            if (r.companyEmail) lines.push(`Cty(AC): ${r.companyEmail}`);
            if (r.supportEmail) lines.push(`HT(AD): ${r.supportEmail}`);
            tdMail.textContent = lines.length ? lines.join(' · ') : (r.email || '—');
          }

          const tdYZ = doc.createElement('td');
          const yPill = doc.createElement('span');
          yPill.className = 'ops-staff-pill is-branch';
          yPill.textContent = `Y: ${r.layoutRole || '—'}`;
          const zDiv = doc.createElement('div');
          zDiv.style.fontSize = '11.5px';
          zDiv.style.color = 'var(--ops-muted)';
          zDiv.style.marginTop = '3px';
          zDiv.textContent = `Z: ${r.dataScope || r.orderScope || '—'}`;
          tdYZ.append(yPill, zDiv);

          const tdFlags = doc.createElement('td');
          const cnt = doc.createElement('div');
          cnt.style.fontWeight = '700';
          cnt.textContent = `${Number(r.grantedCount || 0)}/${Number(r.totalFlagsCount || 23)} cờ`;
          tdFlags.appendChild(cnt);
          if (Array.isArray(r.grantedKeys) && r.grantedKeys.length > 0) {
            const gDiv = doc.createElement('div');
            gDiv.style.fontSize = '11.5px';
            gDiv.style.color = 'var(--ops-muted)';
            gDiv.textContent = r.grantedKeys.slice(0, 6).join(', ') + (r.grantedKeys.length > 6 ? ` (+${r.grantedKeys.length - 6})` : '');
            tdFlags.appendChild(gDiv);
          }

          tr.append(tdId, tdWho, tdMail, tdYZ, tdFlags);
          tbody.appendChild(tr);
        }

        tbl.appendChild(tbody);
        wrap.appendChild(tbl);
        host.appendChild(wrap);
      }).catch((err) => {
        if (destroyed) return;
        host.innerHTML = '';
        const errEl = doc.createElement('div');
        errEl.className = 'ops-alert ops-alert-red';
        errEl.textContent = err?.message || 'Không thể tải bản xem trước 66 cột PHÂN QUYỀN (A:BN).';
        host.appendChild(errEl);
      });
    });
  }

  async function handleSyncDirectoryClick() {
    if (destroyed || syncingDirectoryNow || !canSyncStaff || isReadOnly) return;
    syncingDirectoryNow = true;
    syncBannerMsg = '';
    render();
    try {
      const res = await invokeSyncDirectoryFromSheets();
      if (destroyed) return;
      const activeCnt = Number(res?.activePublicStaffCount ?? res?.updatedDirectoryCount ?? 0);
      const hiddenCnt = Number(res?.hiddenInactiveCount ?? 0);
      syncBannerMsg = `Đã đồng bộ Danh bạ công khai từ PHÂN QUYỀN + THÔNG TIN: ${activeCnt} nhân sự ĐANG LÀM (ẩn ${hiddenCnt} nghỉ/tạm nghỉ), cập nhật staff_identity_fast_map, 0 chạm portal_admins.`;
      ctx.onToast?.(syncBannerMsg, 'success');
      syncingDirectoryNow = false;
      await loadStaff();
    } catch (err) {
      if (destroyed) return;
      syncingDirectoryNow = false;
      const msg = err?.message || 'Không thể đồng bộ Danh bạ công khai từ Sheet — dữ liệu hiện tại vẫn được giữ nguyên.';
      syncBannerMsg = msg;
      ctx.onToast?.(msg, 'error');
      render();
    }
  }

  function openPhanQuyenDiffModal() {
    openModal('Đối chiếu PHÂN QUYỀN (A:BJ · gid=2026122219)', (body) => {
      const intro = doc.createElement('div');
      intro.className = 'ops-staff-policy-bar';
      intro.style.marginBottom = '12px';
      intro.textContent = 'Nguồn duy nhất tab PHÂN QUYỀN (A:BJ, 62 cột · 19 cờ chi tiết AL:BD · khóa ổn định AK). Quyền hiệu lực chỉ kích hoạt khi đồng thời ĐANG LÀM (E), CHỐT QUYỀN R = TRUE và không bị ghi đè FALSE.';
      body.appendChild(intro);

      const host = doc.createElement('div');
      host.textContent = 'Đang tải bảng đối chiếu PHÂN QUYỀN (A:BJ)...';
      body.appendChild(host);

      const foot = doc.createElement('div');
      foot.className = 'ops-staff-modal-foot';
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-staff-btn';
      closeBtn.textContent = 'Đóng';
      closeBtn.addEventListener('click', closeModal);
      foot.appendChild(closeBtn);
      body.appendChild(foot);

      invokePreviewPhanQuyenDiff().then((res) => {
        if (destroyed) return;
        host.innerHTML = '';
        const sum = res?.summary || {};
        const rows = Array.isArray(res?.rows) ? res.rows : [];

        const grid = doc.createElement('div');
        grid.className = 'ops-staff-bucket-grid';
        for (const sp of [
          { key: 'verified_active', label: 'Đã chốt (R=TRUE)', cls: 'is-new', count: sum.verifiedActive || 0 },
          { key: 'pending_role', label: 'Chờ duyệt (R=FALSE)', cls: 'is-upd', count: sum.pendingRole || 0 },
          { key: 'departed', label: 'Đã nghỉ / Lịch sử', cls: 'is-keep', count: sum.departed || 0 },
          { key: 'needs_reconcile', label: 'Cần đối soát', cls: 'is-rec', count: sum.needsReconcile || 0 }
        ]) {
          const card = doc.createElement('div');
          card.className = `ops-staff-bucket ${sp.cls}`;
          card.setAttribute('data-phan-quyen-summary', sp.key);
          const num = doc.createElement('div');
          num.className = 'ops-staff-bucket-num';
          num.textContent = String(sp.count);
          const lbl = doc.createElement('div');
          lbl.className = 'ops-staff-bucket-lbl';
          lbl.textContent = sp.label;
          card.append(num, lbl);
          grid.appendChild(card);
        }
        host.appendChild(grid);

        if (!rows.length) {
          const empty = doc.createElement('div');
          empty.style.color = 'var(--ops-muted)';
          empty.style.fontSize = '13px';
          empty.textContent = 'Chưa có dòng dữ liệu staging từ tab PHÂN QUYỀN (A:BJ).';
          host.appendChild(empty);
          return;
        }

        const wrap = doc.createElement('div');
        wrap.className = 'ops-staff-table-wrap';
        const tbl = doc.createElement('table');
        tbl.className = 'ops-staff-table';
        tbl.setAttribute('data-ops-phan-quyen-diff-table', 'true');
        tbl.style.minWidth = '640px';
        tbl.innerHTML = '<thead><tr><th>Mã NV / Khóa AK</th><th>Họ tên & Email</th><th>Phạm vi chi nhánh</th><th>CHỐT QUYỀN (R)</th><th>Quyền hiệu lực (AL:BD)</th><th>Trạng thái đối chiếu</th></tr></thead>';
        const tbody = doc.createElement('tbody');

        for (const r of rows) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-diff-category', r.category || '');
          tr.setAttribute('data-diff-key', r.stableKey || r.staffId || '');

          const tdKey = doc.createElement('td');
          const idBadge = doc.createElement('span');
          idBadge.className = 'ops-staff-pill is-id';
          idBadge.textContent = r.staffId || '(Thiếu mã)';
          tdKey.appendChild(idBadge);
          if (r.stableKey && r.stableKey !== r.staffId) {
            const akDiv = doc.createElement('div');
            akDiv.style.fontSize = '11.5px';
            akDiv.style.color = 'var(--ops-muted)';
            akDiv.style.marginTop = '3px';
            akDiv.textContent = `AK: ${r.stableKey}`;
            tdKey.appendChild(akDiv);
          }

          const tdWho = doc.createElement('td');
          const nDiv = doc.createElement('div');
          nDiv.style.fontWeight = '700';
          nDiv.textContent = r.fullName || '—';
          const eDiv = doc.createElement('div');
          eDiv.style.fontSize = '12px';
          eDiv.style.color = 'var(--ops-muted)';
          eDiv.style.wordBreak = 'break-word';
          eDiv.textContent = r.email || '—';
          tdWho.append(nDiv, eDiv);

          const tdBranch = doc.createElement('td');
          const brPill = doc.createElement('span');
          brPill.className = 'ops-staff-pill is-branch';
          brPill.textContent = r.branchCode || 'Chưa gán';
          const scopeDiv = doc.createElement('div');
          scopeDiv.style.fontSize = '11.5px';
          scopeDiv.style.color = 'var(--ops-muted)';
          scopeDiv.style.marginTop = '3px';
          scopeDiv.textContent = r.branchScope || '';
          tdBranch.append(brPill, scopeDiv);

          const tdR = doc.createElement('td');
          const rPill = doc.createElement('span');
          if (r.approvedR) {
            rPill.className = 'ops-staff-pill is-active';
            rPill.textContent = 'R = TRUE · Đã chốt';
          } else if (r.isWorking) {
            rPill.className = 'ops-staff-pill is-dummy';
            rPill.setAttribute('data-diff-r-pending', 'true');
            rPill.textContent = 'CHỐT QUYỀN (R) = FALSE';
          } else {
            rPill.className = 'ops-staff-pill is-code';
            rPill.textContent = 'ĐÃ NGHỈ · R = FALSE';
          }
          tdR.appendChild(rPill);

          const tdPerms = doc.createElement('td');
          const cntDiv = doc.createElement('div');
          cntDiv.style.fontWeight = '700';
          cntDiv.textContent = `${Number(r.grantedCount || 0)}/19 quyền`;
          tdPerms.appendChild(cntDiv);
          if (Array.isArray(r.explicitFalseKeys) && r.explicitFalseKeys.length > 0) {
            const ovDiv = doc.createElement('div');
            ovDiv.style.fontSize = '11.5px';
            ovDiv.style.color = 'var(--ops-red-ink)';
            ovDiv.textContent = `Khóa cứng FALSE: ${r.explicitFalseKeys.join(', ')}`;
            tdPerms.appendChild(ovDiv);
          }

          const tdCat = doc.createElement('td');
          const cPill = doc.createElement('span');
          cPill.className = `ops-staff-pill ${
            r.category === 'verified_active'
              ? 'is-active'
              : (r.category === 'pending_role' ? 'is-dummy' : (r.category === 'needs_reconcile' ? 'is-locked' : 'is-code'))
          }`;
          cPill.textContent = PHAN_QUYEN_CATEGORY_LABELS[r.category] || r.category || '';
          const chgDiv = doc.createElement('div');
          chgDiv.style.fontSize = '11.5px';
          chgDiv.style.color = 'var(--ops-muted)';
          chgDiv.style.marginTop = '3px';
          chgDiv.textContent = PHAN_QUYEN_CHANGE_LABELS[r.changeType] || r.changeType || '';
          tdCat.append(cPill, chgDiv);

          tr.append(tdKey, tdWho, tdBranch, tdR, tdPerms, tdCat);
          tbody.appendChild(tr);
        }

        tbl.appendChild(tbody);
        wrap.appendChild(tbl);
        host.appendChild(wrap);
      }).catch((err) => {
        if (destroyed) return;
        host.innerHTML = '';
        const errEl = doc.createElement('div');
        errEl.className = 'ops-alert ops-alert-red';
        errEl.textContent = err?.message || 'Không thể tải bảng đối chiếu PHÂN QUYỀN (A:BJ).';
        host.appendChild(errEl);
      });
    });
  }

  function openWorkDirectoryModal() {
    openModal('Danh bạ liên hệ sạch (6 cột · THÔNG TIN LIÊN HỆ)', (body) => {
      const notice = doc.createElement('div');
      notice.className = 'ops-staff-policy-bar';
      notice.style.marginBottom = '12px';
      notice.textContent = 'File Chuẩn > THÔNG TIN LIÊN HỆ (gid=2026072701): chỉ xuất nhân sự ĐANG LÀM với đúng 6 trường sạch (Họ tên, Chức vụ, Chi nhánh, Email công việc, SĐT công việc, Zalo công việc). Giữ nguyên khối Hotline/Zalo đầu bảng; 0 PII, 0 lương, 0 phân quyền.';
      body.appendChild(notice);

      let latestEntries = [];
      const host = doc.createElement('div');
      host.textContent = 'Đang tạo danh bạ liên hệ 6 cột...';
      body.appendChild(host);

      const foot = doc.createElement('div');
      foot.className = 'ops-staff-modal-foot';

      const copyBtn = doc.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'ops-staff-btn is-primary';
      copyBtn.setAttribute('data-ops-work-directory-copy', 'true');
      copyBtn.disabled = true;
      copyBtn.innerHTML = `${svgIcon('copy')}<span>Sao chép TSV (6 cột)</span>`;
      copyBtn.addEventListener('click', async () => {
        const tsv = formatWorkDirectoryTsv(latestEntries);
        try {
          if (globalThis.navigator?.clipboard?.writeText) {
            await globalThis.navigator.clipboard.writeText(tsv);
          }
          ctx.onToast?.(`Đã sao chép ${latestEntries.length} dòng Danh bạ liên hệ (6 cột sạch).`, 'success');
        } catch {
          ctx.onToast?.('Không thể truy cập clipboard tự động; hãy sao chép từ ô xem trước.', 'warning');
        }
      });

      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-staff-btn';
      closeBtn.textContent = 'Đóng';
      closeBtn.addEventListener('click', closeModal);

      foot.append(copyBtn, closeBtn);
      body.appendChild(foot);

      invokeExportWorkDirectory().then((res) => {
        if (destroyed) return;
        host.innerHTML = '';
        latestEntries = Array.isArray(res?.entries) ? res.entries : [];
        copyBtn.disabled = latestEntries.length === 0;

        const metaRow = doc.createElement('div');
        metaRow.style.display = 'flex';
        metaRow.style.flexWrap = 'wrap';
        metaRow.style.gap = '8px';
        metaRow.style.marginBottom = '10px';
        const activePill = doc.createElement('span');
        activePill.className = 'ops-staff-pill is-active';
        activePill.textContent = `Đang làm việc: ${latestEntries.length}`;
        const exclPill = doc.createElement('span');
        exclPill.className = 'ops-staff-pill is-code';
        exclPill.textContent = `Đã loại nghỉ/khóa: ${Number(res?.excludedCount || 0)}`;
        const topPill = doc.createElement('span');
        topPill.className = 'ops-staff-pill is-branch';
        topPill.textContent = `Giữ khối Hotline đầu bảng (từ dòng ${Number(res?.topHotlineBlock?.startRow || 6)})`;
        metaRow.append(activePill, exclPill, topPill);
        host.appendChild(metaRow);

        if (!latestEntries.length) {
          const empty = doc.createElement('div');
          empty.style.color = 'var(--ops-muted)';
          empty.style.fontSize = '13px';
          empty.textContent = 'Chưa có nhân sự ĐANG LÀM nào để xuất danh bạ.';
          host.appendChild(empty);
          return;
        }

        const wrap = doc.createElement('div');
        wrap.className = 'ops-staff-table-wrap';
        const tbl = doc.createElement('table');
        tbl.className = 'ops-staff-table';
        tbl.setAttribute('data-ops-work-directory-table', 'true');
        tbl.style.minWidth = '600px';
        tbl.innerHTML = '<thead><tr><th>Họ tên</th><th>Chức vụ</th><th>Chi nhánh</th><th>Email công việc</th><th>SĐT công việc</th><th>Zalo công việc</th></tr></thead>';
        const tbody = doc.createElement('tbody');
        for (const row of latestEntries) {
          const tr = doc.createElement('tr');
          for (const col of WORK_DIRECTORY_COLUMNS) {
            const td = doc.createElement('td');
            td.textContent = row[col.key] || '—';
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        wrap.appendChild(tbl);
        host.appendChild(wrap);
      }).catch((err) => {
        if (destroyed) return;
        host.innerHTML = '';
        const errEl = doc.createElement('div');
        errEl.className = 'ops-alert ops-alert-red';
        errEl.textContent = err?.message || 'Không thể tải danh bạ liên hệ 6 cột.';
        host.appendChild(errEl);
      });
    });
  }

  async function handleSyncNowClick() {
    if (destroyed || syncingNow || !canSyncStaff || isReadOnly) return;
    syncingNow = true;
    syncBannerMsg = '';
    render();
    try {
      const res = await invokeSyncFromStaging();
      if (destroyed) return;
      if (res?.syncStatus && typeof res.syncStatus === 'object') {
        syncStatus = res.syncStatus;
      }
      if (res?.zeroWipeTriggered) {
        syncBannerMsg = res?.message || 'Đã giữ nguyên bản tốt gần nhất (Zero-Wipe) do dữ liệu nguồn gặp sự cố.';
        ctx.onToast?.(syncBannerMsg, 'warning');
      } else {
        const validCnt = Number(res?.syncStatus?.validCount ?? res?.counts?.valid ?? 0);
        const recCnt = Number(res?.skippedNeedsReconcileCount ?? res?.syncStatus?.needsReconcileCount ?? 0);
        syncBannerMsg = `Đã đồng bộ từ Sheet nguồn: ${validCnt} hồ sơ hợp lệ${recCnt > 0 ? `, ${recCnt} dòng Cần đối soát (đã khóa ghép tự động)` : ''}.`;
        ctx.onToast?.(syncBannerMsg, 'success');
      }
      syncingNow = false;
      await loadStaff();
    } catch (err) {
      if (destroyed) return;
      syncingNow = false;
      const msg = err?.message || 'Không thể đồng bộ từ Sheet nguồn — dữ liệu hiện tại vẫn được giữ nguyên.';
      syncBannerMsg = msg;
      ctx.onToast?.(msg, 'error');
      render();
    }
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
      if (res?.syncStatus && typeof res.syncStatus === 'object') {
        syncStatus = res.syncStatus;
      }
      if (typeof res?.canSyncStaff === 'boolean') {
        canSyncStaff = res.canSyncStaff && !isReadOnly;
      }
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
        idRead.value = `${prof.staffId} (Mã NV chính thức bất biến · không dùng email làm khóa)`;
        idRead.disabled = true;
        grid.appendChild(makeField('Mã nhân viên chính thức', idRead, true));
      } else {
        const rNotice = doc.createElement('div');
        rNotice.className = 'ops-staff-banner';
        rNotice.style.gridColumn = '1 / -1';
        rNotice.setAttribute('data-new-staff-r-false-notice', 'true');
        rNotice.textContent = 'Tạo mới nhân sự sẽ cấp Mã NV nguyên tử (NV001..NV999 -> NV1000) và sinh dòng ghi ngược sang tab PHÂN QUYỀN với trạng thái CHỐT QUYỀN (R) = FALSE để Founder rà soát và tick duyệt trước khi quyền có hiệu lực.';
        grid.appendChild(rNotice);
      }

      const nameIn = doc.createElement('input');
      nameIn.className = 'ops-staff-input';
      nameIn.required = true;
      nameIn.value = prof.fullName || '';
      nameIn.placeholder = 'Ví dụ: Nguyễn Minh Thử (Pilot)';
      grid.appendChild(makeField('Họ và tên *', nameIn));

      const titleIn = doc.createElement('input');
      titleIn.className = 'ops-staff-input';
      titleIn.value = prof.title || '';
      titleIn.placeholder = 'Ví dụ: Chuyên viên kinh doanh (hiển thị trên Danh bạ 6 cột)';
      grid.appendChild(makeField('Chức vụ (Danh bạ liên hệ)', titleIn));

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

      const workEmailIn = doc.createElement('input');
      workEmailIn.type = 'email';
      workEmailIn.className = 'ops-staff-input';
      workEmailIn.value = prof.workEmail || '';
      workEmailIn.placeholder = 'sales01@timestravel.vn (dùng cho Danh bạ 6 cột)';
      grid.appendChild(makeField('Email công việc (Danh bạ liên hệ)', workEmailIn));

      const workPhoneIn = doc.createElement('input');
      workPhoneIn.className = 'ops-staff-input';
      workPhoneIn.value = prof.workPhone || '';
      workPhoneIn.placeholder = 'SĐT công việc công khai';
      grid.appendChild(makeField('SĐT công việc (Danh bạ liên hệ)', workPhoneIn));

      const workZaloIn = doc.createElement('input');
      workZaloIn.className = 'ops-staff-input';
      workZaloIn.value = prof.workZalo || '';
      workZaloIn.placeholder = 'Zalo công việc công khai';
      grid.appendChild(makeField('Zalo công việc (Danh bạ liên hệ)', workZaloIn, true));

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

      // Hard Privacy & Column F Firewall notice (ZERO PII inputs, ZERO Column F display)
      const policyBox = doc.createElement('div');
      policyBox.className = 'ops-staff-sensitive-box';
      const policyTitle = doc.createElement('div');
      policyTitle.style.fontWeight = '700';
      policyTitle.style.marginBottom = '6px';
      policyTitle.textContent = 'Bảo mật dữ liệu nhân sự & Quy tắc hoa hồng cột F';
      const policyNotice = doc.createElement('div');
      policyNotice.style.fontSize = '12.5px';
      policyNotice.style.color = 'var(--ops-muted)';
      policyNotice.style.lineHeight = '1.5';
      policyNotice.textContent = `${COL_F_POLICY_NOTE} Toàn bộ thông tin cá nhân nhạy cảm (tab THÔNG TIN) bị khóa cứng, không đồng bộ và không hiển thị trên web.`;
      policyBox.append(policyTitle, policyNotice);
      form.appendChild(policyBox);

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
      cancelBtn.textContent = 'Đóng';
      cancelBtn.addEventListener('click', closeModal);

      foot.appendChild(cancelBtn);

      let saveBtn = null;
      if (!isReadOnly) {
        saveBtn = doc.createElement('button');
        saveBtn.type = 'submit';
        saveBtn.className = 'ops-staff-btn is-primary';
        saveBtn.textContent = isEdit ? 'Lưu thay đổi' : 'Cấp mã NV mới';
        foot.appendChild(saveBtn);
      } else {
        for (const el of [nameIn, titleIn, roleSel, branchSel, statusSel, emailIn, linkedIn, workEmailIn, workPhoneIn, workZaloIn, dummyChk]) {
          if (el) el.disabled = true;
        }
      }
      form.appendChild(foot);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (isReadOnly || !saveBtn) return;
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
            title: titleIn.value.trim(),
            role: roleSel.value,
            branchCode: branchSel.value,
            branch: branchSel.value,
            status: statusSel.value,
            email: emailIn.value.trim().toLowerCase(),
            linkedEmails: linkedArr,
            workEmail: workEmailIn.value.trim().toLowerCase(),
            workPhone: workPhoneIn.value.trim(),
            workZalo: workZaloIn.value.trim(),
            ...(dummyChk ? { isPilotDummy: dummyChk.checked } : {})
          };
          const res = await ctx.client.upsertStaffProfile(payload);
          const sid = res?.staff?.staffId || prof.staffId || '';
          const rFalseMsg = res?.sheetWritebackRow ? ' · Đã tạo dòng PHÂN QUYỀN với CHỐT QUYỀN (R) = FALSE chờ Founder duyệt.' : '';
          ctx.onToast?.(isEdit ? `Đã cập nhật hồ sơ ${sid}.` : `Đã cấp mã nhân viên ${sid}${rFalseMsg}`, 'success');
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
            tdId.textContent = row.normalized?.staffId || (row.bucket === 'needs_reconcile' ? '(Thiếu mã)' : '(Cấp mới)');
            const tdName = doc.createElement('td');
            tdName.textContent = row.normalized?.fullName || '—';
            const tdEmail = doc.createElement('td');
            tdEmail.textContent = row.normalized?.email || '—';
            const tdNote = doc.createElement('td');
            tdNote.textContent = row.bucket === 'needs_reconcile'
              ? (row.reasonText || formatReasonsVi(row.reasons))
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
    if (typeof founderRbacUnmount === 'function') {
      founderRbacUnmount();
      founderRbacUnmount = null;
    }
    root.innerHTML = '';

    // 1. Header
    const head = doc.createElement('div');
    head.className = 'ops-staff-head';
    const titleWrap = doc.createElement('div');
    const titleRow = doc.createElement('div');
    titleRow.className = 'ops-staff-title-row';
    const h2 = doc.createElement('h2');
    h2.className = 'ops-staff-title';
    h2.textContent = 'Nhân viên nội bộ';
    const livePillSlot = doc.createElement('span');
    livePillSlot.className = 'ops-staff-live-pill-slot';
    livePillSlot.setAttribute('data-ops-live-pill-slot', '1');
    if (typeof ctx.renderLiveStatusPill === 'function') {
      const initialPill = ctx.renderLiveStatusPill({ alignRight: false });
      if (initialPill) livePillSlot.appendChild(initialPill);
    }
    titleRow.append(h2, livePillSlot);
    const sub = doc.createElement('p');
    sub.className = 'ops-staff-sub';
    sub.textContent = canOpenFounderRbacTab
      ? 'Định danh xuyên suốt bằng 1 Mã NV duy nhất (NV001..NV999..NV1000). Founder có thể quản trị trực tiếp 76 quyền & thứ tự Danh bạ ngay tại tab Phân quyền gốc (lưu thẳng Firestore).'
      : 'Định danh xuyên suốt bằng 1 Mã NV duy nhất (NV001..NV999..NV1000, không dùng email làm khóa), đồng bộ 1 chiều từ Google Sheet và khóa đăng nhập thu hồi phiên tức thì.';
    titleWrap.append(titleRow, sub);

    const actions = doc.createElement('div');
    actions.className = 'ops-staff-actions';

    if (!isReadOnly) {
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

      actions.append(addBtn, importBtn);
    }

    const pq66Btn = doc.createElement('button');
    pq66Btn.type = 'button';
    pq66Btn.className = 'ops-staff-btn';
    pq66Btn.setAttribute('data-ops-staff-preview-pq66', 'true');
    pq66Btn.innerHTML = `${svgIcon('shield')}<span>Xem trước 78 cột PHÂN QUYỀN (A:BZ)</span>`;
    pq66Btn.addEventListener('click', () => openPhanQuyen66PreviewModal());

    if (canSyncStaff && !isReadOnly) {
      const syncDirBtn = doc.createElement('button');
      syncDirBtn.type = 'button';
      syncDirBtn.className = 'ops-staff-btn is-success';
      syncDirBtn.setAttribute('data-ops-staff-sync-directory', 'true');
      syncDirBtn.disabled = syncingDirectoryNow;
      syncDirBtn.innerHTML = `${svgIcon('refresh')}<span>${syncingDirectoryNow ? 'Đang đồng bộ danh bạ...' : 'Đồng bộ Danh bạ công khai'}</span>`;
      syncDirBtn.addEventListener('click', () => handleSyncDirectoryClick());
      actions.append(syncDirBtn);
    }

    const diffBtn = doc.createElement('button');
    diffBtn.type = 'button';
    diffBtn.className = 'ops-staff-btn';
    diffBtn.setAttribute('data-ops-staff-phan-quyen-diff', 'true');
    diffBtn.innerHTML = `${svgIcon('shield')}<span>Đối chiếu PHÂN QUYỀN (A:BJ)</span>`;
    diffBtn.addEventListener('click', () => openPhanQuyenDiffModal());

    const dirBtn = doc.createElement('button');
    dirBtn.type = 'button';
    dirBtn.className = 'ops-staff-btn';
    dirBtn.setAttribute('data-ops-staff-work-directory', 'true');
    dirBtn.innerHTML = `${svgIcon('list')}<span>Danh bạ liên hệ (6 cột)</span>`;
    dirBtn.addEventListener('click', () => openWorkDirectoryModal());

    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'ops-staff-btn';
    refreshBtn.innerHTML = `${svgIcon('refresh')}<span>Tải lại</span>`;
    refreshBtn.addEventListener('click', () => loadStaff());

    actions.append(pq66Btn, diffBtn, dirBtn, refreshBtn);
    head.append(titleWrap, actions);
    root.appendChild(head);

    // 1a. Founder-Only Top Sub-Tab Bar (0-DOM hidden for all non-Founder roles!)
    if (canOpenFounderRbacTab) {
      const tabBar = doc.createElement('div');
      tabBar.style.display = 'flex';
      tabBar.style.flexWrap = 'wrap';
      tabBar.style.gap = '8px';
      tabBar.style.margin = '4px 0 12px';
      tabBar.setAttribute('data-ops-staff-founder-tabs', 'true');

      const mkTab = (key, label) => {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `ops-staff-btn${activeSubTab === key ? ' is-primary' : ''}`;
        btn.setAttribute('data-ops-staff-tab', key);
        btn.setAttribute('aria-pressed', activeSubTab === key ? 'true' : 'false');
        btn.textContent = label;
        btn.addEventListener('click', () => {
          if (activeSubTab === key) return;
          activeSubTab = key;
          render();
        });
        return btn;
      };

      tabBar.append(
        mkTab('list', 'Danh sách Nhân sự'),
        mkTab('founder_rbac', 'Phân quyền gốc (78 cột) · Chỉ Founder')
      );
      root.appendChild(tabBar);

      if (activeSubTab === 'founder_rbac') {
        const tabHost = doc.createElement('div');
        tabHost.setAttribute('data-ops-founder-rbac-host', 'true');
        root.appendChild(tabHost);
        founderRbacUnmount = mountOpsFounderRbacTab(tabHost, {
          doc,
          client: ctx.client,
          actor,
          onToast: ctx.onToast,
          onSaved: () => loadStaff()
        });
        return;
      }
    }

    // 1b. Live RBAC Sync Status Banner (v6.11.24: shows real syncedFromSheetAt when 76-col Live Sync is active!)
    const latestSheetSyncIso = (Array.isArray(staffList) ? staffList : [])
      .map((it) => String(it?.syncedFromSheetAt || '').trim())
      .filter(Boolean)
      .sort()
      .pop() || '';
    const hasLive76Sync = Boolean(latestSheetSyncIso);
    const rbacLockBanner = doc.createElement('div');
    rbacLockBanner.className = 'ops-staff-banner';
    rbacLockBanner.setAttribute('data-ops-staff-rbac-lock-banner', 'true');
    const rbacLockIc = doc.createElement('span');
    const rbacLockTxt = doc.createElement('div');
    if (hasLive76Sync) {
      rbacLockBanner.style.background = '#ecfdf5';
      rbacLockBanner.style.borderColor = '#6ee7b7';
      rbacLockBanner.style.color = '#065f46';
      rbacLockIc.innerHTML = svgIcon('shield');
      rbacLockTxt.textContent = `Đồng bộ phân quyền Live (78 cột A:BZ): ĐÃ ĐỒNG BỘ LÚC ${formatStaffSyncTimestamp(latestSheetSyncIso)} — Tự động đồng bộ 1:1 theo tab PHÂN QUYỀN (kèm nút "Xem trước 78 cột PHÂN QUYỀN (A:BZ)" để kiểm tra từng ô quyền).`;
    } else {
      rbacLockIc.innerHTML = svgIcon('lock');
      rbacLockTxt.textContent = 'Trạng thái khóa an toàn Live RBAC: Cổng áp dụng phân quyền Live (apply_phan_quyen_live) đang khóa cứng (HTTP 403 RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL) chờ Founder hoàn tất & duyệt tab GIẢI THÍCH PHÂN QUYỀN (gid=2026122729). Nút "Đồng bộ Danh bạ công khai" và "Xem trước 76 cột PHÂN QUYỀN" hoạt động độc lập, 0 chạm portal_admins.';
    }
    rbacLockBanner.append(rbacLockIc, rbacLockTxt);
    root.appendChild(rbacLockBanner);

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

    // 3. Google Sheet Source Sync Status Bar (#1 v6.8.21 — 1-way sync, Zero-Wipe, detailed Cần đối soát errors)
    const syncCard = doc.createElement('div');
    syncCard.className = 'ops-staff-sync-card';
    syncCard.setAttribute('data-ops-staff-sync-bar', 'true');

    const syncTop = doc.createElement('div');
    syncTop.className = 'ops-staff-sync-top';

    const syncMeta = doc.createElement('div');
    syncMeta.className = 'ops-staff-sync-meta';

    const syncHeading = doc.createElement('strong');
    syncHeading.textContent = 'Đồng bộ Sheet nguồn (1 chiều · NHÂN SỰ & PHÂN QUYỀN)';

    const lastSyncText = formatStaffSyncTimestamp(syncStatus?.lastSyncAt || syncStatus?.lastGoodSyncAt || '');
    const timePill = doc.createElement('span');
    timePill.className = 'ops-staff-pill is-branch';
    timePill.setAttribute('data-sync-last-updated', 'true');
    timePill.textContent = `Cập nhật cuối: ${lastSyncText}`;

    const validCountNum = syncStatus ? Math.max(0, Number(syncStatus.validCount) || 0) : staffList.length;
    const validPill = doc.createElement('span');
    validPill.className = 'ops-staff-pill is-active';
    validPill.setAttribute('data-sync-valid-count', String(validCountNum));
    validPill.textContent = `Hợp lệ: ${validCountNum}`;

    const reconcileCountNum = syncStatus ? Math.max(0, Number(syncStatus.needsReconcileCount) || 0) : 0;
    const recPill = doc.createElement('span');
    recPill.className = `ops-staff-pill ${reconcileCountNum > 0 ? 'is-locked' : 'is-code'}`;
    recPill.setAttribute('data-sync-reconcile-count', String(reconcileCountNum));
    recPill.textContent = `Cần đối soát: ${reconcileCountNum}`;

    syncMeta.append(syncHeading, timePill, validPill, recPill);

    const syncActionWrap = doc.createElement('div');
    syncActionWrap.style.display = 'flex';
    syncActionWrap.style.alignItems = 'center';
    syncActionWrap.style.gap = '8px';

    if (canSyncStaff && !isReadOnly) {
      const syncNowBtn = doc.createElement('button');
      syncNowBtn.type = 'button';
      syncNowBtn.className = 'ops-staff-btn is-primary is-sm';
      syncNowBtn.setAttribute('data-ops-staff-sync-now', 'true');
      syncNowBtn.disabled = syncingNow;
      syncNowBtn.innerHTML = `${svgIcon('refresh')}<span>${syncingNow ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}</span>`;
      syncNowBtn.addEventListener('click', () => handleSyncNowClick());
      syncActionWrap.appendChild(syncNowBtn);
    } else {
      const roBadge = doc.createElement('span');
      roBadge.className = 'ops-staff-pill is-code';
      roBadge.setAttribute('data-ops-staff-sync-readonly', 'true');
      roBadge.textContent = 'Chỉ đọc — khóa Đồng bộ ngay';
      syncActionWrap.appendChild(roBadge);
    }

    syncTop.append(syncMeta, syncActionWrap);
    syncCard.appendChild(syncTop);

    const syncSubNote = doc.createElement('div');
    syncSubNote.className = 'ops-staff-sync-note';
    syncSubNote.textContent = 'Chuẩn Mã NV bắt buộc /^NV\\d{3,}$/ (NV001..NV999..NV1000), không lấy email làm mã khóa, không ghi ngược lên Sheet. Lỗi nguồn tự giữ bản tốt gần nhất (Zero-Wipe).';
    syncCard.appendChild(syncSubNote);

    if (syncBannerMsg) {
      const bannerAlert = doc.createElement('div');
      bannerAlert.className = syncStatus?.zeroWipeTriggered ? 'ops-staff-banner' : 'ops-alert ops-alert-blue';
      bannerAlert.style.marginBottom = '0';
      bannerAlert.textContent = syncBannerMsg;
      syncCard.appendChild(bannerAlert);
    }

    if (syncStatus?.zeroWipeTriggered) {
      const zwBox = doc.createElement('div');
      zwBox.className = 'ops-staff-banner';
      zwBox.setAttribute('data-ops-staff-zero-wipe', 'true');
      const zwReasonLbl = ZERO_WIPE_REASON_LABELS[syncStatus.zeroWipeReason] || syncStatus.zeroWipeReason || 'Lỗi dữ liệu nguồn';
      const zwGoodAt = syncStatus.lastGoodSyncAt ? ` (bản tốt gần nhất lúc ${formatStaffSyncTimestamp(syncStatus.lastGoodSyncAt)})` : '';
      zwBox.textContent = `Bảo vệ Zero-Wipe đã kích hoạt: ${zwReasonLbl}${zwGoodAt}. Hệ thống giữ nguyên hồ sơ hiện có, không xóa, không tự khóa tài khoản và không thay đổi lịch sử.`;
      syncCard.appendChild(zwBox);
    }

    const syncErrorRows = Array.isArray(syncStatus?.errorRows) ? syncStatus.errorRows : [];
    if (syncErrorRows.length > 0) {
      const errPanel = doc.createElement('div');
      errPanel.className = 'ops-staff-err-box';
      errPanel.setAttribute('data-ops-staff-sync-errors', 'true');

      const errTitle = doc.createElement('div');
      errTitle.style.fontWeight = '700';
      errTitle.textContent = `Danh sách ${syncErrorRows.length} dòng Cần đối soát (đã khóa ghép tự động, giữ tách lịch sử đơn/KPI từng hồ sơ):`;
      errPanel.appendChild(errTitle);

      const errWrap = doc.createElement('div');
      errWrap.className = 'ops-staff-err-table-wrap';
      const errTbl = doc.createElement('table');
      errTbl.className = 'ops-staff-err-table';
      errTbl.innerHTML = '<thead><tr><th>Dòng</th><th>Mã NV</th><th>Họ tên / Email</th><th>Mã lỗi</th><th>Chi tiết đối soát</th></tr></thead>';
      const errBody = doc.createElement('tbody');
      for (const er of syncErrorRows) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-sync-error-row', String(er.rowNumber || ''));

        const tdRow = doc.createElement('td');
        tdRow.textContent = er.rowNumber ? `#${er.rowNumber}` : '—';

        const tdId = doc.createElement('td');
        tdId.textContent = er.staffId || '(Thiếu mã)';

        const tdWho = doc.createElement('td');
        tdWho.style.wordBreak = 'break-word';
        tdWho.textContent = [er.fullName, er.email].filter(Boolean).join(' · ') || '—';

        const tdCode = doc.createElement('td');
        const cPill = doc.createElement('span');
        cPill.className = 'ops-staff-pill is-locked';
        cPill.textContent = er.reasonCode || (Array.isArray(er.reasons) ? er.reasons[0] : '') || 'NEEDS_RECONCILE';
        tdCode.appendChild(cPill);

        const tdDesc = doc.createElement('td');
        tdDesc.textContent = er.reasonText || formatReasonsVi(er.reasons || []);

        tr.append(tdRow, tdId, tdWho, tdCode, tdDesc);
        errBody.appendChild(tr);
      }
      errTbl.appendChild(errBody);
      errWrap.appendChild(errTbl);
      errPanel.appendChild(errWrap);
      syncCard.appendChild(errPanel);
    }

    root.appendChild(syncCard);

    // 4. Column F & PII Firewall notice (strictly NO PII & NO Col F displayed anywhere)
    const policyBar = doc.createElement('div');
    policyBar.className = 'ops-staff-policy-bar';
    policyBar.setAttribute('data-ops-staff-colf-note', 'true');
    const pIcon = doc.createElement('span');
    pIcon.innerHTML = svgIcon('shield');
    const pTxt = doc.createElement('div');
    pTxt.textContent = `${COL_F_POLICY_NOTE} Dữ liệu cá nhân nhạy cảm (tab THÔNG TIN) được khóa cứng, không đồng bộ và không hiển thị trên web.`;
    policyBar.append(pIcon, pTxt);
    root.appendChild(policyBar);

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
        : [prof.klvEmail || prof.email].filter(Boolean)).join(', ');
      const roleLabel = String(prof.title || '').trim()
        || ROLE_LABEL_MAP[String(prof.role || '').toLowerCase()]
        || prof.role
        || 'Sales';
      const stLower = String(prof.status || '').trim().toLowerCase();
      const empLower = String(prof.employmentStatus || '').trim().toLowerCase();
      const isDepartedRow = prof.departed === true || prof.readOnlyHistory === true || stLower === 'departed' || stLower.includes('đã nghỉ') || empLower === 'departed';
      const isPausedRow = !isDepartedRow && (prof.paused === true || stLower === 'inactive' || stLower.includes('tạm nghỉ') || empLower === 'paused');
      const statusBadgeCls = isDepartedRow
        ? 'is-locked'
        : (isPausedRow ? 'is-dummy' : (prof.loginLocked ? 'is-locked' : 'is-active'));
      const statusBadgeTextDesktop = isDepartedRow
        ? 'Đã nghỉ việc'
        : (isPausedRow ? 'Tạm nghỉ' : (prof.loginLocked ? 'Đã khóa đăng nhập' : 'Đang hoạt động'));
      const statusBadgeTextMobile = isDepartedRow
        ? 'Đã nghỉ'
        : (isPausedRow ? 'Tạm nghỉ' : (prof.loginLocked ? 'Đã khóa' : 'Hoạt động'));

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
      lockBadge.className = `ops-staff-pill ${statusBadgeCls}`;
      lockBadge.textContent = statusBadgeTextDesktop;
      tdLock.appendChild(lockBadge);
      const isAwaitingR = prof.approvedR === false || prof.awaitingFounderApproval === true || prof.isPendingRole === true;
      if (isAwaitingR && String(prof.status || 'active').toLowerCase() !== 'departed') {
        const rWait = doc.createElement('div');
        rWait.style.marginTop = '4px';
        const rPill = doc.createElement('span');
        rPill.className = 'ops-staff-pill is-dummy';
        rPill.setAttribute('data-staff-r-pending', prof.staffId);
        rPill.textContent = 'CHỐT QUYỀN (R) = FALSE · Chờ Founder duyệt';
        rWait.appendChild(rPill);
        tdLock.appendChild(rWait);
      }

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

      actWrap.appendChild(detailBtn);
      if (!isReadOnly) {
        const lockBtn = doc.createElement('button');
        lockBtn.type = 'button';
        lockBtn.className = `ops-staff-btn is-sm ${prof.loginLocked ? 'is-success' : 'is-danger'}`;
        lockBtn.setAttribute('data-staff-lock-btn', prof.staffId);
        lockBtn.innerHTML = `${svgIcon(prof.loginLocked ? 'unlock' : 'lock')}<span>${prof.loginLocked ? 'Mở khóa' : 'Khóa đăng nhập'}</span>`;
        lockBtn.addEventListener('click', () => openLockDialog(prof));
        actWrap.appendChild(lockBtn);
      }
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
      mLock.className = `ops-staff-pill ${statusBadgeCls}`;
      mLock.textContent = statusBadgeTextMobile;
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
      mActs.appendChild(mDetailBtn);
      if (!isReadOnly) {
        const mLockBtn = doc.createElement('button');
        mLockBtn.type = 'button';
        mLockBtn.className = `ops-staff-btn is-sm ${prof.loginLocked ? 'is-success' : 'is-danger'}`;
        mLockBtn.innerHTML = `${svgIcon(prof.loginLocked ? 'unlock' : 'lock')}<span>${prof.loginLocked ? 'Mở khóa' : 'Khóa đăng nhập'}</span>`;
        mLockBtn.addEventListener('click', () => openLockDialog(prof));
        mActs.appendChild(mLockBtn);
      }

      mcard.append(mHead, mName, mMeta);
      if (isAwaitingR && String(prof.status || 'active').toLowerCase() !== 'departed') {
        const mR = doc.createElement('div');
        const mRPill = doc.createElement('span');
        mRPill.className = 'ops-staff-pill is-dummy';
        mRPill.setAttribute('data-staff-r-pending-mobile', prof.staffId);
        mRPill.textContent = 'CHỐT QUYỀN (R) = FALSE · Chờ Founder duyệt';
        mR.appendChild(mRPill);
        mcard.appendChild(mR);
      }
      mcard.appendChild(mActs);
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
    if (typeof ctx.syncLiveStatusPill === 'function') {
      ctx.syncLiveStatusPill();
    }
  }

  await loadStaff();

  return () => {
    destroyed = true;
    if (typeof founderRbacUnmount === 'function') {
      founderRbacUnmount();
      founderRbacUnmount = null;
    }
    doc.removeEventListener('keydown', onKeyDown);
    closeModal();
  };
}

export const renderOpsStaffView = mountOpsStaffView;
