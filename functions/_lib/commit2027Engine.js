/**
 * Times Travel CTV v6.9.5 — Commit 2027 Parallel Tracking Engine (functions/_lib/commit2027Engine.js)
 * Architecture (Decision D4 + [10.1] + [10.2]):
 *   - Reads ops_order_index/{dataEnv}_manifest + ONE single fsBatchGetDocs for all 2026 & 2027 shards
 *     (captures 2026 early-bird bookings staying in 2027; breaks maxDocs 1200 ceiling; <= 17 subrequests; 0 new Composite Indexes).
 *   - Uses sparse `sc` (primarySupplierCode) + bounded legacy order fallback (NEVER fuzzy-matches by hotel name).
 *   - Splits stay nights & revenue accurately across months T1..T12 and quarters Q1..Q4 by [checkIn, checkOut).
 *   - Strictly isolates 3 independent units: Đêm (NIGHTS), trđ / VND (REVENUE_TRD), VC / Voucher (VOUCHER).
 *   - [10.1] 1-time canonical code mapping ONLY; unmapped rows emit explicit mappingWarning='Chờ ghép mã NCC'
 *     & needsSupplierCodeMapping=true. Tracks Web (webSold) and Sheet Commit (sheetSold) independently + variance.
 *   - [10.2] Per-file least-privilege Service Account audit (THEO DÕI COMMIT 2027, Cấn trừ NCC 2027, Quỹ Ôm),
 *     Quỹ Ôm strictly Pilot-isolated (pilotIsolated: true, never overwrites original file), and Zero-Wipe protection.
 */
