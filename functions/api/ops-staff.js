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
  FOUNDER_PAIR_EMAILS,
  deriveStaffCodeFromEmail,
  generateUniqueStaffReferralCode,
  getCachedGoogleSaAccessToken,
  invalidateAccountLockCache,
  isAllowedOrigin,
  isAutoRevokeProtectedEmail,
  isValidStaffReferralCode,
  jsonResponse,
  normalizeStaffCodeInput,
  timingSafeEqualStr
} from '../_lib/edgeAuth.js';
import { revokeUidPushDevices } from '../_lib/fcmEdgePush.js';
import {
  FILE_CHUAN_CONTACT_TAB_GID,
  FILE_CHUAN_CONTACT_TAB_NAME,
  OPS_COLLECTIONS,
  OPS_BRANCH_LABELS,
  PHAN_QUYEN_66_COLUMNS,
  PHAN_QUYEN_75_CHILD_FLAGS,
  PHAN_QUYEN_75_COLUMNS,
  PHAN_QUYEN_75_COL_COUNT,
  PHAN_QUYEN_75_GROUP_COLS,
  PHAN_QUYEN_75_RANGE,
  PHAN_QUYEN_75_SPECIAL_FLAGS,
  PHAN_QUYEN_76_COLUMNS,
  PHAN_QUYEN_76_COL_COUNT,
  PHAN_QUYEN_76_RANGE,
  PHAN_QUYEN_78_COLUMNS,
  PHAN_QUYEN_78_COL_COUNT,
  PHAN_QUYEN_78_RANGE,
  PHAN_QUYEN_85_COLUMNS,
  PHAN_QUYEN_85_COL_COUNT,
  PHAN_QUYEN_85_RANGE,
  PHAN_QUYEN_90_COLUMNS,
  PHAN_QUYEN_90_COL_COUNT,
  PHAN_QUYEN_90_RANGE,
  PHAN_QUYEN_91_COLUMNS,
  PHAN_QUYEN_91_COL_COUNT,
  PHAN_QUYEN_91_RANGE,
  PHAN_QUYEN_ATTENDANCE_COLS_CA_CG,
  PHAN_QUYEN_PAYROLL_COLS_CH_CL,
  PHAN_QUYEN_CANCEL_REFUND_COL_CM,
  PHAN_QUYEN_CANONICAL_RBAC_SOURCE,
  PHAN_QUYEN_SCHEMA_VERSION_85,
  PHAN_QUYEN_SCHEMA_VERSION_90,
  PHAN_QUYEN_SCHEMA_VERSION_91,
  NV007_ATTENDANCE_PAYROLL_MIRROR_FIELDS,
  PHAN_QUYEN_ALL_DETAIL_FLAGS,
  PHAN_QUYEN_COL_COUNT,
  PHAN_QUYEN_DETAIL_FLAGS,
  PHAN_QUYEN_EXPLAIN_TAB_GID,
  PHAN_QUYEN_EXPLAIN_TAB_NAME,
  PHAN_QUYEN_EXTRA_FLAGS_BK_BN,
  PHAN_QUYEN_EXTRA_FLAGS_BO_BW,
  PHAN_QUYEN_GROUP_COLS,
  PHAN_QUYEN_LIVE_SYNC_DEFAULT_LOCKED,
  PHAN_QUYEN_RANGE,
  PHAN_QUYEN_TAB_GID,
  PHAN_QUYEN_TAB_NAME,
  PHAN_QUYEN_WORK_DIRECTORY_FIELDS,
  STAFF_ID_CANONICAL_RE,
  STAFF_IDENTITY_FAST_MAP_DOC_ID,
  buildCleanWorkDirectoryEntry,
  cleanOpsDocId,
  detectOfficeSectionHeader,
  formatCanonicalBranchCode,
  formatBranchDisplayLabel,
  formatPublicStaffTitle,
  formatStaffInternalId,
  isCanonicalStaffId,
  isCheckboxRbacSource,
  isTimesCompanyDomainEmail,
  normalizeAttendanceViewScope,
  normalizeAttendanceOfficeCode,
  normalizeAttendanceMarkOfficeCode,
  normalizeCostCenterOfficeCode,
  normalizeCanonicalStaffId,
  normalizePhanQuyenDataScope,
  resolveEffectivePhanQuyen75Permissions,
  resolveEffectivePhanQuyenPermissions,
  resolveItTechnicalCapability,
  resolveLiveSafetyGates,
  resolvePhanQuyen66HeaderMap,
  resolvePhanQuyen75HeaderMap,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  allocatePaddedCounterInTx,
  appendOpsAuditInTx,
  fsDocName,
  fsDrainCollection,
  fsGetDoc,
  fsPatchDoc,
  getSaToken,
  loadOpsSystemConfig,
  resolveOpsActor,
  runFirestoreTransaction
} from '../_lib/opsFirestore.js';
import {
  HISTORICAL_COMPOSITE_SPLIT_RULES,
  LOCKED_HISTORICAL_STAFF_IDS,
  detectCrossTabStatusConflictsForStaff,
  evaluateStaffIdentityForM03Kpi,
  isFounderApprovedCompositeActiveSplit,
  normalizeEmploymentStatusBucket,
  resolveHistorical2026StaffMapping
} from '../_lib/staffIdentityMapping.js';
import {
  VERIFIED_DIRECTORY_OVERRIDES_BY_NAME,
  isStaffActiveForPublicDirectory,
  isVerifiedBusinessContactEmail,
  normalizeDirectoryStaffList,
  normalizeSingleDirectoryContact
} from '../../src/utils/StaffDirectoryRules.js';

const STAFF_SHEET_ID_DEFAULT = '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0';
export const MA_GIOI_THIEU_TAB_GID = '2026123017';
export const MA_GIOI_THIEU_TAB_NAME = 'MÃ GIỚI THIỆU';
const MGT_ACTIVE_CODE_STATUS_TOKENS = new Set(['dang dung', 'bat', 'hoat dong', 'active']);
const SHEETS_READ_SCOPES = ['https://www.googleapis.com/auth/spreadsheets.readonly'];
const SHEETS_WRITE_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const PHAN_QUYEN_WEB_WRITEBACK_QUEUE_DOC_ID = 'phan_quyen_web_writeback_queue';
const PHAN_QUYEN_FORMULA_COLS = new Set(['B', 'C', 'D', 'V', 'AL']);
const PHAN_QUYEN_FOUNDER_PROTECTED_COLS = new Set(['BK', 'BL']);
export const PHAN_QUYEN_PROTECTED_NO_WRITE_COLS = new Set(['R', 'BK', 'BL']);
export const PHAN_QUYEN_WRITABLE_CHECKBOX_COLS = new Set([
  'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q',
  'S',
  'AM', 'AN', 'AO', 'AP', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AV', 'AW', 'AX', 'AY', 'AZ', 'BA', 'BB', 'BC', 'BD',
  'BM', 'BN', 'BO', 'BP', 'BQ', 'BR', 'BS', 'BT', 'BU', 'BV', 'BW', 'BX', 'BY', 'BZ'
]);
export const PHAN_QUYEN_85_90_WRITABLE_CHECKBOX_COLS = new Set([
  'CB', 'CD', 'CE', 'CF',
  'CH', 'CI', 'CJ', 'CK', 'CL',
  'CM'
]);
export const PHAN_QUYEN_91_WRITABLE_CHECKBOX_COLS = PHAN_QUYEN_85_90_WRITABLE_CHECKBOX_COLS;
export const PHAN_QUYEN_WRITABLE_DROPDOWN_COLS = new Set(['CA', 'CC', 'CG']);

export const CTV_11_PERM_TO_PHAN_QUYEN_MAP = Object.freeze([
  Object.freeze({ ctvKey: 'design_media', effKey: 'canEditVisualMedia', col: 'AT', groupCol: 'J' }),
  Object.freeze({ ctvKey: 'deals_stopsales', effKey: 'canManagePromoStopSales', col: 'AU', groupCol: 'K' }),
  Object.freeze({ ctvKey: 'inventory_flights', effKey: 'canManageRoomFundLandtour', col: 'AV', groupCol: 'L' }),
  Object.freeze({ ctvKey: 'write_content', effKey: 'canWriteEditTour', col: 'AW', groupCol: 'J' }),
  Object.freeze({ ctvKey: 'edit_hotel_sync', effKey: 'canEditPriceMapping', col: 'AX', groupCol: 'K' }),
  Object.freeze({ ctvKey: 'approve_ctv', effKey: 'canApproveCtvAssignSales', col: 'AY', groupCol: 'M' }),
  Object.freeze({ ctvKey: 'ai_email_connect', effKey: 'canUseBusinessAiGmail', col: 'AZ', groupCol: null }),
  Object.freeze({ ctvKey: 'manage_requests', effKey: 'canReceiveCtvRequestsCskh', col: 'BA', groupCol: 'M' }),
  // v6.11.92 (KT37.03A): BB (Lịch trực) decoupled from groupCol:'M'
  Object.freeze({ ctvKey: 'manage_sales_duty', effKey: 'canViewDutySchedule', col: 'BB', groupCol: null }),
  Object.freeze({ ctvKey: 'manage_ctv_vouchers', effKey: 'canViewCtvVoucherReport', col: 'BC', groupCol: 'M' }),
  Object.freeze({ ctvKey: 'manage_voucher_catalog', effKey: 'canManageCommitCatalog', col: 'BD', groupCol: 'L' })
]);
const NV024_SPLIT_RULE = HISTORICAL_COMPOSITE_SPLIT_RULES.NV024;

function normalizeFoldedStaffName(raw) {
  return foldVi(raw).replace(/[^a-z0-9]+/g, ' ').trim();
}

function isHistoricalDepartedNv024Row(row = {}) {
  if (!row || typeof row !== 'object') return false;
  const stableKey = sanitizeOpsText(row.stableKey ?? row.colAK ?? row.AK ?? '', 80).toUpperCase();
  const uid = sanitizeOpsText(row.webStaffUid ?? row.immutableStaffUid ?? row.staffUid ?? '', 80);
  const nameNorm = normalizeFoldedStaffName(row.fullName ?? row.staffName ?? row.name ?? '');
  const sid = extractCanonicalStaffIdStrict(row.staffId ?? row.maNV ?? row.maNv ?? row.ma_nv ?? row.code ?? '');
  if (stableKey === NV024_SPLIT_RULE.historicalStableKey) return true;
  if (uid && uid === NV024_SPLIT_RULE.historicalWebStaffUid) return true;
  if (nameNorm && nameNorm === NV024_SPLIT_RULE.historicalDepartedNameNorm) return true;
  if (sid === 'NV024' && (row.readOnlyHistory === true || row.isHistoricalDeparted === true)) return true;
  return false;
}

function isApprovedActiveNv024Row(row = {}) {
  if (!row || typeof row !== 'object') return false;
  if (isHistoricalDepartedNv024Row(row)) return false;
  if (isFounderApprovedCompositeActiveSplit(row)) return true;
  const sid = extractCanonicalStaffIdStrict(row.staffId ?? row.maNV ?? row.maNv ?? row.ma_nv ?? row.code ?? '');
  if (sid !== 'NV024') return false;
  const nameNorm = normalizeFoldedStaffName(row.fullName ?? row.staffName ?? row.name ?? '');
  return nameNorm === NV024_SPLIT_RULE.approvedActiveNameNorm || nameNorm === 'thu hien';
}

function isUnauthorizedLockedHistoricalReassign(row = {}) {
  if (!row || typeof row !== 'object') return false;
  const sid = extractCanonicalStaffIdStrict(row.staffId ?? row.maNV ?? row.maNv ?? row.ma_nv ?? row.code ?? '');
  const stableKey = sanitizeOpsText(row.stableKey ?? row.colAK ?? row.AK ?? '', 80).toUpperCase();
  if (isHistoricalDepartedNv024Row(row) || stableKey === NV024_SPLIT_RULE.historicalStableKey) {
    const rawStatus = String(row.status ?? row.trangThai ?? row.employmentStatus ?? '').trim();
    const foldedStatus = foldVi(rawStatus);
    const wantsActive = Boolean(rawStatus && ACTIVE_STATUS_TOKENS.has(foldedStatus));
    return row.allowReassign === true || row.reassignToNewStaff === true || wantsActive;
  }
  if (!sid || !LOCKED_HISTORICAL_STAFF_IDS.includes(sid)) return false;
  return !isApprovedActiveNv024Row(row);
}

/**
 * Parses a vertical office-grouped Staff sheet (e.g. tab "NHÂN SỰ") where pink header rows start with "VP..."
 * (VP PHÚ THỌ, VP ĐÀ NẴNG, VP HÀ NỘI, VP HỒ CHÍ MINH...) and every staff row underneath belongs to that office.
 * Applies StaffDirectoryRules (v6.11.8 T28-M04 [4.1]-[4.3]) and strictly isolates NV024 active (Nguyễn Thị Thu Hiền)
 * from immutable historical departed record HIST:NV024:29 (Lê Thị Bích Mai).
 */
export function parseStaffSheetWithOfficeSections(rows = []) {
  const list = Array.isArray(rows) ? rows : [];
  let currentOffice = null;
  let colIdx = {
    stt: 0,
    staffId: -1,
    name: 1,
    branchCol: -1,
    title: 2,
    phone: 3,
    companyEmail: 5,
    gmail: 6,
    address: 8,
    status: -1,
    stableKey: -1
  };
  const parsed = [];

  for (let i = 0; i < list.length; i += 1) {
    const row = Array.isArray(list[i]) ? list[i] : [];
    if (!row.length) continue;

    // Detect header row dynamically (STT | HỌ VÀ TÊN | CHỨC VỤ | SĐT | ...)
    const foldedCells = row.map((c) => foldVi(String(c ?? '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim()));
    if (foldedCells.some((c) => /ho\s*va\s*ten|ho\s*ten/.test(c)) && foldedCells.some((c) => /chuc\s*vu|sdt|email/.test(c))) {
      const findH = (re, fb) => {
        const idx = foldedCells.findIndex((c) => re.test(c));
        return idx >= 0 ? idx : fb;
      };
      colIdx = {
        stt: findH(/^stt$|^ma\s*nv$/, 0),
        staffId: foldedCells.findIndex((c) => /^ma\s*nv$|^staff\s*id$|^ma\s*nhan\s*vien$/.test(c)),
        name: findH(/ho\s*va\s*ten|ho\s*ten/, 1),
        branchCol: foldedCells.findIndex((c) => /^van\s*phong$|^chi\s*nhanh$|^khu\s*vuc$/.test(c)),
        title: findH(/chuc\s*vu|vi\s*tri/, 2),
        phone: findH(/^sdt$|so\s*dien\s*thoai/, 3),
        companyEmail: findH(/email\s*cong\s*ty|work\s*email/, 5),
        gmail: findH(/^gmail$|email\s*ca\s*nhan|email\s*ho\s*tro/, 6),
        address: findH(/dia\s*chi|address/, 8),
        status: foldedCells.findIndex((c) => /^trang\s*thai|^status$|tinh\s*trang/.test(c)),
        stableKey: foldedCells.findIndex((c) => /^khoa\s*on\s*dinh$|^stable\s*key$/.test(c))
      };
      continue;
    }

    const sec = detectOfficeSectionHeader(row);
    if (sec) {
      currentOffice = sec;
      continue;
    }

    const rawName = sanitizeOpsText(row[colIdx.name] ?? '', 120);
    if (!rawName || rawName.length < 2) continue;

    const rawStt = sanitizeOpsText(row[colIdx.stt] ?? '', 16);
    const rawStaffIdCell = colIdx.staffId >= 0 ? sanitizeOpsText(row[colIdx.staffId] ?? '', 32) : '';
    const explicitStaffId = extractCanonicalStaffIdStrict(rawStaffIdCell) || extractCanonicalStaffIdStrict(rawStt);
    const rawStableKey = colIdx.stableKey >= 0 ? sanitizeOpsText(row[colIdx.stableKey] ?? '', 80) : '';
    const rawTitle = sanitizeOpsText(row[colIdx.title] ?? '', 100);
    const rawPhone = sanitizeOpsText(row[colIdx.phone] ?? '', 40);
    const rawCompanyEmailCell = sanitizeOpsText(row[colIdx.companyEmail] ?? '', 160);
    const rawGmailCell = sanitizeOpsText(row[colIdx.gmail] ?? '', 160);
    const rawStatus = colIdx.status >= 0 ? sanitizeOpsText(row[colIdx.status] ?? '', 60) : '';

    const extractEmailTokens = (text) => Array.from(new Set(
      String(text || '')
        .split(/[\s,;\/|]+/)
        .map((x) => x.trim().toLowerCase())
        .filter((x) => x.includes('@') && x.includes('.'))
    ));
    const companyEmails = extractEmailTokens(rawCompanyEmailCell);
    const gmailEmails = extractEmailTokens(rawGmailCell);
    const allEmails = Array.from(new Set([...companyEmails, ...gmailEmails]));
    const verifiedFromCompany = companyEmails.find((e) => isVerifiedBusinessContactEmail(e)) || '';
    const verifiedFromGmail = gmailEmails.find((e) => isVerifiedBusinessContactEmail(e)) || '';
    const rawCompanyEmail = verifiedFromCompany || verifiedFromGmail || '';

    const explicitBranchRaw = (typeof colIdx.branchCol === 'number' && colIdx.branchCol >= 0)
      ? sanitizeOpsText(row[colIdx.branchCol] ?? '', 60)
      : '';
    const explicitBranchCode = explicitBranchRaw ? formatCanonicalBranchCode(explicitBranchRaw) : '';
    const branchCode = currentOffice?.branchCode || explicitBranchCode || '';
    const branchLabel = currentOffice?.branchLabel || (explicitBranchCode ? formatBranchDisplayLabel(explicitBranchCode) : '') || '';

    const foldedStatus = foldVi(rawStatus);
    let employmentStatus = 'active';
    if (foldedStatus && INACTIVE_STATUS_TOKENS.has(foldedStatus)) {
      employmentStatus = foldedStatus.includes('tam') ? 'paused' : 'departed';
    }

    const isHistNv024 = isHistoricalDepartedNv024Row({
      staffId: explicitStaffId,
      stableKey: rawStableKey,
      fullName: rawName,
      status: rawStatus
    });
    const isApprovedNv024 = !isHistNv024 && isApprovedActiveNv024Row({
      staffId: explicitStaffId || (rawStt === '24' ? 'NV024' : ''),
      stableKey: rawStableKey,
      fullName: rawName
    });

    const resolvedStaffId = isHistNv024
      ? 'NV024'
      : (isApprovedNv024 ? 'NV024' : explicitStaffId);
    const resolvedStableKey = isHistNv024
      ? NV024_SPLIT_RULE.historicalStableKey
      : (rawStableKey || (isApprovedNv024 ? 'NV024' : explicitStaffId));
    const resolvedWebStaffUid = isHistNv024
      ? NV024_SPLIT_RULE.historicalWebStaffUid
      : (isApprovedNv024 ? NV024_SPLIT_RULE.approvedActiveWebStaffUid : '');
    const readOnlyHistory = isHistNv024 || /^HIST:/i.test(resolvedStableKey);
    if (isHistNv024) {
      employmentStatus = 'departed';
    }

    const normContact = normalizeSingleDirectoryContact({
      staffId: resolvedStaffId,
      name: rawName,
      role: rawTitle,
      branch: branchLabel,
      branchCode,
      phone: rawPhone,
      zaloPhone: rawPhone,
      companyEmail: rawCompanyEmail,
      email: rawCompanyEmail,
      employmentStatus,
      status: rawStatus || employmentStatus,
      stableKey: resolvedStableKey,
      readOnlyHistory,
      isHistoricalDeparted: isHistNv024
    });

    const activeForPublicDirectory = isStaffActiveForPublicDirectory({
      ...normContact,
      employmentStatus,
      status: rawStatus || employmentStatus,
      stableKey: resolvedStableKey,
      readOnlyHistory,
      isHistoricalDeparted: isHistNv024
    });

    const effectiveBranchCode = branchCode || formatCanonicalBranchCode(normContact.branch || normContact.branchShort || '');
    const effectiveBranchLabel = branchLabel || normContact.branch || (effectiveBranchCode ? formatBranchDisplayLabel(effectiveBranchCode) : '');

    parsed.push({
      rowNumber: i + 1,
      stt: rawStt,
      staffId: normContact.staffId || resolvedStaffId || '',
      stableKey: resolvedStableKey || normContact.staffId || '',
      ...(resolvedWebStaffUid ? { webStaffUid: resolvedWebStaffUid } : {}),
      readOnlyHistory,
      isHistoricalDeparted: isHistNv024,
      allowAutoMerge: false,
      allowReassign: false,
      name: normContact.name,
      nameKey: normContact.nameKey,
      rawTitle,
      title: normContact.roleDisplay,
      role: normContact.roleDisplay,
      roleDisplay: normContact.roleDisplay,
      phone: normContact.phone,
      phoneRaw: normContact.phoneRaw,
      telHref: normContact.telHref,
      zaloPhone: normContact.zaloPhone,
      zaloUrl: normContact.zaloUrl,
      companyEmail: normContact.email,
      emails: allEmails,
      email: normContact.email,
      mailtoHref: normContact.mailtoHref,
      canCall: normContact.canCall,
      canZalo: normContact.canZalo,
      canEmail: normContact.canEmail,
      groupKey: normContact.groupKey,
      groupLabel: normContact.groupLabel,
      branchCode: effectiveBranchCode,
      branch: effectiveBranchLabel,
      branchShort: normContact.branchShort,
      officeHeader: currentOffice?.rawHeader || '',
      employmentStatus,
      hasExplicitStatus: Boolean(colIdx.status >= 0 && rawStatus),
      status: isHistNv024 ? 'ĐÃ NGHỈ' : (rawStatus || (employmentStatus === 'active' ? 'ĐANG LÀM' : 'ĐÃ NGHỈ')),
      activeForPublicDirectory
    });
  }

  return parsed;
}

/**
 * Pure builder for public CTV Directory payload (`portal_private/directory` & `portal_public/directory`).
 * Strictly filters ONLY active ("ĐANG LÀM") staff via StaffDirectoryRules, hides 100% ĐÃ NGHỈ / TẠM NGHỈ
 * (including Lê Thị Bích Mai, Chu Ngọc Quỳnh Linh, Đặng Thị Xuân, Đỗ Ngọc Sơn, Vũ Thị Linh),
 * enforces verified phone/email/role overrides ([4.1]-[4.3]) and removes all PII/Col F fields.
 */
export function buildPublicDirectoryPayload(rawStaffList = [], existingDirectory = {}, options = {}) {
  const ensureVerifiedActiveStaff = options?.ensureVerifiedActiveStaff !== false;
  const sourceList = Array.isArray(rawStaffList) ? rawStaffList : [];

  const prepared = sourceList
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const clean = stripForbiddenStaffFields(item);
      const rawContactEmail = sanitizeOpsText(
        clean.verifiedWorkEmail
          || (Object.prototype.hasOwnProperty.call(clean, 'companyEmail') ? clean.companyEmail : '')
          || (Object.prototype.hasOwnProperty.call(clean, 'workEmail') ? clean.workEmail : '')
          || (clean.fromPhanQuyen ? '' : (clean.email || '')),
        160
      );
      const verifiedEmail = isVerifiedBusinessContactEmail(rawContactEmail, {
        allowExplicitVerified: clean.workEmailVerified === true
      }) ? rawContactEmail.toLowerCase() : '';
      return {
        ...clean,
        name: clean.name || clean.fullName || clean.staffName || '',
        role: clean.fromPhanQuyen
          ? (clean.title || clean.role || clean.roleDisplay || '')
          : (clean.roleDisplay || clean.title || clean.role || clean.staffRole || ''),
        phone: clean.phone || clean.workPhone || clean.zaloPhone || '',
        zaloPhone: clean.zaloPhone || clean.workZalo || clean.phone || clean.workPhone || '',
        loginEmail: sanitizeOpsText(clean.loginEmail || clean.klvEmail || clean.ctvEmail || '', 160).toLowerCase(),
        workEmailVerified: Boolean(verifiedEmail && clean.workEmailVerified === true),
        verifiedWorkEmail: verifiedEmail,
        companyEmail: verifiedEmail,
        email: verifiedEmail
      };
    });

  const normalizedStaff = normalizeDirectoryStaffList(prepared, {
    includeInactive: false,
    ensureVerifiedActiveStaff
  });

  const staffOut = normalizedStaff.map((s) => ({
    staffId: s.staffId || '',
    name: s.name,
    role: s.roleDisplay,
    roleDisplay: s.roleDisplay,
    branch: s.branch,
    branchCode: formatCanonicalBranchCode(s.branchCode || s.branch || s.branchShort || ''),
    branchShort: s.branchShort,
    groupKey: s.groupKey,
    groupLabel: s.groupLabel,
    ...(s.fromPhanQuyen === true ? { fromPhanQuyen: true } : {}),
    ...(Number.isFinite(Number(s.sheetOrder)) && Number(s.sheetOrder) > 0 ? { sheetOrder: Number(s.sheetOrder) } : {}),
    phone: s.phone,
    phoneRaw: s.phoneRaw,
    telHref: s.telHref,
    zaloPhone: s.zaloPhone,
    zaloUrl: s.zaloUrl,
    email: s.email,
    workEmailVerified: Boolean(s.email),
    mailtoHref: s.mailtoHref,
    canCall: s.canCall,
    canZalo: s.canZalo,
    canEmail: s.canEmail,
    ...(s.facebook ? { facebook: sanitizeOpsText(s.facebook, 240) } : {})
  }));

  const base = existingDirectory && typeof existingDirectory === 'object'
    ? stripForbiddenStaffFields(existingDirectory)
    : {};
  return {
    ...base,
    staff: staffOut,
    activeStaffCount: staffOut.length,
    orderMode: staffOut.some((x) => x.fromPhanQuyen === true && Number.isFinite(Number(x.sheetOrder)) && Number(x.sheetOrder) > 0)
      ? 'phan_quyen_sheet_order'
      : 'grouped',
    normalizedBy: 'StaffDirectoryRules_v6.11.21'
  };
}

export {
  AUTO_REVOKE_PROTECTED_EMAILS,
  FOUNDER_PAIR_EMAILS,
  STAFF_ID_CANONICAL_RE,
  generateUniqueStaffReferralCode,
  isAutoRevokeProtectedEmail,
  isCanonicalStaffId,
  isValidStaffReferralCode,
  normalizeCanonicalStaffId
};

export const STAFF_STAGING_DOC_ID = 'staff_roster_staging';
export const STAFF_SYNC_MAX_ROWS = 1000;
export const STAFF_SYNC_CHUNK_SIZE = 160;
export const PHAN_QUYEN_RANGE_A_BL = 'A:BL';
export const PHAN_QUYEN_RANGE_A_BN = PHAN_QUYEN_RANGE;
export const PHAN_QUYEN_RANGE_A_BW = PHAN_QUYEN_75_RANGE;
export const PHAN_QUYEN_RANGE_A_BX = PHAN_QUYEN_76_RANGE;
export const PHAN_QUYEN_RANGE_A_BZ = PHAN_QUYEN_78_RANGE;
export const PHAN_QUYEN_RANGE_A_CG = PHAN_QUYEN_85_RANGE;
export const PHAN_QUYEN_RANGE_A_CL = PHAN_QUYEN_90_RANGE;
export const PHAN_QUYEN_RANGE_A_CM = PHAN_QUYEN_91_RANGE;
export const PHAN_QUYEN_MAX_COLS = 64;
export const PHAN_QUYEN_66_MAX_COLS = PHAN_QUYEN_COL_COUNT;
export const PHAN_QUYEN_75_MAX_COLS = PHAN_QUYEN_75_COL_COUNT;
export const PHAN_QUYEN_76_MAX_COLS = PHAN_QUYEN_76_COL_COUNT;
export const PHAN_QUYEN_78_MAX_COLS = PHAN_QUYEN_78_COL_COUNT;
export const PHAN_QUYEN_85_MAX_COLS = PHAN_QUYEN_85_COL_COUNT;
export const PHAN_QUYEN_90_MAX_COLS = PHAN_QUYEN_90_COL_COUNT;
export const PHAN_QUYEN_91_MAX_COLS = PHAN_QUYEN_91_COL_COUNT;
export {
  PHAN_QUYEN_78_RANGE,
  PHAN_QUYEN_78_COL_COUNT,
  PHAN_QUYEN_78_COLUMNS,
  PHAN_QUYEN_85_RANGE,
  PHAN_QUYEN_85_COL_COUNT,
  PHAN_QUYEN_85_COLUMNS,
  PHAN_QUYEN_90_RANGE,
  PHAN_QUYEN_90_COL_COUNT,
  PHAN_QUYEN_90_COLUMNS,
  PHAN_QUYEN_91_RANGE,
  PHAN_QUYEN_91_COL_COUNT,
  PHAN_QUYEN_91_COLUMNS,
  PHAN_QUYEN_ATTENDANCE_COLS_CA_CG,
  PHAN_QUYEN_PAYROLL_COLS_CH_CL,
  PHAN_QUYEN_CANCEL_REFUND_COL_CM,
  NV007_ATTENDANCE_PAYROLL_MIRROR_FIELDS,
  detectCrossTabStatusConflictsForStaff,
  evaluateStaffIdentityForM03Kpi,
  normalizeEmploymentStatusBucket,
  resolveHistorical2026StaffMapping
};
export const RBAC_LIVE_SYNC_LOCK_CODE = 'RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL';
export const STAFF_HQ_DEFAULT_IDS = Object.freeze(['NV001', 'NV002', 'NV005', 'NV006', 'NV007', 'NV009']);
export const FAST_MAP_CORE_STAFF_IDS = Object.freeze(['NV001', 'NV002', 'NV005', 'NV006', 'NV007']);
export const STAFF_VPPT_DEFAULT_IDS = Object.freeze(['NV003']);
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
  EMPTY_EMAIL: 'Thiếu email trong hồ sơ nhân viên (các cột email đều đang trống)',
  INVALID_EMAIL_FORMAT: 'Sai định dạng email (không đúng cấu trúc email hợp lệ)',
  MISSING_OR_INVALID_EMAIL: 'Thiếu hoặc sai định dạng email',
  UNVERIFIED_EMAIL: 'Email chưa được xác minh',
  SHARED_OR_HANDOVER_MAILBOX: 'Hộp thư dùng chung / bàn giao — khóa ghép tự động, giữ tách lịch sử đơn/KPI',
  EMAIL_COLLIDES_WITH_EXISTING_STAFF: 'Email đang thuộc hồ sơ NV khác — khóa ghép tự động, giữ tách lịch sử đơn/KPI',
  EMAIL_COLLIDES_WITH_OTHER_STAFF: 'Email trùng hoặc bàn giao từ mã NV khác — khóa ghép tự động, giữ tách lịch sử đơn/KPI',
  DUPLICATE_EMAIL_IN_BATCH: 'Trùng email giữa các dòng trong cùng đợt đồng bộ',
  HISTORICAL_CODE_REASSIGN_FORBIDDEN: 'Cấm tái gán hoặc ghi đè mã nhân sự lịch sử đã khóa cứng (giữ nguyên hồ sơ HIST:NV024:29 tách bạch khỏi NV024 Nguyễn Thị Thu Hiền)'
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
  const cleanOverride = sanitizeOpsText(explicitCode || '', 32).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (isValidStaffReferralCode(cleanOverride)) return cleanOverride;
  const lower = String(email || '').trim().toLowerCase();
  if (EXPLICIT_STAFF_REFERRAL_CODE7_BY_EMAIL[lower]) {
    return EXPLICIT_STAFF_REFERRAL_CODE7_BY_EMAIL[lower];
  }
  return deriveStaffCodeFromEmail(lower) || '';
}

function isPqRowInactiveForReferral(pqRow) {
  if (!pqRow || typeof pqRow !== 'object') return false;
  if (
    pqRow.isDeparted === true
    || pqRow.isPaused === true
    || pqRow.isFrozenHist === true
    || pqRow.departed === true
    || pqRow.paused === true
    || pqRow.readOnlyHistory === true
    || pqRow.isWorking === false
    || pqRow.active === false
  ) {
    return true;
  }
  const st = foldVi(pqRow.status || '');
  const emp = foldVi(pqRow.employmentStatus || '');
  if (st && (INACTIVE_STATUS_TOKENS.has(st) || st.includes('tam nghi') || st.includes('da nghi'))) return true;
  if (emp && (emp === 'departed' || emp === 'paused' || emp === 'inactive' || INACTIVE_STATUS_TOKENS.has(emp))) return true;
  return false;
}

/**
 * Pure parser for the single-source "MÃ GIỚI THIỆU" tab (gid=2026123017).
 * Header row is row 3 (index 2); data starts at row 4 (index 3+).
 * Columns: A=MÃ NV, B=HỌ TÊN, C=MÃ GIỚI THIỆU, D=VĂN PHÒNG, E=TRẠNG THÁI NV, F=TRẠNG THÁI MÃ, G=KIỂM TRA, H=GHI CHÚ.
 */
export function parseMaGioiThieuSheetValues(values = [], pqRows = []) {
  const list = Array.isArray(values) ? values : [];
  const pqByStaffId = new Map();
  if (Array.isArray(pqRows)) {
    for (const r of pqRows) {
      if (!r || typeof r !== 'object') continue;
      const sid = extractCanonicalStaffIdStrict(r.staffId || r.maNV || r.maNv || '');
      if (!sid) continue;
      // Prefer non-historical active row if NV024 split has both active and HIST rows
      const isHist = r.isFrozenHist === true || r.readOnlyHistory === true || /^HIST:/i.test(String(r.stableKey || ''));
      if (!pqByStaffId.has(sid) || !isHist) {
        pqByStaffId.set(sid, r);
      }
    }
  }

  let headerRowIdx = -1;
  let colIdx = {
    staffId: 0,
    fullName: 1,
    referralCode: 2,
    branch: 3,
    staffStatus: 4,
    codeStatus: 5,
    checkCol: 6,
    note: 7
  };

  const maxHeaderScan = Math.min(10, list.length);
  for (let i = 0; i < maxHeaderScan; i += 1) {
    const row = Array.isArray(list[i]) ? list[i] : [];
    if (!row.length) continue;
    const folded = row.map((c) => foldVi(String(c ?? '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim()));
    const idxSid = folded.findIndex((c) => /^ma\s*nv$|^ma\s*nhan\s*vien$|^staff\s*id$/.test(c));
    const idxCode = folded.findIndex((c) => /ma\s*gioi\s*thieu|referral\s*code/.test(c));
    if (idxSid >= 0 && idxCode >= 0) {
      headerRowIdx = i;
      const findH = (re, fb) => {
        const idx = folded.findIndex((c) => re.test(c));
        return idx >= 0 ? idx : fb;
      };
      colIdx = {
        staffId: idxSid,
        fullName: findH(/ho\s*ten|ho\s*va\s*ten|nhan\s*vien/, 1),
        referralCode: idxCode,
        branch: findH(/van\s*phong|chi\s*nhanh|branch/, 3),
        staffStatus: findH(/trang\s*thai\s*nv|trang\s*thai\s*nhan\s*vien/, 4),
        codeStatus: findH(/trang\s*thai\s*ma|tinh\s*trang\s*ma/, 5),
        checkCol: findH(/kiem\s*tra|check/, 6),
        note: findH(/ghi\s*chu|note/, 7)
      };
      break;
    }
  }

  let dataStartIdx = headerRowIdx >= 0 ? headerRowIdx + 1 : 3;
  if (headerRowIdx < 0) {
    for (let i = 0; i < Math.min(3, list.length); i += 1) {
      const r = Array.isArray(list[i]) ? list[i] : [];
      if (extractCanonicalStaffIdStrict(r[0] ?? '')) {
        dataStartIdx = i;
        break;
      }
    }
  }

  const rawEntries = [];
  const staffIdCounts = new Map();
  const codeCounts = new Map();

  for (let i = dataStartIdx; i < list.length; i += 1) {
    const row = Array.isArray(list[i]) ? list[i] : [];
    if (!row.length) continue;
    const rawSidCell = String(row[colIdx.staffId] ?? '').trim();
    const sid = extractCanonicalStaffIdStrict(rawSidCell);
    if (!sid) continue;

    const fullName = sanitizeOpsText(row[colIdx.fullName] ?? '', 120);
    const rawCode = normalizeStaffCodeInput(row[colIdx.referralCode] ?? '');
    const branch = sanitizeOpsText(row[colIdx.branch] ?? '', 80);
    const staffStatusRaw = sanitizeOpsText(row[colIdx.staffStatus] ?? '', 60);
    const codeStatusRaw = sanitizeOpsText(row[colIdx.codeStatus] ?? '', 60);
    const checkText = sanitizeOpsText(row[colIdx.checkCol] ?? '', 120);
    const note = sanitizeOpsText(row[colIdx.note] ?? '', 240);

    staffIdCounts.set(sid, (staffIdCounts.get(sid) || 0) + 1);
    if (rawCode && isValidStaffReferralCode(rawCode)) {
      codeCounts.set(rawCode, (codeCounts.get(rawCode) || 0) + 1);
    }

    rawEntries.push({
      rowNumber: i + 1,
      staffId: sid,
      fullName,
      rawCode,
      branch,
      staffStatusRaw,
      codeStatusRaw,
      checkText,
      note
    });
  }

  const rows = [];
  const byStaffId = new Map();
  const activeByStaffId = new Map();
  const activeByCode = new Map();
  const duplicateCodesSet = new Set();
  const duplicateStaffIdsSet = new Set();
  const invalidFormatRows = [];
  let activeCount = 0;
  let inactiveLockedCount = 0;

  for (const item of rawEntries) {
    const reasons = [];
    const isDupStaffId = (staffIdCounts.get(item.staffId) || 0) >= 2;
    if (isDupStaffId) {
      reasons.push('DUPLICATE_STAFF_ID');
      duplicateStaffIdsSet.add(item.staffId);
    }

    const pqRow = pqByStaffId.get(item.staffId) || null;
    const isColEWorking = foldVi(item.staffStatusRaw) === 'dang lam';
    const isPqInactive = isPqRowInactiveForReferral(pqRow);
    const isStaffWorking = isColEWorking && !isPqInactive;
    if (!isStaffWorking) {
      reasons.push('LOCKED_INACTIVE_STAFF');
    }

    const isCodeStatusEnabled = MGT_ACTIVE_CODE_STATUS_TOKENS.has(foldVi(item.codeStatusRaw));
    if (!isCodeStatusEnabled) {
      reasons.push('LOCKED_BY_STATUS');
    }

    if (item.rawCode) {
      if (!isValidStaffReferralCode(item.rawCode)) {
        reasons.push('INVALID_CODE_FORMAT');
        invalidFormatRows.push({ rowNumber: item.rowNumber, staffId: item.staffId, rawCode: item.rawCode });
      } else if ((codeCounts.get(item.rawCode) || 0) >= 2) {
        reasons.push('DUPLICATE_REFERRAL_CODE');
        duplicateCodesSet.add(item.rawCode);
      }
    } else if (isStaffWorking && isCodeStatusEnabled) {
      reasons.push('INVALID_CODE_FORMAT');
      invalidFormatRows.push({ rowNumber: item.rowNumber, staffId: item.staffId, rawCode: '' });
    }

    const isActive = reasons.length === 0 && Boolean(item.rawCode) && isValidStaffReferralCode(item.rawCode);
    const activeCode = isActive ? item.rawCode : '';
    const status = isActive ? 'ACTIVE' : (reasons[0] || 'LOCKED_BY_STATUS');

    const record = {
      rowNumber: item.rowNumber,
      staffId: item.staffId,
      fullName: item.fullName,
      rawCode: item.rawCode,
      activeCode,
      branch: item.branch,
      staffStatusRaw: item.staffStatusRaw,
      codeStatusRaw: item.codeStatusRaw,
      checkText: item.checkText,
      note: item.note,
      isActive,
      status,
      reasons,
      source: 'ma_gioi_thieu_tab'
    };

    rows.push(record);
    if (!byStaffId.has(item.staffId)) {
      byStaffId.set(item.staffId, record);
    }
    if (isActive) {
      activeCount += 1;
      activeByStaffId.set(item.staffId, record);
      activeByCode.set(activeCode, record);
    } else if (reasons.includes('LOCKED_INACTIVE_STAFF') || reasons.includes('LOCKED_BY_STATUS')) {
      inactiveLockedCount += 1;
    }
  }

  return {
    source: 'ma_gioi_thieu_tab',
    tabGid: MA_GIOI_THIEU_TAB_GID,
    tabName: MA_GIOI_THIEU_TAB_NAME,
    headerRowNumber: headerRowIdx >= 0 ? headerRowIdx + 1 : 3,
    rows,
    byStaffId,
    activeByStaffId,
    activeByCode,
    activeCount,
    inactiveLockedCount,
    duplicateCodes: Array.from(duplicateCodesSet),
    duplicateStaffIds: Array.from(duplicateStaffIdsSet),
    invalidFormatRows
  };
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

function resolveStaffEmailRawCandidate(r = {}) {
  if (!r || typeof r !== 'object') return '';
  // Priority: explicit email -> KLV email (W) -> loginEmail (D) -> CTV email (X) -> companyEmail (AC) -> workEmail -> supportEmail (AD) -> google/personal
  const candidates = [
    r.email,
    r.klvEmail,
    r.colW,
    r.W,
    r.loginEmail,
    r.emailDangNhap,
    r.ctvEmail,
    r.colX,
    r.X,
    r.companyEmail,
    r.colAC,
    r.AC,
    r.workEmail,
    r.emailCongViec,
    r.supportEmail,
    r.colAD,
    r.AD,
    r.googleEmail,
    r.personalEmail,
    r.emailCaNhan,
    r.emails
  ];
  for (const cand of candidates) {
    const s = String(cand ?? '').trim();
    if (s) return s;
  }
  return '';
}

function resolveDefaultBranchForStaffId(staffId, rawBranch = '') {
  const canon = formatCanonicalBranchCode(rawBranch);
  if (canon) return canon;
  const sid = String(staffId || '').trim().toUpperCase();
  if (STAFF_HQ_DEFAULT_IDS.includes(sid)) return 'HQ';
  if (STAFF_VPPT_DEFAULT_IDS.includes(sid)) return 'VPPT';
  return '';
}

function extractStaffIdFromCellOrLabel(rawVal = '') {
  const s = String(rawVal ?? '').trim();
  if (!s) return '';
  const strict = extractCanonicalStaffIdStrict(s);
  if (strict) return strict;
  const m = s.toUpperCase().match(/\b(NV\d{3,})\b/);
  return m ? m[1] : '';
}

function stripLeadingStaffIdFromLabel(rawVal = '') {
  return String(rawVal ?? '')
    .trim()
    .replace(/^NV\d{3,}\s*[-–—:|·]?\s*/i, '')
    .trim();
}

const TECHNICAL_STOP_LINE_RE = /^(?:bang\s*quy\s*uoc|quy\s*uoc|huong\s*dan|giai\s*thich|ghi\s*chu\s*ky\s*thuat|bang\s*ky\s*thuat|bang\s*ma|bang\s*mapping|thong\s*so\s*ky\s*thuat|phan\s*nhom\s*quyen|danh\s*muc\s*quyen|chu\s*thich|legend|technical|cau\s*hinh\s*he\s*thong|tham\s*so|bang\s*tong\s*hop|quy\s*tac\s*phan\s*quyen|mo\s*ta\s*cot|ten\s*cot|ma\s*nhom|bang\s*tra\s*cuu|luu\s*y\s*ky\s*thuat|phan\s*quyen\s*[•·\-–—|:]?\s*tai\s*khoan\s*va\s*quyen\s*day\s*du|tai\s*khoan\s*va\s*quyen\s*day\s*du)/i;

/**
 * Semantic stop detector for PHÂN QUYỀN (T29-M07):
 * Stops parsing before the technical/legend reference table (typically Row 35+) without hardcoding row index 35,
 * so newly hired staff added below Row 34 continue to parse cleanly while technical tables are skipped 100%.
 */
export function isPhanQuyenTechnicalStopRow(row = []) {
  if (!Array.isArray(row)) return false;
  const nonEmpty = [];
  for (let i = 0; i < Math.min(row.length, 38); i += 1) {
    const val = String(row[i] ?? '').trim();
    if (val) nonEmpty.push({ idx: i, val, folded: foldVi(val) });
  }
  if (!nonEmpty.length) return false;

  // Never stop on a row that carries a canonical Staff ID or HIST key
  const colBId = extractStaffIdFromCellOrLabel(row[1]);
  const colTId = extractStaffIdFromCellOrLabel(row[19]);
  const colAK = String(row[36] ?? '').trim().toUpperCase();
  if (colBId || colTId || /^HIST:/i.test(colAK)) return false;

  // Never stop on an office section header (VP HÀ NỘI / VP ĐÀ NẴNG / TRỤ SỞ...)
  if (detectOfficeSectionHeader(row)) return false;

  const leadingCells = nonEmpty.filter((c) => c.idx <= 5 || c.idx === 19 || c.idx === 20);
  if (leadingCells.some((c) => TECHNICAL_STOP_LINE_RE.test(c.folded))) {
    return true;
  }

  // Detect secondary technical sub-table header (e.g., "CỘT" + "Ý NGHĨA" / "MÔ TẢ")
  const hasColHeader = leadingCells.some((c) => /^(?:cot|ma\s*cot|ky\s*hieu|nhom\s*quyen|ten\s*quyen|ma\s*quyen)$/i.test(c.folded));
  const hasMeaningHeader = nonEmpty.some((c) => /^(?:y\s*nghia|mo\s*ta|ghi\s*chu|dien\s*giai|ap\s*dung|mapping)$/i.test(c.folded));
  if (hasColHeader && hasMeaningHeader) return true;

  return false;
}

/**
 * Dynamically locates the PHÂN QUYỀN header row (typically Row 4 -> index 3) using resolvePhanQuyen66HeaderMap.
 */
export function detectPhanQuyenHeaderRowIndex(values = []) {
  const list = Array.isArray(values) ? values : [];
  const limit = Math.min(list.length, 12);
  let bestIdx = -1;
  let bestScore = 0;
  const weightedKeys = new Set([
    'title', 'status', 'staffId', 'fullName', 'branch', 'klvEmail',
    'ctvEmail', 'layoutRole', 'orderScope', 'chotQuyen', 'companyEmail', 'stableKey'
  ]);
  for (let i = 0; i < limit; i += 1) {
    const row = Array.isArray(list[i]) ? list[i] : [];
    if (!row.length) continue;
    // Skip staff data rows sitting above header (e.g., Row 3 NV023 Đỗ Hải Anh)
    if (extractStaffIdFromCellOrLabel(row[1]) || extractStaffIdFromCellOrLabel(row[19])) continue;
    const hMap = resolvePhanQuyen66HeaderMap(row);
    const keys = Object.keys(hMap.byKey || {});
    let score = keys.length;
    for (const k of keys) {
      if (weightedKeys.has(k)) score += 1;
    }
    if (score > bestScore && keys.length >= 3) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function isSixtySixColHeaderLayout(headers = []) {
  if (!Array.isArray(headers) || !headers.length) return false;
  if (headers.length >= 65) return true;
  const hMap = resolvePhanQuyen66HeaderMap(headers);
  const bk = hMap.byKey || {};
  return Boolean(
    bk.klvEmail !== undefined
    || bk.ctvEmail !== undefined
    || bk.layoutRole !== undefined
    || bk.orderScope !== undefined
    || bk.companyEmail !== undefined
    || bk.canManageSupplierCreditOffset !== undefined
    || (bk.staffId !== undefined && bk.staffId >= 18)
  );
}

/**
 * Full 66-column (A:BN) PHÂN QUYỀN sheet parser (T29-M07 & T29-M04):
 *   - Dynamically detects Row 4 header row via resolvePhanQuyen66HeaderMap
 *   - Rescues valid staff rows sitting ABOVE header row (specifically Row 3 NV023 Đỗ Hải Anh,
 *     flagging needsEmailSupplement=true & autoCreateAccount=false when email is empty)
 *   - Semantically stops before technical reference tables (Row 35+) without hardcoding row index
 *   - Resolves W (EMAIL KLV), D (EMAIL ĐĂNG NHẬP), X (EMAIL CTV), AC (EMAIL CÔNG TY), AD (EMAIL HỖ TRỢ)
 *     fixing 0/0 & EMPTY_EMAIL for NV005/006/014/015/022
 *   - Preserves NV024 active (Nguyễn Thị Thu Hiền) 100% separate from HIST:NV024:29 (Lê Thị Bích Mai)
 *   - Normalizes TRỤ SỞ -> HQ (Trụ sở) and separates 3 layers (Y Layout / Z Order Scope / AL..BD + BK..BN Flags)
 */
export function parsePhanQuyen66SheetValues(values = [], opts = {}) {
  const list = Array.isArray(values) ? values : [];
  if (!list.length) {
    return {
      headerRowNumber: 0,
      headerRowIndex: -1,
      headerMap: { byKey: {}, byCol: {}, headerByCol: {}, columnCount: 0 },
      columns: PHAN_QUYEN_66_COLUMNS,
      rows: [],
      rescuedRows: [],
      semanticStoppedAtRow: null,
      ignoredTrailingRowsCount: 0
    };
  }

  let headerIdx = Number.isInteger(opts?.headerRowIndex) ? opts.headerRowIndex : detectPhanQuyenHeaderRowIndex(list);
  if (headerIdx < 0) {
    // Fallback to Row 4 (index 3) if sheet has >= 4 rows, else index 0
    headerIdx = list.length >= 4 ? 3 : 0;
  }
  const headerRow = Array.isArray(list[headerIdx]) ? list[headerIdx] : [];
  const headerMap = resolvePhanQuyen66HeaderMap(headerRow);
  const byKey = headerMap.byKey || {};

  const idxOf = (key, fallbackIdx) => (byKey[key] !== undefined ? byKey[key] : fallbackIdx);
  const idxDept = idxOf('department', 0);
  const idxStaffLabel = idxOf('staffLabelOrId', 1);
  const idxTitle = idxOf('title', 2);
  const idxLoginEmail = idxOf('loginEmail', 3);
  const idxStatus = idxOf('status', 4);
  const idxChotQuyen = idxOf('chotQuyen', 18);
  const idxStaffId = idxOf('staffId', 19);
  const idxFullName = idxOf('fullName', 20);
  const idxBranch = idxOf('branch', 21);
  const idxKlvEmail = idxOf('klvEmail', 22);
  const idxCtvEmail = idxOf('ctvEmail', 23);
  const idxLayoutRole = idxOf('layoutRole', 24);
  const idxOrderScope = idxOf('orderScope', 25);
  const idxCtvRole = idxOf('ctvRole', 26);
  const idxRefCode = idxOf('referralCode', 27);
  const idxCompanyEmail = idxOf('companyEmail', 28);
  const idxSupportEmail = idxOf('supportEmail', 29);
  const idxWorkPhone = idxOf('workPhone', 30);
  const idxWorkZalo = idxOf('workZalo', 31);
  const idxStableKey = idxOf('stableKey', 36);
  const idxPendingRole = idxOf('pendingRoleVerification', 56);

  const groupCols66 = ['F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R'];
  const detailColDefs = PHAN_QUYEN_ALL_DETAIL_FLAGS;

  const parseSingle66Row = (row, sheetRowNumber, { rescuedAboveHeader = false, sectionBranch = null } = {}) => {
    if (!Array.isArray(row) || !row.length) return null;
    const cell = (i) => (i >= 0 && i < row.length ? row[i] : '');
    const rawDept = sanitizeOpsText(cell(idxDept), 80);
    const rawStaffLabel = sanitizeOpsText(cell(idxStaffLabel), 120);
    const rawStaffIdCell = sanitizeOpsText(cell(idxStaffId), 40);
    const sid = extractStaffIdFromCellOrLabel(rawStaffIdCell) || extractStaffIdFromCellOrLabel(rawStaffLabel);
    const rawStableKey = sanitizeOpsText(cell(idxStableKey), 80);
    const rawFullName = sanitizeOpsText(cell(idxFullName), 120) || stripLeadingStaffIdFromLabel(rawStaffLabel);
    const rawTitle = sanitizeOpsText(cell(idxTitle), 120);
    const rawStatus = sanitizeOpsText(cell(idxStatus), 60);
    const rawBranch = sanitizeOpsText(cell(idxBranch), 60) || (sectionBranch?.branchLabel || '');

    if (!sid && !rawStableKey && !rawFullName) return null;

    const isHistNv024 = isHistoricalDepartedNv024Row({
      staffId: sid || rawStaffIdCell,
      stableKey: rawStableKey,
      fullName: rawFullName,
      status: rawStatus
    });
    const isApprovedNv024 = !isHistNv024 && isApprovedActiveNv024Row({
      staffId: sid || rawStaffIdCell,
      stableKey: rawStableKey,
      fullName: rawFullName
    });

    const resolvedStaffId = isHistNv024 ? 'NV024' : (isApprovedNv024 ? 'NV024' : (sid || rawStaffIdCell.toUpperCase()));
    const stableKey = isHistNv024
      ? NV024_SPLIT_RULE.historicalStableKey
      : (rawStableKey || (isApprovedNv024 ? 'NV024' : resolvedStaffId));
    const readOnlyHistory = isHistNv024 || /^HIST:/i.test(stableKey);
    const webStaffUid = isHistNv024
      ? NV024_SPLIT_RULE.historicalWebStaffUid
      : (isApprovedNv024 ? NV024_SPLIT_RULE.approvedActiveWebStaffUid : '');

    const branchCode = resolveDefaultBranchForStaffId(resolvedStaffId, rawBranch || sectionBranch?.branchCode || '');
    const branchLabel = branchCode ? (OPS_BRANCH_LABELS[branchCode] || formatBranchDisplayLabel(branchCode)) : rawBranch;

    const extractFirstEmail = (rawCell) => {
      const parsedCell = extractEmailsFromRawCell(rawCell);
      return parsedCell.tokens[0] || '';
    };
    const loginEmail = extractFirstEmail(cell(idxLoginEmail));
    const klvEmail = extractFirstEmail(cell(idxKlvEmail));
    const ctvEmail = extractFirstEmail(cell(idxCtvEmail));
    const companyEmail = extractFirstEmail(cell(idxCompanyEmail));
    const supportEmail = extractFirstEmail(cell(idxSupportEmail));

    // Account/login email resolution priority for ops staging (fixes EMPTY_EMAIL on NV005/006/014/015/022)
    const primaryEmail = (klvEmail || loginEmail || ctvEmail || companyEmail || supportEmail || '').trim().toLowerCase();
    const needsEmailSupplement = !readOnlyHistory && !primaryEmail;
    const autoCreateAccount = false;

    // Public directory business contact email: STRICTLY verified business email ONLY (never raw loginEmail/unverified Gmail)
    const verifiedWorkEmail = [companyEmail, supportEmail].find((e) => isVerifiedBusinessContactEmail(e)) || '';

    const layoutRole = sanitizeOpsText(cell(idxLayoutRole), 60);
    const orderScopeRaw = sanitizeOpsText(cell(idxOrderScope), 60);
    const dataScope = normalizePhanQuyenDataScope(orderScopeRaw);
    const ctvRole = sanitizeOpsText(cell(idxCtvRole), 60);
    const referralCode = sanitizeOpsText(cell(idxRefCode), 32);
    const workPhone = sanitizeOpsText(cell(idxWorkPhone), 40);
    const workZalo = sanitizeOpsText(cell(idxWorkZalo), 60);
    const approvedS = parseBoolStrict(cell(idxChotQuyen), false);
    const pendingRoleVerification = parseBoolStrict(cell(idxPendingRole), false);

    const groups = {};
    groupCols66.forEach((letter, gIdx) => {
      const colPos = 5 + gIdx;
      if (colPos < row.length && row[colPos] !== '' && row[colPos] !== undefined) {
        groups[letter] = row[colPos];
      }
    });

    const detailFlags = {};
    for (const def of detailColDefs) {
      const colDef = PHAN_QUYEN_66_COLUMNS.find((c) => c.col === def.col);
      const colPos = byKey[def.key] !== undefined ? byKey[def.key] : (colDef ? colDef.index : -1);
      if (colPos >= 0 && colPos < row.length && row[colPos] !== '' && row[colPos] !== undefined) {
        detailFlags[def.col] = row[colPos];
        detailFlags[def.key] = row[colPos];
      }
    }

    const permEval = resolveEffectivePhanQuyenPermissions({
      schemaVersion: 'phan_quyen_66col_a_bn',
      strictExplicitFlags: true,
      staffId: resolvedStaffId,
      stableKey,
      email: primaryEmail,
      klvEmail,
      status: isHistNv024 ? 'ĐÃ NGHỈ' : rawStatus,
      approvedR: approvedS,
      approvedS,
      layoutRole,
      orderScope: orderScopeRaw,
      dataScope,
      pendingRoleVerification,
      groups,
      detailFlags
    });

    const foldedStatus = foldVi(rawStatus);
    const isWorking = !readOnlyHistory && (
      foldedStatus.includes('dang lam') || foldedStatus === 'active' || permEval.isWorking
    );

    return stripForbiddenStaffFields({
      schemaVersion: 'phan_quyen_66col_a_bn',
      sourceTab: PHAN_QUYEN_TAB_NAME,
      fromPhanQuyen: true,
      rowNumber: sheetRowNumber,
      sheetRowNumber,
      rescuedAboveHeader,
      department: rawDept,
      staffId: resolvedStaffId,
      stableKey,
      AK: stableKey,
      ...(webStaffUid ? { webStaffUid } : {}),
      isHistoricalKey: readOnlyHistory,
      readOnlyHistory,
      isHistoricalDeparted: isHistNv024,
      allowAutoMerge: false,
      allowReassign: false,
      fullName: rawFullName,
      name: rawFullName,
      title: rawTitle,
      role: rawTitle || layoutRole || '',
      branch: branchLabel,
      branchCode,
      branchLabel,
      status: isHistNv024 ? 'ĐÃ NGHỈ' : (rawStatus || (isWorking ? 'ĐANG LÀM' : '')),
      employmentStatus: isHistNv024 ? 'departed' : (isWorking ? 'active' : (foldedStatus.includes('tam') ? 'paused' : 'departed')),
      isWorking,
      approvedR: approvedS,
      approvedS,
      chotQuyen: approvedS,
      email: primaryEmail,
      loginEmail,
      klvEmail,
      ctvEmail,
      companyEmail,
      supportEmail,
      verifiedWorkEmail,
      workEmail: verifiedWorkEmail,
      needsEmailSupplement,
      autoCreateAccount,
      layoutRole,
      orderScope: orderScopeRaw,
      dataScope: permEval.dataScope,
      ctvRole,
      referralCode,
      workPhone,
      workZalo,
      groups,
      detailFlags,
      extraFlags: permEval.extraFlags,
      effectivePermissions: permEval.effective,
      explicitFalseKeys: permEval.explicitFalseKeys,
      pendingRoleVerification: permEval.isPendingRole
    });
  };

  const rows = [];
  const rescuedRows = [];

  // 1. Rescue valid staff rows sitting ABOVE header row (e.g., Row 3 NV023 Đỗ Hải Anh)
  for (let rIdx = 0; rIdx < headerIdx; rIdx += 1) {
    const row = Array.isArray(list[rIdx]) ? list[rIdx] : [];
    if (!row.length) continue;
    const hasSid = Boolean(
      extractStaffIdFromCellOrLabel(row[idxStaffId])
      || extractStaffIdFromCellOrLabel(row[idxStaffLabel])
    );
    const hasNameFold = normalizeFoldedStaffName(row[idxFullName] || row[idxStaffLabel] || '');
    const isKnownRescuable = hasSid || hasNameFold === 'do hai anh';
    if (!isKnownRescuable) continue;
    const parsed = parseSingle66Row(row, rIdx + 1, { rescuedAboveHeader: true });
    if (parsed) {
      rescuedRows.push(parsed);
      rows.push(parsed);
    }
  }

  // 2. Parse body rows below header row with semantic stop before Row 35+ technical reference table
  let currentSectionBranch = null;
  let blankRun = 0;
  let semanticStoppedAtRow = null;
  let ignoredTrailingRowsCount = 0;

  for (let rIdx = headerIdx + 1; rIdx < list.length; rIdx += 1) {
    const row = Array.isArray(list[rIdx]) ? list[rIdx] : [];
    const hasAnyValue = row.some((c) => String(c ?? '').trim().length > 0);
    if (!hasAnyValue) {
      blankRun += 1;
      continue;
    }

    if (isPhanQuyenTechnicalStopRow(row)) {
      semanticStoppedAtRow = rIdx + 1;
      ignoredTrailingRowsCount = list.length - rIdx;
      break;
    }

    const secHdr = detectOfficeSectionHeader(row);
    if (secHdr) {
      currentSectionBranch = secHdr;
      blankRun = 0;
      continue;
    }

    const hasSidOrKey = Boolean(
      extractStaffIdFromCellOrLabel(row[idxStaffId])
      || extractStaffIdFromCellOrLabel(row[idxStaffLabel])
      || /^HIST:/i.test(String(row[idxStableKey] ?? '').trim())
    );
    if (blankRun >= 3 && !hasSidOrKey) {
      semanticStoppedAtRow = rIdx + 1;
      ignoredTrailingRowsCount = list.length - rIdx;
      break;
    }
    blankRun = 0;

    const parsed = parseSingle66Row(row, rIdx + 1, { rescuedAboveHeader: false, sectionBranch: currentSectionBranch });
    if (parsed) rows.push(parsed);
  }

  return {
    headerRowNumber: headerIdx + 1,
    headerRowIndex: headerIdx,
    headerMap,
    columns: PHAN_QUYEN_66_COLUMNS,
    rows,
    rescuedRows,
    semanticStoppedAtRow,
    ignoredTrailingRowsCount
  };
}

/**
 * Dynamic header-based 78-column (A:BZ) PHÂN QUYỀN parser (v6.11.46 — Thẻ 32 M07/M05):
 *   - Reads columns dynamically by Row 4 header names up to 78 cols A:BZ (incl. BY Tạo đề nghị chi & BZ Phân loại thu/chi)
 *   - Locks staff identity strictly on Column T (MÃ NV); NEVER mutates Column R (AI / Gmail)
 *   - Rescues valid staff rows above header row (Row 3 NV023 Đỗ Hải Anh — blocked from login until valid W email)
 *   - Semantically stops before technical reference tables (Row 35+)
 *   - Evaluates 100% of permissions 1:1 via resolveEffectivePhanQuyen75Permissions (NO legacy 11 hardcoded roles)
 *   - Preserves TẠM NGHỈ (AK=NV028, reopenable under exact old code) vs ĐÃ NGHỈ (AK=HIST:..., permanently frozen)
 *   - Detects cross-tab status conflicts (crossTabStatusConflict / reconcileErrors) dynamically with 0% hardcoded staff IDs
 */
export function parsePhanQuyen75SheetValues(values = [], opts = {}) {
  const list = Array.isArray(values) ? values : [];
  const prefer78 = opts?.prefer78 === true;
  const prefer85 = opts?.prefer85 === true;
  const prefer90 = opts?.prefer90 === true;
  const prefer91 = opts?.prefer91 === true;
  if (!list.length) {
    const emptySchema = prefer91
      ? PHAN_QUYEN_SCHEMA_VERSION_91
      : (prefer90
        ? PHAN_QUYEN_SCHEMA_VERSION_90
        : (prefer85 ? PHAN_QUYEN_SCHEMA_VERSION_85 : (prefer78 ? 'phan_quyen_78col_a_bz' : 'phan_quyen_75col_a_bw')));
    const emptyRange = prefer91
      ? PHAN_QUYEN_91_RANGE
      : (prefer90
        ? PHAN_QUYEN_90_RANGE
        : (prefer85 ? PHAN_QUYEN_85_RANGE : (prefer78 ? PHAN_QUYEN_78_RANGE : PHAN_QUYEN_76_RANGE)));
    const emptyCount = prefer91
      ? PHAN_QUYEN_91_COL_COUNT
      : (prefer90
        ? PHAN_QUYEN_90_COL_COUNT
        : (prefer85 ? PHAN_QUYEN_85_COL_COUNT : (prefer78 ? PHAN_QUYEN_78_COL_COUNT : PHAN_QUYEN_76_COL_COUNT)));
    const emptyCols = prefer91
      ? PHAN_QUYEN_91_COLUMNS
      : (prefer90
        ? PHAN_QUYEN_90_COLUMNS
        : (prefer85 ? PHAN_QUYEN_85_COLUMNS : (prefer78 ? PHAN_QUYEN_78_COLUMNS : PHAN_QUYEN_75_COLUMNS)));
    return {
      schemaVersion: emptySchema,
      range: emptyRange,
      expectedColCount: emptyCount,
      maxRange: PHAN_QUYEN_91_RANGE,
      maxColCount: PHAN_QUYEN_91_COL_COUNT,
      hasLiveCaCgHeaders: false,
      hasLiveChClHeaders: false,
      hasLiveCmHeader: false,
      actualColCount: 0,
      headerRowNumber: 0,
      headerRowIndex: -1,
      headerMap: { byKey: {}, byCol: {}, headerByCol: {}, columnCount: 0, actualColCount: 0, hasLiveCaCgHeaders: false, hasLiveChClHeaders: false, hasLiveCmHeader: false },
      columns: emptyCols,
      rows: [],
      rescuedRows: [],
      crossTabStatusConflicts: [],
      crossTabStatusConflictCount: 0,
      semanticStoppedAtRow: null,
      ignoredTrailingRowsCount: 0
    };
  }

  let headerIdx = Number.isInteger(opts?.headerRowIndex) ? opts.headerRowIndex : detectPhanQuyenHeaderRowIndex(list);
  if (headerIdx < 0) headerIdx = list.length >= 4 ? 3 : 0;

  const headerRow = Array.isArray(list[headerIdx]) ? list[headerIdx] : [];
  const rawHeaderMap = resolvePhanQuyen75HeaderMap(headerRow);
  const byKey = { ...(rawHeaderMap.byKey || {}) };
  const byCol = { ...(rawHeaderMap.byCol || {}) };
  const headerByCol = { ...(rawHeaderMap.headerByCol || {}) };

  // Secondary dynamic header discovery for minor Vietnamese header wording variants of BY/BZ, CA:CG, CH:CL & CM (NEVER touches Col R!)
  for (let i = 0; i < headerRow.length; i += 1) {
    const rawH = String(headerRow[i] ?? '').trim();
    if (!rawH) continue;
    const foldedH = foldVi(rawH).replace(/[^a-z0-9]+/g, ' ').trim();
    if (byKey.canCreateDisbursementProposal === undefined && /(?:tao\s*de\s*nghi\s*chi|^de\s*nghi\s*chi$)/.test(foldedH)) {
      byKey.canCreateDisbursementProposal = i;
      byCol.BY = i;
      headerByCol.BY = rawH;
    } else if (byKey.canClassifyCashflow === undefined && /(?:phan\s*loai\s*thu\s*chi|phan\s*loai\s*chi)/.test(foldedH)) {
      byKey.canClassifyCashflow = i;
      byCol.BZ = i;
      headerByCol.BZ = rawH;
    } else if (byKey.canCancelRefundOrder === undefined && /(?:huy\s*hoan\s*huy|duyet\s*huy\s*hoan\s*huy|hoan\s*huy\s*don)/.test(foldedH)) {
      byKey.canCancelRefundOrder = i;
      byCol.CM = i;
      headerByCol.CM = rawH;
    }
  }
  const hasLiveCaCgHeaders = Boolean(
    rawHeaderMap.hasLiveCaCgHeaders === true
    || PHAN_QUYEN_ATTENDANCE_COLS_CA_CG.filter((c) => Boolean(headerByCol[c.col])).length >= 4
  );
  const hasLiveChClHeaders = Boolean(
    rawHeaderMap.hasLiveChClHeaders === true
    || PHAN_QUYEN_PAYROLL_COLS_CH_CL.filter((c) => Boolean(headerByCol[c.col])).length >= 3
  );
  const hasLiveCmHeader = Boolean(
    rawHeaderMap.hasLiveCmHeader === true
    || Boolean(headerByCol.CM)
    || byKey.canCancelRefundOrder !== undefined
    || byCol.CM !== undefined
  );
  const headerMap = {
    byKey,
    byCol,
    headerByCol,
    columnCount: rawHeaderMap.columnCount || headerRow.length,
    actualColCount: rawHeaderMap.actualColCount || headerRow.length,
    hasLiveCaCgHeaders,
    hasLiveChClHeaders,
    hasLiveCmHeader
  };
  const idxOf = (key, col, fallbackIdx) => (
    byKey[key] !== undefined ? byKey[key] : (byCol[col] !== undefined ? byCol[col] : fallbackIdx)
  );

  const idxDept = idxOf('department', 'A', 0);
  const idxStaffLabel = idxOf('staffLabelOrId', 'B', 1);
  const idxTitle = idxOf('title', 'C', 2);
  const idxLoginEmail = idxOf('loginEmail', 'D', 3);
  const idxStatus = idxOf('status', 'E', 4);
  const idxStaffId = idxOf('staffId', 'T', 19);
  const idxFullName = idxOf('fullName', 'U', 20);
  const idxBranch = idxOf('branch', 'V', 21);
  const idxKlvEmail = idxOf('klvEmail', 'W', 22);
  const idxCtvEmail = idxOf('ctvEmail', 'X', 23);
  const idxLayoutRole = idxOf('layoutRole', 'Y', 24);
  const idxOrderScope = idxOf('orderScope', 'Z', 25);
  const idxCtvRole = idxOf('ctvRole', 'AA', 26);
  const idxRefCode = idxOf('referralCode', 'AB', 27);
  const idxCompanyEmail = idxOf('companyEmail', 'AC', 28);
  const idxSupportEmail = idxOf('supportEmail', 'AD', 29);
  const idxBasisStatus = idxOf('basisStatus', 'AH', 33);
  const idxReconcileErrors = idxOf('reconcileErrors', 'AI', 34);
  const idxSyncedWebAt = idxOf('syncedWebAt', 'AJ', 35);
  const idxStableKey = idxOf('stableKey', 'AK', 36);
  const idxBY = idxOf('canCreateDisbursementProposal', 'BY', -1);
  const idxBZ = idxOf('canClassifyCashflow', 'BZ', -1);
  let hasExplicit78Values = false;
  let hasExplicit85Values = false;
  let hasExplicit90Values = false;
  let hasExplicit91Values = false;

  const parseSingle75Row = (row, sheetRowNumber, { rescuedAboveHeader = false } = {}) => {
    if (!Array.isArray(row) || !row.length) return null;
    const cell = (i) => (i >= 0 && i < row.length ? row[i] : '');
    if (
      (idxBY >= 0 && idxBY < row.length && String(row[idxBY] ?? '').trim() !== '')
      || (idxBZ >= 0 && idxBZ < row.length && String(row[idxBZ] ?? '').trim() !== '')
    ) {
      hasExplicit78Values = true;
    }
    const rawDept = sanitizeOpsText(cell(idxDept), 80);
    const rawStaffLabel = sanitizeOpsText(cell(idxStaffLabel), 120);
    const rawStaffIdCell = sanitizeOpsText(cell(idxStaffId), 40);
    const sid = extractStaffIdFromCellOrLabel(rawStaffIdCell) || extractStaffIdFromCellOrLabel(rawStaffLabel);
    const rawStableKey = sanitizeOpsText(cell(idxStableKey), 80);
    const rawFullName = sanitizeOpsText(cell(idxFullName), 120) || stripLeadingStaffIdFromLabel(rawStaffLabel);
    const rawTitle = sanitizeOpsText(cell(idxTitle), 120);
    const rawStatus = sanitizeOpsText(cell(idxStatus), 60);
    const rawBranch = sanitizeOpsText(cell(idxBranch), 60);
    if (!sid && !rawStableKey && !rawFullName) return null;

    const resolvedStaffId = sid || rawStaffIdCell.toUpperCase();
    const stableKey = rawStableKey || resolvedStaffId;
    const branchCode = resolveDefaultBranchForStaffId(resolvedStaffId, rawBranch);
    const branchLabel = branchCode ? (OPS_BRANCH_LABELS[branchCode] || formatBranchDisplayLabel(branchCode)) : rawBranch;

    const extractFirstEmail = (rawCell) => extractEmailsFromRawCell(rawCell).tokens[0] || '';
    const loginEmail = extractFirstEmail(cell(idxLoginEmail));
    const klvEmail = extractFirstEmail(cell(idxKlvEmail));
    const ctvEmail = extractFirstEmail(cell(idxCtvEmail));
    const companyEmail = extractFirstEmail(cell(idxCompanyEmail));
    const supportEmail = extractFirstEmail(cell(idxSupportEmail));
    const verifiedWorkEmail = [companyEmail, supportEmail, klvEmail].find((e) => isBasicValidEmail(e)) || '';

    const groups = {};
    for (const g of PHAN_QUYEN_75_GROUP_COLS) {
      const colPos = idxOf(g.key, g.col, -1);
      if (colPos >= 0 && colPos < row.length) groups[g.col] = row[colPos];
    }
    const detailFlags = {};
    for (const d of PHAN_QUYEN_75_CHILD_FLAGS) {
      const colPos = idxOf(d.key, d.col, -1);
      if (colPos >= 0 && colPos < row.length) {
        detailFlags[d.col] = row[colPos];
        detailFlags[d.key] = row[colPos];
      }
    }
    const specialFlags = {};
    for (const s of PHAN_QUYEN_75_SPECIAL_FLAGS) {
      const colPos = idxOf(s.key, s.col, -1);
      if (colPos >= 0 && colPos < row.length) {
        specialFlags[s.col] = row[colPos];
        specialFlags[s.key] = row[colPos];
      }
    }
    const attendanceFlags = {};
    for (const a of PHAN_QUYEN_ATTENDANCE_COLS_CA_CG) {
      const colPos = idxOf(a.key, a.col, -1);
      if (colPos >= 0 && colPos < row.length) {
        attendanceFlags[a.col] = row[colPos];
        attendanceFlags[a.key] = row[colPos];
        if (String(row[colPos] ?? '').trim() !== '') hasExplicit85Values = true;
      }
    }
    const payrollFlags = {};
    for (const pr of PHAN_QUYEN_PAYROLL_COLS_CH_CL) {
      const colPos = idxOf(pr.key, pr.col, -1);
      if (colPos >= 0 && colPos < row.length) {
        payrollFlags[pr.col] = row[colPos];
        payrollFlags[pr.key] = row[colPos];
        if (pr.aliasKey) payrollFlags[pr.aliasKey] = row[colPos];
        if (String(row[colPos] ?? '').trim() !== '') hasExplicit90Values = true;
      }
    }
    const cancelRefundFlags = {};
    const colPosCm = idxOf('canCancelRefundOrder', 'CM', -1);
    if (colPosCm >= 0 && colPosCm < row.length) {
      cancelRefundFlags.CM = row[colPosCm];
      cancelRefundFlags.canCancelRefundOrder = row[colPosCm];
      if (String(row[colPosCm] ?? '').trim() !== '') hasExplicit91Values = true;
    }

    const perm75 = resolveEffectivePhanQuyen75Permissions({
      staffId: resolvedStaffId,
      stableKey,
      status: rawStatus,
      klvEmail,
      ctvEmail,
      layoutRole: sanitizeOpsText(cell(idxLayoutRole), 60),
      orderScope: sanitizeOpsText(cell(idxOrderScope), 80),
      groups,
      detailFlags,
      specialFlags,
      attendanceFlags,
      payrollFlags,
      cancelRefundFlags
    }, {
      hasLiveCaCgHeaders,
      hasLiveChClHeaders,
      hasLiveCmHeader
    });

    const costCenterOffice = normalizeCostCenterOfficeCode(branchCode);

    return stripForbiddenStaffFields({
      schemaVersion: perm75.rbacSchemaVersion || 'phan_quyen_75col_a_bw',
      rbacSchemaVersion: perm75.rbacSchemaVersion || 'phan_quyen_78col_a_bz',
      rbacColumnCount: perm75.rbacColumnCount || PHAN_QUYEN_78_COL_COUNT,
      hasLiveCaCgHeaders: perm75.hasLiveCaCgHeaders,
      hasLiveChClHeaders: perm75.hasLiveChClHeaders,
      hasLiveCmHeader: perm75.hasLiveCmHeader,
      ...(perm75.hasLiveCmHeader ? { canCancelRefundOrder: perm75.canCancelRefundOrder, col_CM: perm75.canCancelRefundOrder } : {}),
      sourceTab: PHAN_QUYEN_TAB_NAME,
      rowNumber: sheetRowNumber,
      sheetRowNumber,
      rescuedAboveHeader,
      department: rawDept,
      staffId: resolvedStaffId,
      stableKey,
      AK: stableKey,
      fullName: rawFullName,
      name: rawFullName,
      title: rawTitle,
      branch: branchLabel,
      branchCode,
      branchLabel,
      costCenterOffice,
      status: rawStatus,
      employmentStatus: perm75.employmentStatus,
      isWorking: perm75.isWorking,
      isPaused: perm75.isPaused,
      isDeparted: perm75.isDeparted,
      isFrozenHist: perm75.isFrozenHist,
      readOnlyHistory: perm75.isFrozenHist,
      canReopenSameStaffId: perm75.canReopenSameStaffId,
      hiddenFromDirectory: perm75.hiddenFromDirectory,
      email: klvEmail,
      loginEmail,
      klvEmail,
      ctvEmail,
      companyEmail,
      supportEmail,
      verifiedWorkEmail,
      workEmail: verifiedWorkEmail,
      needsEmailSupplement: !perm75.isFrozenHist && !perm75.hasValidKlvEmail,
      loginAllowed: perm75.loginAllowed,
      isLoginF: perm75.isLoginF,
      isApprovedS: perm75.isApprovedS,
      chotQuyen: perm75.isApprovedS === true,
      layoutRole: perm75.layoutRole,
      orderScope: perm75.orderScopeRaw,
      dataScope: perm75.dataScope,
      attendanceViewScope: perm75.attendanceViewScope,
      canMarkAttendance: perm75.canMarkAttendance,
      attendanceMarkOffice: perm75.attendanceMarkOffice,
      canReconcileAttendance: perm75.canReconcileAttendance,
      canCloseCompanyAttendance: perm75.canCloseCompanyAttendance,
      canAdjustAnnualLeave: perm75.canAdjustAnnualLeave,
      attendanceOffice: perm75.attendanceOffice,
      payrollRbacSource: perm75.payrollRbacSource,
      payrollPermissionSource: perm75.payrollRbacSource,
      canViewCompanyPayroll: perm75.canViewCompanyPayroll,
      canManagePayrollRules: perm75.canManagePayrollRules,
      canDraftPayroll: perm75.canDraftPayroll,
      canClosePayroll: perm75.canClosePayroll,
      canViewPersonalPayslip: perm75.canViewPersonalPayslip,
      canViewOwnPayslip: perm75.canViewPersonalPayslip,
      ctvRole: sanitizeOpsText(cell(idxCtvRole), 60),
      referralCode: sanitizeOpsText(cell(idxRefCode), 32),
      basisStatus: sanitizeOpsText(cell(idxBasisStatus), 160),
      reconcileErrors: sanitizeOpsText(cell(idxReconcileErrors), 400),
      syncedWebAt: sanitizeOpsText(cell(idxSyncedWebAt), 60),
      groups,
      detailFlags,
      specialFlags,
      attendanceFlags,
      payrollFlags,
      cancelRefundFlags,
      effectiveGroups: perm75.effectiveGroups,
      effectiveSpecials: perm75.effectiveSpecials,
      effectivePermissions: perm75.effective,
      groupChildConflicts: perm75.groupChildConflicts,
      isPendingVerification: perm75.isPendingVerification
    });
  };

  const rows = [];
  const rescuedRows = [];

  for (let rIdx = 0; rIdx < headerIdx; rIdx += 1) {
    const row = Array.isArray(list[rIdx]) ? list[rIdx] : [];
    if (!row.length) continue;
    const hasSid = Boolean(extractStaffIdFromCellOrLabel(row[idxStaffId]) || extractStaffIdFromCellOrLabel(row[idxStaffLabel]));
    if (!hasSid) continue;
    const parsed = parseSingle75Row(row, rIdx + 1, { rescuedAboveHeader: true });
    if (parsed) {
      rescuedRows.push(parsed);
      rows.push(parsed);
    }
  }

  let semanticStoppedAtRow = null;
  let ignoredTrailingRowsCount = 0;
  let blankRun = 0;
  for (let rIdx = headerIdx + 1; rIdx < list.length; rIdx += 1) {
    const row = Array.isArray(list[rIdx]) ? list[rIdx] : [];
    const isEmpty = !row.length || row.every((c) => !String(c ?? '').trim());
    if (isEmpty) {
      blankRun += 1;
      continue;
    }
    if (isPhanQuyenTechnicalStopRow(row)) {
      semanticStoppedAtRow = rIdx + 1;
      ignoredTrailingRowsCount = list.length - rIdx;
      break;
    }
    const hasSidOrKey = Boolean(
      extractStaffIdFromCellOrLabel(row[idxStaffId])
      || extractStaffIdFromCellOrLabel(row[idxStaffLabel])
      || /^HIST:/i.test(String(row[idxStableKey] ?? '').trim())
    );
    if (blankRun >= 3 && !hasSidOrKey) {
      semanticStoppedAtRow = rIdx + 1;
      ignoredTrailingRowsCount = list.length - rIdx;
      break;
    }
    blankRun = 0;
    const parsed = parseSingle75Row(row, rIdx + 1, { rescuedAboveHeader: false });
    if (parsed) rows.push(parsed);
  }

  const crossTabResult = detectCrossTabStatusConflictsForStaff(rows, {
    hrRows: opts?.hrRows || opts?.nhanSuRows || opts?.thongTinRows || [],
    commissionRows: opts?.commissionRows || opts?.commissionPolicies || [],
    identityMappings: opts?.identityMappings || [],
    periodYm: opts?.periodYm || ''
  });
  const finalRows = crossTabResult.enrichedRows;
  const rescuedBySheetRow = new Map(finalRows.map((r) => [r.sheetRowNumber, r]));
  const finalRescuedRows = rescuedRows.map((r) => rescuedBySheetRow.get(r.sheetRowNumber) || r);

  const is91Active = Boolean(prefer91 || hasLiveCmHeader || hasExplicit91Values);
  const is90Active = Boolean(!is91Active && (prefer90 || hasLiveChClHeaders || hasExplicit90Values));
  const is85Active = Boolean(!is91Active && !is90Active && (prefer85 || hasLiveCaCgHeaders || hasExplicit85Values));
  const is78Active = Boolean(!is91Active && !is90Active && !is85Active && (prefer78 || hasExplicit78Values));
  const activeSchemaVersion = is91Active
    ? PHAN_QUYEN_SCHEMA_VERSION_91
    : (is90Active
      ? PHAN_QUYEN_SCHEMA_VERSION_90
      : (is85Active ? PHAN_QUYEN_SCHEMA_VERSION_85 : (is78Active ? 'phan_quyen_78col_a_bz' : 'phan_quyen_75col_a_bw')));
  const activeRange = is91Active
    ? PHAN_QUYEN_91_RANGE
    : (is90Active
      ? PHAN_QUYEN_90_RANGE
      : (is85Active ? PHAN_QUYEN_85_RANGE : (is78Active ? PHAN_QUYEN_78_RANGE : PHAN_QUYEN_76_RANGE)));
  const activeColCount = is91Active
    ? PHAN_QUYEN_91_COL_COUNT
    : (is90Active
      ? PHAN_QUYEN_90_COL_COUNT
      : (is85Active ? PHAN_QUYEN_85_COL_COUNT : (is78Active ? PHAN_QUYEN_78_COL_COUNT : PHAN_QUYEN_76_COL_COUNT)));
  const activeColumns = is91Active
    ? PHAN_QUYEN_91_COLUMNS
    : (is90Active
      ? PHAN_QUYEN_90_COLUMNS
      : (is85Active ? PHAN_QUYEN_85_COLUMNS : (is78Active ? PHAN_QUYEN_78_COLUMNS : PHAN_QUYEN_76_COLUMNS)));
  const rowsWithSchema = finalRows.map((r) => ({
    ...r,
    schemaVersion: activeSchemaVersion,
    rbacSchemaVersion: is91Active
      ? PHAN_QUYEN_SCHEMA_VERSION_91
      : (is90Active
        ? PHAN_QUYEN_SCHEMA_VERSION_90
        : (is85Active ? PHAN_QUYEN_SCHEMA_VERSION_85 : 'phan_quyen_78col_a_bz')),
    rbacColumnCount: Math.max(PHAN_QUYEN_78_COL_COUNT, activeColCount)
  }));

  return {
    schemaVersion: activeSchemaVersion,
    range: activeRange,
    expectedColCount: activeColCount,
    maxRange: PHAN_QUYEN_91_RANGE,
    maxColCount: PHAN_QUYEN_91_COL_COUNT,
    hasLiveCaCgHeaders,
    hasLiveChClHeaders,
    hasLiveCmHeader,
    actualColCount: headerMap.actualColCount || headerRow.length,
    headerRowNumber: headerIdx + 1,
    headerRowIndex: headerIdx,
    headerMap,
    columns: activeColumns,
    rows: rowsWithSchema,
    rescuedRows: finalRescuedRows,
    crossTabStatusConflicts: crossTabResult.conflicts,
    crossTabStatusConflictCount: crossTabResult.conflictCount,
    semanticStoppedAtRow,
    ignoredTrailingRowsCount
  };
}

/**
 * Explicit 78-column (A:BZ) PHÂN QUYỀN parser entry point (Thẻ 32 M07) — auto-expands to A:CG (85) / A:CL (90) / A:CM (91) when present.
 */
export function parsePhanQuyen78SheetValues(values = [], opts = {}) {
  return parsePhanQuyen75SheetValues(values, { ...(opts || {}), prefer78: true });
}

export function parsePhanQuyen85SheetValues(values = [], opts = {}) {
  return parsePhanQuyen75SheetValues(values, { ...(opts || {}), prefer85: true });
}

export function parsePhanQuyen90SheetValues(values = [], opts = {}) {
  return parsePhanQuyen75SheetValues(values, { ...(opts || {}), prefer90: true });
}

export function parsePhanQuyen91SheetValues(values = [], opts = {}) {
  return parsePhanQuyen75SheetValues(values, { ...(opts || {}), prefer91: true });
}

/**
 * Dynamic header-based parser for PHÂN QUYỀN up to A:BN (66 columns) & legacy A:BL (64 columns) / A:BJ (62 columns).
 * Supports both array-of-arrays (with header row) and pre-parsed objects.
 * Strictly strips forbidden PII/Col F fields, preserves HIST:NV024:29 separate from active NV024,
 * resolves email W -> D -> X -> AC -> AD (accepting @gmail.com and @timestravel.vn), and maps HQ/VPPT/ONLINE cleanly.
 */
export function parsePhanQuyenRowsByHeaders(headers = [], rawRows = [], opts = {}) {
  const rowsIn = Array.isArray(rawRows) ? rawRows : [];
  const baseRowNumber = Number.isFinite(Number(opts?.baseRowNumber)) ? Math.max(1, Math.floor(Number(opts.baseRowNumber))) : 4;

  // Auto-route to 66-column A:BN parser when headers match 66-col layout (A:BN) and rows are arrays
  if (
    Array.isArray(headers)
    && headers.length > 0
    && isSixtySixColHeaderLayout(headers)
    && rowsIn.some((r) => Array.isArray(r))
  ) {
    const combined = [headers, ...rowsIn];
    const parsed66 = parsePhanQuyen66SheetValues(combined, { headerRowIndex: 0 });
    return parsed66.rows.map((r, i) => ({
      ...r,
      rowNumber: (Number(r.sheetRowNumber) - 2) + baseRowNumber >= 1
        ? (Number(r.sheetRowNumber) - 2) + baseRowNumber
        : (i + baseRowNumber)
    }));
  }

  const normHeaderList = (Array.isArray(headers) ? headers : []).slice(0, PHAN_QUYEN_66_MAX_COLS).map((h) => foldVi(String(h || '').trim()));

  const findColIdx = (matchers, fallbackIdx = -1) => {
    for (let i = 0; i < normHeaderList.length; i += 1) {
      const h = normHeaderList[i];
      if (!h) continue;
      if (matchers.some((m) => (m instanceof RegExp ? m.test(h) : h === m))) return i;
    }
    return fallbackIdx;
  };

  const hasHeaders = normHeaderList.some(Boolean);
  const idxStaffId = hasHeaders ? findColIdx([/^ma\s*nv$/, /^staff\s*id$/, /^ma\s*nhan\s*vien$/], 1) : 1;
  const idxFullName = hasHeaders ? findColIdx([/^ho\s*ten$/, /^ho\s*va\s*ten$/, /^full\s*name$/], 2) : 2;
  const idxBranch = hasHeaders ? findColIdx([/^van\s*phong$/, /^chi\s*nhanh$/, /^branch$/, /^office$/], 3) : 3;
  const idxStatus = hasHeaders ? findColIdx([/^trang\s*thai/, /^status$/], 4) : 4;
  const idxApprovedR = hasHeaders ? findColIdx([/^chot\s*quyen/, /^duyet\s*quyen/, /^approved/], 17) : 17;
  const idxTitle = hasHeaders ? findColIdx([/^chuc\s*vu$/, /^vi\s*tri$/, /^title$/, /^position$/], 18) : 18;
  const idxLoginEmail = hasHeaders ? findColIdx([/^email\s*dang\s*nhap/, /^login\s*email/], 19) : 19;
  const idxWorkEmail = hasHeaders ? findColIdx([/^email\s*cong\s*viec/, /^email\s*cong\s*ty/, /^work\s*email/], 20) : 20;
  const idxWorkPhone = hasHeaders ? findColIdx([/^sdt\s*cong\s*viec/, /^so\s*dien\s*thoai\s*cong\s*viec/, /^work\s*phone/], 21) : 21;
  const idxWorkZalo = hasHeaders ? findColIdx([/^zalo\s*cong\s*viec/, /^work\s*zalo/], 22) : 22;
  const idxRefCode = hasHeaders ? findColIdx([/^ma\s*gioi\s*thieu/, /^referral/], 23) : 23;
  const idxAltEmailAC = hasHeaders ? findColIdx([/^email\s*cong\s*ty/, /^ac$/], 28) : 28;
  const idxAltEmailAD = hasHeaders ? findColIdx([/^email\s*bo\s*sung/, /^email\s*ho\s*tro/, /^email\s*google/, /^email\s*phu/, /^ad$/], 29) : 29;
  const idxStableKey = hasHeaders ? findColIdx([/^khoa\s*on\s*dinh/, /^stable\s*key/, /^ak$/], 36) : 36;
  const idxPendingRole = hasHeaders ? findColIdx([/^cho\s*duyet\s*vai\s*tro/, /^pending\s*role/, /^be$/], 56) : 56;
  const idxColBK = hasHeaders ? findColIdx([/^bk$/, /^chu\s*ky/, /^email\s*signature/, /^ghi\s*chu\s*bk/, /^vat\s*hoa\s*don/], 62) : 62;
  const idxColBL = hasHeaders ? findColIdx([/^bl$/, /^mo\s*rong\s*bl/, /^ghi\s*chu\s*bl/, /^thanh\s*toan\s*unc/], 63) : 63;
  const idxColBM = hasHeaders ? findColIdx([/^bm$/, /^voucher\s*ncc/, /^quan\s*ly\s*voucher\s*ncc/], 64) : 64;
  const idxColBN = hasHeaders ? findColIdx([/^bn$/, /^can\s*tru\s*ncc/], 65) : 65;

  const groupLetters = ['F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q'];
  const detailLetters = ['AL', 'AM', 'AN', 'AO', 'AP', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AV', 'AW', 'AX', 'AY', 'AZ', 'BA', 'BB', 'BC', 'BD'];

  let currentSectionBranch = null;
  const out = [];

  for (let idx = 0; idx < rowsIn.length; idx += 1) {
    const row = rowsIn[idx];
    if (Array.isArray(row) && isPhanQuyenTechnicalStopRow(row)) {
      break;
    }
    const secHdr = detectOfficeSectionHeader(row);
    if (secHdr) {
      currentSectionBranch = secHdr;
      continue;
    }
    if (!Array.isArray(row)) {
      const cleanObj = stripForbiddenStaffFields(row && typeof row === 'object' ? row : {});
      const sid = normalizeCanonicalStaffId(cleanObj.staffId ?? cleanObj.maNv ?? cleanObj.maNV ?? '');
      const explicitBranch = cleanObj.sectionHeaderBranch || cleanObj.branchCode || cleanObj.branch || cleanObj.office || currentSectionBranch?.branchCode || '';
      const resolvedBranch = resolveDefaultBranchForStaffId(sid, explicitBranch);
      const resolvedEmail = resolveStaffEmailRawCandidate(cleanObj);
      out.push({
        ...cleanObj,
        ...(resolvedEmail && !cleanObj.email ? { email: resolvedEmail } : {}),
        ...(resolvedBranch ? { branchCode: resolvedBranch, branch: cleanObj.branch || currentSectionBranch?.branchLabel || OPS_BRANCH_LABELS[resolvedBranch] || resolvedBranch } : {})
      });
      continue;
    }

    const cell = (i) => (i >= 0 && i < row.length ? row[i] : '');
    const rawSid = sanitizeOpsText(cell(idxStaffId), 40);
    const sid = normalizeCanonicalStaffId(rawSid);
    const stableKey = sanitizeOpsText(cell(idxStableKey) || sid || rawSid, 80);
    const fullName = sanitizeOpsText(cell(idxFullName), 120);
    const rawBranch = sanitizeOpsText(cell(idxBranch), 60) || (currentSectionBranch?.branchLabel || '');
    const branchCode = resolveDefaultBranchForStaffId(sid, rawBranch || currentSectionBranch?.branchCode || '');
    const status = sanitizeOpsText(cell(idxStatus), 60);
    const title = sanitizeOpsText(cell(idxTitle), 100);
    // Email priority login/work -> W -> X -> AC -> AD
    const rawColW = sanitizeOpsText(cell(22), 160);
    const rawColX = sanitizeOpsText(cell(23), 160);
    const rawColAC = sanitizeOpsText(cell(idxAltEmailAC), 160);
    const rawColAD = sanitizeOpsText(cell(idxAltEmailAD), 160);
    const loginEmail = sanitizeOpsText(cell(idxLoginEmail), 160);
    const workEmail = sanitizeOpsText(cell(idxWorkEmail), 160);
    const emailCandidates = [loginEmail, workEmail, rawColW, rawColX, rawColAC, rawColAD].filter((s) => s && s.includes('@'));
    const primaryEmail = (emailCandidates[0] || loginEmail || workEmail || rawColAC || rawColAD || '').trim().toLowerCase();

    const groups = {};
    groupLetters.forEach((letter, gIdx) => {
      const colPos = hasHeaders ? findColIdx([new RegExp(`^${letter.toLowerCase()}$`)], 5 + gIdx) : (5 + gIdx);
      if (colPos >= 0 && colPos < row.length && row[colPos] !== '' && row[colPos] !== undefined) {
        groups[letter] = row[colPos];
      }
    });
    const detailFlags = {};
    detailLetters.forEach((letter, dIdx) => {
      const colPos = hasHeaders ? findColIdx([new RegExp(`^${letter.toLowerCase()}$`)], 37 + dIdx) : (37 + dIdx);
      if (colPos >= 0 && colPos < row.length && row[colPos] !== '' && row[colPos] !== undefined) {
        detailFlags[letter] = row[colPos];
      }
    });

    const colBK = idxColBK >= 0 && idxColBK < row.length ? sanitizeOpsText(row[idxColBK], 240) : '';
    const colBL = idxColBL >= 0 && idxColBL < row.length ? sanitizeOpsText(row[idxColBL], 240) : '';
    const colBM = idxColBM >= 0 && idxColBM < row.length ? sanitizeOpsText(row[idxColBM], 240) : '';
    const colBN = idxColBN >= 0 && idxColBN < row.length ? sanitizeOpsText(row[idxColBN], 240) : '';

    out.push(stripForbiddenStaffFields({
      rowNumber: idx + baseRowNumber,
      staffId: sid || rawSid,
      stableKey,
      AK: stableKey,
      fullName,
      branch: rawBranch || (branchCode ? (OPS_BRANCH_LABELS[branchCode] || branchCode) : ''),
      branchCode,
      status,
      approvedR: parseBoolStrict(cell(idxApprovedR), false),
      title,
      email: primaryEmail,
      loginEmail: loginEmail.toLowerCase(),
      workEmail: (workEmail && workEmail.includes('@') ? workEmail : (isTimesCompanyDomainEmail(primaryEmail) ? primaryEmail : '')).toLowerCase(),
      workPhone: sanitizeOpsText(cell(idxWorkPhone), 40),
      workZalo: sanitizeOpsText(cell(idxWorkZalo), 60),
      referralCode: sanitizeOpsText(cell(idxRefCode), 32),
      groups,
      detailFlags,
      pendingRoleVerification: parseBoolStrict(cell(idxPendingRole), false),
      ...(colBK ? { colBK } : {}),
      ...(colBL ? { colBL } : {}),
      ...(colBM ? { colBM } : {}),
      ...(colBN ? { colBN } : {})
    }));
  }
  return out;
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
    const profStableKey = sanitizeOpsText(prof.stableKey ?? prof.colAK ?? prof.AK ?? '', 80);
    if (/^HIST:/i.test(profStableKey) || prof.readOnlyHistory === true || isHistoricalDepartedNv024Row(prof)) {
      // Preserve locked historical records completely isolated from active mutable staff map
      continue;
    }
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
    const fullName = sanitizeOpsText(r.fullName ?? r.name ?? r.hoTen ?? r.ho_ten ?? '', 120);
    const statusInfo = parseImportStatus(r);
    const rawStableKey = sanitizeOpsText(r.stableKey ?? r.colAK ?? r.AK ?? '', 80);
    const isHistNv024 = isHistoricalDepartedNv024Row({
      staffId: rawStaffIdInput,
      stableKey: rawStableKey,
      fullName,
      status: statusInfo.raw || statusInfo.canonical,
      webStaffUid: r.webStaffUid ?? r.immutableStaffUid ?? r.staffUid,
      readOnlyHistory: r.readOnlyHistory,
      isHistoricalDeparted: r.isHistoricalDeparted
    });
    const isApprovedNv024 = !isHistNv024 && isApprovedActiveNv024Row({
      staffId: rawStaffIdInput,
      stableKey: rawStableKey,
      fullName,
      webStaffUid: r.webStaffUid ?? r.immutableStaffUid ?? r.staffUid
    });
    const stableKey = isHistNv024
      ? NV024_SPLIT_RULE.historicalStableKey
      : (rawStableKey || (isApprovedNv024 ? 'NV024' : ''));
    const isHistoricalKey = isHistNv024 || /^HIST:/i.test(stableKey);
    const webStaffUid = isHistNv024
      ? NV024_SPLIT_RULE.historicalWebStaffUid
      : (isApprovedNv024
          ? NV024_SPLIT_RULE.approvedActiveWebStaffUid
          : sanitizeOpsText(r.webStaffUid ?? r.immutableStaffUid ?? r.staffUid ?? '', 80));
    const explicitRowNum = Number(r.rowNumber ?? r.sheetRowNumber ?? 0);
    const rowNumber = Number.isFinite(explicitRowNum) && explicitRowNum > 0
      ? Math.floor(explicitRowNum)
      : (idx + baseRowNumber);
    const role = sanitizeOpsText(r.role ?? r.staffRole ?? r.chucVu ?? r.position ?? 'sales', 60).toLowerCase() || 'sales';
    const branchRaw = sanitizeOpsText(r.branch ?? r.office ?? r.chiNhanh ?? r.vanPhong ?? '', 60);
    const branchCode = resolveDefaultBranchForStaffId(canonicalStaffId || rawStaffId, r.branchCode || branchRaw);
    const emailRaw = resolveStaffEmailRawCandidate(r);
    const emailCell = extractEmailsFromRawCell(emailRaw);
    const primaryEmail = emailCell.tokens.length === 1 && !emailCell.multipleInCell ? emailCell.tokens[0] : '';
    const emailVerified = r.unverified === true ? false : parseBoolStrict(r.emailVerified, true);
    const isSharedMailbox = parseBoolStrict(r.isSharedMailbox, false)
      || emailCell.tokens.some((e) => isGenericSharedMailboxEmail(e));
    const isPilotDummy = parseBoolStrict(r.isPilotDummy, false)
      || Boolean(primaryEmail && primaryEmail.endsWith('@pilot.timestravel.test'));

    // T21-M12 + T28-M04 [4.1]: Historical rows (e.g. HIST:NV024:29 Lê Thị Bích Mai) are keyed by stableKey
    // and NEVER cause false DUPLICATE_STAFF_ID on active NV024 (Nguyễn Thị Thu Hiền)
    const dupStaffKey = isHistoricalKey ? stableKey.toUpperCase() : (canonicalStaffId || rawStaffId);
    if (dupStaffKey) {
      batchStaffIdCounts.set(dupStaffKey, (batchStaffIdCounts.get(dupStaffKey) || 0) + 1);
    }
    if (!isHistoricalKey) {
      for (const em of emailCell.tokens) {
        if (!batchEmailRowIndices.has(em)) batchEmailRowIndices.set(em, []);
        batchEmailRowIndices.get(em).push({ idx, staffId: canonicalStaffId || rawStaffId });
      }
    }

    return {
      rowIndex: idx,
      rowNumber,
      raw: r,
      rawStaffIdInput,
      rawStaffId,
      canonicalStaffId,
      stableKey,
      isHistoricalKey,
      isHistNv024,
      isApprovedNv024,
      webStaffUid,
      fullName,
      role,
      branchRaw,
      branchCode,
      emailRaw,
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

    const dupKey = d.isHistoricalKey ? d.stableKey.toUpperCase() : (d.canonicalStaffId || d.rawStaffId);
    if (dupKey && (batchStaffIdCounts.get(dupKey) || 0) > 1) {
      reasons.push('DUPLICATE_STAFF_ID');
    }

    // T28-M04 [4.1]: Keep strict HISTORICAL_CODE_REASSIGN_FORBIDDEN guard for unauthorized NV024 reassignment
    // or attempts to reactivate/overwrite HIST:NV024:29, while permitting Founder-approved active NV024 split.
    if (isUnauthorizedLockedHistoricalReassign({
      staffId: d.canonicalStaffId || d.rawStaffId,
      stableKey: d.stableKey,
      fullName: d.fullName,
      status: d.statusInfo.raw || d.statusInfo.canonical,
      webStaffUid: d.webStaffUid,
      allowReassign: d.raw.allowReassign,
      reassignToNewStaff: d.raw.reassignToNewStaff,
      readOnlyHistory: d.raw.readOnlyHistory,
      isHistoricalDeparted: d.raw.isHistoricalDeparted
    })) {
      reasons.push('HISTORICAL_CODE_REASSIGN_FORBIDDEN');
    }

    if (!d.fullName) {
      reasons.push('MISSING_FULL_NAME');
    }

    if (!d.statusInfo.valid) {
      reasons.push('BLANK_OR_AMBIGUOUS_STATUS');
    }

    if (d.emailCell.multipleInCell) {
      reasons.push('MULTIPLE_EMAILS_IN_CELL');
    } else if (!d.isHistoricalKey) {
      if (!String(d.emailRaw || '').trim()) {
        reasons.push('EMPTY_EMAIL');
      } else if (!d.primaryEmail || !isBasicValidEmail(d.primaryEmail)) {
        reasons.push('INVALID_EMAIL_FORMAT');
      }
    }

    if (!d.emailVerified) {
      reasons.push('UNVERIFIED_EMAIL');
    }

    if (d.isSharedMailbox) {
      reasons.push('SHARED_OR_HANDOVER_MAILBOX');
    }

    // NEVER auto-merge or transfer history by email!
    if (d.primaryEmail && !d.isHistoricalKey) {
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
      staffId: d.isHistoricalKey ? d.stableKey : (d.canonicalStaffId || d.rawStaffId),
      stableKey: d.stableKey || (d.canonicalStaffId || d.rawStaffId),
      isHistoricalKey: d.isHistoricalKey,
      readOnlyHistory: d.isHistoricalKey,
      allowAutoMerge: false,
      allowReassign: false,
      ...(d.webStaffUid ? { webStaffUid: d.webStaffUid } : {}),
      ...(d.isHistoricalKey ? { mappingStatus: 'LOCKED_HISTORICAL_DEPARTED' } : {}),
      fullName: d.fullName,
      role: d.role,
      branch: d.branchRaw || (d.branchCode ? (OPS_BRANCH_LABELS[d.branchCode] || d.branchCode) : ''),
      branchCode: d.branchCode,
      branchLabel: d.branchCode ? formatBranchDisplayLabel(d.branchCode) : '',
      email: d.isHistoricalKey ? '' : d.primaryEmail,
      linkedEmails: d.isHistoricalKey ? [] : (d.primaryEmail ? [d.primaryEmail] : []),
      referralCode: d.isHistoricalKey ? '' : resolveReferralCode7(d.primaryEmail, d.raw.referralCode || d.raw.staffCode || ''),
      status: d.isHistoricalKey ? 'departed' : (d.statusInfo.canonical || ''),
      emailVerified: d.isHistoricalKey ? false : d.emailVerified,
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

/**
 * Strictly enforces AUTO_REVOKE_PROTECTED_EMAILS (3 accounts: Founder, Book, Quý).
 * NEVER auto-adds other exceptions and NEVER auto-grants superAdmin just by matching email.
 */
export function evaluateProtectedAccountPolicy(email, profile = {}) {
  const normEmail = String(email || profile?.email || '').trim().toLowerCase();
  const isProtectedFromAutoRevoke = isAutoRevokeProtectedEmail(normEmail);
  const isFounderPair = FOUNDER_PAIR_EMAILS.includes(normEmail);
  return {
    email: normEmail,
    isProtectedFromAutoRevoke,
    isFounderPair,
    autoGrantsSuperAdmin: false,
    allowedProtectedCount: AUTO_REVOKE_PROTECTED_EMAILS.length
  };
}

function buildMinimalSuggestedPhanQuyenFlags(role, email) {
  const normRole = String(role || 'sales').trim().toLowerCase();
  const companyDomainOk = isTimesCompanyDomainEmail(email);
  const groups = {};
  for (const g of PHAN_QUYEN_GROUP_COLS) {
    groups[g.col] = false;
  }
  groups.F = true; // Basic KLV access suggestion (still inactive until Founder ticks R=TRUE)
  if (normRole === 'sales' || normRole === 'team_lead') {
    groups.H = true;
    groups.G = companyDomainOk;
  } else if (normRole === 'ops_manager' || normRole === 'manager' || normRole === 'director') {
    groups.H = true;
    groups.I = true;
    groups.G = companyDomainOk;
  } else if (normRole === 'ops_accountant' || normRole === 'accountant') {
    groups.J = true;
  } else if (normRole === 'ops_product' || normRole === 'product') {
    groups.N = true;
  } else if (normRole === 'ops_operator' || normRole === 'operator') {
    groups.O = true;
    groups.G = companyDomainOk;
  }
  // NEVER auto-suggest Q (admin/RBAC) or P (IT/AI/Gmail) on newly created profiles

  const detailFlags = {};
  for (const d of PHAN_QUYEN_DETAIL_FLAGS) {
    const grpOn = Boolean(groups[d.groupCol]);
    const domainOk = d.requireCompanyDomain ? companyDomainOk : true;
    detailFlags[d.col] = Boolean(grpOn && domainOk);
  }
  return { groups, detailFlags };
}

/**
 * Builds the PHÂN QUYỀN (A:BJ, gid=2026122219) writeback row for a newly created staff profile.
 * Always initializes approvedR / CHỐT QUYỀN R = FALSE so zero unverified permissions take effect
 * until Founder explicitly reviews and ticks R = TRUE on the Sheet.
 */
export function buildPhanQuyenWritebackRow(profile = {}) {
  const p = profile && typeof profile === 'object' ? profile : {};
  const staffId = normalizeCanonicalStaffId(p.staffId || '') || String(p.staffId || '').trim().toUpperCase();
  const email = String(p.email || '').trim().toLowerCase();
  const workEmail = String(p.workEmail || (isTimesCompanyDomainEmail(email) ? email : '')).trim().toLowerCase();
  const suggested = buildMinimalSuggestedPhanQuyenFlags(p.role || p.staffRole || 'sales', email);
  const groups = { ...suggested.groups, ...(p.suggestedGroups && typeof p.suggestedGroups === 'object' ? p.suggestedGroups : {}) };
  // Never auto-enable admin/RBAC group Q in writeback suggestion
  groups.Q = false;
  if (!isTimesCompanyDomainEmail(email)) groups.G = false;

  const detailFlags = {
    ...suggested.detailFlags,
    ...(p.suggestedDetailFlags && typeof p.suggestedDetailFlags === 'object' ? p.suggestedDetailFlags : {})
  };
  if (!isTimesCompanyDomainEmail(email)) detailFlags.AO = false;

  const evalRes = resolveEffectivePhanQuyenPermissions({
    staffId,
    stableKey: staffId,
    email,
    workEmail,
    status: 'ĐANG LÀM',
    approvedR: false,
    pendingRoleVerification: true,
    groups,
    detailFlags
  });

  return {
    targetTabGid: PHAN_QUYEN_TAB_GID,
    targetTabName: PHAN_QUYEN_TAB_NAME,
    schemaVersion: 'phan_quyen_62col_a_bj',
    staffId,
    stableKey: staffId,
    colAK: staffId,
    fullName: sanitizeOpsText(p.fullName || '', 120),
    title: sanitizeOpsText(p.title || '', 100),
    branch: sanitizeOpsText(p.branch || p.branchCode || '', 60),
    branchCode: formatCanonicalBranchCode(p.branchCode || p.branch || ''),
    status: 'ĐANG LÀM',
    email,
    workEmail,
    workPhone: sanitizeOpsText(p.workPhone || '', 40),
    workZalo: sanitizeOpsText(p.workZalo || '', 60),
    referralCode: sanitizeOpsText(p.referralCode || '', 32).toUpperCase(),
    approvedR: false,
    R: false,
    chotQuyen: false,
    awaitingFounderApproval: true,
    groups,
    detailFlags,
    effectivePermissions: evalRes.effective
  };
}

/**
 * Maintains immutable start/end timeline for 7-char referral codes (including handover between staff).
 */
export function updateReferralCodeHistory(
  prevHistory = [],
  { staffId = '', nextCode = '', nowIso = new Date().toISOString(), reason = 'update', handedOverFromStaffId = '', handedOverToStaffId = '', closeOnly = false } = {}
) {
  const history = Array.isArray(prevHistory)
    ? prevHistory.map((e) => (e && typeof e === 'object' ? { ...e } : null)).filter(Boolean)
    : [];
  const cleanCode = sanitizeOpsText(nextCode || '', 16).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const valid7 = /^[A-Z0-9]{7}$/.test(cleanCode) ? cleanCode : '';
  const openIdx = history.findIndex((e) => !e.endedAt);
  const openEntry = openIdx >= 0 ? history[openIdx] : null;

  if (closeOnly) {
    if (openEntry) {
      history[openIdx] = {
        ...openEntry,
        endedAt: nowIso,
        endReason: sanitizeOpsText(reason || 'closed', 80),
        ...(handedOverToStaffId ? { handedOverToStaffId } : {})
      };
    }
    return history;
  }

  if (!valid7) return history;

  if (openEntry && openEntry.code === valid7) {
    return history;
  }

  if (openEntry) {
    history[openIdx] = {
      ...openEntry,
      endedAt: nowIso,
      endReason: sanitizeOpsText(reason || 'replaced', 80),
      ...(handedOverToStaffId ? { handedOverToStaffId } : {})
    };
  }

  history.push({
    code: valid7,
    staffId: String(staffId || '').trim().toUpperCase(),
    startedAt: nowIso,
    endedAt: null,
    reason: sanitizeOpsText(reason || 'assigned', 80),
    ...(handedOverFromStaffId ? { handedOverFromStaffId: String(handedOverFromStaffId).trim().toUpperCase() } : {})
  });
  return history;
}

function computeBranchScopeFromEffective(effective = {}, branchCode = '', isWorking = true, approvedR = false) {
  if (!isWorking) return 'none_departed';
  if (!approvedR) return 'none_pending_approval';
  if (effective.canViewAllBranches) return 'all_branches';
  if (effective.canViewBranchOrders) {
    return branchCode ? `branch_only:${branchCode}` : 'branch_unassigned_fail_closed';
  }
  return branchCode ? `own_only:${branchCode}` : 'own_only';
}

/**
 * Pure PHÂN QUYỀN (A:BN 66-col & legacy A:BJ/A:BL) per-row diff preview:
 * Classifies verified active vs pending-role vs departed/HIST vs needs_reconcile,
 * computes branchScope, 3 layers (Y Layout / Z Order Scope / AL..BD + BK..BN Flags) & effective permission delta before Live apply.
 */
export function buildPhanQuyenDiffPreview(incomingRows = [], existingProfiles = [], options = {}) {
  const rawInput = Array.isArray(incomingRows) ? incomingRows : [];
  const headersIn = Array.isArray(options?.headers) ? options.headers : [];
  const is66ColMode = Boolean(
    options?.is66Col === true
    || options?.schemaVersion === 'phan_quyen_66col_a_bn'
    || isSixtySixColHeaderLayout(headersIn)
    || rawInput.some((r) => (Array.isArray(r) && r.length >= 65) || r?.schemaVersion === 'phan_quyen_66col_a_bn')
  );
  const rowsIn = (headersIn.length > 0 || rawInput.some((r) => Array.isArray(r)))
    ? parsePhanQuyenRowsByHeaders(headersIn, rawInput)
    : rawInput;
  const existingList = Array.isArray(existingProfiles) ? existingProfiles : [];
  const existingById = new Map();
  for (const prof of existingList) {
    if (!prof || typeof prof !== 'object') continue;
    const sid = normalizeCanonicalStaffId(prof.staffId || prof.id || '')
      || String(prof.staffId || prof.id || '').trim().toUpperCase();
    if (sid) existingById.set(sid, prof);
  }

  const activeFlagDefs = is66ColMode ? PHAN_QUYEN_ALL_DETAIL_FLAGS : PHAN_QUYEN_DETAIL_FLAGS;
  const diffRows = [];
  const summary = {
    total: 0,
    verifiedActive: 0,
    pendingRole: 0,
    departed: 0,
    needsReconcile: 0,
    awaitingFounderRCount: 0,
    historicalKeyCount: 0,
    needsEmailSupplementCount: 0,
    rescuedAboveHeaderCount: 0
  };

  for (let idx = 0; idx < rowsIn.length; idx++) {
    const raw = stripForbiddenStaffFields(rowsIn[idx] && typeof rowsIn[idx] === 'object' ? rowsIn[idx] : {});
    const rawSid = sanitizeOpsText(raw.staffId ?? raw.maNv ?? raw.maNV ?? '', 40);
    const canonicalSid = normalizeCanonicalStaffId(rawSid);
    const stableKey = sanitizeOpsText(raw.stableKey ?? raw.colAK ?? raw.AK ?? canonicalSid ?? rawSid, 80);
    const isHistoricalKey = /^HIST:/i.test(stableKey) || raw.readOnlyHistory === true || isHistoricalDepartedNv024Row(raw);
    const email = resolveStaffEmailRawCandidate(raw).toLowerCase();
    const fullName = sanitizeOpsText(raw.fullName || raw.name || '', 120);
    const title = sanitizeOpsText(raw.title || raw.role || '', 120);
    const branchCode = resolveDefaultBranchForStaffId(canonicalSid || rawSid, raw.branchCode || raw.branch || raw.office || '');
    const needsEmailSupplement = Boolean(raw.needsEmailSupplement === true || (!isHistoricalKey && !email));
    const rescuedAboveHeader = raw.rescuedAboveHeader === true;

    const permEval = resolveEffectivePhanQuyenPermissions({
      ...raw,
      ...(is66ColMode ? { schemaVersion: 'phan_quyen_66col_a_bn', strictExplicitFlags: true } : {}),
      staffId: canonicalSid || rawSid,
      stableKey,
      email
    });

    const needsReconcile = !isHistoricalKey && (!canonicalSid || raw.needsReconcile === true || raw.isDuplicateStaffId === true);
    let category = 'verified_active';
    if (needsReconcile) {
      category = 'needs_reconcile';
      summary.needsReconcile += 1;
    } else if (!permEval.isWorking || isHistoricalKey) {
      category = 'departed';
      summary.departed += 1;
    } else if (permEval.isPendingRole || !permEval.isApprovedR) {
      category = 'pending_role';
      summary.pendingRole += 1;
      summary.awaitingFounderRCount += 1;
    } else {
      category = 'verified_active';
      summary.verifiedActive += 1;
    }
    if (isHistoricalKey) summary.historicalKeyCount += 1;
    if (needsEmailSupplement) summary.needsEmailSupplementCount += 1;
    if (rescuedAboveHeader) summary.rescuedAboveHeaderCount += 1;

    const existing = (!isHistoricalKey && canonicalSid) ? existingById.get(canonicalSid) : null;
    const changedFields = [];
    const permissionDiff = { added: [], removed: [] };

    if (existing) {
      if (fullName && fullName !== sanitizeOpsText(existing.fullName || '', 120)) changedFields.push('fullName');
      if (branchCode !== formatCanonicalBranchCode(existing.branchCode || existing.branch || '')) changedFields.push('branchCode');
      if (email && email !== String(existing.email || '').trim().toLowerCase()) changedFields.push('email');
      const prevEff = existing.effectivePermissions && typeof existing.effectivePermissions === 'object'
        ? existing.effectivePermissions
        : {};
      for (const def of activeFlagDefs) {
        const before = Boolean(prevEff[def.key]);
        const after = Boolean(permEval.effective[def.key]);
        if (!before && after) permissionDiff.added.push(def.key);
        if (before && !after) permissionDiff.removed.push(def.key);
      }
      if (permissionDiff.added.length || permissionDiff.removed.length) {
        changedFields.push('effectivePermissions');
      }
    }

    const isProtected = isAutoRevokeProtectedEmail(email);
    let changeType = 'unchanged';
    if (needsReconcile) {
      changeType = 'needs_reconcile';
    } else if (category === 'departed') {
      changeType = existing && !existing.loginLocked && !isProtected ? 'departed_lock_candidate' : 'departed_preserved';
    } else if (category === 'pending_role') {
      changeType = 'pending_approval';
    } else if (!existing) {
      changeType = 'new';
    } else if (changedFields.length > 0) {
      changeType = 'updated';
    }

    const grantedKeys = activeFlagDefs
      .filter((d) => permEval.effective[d.key] === true)
      .map((d) => d.key);

    diffRows.push({
      rowNumber: Math.max(1, Math.floor(Number(raw.sheetRowNumber || raw.rowNumber) || (idx + 4))),
      rescuedAboveHeader,
      staffId: canonicalSid || rawSid.toUpperCase(),
      stableKey,
      isHistoricalKey,
      fullName,
      title,
      email,
      ...(raw.klvEmail ? { klvEmail: raw.klvEmail } : {}),
      ...(raw.ctvEmail ? { ctvEmail: raw.ctvEmail } : {}),
      ...(raw.companyEmail ? { companyEmail: raw.companyEmail } : {}),
      ...(raw.supportEmail ? { supportEmail: raw.supportEmail } : {}),
      needsEmailSupplement,
      autoCreateAccount: false,
      layoutRole: permEval.layoutRole || sanitizeOpsText(raw.layoutRole || '', 60),
      dataScope: permEval.dataScope || '',
      orderScope: sanitizeOpsText(raw.orderScope || '', 60),
      branchCode,
      branchLabel: branchCode ? formatBranchDisplayLabel(branchCode) : '',
      branchScope: computeBranchScopeFromEffective(permEval.effective, branchCode, permEval.isWorking, permEval.isApprovedR),
      ...(raw.colBK ? { colBK: sanitizeOpsText(raw.colBK, 240) } : {}),
      ...(raw.colBL ? { colBL: sanitizeOpsText(raw.colBL, 240) } : {}),
      ...(raw.colBM ? { colBM: sanitizeOpsText(raw.colBM, 240) } : {}),
      ...(raw.colBN ? { colBN: sanitizeOpsText(raw.colBN, 240) } : {}),
      status: permEval.isWorking ? 'ĐANG LÀM' : 'ĐÃ NGHỈ',
      isWorking: permEval.isWorking,
      approvedR: permEval.isApprovedR,
      approvedS: permEval.isApprovedR,
      isPendingRole: permEval.isPendingRole,
      awaitingFounderApproval: permEval.isWorking && !permEval.isApprovedR,
      category,
      changeType,
      changedFields,
      permissionDiff,
      grantedCount: grantedKeys.length,
      totalFlagsCount: activeFlagDefs.length,
      grantedKeys,
      extraFlags: permEval.extraFlags || {},
      effectivePermissions: permEval.effective,
      explicitFalseKeys: permEval.explicitFalseKeys,
      isAutoRevokeProtected: isProtected,
      autoGrantsSuperAdmin: false
    });
  }

  summary.total = diffRows.length;
  return {
    sourceTabGid: PHAN_QUYEN_TAB_GID,
    sourceTabName: PHAN_QUYEN_TAB_NAME,
    explainTabGid: PHAN_QUYEN_EXPLAIN_TAB_GID,
    explainTabName: PHAN_QUYEN_EXPLAIN_TAB_NAME,
    range: is66ColMode ? PHAN_QUYEN_RANGE_A_BN : PHAN_QUYEN_RANGE_A_BL,
    columnCount: is66ColMode ? PHAN_QUYEN_COL_COUNT : 64,
    schemaVersion: is66ColMode ? 'phan_quyen_66col_a_bn' : 'phan_quyen_64col_a_bl',
    summary,
    rows: diffRows
  };
}

/**
 * Pure builder for compact (<8 KB) ops_system_config/staff_identity_fast_map (T29-M02 / T29-M07):
 * Allows resolveOpsActor() to resolve NV001/NV002/NV005/NV006/NV007 + active staff WITHOUT touching portal_admins.
 */
export function buildStaffIdentityFastMap(entries = [], existingProfiles = [], existingFastMap = null, nowIso = new Date().toISOString()) {
  const byEmail = {};
  const byUid = {};

  if (existingFastMap && typeof existingFastMap === 'object') {
    if (existingFastMap.byUid && typeof existingFastMap.byUid === 'object') {
      for (const [uid, rec] of Object.entries(existingFastMap.byUid)) {
        const cleanUid = sanitizeOpsText(uid, 128);
        if (!cleanUid || !rec || typeof rec !== 'object') continue;
        byUid[cleanUid] = {
          staffId: String(rec.staffId || '').trim().toUpperCase(),
          email: String(rec.email || '').trim().toLowerCase(),
          status: String(rec.status || 'active').trim().toLowerCase()
        };
      }
    }
  }

  const combined = [
    ...(Array.isArray(existingProfiles) ? existingProfiles : []),
    ...(Array.isArray(entries) ? entries : [])
  ];

  // Prioritize core staff IDs (NV001, NV002, NV005, NV006, NV007) first so they always fit within <8 KB budget
  const ordered = combined
    .filter((item) => item && typeof item === 'object')
    .sort((a, b) => {
      const sa = extractCanonicalStaffIdStrict(a.staffId || a.maNv || a.maNV || '');
      const sb = extractCanonicalStaffIdStrict(b.staffId || b.maNv || b.maNV || '');
      const pa = FAST_MAP_CORE_STAFF_IDS.includes(sa) ? 0 : 1;
      const pb = FAST_MAP_CORE_STAFF_IDS.includes(sb) ? 0 : 1;
      return pa - pb;
    });

  const enc = new TextEncoder();
  const MAX_BYTES = 7800;

  for (const item of ordered) {
    const stableKey = String(item.stableKey || item.AK || '').trim().toUpperCase();
    if (item.readOnlyHistory === true || item.isHistoricalDeparted === true || /^HIST:/i.test(stableKey) || isHistoricalDepartedNv024Row(item)) {
      continue;
    }
    const sid = extractCanonicalStaffIdStrict(item.staffId || item.maNv || item.maNV || '');
    if (!sid) continue;
    const statusRaw = foldVi(item.employmentStatus || item.status || 'active');
    const normStatus = (statusRaw.includes('nghi') || statusRaw === 'departed' || statusRaw === 'inactive' || statusRaw === 'paused')
      ? 'departed'
      : 'active';
    const branchCode = resolveDefaultBranchForStaffId(sid, item.branchCode || item.branch || item.office || '');
    const layoutRole = sanitizeOpsText(item.layoutRole || item.role || item.staffRole || '', 40).toLowerCase();

    const emailPool = Array.from(new Set([
      item.klvEmail,
      item.loginEmail,
      item.email,
      item.ctvEmail,
      item.companyEmail,
      item.workEmail,
      item.supportEmail,
      ...(Array.isArray(item.linkedEmails) ? item.linkedEmails : []),
      ...(Array.isArray(item.emails) ? item.emails : [])
    ].map((e) => String(e || '').trim().toLowerCase()).filter((e) => isBasicValidEmail(e))));

    for (const em of emailPool) {
      const nextRec = {
        staffId: sid,
        status: normStatus,
        branchCode: branchCode || '',
        layoutRole: layoutRole || ''
      };
      const prevRec = byEmail[em];
      byEmail[em] = nextRec;
      if (enc.encode(JSON.stringify({ version: 1, updatedAt: nowIso, byEmail, byUid })).length > MAX_BYTES) {
        if (prevRec) byEmail[em] = prevRec;
        else delete byEmail[em];
      }
    }

    const uids = normalizeUidArray(item.linkedUids);
    const primaryEmail = emailPool[0] || '';
    for (const uid of uids) {
      const prevUid = byUid[uid];
      byUid[uid] = { staffId: sid, email: primaryEmail, status: normStatus };
      if (enc.encode(JSON.stringify({ version: 1, updatedAt: nowIso, byEmail, byUid })).length > MAX_BYTES) {
        if (prevUid) byUid[uid] = prevUid;
        else delete byUid[uid];
      }
    }
  }

  return {
    version: 1,
    updatedAt: nowIso,
    byEmail,
    byUid
  };
}

/**
 * Pure parallel merger of tab PHÂN QUYỀN (authoritative StaffId, Name, Col C Title 1:1, Col V Office, Col E Status=ĐANG LÀM)
 * + tab THÔNG TIN (ONLY Col D Phone & verified business contact Email — NEVER loginEmail, NEVER unverified Gmail, NEVER PII).
 */
export function mergePhanQuyenAndThongTinForDirectory(pqRows = [], thongTinEntries = []) {
  const pqList = Array.isArray(pqRows) ? pqRows : [];
  const ttList = Array.isArray(thongTinEntries) ? thongTinEntries : [];

  const ttByStaffId = new Map();
  const ttByNameKey = new Map();
  for (const tt of ttList) {
    if (!tt || typeof tt !== 'object') continue;
    if (tt.readOnlyHistory === true || tt.isHistoricalDeparted === true || /^HIST:/i.test(String(tt.stableKey || ''))) {
      continue;
    }
    const sid = extractCanonicalStaffIdStrict(tt.staffId || '');
    const nk = normalizeFoldedStaffName(tt.name || tt.fullName || '');
    if (sid && !ttByStaffId.has(sid)) ttByStaffId.set(sid, tt);
    if (nk && !ttByNameKey.has(nk)) ttByNameKey.set(nk, tt);
  }

  const merged = [];
  let sheetOrderSeq = 0;
  for (const pq of pqList) {
    if (!pq || typeof pq !== 'object') continue;
    sheetOrderSeq += 1;
    const stableKey = String(pq.stableKey || pq.AK || '').trim().toUpperCase();
    const isHist = pq.readOnlyHistory === true || pq.isHistoricalDeparted === true || /^HIST:/i.test(stableKey) || isHistoricalDepartedNv024Row(pq);
    const sid = extractCanonicalStaffIdStrict(pq.staffId || '');
    const nk = normalizeFoldedStaffName(pq.fullName || pq.name || '');

    // Match THÔNG TIN record strictly for non-historical rows (ONLY Phone + verified business email)
    const ttMatch = !isHist ? ((sid && ttByStaffId.get(sid)) || (nk && ttByNameKey.get(nk)) || null) : null;

    // Accept ANY valid email explicitly entered on THÔNG TIN or PHÂN QUYỀN (no hardcoded domain/Gmail whitelist!)
    const ttEmailCandidate = sanitizeOpsText(ttMatch?.companyEmail || ttMatch?.email || '', 160).toLowerCase();
    const pqCompanyCandidate = sanitizeOpsText(pq.verifiedWorkEmail || pq.companyEmail || '', 160).toLowerCase();
    const pqKlvCandidate = sanitizeOpsText(pq.klvEmail || '', 160).toLowerCase();
    const verifiedWorkEmail = (isBasicValidEmail(ttEmailCandidate) ? ttEmailCandidate : '')
      || (isBasicValidEmail(pqCompanyCandidate) ? pqCompanyCandidate : '')
      || (isBasicValidEmail(pqKlvCandidate) ? pqKlvCandidate : '');

    const phone = sanitizeOpsText(ttMatch?.phone || ttMatch?.phoneRaw || pq.workPhone || '', 40);
    const zaloPhone = sanitizeOpsText(ttMatch?.zaloPhone || ttMatch?.phoneRaw || pq.workZalo || phone, 40);

    const branchCode = resolveDefaultBranchForStaffId(sid, pq.branchCode || pq.branch || '');
    const branchLabel = branchCode ? (OPS_BRANCH_LABELS[branchCode] || formatBranchDisplayLabel(branchCode)) : sanitizeOpsText(pq.branch || '', 60);
    const isActiveWorking = !isHist && pq.isWorking === true && isStaffActiveForPublicDirectory({
      ...pq,
      name: pq.fullName || pq.name,
      stableKey,
      readOnlyHistory: isHist,
      isHistoricalDeparted: isHist
    });

    merged.push({
      rowNumber: pq.sheetRowNumber || pq.rowNumber || 0,
      sheetOrder: sheetOrderSeq,
      rescuedAboveHeader: pq.rescuedAboveHeader === true,
      fromPhanQuyen: true,
      sourceTab: PHAN_QUYEN_TAB_NAME,
      staffId: sid || pq.staffId || '',
      stableKey: stableKey || sid || '',
      ...(pq.webStaffUid ? { webStaffUid: pq.webStaffUid } : {}),
      readOnlyHistory: isHist,
      isHistoricalDeparted: isHist,
      name: sanitizeOpsText(pq.fullName || pq.name || '', 120),
      nameKey: nk,
      title: sanitizeOpsText(pq.title || '', 120),
      role: sanitizeOpsText(pq.title || '', 120),
      branch: branchLabel,
      branchCode,
      phone,
      zaloPhone,
      loginEmail: sanitizeOpsText(pq.klvEmail || pq.loginEmail || pq.ctvEmail || '', 160).toLowerCase(),
      klvEmail: sanitizeOpsText(pq.klvEmail || '', 160).toLowerCase(),
      ctvEmail: sanitizeOpsText(pq.ctvEmail || '', 160).toLowerCase(),
      verifiedWorkEmail,
      workEmailVerified: Boolean(verifiedWorkEmail),
      companyEmail: verifiedWorkEmail,
      email: verifiedWorkEmail,
      layoutRole: sanitizeOpsText(pq.layoutRole || '', 60),
      employmentStatus: isHist ? 'departed' : (isActiveWorking ? 'active' : (pq.employmentStatus || 'departed')),
      status: pq.status || (isActiveWorking ? 'ĐANG LÀM' : 'ĐÃ NGHỈ'),
      activeForPublicDirectory: isActiveWorking,
      needsEmailSupplement: pq.needsEmailSupplement === true,
      autoCreateAccount: false
    });
  }
  return merged;
}

/**
 * Clean 6-field Work Directory exporter for File Chuẩn > THÔNG TIN LIÊN HỆ (gid=2026072701).
 * Strictly active staff ONLY; strictly 6 fields (name, title, branch, workEmail, workPhone, workZalo).
 * Zero PII, zero permissions, zero salary, zero personal login emails.
 */
export function exportCleanWorkDirectory(profiles = [], options = {}) {
  const list = Array.isArray(profiles) ? profiles : [];
  const entries = [];
  let excludedCount = 0;

  for (const prof of list) {
    if (!prof || typeof prof !== 'object') continue;
    const stableKey = String(prof.stableKey || prof.AK || '').trim();
    if (
      /^HIST:/i.test(stableKey)
      || prof.isHistoricalKey === true
      || prof.readOnlyHistory === true
      || prof.loginLocked === true
      || !isStaffActiveForPublicDirectory(prof)
    ) {
      excludedCount += 1;
      continue;
    }
    const clean = buildCleanWorkDirectoryEntry(prof);
    if (!clean) {
      excludedCount += 1;
      continue;
    }
    const normContact = normalizeSingleDirectoryContact({
      ...prof,
      name: clean.name,
      role: clean.title || prof.title || prof.role || '',
      branch: clean.branch || prof.branch || '',
      branchCode: prof.branchCode || '',
      phone: clean.workPhone || '',
      zaloPhone: clean.workZalo || clean.workPhone || '',
      companyEmail: clean.workEmail || '',
      email: clean.workEmail || ''
    });
    const verifiedOverride = VERIFIED_DIRECTORY_OVERRIDES_BY_NAME[normContact.nameKey] || null;
    const strictRow = {};
    for (const key of PHAN_QUYEN_WORK_DIRECTORY_FIELDS) {
      strictRow[key] = clean[key] || '';
    }
    strictRow.name = normContact.name || strictRow.name;
    strictRow.title = verifiedOverride?.roleDisplay
      ? normContact.roleDisplay
      : formatPublicStaffTitle(strictRow.title, prof.role || prof.staffRole || '');
    strictRow.workEmail = normContact.email;
    strictRow.workPhone = normContact.phone || strictRow.workPhone;
    strictRow.workZalo = normContact.zaloPhone || strictRow.workZalo;
    if (!strictRow.name && !strictRow.workEmail && !strictRow.workPhone) continue;
    entries.push(strictRow);
  }

  const topIn = options?.topHotlineBlock && typeof options.topHotlineBlock === 'object' ? options.topHotlineBlock : {};
  return {
    targetTabGid: FILE_CHUAN_CONTACT_TAB_GID,
    targetTabName: FILE_CHUAN_CONTACT_TAB_NAME,
    fields: [...PHAN_QUYEN_WORK_DIRECTORY_FIELDS],
    preserveTopHotlineBlock: true,
    topHotlineBlock: {
      preserveTopBlock: true,
      startRow: Math.max(2, Math.floor(Number(topIn.startRow) || 6)),
      hotlineLabel: sanitizeOpsText(topIn.hotlineLabel || 'Giữ nguyên khối Hotline & Zalo CSKH đầu tab THÔNG TIN LIÊN HỆ', 160)
    },
    totalActive: entries.length,
    excludedCount,
    entries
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
    const raw = d.data || {};
    if (raw.isDeleted === true || raw.status === 'archived_orphan') continue;
    const rec = { ...raw, staffId: String(raw.staffId || d.id || '').trim().toUpperCase() };
    const recEnv = rec.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== dataEnv) continue;
    if (!rec.staffId) continue;
    out.push(rec);
  }
  const hasSheetOrder = out.some((x) => Number.isFinite(Number(x.sheetOrder)) && Number(x.sheetOrder) > 0);
  out.sort((a, b) => {
    if (hasSheetOrder) {
      const oa = Number.isFinite(Number(a.sheetOrder)) && Number(a.sheetOrder) > 0 ? Number(a.sheetOrder) : 999999;
      const ob = Number.isFinite(Number(b.sheetOrder)) && Number(b.sheetOrder) > 0 ? Number(b.sheetOrder) : 999999;
      if (oa !== ob) return oa - ob;
    }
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
    // Auto-clear stale EMPTY_EMAIL errors for staff profiles that already have a valid email in Firestore
    const emailByStaffId = new Map();
    for (const prof of (Array.isArray(existingProfiles) ? existingProfiles : [])) {
      const sid = extractCanonicalStaffIdStrict(prof?.staffId || '');
      const em = String(prof?.klvEmail || prof?.email || prof?.workEmail || prof?.verifiedWorkEmail || '').trim().toLowerCase();
      if (sid && isBasicValidEmail(em)) emailByStaffId.set(sid, em);
    }
    const rawSavedErrors = buildSanitizedErrorRows(saved.errorRows);
    const activeErrors = rawSavedErrors.filter((er) => {
      const reasons = Array.isArray(er.reasons) && er.reasons.length ? er.reasons : [er.reasonCode].filter(Boolean);
      const isOnlyEmptyEmail = reasons.length > 0 && reasons.every((rc) => rc === 'EMPTY_EMAIL');
      if (isOnlyEmptyEmail && er.staffId && emailByStaffId.has(extractCanonicalStaffIdStrict(er.staffId))) {
        return false;
      }
      return true;
    });
    const resolvedNeedsCount = activeErrors.length;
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
      needsReconcileCount: resolvedNeedsCount,
      counts: saved.counts && typeof saved.counts === 'object'
        ? { ...saved.counts, needs_reconcile: resolvedNeedsCount }
        : {
          total: Math.max(0, Number(saved.totalSourceRows) || 0),
          valid: Math.max(0, Number(saved.validCount) || 0),
          keep_code: Math.max(0, Number(saved.validCount) || 0),
          issue_new: 0,
          update_profile: 0,
          needs_reconcile: resolvedNeedsCount
        },
      errorRows: activeErrors,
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

  const rawStagingRows = Array.isArray(stagingDoc.data.rows) ? stagingDoc.data.rows : [];
  const stagingHeaders = Array.isArray(stagingDoc.data.headers) ? stagingDoc.data.headers : [];
  const stagingRows = (stagingHeaders.length > 0 || rawStagingRows.some((r) => Array.isArray(r)))
    ? parsePhanQuyenRowsByHeaders(stagingHeaders, rawStagingRows, { baseRowNumber: 4 })
    : rawStagingRows;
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
  const rawStagingById = new Map();
  for (const sr of stagingRows) {
    if (!sr || typeof sr !== 'object') continue;
    const sid = extractCanonicalStaffIdStrict(sr.staffId || sr.maNv || sr.maNV || '');
    if (sid && !/^HIST:/i.test(String(sr.stableKey || sr.AK || ''))) {
      rawStagingById.set(sid, stripForbiddenStaffFields(sr));
    }
  }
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
    if (!isValidStaffId(sid) || n.isHistoricalKey || n.readOnlyHistory) continue;
    const existingBlocked = existingMap.get(sid);
    if (existingBlocked && (existingBlocked.readOnlyHistory === true || isHistoricalDepartedNv024Row(existingBlocked))) {
      continue;
    }
    const rawMeta = rawStagingById.get(sid) || {};
    const permMeta = rawMeta.effectivePermissions && typeof rawMeta.effectivePermissions === 'object'
      ? {
          stableKey: sanitizeOpsText(rawMeta.stableKey || sid, 80),
          approvedR: rawMeta.approvedR === true,
          isPendingRole: rawMeta.isPendingRole === true,
          awaitingFounderApproval: rawMeta.isPendingRole === true || rawMeta.approvedR === false,
          effectivePermissions: rawMeta.effectivePermissions,
          explicitFalseKeys: Array.isArray(rawMeta.explicitFalseKeys) ? rawMeta.explicitFalseKeys : []
        }
      : { stableKey: sid };
    highestSeqSeen = Math.max(highestSeqSeen, parseStaffIdNum(sid));
    writeOps.push({
      kind: 'keep_code',
      staffId: sid,
      doc: {
        staffId: sid,
        dataEnv,
        ...(n.webStaffUid ? { webStaffUid: n.webStaffUid } : {}),
        readOnlyHistory: false,
        isHistoricalKey: false,
        fullName: n.fullName,
        title: sanitizeOpsText(rawMeta.title || '', 100),
        role: n.role,
        staffRole: n.role,
        branch: n.branch || n.branchCode || '',
        office: n.branch || n.branchCode || '',
        branchCode: n.branchCode || '',
        email: n.email,
        workEmail: sanitizeOpsText(rawMeta.workEmail || (isTimesCompanyDomainEmail(n.email) ? n.email : ''), 160).toLowerCase(),
        workPhone: sanitizeOpsText(rawMeta.workPhone || '', 40),
        workZalo: sanitizeOpsText(rawMeta.workZalo || '', 60),
        linkedEmails: n.linkedEmails,
        linkedUids: [],
        referralCode: n.referralCode,
        referralCodeHistory: updateReferralCodeHistory([], { staffId: sid, nextCode: n.referralCode, nowIso, reason: 'sheet_staging_sync' }),
        status: n.status || 'active',
        ...permMeta,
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
    if (!isValidStaffId(sid) || n.isHistoricalKey || n.readOnlyHistory) continue;
    const existing = existingMap.get(sid) || {};
    if (existing.readOnlyHistory === true || isHistoricalDepartedNv024Row(existing)) {
      continue;
    }
    const rawMeta = rawStagingById.get(sid) || {};
    const mergedEmails = normalizeEmailArray(n.email, [...(existing.linkedEmails || []), n.email]);
    const permMeta = rawMeta.effectivePermissions && typeof rawMeta.effectivePermissions === 'object'
      ? {
          stableKey: sanitizeOpsText(rawMeta.stableKey || existing.stableKey || sid, 80),
          approvedR: rawMeta.approvedR === true,
          isPendingRole: rawMeta.isPendingRole === true,
          awaitingFounderApproval: rawMeta.isPendingRole === true || rawMeta.approvedR === false,
          effectivePermissions: rawMeta.effectivePermissions,
          explicitFalseKeys: Array.isArray(rawMeta.explicitFalseKeys) ? rawMeta.explicitFalseKeys : []
        }
      : {};
    writeOps.push({
      kind: 'update_profile',
      staffId: sid,
      doc: {
        ...stripForbiddenStaffFields(existing),
        staffId: sid,
        dataEnv,
        ...(n.webStaffUid ? { webStaffUid: existing.webStaffUid || n.webStaffUid } : {}),
        readOnlyHistory: false,
        isHistoricalKey: false,
        fullName: n.fullName || existing.fullName || '',
        title: sanitizeOpsText(rawMeta.title || existing.title || '', 100),
        role: n.role || existing.role || 'sales',
        staffRole: n.role || existing.staffRole || existing.role || 'sales',
        branch: n.branch || existing.branch || '',
        office: n.branch || existing.office || existing.branch || '',
        branchCode: n.branchCode || existing.branchCode || '',
        email: n.email || existing.email || '',
        workEmail: sanitizeOpsText(rawMeta.workEmail || existing.workEmail || '', 160).toLowerCase(),
        workPhone: sanitizeOpsText(rawMeta.workPhone || existing.workPhone || '', 40),
        workZalo: sanitizeOpsText(rawMeta.workZalo || existing.workZalo || '', 60),
        linkedEmails: mergedEmails,
        linkedUids: Array.isArray(existing.linkedUids) ? existing.linkedUids : [],
        referralCode: resolveReferralCode7(n.email || existing.email, existing.referralCode || n.referralCode || ''),
        status: n.status || existing.status || 'active',
        ...permMeta,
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

    // T29-M02 / T29-M07: Keep compact (<8 KB) staff_identity_fast_map fresh on staging sync (0 touches to portal_admins)
    const fastMapProfiles = [
      ...existingProfiles,
      ...writeOps.map((op) => op.doc)
    ];
    const nextFastMap = buildStaffIdentityFastMap(stagingRows, fastMapProfiles, null, nowIso);
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, STAFF_IDENTITY_FAST_MAP_DOC_ID, nextFastMap);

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
  const emailChangeMode = String(rawInput.emailChangeMode || body?.emailChangeMode || '').trim().toLowerCase();
  const handoverFromStaffId = normalizeCanonicalStaffId(rawInput.handoverFromStaffId || body?.handoverFromStaffId || '');
  const referralCodeHandoverFromStaffId = normalizeCanonicalStaffId(
    rawInput.referralCodeHandoverFromStaffId || body?.referralCodeHandoverFromStaffId || ''
  );

  // If handing over an email to a NEW person, force new atomic NV allocation (never reuse old staffId!)
  const requestedStaffId = emailChangeMode === 'handover_to_new_person'
    ? ''
    : String(rawInput.staffId || '').trim().toUpperCase();
  const fullName = sanitizeOpsText(rawInput.fullName || rawInput.name || '', 120);
  if (!fullName) {
    return jsonResponse({ ok: false, error: 'FULL_NAME_REQUIRED', message: 'Vui long nhap ho ten nhan vien.' }, 400, corsHeaders);
  }

  const requestedStableKey = sanitizeOpsText(rawInput.stableKey || rawInput.AK || '', 80).toUpperCase();
  if (
    /^HIST:/i.test(requestedStaffId)
    || /^HIST:/i.test(requestedStableKey)
    || (requestedStaffId && isUnauthorizedLockedHistoricalReassign({
      staffId: requestedStaffId,
      stableKey: requestedStableKey,
      fullName,
      status: rawInput.status || 'active',
      allowReassign: rawInput.allowReassign,
      readOnlyHistory: rawInput.readOnlyHistory
    }))
  ) {
    return jsonResponse({
      ok: false,
      error: 'HISTORICAL_CODE_REASSIGN_FORBIDDEN',
      message: 'Cấm ghi đè hồ sơ lịch sử HIST:NV024:29 hoặc tái gán mã lịch sử NV024 trái phép.'
    }, 409, corsHeaders);
  }

  const primaryEmailRaw = String(rawInput.email || '').trim().toLowerCase();
  const linkedEmailsInput = normalizeEmailArray(primaryEmailRaw, rawInput.linkedEmails);
  const primaryEmail = linkedEmailsInput[0] || '';
  if (!primaryEmail) {
    return jsonResponse({ ok: false, error: 'VALID_EMAIL_REQUIRED', message: 'Can toi thieu 1 email lam viec hop le.' }, 400, corsHeaders);
  }

  const linkedUids = normalizeUidArray(rawInput.linkedUids);
  const branchRaw = sanitizeOpsText(rawInput.branch || rawInput.office || '', 60);
  const branchCode = formatCanonicalBranchCode(rawInput.branchCode || branchRaw) || '';
  // NEVER auto-grant super_admin just because email is in AUTO_REVOKE_PROTECTED_EMAILS
  const role = sanitizeOpsText(rawInput.role || rawInput.staffRole || 'sales', 60).toLowerCase() || 'sales';
  const title = sanitizeOpsText(rawInput.title || rawInput.position || rawInput.chucVu || '', 100);
  const workEmailRaw = String(rawInput.workEmail || rawInput.companyEmail || '').trim().toLowerCase();
  const workEmail = isBasicValidEmail(workEmailRaw) ? workEmailRaw : '';
  const workPhone = sanitizeOpsText(rawInput.workPhone || rawInput.companyPhone || '', 40);
  const workZalo = sanitizeOpsText(rawInput.workZalo || rawInput.companyZalo || '', 60);
  const statusRaw = String(rawInput.status || 'active').trim().toLowerCase();
  const status = ['active', 'inactive', 'departed'].includes(statusRaw) ? statusRaw : 'active';
  const emailVerified = rawInput.emailVerified !== false;
  const isSharedMailbox = rawInput.isSharedMailbox === true || linkedEmailsInput.some((e) => isGenericSharedMailboxEmail(e));
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const regDocId = getLockRegistryDocId(dataEnv);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    let staffId = requestedStaffId;
    let existing = null;
    let handoverPrevProfile = null;
    let refHandoverPrevProfile = null;
    let lockRegistryDirty = false;

    const preloadNames = [];
    if (staffId) {
      if (!isValidStaffId(staffId)) {
        throw Object.assign(new Error('INVALID_STAFF_ID'), { status: 400, code: 'INVALID_STAFF_ID' });
      }
      preloadNames.push(fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, staffId));
    }
    if (handoverFromStaffId && handoverFromStaffId !== staffId) {
      preloadNames.push(fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, handoverFromStaffId));
    }
    if (referralCodeHandoverFromStaffId && referralCodeHandoverFromStaffId !== staffId && referralCodeHandoverFromStaffId !== handoverFromStaffId) {
      preloadNames.push(fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, referralCodeHandoverFromStaffId));
    }
    if (status === 'departed') {
      preloadNames.push(fsDocName(env, OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId));
    }

    const preloadedMap = preloadNames.length ? await tx.batchGet(preloadNames) : new Map();

    if (staffId) {
      const docName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, staffId);
      const found = preloadedMap.get(docName);
      if (!found?.exists) {
        throw Object.assign(new Error('STAFF_NOT_FOUND'), { status: 404, code: 'STAFF_NOT_FOUND' });
      }
      existing = found.data || {};
      if ((existing.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) {
        throw Object.assign(new Error('STAFF_ENV_MISMATCH'), { status: 404, code: 'STAFF_NOT_FOUND' });
      }
      if (existing.readOnlyHistory === true || isHistoricalDepartedNv024Row(existing)) {
        throw Object.assign(
          new Error('Cấm ghi đè hoặc sửa hồ sơ lịch sử đã khóa cứng (HIST:NV024:29).'),
          { status: 409, code: 'HISTORICAL_CODE_REASSIGN_FORBIDDEN' }
        );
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

    if (handoverFromStaffId) {
      const hName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, handoverFromStaffId);
      const hSnap = preloadedMap.get(hName);
      if (hSnap?.exists) handoverPrevProfile = hSnap.data || null;
    }
    if (referralCodeHandoverFromStaffId) {
      const rName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, referralCodeHandoverFromStaffId);
      const rSnap = preloadedMap.get(rName);
      if (rSnap?.exists) refHandoverPrevProfile = rSnap.data || null;
    }

    // Departure guard: protected accounts (Founder, Book, Quý) cannot be auto-locked/revoked
    const becameDeparted = status === 'departed' && existing?.status !== 'departed';
    if (becameDeparted && existing && isProfileFounderOrSelf(existing, actor)) {
      throw Object.assign(
        new Error('Không được phép đánh dấu nghỉ việc / tự khóa tài khoản nằm trong danh sách bảo vệ (Founder, Book, Quý).'),
        { status: 403, code: 'CANNOT_LOCK_SELF_OR_FOUNDER' }
      );
    }

    const isPilotDummy = dataEnv === 'pilot'
      ? (rawInput.isPilotDummy !== undefined
          ? Boolean(rawInput.isPilotDummy)
          : (existing ? Boolean(existing.isPilotDummy) : linkedEmailsInput.every((e) => e.endsWith('@pilot.timestravel.test'))))
      : false;

    // Preserve previous emails on same-person email change (keeps same staffId & history)
    const prevPrimaryEmail = String(existing?.email || '').trim().toLowerCase();
    const linkedEmails = existing
      ? normalizeEmailArray(primaryEmail, [...(existing.linkedEmails || []), ...linkedEmailsInput])
      : linkedEmailsInput;

    const emailHistory = Array.isArray(existing?.emailHistory) ? existing.emailHistory.slice() : [];
    if (existing && prevPrimaryEmail && prevPrimaryEmail !== primaryEmail) {
      emailHistory.push({
        email: prevPrimaryEmail,
        replacedBy: primaryEmail,
        changedAt: nowIso,
        mode: 'same_person',
        staffId
      });
    } else if (!existing && handoverFromStaffId) {
      emailHistory.push({
        email: primaryEmail,
        mode: 'handover_received',
        fromStaffId: handoverFromStaffId,
        handoverAt: nowIso,
        staffId
      });
    }

    // Handle email handover release from previous staffId (keeps separate history on both staffIds)
    if (!existing && handoverPrevProfile && handoverFromStaffId) {
      const prevHist = Array.isArray(handoverPrevProfile.emailHistory) ? handoverPrevProfile.emailHistory.slice() : [];
      prevHist.push({
        email: primaryEmail,
        mode: 'handover_released',
        toStaffId: staffId,
        handoverAt: nowIso,
        staffId: handoverFromStaffId
      });
      const remainingLinked = (Array.isArray(handoverPrevProfile.linkedEmails) ? handoverPrevProfile.linkedEmails : [])
        .filter((em) => String(em || '').trim().toLowerCase() !== primaryEmail);
      const prevEmailNext = String(handoverPrevProfile.email || '').trim().toLowerCase() === primaryEmail
        ? (remainingLinked[0] || '')
        : String(handoverPrevProfile.email || '').trim().toLowerCase();
      tx.set(OPS_COLLECTIONS.STAFF_PROFILES, handoverFromStaffId, {
        ...stripForbiddenStaffFields(handoverPrevProfile),
        staffId: handoverFromStaffId,
        email: prevEmailNext,
        linkedEmails: remainingLinked,
        previousEmails: Array.from(new Set([...(handoverPrevProfile.previousEmails || []), primaryEmail])),
        emailHistory: prevHist,
        updatedAt: nowIso,
        updatedBy: actor.email
      });
    }

    // 7-char referral code & handover history with start/end timestamps
    const nextReferralCode = resolveReferralCode7(primaryEmail, rawInput.referralCode || existing?.referralCode || '');
    const referralCodeHistory = status === 'departed'
      ? updateReferralCodeHistory(existing?.referralCodeHistory || [], {
          staffId,
          nowIso,
          reason: 'staff_departed',
          closeOnly: true
        })
      : updateReferralCodeHistory(existing?.referralCodeHistory || [], {
          staffId,
          nextCode: nextReferralCode,
          nowIso,
          reason: !existing
            ? (referralCodeHandoverFromStaffId ? 'handover_received' : 'initial_assignment')
            : 'referral_code_updated',
          handedOverFromStaffId: referralCodeHandoverFromStaffId
        });

    if (referralCodeHandoverFromStaffId && refHandoverPrevProfile && nextReferralCode) {
      const closedPrevRefHist = updateReferralCodeHistory(refHandoverPrevProfile.referralCodeHistory || [], {
        staffId: referralCodeHandoverFromStaffId,
        nowIso,
        reason: 'handover_released',
        handedOverToStaffId: staffId,
        closeOnly: true
      });
      tx.set(OPS_COLLECTIONS.STAFF_PROFILES, referralCodeHandoverFromStaffId, {
        ...stripForbiddenStaffFields(refHandoverPrevProfile),
        staffId: referralCodeHandoverFromStaffId,
        referralCode: refHandoverPrevProfile.referralCode === nextReferralCode ? '' : (refHandoverPrevProfile.referralCode || ''),
        referralCodeHistory: closedPrevRefHist,
        updatedAt: nowIso,
        updatedBy: actor.email
      });
    }

    // New staff always start with PHÂN QUYỀN writeback row & approvedR = FALSE (CHỐT QUYỀN R = FALSE)
    const sheetWritebackRow = !existing
      ? buildPhanQuyenWritebackRow({
          staffId,
          fullName,
          title,
          role,
          branch: branchRaw,
          branchCode,
          email: primaryEmail,
          workEmail,
          workPhone,
          workZalo,
          referralCode: nextReferralCode
        })
      : null;

    // Departure auto-lock & immediate session revocation (for live or Pilot dummy profiles)
    let departureLocked = Boolean(existing?.loginLocked);
    let departureLockMinIatSec = Number(existing?.lockMinIatSec || 0);
    if (becameDeparted && (dataEnv === 'live' || isPilotDummy)) {
      const regName = fsDocName(env, OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId);
      const prevReg = preloadedMap.get(regName)?.data || {};
      const byEmail = { ...(prevReg.byEmail && typeof prevReg.byEmail === 'object' ? prevReg.byEmail : {}) };
      const byUid = { ...(prevReg.byUid && typeof prevReg.byUid === 'object' ? prevReg.byUid : {}) };
      const lockEntry = {
        locked: true,
        staffId,
        reason: 'Nhân sự đã nghỉ việc — khóa đăng nhập và thu hồi phiên tự động',
        lockedBy: actor.email,
        lockedAt: nowIso,
        minIatSec: nowSec
      };
      for (const em of linkedEmails) byEmail[em] = lockEntry;
      for (const uid of (linkedUids.length ? linkedUids : (Array.isArray(existing?.linkedUids) ? existing.linkedUids : []))) {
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
      departureLocked = true;
      departureLockMinIatSec = nowSec;
      lockRegistryDirty = true;
    }

    // STRICT Firewall: NEVER persist PII or Column F commission rule fields!
    const nextDoc = {
      ...(existing ? stripForbiddenStaffFields(existing) : {}),
      staffId,
      stableKey: sanitizeOpsText(existing?.stableKey || staffId, 80),
      dataEnv,
      fullName,
      title: title || existing?.title || '',
      role,
      staffRole: role,
      branch: branchRaw || existing?.branch || '',
      office: branchRaw || existing?.office || existing?.branch || '',
      branchCode: branchCode || formatCanonicalBranchCode(existing?.branchCode || existing?.branch || '') || '',
      email: primaryEmail,
      workEmail: workEmail || existing?.workEmail || '',
      workPhone: workPhone || existing?.workPhone || '',
      workZalo: workZalo || existing?.workZalo || '',
      linkedEmails,
      linkedUids: linkedUids.length ? linkedUids : (Array.isArray(existing?.linkedUids) ? existing.linkedUids : []),
      emailHistory,
      ...(handoverFromStaffId ? { handoverFromStaffId } : {}),
      referralCode: status === 'departed' ? (existing?.referralCode || '') : nextReferralCode,
      referralCodeHistory,
      status,
      ...(becameDeparted ? { departedAt: nowIso } : {}),
      ...(departureLocked ? { loginLocked: true, lockMinIatSec: departureLockMinIatSec, lockUpdatedAt: nowIso, lockUpdatedBy: actor.email } : {}),
      approvedR: status === 'departed'
        ? false
        : (!existing ? false : Boolean(existing.approvedR)),
      awaitingFounderApproval: status === 'departed'
        ? false
        : (!existing ? true : Boolean(existing.awaitingFounderApproval)),
      pendingRoleVerification: status === 'departed'
        ? false
        : (!existing ? true : Boolean(existing.pendingRoleVerification)),
      ...(sheetWritebackRow ? { effectivePermissions: sheetWritebackRow.effectivePermissions } : {}),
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
      action: existing ? (becameDeparted ? 'depart_staff_profile' : 'update_staff_profile') : 'create_staff_profile',
      entityType: 'staff_profile',
      entityId: staffId,
      dataEnv,
      detail: {
        staffId,
        role,
        branchCode,
        status,
        approvedR: nextDoc.approvedR,
        awaitingFounderApproval: nextDoc.awaitingFounderApproval,
        handoverFromStaffId: handoverFromStaffId || '',
        referralCodeHandoverFromStaffId: referralCodeHandoverFromStaffId || '',
        departureLocked: lockRegistryDirty,
        linkedEmailsCount: linkedEmails.length,
        isPilotDummy
      }
    });

    return { nextDoc, sheetWritebackRow, lockRegistryDirty };
  }, { fetcher });

  if (txResult.lockRegistryDirty) {
    invalidateAccountLockCache(dataEnv);
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    staff: sanitizeStaffProfileForActor(txResult.nextDoc, actor),
    ...(txResult.sheetWritebackRow ? { sheetWritebackRow: txResult.sheetWritebackRow } : {}),
    sessionRevoked: txResult.lockRegistryDirty
  }, 200, corsHeaders);
}

async function handlePreviewPhanQuyenDiff(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const existingProfiles = await loadEnvStaffDocs(env, saToken, dataEnv, fetcher);

  let incomingRows = Array.isArray(body?.rows) ? body.rows : null;
  let sourceWorkbookId = '';
  let stagedAt = '';
  if (!incomingRows) {
    const stagingDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, STAFF_STAGING_DOC_ID, fetcher).catch(() => null);
    incomingRows = Array.isArray(stagingDoc?.data?.rows) ? stagingDoc.data.rows : [];
    sourceWorkbookId = sanitizeOpsText(stagingDoc?.data?.workbookId || '', 96);
    stagedAt = sanitizeOpsText(stagingDoc?.data?.stagedAt || stagingDoc?.data?.updatedAt || '', 64);
  }

  if (incomingRows.length > STAFF_SYNC_MAX_ROWS) {
    return jsonResponse({
      ok: false,
      error: 'IMPORT_ROW_LIMIT_EXCEEDED',
      maxRows: STAFF_SYNC_MAX_ROWS,
      actualRows: incomingRows.length
    }, 413, corsHeaders);
  }

  const diff = buildPhanQuyenDiffPreview(incomingRows, existingProfiles);
  return jsonResponse({
    ok: true,
    dataEnv,
    sourceWorkbookId,
    stagedAt,
    ...diff
  }, 200, corsHeaders);
}

export function listPublicSalesDirectory(profiles = []) {
  const list = Array.isArray(profiles) ? profiles : [];
  const entries = [];
  for (const prof of list) {
    if (!prof || typeof prof !== 'object') continue;
    const stableKey = String(prof.stableKey || prof.AK || '').trim();
    if (
      /^HIST:/i.test(stableKey)
      || prof.isHistoricalKey === true
      || prof.readOnlyHistory === true
      || prof.loginLocked === true
      || !isStaffActiveForPublicDirectory(prof)
    ) {
      continue;
    }
    const clean = buildCleanWorkDirectoryEntry(prof);
    if (!clean) continue;
    const normContact = normalizeSingleDirectoryContact({
      ...prof,
      name: clean.name,
      role: clean.title || prof.title || prof.role || '',
      branch: clean.branch || prof.branch || '',
      branchCode: prof.branchCode || '',
      phone: clean.workPhone || prof.phone || '',
      zaloPhone: clean.workZalo || clean.workPhone || prof.zaloPhone || prof.phone || '',
      companyEmail: clean.workEmail || '',
      email: clean.workEmail || ''
    });
    const role = String(prof.role || prof.staffRole || '').trim().toLowerCase();
    const foldedTitle = foldVi(`${clean.title || ''} ${normContact.roleDisplay || ''}`);
    const isSalesProfile = role === 'sales'
      || role === 'ops_sales'
      || role === 'sale'
      || normContact.groupKey === 'sales_product'
      || /\bsales?\b|kinh doanh|nvkd/.test(foldedTitle);
    if (!isSalesProfile) continue;
    entries.push({
      staffId: normContact.staffId || sanitizeOpsText(prof.staffId || '', 24).toUpperCase(),
      name: normContact.name || clean.name || '',
      title: normContact.roleDisplay || formatPublicStaffTitle(clean.title, role || 'sales'),
      roleDisplay: normContact.roleDisplay || formatPublicStaffTitle(clean.title, role || 'sales'),
      branch: normContact.branch || clean.branch || '',
      branchCode: formatCanonicalBranchCode(prof.branchCode || normContact.branch || clean.branch || ''),
      branchShort: normContact.branchShort || '',
      workEmail: normContact.email,
      workPhone: normContact.phone || clean.workPhone || '',
      phoneRaw: normContact.phoneRaw || '',
      workZalo: normContact.zaloPhone || clean.workZalo || '',
      zaloUrl: normContact.zaloUrl || '',
      canCall: normContact.canCall,
      canZalo: normContact.canZalo,
      canEmail: normContact.canEmail
    });
  }
  return entries;
}

async function handleExportWorkDirectory(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const regDocId = getLockRegistryDocId(dataEnv);
  const [profiles, lockDoc] = await Promise.all([
    loadEnvStaffDocs(env, saToken, dataEnv, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId, fetcher).catch(() => null)
  ]);
  const lockRegistry = lockDoc?.data || { byEmail: {}, byUid: {} };
  const mergedProfiles = profiles.map((p) => mergeProfileWithLockRegistry(p, lockRegistry));
  const exported = exportCleanWorkDirectory(mergedProfiles, {
    topHotlineBlock: body?.topHotlineBlock
  });
  return jsonResponse({
    ok: true,
    dataEnv,
    ...exported
  }, 200, corsHeaders);
}

async function handleListSalesDirectory(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const regDocId = getLockRegistryDocId(dataEnv);
  const [profiles, lockDoc] = await Promise.all([
    loadEnvStaffDocs(env, saToken, dataEnv, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId, fetcher).catch(() => null)
  ]);
  const lockRegistry = lockDoc?.data || { byEmail: {}, byUid: {} };
  const mergedProfiles = profiles.map((p) => mergeProfileWithLockRegistry(p, lockRegistry));
  const sales = listPublicSalesDirectory(mergedProfiles);
  return jsonResponse({
    ok: true,
    dataEnv,
    total: sales.length,
    sales
  }, 200, corsHeaders);
}

async function handleHandoverReferralCode(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (actor?.isPersonaReadOnly === true || actor?.readOnly === true) {
    return jsonResponse({ ok: false, error: 'OPS_READ_ONLY_PERSONA', message: 'Chế độ chỉ đọc không cho phép bàn giao mã giới thiệu.' }, 403, corsHeaders);
  }
  const dataEnv = resolveTargetEnv(body, config);
  const fromStaffId = normalizeCanonicalStaffId(body?.fromStaffId || '');
  const toStaffId = normalizeCanonicalStaffId(body?.toStaffId || '');
  const rawCodeInput = sanitizeOpsText(body?.referralCode || body?.code || '', 40).toUpperCase();
  const code = rawCodeInput.replace(/[^A-Z0-9]/g, '');
  if (!fromStaffId || !toStaffId || fromStaffId === toStaffId) {
    return jsonResponse({ ok: false, error: 'INVALID_HANDOVER_STAFF_IDS' }, 400, corsHeaders);
  }
  if (!rawCodeInput || rawCodeInput !== code || !isValidStaffReferralCode(code)) {
    return jsonResponse({ ok: false, error: 'INVALID_REFERRAL_CODE' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason || 'Bàn giao mã giới thiệu', 120);
  const nowIso = new Date().toISOString();

  const out = await runFirestoreTransaction(env, saToken, async (tx) => {
    const fromName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, fromStaffId);
    const toName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, toStaffId);
    const snapMap = await tx.batchGet([fromName, toName]);
    const fromSnap = snapMap.get(fromName);
    const toSnap = snapMap.get(toName);
    if (!fromSnap?.exists || !toSnap?.exists) {
      throw Object.assign(new Error('STAFF_NOT_FOUND'), { status: 404, code: 'STAFF_NOT_FOUND' });
    }
    const fromData = fromSnap.data || {};
    const toData = toSnap.data || {};

    const nextFromHistory = updateReferralCodeHistory(fromData.referralCodeHistory || [], {
      staffId: fromStaffId,
      nowIso,
      reason,
      handedOverToStaffId: toStaffId,
      closeOnly: true
    });
    const nextToHistory = updateReferralCodeHistory(toData.referralCodeHistory || [], {
      staffId: toStaffId,
      nextCode: code,
      nowIso,
      reason,
      handedOverFromStaffId: fromStaffId
    });

    const nextFrom = {
      ...stripForbiddenStaffFields(fromData),
      staffId: fromStaffId,
      referralCode: fromData.referralCode === code ? '' : (fromData.referralCode || ''),
      referralCodeHistory: nextFromHistory,
      updatedAt: nowIso,
      updatedBy: actor.email
    };
    const nextTo = {
      ...stripForbiddenStaffFields(toData),
      staffId: toStaffId,
      referralCode: code,
      referralCodeHistory: nextToHistory,
      updatedAt: nowIso,
      updatedBy: actor.email
    };

    tx.set(OPS_COLLECTIONS.STAFF_PROFILES, fromStaffId, nextFrom);
    tx.set(OPS_COLLECTIONS.STAFF_PROFILES, toStaffId, nextTo);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'handover_referral_code',
      entityType: 'staff_profile',
      entityId: toStaffId,
      dataEnv,
      detail: { code, fromStaffId, toStaffId, reason }
    });
    return { fromStaff: nextFrom, toStaff: nextTo };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv,
    referralCode: code,
    fromStaff: sanitizeStaffProfileForActor(out.fromStaff, actor),
    toStaff: sanitizeStaffProfileForActor(out.toStaff, actor)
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
      if (!isValidStaffId(sid) || n.isHistoricalKey || n.readOnlyHistory) continue;
      const existingBlocked = existingMap.get(sid);
      if (existingBlocked && (existingBlocked.readOnlyHistory === true || isHistoricalDepartedNv024Row(existingBlocked))) {
        continue;
      }
      maxSeq = Math.max(maxSeq, parseStaffIdNum(sid));
      writeOps.push({
        kind: 'keep_code',
        staffId: sid,
        doc: {
          staffId: sid,
          stableKey: n.stableKey || sid,
          ...(n.webStaffUid ? { webStaffUid: n.webStaffUid } : {}),
          readOnlyHistory: false,
          isHistoricalKey: false,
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
      if (!isValidStaffId(n.staffId) || n.isHistoricalKey || n.readOnlyHistory) continue;
      const existing = existingMap.get(n.staffId) || {};
      if (existing.readOnlyHistory === true || isHistoricalDepartedNv024Row(existing)) continue;
      const mergedEmails = normalizeEmailArray(n.email, [...(existing.linkedEmails || []), n.email]);
      writeOps.push({
        kind: 'update_profile',
        staffId: n.staffId,
        doc: {
          ...stripForbiddenStaffFields(existing),
          staffId: n.staffId,
          ...(n.webStaffUid ? { webStaffUid: existing.webStaffUid || n.webStaffUid } : {}),
          readOnlyHistory: false,
          isHistoricalKey: false,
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

  // Immediately revoke all registered Web Push devices for locked account so 0 push leaks to locked staff
  let revokedPushDevicesCount = 0;
  if (isLock) {
    const revokeUids = Array.from(new Set([
      ...linkedUids,
      ...(profile.uid ? [String(profile.uid).trim()] : [])
    ].filter(Boolean)));
    const pushRevoke = await revokeUidPushDevices(
      env,
      saToken,
      {
        uids: revokeUids,
        emails: linkedEmails,
        staffId,
        reason: 'account_login_locked',
        actorEmail: actor.email
      },
      fetcher
    ).catch(() => ({ ok: false, deletedCount: 0 }));
    revokedPushDevicesCount = Number(pushRevoke?.deletedCount || 0);
  }

  const merged = mergeProfileWithLockRegistry(updatedProfile.nextProf, updatedProfile.regOut);
  return jsonResponse({
    ok: true,
    dataEnv,
    staffId,
    locked: isLock,
    minIatSec: nowSec,
    lockEntry,
    revokedPushDevicesCount,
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

  const preAction = String(body?.action || '').trim().toLowerCase();
  const bridgeSecretHdr = String(request.headers.get('X-TT-Bridge-Secret') || '').trim();
  const expectedBridgeSecret = String(env?.TT_BRIDGE_HMAC_SECRET || env?.OPS_BRIDGE_HMAC_SECRET || env?.OPS_GAS_WEBHOOK_SECRET || '').trim();
  if (
    (
      preAction === 'sync_staff_branches_from_sheet'
      || preAction === 'sync_public_directory_from_sheets'
      || preAction === 'sync_directory_from_sheets'
      || preAction === 'sync_phan_quyen_75'
      || preAction === 'sync_phan_quyen_76'
      || preAction === 'sync_phan_quyen_78'
      || preAction === 'sync_phan_quyen_85'
      || preAction === 'sync_phan_quyen_90'
      || preAction === 'sync_phan_quyen_91'
      || preAction === 'pull_pending_sheet_writeback'
      || preAction === 'ack_sheet_writeback'
    )
    && bridgeSecretHdr && expectedBridgeSecret && timingSafeEqualStr(bridgeSecretHdr, expectedBridgeSecret)
  ) {
    try {
      const saToken = await getSaToken(env, fetcher);
      const bridgeActor = { email: 'gas-staff-bridge@timestravel.vn', name: 'GAS Staff VP Bridge', staffRole: 'bridge_sync', isSuperAdmin: true, isBridgeSync: true };
      if (preAction === 'pull_pending_sheet_writeback') {
        return await handlePullPendingSheetWriteback(env, saToken, fetcher, corsHeaders);
      }
      if (preAction === 'ack_sheet_writeback') {
        return await handleAckSheetWriteback(env, saToken, body, fetcher, corsHeaders);
      }
      if (
        preAction === 'sync_phan_quyen_75'
        || preAction === 'sync_phan_quyen_76'
        || preAction === 'sync_phan_quyen_78'
        || preAction === 'sync_phan_quyen_85'
        || preAction === 'sync_phan_quyen_90'
        || preAction === 'sync_phan_quyen_91'
      ) {
        const config = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'live' }));
        const targetEnv = body?.targetEnv === 'pilot' ? 'pilot' : (config?.activeDataEnv === 'live' ? 'live' : 'live');
        return await handleSyncPhanQuyen75(env, saToken, bridgeActor, config, body, targetEnv, fetcher, corsHeaders);
      }
      return await handleSyncStaffBranchesFromSheet(env, saToken, bridgeActor, body, fetcher, corsHeaders);
    } catch (err) {
      const status = Number(err?.status) || 500;
      return jsonResponse({ ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR' }, status >= 400 && status < 600 ? status : 500, corsHeaders);
    }
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    const errHeaders = auth.clearCookieHeader
      ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader }
      : corsHeaders;
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();
  if (action === 'bootstrap' || action === 'actor_bootstrap' || action === 'me') {
    try {
      const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
      const liveSafetyGates = config?.liveSafetyGates || resolveLiveSafetyGates(config, config?.activeDataEnv);
      return jsonResponse({
        ok: true,
        actor: auth.actor,
        config,
        liveSafetyGates
      }, 200, corsHeaders);
    } catch (err) {
      const status = Number(err?.status) || 500;
      return jsonResponse(
        { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
        status >= 400 && status < 600 ? status : 500,
        corsHeaders
      );
    }
  }

  if (auth.actor?.canViewStaff !== true) {
    return jsonResponse(
      {
        ok: false,
        error: 'STAFF_ACCESS_DENIED',
        message: 'Tài khoản của bạn không có quyền truy cập mục Nhân viên nội bộ.'
      },
      403,
      corsHeaders
    );
  }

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
    if (action === 'preview_phan_quyen_diff') {
      return await handlePreviewPhanQuyenDiff(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'preview_phan_quyen_66') {
      return await handlePreviewPhanQuyen66(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'apply_phan_quyen_live') {
      return await handleApplyPhanQuyenLive(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (
      action === 'sync_phan_quyen_75'
      || action === 'sync_phan_quyen_76'
      || action === 'sync_phan_quyen_78'
      || action === 'sync_phan_quyen_85'
      || action === 'sync_phan_quyen_90'
      || action === 'sync_phan_quyen_91'
    ) {
      const resolvedEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
      return await handleSyncPhanQuyen75(env, auth.saToken, auth.actor, config, body, resolvedEnv, fetcher, corsHeaders);
    }
    if (action === 'get_founder_rbac_matrix') {
      return await handleGetFounderRbacMatrix(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'save_founder_staff_rbac') {
      return await handleSaveFounderStaffRbac(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'save_founder_directory_order') {
      return await handleSaveFounderDirectoryOrder(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'save_portal_admin_11_perms') {
      return await handleSavePortalAdmin11Perms(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'export_work_directory') {
      return await handleExportWorkDirectory(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'list_sales_directory' || action === 'sales_directory') {
      return await handleListSalesDirectory(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'handover_referral_code') {
      return await handleHandoverReferralCode(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (
      action === 'sync_staff_branches_from_sheet'
      || action === 'sync_public_directory_from_sheets'
      || action === 'sync_directory_from_sheets'
    ) {
      return await handleSyncStaffBranchesFromSheet(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'publish_public_directory') {
      return await handlePublishPublicDirectory(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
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

async function handlePublishPublicDirectory(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorManageStaffSync(actor)) {
    return jsonResponse({
      ok: false,
      error: 'STAFF_SYNC_FORBIDDEN',
      message: 'Tài khoản không có quyền xuất bản danh bạ công khai.'
    }, 403, corsHeaders);
  }
  const dataEnv = resolveTargetEnv(body, config);
  const regDocId = getLockRegistryDocId(dataEnv);
  const [profiles, lockDoc, privDirDoc, pubDirDoc] = await Promise.all([
    loadEnvStaffDocs(env, saToken, dataEnv, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId, fetcher).catch(() => null),
    fsGetDoc(env, saToken, 'portal_private', 'directory', fetcher).catch(() => null),
    fsGetDoc(env, saToken, 'portal_public', 'directory', fetcher).catch(() => null)
  ]);

  const lockRegistry = lockDoc?.data || { byEmail: {}, byUid: {} };
  const mergedProfiles = profiles.map((p) => mergeProfileWithLockRegistry(p, lockRegistry));
  const parseDir = (doc) => {
    if (!doc?.data || typeof doc.data.json !== 'string') return null;
    try { return JSON.parse(doc.data.json); } catch { return null; }
  };
  const baseDir = parseDir(privDirDoc) || parseDir(pubDirDoc) || {};
  const existingByName = new Map();
  if (Array.isArray(baseDir.staff)) {
    for (const s of baseDir.staff) {
      const k = normalizeFoldedStaffName(s?.name || s?.fullName || '');
      if (k) existingByName.set(k, s);
    }
  }

  const rawStaffList = mergedProfiles.map((p) => {
    const k = normalizeFoldedStaffName(p.fullName || p.name || '');
    const prev = k ? (existingByName.get(k) || {}) : {};
    // T29-M07: NEVER fallback to loginEmail (p.email) as public directory contact email!
    // Only use explicitly verified business contact email (workEmail / companyEmail / verifiedWorkEmail).
    const rawVerifiedEmail = sanitizeOpsText(p.verifiedWorkEmail || p.companyEmail || p.workEmail || '', 160).toLowerCase();
    const verifiedContactEmail = isVerifiedBusinessContactEmail(rawVerifiedEmail) ? rawVerifiedEmail : '';
    return {
      ...p,
      name: p.fullName || p.name || prev.name || '',
      role: p.title || p.role || prev.role || '',
      phone: p.workPhone || p.phone || prev.phone || '',
      zaloPhone: p.workZalo || p.workPhone || p.zaloPhone || prev.zaloPhone || '',
      loginEmail: sanitizeOpsText(p.loginEmail || p.klvEmail || p.email || '', 160).toLowerCase(),
      verifiedWorkEmail: verifiedContactEmail,
      companyEmail: verifiedContactEmail,
      email: verifiedContactEmail,
      facebook: prev.facebook || ''
    };
  });

  const nextDirObj = buildPublicDirectoryPayload(rawStaffList, baseDir, {
    ensureVerifiedActiveStaff: body?.ensureVerifiedActiveStaff !== false
  });
  const nowIso = new Date().toISOString();
  const payloadStr = JSON.stringify(nextDirObj);

  await fsPatchDoc(env, saToken, 'portal_private', 'directory', {
    json: payloadStr,
    updatedAt: nowIso,
    updatedBy: actor.email
  }, ['json', 'updatedAt', 'updatedBy'], fetcher);

  if (pubDirDoc?.data) {
    await fsPatchDoc(env, saToken, 'portal_public', 'directory', {
      json: payloadStr,
      updatedAt: nowIso
    }, ['json', 'updatedAt'], fetcher);
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    publishedPrivateDirectory: true,
    activeStaffCount: nextDirObj.staff.length,
    hiddenInactiveCount: Math.max(0, mergedProfiles.length - nextDirObj.staff.length),
    directory: nextDirObj
  }, 200, corsHeaders);
}

async function handlePreviewPhanQuyen66(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const existingProfiles = await loadEnvStaffDocs(env, saToken, dataEnv, fetcher);
  const liveSyncLocked = config?.phanQuyenLiveSyncLocked !== false || config?.phanQuyenLiveSyncApproved !== true;

  let rawSheetValues = Array.isArray(body?.values) ? body.values : null;
  let sourceMode = rawSheetValues ? 'inline_values' : '';
  let sheetId = cleanOpsDocId(body?.sheetId || env?.STAFF_MASTER_SHEET_ID || STAFF_SHEET_ID_DEFAULT, 80) || STAFF_SHEET_ID_DEFAULT;
  let tabTitle = PHAN_QUYEN_TAB_NAME;

  if (!rawSheetValues && Array.isArray(body?.rows) && body.rows.length > 0) {
    sourceMode = 'inline_rows';
    const diff = buildPhanQuyenDiffPreview(body.rows, existingProfiles, {
      headers: Array.isArray(body?.headers) ? body.headers : [],
      is66Col: true,
      schemaVersion: 'phan_quyen_66col_a_bn'
    });
    return jsonResponse({
      ok: true,
      dataEnv,
      sourceMode,
      sheetId,
      tabTitle,
      liveSyncLocked,
      liveSyncLockCode: liveSyncLocked ? RBAC_LIVE_SYNC_LOCK_CODE : '',
      explainTabGid: PHAN_QUYEN_EXPLAIN_TAB_GID,
      explainTabName: PHAN_QUYEN_EXPLAIN_TAB_NAME,
      headerRowNumber: 4,
      rescuedRows: diff.rows.filter((r) => r.rescuedAboveHeader),
      semanticStoppedAtRow: null,
      columns: PHAN_QUYEN_66_COLUMNS,
      ...diff
    }, 200, corsHeaders);
  }

  if (!rawSheetValues && body?.source !== 'staging') {
    try {
      const sheetsTok = await getCachedGoogleSaAccessToken(env, SHEETS_READ_SCOPES[0], fetcher);
      const metaRes = await fetcher(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets(properties(title,sheetId))`, {
        headers: { Authorization: `Bearer ${sheetsTok}` }
      });
      if (metaRes.ok) {
        const metaJson = await metaRes.json();
        const sheets = Array.isArray(metaJson?.sheets) ? metaJson.sheets : [];
        const pqTab = sheets.find((s) => String(s?.properties?.sheetId || '') === PHAN_QUYEN_TAB_GID)
          || sheets.find((s) => /^phan\s*quyen$/i.test(foldVi(s?.properties?.title || '')));
        if (pqTab?.properties?.title) tabTitle = String(pqTab.properties.title).trim();
        const rangeRef = `'${tabTitle}'!A1:ZZ120`;
        const valRes = await fetcher(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(rangeRef)}`, {
          headers: { Authorization: `Bearer ${sheetsTok}` }
        });
        if (valRes.ok) {
          const valJson = await valRes.json();
          rawSheetValues = Array.isArray(valJson?.values) ? valJson.values : [];
          sourceMode = 'google_sheets_readonly';
        }
      }
    } catch {
      rawSheetValues = null;
    }
  }

  if (!rawSheetValues) {
    const stagingDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, STAFF_STAGING_DOC_ID, fetcher).catch(() => null);
    const stRows = Array.isArray(stagingDoc?.data?.rows) ? stagingDoc.data.rows : [];
    const stHeaders = Array.isArray(stagingDoc?.data?.headers) ? stagingDoc.data.headers : [];
    const diff = buildPhanQuyenDiffPreview(stRows, existingProfiles, {
      headers: stHeaders,
      is66Col: true,
      schemaVersion: 'phan_quyen_66col_a_bn'
    });
    return jsonResponse({
      ok: true,
      dataEnv,
      sourceMode: 'staging_fallback',
      sheetId,
      tabTitle,
      liveSyncLocked,
      liveSyncLockCode: liveSyncLocked ? RBAC_LIVE_SYNC_LOCK_CODE : '',
      explainTabGid: PHAN_QUYEN_EXPLAIN_TAB_GID,
      explainTabName: PHAN_QUYEN_EXPLAIN_TAB_NAME,
      headerRowNumber: 4,
      rescuedRows: diff.rows.filter((r) => r.rescuedAboveHeader),
      semanticStoppedAtRow: null,
      columns: PHAN_QUYEN_66_COLUMNS,
      ...diff
    }, 200, corsHeaders);
  }

  // v6.11.24: Auto-upgrade preview to 76-column A:BX parser whenever sheet has >= 70 columns
  // Fixes all 5 legacy 66-col preview bugs: missing 10 cols BO:BX, 7 false missing-email warnings,
  // NV015 Ha Nhan 0 flags, NV028 Xuan TẠM NGHỈ shown as ĐÃ NGHỈ, and stale "Chưa đồng bộ" banner.
  const maxRowCols = rawSheetValues.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0);
  const latestLiveSyncedAt = existingProfiles
    .map((p) => String(p?.syncedFromSheetAt || '').trim())
    .filter(Boolean)
    .sort()
    .pop() || '';
  const liveSyncActive = Boolean(latestLiveSyncedAt);

  if (maxRowCols >= 70) {
    const parsed76 = parsePhanQuyen75SheetValues(rawSheetValues);
    const allFlagDefs = [...PHAN_QUYEN_75_CHILD_FLAGS, ...PHAN_QUYEN_75_SPECIAL_FLAGS];
    const totalFlagsCount = allFlagDefs.length;
    const previewRows = parsed76.rows.map((r) => {
      const eff = r.effectivePermissions || {};
      const grantedKeys = [];
      for (const def of allFlagDefs) {
        if (eff[def.key] === true) {
          grantedKeys.push(`${def.label} (${def.col})`);
        }
      }
      if (eff.canViewPersonalReports === true && !grantedKeys.some((k) => k.includes('(I)'))) {
        grantedKeys.push('Báo cáo cá nhân (I)');
      }
      const statusLabel = r.isPaused
        ? 'TẠM NGHỈ'
        : (r.isDeparted || r.isFrozenHist ? 'ĐÃ NGHỈ' : (r.status || 'ĐANG LÀM'));
      return {
        rowNumber: r.sheetRowNumber,
        rescuedAboveHeader: r.rescuedAboveHeader === true,
        staffId: r.staffId,
        stableKey: r.stableKey,
        fullName: r.fullName,
        title: r.title,
        department: r.department,
        branchLabel: r.branchLabel || r.branch,
        branchCode: r.branchCode,
        status: statusLabel,
        employmentStatus: r.employmentStatus,
        isWorking: r.isWorking,
        isPaused: r.isPaused,
        isDeparted: r.isDeparted,
        isFrozenHist: r.isFrozenHist,
        chotQuyen: r.chotQuyen === true || r.isApprovedS === true,
        crossTabStatusConflict: r.crossTabStatusConflict === true,
        reconcileErrors: r.reconcileErrors || '',
        canCreateDisbursementProposal: eff.canCreateDisbursementProposal === true,
        canClassifyCashflow: eff.canClassifyCashflow === true,
        email: r.klvEmail || r.ctvEmail || '',
        klvEmail: r.klvEmail || '',
        ctvEmail: r.ctvEmail || '',
        companyEmail: r.companyEmail || '',
        supportEmail: r.supportEmail || '',
        needsEmailSupplement: Boolean(r.isWorking && !r.klvEmail),
        layoutRole: r.layoutRole || '',
        orderScope: r.orderScope || '',
        dataScope: r.dataScope || 'own',
        grantedCount: grantedKeys.length,
        totalFlagsCount,
        grantedKeys
      };
    });

    const summary76 = {
      total: previewRows.length,
      verifiedActive: previewRows.filter((r) => r.isWorking && r.chotQuyen).length,
      needsEmailSupplementCount: previewRows.filter((r) => r.needsEmailSupplement).length,
      crossTabStatusConflictCount: previewRows.filter((r) => r.crossTabStatusConflict).length,
      pausedCount: previewRows.filter((r) => r.isPaused).length,
      historicalKeyCount: previewRows.filter((r) => r.isDeparted || r.isFrozenHist).length,
      departed: previewRows.filter((r) => r.isDeparted || r.isFrozenHist).length
    };

    const columnDescriptors76 = (parsed76.hasLiveCmHeader
      ? PHAN_QUYEN_91_COLUMNS
      : (parsed76.hasLiveChClHeaders
        ? PHAN_QUYEN_90_COLUMNS
        : (parsed76.hasLiveCaCgHeaders ? PHAN_QUYEN_85_COLUMNS : PHAN_QUYEN_75_COLUMNS))
    ).map((c) => ({
      ...c,
      detectedHeader: parsed76.headerMap?.headerByCol?.[c.col] || c.header
    }));
    const actualColCount = Math.max(columnDescriptors76.length, parsed76.headerMap?.columnCount || 78);

    return jsonResponse({
      ok: true,
      dataEnv,
      sourceMode,
      sheetId,
      tabTitle,
      range: actualColCount >= 91
        ? PHAN_QUYEN_91_RANGE
        : (actualColCount >= 90
          ? PHAN_QUYEN_90_RANGE
          : (actualColCount >= 85 ? PHAN_QUYEN_85_RANGE : (actualColCount >= 78 ? 'A:BZ' : (actualColCount >= 76 ? 'A:BX' : 'A:BW')))),
      columnCount: actualColCount,
      schemaVersion: actualColCount >= 91
        ? PHAN_QUYEN_SCHEMA_VERSION_91
        : (actualColCount >= 90
          ? PHAN_QUYEN_SCHEMA_VERSION_90
          : (actualColCount >= 85 ? PHAN_QUYEN_SCHEMA_VERSION_85 : (actualColCount >= 78 ? 'phan_quyen_78col_a_bz' : (actualColCount >= 76 ? 'phan_quyen_76col_a_bx' : 'phan_quyen_75col_a_bw')))),
      liveSyncActive,
      lastLiveSyncedAt: latestLiveSyncedAt,
      liveSyncLocked: liveSyncActive ? false : liveSyncLocked,
      liveSyncLockCode: (!liveSyncActive && liveSyncLocked) ? RBAC_LIVE_SYNC_LOCK_CODE : '',
      explainTabGid: PHAN_QUYEN_EXPLAIN_TAB_GID,
      explainTabName: PHAN_QUYEN_EXPLAIN_TAB_NAME,
      headerRowNumber: parsed76.headerRowNumber,
      rescuedRows: parsed76.rescuedRows.map((r) => ({
        rowNumber: r.sheetRowNumber,
        staffId: r.staffId,
        fullName: r.fullName,
        title: r.title,
        branchCode: r.branchCode,
        needsEmailSupplement: Boolean(r.isWorking && !r.klvEmail),
        autoCreateAccount: false
      })),
      semanticStoppedAtRow: parsed76.semanticStoppedAtRow,
      ignoredTrailingRowsCount: parsed76.ignoredTrailingRowsCount,
      columns: columnDescriptors76,
      summary: summary76,
      rows: previewRows
    }, 200, corsHeaders);
  }

  const parsed66 = parsePhanQuyen66SheetValues(rawSheetValues);
  const diff = buildPhanQuyenDiffPreview(parsed66.rows, existingProfiles, {
    is66Col: true,
    schemaVersion: 'phan_quyen_66col_a_bn'
  });

  const columnDescriptors = PHAN_QUYEN_66_COLUMNS.map((c) => ({
    ...c,
    detectedHeader: parsed66.headerMap?.headerByCol?.[c.col] || c.header
  }));

  return jsonResponse({
    ok: true,
    dataEnv,
    sourceMode,
    sheetId,
    tabTitle,
    liveSyncLocked,
    liveSyncLockCode: liveSyncLocked ? RBAC_LIVE_SYNC_LOCK_CODE : '',
    explainTabGid: PHAN_QUYEN_EXPLAIN_TAB_GID,
    explainTabName: PHAN_QUYEN_EXPLAIN_TAB_NAME,
    headerRowNumber: parsed66.headerRowNumber,
    rescuedRows: parsed66.rescuedRows.map((r) => ({
      rowNumber: r.sheetRowNumber,
      staffId: r.staffId,
      fullName: r.fullName,
      title: r.title,
      branchCode: r.branchCode,
      needsEmailSupplement: r.needsEmailSupplement,
      autoCreateAccount: false
    })),
    semanticStoppedAtRow: parsed66.semanticStoppedAtRow,
    ignoredTrailingRowsCount: parsed66.ignoredTrailingRowsCount,
    columns: columnDescriptors,
    ...diff
  }, 200, corsHeaders);
}

/**
 * Pure 1:1 builder converting a parsed 75/78/85/90-column PHÂN QUYỀN row into a deterministic
 * portal_admins document where EVERY ticked flag is explicitly true and EVERY unticked flag is explicitly false.
 * Includes Column-Width Shrink Guard (Zero-Wipe): if an older 78-col GAS payload omits CA:CG (or CH:CL),
 * previously synced attendance/payroll permissions on `existingAdmin` are strictly preserved!
 * ALWAYS keeps canonical `rbacSource = 'phan_quyen_75col_a_bw'` (PHAN_QUYEN_CANONICAL_RBAC_SOURCE).
 */
export function buildPortalAdminRecordFromPhanQuyen75Row(parsedRow = {}, existingAdmin = null, nowIso = new Date().toISOString()) {
  const r = parsedRow && typeof parsedRow === 'object' ? parsedRow : {};
  const prev = existingAdmin && typeof existingAdmin === 'object' ? existingAdmin : null;
  const prevPerms = prev?.permissions && typeof prev.permissions === 'object' ? prev.permissions : {};
  const email = String(r.klvEmail || r.email || '').trim().toLowerCase();
  const isProtected = isAutoRevokeProtectedEmail(email);
  const eff = (r.effectivePermissions && typeof r.effectivePermissions === 'object') ? r.effectivePermissions : {};
  const grp = (r.effectiveGroups && typeof r.effectiveGroups === 'object') ? r.effectiveGroups : {};

  // Column-Width Shrink Guard (Zero-Wipe): preserve existing CA:CG if incoming payload omitted CA:CG headers
  const zeroWipeWarnings = [];
  const incomingHasCaCg = r.hasLiveCaCgHeaders === true;
  const prevHasCaCg = Boolean(
    prev && (
      Number(prev.rbacColumnCount || 0) >= PHAN_QUYEN_85_COL_COUNT
      || prev.hasLiveCaCgHeaders === true
      || (prev.attendanceViewScope && prev.attendanceViewScope !== 'none')
      || (prevPerms.attendanceViewScope && prevPerms.attendanceViewScope !== 'none')
      || prev.canMarkAttendance === true
      || prev.canReconcileAttendance === true
      || prev.canCloseCompanyAttendance === true
      || prev.canAdjustAnnualLeave === true
      || (prev.attendanceOffice && prev.attendanceOffice !== 'NONE')
    )
  );
  const preservePrevCaCg = Boolean(!incomingHasCaCg && prevHasCaCg);
  if (preservePrevCaCg) {
    zeroWipeWarnings.push('ZERO_WIPE_PRESERVED_CA_CG_PARTIAL_PAYLOAD');
  }

  const incomingHasChCl = r.hasLiveChClHeaders === true;
  const prevHasLiveChCl = Boolean(
    prev && (
      prev.payrollRbacSource === 'sheet_ch_cl'
      || prev.payrollPermissionSource === 'sheet_ch_cl'
      || prevPerms.payrollRbacSource === 'sheet_ch_cl'
      || Number(prev.rbacColumnCount || 0) >= PHAN_QUYEN_90_COL_COUNT
      || prev.hasLiveChClHeaders === true
    )
  );
  const preservePrevChCl = Boolean(!incomingHasChCl && prevHasLiveChCl);
  if (preservePrevChCl) {
    zeroWipeWarnings.push('ZERO_WIPE_PRESERVED_CH_CL_PARTIAL_PAYLOAD');
  }

  const incomingHasCm = Boolean(
    r.hasLiveCmHeader === true
    || r.canCancelRefundOrder !== undefined
    || eff.canCancelRefundOrder !== undefined
    || eff.col_CM !== undefined
  );
  const prevHasLiveCm = Boolean(
    prev && (
      prev.hasLiveCmHeader === true
      || prevPerms.hasLiveCmHeader === true
      || Number(prev.rbacColumnCount || 0) >= PHAN_QUYEN_91_COL_COUNT
      || typeof prev.canCancelRefundOrder === 'boolean'
      || typeof prevPerms.col_CM === 'boolean'
    )
  );
  const preservePrevCm = Boolean(!incomingHasCm && prevHasLiveCm);
  if (preservePrevCm) {
    zeroWipeWarnings.push('ZERO_WIPE_PRESERVED_CM_PARTIAL_PAYLOAD');
  }
  const resolvedHasCm = incomingHasCm || preservePrevCm;
  const canCancelRefundOrder = resolvedHasCm
    ? (preservePrevCm
      ? Boolean(prev.canCancelRefundOrder === true || prevPerms.canCancelRefundOrder === true || prevPerms.col_CM === true)
      : Boolean(r.canCancelRefundOrder ?? eff.canCancelRefundOrder ?? eff.col_CM))
    : undefined;

  const attendanceViewScope = preservePrevCaCg
    ? normalizeAttendanceViewScope(prev.attendanceViewScope ?? prevPerms.attendanceViewScope ?? prevPerms.col_CA)
    : normalizeAttendanceViewScope(r.attendanceViewScope ?? eff.attendanceViewScope ?? eff.col_CA);
  const canMarkAttendance = preservePrevCaCg
    ? Boolean(prev.canMarkAttendance === true || prevPerms.canMarkAttendance === true || prevPerms.col_CB === true)
    : Boolean(r.canMarkAttendance ?? eff.canMarkAttendance);
  const attendanceMarkOffice = canMarkAttendance
    ? normalizeAttendanceMarkOfficeCode(
      preservePrevCaCg
        ? (prev.attendanceMarkOffice ?? prevPerms.attendanceMarkOffice ?? prevPerms.col_CC)
        : (r.attendanceMarkOffice ?? eff.attendanceMarkOffice ?? eff.col_CC)
    )
    : '';
  const canReconcileAttendance = preservePrevCaCg
    ? Boolean(prev.canReconcileAttendance === true || prevPerms.canReconcileAttendance === true || prevPerms.col_CD === true)
    : Boolean(r.canReconcileAttendance ?? eff.canReconcileAttendance);
  const canCloseCompanyAttendance = preservePrevCaCg
    ? Boolean(prev.canCloseCompanyAttendance === true || prevPerms.canCloseCompanyAttendance === true || prevPerms.col_CE === true)
    : Boolean(r.canCloseCompanyAttendance ?? eff.canCloseCompanyAttendance);
  const canAdjustAnnualLeave = preservePrevCaCg
    ? Boolean(prev.canAdjustAnnualLeave === true || prevPerms.canAdjustAnnualLeave === true || prevPerms.col_CF === true)
    : Boolean(r.canAdjustAnnualLeave ?? eff.canAdjustAnnualLeave);
  const attendanceOffice = preservePrevCaCg
    ? normalizeAttendanceOfficeCode(prev.attendanceOffice ?? prevPerms.attendanceOffice ?? prevPerms.col_CG)
    : normalizeAttendanceOfficeCode(r.attendanceOffice ?? eff.attendanceOffice ?? eff.col_CG);
  const costCenterOffice = normalizeCostCenterOfficeCode(
    r.costCenterOffice ?? r.branchCode ?? r.branch ?? prev?.costCenterOffice ?? prev?.branchCode
  );

  const payrollRbacSource = preservePrevChCl
    ? 'sheet_ch_cl'
    : String(r.payrollRbacSource || r.payrollPermissionSource || eff.payrollRbacSource || 'fallback_1254');
  const canViewCompanyPayroll = preservePrevChCl
    ? Boolean(prev.canViewCompanyPayroll === true || prevPerms.canViewCompanyPayroll === true || prevPerms.col_CH === true)
    : Boolean(r.canViewCompanyPayroll ?? eff.canViewCompanyPayroll);
  const canManagePayrollRules = preservePrevChCl
    ? Boolean(prev.canManagePayrollRules === true || prevPerms.canManagePayrollRules === true || prevPerms.col_CI === true)
    : Boolean(r.canManagePayrollRules ?? eff.canManagePayrollRules);
  const canDraftPayroll = preservePrevChCl
    ? Boolean(prev.canDraftPayroll === true || prevPerms.canDraftPayroll === true || prevPerms.col_CJ === true)
    : Boolean(r.canDraftPayroll ?? eff.canDraftPayroll);
  const canClosePayroll = preservePrevChCl
    ? Boolean(prev.canClosePayroll === true || prevPerms.canClosePayroll === true || prevPerms.col_CK === true)
    : Boolean(r.canClosePayroll ?? eff.canClosePayroll);
  const canViewPersonalPayslip = preservePrevChCl
    ? Boolean(prev.canViewPersonalPayslip === true || prev.canViewOwnPayslip === true || prevPerms.canViewPersonalPayslip === true || prevPerms.col_CL === true)
    : Boolean(r.canViewPersonalPayslip ?? r.canViewOwnPayslip ?? eff.canViewPersonalPayslip);

  const permissions = {
    canLoginKlv: isProtected ? true : Boolean(r.loginAllowed),
    ops_access: isProtected ? true : Boolean(r.loginAllowed),
    ops_orders: Boolean(eff.canCreateEditOrder),
    ops_finance: Boolean(eff.canCreateReceiptVoucher || eff.canCreatePaymentVoucher || eff.canReconcileBank),
    ops_commissions: Boolean(eff.canApproveCommission),
    ops_suppliers: Boolean(eff.canCreateEditSupplier || eff.canEditPriceMapping),
    ops_vat_only: Boolean(eff.canManageVatInvoice && !eff.canCreatePaymentVoucher && !eff.canCreateEditOrder),
    ops_payment_only: Boolean(eff.canManagePaymentUnc && !eff.canCreatePaymentVoucher && !eff.canCreateEditOrder),
    canViewPersonalReports: Boolean(eff.canViewPersonalReports),
    canUsePersonalCrm: Boolean(eff.canUsePersonalCrm),
    canReadCompanyCrm: Boolean(eff.canReadCompanyCrm),
    canManageMasterCrm: Boolean(eff.canManageMasterCrm),
    canRequestVatInvoice: Boolean(eff.canRequestVatInvoice),
    canCreateDisbursementProposal: Boolean(eff.canCreateDisbursementProposal),
    canClassifyCashflow: Boolean(eff.canClassifyCashflow),
    col_BO: Boolean(eff.canUsePersonalCrm),
    col_BP: Boolean(eff.canReadCompanyCrm),
    col_BW: Boolean(eff.canManageMasterCrm),
    col_BX: Boolean(eff.canRequestVatInvoice),
    col_BY: Boolean(eff.canCreateDisbursementProposal),
    col_BZ: Boolean(eff.canClassifyCashflow),
    attendanceViewScope,
    col_CA: attendanceViewScope,
    canMarkAttendance,
    col_CB: canMarkAttendance,
    attendanceMarkOffice,
    col_CC: attendanceMarkOffice,
    canReconcileAttendance,
    col_CD: canReconcileAttendance,
    canCloseCompanyAttendance,
    col_CE: canCloseCompanyAttendance,
    canAdjustAnnualLeave,
    col_CF: canAdjustAnnualLeave,
    attendanceOffice,
    col_CG: attendanceOffice,
    costCenterOffice,
    payrollRbacSource,
    payrollPermissionSource: payrollRbacSource,
    canViewCompanyPayroll,
    col_CH: canViewCompanyPayroll,
    canManagePayrollRules,
    col_CI: canManagePayrollRules,
    canDraftPayroll,
    col_CJ: canDraftPayroll,
    canClosePayroll,
    col_CK: canClosePayroll,
    canViewPersonalPayslip,
    canViewOwnPayslip: canViewPersonalPayslip,
    col_CL: canViewPersonalPayslip,
    hasLiveCmHeader: resolvedHasCm,
    ...(resolvedHasCm ? { canCancelRefundOrder, col_CM: canCancelRefundOrder, canApproveCancel: canCancelRefundOrder } : {}),
    canManageConnectionSecrets: false,
    canSyncLiveRbac: false
  };

  for (const g of PHAN_QUYEN_75_GROUP_COLS) {
    permissions[`grp_${g.col}`] = Boolean(grp[g.col]);
  }
  for (const c of PHAN_QUYEN_75_CHILD_FLAGS) {
    const val = Boolean(eff[c.key]);
    permissions[c.key] = val;
    permissions[`col_${c.col}`] = val;
  }
  for (const s of PHAN_QUYEN_75_SPECIAL_FLAGS) {
    const val = Boolean(eff[s.key]);
    permissions[s.key] = val;
    permissions[`col_${s.col}`] = val;
  }

  // v6.11.47: Strict 1:1 mapping of ALL 11 CTV Portal permissions (AT..BD gated by J/K/L/M/R; BB independent)
  const topLevelLegacyPerms = {};
  for (const m of CTV_11_PERM_TO_PHAN_QUYEN_MAP) {
    const val = Boolean(eff[m.effKey]);
    permissions[m.ctvKey] = val;
    topLevelLegacyPerms[`perm_${m.ctvKey}`] = val;
  }

  const foldedLayout = foldVi(r.layoutRole || '');
  const foldedTitle = foldVi(r.title || '');
  // v6.11.15 (Gap #2 fix): NEVER fallback to 'sales' when Y is empty or "Chờ xác nhận" -> default 'pending'!
  let staffRole = 'pending';
  if (foldedLayout.includes('cho xac nhan') || foldedLayout.includes('cho duyet')) {
    staffRole = 'pending';
  } else if (foldedLayout.includes('quan tri toi cao') || foldedLayout.includes('founder')) {
    staffRole = 'founder';
  } else if (foldedTitle === 'ceo' || foldedLayout === 'ceo') {
    staffRole = 'ceo';
  } else if (foldedLayout.includes('ke toan tong hop')) {
    staffRole = 'accountant_general';
  } else if (foldedLayout.includes('ke toan thanh toan')) {
    staffRole = 'accountant_payment';
  } else if (foldedLayout.includes('ke toan thue')) {
    staffRole = 'accountant_tax';
  } else if (foldedLayout.includes('quan ly sales') || foldedLayout.includes('quan ly')) {
    staffRole = 'manager';
  } else if (foldedLayout.includes('dieu hanh')) {
    staffRole = 'operator';
  } else if (foldedLayout.includes('san pham')) {
    staffRole = 'product';
  } else if (foldedLayout.includes('sales')) {
    staffRole = 'sales';
  } else if (foldedTitle) {
    if (foldedTitle.includes('founder')) staffRole = 'founder';
    else if (foldedTitle === 'ceo') staffRole = 'ceo';
    else if (foldedTitle.includes('ke toan tong hop')) staffRole = 'accountant_general';
    else if (foldedTitle.includes('ke toan thanh toan') || foldedTitle.includes('agm')) staffRole = 'accountant_payment';
    else if (foldedTitle.includes('ke toan thue')) staffRole = 'accountant_tax';
    else if (foldedTitle.includes('assistant director') || /\bados\b/.test(foldedTitle)) staffRole = 'sales';
    else if (foldedTitle.includes('director') || foldedTitle.includes('sales manager')) staffRole = 'manager';
    else if (foldedTitle === 'op' || foldedTitle.includes('tour operator')) staffRole = 'operator';
    else if (foldedTitle.includes('sales')) staffRole = 'sales';
  }

  // v6.11.65 (Item #13): Hard separation between Phuong Linh's 2 emails (ADOS = sales own vs AGM = accountant_payment)
  // Keeps ALL 17 Attendance/Duty/Payroll fields intact on ados@ while stripping payment-only flags.
  const isPhuongLinhAdosEmail = email === 'ados@timestravel.vn';
  const isPhuongLinhAgmEmail = email === 'agm.timestravel@gmail.com' || email.startsWith('agm.');
  if (isPhuongLinhAdosEmail) {
    staffRole = 'sales';
    permissions.ops_payment_only = false;
    permissions.canManagePaymentUnc = false;
    permissions.col_BL = false;
  } else if (isPhuongLinhAgmEmail) {
    staffRole = 'accountant_payment';
  }

  const resolvedHasChCl = incomingHasChCl || preservePrevChCl;
  const resolvedHasCaCg = incomingHasCaCg || preservePrevCaCg;
  const resolvedColCount = resolvedHasCm
    ? PHAN_QUYEN_91_COL_COUNT
    : (resolvedHasChCl
      ? PHAN_QUYEN_90_COL_COUNT
      : (resolvedHasCaCg ? PHAN_QUYEN_85_COL_COUNT : PHAN_QUYEN_78_COL_COUNT));
  const resolvedSchemaVersion = resolvedHasCm
    ? PHAN_QUYEN_SCHEMA_VERSION_91
    : (resolvedHasChCl
      ? PHAN_QUYEN_SCHEMA_VERSION_90
      : (resolvedHasCaCg ? PHAN_QUYEN_SCHEMA_VERSION_85 : 'phan_quyen_78col_a_bz'));

  const active = isProtected ? true : Boolean(r.loginAllowed && r.isWorking && !r.isPaused && !r.isDeparted);
  return {
    ...(prev || {}),
    ...topLevelLegacyPerms,
    email,
    staffId: r.staffId || '',
    stableKey: r.stableKey || r.staffId || '',
    name: r.fullName || prev?.name || '',
    displayName: r.fullName || prev?.displayName || '',
    title: r.title || '',
    department: r.department || '',
    branch: r.branchLabel || r.branch || '',
    branchCode: r.branchCode || '',
    costCenterOffice,
    staffRole,
    layoutRole: r.layoutRole || '',
    orderScope: r.orderScope || '',
    dataScope: isPhuongLinhAdosEmail ? 'own' : (r.dataScope || (active ? 'own' : 'none')),
    attendanceViewScope,
    canMarkAttendance,
    attendanceMarkOffice,
    canReconcileAttendance,
    canCloseCompanyAttendance,
    canAdjustAnnualLeave,
    attendanceOffice,
    canViewDutySchedule: Boolean(eff.canViewDutySchedule),
    canManageDutySchedule: Boolean(eff.canManageDutySchedule),
    payrollRbacSource,
    payrollPermissionSource: payrollRbacSource,
    canViewCompanyPayroll,
    canManagePayrollRules,
    canDraftPayroll,
    canClosePayroll,
    canViewPersonalPayslip,
    canViewOwnPayslip: canViewPersonalPayslip,
    hasLiveCaCgHeaders: resolvedHasCaCg,
    hasLiveChClHeaders: resolvedHasChCl,
    hasLiveCmHeader: resolvedHasCm,
    ...(resolvedHasCm ? { canCancelRefundOrder, canApproveCancel: canCancelRefundOrder } : {}),
    ...(zeroWipeWarnings.length ? { zeroWipeWarnings } : {}),
    status: r.status || '',
    employmentStatus: r.employmentStatus || (active ? 'active' : 'paused'),
    active,
    paused: Boolean(r.isPaused),
    departed: Boolean(r.isDeparted),
    loginLocked: !active,
    crossTabStatusConflict: Boolean(r.crossTabStatusConflict),
    reconcileErrors: sanitizeOpsText(r.reconcileErrors || '', 400),
    rbacSource: PHAN_QUYEN_CANONICAL_RBAC_SOURCE,
    rbacSchemaVersion: resolvedSchemaVersion,
    rbacColumnCount: resolvedColCount,
    permissions,
    rbacSyncedFromSheetAt: nowIso,
    updatedAt: nowIso
  };
}

const NV007_PRIMARY_EMAIL = 'ados@timestravel.vn';
const NV007_MIRROR_EMAIL = 'agm.timestravel@gmail.com';
const FOUNDER_PRIMARY_KLV_EMAIL = 'founder@timestravel.vn';
const FOUNDER_MIRROR_CTV_EMAIL = 'book.timestravel@gmail.com';

export function resolveFounderPairMirrorTarget(staffId = '', klvEmail = '', ctvEmail = '') {
  const sid = String(staffId || '').trim().toUpperCase();
  const klv = String(klvEmail || '').trim().toLowerCase();
  const ctv = String(ctvEmail || '').trim().toLowerCase();
  if (
    klv === FOUNDER_PRIMARY_KLV_EMAIL
    && (ctv === FOUNDER_MIRROR_CTV_EMAIL || sid === 'NV001')
  ) {
    return FOUNDER_MIRROR_CTV_EMAIL;
  }
  if (
    klv === FOUNDER_MIRROR_CTV_EMAIL
    && (ctv === FOUNDER_PRIMARY_KLV_EMAIL || sid === 'NV001')
  ) {
    return FOUNDER_PRIMARY_KLV_EMAIL;
  }
  return '';
}

export function buildFounderPairMirrorAdminDoc(primaryAdminDoc = {}, existingMirror = null, mirrorEmail = FOUNDER_MIRROR_CTV_EMAIL, nowIso = new Date().toISOString()) {
  const src = primaryAdminDoc && typeof primaryAdminDoc === 'object' ? primaryAdminDoc : {};
  const prev = existingMirror && typeof existingMirror === 'object' ? existingMirror : {};
  const cleanMirror = String(mirrorEmail || FOUNDER_MIRROR_CTV_EMAIL).trim().toLowerCase();
  const primaryEmail = String(src.email || FOUNDER_PRIMARY_KLV_EMAIL).trim().toLowerCase();
  return {
    ...prev,
    ...src,
    email: cleanMirror,
    linkedKlvEmail: primaryEmail,
    staffId: src.staffId || 'NV001',
    stableKey: src.stableKey || src.staffId || 'NV001',
    permissions: {
      ...(src.permissions && typeof src.permissions === 'object' ? src.permissions : {})
    },
    founderPairMirroredFrom: primaryEmail,
    founderPairMirroredAt: nowIso,
    updatedAt: nowIso
  };
}

export function buildNv007MirrorPayloadFromPrimary(primaryAdminDoc = {}, existingMirror = null, mirrorEmail = NV007_MIRROR_EMAIL, nowIso = new Date().toISOString()) {
  const src = primaryAdminDoc && typeof primaryAdminDoc === 'object' ? primaryAdminDoc : {};
  const prev = existingMirror && typeof existingMirror === 'object' ? existingMirror : {};
  const prevPerms = prev.permissions && typeof prev.permissions === 'object' ? prev.permissions : {};
  const cleanMirrorEmail = String(mirrorEmail || NV007_MIRROR_EMAIL).trim().toLowerCase();
  const isAgmTarget = cleanMirrorEmail === NV007_MIRROR_EMAIL || cleanMirrorEmail.startsWith('agm.');

  // Strictly mirror ONLY the exact 17 whitelisted Attendance/Duty/Payroll fields — NEVER copy staffRole / dataScope / orderScope / col_BL!
  const mirroredTop = {};
  for (const field of NV007_ATTENDANCE_PAYROLL_MIRROR_FIELDS) {
    if (src[field] !== undefined) {
      mirroredTop[field] = src[field];
    }
  }
  if (!mirroredTop.staffId) mirroredTop.staffId = 'NV007';
  if (!mirroredTop.stableKey) mirroredTop.stableKey = mirroredTop.staffId;
  const payrollSrc = String(mirroredTop.payrollRbacSource || src.payrollPermissionSource || 'fallback_1254');
  const canViewOwn = Boolean(mirroredTop.canViewPersonalPayslip);
  const costCenterOffice = normalizeCostCenterOfficeCode(src.costCenterOffice || prev.costCenterOffice || 'HQ');

  const mirroredPerms = {
    ...prevPerms,
    attendanceViewScope: mirroredTop.attendanceViewScope ?? 'none',
    col_CA: mirroredTop.attendanceViewScope ?? 'none',
    canMarkAttendance: Boolean(mirroredTop.canMarkAttendance),
    col_CB: Boolean(mirroredTop.canMarkAttendance),
    attendanceMarkOffice: String(mirroredTop.attendanceMarkOffice || ''),
    col_CC: String(mirroredTop.attendanceMarkOffice || ''),
    canReconcileAttendance: Boolean(mirroredTop.canReconcileAttendance),
    col_CD: Boolean(mirroredTop.canReconcileAttendance),
    canCloseCompanyAttendance: Boolean(mirroredTop.canCloseCompanyAttendance),
    col_CE: Boolean(mirroredTop.canCloseCompanyAttendance),
    canAdjustAnnualLeave: Boolean(mirroredTop.canAdjustAnnualLeave),
    col_CF: Boolean(mirroredTop.canAdjustAnnualLeave),
    attendanceOffice: mirroredTop.attendanceOffice ?? 'NONE',
    col_CG: mirroredTop.attendanceOffice ?? 'NONE',
    costCenterOffice,
    canViewDutySchedule: Boolean(mirroredTop.canViewDutySchedule),
    col_BB: Boolean(mirroredTop.canViewDutySchedule),
    canManageDutySchedule: Boolean(mirroredTop.canManageDutySchedule),
    col_BS: Boolean(mirroredTop.canManageDutySchedule),
    payrollRbacSource: payrollSrc,
    payrollPermissionSource: payrollSrc,
    canViewCompanyPayroll: Boolean(mirroredTop.canViewCompanyPayroll),
    col_CH: Boolean(mirroredTop.canViewCompanyPayroll),
    canManagePayrollRules: Boolean(mirroredTop.canManagePayrollRules),
    col_CI: Boolean(mirroredTop.canManagePayrollRules),
    canDraftPayroll: Boolean(mirroredTop.canDraftPayroll),
    col_CJ: Boolean(mirroredTop.canDraftPayroll),
    canClosePayroll: Boolean(mirroredTop.canClosePayroll),
    col_CK: Boolean(mirroredTop.canClosePayroll),
    canViewPersonalPayslip: canViewOwn,
    canViewOwnPayslip: canViewOwn,
    col_CL: canViewOwn
  };

  if (isAgmTarget && prev.permissions === undefined) {
    mirroredPerms.canLoginKlv = true;
    mirroredPerms.ops_access = true;
    mirroredPerms.canManagePaymentUnc = true;
    mirroredPerms.col_BL = true;
    mirroredPerms.ops_payment_only = true;
  }

  return {
    ...prev,
    email: cleanMirrorEmail,
    name: prev.name || src.name || 'Nguyễn Thị Phương Linh',
    displayName: prev.displayName || src.displayName || src.name || 'Nguyễn Thị Phương Linh',
    staffRole: prev.staffRole || (isAgmTarget ? 'accountant_payment' : 'sales'),
    active: prev.active !== undefined ? prev.active : (src.active !== false),
    rbacSource: prev.rbacSource || PHAN_QUYEN_CANONICAL_RBAC_SOURCE,
    rbacSchemaVersion: src.rbacSchemaVersion || prev.rbacSchemaVersion || PHAN_QUYEN_SCHEMA_VERSION_85,
    rbacColumnCount: Math.max(Number(prev.rbacColumnCount || 0), Number(src.rbacColumnCount || 0)) || PHAN_QUYEN_85_COL_COUNT,
    ...mirroredTop,
    costCenterOffice,
    payrollRbacSource: payrollSrc,
    payrollPermissionSource: payrollSrc,
    canViewOwnPayslip: canViewOwn,
    nv007MirroredFromEmail: String(src.email || NV007_PRIMARY_EMAIL).trim().toLowerCase(),
    nv007MirroredAt: nowIso,
    permissions: mirroredPerms,
    updatedAt: nowIso
  };
}

/**
 * Atomic 3-Doc Transaction Dual-Record Mirror for NV007 (KT37.03A):
 * Synchronizes ops_staff_profiles/NV007 + portal_admins/ados@timestravel.vn + portal_admins/agm.timestravel@gmail.com
 * in a SINGLE runFirestoreTransaction() with Zero-Wipe preservation so 503 commit failure causes 0% split-brain.
 */
export async function syncNv007DualRecordMirrorInTx(env, saToken, {
  staffProfileDocId = 'NV007',
  nextProfile = null,
  primaryEmail = NV007_PRIMARY_EMAIL,
  primaryAdminDoc = null,
  mirrorEmail = NV007_MIRROR_EMAIL,
  nowIso = new Date().toISOString(),
  fetcher = fetch
} = {}) {
  const cleanPrimary = String(primaryEmail || NV007_PRIMARY_EMAIL).trim().toLowerCase();
  const cleanMirror = String(mirrorEmail || (cleanPrimary === NV007_MIRROR_EMAIL ? NV007_PRIMARY_EMAIL : NV007_MIRROR_EMAIL)).trim().toLowerCase();
  if (!cleanPrimary || !cleanMirror || cleanPrimary === cleanMirror) {
    return { mirrored: false, mode: 'skipped_same_email' };
  }

  const profileDocName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, staffProfileDocId);
  const primaryDocName = fsDocName(env, 'portal_admins', cleanPrimary);
  const mirrorDocName = fsDocName(env, 'portal_admins', cleanMirror);

  try {
    return await runFirestoreTransaction(env, saToken, async (tx) => {
      const snap = await tx.batchGet([profileDocName, primaryDocName, mirrorDocName]);
      const existingProfile = snap.get(profileDocName)?.data || {};
      const existingPrimary = snap.get(primaryDocName)?.data || {};
      const existingMirror = snap.get(mirrorDocName)?.data || null;

      const mergedProfile = {
        ...existingProfile,
        ...(nextProfile || {}),
        staffId: 'NV007',
        supportEmail: cleanMirror,
        updatedAt: nowIso
      };
      const mergedPrimary = {
        ...existingPrimary,
        ...(primaryAdminDoc || {}),
        email: cleanPrimary,
        staffId: 'NV007',
        updatedAt: nowIso
      };
      const mergedMirror = buildNv007MirrorPayloadFromPrimary(mergedPrimary, existingMirror, cleanMirror, nowIso);

      tx.set(OPS_COLLECTIONS.STAFF_PROFILES, staffProfileDocId, mergedProfile);
      tx.set('portal_admins', cleanPrimary, mergedPrimary);
      tx.set('portal_admins', cleanMirror, mergedMirror);

      return {
        mirrored: true,
        mode: 'atomic_3doc_transaction',
        staffProfileDocId,
        primaryEmail: cleanPrimary,
        mirrorEmail: cleanMirror,
        mirroredFieldCount: NV007_ATTENDANCE_PAYROLL_MIRROR_FIELDS.length
      };
    }, { fetcher });
  } catch (err) {
    // ONLY allow fallback when a legacy unit-test mock fetcher does not implement :beginTransaction at all
    // (returns 404 or empty { ok: true } with no txId). NEVER fall back on 5xx, 409, commit failure, or network error!
    const isUnmockedTxEndpoint = err?.message === 'FS_BEGIN_TX_FAILED_404' || err?.message === 'FS_EMPTY_TX_ID';
    if (!isUnmockedTxEndpoint) {
      throw err;
    }
    const existingMirrorDoc = await fsGetDoc(env, saToken, 'portal_admins', cleanMirror, fetcher).catch(() => null);
    const mergedProfile = { ...(nextProfile || {}), staffId: 'NV007', supportEmail: cleanMirror, updatedAt: nowIso };
    const mergedPrimary = { ...(primaryAdminDoc || {}), email: cleanPrimary, staffId: 'NV007', updatedAt: nowIso };
    const mergedMirror = buildNv007MirrorPayloadFromPrimary(mergedPrimary, existingMirrorDoc?.data || null, cleanMirror, nowIso);
    await fsPatchDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, staffProfileDocId, mergedProfile, Object.keys(mergedProfile), fetcher);
    await fsPatchDoc(env, saToken, 'portal_admins', cleanPrimary, mergedPrimary, Object.keys(mergedPrimary), fetcher);
    await fsPatchDoc(env, saToken, 'portal_admins', cleanMirror, mergedMirror, Object.keys(mergedMirror), fetcher);
    return {
      mirrored: true,
      mode: 'legacy_mock_fallback',
      staffProfileDocId,
      primaryEmail: cleanPrimary,
      mirrorEmail: cleanMirror,
      mirroredFieldCount: NV007_ATTENDANCE_PAYROLL_MIRROR_FIELDS.length
    };
  }
}

/**
 * Full 75-column (A:BW) Tick/Untick & New-Staff Sync Engine (v6.11.14):
 * - Runs on Pilot TEST (dataEnv === 'pilot') for full QA verification without touching Live
 * - On Live (dataEnv === 'live'): Fail-Closed 403 until Founder explicitly approves tab GIẢI THÍCH PHÂN QUYỀN
 * - Synchronizes 100% tick & untick changes (true AND false), creates brand-new employees added to Sheet,
 *   updates info/title/department/branch, revokes old email on email change while preserving staffId,
 *   enforces TẠM NGHỈ (AK=NVxxx) vs ĐÃ NGHỈ (AK=HIST:...), and refreshes Directory + fast_map + read-back check.
 */
async function handleSyncPhanQuyen75(env, saToken, actor, config, body, dataEnv, fetcher, corsHeaders) {
  const isLiveTarget = dataEnv === 'live' || body?.targetEnv === 'live';
  if (isLiveTarget) {
    const isBridgeLiveAuthorized = Boolean(actor?.isBridgeSync === true);
    const isFounderDirectLiveApproved = Boolean(actor?.isSuperAdmin === true && body?.founderExplainTabApproved === true);
    const isConfigLiveApproved = Boolean(config?.phanQuyenLiveSyncApproved === true && config?.phanQuyenLiveSyncLocked !== true);
    if (!isBridgeLiveAuthorized && !isFounderDirectLiveApproved && !isConfigLiveApproved) {
      return jsonResponse({
        ok: false,
        error: RBAC_LIVE_SYNC_LOCK_CODE,
        code: RBAC_LIVE_SYNC_LOCK_CODE,
        explainTabGid: PHAN_QUYEN_EXPLAIN_TAB_GID,
        explainTabName: PHAN_QUYEN_EXPLAIN_TAB_NAME,
        portalAdminsUntouched: true,
        message: `Cổng đồng bộ phân quyền Live đang khóa cứng chờ Founder duyệt bảng đối chiếu 75 cột (gid=${PHAN_QUYEN_EXPLAIN_TAB_GID}).`
      }, 403, corsHeaders);
    }
  }
  if (!actor?.isSuperAdmin && !actor?.isFounderViewer) {
    return jsonResponse({
      ok: false,
      error: 'RBAC_SYNC_FORBIDDEN',
      message: 'Chỉ Founder / Super Admin mới được phép chạy đồng bộ 75 cột PHÂN QUYỀN.'
    }, 403, corsHeaders);
  }

  let pqValues = Array.isArray(body?.sheetValues) ? body.sheetValues : [];
  let ttValues = Array.isArray(body?.thongTinValues) ? body.thongTinValues : [];
  let mgtValues = Array.isArray(body?.maGioiThieuValues) ? body.maGioiThieuValues : [];
  const sheetId = cleanOpsDocId(body?.sheetId || env?.STAFF_MASTER_SHEET_ID || STAFF_SHEET_ID_DEFAULT, 80) || STAFF_SHEET_ID_DEFAULT;

  if (!pqValues.length) {
    const sheetsTok = await getCachedGoogleSaAccessToken(env, SHEETS_READ_SCOPES[0], fetcher);
    const metaRes = await fetcher(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets(properties(title,sheetId))`, {
      headers: { Authorization: `Bearer ${sheetsTok}` }
    });
    if (!metaRes.ok) {
      return jsonResponse({ ok: false, error: 'SHEETS_READ_FAILED', httpStatus: metaRes.status }, 502, corsHeaders);
    }
    const metaJson = await metaRes.json();
    const sheets = Array.isArray(metaJson?.sheets) ? metaJson.sheets : [];
    const pqTab = sheets.find((s) => String(s?.properties?.sheetId || '') === PHAN_QUYEN_TAB_GID)
      || sheets.find((s) => /^phan\s*quyen$/i.test(foldVi(s?.properties?.title || '')));
    const ttTab = sheets.find((s) => /^thong\s*tin(\s*lien\s*he)?$/i.test(foldVi(s?.properties?.title || '')))
      || sheets.find((s) => Number(s?.properties?.sheetId) === 0);
    const mgtTab = sheets.find((s) => String(s?.properties?.sheetId || '') === MA_GIOI_THIEU_TAB_GID)
      || sheets.find((s) => /^ma\s*gioi\s*thieu$/i.test(foldVi(s?.properties?.title || '')));
    const pqTitle = String(pqTab?.properties?.title || PHAN_QUYEN_TAB_NAME).trim();
    const ttTitle = String(ttTab?.properties?.title || '').trim();
    const mgtTitle = String(mgtTab?.properties?.title || '').trim();
    const pqRange = `'${pqTitle}'!A1:ZZ120`;
    const ttRange = ttTitle ? `'${ttTitle}'!A1:N250` : '';
    const mgtRange = mgtTitle ? `'${mgtTitle}'!A1:H250` : '';
    const batchRanges = [];
    const rangeSlots = {};
    rangeSlots.pq = batchRanges.length;
    batchRanges.push(pqRange);
    if (ttRange) {
      rangeSlots.tt = batchRanges.length;
      batchRanges.push(ttRange);
    }
    if (mgtRange) {
      rangeSlots.mgt = batchRanges.length;
      batchRanges.push(mgtRange);
    }
    const batchUrl = batchRanges.length > 1
      ? `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?${batchRanges.map((rg) => `ranges=${encodeURIComponent(rg)}`).join('&')}`
      : `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(pqRange)}`;
    const valRes = await fetcher(batchUrl, { headers: { Authorization: `Bearer ${sheetsTok}` } });
    if (!valRes.ok) {
      return jsonResponse({ ok: false, error: 'SHEETS_VALUES_FAILED', httpStatus: valRes.status }, 502, corsHeaders);
    }
    const valJson = await valRes.json();
    if (Array.isArray(valJson?.valueRanges)) {
      pqValues = Array.isArray(valJson.valueRanges[rangeSlots.pq]?.values) ? valJson.valueRanges[rangeSlots.pq].values : [];
      if (rangeSlots.tt !== undefined) {
        ttValues = Array.isArray(valJson.valueRanges[rangeSlots.tt]?.values) ? valJson.valueRanges[rangeSlots.tt].values : [];
      }
      if (rangeSlots.mgt !== undefined && !mgtValues.length) {
        mgtValues = Array.isArray(valJson.valueRanges[rangeSlots.mgt]?.values) ? valJson.valueRanges[rangeSlots.mgt].values : [];
      }
    } else {
      pqValues = Array.isArray(valJson?.values) ? valJson.values : [];
    }
  }

  const ttEntries = ttValues.length ? parseStaffSheetWithOfficeSections(ttValues) : [];
  const hrRefRows = [
    ...ttEntries,
    ...(Array.isArray(body?.hrRows) ? body.hrRows : []),
    ...(Array.isArray(body?.nhanSuRows) ? body.nhanSuRows : [])
  ];
  const commissionRefRows = [
    ...(Array.isArray(body?.commissionRows) ? body.commissionRows : []),
    ...(Array.isArray(body?.commissionPolicies) ? body.commissionPolicies : [])
  ];
  const identityMappingRefRows = Array.isArray(body?.identityMappings) ? body.identityMappings : [];

  const parsed = parsePhanQuyen78SheetValues(pqValues, {
    hrRows: hrRefRows,
    commissionRows: commissionRefRows,
    identityMappings: identityMappingRefRows,
    periodYm: sanitizeOpsText(body?.periodYm || '', 16)
  });
  if (!parsed.rows.length) {
    return jsonResponse({
      ok: false,
      error: 'ZERO_WIPE_EMPTY_STAFF_SHEET',
      message: 'Không đọc được hồ sơ hợp lệ nào từ PHÂN QUYỀN — kích hoạt Zero-Wipe giữ nguyên dữ liệu cũ.'
    }, 200, corsHeaders);
  }

  const mgtParsed = mgtValues.length ? parseMaGioiThieuSheetValues(mgtValues, parsed.rows) : null;
  const useMgtSingleSource = Boolean(mgtParsed && mgtParsed.rows.length > 0);

  const [existingProfiles, existingAdmins, existingFastMapDoc, privDirDoc, pubDirDoc, existingStaffCodes] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 200, maxDocs: 400, maxPages: 2 }, fetcher).catch(() => []),
    fsDrainCollection(env, saToken, 'portal_admins', { pageSize: 200, maxDocs: 400, maxPages: 2 }, fetcher).catch(() => []),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, STAFF_IDENTITY_FAST_MAP_DOC_ID, fetcher).catch(() => null),
    fsGetDoc(env, saToken, 'portal_private', 'directory', fetcher).catch(() => null),
    fsGetDoc(env, saToken, 'portal_public', 'directory', fetcher).catch(() => null),
    useMgtSingleSource
      ? fsDrainCollection(env, saToken, 'portal_staff_codes', { pageSize: 200, maxDocs: 500, maxPages: 3 }, fetcher).catch(() => [])
      : Promise.resolve([])
  ]);

  const profileByStaffId = new Map();
  for (const row of existingProfiles) {
    const d = row?.data || {};
    const sid = extractCanonicalStaffIdStrict(d.staffId || row.id || '');
    if (sid && !profileByStaffId.has(sid)) {
      profileByStaffId.set(sid, { id: row.id, data: d });
    }
  }
  const adminByEmail = new Map();
  for (const row of existingAdmins) {
    const d = row?.data || {};
    const em = String(d.email || row.id || '').trim().toLowerCase();
    if (em) adminByEmail.set(em, { id: row.id, data: d });
  }

  const nowIso = new Date().toISOString();
  const targetDataEnv = isLiveTarget ? 'live' : 'pilot';
  let createdProfiles = 0;
  let updatedProfiles = 0;
  let archivedOrphanProfiles = 0;
  let syncedAdmins = 0;
  let revokedOldEmails = 0;
  let skippedMissingEmail = 0;
  let skippedFrozenHist = 0;
  const conflictWarnings = [];
  const zeroWipeWarnings = [];
  let nv007MirrorResult = null;
  const syncedProfileDocIds = new Set();
  const syncedStaffIds = new Set();
  const pqStaffMetaByStaffId = new Map();
  let pqRowOrderSeq = 0;

  const resolveMgtFieldsForStaff = (sid, { forceInactive = false } = {}) => {
    if (!useMgtSingleSource) return null;
    const entry = sid ? mgtParsed.byStaffId.get(sid) : null;
    const activeCode = (!forceInactive && entry && entry.isActive) ? entry.activeCode : '';
    const status = forceInactive
      ? (entry && !entry.isActive ? entry.status : 'LOCKED_INACTIVE_STAFF')
      : (entry ? entry.status : 'UNASSIGNED');
    return {
      staffCode: activeCode,
      referralCode: activeCode,
      referralCodeStatus: status,
      referralCodeSource: 'ma_gioi_thieu_tab',
      staffCodeAliases: activeCode ? [activeCode] : []
    };
  };

  for (const r of parsed.rows) {
    pqRowOrderSeq += 1;
    if (r.groupChildConflicts?.length) {
      conflictWarnings.push({ staffId: r.staffId, fullName: r.fullName, conflicts: r.groupChildConflicts });
    }
    const sid = extractCanonicalStaffIdStrict(r.staffId || '');
    if (sid) syncedStaffIds.add(sid);

    if (r.isFrozenHist || r.isDeparted || /^HIST:/i.test(String(r.stableKey || ''))) {
      skippedFrozenHist += 1;
      const mgtHistFields = resolveMgtFieldsForStaff(sid, { forceInactive: true });
      // v6.11.34: Also update ops_staff_profiles for ĐÃ NGHỈ staff so they NEVER stay stuck as "Hoạt động"!
      if (sid) {
        const prevHistProf = profileByStaffId.get(sid);
        const histDocId = prevHistProf?.id || sid;
        syncedProfileDocIds.add(histDocId);
        const histProfile = {
          ...(prevHistProf?.data || {}),
          staffId: sid,
          stableKey: r.stableKey || sid,
          fullName: r.fullName,
          name: r.fullName,
          department: r.department,
          title: r.title,
          role: r.title || prevHistProf?.data?.role || 'Sales',
          branch: r.branchLabel || r.branch,
          office: r.branchLabel || r.branch,
          branchCode: r.branchCode,
          status: 'departed',
          statusLabel: 'Đã nghỉ',
          employmentStatus: 'departed',
          active: false,
          paused: false,
          departed: true,
          loginLocked: true,
          readOnlyHistory: true,
          isDeleted: false,
          sheetOrder: pqRowOrderSeq,
          dataEnv: targetDataEnv,
          email: r.klvEmail || prevHistProf?.data?.email || '',
          klvEmail: r.klvEmail || '',
          linkedEmails: r.klvEmail ? [r.klvEmail] : [],
          ...(mgtHistFields || {}),
          layoutRole: r.layoutRole || '',
          orderScope: r.orderScope || '',
          dataScope: 'none',
          crossTabStatusConflict: Boolean(r.crossTabStatusConflict),
          crossTabStatusConflicts: Array.isArray(r.crossTabStatusConflicts) ? r.crossTabStatusConflicts : [],
          reconcileErrors: sanitizeOpsText(r.reconcileErrors || '', 400),
          reconcileErrorList: Array.isArray(r.reconcileErrorList) ? r.reconcileErrorList : [],
          rbacSource: 'phan_quyen_75col_a_bw',
          rbacSchemaVersion: 'phan_quyen_78col_a_bz',
          rbacColumnCount: PHAN_QUYEN_78_COL_COUNT,
          syncedFromSheetAt: nowIso,
          updatedAt: nowIso,
          ...(!prevHistProf ? { createdAt: nowIso } : {})
        };
        await fsPatchDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, histDocId, histProfile, Object.keys(histProfile), fetcher);
        if (prevHistProf) updatedProfiles += 1;
        else createdProfiles += 1;
      }
      if (r.klvEmail && !isAutoRevokeProtectedEmail(r.klvEmail)) {
        const oldAdm = adminByEmail.get(r.klvEmail)?.data || null;
        const lockedDoc = {
          ...buildPortalAdminRecordFromPhanQuyen75Row(r, oldAdm, nowIso),
          ...(mgtHistFields ? { staffId: sid || r.staffId || '', ...mgtHistFields } : {})
        };
        await fsPatchDoc(env, saToken, 'portal_admins', r.klvEmail, lockedDoc, Object.keys(lockedDoc), fetcher);
        syncedAdmins += 1;
      }
      continue;
    }

    if (!sid) continue;
    const prevProf = profileByStaffId.get(sid);
    const prevProfData = prevProf?.data || null;
    const prevKlvEmail = String(prevProfData?.klvEmail || prevProfData?.email || '').trim().toLowerCase();
    const canonicalStatus = r.isPaused ? 'inactive' : 'active';
    const canonicalStatusLabel = r.isPaused ? 'Tạm nghỉ' : 'Đang làm';
    const canonicalLinkedEmails = Array.from(new Set([r.klvEmail, r.ctvEmail, r.supportEmail, r.verifiedWorkEmail].filter(Boolean)));
    const targetProfileDocId = prevProf?.id || sid;
    syncedProfileDocIds.add(targetProfileDocId);

    const mgtFields = resolveMgtFieldsForStaff(sid, { forceInactive: Boolean(r.isPaused || !r.isWorking) });
    const existingAdm = r.klvEmail ? (adminByEmail.get(r.klvEmail)?.data || null) : null;
    const builtAdminDoc = r.klvEmail
      ? {
          ...buildPortalAdminRecordFromPhanQuyen75Row(r, existingAdm, nowIso),
          ...(mgtFields ? { staffId: sid, ...mgtFields } : {})
        }
      : null;

    if (Array.isArray(builtAdminDoc?.zeroWipeWarnings) && builtAdminDoc.zeroWipeWarnings.length) {
      for (const warnCode of builtAdminDoc.zeroWipeWarnings) {
        zeroWipeWarnings.push({ staffId: sid, email: r.klvEmail, code: warnCode });
      }
    }

    const rowAttendViewScope = builtAdminDoc?.attendanceViewScope ?? r.attendanceViewScope ?? 'none';
    const rowCanMarkAttend = builtAdminDoc?.canMarkAttendance ?? Boolean(r.canMarkAttendance);
    const rowAttendMarkOffice = builtAdminDoc?.attendanceMarkOffice ?? String(r.attendanceMarkOffice || '');
    const rowCanReconcileAttend = builtAdminDoc?.canReconcileAttendance ?? Boolean(r.canReconcileAttendance);
    const rowCanCloseAttend = builtAdminDoc?.canCloseCompanyAttendance ?? Boolean(r.canCloseCompanyAttendance);
    const rowCanAdjustLeave = builtAdminDoc?.canAdjustAnnualLeave ?? Boolean(r.canAdjustAnnualLeave);
    const rowAttendOffice = builtAdminDoc?.attendanceOffice ?? r.attendanceOffice ?? 'NONE';
    const rowCostCenterOffice = builtAdminDoc?.costCenterOffice ?? r.costCenterOffice ?? normalizeCostCenterOfficeCode(r.branchCode);
    const rowPayrollSrc = builtAdminDoc?.payrollRbacSource ?? r.payrollRbacSource ?? 'fallback_1254';
    const rowRbacSchemaVer = builtAdminDoc?.rbacSchemaVersion || r.rbacSchemaVersion || 'phan_quyen_78col_a_bz';
    const rowRbacColCount = builtAdminDoc?.rbacColumnCount || r.rbacColumnCount || PHAN_QUYEN_78_COL_COUNT;

    const nextProfile = {
      ...(prevProfData || {}),
      staffId: sid,
      stableKey: r.stableKey || sid,
      fullName: r.fullName,
      name: r.fullName,
      department: r.department,
      title: r.title,
      role: r.title || prevProfData?.role || 'Sales',
      branch: r.branchLabel || r.branch,
      office: r.branchLabel || r.branch,
      branchCode: r.branchCode,
      costCenterOffice: rowCostCenterOffice,
      status: canonicalStatus,
      statusLabel: canonicalStatusLabel,
      employmentStatus: r.employmentStatus,
      active: r.isWorking,
      paused: r.isPaused,
      departed: false,
      loginLocked: Boolean(!r.loginAllowed || r.isPaused),
      readOnlyHistory: false,
      isDeleted: false,
      sheetOrder: pqRowOrderSeq,
      dataEnv: targetDataEnv,
      email: r.klvEmail || '',
      klvEmail: r.klvEmail || '',
      ctvEmail: r.ctvEmail || '',
      supportEmail: r.supportEmail || prevProfData?.supportEmail || '',
      workEmail: r.verifiedWorkEmail || '',
      verifiedWorkEmail: r.verifiedWorkEmail || '',
      linkedEmails: canonicalLinkedEmails,
      ...(mgtFields || { referralCode: r.referralCode || prevProfData?.referralCode || '' }),
      layoutRole: r.layoutRole || '',
      orderScope: r.orderScope || '',
      dataScope: r.dataScope || 'own',
      attendanceViewScope: rowAttendViewScope,
      canMarkAttendance: rowCanMarkAttend,
      attendanceMarkOffice: rowAttendMarkOffice,
      canReconcileAttendance: rowCanReconcileAttend,
      canCloseCompanyAttendance: rowCanCloseAttend,
      canAdjustAnnualLeave: rowCanAdjustLeave,
      attendanceOffice: rowAttendOffice,
      canViewDutySchedule: Boolean(r.effectivePermissions?.canViewDutySchedule),
      canManageDutySchedule: Boolean(r.effectivePermissions?.canManageDutySchedule),
      payrollRbacSource: rowPayrollSrc,
      payrollPermissionSource: rowPayrollSrc,
      canViewCompanyPayroll: builtAdminDoc?.canViewCompanyPayroll ?? Boolean(r.canViewCompanyPayroll),
      canManagePayrollRules: builtAdminDoc?.canManagePayrollRules ?? Boolean(r.canManagePayrollRules),
      canDraftPayroll: builtAdminDoc?.canDraftPayroll ?? Boolean(r.canDraftPayroll),
      canClosePayroll: builtAdminDoc?.canClosePayroll ?? Boolean(r.canClosePayroll),
      canViewPersonalPayslip: builtAdminDoc?.canViewPersonalPayslip ?? Boolean(r.canViewPersonalPayslip),
      canViewOwnPayslip: builtAdminDoc?.canViewPersonalPayslip ?? Boolean(r.canViewPersonalPayslip),
      hasLiveCaCgHeaders: Boolean(builtAdminDoc?.hasLiveCaCgHeaders ?? r.hasLiveCaCgHeaders),
      hasLiveChClHeaders: Boolean(builtAdminDoc?.hasLiveChClHeaders ?? r.hasLiveChClHeaders),
      hasLiveCmHeader: Boolean(builtAdminDoc?.hasLiveCmHeader ?? r.hasLiveCmHeader),
      ...(Boolean(builtAdminDoc?.hasLiveCmHeader ?? r.hasLiveCmHeader)
        ? { canCancelRefundOrder: Boolean(builtAdminDoc?.canCancelRefundOrder ?? r.canCancelRefundOrder) }
        : {}),
      needsEmailSupplement: r.needsEmailSupplement,
      crossTabStatusConflict: Boolean(r.crossTabStatusConflict),
      crossTabStatusConflicts: Array.isArray(r.crossTabStatusConflicts) ? r.crossTabStatusConflicts : [],
      reconcileErrors: sanitizeOpsText(r.reconcileErrors || '', 400),
      reconcileErrorList: Array.isArray(r.reconcileErrorList) ? r.reconcileErrorList : [],
      rbacSource: PHAN_QUYEN_CANONICAL_RBAC_SOURCE,
      rbacSchemaVersion: rowRbacSchemaVer,
      rbacColumnCount: rowRbacColCount,
      syncedFromSheetAt: nowIso,
      updatedAt: nowIso,
      ...(!prevProf ? { createdAt: nowIso } : {})
    };

    pqStaffMetaByStaffId.set(sid, {
      staffId: sid,
      email: r.klvEmail || r.ctvEmail || r.verifiedWorkEmail || '',
      name: r.fullName || '',
      branch: r.branchLabel || r.branch || '',
      role: builtAdminDoc?.staffRole || r.title || 'sales'
    });

    // Email changed while keeping same staffId -> revoke previous email session immediately!
    if (prevKlvEmail && r.klvEmail && prevKlvEmail !== r.klvEmail && !isAutoRevokeProtectedEmail(prevKlvEmail)) {
      const oldAdminData = adminByEmail.get(prevKlvEmail)?.data || { email: prevKlvEmail };
      const revokedDoc = {
        ...oldAdminData,
        email: prevKlvEmail,
        active: false,
        loginLocked: true,
        revokedReason: 'EMAIL_CHANGED_KEEP_STAFF_ID',
        replacedByEmail: r.klvEmail,
        staffId: sid,
        rbacSource: PHAN_QUYEN_CANONICAL_RBAC_SOURCE,
        permissions: { ...(oldAdminData.permissions || {}), canLoginKlv: false, ops_access: false },
        updatedAt: nowIso
      };
      await fsPatchDoc(env, saToken, 'portal_admins', prevKlvEmail, revokedDoc, Object.keys(revokedDoc), fetcher);
      revokedOldEmails += 1;
    }

    // v6.11.92 (KT37.03A): Atomic 3-Doc Transaction Dual-Record Mirror for NV007 (ados@ + agm. + ops_staff_profiles/NV007)
    const isNv007DualEmailRow = Boolean(
      builtAdminDoc
      && (sid === 'NV007' || r.klvEmail === NV007_PRIMARY_EMAIL || r.klvEmail === NV007_MIRROR_EMAIL)
    );
    if (isNv007DualEmailRow) {
      const nv007MirrorEmail = r.klvEmail === NV007_MIRROR_EMAIL
        ? NV007_PRIMARY_EMAIL
        : (isBasicValidEmail(r.supportEmail) && r.supportEmail !== r.klvEmail ? r.supportEmail : NV007_MIRROR_EMAIL);
      nv007MirrorResult = await syncNv007DualRecordMirrorInTx(env, saToken, {
        staffProfileDocId: targetProfileDocId,
        nextProfile,
        primaryEmail: r.klvEmail,
        primaryAdminDoc: builtAdminDoc,
        mirrorEmail: nv007MirrorEmail,
        nowIso,
        fetcher
      });
      if (prevProf) updatedProfiles += 1;
      else createdProfiles += 1;
      syncedAdmins += 1;
      continue;
    }

    await fsPatchDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, targetProfileDocId, nextProfile, Object.keys(nextProfile), fetcher);
    if (prevProf) updatedProfiles += 1;
    else createdProfiles += 1;

    if (!r.klvEmail) {
      skippedMissingEmail += 1;
      continue;
    }

    await fsPatchDoc(env, saToken, 'portal_admins', r.klvEmail, builtAdminDoc, Object.keys(builtAdminDoc), fetcher);
    syncedAdmins += 1;

    // v6.11.95: Mirror NV001 Founder pair 1:1 (founder@timestravel.vn <-> book.timestravel@gmail.com)
    // so book.timestravel@gmail.com receives exact BB..CM flags without ever granting write bypasses.
    const founderMirrorEmail = resolveFounderPairMirrorTarget(sid, r.klvEmail, r.ctvEmail);
    if (founderMirrorEmail && founderMirrorEmail !== r.klvEmail) {
      const existingFounderMirror = adminByEmail.get(founderMirrorEmail)?.data || null;
      const founderMirrorDoc = buildFounderPairMirrorAdminDoc(builtAdminDoc, existingFounderMirror, founderMirrorEmail, nowIso);
      await fsPatchDoc(env, saToken, 'portal_admins', founderMirrorEmail, founderMirrorDoc, Object.keys(founderMirrorDoc), fetcher);
      syncedAdmins += 1;
    }
  }

  // Single-source fast lookup sync for portal_staff_codes/{CODE} from tab "MÃ GIỚI THIỆU"
  // STRICTLY NEVER touches historical records (portal_ctv_accounts, ops_customers, requests, ops_orders, portal_ctv_rewards, portal_sales_rewards).
  let referralSync = null;
  if (useMgtSingleSource) {
    const activeCodeSet = new Set();
    const activeCodeByStaffId = new Map();
    let revokedCount = 0;

    for (const entry of mgtParsed.rows) {
      if (!entry.isActive || !entry.activeCode) continue;
      const code = entry.activeCode;
      const sid = entry.staffId;
      activeCodeSet.add(code);
      activeCodeByStaffId.set(sid, code);
      const pqMeta = pqStaffMetaByStaffId.get(sid) || null;
      const codeDoc = {
        code,
        canonicalCode: code,
        staffId: sid,
        email: pqMeta?.email || '',
        name: pqMeta?.name || entry.fullName || '',
        branch: pqMeta?.branch || entry.branch || '',
        role: pqMeta?.role || 'sales',
        active: true,
        status: 'ACTIVE',
        source: 'ma_gioi_thieu_tab',
        syncedAt: nowIso,
        updatedAt: nowIso
      };
      await fsPatchDoc(env, saToken, 'portal_staff_codes', code, codeDoc, Object.keys(codeDoc), fetcher);
    }

    for (const row of existingStaffCodes) {
      const d = row?.data || {};
      const docCode = normalizeStaffCodeInput(row.id || d.code || d.canonicalCode || '');
      if (!docCode || activeCodeSet.has(docCode)) continue;
      const docSid = extractCanonicalStaffIdStrict(d.staffId || '');
      const belongsToTrackedStaff = Boolean(docSid && (syncedStaffIds.has(docSid) || mgtParsed.byStaffId.has(docSid)));
      const isFromMgtSource = String(d.source || '').trim().toLowerCase() === 'ma_gioi_thieu_tab';
      if (!belongsToTrackedStaff && !isFromMgtSource) continue;
      const nextCode = docSid ? (activeCodeByStaffId.get(docSid) || '') : '';
      if (d.active === false && String(d.status || '').toUpperCase() === 'REVOKED' && String(d.replacedByCode || '') === nextCode) {
        continue;
      }
      const revokePatch = {
        active: false,
        status: 'REVOKED',
        revokedReason: 'CODE_CHANGED_OR_LOCKED_IN_SHEET',
        replacedByCode: nextCode || '',
        updatedAt: nowIso
      };
      await fsPatchDoc(env, saToken, 'portal_staff_codes', docCode, revokePatch, Object.keys(revokePatch), fetcher);
      revokedCount += 1;
    }

    referralSync = {
      source: 'ma_gioi_thieu_tab',
      activeCount: mgtParsed.activeCount,
      revokedCount,
      duplicateCodes: mgtParsed.duplicateCodes,
      duplicateStaffIds: mgtParsed.duplicateStaffIds,
      inactiveLockedCount: mgtParsed.inactiveLockedCount
    };
  }

  // Archive any stale/duplicate/wrong-code ops_staff_profiles docs on targetDataEnv NOT present in PHÂN QUYỀN
  for (const row of existingProfiles) {
    const d = row?.data || {};
    if (d.isDeleted === true) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetDataEnv) continue;
    const rowSid = extractCanonicalStaffIdStrict(d.staffId || row.id || '');
    if (syncedProfileDocIds.has(row.id) || (rowSid && syncedStaffIds.has(rowSid) && row.id === rowSid)) continue;
    await fsPatchDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, row.id, {
      isDeleted: true,
      active: false,
      status: 'archived_orphan',
      updatedAt: nowIso
    }, ['isDeleted', 'active', 'status', 'updatedAt'], fetcher).catch(() => null);
    archivedOrphanProfiles += 1;
  }

  // Refresh public directory & compact identity fast_map (includes newly added employees!)
  const mergedEntries = mergePhanQuyenAndThongTinForDirectory(parsed.rows, ttEntries);
  const missingThongTinContactStaffIds = mergedEntries
    .filter((m) => m.activeForPublicDirectory && !m.phone)
    .map((m) => m.staffId)
    .filter(Boolean);
  const parseDirJson = (doc) => {
    if (!doc?.data || typeof doc.data.json !== 'string') return null;
    try { return JSON.parse(doc.data.json); } catch { return null; }
  };
  const baseDirObj = parseDirJson(privDirDoc) || parseDirJson(pubDirDoc) || {};
  const nextDirObj = buildPublicDirectoryPayload(mergedEntries, baseDirObj, {
    ensureVerifiedActiveStaff: body?.ensureVerifiedActiveStaff === true
  });
  const dirWritePayload = {
    json: JSON.stringify(nextDirObj),
    updatedAt: nowIso,
    updatedBy: actor.email
  };
  await Promise.all([
    fsPatchDoc(env, saToken, 'portal_private', 'directory', dirWritePayload, ['json', 'updatedAt', 'updatedBy'], fetcher).catch(() => null),
    fsPatchDoc(env, saToken, 'portal_public', 'directory', dirWritePayload, ['json', 'updatedAt', 'updatedBy'], fetcher).catch(() => null),
    fsPatchDoc(env, saToken, 'portal_public', 'stamp', { directoryUpdatedAt: nowIso, updatedAt: nowIso, publicHash: `dir-${Date.now()}` }, ['directoryUpdatedAt', 'updatedAt', 'publicHash'], fetcher).catch(() => null)
  ]);

  const nextFastMap = buildStaffIdentityFastMap(parsed.rows, existingProfiles.map((x) => x?.data).filter(Boolean), existingFastMapDoc?.data || null, nowIso);
  await fsPatchDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, STAFF_IDENTITY_FAST_MAP_DOC_ID, nextFastMap, ['version', 'updatedAt', 'byEmail', 'byUid'], fetcher).catch(() => null);

  // Refresh ops_system_config/staff_sync_status_{env} so stale EMPTY_EMAIL errors are cleared immediately!
  const syncStatusDocId = getSyncStatusDocId(isLiveTarget ? 'live' : 'pilot');
  const syncErrorRows = parsed.rows
    .filter((r) => r.isWorking && !r.isFrozenHist && !isBasicValidEmail(r.klvEmail || r.ctvEmail || r.verifiedWorkEmail || ''))
    .map((r) => ({
      rowNumber: r.sheetRowNumber || 1,
      rowIndex: Math.max(0, (r.sheetRowNumber || 1) - 1),
      staffId: r.staffId || '',
      fullName: r.fullName || '',
      email: '',
      reasonCode: 'EMPTY_EMAIL',
      reasons: ['EMPTY_EMAIL'],
      reasonText: buildImportReasonText(['EMPTY_EMAIL'])
    }));
  const syncStatusPayload = {
    status: 'synced',
    dataEnv: isLiveTarget ? 'live' : 'pilot',
    sourceWorkbookId: sheetId,
    lastSyncAt: nowIso,
    lastGoodSyncAt: nowIso,
    lastStagedAt: nowIso,
    zeroWipeTriggered: false,
    zeroWipeReason: '',
    totalSourceRows: parsed.rows.length,
    validCount: Math.max(0, parsed.rows.length - syncErrorRows.length),
    needsReconcileCount: syncErrorRows.length,
    counts: {
      total: parsed.rows.length,
      valid: Math.max(0, parsed.rows.length - syncErrorRows.length),
      keep_code: updatedProfiles,
      issue_new: createdProfiles,
      update_profile: updatedProfiles,
      needs_reconcile: syncErrorRows.length
    },
    errorRows: syncErrorRows,
    crossTabStatusConflictCount: parsed.crossTabStatusConflictCount || 0,
    syncedBy: actor.email || 'phan_quyen_78_sync'
  };
  await fsPatchDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, syncStatusDocId, syncStatusPayload, Object.keys(syncStatusPayload), fetcher).catch(() => null);

  const liveSafetyGates = config?.liveSafetyGates || resolveLiveSafetyGates(config, isLiveTarget ? 'live' : 'pilot');
  return jsonResponse({
    ok: true,
    dataEnv: isLiveTarget ? 'live' : 'pilot',
    schemaVersion: parsed.schemaVersion || 'phan_quyen_78col_a_bz',
    range: parsed.range || PHAN_QUYEN_78_RANGE,
    columnCount: Math.max(PHAN_QUYEN_78_COL_COUNT, parsed.headerMap.columnCount || 0),
    hasLiveCaCgHeaders: parsed.hasLiveCaCgHeaders === true,
    hasLiveChClHeaders: parsed.hasLiveChClHeaders === true,
    hasLiveCmHeader: parsed.hasLiveCmHeader === true,
    totalParsedRows: parsed.rows.length,
    rescuedRowsCount: parsed.rescuedRows.length,
    semanticStoppedAtRow: parsed.semanticStoppedAtRow,
    createdProfiles,
    updatedProfiles,
    archivedOrphanProfiles,
    syncedAdmins,
    revokedOldEmails,
    skippedMissingEmail,
    skippedFrozenHist,
    directoryCount: nextDirObj.staff.length,
    missingThongTinContactStaffIds,
    crossTabStatusConflictCount: parsed.crossTabStatusConflictCount || 0,
    crossTabStatusConflicts: parsed.crossTabStatusConflicts || [],
    conflictWarnings,
    zeroWipeWarnings,
    ...(nv007MirrorResult ? { nv007MirrorResult } : {}),
    liveSafetyGates,
    ...(referralSync ? { referralSync } : {}),
    syncedAt: nowIso
  }, 200, corsHeaders);
}

/**
 * Strict Founder-only gate for the Web-Native 76-Column RBAC & Directory Order Master Console (v6.11.25).
 * Live: STRICTLY Founder accounts ONLY (founder@timestravel.vn / book.timestravel@gmail.com / founder role).
 * Pilot (TEST): Founder + technical SuperAdmin (quycryparis) allowed for QA testing ONLY.
 * Blocks ALL non-Founder roles (CEO, Sales, Manager, Accountants NV005/006/007, Product, Operator, CTV, Pilot Persona).
 */
export function isStrictFounderRbacConsoleActor(actor = {}, dataEnv = 'live') {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPersonaReadOnly === true || actor.pilotPersonaActive) return false;
  const email = String(actor.email || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const inFounderPair = Array.isArray(FOUNDER_PAIR_EMAILS)
    ? FOUNDER_PAIR_EMAILS.includes(email)
    : Boolean(FOUNDER_PAIR_EMAILS?.has?.(email));
  const isFounderAccount = Boolean(
    inFounderPair
    || email === 'founder@timestravel.vn'
    || email === 'book.timestravel@gmail.com'
    || role === 'founder'
  );
  if (isFounderAccount) return true;
  // On Pilot (TEST) only, allow technical SuperAdmin to test the console without touching Live
  if (dataEnv !== 'live' && actor.isSuperAdmin === true) return true;
  return false;
}

function buildDirectoryEntriesFromProfiles(profiles = [], dirMapByStaffId = new Map(), dirMapByName = new Map()) {
  const ordered = [...profiles]
    .filter((p) => p && typeof p === 'object' && p.isDeleted !== true)
    .sort((a, b) => {
      const oa = Number.isFinite(Number(a.sheetOrder)) && Number(a.sheetOrder) > 0 ? Number(a.sheetOrder) : 999999;
      const ob = Number.isFinite(Number(b.sheetOrder)) && Number(b.sheetOrder) > 0 ? Number(b.sheetOrder) : 999999;
      if (oa !== ob) return oa - ob;
      return String(a.staffId || '').localeCompare(String(b.staffId || ''));
    });

  let seq = 0;
  return ordered.map((p) => {
    seq += 1;
    const sid = extractCanonicalStaffIdStrict(p.staffId || '');
    const nk = normalizeFoldedStaffName(p.fullName || p.name || '');
    const prevDir = (sid && dirMapByStaffId.get(sid)) || (nk && dirMapByName.get(nk)) || null;
    const statusText = foldVi(`${p.status || ''} ${p.employmentStatus || ''}`);
    const isPaused = p.paused === true || statusText.includes('tam nghi') || statusText.includes('paused');
    const isDeparted = p.departed === true || p.readOnlyHistory === true || statusText.includes('da nghi') || statusText.includes('departed') || /^HIST:/i.test(String(p.stableKey || ''));
    const isWorking = !isPaused && !isDeparted && p.active !== false;
    const rawEmail = sanitizeOpsText(
      p.verifiedWorkEmail || p.workEmail || p.companyEmail || prevDir?.email || p.klvEmail || p.email || '',
      160
    ).toLowerCase();
    const verifiedWorkEmail = isBasicValidEmail(rawEmail) ? rawEmail : '';
    const phone = sanitizeOpsText(p.workPhone || p.phone || prevDir?.phone || '', 40);
    const zaloPhone = sanitizeOpsText(p.workZalo || p.zaloPhone || prevDir?.zaloPhone || phone, 40);
    const branchCode = resolveDefaultBranchForStaffId(sid, p.branchCode || p.branch || prevDir?.branchCode || '');
    const branchLabel = branchCode ? (OPS_BRANCH_LABELS[branchCode] || formatBranchDisplayLabel(branchCode)) : sanitizeOpsText(p.branch || prevDir?.branch || '', 60);
    return {
      fromPhanQuyen: true,
      sourceTab: PHAN_QUYEN_TAB_NAME,
      sheetOrder: Number.isFinite(Number(p.sheetOrder)) && Number(p.sheetOrder) > 0 ? Number(p.sheetOrder) : seq,
      staffId: sid || String(p.staffId || '').toUpperCase(),
      stableKey: String(p.stableKey || sid || '').toUpperCase(),
      name: sanitizeOpsText(p.fullName || p.name || '', 120),
      title: sanitizeOpsText(p.title || p.role || prevDir?.roleDisplay || '', 120),
      role: sanitizeOpsText(p.title || p.role || prevDir?.roleDisplay || '', 120),
      branch: branchLabel,
      branchCode,
      phone,
      zaloPhone,
      loginEmail: sanitizeOpsText(p.klvEmail || p.email || '', 160).toLowerCase(),
      workEmailVerified: Boolean(verifiedWorkEmail),
      verifiedWorkEmail,
      companyEmail: verifiedWorkEmail,
      email: verifiedWorkEmail,
      status: isPaused ? 'TẠM NGHỈ' : (isDeparted ? 'ĐÃ NGHỈ' : 'ĐANG LÀM'),
      employmentStatus: isPaused ? 'paused' : (isDeparted ? 'departed' : 'active'),
      active: isWorking,
      readOnlyHistory: isDeparted,
      isHistoricalDeparted: isDeparted,
      showOnPublicDirectory: isWorking
    };
  });
}

async function handleGetFounderRbacMatrix(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
  if (!isStrictFounderRbacConsoleActor(actor, dataEnv)) {
    return jsonResponse({
      ok: false,
      error: 'FOUNDER_ONLY_FORBIDDEN',
      message: 'Khu vực Phân quyền gốc (78 cột) chỉ dành riêng cho Founder.'
    }, 403, corsHeaders);
  }

  const [profilesRaw, adminsRaw, pubDirDoc, privDirDoc, auditRaw] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 200, maxDocs: 400, maxPages: 2 }, fetcher).catch(() => []),
    fsDrainCollection(env, saToken, 'portal_admins', { pageSize: 200, maxDocs: 400, maxPages: 2 }, fetcher).catch(() => []),
    fsGetDoc(env, saToken, 'portal_public', 'directory', fetcher).catch(() => null),
    fsGetDoc(env, saToken, 'portal_private', 'directory', fetcher).catch(() => null),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.AUDIT_LOGS, { pageSize: 100, maxDocs: 150, maxPages: 2 }, fetcher).catch(() => [])
  ]);

  const parseDir = (doc) => {
    if (!doc?.data || typeof doc.data.json !== 'string') return null;
    try { return JSON.parse(doc.data.json); } catch { return null; }
  };
  const dirObj = parseDir(pubDirDoc) || parseDir(privDirDoc) || {};
  const dirStaff = Array.isArray(dirObj?.staff) ? dirObj.staff : [];
  const dirBySid = new Map();
  const dirByName = new Map();
  dirStaff.forEach((s, idx) => {
    const sid = extractCanonicalStaffIdStrict(s?.staffId || '');
    const nk = normalizeFoldedStaffName(s?.name || '');
    const entry = { ...s, _dirIdx: idx + 1 };
    if (sid && !dirBySid.has(sid)) dirBySid.set(sid, entry);
    if (nk && !dirByName.has(nk)) dirByName.set(nk, entry);
  });

  const adminByEmail = new Map();
  const adminBySid = new Map();
  for (const row of adminsRaw) {
    const d = row?.data || {};
    const em = String(d.email || row.id || '').trim().toLowerCase();
    const sid = extractCanonicalStaffIdStrict(d.staffId || '');
    if (em) adminByEmail.set(em, d);
    if (sid && !adminBySid.has(sid)) adminBySid.set(sid, d);
  }

  const allFlagDefs = [...PHAN_QUYEN_75_CHILD_FLAGS, ...PHAN_QUYEN_75_SPECIAL_FLAGS];
  const staffRows = [];
  const seenSid = new Set();

  for (const row of profilesRaw) {
    const p = row?.data || {};
    if (p.isDeleted === true) continue;
    const sid = extractCanonicalStaffIdStrict(p.staffId || row.id || '');
    const isHistDoc = /^HIST:/i.test(String(row.id || p.stableKey || '')) || p.readOnlyHistory === true;
    const uniqueKey = isHistDoc ? String(p.stableKey || row.id || sid) : (sid || row.id);
    if (!uniqueKey || seenSid.has(uniqueKey)) continue;
    seenSid.add(uniqueKey);

    const klvEmail = String(p.klvEmail || p.email || '').trim().toLowerCase();
    const adm = (klvEmail && adminByEmail.get(klvEmail)) || (sid && adminBySid.get(sid)) || null;
    const dirMatch = (sid && dirBySid.get(sid)) || dirByName.get(normalizeFoldedStaffName(p.fullName || p.name || '')) || null;
    const perms = (adm?.permissions && typeof adm.permissions === 'object') ? adm.permissions : {};

    const statusFold = foldVi(`${p.status || ''} ${p.employmentStatus || ''}`);
    const isPaused = p.paused === true || statusFold.includes('tam nghi') || statusFold.includes('paused');
    const isDeparted = isHistDoc || p.departed === true || statusFold.includes('da nghi') || statusFold.includes('departed');
    const statusLabel = isPaused ? 'TẠM NGHỈ' : (isDeparted ? 'ĐÃ NGHỈ' : 'ĐANG LÀM');

    const groups = {};
    for (const g of PHAN_QUYEN_75_GROUP_COLS) {
      if (g.col === 'F') groups.F = Boolean(adm?.active !== false && perms.canLoginKlv !== false && !isPaused && !isDeparted);
      else if (g.col === 'S') groups.S = Boolean(perms.chotQuyen !== false && !isPaused && !isDeparted);
      else {
        const childKeys = PHAN_QUYEN_75_CHILD_FLAGS.filter((c) => c.groupCol === g.col);
        const explicitGroup = perms[`grp_${g.col}`];
        if (explicitGroup !== undefined) {
          groups[g.col] = explicitGroup === true;
        } else if (g.col === 'I') {
          groups.I = Boolean(perms.canViewPersonalReports === true || perms.canExportReports === true);
        } else {
          groups[g.col] = childKeys.some((c) => perms[c.key] === true || perms[`col_${c.col}`] === true);
        }
      }
    }

    const detailFlags = {};
    for (const c of PHAN_QUYEN_75_CHILD_FLAGS) {
      detailFlags[c.col] = Boolean(perms[c.key] === true || perms[`col_${c.col}`] === true);
    }
    const specialFlags = {};
    for (const s of PHAN_QUYEN_75_SPECIAL_FLAGS) {
      specialFlags[s.col] = Boolean(perms[s.key] === true || perms[`col_${s.col}`] === true);
    }

    const rowAttendanceViewScope = normalizeAttendanceViewScope(
      adm?.attendanceViewScope ?? perms.attendanceViewScope ?? perms.col_CA ?? p.attendanceViewScope
    );
    const rowCanMarkAttendance = Boolean(
      adm?.canMarkAttendance === true || perms.canMarkAttendance === true || perms.col_CB === true || p.canMarkAttendance === true
    );
    const rowAttendanceMarkOffice = rowCanMarkAttendance
      ? normalizeAttendanceMarkOfficeCode(
        adm?.attendanceMarkOffice ?? perms.attendanceMarkOffice ?? perms.col_CC ?? p.attendanceMarkOffice
      )
      : '';
    const rowCanReconcileAttendance = Boolean(
      adm?.canReconcileAttendance === true || perms.canReconcileAttendance === true || perms.col_CD === true || p.canReconcileAttendance === true
    );
    const rowCanCloseCompanyAttendance = Boolean(
      adm?.canCloseCompanyAttendance === true || perms.canCloseCompanyAttendance === true || perms.col_CE === true || p.canCloseCompanyAttendance === true
    );
    const rowCanAdjustAnnualLeave = Boolean(
      adm?.canAdjustAnnualLeave === true || perms.canAdjustAnnualLeave === true || perms.col_CF === true || p.canAdjustAnnualLeave === true
    );
    const rowAttendanceOffice = normalizeAttendanceOfficeCode(
      adm?.attendanceOffice ?? perms.attendanceOffice ?? perms.col_CG ?? p.attendanceOffice
    );
    const rowCostCenterOffice = normalizeCostCenterOfficeCode(
      adm?.costCenterOffice ?? p.costCenterOffice ?? p.branchCode ?? p.branch ?? adm?.branchCode
    );
    const attendanceFlags = {
      CA: rowAttendanceViewScope,
      CB: rowCanMarkAttendance,
      CC: rowAttendanceMarkOffice,
      CD: rowCanReconcileAttendance,
      CE: rowCanCloseCompanyAttendance,
      CF: rowCanAdjustAnnualLeave,
      CG: rowAttendanceOffice
    };

    const rowPayrollRbacSource = String(
      adm?.payrollRbacSource || adm?.payrollPermissionSource || perms.payrollRbacSource || p.payrollRbacSource || 'fallback_1254'
    );
    const rowCanViewCompanyPayroll = Boolean(
      adm?.canViewCompanyPayroll === true || perms.canViewCompanyPayroll === true || perms.col_CH === true || p.canViewCompanyPayroll === true
    );
    const rowCanManagePayrollRules = Boolean(
      adm?.canManagePayrollRules === true || perms.canManagePayrollRules === true || perms.col_CI === true || p.canManagePayrollRules === true
    );
    const rowCanDraftPayroll = Boolean(
      adm?.canDraftPayroll === true || perms.canDraftPayroll === true || perms.col_CJ === true || p.canDraftPayroll === true
    );
    const rowCanClosePayroll = Boolean(
      adm?.canClosePayroll === true || perms.canClosePayroll === true || perms.col_CK === true || p.canClosePayroll === true
    );
    const rowCanViewPersonalPayslip = Boolean(
      adm?.canViewPersonalPayslip === true || adm?.canViewOwnPayslip === true
      || perms.canViewPersonalPayslip === true || perms.col_CL === true || p.canViewPersonalPayslip === true
    );
    const payrollFlags = {
      CH: rowCanViewCompanyPayroll,
      CI: rowCanManagePayrollRules,
      CJ: rowCanDraftPayroll,
      CK: rowCanClosePayroll,
      CL: rowCanViewPersonalPayslip
    };
    const rowHasLiveCmHeader = Boolean(
      adm?.hasLiveCmHeader === true
      || p.hasLiveCmHeader === true
      || perms.hasLiveCmHeader === true
      || Number(adm?.rbacColumnCount || p.rbacColumnCount || 0) >= PHAN_QUYEN_91_COL_COUNT
      || typeof adm?.canCancelRefundOrder === 'boolean'
      || typeof perms.col_CM === 'boolean'
    );
    const rowCanCancelRefundOrder = Boolean(
      adm?.canCancelRefundOrder === true
      || perms.canCancelRefundOrder === true
      || perms.col_CM === true
      || p.canCancelRefundOrder === true
    );
    const cancelRefundFlags = {
      CM: rowCanCancelRefundOrder
    };

    const grantedCount = allFlagDefs.filter((d) => (detailFlags[d.col] === true || specialFlags[d.col] === true)).length
      + (groups.I ? 1 : 0);

    const sheetOrder = Number.isFinite(Number(p.sheetOrder)) && Number(p.sheetOrder) > 0
      ? Number(p.sheetOrder)
      : (Number.isFinite(Number(dirMatch?.sheetOrder)) && Number(dirMatch.sheetOrder) > 0
        ? Number(dirMatch.sheetOrder)
        : (Number.isFinite(Number(dirMatch?._dirIdx)) ? Number(dirMatch._dirIdx) : 999));

    staffRows.push(stripForbiddenStaffFields({
      docId: row.id,
      staffId: sid || String(p.staffId || ''),
      stableKey: String(p.stableKey || sid || row.id || ''),
      fullName: sanitizeOpsText(p.fullName || p.name || adm?.name || '', 120),
      title: sanitizeOpsText(p.title || p.role || adm?.title || dirMatch?.roleDisplay || '', 120),
      department: sanitizeOpsText(p.department || adm?.department || '', 80),
      branch: sanitizeOpsText(p.branch || p.office || adm?.branch || dirMatch?.branch || '', 60),
      branchCode: formatCanonicalBranchCode(p.branchCode || p.branch || adm?.branchCode || dirMatch?.branchCode || ''),
      costCenterOffice: rowCostCenterOffice,
      status: statusLabel,
      isWorking: !isPaused && !isDeparted,
      isPaused,
      isDeparted,
      klvEmail,
      ctvEmail: sanitizeOpsText(p.ctvEmail || adm?.ctvEmail || '', 160).toLowerCase(),
      supportEmail: sanitizeOpsText(p.supportEmail || '', 160).toLowerCase(),
      workPhone: sanitizeOpsText(p.workPhone || p.phone || dirMatch?.phone || '', 40),
      verifiedWorkEmail: sanitizeOpsText(p.verifiedWorkEmail || p.workEmail || dirMatch?.email || '', 160).toLowerCase(),
      layoutRole: sanitizeOpsText(p.layoutRole || adm?.layoutRole || '', 60),
      dataScope: normalizePhanQuyenDataScope(p.dataScope || adm?.dataScope || p.orderScope || 'own'),
      sheetOrder,
      rbacSource: String(adm?.rbacSource || p.rbacSource || ''),
      rbacSchemaVersion: String(adm?.rbacSchemaVersion || p.rbacSchemaVersion || ''),
      rbacColumnCount: Number(adm?.rbacColumnCount || p.rbacColumnCount || 0) || PHAN_QUYEN_78_COL_COUNT,
      hasLiveCaCgHeaders: Boolean(adm?.hasLiveCaCgHeaders === true || p.hasLiveCaCgHeaders === true || Number(adm?.rbacColumnCount || p.rbacColumnCount || 0) >= PHAN_QUYEN_85_COL_COUNT),
      hasLiveChClHeaders: Boolean(adm?.hasLiveChClHeaders === true || p.hasLiveChClHeaders === true || rowPayrollRbacSource === 'sheet_ch_cl' || Number(adm?.rbacColumnCount || p.rbacColumnCount || 0) >= PHAN_QUYEN_90_COL_COUNT),
      hasLiveCmHeader: rowHasLiveCmHeader,
      canCancelRefundOrder: rowCanCancelRefundOrder,
      isCheckboxRbac: isCheckboxRbacSource(adm?.rbacSource || p.rbacSource || ''),
      crossTabStatusConflict: p.crossTabStatusConflict === true,
      reconcileErrors: sanitizeOpsText(p.reconcileErrors || '', 400),
      syncedFromSheetAt: String(p.syncedFromSheetAt || adm?.syncedFromSheetAt || p.updatedAt || ''),
      attendanceViewScope: rowAttendanceViewScope,
      canMarkAttendance: rowCanMarkAttendance,
      attendanceMarkOffice: rowAttendanceMarkOffice,
      canReconcileAttendance: rowCanReconcileAttendance,
      canCloseCompanyAttendance: rowCanCloseCompanyAttendance,
      canAdjustAnnualLeave: rowCanAdjustAnnualLeave,
      attendanceOffice: rowAttendanceOffice,
      payrollRbacSource: rowPayrollRbacSource,
      payrollPermissionSource: rowPayrollRbacSource,
      canViewCompanyPayroll: rowCanViewCompanyPayroll,
      canManagePayrollRules: rowCanManagePayrollRules,
      canDraftPayroll: rowCanDraftPayroll,
      canClosePayroll: rowCanClosePayroll,
      canViewPersonalPayslip: rowCanViewPersonalPayslip,
      canViewOwnPayslip: rowCanViewPersonalPayslip,
      groups,
      detailFlags,
      specialFlags,
      attendanceFlags,
      payrollFlags,
      cancelRefundFlags,
      grantedCount,
      totalFlagsCount: allFlagDefs.length + 1
    }));
  }

  staffRows.sort((a, b) => {
    if (a.sheetOrder !== b.sheetOrder) return a.sheetOrder - b.sheetOrder;
    return String(a.staffId || '').localeCompare(String(b.staffId || ''));
  });

  const auditLogs = auditRaw
    .map((r) => r?.data || {})
    .filter((d) => String(d.action || '').startsWith('founder_rbac_') || String(d.targetType || '') === 'founder_rbac_matrix')
    .sort((a, b) => String(b.at || b.createdAt || '').localeCompare(String(a.at || a.createdAt || '')))
    .slice(0, 25)
    .map((d) => ({
      id: d.id || '',
      action: d.action || '',
      actorEmail: d.actorEmail || d.byEmail || '',
      staffId: d.staffId || d.targetId || '',
      summary: d.summary || d.message || '',
      changedKeys: Array.isArray(d.changedKeys) ? d.changedKeys : [],
      at: d.at || d.createdAt || ''
    }));

  const matrixHasCm = staffRows.some((r) => r.hasLiveCmHeader === true || Number(r.rbacColumnCount || 0) >= PHAN_QUYEN_91_COL_COUNT);
  const matrixHasChCl = staffRows.some((r) => r.hasLiveChClHeaders === true || Number(r.rbacColumnCount || 0) >= PHAN_QUYEN_90_COL_COUNT);
  const matrixHasCaCg = staffRows.some((r) => (
    r.hasLiveCaCgHeaders === true
    || Number(r.rbacColumnCount || 0) >= PHAN_QUYEN_85_COL_COUNT
    || (r.attendanceViewScope && r.attendanceViewScope !== 'none')
    || (r.attendanceOffice && r.attendanceOffice !== 'NONE')
  ));
  const matrixColCount = matrixHasCm
    ? PHAN_QUYEN_91_COL_COUNT
    : (matrixHasChCl
      ? PHAN_QUYEN_90_COL_COUNT
      : (matrixHasCaCg ? PHAN_QUYEN_85_COL_COUNT : PHAN_QUYEN_75_COLUMNS.length));
  const matrixRange = matrixColCount >= PHAN_QUYEN_91_COL_COUNT
    ? PHAN_QUYEN_91_RANGE
    : (matrixColCount >= PHAN_QUYEN_90_COL_COUNT
      ? PHAN_QUYEN_90_RANGE
      : (matrixColCount >= PHAN_QUYEN_85_COL_COUNT ? PHAN_QUYEN_85_RANGE : (matrixColCount >= 78 ? 'A:BZ' : 'A:BX')));
  const liveSafetyGates = config?.liveSafetyGates || resolveLiveSafetyGates(config, dataEnv);

  return jsonResponse({
    ok: true,
    dataEnv,
    founderOnly: true,
    columnCount: matrixColCount,
    range: matrixRange,
    hasLiveCaCgHeaders: matrixHasCaCg,
    hasLiveChClHeaders: matrixHasChCl,
    hasLiveCmHeader: matrixHasCm,
    liveSafetyGates,
    directoryUpdatedAt: String(pubDirDoc?.data?.updatedAt || privDirDoc?.data?.updatedAt || ''),
    flagCatalog: {
      groups: PHAN_QUYEN_75_GROUP_COLS,
      children: PHAN_QUYEN_75_CHILD_FLAGS,
      specials: PHAN_QUYEN_75_SPECIAL_FLAGS,
      attendance: PHAN_QUYEN_ATTENDANCE_COLS_CA_CG,
      payroll: PHAN_QUYEN_PAYROLL_COLS_CH_CL,
      cancelRefund: [PHAN_QUYEN_CANCEL_REFUND_COL_CM]
    },
    staff: staffRows,
    auditLogs
  }, 200, corsHeaders);
}

async function handleSaveFounderStaffRbac(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
  if (!isStrictFounderRbacConsoleActor(actor, dataEnv)) {
    return jsonResponse({
      ok: false,
      error: 'FOUNDER_ONLY_FORBIDDEN',
      message: 'Chỉ Founder mới được phép chỉnh sửa Phân quyền gốc (78 cột).'
    }, 403, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const isCreate = body?.isNew === true || !String(body?.staffId || '').trim();
  const fullName = sanitizeOpsText(body?.fullName || body?.name || '', 120);
  if (!fullName) {
    return jsonResponse({ ok: false, error: 'FULL_NAME_REQUIRED', message: 'Vui lòng nhập họ tên nhân sự.' }, 400, corsHeaders);
  }

  const rawStatus = sanitizeOpsText(body?.status || 'ĐANG LÀM', 40).toUpperCase();
  const statusNorm = rawStatus.includes('TẠM') || rawStatus.includes('TAM')
    ? 'TẠM NGHỈ'
    : (rawStatus.includes('ĐÃ NGHỈ') || rawStatus.includes('DA NGHI') ? 'ĐÃ NGHỈ' : 'ĐANG LÀM');
  const klvEmail = sanitizeOpsText(body?.klvEmail || body?.email || '', 160).toLowerCase();
  const ctvEmail = sanitizeOpsText(body?.ctvEmail || '', 160).toLowerCase();
  const title = sanitizeOpsText(body?.title || '', 120);
  const department = sanitizeOpsText(body?.department || '', 80);
  const branch = sanitizeOpsText(body?.branch || '', 60);
  const branchCode = formatCanonicalBranchCode(body?.branchCode || branch || '');
  const branchLabel = branchCode ? (OPS_BRANCH_LABELS[branchCode] || formatBranchDisplayLabel(branchCode)) : branch;
  const layoutRole = sanitizeOpsText(body?.layoutRole || '', 60);
  const dataScope = normalizePhanQuyenDataScope(body?.dataScope || body?.orderScope || 'own');
  const workPhone = sanitizeOpsText(body?.workPhone || body?.phone || '', 40);
  const verifiedWorkEmailRaw = sanitizeOpsText(body?.verifiedWorkEmail || body?.workEmail || '', 160).toLowerCase();
  const verifiedWorkEmail = isBasicValidEmail(verifiedWorkEmailRaw)
    ? verifiedWorkEmailRaw
    : (isBasicValidEmail(klvEmail) ? klvEmail : '');

  const [existingProfilesRaw, existingAdminsRaw, pubDirDoc, privDirDoc, existingFastMapDoc] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 200, maxDocs: 400, maxPages: 2 }, fetcher).catch(() => []),
    fsDrainCollection(env, saToken, 'portal_admins', { pageSize: 200, maxDocs: 400, maxPages: 2 }, fetcher).catch(() => []),
    fsGetDoc(env, saToken, 'portal_public', 'directory', fetcher).catch(() => null),
    fsGetDoc(env, saToken, 'portal_private', 'directory', fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, STAFF_IDENTITY_FAST_MAP_DOC_ID, fetcher).catch(() => null)
  ]);

  let staffId = extractCanonicalStaffIdStrict(body?.staffId || '');
  if (isCreate || !staffId) {
    // Allocate next canonical NVxxx sequentially above max existing staffId
    let maxNum = 28;
    for (const r of existingProfilesRaw) {
      const m = /^NV(\d+)$/i.exec(String(r?.data?.staffId || r?.id || '').trim());
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    staffId = formatStaffInternalId(maxNum + 1);
  }

  const prevProfRow = existingProfilesRaw.find((r) => extractCanonicalStaffIdStrict(r?.data?.staffId || r?.id || '') === staffId && !/^HIST:/i.test(String(r?.id || r?.data?.stableKey || '')));
  const prevProf = prevProfRow?.data || null;
  const prevKlvEmail = String(prevProf?.klvEmail || prevProf?.email || '').trim().toLowerCase();
  const stableKey = statusNorm === 'ĐÃ NGHỈ'
    ? (String(prevProf?.stableKey || '').startsWith('HIST:') ? prevProf.stableKey : `HIST:${staffId}:${Date.now().toString().slice(-4)}`)
    : staffId;

  const groupsIn = (body?.groups && typeof body.groups === 'object') ? body.groups : {};
  const detailFlagsIn = (body?.detailFlags && typeof body.detailFlags === 'object') ? body.detailFlags : {};
  const specialFlagsIn = (body?.specialFlags && typeof body.specialFlags === 'object') ? body.specialFlags : {};
  const attendanceFlagsIn = (body?.attendanceFlags && typeof body.attendanceFlags === 'object') ? body.attendanceFlags : {};
  const payrollFlagsIn = (body?.payrollFlags && typeof body.payrollFlags === 'object') ? body.payrollFlags : {};
  const cancelRefundFlagsIn = (body?.cancelRefundFlags && typeof body.cancelRefundFlags === 'object')
    ? { ...body.cancelRefundFlags }
    : {};
  if (cancelRefundFlagsIn.CM === undefined && body?.canCancelRefundOrder !== undefined) {
    cancelRefundFlagsIn.CM = Boolean(body.canCancelRefundOrder);
  }
  if (cancelRefundFlagsIn.CM === undefined && specialFlagsIn.CM !== undefined) {
    cancelRefundFlagsIn.CM = Boolean(specialFlagsIn.CM);
  }
  const hasExplicitAttendanceIn = Object.keys(attendanceFlagsIn).length > 0;
  const hasExplicitPayrollIn = Object.keys(payrollFlagsIn).length > 0;
  const hasExplicitCmIn = Object.keys(cancelRefundFlagsIn).length > 0;
  const supportEmailIn = sanitizeOpsText(body?.supportEmail || prevProf?.supportEmail || '', 160).toLowerCase();

  const perm75 = resolveEffectivePhanQuyen75Permissions({
    staffId,
    stableKey,
    status: statusNorm,
    klvEmail,
    ctvEmail,
    layoutRole,
    orderScope: dataScope === 'all' ? 'Toàn công ty' : (dataScope === 'branch' ? 'Chi nhánh' : 'Cá nhân'),
    groups: groupsIn,
    detailFlags: detailFlagsIn,
    specialFlags: specialFlagsIn,
    attendanceFlags: attendanceFlagsIn,
    payrollFlags: payrollFlagsIn,
    cancelRefundFlags: cancelRefundFlagsIn
  }, {
    hasLiveCaCgHeaders: hasExplicitAttendanceIn,
    hasLiveChClHeaders: hasExplicitPayrollIn,
    hasLiveCmHeader: hasExplicitCmIn
  });

  const costCenterOffice = normalizeCostCenterOfficeCode(body?.costCenterOffice || branchCode || prevProf?.costCenterOffice);
  const parsedRowLike = {
    staffId,
    stableKey,
    fullName,
    name: fullName,
    title,
    department,
    branch: branchLabel,
    branchLabel,
    branchCode,
    costCenterOffice,
    status: statusNorm,
    employmentStatus: perm75.employmentStatus,
    isWorking: perm75.isWorking,
    isPaused: perm75.isPaused,
    isDeparted: perm75.isDeparted,
    isFrozenHist: perm75.isFrozenHist,
    klvEmail,
    ctvEmail,
    supportEmail: supportEmailIn,
    layoutRole,
    orderScope: dataScope,
    dataScope,
    hasLiveCaCgHeaders: perm75.hasLiveCaCgHeaders,
    hasLiveChClHeaders: perm75.hasLiveChClHeaders,
    hasLiveCmHeader: perm75.hasLiveCmHeader,
    ...(perm75.hasLiveCmHeader ? { canCancelRefundOrder: perm75.canCancelRefundOrder } : {}),
    attendanceViewScope: perm75.attendanceViewScope,
    canMarkAttendance: perm75.canMarkAttendance,
    attendanceMarkOffice: perm75.attendanceMarkOffice,
    canReconcileAttendance: perm75.canReconcileAttendance,
    canCloseCompanyAttendance: perm75.canCloseCompanyAttendance,
    canAdjustAnnualLeave: perm75.canAdjustAnnualLeave,
    attendanceOffice: perm75.attendanceOffice,
    payrollRbacSource: perm75.payrollRbacSource,
    payrollPermissionSource: perm75.payrollRbacSource,
    canViewCompanyPayroll: perm75.canViewCompanyPayroll,
    canManagePayrollRules: perm75.canManagePayrollRules,
    canDraftPayroll: perm75.canDraftPayroll,
    canClosePayroll: perm75.canClosePayroll,
    canViewPersonalPayslip: perm75.canViewPersonalPayslip,
    canViewOwnPayslip: perm75.canViewPersonalPayslip,
    loginAllowed: perm75.loginAllowed,
    chotQuyen: perm75.isApprovedS === true,
    isApprovedS: perm75.isApprovedS === true,
    effectivePermissions: perm75.effective || {}
  };

  const maxOrder = existingProfilesRaw.reduce((m, r) => Math.max(m, Number(r?.data?.sheetOrder) || 0), 0);
  const nextSheetOrder = Number.isFinite(Number(body?.sheetOrder)) && Number(body.sheetOrder) > 0
    ? Number(body.sheetOrder)
    : (Number.isFinite(Number(prevProf?.sheetOrder)) && Number(prevProf.sheetOrder) > 0 ? Number(prevProf.sheetOrder) : maxOrder + 1);

  const nextProfile = {
    ...(prevProf || {}),
    staffId,
    stableKey,
    fullName,
    name: fullName,
    department,
    title,
    branch: branchLabel,
    office: branchLabel,
    branchCode,
    costCenterOffice,
    status: statusNorm,
    employmentStatus: perm75.employmentStatus,
    active: perm75.isWorking,
    paused: perm75.isPaused,
    departed: perm75.isDeparted,
    readOnlyHistory: perm75.isFrozenHist,
    email: klvEmail,
    klvEmail,
    ctvEmail,
    supportEmail: supportEmailIn,
    workPhone,
    phone: workPhone,
    workEmail: verifiedWorkEmail,
    verifiedWorkEmail,
    layoutRole,
    orderScope: dataScope,
    dataScope,
    attendanceViewScope: perm75.attendanceViewScope,
    canMarkAttendance: perm75.canMarkAttendance,
    attendanceMarkOffice: perm75.attendanceMarkOffice,
    canReconcileAttendance: perm75.canReconcileAttendance,
    canCloseCompanyAttendance: perm75.canCloseCompanyAttendance,
    canAdjustAnnualLeave: perm75.canAdjustAnnualLeave,
    attendanceOffice: perm75.attendanceOffice,
    canViewDutySchedule: Boolean(perm75.effective?.canViewDutySchedule),
    canManageDutySchedule: Boolean(perm75.effective?.canManageDutySchedule),
    payrollRbacSource: perm75.payrollRbacSource,
    payrollPermissionSource: perm75.payrollRbacSource,
    canViewCompanyPayroll: perm75.canViewCompanyPayroll,
    canManagePayrollRules: perm75.canManagePayrollRules,
    canDraftPayroll: perm75.canDraftPayroll,
    canClosePayroll: perm75.canClosePayroll,
    canViewPersonalPayslip: perm75.canViewPersonalPayslip,
    canViewOwnPayslip: perm75.canViewPersonalPayslip,
    hasLiveCaCgHeaders: perm75.hasLiveCaCgHeaders,
    hasLiveChClHeaders: perm75.hasLiveChClHeaders,
    hasLiveCmHeader: perm75.hasLiveCmHeader,
    ...(perm75.hasLiveCmHeader ? { canCancelRefundOrder: perm75.canCancelRefundOrder } : {}),
    sheetOrder: nextSheetOrder,
    rbacSource: PHAN_QUYEN_CANONICAL_RBAC_SOURCE,
    rbacSchemaVersion: perm75.rbacSchemaVersion,
    rbacColumnCount: perm75.rbacColumnCount,
    syncedFromSheetAt: nowIso,
    updatedAt: nowIso,
    updatedBy: actor.email,
    ...(!prevProf ? { createdAt: nowIso, dataEnv } : {})
  };

  const targetProfileDocId = prevProfRow?.id || staffId;
  const adminByEmail = new Map();
  for (const r of existingAdminsRaw) {
    const em = String(r?.data?.email || r?.id || '').trim().toLowerCase();
    if (em) adminByEmail.set(em, r.data || {});
  }

  let revokedOldEmail = '';
  if (prevKlvEmail && klvEmail && prevKlvEmail !== klvEmail && !isAutoRevokeProtectedEmail(prevKlvEmail)) {
    const oldAdm = adminByEmail.get(prevKlvEmail) || { email: prevKlvEmail };
    const revokedDoc = {
      ...oldAdm,
      email: prevKlvEmail,
      active: false,
      loginLocked: true,
      revokedReason: 'FOUNDER_CONSOLE_EMAIL_CHANGED',
      replacedByEmail: klvEmail,
      staffId,
      rbacSource: PHAN_QUYEN_CANONICAL_RBAC_SOURCE,
      permissions: { ...(oldAdm.permissions || {}), canLoginKlv: false, ops_access: false },
      updatedAt: nowIso
    };
    await fsPatchDoc(env, saToken, 'portal_admins', prevKlvEmail, revokedDoc, Object.keys(revokedDoc), fetcher);
    revokedOldEmail = prevKlvEmail;
  }

  let savedAdminDoc = null;
  let nv007MirrorResult = null;
  if (klvEmail) {
    const prevAdm = adminByEmail.get(klvEmail) || null;
    savedAdminDoc = buildPortalAdminRecordFromPhanQuyen75Row(parsedRowLike, prevAdm, nowIso);
    // Preserve explicit group switches so UI re-hydrates exact parent switch states
    const groupPerms = {};
    for (const g of PHAN_QUYEN_75_GROUP_COLS) {
      if (g.col !== 'F' && g.col !== 'S') {
        groupPerms[`grp_${g.col}`] = groupsIn[g.col] === true;
      }
    }
    savedAdminDoc = {
      ...savedAdminDoc,
      permissions: {
        ...(savedAdminDoc.permissions || {}),
        ...groupPerms
      }
    };
  }

  const isNv007Save = Boolean(
    savedAdminDoc
    && (staffId === 'NV007' || klvEmail === NV007_PRIMARY_EMAIL || klvEmail === NV007_MIRROR_EMAIL)
  );
  if (isNv007Save) {
    const nv007MirrorEmail = klvEmail === NV007_MIRROR_EMAIL
      ? NV007_PRIMARY_EMAIL
      : (isBasicValidEmail(supportEmailIn) && supportEmailIn !== klvEmail ? supportEmailIn : NV007_MIRROR_EMAIL);
    nv007MirrorResult = await syncNv007DualRecordMirrorInTx(env, saToken, {
      staffProfileDocId: targetProfileDocId,
      nextProfile,
      primaryEmail: klvEmail,
      primaryAdminDoc: savedAdminDoc,
      mirrorEmail: nv007MirrorEmail,
      nowIso,
      fetcher
    });
  } else {
    await fsPatchDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, targetProfileDocId, nextProfile, Object.keys(nextProfile), fetcher);
    if (klvEmail && savedAdminDoc) {
      await fsPatchDoc(env, saToken, 'portal_admins', klvEmail, savedAdminDoc, Object.keys(savedAdminDoc), fetcher);
      const founderMirrorEmail = resolveFounderPairMirrorTarget(staffId, klvEmail, ctvEmail);
      if (founderMirrorEmail && founderMirrorEmail !== klvEmail) {
        const existingFounderMirror = adminByEmail.get(founderMirrorEmail) || null;
        const founderMirrorDoc = buildFounderPairMirrorAdminDoc(savedAdminDoc, existingFounderMirror, founderMirrorEmail, nowIso);
        await fsPatchDoc(env, saToken, 'portal_admins', founderMirrorEmail, founderMirrorDoc, Object.keys(founderMirrorDoc), fetcher);
      }
    }
  }

  // Immediately rebuild & publish portal_public/directory + portal_private/directory + stamp in exact 1:1 order
  const parseDir = (doc) => {
    if (!doc?.data || typeof doc.data.json !== 'string') return null;
    try { return JSON.parse(doc.data.json); } catch { return null; }
  };
  const baseDir = parseDir(pubDirDoc) || parseDir(privDirDoc) || {};
  const dirBySid = new Map();
  const dirByName = new Map();
  for (const s of (Array.isArray(baseDir?.staff) ? baseDir.staff : [])) {
    const sSid = extractCanonicalStaffIdStrict(s?.staffId || '');
    const sNk = normalizeFoldedStaffName(s?.name || '');
    if (sSid) dirBySid.set(sSid, s);
    if (sNk) dirByName.set(sNk, s);
  }
  const allNextProfiles = [
    ...existingProfilesRaw.filter((r) => (r?.id || '') !== targetProfileDocId).map((r) => r?.data).filter(Boolean),
    nextProfile
  ];
  const dirEntries = buildDirectoryEntriesFromProfiles(allNextProfiles, dirBySid, dirByName);
  const nextDirObj = buildPublicDirectoryPayload(dirEntries, baseDir, { ensureVerifiedActiveStaff: false });
  const dirWritePayload = { json: JSON.stringify(nextDirObj), updatedAt: nowIso, updatedBy: actor.email };
  await Promise.all([
    fsPatchDoc(env, saToken, 'portal_private', 'directory', dirWritePayload, ['json', 'updatedAt', 'updatedBy'], fetcher).catch(() => null),
    fsPatchDoc(env, saToken, 'portal_public', 'directory', dirWritePayload, ['json', 'updatedAt', 'updatedBy'], fetcher).catch(() => null),
    fsPatchDoc(env, saToken, 'portal_public', 'stamp', { directoryUpdatedAt: nowIso, updatedAt: nowIso, publicHash: `dir-${Date.now()}` }, ['directoryUpdatedAt', 'updatedAt', 'publicHash'], fetcher).catch(() => null)
  ]);

  const nextFastMap = buildStaffIdentityFastMap(
    allNextProfiles.map((p) => ({ ...p, isWorking: p.active !== false && !p.paused && !p.departed })),
    allNextProfiles,
    existingFastMapDoc?.data || null,
    nowIso
  );
  await fsPatchDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, STAFF_IDENTITY_FAST_MAP_DOC_ID, nextFastMap, ['version', 'updatedAt', 'byEmail', 'byUid'], fetcher).catch(() => null);

  // Immutable audit log
  const changedKeys = Object.entries(perm75.effective || {})
    .filter(([, v]) => v === true)
    .map(([k]) => k);
  const auditDocId = `frbac_${Date.now()}_${cleanOpsDocId(staffId, 16)}`;
  await fsPatchDoc(env, saToken, OPS_COLLECTIONS.AUDIT_LOGS, auditDocId, {
    id: auditDocId,
    action: isCreate ? 'founder_rbac_create' : 'founder_rbac_update',
    targetType: 'founder_rbac_matrix',
    targetId: staffId,
    staffId,
    actorEmail: actor.email,
    byEmail: actor.email,
    summary: `${isCreate ? 'Tạo mới' : 'Cập nhật'} ${staffId} (${fullName}) · ${statusNorm} · ${changedKeys.length} quyền hiệu lực${revokedOldEmail ? ` · Thu hồi ${revokedOldEmail}` : ''}`,
    changedKeys: changedKeys.slice(0, 40),
    at: nowIso,
    createdAt: nowIso
  }, ['id', 'action', 'targetType', 'targetId', 'staffId', 'actorEmail', 'byEmail', 'summary', 'changedKeys', 'at', 'createdAt'], fetcher).catch(() => null);

  // v6.11.48: 2-Way Web -> Google Sheet PHÂN QUYỀN writeback (strict allowlist + hard block R/BK/BL + formula protection)
  let sheetWriteback = { ok: false, skipped: true, reason: 'PILOT_ENV_SKIP' };
  if (dataEnv === 'live' && body?.skipSheetWriteback !== true) {
    const cellPatches = {};
    const preProtectedColsSkipped = [];
    for (const g of PHAN_QUYEN_75_GROUP_COLS) {
      if (!(g.col in groupsIn)) continue;
      if (PHAN_QUYEN_PROTECTED_NO_WRITE_COLS.has(g.col)) {
        if (!preProtectedColsSkipped.includes(g.col)) preProtectedColsSkipped.push(g.col);
        continue;
      }
      if (!PHAN_QUYEN_FORMULA_COLS.has(g.col) && PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(g.col)) {
        cellPatches[g.col] = Boolean(groupsIn[g.col]);
      }
    }
    for (const c of PHAN_QUYEN_75_CHILD_FLAGS) {
      if (!(c.col in detailFlagsIn)) continue;
      if (!PHAN_QUYEN_FORMULA_COLS.has(c.col) && PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(c.col)) {
        cellPatches[c.col] = Boolean(detailFlagsIn[c.col]);
      }
    }
    for (const s of PHAN_QUYEN_75_SPECIAL_FLAGS) {
      if (!(s.col in specialFlagsIn)) continue;
      if (PHAN_QUYEN_PROTECTED_NO_WRITE_COLS.has(s.col)) {
        if (!preProtectedColsSkipped.includes(s.col)) preProtectedColsSkipped.push(s.col);
        continue;
      }
      if (!PHAN_QUYEN_FORMULA_COLS.has(s.col) && PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(s.col)) {
        cellPatches[s.col] = Boolean(specialFlagsIn[s.col]);
      }
    }
    for (const a of PHAN_QUYEN_ATTENDANCE_COLS_CA_CG) {
      if (!(a.col in attendanceFlagsIn)) continue;
      if (PHAN_QUYEN_WRITABLE_DROPDOWN_COLS.has(a.col)) {
        cellPatches[a.col] = formatAttendanceDropdownForSheet(a.col, attendanceFlagsIn[a.col]);
      } else if (PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(a.col) || PHAN_QUYEN_85_90_WRITABLE_CHECKBOX_COLS.has(a.col)) {
        cellPatches[a.col] = Boolean(attendanceFlagsIn[a.col]);
      }
    }
    for (const pr of PHAN_QUYEN_PAYROLL_COLS_CH_CL) {
      if (!(pr.col in payrollFlagsIn)) continue;
      if (PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(pr.col) || PHAN_QUYEN_85_90_WRITABLE_CHECKBOX_COLS.has(pr.col)) {
        cellPatches[pr.col] = Boolean(payrollFlagsIn[pr.col]);
      }
    }
    if ('CM' in cancelRefundFlagsIn) {
      cellPatches.CM = Boolean(cancelRefundFlagsIn.CM);
    }
    sheetWriteback = await writePhanQuyenRowBackToSheet(env, saToken, {
      staffId,
      klvEmail,
      fullName,
      cellPatches,
      protectedColsSkipped: preProtectedColsSkipped,
      effectiveDetailFlags: detailFlagsIn,
      updatedAt: nowIso,
      updatedBy: actor.email
    }, fetcher).catch((wbErr) => ({ ok: false, error: wbErr?.message || 'SHEET_WRITEBACK_ERROR' }));
  }

  const liveSafetyGates = config?.liveSafetyGates || resolveLiveSafetyGates(config, dataEnv);
  return jsonResponse({
    ok: true,
    dataEnv,
    staffId,
    stableKey,
    status: statusNorm,
    klvEmail,
    revokedOldEmail,
    effectivePermissions: perm75.effective || {},
    groupChildConflicts: perm75.groupChildConflicts || [],
    grantedCount: changedKeys.length,
    directoryCount: nextDirObj.staff.length,
    ...(nv007MirrorResult ? { nv007MirrorResult } : {}),
    liveSafetyGates,
    sheetWriteback,
    syncedAt: nowIso
  }, 200, corsHeaders);
}

function colLetterToZeroBasedIndex(colLetter) {
  const s = String(colLetter || '').trim().toUpperCase();
  if (!/^[A-Z]{1,2}$/.test(s)) return -1;
  let n = 0;
  for (let i = 0; i < s.length; i += 1) {
    n = (n * 26) + (s.charCodeAt(i) - 64);
  }
  return n - 1;
}

function isSheetFormulaCell(rawVal) {
  return typeof rawVal === 'string' && rawVal.trim().startsWith('=');
}

function parseSheetCellBoolLoose(rawVal) {
  if (rawVal === true) return true;
  if (rawVal === false || rawVal === null || rawVal === undefined) return false;
  const s = String(rawVal).trim().toLowerCase();
  if (s.startsWith('=')) return false;
  return s === 'true' || s === '1' || s === 'yes' || s === 'x' || s === 'co' || s === 'có';
}

function extractEmailTokensForWritebackMatch(rawCell) {
  if (isSheetFormulaCell(rawCell)) return [];
  return String(rawCell ?? '')
    .split(/[\s,;\/|]+/)
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x.includes('@') && x.includes('.'));
}

function extractStrictStaffIdFromLabelNoHist(rawLabel) {
  if (isSheetFormulaCell(rawLabel)) return '';
  const s = String(rawLabel ?? '').trim();
  if (!s || /HIST:/i.test(s)) return '';
  const exact = extractCanonicalStaffIdStrict(s);
  if (exact) return exact;
  const m = s.match(/(?:^|[\s·•\-–—|(])(NV\d{3,})(?=$|[\s·•\-–—|),])/i);
  return m ? m[1].toUpperCase() : '';
}

function isHistoricalPhanQuyenWritebackRow(row, colMap) {
  const rawAK = String(row[colMap.stableKey] ?? '').trim().toUpperCase();
  const rawT = String(row[colMap.staffId] ?? '').trim().toUpperCase();
  const rawB = String(row[colMap.staffLabel] ?? '').trim().toUpperCase();
  if (/^HIST:/i.test(rawAK) || /^HIST:/i.test(rawT) || /(?:^|[\s·•\-–—|(:])HIST:/i.test(rawB)) {
    return true;
  }
  return false;
}

function formatAttendanceDropdownForSheet(col, rawVal) {
  if (col === 'CA') {
    const s = normalizeAttendanceViewScope(rawVal);
    if (s === 'all') return 'Toàn công ty';
    if (s === 'branch') return 'VP mình';
    if (s === 'own') return 'Cá nhân';
    return 'Không';
  }
  if (col === 'CC') {
    const c = normalizeAttendanceMarkOfficeCode(rawVal);
    if (c === 'VPHN') return 'HÀ NỘI';
    if (c === 'VPPT') return 'PHÚ THỌ';
    if (c === 'VPĐN') return 'ĐÀ NẴNG';
    return '';
  }
  if (col === 'CG') {
    const c = normalizeAttendanceOfficeCode(rawVal);
    if (c === 'VPHN') return 'HÀ NỘI';
    if (c === 'VPPT') return 'PHÚ THỌ';
    if (c === 'VPĐN') return 'ĐÀ NẴNG';
    return 'Không chấm công';
  }
  return sanitizeOpsText(rawVal ?? '', 60);
}

export function sanitizePhanQuyenWritebackPatches(rawPatches = {}) {
  const safePatches = {};
  const protectedColsSkipped = [];
  const disallowedColsSkipped = [];
  if (!rawPatches || typeof rawPatches !== 'object') {
    return { safePatches, protectedColsSkipped, disallowedColsSkipped };
  }
  for (const [colRaw, val] of Object.entries(rawPatches)) {
    const col = String(colRaw || '').trim().toUpperCase();
    if (!col) continue;
    if (PHAN_QUYEN_PROTECTED_NO_WRITE_COLS.has(col) || PHAN_QUYEN_FOUNDER_PROTECTED_COLS.has(col)) {
      if (!protectedColsSkipped.includes(col)) protectedColsSkipped.push(col);
      continue;
    }
    const isDropdown = PHAN_QUYEN_WRITABLE_DROPDOWN_COLS.has(col);
    const isCheckbox = PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(col) || PHAN_QUYEN_85_90_WRITABLE_CHECKBOX_COLS.has(col);
    if (PHAN_QUYEN_FORMULA_COLS.has(col) || (!isCheckbox && !isDropdown)) {
      if (!disallowedColsSkipped.includes(col)) disallowedColsSkipped.push(col);
      continue;
    }
    safePatches[col] = isDropdown
      ? formatAttendanceDropdownForSheet(col, val)
      : (typeof val === 'boolean' ? val : Boolean(val));
  }
  return { safePatches, protectedColsSkipped, disallowedColsSkipped };
}

/**
 * Dynamic row locator for tab PHÂN QUYỀN (v6.11.48):
 *  - Scans from Row 3 (rIdx = 2) to include staff sitting above Row 4 header (e.g., NV023)
 *  - Dynamically detects header row (Row 4) & column indices (staffId, stableKey, staffLabel, klvEmail, loginEmail, title, status)
 *  - Hard-stops before Row 35+ technical reference table via isPhanQuyenTechnicalStopRow
 *  - Strictly excludes departed historical rows (HIST:*, e.g. HIST:NV024:29) and enforces exact canonical staffId matching
 */
export function findPhanQuyenTargetRow(rows = [], opts = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const targetSid = extractCanonicalStaffIdStrict(opts.staffId || '');
  const targetEmail = String(opts.klvEmail || '').trim().toLowerCase();
  const headerIdx = detectPhanQuyenHeaderRowIndex(list);
  const headerRow = headerIdx >= 0 && Array.isArray(list[headerIdx]) ? list[headerIdx] : [];
  const headerMap = headerRow.length ? resolvePhanQuyen75HeaderMap(headerRow) : { byKey: {}, byCol: {} };
  const byKey = headerMap.byKey || {};
  const byCol = headerMap.byCol || {};
  const pickIdx = (key, col, fallback) => (
    byKey[key] !== undefined ? byKey[key] : (byCol[col] !== undefined ? byCol[col] : fallback)
  );
  const colMap = {
    staffId: pickIdx('staffId', 'T', 19),
    stableKey: pickIdx('stableKey', 'AK', 36),
    staffLabel: pickIdx('staffLabelOrId', 'B', 1),
    klvEmail: pickIdx('klvEmail', 'W', 22),
    loginEmail: pickIdx('loginEmail', 'D', 3),
    title: pickIdx('title', 'C', 2),
    status: pickIdx('status', 'E', 4)
  };

  let stoppedAtRow = null;
  for (let rIdx = 2; rIdx < list.length; rIdx += 1) {
    if (rIdx === headerIdx) continue;
    const row = Array.isArray(list[rIdx]) ? list[rIdx] : [];
    if (!row.length || row.every((c) => !String(c ?? '').trim())) continue;

    if ((headerIdx >= 0 ? rIdx > headerIdx : rIdx >= 3) && isPhanQuyenTechnicalStopRow(row)) {
      stoppedAtRow = rIdx + 1;
      break;
    }
    if (isHistoricalPhanQuyenWritebackRow(row, colMap)) continue;

    const cellT = row[colMap.staffId];
    const cellAK = row[colMap.stableKey];
    const cellB = row[colMap.staffLabel];
    const sidT = isSheetFormulaCell(cellT) ? '' : extractCanonicalStaffIdStrict(cellT || '');
    const sidAK = isSheetFormulaCell(cellAK) ? '' : extractCanonicalStaffIdStrict(cellAK || '');
    const sidB = (!sidT && !isSheetFormulaCell(cellB)) ? extractStrictStaffIdFromLabelNoHist(cellB) : '';

    if (targetSid) {
      if (sidT === targetSid || sidAK === targetSid || (!sidT && sidB === targetSid)) {
        return { rowNumber: rIdx + 1, rowIndex: rIdx, headerIdx, colMap, stoppedAtRow };
      }
      continue;
    }
    if (targetEmail) {
      const emWTokens = extractEmailTokensForWritebackMatch(row[colMap.klvEmail]);
      const emDTokens = extractEmailTokensForWritebackMatch(row[colMap.loginEmail]);
      if (emWTokens.includes(targetEmail) || emDTokens.includes(targetEmail)) {
        return { rowNumber: rIdx + 1, rowIndex: rIdx, headerIdx, colMap, stoppedAtRow };
      }
    }
  }
  return { rowNumber: 0, rowIndex: -1, headerIdx, colMap, stoppedAtRow };
}

async function enqueuePhanQuyenWebWriteback(env, saToken, entry, fetcher = fetch) {
  const sanitizedEntry = sanitizePhanQuyenWritebackPatches(entry?.cellPatches || {});
  if (!Object.keys(sanitizedEntry.safePatches).length) {
    return {
      queued: false,
      skipped: true,
      reason: 'NO_WRITABLE_CELL_PATCHES',
      protectedColsSkipped: sanitizedEntry.protectedColsSkipped,
      disallowedColsSkipped: sanitizedEntry.disallowedColsSkipped
    };
  }
  const existingDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, PHAN_QUYEN_WEB_WRITEBACK_QUEUE_DOC_ID, fetcher).catch(() => null);
  let items = [];
  if (existingDoc?.data?.itemsJson && typeof existingDoc.data.itemsJson === 'string') {
    try {
      const parsed = JSON.parse(existingDoc.data.itemsJson);
      if (Array.isArray(parsed)) items = parsed;
    } catch {}
  }
  const key = String(entry.staffId || entry.klvEmail || '').trim().toUpperCase();
  const prevIdx = items.findIndex((it) => String(it.staffId || it.klvEmail || '').trim().toUpperCase() === key);
  const prevSafePatches = prevIdx >= 0
    ? sanitizePhanQuyenWritebackPatches(items[prevIdx]?.cellPatches || {}).safePatches
    : {};
  const mergedPatches = { ...prevSafePatches, ...sanitizedEntry.safePatches };
  const nextItem = {
    id: entry.id || `wb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    staffId: String(entry.staffId || '').trim().toUpperCase(),
    klvEmail: String(entry.klvEmail || '').trim().toLowerCase(),
    fullName: sanitizeOpsText(entry.fullName || '', 120),
    rowNumber: Number(entry.rowNumber || 0) || 0,
    cellPatches: mergedPatches,
    updatedAt: entry.updatedAt || new Date().toISOString(),
    updatedBy: String(entry.updatedBy || '').trim().toLowerCase()
  };
  if (prevIdx >= 0) items[prevIdx] = nextItem;
  else items.push(nextItem);
  if (items.length > 60) items = items.slice(-60);
  const nowIso = new Date().toISOString();
  await fsPatchDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, PHAN_QUYEN_WEB_WRITEBACK_QUEUE_DOC_ID, {
    itemsJson: JSON.stringify(items),
    pendingCount: items.length,
    updatedAt: nowIso
  }, ['itemsJson', 'pendingCount', 'updatedAt'], fetcher);
  return { queued: true, itemId: nextItem.id, pendingCount: items.length };
}

/**
 * 2-Way Web -> Google Sheet PHÂN QUYỀN (gid=2026122219) Writeback Engine (v6.11.48):
 *  - Hard-blocks protected columns BK, BL, R BEFORE both Layer 1 (Sheets API) and Layer 2 (GAS queue)
 *  - Enforces strict allowlist PHAN_QUYEN_WRITABLE_CHECKBOX_COLS (F..Q, S, AM..BD, BM..BZ)
 *  - Reads Sheet with valueRenderOption=FORMULA and NEVER overwrites any cell starting with '='
 *  - Guards against sibling privilege escalation when flipping a parent group (J/K/L/M) from FALSE -> TRUE
 *  - Scans from Row 3 (rIdx=2, rescuing NV023), skips Row 4 header, stops before Row 35+ technical table, ignores HIST:* rows
 */
export async function writePhanQuyenRowBackToSheet(env, saToken, opts = {}, fetcher = fetch) {
  const sheetId = cleanOpsDocId(opts.sheetId || env?.STAFF_MASTER_SHEET_ID || STAFF_SHEET_ID_DEFAULT, 80) || STAFF_SHEET_ID_DEFAULT;
  const staffId = extractCanonicalStaffIdStrict(opts.staffId || '');
  const klvEmail = String(opts.klvEmail || '').trim().toLowerCase();
  const { safePatches, protectedColsSkipped: rawProtectedSkipped, disallowedColsSkipped } = sanitizePhanQuyenWritebackPatches(opts.cellPatches || {});
  const preProtected = Array.isArray(opts.protectedColsSkipped)
    ? opts.protectedColsSkipped.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)
    : [];
  const protectedColsSkipped = Array.from(new Set([...preProtected, ...rawProtectedSkipped]));

  if (!Object.keys(safePatches).length) {
    return {
      ok: true,
      skipped: true,
      reason: 'NO_WRITABLE_CELL_PATCHES',
      protectedColsSkipped,
      skippedProtectedCols: protectedColsSkipped,
      disallowedColsSkipped,
      skippedFormulaCols: [],
      siblingGuardResetCols: []
    };
  }

  let matchedRowNumber = 0;
  let directError = '';
  let skippedFormulaCols = [];
  let siblingGuardResetCols = [];
  let effectivePatches = { ...safePatches };

  try {
    const sheetsTok = await getCachedGoogleSaAccessToken(env, SHEETS_WRITE_SCOPE, fetcher);
    const readRange = `'${PHAN_QUYEN_TAB_NAME}'!A1:CM120`;
    const readRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(readRange)}?valueRenderOption=FORMULA`,
      { headers: { Authorization: `Bearer ${sheetsTok}` } }
    );
    if (!readRes.ok) {
      directError = `SHEETS_READ_${readRes.status}`;
    } else {
      const readJson = await readRes.json().catch(() => null);
      const formulaRows = Array.isArray(readJson?.values) ? readJson.values : [];
      let matchInfo = findPhanQuyenTargetRow(formulaRows, { staffId, klvEmail });
      matchedRowNumber = matchInfo.rowNumber;

      // Fallback read with UNFORMATTED_VALUE only if row wasn't matched from FORMULA (e.g. email/label col is a formula)
      if (!matchedRowNumber) {
        const displayRes = await fetcher(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(readRange)}?valueRenderOption=UNFORMATTED_VALUE`,
          { headers: { Authorization: `Bearer ${sheetsTok}` } }
        ).catch(() => null);
        if (displayRes && displayRes.ok) {
          const displayJson = await displayRes.json().catch(() => null);
          const displayRows = Array.isArray(displayJson?.values) ? displayJson.values : [];
          matchInfo = findPhanQuyenTargetRow(displayRows, { staffId, klvEmail });
          matchedRowNumber = matchInfo.rowNumber;
        }
      }

      if (!matchedRowNumber) {
        directError = 'STAFF_ROW_NOT_FOUND_IN_SHEET';
      } else {
        const formulaRow = Array.isArray(formulaRows[matchedRowNumber - 1]) ? formulaRows[matchedRowNumber - 1] : [];
        const effDetailIn = (opts.effectiveDetailFlags && typeof opts.effectiveDetailFlags === 'object') ? opts.effectiveDetailFlags : null;

        // Anti-privilege-escalation guard: when flipping a parent group FALSE -> TRUE on Sheet,
        // ensure no latent TRUE sibling child under that group gets accidentally activated!
        for (const g of PHAN_QUYEN_75_GROUP_COLS) {
          if (effectivePatches[g.col] !== true) continue;
          if (!PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(g.col)) continue;
          const parentIdx = colLetterToZeroBasedIndex(g.col);
          const parentWasOnSheet = parentIdx >= 0 ? parseSheetCellBoolLoose(formulaRow[parentIdx]) : false;
          if (parentWasOnSheet) continue;
          const groupChildren = PHAN_QUYEN_75_CHILD_FLAGS.filter((c) => c.groupCol === g.col);
          for (const sib of groupChildren) {
            if (!PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(sib.col)) continue;
            if (sib.col in effectivePatches) continue;
            const sibIdx = colLetterToZeroBasedIndex(sib.col);
            if (sibIdx >= 0 && isSheetFormulaCell(formulaRow[sibIdx])) continue;
            const sibOnSheet = sibIdx >= 0 ? parseSheetCellBoolLoose(formulaRow[sibIdx]) : false;
            const desiredSib = effDetailIn ? Boolean(effDetailIn[sib.col] ?? effDetailIn[sib.key]) : false;
            if (sibOnSheet && !desiredSib) {
              effectivePatches[sib.col] = false;
              siblingGuardResetCols.push(sib.col);
            }
          }
        }

        // Protect 100% of formula cells (any cell starting with '=' on matched row is skipped unconditionally)
        const batchData = [];
        for (const [col, val] of Object.entries(effectivePatches)) {
          const isDropdown = PHAN_QUYEN_WRITABLE_DROPDOWN_COLS.has(col);
          const isCheckbox = PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(col) || PHAN_QUYEN_85_90_WRITABLE_CHECKBOX_COLS.has(col);
          if ((!isCheckbox && !isDropdown) || PHAN_QUYEN_PROTECTED_NO_WRITE_COLS.has(col)) continue;
          const cIdx = colLetterToZeroBasedIndex(col);
          if (cIdx >= 0 && isSheetFormulaCell(formulaRow[cIdx])) {
            skippedFormulaCols.push(col);
            continue;
          }
          batchData.push({
            range: `'${PHAN_QUYEN_TAB_NAME}'!${col}${matchedRowNumber}`,
            values: [[isDropdown ? String(val ?? '') : Boolean(val)]]
          });
        }

        if (!batchData.length) {
          return {
            ok: true,
            skipped: true,
            mode: 'direct_sheets_api',
            reason: 'ALL_TARGET_CELLS_SKIPPED_FORMULA',
            sheetId,
            tabName: PHAN_QUYEN_TAB_NAME,
            rowNumber: matchedRowNumber,
            updatedCellsCount: 0,
            updatedCols: [],
            protectedColsSkipped,
            skippedProtectedCols: protectedColsSkipped,
            disallowedColsSkipped,
            skippedFormulaCols,
            siblingGuardResetCols
          };
        }

        const writeRes = await fetcher(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${sheetsTok}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              valueInputOption: 'USER_ENTERED',
              data: batchData
            })
          }
        );

        if (writeRes.ok) {
          return {
            ok: true,
            mode: 'direct_sheets_api',
            sheetId,
            tabName: PHAN_QUYEN_TAB_NAME,
            rowNumber: matchedRowNumber,
            updatedCellsCount: batchData.length,
            updatedCols: batchData.map((d) => d.range),
            protectedColsSkipped,
            skippedProtectedCols: protectedColsSkipped,
            disallowedColsSkipped,
            skippedFormulaCols,
            siblingGuardResetCols
          };
        }
        directError = `SHEETS_WRITE_${writeRes.status}`;
      }
    }
  } catch (err) {
    directError = err?.message || 'SHEETS_WRITE_EXCEPTION';
  }

  // Layer 2 fallback: enqueue ONLY allowlisted, non-protected, non-formula patches for Apps Script pull-writeback
  const queuePatches = {};
  for (const [col, val] of Object.entries(effectivePatches)) {
    if (skippedFormulaCols.includes(col)) continue;
    const isDropdown = PHAN_QUYEN_WRITABLE_DROPDOWN_COLS.has(col);
    const isCheckbox = PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(col) || PHAN_QUYEN_85_90_WRITABLE_CHECKBOX_COLS.has(col);
    if ((!isCheckbox && !isDropdown) || PHAN_QUYEN_PROTECTED_NO_WRITE_COLS.has(col)) continue;
    queuePatches[col] = isDropdown ? String(val ?? '') : Boolean(val);
  }
  if (saToken && Object.keys(queuePatches).length > 0) {
    const q = await enqueuePhanQuyenWebWriteback(env, saToken, {
      staffId,
      klvEmail,
      fullName: opts.fullName || '',
      rowNumber: matchedRowNumber,
      cellPatches: queuePatches,
      updatedAt: opts.updatedAt || new Date().toISOString(),
      updatedBy: opts.updatedBy || ''
    }, fetcher).catch(() => null);
    if (q?.queued) {
      return {
        ok: true,
        mode: 'queued_for_gas_writeback',
        rowNumber: matchedRowNumber,
        queuedItemId: q.itemId,
        pendingCount: q.pendingCount,
        patchedCols: Object.keys(queuePatches),
        protectedColsSkipped,
        skippedProtectedCols: protectedColsSkipped,
        disallowedColsSkipped,
        skippedFormulaCols,
        siblingGuardResetCols,
        directError
      };
    }
  }
  return {
    ok: false,
    mode: 'failed',
    error: directError || 'WRITEBACK_FAILED',
    rowNumber: matchedRowNumber,
    protectedColsSkipped,
    skippedProtectedCols: protectedColsSkipped,
    disallowedColsSkipped,
    skippedFormulaCols,
    siblingGuardResetCols
  };
}

async function handlePullPendingSheetWriteback(env, saToken, fetcher, corsHeaders) {
  const doc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, PHAN_QUYEN_WEB_WRITEBACK_QUEUE_DOC_ID, fetcher).catch(() => null);
  let rawItems = [];
  if (doc?.data?.itemsJson && typeof doc.data.itemsJson === 'string') {
    try {
      const parsed = JSON.parse(doc.data.itemsJson);
      if (Array.isArray(parsed)) rawItems = parsed;
    } catch {}
  }
  const items = rawItems
    .map((it) => {
      const sanitized = sanitizePhanQuyenWritebackPatches(it?.cellPatches || {});
      return { ...it, cellPatches: sanitized.safePatches };
    })
    .filter((it) => Object.keys(it.cellPatches || {}).length > 0);
  return jsonResponse({
    ok: true,
    pendingCount: items.length,
    items,
    updatedAt: String(doc?.data?.updatedAt || '')
  }, 200, corsHeaders);
}

async function handleAckSheetWriteback(env, saToken, body, fetcher, corsHeaders) {
  const ackIds = new Set(
    (Array.isArray(body?.itemIds) ? body.itemIds : [body?.itemId])
      .map((x) => String(x || '').trim())
      .filter(Boolean)
  );
  const doc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, PHAN_QUYEN_WEB_WRITEBACK_QUEUE_DOC_ID, fetcher).catch(() => null);
  let items = [];
  if (doc?.data?.itemsJson && typeof doc.data.itemsJson === 'string') {
    try {
      const parsed = JSON.parse(doc.data.itemsJson);
      if (Array.isArray(parsed)) items = parsed;
    } catch {}
  }
  const remaining = ackIds.size ? items.filter((it) => !ackIds.has(String(it?.id || '').trim())) : items;
  const nowIso = new Date().toISOString();
  await fsPatchDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, PHAN_QUYEN_WEB_WRITEBACK_QUEUE_DOC_ID, {
    itemsJson: JSON.stringify(remaining),
    pendingCount: remaining.length,
    lastAckAt: nowIso,
    updatedAt: nowIso
  }, ['itemsJson', 'pendingCount', 'lastAckAt', 'updatedAt'], fetcher);
  return jsonResponse({
    ok: true,
    ackedCount: Math.max(0, items.length - remaining.length),
    remainingCount: remaining.length
  }, 200, corsHeaders);
}

/**
 * 2-Way Handler for CTV Portal "Phân quyền Nhân sự" modal (`DesignStudio.js` -> Lưu quyền) (v6.11.47):
 * - Updates ALL 78-col permissions (AT..BD + parent groups J/K/L/M/R) AND top-level perm_* in portal_admins/{email}
 * - Auto-enables parent group when turning ON a child; turns OFF parent group only if ALL children in that group are OFF
 * - Syncs back to Google Sheet PHÂN QUYỀN (direct API v4 + fail-safe GAS queue fallback) so Web <-> Sheet stay 100% 1:1!
 */
async function handleSavePortalAdmin11Perms(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
  if (!isStrictFounderRbacConsoleActor(actor, dataEnv) && !actor?.isSuperAdmin) {
    return jsonResponse({
      ok: false,
      error: 'FOUNDER_ONLY_FORBIDDEN',
      message: 'Chỉ Founder / Quản trị tối cao mới được chỉnh sửa phân quyền nhân sự.'
    }, 403, corsHeaders);
  }
  const email = sanitizeOpsText(body?.email || '', 160).toLowerCase();
  if (!email || !email.includes('@')) {
    return jsonResponse({ ok: false, error: 'INVALID_EMAIL', message: 'Email nhân sự không hợp lệ.' }, 400, corsHeaders);
  }
  if (email === 'book.timestravel@gmail.com') {
    return jsonResponse({ ok: false, error: 'SUPER_ADMIN_IMMUTABLE', message: 'Không thể hạ quyền Quản trị tối cao.' }, 403, corsHeaders);
  }
  const permsIn = (body?.permissions && typeof body.permissions === 'object') ? body.permissions : {};
  const nowIso = new Date().toISOString();

  const [existingAdminDoc, existingProfilesRaw] = await Promise.all([
    fsGetDoc(env, saToken, 'portal_admins', email, fetcher).catch(() => null),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 200, maxDocs: 400, maxPages: 2 }, fetcher).catch(() => [])
  ]);

  const existingAdm = existingAdminDoc?.data || {};
  const existingPerms = (existingAdm.permissions && typeof existingAdm.permissions === 'object') ? existingAdm.permissions : {};
  const matchedProfRow = existingProfilesRaw.find((r) => {
    const d = r?.data || {};
    if (d.isDeleted === true) return false;
    const sid = extractCanonicalStaffIdStrict(d.staffId || r.id || '');
    const admSid = extractCanonicalStaffIdStrict(existingAdm.staffId || body?.staffId || '');
    if (admSid && sid === admSid) return true;
    const emails = [d.klvEmail, d.email, d.ctvEmail, ...(Array.isArray(d.linkedEmails) ? d.linkedEmails : [])]
      .map((e) => String(e || '').trim().toLowerCase())
      .filter(Boolean);
    return emails.includes(email);
  });
  const prof = matchedProfRow?.data || {};
  const staffId = extractCanonicalStaffIdStrict(existingAdm.staffId || prof.staffId || body?.staffId || '');
  const fullName = sanitizeOpsText(body?.name || existingAdm.name || prof.fullName || email.split('@')[0], 120);

  // Reconstruct full 78-col groups, detailFlags, specialFlags preserving ALL non-CTV flags & Col S/R untouched!
  const existingApprovedS = (typeof existingPerms.grp_S === 'boolean')
    ? existingPerms.grp_S
    : (typeof existingAdm.chotQuyen === 'boolean'
      ? existingAdm.chotQuyen
      : (typeof existingAdm.isApprovedS === 'boolean'
        ? existingAdm.isApprovedS
        : (typeof prof.chotQuyen === 'boolean'
          ? prof.chotQuyen
          : (typeof prof.isApprovedS === 'boolean' ? prof.isApprovedS : false))));
  const groups = {};
  for (const g of PHAN_QUYEN_75_GROUP_COLS) {
    if (g.col === 'F') groups.F = body?.active !== false && existingAdm.active !== false;
    else if (g.col === 'S') groups.S = typeof body?.chotQuyen === 'boolean' ? body.chotQuyen : existingApprovedS;
    else groups[g.col] = existingPerms[`grp_${g.col}`] === true;
  }
  const prevGroups = { ...groups };
  const detailFlags = {};
  for (const c of PHAN_QUYEN_75_CHILD_FLAGS) {
    detailFlags[c.col] = Boolean(existingPerms[c.key] === true || existingPerms[`col_${c.col}`] === true);
  }
  const specialFlags = {};
  for (const s of PHAN_QUYEN_75_SPECIAL_FLAGS) {
    specialFlags[s.col] = Boolean(existingPerms[s.key] === true || existingPerms[`col_${s.col}`] === true);
  }

  // Apply the 11 edited CTV checkboxes onto AT..BD & compute exact Sheet cell patches (NEVER touches Col R or forces Col S!)
  const cellPatches = {};
  const touchedGroups = new Set();
  if (typeof body?.chotQuyen === 'boolean') {
    cellPatches.S = body.chotQuyen;
  }
  for (const m of CTV_11_PERM_TO_PHAN_QUYEN_MAP) {
    if (m.ctvKey in permsIn) {
      const val = Boolean(permsIn[m.ctvKey]);
      detailFlags[m.col] = val;
      if (PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(m.col)) {
        cellPatches[m.col] = val;
      }
      if (m.groupCol && !PHAN_QUYEN_PROTECTED_NO_WRITE_COLS.has(m.groupCol) && PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(m.groupCol)) {
        touchedGroups.add(m.groupCol);
      }
    }
  }
  // Smart Parent-Group Sync (J/K/L/M ONLY — NEVER touches Col R!):
  // When enabling a parent group, explicitly write Boolean(detailFlags[sibling]) for sibling children
  // so stale latent TRUE checkboxes under a previously FALSE parent can NEVER grant unintended privileges!
  for (const grpCol of touchedGroups) {
    if (PHAN_QUYEN_PROTECTED_NO_WRITE_COLS.has(grpCol) || !PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(grpCol)) continue;
    const groupChildren = PHAN_QUYEN_75_CHILD_FLAGS.filter((c) => c.groupCol === grpCol);
    const anyChildOn = groupChildren.some((c) => detailFlags[c.col] === true);
    const wasParentOn = prevGroups[grpCol] === true;
    groups[grpCol] = anyChildOn;
    cellPatches[grpCol] = anyChildOn;
    if (anyChildOn) {
      for (const sib of groupChildren) {
        if (!PHAN_QUYEN_WRITABLE_CHECKBOX_COLS.has(sib.col)) continue;
        if (!(sib.col in cellPatches) && (!wasParentOn || detailFlags[sib.col] !== true)) {
          cellPatches[sib.col] = Boolean(detailFlags[sib.col]);
        }
      }
    }
  }

  const statusNorm = existingAdm.departed ? 'ĐÃ NGHỈ' : (existingAdm.paused ? 'TẠM NGHỈ' : 'ĐANG LÀM');
  const perm75 = resolveEffectivePhanQuyen75Permissions({
    staffId,
    stableKey: String(existingAdm.stableKey || prof.stableKey || staffId || ''),
    status: statusNorm,
    klvEmail: email,
    ctvEmail: String(prof.ctvEmail || existingAdm.ctvEmail || '').trim().toLowerCase(),
    layoutRole: String(existingAdm.layoutRole || prof.layoutRole || ''),
    orderScope: String(existingAdm.orderScope || prof.orderScope || 'own'),
    groups,
    detailFlags,
    specialFlags
  });

  const parsedRowLike = {
    staffId,
    stableKey: String(existingAdm.stableKey || prof.stableKey || staffId || ''),
    fullName,
    name: fullName,
    title: String(existingAdm.title || prof.title || ''),
    department: String(existingAdm.department || prof.department || ''),
    branch: String(existingAdm.branch || prof.branch || ''),
    branchLabel: String(existingAdm.branch || prof.branch || ''),
    branchCode: String(existingAdm.branchCode || prof.branchCode || ''),
    status: statusNorm,
    employmentStatus: perm75.employmentStatus,
    isWorking: perm75.isWorking,
    isPaused: perm75.isPaused,
    isDeparted: perm75.isDeparted,
    isFrozenHist: perm75.isFrozenHist,
    klvEmail: email,
    ctvEmail: String(prof.ctvEmail || existingAdm.ctvEmail || '').trim().toLowerCase(),
    layoutRole: String(existingAdm.layoutRole || prof.layoutRole || ''),
    orderScope: String(existingAdm.orderScope || prof.orderScope || 'own'),
    dataScope: normalizePhanQuyenDataScope(existingAdm.dataScope || prof.dataScope || 'own'),
    loginAllowed: perm75.loginAllowed,
    chotQuyen: perm75.isApprovedS === true,
    isApprovedS: perm75.isApprovedS === true,
    effectiveGroups: groups,
    effectivePermissions: perm75.effective || {}
  };

  let nextAdminDoc = buildPortalAdminRecordFromPhanQuyen75Row(parsedRowLike, existingAdm, nowIso);
  if (body?.staffRole && !existingAdm.rbacSource) {
    nextAdminDoc = { ...nextAdminDoc, staffRole: String(body.staffRole).trim() };
  }
  await fsPatchDoc(env, saToken, 'portal_admins', email, nextAdminDoc, Object.keys(nextAdminDoc), fetcher);

  let sheetWriteback = { ok: false, skipped: true, reason: 'PILOT_ENV_SKIP' };
  if (dataEnv === 'live' && body?.skipSheetWriteback !== true) {
    sheetWriteback = await writePhanQuyenRowBackToSheet(env, saToken, {
      staffId,
      klvEmail: email,
      fullName,
      cellPatches,
      effectiveDetailFlags: detailFlags,
      updatedAt: nowIso,
      updatedBy: actor.email
    }, fetcher).catch((wbErr) => ({ ok: false, error: wbErr?.message || 'SHEET_WRITEBACK_ERROR' }));
  }

  const out11Perms = {};
  for (const m of CTV_11_PERM_TO_PHAN_QUYEN_MAP) {
    out11Perms[m.ctvKey] = Boolean(nextAdminDoc.permissions?.[m.ctvKey]);
  }

  const auditDocId = `adm11_${Date.now()}_${cleanOpsDocId(staffId || email, 16)}`;
  await fsPatchDoc(env, saToken, OPS_COLLECTIONS.AUDIT_LOGS, auditDocId, {
    id: auditDocId,
    action: 'founder_rbac_11_update',
    targetType: 'portal_admins',
    targetId: email,
    staffId: staffId || '',
    actorEmail: actor.email,
    byEmail: actor.email,
    summary: `Cập nhật 11 quyền Web <-> Sheet cho ${staffId || email} (${fullName}) · writeback=${sheetWriteback?.mode || sheetWriteback?.reason || 'ok'}`,
    changedKeys: Object.keys(cellPatches),
    at: nowIso,
    createdAt: nowIso
  }, ['id', 'action', 'targetType', 'targetId', 'staffId', 'actorEmail', 'byEmail', 'summary', 'changedKeys', 'at', 'createdAt'], fetcher).catch(() => null);

  return jsonResponse({
    ok: true,
    email,
    staffId,
    name: fullName,
    staffRole: nextAdminDoc.staffRole,
    active: nextAdminDoc.active,
    permissions: out11Perms,
    effectivePermissions: perm75.effective || {},
    patchedCols: Object.keys(cellPatches),
    sheetWriteback,
    updatedAt: nowIso
  }, 200, corsHeaders);
}

async function handleSaveFounderDirectoryOrder(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
  if (!isStrictFounderRbacConsoleActor(actor, dataEnv)) {
    return jsonResponse({
      ok: false,
      error: 'FOUNDER_ONLY_FORBIDDEN',
      message: 'Chỉ Founder mới được phép sắp xếp lại thứ tự Danh bạ gốc.'
    }, 403, corsHeaders);
  }

  const orderedIds = Array.isArray(body?.orderedStaffIds)
    ? body.orderedStaffIds.map((x) => extractCanonicalStaffIdStrict(x)).filter(Boolean)
    : [];
  if (!orderedIds.length) {
    return jsonResponse({ ok: false, error: 'ORDERED_IDS_REQUIRED', message: 'Danh sách thứ tự nhân sự trống.' }, 400, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const [existingProfilesRaw, pubDirDoc, privDirDoc] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 200, maxDocs: 400, maxPages: 2 }, fetcher).catch(() => []),
    fsGetDoc(env, saToken, 'portal_public', 'directory', fetcher).catch(() => null),
    fsGetDoc(env, saToken, 'portal_private', 'directory', fetcher).catch(() => null)
  ]);

  const orderMap = new Map();
  orderedIds.forEach((sid, idx) => {
    if (!orderMap.has(sid)) orderMap.set(sid, idx + 1);
  });

  const updatedProfiles = [];
  let nextFallbackOrder = orderedIds.length + 1;
  for (const row of existingProfilesRaw) {
    const p = row?.data || {};
    if (p.isDeleted === true) continue;
    const sid = extractCanonicalStaffIdStrict(p.staffId || row.id || '');
    const isHist = /^HIST:/i.test(String(row.id || p.stableKey || '')) || p.readOnlyHistory === true;
    const assignedOrder = (!isHist && sid && orderMap.has(sid)) ? orderMap.get(sid) : nextFallbackOrder++;
    const patched = { ...p, sheetOrder: assignedOrder, updatedAt: nowIso };
    updatedProfiles.push(patched);
    if (!isHist && sid && orderMap.has(sid) && Number(p.sheetOrder) !== assignedOrder) {
      await fsPatchDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, row.id, { sheetOrder: assignedOrder, updatedAt: nowIso }, ['sheetOrder', 'updatedAt'], fetcher).catch(() => null);
    }
  }

  const parseDir = (doc) => {
    if (!doc?.data || typeof doc.data.json !== 'string') return null;
    try { return JSON.parse(doc.data.json); } catch { return null; }
  };
  const baseDir = parseDir(pubDirDoc) || parseDir(privDirDoc) || {};
  const dirBySid = new Map();
  const dirByName = new Map();
  for (const s of (Array.isArray(baseDir?.staff) ? baseDir.staff : [])) {
    const sSid = extractCanonicalStaffIdStrict(s?.staffId || '');
    const sNk = normalizeFoldedStaffName(s?.name || '');
    if (sSid) dirBySid.set(sSid, s);
    if (sNk) dirByName.set(sNk, s);
  }

  const dirEntries = buildDirectoryEntriesFromProfiles(updatedProfiles, dirBySid, dirByName);
  const nextDirObj = buildPublicDirectoryPayload(dirEntries, baseDir, { ensureVerifiedActiveStaff: false });
  const dirWritePayload = { json: JSON.stringify(nextDirObj), updatedAt: nowIso, updatedBy: actor.email };
  await Promise.all([
    fsPatchDoc(env, saToken, 'portal_private', 'directory', dirWritePayload, ['json', 'updatedAt', 'updatedBy'], fetcher).catch(() => null),
    fsPatchDoc(env, saToken, 'portal_public', 'directory', dirWritePayload, ['json', 'updatedAt', 'updatedBy'], fetcher).catch(() => null),
    fsPatchDoc(env, saToken, 'portal_public', 'stamp', { directoryUpdatedAt: nowIso, updatedAt: nowIso, publicHash: `dir-${Date.now()}` }, ['directoryUpdatedAt', 'updatedAt', 'publicHash'], fetcher).catch(() => null)
  ]);

  const auditDocId = `frbac_order_${Date.now()}`;
  await fsPatchDoc(env, saToken, OPS_COLLECTIONS.AUDIT_LOGS, auditDocId, {
    id: auditDocId,
    action: 'founder_rbac_reorder',
    targetType: 'founder_rbac_matrix',
    targetId: 'directory_order',
    staffId: 'ALL',
    actorEmail: actor.email,
    byEmail: actor.email,
    summary: `Cập nhật thứ tự Danh bạ gốc (${orderedIds.length} nhân sự -> ${nextDirObj.staff.length} hiển thị Web Live)`,
    changedKeys: orderedIds.slice(0, 30),
    at: nowIso,
    createdAt: nowIso
  }, ['id', 'action', 'targetType', 'targetId', 'staffId', 'actorEmail', 'byEmail', 'summary', 'changedKeys', 'at', 'createdAt'], fetcher).catch(() => null);

  return jsonResponse({
    ok: true,
    dataEnv,
    orderedCount: orderedIds.length,
    directoryCount: nextDirObj.staff.length,
    staffOrderPreview: nextDirObj.staff.map((s) => `${s.staffId}:${s.name}`),
    updatedAt: nowIso
  }, 200, corsHeaders);
}

async function handleApplyPhanQuyenLive(env, saToken, actor, config, body, fetcher, corsHeaders) {
  // T29-M07 Hard Fail-Closed Gate:
  // ALWAYS returns HTTP 403 RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL until Founder completes & approves
  // tab GIẢI THÍCH PHÂN QUYỀN (gid=2026122729) in ops_system_config/default. NEVER touches portal_admins!
  const isApprovedOnConfig = config?.phanQuyenLiveSyncApproved === true
    && config?.phanQuyenLiveSyncLocked === false
    && !PHAN_QUYEN_LIVE_SYNC_DEFAULT_LOCKED;
  if (!isApprovedOnConfig || body?.founderExplainTabApproved !== true) {
    return jsonResponse({
      ok: false,
      error: RBAC_LIVE_SYNC_LOCK_CODE,
      code: RBAC_LIVE_SYNC_LOCK_CODE,
      explainTabGid: PHAN_QUYEN_EXPLAIN_TAB_GID,
      explainTabName: PHAN_QUYEN_EXPLAIN_TAB_NAME,
      portalAdminsUntouched: true,
      message: `Cổng đồng bộ phân quyền Live đang khóa cứng an toàn chờ Founder hoàn tất & duyệt tab ${PHAN_QUYEN_EXPLAIN_TAB_NAME} (gid=${PHAN_QUYEN_EXPLAIN_TAB_GID}). Không ghi chạm portal_admins.`
    }, 403, corsHeaders);
  }
  if (!actor?.isSuperAdmin) {
    return jsonResponse({
      ok: false,
      error: 'RBAC_LIVE_SYNC_SUPERADMIN_ONLY',
      portalAdminsUntouched: true,
      message: 'Chỉ Super Admin (Founder) mới được phép áp dụng phân quyền Live.'
    }, 403, corsHeaders);
  }
  return await handleSyncPhanQuyen75(env, saToken, actor, config, { ...body, targetEnv: 'live' }, 'live', fetcher, corsHeaders);
}

async function handleSyncStaffBranchesFromSheet(env, saToken, actor, body, fetcher, corsHeaders) {
  const role = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
  const allowed = Boolean(
    actor?.isSuperAdmin || actor?.isFounderViewer || actor?.isManager || actor?.isGeneralAccountant
    || role === 'super_admin' || role === 'admin' || role === 'founder' || role === 'bridge_sync'
  );
  if (!allowed) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN', message: 'Chỉ Quản trị viên / Bridge mới được đồng bộ danh bạ & văn phòng nhân sự từ Sheet.' }, 403, corsHeaders);
  }

  const sheetId = cleanOpsDocId(body?.sheetId || env?.STAFF_MASTER_SHEET_ID || STAFF_SHEET_ID_DEFAULT, 80) || STAFF_SHEET_ID_DEFAULT;
  const sheetsTok = await getCachedGoogleSaAccessToken(env, SHEETS_READ_SCOPES[0], fetcher);
  const metaRes = await fetcher(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets(properties(title,sheetId))`, {
    headers: { Authorization: `Bearer ${sheetsTok}` }
  });
  if (!metaRes.ok) {
    const errText = await metaRes.text().catch(() => '');
    return jsonResponse({ ok: false, error: 'SHEETS_READ_FAILED', httpStatus: metaRes.status, detail: errText.slice(0, 300) }, 502, corsHeaders);
  }
  const metaJson = await metaRes.json();
  const sheets = Array.isArray(metaJson?.sheets) ? metaJson.sheets : [];

  const phanQuyenTab = sheets.find((s) => String(s?.properties?.sheetId || '') === PHAN_QUYEN_TAB_GID)
    || sheets.find((s) => /^phan\s*quyen$/i.test(foldVi(s?.properties?.title || '')));
  const thongTinTab = sheets.find((s) => /^thong\s*tin(\s*lien\s*he)?$/i.test(foldVi(s?.properties?.title || '')))
    || sheets.find((s) => Number(s?.properties?.sheetId) === 0)
    || sheets.find((s) => /nhan\s*su|danh\s*sach/i.test(foldVi(s?.properties?.title || '')))
    || sheets[0];

  const pqTabTitle = String(phanQuyenTab?.properties?.title || '').trim();
  const ttTabTitle = String(body?.tabName || thongTinTab?.properties?.title || '').trim();
  if (!pqTabTitle && !ttTabTitle) {
    return jsonResponse({ ok: false, error: 'STAFF_TAB_NOT_FOUND' }, 404, corsHeaders);
  }

  let pqValues = [];
  let ttValues = [];
  let parallelBatchUsed = false;

  if (pqTabTitle && ttTabTitle && pqTabTitle !== ttTabTitle) {
    const pqRange = `'${pqTabTitle}'!A1:ZZ120`;
    const ttRange = `'${ttTabTitle}'!A1:N250`;
    const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?ranges=${encodeURIComponent(pqRange)}&ranges=${encodeURIComponent(ttRange)}`;
    const batchRes = await fetcher(batchUrl, { headers: { Authorization: `Bearer ${sheetsTok}` } });
    if (batchRes.ok) {
      const batchJson = await batchRes.json();
      const vr = Array.isArray(batchJson?.valueRanges) ? batchJson.valueRanges : [];
      pqValues = Array.isArray(vr[0]?.values) ? vr[0].values : [];
      ttValues = Array.isArray(vr[1]?.values) ? vr[1].values : [];
      parallelBatchUsed = true;
    } else {
      // Graceful fallback to parallel single-range GETs if mock/proxy doesn't implement batchGet
      const [pqRes, ttRes] = await Promise.all([
        fetcher(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(pqRange)}`, { headers: { Authorization: `Bearer ${sheetsTok}` } }),
        fetcher(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(ttRange)}`, { headers: { Authorization: `Bearer ${sheetsTok}` } })
      ]);
      if (!pqRes.ok && !ttRes.ok) {
        return jsonResponse({ ok: false, error: 'SHEETS_VALUES_FAILED', httpStatus: ttRes.status || pqRes.status }, 502, corsHeaders);
      }
      if (pqRes.ok) {
        const pqJson = await pqRes.json();
        pqValues = Array.isArray(pqJson?.values) ? pqJson.values : [];
      }
      if (ttRes.ok) {
        const ttJson = await ttRes.json();
        ttValues = Array.isArray(ttJson?.values) ? ttJson.values : [];
      }
    }
  } else {
    const singleTitle = pqTabTitle || ttTabTitle;
    const singleRange = pqTabTitle ? `'${pqTabTitle}'!A1:ZZ120` : `'${ttTabTitle}'!A1:N250`;
    const valUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(singleRange)}`;
    const valRes = await fetcher(valUrl, { headers: { Authorization: `Bearer ${sheetsTok}` } });
    if (!valRes.ok) {
      const errText = await valRes.text().catch(() => '');
      return jsonResponse({ ok: false, error: 'SHEETS_VALUES_FAILED', httpStatus: valRes.status, detail: errText.slice(0, 300) }, 502, corsHeaders);
    }
    const valJson = await valRes.json();
    const rows = Array.isArray(valJson?.values) ? valJson.values : [];
    if (pqTabTitle) pqValues = rows;
    else ttValues = rows;
  }

  const is75ColSheet = pqValues.some((r) => Array.isArray(r) && r.length >= 67);
  const pqParsed = pqValues.length
    ? (is75ColSheet ? parsePhanQuyen75SheetValues(pqValues) : parsePhanQuyen66SheetValues(pqValues))
    : null;
  const ttEntries = ttValues.length ? parseStaffSheetWithOfficeSections(ttValues) : [];
  const staffEntries = (pqParsed && pqParsed.rows.length > 0)
    ? mergePhanQuyenAndThongTinForDirectory(pqParsed.rows, ttEntries)
    : ttEntries;

  if (!staffEntries.length) {
    return jsonResponse({ ok: false, error: 'ZERO_WIPE_EMPTY_STAFF_SHEET', message: 'Không đọc được dòng nhân sự hợp lệ — kích hoạt Zero-Wipe giữ nguyên dữ liệu cũ.' }, 200, corsHeaders);
  }

  const byStaffId = new Map();
  const byEmail = new Map();
  const byName = new Map();
  for (const st of staffEntries) {
    // Strictly keep historical departed records (HIST:NV024:29 Lê Thị Bích Mai) isolated from active matching
    if (st.readOnlyHistory || st.isHistoricalDeparted) continue;
    const sid = extractCanonicalStaffIdStrict(st.staffId || '');
    if (sid) byStaffId.set(sid, st);
    const emList = Array.isArray(st.emails) && st.emails.length
      ? st.emails
      : [st.loginEmail, st.klvEmail, st.ctvEmail, st.email].filter(Boolean);
    for (const em of emList) byEmail.set(String(em).toLowerCase(), st);
    if (st.nameKey) byName.set(st.nameKey, st);
  }

  const [profiles, existingFastMapDoc, privDirDoc, pubDirDoc] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 200, maxDocs: 400, maxPages: 2 }, fetcher).catch(() => []),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, STAFF_IDENTITY_FAST_MAP_DOC_ID, fetcher).catch(() => null),
    fsGetDoc(env, saToken, 'portal_private', 'directory', fetcher).catch(() => null),
    fsGetDoc(env, saToken, 'portal_public', 'directory', fetcher).catch(() => null)
  ]);

  const nowIso = new Date().toISOString();
  let updatedProfiles = 0;
  let createdProfiles = 0;
  const updatedAdmins = 0; // T29-M07: STRICTLY 0 touches to portal_admins!
  let updatedDirectoryCount = 0;
  let publishedPrivateDirectory = false;
  const existingProfileStaffIds = new Set();

  const findMatch = (obj) => {
    if (obj?.readOnlyHistory === true || isHistoricalDepartedNv024Row(obj)) return null;
    const sid = extractCanonicalStaffIdStrict(obj?.staffId || '');
    if (sid && byStaffId.has(sid)) return byStaffId.get(sid);
    const ems = [obj?.email, obj?.workEmail, obj?.loginEmail, obj?.klvEmail].map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
    for (const em of ems) {
      if (byEmail.has(em)) return byEmail.get(em);
    }
    const nk = normalizeFoldedStaffName(String(obj?.fullName || obj?.name || obj?.displayName || ''));
    return nk && byName.has(nk) ? byName.get(nk) : null;
  };

  for (const row of profiles) {
    const d = row?.data || {};
    const existingSid = extractCanonicalStaffIdStrict(d.staffId || row.id || '');
    if (existingSid) existingProfileStaffIds.add(existingSid);
    // NEVER overwrite or mutate locked historical records (HIST:NV024:29 Lê Thị Bích Mai)
    if (d.readOnlyHistory === true || /^HIST:/i.test(String(row.id || d.stableKey || '')) || isHistoricalDepartedNv024Row(d)) {
      continue;
    }
    const m = findMatch(d);
    if (!m || !m.branchCode) continue;
    const nextTitle = (m.fromPhanQuyen || is75ColSheet) && m.title ? m.title : (d.title || '');
    const nextDept = m.department || d.department || '';
    const nextName = m.fullName || m.name || d.fullName || '';
    if (
      d.branchCode === m.branchCode
      && d.branch === m.branch
      && (!nextTitle || d.title === nextTitle)
      && (!nextDept || d.department === nextDept)
      && (!nextName || d.fullName === nextName)
    ) continue;
    const patchPayload = {
      branch: m.branch,
      office: m.branch,
      branchCode: m.branchCode,
      ...(nextName ? { fullName: nextName, name: nextName } : {}),
      ...(nextDept ? { department: nextDept } : {}),
      ...(nextTitle ? { title: nextTitle } : {}),
      branchSyncedFromSheetAt: nowIso,
      updatedAt: nowIso
    };
    const maskFields = Object.keys(patchPayload);
    await fsPatchDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, row.id, patchPayload, maskFields, fetcher);
    updatedProfiles += 1;
  }

  // v6.11.14: Auto-create ops_staff_profiles for any BRAND-NEW employee added to PHÂN QUYỀN (without touching portal_admins!)
  if (pqParsed?.rows?.length) {
    for (const r of pqParsed.rows) {
      if (r.readOnlyHistory || r.isFrozenHist || /^HIST:/i.test(String(r.stableKey || ''))) continue;
      const sid = extractCanonicalStaffIdStrict(r.staffId || '');
      if (!sid || existingProfileStaffIds.has(sid)) continue;
      const newProf = {
        staffId: sid,
        stableKey: r.stableKey || sid,
        fullName: r.fullName || r.name || '',
        name: r.fullName || r.name || '',
        department: r.department || '',
        title: r.title || '',
        branch: r.branchLabel || r.branch || '',
        office: r.branchLabel || r.branch || '',
        branchCode: r.branchCode || '',
        status: r.status || '',
        employmentStatus: r.employmentStatus || (r.isWorking ? 'active' : 'paused'),
        email: r.klvEmail || r.email || '',
        klvEmail: r.klvEmail || '',
        ctvEmail: r.ctvEmail || '',
        workEmail: r.verifiedWorkEmail || '',
        layoutRole: r.layoutRole || '',
        orderScope: r.orderScope || '',
        dataScope: r.dataScope || 'own',
        branchSyncedFromSheetAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      await fsPatchDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, sid, newProf, Object.keys(newProf), fetcher);
      existingProfileStaffIds.add(sid);
      createdProfiles += 1;
    }
  }

  // T29-M02 / T29-M07: Update compact (<8 KB) ops_system_config/staff_identity_fast_map WITHOUT touching portal_admins!
  const profileDocsData = profiles.map((r) => r?.data).filter(Boolean);
  const nextFastMap = buildStaffIdentityFastMap(
    pqParsed?.rows?.length ? pqParsed.rows : staffEntries,
    profileDocsData,
    existingFastMapDoc?.data || null,
    nowIso
  );
  await fsPatchDoc(
    env,
    saToken,
    OPS_COLLECTIONS.SYSTEM_CONFIG,
    STAFF_IDENTITY_FAST_MAP_DOC_ID,
    nextFastMap,
    ['version', 'updatedAt', 'byEmail', 'byUid'],
    fetcher
  ).catch(() => null);

  const parseDirJson = (doc) => {
    if (!doc?.data || typeof doc.data.json !== 'string') return null;
    try { return JSON.parse(doc.data.json); } catch { return null; }
  };
  const baseDirObj = parseDirJson(privDirDoc) || parseDirJson(pubDirDoc) || {};
  const existingMetaByName = new Map();
  if (Array.isArray(baseDirObj?.staff)) {
    for (const prev of baseDirObj.staff) {
      const k = normalizeFoldedStaffName(prev?.name || prev?.fullName || '');
      if (k) existingMetaByName.set(k, prev);
    }
  }

  const mergedForDirectory = staffEntries.map((st) => {
    const prev = st.nameKey ? (existingMetaByName.get(st.nameKey) || {}) : {};
    return {
      ...st,
      facebook: st.facebook || prev.facebook || ''
    };
  });
  const nextDirObj = buildPublicDirectoryPayload(mergedForDirectory, baseDirObj, {
    ensureVerifiedActiveStaff: body?.ensureVerifiedActiveStaff !== false
  });
  const nextDirJson = JSON.stringify(nextDirObj);
  updatedDirectoryCount = nextDirObj.staff.length;

  await fsPatchDoc(env, saToken, 'portal_private', 'directory', {
    json: nextDirJson,
    updatedAt: nowIso,
    updatedBy: actor.email
  }, ['json', 'updatedAt', 'updatedBy'], fetcher);
  publishedPrivateDirectory = true;

  if (pubDirDoc?.data) {
    await fsPatchDoc(env, saToken, 'portal_public', 'directory', {
      json: nextDirJson,
      updatedAt: nowIso
    }, ['json', 'updatedAt'], fetcher);
  }

  return jsonResponse({
    ok: true,
    sheetId,
    tabTitle: pqTabTitle ? `${pqTabTitle} + ${ttTabTitle || ''}`.trim() : ttTabTitle,
    parallelBatchUsed,
    portalAdminsUntouched: true,
    fastMapUpdated: true,
    fastMapEmailCount: Object.keys(nextFastMap.byEmail || {}).length,
    headerRowNumber: pqParsed?.headerRowNumber || null,
    rescuedRowsCount: pqParsed?.rescuedRows?.length || 0,
    semanticStoppedAtRow: pqParsed?.semanticStoppedAtRow || null,
    parsedStaffCount: staffEntries.length,
    activePublicStaffCount: nextDirObj.staff.length,
    hiddenInactiveCount: staffEntries.filter((s) => !s.activeForPublicDirectory).length,
    publishedPrivateDirectory,
    officesDetected: Array.from(new Set(staffEntries.map((s) => `${s.branchCode}:${s.branch}`).filter(Boolean))),
    updatedProfiles,
    createdProfiles,
    updatedAdmins,
    updatedDirectoryCount,
    sampleMapped: staffEntries.slice(0, 20).map((s) => ({
      staffId: s.staffId,
      stableKey: s.stableKey,
      name: s.name,
      role: s.roleDisplay || s.title || s.role,
      branchCode: s.branchCode,
      branch: s.branch,
      phone: s.phone,
      email: s.email,
      activeForPublicDirectory: s.activeForPublicDirectory
    }))
  }, 200, corsHeaders);
}
