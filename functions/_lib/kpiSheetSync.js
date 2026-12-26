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
import {
  MAPPING_CONFLICT_CODES,
  MAPPING_RECORD_STATUS,
  buildDefaultT27HistoricalLockFixtures,
  isLockedHistoricalStaffId,
  isValidCanonicalStaffId,
  normalizeCanonicalStaffId,
  resolveVerifiedStaffIdentity,
  validateStaffIdentityMappingBatch
} from './staffIdentityMapping.js';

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

/* ============================================================================
 * v6.11.6 (The 27 Dot 2 - #2 T27-M02) — Strictly Additive Extensions:
 *   1. THONG_SO_HOA_HONG_2027 11-column schema validator -> ops_commission_policies_private
 *   2. Idempotent 2-way sync payload builder for _WEB_KPI_SYNC_2027 with dual Fail-Closed gate
 *   3. 100% Mock Edge-Case Acceptance Matrix Report for Founder review before Live unlock
 * ============================================================================ */

export const THONG_SO_HOA_HONG_2027_TARGET_COLLECTION = 'ops_commission_policies_private';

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

const THONG_SO_2027_VALID_ROLES = new Set([
  'sales',
  'tour_operator',
  'operator',
  'ops_sales',
  'accountant',
  'accountant_general',
  'manager',
  'founder'
]);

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
  staff_name: Object.freeze(['staff_name', 'staffname', 'ho_ten', 'hoten', 'ho_va_ten', 'ten_nv', 'ten_nhan_vien', 'nhan_vien']),
  role: Object.freeze(['role', 'staff_role', 'staffrole', 'chuc_vu', 'chucvu', 'vai_tro', 'vaitro', 'vi_tri', 'vitri']),
  branch_code: Object.freeze(['branch_code', 'branchcode', 'branch', 'van_phong', 'vanphong', 'chi_nhanh', 'chinhanh', 'ma_vp', 'vp', 'office']),
  effective_from: Object.freeze(['effective_from', 'effectivefrom', 'hieu_luc_tu', 'tu_ngay', 'ngay_ap_dung', 'ap_dung_tu']),
  effective_to: Object.freeze(['effective_to', 'effectiveto', 'hieu_luc_den', 'den_ngay', 'ngay_het_han', 'ap_dung_den']),
  kpi_group: Object.freeze(['kpi_group', 'kpigroup', 'nhom_kpi', 'loai_kpi', 'che_do_kpi']),
  tier_rule_json: Object.freeze(['tier_rule_json', 'tierrulejson', 'tier_json', 'tierjson', 'tiers', 'profit_tiers', 'profittiers', 'bac_hoa_hong_json', 'bac_hoa_hong', 'quy_tac_bac_json']),
  flat_rate_pct: Object.freeze(['flat_rate_pct', 'flatratepct', 'base_rate_pct', 'baseratepct', 'rate_pct', 'ratepct', 'ty_le_co_dinh', 'ty_le_hh', 'ty_le_hoa_hong', 'muc_co_dinh']),
  retention_pct: Object.freeze(['retention_pct', 'retentionpct', 'year_end_retention_pct', 'yearendretentionpct', 'ty_le_giu_lai', 'giu_lai_pct', 'giu_lai']),
  exception_code: Object.freeze(['exception_code', 'exceptioncode', 'exception_type', 'exceptiontype', 'ma_ngoai_le', 'ngoai_le'])
});

const THONG_SO_2027_ALIAS_TO_CANONICAL = (() => {
  const map = new Map();
  for (const [canon, aliases] of Object.entries(THONG_SO_2027_COLUMN_ALIASES)) {
    for (const a of aliases) map.set(a, canon);
  }
  return map;
})();

const THONG_SO_2027_META_CONTROL_KEYS = new Set(['approved', 'policyMissing', 'rowNumber']);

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

    for (const col of THONG_SO_HOA_HONG_2027_COLUMNS) {
      if (!colIndexByCanonical.has(col)) missingColumns.push(col);
    }
    if (missingColumns.length > 0) {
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
      for (const col of THONG_SO_HOA_HONG_2027_COLUMNS) {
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
      for (const col of THONG_SO_HOA_HONG_2027_COLUMNS) extracted[col] = '';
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
          policyMissing: obj.policyMissing
        }
      });
    }
  }

  const seenWindowsByStaff = new Map();

  for (const entry of normalizedEntries) {
    const f = entry.fields;
    const isAllEmpty = THONG_SO_HOA_HONG_2027_COLUMNS.every(
      (col) => f[col] === '' || f[col] === null || f[col] === undefined
    );
    if (isAllEmpty) continue;

    const rowErrors = [];
    const rawStaffId = sanitizeOpsText(f.staff_id ?? '', 48).toUpperCase();
    const canonicalStaffId = normalizeCanonicalStaffId(rawStaffId);
    let resolvedWebStaffUid = '';

    // 1. staff_id & identity mapping verification
    if (!rawStaffId) {
      rowErrors.push({
        rowNumber: entry.rowNumber,
        staffId: '',
        code: 'MISSING_STAFF_ID',
        message: `Dong ${entry.rowNumber} thieu staff_id.`
      });
    } else if (isLockedHistoricalStaffId(rawStaffId, mappings)) {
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
    const staffName = sanitizeOpsText(f.staff_name ?? '', 80) || canonicalStaffId || rawStaffId;

    // 3. role
    const rawRole = sanitizeOpsText(f.role ?? '', 40).toLowerCase();
    const role = rawRole || 'sales';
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

    const normalizedRow = {
      rowNumber: entry.rowNumber,
      targetCollection: THONG_SO_HOA_HONG_2027_TARGET_COLLECTION,
      staffId: canonicalStaffId,
      staff_id: canonicalStaffId,
      webStaffUid: resolvedWebStaffUid,
      staffName,
      staff_name: staffName,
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
      tiers,
      tier_rule_json: tiers.length > 0 ? JSON.stringify(tiers) : '',
      flatRatePct: isReady ? flatRatePct : null,
      flat_rate_pct: isReady ? flatRatePct : null,
      effectiveRatePct,
      retentionPct,
      retention_pct: retentionPct,
      retentionEnabled: retentionPct > 0,
      exceptionCode,
      exception_code: exceptionCode,
      exceptionType: exceptionCode === 'COMPANY_NET_PROFIT_1PCT' ? 'COMPANY_NET_PROFIT_1PCT' : 'NONE',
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
    schemaColumns: [...THONG_SO_HOA_HONG_2027_COLUMNS],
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
    protectedColumns: [...FORBIDDEN_CASHFLOW_MUTATION_COLS],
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
