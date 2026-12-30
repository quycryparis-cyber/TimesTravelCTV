/**
 * Times Travel CTV v6.11.18 (Thẻ 30 — T30-M07: Mục 01, 02, 09)
 * Pure 0-Token Engine for:
 *  1. 7 Ticket/Service Suppliers 2-Way Sync ("NCC DỊCH VỤ" gid=2026122731 & "EMAIL NHÀ CUNG CẤP" gid=2026122007)
 *     on File Nguồn Hàng (1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20), read by gid + column headers.
 *  2. Pilot exclusion from real 335 supplier directory statistics & accurate dry-run matching.
 *  3. Public 3-Group Membership Projection (commit / voucher / top_account) to portal_public/supplier_memberships
 *     + portal_public/stamp invalidation without exposing NET / funds / internal emails.
 *  4. M06 Pricing & Booking Email Audit (missing_price / expired_price / pending_tech_mapping,
 *     excluding non-hotel & no-price-needed suppliers, anti-false-positive old-header check,
 *     strict E/F/G email separation, and 333 vs 335 independent scope explanation).
 *
 * Zero emojis, zero external CDNs, zero network calls.
 */

import {
  canonicalizeSupplierEmailStatus,
  cleanOpsDocId,
  getVnDateParts,
  isAutoFillEligibleSupplierEmailStatus,
  isDisallowedSupplierBookingEmail,
  normalizeCatalogMatchName,
  normalizeSupplierFundGroupsV6820,
  sanitizeOpsText,
  sanitizeSupplierBookingToAndCc,
  SUPPLIER_MASTER_LIVE_SHEET_ID,
  SUPPLIER_PUBLIC_COMMIT_VOUCHER_GROUPS
} from './opsSchema.js';
import {
  RECONCILE_2027_SHEET_ID,
  TOPUP_SHEET_GIDS,
  isPaymentServiceOnlySupplier
} from './tingeeTopupEngine.js';

/* ============================================================================
 * 1. CONSTANTS & CANONICAL 7 TICKET SUPPLIERS (CHỐT 22:10 & 22:14-22:16)
 * ============================================================================ */

export const SERVICE_SUPPLIER_MASTER_SHEET_ID = SUPPLIER_MASTER_LIVE_SHEET_ID || '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';

export const SERVICE_SUPPLIERS_TAB_SPEC = Object.freeze({
  spreadsheetId: SERVICE_SUPPLIER_MASTER_SHEET_ID,
  nccDichVu: Object.freeze({
    key: 'ncc_dich_vu',
    title: 'NCC DỊCH VỤ',
    gid: 2026122731,
    headerRow: 3,
    dataStartRow: 4,
    initialRowRange: Object.freeze([4, 10]),
    excludeFromKsToanQuoc: true,
    columns: Object.freeze({
      A: 'supplierCode',
      B: 'supplierName',
      C: 'serviceType',
      D: 'productScope',
      E: 'fundMode',
      F: 'reconcileLink',
      G: 'syncStatus',
      H: 'businessNote',
      I: 'supplierId'
    })
  }),
  emailNcc: Object.freeze({
    key: 'email_ncc',
    title: 'EMAIL NHÀ CUNG CẤP',
    gid: 2026122007,
    headerRow: 3,
    dataStartRow: 4,
    service7RowRange: Object.freeze([339, 345]),
    ignoredReferenceCols: Object.freeze(['J', 'K', 'L']),
    columns: Object.freeze({
      A: 'supplierCode',
      B: 'supplierName',
      C: 'serviceType',
      D: 'region',
      E: 'bookingEmail',
      F: 'bookingCcEmails',
      G: 'emailVerifiedStatus',
      H: 'ttksId',
      I: 'supplierId'
    })
  })
});

export const CANONICAL_7_TICKET_SUPPLIERS = Object.freeze([
  Object.freeze({
    key: 'AG29',
    name: 'AG29',
    serviceType: 'flight',
    serviceTypeVi: 'Vé máy bay',
    productScope: 'Vé máy bay',
    fundMode: 'Quỹ ĐỐI SOÁT AG',
    hasTopup: true,
    reconcileSheetId: RECONCILE_2027_SHEET_ID,
    reconcileTab: 'ĐỐI SOÁT AG',
    reconcileGid: TOPUP_SHEET_GIDS.AG29,
    defaultNccRow: 4,
    defaultEmailRow: 339,
    excludeFromKsToanQuoc: true
  }),
  Object.freeze({
    key: 'VMB_EASY',
    name: 'VMB Easy',
    serviceType: 'flight',
    serviceTypeVi: 'Vé máy bay',
    productScope: 'Vé máy bay',
    fundMode: 'Công nợ riêng',
    hasTopup: false,
    reconcileSheetId: '',
    reconcileTab: '',
    reconcileGid: null,
    defaultNccRow: 5,
    defaultEmailRow: 340,
    excludeFromKsToanQuoc: true
  }),
  Object.freeze({
    key: 'VMB_NGUON_KHAC',
    name: 'VMB nguồn khác',
    serviceType: 'flight',
    serviceTypeVi: 'Vé máy bay',
    productScope: 'Vé máy bay',
    fundMode: 'Công nợ riêng',
    hasTopup: false,
    reconcileSheetId: '',
    reconcileTab: '',
    reconcileGid: null,
    defaultNccRow: 6,
    defaultEmailRow: 341,
    excludeFromKsToanQuoc: true
  }),
  Object.freeze({
    key: 'KKDAY',
    name: 'KKDAY',
    serviceType: 'ticket',
    serviceTypeVi: 'Vé tham quan',
    productScope: 'Vé tham quan',
    fundMode: 'Quỹ ĐỐI SOÁT KK',
    hasTopup: true,
    reconcileSheetId: RECONCILE_2027_SHEET_ID,
    reconcileTab: 'ĐỐI SOÁT KK',
    reconcileGid: TOPUP_SHEET_GIDS.KKDAY,
    defaultNccRow: 7,
    defaultEmailRow: 342,
    excludeFromKsToanQuoc: true
  }),
  Object.freeze({
    key: 'KY_UC_HOI_AN',
    name: 'Ký ức Hội An',
    serviceType: 'ticket',
    serviceTypeVi: 'Vé tham quan',
    productScope: 'Vé tham quan',
    fundMode: 'Công nợ riêng',
    hasTopup: false,
    reconcileSheetId: '',
    reconcileTab: '',
    reconcileGid: null,
    defaultNccRow: 8,
    defaultEmailRow: 343,
    excludeFromKsToanQuoc: true
  }),
  Object.freeze({
    key: 'NUI_THAN_TAI',
    name: 'Núi Thần Tài',
    serviceType: 'ticket',
    serviceTypeVi: 'Vé tham quan',
    productScope: 'Vé tham quan',
    fundMode: 'Công nợ riêng',
    hasTopup: false,
    reconcileSheetId: '',
    reconcileTab: '',
    reconcileGid: null,
    defaultNccRow: 9,
    defaultEmailRow: 344,
    excludeFromKsToanQuoc: true
  }),
  Object.freeze({
    key: 'VE_TONG_HOP',
    name: 'Vé Tổng Hợp',
    serviceType: 'ticket',
    serviceTypeVi: 'Vé tham quan',
    productScope: 'Vé tham quan',
    fundMode: 'Công nợ riêng',
    hasTopup: false,
    reconcileSheetId: '',
    reconcileTab: '',
    reconcileGid: null,
    defaultNccRow: 10,
    defaultEmailRow: 345,
    excludeFromKsToanQuoc: true
  })
]);

export const PUBLIC_SUPPLIER_MEMBERSHIP_DOC_ID = 'supplier_memberships';
export const PUBLIC_FUND_GROUP_KEYS = Object.freeze([...SUPPLIER_PUBLIC_COMMIT_VOUCHER_GROUPS]);
export const REAL_SCOPE_BASELINES = Object.freeze({
  ctvCatalogHotels: 333,
  realOpsSuppliers: 335,
  pilotExcluded: 5,
  pendingTicketSuppliers: 7
});

const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const INTERNAL_COMPANY_EMAIL_DOMAIN_RE = /@timestravel\.vn$/i;
const SENSITIVE_PUBLIC_KEYS = Object.freeze([
  'bookingEmail',
  'bookingCcEmails',
  'bankInfo',
  'bankAccountNumber',
  'phone',
  'phoneRawText',
  'commitContactPhone',
  'secondaryContactPhone',
  'phoneNeedsReview',
  'phoneReviewReason',
  'phoneSource',
  'phoneSyncedAt',
  'contentOwner',
  'contentOwnerRaw',
  'contentOwnerStaffId',
  'contentOwnerName',
  'contentOwnerStatus',
  'contentOwnerStaffStatus',
  'contentOwnerLabel',
  'contentOwnerWarning',
  'contentOwnerSyncedAt',
  'contactName',
  'paymentTerms',
  'defaultNetVnd',
  'netPrice',
  'netRate',
  'unitNet',
  'fundBalance',
  'fundBalanceVnd',
  'openingVnd',
  'remainingVnd',
  'closingBalanceVnd',
  'notes',
  'updatedBy',
  'createdBy',
  'emailVerifiedBy'
]);

const CANONICAL_7_NAME_FOLD_SET = new Set(
  CANONICAL_7_TICKET_SUPPLIERS.map((s) => foldVi(s.name))
);

/* ============================================================================
 * 2. PURE STRING / DATE / EMAIL / CLASSIFICATION HELPERS
 * ============================================================================ */

