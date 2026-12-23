/**
 * Times Travel CTV v6.8.21 — Internal Staff Directory, Strict NV Canonical Sync (Sheet #3 Pilot-First),
 * 4-Bucket HR Import, Column F & PII Firewall, Zero-Wipe Sync & Pilot-Safe Login Lock API (functions/api/ops-staff.js)
 * Actions:
 *   - list: list ops_staff_profiles filtered by dataEnv, merged with ops_account_locks/{env}_registry + syncStatus
 *   - sync_status: return latest Google Sheet staging sync status, counts & detailed errorRows
 *   - sync_from_staging_now: 1-way sync from ops_system_config/staff_roster_staging with strictRequireStaffId=true,
 *     Zero-Wipe preservation on read/empty/all-invalid/shrink failures, never writes back to Sheet, never auto-locks/grants permissions
 *   - detail: get single ops_staff_profiles/{staffId} merged with lock status
 *   - upsert: create/update staff profile with immutable NV001..NV999..NV1000 counter (globalScope: true)
 *   - preview_import: classify HR import rows into 4 exact buckets (keep_code, issue_new, update_profile, needs_reconcile)
 *   - commit_import: commit safe buckets ONLY (STRICTLY skips needs_reconcile; never auto-merges/overwrites/grants permissions)
 *   - lock_login / unlock_login: Pilot dummy-only safety guard, blocks self/Founder lock, warns 409 on shared accounts,
 *     never mutates external Google auth accounts on Pilot, updates ops_account_locks/{env}_registry + minIatSec & invalidates Edge cache immediately.
 * Security & Privacy Firewall (#1 v6.8.21):
 *   - Canonical Staff ID strictly /^NV\d{3,}$/ (NV001..NV999..NV1000, uppercase no spaces, leading zeros preserved, never email-keyed)
 *   - Rejects unauthorized callers with 401/403 (OPS_STAFF_FORBIDDEN if !actor.canViewStaff)
 *   - ALWAYS strips raw source spreadsheet links, ALL PII fields (cccd, idNumber, dob, salary, bankAccount, personalPhone, ...),
 *     and ALL Column F commission rule fields (commissionRuleColF, commissionRuleText, ...) on ingress, storage & egress.
 */
import {
  AUTO_REVOKE_PROTECTED_EMAILS,
  EXPLICIT_STAFF_REFERRAL_CODE7_BY_EMAIL,
  deriveStaffCodeFromEmail,
  invalidateAccountLockCache,
  isAllowedOrigin,
  isAutoRevokeProtectedEmail,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  STAFF_ID_CANONICAL_RE,
  cleanOpsDocId,
  formatCanonicalBranchCode,
  formatStaffInternalId,
  isCanonicalStaffId,
  normalizeCanonicalStaffId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  SUPER_ADMIN_EMAIL,
  allocatePaddedCounterInTx,
  appendOpsAuditInTx,
  fsDocName,
  fsDrainCollection,
  fsGetDoc,
  loadOpsSystemConfig,
  resolveOpsActor,
  runFirestoreTransaction
} from '../_lib/opsFirestore.js';

export { AUTO_REVOKE_PROTECTED_EMAILS, STAFF_ID_CANONICAL_RE, isAutoRevokeProtectedEmail, isCanonicalStaffId, normalizeCanonicalStaffId };

export const STAFF_STAGING_DOC_ID = 'staff_roster_staging';
export const STAFF_SYNC_MAX_ROWS = 1000;
export const STAFF_SYNC_CHUNK_SIZE = 160;
export const COL_F_DEFERRED_POLICY_NOTE = 'Quy tắc hoa hồng cột F đang được Kế toán quản lý trên Sheet, chưa mở hiển thị trên web ở đợt này.';

const STRIPPED_SOURCE_LINK_KEYS = Object.freeze([
  'sourceSheetUrl',
  'driveFileUrl',
  'rawImportLink',
  'sourceUrl',
  'sheetUrl',
  'rawSheetLink'
]);

export const FORBIDDEN_PII_KEYS = Object.freeze([
  'cccd',
  'cmnd',
  'idNumber',
  'idCardNumber',
  'dob',
  'dateOfBirth',
  'ngaySinh',
  'personalPhone',
  'sdtCaNhan',
  'salary',
  'luong',
  'bankAccount',
  'bankAccountNumber',
  'soTaiKhoan',
  'sensitiveNotes',
  'homeAddress',
  'diaChi',
  'taxCode',
  'maSoThue',
  'socialInsurance',
  'bhxh'
]);

export const FORBIDDEN_COL_F_KEYS = Object.freeze([
  'commissionRuleColF',
  'commissionRuleText',
  'commissionFormula',
  'commissionRate',
  'commissionPolicyText',
  'cachTinhHoaHong',
  'hoaHongColF',
  'colF',
  'columnF',
  'col_f'
]);

const FORBIDDEN_STAFF_KEY_SET = new Set(
  [...STRIPPED_SOURCE_LINK_KEYS, ...FORBIDDEN_PII_KEYS, ...FORBIDDEN_COL_F_KEYS]
    .map((k) => k.toLowerCase().replace(/[^a-z0-9]/g, ''))
);

export const STAFF_IMPORT_REASON_TEXTS = Object.freeze({
  MISSING_STAFF_ID: 'Thiếu mã nhân viên (bắt buộc cấu trúc NV + tối thiểu 3 chữ số, ví dụ NV001)',
  INVALID_STAFF_ID_FORMAT: 'Sai cấu trúc mã nhân viên (yêu cầu NV + tối thiểu 3 chữ số viết hoa liền, không lấy email làm mã)',
  DUPLICATE_STAFF_ID: 'Trùng mã nhân viên trong danh sách nguồn — khóa ghép tự động',
  MISSING_FULL_NAME: 'Thiếu họ tên nhân viên',
  BLANK_OR_AMBIGUOUS_STATUS: 'Trạng thái làm việc để trống hoặc chưa rõ',
  MULTIPLE_EMAILS_IN_CELL: 'Nhiều hơn 1 email trong cùng một ô',
  MISSING_OR_INVALID_EMAIL: 'Thiếu hoặc sai định dạng email',
  UNVERIFIED_EMAIL: 'Email chưa được xác minh',
  SHARED_OR_HANDOVER_MAILBOX: 'Hộp thư dùng chung / bàn giao — khóa ghép tự động, giữ tách lịch sử đơn/KPI',
  EMAIL_COLLIDES_WITH_EXISTING_STAFF: 'Email đang thuộc hồ sơ NV khác — khóa ghép tự động, giữ tách lịch sử đơn/KPI',
  EMAIL_COLLIDES_WITH_OTHER_STAFF: 'Email trùng hoặc bàn giao từ mã NV khác — khóa ghép tự động, giữ tách lịch sử đơn/KPI',
  DUPLICATE_EMAIL_IN_BATCH: 'Trùng email giữa các dòng trong cùng đợt đồng bộ'
});

const GENERIC_SHARED_LOCAL_PARTS = new Set([
  'info',
  'booking',
  'bookings',
  'sale',
  'sales',
  'contact',
  'support',
  'hotline',
  'cskh',
  'reservation',
  'reservations',
  'office',
  'general',
  'shared',
  'handover',
  'desk',
  'noreply',
  'no-reply'
]);

const BUCKET_LABELS = Object.freeze({
  keep_code: 'Giữ mã',
  issue_new: 'Cấp mới',
  update_profile: 'Cập nhật hồ sơ',
  needs_reconcile: 'Cần đối soát'
});

const ACTIVE_STATUS_TOKENS = new Set([
  'active',
  'dang lam',
  'dang lam viec',
  'lam viec',
  'chinh thuc',
  'thu viec',
  'working',
  'onboard',
  'hoat dong'
]);

const INACTIVE_STATUS_TOKENS = new Set([
  'inactive',
  'departed',
  'nghi',
  'da nghi',
  'nghi viec',
  'da nghi viec',
  'offboard',
  'resigned',
  'left',
  'tam nghi',
  'tam ngung',
  'ngung hoat dong',
  'revoked'
]);

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin'
  };
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isBasicValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

export function isGenericSharedMailboxEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return false;
  const local = clean.slice(0, atIdx);
  return GENERIC_SHARED_LOCAL_PARTS.has(local);
}

function parseStaffIdNum(staffId) {
  const clean = normalizeCanonicalStaffId(staffId);
  if (!clean) return 0;
  const n = Number(clean.slice(2));
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

function isValidStaffId(staffId) {
  const trimmed = String(staffId || '').trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.includes('@')) return false;
  return STAFF_ID_CANONICAL_RE.test(trimmed.toUpperCase());
}

function extractCanonicalStaffIdStrict(rawInput) {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.includes('@')) return '';
  return normalizeCanonicalStaffId(trimmed);
}

