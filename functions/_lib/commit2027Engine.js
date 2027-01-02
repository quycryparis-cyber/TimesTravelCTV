/**
 * Times Travel CTV v6.11.12 — Commit 2027 V3 Parallel Tracking Engine (functions/_lib/commit2027Engine.js)
 * Architecture ([T29-M03] + Decision D4 + [10.1] + [10.2]):
 *   - 1 Single Official Web Supplier Code across Orders, Suppliers, Commit 2027 & Reports:
 *     legacy codes (PRC / MNN / KOI / Tourkit / NCC-*) are strictly read-only historical `legacyCodes`,
 *     never displayed or used as canonical supplier identity; blocks near-duplicate hotel merges
 *     (e.g. Marriott Resort & Spa vs Marriott Non Nước Beach Villas, Prince vs Sel de Mer).
 *   - Stable trailing `contractFundId` column in Sheet Commit 2027 (`A1:P250`, strictly `spreadsheets.readonly`,
 *     ZERO writeback of Web volume into Sheet): allows 1 NCC to hold multiple contracts/funds/vouchers
 *     without creating a second supplier code; warns `MISSING_CONTRACT_ID` / `DUPLICATE_CONTRACT_ID`.
 *   - Reads all 3 tabs of THEO DÕI COMMIT 2027 (`10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ`):
 *     `Tổng hợp` (gid=202701), `Theo tháng` (gid=202702), `Mốc HĐ` (gid=202706).
 *   - Strict 2027 stay-date calculation [01/01/2027 .. 31/12/2027] with checkout excluded,
 *     order deduplication on date/room edits & cancellations, separate No-show / LOCK buckets,
 *     night-prorated eligible revenue, and zero VC -> night conversion.
 *   - Strictly independent dual sources `Web | Sheet`:
 *     `remainingWeb = target - soldWeb`, `remainingSheet = target - soldSheet` (negative values preserved
 *     with over-target warning; missing / Top ACC = `null` -> UI `'—'`; ZERO cross-source addition).
 *   - 24-NCC Mapping Preview (`buildCommit2027MappingPreview`) highlighting mismatches (e.g. KOI KS414/KS275,
 *     Marriott Non Nước KS394/KS289) and missing codes (6 empty cells) awaiting Founder / Product approval.
 */
import {
  COMMIT_2027_SHEET_ID,
  COMMIT_2027_SHEET_TABS,
  COMMIT_2027_STAY_YEAR,
  COMMIT_2027_V3,
  OPS_COLLECTIONS,
  OPS_ITEM_STATUSES,
  cleanOpsDocId,
  decodeOrderIndexEntry,
  isValidSupplierCodeV684,
  normalizeCommit2027Category,
  normalizeCommit2027ContractFundId,
  normalizeShortSupplierCode,
  parseNullableCommitNumber,
  resolveOrderPrimarySupplierCode,
  sanitizeOpsText,
  validateCommit2027ContractFundId
} from './opsSchema.js';
import { SUPPLIER_CREDIT_2027_SHEET_ID } from './opsFinanceSchema.js';
import {
  fsBatchGetDocs,
  fsDocName,
  fsGetDoc
} from './opsFirestore.js';

export const COMMIT_2027_MAX_SUBREQUESTS = 17;
const MS_PER_DAY = 86_400_000;
const BATCH_GET_CHUNK_CAP = 100;
const CANONICAL_SUPPLIER_CODE_RE = /^(?:KS|XE|VE|DV|MB|VMB|LT|KHAC|AG|KK|V|TOUR)\d{2,8}$/;
const OFFICIAL_WEB_SUPPLIER_CODE_RE = /^(?:KS|XE|VE|DV|MB|VMB|LT|KHAC|AG|KK)\d{2,8}$/;
const LEGACY_NCC_CODE_RE = /^NCC[-_]?\d{3,8}$/;

export const COMMIT_2027_OPENING_TAB_NAME = '_WEB_OPENING_2027';
export const COMMIT_2027_OPENING_GID = '2027010100';
export const COMMIT_2027_CUTOFF_ISO = '2027-01-01T00:00:00+07:00';
export const COMMIT_2027_CUTOFF_MS = Date.parse(COMMIT_2027_CUTOFF_ISO);
export const COMMIT_2027_SNAPSHOT_ID = 'OPENING-2027-ICT';
export const COMMIT_2027_OPENING_READ_RANGE = `'${COMMIT_2027_OPENING_TAB_NAME}'!A1:AB250`;

export const COMMIT_2027_OPENING_COLUMNS = Object.freeze([
  'SNAPSHOT_ID',
  'CUTOFF_ICT',
  'CAPTURED_AT_ICT',
  'SOURCE_MODIFIED_AT',
  'MA_SP_NGUON',
  'TEN_NCC',
  'MA_NCC_CU',
  'MA_NCC_WEB_XAC_MINH',
  'ID_HD_QUY_WEB',
  'DON_VI',
  'COMMIT_MUA_TAI_NGUON',
  'DAU_KY_NAM',
  'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12',
  'DONG_NGUON_TONG_HOP',
  'TRANG_THAI_KIEM',
  'MOC_CAP_NHAT_NGUON',
  'GHI_CHU'
]);

export const COMMIT_2027_UNIT_KEYS = Object.freeze(['Đêm', 'trđ', 'VC']);

export const COMMIT_2027_SHEET_URL = `https://docs.google.com/spreadsheets/d/${COMMIT_2027_SHEET_ID}/edit`;

export const COMMIT_2027_TAB_META = Object.freeze({
  summary: Object.freeze({
    key: 'summary',
    title: 'Tổng hợp',
    gid: COMMIT_2027_SHEET_TABS.summary,
    range: `'Tổng hợp'!${COMMIT_2027_V3.readRange}`
  }),
  monthly: Object.freeze({
    key: 'monthly',
    title: 'Theo tháng',
    gid: COMMIT_2027_SHEET_TABS.monthly,
    range: `'Theo tháng'!${COMMIT_2027_V3.readRange}`
  }),
  milestones: Object.freeze({
    key: 'milestones',
    title: 'Mốc HĐ',
    gid: COMMIT_2027_SHEET_TABS.milestones,
    range: `'Mốc HĐ'!${COMMIT_2027_V3.readRange}`
  }),
  opening: Object.freeze({
    key: 'opening',
    title: COMMIT_2027_OPENING_TAB_NAME,
    gid: Number(COMMIT_2027_OPENING_GID),
    gidStr: COMMIT_2027_OPENING_GID,
    range: COMMIT_2027_OPENING_READ_RANGE,
    readOnly: true
  })
});

export const COMMIT_2027_V3_CORE_READ_RANGES = Object.freeze([
  COMMIT_2027_TAB_META.summary.range,
  COMMIT_2027_TAB_META.monthly.range,
  COMMIT_2027_TAB_META.milestones.range
]);

export const COMMIT_2027_V3_READ_RANGES = Object.freeze([
  COMMIT_2027_TAB_META.summary.range,
  COMMIT_2027_TAB_META.monthly.range,
  COMMIT_2027_TAB_META.milestones.range,
  COMMIT_2027_TAB_META.opening.range
]);

export const COMMIT_2027_FILE_PERMISSIONS_SPEC = Object.freeze([
  Object.freeze({
    fileKey: 'commit_2027',
    fileName: 'THEO DÕI COMMIT 2027',
    requiredScope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    accessLevel: 'READ_ONLY',
    pilotIsolated: false,
    overwriteOriginalBlocked: true
  }),
  Object.freeze({
    fileKey: 'supplier_credit_2027',
    fileName: 'Cấn trừ NCC 2027',
    requiredScope: 'https://www.googleapis.com/auth/spreadsheets',
    accessLevel: 'READ_WRITE_JM_ONLY',
    pilotIsolated: false,
    overwriteOriginalBlocked: true,
    preserveColE: true
  }),
  Object.freeze({
    fileKey: 'quy_om_allotment',
    fileName: 'Quỹ Ôm',
    requiredScope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    accessLevel: 'PILOT_ISOLATED_ONLY',
    pilotIsolated: true,
    overwriteOriginalBlocked: true,
    targetDataEnv: 'pilot'
  })
]);