function foldVi(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeIsoDateStrict(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—') return '';
  const mIso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (mIso) {
    const y = Number(mIso[1]);
    const mo = Number(mIso[2]);
    const d = Number(mIso[3]);
    if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  const mVi = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (mVi) {
    const d = Number(mVi[1]);
    const mo = Number(mVi[2]);
    const y = Number(mVi[3]);
    if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

function normalizeEmailStrict(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  if (!s || /[,;\s]/.test(s)) return '';
  return STRICT_EMAIL_RE.test(s) ? s : '';
}

export function isInternalCompanyEmail(email = '') {
  const clean = normalizeEmailStrict(email);
  if (!clean) return false;
  return INTERNAL_COMPANY_EMAIL_DOMAIN_RE.test(clean);
}

export function isExactVerifiedEmailStatus(rawStatus = '') {
  return isAutoFillEligibleSupplierEmailStatus(rawStatus);
}

export function normalizeServiceSupplierType(raw = '', fallback = 'ticket') {
  const f = foldVi(raw);
  if (!f) return fallback;
  if (f === 'flight' || f === 'mb' || f === 'vmb' || f.includes('ve may bay') || f.includes('may bay') || f.includes('hang khong')) {
    return 'flight';
  }
  if (f === 'ticket' || f === 've' || f.includes('ve tham quan') || f.includes('tham quan') || f.includes('vui choi') || f.includes('ve ')) {
    return 'ticket';
  }
  if (f === 'hotel' || f === 'ks' || f.includes('khach san') || f.includes('resort') || f.includes('villa')) {
    return 'hotel';
  }
  if (f === 'car' || f === 'vehicle' || f === 'xe' || f.includes('nha xe') || f.includes('hang xe') || f.includes('van chuyen')) {
    return 'car';
  }
  if (f === 'restaurant' || f === 'nha hang' || f.includes('nha hang') || f.includes('am thuc')) {
    return 'restaurant';
  }
  if (f === 'landtour' || f === 'tour' || f === 'lt' || f.includes('landtour') || f.includes('tour')) {
    return 'landtour';
  }
  return fallback;
}

export function buildNameTypeKey(name = '', serviceType = '') {
  const normName = normalizeCatalogMatchName(name) || foldVi(name);
  const normType = normalizeServiceSupplierType(serviceType, 'other');
  if (!normName) return '';
  return `${normType}::${normName}`;
}

export function buildServiceSupplierRequestId(name = '', serviceType = '', rowNumber = 0) {
  const normType = normalizeServiceSupplierType(serviceType, 'ticket');
  const slug = foldVi(name).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
  const base = slug || `row_${rowNumber || 0}`;
  return cleanOpsDocId(`svcreq_${normType}_${base}`, 96);
}

export function buildImmutableServiceSupplierId(supplierCode = '', name = '', serviceType = '') {
  const code = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 32).toLowerCase();
  const normType = normalizeServiceSupplierType(serviceType, 'ticket');
  const slug = foldVi(name).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
  return cleanOpsDocId(`svc_${normType}_${code || slug || 'ncc'}`, 80);
}

/**
 * RBAC: ONLY Founder / Admin / Product (SP) with BR permission can approve/sync/mutate
 * service suppliers. Strictly blocks Sales (403), CTV, and read-only personas.
 */
export function canActorManageServiceSuppliersSync(actor = null) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.active === false) return false;
  if (actor.pilotPersonaReadOnly === true || actor.isReadOnlyPreview === true || actor.isPersonaPreview === true) {
    return false;
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv' || role === 'collaborator') return false;

  const hasExplicitBr = Boolean(
    actor.permissions?.BR === true
    || actor.permissions?.br === true
    || actor.permissions?.ops_suppliers_br === true
    || (Array.isArray(actor.permissionCodes) && actor.permissionCodes.some((c) => String(c || '').toUpperCase() === 'BR'))
  );
  if (hasExplicitBr) return true;

  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || actor.isAdmin === true
    || actor.isProduct === true
    || ['super_admin', 'founder', 'admin', 'director', 'agm', 'product', 'ops_product'].includes(role)
  );
}

/**
 * Identify Pilot / test supplier profiles to exclude from real 335 catalog statistics.
 */
export function isPilotSupplierRecord(supplier = null) {
  if (!supplier || typeof supplier !== 'object') return false;
  if (supplier.isPilot === true || supplier.isPilotProfile === true || supplier.pilotOnly === true || supplier.isTest === true || supplier.isTestRecord === true) {
    return true;
  }
  const codes = [
    supplier.supplierCode,
    supplier.shortSupplierCode,
    supplier.code,
    supplier.id
  ].map((c) => String(c || '').trim().toUpperCase()).filter(Boolean);
  if (codes.some((c) => /^KS9\d{3}$/i.test(c) || /^(?:PILOT|TEST)[-_]?\d*/i.test(c))) return true;
  const nameFold = foldVi(supplier.name || supplier.supplierName || '');
  if (
    nameFold.includes('[pilot]')
    || nameFold.startsWith('pilot ')
    || nameFold.startsWith('pilot-')
    || nameFold.includes('ho so pilot')
    || nameFold.includes('ncc pilot')
    || nameFold.includes('test pilot')
  ) {
    return true;
  }
  const srcStr = String(supplier.source || '').trim().toLowerCase();
  // Real CTV Catalog hotels synced via pilot_catalog_sync (e.g. KS0001..KS0007) are real Live suppliers, NEVER Pilot dummies.
  if (srcStr === 'pilot_catalog_sync' && Boolean(String(supplier.facilityId || supplier.catalogHotelId || '').trim())) {
    return false;
  }
  if (srcStr === 'pilot_seed' || srcStr === 'pilot_test' || srcStr.startsWith('pilot_')) return true;
  const envStr = String(supplier.dataEnv || supplier.environment || '').trim().toLowerCase();
  if ((envStr === 'pilot' || envStr === 'test' || envStr === 'sandbox') && supplier.allowInLiveDirectory !== true) return true;
  return false;
}

/**
 * Identify whether a supplier belongs to the 7 Ticket/Service Suppliers (never placed in KS TOÀN QUỐC).
 */
export function isTicketServiceSupplierRecord(supplier = null) {
  if (!supplier || typeof supplier !== 'object') return false;
  if (supplier.isServiceTicketSupplier === true || supplier.excludeFromKsToanQuoc === true) return true;
  const nameFold = foldVi(supplier.name || supplier.supplierName || '');
  if (nameFold && CANONICAL_7_NAME_FOLD_SET.has(nameFold)) return true;
  const svcType = normalizeServiceSupplierType(supplier.serviceType || '', 'other');
  if (svcType === 'flight' || svcType === 'ticket') return true;
  return false;
}

/**
 * Determine whether a supplier should be excluded from KS (Hotel) Price Sheet audit.
 * Excludes: Pilot, explicit noPriceNeeded, Tingee/payment-service-only, flight (AG29, VMB Easy, VMB nguồn khác),
 * car/vehicle (hãng xe), restaurant (nhà hàng without hotel price sheet), and non-hotel ticket suppliers.
 */
export function isNoHotelPriceSheetRequiredSupplier(supplier = null) {
  if (!supplier || typeof supplier !== 'object') {
    return { excluded: true, reason: 'INVALID_RECORD' };
  }
  if (isPilotSupplierRecord(supplier)) {
    return { excluded: true, reason: 'PILOT_PROFILE' };
  }
  if (supplier.noPriceNeeded === true || String(supplier.priceSheetStatus || '').toUpperCase() === 'NO_PRICE_NEEDED') {
    return { excluded: true, reason: 'EXPLICIT_NO_PRICE_NEEDED' };
  }
  if (isPaymentServiceOnlySupplier(supplier)) {
    return { excluded: true, reason: 'PAYMENT_SERVICE_ONLY' };
  }
  const nameFold = foldVi(supplier.name || supplier.supplierName || '');
  const codeUpper = String(supplier.supplierCode || supplier.code || '').trim().toUpperCase();
  if (
    codeUpper === 'AG29'
    || codeUpper === 'TINGEE'
    || nameFold === 'ag29'
    || nameFold === 'vmb easy'
    || nameFold === 'vmb nguon khac'
    || nameFold.includes('tingee')
  ) {
    return { excluded: true, reason: 'NON_HOTEL_SERVICE_SUPPLIER' };
  }
  const svcType = normalizeServiceSupplierType(supplier.serviceType || 'hotel', 'hotel');
  if (svcType === 'flight') {
    return { excluded: true, reason: 'FLIGHT_SUPPLIER_NO_HOTEL_PRICE' };
  }
  if (svcType === 'car') {
    return { excluded: true, reason: 'VEHICLE_SUPPLIER_NO_HOTEL_PRICE' };
  }
  if (svcType === 'restaurant') {
    return { excluded: true, reason: 'RESTAURANT_NO_HOTEL_PRICE' };
  }
  if (svcType === 'ticket' && supplier.requiresHotelPriceSheet !== true) {
    return { excluded: true, reason: 'TICKET_SUPPLIER_NO_HOTEL_PRICE' };
  }
  if (svcType === 'other' && supplier.requiresHotelPriceSheet !== true) {
    return { excluded: true, reason: 'OTHER_NON_HOTEL_SUPPLIER' };
  }
  return { excluded: false, reason: '' };
}

/* ============================================================================
 * 3. HEADER-AWARE PARSERS (READ BY GID + COLUMN NAMES, NEVER TAB POSITION)
 * ============================================================================ */

export function resolveTabTitleByGid(spreadsheetMeta = null, targetGid, fallbackTitle = '') {
  const gidNum = Number(targetGid);
  const sheets = Array.isArray(spreadsheetMeta?.sheets) ? spreadsheetMeta.sheets : [];
  for (const s of sheets) {
    const props = s?.properties || s || {};
    if (Number(props.sheetId) === gidNum && props.title) {
      return String(props.title);
    }
  }
  return String(fallbackTitle || '');
}

function findHeaderColIndex(headers = [], matchers = [], fallbackIdx = -1) {
  for (let i = 0; i < headers.length; i += 1) {
    const f = foldVi(headers[i]);
    if (!f) continue;
    for (const m of matchers) {
      if (typeof m === 'function' ? m(f) : f.includes(m)) {
        return i;
      }
    }
  }
  return fallbackIdx;
}

function detectHeaderRowIndex(values = [], expectedHeaderRow = 3, predicate = null) {
  if (!Array.isArray(values) || values.length === 0) return -1;
  const maxScan = Math.min(values.length, 6);
  // Check expected row (1-based -> 0-based) first if within bounds
  const expectedIdx = expectedHeaderRow - 1;
  if (expectedIdx >= 0 && expectedIdx < values.length && predicate(values[expectedIdx])) {
    return expectedIdx;
  }
  for (let i = 0; i < maxScan; i += 1) {
    if (predicate(values[i])) return i;
  }
  return -1;
}

function looksLikeNccDichVuHeader(row) {
  if (!Array.isArray(row)) return false;
  const cells = row.map((c) => foldVi(c));
  const hasCode = cells.some((c) => c.includes('ma web') || c.includes('ma ncc') || c === 'ma');
  const hasName = cells.some((c) => c.includes('nha cung cap') || c.includes('ten ncc') || c.includes('ten co so'));
  const hasTypeOrId = cells.some((c) => c.includes('loai dich vu') || c.includes('id ncc') || c.includes('quy/cong no'));
  return (hasCode && hasName) || (hasName && hasTypeOrId);
}

function looksLikeEmailNccHeader(row) {
  if (!Array.isArray(row)) return false;
  const cells = row.map((c) => foldVi(c));
  const hasTo = cells.some((c) => c === 'to' || c.includes('email dat') || c.includes('email chinh') || c.includes('email to'));
  const hasCodeOrName = cells.some((c) => c.includes('ma ncc') || c.includes('ma web') || c.includes('ten co so') || c.includes('nha cung cap'));
  const hasStatusOrId = cells.some((c) => c.includes('trang thai') || c.includes('id ncc') || c.includes('id co so') || c.includes('ttks'));
  return (hasTo && hasCodeOrName) || (hasCodeOrName && hasStatusOrId);
}

/**
 * Parse "NCC DỊCH VỤ" (gid=2026122731, header row 3, data from row 4).
 * Reads columns dynamically by header name (fallback A..I).
 */
export function parseNccDichVuTabRows(values = [], opts = {}) {
  const rows = Array.isArray(values) ? values : [];
  const startSheetRow = Math.max(1, Math.floor(Number(opts.startSheetRow) || 1));
  const expectedHeaderOffset = opts.headerRow !== undefined
    ? Math.max(1, Math.floor(Number(opts.headerRow)) - startSheetRow + 1)
    : (startSheetRow === 1 ? SERVICE_SUPPLIERS_TAB_SPEC.nccDichVu.headerRow : 1);

  const headerIdx = detectHeaderRowIndex(rows, expectedHeaderOffset, looksLikeNccDichVuHeader);
  const headers = headerIdx >= 0 ? rows[headerIdx].map((v) => String(v ?? '')) : [];
  const dataStartIdx = headerIdx >= 0 ? headerIdx + 1 : 0;

  const colMap = {
    supplierCode: findHeaderColIndex(headers, [(f) => f.includes('ma web') || f.includes('ma ncc') || f === 'ma'], 0),
    supplierName: findHeaderColIndex(headers, [(f) => f.includes('nha cung cap') || f.includes('ten ncc') || f.includes('ten co so')], 1),
    serviceType: findHeaderColIndex(headers, [(f) => f.includes('loai dich vu') || f === 'loai'], 2),
    productScope: findHeaderColIndex(headers, [(f) => f.includes('nhom san pham') || f.includes('pham vi')], 3),
    fundMode: findHeaderColIndex(headers, [(f) => f.includes('quy') || f.includes('cong no')], 4),
    reconcileLink: findHeaderColIndex(headers, [(f) => f.includes('link doi soat') || f.includes('link')], 5),
    syncStatus: findHeaderColIndex(headers, [(f) => f.includes('trang thai dong bo') || f.includes('trang thai')], 6),
    businessNote: findHeaderColIndex(headers, [(f) => f.includes('ghi chu')], 7),
    supplierId: findHeaderColIndex(headers, [(f) => f.includes('id ncc') || f.includes('id co so') || f.includes('facility')], 8)
  };

  const parsed = [];
  for (let i = dataStartIdx; i < rows.length; i += 1) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    const rowNumber = startSheetRow + i;
    const supplierCode = cleanOpsDocId(String(r[colMap.supplierCode] ?? '').trim().toUpperCase(), 40).toUpperCase();
    const supplierName = sanitizeOpsText(r[colMap.supplierName] ?? '', 160);
    const serviceTypeRaw = sanitizeOpsText(r[colMap.serviceType] ?? '', 80);
    const productScope = sanitizeOpsText(r[colMap.productScope] ?? '', 160);
    const fundMode = sanitizeOpsText(r[colMap.fundMode] ?? '', 120);
    const reconcileLink = sanitizeOpsText(r[colMap.reconcileLink] ?? '', 400);
    const syncStatus = sanitizeOpsText(r[colMap.syncStatus] ?? '', 120);
    const businessNote = sanitizeOpsText(r[colMap.businessNote] ?? '', 400);
    const supplierId = cleanOpsDocId(String(r[colMap.supplierId] ?? '').trim(), 96);

    if (!supplierCode && !supplierName && !supplierId) continue;

    const serviceType = normalizeServiceSupplierType(serviceTypeRaw || productScope, 'ticket');
    parsed.push({
      rowNumber,
      supplierCode,
      supplierName,
      serviceType,
      serviceTypeRaw,
      productScope,
      fundMode,
      reconcileLink,
      syncStatus,
      businessNote,
      supplierId,
      excludeFromKsToanQuoc: true
    });
  }

  return {
    gid: SERVICE_SUPPLIERS_TAB_SPEC.nccDichVu.gid,
    tabName: SERVICE_SUPPLIERS_TAB_SPEC.nccDichVu.title,
    headerRow: headerIdx >= 0 ? (startSheetRow + headerIdx) : SERVICE_SUPPLIERS_TAB_SPEC.nccDichVu.headerRow,
    colMap,
    rows: parsed
  };
}