export function canActorManageStaffSync(actor = {}) {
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

function normalizeEmailArray(primaryEmail, linkedEmails) {
  const seen = new Set();
  const out = [];
  const pushOne = (raw) => {
    const clean = String(raw || '').trim().toLowerCase();
    if (!clean || !isBasicValidEmail(clean) || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  pushOne(primaryEmail);
  if (Array.isArray(linkedEmails)) {
    for (const item of linkedEmails) pushOne(item);
  } else if (typeof linkedEmails === 'string' && linkedEmails.trim()) {
    for (const part of linkedEmails.split(/[,;\n|]+/)) pushOne(part);
  }
  return out;
}

function normalizeUidArray(linkedUids) {
  const seen = new Set();
  const out = [];
  const list = Array.isArray(linkedUids)
    ? linkedUids
    : (typeof linkedUids === 'string' ? linkedUids.split(/[,;\n]+/) : []);
  for (const item of list) {
    const clean = sanitizeOpsText(item || '', 128);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function resolveReferralCode7(email, explicitCode = '') {
  const cleanOverride = sanitizeOpsText(explicitCode || '', 16).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^[A-Z0-9]{7}$/.test(cleanOverride)) return cleanOverride;
  const lower = String(email || '').trim().toLowerCase();
  if (EXPLICIT_STAFF_REFERRAL_CODE7_BY_EMAIL[lower]) {
    return EXPLICIT_STAFF_REFERRAL_CODE7_BY_EMAIL[lower];
  }
  return deriveStaffCodeFromEmail(lower) || '';
}

function parseImportStatus(rawRow) {
  const hasStatusKey = Boolean(
    rawRow
    && (Object.prototype.hasOwnProperty.call(rawRow, 'status')
      || Object.prototype.hasOwnProperty.call(rawRow, 'trangThai'))
  );
  const rawVal = rawRow?.status !== undefined ? rawRow.status : rawRow?.trangThai;
  if (!hasStatusKey) {
    return { valid: true, canonical: 'active', omitted: true, raw: '' };
  }
  if (rawVal === null || rawVal === undefined) {
    return { valid: false, canonical: '', omitted: false, raw: '' };
  }
  const text = String(rawVal).trim();
  if (!text) {
    return { valid: false, canonical: '', omitted: false, raw: '' };
  }
  const folded = foldVi(text);
  if (ACTIVE_STATUS_TOKENS.has(folded)) {
    return { valid: true, canonical: 'active', omitted: false, raw: text };
  }
  if (INACTIVE_STATUS_TOKENS.has(folded)) {
    return { valid: true, canonical: folded === 'departed' || folded.includes('nghi') || folded === 'resigned' || folded === 'left' ? 'departed' : 'inactive', omitted: false, raw: text };
  }
  return { valid: false, canonical: '', omitted: false, raw: text };
}

function extractEmailsFromRawCell(rawEmailVal) {
  const rawStr = String(rawEmailVal ?? '').trim();
  if (!rawStr) return { tokens: [], multipleInCell: false, raw: '' };
  const splitParts = rawStr
    .split(/[,;/|\n\r\t]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const tokens = [];
  for (const part of splitParts) {
    // Also split space-separated emails inside one cell
    const subParts = part.split(/\s+/).map((x) => x.trim()).filter(Boolean);
    for (const sp of subParts) {
      if (sp.includes('@')) tokens.push(sp.toLowerCase());
    }
  }
  const atCount = (rawStr.match(/@/g) || []).length;
  const uniqueTokens = Array.from(new Set(tokens));
  const multipleInCell = atCount > 1 || uniqueTokens.length > 1 || splitParts.length > 1;
  return { tokens: uniqueTokens, multipleInCell, raw: rawStr };
}

function parseBoolStrict(val, defaultVal = false) {
  if (typeof val === 'boolean') return val;
  if (val === null || val === undefined || val === '') return defaultVal;
  const s = String(val).trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'co', 'có'].includes(s)) return true;
  if (['false', '0', 'no', 'n', 'khong', 'không'].includes(s)) return false;
  return defaultVal;
}

export function stripForbiddenStaffFields(obj) {
  const src = obj && typeof obj === 'object' ? obj : {};
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    const normKey = String(k || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (FORBIDDEN_STAFF_KEY_SET.has(normKey)) continue;
    out[k] = v;
  }
  return out;
}

function stripForbiddenSourceLinks(obj) {
  return stripForbiddenStaffFields(obj);
}

/**
 * Pure API-level sanitizer for staff profiles (#1 v6.8.21 Firewall):
 * - ALWAYS strips raw source spreadsheet links, ALL PII fields (cccd, idNumber, dob, salary, bankAccount, personalPhone, ...),
 *   and ALL Column F commission rule fields (commissionRuleColF, commissionRuleText, ...) BEFORE JSON serialization.
 */
export function sanitizeStaffProfileForActor(profile = {}) {
  const out = stripForbiddenStaffFields(profile);
  out.sensitiveRedacted = true;
  out.colFCommissionDeferred = true;
  return out;
}

function buildImportReasonText(reasons = []) {
  if (!Array.isArray(reasons) || reasons.length === 0) return '';
  return reasons.map((code) => STAFF_IMPORT_REASON_TEXTS[code] || code).join('; ');
}

/**
 * Pure 4-bucket HR import & Google Sheet staging classifier (#1 v6.8.21):
 *   - strictRequireStaffId: true (default for staff_roster_staging sync) enforces /^NV\d{3,}$/ on EVERY row:
 *     missing ID (MISSING_STAFF_ID), invalid format/email-as-ID (INVALID_STAFF_ID_FORMAT), duplicate ID (DUPLICATE_STAFF_ID),
 *     or email handover/collision -> 100% locked into needs_reconcile (NEVER leaks into issue_new, NEVER auto-merges by email).
 *   - strictRequireStaffId: false (default when omitted) preserves 100% backward compatibility for manual 4-bucket imports.
 *   - ALWAYS strips PII & Column F commission rule fields from normalized output.
 */
export function classifyStaffImportRows(inputRows = [], existingProfiles = [], options = {}) {
  const rowsIn = Array.isArray(inputRows) ? inputRows : [];
  const existingList = Array.isArray(existingProfiles) ? existingProfiles : [];
  const strictRequireStaffId = options?.strictRequireStaffId === true;
  const baseRowNumber = Number.isFinite(Number(options?.baseRowNumber))
    ? Math.max(1, Math.floor(Number(options.baseRowNumber)))
    : 1;

  const existingByStaffId = new Map();
  const existingEmailToStaffIds = new Map();

  for (const prof of existingList) {
    if (!prof || typeof prof !== 'object') continue;
    const sid = extractCanonicalStaffIdStrict(prof.staffId || prof.id || '')
      || String(prof.staffId || prof.id || '').trim().toUpperCase();
    if (!sid) continue;
    existingByStaffId.set(sid, prof);
    const emails = normalizeEmailArray(prof.email, prof.linkedEmails);
    for (const em of emails) {
      if (!existingEmailToStaffIds.has(em)) existingEmailToStaffIds.set(em, new Set());
      existingEmailToStaffIds.get(em).add(sid);
    }
  }

  // First pass: detect batch-wide duplicate staffIds and duplicate emails
  const batchStaffIdCounts = new Map();
  const batchEmailRowIndices = new Map();
  const parsedDrafts = rowsIn.map((raw, idx) => {
    const r = stripForbiddenStaffFields(raw && typeof raw === 'object' ? raw : {});
    const rawStaffIdInput = String(r.staffId ?? r.maNV ?? r.maNv ?? r.ma_nv ?? r.code ?? '').trim();
    const canonicalStaffId = extractCanonicalStaffIdStrict(rawStaffIdInput);
    const rawStaffId = canonicalStaffId || rawStaffIdInput.toUpperCase();
    const explicitRowNum = Number(r.rowNumber ?? r.sheetRowNumber ?? 0);
    const rowNumber = Number.isFinite(explicitRowNum) && explicitRowNum > 0
      ? Math.floor(explicitRowNum)
      : (idx + baseRowNumber);
    const fullName = sanitizeOpsText(r.fullName ?? r.name ?? r.hoTen ?? r.ho_ten ?? '', 120);
    const role = sanitizeOpsText(r.role ?? r.staffRole ?? r.chucVu ?? r.position ?? 'sales', 60).toLowerCase() || 'sales';
    const branchRaw = sanitizeOpsText(r.branch ?? r.office ?? r.chiNhanh ?? r.vanPhong ?? '', 60);
    const branchCode = formatCanonicalBranchCode(r.branchCode || branchRaw);
    const emailRaw = r.email ?? r.workEmail ?? r.emails ?? '';
    const emailCell = extractEmailsFromRawCell(emailRaw);
    const primaryEmail = emailCell.tokens.length === 1 && !emailCell.multipleInCell ? emailCell.tokens[0] : '';
    const statusInfo = parseImportStatus(r);
    const emailVerified = r.unverified === true ? false : parseBoolStrict(r.emailVerified, true);
    const isSharedMailbox = parseBoolStrict(r.isSharedMailbox, false)
      || emailCell.tokens.some((e) => isGenericSharedMailboxEmail(e));
    const isPilotDummy = parseBoolStrict(r.isPilotDummy, false)
      || Boolean(primaryEmail && primaryEmail.endsWith('@pilot.timestravel.test'));

    const dupStaffKey = canonicalStaffId || rawStaffId;
    if (dupStaffKey) {
      batchStaffIdCounts.set(dupStaffKey, (batchStaffIdCounts.get(dupStaffKey) || 0) + 1);
    }
    for (const em of emailCell.tokens) {
      if (!batchEmailRowIndices.has(em)) batchEmailRowIndices.set(em, []);
      batchEmailRowIndices.get(em).push({ idx, staffId: canonicalStaffId || rawStaffId });
    }

    return {
      rowIndex: idx,
      rowNumber,
      raw: r,
      rawStaffIdInput,
      rawStaffId,
      canonicalStaffId,
      fullName,
      role,
      branchRaw,
      branchCode,
      emailCell,
      primaryEmail,
      statusInfo,
      emailVerified,
      isSharedMailbox,
      isPilotDummy
    };
  });

  const buckets = {
    keep_code: [],
    issue_new: [],
    update_profile: [],
    needs_reconcile: []
  };
  const classifiedRows = [];
  const errorRows = [];

  for (const d of parsedDrafts) {
    const reasons = [];

    if (!d.rawStaffIdInput) {
      if (strictRequireStaffId) {
        reasons.push('MISSING_STAFF_ID');
      }
    } else if (!d.canonicalStaffId || !isValidStaffId(d.rawStaffIdInput)) {
      reasons.push('INVALID_STAFF_ID_FORMAT');
    }

    const dupKey = d.canonicalStaffId || d.rawStaffId;
    if (dupKey && (batchStaffIdCounts.get(dupKey) || 0) > 1) {
      reasons.push('DUPLICATE_STAFF_ID');
    }

    if (!d.fullName) {
      reasons.push('MISSING_FULL_NAME');
    }

    if (!d.statusInfo.valid) {
      reasons.push('BLANK_OR_AMBIGUOUS_STATUS');
    }

    if (d.emailCell.multipleInCell) {
      reasons.push('MULTIPLE_EMAILS_IN_CELL');
    } else if (!d.primaryEmail || !isBasicValidEmail(d.primaryEmail)) {
      reasons.push('MISSING_OR_INVALID_EMAIL');
    }

    if (!d.emailVerified) {
      reasons.push('UNVERIFIED_EMAIL');
    }

    if (d.isSharedMailbox) {
      reasons.push('SHARED_OR_HANDOVER_MAILBOX');
    }

    // NEVER auto-merge or transfer history by email!
    if (d.primaryEmail) {
      const existingOwners = existingEmailToStaffIds.get(d.primaryEmail);
      if (existingOwners && existingOwners.size > 0) {
        if (!d.canonicalStaffId) {
          reasons.push('EMAIL_COLLIDES_WITH_EXISTING_STAFF');
        } else {
          for (const ownerSid of existingOwners) {
            if (ownerSid !== d.canonicalStaffId) {
              reasons.push('EMAIL_COLLIDES_WITH_OTHER_STAFF');
              break;
            }
          }
        }
      }
      const isSoleExistingOwner = Boolean(
        d.canonicalStaffId && existingOwners && existingOwners.size === 1 && existingOwners.has(d.canonicalStaffId)
      );
      const batchHits = batchEmailRowIndices.get(d.primaryEmail) || [];
      if (batchHits.length > 1 && !isSoleExistingOwner) {
        const otherHits = batchHits.filter((h) => h.idx !== d.rowIndex);
        if (otherHits.some((h) => !d.canonicalStaffId || !h.staffId || h.staffId !== d.canonicalStaffId)) {
          reasons.push('DUPLICATE_EMAIL_IN_BATCH');
        }
      }
    }

    // Normalized HR profile: STRICTLY zero PII and zero Column F commission rule fields!
    const normalized = {
      staffId: d.canonicalStaffId || d.rawStaffId,
      fullName: d.fullName,
      role: d.role,
      branch: d.branchRaw || d.branchCode,
      branchCode: d.branchCode,
      email: d.primaryEmail,
      linkedEmails: d.primaryEmail ? [d.primaryEmail] : [],
      referralCode: resolveReferralCode7(d.primaryEmail, d.raw.referralCode || d.raw.staffCode || ''),
      status: d.statusInfo.canonical || '',
      emailVerified: d.emailVerified,
      isSharedMailbox: d.isSharedMailbox,
      isPilotDummy: d.isPilotDummy
    };

    let bucket = 'needs_reconcile';
    let changedFields = [];
    let isNewWithPreservedCode = false;

    if (reasons.length === 0) {
      if (!d.canonicalStaffId) {
        bucket = strictRequireStaffId ? 'needs_reconcile' : 'issue_new';
        if (strictRequireStaffId) reasons.push('MISSING_STAFF_ID');
      } else {
        const existing = existingByStaffId.get(d.canonicalStaffId);
        if (!existing) {
          bucket = 'keep_code';
          isNewWithPreservedCode = true;
        } else {
          const exName = sanitizeOpsText(existing.fullName || existing.name || '', 120);
          const exRole = sanitizeOpsText(existing.role || existing.staffRole || 'sales', 60).toLowerCase();
          const exBranchCode = formatCanonicalBranchCode(existing.branchCode || existing.branch || existing.office || '');
          const exEmail = String(existing.email || '').trim().toLowerCase();
          const exStatus = String(existing.status || 'active').trim().toLowerCase();

          if (normalized.fullName && normalized.fullName !== exName) changedFields.push('fullName');
          if (normalized.role && normalized.role !== exRole) changedFields.push('role');
          if (normalized.branchCode && normalized.branchCode !== exBranchCode) changedFields.push('branchCode');
          if (normalized.email && normalized.email !== exEmail) changedFields.push('email');
          if (!d.statusInfo.omitted && normalized.status && normalized.status !== exStatus) changedFields.push('status');

          bucket = changedFields.length > 0 ? 'update_profile' : 'keep_code';
        }
      }
    }

    const reasonCode = reasons[0] || '';
    const reasonText = buildImportReasonText(reasons);
    const item = {
      rowIndex: d.rowIndex,
      rowNumber: d.rowNumber,
      staffId: normalized.staffId,
      bucket,
      bucketLabel: BUCKET_LABELS[bucket],
      reasons,
      reasonCode,
      reasonText,
      changedFields,
      isNewWithPreservedCode,
      normalized
    };

    buckets[bucket].push(item);
    classifiedRows.push(item);
    if (bucket === 'needs_reconcile') {
      errorRows.push({
        rowIndex: d.rowIndex,
        rowNumber: d.rowNumber,
        staffId: d.rawStaffIdInput || '',
        fullName: d.fullName || '',
        email: d.primaryEmail || sanitizeOpsText(d.emailCell.raw || '', 120),
        reasonCode,
        reasons: reasons.slice(),
        reasonText
      });
    }
  }

  return {
    strictRequireStaffId,
    buckets,
    keep_code: buckets.keep_code,
    issue_new: buckets.issue_new,
    update_profile: buckets.update_profile,
    needs_reconcile: buckets.needs_reconcile,
    errorRows,
    counts: {
      total: classifiedRows.length,
      valid: buckets.keep_code.length + buckets.update_profile.length + buckets.issue_new.length,
      keep_code: buckets.keep_code.length,
      issue_new: buckets.issue_new.length,
      update_profile: buckets.update_profile.length,
      needs_reconcile: buckets.needs_reconcile.length
    },
    rows: classifiedRows
  };
}

function mergeProfileWithLockRegistry(profile, lockRegistry) {
  const byEmail = lockRegistry?.byEmail && typeof lockRegistry.byEmail === 'object' ? lockRegistry.byEmail : {};
  const byUid = lockRegistry?.byUid && typeof lockRegistry.byUid === 'object' ? lockRegistry.byUid : {};
  const emails = normalizeEmailArray(profile.email, profile.linkedEmails);
  const uids = normalizeUidArray(profile.linkedUids);

  let matchedEntry = null;
  let isLocked = false;
  for (const em of emails) {
    const e = byEmail[em];
    if (e && typeof e === 'object') {
      if (!matchedEntry || e.locked === true) matchedEntry = e;
      if (e.locked === true) isLocked = true;
    }
  }
  for (const uid of uids) {
    const e = byUid[uid];
    if (e && typeof e === 'object') {
      if (!matchedEntry || e.locked === true) matchedEntry = e;
      if (e.locked === true) isLocked = true;
    }
  }

  return {
    ...profile,
    linkedEmails: emails,
    linkedUids: uids,
    branchCode: formatCanonicalBranchCode(profile.branchCode || profile.branch || profile.office || ''),
    referralCode: resolveReferralCode7(emails[0] || profile.email, profile.referralCode || profile.staffCode || ''),
    loginLocked: isLocked,
    lockInfo: matchedEntry
      ? {
          locked: Boolean(matchedEntry.locked === true),
          reason: String(matchedEntry.reason || ''),
          lockedBy: String(matchedEntry.lockedBy || ''),
          lockedAt: String(matchedEntry.lockedAt || ''),
          unlockedBy: String(matchedEntry.unlockedBy || ''),
          unlockedAt: String(matchedEntry.unlockedAt || ''),
          minIatSec: Number(matchedEntry.minIatSec || 0)
        }
      : {
          locked: false,
          reason: '',
          lockedBy: '',
          lockedAt: '',
          unlockedBy: '',
          unlockedAt: '',
          minIatSec: 0
        }
  };
}

function resolveTargetEnv(body, config) {
  if (body?.dataEnv === 'live') return 'live';
  if (body?.dataEnv === 'pilot') return 'pilot';
  return config?.activeDataEnv === 'live' ? 'live' : 'pilot';
}

function getLockRegistryDocId(dataEnv) {
  return dataEnv === 'live' ? 'live_registry' : 'pilot_registry';
}

function isProfilePilotDummySafe(profile) {
  if (profile?.isPilotDummy === true) return true;
  const emails = normalizeEmailArray(profile?.email, profile?.linkedEmails);
  return emails.length > 0 && emails.every((em) => em.endsWith('@pilot.timestravel.test'));
}

function isProfileFounderOrSelf(profile, actor) {
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const emails = normalizeEmailArray(profile?.email, profile?.linkedEmails);
  for (const em of emails) {
    if (em === actorEmail || isAutoRevokeProtectedEmail(em)) return true;
  }
  const role = String(profile?.role || profile?.staffRole || '').trim().toLowerCase();
  if (role === 'super_admin' || role === 'founder') return true;
  if (actor?.staffId && profile?.staffId && String(actor.staffId).toUpperCase() === String(profile.staffId).toUpperCase()) {
    return true;
  }
  return false;
}

async function loadEnvStaffDocs(env, saToken, dataEnv, fetcher) {
  const docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 250, maxDocs: 2000 }, fetcher)
    .catch(() => []);
  const out = [];
  for (const d of docs) {
    const rec = { ...(d.data || {}), staffId: String(d.data?.staffId || d.id || '').trim().toUpperCase() };
    const recEnv = rec.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== dataEnv) continue;
    if (!rec.staffId) continue;
    out.push(rec);
  }
  out.sort((a, b) => {
    const na = parseStaffIdNum(a.staffId);
    const nb = parseStaffIdNum(b.staffId);
    if (na !== nb) return na - nb;
    return a.staffId.localeCompare(b.staffId);
  });
  return out;
}

