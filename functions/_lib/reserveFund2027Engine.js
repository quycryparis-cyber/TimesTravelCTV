/**
 * Times Travel CTV v6.11.11 (Thẻ 29 Đợt 1 — #2)
 * Reserve Fund 2027 Read-Through Cached Snapshot Engine
 * File: functions/_lib/reserveFund2027Engine.js
 *
 * Design guarantees:
 * - Reads annual budgets from `C5:C9` of tab `QUỸ DỰ PHÒNG (gid=2026122391)` in
 *   Sheet `ĐỐI SOÁT 2027 (1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc)`.
 * - STRICTLY `spreadsheets.readonly` scope & HTTP GET ONLY — NEVER modifies cell `B2` or any cell on Sheet!
 * - Read-Through Cached Snapshot (in-memory + Firestore `ops_system_config/reserve_fund_2027_snapshot`,
 *   TTL = 20 minutes). On Google Sheets 429/503/network failure, returns last known snapshot with `stale: true`
 *   (Zero-Wipe: never resets configured budgets to 0).
 * - Computes cumulative YTD up to user-selected month `M` (1..12) on Web:
 *     * Configured (`annualBudget > 0`):
 *         monthlyAccrual = Math.round(annualBudget / 12)
 *         accruedYtd     = Math.round((annualBudget * M) / 12)   // 0 rounding drift at month 12!
 *         remainingBudget = annualBudget - spentYtd
 *     * Unconfigured (`annualBudget === null`):
 *         budgetConfigured = false, annualBudget = null, monthlyAccrual = null, accruedYtd = null,
 *         remainingBudget = null, spentYtd = actualOut - actualIn (alerts if > 0).
 * - Keeps 5 stable technical keys `DP-DULICH..DP-KHAC` in backend data contracts while providing clean
 *   business labels for M02-03/M02-04 UI.
 */
import { OPS_COLLECTIONS, sanitizeOpsText } from './opsSchema.js';
import {
  BANK_TX_DIRECTIONS,
  RESERVE_FUND_CODES_5,
  normalizeReserveFundCode
} from './opsFinanceSchema.js';

export const RESERVE_FUND_2027_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
export const RESERVE_FUND_2027_TAB_GID = '2026122391';
export const RESERVE_FUND_2027_TAB_NAME = 'QUỸ DỰ PHÒNG';
export const RESERVE_FUND_2027_BUDGET_RANGE = 'C5:C9';
export const RESERVE_FUND_2027_SHEET_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
export const RESERVE_FUND_2027_SNAPSHOT_DOC_ID = 'reserve_fund_2027_snapshot';
export const RESERVE_FUND_2027_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes (within 15-30m spec)
export const RESERVE_FUND_2027_MUTATE_B2_FORBIDDEN = true;

export const RESERVE_FUND_2027_DISPLAY_LABELS = Object.freeze({
  'DP-DULICH': 'Du lịch nhân sự',
  'DP-YEP': 'YEP / Tổng kết năm',
  'DP-THUONG': 'Thưởng dự kiến',
  'DP-PHUCLOI': 'Phúc lợi nhân sự',
  'DP-KHAC': 'Dự phòng khác'
});

const MEMORY_SNAPSHOT_CACHE = new Map();

