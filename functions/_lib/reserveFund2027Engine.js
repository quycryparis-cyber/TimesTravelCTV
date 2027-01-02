/**
 * Times Travel CTV v6.11.62 (Thẻ 35 M35.18 — upgraded from v6.11.11)
 * Reserve Fund 2027 Dynamic Catalog, Period Allocation & 2-Way Sheet Sync Engine
 * File: functions/_lib/reserveFund2027Engine.js
 *
 * Design guarantees:
 * - Preserves 100% backward compatibility with v6.11.11 Read-Through Cached Snapshot:
 *     * Default GET read uses `RESERVE_FUND_2027_SHEET_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly'`
 *       and reads ONLY `QUỸ DỰ PHÒNG!C5:C9` (NEVER mutates cell `B2`).
 * - Adds dynamic fund catalog (`DP-*`), period allocation (`fromMonth..toMonth`, integer division with
 *   remainder placed on the last active month, outside months = 0), and locked-month preservation.
 * - Supports 3-case Non-Destructive Drift Resolution between Firestore `ops_reserve_funds_2027` and Sheet `C5:C...`.
 * - Supports 2-way writeback via `RESERVE_FUND_2027_SHEET_WRITE_SCOPE = 'https://www.googleapis.com/auth/spreadsheets'`
 *   to `QUỸ DỰ PHÒNG` (insert new funds before `TỔNG`, expand `SUM` & statement tabs `AJ`/`AM` `COUNTIFS`),
 *   plus auxiliary 12-month matrix tab `_QUY_DP_PHAN_BO_2027` (0 mutation to `B2`, Fail-Closed if missing Editor/env).
 */
import { OPS_COLLECTIONS, getVnDateParts, sanitizeOpsText } from './opsSchema.js';
import {
  BANK_TX_DIRECTIONS,
  RESERVE_FUND_CODES_5,
  generateReserveFundCodeFromName,
  isValidDynamicReserveFundCode,
  normalizeReserveFundCode
} from './opsFinanceSchema.js';
import { resolveReconcile2027WritableSheetId } from './opsFirestore.js';

export const RESERVE_FUND_2027_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
export const RESERVE_FUND_2027_TAB_GID = '2026122391';
export const RESERVE_FUND_2027_TAB_NAME = 'QUỸ DỰ PHÒNG';
export const RESERVE_FUND_2027_ALLOC_TAB_NAME = '_QUY_DP_PHAN_BO_2027';
export const RESERVE_FUND_2027_COLLECTION = 'ops_reserve_funds_2027';
export const RESERVE_FUND_2027_BUDGET_RANGE = 'C5:C9';
export const RESERVE_FUND_2027_DYNAMIC_READ_RANGE = 'A5:C100';
export const RESERVE_FUND_2027_SHEET_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
export const RESERVE_FUND_2027_SHEET_WRITE_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
export const RESERVE_FUND_2027_SNAPSHOT_DOC_ID = 'reserve_fund_2027_snapshot';
export const RESERVE_FUND_2027_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes (within 15-30m spec)
export const RESERVE_FUND_2027_MUTATE_B2_FORBIDDEN = true;
export const RESERVE_FUND_2027_STATEMENT_TABS = Object.freeze([
  'TK công ty',
  'TK PL',
  'TK NTS',
  'Nguồn khác'
]);

export const RESERVE_FUND_2027_DISPLAY_LABELS = Object.freeze({
  'DP-DULICH': 'Du lịch nhân sự',
  'DP-YEP': 'YEP / Tổng kết năm',
  'DP-THUONG': 'Thưởng dự kiến',
  'DP-PHUCLOI': 'Phúc lợi nhân sự',
  'DP-KHAC': 'Dự phòng khác'
});

const DEFAULT_FUND_CODE_SET = new Set(RESERVE_FUND_CODES_5.map((x) => x.code));
const MEMORY_SNAPSHOT_CACHE = new Map();

export function clearReserveFund2027CacheForTest() {
  MEMORY_SNAPSHOT_CACHE.clear();
}

export function isDefaultReserveFundCode(code = '') {
  const norm = normalizeReserveFundCode(code, { allowDynamic: true });
  return Boolean(norm && DEFAULT_FUND_CODE_SET.has(norm));
}

/**
 * Parse a single Google Sheet budget cell value (number or Vietnamese formatted string) into positive VND integer or null.
 */
export function parseReserveFundBudgetCellValue(rawCell) {
  if (rawCell === null || rawCell === undefined) return null;
  if (typeof rawCell === 'number') {
    if (!Number.isFinite(rawCell) || rawCell <= 0) return null;
    return Math.round(rawCell);
  }
  const s = String(rawCell).trim();
  if (!s || s === '-' || s === '—') return null;
  const stripped = s
    .replace(/[đ₫vnd\s]/gi, '')
    .replace(/\.(?=\d{3}(?:\D|$))/g, '')
    .replace(/,(?=\d{3}(?:\D|$))/g, '')
    .replace(/,/g, '.');
  const num = Number(stripped);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num);
}

/**
 * Parse Google Sheets `QUỸ DỰ PHÒNG!C5:C9` 2D values array into a stable map keyed by `DP-DULICH..DP-KHAC`.
 */
export function parseReserveFundBudgetCellsC5C9(rawValues = []) {
  const rows = Array.isArray(rawValues) ? rawValues : [];
  const budgetsByCode = {};
  for (let i = 0; i < RESERVE_FUND_CODES_5.length; i += 1) {
    const def = RESERVE_FUND_CODES_5[i];
    const rowArr = Array.isArray(rows[i]) ? rows[i] : [rows[i]];
    const cellVal = rowArr[0];
    budgetsByCode[def.code] = parseReserveFundBudgetCellValue(cellVal);
  }
  return budgetsByCode;
}

/**
 * Normalize locked months array into sorted unique integers in [1..12].
 */
