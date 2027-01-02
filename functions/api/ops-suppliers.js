/**
 * Times Travel CTV v6.8.4 — Ops Suppliers (Scheme C KS..KHAC), Pilot 3-Col Email Import & Commit/LOCK API
 * (functions/api/ops-suppliers.js)
 * Actions:
 *   - list: full fsDrainCollection (328/328, filters isAliasRedirect) + 3 counters (totalFacilities, codedCount, missingBookingEmailCount)
 *   - seed_facilities: idempotent 1-to-1 seeding of KS0001..KHAC0001 via immutable ops_facilities/{facilityId}
 *   - create: Product/Admin creates supplier & Scheme C code ahead of Sheet via 6 independent type counters
 *   - update: updates supplier profile, bookingEmail, emailVerified & roomTypeNames
 *   - resolve_ambiguous: resolves an ambiguousSyncQueue entry to a supplierCode
 *   - migrate_codes_v684: chunked (MIGRATE_CHUNK_SIZE=100, <= 310 writes/tx) legacy NCC-000xxx -> KS0001..KHAC0001 migration with alias redirects
 *   - import_pilot_emails: 3-col Pilot email importer (Ma NCC | Ten co so | Email dat phong) with dryRun preview, no duplicate facilities, keeps preview_only
 *   - get_commit_board: reads ops_supplier_commits/{supplierCode} + ops_order_items and runs 3-tier reconcileSupplierCommitPool
 *   - upsert_commit: Product/Admin updates Commit quota (room/villa/voucher), validFrom/validTo & LOCK batches
 *   - approve_commit: Founder/authorized delegate approves or rejects Commit quota change + audit log
 * Guards:
 *   - Blocks FORBIDDEN_PRICE_SHEET_ID on all inputs
 *   - Never matches or deduplicates suppliers by name or sheet row index
 */
import {
  DEFAULT_CORS_ALLOW_HEADERS,
  getCachedGoogleSaAccessToken,
  isAllowedOrigin,
  isForbiddenTargetSheetId,
  timingSafeEqualStr,
  jsonResponse
} from '../_lib/edgeAuth.js';
import { writeSupplierEmailToNguonHangSheet } from './catalog-writeback.js';
import { invalidatePublicEdgeCaches, bumpCatalogEdgeEpoch } from './catalog-edge.js';
import {
  COMMIT_2027_SHEET_ID,
  COMMIT_POOL_CONTRIBUTION_MODES,
  COMMIT_POOL_SETTLEMENT_OUTCOMES,
  COMMIT_POOL_SHEET_PLAN_B,
  FORBIDDEN_PRICE_SHEET_SHA256,
  LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL,
  LAN_ANH_STAFF_ID,
  NGUON_HANG_4TABS_SYNC_SPEC,
  NGUON_HANG_11BLOCKS_SYNC_SPEC_T30,
  NGUON_HANG_LIVE_SYNC_SPEC,
  OPS_COLLECTIONS,
  OPS_NIGHT_DATE_BASIS,
  OPS_NIGHT_PERIOD_MODES,
  PILOT_SUPPLIER_CODE_RE,
  SHORT_SUPPLIER_CODE_RE,
  SUPPLIER_FUND_GROUP_KEYS,
  SUPPLIER_FUND_RECORD_KINDS,
  SUPPLIER_FUND_SHARED_SHEET_TABS,
  SUPPLIER_FUND_UNVERIFIED_PROFILES,
  SUPPLIER_PREFIX_RULES_T30,
  SUPPLIER_PRICE_SHEET_LABELS,
  SUPPLIER_PRICE_SHEET_STATUSES,
  SUPPLIER_PUBLIC_COMMIT_VOUCHER_GROUPS,
  SUPPLIER_VOUCHER_HOLD_TTL_MS,
  SUPPLIER_VOUCHER_HOLD_WARN_MS,
  SUPPLIER_VOUCHER_STATUSES,
  SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS,
  SUPPLIER_VOUCHER_CANCELLED_REVIEW_LABEL,
  SUPPLIER_VOUCHER_STATUS_LABELS,
  buildCommitDeductIdempotencyKey,
  buildDeterministicNotificationId,
  buildSupplierCodeMappingPreview,
  buildSupplierVoucherKey,
  canAutoReleaseSupplierVoucher,
  canonicalizeSupplierEmailStatus,
  classifySupplierEmailGroupT30,
  computeCommitPoolCashflowImpact,
  evaluateProgramDateEligibilityT30,
  evaluateSupplierPriceSheetStatus,
  formatShortSupplierCodeV6826,
  formatSupplierCodeT30,
  formatSupplierVoucherDisplay,
  isAutoFillEligibleSupplierEmailStatus,
  isDisallowedSupplierBookingEmail,
  isPilotSupplierRecord,
  isSupplierVoucherHoldExpired,
  normalizeShortSupplierCode,
  normalizeSupplierCcSemicolonT30,
  normalizeSupplierVoucherCode,
  prefixForShortSupplierType,
  resolveSupplierPrefixRuleT30,
  OPS_SERVICE_TYPES,
  SUPPLIER_TYPE_PREFIXES,
  isLegacyOrCanonicalSupplierCode,
  matchesSupplierFundGroupFilter,
  normalizeCatalogMatchName,
  normalizeFundGroupTokenV6820,
  normalizeSupplierFundGroupsV6820,
  prefixForSupplierType,
  formatSupplierCodeByType,
  isValidSupplierCodeV684,
  cleanOpsDocId,
  diffIsoNights,
  normalizeCommit2027ContractFundId,
  sanitizeOpsText,
  sanitizeSupplierBookingToAndCc,
  validateCommit2027ContractFundId
} from '../_lib/opsSchema.js';
import {
  COMMIT_2027_OPENING_READ_RANGE,
  COMMIT_2027_SHEET_URL,
  COMMIT_2027_SNAPSHOT_ID,
  COMMIT_2027_TAB_META,
  COMMIT_2027_V3_CORE_READ_RANGES,
  COMMIT_2027_V3_READ_RANGES,
  buildCommit2027EngineBoard,
  buildCommit2027MappingPreview,
  canonicalSupplierCodeKey,
  loadCommit2027OrdersFromIndex,
  mergeCommit2027ContractsFromSheet,
  normalizeCommit2027UnitStrict,
  parseCommit2027OpeningTabValues,
  parseCommit2027V3ValueRanges
} from '../_lib/commit2027Engine.js';
import {
  ACCOUNTING_SUBROLES,
  SUPPLIER_CREDIT_TYPES,
  SUPPLIER_CREDIT_2027_SHEET_ID,
  SUPPLIER_CREDIT_2027_SYNC_SPEC,
  computeSupplierCreditBalance,
  formatSupplierCreditCode,
  reconcileSupplierCommitPool,
  resolveAccountingSubrole
} from '../_lib/opsFinanceSchema.js';
import {
  assertAccountingSubroleAllowed
} from '../_lib/opsPolicyGuards.js';
import {
  canActorManageSupplierCatalog,
  canActorReviewSupplierVoucherRefund,
  reviewCancelledSupplierVoucherInTx
} from '../_lib/supplierVoucherTx.js';
import {
  TINGEE_RECONCILE_SHEET_ID,
  TINGEE_RECONCILE_TAB_NAME,
  TINGEE_RECONCILE_GID,
  TINGEE_TOPUP_BLOCK,
  CREDIT_OFFSET_OPENING_SHEET_ID,
  CREDIT_OFFSET_OPENING_GID,
  CREDIT_OFFSET_OPENING_TAB_NAME,
  CREDIT_OFFSET_OPENING_RANGE_A1,
  isPaymentServiceOnlySupplier,
  filterOrderCreateSuppliers,
  findNextEmptyTingeeTopupRow,
  assertNoApiSecretInSheetData,
  buildTingeeTopupRowUpdateRange,
  buildTingeeTopupDedupKey,
  checkTingeeTopupDuplicate,
  matchTingeeTopupPayment,
  parseTingeeTopupBlockRows,
  computeTingeeTopupSummary,
  canManageTingeeTopup,
  getTingeeTopupAccess,
  parseSupplierCreditOpeningRows,
  buildCreditOpeningSheetFailClosedError
} from '../_lib/tingeeTopupEngine.js';
import {
  SERVICE_SUPPLIER_MASTER_SHEET_ID,
  SERVICE_SUPPLIERS_TAB_SPEC,
  CANONICAL_7_TICKET_SUPPLIERS,
  PUBLIC_SUPPLIER_MEMBERSHIP_DOC_ID,
  canActorManageServiceSuppliersSync,
  isPilotSupplierRecord as isPilotServiceSupplierRecord,
  isTicketServiceSupplierRecord,
  resolveTabTitleByGid,
  parseNccDichVuTabRows,
  parseEmailNccTabRowsByHeader,
  planServiceSuppliersTwoWaySync,
  buildServiceSuppliersSheetWriteback,
  buildImmutableServiceSupplierId,
  buildPublicSupplierMembershipsProjection,
  computeSupplierPricingEmailAudit
} from '../_lib/serviceSuppliersSyncEngine.js';
import {
  NET_IMPORT_V4_SCHEMA,
  NET_IMPORT_V4_SHEET_NAME,
  NET_IMPORT_V4_IGNORED_TABS,
  SUPPLIER_NET_V4_COLLECTION,
  SUPPLIER_NET_V4_LOGS_COLLECTION,
  SUPPLIER_NET_V4_EXPORTS_COLLECTION,
  buildNetV4ExportFilename,
  buildNetV4LineDocId,
  buildNetV4ExportToken,
  canManageSupplierNetV4,
  canLookupOrderNetForSales,
  assertSupplierSupportsProductNetV4,
  expandHotelCatalogToNetV4Lines,
  expandTicketCatalogToNetV4Lines,
  extractHotelRateLinesFromProductJson,
  extractTicketRateLinesFromTicketsIndex,
  normalizeMasterNetV4Line,
  buildNetV4ExportPayload,
  checkNetPeriodOverlap,
  validateNetV4ImportPayload,
  validateDirectNetV4Changes,
  lookupOrderTicketPricingNet,
  lookupOrderHotelPricingNet
} from '../_lib/supplierNetV4Engine.js';
import {
  assertNotForbiddenTemplateSheet,
  assertNotReadOnlyPersona,
  getGoogleSheetsDriveSaToken,
  isPilotPersonaReadOnly,
  resolveOpsActor,
  resolveSupplierMasterSheetId,
  fsGetDoc,
  fsBatchGetDocs,
  fsDrainCollection,
  fsRunQuery,
  listCollectionBounded,
  fsDocName,
  allocateCounterBatchInTx,
  allocatePaddedCounterInTx,
  checkAndClaimIdempotencyInTx,
  loadOpsSystemConfig,
  runFirestoreTransaction,
  appendOpsAuditInTx
} from '../_lib/opsFirestore.js';

export const MIGRATE_CHUNK_SIZE = 100; // <= 100 * 3 + 6 + 1 = 307 writes/tx (strictly <= 310 < 500)
const AMBIGUOUS_QUEUE_DOC_ID = 'ambiguous_sync_queue';
const COMMIT_2027_SNAPSHOT_DOC_ID = 'commit_2027_snapshot';
const COMMIT_2027_MAPPINGS_DOC_ID = 'commit_2027_mappings';
const COMMIT_2027_CONTRACTS_DOC_ID = 'commit_2027_contracts';
const COMMIT_2027_TTL_MS = 30 * 60 * 1000; // 30 minutes read-through TTL
const COMMIT_2027_ERROR_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes cooldown after Sheets API error
export const SUPPLIER_PHONE_TTL_MS = 30 * 60 * 1000; // 30 minutes read-through TTL for Supplier Phone sync (M35.01)
export const SUPPLIER_PHONE_ERROR_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes error cooldown for Supplier Phone sync
export const SUPPLIER_PHONE_SYNC_META_COLLECTION = 'ops_meta';
export const SUPPLIER_PHONE_SYNC_META_DOC_ID = 'supplier_phone_sync_state';
const SHEETS_READONLY_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const COMMIT_2027_SHEET_RANGES = COMMIT_2027_V3_READ_RANGES;
const SEED_CHUNK_SIZE = 180; // <= 180 * 2 + 6 + 2 = 368 writes/tx (< 500 cap)
const IMPORT_CHUNK_SIZE = 180; // <= 180 + 1 = 181 writes/tx (< 500 cap)
const VALID_COMMIT_UNITS = new Set(['room', 'villa', 'voucher']);
const VALID_FUND_FILTER_TOKENS = Object.freeze([...SUPPLIER_FUND_GROUP_KEYS, 'commit_voucher']);
const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const LEGACY_NCC_RE = /^NCC-\d{3,8}$/i;
const INTEGRATED_CHUNK_SIZE = 175; // <= 175 + 2 = 177 writes/tx (strictly <= 180)
const PILOT_SYNC_CHUNK_SIZE = 80; // <= 80 * 2 + 6 + 2 = 168 writes/tx (< 500 cap)
const PRICE_AUDIT_DOC_ID = 'supplier_price_audit_v1';
const PRICE_AUDIT_CHUNK_MAX = 20;
const PRICE_AUDIT_MAX_BYTES = 780 * 1024; // Hard guard strictly < 780 KB (well under 1 MiB Firestore cap)

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': DEFAULT_CORS_ALLOW_HEADERS,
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
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function normalizeServiceType(raw, fallback = 'hotel') {
  const v = String(raw || '').trim().toLowerCase();
  if (OPS_SERVICE_TYPES.includes(v) || Object.prototype.hasOwnProperty.call(SUPPLIER_PREFIX_RULES_T30, v)) return v;
  return fallback;
}

function counterIdForPrefix(prefix) {
  const clean = String(prefix || SUPPLIER_TYPE_PREFIXES.other).trim().toUpperCase();
  return `global_${clean}`;
}

function normalizeEmail(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  return s && STRICT_EMAIL_RE.test(s) ? s : '';
}

/**
 * M35.01 Text-preserving phone sanitizer:
 * Preserves leading '0', '+84', spaces, hyphens, slashes, multiple numbers and Sales notes verbatim.
 * NEVER uses normalizeVnPhone() which strips formatting / notes / multiple contacts.
 */
export function sanitizeSupplierPhoneRawText(raw, maxLen = 240) {
  if (raw === null || raw === undefined) return '';
  let s = String(raw);
  // Strip invisible control chars except newline/tab, collapse newlines into ' / '
  s = s.replace(/\r\n|\r|\n/g, ' / ');
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  s = s.replace(/\t+/g, ' ').replace(/[ ]{2,}/g, ' ').replace(/(?:\s*\/\s*){2,}/g, ' / ').trim();
  if (s.length > maxLen) s = s.slice(0, maxLen).trim();
  return s;
}

function normalizePhoneCompareKey(rawText = '') {
  return foldVi(sanitizeSupplierPhoneRawText(rawText, 240)).replace(/[\s.-]+/g, '');
}

/**
 * Extract clickable dialable phone numbers (`tel:`) from raw text without mutating display text.
 */
export function extractDialablePhonesFromText(rawText = '') {
  const clean = sanitizeSupplierPhoneRawText(rawText, 240);
  if (!clean) return [];
  const matches = clean.match(/(?:\+84|0)(?:[\s.-]?\d){7,12}/g) || [];
  const out = [];
  const seen = new Set();
  for (const m of matches) {
    const display = m.trim().replace(/[.-]+$/, '');
    const tel = display.replace(/[\s.-]+/g, '');
    const digitsOnly = tel.replace(/\D/g, '');
    if (digitsOnly.length < 8 || digitsOnly.length > 15) continue;
    if (seen.has(tel)) continue;
    seen.add(tel);
    out.push({ display, tel });
  }
  return out;
}

const KHACH_SAN_KHAC_TAB_TITLE = 'KHÁCH SẠN KHÁC';
const KHACH_SAN_KHAC_GID = 1677000002;

function classifyStaffEmploymentStatus(profile = {}) {
  const rawSt = String(profile?.statusRaw || profile?.status || profile?.staffStatus || profile?.employmentStatus || '').trim();
  const stFold = foldVi(rawSt);
  if (
    stFold.includes('tam nghi')
    || stFold === 'on_leave'
    || stFold === 'paused'
    || stFold === 'suspended'
    || stFold === 'leave'
  ) {
    return 'on_leave';
  }
  const stableKey = String(profile?.stableKey || profile?.colAK || '').trim();
  if (
    stFold.includes('da nghi')
    || stFold.includes('nghi viec')
    || stFold === 'resigned'
    || stFold === 'inactive'
    || stFold === 'terminated'
    || stFold === 'left'
    || profile?.active === false
    || profile?.isHistoricalKey === true
    || /^HIST:/i.test(stableKey)
  ) {
    return 'resigned';
  }
  return 'active';
}

function getFirstLastNameKey(name = '') {
  const parts = foldVi(name).replace(/[^a-z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return '';
  return `${parts[0]} ${parts[parts.length - 1]}`;
}

/**
 * M35.03 (Q1=A & Q2=A) Strict Content Owner resolver from COMMIT Col H against `ops_staff_profiles`:
 * - Blank Col H -> `unassigned` ('Chưa phân công')
 * - Q1=A: Exact match ONLY by canonical staffId (`NVxxx`) or exact fullName on `PHÂN QUYỀN`.
 *   Abbreviated/unverified active names (e.g. 'KIM MINH', 'KIỀU THẢO') -> `pending_verification` ('Chờ đối chiếu'), NEVER auto-assigned, NEVER creates new NV IDs.
 * - Q2=A: Resigned (`NV027 ĐÃ NGHỈ` / 'VŨ LINH') & on-leave (`NV028 TẠM NGHỈ` / 'ĐẶNG XUÂN') keep Sheet name with warning badge
 *   ('Nhân viên đã nghỉ' / 'Nhân viên tạm nghỉ'), NEVER auto-deleted or reassigned.
 */
export function resolveContentOwnerFromStaffProfiles(rawColH = '', staffProfiles = []) {
  const rawText = sanitizeOpsText(rawColH || '', 120);
  if (!rawText) {
    return {
      contentOwnerRaw: '',
      contentOwnerStaffId: '',
      contentOwnerName: '',
      contentOwnerStatus: 'unassigned',
      contentOwnerStaffStatus: '',
      contentOwnerLabel: 'Chưa phân công',
      contentOwnerWarning: ''
    };
  }

  const list = (Array.isArray(staffProfiles) ? staffProfiles : [])
    .filter((p) => p && typeof p === 'object' && p.isPilotDummy !== true && p.isDemoSeed !== true)
    .map((p) => {
      const rawSid = String(p.staffId || p.canonicalStaffId || p.maNv || p.id || '').trim().toUpperCase();
      const sidMatch = /(NV\d{2,5})/i.exec(rawSid);
      const staffId = sidMatch ? sidMatch[1].toUpperCase() : rawSid;
      const fullName = sanitizeOpsText(p.fullName || p.name || p.hoTen || '', 120);
      const staffStatus = classifyStaffEmploymentStatus(p);
      return {
        staffId,
        fullName,
        foldedFullName: foldVi(fullName).replace(/\s+/g, ' ').trim(),
        firstLastKey: getFirstLastNameKey(fullName),
        staffStatus
      };
    })
    .filter((p) => p.staffId || p.fullName);

  const buildMatchedResult = (prof, keepSheetRawForInactive = false) => {
    if (prof.staffStatus === 'resigned') {
      return {
        contentOwnerRaw: rawText,
        contentOwnerStaffId: prof.staffId,
        contentOwnerName: keepSheetRawForInactive ? rawText : (prof.fullName || rawText),
        contentOwnerStatus: 'staff_inactive_warning',
        contentOwnerStaffStatus: 'resigned',
        contentOwnerLabel: rawText,
        contentOwnerWarning: 'Nhân viên đã nghỉ'
      };
    }
    if (prof.staffStatus === 'on_leave') {
      return {
        contentOwnerRaw: rawText,
        contentOwnerStaffId: prof.staffId,
        contentOwnerName: keepSheetRawForInactive ? rawText : (prof.fullName || rawText),
        contentOwnerStatus: 'staff_inactive_warning',
        contentOwnerStaffStatus: 'on_leave',
        contentOwnerLabel: rawText,
        contentOwnerWarning: 'Nhân viên tạm nghỉ'
      };
    }
    return {
      contentOwnerRaw: rawText,
      contentOwnerStaffId: prof.staffId,
      contentOwnerName: prof.fullName || rawText,
      contentOwnerStatus: 'matched',
      contentOwnerStaffStatus: 'active',
      contentOwnerLabel: prof.fullName || rawText,
      contentOwnerWarning: ''
    };
  };

  // 1) Exact Staff ID match (e.g. "NV027", "NV003", "NV027 - Vũ Linh", "(NV028)")
  const upperRaw = rawText.toUpperCase();
  const explicitSidMatch = /^(?:HIST:)?(NV\d{2,5})(?:$|[\s\-–—·:()/])/.exec(upperRaw)
    || /[\(\[](NV\d{2,5})[\)\]]/.exec(upperRaw);
  if (explicitSidMatch) {
    const targetSid = explicitSidMatch[1].toUpperCase();
    const sidMatches = list.filter((p) => p.staffId === targetSid);
    if (sidMatches.length === 1) {
      return buildMatchedResult(sidMatches[0], true);
    }
    if (sidMatches.length > 1) {
      // Prefer active if duplicated with historical record, else first matching
      const activeOne = sidMatches.find((p) => p.staffStatus === 'active');
      return buildMatchedResult(activeOne || sidMatches[0], true);
    }
  }

  // 2) Exact Full Name match (Q1=A strict rule: full name must match identically, no partial/short-name auto-assign)
  const foldedRaw = foldVi(rawText).replace(/\s+/g, ' ').trim();
  const exactNameMatches = list.filter((p) => p.foldedFullName && p.foldedFullName === foldedRaw);
  if (exactNameMatches.length === 1) {
    return buildMatchedResult(exactNameMatches[0], true);
  }
  if (exactNameMatches.length > 1) {
    const activeExact = exactNameMatches.filter((p) => p.staffStatus === 'active');
    if (activeExact.length === 1) {
      return buildMatchedResult(activeExact[0], true);
    }
    return {
      contentOwnerRaw: rawText,
      contentOwnerStaffId: '',
      contentOwnerName: '',
      contentOwnerStatus: 'pending_verification',
      contentOwnerStaffStatus: '',
      contentOwnerLabel: 'Chờ đối chiếu',
      contentOwnerWarning: 'Trùng tên nhân viên trên bảng PHÂN QUYỀN'
    };
  }

  // 3) Q2=A inactive/on-leave warning check ONLY:
  //    If Sheet name matches uniquely a single resigned/on-leave staff's "Họ + Tên" (e.g. "VŨ LINH" -> NV027 Vũ Thị Linh ĐÃ NGHỈ,
  //    "ĐẶNG XUÂN" -> NV028 Đặng Thị Xuân TẠM NGHỈ) AND does NOT collide with any active staff's "Họ + Tên",
  //    keep Sheet name verbatim with the resigned/on-leave warning badge.
  //    NEVER applies to active staff (so "KIỀU THẢO" vs active NV003 Kiều Phương Thảo stays 'pending_verification' per Q1=A!).
  const rawFirstLast = getFirstLastNameKey(rawText);
  const rawWordCount = foldedRaw.split(/\s+/).filter(Boolean).length;
  if (rawFirstLast && rawWordCount === 2) {
    const activeFirstLast = list.filter((p) => p.staffStatus === 'active' && p.firstLastKey === rawFirstLast);
    const inactiveFirstLast = list.filter((p) => p.staffStatus !== 'active' && p.firstLastKey === rawFirstLast);
    if (activeFirstLast.length === 0 && inactiveFirstLast.length === 1) {
      return buildMatchedResult(inactiveFirstLast[0], true);
    }
  }

  // 4) Q1=A fallback: abbreviated or unknown name -> Chờ đối chiếu (NEVER auto-assign, NEVER create new staffId)
  return {
    contentOwnerRaw: rawText,
    contentOwnerStaffId: '',
    contentOwnerName: '',
    contentOwnerStatus: 'pending_verification',
    contentOwnerStaffStatus: '',
    contentOwnerLabel: 'Chờ đối chiếu',
    contentOwnerWarning: 'Tên viết gọn hoặc chưa khớp chính xác trên bảng PHÂN QUYỀN'
  };
}

/**
 * M35.01 Pure 3-Tier Supplier Phone Sync Planner:
 *  - Tier 1: `KS TOÀN QUỐC` (row 5 header: G=SĐT, S=Mã NCC Web, T=ID Web)
 *  - Tier 2: `COMMIT - VOUCHER - TOP ACCOUNT` (row 5 header: F=SĐT, V=Mã NCC Web)
 *      * Fallback if G is blank; if G and F both exist and differ -> keep BOTH separately (`phoneRawText` + `commitContactPhone`)!
 *  - Tier 3: `KHÁCH SẠN KHÁC` (row 5 header: I=SĐT, C=Mã NCC Web)
 *      * ONLY rows with valid C matching existing Web supplier; NEVER creates new suppliers from uncoded rows.
 *  - Blank source cell NEVER erases a verified Web phone -> preserves existing Web phone and sets `phoneNeedsReview: true`.
 */
export function planSupplierPhonesThreeTierSync({
  suppliers = [],
  ksValues = [],
  commitValues = [],
  ksKhacValues = [],
  nowIso = ''
} = {}) {
  const tsIso = String(nowIso || new Date().toISOString());

  const byCode = new Map();
  const byFacilityId = new Map();
  const aliasToCanonical = new Map();

  for (const s of (Array.isArray(suppliers) ? suppliers : [])) {
    if (!s || typeof s !== 'object') continue;
    const code = cleanOpsDocId(s.supplierCode || s.id || '', 40).toUpperCase();
    if (!code) continue;
    if (s.isAliasRedirect === true && s.supersededByCode) {
      aliasToCanonical.set(code, cleanOpsDocId(s.supersededByCode, 40).toUpperCase());
      continue;
    }
    if (s.isAliasRedirect === true || s.active === false) continue;
    byCode.set(code, s);
    if (s.shortSupplierCode) {
      const sc = cleanOpsDocId(s.shortSupplierCode, 40).toUpperCase();
      if (sc && !byCode.has(sc)) byCode.set(sc, s);
    }
    if (Array.isArray(s.legacyCodes)) {
      for (const rawLc of s.legacyCodes) {
        const lc = cleanOpsDocId(rawLc || '', 40).toUpperCase();
        if (lc && !byCode.has(lc)) byCode.set(lc, s);
        if (lc && lc !== code && !aliasToCanonical.has(lc)) aliasToCanonical.set(lc, code);
      }
    }
    if (s.legacySupplierCode) {
      const lc = cleanOpsDocId(s.legacySupplierCode, 40).toUpperCase();
      if (lc) aliasToCanonical.set(lc, code);
    }
    for (const fidCandidate of [s.facilityId, s.catalogHotelId, s.supplierId]) {
      const fid = cleanOpsDocId(fidCandidate || '', 96);
      if (fid && !byFacilityId.has(fid)) byFacilityId.set(fid, s);
      const fidLower = fid.toLowerCase();
      if (fidLower && !byFacilityId.has(fidLower)) byFacilityId.set(fidLower, s);
    }
  }

  const resolveWebSupplier = (rawCode, rawFid = '') => {
    const c = cleanOpsDocId(String(rawCode || '').trim().toUpperCase(), 40).toUpperCase();
    const fid = cleanOpsDocId(String(rawFid || '').trim(), 96);
    if (c) {
      const canon = aliasToCanonical.get(c) || c;
      if (byCode.has(canon)) return byCode.get(canon);
    }
    if (fid) {
      if (byFacilityId.has(fid)) return byFacilityId.get(fid);
      const fidLower = fid.toLowerCase();
      if (byFacilityId.has(fidLower)) return byFacilityId.get(fidLower);
    }
    return null;
  };

  // Tier 1: KS TOÀN QUỐC (header row 5, G=6, S=18, T=19)
  const tier1ByCode = new Map();
  const ksRows = Array.isArray(ksValues) ? ksValues : [];
  let ksColG = 6;
  let ksColS = 18;
  let ksColT = 19;
  let ksHdrIdx = 0;
  for (let i = 0; i < Math.min(ksRows.length, 6); i += 1) {
    const r = Array.isArray(ksRows[i]) ? ksRows[i] : [];
    const f = r.map((v) => foldVi(v));
    const sIdx = f.findIndex((c) => c === 'ma ncc web' || (c.includes('ma ncc') && c.includes('web')));
    const tIdx = f.findIndex((c) => c === 'id web' || (c.includes('id') && c.includes('web')));
    if (sIdx >= 0 || tIdx >= 0) {
      ksHdrIdx = i;
      if (sIdx >= 0) ksColS = sIdx;
      if (tIdx >= 0) ksColT = tIdx;
      const gIdx = f.findIndex((c) => c.includes('sdt') || c.includes('dien thoai') || c.includes('lien he ks'));
      if (gIdx >= 0) ksColG = gIdx;
      break;
    }
  }
  for (let i = ksHdrIdx + 1; i < ksRows.length; i += 1) {
    const r = Array.isArray(ksRows[i]) ? ksRows[i] : [];
    const colS = cleanOpsDocId(String(r[ksColS] || '').trim().toUpperCase(), 40).toUpperCase();
    const colT = cleanOpsDocId(String(r[ksColT] || '').trim(), 96);
    if (!colS && !colT) continue;
    const sup = resolveWebSupplier(colS, colT);
    if (!sup) continue;
    const canonicalCode = cleanOpsDocId(sup.supplierCode || sup.id || '', 40).toUpperCase();
    const rawG = sanitizeSupplierPhoneRawText(r[ksColG] ?? '');
    if (!tier1ByCode.has(canonicalCode) || rawG) {
      tier1ByCode.set(canonicalCode, { rowNumber: 5 + i, phoneG: rawG, sup });
    }
  }

  // Tier 2: COMMIT - VOUCHER - TOP ACCOUNT (header row 5, F=5, V=21)
  const tier2ByCode = new Map();
  const commitRows = Array.isArray(commitValues) ? commitValues : [];
  let cColF = 5;
  let cColV = 21;
  let cHdrIdx = 0;
  for (let i = 0; i < Math.min(commitRows.length, 6); i += 1) {
    const r = Array.isArray(commitRows[i]) ? commitRows[i] : [];
    const f = r.map((v) => foldVi(v));
    const vIdx = f.findIndex((c) => c === 'ma ncc web' || c.includes('ma ncc web'));
    if (vIdx >= 0) {
      cHdrIdx = i;
      cColV = vIdx;
      const fIdx = f.findIndex((c) => c.includes('sdt') || c.includes('dien thoai') || c.includes('lien he ks'));
      if (fIdx >= 0) cColF = fIdx;
      break;
    }
  }
  for (let i = cHdrIdx + 1; i < commitRows.length; i += 1) {
    const r = Array.isArray(commitRows[i]) ? commitRows[i] : [];
    const colV = cleanOpsDocId(String(r[cColV] || '').trim().toUpperCase(), 40).toUpperCase();
    if (!colV) continue;
    const sup = resolveWebSupplier(colV, '');
    if (!sup) continue;
    const canonicalCode = cleanOpsDocId(sup.supplierCode || sup.id || '', 40).toUpperCase();
    const rawF = sanitizeSupplierPhoneRawText(r[cColF] ?? '');
    if (!tier2ByCode.has(canonicalCode) || rawF) {
      tier2ByCode.set(canonicalCode, { rowNumber: 5 + i, phoneF: rawF, sup });
    }
  }

  // Tier 3: KHÁCH SẠN KHÁC (header row 5, C=2, I=8) — ONLY coded rows matching existing Web supplier!
  const tier3ByCode = new Map();
  let ignoredUncodedKsKhacCount = 0;
  const ksKhacRows = Array.isArray(ksKhacValues) ? ksKhacValues : [];
  let kColC = 2;
  let kColI = 8;
  let kHdrIdx = 0;
  for (let i = 0; i < Math.min(ksKhacRows.length, 6); i += 1) {
    const r = Array.isArray(ksKhacRows[i]) ? ksKhacRows[i] : [];
    const f = r.map((v) => foldVi(v));
    const cIdx = f.findIndex((c) => c === 'ma ncc web' || c.includes('ma ncc'));
    const iIdx = f.findIndex((c) => c.includes('sdt') || c.includes('dien thoai') || c.includes('lien he'));
    if (cIdx >= 0 || iIdx >= 0) {
      kHdrIdx = i;
      if (cIdx >= 0) kColC = cIdx;
      if (iIdx >= 0) kColI = iIdx;
      break;
    }
  }
  for (let i = kHdrIdx + 1; i < ksKhacRows.length; i += 1) {
    const r = Array.isArray(ksKhacRows[i]) ? ksKhacRows[i] : [];
    const hasContent = r.some((cell) => String(cell ?? '').trim() !== '');
    if (!hasContent) continue;
    const colC = cleanOpsDocId(String(r[kColC] || '').trim().toUpperCase(), 40).toUpperCase();
    if (!colC) {
      ignoredUncodedKsKhacCount += 1;
      continue;
    }
    const sup = resolveWebSupplier(colC, '');
    if (!sup) {
      ignoredUncodedKsKhacCount += 1;
      continue;
    }
    const canonicalCode = cleanOpsDocId(sup.supplierCode || sup.id || '', 40).toUpperCase();
    const rawI = sanitizeSupplierPhoneRawText(r[kColI] ?? '');
    if (!tier3ByCode.has(canonicalCode) || rawI) {
      tier3ByCode.set(canonicalCode, { rowNumber: 5 + i, phoneI: rawI, sup });
    }
  }

  const allTouchedCodes = new Set([
    ...tier1ByCode.keys(),
    ...tier2ByCode.keys(),
    ...tier3ByCode.keys()
  ]);

  const updates = [];
  const preservedWebPhones = [];
  const needsReviewList = [];
  const separateCommitPhones = [];
  let ksKhacFallbackCount = 0;

  for (const code of Array.from(allTouchedCodes).sort()) {
    const t1 = tier1ByCode.get(code) || null;
    const t2 = tier2ByCode.get(code) || null;
    const t3 = tier3ByCode.get(code) || null;
    const cur = (t1?.sup || t2?.sup || t3?.sup);
    if (!cur) continue;

    const existingWebPhone = sanitizeSupplierPhoneRawText(cur.phoneRawText ?? cur.phone ?? '');
    const gVal = t1?.phoneG || '';
    const fVal = t2?.phoneF || '';
    const iVal = t3?.phoneI || '';

    let nextPhoneRawText = '';
    let nextCommitContactPhone = '';
    let nextSecondaryContactPhone = '';
    let nextPhoneSource = '';
    let nextNeedsReview = false;
    let nextReviewReason = '';

    if (gVal) {
      nextPhoneRawText = gVal;
      nextPhoneSource = 'ks_toan_quoc';
      if (fVal && normalizePhoneCompareKey(fVal) !== normalizePhoneCompareKey(gVal)) {
        nextCommitContactPhone = fVal;
        separateCommitPhones.push({ supplierCode: code, ksPhoneG: gVal, commitPhoneF: fVal });
      }
      if (iVal && normalizePhoneCompareKey(iVal) !== normalizePhoneCompareKey(gVal)) {
        nextSecondaryContactPhone = iVal;
      }
    } else if (fVal) {
      nextPhoneRawText = fVal;
      nextCommitContactPhone = fVal;
      nextPhoneSource = 'commit_fallback';
      if (iVal && normalizePhoneCompareKey(iVal) !== normalizePhoneCompareKey(fVal)) {
        nextSecondaryContactPhone = iVal;
      }
    } else if (iVal) {
      nextPhoneRawText = iVal;
      nextPhoneSource = 'ks_khac_fallback';
      ksKhacFallbackCount += 1;
    } else {
      // All applicable Sheet phone cells are blank -> NEVER wipe verified Web phone!
      nextNeedsReview = true;
      if (existingWebPhone) {
        nextPhoneRawText = existingWebPhone;
        nextPhoneSource = 'preserved_web';
        nextReviewReason = 'BLANK_ON_SHEET_PRESERVED_WEB_PHONE';
        preservedWebPhones.push({
          supplierCode: code,
          preservedPhone: existingWebPhone,
          ksRowNumber: t1?.rowNumber || 0
        });
      } else {
        nextPhoneRawText = '';
        nextPhoneSource = cur.phoneSource || '';
        nextReviewReason = 'MISSING_PHONE_ON_SHEET_AND_WEB';
      }
      needsReviewList.push({
        supplierCode: code,
        name: cur.name || '',
        preservedPhone: existingWebPhone,
        reason: nextReviewReason,
        ksRowNumber: t1?.rowNumber || 0
      });
    }

    const prevRaw = sanitizeSupplierPhoneRawText(cur.phoneRawText ?? cur.phone ?? '');
    const prevCommitPhone = sanitizeSupplierPhoneRawText(cur.commitContactPhone ?? '');
    const prevSecondaryPhone = sanitizeSupplierPhoneRawText(cur.secondaryContactPhone ?? '');
    const prevNeedsReview = cur.phoneNeedsReview === true;
    const prevReviewReason = String(cur.phoneReviewReason || '');
    const prevPhoneStr = String(cur.phone ?? '');

    const changed = (
      prevRaw !== nextPhoneRawText
      || prevPhoneStr !== nextPhoneRawText
      || prevCommitPhone !== nextCommitContactPhone
      || prevSecondaryPhone !== nextSecondaryContactPhone
      || prevNeedsReview !== nextNeedsReview
      || prevReviewReason !== nextReviewReason
    );
    if (!changed) continue;

    updates.push({
      supplierCode: code,
      nextDoc: {
        ...cur,
        supplierCode: code,
        phone: nextPhoneRawText,
        phoneRawText: nextPhoneRawText,
        commitContactPhone: nextCommitContactPhone,
        secondaryContactPhone: nextSecondaryContactPhone,
        phoneSource: nextPhoneSource,
        phoneNeedsReview: nextNeedsReview,
        phoneReviewReason: nextReviewReason,
        phoneSyncedAt: tsIso
      }
    });
  }

  return {
    ok: true,
    updates,
    preservedWebPhones,
    needsReviewList,
    separateCommitPhones,
    summary: {
      evaluatedCount: allTouchedCodes.size,
      updatedCount: updates.length,
      preservedWebPhoneCount: preservedWebPhones.length,
      needsReviewCount: needsReviewList.length,
      separateCommitPhoneCount: separateCommitPhones.length,
      ksKhacFallbackCount,
      ignoredUncodedKsKhacCount,
      createdNewSuppliers: 0
    },
    syncedAt: tsIso
  };
}

function isVerifiedStatusText(rawStatus) {
  return isAutoFillEligibleSupplierEmailStatus(rawStatus);
}

export function normalizeSupplierCcList(rawCc, primaryTo = '') {
  const toNorm = normalizeEmail(primaryTo);
  const items = Array.isArray(rawCc)
    ? rawCc.flatMap((v) => String(v ?? '').split(/[,;\r\n]+/))
    : String(rawCc ?? '').split(/[,;\r\n]+/);
  const valid = [];
  const invalid = [];
  const warnings = [];
  const seen = new Set();

  for (const rawPart of items) {
    const trimmed = sanitizeOpsText(rawPart || '', 200).toLowerCase();
    if (!trimmed) continue;
    if (!STRICT_EMAIL_RE.test(trimmed)) {
      invalid.push(trimmed);
      warnings.push({
        code: 'INVALID_CC_EMAIL',
        field: 'bookingCcEmails',
        value: trimmed,
        message: `Email CC không đúng định dạng RFC: ${trimmed}`
      });
      continue;
    }
    if (isDisallowedSupplierBookingEmail(trimmed)) {
      warnings.push({
        code: 'DISALLOWED_CC_EMAIL',
        field: 'bookingCcEmails',
        value: trimmed,
        message: `Email CC nội bộ/tài chính/đại lý không hợp lệ cho NCC, đã tự loại: ${trimmed}`
      });
      continue;
    }
    if (toNorm && trimmed === toNorm) {
      warnings.push({
        code: 'CC_DUPLICATES_TO',
        field: 'bookingCcEmails',
        value: trimmed,
        message: `Email CC trùng Email chính (To), đã tự loại: ${trimmed}`
      });
      continue;
    }
    if (seen.has(trimmed)) {
      warnings.push({
        code: 'DUPLICATE_CC_EMAIL',
        field: 'bookingCcEmails',
        value: trimmed,
        message: `Email CC bị lặp, đã khử trùng: ${trimmed}`
      });
      continue;
    }
    seen.add(trimmed);
    valid.push(trimmed);
  }
  return { ccList: valid, invalid, warnings };
}

export function normalizeFundGroupToken(raw) {
  const folded = foldVi(raw || '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!folded || folded === 'all' || folded === 'tat_ca') return 'all';
  if (folded === 'both' || folded === 'ca_hai') return 'both';
  return normalizeFundGroupTokenV6820(raw);
}

export function normalizeFundGroupFilter(rawFilter) {
  if (rawFilter === undefined || rawFilter === null || rawFilter === '') return [];
  const parts = Array.isArray(rawFilter)
    ? rawFilter.flatMap((x) => String(x || '').split(/[,;]/))
    : String(rawFilter).split(/[,;]/);
  const out = new Set();
  for (const part of parts) {
    const tok = normalizeFundGroupToken(part);
    if (!tok) continue;
    if (tok === 'all') return [];
    if (tok === 'both') {
      out.add('commit_voucher');
      out.add('quy_om');
    } else if (VALID_FUND_FILTER_TOKENS.includes(tok)) {
      out.add(tok);
    }
  }
  return Array.from(out);
}

export function resolveSupplierFundGroups(supplier = {}, ctx = {}) {
  const code = cleanOpsDocId(supplier?.supplierCode || '', 40).toUpperCase();
  const facId = cleanOpsDocId(supplier?.facilityId || '', 96);
  const catId = cleanOpsDocId(supplier?.catalogHotelId || '', 96);
  const pendingCodes = ctx.pendingAmbiguousCodes instanceof Set ? ctx.pendingAmbiguousCodes : new Set();
  const pendingFacIds = ctx.pendingAmbiguousFacilityIds instanceof Set ? ctx.pendingAmbiguousFacilityIds : new Set();

  const isPendingAmbiguous = Boolean(
    supplier?.ambiguousPending === true
    || (code && pendingCodes.has(code))
    || (facId && pendingFacIds.has(facId))
  );
  if (isPendingAmbiguous) {
    return {
      fundGroups: [],
      hasCommit: false,
      hasVoucher: false,
      hasTopAccount: false,
      hasQuyOm: false,
      hasCommitVoucher: false,
      legacyCommitVoucherPending: false,
      isPendingAmbiguous: true
    };
  }

  const commitExplicitCodes = ctx.commitExplicitCodes instanceof Set ? ctx.commitExplicitCodes : new Set();
  const commitExplicitFacIds = ctx.commitExplicitFacilityIds instanceof Set ? ctx.commitExplicitFacilityIds : new Set();
  const voucherCodes = ctx.voucherCodes instanceof Set ? ctx.voucherCodes : new Set();
  const voucherFacIds = ctx.voucherFacilityIds instanceof Set ? ctx.voucherFacilityIds : new Set();
  const topAccountCodes = ctx.topAccountCodes instanceof Set ? ctx.topAccountCodes : new Set();
  const topAccountFacIds = ctx.topAccountFacilityIds instanceof Set ? ctx.topAccountFacilityIds : new Set();
  const commitCodes = ctx.commitCodes instanceof Set ? ctx.commitCodes : new Set();
  const commitFacIds = ctx.commitFacilityIds instanceof Set ? ctx.commitFacilityIds : new Set();
  const quyOmCodes = ctx.quyOmCodes instanceof Set ? ctx.quyOmCodes : new Set();
  const quyOmFacIds = ctx.quyOmFacilityIds instanceof Set ? ctx.quyOmFacilityIds : new Set();

  const matchesSet = (codeSet, facSet) => Boolean(
    (code && codeSet.has(code))
    || (facId && facSet.has(facId))
    || (catId && facSet.has(catId))
  );

  const seed = {
    fundGroups: Array.isArray(supplier?.fundGroups) ? supplier.fundGroups.slice() : [],
    hasCommit: supplier?.hasCommit === true || matchesSet(commitExplicitCodes, commitExplicitFacIds),
    hasVoucher: supplier?.hasVoucher === true || matchesSet(voucherCodes, voucherFacIds),
    hasTopAccount: supplier?.hasTopAccount === true || matchesSet(topAccountCodes, topAccountFacIds),
    hasQuyOm: supplier?.hasQuyOm === true || supplier?.allotmentEnabled === true || matchesSet(quyOmCodes, quyOmFacIds),
    hasCommitVoucher: supplier?.hasCommitVoucher === true,
    legacyCommitVoucherPending: supplier?.legacyCommitVoucherPending === true
  };
  const sawLegacyExternal = matchesSet(commitCodes, commitFacIds);
  const norm = normalizeSupplierFundGroupsV6820(seed, {
    legacyCommitVoucher: sawLegacyExternal,
    preserveLegacyPending: true
  });

  return {
    ...norm,
    isPendingAmbiguous: false
  };
}

/**
 * Pure helper for 5.3 A (modified): merge 3 public fund groups (commit / voucher / top_account)
 * into portal_public/design (`voucherCatalog` + `fundBadgesByHotelId`) WITHOUT resetting legacy entries
 * and WITHOUT fake-assigning Commit/Voucher/Top Account labels to ambiguous legacy hotels.
 */
export function mergePortalDesignFundGroups(existingDesign = {}, supplierDoc = {}, opts = {}) {
  const base = (existingDesign && typeof existingDesign === 'object') ? existingDesign : {};
  const hotelId = cleanOpsDocId(supplierDoc?.catalogHotelId || supplierDoc?.facilityId || '', 96);
  const nowIso = String(opts.nowIso || new Date().toISOString());
  const actorEmail = String(opts.actorEmail || '').trim().toLowerCase();

  const prevVc = (base.voucherCatalog && typeof base.voucherCatalog === 'object') ? base.voucherCatalog : {};
  const includedIds = Array.isArray(prevVc.includedIds)
    ? Array.from(new Set(prevVc.includedIds.map((x) => cleanOpsDocId(x, 96)).filter(Boolean)))
    : [];
  const excludedIds = Array.isArray(prevVc.excludedIds)
    ? Array.from(new Set(prevVc.excludedIds.map((x) => cleanOpsDocId(x, 96)).filter(Boolean)))
    : [];

  const prevBadges = (base.fundBadgesByHotelId && typeof base.fundBadgesByHotelId === 'object')
    ? { ...base.fundBadgesByHotelId }
    : {};

  // Preserve ALL legacy includedIds with legacyCommitVoucherPending: true when group is unknown (0 fake labels!)
  for (const legacyId of includedIds) {
    if (!prevBadges[legacyId]) {
      prevBadges[legacyId] = {
        fundGroups: [],
        hasCommit: false,
        hasVoucher: false,
        hasTopAccount: false,
        hasQuyOm: false,
        legacyCommitVoucherPending: true
      };
    }
  }

  if (!hotelId) {
    return {
      changed: false,
      design: {
        ...base,
        voucherCatalog: { ...prevVc, includedIds, excludedIds },
        fundBadgesByHotelId: prevBadges
      }
    };
  }

  const isHotel = normalizeServiceType(supplierDoc?.serviceType, 'hotel') === 'hotel';
  const norm = isHotel
    ? normalizeSupplierFundGroupsV6820(supplierDoc)
    : normalizeSupplierFundGroupsV6820({}, { preserveLegacyPending: false });
  const publicGroups = SUPPLIER_PUBLIC_COMMIT_VOUCHER_GROUPS.filter((g) => norm.fundGroups.includes(g));
  const nextIncluded = includedIds.slice();
  let nextExcluded = excludedIds.slice();
  const prevEntry = prevBadges[hotelId] && typeof prevBadges[hotelId] === 'object' ? prevBadges[hotelId] : null;

  const isCatalogHidden = supplierDoc?.catalogHidden === true;
  if (publicGroups.length > 0) {
    if (!isCatalogHidden) {
      if (!nextIncluded.includes(hotelId)) nextIncluded.push(hotelId);
      nextExcluded = nextExcluded.filter((id) => id !== hotelId);
    }
    prevBadges[hotelId] = {
      fundGroups: publicGroups,
      hasCommit: norm.hasCommit,
      hasVoucher: norm.hasVoucher,
      hasTopAccount: norm.hasTopAccount,
      hasQuyOm: norm.hasQuyOm,
      legacyCommitVoucherPending: false,
      ...(isCatalogHidden ? { catalogHidden: true } : {}),
      supplierCode: cleanOpsDocId(supplierDoc?.supplierCode || '', 40).toUpperCase(),
      updatedAt: nowIso
    };
  } else if (norm.legacyCommitVoucherPending) {
    if (!isCatalogHidden && !nextIncluded.includes(hotelId) && opts.includePendingOnCtv === true) {
      nextIncluded.push(hotelId);
      nextExcluded = nextExcluded.filter((id) => id !== hotelId);
    }
    prevBadges[hotelId] = {
      ...(prevEntry || {}),
      fundGroups: [],
      hasCommit: false,
      hasVoucher: false,
      hasTopAccount: false,
      hasQuyOm: norm.hasQuyOm,
      legacyCommitVoucherPending: true,
      ...(isCatalogHidden ? { catalogHidden: true } : {}),
      supplierCode: cleanOpsDocId(supplierDoc?.supplierCode || '', 40).toUpperCase(),
      updatedAt: nowIso
    };
  } else {
    // Only quy_om or no public group: NEVER add to Commit/Voucher; only remove if previously managed with explicit groups
    if (opts.explicitPublicClear === true && prevEntry) {
      const idx = nextIncluded.indexOf(hotelId);
      if (idx >= 0) nextIncluded.splice(idx, 1);
      prevBadges[hotelId] = {
        fundGroups: [],
        hasCommit: false,
        hasVoucher: false,
        hasTopAccount: false,
        hasQuyOm: norm.hasQuyOm,
        legacyCommitVoucherPending: false,
        supplierCode: cleanOpsDocId(supplierDoc?.supplierCode || '', 40).toUpperCase(),
        updatedAt: nowIso
      };
    }
  }

  return {
    changed: true,
    hotelId,
    publicGroups,
    legacyCommitVoucherPending: Boolean(prevBadges[hotelId]?.legacyCommitVoucherPending),
    design: {
      ...base,
      voucherCatalog: {
        ...prevVc,
        includedIds: nextIncluded,
        excludedIds: nextExcluded,
        updatedAt: nowIso,
        updatedBy: actorEmail || prevVc.updatedBy || ''
      },
      fundBadgesByHotelId: prevBadges
    }
  };
}

async function syncSupplierFundGroupsToPortalDesign(env, saToken, actor, supplierDoc, { explicitPublicClear = false, forceCreate = false } = {}, fetcher = fetch) {
  const hotelId = cleanOpsDocId(supplierDoc?.catalogHotelId || supplierDoc?.facilityId || '', 96);
  if (!hotelId) return { synced: false, reason: 'NO_LINKED_HOTEL_ID' };

  const designDoc = await fsGetDoc(env, saToken, 'portal_public', 'design', fetcher).catch(() => null);
  if (!designDoc && !forceCreate) {
    return { synced: false, reason: 'DESIGN_DOC_NOT_FOUND' };
  }

  const rawData = designDoc?.data || {};
  let parsedDesign = {};
  let storedAsJsonString = false;
  if (typeof rawData.json === 'string' && rawData.json.trim()) {
    try {
      parsedDesign = JSON.parse(rawData.json);
      storedAsJsonString = true;
    } catch {
      parsedDesign = {};
    }
  } else if (rawData && typeof rawData === 'object') {
    parsedDesign = { ...rawData };
  }

  const nowIso = new Date().toISOString();
  const merged = mergePortalDesignFundGroups(parsedDesign, supplierDoc, {
    explicitPublicClear,
    nowIso,
    actorEmail: actor?.email || ''
  });
  if (!merged.changed) return { synced: false, reason: 'NO_CHANGE' };

  await runFirestoreTransaction(env, saToken, async (tx) => {
    if (storedAsJsonString || !rawData.voucherCatalog) {
      tx.set('portal_public', 'design', {
        ...rawData,
        updatedAt: nowIso,
        json: JSON.stringify(merged.design)
      });
    } else {
      tx.set('portal_public', 'design', {
        ...merged.design,
        updatedAt: nowIso
      });
    }
  }, { fetcher });

  return {
    synced: true,
    hotelId: merged.hotelId,
    publicGroups: merged.publicGroups,
    legacyCommitVoucherPending: merged.legacyCommitVoucherPending
  };
}

/**
 * Sync 3 public fund groups (commit / voucher / top_account) to `portal_public/supplier_memberships`
 * and bump `portal_public/stamp` for immediate CTV Hub / catalog-edge cache invalidation.
 * Strictly strips all sensitive fields (NET, funds, emails, bankInfo, notes); never auto-publishes CTV
 * or mutates any fund balance / order / contract.
 */
async function syncSupplierPublicMemberships(env, saToken, actor, supplierDoc, fetcher = fetch) {
  const code = cleanOpsDocId(supplierDoc?.supplierCode || supplierDoc?.id || '', 40).toUpperCase();
  if (!code) return { synced: false, reason: 'NO_SUPPLIER_CODE' };

  const nowIso = new Date().toISOString();
  const [existingMembershipDoc, existingStampDoc] = await Promise.all([
    fsGetDoc(env, saToken, 'portal_public', PUBLIC_SUPPLIER_MEMBERSHIP_DOC_ID, fetcher).catch(() => null),
    fsGetDoc(env, saToken, 'portal_public', 'stamp', fetcher).catch(() => null)
  ]);

  const projection = buildPublicSupplierMembershipsProjection(
    existingMembershipDoc?.data || {},
    supplierDoc,
    { nowIso }
  );

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set('portal_public', PUBLIC_SUPPLIER_MEMBERSHIP_DOC_ID, projection.membershipsDoc);
    const curStamp = existingStampDoc?.data && typeof existingStampDoc.data === 'object' ? existingStampDoc.data : {};
    tx.set('portal_public', 'stamp', {
      ...curStamp,
      ...projection.stampPatch
    });
  }, { fetcher });

  return {
    synced: true,
    docId: PUBLIC_SUPPLIER_MEMBERSHIP_DOC_ID,
    supplierCode: code,
    publicGroups: projection.entry.fundGroups,
    counts: projection.membershipsDoc.counts,
    stampUpdatedAt: projection.stampPatch.supplierMembershipsUpdatedAt,
    autoPublishedCtv: false,
    mutatedFundBalance: false
  };
}

const COMMIT_VOUCHER_TOP_ACC_TAB_TITLE = 'COMMIT - VOUCHER - TOP ACCOUNT';
const COMMIT_VOUCHER_TOP_ACC_GID = 1901000002;

/**
 * Parse Column X (`NHÓM HIỂN THỊ CTV`) from tab `COMMIT - VOUCHER - TOP ACCOUNT` (gid=1901000002).
 * Supports single & combined values: COMMIT, VOUCHER, TOP ACCOUNT, COMMIT + VOUCHER, CHỜ XÁC NHẬN NHÓM.
 */
export function parseCommitTabColX(rawX = '') {
  const clean = String(rawX || '').trim();
  const f = foldVi(clean);
  if (!f) {
    return {
      fundGroups: [],
      hasCommit: false,
      hasVoucher: false,
      hasTopAccount: false,
      legacyCommitVoucherPending: false
    };
  }
  if (/cho\s*xac\s*nhan|cho\s*doi\s*chieu|pending/.test(f)) {
    return {
      fundGroups: [],
      hasCommit: false,
      hasVoucher: false,
      hasTopAccount: false,
      legacyCommitVoucherPending: true
    };
  }
  const parts = f.split(/[+,;/|]+/).map((p) => p.trim()).filter(Boolean);
  const groupSet = new Set();
  for (const part of parts) {
    if (/\bcommit\b/.test(part)) groupSet.add('commit');
    if (/\bvoucher\b/.test(part)) groupSet.add('voucher');
    if (/\btop\s*acc(?:ount)?\b/.test(part)) groupSet.add('top_account');
  }
  const fundGroups = SUPPLIER_PUBLIC_COMMIT_VOUCHER_GROUPS.filter((g) => groupSet.has(g));
  return {
    fundGroups,
    hasCommit: groupSet.has('commit'),
    hasVoucher: groupSet.has('voucher'),
    hasTopAccount: groupSet.has('top_account'),
    legacyCommitVoucherPending: false
  };
}

/**
 * Format canonical Sheet Column X (`NHÓM HIỂN THỊ CTV`) from a supplier document's fund groups.
 */
export function formatCommitTabColX(supplierDoc = {}) {
  const s = supplierDoc && typeof supplierDoc === 'object' ? supplierDoc : {};
  const parts = [];
  const fg = Array.isArray(s.fundGroups) ? s.fundGroups : [];
  if (s.hasCommit === true || fg.includes('commit')) parts.push('COMMIT');
  if (s.hasVoucher === true || fg.includes('voucher')) parts.push('VOUCHER');
  if (s.hasTopAccount === true || fg.includes('top_account')) parts.push('TOP ACCOUNT');
  if (parts.length > 0) return parts.join(' + ');
  if (s.legacyCommitVoucherPending === true) return 'CHỜ XÁC NHẬN NHÓM';
  return '';
}

function parseSheetCheckboxBool(val) {
  if (val === true) return true;
  if (val === false || val === null || val === undefined) return false;
  const s = foldVi(String(val).trim());
  return s === 'true' || s === '1' || s === 'x' || s === 'yes' || s === 'co';
}

/**
 * Parse rows from `COMMIT - VOUCHER - TOP ACCOUNT` (A5:X..., header row 5, data from row 6).
 * Reads F (SĐT / LIÊN HỆ KS), H (PHÂN CÔNG — strictly NEVER reads N PHỤ TRÁCH NGUỒN),
 * V (MÃ NCC WEB), W (HIỆN TRÊN CTV), X (NHÓM HIỂN THỊ CTV).
 */
export function parseCommitVoucherSheetRowsVwx(values = [], { startRowNumber = 5 } = {}) {
  const rows = Array.isArray(values) ? values : [];
  if (!rows.length) return { checkedRows: [], uncheckedRows: [], allRows: [], headerRowNumber: startRowNumber };

  let hdrIdx = 0;
  let colF = 5;
  let colH = 7;
  let colV = 21;
  let colW = 22;
  let colX = 23;
  for (let i = 0; i < Math.min(rows.length, 6); i += 1) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    const folded = r.map((c) => foldVi(String(c || '')));
    const vIdx = folded.findIndex((c) => c === 'ma ncc web' || c.includes('ma ncc web'));
    const wIdx = folded.findIndex((c) => c.includes('hien tren ctv') || c.includes('hien thi ctv'));
    const xIdx = folded.findIndex((c) => c.includes('nhom hien thi ctv') || c.includes('nhom commit'));
    if (vIdx >= 0 || wIdx >= 0 || xIdx >= 0) {
      hdrIdx = i;
      if (vIdx >= 0) colV = vIdx;
      if (wIdx >= 0) colW = wIdx;
      if (xIdx >= 0) colX = xIdx;
      const fIdx = folded.findIndex((c) => c.includes('sdt') || c.includes('dien thoai') || c.includes('lien he ks'));
      if (fIdx >= 0) colF = fIdx;
      // Strictly locate Col H (PHÂN CÔNG / content owner) and NEVER Col N (PHỤ TRÁCH NGUỒN)!
      const hIdx = folded.findIndex((c) => (c === 'phan cong' || c.includes('phan cong')) && !c.includes('phu trach nguon'));
      if (hIdx >= 0 && hIdx !== 13) colH = hIdx;
      break;
    }
  }

  const checkedRows = [];
  const uncheckedRows = [];
  const allRows = [];
  const seenCodes = new Set();

  for (let i = hdrIdx + 1; i < rows.length; i += 1) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    const supplierCode = cleanOpsDocId(String(r[colV] || '').trim().toUpperCase(), 40).toUpperCase();
    if (!supplierCode || seenCodes.has(supplierCode)) continue;
    seenCodes.add(supplierCode);
    const rowNumber = startRowNumber + i;
    const showOnCtv = parseSheetCheckboxBool(r[colW]);
    const rawGroupX = sanitizeOpsText(r[colX] || '', 120);
    const rawPhoneF = sanitizeSupplierPhoneRawText(r[colF] ?? '');
    const rawContentOwnerH = sanitizeOpsText(r[colH] || '', 120);
    const parsed = parseCommitTabColX(rawGroupX);
    const item = {
      rowNumber,
      supplierCode,
      sheetHotelName: sanitizeOpsText(r[2] || '', 160),
      rawPhoneF,
      rawContentOwnerH,
      showOnCtv,
      rawGroupX,
      ...parsed
    };
    allRows.push(item);
    if (showOnCtv) {
      checkedRows.push(item);
    } else {
      uncheckedRows.push(item);
    }
  }

  return {
    headerRowNumber: startRowNumber + hdrIdx,
    colF,
    colH,
    colV,
    colW,
    colX,
    checkedRows,
    uncheckedRows,
    allRows
  };
}

/**
 * Web -> Sheet writeback of columns W (HIỆN TRÊN CTV) & X (NHÓM HIỂN THỊ CTV)
 * on tab `COMMIT - VOUCHER - TOP ACCOUNT` (gid=1901000002) matching Column V === supplierCode.
 * - Strictly blocks non-hotel service suppliers from this hotel Commit tab.
 * - Existing matched row: updates ONLY W<row>:X<row> (NEVER touches Col A, H, N, prices, funds, or notes!).
 * - New row (only when classified Commit/Voucher/Top Account): scans A5:X400 for true last non-empty row,
 *   writes ONLY A/B/C and V/W/X (NEVER touches H, N, prices, funds, or notes!).
 * - Supports `dryRun: true` (0 HTTP writes to Sheets).
 */
export async function writeSupplierCommitGroupsToSheetWX({
  env,
  saToken,
  supplierDoc,
  dryRun = false,
  fetcher = fetch
} = {}) {
  const supplierCode = cleanOpsDocId(supplierDoc?.supplierCode || '', 40).toUpperCase();
  if (!supplierCode) return { ok: false, skipped: true, reason: 'NO_SUPPLIER_CODE', writeCallsCount: 0 };

  const hotelElig = classifyKsToanQuocHotelEligibility(supplierDoc);
  if (!hotelElig.eligible) {
    return {
      ok: true,
      skipped: true,
      dryRun: dryRun === true,
      reason: `NON_HOTEL_BLOCKED_FROM_COMMIT_TAB:${hotelElig.reason}`,
      supplierCode,
      writeCallsCount: 0
    };
  }

  const sheetId = resolveSupplierMasterSheetId(env, SERVICE_SUPPLIER_MASTER_SHEET_ID);
  if (!sheetId) return { ok: false, skipped: true, reason: 'NO_SHEET_ID', writeCallsCount: 0 };
  if (await isForbiddenTargetSheetId(sheetId)) {
    throw Object.assign(new Error('Không được phép đồng bộ sang File Chuẩn BÁO GIÁ TOÀN QUỐC.'), {
      status: 403,
      code: 'FORBIDDEN_PRICE_SHEET'
    });
  }
  assertNotForbiddenTemplateSheet(sheetId, env);

  const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: dryRun === true });
  let tabTitle = COMMIT_VOUCHER_TOP_ACC_TAB_TITLE;
  try {
    const metaRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets.properties(sheetId,title)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (metaRes?.ok) {
      const meta = await metaRes.json().catch(() => null);
      const found = resolveTabTitleByGid(meta, COMMIT_VOUCHER_TOP_ACC_GID, COMMIT_VOUCHER_TOP_ACC_TAB_TITLE);
      if (found) tabTitle = found;
    }
  } catch {
    // Use canonical title fallback
  }

  const safeTab = tabTitle.replace(/'/g, "''");
  const readRange = `'${safeTab}'!A5:X400`;
  const readRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(readRange)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!readRes || !readRes.ok) {
    return { ok: false, error: 'COMMIT_SHEET_READ_FAILED', upstreamStatus: readRes?.status || 502, writeCallsCount: 0 };
  }
  const readJson = await readRes.json().catch(() => null);
  const vals = Array.isArray(readJson?.values) ? readJson.values : [];

  let matchedRowNumber = 0;
  let lastNonEmptyRowNumber = 5;
  for (let i = 1; i < vals.length; i += 1) {
    const r = Array.isArray(vals[i]) ? vals[i] : [];
    const hasAnyContent = r.some((cell) => String(cell ?? '').trim() !== '');
    if (hasAnyContent) lastNonEmptyRowNumber = 5 + i;
    // Support both A5:X400 (col V at index 21) and legacy mock V5:X400 (col V at index 0 when row length <= 3)
    const rawV = r.length > 21 ? r[21] : (r.length <= 3 ? r[0] : '');
    const rowCode = cleanOpsDocId(String(rawV || '').trim().toUpperCase(), 40).toUpperCase();
    if (rowCode === supplierCode) {
      matchedRowNumber = 5 + i;
    }
  }

  const formattedX = formatCommitTabColX(supplierDoc);
  const showOnCtv = Boolean(
    supplierDoc?.hasCommit === true
    || supplierDoc?.hasVoucher === true
    || supplierDoc?.hasTopAccount === true
    || supplierDoc?.legacyCommitVoucherPending === true
    || formattedX
  );

  if (matchedRowNumber > 0) {
    const targetRange = `'${safeTab}'!W${matchedRowNumber}:X${matchedRowNumber}`;
    const plannedBatches = [{ range: targetRange, values: [[showOnCtv, formattedX]] }];
    if (dryRun === true) {
      return {
        ok: true,
        dryRun: true,
        pushed: false,
        writeCallsCount: 0,
        action: 'updated_wx',
        rowNumber: matchedRowNumber,
        supplierCode,
        wValue: showOnCtv,
        xValue: formattedX,
        plannedBatches
      };
    }
    const wbRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          valueInputOption: 'USER_ENTERED',
          data: plannedBatches
        })
      }
    );
    if (!wbRes || !wbRes.ok) {
      return { ok: false, error: 'COMMIT_SHEET_WRITE_FAILED', upstreamStatus: wbRes?.status || 502, writeCallsCount: 1 };
    }
    return { ok: true, dryRun: false, pushed: true, writeCallsCount: 1, action: 'updated_wx', rowNumber: matchedRowNumber, supplierCode, wValue: showOnCtv, xValue: formattedX };
  }

  // Supplier not yet listed in tab: only add A/B/C + V/W/X when newly classified Commit/Voucher/Top Account
  if (!showOnCtv) {
    return { ok: true, dryRun: dryRun === true, pushed: false, writeCallsCount: 0, action: 'noop_not_in_tab', supplierCode, wValue: false, xValue: '' };
  }

  const nextRow = lastNonEmptyRowNumber + 1;
  const plannedBatches = [
    { range: `'${safeTab}'!A${nextRow}:C${nextRow}`, values: [[formattedX || 'COMMIT', sanitizeOpsText(supplierDoc?.region || '', 80), sanitizeOpsText(supplierDoc?.name || supplierCode, 160)]] },
    { range: `'${safeTab}'!V${nextRow}:X${nextRow}`, values: [[supplierCode, true, formattedX]] }
  ];
  if (dryRun === true) {
    return {
      ok: true,
      dryRun: true,
      pushed: false,
      writeCallsCount: 0,
      action: 'appended_vwx',
      rowNumber: nextRow,
      supplierCode,
      wValue: true,
      xValue: formattedX,
      plannedBatches
    };
  }
  const wbRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: plannedBatches
      })
    }
  );
  if (!wbRes || !wbRes.ok) {
    return { ok: false, error: 'COMMIT_SHEET_APPEND_FAILED', upstreamStatus: wbRes?.status || 502, writeCallsCount: 1 };
  }
  return { ok: true, dryRun: false, pushed: true, writeCallsCount: 1, action: 'appended_vwx', rowNumber: nextRow, supplierCode, wValue: true, xValue: formattedX };
}

const SERVICE_TYPE_SHEET_LABELS_VI = Object.freeze({
  hotel: 'Khách sạn',
  ticket: 'Vé tham quan',
  ticket_series: 'Vé tham quan',
  flight: 'Vé máy bay',
  car: 'Hãng xe',
  restaurant: 'Nhà hàng',
  landtour: 'Tour / Landtour',
  tour: 'Tour / Landtour',
  cruise: 'Du thuyền',
  payment_partner: 'Đối tác thanh toán',
  other: 'Dịch vụ khác'
});

const KS_TOAN_QUOC_TAB_SPEC = Object.freeze({
  spreadsheetId: SERVICE_SUPPLIER_MASTER_SHEET_ID,
  title: 'KS TOÀN QUỐC',
  gid: 1901000001,
  headerRow: 5,
  dataStartRow: 6,
  readRangeA1: 'A5:T1000',
  colCount: 20,
  colIndex: Object.freeze({
    A: 0,
    B: 1,
    C: 2,
    D: 3,
    E: 4,
    F: 5,
    G: 6,
    S: 18,
    T: 19
  })
});

/**
 * M35.02 Phase-1 Lookup: find uncoded rows (both Col S & Col T blank) in `KS TOÀN QUỐC`
 * matching a hotel's name & region so Product can confirm attaching S/T instead of appending duplicates.
 */
export function findUncodedKsToanQuocCandidates(ksValues = [], { name = '', region = '' } = {}) {
  const rows = Array.isArray(ksValues) ? ksValues : [];
  const targetNameNorm = normalizeCatalogMatchName(name || '');
  const targetNameFold = foldVi(name || '');
  const targetRegionFold = foldVi(region || '');
  const candidates = [];

  for (let i = 1; i < rows.length; i += 1) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    const rowNumber = KS_TOAN_QUOC_TAB_SPEC.headerRow + i;
    const colS = cleanOpsDocId(String(r[KS_TOAN_QUOC_TAB_SPEC.colIndex.S] || '').trim().toUpperCase(), 40).toUpperCase();
    const colT = cleanOpsDocId(String(r[KS_TOAN_QUOC_TAB_SPEC.colIndex.T] || '').trim(), 96);
    if (colS || colT) continue;
    const rowName = sanitizeOpsText(r[KS_TOAN_QUOC_TAB_SPEC.colIndex.D] || '', 160);
    if (!rowName) continue;
    const rowRegion = sanitizeOpsText(r[KS_TOAN_QUOC_TAB_SPEC.colIndex.B] || '', 80);
    const rowPhone = sanitizeSupplierPhoneRawText(r[KS_TOAN_QUOC_TAB_SPEC.colIndex.G] ?? '');
    const rowProductLink = sanitizeOpsText(r[15] || '', 300);
    const rowNameNorm = normalizeCatalogMatchName(rowName);
    const rowNameFold = foldVi(rowName);
    const rowRegionFold = foldVi(rowRegion);

    const exactName = Boolean(targetNameNorm && rowNameNorm && targetNameNorm === rowNameNorm);
    const partialName = Boolean(
      !exactName && targetNameFold && targetNameFold.length >= 3
      && (rowNameFold.includes(targetNameFold) || targetNameFold.includes(rowNameFold))
    );
    const exactRegion = Boolean(targetRegionFold && rowRegionFold && targetRegionFold === rowRegionFold);
    if (!targetNameFold && !targetRegionFold) {
      candidates.push({
        rowNumber,
        region: rowRegion,
        hotelName: rowName,
        phoneRawText: rowPhone,
        hasProductLink: Boolean(rowProductLink),
        exactNameAndRegion: false,
        score: 1
      });
    } else if (exactName || partialName) {
      candidates.push({
        rowNumber,
        region: rowRegion,
        hotelName: rowName,
        phoneRawText: rowPhone,
        hasProductLink: Boolean(rowProductLink),
        exactNameAndRegion: Boolean(exactName && exactRegion),
        score: (exactName ? 10 : 4) + (exactRegion ? 5 : 0)
      });
    }
  }

  candidates.sort((a, b) => (b.score - a.score) || (a.rowNumber - b.rowNumber));
  return candidates;
}

const KS_TOAN_QUOC_NON_HOTEL_CODE_RE = /^(?:VMB|VE|XE|NH|TOUR|DT|TT|MB|LT|KHAC|DV|AG|KK)[-_]?\d/i;
const KS_TOAN_QUOC_HOTEL_CODE_RE = /^(?:KS|V|NCC)[-_]?\d/i;

function formatOptionalStarRatingInput(raw) {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0 || raw > 6) return '';
    return `${raw}*`;
  }
  const clean = sanitizeOpsText(String(raw), 24);
  return clean;
}

function extractRealSupplierMien(supplierDoc = {}) {
  const raw = supplierDoc?.mien ?? supplierDoc?.macroRegion ?? supplierDoc?.regionGroup ?? '';
  return sanitizeOpsText(raw, 60);
}

function extractRealSupplierStarRating(supplierDoc = {}) {
  const raw = supplierDoc?.starRating ?? supplierDoc?.stars ?? supplierDoc?.hotelStars ?? supplierDoc?.hangSao;
  return formatOptionalStarRatingInput(raw);
}

/**
 * Strict hotel scope guard for `KS TOÀN QUỐC` (gid=1901000001):
 * - ONLY `serviceType === 'hotel'` (or valid hotel code when serviceType is omitted)
 * - HARD-BLOCKS all 7 service supplier prefixes (VMB*, VE*, XE*, NH*, TOUR*, DT*, TT*)
 *   and any `serviceType !== 'hotel'`, Pilot records, aliases, or inactive records.
 */
function classifyKsToanQuocHotelEligibility(supplierDoc = {}) {
  if (!supplierDoc || typeof supplierDoc !== 'object') {
    return { eligible: false, reason: 'INVALID_SUPPLIER_DOC' };
  }
  const supplierCode = cleanOpsDocId(supplierDoc.supplierCode || supplierDoc.id || '', 40).toUpperCase();
  if (!supplierCode) {
    return { eligible: false, reason: 'NO_SUPPLIER_CODE' };
  }
  if (supplierDoc.isAliasRedirect === true) {
    return { eligible: false, reason: 'ALIAS_REDIRECT' };
  }
  if (supplierDoc.active === false) {
    return { eligible: false, reason: 'INACTIVE_SUPPLIER' };
  }
  if (isPilotSupplierRecord(supplierDoc)) {
    return { eligible: false, reason: 'PILOT_EXCLUDED' };
  }
  const rawServiceType = String(supplierDoc.serviceType || '').trim().toLowerCase();
  if (rawServiceType && rawServiceType !== 'hotel') {
    return { eligible: false, reason: 'NON_HOTEL_SERVICE_TYPE' };
  }
  if (KS_TOAN_QUOC_NON_HOTEL_CODE_RE.test(supplierCode)) {
    return { eligible: false, reason: 'NON_HOTEL_SUPPLIER_CODE_PREFIX' };
  }
  if (isTicketServiceSupplierRecord(supplierDoc) || isPaymentServiceOnlySupplier(supplierDoc)) {
    return { eligible: false, reason: 'SERVICE_SUPPLIER_EXCLUDED' };
  }
  if (!rawServiceType && !KS_TOAN_QUOC_HOTEL_CODE_RE.test(supplierCode)) {
    return { eligible: false, reason: 'NON_HOTEL_SERVICE_TYPE' };
  }
  return { eligible: true, reason: 'OK' };
}

/**
 * Pure deterministic M11 planner for tab `KS TOÀN QUỐC` (gid=1901000001, A5:T1000).
 * Sole match key: immutable `ID WEB` in Column T (index 19, `facilityId`).
 * - Fail-Closed header check on Row 5: S = `MÃ NCC WEB` & T = `ID WEB`.
 * - Skips every row where BOTH S and T are blank (100% preserves 25 hidden/alias backup rows & blank row R209).
 * - Case 1 (exactly 1 row matches T):
 *     - If S conflicts with another row (T !== facilityId): STOP & queue CONFLICT_S_ASSIGNED_TO_OTHER_T.
 *     - If S === supplierCode: NOOP (0 HTTP writes).
 *     - If S !== supplierCode: update ONLY single cell `S<row>`, NEVER touching A..R or T.
 * - Case 2 (0 rows match T):
 *     - If S already exists on any other row: STOP & queue CONFLICT_S_ALREADY_EXISTS (never merge by name/Tourkit/alias).
 *     - Otherwise append 1 new row after last row with real content in A..T:
 *       required B (region), D (name), S (supplierCode), T (facilityId);
 *       optional ONLY when real Web data exists (else ""): A (mien), C (starRating), F (bookingEmail);
 *       E and G..R stay empty "".
 * - Case 3 (>= 2 rows match T, missing facilityId, or S conflict):
 *     - STOP immediately (0 overwrites), emit SUPPLIER_KS_TOAN_QUOC_CONFLICT for Founder queue.
 */
export function planKsToanQuocSync({
  suppliers = [],
  ksValues = [],
  tabTitle = KS_TOAN_QUOC_TAB_SPEC.title,
  syncProfileColumns = false,
  allowTwoPhaseAttach = false
} = {}) {
  const safeTabTitle = String(tabTitle || KS_TOAN_QUOC_TAB_SPEC.title).trim() || KS_TOAN_QUOC_TAB_SPEC.title;
  const escapedTab = safeTabTitle.replace(/'/g, "''");
  const rows = Array.isArray(ksValues) ? ksValues : [];
  const headerRow = Array.isArray(rows[0]) ? rows[0] : [];
  const rawHeaderS = sanitizeOpsText(headerRow[KS_TOAN_QUOC_TAB_SPEC.colIndex.S] || '', 80);
  const rawHeaderT = sanitizeOpsText(headerRow[KS_TOAN_QUOC_TAB_SPEC.colIndex.T] || '', 80);
  const foldS = foldVi(rawHeaderS);
  const foldT = foldVi(rawHeaderT);
  const headerValid = Boolean(
    (foldS === 'ma ncc web' || (foldS.includes('ma ncc') && foldS.includes('web')))
    && (foldT === 'id web' || (foldT.includes('id') && foldT.includes('web')))
  );

  if (!headerValid) {
    return {
      ok: false,
      error: 'KS_TOAN_QUOC_HEADER_MISMATCH',
      headerValid: false,
      headerRowNumber: KS_TOAN_QUOC_TAB_SPEC.headerRow,
      detectedHeaderS: rawHeaderS,
      detectedHeaderT: rawHeaderT,
      tabTitle: safeTabTitle,
      gid: KS_TOAN_QUOC_TAB_SPEC.gid,
      plannedUpdates: [],
      plannedAttachments: [],
      plannedAppends: [],
      skippedNoops: [],
      conflicts: [],
      preservedBlankRows: [],
      excludedNonHotels: [],
      batchUpdates: [],
      lastNonEmptyRowBefore: KS_TOAN_QUOC_TAB_SPEC.headerRow,
      lastNonEmptyRowAfter: KS_TOAN_QUOC_TAB_SPEC.headerRow,
      summary: {
        totalInputSuppliers: Array.isArray(suppliers) ? suppliers.length : 0,
        eligibleHotelCount: 0,
        plannedUpdateCount: 0,
        plannedAttachmentCount: 0,
        plannedAppendCount: 0,
        skippedNoopCount: 0,
        conflictCount: 0,
        preservedBlankRowCount: 0,
        preservedEmptyRowCount: 0,
        preservedBlankStCount: 0,
        excludedNonHotelCount: 0
      }
    };
  }

  const rowsByT = new Map();
  const rowsByS = new Map();
  const allRowsByRowNumber = new Map();
  const uncodedRowsList = [];
  const preservedBlankRows = [];
  let preservedEmptyRowCount = 0;
  let preservedBlankStCount = 0;
  let lastNonEmptyRowNumber = KS_TOAN_QUOC_TAB_SPEC.headerRow;

  const pushMapEntry = (map, key, entry) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(entry);
  };

  for (let i = 1; i < rows.length; i += 1) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    const rowNumber = KS_TOAN_QUOC_TAB_SPEC.headerRow + i;
    const hasAnyContent = r.some((cell) => String(cell ?? '').trim() !== '');
    if (hasAnyContent) {
      lastNonEmptyRowNumber = rowNumber;
    }

    const colB = sanitizeOpsText(r[KS_TOAN_QUOC_TAB_SPEC.colIndex.B] || '', 80);
    const colD = sanitizeOpsText(r[KS_TOAN_QUOC_TAB_SPEC.colIndex.D] || '', 160);
    const colG = sanitizeSupplierPhoneRawText(r[KS_TOAN_QUOC_TAB_SPEC.colIndex.G] ?? '');
    const colS = cleanOpsDocId(String(r[KS_TOAN_QUOC_TAB_SPEC.colIndex.S] || '').trim().toUpperCase(), 40).toUpperCase();
    const colT = cleanOpsDocId(String(r[KS_TOAN_QUOC_TAB_SPEC.colIndex.T] || '').trim(), 96);
    const hotelName = colD;

    const rowEntry = { rowNumber, colB, colD, colG, colS, colT, hotelName, hasAnyContent };
    allRowsByRowNumber.set(rowNumber, rowEntry);

    // Strictly skip every row where BOTH S and T are blank (preserves 25 hidden/alias rows & blank row R209)
    // while indexing uncoded content rows for opt-in 2-phase attachment (M35.02).
    if (!colS && !colT) {
      if (!hasAnyContent) {
        preservedEmptyRowCount += 1;
        preservedBlankRows.push({ rowNumber, kind: 'blank_row' });
      } else {
        preservedBlankStCount += 1;
        preservedBlankRows.push({ rowNumber, kind: 'blank_st_preserved_row', hotelName });
        if (hotelName) uncodedRowsList.push(rowEntry);
      }
      continue;
    }

    if (colT) pushMapEntry(rowsByT, colT, rowEntry);
    if (colS) pushMapEntry(rowsByS, colS, rowEntry);
  }

  const lastNonEmptyRowBefore = lastNonEmptyRowNumber;
  const plannedUpdates = [];
  const plannedAttachments = [];
  const plannedAppends = [];
  const skippedNoops = [];
  const conflicts = [];
  const excludedNonHotels = [];
  const batchUpdates = [];
  const batchAssignedT = new Map();
  const batchAssignedS = new Map();
  const claimedUncodedRows = new Set();
  let eligibleHotelCount = 0;

  const inputList = Array.isArray(suppliers) ? suppliers : [];
  for (const sup of inputList) {
    const elig = classifyKsToanQuocHotelEligibility(sup);
    if (!elig.eligible) {
      excludedNonHotels.push({
        supplierCode: cleanOpsDocId(sup?.supplierCode || sup?.id || '', 40).toUpperCase(),
        facilityId: cleanOpsDocId(sup?.facilityId || sup?.catalogHotelId || sup?.supplierId || '', 96),
        serviceType: String(sup?.serviceType || '').trim().toLowerCase(),
        name: sanitizeOpsText(sup?.name || sup?.supplierName || '', 160),
        reason: elig.reason
      });
      continue;
    }

    eligibleHotelCount += 1;
    const supplierCode = cleanOpsDocId(sup.supplierCode || sup.id || '', 40).toUpperCase();
    const facilityId = cleanOpsDocId(sup.facilityId || sup.catalogHotelId || sup.supplierId || '', 96);
    const hotelName = sanitizeOpsText(sup.name || sup.supplierName || supplierCode, 160);
    const hotelRegion = sanitizeOpsText(sup.region || sup.area || '', 80);
    const hotelPhone = sanitizeSupplierPhoneRawText(sup.phoneRawText ?? sup.phone ?? '');

    // Case 3a: Missing immutable ID WEB (facilityId) -> Fail-Closed STOP & queue for Founder
    if (!facilityId) {
      conflicts.push({
        type: 'SUPPLIER_KS_TOAN_QUOC_CONFLICT',
        status: 'MISSING_FACILITY_ID',
        reason: 'MISSING_FACILITY_ID',
        supplierCode,
        facilityId: '',
        hotelName,
        rowNumbers: [],
        message: `Khách sạn ${supplierCode} (${hotelName}) thiếu ID WEB (facilityId) — dừng ghi tab KS TOÀN QUỐC, chờ Founder kiểm tra.`
      });
      continue;
    }

    // Intra-batch deduplication / conflict protection
    if (batchAssignedT.has(facilityId)) {
      const prevCode = batchAssignedT.get(facilityId);
      if (prevCode === supplierCode) {
        const curMatches = rowsByT.get(facilityId) || [];
        skippedNoops.push({
          supplierCode,
          facilityId,
          rowNumber: curMatches[0]?.rowNumber || 0,
          reason: 'ALREADY_IN_SYNC'
        });
      } else {
        conflicts.push({
          type: 'SUPPLIER_KS_TOAN_QUOC_CONFLICT',
          status: 'DUPLICATE_T_IN_BATCH',
          reason: 'DUPLICATE_T_IN_BATCH',
          supplierCode,
          facilityId,
          hotelName,
          rowNumbers: (rowsByT.get(facilityId) || []).map((m) => m.rowNumber),
          existingCodes: [prevCode],
          message: `ID WEB ${facilityId} xuất hiện với 2 mã NCC khác nhau trong cùng đợt đồng bộ (${prevCode} và ${supplierCode}) — dừng ghi.`
        });
      }
      continue;
    }

    const matchesByT = rowsByT.get(facilityId) || [];

    // Case 3b: Duplicate >= 2 rows sharing the same ID WEB (T) -> STOP & queue for Founder
    if (matchesByT.length >= 2) {
      conflicts.push({
        type: 'SUPPLIER_KS_TOAN_QUOC_CONFLICT',
        status: 'DUPLICATE_T_IN_SHEET',
        reason: 'DUPLICATE_T_IN_SHEET',
        supplierCode,
        facilityId,
        hotelName,
        rowNumbers: matchesByT.map((m) => m.rowNumber),
        existingCodes: matchesByT.map((m) => m.colS),
        message: `ID WEB ${facilityId} bị trùng ${matchesByT.length} dòng trên tab KS TOÀN QUỐC (hàng ${matchesByT.map((m) => m.rowNumber).join(', ')}) — dừng ghi, chờ Founder xử lý.`
      });
      continue;
    }

    // Case 1: Exactly 1 row matches T === facilityId
    if (matchesByT.length === 1) {
      const target = matchesByT[0];
      const sMatches = rowsByS.get(supplierCode) || [];
      const otherRowsWithSameS = sMatches.filter((m) => m.rowNumber !== target.rowNumber);
      const batchOtherT = batchAssignedS.has(supplierCode) && batchAssignedS.get(supplierCode) !== facilityId;

      if (otherRowsWithSameS.length > 0 || batchOtherT) {
        conflicts.push({
          type: 'SUPPLIER_KS_TOAN_QUOC_CONFLICT',
          status: 'CONFLICT_S_ASSIGNED_TO_OTHER_T',
          reason: 'CONFLICT_S_ASSIGNED_TO_OTHER_T',
          supplierCode,
          facilityId,
          hotelName,
          targetRowNumber: target.rowNumber,
          conflictingRows: otherRowsWithSameS.map((m) => ({
            rowNumber: m.rowNumber,
            colS: m.colS,
            colT: m.colT,
            hotelName: m.hotelName
          })),
          rowNumbers: [target.rowNumber, ...otherRowsWithSameS.map((m) => m.rowNumber)],
          message: `Mã NCC ${supplierCode} đang thuộc dòng khác trên KS TOÀN QUỐC (hàng ${otherRowsWithSameS.map((m) => m.rowNumber).join(', ') || 'cùng đợt'}) — dừng ghi ô S${target.rowNumber}, chờ Founder xử lý.`
        });
        continue;
      }

      const cellOps = [];
      const previousCode = target.colS;
      if (target.colS !== supplierCode) {
        cellOps.push({
          action: 'update_col_s',
          rowNumber: target.rowNumber,
          range: `'${escapedTab}'!S${target.rowNumber}`,
          column: 'S',
          previousCode,
          supplierCode,
          facilityId,
          hotelName,
          values: [[supplierCode]]
        });
      }

      // M35.02: When explicitly updating profile fields on Web (syncProfileColumns),
      // update ONLY changed B (region), D (name), G (confirmed non-empty phone) — NEVER touch P, H, N or other Product columns!
      if (syncProfileColumns) {
        const allowRegion = syncProfileColumns === true || syncProfileColumns.region === true;
        const allowName = syncProfileColumns === true || syncProfileColumns.name === true;
        const allowPhone = syncProfileColumns === true || syncProfileColumns.phone === true;
        if (allowRegion && hotelRegion && hotelRegion !== target.colB) {
          cellOps.push({
            action: 'update_col_b',
            rowNumber: target.rowNumber,
            range: `'${escapedTab}'!B${target.rowNumber}`,
            column: 'B',
            supplierCode,
            facilityId,
            hotelName,
            values: [[hotelRegion]]
          });
          target.colB = hotelRegion;
        }
        if (allowName && hotelName && hotelName !== target.colD) {
          cellOps.push({
            action: 'update_col_d',
            rowNumber: target.rowNumber,
            range: `'${escapedTab}'!D${target.rowNumber}`,
            column: 'D',
            supplierCode,
            facilityId,
            hotelName,
            values: [[hotelName]]
          });
          target.colD = hotelName;
          target.hotelName = hotelName;
        }
        if (allowPhone && hotelPhone && hotelPhone !== target.colG) {
          cellOps.push({
            action: 'update_col_g',
            rowNumber: target.rowNumber,
            range: `'${escapedTab}'!G${target.rowNumber}`,
            column: 'G',
            supplierCode,
            facilityId,
            hotelName,
            values: [[hotelPhone]]
          });
          target.colG = hotelPhone;
        }
      }

      if (cellOps.length === 0) {
        skippedNoops.push({
          supplierCode,
          facilityId,
          rowNumber: target.rowNumber,
          reason: 'ALREADY_IN_SYNC'
        });
        batchAssignedT.set(facilityId, supplierCode);
        batchAssignedS.set(supplierCode, facilityId);
        continue;
      }

      for (const op of cellOps) {
        plannedUpdates.push(op);
        batchUpdates.push({ range: op.range, values: op.values });
      }

      // Update in-memory index so subsequent records in the same batch see the new S
      if (target.colS !== supplierCode) {
        if (previousCode && rowsByS.has(previousCode)) {
          rowsByS.set(
            previousCode,
            rowsByS.get(previousCode).filter((m) => m.rowNumber !== target.rowNumber)
          );
        }
        target.colS = supplierCode;
        pushMapEntry(rowsByS, supplierCode, target);
      }
      batchAssignedT.set(facilityId, supplierCode);
      batchAssignedS.set(supplierCode, facilityId);
      continue;
    }

    // Case 2: 0 rows match T === facilityId -> check S conflict first, never match by name/Tourkit/alias unless 2-phase uncoded attach is explicitly enabled
    const sMatches = rowsByS.get(supplierCode) || [];
    const batchOtherT = batchAssignedS.has(supplierCode) && batchAssignedS.get(supplierCode) !== facilityId;
    if (sMatches.length > 0 || batchOtherT) {
      conflicts.push({
        type: 'SUPPLIER_KS_TOAN_QUOC_CONFLICT',
        status: 'CONFLICT_S_ALREADY_EXISTS',
        reason: 'CONFLICT_S_ALREADY_EXISTS',
        supplierCode,
        facilityId,
        hotelName,
        conflictingRows: sMatches.map((m) => ({
          rowNumber: m.rowNumber,
          colS: m.colS,
          colT: m.colT,
          hotelName: m.hotelName
        })),
        rowNumbers: sMatches.map((m) => m.rowNumber),
        message: `Mã NCC ${supplierCode} đã tồn tại ở hàng ${sMatches.map((m) => m.rowNumber).join(', ') || 'cùng đợt'} với ID WEB khác/trống — dừng append ID WEB ${facilityId}, không tự ghép tên/Tourkit/alias.`
      });
      continue;
    }

    // M35.02 Two-Phase Attach into existing uncoded Sheet row (both S & T blank):
    // Prevents creating duplicate rows for the 25 hotels already present on KS TOÀN QUỐC without S/T.
    const reqAttachRow = Math.floor(Number(sup.attachKsSheetRowNumber) || 0);
    let targetUncodedRow = null;
    if (reqAttachRow >= KS_TOAN_QUOC_TAB_SPEC.dataStartRow) {
      const cand = allRowsByRowNumber.get(reqAttachRow);
      if (!cand || cand.colS || cand.colT || claimedUncodedRows.has(reqAttachRow)) {
        conflicts.push({
          type: 'SUPPLIER_KS_TOAN_QUOC_CONFLICT',
          status: 'CONFLICT_ATTACH_ROW_OCCUPIED',
          reason: 'CONFLICT_ATTACH_ROW_OCCUPIED',
          supplierCode,
          facilityId,
          hotelName,
          rowNumbers: [reqAttachRow],
          message: `Hàng ${reqAttachRow} trên KS TOÀN QUỐC không tồn tại hoặc đã có Mã S/ID T — dừng ghép 2-phase.`
        });
        continue;
      }
      targetUncodedRow = cand;
    } else if (allowTwoPhaseAttach === true) {
      const normName = normalizeCatalogMatchName(hotelName);
      const foldReg = foldVi(hotelRegion);
      if (normName && foldReg) {
        const matchedUncoded = uncodedRowsList.filter((u) => (
          !claimedUncodedRows.has(u.rowNumber)
          && !u.colS
          && !u.colT
          && normalizeCatalogMatchName(u.colD) === normName
          && foldVi(u.colB) === foldReg
        ));
        if (matchedUncoded.length === 1) {
          targetUncodedRow = matchedUncoded[0];
        } else if (matchedUncoded.length >= 2) {
          conflicts.push({
            type: 'SUPPLIER_KS_TOAN_QUOC_CONFLICT',
            status: 'AMBIGUOUS_UNCODED_SHEET_MATCH',
            reason: 'AMBIGUOUS_UNCODED_SHEET_MATCH',
            supplierCode,
            facilityId,
            hotelName,
            rowNumbers: matchedUncoded.map((u) => u.rowNumber),
            message: `Có ${matchedUncoded.length} dòng chưa gắn mã trên KS TOÀN QUỐC trùng tên & khu vực (${hotelName} / ${hotelRegion}) — cần chọn chính xác số dòng để ghép.`
          });
          continue;
        }
      }
    }

    if (targetUncodedRow) {
      claimedUncodedRows.add(targetUncodedRow.rowNumber);
      const stRange = `'${escapedTab}'!S${targetUncodedRow.rowNumber}:T${targetUncodedRow.rowNumber}`;
      batchUpdates.push({ range: stRange, values: [[supplierCode, facilityId]] });
      const attItem = {
        action: 'attach_uncoded_row',
        rowNumber: targetUncodedRow.rowNumber,
        range: stRange,
        supplierCode,
        facilityId,
        hotelName: targetUncodedRow.colD || hotelName,
        region: targetUncodedRow.colB || hotelRegion,
        filledPhoneG: false
      };
      // Only fill Col G if currently empty on Sheet and Web has confirmed phone (NEVER overwrite Product cols A..R!)
      if (!targetUncodedRow.colG && hotelPhone) {
        const gRange = `'${escapedTab}'!G${targetUncodedRow.rowNumber}`;
        batchUpdates.push({ range: gRange, values: [[hotelPhone]] });
        targetUncodedRow.colG = hotelPhone;
        attItem.filledPhoneG = true;
      }
      plannedAttachments.push(attItem);
      plannedUpdates.push({
        action: 'attach_uncoded_row',
        rowNumber: targetUncodedRow.rowNumber,
        range: stRange,
        column: 'S:T',
        supplierCode,
        facilityId,
        hotelName: attItem.hotelName,
        values: [[supplierCode, facilityId]]
      });
      targetUncodedRow.colS = supplierCode;
      targetUncodedRow.colT = facilityId;
      pushMapEntry(rowsByT, facilityId, targetUncodedRow);
      pushMapEntry(rowsByS, supplierCode, targetUncodedRow);
      batchAssignedT.set(facilityId, supplierCode);
      batchAssignedS.set(supplierCode, facilityId);
      continue;
    }

    // Clean append after last row with real content in A..T
    const colA = extractRealSupplierMien(sup);
    const colB = hotelRegion;
    const colC = extractRealSupplierStarRating(sup);
    const colD = hotelName;
    const colF = normalizeEmail(sup.bookingEmail || '');
    const colG = hotelPhone;
    const rowValues = [
      colA, // A (0): Miền (chỉ khi có dữ liệu thật)
      colB, // B (1): Khu vực (bắt buộc)
      colC, // C (2): Hạng sao (chỉ khi có dữ liệu thật)
      colD, // D (3): Tên KS (bắt buộc)
      '',   // E (4): giữ trống
      colF, // F (5): Email đặt phòng (chỉ khi có dữ liệu thật)
      colG, // G (6): SĐT đã xác nhận trên Web (giữ nguyên chuỗi text; '' nếu chưa có)
      '', '', '', '', '', '', '', '', '', '', '', // H..R (7..17): giữ trống để Phòng SP quản lý
      supplierCode, // S (18): MÃ NCC WEB (bắt buộc)
      facilityId    // T (19): ID WEB (bắt buộc)
    ];

    lastNonEmptyRowNumber = Math.max(lastNonEmptyRowNumber + 1, KS_TOAN_QUOC_TAB_SPEC.dataStartRow);
    const appendRowNumber = lastNonEmptyRowNumber;
    const range = `'${escapedTab}'!A${appendRowNumber}:T${appendRowNumber}`;

    plannedAppends.push({
      action: 'append_row',
      rowNumber: appendRowNumber,
      range,
      supplierCode,
      facilityId,
      hotelName: colD,
      region: colB,
      optionalFilled: {
        A_mien: colA,
        C_starRating: colC,
        F_bookingEmail: colF,
        G_phoneRawText: colG
      },
      values: [rowValues]
    });
    batchUpdates.push({ range, values: [rowValues] });

    const appendedEntry = { rowNumber: appendRowNumber, colB, colD, colG, colS: supplierCode, colT: facilityId, hotelName: colD, hasAnyContent: true };
    pushMapEntry(rowsByT, facilityId, appendedEntry);
    pushMapEntry(rowsByS, supplierCode, appendedEntry);
    batchAssignedT.set(facilityId, supplierCode);
    batchAssignedS.set(supplierCode, facilityId);
  }

  return {
    ok: true,
    headerValid: true,
    headerRowNumber: KS_TOAN_QUOC_TAB_SPEC.headerRow,
    detectedHeaderS: rawHeaderS,
    detectedHeaderT: rawHeaderT,
    tabTitle: safeTabTitle,
    gid: KS_TOAN_QUOC_TAB_SPEC.gid,
    plannedUpdates,
    plannedAttachments,
    plannedAppends,
    skippedNoops,
    conflicts,
    preservedBlankRows,
    excludedNonHotels,
    batchUpdates,
    lastNonEmptyRowBefore,
    lastNonEmptyRowAfter: lastNonEmptyRowNumber,
    summary: {
      totalInputSuppliers: inputList.length,
      eligibleHotelCount,
      plannedUpdateCount: plannedUpdates.length,
      plannedAttachmentCount: plannedAttachments.length,
      plannedAppendCount: plannedAppends.length,
      skippedNoopCount: skippedNoops.length,
      conflictCount: conflicts.length,
      preservedBlankRowCount: preservedBlankRows.length,
      preservedEmptyRowCount,
      preservedBlankStCount,
      excludedNonHotelCount: excludedNonHotels.length
    }
  };
}

async function recordKsToanQuocConflictsForFounder({
  env,
  saToken,
  actor = null,
  sheetId = SERVICE_SUPPLIER_MASTER_SHEET_ID,
  tabTitle = KS_TOAN_QUOC_TAB_SPEC.title,
  conflicts = [],
  dryRun = false,
  fetcher = fetch
} = {}) {
  if (dryRun === true || !Array.isArray(conflicts) || conflicts.length === 0) return [];
  if (!saToken || !env?.FIREBASE_PROJECT_ID) return [];

  const nowIso = new Date().toISOString();
  const ticketIds = [];
  const auditActor = actor && typeof actor === 'object'
    ? actor
    : { email: 'system:ks_toan_quoc_sync', name: 'KS TOAN QUOC Sync' };

  await runFirestoreTransaction(env, saToken, async (tx) => {
    for (const c of conflicts) {
      const keyPart = cleanOpsDocId(
        `${c.status || 'CONFLICT'}__${c.facilityId || 'NO_T'}__${c.supplierCode || 'NO_S'}`,
        88
      );
      const ticketId = `KS_TQ_${keyPart}`;
      ticketIds.push(ticketId);
      tx.set(OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, ticketId, {
        id: ticketId,
        itemId: ticketId,
        type: 'SUPPLIER_KS_TOAN_QUOC_CONFLICT',
        status: 'OPEN',
        priority: 'HIGH',
        targetRole: 'founder',
        sheetId,
        tabTitle,
        gid: KS_TOAN_QUOC_TAB_SPEC.gid,
        conflictStatus: c.status || 'CONFLICT',
        reason: c.reason || c.status || 'CONFLICT',
        supplierCode: c.supplierCode || '',
        facilityId: c.facilityId || '',
        hotelName: c.hotelName || '',
        targetRowNumber: Number(c.targetRowNumber) || 0,
        rowNumbers: Array.isArray(c.rowNumbers) ? c.rowNumbers : [],
        conflictingRows: Array.isArray(c.conflictingRows) ? c.conflictingRows : [],
        existingCodes: Array.isArray(c.existingCodes) ? c.existingCodes : [],
        message: c.message || '',
        detectedBy: String(auditActor.email || 'system'),
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }
    appendOpsAuditInTx(tx, {
      actor: auditActor,
      action: 'SUPPLIER_KS_TOAN_QUOC_CONFLICT',
      entityType: 'supplier_ks_toan_quoc_sync',
      entityId: sheetId,
      dataEnv: 'live',
      detail: {
        tabTitle,
        gid: KS_TOAN_QUOC_TAB_SPEC.gid,
        conflictCount: conflicts.length,
        ticketIds,
        conflicts: conflicts.slice(0, 20).map((c) => ({
          status: c.status,
          supplierCode: c.supplierCode,
          facilityId: c.facilityId,
          rowNumbers: c.rowNumbers
        }))
      }
    });
  }, { fetcher });

  return ticketIds;
}

/**
 * Sync eligible hotel supplier(s) (`serviceType === 'hotel'` ONLY) to tab `KS TOÀN QUỐC`
 * (gid=1901000001, A5:T1000) on `NGUỒN HÀNG` using immutable Column T (`ID WEB` = `facilityId`).
 * Supports `dryRun: true` (0 HTTP writes to Sheets & 0 Firestore writes) and Fail-Closed conflict queuing.
 */
export async function syncHotelToKsToanQuocTab({
  env,
  saToken,
  actor = null,
  suppliers = null,
  supplierDoc = null,
  sheetId: explicitSheetId = '',
  ksValues: preloadedKsValues = null,
  tabTitle: explicitTabTitle = '',
  dryRun = false,
  skipConflictQueueWrite = false,
  fetcher = fetch
} = {}) {
  const supplierList = Array.isArray(suppliers)
    ? suppliers
    : (supplierDoc ? [supplierDoc] : []);

  const candidateSheetId = String(
    explicitSheetId
    || resolveSupplierMasterSheetId(env, { supplierMasterSheetId: SERVICE_SUPPLIER_MASTER_SHEET_ID })
    || SERVICE_SUPPLIER_MASTER_SHEET_ID
  ).trim();
  if (!candidateSheetId) {
    return { ok: false, skipped: true, reason: 'NO_SHEET_ID', dryRun: dryRun === true, writeCallsCount: 0 };
  }
  if (await isForbiddenTargetSheetId(candidateSheetId)) {
    throw Object.assign(new Error('Không được phép đồng bộ sang File Chuẩn BÁO GIÁ TOÀN QUỐC.'), {
      status: 403,
      code: 'FORBIDDEN_PRICE_SHEET'
    });
  }
  assertNotForbiddenTemplateSheet(candidateSheetId, env);

  // Early exit when no eligible hotels exist and no preloaded sheet snapshot needs inspection
  const precheckExcluded = [];
  let hasEligibleHotel = false;
  for (const s of supplierList) {
    const elig = classifyKsToanQuocHotelEligibility(s);
    if (elig.eligible) {
      hasEligibleHotel = true;
    } else {
      precheckExcluded.push({
        supplierCode: cleanOpsDocId(s?.supplierCode || s?.id || '', 40).toUpperCase(),
        facilityId: cleanOpsDocId(s?.facilityId || s?.catalogHotelId || s?.supplierId || '', 96),
        serviceType: String(s?.serviceType || '').trim().toLowerCase(),
        name: sanitizeOpsText(s?.name || s?.supplierName || '', 160),
        reason: elig.reason
      });
    }
  }
  if (!hasEligibleHotel && !Array.isArray(preloadedKsValues)) {
    return {
      ok: true,
      skipped: true,
      reason: 'NO_ELIGIBLE_HOTELS',
      dryRun: dryRun === true,
      sheetId: candidateSheetId,
      tabTitle: explicitTabTitle || KS_TOAN_QUOC_TAB_SPEC.title,
      gid: KS_TOAN_QUOC_TAB_SPEC.gid,
      headerValid: true,
      pushed: false,
      writeCallsCount: 0,
      writtenRangesCount: 0,
      plannedUpdates: [],
      plannedAppends: [],
      skippedNoops: [],
      conflicts: [],
      preservedBlankRows: [],
      excludedNonHotels: precheckExcluded,
      queuedConflictTicketIds: [],
      summary: {
        totalInputSuppliers: supplierList.length,
        eligibleHotelCount: 0,
        plannedUpdateCount: 0,
        plannedAppendCount: 0,
        skippedNoopCount: 0,
        conflictCount: 0,
        preservedBlankRowCount: 0,
        preservedEmptyRowCount: 0,
        preservedBlankStCount: 0,
        excludedNonHotelCount: precheckExcluded.length
      }
    };
  }

  let tabTitle = String(explicitTabTitle || KS_TOAN_QUOC_TAB_SPEC.title).trim() || KS_TOAN_QUOC_TAB_SPEC.title;
  let ksValues = Array.isArray(preloadedKsValues) ? preloadedKsValues : null;
  let token = '';

  if (!ksValues) {
    token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: dryRun === true });
    try {
      const metaRes = await fetcher(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(candidateSheetId)}?fields=sheets.properties(sheetId,title)`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (metaRes?.ok) {
        const meta = await metaRes.json().catch(() => null);
        tabTitle = resolveTabTitleByGid(meta, KS_TOAN_QUOC_TAB_SPEC.gid, tabTitle);
      }
    } catch {
      // Fallback to canonical tab title
    }
    const safeTab = tabTitle.replace(/'/g, "''");
    const readRange = `'${safeTab}'!${KS_TOAN_QUOC_TAB_SPEC.readRangeA1}`;
    const readRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(candidateSheetId)}/values/${encodeURIComponent(readRange)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!readRes || !readRes.ok) {
      return {
        ok: false,
        dryRun: dryRun === true,
        error: 'KS_TOAN_QUOC_READ_FAILED',
        upstreamStatus: readRes?.status || 502,
        sheetId: candidateSheetId,
        tabTitle,
        gid: KS_TOAN_QUOC_TAB_SPEC.gid,
        pushed: false,
        writeCallsCount: 0,
        writtenRangesCount: 0,
        plannedUpdates: [],
        plannedAppends: [],
        skippedNoops: [],
        conflicts: [],
        preservedBlankRows: [],
        excludedNonHotels: precheckExcluded,
        queuedConflictTicketIds: []
      };
    }
    const readJson = await readRes.json().catch(() => null);
    ksValues = Array.isArray(readJson?.values) ? readJson.values : [];
  }

  const plan = planKsToanQuocSync({ suppliers: supplierList, ksValues, tabTitle });
  if (!plan.ok) {
    return {
      ...plan,
      dryRun: dryRun === true,
      sheetId: candidateSheetId,
      pushed: false,
      writeCallsCount: 0,
      writtenRangesCount: 0,
      queuedConflictTicketIds: []
    };
  }

  if (dryRun === true) {
    return {
      ...plan,
      ok: true,
      dryRun: true,
      sheetId: candidateSheetId,
      pushed: false,
      writeCallsCount: 0,
      writtenRangesCount: 0,
      queuedConflictTicketIds: []
    };
  }

  let queuedConflictTicketIds = [];
  if (plan.conflicts.length > 0 && !skipConflictQueueWrite) {
    queuedConflictTicketIds = await recordKsToanQuocConflictsForFounder({
      env,
      saToken,
      actor,
      sheetId: candidateSheetId,
      tabTitle: plan.tabTitle,
      conflicts: plan.conflicts,
      dryRun: false,
      fetcher
    }).catch(() => []);
  }

  if (plan.batchUpdates.length === 0) {
    return {
      ...plan,
      ok: true,
      dryRun: false,
      sheetId: candidateSheetId,
      pushed: false,
      writeCallsCount: 0,
      writtenRangesCount: 0,
      queuedConflictTicketIds
    };
  }

  if (!token) {
    token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: false });
  }
  const wbRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(candidateSheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: plan.batchUpdates })
    }
  );
  if (!wbRes || !wbRes.ok) {
    return {
      ...plan,
      ok: false,
      dryRun: false,
      error: 'KS_TOAN_QUOC_WRITE_FAILED',
      upstreamStatus: wbRes?.status || 502,
      sheetId: candidateSheetId,
      pushed: false,
      writeCallsCount: 1,
      writtenRangesCount: 0,
      queuedConflictTicketIds
    };
  }

  return {
    ...plan,
    ok: true,
    dryRun: false,
    sheetId: candidateSheetId,
    pushed: true,
    writeCallsCount: 1,
    writtenRangesCount: plan.batchUpdates.length,
    queuedConflictTicketIds
  };
}

function canFounderSyncKsToanQuoc(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.active === false || isPilotPersonaReadOnly(actor)) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (
    role === 'sales'
    || role === 'ctv'
    || role === 'collaborator'
    || role === 'operator'
    || role === 'accountant'
    || role === 'ketoan'
    || role === 'accountant_general'
    || role === 'accountant_payment'
    || role === 'accountant_tax'
  ) {
    return false;
  }
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || role === 'super_admin'
    || role === 'founder'
    || role === 'director'
    || role === 'agm'
    || actor.permissions?.ops_ks_toan_quoc_sync === true
  );
}

/**
 * Founder-only API handler for M11 `dry_run_sync_ks_toan_quoc` / `sync_ks_toan_quoc_by_id_web`:
 * - Strict RBAC (Founder / Director / AGM / explicit `ops_ks_toan_quoc_sync` permission only).
 * - Blocks FORBIDDEN_PRICE_SHEET (File Chuẩn) and unauthorized target sheetIds.
 * - `forceDryRun: true` (or `body.dryRun === true`) guarantees 0 HTTP writes to Google Sheets.
 */
async function handleSyncKsToanQuocByIdWeb(env, saToken, actor, body, fetcher, corsHeaders, { forceDryRun = false } = {}) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canFounderSyncKsToanQuoc(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FORBIDDEN_FOUNDER_ONLY',
        message: 'Chỉ Founder hoặc người được ủy quyền mới được chạy đồng bộ / Dry-run tab KS TOÀN QUỐC.'
      },
      403,
      corsHeaders
    );
  }

  const requestedSheetId = String(body?.sheetId || body?.spreadsheetId || body?.targetSheetId || '').trim();
  if (requestedSheetId) {
    if (await isForbiddenTargetSheetId(requestedSheetId)) {
      return jsonResponse(
        {
          ok: false,
          error: 'FORBIDDEN_PRICE_SHEET',
          message: 'Không được phép đồng bộ sang File Chuẩn BÁO GIÁ TOÀN QUỐC.'
        },
        403,
        corsHeaders
      );
    }
    assertNotForbiddenTemplateSheet(requestedSheetId, env);
  }

  const configuredSheetId = resolveSupplierMasterSheetId(env, { supplierMasterSheetId: SERVICE_SUPPLIER_MASTER_SHEET_ID });
  if (requestedSheetId && configuredSheetId && requestedSheetId !== configuredSheetId) {
    return jsonResponse(
      {
        ok: false,
        error: 'UNAUTHORIZED_SHEET_ID',
        message: 'Không được phép đồng bộ sang bảng tính khác với SUPPLIER_MASTER_SHEET_ID đã cấu hình.'
      },
      403,
      corsHeaders
    );
  }
  const sheetId = configuredSheetId || SERVICE_SUPPLIER_MASTER_SHEET_ID;
  if (await isForbiddenTargetSheetId(sheetId)) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN_PRICE_SHEET' }, 403, corsHeaders);
  }
  assertNotForbiddenTemplateSheet(sheetId, env);

  const dryRun = forceDryRun ? true : body?.dryRun === true;

  let suppliers = null;
  if (Array.isArray(body?.suppliers)) {
    suppliers = body.suppliers;
  } else if (body?.supplierCode) {
    const reqCode = cleanOpsDocId(body.supplierCode, 40).toUpperCase();
    const doc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SUPPLIERS, reqCode, fetcher).catch(() => null);
    if (!doc?.data) {
      return jsonResponse({ ok: false, error: 'SUPPLIER_NOT_FOUND', supplierCode: reqCode }, 404, corsHeaders);
    }
    suppliers = [{ supplierCode: reqCode, ...doc.data }];
  } else {
    const allDocs = await fsDrainCollection(
      env,
      saToken,
      OPS_COLLECTIONS.SUPPLIERS,
      { pageSize: 500, maxDocs: 2000, maxPages: 6 },
      fetcher
    );
    suppliers = (Array.isArray(allDocs) ? allDocs : []).map((d) => ({
      supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
      ...(d?.data || {})
    }));
  }

  const ksValues = Array.isArray(body?.ksToanQuocValues)
    ? body.ksToanQuocValues
    : (Array.isArray(body?.ksValues) ? body.ksValues : null);

  const result = await syncHotelToKsToanQuocTab({
    env,
    saToken,
    actor,
    suppliers,
    sheetId,
    ksValues,
    tabTitle: typeof body?.tabTitle === 'string' ? body.tabTitle : '',
    dryRun,
    fetcher
  });

  if (!result.ok && result.error === 'KS_TOAN_QUOC_HEADER_MISMATCH') {
    return jsonResponse(result, 409, corsHeaders);
  }
  if (!result.ok) {
    return jsonResponse(result, result.upstreamStatus >= 400 && result.upstreamStatus < 600 ? result.upstreamStatus : 502, corsHeaders);
  }
  return jsonResponse(result, 200, corsHeaders);
}

/**
 * Automatic Web -> Sheet multi-tab writeback when creating or editing a supplier on Web:
 * - Always syncs to `EMAIL NHÀ CUNG CẤP` (gid=2026122007): A (supplierCode), B (name), C (serviceType), D (region), I (facilityId)
 *   without ever re-issuing codes or overwriting verified email columns E/F/G.
 * - For non-hotel service suppliers (`serviceType !== 'hotel'`), ALSO syncs to `NCC DỊCH VỤ` (gid=2026122731):
 *   A (supplierCode), B (name), C (serviceType), G ('Đã đồng bộ Web'), I (facilityId).
 * - For eligible hotel suppliers (`serviceType === 'hotel'` ONLY, excluding all 7 non-hotel prefixes),
 *   ALSO syncs to `KS TOÀN QUỐC` (gid=1901000001, A5:T1000) keyed strictly by immutable Column T (`ID WEB` = `facilityId`):
 *   updates ONLY cell `S<row>` on exact 1-match, appends 1 clean row on 0-match, and Fail-Closed stops on conflicts.
 * - Supports `dryRun: true` (0 HTTP writes to Sheets and 0 Firestore conflict writes).
 */
export async function writeSupplierMasterTabsToSheet({
  env,
  saToken,
  actor = null,
  supplierDoc,
  isCreate = false,
  dryRun = false,
  sheetId: explicitSheetId = '',
  syncProfileColumns = false,
  allowTwoPhaseAttach = false,
  attachKsSheetRowNumber = 0,
  fetcher = fetch
} = {}) {
  const supplierCode = cleanOpsDocId(supplierDoc?.supplierCode || '', 40).toUpperCase();
  if (!supplierCode) return { ok: false, skipped: true, reason: 'NO_SUPPLIER_CODE' };
  const facilityId = cleanOpsDocId(supplierDoc?.facilityId || supplierDoc?.catalogHotelId || supplierDoc?.supplierId || '', 96);
  const serviceType = String(supplierDoc?.serviceType || 'hotel').trim().toLowerCase();
  const svcLabel = SERVICE_TYPE_SHEET_LABELS_VI[serviceType] || 'Dịch vụ khác';
  const name = sanitizeOpsText(supplierDoc?.name || supplierCode, 160);
  const region = sanitizeOpsText(supplierDoc?.region || '', 80);
  const isServiceTabEligible = serviceType !== 'hotel';
  const ksEligibility = classifyKsToanQuocHotelEligibility(supplierDoc);
  const isKsToanQuocEligible = ksEligibility.eligible;

  const sheetId = explicitSheetId
    ? String(explicitSheetId).trim()
    : resolveSupplierMasterSheetId(env, SERVICE_SUPPLIER_MASTER_SHEET_ID);
  if (!sheetId) return { ok: false, skipped: true, reason: 'NO_SHEET_ID' };
  if (await isForbiddenTargetSheetId(sheetId)) {
    throw Object.assign(new Error('Không được phép đồng bộ sang File Chuẩn BÁO GIÁ TOÀN QUỐC.'), {
      status: 403,
      code: 'FORBIDDEN_PRICE_SHEET'
    });
  }
  assertNotForbiddenTemplateSheet(sheetId, env);

  const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: dryRun === true });
  let emailTabTitle = SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.title;
  let nccTabTitle = SERVICE_SUPPLIERS_TAB_SPEC.nccDichVu.title;
  let ksTabTitle = KS_TOAN_QUOC_TAB_SPEC.title;
  try {
    const metaRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets.properties(sheetId,title)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (metaRes?.ok) {
      const meta = await metaRes.json().catch(() => null);
      emailTabTitle = resolveTabTitleByGid(meta, SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.gid, emailTabTitle);
      nccTabTitle = resolveTabTitleByGid(meta, SERVICE_SUPPLIERS_TAB_SPEC.nccDichVu.gid, nccTabTitle);
      if (isKsToanQuocEligible) {
        ksTabTitle = resolveTabTitleByGid(meta, KS_TOAN_QUOC_TAB_SPEC.gid, ksTabTitle);
      }
    }
  } catch {
    // fallback to canonical titles
  }

  const safeEmailTab = emailTabTitle.replace(/'/g, "''");
  const safeNccTab = nccTabTitle.replace(/'/g, "''");
  const safeKsTab = ksTabTitle.replace(/'/g, "''");
  const ranges = [`'${safeEmailTab}'!A3:I1200`];
  let nccRangeIdx = -1;
  let ksRangeIdx = -1;
  if (isServiceTabEligible) {
    nccRangeIdx = ranges.length;
    ranges.push(`'${safeNccTab}'!A3:I400`);
  }
  if (isKsToanQuocEligible) {
    ksRangeIdx = ranges.length;
    ranges.push(`'${safeKsTab}'!${KS_TOAN_QUOC_TAB_SPEC.readRangeA1}`);
  }

  const readParams = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
  const readRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?${readParams}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!readRes || !readRes.ok) {
    return { ok: false, error: 'MASTER_TABS_READ_FAILED', upstreamStatus: readRes?.status || 502 };
  }
  const readJson = await readRes.json().catch(() => null);
  const vr = Array.isArray(readJson?.valueRanges) ? readJson.valueRanges : [];
  const emailVals = Array.isArray(vr[0]?.values) ? vr[0].values : [];
  const nccVals = nccRangeIdx >= 0 && Array.isArray(vr[nccRangeIdx]?.values) ? vr[nccRangeIdx].values : [];
  const ksVals = ksRangeIdx >= 0 && Array.isArray(vr[ksRangeIdx]?.values) ? vr[ksRangeIdx].values : [];

  const dataBatches = [];
  const nameFold = foldVi(name);

  // 1) EMAIL NHÀ CUNG CẤP (header row 3, data from row 4)
  let emailMatchedRow = 0;
  let emailLastRow = 3;
  for (let i = 1; i < emailVals.length; i += 1) {
    const r = Array.isArray(emailVals[i]) ? emailVals[i] : [];
    const rCode = cleanOpsDocId(String(r[0] || '').trim().toUpperCase(), 40).toUpperCase();
    const rName = String(r[1] || '').trim();
    const rId = cleanOpsDocId(String(r[8] || '').trim(), 96);
    if (rCode || rName || rId) emailLastRow = 3 + i;
    if ((rCode && rCode === supplierCode) || (facilityId && rId && rId === facilityId)) {
      emailMatchedRow = 3 + i;
      break;
    }
    if (!rCode && !rId && nameFold && foldVi(rName) === nameFold) {
      emailMatchedRow = 3 + i;
      break;
    }
  }

  const emailBatchStart = dataBatches.length;
  if (emailMatchedRow > 0) {
    dataBatches.push(
      { range: `'${safeEmailTab}'!A${emailMatchedRow}:D${emailMatchedRow}`, values: [[supplierCode, name, svcLabel, region]] }
    );
    if (facilityId) {
      dataBatches.push({ range: `'${safeEmailTab}'!I${emailMatchedRow}`, values: [[facilityId]] });
    }
  } else if (isCreate) {
    const nextEmailRow = emailLastRow + 1;
    const toEmail = String(supplierDoc?.bookingEmail || '').trim();
    const ccText = String(supplierDoc?.bookingCcText || '').trim();
    const emailStatus = String(supplierDoc?.emailVerifiedStatus || (toEmail ? 'Chờ xác minh' : 'Chưa có email'));
    dataBatches.push({
      range: `'${safeEmailTab}'!A${nextEmailRow}:I${nextEmailRow}`,
      values: [[supplierCode, name, svcLabel, region, toEmail, ccText, emailStatus, '', facilityId]]
    });
  }
  const emailBatchesCount = dataBatches.length - emailBatchStart;

  // 2) NCC DỊCH VỤ (non-hotel service suppliers only; header row 3, data from row 4)
  const nccBatchStart = dataBatches.length;
  if (isServiceTabEligible) {
    let nccMatchedRow = 0;
    let nccLastRow = 3;
    for (let i = 1; i < nccVals.length; i += 1) {
      const r = Array.isArray(nccVals[i]) ? nccVals[i] : [];
      const rCode = cleanOpsDocId(String(r[0] || '').trim().toUpperCase(), 40).toUpperCase();
      const rName = String(r[1] || '').trim();
      const rId = cleanOpsDocId(String(r[8] || '').trim(), 96);
      if (rCode || rName || rId) nccLastRow = 3 + i;
      if ((rCode && rCode === supplierCode) || (facilityId && rId && rId === facilityId)) {
        nccMatchedRow = 3 + i;
        break;
      }
      if (!rCode && !rId && nameFold && foldVi(rName) === nameFold) {
        nccMatchedRow = 3 + i;
        break;
      }
    }
    if (nccMatchedRow > 0) {
      dataBatches.push(
        { range: `'${safeNccTab}'!A${nccMatchedRow}:C${nccMatchedRow}`, values: [[supplierCode, name, svcLabel]] },
        { range: `'${safeNccTab}'!G${nccMatchedRow}`, values: [['Đã đồng bộ Web']] }
      );
      if (facilityId) {
        dataBatches.push({ range: `'${safeNccTab}'!I${nccMatchedRow}`, values: [[facilityId]] });
      }
    } else if (isCreate) {
      const nextNccRow = nccLastRow + 1;
      dataBatches.push({
        range: `'${safeNccTab}'!A${nextNccRow}:I${nextNccRow}`,
        values: [[
          supplierCode,
          name,
          svcLabel,
          sanitizeOpsText(supplierDoc?.productScope || '', 120),
          sanitizeOpsText(supplierDoc?.fundMode || 'Công nợ riêng', 80),
          sanitizeOpsText(supplierDoc?.reconcileLink || '', 120),
          'Đã đồng bộ Web',
          sanitizeOpsText(supplierDoc?.notes || '', 240),
          facilityId
        ]]
      });
    }
  }
  const nccBatchesCount = dataBatches.length - nccBatchStart;

  // 3) KS TOÀN QUỐC (gid=1901000001; strict serviceType === 'hotel' ONLY; keyed by Column T = ID WEB)
  let ksToanQuocSync = null;
  let ksBatchesCount = 0;
  if (isKsToanQuocEligible) {
    const ksSupInput = attachKsSheetRowNumber > 0
      ? { ...supplierDoc, attachKsSheetRowNumber }
      : supplierDoc;
    const ksPlan = planKsToanQuocSync({
      suppliers: [ksSupInput],
      ksValues: ksVals,
      tabTitle: ksTabTitle,
      syncProfileColumns,
      allowTwoPhaseAttach: allowTwoPhaseAttach === true || isCreate === true
    });
    let queuedConflictTicketIds = [];
    if (ksPlan.ok) {
      if (ksPlan.batchUpdates.length > 0) {
        for (const item of ksPlan.batchUpdates) dataBatches.push(item);
        ksBatchesCount = ksPlan.batchUpdates.length;
      }
      if (dryRun !== true && ksPlan.conflicts.length > 0) {
        queuedConflictTicketIds = await recordKsToanQuocConflictsForFounder({
          env,
          saToken,
          actor,
          sheetId,
          tabTitle: ksPlan.tabTitle,
          conflicts: ksPlan.conflicts,
          dryRun: false,
          fetcher
        }).catch(() => []);
      }
    }
    ksToanQuocSync = {
      ...ksPlan,
      dryRun: dryRun === true,
      sheetId,
      pushed: false,
      writeCallsCount: 0,
      queuedConflictTicketIds
    };
  } else {
    ksToanQuocSync = {
      ok: true,
      skipped: true,
      reason: ksEligibility.reason,
      dryRun: dryRun === true,
      sheetId,
      tabTitle: KS_TOAN_QUOC_TAB_SPEC.title,
      gid: KS_TOAN_QUOC_TAB_SPEC.gid,
      headerValid: true,
      pushed: false,
      writeCallsCount: 0,
      plannedUpdates: [],
      plannedAppends: [],
      skippedNoops: [],
      conflicts: [],
      preservedBlankRows: [],
      excludedNonHotels: [{
        supplierCode,
        facilityId,
        serviceType,
        name,
        reason: ksEligibility.reason
      }],
      queuedConflictTicketIds: []
    };
  }

  if (dryRun === true) {
    return {
      ok: true,
      dryRun: true,
      pushed: false,
      writeCallsCount: 0,
      supplierCode,
      facilityId,
      plannedRangesCount: dataBatches.length,
      plannedBatches: dataBatches,
      syncedEmailTab: emailBatchesCount > 0,
      syncedNccDichVuTab: isServiceTabEligible && nccBatchesCount > 0,
      syncedKsToanQuocTab: ksBatchesCount > 0,
      ksToanQuocSync
    };
  }

  if (dataBatches.length === 0) {
    return {
      ok: true,
      skipped: true,
      reason: ksToanQuocSync?.conflicts?.length ? 'KS_TOAN_QUOC_CONFLICT' : 'NO_CHANGES',
      dryRun: false,
      pushed: false,
      writeCallsCount: 0,
      supplierCode,
      facilityId,
      syncedEmailTab: false,
      syncedNccDichVuTab: false,
      syncedKsToanQuocTab: false,
      ksToanQuocSync
    };
  }

  const wbRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: dataBatches })
    }
  );
  if (!wbRes || !wbRes.ok) {
    return {
      ok: false,
      error: 'MASTER_TABS_WRITE_FAILED',
      upstreamStatus: wbRes?.status || 502,
      dryRun: false,
      pushed: false,
      writeCallsCount: 1,
      ksToanQuocSync
    };
  }
  if (ksToanQuocSync && ksBatchesCount > 0) {
    ksToanQuocSync = { ...ksToanQuocSync, pushed: true, writeCallsCount: 1 };
  }
  return {
    ok: true,
    dryRun: false,
    pushed: true,
    writeCallsCount: 1,
    supplierCode,
    facilityId,
    updatedRangesCount: dataBatches.length,
    syncedEmailTab: emailBatchesCount > 0,
    syncedNccDichVuTab: isServiceTabEligible && nccBatchesCount > 0,
    syncedKsToanQuocTab: ksBatchesCount > 0,
    ksToanQuocSync
  };
}

/**
 * Sync blank Column S (`MÃ NCC WEB`) on tab `KS TOÀN QUỐC` (gid=1901000001) using 100% deterministic
 * Web catalog matching:
 *  1) Product link Col P (`gid=...`) -> `supplier_price_audit_v1` / `catalog_index` -> `facilityId` -> `supplierCode`
 *  2) TTKS ID Col R -> `ops_suppliers.ttksId` / `EMAIL NHÀ CUNG CẤP` Col H -> `supplierCode`
 *  3) Unique normalized hotel name match against existing Web `ops_suppliers`
 *  - Special guarantee: Hoiana Residences (`KS0008`) -> writes `KS0008` to S144 and appends missing row to
 *    `EMAIL NHÀ CUNG CẤP` (A=`KS0008`, I=`facilityId`) while preserving `catalogHidden: true`.
 *  - NEVER creates duplicate suppliers and NEVER overwrites already-filled Column S cells.
 */
async function handleSyncKsToanQuocColS(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder / Quản trị / Phòng Sản phẩm mới được đồng bộ cột S tab KS TOÀN QUỐC.' },
      403,
      corsHeaders
    );
  }

  const dryRun = body?.dryRun === true;
  const sheetId = resolveSupplierMasterSheetId(env, body?.sheetId || SERVICE_SUPPLIER_MASTER_SHEET_ID);
  const vaultKey = String(body?.vaultKey || env?.CTV_VAULT_KEY || '').trim();

  const priceAuditDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, PRICE_AUDIT_DOC_ID);
  const vaultMetaDocName = vaultKey ? fsDocName(env, `portal_vault/${encodeURIComponent(vaultKey)}/meta`, 'index') : '';
  const publicCatalogDocName = fsDocName(env, 'portal_public', 'catalog_index');
  const batchNames = [priceAuditDocName, ...(vaultMetaDocName ? [vaultMetaDocName] : []), publicCatalogDocName];

  const [allSupDocs, catBatch] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 500, maxDocs: 2000, maxPages: 6 }, fetcher),
    fsBatchGetDocs(env, saToken, batchNames, null, fetcher).catch(() => null)
  ]);

  const priceAuditDoc = catBatch instanceof Map && catBatch.get(priceAuditDocName)?.exists
    ? { data: catBatch.get(priceAuditDocName).data }
    : await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, PRICE_AUDIT_DOC_ID, fetcher).catch(() => null);
  const vaultMetaDoc = vaultMetaDocName && catBatch instanceof Map && catBatch.get(vaultMetaDocName)?.exists
    ? { data: catBatch.get(vaultMetaDocName).data }
    : (vaultKey ? await fsGetDoc(env, saToken, `portal_vault/${encodeURIComponent(vaultKey)}/meta`, 'index', fetcher).catch(() => null) : null);
  const publicCatalogDoc = catBatch instanceof Map && catBatch.get(publicCatalogDocName)?.exists
    ? { data: catBatch.get(publicCatalogDocName).data }
    : await fsGetDoc(env, saToken, 'portal_public', 'catalog_index', fetcher).catch(() => null);

  // Build exact gid -> facilityId lookup from price_audit_v1 + catalog_index + supplier docs
  const gidToFacilityId = new Map();
  const auditEntries = parsePriceAuditDocEntries(priceAuditDoc?.data);
  for (const [hid, entry] of Object.entries(auditEntries)) {
    const cleanHid = cleanOpsDocId(hid, 96);
    const g = extractSheetGidFromUrl(entry?.g || entry?.gid || entry?.u || entry?.sheetUrl || '');
    if (g && cleanHid && !gidToFacilityId.has(g)) gidToFacilityId.set(g, cleanHid);
  }
  const metaItems = [
    ...parseIndexDocItems(vaultMetaDoc?.data),
    ...parseIndexDocItems(publicCatalogDoc?.data)
  ];
  for (const item of metaItems) {
    if (!item || typeof item !== 'object') continue;
    const hid = cleanOpsDocId(item.id || item.hotelId || item.facilityId || item.publicId || '', 96);
    const g = extractSheetGidFromUrl(item.gid || item.sheetGid || item.sheetUrl || item.priceSheetUrl || item.productLink || '');
    if (g && hid && !gidToFacilityId.has(g)) gidToFacilityId.set(g, hid);
  }

  const supByCode = new Map();
  const supByFacId = new Map();
  const supByTtks = new Map();
  const supByGid = new Map();
  const supByNormName = new Map();
  const cleanHotelName = (raw) => foldVi(String(raw || '').replace(/\b[1-6]\s*(?:\*|sao)\b/gi, '').replace(/\b(?:hotel|resort|spa|villas?|residences?|suites?|and|&)\b/gi, ' ').replace(/\s+/g, ' ').trim());

  for (const d of (Array.isArray(allSupDocs) ? allSupDocs : [])) {
    const rec = { supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(), ...(d?.data || {}) };
    if (!rec.supplierCode || rec.isAliasRedirect === true || rec.active === false) continue;
    if (isPilotSupplierRecord(rec)) continue;
    if (normalizeServiceType(rec.serviceType, 'hotel') !== 'hotel') continue;
    supByCode.set(rec.supplierCode, rec);
    const fid = cleanOpsDocId(rec.facilityId || rec.catalogHotelId || '', 96);
    if (fid && !supByFacId.has(fid)) supByFacId.set(fid, rec);
    const ttks = String(rec.ttksId || '').trim().toUpperCase();
    if (ttks && !supByTtks.has(ttks)) supByTtks.set(ttks, rec);
    const sg = extractSheetGidFromUrl(rec.gid || rec.sheetGid || rec.priceSheetUrl || rec.productLink || '');
    if (sg && !supByGid.has(sg)) supByGid.set(sg, rec);
    for (const nk of [foldVi(rec.name || ''), cleanHotelName(rec.name || '')]) {
      if (!nk) continue;
      if (!supByNormName.has(nk)) supByNormName.set(nk, []);
      if (!supByNormName.get(nk).some((x) => x.supplierCode === rec.supplierCode)) {
        supByNormName.get(nk).push(rec);
      }
    }
  }

  // Read live Sheet tabs KS TOÀN QUỐC + EMAIL NHÀ CUNG CẤP
  let ksTabTitle = 'KS TOÀN QUỐC';
  let emailTabTitle = SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.title;
  let ksValues = Array.isArray(body?.ksToanQuocValues) ? body.ksToanQuocValues : null;
  let emailValues = Array.isArray(body?.emailNccValues) ? body.emailNccValues : null;

  const token = (!ksValues || !emailValues || !dryRun)
    ? await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: dryRun })
    : '';

  if (!ksValues || !emailValues) {
    try {
      const metaRes = await fetcher(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets.properties(sheetId,title)`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (metaRes?.ok) {
        const meta = await metaRes.json().catch(() => null);
        ksTabTitle = resolveTabTitleByGid(meta, 1901000001, ksTabTitle);
        emailTabTitle = resolveTabTitleByGid(meta, SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.gid, emailTabTitle);
      }
    } catch {
      // keep canonical titles
    }
    const safeKs = ksTabTitle.replace(/'/g, "''");
    const safeEm = emailTabTitle.replace(/'/g, "''");
    const bUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?ranges=${encodeURIComponent(`'${safeKs}'!A5:S450`)}&ranges=${encodeURIComponent(`'${safeEm}'!A3:L500`)}`;
    const bRes = await fetcher(bUrl, { headers: { Authorization: `Bearer ${token}` } });
    if (!bRes || !bRes.ok) {
      return jsonResponse({ ok: false, error: 'KS_SHEET_READ_FAILED', upstreamStatus: bRes?.status || 502 }, 502, corsHeaders);
    }
    const bJson = await bRes.json().catch(() => null);
    const vr = Array.isArray(bJson?.valueRanges) ? bJson.valueRanges : [];
    if (!ksValues) ksValues = Array.isArray(vr[0]?.values) ? vr[0].values : [];
    if (!emailValues) emailValues = Array.isArray(vr[1]?.values) ? vr[1].values : [];
  }

  // Index EMAIL NHÀ CUNG CẤP by code, facilityId & TTKS ID (Col H)
  const emailExistingCodes = new Set();
  const emailExistingFacIds = new Set();
  const emailTtksToCode = new Map();
  let emailLastRow = 3;
  for (let i = 1; i < emailValues.length; i += 1) {
    const r = Array.isArray(emailValues[i]) ? emailValues[i] : [];
    const c = cleanOpsDocId(String(r[0] || '').trim().toUpperCase(), 40).toUpperCase();
    const nm = String(r[1] || '').trim();
    const ttks = String(r[7] || '').trim().toUpperCase();
    const fid = cleanOpsDocId(String(r[8] || '').trim(), 96);
    if (c || nm || fid) emailLastRow = 3 + i;
    if (c) emailExistingCodes.add(c);
    if (fid) emailExistingFacIds.add(fid);
    if (ttks && c && !emailTtksToCode.has(ttks)) emailTtksToCode.set(ttks, c);
  }

  const matchedUpdates = [];
  const unmatchedBlankRows = [];
  const emailAppendRows = [];
  const alreadyFilledCount = { n: 0 };
  const usedCodesInKs = new Set();
  for (let i = 1; i < ksValues.length; i += 1) {
    const code = cleanOpsDocId(String(ksValues[i]?.[18] || '').trim().toUpperCase(), 40).toUpperCase();
    if (code) usedCodesInKs.add(code);
  }

  for (let i = 1; i < ksValues.length; i += 1) {
    const r = Array.isArray(ksValues[i]) ? ksValues[i] : [];
    const rowNumber = 5 + i;
    const hotelName = sanitizeOpsText(r[3] || '', 160);
    if (!hotelName) continue;
    const area = sanitizeOpsText(r[1] || '', 80);
    const pLink = sanitizeOpsText(r[15] || '', 400);
    const ttks = String(r[17] || '').trim().toUpperCase();
    const colS = cleanOpsDocId(String(r[18] || '').trim().toUpperCase(), 40).toUpperCase();
    if (colS) {
      alreadyFilledCount.n += 1;
      continue;
    }

    const pGid = extractSheetGidFromUrl(pLink);
    let matchedSup = null;
    let matchedBy = '';

    // 1) Exact Product GID -> facilityId -> Web supplier
    if (pGid) {
      const fidFromGid = gidToFacilityId.get(pGid);
      if (fidFromGid && supByFacId.has(fidFromGid)) {
        matchedSup = supByFacId.get(fidFromGid);
        matchedBy = 'product_gid_to_facilityId';
      } else if (supByGid.has(pGid)) {
        matchedSup = supByGid.get(pGid);
        matchedBy = 'supplier_gid';
      }
    }
    // 2) Exact TTKS ID (Col R -> EMAIL Col H or ops_suppliers.ttksId)
    if (!matchedSup && ttks) {
      if (supByTtks.has(ttks)) {
        matchedSup = supByTtks.get(ttks);
        matchedBy = 'ttks_id_web';
      } else if (emailTtksToCode.has(ttks) && supByCode.has(emailTtksToCode.get(ttks))) {
        matchedSup = supByCode.get(emailTtksToCode.get(ttks));
        matchedBy = 'ttks_id_email_tab';
      }
    }
    // 3) Unique normalized hotel name match (narrowed by region if multiple)
    if (!matchedSup) {
      for (const nk of [foldVi(hotelName), cleanHotelName(hotelName)]) {
        if (!nk) continue;
        const cands = supByNormName.get(nk) || [];
        if (cands.length === 1) {
          matchedSup = cands[0];
          matchedBy = 'unique_name';
          break;
        }
        if (cands.length > 1 && area) {
          const areaFold = foldVi(area);
          const byArea = cands.filter((c) => foldVi(c.region || '').includes(areaFold) || areaFold.includes(foldVi(c.region || '')));
          if (byArea.length === 1) {
            matchedSup = byArea[0];
            matchedBy = 'unique_name_region';
            break;
          }
        }
      }
    }
    // 3b) Unique unused hotel prefix match in the SAME region (e.g. RADISSON BLU Nha Trang -> NCC-000049 RADISSON BLU RESORT CAM RANH 5*)
    if (!matchedSup && area) {
      const areaFold = foldVi(area);
      const cleanSheetName = cleanHotelName(hotelName);
      if (areaFold && cleanSheetName.length >= 8) {
        const prefixCands = [];
        for (const rec of supByCode.values()) {
          if (usedCodesInKs.has(rec.supplierCode)) continue;
          const recArea = foldVi(rec.region || '');
          if (!recArea || (!recArea.includes(areaFold) && !areaFold.includes(recArea))) continue;
          const recClean = cleanHotelName(rec.name || '');
          if (recClean && (recClean === cleanSheetName || recClean.startsWith(`${cleanSheetName} `))) {
            prefixCands.push(rec);
          }
        }
        if (prefixCands.length === 1) {
          matchedSup = prefixCands[0];
          matchedBy = 'unique_unused_prefix_region';
        }
      }
    }
    // 4) Explicit Hoiana Residences -> KS0008 guard (Row 144)
    if (!matchedSup && foldVi(hotelName).includes('hoiana residences') && supByCode.has('KS0008')) {
      matchedSup = supByCode.get('KS0008');
      matchedBy = 'hoiana_residences_ks0008';
    }

    if (matchedSup) {
      usedCodesInKs.add(matchedSup.supplierCode);
      matchedUpdates.push({
        rowNumber,
        hotelName,
        area,
        supplierCode: matchedSup.supplierCode,
        facilityId: cleanOpsDocId(matchedSup.facilityId || matchedSup.catalogHotelId || '', 96),
        matchedBy,
        pGid
      });
      // If this Web hotel (e.g., KS0008 Hoiana Residences) is NOT in EMAIL NHÀ CUNG CẤP yet, append it!
      const fid = cleanOpsDocId(matchedSup.facilityId || matchedSup.catalogHotelId || '', 96);
      if (!emailExistingCodes.has(matchedSup.supplierCode) && (!fid || !emailExistingFacIds.has(fid))) {
        emailExistingCodes.add(matchedSup.supplierCode);
        if (fid) emailExistingFacIds.add(fid);
        emailAppendRows.push({
          supplierCode: matchedSup.supplierCode,
          name: matchedSup.name || hotelName,
          serviceType: 'Khách sạn',
          region: matchedSup.region || area,
          bookingEmail: matchedSup.bookingEmail || '',
          bookingCcText: normalizeSupplierCcSemicolonT30(matchedSup.bookingCcEmails || [], matchedSup.bookingEmail || ''),
          emailStatus: matchedSup.emailVerifiedStatus || (matchedSup.bookingEmail ? 'Chờ xác minh' : 'Chưa có email'),
          ttksId: ttks || matchedSup.ttksId || '',
          facilityId: fid
        });
      }
    } else {
      unmatchedBlankRows.push({ rowNumber, hotelName, area, pGid, ttks });
    }
  }

  // Also ensure KS0008 (Hoiana Residences) is appended to EMAIL NHÀ CUNG CẤP even if S144 was already filled
  if (supByCode.has('KS0008') && !emailExistingCodes.has('KS0008')) {
    const ks8 = supByCode.get('KS0008');
    const fid8 = cleanOpsDocId(ks8.facilityId || ks8.catalogHotelId || '', 96);
    if (!fid8 || !emailExistingFacIds.has(fid8)) {
      emailExistingCodes.add('KS0008');
      emailAppendRows.push({
        supplierCode: 'KS0008',
        name: ks8.name || 'HOIANA RESIDENCES 5*',
        serviceType: 'Khách sạn',
        region: ks8.region || 'Hội An',
        bookingEmail: ks8.bookingEmail || '',
        bookingCcText: normalizeSupplierCcSemicolonT30(ks8.bookingCcEmails || [], ks8.bookingEmail || ''),
        emailStatus: ks8.emailVerifiedStatus || (ks8.bookingEmail ? 'Chờ xác minh' : 'Chưa có email'),
        ttksId: ks8.ttksId || 'TTKS-0139',
        facilityId: fid8
      });
    }
  }

  let writtenRangesCount = 0;
  if (!dryRun && (matchedUpdates.length > 0 || emailAppendRows.length > 0)) {
    const safeKs = ksTabTitle.replace(/'/g, "''");
    const safeEm = emailTabTitle.replace(/'/g, "''");
    const dataBatches = matchedUpdates.map((u) => ({
      range: `'${safeKs}'!S${u.rowNumber}`,
      values: [[u.supplierCode]]
    }));
    let emCursor = emailLastRow + 1;
    for (const er of emailAppendRows) {
      dataBatches.push({
        range: `'${safeEm}'!A${emCursor}:I${emCursor}`,
        values: [[er.supplierCode, er.name, er.serviceType, er.region, er.bookingEmail, er.bookingCcText, er.emailStatus, er.ttksId, er.facilityId]]
      });
      emCursor += 1;
    }
    const wbRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: dataBatches })
      }
    );
    if (!wbRes || !wbRes.ok) {
      return jsonResponse({ ok: false, error: 'KS_SHEET_WRITE_FAILED', upstreamStatus: wbRes?.status || 502 }, 502, corsHeaders);
    }
    writtenRangesCount = dataBatches.length;
  }

  return jsonResponse({
    ok: true,
    dryRun,
    ksTabTitle,
    emailTabTitle,
    alreadyFilledCount: alreadyFilledCount.n,
    matchedCount: matchedUpdates.length,
    unmatchedCount: unmatchedBlankRows.length,
    emailAppendedCount: emailAppendRows.length,
    writtenRangesCount,
    matchedUpdates,
    emailAppendRows,
    unmatchedBlankRows,
    createdNewSuppliers: 0
  }, 200, corsHeaders);
}

/**
 * Sync Email NCC (Col E=To, Col F=CC, Col G=Trạng thái xác minh) from tab `EMAIL NHÀ CUNG CẤP`
 * strictly matching existing Web suppliers by BOTH Col A (`supplierCode`) AND Col I (`facilityId`).
 * - NEVER creates new suppliers from EMAIL tab and NEVER reads Col J.
 * - Sets `emailVerified: true` ONLY when Col G is `Đã xác minh`; still imports `Cần rà email` / `Chờ xác minh`
 *   with `emailVerified: false` so Web reflects Phòng SP's latest Sheet edits 1:1.
 */
const KNOWN_REBRAND_OLD_NAMES_BY_NEW_NORM = Object.freeze({
  'ke ga bay resort spa': ['AZERAI KE GA BAY 5*', 'AZERAI KE GA BAY'],
  'la residence hotel spa': ['AZERAI LA RESIDENCE HUE', 'AZERAI LA RESIDENCE HUE 5*', 'AZERAI LA RESIDENCE']
});

function collectPortalVaultEntryNameNorms(entry) {
  if (!entry || typeof entry !== 'object') return new Set();
  return new Set(
    [entry.hotelName, entry.fullHotelName, entry.name]
      .map((v) => normalizeCatalogMatchName(v || ''))
      .filter(Boolean)
  );
}

function doesPortalVaultEntryCarryOldName(entry, candidateRename) {
  const entryNameNorms = collectPortalVaultEntryNameNorms(entry);
  if (entryNameNorms.size === 0 || !candidateRename) return false;
  const candidateOldNames = [
    candidateRename.oldName,
    ...(Array.isArray(candidateRename.previousNames) ? candidateRename.previousNames : [])
  ]
    .map((n) => normalizeCatalogMatchName(n || ''))
    .filter(Boolean);
  return candidateOldNames.some((n) => entryNameNorms.has(n));
}

function applyRenamedNameToPortalVaultObject(obj, newName) {
  if (!obj || typeof obj !== 'object' || !newName) {
    return { changed: false, nextObj: obj };
  }
  const cleanNew = String(newName).trim();
  if (!cleanNew) return { changed: false, nextObj: obj };

  // Real CTV vault objects read `hotelName` and `fullHotelName`; update both + `name` (when present)
  // while preserving 100% of id, gid, supplierCode, sheetUrl, prices, periods, history, etc.
  const hasName = obj.name !== undefined;
  const changed = (
    String(obj.hotelName || '').trim() !== cleanNew
    || String(obj.fullHotelName || '').trim() !== cleanNew
    || (hasName && String(obj.name || '').trim() !== cleanNew)
  );
  if (!changed) {
    return { changed: false, nextObj: obj };
  }
  return {
    changed: true,
    nextObj: {
      ...obj,
      hotelName: cleanNew,
      fullHotelName: cleanNew,
      ...(hasName ? { name: cleanNew } : {})
    }
  };
}

function findRenameMatchForPortalVaultEntry(entry, renamedSuppliers = [], docIdHint = '') {
  if (!entry || typeof entry !== 'object' || !Array.isArray(renamedSuppliers) || renamedSuppliers.length === 0) {
    return null;
  }
  const entryIds = new Set(
    [docIdHint, entry.facilityId, entry.catalogHotelId, entry.hotelId, entry.id]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const entryCodes = new Set();
  const entryCodeKeys = new Set();
  for (const rawC of [entry.supplierCode, entry.shortSupplierCode, entry.code]) {
    const up = String(rawC || '').trim().toUpperCase();
    if (!up) continue;
    entryCodes.add(up);
    const ck = canonicalSupplierCodeKey(up);
    if (ck) entryCodeKeys.add(ck);
  }
  const entryNameNorms = collectPortalVaultEntryNameNorms(entry);

  const canAcceptMatch = (r) => {
    if (!r || !r.newName) return false;
    // Backfill candidates (`requireOldNameInVault: true`) ONLY match when portal_vault still holds an old name!
    if (r.requireOldNameInVault === true) {
      return doesPortalVaultEntryCarryOldName(entry, r);
    }
    return true;
  };

  for (const r of renamedSuppliers) {
    const rIds = [r.facilityId, r.catalogHotelId].map((v) => String(v || '').trim().toLowerCase()).filter(Boolean);
    if (rIds.some((id) => entryIds.has(id)) && canAcceptMatch(r)) return r;
  }
  for (const r of renamedSuppliers) {
    const rCodes = [r.supplierCode, r.shortSupplierCode].map((v) => String(v || '').trim().toUpperCase()).filter(Boolean);
    const codeHit = rCodes.some((rc) => {
      if (entryCodes.has(rc)) return true;
      const ck = canonicalSupplierCodeKey(rc);
      return Boolean(ck && entryCodeKeys.has(ck));
    });
    if (codeHit && canAcceptMatch(r)) return r;
  }
  if (entryNameNorms.size > 0) {
    for (const r of renamedSuppliers) {
      if (doesPortalVaultEntryCarryOldName(entry, r) && canAcceptMatch(r)) return r;
    }
  }
  return null;
}

/**
 * v6.11.98 (Mục 11c): Zero-Wipe sync of renamed suppliers (e.g. Azerai -> Ke Ga Bay Resort & Spa,
 * La Residence Hotel & Spa) into CTV portal_vault/{vaultKey}/meta/index (itemsJson) and
 * portal_vault/{vaultKey}/hotels/{facilityId} (productJson) updating hotelName, fullHotelName & name
 * while preserving 100% of id/gid/supplierCode/sheetUrl/prices/periods/history, then bump
 * catalog_edge_epoch:v1 and invalidate Cloudflare Public Edge Caches.
 */
async function syncRenamedSuppliersToPortalVault({
  env,
  saToken,
  renamedSuppliers = [],
  nowIso,
  fetcher = fetch,
  edgeCache = null
}) {
  const result = {
    attempted: false,
    updatedIndexCount: 0,
    updatedHotelsCount: 0,
    updatedHotelIds: [],
    edgeEpoch: '',
    skippedReason: ''
  };
  if (!Array.isArray(renamedSuppliers) || renamedSuppliers.length === 0) {
    result.skippedReason = 'NO_RENAMED_SUPPLIERS';
    return result;
  }
  const vaultKey = String(env?.CTV_VAULT_KEY || '').trim();
  if (!vaultKey) {
    result.skippedReason = 'NO_VAULT_KEY';
    return result;
  }
  result.attempted = true;

  const metaCol = `portal_vault/${encodeURIComponent(vaultKey)}/meta`;
  const hotelsCol = `portal_vault/${encodeURIComponent(vaultKey)}/hotels`;
  const candidateHotelIds = new Set();
  for (const r of renamedSuppliers) {
    const fId = cleanOpsDocId(r.facilityId || '', 96);
    const cId = cleanOpsDocId(r.catalogHotelId || '', 96);
    if (fId) candidateHotelIds.add(fId);
    if (cId) candidateHotelIds.add(cId);
  }

  let indexDoc = null;
  let nextIndexDoc = null;
  let stampDoc = null;
  try {
    [indexDoc, stampDoc] = await Promise.all([
      fsGetDoc(env, saToken, metaCol, 'index', fetcher).catch(() => null),
      fsGetDoc(env, saToken, metaCol, 'stamp', fetcher).catch(() => null)
    ]);
  } catch {
    result.skippedReason = 'VAULT_READ_FAILED';
    return result;
  }

  if (indexDoc?.data && typeof indexDoc.data.itemsJson === 'string' && indexDoc.data.itemsJson.trim()) {
    let parsed = null;
    try {
      parsed = JSON.parse(indexDoc.data.itemsJson);
    } catch {
      parsed = null;
    }
    const isArrRoot = Array.isArray(parsed);
    const arrKey = !isArrRoot && parsed && typeof parsed === 'object'
      ? (Array.isArray(parsed.items) ? 'items' : (Array.isArray(parsed.hotels) ? 'hotels' : ''))
      : '';
    const sourceList = isArrRoot ? parsed : (arrKey ? parsed[arrKey] : null);

    // Zero-Wipe guard: ONLY rewrite itemsJson if parsed into a valid non-empty array!
    if (Array.isArray(sourceList) && sourceList.length > 0) {
      let changedCount = 0;
      const nextList = sourceList.map((item) => {
        if (!item || typeof item !== 'object') return item;
        const match = findRenameMatchForPortalVaultEntry(item, renamedSuppliers);
        if (!match || !match.newName) return item;
        for (const rawHid of [item.id, item.facilityId, item.hotelId, item.catalogHotelId]) {
          const matchedHid = cleanOpsDocId(rawHid || '', 96);
          if (matchedHid) candidateHotelIds.add(matchedHid);
        }
        const applied = applyRenamedNameToPortalVaultObject(item, match.newName);
        if (!applied.changed) return item;
        changedCount += 1;
        return applied.nextObj;
      });

      if (changedCount > 0 && nextList.length === sourceList.length) {
        const nextPayload = isArrRoot ? nextList : { ...parsed, [arrKey]: nextList };
        result.updatedIndexCount = changedCount;
        nextIndexDoc = {
          ...indexDoc.data,
          itemsJson: JSON.stringify(nextPayload),
          updatedAt: nowIso,
          revision: nowIso
        };
      }
    }
  }

  const stagedHotelUpdates = [];
  const hotelIdsToCheck = Array.from(candidateHotelIds).slice(0, 40);
  for (const hotelId of hotelIdsToCheck) {
    const hotelDoc = await fsGetDoc(env, saToken, hotelsCol, hotelId, fetcher).catch(() => null);
    if (!hotelDoc?.data || typeof hotelDoc.data.productJson !== 'string' || !hotelDoc.data.productJson.trim()) {
      continue;
    }
    let parsedProd = null;
    try {
      parsedProd = JSON.parse(hotelDoc.data.productJson);
    } catch {
      parsedProd = null;
    }
    // Zero-Wipe guard: ONLY rewrite productJson if parsed into a valid non-empty plain object!
    if (!parsedProd || typeof parsedProd !== 'object' || Array.isArray(parsedProd) || Object.keys(parsedProd).length === 0) {
      continue;
    }
    const match = findRenameMatchForPortalVaultEntry(parsedProd, renamedSuppliers, hotelId);
    if (!match || !match.newName) continue;

    const appliedProd = applyRenamedNameToPortalVaultObject(parsedProd, match.newName);
    const docHotelNameChanged = hotelDoc.data.hotelName !== undefined && String(hotelDoc.data.hotelName || '').trim() !== match.newName;
    const docFullHotelNameChanged = hotelDoc.data.fullHotelName !== undefined && String(hotelDoc.data.fullHotelName || '').trim() !== match.newName;
    const docNameChanged = hotelDoc.data.name !== undefined && String(hotelDoc.data.name || '').trim() !== match.newName;
    if (!appliedProd.changed && !docHotelNameChanged && !docFullHotelNameChanged && !docNameChanged) continue;

    stagedHotelUpdates.push({
      hotelId,
      nextDoc: {
        ...hotelDoc.data,
        productJson: JSON.stringify(appliedProd.nextObj),
        ...(hotelDoc.data.hotelName !== undefined ? { hotelName: match.newName } : {}),
        ...(hotelDoc.data.fullHotelName !== undefined ? { fullHotelName: match.newName } : {}),
        ...(hotelDoc.data.name !== undefined ? { name: match.newName } : {}),
        updatedAt: nowIso,
        revision: nowIso
      }
    });
  }

  if (nextIndexDoc || stagedHotelUpdates.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      if (nextIndexDoc) {
        tx.set(metaCol, 'index', nextIndexDoc);
      }
      for (const h of stagedHotelUpdates) {
        tx.set(hotelsCol, h.hotelId, h.nextDoc);
      }
      if (stampDoc?.data && typeof stampDoc.data === 'object' && Object.keys(stampDoc.data).length > 0) {
        tx.set(metaCol, 'stamp', {
          ...stampDoc.data,
          updatedAt: nowIso,
          revision: nowIso
        });
      }
    }, { fetcher });

    result.updatedHotelIds = stagedHotelUpdates.map((h) => h.hotelId);
    result.updatedHotelsCount = result.updatedHotelIds.length;
    const [edgeEpoch] = await Promise.all([
      bumpCatalogEdgeEpoch(env?.TT_SEC_KV, Date.now()),
      invalidatePublicEdgeCaches({
        edgeCache,
        vaultKey,
        allIndex: true,
        allHotels: true
      })
    ]);
    result.edgeEpoch = String(edgeEpoch || '');
  } else {
    result.skippedReason = 'NO_MATCHING_VAULT_CHANGES';
  }

  return result;
}

async function handleSyncEmailNccFromSheet(env, saToken, actor, body, fetcher, corsHeaders, edgeCache = null) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder / Quản trị / Phòng Sản phẩm mới được đồng bộ Email NCC từ Sheet.' },
      403,
      corsHeaders
    );
  }

  const dryRun = body?.dryRun === true;
  const backfillPortalVaultRenamed = body?.backfillPortalVaultRenamed === true;
  const skipSheetRead = backfillPortalVaultRenamed && body?.skipSheetRead === true;
  const sheetId = resolveSupplierMasterSheetId(env, body?.sheetId || SERVICE_SUPPLIER_MASTER_SHEET_ID);
  let emailTabTitle = SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.title;
  let emailValues = Array.isArray(body?.emailNccValues) ? body.emailNccValues : (skipSheetRead ? [] : null);

  if (!emailValues) {
    const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: true });
    try {
      const metaRes = await fetcher(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets.properties(sheetId,title)`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (metaRes?.ok) {
        const meta = await metaRes.json().catch(() => null);
        emailTabTitle = resolveTabTitleByGid(meta, SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.gid, emailTabTitle);
      }
    } catch {
      // keep canonical title
    }
    const safeEm = emailTabTitle.replace(/'/g, "''");
    const rRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`'${safeEm}'!A3:I2000`)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!rRes || !rRes.ok) {
      return jsonResponse({ ok: false, error: 'EMAIL_SHEET_READ_FAILED', upstreamStatus: rRes?.status || 502 }, 502, corsHeaders);
    }
    const rJson = await rRes.json().catch(() => null);
    emailValues = Array.isArray(rJson?.values) ? rJson.values : [];
  }

  const [allDocs, facilityDocs] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 500, maxDocs: 2000, maxPages: 6 }, fetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.FACILITIES, { pageSize: 500, maxDocs: 2000, maxPages: 6 }, fetcher).catch(() => [])
  ]);
  const { byCode, facilityOwnerById, byUniqueTtksId } = buildSupplierEmailLookupMaps(allDocs, facilityDocs);

  const nowIso = new Date().toISOString();
  const updatesByCode = new Map();
  const renamedSuppliers = [];
  const skippedMismatch = [];

  for (let i = 1; i < emailValues.length; i += 1) {
    const r = Array.isArray(emailValues[i]) ? emailValues[i] : [];
    const code = cleanOpsDocId(String(r[0] || '').trim().toUpperCase(), 40).toUpperCase();
    const ttksId = sanitizeOpsText(r[7] || '', 64);
    const fid = cleanOpsDocId(String(r[8] || '').trim(), 96);
    if (!code && !fid) continue;

    let match = resolveSupplierEmailMatch({
      row: { inputCode: code, facilityId: fid, ttksId },
      byCode,
      facilityOwnerById,
      byUniqueTtksId
    });
    if (!match.ok && match.reason === 'UNKNOWN_SUPPLIER_CODE_NO_AUTOCREATE' && fid) {
      const facFallback = resolveSupplierEmailMatch({
        row: { inputCode: '', facilityId: fid, ttksId },
        byCode,
        facilityOwnerById,
        byUniqueTtksId
      });
      if (facFallback.ok && facFallback.doc) {
        match = facFallback;
      }
    }
    if (!match.ok || !match.doc || match.doc.active === false) {
      skippedMismatch.push({
        rowNumber: 3 + i,
        code,
        fid,
        ...(match.expectedFacilityId ? { webFid: match.expectedFacilityId } : {}),
        reason: match.reason === 'FACILITY_ID_MISMATCH' ? 'ID_MISMATCH' : (match.reason || 'CODE_NOT_FOUND')
      });
      continue;
    }

    const cur = match.doc;
    const canonicalCode = cleanOpsDocId(cur.supplierCode || '', 40).toUpperCase();
    if (!canonicalCode) continue;

    const rawSheetName = sanitizeOpsText(r[1] || '', 160);
    const curName = sanitizeOpsText(cur.name || cur.supplierName || '', 160);
    const nextName = (rawSheetName && foldVi(rawSheetName).replace(/[^a-z0-9]+/g, '') !== 'tencoso' && foldVi(rawSheetName).replace(/[^a-z0-9]+/g, '') !== 'tenkhachsan')
      ? rawSheetName
      : curName;
    const sameName = !nextName || (curName === nextName && sanitizeOpsText(cur.supplierName || '', 160) === nextName);

    const sanitized = sanitizeSupplierBookingToAndCc(r[4] || '', r[5] || '');
    const nextTo = sanitized.to;
    const nextCc = sanitized.ccList;
    const nextCcText = sanitized.ccText;
    const rawStatus = sanitizeOpsText(r[6] || '', 80);
    const isVerified = Boolean(nextTo && isAutoFillEligibleSupplierEmailStatus(rawStatus));
    const nextStatus = canonicalizeSupplierEmailStatus(rawStatus, nextTo);

    const curTo = String(cur.bookingEmail || '').trim().toLowerCase();
    const curCc = Array.isArray(cur.bookingCcEmails)
      ? cur.bookingCcEmails.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
      : [];
    const sameCc = curCc.length === nextCc.length && curCc.every((v, idx) => v === nextCc[idx]);
    const sameCcText = String(cur.bookingCc ?? cur.bookingCcText ?? '').trim() === nextCcText;
    const sameStatus = Boolean(cur.emailVerified === isVerified) && String(cur.emailVerifiedStatus || '').trim() === nextStatus;

    if (curTo === nextTo && sameCc && sameCcText && sameStatus && sameName) continue;

    const prevNames = Array.isArray(cur.previousNames) ? [...cur.previousNames] : [];
    const nameChanged = Boolean(curName && nextName && curName !== nextName);
    if (nameChanged && !prevNames.includes(curName)) {
      prevNames.push(curName);
    }
    if (nameChanged) {
      renamedSuppliers.push({
        supplierCode: canonicalCode,
        shortSupplierCode: cleanOpsDocId(cur.shortSupplierCode || '', 40).toUpperCase(),
        facilityId: cleanOpsDocId(cur.facilityId || fid || '', 96),
        catalogHotelId: cleanOpsDocId(cur.catalogHotelId || '', 96),
        oldName: curName,
        newName: nextName,
        previousNames: prevNames.slice(-10),
        requireOldNameInVault: false
      });
    }

    updatesByCode.set(canonicalCode, {
      supplierCode: canonicalCode,
      nextDoc: {
        ...cur,
        supplierCode: canonicalCode,
        ...(nextName ? { name: nextName, supplierName: nextName } : {}),
        ...(prevNames.length > 0 ? { previousNames: prevNames.slice(-10) } : {}),
        bookingEmail: nextTo,
        bookingCc: nextCcText,
        bookingCcText: nextCcText,
        bookingCcEmails: nextCc,
        emailVerified: isVerified,
        emailVerifiedStatus: nextStatus,
        emailStatus: nextStatus,
        emailVerifiedBy: isVerified ? (cur.emailVerifiedBy || actor.email || 'sheet_email_sync') : '',
        emailVerifiedAt: isVerified ? (cur.emailVerifiedAt || nowIso) : '',
        updatedBy: actor.email || '',
        updatedAt: nowIso
      }
    });
  }

  // Reconcile already-renamed suppliers in `ops_suppliers` (non-empty `previousNames` or known Azerai rebrands)
  // so `portal_vault` is NOT skipped with NO_RENAMED_SUPPLIERS when `ops_suppliers` already holds the new names.
  // Strictly gated by `requireOldNameInVault: true` so unrelated NCCs are NEVER touched.
  const portalVaultRenameCandidates = [...renamedSuppliers];
  const seenCandidateCodes = new Set(renamedSuppliers.map((r) => r.supplierCode));
  for (const d of (Array.isArray(allDocs) ? allDocs : [])) {
    const cur = d?.data || {};
    if (cur.isAliasRedirect === true || cur.active === false) continue;
    const canonicalCode = cleanOpsDocId(d?.id || cur.supplierCode || '', 40).toUpperCase();
    if (!canonicalCode || seenCandidateCodes.has(canonicalCode)) continue;
    const curName = sanitizeOpsText(cur.name || cur.supplierName || '', 160);
    if (!curName) continue;
    const storedPrevNames = Array.isArray(cur.previousNames)
      ? cur.previousNames.map((n) => sanitizeOpsText(n || '', 160)).filter(Boolean)
      : [];
    const curNameNorm = normalizeCatalogMatchName(curName);
    const knownOldNames = KNOWN_REBRAND_OLD_NAMES_BY_NEW_NORM[curNameNorm] || [];
    const combinedPrevNames = Array.from(new Set([...storedPrevNames, ...knownOldNames]));
    if (combinedPrevNames.length === 0) continue;

    seenCandidateCodes.add(canonicalCode);
    portalVaultRenameCandidates.push({
      supplierCode: canonicalCode,
      shortSupplierCode: cleanOpsDocId(cur.shortSupplierCode || '', 40).toUpperCase(),
      facilityId: cleanOpsDocId(cur.facilityId || '', 96),
      catalogHotelId: cleanOpsDocId(cur.catalogHotelId || '', 96),
      oldName: combinedPrevNames[0],
      newName: curName,
      previousNames: combinedPrevNames.slice(-10),
      requireOldNameInVault: true
    });
  }

  const updates = Array.from(updatesByCode.values());

  let portalVaultSync = {
    attempted: false,
    updatedIndexCount: 0,
    updatedHotelsCount: 0,
    updatedHotelIds: [],
    edgeEpoch: '',
    skippedReason: dryRun ? 'DRY_RUN' : 'NO_RENAMED_SUPPLIERS'
  };

  if (!dryRun && updates.length > 0) {
    // Commit in batches of 400 docs per Firestore transaction
    for (let start = 0; start < updates.length; start += 400) {
      const slice = updates.slice(start, start + 400);
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const u of slice) {
          tx.set(OPS_COLLECTIONS.SUPPLIERS, u.supplierCode, u.nextDoc);
        }
        appendOpsAuditInTx(tx, {
          actor,
          action: 'sync_email_ncc_from_sheet',
          entityType: 'supplier_email_sync',
          entityId: sheetId,
          dataEnv: 'live',
          detail: { updatedCount: slice.length, skippedMismatchCount: skippedMismatch.length, renamedCount: renamedSuppliers.length }
        });
      }, { fetcher });
    }
  }

  if (!dryRun && portalVaultRenameCandidates.length > 0) {
    portalVaultSync = await syncRenamedSuppliersToPortalVault({
      env,
      saToken,
      renamedSuppliers: portalVaultRenameCandidates,
      nowIso,
      fetcher,
      edgeCache
    });
  }

  return jsonResponse({
    ok: true,
    dryRun,
    backfillPortalVaultRenamed,
    emailTabTitle,
    updatedCount: updates.length,
    renamedCount: renamedSuppliers.length,
    portalVaultCandidateCount: portalVaultRenameCandidates.length,
    portalVaultUpdatedIndexCount: portalVaultSync.updatedIndexCount,
    portalVaultUpdatedHotels: portalVaultSync.updatedHotelIds.length,
    portalVaultUpdatedHotelIds: portalVaultSync.updatedHotelIds,
    portalVaultSkippedReason: portalVaultSync.skippedReason,
    portalVaultSync,
    skippedMismatchCount: skippedMismatch.length,
    updatedCodes: updates.map((u) => u.supplierCode),
    skippedMismatch,
    syncedAt: nowIso
  }, 200, corsHeaders);
}

/**
 * One-shot sync from tab `COMMIT - VOUCHER - TOP ACCOUNT` (gid=1901000002, cols V/W/X) to Web DB:
 * - Reads ONLY rows where Column W is checked (TRUE).
 * - Matches strictly by Column V (`supplierCode`) against existing `ops_suppliers` docs.
 * - NEVER creates new supplier codes, NEVER deletes old contracts, NEVER unhides `catalogHidden === true` price tabs.
 * - Atomically updates `ops_suppliers`, `portal_public/supplier_memberships`, `portal_public/design`, and `portal_public/stamp` in 1 transaction.
 */
async function handleSyncCommitVoucherTopAccSheet(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder / Quản trị / Phòng Sản phẩm mới được đồng bộ tab Commit - Voucher - Top Account.' },
      403,
      corsHeaders
    );
  }

  const dryRun = body?.dryRun === true;
  const sheetId = resolveSupplierMasterSheetId(env, body?.sheetId || SERVICE_SUPPLIER_MASTER_SHEET_ID);
  let rawValues = Array.isArray(body?.sheetValues) ? body.sheetValues : null;
  let tabTitle = COMMIT_VOUCHER_TOP_ACC_TAB_TITLE;

  if (!rawValues) {
    const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: true });
    try {
      const metaRes = await fetcher(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets.properties(sheetId,title)`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (metaRes?.ok) {
        const meta = await metaRes.json().catch(() => null);
        const found = resolveTabTitleByGid(meta, COMMIT_VOUCHER_TOP_ACC_GID, COMMIT_VOUCHER_TOP_ACC_TAB_TITLE);
        if (found) tabTitle = found;
      }
    } catch {
      // fallback to canonical tabTitle
    }
    const readRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`'${tabTitle}'!A5:X400`)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!readRes || !readRes.ok) {
      const stNum = readRes?.status || 502;
      return jsonResponse(
        { ok: false, error: stNum === 403 || stNum === 404 ? 'SHEET_PERMISSION_REQUIRED' : 'COMMIT_SHEET_READ_FAILED', upstreamStatus: stNum },
        stNum === 403 || stNum === 404 ? stNum : 502,
        corsHeaders
      );
    }
    const readJson = await readRes.json().catch(() => null);
    rawValues = Array.isArray(readJson?.values) ? readJson.values : [];
  }

  const parsedSheet = parseCommitVoucherSheetRowsVwx(rawValues, { startRowNumber: 5 });
  const checkedByCode = new Map(parsedSheet.checkedRows.map((r) => [r.supplierCode, r]));
  const uncheckedByCode = new Map(parsedSheet.uncheckedRows.map((r) => [r.supplierCode, r]));

  const memDocName = fsDocName(env, 'portal_public', PUBLIC_SUPPLIER_MEMBERSHIP_DOC_ID);
  const designDocName = fsDocName(env, 'portal_public', 'design');
  const stampDocName = fsDocName(env, 'portal_public', 'stamp');

  const [allSupDocs, pubBatch, staffProfileDocs] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 500, maxDocs: 2000, maxPages: 6 }, fetcher),
    fsBatchGetDocs(env, saToken, [memDocName, designDocName, stampDocName], null, fetcher).catch(() => null),
    Array.isArray(body?.staffProfiles)
      ? Promise.resolve(body.staffProfiles.map((p) => ({ id: p?.staffId || p?.id || '', data: p })))
      : listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 300, maxDocs: 600, maxPages: 3 }, fetcher).catch(() => [])
  ]);

  const staffProfiles = (Array.isArray(staffProfileDocs) ? staffProfileDocs : [])
    .map((d) => ({ staffId: d?.id || d?.data?.staffId || '', ...(d?.data || {}) }))
    .filter((p) => p && typeof p === 'object');

  const existingByCode = new Map();
  for (const d of (Array.isArray(allSupDocs) ? allSupDocs : [])) {
    const code = cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase();
    if (!code || !d?.data || d.data.isAliasRedirect === true || d.data.active === false) continue;
    existingByCode.set(code, d.data);
  }

  const nowIso = new Date().toISOString();
  const updatedSuppliers = [];
  const unmatchedCodes = [];
  const hiddenPreservedCodes = [];
  const counts = { commit: 0, voucher: 0, top_account: 0, pending_group: 0 };
  const contentOwnerSummary = {
    matchedCount: 0,
    unassignedCount: 0,
    pendingVerificationCount: 0,
    inactiveWarningCount: 0,
    createdStaffProfiles: 0
  };
  const trackContentOwnerStat = (co) => {
    if (co.contentOwnerStatus === 'matched') contentOwnerSummary.matchedCount += 1;
    else if (co.contentOwnerStatus === 'staff_inactive_warning') contentOwnerSummary.inactiveWarningCount += 1;
    else if (co.contentOwnerStatus === 'pending_verification') contentOwnerSummary.pendingVerificationCount += 1;
    else contentOwnerSummary.unassignedCount += 1;
  };
  const hasContentOwnerChanged = (cur, co) => (
    String(cur.contentOwnerRaw || '') !== String(co.contentOwnerRaw || '')
    || String(cur.contentOwnerStaffId || '') !== String(co.contentOwnerStaffId || '')
    || String(cur.contentOwnerName || '') !== String(co.contentOwnerName || '')
    || String(cur.contentOwnerStatus || '') !== String(co.contentOwnerStatus || '')
    || String(cur.contentOwnerStaffStatus || '') !== String(co.contentOwnerStaffStatus || '')
    || String(cur.contentOwnerLabel || '') !== String(co.contentOwnerLabel || '')
    || String(cur.contentOwnerWarning || '') !== String(co.contentOwnerWarning || '')
  );

  for (const row of parsedSheet.checkedRows) {
    const cur = existingByCode.get(row.supplierCode);
    if (!cur) {
      unmatchedCodes.push({ supplierCode: row.supplierCode, rowNumber: row.rowNumber, name: row.sheetHotelName });
      continue;
    }
    const contentOwner = resolveContentOwnerFromStaffProfiles(row.rawContentOwnerH || '', staffProfiles);
    trackContentOwnerStat(contentOwner);
    const keepQuyOm = Boolean(cur.hasQuyOm === true || cur.allotmentEnabled === true || (Array.isArray(cur.fundGroups) && cur.fundGroups.includes('quy_om')));
    const nextFundGroups = [...row.fundGroups, ...(keepQuyOm ? ['quy_om'] : [])];
    const hasPublicAny = row.hasCommit || row.hasVoucher || row.hasTopAccount || row.legacyCommitVoucherPending;
    const nextDoc = {
      ...cur,
      supplierCode: row.supplierCode,
      fundGroups: nextFundGroups,
      hasCommit: row.hasCommit,
      hasVoucher: row.hasVoucher,
      hasTopAccount: row.hasTopAccount,
      hasQuyOm: keepQuyOm,
      allotmentEnabled: keepQuyOm,
      hasCommitVoucher: hasPublicAny,
      legacyCommitVoucherPending: row.legacyCommitVoucherPending,
      ctvCommitTabVisible: true,
      ...contentOwner,
      contentOwnerSyncedAt: nowIso,
      commitSheetSyncedAt: nowIso,
      updatedBy: actor.email || '',
      updatedAt: nowIso
    };
    if (cur.catalogHidden === true) {
      hiddenPreservedCodes.push(row.supplierCode);
    }
    if (row.hasCommit) counts.commit += 1;
    if (row.hasVoucher) counts.voucher += 1;
    if (row.hasTopAccount) counts.top_account += 1;
    if (row.legacyCommitVoucherPending) counts.pending_group += 1;
    updatedSuppliers.push(nextDoc);
  }

  // Also clear public Commit/Voucher/TopAcc flags on existing suppliers explicitly marked W=FALSE on Sheet
  // and sync Column H (contentOwner) even when W=FALSE if contentOwner changed.
  const clearedSuppliers = [];
  const contentOwnerOnlySuppliers = [];
  for (const row of parsedSheet.uncheckedRows) {
    const cur = existingByCode.get(row.supplierCode);
    if (!cur) continue;
    const contentOwner = resolveContentOwnerFromStaffProfiles(row.rawContentOwnerH || '', staffProfiles);
    trackContentOwnerStat(contentOwner);
    const hadAny = cur.hasCommit === true || cur.hasVoucher === true || cur.hasTopAccount === true || cur.legacyCommitVoucherPending === true;
    const ownerChanged = hasContentOwnerChanged(cur, contentOwner) && Boolean(row.rawContentOwnerH || cur.contentOwnerRaw);
    if (!hadAny && !ownerChanged) continue;
    const keepQuyOm = Boolean(cur.hasQuyOm === true || cur.allotmentEnabled === true || (Array.isArray(cur.fundGroups) && cur.fundGroups.includes('quy_om')));
    const nextDoc = {
      ...cur,
      supplierCode: row.supplierCode,
      ...(hadAny ? {
        fundGroups: keepQuyOm ? ['quy_om'] : [],
        hasCommit: false,
        hasVoucher: false,
        hasTopAccount: false,
        hasQuyOm: keepQuyOm,
        allotmentEnabled: keepQuyOm,
        hasCommitVoucher: false,
        legacyCommitVoucherPending: false,
        ctvCommitTabVisible: false
      } : {}),
      ...contentOwner,
      contentOwnerSyncedAt: nowIso,
      commitSheetSyncedAt: nowIso,
      updatedBy: actor.email || '',
      updatedAt: nowIso
    };
    if (hadAny) clearedSuppliers.push(nextDoc);
    else contentOwnerOnlySuppliers.push(nextDoc);
  }

  const allMutated = [...updatedSuppliers, ...clearedSuppliers, ...contentOwnerOnlySuppliers];

  if (!dryRun && allMutated.length > 0) {
    let existingMem = (pubBatch instanceof Map && pubBatch.get(memDocName)?.exists)
      ? pubBatch.get(memDocName).data
      : ((await fsGetDoc(env, saToken, 'portal_public', PUBLIC_SUPPLIER_MEMBERSHIP_DOC_ID, fetcher).catch(() => null))?.data || {});
    let rawDesign = (pubBatch instanceof Map && pubBatch.get(designDocName)?.exists)
      ? pubBatch.get(designDocName).data
      : ((await fsGetDoc(env, saToken, 'portal_public', 'design', fetcher).catch(() => null))?.data || null);
    const existingStamp = (pubBatch instanceof Map && pubBatch.get(stampDocName)?.exists)
      ? pubBatch.get(stampDocName).data
      : ((await fsGetDoc(env, saToken, 'portal_public', 'stamp', fetcher).catch(() => null))?.data || {});

    let parsedDesign = null;
    let designStoredAsJson = false;
    if (rawDesign && typeof rawDesign === 'object') {
      if (typeof rawDesign.json === 'string' && rawDesign.json.trim()) {
        try {
          parsedDesign = JSON.parse(rawDesign.json);
          designStoredAsJson = true;
        } catch {
          parsedDesign = {};
        }
      } else {
        parsedDesign = { ...rawDesign };
      }
    }

    let nextMemDoc = existingMem;
    let lastStampPatch = { supplierMembershipsUpdatedAt: nowIso };
    let designChanged = false;

    for (const supDoc of allMutated) {
      const proj = buildPublicSupplierMembershipsProjection(nextMemDoc, supDoc, { nowIso });
      nextMemDoc = proj.membershipsDoc;
      lastStampPatch = proj.stampPatch;
      if (parsedDesign && (supDoc.facilityId || supDoc.catalogHotelId)) {
        const isCleared = uncheckedByCode.has(supDoc.supplierCode) && !checkedByCode.has(supDoc.supplierCode);
        const merged = mergePortalDesignFundGroups(parsedDesign, supDoc, {
          explicitPublicClear: isCleared,
          includePendingOnCtv: supDoc.legacyCommitVoucherPending === true && supDoc.ctvCommitTabVisible === true,
          nowIso,
          actorEmail: actor.email || ''
        });
        if (merged.changed) {
          parsedDesign = merged.design;
          designChanged = true;
        }
      }
    }

    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const supDoc of allMutated) {
        tx.set(OPS_COLLECTIONS.SUPPLIERS, supDoc.supplierCode, supDoc);
      }
      tx.set('portal_public', PUBLIC_SUPPLIER_MEMBERSHIP_DOC_ID, nextMemDoc);
      if (designChanged && parsedDesign) {
        if (designStoredAsJson || !rawDesign?.voucherCatalog) {
          tx.set('portal_public', 'design', {
            ...(rawDesign || {}),
            updatedAt: nowIso,
            json: JSON.stringify(parsedDesign)
          });
        } else {
          tx.set('portal_public', 'design', {
            ...parsedDesign,
            updatedAt: nowIso
          });
        }
      }
      tx.set('portal_public', 'stamp', {
        ...(existingStamp && typeof existingStamp === 'object' ? existingStamp : {}),
        ...lastStampPatch
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'sync_commit_voucher_top_acc_sheet',
        entityType: 'supplier_commit_groups_sync',
        entityId: sheetId,
        dataEnv: 'live',
        detail: {
          tabTitle,
          checkedSheetRows: parsedSheet.checkedRows.length,
          updatedCount: updatedSuppliers.length,
          clearedCount: clearedSuppliers.length,
          unmatchedCount: unmatchedCodes.length,
          hiddenPreservedCount: hiddenPreservedCodes.length,
          counts
        }
      });
    }, { fetcher });
  }

  return jsonResponse({
    ok: true,
    dryRun,
    tabTitle,
    gid: COMMIT_VOUCHER_TOP_ACC_GID,
    checkedSheetRows: parsedSheet.checkedRows.length,
    uncheckedSheetRows: parsedSheet.uncheckedRows.length,
    updatedCount: updatedSuppliers.length,
    clearedCount: clearedSuppliers.length,
    contentOwnerOnlyUpdatedCount: contentOwnerOnlySuppliers.length,
    unmatchedCount: unmatchedCodes.length,
    unmatchedCodes,
    hiddenPreservedCount: hiddenPreservedCodes.length,
    hiddenPreservedCodes,
    counts,
    contentOwnerSummary,
    createdNewSuppliers: 0,
    createdStaffProfiles: 0,
    deletedContracts: 0,
    syncedAt: nowIso
  }, 200, corsHeaders);
}

/**
 * M35.01 Auto 30-min TTL Read-Through Supplier Phone Sync helper (`ops_meta/supplier_phone_sync_state`).
 * - Skips automatically when `hasInlineCatalog === true`, `skipReadThrough === true`, or SA credentials are absent.
 * - Uses 30-min TTL (`SUPPLIER_PHONE_TTL_MS`) and 10-min error cooldown (`SUPPLIER_PHONE_ERROR_COOLDOWN_MS`).
 * - Reads KS TOÀN QUỐC (`A5:T1000`), COMMIT - VOUCHER - TOP ACCOUNT (`A5:X400`), KHÁCH SẠN KHÁC (`A5:I400`) in 1 `values:batchGet`.
 * - Applies updates in-memory immediately and persists to `ops_suppliers` + `ops_meta/supplier_phone_sync_state`.
 * - Fail-Closed & Zero-Wipe: NEVER throws, NEVER fails handleList, NEVER wipes existing Web phones on Sheets 403/404/5xx.
 * - Security: ONLY surfaces public `serviceAccountEmail`, NEVER private key or bearer tokens.
 */
export async function maybeReadThroughSyncSupplierPhones(env, saToken, suppliersList = [], fetcher = fetch, opts = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {};
  const safeOpts = opts && typeof opts === 'object' ? opts : {};
  const nowMs = Number.isFinite(Number(safeOpts.nowMs)) ? Number(safeOpts.nowMs) : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const serviceAccountEmail = sanitizeOpsText(safeEnv.FB_SA_CLIENT_EMAIL || '', 160);
  const hasSaCreds = Boolean(String(safeEnv.FB_SA_CLIENT_EMAIL || '').trim() && String(safeEnv.FB_SA_PRIVATE_KEY || '').trim());

  let sheetId = '';
  try {
    sheetId = resolveSupplierMasterSheetId(safeEnv, {
      supplierMasterSheetId: safeOpts.sheetId || SERVICE_SUPPLIER_MASTER_SHEET_ID
    });
  } catch {
    return {
      synced: false,
      appliedUpdates: [],
      phoneSyncMeta: {
        status: 'sheet_error',
        lastErrorStatus: 403,
        lastErrorAt: nowIso,
        lastSyncedAt: '',
        sheetId: '',
        serviceAccountEmail,
        errorMessage: 'Mã Google Sheet nằm trong danh sách cấm truy cập (Fail-Closed).',
        zeroWipeProtected: true
      }
    };
  }

  if (safeOpts.hasInlineCatalog === true || safeOpts.skipReadThrough === true) {
    return {
      synced: false,
      appliedUpdates: [],
      phoneSyncMeta: {
        status: 'skipped',
        reason: safeOpts.hasInlineCatalog === true ? 'inline_catalog' : 'skip_read_through',
        lastErrorStatus: 0,
        lastErrorAt: '',
        lastSyncedAt: '',
        sheetId,
        serviceAccountEmail
      }
    };
  }

  if (!hasSaCreds) {
    return {
      synced: false,
      appliedUpdates: [],
      phoneSyncMeta: {
        status: 'skipped',
        reason: 'missing_sa_credentials',
        lastErrorStatus: 0,
        lastErrorAt: '',
        lastSyncedAt: '',
        sheetId,
        serviceAccountEmail
      }
    };
  }

  if (!sheetId || (await isForbiddenTargetSheetId(sheetId))) {
    return {
      synced: false,
      appliedUpdates: [],
      phoneSyncMeta: {
        status: 'sheet_error',
        lastErrorStatus: 403,
        lastErrorAt: nowIso,
        lastSyncedAt: '',
        sheetId: '',
        serviceAccountEmail,
        errorMessage: 'Mã Google Sheet không hợp lệ hoặc nằm trong danh sách cấm (Fail-Closed).',
        zeroWipeProtected: true
      }
    };
  }

  let meta = null;
  if (safeOpts.metaDoc && safeOpts.metaDoc.loaded === true) {
    meta = safeOpts.metaDoc.data && typeof safeOpts.metaDoc.data === 'object' ? safeOpts.metaDoc.data : null;
  } else {
    const loadedDoc = await fsGetDoc(
      safeEnv,
      saToken,
      SUPPLIER_PHONE_SYNC_META_COLLECTION,
      SUPPLIER_PHONE_SYNC_META_DOC_ID,
      fetcher
    ).catch(() => null);
    meta = loadedDoc?.data && typeof loadedDoc.data === 'object' ? loadedDoc.data : null;
  }

  const forceRefresh = safeOpts.forceRefresh === true;
  const lastSyncedAt = String(meta?.lastSyncedAt || '').trim();
  const lastSyncedMs = lastSyncedAt ? Date.parse(lastSyncedAt) : 0;
  const lastErrorAt = String(meta?.lastErrorAt || '').trim();
  const lastErrorMs = lastErrorAt ? Date.parse(lastErrorAt) : 0;
  const prevErrorStatus = Number(meta?.lastErrorStatus || 0) || 0;

  const isCacheFresh = !forceRefresh
    && lastSyncedMs > 0
    && Number.isFinite(lastSyncedMs)
    && (nowMs - lastSyncedMs) >= 0
    && (nowMs - lastSyncedMs) < SUPPLIER_PHONE_TTL_MS;

  if (isCacheFresh) {
    return {
      synced: false,
      appliedUpdates: [],
      phoneSyncMeta: {
        status: 'cached',
        lastSyncedAt,
        lastErrorStatus: 0,
        lastErrorAt: '',
        updatedCount: Number(meta?.lastUpdatedCount || 0) || 0,
        sheetId,
        serviceAccountEmail,
        ttlMs: SUPPLIER_PHONE_TTL_MS
      }
    };
  }

  const inErrorCooldown = !forceRefresh
    && lastErrorMs > 0
    && Number.isFinite(lastErrorMs)
    && (nowMs - lastErrorMs) >= 0
    && (nowMs - lastErrorMs) < SUPPLIER_PHONE_ERROR_COOLDOWN_MS;

  if (inErrorCooldown) {
    return {
      synced: false,
      appliedUpdates: [],
      phoneSyncMeta: {
        status: 'sheet_error',
        cooldownActive: true,
        lastSyncedAt,
        lastErrorStatus: prevErrorStatus || 502,
        lastErrorAt,
        sheetId,
        serviceAccountEmail,
        errorMessage: sanitizeOpsText(meta?.lastErrorMessage || '', 240),
        cooldownMs: SUPPLIER_PHONE_ERROR_COOLDOWN_MS,
        zeroWipeProtected: true
      }
    };
  }

  const persistErrorState = async (errStatus, errMsg) => {
    const errMetaDoc = {
      ...(meta && typeof meta === 'object' ? meta : {}),
      sheetId,
      serviceAccountEmail,
      lastSyncedAt,
      lastErrorStatus: errStatus,
      lastErrorAt: nowIso,
      lastErrorMessage: sanitizeOpsText(errMsg || '', 240),
      updatedAt: nowIso
    };
    await runFirestoreTransaction(safeEnv, saToken, async (tx) => {
      tx.set(SUPPLIER_PHONE_SYNC_META_COLLECTION, SUPPLIER_PHONE_SYNC_META_DOC_ID, errMetaDoc);
    }, { fetcher }).catch(() => null);
    return {
      synced: false,
      appliedUpdates: [],
      phoneSyncMeta: {
        status: 'sheet_error',
        cooldownActive: false,
        lastSyncedAt,
        lastErrorStatus: errStatus,
        lastErrorAt: nowIso,
        sheetId,
        serviceAccountEmail,
        errorMessage: sanitizeOpsText(errMsg || '', 240),
        zeroWipeProtected: true
      }
    };
  };

  try {
    const sheetsToken = await resolveSheetsTokenForRead(safeEnv, saToken, fetcher, { readonly: true });
    const safeKs = KS_TOAN_QUOC_TAB_SPEC.title.replace(/'/g, "''");
    const safeCommit = COMMIT_VOUCHER_TOP_ACC_TAB_TITLE.replace(/'/g, "''");
    const safeKsKhac = KHACH_SAN_KHAC_TAB_TITLE.replace(/'/g, "''");
    const ranges = [
      `'${safeKs}'!A5:T1000`,
      `'${safeCommit}'!A5:X400`,
      `'${safeKsKhac}'!A5:I400`
    ];
    const readParams = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
    const readRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?${readParams}&valueRenderOption=FORMATTED_VALUE`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${sheetsToken}` }
      }
    );

    if (!readRes || !readRes.ok) {
      const errStatus = Number(readRes?.status) || 502;
      const errMsg = errStatus === 403
        ? `Tài khoản dịch vụ ${serviceAccountEmail || '(chưa cấu hình)'} chưa có quyền đọc Google Sheet Nguồn hàng (${sheetId}); giữ nguyên SĐT hiện có trên Web.`
        : (errStatus === 404
          ? `Không tìm thấy Google Sheet Nguồn hàng (${sheetId}) hoặc sai tên tab; giữ nguyên SĐT hiện có trên Web.`
          : `Google Sheets API trả lỗi HTTP ${errStatus}; giữ nguyên SĐT hiện có trên Web.`);
      return await persistErrorState(errStatus, errMsg);
    }

    const readJson = await readRes.json().catch(() => null);
    const vr = Array.isArray(readJson?.valueRanges) ? readJson.valueRanges : [];
    if (vr.length === 0) {
      return {
        synced: false,
        appliedUpdates: [],
        phoneSyncMeta: {
          status: 'cached',
          lastSyncedAt,
          lastErrorStatus: 0,
          lastErrorAt: '',
          updatedCount: 0,
          sheetId,
          serviceAccountEmail,
          zeroWipeProtected: true
        }
      };
    }

    const ksValues = Array.isArray(vr[0]?.values) ? vr[0].values : [];
    const commitValues = Array.isArray(vr[1]?.values) ? vr[1].values : [];
    const ksKhacValues = Array.isArray(vr[2]?.values) ? vr[2].values : [];

    const plan = planSupplierPhonesThreeTierSync({
      suppliers: Array.isArray(suppliersList) ? suppliersList : [],
      ksValues,
      commitValues,
      ksKhacValues,
      nowIso
    });

    // Apply updates in-memory IMMEDIATELY to suppliersList
    if (plan.updates.length > 0 && Array.isArray(suppliersList)) {
      const updatesByCode = new Map(plan.updates.map((u) => [u.supplierCode, u.nextDoc]));
      for (const item of suppliersList) {
        if (!item || typeof item !== 'object') continue;
        const code = cleanOpsDocId(item.supplierCode || item.id || '', 40).toUpperCase();
        if (code && updatesByCode.has(code)) {
          Object.assign(item, updatesByCode.get(code));
        }
      }
    }

    const nextMetaDoc = {
      sheetId,
      serviceAccountEmail,
      lastSyncedAt: nowIso,
      lastUpdatedCount: plan.updates.length,
      lastEvaluatedCount: plan.summary.evaluatedCount,
      lastPreservedWebPhoneCount: plan.summary.preservedWebPhoneCount,
      lastErrorStatus: 0,
      lastErrorAt: '',
      lastErrorMessage: '',
      updatedAt: nowIso
    };

    // Persist durable updates to ops_suppliers + ops_meta/supplier_phone_sync_state
    if (plan.updates.length > 0) {
      for (let start = 0; start < plan.updates.length; start += 400) {
        const slice = plan.updates.slice(start, start + 400);
        const isLastSlice = (start + 400) >= plan.updates.length;
        await runFirestoreTransaction(safeEnv, saToken, async (tx) => {
          for (const u of slice) {
            tx.set(OPS_COLLECTIONS.SUPPLIERS, u.supplierCode, {
              ...u.nextDoc,
              updatedBy: 'system:phone_read_through',
              updatedAt: nowIso
            });
          }
          if (isLastSlice) {
            tx.set(SUPPLIER_PHONE_SYNC_META_COLLECTION, SUPPLIER_PHONE_SYNC_META_DOC_ID, nextMetaDoc);
          }
        }, { fetcher }).catch(() => null);
      }
    } else {
      await runFirestoreTransaction(safeEnv, saToken, async (tx) => {
        tx.set(SUPPLIER_PHONE_SYNC_META_COLLECTION, SUPPLIER_PHONE_SYNC_META_DOC_ID, nextMetaDoc);
      }, { fetcher }).catch(() => null);
    }

    return {
      synced: true,
      appliedUpdates: plan.updates,
      summary: plan.summary,
      phoneSyncMeta: {
        status: 'synced',
        lastSyncedAt: nowIso,
        lastErrorStatus: 0,
        lastErrorAt: '',
        updatedCount: plan.updates.length,
        evaluatedCount: plan.summary.evaluatedCount,
        preservedWebPhoneCount: plan.summary.preservedWebPhoneCount,
        sheetId,
        serviceAccountEmail,
        ttlMs: SUPPLIER_PHONE_TTL_MS
      }
    };
  } catch (err) {
    const errStatus = Number(err?.status) || 502;
    const errMsg = sanitizeOpsText(
      err?.message || `Không thể đọc Google Sheet Nguồn hàng (${sheetId}); giữ nguyên SĐT hiện có trên Web.`,
      240
    );
    return await persistErrorState(errStatus, errMsg);
  }
}

/**
 * M35.01 Handler: 3-tier Supplier Phone Sync (Sheet -> Web `ops_suppliers`).
 * Priority: KS TOÀN QUỐC (Col G) -> COMMIT - VOUCHER - TOP ACCOUNT (Col F, kept separately if differs) -> KHÁCH SẠN KHÁC (Col I, coded C rows ONLY).
 * - Preserves exact text format (leading 0, +84, spaces, multiple numbers, Sales notes).
 * - Blank source cells NEVER erase verified Web phones (sets `phoneNeedsReview: true`).
 * - Never touches `EMAIL NHÀ CUNG CẤP`, never creates new suppliers, never leaks to `portal_public`.
 */
async function handleSyncSupplierPhonesFromSheet(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder / Quản trị / Phòng Sản phẩm mới được đồng bộ SĐT NCC từ Sheet.' },
      403,
      corsHeaders
    );
  }

  const dryRun = body?.dryRun === true;
  const sheetId = resolveSupplierMasterSheetId(env, body?.sheetId || SERVICE_SUPPLIER_MASTER_SHEET_ID);
  if (await isForbiddenTargetSheetId(sheetId)) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN_PRICE_SHEET' }, 403, corsHeaders);
  }
  assertNotForbiddenTemplateSheet(sheetId, env);

  let ksValues = Array.isArray(body?.ksValues) ? body.ksValues : null;
  let commitValues = Array.isArray(body?.commitValues) ? body.commitValues : null;
  let ksKhacValues = Array.isArray(body?.ksKhacValues) ? body.ksKhacValues : null;

  if (!ksValues || !commitValues || !ksKhacValues) {
    const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: true });
    let ksTab = KS_TOAN_QUOC_TAB_SPEC.title;
    let commitTab = COMMIT_VOUCHER_TOP_ACC_TAB_TITLE;
    let ksKhacTab = KHACH_SAN_KHAC_TAB_TITLE;
    try {
      const metaRes = await fetcher(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets.properties(sheetId,title)`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (metaRes?.ok) {
        const meta = await metaRes.json().catch(() => null);
        ksTab = resolveTabTitleByGid(meta, KS_TOAN_QUOC_TAB_SPEC.gid, ksTab);
        commitTab = resolveTabTitleByGid(meta, COMMIT_VOUCHER_TOP_ACC_GID, commitTab);
        ksKhacTab = resolveTabTitleByGid(meta, KHACH_SAN_KHAC_GID, ksKhacTab);
      }
    } catch {
      // keep canonical tab names
    }
    const safeKs = ksTab.replace(/'/g, "''");
    const safeCommit = commitTab.replace(/'/g, "''");
    const safeKsKhac = ksKhacTab.replace(/'/g, "''");
    const ranges = [
      `'${safeKs}'!A5:T1000`,
      `'${safeCommit}'!A5:X400`,
      `'${safeKsKhac}'!A5:I400`
    ];
    const readParams = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
    const readRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?${readParams}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!readRes || !readRes.ok) {
      return jsonResponse(
        { ok: false, error: 'PHONE_SHEET_READ_FAILED', upstreamStatus: readRes?.status || 502 },
        502,
        corsHeaders
      );
    }
    const readJson = await readRes.json().catch(() => null);
    const vr = Array.isArray(readJson?.valueRanges) ? readJson.valueRanges : [];
    if (!ksValues) ksValues = Array.isArray(vr[0]?.values) ? vr[0].values : [];
    if (!commitValues) commitValues = Array.isArray(vr[1]?.values) ? vr[1].values : [];
    if (!ksKhacValues) ksKhacValues = Array.isArray(vr[2]?.values) ? vr[2].values : [];
  }

  const allDocs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 500, maxDocs: 2000, maxPages: 6 }, fetcher);
  const suppliersList = (Array.isArray(allDocs) ? allDocs : []).map((d) => ({
    supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
    ...(d?.data || {})
  }));

  const nowIso = new Date().toISOString();
  const plan = planSupplierPhonesThreeTierSync({
    suppliers: suppliersList,
    ksValues,
    commitValues,
    ksKhacValues,
    nowIso
  });

  if (!dryRun) {
    const nextPhoneMeta = {
      sheetId,
      serviceAccountEmail: sanitizeOpsText(env?.FB_SA_CLIENT_EMAIL || '', 160),
      lastSyncedAt: nowIso,
      lastUpdatedCount: plan.updates.length,
      lastEvaluatedCount: plan.summary.evaluatedCount,
      lastPreservedWebPhoneCount: plan.summary.preservedWebPhoneCount,
      lastErrorStatus: 0,
      lastErrorAt: '',
      lastErrorMessage: '',
      updatedAt: nowIso
    };
    if (plan.updates.length > 0) {
      for (let start = 0; start < plan.updates.length; start += 400) {
        const slice = plan.updates.slice(start, start + 400);
        const isLastSlice = (start + 400) >= plan.updates.length;
        await runFirestoreTransaction(env, saToken, async (tx) => {
          for (const u of slice) {
            tx.set(OPS_COLLECTIONS.SUPPLIERS, u.supplierCode, {
              ...u.nextDoc,
              updatedBy: actor.email || '',
              updatedAt: nowIso
            });
          }
          if (isLastSlice) {
            tx.set(SUPPLIER_PHONE_SYNC_META_COLLECTION, SUPPLIER_PHONE_SYNC_META_DOC_ID, nextPhoneMeta);
          }
          appendOpsAuditInTx(tx, {
            actor,
            action: 'sync_supplier_phones_from_sheet',
            entityType: 'supplier_phone_sync',
            entityId: sheetId,
            dataEnv: 'live',
            detail: {
              batchUpdatedCount: slice.length,
              ...plan.summary
            }
          });
        }, { fetcher });
      }
    } else {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        tx.set(SUPPLIER_PHONE_SYNC_META_COLLECTION, SUPPLIER_PHONE_SYNC_META_DOC_ID, nextPhoneMeta);
      }, { fetcher }).catch(() => null);
    }
  }

  return jsonResponse({
    ok: true,
    dryRun,
    sheetId,
    updatedCodes: plan.updates.map((u) => u.supplierCode),
    preservedWebPhones: plan.preservedWebPhones,
    needsReviewList: plan.needsReviewList,
    separateCommitPhones: plan.separateCommitPhones,
    summary: plan.summary,
    syncedAt: nowIso
  }, 200, corsHeaders);
}

/**
 * M35.02 Phase-1 Lookup Handler: search uncoded rows (both S & T blank) on `KS TOÀN QUỐC`
 * so Product staff can confirm attaching an existing Sheet row instead of creating a duplicate.
 */
async function handleFindKsToanQuocUncodedMatches(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder / Quản trị / Phòng Sản phẩm mới được tra cứu dòng KS TOÀN QUỐC chưa gắn mã.' },
      403,
      corsHeaders
    );
  }
  const sheetId = resolveSupplierMasterSheetId(env, body?.sheetId || SERVICE_SUPPLIER_MASTER_SHEET_ID);
  if (await isForbiddenTargetSheetId(sheetId)) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN_PRICE_SHEET' }, 403, corsHeaders);
  }
  assertNotForbiddenTemplateSheet(sheetId, env);

  let ksValues = Array.isArray(body?.ksValues) ? body.ksValues : null;
  if (!ksValues) {
    const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: true });
    let ksTab = KS_TOAN_QUOC_TAB_SPEC.title;
    try {
      const metaRes = await fetcher(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets.properties(sheetId,title)`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (metaRes?.ok) {
        const meta = await metaRes.json().catch(() => null);
        ksTab = resolveTabTitleByGid(meta, KS_TOAN_QUOC_TAB_SPEC.gid, ksTab);
      }
    } catch {
      // fallback
    }
    const safeKs = ksTab.replace(/'/g, "''");
    const readRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`'${safeKs}'!${KS_TOAN_QUOC_TAB_SPEC.readRangeA1}`)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!readRes || !readRes.ok) {
      return jsonResponse({ ok: false, error: 'KS_TOAN_QUOC_READ_FAILED', upstreamStatus: readRes?.status || 502 }, 502, corsHeaders);
    }
    const readJson = await readRes.json().catch(() => null);
    ksValues = Array.isArray(readJson?.values) ? readJson.values : [];
  }

  const candidates = findUncodedKsToanQuocCandidates(ksValues, {
    name: sanitizeOpsText(body?.name || '', 160),
    region: sanitizeOpsText(body?.region || '', 80)
  });

  return jsonResponse({
    ok: true,
    totalCandidates: candidates.length,
    candidates: candidates.slice(0, 30)
  }, 200, corsHeaders);
}

/**
 * Pure #6 Night Tracking Calculator (100% deterministic, mirrored on frontend for 0-read client filtering).
 * - Filters by periodMode ('all_year' | 'month' | 'quarter') + dateBasis ('check_in' | 'check_out' | 'booking_date').
 * - Missing basis date (e.g. legacy order without bookingDate) is STRICTLY isolated into `missingDateOrders`.
 * - Each order is counted AT MOST ONCE in the period total.
 * - Strictly separate from Commit/LOCK stay-night ledger (`reconcileSupplierCommitPool`).
 */
export function computeSupplierNightStats(orders = [], opts = {}) {
  const rawBasis = String(opts.dateBasis || 'check_in').trim().toLowerCase();
  const dateBasis = OPS_NIGHT_DATE_BASIS.includes(rawBasis) ? rawBasis : 'check_in';
  const rawPeriod = String(opts.periodMode || 'all_year').trim().toLowerCase();
  const periodMode = OPS_NIGHT_PERIOD_MODES.includes(rawPeriod) ? rawPeriod : 'all_year';

  const yearStr = /^\d{4}$/.test(String(opts.year || '').trim()) ? String(opts.year).trim() : '';
  const rawMonthStr = String(opts.month || '').trim();
  let monthNum = 0;
  let effectiveYear = yearStr;
  if (/^\d{4}-\d{2}$/.test(rawMonthStr)) {
    effectiveYear = rawMonthStr.slice(0, 4);
    monthNum = Number(rawMonthStr.slice(5, 7));
  } else {
    monthNum = Math.floor(Number(opts.month) || 0);
  }
  const quarterNum = Math.floor(Number(opts.quarter) || 0);

  let periodStart = '';
  let periodEnd = '';
  let periodLabel = 'Tất cả năm';
  let periodBoundsLabel = '';

  const pad2 = (n) => String(n).padStart(2, '0');
  const lastDayOfMonth = (y, m) => new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate();
  const romanQuarter = ['', 'I', 'II', 'III', 'IV'];

  if (periodMode === 'month' && effectiveYear && monthNum >= 1 && monthNum <= 12) {
    const mm = pad2(monthNum);
    const ddEnd = pad2(lastDayOfMonth(effectiveYear, monthNum));
    periodStart = `${effectiveYear}-${mm}-01`;
    periodEnd = `${effectiveYear}-${mm}-${ddEnd}`;
    periodLabel = `Tháng ${mm}/${effectiveYear}`;
    periodBoundsLabel = `Tháng ${mm}/${effectiveYear} = 01/${mm}–${ddEnd}/${mm}/${effectiveYear}`;
  } else if (periodMode === 'quarter' && effectiveYear && quarterNum >= 1 && quarterNum <= 4) {
    const startM = (quarterNum - 1) * 3 + 1;
    const endM = startM + 2;
    const sMm = pad2(startM);
    const eMm = pad2(endM);
    const eDd = pad2(lastDayOfMonth(effectiveYear, endM));
    periodStart = `${effectiveYear}-${sMm}-01`;
    periodEnd = `${effectiveYear}-${eMm}-${eDd}`;
    periodLabel = `Quý ${romanQuarter[quarterNum]}/${effectiveYear}`;
    periodBoundsLabel = `Quý ${romanQuarter[quarterNum]}/${effectiveYear} = 01/${sMm}–${eDd}/${eMm}/${effectiveYear}`;
  } else if (effectiveYear) {
    periodStart = `${effectiveYear}-01-01`;
    periodEnd = `${effectiveYear}-12-31`;
    periodLabel = `Năm ${effectiveYear}`;
    periodBoundsLabel = `Năm ${effectiveYear} = 01/01–31/12/${effectiveYear}`;
  } else {
    periodLabel = 'Tất cả năm';
    periodBoundsLabel = 'Tất cả thời gian';
  }

  const matchedOrders = [];
  const missingDateOrders = [];
  const byMonth = {};
  const confirmedOrderKeys = new Set();
  const pendingOrderKeys = new Set();
  const seenItemKeys = new Set();

  let confirmedCodeNights = 0;
  let pendingNights = 0;
  let missingDateNights = 0;

  const ensureMonthBucket = (ym) => {
    if (!byMonth[ym]) {
      byMonth[ym] = {
        ym,
        confirmedOrdersCount: 0,
        pendingOrdersCount: 0,
        confirmedCodeNights: 0,
        pendingNights: 0,
        _confirmedSet: new Set(),
        _pendingSet: new Set(),
        orders: []
      };
    }
    return byMonth[ym];
  };

  for (const raw of (Array.isArray(orders) ? orders : [])) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.isDeleted === true || raw.status === 'cancelled' || raw.orderStatus === 'cancelled') continue;
    const itemKey = String(raw.itemId || raw.orderCode || '');
    if (itemKey && seenItemKeys.has(itemKey)) continue;
    if (itemKey) seenItemKeys.add(itemKey);

    const rooms = Math.max(0, Math.floor(Number(raw.rooms) || 0));
    const nights = Math.max(0, Math.floor(Number(raw.nights) || diffIsoNights(raw.checkIn, raw.checkOut) || 0));
    const roomNights = Math.max(0, Math.round(Number(raw.roomNights) || (rooms * nights) || 0));
    const hasCode = Boolean(raw.hasCode === true || String(raw.supplierCodeRef || '').trim());

    let basisDate = '';
    if (dateBasis === 'check_in') basisDate = normalizeIsoDate(raw.checkIn);
    else if (dateBasis === 'check_out') basisDate = normalizeIsoDate(raw.checkOut);
    else if (dateBasis === 'booking_date') basisDate = normalizeIsoDate(raw.bookingDate);

    const entry = {
      itemId: String(raw.itemId || ''),
      orderCode: String(raw.orderCode || ''),
      guestRepName: String(raw.guestRepName || ''),
      roomName: String(raw.roomName || ''),
      checkIn: normalizeIsoDate(raw.checkIn),
      checkOut: normalizeIsoDate(raw.checkOut),
      bookingDate: normalizeIsoDate(raw.bookingDate),
      basisDate,
      rooms,
      nights,
      roomNights,
      supplierCodeRef: String(raw.supplierCodeRef || '').trim().toUpperCase(),
      hasCode,
      status: String(raw.status || ''),
      isLock: Boolean(raw.isLock)
    };

    if (!basisDate) {
      missingDateOrders.push(entry);
      missingDateNights += roomNights;
      continue;
    }

    if (periodStart && basisDate < periodStart) continue;
    if (periodEnd && basisDate > periodEnd) continue;

    matchedOrders.push(entry);
    const ordKey = entry.orderCode || entry.itemId || `row_${matchedOrders.length}`;
    const ym = basisDate.slice(0, 7);
    const mBucket = ensureMonthBucket(ym);
    mBucket.orders.push(entry);

    if (hasCode) {
      confirmedOrderKeys.add(ordKey);
      confirmedCodeNights += roomNights;
      mBucket._confirmedSet.add(ordKey);
      mBucket.confirmedCodeNights += roomNights;
    } else {
      pendingOrderKeys.add(ordKey);
      pendingNights += roomNights;
      mBucket._pendingSet.add(ordKey);
      mBucket.pendingNights += roomNights;
    }
  }

  const cleanByMonth = {};
  const months = Object.keys(byMonth).sort();
  for (const ym of months) {
    const b = byMonth[ym];
    cleanByMonth[ym] = {
      ym,
      confirmedOrdersCount: b._confirmedSet.size,
      pendingOrdersCount: b._pendingSet.size,
      confirmedCodeNights: b.confirmedCodeNights,
      pendingNights: b.pendingNights,
      orders: b.orders
    };
  }

  return {
    periodMode,
    dateBasis,
    year: effectiveYear,
    month: monthNum >= 1 && monthNum <= 12 ? monthNum : 0,
    quarter: quarterNum >= 1 && quarterNum <= 4 ? quarterNum : 0,
    periodStart,
    periodEnd,
    periodLabel,
    periodBoundsLabel,
    confirmedOrdersCount: confirmedOrderKeys.size,
    pendingOrdersCount: pendingOrderKeys.size,
    confirmedCodeNights,
    pendingNights,
    missingDateOrdersCount: missingDateOrders.length,
    missingDateNights,
    months,
    byMonth: cleanByMonth,
    matchedOrders,
    missingDateOrders
  };
}

function normalizeIsoDate(raw) {
  const s = String(raw || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function normalizeRoomTypeNames(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const clean = sanitizeOpsText(typeof item === 'string' ? item : (item?.roomName || item?.name || ''), 120);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 60) break;
  }
  return out;
}

function canManageSuppliers(actor) {
  return canActorManageSupplierCatalog(actor);
}

function normalizeSupplierCatalogProduct(raw = {}, existing = null, { supplierServiceType = 'hotel', nowIso = '', actor = {} } = {}) {
  const prev = existing && typeof existing === 'object' ? existing : {};
  const productId = cleanOpsDocId(
    raw.productId || raw.id || prev.productId || `sp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    64
  );
  const name = sanitizeOpsText(raw.name ?? raw.productName ?? raw.title ?? prev.name ?? '', 160);
  const code = sanitizeOpsText(raw.code ?? raw.productCode ?? prev.code ?? '', 48);
  const serviceType = normalizeServiceType(raw.serviceType ?? prev.serviceType ?? supplierServiceType, 'hotel');
  const unit = sanitizeOpsText(raw.unit ?? prev.unit ?? '', 40);
  const description = sanitizeOpsText(raw.description ?? raw.note ?? prev.description ?? '', 500);
  const parseOptionalVnd = (val, fallback) => {
    if (val === undefined) return fallback;
    if (val === null || String(val).trim() === '') return null;
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
  };
  const defaultNetVnd = parseOptionalVnd(raw.defaultNetVnd ?? raw.unitNet, prev.defaultNetVnd ?? null);
  const defaultSellVnd = parseOptionalVnd(raw.defaultSellVnd ?? raw.unitSell, prev.defaultSellVnd ?? null);
  const active = raw.active !== undefined ? Boolean(raw.active) : (prev.active !== false);

  return {
    productId,
    name,
    code,
    serviceType,
    unit,
    description,
    defaultNetVnd,
    defaultSellVnd,
    active,
    createdAt: prev.createdAt || nowIso,
    createdBy: prev.createdBy || String(actor?.email || ''),
    updatedAt: nowIso,
    updatedBy: String(actor?.email || '')
  };
}

function canEditNoPriceNeeded(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  const role = String(actor.staffRole || actor.role || '').toLowerCase();
  return Boolean(
    actor.isSuperAdmin
    || actor.isAdmin
    || actor.isProduct
    || ['super_admin', 'admin', 'founder', 'director', 'agm', 'product', 'ops_product'].includes(role)
  );
}

export function mergeSupplierLegacyCodes(existingList = [], activeCode = '', ...extras) {
  const activeUpper = cleanOpsDocId(activeCode || '', 40).toUpperCase();
  const seen = new Set();
  const out = [];
  const pushCode = (raw) => {
    const c = cleanOpsDocId(raw || '', 40).toUpperCase();
    if (!c || c === activeUpper || seen.has(c)) return;
    seen.add(c);
    out.push(c);
  };
  if (Array.isArray(existingList)) {
    for (const item of existingList) pushCode(item);
  }
  for (const item of extras) {
    if (Array.isArray(item)) {
      for (const sub of item) pushCode(sub);
    } else {
      pushCode(item);
    }
  }
  return out;
}

const ISO_DATE_RE_T30 = /^\d{4}-\d{2}-\d{2}$/;

export function extractSheetGidFromUrl(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  if (/^\d{4,15}$/.test(str)) return str;
  const m = /[#?&]gid=(\d{1,15})/i.exec(str);
  return m ? m[1] : '';
}

function parseViOrIsoDateToken(raw, fallbackYear = null) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isoM = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (isoM) {
    const y = Number(isoM[1]);
    const mo = Number(isoM[2]);
    const d = Number(isoM[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  const dmyM = /^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?$/.exec(s);
  if (dmyM) {
    const d = Number(dmyM[1]);
    const mo = Number(dmyM[2]);
    let y = dmyM[3] ? Number(dmyM[3]) : Number(fallbackYear || 0);
    if (y > 0 && y < 100) y += 2000;
    if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

function extractDateSpansFromTextT30(rawText = '') {
  const text = String(rawText || '').replace(/\u00A0/g, ' ');
  if (!text.trim()) return [];
  const spans = [];
  const seen = new Set();
  const pushSpan = (from, to) => {
    const f = ISO_DATE_RE_T30.test(from) ? from : '';
    const t = ISO_DATE_RE_T30.test(to) ? to : '';
    if (!f && !t) return;
    const key = `${f}|${t}`;
    if (seen.has(key)) return;
    seen.add(key);
    spans.push({ from: f, to: t });
  };

  // ISO range: 2026-01-01 - 2027-01-31
  const isoRangeRx = /(\d{4}-\d{2}-\d{2})\s*(?:[-–—~]|đến|den|to)\s*(\d{4}-\d{2}-\d{2})/gi;
  let m;
  while ((m = isoRangeRx.exec(text))) {
    pushSpan(m[1], m[2]);
  }

  // DD/MM[/YYYY] - DD/MM/YYYY (also supports dots)
  const dmyRangeRx = /(\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?)\s*(?:[-–—~]|đến hết|den het|đến ngày|den ngay|đến|den|to)\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/gi;
  while ((m = dmyRangeRx.exec(text))) {
    const endIso = parseViOrIsoDateToken(m[2]);
    const endYear = endIso ? Number(endIso.slice(0, 4)) : null;
    const startIso = parseViOrIsoDateToken(m[1], endYear);
    if (endIso) pushSpan(startIso, endIso);
  }

  // Single upper-bound date: "đến hết 31/01/2027", "hết hạn 31.12.2026"
  if (spans.length === 0) {
    const untilRx = /(?:đến hết|den het|đến ngày|den ngay|đến|den|hết hạn|het han|until|valid to|book by|truoc ngay|trước ngày)\s*:?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/gi;
    while ((m = untilRx.exec(text))) {
      const endIso = parseViOrIsoDateToken(m[1]);
      if (endIso) pushSpan('', endIso);
    }
  }
  return spans;
}

export function parseEarlyBirdMinDaysFromText(rawText = '') {
  const f = foldVi(rawText || '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (!f) return 0;
  const mRange = /(?:DAT\s*)?(\d{1,3})\s*[-–—]\s*(\d{1,3})\s*NGAY\s*TRUOC/.exec(f);
  if (mRange) {
    const n = Number(mRange[1]);
    if (Number.isFinite(n) && n > 0 && n <= 365) return Math.floor(n);
  }
  const mVi = /(?:DAT\s*(?:PHONG\s*)?TRUOC\s*(?:IT\s*NHAT\s*|TOI\s*THIEU\s*)?|DAT\s*SOM\s*(?:TRUOC\s*|IT\s*NHAT\s*)?|TRUOC\s*NGAY\s*(?:NHAN\s*PHONG|CHECK\s*-?\s*IN)\s*(?:IT\s*NHAT\s*)?)(\d{1,3})\s*NGAY/.exec(f);
  if (mVi) {
    const n = Number(mVi[1]);
    if (Number.isFinite(n) && n > 0 && n <= 365) return Math.floor(n);
  }
  const mEn = /(?:EARLY\s*BIRD|EB|BOOK\s*(?:AT\s*LEAST\s*)?)[\s:(-]*(\d{1,3})\s*(?:DAYS?|NGAY|D\b)/.exec(f);
  if (mEn) {
    const n = Number(mEn[1]);
    if (Number.isFinite(n) && n > 0 && n <= 365) return Math.floor(n);
  }
  return 0;
}

function collectSlotTexts(program = {}) {
  const lines = [];
  const slots = program?.slots && typeof program.slots === 'object' ? program.slots : {};
  for (const key of ['period', 'promo', 'contract', 'commit', 'package', 'terms', 'notes']) {
    const rows = Array.isArray(slots[key]?.rows) ? slots[key].rows : [];
    for (const r of rows) {
      const cells = Array.isArray(r?.cells) ? r.cells : [];
      const line = cells.map((c) => String(c?.text || '').trim()).filter(Boolean).join(' ');
      if (line) lines.push(line);
    }
  }
  return lines;
}

export function parseProductJsonProgramWindows(productObj = null) {
  const prod = productObj && typeof productObj === 'object' ? productObj : null;
  if (!prod) {
    return { programs: [], sheetUrl: '', gid: '', hotelId: '', name: '', hasConflict: true, noPricePrograms: false };
  }

  const hotelId = cleanOpsDocId(prod.id || prod.hotelId || prod.facilityId || prod.publicId || '', 96);
  const gid = extractSheetGidFromUrl(prod.gid || prod.sheetGid || prod.sheetUrl || prod.priceSheetUrl || '');
  const sheetUrl = sanitizeOpsText(prod.sheetUrl || prod.priceSheetUrl || prod.productLink || '', 400);
  const name = sanitizeOpsText(prod.hotelName || prod.name || prod.title || '', 160);

  // Extract prelude-level fallback booking/stay windows (e.g. B6/B7)
  const preludeLines = [];
  if (Array.isArray(prod.prelude)) {
    for (const row of prod.prelude) {
      const items = Array.isArray(row?.items) ? row.items : [];
      const line = items.map((c) => String(c?.text || '').trim()).filter(Boolean).join(' ');
      if (line) preludeLines.push(line);
    }
  }
  let preludeBook = null;
  let preludeStay = null;
  for (const line of preludeLines) {
    const folded = foldVi(line);
    const spans = extractDateSpansFromTextT30(line);
    if (!spans.length) continue;
    const isBookLine = /\b(dat phong|thoi gian dat|giai doan dat|booking|book from|book to|han dat|dat tu)\b/.test(folded);
    const isStayLine = /\b(luu tru|thoi gian o|giai doan o|stay|nhan phong|check in|hieu luc)\b/.test(folded);
    if (isBookLine && !isStayLine) {
      preludeBook = spans[0];
    } else if (isStayLine || !preludeStay) {
      preludeStay = spans[0];
    }
  }

  const extractedPrograms = [];
  const rawPrograms = Array.isArray(prod.programs) ? prod.programs : [];
  let sawAnyPriceRows = false;

  for (const p of rawPrograms) {
    if (!p || typeof p !== 'object') continue;
    const title = sanitizeOpsText(p.title || p.label || p.name || '', 64);
    const slotLines = collectSlotTexts(p);
    const allMetaText = [title, p.bookingPeriod, p.stayPeriod, p.conditions, p.earlyBirdCondition, ...slotLines]
      .filter(Boolean)
      .join(' | ');

    let bookFrom = parseViOrIsoDateToken(p.bookFrom || p.bookingFrom || '');
    let bookTo = parseViOrIsoDateToken(p.bookTo || p.bookingTo || '');
    let stayFrom = parseViOrIsoDateToken(p.stayFrom || p.validFrom || p.fromDate || '');
    let stayTo = parseViOrIsoDateToken(p.stayTo || p.validTo || p.toDate || p.expiresAt || '');
    const explicitEb = Number(p.earlyBirdMinDays ?? p.minAdvanceDays ?? p.earlyBirdDays ?? 0);
    let earlyBirdMinDays = Number.isFinite(explicitEb) && explicitEb > 0 ? Math.floor(explicitEb) : 0;

    if (!earlyBirdMinDays) {
      earlyBirdMinDays = parseEarlyBirdMinDaysFromText(allMetaText);
    }

    if (p.bookingPeriod && (!bookFrom || !bookTo)) {
      const bSpans = extractDateSpansFromTextT30(p.bookingPeriod);
      if (bSpans[0]) {
        if (!bookFrom) bookFrom = bSpans[0].from;
        if (!bookTo) bookTo = bSpans[0].to;
      }
    }
    if (p.stayPeriod && (!stayFrom || !stayTo)) {
      const sSpans = extractDateSpansFromTextT30(p.stayPeriod);
      if (sSpans[0]) {
        if (!stayFrom) stayFrom = sSpans[0].from;
        if (!stayTo) stayTo = sSpans[0].to;
      }
    }

    const slotStaySpans = [];
    for (const line of slotLines) {
      const folded = foldVi(line);
      const spans = extractDateSpansFromTextT30(line);
      if (!spans.length) continue;
      const isBookLine = /\b(dat phong|thoi gian dat|giai doan dat|booking|book from|book to|han dat|dat tu)\b/.test(folded);
      const isStayLine = /\b(luu tru|thoi gian o|giai doan o|stay|nhan phong|check in|hieu luc)\b/.test(folded);
      if (isBookLine && !isStayLine) {
        if (!bookFrom && spans[0].from) bookFrom = spans[0].from;
        if (!bookTo && spans[0].to) bookTo = spans[0].to;
      } else {
        for (const sp of spans) slotStaySpans.push(sp);
      }
    }

    // 1) Explicit nested p.periods[]
    if (Array.isArray(p.periods) && p.periods.length > 0) {
      sawAnyPriceRows = true;
      for (const per of p.periods) {
        if (!per || typeof per !== 'object') continue;
        const pbf = parseViOrIsoDateToken(per.bookFrom || per.bookingFrom || '') || bookFrom;
        const pbt = parseViOrIsoDateToken(per.bookTo || per.bookingTo || '') || bookTo;
        const psf = parseViOrIsoDateToken(per.stayFrom || per.validFrom || per.fromDate || per.f || '') || stayFrom;
        const pst = parseViOrIsoDateToken(per.stayTo || per.validTo || per.toDate || per.expiresAt || per.t || '') || stayTo;
        const pebRaw = Number(per.earlyBirdMinDays ?? per.minAdvanceDays ?? per.eb ?? earlyBirdMinDays);
        const peb = Number.isFinite(pebRaw) && pebRaw > 0 ? Math.floor(pebRaw) : 0;
        if (pst || pbt) {
          extractedPrograms.push({ title, bookFrom: pbf, bookTo: pbt, stayFrom: psf, stayTo: pst, earlyBirdMinDays: peb });
        }
      }
      continue;
    }

    // 2) Parser.js price matrices (p.prices[].columns[] & rows[])
    const matrices = Array.isArray(p.prices) ? p.prices : [];
    const colWindows = [];
    let progHasPriceRows = false;
    for (const mat of matrices) {
      if (!mat || typeof mat !== 'object') continue;
      if (Array.isArray(mat.rows) && mat.rows.length > 0) {
        progHasPriceRows = true;
        sawAnyPriceRows = true;
      }
      const cols = Array.isArray(mat.columns) ? mat.columns : [];
      for (const col of cols) {
        const lblText = Array.isArray(col?.labels) ? col.labels.join(' ') : String(col?.label || '');
        if (!lblText.trim()) continue;
        const colEb = parseEarlyBirdMinDaysFromText(lblText) || earlyBirdMinDays;
        const spans = extractDateSpansFromTextT30(lblText);
        for (const sp of spans) {
          colWindows.push({
            title,
            bookFrom: bookFrom || preludeBook?.from || '',
            bookTo: bookTo || preludeBook?.to || '',
            stayFrom: sp.from || stayFrom || '',
            stayTo: sp.to || stayTo || '',
            earlyBirdMinDays: colEb
          });
        }
      }
    }

    if (colWindows.length > 0) {
      for (const cw of colWindows) extractedPrograms.push(cw);
      continue;
    }

    // 3) Program-level dates (direct fields, title dates, slot dates, or prelude fallback when priced)
    if (!stayTo && slotStaySpans.length > 0) {
      for (const sp of slotStaySpans) {
        extractedPrograms.push({
          title,
          bookFrom: bookFrom || preludeBook?.from || '',
          bookTo: bookTo || preludeBook?.to || '',
          stayFrom: sp.from,
          stayTo: sp.to,
          earlyBirdMinDays
        });
      }
      continue;
    }

    if (!stayTo && title) {
      const titleSpans = extractDateSpansFromTextT30(title);
      if (titleSpans[0]) {
        if (!stayFrom) stayFrom = titleSpans[0].from;
        stayTo = titleSpans[0].to;
      }
    }

    if (stayTo || bookTo) {
      sawAnyPriceRows = true;
      extractedPrograms.push({
        title,
        bookFrom: bookFrom || '',
        bookTo: bookTo || '',
        stayFrom: stayFrom || '',
        stayTo: stayTo || '',
        earlyBirdMinDays
      });
    } else if (progHasPriceRows && (preludeStay?.to || preludeBook?.to)) {
      extractedPrograms.push({
        title,
        bookFrom: bookFrom || preludeBook?.from || '',
        bookTo: bookTo || preludeBook?.to || '',
        stayFrom: preludeStay?.from || '',
        stayTo: preludeStay?.to || '',
        earlyBirdMinDays
      });
    }
  }

  // Fallback to top-level effectiveRateWindows / periods / validTo if no programs parsed
  if (extractedPrograms.length === 0) {
    const rawFallback = Array.isArray(prod.effectiveRateWindows)
      ? prod.effectiveRateWindows
      : (Array.isArray(prod.erw)
        ? prod.erw
        : (Array.isArray(prod.periods) ? prod.periods : []));
    for (const w of rawFallback) {
      if (!w || typeof w !== 'object') continue;
      const bf = parseViOrIsoDateToken(w.bookFrom || w.bookingFrom || w.bf || '');
      const bt = parseViOrIsoDateToken(w.bookTo || w.bookingTo || w.b || w.bt || '');
      const sf = parseViOrIsoDateToken(w.stayFrom || w.validFrom || w.fromDate || w.f || w.sf || '');
      const st = parseViOrIsoDateToken(w.stayTo || w.validTo || w.toDate || w.expiresAt || w.t || w.st || '');
      const eb = Math.max(0, Math.floor(Number(w.earlyBirdMinDays ?? w.eb ?? 0) || 0));
      if (st || bt) {
        extractedPrograms.push({ title: sanitizeOpsText(w.k || w.title || '', 48), bookFrom: bf, bookTo: bt, stayFrom: sf, stayTo: st, earlyBirdMinDays: eb });
      }
    }
    if (extractedPrograms.length === 0) {
      const topStayTo = parseViOrIsoDateToken(prod.stayTo || prod.validTo || prod.expiresAt || '');
      const topBookTo = parseViOrIsoDateToken(prod.bookTo || '');
      if (topStayTo || topBookTo) {
        extractedPrograms.push({
          title: '',
          bookFrom: parseViOrIsoDateToken(prod.bookFrom || ''),
          bookTo: topBookTo,
          stayFrom: parseViOrIsoDateToken(prod.stayFrom || prod.validFrom || ''),
          stayTo: topStayTo,
          earlyBirdMinDays: Math.max(0, Math.floor(Number(prod.earlyBirdMinDays || 0) || 0))
        });
      }
    }
  }

  // Deduplicate identical windows
  const deduped = [];
  const seenWin = new Set();
  for (const w of extractedPrograms) {
    const k = `${w.bookFrom}|${w.bookTo}|${w.stayFrom}|${w.stayTo}|${w.earlyBirdMinDays}`;
    if (seenWin.has(k)) continue;
    seenWin.add(k);
    deduped.push(w);
  }

  const noPricePrograms = Boolean(
    prod.noPricePrograms === true
    || (rawPrograms.length === 0 && !sawAnyPriceRows && deduped.length === 0 && !(Number(prod.minPrice) > 0))
  );

  return {
    programs: deduped,
    sheetUrl,
    gid,
    hotelId,
    name,
    hasConflict: false,
    noPricePrograms
  };
}

function normalizeCatalogEntryForEval(raw = {}, sourceKind = 'catalog') {
  if (!raw || typeof raw !== 'object') return null;
  const sheetUrl = sanitizeOpsText(raw.sheetUrl || raw.priceSheetUrl || raw.productLink || raw.url || '', 400);
  const gid = extractSheetGidFromUrl(raw.gid || raw.sheetGid || raw.tabGid || sheetUrl);
  const periods = [];

  const rawList = Array.isArray(raw.periods)
    ? raw.periods
    : (Array.isArray(raw.programs)
      ? raw.programs
      : (Array.isArray(raw.pr)
        ? raw.pr
        : (Array.isArray(raw.effectiveRateWindows)
          ? raw.effectiveRateWindows
          : (Array.isArray(raw.erw) ? raw.erw : (Array.isArray(raw.pw) ? raw.pw : [])))));

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const bookFrom = String(item.bookFrom || item.bookingFrom || item.bf || '').trim().slice(0, 10);
    const bookTo = String(item.bookTo || item.bookingTo || item.bt || item.b || '').trim().slice(0, 10);
    const stayFrom = String(item.stayFrom || item.validFrom || item.fromDate || item.sf || item.f || '').trim().slice(0, 10);
    const stayTo = String(item.stayTo || item.validTo || item.toDate || item.expiresAt || item.st || item.t || '').trim().slice(0, 10);
    const eb = Math.max(0, Math.floor(Number(item.earlyBirdMinDays ?? item.minAdvanceDays ?? item.earlyBirdDays ?? item.eb ?? 0) || 0));
    periods.push({
      ...(bookFrom ? { bookFrom } : {}),
      ...(bookTo ? { bookTo } : {}),
      ...(stayFrom ? { stayFrom } : {}),
      ...(stayTo ? { stayTo } : {}),
      ...(eb > 0 ? { earlyBirdMinDays: eb } : {})
    });
  }

  if (periods.length === 0) {
    const directStayTo = String(raw.stayTo || raw.validTo || raw.toDate || raw.expiresAt || raw.endDate || '').trim().slice(0, 10);
    const directBookTo = String(raw.bookTo || raw.bookingTo || '').trim().slice(0, 10);
    if (directStayTo || directBookTo) {
      periods.push({
        ...(raw.bookFrom ? { bookFrom: String(raw.bookFrom).slice(0, 10) } : {}),
        ...(directBookTo ? { bookTo: directBookTo } : {}),
        ...(raw.stayFrom || raw.validFrom ? { stayFrom: String(raw.stayFrom || raw.validFrom).slice(0, 10) } : {}),
        ...(directStayTo ? { stayTo: directStayTo } : {})
      });
    } else if (
      (sourceKind === 'tickets_index' || sourceKind === 'landtours_index')
      && raw.active !== false
      && (Number(raw.minPrice) > 0 || Number(raw.price) > 0 || Number(raw.adultPrice) > 0 || (Array.isArray(raw.variants) && raw.variants.length > 0))
    ) {
      periods.push({ stayTo: '2099-12-31' });
    }
  }

  return {
    ...raw,
    facilityId: cleanOpsDocId(raw.facilityId || raw.id || raw.hotelId || raw.catalogHotelId || raw.publicId || '', 96),
    gid,
    sheetUrl,
    periods,
    noPricePrograms: raw.noPricePrograms === true || raw.np === true,
    sourceKind
  };
}

function registerCatalogEntryInMap(map, entry, { preferExisting = false } = {}) {
  if (!entry || typeof entry !== 'object') return;
  const setKey = (k) => {
    if (!k) return;
    if (preferExisting && map.has(k)) {
      const existing = map.get(k);
      if (Array.isArray(existing?.periods) && existing.periods.length > 0) {
        if (!existing.sheetUrl && entry.sheetUrl) existing.sheetUrl = entry.sheetUrl;
        if (!existing.gid && entry.gid) existing.gid = entry.gid;
        return;
      }
    }
    map.set(k, entry);
  };

  const idCandidates = [
    entry.facilityId,
    entry.catalogHotelId,
    entry.hotelId,
    entry.id,
    entry.publicId
  ].map((v) => cleanOpsDocId(v || '', 96)).filter(Boolean);
  for (const idVal of idCandidates) {
    setKey(idVal);
    setKey(`id:${idVal}`);
  }

  const codeCandidates = [
    entry.supplierCode,
    entry.shortSupplierCode,
    entry.code
  ].map((v) => cleanOpsDocId(v || '', 40).toUpperCase()).filter(Boolean);
  for (const cVal of codeCandidates) {
    setKey(`code:${cVal}`);
  }

  const gidVal = extractSheetGidFromUrl(entry.gid || entry.sheetGid || entry.tabGid || entry.sheetUrl || entry.priceSheetUrl || entry.productLink || '');
  if (gidVal) {
    setKey(`gid:${gidVal}`);
  }
}

export function buildCatalogLookupMap(catalogInput = null, extraSources = null) {
  const map = new Map();
  const ingestOne = (raw, sourceKind = 'catalog', opts = {}) => {
    const norm = normalizeCatalogEntryForEval(raw, sourceKind);
    if (norm) registerCatalogEntryInMap(map, norm, opts);
  };

  // 1) Explicit caller-supplied catalog (highest priority for tests & direct API calls)
  if (catalogInput) {
    if (Array.isArray(catalogInput)) {
      for (const entry of catalogInput) {
        ingestOne(entry, 'inline');
      }
    } else if (typeof catalogInput === 'object') {
      for (const [k, v] of Object.entries(catalogInput)) {
        if (!v || typeof v !== 'object') continue;
        ingestOne({ facilityId: k, ...v }, 'inline');
      }
    }
  }

  // 2) Tier-2 deep audit snapshot (productJson programs with bookFrom/bookTo/earlyBirdMinDays)
  if (extraSources && typeof extraSources === 'object') {
    if (extraSources.auditEntries && typeof extraSources.auditEntries === 'object') {
      for (const [hid, entry] of Object.entries(extraSources.auditEntries)) {
        if (!entry || typeof entry !== 'object') continue;
        ingestOne({
          facilityId: hid,
          hotelId: hid,
          gid: entry.g || entry.gid || '',
          sheetUrl: entry.u || entry.sheetUrl || '',
          pr: Array.isArray(entry.pr) ? entry.pr : (Array.isArray(entry.programs) ? entry.programs : []),
          noPricePrograms: entry.np === true || entry.noPricePrograms === true
        }, 'price_audit_v1', { preferExisting: true });
      }
    }
    for (const [prop, kind] of [
      ['metaIndexItems', 'meta_index'],
      ['ticketsItems', 'tickets_index'],
      ['landtoursItems', 'landtours_index']
    ]) {
      const list = Array.isArray(extraSources[prop]) ? extraSources[prop] : [];
      for (const item of list) {
        ingestOne(item, kind, { preferExisting: true });
      }
    }
  }

  return map;
}

export function resolveSupplierCatalogEntry(supplier = {}, catalogMap = null) {
  if (catalogMap instanceof Map && catalogMap.size > 0) {
    const idKeys = [
      cleanOpsDocId(supplier?.facilityId || '', 96),
      cleanOpsDocId(supplier?.catalogHotelId || '', 96),
      cleanOpsDocId(supplier?.hotelId || '', 96)
    ].filter(Boolean);
    for (const k of idKeys) {
      if (catalogMap.has(k)) return catalogMap.get(k);
      if (catalogMap.has(`id:${k}`)) return catalogMap.get(`id:${k}`);
    }

    const codeKeys = [
      cleanOpsDocId(supplier?.supplierCode || '', 40).toUpperCase(),
      cleanOpsDocId(supplier?.shortSupplierCode || '', 40).toUpperCase()
    ].filter(Boolean);
    for (const c of codeKeys) {
      if (catalogMap.has(`code:${c}`)) return catalogMap.get(`code:${c}`);
    }

    const gidKeys = [
      extractSheetGidFromUrl(supplier?.gid || ''),
      extractSheetGidFromUrl(supplier?.sheetGid || ''),
      extractSheetGidFromUrl(supplier?.priceSheetUrl || ''),
      extractSheetGidFromUrl(supplier?.productLink || ''),
      extractSheetGidFromUrl(supplier?.productSheetUrl || '')
    ].filter(Boolean);
    for (const g of gidKeys) {
      if (catalogMap.has(`gid:${g}`)) return catalogMap.get(`gid:${g}`);
    }
  }
  if (supplier?.priceSheetCatalogEntry && typeof supplier.priceSheetCatalogEntry === 'object') {
    return supplier.priceSheetCatalogEntry;
  }
  if (Array.isArray(supplier?.priceSheetPeriods) && supplier.priceSheetPeriods.length > 0) {
    return {
      periods: supplier.priceSheetPeriods,
      sheetUrl: sanitizeOpsText(supplier.priceSheetUrl || '', 400)
    };
  }
  if (supplier?.priceSheetValidTo) {
    return {
      periods: [{ validTo: String(supplier.priceSheetValidTo).slice(0, 10) }],
      sheetUrl: sanitizeOpsText(supplier.priceSheetUrl || '', 400)
    };
  }
  return null;
}

export function resolveSupplierPriceSheetInfo(supplier = {}, catalogMap = null, nowIso = '', options = null) {
  const opts = options && typeof options === 'object' ? options : {};
  const cat = resolveSupplierCatalogEntry(supplier, catalogMap);
  let effectiveOpts = opts;
  if (!cat && opts.autoLoadedCatalog === true) {
    if (opts.catalogAvailable === false) {
      effectiveOpts = { ...opts, catalogAvailable: false };
    } else if (supplier?.priceSheetConfirmedUnpriced !== true && supplier?.hasUnlinkedPriceSheet !== true) {
      // Fail-Closed in Live auto-loaded mode: unmatched suppliers go to PRICE_SOURCE_UNKNOWN
      // (Technical Reconciliation Queue) instead of falsely defaulting to NOT_PRICED_YET
      effectiveOpts = { ...opts, catalogAvailable: false };
    }
  }
  const ev = evaluateSupplierPriceSheetStatus(supplier, cat, nowIso, effectiveOpts);
  return {
    priceSheetStatus: ev.status,
    priceSheetLabel: ev.label,
    priceSheetNeedsCheck: Boolean(ev.needsCheck),
    priceSheetUrl: String(ev.link || supplier?.priceSheetUrl || supplier?.productLink || ''),
    noPriceNeeded: ev.status === SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED || supplier?.noPriceNeeded === true,
    matchedCatalogSource: cat?.sourceKind || ''
  };
}

function parseIndexDocItems(docData, fallbackKeys = ['items', 'hotels', 'tickets', 'landtours', 'tours']) {
  if (!docData || typeof docData !== 'object') return [];
  for (const jsonField of ['itemsJson', 'dataJson', 'ticketsJson', 'landtoursJson', 'entriesJson']) {
    if (typeof docData[jsonField] === 'string' && docData[jsonField].trim()) {
      try {
        const parsed = JSON.parse(docData[jsonField]);
        if (Array.isArray(parsed)) return parsed;
        for (const k of fallbackKeys) {
          if (Array.isArray(parsed?.[k])) return parsed[k];
        }
      } catch {
        return [];
      }
    }
  }
  for (const k of fallbackKeys) {
    if (Array.isArray(docData[k])) return docData[k];
  }
  return [];
}

function parsePriceAuditDocEntries(docData) {
  if (!docData || typeof docData !== 'object') return {};
  if (typeof docData.entriesJson === 'string' && docData.entriesJson.trim()) {
    try {
      const parsed = JSON.parse(docData.entriesJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      return {};
    }
  }
  if (docData.entries && typeof docData.entries === 'object' && !Array.isArray(docData.entries)) {
    return docData.entries;
  }
  return {};
}

const FUND_GROUP_DISPLAY_LABELS = Object.freeze({
  commit: 'Commit',
  voucher: 'Voucher',
  top_account: 'Top Account',
  quy_om: 'Quỹ Ôm'
});

function formatFundGroupsDisplayText(supplier = {}) {
  const groups = Array.isArray(supplier.fundGroups) ? supplier.fundGroups : [];
  const labels = [];
  for (const g of SUPPLIER_FUND_GROUP_KEYS) {
    if (groups.includes(g) && FUND_GROUP_DISPLAY_LABELS[g]) {
      labels.push(FUND_GROUP_DISPLAY_LABELS[g]);
    }
  }
  return labels.join(', ');
}

function deriveShortCodeForSupplier(supplier = {}) {
  const explicitShort = normalizeShortSupplierCode(supplier.shortSupplierCode);
  if (explicitShort) return explicitShort;
  const fromCode = normalizeShortSupplierCode(supplier.supplierCode);
  if (fromCode) return fromCode;
  return cleanOpsDocId(supplier.supplierCode || '', 40).toUpperCase();
}

/**
 * Pure v6.8.26 (#18 + #21): Build 1-way Web Live -> 2 Nguồn hàng tabs reverse-sync payload.
 * - Hard-blocks Pilot/non-live environments (403 PILOT_SYNC_TO_LIVE_SHEET_BLOCKED)
 * - Zero-Wipe guard on 0 active suppliers (409 ZERO_WIPE_EMPTY_CATALOG_ABORT)
 * - Strictly outputs ONLY the 3 trailing columns (NEVER touches Col U MÃ NỘI BỘ, To/CC, link, assignee, notes)
 */
export function buildNguonHangLiveSyncPayload({
  dataEnv = 'pilot',
  suppliers = [],
  catalogByFacilityId = null,
  catalogHotels = null,
  nowIso = ''
} = {}) {
  const envClean = String(dataEnv || '').trim().toLowerCase();
  if (envClean !== 'live') {
    return {
      ok: false,
      status: 403,
      error: 'PILOT_SYNC_TO_LIVE_SHEET_BLOCKED',
      dataEnv: envClean || 'pilot',
      message: 'Chặn cứng đồng bộ ngược từ môi trường Pilot/bản nháp sang Google Sheet Nguồn hàng thật.'
    };
  }

  const activeList = (Array.isArray(suppliers) ? suppliers : []).filter(
    (s) => s && typeof s === 'object' && s.isAliasRedirect !== true && s.active !== false
  );
  if (activeList.length < NGUON_HANG_LIVE_SYNC_SPEC.zeroWipeMinRows) {
    return {
      ok: false,
      status: 409,
      error: 'ZERO_WIPE_EMPTY_CATALOG_ABORT',
      dataEnv: 'live',
      totalSuppliers: 0,
      message: 'Danh sách NCC trống (0 bản ghi) — hủy đồng bộ ngược để bảo vệ Zero-Wipe.'
    };
  }

  const catalogMap = buildCatalogLookupMap(catalogByFacilityId || catalogHotels);
  const tsIso = String(nowIso || new Date().toISOString());
  const ksToanQuocRows = [];
  const commitVoucherTopRows = [];

  for (const s of activeList) {
    const supplierCode = cleanOpsDocId(s.supplierCode || s.id || '', 40).toUpperCase();
    const shortSupplierCode = deriveShortCodeForSupplier(s);
    const facilityId = cleanOpsDocId(s.facilityId || s.catalogHotelId || s.hotelId || '', 96);
    const fundGroupsLabel = formatFundGroupsDisplayText(s);
    const ps = resolveSupplierPriceSheetInfo(s, catalogMap, tsIso);
    const rowPayload = {
      supplierCode,
      shortSupplierCode,
      facilityId,
      legacyCodes: mergeSupplierLegacyCodes(s.legacyCodes, shortSupplierCode, s.legacySupplierCode, supplierCode),
      supplierName: sanitizeOpsText(s.name || s.supplierName || '', 160),
      trailingColumns: {
        'Mã NCC Web Live': shortSupplierCode,
        'Nhóm Quỹ Web Live': fundGroupsLabel,
        'Trạng thái Bảng giá': ps.priceSheetLabel
      },
      trailingValues: [shortSupplierCode, fundGroupsLabel, ps.priceSheetLabel],
      priceSheetStatus: ps.priceSheetStatus
    };

    const svcType = normalizeServiceType(s.serviceType, 'hotel');
    if (svcType === 'hotel' && !isTicketServiceSupplierRecord(s)) {
      ksToanQuocRows.push(rowPayload);
    }

    const groups = Array.isArray(s.fundGroups) ? s.fundGroups : [];
    const inCommitVoucherTop = Boolean(
      s.hasCommit === true
      || s.hasVoucher === true
      || s.hasTopAccount === true
      || s.hasCommitVoucher === true
      || groups.includes('commit')
      || groups.includes('voucher')
      || groups.includes('top_account')
    );
    if (inCommitVoucherTop) {
      commitVoucherTopRows.push(rowPayload);
    }
  }

  return {
    ok: true,
    status: 200,
    dataEnv: 'live',
    direction: 'web_live_to_sheet_one_way',
    writeMode: 'trailing_3_cols_only',
    targetTabs: [...NGUON_HANG_LIVE_SYNC_SPEC.tabs],
    trailingColumns: [...NGUON_HANG_LIVE_SYNC_SPEC.trailingColumns],
    protectedColumns: [...NGUON_HANG_LIVE_SYNC_SPEC.protectedColumns],
    protectedColU: true,
    totalSuppliers: activeList.length,
    tabs: {
      'KS TOÀN QUỐC': {
        tabName: 'KS TOÀN QUỐC',
        trailingColumns: [...NGUON_HANG_LIVE_SYNC_SPEC.trailingColumns],
        rowCount: ksToanQuocRows.length,
        rows: ksToanQuocRows
      },
      'COMMIT - VOUCHER - TOP ACCOUNT': {
        tabName: 'COMMIT - VOUCHER - TOP ACCOUNT',
        trailingColumns: [...NGUON_HANG_LIVE_SYNC_SPEC.trailingColumns],
        rowCount: commitVoucherTopRows.length,
        rows: commitVoucherTopRows
      }
    },
    generatedAt: tsIso
  };
}

/**
 * Pure v6.8.26 (#21): Build sync payload for tab 'NCC CHƯA CÓ GIÁ' (gid=2026122206).
 * - Hard-blocks Pilot/non-live (403 PILOT_SYNC_TO_LIVE_SHEET_BLOCKED)
 * - Zero-Wipe guard on 0 active suppliers (409 ZERO_WIPE_EMPTY_CATALOG_ABORT)
 * - Strictly 1 facility = 1 row for Live suppliers with canonical code but missing active price sheet
 * - Auto-removes suppliers once matched to a valid price sheet (HAS_PRICE_SHEET) or marked NO_PRICE_NEEDED
 * - Preserves prior assignee (Phụ trách), note (Ghi chú), and history (Lịch sử)
 */
export function buildUnpricedSuppliersSheetPayload({
  dataEnv = 'pilot',
  suppliers = [],
  catalogByFacilityId = null,
  catalogHotels = null,
  existingUnpricedRows = [],
  nowIso = ''
} = {}) {
  const envClean = String(dataEnv || '').trim().toLowerCase();
  if (envClean !== 'live') {
    return {
      ok: false,
      status: 403,
      error: 'PILOT_SYNC_TO_LIVE_SHEET_BLOCKED',
      dataEnv: envClean || 'pilot',
      message: 'Chặn cứng đồng bộ tab NCC CHƯA CÓ GIÁ từ môi trường Pilot/bản nháp.'
    };
  }

  const activeList = (Array.isArray(suppliers) ? suppliers : []).filter(
    (s) => s && typeof s === 'object' && s.isAliasRedirect !== true && s.active !== false
  );
  if (activeList.length < NGUON_HANG_LIVE_SYNC_SPEC.zeroWipeMinRows) {
    return {
      ok: false,
      status: 409,
      error: 'ZERO_WIPE_EMPTY_CATALOG_ABORT',
      dataEnv: 'live',
      totalSuppliers: 0,
      message: 'Danh sách NCC trống (0 bản ghi) — hủy đồng bộ tab NCC CHƯA CÓ GIÁ để bảo vệ Zero-Wipe.'
    };
  }

  const catalogMap = buildCatalogLookupMap(catalogByFacilityId || catalogHotels);
  const hasCatalogSource = Boolean(
    (catalogByFacilityId && typeof catalogByFacilityId === 'object' && Object.keys(catalogByFacilityId).length > 0)
    || (Array.isArray(catalogHotels) && catalogHotels.length > 0)
  );
  const tsIso = String(nowIso || new Date().toISOString());

  const prevByFacility = new Map();
  const prevByCode = new Map();
  for (const prev of (Array.isArray(existingUnpricedRows) ? existingUnpricedRows : [])) {
    if (!prev || typeof prev !== 'object') continue;
    const pfid = cleanOpsDocId(prev.facilityId || prev.idCoSo || '', 96);
    const pcode = cleanOpsDocId(prev.shortSupplierCode || prev.supplierCode || prev.maNcc || '', 40).toUpperCase();
    if (pfid && !prevByFacility.has(pfid)) prevByFacility.set(pfid, prev);
    if (pcode && !prevByCode.has(pcode)) prevByCode.set(pcode, prev);
  }

  const seenFacilityKeys = new Set();
  const rows = [];
  const expiredGroupRows = [];
  const pendingReconcileRows = [];
  const removedResolved = [];
  let preservedHistoryCount = 0;
  let expiredExcludedCount = 0;
  let technicalErrorExcludedCount = 0;

  for (const s of activeList) {
    if (isPilotSupplierRecord(s)) continue;
    const svcType = String(s.serviceType || 'hotel').trim().toLowerCase();
    if (svcType !== 'hotel') continue;
    const supplierCode = cleanOpsDocId(s.supplierCode || s.id || '', 40).toUpperCase();
    const shortCode = deriveShortCodeForSupplier(s);
    const hasCanonicalCode = Boolean(
      SHORT_SUPPLIER_CODE_RE.test(shortCode)
      || isLegacyOrCanonicalSupplierCode(supplierCode)
    );
    if (!hasCanonicalCode) continue;

    const facilityId = cleanOpsDocId(s.facilityId || s.catalogHotelId || s.hotelId || '', 96);
    const dedupeKey = facilityId || shortCode || supplierCode;
    if (!dedupeKey || seenFacilityKeys.has(dedupeKey)) continue;
    seenFacilityKeys.add(dedupeKey);

    const ps = s.priceSheetStatus
      ? {
          priceSheetStatus: s.priceSheetStatus,
          priceSheetLabel: s.priceSheetLabel || SUPPLIER_PRICE_SHEET_LABELS[s.priceSheetStatus] || s.priceSheetStatus,
          priceSheetUrl: s.priceSheetUrl || s.productLink || ''
        }
      : resolveSupplierPriceSheetInfo(s, catalogMap, tsIso, hasCatalogSource ? null : { catalogAvailable: false });
    const prev = (facilityId && prevByFacility.get(facilityId))
      || prevByCode.get(shortCode)
      || prevByCode.get(supplierCode)
      || null;

    const prevAssignee = sanitizeOpsText(prev?.assignee || prev?.phuTrach || s.priceAssignee || '', 120);
    const prevNote = sanitizeOpsText(prev?.note || prev?.ghiChu || '', 400);
    const prevHistory = sanitizeOpsText(prev?.history || prev?.lichSu || '', 600);
    if (prev && (prevAssignee || prevNote || prevHistory)) {
      preservedHistoryCount += 1;
    }

    // Strictly separate: ONLY truly NOT_PRICED_YET hotels belong in tab "NCC CHƯA CÓ GIÁ".
    // Expired prices (PRICE_EXPIRED) stay in "Hết hạn"; connection/mapping issues
    // (PRICE_SOURCE_UNKNOWN / PRICED_UNLINKED) stay in "Chờ đối chiếu" — NEVER merged here.
    if (ps.priceSheetStatus === SUPPLIER_PRICE_SHEET_STATUSES.PRICE_EXPIRED) {
      expiredExcludedCount += 1;
      expiredGroupRows.push({
        shortSupplierCode: shortCode,
        supplierCode,
        facilityId,
        supplierName: sanitizeOpsText(s.name || s.supplierName || '', 160),
        region: sanitizeOpsText(s.region || s.area || '', 80),
        priceSheetStatus: ps.priceSheetStatus,
        priceSheetLabel: ps.priceSheetLabel,
        group: 'expired'
      });
      continue;
    }
    if (
      ps.priceSheetStatus === SUPPLIER_PRICE_SHEET_STATUSES.PRICE_SOURCE_UNKNOWN
      || ps.priceSheetStatus === SUPPLIER_PRICE_SHEET_STATUSES.PRICED_UNLINKED
    ) {
      technicalErrorExcludedCount += 1;
      pendingReconcileRows.push({
        shortSupplierCode: shortCode,
        supplierCode,
        facilityId,
        supplierName: sanitizeOpsText(s.name || s.supplierName || '', 160),
        region: sanitizeOpsText(s.region || s.area || '', 80),
        priceSheetStatus: ps.priceSheetStatus,
        priceSheetLabel: ps.priceSheetLabel,
        group: 'pending_reconcile'
      });
      continue;
    }

    const isResolvedOutOfQueue = (
      ps.priceSheetStatus === SUPPLIER_PRICE_SHEET_STATUSES.HAS_PRICE_SHEET
      || ps.priceSheetStatus === SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED
      || ps.priceSheetStatus !== SUPPLIER_PRICE_SHEET_STATUSES.NOT_PRICED_YET
    );

    if (isResolvedOutOfQueue) {
      if (prev) {
        const resolvedNote = `${prevHistory ? `${prevHistory} | ` : ''}[${tsIso.slice(0, 10)}] Tự rời danh sách chờ (${ps.priceSheetLabel})`;
        removedResolved.push({
          shortSupplierCode: shortCode,
          supplierCode,
          facilityId,
          supplierName: sanitizeOpsText(s.name || s.supplierName || '', 160),
          resolvedStatus: ps.priceSheetStatus,
          resolvedLabel: ps.priceSheetLabel,
          assignee: prevAssignee,
          note: prevNote,
          history: resolvedNote,
          resolvedAt: tsIso
        });
      }
      continue;
    }

    rows.push({
      shortSupplierCode: shortCode,
      supplierCode,
      facilityId,
      supplierName: sanitizeOpsText(s.name || s.supplierName || '', 160),
      serviceType: sanitizeOpsText(s.serviceType || 'hotel', 40),
      region: sanitizeOpsText(s.region || s.area || '', 80),
      priceSheetStatus: ps.priceSheetStatus,
      priceSheetLabel: ps.priceSheetLabel,
      actionNeeded: 'Nhập bảng giá chuẩn lên Web',
      priceSheetUrl: sanitizeOpsText(ps.priceSheetUrl || s.priceSheetUrl || s.productLink || '', 400),
      detectedAt: tsIso.slice(0, 10),
      assignee: prevAssignee,
      note: prevNote,
      history: prevHistory || `[${tsIso.slice(0, 10)}] Đưa vào danh sách chờ làm giá`
    });
  }

  const emptyQueueValid = rows.length === 0;

  return {
    ok: true,
    status: 200,
    dataEnv: 'live',
    tabName: NGUON_HANG_LIVE_SYNC_SPEC.unpricedTab.title,
    gid: NGUON_HANG_LIVE_SYNC_SPEC.unpricedTab.gid,
    headerRow: 4,
    totalSuppliers: activeList.length,
    pendingCount: rows.length,
    emptyQueueValid,
    message: emptyQueueValid
      ? 'Chưa có khách sạn thật sự thiếu giá — Sheet trống là đúng'
      : `Có ${rows.length} khách sạn thật sự chưa có bảng giá cần đưa lên tab NCC CHƯA CÓ GIÁ.`,
    expiredExcludedCount,
    technicalErrorExcludedCount,
    expiredGroup: expiredGroupRows,
    pendingReconcileGroup: pendingReconcileRows,
    separatedGroups: {
      expired: {
        label: 'Hết hạn',
        count: expiredExcludedCount,
        rows: expiredGroupRows
      },
      pendingReconcile: {
        label: 'Chờ đối chiếu',
        count: technicalErrorExcludedCount,
        rows: pendingReconcileRows
      }
    },
    columnContract: {
      headerRow: 4,
      keyCols: ['A', 'K'],
      webManagedCols: ['B', 'C', 'D', 'E', 'F', 'H', 'I'],
      protectedCols: ['G', 'J']
    },
    removedResolvedCount: removedResolved.length,
    preservedHistoryCount,
    headers: ['Mã NCC Web Live', 'ID cơ sở', 'Tên cơ sở', 'Khu vực', 'Trạng thái Bảng giá', 'Phụ trách', 'Ghi chú', 'Lịch sử'],
    rows,
    removedResolved,
    generatedAt: tsIso
  };
}

function isServiceSupplierForScopeCount(supplier = {}) {
  if (!supplier || typeof supplier !== 'object') return false;
  if (isTicketServiceSupplierRecord(supplier)) return true;
  const svc = String(supplier.serviceType || 'hotel').trim().toLowerCase();
  if (svc && svc !== 'hotel' && svc !== 'resort' && svc !== 'villa') return true;
  const code = cleanOpsDocId(supplier.supplierCode || supplier.shortSupplierCode || '', 40).toUpperCase();
  return /^(?:VMB|VE|XE|NH|TOUR|DT|TT)\d+$/i.test(code);
}

/**
 * T30-2 (v6.11.41): Compute dynamic scope explanation without stale hardcoded 333 / 335 copy.
 * Preserves legacy metadata fields on `scopeExplanation` for backward compatibility while
 * setting dynamic `ctvCatalogScope` (default fallback 332), `realSupplierScope`, `serviceSupplierCount`,
 * and clear dynamic `explanationVi`.
 */
export function normalizePricingEmailAuditScopeExplanation(
  audit,
  { suppliers = [], explicitCtvCount = null, metaIndexCount = 0 } = {}
) {
  if (!audit || typeof audit !== 'object') return audit;
  const activeReal = (Array.isArray(suppliers) ? suppliers : []).filter(
    (s) => s && typeof s === 'object' && s.isAliasRedirect !== true && s.active !== false && !isPilotSupplierRecord(s) && !isPilotServiceSupplierRecord(s)
  );
  const explicitNum = Number(explicitCtvCount);
  const metaNum = Number(metaIndexCount);
  const ctvScope = (Number.isFinite(explicitNum) && explicitNum > 0)
    ? Math.floor(explicitNum)
    : ((Number.isFinite(metaNum) && metaNum > 0) ? Math.floor(metaNum) : 332);
  const realCount = Number.isFinite(Number(audit?.scopeExplanation?.realSupplierScope))
    ? Number(audit.scopeExplanation.realSupplierScope)
    : activeReal.length;
  const serviceCount = activeReal.filter((s) => isServiceSupplierForScopeCount(s)).length;

  return {
    ...audit,
    scopeExplanation: {
      ...(audit.scopeExplanation || {}),
      ctvCatalogScope: ctvScope,
      realSupplierScope: realCount,
      serviceSupplierCount: serviceCount,
      doNotSumScopes: true,
      combinedSumForbidden: true,
      explanationVi: `Danh mục Cổng CTV (${ctvScope} thẻ KS hiển thị) và Danh mục NCC trong KLV (${realCount} NCC, đã gồm ${serviceCount} NCC dịch vụ) là 2 nguồn độc lập — không cộng dồn và không coi các KS chưa ghép mã là lỗi giá.`
    }
  };
}

function canMapCommit2027Product(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  return canManageSuppliers(actor);
}

function canUpdateSuppliers(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv' || role === 'collaborator') return false;
  return Boolean(canManageSuppliers(actor) || actor?.isOperator);
}

function canApproveCommitContract(actor) {
  if (!actor) return false;
  const role = String(actor.staffRole || '').toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true
    || role === 'founder'
    || role === 'director'
    || role === 'agm'
    || actor.permissions?.ops_commit_approve === true
  );
}

function normalizeCommitUnit(raw) {
  const u = String(raw || 'room').trim().toLowerCase();
  if (VALID_COMMIT_UNITS.has(u)) return u;
  if (u === 'phòng' || u === 'phong') return 'room';
  return 'room';
}

function sanitizeLockBatches(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seen = new Set();
  for (let i = 0; i < rawList.length && out.length < 100; i++) {
    const b = rawList[i];
    if (!b || typeof b !== 'object') continue;
    const codeRef = sanitizeOpsText(b.codeRef || b.supplierCodeRef || '', 40).toUpperCase();
    const rooms = Math.max(0, Math.floor(Number(b.rooms ?? b.qty ?? 0) || 0));
    const checkIn = normalizeIsoDate(b.checkIn);
    const checkOut = normalizeIsoDate(b.checkOut);
    if (!codeRef && !checkIn && !checkOut && rooms <= 0) continue;
    let lockId = cleanOpsDocId(b.lockId || b.id || `lock_${Date.now()}_${i + 1}`, 64);
    if (!lockId || seen.has(lockId)) lockId = `lock_${Date.now()}_${i + 1}`;
    seen.add(lockId);
    const rawSt = String(b.status || 'active').trim().toLowerCase();
    const status = ['active', 'released', 'cancelled'].includes(rawSt) ? rawSt : 'active';
    out.push({
      lockId,
      codeRef,
      roomName: sanitizeOpsText(b.roomName || b.roomType || '', 120),
      rooms,
      checkIn,
      checkOut,
      status,
      confirmed: b.confirmed !== false,
      note: sanitizeOpsText(b.note || '', 300)
    });
  }
  return out;
}

async function assertNoForbiddenPriceSheet(body) {
  const candidates = [];
  const collectFromObj = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const key of ['sheetId', 'sourceSheetId', 'targetSheetId', 'priceSheetId', 'spreadsheetId', 'spreadsheetUrl', 'sourceUrl']) {
      if (obj[key]) candidates.push(obj[key]);
    }
  };
  collectFromObj(body);
  collectFromObj(body?.supplier);
  collectFromObj(body?.patch);
  collectFromObj(body?.contract);
  if (Array.isArray(body?.facilities)) {
    for (const f of body.facilities) collectFromObj(f);
  }
  for (const val of candidates) {
    if (await isForbiddenTargetSheetId(val)) {
      throw Object.assign(new Error('Khong duoc phep dong bo hoac ghi vao bang tinh BAO GIA TOAN QUOC.'), {
        status: 403,
        code: 'FORBIDDEN_PRICE_SHEET'
      });
    }
  }
}

function buildAmbiguousEntryId(item, idx) {
  const fid = cleanOpsDocId(item?.facilityId || item?.id || '', 48);
  const nameSlug = foldVi(item?.name || item?.hotelName || item?.facilityName || `row_${idx}`)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleanOpsDocId(`amb_${fid || 'noid'}_${nameSlug || idx}`, 96);
}

/**
 * Parse 3-column Pilot supplier email rows:
 * Supports structured body.rows ([{ supplierCode, name, bookingEmail }] or [[code, name, email]])
 * as well as pasted TSV / pipe / CSV text in body.rawText.
 */
export function parsePilotEmailRows(body = {}) {
  const out = [];
  const pushRow = (code, name, email, rowIndex) => {
    const cleanCode = cleanOpsDocId(String(code || '').trim().toUpperCase(), 40).toUpperCase();
    const cleanName = sanitizeOpsText(name || '', 160);
    const rawEmail = sanitizeOpsText(email || '', 200).toLowerCase();
    // Skip blank lines and obvious header rows
    if (!cleanCode && !cleanName && !rawEmail) return;
    const codeFold = foldVi(cleanCode);
    const emailFold = foldVi(rawEmail);
    if ((codeFold === 'mancc' || codeFold === 'ma_ncc' || codeFold === 'suppliercode') && (emailFold.includes('email') || !rawEmail)) {
      return;
    }
    out.push({
      rowNumber: rowIndex + 1,
      inputCode: cleanCode,
      inputName: cleanName,
      rawEmail
    });
  };

  if (Array.isArray(body.rows) && body.rows.length > 0) {
    body.rows.forEach((r, idx) => {
      if (Array.isArray(r)) {
        pushRow(r[0], r[1], r[2], idx);
      } else if (r && typeof r === 'object') {
        pushRow(
          r.supplierCode ?? r.code ?? r.maNcc ?? r.ma_ncc ?? '',
          r.name ?? r.facilityName ?? r.supplierName ?? r.tenCoSo ?? '',
          r.bookingEmail ?? r.email ?? r.emailDatPhong ?? '',
          idx
        );
      }
    });
    return out;
  }

  const rawText = String(body.rawText || body.text || '').trim();
  if (!rawText) return out;
  const lines = rawText.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let cols;
    if (trimmed.includes('\t')) cols = trimmed.split('\t');
    else if (trimmed.includes('|')) cols = trimmed.split('|');
    else if (trimmed.includes(';')) cols = trimmed.split(';');
    else cols = trimmed.split(',');
    const trimmedCols = cols.map((c) => c.trim().replace(/^["']|["']$/g, '').trim());
    if (trimmedCols.length >= 3) {
      pushRow(trimmedCols[0], trimmedCols[1], trimmedCols[2], idx);
    } else if (trimmedCols.length === 2) {
      pushRow(trimmedCols[0], '', trimmedCols[1], idx);
    } else {
      pushRow(trimmedCols[0], '', '', idx);
    }
  });
  return out;
}

/**
 * Parse 9-column integrated supplier email table (Columns A..I ONLY — Column J is HARD DROPPED).
 *   A (0): supplierCode (required primary key, e.g. KS0001)
 *   B (1): supplierName (informational only, NEVER used for fuzzy matching)
 *   C (2): area / region (optional)
 *   D (3): serviceType (optional)
 *   E (4): bookingEmail (primary To)
 *   F (5): bookingCcEmails (multiple CCs separated by ';')
 *   G (6): emailVerifiedStatus (e.g. 'Đã xác minh')
 *   H (7): ttksId
 *   I (8): facilityId (Portal CTV facilityId for 1-1 cross-check)
 *   J (9+): HARD IGNORED
 */
export function parseIntegratedEmailRows(body = {}) {
  const out = [];
  const rowOffset = Math.max(0, Math.floor(Number(body?.rowOffset) || 0));
  const pushRow = (rawObj, rowIndex) => {
    const code = cleanOpsDocId(String(rawObj.supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
    const supplierName = sanitizeOpsText(rawObj.supplierName || '', 160);
    const area = sanitizeOpsText(rawObj.area || '', 80);
    const serviceType = sanitizeOpsText(rawObj.serviceType || '', 40);
    const rawTo = sanitizeOpsText(rawObj.bookingEmail || '', 200).toLowerCase();
    const rawCc = Array.isArray(rawObj.bookingCcEmails)
      ? rawObj.bookingCcEmails.map((x) => sanitizeOpsText(x || '', 200)).join(';')
      : sanitizeOpsText(rawObj.bookingCcEmails || '', 1000);
    const emailVerifiedStatus = sanitizeOpsText(rawObj.emailVerifiedStatus || '', 60);
    const ttksId = sanitizeOpsText(rawObj.ttksId || '', 64);
    const facilityId = cleanOpsDocId(rawObj.facilityId || '', 96);

    if (!code && !supplierName && !rawTo && !rawCc && !facilityId && !ttksId) return;
    const codeFold = foldVi(code).replace(/[^a-z0-9]+/g, '');
    const nameFold = foldVi(supplierName).replace(/[^a-z0-9]+/g, '');
    const emailFold = foldVi(rawTo);
    const statusFold = foldVi(emailVerifiedStatus);
    if (
      (
        codeFold === 'mancc'
        || codeFold === 'suppliercode'
        || codeFold === 'macoso'
        || (!code && (nameFold === 'tencoso' || nameFold === 'tenkhachsan' || nameFold === 'suppliername'))
      )
      && (emailFold.includes('email') || statusFold.includes('trang thai') || !rawTo)
    ) {
      return;
    }

    out.push({
      rowNumber: rowIndex + 1 + rowOffset,
      inputCode: code,
      supplierName,
      area,
      serviceType,
      rawTo,
      rawCc,
      emailVerifiedStatus,
      ttksId,
      facilityId
    });
  };

  if (Array.isArray(body.rows) && body.rows.length > 0) {
    body.rows.forEach((r, idx) => {
      if (Array.isArray(r)) {
        // Strictly read indices 0..8 (A..I); index 9+ (Column J and beyond) is NEVER read
        // Row 3 Sheet header: A=Mã NCC, B=Tên cơ sở, C=Loại NCC, D=Khu vực, E=TO, F=CC, G=Trạng thái email, H=TTKS ID, I=ID cơ sở CTV
        pushRow({
          supplierCode: r[0],
          supplierName: r[1],
          serviceType: r[2],
          area: r[3],
          bookingEmail: r[4],
          bookingCcEmails: r[5],
          emailVerifiedStatus: r[6],
          ttksId: r[7],
          facilityId: r[8]
        }, idx);
      } else if (r && typeof r === 'object') {
        // Strictly ignore any Column J keys (colJ, columnJ, j, reference, noteJ)
        pushRow({
          supplierCode: r.supplierCode ?? r.code ?? r.maNcc ?? r.ma_ncc ?? r['Mã NCC'] ?? r['Mã NCC Web'] ?? r.colA ?? r.A ?? '',
          supplierName: r.supplierName ?? r.name ?? r.tenCoSo ?? r.facilityName ?? r['Tên cơ sở'] ?? r.colB ?? r.B ?? '',
          serviceType: r.serviceType ?? r.loaiDichVu ?? r.loaiNcc ?? r['Loại NCC'] ?? r['Loại dịch vụ'] ?? r.colC ?? r.C ?? '',
          area: r.area ?? r.region ?? r.khuVuc ?? r['Khu vực'] ?? r.colD ?? r.D ?? '',
          bookingEmail: r.bookingEmail ?? r.toEmail ?? r.to ?? r.To ?? r.email ?? r.emailChinh ?? r['Email đặt dịch vụ'] ?? r.colE ?? r.E ?? '',
          bookingCcEmails: r.bookingCcEmails ?? r.ccEmails ?? r.cc ?? r.CC ?? r.emailCc ?? r.colF ?? r.F ?? '',
          emailVerifiedStatus: r.emailVerifiedStatus ?? r.emailStatus ?? r.trangThaiEmail ?? r.status ?? r.Status ?? r['Trạng thái'] ?? r.colG ?? r.G ?? '',
          ttksId: r.ttksId ?? r.ttks_id ?? r.ttks ?? r.colH ?? r.H ?? '',
          facilityId: r.facilityId ?? r.idCoSo ?? r['ID cơ sở'] ?? r.portalFacilityId ?? r.hotelId ?? r.colI ?? r.I ?? ''
        }, idx);
      }
    });
    return out;
  }

  const rawText = String(body.rawText || body.text || '').trim();
  if (!rawText) return out;
  const lines = rawText.split(/\r?\n/);
  lines.forEach((line, idx) => {
    if (!line.trim()) return;
    let cols;
    if (line.includes('\t')) cols = line.split('\t');
    else if (line.includes('|')) cols = line.split('|');
    else cols = line.split(',');
    // Slice strictly to 9 columns (A..I), hard dropping column J (index 9+)
    const trimmedCols = cols.slice(0, 9).map((c) => c.trim().replace(/^["']|["']$/g, '').trim());
    pushRow({
      supplierCode: trimmedCols[0] || '',
      supplierName: trimmedCols[1] || '',
      serviceType: trimmedCols[2] || '',
      area: trimmedCols[3] || '',
      bookingEmail: trimmedCols[4] || '',
      bookingCcEmails: trimmedCols[5] || '',
      emailVerifiedStatus: trimmedCols[6] || '',
      ttksId: trimmedCols[7] || '',
      facilityId: trimmedCols[8] || ''
    }, idx);
  });
  return out;
}

/**
 * Build deterministic lookup maps for supplier email sync (T21-M18B):
 *   - byCode: Col A canonical supplierCode, alias redirects, shortSupplierCode, legacySupplierCode & legacyCodes
 *   - facilityOwnerById: Col I facilityId -> canonical supplierCode
 *   - byUniqueTtksId: Col H ttksId -> canonical supplierCode ONLY when unique across ops_suppliers
 * NEVER performs fuzzy name or email domain matching!
 */
export function buildSupplierEmailLookupMaps(supplierDocs = [], facilityDocs = []) {
  const byCode = new Map();
  const canonicalSuppliers = [];
  for (const d of (Array.isArray(supplierDocs) ? supplierDocs : [])) {
    if (!d || typeof d !== 'object') continue;
    const rawData = d.data && typeof d.data === 'object' ? d.data : d;
    const code = cleanOpsDocId(d.id || rawData.supplierCode || '', 40).toUpperCase();
    if (!code) continue;
    const record = { ...rawData, supplierCode: code };
    byCode.set(code, record);
    const dataCode = cleanOpsDocId(rawData.supplierCode || '', 40).toUpperCase();
    if (dataCode && !byCode.has(dataCode)) byCode.set(dataCode, record);
    const shortCode = normalizeShortSupplierCode(rawData.shortSupplierCode);
    if (shortCode && !byCode.has(shortCode)) byCode.set(shortCode, record);
    if (record.isAliasRedirect !== true) {
      canonicalSuppliers.push(record);
      const legacyCandidates = [
        rawData.legacySupplierCode,
        ...(Array.isArray(rawData.legacyCodes) ? rawData.legacyCodes : []),
        ...(Array.isArray(rawData.aliasCodes) ? rawData.aliasCodes : [])
      ];
      for (const rawLegacy of legacyCandidates) {
        const lc = cleanOpsDocId(rawLegacy || '', 40).toUpperCase();
        if (lc && !byCode.has(lc)) byCode.set(lc, record);
      }
    }
  }

  const facilityOwnerById = new Map();
  for (const fd of (Array.isArray(facilityDocs) ? facilityDocs : [])) {
    if (!fd || typeof fd !== 'object') continue;
    const rawData = fd.data && typeof fd.data === 'object' ? fd.data : fd;
    const fid = cleanOpsDocId(fd.id || rawData.facilityId || '', 96);
    const owner = cleanOpsDocId(rawData.supplierCode || '', 40).toUpperCase();
    if (fid && owner) facilityOwnerById.set(fid, owner);
  }
  for (const sup of canonicalSuppliers) {
    const idCandidates = [
      sup.facilityId,
      sup.catalogHotelId,
      sup.supplierId,
      sup.hotelId,
      sup.sourceFacilityId,
      sup.sourceHotelId
    ];
    for (const rawId of idCandidates) {
      const cid = cleanOpsDocId(rawId || '', 96);
      if (cid && !facilityOwnerById.has(cid)) {
        facilityOwnerById.set(cid, sup.supplierCode);
      }
    }
  }

  const ttksCounts = new Map();
  const ttksOwnerCandidate = new Map();
  for (const sup of canonicalSuppliers) {
    const tk = sanitizeOpsText(sup.ttksId || '', 64).toUpperCase();
    if (!tk) continue;
    ttksCounts.set(tk, (ttksCounts.get(tk) || 0) + 1);
    if (!ttksOwnerCandidate.has(tk)) ttksOwnerCandidate.set(tk, sup.supplierCode);
  }
  const byUniqueTtksId = new Map();
  for (const [tk, count] of ttksCounts.entries()) {
    if (count === 1) {
      byUniqueTtksId.set(tk, ttksOwnerCandidate.get(tk));
    }
  }

  return { byCode, facilityOwnerById, byUniqueTtksId };
}

/**
 * Pure deterministic supplier matcher for EMAIL NHÀ CUNG CẤP (T21-M18B).
 * Shared by ops-sheet-bridge.js and ops-suppliers.js.
 * Priority when Col A (inputCode) is blank:
 *   1. Col I facilityId via facilityOwnerById
 *   2. Col H ttksId via byUniqueTtksId (ONLY if unique and no conflicting facilityId)
 * Rejects Col I / Col H conflicts (FACILITY_TTKS_MISMATCH) and NEVER fuzzy-matches by name or domain.
 */
export function resolveSupplierEmailMatch({ row = {}, byCode = new Map(), facilityOwnerById = new Map(), byUniqueTtksId = new Map() } = {}) {
  const resolveCanonicalDoc = (rawCode) => {
    const code = cleanOpsDocId(rawCode || '', 40).toUpperCase();
    if (!code) return null;
    let doc = byCode.get(code) || null;
    if (doc?.isAliasRedirect === true && doc.supersededByCode) {
      const nextCode = cleanOpsDocId(doc.supersededByCode, 40).toUpperCase();
      doc = byCode.get(nextCode) || null;
    }
    if (!doc || doc.isAliasRedirect === true) return null;
    return doc;
  };

  const inputCode = cleanOpsDocId(row?.inputCode || '', 40).toUpperCase();
  const rowFacId = cleanOpsDocId(row?.facilityId || '', 96);
  const rowTtksId = sanitizeOpsText(row?.ttksId || '', 64).toUpperCase();

  if (inputCode) {
    const doc = resolveCanonicalDoc(inputCode);
    if (!doc) {
      return {
        ok: false,
        reason: 'UNKNOWN_SUPPLIER_CODE_NO_AUTOCREATE',
        supplierCode: inputCode,
        facilityId: rowFacId
      };
    }
    const canonicalCode = doc.supplierCode;
    const existingFacId = cleanOpsDocId(doc.facilityId || '', 96);
    const isHotel = String(doc.serviceType || 'hotel').toLowerCase() === 'hotel';

    if (rowFacId) {
      const ownerRaw = facilityOwnerById.get(rowFacId) || '';
      const ownerDoc = ownerRaw ? resolveCanonicalDoc(ownerRaw) : null;
      const ownerCode = ownerDoc?.supplierCode || ownerRaw;
      if ((existingFacId && existingFacId !== rowFacId) || (ownerCode && ownerCode !== canonicalCode)) {
        return {
          ok: false,
          reason: 'FACILITY_ID_MISMATCH',
          supplierCode: canonicalCode,
          facilityId: rowFacId,
          expectedFacilityId: existingFacId,
          mappedSupplierCode: ownerCode || ''
        };
      }
    } else if (existingFacId || isHotel) {
      return {
        ok: false,
        reason: 'MISSING_FACILITY_ID_CROSSCHECK',
        supplierCode: canonicalCode,
        facilityId: '',
        expectedFacilityId: existingFacId
      };
    }

    if (rowTtksId) {
      const ttksOwnerRaw = byUniqueTtksId.get(rowTtksId) || '';
      const ttksDoc = ttksOwnerRaw ? resolveCanonicalDoc(ttksOwnerRaw) : null;
      if (ttksDoc && ttksDoc.supplierCode !== canonicalCode) {
        return {
          ok: false,
          reason: 'FACILITY_TTKS_MISMATCH',
          supplierCode: canonicalCode,
          facilityId: rowFacId,
          ttksId: rowTtksId,
          candidateIds: [canonicalCode, ttksDoc.supplierCode]
        };
      }
    }

    return {
      ok: true,
      doc,
      supplierCode: canonicalCode,
      matchedBy: 'supplier_code',
      needsColAWriteback: false
    };
  }

  // Col A (inputCode) is BLANK -> deterministic Col I (facilityId) -> Col H (unique ttksId)
  const facOwnerRaw = rowFacId ? (facilityOwnerById.get(rowFacId) || '') : '';
  const ttksOwnerRaw = rowTtksId ? (byUniqueTtksId.get(rowTtksId) || '') : '';
  const facDoc = facOwnerRaw ? resolveCanonicalDoc(facOwnerRaw) : null;
  const ttksDoc = ttksOwnerRaw ? resolveCanonicalDoc(ttksOwnerRaw) : null;

  if (rowFacId && rowTtksId && facDoc && ttksDoc && facDoc.supplierCode !== ttksDoc.supplierCode) {
    return {
      ok: false,
      reason: 'FACILITY_TTKS_MISMATCH',
      supplierCode: facDoc.supplierCode,
      facilityId: rowFacId,
      ttksId: rowTtksId,
      candidateIds: [facDoc.supplierCode, ttksDoc.supplierCode]
    };
  }

  if (facDoc) {
    return {
      ok: true,
      doc: facDoc,
      supplierCode: facDoc.supplierCode,
      matchedBy: 'facility_id',
      needsColAWriteback: true
    };
  }

  if (ttksDoc) {
    const existingFacId = cleanOpsDocId(ttksDoc.facilityId || '', 96);
    if (rowFacId && existingFacId && existingFacId !== rowFacId) {
      return {
        ok: false,
        reason: 'FACILITY_TTKS_MISMATCH',
        supplierCode: ttksDoc.supplierCode,
        facilityId: rowFacId,
        expectedFacilityId: existingFacId,
        ttksId: rowTtksId,
        candidateIds: [ttksDoc.supplierCode]
      };
    }
    return {
      ok: true,
      doc: ttksDoc,
      supplierCode: ttksDoc.supplierCode,
      matchedBy: 'unique_ttks_id',
      needsColAWriteback: true
    };
  }

  return {
    ok: false,
    reason: rowFacId
      ? 'UNKNOWN_FACILITY_ID_NO_AUTOCREATE'
      : (rowTtksId ? 'AMBIGUOUS_OR_UNKNOWN_TTKS_ID' : 'MISSING_SUPPLIER_CODE'),
    supplierCode: '',
    facilityId: rowFacId,
    ttksId: rowTtksId
  };
}

async function resolveCanonicalSupplierDoc(env, saToken, rawCode, fetcher) {
  const code = cleanOpsDocId(rawCode || '', 40).toUpperCase();
  if (!code) return null;
  const snap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SUPPLIERS, code, fetcher);
  if (!snap || !snap.data) return null;
  if (snap.data.isAliasRedirect === true && snap.data.supersededByCode) {
    const nextCode = cleanOpsDocId(snap.data.supersededByCode, 40).toUpperCase();
    const targetSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SUPPLIERS, nextCode, fetcher);
    if (targetSnap && targetSnap.data) {
      return { supplierCode: nextCode, ...targetSnap.data };
    }
  }
  return { supplierCode: code, ...snap.data };
}

/* ==================== ACTION HANDLERS ==================== */

async function handleList(env, saToken, body, fetcher, corsHeaders, nowMs = Date.now()) {
  const hasInlineCatalog = Boolean(body?.catalogByFacilityId || body?.catalogHotels);
  const vaultKey = String(body?.vaultKey || env?.CTV_VAULT_KEY || '').trim();
  const phoneSyncStateDocName = fsDocName(env, SUPPLIER_PHONE_SYNC_META_COLLECTION, SUPPLIER_PHONE_SYNC_META_DOC_ID);
  const batchDocNames = [
    fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID),
    fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_MAPPINGS_DOC_ID),
    fsDocName(env, 'portal_public', PUBLIC_SUPPLIER_MEMBERSHIP_DOC_ID),
    fsDocName(env, 'portal_public', 'design'),
    phoneSyncStateDocName
  ];
  const priceAuditDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, PRICE_AUDIT_DOC_ID);
  const vaultMetaDocName = vaultKey ? fsDocName(env, `portal_vault/${encodeURIComponent(vaultKey)}/meta`, 'index') : '';
  const publicCatalogDocName = fsDocName(env, 'portal_public', 'catalog_index');
  const ticketsDocName = fsDocName(env, 'portal_public', 'tickets_index');
  const landtoursDocName = fsDocName(env, 'portal_public', 'landtours_index');

  if (!hasInlineCatalog) {
    batchDocNames.push(priceAuditDocName);
    if (vaultMetaDocName) batchDocNames.push(vaultMetaDocName);
    batchDocNames.push(publicCatalogDocName, ticketsDocName, landtoursDocName);
  }

  let subrequestCount = 0;
  const countedFetcher = (u, init) => {
    subrequestCount += 1;
    return fetcher(u, init);
  };

  async function loadSingleDocsConsolidated() {
    try {
      const bMap = await fsBatchGetDocs(env, saToken, batchDocNames, null, countedFetcher);
      if (bMap instanceof Map && bMap.size > 0) {
        return {
          queueDoc: bMap.get(batchDocNames[0])?.exists ? { data: bMap.get(batchDocNames[0]).data } : null,
          commit2027MappingsDoc: bMap.get(batchDocNames[1])?.exists ? { data: bMap.get(batchDocNames[1]).data } : null,
          publicMembershipsDoc: bMap.get(batchDocNames[2])?.exists ? { data: bMap.get(batchDocNames[2]).data } : null,
          portalDesignDoc: bMap.get(batchDocNames[3])?.exists ? { data: bMap.get(batchDocNames[3]).data } : null,
          phoneSyncStateDoc: bMap.get(phoneSyncStateDocName)?.exists ? { data: bMap.get(phoneSyncStateDocName).data } : null,
          priceAuditDoc: !hasInlineCatalog && bMap.get(priceAuditDocName)?.exists ? { data: bMap.get(priceAuditDocName).data } : null,
          vaultMetaDoc: !hasInlineCatalog && vaultMetaDocName && bMap.get(vaultMetaDocName)?.exists ? { data: bMap.get(vaultMetaDocName).data } : null,
          publicCatalogDoc: !hasInlineCatalog && bMap.get(publicCatalogDocName)?.exists ? { data: bMap.get(publicCatalogDocName).data } : null,
          ticketsDoc: !hasInlineCatalog && bMap.get(ticketsDocName)?.exists ? { data: bMap.get(ticketsDocName).data } : null,
          landtoursDoc: !hasInlineCatalog && bMap.get(landtoursDocName)?.exists ? { data: bMap.get(landtoursDocName).data } : null
        };
      }
    } catch {
      // Fallback for minimal test mocks without :batchGet
    }
    const [qD, mD, pmD, pdD, psD, aD, vD, pD, tD, lD] = await Promise.all([
      fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, countedFetcher).catch(() => null),
      fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_MAPPINGS_DOC_ID, countedFetcher).catch(() => null),
      fsGetDoc(env, saToken, 'portal_public', PUBLIC_SUPPLIER_MEMBERSHIP_DOC_ID, countedFetcher).catch(() => null),
      fsGetDoc(env, saToken, 'portal_public', 'design', countedFetcher).catch(() => null),
      hasInlineCatalog ? Promise.resolve(null) : fsGetDoc(env, saToken, SUPPLIER_PHONE_SYNC_META_COLLECTION, SUPPLIER_PHONE_SYNC_META_DOC_ID, countedFetcher).catch(() => null),
      hasInlineCatalog ? Promise.resolve(null) : fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, PRICE_AUDIT_DOC_ID, countedFetcher).catch(() => null),
      (hasInlineCatalog || !vaultKey) ? Promise.resolve(null) : fsGetDoc(env, saToken, `portal_vault/${encodeURIComponent(vaultKey)}/meta`, 'index', countedFetcher).catch(() => null),
      hasInlineCatalog ? Promise.resolve(null) : fsGetDoc(env, saToken, 'portal_public', 'catalog_index', countedFetcher).catch(() => null),
      hasInlineCatalog ? Promise.resolve(null) : fsGetDoc(env, saToken, 'portal_public', 'tickets_index', countedFetcher).catch(() => null),
      hasInlineCatalog ? Promise.resolve(null) : fsGetDoc(env, saToken, 'portal_public', 'landtours_index', countedFetcher).catch(() => null)
    ]);
    return { queueDoc: qD, commit2027MappingsDoc: mD, publicMembershipsDoc: pmD, portalDesignDoc: pdD, phoneSyncStateDoc: psD, priceAuditDoc: aD, vaultMetaDoc: vD, publicCatalogDoc: pD, ticketsDoc: tD, landtoursDoc: lD };
  }

  const [allDocs, commitDocs, allotStaffDocs, allotCtvDocs, singleDocs] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 500, maxDocs: 2000, maxPages: 6 }, countedFetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIER_COMMITS, { pageSize: 500, maxDocs: 1000, maxPages: 3 }, countedFetcher).catch(() => []),
    fsDrainCollection(env, saToken, 'portal_allotment_staff', { pageSize: 500, maxDocs: 1000, maxPages: 3 }, countedFetcher).catch(() => []),
    fsDrainCollection(env, saToken, 'portal_allotment_ctv', { pageSize: 500, maxDocs: 1000, maxPages: 3 }, countedFetcher).catch(() => []),
    loadSingleDocsConsolidated()
  ]);
  const {
    queueDoc,
    commit2027MappingsDoc,
    publicMembershipsDoc,
    portalDesignDoc,
    phoneSyncStateDoc,
    priceAuditDoc,
    vaultMetaDoc,
    publicCatalogDoc,
    ticketsDoc,
    landtoursDoc
  } = singleDocs;

  // M35.01 Auto 30-min TTL Read-Through Supplier Phone Sync (KS TOÀN QUỐC -> COMMIT -> KHÁCH SẠN KHÁC)
  const rawSuppliersForPhoneSync = (Array.isArray(allDocs) ? allDocs : []).map((d) => ({
    supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
    ...(d?.data || {})
  }));
  const phoneSyncResult = await maybeReadThroughSyncSupplierPhones(
    env,
    saToken,
    rawSuppliersForPhoneSync,
    fetcher,
    {
      hasInlineCatalog,
      skipReadThrough: body?.skipPhoneReadThrough === true || body?.skipReadThrough === true,
      forceRefresh: body?.forcePhoneRefresh === true,
      nowMs,
      metaDoc: { loaded: true, data: phoneSyncStateDoc?.data || null }
    }
  );
  if (Array.isArray(phoneSyncResult?.appliedUpdates) && phoneSyncResult.appliedUpdates.length > 0) {
    const updatedPhonesByCode = new Map(phoneSyncResult.appliedUpdates.map((u) => [u.supplierCode, u.nextDoc]));
    for (const d of (Array.isArray(allDocs) ? allDocs : [])) {
      const code = cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase();
      if (code && updatedPhonesByCode.has(code)) {
        d.data = { ...(d.data || {}), ...updatedPhonesByCode.get(code) };
      }
    }
  }

  // Build lookup of already-linked canonical Live suppliers so stale historical ambiguous_queue
  // rows NEVER wipe fundGroups or inflate pending counts for cleanly linked suppliers.
  const linkedLiveCodes = new Set();
  const linkedLiveFacilityIds = new Set();
  for (const d of (Array.isArray(allDocs) ? allDocs : [])) {
    const rec = d?.data || {};
    if (rec.isAliasRedirect === true || rec.active === false) continue;
    if (rec.ambiguousPending === true) continue;
    const c = cleanOpsDocId(d?.id || rec.supplierCode || '', 40).toUpperCase();
    const fid = cleanOpsDocId(rec.facilityId || rec.catalogHotelId || '', 96);
    if (c && fid && isLegacyOrCanonicalSupplierCode(c)) {
      linkedLiveCodes.add(c);
      linkedLiveFacilityIds.add(fid);
    }
  }

  const rawQueue = Array.isArray(queueDoc?.data?.entries) ? queueDoc.data.entries : [];
  const pendingQueue = rawQueue.filter((e) => {
    if (!e || e.status === 'resolved') return false;
    const c = cleanOpsDocId(e.supplierCode || e.inputCode || '', 40).toUpperCase();
    const fid = cleanOpsDocId(e.facilityId || '', 96);
    // Prune stale queue entries whose supplier is already cleanly linked in ops_suppliers
    if ((c && linkedLiveCodes.has(c)) || (fid && linkedLiveFacilityIds.has(fid))) {
      return false;
    }
    return true;
  });
  const pendingAmbiguousCodes = new Set();
  const pendingAmbiguousFacilityIds = new Set();
  for (const e of pendingQueue) {
    const c = cleanOpsDocId(e.supplierCode || e.inputCode || '', 40).toUpperCase();
    const fid = cleanOpsDocId(e.facilityId || '', 96);
    const isRejectedInboundMismatch = e.reason === 'FACILITY_ID_MISMATCH' || e.reason === 'FACILITY_MAPPED_TO_OTHER_SUPPLIER';
    if (fid) pendingAmbiguousFacilityIds.add(fid);
    if (c && !isRejectedInboundMismatch) pendingAmbiguousCodes.add(c);
  }

  // Build Commit / Voucher / Top Account & Quỹ Ôm membership maps strictly by supplierCode <-> facilityId (keeps membership even when stock = 0)
  const commitExplicitCodes = new Set();
  const commitExplicitFacilityIds = new Set();
  const voucherCodes = new Set();
  const voucherFacilityIds = new Set();
  const topAccountCodes = new Set();
  const topAccountFacilityIds = new Set();
  const commitCodes = new Set();
  const commitFacilityIds = new Set();
  for (const cd of (Array.isArray(commitDocs) ? commitDocs : [])) {
    const d = cd?.data || {};
    if (d.hasCommitContract === false && d.hasCommitVoucher !== true) continue;
    const isVoucherUnit = String(d.unit || '').toLowerCase() === 'voucher';
    const hasExplicitCommit = Boolean(
      d.hasCommitContract === true
      || Number(d.totalCommitQuota || 0) > 0
      || (Array.isArray(d.lockBatches) && d.lockBatches.length > 0)
    );
    const hasLegacyFlag = d.hasCommitVoucher === true;
    if (!hasExplicitCommit && !hasLegacyFlag && !isVoucherUnit) continue;
    const code = cleanOpsDocId(cd.id || d.supplierCode || '', 40).toUpperCase();
    const fid = cleanOpsDocId(d.facilityId || d.hotelId || '', 96);
    if (isVoucherUnit) {
      if (code) voucherCodes.add(code);
      if (fid) voucherFacilityIds.add(fid);
    } else if (hasExplicitCommit) {
      if (code) commitExplicitCodes.add(code);
      if (fid) commitExplicitFacilityIds.add(fid);
    } else if (hasLegacyFlag) {
      if (code) commitCodes.add(code);
      if (fid) commitFacilityIds.add(fid);
    }
  }

  // Include all explicitly mapped Commit / Voucher / Top ACC 2027 suppliers (preserving exact category without fake-assigning)
  const mapped2027Obj = commit2027MappingsDoc?.data?.mappings && typeof commit2027MappingsDoc.data.mappings === 'object'
    ? commit2027MappingsDoc.data.mappings
    : {};
  for (const mEntry of Object.values(mapped2027Obj)) {
    if (!mEntry || typeof mEntry !== 'object') continue;
    const code = cleanOpsDocId(mEntry.supplierCode || '', 40).toUpperCase();
    const fid = cleanOpsDocId(mEntry.facilityId || '', 96);
    const catTok = normalizeFundGroupTokenV6820(mEntry.category || '');
    if (catTok === 'commit') {
      if (code) commitExplicitCodes.add(code);
      if (fid) commitExplicitFacilityIds.add(fid);
    } else if (catTok === 'voucher') {
      if (code) voucherCodes.add(code);
      if (fid) voucherFacilityIds.add(fid);
    } else if (catTok === 'top_account') {
      if (code) topAccountCodes.add(code);
      if (fid) topAccountFacilityIds.add(fid);
    } else {
      if (code) commitCodes.add(code);
      if (fid) commitFacilityIds.add(fid);
    }
  }

  // Include unified public memberships (portal_public/supplier_memberships & portal_public/design)
  // so Commit / Voucher / Top Account ticked in KLV or synced to CTV always stay 100% consistent.
  const pubMemByFac = publicMembershipsDoc?.data?.byFacilityId && typeof publicMembershipsDoc.data.byFacilityId === 'object'
    ? publicMembershipsDoc.data.byFacilityId
    : {};
  for (const [fidKey, mem] of Object.entries(pubMemByFac)) {
    if (!mem || typeof mem !== 'object') continue;
    const fid = cleanOpsDocId(fidKey, 96);
    const code = cleanOpsDocId(mem.supplierCode || '', 40).toUpperCase();
    const groups = Array.isArray(mem.fundGroups) ? mem.fundGroups : [];
    if (mem.hasCommit === true || groups.includes('commit')) {
      if (code) commitExplicitCodes.add(code);
      if (fid) commitExplicitFacilityIds.add(fid);
    }
    if (mem.hasVoucher === true || groups.includes('voucher')) {
      if (code) voucherCodes.add(code);
      if (fid) voucherFacilityIds.add(fid);
    }
    if (mem.hasTopAccount === true || groups.includes('top_account')) {
      if (code) topAccountCodes.add(code);
      if (fid) topAccountFacilityIds.add(fid);
    }
  }
  const designBadges = portalDesignDoc?.data?.fundBadgesByHotelId && typeof portalDesignDoc.data.fundBadgesByHotelId === 'object'
    ? portalDesignDoc.data.fundBadgesByHotelId
    : {};
  for (const [hidKey, badge] of Object.entries(designBadges)) {
    if (!badge || typeof badge !== 'object') continue;
    const fid = cleanOpsDocId(hidKey, 96);
    const code = cleanOpsDocId(badge.supplierCode || '', 40).toUpperCase();
    const groups = Array.isArray(badge.fundGroups) ? badge.fundGroups : [];
    if (badge.hasCommit === true || groups.includes('commit')) {
      if (code) commitExplicitCodes.add(code);
      if (fid) commitExplicitFacilityIds.add(fid);
    }
    if (badge.hasVoucher === true || groups.includes('voucher')) {
      if (code) voucherCodes.add(code);
      if (fid) voucherFacilityIds.add(fid);
    }
    if (badge.hasTopAccount === true || groups.includes('top_account')) {
      if (code) topAccountCodes.add(code);
      if (fid) topAccountFacilityIds.add(fid);
    }
  }

  const quyOmCodes = new Set();
  const quyOmFacilityIds = new Set();
  for (const ad of [...(Array.isArray(allotStaffDocs) ? allotStaffDocs : []), ...(Array.isArray(allotCtvDocs) ? allotCtvDocs : [])]) {
    const d = ad?.data || {};
    if (d.active === false) continue;
    const docId = cleanOpsDocId(ad?.id || '', 96);
    const fid = cleanOpsDocId(d.facilityId || d.hotelId || docId, 96);
    const code = cleanOpsDocId(d.supplierCode || '', 40).toUpperCase();
    if (fid) quyOmFacilityIds.add(fid);
    if (code) quyOmCodes.add(code);
  }

  const fundCtx = {
    commitExplicitCodes,
    commitExplicitFacilityIds,
    voucherCodes,
    voucherFacilityIds,
    topAccountCodes,
    topAccountFacilityIds,
    commitCodes,
    commitFacilityIds,
    quyOmCodes,
    quyOmFacilityIds,
    pendingAmbiguousCodes,
    pendingAmbiguousFacilityIds
  };

  const qFold = foldVi(body?.q || '');
  const svcFilter = String(body?.serviceType || '').trim().toLowerCase();
  const selectedFundGroups = normalizeFundGroupFilter(body?.fundGroup ?? body?.fundGroups);
  const rawPriceFilter = body?.priceSheetStatus ?? body?.priceSheetStatuses ?? '';
  const selectedPriceStatuses = Array.isArray(rawPriceFilter)
    ? rawPriceFilter.map((v) => String(v || '').trim().toUpperCase()).filter((v) => Boolean(SUPPLIER_PRICE_SHEET_STATUSES[v]))
    : String(rawPriceFilter || '').split(/[,;]/).map((v) => v.trim().toUpperCase()).filter((v) => Boolean(SUPPLIER_PRICE_SHEET_STATUSES[v]));
  const auditEntries = hasInlineCatalog ? {} : parsePriceAuditDocEntries(priceAuditDoc?.data);
  const metaIndexItems = hasInlineCatalog
    ? []
    : (parseIndexDocItems(vaultMetaDoc?.data).length > 0
      ? parseIndexDocItems(vaultMetaDoc?.data)
      : parseIndexDocItems(publicCatalogDoc?.data));
  const ticketsItems = hasInlineCatalog ? [] : parseIndexDocItems(ticketsDoc?.data);
  const landtoursItems = hasInlineCatalog ? [] : parseIndexDocItems(landtoursDoc?.data);

  const catalogMap = buildCatalogLookupMap(
    body?.catalogByFacilityId || body?.catalogHotels || null,
    hasInlineCatalog ? null : { auditEntries, metaIndexItems, ticketsItems, landtoursItems }
  );
  const catalogAvailable = hasInlineCatalog
    ? true
    : (Object.keys(auditEntries).length > 0 || metaIndexItems.length > 0 || ticketsItems.length > 0 || landtoursItems.length > 0);
  const priceEvalOpts = hasInlineCatalog
    ? { catalogAvailable: true, autoLoadedCatalog: false }
    : { catalogAvailable, autoLoadedCatalog: true };
  const evalNowIso = String(body?.nowIso || new Date().toISOString());
  const hasEmailVerifiedFilter = body?.emailVerified !== undefined && body?.emailVerified !== null && body?.emailVerified !== '';
  const wantEmailVerified = body?.emailVerified === true || body?.emailVerified === 'true';
  const includeInactive = body?.includeInactive === true;
  const includePilot = body?.includePilot === true;

  const normalizedAll = (Array.isArray(allDocs) ? allDocs : []).map((d) => {
    const base = {
      supplierCode: String(d.id || d.data?.supplierCode || '').trim().toUpperCase(),
      ...(d.data || {})
    };
    const resolvedFunds = resolveSupplierFundGroups(base, fundCtx);
    const cleanFacId = cleanOpsDocId(base.facilityId || '', 96);
    const cleanCatId = cleanOpsDocId(base.catalogHotelId || '', 96);
    const facilityLinkStatus = (cleanFacId || cleanCatId) ? 'linked' : 'unlinked';
    const shortSupplierCode = deriveShortCodeForSupplier(base);
    const legacyCodes = mergeSupplierLegacyCodes(base.legacyCodes, shortSupplierCode, base.legacySupplierCode);
    const priceInfo = resolveSupplierPriceSheetInfo({
      ...base,
      facilityId: cleanFacId,
      catalogHotelId: cleanCatId,
      shortSupplierCode
    }, catalogMap, evalNowIso, priceEvalOpts);
    const emailGroup = classifySupplierEmailGroupT30(base);
    const isPilot = isPilotSupplierRecord(base);
    const rawPhoneText = sanitizeSupplierPhoneRawText(base.phoneRawText ?? base.phone ?? '');
    const commitContactPhone = sanitizeSupplierPhoneRawText(base.commitContactPhone ?? '');
    const secondaryContactPhone = sanitizeSupplierPhoneRawText(base.secondaryContactPhone ?? '');
    const publicPhone = sanitizeSupplierPhoneRawText(base.publicPhone ?? base.publicHotelPhone ?? base.hotelPublicPhone ?? '', 80);
    const address = sanitizeOpsText(base.address ?? base.hotelAddress ?? '', 280);
    const checkInTime = sanitizeOpsText(base.checkInTime ?? '', 32);
    const checkOutTime = sanitizeOpsText(base.checkOutTime ?? '', 32);
    const contentOwnerRaw = sanitizeOpsText(base.contentOwnerRaw || '', 120);
    const contentOwnerStaffId = String(base.contentOwnerStaffId || '').trim().toUpperCase();
    const contentOwnerName = sanitizeOpsText(base.contentOwnerName || '', 120);
    const contentOwnerStatus = String(
      base.contentOwnerStatus
      || (contentOwnerRaw ? 'pending_verification' : 'unassigned')
    ).trim();
    const contentOwnerStaffStatus = String(base.contentOwnerStaffStatus || '').trim();
    const contentOwnerWarning = sanitizeOpsText(base.contentOwnerWarning || '', 160);
    const contentOwnerLabel = sanitizeOpsText(
      base.contentOwnerLabel
      || (contentOwnerStatus === 'unassigned'
        ? 'Chưa phân công'
        : (contentOwnerStatus === 'pending_verification'
          ? 'Chờ đối chiếu'
          : (contentOwnerName || contentOwnerRaw || 'Chưa phân công'))),
      160
    );
    return {
      ...base,
      shortSupplierCode,
      legacyCodes,
      facilityId: cleanFacId,
      catalogHotelId: cleanCatId,
      catalogHotelName: sanitizeOpsText(base.catalogHotelName || '', 160),
      facilityLinkStatus,
      phone: rawPhoneText,
      phoneRawText: rawPhoneText,
      commitContactPhone,
      secondaryContactPhone,
      publicPhone,
      publicHotelPhone: publicPhone,
      address,
      checkInTime,
      checkOutTime,
      phoneNeedsReview: base.phoneNeedsReview === true,
      phoneReviewReason: String(base.phoneReviewReason || ''),
      phoneSource: String(base.phoneSource || ''),
      contentOwnerRaw,
      contentOwnerStaffId,
      contentOwnerName,
      contentOwnerStatus,
      contentOwnerStaffStatus,
      contentOwnerLabel,
      contentOwnerWarning,
      bookingCcEmails: Array.isArray(base.bookingCcEmails) ? base.bookingCcEmails : [],
      bookingCcText: normalizeSupplierCcSemicolonT30(base.bookingCcEmails || [], base.bookingEmail || ''),
      emailVerifiedStatus: base.emailVerifiedStatus || base.emailStatus || (emailGroup === 'verified' ? 'Đã xác minh' : (emailGroup === 'needs_review' ? 'Chờ xác minh' : 'Chưa có email')),
      emailGroup,
      isPilot,
      fundGroups: resolvedFunds.fundGroups,
      hasCommit: resolvedFunds.hasCommit,
      hasVoucher: resolvedFunds.hasVoucher,
      hasTopAccount: resolvedFunds.hasTopAccount,
      hasQuyOm: resolvedFunds.hasQuyOm,
      hasCommitVoucher: resolvedFunds.hasCommitVoucher,
      legacyCommitVoucherPending: resolvedFunds.legacyCommitVoucherPending,
      isPendingAmbiguous: resolvedFunds.isPendingAmbiguous,
      priceSheetStatus: priceInfo.priceSheetStatus,
      priceSheetLabel: priceInfo.priceSheetLabel,
      priceSheetNeedsCheck: priceInfo.priceSheetNeedsCheck,
      priceSheetUrl: priceInfo.priceSheetUrl,
      noPriceNeeded: priceInfo.noPriceNeeded,
      catalogHidden: base.catalogHidden === true,
      catalogHiddenAt: String(base.catalogHiddenAt || ''),
      catalogHiddenReason: String(base.catalogHiddenReason || '')
    };
  });

  // Exclude alias redirects AND filter out Pilot records (KS9001..KS9005) from real Live stats
  const activeDirectoryWithPilot = normalizedAll.filter((s) => s.isAliasRedirect !== true && s.active !== false);
  const pilotExcludedCount = activeDirectoryWithPilot.filter((s) => s.isPilot === true).length;
  const activeDirectory = activeDirectoryWithPilot.filter((s) => s.isPilot !== true);

  const totalFacilities = activeDirectory.length;
  const schemeCCount = activeDirectory.filter((s) => isValidSupplierCodeV684(s.supplierCode)).length;
  const legacyCodeCount = activeDirectory.filter((s) => LEGACY_NCC_RE.test(s.supplierCode)).length;
  const codedCount = activeDirectory.filter((s) => isLegacyOrCanonicalSupplierCode(s.supplierCode)).length;
  const verifiedEmailCount = activeDirectory.filter((s) => s.emailGroup === 'verified').length;
  const needsReviewEmailCount = activeDirectory.filter((s) => s.emailGroup === 'needs_review').length;
  const missingBookingEmailCount = activeDirectory.filter((s) => s.emailGroup === 'missing_to').length;
  const emailGroupCounts = {
    verified: verifiedEmailCount,
    needs_review: needsReviewEmailCount,
    missing_to: missingBookingEmailCount
  };

  const priceSheetStatusCounts = {};
  for (const stKey of Object.values(SUPPLIER_PRICE_SHEET_STATUSES)) {
    priceSheetStatusCounts[stKey] = activeDirectory.filter((s) => s.priceSheetStatus === stKey).length;
  }

  const fundGroupCounts = {
    commit: activeDirectory.filter((s) => !s.isPendingAmbiguous && s.hasCommit).length,
    voucher: activeDirectory.filter((s) => !s.isPendingAmbiguous && s.hasVoucher).length,
    top_account: activeDirectory.filter((s) => !s.isPendingAmbiguous && s.hasTopAccount).length,
    quy_om: activeDirectory.filter((s) => !s.isPendingAmbiguous && s.hasQuyOm).length,
    legacy_pending: activeDirectory.filter((s) => !s.isPendingAmbiguous && s.legacyCommitVoucherPending).length,
    commit_voucher: activeDirectory.filter((s) => !s.isPendingAmbiguous && s.hasCommitVoucher).length,
    both: activeDirectory.filter((s) => !s.isPendingAmbiguous && s.hasCommitVoucher && s.hasQuyOm).length,
    ungrouped: activeDirectory.filter((s) => !s.isPendingAmbiguous && !s.hasCommitVoucher && !s.hasQuyOm).length
  };

  // Deduplicate by canonical supplierCode (a supplier in multiple fund groups appears ONCE)
  const forOrderCreate = body?.forOrderCreate === true || body?.excludePaymentServiceOnly === true;
  let excludedPaymentServiceOnlyCount = 0;
  const seenCodes = new Set();
  let suppliers = normalizedAll.filter((s) => {
    if (s.isAliasRedirect === true) return false;
    if (!includeInactive && s.active === false) return false;
    if (!includePilot && s.isPilot === true) return false;
    if (seenCodes.has(s.supplierCode)) return false;
    seenCodes.add(s.supplierCode);
    if (forOrderCreate && isPaymentServiceOnlySupplier(s)) {
      excludedPaymentServiceOnlyCount += 1;
      return false;
    }
    if (svcFilter && svcFilter !== 'all' && String(s.serviceType || '').toLowerCase() !== svcFilter) return false;
    if (selectedFundGroups.length > 0) {
      if (s.isPendingAmbiguous) return false;
      if (!matchesSupplierFundGroupFilter(s, selectedFundGroups)) return false;
    }
    if (selectedPriceStatuses.length > 0 && !selectedPriceStatuses.includes(s.priceSheetStatus)) {
      return false;
    }
    if (hasEmailVerifiedFilter && Boolean(s.emailVerified) !== wantEmailVerified) return false;
    if (qFold) {
      const hay = foldVi([
        s.supplierCode,
        s.shortSupplierCode,
        s.legacySupplierCode,
        Array.isArray(s.legacyCodes) ? s.legacyCodes.join(' ') : '',
        s.name,
        s.facilityId,
        s.catalogHotelId,
        s.catalogHotelName,
        s.ttksId,
        s.region,
        s.bookingEmail,
        Array.isArray(s.bookingCcEmails) ? s.bookingCcEmails.join(' ') : '',
        s.phone,
        s.phoneRawText,
        s.commitContactPhone,
        s.publicPhone,
        s.address,
        s.contentOwnerName,
        s.contentOwnerRaw,
        s.contentOwnerStaffId,
        s.contactName,
        s.notes
      ].join(' '));
      if (!hay.includes(qFold)) return false;
    }
    return true;
  });

  suppliers.sort((a, b) => String(a.supplierCode || '').localeCompare(String(b.supplierCode || '')));

  const auditMeta = normalizePricingEmailAuditScopeExplanation(
    computeSupplierPricingEmailAudit({
      suppliers: activeDirectory,
      catalogByFacilityId: body?.catalogByFacilityId || null,
      catalogHotels: body?.catalogHotels || null,
      ctvCatalogCount: body?.ctvCatalogCount ?? (metaIndexItems.length > 0 ? metaIndexItems.length : 332),
      nowIso: evalNowIso
    }),
    {
      suppliers: activeDirectory,
      explicitCtvCount: body?.ctvCatalogCount ?? null,
      metaIndexCount: metaIndexItems.length
    }
  );

  const includeResolved = body?.includeResolved === true;
  const ambiguousSyncQueue = includeResolved
    ? rawQueue
    : pendingQueue;

  return jsonResponse({
    ok: true,
    suppliers,
    total: suppliers.length,
    forOrderCreate,
    excludedPaymentServiceOnlyCount,
    totalFacilities,
    realSupplierCount: auditMeta.scopeExplanation.realSupplierScope,
    totalIncludingPilot: activeDirectoryWithPilot.length,
    pilotExcludedCount: typeof pilotExcludedCount === 'number' ? pilotExcludedCount : auditMeta.pilotExcludedCount,
    codedCount,
    schemeCCount,
    legacyCodeCount,
    missingBookingEmailCount,
    verifiedEmailCount,
    missingToCount: auditMeta.email.missingToCount,
    unverifiedToCount: auditMeta.email.unverifiedToCount,
    verifiedToCount: auditMeta.email.verifiedToCount,
    needsReviewEmailCount,
    emailGroupCounts,
    pricingEmailAuditSummary: {
      pricing: {
        evaluatedHotelCount: auditMeta.pricing.evaluatedHotelCount,
        activePriceCount: auditMeta.pricing.activePriceCount,
        missingPriceCount: auditMeta.pricing.missingPriceCount,
        expiredPriceCount: auditMeta.pricing.expiredPriceCount,
        pendingTechMappingCount: auditMeta.pricing.pendingTechMappingCount,
        excludedFromHotelPricingCount: auditMeta.pricing.excludedFromHotelPricingCount
      },
      email: {
        totalEvaluatedCount: auditMeta.email.totalEvaluatedCount,
        missingToCount: auditMeta.email.missingToCount,
        unverifiedToCount: auditMeta.email.unverifiedToCount,
        verifiedToCount: auditMeta.email.verifiedToCount,
        hasCcCount: auditMeta.email.hasCcCount
      },
      scopeExplanation: auditMeta.scopeExplanation
    },
    fundGroupCounts,
    priceSheetStatusCounts,
    priceSheetLabels: SUPPLIER_PRICE_SHEET_LABELS,
    catalogAvailable,
    catalogSourcesMeta: {
      hasInlineCatalog,
      auditCount: Object.keys(auditEntries).length,
      auditUpdatedAt: String(priceAuditDoc?.data?.updatedAt || ''),
      metaIndexCount: metaIndexItems.length,
      ticketsCount: ticketsItems.length,
      landtoursCount: landtoursItems.length,
      subrequestCount
    },
    phoneSyncMeta: phoneSyncResult.phoneSyncMeta,
    appliedFundGroups: selectedFundGroups,
    appliedPriceSheetStatuses: selectedPriceStatuses,
    nextPageToken: '',
    ambiguousSyncQueue,
    pendingAmbiguousCount: pendingQueue.length
  }, 200, corsHeaders);
}

async function handleSeedFacilities(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen khoi tao danh muc NCC.' },
      403,
      corsHeaders
    );
  }

  const facilities = Array.isArray(body?.facilities) ? body.facilities : null;
  if (!facilities || facilities.length === 0) {
    return jsonResponse({ ok: false, error: 'FACILITIES_REQUIRED', message: 'Can truyen mang facilities de khoi tao NCC.' }, 400, corsHeaders);
  }
  if (facilities.length > 600) {
    return jsonResponse({ ok: false, error: 'BATCH_TOO_LARGE', message: 'Toi da 600 co so moi lan khoi tao.' }, 400, corsHeaders);
  }

  const validItems = [];
  const ambiguousInputs = [];
  const seenInputIds = new Set();
  const nowIso = new Date().toISOString();

  facilities.forEach((raw, idx) => {
    const facilityId = cleanOpsDocId(raw?.facilityId || raw?.id || raw?.hotelId || raw?.publicId || '', 96);
    const name = sanitizeOpsText(raw?.name || raw?.hotelName || raw?.facilityName || '', 160);
    const candidateIds = Array.isArray(raw?.candidateIds) ? raw.candidateIds.filter(Boolean) : [];
    const isAmbiguous = Boolean(
      !facilityId
      || raw?.ambiguous === true
      || raw?.matchStatus === 'ambiguous'
      || candidateIds.length > 1
    );

    if (isAmbiguous) {
      ambiguousInputs.push({
        entryId: buildAmbiguousEntryId(raw, idx),
        facilityId,
        facilityName: name || `Co so #${idx + 1}`,
        region: sanitizeOpsText(raw?.region || raw?.location || '', 80),
        serviceType: normalizeServiceType(raw?.serviceType, 'hotel'),
        reason: !facilityId ? 'MISSING_FACILITY_ID' : 'AMBIGUOUS_MATCH',
        candidateIds: candidateIds.slice(0, 10),
        status: 'pending',
        createdAt: nowIso
      });
      return;
    }

    if (seenInputIds.has(facilityId)) return;
    seenInputIds.add(facilityId);
    const email = normalizeEmail(raw?.bookingEmail || raw?.email || '');
    const rawPhoneSeed = sanitizeSupplierPhoneRawText(raw?.phoneRawText ?? raw?.phone ?? '');
    validItems.push({
      facilityId,
      name: name || facilityId,
      region: sanitizeOpsText(raw?.region || raw?.location || '', 80),
      serviceType: normalizeServiceType(raw?.serviceType, 'hotel'),
      bookingEmail: email,
      emailVerified: Boolean(raw?.emailVerified === true && email),
      phone: rawPhoneSeed,
      phoneRawText: rawPhoneSeed,
      contactName: sanitizeOpsText(raw?.contactName || '', 120),
      bankInfo: sanitizeOpsText(raw?.bankInfo || '', 300),
      paymentTerms: sanitizeOpsText(raw?.paymentTerms || '', 200),
      roomTypeNames: normalizeRoomTypeNames(raw?.roomTypeNames || raw?.roomTypes || []),
      notes: sanitizeOpsText(raw?.notes || '', 600)
    });
  });

  const created = [];
  const skippedExisting = [];
  const ambiguousAdded = [];

  const totalChunks = Math.max(1, Math.ceil(validItems.length / SEED_CHUNK_SIZE));
  for (let c = 0; c < totalChunks; c++) {
    const chunk = validItems.slice(c * SEED_CHUNK_SIZE, (c + 1) * SEED_CHUNK_SIZE);
    const isLastChunk = c === totalChunks - 1;
    const chunkAmbiguous = isLastChunk ? ambiguousInputs : [];
    if (chunk.length === 0 && chunkAmbiguous.length === 0) continue;

    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const prefixesUsed = Array.from(new Set(chunk.map((it) => prefixForSupplierType(it.serviceType))));
      const counterDocNames = prefixesUsed.map((p) => fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIdForPrefix(p)));
      const queueName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID);
      const facilityNames = chunk.map((it) => fsDocName(env, OPS_COLLECTIONS.FACILITIES, it.facilityId));
      const toRead = [...counterDocNames, ...facilityNames];
      if (chunkAmbiguous.length > 0) toRead.push(queueName);

      const snapMap = await tx.batchGet(toRead);
      const seqByPrefix = {};
      const mutatedPrefixes = new Set();
      for (const p of prefixesUsed) {
        const cName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIdForPrefix(p));
        const cData = snapMap.get(cName)?.data || {};
        seqByPrefix[p] = Math.max(0, Number(cData.currentSeq) || 0);
      }

      const chunkCreated = [];
      const chunkSkipped = [];

      for (const item of chunk) {
        const facDocName = fsDocName(env, OPS_COLLECTIONS.FACILITIES, item.facilityId);
        const existingFac = snapMap.get(facDocName);
        if (existingFac?.exists && existingFac.data?.supplierCode) {
          // Strict 1-to-1 immutability: NEVER allocate a second supplier code for an existing facilityId
          chunkSkipped.push({
            facilityId: item.facilityId,
            supplierCode: existingFac.data.supplierCode,
            name: existingFac.data.facilityName || item.name
          });
          continue;
        }

        const prefix = prefixForSupplierType(item.serviceType);
        seqByPrefix[prefix] = (seqByPrefix[prefix] || 0) + 1;
        mutatedPrefixes.add(prefix);
        const supplierCode = formatSupplierCodeByType(item.serviceType, seqByPrefix[prefix]);

        tx.set(OPS_COLLECTIONS.FACILITIES, item.facilityId, {
          facilityId: item.facilityId,
          supplierCode,
          facilityName: item.name,
          region: item.region,
          serviceType: item.serviceType,
          active: true,
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        });

        tx.set(OPS_COLLECTIONS.SUPPLIERS, supplierCode, {
          supplierCode,
          facilityId: item.facilityId,
          name: item.name,
          serviceType: item.serviceType,
          region: item.region,
          bookingEmail: item.bookingEmail,
          emailVerified: item.emailVerified,
          emailVerifiedBy: item.emailVerified ? actor.email : '',
          emailVerifiedAt: item.emailVerified ? nowIso : '',
          phone: item.phone,
          contactName: item.contactName,
          bankInfo: item.bankInfo,
          paymentTerms: item.paymentTerms,
          roomTypeNames: item.roomTypeNames,
          notes: item.notes,
          source: 'facility_seed',
          isAliasRedirect: false,
          active: true,
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        });

        chunkCreated.push({ facilityId: item.facilityId, supplierCode, name: item.name });
      }

      for (const p of mutatedPrefixes) {
        const cid = counterIdForPrefix(p);
        tx.set(OPS_COLLECTIONS.COUNTERS, cid, {
          counterId: cid,
          dataEnv: 'global',
          prefix: p,
          startNumber: 1,
          currentSeq: seqByPrefix[p],
          updatedAt: nowIso
        });
      }

      const chunkAmbAdded = [];
      if (chunkAmbiguous.length > 0) {
        const prevQueueData = snapMap.get(queueName)?.data || {};
        const prevEntries = Array.isArray(prevQueueData.entries) ? prevQueueData.entries.slice() : [];
        const existingEntryIds = new Set(prevEntries.map((e) => e?.entryId).filter(Boolean));
        for (const amb of chunkAmbiguous) {
          if (existingEntryIds.has(amb.entryId)) continue;
          existingEntryIds.add(amb.entryId);
          prevEntries.push(amb);
          chunkAmbAdded.push(amb);
        }
        if (chunkAmbAdded.length > 0) {
          tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, {
            entries: prevEntries,
            updatedAt: nowIso
          });
        }
      }

      if (chunkCreated.length > 0 || chunkAmbAdded.length > 0) {
        appendOpsAuditInTx(tx, {
          actor,
          action: 'seed_facilities',
          entityType: 'supplier_batch',
          entityId: `chunk_${c + 1}`,
          dataEnv: 'shared',
          detail: {
            createdCount: chunkCreated.length,
            skippedExistingCount: chunkSkipped.length,
            ambiguousAddedCount: chunkAmbAdded.length
          }
        });
      }

      return { chunkCreated, chunkSkipped, chunkAmbAdded };
    }, { fetcher });

    created.push(...txOut.chunkCreated);
    skippedExisting.push(...txOut.chunkSkipped);
    ambiguousAdded.push(...txOut.chunkAmbAdded);
  }

  return jsonResponse({
    ok: true,
    createdCount: created.length,
    skippedExistingCount: skippedExisting.length,
    ambiguousCount: ambiguousAdded.length,
    created,
    skippedExisting,
    ambiguousAdded
  }, 200, corsHeaders);
}

async function handleCreateSupplier(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen tao ho so NCC.' },
      403,
      corsHeaders
    );
  }

  const src = (body?.supplier && typeof body.supplier === 'object') ? body.supplier : body;
  const name = sanitizeOpsText(src?.name || '', 160);
  if (!name) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_NAME_REQUIRED', message: 'Vui long nhap ten nha cung cap.' }, 400, corsHeaders);
  }

  const serviceType = normalizeServiceType(src?.serviceType, 'hotel');
  const explicitLegacyFormat = Boolean(
    body?.codeFormat === 'short_v6826'
    || src?.codeFormat === 'short_v6826'
    || body?.codeFormat === 'legacy_v684'
    || src?.codeFormat === 'legacy_v684'
    || body?.useShortCode === true
    || src?.useShortCode === true
  );
  const useT30CodeFlow = Boolean(
    body?.codeFormat === 't30'
    || src?.codeFormat === 't30'
    || body?.t30Atomic === true
    || src?.t30Atomic === true
    || (!explicitLegacyFormat && !cleanOpsDocId(src?.supplierCode || '', 40) && Boolean(resolveSupplierPrefixRuleT30(serviceType)))
  );
  const t30Rule = useT30CodeFlow ? resolveSupplierPrefixRuleT30(serviceType) : null;
  const prefix = t30Rule ? t30Rule.prefix : prefixForSupplierType(serviceType);
  const region = sanitizeOpsText(src?.region || src?.location || '', 80);
  const rawFacilityIdInput = cleanOpsDocId(src?.facilityId || '', 96);
  const catalogHotelId = cleanOpsDocId(src?.catalogHotelId || rawFacilityIdInput || '', 96);
  const catalogHotelName = sanitizeOpsText(src?.catalogHotelName || '', 160);
  const facilityLinkStatus = (rawFacilityIdInput || catalogHotelId) ? 'linked' : 'unlinked';
  const customCode = cleanOpsDocId(src?.supplierCode || '', 40).toUpperCase();
  if (useT30CodeFlow && customCode) {
    return jsonResponse(
      {
        ok: false,
        error: 'MANUAL_SUPPLIER_CODE_DISABLED_T30',
        message: 'Luồng T30 tự cấp mã nguyên tử theo loại dịch vụ, không cho phép nhập mã NCC thủ công.'
      },
      400,
      corsHeaders
    );
  }
  const useShortCodeV6826 = !useT30CodeFlow && Boolean(
    body?.codeFormat === 'short_v6826'
    || src?.codeFormat === 'short_v6826'
    || body?.useShortCode === true
    || src?.useShortCode === true
  );
  const MANUAL_EXTENDED_SUPPLIER_CODE_RE = /^(?:KS|XE|VE|DV|MB|VMB|LT|KHAC|AG|KK|V|TOUR|NH|DT|TT)\d{2,8}$/;
  if (
    customCode
    && !isValidSupplierCodeV684(customCode)
    && !SHORT_SUPPLIER_CODE_RE.test(customCode)
    && !MANUAL_EXTENDED_SUPPLIER_CODE_RE.test(customCode)
  ) {
    return jsonResponse(
      { ok: false, error: 'INVALID_SUPPLIER_CODE', message: 'Mã NCC phải theo quy chuẩn 8 loại dịch vụ (VD: KS0001, VE001, VMB01, XE01, NH01, TOUR001, DT01, TT01).' },
      400,
      corsHeaders
    );
  }

  const rawToInput = sanitizeOpsText(src?.bookingEmail || '', 240).toLowerCase();
  if (rawToInput && (/[,;\r\n]/.test(rawToInput) || !STRICT_EMAIL_RE.test(rawToInput))) {
    return jsonResponse(
      { ok: false, error: 'INVALID_BOOKING_EMAIL', message: 'Email chính (To) chỉ được nhập đúng 1 địa chỉ email hợp lệ.' },
      400,
      corsHeaders
    );
  }
  const bookingEmail = rawToInput;
  const ccParsed = normalizeSupplierCcList(src?.bookingCcEmails ?? src?.cc ?? '', bookingEmail);
  if (ccParsed.invalid.length > 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_CC_EMAIL',
        invalidEmails: ccParsed.invalid,
        message: `Email CC không hợp lệ: ${ccParsed.invalid.join(', ')}`
      },
      400,
      corsHeaders
    );
  }
  const bookingCcEmails = ccParsed.ccList;
  const rawCreateStatus = sanitizeOpsText(src?.emailVerifiedStatus ?? src?.emailStatus ?? '', 80);
  const emailVerifiedStatus = rawCreateStatus
    ? canonicalizeSupplierEmailStatus(rawCreateStatus, bookingEmail)
    : (src?.emailVerified === true && bookingEmail ? 'Đã xác minh' : (bookingEmail ? 'Chờ xác minh' : 'Chưa có email'));
  const emailVerified = Boolean(bookingEmail && (rawCreateStatus ? isAutoFillEligibleSupplierEmailStatus(emailVerifiedStatus) : src?.emailVerified === true));
  const roomTypeNames = normalizeRoomTypeNames(src?.roomTypeNames || src?.roomTypes || []);

  // 4 independent fund groups ONLY for serviceType === 'hotel' (default unchecked; NEVER auto-creates Commit contract)
  const normFunds = serviceType === 'hotel'
    ? normalizeSupplierFundGroupsV6820(
        {
          fundGroups: Array.isArray(src?.fundGroups) ? src.fundGroups : [],
          hasCommit: src?.hasCommit === true,
          hasVoucher: src?.hasVoucher === true,
          hasTopAccount: src?.hasTopAccount === true,
          hasQuyOm: src?.hasQuyOm === true || src?.allotmentEnabled === true
        },
        { preserveLegacyPending: false }
      )
    : normalizeSupplierFundGroupsV6820({}, { preserveLegacyPending: false });

  const rawIdemKey = cleanOpsDocId(
    body?.idempotencyKey || src?.idempotencyKey || body?.clientRequestId || src?.clientRequestId || '',
    100
  );
  const idemKey = rawIdemKey ? `sup_create_${rawIdemKey}` : '';
  if (idemKey && useT30CodeFlow) {
    const existingIdem = await fsGetDoc(env, saToken, OPS_COLLECTIONS.IDEMPOTENCY, idemKey, fetcher).catch(() => null);
    if (existingIdem?.data) {
      let prevSupplier = null;
      try {
        prevSupplier = JSON.parse(existingIdem.data.responseSnapshotJson || 'null');
      } catch {
        prevSupplier = null;
      }
      return jsonResponse({
        ok: true,
        supplier: prevSupplier || { supplierCode: existingIdem.data.supplierCode || '' },
        idempotentReplay: true,
        sameNameDifferentRegionWarning: false,
        ccWarnings: ccParsed.warnings
      }, 200, corsHeaders);
    }
  }

  // Prevent duplicate manual unlinked suppliers with same normalized name + same normalized region + same serviceType.
  // Also scan highest non-Pilot sequence for T30 atomic counter so KS9001..KS9005 NEVER push next code to KS9006.
  let sameNameDifferentRegionWarning = false;
  let existingSuppliersSnapshot = null;
  if ((facilityLinkStatus === 'unlinked' && src?.allowDuplicateUnlinked !== true) || (useT30CodeFlow && !customCode)) {
    existingSuppliersSnapshot = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 500, maxDocs: 2000, maxPages: 6 }, fetcher).catch(() => []);
  }
  let maxExistingNonPilotSeqT30 = 0;
  if (useT30CodeFlow && Array.isArray(existingSuppliersSnapshot)) {
    const cleanPfxUpper = String(prefix || '').trim().toUpperCase();
    const pfxRx = new RegExp(`^${cleanPfxUpper}(\\d+)$`);
    for (const d of existingSuppliersSnapshot) {
      const ex = { supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(), ...(d?.data || {}) };
      if (ex.isAliasRedirect === true || ex.active === false) continue;
      if (isPilotSupplierRecord(ex)) continue;
      const m = pfxRx.exec(ex.supplierCode);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxExistingNonPilotSeqT30) maxExistingNonPilotSeqT30 = n;
      }
    }
  }
  if (facilityLinkStatus === 'unlinked' && src?.allowDuplicateUnlinked !== true) {
    const existingAll = Array.isArray(existingSuppliersSnapshot) ? existingSuppliersSnapshot : [];
    const targetNameNorm = normalizeCatalogMatchName(name);
    const targetRegNorm = foldVi(region);
    for (const d of existingAll) {
      const ex = d?.data || {};
      if (ex.isAliasRedirect === true || ex.active === false) continue;
      if (isPilotSupplierRecord({ supplierCode: d?.id || ex.supplierCode, ...ex })) continue;
      if (normalizeServiceType(ex.serviceType, 'hotel') !== serviceType) continue;
      const exNameNorm = normalizeCatalogMatchName(ex.name || ex.supplierName || '');
      if (!targetNameNorm || !exNameNorm || exNameNorm !== targetNameNorm) continue;
      const exRegNorm = foldVi(ex.region || ex.location || '');
      if (targetRegNorm === exRegNorm) {
        const existingCode = cleanOpsDocId(d.id || ex.supplierCode || '', 40).toUpperCase();
        return jsonResponse(
          {
            ok: false,
            error: 'DUPLICATE_UNLINKED_SUPPLIER',
            existingSupplierCode: existingCode,
            existingSupplier: { supplierCode: existingCode, name: ex.name || '', region: ex.region || '' },
            message: `Hồ sơ NCC "${ex.name || name}"${ex.region ? ` (${ex.region})` : ''} đã tồn tại với mã ${existingCode}. Vui lòng mở hồ sơ cũ thay vì tạo trùng.`
          },
          409,
          corsHeaders
        );
      }
      if (targetRegNorm && exRegNorm && targetRegNorm !== exRegNorm) {
        sameNameDifferentRegionWarning = true;
      }
    }
  }

  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    let idemClaim = { alreadyExists: false, record: null, commitClaim: () => {} };
    if (idemKey) {
      idemClaim = await checkAndClaimIdempotencyInTx(tx, env, idemKey, (snap) => ({
        kind: 'create_supplier',
        supplierCode: snap?.supplierCode || '',
        actorEmail: actor.email || ''
      }));
      if (idemClaim.alreadyExists) {
        let prevSupplier = null;
        try {
          prevSupplier = JSON.parse(idemClaim.record?.responseSnapshotJson || 'null');
        } catch {
          prevSupplier = null;
        }
        return { supplier: prevSupplier || { supplierCode: idemClaim.record?.supplierCode || '' }, idempotentReplay: true };
      }
    }

    const toRead = [];
    const facName = rawFacilityIdInput ? fsDocName(env, OPS_COLLECTIONS.FACILITIES, rawFacilityIdInput) : '';
    if (facName) toRead.push(facName);
    const customDocName = customCode ? fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, customCode) : '';
    if (customDocName) toRead.push(customDocName);

    if (toRead.length > 0) {
      const snapMap = await tx.batchGet(toRead);
      if (facName && snapMap.get(facName)?.exists) {
        const existingCode = snapMap.get(facName)?.data?.supplierCode || '';
        throw Object.assign(new Error(`Co so ${rawFacilityIdInput} da co ma NCC ${existingCode}.`), {
          status: 409,
          code: 'FACILITY_ALREADY_MAPPED',
          existingSupplierCode: existingCode
        });
      }
      if (customDocName && snapMap.get(customDocName)?.exists) {
        throw Object.assign(new Error(`Ma NCC ${customCode} da ton tai.`), {
          status: 409,
          code: 'SUPPLIER_CODE_EXISTS'
        });
      }
    }

    let supplierCode = customCode;
    if (!supplierCode) {
      const minDigits = useT30CodeFlow ? (t30Rule ? t30Rule.minDigits : 4) : (useShortCodeV6826 ? 3 : 4);
      const cleanPrefix = String(prefix || 'KHAC').trim().toUpperCase();
      const counterId = useT30CodeFlow ? `global_t30_${cleanPrefix}` : `global_${cleanPrefix}`;
      const counterDocName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
      const cMap = await tx.batchGet([counterDocName]);
      const cExisting = cMap.get(counterDocName);
      const curCounter = cExisting?.exists ? (cExisting.data || {}) : {};
      const startNum = Math.max(1, Number(curCounter.startNumber) || 1);
      const prevSeq = Number(curCounter.currentSeq);
      let baseSeq = Number.isFinite(prevSeq) && prevSeq >= startNum ? prevSeq + 1 : startNum;
      if (useT30CodeFlow && maxExistingNonPilotSeqT30 >= baseSeq) {
        baseSeq = maxExistingNonPilotSeqT30 + 1;
      }

      // Probe 20 sequential candidates in 1 tx.batchGet (skipping Pilot range KS9000..KS9999)
      const candidates = [];
      const candDocNames = [];
      let seqCursor = baseSeq;
      while (candidates.length < 20) {
        const candidateCode = useT30CodeFlow
          ? formatSupplierCodeT30(t30Rule ? serviceType : cleanPrefix, seqCursor)
          : `${cleanPrefix}${String(seqCursor).padStart(minDigits, '0')}`;
        if (PILOT_SUPPLIER_CODE_RE.test(candidateCode)) {
          seqCursor = 10000;
          continue;
        }
        candidates.push({ seq: seqCursor, code: candidateCode });
        candDocNames.push(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, candidateCode));
        seqCursor += 1;
      }
      const probeMap = await tx.batchGet(candDocNames);
      let chosen = null;
      for (let i = 0; i < candidates.length; i += 1) {
        if (!probeMap.get(candDocNames[i])?.exists) {
          chosen = candidates[i];
          break;
        }
      }
      if (!chosen) {
        throw Object.assign(new Error('Khong the cap ma NCC duy nhat khong trung lap.'), {
          status: 409,
          code: 'SUPPLIER_CODE_EXHAUSTED'
        });
      }
      supplierCode = chosen.code;
      tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
        counterId,
        dataEnv: 'global',
        prefix: cleanPrefix,
        minDigits,
        startNumber: startNum,
        currentSeq: chosen.seq,
        isLockedByAccountant: Boolean(curCounter.isLockedByAccountant),
        updatedAt: nowIso
      });
    }
    const facilityId = rawFacilityIdInput || (useT30CodeFlow ? `fac-t30-${supplierCode.toLowerCase()}` : '');
    const seqMatch = /([A-Z]+)(\d+)$/.exec(supplierCode);
    const derivedShortCode = useT30CodeFlow
      ? supplierCode
      : (normalizeShortSupplierCode(src?.shortSupplierCode)
        || (seqMatch ? formatShortSupplierCodeV6826(serviceType, Number(seqMatch[2])) : supplierCode));
    const legacyCodes = mergeSupplierLegacyCodes(src?.legacyCodes, derivedShortCode, src?.legacySupplierCode);

    const mien = sanitizeOpsText(src?.mien ?? src?.macroRegion ?? src?.regionGroup ?? '', 60);
    const starRating = formatOptionalStarRatingInput(src?.starRating ?? src?.stars ?? src?.hotelStars ?? src?.hangSao);
    const phoneRawText = sanitizeSupplierPhoneRawText(src?.phoneRawText ?? src?.phone ?? '');
    const commitContactPhone = sanitizeSupplierPhoneRawText(src?.commitContactPhone ?? '');
    const publicPhone = sanitizeSupplierPhoneRawText(src?.publicPhone ?? src?.publicHotelPhone ?? src?.hotelPublicPhone ?? '', 80);
    const address = sanitizeOpsText(src?.address ?? src?.hotelAddress ?? '', 280);
    const checkInTime = sanitizeOpsText(src?.checkInTime ?? '', 32);
    const checkOutTime = sanitizeOpsText(src?.checkOutTime ?? '', 32);

    const doc = {
      supplierCode,
      shortSupplierCode: derivedShortCode,
      legacyCodes,
      facilityId,
      catalogHotelId,
      catalogHotelName,
      facilityLinkStatus,
      name,
      serviceType,
      region,
      ...(mien ? { mien } : {}),
      ...(starRating ? { starRating } : {}),
      bookingEmail,
      bookingCcEmails,
      bookingCcText: normalizeSupplierCcSemicolonT30(bookingCcEmails, bookingEmail),
      emailVerified,
      emailVerifiedStatus,
      emailStatus: emailVerifiedStatus,
      emailVerifiedBy: emailVerified ? actor.email : '',
      emailVerifiedAt: emailVerified ? nowIso : '',
      phone: phoneRawText,
      phoneRawText,
      commitContactPhone,
      publicPhone,
      publicHotelPhone: publicPhone,
      address,
      checkInTime,
      checkOutTime,
      phoneNeedsReview: false,
      phoneSource: phoneRawText ? 'manual_web' : '',
      contactName: sanitizeOpsText(src?.contactName || '', 120),
      bankInfo: sanitizeOpsText(src?.bankInfo || '', 300),
      paymentTerms: sanitizeOpsText(src?.paymentTerms || '', 200),
      roomTypeNames,
      fundGroups: normFunds.fundGroups,
      hasCommit: normFunds.hasCommit,
      hasVoucher: normFunds.hasVoucher,
      hasTopAccount: normFunds.hasTopAccount,
      hasQuyOm: normFunds.hasQuyOm,
      hasCommitVoucher: normFunds.hasCommitVoucher,
      legacyCommitVoucherPending: normFunds.legacyCommitVoucherPending,
      allotmentEnabled: normFunds.hasQuyOm,
      notes: sanitizeOpsText(src?.notes || '', 800),
      source: useT30CodeFlow ? 'manual_t30_atomic' : 'manual_pre_sheet',
      isAliasRedirect: false,
      active: true,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.SUPPLIERS, supplierCode, doc);
    if (facilityId) {
      tx.set(OPS_COLLECTIONS.FACILITIES, facilityId, {
        facilityId,
        supplierCode,
        facilityName: name,
        region: doc.region,
        serviceType,
        active: true,
        createdBy: actor.email,
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }

    if (idemKey) {
      idemClaim.commitClaim(doc);
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_supplier',
      entityType: 'supplier',
      entityId: supplierCode,
      dataEnv: 'shared',
      detail: {
        name,
        serviceType,
        prefix,
        facilityId,
        facilityLinkStatus,
        fundGroups: normFunds.fundGroups,
        hasBookingEmail: Boolean(bookingEmail),
        ccCount: bookingCcEmails.length,
        emailVerified
      }
    });

    return { supplier: doc, idempotentReplay: false };
  }, { fetcher });

  let portalFundSync = null;
  let publicMembershipSync = null;
  if (!txResult.idempotentReplay && txResult.supplier?.serviceType === 'hotel' && txResult.supplier.fundGroups?.length > 0) {
    if (txResult.supplier.facilityId || txResult.supplier.catalogHotelId) {
      portalFundSync = await syncSupplierFundGroupsToPortalDesign(
        env,
        saToken,
        actor,
        txResult.supplier,
        { explicitPublicClear: false, forceCreate: body?.syncPortalDesign === true },
        fetcher
      ).catch(() => null);
    }
    publicMembershipSync = await syncSupplierPublicMemberships(
      env,
      saToken,
      actor,
      txResult.supplier,
      fetcher
    ).catch(() => null);
  }

  let masterSheetWriteback = null;
  let commitSheetWriteback = null;
  const attachKsSheetRowNumber = Math.floor(Number(body?.attachKsSheetRowNumber ?? src?.attachKsSheetRowNumber ?? 0) || 0);
  if (!txResult.idempotentReplay && body?.skipSheetWriteback !== true && txResult.supplier?.supplierCode) {
    masterSheetWriteback = await writeSupplierMasterTabsToSheet({
      env,
      saToken,
      actor,
      supplierDoc: txResult.supplier,
      isCreate: true,
      dryRun: body?.sheetWritebackDryRun === true,
      allowTwoPhaseAttach: body?.allowTwoPhaseAttach !== false,
      attachKsSheetRowNumber,
      fetcher
    }).catch((err) => ({ ok: false, error: err?.message || 'MASTER_SHEET_WRITEBACK_ERROR' }));

    // M35.02: Also write to `COMMIT - VOUCHER - TOP ACCOUNT` ONLY when hotel is classified Commit / Voucher / Top Account
    const hasCommitGroupOnCreate = Boolean(
      txResult.supplier.serviceType === 'hotel'
      && (
        txResult.supplier.hasCommit === true
        || txResult.supplier.hasVoucher === true
        || txResult.supplier.hasTopAccount === true
      )
    );
    if (hasCommitGroupOnCreate) {
      commitSheetWriteback = await writeSupplierCommitGroupsToSheetWX({
        env,
        saToken,
        supplierDoc: txResult.supplier,
        dryRun: body?.sheetWritebackDryRun === true,
        fetcher
      }).catch((err) => ({ ok: false, error: err?.message || 'COMMIT_SHEET_WX_WRITEBACK_ERROR' }));
    }
  }

  return jsonResponse({
    ok: true,
    supplier: txResult.supplier,
    idempotentReplay: txResult.idempotentReplay,
    sameNameDifferentRegionWarning,
    ccWarnings: ccParsed.warnings,
    ...(portalFundSync ? { portalFundSync } : {}),
    ...(publicMembershipSync ? { publicMembershipSync } : {}),
    ...(masterSheetWriteback ? { masterSheetWriteback } : {}),
    ...(commitSheetWriteback ? { commitSheetWriteback } : {})
  }, txResult.idempotentReplay ? 200 : 201, corsHeaders);
}

async function handleUpdateSupplier(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canUpdateSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Ban khong co quyen cap nhat ho so nha cung cap.' },
      403,
      corsHeaders
    );
  }

  const requestedCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  if (!requestedCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const patch = (body?.patch && typeof body.patch === 'object') ? body.patch : {};
  const wantsNoPriceFlagChange = (
    patch.noPriceNeeded !== undefined
    || patch.priceSheetStatus === SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED
  );
  if (wantsNoPriceFlagChange && !canEditNoPriceNeeded(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FORBIDDEN_NO_PRICE_NEEDED_ROLE',
        message: 'Chỉ Founder / Quản lý / Phòng Sản phẩm mới được sửa cờ Không cần bảng giá.'
      },
      403,
      corsHeaders
    );
  }
  const nowIso = new Date().toISOString();

  const hasFundPatch = (
    patch.fundGroups !== undefined
    || patch.hasCommit !== undefined
    || patch.hasVoucher !== undefined
    || patch.hasTopAccount !== undefined
    || patch.hasQuyOm !== undefined
    || patch.allotmentEnabled !== undefined
    || patch.serviceType !== undefined
  );

  let ccWarnings = [];
  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    let targetCode = requestedCode;
    let docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, targetCode);
    let snapMap = await tx.batchGet([docName]);
    let existing = snapMap.get(docName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
    }
    if (existing.data.isAliasRedirect === true && existing.data.supersededByCode) {
      targetCode = cleanOpsDocId(existing.data.supersededByCode, 40).toUpperCase();
      docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, targetCode);
      snapMap = await tx.batchGet([docName]);
      existing = snapMap.get(docName);
      if (!existing?.exists || !existing.data) {
        throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
      }
    }

    const cur = existing.data;
    const next = { ...cur, supplierCode: targetCode };

    if (patch.name !== undefined) {
      const cleanedName = sanitizeOpsText(patch.name, 160);
      if (!cleanedName) throw Object.assign(new Error('SUPPLIER_NAME_REQUIRED'), { status: 400, code: 'SUPPLIER_NAME_REQUIRED' });
      next.name = cleanedName;
    }
    if (patch.serviceType !== undefined) next.serviceType = normalizeServiceType(patch.serviceType, cur.serviceType || 'hotel');
    if (patch.region !== undefined) next.region = sanitizeOpsText(patch.region, 80);
    if (patch.mien !== undefined || patch.macroRegion !== undefined || patch.regionGroup !== undefined) {
      next.mien = sanitizeOpsText(patch.mien ?? patch.macroRegion ?? patch.regionGroup ?? '', 60);
    }
    if (patch.starRating !== undefined || patch.stars !== undefined || patch.hotelStars !== undefined || patch.hangSao !== undefined) {
      next.starRating = formatOptionalStarRatingInput(patch.starRating ?? patch.stars ?? patch.hotelStars ?? patch.hangSao);
    }
    if (patch.phone !== undefined || patch.phoneRawText !== undefined) {
      const nextPhoneText = sanitizeSupplierPhoneRawText(patch.phoneRawText !== undefined ? patch.phoneRawText : patch.phone);
      next.phone = nextPhoneText;
      next.phoneRawText = nextPhoneText;
      if (nextPhoneText) {
        next.phoneNeedsReview = false;
        next.phoneReviewReason = '';
        next.phoneSource = 'manual_web';
      }
    }
    if (patch.commitContactPhone !== undefined) {
      next.commitContactPhone = sanitizeSupplierPhoneRawText(patch.commitContactPhone);
    }
    if (patch.publicPhone !== undefined || patch.publicHotelPhone !== undefined || patch.hotelPublicPhone !== undefined) {
      const nextPubPhone = sanitizeSupplierPhoneRawText(
        patch.publicPhone !== undefined
          ? patch.publicPhone
          : (patch.publicHotelPhone !== undefined ? patch.publicHotelPhone : patch.hotelPublicPhone),
        80
      );
      next.publicPhone = nextPubPhone;
      next.publicHotelPhone = nextPubPhone;
    }
    if (patch.address !== undefined || patch.hotelAddress !== undefined) {
      next.address = sanitizeOpsText(patch.address !== undefined ? patch.address : patch.hotelAddress, 280);
    }
    if (patch.checkInTime !== undefined) {
      next.checkInTime = sanitizeOpsText(patch.checkInTime, 32);
    }
    if (patch.checkOutTime !== undefined) {
      next.checkOutTime = sanitizeOpsText(patch.checkOutTime, 32);
    }
    if (patch.phoneNeedsReview !== undefined) {
      next.phoneNeedsReview = Boolean(patch.phoneNeedsReview);
    }
    if (patch.contactName !== undefined) next.contactName = sanitizeOpsText(patch.contactName, 120);
    if (patch.bankInfo !== undefined) next.bankInfo = sanitizeOpsText(patch.bankInfo, 300);
    if (patch.paymentTerms !== undefined) next.paymentTerms = sanitizeOpsText(patch.paymentTerms, 200);
    if (patch.notes !== undefined) next.notes = sanitizeOpsText(patch.notes, 800);
    if (patch.roomTypeNames !== undefined) next.roomTypeNames = normalizeRoomTypeNames(patch.roomTypeNames);
    if (patch.ttksId !== undefined) next.ttksId = sanitizeOpsText(patch.ttksId, 64);
    if (patch.catalogHotelId !== undefined) next.catalogHotelId = cleanOpsDocId(patch.catalogHotelId, 96);
    if (patch.catalogHotelName !== undefined) next.catalogHotelName = sanitizeOpsText(patch.catalogHotelName, 160);
    if (patch.active !== undefined && canManageSuppliers(actor)) next.active = Boolean(patch.active);
    if (patch.catalogHidden !== undefined && canManageSuppliers(actor)) {
      next.catalogHidden = Boolean(patch.catalogHidden);
      next.catalogHiddenAt = next.catalogHidden ? nowIso : '';
      next.catalogHiddenReason = next.catalogHidden
        ? sanitizeOpsText(patch.catalogHiddenReason || cur.catalogHiddenReason || 'SHEET_TAB_HIDDEN', 120)
        : '';
    }
    if (patch.noPriceNeeded !== undefined && canEditNoPriceNeeded(actor)) {
      next.noPriceNeeded = Boolean(patch.noPriceNeeded);
      next.noPriceNeededUpdatedBy = actor.email;
      next.noPriceNeededUpdatedAt = nowIso;
    } else if (patch.priceSheetStatus === SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED && canEditNoPriceNeeded(actor)) {
      next.noPriceNeeded = true;
      next.noPriceNeededUpdatedBy = actor.email;
      next.noPriceNeededUpdatedAt = nowIso;
    }
    if (patch.priceSheetUrl !== undefined && canEditNoPriceNeeded(actor)) {
      next.priceSheetUrl = sanitizeOpsText(patch.priceSheetUrl, 400);
    }
    if (Array.isArray(patch.priceSheetPeriods) && canEditNoPriceNeeded(actor)) {
      next.priceSheetPeriods = patch.priceSheetPeriods;
    }
    if (patch.hasUnlinkedPriceSheet !== undefined && canEditNoPriceNeeded(actor)) {
      next.hasUnlinkedPriceSheet = Boolean(patch.hasUnlinkedPriceSheet);
    }

    const emailChanged = patch.bookingEmail !== undefined
      && sanitizeOpsText(patch.bookingEmail, 240).toLowerCase() !== String(cur.bookingEmail || '').toLowerCase();
    const hasExplicitEmailStatus = patch.emailVerifiedStatus !== undefined || patch.emailStatus !== undefined;
    if (patch.bookingEmail !== undefined) {
      const rawMail = sanitizeOpsText(patch.bookingEmail, 240).toLowerCase();
      if (rawMail && (/[,;\r\n]/.test(rawMail) || !STRICT_EMAIL_RE.test(rawMail))) {
        throw Object.assign(new Error('Email chính (To) chỉ được nhập đúng 1 địa chỉ email hợp lệ.'), {
          status: 400,
          code: 'INVALID_BOOKING_EMAIL'
        });
      }
      next.bookingEmail = rawMail;
      if (!rawMail) {
        next.emailVerified = false;
        const emptyStatus = hasExplicitEmailStatus
          ? canonicalizeSupplierEmailStatus(patch.emailVerifiedStatus ?? patch.emailStatus ?? '', '')
          : 'Chưa có email';
        next.emailVerifiedStatus = emptyStatus;
        next.emailStatus = emptyStatus;
        next.emailVerifiedBy = '';
        next.emailVerifiedAt = '';
      } else if (emailChanged && patch.emailVerified !== true && !hasExplicitEmailStatus) {
        next.emailVerified = false;
        next.emailVerifiedStatus = 'Chờ xác minh';
        next.emailStatus = 'Chờ xác minh';
      }
    }

    if (patch.bookingCcEmails !== undefined) {
      const ccParsed = normalizeSupplierCcList(patch.bookingCcEmails, next.bookingEmail);
      if (ccParsed.invalid.length > 0 && patch.allowInvalidCc !== true) {
        throw Object.assign(new Error(`Email CC không hợp lệ: ${ccParsed.invalid.join(', ')}`), {
          status: 400,
          code: 'INVALID_CC_EMAIL'
        });
      }
      next.bookingCcEmails = ccParsed.ccList;
      const ccText = normalizeSupplierCcSemicolonT30(ccParsed.ccList, next.bookingEmail);
      next.bookingCc = ccText;
      next.bookingCcText = ccText;
      ccWarnings = ccParsed.warnings;
    }

    if (hasExplicitEmailStatus) {
      const rawReqStatus = sanitizeOpsText(patch.emailVerifiedStatus ?? patch.emailStatus ?? '', 80);
      const wantsEligible = isAutoFillEligibleSupplierEmailStatus(rawReqStatus);
      if (wantsEligible && (!next.bookingEmail || !STRICT_EMAIL_RE.test(next.bookingEmail))) {
        if (patch.emailVerified === true) {
          throw Object.assign(new Error('BOOKING_EMAIL_REQUIRED_FOR_VERIFY'), {
            status: 400,
            code: 'BOOKING_EMAIL_REQUIRED_FOR_VERIFY'
          });
        }
      }
      let nextStatus = canonicalizeSupplierEmailStatus(rawReqStatus, next.bookingEmail);
      let nextVerified = Boolean(next.bookingEmail && isAutoFillEligibleSupplierEmailStatus(nextStatus));
      if (patch.emailVerified === false && nextVerified) {
        nextVerified = false;
        nextStatus = next.bookingEmail ? 'Chờ xác minh' : 'Chưa có email';
      }
      next.emailVerified = nextVerified;
      next.emailVerifiedStatus = nextStatus;
      next.emailStatus = nextStatus;
      if (nextVerified) {
        next.emailVerifiedBy = actor.email;
        next.emailVerifiedAt = nowIso;
        next.emailVerifiedManual = true;
        next.emailImportSource = 'manual';
      } else {
        next.emailVerifiedBy = '';
        next.emailVerifiedManual = false;
        next.emailVerifiedAt = '';
      }
    } else if (patch.emailVerified !== undefined) {
      if (patch.emailVerified === true) {
        if (!next.bookingEmail || !STRICT_EMAIL_RE.test(next.bookingEmail)) {
          throw Object.assign(new Error('BOOKING_EMAIL_REQUIRED_FOR_VERIFY'), {
            status: 400,
            code: 'BOOKING_EMAIL_REQUIRED_FOR_VERIFY'
          });
        }
        const prevStatus = sanitizeOpsText(cur.emailVerifiedStatus || cur.emailStatus || '', 80);
        const preservedStatus = (!emailChanged && isAutoFillEligibleSupplierEmailStatus(prevStatus))
          ? canonicalizeSupplierEmailStatus(prevStatus, next.bookingEmail)
          : 'Đã xác minh';
        next.emailVerified = true;
        next.emailVerifiedStatus = preservedStatus;
        next.emailStatus = preservedStatus;
        next.emailVerifiedBy = actor.email;
        next.emailVerifiedAt = nowIso;
        next.emailVerifiedManual = true;
        next.emailImportSource = 'manual';
      } else {
        const prevStatus = sanitizeOpsText(cur.emailVerifiedStatus || cur.emailStatus || '', 80);
        const fallbackStatus = (!emailChanged && prevStatus && !isAutoFillEligibleSupplierEmailStatus(prevStatus))
          ? canonicalizeSupplierEmailStatus(prevStatus, next.bookingEmail)
          : (next.bookingEmail ? 'Chờ xác minh' : 'Chưa có email');
        next.emailVerified = false;
        next.emailVerifiedStatus = fallbackStatus;
        next.emailStatus = fallbackStatus;
        next.emailVerifiedBy = '';
        next.emailVerifiedManual = false;
        next.emailVerifiedAt = '';
      }
    }

    if (hasFundPatch) {
      const finalServiceType = normalizeServiceType(next.serviceType, 'hotel');
      if (finalServiceType !== 'hotel') {
        next.fundGroups = [];
        next.hasCommit = false;
        next.hasVoucher = false;
        next.hasTopAccount = false;
        next.hasQuyOm = false;
        next.hasCommitVoucher = false;
        next.legacyCommitVoucherPending = false;
        next.allotmentEnabled = false;
      } else {
        const curNorm = normalizeSupplierFundGroupsV6820(cur);
        const explicitFlagsProvided = (
          patch.fundGroups !== undefined
          || patch.hasCommit !== undefined
          || patch.hasVoucher !== undefined
          || patch.hasTopAccount !== undefined
          || patch.hasQuyOm !== undefined
        );
        let rawFundObj;
        if (patch.fundGroups !== undefined) {
          const baseList = Array.isArray(patch.fundGroups) ? patch.fundGroups : [];
          const filteredList = baseList.filter((item) => {
            const tok = normalizeFundGroupTokenV6820(item);
            if (tok === 'commit' && patch.hasCommit === false) return false;
            if (tok === 'voucher' && patch.hasVoucher === false) return false;
            if (tok === 'top_account' && patch.hasTopAccount === false) return false;
            if (tok === 'quy_om' && (patch.hasQuyOm === false || patch.allotmentEnabled === false)) return false;
            return true;
          });
          rawFundObj = {
            fundGroups: filteredList,
            hasCommit: patch.hasCommit === true,
            hasVoucher: patch.hasVoucher === true,
            hasTopAccount: patch.hasTopAccount === true,
            hasQuyOm: patch.hasQuyOm === true || patch.allotmentEnabled === true
          };
        } else {
          rawFundObj = {
            fundGroups: [],
            hasCommit: patch.hasCommit !== undefined ? Boolean(patch.hasCommit) : curNorm.hasCommit,
            hasVoucher: patch.hasVoucher !== undefined ? Boolean(patch.hasVoucher) : curNorm.hasVoucher,
            hasTopAccount: patch.hasTopAccount !== undefined ? Boolean(patch.hasTopAccount) : curNorm.hasTopAccount,
            hasQuyOm: patch.hasQuyOm !== undefined
              ? Boolean(patch.hasQuyOm)
              : (patch.allotmentEnabled !== undefined ? Boolean(patch.allotmentEnabled) : curNorm.hasQuyOm),
            legacyCommitVoucherPending: curNorm.legacyCommitVoucherPending
          };
        }
        const preserveLegacy = patch.fundGroupsExplicit === true
          ? false
          : !(explicitFlagsProvided && patch.preserveLegacyPending === false);
        const nextNorm = normalizeSupplierFundGroupsV6820(rawFundObj, {
          legacyCommitVoucher: preserveLegacy && curNorm.legacyCommitVoucherPending,
          preserveLegacyPending: preserveLegacy
        });
        next.fundGroups = nextNorm.fundGroups;
        next.hasCommit = nextNorm.hasCommit;
        next.hasVoucher = nextNorm.hasVoucher;
        next.hasTopAccount = nextNorm.hasTopAccount;
        next.hasQuyOm = nextNorm.hasQuyOm;
        next.hasCommitVoucher = nextNorm.hasCommitVoucher;
        next.legacyCommitVoucherPending = nextNorm.legacyCommitVoucherPending;
        next.allotmentEnabled = nextNorm.hasQuyOm;
      }
    }

    next.facilityLinkStatus = (cleanOpsDocId(next.facilityId || '', 96) || cleanOpsDocId(next.catalogHotelId || '', 96))
      ? 'linked'
      : 'unlinked';
    next.manualEditedAt = nowIso;
    next.updatedBy = actor.email;
    next.updatedAt = nowIso;

    tx.set(OPS_COLLECTIONS.SUPPLIERS, targetCode, next);
    if (patch.catalogHidden !== undefined && canManageSuppliers(actor) && next.facilityId) {
      const facId = cleanOpsDocId(next.facilityId, 96);
      if (facId) {
        tx.set(OPS_COLLECTIONS.FACILITIES, facId, {
          facilityId: facId,
          supplierCode: targetCode,
          catalogHidden: next.catalogHidden === true,
          catalogHiddenAt: String(next.catalogHiddenAt || ''),
          updatedAt: nowIso
        }, { updateMask: ['facilityId', 'supplierCode', 'catalogHidden', 'catalogHiddenAt', 'updatedAt'] });
      }
    }
    appendOpsAuditInTx(tx, {
      actor,
      action: 'update_supplier',
      entityType: 'supplier',
      entityId: targetCode,
      dataEnv: 'shared',
      detail: {
        changedKeys: Object.keys(patch),
        bookingEmail: next.bookingEmail,
        ccCount: Array.isArray(next.bookingCcEmails) ? next.bookingCcEmails.length : 0,
        fundGroups: Array.isArray(next.fundGroups) ? next.fundGroups : [],
        emailVerified: next.emailVerified
      }
    });

    return next;
  }, { fetcher });

  let portalFundSync = null;
  let publicMembershipSync = null;
  if (hasFundPatch || patch.active !== undefined) {
    if (hasFundPatch && (updated.facilityId || updated.catalogHotelId)) {
      portalFundSync = await syncSupplierFundGroupsToPortalDesign(
        env,
        saToken,
        actor,
        updated,
        {
          explicitPublicClear: patch.fundGroupsExplicit === true || patch.serviceType !== undefined || patch.fundGroups !== undefined || patch.hasCommit === false || patch.hasVoucher === false || patch.hasTopAccount === false,
          forceCreate: body?.syncPortalDesign === true
        },
        fetcher
      ).catch(() => null);
    }
    publicMembershipSync = await syncSupplierPublicMemberships(
      env,
      saToken,
      actor,
      updated,
      fetcher
    ).catch(() => null);
  }

  let sheetWriteback = null;
  const touchedEmailFields = (
    patch.bookingEmail !== undefined
    || patch.bookingCcEmails !== undefined
    || patch.emailVerified !== undefined
    || patch.emailVerifiedStatus !== undefined
    || patch.emailStatus !== undefined
  );
  if (touchedEmailFields) {
    const supplierCode = updated.supplierCode || requestedCode;
    sheetWriteback = await writeSupplierEmailToNguonHangSheet({
      env,
      supplierCode,
      facilityId: updated.facilityId || updated.catalogHotelId || '',
      bookingEmail: updated.bookingEmail || '',
      bookingEmailCc: Array.isArray(updated.bookingCcEmails) ? updated.bookingCcEmails : [],
      emailVerified: updated.emailVerified === true,
      emailVerifiedStatus: updated.emailVerifiedStatus || updated.emailStatus || '',
      fetcher
    }).catch((err) => ({ ok: false, error: err?.message || 'SHEET_WRITEBACK_ERROR' }));
  }

  let commitSheetWriteback = null;
  if (hasFundPatch && body?.skipSheetWriteback !== true) {
    commitSheetWriteback = await writeSupplierCommitGroupsToSheetWX({
      env,
      saToken,
      supplierDoc: updated,
      dryRun: body?.sheetWritebackDryRun === true,
      fetcher
    }).catch((err) => ({ ok: false, error: err?.message || 'COMMIT_SHEET_WX_WRITEBACK_ERROR' }));
  }

  let masterSheetWriteback = null;
  const touchedProfileFields = (
    patch.name !== undefined
    || patch.region !== undefined
    || patch.phone !== undefined
    || patch.phoneRawText !== undefined
    || patch.serviceType !== undefined
    || patch.catalogHotelId !== undefined
    || patch.mien !== undefined
    || patch.macroRegion !== undefined
    || patch.starRating !== undefined
    || patch.stars !== undefined
  );
  if (touchedProfileFields && body?.skipSheetWriteback !== true) {
    masterSheetWriteback = await writeSupplierMasterTabsToSheet({
      env,
      saToken,
      actor,
      supplierDoc: updated,
      isCreate: false,
      dryRun: body?.sheetWritebackDryRun === true,
      syncProfileColumns: {
        name: patch.name !== undefined,
        region: patch.region !== undefined,
        phone: patch.phone !== undefined || patch.phoneRawText !== undefined
      },
      fetcher
    }).catch((err) => ({ ok: false, error: err?.message || 'MASTER_SHEET_WRITEBACK_ERROR' }));
  }

  return jsonResponse({
    ok: true,
    supplier: updated,
    ccWarnings,
    ...(portalFundSync ? { portalFundSync } : {}),
    ...(publicMembershipSync ? { publicMembershipSync } : {}),
    ...(sheetWriteback ? { sheetWriteback } : {}),
    ...(commitSheetWriteback ? { commitSheetWriteback } : {}),
    ...(masterSheetWriteback ? { masterSheetWriteback } : {})
  }, 200, corsHeaders);
}

async function handleDeleteSupplier(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorManageSupplierCatalog(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SUPPLIER_CATALOG_FORBIDDEN',
        message: 'Chỉ Founder/Quản trị và Phòng Sản phẩm mới được xóa Nhà cung cấp.'
      },
      403,
      corsHeaders
    );
  }
  const requestedCode = cleanOpsDocId(body?.supplierCode || body?.code || '', 40).toUpperCase();
  if (!requestedCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const nowIso = new Date().toISOString();
  const reason = sanitizeOpsText(body?.reason || '', 300);

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    let targetCode = requestedCode;
    let docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, targetCode);
    let snapMap = await tx.batchGet([docName]);
    let existing = snapMap.get(docName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
    }
    if (existing.data.isAliasRedirect === true && existing.data.supersededByCode) {
      targetCode = cleanOpsDocId(existing.data.supersededByCode, 40).toUpperCase();
      docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, targetCode);
      snapMap = await tx.batchGet([docName]);
      existing = snapMap.get(docName);
      if (!existing?.exists || !existing.data) {
        throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
      }
    }
    const next = {
      ...existing.data,
      supplierCode: targetCode,
      active: false,
      deletedAt: nowIso,
      deletedBy: actor.email,
      deleteReason: reason,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.SUPPLIERS, targetCode, next);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'delete_supplier',
      entityType: 'supplier',
      entityId: targetCode,
      dataEnv: 'shared',
      detail: { supplierCode: targetCode, reason }
    });
    return { supplierCode: targetCode, supplier: next };
  }, { fetcher });

  return jsonResponse({ ok: true, deleted: true, ...txRes }, 200, corsHeaders);
}

async function handleListSupplierProducts(env, saToken, actor, body, fetcher, corsHeaders) {
  const includeInactive = body?.includeInactive === true;
  const singleCode = cleanOpsDocId(body?.supplierCode || body?.code || '', 40).toUpperCase();
  const multiCodes = Array.isArray(body?.supplierCodes)
    ? Array.from(new Set(body.supplierCodes.map((c) => cleanOpsDocId(c || '', 40).toUpperCase()).filter(Boolean)))
    : [];
  const canManageCatalog = canActorManageSupplierCatalog(actor);

  const filterActive = (rawList, supCode, supName) => (Array.isArray(rawList) ? rawList : [])
    .filter((p) => p && typeof p === 'object' && (includeInactive || p.active !== false))
    .map((p) => ({
      ...p,
      supplierCode: supCode,
      supplierName: supName
    }));

  if (singleCode) {
    const doc = await resolveCanonicalSupplierDoc(env, saToken, singleCode, fetcher);
    if (!doc) {
      return jsonResponse({ ok: false, error: 'SUPPLIER_NOT_FOUND' }, 404, corsHeaders);
    }
    const code = cleanOpsDocId(doc.supplierCode || singleCode, 40).toUpperCase();
    const products = filterActive(doc.catalogProducts, code, sanitizeOpsText(doc.name || '', 160));
    return jsonResponse({
      ok: true,
      supplierCode: code,
      supplierName: sanitizeOpsText(doc.name || '', 160),
      products,
      totalCount: products.length,
      canManageCatalog
    }, 200, corsHeaders);
  }

  let supplierDocs = [];
  if (multiCodes.length > 0) {
    const names = multiCodes.map((c) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, c));
    const snapMap = await fsBatchGetDocs(env, saToken, names, null, fetcher);
    for (const c of multiCodes) {
      const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, c));
      if (snap?.exists && snap.data && snap.data.isAliasRedirect !== true) {
        supplierDocs.push({ id: c, data: { supplierCode: c, ...snap.data } });
      }
    }
  } else {
    const allDocs = await fsDrainCollection(
      env,
      saToken,
      OPS_COLLECTIONS.SUPPLIERS,
      { pageSize: 250, maxDocs: 2000, maxPages: 12 },
      fetcher
    ).catch(() => []);
    supplierDocs = (Array.isArray(allDocs) ? allDocs : []).filter(
      (d) => d?.data && d.data.isAliasRedirect !== true && (includeInactive || d.data.active !== false)
    );
  }

  const products = [];
  const productsBySupplier = {};
  for (const row of supplierDocs) {
    const d = row?.data || {};
    const code = cleanOpsDocId(d.supplierCode || row.id || '', 40).toUpperCase();
    if (!code) continue;
    const supName = sanitizeOpsText(d.name || '', 160);
    const list = filterActive(d.catalogProducts, code, supName);
    if (list.length > 0 || multiCodes.includes(code)) {
      productsBySupplier[code] = list;
    }
    for (const item of list) products.push(item);
  }

  return jsonResponse({
    ok: true,
    products,
    productsBySupplier,
    totalCount: products.length,
    canManageCatalog
  }, 200, corsHeaders);
}

async function handleUpsertSupplierProduct(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorManageSupplierCatalog(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SUPPLIER_CATALOG_FORBIDDEN',
        message: 'Chỉ Founder/Quản trị và Phòng Sản phẩm mới được thêm hoặc sửa sản phẩm thuộc Nhà cung cấp.'
      },
      403,
      corsHeaders
    );
  }

  const requestedCode = cleanOpsDocId(body?.supplierCode || body?.code || body?.product?.supplierCode || '', 40).toUpperCase();
  if (!requestedCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED', message: 'Vui lòng chọn Nhà cung cấp.' }, 400, corsHeaders);
  }
  const rawProd = (body?.product && typeof body.product === 'object') ? body.product : body;
  const prodName = sanitizeOpsText(rawProd?.name ?? rawProd?.productName ?? rawProd?.title ?? '', 160);
  if (!prodName) {
    return jsonResponse({ ok: false, error: 'PRODUCT_NAME_REQUIRED', message: 'Vui lòng nhập tên sản phẩm thuộc NCC.' }, 400, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    let targetCode = requestedCode;
    let docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, targetCode);
    let snapMap = await tx.batchGet([docName]);
    let existing = snapMap.get(docName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
    }
    if (existing.data.isAliasRedirect === true && existing.data.supersededByCode) {
      targetCode = cleanOpsDocId(existing.data.supersededByCode, 40).toUpperCase();
      docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, targetCode);
      snapMap = await tx.batchGet([docName]);
      existing = snapMap.get(docName);
      if (!existing?.exists || !existing.data) {
        throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
      }
    }

    const cur = existing.data;
    const prevList = Array.isArray(cur.catalogProducts) ? cur.catalogProducts.slice() : [];
    const reqProdId = cleanOpsDocId(rawProd?.productId || rawProd?.id || '', 64);
    const existingIdx = reqProdId ? prevList.findIndex((p) => p && String(p.productId || p.id || '') === reqProdId) : -1;
    const isCreate = existingIdx < 0;
    if (isCreate && prevList.filter((p) => p && p.active !== false).length >= 200) {
      throw Object.assign(
        new Error('Mỗi Nhà cung cấp tối đa 200 sản phẩm con trong danh mục.'),
        { status: 400, code: 'TOO_MANY_SUPPLIER_PRODUCTS' }
      );
    }

    const savedProduct = normalizeSupplierCatalogProduct(rawProd, isCreate ? null : prevList[existingIdx], {
      supplierServiceType: cur.serviceType || 'hotel',
      nowIso,
      actor
    });

    if (isCreate) {
      prevList.push(savedProduct);
    } else {
      prevList[existingIdx] = savedProduct;
    }

    const nextSupplier = {
      ...cur,
      supplierCode: targetCode,
      catalogProducts: prevList,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.SUPPLIERS, targetCode, nextSupplier);
    appendOpsAuditInTx(tx, {
      actor,
      action: isCreate ? 'create_supplier_product' : 'update_supplier_product',
      entityType: 'supplier_product',
      entityId: `${targetCode}__${savedProduct.productId}`,
      dataEnv: 'shared',
      detail: {
        supplierCode: targetCode,
        productId: savedProduct.productId,
        name: savedProduct.name,
        serviceType: savedProduct.serviceType
      }
    });

    return {
      isCreate,
      supplierCode: targetCode,
      product: savedProduct,
      products: prevList.filter((p) => p && p.active !== false)
    };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    supplierCode: txRes.supplierCode,
    product: txRes.product,
    products: txRes.products,
    totalCount: txRes.products.length
  }, txRes.isCreate ? 201 : 200, corsHeaders);
}

async function handleDeleteSupplierProduct(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorManageSupplierCatalog(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SUPPLIER_CATALOG_FORBIDDEN',
        message: 'Chỉ Founder/Quản trị và Phòng Sản phẩm mới được xóa sản phẩm thuộc Nhà cung cấp.'
      },
      403,
      corsHeaders
    );
  }

  const requestedCode = cleanOpsDocId(body?.supplierCode || body?.code || '', 40).toUpperCase();
  const productId = cleanOpsDocId(body?.productId || body?.id || '', 64);
  if (!requestedCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  if (!productId) {
    return jsonResponse({ ok: false, error: 'PRODUCT_ID_REQUIRED' }, 400, corsHeaders);
  }
  const hardDelete = body?.hardDelete === true;
  const nowIso = new Date().toISOString();

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    let targetCode = requestedCode;
    let docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, targetCode);
    let snapMap = await tx.batchGet([docName]);
    let existing = snapMap.get(docName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
    }
    if (existing.data.isAliasRedirect === true && existing.data.supersededByCode) {
      targetCode = cleanOpsDocId(existing.data.supersededByCode, 40).toUpperCase();
      docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, targetCode);
      snapMap = await tx.batchGet([docName]);
      existing = snapMap.get(docName);
      if (!existing?.exists || !existing.data) {
        throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
      }
    }

    const cur = existing.data;
    const prevList = Array.isArray(cur.catalogProducts) ? cur.catalogProducts.slice() : [];
    const idx = prevList.findIndex((p) => p && String(p.productId || p.id || '') === productId);
    if (idx < 0) {
      throw Object.assign(new Error('SUPPLIER_PRODUCT_NOT_FOUND'), { status: 404, code: 'SUPPLIER_PRODUCT_NOT_FOUND' });
    }

    let nextList;
    if (hardDelete) {
      nextList = prevList.filter((_, i) => i !== idx);
    } else {
      nextList = prevList.slice();
      nextList[idx] = {
        ...prevList[idx],
        active: false,
        deletedAt: nowIso,
        deletedBy: actor.email,
        updatedAt: nowIso,
        updatedBy: actor.email
      };
    }

    tx.set(OPS_COLLECTIONS.SUPPLIERS, targetCode, {
      ...cur,
      supplierCode: targetCode,
      catalogProducts: nextList,
      updatedBy: actor.email,
      updatedAt: nowIso
    });
    appendOpsAuditInTx(tx, {
      actor,
      action: 'delete_supplier_product',
      entityType: 'supplier_product',
      entityId: `${targetCode}__${productId}`,
      dataEnv: 'shared',
      detail: { supplierCode: targetCode, productId, hardDelete }
    });

    return {
      supplierCode: targetCode,
      productId,
      products: nextList.filter((p) => p && p.active !== false)
    };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    deleted: true,
    hardDeleted: hardDelete,
    supplierCode: txRes.supplierCode,
    productId: txRes.productId,
    products: txRes.products,
    totalCount: txRes.products.length
  }, 200, corsHeaders);
}

async function handleResolveAmbiguous(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen xu ly hang doi khop mo ho.' },
      403,
      corsHeaders
    );
  }

  const entryId = cleanOpsDocId(body?.entryId || '', 96);
  const supplierCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  const dismiss = body?.dismiss === true;
  if (!entryId) {
    return jsonResponse({ ok: false, error: 'ENTRY_ID_REQUIRED' }, 400, corsHeaders);
  }
  if (!dismiss && !supplierCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const result = await runFirestoreTransaction(env, saToken, async (tx) => {
    const queueName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID);
    const toRead = [queueName];
    const supName = supplierCode ? fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, supplierCode) : '';
    if (supName) toRead.push(supName);

    const snapMap = await tx.batchGet(toRead);
    const queueData = snapMap.get(queueName)?.data || {};
    const entries = Array.isArray(queueData.entries) ? queueData.entries.slice() : [];
    const idx = entries.findIndex((e) => e && e.entryId === entryId);
    if (idx < 0) {
      throw Object.assign(new Error('AMBIGUOUS_ENTRY_NOT_FOUND'), { status: 404, code: 'AMBIGUOUS_ENTRY_NOT_FOUND' });
    }

    let supplierDoc = null;
    if (!dismiss) {
      const supSnap = snapMap.get(supName);
      if (!supSnap?.exists || !supSnap.data) {
        throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
      }
      supplierDoc = supSnap.data;
    }

    const entry = {
      ...entries[idx],
      status: 'resolved',
      resolution: dismiss ? 'dismissed' : 'linked',
      resolvedSupplierCode: dismiss ? '' : supplierCode,
      resolvedBy: actor.email,
      resolvedAt: nowIso
    };
    entries[idx] = entry;

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, {
      entries,
      updatedAt: nowIso
    });

    const targetFacilityId = cleanOpsDocId(body?.facilityId || entry.facilityId || '', 96);
    if (!dismiss && targetFacilityId) {
      const facCheckMap = await tx.batchGet([fsDocName(env, OPS_COLLECTIONS.FACILITIES, targetFacilityId)]);
      const existingFac = facCheckMap.get(fsDocName(env, OPS_COLLECTIONS.FACILITIES, targetFacilityId));
      if (existingFac?.exists && existingFac.data?.supplierCode && existingFac.data.supplierCode !== supplierCode) {
        throw Object.assign(
          new Error(`Co so ${targetFacilityId} da lien ket voi ${existingFac.data.supplierCode}.`),
          { status: 409, code: 'FACILITY_ALREADY_MAPPED' }
        );
      }
      tx.set(OPS_COLLECTIONS.FACILITIES, targetFacilityId, {
        facilityId: targetFacilityId,
        supplierCode,
        facilityName: entry.facilityName || supplierDoc.name || targetFacilityId,
        region: entry.region || supplierDoc.region || '',
        serviceType: entry.serviceType || supplierDoc.serviceType || 'hotel',
        active: true,
        linkedBy: actor.email,
        updatedAt: nowIso
      });
      if (!supplierDoc.facilityId) {
        tx.set(OPS_COLLECTIONS.SUPPLIERS, supplierCode, {
          ...supplierDoc,
          facilityId: targetFacilityId,
          updatedBy: actor.email,
          updatedAt: nowIso
        });
      }
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'resolve_ambiguous_supplier',
      entityType: 'supplier',
      entityId: supplierCode || entryId,
      dataEnv: 'shared',
      detail: { entryId, supplierCode: dismiss ? '' : supplierCode, dismiss, facilityId: targetFacilityId }
    });

    return { entry, supplierCode: dismiss ? '' : supplierCode };
  }, { fetcher });

  return jsonResponse({ ok: true, ...result }, 200, corsHeaders);
}

/**
 * Chunked migration from legacy NCC-000xxx -> Scheme C (KS0001..KHAC0001).
 * Strictly caps writes at MIGRATE_CHUNK_SIZE=100 (<= 307 writes/tx <= 310 < 500 Firestore limit).
 * Marks legacy NCC-000xxx doc as { active: false, isAliasRedirect: true, supersededByCode: newCode }.
 */
async function handleMigrateCodesV684(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen chuan hoa ma NCC.' },
      403,
      corsHeaders
    );
  }

  const allDocs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher);
  const legacyDocs = (Array.isArray(allDocs) ? allDocs : [])
    .filter((d) => {
      const data = d.data || {};
      const code = String(d.id || data.supplierCode || '').trim().toUpperCase();
      if (data.isAliasRedirect === true) return false;
      if (isValidSupplierCodeV684(code)) return false;
      return LEGACY_NCC_RE.test(code);
    })
    .sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));

  const dryRun = body?.dryRun === true;
  if (!dryRun) {
    let sysDoc = null;
    try {
      sysDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher);
    } catch (_) {
      return jsonResponse(
        {
          ok: false,
          error: 'CONFIG_UNAVAILABLE_FAIL_CLOSED',
          message: 'Không thể đọc cấu hình hệ thống (ops_system_config/default) — chặn cứng migration đổi mã NCC (Fail-Closed).'
        },
        503,
        corsHeaders
      );
    }
    const sysCfg = sysDoc?.data || {};
    const serverEnv = String(sysCfg?.activeDataEnv || env?.OPS_ACTIVE_DATA_ENV || '').trim().toLowerCase();
    const reqEnv = String(body?.dataEnv || '').trim().toLowerCase();
    const isLiveEnv = serverEnv === 'live' || reqEnv === 'live';
    const approved = sysCfg?.founderApprovedCodeMigration === true
      || String(env?.ALLOW_LIVE_SUPPLIER_CODE_MIGRATION || '').trim() === '1';
    if (isLiveEnv && !approved) {
      return jsonResponse(
        {
          ok: false,
          error: 'MIGRATION_LOCKED_PENDING_FOUNDER_APPROVAL',
          message: 'Đã khóa cứng migration đổi mã NCC trên Live cho đến khi có phê duyệt độc lập của Founder (founderApprovedCodeMigration / ALLOW_LIVE_SUPPLIER_CODE_MIGRATION).'
        },
        403,
        corsHeaders
      );
    }
  }
  if (dryRun) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      migratedCount: 0,
      remainingCount: legacyDocs.length,
      hasMore: legacyDocs.length > 0,
      chunkSize: MIGRATE_CHUNK_SIZE
    }, 200, corsHeaders);
  }

  const reqChunk = Math.floor(Number(body?.chunkSize) || MIGRATE_CHUNK_SIZE);
  const effectiveChunkSize = Math.min(MIGRATE_CHUNK_SIZE, Math.max(1, reqChunk));
  const chunk = legacyDocs.slice(0, effectiveChunkSize);

  if (chunk.length === 0) {
    return jsonResponse({
      ok: true,
      migratedCount: 0,
      remainingCount: 0,
      hasMore: false,
      chunkSize: MIGRATE_CHUNK_SIZE,
      migrated: []
    }, 200, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const prefixesNeeded = Array.from(new Set(
      chunk.map((d) => prefixForSupplierType(normalizeServiceType(d.data?.serviceType, 'hotel')))
    ));
    const counterNames = prefixesNeeded.map((p) => fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIdForPrefix(p)));
    const supNames = chunk.map((d) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, String(d.id)));
    const facIds = chunk
      .map((d) => cleanOpsDocId(d.data?.facilityId || '', 96))
      .filter(Boolean);
    const facNames = Array.from(new Set(facIds)).map((fid) => fsDocName(env, OPS_COLLECTIONS.FACILITIES, fid));

    // Read counters, legacy supplier docs, and facilities inside tx (<= 6 + 100 + 100 = 206 reads)
    const snapMap = await tx.batchGet([...counterNames, ...supNames, ...facNames]);
    const seqByPrefix = {};
    const mutatedPrefixes = new Set();
    for (const p of prefixesNeeded) {
      const cName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIdForPrefix(p));
      const cData = snapMap.get(cName)?.data || {};
      seqByPrefix[p] = Math.max(0, Number(cData.currentSeq) || 0);
    }

    const migrated = [];
    for (const d of chunk) {
      const oldCode = String(d.id || d.data?.supplierCode || '').trim().toUpperCase();
      const liveSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, oldCode));
      const cur = liveSnap?.exists && liveSnap.data ? liveSnap.data : (d.data || {});
      if (cur.isAliasRedirect === true && cur.supersededByCode) continue;

      const serviceType = normalizeServiceType(cur.serviceType, 'hotel');
      const t30Rule = resolveSupplierPrefixRuleT30(serviceType);
      const prefix = t30Rule ? t30Rule.prefix : prefixForSupplierType(serviceType);
      seqByPrefix[prefix] = (seqByPrefix[prefix] || 0) + 1;
      let newCode = t30Rule ? formatSupplierCodeT30(serviceType, seqByPrefix[prefix]) : formatSupplierCodeByType(serviceType, seqByPrefix[prefix]);
      if (PILOT_SUPPLIER_CODE_RE.test(newCode)) {
        seqByPrefix[prefix] = 10000;
        newCode = t30Rule ? formatSupplierCodeT30(serviceType, seqByPrefix[prefix]) : formatSupplierCodeByType(serviceType, seqByPrefix[prefix]);
      }
      mutatedPrefixes.add(prefix);

      // Write 1: Canonical Scheme C supplier doc
      tx.set(OPS_COLLECTIONS.SUPPLIERS, newCode, {
        ...cur,
        supplierCode: newCode,
        legacySupplierCode: oldCode,
        migratedFromCode: oldCode,
        serviceType,
        isAliasRedirect: false,
        active: cur.active !== false,
        migratedAt: nowIso,
        migratedBy: actor.email,
        updatedAt: nowIso
      });

      // Write 2: Mark legacy NCC-000xxx doc as hidden alias redirect (preserves order history links)
      tx.set(OPS_COLLECTIONS.SUPPLIERS, oldCode, {
        ...cur,
        supplierCode: oldCode,
        active: false,
        isAliasRedirect: true,
        supersededByCode: newCode,
        migratedAt: nowIso,
        migratedBy: actor.email,
        updatedAt: nowIso
      });

      // Write 3 (optional): Update immutable ops_facilities/{facilityId} pointer to newCode
      const facId = cleanOpsDocId(cur.facilityId || '', 96);
      if (facId) {
        const facSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.FACILITIES, facId));
        const facCur = facSnap?.exists && facSnap.data ? facSnap.data : {};
        tx.set(OPS_COLLECTIONS.FACILITIES, facId, {
          ...facCur,
          facilityId: facId,
          supplierCode: newCode,
          legacySupplierCode: oldCode,
          facilityName: facCur.facilityName || cur.name || facId,
          serviceType,
          active: cur.active !== false,
          updatedAt: nowIso
        });
      }

      migrated.push({ oldCode, newCode, name: cur.name || '', serviceType });
    }

    for (const p of mutatedPrefixes) {
      const cid = counterIdForPrefix(p);
      tx.set(OPS_COLLECTIONS.COUNTERS, cid, {
        counterId: cid,
        dataEnv: 'global',
        prefix: p,
        startNumber: 1,
        currentSeq: seqByPrefix[p],
        updatedAt: nowIso
      });
    }

    if (migrated.length > 0) {
      appendOpsAuditInTx(tx, {
        actor,
        action: 'migrate_codes_v684',
        entityType: 'supplier_batch',
        entityId: `migrate_${Date.now()}`,
        dataEnv: 'shared',
        detail: {
          migratedCount: migrated.length,
          firstCode: migrated[0]?.newCode || '',
          lastCode: migrated[migrated.length - 1]?.newCode || ''
        }
      });
    }

    return { migrated };
  }, { fetcher });

  const remainingCount = Math.max(0, legacyDocs.length - chunk.length);
  return jsonResponse({
    ok: true,
    migratedCount: txOut.migrated.length,
    remainingCount,
    hasMore: remainingCount > 0,
    chunkSize: MIGRATE_CHUNK_SIZE,
    migrated: txOut.migrated
  }, 200, corsHeaders);
}

/**
 * 3-Column Pilot Supplier Email Importer (Ma NCC | Ten co so | Email dat phong).
 * - Supports dryRun: true preview mode (matched / missing / invalid email counts)
 * - Writes verified booking emails ONLY to matched suppliers without duplicating facilities
 * - Preserves gmailSendMode: 'preview_only'
 */
async function handleImportPilotEmails(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen nhap email NCC Pilot.' },
      403,
      corsHeaders
    );
  }

  const parsedRows = parsePilotEmailRows(body);
  if (parsedRows.length === 0) {
    return jsonResponse(
      { ok: false, error: 'EMPTY_IMPORT_ROWS', message: 'Chua co dong du lieu nao (can 3 cot: Ma NCC | Ten co so | Email dat phong).' },
      400,
      corsHeaders
    );
  }
  if (parsedRows.length > 1000) {
    return jsonResponse(
      { ok: false, error: 'IMPORT_TOO_LARGE', message: 'Toi da 1000 dong moi lan nhap email NCC.' },
      400,
      corsHeaders
    );
  }

  const dryRun = body?.dryRun === true;
  const [allDocs, sysConfig] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ gmailSendMode: 'preview_only' }))
  ]);

  const byCode = new Map();
  for (const d of (Array.isArray(allDocs) ? allDocs : [])) {
    const code = String(d.id || d.data?.supplierCode || '').trim().toUpperCase();
    if (!code) continue;
    byCode.set(code, { supplierCode: code, ...(d.data || {}) });
  }

  const matchedMap = new Map();
  const missingRows = [];
  const invalidRows = [];

  for (const row of parsedRows) {
    if (!row.inputCode) {
      missingRows.push({ ...row, reason: 'MISSING_SUPPLIER_CODE' });
      continue;
    }

    let doc = byCode.get(row.inputCode);
    if (doc && doc.isAliasRedirect === true && doc.supersededByCode) {
      const target = byCode.get(String(doc.supersededByCode).trim().toUpperCase());
      if (target) doc = target;
    }

    if (!doc || doc.isAliasRedirect === true) {
      missingRows.push({ ...row, reason: 'SUPPLIER_NOT_FOUND' });
      continue;
    }

    if (!row.rawEmail || !STRICT_EMAIL_RE.test(row.rawEmail)) {
      invalidRows.push({
        ...row,
        supplierCode: doc.supplierCode,
        supplierName: doc.name || '',
        reason: row.rawEmail ? 'INVALID_EMAIL_FORMAT' : 'EMPTY_EMAIL'
      });
      continue;
    }

    matchedMap.set(doc.supplierCode, {
      rowNumber: row.rowNumber,
      inputCode: row.inputCode,
      supplierCode: doc.supplierCode,
      supplierName: doc.name || row.inputName || doc.supplierCode,
      inputName: row.inputName,
      previousEmail: doc.bookingEmail || '',
      bookingEmail: row.rawEmail,
      changed: String(doc.bookingEmail || '').toLowerCase() !== row.rawEmail || doc.emailVerified !== true
    });
  }

  const matchedRows = Array.from(matchedMap.values());
  const gmailSendMode = sysConfig?.gmailSendMode === 'live' ? 'live' : 'preview_only';

  if (dryRun) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      totalParsed: parsedRows.length,
      matchedCount: matchedRows.length,
      missingCount: missingRows.length,
      invalidCount: invalidRows.length,
      updatedCount: 0,
      gmailSendMode,
      matchedRows: matchedRows.slice(0, 400),
      missingRows: missingRows.slice(0, 200),
      invalidRows: invalidRows.slice(0, 200)
    }, 200, corsHeaders);
  }

  let updatedCount = 0;
  const nowIso = new Date().toISOString();
  const totalChunks = Math.ceil(matchedRows.length / IMPORT_CHUNK_SIZE);

  for (let c = 0; c < totalChunks; c++) {
    const chunk = matchedRows.slice(c * IMPORT_CHUNK_SIZE, (c + 1) * IMPORT_CHUNK_SIZE);
    if (!chunk.length) continue;

    const written = await runFirestoreTransaction(env, saToken, async (tx) => {
      const docNames = chunk.map((r) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, r.supplierCode));
      const snapMap = await tx.batchGet(docNames);
      let count = 0;

      for (const r of chunk) {
        const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, r.supplierCode));
        if (!snap?.exists || !snap.data || snap.data.isAliasRedirect === true) continue;
        tx.set(OPS_COLLECTIONS.SUPPLIERS, r.supplierCode, {
          ...snap.data,
          supplierCode: r.supplierCode,
          bookingEmail: r.bookingEmail,
          emailVerified: true,
          emailVerifiedBy: actor.email,
          emailVerifiedAt: nowIso,
          emailImportSource: 'pilot_3col_import',
          updatedBy: actor.email,
          updatedAt: nowIso
        });
        count += 1;
      }

      if (count > 0) {
        appendOpsAuditInTx(tx, {
          actor,
          action: 'import_pilot_emails',
          entityType: 'supplier_batch',
          entityId: `import_emails_c${c + 1}`,
          dataEnv: 'shared',
          detail: {
            updatedCount: count,
            missingCount: missingRows.length,
            invalidCount: invalidRows.length,
            gmailSendMode
          }
        });
      }
      return count;
    }, { fetcher });

    updatedCount += written;
  }

  return jsonResponse({
    ok: true,
    dryRun: false,
    totalParsed: parsedRows.length,
    matchedCount: matchedRows.length,
    missingCount: missingRows.length,
    invalidCount: invalidRows.length,
    updatedCount,
    gmailSendMode,
    matchedRows: matchedRows.slice(0, 400),
    missingRows: missingRows.slice(0, 200),
    invalidRows: invalidRows.slice(0, 200)
  }, 200, corsHeaders);
}

/**
 * Issue #1 (v6.8.5): Export canonical 328 Supplier <-> Portal Facility mapping (KS0001..KS0328 <-> facilityId).
 * Drains both ops_suppliers and ops_facilities for 1-1 cross-check without fuzzy name matching.
 */
async function handleExportFacilityMapping(env, saToken, body, fetcher, corsHeaders) {
  const [supplierDocs, facilityDocs] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.FACILITIES, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
  ]);

  const facById = new Map();
  const facByCode = new Map();
  for (const fd of (Array.isArray(facilityDocs) ? facilityDocs : [])) {
    const data = fd?.data || {};
    const fid = cleanOpsDocId(fd?.id || data.facilityId || '', 96);
    const code = cleanOpsDocId(data.supplierCode || '', 40).toUpperCase();
    if (fid) facById.set(fid, { facilityId: fid, ...data });
    if (code && fid && !facByCode.has(code)) facByCode.set(code, { facilityId: fid, ...data });
  }

  const svcFilter = String(body?.serviceType || '').trim().toLowerCase();
  const includeInactive = body?.includeInactive === true;

  const rows = [];
  const seenCodes = new Set();
  for (const sd of (Array.isArray(supplierDocs) ? supplierDocs : [])) {
    const d = sd?.data || {};
    if (d.isAliasRedirect === true) continue;
    if (!includeInactive && d.active === false) continue;
    const supplierCode = cleanOpsDocId(sd?.id || d.supplierCode || '', 40).toUpperCase();
    if (!supplierCode || seenCodes.has(supplierCode)) continue;
    seenCodes.add(supplierCode);

    const serviceType = normalizeServiceType(d.serviceType, 'hotel');
    if (svcFilter && svcFilter !== 'all' && serviceType !== svcFilter) continue;

    const directFid = cleanOpsDocId(d.facilityId || '', 96);
    const fac = (directFid ? facById.get(directFid) : null) || facByCode.get(supplierCode) || null;
    const facilityId = directFid || fac?.facilityId || '';

    rows.push({
      supplierCode,
      supplierName: sanitizeOpsText(d.name || fac?.facilityName || '', 160),
      serviceType,
      area: sanitizeOpsText(d.region || d.area || fac?.region || '', 80),
      facilityId,
      ttksId: sanitizeOpsText(d.ttksId || '', 64),
      legacyAlias: cleanOpsDocId(d.legacySupplierCode || d.migratedFromCode || fac?.legacySupplierCode || '', 40).toUpperCase()
    });
  }

  rows.sort((a, b) => a.supplierCode.localeCompare(b.supplierCode));
  const hotelCount = rows.filter((r) => r.serviceType === 'hotel').length;
  const mappedFacilityCount = rows.filter((r) => Boolean(r.facilityId)).length;

  return jsonResponse({
    ok: true,
    total: rows.length,
    hotelCount,
    mappedFacilityCount,
    generatedAt: new Date().toISOString(),
    rows,
    mappings: rows
  }, 200, corsHeaders);
}

/**
 * Issue #1 (v6.8.5): Import integrated Supplier Email directory (Columns A..I ONLY — Column J HARD DROPPED).
 *   - Strict 1-1 cross-check supplierCode (A) <-> facilityId (I)
 *   - Missing/unknown supplierCode or mismatched/missing facilityId -> ops_system_config/ambiguous_sync_queue
 *   - NEVER auto-creates a 2nd supplier code and NEVER fuzzy-matches by name
 *   - Splits multiple CC addresses in column F by ';' (lowercase, drops invalid RFC / dupes / dupes of To + returns warnings[])
 */
async function handleImportIntegratedEmails(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Phòng Sản phẩm hoặc Quản trị mới có quyền nhập bảng Email NCC tích hợp.' },
      403,
      corsHeaders
    );
  }

  const parsedRows = parseIntegratedEmailRows(body);
  if (parsedRows.length === 0) {
    return jsonResponse(
      { ok: false, error: 'EMPTY_IMPORT_ROWS', message: 'Chưa có dòng dữ liệu hợp lệ (cần bảng cột A..I, bỏ cột J).' },
      400,
      corsHeaders
    );
  }
  if (parsedRows.length > 1000) {
    return jsonResponse(
      { ok: false, error: 'IMPORT_TOO_LARGE', message: 'Tối đa 1000 dòng mỗi lần nhập bảng Email tích hợp.' },
      400,
      corsHeaders
    );
  }

  const dryRun = body?.dryRun === true;
  const [supplierDocs, facilityDocs, queueDoc, sysConfig] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.FACILITIES, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => []),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, fetcher).catch(() => null),
    loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ gmailSendMode: 'preview_only' }))
  ]);

  const byCode = new Map();
  for (const d of (Array.isArray(supplierDocs) ? supplierDocs : [])) {
    const code = cleanOpsDocId(d.id || d.data?.supplierCode || '', 40).toUpperCase();
    if (!code) continue;
    byCode.set(code, { supplierCode: code, ...(d.data || {}) });
  }

  const facilityOwnerById = new Map();
  for (const fd of (Array.isArray(facilityDocs) ? facilityDocs : [])) {
    const fid = cleanOpsDocId(fd.id || fd.data?.facilityId || '', 96);
    const ownerCode = cleanOpsDocId(fd.data?.supplierCode || '', 40).toUpperCase();
    if (fid && ownerCode) facilityOwnerById.set(fid, ownerCode);
  }
  for (const sup of byCode.values()) {
    if (sup.isAliasRedirect === true) continue;
    const fid = cleanOpsDocId(sup.facilityId || '', 96);
    if (fid && !facilityOwnerById.has(fid)) facilityOwnerById.set(fid, sup.supplierCode);
  }

  const matchedMap = new Map();
  const ambiguousEntries = [];
  const warnings = [];
  const nowIso = new Date().toISOString();

  const pushAmbiguous = (row, reason, extra = {}) => {
    const entryId = cleanOpsDocId(
      `amb_mail_${row.inputCode || 'nocode'}_${row.facilityId || 'nofid'}_${row.rowNumber}`,
      96
    );
    ambiguousEntries.push({
      entryId,
      rowNumber: row.rowNumber,
      supplierCode: row.inputCode,
      facilityId: row.facilityId,
      facilityName: row.supplierName || row.inputCode || `Dòng #${row.rowNumber}`,
      region: row.area || '',
      serviceType: normalizeServiceType(row.serviceType, 'hotel'),
      reason,
      source: 'import_integrated_emails',
      status: 'pending',
      createdAt: nowIso,
      ...extra
    });
  };

  for (const row of parsedRows) {
    if (!row.inputCode) {
      pushAmbiguous(row, 'MISSING_SUPPLIER_CODE');
      continue;
    }

    let doc = byCode.get(row.inputCode);
    if (doc && doc.isAliasRedirect === true && doc.supersededByCode) {
      const target = byCode.get(cleanOpsDocId(doc.supersededByCode, 40).toUpperCase());
      if (target) doc = target;
    }
    if (!doc || doc.isAliasRedirect === true) {
      pushAmbiguous(row, 'UNKNOWN_SUPPLIER_CODE_NO_AUTOCREATE');
      continue;
    }

    const canonicalCode = doc.supplierCode;
    const existingFacId = cleanOpsDocId(doc.facilityId || '', 96);
    const rowFacId = row.facilityId;
    const isHotel = normalizeServiceType(doc.serviceType, 'hotel') === 'hotel';

    // Strict 1-1 cross-check supplierCode (A) <-> facilityId (I)
    if (rowFacId) {
      if (existingFacId && existingFacId !== rowFacId) {
        pushAmbiguous(row, 'FACILITY_ID_MISMATCH', {
          expectedFacilityId: existingFacId,
          candidateIds: [canonicalCode]
        });
        continue;
      }
      const mappedOwner = facilityOwnerById.get(rowFacId);
      if (mappedOwner && mappedOwner !== canonicalCode) {
        pushAmbiguous(row, 'FACILITY_MAPPED_TO_OTHER_SUPPLIER', {
          mappedSupplierCode: mappedOwner,
          candidateIds: [canonicalCode, mappedOwner]
        });
        continue;
      }
    } else if (existingFacId || isHotel) {
      pushAmbiguous(row, 'MISSING_FACILITY_ID_CROSSCHECK', {
        expectedFacilityId: existingFacId,
        candidateIds: [canonicalCode]
      });
      continue;
    }

    const sanitized = sanitizeSupplierBookingToAndCc(row.rawTo, row.rawCc);
    const validTo = sanitized.to;
    if (row.rawTo && !validTo) {
      warnings.push({
        rowNumber: row.rowNumber,
        supplierCode: canonicalCode,
        code: 'INVALID_TO_EMAIL',
        field: 'bookingEmail',
        value: row.rawTo,
        message: `Dòng ${row.rowNumber} (${canonicalCode}): Email chính (To) không hợp lệ: ${row.rawTo}`
      });
    }

    const { warnings: ccWarnings } = normalizeSupplierCcList(row.rawCc, validTo);
    const ccList = sanitized.ccList;
    const ccText = sanitized.ccText;
    for (const w of ccWarnings) {
      warnings.push({
        rowNumber: row.rowNumber,
        supplierCode: canonicalCode,
        ...w,
        message: `Dòng ${row.rowNumber} (${canonicalCode}): ${w.message}`
      });
    }

    const rawStatus = row.emailVerifiedStatus;
    const wantsVerified = isAutoFillEligibleSupplierEmailStatus(rawStatus);
    const emailVerified = Boolean(wantsVerified && validTo);
    const emailVerifiedStatus = canonicalizeSupplierEmailStatus(rawStatus, validTo);
    if (wantsVerified && !validTo) {
      warnings.push({
        rowNumber: row.rowNumber,
        supplierCode: canonicalCode,
        code: 'VERIFIED_STATUS_WITHOUT_VALID_TO',
        field: 'emailVerifiedStatus',
        value: rawStatus,
        message: `Dòng ${row.rowNumber} (${canonicalCode}): Trạng thái ${rawStatus} nhưng thiếu Email chính hợp lệ.`
      });
    }

    const finalFacilityId = rowFacId || existingFacId;
    matchedMap.set(canonicalCode, {
      rowNumber: row.rowNumber,
      supplierCode: canonicalCode,
      supplierName: doc.name || row.supplierName || canonicalCode,
      facilityId: finalFacilityId,
      ttksId: row.ttksId || doc.ttksId || '',
      bookingEmail: validTo,
      bookingCc: ccText,
      bookingCcText: ccText,
      bookingCcEmails: ccList,
      emailVerified,
      emailVerifiedStatus,
      emailStatus: emailVerifiedStatus
    });
  }

  const matchedRows = Array.from(matchedMap.values());
  const gmailSendMode = sysConfig?.gmailSendMode === 'live' ? 'live' : 'preview_only';

  if (dryRun) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      totalParsed: parsedRows.length,
      matchedCount: matchedRows.length,
      ambiguousCount: ambiguousEntries.length,
      warningCount: warnings.length,
      updatedCount: 0,
      gmailSendMode,
      warnings: warnings.slice(0, 300),
      matchedRows: matchedRows.slice(0, 400),
      ambiguousRows: ambiguousEntries.slice(0, 200)
    }, 200, corsHeaders);
  }

  let updatedCount = 0;
  const totalChunks = Math.max(1, Math.ceil(matchedRows.length / INTEGRATED_CHUNK_SIZE));
  for (let c = 0; c < totalChunks; c++) {
    const chunk = matchedRows.slice(c * INTEGRATED_CHUNK_SIZE, (c + 1) * INTEGRATED_CHUNK_SIZE);
    const isLastChunk = c === totalChunks - 1;
    const chunkAmb = isLastChunk ? ambiguousEntries : [];
    if (!chunk.length && !chunkAmb.length) continue;

    const written = await runFirestoreTransaction(env, saToken, async (tx) => {
      const queueName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID);
      const docNames = chunk.map((r) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, r.supplierCode));
      if (chunkAmb.length > 0) docNames.push(queueName);
      const snapMap = docNames.length ? await tx.batchGet(docNames) : new Map();

      let count = 0;
      for (const r of chunk) {
        const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, r.supplierCode));
        if (!snap?.exists || !snap.data || snap.data.isAliasRedirect === true) continue;
        tx.set(OPS_COLLECTIONS.SUPPLIERS, r.supplierCode, {
          ...snap.data,
          supplierCode: r.supplierCode,
          facilityId: r.facilityId,
          ttksId: r.ttksId,
          bookingEmail: r.bookingEmail,
          bookingCc: r.bookingCc || '',
          bookingCcText: r.bookingCcText || '',
          bookingCcEmails: r.bookingCcEmails,
          emailVerified: r.emailVerified,
          emailVerifiedStatus: r.emailVerifiedStatus,
          emailStatus: r.emailStatus,
          emailVerifiedBy: r.emailVerified ? actor.email : '',
          emailVerifiedAt: r.emailVerified ? nowIso : '',
          emailImportSource: 'integrated_a_to_i',
          updatedBy: actor.email,
          updatedAt: nowIso
        });
        count += 1;
      }

      if (chunkAmb.length > 0) {
        const prevEntries = Array.isArray(snapMap.get(queueName)?.data?.entries)
          ? snapMap.get(queueName).data.entries.slice()
          : (Array.isArray(queueDoc?.data?.entries) ? queueDoc.data.entries.slice() : []);
        const existingIds = new Set(prevEntries.map((e) => e?.entryId).filter(Boolean));
        let addedAmb = 0;
        for (const amb of chunkAmb) {
          if (existingIds.has(amb.entryId)) continue;
          existingIds.add(amb.entryId);
          prevEntries.push(amb);
          addedAmb += 1;
        }
        if (addedAmb > 0) {
          tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, {
            entries: prevEntries,
            updatedAt: nowIso
          });
        }
      }

      if (count > 0 || chunkAmb.length > 0) {
        appendOpsAuditInTx(tx, {
          actor,
          action: 'import_integrated_emails',
          entityType: 'supplier_batch',
          entityId: `integrated_emails_c${c + 1}`,
          dataEnv: 'shared',
          detail: {
            updatedCount: count,
            ambiguousCount: chunkAmb.length,
            warningCount: warnings.length,
            gmailSendMode
          }
        });
      }
      return count;
    }, { fetcher });

    updatedCount += written;
  }

  return jsonResponse({
    ok: true,
    dryRun: false,
    totalParsed: parsedRows.length,
    matchedCount: matchedRows.length,
    ambiguousCount: ambiguousEntries.length,
    warningCount: warnings.length,
    updatedCount,
    gmailSendMode,
    warnings: warnings.slice(0, 300),
    matchedRows: matchedRows.slice(0, 400),
    ambiguousRows: ambiguousEntries.slice(0, 200)
  }, 200, corsHeaders);
}

/**
 * Commit & LOCK 3-Tier Board for a Hotel Supplier (Issue #6).
 */
/* ==================== v6.8.13 (#13): ATOMIC COMMIT FUND DEDUCTION (ops_supplier_commits ONLY) ==================== */

const COMMIT_CONTRACT_FUND_ID = 'CONTRACT';

/**
 * Commit doc id candidates per data env. Pilot demo seeds use `pilot_<code>`; the shared contract doc is `<code>`.
 */
export function buildCommitDocIdCandidates(dataEnv, supplierCode) {
  const code = cleanOpsDocId(supplierCode || '', 40).toUpperCase();
  if (!code) return [];
  return dataEnv === 'live' ? [code] : [`pilot_${code}`, code];
}

function readEnvDeductionMap(commitData, dataEnv) {
  const byEnv = commitData?.activeDeductionsByEnv;
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const m = byEnv && typeof byEnv === 'object' ? byEnv[envTag] : null;
  return m && typeof m === 'object' ? m : {};
}

/**
 * Pure: list active Commit funds (LOCK batches or the main contract) that cover the stay start night.
 * LOCK batches covering the stay take priority; the main contract is the fallback fund.
 */
export function listMatchingCommitFunds(commitData, { checkIn = '', checkOut = '', dataEnv = 'pilot' } = {}) {
  if (!commitData || typeof commitData !== 'object') return [];
  const lockBatches = sanitizeLockBatches(commitData.lockBatches || []);
  const hasContract = Boolean(
    commitData.hasCommitContract === true
    || Number(commitData.totalCommitQuota || 0) > 0
    || lockBatches.length > 0
  );
  if (!hasContract) return [];
  const approval = String(commitData.approvalStatus || 'approved').trim().toLowerCase();
  if (approval !== 'approved') return [];
  const ci = normalizeIsoDate(checkIn);
  if (!ci) return [];

  const envMap = readEnvDeductionMap(commitData, dataEnv);
  const deductedByFund = new Map();
  for (const entry of Object.values(envMap)) {
    if (!entry || typeof entry !== 'object') continue;
    const fid = String(entry.fundId || '');
    deductedByFund.set(fid, (deductedByFund.get(fid) || 0) + Math.max(0, Number(entry.qtyRoomNights) || 0));
  }

  const lockFunds = [];
  for (const lb of lockBatches) {
    if (lb.status !== 'active' || lb.confirmed === false) continue;
    if (lb.checkIn && ci < lb.checkIn) continue;
    if (lb.checkOut && ci > lb.checkOut) continue;
    lockFunds.push({
      fundId: cleanOpsDocId(lb.lockId, 64),
      kind: 'lock',
      label: lb.roomName ? `LOCK ${lb.codeRef || lb.lockId} - ${lb.roomName}` : `LOCK ${lb.codeRef || lb.lockId}`,
      codeRef: lb.codeRef || '',
      rooms: lb.rooms,
      validFrom: lb.checkIn || '',
      validTo: lb.checkOut || '',
      deductedRoomNights: deductedByFund.get(cleanOpsDocId(lb.lockId, 64)) || 0
    });
  }
  if (lockFunds.length > 0) return lockFunds;

  const vFrom = normalizeIsoDate(commitData.validFrom || '');
  const vTo = normalizeIsoDate(commitData.validTo || '');
  if (vFrom && ci < vFrom) return [];
  if (vTo && ci > vTo) return [];
  void checkOut;
  return [{
    fundId: COMMIT_CONTRACT_FUND_ID,
    kind: 'contract',
    label: 'Hop dong Commit',
    codeRef: '',
    rooms: Math.max(0, Math.round(Number(commitData.totalCommitQuota) || 0)),
    validFrom: vFrom,
    validTo: vTo,
    deductedRoomNights: deductedByFund.get(COMMIT_CONTRACT_FUND_ID) || 0
  }];
}

/**
 * Atomic, idempotent Commit fund deduction INSIDE an existing Firestore transaction.
 * - Touches ONLY ops_supplier_commits (activeDeductionsByEnv) + ops_idempotency. NEVER ops_fund_ledgers.
 * - Exactly 1 matching fund -> deduct; >= 2 -> needs_fund_selection (caller must pass selectedFundId).
 * - Permanent idempotency key per (dataEnv, anchorId, fundId); an anchor can be deducted at most once.
 * `preloaded` may be a Map from a previous tx.batchGet in the SAME transaction to save subrequests.
 */
export async function applyCommitDeductionInTx(tx, env, {
  dataEnv = 'pilot',
  supplierCode = '',
  anchorId = '',
  qtyRoomNights = 0,
  checkIn = '',
  checkOut = '',
  selectedFundId = '',
  confirmationCode = '',
  actor = null,
  source = 'manual',
  preloaded = null
} = {}) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const code = cleanOpsDocId(supplierCode || '', 40).toUpperCase();
  const anchor = cleanOpsDocId(String(anchorId || '').trim(), 64);
  const qty = Math.max(0, Math.round(Number(qtyRoomNights) || 0));
  const base = { commitStatus: '', supplierCode: code, anchorId: anchor, dataEnv: envTag, matchingFunds: [] };
  if (!code || !anchor) return { ...base, commitStatus: 'skipped_invalid_anchor' };
  if (qty <= 0) return { ...base, commitStatus: 'skipped_zero_qty' };
  if (!normalizeIsoDate(checkIn)) return { ...base, commitStatus: 'skipped_no_stay_dates' };

  const ids = buildCommitDocIdCandidates(envTag, code);
  const names = ids.map((id) => fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, id));
  const snaps = new Map(preloaded instanceof Map ? preloaded : []);
  const missing = names.filter((n) => !snaps.has(n));
  if (missing.length) {
    const fetched = await tx.batchGet(missing);
    for (const [k, v] of fetched.entries()) snaps.set(k, v);
  }

  // Anchor-level guard across every candidate contract doc: never deduct the same anchor twice
  for (let i = 0; i < ids.length; i++) {
    const data = snaps.get(names[i])?.data;
    const prior = data ? readEnvDeductionMap(data, envTag)[anchor] : null;
    if (prior) {
      return {
        ...base,
        commitStatus: 'already_deducted',
        commitDocId: ids[i],
        fundId: String(prior.fundId || ''),
        qtyRoomNights: Math.max(0, Number(prior.qtyRoomNights) || 0),
        deductedAt: String(prior.deductedAt || '')
      };
    }
  }

  let chosen = null;
  for (let i = 0; i < ids.length; i++) {
    const snap = snaps.get(names[i]);
    if (!snap?.exists || !snap.data) continue;
    const funds = listMatchingCommitFunds(snap.data, { checkIn, checkOut, dataEnv: envTag });
    if (funds.length > 0) {
      chosen = { id: ids[i], data: snap.data, funds };
      break;
    }
  }
  if (!chosen) return { ...base, commitStatus: 'no_commit_fund' };

  let fund = null;
  const wanted = cleanOpsDocId(String(selectedFundId || '').trim(), 64);
  if (wanted) {
    fund = chosen.funds.find((f) => f.fundId === wanted || f.fundId.toUpperCase() === wanted.toUpperCase()) || null;
    if (!fund) {
      return { ...base, commitStatus: 'invalid_fund_selection', commitDocId: chosen.id, matchingFunds: chosen.funds };
    }
  } else if (chosen.funds.length === 1) {
    fund = chosen.funds[0];
  } else {
    return { ...base, commitStatus: 'needs_fund_selection', commitDocId: chosen.id, matchingFunds: chosen.funds };
  }

  const idemKey = buildCommitDeductIdempotencyKey(envTag, anchor, fund.fundId);
  const idemName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, idemKey);
  let idemSnap = snaps.get(idemName);
  if (!idemSnap) {
    const fetched = await tx.batchGet([idemName]);
    idemSnap = fetched.get(idemName);
  }
  if (idemSnap?.exists) {
    return {
      ...base,
      commitStatus: 'already_deducted',
      commitDocId: chosen.id,
      fundId: fund.fundId,
      qtyRoomNights: Math.max(0, Number(idemSnap.data?.qtyRoomNights) || qty),
      idempotencyKey: idemKey
    };
  }

  const nowIso = new Date().toISOString();
  const entry = {
    qtyRoomNights: qty,
    fundId: fund.fundId,
    code: sanitizeOpsText(confirmationCode || '', 40).toUpperCase(),
    supplierCode: code,
    source: sanitizeOpsText(source || 'manual', 24),
    deductedBy: actor?.email || '',
    deductedAt: nowIso
  };
  const prevByEnv = chosen.data.activeDeductionsByEnv && typeof chosen.data.activeDeductionsByEnv === 'object'
    ? chosen.data.activeDeductionsByEnv
    : {};
  const nextByEnv = {
    ...prevByEnv,
    [envTag]: { ...readEnvDeductionMap(chosen.data, envTag), [anchor]: entry }
  };
  tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, chosen.id, { activeDeductionsByEnv: nextByEnv }, { updateMask: ['activeDeductionsByEnv'] });
  tx.set(OPS_COLLECTIONS.IDEMPOTENCY, idemKey, {
    idempotencyKey: idemKey,
    kind: 'commit_deduct',
    permanent: true,
    qtyRoomNights: qty,
    supplierCode: code,
    fundId: fund.fundId,
    anchorId: anchor,
    dataEnv: envTag,
    commitDocId: chosen.id,
    createdAt: nowIso
  });
  return {
    ...base,
    commitStatus: 'deducted',
    commitDocId: chosen.id,
    fundId: fund.fundId,
    fundLabel: fund.label,
    qtyRoomNights: qty,
    deductedAt: nowIso,
    idempotencyKey: idemKey
  };
}

/**
 * Pure: build compact per-supplier deduction totals for a data env from ops_supplier_commits docs.
 * `isAnchorCovered(anchorId, supplierCode)` lets callers skip anchors already counted via confirmed order items.
 */
export function summarizeCommitDeductionsByEnv(commitDocs = [], dataEnv = 'pilot', isAnchorCovered = null) {
  const bySupplier = new Map();
  const entries = [];
  for (const d of (Array.isArray(commitDocs) ? commitDocs : [])) {
    const data = d?.data || d || {};
    const code = cleanOpsDocId(data.supplierCode || '', 40).toUpperCase();
    if (!code) continue;
    const envMap = readEnvDeductionMap(data, dataEnv);
    for (const [anchorId, entry] of Object.entries(envMap)) {
      if (!entry || typeof entry !== 'object') continue;
      if (typeof isAnchorCovered === 'function' && isAnchorCovered(anchorId, code, entry)) continue;
      const qty = Math.max(0, Number(entry.qtyRoomNights) || 0);
      if (qty <= 0) continue;
      bySupplier.set(code, (bySupplier.get(code) || 0) + qty);
      entries.push({ supplierCode: code, anchorId, fundId: String(entry.fundId || ''), qtyRoomNights: qty, code: String(entry.code || ''), deductedAt: String(entry.deductedAt || '') });
    }
  }
  return { bySupplier, entries };
}

/**
 * Pure: total room-nights of an order item (stored totalRoomNights, else roomLines, else rooms x nights).
 */
export function computeItemRoomNights(item = {}) {
  const stored = Number(item?.totalRoomNights);
  if (Number.isFinite(stored) && stored > 0) return Math.round(stored);
  const defaultNights = Math.max(0, Number(item?.nights) || diffIsoNights(item?.checkIn, item?.checkOut) || 0);
  const lines = Array.isArray(item?.roomLines) ? item.roomLines : [];
  if (lines.length > 0) {
    let total = 0;
    for (const ln of lines) {
      const qty = Math.max(0, Number(ln?.qty ?? ln?.rooms ?? 1) || 0);
      const nights = Math.max(0, Number(ln?.nights) || diffIsoNights(ln?.checkIn || item.checkIn, ln?.checkOut || item.checkOut) || defaultNights);
      total += qty * nights;
    }
    if (total > 0) return Math.round(total);
  }
  const rooms = Math.max(0, Number(item?.roomsCount) || 0) || 1;
  return Math.round(rooms * defaultNights);
}

/**
 * Pure: compact, Firestore-safe mark persisted on order item / pending thread after a deduction attempt.
 */
export function buildCommitDeductionMark(result = {}) {
  const funds = Array.isArray(result.matchingFunds) ? result.matchingFunds : [];
  return {
    commitStatus: String(result.commitStatus || ''),
    supplierCode: String(result.supplierCode || ''),
    anchorId: String(result.anchorId || ''),
    fundId: String(result.fundId || ''),
    fundLabel: String(result.fundLabel || ''),
    qtyRoomNights: Math.max(0, Math.round(Number(result.qtyRoomNights) || 0)),
    deductedAt: String(result.deductedAt || ''),
    checkedAt: new Date().toISOString(),
    matchingFunds: funds.map((f) => ({
      fundId: String(f.fundId || ''),
      kind: String(f.kind || ''),
      label: String(f.label || ''),
      validFrom: String(f.validFrom || ''),
      validTo: String(f.validTo || ''),
      rooms: Math.max(0, Number(f.rooms) || 0),
      deductedRoomNights: Math.max(0, Number(f.deductedRoomNights) || 0)
    }))
  };
}

async function handleGetCommitBoard(env, saToken, actor, body, fetcher, corsHeaders) {
  const rawCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  if (!rawCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const supplier = await resolveCanonicalSupplierDoc(env, saToken, rawCode, fetcher);
  if (!supplier) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_NOT_FOUND' }, 404, corsHeaders);
  }
  const canonicalCode = supplier.supplierCode;

  const acceptedCodes = new Set([canonicalCode]);
  if (supplier.legacySupplierCode) acceptedCodes.add(String(supplier.legacySupplierCode).trim().toUpperCase());
  if (supplier.migratedFromCode) acceptedCodes.add(String(supplier.migratedFromCode).trim().toUpperCase());
  const acceptedCodesList = Array.from(acceptedCodes);

  // v6.8.20 (#6): Single-field fsRunQuery (`supplierCode IN`, <= 30, 0 orderBy -> 0 composite index, auto fallback for mocks)
  const [commitDoc, orderItemsQuery, sysConfig] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SUPPLIER_COMMITS, canonicalCode, fetcher).catch(() => null),
    fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.ORDER_ITEMS,
      { fieldPath: 'supplierCode', op: 'IN', values: acceptedCodesList, limit: 1000, fallbackToBounded: true },
      fetcher
    ),
    loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }))
  ]);

  const allOrderItems = Array.isArray(orderItemsQuery?.docs) ? orderItemsQuery.docs : [];
  const itemsQueryDriver = String(orderItemsQuery?.driver || 'run_query');

  const targetDataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : (sysConfig?.activeDataEnv || 'pilot'));

  const candidateItems = allOrderItems
    .map((d) => ({ itemId: d.id, ...(d.data || {}) }))
    .filter((it) => {
      if (String(it.serviceType || 'hotel').toLowerCase() !== 'hotel') return false;
      const itemSupCode = String(it.supplierCode || '').trim().toUpperCase();
      return Boolean(itemSupCode && acceptedCodes.has(itemSupCode));
    });

  // Enrich items with parent ops_orders metadata (guestRepName, bookingDate, status, isDeleted, dataEnv)
  const uniqueOrderCodes = Array.from(new Set(candidateItems.map((it) => cleanOpsDocId(it.orderCode || '', 40)).filter(Boolean)));
  const ordersMap = new Map();
  for (let i = 0; i < uniqueOrderCodes.length; i += 60) {
    const batchCodes = uniqueOrderCodes.slice(i, i + 60);
    const docNames = batchCodes.map((oc) => fsDocName(env, OPS_COLLECTIONS.ORDERS, oc));
    const snapMap = await fsBatchGetDocs(env, saToken, docNames, null, fetcher).catch(() => new Map());
    for (const oc of batchCodes) {
      const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, oc));
      if (snap?.exists && snap.data) {
        ordersMap.set(oc, snap.data);
      }
    }
  }

  const enrichedItems = [];
  const nightTrackingOrders = [];
  for (const it of candidateItems) {
    const oc = cleanOpsDocId(it.orderCode || '', 40);
    const parent = oc ? ordersMap.get(oc) : null;
    if (parent) {
      const ordEnv = parent.dataEnv === 'live' ? 'live' : 'pilot';
      if (ordEnv !== targetDataEnv) continue;
      if (parent.isDeleted === true || parent.status === 'deleted' || parent.status === 'cancelled') continue;
    } else if (it.dataEnv && String(it.dataEnv) !== targetDataEnv) {
      continue;
    }
    if (it.isDeleted === true || it.status === 'deleted' || it.itemStatus === 'cancelled') continue;

    // STRICT #6 RULE: ONLY use explicit bookingDate (NEVER substitute createdAt / bookedDate / codeConfirmedAt / payment date!)
    const explicitBookingDate = normalizeIsoDate(it.bookingDate || parent?.bookingDate || '');
    const enriched = {
      ...it,
      supplierCode: canonicalCode,
      guestRepName: it.guestRepName || parent?.guestRepName || '',
      orderStatus: it.orderStatus || parent?.status || '',
      bookingDate: explicitBookingDate,
      isDeleted: Boolean(it.isDeleted === true || parent?.isDeleted === true || parent?.status === 'deleted')
    };
    enrichedItems.push(enriched);

    const codeRef = String(it.supplierCodeRef || '').trim().toUpperCase();
    const statusOk = it.itemStatus === 'confirmed' || it.itemStatus === 'completed' || Boolean(codeRef && it.confirmed !== false);
    const hasCode = Boolean(codeRef) && statusOk && it.itemStatus !== 'draft_unsent';
    const roomLines = Array.isArray(it.roomLines) && it.roomLines.length ? it.roomLines : [];
    const firstLine = roomLines[0] || null;
    const checkIn = normalizeIsoDate(it.checkIn || firstLine?.checkIn || '');
    const checkOut = normalizeIsoDate(it.checkOut || firstLine?.checkOut || '');
    const stayNights = Math.max(0, Number(it.nights) || diffIsoNights(checkIn, checkOut) || 0);
    const totalRooms = roomLines.length > 0
      ? roomLines.reduce((sum, rl) => sum + Math.max(0, Math.floor(Number(rl?.qty ?? rl?.rooms ?? 1) || 0)), 0)
      : Math.max(0, Math.floor(Number(it.roomsCount) || 1));
    const roomNights = computeItemRoomNights(enriched);
    const primaryRoomName = sanitizeOpsText(
      it.roomSummary || firstLine?.roomName || firstLine?.label || it.roomName || '',
      140
    );

    nightTrackingOrders.push({
      itemId: String(it.itemId || ''),
      orderCode: oc,
      guestRepName: sanitizeOpsText(enriched.guestRepName || '', 120),
      roomName: primaryRoomName,
      checkIn,
      checkOut,
      bookingDate: explicitBookingDate,
      rooms: totalRooms,
      nights: stayNights,
      roomNights,
      supplierCodeRef: codeRef,
      hasCode,
      status: String(it.itemStatus || ''),
      orderStatus: String(enriched.orderStatus || ''),
      isLock: Boolean(it.isLock === true || it.allocatedFromLockId)
    });
  }

  const rawContract = commitDoc?.data || {};
  const contract = {
    supplierCode: canonicalCode,
    hasCommitContract: Boolean(
      rawContract.hasCommitContract === true
      || Number(rawContract.totalCommitQuota || 0) > 0
      || (Array.isArray(rawContract.lockBatches) && rawContract.lockBatches.length > 0)
    ),
    totalCommitQuota: Math.max(0, Math.round(Number(rawContract.totalCommitQuota) || 0)),
    unit: normalizeCommitUnit(rawContract.unit || 'room'),
    validFrom: normalizeIsoDate(rawContract.validFrom || ''),
    validTo: normalizeIsoDate(rawContract.validTo || ''),
    notes: sanitizeOpsText(rawContract.notes || '', 800),
    lockBatches: sanitizeLockBatches(rawContract.lockBatches || []),
    approvalStatus: String(rawContract.approvalStatus || (rawContract.hasCommitContract ? 'approved' : 'none')),
    approvedBy: rawContract.approvedBy || '',
    approvedByName: rawContract.approvedByName || '',
    approvedAt: rawContract.approvedAt || '',
    approvalNote: rawContract.approvalNote || '',
    updatedBy: rawContract.updatedBy || '',
    updatedAt: rawContract.updatedAt || ''
  };

  // STRICT INVARIANT (#6): Commit/LOCK ledger ALWAYS allocates by actual stayed nights (checkout night excluded, CODE-only)
  // and NEVER mutates when dateBasis / periodMode filters change!
  const reconciliation = reconcileSupplierCommitPool(contract, enrichedItems, {
    monthFilter: sanitizeOpsText(body?.monthFilter || '', 12),
    yearFilter: sanitizeOpsText(body?.yearFilter || '', 8)
  });

  const nightStats = computeSupplierNightStats(nightTrackingOrders, {
    periodMode: body?.periodMode || 'all_year',
    year: body?.year || body?.yearFilter || '',
    month: body?.month || body?.monthFilter || '',
    quarter: body?.quarter || '',
    dateBasis: body?.dateBasis || 'check_in'
  });

  // v6.8.13 (#13): accumulate atomic email-confirmed / pending-attach deductions for this data env
  const countedAnchors = new Set();
  for (const it of enrichedItems) {
    if (!String(it.supplierCodeRef || '').trim()) continue;
    countedAnchors.add(String(it.itemId || ''));
    if (it.commitDeduction?.anchorId) countedAnchors.add(String(it.commitDeduction.anchorId));
  }
  const deductionSummary = summarizeCommitDeductionsByEnv(
    [{ data: { supplierCode: canonicalCode, ...rawContract } }],
    targetDataEnv,
    (anchorId) => countedAnchors.has(anchorId)
  );
  const commitDeductions = {
    dataEnv: targetDataEnv,
    extraDeductedRoomNights: deductionSummary.bySupplier.get(canonicalCode) || 0,
    allDeductedRoomNights: Object.values(readEnvDeductionMap(rawContract, targetDataEnv))
      .reduce((sum, e) => sum + Math.max(0, Number(e?.qtyRoomNights) || 0), 0),
    entries: deductionSummary.entries
  };

  return jsonResponse({
    ok: true,
    supplier,
    contract,
    reconciliation,
    nightTrackingOrders,
    nightStats,
    itemsQueryDriver,
    commitDeductions,
    dataEnv: targetDataEnv,
    canEditCommit: canManageSuppliers(actor),
    canApproveCommit: canApproveCommitContract(actor)
  }, 200, corsHeaders);
}

async function handleUpsertCommit(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen cap nhat hop dong Commit/LOCK.' },
      403,
      corsHeaders
    );
  }

  const rawCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  if (!rawCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const supplier = await resolveCanonicalSupplierDoc(env, saToken, rawCode, fetcher);
  if (!supplier) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_NOT_FOUND' }, 404, corsHeaders);
  }
  const canonicalCode = supplier.supplierCode;
  const src = (body?.contract && typeof body.contract === 'object') ? body.contract : body;

  const lockBatches = sanitizeLockBatches(src?.lockBatches || []);
  const totalCommitQuota = Math.max(0, Math.round(Number(src?.totalCommitQuota) || 0));
  const explicitHas = src?.hasCommitContract;
  const hasCommitContract = explicitHas === false && totalCommitQuota === 0 && lockBatches.length === 0
    ? false
    : Boolean(explicitHas === true || totalCommitQuota > 0 || lockBatches.length > 0);
  const unit = normalizeCommitUnit(src?.unit || 'room');
  const validFrom = normalizeIsoDate(src?.validFrom || '');
  const validTo = normalizeIsoDate(src?.validTo || '');
  const notes = sanitizeOpsText(src?.notes || '', 800);
  const nowIso = new Date().toISOString();

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const commitName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, canonicalCode);
    const snapMap = await tx.batchGet([commitName]);
    const cur = snapMap.get(commitName)?.data || {};

    const quotaChanged = Number(cur.totalCommitQuota || 0) !== totalCommitQuota
      || Boolean(cur.hasCommitContract) !== hasCommitContract;
    const isApprover = canApproveCommitContract(actor);

    let approvalStatus = String(cur.approvalStatus || 'none');
    let approvedBy = cur.approvedBy || '';
    let approvedByName = cur.approvedByName || '';
    let approvedAt = cur.approvedAt || '';

    if (!hasCommitContract) {
      approvalStatus = 'none';
    } else if (quotaChanged || approvalStatus === 'none' || approvalStatus === 'rejected') {
      if (isApprover && src?.autoApprove === true) {
        approvalStatus = 'approved';
        approvedBy = actor.email;
        approvedByName = actor.name;
        approvedAt = nowIso;
      } else {
        approvalStatus = 'pending_approval';
      }
    }

    const nextDoc = {
      supplierCode: canonicalCode,
      supplierName: supplier.name || '',
      hasCommitContract,
      totalCommitQuota,
      unit,
      validFrom,
      validTo,
      notes,
      lockBatches,
      approvalStatus,
      approvedBy,
      approvedByName,
      approvedAt,
      approvalNote: cur.approvalNote || '',
      activeDeductionsByEnv: cur.activeDeductionsByEnv && typeof cur.activeDeductionsByEnv === 'object' ? cur.activeDeductionsByEnv : {},
      previousQuota: quotaChanged ? Number(cur.totalCommitQuota || 0) : Number(cur.previousQuota || 0),
      updatedBy: actor.email,
      updatedByName: actor.name,
      updatedAt: nowIso,
      createdAt: cur.createdAt || nowIso
    };

    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, canonicalCode, nextDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'upsert_supplier_commit',
      entityType: 'supplier_commit',
      entityId: canonicalCode,
      dataEnv: 'shared',
      detail: {
        hasCommitContract,
        totalCommitQuota,
        unit,
        validFrom,
        validTo,
        lockBatchCount: lockBatches.length,
        approvalStatus
      }
    });

    return nextDoc;
  }, { fetcher });

  return jsonResponse({ ok: true, contract: saved }, 200, corsHeaders);
}

async function handleApproveCommit(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canApproveCommitContract(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Founder hoac nguoi duoc uy quyen moi co quyen duyet quy Commit.' },
      403,
      corsHeaders
    );
  }

  const rawCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  if (!rawCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const supplier = await resolveCanonicalSupplierDoc(env, saToken, rawCode, fetcher);
  const canonicalCode = supplier ? supplier.supplierCode : rawCode;
  const decision = String(body?.decision || 'approve').trim().toLowerCase() === 'reject' ? 'reject' : 'approve';
  const note = sanitizeOpsText(body?.note || body?.reason || '', 400);
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const commitName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, canonicalCode);
    const snapMap = await tx.batchGet([commitName]);
    const existing = snapMap.get(commitName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('COMMIT_CONTRACT_NOT_FOUND'), { status: 404, code: 'COMMIT_CONTRACT_NOT_FOUND' });
    }

    const cur = existing.data;
    const nextDoc = {
      ...cur,
      supplierCode: canonicalCode,
      approvalStatus: decision === 'reject' ? 'rejected' : 'approved',
      approvedBy: actor.email,
      approvedByName: actor.name,
      approvedAt: nowIso,
      approvalNote: note,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, canonicalCode, nextDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'approve_supplier_commit',
      entityType: 'supplier_commit',
      entityId: canonicalCode,
      dataEnv: 'shared',
      detail: {
        decision,
        totalCommitQuota: nextDoc.totalCommitQuota,
        unit: nextDoc.unit,
        note
      }
    });

    return nextDoc;
  }, { fetcher });

  return jsonResponse({ ok: true, contract: updated }, 200, corsHeaders);
}

function parseCommit2027SheetsValueRanges(valueRanges = [], sheetId = COMMIT_2027_SHEET_ID, nowIso = new Date().toISOString()) {
  return parseCommit2027V3ValueRanges(valueRanges, { sheetId, nowIso });
}

async function recordCommit2027ReadThroughError({ env, saToken, existingSnapshot, errorCode, errorMessage, fetcher }) {
  const nowIso = new Date().toISOString();
  const base = existingSnapshot && typeof existingSnapshot === 'object' ? { ...existingSnapshot } : {
    snapshotId: COMMIT_2027_SNAPSHOT_DOC_ID,
    sourceSheetId: COMMIT_2027_SHEET_ID
  };
  const nextDoc = {
    ...base,
    lastSyncErrorAt: nowIso,
    lastSyncErrorCode: sanitizeOpsText(errorCode || 'SHEETS_READ_ERROR', 64),
    lastSyncErrorMessage: sanitizeOpsText(errorMessage || '', 240),
    updatedAt: nowIso
  };
  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_SNAPSHOT_DOC_ID, nextDoc);
  }, { fetcher }).catch(() => null);
  return nextDoc;
}

async function fetchCommit2027OpeningTabFailSoft({ env, sheetsToken, sheetId, fetcher }) {
  try {
    const token = sheetsToken || await getCachedGoogleSaAccessToken(env, SHEETS_READONLY_SCOPE, fetcher);
    if (!token) return null;
    const targetId = String(sheetId || env?.OPS_COMMIT_2027_SHEET_ID || COMMIT_2027_SHEET_ID).trim() || COMMIT_2027_SHEET_ID;
    const opUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(targetId)}/values/${encodeURIComponent(COMMIT_2027_OPENING_READ_RANGE)}?valueRenderOption=FORMATTED_VALUE`;
    const opRes = await fetcher(opUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!opRes || !opRes.ok) return null;
    const opJson = await opRes.json().catch(() => null);
    if (!Array.isArray(opJson?.values) || opJson.values.length === 0) return null;
    return {
      range: opJson.range || COMMIT_2027_OPENING_READ_RANGE,
      values: opJson.values
    };
  } catch (_) {
    // RC9.5: Fail-soft so missing/renamed `_WEB_OPENING_2027` NEVER freezes commit_2027_snapshot
    return null;
  }
}

/**
 * Fail-soft Lazy Read-Through from Google Sheets API v4 for THEO DOI COMMIT 2027.
 * RC9.5: Reads 3 core tabs (`Tổng hợp`, `Theo tháng`, `Mốc HĐ`) separately from `_WEB_OPENING_2027`
 * (fail-soft try/catch) so missing/renamed secondary tab NEVER freezes `commit_2027_snapshot`.
 * NEVER reads 'iPhone', 'Máy tính', or FORBIDDEN_PRICE_SHEET_ID. Enforces Zero-Wipe & 10-min error cooldown.
 */
async function refreshCommit2027SnapshotFromSheets({ env, saToken, existingSnapshot, forceRefresh = false, fetcher }) {
  const sheetId = String(env?.OPS_COMMIT_2027_SHEET_ID || COMMIT_2027_SHEET_ID).trim() || COMMIT_2027_SHEET_ID;
  if (await isForbiddenTargetSheetId(sheetId)) {
    return { ok: false, errorCode: 'FORBIDDEN_PRICE_SHEET', snapshot: existingSnapshot };
  }

  try {
    const sheetsToken = await getCachedGoogleSaAccessToken(env, SHEETS_READONLY_SCOPE, fetcher);
    const qs = `${COMMIT_2027_V3_CORE_READ_RANGES.map((r) => `ranges=${encodeURIComponent(r)}`).join('&')}&valueRenderOption=FORMATTED_VALUE`;
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?${qs}`;
    const res = await fetcher(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${sheetsToken}` }
    });
    if (!res.ok) {
      const errCode = `SHEETS_HTTP_${res.status}`;
      const errMsg = res.status === 403 || res.status === 404
        ? `Thiếu quyền đọc file THEO DÕI COMMIT 2027 (${sheetId}); giữ nguyên bản chụp cũ (Zero-Wipe).`
        : `Google Sheets API trả mã ${res.status}; giữ nguyên bản chụp cũ (Zero-Wipe).`;
      const errDoc = await recordCommit2027ReadThroughError({
        env,
        saToken,
        existingSnapshot,
        errorCode: errCode,
        errorMessage: errMsg,
        fetcher
      });
      return {
        ok: false,
        degraded: true,
        zeroWipeProtected: Boolean(Array.isArray(existingSnapshot?.summaryRows) && existingSnapshot.summaryRows.length > 0),
        errorCode: errCode,
        errorMessage: errMsg,
        snapshot: errDoc
      };
    }

    const data = await res.json().catch(() => null);
    const valueRanges = Array.isArray(data?.valueRanges) ? data.valueRanges.slice() : [];
    const alreadyHasOpeningRange = valueRanges.some(
      (vr) => String(vr?.range || '').includes(COMMIT_2027_OPENING_TAB_NAME)
    );
    if (!alreadyHasOpeningRange) {
      const openingRangeEntry = await fetchCommit2027OpeningTabFailSoft({ env, sheetsToken, sheetId, fetcher });
      if (openingRangeEntry) {
        valueRanges.push(openingRangeEntry);
      }
    }
    const nowIso = new Date().toISOString();
    const parsed = parseCommit2027SheetsValueRanges(valueRanges, sheetId, nowIso);
    if (!parsed.opening2027 && existingSnapshot?.opening2027) {
      parsed.opening2027 = existingSnapshot.opening2027;
    }
    const prevCount = Array.isArray(existingSnapshot?.summaryRows) ? existingSnapshot.summaryRows.length : 0;

    // Zero-Wipe guard: never wipe an existing snapshot if upstream returns empty or drops > 50%
    if (parsed.summaryRows.length === 0) {
      const errMsg = 'Tab Tổng hợp không có dòng dữ liệu hợp lệ; giữ nguyên bản chụp cũ.';
      const errDoc = await recordCommit2027ReadThroughError({
        env,
        saToken,
        existingSnapshot,
        errorCode: 'SHEETS_EMPTY_SUMMARY',
        errorMessage: errMsg,
        fetcher
      });
      return {
        ok: false,
        degraded: true,
        zeroWipeProtected: prevCount > 0,
        errorCode: 'SHEETS_EMPTY_SUMMARY',
        errorMessage: errMsg,
        snapshot: errDoc
      };
    }
    if (prevCount > 0 && parsed.summaryRows.length < prevCount * 0.5 && !forceRefresh) {
      const errMsg = `Số dòng giảm đột ngột (${prevCount} -> ${parsed.summaryRows.length}); giữ nguyên bản chụp cũ.`;
      const errDoc = await recordCommit2027ReadThroughError({
        env,
        saToken,
        existingSnapshot,
        errorCode: 'ZERO_WIPE_BLOCKED',
        errorMessage: errMsg,
        fetcher
      });
      return {
        ok: false,
        degraded: true,
        zeroWipeProtected: true,
        errorCode: 'ZERO_WIPE_BLOCKED',
        errorMessage: errMsg,
        snapshot: errDoc
      };
    }

    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_SNAPSHOT_DOC_ID, parsed);
    }, { fetcher });

    return { ok: true, degraded: false, zeroWipeProtected: false, errorCode: '', errorMessage: '', snapshot: parsed };
  } catch (err) {
    const errCode = sanitizeOpsText(err?.code || 'SHEETS_READ_FAILED', 64);
    const errMsg = err?.message || 'Không thể đọc Google Sheets Commit 2027';
    const errDoc = await recordCommit2027ReadThroughError({
      env,
      saToken,
      existingSnapshot,
      errorCode: errCode,
      errorMessage: errMsg,
      fetcher
    });
    return {
      ok: false,
      degraded: true,
      zeroWipeProtected: Boolean(Array.isArray(existingSnapshot?.summaryRows) && existingSnapshot.summaryRows.length > 0),
      errorCode: errCode,
      errorMessage: errMsg,
      snapshot: errDoc
    };
  }
}

function registerSupplierAliasVariants(aliasMap, rawVariant, canonicalCode) {
  const canon = cleanOpsDocId(canonicalCode || '', 40).toUpperCase();
  const variant = cleanOpsDocId(rawVariant || '', 40).toUpperCase();
  if (!canon || !variant) return;
  if (!aliasMap.has(variant)) aliasMap.set(variant, canon);
  const canonKey = canonicalSupplierCodeKey(variant);
  if (canonKey && !aliasMap.has(canonKey)) aliasMap.set(canonKey, canon);

  const mPrefix = /^([A-Z]{2,4})0*(\d+)$/.exec(variant);
  if (mPrefix) {
    const num = Number(mPrefix[2]);
    if (Number.isFinite(num) && num > 0) {
      for (const alt of [`${mPrefix[1]}${num}`, `${mPrefix[1]}${String(num).padStart(3, '0')}`, `${mPrefix[1]}${String(num).padStart(4, '0')}`]) {
        if (!aliasMap.has(alt)) aliasMap.set(alt, canon);
      }
    }
  }
  const mNcc = /^NCC[-_]?0*(\d+)$/.exec(variant);
  if (mNcc) {
    const num = Number(mNcc[1]);
    if (Number.isFinite(num) && num > 0) {
      for (const alt of [`NCC-${num}`, `NCC-${String(num).padStart(6, '0')}`]) {
        if (!aliasMap.has(alt)) aliasMap.set(alt, canon);
      }
    }
  }
}

function resolveAliasCanonical(aliasMap, rawCode) {
  const clean = cleanOpsDocId(rawCode || '', 40).toUpperCase();
  if (!clean) return '';
  if (aliasMap.has(clean)) return aliasMap.get(clean);
  const cKey = canonicalSupplierCodeKey(clean);
  if (cKey && aliasMap.has(cKey)) return aliasMap.get(cKey);
  return clean;
}

/**
 * Commit / Voucher & Top ACC 2027 Board (v6.9.5 D4 + [10.1] + [10.2] + v6.11.98 Item #9 & #14).
 * Reads ops_order_index/{dataEnv}_manifest + 1 fsBatchGetDocs for all 2026-2027 shards (<= 17 subrequests, breaks maxDocs 1200).
 * Falls back to bounded ops_order_items ONLY when manifest is absent (legacy test compatibility).
 */
async function handleGetCommit2027Board(env, saToken, actor, body, fetcher, corsHeaders, waitUntil = null) {
  const targetYear = Math.floor(Number(body?.year || body?.targetYear || 2027)) || 2027;
  const [snapshotDoc, mappingsDoc, allSupplierDocs, sysConfig, allCommitDocs, allOpeningDocs] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_SNAPSHOT_DOC_ID, fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_MAPPINGS_DOC_ID, fetcher).catch(() => null),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' })),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIER_COMMITS, { pageSize: 250, maxDocs: 1000, maxPages: 4 }, fetcher).catch(() => []),
    fsDrainCollection(env, saToken, COMMIT_2027_OPENING_COLLECTION, { pageSize: 250, maxDocs: 1000, maxPages: 4 }, fetcher).catch(() => [])
  ]);

  let activeSnapshot = snapshotDoc?.data || null;
  const nowMs = Date.now();
  const hasExistingSnapshot = Boolean(
    activeSnapshot
    && typeof activeSnapshot === 'object'
    && (
      (Array.isArray(activeSnapshot.summaryRows) && activeSnapshot.summaryRows.length > 0)
      || Boolean(activeSnapshot.syncedAt || activeSnapshot.lastSyncedAt)
    )
  );
  const lastSyncedMs = activeSnapshot?.syncedAt || activeSnapshot?.lastSyncedAt
    ? Date.parse(activeSnapshot.syncedAt || activeSnapshot.lastSyncedAt)
    : 0;
  const lastErrorMs = activeSnapshot?.lastSyncErrorAt ? Date.parse(activeSnapshot.lastSyncErrorAt) : 0;
  const forceRefresh = body?.forceRefresh === true;
  const isStale = !lastSyncedMs || !Number.isFinite(lastSyncedMs) || (nowMs - lastSyncedMs) >= COMMIT_2027_TTL_MS;
  const inErrorCooldown = !forceRefresh && lastErrorMs && Number.isFinite(lastErrorMs) && (nowMs - lastErrorMs) < COMMIT_2027_ERROR_COOLDOWN_MS;

  let readThroughStatus = hasExistingSnapshot ? 'cached' : 'not_synced';
  let sheetDegraded = false;
  let zeroWipeProtected = false;
  let sheetErrorCode = activeSnapshot?.lastSyncErrorCode || '';
  let sheetErrorMessage = activeSnapshot?.lastSyncErrorMessage || '';
  const shouldReadThrough = (forceRefresh || isStale) && !inErrorCooldown && body?.skipReadThrough !== true;

  if (shouldReadThrough) {
    if (hasExistingSnapshot && !forceRefresh && typeof waitUntil === 'function') {
      readThroughStatus = 'background_refresh';
      waitUntil(
        refreshCommit2027SnapshotFromSheets({
          env,
          saToken,
          existingSnapshot: activeSnapshot,
          forceRefresh: false,
          fetcher
        }).catch(() => null)
      );
    } else {
      const refreshed = await refreshCommit2027SnapshotFromSheets({
        env,
        saToken,
        existingSnapshot: activeSnapshot,
        forceRefresh,
        fetcher
      });
      if (refreshed?.snapshot) {
        activeSnapshot = refreshed.snapshot;
      }
      if (refreshed?.ok) {
        readThroughStatus = 'refreshed';
        sheetDegraded = false;
        sheetErrorCode = '';
        sheetErrorMessage = '';
      } else {
        readThroughStatus = hasExistingSnapshot ? 'degraded' : 'error';
        sheetDegraded = true;
        zeroWipeProtected = Boolean(refreshed?.zeroWipeProtected || hasExistingSnapshot);
        sheetErrorCode = refreshed?.errorCode || activeSnapshot?.lastSyncErrorCode || 'SHEETS_READ_FAILED';
        sheetErrorMessage = refreshed?.errorMessage || activeSnapshot?.lastSyncErrorMessage || '';
      }
    }
  } else if (inErrorCooldown) {
    readThroughStatus = 'cooldown';
    if (activeSnapshot?.lastSyncErrorCode) {
      sheetDegraded = true;
      zeroWipeProtected = hasExistingSnapshot;
    }
  }

  // v6.11.99 (#14): If cached snapshot lacks opening2027 and read-through was not skipped,
  // try a fail-soft read of `_WEB_OPENING_2027` (A1:AB250) so auto-init has live 2026 balances immediately.
  if (activeSnapshot && !activeSnapshot.opening2027 && body?.skipReadThrough !== true) {
    const liveOpeningRange = await fetchCommit2027OpeningTabFailSoft({
      env,
      sheetsToken: '',
      sheetId: activeSnapshot.sourceSheetId || env?.OPS_COMMIT_2027_SHEET_ID || COMMIT_2027_SHEET_ID,
      fetcher
    });
    if (liveOpeningRange?.values) {
      activeSnapshot = {
        ...activeSnapshot,
        opening2027: parseCommit2027OpeningTabValues(liveOpeningRange.values, { nowIso: new Date().toISOString() })
      };
    }
  }

  const suppliersByCode = {};
  const suppliersByFacilityId = {};
  const aliasToCanonical = new Map();
  const redirectEntries = [];
  for (const d of (Array.isArray(allSupplierDocs) ? allSupplierDocs : [])) {
    const data = d?.data || {};
    const code = cleanOpsDocId(d?.id || data.supplierCode || '', 40).toUpperCase();
    if (!code) continue;
    const redirectTarget = cleanOpsDocId(
      data.supersededByCode || data.mergedInto || data.canonicalCode || '',
      40
    ).toUpperCase();
    if ((data.isAliasRedirect === true || data.active === false) && redirectTarget && redirectTarget !== code) {
      redirectEntries.push({
        code,
        target: redirectTarget,
        data
      });
      continue;
    }
    if (data.isAliasRedirect === true || data.active === false) continue;
    const sup = { supplierCode: code, ...data };
    suppliersByCode[code] = sup;

    // v6.11.98 + v6.11.99 (Item #9 RC9.3): Register canonical, shortSupplierCode (e.g. KS153/KS0008 <-> NCC-000153),
    // legacySupplierCode, legacyCodes[], tourkitCode, ttksId, and canonicalSupplierCodeKey variants BEFORE loadCommit2027OrdersFromIndex!
    registerSupplierAliasVariants(aliasToCanonical, code, code);
    if (data.supplierCode && cleanOpsDocId(data.supplierCode, 40).toUpperCase() !== code) {
      registerSupplierAliasVariants(aliasToCanonical, data.supplierCode, code);
    }
    if (data.shortSupplierCode) {
      registerSupplierAliasVariants(aliasToCanonical, data.shortSupplierCode, code);
    }
    if (data.legacySupplierCode) {
      registerSupplierAliasVariants(aliasToCanonical, data.legacySupplierCode, code);
    }
    if (data.tourkitCode) {
      registerSupplierAliasVariants(aliasToCanonical, data.tourkitCode, code);
    }
    if (data.ttksId) {
      registerSupplierAliasVariants(aliasToCanonical, data.ttksId, code);
    }
    if (Array.isArray(data.legacyCodes)) {
      for (const lc of data.legacyCodes) {
        if (lc) registerSupplierAliasVariants(aliasToCanonical, lc, code);
      }
    }

    const fid = cleanOpsDocId(data.facilityId || '', 96);
    if (fid && !suppliersByFacilityId[fid]) suppliersByFacilityId[fid] = sup;
  }

  // Resolve chained redirects (up to 4 hops) and register redirect aliases + facilityId fallbacks
  const rawRedirectTargetByCode = new Map(redirectEntries.map((r) => [r.code, r.target]));
  for (const red of redirectEntries) {
    let curTarget = red.target;
    const visited = new Set([red.code]);
    for (let hop = 0; hop < 4; hop += 1) {
      if (!curTarget || visited.has(curTarget)) break;
      visited.add(curTarget);
      if (rawRedirectTargetByCode.has(curTarget)) {
        curTarget = rawRedirectTargetByCode.get(curTarget);
      } else {
        break;
      }
    }
    const finalTarget = resolveAliasCanonical(aliasToCanonical, curTarget);
    registerSupplierAliasVariants(aliasToCanonical, red.code, finalTarget);
    if (red.data?.shortSupplierCode) {
      registerSupplierAliasVariants(aliasToCanonical, red.data.shortSupplierCode, finalTarget);
    }
    if (red.data?.legacySupplierCode) {
      registerSupplierAliasVariants(aliasToCanonical, red.data.legacySupplierCode, finalTarget);
    }
    if (red.data?.tourkitCode) {
      registerSupplierAliasVariants(aliasToCanonical, red.data.tourkitCode, finalTarget);
    }
    if (red.data?.ttksId) {
      registerSupplierAliasVariants(aliasToCanonical, red.data.ttksId, finalTarget);
    }
    if (Array.isArray(red.data?.legacyCodes)) {
      for (const lc of red.data.legacyCodes) {
        if (lc) registerSupplierAliasVariants(aliasToCanonical, lc, finalTarget);
      }
    }
    const redFid = cleanOpsDocId(red.data?.facilityId || '', 96);
    if (redFid && !suppliersByFacilityId[redFid] && suppliersByCode[finalTarget]) {
      suppliersByFacilityId[redFid] = suppliersByCode[finalTarget];
    }
  }

  const mappingsByProductCode = mappingsDoc?.data?.mappings && typeof mappingsDoc.data.mappings === 'object'
    ? mappingsDoc.data.mappings
    : (mappingsDoc?.data?.byProductCode && typeof mappingsDoc.data.byProductCode === 'object' ? mappingsDoc.data.byProductCode : {});
  const mappingsByContractFundId = mappingsDoc?.data?.byContractFundId && typeof mappingsDoc.data.byContractFundId === 'object'
    ? mappingsDoc.data.byContractFundId
    : {};

  // RC9.2: Identify all REVENUE_TRD supplier codes (e.g., KOI, Marriott Non Nước) so loadCommit2027OrdersFromIndex
  // always hydrates their order items for accurate sellingAmount/itemNetTotal VND tracking.
  const revenueSupplierCodes = new Set();
  for (const sRow of (Array.isArray(activeSnapshot?.summaryRows) ? activeSnapshot.summaryRows : [])) {
    if (normalizeCommit2027UnitStrict(sRow?.unit || '').unitCode !== 'REVENUE_TRD') continue;
    const cfId = normalizeCommit2027ContractFundId(sRow?.contractFundId || '');
    const prodCode = String(sRow?.productCode || '').trim().toUpperCase();
    const candidates = [
      sRow?.webSupplierCode,
      sRow?.supplierCode,
      sRow?.sheetSupplierCode,
      sRow?.tourkitCode,
      cfId ? mappingsByContractFundId[cfId]?.supplierCode : '',
      prodCode ? mappingsByProductCode[prodCode]?.supplierCode : ''
    ];
    for (const rawC of candidates) {
      const cleanC = cleanOpsDocId(rawC || '', 40).toUpperCase();
      if (!cleanC) continue;
      revenueSupplierCodes.add(cleanC);
      const resolvedC = resolveAliasCanonical(aliasToCanonical, cleanC);
      if (resolvedC) {
        revenueSupplierCodes.add(resolvedC);
        const ck = canonicalSupplierCodeKey(resolvedC);
        if (ck) revenueSupplierCodes.add(ck);
      }
    }
  }

  const targetDataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : (sysConfig?.activeDataEnv || 'pilot'));

  const includePendingCodeOrders = body?.includePendingCodeOrders !== false;

  // Primary engine: ops_order_index/{dataEnv}_manifest + 1 fsBatchGetDocs for all 2026 & 2027 shards (<= 17 subrequests)
  const webIndexAggregation = await loadCommit2027OrdersFromIndex({
    env,
    saToken,
    dataEnv: targetDataEnv,
    targetYear,
    aliasToCanonical,
    suppliersByFacilityId,
    revenueSupplierCodes,
    includePendingCodeOrders,
    fetcher
  });

  // Fallback to ops_order_items ONLY when manifest does not exist (legacy tests without ops_order_index)
  let allOrderItems = [];
  const liveConfirmedItems = [];
  if (!webIndexAggregation.hasManifest) {
    allOrderItems = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, { maxPages: 4, pageSize: 300, maxDocs: 1200 }, fetcher).catch(() => []);
    for (const d of (Array.isArray(allOrderItems) ? allOrderItems : [])) {
      const it = d?.data || {};
      if (it.isDeleted === true || it.itemStatus === 'cancelled') continue;
      if (it.dataEnv && String(it.dataEnv) !== targetDataEnv) continue;
      if (String(it.serviceType || 'hotel').toLowerCase() !== 'hotel') continue;
      const codeRef = String(it.supplierCodeRef || '').trim();
      if (!codeRef) continue; // Unconfirmed CODE NEVER deducts Commit
      const rawSupCode = cleanOpsDocId(it.supplierCode || '', 40).toUpperCase()
        || (it.facilityId && suppliersByFacilityId[cleanOpsDocId(it.facilityId, 96)]?.supplierCode)
        || '';
      const canonicalCode = resolveAliasCanonical(aliasToCanonical, rawSupCode);
      if (!canonicalCode) continue;
      liveConfirmedItems.push({
        ...it,
        supplierCode: canonicalCode,
        supplierCodeRef: codeRef
      });
    }
  }

  // v6.11.98 (Item #14): Build openingStore from ops_commit_opening_2027 for targetDataEnv,
  // indexed by contractFundId, productCode, supplierCode, and canonicalSupplierCodeKey(supplierCode).
  const openingDocsForEnv = [];
  for (const d of (Array.isArray(allOpeningDocs) ? allOpeningDocs : [])) {
    const doc = d?.data || {};
    const docId = String(d?.id || doc.docId || '').trim();
    const docEnv = String(doc.dataEnv || '').trim().toLowerCase();
    if (docEnv) {
      if (docEnv !== targetDataEnv) continue;
    } else if (docId.startsWith('live__') && targetDataEnv !== 'live') {
      continue;
    } else if (docId.startsWith('pilot__') && targetDataEnv !== 'pilot') {
      continue;
    }
    openingDocsForEnv.push({ id: docId, data: doc });
  }

  let openingStore = null;
  if (openingDocsForEnv.length > 0) {
    const byContractFundId = {};
    const byProductCode = {};
    const bySupplierCode = {};
    const byCanonSupplierCodeKey = {};
    const verifiedRows = [];

    // Preserve any snapshot.opening2027 entries as base, then let ops_commit_opening_2027 override
    if (activeSnapshot?.opening2027?.byContractFundId && typeof activeSnapshot.opening2027.byContractFundId === 'object') {
      for (const [k, v] of Object.entries(activeSnapshot.opening2027.byContractFundId)) {
        const cleanK = normalizeCommit2027ContractFundId(k);
        if (cleanK && v && typeof v === 'object') byContractFundId[cleanK] = v;
      }
    }

    for (const entry of openingDocsForEnv) {
      const doc = entry.data;
      const isPending = doc.isPendingClose === true || String(doc.openingStatus || '').trim().toUpperCase() === 'CHO_CHOT';
      const rawVal = doc.effectiveOpeningValue !== undefined && doc.effectiveOpeningValue !== null
        ? Number(doc.effectiveOpeningValue)
        : (doc.openingValue !== undefined && doc.openingValue !== null ? Number(doc.openingValue) : null);
      const isVerified = !isPending && rawVal !== null && Number.isFinite(rawVal);
      const verifiedOpeningValue = isVerified ? Math.round(rawVal * 100) / 100 : null;
      const unitInfo = normalizeCommit2027UnitStrict(doc.unit || doc.unitCode || 'Đêm');
      const rawSupCode = cleanOpsDocId(doc.supplierCode || '', 40).toUpperCase();
      const canonSupCode = rawSupCode ? resolveAliasCanonical(aliasToCanonical, rawSupCode) : '';
      const cfId = normalizeCommit2027ContractFundId(doc.contractFundId || '');
      const prodCode = sanitizeOpsText(doc.productCode || '', 64).toUpperCase();
      const monthlyObj = (doc.monthlyOpening && typeof doc.monthlyOpening === 'object' && !Array.isArray(doc.monthlyOpening))
        ? doc.monthlyOpening
        : ((doc.verifiedMonthlyOpening && typeof doc.verifiedMonthlyOpening === 'object' && !Array.isArray(doc.verifiedMonthlyOpening)) ? doc.verifiedMonthlyOpening : null);

      const rec = {
        docId: entry.id || doc.docId || '',
        contractFundId: cfId,
        productCode: prodCode,
        supplierCode: canonSupCode || rawSupCode,
        rawSupplierCode: rawSupCode,
        verifiedWebSupplierCode: canonSupCode || rawSupCode,
        canonicalWebSupplierCode: canonSupCode || rawSupCode,
        unit: unitInfo.unit,
        unitCode: unitInfo.unitCode,
        openingValue: doc.openingValue !== undefined ? doc.openingValue : verifiedOpeningValue,
        effectiveOpeningValue: verifiedOpeningValue,
        verifiedOpeningValue,
        isVerified,
        isPendingClose: isPending,
        openingStatus: isPending ? 'CHO_CHOT' : (isVerified ? 'VERIFIED' : 'PENDING_VERIFICATION'),
        verifiedMonthlyOpening: monthlyObj,
        monthlyOpening: monthlyObj,
        manualOverride: doc.manualOverride === true,
        manualUpdatedBy: sanitizeOpsText(doc.manualUpdatedBy || '', 120),
        manualUpdatedByName: sanitizeOpsText(doc.manualUpdatedByName || '', 120),
        manualUpdatedAt: sanitizeOpsText(doc.manualUpdatedAt || '', 64),
        note: sanitizeOpsText(doc.note || '', 300),
        snapshotId: doc.manualOverride === true ? 'MANUAL-OPENING-2026' : (doc.snapshotId || COMMIT_2027_SNAPSHOT_ID)
      };

      if (cfId) byContractFundId[cfId] = rec;
      if (prodCode) byProductCode[prodCode] = rec;
      if (canonSupCode) bySupplierCode[canonSupCode] = rec;
      if (rawSupCode) bySupplierCode[rawSupCode] = rec;
      const cKey = canonicalSupplierCodeKey(canonSupCode || rawSupCode);
      if (cKey) byCanonSupplierCodeKey[cKey] = rec;
      if (rawSupCode) {
        const rawKey = canonicalSupplierCodeKey(rawSupCode);
        if (rawKey && !byCanonSupplierCodeKey[rawKey]) byCanonSupplierCodeKey[rawKey] = rec;
      }
      if (isVerified) verifiedRows.push(rec);
    }

    // Cross-index snapshot rows so manual/opening docs saved by productCode or supplierCode also resolve by contractFundId
    for (const sRow of (Array.isArray(activeSnapshot?.summaryRows) ? activeSnapshot.summaryRows : [])) {
      const rowCfId = normalizeCommit2027ContractFundId(sRow?.contractFundId || '');
      const rowProdCode = String(sRow?.productCode || sRow?.contractFundId || '').trim().toUpperCase();
      const rowUnitCode = normalizeCommit2027UnitStrict(sRow?.unit || '').unitCode;
      const mappedSupRaw = (rowCfId && mappingsByContractFundId[rowCfId]?.supplierCode)
        || (rowProdCode && mappingsByProductCode[rowProdCode]?.supplierCode)
        || sRow?.supplierCode
        || sRow?.sheetSupplierCode
        || sRow?.tourkitCode
        || '';
      const rowCanonSup = mappedSupRaw ? resolveAliasCanonical(aliasToCanonical, mappedSupRaw) : '';
      const rowSupKey = rowCanonSup ? canonicalSupplierCodeKey(rowCanonSup) : '';

      const directRec = rowCfId ? byContractFundId[rowCfId] : null;
      if (directRec) {
        if (!directRec.canonicalWebSupplierCode && rowCanonSup) {
          byContractFundId[rowCfId] = {
            ...directRec,
            canonicalWebSupplierCode: rowCanonSup,
            verifiedWebSupplierCode: rowCanonSup,
            supplierCode: rowCanonSup
          };
        }
        continue;
      }
      if (!rowCfId) continue;

      const candidate = (rowProdCode && byProductCode[rowProdCode])
        || (rowCanonSup && bySupplierCode[rowCanonSup])
        || (rowSupKey && byCanonSupplierCodeKey[rowSupKey])
        || null;
      if (candidate && candidate.unitCode === rowUnitCode) {
        byContractFundId[rowCfId] = {
          ...candidate,
          contractFundId: rowCfId,
          canonicalWebSupplierCode: rowCanonSup || candidate.canonicalWebSupplierCode,
          verifiedWebSupplierCode: rowCanonSup || candidate.verifiedWebSupplierCode
        };
      }
    }

    openingStore = {
      status: verifiedRows.length > 0 ? 'VERIFIED' : 'PENDING_VERIFICATION',
      isSnapshotClosed: true,
      byContractFundId,
      byProductCode,
      bySupplierCode,
      byCanonSupplierCodeKey,
      verifiedRows
    };
  }

  // v6.8.13 (#13): accumulate activeDeductionsByEnv[dataEnv] WITHOUT double counting confirmed/counted orders/items
  const coveredAnchors = new Set();
  const releasedAnchors = new Set();
  for (const ord of (Array.isArray(webIndexAggregation?.confirmedOrders) ? webIndexAggregation.confirmedOrders : [])) {
    if (ord?.orderCode) coveredAnchors.add(String(ord.orderCode));
  }
  if (webIndexAggregation?.bySupplierCode instanceof Map) {
    for (const bucket of webIndexAggregation.bySupplierCode.values()) {
      for (const ord of (Array.isArray(bucket?.orders) ? bucket.orders : [])) {
        if (ord?.orderCode) coveredAnchors.add(String(ord.orderCode));
      }
    }
  }
  for (const d of (Array.isArray(allOrderItems) ? allOrderItems : [])) {
    const it = d?.data || {};
    const refs = [String(d?.id || it.itemId || ''), String(it.commitDeduction?.anchorId || '')].filter(Boolean);
    if (!refs.length) continue;
    const released = it.isDeleted === true || it.itemStatus === 'cancelled';
    const counted = !released && Boolean(String(it.supplierCodeRef || '').trim())
      && String(it.serviceType || 'hotel').toLowerCase() === 'hotel'
      && (!it.dataEnv || String(it.dataEnv) === targetDataEnv);
    for (const r of refs) {
      if (released) releasedAnchors.add(r);
      else if (counted) coveredAnchors.add(r);
    }
  }
  const deductionSummary = summarizeCommitDeductionsByEnv(
    allCommitDocs,
    targetDataEnv,
    (anchorId) => coveredAnchors.has(anchorId) || releasedAnchors.has(anchorId)
  );

  const vm = buildCommit2027EngineBoard({
    snapshot: activeSnapshot,
    openingStore,
    autoInitOpening2026: body?.autoInitOpening2026 !== false,
    mappingsByProductCode,
    mappingsByContractFundId,
    suppliersByCode,
    suppliersByFacilityId,
    aliasToCanonical,
    webIndexAggregation,
    legacyConfirmedItems: liveConfirmedItems,
    deductionBySupplier: deductionSummary.bySupplier,
    actor,
    targetYear,
    dataEnv: targetDataEnv,
    env,
    sheetDegraded,
    sheetErrorCode,
    sheetErrorMessage,
    zeroWipeProtected
  });
  vm.commitDeductionEntries = deductionSummary.entries;

  const lookupOpeningRecordForRow = (r) => {
    if (!openingStore || !r || typeof r !== 'object') return null;
    const cfId = normalizeCommit2027ContractFundId(r.contractFundId || '');
    const prodCode = String(r.productCode || '').trim().toUpperCase();
    const canonCode = resolveAliasCanonical(aliasToCanonical, r.supplierCode || '');
    const supKey = canonCode ? canonicalSupplierCodeKey(canonCode) : '';
    const candidate = (cfId && openingStore.byContractFundId?.[cfId])
      || (prodCode && openingStore.byProductCode?.[prodCode])
      || (canonCode && openingStore.bySupplierCode?.[canonCode])
      || (supKey && openingStore.byCanonSupplierCodeKey?.[supKey])
      || null;
    if (!candidate) return null;
    if (r.unitCode && candidate.unitCode && candidate.unitCode !== r.unitCode) return null;
    return candidate;
  };

  // M35.03 + v6.11.98 (#14): Enrich Commit 2027 rows with synced `contentOwner*` & `opening2026*` metadata
  const attachContentOwnerToRow = (r) => {
    if (!r || typeof r !== 'object') return r;
    const rawCode = cleanOpsDocId(r.supplierCode || '', 40).toUpperCase();
    const canonCode = resolveAliasCanonical(aliasToCanonical, rawCode);
    const sup = (canonCode && suppliersByCode[canonCode]) || null;
    const matchedOpening = lookupOpeningRecordForRow(r);
    const opening2026Value = r.openingApplied && r.verifiedOpeningValue !== null && r.verifiedOpeningValue !== undefined
      ? r.verifiedOpeningValue
      : (matchedOpening && matchedOpening.isVerified && matchedOpening.verifiedOpeningValue !== null
        ? matchedOpening.verifiedOpeningValue
        : null);
    const openingMeta = {
      opening2026Value,
      opening2026RawVnd: r.opening2026RawVnd ?? null,
      openingSource: r.openingSource || (matchedOpening?.manualOverride === true ? 'manual_override' : (matchedOpening ? 'persisted_snapshot' : '')),
      openingAutoInitialized: Boolean(r.openingAutoInitialized === true && matchedOpening?.manualOverride !== true),
      openingManualOverride: Boolean(r.opening2026ManualOverride === true || matchedOpening?.manualOverride === true),
      openingManualUpdatedBy: matchedOpening?.manualUpdatedBy || '',
      openingManualUpdatedByName: matchedOpening?.manualUpdatedByName || '',
      openingManualUpdatedAt: matchedOpening?.manualUpdatedAt || '',
      openingNote: matchedOpening?.note || '',
      openingDocId: matchedOpening?.docId || ''
    };
    if (!sup) {
      return {
        ...r,
        ...openingMeta
      };
    }
    const coRaw = sanitizeOpsText(sup.contentOwnerRaw || '', 120);
    const coStatus = String(sup.contentOwnerStatus || (coRaw ? 'pending_verification' : 'unassigned')).trim();
    const coName = sanitizeOpsText(sup.contentOwnerName || '', 120);
    const coLabel = sanitizeOpsText(
      sup.contentOwnerLabel
      || (coStatus === 'unassigned' ? 'Chưa phân công' : (coStatus === 'pending_verification' ? 'Chờ đối chiếu' : (coName || coRaw || 'Chưa phân công'))),
      160
    );
    return {
      ...r,
      ...openingMeta,
      contentOwnerRaw: coRaw,
      contentOwnerStaffId: String(sup.contentOwnerStaffId || '').trim().toUpperCase(),
      contentOwnerName: coName,
      contentOwnerStatus: coStatus,
      contentOwnerStaffStatus: String(sup.contentOwnerStaffStatus || '').trim(),
      contentOwnerLabel: coLabel,
      contentOwnerWarning: sanitizeOpsText(sup.contentOwnerWarning || '', 160)
    };
  };
  if (Array.isArray(vm.rows)) vm.rows = vm.rows.map(attachContentOwnerToRow);
  if (Array.isArray(vm.mappedItems)) vm.mappedItems = vm.mappedItems.map(attachContentOwnerToRow);
  if (Array.isArray(vm.unmappedItems)) vm.unmappedItems = vm.unmappedItems.map(attachContentOwnerToRow);

  return jsonResponse({
    ok: true,
    ...vm,
    canMapProduct: canMapCommit2027Product(actor),
    canApproveMapping: canMapCommit2027Product(actor),
    canEditOpening2026: canManageCommit2027Opening(actor),
    opening2026Count: openingDocsForEnv.length,
    autoInitializedOpeningCount: Array.isArray(vm.rows) ? vm.rows.filter((r) => r.openingAutoInitialized === true).length : 0,
    readThroughStatus,
    lastSyncErrorCode: sheetErrorCode || activeSnapshot?.lastSyncErrorCode || '',
    dataEnv: targetDataEnv
  }, 200, corsHeaders);
}

/**
 * Explicit manual mapping: Mã SP (Commit 2027) -> canonical supplierCode / facilityId (Issue #21).
 * Restricted to Founder / SuperAdmin / Quản lý / Sản phẩm; strictly blocks Read-Only Personas (403).
 */
async function handleMapCommit2027Product(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canMapCommit2027Product(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder, Quản lý hoặc Phòng Sản phẩm mới có quyền ghép mã Commit 2027.' },
      403,
      corsHeaders
    );
  }

  const productCode = sanitizeOpsText(body?.productCode || body?.maSp || '', 64).toUpperCase();
  const rawSupplierCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  if (!productCode) {
    return jsonResponse({ ok: false, error: 'PRODUCT_CODE_REQUIRED', message: 'Thiếu Mã SP cần ghép.' }, 400, corsHeaders);
  }
  if (!rawSupplierCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED', message: 'Vui lòng chọn đúng mã NCC nội bộ để ghép.' }, 400, corsHeaders);
  }

  const supplier = await resolveCanonicalSupplierDoc(env, saToken, rawSupplierCode, fetcher);
  if (!supplier || supplier.isAliasRedirect === true) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_NOT_FOUND', message: 'Không tìm thấy hồ sơ NCC phù hợp.' }, 404, corsHeaders);
  }
  const canonicalCode = supplier.supplierCode;
  const nowIso = new Date().toISOString();

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const mapDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_MAPPINGS_DOC_ID);
    const supDocName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, canonicalCode);
    const snapMap = await tx.batchGet([mapDocName, supDocName]);
    const supSnap = snapMap.get(supDocName);
    if (!supSnap?.exists || !supSnap.data || supSnap.data.isAliasRedirect === true) {
      throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
    }

    const curSup = supSnap.data;
    const prevMapDoc = snapMap.get(mapDocName)?.data || {};
    const prevMappings = prevMapDoc.mappings && typeof prevMapDoc.mappings === 'object' ? prevMapDoc.mappings : {};
    const entry = {
      productCode,
      supplierCode: canonicalCode,
      facilityId: cleanOpsDocId(body?.facilityId || curSup.facilityId || '', 96),
      supplierName: sanitizeOpsText(curSup.name || curSup.supplierName || canonicalCode, 160),
      mappedBy: actor.email || '',
      mappedByName: actor.name || '',
      mappedAt: nowIso
    };
    const nextMappings = {
      ...prevMappings,
      [productCode]: entry
    };

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_MAPPINGS_DOC_ID, {
      ...prevMapDoc,
      docId: COMMIT_2027_MAPPINGS_DOC_ID,
      mappings: nextMappings,
      mappingCount: Object.keys(nextMappings).length,
      updatedBy: actor.email || '',
      updatedAt: nowIso
    });

    // Preserve quy_om and existing explicit 4-group flags intact without fake-assigning
    const curNorm = normalizeSupplierFundGroupsV6820(curSup);
    const nextNorm = normalizeSupplierFundGroupsV6820(
      {
        ...curNorm,
        hasCommitVoucher: true
      },
      { legacyCommitVoucher: true, preserveLegacyPending: true }
    );

    tx.set(OPS_COLLECTIONS.SUPPLIERS, canonicalCode, {
      ...curSup,
      supplierCode: canonicalCode,
      hasCommit: nextNorm.hasCommit,
      hasVoucher: nextNorm.hasVoucher,
      hasTopAccount: nextNorm.hasTopAccount,
      hasQuyOm: nextNorm.hasQuyOm,
      hasCommitVoucher: true,
      legacyCommitVoucherPending: nextNorm.legacyCommitVoucherPending,
      fundGroups: nextNorm.fundGroups,
      updatedBy: actor.email || '',
      updatedAt: nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'map_commit_2027_product',
      entityType: 'commit_2027_mapping',
      entityId: productCode,
      dataEnv: 'shared',
      detail: {
        productCode,
        supplierCode: canonicalCode,
        facilityId: entry.facilityId,
        supplierName: entry.supplierName,
        preservedQuyOm: nextNorm.hasQuyOm
      }
    });

    return { entry, nextFundGroups: nextNorm.fundGroups };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    mapping: saved.entry,
    supplierCode: canonicalCode,
    fundGroups: saved.nextFundGroups
  }, 200, corsHeaders);
}

async function loadActiveSuppliersIndexForCommit2027(env, saToken, fetcher) {
  const allSupplierDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.SUPPLIERS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  );
  const suppliersByCode = {};
  const suppliersByFacilityId = {};
  const aliasToCanonical = new Map();
  const redirectEntries = [];
  for (const d of (Array.isArray(allSupplierDocs) ? allSupplierDocs : [])) {
    const data = d?.data || {};
    const code = cleanOpsDocId(d?.id || data.supplierCode || '', 40).toUpperCase();
    if (!code) continue;
    const redirectTarget = cleanOpsDocId(
      data.supersededByCode || data.mergedInto || data.canonicalCode || '',
      40
    ).toUpperCase();
    if ((data.isAliasRedirect === true || data.active === false) && redirectTarget && redirectTarget !== code) {
      redirectEntries.push({ code, target: redirectTarget, data });
      continue;
    }
    if (data.isAliasRedirect === true || data.active === false) continue;
    const sup = { supplierCode: code, ...data };
    suppliersByCode[code] = sup;
    registerSupplierAliasVariants(aliasToCanonical, code, code);
    if (data.shortSupplierCode) registerSupplierAliasVariants(aliasToCanonical, data.shortSupplierCode, code);
    if (data.legacySupplierCode) registerSupplierAliasVariants(aliasToCanonical, data.legacySupplierCode, code);
    if (data.tourkitCode) registerSupplierAliasVariants(aliasToCanonical, data.tourkitCode, code);
    if (data.ttksId) registerSupplierAliasVariants(aliasToCanonical, data.ttksId, code);
    if (Array.isArray(data.legacyCodes)) {
      for (const lc of data.legacyCodes) {
        if (lc) registerSupplierAliasVariants(aliasToCanonical, lc, code);
      }
    }
    const fid = cleanOpsDocId(data.facilityId || '', 96);
    if (fid && !suppliersByFacilityId[fid]) suppliersByFacilityId[fid] = sup;
  }
  for (const red of redirectEntries) {
    const finalTarget = resolveAliasCanonical(aliasToCanonical, red.target);
    registerSupplierAliasVariants(aliasToCanonical, red.code, finalTarget);
    if (red.data?.shortSupplierCode) registerSupplierAliasVariants(aliasToCanonical, red.data.shortSupplierCode, finalTarget);
    if (red.data?.legacySupplierCode) registerSupplierAliasVariants(aliasToCanonical, red.data.legacySupplierCode, finalTarget);
    if (red.data?.tourkitCode) registerSupplierAliasVariants(aliasToCanonical, red.data.tourkitCode, finalTarget);
    if (red.data?.ttksId) registerSupplierAliasVariants(aliasToCanonical, red.data.ttksId, finalTarget);
  }
  return { suppliersByCode, suppliersByFacilityId, aliasToCanonical };
}

/**
 * [T29-M03] Preview 24-NCC mapping reconciliation (Web canonical code vs Sheet code + contractFundId).
 * Strictly READ_ONLY on Google Sheet; blocks Sales/CTV (403); highlights mismatches & missing codes awaiting approval.
 */
async function handlePreviewCommit2027Mapping(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageSuppliers(actor) && !actor?.isFounderViewer) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder hoặc Phòng Sản phẩm mới có quyền xem bảng đối chiếu 24 NCC Commit 2027.' },
      403,
      corsHeaders
    );
  }

  const [snapshotDoc, mappingsDoc, supIdx] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_SNAPSHOT_DOC_ID, fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_MAPPINGS_DOC_ID, fetcher).catch(() => null),
    loadActiveSuppliersIndexForCommit2027(env, saToken, fetcher)
  ]);

  let activeSnapshot = snapshotDoc?.data || null;
  let sheetDegraded = false;
  let zeroWipeProtected = false;
  let sheetErrorCode = '';

  if (body?.forceRefresh === true) {
    const refreshed = await refreshCommit2027SnapshotFromSheets({
      env,
      saToken,
      existingSnapshot: activeSnapshot,
      forceRefresh: true,
      fetcher
    });
    if (refreshed?.snapshot) activeSnapshot = refreshed.snapshot;
    if (!refreshed?.ok) {
      sheetDegraded = true;
      zeroWipeProtected = Boolean(refreshed?.zeroWipeProtected);
      sheetErrorCode = refreshed?.errorCode || 'SHEETS_READ_FAILED';
    }
  }

  const mappingsByProductCode = mappingsDoc?.data?.mappings && typeof mappingsDoc.data.mappings === 'object'
    ? mappingsDoc.data.mappings
    : {};
  const mappingsByContractFundId = mappingsDoc?.data?.byContractFundId && typeof mappingsDoc.data.byContractFundId === 'object'
    ? mappingsDoc.data.byContractFundId
    : {};

  const summaryRows = Array.isArray(body?.summaryRows)
    ? body.summaryRows
    : (Array.isArray(activeSnapshot?.summaryRows) ? activeSnapshot.summaryRows : []);

  const preview = buildCommit2027MappingPreview({
    summaryRows,
    suppliersByCode: supIdx.suppliersByCode,
    suppliersByFacilityId: supIdx.suppliersByFacilityId,
    aliasToCanonical: supIdx.aliasToCanonical,
    mappingsByProductCode,
    mappingsByContractFundId
  });

  const sheetId = String(env?.OPS_COMMIT_2027_SHEET_ID || activeSnapshot?.sourceSheetId || COMMIT_2027_SHEET_ID);
  return jsonResponse({
    ok: true,
    preview,
    tabsMeta: COMMIT_2027_TAB_META,
    sheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit`,
    accessLevel: 'READ_ONLY',
    sheetWritebackAllowed: false,
    canApproveMapping: canMapCommit2027Product(actor),
    sheetDegraded,
    zeroWipeProtected,
    lastSyncErrorCode: sheetErrorCode
  }, 200, corsHeaders);
}

/**
 * [T29-M03] One-way Sheet -> Web sync for THEO DÕI COMMIT 2027 (3 tabs A1:P250, spreadsheets.readonly ONLY).
 * - Deduplicates idempotently by `contractFundId` (running 2x creates 0 duplicates).
 * - Supports multiple profiles (Commit / Voucher / Top ACC) per NCC without creating a 2nd supplier code.
 * - Preserves Web sold figures completely untouched; ZERO writeback to Sheet; Zero-Wipe on Sheet error.
 */
async function handleSyncCommit2027FromSheet(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canMapCommit2027Product(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder hoặc Phòng Sản phẩm mới có quyền đồng bộ 1 chiều từ Sheet Commit 2027.' },
      403,
      corsHeaders
    );
  }

  const [snapshotDoc, mappingsDoc, contractsDoc, supIdx] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_SNAPSHOT_DOC_ID, fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_MAPPINGS_DOC_ID, fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_CONTRACTS_DOC_ID, fetcher).catch(() => null),
    loadActiveSuppliersIndexForCommit2027(env, saToken, fetcher)
  ]);

  const existingSnapshot = snapshotDoc?.data || null;
  const existingContracts = contractsDoc?.data?.contracts && typeof contractsDoc.data.contracts === 'object'
    ? contractsDoc.data.contracts
    : {};

  const refreshed = await refreshCommit2027SnapshotFromSheets({
    env,
    saToken,
    existingSnapshot,
    forceRefresh: true,
    fetcher
  });

  if (!refreshed?.ok) {
    return jsonResponse({
      ok: false,
      degraded: true,
      zeroWipeProtected: Boolean(refreshed?.zeroWipeProtected || Object.keys(existingContracts).length > 0),
      error: refreshed?.errorCode || 'SHEETS_READ_FAILED',
      message: refreshed?.errorMessage || 'Không thể đọc Google Sheet THEO DÕI COMMIT 2027; giữ nguyên dữ liệu cũ (Zero-Wipe).',
      accessLevel: 'READ_ONLY',
      sheetWritebackAllowed: false,
      totalContracts: Object.keys(existingContracts).length
    }, 200, corsHeaders);
  }

  const parsedSnapshot = refreshed.snapshot;
  const mappingsByProductCode = mappingsDoc?.data?.mappings && typeof mappingsDoc.data.mappings === 'object'
    ? mappingsDoc.data.mappings
    : {};
  const mappingsByContractFundId = mappingsDoc?.data?.byContractFundId && typeof mappingsDoc.data.byContractFundId === 'object'
    ? mappingsDoc.data.byContractFundId
    : {};

  const nowIso = new Date().toISOString();
  const merged = mergeCommit2027ContractsFromSheet(existingContracts, parsedSnapshot.summaryRows || [], {
    approvedMappingsByContractFundId: mappingsByContractFundId,
    nowIso
  });

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_CONTRACTS_DOC_ID, {
      docId: COMMIT_2027_CONTRACTS_DOC_ID,
      sourceSheetId: parsedSnapshot.sourceSheetId || COMMIT_2027_SHEET_ID,
      accessLevel: 'READ_ONLY',
      sheetWritebackAllowed: false,
      contracts: merged.contracts,
      totalContracts: merged.totalContracts,
      skippedInvalidCount: merged.skippedInvalidRows.length,
      lastSyncedBy: actor.email || '',
      lastSyncedAt: nowIso,
      updatedAt: nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'sync_commit_2027_from_sheet',
      entityType: 'commit_2027_sync',
      entityId: COMMIT_2027_CONTRACTS_DOC_ID,
      dataEnv: 'shared',
      detail: {
        tabsRead: parsedSnapshot.tabsRead || null,
        totalContracts: merged.totalContracts,
        createdCount: merged.createdCount,
        updatedCount: merged.updatedCount,
        unchangedCount: merged.unchangedCount,
        skippedInvalidCount: merged.skippedInvalidRows.length,
        accessLevel: 'READ_ONLY',
        sheetWritebackAllowed: false
      }
    });
  }, { fetcher });

  const preview = buildCommit2027MappingPreview({
    summaryRows: parsedSnapshot.summaryRows || [],
    suppliersByCode: supIdx.suppliersByCode,
    suppliersByFacilityId: supIdx.suppliersByFacilityId,
    aliasToCanonical: supIdx.aliasToCanonical,
    mappingsByProductCode,
    mappingsByContractFundId
  });

  return jsonResponse({
    ok: true,
    accessLevel: 'READ_ONLY',
    sheetWritebackAllowed: false,
    webProductionUntouched: true,
    zeroWipeProtected: false,
    syncedAt: parsedSnapshot.syncedAt || nowIso,
    sheetUrl: COMMIT_2027_SHEET_URL,
    tabsRead: parsedSnapshot.tabsRead || null,
    contractIdAudit: parsedSnapshot.contractIdAudit || null,
    syncResult: {
      totalContracts: merged.totalContracts,
      createdCount: merged.createdCount,
      updatedCount: merged.updatedCount,
      unchangedCount: merged.unchangedCount,
      skippedInvalidRows: merged.skippedInvalidRows
    },
    contracts: merged.contracts,
    preview
  }, 200, corsHeaders);
}

/**
 * [T29-M03] Approve 24-NCC mapping batch (strictly Founder & Phòng Sản phẩm ONLY; Sales/Manager/Accountants -> 403).
 * Persists canonical Web supplier mapping by `contractFundId` (and legacy `productCode` for traceability),
 * never writes back to Google Sheet, never creates a second supplier code.
 */
async function handleApproveCommit2027Mapping(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canMapCommit2027Product(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder hoặc Phòng Sản phẩm mới có quyền duyệt mapping Commit 2027.' },
      403,
      corsHeaders
    );
  }

  const rawList = Array.isArray(body?.approvals)
    ? body.approvals
    : ((body?.supplierCode && (body?.contractFundId || body?.productCode)) ? [body] : []);

  if (rawList.length === 0) {
    return jsonResponse(
      { ok: false, error: 'APPROVALS_REQUIRED', message: 'Vui lòng chọn ít nhất 1 dòng đối chiếu cần duyệt.' },
      400,
      corsHeaders
    );
  }

  const normalizedEntries = [];
  for (const rawItem of rawList) {
    const rawSupCode = cleanOpsDocId(rawItem?.supplierCode || '', 40).toUpperCase();
    const productCode = sanitizeOpsText(rawItem?.productCode || rawItem?.legacyProductCode || '', 64).toUpperCase();
    const rawCfId = sanitizeOpsText(rawItem?.contractFundId || '', 96);
    if (!rawSupCode) {
      return jsonResponse(
        { ok: false, error: 'SUPPLIER_CODE_REQUIRED', message: 'Thiếu Mã NCC Web chính thức trong danh sách duyệt.' },
        400,
        corsHeaders
      );
    }
    if (!rawCfId && !productCode) {
      return jsonResponse(
        { ok: false, error: 'CONTRACT_OR_PRODUCT_REQUIRED', message: 'Mỗi dòng duyệt phải có ID hợp đồng/quỹ hoặc Mã SP.' },
        400,
        corsHeaders
      );
    }
    let contractFundId = '';
    if (rawCfId) {
      const cfCheck = validateCommit2027ContractFundId(rawCfId, { supplierCode: rawSupCode });
      if (!cfCheck.ok) {
        return jsonResponse(
          { ok: false, error: cfCheck.code, message: cfCheck.warning, contractFundId: rawCfId },
          400,
          corsHeaders
        );
      }
      contractFundId = cfCheck.contractFundId;
    }

    const supplier = await resolveCanonicalSupplierDoc(env, saToken, rawSupCode, fetcher);
    if (!supplier || supplier.isAliasRedirect === true) {
      return jsonResponse(
        { ok: false, error: 'SUPPLIER_NOT_FOUND', message: `Không tìm thấy Mã NCC Web hợp lệ: ${rawSupCode}` },
        404,
        corsHeaders
      );
    }
    normalizedEntries.push({
      contractFundId,
      productCode,
      canonicalCode: supplier.supplierCode,
      facilityId: cleanOpsDocId(rawItem?.facilityId || supplier.facilityId || '', 96),
      supplierName: sanitizeOpsText(supplier.name || supplier.supplierName || supplier.supplierCode, 160),
      note: sanitizeOpsText(rawItem?.note || '', 240)
    });
  }

  const nowIso = new Date().toISOString();
  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const mapDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_MAPPINGS_DOC_ID);
    const contractsDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_CONTRACTS_DOC_ID);
    const uniqueSupCodes = Array.from(new Set(normalizedEntries.map((e) => e.canonicalCode)));
    const supDocNames = uniqueSupCodes.map((c) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, c));
    const snapMap = await tx.batchGet([mapDocName, contractsDocName, ...supDocNames]);

    const prevMapDoc = snapMap.get(mapDocName)?.data || {};
    const nextMappings = { ...(prevMapDoc.mappings && typeof prevMapDoc.mappings === 'object' ? prevMapDoc.mappings : {}) };
    const nextByCfId = { ...(prevMapDoc.byContractFundId && typeof prevMapDoc.byContractFundId === 'object' ? prevMapDoc.byContractFundId : {}) };
    const prevContractsDoc = snapMap.get(contractsDocName)?.data || null;
    const nextContracts = prevContractsDoc?.contracts && typeof prevContractsDoc.contracts === 'object'
      ? { ...prevContractsDoc.contracts }
      : null;

    const applied = [];
    for (const item of normalizedEntries) {
      const supSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, item.canonicalCode));
      if (!supSnap?.exists || !supSnap.data || supSnap.data.isAliasRedirect === true) {
        throw Object.assign(new Error(`Không tìm thấy NCC ${item.canonicalCode}`), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
      }
      const entry = {
        contractFundId: item.contractFundId,
        productCode: item.productCode,
        supplierCode: item.canonicalCode,
        facilityId: item.facilityId || cleanOpsDocId(supSnap.data.facilityId || '', 96),
        supplierName: item.supplierName,
        approvedBy: actor.email || '',
        approvedByName: actor.name || '',
        approvedAt: nowIso,
        note: item.note
      };
      if (item.contractFundId) {
        nextByCfId[item.contractFundId] = entry;
        if (nextContracts && nextContracts[item.contractFundId]) {
          nextContracts[item.contractFundId] = {
            ...nextContracts[item.contractFundId],
            canonicalSupplierCode: item.canonicalCode,
            approvedBy: actor.email || '',
            approvedAt: nowIso,
            updatedAt: nowIso
          };
        }
      }
      if (item.productCode) {
        nextMappings[item.productCode] = entry;
      }
      applied.push(entry);
    }

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_MAPPINGS_DOC_ID, {
      ...prevMapDoc,
      docId: COMMIT_2027_MAPPINGS_DOC_ID,
      mappings: nextMappings,
      byContractFundId: nextByCfId,
      mappingCount: Object.keys(nextMappings).length,
      contractMappingCount: Object.keys(nextByCfId).length,
      approvedBy: actor.email || '',
      approvedByName: actor.name || '',
      approvedAt: nowIso,
      updatedBy: actor.email || '',
      updatedAt: nowIso
    });

    if (prevContractsDoc && nextContracts) {
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, COMMIT_2027_CONTRACTS_DOC_ID, {
        ...prevContractsDoc,
        contracts: nextContracts,
        updatedAt: nowIso
      });
    }

    for (const supCode of uniqueSupCodes) {
      const curSup = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, supCode))?.data;
      if (!curSup) continue;
      const curNorm = normalizeSupplierFundGroupsV6820(curSup);
      const nextNorm = normalizeSupplierFundGroupsV6820(
        { ...curNorm, hasCommitVoucher: true },
        { legacyCommitVoucher: true, preserveLegacyPending: true }
      );
      tx.set(OPS_COLLECTIONS.SUPPLIERS, supCode, {
        ...curSup,
        supplierCode: supCode,
        hasCommit: nextNorm.hasCommit,
        hasVoucher: nextNorm.hasVoucher,
        hasTopAccount: nextNorm.hasTopAccount,
        hasQuyOm: nextNorm.hasQuyOm,
        hasCommitVoucher: true,
        legacyCommitVoucherPending: nextNorm.legacyCommitVoucherPending,
        fundGroups: nextNorm.fundGroups,
        updatedBy: actor.email || '',
        updatedAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'approve_commit_2027_mapping',
      entityType: 'commit_2027_mapping',
      entityId: COMMIT_2027_MAPPINGS_DOC_ID,
      dataEnv: 'shared',
      detail: {
        approvedCount: applied.length,
        supplierCodes: uniqueSupCodes,
        contractFundIds: applied.map((a) => a.contractFundId).filter(Boolean),
        sheetWritebackAllowed: false
      }
    });

    return { applied, contractMappingCount: Object.keys(nextByCfId).length, mappingCount: Object.keys(nextMappings).length };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    approvedCount: saved.applied.length,
    approvals: saved.applied,
    mappingCount: saved.mappingCount,
    contractMappingCount: saved.contractMappingCount,
    sheetWritebackAllowed: false
  }, 200, corsHeaders);
}

function extractCatalogHotelsFromVaultDoc(docData) {
  if (!docData || typeof docData !== 'object') return [];
  if (typeof docData.itemsJson === 'string' && docData.itemsJson.trim()) {
    try {
      const parsed = JSON.parse(docData.itemsJson);
      if (Array.isArray(parsed)) return parsed;
      if (Array.isArray(parsed?.hotels)) return parsed.hotels;
      if (Array.isArray(parsed?.items)) return parsed.items;
    } catch {
      return [];
    }
  }
  if (Array.isArray(docData.items)) return docData.items;
  if (Array.isArray(docData.hotels)) return docData.hotels;
  return [];
}

function findPartialCatalogCandidates(supNorm, catalogList) {
  if (!supNorm || supNorm.length < 4) return [];
  const supTokens = supNorm.split(' ').filter((t) => t.length >= 3);
  const scored = [];
  for (const h of catalogList) {
    if (!h.normName || h.normName === supNorm) continue;
    const isSub = (h.normName.includes(supNorm) || supNorm.includes(h.normName))
      && Math.min(h.normName.length, supNorm.length) >= 4;
    let sharedTokens = 0;
    if (!isSub && supTokens.length >= 2) {
      const hTokSet = new Set(h.normName.split(' ').filter((t) => t.length >= 3));
      for (const tok of supTokens) {
        if (hTokSet.has(tok)) sharedTokens += 1;
      }
    }
    const overlapRatio = supTokens.length > 0 ? sharedTokens / supTokens.length : 0;
    if (isSub || (sharedTokens >= 2 && overlapRatio >= 0.6)) {
      scored.push({
        catalogHotelId: h.hotelId,
        catalogHotelName: h.hotelName,
        score: isSub ? 100 + Math.min(h.normName.length, supNorm.length) : sharedTokens * 25
      });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.catalogHotelName.localeCompare(b.catalogHotelName, 'vi'));
  return scored.slice(0, 5).map(({ catalogHotelId, catalogHotelName }) => ({ catalogHotelId, catalogHotelName }));
}

async function handleAutoLinkCatalogHotels(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Phòng Sản phẩm, Quản lý hoặc Quản trị mới có quyền ghép danh mục bảng giá.' },
      403,
      corsHeaders
    );
  }

  const dryRun = body?.dryRun !== false;
  const chunkSize = Math.min(50, Math.max(1, Math.floor(Number(body?.chunkSize) || 50)));
  const sysCfg = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
  const targetEnv = body?.dataEnv === 'live' ? 'live' : (body?.dataEnv === 'pilot' ? 'pilot' : sysCfg.activeDataEnv);

  let rawCatalogHotels = Array.isArray(body?.catalogHotels) ? body.catalogHotels : null;
  if (!rawCatalogHotels) {
    const vaultKey = String(body?.vaultKey || env?.CTV_VAULT_KEY || '').trim();
    if (!vaultKey) {
      return jsonResponse(
        { ok: false, error: 'VAULT_NOT_CONFIGURED', message: 'Thiếu catalogHotels đầu vào và chưa cấu hình CTV_VAULT_KEY.' },
        400,
        corsHeaders
      );
    }
    const vaultDoc = await fsGetDoc(
      env,
      saToken,
      `portal_vault/${encodeURIComponent(vaultKey)}/meta`,
      'index',
      fetcher
    ).catch(() => null);
    rawCatalogHotels = extractCatalogHotelsFromVaultDoc(vaultDoc?.data);
  }

  const catalogById = new Map();
  const catalogByNormName = new Map();
  const catalogList = [];
  for (const h of (Array.isArray(rawCatalogHotels) ? rawCatalogHotels : [])) {
    if (!h || typeof h !== 'object') continue;
    const hotelId = cleanOpsDocId(h.id || h.hotelId || h.facilityId || h.publicId || '', 96);
    const hotelName = sanitizeOpsText(h.hotelName || h.name || h.title || '', 160);
    const normName = normalizeCatalogMatchName(hotelName);
    if (!hotelId || !normName) continue;
    if (catalogById.has(hotelId)) continue;
    const entry = { hotelId, hotelName, normName };
    catalogById.set(hotelId, entry);
    catalogList.push(entry);
    if (!catalogByNormName.has(normName)) catalogByNormName.set(normName, []);
    catalogByNormName.get(normName).push(entry);
  }

  const allSupplierDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.SUPPLIERS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  );
  const activeSuppliers = (Array.isArray(allSupplierDocs) ? allSupplierDocs : [])
    .map((d) => ({
      supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
      ...(d?.data || {})
    }))
    .filter((s) => s.supplierCode && s.isAliasRedirect !== true && s.active !== false);

  const usedCatalogIds = new Set();
  const alreadyLinked = [];
  const pendingCandidates = [];

  // Tier 1: Keep already-linked suppliers with valid catalogHotelId
  for (const s of activeSuppliers) {
    const existingCatId = cleanOpsDocId(s.catalogHotelId || '', 96);
    if (existingCatId && catalogById.has(existingCatId)) {
      alreadyLinked.push({
        supplierCode: s.supplierCode,
        supplierName: sanitizeOpsText(s.name || '', 160),
        catalogHotelId: existingCatId,
        catalogHotelName: sanitizeOpsText(s.catalogHotelName || catalogById.get(existingCatId)?.hotelName || '', 160)
      });
      usedCatalogIds.add(existingCatId);
    } else {
      pendingCandidates.push(s);
    }
  }

  // Count how many unlinked suppliers share each normalized name to enforce strict 1-1 uniqueness
  const pendingSupCountByNorm = new Map();
  for (const s of pendingCandidates) {
    const supNorm = normalizeCatalogMatchName(s.name || s.supplierName || '');
    if (!supNorm) continue;
    pendingSupCountByNorm.set(supNorm, (pendingSupCountByNorm.get(supNorm) || 0) + 1);
  }

  const matched = [];
  const ambiguousReview = [];
  let unlinkedCount = 0;

  // Tier 2 (strict 1-1 exact normalized match) & Tier 3 (ambiguous/partial -> fail-closed review)
  for (const s of pendingCandidates) {
    const supName = sanitizeOpsText(s.name || s.supplierName || '', 160);
    const supNorm = normalizeCatalogMatchName(supName);
    if (!supNorm) {
      unlinkedCount += 1;
      continue;
    }

    const exactMatches = catalogByNormName.get(supNorm) || [];
    const peerSupCount = pendingSupCountByNorm.get(supNorm) || 0;

    if (exactMatches.length === 1 && peerSupCount === 1 && !usedCatalogIds.has(exactMatches[0].hotelId)) {
      const hit = exactMatches[0];
      usedCatalogIds.add(hit.hotelId);
      matched.push({
        supplierCode: s.supplierCode,
        supplierName: supName,
        catalogHotelId: hit.hotelId,
        catalogHotelName: hit.hotelName,
        normalizedKey: supNorm
      });
      continue;
    }

    if (exactMatches.length >= 2) {
      ambiguousReview.push({
        supplierCode: s.supplierCode,
        supplierName: supName,
        normalizedKey: supNorm,
        reason: 'MULTIPLE_CATALOG_CANDIDATES',
        candidates: exactMatches.slice(0, 5).map((h) => ({
          catalogHotelId: h.hotelId,
          catalogHotelName: h.hotelName
        }))
      });
      continue;
    }

    if (exactMatches.length === 1 && (peerSupCount > 1 || usedCatalogIds.has(exactMatches[0].hotelId))) {
      ambiguousReview.push({
        supplierCode: s.supplierCode,
        supplierName: supName,
        normalizedKey: supNorm,
        reason: peerSupCount > 1 ? 'DUPLICATE_SUPPLIER_NAME' : 'CATALOG_HOTEL_ALREADY_LINKED',
        candidates: [{
          catalogHotelId: exactMatches[0].hotelId,
          catalogHotelName: exactMatches[0].hotelName
        }]
      });
      continue;
    }

    const partialCandidates = findPartialCatalogCandidates(supNorm, catalogList);
    if (partialCandidates.length > 0) {
      ambiguousReview.push({
        supplierCode: s.supplierCode,
        supplierName: supName,
        normalizedKey: supNorm,
        reason: 'PARTIAL_SIMILARITY_ONLY',
        candidates: partialCandidates
      });
      continue;
    }

    unlinkedCount += 1;
  }

  let appliedCount = 0;
  let chunksWritten = 0;
  if (!dryRun && matched.length > 0) {
    const nowIso = new Date().toISOString();
    const maxPerCall = 300;
    const toApply = matched.slice(0, maxPerCall);
    for (let i = 0; i < toApply.length; i += chunkSize) {
      const slice = toApply.slice(i, i + chunkSize);
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const item of slice) {
          tx.set(
            OPS_COLLECTIONS.SUPPLIERS,
            item.supplierCode,
            {
              catalogHotelId: item.catalogHotelId,
              catalogHotelName: item.catalogHotelName,
              catalogLinkedAt: nowIso,
              catalogLinkedBy: actor.email,
              updatedAt: nowIso
            },
            { updateMask: ['catalogHotelId', 'catalogHotelName', 'catalogLinkedAt', 'catalogLinkedBy', 'updatedAt'] }
          );
        }
        appendOpsAuditInTx(tx, {
          actor,
          action: 'auto_link_catalog_hotels',
          entityType: 'supplier_batch',
          entityId: `catalog_link_chunk_${chunksWritten + 1}`,
          dataEnv: targetEnv,
          detail: {
            chunkSize: slice.length,
            supplierCodes: slice.map((x) => x.supplierCode).slice(0, 20)
          }
        });
      }, { fetcher });
      appliedCount += slice.length;
      chunksWritten += 1;
    }
  }

  return jsonResponse({
    ok: true,
    dryRun,
    chunkSize,
    dataEnv: targetEnv,
    totalSuppliers: activeSuppliers.length,
    alreadyLinkedCount: alreadyLinked.length,
    matchedCount: matched.length,
    appliedCount,
    chunksWritten,
    matched,
    ambiguousCount: ambiguousReview.length,
    ambiguousReview,
    unlinkedCount
  }, 200, corsHeaders);
}

function buildCatalogSyncDiffHash(hotel = {}) {
  const payload = JSON.stringify({
    f: cleanOpsDocId(hotel.facilityId || '', 96),
    n: sanitizeOpsText(hotel.hotelName || '', 160),
    r: sanitizeOpsText(hotel.region || '', 80),
    rm: normalizeRoomTypeNames(hotel.roomTypeNames || [])
  });
  let h = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `h${(h >>> 0).toString(16).padStart(8, '0')}_${payload.length}`;
}

/**
 * #5.2 PILOT-ONLY Sync: Danh mục Cổng CTV -> Hồ sơ NCC KLV.
 * - HARD BLOCKS when activeDataEnv === 'live' (or requested dataEnv === 'live') without explicit live approval flag.
 * - Priority match by facilityId / catalogHotelId; diff-hash avoids unnecessary Firestore writes.
 * - Preserves 100% existing supplierCode (including legacy NCC-...), manually edited email/CC, fundGroups & notes.
 * - Suspicious name collisions / missing facilityId go to `Cần ghép cơ sở` (ambiguous_sync_queue), NEVER duplicated.
 * - Returns full Reconciliation Report (totalCatalogHotels, matchedCount, createdCount, unmatchedCount,
 *   ambiguousNeedReviewCount, verifiedBookingToCcEligibleCount, rows[]).
 */
async function handleSyncCatalogToSuppliersPilot(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Phòng Sản phẩm, Quản lý hoặc Quản trị mới có quyền chạy đồng bộ thử NCC.' },
      403,
      corsHeaders
    );
  }

  const sysCfg = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
  const requestedEnv = String(body?.dataEnv || sysCfg?.activeDataEnv || 'pilot').trim().toLowerCase();
  const isLiveBlocked = (sysCfg?.activeDataEnv === 'live' || requestedEnv === 'live') && sysCfg?.supplierSyncLiveApproved !== true;
  if (isLiveBlocked) {
    return jsonResponse(
      {
        ok: false,
        error: 'PILOT_ONLY_SYNC_BLOCKED',
        dataEnv: 'live',
        message: 'Đồng bộ Danh mục Cổng CTV -> Hồ sơ NCC hiện khóa cứng chỉ chạy thử trên Pilot. Cần duyệt báo cáo đối chiếu trước khi bật Live.'
      },
      403,
      corsHeaders
    );
  }

  const dryRun = body?.dryRun !== false;
  let rawCatalogHotels = Array.isArray(body?.catalogHotels) ? body.catalogHotels : null;
  if (!rawCatalogHotels) {
    const vaultKey = String(body?.vaultKey || env?.CTV_VAULT_KEY || '').trim();
    if (!vaultKey) {
      return jsonResponse(
        { ok: false, error: 'CATALOG_HOTELS_REQUIRED', message: 'Thiếu danh sách khách sạn Danh mục Cổng CTV (catalogHotels) để đồng bộ thử Pilot.' },
        400,
        corsHeaders
      );
    }
    const vaultDoc = await fsGetDoc(
      env,
      saToken,
      `portal_vault/${encodeURIComponent(vaultKey)}/meta`,
      'index',
      fetcher
    ).catch(() => null);
    rawCatalogHotels = extractCatalogHotelsFromVaultDoc(vaultDoc?.data);
  }

  const [allSupplierDocs, allFacilityDocs, queueDoc] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.FACILITIES, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => []),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, fetcher).catch(() => null)
  ]);

  const activeSuppliers = (Array.isArray(allSupplierDocs) ? allSupplierDocs : [])
    .map((d) => ({
      supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
      ...(d?.data || {})
    }))
    .filter((s) => s.supplierCode && s.isAliasRedirect !== true && s.active !== false);

  const supByCode = new Map();
  const supByFacilityId = new Map();
  const supByCatalogId = new Map();
  const hotelSupsByNormName = new Map();
  for (const s of activeSuppliers) {
    supByCode.set(s.supplierCode, s);
    const fid = cleanOpsDocId(s.facilityId || '', 96);
    const cid = cleanOpsDocId(s.catalogHotelId || '', 96);
    if (fid && !supByFacilityId.has(fid)) supByFacilityId.set(fid, s);
    if (cid && !supByCatalogId.has(cid)) supByCatalogId.set(cid, s);
    if (normalizeServiceType(s.serviceType, 'hotel') === 'hotel') {
      const nn = normalizeCatalogMatchName(s.name || s.supplierName || '');
      if (nn) {
        if (!hotelSupsByNormName.has(nn)) hotelSupsByNormName.set(nn, []);
        hotelSupsByNormName.get(nn).push(s);
      }
    }
  }

  for (const fd of (Array.isArray(allFacilityDocs) ? allFacilityDocs : [])) {
    const fid = cleanOpsDocId(fd?.id || fd?.data?.facilityId || '', 96);
    const ownerCode = cleanOpsDocId(fd?.data?.supplierCode || '', 40).toUpperCase();
    if (fid && ownerCode && supByCode.has(ownerCode) && !supByFacilityId.has(fid)) {
      supByFacilityId.set(fid, supByCode.get(ownerCode));
    }
  }

  // Optional verified email rows from file Nguồn hàng (`email_ncc`)
  const verifiedEmailByCode = new Map();
  for (const er of (Array.isArray(body?.emailSourceRows) ? body.emailSourceRows : [])) {
    if (!er || typeof er !== 'object') continue;
    const code = cleanOpsDocId(er.supplierCode || er.code || '', 40).toUpperCase();
    const sanitizedEr = sanitizeSupplierBookingToAndCc(er.bookingEmail || er.to || '', er.bookingCcEmails ?? er.cc ?? '');
    const to = sanitizedEr.to;
    if (!code || !to) continue;
    const rawErStatus = sanitizeOpsText(er.emailVerifiedStatus || er.status || '', 80);
    const isVer = rawErStatus
      ? isAutoFillEligibleSupplierEmailStatus(rawErStatus)
      : er.emailVerified === true;
    if (!isVer) continue;
    verifiedEmailByCode.set(code, {
      bookingEmail: to,
      bookingCcEmails: sanitizedEr.ccList,
      emailVerifiedStatus: canonicalizeSupplierEmailStatus(rawErStatus || 'Đã xác minh', to)
    });
  }

  const seenCatalogIds = new Set();
  const matchedSupCodes = new Set();
  const toUpdateMetadata = [];
  const toCreateNew = [];
  const ambiguousQueueAdds = [];
  const reportRows = [];
  let unchangedSkippedCount = 0;
  let matchedCount = 0;
  let createdCount = 0;
  let ambiguousNeedReviewCount = 0;
  const nowIso = new Date().toISOString();

  const normalizedCatalog = (Array.isArray(rawCatalogHotels) ? rawCatalogHotels : []).filter((h) => h && typeof h === 'object');

  for (let idx = 0; idx < normalizedCatalog.length; idx++) {
    const h = normalizedCatalog[idx];
    const facilityId = cleanOpsDocId(h.facilityId || h.id || h.hotelId || h.publicId || '', 96);
    const hotelName = sanitizeOpsText(h.hotelName || h.name || h.title || '', 160);
    const region = sanitizeOpsText(h.region || h.location || h.province || h.area || '', 80);
    const roomTypeNames = normalizeRoomTypeNames(h.roomTypeNames || h.roomTypes || []);
    const normName = normalizeCatalogMatchName(hotelName);

    if (!facilityId) {
      ambiguousNeedReviewCount += 1;
      const entryId = buildAmbiguousEntryId({ facilityId: '', name: hotelName || `catalog_${idx + 1}` }, idx);
      ambiguousQueueAdds.push({
        entryId,
        facilityId: '',
        facilityName: hotelName || `Cơ sở #${idx + 1}`,
        region,
        serviceType: 'hotel',
        reason: 'MISSING_FACILITY_ID',
        candidateIds: [],
        source: 'sync_catalog_to_suppliers_pilot',
        status: 'pending',
        createdAt: nowIso
      });
      reportRows.push({
        facilityId: '',
        hotelName: hotelName || `Cơ sở #${idx + 1}`,
        region,
        supplierCode: '',
        status: 'ambiguous_need_review',
        diffAction: 'need_review',
        bookingEmail: '',
        bookingCcEmails: [],
        verifiedToCcEligible: false,
        reason: 'MISSING_FACILITY_ID',
        candidateSupplierCodes: []
      });
      continue;
    }

    if (seenCatalogIds.has(facilityId)) continue;
    seenCatalogIds.add(facilityId);

    const diffHash = buildCatalogSyncDiffHash({ facilityId, hotelName, region, roomTypeNames });
    const existing = supByFacilityId.get(facilityId) || supByCatalogId.get(facilityId) || null;

    if (existing) {
      matchedCount += 1;
      matchedSupCodes.add(existing.supplierCode);
      const srcMail = verifiedEmailByCode.get(existing.supplierCode) || null;
      const existingSanitized = sanitizeSupplierBookingToAndCc(
        existing.bookingEmail || '',
        existing.bookingCcEmails ?? existing.bookingCc ?? ''
      );
      const existingRawStatus = sanitizeOpsText(existing.emailVerifiedStatus || existing.emailStatus || '', 80);
      const existingEligible = Boolean(
        existingSanitized.to
        && (existingRawStatus
          ? isAutoFillEligibleSupplierEmailStatus(existingRawStatus)
          : existing.emailVerified === true)
      );
      const effEmail = existingSanitized.to || srcMail?.bookingEmail || '';
      const effCc = existingSanitized.ccList.length > 0
        ? existingSanitized.ccList
        : (srcMail?.bookingCcEmails || []);
      const effVerified = Boolean(existingEligible || srcMail);

      const unchanged = (
        existing.catalogSyncHash === diffHash
        && existing.facilityId === facilityId
        && existing.catalogHotelId === facilityId
        && existing.facilityLinkStatus === 'linked'
      );
      if (unchanged) {
        unchangedSkippedCount += 1;
      } else {
        toUpdateMetadata.push({
          supplierCode: existing.supplierCode,
          facilityId,
          hotelName: hotelName || existing.name || facilityId,
          region: region || existing.region || '',
          roomTypeNames,
          diffHash
        });
      }

      reportRows.push({
        facilityId,
        hotelName: hotelName || existing.name || facilityId,
        region: region || existing.region || '',
        supplierCode: existing.supplierCode,
        status: 'matched',
        diffAction: unchanged ? 'unchanged_skipped' : 'updated_metadata',
        bookingEmail: effEmail,
        bookingCcEmails: effCc,
        verifiedToCcEligible: effVerified,
        reason: unchanged ? 'DIFF_HASH_UNCHANGED' : 'FACILITY_ID_MATCHED',
        candidateSupplierCodes: []
      });
      continue;
    }

    // Check suspicious same-name collisions with existing suppliers -> send to Cần ghép cơ sở (NEVER auto-merge or duplicate!)
    const namePeers = normName ? (hotelSupsByNormName.get(normName) || []) : [];
    if (namePeers.length > 0) {
      ambiguousNeedReviewCount += 1;
      const candCodes = namePeers.map((p) => p.supplierCode);
      const entryId = buildAmbiguousEntryId({ facilityId, name: hotelName || facilityId }, idx);
      ambiguousQueueAdds.push({
        entryId,
        facilityId,
        facilityName: hotelName || facilityId,
        region,
        serviceType: 'hotel',
        reason: 'POSSIBLE_DUPLICATE_NAME_NEED_REVIEW',
        candidateIds: candCodes.slice(0, 10),
        source: 'sync_catalog_to_suppliers_pilot',
        status: 'pending',
        createdAt: nowIso
      });
      reportRows.push({
        facilityId,
        hotelName: hotelName || facilityId,
        region,
        supplierCode: '',
        status: 'ambiguous_need_review',
        diffAction: 'need_review',
        bookingEmail: '',
        bookingCcEmails: [],
        verifiedToCcEligible: false,
        reason: 'POSSIBLE_DUPLICATE_NAME_NEED_REVIEW',
        candidateSupplierCodes: candCodes
      });
      continue;
    }

    // Genuinely new hotel from CTV catalog -> create KSxxxx on Pilot
    createdCount += 1;
    const createSpec = {
      facilityId,
      hotelName: hotelName || facilityId,
      region,
      roomTypeNames,
      diffHash
    };
    toCreateNew.push(createSpec);
    reportRows.push({
      facilityId,
      hotelName: createSpec.hotelName,
      region,
      supplierCode: '',
      status: 'created',
      diffAction: dryRun ? 'would_create' : 'create_new',
      bookingEmail: '',
      bookingCcEmails: [],
      verifiedToCcEligible: false,
      reason: 'NEW_CATALOG_HOTEL',
      candidateSupplierCodes: []
    });
  }

  // Unmatched active hotel suppliers (exist in KLV ops_suppliers, not matched in current catalog)
  let unmatchedCount = 0;
  for (const s of activeSuppliers) {
    if (normalizeServiceType(s.serviceType, 'hotel') !== 'hotel') continue;
    if (matchedSupCodes.has(s.supplierCode)) continue;
    unmatchedCount += 1;
    const effEmail = normalizeEmail(s.bookingEmail || '');
    const effVerified = Boolean(s.emailVerified === true && effEmail);
    reportRows.push({
      facilityId: s.facilityId || '',
      hotelName: s.name || s.supplierCode,
      region: s.region || '',
      supplierCode: s.supplierCode,
      status: 'unmatched',
      diffAction: 'unlinked_only',
      bookingEmail: effEmail,
      bookingCcEmails: Array.isArray(s.bookingCcEmails) ? s.bookingCcEmails : [],
      verifiedToCcEligible: effVerified,
      reason: s.facilityId ? 'NOT_IN_CURRENT_CATALOG' : 'UNLINKED_MANUAL_SUPPLIER',
      candidateSupplierCodes: []
    });
  }

  let writtenMetadataCount = 0;
  let writtenCreatedCount = 0;
  const createdByFacilityId = new Map();

  if (!dryRun && (toUpdateMetadata.length > 0 || toCreateNew.length > 0 || ambiguousQueueAdds.length > 0)) {
    // 1. Metadata-only updates for matched suppliers (strictly preserves manual edits: supplierCode, email/CC, fundGroups, notes)
    for (let i = 0; i < toUpdateMetadata.length; i += PILOT_SYNC_CHUNK_SIZE) {
      const slice = toUpdateMetadata.slice(i, i + PILOT_SYNC_CHUNK_SIZE);
      await runFirestoreTransaction(env, saToken, async (tx) => {
        const docNames = slice.map((u) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, u.supplierCode));
        const snapMap = await tx.batchGet(docNames);
        for (const u of slice) {
          const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, u.supplierCode));
          if (!snap?.exists || !snap.data || snap.data.isAliasRedirect === true) continue;
          const cur = snap.data;
          const nextRoomTypes = (Array.isArray(cur.roomTypeNames) && cur.roomTypeNames.length > 0)
            ? cur.roomTypeNames
            : u.roomTypeNames;
          tx.set(OPS_COLLECTIONS.SUPPLIERS, u.supplierCode, {
            ...cur,
            supplierCode: u.supplierCode,
            facilityId: u.facilityId,
            catalogHotelId: u.facilityId,
            catalogHotelName: u.hotelName,
            facilityLinkStatus: 'linked',
            catalogSyncHash: u.diffHash,
            roomTypeNames: nextRoomTypes,
            updatedAt: nowIso
          });
          tx.set(OPS_COLLECTIONS.FACILITIES, u.facilityId, {
            facilityId: u.facilityId,
            supplierCode: u.supplierCode,
            facilityName: cur.name || u.hotelName,
            region: cur.region || u.region,
            serviceType: 'hotel',
            active: true,
            updatedAt: nowIso
          });
          writtenMetadataCount += 1;
        }
      }, { fetcher });
    }

    // 2. Create new KSxxxx suppliers for genuinely new catalog hotels
    for (let i = 0; i < toCreateNew.length; i += PILOT_SYNC_CHUNK_SIZE) {
      const slice = toCreateNew.slice(i, i + PILOT_SYNC_CHUNK_SIZE);
      const isLast = i + PILOT_SYNC_CHUNK_SIZE >= toCreateNew.length;
      const chunkAmb = isLast ? ambiguousQueueAdds : [];
      await runFirestoreTransaction(env, saToken, async (tx) => {
        const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIdForPrefix('KS'));
        const facNames = slice.map((it) => fsDocName(env, OPS_COLLECTIONS.FACILITIES, it.facilityId));
        const queueName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID);
        const toRead = [counterName, ...facNames];
        if (chunkAmb.length > 0) toRead.push(queueName);
        const snapMap = await tx.batchGet(toRead);

        let curSeq = Math.max(0, Number(snapMap.get(counterName)?.data?.currentSeq) || 0);
        let mutatedCounter = false;

        for (const item of slice) {
          const existingFac = snapMap.get(fsDocName(env, OPS_COLLECTIONS.FACILITIES, item.facilityId));
          if (existingFac?.exists && existingFac.data?.supplierCode) {
            createdByFacilityId.set(item.facilityId, existingFac.data.supplierCode);
            continue;
          }
          curSeq += 1;
          mutatedCounter = true;
          const supplierCode = formatSupplierCodeByType('hotel', curSeq);
          createdByFacilityId.set(item.facilityId, supplierCode);

          tx.set(OPS_COLLECTIONS.FACILITIES, item.facilityId, {
            facilityId: item.facilityId,
            supplierCode,
            facilityName: item.hotelName,
            region: item.region,
            serviceType: 'hotel',
            active: true,
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          });
          tx.set(OPS_COLLECTIONS.SUPPLIERS, supplierCode, {
            supplierCode,
            facilityId: item.facilityId,
            catalogHotelId: item.facilityId,
            catalogHotelName: item.hotelName,
            facilityLinkStatus: 'linked',
            catalogSyncHash: item.diffHash,
            name: item.hotelName,
            serviceType: 'hotel',
            region: item.region,
            bookingEmail: '',
            bookingCcEmails: [],
            emailVerified: false,
            emailVerifiedStatus: 'Chưa có email',
            emailStatus: 'Chưa có email',
            roomTypeNames: item.roomTypeNames,
            fundGroups: [],
            hasCommit: false,
            hasVoucher: false,
            hasTopAccount: false,
            hasQuyOm: false,
            hasCommitVoucher: false,
            legacyCommitVoucherPending: false,
            allotmentEnabled: false,
            notes: '',
            dataEnv: 'pilot',
            allowInLiveDirectory: true,
            source: 'pilot_catalog_sync',
            isAliasRedirect: false,
            active: true,
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          });
          writtenCreatedCount += 1;
        }

        if (mutatedCounter) {
          tx.set(OPS_COLLECTIONS.COUNTERS, counterIdForPrefix('KS'), {
            counterId: counterIdForPrefix('KS'),
            dataEnv: 'global',
            prefix: 'KS',
            startNumber: 1,
            currentSeq: curSeq,
            updatedAt: nowIso
          });
        }

        if (chunkAmb.length > 0) {
          const prevEntries = Array.isArray(snapMap.get(queueName)?.data?.entries)
            ? snapMap.get(queueName).data.entries.slice()
            : (Array.isArray(queueDoc?.data?.entries) ? queueDoc.data.entries.slice() : []);
          const existingIds = new Set(prevEntries.map((e) => e?.entryId).filter(Boolean));
          let added = 0;
          for (const amb of chunkAmb) {
            if (existingIds.has(amb.entryId)) continue;
            existingIds.add(amb.entryId);
            prevEntries.push(amb);
            added += 1;
          }
          if (added > 0) {
            tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, {
              entries: prevEntries,
              updatedAt: nowIso
            });
          }
        }

        appendOpsAuditInTx(tx, {
          actor,
          action: 'sync_catalog_to_suppliers_pilot',
          entityType: 'supplier_batch',
          entityId: `pilot_sync_${Date.now()}`,
          dataEnv: 'pilot',
          detail: {
            totalCatalogHotels: normalizedCatalog.length,
            matchedCount,
            createdCount: writtenCreatedCount,
            updatedMetadataCount: writtenMetadataCount,
            ambiguousNeedReviewCount
          }
        });
      }, { fetcher });
    }

    // If there were no new creations but we have ambiguous entries, persist them cleanly
    if (toCreateNew.length === 0 && ambiguousQueueAdds.length > 0) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        const queueName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID);
        const snapMap = await tx.batchGet([queueName]);
        const prevEntries = Array.isArray(snapMap.get(queueName)?.data?.entries)
          ? snapMap.get(queueName).data.entries.slice()
          : [];
        const existingIds = new Set(prevEntries.map((e) => e?.entryId).filter(Boolean));
        let added = 0;
        for (const amb of ambiguousQueueAdds) {
          if (existingIds.has(amb.entryId)) continue;
          existingIds.add(amb.entryId);
          prevEntries.push(amb);
          added += 1;
        }
        if (added > 0) {
          tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, {
            entries: prevEntries,
            updatedAt: nowIso
          });
        }
      }, { fetcher });
    }

    // Fill newly allocated supplierCodes into reportRows
    for (const row of reportRows) {
      if (row.status === 'created' && row.facilityId && createdByFacilityId.has(row.facilityId)) {
        row.supplierCode = createdByFacilityId.get(row.facilityId);
      }
    }
  }

  const verifiedBookingToCcEligibleCount = reportRows.filter((r) => r.verifiedToCcEligible === true).length;

  return jsonResponse({
    ok: true,
    dataEnv: 'pilot',
    dryRun,
    totalCatalogHotels: normalizedCatalog.length,
    matchedCount,
    unchangedSkippedCount,
    updatedMetadataCount: dryRun ? toUpdateMetadata.length : writtenMetadataCount,
    createdCount: dryRun ? createdCount : writtenCreatedCount,
    unmatchedCount,
    ambiguousNeedReviewCount,
    verifiedBookingToCcEligibleCount,
    rows: reportRows,
    generatedAt: nowIso
  }, 200, corsHeaders);
}

async function handleGetSupplier(env, saToken, body, fetcher, corsHeaders) {
  const requestedCode = cleanOpsDocId(body?.supplierCode || body?.code || '', 40).toUpperCase();
  if (!requestedCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const doc = await resolveCanonicalSupplierDoc(env, saToken, requestedCode, fetcher);
  if (!doc) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_NOT_FOUND' }, 404, corsHeaders);
  }
  const catalogMap = buildCatalogLookupMap(body?.catalogByFacilityId || body?.catalogHotels || null);
  const evalNowIso = String(body?.nowIso || new Date().toISOString());
  const shortSupplierCode = deriveShortCodeForSupplier(doc);
  const legacyCodes = mergeSupplierLegacyCodes(doc.legacyCodes, shortSupplierCode, doc.legacySupplierCode);
  const priceInfo = resolveSupplierPriceSheetInfo({ ...doc, shortSupplierCode }, catalogMap, evalNowIso);
  const emailGroup = classifySupplierEmailGroupT30(doc);
  return jsonResponse({
    ok: true,
    supplier: {
      ...doc,
      shortSupplierCode,
      legacyCodes,
      bookingCcText: normalizeSupplierCcSemicolonT30(doc.bookingCcEmails || [], doc.bookingEmail || ''),
      emailGroup,
      isPilot: isPilotSupplierRecord(doc),
      priceSheetStatus: priceInfo.priceSheetStatus,
      priceSheetLabel: priceInfo.priceSheetLabel,
      priceSheetNeedsCheck: priceInfo.priceSheetNeedsCheck,
      priceSheetUrl: priceInfo.priceSheetUrl,
      noPriceNeeded: priceInfo.noPriceNeeded,
      catalogHidden: doc.catalogHidden === true,
      catalogHiddenAt: String(doc.catalogHiddenAt || ''),
      catalogHiddenReason: String(doc.catalogHiddenReason || '')
    }
  }, 200, corsHeaders);
}

const AUDIT_CANONICAL_PREFIX_ORDER = Object.freeze(['KS', 'V', 'TOUR', 'VE', 'XE', 'KHAC', 'legacy']);
const AUDIT_PRIMARY_PREFIX_SET = new Set(['KS', 'V', 'TOUR', 'VE', 'XE', 'KHAC']);

function classifyAuditSupplierPrefix(rawCode) {
  const code = cleanOpsDocId(rawCode || '', 40).toUpperCase();
  if (!code) return { prefix: 'legacy', isNoDash: false };
  const m = /^([A-Z]+)[-_]?(\d.*)$/.exec(code);
  const isNoDash = Boolean(m && !code.includes('-') && !code.includes('_'));
  if (m && AUDIT_PRIMARY_PREFIX_SET.has(m[1])) {
    return { prefix: m[1], isNoDash };
  }
  return { prefix: 'legacy', isNoDash };
}

/**
 * Pure v6.8.37 (#3.1): Audit all live supplier prefixes while strictly preserving ALL existing codes
 * (including no-dash KS001) without any re-numbering.
 */
export function buildSupplierPrefixAudit(suppliers = []) {
  const activeList = (Array.isArray(suppliers) ? suppliers : []).filter(
    (s) => s && typeof s === 'object' && s.isAliasRedirect !== true
  );
  const buckets = new Map();
  for (const s of activeList) {
    const code = cleanOpsDocId(s.supplierCode || s.id || '', 40).toUpperCase();
    if (!code) continue;
    const name = sanitizeOpsText(s.name || s.supplierName || code, 160);
    const { prefix, isNoDash } = classifyAuditSupplierPrefix(code);
    if (!buckets.has(prefix)) {
      buckets.set(prefix, {
        prefix,
        count: 0,
        noDashCount: 0,
        sampleCodes: [],
        sampleNames: []
      });
    }
    const b = buckets.get(prefix);
    b.count += 1;
    if (isNoDash) b.noDashCount += 1;
    if (b.sampleCodes.length < 10 && !b.sampleCodes.includes(code)) {
      b.sampleCodes.push(code);
    }
    if (name && b.sampleNames.length < 10 && !b.sampleNames.includes(name)) {
      b.sampleNames.push(name);
    }
  }

  const orderedPrefixes = [];
  for (const key of AUDIT_CANONICAL_PREFIX_ORDER) {
    if (buckets.has(key)) {
      orderedPrefixes.push(buckets.get(key));
    }
  }

  const totalSuppliers = orderedPrefixes.reduce((sum, item) => sum + item.count, 0);
  const lines = [
    `Báo cáo đối chiếu tiền tố Mã NCC (Tổng: ${totalSuppliers} NCC | Giữ nguyên mã không gạch ngang như KS001, KHÔNG đánh số lại):`
  ];
  for (const item of orderedPrefixes) {
    const samples = item.sampleCodes.slice(0, 5).join(', ');
    lines.push(`- ${item.prefix}: ${item.count} NCC (${item.noDashCount} mã không gạch ngang) | Mẫu: ${samples}`);
  }

  return {
    ok: true,
    totalSuppliers,
    preserveNoDashCodes: true,
    prefixes: orderedPrefixes,
    summaryText: lines.join('\n')
  };
}

async function handleExportPrefixAudit(env, saToken, body, fetcher, corsHeaders) {
  const allDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.SUPPLIERS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  );
  const svcFilter = String(body?.serviceType || '').trim().toLowerCase();
  const includeInactive = body?.includeInactive === true;

  const list = (Array.isArray(allDocs) ? allDocs : [])
    .map((d) => ({
      supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
      ...(d?.data || {})
    }))
    .filter((s) => {
      if (!s.supplierCode || s.isAliasRedirect === true) return false;
      if (!includeInactive && s.active === false) return false;
      if (svcFilter && svcFilter !== 'all' && normalizeServiceType(s.serviceType, 'hotel') !== svcFilter) return false;
      return true;
    })
    .sort((a, b) => a.supplierCode.localeCompare(b.supplierCode));

  const audit = buildSupplierPrefixAudit(list);
  return jsonResponse(audit, 200, corsHeaders);
}

function canSyncSupplier4TabSheet(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  const role = String(actor.staffRole || '').toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isProduct === true
    || role === 'admin'
    || role === 'super_admin'
    || role === 'product'
    || role === 'ops_product'
    || actor.permissions?.ops_suppliers === true
  );
}

function colIndexToA1Letter(zeroBasedIndex) {
  let n = Math.max(0, Math.floor(Number(zeroBasedIndex) || 0)) + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const PROTECTED_COL_INDICES_4TAB = new Set([4, 5, 6]); // E (To), F (CC), G (Status)
const PROTECTED_HEADER_FOLDED_SET = new Set(
  (NGUON_HANG_4TABS_SYNC_SPEC.protectedColumns?.headers || []).map((h) => foldVi(h))
);

function isProtectedHeaderLabel(headerText) {
  const f = foldVi(headerText || '');
  if (!f) return false;
  if (PROTECTED_HEADER_FOLDED_SET.has(f)) return true;
  if (
    f === 'to'
    || f === 'cc'
    || f === 'status'
    || f.includes('email')
    || f.includes('trang thai')
    || f.includes('link')
    || f.includes('ghi chu')
    || f.includes('phu trach')
    || f.includes('cong thuc')
    || f.includes('ma noi bo')
  ) {
    return true;
  }
  return false;
}

function findFacilityIdColumnIndex(headers = []) {
  for (let i = 0; i < headers.length; i += 1) {
    const f = foldVi(headers[i] || '').replace(/[^a-z0-9]+/g, ' ').trim();
    if (
      f === 'facilityid'
      || f === 'facility id'
      || f === 'id co so'
      || f === 'id co so cong ctv'
      || f === 'hotelid'
      || f === 'hotel id'
    ) {
      return i;
    }
  }
  return -1;
}

function resolveSafeTrailingStartCol(headers = [], maxRowWidth = 0) {
  const trailing = NGUON_HANG_4TABS_SYNC_SPEC.trailingSyncColumns;
  const trailingFolded = trailing.map((h) => foldVi(h));
  const hdrList = Array.isArray(headers) ? headers : [];

  // Check if all 3 trailing headers ALREADY exist contiguously at safe columns (>= H, index >= 7, non-protected)
  for (let i = 7; i <= hdrList.length - trailing.length; i += 1) {
    let allMatch = true;
    for (let k = 0; k < trailing.length; k += 1) {
      if (PROTECTED_COL_INDICES_4TAB.has(i + k) || isProtectedHeaderLabel(hdrList[i + k])) {
        allMatch = false;
        break;
      }
      if (foldVi(hdrList[i + k] || '') !== trailingFolded[k]) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      return { startColIdx: i, needsHeaderWrite: false };
    }
  }

  let startColIdx = Math.max(7, hdrList.length, maxRowWidth);
  while (
    PROTECTED_COL_INDICES_4TAB.has(startColIdx)
    || PROTECTED_COL_INDICES_4TAB.has(startColIdx + 1)
    || PROTECTED_COL_INDICES_4TAB.has(startColIdx + 2)
  ) {
    startColIdx += 1;
  }
  return { startColIdx, needsHeaderWrite: true };
}

function a1LetterToColIndex(letter = '') {
  const s = String(letter || '').trim().toUpperCase();
  if (!/^[A-Z]+$/.test(s)) return -1;
  let idx = 0;
  for (let i = 0; i < s.length; i += 1) {
    idx = idx * 26 + (s.charCodeAt(i) - 64);
  }
  return idx - 1;
}

const T30_BLOCK_BY_KEY = new Map(
  NGUON_HANG_11BLOCKS_SYNC_SPEC_T30.blocks.map((b) => [b.key, b])
);

function normalizeSheetTabInput(rawTabData, blockSpec = null) {
  if (!rawTabData) return { headers: [], rows: [], maxRowWidth: 0, headerRow: 1 };

  const extractRowKeysFromArr = (arr = [], facIdx = -1, spec = null) => {
    const idColIdx = spec?.idCol ? a1LetterToColIndex(spec.idCol) : -1;
    const ttksColIdx = spec?.ttksCol ? a1LetterToColIndex(spec.ttksCol) : -1;
    const linkColIdx = spec?.productLinkCol ? a1LetterToColIndex(spec.productLinkCol) : -1;
    const codeColIdx = spec?.codeCol ? a1LetterToColIndex(spec.codeCol) : -1;
    const internalColIdx = spec?.internalCodeCol ? a1LetterToColIndex(spec.internalCodeCol) : -1;
    const tabGidColIdx = spec?.tabGidCol ? a1LetterToColIndex(spec.tabGidCol) : -1;

    const facilityId = cleanOpsDocId(
      (facIdx >= 0 ? arr[facIdx] : '')
      || (idColIdx >= 0 ? arr[idColIdx] : '')
      || '',
      96
    );
    const ttksId = ttksColIdx >= 0 ? sanitizeOpsText(arr[ttksColIdx] || '', 40).toUpperCase() : '';
    const sheetGid = extractSheetGidFromUrl(
      (linkColIdx >= 0 ? arr[linkColIdx] : '')
      || (tabGidColIdx >= 0 ? arr[tabGidColIdx] : '')
      || ''
    );
    const colCode = codeColIdx >= 0 ? cleanOpsDocId(arr[codeColIdx] || '', 40).toUpperCase() : '';
    const internalCode = internalColIdx >= 0 ? cleanOpsDocId(arr[internalColIdx] || '', 40).toUpperCase() : '';
    return { facilityId, ttksId, sheetGid, colCode, internalCode };
  };

  if (Array.isArray(rawTabData)) {
    // Array of row objects [{ rowNumber, facilityId }] OR 2D values array
    if (rawTabData.length > 0 && Array.isArray(rawTabData[0])) {
      const row0 = rawTabData[0].map((v) => String(v ?? ''));
      const row0FacIdx = findFacilityIdColumnIndex(row0);
      const specHeaderRow = Number(blockSpec?.headerRow || 1);
      const useSpecHeaderRow = Boolean(
        blockSpec
        && specHeaderRow > 1
        && rawTabData.length >= specHeaderRow
        && row0FacIdx < 0
      );
      const headerRow = useSpecHeaderRow ? specHeaderRow : 1;
      const headerIdx = headerRow - 1;
      const dataStartIdx = useSpecHeaderRow
        ? Math.max(headerIdx + 1, Number(blockSpec?.dataStartRow || headerRow + 1) - 1)
        : 1;
      const headers = (Array.isArray(rawTabData[headerIdx]) ? rawTabData[headerIdx] : []).map((v) => String(v ?? ''));
      const facIdx = findFacilityIdColumnIndex(headers);
      let maxRowWidth = headers.length;
      const rows = [];
      for (let i = dataStartIdx; i < rawTabData.length; i += 1) {
        const arr = Array.isArray(rawTabData[i]) ? rawTabData[i] : [];
        if (arr.length > maxRowWidth) maxRowWidth = arr.length;
        const keys = extractRowKeysFromArr(arr, facIdx, useSpecHeaderRow ? blockSpec : null);
        rows.push({
          rowNumber: i + 1,
          ...keys
        });
      }
      return { headers, rows, maxRowWidth, headerRow };
    }
    const rows = rawTabData
      .filter((r) => r && typeof r === 'object')
      .map((r) => ({
        rowNumber: Math.max(0, Math.floor(Number(r.rowNumber || r.row || 0) || 0)),
        facilityId: cleanOpsDocId(r.facilityId || r.idCoSo || r.hotelId || r.catalogHotelId || '', 96),
        ttksId: sanitizeOpsText(r.ttksId || '', 40).toUpperCase(),
        sheetGid: extractSheetGidFromUrl(r.sheetGid || r.gid || r.productLink || ''),
        colCode: cleanOpsDocId(r.supplierCode || r.code || '', 40).toUpperCase(),
        internalCode: cleanOpsDocId(r.internalCode || '', 40).toUpperCase()
      }));
    return { headers: [], rows, maxRowWidth: 9, headerRow: Number(blockSpec?.headerRow || 1) };
  }

  if (typeof rawTabData === 'object') {
    if (Array.isArray(rawTabData.values)) {
      return normalizeSheetTabInput(rawTabData.values, blockSpec);
    }
    const headers = Array.isArray(rawTabData.headers) ? rawTabData.headers.map((v) => String(v ?? '')) : [];
    const rawRows = Array.isArray(rawTabData.rows) ? rawTabData.rows : [];
    const explicitHeaderRow = Number(rawTabData.headerRow || 1);
    const facIdx = findFacilityIdColumnIndex(headers);
    let maxRowWidth = headers.length;
    const rows = [];
    for (let i = 0; i < rawRows.length; i += 1) {
      const r = rawRows[i];
      if (!r) continue;
      if (Array.isArray(r)) {
        if (r.length > maxRowWidth) maxRowWidth = r.length;
        const keys = extractRowKeysFromArr(r, facIdx, explicitHeaderRow > 1 ? blockSpec : null);
        rows.push({
          rowNumber: explicitHeaderRow + 1 + i,
          ...keys
        });
      } else if (typeof r === 'object') {
        rows.push({
          rowNumber: Math.max(0, Math.floor(Number(r.rowNumber || r.row || 0) || 0)),
          facilityId: cleanOpsDocId(r.facilityId || r.idCoSo || r.hotelId || r.catalogHotelId || '', 96),
          ttksId: sanitizeOpsText(r.ttksId || '', 40).toUpperCase(),
          sheetGid: extractSheetGidFromUrl(r.sheetGid || r.gid || r.productLink || ''),
          colCode: cleanOpsDocId(r.supplierCode || r.code || '', 40).toUpperCase(),
          internalCode: cleanOpsDocId(r.internalCode || '', 40).toUpperCase()
        });
      }
    }
    return { headers, rows, maxRowWidth, headerRow: explicitHeaderRow };
  }

  return { headers: [], rows: [], maxRowWidth: 0, headerRow: 1 };
}

function buildDeterministicSupplierRowMatcher(activeSuppliers = []) {
  const byFacilityId = new Map();
  const bySheetGid = new Map();
  const byTtksId = new Map();
  const byCode = new Map();

  for (const s of activeSuppliers) {
    const code = cleanOpsDocId(s.supplierCode || s.id || '', 40).toUpperCase();
    if (!code) continue;
    const rec = { ...s, supplierCode: code };
    const fid = cleanOpsDocId(s.facilityId || '', 96);
    const cid = cleanOpsDocId(s.catalogHotelId || '', 96);
    if (fid && !byFacilityId.has(fid)) byFacilityId.set(fid, rec);
    if (cid && !byFacilityId.has(cid)) byFacilityId.set(cid, rec);

    const gids = [
      extractSheetGidFromUrl(s.gid || ''),
      extractSheetGidFromUrl(s.sheetGid || ''),
      extractSheetGidFromUrl(s.priceSheetUrl || ''),
      extractSheetGidFromUrl(s.productLink || ''),
      extractSheetGidFromUrl(s.productSheetUrl || '')
    ].filter(Boolean);
    for (const g of gids) {
      if (!bySheetGid.has(g)) bySheetGid.set(g, rec);
    }

    const ttks = sanitizeOpsText(s.ttksId || '', 40).toUpperCase();
    if (ttks && !byTtksId.has(ttks)) byTtksId.set(ttks, rec);

    const codes = [
      code,
      cleanOpsDocId(s.shortSupplierCode || '', 40).toUpperCase(),
      cleanOpsDocId(s.legacySupplierCode || '', 40).toUpperCase(),
      ...(Array.isArray(s.legacyCodes) ? s.legacyCodes.map((x) => cleanOpsDocId(x || '', 40).toUpperCase()) : [])
    ].filter(Boolean);
    for (const c of codes) {
      if (!byCode.has(c)) byCode.set(c, rec);
    }
  }

  return (row, { allowExtendedKeys = false } = {}) => {
    if (!row || typeof row !== 'object') return null;
    if (row.facilityId && byFacilityId.has(row.facilityId)) {
      return { supplier: byFacilityId.get(row.facilityId), matchBy: 'facilityId' };
    }
    if (!allowExtendedKeys) return null;
    if (row.sheetGid && bySheetGid.has(row.sheetGid)) {
      return { supplier: bySheetGid.get(row.sheetGid), matchBy: 'sheetGid' };
    }
    if (row.ttksId && byTtksId.has(row.ttksId)) {
      return { supplier: byTtksId.get(row.ttksId), matchBy: 'ttksId' };
    }
    if (row.colCode && byCode.has(row.colCode)) {
      return { supplier: byCode.get(row.colCode), matchBy: 'supplierCode' };
    }
    if (row.internalCode && byCode.has(row.internalCode)) {
      return { supplier: byCode.get(row.internalCode), matchBy: 'internalCode' };
    }
    return null;
  };
}

/**
 * Pure v6.8.37 (#3.2 + #3.3) + v6.11.18 (T30-M04 headerRow 3/4/5 fix):
 * Build safe trailing-column batch updates across all 4 NGUỒN HÀNG tabs.
 * - Preserves 100% backward compatibility with v6.8.37 row-1 fixtures
 * - Supports real Google Sheets 2D arrays with headerRow 3/4/5 via T30 block metadata (fixes "Khớp 0")
 * - Matches strictly by deterministic IDs (facilityId -> sheetGid -> ttksId -> canonical code), NEVER by hotel name or Tourkit M/J
 * - Preserves existing no-dash supplier codes (e.g. KS001) & NEVER writes to protected columns E/F/G/J
 */
export function build4TabSheetSyncPlan({ sheetId = '', suppliers = [], sheetRowsByTab = {} } = {}) {
  const trailingHeaders = [...NGUON_HANG_4TABS_SYNC_SPEC.trailingSyncColumns];
  const activeSuppliers = (Array.isArray(suppliers) ? suppliers : []).filter(
    (s) => s && typeof s === 'object' && s.isAliasRedirect !== true && s.active !== false && !isPilotSupplierRecord(s)
  );
  const matchRow = buildDeterministicSupplierRowMatcher(activeSuppliers);

  const tabsInput = (sheetRowsByTab && typeof sheetRowsByTab === 'object') ? sheetRowsByTab : {};
  const tabs = [];
  let totalUpdates = 0;

  for (const tabSpec of NGUON_HANG_4TABS_SYNC_SPEC.tabs) {
    const t30Block = T30_BLOCK_BY_KEY.get(tabSpec.key) || null;
    const rawTabData = tabsInput[tabSpec.key] ?? tabsInput[tabSpec.title] ?? tabsInput[tabSpec.gid] ?? null;
    const parsed = normalizeSheetTabInput(rawTabData, t30Block);
    const allowExtendedKeys = parsed.headerRow > 1;
    const { startColIdx, needsHeaderWrite } = resolveSafeTrailingStartCol(parsed.headers, parsed.maxRowWidth);
    const startColLetter = colIndexToA1Letter(startColIdx);
    const endColLetter = colIndexToA1Letter(startColIdx + trailingHeaders.length - 1);
    const escapedTab = tabSpec.title.replace(/'/g, "''");

    const batchUpdates = [];
    let matchedCount = 0;
    const seenRowNums = new Set();

    for (const row of parsed.rows) {
      if (!row || !Number.isInteger(row.rowNumber) || row.rowNumber < 2) continue;
      if (seenRowNums.has(row.rowNumber)) continue;
      const hit = matchRow(row, { allowExtendedKeys });
      if (!hit) continue;
      const sup = hit.supplier;

      seenRowNums.add(row.rowNumber);
      matchedCount += 1;

      const webCode = sup.supplierCode; // Preserves KS001 (no-dash) verbatim — NEVER renumbers
      const fundText = formatFundGroupsDisplayText(sup);
      const hiddenText = sup.catalogHidden === true ? 'Đang ẩn trên File Chuẩn' : 'Đang hiển thị';

      batchUpdates.push({
        range: `'${escapedTab}'!${startColLetter}${row.rowNumber}:${endColLetter}${row.rowNumber}`,
        values: [[webCode, fundText, hiddenText]],
        facilityId: row.facilityId || sup.facilityId || '',
        supplierCode: webCode,
        matchBy: hit.matchBy,
        rowNumber: row.rowNumber
      });
    }

    if (matchedCount > 0 && needsHeaderWrite) {
      const hdrRowNum = parsed.headerRow || 1;
      batchUpdates.unshift({
        range: `'${escapedTab}'!${startColLetter}${hdrRowNum}:${endColLetter}${hdrRowNum}`,
        values: [trailingHeaders],
        isHeaderRow: true,
        rowNumber: hdrRowNum
      });
    }

    totalUpdates += batchUpdates.length;
    tabs.push({
      key: tabSpec.key,
      sheetTab: tabSpec.title,
      gid: tabSpec.gid,
      headerRow: parsed.headerRow || Number(t30Block?.headerRow || 1),
      matchedCount,
      updateCount: batchUpdates.length,
      protectedColumnsPreserved: true,
      trailingHeaders,
      batchUpdates
    });
  }

  return {
    sheetId,
    tabs,
    totalUpdates
  };
}

/**
 * Pure v6.11.18 (T30-M04 IMG_16): Build deterministic Dry-Run preview across all 11 blocks.
 * - Reads strictly by gid + headerRow (1/3/4/5) + fixed target column letters in NGUON_HANG_11BLOCKS_SYNC_SPEC_T30
 * - Excludes Pilot records (KS9001..KS9005) and alias redirects
 * - NEVER touches protectedCols (E/F/G/H/J in EMAIL NCC, G/J in NCC CHƯA CÓ GIÁ, legacy Tourkit M/J)
 * - NEVER depends on tab visibility (hidden/visible)
 */
export function build11BlocksSheetSyncPlan({ suppliers = [], sheetRowsByBlock = {} } = {}) {
  const activeSuppliers = (Array.isArray(suppliers) ? suppliers : []).filter(
    (s) => s && typeof s === 'object' && s.isAliasRedirect !== true && s.active !== false && !isPilotSupplierRecord(s)
  );
  const matchRow = buildDeterministicSupplierRowMatcher(activeSuppliers);
  const inputMap = (sheetRowsByBlock && typeof sheetRowsByBlock === 'object') ? sheetRowsByBlock : {};

  const blocks = [];
  let totalMatched = 0;
  let totalPlannedUpdates = 0;

  for (const spec of NGUON_HANG_11BLOCKS_SYNC_SPEC_T30.blocks) {
    const raw = inputMap[spec.key] ?? inputMap[spec.gid] ?? inputMap[spec.tabName] ?? null;
    const parsed = normalizeSheetTabInput(raw, spec);
    const protectedSet = new Set(Array.isArray(spec.protectedCols) ? spec.protectedCols : []);
    const isWritableDirection = [
      'bidirectional_safe',
      'web_to_sheet_code_only',
      'web_to_sheet_code_id',
      'web_to_sheet_unpriced'
    ].includes(spec.direction);
    const escapedTab = spec.tabName.replace(/'/g, "''");

    let matchedCount = 0;
    const batchUpdates = [];
    const seenRowNums = new Set();

    for (const row of parsed.rows) {
      if (!row || !Number.isInteger(row.rowNumber) || row.rowNumber < spec.dataStartRow) continue;
      if (seenRowNums.has(row.rowNumber)) continue;
      const hit = matchRow(row, { allowExtendedKeys: true });
      if (!hit) continue;
      seenRowNums.add(row.rowNumber);
      matchedCount += 1;

      if (!isWritableDirection) continue;
      const sup = hit.supplier;

      if (spec.codeCol && !protectedSet.has(spec.codeCol)) {
        batchUpdates.push({
          range: `'${escapedTab}'!${spec.codeCol}${row.rowNumber}`,
          values: [[sup.supplierCode]],
          column: spec.codeCol,
          rowNumber: row.rowNumber,
          supplierCode: sup.supplierCode,
          facilityId: sup.facilityId || row.facilityId || '',
          matchBy: hit.matchBy
        });
      }
      if (
        spec.idCol
        && !protectedSet.has(spec.idCol)
        && sup.facilityId
        && ['bidirectional_safe', 'web_to_sheet_code_id', 'web_to_sheet_unpriced'].includes(spec.direction)
      ) {
        batchUpdates.push({
          range: `'${escapedTab}'!${spec.idCol}${row.rowNumber}`,
          values: [[sup.facilityId]],
          column: spec.idCol,
          rowNumber: row.rowNumber,
          supplierCode: sup.supplierCode,
          facilityId: sup.facilityId,
          matchBy: hit.matchBy
        });
      }
    }

    totalMatched += matchedCount;
    totalPlannedUpdates += batchUpdates.length;
    blocks.push({
      key: spec.key,
      fileLabel: spec.fileLabel,
      spreadsheetId: spec.spreadsheetId,
      tabName: spec.tabName,
      gid: spec.gid,
      headerRow: spec.headerRow,
      dataStartRow: spec.dataStartRow,
      codeCol: spec.codeCol || '',
      idCol: spec.idCol || '',
      direction: spec.direction,
      protectedCols: Array.isArray(spec.protectedCols) ? [...spec.protectedCols] : [],
      protectedColumnsPreserved: true,
      matchedCount,
      updateCount: batchUpdates.length,
      batchUpdates
    });
  }

  return {
    version: NGUON_HANG_11BLOCKS_SYNC_SPEC_T30.version,
    totalBlocks: blocks.length,
    totalMatched,
    totalPlannedUpdates,
    blocks
  };
}

async function resolveSheetTitlesByGid(sheetsToken, spreadsheetId, fetcher) {
  const byGid = new Map();
  try {
    const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title,hidden)`;
    const res = await fetcher(metaUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${sheetsToken}` }
    });
    if (!res || !res.ok) return byGid;
    const json = await res.json().catch(() => null);
    const sheets = Array.isArray(json?.sheets) ? json.sheets : [];
    for (const sh of sheets) {
      const gid = String(sh?.properties?.sheetId ?? '').trim();
      const title = String(sh?.properties?.title ?? '').trim();
      if (gid && title) byGid.set(gid, title);
    }
  } catch {
    // Graceful fallback to static tab titles
  }
  return byGid;
}

async function fetch4TabRowsFromGoogleSheets(env, sheetId, fetcher) {
  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) return {};
  try {
    const sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
    const titlesByGid = await resolveSheetTitlesByGid(sheetsToken, sheetId, fetcher);
    const qs = NGUON_HANG_4TABS_SYNC_SPEC.tabs
      .map((t) => {
        const resolvedTitle = titlesByGid.get(String(t.gid || '')) || t.title;
        return `ranges=${encodeURIComponent(`'${resolvedTitle.replace(/'/g, "''")}'!A1:AZ2000`)}`;
      })
      .join('&');
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?${qs}`;
    const res = await fetcher(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${sheetsToken}` }
    });
    if (!res || !res.ok) return {};
    const json = await res.json().catch(() => null);
    const ranges = Array.isArray(json?.valueRanges) ? json.valueRanges : [];
    const out = {};
    NGUON_HANG_4TABS_SYNC_SPEC.tabs.forEach((tabSpec, idx) => {
      const vr = ranges[idx];
      if (vr && Array.isArray(vr.values)) {
        out[tabSpec.key] = { values: vr.values };
      }
    });
    return out;
  } catch {
    return {};
  }
}

async function handleSync4TabSheet(env, saToken, actor, body, fetcher, corsHeaders, { forceDryRun = false } = {}) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!forceDryRun && actor?.isPersonaPreview === true) {
    return jsonResponse(
      {
        ok: false,
        error: 'PERSONA_PREVIEW_READ_ONLY',
        reason: 'PERSONA_PREVIEW_READ_ONLY',
        message: 'Chế độ xem thử vai trò (Persona) không được phép ghi đồng bộ lên Google Sheet.'
      },
      403,
      corsHeaders
    );
  }
  if (!canSyncSupplier4TabSheet(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FORBIDDEN',
        message: 'Chỉ Admin / SuperAdmin / Phòng Sản phẩm mới được đồng bộ 4 tab File Nguồn Hàng.'
      },
      403,
      corsHeaders
    );
  }

  const requestedSheetId = String(body?.sheetId || body?.spreadsheetId || body?.targetSheetId || '').trim();
  if (requestedSheetId) {
    assertNotForbiddenTemplateSheet(requestedSheetId, env);
  }

  let sysDoc = null;
  let sysConfigReadFailed = false;
  try {
    sysDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher);
  } catch (_) {
    sysConfigReadFailed = true;
  }
  const sysCfg = sysDoc?.data || {};
  const configuredSheetId = resolveSupplierMasterSheetId(env, sysCfg);

  let sheetId = '';
  if (configuredSheetId) {
    if (requestedSheetId && requestedSheetId !== configuredSheetId) {
      return jsonResponse(
        {
          ok: false,
          error: 'UNAUTHORIZED_SHEET_ID',
          message: 'Không được phép đồng bộ sang bảng tính khác với SUPPLIER_MASTER_SHEET_ID đã cấu hình.'
        },
        403,
        corsHeaders
      );
    }
    sheetId = configuredSheetId;
  } else {
    if (requestedSheetId && requestedSheetId !== NGUON_HANG_4TABS_SYNC_SPEC.spreadsheetId) {
      return jsonResponse(
        {
          ok: false,
          error: 'UNAUTHORIZED_SHEET_ID',
          message: 'Bảng tính đích chưa được cấu hình trong SUPPLIER_MASTER_SHEET_ID.'
        },
        403,
        corsHeaders
      );
    }
    sheetId = requestedSheetId || NGUON_HANG_4TABS_SYNC_SPEC.spreadsheetId;
  }
  assertNotForbiddenTemplateSheet(sheetId, env);

  const dryRun = forceDryRun ? true : body?.dryRun === true;

  // T30-M04 Founder Safety Gate: Hard-lock Live Sheet write unless Founder explicitly approved in config or env
  // NEVER allow body.dataEnv='pilot' to downgrade server activeDataEnv='live', and Fail-Closed on config read error.
  if (!dryRun && sysConfigReadFailed) {
    return jsonResponse(
      {
        ok: false,
        error: 'CONFIG_UNAVAILABLE_FAIL_CLOSED',
        message: 'Không thể đọc cấu hình hệ thống (ops_system_config/default) — chặn cứng ghi đồng bộ Google Sheet (Fail-Closed).'
      },
      503,
      corsHeaders
    );
  }
  const serverEnv = String(sysCfg?.activeDataEnv || env?.OPS_ACTIVE_DATA_ENV || '').trim().toLowerCase();
  const reqEnv = String(body?.dataEnv || '').trim().toLowerCase();
  const isLiveEnv = serverEnv === 'live' || reqEnv === 'live';
  const isLiveSheetWriteApproved = sysCfg?.founderApprovedLiveSheetWrite === true
    || String(env?.ALLOW_LIVE_SUPPLIER_SHEET_WRITE || '').trim() === '1';
  if (!dryRun && isLiveEnv && !isLiveSheetWriteApproved) {
    return jsonResponse(
      {
        ok: false,
        error: 'LIVE_SHEET_WRITE_LOCKED',
        message: 'Đã khóa cứng ghi đồng bộ lên Google Sheet Live khi chưa có phê duyệt độc lập của Founder (founderApprovedLiveSheetWrite hoặc ALLOW_LIVE_SUPPLIER_SHEET_WRITE=1). Vui lòng chạy Xem trước (Dry-run) trước.'
      },
      403,
      corsHeaders
    );
  }

  const allDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.SUPPLIERS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  );
  const suppliers = (Array.isArray(allDocs) ? allDocs : []).map((d) => ({
    supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
    ...(d?.data || {})
  }));

  const inlineSheetRows = body?.sheetRowsByTab || body?.tabsRows || body?.existingTabs || null;
  const sheetRowsByTab = (inlineSheetRows && typeof inlineSheetRows === 'object')
    ? inlineSheetRows
    : await fetch4TabRowsFromGoogleSheets(env, sheetId, fetcher);

  const plan = build4TabSheetSyncPlan({ sheetId, suppliers, sheetRowsByTab });
  let pushed = false;

  if (!dryRun && plan.totalUpdates > 0 && env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY) {
    const sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
    const dataPayload = [];
    for (const tab of plan.tabs) {
      for (const u of tab.batchUpdates) {
        dataPayload.push({ range: u.range, values: u.values });
      }
    }
    const updateUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`;
    const pushRes = await fetcher(updateUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sheetsToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: dataPayload
      })
    });
    if (!pushRes || !pushRes.ok) {
      const errTxt = pushRes ? await pushRes.text().catch(() => '') : 'NO_RESPONSE';
      throw Object.assign(
        new Error(`SHEETS_4TAB_SYNC_FAILED_${pushRes?.status || 0}`),
        { status: 502, code: 'SHEETS_4TAB_SYNC_FAILED', detail: errTxt.slice(0, 240) }
      );
    }
    pushed = true;

    await runFirestoreTransaction(env, saToken, async (tx) => {
      appendOpsAuditInTx(tx, {
        actor,
        action: 'sync_4tab_sheet',
        entityType: 'supplier_sheet_sync',
        entityId: sheetId,
        dataEnv: 'shared',
        detail: {
          sheetId,
          totalUpdates: plan.totalUpdates,
          tabs: plan.tabs.map((t) => ({
            key: t.key,
            sheetTab: t.sheetTab,
            gid: t.gid,
            matchedCount: t.matchedCount,
            updateCount: t.updateCount
          }))
        }
      });
    }, { fetcher });
  }

  return jsonResponse({
    ok: true,
    sheetId: plan.sheetId,
    dryRun,
    pushed,
    tabs: plan.tabs,
    totalUpdates: plan.totalUpdates
  }, 200, corsHeaders);
}

/**
 * v6.8.26 (#18): Preview short 3-digit supplier code mapping (ID co so <-> ma cu <-> ma moi).
 * Strictly read-only (columnATouched: false — NEVER touches Column A of file Nguon hang).
 */
async function handlePreviewShortCodeMapping(env, saToken, body, fetcher, corsHeaders) {
  const includePilot = body?.includePilot === true;
  let sourceList = Array.isArray(body?.suppliers) ? body.suppliers : null;
  let pilotExcludedCount = 0;
  if (!sourceList) {
    const allDocs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 500, maxDocs: 2000, maxPages: 6 }, fetcher);
    const activeAll = (Array.isArray(allDocs) ? allDocs : [])
      .map((d) => ({
        id: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
        supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
        ...(d?.data || {})
      }))
      .filter((s) => s.supplierCode && s.isAliasRedirect !== true && s.active !== false);
    pilotExcludedCount = activeAll.filter((s) => isPilotSupplierRecord(s)).length;
    sourceList = includePilot ? activeAll : activeAll.filter((s) => !isPilotSupplierRecord(s));
  }
  const preview = buildSupplierCodeMappingPreview(sourceList);
  const byCode = new Map(sourceList.map((s) => [s.supplierCode, s]));
  const enrichedRows = (Array.isArray(preview.rows) ? preview.rows : []).map((r) => {
    const src = byCode.get(r.supplierCode) || {};
    return {
      ...r,
      serviceType: String(src.serviceType || 'hotel'),
      region: sanitizeOpsText(src.region || src.location || '', 80),
      productLink: sanitizeOpsText(src.priceSheetUrl || src.productLink || src.productSheetUrl || '', 400),
      isPilot: isPilotSupplierRecord(src)
    };
  });
  return jsonResponse({
    ok: true,
    ...preview,
    rows: enrichedRows,
    pilotExcludedCount,
    includePilot,
    columnATouched: false,
    notice: 'Bảng xem trước ánh xạ mã NCC đầy đủ 100% (CHƯA đụng vào cột A file Nguồn hàng).'
  }, 200, corsHeaders);
}

function escapeCsvCellT30(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * T30-M06 Tier-2 Deep Price Audit:
 * - Reads <= 20 portal_vault/{vaultKey}/hotels/{hotelId} docs per call (<= 24 subrequests)
 * - Decodes hotelDoc.productJson & extracts ALL programs (bookFrom/bookTo, stayFrom/stayTo, earlyBirdMinDays)
 * - Merges Zero-Wipe by hotelId inside runFirestoreTransaction with hard size guard < 780 KB
 * - Network/5xx errors abort cleanly WITHOUT wiping existing supplier_price_audit_v1 snapshot
 */
async function handleRefreshSupplierPriceAudit(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor) && !actor?.isManager) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder / Quản lý / Phòng Sản phẩm mới được quét đối chiếu giá Catalog.' },
      403,
      corsHeaders
    );
  }

  const vaultKey = String(body?.vaultKey || env?.CTV_VAULT_KEY || '').trim();
  if (!vaultKey) {
    return jsonResponse(
      { ok: false, error: 'VAULT_NOT_CONFIGURED', message: 'Chưa cấu hình CTV_VAULT_KEY để đọc dữ liệu bảng giá.' },
      400,
      corsHeaders
    );
  }

  const chunkSize = Math.min(PRICE_AUDIT_CHUNK_MAX, Math.max(1, Math.floor(Number(body?.chunkSize) || PRICE_AUDIT_CHUNK_MAX)));
  const offset = Math.max(0, Math.floor(Number(body?.offset) || 0));
  let subrequestCount = 0;
  const countedFetcher = (u, init) => {
    subrequestCount += 1;
    return fetcher(u, init);
  };

  let allHotelIds = Array.isArray(body?.hotelIds)
    ? body.hotelIds.map((id) => cleanOpsDocId(id || '', 96)).filter(Boolean)
    : [];
  let totalHotels = allHotelIds.length;

  if (allHotelIds.length === 0) {
    let idxDoc = null;
    try {
      idxDoc = await fsGetDoc(env, saToken, `portal_vault/${encodeURIComponent(vaultKey)}/meta`, 'index', countedFetcher);
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error: 'CATALOG_INDEX_UNAVAILABLE',
          zeroWipePreserved: true,
          subrequestCount,
          message: `Không thể đọc chỉ mục Catalog (giữ nguyên snapshot giá cũ): ${err?.message || 'UPSTREAM_ERROR'}`
        },
        502,
        corsHeaders
      );
    }
    const items = parseIndexDocItems(idxDoc?.data);
    allHotelIds = items
      .map((it) => cleanOpsDocId(it?.id || it?.hotelId || it?.facilityId || it?.publicId || '', 96))
      .filter(Boolean);
    totalHotels = allHotelIds.length;
  }

  const chunkIds = Array.isArray(body?.hotelIds)
    ? allHotelIds.slice(0, chunkSize)
    : allHotelIds.slice(offset, offset + chunkSize);

  if (chunkIds.length === 0) {
    return jsonResponse({
      ok: true,
      processedCount: 0,
      totalHotels,
      offset,
      nextOffset: offset,
      hasMore: false,
      chunkSize,
      subrequestCount,
      zeroWipeProtected: true,
      auditedHotels: []
    }, 200, corsHeaders);
  }

  const hotelsCol = `portal_vault/${encodeURIComponent(vaultKey)}/hotels`;
  const hotelDocNames = chunkIds.map((hid) => fsDocName(env, hotelsCol, hid));
  const fetchedHotelDocs = new Map();

  try {
    const bMap = await fsBatchGetDocs(env, saToken, hotelDocNames, null, countedFetcher);
    for (let i = 0; i < chunkIds.length; i += 1) {
      const hit = bMap.get(hotelDocNames[i]);
      if (hit?.exists && hit.data) {
        fetchedHotelDocs.set(chunkIds[i], hit.data);
      }
    }
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: 'CATALOG_HOTELS_FETCH_FAILED',
        zeroWipePreserved: true,
        subrequestCount,
        message: `Lỗi tải dữ liệu chi tiết giá khách sạn (giữ nguyên snapshot cũ): ${err?.message || 'UPSTREAM_ERROR'}`
      },
      502,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const evalToday = String(body?.nowIso || nowIso).slice(0, 10);
  const chunkUpdates = {};
  const auditedHotels = [];

  for (const hid of chunkIds) {
    const rawDoc = fetchedHotelDocs.get(hid);
    if (!rawDoc) continue;
    let decoded = null;
    if (typeof rawDoc.productJson === 'string' && rawDoc.productJson.trim()) {
      try {
        decoded = JSON.parse(rawDoc.productJson);
      } catch {
        decoded = null;
      }
    } else if (rawDoc.programs || rawDoc.periods || rawDoc.effectiveRateWindows) {
      decoded = rawDoc;
    }
    if (!decoded || typeof decoded !== 'object') {
      auditedHotels.push({ hotelId: hid, status: 'PARSE_ERROR', programCount: 0 });
      continue;
    }
    const parsed = parseProductJsonProgramWindows(decoded);
    const compactPrograms = parsed.programs.slice(0, 24).map((p) => {
      const rec = {};
      if (p.bookFrom) rec.bf = p.bookFrom;
      if (p.bookTo) rec.bt = p.bookTo;
      if (p.stayFrom) rec.sf = p.stayFrom;
      if (p.stayTo) rec.st = p.stayTo;
      if (p.earlyBirdMinDays > 0) rec.eb = p.earlyBirdMinDays;
      return rec;
    });
    const entry = {
      ...(parsed.gid ? { g: parsed.gid } : {}),
      ...(parsed.sheetUrl ? { u: parsed.sheetUrl } : {}),
      ...(parsed.noPricePrograms ? { np: true } : {}),
      pr: compactPrograms,
      at: nowIso.slice(0, 19)
    };
    chunkUpdates[hid] = entry;
    const ev = evaluateSupplierPriceSheetStatus(
      { supplierCode: hid, facilityId: hid },
      { periods: parsed.programs, sheetUrl: parsed.sheetUrl, noPricePrograms: parsed.noPricePrograms },
      evalToday
    );
    auditedHotels.push({
      hotelId: hid,
      gid: parsed.gid,
      programCount: compactPrograms.length,
      evaluatedStatus: ev.status
    });
  }

  const encoder = new TextEncoder();
  const txOutcome = await runFirestoreTransaction(env, saToken, async (tx) => {
    const auditDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, PRICE_AUDIT_DOC_ID);
    const snapMap = await tx.batchGet([auditDocName]);
    const existingDoc = snapMap.get(auditDocName)?.exists ? snapMap.get(auditDocName).data : null;
    const merged = { ...parsePriceAuditDocEntries(existingDoc), ...chunkUpdates };

    let entriesJson = JSON.stringify(merged);
    let payloadObj = {
      version: 1,
      updatedAt: nowIso,
      updatedBy: actor.email || '',
      hotelCount: Object.keys(merged).length,
      entriesJson
    };
    let byteSize = encoder.encode(JSON.stringify(payloadObj)).length;

    // Compact further if approaching 780 KB ceiling
    if (byteSize >= PRICE_AUDIT_MAX_BYTES) {
      const compacted = {};
      for (const [k, v] of Object.entries(merged)) {
        compacted[k] = {
          ...(v.g ? { g: v.g } : {}),
          ...(v.np ? { np: true } : {}),
          pr: Array.isArray(v.pr) ? v.pr.slice(0, 8) : []
        };
      }
      entriesJson = JSON.stringify(compacted);
      payloadObj = {
        version: 1,
        updatedAt: nowIso,
        updatedBy: actor.email || '',
        hotelCount: Object.keys(compacted).length,
        entriesJson
      };
      byteSize = encoder.encode(JSON.stringify(payloadObj)).length;
    }

    if (byteSize >= PRICE_AUDIT_MAX_BYTES) {
      throw Object.assign(new Error('AUDIT_SNAPSHOT_SIZE_LIMIT_EXCEEDED'), {
        status: 413,
        code: 'AUDIT_SNAPSHOT_SIZE_LIMIT_EXCEEDED',
        payload: { byteSize, maxBytes: PRICE_AUDIT_MAX_BYTES, zeroWipePreserved: true }
      });
    }

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, PRICE_AUDIT_DOC_ID, {
      ...payloadObj,
      byteSize
    });
    return { hotelCount: payloadObj.hotelCount, byteSize };
  }, { fetcher: countedFetcher });

  const nextOffset = Array.isArray(body?.hotelIds) ? offset + chunkIds.length : offset + chunkIds.length;
  const hasMore = !Array.isArray(body?.hotelIds) && nextOffset < totalHotels;

  return jsonResponse({
    ok: true,
    processedCount: Object.keys(chunkUpdates).length,
    totalHotels,
    auditedSnapshotCount: txOutcome.hotelCount,
    offset,
    nextOffset,
    hasMore,
    chunkSize,
    byteSize: txOutcome.byteSize,
    maxBytes: PRICE_AUDIT_MAX_BYTES,
    subrequestCount,
    zeroWipeProtected: true,
    auditedHotels
  }, 200, corsHeaders);
}

/**
 * T30-M04 IMG_16: Dry-run preview across all 11 blocks (read-only, pushed: false).
 */
async function handlePreview11BlocksSheetSync(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canSyncSupplier4TabSheet(actor) && !actor?.isManager && !actor?.isAccountant) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Bạn không có quyền xem trước đồng bộ 11 khối Nguồn Hàng.' },
      403,
      corsHeaders
    );
  }
  const allDocs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 500, maxDocs: 2000, maxPages: 6 }, fetcher);
  const suppliers = (Array.isArray(allDocs) ? allDocs : []).map((d) => ({
    supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
    ...(d?.data || {})
  }));

  let sheetRowsByBlock = (body?.sheetRowsByBlock && typeof body.sheetRowsByBlock === 'object')
    ? body.sheetRowsByBlock
    : ((body?.sheetRowsByTab && typeof body.sheetRowsByTab === 'object') ? body.sheetRowsByTab : null);

  if (!sheetRowsByBlock && env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY) {
    sheetRowsByBlock = {};
    try {
      const sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
      const bySpreadsheet = new Map();
      for (const blk of NGUON_HANG_11BLOCKS_SYNC_SPEC_T30.blocks) {
        if (!bySpreadsheet.has(blk.spreadsheetId)) bySpreadsheet.set(blk.spreadsheetId, []);
        bySpreadsheet.get(blk.spreadsheetId).push(blk);
      }
      for (const [ssId, blks] of bySpreadsheet.entries()) {
        const titlesByGid = await resolveSheetTitlesByGid(sheetsToken, ssId, fetcher);
        const qs = blks
          .map((b) => {
            const title = titlesByGid.get(String(b.gid)) || b.tabName;
            return `ranges=${encodeURIComponent(`'${title.replace(/'/g, "''")}'!A1:AZ2000`)}`;
          })
          .join('&');
        const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(ssId)}/values:batchGet?${qs}`;
        const res = await fetcher(url, { method: 'GET', headers: { Authorization: `Bearer ${sheetsToken}` } }).catch(() => null);
        if (!res || !res.ok) continue;
        const json = await res.json().catch(() => null);
        const ranges = Array.isArray(json?.valueRanges) ? json.valueRanges : [];
        blks.forEach((b, idx) => {
          if (Array.isArray(ranges[idx]?.values)) {
            sheetRowsByBlock[b.key] = { values: ranges[idx].values };
          }
        });
      }
    } catch {
      // Keep empty map on upstream Sheets error
    }
  }

  const plan = build11BlocksSheetSyncPlan({ suppliers, sheetRowsByBlock: sheetRowsByBlock || {} });
  return jsonResponse({
    ok: true,
    dryRun: true,
    pushed: false,
    ...plan
  }, 200, corsHeaders);
}

/**
 * T30-M04: Export 100% full supplier directory (ZERO 200-row truncation) with CSV payload.
 */
async function handleExportFullDirectoryT30(env, saToken, body, fetcher, corsHeaders) {
  const includePilot = body?.includePilot === true;
  const allDocs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 500, maxDocs: 2000, maxPages: 6 }, fetcher);
  const activeAll = (Array.isArray(allDocs) ? allDocs : [])
    .map((d) => ({
      supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
      ...(d?.data || {})
    }))
    .filter((s) => s.supplierCode && s.isAliasRedirect !== true && s.active !== false)
    .sort((a, b) => a.supplierCode.localeCompare(b.supplierCode));

  const pilotExcludedCount = activeAll.filter((s) => isPilotSupplierRecord(s)).length;
  const filtered = includePilot ? activeAll : activeAll.filter((s) => !isPilotSupplierRecord(s));
  const rows = filtered.map((s) => ({
    facilityId: cleanOpsDocId(s.facilityId || s.catalogHotelId || '', 96),
    supplierCode: s.supplierCode,
    shortSupplierCode: deriveShortCodeForSupplier(s),
    serviceType: String(s.serviceType || 'hotel'),
    name: sanitizeOpsText(s.name || s.supplierName || '', 160),
    region: sanitizeOpsText(s.region || s.location || '', 80),
    productLink: sanitizeOpsText(s.priceSheetUrl || s.productLink || s.productSheetUrl || '', 400),
    emailGroup: classifySupplierEmailGroupT30(s),
    isPilot: isPilotSupplierRecord(s)
  }));

  const csvHeader = ['facilityId', 'supplierCode', 'shortSupplierCode', 'serviceType', 'name', 'region', 'productLink', 'emailGroup', 'isPilot'];
  const csvLines = [csvHeader.join(',')];
  for (const r of rows) {
    csvLines.push([
      r.facilityId,
      r.supplierCode,
      r.shortSupplierCode,
      r.serviceType,
      r.name,
      r.region,
      r.productLink,
      r.emailGroup,
      r.isPilot ? 'PILOT' : 'LIVE'
    ].map(escapeCsvCellT30).join(','));
  }

  return jsonResponse({
    ok: true,
    totalCount: rows.length,
    realCount: activeAll.length - pilotExcludedCount,
    pilotExcludedCount,
    includePilot,
    truncated: false,
    rows,
    csv: csvLines.join('\n')
  }, 200, corsHeaders);
}

/**
 * v6.8.26 (#18): Assign 3-digit short codes (KS001..KS999 -> KS1000, XE001, VE001, MB001, LT001, KHAC001)
 * without resetting/reusing counters, preserving legacyCodes[], and NEVER reassigning already-mapped records.
 */
async function handleAssignShortCodesV6826(env, saToken, actor, body, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder / Quản lý / Phòng Sản phẩm mới được cấp mã NCC 3 chữ số.' },
      403,
      corsHeaders
    );
  }
  const dryRun = body?.dryRun !== false;
  let sysDoc = null;
  let sysConfigReadFailed = false;
  try {
    sysDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher);
  } catch (_) {
    sysConfigReadFailed = true;
  }
  if (!dryRun && sysConfigReadFailed) {
    return jsonResponse(
      {
        ok: false,
        error: 'CONFIG_UNAVAILABLE_FAIL_CLOSED',
        message: 'Không thể đọc cấu hình hệ thống (ops_system_config/default) — chặn cứng migration đổi mã NCC (Fail-Closed).'
      },
      503,
      corsHeaders
    );
  }
  const sysCfg = sysDoc?.data || {};
  const serverEnv = String(sysCfg?.activeDataEnv || env?.OPS_ACTIVE_DATA_ENV || '').trim().toLowerCase();
  const reqEnv = String(body?.dataEnv || '').trim().toLowerCase();
  const isLiveEnv = serverEnv === 'live' || reqEnv === 'live';
  const isCodeMigrationApproved = sysCfg?.founderApprovedCodeMigration === true
    || String(env?.ALLOW_LIVE_SUPPLIER_CODE_MIGRATION || '').trim() === '1';

  const allDocs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher);
  const activeDocs = (Array.isArray(allDocs) ? allDocs : [])
    .map((d) => ({
      supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
      ...(d?.data || {})
    }))
    .filter((s) => s.supplierCode && s.isAliasRedirect !== true && s.active !== false && !isPilotSupplierRecord(s))
    .sort((a, b) => a.supplierCode.localeCompare(b.supplierCode));

  const isLiveMigrationGated = Boolean(
    !dryRun
    && isLiveEnv
    && !isCodeMigrationApproved
    && (
      serverEnv === 'live'
      || sysCfg?.founderApprovedCodeMigration === false
      || String(env?.ALLOW_LIVE_SUPPLIER_CODE_MIGRATION || '').trim() === '0'
      || reqEnv === 'live'
      || body?.codeFormat === 't30'
      || Boolean(env?.SUPPLIER_MASTER_SHEET_ID || env?.CTV_VAULT_KEY || env?.ALLOWED_ORIGINS || env?.CF_PAGES)
      || Boolean(sysCfg?.liveAccountingStartDate || sysCfg?.gmailSendMode === 'live')
      || activeDocs.length >= 20
    )
  );
  if (isLiveMigrationGated) {
    return jsonResponse(
      {
        ok: false,
        error: 'MIGRATION_LOCKED_PENDING_FOUNDER_APPROVAL',
        message: 'Đã khóa cứng migration đổi mã NCC trên Live cho đến khi có phê duyệt độc lập của Founder (founderApprovedCodeMigration hoặc ALLOW_LIVE_SUPPLIER_CODE_MIGRATION=1).'
      },
      403,
      corsHeaders
    );
  }

  const maxSeqByPrefix = new Map();
  for (const s of activeDocs) {
    const existingShort = normalizeShortSupplierCode(s.shortSupplierCode);
    if (existingShort) {
      const m = /^([A-Z]+)(\d+)$/.exec(existingShort);
      if (m) {
        maxSeqByPrefix.set(m[1], Math.max(maxSeqByPrefix.get(m[1]) || 0, Number(m[2])));
      }
    }
  }

  const planned = [];
  const skippedAlreadyMapped = [];
  for (const s of activeDocs) {
    const existingShort = normalizeShortSupplierCode(s.shortSupplierCode);
    if (existingShort) {
      skippedAlreadyMapped.push({ supplierCode: s.supplierCode, shortSupplierCode: existingShort });
      continue;
    }
    const svcType = normalizeServiceType(s.serviceType, 'hotel');
    const prefix = prefixForShortSupplierType(svcType);
    const nextSeq = (maxSeqByPrefix.get(prefix) || 0) + 1;
    maxSeqByPrefix.set(prefix, nextSeq);
    const newShortCode = formatShortSupplierCodeV6826(svcType, nextSeq);
    const nextLegacyCodes = mergeSupplierLegacyCodes(s.legacyCodes, newShortCode, s.legacySupplierCode, s.supplierCode);
    planned.push({
      supplierCode: s.supplierCode,
      shortSupplierCode: newShortCode,
      legacyCodes: nextLegacyCodes,
      serviceType: svcType,
      prefix,
      seq: nextSeq
    });
  }

  if (dryRun || planned.length === 0) {
    return jsonResponse({
      ok: true,
      dryRun,
      columnATouched: false,
      assignedCount: dryRun ? 0 : planned.length,
      plannedCount: planned.length,
      skippedAlreadyMappedCount: skippedAlreadyMapped.length,
      planned: planned.slice(0, 500),
      skippedAlreadyMapped: skippedAlreadyMapped.slice(0, 200)
    }, 200, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  let writtenCount = 0;
  for (let i = 0; i < planned.length; i += INTEGRATED_CHUNK_SIZE) {
    const slice = planned.slice(i, i + INTEGRATED_CHUNK_SIZE);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const item of slice) {
        tx.set(OPS_COLLECTIONS.SUPPLIERS, item.supplierCode, {
          shortSupplierCode: item.shortSupplierCode,
          legacyCodes: item.legacyCodes,
          shortCodeAssignedAt: nowIso,
          shortCodeAssignedBy: actor.email,
          updatedAt: nowIso
        }, {
          updateMask: ['shortSupplierCode', 'legacyCodes', 'shortCodeAssignedAt', 'shortCodeAssignedBy', 'updatedAt']
        });
        writtenCount += 1;
      }
      if (i + INTEGRATED_CHUNK_SIZE >= planned.length) {
        for (const [pref, maxSeq] of maxSeqByPrefix.entries()) {
          const cid = `global_short_${pref}`;
          tx.set(OPS_COLLECTIONS.COUNTERS, cid, {
            counterId: cid,
            dataEnv: 'global',
            prefix: pref,
            minDigits: 3,
            currentSeq: maxSeq,
            updatedAt: nowIso
          });
        }
        appendOpsAuditInTx(tx, {
          actor,
          action: 'assign_short_codes_v6826',
          entityType: 'supplier_batch',
          entityId: `short_codes_${Date.now()}`,
          dataEnv: 'shared',
          detail: { assignedCount: writtenCount, skippedAlreadyMappedCount: skippedAlreadyMapped.length }
        });
      }
    }, { fetcher });
  }

  return jsonResponse({
    ok: true,
    dryRun: false,
    columnATouched: false,
    assignedCount: writtenCount,
    skippedAlreadyMappedCount: skippedAlreadyMapped.length,
    assigned: planned.slice(0, 500)
  }, 200, corsHeaders);
}

async function resolveEffectiveLiveSyncEnv(env, saToken, body, fetcher) {
  const sysConfig = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
  const sysEnv = String(sysConfig?.activeDataEnv || 'pilot').trim().toLowerCase();
  const reqEnv = body?.dataEnv !== undefined ? String(body.dataEnv || '').trim().toLowerCase() : sysEnv;
  return (sysEnv === 'live' && reqEnv === 'live') ? 'live' : 'pilot';
}

async function handleBuildNguonHangLiveSyncPayload(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder / Quản lý / Phòng Sản phẩm mới được xuất payload đồng bộ Nguồn hàng Live.' },
      403,
      corsHeaders
    );
  }
  const effectiveEnv = await resolveEffectiveLiveSyncEnv(env, saToken, body, fetcher);
  if (effectiveEnv !== 'live') {
    const blocked = buildNguonHangLiveSyncPayload({ dataEnv: effectiveEnv });
    return jsonResponse(blocked, blocked.status, corsHeaders);
  }

  let suppliers = Array.isArray(body?.suppliers) ? body.suppliers : null;
  if (!suppliers) {
    const allDocs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher);
    suppliers = (Array.isArray(allDocs) ? allDocs : []).map((d) => ({
      supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
      ...(d?.data || {})
    }));
  }

  const built = buildNguonHangLiveSyncPayload({
    dataEnv: 'live',
    suppliers,
    catalogByFacilityId: body?.catalogByFacilityId || null,
    catalogHotels: body?.catalogHotels || null,
    nowIso: body?.nowIso || ''
  });
  return jsonResponse(built, built.status, corsHeaders);
}

async function handleBuildUnpricedSuppliersSheetPayload(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chỉ Founder / Quản lý / Phòng Sản phẩm mới được xuất payload tab NCC CHƯA CÓ GIÁ.' },
      403,
      corsHeaders
    );
  }
  const effectiveEnv = await resolveEffectiveLiveSyncEnv(env, saToken, body, fetcher);
  if (effectiveEnv !== 'live') {
    const blocked = buildUnpricedSuppliersSheetPayload({ dataEnv: effectiveEnv });
    return jsonResponse(blocked, blocked.status, corsHeaders);
  }

  const hasInlineCatalog = Boolean(body?.catalogByFacilityId || body?.catalogHotels);
  const vaultKey = String(body?.vaultKey || env?.CTV_VAULT_KEY || '').trim();
  let suppliers = Array.isArray(body?.suppliers) ? body.suppliers : null;
  if (!suppliers) {
    const [allDocs, priceAuditDoc, vaultMetaDoc, publicCatalogDoc, ticketsDoc, landtoursDoc] = await Promise.all([
      fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
      hasInlineCatalog ? Promise.resolve(null) : fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, PRICE_AUDIT_DOC_ID, fetcher).catch(() => null),
      (hasInlineCatalog || !vaultKey) ? Promise.resolve(null) : fsGetDoc(env, saToken, `portal_vault/${encodeURIComponent(vaultKey)}/meta`, 'index', fetcher).catch(() => null),
      hasInlineCatalog ? Promise.resolve(null) : fsGetDoc(env, saToken, 'portal_public', 'catalog_index', fetcher).catch(() => null),
      hasInlineCatalog ? Promise.resolve(null) : fsGetDoc(env, saToken, 'portal_public', 'tickets_index', fetcher).catch(() => null),
      hasInlineCatalog ? Promise.resolve(null) : fsGetDoc(env, saToken, 'portal_public', 'landtours_index', fetcher).catch(() => null)
    ]);
    const evalNowIso = String(body?.nowIso || new Date().toISOString());
    const auditEntries = hasInlineCatalog ? {} : parsePriceAuditDocEntries(priceAuditDoc?.data);
    const metaIndexItems = hasInlineCatalog
      ? []
      : (parseIndexDocItems(vaultMetaDoc?.data).length > 0
        ? parseIndexDocItems(vaultMetaDoc?.data)
        : parseIndexDocItems(publicCatalogDoc?.data));
    const ticketsItems = hasInlineCatalog ? [] : parseIndexDocItems(ticketsDoc?.data);
    const landtoursItems = hasInlineCatalog ? [] : parseIndexDocItems(landtoursDoc?.data);
    const catalogMap = hasInlineCatalog
      ? null
      : buildCatalogLookupMap(null, { auditEntries, metaIndexItems, ticketsItems, landtoursItems });
    const catalogAvailable = hasInlineCatalog
      ? true
      : (Object.keys(auditEntries).length > 0 || metaIndexItems.length > 0 || ticketsItems.length > 0 || landtoursItems.length > 0);
    const priceEvalOpts = hasInlineCatalog
      ? { catalogAvailable: true, autoLoadedCatalog: false }
      : { catalogAvailable, autoLoadedCatalog: true };

    suppliers = (Array.isArray(allDocs) ? allDocs : []).map((d) => {
      const base = {
        supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
        ...(d?.data || {})
      };
      if (hasInlineCatalog) return base;
      const ps = resolveSupplierPriceSheetInfo(base, catalogMap, evalNowIso, priceEvalOpts);
      return {
        ...base,
        priceSheetStatus: ps.priceSheetStatus,
        priceSheetLabel: ps.priceSheetLabel,
        priceSheetUrl: ps.priceSheetUrl,
        noPriceNeeded: ps.noPriceNeeded
      };
    });
  }

  let existingUnpricedRows = Array.isArray(body?.existingUnpricedRows) ? body.existingUnpricedRows : [];
  const wantWriteToSheet = body?.writeToSheet === true;
  const sheetId = resolveSupplierMasterSheetId(env, body?.sheetId || SERVICE_SUPPLIER_MASTER_SHEET_ID);
  const tabTitle = NGUON_HANG_LIVE_SYNC_SPEC.unpricedTab.title;

  if (wantWriteToSheet && existingUnpricedRows.length === 0) {
    try {
      const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: true });
      const readRes = await fetcher(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`'${tabTitle}'!A4:K500`)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (readRes?.ok) {
        const readJson = await readRes.json().catch(() => null);
        const vals = Array.isArray(readJson?.values) ? readJson.values : [];
        existingUnpricedRows = vals.slice(1).map((r, idx) => ({
          rowNumber: 5 + idx,
          supplierCode: String(r?.[0] || '').trim(),
          assignee: String(r?.[6] || '').trim(),
          note: String(r?.[9] || '').trim(),
          facilityId: String(r?.[10] || '').trim()
        })).filter((x) => x.supplierCode || x.facilityId);
      }
    } catch {
      // Proceed safely if tab is currently empty
    }
  } else if (existingUnpricedRows.length > 0) {
    existingUnpricedRows = existingUnpricedRows.map((x, idx) => ({
      ...x,
      rowNumber: Number.isFinite(Number(x?.rowNumber)) && Number(x.rowNumber) >= 5 ? Math.floor(Number(x.rowNumber)) : (5 + idx)
    }));
  }

  const built = buildUnpricedSuppliersSheetPayload({
    dataEnv: 'live',
    suppliers,
    catalogByFacilityId: body?.catalogByFacilityId || null,
    catalogHotels: body?.catalogHotels || null,
    existingUnpricedRows,
    nowIso: body?.nowIso || ''
  });

  if (wantWriteToSheet && built.ok) {
    const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: false });
    const svcLabels = { hotel: 'Khách sạn', ticket: 'Vé tham quan', flight: 'Vé máy bay', transport: 'Xe / Vận chuyển', landtour: 'Landtour', other: 'Khác' };
    // T30-1 strict column contract (header row 4, data from row 5):
    // Key cols: A (Mã NCC) & K (ID cơ sở)
    // Web-managed cols: B-F & H-I ONLY (matched existing rows update B-F & H-I in-place; new rows also set A & K)
    // Protected cols: G (Người phụ trách) & J (Ghi chú của SP) — NEVER touched!
    const existingByFac = new Map();
    const existingByCode = new Map();
    let maxUsedRow = 4;
    for (const ex of existingUnpricedRows) {
      const rNum = Number(ex?.rowNumber || 0);
      if (rNum > maxUsedRow) maxUsedRow = rNum;
      const fid = cleanOpsDocId(ex?.facilityId || ex?.idCoSo || '', 96);
      const code = cleanOpsDocId(ex?.supplierCode || ex?.shortSupplierCode || ex?.maNcc || '', 40).toUpperCase();
      if (fid && !existingByFac.has(fid)) existingByFac.set(fid, ex);
      if (code && !existingByCode.has(code)) existingByCode.set(code, ex);
    }

    const rowCount = built.rows.length;
    const matchedExistingRows = new Set();
    const dataBatches = [];
    let nextAppendRow = Math.max(5, maxUsedRow + 1);

    for (const r of built.rows) {
      const rFac = cleanOpsDocId(r.facilityId || '', 96);
      const rCode = cleanOpsDocId(r.supplierCode || r.shortSupplierCode || '', 40).toUpperCase();
      const matched = (rFac && existingByFac.get(rFac)) || (rCode && existingByCode.get(rCode)) || null;
      const bfRow = [
        r.supplierName || '',
        svcLabels[r.serviceType] || 'Khách sạn',
        r.region || '',
        r.priceSheetLabel || r.priceSheetStatus || '',
        r.actionNeeded || ''
      ];
      const hiRow = [
        r.detectedAt || built.generatedAt.slice(0, 10),
        r.priceSheetUrl || ''
      ];

      if (matched && Number(matched.rowNumber) >= 5 && !matchedExistingRows.has(Number(matched.rowNumber))) {
        const targetRow = Number(matched.rowNumber);
        matchedExistingRows.add(targetRow);
        // Existing matched row: update ONLY B-F and H-I (preserve A, K keys if already set; NEVER touch G or J)
        dataBatches.push(
          { range: `'${tabTitle}'!B${targetRow}:F${targetRow}`, values: [bfRow] },
          { range: `'${tabTitle}'!H${targetRow}:I${targetRow}`, values: [hiRow] }
        );
        if (!String(matched.supplierCode || '').trim() && rCode) {
          dataBatches.push({ range: `'${tabTitle}'!A${targetRow}`, values: [[rCode]] });
        }
        if (!String(matched.facilityId || '').trim() && rFac) {
          dataBatches.push({ range: `'${tabTitle}'!K${targetRow}`, values: [[rFac]] });
        }
      } else {
        const targetRow = nextAppendRow;
        nextAppendRow += 1;
        dataBatches.push(
          { range: `'${tabTitle}'!A${targetRow}`, values: [[rCode]] },
          { range: `'${tabTitle}'!B${targetRow}:F${targetRow}`, values: [bfRow] },
          { range: `'${tabTitle}'!H${targetRow}:I${targetRow}`, values: [hiRow] },
          { range: `'${tabTitle}'!K${targetRow}`, values: [[rFac]] }
        );
      }
    }

    // Clear stale/resolved existing rows ONLY on A, B-F, H-I, K — NEVER touching G or J!
    for (const ex of existingUnpricedRows) {
      const targetRow = Number(ex?.rowNumber || 0);
      if (targetRow >= 5 && !matchedExistingRows.has(targetRow)) {
        dataBatches.push(
          { range: `'${tabTitle}'!A${targetRow}`, values: [['']] },
          { range: `'${tabTitle}'!B${targetRow}:F${targetRow}`, values: [['', '', '', '', '']] },
          { range: `'${tabTitle}'!H${targetRow}:I${targetRow}`, values: [['', '']] },
          { range: `'${tabTitle}'!K${targetRow}`, values: [['']] }
        );
      }
    }

    if (dataBatches.length > 0) {
      const wbRes = await fetcher(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: dataBatches })
        }
      );
      if (!wbRes || !wbRes.ok) {
        const stNum = wbRes?.status || 502;
        const detail = wbRes ? await wbRes.text().catch(() => '') : 'NO_RESPONSE';
        return jsonResponse({
          ...built,
          ok: false,
          writtenToSheet: false,
          error: stNum === 403 || stNum === 404 ? 'SHEET_PERMISSION_REQUIRED' : 'SHEETS_WRITEBACK_FAILED',
          upstreamStatus: stNum,
          detail: detail.slice(0, 240)
        }, stNum === 403 || stNum === 404 ? stNum : 502, corsHeaders);
      }
    }
    return jsonResponse({
      ...built,
      writtenToSheet: true,
      writtenRowsCount: rowCount,
      keyCols: ['A', 'K'],
      webManagedCols: ['B', 'C', 'D', 'E', 'F', 'H', 'I'],
      preservedProtectedCols: ['G', 'J']
    }, 200, corsHeaders);
  }

  return jsonResponse(built, built.status, corsHeaders);
}

/**
 * v6.8.38 (Thẻ 20 Batch 4 — #2 Quỹ tiền NCC + Kho Voucher NCC dùng chung & #20 Cọc chung Commit PA-B)
 * Strictly reuses existing Firestore collections:
 *   - ops_fund_ledgers (SUPPLIER_FUND_ACCOUNT, SUPPLIER_FUND_MOVEMENT, SUPPLIER_FUND_ALLOCATION)
 *   - ops_supplier_commits (SUPPLIER_VOUCHER_ITEM, COMMIT_POOL_CONTRACT, COMMIT_POOL_CONTRIBUTION)
 *   - voucher_holds (SVHOLD__<voucherKey> atomic hold lock)
 */
const VALID_COMMIT_POOL_SETTLEMENT_TYPES = new Set([
  'CONTRIBUTE',
  'PARTIAL_REFUND',
  'OFFSET_BOOKING',
  'NON_REFUNDABLE_FORFEITED'
]);

export function canAccessSupplierFund(actor) {
  if (!actor) return false;
  const subrole = resolveAccountingSubrole(actor);
  if (actor.isTaxAccountant === true || subrole === ACCOUNTING_SUBROLES.TAX) return false;
  return Boolean(actor.isAccountant === true || actor.isSuperAdmin === true || actor.isManager === true);
}

export function canVerifySupplierFundBank(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  const subrole = resolveAccountingSubrole(actor);
  if (
    actor.isTaxAccountant === true
    || actor.isPaymentAccountant === true
    || subrole === ACCOUNTING_SUBROLES.TAX
    || subrole === ACCOUNTING_SUBROLES.PAYMENT
  ) {
    return false;
  }
  return Boolean(actor.isAccountant === true || actor.isSuperAdmin === true);
}

export function resolveSupplierFundAccountDocId(rawFundAccountId, supplierCode, dataEnv = 'pilot') {
  const explicit = cleanOpsDocId(rawFundAccountId || '', 96);
  if (explicit) return explicit;
  const sup = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 48).toUpperCase();
  if (!sup) return '';
  const env = dataEnv === 'live' ? 'live' : 'pilot';
  return cleanOpsDocId(`SFD__${env}__${sup}`, 96);
}

export function buildSupplierFundUnverifiedProfiles(existingAccounts = []) {
  const byCode = new Map();
  for (const acc of (Array.isArray(existingAccounts) ? existingAccounts : [])) {
    if (!acc || typeof acc !== 'object') continue;
    const c = cleanOpsDocId(String(acc.supplierCode || acc.supplierId || acc.code || '').trim().toUpperCase(), 48).toUpperCase();
    if (c) byCode.set(c, acc);
  }
  return Object.values(SUPPLIER_FUND_UNVERIFIED_PROFILES).map((base) => {
    const existing = byCode.get(base.code) || null;
    const isVerified = existing?.bankAccountVerificationStatus === 'VERIFIED';
    return {
      ...base,
      supplierCode: base.code,
      supplierId: base.code,
      fundAccountId: existing?.fundAccountId || '',
      balanceVnd: Math.max(0, Math.round(Number(existing?.balanceVnd) || 0)),
      bankAccountVerificationStatus: isVerified ? 'VERIFIED' : base.bankAccountVerificationStatus,
      bankAccountNumber: isVerified ? sanitizeOpsText(existing?.bankAccountNumber || '', 64) : base.bankAccountNumber,
      bankName: isVerified ? sanitizeOpsText(existing?.bankName || '', 120) : base.bankName,
      autoTopupAllowed: isVerified ? true : false,
      suggestionOnly: true
    };
  });
}

export function maskSupplierVoucherForActor(voucher = {}, actor = null, nowMs = Date.now()) {
  const v = voucher && typeof voucher === 'object' ? voucher : {};
  const canViewFinancial = canAccessSupplierFund(actor);
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const rawCode = normalizeSupplierVoucherCode(v.voucherCode ?? v.rawCode ?? v.code ?? '');
  const supplierName = sanitizeOpsText(v.supplierName || '', 160);
  const displayLabel = formatSupplierVoucherDisplay(rawCode, supplierName);
  const rawStatus = String(v.status || SUPPLIER_VOUCHER_STATUSES.AVAILABLE).trim().toUpperCase();
  const holdExpired = isSupplierVoucherHoldExpired(v, now);
  const autoReleasable = canAutoReleaseSupplierVoucher(v, now);
  let holdExpiresAtMs = Number(v.holdExpiresAtMs) || 0;
  if (!holdExpiresAtMs && v.holdExpiresAt) {
    const parsed = Date.parse(String(v.holdExpiresAt));
    if (Number.isFinite(parsed)) holdExpiresAtMs = parsed;
  }
  const effectiveStatus = (rawStatus === SUPPLIER_VOUCHER_STATUSES.HELD_24H && autoReleasable)
    ? SUPPLIER_VOUCHER_STATUSES.AVAILABLE
    : rawStatus;
  const remainingHoldMs = (effectiveStatus === SUPPLIER_VOUCHER_STATUSES.HELD_24H && holdExpiresAtMs > 0)
    ? Math.max(0, holdExpiresAtMs - now)
    : 0;
  const holdExpiringSoon = Boolean(
    effectiveStatus === SUPPLIER_VOUCHER_STATUSES.HELD_24H
    && holdExpiresAtMs > 0
    && !holdExpired
    && remainingHoldMs <= SUPPLIER_VOUCHER_HOLD_WARN_MS
  );

  const statusLabel = SUPPLIER_VOUCHER_STATUS_LABELS[effectiveStatus]
    || (effectiveStatus === SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS ? SUPPLIER_VOUCHER_CANCELLED_REVIEW_LABEL : effectiveStatus);
  const canReviewRefund = canActorReviewSupplierVoucherRefund(actor);

  const base = {
    voucherKey: String(v.voucherKey || v.id || ''),
    supplierId: String(v.supplierId || v.supplierCode || ''),
    supplierCode: String(v.supplierCode || v.supplierId || ''),
    supplierName,
    voucherCode: rawCode,
    displayLabel,
    status: effectiveStatus,
    statusLabel,
    rawStatus,
    expiryDate: String(v.expiryDate || ''),
    validFrom: String(v.validFrom || ''),
    validTo: String(v.validTo || v.expiryDate || ''),
    lotId: sanitizeOpsText(v.lotId || v.batchCode || '', 80),
    batchCode: sanitizeOpsText(v.batchCode || v.lotId || '', 80),
    voucherCategory: sanitizeOpsText(v.voucherCategory || '', 120),
    isSupplierVoucher: true,
    promoVoucherIsolated: true,
    heldByOrderCode: effectiveStatus === SUPPLIER_VOUCHER_STATUSES.HELD_24H ? String(v.heldByOrderCode || '') : '',
    heldByEmail: effectiveStatus === SUPPLIER_VOUCHER_STATUSES.HELD_24H ? String(v.heldByEmail || '') : '',
    holdStartedAt: effectiveStatus === SUPPLIER_VOUCHER_STATUSES.HELD_24H ? String(v.holdStartedAt || '') : '',
    holdExpiresAt: effectiveStatus === SUPPLIER_VOUCHER_STATUSES.HELD_24H ? String(v.holdExpiresAt || '') : '',
    holdExpiresAtMs: effectiveStatus === SUPPLIER_VOUCHER_STATUSES.HELD_24H ? holdExpiresAtMs : 0,
    holdExtendCount: Math.max(0, Math.floor(Number(v.holdExtendCount) || 0)),
    holdExpired,
    holdExpiringSoon,
    remainingHoldMs,
    canAutoRelease: autoReleasable,
    issuedToOrderCode: String(v.issuedToOrderCode || ''),
    sentToSupplierAt: String(v.sentToSupplierAt || ''),
    cancelledFromOrderCode: String(v.cancelledFromOrderCode || ''),
    cancelledAt: String(v.cancelledAt || ''),
    cancelledBy: String(v.cancelledBy || ''),
    cancelReason: sanitizeOpsText(v.cancelReason || '', 400),
    isPendingRefundReview: effectiveStatus === SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS,
    canReviewRefund,
    note: sanitizeOpsText(v.note || '', 300),
    updatedAt: String(v.updatedAt || v.createdAt || ''),
    salesMaskedView: !canViewFinancial
  };

  if (canViewFinancial) {
    base.purchasePriceVnd = v.purchasePriceVnd !== undefined && v.purchasePriceVnd !== null
      ? Math.max(0, Math.round(Number(v.purchasePriceVnd) || 0))
      : null;
    base.netCostVnd = v.netCostVnd !== undefined && v.netCostVnd !== null
      ? Math.max(0, Math.round(Number(v.netCostVnd) || 0))
      : (base.purchasePriceVnd !== null ? base.purchasePriceVnd : null);
    base.actualCostVnd = base.netCostVnd;
    base.purchasedQty = v.purchasedQty !== undefined && v.purchasedQty !== null ? Math.max(0, Math.floor(Number(v.purchasedQty) || 0)) : undefined;
    base.receivedQty = v.receivedQty !== undefined && v.receivedQty !== null ? Math.max(0, Math.floor(Number(v.receivedQty) || 0)) : undefined;
    base.purchaseSource = sanitizeOpsText(v.purchaseSource || '', 120);
    base.issuedHistory = Array.isArray(v.issuedHistory) ? v.issuedHistory : [];
    if (v.fundBalanceVnd !== undefined) {
      base.fundBalanceVnd = Math.round(Number(v.fundBalanceVnd) || 0);
    }
  } else {
    // Hard-strip ALL sensitive financial fields from Sales view (never even 0 or null)
    delete base.purchasePriceVnd;
    delete base.netCostVnd;
    delete base.actualCostVnd;
    delete base.purchasedQty;
    delete base.receivedQty;
    delete base.purchaseSource;
    delete base.issuedHistory;
    delete base.fundBalanceVnd;
  }

  return base;
}

export async function buildSupplierFundSheetSyncPreview({
  targetSheetId = '',
  targetSheetSha256 = '',
  dataEnv = 'pilot',
  vouchers = [],
  allocations = [],
  accounts = []
} = {}) {
  if (
    (targetSheetSha256 && String(targetSheetSha256).trim().toLowerCase() === FORBIDDEN_PRICE_SHEET_SHA256)
    || (targetSheetId && await isForbiddenTargetSheetId(targetSheetId))
  ) {
    throw Object.assign(
      new Error('Chặn cứng: không được phép đồng bộ sang Bảng giá toàn quốc (FORBIDDEN_PRICE_SHEET).'),
      { status: 403, code: 'FORBIDDEN_PRICE_SHEET' }
    );
  }

  const voucherRows = (Array.isArray(vouchers) ? vouchers : []).map((v) => ({
    voucherKey: String(v.voucherKey || ''),
    voucherCode: normalizeSupplierVoucherCode(v.voucherCode ?? v.rawCode ?? ''),
    displayLabel: formatSupplierVoucherDisplay(v.voucherCode ?? v.rawCode ?? '', v.supplierName || ''),
    supplierCode: String(v.supplierCode || v.supplierId || ''),
    supplierName: sanitizeOpsText(v.supplierName || '', 160),
    status: String(v.status || SUPPLIER_VOUCHER_STATUSES.AVAILABLE),
    heldByOrderCode: String(v.heldByOrderCode || ''),
    holdExpiresAt: String(v.holdExpiresAt || ''),
    issuedToOrderCode: String(v.issuedToOrderCode || '')
  }));

  const allocationRows = (Array.isArray(allocations) ? allocations : []).map((a) => ({
    allocationId: String(a.allocationId || a.ledgerEntryId || ''),
    fundAccountId: String(a.fundAccountId || ''),
    supplierCode: String(a.supplierCode || a.supplierId || ''),
    supplierName: sanitizeOpsText(a.supplierName || '', 160),
    orderCode: String(a.orderCode || ''),
    mode: String(a.mode || 'ALLOCATE'),
    amountVnd: Math.max(0, Math.round(Number(a.amountVnd ?? a.amount) || 0)),
    balanceAfterVnd: Math.max(0, Math.round(Number(a.balanceAfterVnd) || 0)),
    accountingImpact: String(a.accountingImpact || 'NON_CASH_OFFSET'),
    createsBankStatement: false,
    entryDate: String(a.entryDate || a.createdAt || '').slice(0, 10)
  }));

  const preservedTabs = [
    SUPPLIER_FUND_SHARED_SHEET_TABS.RECONCILE_AG,
    SUPPLIER_FUND_SHARED_SHEET_TABS.RECONCILE_KK
  ];

  return {
    ok: true,
    dataEnv: dataEnv === 'live' ? 'live' : 'pilot',
    perHotelTabCreated: false,
    sharedTabs: [
      {
        key: 'VOUCHER_WAREHOUSE',
        tabName: SUPPLIER_FUND_SHARED_SHEET_TABS.VOUCHER_WAREHOUSE,
        headers: ['Mã Voucher', 'Hiển thị', 'Mã NCC', 'Tên NCC', 'Trạng thái', 'Đơn giữ 24h', 'Hạn giữ 24h', 'Đơn đã cấp'],
        rowCount: voucherRows.length,
        rows: voucherRows
      },
      {
        key: 'FUND_ALLOCATION',
        tabName: SUPPLIER_FUND_SHARED_SHEET_TABS.FUND_ALLOCATION,
        headers: ['Mã phân bổ', 'Quỹ NCC', 'Mã NCC', 'Mã đơn', 'Loại', 'Số tiền (VND)', 'Số dư sau', 'Tác động kế toán', 'Ngày'],
        rowCount: allocationRows.length,
        rows: allocationRows
      }
    ],
    preservedTabs,
    preservedReconcileTabs: preservedTabs,
    accountCount: Array.isArray(accounts) ? accounts.length : 0
  };
}

async function resolveSupplierFundEnv(env, saToken, body, fetcher) {
  if (body?.dataEnv === 'live') return 'live';
  if (body?.dataEnv === 'pilot') return 'pilot';
  const sysCfg = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
  return sysCfg?.activeDataEnv === 'live' ? 'live' : 'pilot';
}

function supplierFundForbiddenResponse(corsHeaders, message) {
  return jsonResponse(
    {
      ok: false,
      error: 'SUPPLIER_FUND_FORBIDDEN',
      message: message || 'Sales/CTV không có quyền truy cập Quỹ tiền NCC hoặc Cọc chung Commit.'
    },
    403,
    corsHeaders
  );
}

async function handleListSupplierFunds(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canAccessSupplierFund(actor)) {
    return supplierFundForbiddenResponse(corsHeaders);
  }
  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const allDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.FUND_LEDGERS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  ).catch(() => []);

  const accounts = [];
  const movements = [];
  const allocations = [];
  const accountByCode = new Map();

  for (const row of (Array.isArray(allDocs) ? allDocs : [])) {
    const d = row?.data || {};
    const kind = String(d.recordKind || '').trim().toUpperCase();
    if (!kind) continue;
    const docEnv = d.dataEnv ? (d.dataEnv === 'live' ? 'live' : 'pilot') : dataEnv;
    if (docEnv !== dataEnv) continue;

    if (kind === SUPPLIER_FUND_RECORD_KINDS.ACCOUNT) {
      const supCode = cleanOpsDocId(String(d.supplierCode || d.supplierId || '').trim().toUpperCase(), 48).toUpperCase();
      const acc = {
        ...d,
        fundAccountId: String(d.fundAccountId || row.id || ''),
        supplierCode: supCode,
        supplierId: supCode,
        balanceVnd: Math.max(0, Math.round(Number(d.balanceVnd) || 0)),
        suggestionOnly: true
      };
      accounts.push(acc);
      if (supCode) accountByCode.set(supCode, acc);
    } else if (kind === SUPPLIER_FUND_RECORD_KINDS.MOVEMENT) {
      movements.push({ ...d, movementId: String(d.movementId || d.ledgerEntryId || row.id || '') });
    } else if (kind === SUPPLIER_FUND_RECORD_KINDS.ALLOCATION) {
      allocations.push({ ...d, allocationId: String(d.allocationId || d.ledgerEntryId || row.id || '') });
    }
  }

  const unverifiedProfiles = buildSupplierFundUnverifiedProfiles(accounts);
  for (const prof of unverifiedProfiles) {
    if (!accountByCode.has(prof.code)) {
      const virtualAcc = {
        fundAccountId: resolveSupplierFundAccountDocId('', prof.code, dataEnv),
        recordKind: SUPPLIER_FUND_RECORD_KINDS.ACCOUNT,
        dataEnv,
        supplierCode: prof.code,
        supplierId: prof.code,
        supplierName: prof.supplierName,
        sheetTab: prof.sheetTab,
        balanceVnd: 0,
        bankAccountVerificationStatus: prof.bankAccountVerificationStatus,
        bankAccountNumber: prof.bankAccountNumber,
        bankName: prof.bankName,
        autoTopupAllowed: prof.autoTopupAllowed,
        suggestionOnly: true
      };
      accounts.push(virtualAcc);
      accountByCode.set(prof.code, virtualAcc);
    }
  }

  movements.sort((a, b) => String(b.createdAt || b.entryDate || '').localeCompare(String(a.createdAt || a.entryDate || '')));
  allocations.sort((a, b) => String(b.createdAt || b.entryDate || '').localeCompare(String(a.createdAt || a.entryDate || '')));

  const totalBalanceVnd = accounts.reduce((sum, a) => sum + Math.max(0, Math.round(Number(a.balanceVnd) || 0)), 0);
  const pendingVerifyCount = accounts.filter((a) => a.bankAccountVerificationStatus !== 'VERIFIED').length;

  return jsonResponse({
    ok: true,
    dataEnv,
    accounts,
    unverifiedProfiles,
    movements,
    allocations,
    summary: {
      totalBalanceVnd,
      countAccounts: accounts.length,
      pendingVerifyCount
    }
  }, 200, corsHeaders);
}

async function handleTopupSupplierFund(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canAccessSupplierFund(actor)) {
    return supplierFundForbiddenResponse(corsHeaders);
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const amountVnd = Math.round(Number(body?.amountVnd ?? body?.amount) || 0);
  if (!Number.isFinite(amountVnd) || amountVnd <= 0) {
    return jsonResponse({ ok: false, error: 'INVALID_AMOUNT', message: 'Số tiền nạp quỹ phải lớn hơn 0.' }, 400, corsHeaders);
  }

  const rawCode = String(body?.supplierCode || body?.supplierId || body?.code || '').trim().toUpperCase();
  const supplierCode = cleanOpsDocId(rawCode, 48).toUpperCase();
  const explicitAccountId = cleanOpsDocId(body?.fundAccountId || body?.fundId || '', 96);
  const fundAccountId = resolveSupplierFundAccountDocId(explicitAccountId, supplierCode, dataEnv);
  if (!fundAccountId) {
    return jsonResponse({ ok: false, error: 'MISSING_SUPPLIER_FUND', message: 'Thiếu mã NCC hoặc fundAccountId.' }, 400, corsHeaders);
  }

  const unverifiedBaseline = Object.prototype.hasOwnProperty.call(SUPPLIER_FUND_UNVERIFIED_PROFILES, supplierCode)
    ? SUPPLIER_FUND_UNVERIFIED_PROFILES[supplierCode]
    : null;
  const confirmUnverifiedOverride = body?.confirmUnverifiedOverride === true;
  const attachmentUrl = sanitizeOpsText(body?.attachmentUrl || body?.proofUrl || body?.receiptUrl || '', 500);
  const note = sanitizeOpsText(body?.note || '', 400);
  const nowIso = new Date(nowMs).toISOString();
  const txDate = normalizeIsoDate(body?.txDate || body?.entryDate) || nowIso.slice(0, 10);

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const accDocName = fsDocName(env, OPS_COLLECTIONS.FUND_LEDGERS, fundAccountId);
    const snapMap = await tx.batchGet([accDocName]);
    const existing = snapMap.get(accDocName)?.exists ? snapMap.get(accDocName).data : null;

    const effCode = supplierCode || cleanOpsDocId(existing?.supplierCode || existing?.supplierId || '', 48).toUpperCase();
    const baseline = unverifiedBaseline
      || (Object.prototype.hasOwnProperty.call(SUPPLIER_FUND_UNVERIFIED_PROFILES, effCode)
        ? SUPPLIER_FUND_UNVERIFIED_PROFILES[effCode]
        : null);

    const verificationStatus = existing?.bankAccountVerificationStatus
      || (baseline ? baseline.bankAccountVerificationStatus : 'VERIFIED');
    const isUnverified = verificationStatus !== 'VERIFIED';

    if (isUnverified && !confirmUnverifiedOverride) {
      throw Object.assign(
        new Error(`Hồ sơ ngân hàng NCC ${effCode || fundAccountId} chưa được Kế toán xác minh STK chính thức (không cho phép tự nạp).`),
        {
          status: 409,
          code: 'UNVERIFIED_SUPPLIER_BANK_PROFILE',
          payload: {
            requiresManualVerification: true,
            suggestionOnly: true,
            supplierCode: effCode,
            fundAccountId,
            bankAccountVerificationStatus: verificationStatus
          }
        }
      );
    }

    const movementId = await allocatePaddedCounterInTx(tx, env, dataEnv, 'SFM', { minDigits: 4, defaultStart: 1 });
    const balanceBefore = Math.max(0, Math.round(Number(existing?.balanceVnd) || 0));
    const balanceAfter = balanceBefore + amountVnd;
    const supplierName = sanitizeOpsText(
      body?.supplierName || existing?.supplierName || baseline?.supplierName || effCode,
      160
    );

    const movementDoc = {
      ledgerEntryId: movementId,
      movementId,
      recordKind: SUPPLIER_FUND_RECORD_KINDS.MOVEMENT,
      dataEnv,
      fundAccountId,
      supplierId: effCode,
      supplierCode: effCode,
      supplierName,
      direction: 'IN',
      amountVnd,
      amount: amountVnd,
      balanceBeforeVnd: balanceBefore,
      balanceAfterVnd: balanceAfter,
      accountingImpact: 'CASHFLOW',
      createsBankStatement: true,
      attachmentUrl,
      bankAccountNumber: sanitizeOpsText(body?.bankAccountNumber || existing?.bankAccountNumber || '', 64),
      bankName: sanitizeOpsText(body?.bankName || existing?.bankName || '', 120),
      beneficiaryName: sanitizeOpsText(body?.beneficiaryName || '', 160),
      suggestionOnly: true,
      unverifiedOverrideUsed: Boolean(isUnverified && confirmUnverifiedOverride),
      txDate,
      entryDate: txDate,
      note,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const nextAccountDoc = {
      ...(existing || {}),
      fundAccountId,
      ledgerEntryId: fundAccountId,
      recordKind: SUPPLIER_FUND_RECORD_KINDS.ACCOUNT,
      dataEnv,
      supplierId: effCode,
      supplierCode: effCode,
      supplierName,
      sheetTab: existing?.sheetTab || baseline?.sheetTab || '',
      balanceVnd: balanceAfter,
      totalTopupVnd: Math.max(0, Math.round(Number(existing?.totalTopupVnd) || 0)) + amountVnd,
      totalAllocatedVnd: Math.max(0, Math.round(Number(existing?.totalAllocatedVnd) || 0)),
      bankAccountVerificationStatus: verificationStatus,
      autoTopupAllowed: verificationStatus === 'VERIFIED',
      bankAccountNumber: sanitizeOpsText(existing?.bankAccountNumber || body?.bankAccountNumber || '', 64),
      bankName: sanitizeOpsText(existing?.bankName || body?.bankName || '', 120),
      suggestionOnly: true,
      lastMovementId: movementId,
      updatedBy: actor.email,
      updatedAt: nowIso,
      createdAt: existing?.createdAt || nowIso
    };

    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, movementId, movementDoc);
    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, fundAccountId, nextAccountDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'topup_supplier_fund',
      entityType: 'supplier_fund',
      entityId: movementId,
      dataEnv,
      detail: {
        fundAccountId,
        supplierCode: effCode,
        amountVnd,
        balanceAfter,
        accountingImpact: 'CASHFLOW',
        unverifiedOverrideUsed: movementDoc.unverifiedOverrideUsed
      }
    });

    return { movementId, fundAccountId, balanceVnd: balanceAfter, movement: movementDoc, account: nextAccountDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    movementId: txRes.movementId,
    fundAccountId: txRes.fundAccountId,
    balanceVnd: txRes.balanceVnd,
    accountingImpact: 'CASHFLOW',
    createsBankStatement: true,
    movement: txRes.movement,
    account: txRes.account
  }, 200, corsHeaders);
}

async function handleAllocateSupplierFund(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canAccessSupplierFund(actor)) {
    return supplierFundForbiddenResponse(corsHeaders);
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const amountVnd = Math.round(Number(body?.amountVnd ?? body?.amount) || 0);
  if (!Number.isFinite(amountVnd) || amountVnd <= 0) {
    return jsonResponse({ ok: false, error: 'INVALID_AMOUNT', message: 'Số tiền phân bổ phải lớn hơn 0.' }, 400, corsHeaders);
  }

  const mode = String(body?.mode || 'ALLOCATE').trim().toUpperCase();
  if (mode !== 'ALLOCATE' && mode !== 'REFUND_ALLOCATION') {
    return jsonResponse({ ok: false, error: 'INVALID_ALLOCATION_MODE', message: 'mode phải là ALLOCATE hoặc REFUND_ALLOCATION.' }, 400, corsHeaders);
  }

  const supplierCode = cleanOpsDocId(String(body?.supplierCode || body?.supplierId || '').trim().toUpperCase(), 48).toUpperCase();
  const fundAccountId = resolveSupplierFundAccountDocId(body?.fundAccountId || body?.fundId || '', supplierCode, dataEnv);
  if (!fundAccountId) {
    return jsonResponse({ ok: false, error: 'MISSING_SUPPLIER_FUND', message: 'Thiếu fundAccountId hoặc supplierCode.' }, 400, corsHeaders);
  }

  const orderCode = cleanOpsDocId(String(body?.orderCode || '').trim().toUpperCase(), 48).toUpperCase();
  const voucherNo = cleanOpsDocId(String(body?.voucherNo || '').trim().toUpperCase(), 64).toUpperCase();
  const note = sanitizeOpsText(body?.note || '', 400);
  const nowIso = new Date(nowMs).toISOString();
  const entryDate = normalizeIsoDate(body?.entryDate || body?.txDate) || nowIso.slice(0, 10);

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const accDocName = fsDocName(env, OPS_COLLECTIONS.FUND_LEDGERS, fundAccountId);
    const snapMap = await tx.batchGet([accDocName]);
    const existing = snapMap.get(accDocName)?.exists ? snapMap.get(accDocName).data : null;

    const balanceBefore = Math.max(0, Math.round(Number(existing?.balanceVnd) || 0));
    if (mode === 'ALLOCATE' && balanceBefore < amountVnd) {
      throw Object.assign(
        new Error(`Số dư Quỹ NCC (${balanceBefore}đ) không đủ để phân bổ ${amountVnd}đ.`),
        {
          status: 400,
          code: 'INSUFFICIENT_SUPPLIER_FUND_BALANCE',
          payload: {
            fundAccountId,
            balanceVnd: balanceBefore,
            requestedAmountVnd: amountVnd
          }
        }
      );
    }

    const balanceAfter = mode === 'ALLOCATE'
      ? (balanceBefore - amountVnd)
      : (balanceBefore + amountVnd);

    const allocationId = await allocatePaddedCounterInTx(tx, env, dataEnv, 'SFA', { minDigits: 4, defaultStart: 1 });
    const effCode = supplierCode || cleanOpsDocId(existing?.supplierCode || existing?.supplierId || '', 48).toUpperCase();
    const supplierName = sanitizeOpsText(body?.supplierName || existing?.supplierName || effCode, 160);

    const allocationDoc = {
      ledgerEntryId: allocationId,
      allocationId,
      recordKind: SUPPLIER_FUND_RECORD_KINDS.ALLOCATION,
      dataEnv,
      fundAccountId,
      supplierId: effCode,
      supplierCode: effCode,
      supplierName,
      orderCode,
      voucherNo,
      mode,
      direction: mode === 'ALLOCATE' ? 'OUT' : 'IN',
      amountVnd,
      amount: amountVnd,
      balanceBeforeVnd: balanceBefore,
      balanceAfterVnd: balanceAfter,
      accountingImpact: 'NON_CASH_OFFSET',
      createsBankStatement: false,
      entryDate,
      note,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const nextAllocatedTotal = mode === 'ALLOCATE'
      ? Math.max(0, Math.round(Number(existing?.totalAllocatedVnd) || 0)) + amountVnd
      : Math.max(0, Math.round(Number(existing?.totalAllocatedVnd) || 0) - amountVnd);

    const nextAccountDoc = {
      ...(existing || {}),
      fundAccountId,
      ledgerEntryId: fundAccountId,
      recordKind: SUPPLIER_FUND_RECORD_KINDS.ACCOUNT,
      dataEnv,
      supplierId: effCode,
      supplierCode: effCode,
      supplierName,
      balanceVnd: balanceAfter,
      totalAllocatedVnd: nextAllocatedTotal,
      lastAllocationId: allocationId,
      updatedBy: actor.email,
      updatedAt: nowIso,
      createdAt: existing?.createdAt || nowIso
    };

    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, allocationId, allocationDoc);
    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, fundAccountId, nextAccountDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'allocate_supplier_fund',
      entityType: 'supplier_fund_allocation',
      entityId: allocationId,
      dataEnv,
      detail: {
        fundAccountId,
        supplierCode: effCode,
        orderCode,
        mode,
        amountVnd,
        balanceAfter,
        accountingImpact: 'NON_CASH_OFFSET',
        createsBankStatement: false
      }
    });

    return { allocationId, fundAccountId, balanceVnd: balanceAfter, allocation: allocationDoc, account: nextAccountDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    allocationId: txRes.allocationId,
    fundAccountId: txRes.fundAccountId,
    balanceVnd: txRes.balanceVnd,
    mode,
    accountingImpact: 'NON_CASH_OFFSET',
    createsBankStatement: false,
    allocation: txRes.allocation,
    account: txRes.account
  }, 200, corsHeaders);
}

async function handleVerifySupplierFundBank(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canVerifySupplierFundBank(actor)) {
    return supplierFundForbiddenResponse(corsHeaders, 'Chỉ Kế toán hoặc SuperAdmin mới được xác minh STK chính thức cho Quỹ tiền NCC.');
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const supplierCode = cleanOpsDocId(String(body?.supplierCode || body?.supplierId || body?.code || '').trim().toUpperCase(), 48).toUpperCase();
  const fundAccountId = resolveSupplierFundAccountDocId(body?.fundAccountId || '', supplierCode, dataEnv);
  if (!fundAccountId) {
    return jsonResponse({ ok: false, error: 'MISSING_SUPPLIER_FUND', message: 'Thiếu supplierCode hoặc fundAccountId.' }, 400, corsHeaders);
  }

  const bankAccountNumber = sanitizeOpsText(body?.bankAccountNumber || body?.accountNumber || '', 64);
  const bankName = sanitizeOpsText(body?.bankName || '', 120);
  const bankAccountHolder = sanitizeOpsText(body?.bankAccountHolder || body?.beneficiaryName || body?.accountHolder || '', 160);
  if (!bankAccountNumber || !bankName) {
    return jsonResponse({ ok: false, error: 'BANK_DETAILS_REQUIRED', message: 'Bắt buộc nhập Số tài khoản và Tên ngân hàng khi xác minh.' }, 400, corsHeaders);
  }

  const baseline = Object.prototype.hasOwnProperty.call(SUPPLIER_FUND_UNVERIFIED_PROFILES, supplierCode)
    ? SUPPLIER_FUND_UNVERIFIED_PROFILES[supplierCode]
    : null;
  const nowIso = new Date(nowMs).toISOString();

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const accDocName = fsDocName(env, OPS_COLLECTIONS.FUND_LEDGERS, fundAccountId);
    const snapMap = await tx.batchGet([accDocName]);
    const existing = snapMap.get(accDocName)?.exists ? snapMap.get(accDocName).data : null;
    const effCode = supplierCode || cleanOpsDocId(existing?.supplierCode || existing?.supplierId || '', 48).toUpperCase();

    const nextAccountDoc = {
      ...(existing || {}),
      fundAccountId,
      ledgerEntryId: fundAccountId,
      recordKind: SUPPLIER_FUND_RECORD_KINDS.ACCOUNT,
      dataEnv,
      supplierId: effCode,
      supplierCode: effCode,
      supplierName: sanitizeOpsText(body?.supplierName || existing?.supplierName || baseline?.supplierName || effCode, 160),
      sheetTab: existing?.sheetTab || baseline?.sheetTab || '',
      balanceVnd: Math.max(0, Math.round(Number(existing?.balanceVnd) || 0)),
      bankAccountNumber,
      bankName,
      bankAccountHolder,
      bankAccountVerificationStatus: 'VERIFIED',
      autoTopupAllowed: true,
      suggestionOnly: true,
      verifiedBy: actor.email,
      verifiedByName: actor.name,
      verifiedAt: nowIso,
      updatedBy: actor.email,
      updatedAt: nowIso,
      createdAt: existing?.createdAt || nowIso
    };

    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, fundAccountId, nextAccountDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'verify_supplier_fund_bank',
      entityType: 'supplier_fund_bank',
      entityId: fundAccountId,
      dataEnv,
      detail: { fundAccountId, supplierCode: effCode, bankName, bankAccountNumber }
    });
    return { account: nextAccountDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    fundAccountId,
    supplierCode: txRes.account.supplierCode,
    bankAccountVerificationStatus: 'VERIFIED',
    autoTopupAllowed: true,
    account: txRes.account
  }, 200, corsHeaders);
}

async function handleListSupplierVouchers(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const canViewFinancial = canAccessSupplierFund(actor);
  const filterSupplierId = cleanOpsDocId(String(body?.supplierId || body?.supplierCode || '').trim().toUpperCase(), 48).toUpperCase();
  const filterStatus = String(body?.status || '').trim().toUpperCase();
  const q = sanitizeOpsText(body?.q || '', 120).toLowerCase();

  const allDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.SUPPLIER_COMMITS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  ).catch(() => []);

  const vouchers = [];
  for (const row of (Array.isArray(allDocs) ? allDocs : [])) {
    const d = row?.data || {};
    const isVoucherDoc = d.recordKind === SUPPLIER_FUND_RECORD_KINDS.VOUCHER_ITEM || String(row.id || '').startsWith('SVCH__');
    if (!isVoucherDoc) continue;
    const docEnv = d.dataEnv ? (d.dataEnv === 'live' ? 'live' : 'pilot') : dataEnv;
    if (docEnv !== dataEnv) continue;

    const item = maskSupplierVoucherForActor({ ...d, voucherKey: d.voucherKey || row.id }, actor, nowMs);
    if (filterSupplierId && String(item.supplierId || '').toUpperCase() !== filterSupplierId) continue;
    if (filterStatus) {
      if (filterStatus === 'AVAILABLE_OR_HELD') {
        if (item.status !== SUPPLIER_VOUCHER_STATUSES.AVAILABLE && item.status !== SUPPLIER_VOUCHER_STATUSES.HELD_24H) continue;
      } else if (item.status !== filterStatus) {
        continue;
      }
    }

    if (!canViewFinancial) {
      const isAvail = item.status === SUPPLIER_VOUCHER_STATUSES.AVAILABLE;
      const isOwnHold = item.status === SUPPLIER_VOUCHER_STATUSES.HELD_24H && (
        (actor?.email && String(item.heldByEmail || '').toLowerCase() === String(actor.email).toLowerCase())
        || (actor?.uid && String(d.heldByUid || '') === String(actor.uid))
      );
      const isReviewableCancelled = Boolean(
        item.canReviewRefund === true
        && item.status === SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS
      );
      if (!isAvail && !isOwnHold && !isReviewableCancelled) continue;
    }

    if (q) {
      const hay = `${item.voucherCode} ${item.displayLabel} ${item.supplierName} ${item.heldByOrderCode || ''} ${item.issuedToOrderCode || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    vouchers.push(item);
  }

  vouchers.sort((a, b) => String(a.voucherKey || '').localeCompare(String(b.voucherKey || '')));

  // M15: Compute 6-counter lot summary (strictly isolated from CTV promo vouchers)
  const lotSummary = {
    purchasedQty: 0,
    receivedQty: 0,
    availableCount: 0,
    heldCount: 0,
    issuedCount: 0,
    usedCount: 0,
    expiredCount: 0,
    cancelledReviewCount: 0,
    isSupplierVoucherLedger: true,
    promoVoucherIsolated: true
  };
  const seenLots = new Set();
  for (const v of vouchers) {
    const lotKey = `${v.supplierId || ''}__${v.lotId || v.batchCode || v.voucherKey}`;
    if (!seenLots.has(lotKey)) {
      seenLots.add(lotKey);
      lotSummary.purchasedQty += Math.max(0, Math.floor(Number(v.purchasedQty) || 1));
      lotSummary.receivedQty += Math.max(0, Math.floor(Number(v.receivedQty) || 1));
    }
    const st = String(v.status || '').trim().toUpperCase();
    if (st === SUPPLIER_VOUCHER_STATUSES.AVAILABLE) lotSummary.availableCount += 1;
    else if (st === SUPPLIER_VOUCHER_STATUSES.HELD_24H) lotSummary.heldCount += 1;
    else if (st === SUPPLIER_VOUCHER_STATUSES.ISSUED) lotSummary.issuedCount += 1;
    else if (st === SUPPLIER_VOUCHER_STATUSES.USED) lotSummary.usedCount += 1;
    else if (st === SUPPLIER_VOUCHER_STATUSES.EXPIRED) lotSummary.expiredCount += 1;
    else if (st === SUPPLIER_VOUCHER_CANCELLED_REVIEW_STATUS) lotSummary.cancelledReviewCount += 1;
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    salesMaskedView: !canViewFinancial,
    totalCount: vouchers.length,
    lotSummary,
    vouchers
  }, 200, corsHeaders);
}

async function handleImportSupplierVouchers(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canAccessSupplierFund(actor)) {
    return supplierFundForbiddenResponse(corsHeaders, 'Chỉ Kế toán / Quản lý / SuperAdmin mới được nhập Kho Voucher NCC.');
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const supplierId = cleanOpsDocId(String(body?.supplierId || body?.supplierCode || '').trim().toUpperCase(), 48).toUpperCase();
  const supplierName = sanitizeOpsText(body?.supplierName || supplierId, 160);
  const rawCodes = Array.isArray(body?.codes) ? body.codes : [];
  if (!supplierId || !rawCodes.length) {
    return jsonResponse({ ok: false, error: 'INVALID_VOUCHER_IMPORT', message: 'Bắt buộc có supplierId và danh sách mã codes[].' }, 400, corsHeaders);
  }

  const rawDefaultPurchase = body?.purchasePriceVnd ?? body?.buyPriceVnd;
  const defaultPurchasePrice = rawDefaultPurchase !== undefined && rawDefaultPurchase !== null && rawDefaultPurchase !== ''
    ? Math.max(0, Math.round(Number(rawDefaultPurchase) || 0))
    : null;
  const rawDefaultNet = body?.netCostVnd ?? body?.netPriceVnd ?? body?.costVnd;
  const defaultNetCost = rawDefaultNet !== undefined && rawDefaultNet !== null && rawDefaultNet !== ''
    ? Math.max(0, Math.round(Number(rawDefaultNet) || 0))
    : defaultPurchasePrice;
  const defaultExpiryDate = normalizeIsoDate(body?.expiryDate || body?.validTo);
  const defaultValidFrom = normalizeIsoDate(body?.validFrom || body?.effectiveFrom);
  const defaultBatchCode = sanitizeOpsText(body?.batchCode || body?.lotCode || body?.lotId || body?.batchName || '', 80);
  const defaultVoucherCategory = sanitizeOpsText(body?.voucherCategory || body?.voucherClass || body?.roomClass || '', 120);
  const defaultPurchaseSource = sanitizeOpsText(body?.purchaseSource || body?.source || '', 120);
  const rawPurchasedQty = Number(body?.purchasedQty ?? body?.boughtQty);
  const defaultPurchasedQty = Number.isFinite(rawPurchasedQty) && rawPurchasedQty > 0 ? Math.floor(rawPurchasedQty) : rawCodes.length;
  const rawReceivedQty = Number(body?.receivedQty);
  const defaultReceivedQty = Number.isFinite(rawReceivedQty) && rawReceivedQty >= 0 ? Math.floor(rawReceivedQty) : rawCodes.length;
  const nowIso = new Date(nowMs).toISOString();

  const prepared = [];
  const seenInBatch = new Set();
  const duplicateKeys = [];

  for (const entry of rawCodes) {
    const isObj = entry && typeof entry === 'object';
    const rawCode = isObj ? (entry.code ?? entry.voucherCode ?? entry.rawCode ?? '') : entry;
    const normCode = normalizeSupplierVoucherCode(rawCode);
    if (!normCode) continue;
    const voucherKey = buildSupplierVoucherKey(supplierId, normCode);
    if (!voucherKey) continue;
    if (seenInBatch.has(voucherKey)) {
      if (!duplicateKeys.includes(voucherKey)) duplicateKeys.push(voucherKey);
      continue;
    }
    seenInBatch.add(voucherKey);
    const hasEntryPurchase = isObj && entry.purchasePriceVnd !== undefined && entry.purchasePriceVnd !== null;
    const hasEntryNet = isObj && entry.netCostVnd !== undefined && entry.netCostVnd !== null;
    const pPrice = hasEntryPurchase
      ? Math.max(0, Math.round(Number(entry.purchasePriceVnd) || 0))
      : defaultPurchasePrice;
    const nCost = hasEntryNet
      ? Math.max(0, Math.round(Number(entry.netCostVnd) || 0))
      : (defaultNetCost !== null ? defaultNetCost : pPrice);
    prepared.push({
      voucherKey,
      recordKind: SUPPLIER_FUND_RECORD_KINDS.VOUCHER_ITEM,
      dataEnv,
      supplierId,
      supplierCode: supplierId,
      supplierName,
      voucherCode: normCode,
      rawCode: normCode,
      displayLabel: formatSupplierVoucherDisplay(normCode, supplierName),
      status: SUPPLIER_VOUCHER_STATUSES.AVAILABLE,
      purchasePriceVnd: pPrice,
      netCostVnd: nCost,
      actualCostVnd: nCost,
      validFrom: normalizeIsoDate(isObj ? (entry.validFrom || entry.effectiveFrom) : '') || defaultValidFrom,
      validTo: normalizeIsoDate(isObj ? (entry.validTo || entry.expiryDate) : '') || defaultExpiryDate,
      expiryDate: normalizeIsoDate(isObj ? (entry.expiryDate || entry.validTo) : '') || defaultExpiryDate,
      lotId: sanitizeOpsText(isObj ? (entry.lotId || entry.batchCode || entry.lotCode || '') : '', 80) || defaultBatchCode,
      batchCode: sanitizeOpsText(isObj ? (entry.batchCode || entry.lotCode || entry.lotId || '') : '', 80) || defaultBatchCode,
      voucherCategory: sanitizeOpsText(isObj ? (entry.voucherCategory || entry.voucherClass || '') : '', 120) || defaultVoucherCategory,
      purchaseSource: sanitizeOpsText(isObj ? (entry.purchaseSource || entry.source || '') : '', 120) || defaultPurchaseSource,
      isSupplierVoucher: true,
      promoVoucherIsolated: true,
      purchasedQty: defaultPurchasedQty,
      receivedQty: defaultReceivedQty,
      heldByOrderCode: '',
      heldByEmail: '',
      heldByUid: '',
      holdStartedAt: '',
      holdExpiresAt: '',
      holdExpiresAtMs: 0,
      holdExtendCount: 0,
      issuedToOrderCode: '',
      sentToSupplierAt: '',
      issuedHistory: [],
      note: sanitizeOpsText(isObj ? (entry.note || '') : (body?.note || ''), 300),
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    });
  }

  if (!prepared.length) {
    return jsonResponse({ ok: false, error: 'NO_VALID_VOUCHER_CODES', message: 'Không có mã Voucher hợp lệ để nhập.' }, 400, corsHeaders);
  }

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docNames = prepared.map((p) => fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, p.voucherKey));
    const existingMap = await tx.batchGet(docNames);
    const imported = [];
    const txDuplicates = [...duplicateKeys];

    for (const item of prepared) {
      const snap = existingMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, item.voucherKey));
      if (snap?.exists) {
        if (!txDuplicates.includes(item.voucherKey)) txDuplicates.push(item.voucherKey);
        continue;
      }
      tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, item.voucherKey, item);
      imported.push(item);
    }

    if (imported.length > 0) {
      appendOpsAuditInTx(tx, {
        actor,
        action: 'import_supplier_vouchers',
        entityType: 'supplier_voucher_batch',
        entityId: `${supplierId}_${nowMs}`,
        dataEnv,
        detail: {
          supplierId,
          importedCount: imported.length,
          duplicateCount: txDuplicates.length
        }
      });
    }
    return { imported, duplicateKeys: txDuplicates };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv,
    importedCount: txRes.imported.length,
    duplicateKeys: txRes.duplicateKeys,
    vouchers: txRes.imported
  }, 200, corsHeaders);
}

function resolveRequestedVoucherKey(body = {}) {
  const explicit = cleanOpsDocId(String(body?.voucherKey || '').trim(), 128);
  if (explicit) return explicit;
  const sup = String(body?.supplierId || body?.supplierCode || '').trim().toUpperCase();
  const code = normalizeSupplierVoucherCode(body?.voucherCode ?? body?.code ?? '');
  return buildSupplierVoucherKey(sup, code);
}

async function handleHoldSupplierVoucher(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;

  const voucherKey = resolveRequestedVoucherKey(body);
  const orderCode = cleanOpsDocId(String(body?.orderCode || '').trim().toUpperCase(), 48).toUpperCase();
  if (!voucherKey || !orderCode) {
    return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_OR_ORDER', message: 'Bắt buộc cung cấp voucherKey và orderCode.' }, 400, corsHeaders);
  }

  const holdHours = Math.max(1, Math.min(72, Number(body?.holdHours) || 24));
  const holdDurationMs = body?.holdHours ? holdHours * 3600 * 1000 : SUPPLIER_VOUCHER_HOLD_TTL_MS;
  const nowIso = new Date(nowMs).toISOString();
  const holdDocId = cleanOpsDocId(`SVHOLD__${voucherKey}`, 140);

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const voucherDocName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, voucherKey);
    const holdDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId);
    const snapMap = await tx.batchGet([voucherDocName, holdDocName]);

    const voucherSnap = snapMap.get(voucherDocName);
    if (!voucherSnap?.exists || !voucherSnap.data) {
      throw Object.assign(new Error('Không tìm thấy mã Voucher NCC.'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    const voucher = { ...voucherSnap.data, voucherKey: voucherSnap.data.voucherKey || voucherKey };
    const holdSnap = snapMap.get(holdDocName);
    const holdDoc = holdSnap?.exists && holdSnap.data ? holdSnap.data : null;

    const status = String(voucher.status || SUPPLIER_VOUCHER_STATUSES.AVAILABLE).trim().toUpperCase();
    if (
      status === SUPPLIER_VOUCHER_STATUSES.ISSUED
      || status === SUPPLIER_VOUCHER_STATUSES.USED
      || Boolean(String(voucher.issuedToOrderCode || '').trim())
      || Boolean(voucher.sentToSupplierAt)
    ) {
      throw Object.assign(
        new Error('Mã Voucher đã được cấp hoặc đã sử dụng, không thể giữ chỗ lại.'),
        {
          status: 409,
          code: 'VOUCHER_ALREADY_ISSUED_OR_USED',
          payload: { voucherKey, status, issuedToOrderCode: voucher.issuedToOrderCode || '' }
        }
      );
    }
    if (status === SUPPLIER_VOUCHER_STATUSES.EXPIRED || status === SUPPLIER_VOUCHER_STATUSES.CANCELLED) {
      throw Object.assign(new Error('Mã Voucher không còn khả dụng.'), { status: 409, code: 'VOUCHER_UNAVAILABLE' });
    }

    const activeHoldRecord = (status === SUPPLIER_VOUCHER_STATUSES.HELD_24H || (holdDoc && String(holdDoc.status || '').toUpperCase() === 'ACTIVE'));
    const existingHolderOrder = String(voucher.heldByOrderCode || holdDoc?.orderCode || '').trim().toUpperCase();
    let autoReleasedFromOrder = '';

    if (activeHoldRecord && existingHolderOrder) {
      const mergedForExpiryCheck = {
        ...voucher,
        status: SUPPLIER_VOUCHER_STATUSES.HELD_24H,
        holdExpiresAtMs: Number(voucher.holdExpiresAtMs || holdDoc?.holdExpiresAtMs || 0),
        holdExpiresAt: voucher.holdExpiresAt || holdDoc?.holdExpiresAt || ''
      };
      const autoReleasable = canAutoReleaseSupplierVoucher(mergedForExpiryCheck, nowMs);
      if (existingHolderOrder !== orderCode && !autoReleasable) {
        throw Object.assign(
          new Error(`Mã Voucher đang được giữ chỗ 24h cho đơn ${existingHolderOrder}.`),
          {
            status: 409,
            code: 'VOUCHER_ALREADY_HELD',
            payload: {
              voucherKey,
              heldByOrderCode: existingHolderOrder,
              holdExpiresAt: mergedForExpiryCheck.holdExpiresAt || ''
            }
          }
        );
      }
      if (existingHolderOrder !== orderCode && autoReleasable) {
        autoReleasedFromOrder = existingHolderOrder;
      }
    }

    const holdExpiresAtMs = nowMs + holdDurationMs;
    const holdExpiresAt = new Date(holdExpiresAtMs).toISOString();
    const dataEnv = voucher.dataEnv === 'live' ? 'live' : 'pilot';

    const nextHoldDoc = {
      holdId: holdDocId,
      voucherKey,
      dataEnv,
      orderCode,
      supplierId: voucher.supplierId || voucher.supplierCode || '',
      status: 'ACTIVE',
      heldByEmail: actor.email,
      heldByUid: actor.uid,
      heldByName: actor.name,
      holdStartedAt: nowIso,
      holdExpiresAt,
      holdExpiresAtMs,
      autoReleasedFromOrder,
      updatedAt: nowIso
    };

    const nextVoucherDoc = {
      ...voucher,
      status: SUPPLIER_VOUCHER_STATUSES.HELD_24H,
      heldByOrderCode: orderCode,
      heldByEmail: actor.email,
      heldByUid: actor.uid,
      heldByName: actor.name,
      holdStartedAt: nowIso,
      holdExpiresAt,
      holdExpiresAtMs,
      holdExtendCount: autoReleasedFromOrder ? 0 : Math.max(0, Math.floor(Number(voucher.holdExtendCount) || 0)),
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId, nextHoldDoc);
    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, voucherKey, nextVoucherDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'hold_supplier_voucher',
      entityType: 'supplier_voucher',
      entityId: voucherKey,
      dataEnv,
      detail: {
        voucherKey,
        orderCode,
        holdExpiresAt,
        autoReleasedFromOrder
      }
    });

    return { voucherKey, holdExpiresAt, holdExpiresAtMs, heldByOrderCode: orderCode, autoReleasedFromOrder, voucher: nextVoucherDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    voucherKey: txRes.voucherKey,
    status: SUPPLIER_VOUCHER_STATUSES.HELD_24H,
    holdExpiresAt: txRes.holdExpiresAt,
    holdExpiresAtMs: txRes.holdExpiresAtMs,
    heldByOrderCode: txRes.heldByOrderCode,
    autoReleasedFromOrder: txRes.autoReleasedFromOrder,
    voucher: maskSupplierVoucherForActor(txRes.voucher, actor, nowMs)
  }, 200, corsHeaders);
}

async function handleExtendSupplierVoucherHold(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;

  const voucherKey = resolveRequestedVoucherKey(body);
  if (!voucherKey) {
    return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_KEY', message: 'Thiếu voucherKey.' }, 400, corsHeaders);
  }
  const extendHours = Math.max(1, Math.min(72, Number(body?.extendHours) || 24));
  const extendMs = extendHours * 3600 * 1000;
  const nowIso = new Date(nowMs).toISOString();
  const holdDocId = cleanOpsDocId(`SVHOLD__${voucherKey}`, 140);

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const voucherDocName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, voucherKey);
    const holdDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId);
    const snapMap = await tx.batchGet([voucherDocName, holdDocName]);

    const voucherSnap = snapMap.get(voucherDocName);
    if (!voucherSnap?.exists || !voucherSnap.data) {
      throw Object.assign(new Error('Không tìm thấy mã Voucher NCC.'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    const voucher = { ...voucherSnap.data, voucherKey: voucherSnap.data.voucherKey || voucherKey };
    const status = String(voucher.status || '').trim().toUpperCase();
    if (
      status === SUPPLIER_VOUCHER_STATUSES.ISSUED
      || status === SUPPLIER_VOUCHER_STATUSES.USED
      || Boolean(String(voucher.issuedToOrderCode || '').trim())
      || Boolean(voucher.sentToSupplierAt)
    ) {
      throw Object.assign(
        new Error('Mã Voucher đã cấp hoặc đã sử dụng, không thể gia hạn giữ chỗ.'),
        { status: 409, code: 'VOUCHER_ALREADY_ISSUED_OR_USED' }
      );
    }
    if (status !== SUPPLIER_VOUCHER_STATUSES.HELD_24H) {
      throw Object.assign(new Error('Chỉ được gia hạn khi Voucher đang ở trạng thái HELD_24H.'), { status: 409, code: 'VOUCHER_NOT_HELD' });
    }
    if (!canAccessSupplierFund(actor) && voucher.heldByEmail && String(voucher.heldByEmail).toLowerCase() !== String(actor.email || '').toLowerCase()) {
      throw Object.assign(new Error('Chỉ người đang giữ mã hoặc Kế toán/Quản lý mới được gia hạn.'), { status: 403, code: 'VOUCHER_HOLD_FORBIDDEN' });
    }

    const baseExpMs = Math.max(nowMs, Number(voucher.holdExpiresAtMs) || nowMs);
    const holdExpiresAtMs = baseExpMs + extendMs;
    const holdExpiresAt = new Date(holdExpiresAtMs).toISOString();
    const holdExtendCount = Math.max(0, Math.floor(Number(voucher.holdExtendCount) || 0)) + 1;
    const dataEnv = voucher.dataEnv === 'live' ? 'live' : 'pilot';

    const existingHold = snapMap.get(holdDocName)?.exists ? snapMap.get(holdDocName).data : {};
    const nextHoldDoc = {
      ...existingHold,
      holdId: holdDocId,
      voucherKey,
      dataEnv,
      orderCode: voucher.heldByOrderCode || existingHold.orderCode || '',
      status: 'ACTIVE',
      holdExpiresAt,
      holdExpiresAtMs,
      holdExtendCount,
      extendedBy: actor.email,
      extendedAt: nowIso,
      updatedAt: nowIso
    };
    const nextVoucherDoc = {
      ...voucher,
      holdExpiresAt,
      holdExpiresAtMs,
      holdExtendCount,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId, nextHoldDoc);
    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, voucherKey, nextVoucherDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'extend_supplier_voucher_hold',
      entityType: 'supplier_voucher',
      entityId: voucherKey,
      dataEnv,
      detail: {
        voucherKey,
        orderCode: voucher.heldByOrderCode || '',
        extendHours,
        holdExpiresAt,
        holdExtendCount
      }
    });

    return { voucherKey, holdExpiresAt, holdExpiresAtMs, holdExtendCount, heldByOrderCode: voucher.heldByOrderCode || '', voucher: nextVoucherDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    voucherKey: txRes.voucherKey,
    status: SUPPLIER_VOUCHER_STATUSES.HELD_24H,
    holdExpiresAt: txRes.holdExpiresAt,
    holdExpiresAtMs: txRes.holdExpiresAtMs,
    holdExtendCount: txRes.holdExtendCount,
    heldByOrderCode: txRes.heldByOrderCode,
    voucher: maskSupplierVoucherForActor(txRes.voucher, actor, nowMs)
  }, 200, corsHeaders);
}

async function handleReleaseSupplierVoucherHold(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;

  const voucherKey = resolveRequestedVoucherKey(body);
  if (!voucherKey) {
    return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_KEY', message: 'Thiếu voucherKey.' }, 400, corsHeaders);
  }
  const nowIso = new Date(nowMs).toISOString();
  const holdDocId = cleanOpsDocId(`SVHOLD__${voucherKey}`, 140);

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const voucherDocName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, voucherKey);
    const holdDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId);
    const snapMap = await tx.batchGet([voucherDocName, holdDocName]);

    const voucherSnap = snapMap.get(voucherDocName);
    if (!voucherSnap?.exists || !voucherSnap.data) {
      throw Object.assign(new Error('Không tìm thấy mã Voucher NCC.'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    const voucher = { ...voucherSnap.data, voucherKey: voucherSnap.data.voucherKey || voucherKey };
    const status = String(voucher.status || '').trim().toUpperCase();

    if (
      status === SUPPLIER_VOUCHER_STATUSES.ISSUED
      || status === SUPPLIER_VOUCHER_STATUSES.USED
      || Boolean(String(voucher.issuedToOrderCode || '').trim())
      || Boolean(voucher.sentToSupplierAt)
    ) {
      throw Object.assign(
        new Error('Chặn cứng: không được nhả mã Voucher đã cấp chính thức, đã sử dụng hoặc đã gửi NCC.'),
        {
          status: 409,
          code: 'VOUCHER_ALREADY_ISSUED_OR_USED',
          payload: { voucherKey, status, issuedToOrderCode: voucher.issuedToOrderCode || '', sentToSupplierAt: voucher.sentToSupplierAt || '' }
        }
      );
    }

    if (!canAccessSupplierFund(actor) && voucher.heldByEmail && String(voucher.heldByEmail).toLowerCase() !== String(actor.email || '').toLowerCase()) {
      throw Object.assign(new Error('Chỉ người đang giữ mã hoặc Kế toán/Quản lý mới được nhả giữ chỗ.'), { status: 403, code: 'VOUCHER_HOLD_FORBIDDEN' });
    }

    const dataEnv = voucher.dataEnv === 'live' ? 'live' : 'pilot';
    const prevOrder = String(voucher.heldByOrderCode || '');
    const nextVoucherDoc = {
      ...voucher,
      status: SUPPLIER_VOUCHER_STATUSES.AVAILABLE,
      heldByOrderCode: '',
      heldByEmail: '',
      heldByUid: '',
      heldByName: '',
      holdStartedAt: '',
      holdExpiresAt: '',
      holdExpiresAtMs: 0,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const existingHold = snapMap.get(holdDocName)?.exists ? snapMap.get(holdDocName).data : {};
    tx.set(OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId, {
      ...existingHold,
      holdId: holdDocId,
      voucherKey,
      dataEnv,
      status: 'RELEASED',
      releasedBy: actor.email,
      releasedAt: nowIso,
      updatedAt: nowIso
    });
    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, voucherKey, nextVoucherDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'release_supplier_voucher_hold',
      entityType: 'supplier_voucher',
      entityId: voucherKey,
      dataEnv,
      detail: { voucherKey, previousOrderCode: prevOrder }
    });

    return { voucherKey, voucher: nextVoucherDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    voucherKey: txRes.voucherKey,
    status: SUPPLIER_VOUCHER_STATUSES.AVAILABLE,
    released: true,
    voucher: maskSupplierVoucherForActor(txRes.voucher, actor, nowMs)
  }, 200, corsHeaders);
}

async function handleIssueSupplierVoucher(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;

  const voucherKey = resolveRequestedVoucherKey(body);
  const orderCode = cleanOpsDocId(String(body?.orderCode || '').trim().toUpperCase(), 48).toUpperCase();
  if (!voucherKey || !orderCode) {
    return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_OR_ORDER', message: 'Bắt buộc cung cấp voucherKey và orderCode.' }, 400, corsHeaders);
  }
  const nowIso = new Date(nowMs).toISOString();
  const sentToSupplierAt = sanitizeOpsText(body?.sentToSupplierAt || nowIso, 64) || nowIso;
  const note = sanitizeOpsText(body?.note || '', 300);
  const holdDocId = cleanOpsDocId(`SVHOLD__${voucherKey}`, 140);

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const voucherDocName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, voucherKey);
    const holdDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId);
    const snapMap = await tx.batchGet([voucherDocName, holdDocName]);

    const voucherSnap = snapMap.get(voucherDocName);
    if (!voucherSnap?.exists || !voucherSnap.data) {
      throw Object.assign(new Error('Không tìm thấy mã Voucher NCC.'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    const voucher = { ...voucherSnap.data, voucherKey: voucherSnap.data.voucherKey || voucherKey };
    const status = String(voucher.status || '').trim().toUpperCase();
    if (
      status === SUPPLIER_VOUCHER_STATUSES.ISSUED
      || status === SUPPLIER_VOUCHER_STATUSES.USED
      || Boolean(String(voucher.issuedToOrderCode || '').trim())
    ) {
      throw Object.assign(
        new Error('Mã Voucher đã được cấp chính thức hoặc đã sử dụng.'),
        { status: 409, code: 'VOUCHER_ALREADY_ISSUED_OR_USED', payload: { voucherKey, issuedToOrderCode: voucher.issuedToOrderCode || '' } }
      );
    }

    if (
      status === SUPPLIER_VOUCHER_STATUSES.HELD_24H
      && voucher.heldByOrderCode
      && String(voucher.heldByOrderCode).toUpperCase() !== orderCode
      && !canAutoReleaseSupplierVoucher(voucher, nowMs)
    ) {
      throw Object.assign(
        new Error(`Mã Voucher đang được giữ 24h cho đơn khác (${voucher.heldByOrderCode}).`),
        { status: 409, code: 'VOUCHER_ALREADY_HELD', payload: { voucherKey, heldByOrderCode: voucher.heldByOrderCode } }
      );
    }

    const dataEnv = voucher.dataEnv === 'live' ? 'live' : 'pilot';
    const prevHistory = Array.isArray(voucher.issuedHistory) ? voucher.issuedHistory : [];
    const nextHistory = [
      ...prevHistory,
      {
        orderCode,
        issuedAt: nowIso,
        sentToSupplierAt,
        issuedBy: actor.email,
        note
      }
    ];

    const nextVoucherDoc = {
      ...voucher,
      status: SUPPLIER_VOUCHER_STATUSES.ISSUED,
      issuedToOrderCode: orderCode,
      sentToSupplierAt,
      issuedAt: nowIso,
      issuedBy: actor.email,
      issuedByName: actor.name,
      autoReleaseLocked: true,
      issuedHistory: nextHistory,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const existingHold = snapMap.get(holdDocName)?.exists ? snapMap.get(holdDocName).data : {};
    tx.set(OPS_COLLECTIONS.VOUCHER_HOLDS, holdDocId, {
      ...existingHold,
      holdId: holdDocId,
      voucherKey,
      dataEnv,
      orderCode,
      status: 'ISSUED',
      issuedToOrderCode: orderCode,
      sentToSupplierAt,
      updatedAt: nowIso
    });
    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, voucherKey, nextVoucherDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'issue_supplier_voucher',
      entityType: 'supplier_voucher',
      entityId: voucherKey,
      dataEnv,
      detail: { voucherKey, orderCode, sentToSupplierAt }
    });

    return { voucherKey, orderCode, sentToSupplierAt, voucher: nextVoucherDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    voucherKey: txRes.voucherKey,
    status: SUPPLIER_VOUCHER_STATUSES.ISSUED,
    issuedToOrderCode: txRes.orderCode,
    sentToSupplierAt: txRes.sentToSupplierAt,
    autoReleaseLocked: true,
    voucher: maskSupplierVoucherForActor(txRes.voucher, actor, nowMs)
  }, 200, corsHeaders);
}

async function handleReviewCancelledSupplierVoucher(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorReviewSupplierVoucherRefund(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'VOUCHER_REFUND_REVIEW_FORBIDDEN',
        message: 'Chỉ Founder, Phòng Sản phẩm hoặc Kế toán mới có quyền xác nhận hoàn kho Voucher NCC.'
      },
      403,
      corsHeaders
    );
  }

  const voucherKey = cleanOpsDocId(String(body?.voucherKey || ''), 128);
  const decision = String(body?.decision || '').trim().toLowerCase();
  const note = sanitizeOpsText(body?.note || body?.reason || '', 400);
  const nowIso = new Date(Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now()).toISOString();

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    return await reviewCancelledSupplierVoucherInTx(tx, env, {
      voucherKey,
      decision,
      note,
      actor,
      nowIso
    });
  }, { fetcher });

  const masked = maskSupplierVoucherForActor(txRes.voucher, actor, nowMs);
  return jsonResponse({
    ok: true,
    voucherKey: txRes.voucherKey,
    decision: txRes.decision,
    nextStatus: txRes.nextStatus,
    status: txRes.nextStatus,
    statusLabel: masked.statusLabel,
    voucher: masked
  }, 200, corsHeaders);
}

async function handleListCommitPoolContracts(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canAccessSupplierFund(actor)) {
    return supplierFundForbiddenResponse(corsHeaders);
  }
  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const allDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.SUPPLIER_COMMITS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  ).catch(() => []);

  const contracts = [];
  const contributions = [];
  const contribByContract = new Map();

  for (const row of (Array.isArray(allDocs) ? allDocs : [])) {
    const d = row?.data || {};
    const kind = String(d.recordKind || '').trim().toUpperCase();
    if (kind !== SUPPLIER_FUND_RECORD_KINDS.COMMIT_CONTRACT && kind !== SUPPLIER_FUND_RECORD_KINDS.COMMIT_CONTRIBUTION) {
      continue;
    }
    const docEnv = d.dataEnv ? (d.dataEnv === 'live' ? 'live' : 'pilot') : dataEnv;
    if (docEnv !== dataEnv) continue;

    if (kind === SUPPLIER_FUND_RECORD_KINDS.COMMIT_CONTRACT) {
      contracts.push({ ...d, contractId: String(d.contractId || row.id || '') });
    } else {
      const c = { ...d, contributionId: String(d.contributionId || row.id || '') };
      contributions.push(c);
      const cid = String(c.contractId || '');
      if (cid) {
        if (!contribByContract.has(cid)) contribByContract.set(cid, []);
        contribByContract.get(cid).push(c);
      }
    }
  }

  const enrichedContracts = contracts.map((ct) => {
    const list = contribByContract.get(ct.contractId) || [];
    let companyCashflowTotalVnd = 0;
    let directToSupplierTotalVnd = 0;
    let refundedVnd = 0;
    let offsetVnd = 0;
    let forfeitedVnd = 0;
    let totalContributedVnd = 0;
    for (const item of list) {
      const amt = Math.max(0, Math.round(Number(item.amountVnd ?? item.amount) || 0));
      const st = String(item.settlementType || 'CONTRIBUTE').toUpperCase();
      if (st === 'CONTRIBUTE') {
        totalContributedVnd += amt;
        companyCashflowTotalVnd += Math.max(0, Math.round(Number(item.companyCashflowVnd) || 0));
        if (String(item.contributionMode || '').toUpperCase() === COMMIT_POOL_CONTRIBUTION_MODES.DIRECT_TO_SUPPLIER) {
          directToSupplierTotalVnd += amt;
        }
      } else if (st === 'PARTIAL_REFUND') {
        refundedVnd += amt;
      } else if (st === 'OFFSET_BOOKING') {
        offsetVnd += amt;
      } else if (st === 'NON_REFUNDABLE_FORFEITED') {
        forfeitedVnd += amt;
      }
    }
    return {
      ...ct,
      contributionsCount: list.length,
      totalContributedVnd,
      companyCashflowTotalVnd,
      directToSupplierTotalVnd,
      refundedVnd,
      offsetVnd,
      forfeitedVnd,
      remainingCommitVnd: Math.max(0, totalContributedVnd - refundedVnd - offsetVnd - forfeitedVnd),
      sheetPlanB: COMMIT_POOL_SHEET_PLAN_B
    };
  });

  enrichedContracts.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
  contributions.sort((a, b) => String(b.createdAt || b.txDate || '').localeCompare(String(a.createdAt || a.txDate || '')));

  return jsonResponse({
    ok: true,
    dataEnv,
    contracts: enrichedContracts,
    contributions,
    sheetPlanB: COMMIT_POOL_SHEET_PLAN_B
  }, 200, corsHeaders);
}

async function handleSaveCommitPoolContract(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canAccessSupplierFund(actor)) {
    return supplierFundForbiddenResponse(corsHeaders);
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const supplierCode = cleanOpsDocId(String(body?.supplierCode || body?.supplierId || '').trim().toUpperCase(), 48).toUpperCase();
  const supplierName = sanitizeOpsText(body?.supplierName || supplierCode, 160);
  const contractName = sanitizeOpsText(body?.contractName || body?.title || body?.contractId || '', 200);
  if ((!supplierCode && !supplierName) || !contractName) {
    return jsonResponse({ ok: false, error: 'INVALID_COMMIT_CONTRACT', message: 'Bắt buộc có NCC và tên Hợp đồng Commit.' }, 400, corsHeaders);
  }

  const totalCommitVnd = Math.max(0, Math.round(Number(body?.totalCommitVnd ?? body?.targetAmountVnd ?? body?.targetVnd) || 0));
  const rawOutcome = String(body?.settlementOutcome || COMMIT_POOL_SETTLEMENT_OUTCOMES.ACTIVE).trim().toUpperCase();
  const settlementOutcome = Object.values(COMMIT_POOL_SETTLEMENT_OUTCOMES).includes(rawOutcome)
    ? rawOutcome
    : COMMIT_POOL_SETTLEMENT_OUTCOMES.ACTIVE;
  const partners = Array.isArray(body?.partners)
    ? body.partners.map((p) => (typeof p === 'string'
        ? { partnerName: sanitizeOpsText(p, 120) }
        : {
            partnerName: sanitizeOpsText(p?.partnerName || p?.name || '', 120),
            committedVnd: Math.max(0, Math.round(Number(p?.committedVnd ?? p?.amountVnd) || 0))
          })).filter((p) => p.partnerName)
    : [];
  const nowIso = new Date(nowMs).toISOString();

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    let contractId = cleanOpsDocId(String(body?.contractId || '').trim(), 96);
    if (!contractId) {
      const seqCode = await allocatePaddedCounterInTx(tx, env, dataEnv, 'CPC', { minDigits: 4, defaultStart: 1 });
      contractId = cleanOpsDocId(`CPC__${supplierCode || 'NCC'}__${seqCode}`, 96);
    }
    const docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, contractId);
    const snapMap = await tx.batchGet([docName]);
    const existing = snapMap.get(docName)?.exists ? snapMap.get(docName).data : null;

    const contractDoc = {
      ...(existing || {}),
      contractId,
      recordKind: SUPPLIER_FUND_RECORD_KINDS.COMMIT_CONTRACT,
      dataEnv,
      supplierId: supplierCode || existing?.supplierId || '',
      supplierCode: supplierCode || existing?.supplierCode || '',
      supplierName,
      contractName,
      totalCommitVnd,
      validFrom: normalizeIsoDate(body?.validFrom) || existing?.validFrom || '',
      validTo: normalizeIsoDate(body?.validTo) || existing?.validTo || '',
      partners: partners.length ? partners : (Array.isArray(existing?.partners) ? existing.partners : []),
      settlementOutcome,
      sheetPlanB: COMMIT_POOL_SHEET_PLAN_B,
      note: sanitizeOpsText(body?.note !== undefined ? body.note : (existing?.note || ''), 500),
      updatedBy: actor.email,
      updatedAt: nowIso,
      createdBy: existing?.createdBy || actor.email,
      createdAt: existing?.createdAt || nowIso
    };

    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, contractId, contractDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_commit_pool_contract',
      entityType: 'commit_pool_contract',
      entityId: contractId,
      dataEnv,
      detail: { contractId, supplierCode, contractName, totalCommitVnd, settlementOutcome }
    });
    return { contractId, contract: contractDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    contractId: txRes.contractId,
    contract: txRes.contract,
    sheetPlanB: COMMIT_POOL_SHEET_PLAN_B
  }, 200, corsHeaders);
}

async function handleRecordCommitPoolContribution(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canAccessSupplierFund(actor)) {
    return supplierFundForbiddenResponse(corsHeaders);
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const contractId = cleanOpsDocId(String(body?.contractId || '').trim(), 96);
  const partnerName = sanitizeOpsText(body?.partnerName || body?.partner || '', 120);
  const amountVnd = Math.round(Number(body?.amountVnd ?? body?.amount) || 0);
  if (!contractId || !partnerName || !Number.isFinite(amountVnd) || amountVnd <= 0) {
    return jsonResponse(
      { ok: false, error: 'INVALID_COMMIT_CONTRIBUTION', message: 'Bắt buộc có contractId, partnerName và amountVnd > 0.' },
      400,
      corsHeaders
    );
  }

  const rawMode = String(body?.contributionMode || body?.mode || COMMIT_POOL_CONTRIBUTION_MODES.VIA_COMPANY_BANK).trim().toUpperCase();
  const contributionMode = rawMode === COMMIT_POOL_CONTRIBUTION_MODES.DIRECT_TO_SUPPLIER
    ? COMMIT_POOL_CONTRIBUTION_MODES.DIRECT_TO_SUPPLIER
    : COMMIT_POOL_CONTRIBUTION_MODES.VIA_COMPANY_BANK;

  const settlementType = String(body?.settlementType || body?.txKind || body?.settlementOutcome || 'CONTRIBUTE').trim().toUpperCase();
  if (!VALID_COMMIT_POOL_SETTLEMENT_TYPES.has(settlementType)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_SETTLEMENT_TYPE', message: 'settlementType phải là CONTRIBUTE, PARTIAL_REFUND, OFFSET_BOOKING hoặc NON_REFUNDABLE_FORFEITED.' },
      400,
      corsHeaders
    );
  }

  const cashflowImpact = computeCommitPoolCashflowImpact(contributionMode, amountVnd);
  const orderCode = cleanOpsDocId(String(body?.orderCode || '').trim().toUpperCase(), 48).toUpperCase();
  const note = sanitizeOpsText(body?.note || '', 400);
  const nowIso = new Date(nowMs).toISOString();
  const txDate = normalizeIsoDate(body?.txDate || body?.entryDate) || nowIso.slice(0, 10);

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const ctDocName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, contractId);
    const snapMap = await tx.batchGet([ctDocName]);
    const ctSnap = snapMap.get(ctDocName);
    if (!ctSnap?.exists || !ctSnap.data) {
      throw Object.assign(new Error('Không tìm thấy Hợp đồng Commit.'), { status: 404, code: 'COMMIT_CONTRACT_NOT_FOUND' });
    }
    const contract = { ...ctSnap.data, contractId: ctSnap.data.contractId || contractId };
    const contributionId = await allocatePaddedCounterInTx(tx, env, dataEnv, 'CPCT', { minDigits: 4, defaultStart: 1 });

    const contributionDoc = {
      contributionId,
      recordKind: SUPPLIER_FUND_RECORD_KINDS.COMMIT_CONTRIBUTION,
      dataEnv,
      contractId,
      supplierCode: contract.supplierCode || '',
      supplierName: contract.supplierName || '',
      partnerName,
      contributionMode,
      settlementType,
      amountVnd,
      companyCashflowVnd: cashflowImpact.companyCashflowVnd,
      supplierLedgerVnd: cashflowImpact.supplierLedgerVnd,
      createsCompanyBankStatement: cashflowImpact.createsCompanyBankStatement,
      orderCode,
      txDate,
      note,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const nextTotalContributed = Math.max(0, Math.round(Number(contract.totalContributedVnd) || 0))
      + (settlementType === 'CONTRIBUTE' ? amountVnd : 0);
    const nextCompanyCashflow = Math.max(0, Math.round(Number(contract.companyCashflowTotalVnd) || 0))
      + (settlementType === 'CONTRIBUTE' ? cashflowImpact.companyCashflowVnd : 0);
    const nextDirectTotal = Math.max(0, Math.round(Number(contract.directToSupplierTotalVnd) || 0))
      + (settlementType === 'CONTRIBUTE' && contributionMode === COMMIT_POOL_CONTRIBUTION_MODES.DIRECT_TO_SUPPLIER ? amountVnd : 0);
    const nextRefunded = Math.max(0, Math.round(Number(contract.refundedVnd) || 0))
      + (settlementType === 'PARTIAL_REFUND' ? amountVnd : 0);
    const nextOffset = Math.max(0, Math.round(Number(contract.offsetVnd) || 0))
      + (settlementType === 'OFFSET_BOOKING' ? amountVnd : 0);
    const nextForfeited = Math.max(0, Math.round(Number(contract.forfeitedVnd) || 0))
      + (settlementType === 'NON_REFUNDABLE_FORFEITED' ? amountVnd : 0);
    const nextOutcome = settlementType === 'CONTRIBUTE'
      ? (contract.settlementOutcome || COMMIT_POOL_SETTLEMENT_OUTCOMES.ACTIVE)
      : settlementType;

    const nextContractDoc = {
      ...contract,
      totalContributedVnd: nextTotalContributed,
      companyCashflowTotalVnd: nextCompanyCashflow,
      directToSupplierTotalVnd: nextDirectTotal,
      refundedVnd: nextRefunded,
      offsetVnd: nextOffset,
      forfeitedVnd: nextForfeited,
      settlementOutcome: nextOutcome,
      lastContributionId: contributionId,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, contributionId, contributionDoc);
    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, contractId, nextContractDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'record_commit_pool_contribution',
      entityType: 'commit_pool_contribution',
      entityId: contributionId,
      dataEnv,
      detail: {
        contractId,
        partnerName,
        contributionMode,
        settlementType,
        amountVnd,
        companyCashflowVnd: cashflowImpact.companyCashflowVnd,
        createsCompanyBankStatement: cashflowImpact.createsCompanyBankStatement
      }
    });

    return { contributionId, contribution: contributionDoc, contract: nextContractDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    contributionId: txRes.contributionId,
    contractId,
    contributionMode,
    settlementType,
    amountVnd,
    companyCashflowVnd: cashflowImpact.companyCashflowVnd,
    supplierLedgerVnd: cashflowImpact.supplierLedgerVnd,
    createsCompanyBankStatement: cashflowImpact.createsCompanyBankStatement,
    contribution: txRes.contribution,
    contract: txRes.contract
  }, 200, corsHeaders);
}

async function handlePreviewSupplierFundSheetSync(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canAccessSupplierFund(actor)) {
    return supplierFundForbiddenResponse(corsHeaders);
  }
  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const targetSheetId = sanitizeOpsText(body?.targetSheetId || body?.sheetId || body?.spreadsheetId || '', 200);
  const targetSheetSha256 = sanitizeOpsText(body?.targetSheetSha256 || body?.sheetSha256 || '', 128);

  const [ledgerDocs, commitDocs] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => []),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIER_COMMITS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
  ]);

  const accounts = [];
  const allocations = [];
  for (const row of (Array.isArray(ledgerDocs) ? ledgerDocs : [])) {
    const d = row?.data || {};
    const docEnv = d.dataEnv ? (d.dataEnv === 'live' ? 'live' : 'pilot') : dataEnv;
    if (docEnv !== dataEnv) continue;
    if (d.recordKind === SUPPLIER_FUND_RECORD_KINDS.ACCOUNT) accounts.push(d);
    else if (d.recordKind === SUPPLIER_FUND_RECORD_KINDS.ALLOCATION) allocations.push(d);
  }

  const vouchers = [];
  for (const row of (Array.isArray(commitDocs) ? commitDocs : [])) {
    const d = row?.data || {};
    const docEnv = d.dataEnv ? (d.dataEnv === 'live' ? 'live' : 'pilot') : dataEnv;
    if (docEnv !== dataEnv) continue;
    if (d.recordKind === SUPPLIER_FUND_RECORD_KINDS.VOUCHER_ITEM || String(row.id || '').startsWith('SVCH__')) {
      vouchers.push({ ...d, voucherKey: d.voucherKey || row.id });
    }
  }

  const preview = await buildSupplierFundSheetSyncPreview({
    targetSheetId,
    targetSheetSha256,
    dataEnv,
    vouchers,
    allocations,
    accounts
  });

  return jsonResponse(preview, 200, corsHeaders);
}

function canSyncSupplierEmailsFromSheet(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isCtv === true) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'ctv' || role === 'sales') return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
    || actor.isProduct === true
    || ['super_admin', 'admin', 'founder', 'director', 'agm', 'product', 'ops_product'].includes(role)
  );
}

const SUPPLIER_EMAIL_SYNC_TAB = 'EMAIL NHÀ CUNG CẤP';
const SUPPLIER_EMAIL_SYNC_RANGE = "'EMAIL NHÀ CUNG CẤP'!A4:I2000";
const SUPPLIER_EMAIL_CURSOR_DOC_ID = 'bridge_cursor_supplier_emails';

async function handleSyncSupplierEmailsFromSheet(env, saToken, actor, body, fetcher, corsHeaders) {
  const dryRun = body?.dryRun === true;
  if (!dryRun) {
    const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
    if (roBlock) return roBlock;
  }
  if (!canSyncSupplierEmailsFromSheet(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FORBIDDEN',
        message: 'Chỉ Founder / Quản trị / Quản lý vận hành mới có quyền đồng bộ Email NCC từ Google Sheet.'
      },
      403,
      corsHeaders
    );
  }

  const requestedSheetId = String(body?.sheetId || body?.spreadsheetId || body?.targetSheetId || '').trim();
  if (requestedSheetId) {
    assertNotForbiddenTemplateSheet(requestedSheetId, env);
  }
  const sysDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const configuredSheetId = resolveSupplierMasterSheetId(env, sysDoc?.data || {});
  const sheetId = configuredSheetId || NGUON_HANG_4TABS_SYNC_SPEC.spreadsheetId;
  if (requestedSheetId && requestedSheetId !== sheetId) {
    return jsonResponse(
      {
        ok: false,
        error: 'UNAUTHORIZED_SHEET_ID',
        message: 'Không được phép đọc từ bảng tính khác với SUPPLIER_MASTER_SHEET_ID đã cấu hình.'
      },
      403,
      corsHeaders
    );
  }
  assertNotForbiddenTemplateSheet(sheetId, env);
  if (await isForbiddenTargetSheetId(sheetId)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN_PRICE_SHEET_ID', message: 'Cấm truy cập Sheet giá gốc.' },
      403,
      corsHeaders
    );
  }

  let rawSheetRows = Array.isArray(body?.rows) ? body.rows : null;
  let sheetsAuthToken = '';
  const hasInlineRows = Array.isArray(rawSheetRows);

  if (!hasInlineRows) {
    try {
      sheetsAuthToken = (env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY)
        ? await getGoogleSheetsDriveSaToken(env, fetcher)
        : saToken;
    } catch {
      try {
        sheetsAuthToken = await getCachedGoogleSaAccessToken(env, SHEETS_READONLY_SCOPE, fetcher);
      } catch {
        sheetsAuthToken = saToken;
      }
    }
    const readUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(SUPPLIER_EMAIL_SYNC_RANGE)}?valueRenderOption=UNFORMATTED_VALUE`;
    const sheetRes = await fetcher(readUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${sheetsAuthToken}` }
    });
    if (!sheetRes || !sheetRes.ok) {
      const errDetail = sheetRes ? await sheetRes.text().catch(() => '') : 'NO_RESPONSE';
      const saEmailHint = String(env?.FB_SA_CLIENT_EMAIL || '').trim();
      const statusNum = sheetRes?.status || 0;
      const permNote = (statusNum === 403 || statusNum === 404) && saEmailHint
        ? ` Hãy chia sẻ quyền Chỉnh sửa (Editor) File Nguồn hàng (${sheetId}) cho Service Account: ${saEmailHint}.`
        : '';
      return jsonResponse(
        {
          ok: false,
          error: 'SHEETS_READ_FAILED',
          upstreamStatus: statusNum,
          serviceAccountEmail: saEmailHint || undefined,
          sheetId,
          message: `Không thể đọc tab ${SUPPLIER_EMAIL_SYNC_TAB} từ Google Sheets (HTTP ${statusNum}).${permNote}`,
          detail: errDetail.slice(0, 240)
        },
        502,
        corsHeaders
      );
    }
    const sheetJson = await sheetRes.json().catch(() => ({}));
    rawSheetRows = Array.isArray(sheetJson?.values) ? sheetJson.values : [];
  }

  const rowOffset = hasInlineRows ? Math.max(0, Math.floor(Number(body?.rowOffset ?? 3) || 0)) : 3;
  const parsedRows = parseIntegratedEmailRows({ rows: rawSheetRows, rowOffset });

  const [supplierDocs, facilityDocs, queueDoc, cursorDoc] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.FACILITIES, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => []),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, SUPPLIER_EMAIL_CURSOR_DOC_ID, fetcher).catch(() => null)
  ]);

  const { byCode, facilityOwnerById, byUniqueTtksId } = buildSupplierEmailLookupMaps(supplierDocs, facilityDocs);

  const matchedMap = new Map();
  const ambiguousEntries = [];
  const warnings = [];
  const writebackCodes = [];
  const preservedManualVerifiedCodes = [];
  const matchedByCounts = { supplier_code: 0, facility_id: 0, unique_ttks_id: 0 };
  const forceOverwriteManualVerified = body?.forceOverwriteManualVerified === true;
  const nowIso = new Date().toISOString();

  for (const row of parsedRows) {
    const match = resolveSupplierEmailMatch({ row, byCode, facilityOwnerById, byUniqueTtksId });
    if (!match.ok || !match.doc) {
      ambiguousEntries.push({
        entryId: cleanOpsDocId(`amb_sync_mail_${match.supplierCode || row.inputCode || 'nocode'}_${row.facilityId || 'nofid'}_${row.rowNumber}`, 96),
        rowNumber: row.rowNumber,
        supplierCode: match.supplierCode || row.inputCode || '',
        facilityId: row.facilityId || '',
        ttksId: row.ttksId || '',
        expectedFacilityId: match.expectedFacilityId || '',
        candidateIds: Array.isArray(match.candidateIds) ? match.candidateIds : [],
        facilityName: row.supplierName || match.supplierCode || `Row #${row.rowNumber}`,
        reason: match.reason || 'UNMATCHED_SUPPLIER_EMAIL_ROW',
        source: 'sync_supplier_emails_from_sheet',
        status: 'pending',
        createdAt: nowIso
      });
      continue;
    }

    const doc = match.doc;
    const canonicalCode = doc.supplierCode;
    const sanitized = sanitizeSupplierBookingToAndCc(row.rawTo, row.rawCc);
    const validTo = sanitized.to;
    if (row.rawTo && !validTo) {
      warnings.push({
        rowNumber: row.rowNumber,
        supplierCode: canonicalCode,
        code: 'INVALID_TO_EMAIL',
        value: row.rawTo
      });
    }
    const { warnings: ccWarns } = normalizeSupplierCcList(row.rawCc, validTo);
    for (const w of ccWarns) warnings.push({ rowNumber: row.rowNumber, supplierCode: canonicalCode, ...w });
    const ccList = sanitized.ccList;
    const ccText = sanitized.ccText;

    const rawSheetStatus = sanitizeOpsText(row.emailVerifiedStatus || '', 80);
    const wantsVerified = isAutoFillEligibleSupplierEmailStatus(rawSheetStatus);
    const emailVerified = Boolean(wantsVerified && validTo);
    const emailVerifiedStatus = canonicalizeSupplierEmailStatus(rawSheetStatus, validTo);

    const finalFacilityId = row.facilityId || cleanOpsDocId(doc.facilityId || '', 96);
    const finalTtksId = row.ttksId || sanitizeOpsText(doc.ttksId || '', 64);

    if (matchedByCounts[match.matchedBy] !== undefined) {
      matchedByCounts[match.matchedBy] += 1;
    }

    if (match.needsColAWriteback) {
      writebackCodes.push({
        rowNumber: row.rowNumber,
        supplierCode: canonicalCode,
        shortSupplierCode: normalizeShortSupplierCode(doc.shortSupplierCode) || canonicalCode,
        facilityId: finalFacilityId,
        ttksId: finalTtksId
      });
    }

    const existingVerifiedEmail = doc.emailVerified === true ? normalizeEmail(doc.bookingEmail) : '';
    const existingImportSource = String(doc.emailImportSource || '').trim().toLowerCase();
    const isExistingManuallyVerified = Boolean(
      existingVerifiedEmail && (
        doc.emailVerifiedManual === true
        || existingImportSource === 'manual'
        || (Boolean(doc.emailVerifiedBy) && existingImportSource !== 'sync_supplier_emails_from_sheet')
      )
    );
    const hasExplicitSheetDowngrade = Boolean(
      rawSheetStatus && !isAutoFillEligibleSupplierEmailStatus(rawSheetStatus)
    );
    const preserveManualVerified = Boolean(
      !forceOverwriteManualVerified
      && existingVerifiedEmail
      && isExistingManuallyVerified
      && !hasExplicitSheetDowngrade
    );
    if (preserveManualVerified) {
      preservedManualVerifiedCodes.push(canonicalCode);
    }

    const preservedCcList = Array.isArray(doc.bookingCcEmails) ? doc.bookingCcEmails : [];
    const preservedCcText = normalizeSupplierCcSemicolonT30(preservedCcList, existingVerifiedEmail);

    matchedMap.set(canonicalCode, {
      rowNumber: row.rowNumber,
      supplierCode: canonicalCode,
      shortSupplierCode: normalizeShortSupplierCode(doc.shortSupplierCode) || canonicalCode,
      supplierName: doc.name || row.supplierName || canonicalCode,
      matchedBy: match.matchedBy,
      facilityId: finalFacilityId,
      ttksId: finalTtksId,
      bookingEmail: preserveManualVerified ? existingVerifiedEmail : validTo,
      bookingCc: preserveManualVerified ? preservedCcText : ccText,
      bookingCcText: preserveManualVerified ? preservedCcText : ccText,
      bookingCcEmails: preserveManualVerified ? preservedCcList : ccList,
      emailVerified: preserveManualVerified ? true : emailVerified,
      emailVerifiedStatus: preserveManualVerified ? (doc.emailVerifiedStatus || 'Đã xác minh') : emailVerifiedStatus,
      emailStatus: preserveManualVerified ? (doc.emailStatus || doc.emailVerifiedStatus || 'Đã xác minh') : emailVerifiedStatus,
      preserveManualVerified
    });
  }

  const matched = Array.from(matchedMap.values());
  const verifiedCount = matched.filter((m) => m.emailVerified === true).length;

  const previousRowCount = Math.max(
    0,
    Math.floor(Number(cursorDoc?.data?.previousRowCount ?? cursorDoc?.data?.lastValidRowCount ?? 0) || 0)
  );
  if (!dryRun && previousRowCount > 0 && matched.length < previousRowCount * 0.5 && body?.forceAllowShrink !== true) {
    const dropPct = Math.round(((previousRowCount - matched.length) / previousRowCount) * 1000) / 10;
    return jsonResponse(
      {
        ok: false,
        error: 'ABORT_SUSPECTED_WIPE',
        previousRowCount,
        incomingValidCount: matched.length,
        dropPct,
        message: `Chặn đồng bộ do số lượng NCC khớp giảm ${dropPct}% so với lần trước (${previousRowCount} -> ${matched.length}).`
      },
      409,
      corsHeaders
    );
  }

  if (dryRun) {
    return jsonResponse({
      ok: true,
      action: 'sync_supplier_emails_from_sheet',
      sheetId,
      sourceTab: SUPPLIER_EMAIL_SYNC_TAB,
      sourceRange: SUPPLIER_EMAIL_SYNC_RANGE,
      dryRun: true,
      totalParsed: parsedRows.length,
      matchedCount: matched.length,
      writtenCount: 0,
      verifiedCount,
      preservedManualVerifiedCount: preservedManualVerifiedCodes.length,
      preservedManualVerifiedCodes: preservedManualVerifiedCodes.slice(0, 100),
      ambiguousCount: ambiguousEntries.length,
      warningCount: warnings.length,
      warnings: warnings.slice(0, 200),
      writebackCodes,
      writebackAppliedCount: 0,
      writebackSkippedReason: '',
      matchedByCounts,
      previewRows: matched.slice(0, 50)
    }, 200, corsHeaders);
  }

  // Write matched emails strictly to existing ops_suppliers docs (NEVER touches orders or Col J; preserves supplierCode/shortSupplierCode)
  let writtenCount = 0;
  for (let i = 0; i < matched.length; i += INTEGRATED_CHUNK_SIZE) {
    const chunk = matched.slice(i, i + INTEGRATED_CHUNK_SIZE);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const item of chunk) {
        if (item.preserveManualVerified) {
          tx.set(OPS_COLLECTIONS.SUPPLIERS, item.supplierCode, {
            ttksId: item.ttksId,
            facilityId: item.facilityId,
            updatedBy: actor.email || 'admin',
            updatedAt: nowIso
          }, {
            updateMask: [
              'ttksId',
              'facilityId',
              'updatedBy',
              'updatedAt'
            ]
          });
          continue;
        }
        tx.set(OPS_COLLECTIONS.SUPPLIERS, item.supplierCode, {
          bookingEmail: item.bookingEmail,
          bookingCc: item.bookingCc || '',
          bookingCcText: item.bookingCcText || '',
          bookingCcEmails: item.bookingCcEmails,
          emailVerified: item.emailVerified,
          emailVerifiedStatus: item.emailVerifiedStatus,
          emailStatus: item.emailStatus,
          emailVerifiedManual: false,
          ...(item.emailVerified ? {} : { emailVerifiedBy: '', emailVerifiedAt: '' }),
          ttksId: item.ttksId,
          facilityId: item.facilityId,
          emailImportSource: 'sync_supplier_emails_from_sheet',
          updatedBy: actor.email || 'admin',
          updatedAt: nowIso
        }, {
          updateMask: [
            'bookingEmail',
            'bookingCc',
            'bookingCcText',
            'bookingCcEmails',
            'emailVerified',
            'emailVerifiedStatus',
            'emailStatus',
            'emailVerifiedManual',
            ...(item.emailVerified ? [] : ['emailVerifiedBy', 'emailVerifiedAt']),
            'ttksId',
            'facilityId',
            'emailImportSource',
            'updatedBy',
            'updatedAt'
          ]
        });
      }
    }, { fetcher });
    writtenCount += chunk.length;
  }

  // Persist ambiguous queue & cursor + audit log
  await runFirestoreTransaction(env, saToken, async (tx) => {
    if (ambiguousEntries.length > 0) {
      const qName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID);
      const snap = await tx.batchGet([qName]);
      const prev = Array.isArray(snap.get(qName)?.data?.entries)
        ? snap.get(qName).data.entries.slice()
        : (Array.isArray(queueDoc?.data?.entries) ? queueDoc.data.entries.slice() : []);
      const seen = new Set(prev.map((e) => e?.entryId).filter(Boolean));
      let added = 0;
      for (const a of ambiguousEntries) {
        if (seen.has(a.entryId)) continue;
        seen.add(a.entryId);
        prev.push(a);
        added += 1;
      }
      if (added > 0) {
        tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, { entries: prev, updatedAt: nowIso });
      }
    }
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, SUPPLIER_EMAIL_CURSOR_DOC_ID, {
      cursorId: SUPPLIER_EMAIL_CURSOR_DOC_ID,
      domain: 'supplier_emails',
      workbookId: sheetId,
      previousRowCount: matched.length,
      lastValidRowCount: matched.length,
      lastSyncAt: nowIso,
      updatedAt: nowIso
    });
    appendOpsAuditInTx(tx, {
      actor,
      action: 'sync_supplier_emails_from_sheet',
      entityType: 'supplier_email_sync',
      entityId: sheetId,
      dataEnv: 'shared',
      detail: {
        sheetId,
        totalParsed: parsedRows.length,
        writtenCount,
        verifiedCount,
        ambiguousCount: ambiguousEntries.length,
        matchedByCounts
      }
    });
  }, { fetcher });

  // Optional safe Column A writeback ONLY for rows where Col A was blank (NEVER overwrites existing codes or touches Col J)
  let writebackAppliedCount = 0;
  let writebackSkippedReason = '';
  if (body?.writebackColA === true && writebackCodes.length > 0) {
    try {
      const writeToken = sheetsAuthToken
        || ((env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY)
          ? await getGoogleSheetsDriveSaToken(env, fetcher)
          : saToken);
      const escapedTab = SUPPLIER_EMAIL_SYNC_TAB.replace(/'/g, "''");
      const dataPayload = writebackCodes
        .filter((w) => Number.isInteger(w.rowNumber) && w.rowNumber >= 2)
        .map((w) => ({
          range: `'${escapedTab}'!A${w.rowNumber}`,
          values: [[w.shortSupplierCode || w.supplierCode]]
        }));
      if (dataPayload.length > 0) {
        const wbRes = await fetcher(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${writeToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              valueInputOption: 'RAW',
              data: dataPayload
            })
          }
        );
        if (wbRes && wbRes.ok) {
          writebackAppliedCount = dataPayload.length;
        } else {
          writebackSkippedReason = `SHEETS_WRITEBACK_HTTP_${wbRes?.status || 0}`;
        }
      }
    } catch (err) {
      writebackSkippedReason = err?.code || err?.message || 'SHEETS_WRITEBACK_SCOPE_MISSING';
    }
  }

  return jsonResponse({
    ok: true,
    action: 'sync_supplier_emails_from_sheet',
    sheetId,
    sourceTab: SUPPLIER_EMAIL_SYNC_TAB,
    sourceRange: SUPPLIER_EMAIL_SYNC_RANGE,
    dryRun: false,
    totalParsed: parsedRows.length,
    matchedCount: matched.length,
    writtenCount,
    verifiedCount,
    preservedManualVerifiedCount: preservedManualVerifiedCodes.length,
    preservedManualVerifiedCodes: preservedManualVerifiedCodes.slice(0, 100),
    ambiguousCount: ambiguousEntries.length,
    warningCount: warnings.length,
    warnings: warnings.slice(0, 200),
    writebackCodes,
    writebackAppliedCount,
    writebackSkippedReason,
    matchedByCounts
  }, 200, corsHeaders);
}

/* ============================================================================
 * v6.8.43 (T21-M06 — Quản lý Khoản dư / Cấn trừ NCC CT000001 + Sheet 2027)
 * Strictly reuses existing Firestore collection `ops_fund_ledgers` via additive
 *   - recordKind: 'supplier_credit'
 *   - recordKind: 'supplier_credit_offset'
 * Zero new Firestore collections, zero fake bank cashflow (`affectsBankCashflow: false`).
 * ============================================================================ */

export const SUPPLIER_CREDIT_RECORD_KIND = 'supplier_credit';
export const SUPPLIER_CREDIT_OFFSET_RECORD_KIND = 'supplier_credit_offset';
const SUPPLIER_CREDIT_EXPIRING_SOON_DAYS = 30;

function formatCreditVndLabel(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  return `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

function normalizeExactCreditSupplierCode(raw) {
  return cleanOpsDocId(String(raw || '').trim().toUpperCase(), 48).toUpperCase();
}

function resolveSupplierCreditDocId(creditIdOrCode, dataEnv = 'pilot') {
  const raw = cleanOpsDocId(String(creditIdOrCode || '').trim(), 96);
  if (!raw) return '';
  if (raw.toUpperCase().startsWith('SCRED__')) return raw;
  const code = raw.toUpperCase();
  if (/^CT\d{6,}$/.test(code)) {
    const env = dataEnv === 'live' ? 'live' : 'pilot';
    return cleanOpsDocId(`SCRED__${env}__${code}`, 96);
  }
  return raw;
}

function canReadSupplierCredits(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isCtv === true) return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX) return false;
  if (subrole === ACCOUNTING_SUBROLES.GENERAL || subrole === ACCOUNTING_SUBROLES.PAYMENT) return true;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || actor.isManager === true
    || actor.isAccountant === true
    || actor.isStrictAccountant === true
  );
}

function canCreateOrProposeSupplierCredit(actor) {
  if (!actor || typeof actor !== 'object' || isPilotPersonaReadOnly(actor)) return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX) return false;
  if (actor.isSuperAdmin === true) return true;
  return subrole === ACCOUNTING_SUBROLES.GENERAL || subrole === ACCOUNTING_SUBROLES.PAYMENT;
}

function canApproveSupplierCreditOffset(actor) {
  if (!actor || typeof actor !== 'object' || isPilotPersonaReadOnly(actor)) return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.PAYMENT) return false;
  if (actor.isSuperAdmin === true) return true;
  return subrole === ACCOUNTING_SUBROLES.GENERAL;
}

function supplierCreditForbiddenResponse(corsHeaders, error = 'SUPPLIER_CREDIT_FORBIDDEN', message = '') {
  return jsonResponse(
    {
      ok: false,
      error,
      message: message || 'Tài khoản không có quyền thao tác Khoản dư / Cấn trừ NCC.'
    },
    403,
    corsHeaders
  );
}

function getIsoDateDaysDiff(targetIso, todayIso) {
  const t = normalizeIsoDate(targetIso);
  const b = normalizeIsoDate(todayIso);
  if (!t || !b) return null;
  const tMs = Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1, Number(t.slice(8, 10)));
  const bMs = Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, Number(b.slice(8, 10)));
  return Math.round((tMs - bMs) / 86400000);
}

function hydrateSupplierCreditRecord(rawDoc = {}, docId = '', pendingByCreditId = new Map(), todayIso = '') {
  const d = rawDoc && typeof rawDoc === 'object' ? rawDoc : {};
  const creditId = String(d.creditId || docId || '').trim();
  const creditCode = String(d.creditCode || '').trim().toUpperCase();
  const supplierCode = normalizeExactCreditSupplierCode(d.supplierCode || d.supplierId || '');
  const bal = computeSupplierCreditBalance({
    openingVnd: d.openingVnd,
    additionsVnd: d.additionsVnd,
    allocationsVnd: d.allocationsVnd,
    refundsVnd: d.refundsVnd,
    adjustmentsVnd: d.adjustmentsVnd
  });
  const pendingFromMap = pendingByCreditId instanceof Map
    ? (pendingByCreditId.get(creditId) ?? pendingByCreditId.get(creditCode) ?? null)
    : null;
  const reservedPendingVnd = pendingFromMap !== null
    ? Math.max(0, Math.round(Number(pendingFromMap) || 0))
    : Math.max(0, Math.round(Number(d.reservedPendingVnd) || 0));
  const availableRemainingVnd = Math.max(0, bal.remainingVnd - reservedPendingVnd);
  const expiresAt = normalizeIsoDate(d.expiresAt);
  const daysUntilExpiry = expiresAt && todayIso ? getIsoDateDaysDiff(expiresAt, todayIso) : null;
  const isExpired = Boolean(expiresAt && daysUntilExpiry !== null && daysUntilExpiry < 0);
  const isExpiringSoon = Boolean(
    expiresAt
    && bal.remainingVnd > 0
    && daysUntilExpiry !== null
    && daysUntilExpiry >= 0
    && daysUntilExpiry <= SUPPLIER_CREDIT_EXPIRING_SOON_DAYS
  );

  return {
    creditId,
    creditCode,
    recordKind: SUPPLIER_CREDIT_RECORD_KIND,
    dataEnv: d.dataEnv === 'live' ? 'live' : 'pilot',
    supplierCode,
    supplierName: sanitizeOpsText(d.supplierName || supplierCode, 160),
    creditType: SUPPLIER_CREDIT_TYPES.includes(String(d.creditType || '').trim().toLowerCase())
      ? String(d.creditType).trim().toLowerCase()
      : 'overpayment_cancel',
    openingVnd: bal.openingVnd,
    additionsVnd: bal.additionsVnd,
    allocationsVnd: bal.allocationsVnd,
    refundsVnd: bal.refundsVnd,
    adjustmentsVnd: bal.adjustmentsVnd,
    remainingVnd: bal.remainingVnd,
    reservedPendingVnd,
    availableRemainingVnd,
    isOpening2027: Boolean(d.isOpening2027),
    expiresAt,
    daysUntilExpiry,
    isExpired,
    isExpiringSoon,
    sourceOrderCode: cleanOpsDocId(String(d.sourceOrderCode || '').trim().toUpperCase(), 48).toUpperCase(),
    sourceRef: sanitizeOpsText(d.sourceRef || '', 120),
    sheetRowNumber: Number.isInteger(Number(d.sheetRowNumber)) && Number(d.sheetRowNumber) > 0 ? Number(d.sheetRowNumber) : null,
    colEPreserved: d.colEPreserved !== false,
    note: sanitizeOpsText(d.note || '', 400),
    status: bal.remainingVnd === 0 ? 'fully_allocated' : (String(d.status || 'active').trim().toLowerCase() || 'active'),
    version: Math.max(1, Math.floor(Number(d.version) || 1)),
    affectsBankCashflow: false,
    createsBankStatement: false,
    accountingImpact: 'NON_CASH_OFFSET',
    createdBy: String(d.createdBy || ''),
    createdByName: sanitizeOpsText(d.createdByName || '', 80),
    createdAt: String(d.createdAt || ''),
    updatedBy: String(d.updatedBy || ''),
    updatedAt: String(d.updatedAt || d.createdAt || '')
  };
}

/**
 * Pure expiring-first auto-suggest offset calculator for exact `supplierCode`.
 * Strictly isolates by exact `supplierCode` (never merges across legal entities).
 * Sorts by `expiresAt` ASC (credits with expiry before undated credits), then `createdAt` ASC.
 */
export function computeExpiringFirstAutoSuggestOffsets(credits = [], {
  supplierCode = '',
  payableAmountVnd = 0,
  todayIso = '',
  includeExpired = false
} = {}) {
  const exactSupCode = normalizeExactCreditSupplierCode(supplierCode);
  const payable = Math.max(0, Math.round(Number(payableAmountVnd) || 0));
  const effToday = normalizeIsoDate(todayIso) || new Date().toISOString().slice(0, 10);

  const eligible = (Array.isArray(credits) ? credits : [])
    .filter((c) => {
      if (!c || typeof c !== 'object') return false;
      if (normalizeExactCreditSupplierCode(c.supplierCode) !== exactSupCode) return false;
      if (c.status === 'cancelled' || c.status === 'closed') return false;
      const avail = Math.max(0, Math.round(Number(c.availableRemainingVnd ?? c.remainingVnd) || 0));
      if (avail <= 0) return false;
      const exp = normalizeIsoDate(c.expiresAt);
      if (!includeExpired && exp && exp < effToday) return false;
      return true;
    })
    .slice()
    .sort((a, b) => {
      const expA = normalizeIsoDate(a.expiresAt);
      const expB = normalizeIsoDate(b.expiresAt);
      if (expA && expB && expA !== expB) return expA.localeCompare(expB);
      if (expA && !expB) return -1;
      if (!expA && expB) return 1;
      const createdCmp = String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
      if (createdCmp !== 0) return createdCmp;
      return String(a.creditCode || '').localeCompare(String(b.creditCode || ''));
    });

  let remainingPayable = payable;
  let totalSuggestedOffsetVnd = 0;
  const items = [];

  for (const c of eligible) {
    if (remainingPayable <= 0) break;
    const avail = Math.max(0, Math.round(Number(c.availableRemainingVnd ?? c.remainingVnd) || 0));
    if (avail <= 0) continue;
    const suggestedOffsetVnd = Math.min(avail, remainingPayable);
    items.push({
      creditId: String(c.creditId || ''),
      creditCode: String(c.creditCode || ''),
      supplierCode: exactSupCode,
      supplierName: String(c.supplierName || exactSupCode),
      creditType: String(c.creditType || ''),
      expiresAt: normalizeIsoDate(c.expiresAt),
      createdAt: String(c.createdAt || ''),
      version: Math.max(1, Math.floor(Number(c.version) || 1)),
      availableRemainingVnd: avail,
      suggestedOffsetVnd,
      creditRemainingAfterVnd: avail - suggestedOffsetVnd
    });
    totalSuggestedOffsetVnd += suggestedOffsetVnd;
    remainingPayable -= suggestedOffsetVnd;
  }

  const remainingBankPayVnd = Math.max(0, payable - totalSuggestedOffsetVnd);
  return {
    supplierCode: exactSupCode,
    payableAmountVnd: payable,
    totalSuggestedOffsetVnd,
    remainingBankPayVnd,
    affectsBankCashflow: false,
    sortOrder: 'expiresAt_asc_createdAt_asc',
    splitFormulaText: `${formatCreditVndLabel(payable)} - ${formatCreditVndLabel(totalSuggestedOffsetVnd)} = ${formatCreditVndLabel(remainingBankPayVnd)}`,
    items
  };
}

function parseSheetCreditVnd(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  const s = String(raw ?? '').trim().replace(/[đdVN\s]/gi, '');
  if (!s) return 0;
  const clean = s.replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(/,/g, '');
  const num = Number(clean);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
}

function normalizeSheetCreditType(raw) {
  const v = foldVi(raw || '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (SUPPLIER_CREDIT_TYPES.includes(v)) return v;
  if (v.includes('coc') || v.includes('deposit')) return 'deposit_retention';
  if (v.includes('thuong') || v.includes('incentive')) return 'incentive';
  if (v.includes('chiet_khau') || v.includes('kickback') || v.includes('hoa_hong')) return 'kickback';
  return 'overpayment_cancel';
}

function parseSheetExpiryIso(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dm = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dm) {
    return `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
  }
  return '';
}

export function parseSupplierCreditSheet2027Rows(rawRows = [], { rowOffset = 0 } = {}) {
  const rows = Array.isArray(rawRows) ? rawRows : [];
  const parsed = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = Array.isArray(rows[i]) ? rows[i] : [];
    const rowNumber = rowOffset + i + 1;
    const colA = String(row[0] ?? '').trim();
    const colB = String(row[1] ?? '').trim();
    const colC = String(row[2] ?? '').trim();
    const colD = String(row[3] ?? '').trim();
    const colE = row[4] ?? '';
    const colF = row[5] ?? '';
    const colG = row[6] ?? '';
    const colH = String(row[7] ?? '').trim();
    const colI = String(row[8] ?? '').trim();

    if (!colA && !colB && !colC && !colE && !colF) continue;
    // Skip header row
    const headFold = foldVi(`${colA} ${colB} ${colC}`);
    if (i === 0 && (headFold.includes('ma ncc') || headFold.includes('ten ncc') || headFold.startsWith('stt'))) {
      continue;
    }

    const candidateB = normalizeExactCreditSupplierCode(colB);
    const candidateA = normalizeExactCreditSupplierCode(colA);
    const supplierCode = (candidateB && !/^\d+$/.test(candidateB))
      ? candidateB
      : ((candidateA && !/^\d+$/.test(candidateA)) ? candidateA : '');
    if (!supplierCode) continue;

    const amountFromF = parseSheetCreditVnd(colF);
    const amountFromE = parseSheetCreditVnd(colE);
    const openingVnd = amountFromF > 0 ? amountFromF : amountFromE;
    if (openingVnd <= 0) continue;

    parsed.push({
      rowNumber,
      supplierCode,
      supplierName: sanitizeOpsText(colC || supplierCode, 160),
      creditType: normalizeSheetCreditType(colD),
      colERawPreserved: colE,
      openingVnd,
      expiresAt: parseSheetExpiryIso(colG),
      sourceOrderCode: cleanOpsDocId(colH.toUpperCase(), 48).toUpperCase(),
      note: sanitizeOpsText(colI, 400)
    });
  }
  return parsed;
}

function buildSheet2027PermissionRequiredResponse(env, upstreamStatus, corsHeaders) {
  const saEmail = String(env?.FB_SA_CLIENT_EMAIL || '').trim() || 'Service Account Google Cloud chưa cấu hình';
  return jsonResponse(
    {
      ok: false,
      error: 'SHEET_PERMISSION_REQUIRED',
      failClosed: true,
      upstreamStatus: Number(upstreamStatus) || 403,
      sheetId: SUPPLIER_CREDIT_2027_SHEET_ID,
      serviceAccountEmail: saEmail,
      preserveColE: true,
      message: `Chưa có quyền truy cập Google Sheet Cấn trừ NCC 2027 (${SUPPLIER_CREDIT_2027_SHEET_ID}) cho Service Account (${saEmail}) [HTTP ${upstreamStatus}]. Vui lòng cấp quyền Editor cho Service Account trên Sheet ${SUPPLIER_CREDIT_2027_SHEET_ID} rồi thử đồng bộ lại.`
    },
    403,
    corsHeaders
  );
}

async function handleListSupplierCredits(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const subroleBlock = assertAccountingSubroleAllowed(
    actor,
    [ACCOUNTING_SUBROLES.GENERAL, ACCOUNTING_SUBROLES.PAYMENT],
    corsHeaders
  );
  if (subroleBlock) return subroleBlock;
  if (!canReadSupplierCredits(actor)) {
    return supplierCreditForbiddenResponse(corsHeaders);
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const filterSupplierCode = normalizeExactCreditSupplierCode(body?.supplierCode || body?.supplierId || '');
  const filterType = String(body?.creditType || '').trim().toLowerCase();
  const filterStatus = String(body?.status || '').trim().toLowerCase();
  const q = sanitizeOpsText(body?.q || '', 120).toLowerCase();
  const todayIso = new Date(nowMs).toISOString().slice(0, 10);

  const allDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.FUND_LEDGERS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  ).catch(() => []);

  const rawCredits = [];
  const proposals = [];
  const pendingByCreditId = new Map();

  for (const row of (Array.isArray(allDocs) ? allDocs : [])) {
    const d = row?.data || {};
    const kind = String(d.recordKind || '').trim().toLowerCase();
    const docEnv = d.dataEnv ? (d.dataEnv === 'live' ? 'live' : 'pilot') : dataEnv;
    if (docEnv !== dataEnv) continue;

    if (kind === SUPPLIER_CREDIT_RECORD_KIND) {
      rawCredits.push({ id: row.id, data: d });
    } else if (kind === SUPPLIER_CREDIT_OFFSET_RECORD_KIND) {
      const prop = {
        ...d,
        proposalId: String(d.proposalId || row.id || ''),
        creditId: String(d.creditId || ''),
        creditCode: String(d.creditCode || '').trim().toUpperCase(),
        supplierCode: normalizeExactCreditSupplierCode(d.supplierCode || d.targetSupplierCode || ''),
        targetSupplierCode: normalizeExactCreditSupplierCode(d.targetSupplierCode || d.supplierCode || ''),
        targetOrderCode: cleanOpsDocId(String(d.targetOrderCode || d.orderCode || '').trim().toUpperCase(), 48).toUpperCase(),
        amountVnd: Math.max(0, Math.round(Number(d.amountVnd) || 0)),
        status: String(d.status || 'pending_approval').trim().toLowerCase(),
        affectsBankCashflow: false
      };
      proposals.push(prop);
      if (prop.status === 'pending_approval') {
        if (prop.creditId) {
          pendingByCreditId.set(prop.creditId, (pendingByCreditId.get(prop.creditId) || 0) + prop.amountVnd);
        }
        if (prop.creditCode) {
          pendingByCreditId.set(prop.creditCode, (pendingByCreditId.get(prop.creditCode) || 0) + prop.amountVnd);
        }
      }
    }
  }

  const allCredits = rawCredits
    .map((r) => hydrateSupplierCreditRecord(r.data, r.id, pendingByCreditId, todayIso))
    .sort((a, b) => String(a.creditCode || '').localeCompare(String(b.creditCode || '')));

  proposals.sort((a, b) => String(b.proposedAt || b.createdAt || '').localeCompare(String(a.proposedAt || a.createdAt || '')));

  // Company-wide summary across ALL credits in this dataEnv (Founder/Accountant view)
  const pendingProposalsAll = proposals.filter((p) => p.status === 'pending_approval');
  const companyWideSummary = {
    totalCreditsCount: allCredits.length,
    totalOpeningVnd: allCredits.reduce((s, c) => s + c.openingVnd, 0),
    totalAdditionsVnd: allCredits.reduce((s, c) => s + c.additionsVnd, 0),
    totalAllocatedVnd: allCredits.reduce((s, c) => s + c.allocationsVnd, 0),
    totalRefundedVnd: allCredits.reduce((s, c) => s + c.refundsVnd, 0),
    totalRemainingVnd: allCredits.reduce((s, c) => s + c.remainingVnd, 0),
    totalPendingOffsetVnd: pendingProposalsAll.reduce((s, p) => s + p.amountVnd, 0),
    pendingProposalsCount: pendingProposalsAll.length,
    expiringSoonCount: allCredits.filter((c) => c.isExpiringSoon).length,
    affectsBankCashflow: false
  };

  // Strict exact-supplierCode grouping (NEVER merging across different legal entities / supplierCodes!)
  const bySupplierMap = new Map();
  for (const c of allCredits) {
    const key = c.supplierCode;
    if (!key) continue;
    if (!bySupplierMap.has(key)) {
      bySupplierMap.set(key, {
        supplierCode: key,
        supplierName: c.supplierName,
        creditsCount: 0,
        openingVnd: 0,
        additionsVnd: 0,
        allocatedVnd: 0,
        refundedVnd: 0,
        remainingVnd: 0,
        pendingOffsetVnd: 0,
        availableRemainingVnd: 0,
        pendingProposalsCount: 0,
        expiringSoonCount: 0,
        credits: []
      });
    }
    const bucket = bySupplierMap.get(key);
    bucket.creditsCount += 1;
    bucket.openingVnd += c.openingVnd;
    bucket.additionsVnd += c.additionsVnd;
    bucket.allocatedVnd += c.allocationsVnd;
    bucket.refundedVnd += c.refundsVnd;
    bucket.remainingVnd += c.remainingVnd;
    bucket.pendingOffsetVnd += c.reservedPendingVnd;
    bucket.availableRemainingVnd += c.availableRemainingVnd;
    if (c.isExpiringSoon) bucket.expiringSoonCount += 1;
    bucket.credits.push(c);
  }
  for (const p of pendingProposalsAll) {
    if (p.supplierCode && bySupplierMap.has(p.supplierCode)) {
      bySupplierMap.get(p.supplierCode).pendingProposalsCount += 1;
    }
  }
  const bySupplier = Array.from(bySupplierMap.values()).sort(
    (a, b) => b.remainingVnd - a.remainingVnd || a.supplierCode.localeCompare(b.supplierCode)
  );

  // Filtered view
  const credits = allCredits.filter((c) => {
    if (filterSupplierCode && c.supplierCode !== filterSupplierCode) return false;
    if (filterType && filterType !== 'all' && c.creditType !== filterType) return false;
    if (filterStatus && filterStatus !== 'all' && c.status !== filterStatus) return false;
    if (q) {
      const hay = `${c.creditCode} ${c.supplierCode} ${c.supplierName} ${c.sourceOrderCode} ${c.note}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const filteredProposals = filterSupplierCode
    ? proposals.filter((p) => p.supplierCode === filterSupplierCode)
    : proposals;

  const suggestForSupplierCode = normalizeExactCreditSupplierCode(body?.suggestForSupplierCode || '');
  const payableAmountVnd = Math.max(0, Math.round(Number(body?.payableAmountVnd) || 0));
  const autoSuggestOffsets = suggestForSupplierCode && payableAmountVnd > 0
    ? computeExpiringFirstAutoSuggestOffsets(allCredits, {
      supplierCode: suggestForSupplierCode,
      payableAmountVnd,
      todayIso
    })
    : null;

  return jsonResponse({
    ok: true,
    dataEnv,
    credits,
    proposals: filteredProposals,
    companyWideSummary,
    bySupplier,
    autoSuggestOffsets,
    sheet2027Spec: SUPPLIER_CREDIT_2027_SYNC_SPEC,
    affectsBankCashflow: false
  }, 200, corsHeaders);
}

async function handleCreateSupplierCredit(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const subroleBlock = assertAccountingSubroleAllowed(
    actor,
    [ACCOUNTING_SUBROLES.GENERAL, ACCOUNTING_SUBROLES.PAYMENT],
    corsHeaders
  );
  if (subroleBlock) return subroleBlock;
  if (!canCreateOrProposeSupplierCredit(actor)) {
    return supplierCreditForbiddenResponse(
      corsHeaders,
      'SUPPLIER_CREDIT_FORBIDDEN',
      'Chỉ Kế toán Tổng hợp (NV005), Kế toán Thanh toán (NV007) hoặc SuperAdmin mới được tạo khoản dư NCC.'
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const supplierCode = normalizeExactCreditSupplierCode(body?.supplierCode || body?.supplierId || '');
  if (!supplierCode) {
    return jsonResponse({ ok: false, error: 'MISSING_SUPPLIER_CODE', message: 'Bắt buộc nhập mã NCC chính xác (supplierCode).' }, 400, corsHeaders);
  }
  const creditType = String(body?.creditType || '').trim().toLowerCase();
  if (!SUPPLIER_CREDIT_TYPES.includes(creditType)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_CREDIT_TYPE',
        allowedTypes: SUPPLIER_CREDIT_TYPES,
        message: `Loại khoản dư không hợp lệ. Chỉ chấp nhận: ${SUPPLIER_CREDIT_TYPES.join(', ')}.`
      },
      400,
      corsHeaders
    );
  }
  const amountVnd = Math.round(Number(body?.amountVnd ?? body?.amount) || 0);
  if (!Number.isFinite(amountVnd) || amountVnd <= 0) {
    return jsonResponse({ ok: false, error: 'INVALID_AMOUNT', message: 'Số tiền khoản dư NCC phải lớn hơn 0.' }, 400, corsHeaders);
  }

  const isOpening2027 = body?.isOpening2027 === true;
  const openingVnd = isOpening2027 ? amountVnd : 0;
  const additionsVnd = isOpening2027 ? 0 : amountVnd;
  const expiresAt = normalizeIsoDate(body?.expiresAt);
  const sourceOrderCode = cleanOpsDocId(String(body?.sourceOrderCode || '').trim().toUpperCase(), 48).toUpperCase();
  const sourceRef = sanitizeOpsText(body?.sourceRef || '', 120);
  const note = sanitizeOpsText(body?.note || '', 400);
  const clientRequestId = cleanOpsDocId(String(body?.clientRequestId || ''), 96);
  const nowIso = new Date(nowMs).toISOString();

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const idemKey = clientRequestId ? `scred_${dataEnv}_${clientRequestId}` : '';
    const idem = await checkAndClaimIdempotencyInTx(tx, env, idemKey, (snap) => ({
      action: 'create_supplier_credit',
      dataEnv,
      creditCode: snap.creditCode || ''
    }));
    if (idem.alreadyExists && idem.record?.responseSnapshotJson) {
      try {
        return { replayed: true, snapshot: JSON.parse(idem.record.responseSnapshotJson) };
      } catch {
        // fall through if malformed
      }
    }

    const supDocName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, supplierCode);
    const supMap = await tx.batchGet([supDocName]);
    const supDoc = supMap.get(supDocName)?.exists ? supMap.get(supDocName).data : null;
    const supplierName = sanitizeOpsText(body?.supplierName || supDoc?.name || supplierCode, 160);

    const [creditCode] = await allocateCounterBatchInTx(tx, env, dataEnv, 'CT', 1, {
      defaultStart: 1,
      formatFn: (seq) => formatSupplierCreditCode(seq)
    });
    const creditId = resolveSupplierCreditDocId(creditCode, dataEnv);
    const bal = computeSupplierCreditBalance({
      openingVnd,
      additionsVnd,
      allocationsVnd: 0,
      refundsVnd: 0,
      adjustmentsVnd: 0
    });

    const creditDoc = {
      creditId,
      ledgerEntryId: creditId,
      creditCode,
      recordKind: SUPPLIER_CREDIT_RECORD_KIND,
      dataEnv,
      supplierCode,
      supplierName,
      creditType,
      openingVnd: bal.openingVnd,
      additionsVnd: bal.additionsVnd,
      allocationsVnd: 0,
      refundsVnd: 0,
      adjustmentsVnd: 0,
      remainingVnd: bal.remainingVnd,
      reservedPendingVnd: 0,
      availableRemainingVnd: bal.remainingVnd,
      isOpening2027,
      expiresAt,
      sourceOrderCode,
      sourceRef,
      note,
      status: 'active',
      version: 1,
      affectsBankCashflow: false,
      createsBankStatement: false,
      accountingImpact: 'NON_CASH_OFFSET',
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, creditId, creditDoc);
    const snapshot = {
      ok: true,
      dataEnv,
      creditId,
      creditCode,
      affectsBankCashflow: false,
      createsBankStatement: false,
      balance: bal,
      credit: creditDoc
    };
    idem.commitClaim(snapshot);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_supplier_credit',
      entityType: 'supplier_credit',
      entityId: creditCode,
      dataEnv,
      detail: {
        creditId,
        creditCode,
        supplierCode,
        creditType,
        amountVnd,
        isOpening2027,
        expiresAt,
        affectsBankCashflow: false
      }
    });
    return { replayed: false, snapshot };
  }, { fetcher });

  return jsonResponse(txRes.snapshot, 200, corsHeaders);
}

async function handleProposeSupplierCreditOffset(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const subroleBlock = assertAccountingSubroleAllowed(
    actor,
    [ACCOUNTING_SUBROLES.GENERAL, ACCOUNTING_SUBROLES.PAYMENT],
    corsHeaders
  );
  if (subroleBlock) return subroleBlock;
  if (!canCreateOrProposeSupplierCredit(actor)) {
    return supplierCreditForbiddenResponse(
      corsHeaders,
      'SUPPLIER_CREDIT_FORBIDDEN',
      'Chỉ Kế toán Thanh toán (NV007), Kế toán Tổng hợp (NV005) hoặc SuperAdmin mới được đề xuất cấn trừ NCC.'
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const creditRef = String(body?.creditId || body?.creditCode || '').trim();
  const creditId = resolveSupplierCreditDocId(creditRef, dataEnv);
  if (!creditId) {
    return jsonResponse({ ok: false, error: 'MISSING_CREDIT_ID', message: 'Thiếu mã khoản dư NCC (creditId/creditCode).' }, 400, corsHeaders);
  }
  const targetOrderCode = cleanOpsDocId(String(body?.targetOrderCode || body?.orderCode || '').trim().toUpperCase(), 48).toUpperCase();
  if (!targetOrderCode) {
    return jsonResponse({ ok: false, error: 'MISSING_TARGET_ORDER', message: 'Bắt buộc nhập mã booking / đơn hàng đích cần cấn trừ.' }, 400, corsHeaders);
  }
  const amountVnd = Math.round(Number(body?.amountVnd ?? body?.amount) || 0);
  if (!Number.isFinite(amountVnd) || amountVnd <= 0) {
    return jsonResponse({ ok: false, error: 'INVALID_AMOUNT', message: 'Số tiền đề xuất cấn trừ phải lớn hơn 0.' }, 400, corsHeaders);
  }

  const reqTargetSupplierCode = normalizeExactCreditSupplierCode(body?.targetSupplierCode || body?.supplierCode || '');
  const hasExpectedRemaining = body?.expectedRemainingVnd !== undefined && body?.expectedRemainingVnd !== null && body?.expectedRemainingVnd !== '';
  const expectedRemainingVnd = hasExpectedRemaining ? Math.round(Number(body.expectedRemainingVnd)) : null;
  const hasExpectedVersion = body?.expectedVersion !== undefined && body?.expectedVersion !== null && body?.expectedVersion !== '';
  const expectedVersion = hasExpectedVersion ? Math.floor(Number(body.expectedVersion)) : null;
  const paymentRequestId = sanitizeOpsText(body?.paymentRequestId || '', 64);
  const note = sanitizeOpsText(body?.note || '', 400);
  const clientRequestId = cleanOpsDocId(String(body?.clientRequestId || ''), 96);
  const nowIso = new Date(nowMs).toISOString();

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const idemKey = clientRequestId ? `scoff_${dataEnv}_${clientRequestId}` : '';
    const idem = await checkAndClaimIdempotencyInTx(tx, env, idemKey, (snap) => ({
      action: 'propose_supplier_credit_offset',
      dataEnv,
      proposalId: snap.proposalId || ''
    }));
    if (idem.alreadyExists && idem.record?.responseSnapshotJson) {
      try {
        return { replayed: true, snapshot: JSON.parse(idem.record.responseSnapshotJson) };
      } catch {
        // fall through
      }
    }

    const creditDocName = fsDocName(env, OPS_COLLECTIONS.FUND_LEDGERS, creditId);
    const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, targetOrderCode);
    const snapMap = await tx.batchGet([creditDocName, orderDocName]);

    const creditSnap = snapMap.get(creditDocName);
    if (!creditSnap?.exists || !creditSnap.data || String(creditSnap.data.recordKind || '').toLowerCase() !== SUPPLIER_CREDIT_RECORD_KIND) {
      throw Object.assign(new Error('Không tìm thấy khoản dư NCC cần cấn trừ.'), { status: 404, code: 'SUPPLIER_CREDIT_NOT_FOUND' });
    }
    const credit = creditSnap.data;
    const orderDoc = snapMap.get(orderDocName)?.exists ? snapMap.get(orderDocName).data : null;

    const creditSupplierCode = normalizeExactCreditSupplierCode(credit.supplierCode || '');
    const orderSupplierCode = normalizeExactCreditSupplierCode(orderDoc?.supplierCode || orderDoc?.primarySupplierCode || '');

    if (!reqTargetSupplierCode && !orderSupplierCode) {
      throw Object.assign(
        new Error('Bắt buộc xác định mã NCC của booking/lệnh chi đích (targetSupplierCode).'),
        { status: 400, code: 'MISSING_TARGET_SUPPLIER_CODE' }
      );
    }

    if (
      (reqTargetSupplierCode && reqTargetSupplierCode !== creditSupplierCode)
      || (orderSupplierCode && orderSupplierCode !== creditSupplierCode)
    ) {
      const mismatched = reqTargetSupplierCode && reqTargetSupplierCode !== creditSupplierCode
        ? reqTargetSupplierCode
        : orderSupplierCode;
      throw Object.assign(
        new Error(`Cấm cấn trừ chéo NCC: khoản ${credit.creditCode} thuộc ${creditSupplierCode}, không thể cấn trừ cho đơn thuộc ${mismatched}.`),
        {
          status: 409,
          code: 'CROSS_SUPPLIER_OFFSET_FORBIDDEN',
          payload: {
            creditCode: credit.creditCode,
            creditSupplierCode,
            targetSupplierCode: mismatched,
            targetOrderCode
          }
        }
      );
    }

    const bal = computeSupplierCreditBalance(credit);
    const currentRemainingVnd = bal.remainingVnd;
    const currentReservedVnd = Math.max(0, Math.round(Number(credit.reservedPendingVnd) || 0));
    const availableRemainingVnd = Math.max(0, currentRemainingVnd - currentReservedVnd);
    const currentVersion = Math.max(1, Math.floor(Number(credit.version) || 1));

    // 1. Absolute over-allocation check against total remaining balance
    if (amountVnd > currentRemainingVnd) {
      throw Object.assign(
        new Error(`Số tiền đề xuất cấn trừ (${formatCreditVndLabel(amountVnd)}) vượt quá số dư còn lại (${formatCreditVndLabel(currentRemainingVnd)}) của ${credit.creditCode}.`),
        {
          status: 409,
          code: 'CREDIT_OVER_ALLOCATION',
          payload: {
            creditCode: credit.creditCode,
            requestedAmountVnd: amountVnd,
            remainingVnd: currentRemainingVnd,
            availableRemainingVnd
          }
        }
      );
    }

    // 2. Optimistic concurrency check (version / expectedRemainingVnd / pending lock exhaustion)
    if (
      (expectedVersion !== null && expectedVersion !== currentVersion)
      || (expectedRemainingVnd !== null && expectedRemainingVnd !== availableRemainingVnd)
      || amountVnd > availableRemainingVnd
    ) {
      throw Object.assign(
        new Error(`Phát hiện cấn trừ đồng thời trên khoản ${credit.creditCode}: số dư khả dụng hiện tại là ${formatCreditVndLabel(availableRemainingVnd)} (đang có ${formatCreditVndLabel(currentReservedVnd)} chờ duyệt).`),
        {
          status: 409,
          code: 'CONCURRENT_CREDIT_ALLOCATION',
          payload: {
            creditCode: credit.creditCode,
            currentVersion,
            expectedVersion,
            currentRemainingVnd,
            reservedPendingVnd: currentReservedVnd,
            availableRemainingVnd,
            expectedRemainingVnd
          }
        }
      );
    }

    const proposalId = await allocatePaddedCounterInTx(tx, env, dataEnv, 'CTOFF', { minDigits: 6, defaultStart: 1 });
    const nextReservedVnd = currentReservedVnd + amountVnd;
    const nextAvailableVnd = Math.max(0, currentRemainingVnd - nextReservedVnd);
    const nextVersion = currentVersion + 1;

    const proposalDoc = {
      proposalId,
      ledgerEntryId: proposalId,
      recordKind: SUPPLIER_CREDIT_OFFSET_RECORD_KIND,
      dataEnv,
      creditId: credit.creditId || creditId,
      creditCode: String(credit.creditCode || '').toUpperCase(),
      supplierCode: creditSupplierCode,
      supplierName: sanitizeOpsText(credit.supplierName || creditSupplierCode, 160),
      targetOrderCode,
      targetSupplierCode: creditSupplierCode,
      paymentRequestId,
      amountVnd,
      status: 'pending_approval',
      deductedFromBankPayable: false,
      affectsBankCashflow: false,
      createsBankStatement: false,
      accountingImpact: 'NON_CASH_OFFSET',
      note,
      proposedBy: actor.email,
      proposedByName: actor.name,
      proposedByRole: resolveAccountingSubrole(actor) || actor.staffRole || '',
      proposedAt: nowIso,
      creditVersionAtProposal: currentVersion,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    // Reserve pending lock on credit doc WITHOUT deducting allocationsVnd or target order payable yet!
    const nextCreditDoc = {
      ...credit,
      reservedPendingVnd: nextReservedVnd,
      availableRemainingVnd: nextAvailableVnd,
      version: nextVersion,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, proposalId, proposalDoc);
    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, credit.creditId || creditId, nextCreditDoc);

    // T29-M06: Notify NV005 Lan Anh (General Accountant) for pending credit offset approval
    const notifId = buildDeterministicNotificationId(proposalId, LAN_ANH_STAFF_ID, 'supplier_credit_offset_pending');
    const notifDoc = {
      notificationId: notifId,
      dataEnv,
      type: 'supplier_credit_offset_pending',
      category: 'finance',
      audience: 'internal',
      internalOnly: true,
      recipientEmail: LAN_ANH_INTERNAL_ACCOUNTANT_EMAIL,
      recipientStaffId: LAN_ANH_STAFF_ID,
      targetRole: 'accountant_general',
      orderCode: targetOrderCode,
      proposalId,
      creditCode: proposalDoc.creditCode,
      supplierCode: creditSupplierCode,
      amountVnd,
      title: `Đề xuất cấn trừ NCC chờ duyệt (${targetOrderCode})`,
      message: `${actor.name || actor.email} đề xuất cấn trừ ${formatCreditVndLabel(amountVnd)} từ ${proposalDoc.creditCode} (${creditSupplierCode}) cho đơn ${targetOrderCode}. Chưa trừ số dư hay phải chi cho tới khi Kế toán tổng hợp duyệt.`,
      read: false,
      createdBy: actor.email,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notifId, notifDoc);

    const snapshot = {
      ok: true,
      dataEnv,
      proposalId,
      notificationId: notifId,
      status: 'pending_approval',
      deductedFromBankPayable: false,
      affectsBankCashflow: false,
      createsBankStatement: false,
      proposal: proposalDoc,
      credit: nextCreditDoc
    };
    idem.commitClaim(snapshot);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'propose_supplier_credit_offset',
      entityType: 'supplier_credit_offset',
      entityId: proposalId,
      dataEnv,
      detail: {
        proposalId,
        creditCode: proposalDoc.creditCode,
        supplierCode: creditSupplierCode,
        targetOrderCode,
        amountVnd,
        status: 'pending_approval',
        deductedFromBankPayable: false
      }
    });
    return { replayed: false, snapshot };
  }, { fetcher });

  return jsonResponse(txRes.snapshot, 200, corsHeaders);
}

async function handleApproveSupplierCreditOffset(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  // HARD BLOCK NV006 (accountant_tax) AND NV007 (accountant_payment trying to self-approve!)
  const subroleBlock = assertAccountingSubroleAllowed(
    actor,
    [ACCOUNTING_SUBROLES.GENERAL],
    corsHeaders
  );
  if (subroleBlock) return subroleBlock;
  if (!canApproveSupplierCreditOffset(actor)) {
    return supplierCreditForbiddenResponse(
      corsHeaders,
      'SUPPLIER_CREDIT_APPROVE_FORBIDDEN',
      'Chỉ Kế toán Tổng hợp (NV005) hoặc SuperAdmin (không ở chế độ xem thử) mới có quyền duyệt/từ chối cấn trừ NCC.'
    );
  }

  const proposalId = cleanOpsDocId(String(body?.proposalId || body?.id || '').trim().toUpperCase(), 96).toUpperCase();
  if (!proposalId) {
    return jsonResponse({ ok: false, error: 'MISSING_PROPOSAL_ID', message: 'Thiếu mã đề xuất cấn trừ (proposalId).' }, 400, corsHeaders);
  }
  const decisionRaw = String(body?.decision || 'approve').trim().toLowerCase();
  if (decisionRaw !== 'approve' && decisionRaw !== 'reject') {
    return jsonResponse({ ok: false, error: 'INVALID_DECISION', message: 'decision chỉ chấp nhận approve hoặc reject.' }, 400, corsHeaders);
  }
  const note = sanitizeOpsText(body?.note || body?.rejectReason || '', 400);
  const nowIso = new Date(nowMs).toISOString();

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const propDocName = fsDocName(env, OPS_COLLECTIONS.FUND_LEDGERS, proposalId);
    const propSnapMap = await tx.batchGet([propDocName]);
    const propSnap = propSnapMap.get(propDocName);
    if (!propSnap?.exists || !propSnap.data || String(propSnap.data.recordKind || '').toLowerCase() !== SUPPLIER_CREDIT_OFFSET_RECORD_KIND) {
      throw Object.assign(new Error('Không tìm thấy đề xuất cấn trừ NCC.'), { status: 404, code: 'OFFSET_PROPOSAL_NOT_FOUND' });
    }
    const proposal = propSnap.data;
    const curStatus = String(proposal.status || '').trim().toLowerCase();
    if (curStatus === 'approved') {
      throw Object.assign(
        new Error(`Đề xuất cấn trừ ${proposalId} đã được duyệt trước đó (chặn duyệt trùng / trừ hai lần).`),
        { status: 409, code: 'OFFSET_ALREADY_APPROVED', payload: { proposalId, status: curStatus } }
      );
    }
    if (curStatus === 'rejected') {
      throw Object.assign(
        new Error(`Đề xuất cấn trừ ${proposalId} đã bị từ chối trước đó.`),
        { status: 409, code: 'OFFSET_ALREADY_REJECTED', payload: { proposalId, status: curStatus } }
      );
    }
    if (curStatus !== 'pending_approval') {
      throw Object.assign(
        new Error(`Trạng thái đề xuất ${proposalId} không hợp lệ (${curStatus}).`),
        { status: 409, code: 'INVALID_PROPOSAL_STATUS', payload: { proposalId, status: curStatus } }
      );
    }

    const creditId = String(proposal.creditId || '').trim();
    const targetOrderCode = cleanOpsDocId(String(proposal.targetOrderCode || '').trim().toUpperCase(), 48).toUpperCase();
    const creditDocName = fsDocName(env, OPS_COLLECTIONS.FUND_LEDGERS, creditId);
    const toFetch = [creditDocName];
    const orderDocName = targetOrderCode ? fsDocName(env, OPS_COLLECTIONS.ORDERS, targetOrderCode) : '';
    if (orderDocName) toFetch.push(orderDocName);

    const refMap = await tx.batchGet(toFetch);
    const creditSnap = refMap.get(creditDocName);
    if (!creditSnap?.exists || !creditSnap.data) {
      throw Object.assign(new Error('Không tìm thấy khoản dư NCC gốc của đề xuất.'), { status: 404, code: 'SUPPLIER_CREDIT_NOT_FOUND' });
    }
    const credit = creditSnap.data;
    const orderDoc = orderDocName && refMap.get(orderDocName)?.exists ? refMap.get(orderDocName).data : null;

    const creditSupplierCode = normalizeExactCreditSupplierCode(credit.supplierCode || '');
    const propSupplierCode = normalizeExactCreditSupplierCode(proposal.targetSupplierCode || proposal.supplierCode || '');
    if (!creditSupplierCode || creditSupplierCode !== propSupplierCode) {
      throw Object.assign(
        new Error(`Phát hiện sai lệch mã NCC khi duyệt đề xuất ${proposalId}.`),
        { status: 409, code: 'CROSS_SUPPLIER_OFFSET_FORBIDDEN' }
      );
    }

    const amountVnd = Math.max(0, Math.round(Number(proposal.amountVnd) || 0));
    const dataEnv = proposal.dataEnv === 'live' ? 'live' : 'pilot';
    const prevReserved = Math.max(0, Math.round(Number(credit.reservedPendingVnd) || 0));
    const nextReserved = Math.max(0, prevReserved - amountVnd);
    const nextVersion = Math.max(1, Math.floor(Number(credit.version) || 1)) + 1;

    if (decisionRaw === 'reject') {
      const bal = computeSupplierCreditBalance(credit);
      const nextCreditDoc = {
        ...credit,
        reservedPendingVnd: nextReserved,
        availableRemainingVnd: Math.max(0, bal.remainingVnd - nextReserved),
        version: nextVersion,
        updatedBy: actor.email,
        updatedAt: nowIso
      };
      const nextProposalDoc = {
        ...proposal,
        status: 'rejected',
        deductedFromBankPayable: false,
        affectsBankCashflow: false,
        createsBankStatement: false,
        rejectedBy: actor.email,
        rejectedByName: actor.name,
        rejectedAt: nowIso,
        rejectReason: note,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.FUND_LEDGERS, proposalId, nextProposalDoc);
      tx.set(OPS_COLLECTIONS.FUND_LEDGERS, creditId, nextCreditDoc);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'reject_supplier_credit_offset',
        entityType: 'supplier_credit_offset',
        entityId: proposalId,
        dataEnv,
        detail: { proposalId, creditCode: credit.creditCode, amountVnd, rejectReason: note }
      });
      return {
        ok: true,
        dataEnv,
        proposalId,
        status: 'rejected',
        deductedFromBankPayable: false,
        affectsBankCashflow: false,
        createsBankStatement: false,
        balance: bal,
        proposal: nextProposalDoc,
        credit: nextCreditDoc,
        orderUpdate: null
      };
    }

    // Approve path: strictly non-negative balance via computeSupplierCreditBalance, 0 bank cashflow
    const nextAllocationsVnd = Math.max(0, Math.round(Number(credit.allocationsVnd) || 0)) + amountVnd;
    const nextBal = computeSupplierCreditBalance({
      openingVnd: credit.openingVnd,
      additionsVnd: credit.additionsVnd,
      allocationsVnd: nextAllocationsVnd,
      refundsVnd: credit.refundsVnd,
      adjustmentsVnd: credit.adjustmentsVnd
    });
    if (nextBal.isOverdrawn) {
      throw Object.assign(
        new Error(`Khoản dư ${credit.creditCode} không đủ số dư để duyệt cấn trừ ${formatCreditVndLabel(amountVnd)}.`),
        { status: 409, code: 'CREDIT_OVER_ALLOCATION', payload: { creditCode: credit.creditCode, overdrawnVnd: nextBal.overdrawnVnd } }
      );
    }

    const nextCreditDoc = {
      ...credit,
      allocationsVnd: nextBal.allocationsVnd,
      remainingVnd: nextBal.remainingVnd,
      reservedPendingVnd: nextReserved,
      availableRemainingVnd: Math.max(0, nextBal.remainingVnd - nextReserved),
      status: nextBal.remainingVnd === 0 ? 'fully_allocated' : 'active',
      version: nextVersion,
      affectsBankCashflow: false,
      createsBankStatement: false,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    const nextProposalDoc = {
      ...proposal,
      status: 'approved',
      deductedFromBankPayable: true,
      affectsBankCashflow: false,
      createsBankStatement: false,
      accountingImpact: 'NON_CASH_OFFSET',
      creditRemainingAfterVnd: nextBal.remainingVnd,
      approvedBy: actor.email,
      approvedByName: actor.name,
      approvedAt: nowIso,
      approvalNote: note,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, proposalId, nextProposalDoc);
    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, creditId, nextCreditDoc);

    let orderUpdate = null;
    if (orderDoc && targetOrderCode) {
      const prevOffset = Math.max(0, Math.round(Number(orderDoc.creditOffsetApprovedVnd) || 0));
      const nextOffset = prevOffset + amountVnd;
      const totalPayable = Math.max(0, Math.round(Number(orderDoc.totalPayable) || 0));
      const actualPaid = Math.max(0, Math.round(Number(orderDoc.actualPaid) || 0));
      const remainingBankPayVnd = Math.max(0, totalPayable - actualPaid - nextOffset);
      const prevIds = Array.isArray(orderDoc.approvedCreditOffsetIds) ? orderDoc.approvedCreditOffsetIds.slice() : [];
      if (!prevIds.includes(proposalId)) prevIds.push(proposalId);

      tx.set(OPS_COLLECTIONS.ORDERS, targetOrderCode, {
        creditOffsetApprovedVnd: nextOffset,
        remainingBankPayVnd,
        approvedCreditOffsetIds: prevIds,
        lastCreditOffsetCode: String(credit.creditCode || '').toUpperCase(),
        updatedAt: nowIso
      }, {
        updateMask: [
          'creditOffsetApprovedVnd',
          'remainingBankPayVnd',
          'approvedCreditOffsetIds',
          'lastCreditOffsetCode',
          'updatedAt'
        ]
      });
      orderUpdate = {
        orderCode: targetOrderCode,
        totalPayable,
        actualPaid,
        creditOffsetApprovedVnd: nextOffset,
        remainingBankPayVnd,
        affectsBankCashflow: false
      };
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'approve_supplier_credit_offset',
      entityType: 'supplier_credit_offset',
      entityId: proposalId,
      dataEnv,
      detail: {
        proposalId,
        creditCode: credit.creditCode,
        supplierCode: creditSupplierCode,
        targetOrderCode,
        amountVnd,
        remainingVndAfter: nextBal.remainingVnd,
        affectsBankCashflow: false
      }
    });

    return {
      ok: true,
      dataEnv,
      proposalId,
      status: 'approved',
      deductedFromBankPayable: true,
      affectsBankCashflow: false,
      createsBankStatement: false,
      accountingImpact: 'NON_CASH_OFFSET',
      balance: nextBal,
      proposal: nextProposalDoc,
      credit: nextCreditDoc,
      orderUpdate
    };
  }, { fetcher });

  return jsonResponse(txRes, 200, corsHeaders);
}

async function handleSyncSupplierCreditsSheet2027(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const dryRun = body?.dryRun === true;
  if (!dryRun) {
    const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
    if (roBlock) return roBlock;
  }
  const subroleBlock = assertAccountingSubroleAllowed(
    actor,
    dryRun ? [ACCOUNTING_SUBROLES.GENERAL, ACCOUNTING_SUBROLES.PAYMENT] : [ACCOUNTING_SUBROLES.GENERAL],
    corsHeaders
  );
  if (subroleBlock) return subroleBlock;
  if (dryRun ? !canReadSupplierCredits(actor) : !canApproveSupplierCreditOffset(actor)) {
    return supplierCreditForbiddenResponse(
      corsHeaders,
      'SUPPLIER_CREDIT_FORBIDDEN',
      dryRun
        ? 'Không có quyền xem trước đồng bộ Sheet Cấn trừ NCC 2027.'
        : 'Chỉ Kế toán Tổng hợp (NV005) hoặc SuperAdmin mới được ghi đồng bộ 2 chiều Sheet Cấn trừ NCC 2027.'
    );
  }

  const requestedSheetId = sanitizeOpsText(body?.sheetId || body?.spreadsheetId || body?.targetSheetId || '', 200);
  if (requestedSheetId) {
    assertNotForbiddenTemplateSheet(requestedSheetId, env);
    if (await isForbiddenTargetSheetId(requestedSheetId)) {
      return jsonResponse(
        { ok: false, error: 'FORBIDDEN_PRICE_SHEET', message: 'Cấm tuyệt đối truy cập hoặc ghi vào Sheet bảng giá gốc.' },
        403,
        corsHeaders
      );
    }
    if (requestedSheetId !== SUPPLIER_CREDIT_2027_SHEET_ID) {
      return jsonResponse(
        {
          ok: false,
          error: 'UNAUTHORIZED_SHEET_ID',
          expectedSheetId: SUPPLIER_CREDIT_2027_SHEET_ID,
          message: `Chỉ cho phép đồng bộ đúng Sheet Cấn trừ 2027 (${SUPPLIER_CREDIT_2027_SHEET_ID}).`
        },
        403,
        corsHeaders
      );
    }
  }

  const sheetId = SUPPLIER_CREDIT_2027_SHEET_ID;
  assertNotForbiddenTemplateSheet(sheetId, env);
  const sheetTab = sanitizeOpsText(body?.sheetTab || '', 80);
  const tabPrefix = sheetTab ? `'${sheetTab.replace(/'/g, "''")}'!` : '';
  const readRange = `${tabPrefix}${SUPPLIER_CREDIT_2027_SYNC_SPEC.readRange}`;
  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const nowIso = new Date(nowMs).toISOString();

  let sheetsToken = '';
  const resolveSheetsToken = async () => {
    if (sheetsToken) return sheetsToken;
    try {
      sheetsToken = (env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY)
        ? await getGoogleSheetsDriveSaToken(env, fetcher)
        : saToken;
    } catch {
      sheetsToken = saToken;
    }
    return sheetsToken;
  };

  let rawSheetRows = Array.isArray(body?.rows) ? body.rows : null;
  const hasInlineRows = Array.isArray(rawSheetRows);
  if (!hasInlineRows) {
    const token = await resolveSheetsToken();
    const readUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(readRange)}?valueRenderOption=UNFORMATTED_VALUE`;
    const sheetRes = await fetcher(readUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!sheetRes) {
      return jsonResponse(
        { ok: false, error: 'SHEETS_READ_FAILED', message: 'Không nhận được phản hồi từ Google Sheets API.' },
        502,
        corsHeaders
      );
    }
    if (sheetRes.status === 403 || sheetRes.status === 404) {
      return buildSheet2027PermissionRequiredResponse(env, sheetRes.status, corsHeaders);
    }
    if (!sheetRes.ok) {
      const detail = await sheetRes.text().catch(() => '');
      return jsonResponse(
        {
          ok: false,
          error: 'SHEETS_READ_FAILED',
          upstreamStatus: sheetRes.status,
          message: `Không thể đọc Sheet Cấn trừ 2027 (HTTP ${sheetRes.status}).`,
          detail: detail.slice(0, 240)
        },
        502,
        corsHeaders
      );
    }
    const sheetJson = await sheetRes.json().catch(() => ({}));
    rawSheetRows = Array.isArray(sheetJson?.values) ? sheetJson.values : [];
  }

  const rowOffset = hasInlineRows ? Math.max(0, Math.floor(Number(body?.rowOffset ?? 0) || 0)) : 0;
  const parsedRows = parseSupplierCreditSheet2027Rows(rawSheetRows, { rowOffset });

  // Load existing Web credits in ops_fund_ledgers for matching
  const ledgerDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.FUND_LEDGERS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  ).catch(() => []);

  const existingCredits = [];
  const byRowKey = new Map();
  const bySourceRef = new Map();
  const bySupplierOpening = new Map();

  for (const r of (Array.isArray(ledgerDocs) ? ledgerDocs : [])) {
    const d = r?.data || {};
    if (String(d.recordKind || '').toLowerCase() !== SUPPLIER_CREDIT_RECORD_KIND) continue;
    const docEnv = d.dataEnv ? (d.dataEnv === 'live' ? 'live' : 'pilot') : dataEnv;
    if (docEnv !== dataEnv) continue;
    const rec = hydrateSupplierCreditRecord(d, r.id, new Map(), nowIso.slice(0, 10));
    existingCredits.push(rec);
    if (rec.sheetRowNumber) {
      byRowKey.set(`${rec.supplierCode}__${rec.sheetRowNumber}`, rec);
    }
    if (rec.sourceRef) {
      bySourceRef.set(rec.sourceRef, rec);
    }
    if (rec.isOpening2027 && !bySupplierOpening.has(`${rec.supplierCode}__${rec.openingVnd}`)) {
      bySupplierOpening.set(`${rec.supplierCode}__${rec.openingVnd}`, rec);
    }
  }

  const planItems = [];
  for (const row of parsedRows) {
    const refKey = `sheet2027_row_${row.rowNumber}`;
    const matched = byRowKey.get(`${row.supplierCode}__${row.rowNumber}`)
      || bySourceRef.get(refKey)
      || bySupplierOpening.get(`${row.supplierCode}__${row.openingVnd}`)
      || null;
    if (matched) {
      planItems.push({
        mode: 'matched',
        row,
        refKey,
        creditId: matched.creditId,
        creditCode: matched.creditCode,
        used2027Vnd: matched.allocationsVnd,
        remainingVnd: matched.remainingVnd
      });
    } else {
      planItems.push({
        mode: 'create',
        row,
        refKey,
        creditId: '',
        creditCode: '',
        used2027Vnd: 0,
        remainingVnd: row.openingVnd
      });
    }
  }

  if (dryRun) {
    const writeBackPreview = planItems.map((it) => ({
      rowNumber: it.row.rowNumber,
      range: `${tabPrefix}J${it.row.rowNumber}:M${it.row.rowNumber}`,
      supplierCode: it.row.supplierCode,
      supplierName: it.row.supplierName,
      creditType: it.row.creditType,
      mode: it.mode,
      colEPreserved: true,
      colERawPreserved: it.row.colERawPreserved,
      values: [[
        it.used2027Vnd,
        it.remainingVnd,
        it.mode === 'matched' ? 'Đã đồng bộ Web' : 'Sẽ tạo mã CT trên Web',
        it.creditCode || '(Cấp tự động CTxxxxxx)'
      ]]
    }));

    return jsonResponse({
      ok: true,
      dryRun: true,
      dataEnv,
      sheetId,
      readRange,
      writeBackCols: SUPPLIER_CREDIT_2027_SYNC_SPEC.writeBackCols,
      preserveColE: true,
      colETouched: false,
      affects2027BankCashflow: false,
      totalParsed: parsedRows.length,
      toCreateCount: planItems.filter((i) => i.mode === 'create').length,
      matchedCount: planItems.filter((i) => i.mode === 'matched').length,
      createdCount: 0,
      writebackAppliedCount: 0,
      writeBackPreview
    }, 200, corsHeaders);
  }

  // Persist newly imported opening 2027 credits in one atomic transaction
  const toCreate = planItems.filter((it) => it.mode === 'create');
  if (toCreate.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const codes = await allocateCounterBatchInTx(tx, env, dataEnv, 'CT', toCreate.length, {
        defaultStart: 1,
        formatFn: (seq) => formatSupplierCreditCode(seq)
      });
      for (let i = 0; i < toCreate.length; i += 1) {
        const it = toCreate[i];
        const creditCode = codes[i];
        const creditId = resolveSupplierCreditDocId(creditCode, dataEnv);
        const bal = computeSupplierCreditBalance({
          openingVnd: it.row.openingVnd,
          additionsVnd: 0,
          allocationsVnd: 0,
          refundsVnd: 0,
          adjustmentsVnd: 0
        });
        it.creditId = creditId;
        it.creditCode = creditCode;
        it.used2027Vnd = 0;
        it.remainingVnd = bal.remainingVnd;

        tx.set(OPS_COLLECTIONS.FUND_LEDGERS, creditId, {
          creditId,
          ledgerEntryId: creditId,
          creditCode,
          recordKind: SUPPLIER_CREDIT_RECORD_KIND,
          dataEnv,
          supplierCode: it.row.supplierCode,
          supplierName: it.row.supplierName,
          creditType: it.row.creditType,
          openingVnd: bal.openingVnd,
          additionsVnd: 0,
          allocationsVnd: 0,
          refundsVnd: 0,
          adjustmentsVnd: 0,
          remainingVnd: bal.remainingVnd,
          reservedPendingVnd: 0,
          availableRemainingVnd: bal.remainingVnd,
          isOpening2027: true,
          expiresAt: it.row.expiresAt,
          sourceOrderCode: it.row.sourceOrderCode,
          sourceRef: it.refKey,
          sheetRowNumber: it.row.rowNumber,
          colEPreserved: true,
          note: it.row.note,
          status: 'active',
          version: 1,
          affectsBankCashflow: false,
          createsBankStatement: false,
          accountingImpact: 'NON_CASH_OFFSET',
          createdBy: actor.email,
          createdByName: actor.name,
          createdAt: nowIso,
          updatedBy: actor.email,
          updatedAt: nowIso
        });
      }
      appendOpsAuditInTx(tx, {
        actor,
        action: 'sync_supplier_credits_sheet_2027',
        entityType: 'supplier_credit_sheet_sync',
        entityId: sheetId,
        dataEnv,
        detail: {
          sheetId,
          createdCount: toCreate.length,
          matchedCount: planItems.length - toCreate.length,
          preserveColE: true,
          affects2027BankCashflow: false
        }
      });
    }, { fetcher });
  }

  // Strictly write back ONLY J:M (`J = Đã cấn 2027`, `K = Còn dư`, `L = Đồng bộ Web`, `M = Mã khoản Web`)
  // NEVER touches columns A:I (strictly preserves Col E!).
  const writeBackData = planItems.map((it) => ({
    range: `${tabPrefix}J${it.row.rowNumber}:M${it.row.rowNumber}`,
    values: [[
      it.used2027Vnd,
      it.remainingVnd,
      'Đã đồng bộ Web',
      it.creditCode
    ]]
  }));

  let writebackAppliedCount = 0;
  if (writeBackData.length > 0 && body?.skipWriteback !== true) {
    const token = await resolveSheetsToken();
    const wbRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          valueInputOption: 'USER_ENTERED',
          data: writeBackData
        })
      }
    );
    if (!wbRes) {
      return jsonResponse(
        { ok: false, error: 'SHEETS_WRITEBACK_FAILED', message: 'Không nhận được phản hồi khi ghi ngược J:M lên Sheet Cấn trừ 2027.' },
        502,
        corsHeaders
      );
    }
    if (wbRes.status === 403 || wbRes.status === 404) {
      return buildSheet2027PermissionRequiredResponse(env, wbRes.status, corsHeaders);
    }
    if (!wbRes.ok) {
      const detail = await wbRes.text().catch(() => '');
      return jsonResponse(
        {
          ok: false,
          error: 'SHEETS_WRITEBACK_FAILED',
          upstreamStatus: wbRes.status,
          message: `Lỗi ghi ngược cột J:M trên Sheet Cấn trừ 2027 (HTTP ${wbRes.status}).`,
          detail: detail.slice(0, 240)
        },
        502,
        corsHeaders
      );
    }
    writebackAppliedCount = writeBackData.length;
  }

  return jsonResponse({
    ok: true,
    dryRun: false,
    dataEnv,
    sheetId,
    readRange,
    writeBackCols: SUPPLIER_CREDIT_2027_SYNC_SPEC.writeBackCols,
    preserveColE: true,
    colETouched: false,
    affects2027BankCashflow: false,
    totalParsed: parsedRows.length,
    createdCount: toCreate.length,
    matchedCount: planItems.length - toCreate.length,
    writebackAppliedCount,
    writeBackData,
    syncedRows: planItems.map((it) => ({
      rowNumber: it.row.rowNumber,
      supplierCode: it.row.supplierCode,
      supplierName: it.row.supplierName,
      creditCode: it.creditCode,
      used2027Vnd: it.used2027Vnd,
      remainingVnd: it.remainingVnd,
      colEPreserved: true
    }))
  }, 200, corsHeaders);
}

/* ============================================================================
 * T30-M07 (v6.11.18): Service Suppliers 2-Way Sync, M06 Audit, Tingee Top-up,
 * Credit Offset Opening Sheet Preview & Commit 2027 Opening Snapshot / Delta
 * ============================================================================ */

const SERVICE_SUPPLIERS_SYNC_REQUESTS_DOC_ID = 'service_suppliers_sync_requests';
const TINGEE_TOPUP_RECORD_KIND = 'tingee_topup';
const COMMIT_2027_OPENING_COLLECTION = 'ops_commit_opening_2027';
const COMMIT_2027_OPENING_DELTAS_COLLECTION = 'ops_commit_opening_deltas';
const COMMIT_2027_OPENING_TAB_NAME = '_WEB_OPENING_2027';
const COMMIT_2027_OPENING_GID = 2027010100;

function canManageCommit2027Opening(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.active === false || isPilotPersonaReadOnly(actor)) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv' || role === 'collaborator') return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.PAYMENT) return false;
  if (subrole === ACCOUNTING_SUBROLES.GENERAL) return true;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || actor.isAdmin === true
    || actor.isProduct === true
    || actor.permissions?.canCreateEditSupplier === true
    || ['super_admin', 'founder', 'admin', 'director', 'agm', 'product', 'ops_product'].includes(role)
  );
}

async function resolveSheetsTokenForRead(env, saToken, fetcher, { readonly = true } = {}) {
  try {
    if (env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY) {
      if (readonly) {
        return await getCachedGoogleSaAccessToken(env, SHEETS_READONLY_SCOPE, fetcher);
      }
      return await getGoogleSheetsDriveSaToken(env, fetcher);
    }
  } catch {
    try {
      if (env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY) {
        return await getGoogleSheetsDriveSaToken(env, fetcher);
      }
    } catch {
      return saToken;
    }
  }
  return saToken;
}

async function fetchServiceSuppliersTabsByGid(env, sheetId, saToken, fetcher) {
  const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: false });
  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets.properties(sheetId,title)`;
  let nccTitle = SERVICE_SUPPLIERS_TAB_SPEC.nccDichVu.title;
  let emailTitle = SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.title;

  const metaRes = await fetcher(metaUrl, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  }).catch(() => null);

  if (metaRes && (metaRes.status === 401 || metaRes.status === 403 || metaRes.status === 404)) {
    throw Object.assign(new Error(`Không thể đọc metadata Google Sheet Nguồn hàng (HTTP ${metaRes.status}).`), {
      status: metaRes.status,
      code: 'SHEET_PERMISSION_REQUIRED',
      payload: { sheetId, upstreamStatus: metaRes.status }
    });
  }
  if (metaRes && metaRes.ok) {
    const metaJson = await metaRes.json().catch(() => null);
    nccTitle = resolveTabTitleByGid(metaJson, SERVICE_SUPPLIERS_TAB_SPEC.nccDichVu.gid, nccTitle);
    emailTitle = resolveTabTitleByGid(metaJson, SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.gid, emailTitle);
  }

  const r1 = `'${nccTitle.replace(/'/g, "''")}'!A1:I500`;
  const r2 = `'${emailTitle.replace(/'/g, "''")}'!A1:I1500`;
  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&ranges=${encodeURIComponent(r1)}&ranges=${encodeURIComponent(r2)}`;
  const batchRes = await fetcher(batchUrl, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!batchRes) {
    throw Object.assign(new Error('Không nhận được phản hồi từ Google Sheets API.'), {
      status: 502,
      code: 'SHEETS_READ_FAILED'
    });
  }
  if (batchRes.status === 401 || batchRes.status === 403 || batchRes.status === 404) {
    throw Object.assign(new Error(`Không có quyền đọc 2 tab NCC DỊCH VỤ / EMAIL NHÀ CUNG CẤP (HTTP ${batchRes.status}).`), {
      status: batchRes.status,
      code: 'SHEET_PERMISSION_REQUIRED',
      payload: { sheetId, upstreamStatus: batchRes.status }
    });
  }
  if (!batchRes.ok) {
    const detail = await batchRes.text().catch(() => '');
    throw Object.assign(new Error(`Lỗi đọc 2 tab File Nguồn hàng (HTTP ${batchRes.status}).`), {
      status: 502,
      code: 'SHEETS_READ_FAILED',
      payload: { detail: detail.slice(0, 240) }
    });
  }
  const batchJson = await batchRes.json().catch(() => ({}));
  const valueRanges = Array.isArray(batchJson?.valueRanges) ? batchJson.valueRanges : [];
  return {
    nccTabTitle: nccTitle,
    emailTabTitle: emailTitle,
    nccDichVuValues: Array.isArray(valueRanges[0]?.values) ? valueRanges[0].values : [],
    emailNccValues: Array.isArray(valueRanges[1]?.values) ? valueRanges[1].values : []
  };
}

async function handleServiceSuppliersTwoWaySync(env, saToken, actor, body, fetcher, corsHeaders, { forceDryRun = false } = {}) {
  if (!canActorManageServiceSuppliersSync(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SERVICE_SUPPLIERS_SYNC_FORBIDDEN',
        message: 'Chỉ Founder hoặc Phòng Sản phẩm có quyền BR mới được xem trước / đồng bộ 2 chiều NCC Dịch vụ (Sales bị chặn).'
      },
      403,
      corsHeaders
    );
  }

  const dryRun = forceDryRun ? true : (body?.dryRun !== false);
  const founderApproved = body?.founderApproved === true;

  if (!dryRun) {
    const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
    if (roBlock) return roBlock;
    if (!founderApproved) {
      return jsonResponse(
        {
          ok: false,
          error: 'FOUNDER_APPROVAL_REQUIRED',
          dryRun: false,
          founderApproved: false,
          message: 'Chỉ cho phép ghi thật khi dryRun=false và founderApproved=true (đã duyệt cấp mã A/I bởi Founder/SP quyền BR).'
        },
        403,
        corsHeaders
      );
    }
  }

  const requestedSheetId = sanitizeOpsText(body?.sheetId || body?.spreadsheetId || '', 200);
  if (requestedSheetId) {
    assertNotForbiddenTemplateSheet(requestedSheetId, env);
    if (await isForbiddenTargetSheetId(requestedSheetId)) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN_PRICE_SHEET' }, 403, corsHeaders);
    }
    if (requestedSheetId !== SERVICE_SUPPLIER_MASTER_SHEET_ID) {
      return jsonResponse(
        {
          ok: false,
          error: 'UNAUTHORIZED_SHEET_ID',
          expectedSheetId: SERVICE_SUPPLIER_MASTER_SHEET_ID,
          message: `Chỉ cho phép đồng bộ đúng File Nguồn hàng (${SERVICE_SUPPLIER_MASTER_SHEET_ID}).`
        },
        403,
        corsHeaders
      );
    }
  }
  const sheetId = SERVICE_SUPPLIER_MASTER_SHEET_ID;
  assertNotForbiddenTemplateSheet(sheetId, env);

  const nowIso = String(body?.nowIso || new Date().toISOString());
  const hasInlineNcc = Array.isArray(body?.nccDichVuValues);
  const hasInlineEmail = Array.isArray(body?.emailNccValues);

  let nccTabTitle = SERVICE_SUPPLIERS_TAB_SPEC.nccDichVu.title;
  let emailTabTitle = SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.title;
  let nccDichVuValues = hasInlineNcc ? body.nccDichVuValues : [];
  let emailNccValues = hasInlineEmail ? body.emailNccValues : [];

  if (!hasInlineNcc && !hasInlineEmail) {
    const fetched = await fetchServiceSuppliersTabsByGid(env, sheetId, saToken, fetcher);
    nccTabTitle = fetched.nccTabTitle;
    emailTabTitle = fetched.emailTabTitle;
    nccDichVuValues = fetched.nccDichVuValues;
    emailNccValues = fetched.emailNccValues;
  }

  const [supplierDocs, reqDoc] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, SERVICE_SUPPLIERS_SYNC_REQUESTS_DOC_ID, fetcher).catch(() => null)
  ]);

  const webSuppliers = (Array.isArray(supplierDocs) ? supplierDocs : []).map((d) => ({
    supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
    ...(d?.data || {})
  }));
  const existingRequestsMap = (reqDoc?.data?.requests && typeof reqDoc.data.requests === 'object')
    ? { ...reqDoc.data.requests }
    : {};
  const existingPendingList = Object.values(existingRequestsMap);

  const plan = planServiceSuppliersTwoWaySync({
    webSuppliers,
    nccDichVuValues,
    emailNccValues,
    existingPendingRequests: existingPendingList,
    nowIso
  });

  if (dryRun) {
    let queuedCount = 0;
    if (body?.recordPendingRequests === true && plan.servicePendingManualVerify.length > 0) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        const docName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, SERVICE_SUPPLIERS_SYNC_REQUESTS_DOC_ID);
        const snap = await tx.batchGet([docName]);
        const curReqs = snap.get(docName)?.data?.requests && typeof snap.get(docName).data.requests === 'object'
          ? { ...snap.get(docName).data.requests }
          : {};
        for (const item of plan.servicePendingManualVerify) {
          if (!curReqs[item.requestId]) {
            curReqs[item.requestId] = {
              ...item,
              status: 'PENDING_MANUAL_VERIFY',
              requestedBy: actor.email || '',
              requestedAt: nowIso
            };
            queuedCount += 1;
          }
        }
        tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, SERVICE_SUPPLIERS_SYNC_REQUESTS_DOC_ID, {
          requests: curReqs,
          updatedAt: nowIso,
          updatedBy: actor.email || ''
        });
      }, { fetcher });
    }

    return jsonResponse({
      ...plan,
      dryRun: true,
      founderApproved,
      queuedCount,
      appliedCount: 0,
      emailUpdatedCount: 0,
      writebackAppliedCount: 0
    }, 200, corsHeaders);
  }

  // Live 2-way write (strictly dryRun === false && founderApproved === true)
  const batchRequestId = cleanOpsDocId(body?.requestId || body?.clientRequestId || '', 100);
  const approvedRequestIds = Array.isArray(body?.approvedRequestIds)
    ? new Set(body.approvedRequestIds.map((x) => cleanOpsDocId(x || '', 96)).filter(Boolean))
    : null;
  const allowDuplicateCandidates = body?.allowDuplicateCandidates === true;

  const candidatesToApprove = plan.servicePendingManualVerify.filter((item) => {
    if (approvedRequestIds && !approvedRequestIds.has(item.requestId)) return false;
    const alreadyApproved = existingRequestsMap[item.requestId]?.status === 'APPROVED';
    if (!alreadyApproved && item.hasDuplicateCandidate && !allowDuplicateCandidates) return false;
    return true;
  });

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const idemKey = batchRequestId ? `svcsup_sync_${batchRequestId}` : '';
    let idemClaim = { alreadyExists: false, record: null, commitClaim: () => {} };
    if (idemKey) {
      idemClaim = await checkAndClaimIdempotencyInTx(tx, env, idemKey, (snap) => ({
        kind: 'sync_service_suppliers_two_way',
        actorEmail: actor.email || '',
        approvedCount: Number(snap?.approvedItems?.length || 0)
      }));
      if (idemClaim.alreadyExists) {
        let prev = null;
        try {
          prev = JSON.parse(idemClaim.record?.responseSnapshotJson || 'null');
        } catch {
          prev = null;
        }
        return {
          idempotentReplay: true,
          approvedItems: Array.isArray(prev?.approvedItems) ? prev.approvedItems : [],
          reusedExistingRequestCount: Array.isArray(prev?.approvedItems) ? prev.approvedItems.length : 0,
          emailUpdatedItems: Array.isArray(prev?.emailUpdatedItems) ? prev.emailUpdatedItems : []
        };
      }
    }

    const reqDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, SERVICE_SUPPLIERS_SYNC_REQUESTS_DOC_ID);
    const resolveRuleForSvc = (svcType) => resolveSupplierPrefixRuleT30(svcType) || { prefix: prefixForSupplierType(svcType), minDigits: 3 };
    const prefixesNeeded = Array.from(new Set(candidatesToApprove.map((it) => resolveRuleForSvc(it.serviceType).prefix)));
    const counterDocNames = prefixesNeeded.map((p) => fsDocName(env, OPS_COLLECTIONS.COUNTERS, `global_t30_${p}`));
    const emailTargetDocNames = plan.emailUpdatesToWeb.map((u) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, u.supplierCode));

    const snapMap = await tx.batchGet([reqDocName, ...counterDocNames, ...emailTargetDocNames]);
    const curReqs = snapMap.get(reqDocName)?.data?.requests && typeof snapMap.get(reqDocName).data.requests === 'object'
      ? { ...snapMap.get(reqDocName).data.requests }
      : {};

    const seqByPrefix = {};
    const mutatedPrefixes = new Set();
    for (const p of prefixesNeeded) {
      const cName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, `global_t30_${p}`);
      const cData = snapMap.get(cName)?.data || {};
      let maxSeq = Math.max(0, Number(cData.currentSeq) || 0);
      const pfxRx = new RegExp(`^${p}(\\d+)$`);
      for (const ws of webSuppliers) {
        if (isPilotSupplierRecord(ws)) continue;
        const m = pfxRx.exec(String(ws.supplierCode || '').toUpperCase());
        if (m) {
          const n = Number(m[1]);
          if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
        }
      }
      seqByPrefix[p] = maxSeq;
    }

    const existingCodesInWeb = new Set(webSuppliers.map((s) => s.supplierCode));
    const approvedItems = [];
    let reusedExistingRequestCount = 0;

    for (const item of candidatesToApprove) {
      const prevReq = curReqs[item.requestId];
      if (prevReq && prevReq.status === 'APPROVED' && prevReq.supplierCode && prevReq.supplierId) {
        reusedExistingRequestCount += 1;
        approvedItems.push({
          ...item,
          supplierCode: prevReq.supplierCode,
          supplierId: prevReq.supplierId,
          reusedFromApprovedRequest: true
        });
        continue;
      }

      const rule = resolveRuleForSvc(item.serviceType);
      const prefix = rule.prefix;
      let nextSeq = (seqByPrefix[prefix] || 0) + 1;
      let allocatedCode = formatSupplierCodeT30(item.serviceType, nextSeq);
      while (existingCodesInWeb.has(allocatedCode) || PILOT_SUPPLIER_CODE_RE.test(allocatedCode)) {
        nextSeq += 1;
        allocatedCode = formatSupplierCodeT30(item.serviceType, nextSeq);
      }
      seqByPrefix[prefix] = nextSeq;
      mutatedPrefixes.add(prefix);
      existingCodesInWeb.add(allocatedCode);

      const immutableId = buildImmutableServiceSupplierId(allocatedCode, item.supplierName, item.serviceType);
      const shortCode = allocatedCode;
      const nameFold = foldVi(item.supplierName);
      const isAg29 = nameFold === 'ag29' || nameFold.includes('ag29');
      const isKkday = nameFold === 'kkday' || nameFold.includes('kkday');
      const reconcileSheetGid = isAg29 ? 2026122303 : (isKkday ? 2026122304 : null);
      const hasTopupFund = isAg29 || isKkday;

      const newSupDoc = {
        supplierCode: allocatedCode,
        shortSupplierCode: shortCode,
        legacyCodes: [],
        facilityId: immutableId,
        supplierId: immutableId,
        facilityLinkStatus: 'linked',
        name: item.supplierName,
        serviceType: item.serviceType,
        productScope: item.productScope,
        fundMode: item.fundMode || (isAg29 ? 'Quỹ AG' : (isKkday ? 'Quỹ KK' : 'Công nợ riêng')),
        reconcileLink: item.reconcileLink || (isAg29 ? 'ĐỐI SOÁT AG' : (isKkday ? 'ĐỐI SOÁT KK' : '')),
        reconcileSheetGid,
        hasTopupFund,
        notes: item.businessNote,
        isServiceTicketSupplier: true,
        excludeFromKsToanQuoc: true,
        noPriceNeeded: true,
        bookingEmail: '',
        bookingCcEmails: [],
        emailVerified: false,
        emailVerifiedStatus: 'Chưa có email',
        fundGroups: [],
        hasCommit: false,
        hasVoucher: false,
        hasTopAccount: false,
        hasQuyOm: false,
        hasCommitVoucher: false,
        source: 'service_suppliers_sync',
        approvedRequestId: item.requestId,
        isAliasRedirect: false,
        active: true,
        createdBy: actor.email || '',
        createdAt: nowIso,
        updatedBy: actor.email || '',
        updatedAt: nowIso
      };

      tx.set(OPS_COLLECTIONS.SUPPLIERS, allocatedCode, newSupDoc);
      tx.set(OPS_COLLECTIONS.FACILITIES, immutableId, {
        facilityId: immutableId,
        supplierCode: allocatedCode,
        facilityName: item.supplierName,
        serviceType: item.serviceType,
        isServiceTicketSupplier: true,
        excludeFromKsToanQuoc: true,
        active: true,
        createdBy: actor.email || '',
        createdAt: nowIso,
        updatedAt: nowIso
      });

      curReqs[item.requestId] = {
        ...item,
        status: 'APPROVED',
        supplierCode: allocatedCode,
        supplierId: immutableId,
        approvedBy: actor.email || '',
        approvedAt: nowIso
      };

      approvedItems.push({
        ...item,
        supplierCode: allocatedCode,
        supplierId: immutableId,
        reusedFromApprovedRequest: false
      });
    }

    for (const p of mutatedPrefixes) {
      const cId = `global_t30_${p}`;
      const rule = Object.values(SUPPLIER_PREFIX_RULES_T30).find((r) => r.prefix === p);
      tx.set(OPS_COLLECTIONS.COUNTERS, cId, {
        counterId: cId,
        dataEnv: 'global',
        prefix: p,
        minDigits: rule ? rule.minDigits : 3,
        startNumber: 1,
        currentSeq: seqByPrefix[p],
        updatedAt: nowIso
      });
    }

    if (candidatesToApprove.length > 0) {
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, SERVICE_SUPPLIERS_SYNC_REQUESTS_DOC_ID, {
        requests: curReqs,
        updatedAt: nowIso,
        updatedBy: actor.email || ''
      });
    }

    // Apply verified Email updates (ONLY when I & A matched, email valid, G is Đã xác minh or Chốt theo Sales)
    const emailUpdatedItems = [];
    for (const upd of plan.emailUpdatesToWeb) {
      const dName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, upd.supplierCode);
      const existing = snapMap.get(dName);
      if (!existing?.exists || !existing.data) continue;
      const cur = existing.data;
      const nextStatus = canonicalizeSupplierEmailStatus(upd.emailVerifiedStatus || 'Đã xác minh', upd.bookingEmail);
      const nextCcText = normalizeSupplierCcSemicolonT30(upd.bookingCcEmails, upd.bookingEmail);
      tx.set(OPS_COLLECTIONS.SUPPLIERS, upd.supplierCode, {
        ...cur,
        bookingEmail: upd.bookingEmail,
        bookingCc: nextCcText,
        bookingCcText: nextCcText,
        bookingCcEmails: upd.bookingCcEmails,
        emailVerified: true,
        emailVerifiedStatus: nextStatus,
        emailStatus: nextStatus,
        emailVerifiedBy: actor.email || 'sheet_email_sync',
        emailVerifiedAt: nowIso,
        updatedBy: actor.email || '',
        updatedAt: nowIso
      });
      emailUpdatedItems.push(upd);
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'sync_service_suppliers_two_way',
      entityType: 'service_suppliers_sync',
      entityId: sheetId,
      dataEnv: 'shared',
      detail: {
        sheetId,
        approvedCount: approvedItems.length,
        reusedExistingRequestCount,
        emailUpdatedCount: emailUpdatedItems.length,
        excludeFromKsToanQuoc: true
      }
    });

    const outSnap = { idempotentReplay: false, approvedItems, reusedExistingRequestCount, emailUpdatedItems };
    if (idemKey) {
      idemClaim.commitClaim(outSnap);
    }
    return outSnap;
  }, { fetcher });

  const nextEmailAppendRow = (Array.isArray(emailNccValues) ? emailNccValues.length : 0) + 1;
  const writebackPlan = buildServiceSuppliersSheetWriteback(txResult.approvedItems, {
    nccTabTitle,
    emailTabTitle,
    nextEmailAppendRow: Math.max(SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.dataStartRow, nextEmailAppendRow)
  });

  let writebackAppliedCount = 0;
  if (!txResult.idempotentReplay && writebackPlan.data.length > 0 && body?.skipSheetWriteback !== true) {
    const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: false });
    const wbRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          valueInputOption: writebackPlan.valueInputOption,
          data: writebackPlan.data
        })
      }
    );
    if (!wbRes || !wbRes.ok) {
      const statusNum = wbRes?.status || 502;
      const detail = wbRes ? await wbRes.text().catch(() => '') : 'NO_RESPONSE';
      return jsonResponse(
        {
          ok: false,
          error: statusNum === 403 || statusNum === 404 ? 'SHEET_PERMISSION_REQUIRED' : 'SHEETS_WRITEBACK_FAILED',
          upstreamStatus: statusNum,
          approvedItems: txResult.approvedItems,
          detail: detail.slice(0, 240)
        },
        statusNum === 403 || statusNum === 404 ? statusNum : 502,
        corsHeaders
      );
    }
    writebackAppliedCount = writebackPlan.data.length;
  }

  return jsonResponse({
    ...plan,
    dryRun: false,
    founderApproved: true,
    idempotentReplay: txResult.idempotentReplay,
    approvedCount: txResult.approvedItems.length,
    reusedExistingRequestCount: txResult.reusedExistingRequestCount,
    approvedItems: txResult.approvedItems,
    emailUpdatedCount: txResult.emailUpdatedItems.length,
    emailUpdatedItems: txResult.emailUpdatedItems,
    writebackPlan,
    writebackAppliedCount
  }, 200, corsHeaders);
}

async function handleGetPricingEmailAudit(env, saToken, actor, body, fetcher, corsHeaders) {
  const hasInlineCatalog = Boolean(
    (body?.catalogByFacilityId && typeof body.catalogByFacilityId === 'object' && Object.keys(body.catalogByFacilityId).length > 0)
    || (Array.isArray(body?.catalogHotels) && body.catalogHotels.length > 0)
  );
  const vaultKey = String(env?.CTV_VAULT_KEY || '').trim();
  const priceAuditDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, PRICE_AUDIT_DOC_ID);
  const vaultMetaDocName = vaultKey ? fsDocName(env, `portal_vault/${encodeURIComponent(vaultKey)}/meta`, 'index') : '';
  const publicCatalogDocName = fsDocName(env, 'portal_public', 'catalog_index');
  const ticketsDocName = fsDocName(env, 'portal_public', 'tickets_index');
  const landtoursDocName = fsDocName(env, 'portal_public', 'landtours_index');

  async function loadAuditCatalogDocs() {
    if (hasInlineCatalog) return { priceAuditDoc: null, vaultMetaDoc: null, publicCatalogDoc: null, ticketsDoc: null, landtoursDoc: null };
    const names = [priceAuditDocName, ...(vaultMetaDocName ? [vaultMetaDocName] : []), publicCatalogDocName, ticketsDocName, landtoursDocName];
    try {
      const bMap = await fsBatchGetDocs(env, saToken, names, null, fetcher);
      if (bMap instanceof Map && bMap.size > 0) {
        return {
          priceAuditDoc: bMap.get(priceAuditDocName)?.exists ? { data: bMap.get(priceAuditDocName).data } : null,
          vaultMetaDoc: vaultMetaDocName && bMap.get(vaultMetaDocName)?.exists ? { data: bMap.get(vaultMetaDocName).data } : null,
          publicCatalogDoc: bMap.get(publicCatalogDocName)?.exists ? { data: bMap.get(publicCatalogDocName).data } : null,
          ticketsDoc: bMap.get(ticketsDocName)?.exists ? { data: bMap.get(ticketsDocName).data } : null,
          landtoursDoc: bMap.get(landtoursDocName)?.exists ? { data: bMap.get(landtoursDocName).data } : null
        };
      }
    } catch {
      // Fallback for minimal test mocks without :batchGet
    }
    const [aD, vD, pD, tD, lD] = await Promise.all([
      fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, PRICE_AUDIT_DOC_ID, fetcher).catch(() => null),
      vaultKey ? fsGetDoc(env, saToken, `portal_vault/${encodeURIComponent(vaultKey)}/meta`, 'index', fetcher).catch(() => null) : Promise.resolve(null),
      fsGetDoc(env, saToken, 'portal_public', 'catalog_index', fetcher).catch(() => null),
      fsGetDoc(env, saToken, 'portal_public', 'tickets_index', fetcher).catch(() => null),
      fsGetDoc(env, saToken, 'portal_public', 'landtours_index', fetcher).catch(() => null)
    ]);
    return { priceAuditDoc: aD, vaultMetaDoc: vD, publicCatalogDoc: pD, ticketsDoc: tD, landtoursDoc: lD };
  }

  const [allDocs, catDocs] = await Promise.all([
    fsDrainCollection(
      env,
      saToken,
      OPS_COLLECTIONS.SUPPLIERS,
      { pageSize: 500, maxDocs: 2000, maxPages: 6 },
      fetcher
    ),
    loadAuditCatalogDocs()
  ]);

  const evalNowIso = String(body?.nowIso || new Date().toISOString());
  const auditEntries = hasInlineCatalog ? {} : parsePriceAuditDocEntries(catDocs.priceAuditDoc?.data);
  const metaIndexItems = hasInlineCatalog
    ? []
    : (parseIndexDocItems(catDocs.vaultMetaDoc?.data).length > 0
      ? parseIndexDocItems(catDocs.vaultMetaDoc?.data)
      : parseIndexDocItems(catDocs.publicCatalogDoc?.data));
  const ticketsItems = hasInlineCatalog ? [] : parseIndexDocItems(catDocs.ticketsDoc?.data);
  const landtoursItems = hasInlineCatalog ? [] : parseIndexDocItems(catDocs.landtoursDoc?.data);
  const catalogAvailable = hasInlineCatalog
    ? true
    : (Object.keys(auditEntries).length > 0 || metaIndexItems.length > 0 || ticketsItems.length > 0 || landtoursItems.length > 0);
  const catalogMap = hasInlineCatalog
    ? null
    : buildCatalogLookupMap(null, { auditEntries, metaIndexItems, ticketsItems, landtoursItems });
  const priceEvalOpts = hasInlineCatalog
    ? { catalogAvailable: true, autoLoadedCatalog: false }
    : { catalogAvailable, autoLoadedCatalog: true };

  const suppliers = (Array.isArray(allDocs) ? allDocs : []).map((d) => {
    const base = {
      supplierCode: cleanOpsDocId(d?.id || d?.data?.supplierCode || '', 40).toUpperCase(),
      ...(d?.data || {})
    };
    if (hasInlineCatalog) return base;
    const cleanFacId = cleanOpsDocId(base.facilityId || '', 96);
    const cleanCatId = cleanOpsDocId(base.catalogHotelId || '', 96);
    const shortSupplierCode = deriveShortCodeForSupplier(base);
    const priceInfo = resolveSupplierPriceSheetInfo({
      ...base,
      facilityId: cleanFacId,
      catalogHotelId: cleanCatId,
      shortSupplierCode
    }, catalogMap, evalNowIso, priceEvalOpts);
    return {
      ...base,
      shortSupplierCode,
      facilityId: cleanFacId,
      catalogHotelId: cleanCatId,
      priceSheetStatus: priceInfo.priceSheetStatus,
      priceSheetLabel: priceInfo.priceSheetLabel,
      priceSheetNeedsCheck: priceInfo.priceSheetNeedsCheck,
      priceSheetUrl: priceInfo.priceSheetUrl,
      noPriceNeeded: priceInfo.noPriceNeeded
    };
  });

  const audit = normalizePricingEmailAuditScopeExplanation(
    computeSupplierPricingEmailAudit({
      suppliers,
      catalogByFacilityId: body?.catalogByFacilityId || null,
      catalogHotels: body?.catalogHotels || null,
      ctvCatalogCount: body?.ctvCatalogCount ?? (metaIndexItems.length > 0 ? metaIndexItems.length : 332),
      pendingNewServiceSuppliersCount: body?.pendingNewServiceSuppliersCount ?? CANONICAL_7_TICKET_SUPPLIERS.length,
      nowIso: evalNowIso
    }),
    {
      suppliers,
      explicitCtvCount: body?.ctvCatalogCount ?? null,
      metaIndexCount: metaIndexItems.length
    }
  );

  return jsonResponse(audit, 200, corsHeaders);
}

function buildTingeeSummaryWithUiAliases(sum = {}) {
  return {
    ...sum,
    reconciledPaidVnd: sum.reconciledSpendVnd ?? null,
    totalGrantedCount: sum.totalQuotaGranted ?? null,
    usedCount: sum.totalQuotaUsed ?? null,
    activeRemainingCount: sum.remainingValidQuota ?? null
  };
}

async function handleGetTingeeTopupLedger(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const access = getTingeeTopupAccess(actor);
  if (!access.canRead) {
    return jsonResponse(
      {
        ok: false,
        error: 'TINGEE_TOPUP_FORBIDDEN',
        message: 'Chỉ Founder, KT Tổng hợp (NV005) và KT Thanh toán (xem có phạm vi) được xem sổ Top-up Tingee.'
      },
      403,
      corsHeaders
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const todayICT = sanitizeOpsText(body?.todayICT || '', 16) || new Date(nowMs).toISOString().slice(0, 10);

  let topupEntries = [];
  if (Array.isArray(body?.topupBlockRows)) {
    topupEntries = parseTingeeTopupBlockRows(body.topupBlockRows);
  } else if (Array.isArray(body?.entries)) {
    topupEntries = body.entries;
  } else {
    const ledgerDocs = await fsDrainCollection(
      env,
      saToken,
      OPS_COLLECTIONS.FUND_LEDGERS,
      { pageSize: 250, maxDocs: 2000, maxPages: 12 },
      fetcher
    ).catch(() => []);
    for (const d of (Array.isArray(ledgerDocs) ? ledgerDocs : [])) {
      const rec = d?.data || {};
      if (String(rec.recordKind || '').toLowerCase() !== TINGEE_TOPUP_RECORD_KIND) continue;
      const docEnv = rec.dataEnv ? (rec.dataEnv === 'live' ? 'live' : 'pilot') : dataEnv;
      if (docEnv !== dataEnv) continue;
      topupEntries.push({ entryId: d.id, ...rec });
    }
  }

  let qrTransactions = Array.isArray(body?.qrTransactions) ? body.qrTransactions : [];
  if (!Array.isArray(body?.qrTransactions)) {
    const qrDocs = await fsDrainCollection(
      env,
      saToken,
      OPS_COLLECTIONS.QR_WEBHOOK_EVENTS,
      { pageSize: 100, maxDocs: 200, maxPages: 2 },
      fetcher
    ).catch(() => []);
    qrTransactions = (Array.isArray(qrDocs) ? qrDocs : []).map((d) => ({ id: d.id, ...(d.data || {}) }));
  }

  const rawSummary = computeTingeeTopupSummary(topupEntries, { todayICT, nowMs });
  const summary = buildTingeeSummaryWithUiAliases(rawSummary);
  const hasData = Boolean(
    topupEntries.length > 0
    || qrTransactions.length > 0
    || summary.reconciledSpendVnd !== null
    || summary.totalQuotaGranted !== null
  );

  return jsonResponse({
    ok: true,
    dataEnv,
    access,
    hasData,
    summary,
    topupItems: topupEntries,
    entries: topupEntries,
    qrTransactions,
    blockIsolation: {
      qrBlock: 'A:O',
      topupBlock: 'Q:AE',
      mixed: false
    },
    sheetMeta: {
      sheetId: TINGEE_RECONCILE_SHEET_ID,
      tabName: TINGEE_RECONCILE_TAB_NAME,
      gid: TINGEE_RECONCILE_GID,
      qrRange: `'${TINGEE_RECONCILE_TAB_NAME}'!A2:O`,
      topupRange: `'${TINGEE_RECONCILE_TAB_NAME}'!Q7:AE`
    }
  }, 200, corsHeaders);
}

async function handleReconcileTingeeTopupSheet(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  if (!canManageTingeeTopup(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'TINGEE_TOPUP_FORBIDDEN',
        message: 'Chỉ Founder hoặc Kế toán Tổng hợp (NV005) mới được đối soát sổ Top-up Tingee.'
      },
      403,
      corsHeaders
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const todayICT = sanitizeOpsText(body?.todayICT || '', 16) || new Date(nowMs).toISOString().slice(0, 10);
  const topupRange = `'${TINGEE_RECONCILE_TAB_NAME}'!${TINGEE_TOPUP_BLOCK.dataRangeA1}`;

  let rawBlockRows = Array.isArray(body?.topupBlockRows) ? body.topupBlockRows : null;
  if (!rawBlockRows) {
    const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: true });
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(TINGEE_RECONCILE_SHEET_ID)}/values/${encodeURIComponent(topupRange)}?valueRenderOption=UNFORMATTED_VALUE`;
    const res = await fetcher(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
    if (!res) {
      return jsonResponse({ ok: false, error: 'SHEETS_READ_FAILED', message: 'Không nhận được phản hồi từ Google Sheets API.' }, 502, corsHeaders);
    }
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      return jsonResponse(
        {
          ok: false,
          failClosed: true,
          error: 'SHEET_PERMISSION_REQUIRED',
          httpStatus: res.status,
          sheetId: TINGEE_RECONCILE_SHEET_ID,
          gid: TINGEE_RECONCILE_GID,
          tabName: TINGEE_RECONCILE_TAB_NAME,
          message: `Chưa có quyền đọc khối Q7:AE tab ${TINGEE_RECONCILE_TAB_NAME} (HTTP ${res.status}).`
        },
        res.status,
        corsHeaders
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return jsonResponse({ ok: false, error: 'SHEETS_READ_FAILED', upstreamStatus: res.status, detail: detail.slice(0, 240) }, 502, corsHeaders);
    }
    const json = await res.json().catch(() => ({}));
    rawBlockRows = Array.isArray(json?.values) ? json.values : [];
  }

  const parsedEntries = parseTingeeTopupBlockRows(rawBlockRows, { startRow: TINGEE_TOPUP_BLOCK.dataStartRow });
  const nextEmptyTopupRow = findNextEmptyTingeeTopupRow(rawBlockRows);

  let bankDebitRows = Array.isArray(body?.bankDebitRows) ? body.bankDebitRows : null;
  if (!bankDebitRows) {
    const bankDocs = await fsDrainCollection(
      env,
      saToken,
      OPS_COLLECTIONS.BANK_TRANSACTIONS,
      { pageSize: 250, maxDocs: 1000, maxPages: 4 },
      fetcher
    ).catch(() => []);
    bankDebitRows = (Array.isArray(bankDocs) ? bankDocs : []).map((d) => ({ id: d.id, ...(d.data || {}) }));
  }

  const matchResults = [];
  let matchedCount = 0;
  let unmatchedCount = 0;
  let duplicateCount = 0;
  const seenEntries = [];

  for (const entry of parsedEntries) {
    const dupCheck = checkTingeeTopupDuplicate(seenEntries, entry);
    if (dupCheck.isDuplicate) {
      duplicateCount += 1;
      matchResults.push({
        rowIndex: entry.rowIndex,
        packageCode: entry.packageCode,
        bankStatementRowId: entry.bankStatementRowId,
        matched: false,
        isDuplicate: true,
        code: dupCheck.code,
        message: dupCheck.message
      });
      continue;
    }
    seenEntries.push(entry);
    const m = matchTingeeTopupPayment({ entry, bankDebitRows });
    if (m.matched) matchedCount += 1;
    else unmatchedCount += 1;
    matchResults.push({
      rowIndex: entry.rowIndex,
      packageCode: entry.packageCode,
      bankStatementRowId: entry.bankStatementRowId,
      matched: m.matched,
      isDuplicate: false,
      code: m.code,
      amountMismatch: Boolean(m.amountMismatch),
      amountDiffVnd: m.amountDiffVnd ?? null,
      message: m.message || ''
    });
  }

  const rawSummary = computeTingeeTopupSummary(parsedEntries, { todayICT, nowMs });
  const summary = buildTingeeSummaryWithUiAliases(rawSummary);

  return jsonResponse({
    ok: true,
    dataEnv,
    sheetId: TINGEE_RECONCILE_SHEET_ID,
    tabName: TINGEE_RECONCILE_TAB_NAME,
    gid: TINGEE_RECONCILE_GID,
    readRange: topupRange,
    touchesQrBlockAO: false,
    blockIsolation: { qrBlock: 'A:O', topupBlock: 'Q:AE', mixed: false },
    nextEmptyTopupRow,
    totalParsed: parsedEntries.length,
    matchedCount,
    unmatchedCount,
    duplicateCount,
    summary,
    topupItems: parsedEntries,
    entries: parsedEntries,
    matchResults,
    mismatchWarnings: rawSummary.mismatchWarnings,
    message: `Đã đối soát khối Q:AE sổ Top-up Tingee: ${matchedCount} khớp sao kê Nợ, ${unmatchedCount} chưa khớp, ${duplicateCount} trùng (S+W).`
  }, 200, corsHeaders);
}

async function handleUpsertTingeeTopupEntry(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageTingeeTopup(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'TINGEE_TOPUP_FORBIDDEN',
        message: 'Chỉ Founder hoặc Kế toán Tổng hợp (NV005) mới được thêm/cập nhật khoản Top-up Tingee.'
      },
      403,
      corsHeaders
    );
  }

  const entry = (body?.entry && typeof body.entry === 'object') ? body.entry : body;
  assertNoApiSecretInSheetData(entry);

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const nowIso = new Date(nowMs).toISOString();
  const clientRequestId = cleanOpsDocId(body?.clientRequestId || entry?.clientRequestId || '', 100);

  const ledgerDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.FUND_LEDGERS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  ).catch(() => []);

  const existingEntries = [];
  for (const d of (Array.isArray(ledgerDocs) ? ledgerDocs : [])) {
    const rec = d?.data || {};
    if (String(rec.recordKind || '').toLowerCase() !== TINGEE_TOPUP_RECORD_KIND) continue;
    const docEnv = rec.dataEnv ? (rec.dataEnv === 'live' ? 'live' : 'pilot') : dataEnv;
    if (docEnv !== dataEnv) continue;
    existingEntries.push({ entryId: d.id, ...rec });
  }

  const requestedEntryId = cleanOpsDocId(entry?.entryId || '', 96);
  const otherEntries = requestedEntryId
    ? existingEntries.filter((e) => e.entryId !== requestedEntryId)
    : existingEntries;
  const dupCheck = checkTingeeTopupDuplicate(otherEntries, entry);
  if (dupCheck.isDuplicate) {
    return jsonResponse(
      {
        ok: false,
        error: dupCheck.code,
        dedupKey: dupCheck.dedupKey,
        message: dupCheck.message
      },
      409,
      corsHeaders
    );
  }

  const existingTopupRows = Array.isArray(body?.existingTopupBlockRows) ? body.existingTopupBlockRows : [];
  const targetRow = Number.isInteger(Number(entry?.rowIndex)) && Number(entry.rowIndex) >= TINGEE_TOPUP_BLOCK.dataStartRow
    ? Number(entry.rowIndex)
    : (existingTopupRows.length > 0
      ? findNextEmptyTingeeTopupRow(existingTopupRows)
      : Math.max(TINGEE_TOPUP_BLOCK.dataStartRow, existingEntries.reduce((mx, e) => Math.max(mx, Number(e.rowIndex) || 0), TINGEE_TOPUP_BLOCK.dataStartRow - 1) + 1));

  const sheetUpdate = buildTingeeTopupRowUpdateRange(targetRow, entry);
  const dedupKey = buildTingeeTopupDedupKey(entry.packageCode || entry.tingeeCode || '', entry.bankStatementRowId || entry.statementRowId || '');
  const entryId = requestedEntryId || cleanOpsDocId(
    `tingee_topup__${dataEnv}__${dedupKey || clientRequestId || `r${targetRow}_${nowMs}`}`,
    120
  );

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const idemKey = clientRequestId ? `tingee_topup_upsert_${dataEnv}_${clientRequestId}` : '';
    let idemClaim = { alreadyExists: false, record: null, commitClaim: () => {} };
    if (idemKey) {
      idemClaim = await checkAndClaimIdempotencyInTx(tx, env, idemKey, (snap) => ({
        kind: 'upsert_tingee_topup_entry',
        entryId: snap?.entryId || entryId
      }));
      if (idemClaim.alreadyExists) {
        let prev = null;
        try {
          prev = JSON.parse(idemClaim.record?.responseSnapshotJson || 'null');
        } catch {
          prev = null;
        }
        return { idempotentReplay: true, record: prev || { entryId } };
      }
    }

    const record = {
      entryId,
      ledgerEntryId: entryId,
      recordKind: TINGEE_TOPUP_RECORD_KIND,
      dataEnv,
      rowIndex: targetRow,
      voucherDate: sheetUpdate.values[0][0],
      entryType: sheetUpdate.values[0][1],
      packageCode: sheetUpdate.values[0][2],
      invoiceAmountVnd: sheetUpdate.values[0][3] === '' ? null : Number(sheetUpdate.values[0][3]),
      actualPaidVnd: sheetUpdate.values[0][4] === '' ? null : Number(sheetUpdate.values[0][4]),
      fundingSource: sheetUpdate.values[0][5],
      bankStatementRowId: sheetUpdate.values[0][6],
      pcVoucherNo: sheetUpdate.values[0][7],
      quotaGranted: sheetUpdate.values[0][8] === '' ? null : Number(sheetUpdate.values[0][8]),
      quotaUsed: sheetUpdate.values[0][9] === '' ? null : Number(sheetUpdate.values[0][9]),
      expiryDate: sheetUpdate.values[0][11],
      reconcileStatus: sheetUpdate.values[0][12],
      invoiceRef: sheetUpdate.values[0][13],
      note: sheetUpdate.values[0][14],
      dedupKey,
      status: 'active',
      touchesQrBlockAO: false,
      affectsQrPoints: false,
      affectsOrderReceiptPt: false,
      updatedBy: actor.email || '',
      updatedAt: nowIso,
      createdBy: actor.email || '',
      createdAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, entryId, record);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'upsert_tingee_topup_entry',
      entityType: 'tingee_topup',
      entityId: entryId,
      dataEnv,
      detail: {
        entryId,
        rowIndex: targetRow,
        packageCode: record.packageCode,
        bankStatementRowId: record.bankStatementRowId,
        shortRange: sheetUpdate.shortRange
      }
    });

    if (idemKey) {
      idemClaim.commitClaim(record);
    }
    return { idempotentReplay: false, record };
  }, { fetcher });

  let sheetWriteApplied = false;
  if (!txRes.idempotentReplay && body?.writeToSheet === true) {
    const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: false });
    const wbRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(TINGEE_RECONCILE_SHEET_ID)}/values:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(sheetUpdate.batchUpdatePayload)
      }
    );
    if (!wbRes || !wbRes.ok) {
      const statusNum = wbRes?.status || 502;
      return jsonResponse(
        {
          ok: false,
          error: statusNum === 403 || statusNum === 404 ? 'SHEET_PERMISSION_REQUIRED' : 'SHEETS_WRITEBACK_FAILED',
          upstreamStatus: statusNum,
          entry: txRes.record
        },
        statusNum === 403 || statusNum === 404 ? statusNum : 502,
        corsHeaders
      );
    }
    sheetWriteApplied = true;
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    idempotentReplay: txRes.idempotentReplay,
    entry: txRes.record,
    sheetUpdate: {
      range: sheetUpdate.range,
      shortRange: sheetUpdate.shortRange,
      rowIndex: sheetUpdate.rowIndex,
      aaFormula: sheetUpdate.aaFormula,
      touchesQrBlockAO: false,
      written: sheetWriteApplied
    }
  }, txRes.idempotentReplay ? 200 : 201, corsHeaders);
}

async function handlePreviewSupplierCreditsOpeningSheet(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const subroleBlock = assertAccountingSubroleAllowed(
    actor,
    [ACCOUNTING_SUBROLES.GENERAL, ACCOUNTING_SUBROLES.PAYMENT],
    corsHeaders
  );
  if (subroleBlock) return subroleBlock;
  if (!canReadSupplierCredits(actor)) {
    return supplierCreditForbiddenResponse(
      corsHeaders,
      'SUPPLIER_CREDIT_FORBIDDEN',
      'Chỉ Founder, KT Tổng hợp (NV005) và KT Thanh toán (NV007) mới được xem trước nguồn Số dư đầu kỳ Cấn trừ NCC.'
    );
  }

  const requestedSheetId = sanitizeOpsText(body?.sheetId || body?.spreadsheetId || '', 200);
  if (requestedSheetId) {
    assertNotForbiddenTemplateSheet(requestedSheetId, env);
    if (await isForbiddenTargetSheetId(requestedSheetId)) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN_PRICE_SHEET' }, 403, corsHeaders);
    }
    if (requestedSheetId !== CREDIT_OFFSET_OPENING_SHEET_ID) {
      return jsonResponse(
        {
          ok: false,
          error: 'UNAUTHORIZED_SHEET_ID',
          expectedSheetId: CREDIT_OFFSET_OPENING_SHEET_ID,
          message: `Chỉ cho phép đọc đúng nguồn Số dư đầu kỳ Cấn trừ NCC (${CREDIT_OFFSET_OPENING_SHEET_ID}).`
        },
        403,
        corsHeaders
      );
    }
  }

  const sheetId = CREDIT_OFFSET_OPENING_SHEET_ID;
  assertNotForbiddenTemplateSheet(sheetId, env);
  const todayICT = sanitizeOpsText(body?.todayICT || '', 16) || new Date(nowMs).toISOString().slice(0, 10);
  const saEmail = sanitizeOpsText(env?.FB_SA_CLIENT_EMAIL || '', 160);

  let rawRows = Array.isArray(body?.rows) ? body.rows : null;
  if (!rawRows) {
    const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: true });
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(CREDIT_OFFSET_OPENING_RANGE_A1)}?valueRenderOption=UNFORMATTED_VALUE`;
    const res = await fetcher(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
    if (!res) {
      const failErr = buildCreditOpeningSheetFailClosedError(502, {
        sheetId,
        gid: CREDIT_OFFSET_OPENING_GID,
        serviceAccountEmail: saEmail,
        detail: 'Không nhận được phản hồi từ Google Sheets API.'
      });
      return jsonResponse(failErr, 502, corsHeaders);
    }
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      const detail = await res.text().catch(() => '');
      const failErr = buildCreditOpeningSheetFailClosedError(res.status, {
        sheetId,
        gid: CREDIT_OFFSET_OPENING_GID,
        serviceAccountEmail: saEmail,
        detail
      });
      return jsonResponse(failErr, res.status, corsHeaders);
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const failErr = buildCreditOpeningSheetFailClosedError(res.status, {
        sheetId,
        gid: CREDIT_OFFSET_OPENING_GID,
        serviceAccountEmail: saEmail,
        detail
      });
      return jsonResponse(failErr, 502, corsHeaders);
    }
    const json = await res.json().catch(() => ({}));
    rawRows = Array.isArray(json?.values) ? json.values : [];
  }

  const parsed = parseSupplierCreditOpeningRows(rawRows, { todayICT });
  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const ledgerDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.FUND_LEDGERS,
    { pageSize: 250, maxDocs: 2000, maxPages: 12 },
    fetcher
  ).catch(() => []);

  const existingKeys = new Set();
  for (const d of (Array.isArray(ledgerDocs) ? ledgerDocs : [])) {
    const rec = d?.data || {};
    if (String(rec.recordKind || '').toLowerCase() !== SUPPLIER_CREDIT_RECORD_KIND) continue;
    const docEnv = rec.dataEnv ? (rec.dataEnv === 'live' ? 'live' : 'pilot') : dataEnv;
    if (docEnv !== dataEnv) continue;
    if (rec.supplierCode && rec.openingVnd !== undefined) {
      existingKeys.add(`${String(rec.supplierCode).toUpperCase()}__${Number(rec.openingVnd)}`);
    }
    if (rec.creditCode) existingKeys.add(String(rec.creditCode).toUpperCase());
  }

  let matchedCount = 0;
  let toCreateCount = 0;
  for (const row of parsed.eligibleRows) {
    const key1 = `${row.supplierCode}__${row.openingBalance2027Vnd}`;
    if ((row.webCreditCode && existingKeys.has(row.webCreditCode)) || existingKeys.has(key1)) {
      matchedCount += 1;
    } else {
      toCreateCount += 1;
    }
  }

  return jsonResponse({
    ...parsed,
    dryRun: true,
    dataEnv,
    totalParsed: parsed.summary.totalRead,
    rowCount: parsed.eligibleRows.length,
    matchedCount,
    toCreateCount,
    generatesBankTransaction: false,
    preserveExistingData: true
  }, 200, corsHeaders);
}

/**
 * Pure parser for read-only `_WEB_OPENING_2027` (gid=2027010100) snapshot rows.
 * v6.11.99 (#14): Automatically detects 28-column `_WEB_OPENING_2027` format (A1:AB250) and delegates
 * to `parseCommit2027OpeningTabValues` (allowing missing contractFundId via supplierCode/productCode fallback,
 * supporting KSxxxx & NCC-xxxxxx, and preserving T1..T12 monthlyOpening).
 * Still supports legacy 10-column input and locks `CHỜ CHỐT` / blank opening values strictly as
 * `openingStatus: 'CHO_CHOT', openingValue: null` (NEVER coerced to 0!).
 */
export function parseCommit2027OpeningRows(rawRows = [], opts = {}) {
  const rows = Array.isArray(rawRows) ? rawRows : [];
  if (rows.length === 0) {
    return {
      ok: true,
      tabName: COMMIT_2027_OPENING_TAB_NAME,
      gid: COMMIT_2027_OPENING_GID,
      rows: [],
      summary: { totalRows: 0, confirmedCount: 0, choChotLockedCount: 0 }
    };
  }

  // Detect 28-column `_WEB_OPENING_2027` format (Row 5 header with SNAPSHOT_ID / MA NCC WEB XAC MINH / DAU KY NAM)
  const row0Fold = Array.isArray(rows[0]) ? rows[0].map((c) => foldVi(c)).join(' | ') : '';
  const row4Fold = Array.isArray(rows[4]) ? rows[4].map((c) => foldVi(c)).join(' | ') : '';
  const is28ColTab = Boolean(
    (Array.isArray(rows[4]) && rows[4].length >= 12 && (row4Fold.includes('snapshot_id') || row4Fold.includes('dau ky nam') || row4Fold.includes('ma ncc web')))
    || (row0Fold.includes('_web_opening_2027') && rows.length >= 6)
  );

  if (is28ColTab) {
    const parsedTab = parseCommit2027OpeningTabValues(rows, {
      suppliersByCode: opts?.suppliersByCode || null,
      aliasToCanonical: opts?.aliasToCanonical || null,
      allowRawCaptured: opts?.allowRawCaptured !== false,
      allowMissingContractFundId: true
    });
    const mappedRows = [];
    let confirmedCount = 0;
    let choChotLockedCount = 0;
    for (const r of parsedTab.rows) {
      const cfKey = r.contractFundId || r.verifiedWebSupplierCode || r.sourceProductCode;
      const supCode = r.canonicalWebSupplierCode || r.verifiedWebSupplierCode || '';
      const isPending = !r.isVerified || r.verifiedOpeningValue === null;
      const openingVal = isPending ? null : r.verifiedOpeningValue;
      const monthlyObj = isPending ? null : r.verifiedMonthlyOpening;
      const rec = {
        rowNumber: r.rowNumber,
        contractFundId: cfKey,
        productCode: r.sourceProductCode || '',
        supplierCode: supCode,
        supplierName: r.supplierName || supCode || cfKey,
        category: 'Commit',
        unit: r.unit || 'Đêm',
        unitCode: r.unitCode || 'NIGHTS',
        target2027: r.commitAtSource ?? null,
        openingValue: openingVal,
        rawOpeningYearValue: r.rawOpeningYearValue ?? null,
        monthlyOpening: monthlyObj,
        openingStatus: isPending ? 'CHO_CHOT' : 'CONFIRMED',
        openingStatusLabel: isPending ? 'CHỜ CHỐT' : 'Đã chốt',
        isPendingClose: isPending,
        lockedZeroCoercion: isPending,
        asOfDate: r.sourceUpdatedAt || r.cutoffIct || '',
        note: r.note || '',
        snapshotId: r.snapshotId || COMMIT_2027_SNAPSHOT_ID
      };
      const monthFp = monthlyObj
        ? Array.from({ length: 12 }, (_, idx) => `${monthlyObj[`T${idx + 1}`] ?? ''}`).join(',')
        : '';
      rec.snapshotFingerprint = [
        rec.contractFundId,
        rec.productCode,
        rec.supplierCode,
        rec.unit,
        rec.openingStatus,
        rec.openingValue === null ? 'CHO_CHOT' : String(rec.openingValue),
        rec.target2027 === null ? 'NULL' : String(rec.target2027),
        monthFp,
        rec.asOfDate
      ].join('|');
      if (rec.isPendingClose) choChotLockedCount += 1;
      else confirmedCount += 1;
      mappedRows.push(rec);
    }
    return {
      ok: true,
      tabName: COMMIT_2027_OPENING_TAB_NAME,
      gid: COMMIT_2027_OPENING_GID,
      sheetId: COMMIT_2027_SHEET_ID,
      b2RawStatus: parsedTab.b2RawStatus,
      isRawCaptured: parsedTab.isRawCaptured,
      rows: mappedRows,
      summary: {
        totalRows: mappedRows.length,
        confirmedCount,
        choChotLockedCount
      }
    };
  }

  const isHeaderLike = (r) => {
    if (!Array.isArray(r)) return false;
    const joined = r.map((c) => foldVi(c)).join(' | ');
    return (
      (joined.includes('ma hd') || joined.includes('contract') || joined.includes('ma ncc') || joined.includes('supplier'))
      && (joined.includes('dau ky') || joined.includes('opening') || joined.includes('trang thai') || joined.includes('don vi') || joined.includes('dvt'))
    );
  };

  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 6); i += 1) {
    if (isHeaderLike(rows[i])) {
      headerIdx = i;
      break;
    }
  }
  const headers = headerIdx >= 0 ? rows[headerIdx].map((v) => foldVi(v)) : [];
  const dataStartIdx = headerIdx >= 0 ? headerIdx + 1 : 0;

  const findCol = (preds, fallback) => {
    for (let i = 0; i < headers.length; i += 1) {
      if (preds.some((fn) => fn(headers[i]))) return i;
    }
    return fallback;
  };

  const colMap = {
    contractFundId: findCol([(h) => h.includes('ma hd') || h.includes('contract') || h.includes('fundid') || h.includes('ma quy')], 0),
    supplierCode: findCol([(h) => h.includes('ma ncc') || h.includes('suppliercode') || h.includes('ma web')], 1),
    supplierName: findCol([(h) => h.includes('ten ncc') || h.includes('ten co so') || h.includes('suppliername') || h.includes('nha cung cap')], 2),
    category: findCol([(h) => h.includes('nhom') || h.includes('loai') || h.includes('category')], 3),
    unit: findCol([(h) => h === 'dvt' || h.includes('don vi') || h.includes('unit')], 4),
    target2027: findCol([(h) => h.includes('muc tieu') || h.includes('target') || h.includes('chi tieu')], 5),
    openingValue: findCol([(h) => h.includes('dau ky') || h.includes('opening') || h.includes('da chay')], 6),
    openingStatus: findCol([(h) => h.includes('trang thai') || h.includes('status')], 7),
    asOfDate: findCol([(h) => h.includes('ngay chot') || h.includes('asof') || h.includes('moc ngay')], 8),
    note: findCol([(h) => h.includes('ghi chu') || h.includes('note')], 9)
  };

  const parseStrictOpeningNum = (val) => {
    if (val === null || val === undefined || val === '') return { isChoChot: true, num: null };
    if (typeof val === 'number') return Number.isFinite(val) ? { isChoChot: false, num: Math.round(val * 100) / 100 } : { isChoChot: true, num: null };
    const f = foldVi(val);
    if (!f || f === '-' || f === '—' || f.includes('cho chot') || f.includes('chua chot') || f === 'pending' || f === 'n/a') {
      return { isChoChot: true, num: null };
    }
    const cleaned = String(val).trim().replace(/[đĐvndVND\s]/g, '');
    const normalized = /^\d{1,3}(\.\d{3})+$/.test(cleaned)
      ? cleaned.replace(/\./g, '')
      : (/^\d{1,3}(,\d{3})+$/.test(cleaned) ? cleaned.replace(/,/g, '') : cleaned.replace(/,/g, '.'));
    const n = Number(normalized);
    if (!Number.isFinite(n)) return { isChoChot: true, num: null };
    return { isChoChot: false, num: Math.round(n * 100) / 100 };
  };

  const parsed = [];
  let confirmedCount = 0;
  let choChotLockedCount = 0;

  for (let i = dataStartIdx; i < rows.length; i += 1) {
    const raw = rows[i];
    if (!raw) continue;
    let rec;
    if (Array.isArray(raw)) {
      const contractFundId = cleanOpsDocId(String(raw[colMap.contractFundId] ?? '').trim().toUpperCase(), 64).toUpperCase();
      const supplierCode = cleanOpsDocId(String(raw[colMap.supplierCode] ?? '').trim().toUpperCase(), 40).toUpperCase();
      const supplierName = sanitizeOpsText(raw[colMap.supplierName] ?? '', 160);
      if (!contractFundId && !supplierCode && !supplierName) continue;
      const category = sanitizeOpsText(raw[colMap.category] ?? 'Commit', 60) || 'Commit';
      const unit = sanitizeOpsText(raw[colMap.unit] ?? 'Đêm', 32) || 'Đêm';
      const targetParsed = parseStrictOpeningNum(raw[colMap.target2027]);
      const openParsed = parseStrictOpeningNum(raw[colMap.openingValue]);
      const rawStatus = sanitizeOpsText(raw[colMap.openingStatus] ?? '', 80);
      const statusFold = foldVi(rawStatus);
      const isChoChot = openParsed.isChoChot || statusFold.includes('cho chot') || statusFold.includes('chua chot') || statusFold === 'pending';
      rec = {
        rowNumber: i + 1,
        contractFundId: contractFundId || supplierCode,
        supplierCode,
        supplierName: supplierName || supplierCode || contractFundId,
        category,
        unit,
        target2027: targetParsed.isChoChot ? null : targetParsed.num,
        openingValue: isChoChot ? null : openParsed.num,
        openingStatus: isChoChot ? 'CHO_CHOT' : 'CONFIRMED',
        openingStatusLabel: isChoChot ? 'CHỜ CHỐT' : 'Đã chốt',
        isPendingClose: isChoChot,
        lockedZeroCoercion: isChoChot,
        asOfDate: normalizeIsoDate(raw[colMap.asOfDate]) || sanitizeOpsText(raw[colMap.asOfDate] ?? '', 32),
        note: sanitizeOpsText(raw[colMap.note] ?? '', 300)
      };
    } else if (typeof raw === 'object') {
      const contractFundId = cleanOpsDocId(String(raw.contractFundId || raw.supplierCode || '').trim().toUpperCase(), 64).toUpperCase();
      const supplierCode = cleanOpsDocId(String(raw.supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
      const supplierName = sanitizeOpsText(raw.supplierName || raw.name || '', 160);
      if (!contractFundId && !supplierCode && !supplierName) continue;
      const targetParsed = parseStrictOpeningNum(raw.target2027);
      const openParsed = parseStrictOpeningNum(raw.openingValue);
      const statusFold = foldVi(raw.openingStatus || '');
      const isChoChot = raw.isPendingClose === true || openParsed.isChoChot || statusFold.includes('cho chot') || statusFold.includes('chua chot') || statusFold === 'pending';
      rec = {
        rowNumber: Number(raw.rowNumber) || (i + 1),
        contractFundId: contractFundId || supplierCode,
        supplierCode,
        supplierName: supplierName || supplierCode || contractFundId,
        category: sanitizeOpsText(raw.category || 'Commit', 60) || 'Commit',
        unit: sanitizeOpsText(raw.unit || 'Đêm', 32) || 'Đêm',
        target2027: targetParsed.isChoChot ? null : targetParsed.num,
        openingValue: isChoChot ? null : openParsed.num,
        openingStatus: isChoChot ? 'CHO_CHOT' : 'CONFIRMED',
        openingStatusLabel: isChoChot ? 'CHỜ CHỐT' : 'Đã chốt',
        isPendingClose: isChoChot,
        lockedZeroCoercion: isChoChot,
        asOfDate: normalizeIsoDate(raw.asOfDate) || sanitizeOpsText(raw.asOfDate || '', 32),
        note: sanitizeOpsText(raw.note || '', 300)
      };
    }
    if (!rec) continue;
    rec.snapshotFingerprint = [
      rec.contractFundId,
      rec.supplierCode,
      rec.unit,
      rec.openingStatus,
      rec.openingValue === null ? 'CHO_CHOT' : String(rec.openingValue),
      rec.target2027 === null ? 'NULL' : String(rec.target2027),
      rec.asOfDate
    ].join('|');
    if (rec.isPendingClose) choChotLockedCount += 1;
    else confirmedCount += 1;
    parsed.push(rec);
  }

  return {
    ok: true,
    tabName: COMMIT_2027_OPENING_TAB_NAME,
    gid: COMMIT_2027_OPENING_GID,
    sheetId: COMMIT_2027_SHEET_ID,
    rows: parsed,
    summary: {
      totalRows: parsed.length,
      confirmedCount,
      choChotLockedCount
    }
  };
}

async function loadCommit2027OpeningSourceRows(env, saToken, body, fetcher) {
  if (Array.isArray(body?.rows)) {
    return { rawRows: body.rows, readFromSheet: false };
  }
  const token = await resolveSheetsTokenForRead(env, saToken, fetcher, { readonly: true });
  const sheetId = String(env?.OPS_COMMIT_2027_SHEET_ID || COMMIT_2027_SHEET_ID).trim() || COMMIT_2027_SHEET_ID;
  const rangeA1 = COMMIT_2027_OPENING_READ_RANGE;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(rangeA1)}?valueRenderOption=UNFORMATTED_VALUE`;
  const res = await fetcher(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
  if (!res) {
    throw Object.assign(new Error('Không nhận được phản hồi từ Google Sheets API khi đọc _WEB_OPENING_2027.'), {
      status: 502,
      code: 'SHEETS_READ_FAILED'
    });
  }
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw Object.assign(new Error(`Không thể đọc tab _WEB_OPENING_2027 (HTTP ${res.status}).`), {
      status: res.status,
      code: 'SHEET_PERMISSION_REQUIRED',
      payload: { sheetId: COMMIT_2027_SHEET_ID, gid: COMMIT_2027_OPENING_GID, tabName: COMMIT_2027_OPENING_TAB_NAME }
    });
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw Object.assign(new Error(`Lỗi đọc _WEB_OPENING_2027 (HTTP ${res.status}).`), {
      status: 502,
      code: 'SHEETS_READ_FAILED',
      payload: { detail: detail.slice(0, 240) }
    });
  }
  const json = await res.json().catch(() => ({}));
  return { rawRows: Array.isArray(json?.values) ? json.values : [], readFromSheet: true };
}

function buildCommitOpeningDocId(dataEnv, contractFundId, supplierCode) {
  const key = cleanOpsDocId(String(contractFundId || supplierCode || '').trim().toUpperCase(), 64).toUpperCase();
  return cleanOpsDocId(`${dataEnv}__${key}`, 120);
}

async function handlePreviewCommit2027OpeningSnapshot(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageCommit2027Opening(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'COMMIT_2027_OPENING_FORBIDDEN',
        message: 'Chỉ Founder, Phòng Sản phẩm hoặc Kế toán Tổng hợp (NV005) mới được xem trước snapshot Opening Commit 2027.'
      },
      403,
      corsHeaders
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const { rawRows, readFromSheet } = await loadCommit2027OpeningSourceRows(env, saToken, body, fetcher);
  const parsed = parseCommit2027OpeningRows(rawRows);

  const existingDocs = await fsDrainCollection(
    env,
    saToken,
    COMMIT_2027_OPENING_COLLECTION,
    { pageSize: 250, maxDocs: 1000, maxPages: 4 },
    fetcher
  ).catch(() => []);
  const existingById = new Map();
  for (const d of (Array.isArray(existingDocs) ? existingDocs : [])) {
    if (d?.id) existingById.set(d.id, d.data || {});
  }

  let toCreateCount = 0;
  let toUpdateCount = 0;
  let unchangedCount = 0;
  let skippedManualOverrideCount = 0;
  const previewRows = parsed.rows.map((r) => {
    const docId = buildCommitOpeningDocId(dataEnv, r.contractFundId, r.supplierCode);
    const prev = existingById.get(docId) || null;
    let action = 'create';
    if (prev) {
      if (prev.manualOverride === true) {
        action = 'skipped_manual_override';
      } else {
        action = prev.snapshotFingerprint === r.snapshotFingerprint ? 'unchanged' : 'update';
      }
    }
    if (action === 'create') toCreateCount += 1;
    else if (action === 'update') toUpdateCount += 1;
    else if (action === 'skipped_manual_override') skippedManualOverrideCount += 1;
    else unchangedCount += 1;
    return { ...r, docId, action, manualOverride: prev?.manualOverride === true };
  });

  return jsonResponse({
    ok: true,
    dryRun: true,
    readOnlySheet: true,
    writesToSheet: false,
    readFromSheet,
    dataEnv,
    sheetId: COMMIT_2027_SHEET_ID,
    tabName: COMMIT_2027_OPENING_TAB_NAME,
    gid: COMMIT_2027_OPENING_GID,
    rows: previewRows,
    summary: {
      ...parsed.summary,
      toCreateCount,
      toUpdateCount,
      unchangedCount,
      skippedManualOverrideCount
    }
  }, 200, corsHeaders);
}

async function handleImportCommit2027OpeningSnapshot(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageCommit2027Opening(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'COMMIT_2027_OPENING_FORBIDDEN',
        message: 'Chỉ Founder, Phòng Sản phẩm hoặc Kế toán Tổng hợp (NV005) mới được nhập snapshot Opening Commit 2027.'
      },
      403,
      corsHeaders
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const nowIso = new Date(nowMs).toISOString();
  const { rawRows, readFromSheet } = await loadCommit2027OpeningSourceRows(env, saToken, body, fetcher);
  const parsed = parseCommit2027OpeningRows(rawRows);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docIds = parsed.rows.map((r) => buildCommitOpeningDocId(dataEnv, r.contractFundId, r.supplierCode));
    const docNames = docIds.map((id) => fsDocName(env, COMMIT_2027_OPENING_COLLECTION, id));
    const snapMap = docNames.length > 0 ? await tx.batchGet(docNames) : new Map();

    let createdCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    const skippedManualOverrides = [];
    const savedDocs = [];

    for (let i = 0; i < parsed.rows.length; i += 1) {
      const r = parsed.rows[i];
      const docId = docIds[i];
      const dName = docNames[i];
      const existing = snapMap.get(dName);
      const cur = existing?.exists ? (existing.data || {}) : null;

      // v6.11.98 (Item #14): NEVER overwrite manual Opening 2026 edits from Sheet snapshot import!
      if (cur && cur.manualOverride === true) {
        skippedManualOverrides.push({
          docId,
          contractFundId: cur.contractFundId || r.contractFundId,
          supplierCode: cur.supplierCode || r.supplierCode,
          existingOpeningValue: cur.openingValue ?? null,
          sheetOpeningValue: r.openingValue ?? null,
          manualUpdatedBy: cur.manualUpdatedBy || '',
          manualUpdatedAt: cur.manualUpdatedAt || '',
          reason: 'MANUAL_OVERRIDE_PROTECTED'
        });
        savedDocs.push(cur);
        continue;
      }

      if (cur && cur.snapshotFingerprint === r.snapshotFingerprint) {
        unchangedCount += 1;
        savedDocs.push(cur);
        continue;
      }

      const prevDeltaSum = Number.isFinite(Number(cur?.deltaSum)) ? Number(cur.deltaSum) : 0;
      const effectiveOpeningValue = r.isPendingClose
        ? null
        : Math.round(((Number(r.openingValue) || 0) + prevDeltaSum) * 100) / 100;

      const nextDoc = {
        docId,
        dataEnv,
        sheetId: COMMIT_2027_SHEET_ID,
        tabName: COMMIT_2027_OPENING_TAB_NAME,
        gid: COMMIT_2027_OPENING_GID,
        contractFundId: r.contractFundId,
        productCode: r.productCode || cur?.productCode || '',
        supplierCode: r.supplierCode,
        supplierName: r.supplierName,
        category: r.category,
        unit: r.unit,
        unitCode: r.unitCode || normalizeCommit2027UnitStrict(r.unit || 'Đêm').unitCode,
        target2027: r.target2027,
        openingValue: r.openingValue,
        ...(r.rawOpeningYearValue !== undefined ? { rawOpeningYearValue: r.rawOpeningYearValue } : {}),
        ...(r.monthlyOpening && typeof r.monthlyOpening === 'object' ? { monthlyOpening: r.monthlyOpening } : {}),
        openingStatus: r.openingStatus,
        openingStatusLabel: r.openingStatusLabel,
        isPendingClose: r.isPendingClose,
        lockedZeroCoercion: r.lockedZeroCoercion,
        deltaSum: prevDeltaSum,
        effectiveOpeningValue,
        asOfDate: r.asOfDate,
        note: r.note,
        snapshotFingerprint: r.snapshotFingerprint,
        version: (Number(cur?.version) || 0) + 1,
        importedBy: cur?.importedBy || actor.email || '',
        importedAt: cur?.importedAt || nowIso,
        updatedBy: actor.email || '',
        updatedAt: nowIso
      };

      tx.set(COMMIT_2027_OPENING_COLLECTION, docId, nextDoc);
      if (cur) updatedCount += 1;
      else createdCount += 1;
      savedDocs.push(nextDoc);
    }

    if (createdCount > 0 || updatedCount > 0) {
      appendOpsAuditInTx(tx, {
        actor,
        action: 'import_commit_2027_opening_snapshot',
        entityType: 'commit_2027_opening',
        entityId: `${dataEnv}__snapshot`,
        dataEnv,
        detail: {
          sheetId: COMMIT_2027_SHEET_ID,
          gid: COMMIT_2027_OPENING_GID,
          createdCount,
          updatedCount,
          unchangedCount,
          skippedManualOverrideCount: skippedManualOverrides.length,
          choChotLockedCount: parsed.summary.choChotLockedCount
        }
      });
    }

    return {
      createdCount,
      updatedCount,
      unchangedCount,
      skippedManualOverrides,
      skippedManualOverrideCount: skippedManualOverrides.length,
      idempotentReplay: createdCount === 0 && updatedCount === 0 && parsed.rows.length > 0,
      docs: savedDocs
    };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dryRun: false,
    readOnlySheet: true,
    writesToSheet: false,
    readFromSheet,
    dataEnv,
    sheetId: COMMIT_2027_SHEET_ID,
    tabName: COMMIT_2027_OPENING_TAB_NAME,
    gid: COMMIT_2027_OPENING_GID,
    ...txResult,
    summary: {
      ...parsed.summary,
      createdCount: txResult.createdCount,
      updatedCount: txResult.updatedCount,
      unchangedCount: txResult.unchangedCount,
      skippedManualOverrideCount: txResult.skippedManualOverrideCount
    }
  }, 200, corsHeaders);
}

/**
 * v6.11.98 (Item #14): Manual Opening 2026 balance save for Commit/Voucher/Top ACC 2027 NCC.
 * Upserts ONLY `ops_commit_opening_2027/{docId}` with `manualOverride: true` + audit log.
 * ZERO writes to orders, vouchers, cashflow, commission, or KPI!
 */
async function handleSaveCommit2027OpeningManual(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageCommit2027Opening(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'COMMIT_2027_OPENING_FORBIDDEN',
        message: 'Chỉ Founder, Phòng Sản phẩm hoặc Kế toán Tổng hợp mới được chỉnh Số dư 2026 NCC.'
      },
      403,
      corsHeaders
    );
  }

  const rawOpening = body?.openingValue ?? body?.opening2026Value;
  if (rawOpening === null || rawOpening === undefined || String(rawOpening).trim() === '') {
    return jsonResponse(
      { ok: false, error: 'INVALID_OPENING_VALUE', message: 'Số dư 2026 phải là số không âm (>= 0).' },
      400,
      corsHeaders
    );
  }
  const numOpening = Number(rawOpening);
  if (!Number.isFinite(numOpening) || numOpening < 0) {
    return jsonResponse(
      { ok: false, error: 'INVALID_OPENING_VALUE', message: 'Số dư 2026 phải là số hữu hạn >= 0.' },
      400,
      corsHeaders
    );
  }
  const openingValue = Math.round(numOpening * 100) / 100;

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const rawCfId = String(body?.contractFundId || '').trim().toUpperCase();
  const contractFundId = normalizeCommit2027ContractFundId(rawCfId) || cleanOpsDocId(rawCfId, 64).toUpperCase();
  const productCode = sanitizeOpsText(body?.productCode || body?.maSp || '', 64).toUpperCase();
  const supplierCode = cleanOpsDocId(String(body?.supplierCode || '').trim().toUpperCase(), 40).toUpperCase();

  if (!contractFundId && !supplierCode && !productCode) {
    return jsonResponse(
      { ok: false, error: 'OPENING_TARGET_REQUIRED', message: 'Thiếu contractFundId, supplierCode hoặc productCode.' },
      400,
      corsHeaders
    );
  }

  let sanitizedMonthly;
  if (body?.monthlyOpening !== undefined) {
    if (body.monthlyOpening === null) {
      sanitizedMonthly = null;
    } else if (typeof body.monthlyOpening === 'object' && !Array.isArray(body.monthlyOpening)) {
      sanitizedMonthly = {};
      for (let m = 1; m <= 12; m += 1) {
        const mk = `T${m}`;
        if (body.monthlyOpening[mk] === undefined || body.monthlyOpening[mk] === null || body.monthlyOpening[mk] === '') {
          continue;
        }
        const mv = Number(body.monthlyOpening[mk]);
        if (!Number.isFinite(mv) || mv < 0) {
          return jsonResponse(
            { ok: false, error: 'INVALID_MONTHLY_OPENING', message: `Số dư tháng ${mk} không hợp lệ (phải >= 0).` },
            400,
            corsHeaders
          );
        }
        sanitizedMonthly[mk] = Math.round(mv * 100) / 100;
      }
    } else {
      return jsonResponse(
        { ok: false, error: 'INVALID_MONTHLY_OPENING', message: 'monthlyOpening phải là object { T1..T12 }.' },
        400,
        corsHeaders
      );
    }
  }

  const docId = cleanOpsDocId(
    body?.docId || buildCommitOpeningDocId(dataEnv, contractFundId, supplierCode || productCode),
    120
  );
  const nowIso = new Date(nowMs).toISOString();

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, COMMIT_2027_OPENING_COLLECTION, docId);
    const snapMap = await tx.batchGet([docName]);
    const existing = snapMap.get(docName);
    const cur = existing?.exists ? (existing.data || {}) : null;

    const unitInfo = normalizeCommit2027UnitStrict(body?.unit || cur?.unit || 'Đêm');
    const unit = sanitizeOpsText(body?.unit || cur?.unit || unitInfo.unit, 32) || unitInfo.unit;
    const prevDeltaSum = Number.isFinite(Number(cur?.deltaSum)) ? Number(cur.deltaSum) : 0;
    const effectiveOpeningValue = Math.round((openingValue + prevDeltaSum) * 100) / 100;
    const nextMonthly = sanitizedMonthly !== undefined
      ? sanitizedMonthly
      : (cur?.monthlyOpening !== undefined ? cur.monthlyOpening : undefined);
    const nextNote = body?.note !== undefined
      ? sanitizeOpsText(body.note, 300)
      : sanitizeOpsText(cur?.note || '', 300);

    const beforeSnapshot = cur
      ? {
          openingValue: cur.openingValue ?? null,
          effectiveOpeningValue: cur.effectiveOpeningValue ?? null,
          unit: cur.unit || '',
          monthlyOpening: cur.monthlyOpening ?? null,
          manualOverride: cur.manualOverride === true,
          openingStatus: cur.openingStatus || '',
          note: cur.note || ''
        }
      : null;

    const nextDoc = {
      ...(cur || {}),
      docId,
      dataEnv,
      contractFundId: contractFundId || cur?.contractFundId || '',
      productCode: productCode || cur?.productCode || '',
      supplierCode: supplierCode || cur?.supplierCode || '',
      supplierName: sanitizeOpsText(body?.supplierName || cur?.supplierName || supplierCode || contractFundId || productCode, 160),
      unit,
      unitCode: unitInfo.unitCode,
      openingValue,
      opening2026Value: openingValue,
      deltaSum: prevDeltaSum,
      effectiveOpeningValue,
      openingStatus: 'CONFIRMED',
      openingStatusLabel: 'Đã chốt (thủ công)',
      isPendingClose: false,
      lockedZeroCoercion: false,
      manualOverride: true,
      ...(nextMonthly !== undefined ? { monthlyOpening: nextMonthly } : {}),
      manualUpdatedBy: actor.email || '',
      manualUpdatedByName: actor.name || actor.email || '',
      manualUpdatedAt: nowIso,
      updatedBy: actor.email || '',
      updatedAt: nowIso,
      note: nextNote,
      version: (Number(cur?.version) || 0) + 1
    };

    tx.set(COMMIT_2027_OPENING_COLLECTION, docId, nextDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_commit_2027_opening_manual',
      entityType: 'commit_2027_opening',
      entityId: docId,
      dataEnv,
      detail: {
        docId,
        contractFundId: nextDoc.contractFundId,
        productCode: nextDoc.productCode,
        supplierCode: nextDoc.supplierCode,
        before: beforeSnapshot,
        after: {
          openingValue: nextDoc.openingValue,
          effectiveOpeningValue: nextDoc.effectiveOpeningValue,
          unit: nextDoc.unit,
          monthlyOpening: nextDoc.monthlyOpening ?? null,
          manualOverride: true,
          openingStatus: nextDoc.openingStatus,
          note: nextDoc.note
        }
      }
    });

    return nextDoc;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv,
    docId,
    opening: saved,
    openingValue: saved.openingValue,
    opening2026Value: saved.openingValue,
    effectiveOpeningValue: saved.effectiveOpeningValue,
    manualOverride: true,
    writesOrders: false,
    writesVouchers: false,
    writesCashflow: false,
    writesCommission: false,
    writesKpi: false
  }, 200, corsHeaders);
}

async function handleAdjustCommit2027OpeningDelta(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canManageCommit2027Opening(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'COMMIT_2027_OPENING_FORBIDDEN',
        message: 'Chỉ Founder, Phòng Sản phẩm hoặc Kế toán Tổng hợp (NV005) mới được điều chỉnh delta Opening Commit 2027.'
      },
      403,
      corsHeaders
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const nowIso = new Date(nowMs).toISOString();
  const contractFundId = cleanOpsDocId(String(body?.contractFundId || '').trim().toUpperCase(), 64).toUpperCase();
  const supplierCode = cleanOpsDocId(String(body?.supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  const openingDocId = cleanOpsDocId(body?.openingDocId || body?.docId || buildCommitOpeningDocId(dataEnv, contractFundId, supplierCode), 120);
  if (!openingDocId) {
    return jsonResponse({ ok: false, error: 'OPENING_DOC_ID_REQUIRED', message: 'Thiếu mã hồ sơ Opening Commit 2027.' }, 400, corsHeaders);
  }

  const deltaNum = Number(body?.deltaValue ?? body?.delta);
  if (!Number.isFinite(deltaNum) || deltaNum === 0) {
    return jsonResponse({ ok: false, error: 'INVALID_DELTA_VALUE', message: 'Giá trị điều chỉnh delta phải là số khác 0.' }, 400, corsHeaders);
  }
  const deltaValue = Math.round(deltaNum * 100) / 100;
  const reason = sanitizeOpsText(body?.reason || body?.note || '', 300);
  if (!reason) {
    return jsonResponse({ ok: false, error: 'DELTA_REASON_REQUIRED', message: 'Bắt buộc nhập lý do điều chỉnh Opening Commit 2027.' }, 400, corsHeaders);
  }

  const clientRequestId = cleanOpsDocId(body?.clientRequestId || body?.idempotencyKey || '', 100);
  const deltaDocId = cleanOpsDocId(
    clientRequestId ? `opd__${dataEnv}__${clientRequestId}` : `opd__${dataEnv}__${openingDocId}__${nowMs}`,
    140
  );

  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const openingName = fsDocName(env, COMMIT_2027_OPENING_COLLECTION, openingDocId);
    const deltaName = fsDocName(env, COMMIT_2027_OPENING_DELTAS_COLLECTION, deltaDocId);
    const snapMap = await tx.batchGet([openingName, deltaName]);

    const existingDelta = snapMap.get(deltaName);
    const existingOpening = snapMap.get(openingName);

    if (existingDelta?.exists && existingDelta.data) {
      return {
        idempotentReplay: true,
        delta: existingDelta.data,
        opening: existingOpening?.data || null
      };
    }

    if (!existingOpening?.exists || !existingOpening.data) {
      throw Object.assign(new Error(`Không tìm thấy hồ sơ Opening Commit 2027 (${openingDocId}).`), {
        status: 404,
        code: 'COMMIT_2027_OPENING_NOT_FOUND'
      });
    }

    const cur = existingOpening.data;
    if (cur.isPendingClose === true || cur.openingStatus === 'CHO_CHOT' || cur.openingValue === null || cur.openingValue === undefined) {
      throw Object.assign(
        new Error(`Hồ sơ ${cur.contractFundId || openingDocId} đang khóa trạng thái CHỜ CHỐT — không được coi là 0 hoặc cộng delta khi chưa chốt số đầu kỳ.`),
        {
          status: 409,
          code: 'OPENING_CHO_CHOT_LOCKED',
          payload: {
            openingDocId,
            contractFundId: cur.contractFundId || '',
            openingStatus: 'CHO_CHOT',
            openingValue: null,
            lockedZeroCoercion: true
          }
        }
      );
    }

    const prevDeltaSum = Number.isFinite(Number(cur.deltaSum)) ? Number(cur.deltaSum) : 0;
    const nextDeltaSum = Math.round((prevDeltaSum + deltaValue) * 100) / 100;
    const nextEffective = Math.round((Number(cur.openingValue) + nextDeltaSum) * 100) / 100;

    const deltaDoc = {
      deltaId: deltaDocId,
      openingDocId,
      dataEnv,
      contractFundId: cur.contractFundId || contractFundId,
      supplierCode: cur.supplierCode || supplierCode,
      unit: cur.unit || 'Đêm',
      deltaValue,
      previousDeltaSum: prevDeltaSum,
      newDeltaSum: nextDeltaSum,
      effectiveOpeningAfter: nextEffective,
      reason,
      evidenceRef: sanitizeOpsText(body?.evidenceRef || '', 200),
      clientRequestId,
      createdBy: actor.email || '',
      createdByName: actor.name || '',
      createdAt: nowIso
    };

    const nextOpening = {
      ...cur,
      deltaSum: nextDeltaSum,
      effectiveOpeningValue: nextEffective,
      lastDeltaId: deltaDocId,
      version: (Number(cur.version) || 1) + 1,
      updatedBy: actor.email || '',
      updatedAt: nowIso
    };

    tx.set(COMMIT_2027_OPENING_DELTAS_COLLECTION, deltaDocId, deltaDoc);
    tx.set(COMMIT_2027_OPENING_COLLECTION, openingDocId, nextOpening);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'adjust_commit_2027_opening_delta',
      entityType: 'commit_2027_opening_delta',
      entityId: deltaDocId,
      dataEnv,
      detail: {
        openingDocId,
        contractFundId: cur.contractFundId,
        deltaValue,
        newDeltaSum: nextDeltaSum,
        effectiveOpeningAfter: nextEffective,
        reason
      }
    });

    return {
      idempotentReplay: false,
      delta: deltaDoc,
      opening: nextOpening
    };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv,
    writesToSheet: false,
    ...txRes
  }, txRes.idempotentReplay ? 200 : 201, corsHeaders);
}

/* ==================== T30-M07 P0.4: SUPPLIER NET V4 (`NET_IMPORT_V4`) & ORDER LOOKUP ==================== */

function buildNetV4IdempotencyDocId(dataEnv, supplierCode, clientRequestId) {
  const cleanReq = cleanOpsDocId(clientRequestId || '', 96);
  if (!cleanReq) return '';
  return cleanOpsDocId(`netv4__${dataEnv}__${supplierCode}__${cleanReq}`, 140);
}

async function resolveNetV4SupplierContext(env, saToken, body, fetcher) {
  const rawCode = cleanOpsDocId(body?.supplierCode || body?.code || '', 40).toUpperCase();
  if (!rawCode) {
    return {
      ok: false,
      status: 400,
      error: 'SUPPLIER_CODE_REQUIRED',
      message: 'Thiếu mã nhà cung cấp (supplierCode).'
    };
  }

  // Immediate Tingee guard by code before Firestore lookup
  const preCheck = assertSupplierSupportsProductNetV4(rawCode);
  if (!preCheck.ok) return preCheck;

  const supDoc = await resolveCanonicalSupplierDoc(env, saToken, rawCode, fetcher).catch(() => null);
  if (supDoc) {
    const docCheck = assertSupplierSupportsProductNetV4(supDoc);
    if (!docCheck.ok) return docCheck;
  }

  const canonicalCode = cleanOpsDocId(supDoc?.supplierCode || rawCode, 40).toUpperCase();
  const supplierName = sanitizeOpsText(
    supDoc?.name || supDoc?.supplierName || body?.supplierName || canonicalCode,
    160
  ) || canonicalCode;
  const serviceType = normalizeServiceType(supDoc?.serviceType || body?.serviceType, 'hotel');

  return {
    ok: true,
    supplierCode: canonicalCode,
    supplierName,
    serviceType,
    supplierDoc: supDoc
  };
}

async function loadNetV4MasterLinesForSupplier(env, saToken, dataEnv, supCtx, body, fetcher) {
  const { supplierCode, serviceType, supplierDoc } = supCtx;
  const queryRes = await fsRunQuery(
    env,
    saToken,
    SUPPLIER_NET_V4_COLLECTION,
    { fieldPath: 'supplierCode', op: 'EQUAL', value: supplierCode, limit: 1500 },
    fetcher
  ).catch(() => ({ docs: [] }));

  const storedByLineId = new Map();
  const storedList = [];
  for (const d of (Array.isArray(queryRes?.docs) ? queryRes.docs : [])) {
    const rec = d?.data;
    if (!rec || typeof rec !== 'object') continue;
    const recEnv = rec.dataEnv === 'live' ? 'live' : (rec.dataEnv === 'pilot' ? 'pilot' : dataEnv);
    if (recEnv !== dataEnv) continue;
    const norm = normalizeMasterNetV4Line(rec, supplierCode);
    if (!norm.rateLineId) continue;
    storedByLineId.set(norm.rateLineId, norm);
    storedList.push(norm);
  }

  // Optional authoritative source rows (hotel / ticket catalog lines)
  let expandedSource = [];
  const periodYear = Number(body?.periodYear) || 2027;
  if (Array.isArray(body?.hotelRateLines)) {
    expandedSource = expandHotelCatalogToNetV4Lines(body.hotelRateLines, { supplierCode, periodYear });
  } else if (Array.isArray(body?.ticketRateLines)) {
    expandedSource = expandTicketCatalogToNetV4Lines(body.ticketRateLines, { supplierCode, periodYear });
  } else if (Array.isArray(body?.sourceRows)) {
    expandedSource = serviceType === 'ticket'
      ? expandTicketCatalogToNetV4Lines(body.sourceRows, { supplierCode, periodYear })
      : expandHotelCatalogToNetV4Lines(body.sourceRows, { supplierCode, periodYear });
  } else if (Array.isArray(supplierDoc?.netSourceLines) && supplierDoc.netSourceLines.length > 0) {
    expandedSource = serviceType === 'ticket'
      ? expandTicketCatalogToNetV4Lines(supplierDoc.netSourceLines, { supplierCode, periodYear })
      : expandHotelCatalogToNetV4Lines(supplierDoc.netSourceLines, { supplierCode, periodYear });
  }

  // Auto-load real CTV Catalog lines from Firestore when caller did not pass inline source rows
  if (expandedSource.length === 0) {
    if (serviceType === 'ticket') {
      const ticketsDoc = await fsGetDoc(env, saToken, 'portal_public', 'tickets_index', fetcher).catch(() => null);
      const tItems = parseIndexDocItems(ticketsDoc?.data);
      if (tItems.length > 0) {
        expandedSource = extractTicketRateLinesFromTicketsIndex(tItems, {
          supplierCode,
          supplierName: supCtx.supplierName || supplierDoc?.name || '',
          periodYear
        });
      }
    } else {
      const facId = cleanOpsDocId(supplierDoc?.facilityId || supplierDoc?.catalogHotelId || supplierDoc?.hotelId || '', 96);
      const vaultKey = String(body?.vaultKey || env?.CTV_VAULT_KEY || '').trim();
      if (facId) {
        let hotelDoc = null;
        if (vaultKey) {
          hotelDoc = await fsGetDoc(env, saToken, `portal_vault/${encodeURIComponent(vaultKey)}/hotels`, facId, fetcher).catch(() => null);
        }
        if (!hotelDoc?.data) {
          hotelDoc = await fsGetDoc(env, saToken, 'portal_public/hotels', facId, fetcher).catch(() => null);
        }
        let decodedProd = null;
        const rawData = hotelDoc?.data;
        if (rawData && typeof rawData.productJson === 'string' && rawData.productJson.trim()) {
          try {
            decodedProd = JSON.parse(rawData.productJson);
          } catch {
            decodedProd = null;
          }
        } else if (rawData && Array.isArray(rawData.programs)) {
          decodedProd = rawData;
        }
        if (decodedProd) {
          const rawExtracted = extractHotelRateLinesFromProductJson(decodedProd, { supplierCode, periodYear });
          if (rawExtracted.length > 0) {
            expandedSource = expandHotelCatalogToNetV4Lines(rawExtracted, { supplierCode, periodYear, includeExpired: false });
            if (expandedSource.length === 0) {
              expandedSource = expandHotelCatalogToNetV4Lines(rawExtracted, { supplierCode, periodYear, includeExpired: true });
            }
          }
        }
      }
    }
  }

  if (expandedSource.length === 0) {
    return { lines: storedList, storedByLineId };
  }

  const merged = [];
  const seenIds = new Set();
  for (const src of expandedSource) {
    const stored = storedByLineId.get(src.rateLineId);
    seenIds.add(src.rateLineId);
    if (stored) {
      // ALWAYS preserve authoritative CTV price from source; overlay stored NET, note & rowVersion
      merged.push(normalizeMasterNetV4Line({
        ...src,
        netVnd: stored.netVnd,
        note: stored.note !== undefined ? stored.note : src.note,
        rowVersion: stored.rowVersion,
        commonSource: stored.commonSource || src.commonSource || '',
        updatedAt: stored.updatedAt || '',
        updatedBy: stored.updatedBy || ''
      }, supplierCode));
    } else {
      merged.push(src);
    }
  }

  // Append custom NET periods or extra stored lines belonging to this supplier
  for (const st of storedList) {
    if (!seenIds.has(st.rateLineId)) {
      merged.push(st);
    }
  }

  return { lines: merged, storedByLineId };
}

async function loadValidNetV4ExportTokens(env, saToken, dataEnv, supplierCode, fetcher) {
  const queryRes = await fsRunQuery(
    env,
    saToken,
    SUPPLIER_NET_V4_EXPORTS_COLLECTION,
    { fieldPath: 'supplierCode', op: 'EQUAL', value: supplierCode, limit: 200 },
    fetcher
  ).catch(() => ({ docs: [] }));

  const validSet = new Set();
  for (const d of (Array.isArray(queryRes?.docs) ? queryRes.docs : [])) {
    const rec = d?.data;
    if (!rec || typeof rec !== 'object') continue;
    const recEnv = rec.dataEnv === 'live' ? 'live' : (rec.dataEnv === 'pilot' ? 'pilot' : dataEnv);
    if (recEnv !== dataEnv) continue;
    const tok = String(rec.exportToken || d.id || '').trim();
    if (tok) validSet.add(tok);
  }
  return validSet;
}

async function commitNetV4UpdatesInTx(env, saToken, actor, {
  dataEnv,
  supplierCode,
  supplierName,
  channel,
  commonSource,
  clientRequestId,
  exportToken,
  masterByLineId,
  validUpdates,
  validNewPeriods,
  counts,
  warnings,
  nowMs
}, fetcher) {
  const nowIso = new Date(nowMs).toISOString();
  const idemDocId = buildNetV4IdempotencyDocId(dataEnv, supplierCode, clientRequestId);

  return runFirestoreTransaction(env, saToken, async (tx) => {
    const targetDocIds = [];
    const targetDocNames = [];
    if (idemDocId) {
      targetDocNames.push(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, idemDocId));
    }
    for (const u of validUpdates) {
      const docId = buildNetV4LineDocId(dataEnv, supplierCode, u.rateLineId);
      targetDocIds.push({ kind: 'update', docId, item: u });
      targetDocNames.push(fsDocName(env, SUPPLIER_NET_V4_COLLECTION, docId));
    }
    for (const np of validNewPeriods) {
      const docId = buildNetV4LineDocId(dataEnv, supplierCode, np.line.rateLineId);
      targetDocIds.push({ kind: 'new_period', docId, item: np });
      targetDocNames.push(fsDocName(env, SUPPLIER_NET_V4_COLLECTION, docId));
    }

    const snapMap = targetDocNames.length > 0 ? await tx.batchGet(targetDocNames) : new Map();

    // Idempotent replay inside TX
    if (idemDocId) {
      const idemSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, idemDocId));
      if (idemSnap?.exists && idemSnap.data?.response) {
        return {
          ...idemSnap.data.response,
          idempotentReplay: true
        };
      }
    }

    // Re-check live rowVersion inside TX to guarantee zero concurrent silent overwrite
    for (const entry of targetDocIds) {
      if (entry.kind !== 'update') continue;
      const u = entry.item;
      const snap = snapMap.get(fsDocName(env, SUPPLIER_NET_V4_COLLECTION, entry.docId));
      const liveVer = snap?.exists && snap.data ? Math.max(1, Math.floor(Number(snap.data.rowVersion) || 1)) : u.oldRowVersion;
      if (liveVer !== u.oldRowVersion) {
        throw Object.assign(
          new Error(`Phiên bản dòng ${u.rateLineId} đã thay đổi đồng thời trên máy chủ (v${liveVer}).`),
          {
            status: 409,
            code: 'ROW_VERSION_CONFLICT',
            payload: { rateLineId: u.rateLineId, expectedRowVersion: u.oldRowVersion, liveRowVersion: liveVer }
          }
        );
      }
    }

    const writtenLines = [];
    const auditLogIds = [];

    for (const entry of targetDocIds) {
      if (entry.kind === 'update') {
        const u = entry.item;
        const master = masterByLineId.get(u.rateLineId) || {};
        const snap = snapMap.get(fsDocName(env, SUPPLIER_NET_V4_COLLECTION, entry.docId));
        const prevDoc = snap?.exists && snap.data ? snap.data : {};

        // STRICT INVARIANT: NEVER overwrite ctvPriceVnd!
        const nextDoc = {
          ...prevDoc,
          ...master,
          docId: entry.docId,
          dataEnv,
          supplierCode,
          supplierName,
          productId: u.productId,
          rateLineId: u.rateLineId,
          ctvPriceVnd: master.ctvPriceVnd !== undefined ? master.ctvPriceVnd : (prevDoc.ctvPriceVnd ?? null),
          netVnd: u.newNetVnd,
          note: u.newNote,
          commonSource: commonSource || prevDoc.commonSource || '',
          lastChannel: channel,
          lastExportToken: u.exportToken || exportToken || prevDoc.lastExportToken || '',
          rowVersion: u.newRowVersion,
          updatedBy: actor.email || '',
          updatedByName: actor.name || '',
          updatedByStaffId: actor.staffId || '',
          updatedAt: nowIso
        };

        tx.set(SUPPLIER_NET_V4_COLLECTION, entry.docId, nextDoc);
        writtenLines.push(nextDoc);

        const logId = cleanOpsDocId(
          `nlog__${dataEnv}__${supplierCode}__${u.rateLineId}__v${u.newRowVersion}__${nowMs}`,
          140
        );
        auditLogIds.push(logId);
        tx.set(SUPPLIER_NET_V4_LOGS_COLLECTION, logId, {
          logId,
          dataEnv,
          channel,
          actionType: 'update_net',
          supplierCode,
          supplierName,
          productId: u.productId,
          rateLineId: u.rateLineId,
          oldNetVnd: u.oldNetVnd,
          newNetVnd: u.newNetVnd,
          ctvPriceVnd: nextDoc.ctvPriceVnd,
          oldNote: u.oldNote,
          newNote: u.newNote,
          oldRowVersion: u.oldRowVersion,
          newRowVersion: u.newRowVersion,
          commonSource,
          exportToken: u.exportToken || exportToken || '',
          clientRequestId: clientRequestId || '',
          warnings: u.warnings || [],
          actorEmail: actor.email || '',
          actorName: actor.name || '',
          actorStaffId: actor.staffId || '',
          timestamp: nowIso
        });
      } else if (entry.kind === 'new_period') {
        const np = entry.item;
        const line = np.line;
        const nextDoc = {
          ...line,
          docId: entry.docId,
          dataEnv,
          supplierCode,
          supplierName,
          commonSource,
          lastChannel: channel,
          isCustomNetPeriod: true,
          rowVersion: 1,
          createdBy: actor.email || '',
          createdAt: nowIso,
          updatedBy: actor.email || '',
          updatedByName: actor.name || '',
          updatedByStaffId: actor.staffId || '',
          updatedAt: nowIso
        };
        tx.set(SUPPLIER_NET_V4_COLLECTION, entry.docId, nextDoc);
        writtenLines.push(nextDoc);

        const logId = cleanOpsDocId(
          `nlog__${dataEnv}__${supplierCode}__${line.rateLineId}__v1__${nowMs}`,
          140
        );
        auditLogIds.push(logId);
        tx.set(SUPPLIER_NET_V4_LOGS_COLLECTION, logId, {
          logId,
          dataEnv,
          channel,
          actionType: 'add_net_period',
          supplierCode,
          supplierName,
          productId: line.productId,
          rateLineId: line.rateLineId,
          oldNetVnd: null,
          newNetVnd: line.netVnd,
          ctvPriceVnd: line.ctvPriceVnd,
          oldNote: '',
          newNote: line.note || '',
          oldRowVersion: 0,
          newRowVersion: 1,
          netValidFrom: line.netValidFrom,
          netValidTo: line.netValidTo,
          commonSource,
          exportToken: '',
          clientRequestId: clientRequestId || '',
          warnings: np.warnings || [],
          actorEmail: actor.email || '',
          actorName: actor.name || '',
          actorStaffId: actor.staffId || '',
          timestamp: nowIso
        });
      }
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: channel === 'excel' ? 'net_v4_import_commit' : 'net_v4_save_direct',
      entityType: 'supplier_net_v4',
      entityId: `${dataEnv}__${supplierCode}`,
      dataEnv,
      detail: {
        supplierCode,
        channel,
        committedCount: writtenLines.length,
        auditLogCount: auditLogIds.length,
        commonSource,
        exportToken: exportToken || '',
        clientRequestId: clientRequestId || ''
      }
    });

    const summaryResponse = {
      schema: NET_IMPORT_V4_SCHEMA,
      dataEnv,
      channel,
      supplierCode,
      supplierName,
      committedCount: writtenLines.length,
      updatedLinesCount: validUpdates.length,
      addedPeriodsCount: validNewPeriods.length,
      auditLogIds,
      writtenLines,
      counts,
      warnings,
      writesFundLedger: false,
      writesCashVouchers: false,
      createdNewSupplier: false,
      createdNewProduct: false,
      mutatedCtvPrice: false,
      committedAt: nowIso
    };

    if (idemDocId) {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, idemDocId, {
        idemDocId,
        dataEnv,
        supplierCode,
        clientRequestId,
        action: channel === 'excel' ? 'net_v4_import_commit' : 'net_v4_save_direct',
        actorEmail: actor.email || '',
        createdAt: nowIso,
        response: summaryResponse
      });
    }

    return {
      ...summaryResponse,
      idempotentReplay: false
    };
  }, { fetcher });
}

async function handleNetV4List(env, saToken, actor, body, fetcher, corsHeaders) {
  const supCtx = await resolveNetV4SupplierContext(env, saToken, body, fetcher);
  if (!supCtx.ok) {
    return jsonResponse({ ok: false, error: supCtx.error, message: supCtx.message }, supCtx.status, corsHeaders);
  }
  if (!canManageSupplierNetV4(actor, { supplierCode: supCtx.supplierCode })) {
    return jsonResponse(
      {
        ok: false,
        error: 'NET_V4_FORBIDDEN',
        message: 'Chỉ Founder hoặc nhân sự Phòng Sản phẩm được cấp quyền K + AX (đúng phạm vi NCC) mới được xem và quản lý bảng giá NET NCC.'
      },
      403,
      corsHeaders
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const { lines } = await loadNetV4MasterLinesForSupplier(env, saToken, dataEnv, supCtx, body, fetcher);

  const searchQ = foldVi(body?.search || body?.q || '');
  const onlyWaitingNet = body?.onlyWaitingNet === true;
  const filtered = lines.filter((line) => {
    if (onlyWaitingNet && line.netVnd !== null) return false;
    if (searchQ) {
      const hay = foldVi(`${line.productDisplay} ${line.periodAudienceDisplay} ${line.roomName || ''} ${line.ticketName || ''} ${line.note || ''}`);
      if (!hay.includes(searchQ)) return false;
    }
    return true;
  });

  const waitingNetCount = lines.filter((l) => l.netVnd === null).length;
  const pricedNetCount = lines.length - waitingNetCount;
  const commonSource = sanitizeOpsText(
    lines.find((l) => l.commonSource)?.commonSource || supCtx.supplierDoc?.netCommonSource || '',
    200
  );

  return jsonResponse({
    ok: true,
    schema: NET_IMPORT_V4_SCHEMA,
    sheetName: NET_IMPORT_V4_SHEET_NAME,
    dataEnv,
    supplierCode: supCtx.supplierCode,
    supplierName: supCtx.supplierName,
    serviceType: supCtx.serviceType,
    commonSource,
    totalLines: lines.length,
    filteredCount: filtered.length,
    pricedNetCount,
    waitingNetCount,
    lines: filtered,
    rows: filtered
  }, 200, corsHeaders);
}

async function handleNetV4ExportPayload(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const supCtx = await resolveNetV4SupplierContext(env, saToken, body, fetcher);
  if (!supCtx.ok) {
    return jsonResponse({ ok: false, error: supCtx.error, message: supCtx.message }, supCtx.status, corsHeaders);
  }
  if (!canManageSupplierNetV4(actor, { supplierCode: supCtx.supplierCode })) {
    return jsonResponse(
      {
        ok: false,
        error: 'NET_V4_FORBIDDEN',
        message: 'Chỉ Founder hoặc nhân sự Phòng Sản phẩm được cấp quyền K + AX (đúng phạm vi NCC) mới được xuất mẫu Excel NET NCC.'
      },
      403,
      corsHeaders
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const { lines } = await loadNetV4MasterLinesForSupplier(env, saToken, dataEnv, supCtx, body, fetcher);
  const periodYear = Number(body?.periodYear) || 2027;
  const commonSource = sanitizeOpsText(
    body?.commonSource || lines.find((l) => l.commonSource)?.commonSource || '',
    200
  );
  const exportToken = buildNetV4ExportToken(supCtx.supplierCode, nowMs);

  const payload = buildNetV4ExportPayload({
    supplierCode: supCtx.supplierCode,
    supplierName: supCtx.supplierName,
    periodYear,
    commonSource,
    lines,
    exportToken,
    nowMs
  });

  // Record server-issued exportToken for strict import validation (skip write on read-only persona preview)
  if (!isPilotPersonaReadOnly(actor)) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(SUPPLIER_NET_V4_EXPORTS_COLLECTION, exportToken, {
        exportToken,
        schema: NET_IMPORT_V4_SCHEMA,
        dataEnv,
        supplierCode: supCtx.supplierCode,
        supplierName: supCtx.supplierName,
        periodYear: payload.periodYear,
        filename: payload.filename,
        rowCount: payload.rowCount,
        createdBy: actor.email || '',
        createdAt: payload.exportedAt
      });
    }, { fetcher });
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    ...payload
  }, 200, corsHeaders);
}

async function handleNetV4ImportPreview(env, saToken, actor, body, fetcher, corsHeaders) {
  const supCtx = await resolveNetV4SupplierContext(env, saToken, body, fetcher);
  if (!supCtx.ok) {
    return jsonResponse({ ok: false, error: supCtx.error, message: supCtx.message }, supCtx.status, corsHeaders);
  }
  if (!canManageSupplierNetV4(actor, { supplierCode: supCtx.supplierCode })) {
    return jsonResponse(
      {
        ok: false,
        error: 'NET_V4_FORBIDDEN',
        message: 'Chỉ Founder hoặc nhân sự Phòng Sản phẩm được cấp quyền K + AX (đúng phạm vi NCC) mới được kiểm tra nhập Excel NET.'
      },
      403,
      corsHeaders
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const [{ lines }, validExportTokens] = await Promise.all([
    loadNetV4MasterLinesForSupplier(env, saToken, dataEnv, supCtx, body, fetcher),
    loadValidNetV4ExportTokens(env, saToken, dataEnv, supCtx.supplierCode, fetcher)
  ]);

  const validation = validateNetV4ImportPayload({
    supplierCode: supCtx.supplierCode,
    masterLines: lines,
    validExportTokens,
    workbook: body?.workbook || null,
    sheetName: body?.sheetName || '',
    schemaMarker: body?.schemaMarker || body?.R3 || '',
    commonSource: body?.commonSource ?? body?.C3 ?? '',
    hasMacro: body?.hasMacro === true,
    fileName: body?.fileName || body?.filename || '',
    rows: Array.isArray(body?.rows) ? body.rows : null,
    availableSheets: Array.isArray(body?.availableSheets) ? body.availableSheets : null
  });

  return jsonResponse({
    ok: true,
    dryRun: true,
    dataEnv,
    ...validation
  }, 200, corsHeaders);
}

async function handleNetV4ImportCommit(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;

  const supCtx = await resolveNetV4SupplierContext(env, saToken, body, fetcher);
  if (!supCtx.ok) {
    return jsonResponse({ ok: false, error: supCtx.error, message: supCtx.message }, supCtx.status, corsHeaders);
  }
  if (!canManageSupplierNetV4(actor, { supplierCode: supCtx.supplierCode })) {
    return jsonResponse(
      {
        ok: false,
        error: 'NET_V4_FORBIDDEN',
        message: 'Chỉ Founder hoặc nhân sự Phòng Sản phẩm được cấp quyền K + AX (đúng phạm vi NCC) mới được xác nhận nhập Excel NET.'
      },
      403,
      corsHeaders
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const clientRequestId = cleanOpsDocId(body?.clientRequestId || body?.idempotencyKey || '', 96);

  // Fast-path idempotent replay check BEFORE rowVersion validation so exact retries succeed cleanly
  const idemDocId = buildNetV4IdempotencyDocId(dataEnv, supCtx.supplierCode, clientRequestId);
  if (idemDocId) {
    const existingIdem = await fsGetDoc(env, saToken, OPS_COLLECTIONS.IDEMPOTENCY, idemDocId, fetcher).catch(() => null);
    if (existingIdem?.data?.response) {
      return jsonResponse({
        ok: true,
        ...existingIdem.data.response,
        idempotentReplay: true
      }, 200, corsHeaders);
    }
  }

  const [{ lines }, validExportTokens] = await Promise.all([
    loadNetV4MasterLinesForSupplier(env, saToken, dataEnv, supCtx, body, fetcher),
    loadValidNetV4ExportTokens(env, saToken, dataEnv, supCtx.supplierCode, fetcher)
  ]);

  const validation = validateNetV4ImportPayload({
    supplierCode: supCtx.supplierCode,
    masterLines: lines,
    validExportTokens,
    workbook: body?.workbook || null,
    sheetName: body?.sheetName || '',
    schemaMarker: body?.schemaMarker || body?.R3 || '',
    commonSource: body?.commonSource ?? body?.C3 ?? '',
    hasMacro: body?.hasMacro === true,
    fileName: body?.fileName || body?.filename || '',
    rows: Array.isArray(body?.rows) ? body.rows : null,
    availableSheets: Array.isArray(body?.availableSheets) ? body.availableSheets : null
  });

  // ZERO PARTIAL SILENT WRITE: block entire commit if ANY error or CTV tamper exists!
  if (validation.errorCount > 0 || validation.ctvModifiedCount > 0) {
    return jsonResponse({
      ok: false,
      error: 'NET_IMPORT_HAS_ERRORS',
      message: 'File nhập NET còn lỗi hoặc Giá CTV bị sửa — chặn lưu toàn bộ (0 dòng được ghi).',
      dataEnv,
      ...validation
    }, 400, corsHeaders);
  }

  if (validation.validCount === 0) {
    return jsonResponse({
      ok: true,
      dataEnv,
      channel: 'excel',
      supplierCode: supCtx.supplierCode,
      committedCount: 0,
      idempotentReplay: false,
      writesFundLedger: false,
      writesCashVouchers: false,
      ...validation
    }, 200, corsHeaders);
  }

  const masterByLineId = new Map(lines.map((l) => [l.rateLineId, l]));
  const firstToken = validation.validUpdates[0]?.exportToken || '';
  const txRes = await commitNetV4UpdatesInTx(env, saToken, actor, {
    dataEnv,
    supplierCode: supCtx.supplierCode,
    supplierName: supCtx.supplierName,
    channel: 'excel',
    commonSource: validation.commonSource,
    clientRequestId,
    exportToken: firstToken,
    masterByLineId,
    validUpdates: validation.validUpdates,
    validNewPeriods: [],
    counts: validation.counts,
    warnings: validation.warnings,
    nowMs
  }, fetcher);

  return jsonResponse({
    ok: true,
    ...txRes,
    previewRows: validation.previewRows
  }, 200, corsHeaders);
}

async function handleNetV4SaveDirect(env, saToken, actor, body, nowMs, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;

  const supCtx = await resolveNetV4SupplierContext(env, saToken, body, fetcher);
  if (!supCtx.ok) {
    return jsonResponse({ ok: false, error: supCtx.error, message: supCtx.message }, supCtx.status, corsHeaders);
  }
  if (!canManageSupplierNetV4(actor, { supplierCode: supCtx.supplierCode })) {
    return jsonResponse(
      {
        ok: false,
        error: 'NET_V4_FORBIDDEN',
        message: 'Chỉ Founder hoặc nhân sự Phòng Sản phẩm được cấp quyền K + AX (đúng phạm vi NCC) mới được lưu bảng NET trực tiếp.'
      },
      403,
      corsHeaders
    );
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const clientRequestId = cleanOpsDocId(body?.clientRequestId || body?.idempotencyKey || '', 96);

  const idemDocId = buildNetV4IdempotencyDocId(dataEnv, supCtx.supplierCode, clientRequestId);
  if (idemDocId) {
    const existingIdem = await fsGetDoc(env, saToken, OPS_COLLECTIONS.IDEMPOTENCY, idemDocId, fetcher).catch(() => null);
    if (existingIdem?.data?.response) {
      return jsonResponse({
        ok: true,
        ...existingIdem.data.response,
        idempotentReplay: true
      }, 200, corsHeaders);
    }
  }

  const { lines } = await loadNetV4MasterLinesForSupplier(env, saToken, dataEnv, supCtx, body, fetcher);
  const rawChanges = Array.isArray(body?.changes) ? body.changes : (Array.isArray(body?.rows) ? body.rows : []);
  const rawNewPeriods = Array.isArray(body?.newPeriods) ? body.newPeriods : [];

  const validation = validateDirectNetV4Changes({
    supplierCode: supCtx.supplierCode,
    masterLines: lines,
    changes: rawChanges,
    newPeriods: rawNewPeriods,
    commonSource: body?.commonSource ?? ''
  });

  if (validation.errorCount > 0 || validation.ctvModifiedCount > 0) {
    const hasOverlap = validation.errors.some((e) => e.code === 'NET_PERIOD_OVERLAP');
    return jsonResponse({
      ok: false,
      error: hasOverlap ? 'NET_PERIOD_OVERLAP' : 'NET_IMPORT_HAS_ERRORS',
      message: validation.errors[0]?.message || 'Dữ liệu nhập NET còn lỗi — chặn lưu toàn bộ.',
      dataEnv,
      ...validation
    }, 400, corsHeaders);
  }

  if (body?.dryRun === true || body?.previewOnly === true) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      dataEnv,
      ...validation
    }, 200, corsHeaders);
  }

  if (validation.validCount === 0) {
    return jsonResponse({
      ok: true,
      dataEnv,
      channel: 'direct',
      supplierCode: supCtx.supplierCode,
      committedCount: 0,
      idempotentReplay: false,
      writesFundLedger: false,
      writesCashVouchers: false,
      ...validation
    }, 200, corsHeaders);
  }

  const masterByLineId = new Map(lines.map((l) => [l.rateLineId, l]));
  const txRes = await commitNetV4UpdatesInTx(env, saToken, actor, {
    dataEnv,
    supplierCode: supCtx.supplierCode,
    supplierName: supCtx.supplierName,
    channel: 'direct',
    commonSource: validation.commonSource,
    clientRequestId,
    exportToken: '',
    masterByLineId,
    validUpdates: validation.validUpdates,
    validNewPeriods: validation.validNewPeriods,
    counts: validation.counts,
    warnings: validation.warnings,
    nowMs
  }, fetcher);

  return jsonResponse({
    ok: true,
    ...txRes,
    previewRows: validation.previewRows
  }, 200, corsHeaders);
}

async function handleOrderLookupTicketNet(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canLookupOrderNetForSales(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'ORDER_NET_LOOKUP_FORBIDDEN',
        message: 'Tài khoản không có quyền tra cứu giá CTV & NET trong luồng tạo đơn.'
      },
      403,
      corsHeaders
    );
  }

  const supCtx = await resolveNetV4SupplierContext(env, saToken, body, fetcher);
  if (!supCtx.ok) {
    return jsonResponse({ ok: false, error: supCtx.error, message: supCtx.message }, supCtx.status, corsHeaders);
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const { lines } = await loadNetV4MasterLinesForSupplier(
    env,
    saToken,
    dataEnv,
    { ...supCtx, serviceType: 'ticket' },
    body,
    fetcher
  );

  const result = lookupOrderTicketPricingNet({
    supplierCode: supCtx.supplierCode,
    attractionId: body?.attractionId || '',
    attractionName: body?.attractionName || '',
    useDate: body?.useDate || '',
    guestCounts: body?.guestCounts || {},
    market: body?.market || '',
    lines
  });

  return jsonResponse({
    ok: true,
    dataEnv,
    supplierName: supCtx.supplierName,
    ...result
  }, 200, corsHeaders);
}

async function handleOrderLookupHotelNet(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canLookupOrderNetForSales(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'ORDER_NET_LOOKUP_FORBIDDEN',
        message: 'Tài khoản không có quyền tra cứu giá CTV & NET khách sạn trong luồng tạo đơn.'
      },
      403,
      corsHeaders
    );
  }

  const supCtx = await resolveNetV4SupplierContext(env, saToken, body, fetcher);
  if (!supCtx.ok) {
    return jsonResponse({ ok: false, error: supCtx.error, message: supCtx.message }, supCtx.status, corsHeaders);
  }

  const dataEnv = await resolveSupplierFundEnv(env, saToken, body, fetcher);
  const { lines } = await loadNetV4MasterLinesForSupplier(
    env,
    saToken,
    dataEnv,
    { ...supCtx, serviceType: 'hotel' },
    body,
    fetcher
  );

  const result = lookupOrderHotelPricingNet({
    supplierCode: supCtx.supplierCode,
    checkIn: body?.checkIn || '',
    checkOut: body?.checkOut || '',
    roomsCount: body?.roomsCount ?? 1,
    adults: body?.adults ?? 2,
    children: body?.children ?? 0,
    market: body?.market || '',
    lines
  });

  return jsonResponse({
    ok: true,
    dataEnv,
    supplierName: supCtx.supplierName,
    ...result
  }, 200, corsHeaders);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const nowMs = Number(context.nowMs || Date.now());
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

  const action = String(body?.action || '').trim().toLowerCase();

  // Trusted Google Apps Script Bridge authentication (X-TT-Bridge-Secret) for real-time onEdit/onChange Nguon Hang auto-sync
  const bridgeSecretHdr = String(request.headers.get('X-TT-Bridge-Secret') || request.headers.get('x-tt-bridge-secret') || '').trim();
  const expectedBridgeSecret = String(env?.TT_BRIDGE_HMAC_SECRET || env?.R2_BRIDGE_SECRET || '').trim();
  const BRIDGE_AUTO_SYNC_ACTIONS = new Set([
    'sync_supplier_emails_from_sheet',
    'sync_email_ncc_from_sheet',
    'sync_supplier_phones_from_sheet',
    'sync_ks_toan_quoc_col_s',
    'build_unpriced_suppliers_sheet_payload',
    'build_unpriced_sheet_payload',
    'sync_commit_sheet_to_web',
    'sync_commit_voucher_top_acc_sheet'
  ]);
  const isBridgeAutoSync = Boolean(
    BRIDGE_AUTO_SYNC_ACTIONS.has(action)
    && bridgeSecretHdr
    && expectedBridgeSecret
    && timingSafeEqualStr(bridgeSecretHdr, expectedBridgeSecret)
  );

  let auth;
  if (isBridgeAutoSync) {
    let saToken;
    try {
      saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    } catch {
      return jsonResponse({ ok: false, error: 'EDGE_SA_NOT_CONFIGURED' }, 503, corsHeaders);
    }
    auth = {
      ok: true,
      saToken,
      actor: {
        uid: 'system:sheet_bridge',
        email: 'system:sheet_bridge',
        name: 'Google Sheet Auto-Sync Bridge',
        staffRole: 'super_admin',
        isSuperAdmin: true
      }
    };
  } else {
    auth = await resolveOpsActor(request, env, fetcher);
    if (!auth.ok) {
      const headers = auth.clearCookieHeader
        ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader }
        : corsHeaders;
      return jsonResponse({ ok: false, error: auth.error, message: auth.message }, auth.status, headers);
    }
  }

  try {
    await assertNoForbiddenPriceSheet(body);

    if (action === 'list_supplier_funds') {
      return await handleListSupplierFunds(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'topup_supplier_fund') {
      return await handleTopupSupplierFund(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'allocate_supplier_fund') {
      return await handleAllocateSupplierFund(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'verify_supplier_fund_bank') {
      return await handleVerifySupplierFundBank(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'list_supplier_vouchers') {
      return await handleListSupplierVouchers(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'import_supplier_vouchers') {
      return await handleImportSupplierVouchers(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'hold_supplier_voucher') {
      return await handleHoldSupplierVoucher(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'extend_supplier_voucher_hold') {
      return await handleExtendSupplierVoucherHold(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'release_supplier_voucher_hold') {
      return await handleReleaseSupplierVoucherHold(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'issue_supplier_voucher') {
      return await handleIssueSupplierVoucher(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'review_cancelled_supplier_voucher') {
      return await handleReviewCancelledSupplierVoucher(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'list_supplier_products') {
      return await handleListSupplierProducts(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'upsert_supplier_product') {
      return await handleUpsertSupplierProduct(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'delete_supplier_product') {
      return await handleDeleteSupplierProduct(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'list_commit_pool_contracts') {
      return await handleListCommitPoolContracts(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'save_commit_pool_contract') {
      return await handleSaveCommitPoolContract(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'record_commit_pool_contribution') {
      return await handleRecordCommitPoolContribution(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'preview_supplier_fund_sheet_sync') {
      return await handlePreviewSupplierFundSheetSync(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'list_supplier_credits') {
      return await handleListSupplierCredits(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'create_supplier_credit') {
      return await handleCreateSupplierCredit(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'propose_supplier_credit_offset') {
      return await handleProposeSupplierCreditOffset(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'approve_supplier_credit_offset') {
      return await handleApproveSupplierCreditOffset(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'sync_supplier_credits_sheet_2027') {
      return await handleSyncSupplierCreditsSheet2027(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'list' || action === 'list_suppliers') {
      return await handleList(env, auth.saToken, body, fetcher, corsHeaders, nowMs);
    }
    if (action === 'get_supplier') {
      return await handleGetSupplier(env, auth.saToken, body, fetcher, corsHeaders);
    }
    if (action === 'export_prefix_audit') {
      return await handleExportPrefixAudit(env, auth.saToken, body, fetcher, corsHeaders);
    }
    if (action === 'preview_4tab_sheet_sync') {
      return await handleSync4TabSheet(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, { forceDryRun: true });
    }
    if (action === 'sync_4tab_sheet') {
      return await handleSync4TabSheet(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, { forceDryRun: false });
    }
    if (action === 'preview_11blocks_sheet_sync') {
      return await handlePreview11BlocksSheetSync(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'export_full_directory_t30') {
      return await handleExportFullDirectoryT30(env, auth.saToken, body, fetcher, corsHeaders);
    }
    if (action === 'refresh_supplier_price_audit') {
      return await handleRefreshSupplierPriceAudit(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'preview_short_code_mapping') {
      return await handlePreviewShortCodeMapping(env, auth.saToken, body, fetcher, corsHeaders);
    }
    if (action === 'assign_short_codes_v6826') {
      return await handleAssignShortCodesV6826(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'build_nguon_hang_live_sync_payload') {
      return await handleBuildNguonHangLiveSyncPayload(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'build_unpriced_suppliers_sheet_payload' || action === 'build_unpriced_sheet_payload') {
      return await handleBuildUnpricedSuppliersSheetPayload(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'seed_facilities') {
      return await handleSeedFacilities(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'create' || action === 'create_supplier') {
      return await handleCreateSupplier(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'update') {
      return await handleUpdateSupplier(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'delete' || action === 'delete_supplier') {
      return await handleDeleteSupplier(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'resolve_ambiguous') {
      return await handleResolveAmbiguous(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'migrate_codes_v684') {
      return await handleMigrateCodesV684(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'import_pilot_emails') {
      return await handleImportPilotEmails(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'export_facility_mapping') {
      return await handleExportFacilityMapping(env, auth.saToken, body, fetcher, corsHeaders);
    }
    if (action === 'import_integrated_emails') {
      return await handleImportIntegratedEmails(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'sync_supplier_emails_from_sheet') {
      return await handleSyncSupplierEmailsFromSheet(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'get_commit_board') {
      return await handleGetCommitBoard(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'get_commit_2027_board') {
      return await handleGetCommit2027Board(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, context.waitUntil);
    }
    if (action === 'map_commit_2027_product') {
      return await handleMapCommit2027Product(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'preview_commit_2027_mapping') {
      return await handlePreviewCommit2027Mapping(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'sync_commit_2027_from_sheet') {
      return await handleSyncCommit2027FromSheet(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'approve_commit_2027_mapping') {
      return await handleApproveCommit2027Mapping(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'auto_link_catalog_hotels') {
      return await handleAutoLinkCatalogHotels(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'sync_catalog_to_suppliers_pilot') {
      return await handleSyncCatalogToSuppliersPilot(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'preview_service_suppliers_sync') {
      return await handleServiceSuppliersTwoWaySync(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, { forceDryRun: true });
    }
    if (action === 'sync_service_suppliers_two_way') {
      return await handleServiceSuppliersTwoWaySync(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, { forceDryRun: false });
    }
    if (action === 'sync_commit_voucher_top_acc_sheet' || action === 'sync_commit_sheet_to_web') {
      return await handleSyncCommitVoucherTopAccSheet(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'sync_supplier_phones_from_sheet') {
      return await handleSyncSupplierPhonesFromSheet(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'find_ks_toan_quoc_uncoded_matches') {
      return await handleFindKsToanQuocUncodedMatches(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'sync_ks_toan_quoc_col_s') {
      return await handleSyncKsToanQuocColS(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'dry_run_sync_ks_toan_quoc') {
      return await handleSyncKsToanQuocByIdWeb(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, { forceDryRun: true });
    }
    if (action === 'sync_ks_toan_quoc_by_id_web' || action === 'sync_ks_toan_quoc_id_web') {
      return await handleSyncKsToanQuocByIdWeb(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, { forceDryRun: false });
    }
    if (action === 'sync_email_ncc_from_sheet') {
      return await handleSyncEmailNccFromSheet(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, context.edgeCache || null);
    }
    if (action === 'get_pricing_email_audit') {
      return await handleGetPricingEmailAudit(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'get_tingee_topup_ledger') {
      return await handleGetTingeeTopupLedger(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'reconcile_tingee_topup_sheet') {
      return await handleReconcileTingeeTopupSheet(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'upsert_tingee_topup_entry') {
      return await handleUpsertTingeeTopupEntry(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'preview_supplier_credits_opening_sheet') {
      return await handlePreviewSupplierCreditsOpeningSheet(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'preview_commit_2027_opening_snapshot') {
      return await handlePreviewCommit2027OpeningSnapshot(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'import_commit_2027_opening_snapshot') {
      return await handleImportCommit2027OpeningSnapshot(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'save_commit_2027_opening_manual') {
      return await handleSaveCommit2027OpeningManual(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'adjust_commit_2027_opening_delta') {
      return await handleAdjustCommit2027OpeningDelta(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'net_v4_list') {
      return await handleNetV4List(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'net_v4_save_direct') {
      return await handleNetV4SaveDirect(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'net_v4_export_payload') {
      return await handleNetV4ExportPayload(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'net_v4_import_preview') {
      return await handleNetV4ImportPreview(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'net_v4_import_commit') {
      return await handleNetV4ImportCommit(env, auth.saToken, auth.actor, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'order_lookup_ticket_net') {
      return await handleOrderLookupTicketNet(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'order_lookup_hotel_net') {
      return await handleOrderLookupHotelNet(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'upsert_commit') {
      return await handleUpsertCommit(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'approve_commit') {
      return await handleApproveCommit(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const extra = (err?.payload && typeof err.payload === 'object') ? err.payload : {};
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR', ...extra },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