/**
 * Parse "EMAIL NHÀ CUNG CẤP" (gid=2026122007, header row 3, data from row 4).
 * Reads columns A..I dynamically by header name. Strictly ignores J/K/L reference columns!
 */
export function parseEmailNccTabRowsByHeader(values = [], opts = {}) {
  const rows = Array.isArray(values) ? values : [];
  const startSheetRow = Math.max(1, Math.floor(Number(opts.startSheetRow) || 1));
  const expectedHeaderOffset = opts.headerRow !== undefined
    ? Math.max(1, Math.floor(Number(opts.headerRow)) - startSheetRow + 1)
    : (startSheetRow === 1 ? SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.headerRow : 1);

  const headerIdx = detectHeaderRowIndex(rows, expectedHeaderOffset, looksLikeEmailNccHeader);
  const headers = headerIdx >= 0 ? rows[headerIdx].slice(0, 9).map((v) => String(v ?? '')) : [];
  const dataStartIdx = headerIdx >= 0 ? headerIdx + 1 : 0;

  const colMap = {
    supplierCode: findHeaderColIndex(headers, [(f) => f.includes('ma ncc') || f.includes('ma web') || f === 'ma'], 0),
    supplierName: findHeaderColIndex(headers, [(f) => f.includes('ten co so') || f.includes('nha cung cap') || f.includes('ten ncc') || f === 'ten'], 1),
    colC: findHeaderColIndex(headers, [(f) => f.includes('loai dich vu') || f === 'loai' || f.includes('khu vuc')], 2),
    colD: findHeaderColIndex(headers, [(f) => f.includes('khu vuc') || f.includes('loai dich vu') || f === 'loai'], 3),
    bookingEmail: findHeaderColIndex(headers, [(f) => f === 'to' || f.includes('email dat') || f.includes('email chinh') || f.includes('email to')], 4),
    bookingCcEmails: findHeaderColIndex(headers, [(f) => f === 'cc' || f.includes('email cc')], 5),
    emailVerifiedStatus: findHeaderColIndex(headers, [(f) => f.includes('trang thai') || f === 'status'], 6),
    ttksId: findHeaderColIndex(headers, [(f) => f.includes('ttks')], 7),
    supplierId: findHeaderColIndex(headers, [(f) => f.includes('id ncc') || f.includes('id co so') || f.includes('facility')], 8)
  };

  // Ensure colC and colD don't collide if headers are generic
  if (colMap.colC === colMap.colD) {
    colMap.colC = 2;
    colMap.colD = 3;
  }

  const parsed = [];
  for (let i = dataStartIdx; i < rows.length; i += 1) {
    const rawRow = Array.isArray(rows[i]) ? rows[i] : [];
    // Strictly slice to A..I (indices 0..8) — J/K/L are NEVER read or synced!
    const r = rawRow.slice(0, 9);
    const rowNumber = startSheetRow + i;

    const supplierCode = cleanOpsDocId(String(r[colMap.supplierCode] ?? '').trim().toUpperCase(), 40).toUpperCase();
    const supplierName = sanitizeOpsText(r[colMap.supplierName] ?? '', 160);
    const rawC = sanitizeOpsText(r[colMap.colC] ?? '', 80);
    const rawD = sanitizeOpsText(r[colMap.colD] ?? '', 80);
    const rawTo = sanitizeOpsText(r[colMap.bookingEmail] ?? '', 200).toLowerCase();
    const rawCc = sanitizeOpsText(r[colMap.bookingCcEmails] ?? '', 1000);
    const emailVerifiedStatus = sanitizeOpsText(r[colMap.emailVerifiedStatus] ?? '', 80);
    const ttksId = sanitizeOpsText(r[colMap.ttksId] ?? '', 64);
    const supplierId = cleanOpsDocId(String(r[colMap.supplierId] ?? '').trim(), 96);

    if (!supplierCode && !supplierName && !rawTo && !supplierId) continue;

    // Detect which of C/D is serviceType vs region cleanly
    const cHeader = foldVi(headers[colMap.colC] || '');
    const serviceTypeRaw = cHeader.includes('loai') ? rawC : (foldVi(headers[colMap.colD] || '').includes('loai') ? rawD : rawC);
    const region = cHeader.includes('khu vuc') ? rawC : rawD;

    parsed.push({
      rowNumber,
      supplierCode,
      supplierName,
      serviceType: normalizeServiceSupplierType(serviceTypeRaw, 'hotel'),
      serviceTypeRaw,
      region,
      rawTo,
      rawCc,
      emailVerifiedStatus,
      ttksId,
      supplierId
    });
  }

  return {
    gid: SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.gid,
    tabName: SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.title,
    headerRow: headerIdx >= 0 ? (startSheetRow + headerIdx) : SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.headerRow,
    colMap,
    ignoredReferenceCols: SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.ignoredReferenceCols,
    rows: parsed
  };
}