export function normalizeLockedMonths(raw = []) {
  const set = new Set();
  const src = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' ? raw.split(/[,;\s]+/) : []);
  for (const item of src) {
    const m = Math.floor(Number(item));
    if (Number.isFinite(m) && m >= 1 && m <= 12) set.add(m);
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Compute exact 12-month reserve fund allocation schedule for `fromMonth..toMonth`:
 * - Months outside `[fromMonth..toMonth]` (and not locked) receive `0`.
 * - Locked months ALWAYS keep their existing frozen monthly amounts untouched.
 * - Remaining budget is evenly integer-divided (`Math.floor`) across unlocked active months,
 *   with any rounding remainder placed on the LAST unlocked active month (0 drift!).
 */
export function computeReserveFundMonthlySchedule({
  annualBudget = null,
  fromMonth = 1,
  toMonth = 12,
  lockedMonths = [],
  existingMonthlyPlan = null
} = {}) {
  const fMonth = Math.floor(Number(fromMonth) || 1);
  const tMonth = Math.floor(Number(toMonth) || 12);
  if (fMonth < 1 || fMonth > 12 || tMonth < 1 || tMonth > 12 || fMonth > tMonth) {
    return {
      ok: false,
      errorCode: 'INVALID_ALLOCATION_PERIOD',
      message: 'Ky phan bo khong hop le (Tu thang phai nho hon hoac bang Den thang trong khoang 1..12).'
    };
  }

  const lockedList = normalizeLockedMonths(lockedMonths);
  const lockedSet = new Set(lockedList);
  const prevPlan = Array.isArray(existingMonthlyPlan) && existingMonthlyPlan.length === 12
    ? existingMonthlyPlan.map((v) => (v === null || v === undefined ? 0 : Math.max(0, Math.round(Number(v) || 0))))
    : new Array(12).fill(0);

  if (annualBudget === null || annualBudget === undefined || annualBudget === '') {
    const lockedSum = lockedList.reduce((acc, m) => acc + prevPlan[m - 1], 0);
    if (lockedSum > 0) {
      return {
        ok: false,
        errorCode: 'BUDGET_BELOW_LOCKED_MONTHS_SUM',
        lockedTotal: lockedSum,
        annualBudget: 0,
        message: 'Khong the xoa ngan sach nam vi da co thang khoa voi so tien da trich.'
      };
    }
    return {
      ok: true,
      budgetConfigured: false,
      annualBudget: null,
      fromMonth: fMonth,
      toMonth: tMonth,
      lockedMonths: lockedList,
      monthlyPlan: new Array(12).fill(null),
      sumPlan: 0
    };
  }

  const budget = Math.round(Number(annualBudget));
  if (!Number.isFinite(budget) || budget < 0) {
    return {
      ok: false,
      errorCode: 'INVALID_ANNUAL_BUDGET',
      message: 'Ngan sach nam phai la so nguyen khong am.'
    };
  }
  if (budget === 0) {
    const lockedSum = lockedList.reduce((acc, m) => acc + prevPlan[m - 1], 0);
    if (lockedSum > 0) {
      return {
        ok: false,
        errorCode: 'BUDGET_BELOW_LOCKED_MONTHS_SUM',
        lockedTotal: lockedSum,
        annualBudget: 0,
        message: 'Ngan sach nam khong duoc nho hon tong so tien cua cac thang da khoa.'
      };
    }
    return {
      ok: true,
      budgetConfigured: false,
      annualBudget: null,
      fromMonth: fMonth,
      toMonth: tMonth,
      lockedMonths: lockedList,
      monthlyPlan: new Array(12).fill(null),
      sumPlan: 0
    };
  }

  const monthlyPlan = new Array(12).fill(0);
  let lockedTotal = 0;
  for (const m of lockedList) {
    monthlyPlan[m - 1] = prevPlan[m - 1];
    lockedTotal += prevPlan[m - 1];
  }

  const remainingToDistribute = budget - lockedTotal;
  if (remainingToDistribute < 0) {
    return {
      ok: false,
      errorCode: 'BUDGET_BELOW_LOCKED_MONTHS_SUM',
      lockedTotal,
      annualBudget: budget,
      message: 'Ngan sach nam moi nho hon tong so tien cac thang da khoa.'
    };
  }

  const activeUnlockedMonths = [];
  for (let m = fMonth; m <= tMonth; m += 1) {
    if (!lockedSet.has(m)) activeUnlockedMonths.push(m);
  }

  if (activeUnlockedMonths.length === 0) {
    if (remainingToDistribute !== 0) {
      return {
        ok: false,
        errorCode: 'NO_UNLOCKED_MONTHS_IN_RANGE',
        lockedTotal,
        annualBudget: budget,
        message: 'Tat ca cac thang trong ky phan bo da bi khoa, khong the chia them chenh lech.'
      };
    }
  } else {
    const count = activeUnlockedMonths.length;
    const base = Math.floor(remainingToDistribute / count);
    const remainder = remainingToDistribute - (base * count);
    for (let i = 0; i < count; i += 1) {
      const m = activeUnlockedMonths[i];
      monthlyPlan[m - 1] = i === (count - 1) ? (base + remainder) : base;
    }
  }

  const sumPlan = monthlyPlan.reduce((acc, v) => acc + v, 0);
  return {
    ok: true,
    budgetConfigured: true,
    annualBudget: budget,
    fromMonth: fMonth,
    toMonth: tMonth,
    lockedMonths: lockedList,
    monthlyPlan,
    sumPlan
  };
}

/**
 * 3-Case Non-Destructive Drift Resolution between Firestore fund doc & Sheet cell `C`:
 *   Case 1 ('in_sync'): Sheet equals Firestore -> keep as-is.
 *   Case 2 ('rebalanced_from_sheet'): Sheet changed and >= lockedSum -> keep locked months intact, rebalance unlocked months.
 *   Case 3 ('drift_conflict_preserved'): Sheet < lockedSum -> preserve Firestore locked schedule & flag conflict warning.
 */
export function resolveReserveFundSheetDrift({
  firestoreFund = {},
  sheetAnnualBudget = null,
  lockedMonths = null
} = {}) {
  const fsBudget = parseReserveFundBudgetCellValue(firestoreFund?.annualBudget);
  const shBudget = parseReserveFundBudgetCellValue(sheetAnnualBudget);
  const effectiveLocked = normalizeLockedMonths(lockedMonths ?? firestoreFund?.lockedMonths ?? []);
  const fromMonth = Math.max(1, Math.min(12, Math.floor(Number(firestoreFund?.fromMonth) || 1)));
  const toMonth = Math.max(fromMonth, Math.min(12, Math.floor(Number(firestoreFund?.toMonth) || 12)));
  const existingPlan = Array.isArray(firestoreFund?.monthlyPlan) && firestoreFund.monthlyPlan.length === 12
    ? firestoreFund.monthlyPlan
    : null;

  if (shBudget === fsBudget || shBudget === null) {
    return {
      status: 'in_sync',
      driftDetected: false,
      driftConflict: false,
      annualBudget: fsBudget,
      monthlyPlan: existingPlan,
      lockedMonths: effectiveLocked,
      errorCode: ''
    };
  }

  const rebalanced = computeReserveFundMonthlySchedule({
    annualBudget: shBudget,
    fromMonth,
    toMonth,
    lockedMonths: effectiveLocked,
    existingMonthlyPlan: existingPlan
  });
  if (rebalanced.ok) {
    return {
      status: 'rebalanced_from_sheet',
      driftDetected: true,
      driftConflict: false,
      annualBudget: rebalanced.annualBudget,
      monthlyPlan: rebalanced.monthlyPlan,
      lockedMonths: effectiveLocked,
      previousAnnualBudget: fsBudget,
      errorCode: ''
    };
  }

  return {
    status: 'drift_conflict_preserved',
    driftDetected: true,
    driftConflict: true,
    annualBudget: fsBudget,
    sheetAnnualBudget: shBudget,
    monthlyPlan: existingPlan,
    lockedMonths: effectiveLocked,
    errorCode: rebalanced.errorCode || 'SHEET_BUDGET_BELOW_LOCKED_SUM'
  };
}

function normalizeAnnualBudgetsMap(raw = {}, allowDynamic = false) {
  const out = {};
  for (const def of RESERVE_FUND_CODES_5) {
    out[def.code] = null;
  }
  const codeOpts = allowDynamic ? { allowDynamic: true } : {};
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const code = normalizeReserveFundCode(item.code || item.reserveFundCode || item.fundCode || item.label || '', codeOpts);
      if (!code) continue;
      if (!allowDynamic && !(code in out)) continue;
      const val = parseReserveFundBudgetCellValue(
        item.annualBudget ?? item.yearlyBudget ?? item.nganSachNam ?? item.plannedBudget ?? item.amount
      );
      out[code] = val !== null ? val : (out[code] ?? null);
    }
    return out;
  }
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      const code = normalizeReserveFundCode(k, codeOpts);
      if (!code) continue;
      if (!allowDynamic && !(code in out)) continue;
      const val = (v && typeof v === 'object')
        ? parseReserveFundBudgetCellValue(v.annualBudget ?? v.yearlyBudget ?? v.nganSachNam ?? v.plannedBudget ?? v.amount)
        : parseReserveFundBudgetCellValue(v);
      out[code] = val !== null ? val : (out[code] ?? null);
    }
  }
  return out;
}

function parseIsoYearMonth(rawDate = '') {
  const s = String(rawDate || '').trim();
  const m = /^(\d{4})-(\d{1,2})/.exec(s);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return null;
  return {
    year,
    month,
    ym: `${year}-${String(month).padStart(2, '0')}`,
    date: /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : `${year}-${String(month).padStart(2, '0')}-01`
  };
}