function getSyncStatusDocId(dataEnv) {
  return dataEnv === 'live' ? 'staff_sync_status_live' : 'staff_sync_status_pilot';
}

function buildSanitizedErrorRows(rows = []) {
  return (Array.isArray(rows) ? rows : []).slice(0, 200).map((r) => ({
    rowNumber: Math.max(1, Math.floor(Number(r?.rowNumber) || 1)),
    rowIndex: Math.max(0, Math.floor(Number(r?.rowIndex) || 0)),
    staffId: sanitizeOpsText(r?.staffId || '', 40),
    fullName: sanitizeOpsText(r?.fullName || '', 120),
    email: sanitizeOpsText(r?.email || '', 120),
    reasonCode: sanitizeOpsText(r?.reasonCode || (Array.isArray(r?.reasons) ? r.reasons[0] : '') || '', 64),
    reasons: Array.isArray(r?.reasons) ? r.reasons.map((x) => sanitizeOpsText(x, 64)).filter(Boolean) : [],
    reasonText: sanitizeOpsText(r?.reasonText || buildImportReasonText(r?.reasons || []), 320)
  }));
}

async function loadStaffSyncStatus(env, saToken, dataEnv, existingProfiles, fetcher) {
  const statusDocId = getSyncStatusDocId(dataEnv);
  const [statusDoc, stagingDoc] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, statusDocId, fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, STAFF_STAGING_DOC_ID, fetcher).catch(() => null)
  ]);

  const saved = statusDoc?.data && typeof statusDoc.data === 'object' ? stripForbiddenStaffFields(statusDoc.data) : null;
  const stagingData = stagingDoc?.data && typeof stagingDoc.data === 'object' ? stagingDoc.data : null;
  const lastStagedAt = sanitizeOpsText(stagingData?.stagedAt || stagingData?.updatedAt || saved?.lastStagedAt || '', 64);

  if (saved) {
    return {
      status: sanitizeOpsText(saved.status || 'synced', 40),
      dataEnv,
      sourceWorkbookId: sanitizeOpsText(saved.sourceWorkbookId || stagingData?.workbookId || '', 96),
      lastSyncAt: sanitizeOpsText(saved.lastSyncAt || '', 64),
      lastGoodSyncAt: sanitizeOpsText(saved.lastGoodSyncAt || saved.lastSyncAt || '', 64),
      lastStagedAt,
      zeroWipeTriggered: saved.zeroWipeTriggered === true,
      zeroWipeReason: sanitizeOpsText(saved.zeroWipeReason || '', 80),
      totalSourceRows: Math.max(0, Number(saved.totalSourceRows) || 0),
      validCount: Math.max(0, Number(saved.validCount) || 0),
      needsReconcileCount: Math.max(0, Number(saved.needsReconcileCount) || 0),
      counts: saved.counts && typeof saved.counts === 'object' ? saved.counts : {
        total: Math.max(0, Number(saved.totalSourceRows) || 0),
        valid: Math.max(0, Number(saved.validCount) || 0),
        keep_code: Math.max(0, Number(saved.validCount) || 0),
        issue_new: 0,
        update_profile: 0,
        needs_reconcile: Math.max(0, Number(saved.needsReconcileCount) || 0)
      },
      errorRows: buildSanitizedErrorRows(saved.errorRows),
      syncedBy: sanitizeOpsText(saved.syncedBy || '', 120),
      colFPolicyNote: COL_F_DEFERRED_POLICY_NOTE,
      writeBackToSheet: false
    };
  }

  if (stagingData && Array.isArray(stagingData.rows) && stagingData.rows.length > 0) {
    const preview = classifyStaffImportRows(stagingData.rows, existingProfiles, {
      strictRequireStaffId: true,
      baseRowNumber: 4
    });
    return {
      status: 'pending_sync',
      dataEnv,
      sourceWorkbookId: sanitizeOpsText(stagingData.workbookId || '', 96),
      lastSyncAt: '',
      lastGoodSyncAt: '',
      lastStagedAt,
      zeroWipeTriggered: false,
      zeroWipeReason: '',
      totalSourceRows: stagingData.rows.length,
      validCount: preview.buckets.keep_code.length + preview.buckets.update_profile.length,
      needsReconcileCount: preview.buckets.needs_reconcile.length,
      counts: preview.counts,
      errorRows: buildSanitizedErrorRows(preview.errorRows),
      syncedBy: '',
      colFPolicyNote: COL_F_DEFERRED_POLICY_NOTE,
      writeBackToSheet: false
    };
  }

  return {
    status: 'not_synced',
    dataEnv,
    sourceWorkbookId: sanitizeOpsText(stagingData?.workbookId || '', 96),
    lastSyncAt: '',
    lastGoodSyncAt: '',
    lastStagedAt,
    zeroWipeTriggered: false,
    zeroWipeReason: '',
    totalSourceRows: 0,
    validCount: Array.isArray(existingProfiles) ? existingProfiles.length : 0,
    needsReconcileCount: 0,
    counts: {
      total: Array.isArray(existingProfiles) ? existingProfiles.length : 0,
      valid: Array.isArray(existingProfiles) ? existingProfiles.length : 0,
      keep_code: Array.isArray(existingProfiles) ? existingProfiles.length : 0,
      issue_new: 0,
      update_profile: 0,
      needs_reconcile: 0
    },
    errorRows: [],
    syncedBy: '',
    colFPolicyNote: COL_F_DEFERRED_POLICY_NOTE,
    writeBackToSheet: false
  };
}

