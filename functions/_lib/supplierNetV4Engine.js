/**
 * Times Travel CTV v6.11.18 (Thẻ 30 — T30-M07 P0.4: CHỐT 22:39–22:54 ICT)
 * Pure 0-Token Engine for Supplier NET V4 (`NET_IMPORT_V4`):
 *  1. Canonical `NET_IMPORT_V4` schema (17 cols B..R: 5 visible B..F, 12 hidden G..R;
 *     B2="NHẬP NET – [TÊN NCC]", C3=commonSource, R3="NET_IMPORT_V4", header row 6, data row 7+,
 *     sheet `NHAP_NET`, ignored tabs `['VI_DU_VE', 'VI_DU_KS']`).
 *  2. Strict server-side RBAC (`canManageSupplierNetV4` — Founder or Product `K + AX` only, never by room/name;
 *     `canLookupOrderNetForSales` — Sales/Ops/Product/Founder allowed for scoped order lookup;
 *     CTV / Guest / KTT `accountant_tax` strictly 403; Tingee strictly 400 `TINGEE_NO_PRODUCT_NET`).
 *  3. Hotel & Ticket source expansion (all hotel pricing dimensions preserved separately without averaging,
 *     Gala kept as note only, expired prices never defaulted to 2027; Sun World NL/TE/NCT &
 *     VinWonders >=140cm / 100-<140cm / >=60 tuổi preserved verbatim from F:H agency source).
 *  4. Server-side Import & Direct Save validation (zero partial silent write, 4 NET-02 counters,
 *     formula/macro/URL blocker, exportToken & rowVersion concurrency checks, duplicate key detection,
 *     blank NET keeps old NET, NET=0 requires C3/F confirmation, CTV price tamper detection,
 *     NET > CTV warning without mutating CTV sell price, overlapping NET period check).
 *  5. Scoped Order Lookup Engine (`lookupOrderTicketPricingNet` & `lookupOrderHotelPricingNet`) with
 *     night-by-night hotel calculation, full-stay eligibility filter, lowest-program preference with
 *     `alternativePrograms`, and strict `Chờ NET` propagation when any group/night lacks NET.
 *
 * Zero emojis, zero external CDNs, zero network calls.
 */

import {
  cleanOpsDocId,
  diffIsoNights,
  getVnDateParts,
  isCheckboxRbacSource,
  sanitizeOpsText
} from './opsSchema.js';
import {
  isPaymentServiceOnlySupplier
} from './tingeeTopupEngine.js';

/* ============================================================================
 * 1. CANONICAL NET_IMPORT_V4 SCHEMA CONSTANTS
 * ============================================================================ */

export const NET_IMPORT_V4_SCHEMA = 'NET_IMPORT_V4';
export const NET_IMPORT_V4_SHEET_NAME = 'NHAP_NET';
export const NET_IMPORT_V4_IGNORED_TABS = Object.freeze(['VI_DU_VE', 'VI_DU_KS']);
export const NET_IMPORT_V4_HEADER_ROW = 6;
export const NET_IMPORT_V4_DATA_START_ROW = 7;
export const NET_IMPORT_V4_TITLE_CELL = 'B2';
export const NET_IMPORT_V4_SOURCE_CELL = 'C3';
export const NET_IMPORT_V4_MARKER_CELL = 'R3';
export const NET_IMPORT_V4_CURRENCY = 'VND';

export const SUPPLIER_NET_V4_COLLECTION = 'ops_supplier_net_v4';
export const SUPPLIER_NET_V4_LOGS_COLLECTION = 'ops_supplier_net_v4_logs';
export const SUPPLIER_NET_V4_EXPORTS_COLLECTION = 'ops_supplier_net_v4_exports';

export const NET_V4_WAITING_LABEL = 'Chờ NET';
export const NET_V4_WAITING_CTV_LABEL = 'Chờ NET';
export const NET_V4_NEEDS_DATE_LABEL = 'Chọn ngày để xem giá';

export const NET_IMPORT_V4_COLUMNS = Object.freeze([
  // 5 visible columns (B..F)
  Object.freeze({ index: 0, col: 'B', colNum: 2, key: 'productDisplay', headerVi: 'Sản phẩm / Loại vé', hidden: false, editable: false }),
  Object.freeze({ index: 1, col: 'C', colNum: 3, key: 'periodAudienceDisplay', headerVi: 'Kỳ giá / Đối tượng', hidden: false, editable: false }),
  Object.freeze({ index: 2, col: 'D', colNum: 4, key: 'ctvPriceVnd', headerVi: 'Giá CTV', hidden: false, editable: false }),
  Object.freeze({ index: 3, col: 'E', colNum: 5, key: 'netVnd', headerVi: 'NET (VND)', hidden: false, editable: true }),
  Object.freeze({ index: 4, col: 'F', colNum: 6, key: 'note', headerVi: 'Ghi chú', hidden: false, editable: true }),
  // 12 hidden technical columns (G..R)
  Object.freeze({ index: 5, col: 'G', colNum: 7, key: 'supplierCode', headerVi: 'Mã NCC', hidden: true, editable: false }),
  Object.freeze({ index: 6, col: 'H', colNum: 8, key: 'productId', headerVi: 'Mã SP/DV', hidden: true, editable: false }),
  Object.freeze({ index: 7, col: 'I', colNum: 9, key: 'rateLineId', headerVi: 'Mã dòng giá', hidden: true, editable: false }),
  Object.freeze({ index: 8, col: 'J', colNum: 10, key: 'audienceVariant', headerVi: 'Đối tượng / biến thể', hidden: true, editable: false }),
  Object.freeze({ index: 9, col: 'K', colNum: 11, key: 'marketCondition', headerVi: 'Thị trường / Điều kiện', hidden: true, editable: false }),
  Object.freeze({ index: 10, col: 'L', colNum: 12, key: 'netValidFrom', headerVi: 'Từ ngày NET', hidden: true, editable: false }),
  Object.freeze({ index: 11, col: 'M', colNum: 13, key: 'netValidTo', headerVi: 'Đến ngày NET', hidden: true, editable: false }),
  Object.freeze({ index: 12, col: 'N', colNum: 14, key: 'unit', headerVi: 'Đơn vị', hidden: true, editable: false }),
  Object.freeze({ index: 13, col: 'O', colNum: 15, key: 'currency', headerVi: 'Tiền tệ', hidden: true, editable: false }),
  Object.freeze({ index: 14, col: 'P', colNum: 16, key: 'netAtExportVnd', headerVi: 'NET tại lúc tải', hidden: true, editable: false }),
  Object.freeze({ index: 15, col: 'Q', colNum: 17, key: 'rowVersion', headerVi: 'Phiên bản dòng', hidden: true, editable: false }),
  Object.freeze({ index: 16, col: 'R', colNum: 18, key: 'exportToken', headerVi: 'Mã lượt xuất kỹ thuật', hidden: true, editable: false })
]);

export const NET_IMPORT_V4_VISIBLE_COLS = Object.freeze(
  NET_IMPORT_V4_COLUMNS.filter((c) => !c.hidden).map((c) => c.col)
);
export const NET_IMPORT_V4_HIDDEN_COLS = Object.freeze(
  NET_IMPORT_V4_COLUMNS.filter((c) => c.hidden).map((c) => c.col)
);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FORMULA_PREFIX_RE = /^\s*(?:=|\+(?!\d)|@(?!\s*$))/;
const DANGEROUS_FORMULA_OR_MACRO_RE = /(?:=\s*(?:HYPERLINK|IMPORTXML|IMPORTHTML|IMPORTDATA|IMPORTRANGE|WEBSERVICE|CMD|EXEC|SYSTEM)\b|vbaProject|macroEnabled|\.xlsm\b|<\s*script\b|javascript\s*:)/i;
const EXTERNAL_URL_RE = /\b(?:https?:\/\/|ftp:\/\/|file:\/\/|\\\\[a-z0-9_.-]+\\)/i;

/* ============================================================================
 * 2. PURE STRING / DATE / FORMATTING HELPERS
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
  const s = String(raw ?? '').trim();
  if (!ISO_DATE_RE.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return '';
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return '';
  return s;
}

function formatViDateShort(iso) {
  const clean = normalizeIsoDateStrict(iso);
  if (!clean) return '';
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
}

export function formatVndPlain(amount) {
  if (amount === null || amount === undefined || amount === '') return NET_V4_WAITING_LABEL;
  const n = Number(amount);
  if (!Number.isFinite(n)) return NET_V4_WAITING_LABEL;
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}`;
}

export function buildNetV4ExportFilename(supplierName, periodYear) {
  const rawName = String(supplierName || 'NCC')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (ch) => (ch === 'Đ' ? 'D' : 'd'))
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'NCC';
  const yearNum = Number(periodYear);
  const cleanYear = Number.isInteger(yearNum) && yearNum >= 2020 && yearNum <= 2099
    ? String(yearNum)
    : String(getVnDateParts().yyyy);
  return `${rawName}_NhapNET_${cleanYear}.xlsx`;
}

export function buildNetV4SheetTitle(supplierName) {
  const clean = sanitizeOpsText(supplierName || 'NCC', 120) || 'NCC';
  return `NHẬP NET – ${clean.toUpperCase()}`;
}

export function buildNetV4LineDocId(dataEnv, supplierCode, rateLineId) {
  const env = dataEnv === 'live' ? 'live' : 'pilot';
  const sup = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  const line = cleanOpsDocId(String(rateLineId || '').trim(), 80);
  return cleanOpsDocId(`${env}__${sup}__${line}`, 140);
}

export function buildNetV4ExportToken(supplierCode, nowMs = Date.now(), entropy = '') {
  const sup = cleanOpsDocId(String(supplierCode || 'NCC').trim().toUpperCase(), 24).toUpperCase() || 'NCC';
  const vn = getVnDateParts(nowMs);
  const stamp = `${vn.yyyy}${vn.mm}${vn.dd}`;
  const suffix = cleanOpsDocId(
    String(entropy || `${Math.floor(nowMs).toString(36)}_${Math.random().toString(36).slice(2, 8)}`).toUpperCase(),
    24
  );
  return `EXPV4-${sup}-${stamp}-${suffix}`;
}

/* ============================================================================
 * 3. STRICT SERVER-SIDE RBAC & TINGEE GUARD
 * ============================================================================ */

const HARD_BLOCKED_NET_ROLES = new Set([
  'ctv', 'ctv_pilot', 'pilot_ctv', 'guest', 'customer', 'client', 'public', 'anonymous'
]);

const TAX_ACCOUNTANT_ROLES = new Set([
  'accountant_tax', 'ops_vat_only', 'vat_accountant'
]);

function isTaxAccountantActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(
    actor.isTaxAccountant === true
    || TAX_ACCOUNTANT_ROLES.has(role)
    || TAX_ACCOUNTANT_ROLES.has(sub)
    || TAX_ACCOUNTANT_ROLES.has(persona)
    || perms.ops_vat_only === true
    || (perms.col_BK === true && actor.isSuperAdmin !== true && actor.isGeneralAccountant !== true)
  );
}

function isCtvOrGuestActor(actor) {
  if (!actor || typeof actor !== 'object') return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (HARD_BLOCKED_NET_ROLES.has(role) || HARD_BLOCKED_NET_ROLES.has(persona)) return true;
  if (actor.active === false || actor.loginLocked === true) return true;
  return false;
}

function isActorWithinAssignedSupplierScope(actor, supplierCode) {
  const cleanCode = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  if (!cleanCode) return true;
  const perms = actor?.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  const rawList = actor?.assignedSupplierCodes
    ?? actor?.supplierScopeCodes
    ?? perms.assignedSupplierCodes
    ?? perms.supplierScopeCodes
    ?? perms.netSupplierCodes
    ?? null;
  if (!Array.isArray(rawList) || rawList.length === 0) return true;
  const normalized = rawList.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean);
  if (normalized.length === 0 || normalized.includes('*') || normalized.includes('ALL')) return true;
  return normalized.includes(cleanCode);
}

/**
 * Strict RBAC for managing / listing / exporting / importing / editing Supplier NET V4 tables:
 * - ONLY Founder OR Product staff explicitly granted BOTH `K` (Giá / Ưu đãi) + `AX` (Sửa giá / ánh xạ)
 *   within their assigned supplier scope.
 * - `BR` (Tạo / sửa NCC) is independent and NEVER grants NET V4 access.
 * - NEVER auto-granted by department/role name (`product`, `ops_product`, `isProduct`) or person name!
 * - Sales, CTV, Guest, KTT (`accountant_tax`), KTTH, KTTT, Operator -> strictly FALSE (403).
 */
export function canManageSupplierNetV4(actor, { supplierCode = '' } = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (isCtvOrGuestActor(actor)) return false;
  if (isTaxAccountantActor(actor)) return false;

  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();

  // If Founder is impersonating a non-founder persona (sales, ceo, accountant_*, ctv), NEVER inherit Founder rights
  if (persona && persona !== 'founder') {
    return false;
  }

  // 1. Founder (SuperAdmin or explicit founder role/viewer)
  const isFounder = Boolean(
    actor.isSuperAdmin === true
    || (role === 'founder' && actor.isGeneralAccountant !== true && actor.isPaymentAccountant !== true)
    || (actor.isFounderViewer === true && actor.isGeneralAccountant !== true && actor.isPaymentAccountant !== true && actor.isCeo !== true)
  );
  if (isFounder) return true;

  // 2. Explicit K + AX permission check (NO auto-grant by role/department/name!)
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  const hasExplicitKKey = ('K' in perms)
    || ('col_K' in perms)
    || ('colK' in perms)
    || ('grp_price_promo' in perms)
    || ('groupK' in perms);

  const hasK = Boolean(
    perms.K === true
    || perms.col_K === true
    || perms.colK === true
    || perms.grp_price_promo === true
    || perms.groupK === true
    || actor.grp_price_promo === true
  );

  const hasAx = Boolean(
    perms.AX === true
    || perms.col_AX === true
    || perms.colAX === true
    || perms.canEditPriceMapping === true
    || actor.canEditPriceMapping === true
  );

  let hasKAndAx = false;
  if (isCheckboxRbacSource(actor.rbacSource)) {
    // 76-col sync already evaluated canEditPriceMapping = (baseEligible && K && AX);
    // still enforce explicit K=false override if present.
    hasKAndAx = Boolean(hasAx && (!hasExplicitKKey || hasK));
  } else {
    hasKAndAx = Boolean(hasK && hasAx);
  }

  if (!hasKAndAx) return false;
  return isActorWithinAssignedSupplierScope(actor, supplierCode);
}

/**
 * Strict RBAC for scoped Order Pricing Lookup (`order_lookup_ticket_net` & `order_lookup_hotel_net`):
 * - Founder & Product (`K + AX`): allowed
 * - Sales / Ops / Manager / CEO / General Accountant (in order create/edit scope): allowed
 * - CTV / Guest / KTT (`accountant_tax`): strictly FALSE (403 — 0% NET leak!)
 */
export function canLookupOrderNetForSales(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isCtvOrGuestActor(actor)) return false;
  if (isTaxAccountantActor(actor)) return false;

  if (canManageSupplierNetV4(actor)) return true;

  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (isCheckboxRbacSource(actor.rbacSource)) {
    return Boolean(
      actor.canCreateEditOrder === true
      || perms.canCreateEditOrder === true
      || actor.canEditPriceMapping === true
      || perms.canEditPriceMapping === true
      || actor.isGeneralAccountant === true
    );
  }

  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const effRole = persona || role;

  if (actor.canCreateEditOrder === true || perms.canCreateEditOrder === true || perms.ops_orders === true) {
    return true;
  }

  return Boolean(
    effRole === 'sales'
    || effRole === 'operator'
    || effRole === 'ops_operator'
    || effRole === 'manager'
    || effRole === 'ops_manager'
    || effRole === 'agm'
    || effRole === 'director'
    || effRole === 'team_lead'
    || effRole === 'ceo'
    || effRole === 'accountant_general'
    || effRole === 'accountant'
    || effRole === 'ops_accountant'
    || effRole === 'product'
    || effRole === 'ops_product'
    || actor.isManager === true
    || actor.isCeo === true
    || actor.isGeneralAccountant === true
    || actor.isOperator === true
    || actor.isProduct === true
  );
}

/**
 * Rejects payment-service-only suppliers (Tingee Top-up) with HTTP 400 TINGEE_NO_PRODUCT_NET.
 */
export function assertSupplierSupportsProductNetV4(supplierOrCode) {
  if (isPaymentServiceOnlySupplier(supplierOrCode)) {
    return {
      ok: false,
      status: 400,
      error: 'TINGEE_NO_PRODUCT_NET',
      message: 'Tingee là nhà cung cấp dịch vụ thanh toán (QR/Top-up), không áp dụng bảng giá NET sản phẩm.'
    };
  }
  const code = typeof supplierOrCode === 'string'
    ? supplierOrCode.trim().toUpperCase()
    : String(supplierOrCode?.supplierCode || supplierOrCode?.code || '').trim().toUpperCase();
  if (code === 'TINGEE' || code === 'TINGEE_QR' || code === 'HENO') {
    return {
      ok: false,
      status: 400,
      error: 'TINGEE_NO_PRODUCT_NET',
      message: 'Tingee là nhà cung cấp dịch vụ thanh toán (QR/Top-up), không áp dụng bảng giá NET sản phẩm.'
    };
  }
  return { ok: true };
}