function normalizeTxDirection(rawDir = 'OUT') {
  const u = String(rawDir || '').trim().toUpperCase();
  if (u === 'IN' || u === 'CREDIT' || u === 'THU' || u === 'PT' || u === 'RECEIPT') {
    return BANK_TX_DIRECTIONS.IN;
  }
  return BANK_TX_DIRECTIONS.OUT;
}

function buildEffectiveFundCatalog(annualBudgets = {}, fundsCatalog = [], options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const hasPersistedCatalog = Array.isArray(fundsCatalog) && fundsCatalog.length > 0;
  const onlyConfiguredOrPersisted = opts.onlyConfiguredOrPersisted === true;
  const budgetsByCode = normalizeAnnualBudgetsMap(annualBudgets, true);
  const catalogMap = new Map();
  const tombstonedCodes = new Set();

  if (hasPersistedCatalog) {
    for (const raw of fundsCatalog) {
      if (!raw || typeof raw !== 'object') continue;
      const code = normalizeReserveFundCode(raw.code || raw.fundCode || '', { allowDynamic: true });
      if (!code) continue;
      if (raw.archived === true || raw.deleted === true || raw.isDeleted === true) {
        tombstonedCodes.add(code);
        catalogMap.delete(code);
        continue;
      }
      if (tombstonedCodes.has(code)) continue;
      const existing = catalogMap.get(code);
      const defaultIdx = RESERVE_FUND_CODES_5.findIndex((d) => d.code === code);
      const defaultLabel = RESERVE_FUND_2027_DISPLAY_LABELS[code] || RESERVE_FUND_CODES_5[defaultIdx]?.label || code;
      const fromMonth = Math.max(1, Math.min(12, Math.floor(Number(raw.fromMonth) || existing?.fromMonth || 1)));
      const toMonth = Math.max(fromMonth, Math.min(12, Math.floor(Number(raw.toMonth) || existing?.toMonth || 12)));
      const lockedMonths = normalizeLockedMonths(raw.lockedMonths ?? existing?.lockedMonths ?? []);
      const explicitAnnual = raw.annualBudget !== undefined
        ? parseReserveFundBudgetCellValue(raw.annualBudget)
        : (existing?.annualBudget ?? budgetsByCode[code] ?? null);
      const rawPlan = Array.isArray(raw.monthlyPlan) && raw.monthlyPlan.length === 12
        ? raw.monthlyPlan.map((v) => (v === null || v === undefined ? null : Math.max(0, Math.round(Number(v) || 0))))
        : null;
      const hasCustomPeriod = fromMonth !== 1 || toMonth !== 12 || lockedMonths.length > 0 || rawPlan !== null;
      let monthlyPlan = rawPlan;
      if (!monthlyPlan && explicitAnnual !== null && explicitAnnual > 0 && hasCustomPeriod) {
        const sched = computeReserveFundMonthlySchedule({
          annualBudget: explicitAnnual,
          fromMonth,
          toMonth,
          lockedMonths
        });
        if (sched.ok) monthlyPlan = sched.monthlyPlan;
      }

      catalogMap.set(code, {
        code,
        label: sanitizeOpsText(raw.label || raw.name || existing?.label || defaultLabel, 80),
        annualBudget: explicitAnnual,
        fromMonth,
        toMonth,
        monthlyPlan,
        lockedMonths,
        lockVersion: Math.max(1, Math.floor(Number(raw.lockVersion) || existing?.lockVersion || 1)),
        isDefault: DEFAULT_FUND_CODE_SET.has(code),
        sortOrder: Number.isFinite(Number(raw.sortOrder))
          ? Number(raw.sortOrder)
          : (existing?.sortOrder || (defaultIdx >= 0 ? (defaultIdx + 1) : (catalogMap.size + 1))),
        sheetRowNumber: Number.isFinite(Number(raw.sheetRowNumber))
          ? Number(raw.sheetRowNumber)
          : (existing?.sheetRowNumber || (5 + catalogMap.size)),
        driftConflict: raw.driftConflict === true,
        driftStatus: raw.driftStatus || 'in_sync',
        updatedAt: sanitizeOpsText(raw.updatedAt || '', 40),
        updatedBy: sanitizeOpsText(raw.updatedBy || '', 120)
      });
    }
  } else if (onlyConfiguredOrPersisted) {
    // Strictly include only explicitly budgeted funds (NEVER auto-seed blank/unbudgeted defaults!)
    for (const [code, val] of Object.entries(budgetsByCode)) {
      if (val === null || val <= 0) continue;
      const defaultIdx = RESERVE_FUND_CODES_5.findIndex((d) => d.code === code);
      const defaultLabel = RESERVE_FUND_2027_DISPLAY_LABELS[code] || RESERVE_FUND_CODES_5[defaultIdx]?.label || code;
      catalogMap.set(code, {
        code,
        label: defaultLabel,
        annualBudget: val,
        fromMonth: 1,
        toMonth: 12,
        monthlyPlan: null,
        lockedMonths: [],
        lockVersion: 1,
        isDefault: DEFAULT_FUND_CODE_SET.has(code),
        sortOrder: defaultIdx >= 0 ? (defaultIdx + 1) : (catalogMap.size + 1),
        sheetRowNumber: 5 + catalogMap.size
      });
    }
  } else {
    // Legacy backward compatibility when fundsCatalog is empty (e.g. direct unit tests / Sheet C5:C9 read-through before Firestore docs exist)
    RESERVE_FUND_CODES_5.forEach((def, idx) => {
      catalogMap.set(def.code, {
        code: def.code,
        label: RESERVE_FUND_2027_DISPLAY_LABELS[def.code] || def.label,
        annualBudget: budgetsByCode[def.code] ?? null,
        fromMonth: 1,
        toMonth: 12,
        monthlyPlan: null,
        lockedMonths: [],
        lockVersion: 1,
        isDefault: true,
        sortOrder: idx + 1,
        sheetRowNumber: 5 + idx
      });
    });
    for (const [code, val] of Object.entries(budgetsByCode)) {
      if (!catalogMap.has(code) && val !== null && val > 0) {
        catalogMap.set(code, {
          code,
          label: code,
          annualBudget: val,
          fromMonth: 1,
          toMonth: 12,
          monthlyPlan: null,
          lockedMonths: [],
          lockVersion: 1,
          isDefault: false,
          sortOrder: catalogMap.size + 1,
          sheetRowNumber: 5 + catalogMap.size
        });
      }
    }
  }

  return Array.from(catalogMap.values()).sort((a, b) => (a.sortOrder - b.sortOrder) || a.code.localeCompare(b.code));
}

/**
 * Pure cumulative YTD Reserve Fund 2027 report calculation for selected Year & Month `M` (1..12).
 * Does NOT mutate Google Sheet cell B2; computes strictly in-memory from dynamic catalog + actual rows.
 * Backward compatible 100% with v6.11.11 signature `{ annualBudgets, actualTxRows, year, month }`.
 */