async function handleList(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const regDocId = getLockRegistryDocId(dataEnv);
  const [profiles, lockDoc] = await Promise.all([
    loadEnvStaffDocs(env, saToken, dataEnv, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId, fetcher).catch(() => null)
  ]);
  const syncStatus = await loadStaffSyncStatus(env, saToken, dataEnv, profiles, fetcher);

  const lockRegistry = lockDoc?.data || { byEmail: {}, byUid: {} };
  const qFolded = foldVi(body?.q || '');
  const filterBranch = formatCanonicalBranchCode(body?.branchCode || body?.branch || '');
  const filterStatus = String(body?.status || '').trim().toLowerCase();
  const lockedOnly = body?.lockedOnly === true;

  const items = [];
  for (const prof of profiles) {
    const merged = mergeProfileWithLockRegistry(prof, lockRegistry);
    if (filterBranch && merged.branchCode !== filterBranch) continue;
    if (filterStatus && String(merged.status || 'active').toLowerCase() !== filterStatus) continue;
    if (lockedOnly && !merged.loginLocked) continue;
    if (qFolded) {
      const hay = foldVi([
        merged.staffId,
        merged.fullName,
        merged.role,
        merged.branchCode,
        merged.branch,
        merged.referralCode,
        ...(merged.linkedEmails || [])
      ].join(' '));
      if (!hay.includes(qFolded)) continue;
    }
    items.push(sanitizeStaffProfileForActor(merged, actor));
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    total: items.length,
    canViewStaffSensitive: false,
    canSyncStaff: canActorManageStaffSync(actor),
    colFPolicyNote: COL_F_DEFERRED_POLICY_NOTE,
    syncStatus,
    items
  }, 200, corsHeaders);
}

async function handleSyncStatus(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const existingProfiles = await loadEnvStaffDocs(env, saToken, dataEnv, fetcher);
  const syncStatus = await loadStaffSyncStatus(env, saToken, dataEnv, existingProfiles, fetcher);
  return jsonResponse({
    ok: true,
    dataEnv,
    canSyncStaff: canActorManageStaffSync(actor),
    colFPolicyNote: COL_F_DEFERRED_POLICY_NOTE,
    syncStatus
  }, 200, corsHeaders);
}