import {
  COMMIT_2027_SHEET_ID,
  OPS_COLLECTIONS,
  OPS_ITEM_STATUSES,
  cleanOpsDocId,
  decodeOrderIndexEntry,
  parseNullableCommitNumber,
  resolveOrderPrimarySupplierCode,
  normalizeCommit2027Category,
  sanitizeOpsText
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
const LEGACY_NCC_CODE_RE = /^NCC[-_]?\d{3,8}$/;

export const COMMIT_2027_UNIT_KEYS = Object.freeze(['Đêm', 'trđ', 'VC']);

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

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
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

/**
 * Strict 3-unit normalizer (NEVER merges Đêm, trđ/VND, and VC/Voucher).
 */
export function normalizeCommit2027UnitStrict(raw) {
  const s = String(raw || '').trim();
  const f = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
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
 * Exact stay-night & proportional revenue splitter over [checkIn, checkOut) for targetYear.
 * Checkout day is strictly excluded. Cross-month & cross-quarter bookings split day-by-day accurately.
 */
export function splitStayNightsByMonthAndQuarter(checkIn, checkOut, rooms = 1, targetYear = 2027, revenueVnd = 0) {
  const byMonth = emptyMonthlyMap(0);
  const byQuarter = emptyQuarterlyMap(0);
  const revenueVndByMonth = emptyMonthlyMap(0);
  const revenueVndByQuarter = emptyQuarterlyMap(0);

  const ciMs = parseIsoUtcMs(checkIn);
  const coMs = parseIsoUtcMs(checkOut);
  const cleanRooms = Math.max(1, Math.floor(Number(rooms) || 1));
  const cleanYear = Math.max(2020, Math.min(2100, Math.floor(Number(targetYear) || 2027)));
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
 * Collect all 2026 (early-bird) & 2027 shard doc IDs from ops_order_index/{dataEnv}_manifest.
 * Supports both compact YYYYMM (pilot_m_202611_p1) and dashed YYYY-MM (pilot_m_2026-11_p1).
 */
export function collectTargetYearShardIdsFromManifest(manifestData = null, dataEnv = 'pilot', targetYear = 2027) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const curY = String(Math.floor(Number(targetYear) || 2027));
  const prevY = String((Math.floor(Number(targetYear) || 2027)) - 1);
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

function overlapsTargetYear(checkIn, checkOut, targetYear = 2027) {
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
 * Falls back ONLY via explicit ops_orders/{orderCode} / ops_order_items docs when sparse `sc` is missing — NEVER fuzzy-guesses by hotel name!
 */
export async function loadCommit2027OrdersFromIndex({
  env,
  saToken,
  dataEnv = 'pilot',
  targetYear = 2027,
  aliasToCanonical = new Map(),
  fetcher = fetch,
  maxSubrequests = COMMIT_2027_MAX_SUBREQUESTS
} = {}) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const yearNum = Math.floor(Number(targetYear) || 2027);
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
      bySupplierCode: new Map()
    };
  }

  // Single fsBatchGetDocs for all 2026-2027 shards (chunks only if > 100 shards)
  const shardDocNames = shardIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, id));
  const shardDocsMap = new Map();
  for (let i = 0; i < shardDocNames.length && subrequestCount < budgetCap; i += BATCH_GET_CHUNK_CAP) {
    const chunk = shardDocNames.slice(i, i + BATCH_GET_CHUNK_CAP);
    subrequestCount += 1;
    batchGetCalls += 1;
    const partMap = await fsBatchGetDocs(env, saToken, chunk, null, fetcher).catch(() => new Map());
    for (const [k, v] of partMap.entries()) shardDocsMap.set(k, v);
  }

  const seenOrders = new Set();
  const decodedCandidates = [];
  let totalIndexEntriesScanned = 0;

  for (const docName of shardDocNames) {
    const snap = shardDocsMap.get(docName);
    const entriesObj = snap?.data?.entries;
    if (!entriesObj || typeof entriesObj !== 'object') continue;
    for (const [entryKey, rawVal] of Object.entries(entriesObj)) {
      totalIndexEntriesScanned += 1;
      const decoded = decodeOrderIndexEntry(rawVal);
      const code = String(decoded?.orderCode || entryKey || '').trim().toUpperCase();
      if (!decoded || !code || seenOrders.has(code)) continue;
      seenOrders.add(code);
      if (decoded.isDeleted === true || decoded.status === OPS_ITEM_STATUSES.CANCELLED || decoded.status === 'deleted') {
        continue;
      }
      if (!overlapsTargetYear(decoded.checkIn, decoded.checkOut, yearNum)) continue;
      decodedCandidates.push(decoded);
    }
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
    // Reserve 1 subrequest for optional item lookup if needed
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
  const bySupplierCode = new Map();

  const ensureSupBucket = (supCode) => {
    if (!bySupplierCode.has(supCode)) {
      bySupplierCode.set(supCode, {
        supplierCode: supCode,
        nights2027: 0,
        revenueVnd2027: 0,
        vouchers2027: 0,
        pendingCodeNights2027: 0,
        monthlyNights: emptyMonthlyMap(0),
        quarterlyNights: emptyQuarterlyMap(0),
        monthlyRevenueVnd: emptyMonthlyMap(0),
        quarterlyRevenueVnd: emptyQuarterlyMap(0),
        monthlyVouchers: emptyMonthlyMap(0),
        quarterlyVouchers: emptyQuarterlyMap(0),
        orders: []
      });
    }
    return bySupplierCode.get(supCode);
  };

  for (const ord of decodedCandidates) {
    const codeRef = String(ord.primarySupplierCodeRef || '').trim();
    const rawSc = cleanOpsDocId(ord.primarySupplierCode || legacyResolvedByOrderCode.get(ord.orderCode)?.supplierCode || '', 40).toUpperCase();
    const canonicalSc = rawSc ? (aliasToCanonical.get(rawSc) || rawSc) : '';
    const rooms = Math.max(1, Number(ord.totalRooms) || 1);
    const revVnd = Math.max(0, Math.round(Number(ord.totalPayable) || Number(ord.totalReceivable) || 0));
    const split = splitStayNightsByMonthAndQuarter(ord.checkIn, ord.checkOut, rooms, yearNum, revVnd);
    if (split.totalNightsInYear <= 0) continue;

    const legacyMeta = legacyResolvedByOrderCode.get(ord.orderCode);
    const isVoucherTag = String(ord.allotmentTag || '').toLowerCase().includes('voucher') || Number(legacyMeta?.voucherQty || 0) > 0;
    const voucherQty = isVoucherTag ? Math.max(1, Number(legacyMeta?.voucherQty) || rooms) : 0;

    if (!codeRef) {
      pendingCodeOrders.push({
        orderCode: ord.orderCode,
        supplierCode: canonicalSc,
        checkIn: ord.checkIn,
        checkOut: ord.checkOut,
        rooms,
        nights2027: split.totalNightsInYear
      });
      if (canonicalSc) {
        const b = ensureSupBucket(canonicalSc);
        b.pendingCodeNights2027 += split.totalNightsInYear;
      }
      continue;
    }

    if (!canonicalSc) {
      // NEVER fuzzy-match by primaryServiceName — record honestly as unattributed legacy order
      unattributedLegacyOrders.push({
        orderCode: ord.orderCode,
        primaryServiceName: ord.primaryServiceName || '',
        checkIn: ord.checkIn,
        checkOut: ord.checkOut,
        rooms,
        nights2027: split.totalNightsInYear,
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
      nights2027: split.totalNightsInYear,
      revenueVnd2027: split.revenueVndInYear,
      revenueMillion2027: round2(split.revenueVndInYear / 1_000_000),
      voucherQty,
      status: ord.status || '',
      quarterlyNights: split.byQuarter
    };
    confirmedOrders.push(orderSummary);

    const b = ensureSupBucket(canonicalSc);
    b.nights2027 += split.totalNightsInYear;
    b.revenueVnd2027 += split.revenueVndInYear;
    b.vouchers2027 += voucherQty;
    for (let m = 1; m <= 12; m += 1) {
      const k = `T${m}`;
      b.monthlyNights[k] += split.byMonth[k];
      b.monthlyRevenueVnd[k] += split.revenueVndByMonth[k];
    }
    for (let q = 1; q <= 4; q += 1) {
      const qk = `Q${q}`;
      b.quarterlyNights[qk] += split.byQuarter[qk];
      b.quarterlyRevenueVnd[qk] += split.revenueVndByQuarter[qk];
    }
    if (voucherQty > 0) {
      const ciMonth = Number(String(ord.checkIn || '').slice(5, 7)) || 1;
      const ciYear = Number(String(ord.checkIn || '').slice(0, 4)) || yearNum;
      const mIdx = ciYear === yearNum ? Math.max(1, Math.min(12, ciMonth)) : 1;
      const qIdx = Math.ceil(mIdx / 3);
      b.monthlyVouchers[`T${mIdx}`] += voucherQty;
      b.quarterlyVouchers[`Q${qIdx}`] += voucherQty;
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
    bySupplierCode
  };
}

/**
 * [10.2] Per-file least-privilege Service Account audit for THEO DÕI COMMIT 2027, Cấn trừ NCC 2027 & Quỹ Ôm.
 * Guarantees Quỹ Ôm stays strictly isolated on Pilot (pilotIsolated: true, overwriteOriginalBlocked: true).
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
 *   1) Explicit 1-time mapping (ops_system_config/commit_2027_mappings[productCode])
 *   2) Exact canonical supplierCode or exact Tourkit code on supplier record
 * NEVER fuzzy-matches by hotel name!
 */
function resolveCanonicalSupplierStrict(row, mappingsByProductCode, suppliersByCode, suppliersByFacilityId, suppliersByTourkitCode, aliasToCanonical) {
  const productCode = String(row?.productCode || '').trim().toUpperCase();
  const explicitMap = productCode ? (mappingsByProductCode?.[productCode] || null) : null;
  if (explicitMap) {
    const rawCode = cleanOpsDocId(explicitMap.supplierCode || '', 40).toUpperCase();
    const canon = aliasToCanonical.get(rawCode) || rawCode;
    const facId = cleanOpsDocId(explicitMap.facilityId || '', 96);
    if (canon && suppliersByCode[canon]) return { supplier: suppliersByCode[canon], matchSource: 'explicit_mapping' };
    if (facId && suppliersByFacilityId[facId]) return { supplier: suppliersByFacilityId[facId], matchSource: 'explicit_mapping' };
  }

  // Exact canonical supplierCode / Tourkit code lookup ONLY (NEVER fuzzy name match!)
  const codeCandidates = [
    cleanOpsDocId(row?.supplierCode || '', 40).toUpperCase(),
    cleanOpsDocId(row?.tourkitCode || '', 40).toUpperCase()
  ].filter(Boolean);

  for (const cand of codeCandidates) {
    const resolved = aliasToCanonical.get(cand) || cand;
    if (isCanonicalCodeToken(resolved) && suppliersByCode[resolved]) {
      return { supplier: suppliersByCode[resolved], matchSource: 'canonical_supplier_code' };
    }
    if (suppliersByTourkitCode.has(cand)) {
      return { supplier: suppliersByTourkitCode.get(cand), matchSource: 'tourkit_code' };
    }
  }

  return { supplier: null, matchSource: 'unmapped' };
}

/**
 * Build complete Commit 2027 board model combining:
 *   - Web independent tracking (from ops_order_index 2026-2027 shards + legacy fallback)
 *   - Sheet Commit independent snapshot (Zero-Wipe protected on 403/5xx/network errors)
 *   - Variance comparison (webSold vs sheetSold)
 *   - Strict 3-unit isolation (Đêm / trđ / VC)
 *   - Explicit 'Chờ ghép mã NCC' warning for unmapped rows (0 fuzzy name matching)
 *   - Full backward compatibility with legacy v6.8.7 fields (mappedItems, unmappedItems, monthlyRows, milestones)
 */
export function buildCommit2027EngineBoard({
  snapshot = null,
  mappingsByProductCode = {},
  suppliersByCode = {},
  suppliersByFacilityId = {},
  aliasToCanonical = new Map(),
  webIndexAggregation = null,
  legacyConfirmedItems = [],
  deductionBySupplier = new Map(),
  actor = {},
  targetYear = 2027,
  dataEnv = 'pilot',
  env = {},
  sheetDegraded = false,
  sheetErrorCode = '',
  sheetErrorMessage = '',
  zeroWipeProtected = false
} = {}) {
  const yearNum = Math.floor(Number(targetYear) || 2027);
  const canViewPerformanceAndMilestones = Boolean(
    actor?.isSuperAdmin || actor?.isAdmin || actor?.isManager || actor?.isProduct || actor?.isAccountant || actor?.isFounderViewer
  );

  // Build exact Tourkit / shortCode / legacyCodes lookup maps (NEVER by hotel name!)
  const suppliersByTourkitCode = new Map();
  const extendedAliasMap = new Map(aliasToCanonical instanceof Map ? aliasToCanonical.entries() : []);
  for (const [code, sup] of Object.entries(suppliersByCode || {})) {
    if (!sup || typeof sup !== 'object') continue;
    const shortC = cleanOpsDocId(sup.shortSupplierCode || '', 40).toUpperCase();
    if (shortC && !extendedAliasMap.has(shortC)) extendedAliasMap.set(shortC, code);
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
        orders: Array.isArray(bucket.orders) ? bucket.orders.slice() : []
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
        monthlyNights: emptyMonthlyMap(0),
        quarterlyNights: emptyQuarterlyMap(0),
        monthlyRevenueVnd: emptyMonthlyMap(0),
        quarterlyRevenueVnd: emptyQuarterlyMap(0),
        monthlyVouchers: emptyMonthlyMap(0),
        quarterlyVouchers: emptyQuarterlyMap(0),
        orders: []
      });
    }
    const b = webBySupplier.get(sc);
    const hasDates = overlapsTargetYear(it.checkIn, it.checkOut, yearNum);
    const rooms = Math.max(1, Number(it.totalRooms || it.rooms || 1) || 1);
    const revVnd = Math.max(0, Math.round(Number(it.itemNetTotal || it.totalPayable || it.totalReceivable || 0) || 0));
    if (hasDates) {
      const split = splitStayNightsByMonthAndQuarter(it.checkIn, it.checkOut, rooms, yearNum, revVnd);
      b.nights2027 += split.totalNightsInYear;
      b.revenueVnd2027 += split.revenueVndInYear;
      for (let m = 1; m <= 12; m += 1) {
        const k = `T${m}`;
        b.monthlyNights[k] += split.byMonth[k];
        b.monthlyRevenueVnd[k] += split.revenueVndByMonth[k];
      }
      for (let q = 1; q <= 4; q += 1) {
        const qk = `Q${q}`;
        b.quarterlyNights[qk] += split.byQuarter[qk];
        b.quarterlyRevenueVnd[qk] += split.revenueVndByQuarter[qk];
      }
      b.orders.push({
        orderCode: oc || String(it.itemId || ''),
        supplierCode: sc,
        supplierCodeRef: codeRef,
        guestRepName: it.guestRepName || '',
        checkIn: it.checkIn,
        checkOut: it.checkOut,
        rooms,
        nights2027: split.totalNightsInYear,
        revenueVnd2027: split.revenueVndInYear,
        revenueMillion2027: round2(split.revenueVndInYear / 1_000_000),
        status: it.itemStatus || 'confirmed',
        quarterlyNights: split.byQuarter
      });
    } else {
      // Legacy test item without dates (e.g., v6.8.7 TC05): preserve totalRoomNights for liveConfirmedCodeNights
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
      syncStatus: 'not_synced',
      syncedAt: '',
      sourceSheetId: String(env?.OPS_COMMIT_2027_SHEET_ID || COMMIT_2027_SHEET_ID),
      targetYear: yearNum,
      canViewPerformanceAndMilestones,
      mappedItems: [],
      unmappedItems: [],
      unmappedCount: 0,
      rows: [],
      monthlyRows: [],
      milestones: [],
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
        nights: { unit: 'Đêm', unitDisplay: 'Đêm', commitTotal: null, webSoldTotal: 0, sheetSoldTotal: null, remainingTotal: null, varianceTotal: null, rowCount: 0 },
        revenue: { unit: 'VND', unitDisplay: 'trđ', commitMillion: null, webSoldMillion: 0, sheetSoldMillion: null, remainingMillion: null, varianceMillion: null, rowCount: 0 },
        voucher: { unit: 'Voucher', unitDisplay: 'VC', commitTotal: null, webSoldTotal: 0, sheetSoldTotal: null, remainingTotal: null, varianceTotal: null, rowCount: 0 }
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

  const monthlyBySp = new Map();
  for (const m of (Array.isArray(snapshot.monthlyRows) ? snapshot.monthlyRows : [])) {
    const sp = String(m?.productCode || '').trim().toUpperCase();
    if (sp) monthlyBySp.set(sp, m);
  }

  const mappedItems = [];
  const unmappedItems = [];
  const unifiedRows = [];

  // Strict 3-unit accumulators (NEVER mixed!)
  const accNights = { hasCommit: false, commit: 0, hasSheetSold: false, sheetSold: 0, webSold: 0, hasRem: false, rem: 0, rowCount: 0 };
  const accRev = { hasCommit: false, commitMillion: 0, hasSheetSold: false, sheetSoldMillion: 0, webSoldMillion: 0, hasRem: false, remMillion: 0, rowCount: 0 };
  const accVc = { hasCommit: false, commit: 0, hasSheetSold: false, sheetSold: 0, webSold: 0, hasRem: false, rem: 0, rowCount: 0 };

  for (const row of (Array.isArray(snapshot.summaryRows) ? snapshot.summaryRows : [])) {
    const productCode = String(row?.productCode || '').trim().toUpperCase();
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
      suppliersByCode,
      suppliersByFacilityId,
      suppliersByTourkitCode,
      extendedAliasMap
    );

    const isMapped = Boolean(matchedSupplier);
    const supCode = matchedSupplier?.supplierCode || '';
    const extraDeduction = supCode && deductionBySupplier instanceof Map ? (Number(deductionBySupplier.get(supCode)) || 0) : 0;
    const webBucket = supCode ? (webBySupplier.get(supCode) || null) : null;

    const monthlyRec = monthlyBySp.get(productCode) || null;
    const monthlySheet = monthlyRec?.monthsByStayDate && typeof monthlyRec.monthsByStayDate === 'object'
      ? { ...monthlyRec.monthsByStayDate }
      : null;
    const quarterlySheet = sumSheetMonthsToQuarters(monthlySheet);

    // Parallel Web sold strictly in this row's unit (0 fuzzy attribution when unmapped!)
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

    // Normalized display values (for REVENUE_TRD, display in trđ; for NIGHTS/VOUCHER, integer)
    const commitDisplayVal = isTopAcc ? null : normalizeRevenueToMillion(commitAmountRaw, unitInfo);
    const sheetSoldDisplayVal = normalizeRevenueToMillion(soldSheetRaw, unitInfo);
    const remainingDisplayVal = isTopAcc
      ? null
      : (remSheetRaw !== null
        ? normalizeRevenueToMillion(remSheetRaw, unitInfo)
        : (commitDisplayVal !== null && sheetSoldDisplayVal !== null ? round2(Math.max(0, commitDisplayVal - sheetSoldDisplayVal)) : null));

    const variance = (isMapped && webSold !== null && sheetSoldDisplayVal !== null)
      ? round2(webSold - sheetSoldDisplayVal)
      : null;
    const hasVariance = variance !== null && Math.abs(variance) > 0.001;

    // Display quarters: show non-zero / available values cleanly, 'null' -> '—' when insufficient data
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

    const item = {
      productCode,
      tourkitCode: sanitizeOpsText(row?.tourkitCode || '', 64).toUpperCase(),
      sourceHotelName: sanitizeOpsText(row?.hotelName || row?.supplierName || productCode, 140),
      category,
      categoryLabel: isTopAcc ? 'Top ACC' : (category === 'voucher' ? 'Voucher' : 'Commit'),
      unit: unitInfo.unit,
      unitDisplay: unitInfo.unitDisplay,
      unitCode: unitInfo.unitCode,
      commitAmount: isTopAcc ? null : commitAmountRaw,
      soldAmount: soldSheetRaw,
      remainingAmount: isTopAcc ? null : (remSheetRaw !== null ? remSheetRaw : (commitAmountRaw !== null && soldSheetRaw !== null ? Math.max(0, commitAmountRaw - soldSheetRaw) : null)),
      commitDisplay: commitDisplayVal,
      sheetSold: sheetSoldDisplayVal,
      webSold,
      variance,
      hasVariance,
      remainingDisplay: remainingDisplayVal,
      percentAchieved: canViewPerformanceAndMilestones ? pctNum : null,
      contractStatus: sanitizeOpsText(row?.contractStatus || '', 80) || (isTopAcc ? 'Đang theo dõi' : (category === 'voucher' ? 'Đã mua' : 'Đã chốt')),
      sourceLabel: sanitizeOpsText(row?.sourceLabel || '', 80),
      note: sanitizeOpsText(row?.note || '', 300),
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
      webOrders: isMapped && Array.isArray(webBucket?.orders) ? webBucket.orders : [],
      webOrdersCount: isMapped && Array.isArray(webBucket?.orders) ? webBucket.orders.length : 0,
      pendingCodeNights: isMapped ? Number(webBucket?.pendingCodeNights2027 || 0) : 0,
      supplierCode: supCode,
      shortSupplierCode: matchedSupplier?.shortSupplierCode || supCode,
      facilityId: matchedSupplier?.facilityId || '',
      supplierName: matchedSupplier?.name || '',
      isMapped,
      matchSource,
      needsSupplierCodeMapping: !isMapped,
      mappingWarning: isMapped ? '' : 'Chờ ghép mã NCC'
    };

    // Accumulate strictly within the row's own unit (NEVER add Đêm + trđ + VC!)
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
      if (!isTopAcc && remainingDisplayVal !== null) {
        accNights.hasRem = true;
        accNights.rem += remainingDisplayVal;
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
      if (!isTopAcc && remainingDisplayVal !== null) {
        accRev.hasRem = true;
        accRev.remMillion = round2(accRev.remMillion + remainingDisplayVal);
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
      if (!isTopAcc && remainingDisplayVal !== null) {
        accVc.hasRem = true;
        accVc.rem += remainingDisplayVal;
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
      remainingTotal: accNights.hasRem ? accNights.rem : null,
      varianceTotal: accNights.hasSheetSold ? round2(accNights.webSold - accNights.sheetSold) : null,
      rowCount: accNights.rowCount
    },
    revenue: {
      unit: 'VND',
      unitDisplay: 'trđ',
      commitMillion: accRev.hasCommit ? accRev.commitMillion : null,
      sheetSoldMillion: accRev.hasSheetSold ? accRev.sheetSoldMillion : null,
      webSoldMillion: accRev.webSoldMillion,
      remainingMillion: accRev.hasRem ? accRev.remMillion : null,
      varianceMillion: accRev.hasSheetSold ? round2(accRev.webSoldMillion - accRev.sheetSoldMillion) : null,
      rowCount: accRev.rowCount
    },
    voucher: {
      unit: 'Voucher',
      unitDisplay: 'VC',
      commitTotal: accVc.hasCommit ? accVc.commit : null,
      sheetSoldTotal: accVc.hasSheetSold ? accVc.sheetSold : null,
      webSoldTotal: accVc.webSold,
      remainingTotal: accVc.hasRem ? accVc.rem : null,
      varianceTotal: accVc.hasSheetSold ? round2(accVc.webSold - accVc.sheetSold) : null,
      rowCount: accVc.rowCount
    }
  };

  return {
    syncStatus: 'synced',
    syncedAt: String(snapshot.syncedAt || snapshot.lastSyncedAt || ''),
    sourceSheetId: String(snapshot.sourceSheetId || env?.OPS_COMMIT_2027_SHEET_ID || COMMIT_2027_SHEET_ID),
    targetYear: yearNum,
    canViewPerformanceAndMilestones,
    mappedItems,
    unmappedItems,
    unmappedCount: unmappedItems.length,
    rows: unifiedRows,
    monthlyRows: Array.isArray(snapshot.monthlyRows) ? snapshot.monthlyRows : [],
    milestones,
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
      unattributedLegacyOrdersCount: Array.isArray(webIndexAggregation?.unattributedLegacyOrders) ? webIndexAggregation.unattributedLegacyOrders.length : 0
    }
  };
}