export function computeReserveFund2027Report({
  annualBudgets = {},
  fundsCatalog = [],
  actualTxRows = [],
  year = 2027,
  month = null,
  nowMs = Date.now(),
  onlyConfiguredOrPersisted = false
} = {}) {
  const vnNow = getVnDateParts(nowMs);
  const defaultMonth = Math.max(1, Math.min(12, Number(vnNow?.mm) || 1));
  const selectedYear = Math.max(2026, Math.min(2099, Math.floor(Number(year) || 2027)));
  const selectedMonth = Math.max(1, Math.min(12, Math.floor(Number(month) || defaultMonth)));
  const targetYm = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
  const catalog = buildEffectiveFundCatalog(annualBudgets, fundsCatalog, { onlyConfiguredOrPersisted });

  // Track archived/deleted catalog metadata so historical transactions remain preserved without re-seeding active list
  const archivedMetaByCode = new Map();
  if (Array.isArray(fundsCatalog)) {
    for (const raw of fundsCatalog) {
      if (!raw || typeof raw !== 'object') continue;
      if (raw.archived === true || raw.deleted === true || raw.isDeleted === true) {
        const c = normalizeReserveFundCode(raw.code || raw.fundCode || '', { allowDynamic: true });
        if (c) {
          archivedMetaByCode.set(c, {
            code: c,
            label: sanitizeOpsText(raw.label || raw.name || RESERVE_FUND_2027_DISPLAY_LABELS[c] || c, 80),
            archived: true,
            deleted: raw.deleted === true
          });
        }
      }
    }
  }
  const archivedByCode = {};

  const byCode = {};
  for (const def of catalog) {
    const annualBudget = def.annualBudget;
    const budgetConfigured = annualBudget !== null && annualBudget > 0;
    const hasCustomMonthlyPlan = Array.isArray(def.monthlyPlan) && def.monthlyPlan.length === 12
      && def.monthlyPlan.some((v) => v !== null && v !== undefined);

    let full12MonthlyPlan;
    if (!budgetConfigured) {
      full12MonthlyPlan = new Array(12).fill(null);
    } else if (hasCustomMonthlyPlan) {
      full12MonthlyPlan = def.monthlyPlan.map((v) => Math.max(0, Math.round(Number(v) || 0)));
    } else {
      // M16 Single Source of Truth (_QUY_DP_PHAN_BO_2027): ALWAYS integer floor + remainder in last active month (0 VND diff!)
      const sched = computeReserveFundMonthlySchedule({
        annualBudget,
        fromMonth: def.fromMonth,
        toMonth: def.toMonth,
        lockedMonths: def.lockedMonths
      });
      full12MonthlyPlan = sched.ok ? sched.monthlyPlan : new Array(12).fill(0);
    }

    const monthlyAccrual = budgetConfigured
      ? full12MonthlyPlan[selectedMonth - 1]
      : null;

    const accruedYtd = budgetConfigured
      ? full12MonthlyPlan.slice(0, selectedMonth).reduce((acc, v) => acc + (Number(v) || 0), 0)
      : null;

    const monthlyBuckets = [];
    let runningAccrued = 0;
    for (let m = 1; m <= selectedMonth; m += 1) {
      const mAcc = budgetConfigured ? full12MonthlyPlan[m - 1] : null;
      if (budgetConfigured) runningAccrued += mAcc;
      monthlyBuckets.push({
        month: m,
        ym: `${selectedYear}-${String(m).padStart(2, '0')}`,
        accruedMonth: mAcc,
        accruedYtd: budgetConfigured ? runningAccrued : null,
        isLocked: def.lockedMonths.includes(m),
        actualIn: 0,
        actualOut: 0,
        actualNetSpend: 0,
        cumulativeNetSpend: 0
      });
    }

    byCode[def.code] = {
      code: def.code,
      label: def.label,
      isDefault: def.isDefault,
      fromMonth: def.fromMonth,
      toMonth: def.toMonth,
      lockedMonths: [...def.lockedMonths],
      lockVersion: def.lockVersion,
      monthlyPlan: full12MonthlyPlan,
      sheetRowNumber: def.sheetRowNumber,
      driftConflict: def.driftConflict === true,
      driftStatus: def.driftStatus || 'in_sync',
      budgetConfigured,
      budgetStatusLabel: budgetConfigured ? 'Đã đặt ngân sách' : 'Chưa đặt ngân sách',
      annualBudget: budgetConfigured ? annualBudget : null,
      annualBudgetDisplay: budgetConfigured ? annualBudget : 'Chưa đặt ngân sách',
      plannedBudget: budgetConfigured ? annualBudget : 0,
      monthlyAccrual,
      accruedYtd,
      accruedToDate: accruedYtd,
      actualIn: 0,
      actualOut: 0,
      actualNetSpend: 0,
      spentYtd: 0,
      remainingBudget: budgetConfigured ? annualBudget : null,
      accrualMinusSpend: budgetConfigured ? accruedYtd : null,
      hasUnbudgetedSpendAlert: false,
      hasHistory: false,
      canDelete: true,
      canArchive: false,
      deleteActionMode: 'delete',
      monthlyBreakdown: monthlyBuckets,
      transactions: []
    };
  }

  for (const rawTx of (Array.isArray(actualTxRows) ? actualTxRows : [])) {
    if (!rawTx || typeof rawTx !== 'object') continue;
    const st = String(rawTx.status || '').trim().toLowerCase();
    if (rawTx.isDeleted === true || st === 'voided' || st === 'cancelled' || st === 'deleted' || st === 'pending') {
      continue;
    }
    // KT37.05: Strictly isolate Booking 2026 from Reserve Fund 2027 (pure rows skipped; mixed rows only count non-2026 amount)
    const txBooking2026Amt = Math.max(0, Math.round(Number(rawTx.booking2026AmountVnd ?? rawTx.booking2026Amount ?? 0) || 0));
    const isPureB26 = rawTx.booking2026Classification === 'PURE_2026'
      || rawTx.isPureBooking2026 === true
      || Number(rawTx.bookingYear) === 2026
      || (rawTx.isBooking2026 === true && rawTx.isMixedBooking2026 !== true && rawTx.booking2026Classification !== 'MIXED_2026_2027');
    if (isPureB26) continue;
    const parsedDate = parseIsoYearMonth(
      rawTx.txDate || rawTx.voucherDate || rawTx.entryDate || rawTx.ym || rawTx.month || rawTx.date || ''
    );
    if (!parsedDate || parsedDate.year !== selectedYear || parsedDate.month > selectedMonth) {
      continue;
    }
    const dir = normalizeTxDirection(rawTx.direction || rawTx.voucherType || 'OUT');
    const rawTxTotalAmt = Math.max(0, Math.round(Number(rawTx.amountVnd ?? rawTx.amount ?? 0) || 0));
    const hasCustomSplits = Array.isArray(rawTx.splits) && rawTx.splits.length > 0;
    const non2026Cap = (!hasCustomSplits && txBooking2026Amt > 0 && rawTxTotalAmt > 0)
      ? Math.max(0, rawTxTotalAmt - txBooking2026Amt)
      : null;
    const splits = hasCustomSplits
      ? rawTx.splits
      : [{
          code: rawTx.reserveFundCode || rawTx.fundCode || rawTx.dpCode || rawTx.code || '',
          amount: non2026Cap !== null ? non2026Cap : (rawTx.amountVnd ?? rawTx.amount ?? 0)
        }];

    for (const sp of splits) {
      if (sp?.isBooking2026 === true || sp?.isPureBooking2026 === true || Number(sp?.bookingYear) === 2026) continue;
      const code = normalizeReserveFundCode(sp?.code || sp?.reserveFundCode || sp?.fundCode || '', { allowDynamic: true });
      if (!code) continue;
      const amt = Math.max(0, Math.round(Number(sp?.amountVnd ?? sp?.amount) || 0));
      if (amt <= 0) continue;

      const txEntry = {
        txId: String(rawTx.txId || rawTx.voucherNo || rawTx.ledgerEntryId || rawTx.id || ''),
        txDate: parsedDate.date,
        ym: parsedDate.ym,
        month: parsedDate.month,
        direction: dir,
        amount: amt,
        signedSpend: dir === BANK_TX_DIRECTIONS.OUT ? amt : -amt,
        accountGroup: String(rawTx.fundAccountGroup || rawTx.accountGroup || ''),
        description: sanitizeOpsText(rawTx.description || rawTx.reason || rawTx.note || '', 200)
      };

      const rec = byCode[code];
      if (rec) {
        const bucket = rec.monthlyBreakdown[parsedDate.month - 1];
        if (dir === BANK_TX_DIRECTIONS.IN) {
          rec.actualIn += amt;
          if (bucket) bucket.actualIn += amt;
        } else {
          rec.actualOut += amt;
          if (bucket) bucket.actualOut += amt;
        }
        rec.transactions.push(txEntry);
      } else {
        // Preserve 100% of historical transactions for archived/deleted funds without resurrecting into active items
        if (!archivedByCode[code]) {
          const meta = archivedMetaByCode.get(code);
          archivedByCode[code] = {
            code,
            label: meta?.label || RESERVE_FUND_2027_DISPLAY_LABELS[code] || code,
            archived: true,
            deleted: meta?.deleted === true,
            actualIn: 0,
            actualOut: 0,
            actualNetSpend: 0,
            spentYtd: 0,
            hasHistory: true,
            transactions: []
          };
        }
        const arch = archivedByCode[code];
        if (dir === BANK_TX_DIRECTIONS.IN) arch.actualIn += amt;
        else arch.actualOut += amt;
        arch.transactions.push(txEntry);
      }
    }
  }

  let totalAnnualBudget = 0;
  let totalAccruedYtd = 0;
  let totalActualIn = 0;
  let totalActualOut = 0;
  let totalActualNetSpend = 0;
  let totalRemainingBudget = 0;
  let unbudgetedActualSpendVnd = 0;
  let archivedActualNetSpendVnd = 0;

  const items = catalog.map((def) => {
    const rec = byCode[def.code];
    rec.actualNetSpend = rec.actualOut - rec.actualIn;
    rec.spentYtd = rec.actualNetSpend;
    rec.hasHistory = rec.transactions.length > 0;
    rec.canDelete = !rec.hasHistory;
    rec.canArchive = rec.hasHistory;
    rec.deleteActionMode = rec.hasHistory ? 'archive' : 'delete';

    let runningSpend = 0;
    for (const b of rec.monthlyBreakdown) {
      b.actualNetSpend = b.actualOut - b.actualIn;
      runningSpend += b.actualNetSpend;
      b.cumulativeNetSpend = runningSpend;
    }

    rec.transactions.sort((a, b) => b.txDate.localeCompare(a.txDate) || a.txId.localeCompare(b.txId));

    if (rec.budgetConfigured) {
      rec.remainingBudget = rec.annualBudget - rec.actualNetSpend;
      rec.accrualMinusSpend = rec.accruedYtd - rec.actualNetSpend;
      rec.hasUnbudgetedSpendAlert = false;
      totalAnnualBudget += rec.annualBudget;
      totalAccruedYtd += rec.accruedYtd;
      totalRemainingBudget += rec.remainingBudget;
    } else {
      rec.remainingBudget = null;
      rec.accrualMinusSpend = null;
      rec.hasUnbudgetedSpendAlert = rec.actualNetSpend > 0;
      unbudgetedActualSpendVnd += rec.actualNetSpend;
    }

    totalActualIn += rec.actualIn;
    totalActualOut += rec.actualOut;
    totalActualNetSpend += rec.actualNetSpend;
    return rec;
  });

  const archivedItems = Object.values(archivedByCode).map((arch) => {
    arch.actualNetSpend = arch.actualOut - arch.actualIn;
    arch.spentYtd = arch.actualNetSpend;
    arch.transactions.sort((a, b) => b.txDate.localeCompare(a.txDate) || a.txId.localeCompare(b.txId));
    totalActualIn += arch.actualIn;
    totalActualOut += arch.actualOut;
    totalActualNetSpend += arch.actualNetSpend;
    archivedActualNetSpendVnd += arch.actualNetSpend;
    return arch;
  });

  return {
    year: selectedYear,
    month: selectedMonth,
    selectedMonth,
    targetMonth: targetYm,
    singleSourceTabName: RESERVE_FUND_2027_ALLOC_TAB_NAME,
    cumulativeYtd: true,
    mutatedSheetB2: false,
    affectsAccountingProfit: false,
    affectsLanAnhCommission: false,
    virtualCostWhenEmpty: 0,
    fundCount: items.length,
    items,
    byCode,
    archivedItems,
    archivedByCode,
    totals: {
      totalAnnualBudget,
      totalPlannedBudget: totalAnnualBudget,
      totalAccruedYtd,
      totalAccruedToDate: totalAccruedYtd,
      totalActualIn,
      totalActualOut,
      totalActualNetSpend,
      totalSpentYtd: totalActualNetSpend,
      totalRemainingBudget,
      unbudgetedActualSpendVnd,
      archivedActualNetSpendVnd
    }
  };
}