async function handleSyncFromStagingNow(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorManageStaffSync(actor)) {
    return jsonResponse({
      ok: false,
      error: 'STAFF_SYNC_FORBIDDEN',
      message: 'Tài khoản chỉ đọc hoặc không có quyền đồng bộ danh sách nhân sự từ Sheet nguồn.'
    }, 403, corsHeaders);
  }

  const dataEnv = resolveTargetEnv(body, config);
  const statusDocId = getSyncStatusDocId(dataEnv);
  const nowIso = new Date().toISOString();

  const [existingProfiles, prevStatusDoc] = await Promise.all([
    loadEnvStaffDocs(env, saToken, dataEnv, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, statusDocId, fetcher).catch(() => null)
  ]);
  const prevStatus = prevStatusDoc?.data && typeof prevStatusDoc.data === 'object' ? prevStatusDoc.data : {};
  const preservedLastGoodSyncAt = sanitizeOpsText(prevStatus.lastGoodSyncAt || prevStatus.lastSyncAt || '', 64);

  const buildZeroWipeResponse = async ({ reason, message, totalSourceRows = 0, classified = null, workbookId = '', lastStagedAt = '', persistStatus = false }) => {
    const errorRows = classified ? buildSanitizedErrorRows(classified.errorRows) : buildSanitizedErrorRows(prevStatus.errorRows || []);
    const counts = classified ? classified.counts : {
      total: totalSourceRows,
      valid: existingProfiles.length,
      keep_code: existingProfiles.length,
      issue_new: 0,
      update_profile: 0,
      needs_reconcile: errorRows.length
    };
    const nextStatus = {
      docId: statusDocId,
      dataEnv,
      status: 'preserved_zero_wipe',
      sourceWorkbookId: sanitizeOpsText(workbookId || prevStatus.sourceWorkbookId || '', 96),
      lastSyncAt: nowIso,
      lastGoodSyncAt: preservedLastGoodSyncAt,
      lastStagedAt: sanitizeOpsText(lastStagedAt || prevStatus.lastStagedAt || '', 64),
      zeroWipeTriggered: true,
      zeroWipeReason: reason,
      totalSourceRows,
      validCount: classified
        ? (classified.buckets.keep_code.length + classified.buckets.update_profile.length)
        : existingProfiles.length,
      needsReconcileCount: errorRows.length,
      counts,
      errorRows,
      syncedBy: actor.email,
      colFPolicyNote: COL_F_DEFERRED_POLICY_NOTE,
      writeBackToSheet: false,
      updatedAt: nowIso
    };
    if (persistStatus) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, statusDocId, nextStatus);
        appendOpsAuditInTx(tx, {
          actor,
          action: 'sync_staff_staging_zero_wipe',
          entityType: 'staff_sync',
          entityId: statusDocId,
          dataEnv,
          detail: {
            reason,
            preservedExistingCount: existingProfiles.length,
            totalSourceRows,
            needsReconcileCount: errorRows.length
          }
        });
      }, { fetcher }).catch(() => null);
    }
    return jsonResponse({
      ok: true,
      applied: false,
      zeroWipeTriggered: true,
      zeroWipeReason: reason,
      preservedExistingCount: existingProfiles.length,
      writeBackToSheet: false,
      dataEnv,
      message,
      counts,
      committed: { keep_code: [], issue_new: [], update_profile: [] },
      skippedNeedsReconcileCount: errorRows.length,
      errorRows,
      syncStatus: nextStatus
    }, 200, corsHeaders);
  };

  let stagingDoc = null;
  try {
    stagingDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, STAFF_STAGING_DOC_ID, fetcher);
  } catch {
    return await buildZeroWipeResponse({
      reason: 'STAGING_READ_FAILED',
      message: 'Không thể đọc dữ liệu nguồn Sheet (staging) — đã giữ nguyên bản tốt gần nhất (Zero-Wipe), không xóa/khóa hồ sơ và không ghi ngược lên Sheet.',
      persistStatus: false
    });
  }

  if (!stagingDoc?.data || typeof stagingDoc.data !== 'object') {
    return await buildZeroWipeResponse({
      reason: 'STAGING_NOT_FOUND',
      message: 'Chưa có dữ liệu nguồn từ Google Sheet — đã giữ nguyên bản tốt gần nhất (Zero-Wipe).',
      persistStatus: false
    });
  }

  const stagingRows = Array.isArray(stagingDoc.data.rows) ? stagingDoc.data.rows : [];
  const workbookId = sanitizeOpsText(stagingDoc.data.workbookId || '', 96);
  const lastStagedAt = sanitizeOpsText(stagingDoc.data.stagedAt || stagingDoc.data.updatedAt || '', 64);

  if (stagingRows.length === 0) {
    return await buildZeroWipeResponse({
      reason: 'STAGING_EMPTY_ZERO_WIPE',
      message: 'Dữ liệu nguồn Sheet đang rỗng bất thường — đã kích hoạt Zero-Wipe giữ nguyên bản tốt gần nhất, không xóa hay khóa hồ sơ.',
      totalSourceRows: 0,
      workbookId,
      lastStagedAt,
      persistStatus: true
    });
  }

  if (stagingRows.length > STAFF_SYNC_MAX_ROWS) {
    return jsonResponse({
      ok: false,
      error: 'STAGING_ROW_LIMIT_EXCEEDED',
      message: `Vượt trần an toàn ${STAFF_SYNC_MAX_ROWS} dòng nhân sự mỗi đợt đồng bộ (nhận ${stagingRows.length} dòng).`,
      maxRows: STAFF_SYNC_MAX_ROWS,
      actualRows: stagingRows.length
    }, 413, corsHeaders);
  }

  const classified = classifyStaffImportRows(stagingRows, existingProfiles, {
    strictRequireStaffId: true,
    baseRowNumber: 4
  });

  const safeKeepNew = classified.buckets.keep_code.filter((r) => r.isNewWithPreservedCode);
  const safeUpdates = classified.buckets.update_profile;
  const skippedNeedsReconcile = classified.buckets.needs_reconcile;
  const validCount = classified.buckets.keep_code.length + classified.buckets.update_profile.length;

  // Zero-Wipe Guard 1: All incoming rows failed validation while valid profiles already exist
  if (validCount === 0 && existingProfiles.length > 0) {
    return await buildZeroWipeResponse({
      reason: 'STAGING_ALL_INVALID_ZERO_WIPE',
      message: 'Toàn bộ dòng từ Sheet nguồn đều đang lỗi (Cần đối soát) — đã giữ nguyên bản tốt gần nhất (Zero-Wipe) và xuất danh sách dòng lỗi để rà soát.',
      totalSourceRows: stagingRows.length,
      classified,
      workbookId,
      lastStagedAt,
      persistStatus: true
    });
  }

  // Zero-Wipe Guard 2: Abnormal >50% shrink vs existing staff directory
  const forceAllowShrink = body?.forceAllowShrink === true;
  if (existingProfiles.length >= 4 && validCount < existingProfiles.length * 0.5 && !forceAllowShrink) {
    return await buildZeroWipeResponse({
      reason: 'ABNORMAL_SHRINK_ZERO_WIPE',
      message: `Số hồ sơ hợp lệ giảm bất thường (${validCount}/${existingProfiles.length}) — đã giữ nguyên bản tốt gần nhất (Zero-Wipe), không tự khóa hay đổi lịch sử.`,
      totalSourceRows: stagingRows.length,
      classified,
      workbookId,
      lastStagedAt,
      persistStatus: true
    });
  }

  const existingMap = new Map(existingProfiles.map((p) => [p.staffId, p]));
  const committedIds = {
    keep_code: [],
    issue_new: [],
    update_profile: []
  };

  // Build write operations (STRICTLY zero PII, zero Column F, never deletes missing staff, never alters locks/permissions)
  const writeOps = [];
  let highestSeqSeen = 0;
  for (const ex of existingProfiles) {
    highestSeqSeen = Math.max(highestSeqSeen, parseStaffIdNum(ex.staffId));
  }

  for (const item of safeKeepNew) {
    const n = item.normalized;
    const sid = n.staffId;
    if (!isValidStaffId(sid)) continue;
    highestSeqSeen = Math.max(highestSeqSeen, parseStaffIdNum(sid));
    writeOps.push({
      kind: 'keep_code',
      staffId: sid,
      doc: {
        staffId: sid,
        dataEnv,
        fullName: n.fullName,
        role: n.role,
        staffRole: n.role,
        branch: n.branch || n.branchCode || '',
        office: n.branch || n.branchCode || '',
        branchCode: n.branchCode || '',
        email: n.email,
        linkedEmails: n.linkedEmails,
        linkedUids: [],
        referralCode: n.referralCode,
        status: n.status || 'active',
        emailVerified: true,
        isSharedMailbox: false,
        isPilotDummy: dataEnv === 'pilot' ? Boolean(n.isPilotDummy) : false,
        syncSource: 'sheet_staging_1way',
        createdAt: nowIso,
        createdBy: actor.email,
        updatedAt: nowIso,
        updatedBy: actor.email
      }
    });
  }

  for (const item of safeUpdates) {
    const n = item.normalized;
    const sid = n.staffId;
    if (!isValidStaffId(sid)) continue;
    const existing = existingMap.get(sid) || {};
    const mergedEmails = normalizeEmailArray(n.email, [...(existing.linkedEmails || []), n.email]);
    writeOps.push({
      kind: 'update_profile',
      staffId: sid,
      doc: {
        ...stripForbiddenStaffFields(existing),
        staffId: sid,
        dataEnv,
        fullName: n.fullName || existing.fullName || '',
        role: n.role || existing.role || 'sales',
        staffRole: n.role || existing.staffRole || existing.role || 'sales',
        branch: n.branch || existing.branch || '',
        office: n.branch || existing.office || existing.branch || '',
        branchCode: n.branchCode || existing.branchCode || '',
        email: n.email || existing.email || '',
        linkedEmails: mergedEmails,
        linkedUids: Array.isArray(existing.linkedUids) ? existing.linkedUids : [],
        referralCode: resolveReferralCode7(n.email || existing.email, existing.referralCode || n.referralCode || ''),
        status: n.status || existing.status || 'active',
        syncSource: 'sheet_staging_1way',
        updatedAt: nowIso,
        updatedBy: actor.email
      }
    });
  }

  for (let i = 0; i < writeOps.length; i += STAFF_SYNC_CHUNK_SIZE) {
    const chunk = writeOps.slice(i, i + STAFF_SYNC_CHUNK_SIZE);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const op of chunk) {
        tx.set(OPS_COLLECTIONS.STAFF_PROFILES, op.staffId, op.doc);
      }
    }, { fetcher });
    for (const op of chunk) {
      committedIds[op.kind].push(op.staffId);
    }
  }

  const sanitizedErrorRows = buildSanitizedErrorRows(classified.errorRows);
  const nextSyncStatus = {
    docId: statusDocId,
    dataEnv,
    status: 'synced',
    sourceWorkbookId: workbookId,
    lastSyncAt: nowIso,
    lastGoodSyncAt: nowIso,
    lastStagedAt,
    zeroWipeTriggered: false,
    zeroWipeReason: '',
    totalSourceRows: stagingRows.length,
    validCount,
    needsReconcileCount: skippedNeedsReconcile.length,
    counts: classified.counts,
    committedCounts: {
      keep_code: committedIds.keep_code.length,
      update_profile: committedIds.update_profile.length
    },
    errorRows: sanitizedErrorRows,
    syncedBy: actor.email,
    colFPolicyNote: COL_F_DEFERRED_POLICY_NOTE,
    writeBackToSheet: false,
    updatedAt: nowIso
  };

  await runFirestoreTransaction(env, saToken, async (tx) => {
    if (safeKeepNew.length > 0) {
      const counterId = 'global_NV';
      const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
      const snapMap = await tx.batchGet([counterName]);
      const counterData = snapMap.get(counterName)?.data || {};
      const nextSeq = Math.max(highestSeqSeen, Number(counterData.currentSeq) || 0);
      tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
        counterId,
        dataEnv: 'global',
        prefix: 'NV',
        startNumber: Math.max(1, Number(counterData.startNumber) || 1),
        currentSeq: nextSeq,
        isLockedByAccountant: Boolean(counterData.isLockedByAccountant),
        updatedAt: nowIso
      });
    }

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, statusDocId, nextSyncStatus);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'sync_staff_from_staging',
      entityType: 'staff_sync',
      entityId: statusDocId,
      dataEnv,
      detail: {
        sourceWorkbookId: workbookId,
        totalSourceRows: stagingRows.length,
        validCount,
        keepCodeCreatedCount: committedIds.keep_code.length,
        updateProfileCount: committedIds.update_profile.length,
        needsReconcileCount: skippedNeedsReconcile.length,
        writeBackToSheet: false
      }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    applied: true,
    zeroWipeTriggered: false,
    zeroWipeReason: '',
    writeBackToSheet: false,
    dataEnv,
    counts: classified.counts,
    committed: committedIds,
    skippedNeedsReconcileCount: skippedNeedsReconcile.length,
    errorRows: sanitizedErrorRows,
    syncStatus: nextSyncStatus
  }, 200, corsHeaders);
}

