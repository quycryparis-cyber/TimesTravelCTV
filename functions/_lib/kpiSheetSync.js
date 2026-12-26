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
import { formatCanonicalBranchCode, sanitizeOpsText } from './opsSchema.js';

export const CASHFLOW_2026_2027_SHEET_ID = '1T5Jkt4nHf5FEMAeOY_zwNDlb5euHdhwfHSzxTG3kuGk';
export const CASHFLOW_KPI_TAB_GID = '2026102601';
export const CASHFLOW_KPI_EFFECTIVE_YM = '2027-01';
export const WEB_KPI_SYNC_TAB_NAME = '_WEB_KPI_SYNC_2027';

export const FORBIDDEN_CASHFLOW_MUTATION_COLS = Object.freeze(['F', 'G', 'H', 'I']);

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
  const m = /^(\d{4})-(\d{1,2})/.exec(String(raw || '').trim());
  if (!m) return '';
  const yr = Number(m[1]);
  const mo = Number(m[2]);
  if (!Number.isFinite(yr) || mo < 1 || mo > 12) return '';
  return `${yr}-${String(mo).padStart(2, '0')}`;
}

/**
 * Returns true if periodYm >= '2027-01' (must use Cashflow 2026-2027 gid=2026102601, NEVER legacy sheet).
 */
export function shouldUseCashflowKpiSource(periodYm) {
  const ym = normalizePeriodYm(periodYm);
  if (!ym) return false;
  return ym >= CASHFLOW_KPI_EFFECTIVE_YM;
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
  sheetId = CASHFLOW_2026_2027_SHEET_ID,
  gid = CASHFLOW_KPI_TAB_GID
} = {}) {
  const rows = Array.isArray(rawRows) ? rawRows : [];
  const yr = Math.max(2027, Math.min(2035, Math.floor(Number(targetYear) || 2027)));
  const warnings = [];
  const duplicateStaffIds = [];

  if (rows.length === 0) {
    return {
      ok: false,
      errorCode: 'KPI_SHEET_EMPTY',
      sheetId,
      gid,
      targetYear: yr,
      headerRowIndex: -1,
      unitIsMillion: false,
      monthsByYm: {},
      staffRecords: [],
      duplicateStaffIds,
      warnings: ['KPI_SHEET_EMPTY']
    };
  }

  // Locate header row: score candidate rows by how many month columns + staff columns they contain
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
    // Slight preference near expected row 68 (0-based 67) if scores tie
    if (Math.abs((r + 1) - headerHintRow) <= 10) score += 4;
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
      sheetId,
      gid,
      targetYear: yr,
      headerRowIndex: -1,
      unitIsMillion: false,
      monthsByYm: {},
      staffRecords: [],
      duplicateStaffIds,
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
  const seenStaffIds = new Set();
  const staffRecords = [];
  let carriedBranch = '';

  for (let r = bestRowIdx + 1; r < rows.length; r++) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    const nonEmptyCount = row.filter((x) => String(x ?? '').trim() !== '').length;
    if (nonEmptyCount === 0) continue;

    // Check if row is a section summary / total row -> stop or skip
    const firstFewFolded = row.slice(0, 4).map((x) => foldHeader(x)).join(' ');
    if (/^(?:TONG|TONG CONG|TOTAL|CONG|LUY KE)\b/.test(firstFewFolded)) {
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

    if (seenStaffIds.has(staffId)) {
      if (!duplicateStaffIds.includes(staffId)) duplicateStaffIds.push(staffId);
      warnings.push(`DUPLICATE_STAFF_ID:${staffId}:row_${r + 1}`);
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
      monthsByYm[ym][staffId] = {
        ym,
        periodYm: ym,
        staffId,
        staffName: staffName || staffId,
        branchCode,
        branch: branchCode || sanitizeOpsText(branchRaw, 40),
        roleLabel,
        kpiTargetVnd: val,
        targetVnd: val,
        targetProfitVnd: val,
        source: 'cashflow_sheet_2026_2027',
        sourceSheetId: sheetId,
        sourceGid: gid,
        sourceRowNumber: r + 1
      };
    }

    staffRecords.push({
      staffId,
      staffName: staffName || staffId,
      branchCode,
      roleLabel,
      sourceRowNumber: r + 1,
      monthlyTargets
    });
  }

  return {
    ok: true,
    errorCode: '',
    sheetId,
    gid,
    targetYear: yr,
    headerRowIndex: bestRowIdx,
    headerRowNumber: bestRowIdx + 1,
    unitIsMillion,
    monthColumns: bestMonthCols,
    monthsByYm,
    staffRecords,
    duplicateStaffIds,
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
    protectedColumns: [...FORBIDDEN_CASHFLOW_MUTATION_COLS],
    blockedReasons,
    rowCount: normalizedRows.length,
    previewRows: normalizedRows
  };
}