const KNOWN_DISTINCT_NEAR_NAME_PAIRS = Object.freeze([
  Object.freeze(['prince', 'sel de mer'])
]);

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function foldAscii(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Exact normalized property name — keeps ALL distinguishing hospitality words
 * (Resort, Spa, Beach, Villas, Non Nước, Sel de Mer, Prince) so near-duplicate names NEVER merge!
 */
export function normalizeExactPropertyName(name) {
  return foldAscii(name)
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true if two hotel/supplier names represent distinct properties and MUST NOT be auto-merged.
 */
export function areDistinctHotelProperties(nameA, nameB) {
  const normA = normalizeExactPropertyName(nameA);
  const normB = normalizeExactPropertyName(nameB);
  if (!normA || !normB) return true;
  return normA !== normB;
}

/**
 * Detects confusable near-duplicate property pairs (e.g. Marriott Resort & Spa vs Marriott Non Nước Beach Villas,
 * Prince vs Sel de Mer) so Preview explicitly flags them as blocked from auto-merging.
 */
export function detectNearDuplicateNamePair(nameA, nameB) {
  const normA = normalizeExactPropertyName(nameA);
  const normB = normalizeExactPropertyName(nameB);
  if (!normA || !normB || normA === normB) return false;

  for (const [kwA, kwB] of KNOWN_DISTINCT_NEAR_NAME_PAIRS) {
    if ((normA.includes(kwA) && normB.includes(kwB)) || (normA.includes(kwB) && normB.includes(kwA))) {
      return true;
    }
  }

  const stopWords = new Set(['khach', 'san', 'hotel', 'resort', 'spa', 'and', 'the', 'da', 'nang', 'nha', 'trang', 'phu', 'quoc', 'ha', 'noi', 'sa', 'pa', 'quy', 'nhon', 'voucher']);
  const tokensA = normA.split(' ').filter((t) => t.length >= 4 && !stopWords.has(t));
  const tokensB = new Set(normB.split(' ').filter((t) => t.length >= 4 && !stopWords.has(t)));
  for (const tok of tokensA) {
    if (tokensB.has(tok)) return true;
  }
  return false;
}

function isPlaceholderSupplierCode(raw) {
  const f = foldAscii(raw);
  if (!f || f === '-' || f === '—' || f === '–' || f === 'n/a' || f === 'na' || f === 'null' || f === 'none') return true;
  if (f.includes('cho ma') || f.includes('chua co') || f.includes('trong') || f.includes('cho chot') || f.includes('pending')) return true;
  return false;
}

/**
 * Checks whether a token is an official Web canonical/short supplier code
 * (e.g. KS0414, KS414, XE001, NCC-000195, NCC-000070 from Sheet C4: MÃ NCC WEB).
 * Explicitly rejects legacy product/Tourkit codes (PRC, MNN, KOI, TTKS...) and placeholders (CHỜ MÃ WEB).
 */
export function isOfficialWebSupplierCode(raw) {
  if (isPlaceholderSupplierCode(raw)) return false;
  const c = cleanOpsDocId(String(raw || '').trim().toUpperCase(), 40).toUpperCase();
  if (!c) return false;
  if (c.startsWith('TTKS')) return false;
  if (LEGACY_NCC_CODE_RE.test(c)) return true;
  return isValidSupplierCodeV684(c) || Boolean(normalizeShortSupplierCode(c)) || OFFICIAL_WEB_SUPPLIER_CODE_RE.test(c);
}

/**
 * Normalizes official Web supplier codes for equality comparison so KS0414 === KS414
 * and NCC-000070 === NCC-70, while KS414 !== KS275 and KS394 !== KS289.
 * Returns '' for non-canonical / legacy product / Tourkit codes.
 */
export function canonicalSupplierCodeKey(raw) {
  if (isPlaceholderSupplierCode(raw)) return '';
  const c = cleanOpsDocId(String(raw || '').trim().toUpperCase(), 40).toUpperCase();
  if (!isOfficialWebSupplierCode(c)) return '';
  const nccMatch = /^NCC[-_]?0*(\d+)$/.exec(c);
  if (nccMatch) return `NCC:${Number(nccMatch[1])}`;
  const m = /^([A-Z]{2,4})0*(\d+)$/.exec(c);
  if (!m) return c;
  return `${m[1]}:${Number(m[2])}`;
}

function parseIsoUtcMs(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim().slice(0, 10));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.getTime();
}

function emptyMonthlyMap(fillVal = 0) {
  const out = {};
  for (let m = 1; m <= 12; m += 1) out[`T${m}`] = fillVal;
  return out;
}

function emptyQuarterlyMap(fillVal = 0) {
  return { Q1: fillVal, Q2: fillVal, Q3: fillVal, Q4: fillVal };
}

function parseSheetNumericValue(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—' || s === '–' || /^n\/?a$/i.test(s)) return null;
  let cleaned = s.replace(/[^\d.,-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === ',') return null;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, '');
  } else if (/^-?\d+,\d+$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.');
  } else {
    cleaned = cleaned.replace(/,/g, '');
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseSheetIntOrNull(raw) {
  const n = parseSheetNumericValue(raw);
  if (n === null) return null;
  return Math.round(n);
}

function parseSheetDecimalOrNull(raw) {
  const n = parseSheetNumericValue(raw);
  if (n === null) return null;
  return round2(n);
}

/**
 * Strict 3-unit normalizer (NEVER merges Đêm, trđ/VND, and VC/Voucher).
 */
export function normalizeCommit2027UnitStrict(raw) {
  const s = String(raw || '').trim();
  const f = foldAscii(s);
  if (!f || f.includes('dem') || f.includes('night') || f.includes('phong') || f.includes('room')) {
    return { unit: 'Đêm', unitDisplay: 'Đêm', unitCode: 'NIGHTS', rawUnit: s || 'Đêm' };
  }
  if (f.includes('voucher') || f === 'vc' || f.includes(' vc')) {
    return { unit: 'Voucher', unitDisplay: 'VC', unitCode: 'VOUCHER', rawUnit: s };
  }
  if (
    f.includes('trd')
    || f === 'tr'
    || f.includes('trieu')
    || f.includes('vnd')
    || f.includes('doanh thu')
    || f.includes('revenue')
    || f.includes('tien')
    || f.includes('ty')
    || f === 'd'
  ) {
    return { unit: 'VND', unitDisplay: 'trđ', unitCode: 'REVENUE_TRD', rawUnit: s };
  }
  return { unit: 'Đêm', unitDisplay: 'Đêm', unitCode: 'NIGHTS', rawUnit: s };
}

/**
 * Exact stay-night & proportional eligible revenue splitter over [checkIn, checkOut) for targetYear.
 * Checkout day is strictly excluded.
 * Example: 2026-12-31 -> 2027-01-03 with 2 rooms counts ONLY 01/01/2027 & 02/01/2027 = 4 room-nights.
 */
export function splitStayNightsByMonthAndQuarter(checkIn, checkOut, rooms = 1, targetYear = COMMIT_2027_STAY_YEAR, revenueVnd = 0) {
  const byMonth = emptyMonthlyMap(0);
  const byQuarter = emptyQuarterlyMap(0);
  const revenueVndByMonth = emptyMonthlyMap(0);
  const revenueVndByQuarter = emptyQuarterlyMap(0);

  const ciMs = parseIsoUtcMs(checkIn);
  const coMs = parseIsoUtcMs(checkOut);
  const cleanRooms = Math.max(1, Math.floor(Number(rooms) || 1));
  const cleanYear = Math.max(2020, Math.min(2100, Math.floor(Number(targetYear) || COMMIT_2027_STAY_YEAR)));
  const cleanRevenue = Math.max(0, Math.round(Number(revenueVnd) || 0));

  if (ciMs === null || coMs === null || coMs <= ciMs) {
    return {
      totalBookingNights: 0,
      totalNightsInYear: 0,
      byMonth,
      byQuarter,
      revenueVndInYear: 0,
      revenueVndByMonth,
      revenueVndByQuarter
    };
  }

  let totalSingleRoomNights = 0;
  let inYearSingleRoomNights = 0;
  const monthSingleNights = emptyMonthlyMap(0);
  const quarterSingleNights = emptyQuarterlyMap(0);

  let cursor = ciMs;
  let guard = 0;
  while (cursor < coMs && guard < 366) {
    const dt = new Date(cursor);
    totalSingleRoomNights += 1;
    if (dt.getUTCFullYear() === cleanYear) {
      const m = dt.getUTCMonth() + 1;
      const q = Math.ceil(m / 3);
      monthSingleNights[`T${m}`] += 1;
      quarterSingleNights[`Q${q}`] += 1;
      inYearSingleRoomNights += 1;
    }
    cursor += MS_PER_DAY;
    guard += 1;
  }

  const totalBookingNights = totalSingleRoomNights * cleanRooms;
  const totalNightsInYear = inYearSingleRoomNights * cleanRooms;

  for (let m = 1; m <= 12; m += 1) {
    const k = `T${m}`;
    byMonth[k] = monthSingleNights[k] * cleanRooms;
    if (cleanRevenue > 0 && totalSingleRoomNights > 0 && monthSingleNights[k] > 0) {
      revenueVndByMonth[k] = Math.round((cleanRevenue * monthSingleNights[k]) / totalSingleRoomNights);
    }
  }
  for (let q = 1; q <= 4; q += 1) {
    const qk = `Q${q}`;
    byQuarter[qk] = quarterSingleNights[qk] * cleanRooms;
    if (cleanRevenue > 0 && totalSingleRoomNights > 0 && quarterSingleNights[qk] > 0) {
      revenueVndByQuarter[qk] = Math.round((cleanRevenue * quarterSingleNights[qk]) / totalSingleRoomNights);
    }
  }

  const revenueVndInYear = cleanRevenue > 0 && totalSingleRoomNights > 0
    ? Math.round((cleanRevenue * inYearSingleRoomNights) / totalSingleRoomNights)
    : 0;

  return {
    totalBookingNights,
    totalNightsInYear,
    byMonth,
    byQuarter,
    revenueVndInYear,
    revenueVndByMonth,
    revenueVndByQuarter
  };
}

function firstPositiveNumber(...vals) {
  for (const v of vals) {
    if (v === null || v === undefined || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

function isExcludedCommit2027OrderStatus(rawStatus, record = null) {
  if (record && (record.isDeleted === true || record.isDraft === true)) return true;
  if (record && foldAscii(record.bookingIntent || '') === 'room_inquiry') return true;
  const status = foldAscii(rawStatus || record?.status || record?.itemStatus || '');
  return (
    status === OPS_ITEM_STATUSES.CANCELLED
    || status === 'cancelled'
    || status === 'canceled'
    || status === 'deleted'
    || status === 'void'
    || status === 'rejected'
    || status === 'draft'
  );
}

function isUnsentOrSendErrorStatus(rawStatus) {
  const status = foldAscii(rawStatus || '');
  return (
    status === OPS_ITEM_STATUSES.DRAFT_UNSENT
    || status === OPS_ITEM_STATUSES.SEND_ERROR
    || status === 'draft_unsent'
    || status === 'send_error'
  );
}

function resolveCommit2027ItemStayDates(item = {}, orderFallback = null) {
  let checkIn = String(item?.checkIn || '').trim().slice(0, 10);
  let checkOut = String(item?.checkOut || '').trim().slice(0, 10);

  if ((!checkIn || !checkOut) && Array.isArray(item?.roomLines) && item.roomLines.length > 0) {
    let minCi = '';
    let maxCo = '';
    for (const rl of item.roomLines) {
      if (!rl || typeof rl !== 'object') continue;
      const rCi = String(rl.checkIn || rl.fromDate || '').trim().slice(0, 10);
      const rCo = String(rl.checkOut || rl.toDate || '').trim().slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(rCi) && (!minCi || rCi < minCi)) minCi = rCi;
      if (/^\d{4}-\d{2}-\d{2}$/.test(rCo) && (!maxCo || rCo > maxCo)) maxCo = rCo;
    }
    if (!checkIn && minCi) checkIn = minCi;
    if (!checkOut && maxCo) checkOut = maxCo;
  }

  if (!checkIn && orderFallback) {
    checkIn = String(orderFallback.checkIn || '').trim().slice(0, 10);
  }
  if (!checkOut && orderFallback) {
    checkOut = String(orderFallback.checkOut || '').trim().slice(0, 10);
  }

  // For voucher items lacking explicit checkIn/checkOut, fallback to voucher/use/service/booked date
  const unitLower = foldAscii(item?.unit || '');
  const svcLower = foldAscii(item?.serviceType || orderFallback?.serviceType || '');
  const allotLower = foldAscii(item?.allotmentTag || item?.commitType || orderFallback?.allotmentTag || '');
  const isVoucherItem = svcLower === 'voucher' || unitLower === 'voucher' || unitLower === 'vc' || allotLower.includes('voucher') || Number(item?.voucherQty || 0) > 0;
  if (isVoucherItem && !checkIn) {
    checkIn = String(
      item?.useDate
      || item?.serviceDate
      || item?.voucherDate
      || item?.bookedDate
      || orderFallback?.bookedDate
      || orderFallback?.createdAt
      || ''
    ).trim().slice(0, 10);
  }

  return { checkIn, checkOut };
}

function resolveCommit2027SupplierCodeFromSources(item = null, orderData = null, indexOrd = null, {
  aliasToCanonical = null,
  suppliersByFacilityId = null
} = {}) {
  const tryLookupFac = (rec) => {
    if (!rec || !suppliersByFacilityId || typeof suppliersByFacilityId !== 'object') return '';
    const fids = [rec.facilityId, rec.supplierFacilityId, rec.hotelId];
    for (const rawFid of fids) {
      const fid = cleanOpsDocId(rawFid || '', 96);
      if (fid && suppliersByFacilityId[fid]?.supplierCode) {
        return cleanOpsDocId(suppliersByFacilityId[fid].supplierCode, 40).toUpperCase();
      }
    }
    return '';
  };

  const tryDirectAlias = (rawCode) => {
    const clean = cleanOpsDocId(rawCode || '', 40).toUpperCase();
    if (!clean) return '';
    if (aliasToCanonical instanceof Map) {
      if (aliasToCanonical.has(clean)) return aliasToCanonical.get(clean);
      const ck = canonicalSupplierCodeKey(clean);
      if (ck && aliasToCanonical.has(ck)) return aliasToCanonical.get(ck);
    }
    return '';
  };

  if (item && typeof item === 'object') {
    const fromSchema = resolveOrderPrimarySupplierCode({}, [item]);
    if (fromSchema) return fromSchema;
    const fromAlias = tryDirectAlias(item.supplierCode || item.tourkitCode || item.ttksId || '');
    if (fromAlias) return fromAlias;
    const fromFac = tryLookupFac(item);
    if (fromFac) return fromFac;
  }

  if (orderData && typeof orderData === 'object') {
    const fromOrder = resolveOrderPrimarySupplierCode(orderData, []);
    if (fromOrder) return fromOrder;
    const fromOrderAlias = tryDirectAlias(orderData.primarySupplierCode || orderData.supplierCode || orderData.tourkitCode || '');
    if (fromOrderAlias) return fromOrderAlias;
    const fromOrderFac = tryLookupFac(orderData);
    if (fromOrderFac) return fromOrderFac;
  }

  if (indexOrd && typeof indexOrd === 'object') {
    const fromIdx = cleanOpsDocId(indexOrd.primarySupplierCode || '', 40).toUpperCase();
    if (fromIdx) return fromIdx;
    const fromIdxFac = tryLookupFac(indexOrd);
    if (fromIdxFac) return fromIdxFac;
  }

  return '';
}

function isCancelPendingCommit2027Order(record = null) {
  if (!record || typeof record !== 'object') return false;
  return Boolean(
    record.deleteRequested === true
    || record.hasPendingCancelRequest === true
    || record.cancelRequested === true
    || foldAscii(record.cancelRequestStatus || '') === 'pending_approval'
  );
}

function isConfirmedSavedCommit2027Status(rawStatus) {
  const status = foldAscii(rawStatus || '');
  return (
    status === OPS_ITEM_STATUSES.CONFIRMED
    || status === OPS_ITEM_STATUSES.COMPLETED
    || status === 'confirmed'
    || status === 'completed'
    || status === 'checked_in'
    || status === 'checked_out'
  );
}

function resolveCommit2027ItemRooms(item = {}, orderFallback = null) {
  const direct = item?.totalRooms ?? item?.roomsCount ?? item?.rooms;
  if (direct !== undefined && direct !== null && Number.isFinite(Number(direct)) && Number(direct) > 0) {
    return Math.max(1, Math.floor(Number(direct)));
  }
  if (Array.isArray(item?.roomLines) && item.roomLines.length > 0) {
    const sum = item.roomLines.reduce((acc, rl) => {
      const n = Number(rl?.roomsCount ?? rl?.rooms ?? rl?.qty ?? 1);
      return acc + (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
    }, 0);
    if (sum > 0) return sum;
  }
  const fb = orderFallback ? Number(orderFallback.totalRooms ?? orderFallback.rooms ?? 1) : 1;
  return Math.max(1, Math.floor(Number.isFinite(fb) && fb > 0 ? fb : 1));
}

function indexEntryOverlapsTargetYear(decoded = {}, targetYear = COMMIT_2027_STAY_YEAR) {
  if (overlapsTargetYear(decoded.checkIn, decoded.checkOut, targetYear)) return true;
  const yPrefix = `${targetYear}-`;
  const checkIns = Array.isArray(decoded.activeHotelCheckIns) ? decoded.activeHotelCheckIns : [];
  const checkOuts = Array.isArray(decoded.activeHotelCheckOuts) ? decoded.activeHotelCheckOuts : [];
  for (let i = 0; i < checkIns.length; i += 1) {
    const ci = String(checkIns[i] || '').slice(0, 10);
    const co = String(checkOuts[i] || '').slice(0, 10);
    if (ci && co && overlapsTargetYear(ci, co, targetYear)) return true;
    if (ci.startsWith(yPrefix)) return true;
  }
  for (const coRaw of checkOuts) {
    const co = String(coRaw || '').slice(0, 10);
    if (co > `${targetYear}-01-01` && co <= `${targetYear + 1}-01-01`) return true;
  }
  return false;
}

/**
 * Pure per-order 2027 contribution calculator:
 * - Excludes cancelled / deleted / void / rejected / draft / draft_unsent / send_error orders.
 * - Keeps cancel-pending orders counted until confirmed cancelled.
 * - Separates No-show (`bucket: 'no_show'`) and LOCK (`bucket: 'lock'`) from standard stay production.
 * - Computes eligible revenue strictly night-by-night in targetYear (excluding ineligible surcharges).
 * - NEVER converts Vouchers (VC) into room nights!
 */
export function computeOrder2027CommitContribution(order = {}, targetYear = COMMIT_2027_STAY_YEAR) {
  const status = foldAscii(order?.status || order?.itemStatus || '');
  if (isExcludedCommit2027OrderStatus(status, order)) {
    return {
      counted: false,
      bucket: 'excluded',
      reason: (status === 'draft' || order?.isDraft === true || foldAscii(order?.bookingIntent || '') === 'room_inquiry')
        ? 'DRAFT_OR_INQUIRY'
        : 'CANCELLED_OR_DELETED',
      nights2027: 0,
      revenueVnd2027: 0,
      vouchers2027: 0,
      split: splitStayNightsByMonthAndQuarter('', '', 1, targetYear, 0)
    };
  }

  const rooms = Math.max(1, Math.floor(Number(order?.totalRooms ?? order?.rooms ?? 1) || 1));
  const rawBaseRev = order?.eligibleRevenueVnd !== undefined && order?.eligibleRevenueVnd !== null && Number.isFinite(Number(order.eligibleRevenueVnd))
    ? Number(order.eligibleRevenueVnd)
    : firstPositiveNumber(
      order?.itemNetTotal,
      order?.lineNetTotal,
      order?.netTotal,
      order?.netAmount,
      order?.totalPayable,
      order?.sellingAmount,
      order?.totalReceivable
    );
  const excludedRev = Math.max(0, Number(order?.ineligibleRevenueVnd || order?.excludedSurchargeVnd || 0) || 0);
  const eligibleRevVnd = Math.max(0, Math.round(rawBaseRev - (order?.eligibleRevenueVnd !== undefined && order?.eligibleRevenueVnd !== null ? 0 : excludedRev)));

  const split = splitStayNightsByMonthAndQuarter(order?.checkIn, order?.checkOut, rooms, targetYear, eligibleRevVnd);

  const isNoShow = order?.isNoShow === true || status === 'no_show' || status === 'noshow' || status === 'no-show';
  const allotTag = foldAscii(order?.allotmentTag || order?.commitType || '');
  const isLock = order?.isLockBatch === true || status === 'lock' || status === 'locked_allotment' || allotTag === 'lock' || /\block\b/.test(allotTag);
  const unitLower = foldAscii(order?.unit || '');
  const svcLower = foldAscii(order?.serviceType || '');
  const isVoucher = allotTag.includes('voucher') || unitLower === 'voucher' || unitLower === 'vc' || svcLower === 'voucher' || Number(order?.voucherQty || 0) > 0;

  if (split.totalNightsInYear <= 0 && !isVoucher) {
    return {
      counted: false,
      bucket: 'outside_year',
      reason: 'OUTSIDE_STAY_YEAR',
      nights2027: 0,
      revenueVnd2027: 0,
      vouchers2027: 0,
      split
    };
  }

  if (isNoShow) {
    return {
      counted: false,
      bucket: 'no_show',
      reason: 'NO_SHOW_SEPARATED',
      nights2027: split.totalNightsInYear,
      revenueVnd2027: split.revenueVndInYear,
      vouchers2027: 0,
      split
    };
  }

  if (isLock) {
    return {
      counted: false,
      bucket: 'lock',
      reason: 'LOCK_SEPARATED',
      nights2027: split.totalNightsInYear,
      revenueVnd2027: split.revenueVndInYear,
      vouchers2027: 0,
      split
    };
  }

  if (isVoucher) {
    // Strictly never convert VC into room nights!
    const stayInYear = split.totalNightsInYear > 0 || String(order?.checkIn || '').startsWith(String(targetYear));
    if (!stayInYear) {
      return {
        counted: false,
        bucket: 'outside_year',
        reason: 'OUTSIDE_STAY_YEAR',
        nights2027: 0,
        revenueVnd2027: 0,
        vouchers2027: 0,
        split
      };
    }
    const voucherQty = Math.max(1, Math.floor(Number(order?.voucherQty || order?.qty || rooms) || 1));
    return {
      counted: true,
      bucket: 'confirmed',
      reason: 'OK_VOUCHER',
      nights2027: 0,
      revenueVnd2027: split.revenueVndInYear,
      vouchers2027: voucherQty,
      split
    };
  }

  return {
    counted: true,
    bucket: 'confirmed',
    reason: 'OK',
    nights2027: split.totalNightsInYear,
    revenueVnd2027: split.revenueVndInYear,
    vouchers2027: 0,
    split
  };
}

/**
 * Collect all 2026 (early-bird) & 2027 shard doc IDs from ops_order_index/{dataEnv}_manifest.
 * Supports both compact YYYYMM (pilot_m_202611_p1) and dashed YYYY-MM (pilot_m_2026-11_p1).
 */
export function collectTargetYearShardIdsFromManifest(manifestData = null, dataEnv = 'pilot', targetYear = COMMIT_2027_STAY_YEAR) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const curY = String(Math.floor(Number(targetYear) || COMMIT_2027_STAY_YEAR));
  const prevY = String((Math.floor(Number(targetYear) || COMMIT_2027_STAY_YEAR)) - 1);
  const seen = new Set();
  const out = [];
  const pushShard = (id) => {
    const clean = String(id || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };

  const monthParts = manifestData?.monthParts && typeof manifestData.monthParts === 'object'
    ? manifestData.monthParts
    : {};
  for (const [ymKey, meta] of Object.entries(monthParts)) {
    const digits = String(ymKey || '').replace(/[^0-9]/g, '');
    if (!digits.startsWith(prevY) && !digits.startsWith(curY)) continue;
    const totalParts = Math.max(1, Number(meta?.totalParts) || Number(meta?.activePart) || 1);
    for (let p = 1; p <= totalParts; p += 1) {
      pushShard(`${envTag}_m_${ymKey}_p${p}`);
    }
  }

  if (Array.isArray(manifestData?.shards)) {
    const shardRe = new RegExp(`^${envTag}_m_(?:${prevY}|${curY})-?(?:0[1-9]|1[0-2])_p\\d+$`);
    for (const sh of manifestData.shards) {
      const s = String(sh || '').trim();
      if (shardRe.test(s)) pushShard(s);
    }
  }

  out.sort();
  return out;
}

function overlapsTargetYear(checkIn, checkOut, targetYear = COMMIT_2027_STAY_YEAR) {
  const ci = String(checkIn || '').trim().slice(0, 10);
  const co = String(checkOut || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ci) || !/^\d{4}-\d{2}-\d{2}$/.test(co)) return false;
  if (co <= ci) return false;
  const yStart = `${targetYear}-01-01`;
  const nextYStart = `${targetYear + 1}-01-01`;
  return co > yStart && ci < nextYStart;
}

function isCanonicalCodeToken(raw) {
  const c = cleanOpsDocId(raw || '', 40).toUpperCase();
  if (!c) return false;
  return CANONICAL_SUPPLIER_CODE_RE.test(c) || LEGACY_NCC_CODE_RE.test(c);
}

/**
 * Load all 2026-2027 order index shards in 1 fsBatchGetDocs call (breaks maxDocs: 1200, <= 17 subrequests, 0 Composite Indexes).
 * Deduplicates edited orders by orderCode (latest update wins, never double-counts date/room changes or cancellations).
 * Separates No-show & LOCK orders into dedicated buckets; NEVER fuzzy-matches by hotel name.
 */
export async function loadCommit2027OrdersFromIndex({
  env,
  saToken,
  dataEnv = 'pilot',
  targetYear = COMMIT_2027_STAY_YEAR,
  aliasToCanonical = new Map(),
  suppliersByFacilityId = {},
  revenueSupplierCodes = null,
  fetcher = fetch,
  maxSubrequests = COMMIT_2027_MAX_SUBREQUESTS,
  includePendingCodeOrders = false
} = {}) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const yearNum = Math.floor(Number(targetYear) || COMMIT_2027_STAY_YEAR);
  const budgetCap = Math.max(2, Math.min(COMMIT_2027_MAX_SUBREQUESTS, Math.floor(Number(maxSubrequests) || COMMIT_2027_MAX_SUBREQUESTS)));
  let subrequestCount = 0;
  let batchGetCalls = 0;

  const manifestId = `${envTag}_manifest`;
  subrequestCount += 1;
  const manifestSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDER_INDEX, manifestId, fetcher).catch(() => null);
  const manifestData = manifestSnap?.data || null;
  const manifestFound = Boolean(manifestData && typeof manifestData === 'object');
  const shardIds = manifestFound ? collectTargetYearShardIdsFromManifest(manifestData, envTag, yearNum) : [];

  if (!manifestFound || shardIds.length === 0) {
    return {
      hasManifest: manifestFound,
      manifestFound,
      shardIds,
      batchGetCalls,
      subrequestCount,
      maxSubrequests: budgetCap,
      withinSubrequestCap: subrequestCount <= budgetCap,
      totalIndexEntriesScanned: 0,
      confirmedOrders: [],
      pendingCodeOrders: [],
      unattributedLegacyOrders: [],
      noShowOrders: [],
      lockOrders: [],
      bySupplierCode: new Map()
    };
  }

  const shardDocNames = shardIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, id));
  const shardDocsMap = new Map();
  for (let i = 0; i < shardDocNames.length && subrequestCount < budgetCap; i += BATCH_GET_CHUNK_CAP) {
    const chunk = shardDocNames.slice(i, i + BATCH_GET_CHUNK_CAP);
    subrequestCount += 1;
    batchGetCalls += 1;
    const partMap = await fsBatchGetDocs(env, saToken, chunk, null, fetcher).catch(() => new Map());
    for (const [k, v] of partMap.entries()) shardDocsMap.set(k, v);
  }

  // Deduplicate by orderCode across shards: keep latest updatedAt version (prevents double count when stay dates shift across shards)
  const latestByOrderCode = new Map();
  let totalIndexEntriesScanned = 0;

  for (const docName of shardDocNames) {
    const snap = shardDocsMap.get(docName);
    const entriesObj = snap?.data?.entries;
    if (!entriesObj || typeof entriesObj !== 'object') continue;
    for (const [entryKey, rawVal] of Object.entries(entriesObj)) {
      totalIndexEntriesScanned += 1;
      const decoded = decodeOrderIndexEntry(rawVal);
      const code = String(decoded?.orderCode || entryKey || '').trim().toUpperCase();
      if (!decoded || !code) continue;
      const prev = latestByOrderCode.get(code);
      if (!prev) {
        latestByOrderCode.set(code, decoded);
      } else {
        const prevTs = (Number(prev.updatedAtEpoch || 0) * 1000) || Date.parse(prev.updatedAt || prev.bookedDate || '') || 0;
        const curTs = (Number(decoded.updatedAtEpoch || 0) * 1000) || Date.parse(decoded.updatedAt || decoded.bookedDate || '') || 0;
        if (curTs >= prevTs) latestByOrderCode.set(code, decoded);
      }
    }
  }

  const resolveAliasSc = (raw) => {
    const clean = cleanOpsDocId(raw || '', 40).toUpperCase();
    if (!clean) return '';
    if (aliasToCanonical instanceof Map) {
      if (aliasToCanonical.has(clean)) return aliasToCanonical.get(clean);
      const ck = canonicalSupplierCodeKey(clean);
      if (ck && aliasToCanonical.has(ck)) return aliasToCanonical.get(ck);
    }
    return clean;
  };

  const revSupSet = revenueSupplierCodes instanceof Set ? revenueSupplierCodes : new Set();
  const isRevenueSupplier = (rawSc) => {
    if (!revSupSet.size || !rawSc) return false;
    const clean = cleanOpsDocId(rawSc, 40).toUpperCase();
    if (!clean) return false;
    if (revSupSet.has(clean)) return true;
    const resolved = resolveAliasSc(clean);
    if (resolved && revSupSet.has(resolved)) return true;
    const ck = canonicalSupplierCodeKey(resolved || clean);
    return Boolean(ck && revSupSet.has(ck));
  };

  const decodedCandidates = [];
  for (const decoded of latestByOrderCode.values()) {
    if (isExcludedCommit2027OrderStatus(decoded.status, decoded)) {
      continue;
    }
    const hasBothDates = /^\d{4}-\d{2}-\d{2}$/.test(String(decoded.checkIn || '').slice(0, 10))
      && /^\d{4}-\d{2}-\d{2}$/.test(String(decoded.checkOut || '').slice(0, 10));
    if (hasBothDates) {
      if (!indexEntryOverlapsTargetYear(decoded, yearNum)) continue;
    } else {
      // RC9.4: Keep index entries missing ci/co (e.g., dates stored on roomLines or voucher items) for hydration
      const bdYear = Number(String(decoded.bookedDate || '').slice(0, 4)) || 0;
      if (bdYear > 0 && bdYear < yearNum - 1) continue;
    }
    decodedCandidates.push(decoded);
  }

  // v6.11.98 + v6.11.99 (#9 RC9.1/RC9.2/RC9.4): Hydrate target-year candidates that:
  // - miss `sc` or `cd`, or have `itemCount > 1` (multi-item),
  // - belong to a REVENUE_TRD supplier (e.g. KOI/Marriott) OR miss `tp` when revenue is needed,
  // - miss `bd`/`createdAt` or miss `ci`/`co` (roomLines/voucher dates),
  // - have status `draft_unsent` / `send_error` (verify `isDraft !== true` & `bookingIntent !== 'room_inquiry'` on order doc).
  const codesToHydrate = [];
  for (const ord of decodedCandidates) {
    const hasCode = Boolean(String(ord.primarySupplierCodeRef || '').trim());
    const hasSc = Boolean(String(ord.primarySupplierCode || '').trim());
    const isMultiItem = Number(ord.itemCount || 0) > 1;
    const isRevSup = isRevenueSupplier(ord.primarySupplierCode);
    const missingPayable = !(Number(ord.totalPayable) > 0);
    const missingBookedDate = !String(ord.bookedDate || ord.createdAt || '').trim();
    const missingStayDates = !String(ord.checkIn || '').trim() || !String(ord.checkOut || '').trim();
    const isUnsentOrErr = isUnsentOrSendErrorStatus(ord.status);
    if (
      !hasSc
      || !hasCode
      || isMultiItem
      || isRevSup
      || (missingPayable && !(Number(ord.totalReceivable) > 0))
      || missingBookedDate
      || missingStayDates
      || isUnsentOrErr
    ) {
      codesToHydrate.push(ord.orderCode);
    }
  }

  const hydratedOrdersByCode = new Map();
  if (codesToHydrate.length > 0 && subrequestCount < budgetCap) {
    const fallbackOrderDocs = new Map();
    const orderDocNames = codesToHydrate.map((oc) => fsDocName(env, OPS_COLLECTIONS.ORDERS, oc));
    const remainingBudget = Math.max(0, budgetCap - subrequestCount);
    const maxOrderBatches = remainingBudget >= 2 ? Math.max(1, remainingBudget - 1) : remainingBudget;
    let usedOrderBatches = 0;
    for (let i = 0; i < orderDocNames.length && usedOrderBatches < maxOrderBatches && subrequestCount < budgetCap; i += BATCH_GET_CHUNK_CAP) {
      const chunk = orderDocNames.slice(i, i + BATCH_GET_CHUNK_CAP);
      subrequestCount += 1;
      usedOrderBatches += 1;
      const resMap = await fsBatchGetDocs(env, saToken, chunk, null, fetcher).catch(() => new Map());
      for (const [k, v] of resMap.entries()) fallbackOrderDocs.set(k, v);
    }

    const itemIdsToRead = [];
    const seenItemIds = new Set();
    const orderItemIdsMap = new Map();
    for (const oc of codesToHydrate) {
      const snap = fallbackOrderDocs.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, oc));
      const oData = snap?.data;
      if (!oData) continue;
      const inlineItems = Array.isArray(oData.items) && oData.items.length > 0 ? oData.items : null;
      const itemIds = !inlineItems && Array.isArray(oData.itemIds)
        ? oData.itemIds.map((id) => String(id || '').trim()).filter(Boolean)
        : [];
      const hasValidItemsOrCode = Boolean(
        inlineItems
        || itemIds.length > 0
        || Number(oData.itemCount || 0) > 0
        || String(oData.primarySupplierCode || oData.supplierCode || oData.facilityId || '').trim()
      );
      const excluded = isExcludedCommit2027OrderStatus(oData.status, oData)
        || (isUnsentOrSendErrorStatus(oData.status) && !hasValidItemsOrCode);
      hydratedOrdersByCode.set(oc, {
        order: oData,
        docUpdateTime: snap?.updateTime || '',
        excluded,
        inlineItems,
        itemIds,
        fetchedItems: []
      });
      if (!excluded && itemIds.length > 0) {
        orderItemIdsMap.set(oc, itemIds);
        for (const itemId of itemIds) {
          if (!seenItemIds.has(itemId)) {
            seenItemIds.add(itemId);
            itemIdsToRead.push(itemId);
          }
        }
      }
    }

    if (itemIdsToRead.length > 0 && subrequestCount < budgetCap) {
      const fetchedItemsById = new Map();
      for (let i = 0; i < itemIdsToRead.length && subrequestCount < budgetCap; i += BATCH_GET_CHUNK_CAP) {
        const chunkNames = itemIdsToRead.slice(i, i + BATCH_GET_CHUNK_CAP).map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
        subrequestCount += 1;
        const itemMap = await fsBatchGetDocs(env, saToken, chunkNames, null, fetcher).catch(() => new Map());
        for (const [k, v] of itemMap.entries()) {
          if (v?.data) fetchedItemsById.set(k, v.data);
        }
      }
      for (const [oc, itemIds] of orderItemIdsMap.entries()) {
        const rec = hydratedOrdersByCode.get(oc);
        if (!rec) continue;
        for (const itemId of itemIds) {
          const itData = fetchedItemsById.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, itemId));
          if (itData) rec.fetchedItems.push({ ...itData, itemId: itData.itemId || itemId });
        }
      }
    }
  }

  const confirmedOrders = [];
  const pendingCodeOrders = [];
  const unattributedLegacyOrders = [];
  const legacyLinkedOrders = [];
  const noShowOrders = [];
  const lockOrders = [];
  const bySupplierCode = new Map();

  const ensureSupBucket = (supCode) => {
    if (!bySupplierCode.has(supCode)) {
      bySupplierCode.set(supCode, {
        supplierCode: supCode,
        nights2027: 0,
        revenueVnd2027: 0,
        vouchers2027: 0,
        pendingCodeNights2027: 0,
        cancelPendingNights2027: 0,
        noShowNights2027: 0,
        lockNights2027: 0,
        monthlyNights: emptyMonthlyMap(0),
        quarterlyNights: emptyQuarterlyMap(0),
        monthlyRevenueVnd: emptyMonthlyMap(0),
        quarterlyRevenueVnd: emptyQuarterlyMap(0),
        monthlyVouchers: emptyMonthlyMap(0),
        quarterlyVouchers: emptyQuarterlyMap(0),
        orders: [],
        legacyLinkedOrders: [],
        noShowOrders: [],
        lockOrders: []
      });
    }
    return bySupplierCode.get(supCode);
  };

  // Expand each candidate order into per-item evaluation entries (or 1 order-level entry when single-item / index-only)
  const evalEntries = [];
  for (const ord of decodedCandidates) {
    const hydrated = hydratedOrdersByCode.get(ord.orderCode);
    if (hydrated?.excluded) continue;

    const oData = hydrated?.order || null;
    const baseCancelPending = isCancelPendingCommit2027Order(ord) || isCancelPendingCommit2027Order(oData);
    const resolvedItems = hydrated
      ? (Array.isArray(hydrated.inlineItems) && hydrated.inlineItems.length > 0
        ? hydrated.inlineItems
        : (Array.isArray(hydrated.fetchedItems) && hydrated.fetchedItems.length > 0 ? hydrated.fetchedItems : null))
      : null;

    if (resolvedItems && resolvedItems.length > 0) {
      const singleItem = resolvedItems.length === 1;
      for (const it of resolvedItems) {
        if (!it || typeof it !== 'object') continue;
        if (isExcludedCommit2027OrderStatus(it.itemStatus, it)) continue;
        const itemCodeRef = String(it.supplierCodeRef || '').trim()
          || (singleItem ? String(oData?.primarySupplierCodeRef || ord.primarySupplierCodeRef || '').trim() : '');
        const itemRawSc = resolveCommit2027SupplierCodeFromSources(
          it,
          singleItem ? oData : null,
          singleItem ? ord : null,
          { aliasToCanonical, suppliersByFacilityId }
        );
        const itemRooms = resolveCommit2027ItemRooms(it, singleItem ? (oData || ord) : null);
        const { checkIn: itemCheckIn, checkOut: itemCheckOut } = resolveCommit2027ItemStayDates(it, singleItem ? (oData || ord) : null);
        const itemStatus = String(it.itemStatus || oData?.status || ord.status || '').trim();
        const itemVoucherQty = Number(
          it.voucherQty
          || (foldAscii(it.unit || '') === 'voucher' || foldAscii(it.unit || '') === 'vc' ? (it.qty || itemRooms || 1) : 0)
        ) || 0;
        const itemServiceType = String(it.serviceType || oData?.serviceType || ord.serviceType || 'hotel').toLowerCase();
        const itemNetVnd = firstPositiveNumber(
          it.itemNetTotal,
          it.lineNetTotal,
          it.netTotal,
          it.netAmount,
          it.totalPayable,
          singleItem ? oData?.totalPayable : 0,
          singleItem ? oData?.totalNet : 0,
          singleItem ? ord.totalPayable : 0
        );
        const itemSellVnd = firstPositiveNumber(
          it.sellingAmount,
          it.totalReceivable,
          singleItem ? oData?.totalReceivable : 0,
          singleItem ? ord.totalReceivable : 0
        );
        const itemCreatedAt = oData?.createdAt
          || oData?.orderCreatedAt
          || oData?.bookedAt
          || it.createdAt
          || ord.createdAt
          || oData?.updatedAt
          || hydrated?.docUpdateTime
          || '';
        evalEntries.push({
          ...ord,
          ...oData,
          orderCode: ord.orderCode,
          itemId: String(it.itemId || ''),
          status: itemStatus,
          itemStatus,
          primarySupplierCodeRef: itemCodeRef,
          primarySupplierCode: itemRawSc,
          primaryServiceName: it.supplierName || it.title || oData?.primaryServiceName || ord.primaryServiceName || '',
          checkIn: itemCheckIn,
          checkOut: itemCheckOut,
          totalRooms: itemRooms,
          itemNetTotal: itemNetVnd,
          totalPayable: itemNetVnd,
          sellingAmount: itemSellVnd,
          totalReceivable: itemSellVnd,
          eligibleRevenueVnd: it.eligibleRevenueVnd,
          ineligibleRevenueVnd: it.ineligibleRevenueVnd,
          excludedSurchargeVnd: it.excludedSurchargeVnd,
          allotmentTag: it.allotmentTag || it.commitType || oData?.allotmentTag || ord.allotmentTag || '',
          unit: it.unit || '',
          voucherQty: itemVoucherQty,
          serviceType: itemServiceType,
          createdAt: itemCreatedAt,
          bookedDate: oData?.bookedDate || it.bookedDate || ord.bookedDate || '',
          legacyOriginalOrderId: it.legacyOriginalOrderId || oData?.legacyOriginalOrderId || ord.legacyOriginalOrderId || '',
          cancelPending: baseCancelPending || isCancelPendingCommit2027Order(it)
        });
      }
      continue;
    }

    if (oData) {
      const resolvedSc = resolveCommit2027SupplierCodeFromSources(null, oData, ord, { aliasToCanonical, suppliersByFacilityId });
      const resolvedCodeRef = String(oData.primarySupplierCodeRef || ord.primarySupplierCodeRef || '').trim();
      const { checkIn: oCheckIn, checkOut: oCheckOut } = resolveCommit2027ItemStayDates(oData, ord);
      const oNetVnd = firstPositiveNumber(oData.totalPayable, oData.totalNet, ord.totalPayable);
      const oSellVnd = firstPositiveNumber(oData.sellingAmount, oData.totalReceivable, ord.totalReceivable);
      evalEntries.push({
        ...ord,
        ...oData,
        orderCode: ord.orderCode,
        itemId: '',
        status: oData.status || ord.status || '',
        primarySupplierCodeRef: resolvedCodeRef,
        primarySupplierCode: resolvedSc,
        checkIn: oCheckIn,
        checkOut: oCheckOut,
        totalRooms: Math.max(1, Number(oData.totalRooms ?? ord.totalRooms ?? 1) || 1),
        totalPayable: oNetVnd,
        sellingAmount: oSellVnd,
        totalReceivable: oSellVnd,
        voucherQty: Number(oData.voucherQty || ord.voucherQty || 0) || 0,
        serviceType: String(oData.serviceType || ord.serviceType || 'hotel').toLowerCase(),
        createdAt: oData.createdAt || oData.orderCreatedAt || oData.bookedAt || ord.createdAt || oData.updatedAt || hydrated?.docUpdateTime || '',
        bookedDate: oData.bookedDate || ord.bookedDate || '',
        cancelPending: baseCancelPending
      });
      continue;
    }

    evalEntries.push({
      ...ord,
      itemId: '',
      primarySupplierCode: resolveCommit2027SupplierCodeFromSources(null, null, ord, { aliasToCanonical, suppliersByFacilityId }),
      cancelPending: baseCancelPending
    });
  }

  for (const ord of evalEntries) {
    const codeRef = String(ord.primarySupplierCodeRef || '').trim();
    const rawSc = cleanOpsDocId(ord.primarySupplierCode || '', 40).toUpperCase();
    const canonicalSc = rawSc ? resolveAliasSc(rawSc) : '';
    const rooms = Math.max(1, Number(ord.totalRooms) || 1);

    const contrib = computeOrder2027CommitContribution({
      ...ord,
      voucherQty: ord.voucherQty || 0,
      serviceType: ord.serviceType || 'hotel'
    }, yearNum);

    if (contrib.bucket === 'excluded' || contrib.bucket === 'outside_year') continue;

    const cutoffInfo = classifyCommit2027OrderByCutoff(ord, COMMIT_2027_CUTOFF_ISO);
    if (cutoffInfo.classification === 'LEGACY_OPENING_LINKED') {
      const linkedRec = {
        orderCode: ord.orderCode,
        itemId: ord.itemId || '',
        supplierCode: canonicalSc,
        legacyOriginalOrderId: cutoffInfo.legacyOriginalOrderId,
        checkIn: ord.checkIn,
        checkOut: ord.checkOut,
        rooms,
        nights2027: contrib.nights2027,
        reason: cutoffInfo.reason
      };
      legacyLinkedOrders.push(linkedRec);
      if (canonicalSc) ensureSupBucket(canonicalSc).legacyLinkedOrders.push(linkedRec);
      continue;
    }

    const isEffectivelyConfirmed = Boolean(codeRef)
      || isConfirmedSavedCommit2027Status(ord.status)
      || includePendingCodeOrders === true;

    if (!isEffectivelyConfirmed) {
      pendingCodeOrders.push({
        orderCode: ord.orderCode,
        itemId: ord.itemId || '',
        supplierCode: canonicalSc,
        checkIn: ord.checkIn,
        checkOut: ord.checkOut,
        rooms,
        nights2027: contrib.nights2027,
        cancelPending: Boolean(ord.cancelPending)
      });
      if (canonicalSc) {
        const b = ensureSupBucket(canonicalSc);
        b.pendingCodeNights2027 += contrib.nights2027;
      }
      continue;
    }

    if (!canonicalSc) {
      unattributedLegacyOrders.push({
        orderCode: ord.orderCode,
        itemId: ord.itemId || '',
        primaryServiceName: ord.primaryServiceName || '',
        checkIn: ord.checkIn,
        checkOut: ord.checkOut,
        rooms,
        nights2027: contrib.nights2027,
        reason: 'MISSING_SUPPLIER_CODE_NO_FUZZY_MATCH'
      });
      continue;
    }

    const monthlyVouchers = emptyMonthlyMap(0);
    const quarterlyVouchers = emptyQuarterlyMap(0);
    if (contrib.vouchers2027 > 0) {
      const ciMonth = Number(String(ord.checkIn || '').slice(5, 7)) || 1;
      const ciYear = Number(String(ord.checkIn || '').slice(0, 4)) || yearNum;
      const mIdx = ciYear === yearNum ? Math.max(1, Math.min(12, ciMonth)) : 1;
      const qIdx = Math.ceil(mIdx / 3);
      monthlyVouchers[`T${mIdx}`] = contrib.vouchers2027;
      quarterlyVouchers[`Q${qIdx}`] = contrib.vouchers2027;
    }

    const orderSummary = {
      orderCode: ord.orderCode,
      itemId: ord.itemId || '',
      supplierCode: canonicalSc,
      supplierCodeRef: codeRef,
      guestRepName: ord.guestRepName || '',
      salesName: ord.salesName || '',
      branch: ord.branch || '',
      createdAt: ord.createdAt || ord.orderCreatedAt || ord.bookedAt || '',
      bookedDate: ord.bookedDate || '',
      cutoffClass: cutoffInfo.classification,
      isEligibleNewWeb: cutoffInfo.isEligibleNewWeb,
      legacyOriginalOrderId: cutoffInfo.legacyOriginalOrderId,
      checkIn: ord.checkIn,
      checkOut: ord.checkOut,
      rooms,
      nights2027: contrib.nights2027,
      revenueVnd2027: contrib.revenueVnd2027,
      revenueMillion2027: round2(contrib.revenueVnd2027 / 1_000_000),
      voucherQty: contrib.vouchers2027,
      status: ord.status || '',
      cancelPending: Boolean(ord.cancelPending),
      bucket: contrib.bucket,
      monthlyNights: contrib.nights2027 > 0 ? { ...contrib.split.byMonth } : emptyMonthlyMap(0),
      quarterlyNights: contrib.nights2027 > 0 ? { ...contrib.split.byQuarter } : emptyQuarterlyMap(0),
      monthlyRevenueVnd: contrib.revenueVnd2027 > 0 ? { ...contrib.split.revenueVndByMonth } : emptyMonthlyMap(0),
      quarterlyRevenueVnd: contrib.revenueVnd2027 > 0 ? { ...contrib.split.revenueVndByQuarter } : emptyQuarterlyMap(0),
      monthlyVouchers,
      quarterlyVouchers
    };

    const b = ensureSupBucket(canonicalSc);

    if (contrib.bucket === 'no_show') {
      noShowOrders.push(orderSummary);
      b.noShowNights2027 += contrib.nights2027;
      b.noShowOrders.push(orderSummary);
      continue;
    }
    if (contrib.bucket === 'lock') {
      lockOrders.push(orderSummary);
      b.lockNights2027 += contrib.nights2027;
      b.lockOrders.push(orderSummary);
      continue;
    }

    confirmedOrders.push(orderSummary);
    b.nights2027 += contrib.nights2027;
    b.revenueVnd2027 += contrib.revenueVnd2027;
    b.vouchers2027 += contrib.vouchers2027;
    if (ord.cancelPending && contrib.nights2027 > 0) {
      b.cancelPendingNights2027 += contrib.nights2027;
    }

    if (contrib.nights2027 > 0) {
      for (let m = 1; m <= 12; m += 1) {
        const k = `T${m}`;
        b.monthlyNights[k] += contrib.split.byMonth[k];
      }
      for (let q = 1; q <= 4; q += 1) {
        const qk = `Q${q}`;
        b.quarterlyNights[qk] += contrib.split.byQuarter[qk];
      }
    }
    for (let m = 1; m <= 12; m += 1) {
      const k = `T${m}`;
      b.monthlyRevenueVnd[k] += contrib.split.revenueVndByMonth[k];
    }
    for (let q = 1; q <= 4; q += 1) {
      const qk = `Q${q}`;
      b.quarterlyRevenueVnd[qk] += contrib.split.revenueVndByQuarter[qk];
    }
    if (contrib.vouchers2027 > 0) {
      const ciMonth = Number(String(ord.checkIn || '').slice(5, 7)) || 1;
      const ciYear = Number(String(ord.checkIn || '').slice(0, 4)) || yearNum;
      const mIdx = ciYear === yearNum ? Math.max(1, Math.min(12, ciMonth)) : 1;
      const qIdx = Math.ceil(mIdx / 3);
      b.monthlyVouchers[`T${mIdx}`] += contrib.vouchers2027;
      b.quarterlyVouchers[`Q${qIdx}`] += contrib.vouchers2027;
    }
    b.orders.push(orderSummary);
  }

  return {
    hasManifest: true,
    manifestFound: true,
    shardIds,
    batchGetCalls,
    subrequestCount,
    maxSubrequests: budgetCap,
    withinSubrequestCap: subrequestCount <= budgetCap,
    totalIndexEntriesScanned,
    confirmedOrders,
    pendingCodeOrders,
    unattributedLegacyOrders,
    legacyLinkedOrders,
    noShowOrders,
    lockOrders,
    bySupplierCode
  };
}