/**
 * M16 Single Source of Truth helper for Unified Summary Report (`ops-reports.js`):
 * Computes planned reserve fund accrual (`Trích dự phòng`, Dự kiến ONLY — never cashflow)
 * for any period (`month`, `quarter`, `year`) from `_QUY_DP_PHAN_BO_2027` 12-month schedule (0đ diff).
 * Funds without configured budget return `budgetConfigured: false`, `budgetStatusLabel: 'Chưa đặt ngân sách'`,
 * `periodAccrualVnd: null` (NEVER fake 0 virtual cost).
 */
export function computeReserveFundAccrualForPeriod({
  annualBudgets = {},
  fundsCatalog = [],
  periodType = 'month',
  year = 2027,
  month = null,
  quarter = null,
  onlyConfiguredOrPersisted = false
} = {}) {
  const catalog = buildEffectiveFundCatalog(annualBudgets, fundsCatalog, { onlyConfiguredOrPersisted });
  const pType = String(periodType || 'month').trim().toLowerCase();
  let startMonth = 1;
  let endMonth = 12;
  if (pType === 'month') {
    const m = Math.max(1, Math.min(12, Math.floor(Number(month) || 1)));
    startMonth = m;
    endMonth = m;
  } else if (pType === 'quarter') {
    const q = Math.max(1, Math.min(4, Math.floor(Number(quarter) || 1)));
    startMonth = (q - 1) * 3 + 1;
    endMonth = startMonth + 2;
  }

  let totalPeriodAccrualVnd = 0;
  let totalAnnualBudgetVnd = 0;
  let configuredFundsCount = 0;
  let unconfiguredFundsCount = 0;
  const byFund = [];

  for (const def of catalog) {
    const annualBudget = def.annualBudget;
    const budgetConfigured = annualBudget !== null && annualBudget > 0;
    if (!budgetConfigured) {
      unconfiguredFundsCount += 1;
      byFund.push({
        code: def.code,
        label: def.label,
        budgetConfigured: false,
        budgetStatusLabel: 'Chưa đặt ngân sách',
        annualBudgetVnd: null,
        periodAccrualVnd: null,
        monthlyPlan: new Array(12).fill(null)
      });
      continue;
    }

    configuredFundsCount += 1;
    totalAnnualBudgetVnd += annualBudget;
    const hasCustomMonthlyPlan = Array.isArray(def.monthlyPlan) && def.monthlyPlan.length === 12
      && def.monthlyPlan.some((v) => v !== null && v !== undefined);
    const full12 = hasCustomMonthlyPlan
      ? def.monthlyPlan.map((v) => Math.max(0, Math.round(Number(v) || 0)))
      : (computeReserveFundMonthlySchedule({
          annualBudget,
          fromMonth: def.fromMonth,
          toMonth: def.toMonth,
          lockedMonths: def.lockedMonths
        }).monthlyPlan || new Array(12).fill(0));

    let periodAccrualVnd = 0;
    for (let m = startMonth; m <= endMonth; m += 1) {
      periodAccrualVnd += Math.max(0, Math.round(Number(full12[m - 1]) || 0));
    }
    totalPeriodAccrualVnd += periodAccrualVnd;
    byFund.push({
      code: def.code,
      label: def.label,
      budgetConfigured: true,
      budgetStatusLabel: 'Đã đặt ngân sách',
      annualBudgetVnd: annualBudget,
      periodAccrualVnd,
      monthlyPlan: full12
    });
  }

  return {
    singleSourceTabName: RESERVE_FUND_2027_ALLOC_TAB_NAME,
    year: Math.floor(Number(year) || 2027),
    periodType: pType,
    startMonth,
    endMonth,
    configuredFundsCount,
    unconfiguredFundsCount,
    totalAnnualBudgetVnd,
    managementAccrualVnd: totalPeriodAccrualVnd,
    byFund
  };
}