export function clearReserveFund2027CacheForTest() {
  MEMORY_SNAPSHOT_CACHE.clear();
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
  // Strip currency suffix & thousand separators (. or , or spaces)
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

function normalizeAnnualBudgetsMap(raw = {}) {
  const out = {};
  for (const def of RESERVE_FUND_CODES_5) {
    out[def.code] = null;
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const code = normalizeReserveFundCode(item.code || item.reserveFundCode || item.fundCode || item.label || '');
      if (!code || !(code in out)) continue;
      const val = parseReserveFundBudgetCellValue(
        item.annualBudget ?? item.yearlyBudget ?? item.nganSachNam ?? item.plannedBudget ?? item.amount
      );
      if (val !== null) out[code] = val;
    }
    return out;
  }
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      const code = normalizeReserveFundCode(k);
      if (!code || !(code in out)) continue;
      const val = (v && typeof v === 'object')
        ? parseReserveFundBudgetCellValue(v.annualBudget ?? v.yearlyBudget ?? v.nganSachNam ?? v.plannedBudget ?? v.amount)
        : parseReserveFundBudgetCellValue(v);
      if (val !== null) out[code] = val;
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

/**
 * Pure cumulative YTD Reserve Fund 2027 report calculation for selected Year & Month `M` (1..12).
 * Does NOT mutate Google Sheet cell B2; computes strictly in-memory from annual budgets + actual rows.
 */
export function computeReserveFund2027Report({
  annualBudgets = {},
  actualTxRows = [],
  year = 2027,
  month = 6
} = {}) {
  const selectedYear = Math.max(2026, Math.min(2099, Math.floor(Number(year) || 2027)));
  const selectedMonth = Math.max(1, Math.min(12, Math.floor(Number(month) || 6)));
  const targetYm = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
  const budgetsByCode = normalizeAnnualBudgetsMap(annualBudgets);

  const byCode = {};
  for (const def of RESERVE_FUND_CODES_5) {
    const annualBudget = budgetsByCode[def.code];
    const budgetConfigured = annualBudget !== null && annualBudget > 0;
    const monthlyAccrual = budgetConfigured ? Math.round(annualBudget / 12) : null;
    const accruedYtd = budgetConfigured ? Math.round((annualBudget * selectedMonth) / 12) : null;
    const monthlyBuckets = [];
    for (let m = 1; m <= selectedMonth; m += 1) {
      const mAccruedYtd = budgetConfigured ? Math.round((annualBudget * m) / 12) : null;
      const prevAccruedYtd = budgetConfigured && m > 1 ? Math.round((annualBudget * (m - 1)) / 12) : 0;
      monthlyBuckets.push({
        month: m,
        ym: `${selectedYear}-${String(m).padStart(2, '0')}`,
        accruedMonth: budgetConfigured ? (mAccruedYtd - prevAccruedYtd) : null,
        accruedYtd: mAccruedYtd,
        actualIn: 0,
        actualOut: 0,
        actualNetSpend: 0,
        cumulativeNetSpend: 0
      });
    }
    byCode[def.code] = {
      code: def.code,
      label: RESERVE_FUND_2027_DISPLAY_LABELS[def.code] || def.label,
      budgetConfigured,
      annualBudget: budgetConfigured ? annualBudget : null,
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
    const parsedDate = parseIsoYearMonth(
      rawTx.txDate || rawTx.voucherDate || rawTx.entryDate || rawTx.ym || rawTx.month || rawTx.date || ''
    );
    if (!parsedDate || parsedDate.year !== selectedYear || parsedDate.month > selectedMonth) {
      continue;
    }
    const dir = normalizeTxDirection(rawTx.direction || rawTx.voucherType || 'OUT');
    const splits = Array.isArray(rawTx.splits) && rawTx.splits.length > 0
      ? rawTx.splits
      : [{
          code: rawTx.reserveFundCode || rawTx.fundCode || rawTx.dpCode || rawTx.code || '',
          amount: rawTx.amountVnd ?? rawTx.amount ?? 0
        }];

    for (const sp of splits) {
      const code = normalizeReserveFundCode(sp?.code || sp?.reserveFundCode || sp?.fundCode || '');
      if (!code || !byCode[code]) continue;
      const amt = Math.max(0, Math.round(Number(sp?.amountVnd ?? sp?.amount) || 0));
      if (amt <= 0) continue;

      const rec = byCode[code];
      const bucket = rec.monthlyBreakdown[parsedDate.month - 1];
      if (dir === BANK_TX_DIRECTIONS.IN) {
        rec.actualIn += amt;
        if (bucket) bucket.actualIn += amt;
      } else {
        rec.actualOut += amt;
        if (bucket) bucket.actualOut += amt;
      }
      rec.transactions.push({
        txId: String(rawTx.txId || rawTx.voucherNo || rawTx.ledgerEntryId || rawTx.id || ''),
        txDate: parsedDate.date,
        ym: parsedDate.ym,
        month: parsedDate.month,
        direction: dir,
        amount: amt,
        signedSpend: dir === BANK_TX_DIRECTIONS.OUT ? amt : -amt,
        accountGroup: String(rawTx.fundAccountGroup || rawTx.accountGroup || ''),
        description: sanitizeOpsText(rawTx.description || rawTx.reason || rawTx.note || '', 200)
      });
    }
  }

  let totalAnnualBudget = 0;
  let totalAccruedYtd = 0;
  let totalActualIn = 0;
  let totalActualOut = 0;
  let totalActualNetSpend = 0;
  let totalRemainingBudget = 0;
  let unbudgetedActualSpendVnd = 0;

  const items = RESERVE_FUND_CODES_5.map((def) => {
    const rec = byCode[def.code];
    rec.actualNetSpend = rec.actualOut - rec.actualIn;
    rec.spentYtd = rec.actualNetSpend;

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

  return {
    year: selectedYear,
    month: selectedMonth,
    selectedMonth,
    targetMonth: targetYm,
    cumulativeYtd: true,
    mutatedSheetB2: false,
    affectsAccountingProfit: false,
    affectsLanAnhCommission: false,
    virtualCostWhenEmpty: 0,
    items,
    byCode,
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
      unbudgetedActualSpendVnd
    }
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
      const parsed = normalizeAnnualBudgetsMap(d.budgetsByCode || d.annualBudgets || {});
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