function parseCcEmailsClean(rawCc = '', primaryTo = '') {
  const toNorm = normalizeEmailStrict(primaryTo);
  const parts = Array.isArray(rawCc)
    ? rawCc.flatMap((x) => String(x ?? '').split(/[,;\r\n]+/))
    : String(rawCc ?? '').split(/[,;\r\n]+/);
  const valid = [];
  const invalid = [];
  const seen = new Set();
  for (const p of parts) {
    const s = sanitizeOpsText(p, 200).toLowerCase();
    if (!s) continue;
    if (!STRICT_EMAIL_RE.test(s)) {
      invalid.push(s);
      continue;
    }
    if (isDisallowedSupplierBookingEmail(s)) continue;
    if (toNorm && s === toNorm) continue;
    if (seen.has(s)) continue;
    seen.add(s);
    valid.push(s);
  }
  return { ccList: valid, invalid };
}

/* ============================================================================
 * 4. 2-WAY SYNC PLANNER FOR 7 SERVICE SUPPLIERS + REAL 335 CATALOG STATS
 * ============================================================================ */

/**
 * Plan safe 2-way sync across:
 *   - Web `ops_suppliers` (source of truth for immutable A supplierCode & I supplierId/facilityId)
 *   - Sheet `NCC DỊCH VỤ` (gid=2026122731, header row 3)
 *   - Sheet `EMAIL NHÀ CUNG CẤP` (gid=2026122007, header row 3, J/K/L ignored)
 *
 * Strict invariants:
 * - Excludes Pilot records from real catalog count (335 real).
 * - NEVER matches on empty ID (`I === ''`).
 * - NEVER uses supplier name as permanent key; `(name + type)` is ONLY used for duplicate
 *   collision check in `PENDING_MANUAL_VERIFY` before Founder/SP (BR) assigns immutable A/I.
 * - NEVER creates a supplier from `EMAIL NHÀ CUNG CẤP`.
 * - Only syncs `E/F/G` from EMAIL tab when BOTH `I` and `A` match, email is valid, AND `G === 'Đã xác minh'`.
 * - NEVER puts the 7 service/ticket suppliers into `KS TOÀN QUỐC`.
 */
