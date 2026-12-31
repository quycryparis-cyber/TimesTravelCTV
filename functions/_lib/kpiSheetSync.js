/**
 * Times Travel CTV v6.11.0 (Thẻ 26 Đợt 2 — #3 T26-M03 Wave 0)
 * Cashflow 2026-2027 KPI Sheet Reader (gid=2026102601) & Fail-Closed Dry-Run Writer (_WEB_KPI_SYNC_2027).
 * Pure zero-dependency ES module shared across Cloudflare Edge Functions & Node tests.
 *
 * Guarantees:
 *   - Period >= 2027-01 reads EXCLUSIVELY from File Dòng tiền 2026-2027 (gid=2026102601).
 *   - Legacy DEFAULT_KPI_SHEET_ID is STRICTLY BLOCKED from overwriting any >= 2027-01 period.
 *   - 2026 historical KPI targets are preserved 100% untouched.
 *   - Founder manual edits (source === 'founder_manual' / manualOverride === true) are NEVER overwritten by Sheet sync.
 *   - Reverse sync to '_WEB_KPI_SYNC_2027' defaults to Fail-Closed Dry-Run (writeEnabled === false) until EXT-03 approval,
 *     and NEVER touches main tabs, columns F/G/H/I, 2026 rows, or formula cells ('=').
 */
import { formatBranchDisplayLabel, formatCanonicalBranchCode, sanitizeOpsText } from './opsSchema.js';
import {
  HISTORICAL_COMPOSITE_SPLIT_RULES,
  MAPPING_CONFLICT_CODES,
  MAPPING_RECORD_STATUS,
  buildDefaultT27HistoricalLockFixtures,
  isCrossTabStatusConflictNote,
  isFounderApprovedCompositeActiveSplit,
  isLockedHistoricalStaffId,
  isValidCanonicalStaffId,
  normalizeCanonicalStaffId,
  resolveVerifiedStaffIdentity,
  validateStaffIdentityMappingBatch
} from './staffIdentityMapping.js';

export const CASHFLOW_2026_2027_SHEET_ID = '1T5Jkt4nHf5FEMAeOY_zwNDlb5euHdhwfHSzxTG3kuGk';
export const CASHFLOW_KPI_TAB_GID = '2026102601';
export const CASHFLOW_KPI_TAB_NAME = 'KPI và hoa hồng';
export const CASHFLOW_KPI_EFFECTIVE_YM = '2027-01';
export const CASHFLOW_KPI_READ_EFFECTIVE_YM = '2026-12';
export const CASHFLOW_KPI_ROW68_HEADER_ROW = 68;
export const CASHFLOW_KPI_ROW68_FIRST_DATA_ROW = 69;
export const CASHFLOW_KPI_ROW68_DETAIL_END_ROW = 385;
export const CASHFLOW_KPI_ROW68_DETAIL_RANGE = 'A68:E385';
export const CASHFLOW_KPI_ROW68_READ_RANGE = 'A68:E2500';
export const CASHFLOW_KPI_ROW68_CANONICAL_AY_RANGE = 'AY68:AY2500';
export const CASHFLOW_KPI_ROW68_BATCH_RANGES = Object.freeze(['A68:E2500', 'AY68:AY2500']);
export const CASHFLOW_KPI_CACHE_VERSION = 'cf2027_v2_202612_ay';
export const WEB_KPI_SYNC_TAB_NAME = '_WEB_KPI_SYNC_2027';

// Locked 21 columns F..Z (Thẻ 32 M03: Web may ONLY mutate col E on rows >= 69 for ym >= 2027-01)
export const FORBIDDEN_CASHFLOW_MUTATION_COLS = Object.freeze([
  'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z'
]);

function foldHeader(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePeriodYm(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = /^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?/.exec(s);
  if (m) {
    const yr = Number(m[1]);
    const mo = Number(m[2]);
    if (Number.isFinite(yr) && mo >= 1 && mo <= 12) {
      return `${yr}-${String(mo).padStart(2, '0')}`;
    }
  }
  const mMy = /^(?:T)?(\d{1,2})[/-](\d{4})$/i.exec(s);
  if (mMy) {
    const mo = Number(mMy[1]);
    const yr = Number(mMy[2]);
    if (Number.isFinite(yr) && mo >= 1 && mo <= 12) {
      return `${yr}-${String(mo).padStart(2, '0')}`;
    }
  }
  return '';
}

export function buildKpiCompositeKey(staffId = '', branchCode = '') {
  const sid = sanitizeOpsText(staffId, 32).toUpperCase();
  if (!sid) return '';
  const bc = formatCanonicalBranchCode(branchCode) || sanitizeOpsText(branchCode, 24).toUpperCase() || 'ALL';
  return `${sid}__${bc}`;
}

/**
 * Returns true if periodYm >= '2027-01' (legacy contract kept intact for v6110 tests).
 * Pass `{ includeDec2026: true }` or call `shouldUseCashflowKpiReadSource(ym)` for M35.13 read-through from `2026-12`.
 */
export function shouldUseCashflowKpiSource(periodYm, opts = {}) {
  const ym = normalizePeriodYm(periodYm);
  if (!ym) return false;
  const cutoff = opts && opts.includeDec2026 === true
    ? CASHFLOW_KPI_READ_EFFECTIVE_YM
    : CASHFLOW_KPI_EFFECTIVE_YM;
  return ym >= cutoff;
}

/**
 * v6.11.62 (Thẻ 35 M35.13): Returns true if periodYm >= '2026-12' (reads Cashflow Sheet gid=2026102601
 * using col AY for 2026-xx and col C for >= 2027-01; keeps <= '2026-11' locked historical source intact).
 */
export function shouldUseCashflowKpiReadSource(periodYm) {
  const ym = normalizePeriodYm(periodYm);
  if (!ym) return false;
  return ym >= CASHFLOW_KPI_READ_EFFECTIVE_YM;
}

/**
 * Helper to zip `values:batchGet` 2 ranges (`A68:E2500` + `AY68:AY2500`) into clean row pairs.
 */
export function mergeCashflowBatchGetRanges(rangeAEValues = [], rangeAYValues = []) {
  const ae = Array.isArray(rangeAEValues) ? rangeAEValues : [];
  const ay = Array.isArray(rangeAYValues) ? rangeAYValues : [];
  const maxLen = Math.max(ae.length, ay.length);
  const rows = [];
  const canonicalColAY = [];
  for (let i = 0; i < maxLen; i += 1) {
    rows.push(Array.isArray(ae[i]) ? [...ae[i]] : []);
    const ayCell = Array.isArray(ay[i]) ? ay[i][0] : ay[i];
    canonicalColAY.push([ayCell ?? '']);
  }
  return { rows, canonicalColAY };
}

/**
 * Guard against legacy DEFAULT_KPI_SHEET_ID overwriting >= 2027-01 KPI documents.
 */
export function isLegacyKpiOverwriteBlocked(periodYm, sheetId = '', legacySheetId = '') {
  if (!shouldUseCashflowKpiSource(periodYm)) return false;
  const cleanSheet = String(sheetId || '').trim();
  if (!cleanSheet) return true;
  if (cleanSheet === CASHFLOW_2026_2027_SHEET_ID) return false;
  if (legacySheetId && cleanSheet === String(legacySheetId).trim()) return true;
  return cleanSheet !== CASHFLOW_2026_2027_SHEET_ID;
}

/**
 * Parse Vietnamese KPI cell values:
 *   - "100 trđ", "100tr", "100 triệu", "100,5 tr" -> 100_000_000 / 100_500_000
 *   - "100.000.000", "100,000,000", "100000000 đ" -> 100_000_000
 *   - Small numbers when sheetHeaderUnitIsMillion === true (e.g. "120" under "ĐVT: trđ") -> 120_000_000
 *   - Empty / "-" / "N/A" -> null
 */
export function parseKpiVndCell(raw, { unitIsMillion = false } = {}) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    if (raw === 0) return 0;
    if (unitIsMillion && raw < 100000) return Math.round(raw * 1000000);
    return Math.round(raw);
  }
  const s = String(raw).trim();
  if (!s || /^[-–—]+$/.test(s) || /^(?:n\/a|none|khong|không|chua|chưa)$/i.test(s)) return null;

  const lower = s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
  const hasMillionSuffix = /\b(?:tr|trd|trieu|m)\b|\d+\s*(?:tr|trd|trieu)\b/.test(lower);

  const numMatch = lower.match(/-?\d[\d.,\s]*/);
  if (!numMatch) return null;
  let numStr = numMatch[0].replace(/\s+/g, '');

  // Determine decimal vs thousands separators
  if (hasMillionSuffix || unitIsMillion) {
    // e.g. "100,5" or "100.5" in million VND
    if (/^\d{1,4}[.,]\d{1,2}$/.test(numStr)) {
      const val = Number(numStr.replace(',', '.'));
      if (!Number.isFinite(val) || val < 0) return null;
      return Math.round(val * 1000000);
    }
  }

  // Standard thousands formatting: "100.000.000" or "100,000,000"
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(numStr)) {
    const val = Number(numStr.replace(/[.,]/g, ''));
    if (!Number.isFinite(val) || val < 0) return null;
    if ((hasMillionSuffix || unitIsMillion) && val > 0 && val < 100000) {
      return Math.round(val * 1000000);
    }
    return Math.round(val);
  }

  // Plain digits or decimal
  numStr = numStr.replace(/,/g, '.');
  const val = Number(numStr);
  if (!Number.isFinite(val) || val < 0) return null;
  if (val === 0) return 0;
  if ((hasMillionSuffix || unitIsMillion) && val < 100000) {
    return Math.round(val * 1000000);
  }
  return Math.round(val);
}

function detectMonthIndexFromHeader(cellText) {
  const f = foldHeader(cellText);
  if (!f) return null;
  // Matches "T1", "T01", "T1 2027", "THANG 1", "THANG 01 2027", "2027 01", "KPI T1"
  const mIso = /\b202[6-9]\s+(0?[1-9]|1[0-2])\b/.exec(f);
  if (mIso) return Number(mIso[1]);
  const mThang = /\b(?:THANG|T)\s*(0?[1-9]|1[0-2])\b/.exec(f);
  if (mThang) return Number(mThang[1]);
  return null;
}

function detectStaffIdFromCell(raw) {
  const s = String(raw || '').trim().toUpperCase();
  const m = /\b(NV\d{2,4})\b/.exec(s);
  return m ? m[1] : '';
}

const CASHFLOW_SUMMARY_CELL_RE = /^(?:TONG|TONG CONG|TONG VP|TONG VAN PHONG|TONG CHI NHANH|TONG HOP|TONG KET|BANG TONG HOP|SUBTOTAL|BRANCH TOTAL|TOTAL|CONG|LUY KE)\b/;
const CASHFLOW_SUMMARY_BANNER_RE = /\b(?:TONG HOP THEO VAN PHONG|TONG HOP VAN PHONG|TONG HOP VP|TONG THEO VP|BANG TONG HOP VP|TONG KPI VAN PHONG|TONG CHI TIEU VP)\b/;

function isCashflowSummaryOrBranchTotalRow(row = []) {
  if (!Array.isArray(row)) return false;
  const cells = row.slice(0, 4).map((x) => foldHeader(x));
  const joined = cells.filter(Boolean).join(' ');
  if (!joined) return false;
  if (CASHFLOW_SUMMARY_CELL_RE.test(joined)) return true;
  if (CASHFLOW_SUMMARY_BANNER_RE.test(joined)) return true;
  return cells.some((c) => Boolean(c) && CASHFLOW_SUMMARY_CELL_RE.test(c));
}

/**
 * Dynamically parse KPI target table from Cashflow 2026-2027 (gid=2026102601).
 * Handles:
 *   - Dynamic header detection (prefers row near headerHintRow=68, falls back to scanning entire grid)
 *   - Merged branch cells (carries forward branch label when blank)
 *   - Unit detection ('trđ' / 'triệu' in header or title rows)
 *   - Duplicate staffId rows (records warning & keeps last non-empty or merges cleanly without crashing)
 */