async function handleDetail(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const staffId = cleanOpsDocId(body?.staffId || '', 24).toUpperCase();
  if (!staffId) {
    return jsonResponse({ ok: false, error: 'STAFF_ID_REQUIRED' }, 400, corsHeaders);
  }
  const regDocId = getLockRegistryDocId(dataEnv);
  const [profDoc, lockDoc] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, staffId, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId, fetcher).catch(() => null)
  ]);
  if (!profDoc?.data) {
    return jsonResponse({ ok: false, error: 'STAFF_NOT_FOUND' }, 404, corsHeaders);
  }
  const recEnv = profDoc.data.dataEnv === 'live' ? 'live' : 'pilot';
  if (recEnv !== dataEnv) {
    return jsonResponse({ ok: false, error: 'STAFF_NOT_FOUND' }, 404, corsHeaders);
  }
  const merged = mergeProfileWithLockRegistry({ ...profDoc.data, staffId }, lockDoc?.data || {});
  return jsonResponse({
    ok: true,
    dataEnv,
    canViewStaffSensitive: false,
    colFPolicyNote: COL_F_DEFERRED_POLICY_NOTE,
    staff: sanitizeStaffProfileForActor(merged, actor)
  }, 200, corsHeaders);
}

async function handleUpsert(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (actor?.isPersonaReadOnly === true || actor?.readOnly === true) {
    return jsonResponse({ ok: false, error: 'OPS_READ_ONLY_PERSONA', message: 'Chế độ chỉ đọc không cho phép chỉnh sửa hồ sơ nhân sự.' }, 403, corsHeaders);
  }
  const dataEnv = resolveTargetEnv(body, config);
  const rawInput = stripForbiddenStaffFields(
    body?.profile && typeof body.profile === 'object' ? body.profile : (body || {})
  );
  const requestedStaffId = String(rawInput.staffId || '').trim().toUpperCase();
  const fullName = sanitizeOpsText(rawInput.fullName || rawInput.name || '', 120);
  if (!fullName) {
    return jsonResponse({ ok: false, error: 'FULL_NAME_REQUIRED', message: 'Vui long nhap ho ten nhan vien.' }, 400, corsHeaders);
  }

  const primaryEmailRaw = String(rawInput.email || '').trim().toLowerCase();
  const linkedEmails = normalizeEmailArray(primaryEmailRaw, rawInput.linkedEmails);
  const primaryEmail = linkedEmails[0] || '';
  if (!primaryEmail) {
    return jsonResponse({ ok: false, error: 'VALID_EMAIL_REQUIRED', message: 'Can toi thieu 1 email lam viec hop le.' }, 400, corsHeaders);
  }

  const linkedUids = normalizeUidArray(rawInput.linkedUids);
  const branchRaw = sanitizeOpsText(rawInput.branch || rawInput.office || '', 60);
  const branchCode = formatCanonicalBranchCode(rawInput.branchCode || branchRaw) || '';
  const role = sanitizeOpsText(rawInput.role || rawInput.staffRole || 'sales', 60).toLowerCase() || 'sales';
  const statusRaw = String(rawInput.status || 'active').trim().toLowerCase();
  const status = ['active', 'inactive', 'departed'].includes(statusRaw) ? statusRaw : 'active';
  const emailVerified = rawInput.emailVerified !== false;
  const isSharedMailbox = rawInput.isSharedMailbox === true || linkedEmails.some((e) => isGenericSharedMailboxEmail(e));
  const nowIso = new Date().toISOString();

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    let staffId = requestedStaffId;
    let existing = null;

    if (staffId) {
      if (!isValidStaffId(staffId)) {
        throw Object.assign(new Error('INVALID_STAFF_ID'), { status: 400, code: 'INVALID_STAFF_ID' });
      }
      const docName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, staffId);
      const snapMap = await tx.batchGet([docName]);
      const found = snapMap.get(docName);
      if (!found?.exists) {
        throw Object.assign(new Error('STAFF_NOT_FOUND'), { status: 404, code: 'STAFF_NOT_FOUND' });
      }
      existing = found.data || {};
      if ((existing.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) {
        throw Object.assign(new Error('STAFF_ENV_MISMATCH'), { status: 404, code: 'STAFF_NOT_FOUND' });
      }
      // Immutable staffId — NEVER changes on profile edit
      staffId = String(existing.staffId || staffId).toUpperCase();
    } else {
      staffId = await allocatePaddedCounterInTx(tx, env, dataEnv, 'NV', {
        minDigits: 3,
        defaultStart: 1,
        globalScope: true
      });
    }

    const isPilotDummy = dataEnv === 'pilot'
      ? (rawInput.isPilotDummy !== undefined
          ? Boolean(rawInput.isPilotDummy)
          : (existing ? Boolean(existing.isPilotDummy) : linkedEmails.every((e) => e.endsWith('@pilot.timestravel.test'))))
      : false;

    // STRICT Firewall: NEVER persist PII or Column F commission rule fields!
    const nextDoc = {
      ...(existing ? stripForbiddenStaffFields(existing) : {}),
      staffId,
      dataEnv,
      fullName,
      role,
      staffRole: role,
      branch: branchRaw || existing?.branch || '',
      office: branchRaw || existing?.office || existing?.branch || '',
      branchCode: branchCode || formatCanonicalBranchCode(existing?.branchCode || existing?.branch || '') || '',
      email: primaryEmail,
      linkedEmails,
      linkedUids: linkedUids.length ? linkedUids : (Array.isArray(existing?.linkedUids) ? existing.linkedUids : []),
      referralCode: resolveReferralCode7(primaryEmail, rawInput.referralCode || existing?.referralCode || ''),
      status,
      emailVerified,
      isSharedMailbox,
      isPilotDummy,
      createdAt: existing?.createdAt || nowIso,
      createdBy: existing?.createdBy || actor.email,
      updatedAt: nowIso,
      updatedBy: actor.email
    };

    tx.set(OPS_COLLECTIONS.STAFF_PROFILES, staffId, nextDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: existing ? 'update_staff_profile' : 'create_staff_profile',
      entityType: 'staff_profile',
      entityId: staffId,
      dataEnv,
      detail: {
        staffId,
        role,
        branchCode,
        status,
        linkedEmailsCount: linkedEmails.length,
        isPilotDummy
      }
    });

    return nextDoc;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv,
    staff: sanitizeStaffProfileForActor(saved, actor)
  }, 200, corsHeaders);
}