export function planServiceSuppliersTwoWaySync({
  webSuppliers = [],
  nccDichVuValues = [],
  emailNccValues = [],
  existingPendingRequests = [],
  nowIso = ''
} = {}) {
  const tsIso = String(nowIso || new Date().toISOString());

  const activeAll = (Array.isArray(webSuppliers) ? webSuppliers : []).filter(
    (s) => s && typeof s === 'object' && s.isAliasRedirect !== true && s.active !== false
  );

  const pilotExcluded = [];
  const realWebSuppliers = [];
  for (const s of activeAll) {
    if (isPilotSupplierRecord(s)) {
      pilotExcluded.push({
        supplierCode: cleanOpsDocId(s.supplierCode || s.id || '', 40).toUpperCase(),
        name: sanitizeOpsText(s.name || s.supplierName || '', 160),
        reason: 'PILOT_PROFILE'
      });
    } else {
      realWebSuppliers.push({
        ...s,
        supplierCode: cleanOpsDocId(s.supplierCode || s.id || '', 40).toUpperCase(),
        supplierId: cleanOpsDocId(s.supplierId || s.facilityId || s.catalogHotelId || '', 96)
      });
    }
  }

  // Build strict immutable lookup maps (NEVER index empty IDs!)
  const byCode = new Map();
  const byId = new Map();
  const byNameType = new Map();

  for (const sup of realWebSuppliers) {
    if (sup.supplierCode) {
      byCode.set(sup.supplierCode, sup);
      const shortCode = cleanOpsDocId(sup.shortSupplierCode || '', 40).toUpperCase();
      if (shortCode && !byCode.has(shortCode)) byCode.set(shortCode, sup);
    }
    const idCandidates = [sup.supplierId, sup.facilityId, sup.catalogHotelId].map((x) => cleanOpsDocId(x || '', 96)).filter(Boolean);
    for (const cid of idCandidates) {
      if (!byId.has(cid)) byId.set(cid, sup);
    }
    const ntKey = buildNameTypeKey(sup.name || sup.supplierName || '', sup.serviceType || 'hotel');
    if (ntKey) {
      if (!byNameType.has(ntKey)) byNameType.set(ntKey, []);
      byNameType.get(ntKey).push(sup);
    }
  }

  const existingReqById = new Map();
  for (const req of (Array.isArray(existingPendingRequests) ? existingPendingRequests : [])) {
    if (req && req.requestId) existingReqById.set(String(req.requestId), req);
  }

  const parsedNcc = Array.isArray(nccDichVuValues)
    ? parseNccDichVuTabRows(nccDichVuValues)
    : (nccDichVuValues && Array.isArray(nccDichVuValues.rows) ? nccDichVuValues : parseNccDichVuTabRows([]));

  const parsedEmail = Array.isArray(emailNccValues)
    ? parseEmailNccTabRowsByHeader(emailNccValues)
    : (emailNccValues && Array.isArray(emailNccValues.rows) ? emailNccValues : parseEmailNccTabRowsByHeader([]));

  // Map EMAIL tab rows by name+type for correlating newly approved service rows (7 rows at 339-345)
  const emailRowByName = new Map();
  for (const er of parsedEmail.rows) {
    const nf = foldVi(er.supplierName);
    if (nf && !emailRowByName.has(nf)) emailRowByName.set(nf, er);
  }

  // --- Phase A: Process NCC DỊCH VỤ (gid=2026122731) ---
  const serviceMatched = [];
  const servicePendingManualVerify = [];
  const serviceConflicts = [];

  for (const row of parsedNcc.rows) {
    const hasCode = Boolean(row.supplierCode);
    const hasId = Boolean(row.supplierId);

    if (hasCode && hasId) {
      const supByCode = byCode.get(row.supplierCode) || null;
      const supById = byId.get(row.supplierId) || null;
      if (supByCode && supById && supByCode.supplierCode === supById.supplierCode) {
        serviceMatched.push({
          rowNumber: row.rowNumber,
          supplierCode: supByCode.supplierCode,
          supplierId: row.supplierId,
          sheetName: row.supplierName,
          webName: supByCode.name || '',
          serviceType: row.serviceType,
          nameChangedPreservingImmutableKeys: foldVi(row.supplierName) !== foldVi(supByCode.name || ''),
          excludeFromKsToanQuoc: true
        });
      } else {
        serviceConflicts.push({
          rowNumber: row.rowNumber,
          supplierCode: row.supplierCode,
          supplierId: row.supplierId,
          supplierName: row.supplierName,
          reason: (!supByCode && !supById) ? 'UNKNOWN_IMMUTABLE_CODE_AND_ID' : 'CODE_ID_MISMATCH',
          message: `Hàng ${row.rowNumber} (${row.supplierName}): Mã A (${row.supplierCode}) và ID I (${row.supplierId}) không khớp cùng 1 NCC trên Web.`
        });
      }
      continue;
    }

    // A or I is empty -> NEVER match by empty ID! Run duplicate check by (name + type) and queue PENDING_MANUAL_VERIFY
    const ntKey = buildNameTypeKey(row.supplierName, row.serviceType);
    const duplicateCandidates = (ntKey && byNameType.has(ntKey))
      ? byNameType.get(ntKey).map((c) => ({
          supplierCode: c.supplierCode,
          supplierId: c.supplierId || c.facilityId || '',
          name: c.name || '',
          serviceType: c.serviceType || ''
        }))
      : [];

    const requestId = buildServiceSupplierRequestId(row.supplierName, row.serviceType, row.rowNumber);
    const alreadyQueued = existingReqById.has(requestId);
    const pairedEmailRow = emailRowByName.get(foldVi(row.supplierName)) || null;

    servicePendingManualVerify.push({
      requestId,
      alreadyQueued,
      status: 'PENDING_MANUAL_VERIFY',
      rowNumber: row.rowNumber,
      emailTabRowNumber: pairedEmailRow ? pairedEmailRow.rowNumber : null,
      supplierCode: row.supplierCode,
      supplierId: row.supplierId,
      supplierName: row.supplierName,
      serviceType: row.serviceType,
      serviceTypeRaw: row.serviceTypeRaw,
      productScope: row.productScope,
      fundMode: row.fundMode,
      reconcileLink: row.reconcileLink,
      businessNote: row.businessNote,
      duplicateCandidates,
      hasDuplicateCandidate: duplicateCandidates.length > 0,
      excludeFromKsToanQuoc: true,
      reason: (!hasCode && !hasId) ? 'MISSING_CODE_AND_ID_PENDING_VERIFY' : 'PARTIAL_KEY_PENDING_VERIFY',
      createdAt: tsIso
    });
  }

  // --- Phase B: Process EMAIL NHÀ CUNG CẤP (gid=2026122007) ---
  const emailMatchedRows = [];
  const emailUpdatesToWeb = [];
  const emailMatchedNoChange = [];
  const emailSkippedUnverified = [];
  const emailInvalidSkipped = [];
  const emailUnmatchedList = [];
  const matchedWebCodes = new Set();

  for (const row of parsedEmail.rows) {
    const hasCode = Boolean(row.supplierCode);
    const hasId = Boolean(row.supplierId);

    // NEVER match on empty ID or empty Code; NEVER create NCC from EMAIL tab!
    if (!hasCode || !hasId) {
      const reason = (!hasCode && !hasId)
        ? 'PENDING_SUPPLIER_CODE_AND_ID'
        : (!hasCode ? 'PENDING_SUPPLIER_CODE' : 'PENDING_SUPPLIER_ID');
      emailUnmatchedList.push({
        rowNumber: row.rowNumber,
        supplierCode: row.supplierCode,
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        reason,
        noCreateFromEmailTab: true,
        message: `Hàng ${row.rowNumber} (${row.supplierName || row.supplierCode || 'Chưa rõ'}): thiếu ${!hasCode ? 'Mã A' : ''}${(!hasCode && !hasId) ? ' & ' : ''}${!hasId ? 'ID I' : ''} — không tự tạo NCC từ tab EMAIL.`
      });
      continue;
    }

    const supByCode = byCode.get(row.supplierCode) || null;
    const supById = byId.get(row.supplierId) || null;

    if (!supByCode || !supById) {
      emailUnmatchedList.push({
        rowNumber: row.rowNumber,
        supplierCode: row.supplierCode,
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        reason: 'NO_CREATE_FROM_EMAIL_TAB',
        noCreateFromEmailTab: true,
        message: `Hàng ${row.rowNumber} (${row.supplierName || row.supplierCode}): không tìm thấy NCC khớp cả A (${row.supplierCode}) và I (${row.supplierId}) trên Web — chặn tạo mới từ tab EMAIL.`
      });
      continue;
    }

    if (supByCode.supplierCode !== supById.supplierCode) {
      emailUnmatchedList.push({
        rowNumber: row.rowNumber,
        supplierCode: row.supplierCode,
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        webCodeForId: supById.supplierCode,
        reason: 'CODE_ID_MISMATCH',
        noCreateFromEmailTab: true,
        message: `Hàng ${row.rowNumber} (${row.supplierName}): Mã A (${row.supplierCode}) và ID I (${row.supplierId} -> ${supById.supplierCode}) lệch nhau.`
      });
      continue;
    }

    const sup = supByCode;
    matchedWebCodes.add(sup.supplierCode);
    emailMatchedRows.push({
      rowNumber: row.rowNumber,
      supplierCode: sup.supplierCode,
      supplierId: row.supplierId,
      supplierName: row.supplierName
    });

    const rawToStrict = normalizeEmailStrict(row.rawTo);
    const isInternalTo = isInternalCompanyEmail(rawToStrict);
    const sanitized = sanitizeSupplierBookingToAndCc(row.rawTo, row.rawCc);
    const validTo = sanitized.to;
    const isDisallowedTo = Boolean(rawToStrict && !isInternalTo && isDisallowedSupplierBookingEmail(rawToStrict));
    const isVerified = isAutoFillEligibleSupplierEmailStatus(row.emailVerifiedStatus);
    const { invalid: invalidCcs } = parseCcEmailsClean(row.rawCc, validTo);
    const ccList = sanitized.ccList;

    if (!validTo || isInternalTo || isDisallowedTo || invalidCcs.length > 0) {
      emailInvalidSkipped.push({
        rowNumber: row.rowNumber,
        supplierCode: sup.supplierCode,
        supplierId: row.supplierId,
        rawTo: row.rawTo,
        invalidCcs,
        reason: isInternalTo
          ? 'INTERNAL_EMAIL_IN_TO_FORBIDDEN'
          : (isDisallowedTo
            ? 'DISALLOWED_TO_EMAIL'
            : (!validTo ? 'MISSING_OR_INVALID_TO_EMAIL' : 'INVALID_CC_EMAIL'))
      });
      continue;
    }

    if (!isVerified) {
      emailSkippedUnverified.push({
        rowNumber: row.rowNumber,
        supplierCode: sup.supplierCode,
        supplierId: row.supplierId,
        bookingEmail: validTo,
        emailVerifiedStatus: canonicalizeSupplierEmailStatus(row.emailVerifiedStatus, validTo),
        reason: 'EMAIL_STATUS_NOT_VERIFIED'
      });
      continue;
    }

    const canonicalStatus = canonicalizeSupplierEmailStatus(row.emailVerifiedStatus, validTo);
    const curTo = normalizeEmailStrict(sup.bookingEmail || '');
    const curCc = Array.isArray(sup.bookingCcEmails)
      ? sup.bookingCcEmails.map((x) => normalizeEmailStrict(x)).filter(Boolean).sort()
      : [];
    const curStatus = sanitizeOpsText(sup.emailVerifiedStatus || sup.emailStatus || '', 80);
    const nextCcSorted = ccList.slice().sort();
    const sameCc = curCc.length === nextCcSorted.length && curCc.every((v, idx) => v === nextCcSorted[idx]);
    const alreadySynced = curTo === validTo && sameCc && sup.emailVerified === true && curStatus === canonicalStatus;

    if (alreadySynced) {
      emailMatchedNoChange.push({
        rowNumber: row.rowNumber,
        supplierCode: sup.supplierCode,
        supplierId: row.supplierId,
        bookingEmail: validTo,
        bookingCcEmails: ccList,
        emailVerifiedStatus: canonicalStatus
      });
    } else {
      emailUpdatesToWeb.push({
        rowNumber: row.rowNumber,
        supplierCode: sup.supplierCode,
        supplierId: row.supplierId,
        bookingEmail: validTo,
        bookingCcEmails: ccList,
        bookingCc: sanitized.ccText,
        emailVerified: true,
        emailVerifiedStatus: canonicalStatus,
        previousBookingEmail: curTo,
        previousVerified: sup.emailVerified === true
      });
    }
  }

  // Also detect real Web suppliers not present in EMAIL tab (if EMAIL tab was supplied)
  const webMissingFromEmailTab = [];
  if (parsedEmail.rows.length > 0) {
    for (const sup of realWebSuppliers) {
      if (!matchedWebCodes.has(sup.supplierCode)) {
        webMissingFromEmailTab.push({
          supplierCode: sup.supplierCode,
          supplierId: sup.supplierId || sup.facilityId || '',
          supplierName: sup.name || '',
          reason: 'WEB_SUPPLIER_NOT_IN_EMAIL_TAB'
        });
      }
    }
  }

  return {
    ok: true,
    sheetId: SERVICE_SUPPLIER_MASTER_SHEET_ID,
    tabs: {
      nccDichVu: {
        gid: parsedNcc.gid,
        tabName: parsedNcc.tabName,
        headerRow: parsedNcc.headerRow,
        totalRows: parsedNcc.rows.length,
        matchedCount: serviceMatched.length,
        pendingManualVerifyCount: servicePendingManualVerify.length,
        conflictCount: serviceConflicts.length,
        excludeFromKsToanQuoc: true
      },
      emailNcc: {
        gid: parsedEmail.gid,
        tabName: parsedEmail.tabName,
        headerRow: parsedEmail.headerRow,
        ignoredReferenceCols: parsedEmail.ignoredReferenceCols,
        totalRows: parsedEmail.rows.length,
        matchedCount: emailMatchedRows.length,
        toUpdateCount: emailUpdatesToWeb.length,
        matchedNoChangeCount: emailMatchedNoChange.length,
        skippedUnverifiedCount: emailSkippedUnverified.length,
        invalidSkippedCount: emailInvalidSkipped.length,
        unmatchedCount: emailUnmatchedList.length
      }
    },
    catalogStats: {
      totalActiveWebRaw: activeAll.length,
      pilotExcludedCount: pilotExcluded.length,
      realWebSupplierCount: realWebSuppliers.length,
      matchedCount: emailMatchedRows.length + serviceMatched.length,
      emailMatchedCount: emailMatchedRows.length,
      toUpdateCount: emailUpdatesToWeb.length,
      matchedNoChangeCount: emailMatchedNoChange.length,
      unmatchedCount: emailUnmatchedList.length + serviceConflicts.length
    },
    pilotExcluded,
    serviceMatched,
    servicePendingManualVerify,
    serviceConflicts,
    emailUpdatesToWeb,
    emailMatchedNoChange,
    emailSkippedUnverified,
    emailInvalidSkipped,
    unmatchedList: [...emailUnmatchedList, ...serviceConflicts],
    webMissingFromEmailTab,
    canonical7TicketSuppliers: CANONICAL_7_TICKET_SUPPLIERS,
    excludeFromKsToanQuoc: true,
    generatedAt: tsIso
  };
}