/**
 * Pure planner for 2-way Google Sheets writeback (`QUỸ DỰ PHÒNG` + `_QUY_DP_PHAN_BO_2027` + `AJ`/`AM` on 4 tabs).
 * Guarantees:
 *   - NEVER mutates cell `B2` (`mutatedSheetB2: false`).
 *   - Keeps 5 default funds at rows 5..9 and inserts new funds before the `TỔNG` row.
 *   - Expands `TỔNG` row `SUM(C5:C{lastRow})..SUM(I5:I{lastRow})`.
 *   - Expands statement tabs col `AM` to `COUNTIFS('QUỸ DỰ PHÒNG'!$A$5:$A$100, "DP-*", 'QUỸ DỰ PHÒNG'!$A$5:$A$100, ...)`
 *     and data validation range for col `AJ` to `'QUỸ DỰ PHÒNG'!$A$5:$A${lastRow}`.
 */
export function buildReserveFundSheetSyncPlan({
  funds = [],
  year = 2027,
  nowIso = new Date().toISOString()
} = {}) {
  const ordered = buildEffectiveFundCatalog({}, funds);
  const startRow = 5;
  const lastFundRow = startRow + ordered.length - 1;
  const totalRow = lastFundRow + 1;

  const mainFundRows = ordered.map((f, idx) => {
    const rowNum = startRow + idx;
    const allocRowNum = 2 + idx;
    const annualVal = f.annualBudget !== null && f.annualBudget > 0 ? f.annualBudget : '';
    const allocTabRef = `'${RESERVE_FUND_2027_ALLOC_TAB_NAME}'`;
    return {
      rowNumber: rowNum,
      allocRowNumber: allocRowNum,
      code: f.code,
      label: f.label,
      valuesAC: [f.code, f.label, annualVal],
      formulasDE: [
        `=IF($C${rowNum}="","",INDEX(${allocTabRef}!$H${allocRowNum}:$S${allocRowNum},1,$B$2))`,
        `=IF($C${rowNum}="","",SUM(INDEX(${allocTabRef}!$H${allocRowNum}:$S${allocRowNum},1,1):INDEX(${allocTabRef}!$H${allocRowNum}:$S${allocRowNum},1,$B$2)))`
      ]
    };
  });

  const totalFormulas = ['C', 'D', 'E', 'F', 'G', 'H', 'I'].map((col) => `=SUM(${col}${startRow}:${col}${lastFundRow})`);
  const allocHeader = [
    'Mã quỹ',
    'Tên quỹ',
    'Năm',
    'Ngân sách năm',
    'Từ tháng',
    'Đến tháng',
    'Tháng khóa',
    'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12',
    'Cập nhật lúc',
    'LockVersion'
  ];
  const allocRows = ordered.map((f) => {
    const sched = (Array.isArray(f.monthlyPlan) && f.monthlyPlan.length === 12)
      ? f.monthlyPlan.map((v) => (v === null || v === undefined ? '' : Math.round(Number(v) || 0)))
      : (f.annualBudget > 0
        ? (computeReserveFundMonthlySchedule({
            annualBudget: f.annualBudget,
            fromMonth: f.fromMonth,
            toMonth: f.toMonth,
            lockedMonths: f.lockedMonths
          }).monthlyPlan || new Array(12).fill(''))
        : new Array(12).fill(''));
    return [
      f.code,
      f.label,
      year,
      f.annualBudget !== null && f.annualBudget > 0 ? f.annualBudget : '',
      f.fromMonth,
      f.toMonth,
      (f.lockedMonths || []).join(','),
      ...sched,
      f.updatedAt || nowIso,
      f.lockVersion || 1
    ];
  });

  // Safe non-destructive AM formula across 4 statement tabs (handles up to 95 dynamic DP-* funds without colliding with TỔNG)
  const statementAmFormula = `=MAP(AJ2:AJ5000,LAMBDA(code,IF(code="","",IF(COUNTIFS('${RESERVE_FUND_2027_TAB_NAME}'!$A$5:$A$100,"DP-*",'${RESERVE_FUND_2027_TAB_NAME}'!$A$5:$A$100,code)<>1,"Sai mã quỹ DP","Hợp lệ"))))`;
  const statementAjValidationRange = `'${RESERVE_FUND_2027_TAB_NAME}'!$A$${startRow}:$A$${lastFundRow}`;

  return {
    year,
    mutatedSheetB2: false,
    startRow,
    lastFundRow,
    totalRow,
    fundCount: ordered.length,
    mainTabName: RESERVE_FUND_2027_TAB_NAME,
    allocTabName: RESERVE_FUND_2027_ALLOC_TAB_NAME,
    mainValuesRange: `'${RESERVE_FUND_2027_TAB_NAME}'!A${startRow}:C${lastFundRow}`,
    mainValuesMatrix: mainFundRows.map((r) => r.valuesAC),
    mainFormulaRange: `'${RESERVE_FUND_2027_TAB_NAME}'!D${startRow}:E${lastFundRow}`,
    mainFormulasMatrix: mainFundRows.map((r) => r.formulasDE),
    totalSumRange: `'${RESERVE_FUND_2027_TAB_NAME}'!C${totalRow}:I${totalRow}`,
    totalSumValues: [totalFormulas],
    allocMatrixRange: `'${RESERVE_FUND_2027_ALLOC_TAB_NAME}'!A1:U${allocRows.length + 1}`,
    allocMatrix: [allocHeader, ...allocRows],
    statementTabs: [...RESERVE_FUND_2027_STATEMENT_TABS],
    statementAmFormula,
    statementAjValidationRange
  };
}

/**
 * 2-Way Google Sheets writeback for Reserve Fund 2027 (`QUỸ DỰ PHÒNG` + `_QUY_DP_PHAN_BO_2027`).
 * Strictly Fail-Closed if `RECONCILE_2027_SHEET_ID` is unconfigured or Service Account lacks Editor permission.
 */