export function parseCashflowKpiSheetRows(rawRows = [], {
  targetYear = 2027,
  headerHintRow = 68,
  startRowNumber = 1,
  sheetId = CASHFLOW_2026_2027_SHEET_ID,
  gid = CASHFLOW_KPI_TAB_GID,
  includeDec2026 = false,
  minYm = '',
  canonicalStaffIdColValues = null
} = {}) {
  const rows = Array.isArray(rawRows) ? rawRows : [];
  const yr = Math.max(2026, Math.min(2035, Math.floor(Number(targetYear) || 2027)));
  const baseStartRow = Math.max(1, Math.floor(Number(startRowNumber) || 1));
  const ayValues = Array.isArray(canonicalStaffIdColValues) ? canonicalStaffIdColValues : null;
  const effectiveMinYm = normalizePeriodYm(minYm)
    || ((includeDec2026 === true || ayValues !== null) ? CASHFLOW_KPI_READ_EFFECTIVE_YM : CASHFLOW_KPI_EFFECTIVE_YM);
  const warnings = [];
  const duplicateStaffIds = [];

  if (rows.length === 0) {
    return {
      ok: false,
      errorCode: 'KPI_SHEET_EMPTY',
      tableFormat: 'unknown',
      sheetId,
      gid,
      targetYear: yr,
      headerRowIndex: -1,
      unitIsMillion: false,
      monthsByYm: {},
      monthsByCompositeKey: {},
      verticalRows: [],
      staffRecords: [],
      duplicateStaffIds,
      duplicateCompositeKeys: [],
      multiBranchSamePeriodStaff: [],
      skippedPre2027Rows: [],
      warnings: ['KPI_SHEET_EMPTY']
    };
  }

  // Priority 1: Vertical Row-68 Table A..E (+ optional hidden col AY 'Mã NV chuẩn · Web 2027')
  let bestVertRowIdx = -1;
  let bestVertScore = -1;
  let bestVertCols = null;

  for (let r = 0; r < rows.length; r++) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    let periodCol = -1;
    let branchCol = -1;
    let staffIdCol = -1;
    let staffNameCol = -1;
    let kpiTargetCol = -1;
    let canonicalAyCol = -1;
    let horizontalMonthHits = 0;

    for (let c = 0; c < row.length; c++) {
      const f = foldHeader(row[c]);
      if (!f) continue;
      if (c < 10 && detectMonthIndexFromHeader(f) !== null) {
        horizontalMonthHits += 1;
        continue;
      }
      if (c < 10 && periodCol < 0 && (/^(?:KY|KY YYYY MM|KY THANG|PERIOD|YM|THANG NAM|KY AP DUNG)$/.test(f) || /^KY\b/.test(f))) {
        periodCol = c;
      } else if (c < 10 && branchCol < 0 && /(?:VP NGUON|VAN PHONG|CHI NHANH|BRANCH|KHU VUC|^VP$)/.test(f)) {
        branchCol = c;
      } else if (c < 10 && staffIdCol < 0 && /^(?:MA NV|MA NHAN VIEN|STAFF ID|STAFF CODE|ID NV)$/.test(f)) {
        staffIdCol = c;
      } else if (c < 10 && staffNameCol < 0 && /^(?:TEN|HO TEN|HO VA TEN|TEN NV|TEN NHAN VIEN|NHAN VIEN|STAFF NAME|SALES NHAN SU|NHAN SU|SALES)$/.test(f)) {
        staffNameCol = c;
      } else if (c < 10 && kpiTargetCol < 0 && /(?:KPI CEO|LN KH|CHI TIEU KPI|CHI TIEU|KPI MUC TIEU|KPI TARGET|^KPI$)/.test(f)) {
        kpiTargetCol = c;
      } else if (canonicalAyCol < 0 && c > 4 && /(?:MA NV CHUAN|WEB 2027|CANONICAL STAFF)/.test(f)) {
        canonicalAyCol = c;
      }
    }

    if (horizontalMonthHits === 0 && periodCol >= 0 && staffIdCol >= 0 && kpiTargetCol >= 0) {
      let score = 50 + (branchCol >= 0 ? 15 : 0) + (staffNameCol >= 0 ? 10 : 0);
      const sheetRowNum = baseStartRow + r;
      if (sheetRowNum === headerHintRow) score += 10;
      else if (Math.abs(sheetRowNum - headerHintRow) <= 5) score += 4;
      if (score > bestVertScore) {
        bestVertScore = score;
        bestVertRowIdx = r;
        bestVertCols = { periodCol, branchCol, staffIdCol, staffNameCol, kpiTargetCol, canonicalAyCol };
      }
    }
  }

  if (bestVertRowIdx >= 0 && bestVertCols) {
    let unitIsMillion = false;
    for (let r = Math.max(0, bestVertRowIdx - 3); r <= bestVertRowIdx; r++) {
      const line = (Array.isArray(rows[r]) ? rows[r] : []).map((x) => String(x || '')).join(' ');
      const folded = foldHeader(line);
      if (/(?:TRD|TRIEU|DON VI.*TR|DVT.*TR)/.test(folded)) {
        unitIsMillion = true;
        break;
      }
    }

    const monthsByYm = {};
    const monthsByCompositeKey = {};
    const verticalRows = [];
    const staffRecordsMap = new Map();
    const seenTripletRows = new Map();
    const seenStaffBranchesByYm = new Map();
    const duplicateCompositeKeys = [];
    const skippedPre2027Rows = [];
    let carriedBranch = '';

    for (let r = bestVertRowIdx + 1; r < rows.length; r++) {
      const row = Array.isArray(rows[r]) ? rows[r] : [];
      const nonEmptyCount = row.filter((x) => String(x ?? '').trim() !== '').length;
      if (nonEmptyCount === 0) continue;

      const sourceRowNumber = baseStartRow + r;
      if (isCashflowSummaryOrBranchTotalRow(row)) {
        continue;
      }

      const ym = normalizePeriodYm(row[bestVertCols.periodCol]);
      if (!ym) continue;
      if (ym < effectiveMinYm) {
        skippedPre2027Rows.push({ ym, sourceRowNumber });
        continue;
      }

      const rawStaffCell = row[bestVertCols.staffIdCol];
      if (CASHFLOW_SUMMARY_CELL_RE.test(foldHeader(rawStaffCell))) continue;
      const colCStaffId = normalizeCanonicalStaffId(rawStaffCell) || detectStaffIdFromCell(rawStaffCell);
      let ayRawCell = '';
      if (ayValues && r < ayValues.length) {
        const ayRow = ayValues[r];
        ayRawCell = Array.isArray(ayRow) ? ayRow[0] : ayRow;
      } else if (bestVertCols.canonicalAyCol >= 0 && bestVertCols.canonicalAyCol < row.length) {
        ayRawCell = row[bestVertCols.canonicalAyCol];
      } else if (row.length > 50) {
        ayRawCell = row[50];
      }
      const ayCanonicalStaffId = isValidCanonicalStaffId(ayRawCell) ? normalizeCanonicalStaffId(ayRawCell) : '';
      const useColAy = ym.startsWith('2026-') && Boolean(ayCanonicalStaffId);
      const staffId = useColAy ? ayCanonicalStaffId : colCStaffId;
      if (!staffId) continue;
      const staffIdSource = useColAy ? 'col_AY' : 'col_C';
      const legacyColCStaffId = (useColAy && colCStaffId && colCStaffId !== staffId) ? colCStaffId : '';

      const rawBranchCell = bestVertCols.branchCol >= 0 ? String(row[bestVertCols.branchCol] ?? '').trim() : '';
      if (rawBranchCell) carriedBranch = rawBranchCell;
      const branchRaw = rawBranchCell || carriedBranch;
      const branchCode = formatCanonicalBranchCode(branchRaw) || sanitizeOpsText(branchRaw, 24).toUpperCase();
      const staffName = bestVertCols.staffNameCol >= 0
        ? sanitizeOpsText(String(row[bestVertCols.staffNameCol] ?? '').replace(/\bNV\d{2,4}\b/gi, '').replace(/^[\s\-–:]+/, ''), 80)
        : '';

      const rawCellEVal = row[bestVertCols.kpiTargetCol];
      const rawCellE = rawCellEVal === undefined || rawCellEVal === null ? '' : String(rawCellEVal).trim();
      const hasFormulaOnCellE = rawCellE.startsWith('=');
      const parsedVal = hasFormulaOnCellE ? null : parseKpiVndCell(rawCellEVal, { unitIsMillion });
      const kpiTargetVnd = (parsedVal !== null && parsedVal > 0) ? parsedVal : null;

      const compositeKey = buildKpiCompositeKey(staffId, branchCode);
      const tripletKey = `${ym}::${compositeKey}`;

      if (!seenTripletRows.has(tripletKey)) {
        seenTripletRows.set(tripletKey, [sourceRowNumber]);
      } else {
        const list = seenTripletRows.get(tripletKey);
        list.push(sourceRowNumber);
        warnings.push(`DUPLICATE_COMPOSITE_KEY:${ym}:${staffId}:${branchCode}:row_${sourceRowNumber}`);
        if (!duplicateStaffIds.includes(staffId)) duplicateStaffIds.push(staffId);
      }

      const ymStaffKey = `${ym}::${staffId}`;
      if (!seenStaffBranchesByYm.has(ymStaffKey)) {
        seenStaffBranchesByYm.set(ymStaffKey, new Set());
      }
      if (branchCode) seenStaffBranchesByYm.get(ymStaffKey).add(branchCode);

      const entry = {
        ym,
        periodYm: ym,
        staffId,
        staffIdSource,
        ...(legacyColCStaffId ? { legacyColCStaffId } : {}),
        staffName: staffName || staffId,
        branchCode,
        branch: branchCode || sanitizeOpsText(branchRaw, 40),
        compositeKey,
        kpiTargetVnd,
        targetVnd: kpiTargetVnd,
        targetProfitVnd: kpiTargetVnd,
        hasKpi: kpiTargetVnd !== null,
        kpiStatusLabel: kpiTargetVnd !== null ? 'Đã giao KPI' : 'Chưa giao KPI',
        rawCellE,
        hasFormulaOnCellE,
        rowExistsOnSheet: true,
        source: 'cashflow_sheet_2026_2027',
        sourceSheetId: sheetId,
        sourceGid: gid,
        sourceRowNumber
      };

      verticalRows.push(entry);
      if (!monthsByYm[ym]) monthsByYm[ym] = {};
      if (!monthsByCompositeKey[ym]) monthsByCompositeKey[ym] = {};
      monthsByYm[ym][staffId] = entry;
      monthsByCompositeKey[ym][compositeKey] = entry;

      if (!staffRecordsMap.has(compositeKey)) {
        staffRecordsMap.set(compositeKey, {
          staffId,
          staffName: staffName || staffId,
          branchCode,
          compositeKey,
          roleLabel: '',
          sourceRowNumber,
          monthlyTargets: {}
        });
      }
      const sRec = staffRecordsMap.get(compositeKey);
      if (kpiTargetVnd !== null) {
        sRec.monthlyTargets[ym] = kpiTargetVnd;
      }
    }

    for (const [tripletKey, rowNumbers] of seenTripletRows.entries()) {
      if (rowNumbers.length > 1) {
        const [ymPart, compPart] = tripletKey.split('::');
        const [sidPart, brPart] = compPart.split('__');
        duplicateCompositeKeys.push({
          ym: ymPart,
          staffId: sidPart,
          branchCode: brPart,
          compositeKey: compPart,
          tripletKey,
          rowNumbers: [...rowNumbers]
        });
      }
    }

    const multiBranchSamePeriodStaff = [];
    for (const [ymStaffKey, branchesSet] of seenStaffBranchesByYm.entries()) {
      if (branchesSet.size > 1) {
        const [ymPart, sidPart] = ymStaffKey.split('::');
        multiBranchSamePeriodStaff.push({
          ym: ymPart,
          staffId: sidPart,
          branches: Array.from(branchesSet).sort()
        });
        warnings.push(`MULTI_BRANCH_SAME_PERIOD:${ymPart}:${sidPart}:${Array.from(branchesSet).sort().join(',')}`);
      }
    }

    return {
      ok: true,
      errorCode: '',
      tableFormat: 'vertical_row68',
      sheetId,
      gid,
      targetYear: yr,
      headerRowIndex: bestVertRowIdx,
      headerRowNumber: baseStartRow + bestVertRowIdx,
      unitIsMillion,
      columns: bestVertCols,
      monthsByYm,
      monthsByCompositeKey,
      verticalRows,
      staffRecords: Array.from(staffRecordsMap.values()),
      duplicateStaffIds,
      duplicateCompositeKeys,
      multiBranchSamePeriodStaff,
      skippedPre2027Rows,
      warnings
    };
  }

  // Priority 2: Legacy horizontal matrix fallback (T1..T12)
  let bestRowIdx = -1;
  let bestScore = -1;
  let bestMonthCols = {};
  let bestStaffIdCol = -1;
  let bestStaffNameCol = -1;
  let bestBranchCol = -1;
  let bestRoleCol = -1;

  for (let r = 0; r < rows.length; r++) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    const monthCols = {};
    let staffIdCol = -1;
    let staffNameCol = -1;
    let branchCol = -1;
    let roleCol = -1;

    for (let c = 0; c < row.length; c++) {
      const f = foldHeader(row[c]);
      if (!f) continue;
      const mo = detectMonthIndexFromHeader(f);
      if (mo && monthCols[mo] === undefined) {
        monthCols[mo] = c;
      }
      if (staffIdCol < 0 && /^(?:MA NV|MA NHAN VIEN|STAFF ID|STAFF CODE|ID NV)$/.test(f)) {
        staffIdCol = c;
      } else if (staffNameCol < 0 && /(?:NHAN VIEN|HO TEN|HO VA TEN|TEN NV|SALES|STAFF NAME)/.test(f) && !/^MA /.test(f)) {
        staffNameCol = c;
      } else if (branchCol < 0 && /(?:VAN PHONG|CHI NHANH|VP|BRANCH|KHU VUC)/.test(f)) {
        branchCol = c;
      } else if (roleCol < 0 && /(?:CHUC VU|VAI TRO|BO PHAN|ROLE|VI TRI)/.test(f)) {
        roleCol = c;
      }
    }

    const monthCount = Object.keys(monthCols).length;
    if (monthCount < 1) continue;
    let score = monthCount * 10 + (staffIdCol >= 0 ? 15 : 0) + (staffNameCol >= 0 ? 10 : 0) + (branchCol >= 0 ? 5 : 0);
    if (Math.abs((baseStartRow + r) - headerHintRow) <= 10) score += 4;
    if (score > bestScore) {
      bestScore = score;
      bestRowIdx = r;
      bestMonthCols = monthCols;
      bestStaffIdCol = staffIdCol;
      bestStaffNameCol = staffNameCol;
      bestBranchCol = branchCol;
      bestRoleCol = roleCol;
    }
  }

  if (bestRowIdx < 0 || Object.keys(bestMonthCols).length === 0) {
    return {
      ok: false,
      errorCode: 'KPI_HEADER_NOT_FOUND',
      tableFormat: 'unknown',
      sheetId,
      gid,
      targetYear: yr,
      headerRowIndex: -1,
      unitIsMillion: false,
      monthsByYm: {},
      monthsByCompositeKey: {},
      verticalRows: [],
      staffRecords: [],
      duplicateStaffIds,
      duplicateCompositeKeys: [],
      multiBranchSamePeriodStaff: [],
      skippedPre2027Rows: [],
      warnings: ['KPI_HEADER_NOT_FOUND']
    };
  }

  // Detect unit hint ("trđ" / "triệu") in header row or up to 3 rows above header
  let unitIsMillion = false;
  for (let r = Math.max(0, bestRowIdx - 3); r <= bestRowIdx; r++) {
    const line = (Array.isArray(rows[r]) ? rows[r] : []).map((x) => String(x || '')).join(' ');
    const folded = foldHeader(line);
    if (/(?:TRD|TRIEU|DON VI.*TR|DVT.*TR)/.test(folded)) {
      unitIsMillion = true;
      break;
    }
  }

  const monthsByYm = {};
  const monthsByCompositeKey = {};
  const seenStaffIds = new Set();
  const staffRecords = [];
  let carriedBranch = '';

  for (let r = bestRowIdx + 1; r < rows.length; r++) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    const nonEmptyCount = row.filter((x) => String(x ?? '').trim() !== '').length;
    if (nonEmptyCount === 0) continue;

    // Check if row is a section summary / total row -> stop or skip
    const firstFewFolded = row.slice(0, 4).map((x) => foldHeader(x)).join(' ');
    if (isCashflowSummaryOrBranchTotalRow(row)) {
      continue;
    }

    // Carry forward merged branch cell
    if (bestBranchCol >= 0) {
      const bRaw = String(row[bestBranchCol] ?? '').trim();
      if (bRaw) carriedBranch = bRaw;
    }

    // Resolve staffId from explicit staffIdCol or embedded in staffNameCol / first 3 cells
    let staffId = bestStaffIdCol >= 0 ? detectStaffIdFromCell(row[bestStaffIdCol]) : '';
    if (!staffId && bestStaffNameCol >= 0) {
      staffId = detectStaffIdFromCell(row[bestStaffNameCol]);
    }
    if (!staffId) {
      for (let c = 0; c < Math.min(4, row.length); c++) {
        const hit = detectStaffIdFromCell(row[c]);
        if (hit) {
          staffId = hit;
          break;
        }
      }
    }

    // If still no staffId, check if this row is just a branch group heading (e.g. "Văn phòng Đà Nẵng")
    if (!staffId) {
      const maybeBranch = formatCanonicalBranchCode(firstFewFolded);
      if (maybeBranch) carriedBranch = maybeBranch;
      continue;
    }

    const staffName = bestStaffNameCol >= 0
      ? sanitizeOpsText(String(row[bestStaffNameCol] ?? '').replace(/\bNV\d{2,4}\b/gi, '').replace(/^[\s\-–:]+/, ''), 80)
      : '';
    const branchRaw = bestBranchCol >= 0 ? (String(row[bestBranchCol] ?? '').trim() || carriedBranch) : carriedBranch;
    const branchCode = formatCanonicalBranchCode(branchRaw) || sanitizeOpsText(branchRaw, 24).toUpperCase();
    const roleLabel = bestRoleCol >= 0 ? sanitizeOpsText(row[bestRoleCol] ?? '', 60) : '';
    const compositeKey = buildKpiCompositeKey(staffId, branchCode);

    if (seenStaffIds.has(staffId)) {
      if (!duplicateStaffIds.includes(staffId)) duplicateStaffIds.push(staffId);
      warnings.push(`DUPLICATE_STAFF_ID:${staffId}:row_${baseStartRow + r}`);
    } else {
      seenStaffIds.add(staffId);
    }

    const monthlyTargets = {};
    for (const [moStr, colIdx] of Object.entries(bestMonthCols)) {
      const mo = Number(moStr);
      const val = parseKpiVndCell(row[colIdx], { unitIsMillion });
      if (val === null) continue;
      const ym = `${yr}-${String(mo).padStart(2, '0')}`;
      monthlyTargets[ym] = val;
      if (!monthsByYm[ym]) monthsByYm[ym] = {};
      if (!monthsByCompositeKey[ym]) monthsByCompositeKey[ym] = {};
      const entry = {
        ym,
        periodYm: ym,
        staffId,
        staffName: staffName || staffId,
        branchCode,
        branch: branchCode || sanitizeOpsText(branchRaw, 40),
        compositeKey,
        roleLabel,
        kpiTargetVnd: val,
        targetVnd: val,
        targetProfitVnd: val,
        rowExistsOnSheet: true,
        source: 'cashflow_sheet_2026_2027',
        sourceSheetId: sheetId,
        sourceGid: gid,
        sourceRowNumber: baseStartRow + r
      };
      monthsByYm[ym][staffId] = entry;
      monthsByCompositeKey[ym][compositeKey] = entry;
    }

    staffRecords.push({
      staffId,
      staffName: staffName || staffId,
      branchCode,
      roleLabel,
      sourceRowNumber: baseStartRow + r,
      monthlyTargets
    });
  }

  return {
    ok: true,
    errorCode: '',
    tableFormat: 'horizontal_matrix',
    sheetId,
    gid,
    targetYear: yr,
    headerRowIndex: bestRowIdx,
    headerRowNumber: baseStartRow + bestRowIdx,
    unitIsMillion,
    monthColumns: bestMonthCols,
    monthsByYm,
    monthsByCompositeKey,
    verticalRows: [],
    staffRecords,
    duplicateStaffIds,
    duplicateCompositeKeys: [],
    multiBranchSamePeriodStaff: [],
    skippedPre2027Rows: [],
    warnings
  };
}

/**
 * Merge Cashflow 2027 KPI targets with existing Firestore KPI docs:
 *   - NEVER touches any period < '2027-01' (preserves 100% of 2026 history).
 *   - NEVER overwrites any staff entry or month doc edited manually by Founder
 *     (manualOverride === true || editedByFounder === true || source === 'founder_manual').
 */
export function mergeKpiTargetsPreservingFounderEdits(sheetMonthsByYm = {}, existingDocsByYm = {}) {
  const mergedByYm = {};
  const skippedManualOverrides = [];
  const skippedPre2027 = [];

  // 1. Copy all existing docs intact first (including 2026 history)
  for (const [ym, doc] of Object.entries(existingDocsByYm || {})) {
    if (!doc || typeof doc !== 'object') continue;
    mergedByYm[ym] = {
      ...doc,
      targetsByStaff: doc.targetsByStaff && typeof doc.targetsByStaff === 'object'
        ? { ...doc.targetsByStaff }
        : {}
    };
  }

  // 2. Apply incoming >= 2027-01 sheet entries where Founder has NOT manually overridden
  for (const [rawYm, staffMap] of Object.entries(sheetMonthsByYm || {})) {
    const ym = normalizePeriodYm(rawYm);
    if (!ym) continue;
    if (!shouldUseCashflowKpiSource(ym)) {
      skippedPre2027.push(ym);
      continue;
    }

    const existingDoc = mergedByYm[ym] || { ym, periodYm: ym, targetsByStaff: {} };
    const existingStaffMap = existingDoc.targetsByStaff && typeof existingDoc.targetsByStaff === 'object'
      ? { ...existingDoc.targetsByStaff }
      : {};

    // If whole month doc was manually locked/edited by Founder, preserve 100%
    if (existingDoc.manualOverride === true || existingDoc.editedByFounder === true) {
      skippedManualOverrides.push({ ym, staffId: '*', reason: 'MONTH_MANUAL_OVERRIDE' });
      mergedByYm[ym] = existingDoc;
      continue;
    }

    for (const [staffId, incoming] of Object.entries(staffMap || {})) {
      if (!incoming || typeof incoming !== 'object') continue;
      const cur = existingStaffMap[staffId];
      const isManual = Boolean(
        cur && (
          cur.manualOverride === true
          || cur.editedByFounder === true
          || String(cur.source || '').trim().toLowerCase() === 'founder_manual'
        )
      );
      if (isManual) {
        skippedManualOverrides.push({ ym, staffId, reason: 'STAFF_MANUAL_OVERRIDE' });
        continue;
      }
      existingStaffMap[staffId] = {
        ...(cur || {}),
        ...incoming,
        manualOverride: false
      };
    }

    mergedByYm[ym] = {
      ...existingDoc,
      ym,
      periodYm: ym,
      source: 'cashflow_sheet_2026_2027',
      sourceSheetId: CASHFLOW_2026_2027_SHEET_ID,
      sourceGid: CASHFLOW_KPI_TAB_GID,
      targetsByStaff: existingStaffMap
    };
  }

  return {
    mergedByYm,
    skippedManualOverrides,
    skippedPre2027
  };
}

/**
 * Build Fail-Closed Dry-Run plan for writing actual KPI achievement back to '_WEB_KPI_SYNC_2027'.
 * - Defaults to writeEnabled = false (Dry-Run ONLY until EXT-03 Founder approval & scoped Editor grant).
 * - Blocks writing to ANY tab name other than '_WEB_KPI_SYNC_2027'.
 * - Blocks any payload targeting < 2027-01 or containing formula cells ('=') or forbidden columns F/G/H/I.
 */
export function buildWebKpiSyncDryRunPlan({
  periodYm = '',
  rows = [],
  writeEnabled = false,
  tabName = WEB_KPI_SYNC_TAB_NAME,
  existingTargetSampleRows = []
} = {}) {
  const ym = normalizePeriodYm(periodYm);
  const cleanTab = String(tabName || '').trim();
  const blockedReasons = [];

  if (cleanTab !== WEB_KPI_SYNC_TAB_NAME) {
    blockedReasons.push('FORBIDDEN_TARGET_TAB');
  }
  if (!ym || !shouldUseCashflowKpiSource(ym)) {
    blockedReasons.push('PRE_2027_PERIOD_PROTECTED');
  }

  // Formula cell guard on target sample rows
  const sampleRows = Array.isArray(existingTargetSampleRows) ? existingTargetSampleRows : [];
  for (let r = 0; r < sampleRows.length; r++) {
    const sample = Array.isArray(sampleRows[r]) ? sampleRows[r] : [];
    for (let c = 0; c < sample.length; c++) {
      if (typeof sample[c] === 'string' && sample[c].trim().startsWith('=')) {
        blockedReasons.push(`FORMULA_CELL_DETECTED_R${r + 1}C${c + 1}`);
        break;
      }
    }
  }

  const normalizedRows = (Array.isArray(rows) ? rows : []).map((row) => ({
    periodYm: ym,
    staffId: sanitizeOpsText(row?.staffId || '', 24).toUpperCase(),
    staffName: sanitizeOpsText(row?.staffName || '', 80),
    branchCode: formatCanonicalBranchCode(row?.branchCode || row?.branch || '') || sanitizeOpsText(row?.branch || '', 24),
    kpiTargetVnd: row?.kpiTargetVnd === null || row?.kpiTargetVnd === undefined ? null : Math.max(0, Math.round(Number(row.kpiTargetVnd) || 0)),
    eligibleProfitVnd: Math.max(0, Math.round(Number(row?.eligibleProfitVnd) || 0)),
    kpiPct: Number.isFinite(Number(row?.kpiPct)) ? Number(Number(row.kpiPct).toFixed(2)) : null
  })).filter((r) => r.staffId);

  const canWrite = writeEnabled === true && blockedReasons.length === 0;
  if (writeEnabled !== true) {
    blockedReasons.push('EXT_03_WRITE_LOCKED_DRY_RUN');
  }

  return {
    ok: blockedReasons.filter((b) => b !== 'EXT_03_WRITE_LOCKED_DRY_RUN').length === 0,
    dryRun: !canWrite,
    canWrite,
    writeEnabled: writeEnabled === true,
    sheetId: CASHFLOW_2026_2027_SHEET_ID,
    targetTabName: cleanTab,
    periodYm: ym,
    // Keep ['F','G','H','I'] on legacy v6.11.0 dry-run contract (tests/v6110_t26_m03_kpi_reports [TC05]);
    // full 21-column F..Z guard is exposed via FORBIDDEN_CASHFLOW_MUTATION_COLS & protectedColumnsAll.
    protectedColumns: ['F', 'G', 'H', 'I'],
    protectedColumnsAll: [...FORBIDDEN_CASHFLOW_MUTATION_COLS],
    blockedReasons,
    rowCount: normalizedRows.length,
    previewRows: normalizedRows
  };
}

/* ============================================================================
 * v6.11.6 (The 27 Dot 2 - #2 T27-M02) — Strictly Additive Extensions:
 *   1. THONG_SO_HOA_HONG_2027 11-column schema validator -> ops_commission_policies_private
 *   2. Idempotent 2-way sync payload builder for _WEB_KPI_SYNC_2027 with dual Fail-Closed gate
 *   3. 100% Mock Edge-Case Acceptance Matrix Report for Founder review before Live unlock
 * ============================================================================ */

export const THONG_SO_HOA_HONG_2027_TARGET_COLLECTION = 'ops_commission_policies_private';

export const COMMISSION_POLICY_SHEET_ID = '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0';
export const THONG_SO_HOA_HONG_2027_TAB_NAME = 'THONG_SO_HOA_HONG_2027';
export const THONG_SO_HOA_HONG_2027_TAB_GID = '837785818';
export const THONG_SO_HOA_HONG_2027_SHEET_READ_RANGE = 'A1:K200';
export const THONG_SO_HOA_HONG_2027_SHEET_READ_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