/**
 * Deterministic idempotency key for `_WEB_OPENING_2027` snapshot records:
 *   `snapshotId + contractFundId + period + unit`
 */
export function buildOpeningSnapshotKey({
  snapshotId = COMMIT_2027_SNAPSHOT_ID,
  contractFundId = '',
  period = 'YEAR',
  unit = 'NIGHTS'
} = {}) {
  const sId = sanitizeOpsText(snapshotId || COMMIT_2027_SNAPSHOT_ID, 64).toUpperCase().replace(/\s+/g, '_');
  const cfId = normalizeCommit2027ContractFundId(contractFundId || '') || sanitizeOpsText(contractFundId || '', 96).toUpperCase();
  const per = sanitizeOpsText(period || 'YEAR', 16).toUpperCase().replace(/\s+/g, '_');
  const uInfo = (unit === 'NIGHTS' || unit === 'REVENUE_TRD' || unit === 'VOUCHER')
    ? unit
    : normalizeCommit2027UnitStrict(unit).unitCode;
  return `${sId}|${cfId}|${per}|${uInfo}`;
}

/**
 * Deterministic idempotency key for legacy opening delta events:
 *   `deltaEventId + eventVersion`
 */
export function buildOpeningDeltaKey({ deltaEventId = '', eventVersion = 'v1' } = {}) {
  const id = sanitizeOpsText(deltaEventId || '', 96).toUpperCase().replace(/\s+/g, '_');
  const ver = sanitizeOpsText(String(eventVersion ?? 'v1'), 32).toUpperCase().replace(/\s+/g, '_');
  if (!id) return '';
  return `${id}@${ver || 'V1'}`;
}

/**
 * Parse order creation timestamp with strict Asia/Ho_Chi_Minh (+07:00) handling.
 * Date-only strings (`YYYY-MM-DD`) are anchored at 00:00:00+07:00.
 */
export function parseCommit2027OrderCreatedMs(order = {}) {
  const raw = String(
    order?.createdAt
    || order?.orderCreatedAt
    || order?.bookedAt
    || order?.bookedDate
    || order?.updatedAt
    || ''
  ).trim();
  if (raw) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const ms = Date.parse(`${raw}T00:00:00+07:00`);
      return Number.isFinite(ms) ? ms : null;
    }
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?$/.test(raw)) {
      const normalized = raw.replace(' ', 'T');
      const ms = Date.parse(`${normalized}+07:00`);
      return Number.isFinite(ms) ? ms : null;
    }
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return ms;
  }
  const ep = Number(order?.updatedAtEpoch || 0);
  if (Number.isFinite(ep) && ep > 0) {
    return ep < 1e12 ? ep * 1000 : ep;
  }
  return null;
}

/**
 * Classify an order against the 2027 opening cutoff (`2027-01-01T00:00:00+07:00` ICT):
 * - Any order linked to `legacyOriginalOrderId` (re-entered onto Web after cutoff) is
 *   `LEGACY_OPENING_LINKED` -> NEVER counted as new Web production (0 double-count).
 * - Orders created strictly `< cutoff` -> `PRE_CUTOFF_OPENING` (covered by Sheet opening).
 * - Orders created `>= cutoff` without `legacyOriginalOrderId` -> `POST_CUTOFF_NEW_WEB`.
 */
export function classifyCommit2027OrderByCutoff(order = {}, cutoffIso = COMMIT_2027_CUTOFF_ISO) {
  const legacyOriginalOrderId = sanitizeOpsText(
    order?.legacyOriginalOrderId || order?.legacyOrderId || '',
    96
  );
  const isLegacyLink = Boolean(
    legacyOriginalOrderId
    || order?.isLegacyOpeningLink === true
    || order?.openingLinked === true
    || foldAscii(order?.sourceType || '') === 'legacy_opening_import'
  );
  if (isLegacyLink) {
    return {
      classification: 'LEGACY_OPENING_LINKED',
      isEligibleNewWeb: false,
      legacyOriginalOrderId: legacyOriginalOrderId || String(order?.orderCode || ''),
      createdAtMs: parseCommit2027OrderCreatedMs(order),
      cutoffIso,
      reason: 'LINKED_TO_LEGACY_OPENING'
    };
  }

  const cutoffMs = Date.parse(cutoffIso || COMMIT_2027_CUTOFF_ISO);
  const createdAtMs = parseCommit2027OrderCreatedMs(order);
  if (createdAtMs === null) {
    return {
      classification: 'UNKNOWN_CREATED_AT',
      isEligibleNewWeb: false,
      legacyOriginalOrderId: '',
      createdAtMs: null,
      cutoffIso,
      reason: 'MISSING_CREATED_AT'
    };
  }
  if (createdAtMs < cutoffMs) {
    return {
      classification: 'PRE_CUTOFF_OPENING',
      isEligibleNewWeb: false,
      legacyOriginalOrderId: '',
      createdAtMs,
      cutoffIso,
      reason: 'CREATED_BEFORE_CUTOFF'
    };
  }
  return {
    classification: 'POST_CUTOFF_NEW_WEB',
    isEligibleNewWeb: true,
    legacyOriginalOrderId: '',
    createdAtMs,
    cutoffIso,
    reason: 'CREATED_ON_OR_AFTER_CUTOFF'
  };
}

function isOpeningB2ClosedStatus(rawB2) {
  const f = foldAscii(rawB2);
  if (!f) return false;
  if (
    f.includes('cho chot')
    || f.includes('chua chot')
    || f.includes('waiting')
    || f.includes('pending')
    || f.includes('draft')
    || f.includes('nhap')
  ) {
    return false;
  }
  return (
    f.includes('da chot')
    || f.includes('final')
    || f.includes('locked')
    || f.includes('verified')
    || f.includes('confirmed')
    || f.includes('chot dau ky')
    || f === 'closed'
    || f === 'ok'
  );
}

/**
 * v6.11.99 (#14): Recognizes live `_WEB_OPENING_2027` B2 statuses where raw 2026 balances
 * have already been captured (`"CHỜ XÁC MINH – ĐÃ CHỤP RAW, CHƯA IMPORT WEB"` or finalized),
 * while strictly keeping `"CHỜ CHỐT"` / `"CHƯA CHỐT"` locked as WAITING_CUTOFF.
 */
export function isOpeningB2RawCapturedStatus(rawB2) {
  const f = foldAscii(rawB2);
  if (!f) return false;
  if (f.includes('cho chot') || f.includes('chua chot')) return false;
  return (
    isOpeningB2ClosedStatus(rawB2)
    || f.includes('da chup raw')
    || f.includes('da chup')
    || f.includes('cho xac minh')
  );
}

function isOpeningRowCheckStatusBlocked(rawCheckStatus) {
  const f = foldAscii(rawCheckStatus);
  if (!f) return false;
  return (
    f.includes('cho')
    || f.includes('chua')
    || f.includes('loi')
    || f.includes('error')
    || f.includes('pending')
    || f.includes('reject')
    || f.includes('fail')
    || f.includes('lech')
    || f.includes('thieu')
    || f.includes('block')
  );
}

function isOpeningRowCheckStatusHardBlocked(rawCheckStatus) {
  const f = foldAscii(rawCheckStatus);
  if (!f) return false;
  if (f.includes('cho xac minh') || f.includes('chua import')) return false;
  return (
    f.includes('cho chot')
    || f.includes('chua chot')
    || f.includes('loi')
    || f.includes('error')
    || f.includes('reject')
    || f.includes('fail')
    || f.includes('block')
  );
}

/**
 * Read-only parser for hidden Sheet tab `_WEB_OPENING_2027` (`gid=2027010100`, 28 columns A..AB).
 * - Cell `B2` (`rawRows[1][1]`) governs snapshot cutoff status (`CHỜ CHỐT ...` vs finalized vs `CHỜ XÁC MINH – ĐÃ CHỤP RAW`).
 * - Row 5 (`index 4`) is header, rows 6+ (`index 5+`) are data rows.
 * - Anti-fake-zero invariant: when `B2` is `CHỜ CHỐT` or opening value is blank or col `H`/`I`
 *   is missing/unverified -> NEVER coerces to `0`; marks `WAITING_CUTOFF` or `PENDING_VERIFICATION`
 *   with `verifiedOpeningValue = null`. NEVER guesses supplier identity by hotel name.
 * - v6.11.99 (#14): Also computes `isRawCaptured`, `autoOpeningValue`, `autoMonthlyOpening`, and supports
 *   `allowRawCaptured` / `allowMissingContractFundId` (fallback `supplierCode` / `productCode` + `KSxxxx`).
 */
export function parseCommit2027OpeningTabValues(rawRows = [], {
  suppliersByCode = null,
  aliasToCanonical = null,
  allowRawCaptured = false,
  allowMissingContractFundId = false,
  nowIso = new Date().toISOString()
} = {}) {
  const rowsArr = Array.isArray(rawRows) ? rawRows : [];
  const rawB2 = sanitizeOpsText(rowsArr[1]?.[1] ?? '', 160);
  const isSnapshotClosed = isOpeningB2ClosedStatus(rawB2);
  const isRawCaptured = isOpeningB2RawCapturedStatus(rawB2);
  const effectiveClosed = isSnapshotClosed || (allowRawCaptured === true && isRawCaptured);
  const snapshotStatus = effectiveClosed ? 'FINALIZED' : 'WAITING_CUTOFF';

  const headerIdx = 4; // Row 5 (0-based index 4)
  const dataStartIdx = 5; // Row 6 (0-based index 5+)
  const headerRow = Array.isArray(rowsArr[headerIdx]) ? rowsArr[headerIdx] : [];

  const supCanonLookup = new Map();
  const extAlias = new Map(aliasToCanonical instanceof Map ? aliasToCanonical.entries() : []);
  const hasCatalog = Boolean(suppliersByCode && typeof suppliersByCode === 'object' && Object.keys(suppliersByCode).length > 0);
  if (hasCatalog) {
    for (const [code, sup] of Object.entries(suppliersByCode)) {
      if (!sup || typeof sup !== 'object' || sup.isAliasRedirect === true || sup.active === false) continue;
      const upCode = cleanOpsDocId(code || sup.supplierCode || '', 40).toUpperCase();
      if (!upCode) continue;
      const cKey = canonicalSupplierCodeKey(upCode);
      if (cKey) supCanonLookup.set(cKey, sup);
      const shortC = cleanOpsDocId(sup.shortSupplierCode || '', 40).toUpperCase();
      if (shortC) {
        extAlias.set(shortC, upCode);
        const sKey = canonicalSupplierCodeKey(shortC);
        if (sKey && !supCanonLookup.has(sKey)) supCanonLookup.set(sKey, sup);
      }
      if (sup.legacySupplierCode) {
        const legC = cleanOpsDocId(sup.legacySupplierCode, 40).toUpperCase();
        if (legC && !extAlias.has(legC)) extAlias.set(legC, upCode);
      }
      if (Array.isArray(sup.legacyCodes)) {
        for (const lc of sup.legacyCodes) {
          const cleanLc = cleanOpsDocId(lc || '', 40).toUpperCase();
          if (cleanLc && !extAlias.has(cleanLc)) extAlias.set(cleanLc, upCode);
        }
      }
    }
  }

  const parsedRows = [];
  const verifiedRows = [];
  const pendingRows = [];
  const byContractFundId = {};
  const byProductCode = {};
  const bySupplierCode = {};
  const byCanonSupplierCodeKey = {};
  const recordsByKey = {};

  for (let i = dataStartIdx; i < rowsArr.length; i += 1) {
    const r = Array.isArray(rowsArr[i]) ? rowsArr[i] : [];
    const rawSnapshotId = sanitizeOpsText(r[0] ?? '', 64) || COMMIT_2027_SNAPSHOT_ID;
    const rawCutoffIct = sanitizeOpsText(r[1] ?? '', 64) || COMMIT_2027_CUTOFF_ISO;
    const capturedAtIct = sanitizeOpsText(r[2] ?? '', 64);
    const sourceModifiedAt = sanitizeOpsText(r[3] ?? '', 64);
    const sourceProductCode = sanitizeOpsText(r[4] ?? '', 64).toUpperCase();
    const supplierName = sanitizeOpsText(r[5] ?? '', 160);
    const legacySupplierCode = sanitizeOpsText(r[6] ?? '', 64).toUpperCase();
    const rawVerifiedCode = sanitizeOpsText(r[7] ?? '', 64).toUpperCase();
    const rawContractFundId = sanitizeOpsText(r[8] ?? '', 96);
    const rawUnit = sanitizeOpsText(r[9] ?? '', 40);
    const commitAtSource = parseSheetNumericValue(r[10]);
    const rawOpeningYear = parseSheetNumericValue(r[11]);

    if (!sourceProductCode && !supplierName && !rawVerifiedCode && !rawContractFundId) continue;
    const fProd = foldAscii(sourceProductCode);
    const fName = foldAscii(supplierName);
    if (fProd === 'ma sp nguon' || fName === 'ten ncc' || fName === 'tong cong') continue;

    const unitInfo = normalizeCommit2027UnitStrict(rawUnit);
    const verifiedWebSupplierCode = isOfficialWebSupplierCode(rawVerifiedCode)
      ? cleanOpsDocId(rawVerifiedCode, 40).toUpperCase()
      : '';
    const cfCheck = validateCommit2027ContractFundId(rawContractFundId, {
      supplierCode: verifiedWebSupplierCode || rawVerifiedCode
    });
    const contractFundId = cfCheck.ok ? cfCheck.contractFundId : '';
    const effectiveKey = contractFundId || verifiedWebSupplierCode || sourceProductCode;

    const rawMonthlyOpening = {};
    const normalizedMonthlyOpening = {};
    for (let m = 1; m <= 12; m += 1) {
      const mk = `T${m}`;
      const rawM = parseSheetNumericValue(r[11 + m]); // cols M..X -> indices 12..23
      rawMonthlyOpening[mk] = rawM;
      normalizedMonthlyOpening[mk] = rawM === null
        ? null
        : (unitInfo.unitCode === 'REVENUE_TRD' ? normalizeRevenueToMillion(rawM, unitInfo) : round2(rawM));
    }

    const sourceSummaryRow = parseSheetIntOrNull(r[24]);
    const checkStatus = sanitizeOpsText(r[25] ?? '', 80);
    const sourceUpdatedAt = sanitizeOpsText(r[26] ?? '', 64);
    const note = sanitizeOpsText(r[27] ?? '', 300);

    // Strictly resolve against catalog by official code ONLY (NEVER by hotel name!)
    let resolvedCatalogSupplierCode = verifiedWebSupplierCode;
    let catalogMatched = !hasCatalog;
    if (hasCatalog && verifiedWebSupplierCode) {
      const mapped = extAlias.get(verifiedWebSupplierCode) || verifiedWebSupplierCode;
      const directSup = suppliersByCode[mapped] || supCanonLookup.get(canonicalSupplierCodeKey(mapped)) || null;
      if (directSup) {
        resolvedCatalogSupplierCode = cleanOpsDocId(directSup.supplierCode || mapped, 40).toUpperCase();
        catalogMatched = true;
      } else {
        catalogMatched = false;
      }
    }

    const checkBlocked = allowRawCaptured
      ? isOpeningRowCheckStatusHardBlocked(checkStatus)
      : isOpeningRowCheckStatusBlocked(checkStatus);

    let status = 'VERIFIED';
    let verificationReason = 'OK';
    if (!effectiveClosed) {
      status = 'WAITING_CUTOFF';
      verificationReason = 'SNAPSHOT_WAITING_CUTOFF';
    } else if (!verifiedWebSupplierCode && !(allowMissingContractFundId && sourceProductCode)) {
      status = 'PENDING_VERIFICATION';
      verificationReason = 'MISSING_VERIFIED_WEB_SUPPLIER_CODE';
    } else if (!contractFundId && !allowMissingContractFundId) {
      status = 'PENDING_VERIFICATION';
      verificationReason = cfCheck.code || 'MISSING_CONTRACT_FUND_ID';
    } else if (rawOpeningYear === null || rawOpeningYear < 0) {
      status = 'PENDING_VERIFICATION';
      verificationReason = 'EMPTY_OPENING_VALUE';
    } else if (checkBlocked) {
      status = 'PENDING_VERIFICATION';
      verificationReason = 'ROW_CHECK_STATUS_NOT_VERIFIED';
    } else if (hasCatalog && verifiedWebSupplierCode && !catalogMatched) {
      status = 'PENDING_VERIFICATION';
      verificationReason = 'WEB_SUPPLIER_CODE_NOT_FOUND';
    }

    const isVerified = status === 'VERIFIED';
    const normalizedYearVal = (rawOpeningYear !== null && Number.isFinite(rawOpeningYear) && rawOpeningYear >= 0)
      ? (unitInfo.unitCode === 'REVENUE_TRD' ? normalizeRevenueToMillion(rawOpeningYear, unitInfo) : round2(rawOpeningYear))
      : null;
    const verifiedOpeningValue = isVerified ? normalizedYearVal : null;
    const verifiedMonthlyOpening = isVerified ? { ...normalizedMonthlyOpening } : emptyMonthlyMap(null);
    const verifiedQuarterlyOpening = isVerified
      ? sumSheetMonthsToQuarters(verifiedMonthlyOpening)
      : emptyQuarterlyMap(null);

    const autoEligible = Boolean(
      isRawCaptured
      && normalizedYearVal !== null
      && !isOpeningRowCheckStatusHardBlocked(checkStatus)
      && (verifiedWebSupplierCode || sourceProductCode)
    );
    const autoOpeningValue = autoEligible ? normalizedYearVal : null;
    const autoMonthlyOpening = autoEligible ? { ...normalizedMonthlyOpening } : emptyMonthlyMap(null);
    const autoQuarterlyOpening = autoEligible ? sumSheetMonthsToQuarters(autoMonthlyOpening) : emptyQuarterlyMap(null);

    const keyForIdem = contractFundId || (allowMissingContractFundId ? effectiveKey : '');
    const idempotencyKey = keyForIdem
      ? buildOpeningSnapshotKey({
        snapshotId: rawSnapshotId,
        contractFundId: keyForIdem,
        period: 'YEAR',
        unit: unitInfo.unitCode
      })
      : '';

    const monthlyIdempotencyKeys = {};
    if (keyForIdem) {
      for (let m = 1; m <= 12; m += 1) {
        const mk = `T${m}`;
        monthlyIdempotencyKeys[mk] = buildOpeningSnapshotKey({
          snapshotId: rawSnapshotId,
          contractFundId: keyForIdem,
          period: mk,
          unit: unitInfo.unitCode
        });
      }
    }

    const rec = {
      rowNumber: i + 1,
      snapshotId: rawSnapshotId,
      cutoffIct: rawCutoffIct,
      capturedAtIct,
      sourceModifiedAt,
      sourceProductCode,
      supplierName,
      legacySupplierCode,
      rawVerifiedWebSupplierCode: rawVerifiedCode,
      verifiedWebSupplierCode,
      canonicalWebSupplierCode: isVerified ? resolvedCatalogSupplierCode : (autoEligible ? resolvedCatalogSupplierCode : ''),
      contractFundId,
      effectiveOpeningKey: effectiveKey,
      rawContractFundId,
      unit: unitInfo.unit,
      unitDisplay: unitInfo.unitDisplay,
      unitCode: unitInfo.unitCode,
      commitAtSource: commitAtSource === null
        ? null
        : (unitInfo.unitCode === 'REVENUE_TRD' ? normalizeRevenueToMillion(commitAtSource, unitInfo) : round2(commitAtSource)),
      rawOpeningYearValue: rawOpeningYear,
      rawMonthlyOpening,
      verifiedOpeningValue,
      verifiedMonthlyOpening,
      verifiedQuarterlyOpening,
      autoEligible,
      autoOpeningValue,
      autoMonthlyOpening,
      autoQuarterlyOpening,
      sourceSummaryRow,
      checkStatus,
      sourceUpdatedAt,
      note,
      status,
      isVerified,
      verificationReason,
      idempotencyKey,
      monthlyIdempotencyKeys
    };

    parsedRows.push(rec);
    if (isVerified) {
      verifiedRows.push(rec);
      if (idempotencyKey && !recordsByKey[idempotencyKey]) {
        recordsByKey[idempotencyKey] = rec;
      }
      if (contractFundId && !byContractFundId[contractFundId]) {
        byContractFundId[contractFundId] = rec;
      }
      if (sourceProductCode && !byProductCode[sourceProductCode]) {
        byProductCode[sourceProductCode] = rec;
      }
      const supIdxCode = resolvedCatalogSupplierCode || verifiedWebSupplierCode;
      if (supIdxCode && !bySupplierCode[supIdxCode]) {
        bySupplierCode[supIdxCode] = rec;
      }
      const supCk = canonicalSupplierCodeKey(supIdxCode);
      if (supCk && !byCanonSupplierCodeKey[supCk]) {
        byCanonSupplierCodeKey[supCk] = rec;
      }
    } else {
      pendingRows.push(rec);
    }
  }

  let overallStatus = snapshotStatus;
  if (effectiveClosed) {
    if (verifiedRows.length === 0 && parsedRows.length > 0) overallStatus = 'PENDING_VERIFICATION';
    else if (verifiedRows.length > 0 && pendingRows.length > 0) overallStatus = 'PARTIAL_VERIFIED';
    else if (verifiedRows.length > 0) overallStatus = 'VERIFIED';
    else overallStatus = 'EMPTY';
  }

  return {
    tabName: COMMIT_2027_OPENING_TAB_NAME,
    gid: COMMIT_2027_OPENING_GID,
    snapshotId: parsedRows[0]?.snapshotId || COMMIT_2027_SNAPSHOT_ID,
    cutoffIct: parsedRows[0]?.cutoffIct || COMMIT_2027_CUTOFF_ISO,
    b2RawStatus: rawB2,
    isSnapshotClosed,
    isRawCaptured,
    status: overallStatus,
    headerFound: headerRow.length > 0,
    totalRows: parsedRows.length,
    verifiedCount: verifiedRows.length,
    pendingCount: pendingRows.length,
    rows: parsedRows,
    verifiedRows,
    pendingRows,
    byContractFundId,
    byProductCode,
    bySupplierCode,
    byCanonSupplierCodeKey,
    recordsByKey,
    readOnly: true,
    parsedAt: nowIso
  };
}

/**
 * v6.11.99 (#14): Extract read-only auto-initialized 2026 opening balance records from `_WEB_OPENING_2027`
 * (accepting both finalized `ĐÃ CHỐT` and raw-captured `"CHỜ XÁC MINH – ĐÃ CHỤP RAW, CHƯA IMPORT WEB"`).
 * Strictly respects `CHỜ CHỐT` (returns empty when B2 says `CHỜ CHỐT` / `WAITING_CUTOFF` without raw capture)
 * and NEVER overwrites `manualOverride: true` docs.
 */
