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
  })
});

export const COMMIT_2027_V3_READ_RANGES = Object.freeze([
  COMMIT_2027_TAB_META.summary.range,
  COMMIT_2027_TAB_META.monthly.range,
  COMMIT_2027_TAB_META.milestones.range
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

/**
 * Checks whether a token is an official Web canonical/short supplier code (e.g. KS0414, KS414, XE001).
 * Explicitly rejects legacy product/Tourkit codes (PRC, MNN, KOI, TTKS..., NCC-001).
 */
export function isOfficialWebSupplierCode(raw) {
  const c = cleanOpsDocId(String(raw || '').trim().toUpperCase(), 40).toUpperCase();
  if (!c) return false;
  if (LEGACY_NCC_CODE_RE.test(c) || c.startsWith('TTKS')) return false;
  return isValidSupplierCodeV684(c) || Boolean(normalizeShortSupplierCode(c)) || OFFICIAL_WEB_SUPPLIER_CODE_RE.test(c);
}

/**
 * Normalizes official Web supplier codes for equality comparison so KS0414 === KS414,
 * while KS414 !== KS275 and KS394 !== KS289. Returns '' for non-canonical / legacy codes.
 */
export function canonicalSupplierCodeKey(raw) {
  const c = cleanOpsDocId(String(raw || '').trim().toUpperCase(), 40).toUpperCase();
  if (!isOfficialWebSupplierCode(c)) return '';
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

/**
 * Pure per-order 2027 contribution calculator:
 * - Excludes cancelled / deleted / void / rejected orders.
 * - Separates No-show (`bucket: 'no_show'`) and LOCK (`bucket: 'lock'`) from standard stay production.
 * - Computes eligible revenue strictly night-by-night in targetYear (excluding ineligible surcharges).
 * - NEVER converts Vouchers (VC) into room nights!
 */
export function computeOrder2027CommitContribution(order = {}, targetYear = COMMIT_2027_STAY_YEAR) {
  const status = foldAscii(order?.status || order?.itemStatus || '');
  if (
    order?.isDeleted === true
    || status === OPS_ITEM_STATUSES.CANCELLED
    || status === 'cancelled'
    || status === 'canceled'
    || status === 'deleted'
    || status === 'void'
    || status === 'rejected'
  ) {
    return {
      counted: false,
      bucket: 'excluded',
      reason: 'CANCELLED_OR_DELETED',
      nights2027: 0,
      revenueVnd2027: 0,
      vouchers2027: 0,
      split: splitStayNightsByMonthAndQuarter('', '', 1, targetYear, 0)
    };
  }

  const rooms = Math.max(1, Math.floor(Number(order?.totalRooms ?? order?.rooms ?? 1) || 1));
  const rawBaseRev = order?.eligibleRevenueVnd !== undefined && order?.eligibleRevenueVnd !== null
    ? Number(order.eligibleRevenueVnd)
    : (Number(order?.itemNetTotal) || Number(order?.totalPayable) || Number(order?.totalReceivable) || 0);
  const excludedRev = Math.max(0, Number(order?.ineligibleRevenueVnd || order?.excludedSurchargeVnd || 0) || 0);
  const eligibleRevVnd = Math.max(0, Math.round(rawBaseRev - (order?.eligibleRevenueVnd !== undefined ? 0 : excludedRev)));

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
  fetcher = fetch,
  maxSubrequests = COMMIT_2027_MAX_SUBREQUESTS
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
        const prevTs = Date.parse(prev.updatedAt || prev.bookedDate || '') || 0;
        const curTs = Date.parse(decoded.updatedAt || decoded.bookedDate || '') || 0;
        if (curTs >= prevTs) latestByOrderCode.set(code, decoded);
      }
    }
  }

  const decodedCandidates = [];
  for (const decoded of latestByOrderCode.values()) {
    const st = foldAscii(decoded.status || '');
    if (decoded.isDeleted === true || st === OPS_ITEM_STATUSES.CANCELLED || st === 'cancelled' || st === 'deleted' || st === 'void') {
      continue;
    }
    if (!overlapsTargetYear(decoded.checkIn, decoded.checkOut, yearNum)) continue;
    decodedCandidates.push(decoded);
  }

  // Legacy fallback for confirmed-CODE orders missing sparse `sc` (bounded strictly within subrequest budget; NEVER fuzzy-matches by name)
  const missingScCodes = [];
  for (const ord of decodedCandidates) {
    const hasCode = Boolean(String(ord.primarySupplierCodeRef || '').trim());
    const hasSc = Boolean(String(ord.primarySupplierCode || '').trim());
    if (hasCode && !hasSc) {
      missingScCodes.push(ord.orderCode);
    }
  }

  const legacyResolvedByOrderCode = new Map();
  if (missingScCodes.length > 0 && subrequestCount < budgetCap) {
    const fallbackOrderDocs = new Map();
    const orderDocNames = missingScCodes.map((oc) => fsDocName(env, OPS_COLLECTIONS.ORDERS, oc));
    const maxOrderBatches = Math.max(1, budgetCap - subrequestCount - 1);
    let usedOrderBatches = 0;
    for (let i = 0; i < orderDocNames.length && usedOrderBatches < maxOrderBatches && subrequestCount < budgetCap; i += BATCH_GET_CHUNK_CAP) {
      const chunk = orderDocNames.slice(i, i + BATCH_GET_CHUNK_CAP);
      subrequestCount += 1;
      usedOrderBatches += 1;
      const resMap = await fsBatchGetDocs(env, saToken, chunk, null, fetcher).catch(() => new Map());
      for (const [k, v] of resMap.entries()) fallbackOrderDocs.set(k, v);
    }

    const itemIdsToRead = [];
    const orderItemIdLookup = new Map();
    for (const oc of missingScCodes) {
      const snap = fallbackOrderDocs.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, oc));
      const oData = snap?.data;
      if (!oData) continue;
      const directSc = resolveOrderPrimarySupplierCode(oData, Array.isArray(oData.items) ? oData.items : []);
      if (directSc) {
        legacyResolvedByOrderCode.set(oc, {
          supplierCode: directSc,
          voucherQty: Number(oData.voucherQty || 0) || 0,
          serviceType: String(oData.serviceType || 'hotel').toLowerCase()
        });
      } else if (Array.isArray(oData.itemIds) && oData.itemIds.length > 0) {
        const firstId = String(oData.itemIds[0] || '').trim();
        if (firstId) {
          itemIdsToRead.push(firstId);
          orderItemIdLookup.set(firstId, oc);
        }
      }
    }

    if (itemIdsToRead.length > 0 && subrequestCount < budgetCap) {
      const itemNames = itemIdsToRead.slice(0, BATCH_GET_CHUNK_CAP).map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
      subrequestCount += 1;
      const itemMap = await fsBatchGetDocs(env, saToken, itemNames, null, fetcher).catch(() => new Map());
      for (const [itemId, oc] of orderItemIdLookup.entries()) {
        const snap = itemMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, itemId));
        const itData = snap?.data;
        if (!itData) continue;
        const sc = resolveOrderPrimarySupplierCode({}, [itData]);
        if (sc) {
          legacyResolvedByOrderCode.set(oc, {
            supplierCode: sc,
            voucherQty: Number(itData.voucherQty || (String(itData.unit || '').toLowerCase() === 'voucher' ? (itData.qty || itData.totalRooms || 1) : 0)) || 0,
            serviceType: String(itData.serviceType || 'hotel').toLowerCase()
          });
        }
      }
    }
  }

  const confirmedOrders = [];
  const pendingCodeOrders = [];
  const unattributedLegacyOrders = [];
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
    return bySupplierCode.get(supCode);
  };

  for (const ord of decodedCandidates) {
    const codeRef = String(ord.primarySupplierCodeRef || '').trim();
    const legacyMeta = legacyResolvedByOrderCode.get(ord.orderCode);
    const rawSc = cleanOpsDocId(ord.primarySupplierCode || legacyMeta?.supplierCode || '', 40).toUpperCase();
    const canonicalSc = rawSc ? (aliasToCanonical.get(rawSc) || rawSc) : '';
    const rooms = Math.max(1, Number(ord.totalRooms) || 1);

    const contrib = computeOrder2027CommitContribution({
      ...ord,
      voucherQty: legacyMeta?.voucherQty || ord.voucherQty || 0,
      serviceType: legacyMeta?.serviceType || ord.serviceType || 'hotel'
    }, yearNum);

    if (contrib.bucket === 'excluded' || contrib.bucket === 'outside_year') continue;

    if (!codeRef) {
      pendingCodeOrders.push({
        orderCode: ord.orderCode,
        supplierCode: canonicalSc,
        checkIn: ord.checkIn,
        checkOut: ord.checkOut,
        rooms,
        nights2027: contrib.nights2027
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
        primaryServiceName: ord.primaryServiceName || '',
        checkIn: ord.checkIn,
        checkOut: ord.checkOut,
        rooms,
        nights2027: contrib.nights2027,
        reason: 'MISSING_SUPPLIER_CODE_NO_FUZZY_MATCH'
      });
      continue;
    }

    const orderSummary = {
      orderCode: ord.orderCode,
      supplierCode: canonicalSc,
      supplierCodeRef: codeRef,
      guestRepName: ord.guestRepName || '',
      salesName: ord.salesName || '',
      branch: ord.branch || '',
      bookedDate: ord.bookedDate || '',
      checkIn: ord.checkIn,
      checkOut: ord.checkOut,
      rooms,
      nights2027: contrib.nights2027,
      revenueVnd2027: contrib.revenueVnd2027,
      revenueMillion2027: round2(contrib.revenueVnd2027 / 1_000_000),
      voucherQty: contrib.vouchers2027,
      status: ord.status || '',
      bucket: contrib.bucket,
      quarterlyNights: contrib.split.byQuarter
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
    noShowOrders,
    lockOrders,
    bySupplierCode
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

  // ----- Tab 1: Tổng hợp (gid=202701) -----
  const sumHeaderIdx = findHeaderRowIndex(
    sumVals,
    (joined) => joined.includes('ma sp') || (joined.includes('khach san') && (joined.includes('commit') || joined.includes('da ban'))) || joined.includes('id hop dong')
  );
  const sumHeaderRaw = Array.isArray(sumVals[sumHeaderIdx]) ? sumVals[sumHeaderIdx] : [];
  const sumHeaders = sumHeaderRaw.map((h) => foldAscii(h));

  const colProduct = findColIdx(sumHeaders, ['ma sp', 'product code', 'ma cu'], 0);
  const colHotel = findColIdx(sumHeaders, ['khach san', 'ten ks', 'nha cung cap', 'ten ncc', 'ncc'], 1);
  const colSheetCode = findColIdx(sumHeaders, ['ma ncc', 'ma web', 'tourkit', 'code ncc'], 2);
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
    const sheetCodeRaw = sanitizeOpsText(r[colSheetCode] || '', 64).toUpperCase();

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
      contractFundId,
      rawContractFundId: rawContractId,
      contractIdStatus,
      contractIdWarning,
      productCode,
      hotelName,
      supplierName: hotelName,
      sheetSupplierCode: sheetCodeRaw,
      tourkitCode: sheetCodeRaw,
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

  const tabsRead = {
    summary: { ...COMMIT_2027_TAB_META.summary, rowCount: summaryRows.length },
    monthly: { ...COMMIT_2027_TAB_META.monthly, rowCount: monthlyRows.length },
    milestones: { ...COMMIT_2027_TAB_META.milestones, rowCount: milestones.length }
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
  const rawLower = String(unitInfo.rawUnit || '').toLowerCase();
  const isExplicitTr = rawLower.includes('trđ') || rawLower.includes('trd') || rawLower.includes('triệu') || rawLower.includes('trieu') || rawLower === 'tr';
  if (isExplicitTr) return round2(n);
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

  // Exact canonical supplierCode / Tourkit code lookup ONLY (NEVER fuzzy name match!)
  const codeCandidates = [
    cleanOpsDocId(row?.supplierCode || '', 40).toUpperCase(),
    cleanOpsDocId(row?.sheetSupplierCode || '', 40).toUpperCase(),
    cleanOpsDocId(row?.tourkitCode || '', 40).toUpperCase()
  ].filter(Boolean);

  for (const cand of codeCandidates) {
    const resolved = aliasToCanonical.get(cand) || cand;
    if (isCanonicalCodeToken(resolved) && suppliersByCode[resolved]) {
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
      }
    }
    const tk = cleanOpsDocId(sup.tourkitCode || sup.ttksId || '', 64).toUpperCase();
    if (tk && !suppliersByTourkitCode.has(tk)) suppliersByTourkitCode.set(tk, sup);
  }

  // Merge Web tracking: prefer ops_order_index aggregation; only supplement from legacyConfirmedItems when manifest not used
  const webBySupplier = new Map();
  if (webIndexAggregation?.bySupplierCode instanceof Map) {
    for (const [sc, bucket] of webIndexAggregation.bySupplierCode.entries()) {
      webBySupplier.set(sc, {
        ...bucket,
        monthlyNights: { ...bucket.monthlyNights },
        quarterlyNights: { ...bucket.quarterlyNights },
        monthlyRevenueVnd: { ...bucket.monthlyRevenueVnd },
        quarterlyRevenueVnd: { ...bucket.quarterlyRevenueVnd },
        monthlyVouchers: { ...bucket.monthlyVouchers },
        quarterlyVouchers: { ...bucket.quarterlyVouchers },
        orders: Array.isArray(bucket.orders) ? bucket.orders.slice() : [],
        noShowOrders: Array.isArray(bucket.noShowOrders) ? bucket.noShowOrders.slice() : [],
        lockOrders: Array.isArray(bucket.lockOrders) ? bucket.lockOrders.slice() : []
      });
    }
  }

  const coveredOrderCodes = new Set(
    Array.isArray(webIndexAggregation?.confirmedOrders)
      ? webIndexAggregation.confirmedOrders.map((o) => o.orderCode)
      : []
  );

  for (const it of (Array.isArray(legacyConfirmedItems) ? legacyConfirmedItems : [])) {
    if (!it || it.isDeleted === true || it.itemStatus === OPS_ITEM_STATUSES.CANCELLED) continue;
    const codeRef = String(it.supplierCodeRef || '').trim();
    if (!codeRef) continue;
    const oc = String(it.orderCode || '').trim().toUpperCase();
    if (oc && coveredOrderCodes.has(oc)) continue;
    const rawSc = cleanOpsDocId(it.supplierCode || '', 40).toUpperCase();
    const sc = extendedAliasMap.get(rawSc) || rawSc;
    if (!sc) continue;

    if (!webBySupplier.has(sc)) {
      webBySupplier.set(sc, {
        supplierCode: sc,
        nights2027: 0,
        revenueVnd2027: 0,
        vouchers2027: 0,
        pendingCodeNights2027: 0,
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
    const b = webBySupplier.get(sc);
    const hasDates = overlapsTargetYear(it.checkIn, it.checkOut, yearNum);
    const rooms = Math.max(1, Number(it.totalRooms || it.rooms || 1) || 1);
    const revVnd = Math.max(0, Math.round(Number(it.itemNetTotal || it.totalPayable || it.totalReceivable || 0) || 0));
    if (hasDates) {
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
        checkIn: it.checkIn,
        checkOut: it.checkOut,
        rooms,
        nights2027: contrib.nights2027,
        revenueVnd2027: contrib.revenueVnd2027,
        revenueMillion2027: round2(contrib.revenueVnd2027 / 1_000_000),
        voucherQty: contrib.vouchers2027,
        status: it.itemStatus || 'confirmed',
        quarterlyNights: contrib.split.byQuarter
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

  const mappedItems = [];
  const unmappedItems = [];
  const unifiedRows = [];

  // Strict 3-unit accumulators (NEVER mixed across units OR across Web/Sheet!)
  const accNights = { hasCommit: false, commit: 0, hasSheetSold: false, sheetSold: 0, webSold: 0, hasRemWeb: false, remWeb: 0, hasRemSheet: false, remSheet: 0, rowCount: 0 };
  const accRev = { hasCommit: false, commitMillion: 0, hasSheetSold: false, sheetSoldMillion: 0, webSoldMillion: 0, hasRemWeb: false, remWebMillion: 0, hasRemSheet: false, remSheetMillion: 0, rowCount: 0 };
  const accVc = { hasCommit: false, commit: 0, hasSheetSold: false, sheetSold: 0, webSold: 0, hasRemWeb: false, remWeb: 0, hasRemSheet: false, remSheet: 0, rowCount: 0 };

  let discrepancyCount = 0;
  let overTargetCount = 0;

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

    // Independent Web sold strictly in this row's unit (0 fuzzy attribution when unmapped!)
    let webSold = null;
    let quarterlyWeb = emptyQuarterlyMap(null);
    let monthlyWeb = emptyMonthlyMap(null);
    let liveConfirmedCodeNights = 0;
    let liveConfirmedCodeVouchers = 0;

    if (isMapped) {
      const baseWebNights = Number(webBucket?.nights2027 || 0) + (unitInfo.unitCode === 'NIGHTS' ? extraDeduction : 0);
      const baseWebRevMillion = round2((Number(webBucket?.revenueVnd2027 || 0)) / 1_000_000);
      const baseWebVouchers = Number(webBucket?.vouchers2027 || 0) + (unitInfo.unitCode === 'VOUCHER' ? extraDeduction : 0);

      liveConfirmedCodeNights = unitInfo.unitCode === 'NIGHTS' ? baseWebNights : 0;
      liveConfirmedCodeVouchers = unitInfo.unitCode === 'VOUCHER' ? baseWebVouchers : 0;

      if (unitInfo.unitCode === 'NIGHTS') {
        webSold = baseWebNights;
        quarterlyWeb = webBucket ? { ...webBucket.quarterlyNights } : emptyQuarterlyMap(0);
        monthlyWeb = webBucket ? { ...webBucket.monthlyNights } : emptyMonthlyMap(0);
      } else if (unitInfo.unitCode === 'REVENUE_TRD') {
        webSold = baseWebRevMillion;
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
        quarterlyWeb = webBucket ? { ...webBucket.quarterlyVouchers } : emptyQuarterlyMap(0);
        monthlyWeb = webBucket ? { ...webBucket.monthlyVouchers } : emptyMonthlyMap(0);
      }
    }

    // Strict independent remaining calculations (ALLOW negative values for over-target warning; null -> '—' for Top ACC / missing!)
    const commitDisplayVal = isTopAcc ? null : normalizeRevenueToMillion(commitAmountRaw, unitInfo);
    const sheetSoldDisplayVal = normalizeRevenueToMillion(soldSheetRaw, unitInfo);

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
      webOrders: isMapped && Array.isArray(webBucket?.orders) ? webBucket.orders : [],
      webOrdersCount: isMapped && Array.isArray(webBucket?.orders) ? webBucket.orders.length : 0,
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

  const milestones = canViewPerformanceAndMilestones && Array.isArray(snapshot.milestones)
    ? snapshot.milestones.slice()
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