export const THONG_SO_HOA_HONG_2027_COLUMNS = Object.freeze([
  'staff_id',
  'staff_name',
  'role',
  'branch_code',
  'effective_from',
  'effective_to',
  'kpi_group',
  'tier_rule_json',
  'flat_rate_pct',
  'retention_pct',
  'exception_code'
]);

/**
 * v6.11.62 (Thẻ 35 M35.14): Actual 11 live Google Sheet columns on tab `THONG_SO_HOA_HONG_2027` (gid=837785818).
 */
export const THONG_SO_HOA_HONG_2027_LIVE_SHEET_COLUMNS = Object.freeze([
  'staffId',
  'fullName',
  'role',
  'effectiveFrom',
  'kpiGroup',
  'noPenaltyException',
  'tierJson',
  'mentorStartDate',
  'exceptionType',
  'retentionPct',
  'approvedByAccountant'
]);

const THONG_SO_2027_LIVE_SCHEMA_CANONICAL_REQUIRED = Object.freeze([
  'staff_id',
  'staff_name',
  'role',
  'effective_from',
  'kpi_group',
  'no_penalty_exception',
  'tier_rule_json',
  'mentor_start_date',
  'exception_code',
  'retention_pct',
  'approved_by_accountant'
]);

const THONG_SO_2027_ALL_FIELDS = Object.freeze([
  ...THONG_SO_HOA_HONG_2027_COLUMNS,
  'no_penalty_exception',
  'mentor_start_date',
  'approved_by_accountant'
]);

const THONG_SO_2027_VALID_ROLES = new Set([
  'sales',
  'tour_operator',
  'operator',
  'ops_sales',
  'accountant',
  'accountant_general',
  'chief_accountant',
  'branch_manager',
  'manager',
  'founder'
]);

const THONG_SO_2027_ROLE_ALIASES = Object.freeze({
  sales: 'sales',
  sale: 'sales',
  nhan_vien_sales: 'sales',
  sales_staff: 'sales',
  tour_operator: 'tour_operator',
  operator: 'tour_operator',
  dieu_hanh: 'tour_operator',
  dieu_hanh_tour: 'tour_operator',
  ops_sales: 'ops_sales',
  accountant: 'accountant',
  accountant_general: 'accountant_general',
  chief_accountant: 'accountant_general',
  ke_toan_tong_hop: 'accountant_general',
  ke_toan: 'accountant',
  branch_manager: 'manager',
  sales_manager: 'manager',
  truong_vp: 'manager',
  truong_van_phong: 'manager',
  quan_ly: 'manager',
  manager: 'manager',
  founder: 'founder'
});

const THONG_SO_2027_VALID_BRANCHES = new Set(['HQ', 'VPHN', 'VPĐN', 'VPPT', 'VPHCM', 'ONLINE']);

const THONG_SO_2027_VALID_KPI_GROUPS = new Set([
  'PENALTY_95',
  'KPI_PENALTY_95',
  'HARD_GATE_100',
  'NO_KPI',
  'REWARD_OVER_5PCT',
  'PENALTY_95_100',
  'REWARD_ONLY_NO_PENALTY',
  'KPI_ELIGIBILITY_GATE'
]);

const THONG_SO_2027_KPI_BONUS_5PCT_GROUPS = new Set([
  'PENALTY_95',
  'KPI_PENALTY_95',
  'HARD_GATE_100',
  'REWARD_OVER_5PCT',
  'PENALTY_95_100',
  'REWARD_ONLY_NO_PENALTY',
  'KPI_ELIGIBILITY_GATE'
]);

/**
 * M12 (Thẻ 36): Default exceed-KPI bonus percentage (+5% * (LN - KPI)) for KPI-bearing groups
 * when THONG_SO_HOA_HONG_2027 does not carry an explicit kpiBonusPct column.
 */
export function resolveDefaultKpiBonusPct(kpiGroup = '') {
  const g = String(kpiGroup || '').trim().toUpperCase();
  if (!g || g === 'NO_KPI') return 0;
  return THONG_SO_2027_KPI_BONUS_5PCT_GROUPS.has(g) ? 5 : 0;
}

const THONG_SO_2027_VALID_EXCEPTIONS = new Set([
  'NONE',
  'COMPANY_NET_PROFIT_1PCT',
  'BRANCH_MANAGER_2PCT',
  'MENTOR_BONUS',
  'NO_RETENTION',
  'PENDING_APPROVAL',
  'UNAPPROVED'
]);

const THONG_SO_2027_COLUMN_ALIASES = Object.freeze({
  staff_id: Object.freeze(['staff_id', 'staffid', 'ma_nv', 'manv', 'ma_nhan_vien', 'staff_code', 'staffcode', 'id_nv']),
  staff_name: Object.freeze(['staff_name', 'staffname', 'full_name', 'fullname', 'ho_ten', 'hoten', 'ho_va_ten', 'ten_nv', 'ten_nhan_vien', 'nhan_vien']),
  role: Object.freeze(['role', 'staff_role', 'staffrole', 'chuc_vu', 'chucvu', 'vai_tro', 'vaitro', 'vi_tri', 'vitri']),
  branch_code: Object.freeze(['branch_code', 'branchcode', 'branch', 'van_phong', 'vanphong', 'chi_nhanh', 'chinhanh', 'ma_vp', 'vp', 'office']),
  effective_from: Object.freeze(['effective_from', 'effectivefrom', 'hieu_luc_tu', 'tu_ngay', 'ngay_ap_dung', 'ap_dung_tu']),
  effective_to: Object.freeze(['effective_to', 'effectiveto', 'hieu_luc_den', 'den_ngay', 'ngay_het_han', 'ap_dung_den']),
  kpi_group: Object.freeze(['kpi_group', 'kpigroup', 'nhom_kpi', 'loai_kpi', 'che_do_kpi']),
  tier_rule_json: Object.freeze(['tier_rule_json', 'tierrulejson', 'tier_json', 'tierjson', 'tiers', 'profit_tiers', 'profittiers', 'bac_hoa_hong_json', 'bac_hoa_hong', 'quy_tac_bac_json']),
  flat_rate_pct: Object.freeze(['flat_rate_pct', 'flatratepct', 'base_rate_pct', 'baseratepct', 'rate_pct', 'ratepct', 'ty_le_co_dinh', 'ty_le_hh', 'ty_le_hoa_hong', 'muc_co_dinh']),
  retention_pct: Object.freeze(['retention_pct', 'retentionpct', 'year_end_retention_pct', 'yearendretentionpct', 'ty_le_giu_lai', 'giu_lai_pct', 'giu_lai']),
  exception_code: Object.freeze(['exception_code', 'exceptioncode', 'exception_type', 'exceptiontype', 'ma_ngoai_le', 'ngoai_le']),
  no_penalty_exception: Object.freeze(['no_penalty_exception', 'nopenaltyexception', 'mien_phat_kpi', 'khong_phat_kpi']),
  mentor_start_date: Object.freeze(['mentor_start_date', 'mentorstartdate', 'ngay_bat_dau_mentor', 'mentor_tu_ngay']),
  approved_by_accountant: Object.freeze(['approved_by_accountant', 'approvedbyaccountant', 'nguoi_duyet', 'ke_toan_duyet', 'duyet_boi'])
});

const THONG_SO_2027_ALIAS_TO_CANONICAL = (() => {
  const map = new Map();
  for (const [canon, aliases] of Object.entries(THONG_SO_2027_COLUMN_ALIASES)) {
    for (const a of aliases) map.set(a, canon);
  }
  return map;
})();

const THONG_SO_2027_META_CONTROL_KEYS = new Set(['approved', 'policyMissing', 'rowNumber', 'stableKey', 'webStaffUid']);

function parseBooleanCell(raw) {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return false;
  return s === 'true' || s === '1' || s === 'yes' || s === 'co' || s === 'có';
}

function foldSchemaColumnKey(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function isStrictIsoDate(raw) {
  const s = String(raw ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const yr = Number(m[1]);
  const mo = Number(m[2]);
  const dy = Number(m[3]);
  const d = new Date(Date.UTC(yr, mo - 1, dy));
  return d.getUTCFullYear() === yr && d.getUTCMonth() === mo - 1 && d.getUTCDate() === dy;
}

function parseStrictNumericCell(raw) {
  if (raw === null || raw === undefined) return { empty: true, ok: true, value: null };
  if (typeof raw === 'boolean') return { empty: false, ok: false, value: null };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { empty: false, ok: false, value: null };
    return { empty: false, ok: true, value: raw };
  }
  const s = String(raw).trim();
  if (!s) return { empty: true, ok: true, value: null };
  if (!/^-?\d+(?:[.,]\d+)?%?$/.test(s)) {
    return { empty: false, ok: false, value: null };
  }
  const num = Number(s.replace(/%$/, '').replace(',', '.'));
  if (!Number.isFinite(num)) return { empty: false, ok: false, value: null };
  return { empty: false, ok: true, value: num };
}

function parseStrictTierRuleJson(raw) {
  if (raw === null || raw === undefined) return { ok: true, tiers: [] };
  let parsed = raw;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return { ok: true, tiers: [] };
    try {
      parsed = JSON.parse(s);
    } catch {
      return { ok: false, tiers: [], errorCode: 'INVALID_TIER_RULE_JSON' };
    }
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, tiers: [], errorCode: 'INVALID_TIER_RULE_JSON' };
  }
  const tiers = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, tiers: [], errorCode: 'INVALID_TIER_RULE_JSON' };
    }
    const minRes = parseStrictNumericCell(item.minProfitVnd ?? item.min ?? item.minProfit);
    const maxRaw = item.maxProfitVnd ?? item.max ?? item.maxProfit;
    const maxRes = (maxRaw === null || maxRaw === undefined || maxRaw === '')
      ? { empty: true, ok: true, value: null }
      : parseStrictNumericCell(maxRaw);
    const rateRes = parseStrictNumericCell(item.ratePct ?? item.rate);

    if (
      minRes.empty || !minRes.ok || minRes.value < 0
      || !maxRes.ok || (maxRes.value !== null && maxRes.value <= minRes.value)
      || rateRes.empty || !rateRes.ok || rateRes.value <= 0 || rateRes.value > 100
    ) {
      return { ok: false, tiers: [], errorCode: 'INVALID_TIER_RULE_JSON' };
    }

    const customerSource = sanitizeOpsText(item.customerSource ?? item.source ?? '', 32);
    tiers.push({
      minProfitVnd: Math.round(minRes.value),
      maxProfitVnd: maxRes.value === null ? null : Math.round(maxRes.value),
      ratePct: rateRes.value,
      ...(customerSource ? { customerSource } : {}),
      label: sanitizeOpsText(item.label || `${rateRes.value}%`, 60)
    });
  }
  tiers.sort((a, b) => a.minProfitVnd - b.minProfitVnd);
  return { ok: true, tiers };
}

function dateRangesOverlap(aFrom, aTo, bFrom, bTo) {
  const startA = aFrom || '0000-01-01';
  const endA = aTo || '9999-12-31';
  const startB = bFrom || '0000-01-01';
  const endB = bTo || '9999-12-31';
  return startA <= endB && startB <= endA;
}

/**
 * Validate 11-column THONG_SO_HOA_HONG_2027 schema rows before importing into
 * private Firestore collection `ops_commission_policies_private`.
 *
 * Guarantees:
 *   - Accepts exact 11 canonical columns (and clean Vietnamese/camelCase aliases), ignoring 100% of free-text/notes columns.
 *   - Enforces canonical staffId (/^NV\d{3,}$/) & staffIdentityMapping guards (blocks NV024, historical codes, missing/conflicting email).
 *   - Rows with missing formula, empty rate, or unapproved status are kept as:
 *     ruleStatus = 'PENDING_FORMULA', ruleStatusLabel = 'Chờ công thức', effectiveRatePct = null (NEVER defaults to 0%!).
 */