export function buildAutoInitOpeningRecordsFromOpeningTab(opening2027 = null, {
  resolveSupplierCode = null
} = {}) {
  if (!opening2027 || typeof opening2027 !== 'object') return [];
  const rawB2 = String(opening2027.b2RawStatus || '');
  const isClosed = opening2027.isSnapshotClosed === true;
  const isRawCap = opening2027.isRawCaptured === true || isOpeningB2RawCapturedStatus(rawB2);
  if (!isClosed && !isRawCap) return [];

  const rows = Array.isArray(opening2027.rows) ? opening2027.rows : [];
  const out = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    if (isOpeningRowCheckStatusHardBlocked(r.checkStatus || '')) continue;

    const unitInfo = (r.unitCode === 'NIGHTS' || r.unitCode === 'REVENUE_TRD' || r.unitCode === 'VOUCHER')
      ? {
        unit: r.unit || (r.unitCode === 'REVENUE_TRD' ? 'VND' : (r.unitCode === 'VOUCHER' ? 'Voucher' : 'Đêm')),
        unitDisplay: r.unitDisplay || (r.unitCode === 'REVENUE_TRD' ? 'trđ' : (r.unitCode === 'VOUCHER' ? 'VC' : 'Đêm')),
        unitCode: r.unitCode,
        rawUnit: r.unit || ''
      }
      : normalizeCommit2027UnitStrict(r.unit || '');

    const rawYear = r.rawOpeningYearValue !== undefined && r.rawOpeningYearValue !== null
      ? Number(r.rawOpeningYearValue)
      : (r.autoOpeningValue !== undefined && r.autoOpeningValue !== null
        ? Number(r.autoOpeningValue)
        : (r.verifiedOpeningValue !== undefined && r.verifiedOpeningValue !== null ? Number(r.verifiedOpeningValue) : null));
    if (rawYear === null || !Number.isFinite(rawYear) || rawYear < 0) continue;

    const rawSup = cleanOpsDocId(
      r.canonicalWebSupplierCode || r.verifiedWebSupplierCode || r.supplierCode || '',
      40
    ).toUpperCase();
    const resolvedSup = typeof resolveSupplierCode === 'function' && rawSup
      ? resolveSupplierCode(rawSup)
      : rawSup;
    const prodCode = sanitizeOpsText(r.sourceProductCode || r.productCode || '', 64).toUpperCase();
    const cfId = normalizeCommit2027ContractFundId(r.contractFundId || '');
    if (!resolvedSup && !prodCode && !cfId) continue;

    const normalizedVal = unitInfo.unitCode === 'REVENUE_TRD'
      ? normalizeRevenueToMillion(rawYear, unitInfo)
      : round2(rawYear);

    const monthlyOut = {};
    const srcMonthly = r.autoMonthlyOpening || r.verifiedMonthlyOpening || r.rawMonthlyOpening || r.monthlyOpening || null;
    if (srcMonthly && typeof srcMonthly === 'object') {
      for (let m = 1; m <= 12; m += 1) {
        const mk = `T${m}`;
        const mv = srcMonthly[mk];
        if (mv !== null && mv !== undefined && mv !== '' && Number.isFinite(Number(mv))) {
          monthlyOut[mk] = unitInfo.unitCode === 'REVENUE_TRD'
            ? normalizeRevenueToMillion(Number(mv), unitInfo)
            : round2(Number(mv));
        } else {
          monthlyOut[mk] = null;
        }
      }
    }

    out.push({
      snapshotId: r.snapshotId || opening2027.snapshotId || COMMIT_2027_SNAPSHOT_ID,
      contractFundId: cfId,
      productCode: prodCode,
      sourceProductCode: prodCode,
      supplierCode: resolvedSup || rawSup,
      verifiedWebSupplierCode: rawSup,
      canonicalWebSupplierCode: resolvedSup || rawSup,
      supplierName: sanitizeOpsText(r.supplierName || '', 160),
      unit: unitInfo.unit,
      unitDisplay: unitInfo.unitDisplay,
      unitCode: unitInfo.unitCode,
      openingValue: normalizedVal,
      verifiedOpeningValue: normalizedVal,
      rawOpeningYearValue: unitInfo.unitCode === 'REVENUE_TRD'
        ? (Math.abs(rawYear) >= 1_000_000 ? Math.round(rawYear) : Math.round(rawYear * 1_000_000))
        : round2(rawYear),
      monthlyOpening: Object.keys(monthlyOut).length > 0 ? monthlyOut : null,
      verifiedMonthlyOpening: Object.keys(monthlyOut).length > 0 ? monthlyOut : null,
      isVerified: true,
      openingStatus: 'VERIFIED',
      status: 'VERIFIED',
      openingSource: 'sheet_opening_auto',
      manualOverride: false,
      autoInitialized: true,
      updatedBy: 'sheet:_WEB_OPENING_2027',
      updatedAt: r.sourceUpdatedAt || r.capturedAtIct || opening2027.parsedAt || ''
    });
  }
  return out;
}

/**
 * Atomic & strictly idempotent read-only import of `_WEB_OPENING_2027`.
 * - When `B2` is `WAITING_CUTOFF` (`CHỜ CHỐT`), performs atomic NO-OP without inserting `0`
 *   or wiping previously verified records.
 * - Keyed by `snapshotId + contractFundId + period + unit` (`buildOpeningSnapshotKey`).
 * - Importing the same snapshot 3x in a row produces 0 duplicates and identical `webSold` & `remainingWeb`.
 * - Preserves `deltasByEventKey` completely untouched across re-imports.
 */
export function importCommit2027OpeningSnapshot(existingStore = null, parsedOpening = null, {
  suppliersByCode = null,
  aliasToCanonical = null,
  nowIso = new Date().toISOString()
} = {}) {
  const prev = existingStore && typeof existingStore === 'object' ? existingStore : {};
  const nextRecordsByKey = {};
  for (const [k, v] of Object.entries(prev.recordsByKey || {})) {
    if (k && v && typeof v === 'object') nextRecordsByKey[k] = { ...v, verifiedMonthlyOpening: { ...(v.verifiedMonthlyOpening || {}) } };
  }
  const nextByCfId = {};
  for (const [k, v] of Object.entries(prev.byContractFundId || {})) {
    if (k && v && typeof v === 'object') nextByCfId[k] = { ...v, verifiedMonthlyOpening: { ...(v.verifiedMonthlyOpening || {}) } };
  }
  const nextDeltas = {};
  for (const [k, v] of Object.entries(prev.deltasByEventKey || {})) {
    if (k && v && typeof v === 'object') nextDeltas[k] = { ...v, monthlyDeltas: { ...(v.monthlyDeltas || {}) } };
  }

  const parsed = Array.isArray(parsedOpening)
    ? parseCommit2027OpeningTabValues(parsedOpening, { suppliersByCode, aliasToCanonical, nowIso })
    : (parsedOpening && typeof parsedOpening === 'object' ? parsedOpening : null);

  if (!parsed || parsed.status === 'WAITING_CUTOFF' || parsed.isSnapshotClosed === false) {
    const store = {
      snapshotId: parsed?.snapshotId || prev.snapshotId || COMMIT_2027_SNAPSHOT_ID,
      cutoffIct: parsed?.cutoffIct || prev.cutoffIct || COMMIT_2027_CUTOFF_ISO,
      b2RawStatus: parsed?.b2RawStatus || prev.b2RawStatus || '',
      status: Object.keys(nextRecordsByKey).length > 0 ? (prev.status || 'IMPORTED') : 'WAITING_CUTOFF',
      recordsByKey: nextRecordsByKey,
      byContractFundId: nextByCfId,
      deltasByEventKey: nextDeltas,
      pendingRows: Array.isArray(parsed?.pendingRows) ? parsed.pendingRows.slice() : (Array.isArray(prev.pendingRows) ? prev.pendingRows.slice() : []),
      importCount: Number(prev.importCount || 0),
      lastImportedAt: prev.lastImportedAt || '',
      readOnly: true
    };
    return {
      ok: true,
      applied: false,
      status: 'WAITING_CUTOFF',
      importedCount: 0,
      unchangedCount: Object.keys(nextRecordsByKey).length,
      pendingCount: store.pendingRows.length,
      store
    };
  }

  const hasCatalog = Boolean(suppliersByCode && typeof suppliersByCode === 'object' && Object.keys(suppliersByCode).length > 0);
  const extAlias = new Map(aliasToCanonical instanceof Map ? aliasToCanonical.entries() : []);
  const supCanonLookup = new Map();
  if (hasCatalog) {
    for (const [code, sup] of Object.entries(suppliersByCode)) {
      if (!sup || typeof sup !== 'object' || sup.isAliasRedirect === true || sup.active === false) continue;
      const upCode = cleanOpsDocId(code || sup.supplierCode || '', 40).toUpperCase();
      if (!upCode) continue;
      const cKey = canonicalSupplierCodeKey(upCode);
      if (cKey) supCanonLookup.set(cKey, sup);
      const shortC = cleanOpsDocId(sup.shortSupplierCode || '', 40).toUpperCase();
      if (shortC) {
        extAlias.set(shortC, upCode);
        const sKey = canonicalSupplierCodeKey(shortC);
        if (sKey && !supCanonLookup.has(sKey)) supCanonLookup.set(sKey, sup);
      }
    }
  }

  let importedCount = 0;
  let unchangedCount = 0;
  const nextPending = Array.isArray(parsed.pendingRows) ? parsed.pendingRows.slice() : [];

  for (const row of (Array.isArray(parsed.verifiedRows) ? parsed.verifiedRows : [])) {
    if (!row || row.isVerified !== true || row.verifiedOpeningValue === null || !row.contractFundId || !row.verifiedWebSupplierCode) {
      if (row) nextPending.push({ ...row, status: 'PENDING_VERIFICATION', isVerified: false, verifiedOpeningValue: null });
      continue;
    }

    let canonCode = row.canonicalWebSupplierCode || row.verifiedWebSupplierCode;
    if (hasCatalog) {
      const mapped = extAlias.get(row.verifiedWebSupplierCode) || row.verifiedWebSupplierCode;
      const matchedSup = suppliersByCode[mapped] || supCanonLookup.get(canonicalSupplierCodeKey(mapped)) || null;
      if (!matchedSup) {
        nextPending.push({
          ...row,
          status: 'PENDING_VERIFICATION',
          isVerified: false,
          verifiedOpeningValue: null,
          verificationReason: 'WEB_SUPPLIER_CODE_NOT_FOUND'
        });
        continue;
      }
      canonCode = cleanOpsDocId(matchedSup.supplierCode || mapped, 40).toUpperCase();
    }

    const key = row.idempotencyKey || buildOpeningSnapshotKey({
      snapshotId: row.snapshotId || COMMIT_2027_SNAPSHOT_ID,
      contractFundId: row.contractFundId,
      period: 'YEAR',
      unit: row.unitCode || row.unit
    });
    if (!key) continue;

    if (nextRecordsByKey[key]) {
      // Strictly idempotent: never re-add or overwrite immutable verified snapshot!
      unchangedCount += 1;
      continue;
    }

    const immutableRec = {
      ...row,
      canonicalWebSupplierCode: canonCode,
      idempotencyKey: key,
      verifiedMonthlyOpening: { ...(row.verifiedMonthlyOpening || emptyMonthlyMap(null)) },
      verifiedQuarterlyOpening: { ...(row.verifiedQuarterlyOpening || emptyQuarterlyMap(null)) },
      importedAt: nowIso,
      immutable: true
    };
    nextRecordsByKey[key] = immutableRec;
    nextByCfId[row.contractFundId] = immutableRec;
    importedCount += 1;
  }

  const totalVerified = Object.keys(nextRecordsByKey).length;
  const storeStatus = totalVerified === 0
    ? 'PENDING_VERIFICATION'
    : (nextPending.length > 0 ? 'PARTIAL_VERIFIED' : 'IMPORTED');

  const store = {
    snapshotId: parsed.snapshotId || COMMIT_2027_SNAPSHOT_ID,
    cutoffIct: parsed.cutoffIct || COMMIT_2027_CUTOFF_ISO,
    b2RawStatus: parsed.b2RawStatus || '',
    status: storeStatus,
    recordsByKey: nextRecordsByKey,
    byContractFundId: nextByCfId,
    deltasByEventKey: nextDeltas,
    pendingRows: nextPending,
    importCount: Number(prev.importCount || 0) + 1,
    lastImportedAt: nowIso,
    readOnly: true
  };

  return {
    ok: true,
    applied: importedCount > 0,
    status: storeStatus,
    importedCount,
    unchangedCount,
    pendingCount: nextPending.length,
    totalVerified,
    store
  };
}

/**
 * Record an idempotent legacy opening adjustment delta (post-cutoff cancel/modify of pre-cutoff
 * opening booking, or late supplier confirmation for pre-cutoff booking).
 * - Keyed by `deltaEventId + eventVersion` (re-applying the same event is a safe no-op).
 * - Adjusts exact stay months (`T1..T12`) & year total WITHOUT mutating the immutable opening snapshot.
 * - Enforces strict unit matching (NEVER mixes Đêm / trđ / VC).
 */
export function applyOpeningLegacyDelta(openingStore = null, deltaEvent = {}, {
  nowIso = new Date().toISOString()
} = {}) {
  const prev = openingStore && typeof openingStore === 'object' ? openingStore : {};
  const nextRecordsByKey = {};
  for (const [k, v] of Object.entries(prev.recordsByKey || {})) {
    if (k && v && typeof v === 'object') nextRecordsByKey[k] = { ...v, verifiedMonthlyOpening: { ...(v.verifiedMonthlyOpening || {}) } };
  }
  const nextByCfId = {};
  for (const [k, v] of Object.entries(prev.byContractFundId || {})) {
    if (k && v && typeof v === 'object') nextByCfId[k] = { ...v, verifiedMonthlyOpening: { ...(v.verifiedMonthlyOpening || {}) } };
  }
  const nextDeltas = {};
  for (const [k, v] of Object.entries(prev.deltasByEventKey || {})) {
    if (k && v && typeof v === 'object') nextDeltas[k] = { ...v, monthlyDeltas: { ...(v.monthlyDeltas || {}) } };
  }

  const baseStore = {
    ...prev,
    snapshotId: prev.snapshotId || COMMIT_2027_SNAPSHOT_ID,
    cutoffIct: prev.cutoffIct || COMMIT_2027_CUTOFF_ISO,
    recordsByKey: nextRecordsByKey,
    byContractFundId: nextByCfId,
    deltasByEventKey: nextDeltas,
    pendingRows: Array.isArray(prev.pendingRows) ? prev.pendingRows.slice() : []
  };

  const deltaEventId = sanitizeOpsText(deltaEvent?.deltaEventId || '', 96);
  const eventVersion = sanitizeOpsText(String(deltaEvent?.eventVersion ?? 'v1'), 32) || 'v1';
  const deltaKey = buildOpeningDeltaKey({ deltaEventId, eventVersion });
  if (!deltaKey) {
    return { ok: false, error: 'DELTA_EVENT_ID_REQUIRED', applied: false, idempotentDuplicate: false, store: baseStore };
  }

  const contractFundId = normalizeCommit2027ContractFundId(deltaEvent?.contractFundId || '');
  if (!contractFundId) {
    return { ok: false, error: 'CONTRACT_FUND_ID_REQUIRED', applied: false, idempotentDuplicate: false, store: baseStore };
  }

  const reason = sanitizeOpsText(deltaEvent?.reason || '', 300);
  if (!reason) {
    return { ok: false, error: 'DELTA_REASON_REQUIRED', applied: false, idempotentDuplicate: false, store: baseStore };
  }

  const legacyEvidence = deltaEvent?.legacyEvidence ?? deltaEvent?.legacyOriginalOrderId ?? '';
  const hasEvidence = typeof legacyEvidence === 'string'
    ? Boolean(legacyEvidence.trim())
    : Boolean(legacyEvidence && typeof legacyEvidence === 'object' && Object.keys(legacyEvidence).length > 0);
  if (!hasEvidence) {
    return { ok: false, error: 'LEGACY_EVIDENCE_REQUIRED', applied: false, idempotentDuplicate: false, store: baseStore };
  }

  if (nextDeltas[deltaKey]) {
    return {
      ok: true,
      applied: false,
      idempotentDuplicate: true,
      deltaKey,
      deltaRecord: nextDeltas[deltaKey],
      store: baseStore
    };
  }

  const matchedOpening = nextByCfId[contractFundId] || null;
  const rawUnit = deltaEvent?.unitCode || deltaEvent?.unit || matchedOpening?.unit || 'Đêm';
  const unitInfo = (rawUnit === 'NIGHTS' || rawUnit === 'REVENUE_TRD' || rawUnit === 'VOUCHER')
    ? {
      unit: rawUnit === 'REVENUE_TRD' ? 'VND' : (rawUnit === 'VOUCHER' ? 'Voucher' : 'Đêm'),
      unitDisplay: rawUnit === 'REVENUE_TRD' ? 'trđ' : (rawUnit === 'VOUCHER' ? 'VC' : 'Đêm'),
      unitCode: rawUnit
    }
    : normalizeCommit2027UnitStrict(rawUnit);

  if (matchedOpening && matchedOpening.unitCode && matchedOpening.unitCode !== unitInfo.unitCode) {
    return {
      ok: false,
      error: 'UNIT_MISMATCH',
      applied: false,
      idempotentDuplicate: false,
      store: baseStore
    };
  }

  const monthlyDeltas = emptyMonthlyMap(0);
  let hasMonthlyInput = false;
  if (deltaEvent?.monthlyDeltas && typeof deltaEvent.monthlyDeltas === 'object') {
    for (let m = 1; m <= 12; m += 1) {
      const mk = `T${m}`;
      const rawV = deltaEvent.monthlyDeltas[mk];
      if (rawV !== undefined && rawV !== null && rawV !== '' && Number.isFinite(Number(rawV))) {
        const val = unitInfo.unitCode === 'REVENUE_TRD'
          ? normalizeRevenueToMillion(Number(rawV), unitInfo)
          : round2(Number(rawV));
        monthlyDeltas[mk] = val;
        hasMonthlyInput = true;
      }
    }
  }

  let deltaValue = null;
  if (deltaEvent?.deltaValue !== undefined && deltaEvent?.deltaValue !== null && deltaEvent?.deltaValue !== '' && Number.isFinite(Number(deltaEvent.deltaValue))) {
    deltaValue = unitInfo.unitCode === 'REVENUE_TRD'
      ? normalizeRevenueToMillion(Number(deltaEvent.deltaValue), unitInfo)
      : round2(Number(deltaEvent.deltaValue));
  } else if (hasMonthlyInput) {
    let sum = 0;
    for (let m = 1; m <= 12; m += 1) sum += monthlyDeltas[`T${m}`];
    deltaValue = round2(sum);
  }

  if (deltaValue === null || !Number.isFinite(deltaValue)) {
    return { ok: false, error: 'DELTA_VALUE_REQUIRED', applied: false, idempotentDuplicate: false, store: baseStore };
  }

  if (!hasMonthlyInput && deltaEvent?.stayMonth) {
    const smMatch = /^T?(\d{1,2})$/i.exec(String(deltaEvent.stayMonth).trim());
    if (smMatch) {
      const mNum = Number(smMatch[1]);
      if (mNum >= 1 && mNum <= 12) {
        monthlyDeltas[`T${mNum}`] = deltaValue;
      }
    }
  }

  const quarterlyDeltas = emptyQuarterlyMap(0);
  for (let q = 1; q <= 4; q += 1) {
    const startM = (q - 1) * 3 + 1;
    quarterlyDeltas[`Q${q}`] = round2(
      monthlyDeltas[`T${startM}`] + monthlyDeltas[`T${startM + 1}`] + monthlyDeltas[`T${startM + 2}`]
    );
  }

  const deltaRecord = {
    deltaKey,
    deltaEventId,
    eventVersion,
    contractFundId,
    supplierCode: cleanOpsDocId(deltaEvent?.supplierCode || matchedOpening?.canonicalWebSupplierCode || matchedOpening?.verifiedWebSupplierCode || '', 40).toUpperCase(),
    unit: unitInfo.unit,
    unitDisplay: unitInfo.unitDisplay,
    unitCode: unitInfo.unitCode,
    deltaType: sanitizeOpsText(deltaEvent?.deltaType || 'cancel_opening_booking', 64),
    deltaValue,
    monthlyDeltas,
    quarterlyDeltas,
    reason,
    legacyEvidence: typeof legacyEvidence === 'string' ? sanitizeOpsText(legacyEvidence, 240) : { ...legacyEvidence },
    verified: deltaEvent?.verified !== false,
    appliedBy: sanitizeOpsText(deltaEvent?.appliedBy || '', 120),
    appliedAt: sanitizeOpsText(deltaEvent?.appliedAt || nowIso, 64)
  };

  nextDeltas[deltaKey] = deltaRecord;

  return {
    ok: true,
    applied: true,
    idempotentDuplicate: false,
    deltaKey,
    deltaRecord,
    store: baseStore
  };
}

/**
 * Sum all verified legacy opening deltas matching a contractFundId & unitCode.
 */
export function summarizeOpeningDeltasForContract(openingStoreOrDeltas = null, contractFundId = '', unitCode = 'NIGHTS') {
  const cfId = normalizeCommit2027ContractFundId(contractFundId || '');
  const uCode = (unitCode === 'NIGHTS' || unitCode === 'REVENUE_TRD' || unitCode === 'VOUCHER')
    ? unitCode
    : normalizeCommit2027UnitStrict(unitCode).unitCode;
  const list = Array.isArray(openingStoreOrDeltas)
    ? openingStoreOrDeltas
    : Object.values(openingStoreOrDeltas?.deltasByEventKey || {});

  const monthlyDeltas = emptyMonthlyMap(0);
  const quarterlyDeltas = emptyQuarterlyMap(0);
  const matched = [];
  let totalDelta = 0;

  for (const d of list) {
    if (!d || typeof d !== 'object' || d.verified === false) continue;
    const dCf = normalizeCommit2027ContractFundId(d.contractFundId || '');
    if (!cfId || dCf !== cfId) continue;
    const dUnit = (d.unitCode === 'NIGHTS' || d.unitCode === 'REVENUE_TRD' || d.unitCode === 'VOUCHER')
      ? d.unitCode
      : normalizeCommit2027UnitStrict(d.unit || '').unitCode;
    if (dUnit !== uCode) continue;

    const val = Number(d.deltaValue);
    if (!Number.isFinite(val)) continue;
    totalDelta = round2(totalDelta + val);
    for (let m = 1; m <= 12; m += 1) {
      const mk = `T${m}`;
      const mv = Number(d.monthlyDeltas?.[mk] || 0);
      if (Number.isFinite(mv) && mv !== 0) {
        monthlyDeltas[mk] = round2(monthlyDeltas[mk] + mv);
      }
    }
    matched.push(d);
  }

  for (let q = 1; q <= 4; q += 1) {
    const startM = (q - 1) * 3 + 1;
    quarterlyDeltas[`Q${q}`] = round2(
      monthlyDeltas[`T${startM}`] + monthlyDeltas[`T${startM + 1}`] + monthlyDeltas[`T${startM + 2}`]
    );
  }

  return {
    totalDelta,
    monthlyDeltas,
    quarterlyDeltas,
    deltaCount: matched.length,
    deltas: matched
  };
}

/**
 * Pure calculator for the unified 2027 Web sold formula:
 *   `webSold2027 = verifiedOpeningValue + eligibleNewWebSold + sum(verifiedLegacyDeltas)`
 * Applies identically across Year total, T1..T12, Q1..Q4, % achieved, and `remainingWeb = target - webSold2027`.
 * Strictly enforces:
 * - Cutoff `00:00:00 01/01/2027 +07:00` (excludes pre-cutoff bookings & `legacyOriginalOrderId`-linked re-entries).
 * - Cross-year stay-night splitting (`31/12/2026 -> 03/01/2027` x 2 rooms = 4 nights in 2027).
 * - Strict unit separation (Đêm / trđ / VC — NEVER converts vouchers to nights or mixes units).
 * - Anti-fake-zero: unverified / WAITING_CUTOFF opening stays `null` (NEVER coerced to `0`).
 */
export function computeCommit2027WebSoldWithOpening({
  openingRecord = null,
  orders = [],
  deltas = [],
  contractFundId = '',
  unit = 'Đêm',
  targetAmount = null,
  isTopAcc = false,
  targetYear = COMMIT_2027_STAY_YEAR,
  cutoffIso = COMMIT_2027_CUTOFF_ISO
} = {}) {
  const unitInfo = (unit === 'NIGHTS' || unit === 'REVENUE_TRD' || unit === 'VOUCHER')
    ? {
      unit: unit === 'REVENUE_TRD' ? 'VND' : (unit === 'VOUCHER' ? 'Voucher' : 'Đêm'),
      unitDisplay: unit === 'REVENUE_TRD' ? 'trđ' : (unit === 'VOUCHER' ? 'VC' : 'Đêm'),
      unitCode: unit
    }
    : normalizeCommit2027UnitStrict(unit);

  const cfId = normalizeCommit2027ContractFundId(contractFundId || openingRecord?.contractFundId || '');
  const rawOpeningVal = openingRecord
    ? (openingRecord.verifiedOpeningValue !== undefined && openingRecord.verifiedOpeningValue !== null
      ? openingRecord.verifiedOpeningValue
      : openingRecord.openingValue)
    : null;
  const recUnitCode = openingRecord
    ? (openingRecord.unitCode || (openingRecord.unit ? normalizeCommit2027UnitStrict(openingRecord.unit).unitCode : unitInfo.unitCode))
    : '';
  const recBlocked = Boolean(
    !openingRecord
    || (openingRecord.manualOverride !== true && (
      openingRecord.isVerified === false
      || openingRecord.isPendingClose === true
      || openingRecord.openingStatus === 'CHO_CHOT'
      || openingRecord.status === 'WAITING_CUTOFF'
      || openingRecord.status === 'PENDING_VERIFICATION'
    ))
  );
  const openingVerified = Boolean(
    openingRecord
    && !recBlocked
    && (openingRecord.isVerified === true || openingRecord.manualOverride === true || openingRecord.openingStatus === 'DA_CHOT')
    && rawOpeningVal !== null
    && rawOpeningVal !== undefined
    && Number.isFinite(Number(rawOpeningVal))
    && (!recUnitCode || recUnitCode === unitInfo.unitCode)
  );
  const openingStatus = openingVerified
    ? 'VERIFIED'
    : String(openingRecord?.status || openingRecord?.openingStatus || 'NOT_PRESENT');
  const verifiedOpeningValue = openingVerified ? round2(Number(rawOpeningVal)) : null;

  const newWebMonthly = emptyMonthlyMap(0);
  const newWebQuarterly = emptyQuarterlyMap(0);
  let eligibleNewWebSold = 0;
  const eligibleNewWebOrders = [];
  const preCutoffOpeningOrders = [];
  const legacyLinkedOrders = [];
  const excludedOrders = [];

  for (const ord of (Array.isArray(orders) ? orders : [])) {
    if (!ord || typeof ord !== 'object') continue;
    const cutoffClass = classifyCommit2027OrderByCutoff(ord, cutoffIso);
    if (cutoffClass.classification === 'LEGACY_OPENING_LINKED') {
      legacyLinkedOrders.push({ orderCode: ord.orderCode || '', legacyOriginalOrderId: cutoffClass.legacyOriginalOrderId });
      continue;
    }
    if (cutoffClass.classification === 'PRE_CUTOFF_OPENING') {
      preCutoffOpeningOrders.push({ orderCode: ord.orderCode || '', createdAt: ord.createdAt || ord.bookedDate || '' });
      continue;
    }
    if (!cutoffClass.isEligibleNewWeb) {
      excludedOrders.push({ orderCode: ord.orderCode || '', reason: cutoffClass.reason });
      continue;
    }

    const contrib = computeOrder2027CommitContribution(ord, targetYear);
    if (!contrib.counted) {
      excludedOrders.push({ orderCode: ord.orderCode || '', reason: contrib.reason });
      continue;
    }

    let orderVal = 0;
    if (unitInfo.unitCode === 'NIGHTS') {
      orderVal = contrib.nights2027;
      if (orderVal > 0) {
        for (let m = 1; m <= 12; m += 1) {
          const mk = `T${m}`;
          newWebMonthly[mk] = round2(newWebMonthly[mk] + contrib.split.byMonth[mk]);
        }
        for (let q = 1; q <= 4; q += 1) {
          const qk = `Q${q}`;
          newWebQuarterly[qk] = round2(newWebQuarterly[qk] + contrib.split.byQuarter[qk]);
        }
      }
    } else if (unitInfo.unitCode === 'REVENUE_TRD') {
      orderVal = round2(contrib.revenueVnd2027 / 1_000_000);
      if (orderVal > 0) {
        for (let m = 1; m <= 12; m += 1) {
          const mk = `T${m}`;
          newWebMonthly[mk] = round2(newWebMonthly[mk] + (contrib.split.revenueVndByMonth[mk] / 1_000_000));
        }
        for (let q = 1; q <= 4; q += 1) {
          const qk = `Q${q}`;
          newWebQuarterly[qk] = round2(newWebQuarterly[qk] + (contrib.split.revenueVndByQuarter[qk] / 1_000_000));
        }
      }
    } else {
      orderVal = contrib.vouchers2027;
      if (orderVal > 0) {
        const ciMonth = Number(String(ord.checkIn || '').slice(5, 7)) || 1;
        const ciYear = Number(String(ord.checkIn || '').slice(0, 4)) || targetYear;
        const mIdx = ciYear === targetYear ? Math.max(1, Math.min(12, ciMonth)) : 1;
        const qIdx = Math.ceil(mIdx / 3);
        newWebMonthly[`T${mIdx}`] = round2(newWebMonthly[`T${mIdx}`] + orderVal);
        newWebQuarterly[`Q${qIdx}`] = round2(newWebQuarterly[`Q${qIdx}`] + orderVal);
      }
    }

    if (orderVal > 0) {
      eligibleNewWebSold = round2(eligibleNewWebSold + orderVal);
      eligibleNewWebOrders.push({
        orderCode: ord.orderCode || '',
        value: orderVal,
        unit: unitInfo.unitDisplay
      });
    }
  }

  const deltaSummary = cfId
    ? summarizeOpeningDeltasForContract(deltas, cfId, unitInfo.unitCode)
    : { totalDelta: 0, monthlyDeltas: emptyMonthlyMap(0), quarterlyDeltas: emptyQuarterlyMap(0), deltaCount: 0, deltas: [] };

  const webSold2027 = openingVerified
    ? round2(verifiedOpeningValue + eligibleNewWebSold + deltaSummary.totalDelta)
    : null;

  const monthlyWeb2027 = emptyMonthlyMap(null);
  const quarterlyWeb2027 = emptyQuarterlyMap(null);
  if (openingVerified) {
    const monthlyOpSource = openingRecord.verifiedMonthlyOpening || openingRecord.monthlyOpening || null;
    for (let m = 1; m <= 12; m += 1) {
      const mk = `T${m}`;
      const opM = monthlyOpSource?.[mk];
      const hasOpM = opM !== null && opM !== undefined && Number.isFinite(Number(opM));
      const baseOp = hasOpM ? Number(opM) : 0;
      monthlyWeb2027[mk] = round2(baseOp + newWebMonthly[mk] + deltaSummary.monthlyDeltas[mk]);
    }
    for (let q = 1; q <= 4; q += 1) {
      const startM = (q - 1) * 3 + 1;
      quarterlyWeb2027[`Q${q}`] = round2(
        monthlyWeb2027[`T${startM}`] + monthlyWeb2027[`T${startM + 1}`] + monthlyWeb2027[`T${startM + 2}`]
      );
    }
  }

  const targetDisplay = isTopAcc || targetAmount === null || targetAmount === undefined
    ? null
    : (unitInfo.unitCode === 'REVENUE_TRD' ? normalizeRevenueToMillion(targetAmount, unitInfo) : round2(Number(targetAmount)));

  const remainingWeb = (isTopAcc || targetDisplay === null || webSold2027 === null)
    ? null
    : round2(targetDisplay - webSold2027);
  const webOverTarget = remainingWeb !== null && remainingWeb < 0;
  const percentAchievedWeb = (!isTopAcc && targetDisplay && targetDisplay > 0 && webSold2027 !== null)
    ? Math.round((webSold2027 / targetDisplay) * 1000) / 10
    : null;

  return {
    contractFundId: cfId,
    unit: unitInfo.unit,
    unitDisplay: unitInfo.unitDisplay,
    unitCode: unitInfo.unitCode,
    openingStatus,
    openingVerified,
    verifiedOpeningValue,
    eligibleNewWebSold,
    verifiedLegacyDeltaTotal: deltaSummary.totalDelta,
    deltaCount: deltaSummary.deltaCount,
    webSold2027,
    targetDisplay,
    remainingWeb,
    webOverTarget,
    overTargetWarning: webOverTarget ? 'Vượt chỉ tiêu' : '',
    percentAchievedWeb,
    monthlyWeb2027,
    quarterlyWeb2027,
    newWebMonthly,
    newWebQuarterly,
    deltaMonthly: deltaSummary.monthlyDeltas,
    deltaQuarterly: deltaSummary.quarterlyDeltas,
    eligibleNewWebOrders,
    preCutoffOpeningOrders,
    legacyLinkedOrders,
    excludedOrders
  };
}