/**
 * Build Sheet writeback ranges for newly approved service suppliers:
 * - Updates exact row in `NCC DỊCH VỤ`: Col A (supplierCode), Col G ('Đã đồng bộ Web'), Col I (supplierId)
 * - Updates exact row in `EMAIL NHÀ CUNG CẤP` (if paired row exists): Col A (supplierCode), Col I (supplierId)
 * - NEVER writes to `KS TOÀN QUỐC` and NEVER writes to `J/K/L`.
 */
export function buildServiceSuppliersSheetWriteback(approvedItems = [], { nccTabTitle = 'NCC DỊCH VỤ', emailTabTitle = 'EMAIL NHÀ CUNG CẤP', nextEmailAppendRow = 0 } = {}) {
  const safeNccTab = String(nccTabTitle || 'NCC DỊCH VỤ').replace(/'/g, "''");
  const safeEmailTab = String(emailTabTitle || 'EMAIL NHÀ CUNG CẤP').replace(/'/g, "''");
  const data = [];
  let appendCursor = Math.floor(Number(nextEmailAppendRow) || 0);
  const svcTypeLabelVi = {
    hotel: 'Khách sạn',
    flight: 'Vé máy bay',
    ticket: 'Vé tham quan',
    ticket_series: 'Vé tham quan',
    car: 'Hãng xe',
    restaurant: 'Nhà hàng',
    landtour: 'Tour / Landtour',
    tour: 'Tour / Landtour',
    cruise: 'Du thuyền',
    payment_partner: 'Đối tác thanh toán'
  };

  for (const item of (Array.isArray(approvedItems) ? approvedItems : [])) {
    if (!item || !item.supplierCode || !item.supplierId) continue;
    const nccRow = Math.floor(Number(item.rowNumber) || 0);
    if (nccRow >= SERVICE_SUPPLIERS_TAB_SPEC.nccDichVu.dataStartRow) {
      data.push({
        range: `'${safeNccTab}'!A${nccRow}`,
        values: [[item.supplierCode]]
      });
      data.push({
        range: `'${safeNccTab}'!G${nccRow}`,
        values: [['Đã đồng bộ Web']]
      });
      data.push({
        range: `'${safeNccTab}'!I${nccRow}`,
        values: [[item.supplierId]]
      });
    }
    const emailRow = Math.floor(Number(item.emailTabRowNumber) || 0);
    if (emailRow >= SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.dataStartRow) {
      data.push({
        range: `'${safeEmailTab}'!A${emailRow}`,
        values: [[item.supplierCode]]
      });
      data.push({
        range: `'${safeEmailTab}'!I${emailRow}`,
        values: [[item.supplierId]]
      });
    } else if (appendCursor >= SERVICE_SUPPLIERS_TAB_SPEC.emailNcc.dataStartRow) {
      const targetRow = appendCursor;
      appendCursor += 1;
      data.push({
        range: `'${safeEmailTab}'!A${targetRow}:D${targetRow}`,
        values: [[
          item.supplierCode,
          String(item.supplierName || ''),
          svcTypeLabelVi[String(item.serviceType || '').toLowerCase()] || String(item.serviceTypeRaw || 'Dịch vụ khác'),
          ''
        ]]
      });
      data.push({
        range: `'${safeEmailTab}'!G${targetRow}`,
        values: [['Chưa có email']]
      });
      data.push({
        range: `'${safeEmailTab}'!I${targetRow}`,
        values: [[item.supplierId]]
      });
    }
  }

  return {
    valueInputOption: 'USER_ENTERED',
    data,
    touchesKsToanQuoc: false,
    touchesIgnoredRefCols: false
  };
}

/* ============================================================================
 * 5. PUBLIC 3-GROUP MEMBERSHIP PROJECTION (portal_public/supplier_memberships)
 * ============================================================================ */

export function sanitizePublicSupplierMembershipEntry(supplier = {}, nowIso = '') {
  const code = cleanOpsDocId(supplier?.supplierCode || supplier?.id || '', 40).toUpperCase();
  const facilityId = cleanOpsDocId(supplier?.facilityId || '', 96);
  const catalogHotelId = cleanOpsDocId(supplier?.catalogHotelId || facilityId || '', 96);
  const norm = normalizeSupplierFundGroupsV6820(supplier, { preserveLegacyPending: false });
  const publicGroups = PUBLIC_FUND_GROUP_KEYS.filter((g) => norm.fundGroups.includes(g));

  return {
    supplierCode: code,
    facilityId,
    catalogHotelId,
    name: sanitizeOpsText(supplier?.name || supplier?.supplierName || '', 160),
    serviceType: normalizeServiceSupplierType(supplier?.serviceType || 'hotel', 'hotel'),
    fundGroups: publicGroups,
    hasCommit: publicGroups.includes('commit'),
    hasVoucher: publicGroups.includes('voucher'),
    hasTopAccount: publicGroups.includes('top_account'),
    publicEligible: Boolean(supplier?.active !== false && supplier?.catalogHidden !== true),
    updatedAt: String(nowIso || supplier?.updatedAt || new Date().toISOString())
  };
}

/**
 * Pure projection builder for `portal_public/supplier_memberships` + `portal_public/stamp` cache bump.
 * - Checking a group adds the supplier immediately to that group.
 * - Unchecking removes ONLY from that group without deleting supplier/orders/funds/contracts.
 * - NEVER exposes NET, fund balances, booking emails, bankInfo, phone, or internal notes.
 * - NEVER auto-publishes hidden CTV catalog items or writes any fund balance.
 */
export function buildPublicSupplierMembershipsProjection(existingDoc = {}, supplierDoc = {}, opts = {}) {
  const nowIso = String(opts.nowIso || new Date().toISOString());
  const base = existingDoc && typeof existingDoc === 'object' ? existingDoc : {};
  const prevByCode = (base.bySupplierCode && typeof base.bySupplierCode === 'object')
    ? { ...base.bySupplierCode }
    : {};
  const prevByFacility = (base.byFacilityId && typeof base.byFacilityId === 'object')
    ? { ...base.byFacilityId }
    : {};

  const entry = sanitizePublicSupplierMembershipEntry(supplierDoc, nowIso);
  const code = entry.supplierCode;
  const fid = entry.catalogHotelId || entry.facilityId;

  if (code) {
    if (entry.fundGroups.length > 0 && supplierDoc?.active !== false) {
      prevByCode[code] = entry;
    } else {
      delete prevByCode[code];
    }
  }

  if (fid) {
    if (entry.fundGroups.length > 0 && supplierDoc?.active !== false) {
      prevByFacility[fid] = entry;
    } else {
      delete prevByFacility[fid];
    }
  }

  // Rebuild canonical sorted membership arrays per public group
  const groups = {
    commit: [],
    voucher: [],
    top_account: []
  };
  const facilityGroups = {
    commit: [],
    voucher: [],
    top_account: []
  };

  for (const [k, item] of Object.entries(prevByCode)) {
    if (!item || typeof item !== 'object') continue;
    const fg = Array.isArray(item.fundGroups) ? item.fundGroups : [];
    const itemFid = cleanOpsDocId(item.catalogHotelId || item.facilityId || '', 96);
    for (const gKey of PUBLIC_FUND_GROUP_KEYS) {
      if (fg.includes(gKey)) {
        groups[gKey].push(k);
        if (itemFid) facilityGroups[gKey].push(itemFid);
      }
    }
  }
  for (const gKey of PUBLIC_FUND_GROUP_KEYS) {
    groups[gKey] = Array.from(new Set(groups[gKey])).sort();
    facilityGroups[gKey] = Array.from(new Set(facilityGroups[gKey])).sort();
  }

  const membershipsDoc = {
    version: '1.0',
    updatedAt: nowIso,
    groups,
    facilityGroups,
    counts: {
      commit: groups.commit.length,
      voucher: groups.voucher.length,
      top_account: groups.top_account.length
    },
    bySupplierCode: prevByCode,
    byFacilityId: prevByFacility
  };

  const stampPatch = {
    supplierMembershipsUpdatedAt: nowIso,
    updatedAt: nowIso,
    stamp: `sm_${nowIso}`
  };

  return {
    membershipsDoc,
    stampPatch,
    entry,
    autoPublishedCtv: false,
    mutatedFundBalance: false
  };
}

export function findLeakedSensitiveKeysInPublicDoc(doc) {
  const found = [];
  const sensitiveSet = new Set(SENSITIVE_PUBLIC_KEYS.map((k) => k.toLowerCase()));
  const visit = (node, pathPrefix = '') => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((v, idx) => visit(v, `${pathPrefix}[${idx}]`));
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      const fullPath = pathPrefix ? `${pathPrefix}.${k}` : k;
      if (sensitiveSet.has(k.toLowerCase()) && v !== undefined && v !== null && v !== '') {
        found.push(fullPath);
      }
      visit(v, fullPath);
    }
  };
  visit(doc);
  return found;
}

/* ============================================================================
 * 6. M06 PRICING & BOOKING EMAIL AUDIT ENGINE (MỤC 09)
 * ============================================================================ */