export function validateThongSoHoaHong2027Rows(rows = [], { identityMappings = [] } = {}) {
  const input = Array.isArray(rows) ? rows : [];
  const mappings = Array.isArray(identityMappings) ? identityMappings : [];

  const validRows = [];
  const pendingFormulaRows = [];
  const rejectedRows = [];
  const errors = [];
  const ignoredFreeTextColumnsSet = new Set();
  const missingColumns = [];
  let schemaVariant = 'object_rows';

  let normalizedEntries = [];

  if (input.length > 0 && Array.isArray(input[0])) {
    const headerRow = input[0];
    const colIndexByCanonical = new Map();

    for (let c = 0; c < headerRow.length; c++) {
      const rawHeader = String(headerRow[c] ?? '').trim();
      if (!rawHeader) continue;
      const folded = foldSchemaColumnKey(rawHeader);
      const canon = THONG_SO_2027_ALIAS_TO_CANONICAL.get(folded);
      if (canon && !colIndexByCanonical.has(canon)) {
        colIndexByCanonical.set(canon, c);
      } else {
        ignoredFreeTextColumnsSet.add(rawHeader);
      }
    }

    const legacyMissing = THONG_SO_HOA_HONG_2027_COLUMNS.filter((col) => !colIndexByCanonical.has(col));
    const liveSheetMissing = THONG_SO_2027_LIVE_SCHEMA_CANONICAL_REQUIRED.filter((col) => !colIndexByCanonical.has(col));

    if (legacyMissing.length === 0) {
      schemaVariant = 'legacy_11';
    } else if (liveSheetMissing.length === 0) {
      schemaVariant = 'sheet_live_11';
    } else {
      schemaVariant = 'invalid';
      missingColumns.push(...legacyMissing);
      errors.push({
        rowNumber: 1,
        staffId: '',
        code: 'MISSING_REQUIRED_SCHEMA_COLUMNS',
        missingColumns: [...missingColumns],
        message: `Thieu cot bat buoc trong THONG_SO_HOA_HONG_2027: ${missingColumns.join(', ')}`
      });
    }

    for (let r = 1; r < input.length; r++) {
      const line = Array.isArray(input[r]) ? input[r] : [];
      const extracted = {};
      for (const col of THONG_SO_2027_ALL_FIELDS) {
        const idx = colIndexByCanonical.get(col);
        extracted[col] = idx !== undefined ? line[idx] : '';
      }
      normalizedEntries.push({ rowNumber: r + 1, fields: extracted, meta: {} });
    }
  } else {
    for (let idx = 0; idx < input.length; idx++) {
      const obj = input[idx];
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        const err = {
          rowNumber: idx + 1,
          staffId: '',
          code: 'INVALID_ROW_OBJECT',
          message: `Dong ${idx + 1} khong phai doi tuong du lieu hop le.`
        };
        errors.push(err);
        rejectedRows.push({ rowNumber: idx + 1, raw: obj, errors: [err] });
        continue;
      }
      const extracted = {};
      for (const col of THONG_SO_2027_ALL_FIELDS) extracted[col] = '';
      for (const [k, v] of Object.entries(obj)) {
        if (THONG_SO_2027_META_CONTROL_KEYS.has(k)) continue;
        const folded = foldSchemaColumnKey(k);
        const canon = THONG_SO_2027_ALIAS_TO_CANONICAL.get(folded);
        if (canon) {
          if (extracted[canon] === '' || extracted[canon] === null || extracted[canon] === undefined) {
            extracted[canon] = v;
          }
        } else {
          ignoredFreeTextColumnsSet.add(k);
        }
      }
      normalizedEntries.push({
        rowNumber: Number.isFinite(Number(obj.rowNumber)) ? Math.floor(Number(obj.rowNumber)) : (idx + 1),
        fields: extracted,
        meta: {
          approved: obj.approved,
          policyMissing: obj.policyMissing,
          stableKey: obj.stableKey || '',
          webStaffUid: obj.webStaffUid || ''
        }
      });
    }
  }

  const seenWindowsByStaff = new Map();

  for (const entry of normalizedEntries) {
    const f = entry.fields;
    const isAllEmpty = THONG_SO_2027_ALL_FIELDS.every(
      (col) => f[col] === '' || f[col] === null || f[col] === undefined
    );
    if (isAllEmpty) continue;

    const rowErrors = [];
    const rawStaffId = sanitizeOpsText(f.staff_id ?? '', 48).toUpperCase();
    const canonicalStaffId = normalizeCanonicalStaffId(rawStaffId);
    const staffNamePre = sanitizeOpsText(f.staff_name ?? '', 80);
    const isApprovedCompositeSplit = isFounderApprovedCompositeActiveSplit({
      staffId: rawStaffId,
      staffName: staffNamePre,
      fullName: staffNamePre,
      stableKey: entry.meta?.stableKey || '',
      webStaffUid: entry.meta?.webStaffUid || ''
    });
    let resolvedWebStaffUid = '';

    // 1. staff_id & identity mapping verification (allows Founder-approved NV024 active split for Thu Hien)
    if (!rawStaffId) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: '',
        code: 'MISSING_STAFF_ID',
        message: `Dong ${entry.rowNumber} thieu staff_id.`
      });
    } else if (isLockedHistoricalStaffId(rawStaffId, mappings) && !isApprovedCompositeSplit) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: rawStaffId,
        code: 'HISTORICAL_STAFF_ID_FORBIDDEN',
        message: `Ma lich su ${rawStaffId} da bi khoa cung, cam nap quy che hoa hong 2027.`
      });
    } else if (!isValidCanonicalStaffId(rawStaffId)) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: rawStaffId,
        code: MAPPING_CONFLICT_CODES.INVALID_STAFF_ID_FORMAT,
        message: `staff_id "${rawStaffId}" sai chuan /^NV\\d{3,}$/.`
      });
    } else if (isApprovedCompositeSplit) {
      const splitRule = HISTORICAL_COMPOSITE_SPLIT_RULES[canonicalStaffId];
      const activeSplitMapping = mappings.find(
        (m) => m && normalizeCanonicalStaffId(m.staffId || '') === canonicalStaffId
          && m.status === MAPPING_RECORD_STATUS.ACTIVE_VERIFIED
          && m.readOnlyHistory !== true
      );
      resolvedWebStaffUid = activeSplitMapping?.webStaffUid || splitRule?.approvedActiveWebStaffUid || '';
    } else if (mappings.length > 0) {
      const idCheck = resolveVerifiedStaffIdentity(canonicalStaffId, mappings);
      if (!idCheck.ok) {
        rowErrors.push({
          rowNumber: entry.rowNumber,
          staffId: canonicalStaffId,
          code: idCheck.reasonCode,
          message: `staff_id ${canonicalStaffId} khong dat kiem dinh danh tinh (${idCheck.reasonCode}).`
        });
      } else {
        resolvedWebStaffUid = idCheck.webStaffUid;
      }
    }

    // 2. staff_name
    const staffName = staffNamePre || canonicalStaffId || rawStaffId;

    // 3. role (supports live Sheet role aliases while still blocking invalid roles such as 'ctv')
    const rawRole = sanitizeOpsText(f.role ?? '', 40).toLowerCase();
    const foldedRoleKey = foldSchemaColumnKey(rawRole);
    const mappedRole = THONG_SO_2027_ROLE_ALIASES[foldedRoleKey] || rawRole;
    const role = mappedRole || 'sales';
    if (!THONG_SO_2027_VALID_ROLES.has(role)) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: canonicalStaffId || rawStaffId,
        code: 'INVALID_POLICY_ROLE',
        message: `Vai tro "${rawRole}" khong hop le trong THONG_SO_HOA_HONG_2027.`
      });
    }

    // 4. branch_code
    const rawBranch = sanitizeOpsText(f.branch_code ?? '', 40);
    const branchCode = rawBranch ? formatCanonicalBranchCode(rawBranch) : '';
    if (rawBranch && !THONG_SO_2027_VALID_BRANCHES.has(branchCode)) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: canonicalStaffId || rawStaffId,
        code: 'INVALID_BRANCH_CODE',
        message: `Ma van phong "${rawBranch}" khong hop le.`
      });
    }

    // 5. effective_from & effective_to
    const rawFrom = sanitizeOpsText(f.effective_from ?? '', 20);
    const effectiveFrom = rawFrom || '2027-01-01';
    if (rawFrom && !isStrictIsoDate(rawFrom)) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: canonicalStaffId || rawStaffId,
        code: 'INVALID_EFFECTIVE_FROM',
        message: `effective_from "${rawFrom}" phai theo dinh dang YYYY-MM-DD.`
      });
    }
    const rawTo = sanitizeOpsText(f.effective_to ?? '', 20);
    const effectiveTo = rawTo;
    if (rawTo && !isStrictIsoDate(rawTo)) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: canonicalStaffId || rawStaffId,
        code: 'INVALID_EFFECTIVE_TO',
        message: `effective_to "${rawTo}" phai theo dinh dang YYYY-MM-DD.`
      });
    } else if (isStrictIsoDate(effectiveFrom) && rawTo && rawTo < effectiveFrom) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: canonicalStaffId || rawStaffId,
        code: 'EFFECTIVE_RANGE_INVERTED',
        message: `effective_to (${rawTo}) nho hon effective_from (${effectiveFrom}).`
      });
    }

    // 6. kpi_group
    const rawKpiGroup = sanitizeOpsText(f.kpi_group ?? '', 40).toUpperCase();
    if (rawKpiGroup && !THONG_SO_2027_VALID_KPI_GROUPS.has(rawKpiGroup)) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: canonicalStaffId || rawStaffId,
        code: 'INVALID_KPI_GROUP',
        message: `kpi_group "${rawKpiGroup}" khong thuoc danh muc hop le.`
      });
    }
    const kpiGroup = rawKpiGroup || null;

    // 7. tier_rule_json
    const tierParse = parseStrictTierRuleJson(f.tier_rule_json);
    if (!tierParse.ok) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: canonicalStaffId || rawStaffId,
        code: tierParse.errorCode || 'INVALID_TIER_RULE_JSON',
        message: `tier_rule_json tai dong ${entry.rowNumber} khong hop le.`
      });
    }
    const tiers = tierParse.ok ? tierParse.tiers : [];

    // 8. flat_rate_pct (NEVER defaults empty/0 to 0%!)
    const flatRes = parseStrictNumericCell(f.flat_rate_pct);
    let flatRatePct = null;
    if (!flatRes.ok) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: canonicalStaffId || rawStaffId,
        code: 'INVALID_FLAT_RATE_PCT',
        message: `flat_rate_pct "${String(f.flat_rate_pct)}" khong phai so hop le (cam doc van ban tu do).`
      });
    } else if (!flatRes.empty) {
      if (flatRes.value < 0 || flatRes.value > 100) {
        rowErrors.push({
          rowNumber: entry.rowNumber,
          staffId: canonicalStaffId || rawStaffId,
          code: 'INVALID_FLAT_RATE_PCT',
          message: `flat_rate_pct (${flatRes.value}) ngoai khoang cho phep (0..100].`
        });
      } else if (flatRes.value > 0) {
        flatRatePct = flatRes.value;
      }
    }

    // 9. retention_pct
    const retRes = parseStrictNumericCell(f.retention_pct);
    let retentionPct = 0;
    if (!retRes.ok || (!retRes.empty && (retRes.value < 0 || retRes.value > 100))) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: canonicalStaffId || rawStaffId,
        code: 'INVALID_RETENTION_PCT',
        message: `retention_pct "${String(f.retention_pct)}" ngoai khoang [0..100].`
      });
    } else if (!retRes.empty) {
      retentionPct = retRes.value;
    }

    // 10. exception_code
    const rawException = sanitizeOpsText(f.exception_code ?? '', 48).toUpperCase();
    const exceptionCode = rawException || 'NONE';
    if (!THONG_SO_2027_VALID_EXCEPTIONS.has(exceptionCode)) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: canonicalStaffId || rawStaffId,
        code: 'INVALID_EXCEPTION_CODE',
        message: `exception_code "${rawException}" khong thuoc danh muc hop le.`
      });
    }

    // 11. Overlap check for same staff_id
    if (canonicalStaffId && rowErrors.length === 0) {
      const priorWindows = seenWindowsByStaff.get(canonicalStaffId) || [];
      if (priorWindows.some((w) => dateRangesOverlap(w.from, w.to, effectiveFrom, effectiveTo))) {
        rowErrors.push({
          rowNumber: entry.rowNumber,
          staffId: canonicalStaffId,
          code: 'DUPLICATE_STAFF_POLICY_WINDOW',
          message: `Trung khoang hieu luc quy che hoa hong cua ${canonicalStaffId}.`
        });
      } else {
        priorWindows.push({ from: effectiveFrom, to: effectiveTo });
        seenWindowsByStaff.set(canonicalStaffId, priorWindows);
      }
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      rejectedRows.push({
        rowNumber: entry.rowNumber,
        staffId: canonicalStaffId || rawStaffId,
        errors: rowErrors
      });
      continue;
    }

    const isUnapproved = entry.meta.approved === false
      || entry.meta.policyMissing === true
      || exceptionCode === 'PENDING_APPROVAL'
      || exceptionCode === 'UNAPPROVED';
    const hasFormula = tiers.length > 0
      || (flatRatePct !== null && flatRatePct > 0)
      || exceptionCode === 'COMPANY_NET_PROFIT_1PCT';
    const isReady = !isUnapproved && hasFormula;

    const effectiveRatePct = isReady
      ? (flatRatePct !== null && flatRatePct > 0
        ? flatRatePct
        : (tiers.length > 0 ? tiers[0].ratePct : 1))
      : null;

    const noPenaltyException = parseBooleanCell(f.no_penalty_exception);
    const rawMentorStart = sanitizeOpsText(f.mentor_start_date ?? '', 20);
    const mentorStartDate = rawMentorStart && isStrictIsoDate(rawMentorStart) ? rawMentorStart : '';
    const approvedByAccountant = sanitizeOpsText(f.approved_by_accountant ?? '', 120);
    const kpiBonusPct = resolveDefaultKpiBonusPct(kpiGroup);
    const isBranchManager = role === 'manager'
      || role === 'branch_manager'
      || exceptionCode === 'BRANCH_MANAGER_2PCT'
      || canonicalStaffId === 'NV013';

    const normalizedRow = {
      rowNumber: entry.rowNumber,
      targetCollection: THONG_SO_HOA_HONG_2027_TARGET_COLLECTION,
      schemaVariant,
      staffId: canonicalStaffId,
      staff_id: canonicalStaffId,
      webStaffUid: resolvedWebStaffUid,
      ...(isApprovedCompositeSplit ? { isApprovedCompositeSplit: true } : {}),
      staffName,
      staff_name: staffName,
      fullName: staffName,
      role,
      branchCode,
      branch_code: branchCode,
      branch: branchCode,
      effectiveFrom,
      effective_from: effectiveFrom,
      effectiveTo,
      effective_to: effectiveTo,
      kpiGroup,
      kpi_group: kpiGroup,
      kpiBonusPct,
      noPenaltyException,
      isBranchManager,
      ...(isBranchManager ? { branchManagerBonusPct: 2, branchManagerMinHeadcount: 6 } : {}),
      mentorStartDate,
      approvedByAccountant,
      tiers,
      tier_rule_json: tiers.length > 0 ? JSON.stringify(tiers) : '',
      tierJson: tiers.length > 0 ? JSON.stringify(tiers) : '',
      flatRatePct: isReady ? flatRatePct : null,
      flat_rate_pct: isReady ? flatRatePct : null,
      effectiveRatePct,
      retentionPct,
      retention_pct: retentionPct,
      retentionEnabled: retentionPct > 0,
      exceptionCode,
      exception_code: exceptionCode,
      exceptionType: exceptionCode === 'COMPANY_NET_PROFIT_1PCT'
        ? 'COMPANY_NET_PROFIT_1PCT'
        : (exceptionCode === 'BRANCH_MANAGER_2PCT' ? 'BRANCH_MANAGER_2PCT' : 'NONE'),
      policyMissing: !isReady,
      ruleStatus: isReady ? 'READY' : 'PENDING_FORMULA',
      ruleStatusLabel: isReady ? 'Sẵn sàng chốt' : 'Chờ công thức'
    };

    if (isReady) {
      validRows.push(normalizedRow);
    } else {
      pendingFormulaRows.push(normalizedRow);
    }
  }

  return {
    ok: errors.length === 0,
    targetCollection: THONG_SO_HOA_HONG_2027_TARGET_COLLECTION,
    schemaVariant,
    schemaColumns: schemaVariant === 'sheet_live_11'
      ? [...THONG_SO_HOA_HONG_2027_LIVE_SHEET_COLUMNS]
      : [...THONG_SO_HOA_HONG_2027_COLUMNS],
    missingColumns,
    ignoredFreeTextColumns: Array.from(ignoredFreeTextColumnsSet),
    validCount: validRows.length,
    pendingFormulaCount: pendingFormulaRows.length,
    errorCount: errors.length,
    validRows,
    pendingFormulaRows,
    rejectedRows,
    errors
  };
}

/**
 * v6.11.62 (Thẻ 35 M35.14): Zero-Wipe retentionPct merge guard (Q5=B / SD-06).
 * When an existing Web/Firestore policy has `retentionPct > 0` (e.g. 5%) and incoming Sheet col J is `0`,
 * preserves the existing retentionPct and attaches a reconciliation warning for Lan Anh & Founder.
 */
export function mergeCommissionPolicyPreservingRetention(existingPolicy = null, incomingPolicy = {}) {
  const prevRet = Number(existingPolicy?.retentionPct ?? existingPolicy?.retention_pct ?? 0);
  const nextRet = Number(incomingPolicy?.retentionPct ?? incomingPolicy?.retention_pct ?? 0);
  if (Number.isFinite(prevRet) && prevRet > 0 && (!Number.isFinite(nextRet) || nextRet === 0)) {
    return {
      ...incomingPolicy,
      retentionPct: prevRet,
      retention_pct: prevRet,
      retentionEnabled: true,
      retentionConflictWarning: true,
      sheetRetentionPct: 0,
      retentionPreservedFromExisting: prevRet
    };
  }
  return {
    ...incomingPolicy,
    retentionConflictWarning: false
  };
}

/**
 * v6.11.62 (Thẻ 35 M35.14): Direct Edge read-through of tab `THONG_SO_HOA_HONG_2027` (gid=837785818)
 * from Google Sheet `1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0` using Service Account Bearer token.
 */
export async function readThongSoHoaHong2027FromSheet({
  googleToken = '',
  fetcher = fetch,
  sheetId = COMMISSION_POLICY_SHEET_ID,
  tabName = THONG_SO_HOA_HONG_2027_TAB_NAME,
  range = THONG_SO_HOA_HONG_2027_SHEET_READ_RANGE,
  identityMappings = []
} = {}) {
  const resolvedSheetId = String(sheetId || COMMISSION_POLICY_SHEET_ID).trim();
  const resolvedTab = String(tabName || THONG_SO_HOA_HONG_2027_TAB_NAME).trim();
  const resolvedRange = String(range || THONG_SO_HOA_HONG_2027_SHEET_READ_RANGE).trim();
  if (!googleToken) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: 'COMMISSION_SHEET_TOKEN_UNAVAILABLE',
      sheetId: resolvedSheetId,
      tabName: resolvedTab,
      tabGid: THONG_SO_HOA_HONG_2027_TAB_GID,
      range: resolvedRange
    };
  }
  const fullRange = `'${resolvedTab.replace(/'/g, "''")}'!${resolvedRange}`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(resolvedSheetId)}/values/${encodeURIComponent(fullRange)}?valueRenderOption=UNFORMATTED_VALUE`;
  const res = await fetcher(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${googleToken}`,
      Accept: 'application/json'
    }
  });
  if (!res || !res.ok) {
    const httpStatus = Number(res?.status) || 0;
    return {
      ok: false,
      httpStatus,
      errorCode: `COMMISSION_SHEET_HTTP_${httpStatus}`,
      sheetId: resolvedSheetId,
      tabName: resolvedTab,
      tabGid: THONG_SO_HOA_HONG_2027_TAB_GID,
      range: resolvedRange
    };
  }
  const json = await res.json().catch(() => ({}));
  const values = Array.isArray(json?.values) ? json.values : [];
  const validation = validateThongSoHoaHong2027Rows(values, { identityMappings });
  return {
    ok: validation.ok,
    httpStatus: 200,
    sheetId: resolvedSheetId,
    tabName: resolvedTab,
    tabGid: THONG_SO_HOA_HONG_2027_TAB_GID,
    range: resolvedRange,
    schemaVariant: validation.schemaVariant,
    rawRowCount: Math.max(0, values.length - 1),
    fetchedAt: new Date().toISOString(),
    validation,
    validRows: validation.validRows,
    pendingFormulaRows: validation.pendingFormulaRows,
    rejectedRows: validation.rejectedRows,
    errors: validation.errors
  };
}

/**
 * Deterministic idempotency key for 2-way Web -> Sheet sync on '_WEB_KPI_SYNC_2027':
 *   "${ym}::${staffId}::${branchCode || 'ALL'}"
 */
export function buildWebKpiSyncIdempotencyKey({ periodYm = '', staffId = '', branchCode = '' } = {}) {
  const ym = normalizePeriodYm(periodYm);
  const sid = sanitizeOpsText(staffId, 24).toUpperCase();
  if (!ym || !sid) return '';
  const branch = formatCanonicalBranchCode(branchCode) || sanitizeOpsText(branchCode, 24).toUpperCase() || 'ALL';
  return `${ym}::${sid}::${branch}`;
}

function columnLettersToNumber(letters) {
  let num = 0;
  const up = String(letters || '').toUpperCase();
  for (let i = 0; i < up.length; i++) {
    num = num * 26 + (up.charCodeAt(i) - 64);
  }
  return num;
}