function findHeaderRowIndex(rows = [], matcherFn) {
  const limit = Math.min(rows.length, 12);
  for (let i = 0; i < limit; i += 1) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    const joined = r.map((c) => foldAscii(c)).join(' | ');
    if (joined && matcherFn(joined, r)) return i;
  }
  return 0;
}

function findColIdx(headersFolded, patterns = [], fallback = -1) {
  for (const pat of patterns) {
    const idx = headersFolded.findIndex((h) => (typeof pat === 'string' ? h.includes(pat) : pat.test(h)));
    if (idx >= 0) return idx;
  }
  return fallback;
}

/**
 * Wide 3-tab parser for THEO DÕI COMMIT 2027 (`A1:P250`, strictly READ_ONLY):
 *   - Tab 1: `Tổng hợp` (gid=202701) — dynamically locates header row & trailing `contractFundId` column;
 *     validates `MISSING_CONTRACT_ID` / `DUPLICATE_CONTRACT_ID` / `CONTRACT_ID_CONFLICTS_SUPPLIER_CODE`;
 *     supports 1 NCC holding multiple contracts/funds/vouchers distinguished by `contractFundId`.
 *   - Tab 2: `Theo tháng` (gid=202702) — T1..T12 by stay date, preserving unit & `contractFundId`.
 *   - Tab 3: `Mốc HĐ` (gid=202706) — milestone targets (Nights & Revenue schemas) + rule rows.
 */
export function parseCommit2027V3ValueRanges(valueRanges = [], {
  sheetId = COMMIT_2027_SHEET_ID,
  nowIso = new Date().toISOString()
} = {}) {
  const sumVals = Array.isArray(valueRanges[0]?.values) ? valueRanges[0].values : [];
  const monVals = Array.isArray(valueRanges[1]?.values) ? valueRanges[1].values : [];
  const milVals = Array.isArray(valueRanges[2]?.values) ? valueRanges[2].values : [];
  const openingRangeObj = valueRanges.find(
    (vr) => String(vr?.range || '').includes(COMMIT_2027_OPENING_TAB_NAME)
  ) || valueRanges[3] || null;
  const openingVals = Array.isArray(openingRangeObj?.values) ? openingRangeObj.values : null;

  // ----- Tab 1: Tổng hợp (gid=202701) -----
  const sumHeaderIdx = findHeaderRowIndex(
    sumVals,
    (joined) => joined.includes('ma sp') || (joined.includes('khach san') && (joined.includes('commit') || joined.includes('da ban'))) || joined.includes('id hop dong') || joined.includes('ma ncc web')
  );
  const sumHeaderRaw = Array.isArray(sumVals[sumHeaderIdx]) ? sumVals[sumHeaderIdx] : [];
  const sumHeaders = sumHeaderRaw.map((h) => foldAscii(h));

  const colProduct = findColIdx(sumHeaders, ['ma sp', 'product code', 'ma cu', 'khoa dong'], 0);
  const colHotel = findColIdx(sumHeaders, ['khach san', 'ten ks', 'nha cung cap', 'ten ncc', 'ncc'], 1);
  // Prioritize C4 = MÃ NCC WEB as official supplier code; Col A is hidden internal row key
  const colSheetCode = findColIdx(sumHeaders, ['ma ncc web', 'ma ncc', 'ma web', 'code ncc', 'tourkit'], 2);
  const colCommit = findColIdx(sumHeaders, ['commit', 'chi tieu', 'mua', 'muc tieu'], 3);
  const colSold = findColIdx(sumHeaders, ['da ban', 'thuc hien', 'sold'], 4);
  const colRem = findColIdx(sumHeaders, ['con lai', 'remaining'], 5);
  const colStatus = findColIdx(sumHeaders, ['tinh trang', 'trang thai', 'status'], 7);
  const colSource = findColIdx(sumHeaders, ['nguon', 'source', 'nhom'], 8);
  const colNote = findColIdx(sumHeaders, ['ghi chu', 'note'], 9);
  const colUnit = findColIdx(sumHeaders, ['don vi', 'd.vi', 'dvt', 'unit'], 10);
  const colValidFrom = findColIdx(sumHeaders, ['tu ngay', 'hieu luc tu', 'valid from'], -1);
  const colValidTo = findColIdx(sumHeaders, ['den ngay', 'hieu luc den', 'valid to'], -1);
  let colContractId = findColIdx(
    sumHeaders,
    ['id hop dong', 'id quy', 'contractfundid', 'contract_fund_id', 'ma hop dong', 'ma quy', 'id hd', 'ma hd', 'fund id', 'contract id'],
    -1
  );
  // If header has extra rightmost column beyond K (col >= 11) not matched by validFrom/validTo, inspect col 11..15
  if (colContractId < 0 && sumHeaderRaw.length > 11) {
    for (let idx = sumHeaderRaw.length - 1; idx >= 11; idx -= 1) {
      if (idx === colValidFrom || idx === colValidTo || idx === colUnit) continue;
      if (sumHeaders[idx]) {
        colContractId = idx;
        break;
      }
    }
  }

  const summaryRows = [];
  const seenContractIdCount = new Map();
  const seenFallbackKeyCount = new Map();
  const duplicateContractIds = new Set();
  const missingContractIdRows = [];
  const conflictContractIdRows = [];

  // First pass: collect raw rows & detect duplicate contractFundIds
  const parsedRawSummary = [];
  for (let i = sumHeaderIdx + 1; i < sumVals.length; i += 1) {
    const r = Array.isArray(sumVals[i]) ? sumVals[i] : [];
    const productCode = sanitizeOpsText(r[colProduct] || '', 64).toUpperCase();
    const hotelName = sanitizeOpsText(r[colHotel] || '', 160);
    const rawColC = sanitizeOpsText(r[colSheetCode] || '', 64).toUpperCase();
    // Ignore placeholders like "CHỜ MÃ WEB" (e.g. Hoiana Residences C27) and legacy Tourkit TTKS* codes from _NCC_MIGRATION_AUDIT
    const sheetCodeRaw = (isPlaceholderSupplierCode(rawColC) || rawColC.startsWith('TTKS')) ? '' : rawColC;

    if (!productCode && !hotelName) continue;
    const foldedProd = foldAscii(productCode);
    const foldedHotel = foldAscii(hotelName);
    if (foldedProd === 'ma sp' || foldedProd === 'stt' || foldedHotel === 'tong cong' || foldedHotel === 'tong') continue;

    // Extract rightmost contractFundId cell (either explicit header col or rightmost non-empty col >= 11)
    let rawContractId = colContractId >= 0 ? sanitizeOpsText(r[colContractId] || '', 96) : '';
    if (!rawContractId && colContractId < 0 && r.length > 11) {
      for (let c = Math.min(r.length - 1, 15); c >= 11; c -= 1) {
        if (c === colValidFrom || c === colValidTo || c === colUnit) continue;
        const candidateCell = sanitizeOpsText(r[c] || '', 96);
        if (candidateCell) {
          rawContractId = candidateCell;
          break;
        }
      }
    }

    const idCheck = validateCommit2027ContractFundId(rawContractId, { supplierCode: sheetCodeRaw });
    if (idCheck.ok && idCheck.contractFundId) {
      const prevCnt = seenContractIdCount.get(idCheck.contractFundId) || 0;
      seenContractIdCount.set(idCheck.contractFundId, prevCnt + 1);
      if (prevCnt >= 1) duplicateContractIds.add(idCheck.contractFundId);
    }

    parsedRawSummary.push({
      rowNumber: i + 1,
      r,
      productCode: productCode || idCheck.contractFundId || `ROW_${i + 1}`,
      hotelName: hotelName || productCode,
      sheetCodeRaw,
      rawContractId,
      idCheck
    });
  }

  for (const item of parsedRawSummary) {
    const { r, rowNumber, productCode, hotelName, sheetCodeRaw, rawContractId, idCheck } = item;
    const rawCommit = parseSheetIntOrNull(r[colCommit]);
    const soldAmount = parseSheetIntOrNull(r[colSold]);
    const remainingAmount = parseSheetIntOrNull(r[colRem]);
    const contractStatus = sanitizeOpsText(r[colStatus] || '', 80);
    const sourceLabel = sanitizeOpsText(r[colSource] || '', 80);
    const note = sanitizeOpsText(r[colNote] || '', 300);
    const unitInfo = normalizeCommit2027UnitStrict(r[colUnit] || '');
    const category = normalizeCommit2027Category('', rawCommit, `${note} ${sourceLabel} ${unitInfo.rawUnit}`, contractStatus);
    const isTopAcc = category === 'top_acc';

    let contractFundId = idCheck.ok ? idCheck.contractFundId : '';
    let contractIdStatus = idCheck.code;
    let contractIdWarning = idCheck.warning;
    if (contractFundId && duplicateContractIds.has(contractFundId)) {
      contractIdStatus = 'DUPLICATE_CONTRACT_ID';
      contractIdWarning = `Trùng ID hợp đồng/quỹ (${contractFundId}) trên Sheet Commit 2027.`;
    } else if (contractIdStatus === 'MISSING_CONTRACT_ID') {
      missingContractIdRows.push({ rowNumber, productCode, hotelName });
    } else if (contractIdStatus === 'CONTRACT_ID_CONFLICTS_SUPPLIER_CODE') {
      conflictContractIdRows.push({ rowNumber, productCode, hotelName, rawContractId });
    }

    // Build unique recordKey: distinct contractFundIds for the SAME NCC never collide or overwrite!
    let recordKey = '';
    if (contractFundId && !duplicateContractIds.has(contractFundId)) {
      recordKey = contractFundId;
    } else {
      const baseFallback = contractFundId ? `${contractFundId}#R${rowNumber}` : productCode;
      const fCnt = (seenFallbackKeyCount.get(baseFallback) || 0) + 1;
      seenFallbackKeyCount.set(baseFallback, fCnt);
      // Preserve legacy dedup only if exact duplicate productCode with NO contractFundId and same hotelName? No: allow multiple rows if different hotel/unit/category
      recordKey = fCnt === 1 ? baseFallback : `${baseFallback}#${fCnt}`;
    }

    const legacyCodes = [];
    if (productCode && !isOfficialWebSupplierCode(productCode) && !legacyCodes.includes(productCode)) {
      legacyCodes.push(productCode);
    }
    if (sheetCodeRaw && !isOfficialWebSupplierCode(sheetCodeRaw) && !legacyCodes.includes(sheetCodeRaw)) {
      legacyCodes.push(sheetCodeRaw);
    }

    summaryRows.push({
      rowNumber,
      recordKey,
      internalRowKey: productCode,
      contractFundId,
      rawContractFundId: rawContractId,
      contractIdStatus,
      contractIdWarning,
      productCode,
      hotelName,
      supplierName: hotelName,
      webSupplierCode: isOfficialWebSupplierCode(sheetCodeRaw) ? sheetCodeRaw : '',
      sheetSupplierCode: sheetCodeRaw,
      tourkitCode: isOfficialWebSupplierCode(sheetCodeRaw) ? '' : sheetCodeRaw,
      legacyCodes,
      category,
      unit: unitInfo.unit,
      unitDisplay: unitInfo.unitDisplay,
      commitAmount: isTopAcc ? null : rawCommit,
      soldAmount,
      remainingAmount: isTopAcc ? null : remainingAmount,
      contractStatus,
      sourceLabel,
      note,
      validFrom: colValidFrom >= 0 ? sanitizeOpsText(r[colValidFrom] || '', 32) : '',
      validTo: colValidTo >= 0 ? sanitizeOpsText(r[colValidTo] || '', 32) : ''
    });
  }

  // ----- Tab 2: Theo tháng (gid=202702) -----
  const monHeaderIdx = findHeaderRowIndex(
    monVals,
    (joined) => joined.includes('ma sp') || (joined.includes('t1') && joined.includes('t2')) || joined.includes('thang 1')
  );
  const monHeaderRaw = Array.isArray(monVals[monHeaderIdx]) ? monVals[monHeaderIdx] : [];
  const monHeaders = monHeaderRaw.map((h) => foldAscii(h));
  const monColProd = findColIdx(monHeaders, ['ma sp', 'product code'], 0);
  const monColHotel = findColIdx(monHeaders, ['khach san', 'ten ks', 'nha cung cap', 'ncc'], 1);
  const monColTotal = findColIdx(monHeaders, ['tong', 'ca nam', 'sold'], 2);
  const monColT1 = findColIdx(monHeaders, [/^t0?1\b/, /thang\s*0?1\b/], 3);
  const monColUnit = findColIdx(monHeaders, ['don vi', 'd.vi', 'dvt', 'unit'], 15);
  const monColContractId = findColIdx(
    monHeaders,
    ['id hop dong', 'id quy', 'contractfundid', 'ma hop dong', 'ma quy', 'id hd'],
    -1
  );

  const monthlyRows = [];
  for (let i = monHeaderIdx + 1; i < monVals.length; i += 1) {
    const r = Array.isArray(monVals[i]) ? monVals[i] : [];
    const productCode = sanitizeOpsText(r[monColProd] || '', 64).toUpperCase();
    const hotelName = sanitizeOpsText(r[monColHotel] || '', 160);
    if (!productCode && !hotelName) continue;
    const fp = foldAscii(productCode);
    if (fp === 'ma sp' || fp === 'stt' || foldAscii(hotelName) === 'tong cong') continue;
    const monthsByStayDate = {};
    for (let m = 1; m <= 12; m += 1) {
      monthsByStayDate[`T${m}`] = parseSheetIntOrNull(r[monColT1 + (m - 1)]);
    }
    const mUnitInfo = normalizeCommit2027UnitStrict(r[monColUnit] || '');
    const contractFundId = monColContractId >= 0
      ? normalizeCommit2027ContractFundId(r[monColContractId] || '')
      : '';
    monthlyRows.push({
      contractFundId,
      productCode: productCode || contractFundId,
      hotelName: hotelName || productCode,
      soldYear: parseSheetIntOrNull(r[monColTotal]),
      unit: mUnitInfo.unit,
      unitDisplay: mUnitInfo.unitDisplay,
      monthsByStayDate
    });
  }

  // ----- Tab 3: Mốc HĐ (gid=202706) -----
  const milHeaderIdx = findHeaderRowIndex(
    milVals,
    (joined, r) => (
      r.length >= 2
      && (joined.includes('ky') || joined.includes('moc'))
      && (joined.includes('muc tieu') || joined.includes('da ban') || joined.includes('khach san') || joined.includes('ncc'))
    )
  );
  const milHeaderRaw = Array.isArray(milVals[milHeaderIdx]) ? milVals[milHeaderIdx] : [];
  const milHeaders = milHeaderRaw.map((h) => foldAscii(h));
  const milColContractId = findColIdx(
    milHeaders,
    ['id hop dong', 'id quy', 'contractfundid', 'ma hop dong', 'id hd'],
    -1
  );

  const milestones = [];
  for (let i = milHeaderIdx + 1; i < milVals.length; i += 1) {
    const k = Array.isArray(milVals[i]) ? milVals[i] : [];
    const hotelName = sanitizeOpsText(k[0] || '', 160);
    if (!hotelName) continue;
    const fHotel = foldAscii(hotelName);
    const fPeriod = foldAscii(k[1] || '');
    if (fHotel === 'khach san' || fHotel === 'nha cung cap' || fHotel === 'khach san / ncc' || (fHotel.includes('khach san') && fPeriod.includes('ky'))) continue;
    const contractFundId = milColContractId >= 0
      ? normalizeCommit2027ContractFundId(k[milColContractId] || '')
      : '';
    milestones.push({
      contractFundId,
      hotelName,
      period: sanitizeOpsText(k[1] || '', 80),
      baseTargetMillion: parseSheetDecimalOrNull(k[2]),
      carryShortfallMillion: parseSheetDecimalOrNull(k[3]),
      effectiveTargetMillion: parseSheetDecimalOrNull(k[4]),
      soldMillion: parseSheetDecimalOrNull(k[5]),
      projectedGapMillion: parseSheetDecimalOrNull(k[6]),
      hotelReconciledVnd: parseSheetIntOrNull(k[7]),
      postReconcileGapMillion: parseSheetDecimalOrNull(k[8])
    });
  }

  const contractIdAudit = {
    hasContractIdColumn: colContractId >= 0,
    totalRows: summaryRows.length,
    validCount: summaryRows.filter((x) => x.contractIdStatus === 'OK').length,
    missingCount: missingContractIdRows.length,
    duplicateCount: duplicateContractIds.size,
    conflictCount: conflictContractIdRows.length,
    missingRows: missingContractIdRows,
    duplicateContractIds: Array.from(duplicateContractIds),
    conflictRows: conflictContractIdRows
  };

  const opening2027 = openingVals
    ? parseCommit2027OpeningTabValues(openingVals, { nowIso })
    : null;

  const tabsRead = {
    summary: { ...COMMIT_2027_TAB_META.summary, rowCount: summaryRows.length },
    monthly: { ...COMMIT_2027_TAB_META.monthly, rowCount: monthlyRows.length },
    milestones: { ...COMMIT_2027_TAB_META.milestones, rowCount: milestones.length },
    ...(opening2027 ? {
      opening: {
        ...COMMIT_2027_TAB_META.opening,
        rowCount: opening2027.totalRows,
        verifiedCount: opening2027.verifiedCount,
        pendingCount: opening2027.pendingCount,
        status: opening2027.status
      }
    } : {})
  };

  return {
    snapshotId: 'commit_2027_snapshot',
    schemaVersion: 'commit_2027_v3',
    sourceSheetId: sheetId,
    source: 'sheets_v4_read_through',
    accessLevel: 'READ_ONLY',
    syncedAt: nowIso,
    lastSyncedAt: nowIso,
    lastSyncErrorAt: '',
    lastSyncErrorCode: '',
    summaryRows,
    monthlyRows,
    milestones,
    opening2027,
    summaryCount: summaryRows.length,
    monthlyCount: monthlyRows.length,
    milestoneCount: milestones.length,
    contractIdAudit,
    tabsRead,
    updatedAt: nowIso
  };
}

/**
 * [10.2] Per-file least-privilege Service Account audit for THEO DÕI COMMIT 2027, Cấn trừ NCC 2027 & Quỹ Ôm.
 */
export function buildCommit2027FilePermissionAudit({
  env = {},
  dataEnv = 'pilot',
  sheetDegraded = false,
  sheetErrorCode = '',
  sheetErrorMessage = ''
} = {}) {
  const saEmail = sanitizeOpsText(
    env?.FB_SA_CLIENT_EMAIL || env?.GOOGLE_SERVICE_ACCOUNT_EMAIL || env?.FIREBASE_CLIENT_EMAIL || env?.SA_CLIENT_EMAIL || '',
    160
  );
  const commitSheetId = String(env?.OPS_COMMIT_2027_SHEET_ID || COMMIT_2027_SHEET_ID).trim() || COMMIT_2027_SHEET_ID;
  const creditSheetId = String(env?.SUPPLIER_CREDIT_2027_SHEET_ID || SUPPLIER_CREDIT_2027_SHEET_ID).trim() || SUPPLIER_CREDIT_2027_SHEET_ID;
  const quyOmPilotSheetId = String(env?.OPS_QUY_OM_PILOT_SHEET_ID || '').trim();
  const isCommitPermErr = sheetErrorCode === 'SHEETS_HTTP_403' || sheetErrorCode === 'SHEETS_HTTP_404' || sheetErrorCode === 'SHEET_PERMISSION_REQUIRED';

  const files = [
    {
      ...COMMIT_2027_FILE_PERMISSIONS_SPEC[0],
      sheetId: commitSheetId,
      serviceAccountEmail: saEmail,
      status: isCommitPermErr ? 'permission_required' : (sheetDegraded ? 'degraded_zero_wipe' : 'ok'),
      errorCode: sheetDegraded ? sheetErrorCode : '',
      errorMessage: sheetDegraded ? sheetErrorMessage : ''
    },
    {
      ...COMMIT_2027_FILE_PERMISSIONS_SPEC[1],
      sheetId: creditSheetId,
      serviceAccountEmail: saEmail,
      status: 'configured_least_privilege'
    },
    {
      ...COMMIT_2027_FILE_PERMISSIONS_SPEC[2],
      sheetId: quyOmPilotSheetId,
      serviceAccountEmail: saEmail,
      pilotIsolated: true,
      overwriteOriginalBlocked: true,
      liveWriteBlocked: true,
      activeEnv: dataEnv === 'live' ? 'live' : 'pilot',
      status: 'pilot_isolated'
    }
  ];

  return {
    leastPrivilegeEnforced: true,
    serviceAccountEmail: saEmail,
    quyOmPilotIsolated: true,
    overwriteOriginalBlocked: true,
    files
  };
}

function sumSheetMonthsToQuarters(monthsObj = null) {
  if (!monthsObj || typeof monthsObj !== 'object') {
    return emptyQuarterlyMap(null);
  }
  const out = {};
  for (let q = 1; q <= 4; q += 1) {
    const startM = (q - 1) * 3 + 1;
    let hasAny = false;
    let total = 0;
    for (let m = startM; m < startM + 3; m += 1) {
      const val = monthsObj[`T${m}`];
      if (val !== null && val !== undefined && val !== '' && Number.isFinite(Number(val))) {
        hasAny = true;
        total += Number(val);
      }
    }
    out[`Q${q}`] = hasAny ? round2(total) : null;
  }
  return out;
}

function normalizeRevenueToMillion(val, unitInfo) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return null;
  const n = Number(val);
  if (unitInfo.unitCode !== 'REVENUE_TRD') return n;
  if (Math.abs(n) >= 1_000_000) return round2(n / 1_000_000);
  return round2(n);
}

/**
 * Resolve supplier strictly by:
 *   1) Approved mapping by `contractFundId`
 *   2) Explicit 1-time mapping by `productCode` (legacy backward compatibility)
 *   3) Exact canonical supplierCode (Web official code) or exact Tourkit code on supplier record
 * NEVER fuzzy-matches by hotel name!
 */
function resolveCanonicalSupplierStrict(
  row,
  mappingsByProductCode,
  mappingsByContractFundId,
  suppliersByCode,
  suppliersByFacilityId,
  suppliersByTourkitCode,
  aliasToCanonical,
  suppliersByCanonKey
) {
  const cfId = normalizeCommit2027ContractFundId(row?.contractFundId || '');
  if (cfId && mappingsByContractFundId?.[cfId]) {
    const cfMap = mappingsByContractFundId[cfId];
    const rawCode = cleanOpsDocId(cfMap.supplierCode || '', 40).toUpperCase();
    const canon = aliasToCanonical.get(rawCode) || rawCode;
    const facId = cleanOpsDocId(cfMap.facilityId || '', 96);
    if (canon && suppliersByCode[canon]) return { supplier: suppliersByCode[canon], matchSource: 'approved_contract_mapping' };
    if (canon && suppliersByCanonKey.has(canonicalSupplierCodeKey(canon))) {
      return { supplier: suppliersByCanonKey.get(canonicalSupplierCodeKey(canon)), matchSource: 'approved_contract_mapping' };
    }
    if (facId && suppliersByFacilityId[facId]) return { supplier: suppliersByFacilityId[facId], matchSource: 'approved_contract_mapping' };
  }

  const productCode = String(row?.productCode || '').trim().toUpperCase();
  const explicitMap = productCode ? (mappingsByProductCode?.[productCode] || null) : null;
  if (explicitMap) {
    const rawCode = cleanOpsDocId(explicitMap.supplierCode || '', 40).toUpperCase();
    const canon = aliasToCanonical.get(rawCode) || rawCode;
    const facId = cleanOpsDocId(explicitMap.facilityId || '', 96);
    if (canon && suppliersByCode[canon]) return { supplier: suppliersByCode[canon], matchSource: 'explicit_mapping' };
    if (canon && suppliersByCanonKey.has(canonicalSupplierCodeKey(canon))) {
      return { supplier: suppliersByCanonKey.get(canonicalSupplierCodeKey(canon)), matchSource: 'explicit_mapping' };
    }
    if (facId && suppliersByFacilityId[facId]) return { supplier: suppliersByFacilityId[facId], matchSource: 'explicit_mapping' };
  }

  // Exact canonical supplierCode (C4 = MÃ NCC WEB prioritized) / Tourkit code lookup ONLY (NEVER fuzzy name match!)
  const codeCandidates = [
    cleanOpsDocId(row?.webSupplierCode || '', 40).toUpperCase(),
    cleanOpsDocId(row?.supplierCode || '', 40).toUpperCase(),
    cleanOpsDocId(row?.sheetSupplierCode || '', 40).toUpperCase(),
    cleanOpsDocId(row?.tourkitCode || '', 40).toUpperCase()
  ].filter((c) => Boolean(c) && !isPlaceholderSupplierCode(c));

  for (const cand of codeCandidates) {
    const resolved = aliasToCanonical.get(cand) || cand;
    if ((isCanonicalCodeToken(resolved) || isOfficialWebSupplierCode(resolved)) && suppliersByCode[resolved]) {
      return { supplier: suppliersByCode[resolved], matchSource: 'canonical_supplier_code' };
    }
    const cKey = canonicalSupplierCodeKey(resolved);
    if (cKey && suppliersByCanonKey.has(cKey)) {
      return { supplier: suppliersByCanonKey.get(cKey), matchSource: 'canonical_supplier_code' };
    }
    if (suppliersByTourkitCode.has(cand)) {
      return { supplier: suppliersByTourkitCode.get(cand), matchSource: 'tourkit_code' };
    }
  }

  return { supplier: null, matchSource: 'unmapped' };
}