async function handlePreviewImport(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const inputRows = Array.isArray(body?.rows) ? body.rows : [];
  if (inputRows.length > STAFF_SYNC_MAX_ROWS) {
    return jsonResponse({
      ok: false,
      error: 'IMPORT_ROW_LIMIT_EXCEEDED',
      message: `Mỗi đợt nhập tối đa ${STAFF_SYNC_MAX_ROWS} dòng nhân sự.`,
      maxRows: STAFF_SYNC_MAX_ROWS,
      actualRows: inputRows.length
    }, 413, corsHeaders);
  }
  const strictRequireStaffId = body?.strictRequireStaffId === true;
  const existingProfiles = await loadEnvStaffDocs(env, saToken, dataEnv, fetcher);
  const result = classifyStaffImportRows(inputRows, existingProfiles, { strictRequireStaffId });

  const sanitizeRow = (row) => ({
    ...row,
    normalized: sanitizeStaffProfileForActor(row.normalized, actor)
  });

  const safeBuckets = {
    keep_code: result.buckets.keep_code.map(sanitizeRow),
    issue_new: result.buckets.issue_new.map(sanitizeRow),
    update_profile: result.buckets.update_profile.map(sanitizeRow),
    needs_reconcile: result.buckets.needs_reconcile.map(sanitizeRow)
  };

  return jsonResponse({
    ok: true,
    dataEnv,
    strictRequireStaffId,
    counts: result.counts,
    buckets: safeBuckets,
    errorRows: buildSanitizedErrorRows(result.errorRows),
    rows: result.rows.map(sanitizeRow)
  }, 200, corsHeaders);
}

async function handleCommitImport(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (actor?.isPersonaReadOnly === true || actor?.readOnly === true) {
    return jsonResponse({ ok: false, error: 'OPS_READ_ONLY_PERSONA', message: 'Chế độ chỉ đọc không cho phép áp dụng nhập nhân sự.' }, 403, corsHeaders);
  }
  const dataEnv = resolveTargetEnv(body, config);
  const inputRows = Array.isArray(body?.rows) ? body.rows : [];
  if (!inputRows.length) {
    return jsonResponse({ ok: false, error: 'EMPTY_IMPORT_ROWS' }, 400, corsHeaders);
  }
  if (inputRows.length > STAFF_SYNC_MAX_ROWS) {
    return jsonResponse({
      ok: false,
      error: 'IMPORT_ROW_LIMIT_EXCEEDED',
      message: `Mỗi đợt nhập tối đa ${STAFF_SYNC_MAX_ROWS} dòng nhân sự.`,
      maxRows: STAFF_SYNC_MAX_ROWS,
      actualRows: inputRows.length
    }, 413, corsHeaders);
  }

  const strictRequireStaffId = body?.strictRequireStaffId === true;
  const existingProfiles = await loadEnvStaffDocs(env, saToken, dataEnv, fetcher);
  const existingMap = new Map(existingProfiles.map((p) => [p.staffId, p]));
  const classified = classifyStaffImportRows(inputRows, existingProfiles, { strictRequireStaffId });

  const safeKeepNew = classified.buckets.keep_code.filter((r) => r.isNewWithPreservedCode);
  const safeIssueNew = strictRequireStaffId ? [] : classified.buckets.issue_new;
  const safeUpdates = classified.buckets.update_profile;
  const skippedNeedsReconcile = classified.buckets.needs_reconcile;

  const nowIso = new Date().toISOString();
  const committedIds = {
    keep_code: [],
    issue_new: [],
    update_profile: []
  };

  if (safeKeepNew.length > 0 || safeIssueNew.length > 0 || safeUpdates.length > 0) {
    const counterId = 'global_NV';
    const counterDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.COUNTERS, counterId, fetcher).catch(() => null);
    const counterData = counterDoc?.data || {};
    let maxSeq = Math.max(0, Number(counterData.currentSeq) || 0);
    for (const ex of existingProfiles) {
      maxSeq = Math.max(maxSeq, parseStaffIdNum(ex.staffId));
    }

    const writeOps = [];

    // 1. keep_code (new preserved HR codes only; existing unchanged keep_code rows remain untouched)
    for (const item of safeKeepNew) {
      const n = item.normalized;
      const sid = n.staffId;
      if (!isValidStaffId(sid)) continue;
      maxSeq = Math.max(maxSeq, parseStaffIdNum(sid));
      writeOps.push({
        kind: 'keep_code',
        staffId: sid,
        doc: {
          staffId: sid,
          dataEnv,
          fullName: n.fullName,
          role: n.role,
          staffRole: n.role,
          branch: n.branch || n.branchCode || '',
          office: n.branch || n.branchCode || '',
          branchCode: n.branchCode || '',
          email: n.email,
          linkedEmails: n.linkedEmails,
          linkedUids: [],
          referralCode: n.referralCode,
          status: n.status || 'active',
          emailVerified: true,
          isSharedMailbox: false,
          isPilotDummy: dataEnv === 'pilot' ? Boolean(n.isPilotDummy) : false,
          createdAt: nowIso,
          createdBy: actor.email,
          updatedAt: nowIso,
          updatedBy: actor.email
        }
      });
    }

    // 2. issue_new (ONLY when strictRequireStaffId !== true; allocate monotonic global NV001..NV999 -> NV1000)
    for (const item of safeIssueNew) {
      const n = item.normalized;
      maxSeq += 1;
      const sid = formatStaffInternalId(maxSeq);
      writeOps.push({
        kind: 'issue_new',
        staffId: sid,
        doc: {
          staffId: sid,
          dataEnv,
          fullName: n.fullName,
          role: n.role,
          staffRole: n.role,
          branch: n.branch || n.branchCode || '',
          office: n.branch || n.branchCode || '',
          branchCode: n.branchCode || '',
          email: n.email,
          linkedEmails: n.linkedEmails,
          linkedUids: [],
          referralCode: n.referralCode,
          status: n.status || 'active',
          emailVerified: true,
          isSharedMailbox: false,
          isPilotDummy: dataEnv === 'pilot' ? Boolean(n.isPilotDummy) : false,
          createdAt: nowIso,
          createdBy: actor.email,
          updatedAt: nowIso,
          updatedBy: actor.email
        }
      });
    }

    // 3. update_profile (safe metadata updates only; immutable staffId preserved, zero PII/Col F)
    for (const item of safeUpdates) {
      const n = item.normalized;
      const existing = existingMap.get(n.staffId) || {};
      const mergedEmails = normalizeEmailArray(n.email, [...(existing.linkedEmails || []), n.email]);
      writeOps.push({
        kind: 'update_profile',
        staffId: n.staffId,
        doc: {
          ...stripForbiddenStaffFields(existing),
          staffId: n.staffId,
          dataEnv,
          fullName: n.fullName || existing.fullName || '',
          role: n.role || existing.role || 'sales',
          staffRole: n.role || existing.staffRole || existing.role || 'sales',
          branch: n.branch || existing.branch || '',
          office: n.branch || existing.office || existing.branch || '',
          branchCode: n.branchCode || existing.branchCode || '',
          email: n.email || existing.email || '',
          linkedEmails: mergedEmails,
          referralCode: resolveReferralCode7(n.email || existing.email, existing.referralCode || n.referralCode || ''),
          status: n.status || existing.status || 'active',
          updatedAt: nowIso,
          updatedBy: actor.email
        }
      });
    }

    for (let i = 0; i < writeOps.length; i += STAFF_SYNC_CHUNK_SIZE) {
      const chunk = writeOps.slice(i, i + STAFF_SYNC_CHUNK_SIZE);
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const op of chunk) {
          tx.set(OPS_COLLECTIONS.STAFF_PROFILES, op.staffId, op.doc);
        }
      }, { fetcher });
      for (const op of chunk) {
        committedIds[op.kind].push(op.staffId);
      }
    }

    await runFirestoreTransaction(env, saToken, async (tx) => {
      if (safeKeepNew.length > 0 || safeIssueNew.length > 0) {
        const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
        const snapMap = await tx.batchGet([counterName]);
        const latestCounter = snapMap.get(counterName)?.data || counterData;
        const finalSeq = Math.max(maxSeq, Number(latestCounter.currentSeq) || 0);
        tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
          counterId,
          dataEnv: 'global',
          prefix: 'NV',
          startNumber: Math.max(1, Number(latestCounter.startNumber) || 1),
          currentSeq: finalSeq,
          isLockedByAccountant: Boolean(latestCounter.isLockedByAccountant),
          updatedAt: nowIso
        });
      }

      appendOpsAuditInTx(tx, {
        actor,
        action: 'commit_staff_import',
        entityType: 'staff_import',
        entityId: `${dataEnv}_${Date.now()}`,
        dataEnv,
        detail: {
          strictRequireStaffId,
          keepCodeCreatedCount: committedIds.keep_code.length,
          keepCodeUnchangedCount: classified.buckets.keep_code.length - safeKeepNew.length,
          issueNewCount: committedIds.issue_new.length,
          updateProfileCount: committedIds.update_profile.length,
          skippedNeedsReconcileCount: skippedNeedsReconcile.length
        }
      });
    }, { fetcher });
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    strictRequireStaffId,
    counts: classified.counts,
    committed: committedIds,
    skippedNeedsReconcileCount: skippedNeedsReconcile.length,
    errorRows: buildSanitizedErrorRows(classified.errorRows),
    needsReconcileRows: skippedNeedsReconcile.map((r) => ({
      ...r,
      normalized: sanitizeStaffProfileForActor(r.normalized, actor)
    }))
  }, 200, corsHeaders);
}