/* ============================================================================
 * 4. SOURCE EXPANSION (HOTELS & TICKETS) -> CANONICAL NET_IMPORT_V4 RATE LINES
 * ============================================================================ */

function parseOptionalIntVnd(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw) : null;
  }
  const s = String(raw).trim();
  if (!s) return null;
  const f = foldVi(s);
  if (f === 'cho net' || f === 'cho gia' || f === 'cho gia ban' || f === '-' || f === '—' || f === 'n/a') {
    return null;
  }
  const cleaned = s.replace(/[đĐvndVND\s]/g, '');
  const normalized = /^-?\d{1,3}(?:\.\d{3})+$/.test(cleaned)
    ? cleaned.replace(/\./g, '')
    : (/^-?\d{1,3}(?:,\d{3})+$/.test(cleaned) ? cleaned.replace(/,/g, '') : cleaned);
  const n = Number(normalized);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function normalizeDayType(raw) {
  const f = foldVi(raw || '');
  if (!f || f === 'all' || f === 'moi ngay' || f === 'tat ca') return 'all';
  if (f.includes('le') || f.includes('tet') || f.includes('holiday') || f.includes('peak_holiday')) return 'holiday';
  if (f.includes('cuoi tuan') || f.includes('weekend') || f === 'ct' || f.includes('t7') || f.includes('cn')) return 'weekend';
  if (f.includes('ngay thuong') || f.includes('weekday') || f === 'nt' || f.includes('t2-t6') || f.includes('cn-t5')) return 'weekday';
  return 'all';
}

function dayTypeLabelVi(dayType) {
  if (dayType === 'weekday') return 'Ngày thường';
  if (dayType === 'weekend') return 'Cuối tuần';
  if (dayType === 'holiday') return 'Lễ Tết';
  return 'Mọi ngày';
}

function isGalaLine(row = {}) {
  const hay = foldVi(`${row.lineKind || ''} ${row.itemType || ''} ${row.roomName || ''} ${row.productName || ''} ${row.label || ''} ${row.category || ''}`);
  return row.isGala === true || hay.includes('gala dinner') || /\bgala\b/.test(hay);
}

function isSurchargeLine(row = {}) {
  const kind = foldVi(row.lineKind || row.itemType || row.category || '');
  if (row.isSurcharge === true) return true;
  if (['surcharge', 'extra_bed', 'child_surcharge', 'third_adult', 'phu_thu', 'phu thu'].includes(kind)) return true;
  const hay = foldVi(`${row.productName || ''} ${row.roomName || ''} ${row.label || ''}`);
  return hay.startsWith('phu thu') || hay.includes('giuong phu') || hay.includes('extra bed');
}

function isExpiredLineForYear(validTo, targetYear = 2027, row = {}) {
  if (row.expired === true || row.isExpired === true || row.isExpiredSource === true) return true;
  const cleanTo = normalizeIsoDateStrict(validTo);
  if (!cleanTo) return false;
  const y = Number(targetYear);
  if (!Number.isInteger(y)) return false;
  const endYear = Number(cleanTo.slice(0, 4));
  const verifiedYears = Array.isArray(row.verifiedYears) ? row.verifiedYears.map(Number) : [];
  if (endYear < y && !verifiedYears.includes(y) && !(y === 2027 && row.verifiedFor2027 === true)) {
    return true;
  }
  return false;
}

/**
 * Expands structured hotel pricing lines into individual NET_IMPORT_V4 rows:
 * - Preserves EVERY combination of program, roomName, bedConfig, standardGuests, market,
 *   season, dayType (weekday/weekend/holiday), date range, and surcharge unit separately.
 * - NEVER merges weekday/weekend or low/peak seasons.
 * - Gala Dinner stays ONLY as galaNote/note, NEVER added into room price.
 * - Expired rows (e.g. 2026) are NEVER defaulted/extrapolated into 2027.
 */
export function expandHotelCatalogToNetV4Lines(hotelInput = {}, {
  supplierCode = '',
  periodYear = 2027,
  includeExpired = false
} = {}) {
  const supCode = cleanOpsDocId(String(supplierCode || hotelInput.supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  const rawLines = Array.isArray(hotelInput)
    ? hotelInput
    : (Array.isArray(hotelInput.rateLines) ? hotelInput.rateLines : (Array.isArray(hotelInput.lines) ? hotelInput.lines : []));

  const galaNotes = [];
  if (hotelInput && typeof hotelInput === 'object' && !Array.isArray(hotelInput)) {
    if (hotelInput.galaNote) galaNotes.push(sanitizeOpsText(hotelInput.galaNote, 240));
  }

  // First pass: extract any Gala Dinner entries as pure notes (never room rate lines)
  const nonGalaRaw = [];
  for (const r of rawLines) {
    if (!r || typeof r !== 'object') continue;
    if (isGalaLine(r)) {
      const desc = sanitizeOpsText(
        r.galaNote || r.note || r.label || r.productName || r.roomName || 'Gala Dinner theo quy định khách sạn',
        240
      );
      if (desc && !galaNotes.includes(desc)) galaNotes.push(desc);
      continue;
    }
    nonGalaRaw.push(r);
  }
  const combinedGalaNote = galaNotes.join(' | ');

  const out = [];
  let seq = 1;
  for (const r of nonGalaRaw) {
    const validFrom = normalizeIsoDateStrict(r.netValidFrom || r.validFrom || r.fromDate || '');
    const validTo = normalizeIsoDateStrict(r.netValidTo || r.validTo || r.toDate || '');
    if (!includeExpired && isExpiredLineForYear(validTo, periodYear, r)) {
      continue;
    }

    const surcharge = isSurchargeLine(r);
    const programName = sanitizeOpsText(r.programName || r.program || (surcharge ? 'Phụ thu' : 'HĐ'), 80) || 'HĐ';
    const roomName = sanitizeOpsText(r.roomName || r.productName || r.label || r.name || '', 140);
    const bedConfig = sanitizeOpsText(r.bedConfig || r.bedType || '', 40);
    const standardGuests = sanitizeOpsText(r.standardGuests || r.occupancy || '', 40);
    const marketCondition = sanitizeOpsText(r.marketCondition || r.market || 'Nội địa', 80) || 'Nội địa';
    const seasonLabel = sanitizeOpsText(r.seasonLabel || r.season || '', 60);
    const dayType = normalizeDayType(r.dayType || r.dayKind || '');
    const dayLabel = sanitizeOpsText(r.dayTypeLabel || (dayType !== 'all' ? dayTypeLabelVi(dayType) : ''), 40);

    const productDisplayParts = [roomName];
    if (bedConfig) productDisplayParts.push(bedConfig);
    if (standardGuests) productDisplayParts.push(`(${standardGuests})`);
    if (programName && !surcharge && !foldVi(roomName).includes(foldVi(programName))) {
      productDisplayParts.push(`[${programName}]`);
    }
    const productDisplay = sanitizeOpsText(r.productDisplay || productDisplayParts.filter(Boolean).join(' '), 180);

    const dateRangeLabel = validFrom && validTo
      ? `${formatViDateShort(validFrom)}–${formatViDateShort(validTo)}`
      : (validFrom ? `Từ ${formatViDateShort(validFrom)}` : '');
    const periodParts = [seasonLabel, dayLabel, dateRangeLabel].filter(Boolean);
    const audienceVariant = sanitizeOpsText(
      r.audienceVariant || r.variant || (surcharge ? (r.surchargeTarget || r.audience || 'Phụ thu') : [seasonLabel, dayLabel].filter(Boolean).join(' · ') || 'Phòng tiêu chuẩn'),
      100
    );
    const periodAudienceDisplay = sanitizeOpsText(
      r.periodAudienceDisplay || (periodParts.length ? periodParts.join(' · ') : audienceVariant),
      180
    );

    const unit = sanitizeOpsText(
      r.unit || (surcharge ? 'khách/đêm' : 'phòng/đêm'),
      40
    ) || 'phòng/đêm';

    const productId = cleanOpsDocId(
      r.productId || r.roomId || `ROOM_${foldVi(roomName).replace(/[^a-z0-9]+/g, '_').slice(0, 32) || seq}`,
      64
    );
    const rateLineId = cleanOpsDocId(
      r.rateLineId || `${productId}_${foldVi(programName).replace(/[^a-z0-9]+/g, '_')}_${foldVi(seasonLabel || 'std').replace(/[^a-z0-9]+/g, '_')}_${dayType}_${validFrom || seq}`,
      80
    );

    const ctvPriceVnd = parseOptionalIntVnd(r.ctvPriceVnd ?? r.ctvPrice ?? r.ctvUnitVnd);
    const netVnd = parseOptionalIntVnd(r.netVnd ?? r.netPrice ?? r.netUnitVnd);
    const rowGalaNote = sanitizeOpsText(r.galaNote || combinedGalaNote || '', 240);
    const note = sanitizeOpsText(r.note || '', 300);

    out.push({
      supplierCode: supCode,
      serviceType: 'hotel',
      lineKind: surcharge ? 'surcharge' : 'room',
      isSurcharge: surcharge,
      productId,
      rateLineId,
      productDisplay,
      periodAudienceDisplay,
      roomName,
      bedConfig,
      standardGuests,
      programName,
      seasonLabel,
      dayType,
      dayTypeLabel: dayLabel,
      weekendDays: Array.isArray(r.weekendDays) ? r.weekendDays.map(Number) : null,
      holidayDates: Array.isArray(r.holidayDates) ? r.holidayDates.map((d) => normalizeIsoDateStrict(d)).filter(Boolean) : [],
      blackoutDates: Array.isArray(r.blackoutDates) ? r.blackoutDates : (Array.isArray(r.excludedDates) ? r.excludedDates : []),
      minNights: Math.max(1, Math.floor(Number(r.minNights ?? r.minStayNights ?? r.minimumNights ?? r.minStay ?? 1) || 1)),
      ...(r.holidaySurchargeCtvVnd !== undefined ? { holidaySurchargeCtvVnd: parseOptionalIntVnd(r.holidaySurchargeCtvVnd) } : {}),
      ...(r.holidaySurchargeNetVnd !== undefined ? { holidaySurchargeNetVnd: parseOptionalIntVnd(r.holidaySurchargeNetVnd) } : {}),
      ...(r.holidaySurchargeVnd !== undefined ? { holidaySurchargeVnd: parseOptionalIntVnd(r.holidaySurchargeVnd) } : {}),
      ...(r.allowOnHoliday !== undefined ? { allowOnHoliday: Boolean(r.allowOnHoliday) } : {}),
      audienceVariant,
      marketCondition,
      netValidFrom: validFrom,
      netValidTo: validTo,
      unit,
      currency: NET_IMPORT_V4_CURRENCY,
      ctvPriceVnd,
      netVnd,
      note,
      galaNote: rowGalaNote,
      rowVersion: Math.max(1, Math.floor(Number(r.rowVersion) || 1))
    });
    seq += 1;
  }

  return out;
}

function parseViDateTokenToIsoSimple(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${String(Number(iso[2])).padStart(2, '0')}-${String(Number(iso[3])).padStart(2, '0')}`;
  }
  const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${String(Number(dmy[2])).padStart(2, '0')}-${String(Number(dmy[1])).padStart(2, '0')}`;
  }
  return '';
}

function extractSimpleDateRangeFromLabel(text, fallbackYear = 2027) {
  const s = String(text || '').trim();
  if (!s) return { from: '', to: '' };
  const full = s.match(/(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}))?\s*(?:[-–~]|đến|den|to)\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})/i);
  if (full) {
    const y2 = Number(full[6]);
    const y1 = full[3] ? Number(full[3]) : y2;
    return {
      from: `${y1}-${String(Number(full[2])).padStart(2, '0')}-${String(Number(full[1])).padStart(2, '0')}`,
      to: `${y2}-${String(Number(full[5])).padStart(2, '0')}-${String(Number(full[4])).padStart(2, '0')}`
    };
  }
  const shortSpan = s.match(/(\d{1,2})[./-](\d{1,2})\s*(?:[-–~]|đến|den|to)\s*(\d{1,2})[./-](\d{1,2})/i);
  if (shortSpan) {
    const y = Number(fallbackYear) || 2027;
    return {
      from: `${y}-${String(Number(shortSpan[2])).padStart(2, '0')}-${String(Number(shortSpan[1])).padStart(2, '0')}`,
      to: `${y}-${String(Number(shortSpan[4])).padStart(2, '0')}-${String(Number(shortSpan[3])).padStart(2, '0')}`
    };
  }
  return { from: '', to: '' };
}

function isNonRoomNetRowName(raw) {
  const f = foldVi(raw || '');
  if (!f) return true;
  if (/^(?:hang phong|loai phong|room type|room category|stt|ghi chu|luu y|chinh sach|quy dinh|dieu kien|tong cong)$/.test(f)) {
    return true;
  }
  return false;
}

/**
 * Extracts canonical hotel rate lines directly from a CTV Catalog hotel `productJson`
 * (`portal_vault/{vaultKey}/hotels/{facilityId}`) so Tab Giá & NET auto-populates real
 * rooms, periods, and CTV selling prices (with `netVnd: null` — NEVER copies CTV to NET).
 */
export function extractHotelRateLinesFromProductJson(productObj = null, {
  supplierCode = '',
  periodYear = 2027
} = {}) {
  const prod = productObj && typeof productObj === 'object' ? productObj : null;
  if (!prod) return [];

  const supCode = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  const programs = Array.isArray(prod.programs) ? prod.programs : [];
  const rawLines = [];
  const seenKeys = new Set();

  for (let pi = 0; pi < programs.length; pi += 1) {
    const p = programs[pi];
    if (!p || typeof p !== 'object') continue;
    const progTitle = sanitizeOpsText(p.title || p.label || p.name || `CT${pi + 1}`, 80) || `CT${pi + 1}`;
    const progYearMatch = progTitle.match(/20(2[5-9]|3\d)/);
    const progFallbackYear = progYearMatch ? Number(`20${progYearMatch[1]}`) : (Number(periodYear) || 2027);
    const progFrom = parseViDateTokenToIsoSimple(p.stayFrom || p.validFrom || p.fromDate || '');
    const progTo = parseViDateTokenToIsoSimple(p.stayTo || p.validTo || p.toDate || '');
    const progSpan = (!progFrom && !progTo) ? extractSimpleDateRangeFromLabel(p.stayPeriod || progTitle, progFallbackYear) : { from: progFrom, to: progTo };
    const progBlackoutDates = Array.isArray(p.blackoutDates) ? p.blackoutDates : [];
    const progMinNights = Math.max(1, Math.floor(Number(p.minNights ?? p.minStayNights ?? p.minimumNights ?? 1) || 1));

    const matrices = Array.isArray(p.prices) ? p.prices : [];
    for (let mi = 0; mi < matrices.length; mi += 1) {
      const mat = matrices[mi];
      if (!mat || typeof mat !== 'object') continue;
      const matTitle = sanitizeOpsText(mat.title || mat.label || '', 80);
      const columns = Array.isArray(mat.columns) ? mat.columns : [];
      const rows = Array.isArray(mat.rows) ? mat.rows : [];

      for (let ri = 0; ri < rows.length; ri += 1) {
        const row = rows[ri];
        if (!row || typeof row !== 'object') continue;
        const roomName = sanitizeOpsText(row.room || row.roomName || row.name || row.label || '', 140);
        if (!roomName || isNonRoomNetRowName(roomName)) continue;
        const bedConfig = sanitizeOpsText(row.beds || row.bedType || row.bedConfig || '', 40);
        const standardGuests = sanitizeOpsText(row.occupancy || row.standardGuests || '', 40);
        const marketCondition = sanitizeOpsText(row.marketLabel || row.market || p.marketLabel || 'Nội địa', 80) || 'Nội địa';

        // Format A: Parser.js `row.rates[]`
        const rates = Array.isArray(row.rates) ? row.rates : [];
        if (rates.length > 0) {
          for (let ci = 0; ci < rates.length; ci += 1) {
            const r = rates[ci];
            if (!r || typeof r !== 'object') continue;
            const amt = parseOptionalIntVnd(r.amount ?? r.price ?? r.value);
            if (!amt || amt < 50000) continue;
            const colLabel = sanitizeOpsText(r.colLabel || r.label || (Array.isArray(columns[ci]?.labels) ? columns[ci].labels.join(' · ') : columns[ci]?.label) || matTitle || '', 120);
            const rPeriods = Array.isArray(r.period?.periods) ? r.period.periods.filter((sp) => sp && (sp.from || sp.to)) : [];
            const firstSp = rPeriods[0] || null;
            const colSpan = (!firstSp?.from && !firstSp?.to) ? extractSimpleDateRangeFromLabel(colLabel, progFallbackYear) : { from: '', to: '' };
            const validFrom = parseViDateTokenToIsoSimple(firstSp?.from || '') || colSpan.from || progSpan.from || '';
            const validTo = parseViDateTokenToIsoSimple(firstSp?.to || '') || colSpan.to || progSpan.to || '';
            const dayType = normalizeDayType(r.period?.days || colLabel);
            const dedupeKey = `${foldVi(roomName)}|${foldVi(progTitle)}|${foldVi(colLabel)}|${validFrom}|${validTo}|${amt}`;
            if (seenKeys.has(dedupeKey)) continue;
            seenKeys.add(dedupeKey);
            rawLines.push({
              supplierCode: supCode,
              programName: progTitle,
              roomName,
              bedConfig,
              standardGuests,
              marketCondition,
              seasonLabel: colLabel,
              dayType,
              validFrom,
              validTo,
              blackoutDates: Array.isArray(row.blackoutDates) && row.blackoutDates.length ? row.blackoutDates : progBlackoutDates,
              minNights: Math.max(1, Math.floor(Number(row.minNights ?? r.minNights ?? progMinNights) || 1)),
              ctvPriceVnd: amt,
              netVnd: null
            });
          }
          continue;
        }

        // Format B: Matrix `row.cells[]` paired with `mat.columns[]`
        const cells = Array.isArray(row.cells) ? row.cells : (Array.isArray(row.values) ? row.values : []);
        for (let ci = 0; ci < cells.length; ci += 1) {
          const cellVal = cells[ci];
          const amt = parseOptionalIntVnd(typeof cellVal === 'object' ? (cellVal?.amount ?? cellVal?.value ?? cellVal?.price) : cellVal);
          if (!amt || amt < 50000) continue;
          const colObj = columns[ci] || {};
          const colLabel = sanitizeOpsText(
            Array.isArray(colObj.labels) ? colObj.labels.join(' · ') : (colObj.label || matTitle || ''),
            120
          );
          const colSpan = extractSimpleDateRangeFromLabel(colLabel, progFallbackYear);
          const validFrom = colSpan.from || progSpan.from || '';
          const validTo = colSpan.to || progSpan.to || '';
          const dayType = normalizeDayType(colLabel);
          const dedupeKey = `${foldVi(roomName)}|${foldVi(progTitle)}|${foldVi(colLabel)}|${validFrom}|${validTo}|${amt}`;
          if (seenKeys.has(dedupeKey)) continue;
          seenKeys.add(dedupeKey);
          rawLines.push({
            supplierCode: supCode,
            programName: progTitle,
            roomName,
            bedConfig,
            standardGuests,
            marketCondition,
            seasonLabel: colLabel,
            dayType,
            validFrom,
            validTo,
            blackoutDates: Array.isArray(row.blackoutDates) && row.blackoutDates.length ? row.blackoutDates : progBlackoutDates,
            minNights: Math.max(1, Math.floor(Number(row.minNights ?? progMinNights) || 1)),
            ctvPriceVnd: amt,
            netVnd: null
          });
        }
      }
    }
  }

  return rawLines.slice(0, 400);
}