/**
 * 24-NCC Preview Builder for Founder / Product approval BEFORE applying any migration/mapping!
 * Outputs 1 row per profile with:
 *   - supplierName, webCanonicalCode, sheetCode, status (`matched` | `mismatch` | `missing_code`),
 *     contractFundId, contractIdStatus, mismatchDetail, blockedNearMatchWarning.
 * Explicitly highlights mismatches (e.g. KOI KS414/KS275, Marriott Non Nước KS394/KS289)
 * and missing codes (6 empty cells), while strictly blocking near-duplicate hotel name merges.
 */
export function buildCommit2027MappingPreview({
  summaryRows = [],
  suppliersByCode = {},
  suppliersByFacilityId = {},
  aliasToCanonical = new Map(),
  mappingsByProductCode = {},
  mappingsByContractFundId = {}
} = {}) {
  const activeSuppliers = Object.values(suppliersByCode || {}).filter(
    (s) => s && typeof s === 'object' && s.isAliasRedirect !== true && s.active !== false
  );

  const byExactName = new Map();
  const byCanonKey = new Map();
  const extAlias = new Map(aliasToCanonical instanceof Map ? aliasToCanonical.entries() : []);

  for (const sup of activeSuppliers) {
    const code = cleanOpsDocId(sup.supplierCode || '', 40).toUpperCase();
    if (!code) continue;
    const normN = normalizeExactPropertyName(sup.name || sup.supplierName || '');
    if (normN) {
      if (!byExactName.has(normN)) byExactName.set(normN, []);
      byExactName.get(normN).push(sup);
    }
    const cKey = canonicalSupplierCodeKey(code);
    if (cKey && !byCanonKey.has(cKey)) byCanonKey.set(cKey, sup);
    const shortC = cleanOpsDocId(sup.shortSupplierCode || '', 40).toUpperCase();
    if (shortC) {
      extAlias.set(shortC, code);
      const sKey = canonicalSupplierCodeKey(shortC);
      if (sKey && !byCanonKey.has(sKey)) byCanonKey.set(sKey, sup);
    }
  }

  // Detect duplicate contractFundIds across incoming summaryRows
  const cfCounts = new Map();
  for (const row of (Array.isArray(summaryRows) ? summaryRows : [])) {
    const cf = normalizeCommit2027ContractFundId(row?.contractFundId || '');
    if (cf) cfCounts.set(cf, (cfCounts.get(cf) || 0) + 1);
  }

  const rows = [];
  for (let idx = 0; idx < (Array.isArray(summaryRows) ? summaryRows.length : 0); idx += 1) {
    const row = summaryRows[idx];
    if (!row || typeof row !== 'object') continue;

    const sheetHotelName = sanitizeOpsText(row.hotelName || row.sourceHotelName || row.supplierName || row.productCode || '', 160);
    const productCode = sanitizeOpsText(row.productCode || '', 64).toUpperCase();
    const sheetCodeRaw = sanitizeOpsText(row.sheetSupplierCode ?? row.tourkitCode ?? row.supplierCode ?? '', 64).toUpperCase();
    const sheetCanonKey = canonicalSupplierCodeKey(sheetCodeRaw);
    const rawCf = row.rawContractFundId ?? row.contractFundId ?? '';
    const idCheck = validateCommit2027ContractFundId(rawCf, { supplierCode: sheetCodeRaw });
    let contractFundId = idCheck.ok ? idCheck.contractFundId : '';
    let contractIdStatus = row.contractIdStatus || idCheck.code;
    let contractIdWarning = row.contractIdWarning || idCheck.warning;
    if (contractFundId && (cfCounts.get(contractFundId) || 0) > 1) {
      contractIdStatus = 'DUPLICATE_CONTRACT_ID';
      contractIdWarning = `Trùng ID hợp đồng/quỹ (${contractFundId}).`;
    }

    // Check explicit approved mapping first
    const approvedMap = (contractFundId && mappingsByContractFundId?.[contractFundId])
      || (productCode && mappingsByProductCode?.[productCode])
      || null;
    let approvedSup = null;
    if (approvedMap) {
      const aCode = cleanOpsDocId(approvedMap.supplierCode || '', 40).toUpperCase();
      const aCanon = extAlias.get(aCode) || aCode;
      approvedSup = suppliersByCode[aCanon]
        || byCanonKey.get(canonicalSupplierCodeKey(aCanon))
        || (approvedMap.facilityId ? suppliersByFacilityId[cleanOpsDocId(approvedMap.facilityId, 96)] : null)
        || null;
    }

    // Exact normalized name match ONLY (NEVER fuzzy match!)
    const normRowName = normalizeExactPropertyName(sheetHotelName);
    const exactNameMatches = normRowName ? (byExactName.get(normRowName) || []) : [];
    const exactNameSup = exactNameMatches.length === 1 ? exactNameMatches[0] : null;

    // Supplier pointed to by sheetCode (if sheetCode exists in Web catalog)
    const sheetCodeResolved = sheetCodeRaw ? (extAlias.get(sheetCodeRaw) || sheetCodeRaw) : '';
    const sheetCodeSup = (sheetCodeResolved && suppliersByCode[sheetCodeResolved])
      || (sheetCanonKey ? byCanonKey.get(sheetCanonKey) : null)
      || null;

    // Detect near-duplicate properties that were intentionally NOT merged
    let blockedNearMatchWarning = '';
    if (!exactNameSup && normRowName) {
      const nearMatches = activeSuppliers
        .filter((s) => detectNearDuplicateNamePair(sheetHotelName, s.name || s.supplierName || ''))
        .slice(0, 2);
      if (nearMatches.length > 0) {
        blockedNearMatchWarning = `Chặn gộp nhầm tên gần giống với: ${nearMatches.map((s) => `${s.name} (${s.shortSupplierCode || s.supplierCode})`).join(', ')}`;
      }
    }

    // Determine canonical Web supplier & status (`matched` | `mismatch` | `missing_code`)
    let webSup = approvedSup || exactNameSup || null;
    let status = 'missing_code';
    let mismatchDetail = '';

    if (!sheetCodeRaw) {
      status = 'missing_code';
      mismatchDetail = webSup
        ? `Ô Mã NCC trên Sheet đang trống; gợi ý khớp tên chính xác với ${webSup.shortSupplierCode || webSup.supplierCode} (${webSup.name}).`
        : 'Ô Mã NCC trên Sheet đang trống — cần Founder/Phòng SP chọn Mã NCC Web chính thức.';
    } else if (webSup) {
      const webKey = canonicalSupplierCodeKey(webSup.supplierCode);
      if (sheetCanonKey && webKey && sheetCanonKey === webKey) {
        status = 'matched';
        mismatchDetail = '';
      } else {
        status = 'mismatch';
        const webLabel = webSup.shortSupplierCode || webSup.supplierCode;
        mismatchDetail = `Lệch mã: Web chuẩn ${webLabel} (${webSup.supplierCode}) ≠ Sheet ${sheetCodeRaw}.`;
      }
    } else if (sheetCodeSup) {
      // Sheet code points to a real Web supplier, verify it is NOT a different hotel name!
      const supName = sheetCodeSup.name || sheetCodeSup.supplierName || '';
      if (!areDistinctHotelProperties(sheetHotelName, supName)) {
        webSup = sheetCodeSup;
        status = 'matched';
      } else {
        // Sheet code points to a DIFFERENT property -> mismatch!
        webSup = null;
        status = 'mismatch';
        mismatchDetail = `Mã Sheet ${sheetCodeRaw} đang trỏ sang NCC khác trên Web (${supName}) — cần đối chiếu lại.`;
      }
    } else {
      status = 'mismatch';
      mismatchDetail = `Mã Sheet ${sheetCodeRaw} không khớp với Mã NCC chuẩn nào trên Web.`;
    }

    const webCanonicalCode = webSup ? webSup.supplierCode : '';
    const webShortCode = webSup ? (webSup.shortSupplierCode || webSup.supplierCode) : '';
    const legacyCodes = Array.isArray(row.legacyCodes) ? row.legacyCodes.slice() : [];
    if (productCode && !isOfficialWebSupplierCode(productCode) && !legacyCodes.includes(productCode)) {
      legacyCodes.push(productCode);
    }

    rows.push({
      rowIndex: idx + 1,
      rowNumber: row.rowNumber || (idx + 1),
      rowKey: row.recordKey || contractFundId || productCode || `ROW_${idx + 1}`,
      supplierName: webSup ? (webSup.name || sheetHotelName) : sheetHotelName,
      sheetHotelName,
      webSupplierName: webSup ? (webSup.name || '') : '',
      webCanonicalCode,
      webShortCode,
      sheetCode: sheetCodeRaw,
      legacyProductCode: productCode,
      legacyCodes,
      contractFundId,
      contractIdStatus,
      contractIdWarning,
      category: row.category || 'commit',
      unitDisplay: row.unitDisplay || normalizeCommit2027UnitStrict(row.unit || '').unitDisplay,
      status,
      mismatchDetail,
      blockedNearMatchWarning,
      alreadyApproved: Boolean(approvedSup),
      approvalRequired: status !== 'matched' || contractIdStatus !== 'OK'
    });
  }

  const mismatches = rows.filter((r) => r.status === 'mismatch');
  const missingCodes = rows.filter((r) => r.status === 'missing_code');
  const matched = rows.filter((r) => r.status === 'matched');
  const contractIdIssues = rows.filter((r) => r.contractIdStatus !== 'OK');

  return {
    totalProfiles: rows.length,
    matchedCount: matched.length,
    mismatchCount: mismatches.length,
    missingCodeCount: missingCodes.length,
    missingContractIdCount: rows.filter((r) => r.contractIdStatus === 'MISSING_CONTRACT_ID').length,
    duplicateContractIdCount: rows.filter((r) => r.contractIdStatus === 'DUPLICATE_CONTRACT_ID').length,
    conflictContractIdCount: rows.filter((r) => r.contractIdStatus === 'CONTRACT_ID_CONFLICTS_SUPPLIER_CODE').length,
    requiresManualApproval: true,
    readyToApplyAll: mismatches.length === 0 && missingCodes.length === 0 && contractIdIssues.length === 0,
    mismatches,
    missingCodes,
    contractIdIssues,
    rows
  };
}

/**
 * Idempotent 1-way Sheet -> Web contract merge keyed strictly by `contractFundId`.
 * - Running twice with identical Sheet rows creates 0 duplicates.
 * - Supports multiple contracts/funds/vouchers (Commit, VC, Top ACC) for 1 single canonical NCC code.
 * - Preserves Web sold figures untouched (NEVER writes Web numbers back to Sheet).
 */
export function mergeCommit2027ContractsFromSheet(existingContracts = {}, incomingSummaryRows = [], {
  approvedMappingsByContractFundId = {},
  nowIso = new Date().toISOString()
} = {}) {
  const nextContracts = {};
  for (const [k, v] of Object.entries(existingContracts || {})) {
    if (k && v && typeof v === 'object') nextContracts[k] = { ...v };
  }

  let createdCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  const skippedInvalidRows = [];

  for (const row of (Array.isArray(incomingSummaryRows) ? incomingSummaryRows : [])) {
    if (!row || typeof row !== 'object') continue;
    const cfId = normalizeCommit2027ContractFundId(row.contractFundId || '');
    if (!cfId || row.contractIdStatus === 'MISSING_CONTRACT_ID' || row.contractIdStatus === 'DUPLICATE_CONTRACT_ID' || row.contractIdStatus === 'CONTRACT_ID_CONFLICTS_SUPPLIER_CODE') {
      skippedInvalidRows.push({
        rowNumber: row.rowNumber || 0,
        productCode: row.productCode || '',
        hotelName: row.hotelName || '',
        contractFundId: row.rawContractFundId || row.contractFundId || '',
        reason: row.contractIdStatus || 'MISSING_CONTRACT_ID',
        warning: row.contractIdWarning || 'Thiếu hoặc trùng ID hợp đồng/quỹ.'
      });
      continue;
    }

    const prev = nextContracts[cfId] || null;
    const approved = approvedMappingsByContractFundId?.[cfId] || null;
    const canonicalSupplierCode = cleanOpsDocId(
      approved?.supplierCode || prev?.canonicalSupplierCode || '',
      40
    ).toUpperCase();

    const nextRec = {
      contractFundId: cfId,
      canonicalSupplierCode,
      hotelName: sanitizeOpsText(row.hotelName || prev?.hotelName || '', 160),
      category: row.category || 'commit',
      unit: row.unit || 'Đêm',
      unitDisplay: row.unitDisplay || normalizeCommit2027UnitStrict(row.unit || '').unitDisplay,
      commitAmount: row.category === 'top_acc' ? null : (row.commitAmount ?? null),
      sheetSoldAmount: row.soldAmount ?? null,
      sheetRemainingAmount: row.category === 'top_acc' ? null : (row.remainingAmount ?? null),
      contractStatus: sanitizeOpsText(row.contractStatus || '', 80),
      sourceLabel: sanitizeOpsText(row.sourceLabel || '', 80),
      note: sanitizeOpsText(row.note || '', 300),
      validFrom: sanitizeOpsText(row.validFrom || prev?.validFrom || '', 32),
      validTo: sanitizeOpsText(row.validTo || prev?.validTo || '', 32),
      legacyCodes: Array.isArray(row.legacyCodes) ? row.legacyCodes.slice() : (Array.isArray(prev?.legacyCodes) ? prev.legacyCodes.slice() : []),
      sourceMode: 'sheet_readonly_one_way',
      createdAt: prev?.createdAt || nowIso,
      updatedAt: nowIso
    };

    if (!prev) {
      createdCount += 1;
    } else {
      const sameCore = prev.canonicalSupplierCode === nextRec.canonicalSupplierCode
        && prev.hotelName === nextRec.hotelName
        && prev.category === nextRec.category
        && prev.unit === nextRec.unit
        && prev.commitAmount === nextRec.commitAmount
        && prev.sheetSoldAmount === nextRec.sheetSoldAmount
        && prev.sheetRemainingAmount === nextRec.sheetRemainingAmount
        && prev.contractStatus === nextRec.contractStatus
        && prev.validFrom === nextRec.validFrom
        && prev.validTo === nextRec.validTo;
      if (sameCore) unchangedCount += 1;
      else updatedCount += 1;
    }
    nextContracts[cfId] = nextRec;
  }

  return {
    contracts: nextContracts,
    totalContracts: Object.keys(nextContracts).length,
    createdCount,
    updatedCount,
    unchangedCount,
    skippedInvalidRows
  };
}

/**
 * Build complete Commit 2027 V3 board model combining:
 *   - 1 Single Official Web Supplier Code (legacyCodes read-only)
 *   - Independent Web tracking (`webSold`, `remainingWeb = target - soldWeb`) vs Sheet (`sheetSold`, `remainingSheet = target - soldSheet`)
 *   - Negative remaining preserved with over-target warning; missing / Top ACC = `null` (rendered `'—'`)
 *   - Strict 3-unit isolation (Đêm / trđ / VC), ZERO cross-source addition
 *   - 24-NCC Preview summary & contractId audit
 *   - Full backward compatibility with legacy v6.8.7 & v6.9.5 fields
 */