async function handleToggleLoginLock(env, saToken, actor, config, body, isLock, fetcher, corsHeaders) {
  if (actor?.isPersonaReadOnly === true || actor?.readOnly === true) {
    return jsonResponse({ ok: false, error: 'OPS_READ_ONLY_PERSONA', message: 'Chế độ chỉ đọc không cho phép khóa hoặc mở khóa đăng nhập.' }, 403, corsHeaders);
  }
  const dataEnv = resolveTargetEnv(body, config);
  const staffId = cleanOpsDocId(body?.staffId || '', 24).toUpperCase();
  if (!staffId) {
    return jsonResponse({ ok: false, error: 'STAFF_ID_REQUIRED' }, 400, corsHeaders);
  }

  const allProfiles = await loadEnvStaffDocs(env, saToken, dataEnv, fetcher);
  const profile = allProfiles.find((p) => p.staffId === staffId) || null;
  if (!profile) {
    return jsonResponse({ ok: false, error: 'STAFF_NOT_FOUND' }, 404, corsHeaders);
  }

  // 1. Block self-locking or locking Founder
  if (isProfileFounderOrSelf(profile, actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'CANNOT_LOCK_SELF_OR_FOUNDER',
        message: 'Khong duoc phep tu khoa chinh minh hoac khoa tai khoan Founder / SuperAdmin.'
      },
      403,
      corsHeaders
    );
  }

  // 2. HARD PILOT SAFETY GUARD: Pilot lock/unlock ONLY allowed on dummy profiles (isPilotDummy === true or @pilot.timestravel.test)
  //    Strictly scoped to ops_account_locks/{env}_registry — never touches live Google auth accounts!
  if (dataEnv === 'pilot' && !isProfilePilotDummySafe(profile)) {
    return jsonResponse(
      {
        ok: false,
        error: 'PILOT_DUMMY_ONLY_GUARD',
        message: 'Tren moi truong Pilot chi duoc khoa/mo khoa ho so gia lap (isPilotDummy: true hoac email @pilot.timestravel.test) de bao ve 100% tai khoan nhan su that.'
      },
      403,
      corsHeaders
    );
  }

  const linkedEmails = normalizeEmailArray(profile.email, profile.linkedEmails);
  const linkedUids = normalizeUidArray(profile.linkedUids);

  // 3. Shared Account Warning (409) — never silently lock shared mailbox or email owned by multiple NVxxx
  const sharedEmails = [];
  const conflictingStaffIds = new Set();
  for (const em of linkedEmails) {
    if (isGenericSharedMailboxEmail(em)) sharedEmails.push(em);
    for (const other of allProfiles) {
      if (other.staffId === staffId) continue;
      const otherEmails = normalizeEmailArray(other.email, other.linkedEmails);
      if (otherEmails.includes(em)) {
        sharedEmails.push(em);
        conflictingStaffIds.add(other.staffId);
      }
    }
  }
  if (profile.isSharedMailbox === true || sharedEmails.length > 0 || conflictingStaffIds.size > 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'SHARED_ACCOUNT_WARNING',
        message: 'Email nay la hop thu dung chung hoac dang gan cho nhieu ma NV. Vui long tach email ca nhan va ra soat thu cong truoc khi khoa.',
        sharedEmails: Array.from(new Set(sharedEmails)),
        conflictingStaffIds: Array.from(conflictingStaffIds)
      },
      409,
      corsHeaders
    );
  }

  const regDocId = getLockRegistryDocId(dataEnv);
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const reason = sanitizeOpsText(
    body?.reason || (isLock ? 'Quản trị khóa đăng nhập' : 'Quản trị mở khóa đăng nhập (yêu cầu đăng nhập lại)'),
    240
  );

  const lockEntry = isLock
    ? {
        locked: true,
        staffId,
        reason,
        lockedBy: actor.email,
        lockedAt: nowIso,
        minIatSec: nowSec
      }
    : {
        locked: false,
        staffId,
        reason,
        unlockedBy: actor.email,
        unlockedAt: nowIso,
        minIatSec: nowSec
      };

  const updatedProfile = await runFirestoreTransaction(env, saToken, async (tx) => {
    const regName = fsDocName(env, OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId);
    const profName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, staffId);
    const snapMap = await tx.batchGet([regName, profName]);

    const prevReg = snapMap.get(regName)?.data || {};
    const byEmail = { ...(prevReg.byEmail && typeof prevReg.byEmail === 'object' ? prevReg.byEmail : {}) };
    const byUid = { ...(prevReg.byUid && typeof prevReg.byUid === 'object' ? prevReg.byUid : {}) };

    for (const em of linkedEmails) {
      byEmail[em] = lockEntry;
    }
    for (const uid of linkedUids) {
      byUid[uid] = lockEntry;
    }

    tx.set(OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId, {
      registryId: regDocId,
      dataEnv,
      byEmail,
      byUid,
      updatedAt: nowIso,
      updatedBy: actor.email
    });

    const latestProf = snapMap.get(profName)?.data || profile;
    const nextProf = {
      ...stripForbiddenSourceLinks(latestProf),
      staffId,
      loginLocked: isLock,
      lockReason: reason,
      lockMinIatSec: nowSec,
      lockUpdatedAt: nowIso,
      lockUpdatedBy: actor.email,
      updatedAt: nowIso,
      updatedBy: actor.email
    };
    tx.set(OPS_COLLECTIONS.STAFF_PROFILES, staffId, nextProf);

    // Privacy-safe audit log — NEVER logs CCCD, salary, personalPhone, bankAccountNumber
    appendOpsAuditInTx(tx, {
      actor,
      action: isLock ? 'lock_login' : 'unlock_login',
      entityType: 'staff_profile',
      entityId: staffId,
      dataEnv,
      detail: {
        staffId,
        locked: isLock,
        reason,
        minIatSec: nowSec,
        affectedEmailsCount: linkedEmails.length,
        affectedUidsCount: linkedUids.length,
        isPilotDummy: Boolean(nextProf.isPilotDummy)
      }
    });

    return { nextProf, regOut: { byEmail, byUid } };
  }, { fetcher });

  // Immediately invalidate local Edge lock cache so 0ms/2s caches refresh cleanly
  invalidateAccountLockCache(dataEnv);

  const merged = mergeProfileWithLockRegistry(updatedProfile.nextProf, updatedProfile.regOut);
  return jsonResponse({
    ok: true,
    dataEnv,
    staffId,
    locked: isLock,
    minIatSec: nowSec,
    lockEntry,
    staff: sanitizeStaffProfileForActor(merged, actor)
  }, 200, corsHeaders);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    const errHeaders = auth.clearCookieHeader
      ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader }
      : corsHeaders;
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
  }

  if (!auth.actor?.canViewStaff) {
    return jsonResponse(
      {
        ok: false,
        error: 'OPS_STAFF_FORBIDDEN',
        message: 'Tai khoan cua ban khong co quyen truy cap muc Nhan vien noi bo (ops_staff_view).'
      },
      403,
      corsHeaders
    );
  }

  const action = String(body?.action || '').trim().toLowerCase();
  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if (action === 'list') {
      return await handleList(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'sync_status') {
      return await handleSyncStatus(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'sync_from_staging_now') {
      return await handleSyncFromStagingNow(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'detail') {
      return await handleDetail(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'upsert') {
      return await handleUpsert(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'preview_import') {
      return await handlePreviewImport(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'commit_import') {
      return await handleCommitImport(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'lock_login') {
      return await handleToggleLoginLock(env, auth.saToken, auth.actor, config, body, true, fetcher, corsHeaders);
    }
    if (action === 'unlock_login') {
      return await handleToggleLoginLock(env, auth.saToken, auth.actor, config, body, false, fetcher, corsHeaders);
    }
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