function extractColumnsFromRangeOrList(targetColumns = [], targetRange = '', forbiddenColumnsTouched = [], rows = []) {
  const touched = new Set();
  const addCol = (c) => {
    const clean = String(c || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
    if (clean) touched.add(clean);
  };

  for (const c of (Array.isArray(targetColumns) ? targetColumns : [])) addCol(c);
  for (const c of (Array.isArray(forbiddenColumnsTouched) ? forbiddenColumnsTouched : [])) addCol(c);
  for (const r of (Array.isArray(rows) ? rows : [])) {
    if (r && typeof r === 'object' && r.targetColumn) addCol(r.targetColumn);
  }

  if (targetRange && typeof targetRange === 'string') {
    const cleanRange = targetRange.includes('!') ? targetRange.split('!').pop() : targetRange;
    const m = /^([A-Z]+)\d*(?::([A-Z]+)\d*)?$/i.exec(String(cleanRange || '').trim());
    if (m) {
      const startCol = columnLettersToNumber(m[1]);
      const endCol = m[2] ? columnLettersToNumber(m[2]) : startCol;
      const lo = Math.min(startCol, endCol);
      const hi = Math.max(startCol, endCol);
      for (const fCol of FORBIDDEN_CASHFLOW_MUTATION_COLS) {
        const fNum = columnLettersToNumber(fCol);
        if (fNum >= lo && fNum <= hi) touched.add(fCol);
      }
    }
  }

  return Array.from(touched).filter((c) => FORBIDDEN_CASHFLOW_MUTATION_COLS.includes(c));
}

function rowContainsFormulaString(row) {
  if (!row || typeof row !== 'object') return false;
  for (const val of Object.values(row)) {
    if (typeof val === 'string' && val.trim().startsWith('=')) return true;
  }
  return false;
}

/**
 * Wraps buildWebKpiSyncDryRunPlan with:
 *   - Mandatory 2 sync output columns: eligibleProfitVnd & approvedCommissionVnd (null if PENDING_FORMULA)
 *   - Deterministic idempotencyKey ("${ym}::${staffId}::${branchCode || 'ALL'}") anti-duplicate guard
 *   - Dual Fail-Closed write gate: canWrite === true ONLY when
 *     writeEnabled === true && commission2027LiveEnabled === true
 *     && tabName === '_WEB_KPI_SYNC_2027' && periodYm >= '2027-01'
 *     && noFormulaCells && noForbiddenCols(F:I).
 */
export function buildIdempotentWebKpiSyncPayload({
  periodYm = '',
  rows = [],
  existingSyncedKeys = [],
  writeEnabled = false,
  commission2027LiveEnabled = false,
  tabName = WEB_KPI_SYNC_TAB_NAME,
  existingTargetSampleRows = [],
  targetColumns = [],
  targetRange = '',
  forbiddenColumnsTouched = []
} = {}) {
  const baseDryRunPlan = buildWebKpiSyncDryRunPlan({
    periodYm,
    rows,
    writeEnabled,
    tabName,
    existingTargetSampleRows
  });

  const ym = baseDryRunPlan.periodYm;
  const cleanTab = baseDryRunPlan.targetTabName;
  const hardBlockedReasons = baseDryRunPlan.blockedReasons.filter((b) => b !== 'EXT_03_WRITE_LOCKED_DRY_RUN');

  const inputRows = Array.isArray(rows) ? rows : [];
  for (let i = 0; i < inputRows.length; i++) {
    if (rowContainsFormulaString(inputRows[i])) {
      hardBlockedReasons.push(`FORMULA_CELL_DETECTED_PAYLOAD_R${i + 1}`);
      break;
    }
  }

  const forbiddenColsHit = extractColumnsFromRangeOrList(
    targetColumns,
    targetRange,
    forbiddenColumnsTouched,
    inputRows
  );
  if (forbiddenColsHit.length > 0) {
    hardBlockedReasons.push(`FORBIDDEN_COLUMNS_F_TO_I:${forbiddenColsHit.join(',')}`);
  }

  const blockedReasons = [...hardBlockedReasons];
  if (writeEnabled !== true) {
    blockedReasons.push('EXT_KPI2027_WRITE_LOCKED_DRY_RUN');
  }
  if (commission2027LiveEnabled !== true) {
    blockedReasons.push('COMMISSION_2027_LIVE_LOCKED');
  }

  const syncedKeySet = new Set(
    (existingSyncedKeys instanceof Set ? Array.from(existingSyncedKeys) : (Array.isArray(existingSyncedKeys) ? existingSyncedKeys : []))
      .map((k) => String(k || '').trim())
      .filter(Boolean)
  );
  const seenInBatch = new Set();

  const allRows = [];
  const newRows = [];
  const skippedDuplicateKeys = [];

  for (const row of inputRows) {
    if (!row || typeof row !== 'object') continue;
    const staffId = sanitizeOpsText(row.staffId || '', 24).toUpperCase();
    if (!staffId) continue;
    const branchCode = formatCanonicalBranchCode(row.branchCode || row.branch || '') || sanitizeOpsText(row.branch || '', 24).toUpperCase();
    const idempotencyKey = buildWebKpiSyncIdempotencyKey({ periodYm: ym, staffId, branchCode });

    const isPendingFormula = row.ruleStatus === 'PENDING_FORMULA'
      || row.statusCode === 'PENDING_FORMULA'
      || row.policyMissing === true
      || row.approvedCommissionVnd === null
      || row.approvedCommissionVnd === undefined
      || row.approvedCommissionVnd === '';

    const approvedCommissionVnd = isPendingFormula
      ? null
      : (Number.isFinite(Number(row.approvedCommissionVnd))
        ? Math.max(0, Math.round(Number(row.approvedCommissionVnd)))
        : null);

    const ruleStatus = approvedCommissionVnd === null ? 'PENDING_FORMULA' : (row.ruleStatus || 'READY');
    const ruleStatusLabel = approvedCommissionVnd === null ? 'Chờ công thức' : (row.ruleStatusLabel || 'Sẵn sàng chốt');

    const normalized = {
      idempotencyKey,
      periodYm: ym,
      staffId,
      staffName: sanitizeOpsText(row.staffName || staffId, 80),
      branchCode: branchCode || 'ALL',
      kpiTargetVnd: row.kpiTargetVnd === null || row.kpiTargetVnd === undefined
        ? null
        : Math.max(0, Math.round(Number(row.kpiTargetVnd) || 0)),
      eligibleProfitVnd: Math.max(0, Math.round(Number(row.eligibleProfitVnd ?? row.orderProfitVnd ?? 0) || 0)),
      approvedCommissionVnd,
      ruleStatus,
      ruleStatusLabel,
      kpiPct: Number.isFinite(Number(row.kpiPct)) ? Number(Number(row.kpiPct).toFixed(2)) : null
    };

    allRows.push(normalized);

    if (!idempotencyKey || syncedKeySet.has(idempotencyKey) || seenInBatch.has(idempotencyKey)) {
      if (idempotencyKey) skippedDuplicateKeys.push(idempotencyKey);
    } else {
      seenInBatch.add(idempotencyKey);
      newRows.push(normalized);
    }
  }

  const nextSyncedKeys = Array.from(new Set([...syncedKeySet, ...newRows.map((r) => r.idempotencyKey)]));

  const canWrite = writeEnabled === true
    && commission2027LiveEnabled === true
    && cleanTab === WEB_KPI_SYNC_TAB_NAME
    && shouldUseCashflowKpiSource(ym)
    && hardBlockedReasons.length === 0;

  return {
    ok: hardBlockedReasons.length === 0,
    dryRun: !canWrite,
    canWrite,
    writeEnabled: writeEnabled === true,
    commission2027LiveEnabled: commission2027LiveEnabled === true,
    sheetId: CASHFLOW_2026_2027_SHEET_ID,
    targetTabName: cleanTab,
    periodYm: ym,
    // Keep ['F','G','H','I'] for legacy v6.11.0 dry_run_kpi_sheet_sync contract (tests/v6110_t26_m03_kpi_reports [TC05]);
    // extractColumnsFromRangeOrList still hard-blocks all 21 columns F..Z via FORBIDDEN_CASHFLOW_MUTATION_COLS.
    protectedColumns: ['F', 'G', 'H', 'I'],
    protectedColumnsAll: [...FORBIDDEN_CASHFLOW_MUTATION_COLS],
    blockedReasons,
    rowCount: allRows.length,
    newRowCount: newRows.length,
    dedupedCount: skippedDuplicateKeys.length,
    newRows,
    skippedDuplicateKeys,
    nextSyncedKeys,
    previewRows: allRows,
    baseDryRunPlan
  };
}

/**
 * Runs the 10-case 100% Mock Edge-Case Acceptance Matrix Report for T27-M02 (ZERO real DB/PII):
 *   1. KPI 95% (penalty/unmet gate) vs 100% (qualified/reward)
 *   2. Tier 100,000,000 VND inclusive boundary (>= 100M)
 *   3. Retroactive catch-up & locked-period immutability
 *   4. Mentor bonus exact conditions (> 6M strict, yr1 10%, yr2 5%, >= 24m 0%)
 *   5. 5% year-end retention + separate QR Tingee reward line (0% retention)
 *   6. Excluded orders: MISSING_NET, underpaid (isFullyPaid=false), cancelled
 *   7. Identity Conflict Guard: NV024 historical lock, 4 Cashflow aliases, invalid ID, missing/duplicate email
 *   8. Missing policy -> 'Chờ công thức' (PENDING_FORMULA, null, NEVER 0%)
 *   9. 5-Role RBAC matrix (Founder, Manager, Sales, Payment Accountant NV007, Tax NV006/Product/CTV)
 *  10. 2-way sync _WEB_KPI_SYNC_2027 (Sheet -> Web preserving 2026 & F:I + idempotent Web -> Sheet locked dry-run)
 */
export function runCommission2027MockAcceptanceMatrix({
  computeCommission2027Engine,
  resolveCommissionRbacRole
} = {}) {
  if (typeof computeCommission2027Engine !== 'function' || typeof resolveCommissionRbacRole !== 'function') {
    return {
      ok: false,
      error: 'MISSING_ENGINE_DEPENDENCIES',
      mockDataOnly: true,
      commission2027LiveEnabled: false,
      writeEnabled: false,
      totalCases: 0,
      passedCases: 0,
      failedCases: 1,
      cases: []
    };
  }

  const fixtures = buildDefaultT27HistoricalLockFixtures();
  const cases = [];

  const recordCase = (id, key, title, checks, details = {}) => {
    const passed = checks.every((c) => c.passed === true);
    cases.push({
      id,
      key,
      title,
      passed,
      assertions: checks,
      details
    });
  };

  // Case 1: KPI 95% (penalty / gate unmet) vs 100% (qualified / exceed bonus)
  {
    const res = computeCommission2027Engine({
      dataEnv: 'pilot',
      mode: 'simulation',
      commission2027LiveEnabled: false,
      payoutPeriod: '2027-01',
      rules: [
        { staffId: 'NV016', staffName: 'Mock Sales 16', role: 'sales', branch: 'VPĐN', kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000, kpiBonusPct: 5, flatRatePct: 20, retentionEnabled: false },
        { staffId: 'NV017', staffName: 'Mock Sales 17', role: 'sales', branch: 'VPĐN', kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000, kpiBonusPct: 5, flatRatePct: 20, retentionEnabled: false },
        { staffId: 'NV018', staffName: 'Mock Sales 18', role: 'sales', branch: 'VPĐN', kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000, kpiBonusPct: 5, flatRatePct: 20, retentionEnabled: false },
        { staffId: 'NV021', staffName: 'Mock Sales 21', role: 'sales', branch: 'VPPT', kpiGroup: 'HARD_GATE_100', kpiTargetVnd: 100000000, flatRatePct: 20, retentionEnabled: false },
        { staffId: 'NV022', staffName: 'Mock Sales 22', role: 'sales', branch: 'VPPT', kpiGroup: 'HARD_GATE_100', kpiTargetVnd: 100000000, flatRatePct: 20, retentionEnabled: false }
      ],
      orders: [
        { staffId: 'NV016', bookingDate: '2027-01-05', eligibleDate: '2027-01-12', isFullyPaid: true, orderProfitVnd: 94000000 },
        { staffId: 'NV017', bookingDate: '2027-01-05', eligibleDate: '2027-01-12', isFullyPaid: true, orderProfitVnd: 95000000 },
        { staffId: 'NV018', bookingDate: '2027-01-05', eligibleDate: '2027-01-12', isFullyPaid: true, orderProfitVnd: 110000000 },
        { staffId: 'NV021', bookingDate: '2027-01-05', eligibleDate: '2027-01-12', isFullyPaid: true, orderProfitVnd: 95000000 },
        { staffId: 'NV022', bookingDate: '2027-01-05', eligibleDate: '2027-01-12', isFullyPaid: true, orderProfitVnd: 100000000 }
      ]
    });
    const r16 = res.rows.find((r) => r.staffId === 'NV016');
    const r17 = res.rows.find((r) => r.staffId === 'NV017');
    const r18 = res.rows.find((r) => r.staffId === 'NV018');
    const r21 = res.rows.find((r) => r.staffId === 'NV021');
    const r22 = res.rows.find((r) => r.staffId === 'NV022');
    recordCase(1, 'kpi_95_vs_100', 'KPI 95% (vung giu phat / chua dat 100%) vs 100% (dat moc / thuong vuot)', [
      { label: 'PENALTY_95 at 94% incurs 5% shortfall penalty = 50,000', passed: r16?.kpiPenaltyVnd === 50000 },
      { label: 'PENALTY_95 at exact 95% incurs 0 penalty', passed: r17?.kpiPenaltyVnd === 0 },
      { label: 'PENALTY_95 at 110% earns +5% exceed bonus = 500,000', passed: r18?.kpiBonusVnd === 500000 },
      { label: 'HARD_GATE_100 at 95% blocks current base commission (0)', passed: r21?.kpiGatePassed === false && r21?.baseCommissionVnd === 0 && r21?.statusCode === 'KPI_GATE_UNMET' },
      { label: 'HARD_GATE_100 at exact 100% qualifies full commission (20,000,000)', passed: r22?.kpiGatePassed === true && r22?.baseCommissionVnd === 20000000 && r22?.statusCode === 'READY' }
    ], { nv016Penalty: r16?.kpiPenaltyVnd, nv017Penalty: r17?.kpiPenaltyVnd, nv018Bonus: r18?.kpiBonusVnd, nv021Base: r21?.baseCommissionVnd, nv022Base: r22?.baseCommissionVnd });
  }

  // Case 2: Tier 100,000,000 VND inclusive boundary (>= 100M)
  {
    const tierRule = [
      { minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20, label: '<100tr (20%)' },
      { minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25, label: '>=100tr (25%)' }
    ];
    const res = computeCommission2027Engine({
      dataEnv: 'pilot',
      payoutPeriod: '2027-01',
      rules: [
        { staffId: 'NV019', role: 'sales', branch: 'VPHN', tiers: tierRule, retentionEnabled: false },
        { staffId: 'NV020', role: 'sales', branch: 'VPHN', tiers: tierRule, retentionEnabled: false }
      ],
      orders: [
        { staffId: 'NV019', bookingDate: '2027-01-05', eligibleDate: '2027-01-12', isFullyPaid: true, orderProfitVnd: 99999999 },
        { staffId: 'NV020', bookingDate: '2027-01-05', eligibleDate: '2027-01-12', isFullyPaid: true, orderProfitVnd: 100000000 }
      ]
    });
    const rBelow = res.rows.find((r) => r.staffId === 'NV019');
    const rExact = res.rows.find((r) => r.staffId === 'NV020');
    recordCase(2, 'tier_100m_inclusive_boundary', 'Bac 100.000.000d can bao gom (>= 100tr ap 25% toan phan)', [
      { label: '99,999,999 VND stays in <100M tier (20%)', passed: rBelow?.tierRatePct === 20 && rBelow?.baseCommissionVnd === Math.round(99999999 * 0.2) },
      { label: 'Exact 100,000,000 VND enters >=100M inclusive tier (25% = 25,000,000)', passed: rExact?.tierRatePct === 25 && rExact?.baseCommissionVnd === 25000000 }
    ], { belowRate: rBelow?.tierRatePct, exactRate: rExact?.tierRatePct, exactCommission: rExact?.baseCommissionVnd });
  }

  // Case 3: Retroactive catch-up & locked-period adjustment immutability
  {
    const nv19Rule = {
      staffId: 'NV019',
      role: 'sales',
      branch: 'VPHN',
      tiers: [
        { minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20 },
        { minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25 }
      ],
      retentionEnabled: false
    };
    const w1 = computeCommission2027Engine({
      payoutPeriod: '2027-01',
      rules: [nv19Rule],
      orders: [{ staffId: 'NV019', orderCode: 'MOCK-R1', bookingDate: '2027-01-05', eligibleDate: '2027-01-15', isFullyPaid: true, orderProfitVnd: 80000000 }]
    });
    const w2 = computeCommission2027Engine({
      payoutPeriod: '2027-02',
      rules: [nv19Rule],
      bookingMonthLedger: w1.nextBookingMonthLedger,
      orders: [
        { staffId: 'NV019', orderCode: 'MOCK-R2', bookingDate: '2027-01-25', eligibleDate: '2027-02-05', isFullyPaid: true, orderProfitVnd: 25000000 },
        { staffId: 'NV019', orderCode: 'MOCK-CANCEL-LOCKED', bookingDate: '2027-01-10', cancelledAfterLock: true, wasLockedInClosedPeriod: true, previouslyPaidCommissionVnd: 1500000 }
      ]
    });
    const rW1 = w1.rows[0];
    const rW2 = w2.rows[0];
    const adj = w2.adjustments[0];
    recordCase(3, 'retroactive_catchup_and_locked_period', 'Truy linh vuot bac 80tr -> 105tr & dieu chinh don huy ky da khoa', [
      { label: 'Wave 1 (80M) pays 20% = 16,000,000', passed: rW1?.baseCommissionVnd === 16000000 },
      { label: 'Wave 2 (+25M -> 105M @ 25%) retroactive delta = 10,250,000 (0 double count)', passed: rW2?.retroactiveAdjustmentVnd === 10250000 && (rW1.baseCommissionVnd + rW2.retroactiveAdjustmentVnd === 26250000) },
      { label: 'Locked-period cancellation creates PENDING_APPROVAL adjustment leaving closed period untouched', passed: w2.adjustments.length === 1 && adj?.status === 'PENDING_APPROVAL' && adj?.lockedPeriodUntouched === true }
    ], { wave1Vnd: rW1?.baseCommissionVnd, wave2RetroVnd: rW2?.retroactiveAdjustmentVnd, adjustmentCount: w2.adjustments.length });
  }

  // Case 4: Mentor bonus strict > 6,000,000 VND (yr1 10%, yr2 5%, >= 24m 0%)
  {
    const res = computeCommission2027Engine({
      payoutPeriod: '2027-03',
      rules: [
        { staffId: 'NV016', role: 'sales', branch: 'VPĐN', flatRatePct: 20, retentionEnabled: false },
        { staffId: 'NV031', role: 'sales', branch: 'VPĐN', flatRatePct: 15, retentionEnabled: false },
        { staffId: 'NV032', role: 'sales', branch: 'VPĐN', flatRatePct: 15, retentionEnabled: false },
        { staffId: 'NV033', role: 'sales', branch: 'VPĐN', flatRatePct: 15, retentionEnabled: false },
        { staffId: 'NV034', role: 'sales', branch: 'VPĐN', flatRatePct: 15, retentionEnabled: false }
      ],
      mentorshipPairs: [
        { mentorStaffId: 'NV016', menteeStaffId: 'NV031', startDate: '2027-01-01' }, // exact 6M -> 0
        { mentorStaffId: 'NV016', menteeStaffId: 'NV032', startDate: '2027-01-01' }, // yr1 (2m) 10M -> 10% = 1M
        { mentorStaffId: 'NV016', menteeStaffId: 'NV033', startDate: '2026-01-01' }, // yr2 (14m) 10M -> 5% = 500k
        { mentorStaffId: 'NV016', menteeStaffId: 'NV034', startDate: '2025-01-01' }  // >=24m (26m) 10M -> 0
      ],
      orders: [
        { staffId: 'NV031', bookingDate: '2027-03-02', eligibleDate: '2027-03-10', isFullyPaid: true, orderProfitVnd: 6000000 },
        { staffId: 'NV032', bookingDate: '2027-03-02', eligibleDate: '2027-03-10', isFullyPaid: true, orderProfitVnd: 10000000 },
        { staffId: 'NV033', bookingDate: '2027-03-02', eligibleDate: '2027-03-10', isFullyPaid: true, orderProfitVnd: 10000000 },
        { staffId: 'NV034', bookingDate: '2027-03-02', eligibleDate: '2027-03-10', isFullyPaid: true, orderProfitVnd: 10000000 }
      ]
    });
    const mentor = res.rows.find((r) => r.staffId === 'NV016');
    recordCase(4, 'mentor_bonus_conditions', 'Thuong Mentor dung dieu kien (>6tr nghiem ngat, nam 1 10%, nam 2 5%, >=24t 0%)', [
      { label: 'Mentee at exact 6,000,000 excluded; >=24m excluded (only 2 eligible mentees)', passed: mentor?.mentorDetails?.length === 2 },
      { label: 'Total mentor bonus = 1,000,000 (yr1) + 500,000 (yr2) = 1,500,000', passed: mentor?.mentorBonusVnd === 1500000 }
    ], { mentorBonusVnd: mentor?.mentorBonusVnd, eligibleMentees: mentor?.mentorDetails?.map((m) => m.menteeStaffId) });
  }

  // Case 5: 5% year-end retention + separate QR Tingee reward line (0% retention)
  {
    const res = computeCommission2027Engine({
      payoutPeriod: '2027-01',
      rules: [
        { staffId: 'NV016', role: 'sales', branch: 'VPĐN', flatRatePct: 20, retentionEnabled: true, retentionPct: 5 }
      ],
      orders: [
        { staffId: 'NV016', bookingDate: '2027-01-05', eligibleDate: '2027-01-12', isFullyPaid: true, orderProfitVnd: 100000000 }
      ],
      qrTingeeRewardByStaff: {
        NV016: { payoutVnd: 300000, pointsRedeemed: 300, carryOverPoints: 10 }
      }
    });
    const r = res.rows[0];
    recordCase(5, 'retention_5pct_and_qr_tingee_exempt', 'Giu lai 5% cuoi nam va tach rieng dong QR Tingee 0% giu lai', [
      { label: 'Gross commission = 20,000,000 and 5% retention = 1,000,000', passed: r?.grossCommissionVnd === 20000000 && r?.retentionPct === 5 && r?.retained5PctVnd === 1000000 },
      { label: 'QR Tingee 300,000 added separately with 0% retention -> net = 19,300,000', passed: r?.qrTingeeRewardVnd === 300000 && r?.netPayableThisPeriodVnd === 19300000 && r?.qrTingeeLineLabel === 'Thưởng điểm QR Tingee' }
    ], { gross: r?.grossCommissionVnd, retained5PctVnd: r?.retained5PctVnd, qrTingeeRewardVnd: r?.qrTingeeRewardVnd, netPayable: r?.netPayableThisPeriodVnd });
  }

  // Case 6: Excluded orders (MISSING_NET, underpaid, cancelled)
  {
    const res = computeCommission2027Engine({
      payoutPeriod: '2027-01',
      rules: [
        { staffId: 'NV016', role: 'sales', branch: 'VPĐN', flatRatePct: 20, retentionEnabled: false },
        { staffId: 'NV017', role: 'sales', branch: 'VPĐN', flatRatePct: 20, retentionEnabled: false },
        { staffId: 'NV018', role: 'sales', branch: 'VPĐN', flatRatePct: 20, retentionEnabled: false }
      ],
      orders: [
        { staffId: 'NV016', orderCode: 'MOCK-NONET', bookingDate: '2027-01-05', eligibleDate: '2027-01-12', isFullyPaid: true, missingNet: true, orderProfitVnd: 30000000 },
        { staffId: 'NV017', orderCode: 'MOCK-UNDERPAID', bookingDate: '2027-01-05', isFullyPaid: false, orderProfitVnd: 30000000 },
        { staffId: 'NV018', orderCode: 'MOCK-CANCELLED', bookingDate: '2027-01-05', eligibleDate: '2027-01-12', isFullyPaid: true, status: 'cancelled', orderProfitVnd: 30000000 }
      ]
    });
    const rMissingNet = res.rows.find((r) => r.staffId === 'NV016');
    const rUnderpaid = res.rows.find((r) => r.staffId === 'NV017');
    const rCancelled = res.rows.find((r) => r.staffId === 'NV018');
    recordCase(6, 'order_exclusions_missing_net_underpaid_cancelled', 'Chan don thieu NET (MISSING_NET), loai don thu thieu va don huy', [
      { label: 'Missing NET flagged MISSING_NET with null payout', passed: rMissingNet?.statusCode === 'MISSING_NET' && rMissingNet?.missingNetCount === 1 && rMissingNet?.netPayableThisPeriodVnd === null },
      { label: 'Underpaid order excluded (0 profit, 0 commission)', passed: rUnderpaid?.orderProfitVnd === 0 && rUnderpaid?.baseCommissionVnd === 0 },
      { label: 'Cancelled order excluded (0 profit, 0 commission)', passed: rCancelled?.orderProfitVnd === 0 && rCancelled?.baseCommissionVnd === 0 }
    ], { missingNetStatus: rMissingNet?.statusCode, underpaidProfit: rUnderpaid?.orderProfitVnd, cancelledProfit: rCancelled?.orderProfitVnd });
  }

  // Case 7: Identity Conflict Guard (NV024 reassign, 4 cashflow aliases, bad format, missing/dup email)
  {
    const batch = validateStaffIdentityMappingBatch([
      ...fixtures.departedLocked,
      ...fixtures.cashflowHistoricalAliases,
      { staffId: 'NV024', staffName: 'Mock New Hire Trying NV024', email: 'mock.reuse@pilot.timestravel.test', emailVerified: true },
      { staffId: 'NV24', staffName: 'Mock Bad Format', email: 'mock.bad@pilot.timestravel.test', emailVerified: true },
      { staffId: 'NV028', staffName: 'Mock Missing Email', email: '', emailVerified: false },
      { staffId: 'NV040', staffName: 'Mock Dup A', email: 'mock.dup@pilot.timestravel.test', emailVerified: true },
      { staffId: 'NV041', staffName: 'Mock Dup B', email: 'mock.dup@pilot.timestravel.test', emailVerified: true },
      { staffId: 'NV042', staffName: 'Mock Clean Active', email: 'mock.nv042@pilot.timestravel.test', emailVerified: true }
    ]);
    const lookupNv024 = resolveVerifiedStaffIdentity('NV024', batch.records);
    const lookupMissing = resolveVerifiedStaffIdentity('NV028', batch.records);
    const lookupActive = resolveVerifiedStaffIdentity('mock.nv042@pilot.timestravel.test', batch.records);
    recordCase(7, 'identity_conflict_guard', 'Conflict Guard: khoa NV024, tach 4 ma Dong tien lich su, chan sai ID/thieu/trung email', [
      { label: 'NV024 reassignment hard-blocked (HISTORICAL_CODE_REASSIGN_FORBIDDEN)', passed: batch.conflicts.some((c) => c.staffId === 'NV024' && c.code === MAPPING_CONFLICT_CODES.HISTORICAL_CODE_REASSIGN_FORBIDDEN) },
      { label: '4 historical Cashflow aliases preserved readOnlyHistory=true, allowAutoMerge=false', passed: batch.summary.lockedHistoricalCashflowAliasCount === 4 && batch.lockedHistoricalRecords.filter((r) => r.status === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS).every((r) => r.readOnlyHistory === true && r.allowAutoMerge === false) },
      { label: 'Invalid format NV24 blocked', passed: batch.conflicts.some((c) => c.code === MAPPING_CONFLICT_CODES.INVALID_STAFF_ID_FORMAT) },
      { label: 'Missing email NV028 blocked with canGrantPermission=false', passed: batch.conflicts.some((c) => c.staffId === 'NV028' && c.code === MAPPING_CONFLICT_CODES.MISSING_VERIFIED_EMAIL) && lookupMissing.allowed === false },
      { label: 'Duplicate active email NV040/NV041 blocked with DUPLICATE_EMAIL_CONFLICT', passed: batch.summary.conflictDuplicateEmailCount === 2 },
      { label: 'Fail-closed lookup denies NV024 & approves verified NV042', passed: lookupNv024.allowed === false && lookupActive.ok === true && lookupActive.staffId === 'NV042' }
    ], { summary: batch.summary, conflictCodes: batch.conflicts.map((c) => c.code) });
  }

  // Case 8: Missing policy -> 'Chờ công thức' (PENDING_FORMULA, NEVER 0%)
  {
    const schemaCheck = validateThongSoHoaHong2027Rows([
      THONG_SO_HOA_HONG_2027_COLUMNS,
      ['NV016', 'Mock Sales 16', 'sales', 'VPĐN', '2027-01-01', '', 'PENALTY_95', '', '', '5', 'NONE']
    ], { identityMappings: fixtures.allRecords });
    const pendingSchemaRow = schemaCheck.pendingFormulaRows[0];
    const engRes = computeCommission2027Engine({
      payoutPeriod: '2027-01',
      rules: [{ staffId: 'NV016', staffName: 'Mock Sales 16', role: 'sales', branch: 'VPĐN', policyMissing: true }],
      orders: [{ staffId: 'NV016', bookingDate: '2027-01-05', eligibleDate: '2027-01-12', isFullyPaid: true, orderProfitVnd: 50000000 }]
    });
    const pendingEngRow = engRes.rows[0];
    recordCase(8, 'missing_policy_pending_formula', 'Quy che thieu hien "Cho cong thuc" (PENDING_FORMULA, null, cam mac dinh 0%)', [
      { label: '11-col validator marks missing formula PENDING_FORMULA with effectiveRatePct=null', passed: schemaCheck.ok === true && schemaCheck.pendingFormulaCount === 1 && pendingSchemaRow?.ruleStatus === 'PENDING_FORMULA' && pendingSchemaRow?.ruleStatusLabel === 'Chờ công thức' && pendingSchemaRow?.effectiveRatePct === null },
      { label: 'Engine outputs PENDING_FORMULA / "Chờ công thức" with null payout (never 0)', passed: pendingEngRow?.statusCode === 'PENDING_FORMULA' && pendingEngRow?.statusLabel === 'Chờ công thức' && pendingEngRow?.netPayableThisPeriodVnd === null && pendingEngRow?.baseCommissionVnd === null }
    ], { schemaRuleStatus: pendingSchemaRow?.ruleStatus, engineStatus: pendingEngRow?.statusCode });
  }

  // Case 9: 5-Role RBAC Matrix (Founder, Manager, Sales, Payment Accountant NV007, Tax NV006 / Product / CTV)
  {
    const founder = resolveCommissionRbacRole({ staffId: 'NV001', staffRole: 'founder', isFounder: true }, { dataEnv: 'live' });
    const manager = resolveCommissionRbacRole({ staffId: 'NV013', staffRole: 'manager', isManager: true, canViewAllBranches: true }, { dataEnv: 'live' });
    const sales = resolveCommissionRbacRole({ staffId: 'NV016', staffRole: 'sales', isSales: true, canViewAllBranches: true }, { dataEnv: 'live' });
    const nv007 = resolveCommissionRbacRole({ staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true }, { dataEnv: 'live' });
    const nv006 = resolveCommissionRbacRole({ staffId: 'NV006', staffRole: 'accountant_tax', isTaxAccountant: true }, { dataEnv: 'live' });
    const product = resolveCommissionRbacRole({ staffId: 'NV030', staffRole: 'product', isProduct: true, canViewAllBranches: true }, { dataEnv: 'live' });
    const ctv = resolveCommissionRbacRole({ staffRole: 'ctv', isCtv: true }, { dataEnv: 'live' });
    recordCase(9, 'rbac_5_roles_matrix', 'Ma tran phan quyen du 5 vai (Founder, Manager, Sales, NV007, NV006/Product/CTV)', [
      { label: 'Founder: company KPI & Commission + canSaveKpiTargets + canEditPolicies', passed: founder.role === 'founder' && founder.kpiScope === 'company' && founder.commissionScope === 'company' && founder.canSaveKpiTargets === true && founder.canEditPolicies === true },
      { label: 'Manager (poisoned canViewAllBranches): branch KPI ONLY, self Commission ONLY, no write', passed: manager.role === 'manager' && manager.kpiScope === 'branch' && manager.commissionScope === 'self' && manager.canSaveKpiTargets === false },
      { label: 'Sales (poisoned canViewAllBranches): self KPI & Commission ONLY', passed: sales.role === 'sales' && sales.kpiScope === 'self' && sales.commissionScope === 'self' && sales.canSaveKpiTargets === false },
      { label: 'Payment Accountant NV007: approved payouts only, 0 KPI/Commission read', passed: nv007.role === 'accountant_payment' && nv007.canReadKpi === false && nv007.canReadCommission === false && nv007.canViewApprovedPayoutsOnly === true },
      { label: 'Tax NV006, Product, CTV: hard denied', passed: nv006.role === 'denied' && product.role === 'denied' && ctv.role === 'denied' }
    ], { roles: { founder: founder.role, manager: manager.role, sales: sales.role, nv007: nv007.role, nv006: nv006.role, product: product.role, ctv: ctv.role } });
  }

  // Case 10: 2-way sync _WEB_KPI_SYNC_2027 (Sheet -> Web preserving 2026 & F:I + idempotent Web -> Sheet locked dry-run)
  {
    const parsedSheet = parseCashflowKpiSheetRows([
      ['BANG KPI 2027 (DVT: trd)'],
      ['Van phong', 'Ma NV', 'Ho ten', 'T1 2027'],
      ['VPĐN', 'NV016', 'Mock Sales 16', '100'],
      ['VPHN', 'NV019', 'Mock Sales 19', '120']
    ], { targetYear: 2027, headerHintRow: 2 });
    const merged = mergeKpiTargetsPreservingFounderEdits(parsedSheet.monthsByYm, {
      '2026-12': { ym: '2026-12', targetsByStaff: { NV016: { kpiTargetVnd: 70000000 } } },
      '2027-01': { ym: '2027-01', targetsByStaff: { NV016: { kpiTargetVnd: 115000000, manualOverride: true, source: 'founder_manual' } } }
    });
    const syncRows = [
      { staffId: 'NV016', staffName: 'Mock Sales 16', branchCode: 'VPĐN', kpiTargetVnd: 115000000, eligibleProfitVnd: 120000000, approvedCommissionVnd: 24000000, kpiPct: 104.35 },
      { staffId: 'NV019', staffName: 'Mock Sales 19', branchCode: 'VPHN', kpiTargetVnd: 120000000, eligibleProfitVnd: 95000000, approvedCommissionVnd: null, ruleStatus: 'PENDING_FORMULA', kpiPct: 79.17 }
    ];
    const run1 = buildIdempotentWebKpiSyncPayload({
      periodYm: '2027-01',
      rows: syncRows,
      existingSyncedKeys: [],
      writeEnabled: false,
      commission2027LiveEnabled: false
    });
    const run2 = buildIdempotentWebKpiSyncPayload({
      periodYm: '2027-01',
      rows: syncRows,
      existingSyncedKeys: run1.nextSyncedKeys,
      writeEnabled: false,
      commission2027LiveEnabled: false
    });
    const liveEngineLocked = computeCommission2027Engine({
      dataEnv: 'live',
      mode: 'lock',
      commission2027LiveEnabled: false,
      payoutPeriod: '2027-01'
    });
    recordCase(10, 'bidirectional_web_kpi_sync_2027', 'Dong bo 2 chieu _WEB_KPI_SYNC_2027 (bao toan 2026/F:I + idempotencyKey + khoa Live)', [
      { label: 'Sheet -> Web preserves 2026 history & Founder manual override', passed: merged.mergedByYm['2026-12'].targetsByStaff.NV016.kpiTargetVnd === 70000000 && merged.mergedByYm['2027-01'].targetsByStaff.NV016.kpiTargetVnd === 115000000 },
      { label: 'Web -> Sheet run1 emits 2 keyed rows (eligibleProfitVnd + approvedCommissionVnd/null)', passed: run1.ok === true && run1.newRows.length === 2 && run1.newRows[0].idempotencyKey === '2027-01::NV016::VPĐN' && run1.newRows[1].approvedCommissionVnd === null },
      { label: 'Web -> Sheet run2 deduplicates 100% via idempotencyKey (0 duplicate writes)', passed: run2.newRows.length === 0 && run2.dedupedCount === 2 },
      { label: 'Dual Fail-Closed lock stays dryRun=true, canWrite=false & Live engine returns 409', passed: run1.dryRun === true && run1.canWrite === false && run1.blockedReasons.includes('EXT_KPI2027_WRITE_LOCKED_DRY_RUN') && run1.blockedReasons.includes('COMMISSION_2027_LIVE_LOCKED') && liveEngineLocked.status === 409 && liveEngineLocked.error === 'COMMISSION_2027_LIVE_LOCKED' }
    ], { run1NewCount: run1.newRows.length, run2DedupedCount: run2.dedupedCount, blockedReasons: run1.blockedReasons, protectedColumns: run1.protectedColumns });
  }

  const passedCases = cases.filter((c) => c.passed).length;
  const failedCases = cases.length - passedCases;

  return {
    ok: failedCases === 0,
    mockDataOnly: true,
    commission2027LiveEnabled: false,
    writeEnabled: false,
    totalCases: cases.length,
    passedCases,
    failedCases,
    cases,
    historicalLockFixtures: fixtures
  };
}

/* ============================================================================
 * v6.11.46 (Thẻ 32 — Prompt 1/3 Wave 0 M03 Dynamic KPI Eligibility & 2-Way Row-68 Sync)
 *   1. resolveEligibleKpiStaffForPeriod(opts): 4 dynamic gates, 0% hardcoded staff IDs/names
 *   2. reconcileCashflowRow68TwoWay(localState, sheetRows, periodYm): true 2-way sync + blank-clear + Dual-Key
 *   3. buildCashflowRow68WritebackPayloads(opts): surgical col-E batchUpdate & A69:E append (locks F..Z & < 2027-01)
 * ============================================================================ */

const KPI_NON_SALES_ROLES = new Set([
  'founder',
  'ceo',
  'super_admin',
  'admin',
  'giam_doc',
  'dieu_hanh',
  'accountant',
  'accountant_general',
  'accountant_tax',
  'accountant_payment',
  'ops_accountant',
  'ops_vat_only',
  'ops_payment_only',
  'ke_toan',
  'product',
  'ops_product',
  'product_staff',
  'san_pham',
  'it',
  'hr',
  'hanh_chinh',
  'marketing',
  'thiet_ke',
  'designer',
  'media',
  'ctv'
]);

const KPI_OPERATOR_ROLES = new Set([
  'tour_operator',
  'operator',
  'ops_operator'
]);

const KPI_MANAGER_ROLES = new Set([
  'manager',
  'ops_manager',
  'branch_manager',
  'agm',
  'team_lead'
]);

function normalizePositiveKpiTarget(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

function resolvePeriodDateBounds(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m) return { startIso: '', endIso: '' };
  const year = Number(m[1]);
  const month = Number(m[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    startIso: `${m[1]}-${m[2]}-01`,
    endIso: `${m[1]}-${m[2]}-${String(lastDay).padStart(2, '0')}`
  };
}

function isPolicyCoveringPeriod(policy, periodStartIso, periodEndIso) {
  if (!policy || typeof policy !== 'object') return false;
  if (!periodStartIso || !periodEndIso) return true;
  const from = String(policy.effectiveFrom || policy.effective_from || '2027-01-01').trim().slice(0, 10);
  const to = String(policy.effectiveTo || policy.effective_to || '').trim().slice(0, 10);
  if (from && from > periodEndIso) return false;
  if (to && to < periodStartIso) return false;
  return true;
}

function hasStaffReconcileConflict(staff) {
  if (!staff || typeof staff !== 'object') return false;
  if (staff.crossTabStatusConflict === true || staff.hasStatusConflict === true) return true;
  const errs = staff.reconcileErrors;
  if (Array.isArray(errs)) {
    return errs.some((e) => isCrossTabStatusConflictNote(e));
  }
  if (typeof errs === 'string' && errs.trim() !== '') {
    return isCrossTabStatusConflictNote(errs);
  }
  return false;
}

function classifyTabEmploymentStatus(raw) {
  const f = foldHeader(raw);
  if (!f) return '';
  if (f.includes('TAM NGHI') || f === 'PAUSED' || f === 'SUSPENDED' || f === 'ON LEAVE') return 'paused';
  if (
    f.includes('DA NGHI')
    || f.includes('NGHI VIEC')
    || f === 'DEPARTED'
    || f === 'INACTIVE'
    || f === 'RESIGNED'
  ) {
    return 'departed';
  }
  if (
    (f.includes('DANG LAM') || f === 'WORKING' || f === 'ACTIVE')
    && !f.includes('KHONG')
    && !f.includes('NGHI')
  ) {
    return 'working';
  }
  return '';
}

function detectCrossTabStatusConflict(rawStaff = {}, activePolicy = null) {
  if (!rawStaff || typeof rawStaff !== 'object') {
    return { hasConflict: false, conflictTabs: {} };
  }
  const tabsObj = rawStaff.tabStatuses && typeof rawStaff.tabStatuses === 'object' ? rawStaff.tabStatuses : {};
  const rawByTab = {
    phanQuyen: rawStaff.phanQuyenStatus ?? rawStaff.statusInPhanQuyen ?? tabsObj.phanQuyen ?? rawStaff.status ?? rawStaff.employmentStatus ?? rawStaff.E ?? '',
    nhanSu: rawStaff.nhanSuStatus ?? rawStaff.hrStatus ?? rawStaff.statusInNhanSu ?? rawStaff.statusInHr ?? tabsObj.nhanSu ?? tabsObj.hr ?? '',
    commission: rawStaff.commissionStatus ?? rawStaff.statusInCommission ?? rawStaff.statusInCommissionSheet ?? tabsObj.commission ?? activePolicy?.employmentStatus ?? activePolicy?.statusInCommissionSheet ?? activePolicy?.statusInCommission ?? ''
  };
  const states = {};
  let hasWorking = false;
  let hasNonWorking = false;

  for (const [tabKey, rawVal] of Object.entries(rawByTab)) {
    const cls = classifyTabEmploymentStatus(rawVal);
    if (!cls) continue;
    states[tabKey] = { raw: String(rawVal).trim(), normalized: cls };
    if (cls === 'working') hasWorking = true;
    else if (cls === 'departed' || cls === 'paused') hasNonWorking = true;
  }

  return {
    hasConflict: hasWorking && hasNonWorking,
    conflictTabs: states
  };
}

/**
 * 4-Gate Dynamic KPI Eligibility Resolver (Thẻ 32 M03 — 0% hardcoded staff IDs or names):
 *   Gate 1 (PHÂN QUYỀN T/E): valid /^NV\d{3,}$/, not frozen HIST:*, active working (excludes paused/departed)
 *   Gate 2 (Cross-tab / Identity / Unapproved Policy): isolates conflicting staff into excludedConflictStaff[]
 *   Gate 3 (THONG_SO_HOA_HONG_2027 A/D/E): excludes NO_KPI, probation, Founder/CEO/Accountant/Product/IT;
 *           tour_operator eligible ONLY with valid official kpiGroup
 *   Gate 4 (Manager Separation): routes manager / branch manager to managerKpiRows[] (never merged into salesKpiRows[])
 */
export function resolveEligibleKpiStaffForPeriod({
  periodYm = '',
  branchCode = '',
  staffProfiles = [],
  commissionPolicies = [],
  identityMappings = [],
  kpiTargetsByStaff = {},
  kpiTargetsByCompositeKey = {}
} = {}) {
  const ym = normalizePeriodYm(periodYm);
  const targetBranch = formatCanonicalBranchCode(branchCode);
  const { startIso: periodStartIso, endIso: periodEndIso } = resolvePeriodDateBounds(ym);

  const profiles = Array.isArray(staffProfiles) ? staffProfiles : [];
  const policies = Array.isArray(commissionPolicies) ? commissionPolicies : [];
  const mappings = Array.isArray(identityMappings) ? identityMappings : [];

  const policiesByStaff = new Map();
  for (const pol of policies) {
    if (!pol || typeof pol !== 'object') continue;
    if (pol.isDeleted === true) continue;
    const rawPolSid = String(pol.staffId || pol.staff_id || '').trim().toUpperCase();
    if (!rawPolSid || rawPolSid === 'ALL') continue;
    const sid = normalizeCanonicalStaffId(rawPolSid);
    if (!sid) continue;
    if (!policiesByStaff.has(sid)) policiesByStaff.set(sid, []);
    policiesByStaff.get(sid).push(pol);
  }

  const mappingByStaff = new Map();
  for (const mp of mappings) {
    if (!mp || typeof mp !== 'object') continue;
    const sid = normalizeCanonicalStaffId(mp.staffId || mp.staff_id || '');
    if (!sid) continue;
    mappingByStaff.set(sid, mp);
  }

  const salesKpiRows = [];
  const managerKpiRows = [];
  const excludedConflictStaff = [];
  const excludedStaff = [];

  for (const rawStaff of profiles) {
    if (!rawStaff || typeof rawStaff !== 'object') continue;
    const rawId = sanitizeOpsText(rawStaff.staffId || rawStaff.T || rawStaff.maNv || '', 48).toUpperCase();
    const stableKey = sanitizeOpsText(rawStaff.stableKey || rawStaff.AK || rawId, 80);
    const staffName = sanitizeOpsText(
      rawStaff.staffName || rawStaff.fullName || rawStaff.name || rawStaff.U || rawId,
      80
    );

    // Gate 1: Canonical ID, historical lock & working status (PHÂN QUYỀN T/E)
    if (rawStaff.isFrozenHist === true || /^HIST:/i.test(stableKey) || /^HIST:/i.test(rawId)) {
      excludedStaff.push({ staffId: rawId || stableKey, staffName, gate: 1, reason: 'FROZEN_HISTORICAL_STAFF' });
      continue;
    }
    const staffId = normalizeCanonicalStaffId(rawId);
    if (!staffId || !isValidCanonicalStaffId(staffId)) {
      excludedStaff.push({ staffId: rawId, staffName, gate: 1, reason: 'INVALID_STAFF_ID' });
      continue;
    }

    const staffPolicies = policiesByStaff.get(staffId) || [];
    const activePolicies = staffPolicies.filter((p) => isPolicyCoveringPeriod(p, periodStartIso, periodEndIso));
    const activePolicy = activePolicies.find((p) => {
      const polBr = formatCanonicalBranchCode(p.branchCode || p.branch_code || p.branch || '');
      return targetBranch ? polBr === targetBranch : true;
    }) || activePolicies[0] || null;

    const effectiveBranch = formatCanonicalBranchCode(
      activePolicy?.branchCode || activePolicy?.branch_code || activePolicy?.branch
      || rawStaff.branchCode || rawStaff.branch || rawStaff.office || rawStaff.V || ''
    );
    const tabStatusConflict = detectCrossTabStatusConflict(rawStaff, activePolicy);

    const rawStatus = String(rawStaff.status ?? rawStaff.employmentStatus ?? rawStaff.E ?? '').trim();
    const foldedStatus = foldHeader(rawStatus);
    const isPaused = rawStaff.isPaused === true || foldedStatus.includes('TAM NGHI') || foldedStatus === 'PAUSED';
    const isDeparted = rawStaff.isDeparted === true
      || rawStaff.active === false
      || foldedStatus.includes('DA NGHI')
      || foldedStatus.includes('NGHI VIEC')
      || foldedStatus === 'DEPARTED'
      || foldedStatus === 'INACTIVE';
    const explicitWorking = rawStaff.isWorking === true
      || foldedStatus.includes('DANG LAM')
      || foldedStatus === 'WORKING'
      || foldedStatus === 'ACTIVE';
    const isWorking = rawStaff.isWorking !== undefined
      ? (rawStaff.isWorking === true && !isPaused && !isDeparted)
      : (!isPaused && !isDeparted && (explicitWorking || rawStatus === ''));

    if (!isWorking) {
      const reason = isPaused ? 'PAUSED_STAFF' : 'DEPARTED_OR_INACTIVE_STAFF';
      excludedStaff.push({ staffId, staffName, branchCode: effectiveBranch, gate: 1, reason, status: rawStatus });
      if (hasStaffReconcileConflict(rawStaff) || tabStatusConflict.hasConflict) {
        excludedConflictStaff.push({
          staffId,
          staffName,
          branchCode: effectiveBranch,
          gate: 1,
          reason: 'CROSS_TAB_STATUS_CONFLICT',
          status: rawStatus,
          hrReviewRequired: true,
          ...(tabStatusConflict.hasConflict ? { conflictTabs: tabStatusConflict.conflictTabs } : {})
        });
      }
      continue;
    }

    // Preliminary role check (before Gate 2 policy lookup, so Founder/CEO/Accountant/Product/IT without commission policy go to excludedStaff cleanly)
    const rawRole = String(
      activePolicy?.role
      || rawStaff.role
      || rawStaff.staffRole
      || ''
    ).trim().toLowerCase();
    const foldedTitle = foldHeader(rawStaff.title || rawStaff.chucVu || rawStaff.layoutRole || '');
    const foldedRoleAndTitle = foldHeader([
      rawRole,
      rawStaff.title,
      rawStaff.chucVu,
      rawStaff.layoutRole
    ].filter(Boolean).join(' '));
    const isManager = Boolean(
      KPI_MANAGER_ROLES.has(rawRole)
      || activePolicy?.isBranchManager === true
      || rawStaff.isBranchManager === true
      || rawStaff.isManager === true
    );
    const isTourOperatorTitle = /\b(?:TOUR OPERATOR|DIEU HANH TOUR)\b/.test(foldedRoleAndTitle);
    const isOperator = KPI_OPERATOR_ROLES.has(rawRole) || rawStaff.isOperator === true || isTourOperatorTitle;
    const isNonKpiTitle = /\b(?:FOUNDER|CEO|GIAM DOC|MARKETING|THIET KE|DESIGNER|MEDIA|IT|HR|NHAN SU|HANH CHINH|KE TOAN|SAN PHAM|PRODUCT)\b/.test(foldedRoleAndTitle)
      || (!isOperator && /\bDIEU HANH\b/.test(foldedRoleAndTitle));
    const isNonSalesRole = !isManager && (
      KPI_NON_SALES_ROLES.has(rawRole)
      || rawStaff.isSuperAdmin === true
      || rawStaff.isFounder === true
      || rawStaff.isFounderViewer === true
      || rawStaff.isCeo === true
      || rawStaff.isAccountant === true
      || rawStaff.isGeneralAccountant === true
      || rawStaff.isTaxAccountant === true
      || rawStaff.isPaymentAccountant === true
      || rawStaff.isProduct === true
      || isNonKpiTitle
    );

    // Exclude non-KPI roles cleanly BEFORE Gate 2 so they NEVER pollute excludedConflictStaff
    if (isNonSalesRole) {
      excludedStaff.push({ staffId, staffName, branchCode: effectiveBranch, gate: 3, reason: 'NON_KPI_ROLE', role: rawRole });
      continue;
    }

    // Gate 2: Cross-tab conflict, identity mapping & unapproved policy guard
    if (hasStaffReconcileConflict(rawStaff) || tabStatusConflict.hasConflict) {
      excludedConflictStaff.push({
        staffId,
        staffName,
        branchCode: effectiveBranch,
        gate: 2,
        reason: 'CROSS_TAB_STATUS_CONFLICT',
        reconcileErrors: rawStaff.reconcileErrors || [],
        hrReviewRequired: true,
        ...(tabStatusConflict.hasConflict ? { conflictTabs: tabStatusConflict.conflictTabs } : {})
      });
      continue;
    }

    const mappingRec = mappingByStaff.get(staffId) || null;
    const mappingStatus = String(
      mappingRec?.status || rawStaff.identityMappingStatus || ''
    ).trim().toUpperCase();
    if (mappingStatus && mappingStatus !== MAPPING_RECORD_STATUS.ACTIVE_VERIFIED) {
      excludedConflictStaff.push({
        staffId,
        staffName,
        branchCode: effectiveBranch,
        gate: 2,
        reason: 'IDENTITY_MAPPING_NOT_VERIFIED',
        mappingStatus,
        hrReviewRequired: true
      });
      continue;
    }

    if (activePolicy) {
      const exc = String(activePolicy.exceptionCode || activePolicy.exception_code || '').trim().toUpperCase();
      const ruleSt = String(activePolicy.ruleStatus || activePolicy.status || '').trim().toUpperCase();
      const polStatus = foldHeader(activePolicy.employmentStatus || activePolicy.statusInCommissionSheet || '');
      const hasPolicyConflict = Boolean(
        activePolicy.crossTabStatusConflict === true
        || activePolicy.approved === false
        || activePolicy.policyMissing === true
        || exc === 'PENDING_APPROVAL'
        || exc === 'UNAPPROVED'
        || ruleSt === 'PENDING_FORMULA'
        || ruleSt === 'CONFLICT'
        || polStatus.includes('DA NGHI')
        || polStatus.includes('TAM NGHI')
        || polStatus === 'DEPARTED'
        || polStatus === 'PAUSED'
      );
      if (hasPolicyConflict) {
        excludedConflictStaff.push({
          staffId,
          staffName,
          branchCode: effectiveBranch,
          gate: 2,
          reason: 'COMMISSION_POLICY_UNAPPROVED_OR_CONFLICT',
          exceptionCode: exc || ruleSt,
          hrReviewRequired: true
        });
        continue;
      }
    } else if (policiesByStaff.size > 0 && staffPolicies.length > 0) {
      // Staff has personal commission policies on record, but none cover periodYm (expired/out-of-period)
      excludedConflictStaff.push({
        staffId,
        staffName,
        branchCode: effectiveBranch,
        gate: 2,
        reason: 'POLICY_EXPIRED_OR_OUT_OF_PERIOD',
        hrReviewRequired: true
      });
      continue;
    } else if (policiesByStaff.size > 0 && rawStaff.policyMissing === true) {
      excludedConflictStaff.push({
        staffId,
        staffName,
        branchCode: effectiveBranch,
        gate: 2,
        reason: 'POLICY_MISSING_FOR_ACTIVE_STAFF',
        hrReviewRequired: true
      });
      continue;
    }

    // Gate 3: THONG_SO_HOA_HONG_2027 kpiGroup, probation & role eligibility
    const effectiveKpiGroup = String(
      activePolicy?.kpiGroup ?? activePolicy?.kpi_group ?? rawStaff.kpiGroup ?? ''
    ).trim().toUpperCase();
    const isProbation = Boolean(
      activePolicy?.isProbation === true
      || rawStaff.isProbation === true
      || effectiveKpiGroup === 'PROBATION'
      || foldedTitle.includes('THU VIEC')
      || foldedRoleAndTitle.includes('THU VIEC')
      || foldedStatus.includes('THU VIEC')
    );

    if (effectiveKpiGroup === 'NO_KPI') {
      excludedStaff.push({ staffId, staffName, branchCode: effectiveBranch, gate: 3, reason: 'NO_KPI_GROUP' });
      continue;
    }
    if (isProbation) {
      excludedStaff.push({ staffId, staffName, branchCode: effectiveBranch, gate: 3, reason: 'PROBATION_STAFF' });
      continue;
    }

    // Tour Operator with consistent active status stays eligible for KPI review even when
    // the period has no personal target/kpiGroup yet (shows 'Chưa giao KPI', only evaluates %
    // achievement when an individual target row is assigned). Exclude only if explicitly given
    // a non-empty unsupported kpiGroup outside THONG_SO_2027_VALID_KPI_GROUPS.
    if (isOperator && !isManager && effectiveKpiGroup && !THONG_SO_2027_VALID_KPI_GROUPS.has(effectiveKpiGroup)) {
      excludedStaff.push({ staffId, staffName, branchCode: effectiveBranch, gate: 3, reason: 'OPERATOR_UNSUPPORTED_KPI_GROUP' });
      continue;
    }

    if (targetBranch && effectiveBranch !== targetBranch) {
      continue;
    }

    const compositeKey = buildKpiCompositeKey(staffId, effectiveBranch);
    const directCompositeTarget = kpiTargetsByCompositeKey && kpiTargetsByCompositeKey[compositeKey];
    const directCompositeYm = normalizePeriodYm(directCompositeTarget?.ym || directCompositeTarget?.periodYm || '');
    const validDirectComposite = directCompositeTarget && (!ym || !directCompositeYm || directCompositeYm === ym)
      ? directCompositeTarget
      : null;

    const staffFallbackTarget = kpiTargetsByStaff && kpiTargetsByStaff[staffId];
    const fallbackBranch = formatCanonicalBranchCode(staffFallbackTarget?.branchCode || staffFallbackTarget?.branch || '');
    const fallbackYm = normalizePeriodYm(staffFallbackTarget?.ym || staffFallbackTarget?.periodYm || '');
    const matchedTarget = validDirectComposite
      || (staffFallbackTarget
        && (!ym || !fallbackYm || fallbackYm === ym)
        && (!effectiveBranch || !fallbackBranch || fallbackBranch === effectiveBranch)
        ? staffFallbackTarget
        : null);
    const kpiTargetVnd = normalizePositiveKpiTarget(
      matchedTarget?.kpiTargetVnd ?? matchedTarget?.targetVnd ?? matchedTarget?.targetProfitVnd
    );
    const hasKpi = kpiTargetVnd !== null;
    const isTourOperator = Boolean(isOperator && !isManager);

    const rowOut = {
      ym,
      periodYm: ym,
      staffId,
      staffName,
      staffEmail: sanitizeOpsText(rawStaff.staffEmail || rawStaff.klvEmail || rawStaff.email || '', 120).toLowerCase(),
      branchCode: effectiveBranch,
      branch: effectiveBranch,
      compositeKey,
      role: rawRole || (isManager ? 'manager' : (isTourOperator ? 'tour_operator' : 'sales')),
      kpiGroup: effectiveKpiGroup || null,
      isBranchManager: isManager,
      isTourOperator,
      kpiTargetVnd,
      targetVnd: kpiTargetVnd,
      targetProfitVnd: kpiTargetVnd,
      hasKpi,
      kpiStatusLabel: hasKpi ? 'Đã giao KPI' : 'Chưa giao KPI',
      kpiPct: null,
      kpiPenaltyVnd: null,
      kpiAchievementEnabled: hasKpi,
      evaluateAchievementOnlyWhenAssigned: isTourOperator,
      sheetSyncState: matchedTarget?.sheetSyncState || (hasKpi ? 'synced' : 'unassigned'),
      lastSyncedSheetTargetVnd: matchedTarget && 'lastSyncedSheetTargetVnd' in matchedTarget
        ? normalizePositiveKpiTarget(matchedTarget.lastSyncedSheetTargetVnd)
        : null,
      lastSyncedSheetAt: matchedTarget?.lastSyncedSheetAt || ''
    };

    // Gate 4: Separate Manager KPI rows from Sales KPI rows
    if (isManager) {
      managerKpiRows.push(rowOut);
    } else {
      salesKpiRows.push(rowOut);
    }
  }

  salesKpiRows.sort((a, b) => String(a.staffId).localeCompare(String(b.staffId)));
  managerKpiRows.sort((a, b) => String(a.staffId).localeCompare(String(b.staffId)));
  excludedConflictStaff.sort((a, b) => String(a.staffId).localeCompare(String(b.staffId)));

  return {
    ok: true,
    periodYm: ym,
    branchCode: targetBranch,
    salesKpiRows,
    managerKpiRows,
    excludedConflictStaff,
    excludedStaff,
    eligibleSalesCount: salesKpiRows.length,
    assignedSalesCount: salesKpiRows.filter((r) => r.hasKpi).length,
    unassignedSalesCount: salesKpiRows.filter((r) => !r.hasKpi).length,
    managerCount: managerKpiRows.length,
    conflictCount: excludedConflictStaff.length,
    missingKpiLabel: 'Chưa giao KPI'
  };
}

/**
 * True 2-way Cashflow Row-68 reconciliation (Thẻ 32 M03):
 *   - Tracks (lastSyncedSheetTargetVnd, lastSyncedSheetAt, sheetSyncState) instead of locking 1-way forever
 *   - Dual-Key storage: targetsByCompositeKey["${staffId}__${branchCode}"] + legacy targets[staffId]
 *   - Supports clearing cell E on Sheet -> null ('Chưa giao KPI', NEVER 0)
 *   - Detects concurrent edits on both sides -> conflicts[] (HTTP 409) without wiping either side
 */
export function reconcileCashflowRow68TwoWay(localState = {}, sheetRows = null, periodYm = '', {
  nowIso = new Date().toISOString(),
  forceOverwriteStaffIds = [],
  skipConflictStaffIds = [],
  includeDec2026 = false
} = {}) {
  const ym = normalizePeriodYm(periodYm);
  const allowedYm = includeDec2026 === true ? shouldUseCashflowKpiReadSource(ym) : shouldUseCashflowKpiSource(ym);
  if (!ym || !allowedYm) {
    return {
      ok: false,
      status: 400,
      errorCode: 'PRE_2027_PERIOD_PROTECTED',
      periodYm: ym,
      targets: {},
      targetsByCompositeKey: {},
      conflicts: [],
      updatedFromSheet: [],
      pendingWebWritebacks: [],
      duplicateCompositeKeys: []
    };
  }

  let parsed = null;
  if (sheetRows && typeof sheetRows === 'object' && !Array.isArray(sheetRows)) {
    parsed = sheetRows;
  } else if (Array.isArray(sheetRows) && sheetRows.length > 0 && Array.isArray(sheetRows[0])) {
    parsed = parseCashflowKpiSheetRows(sheetRows, { targetYear: Number(ym.slice(0, 4)) || 2027, includeDec2026 });
  }

  const duplicateCompositeKeys = (parsed?.duplicateCompositeKeys || []).filter((d) => d.ym === ym);
  if (duplicateCompositeKeys.length > 0) {
    return {
      ok: false,
      status: 409,
      errorCode: 'KPI_SHEET_DUPLICATE_KEY',
      periodYm: ym,
      targets: localState?.targets && typeof localState.targets === 'object' ? { ...localState.targets } : {},
      targetsByCompositeKey: localState?.targetsByCompositeKey && typeof localState.targetsByCompositeKey === 'object'
        ? { ...localState.targetsByCompositeKey }
        : {},
      conflicts: [],
      updatedFromSheet: [],
      pendingWebWritebacks: [],
      duplicateCompositeKeys
    };
  }

  const forceSet = new Set(
    (Array.isArray(forceOverwriteStaffIds) ? forceOverwriteStaffIds : [])
      .map((x) => String(x || '').trim().toUpperCase())
      .filter(Boolean)
  );
  const skipSet = new Set(
    (Array.isArray(skipConflictStaffIds) ? skipConflictStaffIds : [])
      .map((x) => String(x || '').trim().toUpperCase())
      .filter(Boolean)
  );

  // 1. Hydrate local Dual-Key map
  const localByKey = new Map();
  const rawComp = localState?.targetsByCompositeKey && typeof localState.targetsByCompositeKey === 'object'
    ? localState.targetsByCompositeKey
    : {};
  for (const [k, rec] of Object.entries(rawComp)) {
    if (!rec || typeof rec !== 'object') continue;
    const sid = sanitizeOpsText(rec.staffId || k.split('__')[0] || '', 32).toUpperCase();
    const br = formatCanonicalBranchCode(rec.branchCode || rec.branch || k.split('__')[1] || '') || '';
    const ck = buildKpiCompositeKey(sid, br);
    if (ck) localByKey.set(ck, { ...rec, staffId: sid, branchCode: br, compositeKey: ck });
  }
  const rawLegacy = localState?.targets && typeof localState.targets === 'object'
    ? localState.targets
    : (localState?.targetsByStaff && typeof localState.targetsByStaff === 'object' ? localState.targetsByStaff : {});
  for (const [sidKey, rec] of Object.entries(rawLegacy)) {
    if (!rec || typeof rec !== 'object') continue;
    const sid = sanitizeOpsText(rec.staffId || sidKey, 32).toUpperCase();
    const br = formatCanonicalBranchCode(rec.branchCode || rec.branch || '') || '';
    const ck = buildKpiCompositeKey(sid, br);
    if (ck && !localByKey.has(ck)) {
      localByKey.set(ck, { ...rec, staffId: sid, branchCode: br, compositeKey: ck });
    }
  }

  // 2. Hydrate sheet Dual-Key map for periodYm
  const sheetByKey = new Map();
  if (parsed?.monthsByCompositeKey?.[ym]) {
    for (const [ck, rec] of Object.entries(parsed.monthsByCompositeKey[ym])) {
      if (!rec || typeof rec !== 'object') continue;
      sheetByKey.set(ck, { ...rec, compositeKey: ck });
    }
  } else if (Array.isArray(sheetRows)) {
    for (const rec of sheetRows) {
      if (!rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
      const rYm = normalizePeriodYm(rec.ym || rec.periodYm || ym);
      if (rYm !== ym) continue;
      const sid = sanitizeOpsText(rec.staffId || '', 32).toUpperCase();
      if (!sid) continue;
      const br = formatCanonicalBranchCode(rec.branchCode || rec.branch || '') || '';
      const ck = buildKpiCompositeKey(sid, br);
      sheetByKey.set(ck, {
        ...rec,
        ym,
        periodYm: ym,
        staffId: sid,
        branchCode: br,
        compositeKey: ck,
        rowExistsOnSheet: rec.rowExistsOnSheet !== false
      });
    }
  }

  const allKeys = Array.from(new Set([...localByKey.keys(), ...sheetByKey.keys()])).sort();
  const targetsByCompositeKey = {};
  const targets = {};
  const conflicts = [];
  const updatedFromSheet = [];
  const pendingWebWritebacks = [];
  const branchesByStaff = new Map();

  for (const ck of allKeys) {
    const localRec = localByKey.get(ck) || null;
    const sheetRec = sheetByKey.get(ck) || null;
    const sid = localRec?.staffId || sheetRec?.staffId || ck.split('__')[0];
    const br = localRec?.branchCode || sheetRec?.branchCode || (ck.split('__')[1] === 'ALL' ? '' : ck.split('__')[1]);

    if (!branchesByStaff.has(sid)) branchesByStaff.set(sid, new Set());
    if (br) branchesByStaff.get(sid).add(br);

    // Case A: Sheet only -> pull cleanly into Web
    if (!localRec && sheetRec) {
      const sheetVal = normalizePositiveKpiTarget(sheetRec.kpiTargetVnd);
      const entry = {
        ym,
        periodYm: ym,
        staffId: sid,
        staffName: sanitizeOpsText(sheetRec.staffName || sid, 80),
        branchCode: br,
        branch: br,
        compositeKey: ck,
        kpiTargetVnd: sheetVal,
        targetVnd: sheetVal,
        targetProfitVnd: sheetVal,
        hasKpi: sheetVal !== null,
        kpiStatusLabel: sheetVal !== null ? 'Đã giao KPI' : 'Chưa giao KPI',
        lastSyncedSheetTargetVnd: sheetVal,
        lastSyncedSheetAt: nowIso,
        sheetSyncState: 'synced',
        rowExistsOnSheet: true,
        sourceRowNumber: sheetRec.sourceRowNumber || null,
        source: 'cashflow_sheet_2026_2027'
      };
      targetsByCompositeKey[ck] = entry;
      targets[sid] = entry;
      updatedFromSheet.push({ compositeKey: ck, staffId: sid, branchCode: br, previousValue: null, newValue: sheetVal, action: 'imported_from_sheet' });
      continue;
    }

    // Case B: Local only -> preserve Web record for append
    if (localRec && !sheetRec) {
      const webVal = normalizePositiveKpiTarget(localRec.kpiTargetVnd ?? localRec.targetVnd ?? localRec.targetProfitVnd);
      const entry = {
        ...localRec,
        ym,
        periodYm: ym,
        staffId: sid,
        branchCode: br,
        branch: br,
        compositeKey: ck,
        kpiTargetVnd: webVal,
        targetVnd: webVal,
        targetProfitVnd: webVal,
        hasKpi: webVal !== null,
        kpiStatusLabel: webVal !== null ? 'Đã giao KPI' : 'Chưa giao KPI',
        rowExistsOnSheet: false,
        sheetSyncState: localRec.sheetSyncState || 'pending_writeback'
      };
      targetsByCompositeKey[ck] = entry;
      targets[sid] = entry;
      if (entry.sheetSyncState === 'pending_writeback' || entry.sheetSyncState === 'web_dirty') {
        pendingWebWritebacks.push({ compositeKey: ck, staffId: sid, branchCode: br, webValue: webVal, action: 'append' });
      }
      continue;
    }

    // Case C: Exists on BOTH Web and Sheet
    const webVal = normalizePositiveKpiTarget(localRec.kpiTargetVnd ?? localRec.targetVnd ?? localRec.targetProfitVnd);
    const sheetVal = normalizePositiveKpiTarget(sheetRec.kpiTargetVnd);
    const syncState = String(localRec.sheetSyncState || '').trim().toLowerCase();
    const hasBaseline = Object.prototype.hasOwnProperty.call(localRec, 'lastSyncedSheetTargetVnd');
    const lastSynced = hasBaseline
      ? normalizePositiveKpiTarget(localRec.lastSyncedSheetTargetVnd)
      : (syncState === 'synced' ? webVal : undefined);

    const webChanged = Boolean(
      syncState === 'web_dirty'
      || syncState === 'pending_writeback'
      || syncState === 'conflict'
      || (lastSynced !== undefined && webVal !== lastSynced)
      || (!hasBaseline && localRec.manualOverride === true && webVal !== sheetVal)
    );
    const sheetChanged = lastSynced !== undefined ? (sheetVal !== lastSynced) : (sheetVal !== webVal);
    const staffName = sanitizeOpsText(sheetRec.staffName || localRec.staffName || sid, 80);

    if (webVal === sheetVal) {
      const entry = {
        ...localRec,
        ym,
        periodYm: ym,
        staffId: sid,
        staffName,
        branchCode: br,
        branch: br,
        compositeKey: ck,
        kpiTargetVnd: sheetVal,
        targetVnd: sheetVal,
        targetProfitVnd: sheetVal,
        hasKpi: sheetVal !== null,
        kpiStatusLabel: sheetVal !== null ? 'Đã giao KPI' : 'Chưa giao KPI',
        lastSyncedSheetTargetVnd: sheetVal,
        lastSyncedSheetAt: nowIso,
        sheetSyncState: 'synced',
        rowExistsOnSheet: true,
        sourceRowNumber: sheetRec.sourceRowNumber || localRec.sourceRowNumber || null
      };
      targetsByCompositeKey[ck] = entry;
      targets[sid] = entry;
    } else if (!webChanged && sheetChanged) {
      // Sheet changed (including clearing cell E -> null) while Web stayed synced -> auto-update Web!
      const entry = {
        ...localRec,
        ym,
        periodYm: ym,
        staffId: sid,
        staffName,
        branchCode: br,
        branch: br,
        compositeKey: ck,
        kpiTargetVnd: sheetVal,
        targetVnd: sheetVal,
        targetProfitVnd: sheetVal,
        hasKpi: sheetVal !== null,
        kpiStatusLabel: sheetVal !== null ? 'Đã giao KPI' : 'Chưa giao KPI',
        lastSyncedSheetTargetVnd: sheetVal,
        lastSyncedSheetAt: nowIso,
        sheetSyncState: 'synced',
        manualOverride: false,
        rowExistsOnSheet: true,
        sourceRowNumber: sheetRec.sourceRowNumber || localRec.sourceRowNumber || null,
        source: 'cashflow_sheet_2026_2027'
      };
      targetsByCompositeKey[ck] = entry;
      targets[sid] = entry;
      updatedFromSheet.push({
        compositeKey: ck,
        staffId: sid,
        branchCode: br,
        previousValue: webVal,
        newValue: sheetVal,
        clearedToNull: sheetVal === null && webVal !== null,
        action: sheetVal === null ? 'cleared_from_sheet' : 'updated_from_sheet'
      });
    } else if (webChanged && !sheetChanged) {
      const entry = {
        ...localRec,
        ym,
        periodYm: ym,
        staffId: sid,
        staffName,
        branchCode: br,
        branch: br,
        compositeKey: ck,
        kpiTargetVnd: webVal,
        targetVnd: webVal,
        targetProfitVnd: webVal,
        hasKpi: webVal !== null,
        kpiStatusLabel: webVal !== null ? 'Đã giao KPI' : 'Chưa giao KPI',
        lastSyncedSheetTargetVnd: lastSynced !== undefined ? lastSynced : sheetVal,
        sheetSyncState: syncState === 'pending_writeback' ? 'pending_writeback' : 'web_dirty',
        rowExistsOnSheet: true,
        sourceRowNumber: sheetRec.sourceRowNumber || localRec.sourceRowNumber || null
      };
      targetsByCompositeKey[ck] = entry;
      targets[sid] = entry;
      pendingWebWritebacks.push({
        compositeKey: ck,
        staffId: sid,
        branchCode: br,
        webValue: webVal,
        sheetValue: sheetVal,
        sourceRowNumber: entry.sourceRowNumber,
        action: 'update_col_e'
      });
    } else {
      // Both Web and Sheet changed concurrently -> resolve via explicit overrides or flag conflict
      const isForced = forceSet.has(sid) || forceSet.has(ck.toUpperCase());
      const isSkipped = skipSet.has(sid) || skipSet.has(ck.toUpperCase());
      if (isForced) {
        const entry = {
          ...localRec,
          ym,
          periodYm: ym,
          staffId: sid,
          staffName,
          branchCode: br,
          branch: br,
          compositeKey: ck,
          kpiTargetVnd: webVal,
          targetVnd: webVal,
          targetProfitVnd: webVal,
          hasKpi: webVal !== null,
          kpiStatusLabel: webVal !== null ? 'Đã giao KPI' : 'Chưa giao KPI',
          lastSyncedSheetTargetVnd: sheetVal,
          sheetSyncState: 'pending_writeback',
          rowExistsOnSheet: true,
          sourceRowNumber: sheetRec.sourceRowNumber || localRec.sourceRowNumber || null
        };
        targetsByCompositeKey[ck] = entry;
        targets[sid] = entry;
        pendingWebWritebacks.push({
          compositeKey: ck,
          staffId: sid,
          branchCode: br,
          webValue: webVal,
          sheetValue: sheetVal,
          sourceRowNumber: entry.sourceRowNumber,
          action: 'force_update_col_e'
        });
      } else if (isSkipped) {
        const entry = {
          ...localRec,
          ym,
          periodYm: ym,
          staffId: sid,
          staffName,
          branchCode: br,
          branch: br,
          compositeKey: ck,
          kpiTargetVnd: sheetVal,
          targetVnd: sheetVal,
          targetProfitVnd: sheetVal,
          hasKpi: sheetVal !== null,
          kpiStatusLabel: sheetVal !== null ? 'Đã giao KPI' : 'Chưa giao KPI',
          lastSyncedSheetTargetVnd: sheetVal,
          lastSyncedSheetAt: nowIso,
          sheetSyncState: 'synced',
          rowExistsOnSheet: true,
          sourceRowNumber: sheetRec.sourceRowNumber || localRec.sourceRowNumber || null
        };
        targetsByCompositeKey[ck] = entry;
        targets[sid] = entry;
        updatedFromSheet.push({
          compositeKey: ck,
          staffId: sid,
          branchCode: br,
          previousValue: webVal,
          newValue: sheetVal,
          action: 'kept_sheet_on_conflict'
        });
      } else {
        const entry = {
          ...localRec,
          ym,
          periodYm: ym,
          staffId: sid,
          staffName,
          branchCode: br,
          branch: br,
          compositeKey: ck,
          kpiTargetVnd: webVal,
          targetVnd: webVal,
          targetProfitVnd: webVal,
          hasKpi: webVal !== null,
          kpiStatusLabel: webVal !== null ? 'Đã giao KPI' : 'Chưa giao KPI',
          lastSyncedSheetTargetVnd: lastSynced !== undefined ? lastSynced : null,
          conflictSheetTargetVnd: sheetVal,
          sheetSyncState: 'conflict',
          rowExistsOnSheet: true,
          sourceRowNumber: sheetRec.sourceRowNumber || localRec.sourceRowNumber || null
        };
        targetsByCompositeKey[ck] = entry;
        targets[sid] = entry;
        conflicts.push({
          ym,
          staffId: sid,
          staffName,
          branchCode: br,
          compositeKey: ck,
          sourceRowNumber: entry.sourceRowNumber,
          webValue: webVal,
          sheetValue: sheetVal,
          lastSyncedSheetTargetVnd: lastSynced !== undefined ? lastSynced : null,
          reason: 'BOTH_WEB_AND_SHEET_CHANGED'
        });
      }
    }
  }

  const multiBranchSamePeriodStaff = [];
  for (const [sid, brSet] of branchesByStaff.entries()) {
    if (brSet.size > 1) {
      multiBranchSamePeriodStaff.push({ ym, staffId: sid, branches: Array.from(brSet).sort() });
    }
  }

  return {
    ok: conflicts.length === 0,
    status: conflicts.length > 0 ? 409 : 200,
    errorCode: conflicts.length > 0 ? 'KPI_SHEET_CONFLICT' : '',
    periodYm: ym,
    targets,
    targetsByCompositeKey,
    conflicts,
    updatedFromSheet,
    pendingWebWritebacks,
    multiBranchSamePeriodStaff,
    duplicateCompositeKeys: [],
    missingKpiLabel: 'Chưa giao KPI'
  };
}

/**
 * Build surgical Google Sheets writeback payloads for Cashflow Row-68 table (Thẻ 32 M03):
 *   - values:batchUpdate mutates EXCLUSIVELY column E on rows >= 69 for ym >= 2027-01
 *   - :append targets EXCLUSIVELY range A69:E (5 columns, NEVER touches F..Z)
 *   - Hard-blocks formula cells ('='), rows < 69, pre-2027 periods, duplicate sheet keys, and optimistic lock conflicts
 */
export function buildCashflowRow68WritebackPayloads({
  periodYm = '',
  entries = [],
  existingSheetParsed = null,
  tabName = CASHFLOW_KPI_TAB_NAME,
  forceOverwriteStaffIds = [],
  skipConflictStaffIds = []
} = {}) {
  const ym = normalizePeriodYm(periodYm);
  const cleanTab = sanitizeOpsText(tabName || CASHFLOW_KPI_TAB_NAME, 80) || CASHFLOW_KPI_TAB_NAME;
  const escapedTab = cleanTab.replace(/'/g, "''");

  if (!ym || !shouldUseCashflowKpiSource(ym)) {
    return {
      ok: false,
      status: 400,
      errorCode: 'PRE_2027_PERIOD_PROTECTED',
      sheetId: CASHFLOW_2026_2027_SHEET_ID,
      gid: CASHFLOW_KPI_TAB_GID,
      tabName: cleanTab,
      periodYm: ym,
      protectedColumns: [...FORBIDDEN_CASHFLOW_MUTATION_COLS],
      blockedReasons: ['PRE_2027_PERIOD_PROTECTED'],
      conflicts: [],
      batchUpdateData: [],
      batchUpdatePayload: null,
      appendRange: `'${escapedTab}'!A69:E`,
      appendValues: [],
      appendPayload: null
    };
  }

  const dupKeys = (existingSheetParsed?.duplicateCompositeKeys || []).filter((d) => d.ym === ym);
  if (dupKeys.length > 0) {
    return {
      ok: false,
      status: 409,
      errorCode: 'KPI_SHEET_DUPLICATE_KEY',
      sheetId: CASHFLOW_2026_2027_SHEET_ID,
      gid: CASHFLOW_KPI_TAB_GID,
      tabName: cleanTab,
      periodYm: ym,
      protectedColumns: [...FORBIDDEN_CASHFLOW_MUTATION_COLS],
      blockedReasons: ['KPI_SHEET_DUPLICATE_KEY'],
      duplicateCompositeKeys: dupKeys,
      conflicts: [],
      batchUpdateData: [],
      batchUpdatePayload: null,
      appendRange: `'${escapedTab}'!A69:E`,
      appendValues: [],
      appendPayload: null
    };
  }

  const liveByKey = new Map();
  const parsedMap = existingSheetParsed?.monthsByCompositeKey?.[ym];
  if (parsedMap && typeof parsedMap === 'object') {
    for (const [ck, rec] of Object.entries(parsedMap)) {
      if (rec && typeof rec === 'object') liveByKey.set(ck, rec);
    }
  } else if (Array.isArray(existingSheetParsed?.verticalRows)) {
    for (const rec of existingSheetParsed.verticalRows) {
      if (!rec || rec.ym !== ym) continue;
      const ck = rec.compositeKey || buildKpiCompositeKey(rec.staffId, rec.branchCode);
      if (ck) liveByKey.set(ck, rec);
    }
  }

  const forceSet = new Set(
    (Array.isArray(forceOverwriteStaffIds) ? forceOverwriteStaffIds : [])
      .map((x) => String(x || '').trim().toUpperCase())
      .filter(Boolean)
  );
  const skipSet = new Set(
    (Array.isArray(skipConflictStaffIds) ? skipConflictStaffIds : [])
      .map((x) => String(x || '').trim().toUpperCase())
      .filter(Boolean)
  );

  const batchUpdateData = [];
  const appendValues = [];
  const conflicts = [];
  const blockedReasons = [];

  for (const item of (Array.isArray(entries) ? entries : [])) {
    if (!item || typeof item !== 'object') continue;
    const staffId = sanitizeOpsText(item.staffId || '', 32).toUpperCase();
    if (!staffId) continue;
    const branchCode = formatCanonicalBranchCode(item.branchCode || item.branch || '') || sanitizeOpsText(item.branch || '', 24).toUpperCase();
    const compositeKey = buildKpiCompositeKey(staffId, branchCode);
    const staffName = sanitizeOpsText(item.staffName || staffId, 80);

    // Block formula injection in outgoing payload
    const rawOutgoing = item.rawValue !== undefined ? item.rawValue : item.kpiTargetVnd;
    if (
      (typeof rawOutgoing === 'string' && rawOutgoing.trim().startsWith('='))
      || (typeof staffName === 'string' && staffName.trim().startsWith('='))
    ) {
      blockedReasons.push(`FORMULA_IN_PAYLOAD_FORBIDDEN:${staffId}`);
      continue;
    }

    const kpiTargetVnd = normalizePositiveKpiTarget(
      item.kpiTargetVnd !== undefined ? item.kpiTargetVnd : (item.targetVnd ?? item.targetProfitVnd)
    );
    const cellEVal = kpiTargetVnd === null ? '' : kpiTargetVnd;
    const liveRow = liveByKey.get(compositeKey) || null;

    if (liveRow) {
      const rowNum = Number(liveRow.sourceRowNumber);
      if (!Number.isInteger(rowNum) || rowNum < CASHFLOW_KPI_ROW68_FIRST_DATA_ROW) {
        blockedReasons.push(`FORBIDDEN_ROW_BELOW_69:${staffId}:row_${rowNum}`);
        continue;
      }
      if (liveRow.hasFormulaOnCellE === true || String(liveRow.rawCellE || '').trim().startsWith('=')) {
        blockedReasons.push(`FORMULA_CELL_PROTECTED:E${rowNum}`);
        continue;
      }

      if (Object.prototype.hasOwnProperty.call(item, 'expectedLastSyncedSheetTargetVnd')) {
        const expectedVal = normalizePositiveKpiTarget(item.expectedLastSyncedSheetTargetVnd);
        const liveVal = normalizePositiveKpiTarget(liveRow.kpiTargetVnd);
        if (liveVal !== expectedVal && !forceSet.has(staffId) && !forceSet.has(compositeKey.toUpperCase())) {
          if (skipSet.has(staffId) || skipSet.has(compositeKey.toUpperCase())) {
            continue;
          }
          conflicts.push({
            ym,
            staffId,
            staffName,
            branchCode,
            compositeKey,
            sourceRowNumber: rowNum,
            webValue: kpiTargetVnd,
            sheetValue: liveVal,
            expectedLastSyncedSheetTargetVnd: expectedVal,
            reason: 'SHEET_CELL_E_CHANGED_SINCE_LAST_SYNC'
          });
          continue;
        }
      }

      batchUpdateData.push({
        range: `'${escapedTab}'!E${rowNum}`,
        majorDimension: 'ROWS',
        values: [[cellEVal]]
      });
    } else {
      const branchLabel = sanitizeOpsText(
        item.branchLabel || formatBranchDisplayLabel(branchCode) || branchCode,
        40
      );
      appendValues.push([ym, branchLabel, staffId, staffName, cellEVal]);
    }
  }

  if (conflicts.length > 0) {
    return {
      ok: false,
      status: 409,
      errorCode: 'KPI_SHEET_CONFLICT',
      sheetId: CASHFLOW_2026_2027_SHEET_ID,
      gid: CASHFLOW_KPI_TAB_GID,
      tabName: cleanTab,
      periodYm: ym,
      protectedColumns: [...FORBIDDEN_CASHFLOW_MUTATION_COLS],
      blockedReasons: ['KPI_SHEET_CONFLICT'],
      conflicts,
      batchUpdateData: [],
      batchUpdatePayload: null,
      appendRange: `'${escapedTab}'!A69:E`,
      appendValues: [],
      appendPayload: null
    };
  }

  if (blockedReasons.length > 0) {
    return {
      ok: false,
      status: 409,
      errorCode: blockedReasons[0],
      sheetId: CASHFLOW_2026_2027_SHEET_ID,
      gid: CASHFLOW_KPI_TAB_GID,
      tabName: cleanTab,
      periodYm: ym,
      protectedColumns: [...FORBIDDEN_CASHFLOW_MUTATION_COLS],
      blockedReasons,
      conflicts: [],
      batchUpdateData: [],
      batchUpdatePayload: null,
      appendRange: `'${escapedTab}'!A69:E`,
      appendValues: [],
      appendPayload: null
    };
  }

  const appendRange = `'${escapedTab}'!A69:E`;
  return {
    ok: true,
    status: 200,
    errorCode: '',
    sheetId: CASHFLOW_2026_2027_SHEET_ID,
    gid: CASHFLOW_KPI_TAB_GID,
    tabName: cleanTab,
    periodYm: ym,
    protectedColumns: [...FORBIDDEN_CASHFLOW_MUTATION_COLS],
    blockedReasons: [],
    conflicts: [],
    batchUpdateData,
    batchUpdatePayload: batchUpdateData.length > 0
      ? { valueInputOption: 'USER_ENTERED', data: batchUpdateData }
      : null,
    appendRange,
    appendValues,
    appendPayload: appendValues.length > 0
      ? { range: appendRange, majorDimension: 'ROWS', values: appendValues }
      : null
  };
}