function collectNestedPriceEntries(catalogEntry = {}) {
  const periods = [];
  const rowEntries = [];
  if (!catalogEntry || typeof catalogEntry !== 'object') return { periods, rowEntries };

  const pushPeriod = (p) => {
    if (p && typeof p === 'object') periods.push(p);
  };
  const pushRow = (r) => {
    if (r && typeof r === 'object') rowEntries.push(r);
  };

  if (Array.isArray(catalogEntry.periods)) catalogEntry.periods.forEach(pushPeriod);
  if (Array.isArray(catalogEntry.programs)) {
    for (const prog of catalogEntry.programs) {
      pushPeriod(prog);
      if (Array.isArray(prog?.periods)) prog.periods.forEach(pushPeriod);
      if (Array.isArray(prog?.priceRows)) prog.priceRows.forEach(pushRow);
      if (Array.isArray(prog?.rows)) prog.rows.forEach(pushRow);
      if (Array.isArray(prog?.rates)) prog.rates.forEach(pushRow);
      if (Array.isArray(prog?.rooms)) prog.rooms.forEach(pushRow);
      if (Array.isArray(prog?.tables)) {
        for (const tb of prog.tables) {
          if (Array.isArray(tb?.rows)) tb.rows.forEach(pushRow);
          if (Array.isArray(tb?.rooms)) tb.rooms.forEach(pushRow);
        }
      }
    }
  }
  if (Array.isArray(catalogEntry.priceRows)) catalogEntry.priceRows.forEach(pushRow);
  if (Array.isArray(catalogEntry.rows)) catalogEntry.rows.forEach(pushRow);
  if (Array.isArray(catalogEntry.rates)) catalogEntry.rates.forEach(pushRow);
  if (Array.isArray(catalogEntry.tables)) {
    for (const tb of catalogEntry.tables) {
      if (Array.isArray(tb?.rows)) tb.rows.forEach(pushRow);
      if (Array.isArray(tb?.rooms)) tb.rooms.forEach(pushRow);
    }
  }

  return { periods, rowEntries };
}

function classifySingleHotelPricing(supplier = {}, catalogEntry = null, todayICT = '') {
  const fid = cleanOpsDocId(supplier?.facilityId || supplier?.catalogHotelId || supplier?.productId || supplier?.hotelId || '', 96);
  const cat = catalogEntry && typeof catalogEntry === 'object' ? catalogEntry : null;

  if (cat && (cat.sourceError === true || cat.fetchError === true || cat.parseError === true)) {
    return {
      bucket: 'pending_tech_mapping',
      reason: 'PRICE_SOURCE_ERROR',
      detail: sanitizeOpsText(cat.errorMessage || 'Nguồn bảng giá đang lỗi kỹ thuật, cần kiểm tra.', 200)
    };
  }

  if (!fid) {
    return {
      bucket: 'pending_tech_mapping',
      reason: supplier?.hasUnlinkedPriceSheet === true ? 'UNLINKED_PRICE_SHEET' : 'MISSING_FACILITY_OR_PRODUCT_ID',
      detail: 'Chưa ghép productId / facilityId.'
    };
  }

  if (supplier?.hasUnlinkedPriceSheet === true && !cat) {
    return {
      bucket: 'pending_tech_mapping',
      reason: 'UNLINKED_PRICE_SHEET',
      detail: 'Có tín hiệu bảng giá nhưng chưa ghép mã kỹ thuật.'
    };
  }

  if (!cat) {
    // Honor already-evaluated authoritative priceSheetStatus from resolveSupplierPriceSheetInfo (supplier_price_audit_v1)
    const preStatus = String(supplier?.priceSheetStatus || '').trim().toUpperCase();
    if (preStatus === 'HAS_PRICE_SHEET' || preStatus === 'ACTIVE' || preStatus === 'ACTIVE_PRICE') {
      return {
        bucket: 'active_price',
        reason: 'AUTHORITATIVE_PRICE_AUDIT_ACTIVE',
        detail: sanitizeOpsText(supplier?.priceSheetLabel || 'Có bảng giá hợp lệ.', 180)
      };
    }
    if (preStatus === 'PRICE_EXPIRED' || preStatus === 'EXPIRED' || preStatus === 'EXPIRED_PRICE') {
      return {
        bucket: 'expired_price',
        reason: 'AUTHORITATIVE_PRICE_AUDIT_EXPIRED',
        detail: sanitizeOpsText(supplier?.priceSheetLabel || 'Giá hết hiệu lực.', 180)
      };
    }
    if (preStatus === 'PRICE_SOURCE_UNKNOWN' || preStatus === 'PRICED_UNLINKED' || preStatus === 'PENDING_TECH_MAPPING') {
      return {
        bucket: 'pending_tech_mapping',
        reason: preStatus,
        detail: sanitizeOpsText(supplier?.priceSheetLabel || 'Chờ đối chiếu kỹ thuật / nguồn giá.', 180)
      };
    }
    if (preStatus === 'NOT_PRICED_YET' || preStatus === 'NO_PRICE_SHEET' || preStatus === 'NO_PRICE') {
      return {
        bucket: 'missing_price',
        reason: 'AUTHORITATIVE_PRICE_AUDIT_MISSING',
        detail: sanitizeOpsText(supplier?.priceSheetLabel || 'Chưa có bảng giá trên web.', 180)
      };
    }
    // Check inline supplier price fields before marking missing_price
    const inlinePeriods = Array.isArray(supplier?.priceSheetPeriods) ? supplier.priceSheetPeriods : [];
    const inlineRows = Array.isArray(supplier?.priceRows) ? supplier.priceRows : [];
    const inlineValidTo = normalizeIsoDateStrict(supplier?.priceSheetValidTo || '');
    if (!inlinePeriods.length && !inlineRows.length && !inlineValidTo) {
      return {
        bucket: 'missing_price',
        reason: 'NO_PRICE_SHEET',
        detail: 'Chưa có bảng giá trong danh mục.'
      };
    }
    return classifySingleHotelPricing(
      supplier,
      {
        periods: inlinePeriods.length ? inlinePeriods : (inlineValidTo ? [{ validTo: inlineValidTo }] : []),
        priceRows: inlineRows
      },
      todayICT
    );
  }

  const { periods, rowEntries } = collectNestedPriceEntries(cat);
  if (periods.length === 0 && rowEntries.length === 0) {
    if (cat.hasActiveRates === true || cat.hasValidPrice === true) {
      return { bucket: 'active_price', reason: 'ACTIVE_FLAG', detail: 'Có bảng giá hợp lệ.' };
    }
    if (cat.emptyPriceSheet === true || cat.noRates === true) {
      return { bucket: 'missing_price', reason: 'EMPTY_PRICE_SHEET', detail: 'Bảng giá chưa có dòng giá.' };
    }
    return {
      bucket: 'pending_tech_mapping',
      reason: 'UNPARSABLE_PRICE_SOURCE',
      detail: 'Không đọc được chương trình hoặc dòng giá từ nguồn.'
    };
  }

  // Evaluate ALL individual price rows FIRST (guards against expired header with valid inner rows!)
  let validRowCount = 0;
  let expiredRowCount = 0;
  let unreadableRowCount = 0;
  for (const r of rowEntries) {
    if (r.active === false || r.hidden === true || r.deleted === true) continue;
    const rEnd = normalizeIsoDateStrict(r.validTo || r.toDate || r.expiresAt || r.endDate || '');
    const hasNumericRate = [r.price, r.rate, r.netPrice, r.sellPrice, r.weekdayPrice, r.weekendPrice]
      .some((v) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) && Number(v) > 0);
    if (rEnd) {
      if (rEnd >= todayICT) validRowCount += 1;
      else expiredRowCount += 1;
    } else if (r.active === true || r.isValid === true || hasNumericRate) {
      // Open-ended active price row without past expiry
      validRowCount += 1;
    } else {
      unreadableRowCount += 1;
    }
  }

  if (validRowCount > 0) {
    return {
      bucket: 'active_price',
      reason: 'ACTIVE_PRICE_ROWS',
      detail: `Còn ${validRowCount} dòng giá hợp lệ (không phạt oan header cũ).`
    };
  }

  // Evaluate ALL programs / periods (if ANY other program is valid, NEVER mark expired_price!)
  let activeProgramCount = 0;
  let expiredProgramCount = 0;
  let unreadableProgramCount = 0;
  for (const p of periods) {
    if (p.hidden === true || p.deleted === true) continue;
    const pEnd = normalizeIsoDateStrict(p.validTo || p.toDate || p.expiresAt || p.endDate || '');
    if (pEnd) {
      if (pEnd >= todayICT) activeProgramCount += 1;
      else expiredProgramCount += 1;
    } else if (p.active === true && p.expired !== true) {
      activeProgramCount += 1;
    } else {
      unreadableProgramCount += 1;
    }
  }

  if (activeProgramCount > 0) {
    return {
      bucket: 'active_price',
      reason: 'ACTIVE_PROGRAM_AVAILABLE',
      detail: `Còn ${activeProgramCount} chương trình hợp lệ.`
    };
  }

  if ((expiredProgramCount > 0 || expiredRowCount > 0) && unreadableProgramCount === 0 && unreadableRowCount === 0) {
    return {
      bucket: 'expired_price',
      reason: 'ALL_PROGRAMS_AND_ROWS_EXPIRED',
      detail: 'Tất cả chương trình và dòng giá đều đã hết hiệu lực.'
    };
  }

  return {
    bucket: 'pending_tech_mapping',
    reason: 'UNREADABLE_VALIDITY_DATES',
    detail: 'Không xác định được ngày hiệu lực giá từ nguồn (cần kiểm tra kỹ thuật).'
  };
}