export async function syncReserveFund2027ToGoogleSheet({
  env = {},
  config = {},
  sheetId = '',
  funds = [],
  year = 2027,
  isCreateNew = false,
  fetcher = fetch,
  getWriteToken = null
} = {}) {
  const writable = resolveReconcile2027WritableSheetId(env, config, sheetId);
  if (!writable.ok) {
    return {
      ok: false,
      synced: false,
      mutatedSheetB2: false,
      errorCode: writable.errorCode,
      message: writable.message
    };
  }
  const resolvedSheetId = writable.sheetId;
  const plan = buildReserveFundSheetSyncPlan({ funds, year });

  let token = '';
  try {
    token = typeof getWriteToken === 'function'
      ? await getWriteToken(env, fetcher, RESERVE_FUND_2027_SHEET_WRITE_SCOPE)
      : '';
  } catch (err) {
    return {
      ok: false,
      synced: false,
      mutatedSheetB2: false,
      sheetId: resolvedSheetId,
      errorCode: 'SHEETS_WRITE_TOKEN_ERROR',
      message: String(err?.message || 'Khong lay duoc token ghi Google Sheets.')
    };
  }
  if (!token) {
    return {
      ok: false,
      synced: false,
      mutatedSheetB2: false,
      sheetId: resolvedSheetId,
      errorCode: 'SHEETS_WRITE_TOKEN_UNAVAILABLE',
      message: 'Service Account chua san sang quyen ghi Google Sheets.'
    };
  }

  const authHeaders = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };

  // 1. Inspect spreadsheet tabs & current QUỸ DỰ PHÒNG rows
  const metaRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(resolvedSheetId)}?fields=sheets.properties(sheetId,title)`,
    { method: 'GET', headers: { Authorization: `Bearer ${token}` } }
  );
  if (!metaRes || !metaRes.ok) {
    const status = Number(metaRes?.status) || 0;
    return {
      ok: false,
      synced: false,
      mutatedSheetB2: false,
      sheetId: resolvedSheetId,
      httpStatus: status,
      errorCode: (status === 401 || status === 403) ? 'SHEET_EDITOR_PERMISSION_REQUIRED' : `SHEETS_META_HTTP_${status}`,
      message: 'Thieu quyen truy cap hoac Editor tren Google Sheet Doi soat 2027.'
    };
  }
  const metaJson = await metaRes.json().catch(() => ({}));
  const sheets = Array.isArray(metaJson?.sheets) ? metaJson.sheets : [];
  const mainSheet = sheets.find(
    (s) => String(s?.properties?.sheetId ?? '') === String(RESERVE_FUND_2027_TAB_GID)
      || String(s?.properties?.title || '').trim() === RESERVE_FUND_2027_TAB_NAME
  );
  const allocSheet = sheets.find((s) => String(s?.properties?.title || '').trim() === RESERVE_FUND_2027_ALLOC_TAB_NAME);

  const structuralRequests = [];
  if (!allocSheet) {
    structuralRequests.push({
      addSheet: {
        properties: {
          title: RESERVE_FUND_2027_ALLOC_TAB_NAME,
          hidden: true,
          gridProperties: { rowCount: 120, columnCount: 22 }
        }
      }
    });
  }

  // If inserting new fund(s) beyond current rows before TỔNG, insert rows cleanly before TỔNG
  if (isCreateNew && mainSheet?.properties?.sheetId !== undefined) {
    const curRange = encodeURIComponent(`'${RESERVE_FUND_2027_TAB_NAME}'!A5:A100`);
    const curRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(resolvedSheetId)}/values/${curRange}`,
      { method: 'GET', headers: { Authorization: `Bearer ${token}` } }
    ).catch(() => null);
    let currentFundCount = RESERVE_FUND_CODES_5.length;
    if (curRes && curRes.ok) {
      const curJson = await curRes.json().catch(() => ({}));
      const colA = Array.isArray(curJson?.values) ? curJson.values : [];
      const totalIdx = colA.findIndex((r) => String(r?.[0] || '').trim().toUpperCase().startsWith('TỔNG') || String(r?.[0] || '').trim().toUpperCase().startsWith('TONG'));
      if (totalIdx > 0) currentFundCount = totalIdx;
    }
    const rowsToInsert = Math.max(0, plan.fundCount - currentFundCount);
    if (rowsToInsert > 0) {
      const insertAtZeroBased = (plan.startRow - 1) + currentFundCount; // right before TỔNG
      structuralRequests.push({
        insertDimension: {
          range: {
            sheetId: mainSheet.properties.sheetId,
            dimension: 'ROWS',
            startIndex: insertAtZeroBased,
            endIndex: insertAtZeroBased + rowsToInsert
          },
          inheritFromBefore: true
        }
      });
    }
  }

  // Expand AJ data validation on all 4 statement tabs when dynamic funds > 5
  if (plan.fundCount > RESERVE_FUND_CODES_5.length) {
    for (const tabTitle of RESERVE_FUND_2027_STATEMENT_TABS) {
      const stSheet = sheets.find((s) => String(s?.properties?.title || '').trim() === tabTitle);
      if (stSheet?.properties?.sheetId === undefined) continue;
      structuralRequests.push({
        setDataValidation: {
          range: {
            sheetId: stSheet.properties.sheetId,
            startRowIndex: 1,
            endRowIndex: 5000,
            startColumnIndex: 35, // Column AJ (0-indexed = 35)
            endColumnIndex: 36
          },
          rule: {
            condition: {
              type: 'ONE_OF_RANGE',
              values: [{ userEnteredValue: `=${plan.statementAjValidationRange}` }]
            },
            showCustomUi: true,
            strict: false
          }
        }
      });
    }
  }

  if (structuralRequests.length > 0) {
    const structRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(resolvedSheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ requests: structuralRequests })
      }
    );
    if (!structRes || !structRes.ok) {
      const status = Number(structRes?.status) || 0;
      return {
        ok: false,
        synced: false,
        mutatedSheetB2: false,
        sheetId: resolvedSheetId,
        httpStatus: status,
        errorCode: (status === 401 || status === 403) ? 'SHEET_EDITOR_PERMISSION_REQUIRED' : `SHEETS_STRUCT_HTTP_${status}`,
        message: 'Khong du quyen Editor de cap nhat cau truc Google Sheet Quy du phong.'
      };
    }
  }

  // 2. Batch write values (QUỸ DỰ PHÒNG A5:C... + D5:E... linked to _QUY_DP_PHAN_BO_2027, TỔNG SUM row, _QUY_DP_PHAN_BO_2027 matrix, and AM2 $A$5:$A$100 formula on 4 tabs)
  const batchData = [
    { range: plan.mainValuesRange, majorDimension: 'ROWS', values: plan.mainValuesMatrix },
    { range: plan.mainFormulaRange, majorDimension: 'ROWS', values: plan.mainFormulasMatrix },
    { range: plan.totalSumRange, majorDimension: 'ROWS', values: plan.totalSumValues },
    { range: plan.allocMatrixRange, majorDimension: 'ROWS', values: plan.allocMatrix }
  ];
  for (const tabTitle of RESERVE_FUND_2027_STATEMENT_TABS) {
    if (sheets.some((s) => String(s?.properties?.title || '').trim() === tabTitle)) {
      batchData.push({
        range: `'${tabTitle.replace(/'/g, "''")}'!AM2`,
        majorDimension: 'ROWS',
        values: [[plan.statementAmFormula]]
      });
    }
  }

  const writeRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(resolvedSheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: batchData
      })
    }
  );
  if (!writeRes || !writeRes.ok) {
    const status = Number(writeRes?.status) || 0;
    return {
      ok: false,
      synced: false,
      mutatedSheetB2: false,
      sheetId: resolvedSheetId,
      httpStatus: status,
      errorCode: (status === 401 || status === 403) ? 'SHEET_EDITOR_PERMISSION_REQUIRED' : `SHEETS_WRITE_HTTP_${status}`,
      message: 'Khong du quyen Editor de ghi du lieu len Google Sheet Quy du phong.'
    };
  }

  return {
    ok: true,
    synced: true,
    mutatedSheetB2: false,
    sheetId: resolvedSheetId,
    scope: RESERVE_FUND_2027_SHEET_WRITE_SCOPE,
    mainValuesRange: plan.mainValuesRange,
    totalSumRange: plan.totalSumRange,
    allocTabName: plan.allocTabName,
    fundCount: plan.fundCount,
    syncedAt: new Date().toISOString()
  };
}

/**
 * Fetch annual budgets from Google Sheets `QUỸ DỰ PHÒNG!C5:C9` via strictly read-only GET.
 * Uses Read-Through Cache (memory + Firestore snapshot `ops_system_config/reserve_fund_2027_snapshot`, TTL 20m)
 * and Zero-Wipe fallback to last valid snapshot on 429/503/network errors.
 */