/**
 * Extracts canonical ticket rate lines from `portal_public/tickets_index` items
 * (VÉ SUNWORLD gid=1577846474 / VÉ VIN gid=590596868, F:H agency CTV prices, netVnd: null).
 */
export function extractTicketRateLinesFromTicketsIndex(ticketItems = [], {
  supplierCode = '',
  supplierName = '',
  periodYear = 2027
} = {}) {
  const items = Array.isArray(ticketItems) ? ticketItems : [];
  if (!items.length) return [];
  const supCode = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  const supFold = foldVi(supplierName || supCode);
  const isKkdayOrAll = supFold.includes('kkday') || supFold.includes('tong hop') || supCode === 'KKDAY';
  const rawLines = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const itemName = sanitizeOpsText(item.name || item.title || item.ticketName || item.parkName || '', 160);
    const parkName = sanitizeOpsText(item.parkName || item.parkTitle || item.destination || item.location || '', 120);
    const itemFold = foldVi(`${itemName} ${parkName} ${item.supplierCode || ''} ${item.sourceTab || ''}`);
    if (!isKkdayOrAll && supFold && !itemFold.includes(supFold) && String(item.supplierCode || '').toUpperCase() !== supCode) {
      continue;
    }
    const sourceFamily = item.sourceFamily || item.sourceTab || item.sourceGid || parkName || itemName;
    const variants = Array.isArray(item.variants) && item.variants.length > 0
      ? item.variants
      : (Array.isArray(item.tiers) && item.tiers.length > 0 ? item.tiers : [item]);

    for (const v of variants) {
      if (!v || typeof v !== 'object') continue;
      const vName = sanitizeOpsText(v.ticketName || v.label || v.name || itemName, 160);
      const periodLabel = sanitizeOpsText(v.period || v.periodLabel || item.period || '', 80);
      const validFrom = parseViDateTokenToIsoSimple(v.validFrom || item.validFrom || '');
      const validTo = parseViDateTokenToIsoSimple(v.validTo || item.validTo || '');
      const note = sanitizeOpsText(v.note || item.note || '', 240);
      const priceSlots = [
        ['NL', v.adultCtvPrice ?? v.ctvAdult ?? v.adultPrice ?? v.priceAdult],
        ['TE', v.childCtvPrice ?? v.ctvChild ?? v.childPrice ?? v.priceChild],
        ['NCT', v.seniorCtvPrice ?? v.ctvSenior ?? v.seniorPrice ?? v.priceSenior]
      ];
      let addedSlot = false;
      for (const [audKey, rawAmt] of priceSlots) {
        const amt = parseOptionalIntVnd(rawAmt);
        if (!amt || amt <= 0) continue;
        addedSlot = true;
        rawLines.push({
          supplierCode: supCode,
          attractionName: parkName,
          ticketName: vName,
          audienceLabel: audKey,
          periodAudienceDisplay: periodLabel ? `${detectTicketAudienceMeta(audKey, sourceFamily).audienceLabel} · ${periodLabel}` : '',
          sourceFamily,
          validFrom,
          validTo,
          ctvPriceVnd: amt,
          netVnd: null,
          note
        });
      }
      if (!addedSlot) {
        const singleAmt = parseOptionalIntVnd(v.ctvPriceVnd ?? v.ctvPrice ?? v.agencyPrice ?? v.minPrice ?? v.price);
        if (singleAmt && singleAmt > 0) {
          rawLines.push({
            supplierCode: supCode,
            attractionName: parkName,
            ticketName: vName,
            audienceLabel: v.audienceLabel || 'NL',
            sourceFamily,
            validFrom,
            validTo,
            ctvPriceVnd: singleAmt,
            netVnd: null,
            note
          });
        }
      }
    }
  }
  return expandTicketCatalogToNetV4Lines(rawLines, { supplierCode: supCode, periodYear, includeExpired: true });
}

function detectTicketAudienceMeta(rawAudience, sourceFamily = '') {
  const raw = String(rawAudience || '').trim();
  const f = foldVi(raw);
  const fam = foldVi(sourceFamily);
  const isVin = fam.includes('vin') || fam.includes('590596868') || f.includes('140cm') || f.includes('60 tuoi');

  // NEVER rewrite NCT to TE/EB!
  if (/\bnct\b|\bnguoi\s*(?:cao|lon)\s*tuoi\b|>=?\s*60|\bsenior\b|\belderly\b/.test(f)) {
    return { audienceKey: 'senior', audienceLabel: isVin ? '>=60 tuổi' : 'NCT' };
  }
  if (/\b100\s*[-–~]\s*<?\s*140\s*cm\b|\b1m\s*[-–~]\s*1m4\b|\btre\s*em\b|\bte\b|\bchild\b/.test(f)) {
    return { audienceKey: 'child', audienceLabel: isVin ? '100-<140cm' : 'TE' };
  }
  if (/>=?\s*140\s*cm\b|>=?\s*1m4\b|\bnguoi\s*lon\b|\bnl\b|\badult\b/.test(f)) {
    return { audienceKey: 'adult', audienceLabel: isVin ? '>=140cm' : 'NL' };
  }
  return { audienceKey: 'adult', audienceLabel: raw || (isVin ? '>=140cm' : 'NL') };
}

/**
 * Expands ticket catalog rows (Sun World / VinWonders / KKDAY) into canonical NET_IMPORT_V4 rows:
 * - Keeps exact F:H agency CTV prices (never substitutes Public C:E or _WEB_TICKETS_SYNC 0đ).
 * - Preserves exact audience labels (NL / TE / NCT for Sun World; >=140cm / 100-<140cm / >=60 tuổi for VinWonders).
 * - Never extrapolates 2026 prices to 2027 without verified 2027 period.
 */
export function expandTicketCatalogToNetV4Lines(ticketInput = [], {
  supplierCode = 'KKDAY',
  periodYear = 2027,
  includeExpired = false
} = {}) {
  const supCode = cleanOpsDocId(String(supplierCode || 'KKDAY').trim().toUpperCase(), 40).toUpperCase();
  const rawList = Array.isArray(ticketInput)
    ? ticketInput
    : (Array.isArray(ticketInput?.rateLines) ? ticketInput.rateLines : (Array.isArray(ticketInput?.lines) ? ticketInput.lines : []));

  const out = [];
  let seq = 1;
  for (const r of rawList) {
    if (!r || typeof r !== 'object') continue;
    // Block _WEB_TICKETS_SYNC origin
    const srcGid = String(r.sourceGid || r.gid || '').trim();
    const srcTab = String(r.sourceTab || '').trim().toUpperCase();
    if (srcGid === '426931927' || srcTab === '_WEB_TICKETS_SYNC') continue;

    const validFrom = normalizeIsoDateStrict(r.netValidFrom || r.validFrom || '');
    const validTo = normalizeIsoDateStrict(r.netValidTo || r.validTo || '');
    if (!includeExpired && isExpiredLineForYear(validTo, periodYear, r)) continue;

    const attractionId = cleanOpsDocId(r.attractionId || r.parkId || '', 64);
    const attractionName = sanitizeOpsText(r.attractionName || r.parkName || r.parkTitle || '', 120);
    const ticketName = sanitizeOpsText(r.ticketName || r.productName || r.label || r.productDisplay || '', 160);
    const sourceFamily = r.sourceFamily || srcTab || srcGid || attractionName || ticketName;
    const aud = detectTicketAudienceMeta(r.audienceLabel || r.audienceVariant || r.audienceKey || '', sourceFamily);
    const dayType = normalizeDayType(r.dayType || '');
    const dayLabel = dayType !== 'all' ? dayTypeLabelVi(dayType) : '';

    const productDisplay = sanitizeOpsText(
      r.productDisplay || (attractionName && !foldVi(ticketName).includes(foldVi(attractionName))
        ? `${attractionName} – ${ticketName}`
        : ticketName),
      180
    );
    const dateRange = validFrom && validTo ? `${formatViDateShort(validFrom)}–${formatViDateShort(validTo)}` : '';
    const periodAudienceDisplay = sanitizeOpsText(
      r.periodAudienceDisplay || [aud.audienceLabel, dayLabel, dateRange].filter(Boolean).join(' · '),
      180
    );

    const productId = cleanOpsDocId(
      r.productId || r.ticketId || `TKT_${foldVi(ticketName).replace(/[^a-z0-9]+/g, '_').slice(0, 36) || seq}`,
      64
    );
    const rateLineId = cleanOpsDocId(
      r.rateLineId || `${productId}_${aud.audienceKey}_${dayType}_${validFrom || seq}`,
      80
    );

    const ctvPriceVnd = parseOptionalIntVnd(r.ctvPriceVnd ?? r.ctvPrice ?? r.agencyPrice ?? r.ctvUnitVnd);
    const netVnd = parseOptionalIntVnd(r.netVnd ?? r.netPrice ?? r.netUnitVnd);

    out.push({
      supplierCode: supCode,
      serviceType: 'ticket',
      lineKind: 'ticket',
      isSurcharge: false,
      attractionId,
      attractionName,
      ticketName: ticketName || productDisplay,
      productId,
      rateLineId,
      productDisplay,
      periodAudienceDisplay,
      audienceKey: aud.audienceKey,
      audienceVariant: aud.audienceLabel,
      marketCondition: sanitizeOpsText(r.marketCondition || r.market || 'Chung', 80) || 'Chung',
      dayType,
      dayTypeLabel: dayLabel,
      netValidFrom: validFrom,
      netValidTo: validTo,
      unit: sanitizeOpsText(r.unit || 'vé', 40) || 'vé',
      currency: NET_IMPORT_V4_CURRENCY,
      ctvPriceVnd,
      netVnd,
      note: sanitizeOpsText(r.note || '', 300),
      sourceFamily: foldVi(sourceFamily).includes('vin') ? 'VINWONDERS' : 'SUNWORLD',
      rowVersion: Math.max(1, Math.floor(Number(r.rowVersion) || 1))
    });
    seq += 1;
  }
  return out;
}

/* ============================================================================
 * 5. EXPORT PAYLOAD BUILDER (`NET_IMPORT_V4` — 17 COLS B..R)
 * ============================================================================ */