/**
 * Pure M06 Audit Engine:
 * - Excludes Pilot records & non-hotel / no-price-needed suppliers from KS pricing buckets.
 * - Splits pricing cleanly into: `missing_price`, `expired_price`, `pending_tech_mapping`, `active_price`.
 * - Splits booking emails strictly using Col E (To), Col G (status), Col F (CC separate; never CC/Sales as To):
 *     `missingToCount`, `unverifiedToCount`, `verifiedToCount`.
 * - Explains 2 independent scopes (`ctvCatalogScope` vs `realSupplierScope`, excluding 7 new ticket suppliers
 *   without Live ID) so UI never sums 333 + 335.
 */
export function computeSupplierPricingEmailAudit({
  suppliers = [],
  catalogByFacilityId = null,
  catalogHotels = null,
  ctvCatalogCount = null,
  pendingNewServiceSuppliersCount = REAL_SCOPE_BASELINES.pendingTicketSuppliers,
  nowIso = ''
} = {}) {
  const tsIso = String(nowIso || new Date().toISOString());
  const todayICT = normalizeIsoDateStrict(tsIso) || getVnDateParts().isoDate;

  const catalogMap = new Map();
  if (catalogByFacilityId && typeof catalogByFacilityId === 'object' && !(catalogByFacilityId instanceof Map)) {
    for (const [k, v] of Object.entries(catalogByFacilityId)) {
      const fid = cleanOpsDocId(k || v?.facilityId || v?.id || '', 96);
      if (fid && v && typeof v === 'object') catalogMap.set(fid, v);
    }
  } else if (catalogByFacilityId instanceof Map) {
    for (const [k, v] of catalogByFacilityId.entries()) {
      const fid = cleanOpsDocId(k || '', 96);
      if (fid && v) catalogMap.set(fid, v);
    }
  }
  if (Array.isArray(catalogHotels)) {
    for (const h of catalogHotels) {
      if (!h || typeof h !== 'object') continue;
      const fid = cleanOpsDocId(h.facilityId || h.id || h.hotelId || h.productId || '', 96);
      if (fid && !catalogMap.has(fid)) catalogMap.set(fid, h);
    }
  }

  const activeRaw = (Array.isArray(suppliers) ? suppliers : []).filter(
    (s) => s && typeof s === 'object' && s.isAliasRedirect !== true && s.active !== false
  );

  const pilotExcluded = [];
  const realSuppliers = [];
  for (const s of activeRaw) {
    if (isPilotSupplierRecord(s)) {
      pilotExcluded.push({
        supplierCode: cleanOpsDocId(s.supplierCode || s.id || '', 40).toUpperCase(),
        name: sanitizeOpsText(s.name || s.supplierName || '', 160)
      });
    } else {
      realSuppliers.push(s);
    }
  }

  // --- Pricing Audit ---
  const pricingBuckets = {
    active_price: [],
    missing_price: [],
    expired_price: [],
    pending_tech_mapping: []
  };
  const excludedFromHotelPricing = [];

  // --- Email Audit (strictly E=To, G=Status, F=CC separate; never CC/Sales as To) ---
  const missingTo = [];
  const unverifiedTo = [];
  const verifiedTo = [];
  const internalEmailInToWarnings = [];
  let hasCcCount = 0;

  for (const s of realSuppliers) {
    const code = cleanOpsDocId(s.supplierCode || s.id || '', 40).toUpperCase();
    const name = sanitizeOpsText(s.name || s.supplierName || '', 160);
    const fid = cleanOpsDocId(s.facilityId || s.catalogHotelId || s.productId || s.hotelId || '', 96);
    const svcType = normalizeServiceSupplierType(s.serviceType || 'hotel', 'hotel');

    // 1. Pricing bucket
    const noPriceCheck = isNoHotelPriceSheetRequiredSupplier(s);
    if (noPriceCheck.excluded) {
      excludedFromHotelPricing.push({
        supplierCode: code,
        name,
        serviceType: svcType,
        reason: noPriceCheck.reason
      });
    } else {
      const cat = (fid && catalogMap.has(fid))
        ? catalogMap.get(fid)
        : (s.priceSheetCatalogEntry && typeof s.priceSheetCatalogEntry === 'object' ? s.priceSheetCatalogEntry : null);
      const cls = classifySingleHotelPricing(s, cat, todayICT);
      pricingBuckets[cls.bucket].push({
        supplierCode: code,
        facilityId: fid,
        name,
        serviceType: svcType,
        bucket: cls.bucket,
        reason: cls.reason,
        detail: cls.detail
      });
    }

    // 2. Email bucket (Col E To, Col F CC separate, Col G Status)
    const rawTo = sanitizeOpsText(s.bookingEmail ?? s.toEmail ?? '', 200).toLowerCase();
    const strictRawTo = normalizeEmailStrict(rawTo);
    const isInternalTo = Boolean(
      strictRawTo && (isInternalCompanyEmail(strictRawTo) || s.toIsInternalSales === true)
    );
    const sanitizedEmail = sanitizeSupplierBookingToAndCc(
      isInternalTo ? '' : rawTo,
      s.bookingCcEmails ?? s.bookingCcText ?? s.cc ?? ''
    );
    const validTo = sanitizedEmail.to;
    const ccList = sanitizedEmail.ccList;
    if (ccList.length > 0) hasCcCount += 1;

    if (!validTo || isInternalTo) {
      if (isInternalTo) {
        internalEmailInToWarnings.push({
          supplierCode: code,
          name,
          rawTo,
          reason: 'INTERNAL_SALES_EMAIL_IN_TO'
        });
      }
      missingTo.push({
        supplierCode: code,
        facilityId: fid,
        name,
        serviceType: svcType,
        hasCcOnly: ccList.length > 0,
        ccCount: ccList.length,
        reason: isInternalTo ? 'INTERNAL_SALES_EMAIL_IN_TO' : 'MISSING_BOOKING_TO_EMAIL'
      });
      continue;
    }

    const statusText = sanitizeOpsText(s.emailVerifiedStatus || s.emailStatus || '', 80);
    // Strict verification: allow 'Đã xác minh' & 'Chốt theo Sales', NEVER lump unverified/cần rà into verified!
    const isVerified = statusText
      ? isAutoFillEligibleSupplierEmailStatus(statusText)
      : (s.emailVerified === true);

    if (isVerified) {
      verifiedTo.push({
        supplierCode: code,
        facilityId: fid,
        name,
        bookingEmail: validTo,
        ccCount: ccList.length,
        emailVerifiedStatus: statusText ? canonicalizeSupplierEmailStatus(statusText, validTo) : 'Đã xác minh'
      });
    } else {
      unverifiedTo.push({
        supplierCode: code,
        facilityId: fid,
        name,
        bookingEmail: validTo,
        ccCount: ccList.length,
        emailVerifiedStatus: statusText ? canonicalizeSupplierEmailStatus(statusText, validTo) : 'Chưa xác minh'
      });
    }
  }

  const resolvedCtvScope = Number.isFinite(Number(ctvCatalogCount)) && Number(ctvCatalogCount) > 0
    ? Math.floor(Number(ctvCatalogCount))
    : (Array.isArray(catalogHotels) && catalogHotels.length > 0 ? catalogHotels.length : REAL_SCOPE_BASELINES.ctvCatalogHotels);
  const pendingNewTicketCount = Math.max(0, Math.floor(Number(pendingNewServiceSuppliersCount) || 0));

  return {
    ok: true,
    todayICT,
    generatedAt: tsIso,
    pricing: {
      evaluatedHotelCount:
        pricingBuckets.active_price.length
        + pricingBuckets.missing_price.length
        + pricingBuckets.expired_price.length
        + pricingBuckets.pending_tech_mapping.length,
      activePriceCount: pricingBuckets.active_price.length,
      missingPriceCount: pricingBuckets.missing_price.length,
      expiredPriceCount: pricingBuckets.expired_price.length,
      pendingTechMappingCount: pricingBuckets.pending_tech_mapping.length,
      excludedFromHotelPricingCount: excludedFromHotelPricing.length,
      buckets: pricingBuckets,
      excludedFromHotelPricing
    },
    email: {
      totalEvaluatedCount: realSuppliers.length,
      missingToCount: missingTo.length,
      unverifiedToCount: unverifiedTo.length,
      verifiedToCount: verifiedTo.length,
      hasCcCount,
      internalEmailInToWarningCount: internalEmailInToWarnings.length,
      missingTo,
      unverifiedTo,
      verifiedTo,
      internalEmailInToWarnings
    },
    pilotExcludedCount: pilotExcluded.length,
    pilotExcluded,
    scopeExplanation: {
      ctvCatalogScope: resolvedCtvScope,
      ctvCatalogReferenceBaseline: REAL_SCOPE_BASELINES.ctvCatalogHotels,
      realSupplierScope: realSuppliers.length,
      realSupplierReferenceBaseline: REAL_SCOPE_BASELINES.realOpsSuppliers,
      pilotExcludedCount: pilotExcluded.length,
      pendingNewServiceSuppliersCount: pendingNewTicketCount,
      doNotSumScopes: true,
      combinedSumForbidden: true,
      explanationVi: `Danh mục Cổng CTV (${resolvedCtvScope} KS hiển thị, chuẩn tham chiếu 333) và Danh mục NCC thật trên Ops (${realSuppliers.length} NCC sau khi loại ${pilotExcluded.length} hồ sơ Pilot, chuẩn tham chiếu 335; chưa tính ${pendingNewTicketCount} NCC vé mới khi chưa cấp ID Live) là 2 nguồn độc lập theo mục đích khác nhau — tuyệt đối không cộng dồn ${resolvedCtvScope} + ${realSuppliers.length}.`
    }
  };
}