export function buildCommit2027EngineBoard({
  snapshot = null,
  openingStore = null,
  openingSnapshot = null,
  openingDeltas = null,
  autoInitOpening2026 = false,
  cutoffIso = COMMIT_2027_CUTOFF_ISO,
  mappingsByProductCode = {},
  mappingsByContractFundId = {},
  suppliersByCode = {},
  suppliersByFacilityId = {},
  aliasToCanonical = new Map(),
  webIndexAggregation = null,
  legacyConfirmedItems = [],
  deductionBySupplier = new Map(),
  actor = {},
  targetYear = COMMIT_2027_STAY_YEAR,
  dataEnv = 'pilot',
  env = {},
  sheetDegraded = false,
  sheetErrorCode = '',
  sheetErrorMessage = '',
  zeroWipeProtected = false
} = {}) {
  const yearNum = Math.floor(Number(targetYear) || COMMIT_2027_STAY_YEAR);
  const canViewPerformanceAndMilestones = Boolean(
    actor?.isSuperAdmin || actor?.isAdmin || actor?.isManager || actor?.isProduct || actor?.isAccountant || actor?.isFounderViewer
  );

  // Build exact Tourkit / shortCode / legacyCodes lookup maps (NEVER by hotel name!)
  const suppliersByTourkitCode = new Map();
  const suppliersByCanonKey = new Map();
  const extendedAliasMap = new Map(aliasToCanonical instanceof Map ? aliasToCanonical.entries() : []);
  for (const [code, sup] of Object.entries(suppliersByCode || {})) {
    if (!sup || typeof sup !== 'object') continue;
    const cKey = canonicalSupplierCodeKey(code);
    if (cKey && !suppliersByCanonKey.has(cKey)) suppliersByCanonKey.set(cKey, sup);
    const shortC = cleanOpsDocId(sup.shortSupplierCode || '', 40).toUpperCase();
    if (shortC) {
      if (!extendedAliasMap.has(shortC)) extendedAliasMap.set(shortC, code);
      const sKey = canonicalSupplierCodeKey(shortC);
      if (sKey && !suppliersByCanonKey.has(sKey)) suppliersByCanonKey.set(sKey, sup);
    }
    if (Array.isArray(sup.legacyCodes)) {
      for (const lc of sup.legacyCodes) {
        const cleanLc = cleanOpsDocId(lc || '', 40).toUpperCase();
        if (cleanLc && !extendedAliasMap.has(cleanLc)) extendedAliasMap.set(cleanLc, code);
        const lcKey = canonicalSupplierCodeKey(cleanLc);
        if (lcKey && !suppliersByCanonKey.has(lcKey)) suppliersByCanonKey.set(lcKey, sup);
      }
    }
    if (sup.legacySupplierCode) {
      const cleanLeg = cleanOpsDocId(sup.legacySupplierCode, 40).toUpperCase();
      if (cleanLeg && !extendedAliasMap.has(cleanLeg)) extendedAliasMap.set(cleanLeg, code);
      const legKey = canonicalSupplierCodeKey(cleanLeg);
      if (legKey && !suppliersByCanonKey.has(legKey)) suppliersByCanonKey.set(legKey, sup);
    }
    const tk = cleanOpsDocId(sup.tourkitCode || sup.ttksId || '', 64).toUpperCase();
    if (tk) {
      if (!suppliersByTourkitCode.has(tk)) suppliersByTourkitCode.set(tk, sup);
      if (!extendedAliasMap.has(tk)) extendedAliasMap.set(tk, code);
    }
    if (sup.ttksId) {
      const ttks = cleanOpsDocId(sup.ttksId, 64).toUpperCase();
      if (ttks && !extendedAliasMap.has(ttks)) extendedAliasMap.set(ttks, code);
    }
  }

  const resolveBoardSupplierKey = (rawCode) => {
    const clean = cleanOpsDocId(rawCode || '', 40).toUpperCase();
    if (!clean) return '';
    if (suppliersByCode[clean]) return clean;
    if (extendedAliasMap.has(clean)) {
      const mapped = cleanOpsDocId(extendedAliasMap.get(clean) || '', 40).toUpperCase();
      if (mapped) return mapped;
    }
    const cKey = canonicalSupplierCodeKey(clean);
    if (cKey) {
      if (suppliersByCanonKey.has(cKey)) return suppliersByCanonKey.get(cKey).supplierCode;
      if (extendedAliasMap.has(cKey)) {
        const mapped = cleanOpsDocId(extendedAliasMap.get(cKey) || '', 40).toUpperCase();
        if (mapped) return mapped;
      }
    }
    return clean;
  };

  // Merge Web tracking: re-key & merge ops_order_index aggregation through extendedAliasMap + canonicalSupplierCodeKey
  // so NCC-000153 / KS153 / legacyCodes[] always converge on the single canonical supplier bucket!
  const webBySupplier = new Map();
  const ensureWebBucket = (targetSc) => {
    if (!webBySupplier.has(targetSc)) {
      webBySupplier.set(targetSc, {
        supplierCode: targetSc,
        nights2027: 0,
        revenueVnd2027: 0,
        vouchers2027: 0,
        pendingCodeNights2027: 0,
        cancelPendingNights2027: 0,
        noShowNights2027: 0,
        lockNights2027: 0,
        monthlyNights: emptyMonthlyMap(0),
        quarterlyNights: emptyQuarterlyMap(0),
        monthlyRevenueVnd: emptyMonthlyMap(0),
        quarterlyRevenueVnd: emptyQuarterlyMap(0),
        monthlyVouchers: emptyMonthlyMap(0),
        quarterlyVouchers: emptyQuarterlyMap(0),
        orders: [],
        noShowOrders: [],
        lockOrders: []
      });
    }
    return webBySupplier.get(targetSc);
  };

  if (webIndexAggregation?.bySupplierCode instanceof Map) {
    for (const [sc, bucket] of webIndexAggregation.bySupplierCode.entries()) {
      if (!bucket || typeof bucket !== 'object') continue;
      const targetSc = resolveBoardSupplierKey(sc);
      if (!targetSc) continue;
      const dst = ensureWebBucket(targetSc);
      dst.nights2027 = round2(dst.nights2027 + (Number(bucket.nights2027) || 0));
      dst.revenueVnd2027 = Math.round(dst.revenueVnd2027 + (Number(bucket.revenueVnd2027) || 0));
      dst.vouchers2027 = round2(dst.vouchers2027 + (Number(bucket.vouchers2027) || 0));
      dst.pendingCodeNights2027 = round2(dst.pendingCodeNights2027 + (Number(bucket.pendingCodeNights2027) || 0));
      dst.cancelPendingNights2027 = round2(dst.cancelPendingNights2027 + (Number(bucket.cancelPendingNights2027) || 0));
      dst.noShowNights2027 = round2(dst.noShowNights2027 + (Number(bucket.noShowNights2027) || 0));
      dst.lockNights2027 = round2(dst.lockNights2027 + (Number(bucket.lockNights2027) || 0));
      for (let m = 1; m <= 12; m += 1) {
        const mk = `T${m}`;
        dst.monthlyNights[mk] = round2(dst.monthlyNights[mk] + (Number(bucket.monthlyNights?.[mk]) || 0));
        dst.monthlyRevenueVnd[mk] = Math.round(dst.monthlyRevenueVnd[mk] + (Number(bucket.monthlyRevenueVnd?.[mk]) || 0));
        dst.monthlyVouchers[mk] = round2(dst.monthlyVouchers[mk] + (Number(bucket.monthlyVouchers?.[mk]) || 0));
      }
      for (let q = 1; q <= 4; q += 1) {
        const qk = `Q${q}`;
        dst.quarterlyNights[qk] = round2(dst.quarterlyNights[qk] + (Number(bucket.quarterlyNights?.[qk]) || 0));
        dst.quarterlyRevenueVnd[qk] = Math.round(dst.quarterlyRevenueVnd[qk] + (Number(bucket.quarterlyRevenueVnd?.[qk]) || 0));
        dst.quarterlyVouchers[qk] = round2(dst.quarterlyVouchers[qk] + (Number(bucket.quarterlyVouchers?.[qk]) || 0));
      }
      const seenOrdKeys = new Set(dst.orders.map((o) => `${o.orderCode}|${o.itemId || ''}`));
      for (const o of (Array.isArray(bucket.orders) ? bucket.orders : [])) {
        const ok = `${o.orderCode}|${o.itemId || ''}`;
        if (!seenOrdKeys.has(ok)) {
          seenOrdKeys.add(ok);
          dst.orders.push({ ...o, supplierCode: targetSc });
        }
      }
      if (Array.isArray(bucket.noShowOrders)) dst.noShowOrders.push(...bucket.noShowOrders);
      if (Array.isArray(bucket.lockOrders)) dst.lockOrders.push(...bucket.lockOrders);
    }
  }

  const coveredOrderCodes = new Set(
    Array.isArray(webIndexAggregation?.confirmedOrders)
      ? webIndexAggregation.confirmedOrders.map((o) => o.orderCode)
      : []
  );

  for (const it of (Array.isArray(legacyConfirmedItems) ? legacyConfirmedItems : [])) {
    if (!it || isExcludedCommit2027OrderStatus(it.itemStatus, it)) continue;
    const codeRef = String(it.supplierCodeRef || '').trim();
    if (!codeRef) continue;
    const oc = String(it.orderCode || '').trim().toUpperCase();
    if (oc && coveredOrderCodes.has(oc)) continue;
    const sc = resolveBoardSupplierKey(it.supplierCode || '');
    if (!sc) continue;

    const b = ensureWebBucket(sc);
    const hasDates = overlapsTargetYear(it.checkIn, it.checkOut, yearNum);
    const rooms = Math.max(1, Number(it.totalRooms || it.rooms || 1) || 1);
    const revVnd = Math.max(0, Math.round(firstPositiveNumber(
      it.itemNetTotal,
      it.lineNetTotal,
      it.netTotal,
      it.netAmount,
      it.totalPayable,
      it.sellingAmount,
      it.totalReceivable
    )));
    if (hasDates) {
      const cutoffInfo = classifyCommit2027OrderByCutoff(it, cutoffIso);
      if (cutoffInfo.classification === 'LEGACY_OPENING_LINKED') {
        continue;
      }
      const contrib = computeOrder2027CommitContribution({ ...it, totalRooms: rooms, totalPayable: revVnd }, yearNum);
      if (contrib.bucket === 'no_show') {
        b.noShowNights2027 += contrib.nights2027;
        continue;
      }
      if (contrib.bucket === 'lock') {
        b.lockNights2027 += contrib.nights2027;
        continue;
      }
      if (!contrib.counted) continue;
      b.nights2027 += contrib.nights2027;
      b.revenueVnd2027 += contrib.revenueVnd2027;
      b.vouchers2027 += contrib.vouchers2027;
      const itemMonthlyVouchers = emptyMonthlyMap(0);
      const itemQuarterlyVouchers = emptyQuarterlyMap(0);
      if (contrib.vouchers2027 > 0) {
        const ciMonth = Number(String(it.checkIn || '').slice(5, 7)) || 1;
        const ciYear = Number(String(it.checkIn || '').slice(0, 4)) || yearNum;
        const mIdx = ciYear === yearNum ? Math.max(1, Math.min(12, ciMonth)) : 1;
        const qIdx = Math.ceil(mIdx / 3);
        itemMonthlyVouchers[`T${mIdx}`] = contrib.vouchers2027;
        itemQuarterlyVouchers[`Q${qIdx}`] = contrib.vouchers2027;
        b.monthlyVouchers[`T${mIdx}`] += contrib.vouchers2027;
        b.quarterlyVouchers[`Q${qIdx}`] += contrib.vouchers2027;
      }
      if (contrib.nights2027 > 0) {
        for (let m = 1; m <= 12; m += 1) {
          const k = `T${m}`;
          b.monthlyNights[k] += contrib.split.byMonth[k];
        }
        for (let q = 1; q <= 4; q += 1) {
          const qk = `Q${q}`;
          b.quarterlyNights[qk] += contrib.split.byQuarter[qk];
        }
      }
      for (let m = 1; m <= 12; m += 1) {
        const k = `T${m}`;
        b.monthlyRevenueVnd[k] += contrib.split.revenueVndByMonth[k];
      }
      for (let q = 1; q <= 4; q += 1) {
        const qk = `Q${q}`;
        b.quarterlyRevenueVnd[qk] += contrib.split.revenueVndByQuarter[qk];
      }
      b.orders.push({
        orderCode: oc || String(it.itemId || ''),
        supplierCode: sc,
        supplierCodeRef: codeRef,
        guestRepName: it.guestRepName || '',
        createdAt: it.createdAt || it.orderCreatedAt || it.bookedAt || '',
        bookedDate: it.bookedDate || '',
        cutoffClass: cutoffInfo.classification,
        isEligibleNewWeb: cutoffInfo.isEligibleNewWeb,
        checkIn: it.checkIn,
        checkOut: it.checkOut,
        rooms,
        nights2027: contrib.nights2027,
        revenueVnd2027: contrib.revenueVnd2027,
        revenueMillion2027: round2(contrib.revenueVnd2027 / 1_000_000),
        voucherQty: contrib.vouchers2027,
        status: it.itemStatus || 'confirmed',
        monthlyNights: contrib.nights2027 > 0 ? { ...contrib.split.byMonth } : emptyMonthlyMap(0),
        quarterlyNights: contrib.nights2027 > 0 ? { ...contrib.split.byQuarter } : emptyQuarterlyMap(0),
        monthlyRevenueVnd: contrib.revenueVnd2027 > 0 ? { ...contrib.split.revenueVndByMonth } : emptyMonthlyMap(0),
        quarterlyRevenueVnd: contrib.revenueVnd2027 > 0 ? { ...contrib.split.revenueVndByQuarter } : emptyQuarterlyMap(0),
        monthlyVouchers: itemMonthlyVouchers,
        quarterlyVouchers: itemQuarterlyVouchers
      });
    } else {
      const rawNights = Math.max(0, Number(it.totalRoomNights) || 0);
      b.nights2027 += rawNights;
      b.revenueVnd2027 += revVnd;
    }
  }

  const filePermissions = buildCommit2027FilePermissionAudit({
    env,
    dataEnv,
    sheetDegraded,
    sheetErrorCode,
    sheetErrorMessage
  });

  const sheetId = String(snapshot?.sourceSheetId || env?.OPS_COMMIT_2027_SHEET_ID || COMMIT_2027_SHEET_ID);
  const sheetUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;

  const hasSnapshot = Boolean(
    snapshot
    && typeof snapshot === 'object'
    && (
      (Array.isArray(snapshot.summaryRows) && snapshot.summaryRows.length > 0)
      || Boolean(snapshot.syncedAt || snapshot.lastSyncedAt)
    )
  );

  if (!hasSnapshot) {
    return {
      schemaVersion: 'commit_2027_v3',
      syncStatus: 'not_synced',
      syncedAt: '',
      sourceSheetId: sheetId,
      sheetUrl,
      tabsMeta: COMMIT_2027_TAB_META,
      targetYear: yearNum,
      canViewPerformanceAndMilestones,
      mappedItems: [],
      unmappedItems: [],
      unmappedCount: 0,
      discrepancyCount: 0,
      overTargetCount: 0,
      rows: [],
      monthlyRows: [],
      milestones: [],
      mappingPreview: buildCommit2027MappingPreview({ summaryRows: [], suppliersByCode }),
      contractIdAudit: { hasContractIdColumn: false, totalRows: 0, validCount: 0, missingCount: 0, duplicateCount: 0, conflictCount: 0, missingRows: [], duplicateContractIds: [], conflictRows: [] },
      kpis: {
        commitNights: null,
        soldNightsWeb: 0,
        soldNightsSheet: null,
        commitRevenueMillion: null,
        soldRevenueMillionWeb: 0,
        soldRevenueMillionSheet: null,
        commitVouchers: null,
        soldVouchersWeb: 0,
        soldVouchersSheet: null
      },
      unitTotals: {
        nights: { unit: 'Đêm', unitDisplay: 'Đêm', commitTotal: null, webSoldTotal: 0, sheetSoldTotal: null, remainingWebTotal: null, remainingSheetTotal: null, remainingTotal: null, varianceTotal: null, rowCount: 0 },
        revenue: { unit: 'VND', unitDisplay: 'trđ', commitMillion: null, webSoldMillion: 0, sheetSoldMillion: null, remainingWebMillion: null, remainingSheetMillion: null, remainingMillion: null, varianceMillion: null, rowCount: 0 },
        voucher: { unit: 'Voucher', unitDisplay: 'VC', commitTotal: null, webSoldTotal: 0, sheetSoldTotal: null, remainingWebTotal: null, remainingSheetTotal: null, remainingTotal: null, varianceTotal: null, rowCount: 0 }
      },
      trackingMode: 'parallel_independent_web_vs_sheet',
      sheetDegraded: Boolean(sheetDegraded),
      zeroWipeProtected: Boolean(zeroWipeProtected),
      filePermissions,
      indexTelemetry: {
        hasManifest: Boolean(webIndexAggregation?.hasManifest),
        shardCount: Array.isArray(webIndexAggregation?.shardIds) ? webIndexAggregation.shardIds.length : 0,
        batchGetCalls: Number(webIndexAggregation?.batchGetCalls || 0),
        subrequestCount: Number(webIndexAggregation?.subrequestCount || 0),
        maxSubrequests: COMMIT_2027_MAX_SUBREQUESTS,
        withinSubrequestCap: (Number(webIndexAggregation?.subrequestCount || 0)) <= COMMIT_2027_MAX_SUBREQUESTS,
        totalIndexEntriesScanned: Number(webIndexAggregation?.totalIndexEntriesScanned || 0),
        unattributedLegacyOrdersCount: Array.isArray(webIndexAggregation?.unattributedLegacyOrders) ? webIndexAggregation.unattributedLegacyOrders.length : 0
      }
    };
  }

  const monthlyByCfId = new Map();
  const monthlyBySp = new Map();
  for (const m of (Array.isArray(snapshot.monthlyRows) ? snapshot.monthlyRows : [])) {
    const cf = normalizeCommit2027ContractFundId(m?.contractFundId || '');
    if (cf) monthlyByCfId.set(cf, m);
    const sp = String(m?.productCode || '').trim().toUpperCase();
    if (sp && !monthlyBySp.has(sp)) monthlyBySp.set(sp, m);
  }

  // Resolve `_WEB_OPENING_2027` & manual 2026 opening balance source (explicit openingStore > openingSnapshot > snapshot.opening2027)
  // Supports multi-key fallback: contractFundId || productCode || supplierCode || canonicalSupplierCodeKey(supplierCode)
  // Priority: manualOverride:true > persisted ops_commit_opening_2027 > auto-init from _WEB_OPENING_2027 > sheetSold fallback!
  const rawOpeningSource = openingStore || openingSnapshot || snapshot?.opening2027 || null;
  const resolvedOpeningByCfId = {};
  const resolvedOpeningByProductCode = {};
  const resolvedOpeningBySupplierCode = {};
  const resolvedOpeningByCanonKey = {};

  const openingRecordRank = (rec) => {
    if (!rec || typeof rec !== 'object') return 0;
    if (rec.manualOverride === true) return 5;
    if (rec.autoInitialized === true || rec.openingSource === 'sheet_opening_auto' || rec.openingSource === 'sheet_sold_fallback_auto') return 2;
    if (rec.isVerified === true || rec.openingStatus === 'DA_CHOT' || rec.status === 'VERIFIED') return 4;
    if (rec.isPendingClose === true || rec.openingStatus === 'CHO_CHOT') return 3;
    return 1; // Raw _WEB_OPENING_2027 WAITING_CUTOFF / PENDING_VERIFICATION stub never shadows autoInitialized
  };
  const putOpeningIndex = (targetMap, key, rec) => {
    if (!key || !rec || typeof rec !== 'object') return;
    const prev = targetMap[key];
    if (!prev || openingRecordRank(rec) > openingRecordRank(prev)) {
      targetMap[key] = rec;
    }
  };
  const registerOpeningRecord = (rec, keyHint = '') => {
    if (!rec || typeof rec !== 'object') return;
    const cfK = normalizeCommit2027ContractFundId(rec.contractFundId || '');
    if (cfK) putOpeningIndex(resolvedOpeningByCfId, cfK, rec);
    const pcK = String(rec.productCode || rec.sourceProductCode || '').trim().toUpperCase();
    if (pcK) putOpeningIndex(resolvedOpeningByProductCode, pcK, rec);
    const rawSup = rec.canonicalWebSupplierCode || rec.verifiedWebSupplierCode || rec.supplierCode || '';
    const resolvedSup = resolveBoardSupplierKey(rawSup);
    if (resolvedSup) putOpeningIndex(resolvedOpeningBySupplierCode, resolvedSup, rec);
    const directSup = cleanOpsDocId(rawSup, 40).toUpperCase();
    if (directSup) putOpeningIndex(resolvedOpeningBySupplierCode, directSup, rec);
    const ck = canonicalSupplierCodeKey(resolvedSup || directSup);
    if (ck) putOpeningIndex(resolvedOpeningByCanonKey, ck, rec);
    if (keyHint) {
      const hintCf = normalizeCommit2027ContractFundId(keyHint);
      if (hintCf && !cfK && /^CF[-_]/i.test(hintCf)) putOpeningIndex(resolvedOpeningByCfId, hintCf, rec);
      const hintCk = canonicalSupplierCodeKey(keyHint);
      if (hintCk) putOpeningIndex(resolvedOpeningByCanonKey, hintCk, rec);
    }
  };

  if (rawOpeningSource && typeof rawOpeningSource === 'object') {
    if (rawOpeningSource.byContractFundId && typeof rawOpeningSource.byContractFundId === 'object') {
      for (const [k, v] of Object.entries(rawOpeningSource.byContractFundId)) {
        const cleanK = normalizeCommit2027ContractFundId(k);
        if (cleanK && v && typeof v === 'object') {
          putOpeningIndex(resolvedOpeningByCfId, cleanK, v);
          registerOpeningRecord(v, cleanK);
        }
      }
    }
    if (rawOpeningSource.byProductCode && typeof rawOpeningSource.byProductCode === 'object') {
      for (const [k, v] of Object.entries(rawOpeningSource.byProductCode)) {
        const cleanK = String(k || '').trim().toUpperCase();
        if (cleanK && v && typeof v === 'object') {
          putOpeningIndex(resolvedOpeningByProductCode, cleanK, v);
          registerOpeningRecord(v, cleanK);
        }
      }
    }
    if (rawOpeningSource.bySupplierCode && typeof rawOpeningSource.bySupplierCode === 'object') {
      for (const [k, v] of Object.entries(rawOpeningSource.bySupplierCode)) {
        const cleanK = resolveBoardSupplierKey(k);
        if (cleanK && v && typeof v === 'object') {
          putOpeningIndex(resolvedOpeningBySupplierCode, cleanK, v);
          registerOpeningRecord(v, cleanK);
        }
      }
    }
    if (rawOpeningSource.byCanonicalSupplierKey && typeof rawOpeningSource.byCanonicalSupplierKey === 'object') {
      for (const [k, v] of Object.entries(rawOpeningSource.byCanonicalSupplierKey)) {
        const cleanK = String(k || '').trim().toUpperCase();
        if (cleanK && v && typeof v === 'object') {
          putOpeningIndex(resolvedOpeningByCanonKey, cleanK, v);
          registerOpeningRecord(v, cleanK);
        }
      }
    }
    if (rawOpeningSource.byCanonSupplierCodeKey && typeof rawOpeningSource.byCanonSupplierCodeKey === 'object') {
      for (const [k, v] of Object.entries(rawOpeningSource.byCanonSupplierCodeKey)) {
        const cleanK = String(k || '').trim().toUpperCase();
        if (cleanK && v && typeof v === 'object') {
          putOpeningIndex(resolvedOpeningByCanonKey, cleanK, v);
          registerOpeningRecord(v, cleanK);
        }
      }
    }
    for (const listKey of ['verifiedRows', 'rows', 'docs', 'records']) {
      if (Array.isArray(rawOpeningSource[listKey])) {
        for (const vr of rawOpeningSource[listKey]) registerOpeningRecord(vr);
      }
    }
    if (rawOpeningSource.recordsByKey && typeof rawOpeningSource.recordsByKey === 'object') {
      for (const vr of Object.values(rawOpeningSource.recordsByKey)) registerOpeningRecord(vr);
    }
  }

  // v6.11.99 (#14): When autoInitOpening2026 is enabled, also register auto-init records from
  // `_WEB_OPENING_2027` (snapshot.opening2027 / openingSnapshot) at rank 1 so they fill any row
  // without a manualOverride or persisted opening doc, NEVER overwriting manualOverride:true!
  const sheetOpeningTabSource = snapshot?.opening2027 || (openingSnapshot && openingSnapshot !== openingStore ? openingSnapshot : null);
  if (autoInitOpening2026 === true && sheetOpeningTabSource) {
    const autoRecords = buildAutoInitOpeningRecordsFromOpeningTab(sheetOpeningTabSource, {
      resolveSupplierCode: resolveBoardSupplierKey
    });
    for (const aRec of autoRecords) {
      registerOpeningRecord(aRec);
    }
  }
  const openingGlobalStatus = rawOpeningSource
    ? String(rawOpeningSource.status || (rawOpeningSource.isSnapshotClosed === false ? 'WAITING_CUTOFF' : 'NOT_PRESENT'))
    : 'NOT_PRESENT';
  const combinedOpeningDeltas = [
    ...(Array.isArray(openingDeltas) ? openingDeltas : []),
    ...Object.values(openingStore?.deltasByEventKey || {}),
    ...(openingSnapshot && openingSnapshot !== openingStore ? Object.values(openingSnapshot.deltasByEventKey || {}) : [])
  ];
  // Deduplicate deltas by deltaKey so repeated passes never double-apply!
  const dedupedOpeningDeltas = [];
  const seenDeltaKeys = new Set();
  for (const d of combinedOpeningDeltas) {
    if (!d || typeof d !== 'object') continue;
    const dk = d.deltaKey || buildOpeningDeltaKey(d);
    if (dk) {
      if (seenDeltaKeys.has(dk)) continue;
      seenDeltaKeys.add(dk);
    }
    dedupedOpeningDeltas.push(d);
  }

  const mappedItems = [];
  const unmappedItems = [];
  const unifiedRows = [];

  // Strict 3-unit accumulators (NEVER mixed across units OR across Web/Sheet!)
  const accNights = { hasCommit: false, commit: 0, hasSheetSold: false, sheetSold: 0, webSold: 0, hasRemWeb: false, remWeb: 0, hasRemSheet: false, remSheet: 0, rowCount: 0 };
  const accRev = { hasCommit: false, commitMillion: 0, hasSheetSold: false, sheetSoldMillion: 0, webSoldMillion: 0, hasRemWeb: false, remWebMillion: 0, hasRemSheet: false, remSheetMillion: 0, rowCount: 0 };
  const accVc = { hasCommit: false, commit: 0, hasSheetSold: false, sheetSold: 0, webSold: 0, hasRemWeb: false, remWeb: 0, hasRemSheet: false, remSheet: 0, rowCount: 0 };

  let discrepancyCount = 0;
  let overTargetCount = 0;
  let openingVerifiedAppliedCount = 0;
  let openingPendingCount = 0;

  for (const row of (Array.isArray(snapshot.summaryRows) ? snapshot.summaryRows : [])) {
    const productCode = String(row?.productCode || row?.contractFundId || '').trim().toUpperCase();
    if (!productCode) continue;

    const unitInfo = normalizeCommit2027UnitStrict(row?.unit || '');
    const commitAmountRaw = parseNullableCommitNumber(row?.commitAmount);
    const soldSheetRaw = parseNullableCommitNumber(row?.soldAmount);
    const remSheetRaw = parseNullableCommitNumber(row?.remainingAmount);
    const category = normalizeCommit2027Category(row?.category || row?.fundCategory || '', commitAmountRaw, row?.note, row?.contractStatus);
    const isTopAcc = category === 'top_acc';

    const { supplier: matchedSupplier, matchSource } = resolveCanonicalSupplierStrict(
      row,
      mappingsByProductCode,
      mappingsByContractFundId,
      suppliersByCode,
      suppliersByFacilityId,
      suppliersByTourkitCode,
      extendedAliasMap,
      suppliersByCanonKey
    );

    const isMapped = Boolean(matchedSupplier);
    const supCode = matchedSupplier?.supplierCode || '';
    const displaySupCode = matchedSupplier ? (matchedSupplier.shortSupplierCode || supCode) : '';
    const extraDeduction = supCode && deductionBySupplier instanceof Map ? (Number(deductionBySupplier.get(supCode)) || 0) : 0;
    const webBucket = supCode ? (webBySupplier.get(supCode) || null) : null;

    const cfId = normalizeCommit2027ContractFundId(row?.contractFundId || '');
    const monthlyRec = (cfId && monthlyByCfId.get(cfId)) || monthlyBySp.get(productCode) || null;
    const monthlySheet = monthlyRec?.monthsByStayDate && typeof monthlyRec.monthsByStayDate === 'object'
      ? { ...monthlyRec.monthsByStayDate }
      : null;
    const quarterlySheet = sumSheetMonthsToQuarters(monthlySheet);

    // Resolve opening 2026/2027 record with strict fallback:
    //   contractFundId || productCode || supplierCode || canonicalSupplierCodeKey(supplierCode)
    // Supports BOTH `_WEB_OPENING_2027` verified records AND manual `ops_commit_opening_2027` overrides (`manualOverride: true`)
    // while strictly enforcing unit match, supplier code match, and anti-fake-zero on WAITING_CUTOFF / CHO_CHOT / blank cells!
    const rowCodeKey = supCode ? canonicalSupplierCodeKey(supCode) : '';
    const candidateOpening =
      (cfId && resolvedOpeningByCfId[cfId])
      || (productCode && resolvedOpeningByProductCode[productCode])
      || (supCode && resolvedOpeningBySupplierCode[supCode])
      || (rowCodeKey && resolvedOpeningByCanonKey[rowCodeKey])
      || null;

    const rawOpeningSupCode = candidateOpening
      ? (candidateOpening.canonicalWebSupplierCode || candidateOpening.verifiedWebSupplierCode || candidateOpening.supplierCode || '')
      : '';
    const openingResolvedSup = rawOpeningSupCode ? resolveBoardSupplierKey(rawOpeningSupCode) : '';
    const openingCodeKey = rawOpeningSupCode ? canonicalSupplierCodeKey(openingResolvedSup || rawOpeningSupCode) : '';
    const recUnitCode = candidateOpening
      ? (candidateOpening.unitCode || (candidateOpening.unit ? normalizeCommit2027UnitStrict(candidateOpening.unit).unitCode : unitInfo.unitCode))
      : '';
    const rawOpeningVal = candidateOpening
      ? (candidateOpening.verifiedOpeningValue !== undefined && candidateOpening.verifiedOpeningValue !== null
        ? candidateOpening.verifiedOpeningValue
        : candidateOpening.openingValue)
      : null;
    const isManualOpening = Boolean(candidateOpening && candidateOpening.manualOverride === true);
    const isOpeningExplicitlyPendingOrBlocked = Boolean(
      candidateOpening
      && !isManualOpening
      && (
        candidateOpening.isVerified === false
        || candidateOpening.isPendingClose === true
        || candidateOpening.openingStatus === 'CHO_CHOT'
        || candidateOpening.status === 'WAITING_CUTOFF'
        || candidateOpening.status === 'PENDING_VERIFICATION'
      )
    );
    const isOpeningRecordVerified = Boolean(
      candidateOpening
      && !isOpeningExplicitlyPendingOrBlocked
      && (
        candidateOpening.isVerified === true
        || isManualOpening
        || candidateOpening.openingStatus === 'DA_CHOT'
        || candidateOpening.status === 'VERIFIED'
      )
    );
    const supplierCodeCompatible = Boolean(
      !rawOpeningSupCode
        ? isManualOpening
        : (
          (openingResolvedSup && supCode && openingResolvedSup === supCode)
          || (openingCodeKey && rowCodeKey && openingCodeKey === rowCodeKey)
        )
    );
    const openingMatchesRow = Boolean(
      isMapped
      && isOpeningRecordVerified
      && rawOpeningVal !== null
      && rawOpeningVal !== undefined
      && Number.isFinite(Number(rawOpeningVal))
      && Number(rawOpeningVal) >= 0
      && recUnitCode === unitInfo.unitCode
      && supplierCodeCompatible
    );

    const openingStatus = openingMatchesRow
      ? 'VERIFIED'
      : (openingGlobalStatus === 'WAITING_CUTOFF'
        ? 'WAITING_CUTOFF'
        : (rawOpeningSource ? 'PENDING_VERIFICATION' : 'NOT_PRESENT'));
    if (openingMatchesRow) openingVerifiedAppliedCount += 1;
    else if (rawOpeningSource) openingPendingCount += 1;

    // Pre-compute independent display values for Commit & Sheet Sold (needed for fallback opening check)
    const commitDisplayVal = isTopAcc ? null : normalizeRevenueToMillion(commitAmountRaw, unitInfo);
    const sheetSoldDisplayVal = normalizeRevenueToMillion(soldSheetRaw, unitInfo);

    let effectiveOpeningMatchesRow = openingMatchesRow;
    let verifiedOpeningValue = openingMatchesRow
      ? (unitInfo.unitCode === 'REVENUE_TRD' ? normalizeRevenueToMillion(rawOpeningVal, unitInfo) : round2(Number(rawOpeningVal)))
      : null;
    let opening2026RawVnd = (openingMatchesRow && unitInfo.unitCode === 'REVENUE_TRD')
      ? (Number.isFinite(Number(candidateOpening?.rawOpeningYearValue))
        ? Math.round(Number(candidateOpening.rawOpeningYearValue))
        : (Math.abs(Number(rawOpeningVal)) >= 1_000_000 ? Math.round(Number(rawOpeningVal)) : Math.round(Number(rawOpeningVal) * 1_000_000)))
      : null;
    let recMonthlyOpening = openingMatchesRow
      ? (candidateOpening.verifiedMonthlyOpening || candidateOpening.monthlyOpening || null)
      : null;
    let openingSource = openingMatchesRow
      ? (isManualOpening
        ? 'manual_override'
        : (candidateOpening?.openingSource || (candidateOpening?.autoInitialized ? 'sheet_opening_auto' : 'persisted_snapshot')))
      : '';
    let openingAutoInitialized = Boolean(
      openingMatchesRow
      && !isManualOpening
      && (candidateOpening?.autoInitialized === true || openingSource === 'sheet_opening_auto' || openingSource === 'sheet_sold_fallback_auto')
    );

    const openingLookupCfId = cfId || normalizeCommit2027ContractFundId(candidateOpening?.contractFundId || '');
    const deltaSummary = (openingMatchesRow && openingLookupCfId)
      ? summarizeOpeningDeltasForContract(dedupedOpeningDeltas, openingLookupCfId, unitInfo.unitCode)
      : { totalDelta: 0, monthlyDeltas: emptyMonthlyMap(0), quarterlyDeltas: emptyQuarterlyMap(0), deltaCount: 0, deltas: [] };
    const effectiveDeltaTotal = openingMatchesRow
      ? (deltaSummary.deltaCount > 0
        ? deltaSummary.totalDelta
        : (Number.isFinite(Number(candidateOpening?.deltaSum)) ? round2(Number(candidateOpening.deltaSum)) : 0))
      : 0;

    // Independent Web sold strictly in this row's unit (0 fuzzy attribution when unmapped!)
    let webSold = null;
    let eligibleNewWebSold = null;
    let quarterlyWeb = emptyQuarterlyMap(null);
    let monthlyWeb = emptyMonthlyMap(null);
    let liveConfirmedCodeNights = 0;
    let liveConfirmedCodeVouchers = 0;
    let preCutoffExcludedOrdersCount = 0;
    let effectiveWebOrders = [];

    if (isMapped) {
      // Helper: partition bucket orders by cutoff so BOTH verified opening & auto fallback never double-count 2026 orders!
      const computePostCutoffStats = () => {
        const newMonthly = emptyMonthlyMap(0);
        let newTotal = 0;
        let preTotal = 0;
        let preCount = 0;
        const postOrders = [];
        const bucketOrders = Array.isArray(webBucket?.orders) ? webBucket.orders : [];

        for (const ord of bucketOrders) {
          const useCachedCutoff = Boolean(ord?.cutoffClass) && (cutoffIso === COMMIT_2027_CUTOFF_ISO);
          const cInfo = useCachedCutoff
            ? { classification: ord.cutoffClass, isEligibleNewWeb: ord.isEligibleNewWeb === true }
            : classifyCommit2027OrderByCutoff(ord, cutoffIso);
          if (cInfo.classification === 'PRE_CUTOFF_OPENING') {
            preCount += 1;
            if (unitInfo.unitCode === 'NIGHTS') preTotal = round2(preTotal + Number(ord.nights2027 || 0));
            else if (unitInfo.unitCode === 'REVENUE_TRD') preTotal = round2(preTotal + (Number(ord.revenueVnd2027 || 0) / 1_000_000));
            else preTotal = round2(preTotal + Number(ord.voucherQty || 0));
            continue;
          }
          if (!cInfo.isEligibleNewWeb) continue;

          postOrders.push(ord);

          if (unitInfo.unitCode === 'NIGHTS') {
            const v = Number(ord.nights2027 || 0);
            if (v > 0) {
              newTotal = round2(newTotal + v);
              for (let m = 1; m <= 12; m += 1) {
                const mk = `T${m}`;
                newMonthly[mk] = round2(newMonthly[mk] + Number(ord.monthlyNights?.[mk] || 0));
              }
            }
          } else if (unitInfo.unitCode === 'REVENUE_TRD') {
            const v = round2(Number(ord.revenueVnd2027 || 0) / 1_000_000);
            if (v > 0) {
              newTotal = round2(newTotal + v);
              for (let m = 1; m <= 12; m += 1) {
                const mk = `T${m}`;
                newMonthly[mk] = round2(newMonthly[mk] + (Number(ord.monthlyRevenueVnd?.[mk] || 0) / 1_000_000));
              }
            }
          } else {
            const v = Number(ord.voucherQty || 0);
            if (v > 0) {
              newTotal = round2(newTotal + v);
              for (let m = 1; m <= 12; m += 1) {
                const mk = `T${m}`;
                newMonthly[mk] = round2(newMonthly[mk] + Number(ord.monthlyVouchers?.[mk] || 0));
              }
            }
          }
        }
        if (unitInfo.unitCode === 'NIGHTS' || unitInfo.unitCode === 'VOUCHER') {
          newTotal = round2(newTotal + extraDeduction);
        }
        return { newMonthly, newTotal, preTotal, preCount, postOrders };
      };

      // v6.11.99 (#14): Priority 4 fallback when row has NO manual/persisted/_WEB_OPENING_2027 opening
      // and `sheetSold > 0`: fallback = max(0, sheetSold - newWebSold) & monthly = max(0, sheetT[m] - webT[m]).
      // Guarded against explicit `CHỜ CHỐT` lock and against shrinking rows where pre-cutoff Web orders already exceed sheetSold.
      let cachedPostStats = null;
      if (
        !effectiveOpeningMatchesRow
        && autoInitOpening2026 === true
        && !isOpeningExplicitlyPendingOrBlocked
        && sheetSoldDisplayVal !== null
        && sheetSoldDisplayVal > 0
      ) {
        cachedPostStats = computePostCutoffStats();
        const combinedWeb = round2(cachedPostStats.newTotal + cachedPostStats.preTotal);
        if (
          sheetSoldDisplayVal > cachedPostStats.newTotal
          && (cachedPostStats.preTotal === 0 || sheetSoldDisplayVal > combinedWeb)
        ) {
          const fallbackOpeningVal = round2(Math.max(0, sheetSoldDisplayVal - cachedPostStats.newTotal));
          if (fallbackOpeningVal > 0) {
            effectiveOpeningMatchesRow = true;
            verifiedOpeningValue = fallbackOpeningVal;
            opening2026RawVnd = unitInfo.unitCode === 'REVENUE_TRD'
              ? Math.round(fallbackOpeningVal * 1_000_000)
              : null;
            openingSource = 'sheet_sold_fallback_auto';
            openingAutoInitialized = true;
            const fbMonthly = {};
            if (monthlySheet && typeof monthlySheet === 'object') {
              for (let m = 1; m <= 12; m += 1) {
                const mk = `T${m}`;
                const sRawM = monthlySheet[mk];
                if (sRawM !== null && sRawM !== undefined && sRawM !== '' && Number.isFinite(Number(sRawM))) {
                  const sNormM = normalizeRevenueToMillion(Number(sRawM), unitInfo);
                  fbMonthly[mk] = round2(Math.max(0, sNormM - Number(cachedPostStats.newMonthly[mk] || 0)));
                } else {
                  fbMonthly[mk] = null;
                }
              }
            }
            recMonthlyOpening = Object.keys(fbMonthly).length > 0 ? fbMonthly : null;
          }
        }
      }

      if (effectiveOpeningMatchesRow) {
        // Unified Opening 2026/2027 Formula:
        // webSold2027 = opening2026Value + eligibleNewWebSold (created >= cutoff, no legacy link) + deltaTotal
        const stats = cachedPostStats || computePostCutoffStats();
        preCutoffExcludedOrdersCount = stats.preCount;
        effectiveWebOrders = stats.postOrders;

        eligibleNewWebSold = stats.newTotal;
        webSold = round2(verifiedOpeningValue + eligibleNewWebSold + effectiveDeltaTotal);
        liveConfirmedCodeNights = unitInfo.unitCode === 'NIGHTS' ? webSold : 0;
        liveConfirmedCodeVouchers = unitInfo.unitCode === 'VOUCHER' ? webSold : 0;

        monthlyWeb = emptyMonthlyMap(0);
        for (let m = 1; m <= 12; m += 1) {
          const mk = `T${m}`;
          const opM = recMonthlyOpening?.[mk];
          const baseOp = (opM !== null && opM !== undefined && Number.isFinite(Number(opM)))
            ? (unitInfo.unitCode === 'REVENUE_TRD' ? normalizeRevenueToMillion(Number(opM), unitInfo) : Number(opM))
            : 0;
          monthlyWeb[mk] = round2(baseOp + stats.newMonthly[mk] + deltaSummary.monthlyDeltas[mk]);
        }
        quarterlyWeb = emptyQuarterlyMap(0);
        for (let q = 1; q <= 4; q += 1) {
          const startM = (q - 1) * 3 + 1;
          quarterlyWeb[`Q${q}`] = round2(monthlyWeb[`T${startM}`] + monthlyWeb[`T${startM + 1}`] + monthlyWeb[`T${startM + 2}`]);
        }
      } else {
        effectiveWebOrders = Array.isArray(webBucket?.orders) ? webBucket.orders : [];
        const baseWebNights = Number(webBucket?.nights2027 || 0) + (unitInfo.unitCode === 'NIGHTS' ? extraDeduction : 0);
        const baseWebRevMillion = round2((Number(webBucket?.revenueVnd2027 || 0)) / 1_000_000);
        const baseWebVouchers = Number(webBucket?.vouchers2027 || 0) + (unitInfo.unitCode === 'VOUCHER' ? extraDeduction : 0);

        liveConfirmedCodeNights = unitInfo.unitCode === 'NIGHTS' ? baseWebNights : 0;
        liveConfirmedCodeVouchers = unitInfo.unitCode === 'VOUCHER' ? baseWebVouchers : 0;

        if (unitInfo.unitCode === 'NIGHTS') {
          webSold = baseWebNights;
          eligibleNewWebSold = baseWebNights;
          quarterlyWeb = webBucket ? { ...webBucket.quarterlyNights } : emptyQuarterlyMap(0);
          monthlyWeb = webBucket ? { ...webBucket.monthlyNights } : emptyMonthlyMap(0);
        } else if (unitInfo.unitCode === 'REVENUE_TRD') {
          webSold = baseWebRevMillion;
          eligibleNewWebSold = baseWebRevMillion;
          quarterlyWeb = {
            Q1: round2((Number(webBucket?.quarterlyRevenueVnd?.Q1 || 0)) / 1_000_000),
            Q2: round2((Number(webBucket?.quarterlyRevenueVnd?.Q2 || 0)) / 1_000_000),
            Q3: round2((Number(webBucket?.quarterlyRevenueVnd?.Q3 || 0)) / 1_000_000),
            Q4: round2((Number(webBucket?.quarterlyRevenueVnd?.Q4 || 0)) / 1_000_000)
          };
          monthlyWeb = emptyMonthlyMap(0);
          for (let m = 1; m <= 12; m += 1) {
            monthlyWeb[`T${m}`] = round2((Number(webBucket?.monthlyRevenueVnd?.[`T${m}`] || 0)) / 1_000_000);
          }
        } else {
          webSold = baseWebVouchers;
          eligibleNewWebSold = baseWebVouchers;
          quarterlyWeb = webBucket ? { ...webBucket.quarterlyVouchers } : emptyQuarterlyMap(0);
          monthlyWeb = webBucket ? { ...webBucket.monthlyVouchers } : emptyMonthlyMap(0);
        }
      }
    }

    const effectiveOpeningStatus = effectiveOpeningMatchesRow
      ? 'VERIFIED'
      : openingStatus;
    if (effectiveOpeningMatchesRow && !openingMatchesRow) {
      openingVerifiedAppliedCount += 1;
      if (rawOpeningSource && openingPendingCount > 0) openingPendingCount -= 1;
    }

    // Strict independent remaining calculations (ALLOW negative values for over-target warning; null -> '—' for Top ACC / missing!)

    const remainingWeb = (isTopAcc || commitDisplayVal === null || !isMapped || webSold === null)
      ? null
      : round2(commitDisplayVal - webSold);

    const remainingSheet = (isTopAcc || commitDisplayVal === null || (remSheetRaw === null && sheetSoldDisplayVal === null))
      ? null
      : (remSheetRaw !== null
        ? normalizeRevenueToMillion(remSheetRaw, unitInfo)
        : round2(commitDisplayVal - sheetSoldDisplayVal));

    const webOverTarget = remainingWeb !== null && remainingWeb < 0;
    const sheetOverTarget = remainingSheet !== null && remainingSheet < 0;
    const overTargetWarning = (webOverTarget || sheetOverTarget) ? 'Vượt chỉ tiêu' : '';
    if (webOverTarget || sheetOverTarget) overTargetCount += 1;

    const variance = (isMapped && webSold !== null && sheetSoldDisplayVal !== null)
      ? round2(webSold - sheetSoldDisplayVal)
      : null;
    const hasVariance = variance !== null && Math.abs(variance) > 0.001;
    if (hasVariance) discrepancyCount += 1;

    const reconcileStatus = !isMapped
      ? 'unmapped'
      : (variance === null ? 'insufficient_data' : (hasVariance ? 'discrepancy' : 'matched'));

    // Build read-only historical legacyCodes (NEVER displayed as canonical supplier code!)
    const legacyCodesSet = new Set();
    if (!isOfficialWebSupplierCode(productCode)) legacyCodesSet.add(productCode);
    const rawTk = sanitizeOpsText(row?.tourkitCode || '', 64).toUpperCase();
    if (rawTk && !isOfficialWebSupplierCode(rawTk)) legacyCodesSet.add(rawTk);
    if (Array.isArray(row?.legacyCodes)) {
      for (const lc of row.legacyCodes) {
        const cleanLc = sanitizeOpsText(lc || '', 64).toUpperCase();
        if (cleanLc && cleanLc !== supCode && cleanLc !== displaySupCode) legacyCodesSet.add(cleanLc);
      }
    }
    if (Array.isArray(matchedSupplier?.legacyCodes)) {
      for (const lc of matchedSupplier.legacyCodes) {
        const cleanLc = sanitizeOpsText(lc || '', 64).toUpperCase();
        if (cleanLc && cleanLc !== supCode && cleanLc !== displaySupCode) legacyCodesSet.add(cleanLc);
      }
    }
    if (matchedSupplier?.legacySupplierCode) {
      const cleanLegacy = sanitizeOpsText(matchedSupplier.legacySupplierCode, 64).toUpperCase();
      if (cleanLegacy && cleanLegacy !== supCode) legacyCodesSet.add(cleanLegacy);
    }

    const displayQuarterly = {};
    for (let q = 1; q <= 4; q += 1) {
      const qk = `Q${q}`;
      const qSheetVal = quarterlySheet[qk] !== null ? normalizeRevenueToMillion(quarterlySheet[qk], unitInfo) : null;
      const qWebVal = quarterlyWeb[qk];
      if (qSheetVal !== null) {
        displayQuarterly[qk] = qSheetVal;
      } else if (isMapped && qWebVal !== null && qWebVal > 0) {
        displayQuarterly[qk] = qWebVal;
      } else {
        displayQuarterly[qk] = null;
      }
    }

    const pctNum = (!isTopAcc && commitDisplayVal && commitDisplayVal > 0 && sheetSoldDisplayVal !== null)
      ? Math.round((sheetSoldDisplayVal / commitDisplayVal) * 1000) / 10
      : null;
    const pctWebNum = (!isTopAcc && commitDisplayVal && commitDisplayVal > 0 && webSold !== null)
      ? Math.round((webSold / commitDisplayVal) * 1000) / 10
      : null;

    const idCheck = validateCommit2027ContractFundId(row?.rawContractFundId ?? row?.contractFundId ?? '', {
      supplierCode: supCode || row?.sheetSupplierCode || ''
    });

    const item = {
      recordKey: row?.recordKey || cfId || productCode,
      contractFundId: cfId,
      contractIdStatus: row?.contractIdStatus || idCheck.code,
      contractIdWarning: row?.contractIdWarning || idCheck.warning,
      productCode,
      tourkitCode: rawTk,
      sheetSupplierCode: sanitizeOpsText(row?.sheetSupplierCode || rawTk || '', 64).toUpperCase(),
      legacyCodes: Array.from(legacyCodesSet),
      canonicalSupplierCode: supCode,
      displaySupplierCode: displaySupCode,
      sourceHotelName: sanitizeOpsText(row?.hotelName || row?.supplierName || productCode, 140),
      category,
      categoryLabel: isTopAcc ? 'Top ACC' : (category === 'voucher' ? 'Voucher' : 'Commit'),
      unit: unitInfo.unit,
      unitDisplay: unitInfo.unitDisplay,
      unitCode: unitInfo.unitCode,
      commitAmount: isTopAcc ? null : commitAmountRaw,
      soldAmount: soldSheetRaw,
      remainingAmount: isTopAcc
        ? null
        : (remSheetRaw !== null ? remSheetRaw : (commitAmountRaw !== null && soldSheetRaw !== null ? (commitAmountRaw - soldSheetRaw) : null)),
      commitDisplay: commitDisplayVal,
      sheetSold: sheetSoldDisplayVal,
      webSold,
      remainingWeb,
      remainingSheet,
      webOverTarget,
      sheetOverTarget,
      overTargetWarning,
      variance,
      hasVariance,
      reconcileStatus,
      remainingDisplay: remainingSheet,
      percentAchieved: canViewPerformanceAndMilestones ? pctNum : null,
      percentAchievedSheet: canViewPerformanceAndMilestones ? pctNum : null,
      percentAchievedWeb: canViewPerformanceAndMilestones ? pctWebNum : null,
      openingApplied: effectiveOpeningMatchesRow,
      openingStatus: effectiveOpeningStatus,
      openingSource,
      openingAutoInitialized,
      autoInitialized: openingAutoInitialized,
      openingSnapshotId: effectiveOpeningMatchesRow ? (candidateOpening?.snapshotId || COMMIT_2027_SNAPSHOT_ID) : '',
      verifiedOpeningValue,
      opening2026Value: effectiveOpeningMatchesRow ? verifiedOpeningValue : null,
      opening2026RawVnd,
      opening2026ManualOverride: Boolean(effectiveOpeningMatchesRow && isManualOpening),
      opening2026UpdatedBy: effectiveOpeningMatchesRow
        ? sanitizeOpsText(
          candidateOpening?.manualUpdatedByName
          || candidateOpening?.manualUpdatedBy
          || candidateOpening?.updatedBy
          || (openingAutoInitialized ? 'Tự lấy từ Sheet' : ''),
          120
        )
        : '',
      opening2026UpdatedAt: effectiveOpeningMatchesRow
        ? sanitizeOpsText(candidateOpening?.manualUpdatedAt || candidateOpening?.updatedAt || '', 64)
        : '',
      opening2026Unit: effectiveOpeningMatchesRow
        ? sanitizeOpsText(candidateOpening?.unit || unitInfo.unit, 32)
        : unitInfo.unit,
      opening2026Monthly: recMonthlyOpening ? { ...recMonthlyOpening } : null,
      eligibleNewWebSold,
      verifiedLegacyDeltaTotal: effectiveOpeningMatchesRow ? effectiveDeltaTotal : 0,
      openingDeltaCount: effectiveOpeningMatchesRow ? deltaSummary.deltaCount : 0,
      preCutoffExcludedOrdersCount,
      contractStatus: sanitizeOpsText(row?.contractStatus || '', 80) || (isTopAcc ? 'Đang theo dõi' : (category === 'voucher' ? 'Đã mua' : 'Đã chốt')),
      sourceLabel: sanitizeOpsText(row?.sourceLabel || '', 80),
      note: sanitizeOpsText(row?.note || '', 300),
      validFrom: sanitizeOpsText(row?.validFrom || '', 32),
      validTo: sanitizeOpsText(row?.validTo || '', 32),
      region: sanitizeOpsText(matchedSupplier?.region || matchedSupplier?.location || row?.region || '', 80),
      monthsByStayDate: monthlySheet,
      monthlySheet,
      monthlyWeb,
      quarterlySheet,
      quarterlyWeb,
      quarterly: displayQuarterly,
      liveConfirmedCodeNights,
      liveConfirmedCodeVouchers,
      commitDeductedQty: extraDeduction,
      noShowNights2027: isMapped ? Number(webBucket?.noShowNights2027 || 0) : 0,
      lockNights2027: isMapped ? Number(webBucket?.lockNights2027 || 0) : 0,
      cancelPendingNights2027: isMapped ? Number(webBucket?.cancelPendingNights2027 || 0) : 0,
      webOrders: isMapped ? effectiveWebOrders : [],
      webOrdersCount: isMapped ? effectiveWebOrders.length : 0,
      pendingCodeNights: isMapped ? Number(webBucket?.pendingCodeNights2027 || 0) : 0,
      supplierCode: supCode,
      shortSupplierCode: displaySupCode,
      facilityId: matchedSupplier?.facilityId || '',
      supplierName: matchedSupplier?.name || '',
      isMapped,
      matchSource,
      needsSupplierCodeMapping: !isMapped,
      mappingWarning: isMapped ? '' : 'Chờ ghép mã NCC'
    };

    // Accumulate strictly within the row's own unit & strictly separated by source (Web vs Sheet)
    if (unitInfo.unitCode === 'NIGHTS') {
      accNights.rowCount += 1;
      if (!isTopAcc && commitDisplayVal !== null) {
        accNights.hasCommit = true;
        accNights.commit += commitDisplayVal;
      }
      if (sheetSoldDisplayVal !== null) {
        accNights.hasSheetSold = true;
        accNights.sheetSold += sheetSoldDisplayVal;
      }
      if (webSold !== null) accNights.webSold += webSold;
      if (!isTopAcc && remainingWeb !== null) {
        accNights.hasRemWeb = true;
        accNights.remWeb += remainingWeb;
      }
      if (!isTopAcc && remainingSheet !== null) {
        accNights.hasRemSheet = true;
        accNights.remSheet += remainingSheet;
      }
    } else if (unitInfo.unitCode === 'REVENUE_TRD') {
      accRev.rowCount += 1;
      if (!isTopAcc && commitDisplayVal !== null) {
        accRev.hasCommit = true;
        accRev.commitMillion = round2(accRev.commitMillion + commitDisplayVal);
      }
      if (sheetSoldDisplayVal !== null) {
        accRev.hasSheetSold = true;
        accRev.sheetSoldMillion = round2(accRev.sheetSoldMillion + sheetSoldDisplayVal);
      }
      if (webSold !== null) accRev.webSoldMillion = round2(accRev.webSoldMillion + webSold);
      if (!isTopAcc && remainingWeb !== null) {
        accRev.hasRemWeb = true;
        accRev.remWebMillion = round2(accRev.remWebMillion + remainingWeb);
      }
      if (!isTopAcc && remainingSheet !== null) {
        accRev.hasRemSheet = true;
        accRev.remSheetMillion = round2(accRev.remSheetMillion + remainingSheet);
      }
    } else {
      accVc.rowCount += 1;
      if (!isTopAcc && commitDisplayVal !== null) {
        accVc.hasCommit = true;
        accVc.commit += commitDisplayVal;
      }
      if (sheetSoldDisplayVal !== null) {
        accVc.hasSheetSold = true;
        accVc.sheetSold += sheetSoldDisplayVal;
      }
      if (webSold !== null) accVc.webSold += webSold;
      if (!isTopAcc && remainingWeb !== null) {
        accVc.hasRemWeb = true;
        accVc.remWeb += remainingWeb;
      }
      if (!isTopAcc && remainingSheet !== null) {
        accVc.hasRemSheet = true;
        accVc.remSheet += remainingSheet;
      }
    }

    unifiedRows.push(item);
    if (isMapped) mappedItems.push(item);
    else unmappedItems.push(item);
  }

  const rowsByCfId = new Map();
  const rowsByExactName = new Map();
  for (const r of unifiedRows) {
    if (r.contractFundId) rowsByCfId.set(r.contractFundId, r);
    const nKey = normalizeExactPropertyName(r.supplierName || r.sourceHotelName || '');
    if (nKey && !rowsByExactName.has(nKey)) rowsByExactName.set(nKey, r);
  }

  const resolveMilestoneWebSoldForPeriod = (msRow, matched) => {
    if (!matched || matched.webSold === null || matched.webSold === undefined) return null;
    const fp = foldAscii(msRow?.period || '');
    if (!fp) return null;
    if (fp.includes('ca nam') || fp.includes('tong nam') || fp === 'nam 2027') return matched.webSold;
    const multiM = fp.match(/t(\d{1,2})\s*\+\s*t(\d{1,2})/);
    if (multiM) {
      const m1 = Number(multiM[1]);
      const m2 = Number(multiM[2]);
      if (m1 >= 1 && m1 <= 12 && m2 >= 1 && m2 <= 12) {
        return round2(Number(matched.monthlyWeb?.[`T${m1}`] || 0) + Number(matched.monthlyWeb?.[`T${m2}`] || 0));
      }
    }
    const singleM = fp.match(/(?:thang\s*0?|t0?)(\d{1,2})\b/);
    if (singleM) {
      const m = Number(singleM[1]);
      if (m >= 1 && m <= 12) return round2(Number(matched.monthlyWeb?.[`T${m}`] || 0));
    }
    if (/\bquy\s*(?:iv|4)\b|\bq4\b/.test(fp)) return round2(Number(matched.quarterlyWeb?.Q4 || 0));
    if (/\bquy\s*(?:iii|3)\b|\bq3\b/.test(fp)) return round2(Number(matched.quarterlyWeb?.Q3 || 0));
    if (/\bquy\s*(?:ii|2)\b|\bq2\b/.test(fp)) return round2(Number(matched.quarterlyWeb?.Q2 || 0));
    if (/\bquy\s*(?:i|1)\b|\bq1\b/.test(fp)) return round2(Number(matched.quarterlyWeb?.Q1 || 0));
    return null;
  };

  const milestones = canViewPerformanceAndMilestones && Array.isArray(snapshot.milestones)
    ? snapshot.milestones.map((ms) => {
      if (!ms || typeof ms !== 'object') return ms;
      const mCf = normalizeCommit2027ContractFundId(ms.contractFundId || '');
      const matched = (mCf && rowsByCfId.get(mCf))
        || rowsByExactName.get(normalizeExactPropertyName(ms.hotelName || ''))
        || null;
      if (!matched || !matched.openingApplied) return { ...ms };
      const webSoldForPeriod = resolveMilestoneWebSoldForPeriod(ms, matched);
      const targetRef = ms.effectiveTargetMillion ?? ms.baseTargetMillion ?? null;
      const remainingWebForPeriod = (webSoldForPeriod !== null && targetRef !== null && Number.isFinite(Number(targetRef)))
        ? round2(Number(targetRef) - webSoldForPeriod)
        : null;
      return {
        ...ms,
        webSoldForPeriod,
        remainingWebForPeriod,
        openingIncluded: true
      };
    })
    : [];

  const unitTotals = {
    nights: {
      unit: 'Đêm',
      unitDisplay: 'Đêm',
      commitTotal: accNights.hasCommit ? accNights.commit : null,
      sheetSoldTotal: accNights.hasSheetSold ? accNights.sheetSold : null,
      webSoldTotal: accNights.webSold,
      remainingWebTotal: accNights.hasRemWeb ? accNights.remWeb : null,
      remainingSheetTotal: accNights.hasRemSheet ? accNights.remSheet : null,
      remainingTotal: accNights.hasRemSheet ? accNights.remSheet : null,
      varianceTotal: accNights.hasSheetSold ? round2(accNights.webSold - accNights.sheetSold) : null,
      rowCount: accNights.rowCount
    },
    revenue: {
      unit: 'VND',
      unitDisplay: 'trđ',
      commitMillion: accRev.hasCommit ? accRev.commitMillion : null,
      sheetSoldMillion: accRev.hasSheetSold ? accRev.sheetSoldMillion : null,
      webSoldMillion: accRev.webSoldMillion,
      remainingWebMillion: accRev.hasRemWeb ? accRev.remWebMillion : null,
      remainingSheetMillion: accRev.hasRemSheet ? accRev.remSheetMillion : null,
      remainingMillion: accRev.hasRemSheet ? accRev.remSheetMillion : null,
      varianceMillion: accRev.hasSheetSold ? round2(accRev.webSoldMillion - accRev.sheetSoldMillion) : null,
      rowCount: accRev.rowCount
    },
    voucher: {
      unit: 'Voucher',
      unitDisplay: 'VC',
      commitTotal: accVc.hasCommit ? accVc.commit : null,
      sheetSoldTotal: accVc.hasSheetSold ? accVc.sheetSold : null,
      webSoldTotal: accVc.webSold,
      remainingWebTotal: accVc.hasRemWeb ? accVc.remWeb : null,
      remainingSheetTotal: accVc.hasRemSheet ? accVc.remSheet : null,
      remainingTotal: accVc.hasRemSheet ? accVc.remSheet : null,
      varianceTotal: accVc.hasSheetSold ? round2(accVc.webSold - accVc.sheetSold) : null,
      rowCount: accVc.rowCount
    }
  };

  const mappingPreview = buildCommit2027MappingPreview({
    summaryRows: snapshot.summaryRows || [],
    suppliersByCode,
    suppliersByFacilityId,
    aliasToCanonical: extendedAliasMap,
    mappingsByProductCode,
    mappingsByContractFundId
  });

  const contractIdAudit = snapshot.contractIdAudit || {
    hasContractIdColumn: unifiedRows.some((r) => Boolean(r.contractFundId)),
    totalRows: unifiedRows.length,
    validCount: unifiedRows.filter((r) => r.contractIdStatus === 'OK').length,
    missingCount: unifiedRows.filter((r) => r.contractIdStatus === 'MISSING_CONTRACT_ID').length,
    duplicateCount: unifiedRows.filter((r) => r.contractIdStatus === 'DUPLICATE_CONTRACT_ID').length,
    conflictCount: unifiedRows.filter((r) => r.contractIdStatus === 'CONTRACT_ID_CONFLICTS_SUPPLIER_CODE').length,
    missingRows: [],
    duplicateContractIds: [],
    conflictRows: []
  };

  return {
    schemaVersion: 'commit_2027_v3',
    syncStatus: 'synced',
    syncedAt: String(snapshot.syncedAt || snapshot.lastSyncedAt || ''),
    sourceSheetId: sheetId,
    sheetUrl,
    tabsMeta: COMMIT_2027_TAB_META,
    tabsRead: snapshot.tabsRead || null,
    targetYear: yearNum,
    canViewPerformanceAndMilestones,
    mappedItems,
    unmappedItems,
    unmappedCount: unmappedItems.length,
    discrepancyCount,
    overTargetCount,
    rows: unifiedRows,
    monthlyRows: Array.isArray(snapshot.monthlyRows) ? snapshot.monthlyRows : [],
    milestones,
    mappingPreview,
    contractIdAudit,
    kpis: {
      commitNights: unitTotals.nights.commitTotal,
      soldNightsSheet: unitTotals.nights.sheetSoldTotal,
      soldNightsWeb: unitTotals.nights.webSoldTotal,
      commitRevenueMillion: unitTotals.revenue.commitMillion,
      soldRevenueMillionSheet: unitTotals.revenue.sheetSoldMillion,
      soldRevenueMillionWeb: unitTotals.revenue.webSoldMillion,
      commitVouchers: unitTotals.voucher.commitTotal,
      soldVouchersSheet: unitTotals.voucher.sheetSoldTotal,
      soldVouchersWeb: unitTotals.voucher.webSoldTotal
    },
    unitTotals,
    trackingMode: 'parallel_independent_web_vs_sheet',
    opening2027Summary: {
      tabName: COMMIT_2027_OPENING_TAB_NAME,
      gid: COMMIT_2027_OPENING_GID,
      snapshotId: rawOpeningSource?.snapshotId || COMMIT_2027_SNAPSHOT_ID,
      cutoffIct: rawOpeningSource?.cutoffIct || cutoffIso || COMMIT_2027_CUTOFF_ISO,
      b2RawStatus: rawOpeningSource?.b2RawStatus || '',
      status: openingGlobalStatus,
      verifiedAppliedCount: openingVerifiedAppliedCount,
      pendingCount: openingPendingCount,
      appliedDeltaCount: dedupedOpeningDeltas.filter((d) => d.verified !== false).length,
      readOnly: true
    },
    sheetDegraded: Boolean(sheetDegraded),
    zeroWipeProtected: Boolean(zeroWipeProtected),
    filePermissions,
    indexTelemetry: {
      hasManifest: Boolean(webIndexAggregation?.hasManifest),
      shardCount: Array.isArray(webIndexAggregation?.shardIds) ? webIndexAggregation.shardIds.length : 0,
      batchGetCalls: Number(webIndexAggregation?.batchGetCalls || 0),
      subrequestCount: Number(webIndexAggregation?.subrequestCount || 0),
      maxSubrequests: COMMIT_2027_MAX_SUBREQUESTS,
      withinSubrequestCap: (Number(webIndexAggregation?.subrequestCount || 0)) <= COMMIT_2027_MAX_SUBREQUESTS,
      totalIndexEntriesScanned: Number(webIndexAggregation?.totalIndexEntriesScanned || 0),
      unattributedLegacyOrdersCount: Array.isArray(webIndexAggregation?.unattributedLegacyOrders) ? webIndexAggregation.unattributedLegacyOrders.length : 0,
      noShowOrdersCount: Array.isArray(webIndexAggregation?.noShowOrders) ? webIndexAggregation.noShowOrders.length : 0,
      lockOrdersCount: Array.isArray(webIndexAggregation?.lockOrders) ? webIndexAggregation.lockOrders.length : 0
    }
  };
}