export function normalizeMasterNetV4Line(raw = {}, supplierCode = '') {
  const supCode = cleanOpsDocId(String(raw.supplierCode || supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  const productId = cleanOpsDocId(String(raw.productId || '').trim(), 64);
  const rateLineId = cleanOpsDocId(String(raw.rateLineId || '').trim(), 80);
  const ctvPriceVnd = parseOptionalIntVnd(raw.ctvPriceVnd ?? raw.ctvPrice ?? raw.ctvUnitVnd);
  const netVnd = parseOptionalIntVnd(raw.netVnd ?? raw.netUnitVnd);
  const unit = sanitizeOpsText(raw.unit || (raw.serviceType === 'ticket' ? 'vé' : 'phòng/đêm'), 40) || 'phòng/đêm';
  const netValidFrom = normalizeIsoDateStrict(raw.netValidFrom || raw.validFrom || '');
  const netValidTo = normalizeIsoDateStrict(raw.netValidTo || raw.validTo || '');
  const rowVersion = Math.max(1, Math.floor(Number(raw.rowVersion) || 1));

  return {
    ...raw,
    supplierCode: supCode,
    productId,
    rateLineId,
    productDisplay: sanitizeOpsText(raw.productDisplay || raw.ticketName || raw.roomName || productId, 180),
    periodAudienceDisplay: sanitizeOpsText(raw.periodAudienceDisplay || raw.audienceVariant || '', 180),
    audienceVariant: sanitizeOpsText(raw.audienceVariant || '', 100),
    marketCondition: sanitizeOpsText(raw.marketCondition || raw.market || 'Chung', 80) || 'Chung',
    netValidFrom,
    netValidTo,
    unit,
    currency: NET_IMPORT_V4_CURRENCY,
    ctvPriceVnd,
    netVnd,
    note: sanitizeOpsText(raw.note || '', 300),
    rowVersion
  };
}

/**
 * Builds the complete NET_IMPORT_V4 export payload matching `TimesTravel_MauNhapNET_Gon_v4.xlsx`
 * (sheet `NHAP_NET`, 17 columns B..R, 5 visible B..F, 12 hidden G..R, B2/C3/R3 metadata).
 */
export function buildNetV4ExportPayload({
  supplierCode = '',
  supplierName = '',
  periodYear = 2027,
  commonSource = '',
  lines = [],
  exportToken = '',
  nowMs = Date.now()
} = {}) {
  const supCode = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  const supName = sanitizeOpsText(supplierName || supCode || 'NCC', 120) || supCode || 'NCC';
  const token = String(exportToken || buildNetV4ExportToken(supCode, nowMs)).trim();
  const cleanSource = sanitizeOpsText(commonSource || '', 200);
  const filename = buildNetV4ExportFilename(supName, periodYear);
  const titleValue = buildNetV4SheetTitle(supName);
  const exportedAt = new Date(nowMs).toISOString();

  const normalizedRows = (Array.isArray(lines) ? lines : [])
    .filter((l) => l && typeof l === 'object')
    .map((raw, idx) => {
      const m = normalizeMasterNetV4Line(raw, supCode);
      const excelRowNumber = NET_IMPORT_V4_DATA_START_ROW + idx;
      const netAtExportVnd = m.netVnd;
      const cellsBtoR = [
        m.productDisplay,          // B
        m.periodAudienceDisplay,   // C
        m.ctvPriceVnd,             // D (read-only CTV price)
        m.netVnd,                  // E (single editable NET cell, null when waiting)
        m.note,                    // F (optional note)
        m.supplierCode,            // G (hidden)
        m.productId,               // H (hidden)
        m.rateLineId,              // I (hidden)
        m.audienceVariant,         // J (hidden)
        m.marketCondition,         // K (hidden)
        m.netValidFrom,            // L (hidden)
        m.netValidTo,              // M (hidden)
        m.unit,                    // N (hidden)
        NET_IMPORT_V4_CURRENCY,    // O (hidden: VND)
        netAtExportVnd,            // P (hidden: NET at export)
        m.rowVersion,              // Q (hidden: rowVersion)
        token                      // R (hidden: exportToken)
      ];
      return {
        rowNumber: excelRowNumber,
        ...m,
        netAtExportVnd,
        exportToken: token,
        ctvStatusLabel: m.ctvPriceVnd === null ? NET_V4_WAITING_CTV_LABEL : formatVndPlain(m.ctvPriceVnd),
        netStatusLabel: m.netVnd === null ? NET_V4_WAITING_LABEL : formatVndPlain(m.netVnd),
        cellsBtoR
      };
    });

  return {
    schema: NET_IMPORT_V4_SCHEMA,
    schemaMarker: NET_IMPORT_V4_SCHEMA,
    sheetName: NET_IMPORT_V4_SHEET_NAME,
    ignoredTabs: [...NET_IMPORT_V4_IGNORED_TABS],
    filename,
    supplierCode: supCode,
    supplierName: supName,
    periodYear: Number(periodYear) || getVnDateParts(nowMs).yyyy,
    exportToken: token,
    exportedAt,
    titleCell: NET_IMPORT_V4_TITLE_CELL,
    titleValue,
    sourceCell: NET_IMPORT_V4_SOURCE_CELL,
    commonSource: cleanSource,
    markerCell: NET_IMPORT_V4_MARKER_CELL,
    headerRow: NET_IMPORT_V4_HEADER_ROW,
    dataStartRow: NET_IMPORT_V4_DATA_START_ROW,
    totalColumns: NET_IMPORT_V4_COLUMNS.length,
    visibleColumns: [...NET_IMPORT_V4_VISIBLE_COLS],
    hiddenColumns: [...NET_IMPORT_V4_HIDDEN_COLS],
    columns: NET_IMPORT_V4_COLUMNS,
    rowCount: normalizedRows.length,
    rows: normalizedRows
  };
}

/* ============================================================================
 * 6. OVERLAP CHECK FOR "+ THÊM KỲ NET" & SECURITY CELL SCANNER
 * ============================================================================ */

/**
 * Checks whether a new NET period [newFrom, newTo] overlaps any existing NET line
 * for the same product + audienceVariant + marketCondition + dayType.
 */
export function checkNetPeriodOverlap(existingLines = [], candidate = {}) {
  const newFrom = normalizeIsoDateStrict(candidate.netValidFrom || candidate.validFrom || '');
  const newTo = normalizeIsoDateStrict(candidate.netValidTo || candidate.validTo || '');
  if (!newFrom || !newTo || newFrom > newTo) {
    return {
      ok: false,
      overlaps: false,
      error: 'INVALID_DATE_RANGE',
      message: 'Khoảng ngày kỳ NET không hợp lệ (Từ ngày phải <= Đến ngày theo chuẩn YYYY-MM-DD).'
    };
  }

  const candProductId = cleanOpsDocId(String(candidate.productId || '').trim(), 64);
  const candAud = foldVi(candidate.audienceVariant || candidate.audienceLabel || '');
  const candMkt = foldVi(candidate.marketCondition || candidate.market || 'chung');
  const candDay = normalizeDayType(candidate.dayType || '');
  const candExcludeId = cleanOpsDocId(String(candidate.excludeRateLineId || candidate.rateLineId || '').trim(), 80);

  const conflicts = [];
  for (const line of (Array.isArray(existingLines) ? existingLines : [])) {
    if (!line || typeof line !== 'object') continue;
    const lineId = cleanOpsDocId(String(line.rateLineId || '').trim(), 80);
    if (candExcludeId && lineId === candExcludeId) continue;
    if (cleanOpsDocId(String(line.productId || '').trim(), 64) !== candProductId) continue;
    if (foldVi(line.audienceVariant || line.audienceLabel || '') !== candAud) continue;
    if (foldVi(line.marketCondition || line.market || 'chung') !== candMkt) continue;
    const lineDay = normalizeDayType(line.dayType || '');
    if (candDay !== 'all' && lineDay !== 'all' && candDay !== lineDay) continue;

    const exFrom = normalizeIsoDateStrict(line.netValidFrom || line.validFrom || '');
    const exTo = normalizeIsoDateStrict(line.netValidTo || line.validTo || '');
    if (!exFrom || !exTo) continue;
    if (newFrom <= exTo && newTo >= exFrom) {
      conflicts.push({
        rateLineId: lineId,
        netValidFrom: exFrom,
        netValidTo: exTo
      });
    }
  }

  if (conflicts.length > 0) {
    return {
      ok: false,
      overlaps: true,
      error: 'NET_PERIOD_OVERLAP',
      conflicts,
      message: `Kỳ NET mới (${formatViDateShort(newFrom)}–${formatViDateShort(newTo)}) bị chồng lấn với ${conflicts.length} kỳ NET hiện có.`
    };
  }
  return { ok: true, overlaps: false, conflicts: [] };
}

function detectUnsafeCellContent(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' || typeof val === 'boolean') return '';
  const s = String(val);
  if (!s.trim()) return '';
  if (FORMULA_PREFIX_RE.test(s)) return 'FORMULA_BLOCKED';
  if (DANGEROUS_FORMULA_OR_MACRO_RE.test(s)) return 'MACRO_OR_FORMULA_BLOCKED';
  if (EXTERNAL_URL_RE.test(s)) return 'EXTERNAL_URL_BLOCKED';
  return '';
}

function parseStrictVndInputCell(raw) {
  if (raw === null || raw === undefined) return { kind: 'BLANK', value: null };
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { kind: 'BLANK', value: null };
    const unsafe = detectUnsafeCellContent(trimmed);
    if (unsafe) return { kind: 'UNSAFE', value: null, reason: unsafe };
    // Reject negative signs, letters, decimals, foreign currency symbols ($, USD, EUR, etc.)
    if (/[a-zA-Z$€£¥₩]/.test(trimmed)) return { kind: 'INVALID', value: null, reason: 'NON_NUMERIC_OR_CURRENCY' };
    if (trimmed.startsWith('-')) return { kind: 'NEGATIVE', value: null, reason: 'NEGATIVE_AMOUNT' };
    const compact = trimmed.replace(/\s+/g, '');
    let normalized = compact;
    if (/^\d{1,3}(?:\.\d{3})+$/.test(compact)) {
      normalized = compact.replace(/\./g, '');
    } else if (/^\d{1,3}(?:,\d{3})+$/.test(compact)) {
      normalized = compact.replace(/,/g, '');
    }
    if (!/^\d+$/.test(normalized)) return { kind: 'INVALID', value: null, reason: 'NOT_INTEGER_VND' };
    const n = Number(normalized);
    if (!Number.isSafeInteger(n)) return { kind: 'INVALID', value: null, reason: 'OVERFLOW_AMOUNT' };
    return { kind: 'VALID', value: n };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { kind: 'INVALID', value: null, reason: 'NON_FINITE' };
    if (raw < 0) return { kind: 'NEGATIVE', value: null, reason: 'NEGATIVE_AMOUNT' };
    if (!Number.isInteger(raw)) return { kind: 'INVALID', value: null, reason: 'NOT_INTEGER_VND' };
    return { kind: 'VALID', value: raw };
  }
  return { kind: 'INVALID', value: null, reason: 'UNSUPPORTED_TYPE' };
}

function extractRowFromInput(rawRow, fallbackRowNum) {
  if (!rawRow || typeof rawRow !== 'object') return null;
  if (Array.isArray(rawRow)) {
    // Array of 17 cells B..R
    return {
      rowNumber: fallbackRowNum,
      productDisplay: rawRow[0],
      periodAudienceDisplay: rawRow[1],
      ctvPriceVnd: rawRow[2],
      netVnd: rawRow[3],
      note: rawRow[4],
      supplierCode: rawRow[5],
      productId: rawRow[6],
      rateLineId: rawRow[7],
      audienceVariant: rawRow[8],
      marketCondition: rawRow[9],
      netValidFrom: rawRow[10],
      netValidTo: rawRow[11],
      unit: rawRow[12],
      currency: rawRow[13],
      netAtExportVnd: rawRow[14],
      rowVersion: rawRow[15],
      exportToken: rawRow[16]
    };
  }
  if (Array.isArray(rawRow.cellsBtoR)) {
    const arr = rawRow.cellsBtoR;
    return {
      rowNumber: Number(rawRow.rowNumber) || fallbackRowNum,
      productDisplay: rawRow.productDisplay ?? arr[0],
      periodAudienceDisplay: rawRow.periodAudienceDisplay ?? arr[1],
      ctvPriceVnd: rawRow.ctvPriceVnd !== undefined ? rawRow.ctvPriceVnd : arr[2],
      netVnd: rawRow.netVnd !== undefined ? rawRow.netVnd : arr[3],
      note: rawRow.note !== undefined ? rawRow.note : arr[4],
      supplierCode: rawRow.supplierCode ?? arr[5],
      productId: rawRow.productId ?? arr[6],
      rateLineId: rawRow.rateLineId ?? arr[7],
      audienceVariant: rawRow.audienceVariant ?? arr[8],
      marketCondition: rawRow.marketCondition ?? arr[9],
      netValidFrom: rawRow.netValidFrom ?? arr[10],
      netValidTo: rawRow.netValidTo ?? arr[11],
      unit: rawRow.unit ?? arr[12],
      currency: rawRow.currency ?? arr[13],
      netAtExportVnd: rawRow.netAtExportVnd !== undefined ? rawRow.netAtExportVnd : arr[14],
      rowVersion: rawRow.rowVersion !== undefined ? rawRow.rowVersion : arr[15],
      exportToken: rawRow.exportToken ?? arr[16]
    };
  }
  return {
    rowNumber: Number(rawRow.rowNumber) || fallbackRowNum,
    productDisplay: rawRow.productDisplay ?? rawRow.B,
    periodAudienceDisplay: rawRow.periodAudienceDisplay ?? rawRow.C,
    ctvPriceVnd: rawRow.ctvPriceVnd !== undefined ? rawRow.ctvPriceVnd : rawRow.D,
    netVnd: rawRow.netVnd !== undefined ? rawRow.netVnd : rawRow.E,
    note: rawRow.note !== undefined ? rawRow.note : rawRow.F,
    supplierCode: rawRow.supplierCode ?? rawRow.G,
    productId: rawRow.productId ?? rawRow.H,
    rateLineId: rawRow.rateLineId ?? rawRow.I,
    audienceVariant: rawRow.audienceVariant ?? rawRow.J,
    marketCondition: rawRow.marketCondition ?? rawRow.K,
    netValidFrom: rawRow.netValidFrom ?? rawRow.L,
    netValidTo: rawRow.netValidTo ?? rawRow.M,
    unit: rawRow.unit ?? rawRow.N,
    currency: rawRow.currency ?? rawRow.O,
    netAtExportVnd: rawRow.netAtExportVnd !== undefined ? rawRow.netAtExportVnd : rawRow.P,
    rowVersion: rawRow.rowVersion !== undefined ? rawRow.rowVersion : rawRow.Q,
    exportToken: rawRow.exportToken ?? rawRow.R
  };
}

/* ============================================================================
 * 7. SERVER-SIDE VALIDATION ENGINE (EXCEL IMPORT & DIRECT SAVE)
 * ============================================================================ */

/**
 * Validates an Excel `NHAP_NET` import payload 100% server-side.
 * - Reads ONLY `NHAP_NET` (ignores `VI_DU_VE`, `VI_DU_KS`).
 * - Blocks formulas, macros, external URLs.
 * - Verifies schemaMarker, exportToken, supplierCode, productId, rateLineId, dates, unit, currency=VND,
 *   rowVersion, duplicate keys, negative/invalid NET, NET=0 without C3/F source, and CTV price tamper.
 * - Blank NET cell -> skips & preserves existing NET (never deletes!).
 * - Warns when NET > CTV price without mutating CTV price.
 * - Returns 4 NET-02 counters + `canCommit = (errorCount === 0 && ctvModifiedCount === 0 && validCount > 0)` + 3-col previewRows.
 */
export function validateNetV4ImportPayload({
  supplierCode = '',
  masterLines = [],
  validExportTokens = null, // null = skip registry check only when explicitly omitted; Set/Array/Map = strict server check
  workbook = null,
  sheetName = '',
  schemaMarker = '',
  commonSource = '',
  hasMacro = false,
  fileName = '',
  rows = null,
  availableSheets = null
} = {}) {
  const targetSup = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  const fileErrors = [];
  const ignoredTabsSeen = [];

  // 1. Macro / file extension guard
  if (hasMacro === true || /\.xlsm$/i.test(String(fileName || '').trim())) {
    fileErrors.push({
      code: 'MACRO_WORKBOOK_BLOCKED',
      message: 'File chứa macro (.xlsm / vbaProject) bị chặn tuyệt đối.'
    });
  }

  // 2. Resolve NHAP_NET sheet exclusively; ignore VI_DU_VE & VI_DU_KS
  let effectiveSheetName = String(sheetName || workbook?.sheetName || '').trim();
  let effectiveMarker = String(schemaMarker || workbook?.schemaMarker || workbook?.R3 || '').trim();
  let effectiveSource = commonSource !== undefined && commonSource !== ''
    ? String(commonSource)
    : String(workbook?.commonSource ?? workbook?.C3 ?? '');
  let rawRows = Array.isArray(rows) ? rows : null;

  const sheetList = Array.isArray(availableSheets)
    ? availableSheets
    : (workbook?.sheets && typeof workbook.sheets === 'object' ? Object.keys(workbook.sheets) : []);

  for (const tab of sheetList) {
    const cleanTab = String(tab || '').trim();
    if (NET_IMPORT_V4_IGNORED_TABS.includes(cleanTab)) {
      ignoredTabsSeen.push(cleanTab);
    }
  }

  if (workbook && typeof workbook === 'object' && workbook.sheets && typeof workbook.sheets === 'object') {
    if (!workbook.sheets[NET_IMPORT_V4_SHEET_NAME]) {
      fileErrors.push({
        code: 'MISSING_NHAP_NET_SHEET',
        message: `Không tìm thấy tab bắt buộc "${NET_IMPORT_V4_SHEET_NAME}" trong file Excel.`
      });
      rawRows = [];
    } else {
      const sheetObj = workbook.sheets[NET_IMPORT_V4_SHEET_NAME];
      effectiveSheetName = NET_IMPORT_V4_SHEET_NAME;
      effectiveMarker = effectiveMarker || String(sheetObj?.schemaMarker || sheetObj?.R3 || '').trim();
      if (!effectiveSource) effectiveSource = String(sheetObj?.commonSource ?? sheetObj?.C3 ?? '');
      if (!rawRows) {
        rawRows = Array.isArray(sheetObj) ? sheetObj : (Array.isArray(sheetObj?.rows) ? sheetObj.rows : []);
      }
    }
  } else {
    if (effectiveSheetName && effectiveSheetName !== NET_IMPORT_V4_SHEET_NAME) {
      if (NET_IMPORT_V4_IGNORED_TABS.includes(effectiveSheetName)) {
        ignoredTabsSeen.push(effectiveSheetName);
      }
      fileErrors.push({
        code: 'WRONG_SHEET_NAME',
        message: `Chỉ được nhập từ tab "${NET_IMPORT_V4_SHEET_NAME}", không đọc tab "${effectiveSheetName}".`
      });
    }
    if (!rawRows) {
      rawRows = Array.isArray(workbook?.rows) ? workbook.rows : [];
    }
  }

  // Check unsafe content in commonSource (C3)
  const sourceUnsafe = detectUnsafeCellContent(effectiveSource);
  if (sourceUnsafe) {
    fileErrors.push({
      code: sourceUnsafe,
      message: `Ô nguồn NET chung (C3) chứa công thức hoặc đường dẫn ngoài không hợp lệ (${sourceUnsafe}).`
    });
  }
  const cleanCommonSource = sanitizeOpsText(effectiveSource, 200);

  if (effectiveMarker !== NET_IMPORT_V4_SCHEMA) {
    fileErrors.push({
      code: 'INVALID_SCHEMA_MARKER',
      message: `Mã mẫu R3 không khớp "${NET_IMPORT_V4_SCHEMA}" (nhận được: "${effectiveMarker || 'trống'}").`
    });
  }

  // Index authoritative master lines
  const masterByLineId = new Map();
  for (const mRaw of (Array.isArray(masterLines) ? masterLines : [])) {
    if (!mRaw || typeof mRaw !== 'object') continue;
    const m = normalizeMasterNetV4Line(mRaw, targetSup);
    if (m.rateLineId) masterByLineId.set(m.rateLineId, m);
  }

  // Normalize validExportTokens registry if provided
  let tokenSet = null;
  if (validExportTokens instanceof Set) {
    tokenSet = validExportTokens;
  } else if (Array.isArray(validExportTokens)) {
    tokenSet = new Set(validExportTokens.map((t) => String(t || '').trim()).filter(Boolean));
  } else if (validExportTokens instanceof Map) {
    tokenSet = new Set(validExportTokens.keys());
  }

  let validCount = 0;
  let skippedBlankCount = 0;
  let errorCount = fileErrors.length;
  let ctvModifiedCount = 0;
  let warningCount = 0;
  let unchangedCount = 0;

  const seenKeys = new Map();
  const previewRows = [];
  const validUpdates = [];

  for (let i = 0; i < rawRows.length; i += 1) {
    const rec = extractRowFromInput(rawRows[i], NET_IMPORT_V4_DATA_START_ROW + i);
    if (!rec) continue;

    // Skip completely empty trailing rows
    const allEmpty = [
      rec.productDisplay, rec.periodAudienceDisplay, rec.ctvPriceVnd, rec.netVnd, rec.note,
      rec.supplierCode, rec.productId, rec.rateLineId
    ].every((v) => v === null || v === undefined || String(v).trim() === '');
    if (allEmpty) continue;

    const rowErrors = [];
    const rowWarnings = [];

    // Security scan every cell for formulas / macros / external URLs
    const fieldsToScan = [
      ['B', rec.productDisplay],
      ['C', rec.periodAudienceDisplay],
      ['D', rec.ctvPriceVnd],
      ['E', rec.netVnd],
      ['F', rec.note],
      ['G', rec.supplierCode],
      ['H', rec.productId],
      ['I', rec.rateLineId],
      ['J', rec.audienceVariant],
      ['K', rec.marketCondition],
      ['L', rec.netValidFrom],
      ['M', rec.netValidTo],
      ['N', rec.unit],
      ['O', rec.currency],
      ['R', rec.exportToken]
    ];
    for (const [colLet, cellVal] of fieldsToScan) {
      const unsafe = detectUnsafeCellContent(cellVal);
      if (unsafe) {
        rowErrors.push({
          code: unsafe,
          col: colLet,
          message: `Ô ${colLet}${rec.rowNumber} chứa công thức/macro/URL ngoài bị chặn (${unsafe}).`
        });
      }
    }

    const rowSup = cleanOpsDocId(String(rec.supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
    const rowProdId = cleanOpsDocId(String(rec.productId || '').trim(), 64);
    const rowLineId = cleanOpsDocId(String(rec.rateLineId || '').trim(), 80);
    const rowToken = String(rec.exportToken || '').trim();
    const rowCurrency = String(rec.currency || '').trim().toUpperCase();
    const rowUnit = sanitizeOpsText(rec.unit || '', 40);
    const rowFrom = normalizeIsoDateStrict(rec.netValidFrom || '');
    const rowTo = normalizeIsoDateStrict(rec.netValidTo || '');
    const rowVerNum = Number(rec.rowVersion);

    if (!rowSup || (targetSup && rowSup !== targetSup)) {
      rowErrors.push({
        code: 'SUPPLIER_MISMATCH',
        col: 'G',
        message: `Mã NCC cột G ("${rowSup || 'trống'}") không khớp NCC đang mở ("${targetSup}").`
      });
    }

    if (!rowToken) {
      rowErrors.push({
        code: 'MISSING_EXPORT_TOKEN',
        col: 'R',
        message: 'Thiếu mã lượt xuất kỹ thuật (cột R).'
      });
    } else if (tokenSet !== null && !tokenSet.has(rowToken)) {
      rowErrors.push({
        code: 'INVALID_EXPORT_TOKEN',
        col: 'R',
        message: `Mã lượt xuất kỹ thuật "${rowToken}" không hợp lệ hoặc không thuộc NCC này.`
      });
    }

    if (rowCurrency !== NET_IMPORT_V4_CURRENCY) {
      rowErrors.push({
        code: 'INVALID_CURRENCY_VND_ONLY',
        col: 'O',
        message: `Tiền tệ cột O phải là VND (không hỗ trợ quy đổi ngoại tệ "${rowCurrency || 'trống'}").`
      });
    }

    if ((rec.netValidFrom && !rowFrom) || (rec.netValidTo && !rowTo) || (rowFrom && rowTo && rowFrom > rowTo)) {
      rowErrors.push({
        code: 'INVALID_DATE_RANGE',
        col: 'L',
        message: `Khoảng ngày NET (${rec.netValidFrom || ''} – ${rec.netValidTo || ''}) không hợp lệ.`
      });
    }

    const master = rowLineId ? masterByLineId.get(rowLineId) : null;
    if (!master) {
      rowErrors.push({
        code: 'UNKNOWN_RATE_LINE',
        col: 'I',
        message: `Mã dòng giá "${rowLineId || 'trống'}" không tồn tại trong NCC (không tự tạo SP/NCC mới).`
      });
    } else {
      if (rowProdId !== master.productId) {
        rowErrors.push({
          code: 'PRODUCT_ID_MISMATCH',
          col: 'H',
          message: `Mã SP/DV cột H ("${rowProdId}") không khớp dòng giá gốc ("${master.productId}").`
        });
      }
      if (rowUnit && foldVi(rowUnit) !== foldVi(master.unit)) {
        rowErrors.push({
          code: 'UNIT_MISMATCH',
          col: 'N',
          message: `Đơn vị cột N ("${rowUnit}") lệch đơn vị gốc ("${master.unit}").`
        });
      }
      if ((master.netValidFrom && rowFrom !== master.netValidFrom) || (master.netValidTo && rowTo !== master.netValidTo)) {
        rowErrors.push({
          code: 'DATE_PERIOD_MISMATCH',
          col: 'L',
          message: `Kỳ ngày NET trong file (${rowFrom}..${rowTo}) không khớp dòng gốc (${master.netValidFrom}..${master.netValidTo}).`
        });
      }
      if (!Number.isInteger(rowVerNum) || rowVerNum !== master.rowVersion) {
        rowErrors.push({
          code: 'ROW_VERSION_CONFLICT',
          col: 'Q',
          message: `Phiên bản dòng (Q=${rec.rowVersion ?? 'trống'}) đã cũ so với máy chủ (v${master.rowVersion}) — có người khác vừa cập nhật, vui lòng tải lại mẫu mới.`
        });
      }
    }

    // Duplicate key detection inside file
    const dupKey = [
      rowSup,
      rowProdId,
      rowLineId,
      foldVi(rec.audienceVariant || ''),
      foldVi(rec.marketCondition || ''),
      rowFrom,
      rowTo
    ].join('|');
    if (rowLineId && seenKeys.has(dupKey)) {
      rowErrors.push({
        code: 'DUPLICATE_KEY_IN_FILE',
        col: 'I',
        message: `Trùng khóa dòng giá "${rowLineId}" với dòng ${seenKeys.get(dupKey)} trong cùng file.`
      });
    } else if (rowLineId) {
      seenKeys.set(dupKey, rec.rowNumber);
    }

    // Check Column D (CTV Price) tampering against authoritative server master
    let isCtvModified = false;
    if (master) {
      const ctvParsed = parseStrictVndInputCell(rec.ctvPriceVnd);
      const expectedCtv = master.ctvPriceVnd;
      if (expectedCtv === null) {
        if (ctvParsed.kind !== 'BLANK') {
          isCtvModified = true;
        }
      } else {
        if (ctvParsed.kind !== 'VALID' || ctvParsed.value !== expectedCtv) {
          isCtvModified = true;
        }
      }
    }

    // Parse Column E (NET VND)
    const netParsed = parseStrictVndInputCell(rec.netVnd);
    const cleanNote = sanitizeOpsText(rec.note ?? '', 300);

    if (netParsed.kind === 'NEGATIVE') {
      rowErrors.push({
        code: 'NEGATIVE_NET_AMOUNT',
        col: 'E',
        message: 'Giá NET không được là số âm.'
      });
    } else if (netParsed.kind === 'INVALID') {
      rowErrors.push({
        code: 'INVALID_NET_AMOUNT',
        col: 'E',
        message: `Giá NET không hợp lệ (${netParsed.reason}) — phải là số nguyên VND >= 0.`
      });
    } else if (netParsed.kind === 'UNSAFE') {
      // Already recorded in cell scanner
    } else if (netParsed.kind === 'VALID' && netParsed.value === 0) {
      if (!cleanCommonSource && !cleanNote) {
        rowErrors.push({
          code: 'ZERO_NET_REQUIRES_SOURCE_CONFIRMATION',
          col: 'E',
          message: 'NET = 0 bắt buộc có xác nhận nguồn ở ô C3 hoặc Ghi chú cột F.'
        });
      }
    }

    const displayLabel = sanitizeOpsText(
      [
        master?.productDisplay || rec.productDisplay || rowProdId || `Dòng ${rec.rowNumber}`,
        master?.periodAudienceDisplay || rec.periodAudienceDisplay || ''
      ].filter(Boolean).join(' · '),
      220
    );

    const oldNetVnd = master ? master.netVnd : null;
    const oldNote = master ? master.note : '';
    const oldNetLabel = oldNetVnd === null ? NET_V4_WAITING_LABEL : formatVndPlain(oldNetVnd);

    let status = 'VALID';
    let resultLabel = 'Hợp lệ';
    let netChangeDisplay = '';
    let willWrite = false;

    if (isCtvModified) {
      ctvModifiedCount += 1;
      status = 'CTV_MODIFIED';
      const ctvErr = {
        code: 'CTV_PRICE_MODIFIED',
        col: 'D',
        message: `Cột Giá CTV (D) bị sửa lệch giá nguồn (${master?.ctvPriceVnd === null ? NET_V4_WAITING_CTV_LABEL : formatVndPlain(master.ctvPriceVnd)}).`
      };
      rowErrors.push(ctvErr);
      if (rowErrors.length > 1) {
        // Also has structural/NET errors alongside CTV tamper
        errorCount += 1;
      }
      netChangeDisplay = `${oldNetLabel} -> ${netParsed.kind === 'VALID' ? formatVndPlain(netParsed.value) : (netParsed.kind === 'BLANK' ? 'Trống' : String(rec.netVnd ?? ''))}`;
      resultLabel = `Giá CTV bị sửa: ${rowErrors.map((e) => e.message).join('; ')}`;
    } else if (rowErrors.length > 0) {
      errorCount += 1;
      status = 'ERROR';
      netChangeDisplay = `${oldNetLabel} -> ${netParsed.kind === 'VALID' ? formatVndPlain(netParsed.value) : (netParsed.kind === 'BLANK' ? 'Trống' : String(rec.netVnd ?? ''))}`;
      resultLabel = `Lỗi: ${rowErrors.map((e) => e.message).join('; ')}`;
    } else if (netParsed.kind === 'BLANK') {
      // Blank NET -> skip & preserve old NET (never auto-deletes!)
      skippedBlankCount += 1;
      status = 'SKIPPED_BLANK';
      netChangeDisplay = `Giữ nguyên (${oldNetLabel})`;
      resultLabel = 'Bỏ qua: NET trống (giữ NET cũ)';
    } else {
      const nextNetVnd = netParsed.value;
      const netChanged = nextNetVnd !== oldNetVnd;
      const noteChanged = cleanNote !== oldNote;

      if (master && master.ctvPriceVnd !== null && nextNetVnd > master.ctvPriceVnd) {
        warningCount += 1;
        rowWarnings.push({
          code: 'NET_EXCEEDS_CTV',
          col: 'E',
          message: `Cảnh báo: NET (${formatVndPlain(nextNetVnd)}) cao hơn Giá CTV (${formatVndPlain(master.ctvPriceVnd)}) — không tự sửa giá bán.`
        });
      }

      if (!netChanged && !noteChanged) {
        unchangedCount += 1;
        status = 'UNCHANGED';
        netChangeDisplay = `Không đổi (${oldNetLabel})`;
        resultLabel = 'Không thay đổi';
      } else {
        validCount += 1;
        willWrite = true;
        status = 'VALID';
        netChangeDisplay = `${oldNetLabel} -> ${formatVndPlain(nextNetVnd)}`;
        resultLabel = rowWarnings.length > 0
          ? `Hợp lệ (${rowWarnings[0].message})`
          : 'Hợp lệ';
        validUpdates.push({
          rowNumber: rec.rowNumber,
          supplierCode: targetSup || master.supplierCode,
          productId: master.productId,
          rateLineId: master.rateLineId,
          oldNetVnd,
          newNetVnd: nextNetVnd,
          ctvPriceVnd: master.ctvPriceVnd,
          oldNote,
          newNote: cleanNote,
          oldRowVersion: master.rowVersion,
          newRowVersion: master.rowVersion + 1,
          exportToken: rowToken,
          warnings: rowWarnings
        });
      }
    }

    previewRows.push({
      rowNumber: rec.rowNumber,
      rateLineId: rowLineId,
      productId: rowProdId,
      productAudienceLabel: displayLabel,
      netChangeDisplay,
      resultLabel,
      oldNetVnd,
      newNetVnd: netParsed.kind === 'VALID' ? netParsed.value : oldNetVnd,
      ctvPriceVnd: master ? master.ctvPriceVnd : null,
      oldNote,
      newNote: cleanNote,
      status,
      willWrite,
      errors: rowErrors,
      warnings: rowWarnings
    });
  }

  const canCommit = Boolean(errorCount === 0 && ctvModifiedCount === 0 && validCount > 0);
  const allErrors = [
    ...fileErrors,
    ...previewRows.flatMap((r) => r.errors.map((e) => ({ rowNumber: r.rowNumber, rateLineId: r.rateLineId, ...e })))
  ];
  const allWarnings = previewRows.flatMap((r) => r.warnings.map((w) => ({ rowNumber: r.rowNumber, rateLineId: r.rateLineId, ...w })));

  return {
    ok: true,
    schema: NET_IMPORT_V4_SCHEMA,
    sheetName: effectiveSheetName || NET_IMPORT_V4_SHEET_NAME,
    supplierCode: targetSup,
    commonSource: cleanCommonSource,
    ignoredTabsSeen: Array.from(new Set(ignoredTabsSeen)),
    counts: {
      validCount,
      skippedBlankCount,
      errorCount,
      ctvModifiedCount,
      ctvPriceModifiedCount: ctvModifiedCount,
      warningCount,
      unchangedCount,
      totalRows: previewRows.length
    },
    validCount,
    skippedBlankCount,
    errorCount,
    ctvModifiedCount,
    ctvPriceModifiedCount: ctvModifiedCount,
    warningCount,
    unchangedCount,
    canCommit,
    previewRows,
    validUpdates,
    fileErrors,
    errors: allErrors,
    warnings: allWarnings
  };
}

/**
 * Validates direct-edit changes (`net_v4_save_direct`) + optional `+ Thêm kỳ NET` new periods
 * using the exact same business invariants as Excel import (zero partial silent write, no CTV mutation).
 */
export function validateDirectNetV4Changes({
  supplierCode = '',
  masterLines = [],
  changes = [],
  newPeriods = [],
  commonSource = ''
} = {}) {
  const targetSup = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  const cleanCommonSource = sanitizeOpsText(commonSource || '', 200);

  const masterByLineId = new Map();
  const workingLines = [];
  for (const mRaw of (Array.isArray(masterLines) ? masterLines : [])) {
    if (!mRaw || typeof mRaw !== 'object') continue;
    const m = normalizeMasterNetV4Line(mRaw, targetSup);
    if (m.rateLineId) masterByLineId.set(m.rateLineId, m);
    workingLines.push(m);
  }

  let validCount = 0;
  let skippedBlankCount = 0;
  let errorCount = 0;
  let ctvModifiedCount = 0;
  let warningCount = 0;
  let unchangedCount = 0;
  const previewRows = [];
  const validUpdates = [];
  const validNewPeriods = [];

  const seenLineIds = new Set();

  // 1. Validate direct edits to existing lines
  for (let i = 0; i < (Array.isArray(changes) ? changes.length : 0); i += 1) {
    const ch = changes[i];
    if (!ch || typeof ch !== 'object') continue;
    const rowNumber = i + 1;
    const lineId = cleanOpsDocId(String(ch.rateLineId || '').trim(), 80);
    const master = lineId ? masterByLineId.get(lineId) : null;
    const rowErrors = [];
    const rowWarnings = [];

    if (!master) {
      rowErrors.push({
        code: 'UNKNOWN_RATE_LINE',
        message: `Mã dòng giá "${lineId || 'trống'}" không tồn tại trong NCC (không tự tạo SP/NCC mới).`
      });
    } else {
      if (seenLineIds.has(lineId)) {
        rowErrors.push({
          code: 'DUPLICATE_KEY_IN_REQUEST',
          message: `Trùng dòng giá "${lineId}" trong cùng lần lưu.`
        });
      }
      seenLineIds.add(lineId);

      if (ch.rowVersion !== undefined && ch.rowVersion !== null && ch.rowVersion !== '') {
        const ver = Number(ch.rowVersion);
        if (!Number.isInteger(ver) || ver !== master.rowVersion) {
          rowErrors.push({
            code: 'ROW_VERSION_CONFLICT',
            message: `Phiên bản dòng (${ch.rowVersion}) đã cũ so với máy chủ (v${master.rowVersion}).`
          });
        }
      }
      // Reject any attempt to mutate CTV price via direct save
      if (ch.ctvPriceVnd !== undefined) {
        const ctvParsed = parseStrictVndInputCell(ch.ctvPriceVnd);
        const expected = master.ctvPriceVnd;
        const mismatch = expected === null
          ? ctvParsed.kind !== 'BLANK'
          : (ctvParsed.kind !== 'VALID' || ctvParsed.value !== expected);
        if (mismatch) {
          ctvModifiedCount += 1;
          rowErrors.push({
            code: 'CTV_PRICE_MODIFIED',
            message: 'Không được phép ghi đè Giá CTV trong luồng nhập NET.'
          });
        }
      }
    }

    const noteUnsafe = detectUnsafeCellContent(ch.note);
    if (noteUnsafe) {
      rowErrors.push({ code: noteUnsafe, message: `Ghi chú chứa nội dung không hợp lệ (${noteUnsafe}).` });
    }
    const cleanNote = ch.note !== undefined ? sanitizeOpsText(ch.note, 300) : (master?.note || '');
    const netParsed = parseStrictVndInputCell(ch.netVnd);

    if (netParsed.kind === 'NEGATIVE') {
      rowErrors.push({ code: 'NEGATIVE_NET_AMOUNT', message: 'Giá NET không được là số âm.' });
    } else if (netParsed.kind === 'INVALID' || netParsed.kind === 'UNSAFE') {
      rowErrors.push({ code: netParsed.reason || 'INVALID_NET_AMOUNT', message: 'Giá NET phải là số nguyên VND >= 0.' });
    } else if (netParsed.kind === 'VALID' && netParsed.value === 0) {
      if (!cleanCommonSource && !cleanNote) {
        rowErrors.push({
          code: 'ZERO_NET_REQUIRES_SOURCE_CONFIRMATION',
          message: 'NET = 0 bắt buộc có xác nhận nguồn ở Nguồn NET chung hoặc Ghi chú.'
        });
      }
    }

    const oldNetVnd = master ? master.netVnd : null;
    const oldNote = master ? master.note : '';
    const oldNetLabel = oldNetVnd === null ? NET_V4_WAITING_LABEL : formatVndPlain(oldNetVnd);
    const displayLabel = master
      ? `${master.productDisplay} · ${master.periodAudienceDisplay}`
      : (lineId || `Dòng ${rowNumber}`);

    let status = 'VALID';
    let resultLabel = 'Hợp lệ';
    let netChangeDisplay = '';
    let willWrite = false;

    if (rowErrors.some((e) => e.code === 'CTV_PRICE_MODIFIED')) {
      status = 'CTV_MODIFIED';
      if (rowErrors.length > 1) errorCount += 1;
      netChangeDisplay = `${oldNetLabel} -> ${netParsed.kind === 'VALID' ? formatVndPlain(netParsed.value) : 'Trống'}`;
      resultLabel = `Giá CTV bị sửa: ${rowErrors.map((e) => e.message).join('; ')}`;
    } else if (rowErrors.length > 0) {
      errorCount += 1;
      status = 'ERROR';
      netChangeDisplay = `${oldNetLabel} -> ${netParsed.kind === 'VALID' ? formatVndPlain(netParsed.value) : 'Trống'}`;
      resultLabel = `Lỗi: ${rowErrors.map((e) => e.message).join('; ')}`;
    } else if (netParsed.kind === 'BLANK' && ch.clearNet !== true) {
      // Blank NET keeps old NET (unless note changed alone)
      if (cleanNote !== oldNote) {
        validCount += 1;
        willWrite = true;
        status = 'VALID';
        netChangeDisplay = `Giữ nguyên (${oldNetLabel}) · Cập nhật ghi chú`;
        resultLabel = 'Hợp lệ';
        validUpdates.push({
          rowNumber,
          supplierCode: targetSup || master.supplierCode,
          productId: master.productId,
          rateLineId: master.rateLineId,
          oldNetVnd,
          newNetVnd: oldNetVnd,
          ctvPriceVnd: master.ctvPriceVnd,
          oldNote,
          newNote: cleanNote,
          oldRowVersion: master.rowVersion,
          newRowVersion: master.rowVersion + 1,
          exportToken: '',
          warnings: []
        });
      } else {
        skippedBlankCount += 1;
        status = 'SKIPPED_BLANK';
        netChangeDisplay = `Giữ nguyên (${oldNetLabel})`;
        resultLabel = 'Bỏ qua: NET trống (giữ NET cũ)';
      }
    } else {
      const nextNetVnd = ch.clearNet === true ? null : netParsed.value;
      const netChanged = nextNetVnd !== oldNetVnd;
      const noteChanged = cleanNote !== oldNote;

      if (master && master.ctvPriceVnd !== null && nextNetVnd !== null && nextNetVnd > master.ctvPriceVnd) {
        warningCount += 1;
        rowWarnings.push({
          code: 'NET_EXCEEDS_CTV',
          message: `Cảnh báo: NET (${formatVndPlain(nextNetVnd)}) cao hơn Giá CTV (${formatVndPlain(master.ctvPriceVnd)}) — không tự sửa giá bán.`
        });
      }

      if (!netChanged && !noteChanged) {
        unchangedCount += 1;
        status = 'UNCHANGED';
        netChangeDisplay = `Không đổi (${oldNetLabel})`;
        resultLabel = 'Không thay đổi';
      } else {
        validCount += 1;
        willWrite = true;
        status = 'VALID';
        netChangeDisplay = `${oldNetLabel} -> ${nextNetVnd === null ? NET_V4_WAITING_LABEL : formatVndPlain(nextNetVnd)}`;
        resultLabel = rowWarnings.length > 0 ? `Hợp lệ (${rowWarnings[0].message})` : 'Hợp lệ';
        validUpdates.push({
          rowNumber,
          supplierCode: targetSup || master.supplierCode,
          productId: master.productId,
          rateLineId: master.rateLineId,
          oldNetVnd,
          newNetVnd: nextNetVnd,
          ctvPriceVnd: master.ctvPriceVnd,
          oldNote,
          newNote: cleanNote,
          oldRowVersion: master.rowVersion,
          newRowVersion: master.rowVersion + 1,
          exportToken: '',
          warnings: rowWarnings
        });
      }
    }

    previewRows.push({
      rowNumber,
      rateLineId: lineId,
      productId: master?.productId || '',
      productAudienceLabel: displayLabel,
      netChangeDisplay,
      resultLabel,
      oldNetVnd,
      newNetVnd: netParsed.kind === 'VALID' ? netParsed.value : oldNetVnd,
      ctvPriceVnd: master ? master.ctvPriceVnd : null,
      oldNote,
      newNote: cleanNote,
      status,
      willWrite,
      errors: rowErrors,
      warnings: rowWarnings
    });
  }

  // 2. Validate `+ Thêm kỳ NET` (with strict overlap check; NEVER changes CTV period!)
  for (let j = 0; j < (Array.isArray(newPeriods) ? newPeriods.length : 0); j += 1) {
    const np = newPeriods[j];
    if (!np || typeof np !== 'object') continue;
    const rowNumber = (Array.isArray(changes) ? changes.length : 0) + j + 1;
    const baseLineId = cleanOpsDocId(String(np.baseRateLineId || '').trim(), 80);
    const baseLine = baseLineId ? masterByLineId.get(baseLineId) : workingLines.find(
      (l) => l.productId === cleanOpsDocId(String(np.productId || '').trim(), 64)
    );
    const rowErrors = [];
    const rowWarnings = [];

    if (!baseLine) {
      rowErrors.push({
        code: 'BASE_PRODUCT_NOT_FOUND',
        message: 'Không tìm thấy sản phẩm/hạng gốc để thêm kỳ NET (không tự tạo SP mới).'
      });
    }

    const newFrom = normalizeIsoDateStrict(np.netValidFrom || np.validFrom || '');
    const newTo = normalizeIsoDateStrict(np.netValidTo || np.validTo || '');
    const netParsed = parseStrictVndInputCell(np.netVnd);
    const cleanNote = sanitizeOpsText(np.note || '', 300);

    const overlapRes = baseLine
      ? checkNetPeriodOverlap(workingLines, {
          productId: baseLine.productId,
          audienceVariant: np.audienceVariant || baseLine.audienceVariant,
          marketCondition: np.marketCondition || baseLine.marketCondition,
          dayType: np.dayType || baseLine.dayType,
          netValidFrom: newFrom,
          netValidTo: newTo
        })
      : { ok: false, error: 'BASE_PRODUCT_NOT_FOUND', message: 'Thiếu sản phẩm gốc.' };

    if (!overlapRes.ok) {
      rowErrors.push({
        code: overlapRes.error,
        message: overlapRes.message,
        conflicts: overlapRes.conflicts || []
      });
    }

    if (netParsed.kind === 'NEGATIVE') {
      rowErrors.push({ code: 'NEGATIVE_NET_AMOUNT', message: 'Giá NET không được là số âm.' });
    } else if (netParsed.kind === 'INVALID' || netParsed.kind === 'UNSAFE') {
      rowErrors.push({ code: netParsed.reason || 'INVALID_NET_AMOUNT', message: 'Giá NET kỳ mới phải là số nguyên VND >= 0.' });
    } else if (netParsed.kind === 'VALID' && netParsed.value === 0 && !cleanCommonSource && !cleanNote) {
      rowErrors.push({
        code: 'ZERO_NET_REQUIRES_SOURCE_CONFIRMATION',
        message: 'NET = 0 bắt buộc có xác nhận nguồn ở Nguồn NET chung hoặc Ghi chú.'
      });
    }

    if (rowErrors.length > 0) {
      errorCount += 1;
      previewRows.push({
        rowNumber,
        rateLineId: '',
        productId: baseLine?.productId || String(np.productId || ''),
        productAudienceLabel: `${baseLine?.productDisplay || np.productId || 'Kỳ NET mới'} · ${formatViDateShort(newFrom)}–${formatViDateShort(newTo)}`,
        netChangeDisplay: `Thêm kỳ NET -> ${netParsed.kind === 'VALID' ? formatVndPlain(netParsed.value) : NET_V4_WAITING_LABEL}`,
        resultLabel: `Lỗi: ${rowErrors.map((e) => e.message).join('; ')}`,
        status: 'ERROR',
        willWrite: false,
        errors: rowErrors,
        warnings: rowWarnings
      });
      continue;
    }

    const nextNetVnd = netParsed.kind === 'VALID' ? netParsed.value : null;
    if (baseLine.ctvPriceVnd !== null && nextNetVnd !== null && nextNetVnd > baseLine.ctvPriceVnd) {
      warningCount += 1;
      rowWarnings.push({
        code: 'NET_EXCEEDS_CTV',
        message: `Cảnh báo: NET (${formatVndPlain(nextNetVnd)}) cao hơn Giá CTV (${formatVndPlain(baseLine.ctvPriceVnd)}) — không tự sửa giá bán.`
      });
    }

    const newRateLineId = cleanOpsDocId(
      np.rateLineId || `${baseLine.productId}_NET_${newFrom.replace(/-/g, '')}_${newTo.replace(/-/g, '')}_${normalizeDayType(np.dayType || baseLine.dayType)}`,
      80
    );
    const createdLine = normalizeMasterNetV4Line({
      ...baseLine,
      rateLineId: newRateLineId,
      audienceVariant: sanitizeOpsText(np.audienceVariant || baseLine.audienceVariant, 100),
      marketCondition: sanitizeOpsText(np.marketCondition || baseLine.marketCondition, 80),
      dayType: normalizeDayType(np.dayType || baseLine.dayType),
      netValidFrom: newFrom,
      netValidTo: newTo,
      periodAudienceDisplay: sanitizeOpsText(
        np.periodAudienceDisplay || [baseLine.seasonLabel, baseLine.dayTypeLabel, `${formatViDateShort(newFrom)}–${formatViDateShort(newTo)}`].filter(Boolean).join(' · '),
        180
      ),
      // Keep original CTV price strictly unchanged
      ctvPriceVnd: baseLine.ctvPriceVnd,
      netVnd: nextNetVnd,
      note: cleanNote,
      isCustomNetPeriod: true,
      rowVersion: 1
    }, targetSup);

    workingLines.push(createdLine);
    validCount += 1;
    validNewPeriods.push({
      rowNumber,
      line: createdLine,
      warnings: rowWarnings
    });
    previewRows.push({
      rowNumber,
      rateLineId: newRateLineId,
      productId: createdLine.productId,
      productAudienceLabel: `${createdLine.productDisplay} · ${createdLine.periodAudienceDisplay}`,
      netChangeDisplay: `Thêm kỳ NET -> ${nextNetVnd === null ? NET_V4_WAITING_LABEL : formatVndPlain(nextNetVnd)}`,
      resultLabel: rowWarnings.length > 0 ? `Hợp lệ (${rowWarnings[0].message})` : 'Hợp lệ (Thêm kỳ NET)',
      oldNetVnd: null,
      newNetVnd: nextNetVnd,
      ctvPriceVnd: createdLine.ctvPriceVnd,
      status: 'VALID_NEW_PERIOD',
      willWrite: true,
      errors: [],
      warnings: rowWarnings
    });
  }

  const canCommit = Boolean(errorCount === 0 && ctvModifiedCount === 0 && validCount > 0);
  const allErrors = previewRows.flatMap((r) => r.errors.map((e) => ({ rowNumber: r.rowNumber, rateLineId: r.rateLineId, ...e })));
  const allWarnings = previewRows.flatMap((r) => r.warnings.map((w) => ({ rowNumber: r.rowNumber, rateLineId: r.rateLineId, ...w })));

  return {
    ok: true,
    supplierCode: targetSup,
    commonSource: cleanCommonSource,
    counts: {
      validCount,
      skippedBlankCount,
      errorCount,
      ctvModifiedCount,
      ctvPriceModifiedCount: ctvModifiedCount,
      warningCount,
      unchangedCount,
      totalRows: previewRows.length
    },
    validCount,
    skippedBlankCount,
    errorCount,
    ctvModifiedCount,
    ctvPriceModifiedCount: ctvModifiedCount,
    warningCount,
    unchangedCount,
    canCommit,
    previewRows,
    validUpdates,
    validNewPeriods,
    errors: allErrors,
    warnings: allWarnings
  };
}

/* ============================================================================
 * 8. ORDER LOOKUP ENGINE: TICKETS (`order_lookup_ticket_net`) & HOTELS (`order_lookup_hotel_net`)
 * ============================================================================ */

function getIsoDayOfWeekUtc(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun, 1=Mon..5=Fri, 6=Sat
}

function addIsoDays(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function classifyNightDayType(isoDate, weekendDays = null, holidayDates = null) {
  const holidays = Array.isArray(holidayDates) ? holidayDates : [];
  if (holidays.includes(isoDate)) return 'holiday';
  const dow = getIsoDayOfWeekUtc(isoDate);
  // Default hospitality mapping: Fri (5) = weekday, Sat (6) & Sun (0) = weekend
  // (so 2027-02-19 Fri = weekday & 2027-02-20 Sat = weekend!)
  const wkDays = Array.isArray(weekendDays) && weekendDays.length > 0 ? weekendDays : [6, 0];
  return wkDays.includes(dow) ? 'weekend' : 'weekday';
}

function matchesDateWindow(line, isoDate) {
  const from = normalizeIsoDateStrict(line.netValidFrom || line.validFrom || '');
  const to = normalizeIsoDateStrict(line.netValidTo || line.validTo || '');
  const targetYear = Number(isoDate.slice(0, 4));

  // Never extrapolate 2026 prices into 2027 without verified 2027 period
  if (isExpiredLineForYear(to, targetYear, line)) return false;
  if (targetYear >= 2027 && !to && line.verifiedFor2027 !== true) return false;
  if (from && isoDate < from) return false;
  if (to && isoDate > to) return false;
  return true;
}

function matchesMarketFilter(lineMarket, requestedMarket) {
  const req = foldVi(requestedMarket || '');
  if (!req || req === 'all' || req === 'chung') return true;
  const lm = foldVi(lineMarket || '');
  if (!lm || lm === 'all' || lm === 'chung') return true;
  return lm === req || lm.includes(req) || req.includes(lm);
}

function normalizePositiveVndOrNull(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

function resolveLineMinNights(line = {}) {
  const raw = line.minNights ?? line.minStayNights ?? line.minimumNights ?? line.minStay ?? 1;
  const n = Math.floor(Number(raw) || 1);
  return n >= 1 ? n : 1;
}

function isDateInBlackout(line = {}, isoDate = '') {
  const cleanDate = normalizeIsoDateStrict(isoDate);
  if (!cleanDate) return false;
  const rawList = line.blackoutDates ?? line.excludedDates ?? line.blackouts ?? null;
  const entries = Array.isArray(rawList)
    ? rawList
    : (typeof rawList === 'string' && rawList.trim() ? rawList.split(/[,;\n]+/) : []);
  for (const item of entries) {
    if (!item) continue;
    if (typeof item === 'string') {
      const s = item.trim();
      if (!s) continue;
      const singleIso = normalizeIsoDateStrict(s) || parseViDateTokenToIsoSimple(s);
      if (singleIso && singleIso === cleanDate && !/(?:\.\.|–|~|\s-\s|đến|den|\bto\b)/i.test(s)) {
        return true;
      }
      const rangeParts = s.split(/\s*(?:\.\.|–|~|đến|den|\bto\b|\s-\s)\s*/i);
      if (rangeParts.length === 2) {
        const from = normalizeIsoDateStrict(rangeParts[0]) || parseViDateTokenToIsoSimple(rangeParts[0]);
        const to = normalizeIsoDateStrict(rangeParts[1]) || parseViDateTokenToIsoSimple(rangeParts[1]);
        if (from && to && cleanDate >= from && cleanDate <= to) return true;
      } else if (singleIso && singleIso === cleanDate) {
        return true;
      }
    } else if (typeof item === 'object') {
      const exact = normalizeIsoDateStrict(item.date || item.iso || '') || parseViDateTokenToIsoSimple(item.date || '');
      if (exact && exact === cleanDate) return true;
      const from = normalizeIsoDateStrict(item.from || item.start || item.validFrom || '') || parseViDateTokenToIsoSimple(item.from || item.start || '');
      const to = normalizeIsoDateStrict(item.to || item.end || item.validTo || '') || parseViDateTokenToIsoSimple(item.to || item.end || '');
      if (from && to && cleanDate >= from && cleanDate <= to) return true;
    }
  }
  return false;
}

function isHolidaySurchargeLine(line = {}) {
  if (!line || typeof line !== 'object') return false;
  if (isGalaLine(line)) return false;
  const kind = foldVi(line.lineKind || line.itemType || line.category || '');
  if (line.isHolidaySurcharge === true || kind === 'holiday_surcharge' || kind === 'peak_surcharge') {
    return true;
  }
  if (!isSurchargeLine(line)) return false;
  const hay = foldVi(`${line.productName || ''} ${line.productDisplay || ''} ${line.roomName || ''} ${line.label || ''}`);
  if (hay.includes('giuong phu') || hay.includes('extra bed') || hay.includes('tre em') || hay.includes('child')) {
    return false;
  }
  return hay.includes('phu thu le') || hay.includes('phu thu tet') || hay.includes('holiday surcharge') || hay.includes('peak surcharge');
}

function isPromotionProgramName(programName = '') {
  const f = foldVi(programName);
  if (!f) return false;
  if (f.includes('hop dong') || /^hd\b/.test(f) || f.includes('contract')) return false;
  return /\b(?:promo|promotion|khuyen mai|uu dai|flash sale|early bird|spring|summer|autumn|winter|tet promo)\b/.test(f);
}

function findMatchingRoomHolidaySurcharge(holidaySurchargeLines, dateIso, roomMeta = {}) {
  const targetRoom = foldVi(roomMeta.roomName || '');
  const targetPid = cleanOpsDocId(roomMeta.productId || '', 64);
  for (const sc of holidaySurchargeLines) {
    if (!matchesDateWindow(sc, dateIso)) continue;
    if (isDateInBlackout(sc, dateIso)) continue;
    if (Array.isArray(sc.holidayDates) && sc.holidayDates.length > 0 && !sc.holidayDates.includes(dateIso)) {
      continue;
    }
    const scUnit = foldVi(sc.unit || '');
    if (scUnit && (scUnit.includes('khach') || scUnit.includes('nguoi') || scUnit.includes('tre'))) {
      continue;
    }
    const scRoom = foldVi(sc.roomName || '');
    const scTargetPid = cleanOpsDocId(sc.targetProductId || '', 64);
    if (scTargetPid && targetPid && scTargetPid !== targetPid) continue;
    if (scRoom && targetRoom && !scRoom.includes('phu thu') && scRoom !== targetRoom) continue;
    return sc;
  }
  return null;
}

function selectBestHotelLineForNight(candidateLines, dateIso, roomHolidayDates, holidaySurchargeLines, roomMeta = {}) {
  const isRoomHolidayNight = roomHolidayDates.has(dateIso);
  let best = null;

  for (const line of candidateLines) {
    if (!matchesDateWindow(line, dateIso)) continue;
    if (isDateInBlackout(line, dateIso)) continue;

    const lineDayType = normalizeDayType(line.dayType || '');
    const lineHolidayDates = Array.isArray(line.holidayDates) ? line.holidayDates : [];
    const lineMarksHoliday = lineHolidayDates.includes(dateIso);
    const nightTypeRaw = classifyNightDayType(dateIso, line.weekendDays, lineHolidayDates);
    const matchesHolidayWindow = lineDayType === 'holiday'
      && (lineHolidayDates.length === 0 || lineMarksHoliday);

    let matchScore = 0;
    let effectiveDayType = nightTypeRaw;
    let surchargeCtv = 0;
    let surchargeNet = 0;
    let surchargeMissingNet = false;

    if (isRoomHolidayNight || lineMarksHoliday) {
      if (matchesHolidayWindow || (lineDayType === 'holiday' && nightTypeRaw === 'holiday')) {
        matchScore = 30;
        effectiveDayType = 'holiday';
      } else {
        const inlineSurchargeCtv = parseOptionalIntVnd(line.holidaySurchargeCtvVnd ?? line.holidaySurchargeVnd);
        const hasInlineNetField = line.holidaySurchargeNetVnd !== undefined;
        const inlineSurchargeNet = hasInlineNetField ? parseOptionalIntVnd(line.holidaySurchargeNetVnd) : null;

        if (inlineSurchargeCtv !== null && inlineSurchargeCtv > 0) {
          matchScore = 25;
          effectiveDayType = 'holiday';
          surchargeCtv = inlineSurchargeCtv;
          if (inlineSurchargeNet !== null && inlineSurchargeNet >= 0) {
            surchargeNet = inlineSurchargeNet;
          } else {
            // NEVER copy CTV holiday surcharge into NET!
            surchargeMissingNet = true;
          }
        } else {
          const roomHolidaySc = (!isPromotionProgramName(line.programName) || line.allowOnHoliday === true)
            ? findMatchingRoomHolidaySurcharge(holidaySurchargeLines, dateIso, roomMeta)
            : null;
          if (roomHolidaySc) {
            const scCtv = parseOptionalIntVnd(roomHolidaySc.ctvPriceVnd);
            const scNet = parseOptionalIntVnd(roomHolidaySc.netVnd);
            matchScore = 24;
            effectiveDayType = 'holiday';
            surchargeCtv = scCtv !== null && scCtv > 0 ? scCtv : 0;
            if (scNet !== null && scNet >= 0) {
              surchargeNet = scNet;
            } else if (surchargeCtv > 0) {
              surchargeMissingNet = true;
            }
          } else if (line.allowOnHoliday === true && (lineDayType === 'all' || lineDayType === nightTypeRaw)) {
            matchScore = 15;
            effectiveDayType = 'holiday';
          } else {
            continue;
          }
        }
      }
    } else {
      if (matchesHolidayWindow || (lineDayType === 'holiday' && nightTypeRaw === 'holiday')) {
        matchScore = 30;
        effectiveDayType = 'holiday';
      } else if (lineDayType === nightTypeRaw && (nightTypeRaw === 'weekend' || nightTypeRaw === 'weekday')) {
        matchScore = 20;
        effectiveDayType = nightTypeRaw;
      } else if (lineDayType === 'all') {
        matchScore = 10;
        effectiveDayType = nightTypeRaw;
      } else {
        continue;
      }
    }

    const baseCtv = normalizePositiveVndOrNull(line.ctvPriceVnd);
    const baseNet = normalizePositiveVndOrNull(line.netVnd);
    const ctvUnitVnd = baseCtv !== null ? (baseCtv + surchargeCtv) : null;
    const netUnitVnd = (baseNet !== null && !surchargeMissingNet) ? (baseNet + surchargeNet) : null;

    const cand = {
      line,
      matchScore,
      effectiveDayType,
      ctvUnitVnd,
      netUnitVnd,
      minNights: resolveLineMinNights(line)
    };

    if (!best) {
      best = cand;
    } else if (cand.matchScore > best.matchScore) {
      best = cand;
    } else if (cand.matchScore === best.matchScore) {
      const candCtv = cand.ctvUnitVnd ?? Number.MAX_SAFE_INTEGER;
      const bestCtv = best.ctvUnitVnd ?? Number.MAX_SAFE_INTEGER;
      if (candCtv < bestCtv) {
        best = cand;
      } else if (candCtv === bestCtv) {
        const candNet = cand.netUnitVnd ?? Number.MAX_SAFE_INTEGER;
        const bestNet = best.netUnitVnd ?? Number.MAX_SAFE_INTEGER;
        if (candNet < bestNet) best = cand;
      }
    }
  }

  return best;
}

function buildHotelRoomCandidate({
  roomMeta,
  programName,
  isMultiProgramBlended,
  nights,
  rooms,
  baseGalaNotes,
  nightlySelections
}) {
  const nightlyBreakdown = [];
  let perRoomCtvTotal = 0;
  let perRoomNetTotal = 0;
  let waitingCtv = false;
  let waitingNet = false;
  const roomGalaNotes = [...baseGalaNotes];

  for (const sel of nightlySelections) {
    const { dateIso, best, programLabel } = sel;
    if (best.line.galaNote && !roomGalaNotes.includes(best.line.galaNote)) {
      roomGalaNotes.push(best.line.galaNote);
    }

    const ctvVal = best.ctvUnitVnd;
    const netVal = best.netUnitVnd;

    if (ctvVal === null) waitingCtv = true;
    else perRoomCtvTotal += ctvVal;

    if (netVal === null) waitingNet = true;
    else perRoomNetTotal += netVal;

    nightlyBreakdown.push({
      date: dateIso,
      dateVi: formatViDateShort(dateIso),
      dayOfWeek: getIsoDayOfWeekUtc(dateIso),
      dayType: best.effectiveDayType,
      dayTypeLabel: dayTypeLabelVi(best.effectiveDayType),
      seasonLabel: best.line.seasonLabel || '',
      programName: programLabel,
      rateLineId: best.line.rateLineId,
      ctvUnitVnd: ctvVal,
      netUnitVnd: netVal,
      ctvLabel: ctvVal === null ? NET_V4_WAITING_CTV_LABEL : formatVndPlain(ctvVal),
      netLabel: netVal === null ? NET_V4_WAITING_LABEL : formatVndPlain(netVal),
      waitingCtv: ctvVal === null,
      waitingNet: netVal === null
    });
  }

  const perRoomCtvFinal = waitingCtv ? null : perRoomCtvTotal;
  const perRoomNetFinal = waitingNet ? null : perRoomNetTotal;
  const totalCtvVnd = perRoomCtvFinal !== null ? perRoomCtvFinal * rooms : null;
  const totalNetVnd = perRoomNetFinal !== null ? perRoomNetFinal * rooms : null;
  const unitCtvPerNight = perRoomCtvFinal !== null && nights > 0 ? Math.round(perRoomCtvFinal / nights) : null;
  const unitNetPerNight = perRoomNetFinal !== null && nights > 0 ? Math.round(perRoomNetFinal / nights) : null;
  const profitVnd = (totalCtvVnd !== null && totalNetVnd !== null) ? (totalCtvVnd - totalNetVnd) : null;

  return {
    roomKey: roomMeta.roomKey,
    productId: roomMeta.productId,
    roomName: roomMeta.roomName,
    bedConfig: roomMeta.bedConfig,
    standardGuests: roomMeta.standardGuests,
    roomDisplayName: roomMeta.bedConfig ? `${roomMeta.roomName} (${roomMeta.bedConfig})` : roomMeta.roomName,
    programName,
    isMultiProgramBlended: Boolean(isMultiProgramBlended),
    nights,
    roomsCount: rooms,
    perRoomCtvTotalVnd: perRoomCtvFinal,
    perRoomNetTotalVnd: perRoomNetFinal,
    totalCtvVnd,
    totalNetVnd,
    unitCtvPerNight,
    unitNetPerNight,
    profitVnd,
    waitingCtv,
    waitingNet,
    ctvStatusLabel: perRoomCtvFinal === null ? NET_V4_WAITING_CTV_LABEL : formatVndPlain(perRoomCtvFinal),
    netStatusLabel: perRoomNetFinal === null ? NET_V4_WAITING_LABEL : formatVndPlain(perRoomNetFinal),
    galaNote: roomGalaNotes.join(' | '),
    galaNotes: roomGalaNotes,
    nightlyBreakdown
  };
}

function normalizeTicketGuestCounts(guestCounts = {}) {
  const src = guestCounts && typeof guestCounts === 'object' ? guestCounts : {};
  const toNonNegInt = (v) => Math.max(0, Math.floor(Number(v) || 0));

  const adult = toNonNegInt(
    src.adult ?? src.adults ?? src.nl ?? src.NL ?? src['>=140cm'] ?? src.height140Plus ?? 0
  );
  const child = toNonNegInt(
    src.child ?? src.children ?? src.te ?? src.TE ?? src['100-<140cm'] ?? src.height100To140 ?? 0
  );
  const senior = toNonNegInt(
    src.senior ?? src.seniors ?? src.nct ?? src.NCT ?? src['>=60 tuổi'] ?? src['>=60 tuoi'] ?? src.age60Plus ?? 0
  );
  return { adult, child, senior };
}

/**
 * Pure scoped Order Ticket Pricing + NET Lookup (`order_lookup_ticket_net`):
 * - Missing `useDate` -> `{ needsDate: true, statusLabel: 'Chọn ngày để xem giá', items: [] }` (NEVER 0).
 * - Filters strictly by supplier, attraction, useDate (no 2026->2027 carry-over), dayType, market.
 * - Preserves exact audience labels (`NL/TE/NCT` for Sun World; `>=140cm / 100-<140cm / >=60 tuổi` for VinWonders).
 * - Calculates totals across `guestCounts`; if ANY active group lacks NET -> `totalNetVnd: null`, `profitVnd: null`, `waitingNet: true`.
 */
export function lookupOrderTicketPricingNet({
  supplierCode = '',
  attractionId = '',
  attractionName = '',
  useDate = '',
  guestCounts = {},
  market = '',
  lines = []
} = {}) {
  const supCode = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  const cleanUseDate = normalizeIsoDateStrict(useDate);
  const counts = normalizeTicketGuestCounts(guestCounts);

  if (!cleanUseDate) {
    return {
      ok: true,
      needsDate: true,
      supplierCode: supCode,
      attractionId: cleanOpsDocId(attractionId, 64),
      attractionName: sanitizeOpsText(attractionName, 120),
      useDate: '',
      statusLabel: NET_V4_NEEDS_DATE_LABEL,
      guestCounts: counts,
      items: []
    };
  }

  const reqAttrId = cleanOpsDocId(attractionId, 64).toLowerCase();
  const reqAttrName = foldVi(attractionName);
  const dayTypeForDate = classifyNightDayType(cleanUseDate);

  // Filter matching rate lines for this supplier, attraction, date & market
  const matchedLines = [];
  for (const raw of (Array.isArray(lines) ? lines : [])) {
    if (!raw || typeof raw !== 'object') continue;
    const line = normalizeMasterNetV4Line(raw, supCode);
    if (supCode && line.supplierCode && line.supplierCode !== supCode) continue;
    if (line.serviceType && line.serviceType !== 'ticket') continue;

    if (reqAttrId || reqAttrName) {
      const lAttrId = String(line.attractionId || '').trim().toLowerCase();
      const lAttrName = foldVi(`${line.attractionName || ''} ${line.productDisplay || ''}`);
      const idHit = Boolean(reqAttrId && lAttrId && lAttrId === reqAttrId);
      const nameHit = Boolean(reqAttrName && lAttrName && (lAttrName.includes(reqAttrName) || reqAttrName.includes(lAttrName)));
      if (!idHit && !nameHit) continue;
    }

    if (!matchesDateWindow(line, cleanUseDate)) continue;
    if (!matchesMarketFilter(line.marketCondition, market)) continue;

    const lineDayType = normalizeDayType(line.dayType || '');
    const nightType = classifyNightDayType(cleanUseDate, line.weekendDays, line.holidayDates);
    const matchesHolidayWindow = lineDayType === 'holiday'
      && (!Array.isArray(line.holidayDates) || line.holidayDates.length === 0 || line.holidayDates.includes(cleanUseDate));
    if (lineDayType !== 'all' && lineDayType !== nightType && !matchesHolidayWindow) continue;

    const prio = matchesHolidayWindow ? 3 : (lineDayType === nightType ? 2 : 1);
    matchedLines.push({ ...line, _dayMatchPriority: prio });
  }

  // Group lines by productId (ticket type / combo)
  const groupsByProduct = new Map();
  for (const line of matchedLines) {
    const key = line.productId || line.ticketName || line.productDisplay;
    if (!groupsByProduct.has(key)) {
      groupsByProduct.set(key, {
        productId: line.productId,
        supplierCode: line.supplierCode || supCode,
        attractionId: line.attractionId || cleanOpsDocId(attractionId, 64),
        attractionName: line.attractionName || sanitizeOpsText(attractionName, 120),
        ticketName: line.ticketName || line.productDisplay,
        productDisplay: line.productDisplay,
        sourceFamily: line.sourceFamily || 'SUNWORLD',
        unit: line.unit || 'vé',
        byAudience: new Map()
      });
    }
    const g = groupsByProduct.get(key);
    const audMeta = detectTicketAudienceMeta(line.audienceVariant || line.audienceKey || '', line.sourceFamily || line.attractionName || '');
    const audKey = line.audienceKey || audMeta.audienceKey;
    const prev = g.byAudience.get(audKey);
    if (!prev || line._dayMatchPriority > prev._dayMatchPriority) {
      g.byAudience.set(audKey, {
        ...line,
        audienceKey: audKey,
        audienceLabel: line.audienceVariant || audMeta.audienceLabel
      });
    }
  }

  const AUDIENCE_ORDER = ['adult', 'child', 'senior'];
  const items = [];
  for (const grp of groupsByProduct.values()) {
    const audiences = [];
    let totalCtvVnd = 0;
    let totalNetVnd = 0;
    let waitingCtv = false;
    let waitingNet = false;
    let hasActiveGuest = false;

    for (const audKey of AUDIENCE_ORDER) {
      const line = grp.byAudience.get(audKey);
      if (!line) continue;
      const qty = counts[audKey] || 0;
      const ctvUnitVnd = line.ctvPriceVnd;
      const netUnitVnd = line.netVnd;

      if (qty > 0) {
        hasActiveGuest = true;
        if (ctvUnitVnd === null) waitingCtv = true;
        else totalCtvVnd += qty * ctvUnitVnd;
        if (netUnitVnd === null) waitingNet = true;
        else totalNetVnd += qty * netUnitVnd;
      }

      audiences.push({
        rateLineId: line.rateLineId,
        audienceKey: audKey,
        audienceLabel: line.audienceLabel,
        qty,
        ctvUnitVnd,
        ctvLabel: ctvUnitVnd === null ? NET_V4_WAITING_CTV_LABEL : formatVndPlain(ctvUnitVnd),
        netUnitVnd,
        netLabel: netUnitVnd === null ? NET_V4_WAITING_LABEL : formatVndPlain(netUnitVnd),
        waitingCtv: ctvUnitVnd === null,
        waitingNet: netUnitVnd === null,
        lineCtvTotalVnd: qty > 0 && ctvUnitVnd !== null ? qty * ctvUnitVnd : (qty === 0 ? 0 : null),
        lineNetTotalVnd: qty > 0 && netUnitVnd !== null ? qty * netUnitVnd : (qty === 0 ? 0 : null),
        note: line.note || ''
      });
    }

    const finalCtv = !hasActiveGuest ? null : (waitingCtv ? null : totalCtvVnd);
    const finalNet = !hasActiveGuest ? null : (waitingNet ? null : totalNetVnd);
    const profitVnd = (finalCtv !== null && finalNet !== null) ? (finalCtv - finalNet) : null;

    items.push({
      productId: grp.productId,
      supplierCode: grp.supplierCode,
      attractionId: grp.attractionId,
      attractionName: grp.attractionName,
      ticketName: grp.ticketName,
      productDisplay: grp.productDisplay,
      sourceFamily: grp.sourceFamily,
      unit: grp.unit,
      useDate: cleanUseDate,
      dayType: dayTypeForDate,
      audiences,
      guestCounts: counts,
      totalCtvVnd: finalCtv,
      totalNetVnd: finalNet,
      profitVnd,
      waitingCtv: hasActiveGuest ? waitingCtv : audiences.some((a) => a.waitingCtv),
      waitingNet: hasActiveGuest ? waitingNet : audiences.some((a) => a.waitingNet),
      ctvStatusLabel: finalCtv === null ? NET_V4_WAITING_CTV_LABEL : formatVndPlain(finalCtv),
      netStatusLabel: finalNet === null ? NET_V4_WAITING_LABEL : formatVndPlain(finalNet)
    });
  }

  return {
    ok: true,
    needsDate: false,
    supplierCode: supCode,
    attractionId: cleanOpsDocId(attractionId, 64),
    attractionName: sanitizeOpsText(attractionName, 120),
    useDate: cleanUseDate,
    dayType: dayTypeForDate,
    guestCounts: counts,
    totalItems: items.length,
    items
  };
}

/**
 * Pure scoped Order Hotel Pricing + NET Lookup (`order_lookup_hotel_net`):
 * - Evaluates EVERY stayed night [checkIn, checkOut) (check-in inclusive, check-out excluded).
 * - Returns ONLY room types that have valid rates covering ALL stayed nights (never averages, never lists out-of-period rooms).
 * - When multiple programs cover the full stay for the same room type -> selects lowest eligible price & attaches `alternativePrograms`.
 * - If ANY night lacks NET -> `perRoomNetTotalVnd: null`, `totalNetVnd: null`, `profitVnd: null`, `waitingNet: true` (`Chờ NET`, NEVER 0!).
 * - Gala Dinner stays strictly in `galaNote`, never added into room rate.
 */
export function lookupOrderHotelPricingNet({
  supplierCode = '',
  checkIn = '',
  checkOut = '',
  roomsCount = 1,
  adults = 2,
  children = 0,
  market = '',
  lines = []
} = {}) {
  const supCode = cleanOpsDocId(String(supplierCode || '').trim().toUpperCase(), 40).toUpperCase();
  const cleanIn = normalizeIsoDateStrict(checkIn);
  const cleanOut = normalizeIsoDateStrict(checkOut);
  const nights = diffIsoNights(cleanIn, cleanOut);
  const rooms = Math.max(1, Math.floor(Number(roomsCount) || 1));

  if (!cleanIn || !cleanOut || nights <= 0) {
    return {
      ok: true,
      needsDate: true,
      supplierCode: supCode,
      checkIn: cleanIn,
      checkOut: cleanOut,
      nights: 0,
      roomsCount: rooms,
      adults: Math.max(0, Math.floor(Number(adults) || 0)),
      children: Math.max(0, Math.floor(Number(children) || 0)),
      statusLabel: NET_V4_NEEDS_DATE_LABEL,
      rooms: [],
      surcharges: []
    };
  }

  // Enumerate all stayed nights [checkIn, checkOut)
  const stayDates = [];
  for (let i = 0; i < nights; i += 1) {
    stayDates.push(addIsoDays(cleanIn, i));
  }

  // Separate room lines vs surcharges; exclude Gala from room rates
  const roomLines = [];
  const surcharges = [];
  const holidaySurchargeLines = [];
  const galaNotes = [];

  for (const raw of (Array.isArray(lines) ? lines : [])) {
    if (!raw || typeof raw !== 'object') continue;
    const line = normalizeMasterNetV4Line(raw, supCode);
    if (supCode && line.supplierCode && line.supplierCode !== supCode) continue;
    if (line.galaNote && !galaNotes.includes(line.galaNote)) galaNotes.push(line.galaNote);
    if (isGalaLine(line)) {
      const gn = sanitizeOpsText(line.galaNote || line.note || line.productDisplay, 240);
      if (gn && !galaNotes.includes(gn)) galaNotes.push(gn);
      continue;
    }
    if (!matchesMarketFilter(line.marketCondition, market)) continue;
    if (isSurchargeLine(line) || isHolidaySurchargeLine(line)) {
      // Keep surcharges active on at least one stay date
      if (stayDates.some((d) => matchesDateWindow(line, d) && !isDateInBlackout(line, d))) {
        if (isHolidaySurchargeLine(line)) {
          holidaySurchargeLines.push(line);
        }
        surcharges.push({
          rateLineId: line.rateLineId,
          productId: line.productId,
          productDisplay: line.productDisplay,
          unit: line.unit,
          ctvUnitVnd: line.ctvPriceVnd,
          netUnitVnd: line.netVnd,
          waitingNet: line.netVnd === null,
          note: line.note || ''
        });
      }
      continue;
    }
    roomLines.push(line);
  }

  // Group candidate room lines by roomKey -> programKey
  const roomsIndex = new Map();
  for (const line of roomLines) {
    const roomName = sanitizeOpsText(line.roomName || line.productDisplay || line.productId, 140);
    const bedConfig = sanitizeOpsText(line.bedConfig || '', 40);
    const roomKey = `${foldVi(roomName)}||${foldVi(bedConfig)}`;
    const programName = sanitizeOpsText(line.programName || 'HĐ', 80) || 'HĐ';
    const progKey = foldVi(programName);

    if (!roomsIndex.has(roomKey)) {
      roomsIndex.set(roomKey, {
        roomKey,
        roomName,
        bedConfig,
        standardGuests: sanitizeOpsText(line.standardGuests || '', 40),
        productId: line.productId,
        allLines: [],
        programs: new Map()
      });
    }
    const roomBucket = roomsIndex.get(roomKey);
    roomBucket.allLines.push(line);
    if (!roomBucket.programs.has(progKey)) {
      roomBucket.programs.set(progKey, {
        progKey,
        programName,
        lines: []
      });
    }
    roomBucket.programs.get(progKey).lines.push(line);
  }

  // Evaluate each room: (1) Single-program candidates + (2) Cross-program night-by-night blended candidate
  const eligibleByRoom = new Map();

  for (const roomBucket of roomsIndex.values()) {
    const roomMeta = {
      roomKey: roomBucket.roomKey,
      productId: roomBucket.productId,
      roomName: roomBucket.roomName,
      bedConfig: roomBucket.bedConfig,
      standardGuests: roomBucket.standardGuests
    };

    // Determine stay dates that are recognized holiday dates for this room
    const roomHolidayDates = new Set();
    for (const dateIso of stayDates) {
      for (const line of roomBucket.allLines) {
        if (Array.isArray(line.holidayDates) && line.holidayDates.includes(dateIso)) {
          roomHolidayDates.add(dateIso);
        }
        if (
          normalizeDayType(line.dayType || '') === 'holiday'
          && matchesDateWindow(line, dateIso)
          && !isDateInBlackout(line, dateIso)
          && (!Array.isArray(line.holidayDates) || line.holidayDates.length === 0 || line.holidayDates.includes(dateIso))
        ) {
          roomHolidayDates.add(dateIso);
        }
      }
      if (findMatchingRoomHolidaySurcharge(holidaySurchargeLines, dateIso, roomMeta)) {
        roomHolidayDates.add(dateIso);
      }
    }

    // Precompute best eligible line per (programKey, nightIndex)
    const perProgNightBest = new Map();
    const fullStayProgKeys = new Set();
    const roomCandidates = [];

    for (const progBucket of roomBucket.programs.values()) {
      const nightBestArr = [];
      let coversAllNights = true;
      let maxMinNightsUsed = 1;

      for (const dateIso of stayDates) {
        const best = selectBestHotelLineForNight(
          progBucket.lines,
          dateIso,
          roomHolidayDates,
          holidaySurchargeLines,
          roomMeta
        );
        nightBestArr.push(best);
        if (!best) {
          coversAllNights = false;
        } else if (best.minNights > maxMinNightsUsed) {
          maxMinNightsUsed = best.minNights;
        }
      }

      perProgNightBest.set(progBucket.progKey, {
        progBucket,
        nightBestArr
      });

      // Single-program full-stay candidate (must satisfy minNights <= nights)
      if (coversAllNights && nights >= maxMinNightsUsed) {
        fullStayProgKeys.add(progBucket.progKey);
        const nightlySelections = stayDates.map((dateIso, idx) => ({
          dateIso,
          best: nightBestArr[idx],
          programLabel: progBucket.programName
        }));
        roomCandidates.push(buildHotelRoomCandidate({
          roomMeta,
          programName: progBucket.programName,
          isMultiProgramBlended: false,
          nights,
          rooms,
          baseGalaNotes: galaNotes,
          nightlySelections
        }));
      }
    }

    // Cross-program night-by-night blending for stays straddling >= 2 periods/programs:
    // - Strictly validates matchesDateWindow, matchesMarketFilter, !blackoutDates, holiday rule,
    //   and minNights per participating program (assigned nights for program P >= maxMinNights(P)).
    // - Only blends when at least 1 participating program does NOT cover 100% of stayDates
    //   (true seasonal/validity boundary handoff, preserving single full-stay program integrity).
    if (nights >= 2 && roomBucket.programs.size >= 2) {
      const activeProgKeys = Array.from(perProgNightBest.entries())
        .filter(([, info]) => info.nightBestArr.some(Boolean))
        .map(([pk]) => pk);

      if (activeProgKeys.length >= 2) {
        const allowedSet = new Set(activeProgKeys);
        let blendedSelections = null;
        let blendedProgNamesOrder = [];

        for (let iter = 0; iter < activeProgKeys.length; iter += 1) {
          const pickedPerNight = [];
          let allCovered = true;

          for (let ni = 0; ni < stayDates.length; ni += 1) {
            let bestChoice = null;
            for (const pk of allowedSet) {
              const info = perProgNightBest.get(pk);
              const nightBest = info.nightBestArr[ni];
              if (!nightBest) continue;
              const choice = {
                progKey: pk,
                programLabel: info.progBucket.programName,
                best: nightBest
              };
              if (!bestChoice) {
                bestChoice = choice;
              } else {
                const cCtv = choice.best.ctvUnitVnd ?? Number.MAX_SAFE_INTEGER;
                const bCtv = bestChoice.best.ctvUnitVnd ?? Number.MAX_SAFE_INTEGER;
                if (cCtv < bCtv) {
                  bestChoice = choice;
                } else if (cCtv === bCtv) {
                  const cNet = choice.best.netUnitVnd ?? Number.MAX_SAFE_INTEGER;
                  const bNet = bestChoice.best.netUnitVnd ?? Number.MAX_SAFE_INTEGER;
                  if (cNet < bNet) {
                    bestChoice = choice;
                  } else if (cNet === bNet && choice.best.matchScore > bestChoice.best.matchScore) {
                    bestChoice = choice;
                  } else if (
                    cNet === bNet
                    && choice.best.matchScore === bestChoice.best.matchScore
                    && String(choice.programLabel).localeCompare(String(bestChoice.programLabel), 'vi') < 0
                  ) {
                    bestChoice = choice;
                  }
                }
              }
            }
            if (!bestChoice) {
              allCovered = false;
              break;
            }
            pickedPerNight.push(bestChoice);
          }

          if (!allCovered) {
            blendedSelections = null;
            break;
          }

          // Enforce minNights per participating program
          const countByProg = new Map();
          const reqMinByProg = new Map();
          for (const ch of pickedPerNight) {
            countByProg.set(ch.progKey, (countByProg.get(ch.progKey) || 0) + 1);
            const prevReq = reqMinByProg.get(ch.progKey) || 1;
            if (ch.best.minNights > prevReq) reqMinByProg.set(ch.progKey, ch.best.minNights);
          }

          const violatingProgs = [];
          for (const [pk, cnt] of countByProg.entries()) {
            const reqMin = reqMinByProg.get(pk) || 1;
            if (cnt < reqMin) violatingProgs.push(pk);
          }

          if (violatingProgs.length > 0) {
            for (const vp of violatingProgs) allowedSet.delete(vp);
            if (allowedSet.size < 2) {
              blendedSelections = null;
              break;
            }
            continue;
          }

          // Valid minNights across all chosen programs -> verify >= 2 distinct programs & boundary straddle
          const usedProgKeys = Array.from(countByProg.keys());
          const hasPartialStayBoundary = usedProgKeys.some((pk) => !fullStayProgKeys.has(pk));
          if (usedProgKeys.length >= 2 && hasPartialStayBoundary) {
            blendedSelections = stayDates.map((dateIso, idx) => ({
              dateIso,
              best: pickedPerNight[idx].best,
              programLabel: pickedPerNight[idx].programLabel
            }));
            blendedProgNamesOrder = [];
            for (const ch of pickedPerNight) {
              if (!blendedProgNamesOrder.includes(ch.programLabel)) {
                blendedProgNamesOrder.push(ch.programLabel);
              }
            }
          }
          break;
        }

        if (blendedSelections && blendedProgNamesOrder.length >= 2) {
          roomCandidates.push(buildHotelRoomCandidate({
            roomMeta,
            programName: blendedProgNamesOrder.join(' + '),
            isMultiProgramBlended: true,
            nights,
            rooms,
            baseGalaNotes: galaNotes,
            nightlySelections: blendedSelections
          }));
        }
      }
    }

    if (roomCandidates.length > 0) {
      eligibleByRoom.set(roomBucket.roomKey, roomCandidates);
    }
  }

  // Pick lowest eligible program per room type; attach others in `alternativePrograms`
  const roomResults = [];
  for (const candidates of eligibleByRoom.values()) {
    candidates.sort((a, b) => {
      const aCtv = a.perRoomCtvTotalVnd === null ? Number.MAX_SAFE_INTEGER : a.perRoomCtvTotalVnd;
      const bCtv = b.perRoomCtvTotalVnd === null ? Number.MAX_SAFE_INTEGER : b.perRoomCtvTotalVnd;
      if (aCtv !== bCtv) return aCtv - bCtv;
      const aNet = a.perRoomNetTotalVnd === null ? Number.MAX_SAFE_INTEGER : a.perRoomNetTotalVnd;
      const bNet = b.perRoomNetTotalVnd === null ? Number.MAX_SAFE_INTEGER : b.perRoomNetTotalVnd;
      if (aNet !== bNet) return aNet - bNet;
      if (Boolean(a.isMultiProgramBlended) !== Boolean(b.isMultiProgramBlended)) {
        return a.isMultiProgramBlended ? 1 : -1;
      }
      return String(a.programName).localeCompare(String(b.programName), 'vi');
    });

    const primary = candidates[0];
    const alternativePrograms = candidates.slice(1).map((alt) => ({
      programName: alt.programName,
      isMultiProgramBlended: Boolean(alt.isMultiProgramBlended),
      perRoomCtvTotalVnd: alt.perRoomCtvTotalVnd,
      perRoomNetTotalVnd: alt.perRoomNetTotalVnd,
      totalCtvVnd: alt.totalCtvVnd,
      totalNetVnd: alt.totalNetVnd,
      unitCtvPerNight: alt.unitCtvPerNight,
      unitNetPerNight: alt.unitNetPerNight,
      profitVnd: alt.profitVnd,
      waitingCtv: alt.waitingCtv,
      waitingNet: alt.waitingNet,
      nightlyBreakdown: alt.nightlyBreakdown
    }));

    roomResults.push({
      ...primary,
      alternativePrograms
    });
  }

  roomResults.sort((a, b) => {
    const aCtv = a.perRoomCtvTotalVnd === null ? Number.MAX_SAFE_INTEGER : a.perRoomCtvTotalVnd;
    const bCtv = b.perRoomCtvTotalVnd === null ? Number.MAX_SAFE_INTEGER : b.perRoomCtvTotalVnd;
    if (aCtv !== bCtv) return aCtv - bCtv;
    return String(a.roomName).localeCompare(String(b.roomName), 'vi');
  });

  return {
    ok: true,
    needsDate: false,
    supplierCode: supCode,
    checkIn: cleanIn,
    checkOut: cleanOut,
    nights,
    roomsCount: rooms,
    adults: Math.max(0, Math.floor(Number(adults) || 0)),
    children: Math.max(0, Math.floor(Number(children) || 0)),
    totalRoomsAvailable: roomResults.length,
    galaNote: galaNotes.join(' | '),
    rooms: roomResults,
    surcharges
  };
}