export async function loadReserveFund2027BudgetsReadThrough({
  env = {},
  saToken = '',
  dataEnv = 'pilot',
  year = 2027,
  sheetId = '',
  forceRefresh = false,
  nowMs = Date.now(),
  ttlMs = RESERVE_FUND_2027_CACHE_TTL_MS,
  fetcher = fetch,
  getReadOnlyToken = null,
  fsGetDocFn = null,
  fsPatchDocFn = null
} = {}) {
  const cleanEnv = String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  const cleanYear = Math.max(2026, Math.min(2099, Math.floor(Number(year) || 2027)));
  const resolvedSheetId = String(sheetId || env?.RECONCILE_2027_SHEET_ID || RESERVE_FUND_2027_SHEET_ID).trim();
  const projectKey = String(env?.FB_PROJECT_ID || env?.FIREBASE_PROJECT_ID || 'default');
  const cacheKey = `${projectKey}:${cleanEnv}:${cleanYear}:${resolvedSheetId}`;
  const effectiveTtl = Math.max(60_000, Math.min(30 * 60_000, Number(ttlMs) || RESERVE_FUND_2027_CACHE_TTL_MS));

  const memEntry = MEMORY_SNAPSHOT_CACHE.get(cacheKey);
  if (!forceRefresh && memEntry && (nowMs - memEntry.fetchedAtMs) < effectiveTtl) {
    return {
      ok: true,
      source: 'memory_cache',
      stale: false,
      sheetId: resolvedSheetId,
      tabGid: RESERVE_FUND_2027_TAB_GID,
      tabName: RESERVE_FUND_2027_TAB_NAME,
      range: RESERVE_FUND_2027_BUDGET_RANGE,
      scope: RESERVE_FUND_2027_SHEET_SCOPE,
      mutatedSheetB2: false,
      fetchedAt: memEntry.fetchedAt,
      budgetsByCode: { ...memEntry.budgetsByCode }
    };
  }

  let persistedSnapshot = null;
  if (typeof fsGetDocFn === 'function') {
    const snapDoc = await fsGetDocFn(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, RESERVE_FUND_2027_SNAPSHOT_DOC_ID, fetcher).catch(() => null);
    if (snapDoc?.exists && snapDoc.data && typeof snapDoc.data === 'object') {
      const d = snapDoc.data;
      const fetchedAtMs = Date.parse(d.fetchedAt || d.updatedAt || '') || 0;
      const parsed = normalizeAnnualBudgetsMap(d.budgetsByCode || d.annualBudgets || {}, true);
      persistedSnapshot = {
        budgetsByCode: parsed,
        fetchedAt: String(d.fetchedAt || d.updatedAt || ''),
        fetchedAtMs
      };
      if (!forceRefresh && fetchedAtMs > 0 && (nowMs - fetchedAtMs) < effectiveTtl) {
        MEMORY_SNAPSHOT_CACHE.set(cacheKey, persistedSnapshot);
        return {
          ok: true,
          source: 'firestore_snapshot_cache',
          stale: false,
          sheetId: resolvedSheetId,
          tabGid: RESERVE_FUND_2027_TAB_GID,
          tabName: RESERVE_FUND_2027_TAB_NAME,
          range: RESERVE_FUND_2027_BUDGET_RANGE,
          scope: RESERVE_FUND_2027_SHEET_SCOPE,
          mutatedSheetB2: false,
          fetchedAt: persistedSnapshot.fetchedAt,
          budgetsByCode: { ...parsed }
        };
      }
    }
  }

  // Read-Through GET from Google Sheets API (STRICTLY spreadsheets.readonly, NEVER writes B2!)
  let fetchError = '';
  try {
    const sheetToken = typeof getReadOnlyToken === 'function'
      ? await getReadOnlyToken(env, fetcher, RESERVE_FUND_2027_SHEET_SCOPE)
      : '';
    if (!sheetToken) {
      throw new Error('SHEETS_READONLY_TOKEN_UNAVAILABLE');
    }
    const rangeEncoded = encodeURIComponent(`'${RESERVE_FUND_2027_TAB_NAME}'!${RESERVE_FUND_2027_BUDGET_RANGE}`);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(resolvedSheetId)}/values/${rangeEncoded}?valueRenderOption=UNFORMATTED_VALUE`;
    const res = await fetcher(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${sheetToken}`,
        Accept: 'application/json'
      }
    });
    if (!res || !res.ok) {
      const status = res?.status || 0;
      throw Object.assign(new Error(`SHEETS_HTTP_${status}`), { status });
    }
    const data = await res.json();
    const budgetsByCode = parseReserveFundBudgetCellsC5C9(data?.values || []);
    const fetchedAt = new Date(nowMs).toISOString();
    const freshSnap = { budgetsByCode, fetchedAt, fetchedAtMs: nowMs };
    MEMORY_SNAPSHOT_CACHE.set(cacheKey, freshSnap);

    if (typeof fsPatchDocFn === 'function') {
      await fsPatchDocFn(
        env,
        saToken,
        OPS_COLLECTIONS.SYSTEM_CONFIG,
        RESERVE_FUND_2027_SNAPSHOT_DOC_ID,
        {
          snapshotId: RESERVE_FUND_2027_SNAPSHOT_DOC_ID,
          sheetId: resolvedSheetId,
          tabGid: RESERVE_FUND_2027_TAB_GID,
          tabName: RESERVE_FUND_2027_TAB_NAME,
          range: RESERVE_FUND_2027_BUDGET_RANGE,
          scope: RESERVE_FUND_2027_SHEET_SCOPE,
          year: cleanYear,
          budgetsByCode,
          fetchedAt,
          updatedAt: fetchedAt
        },
        fetcher
      ).catch(() => null);
    }

    return {
      ok: true,
      source: 'google_sheets_readonly',
      stale: false,
      sheetId: resolvedSheetId,
      tabGid: RESERVE_FUND_2027_TAB_GID,
      tabName: RESERVE_FUND_2027_TAB_NAME,
      range: RESERVE_FUND_2027_BUDGET_RANGE,
      scope: RESERVE_FUND_2027_SHEET_SCOPE,
      mutatedSheetB2: false,
      fetchedAt,
      budgetsByCode
    };
  } catch (err) {
    fetchError = String(err?.message || 'SHEETS_FETCH_FAILED');
  }

  // Zero-Wipe Fail-Safe: fall back to last known snapshot (memory or Firestore) with stale: true
  const fallback = memEntry || persistedSnapshot;
  if (fallback) {
    return {
      ok: true,
      source: memEntry ? 'memory_stale_fallback' : 'firestore_stale_fallback',
      stale: true,
      warning: fetchError,
      sheetId: resolvedSheetId,
      tabGid: RESERVE_FUND_2027_TAB_GID,
      tabName: RESERVE_FUND_2027_TAB_NAME,
      range: RESERVE_FUND_2027_BUDGET_RANGE,
      scope: RESERVE_FUND_2027_SHEET_SCOPE,
      mutatedSheetB2: false,
      fetchedAt: fallback.fetchedAt || '',
      budgetsByCode: { ...fallback.budgetsByCode }
    };
  }

  return {
    ok: true,
    source: 'empty_unconfigured_fallback',
    stale: true,
    warning: fetchError,
    sheetId: resolvedSheetId,
    tabGid: RESERVE_FUND_2027_TAB_GID,
    tabName: RESERVE_FUND_2027_TAB_NAME,
    range: RESERVE_FUND_2027_BUDGET_RANGE,
    scope: RESERVE_FUND_2027_SHEET_SCOPE,
    mutatedSheetB2: false,
    fetchedAt: '',
    budgetsByCode: normalizeAnnualBudgetsMap({})
  };
}

export { generateReserveFundCodeFromName, isValidDynamicReserveFundCode };
