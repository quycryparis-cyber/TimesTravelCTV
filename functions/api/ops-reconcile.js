/**
 * Times Travel CTV v6.8.5 — Bank Statement Reconciliation, File Doi Soat / Ve MB 3-Tier Dedup,
 * Fund Ledgers (Tinh trang +chi/-thu), Review Queue, N-N Allocation & Bounded Loyalty Sync API
 * (functions/api/ops-reconcile.js)
 * Actions:
 *   - Read (Accountant / Founder / SuperAdmin): list_transactions, list_fund_ledgers, list_review_queue
 *   - Mutate (Strict Accountant ONLY -> 403 ACCOUNTANT_ONLY_MUTATION for Founder/Sales):
 *       import_transactions, import_reconcile_sheet, allocate, reverse_allocation,
 *       resolve_review_item, drain_pending_loyalty, resolve_grace_order
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_ITEM_STATUSES,
  OPS_LOYALTY_STATES,
  OPS_FUND_ACCOUNT_GROUPS,
  COMMIT_POOL_SHEET_PLAN_B,
  DISBURSEMENT_PROPOSAL_STATUSES,
  RECONCILE_2027_4TAB_COLS,
  RECONCILE_SPECIAL_SCENARIOS,
  classifyReconcileSpecialScenario,
  normalizeFundAccountGroup,
  isQrEligibleAccountGroup,
  isProtectedReconcile2027BankCol,
  isRecordTestData,
  resolveReconcile2027TabCols,
  normalizeCanonicalStaffId,
  formatCanonicalBranchCode,
  cleanOpsDocId,
  sanitizeOpsText,
  hashOrderCode,
  decodeOrderIndexEntry,
  buildPendingLoyaltyIndexDocId,
  buildQrBankEventLockKey,
  mergeActivePendingPtcNos,
  getVnDateParts,
  isOrderExcludedFromReporting,
  isCheckboxRbacSource,
  OPS_LIVE_SAFETY_GATE_DEFAULTS,
  resolveLiveSafetyGates,
  isLanAnhGeneralAccountant
} from '../_lib/opsSchema.js';
import { appendCrmCashEvent } from '../_lib/crmSyncHelper.js';
import {
  TINGEE_PAYMENT_NOTIFICATION_TYPE,
  dispatchReceiptNotificationAfterCommit
} from '../_lib/fcmEdgePush.js';
import { bumpNotifStamp } from '../_lib/opsCtvNotificationBridge.js';
import {
  ACCOUNTING_SUBROLES,
  ACCOUNTING_PERIOD_CHECKLIST_ITEMS,
  VOUCHER_TYPES,
  EXTENDED_VOUCHER_TYPES,
  ACCOUNT_GROUPS,
  ACCOUNT_GROUP_BITS,
  BUSINESS_CATEGORIES,
  OPEX_GROUPS,
  VOUCHER_SCOPES,
  ACCOUNTING_IMPACTS,
  BANK_TX_DIRECTIONS,
  ALLOCATION_STATUSES,
  REVERSAL_MODES,
  RECONCILE_2027_CATEGORIES_30,
  OFFICE_INCOME_CATEGORIES_4,
  RECONCILE_2027_CATEGORIES_34,
  RECONCILE_2027_ROW_COLORS,
  RECONCILE_2027_V23_1_MAPPING,
  RECONCILE_2027_SOURCE_TABS,
  RECONCILE_2027_ROW_ERROR_REASONS,
  assertFinanceWriteAllowed,
  buildCanonicalTxLockId,
  computeReconcileIdempotencyKeyAsync,
  evaluatePendingReceiptAction,
  normalizeReconcileTxRef,
  validateReconcile2027Row,
  normalizeAccountGroup,
  buildCanonicalTxFingerprints,
  computeFundLedgerDelta,
  isOfficeIncomeCategory,
  normalizeReconcile2027Category,
  validateReconcile2027CategoryDirection,
  evaluateDirectorBookingReceiptException,
  normalizeReserveFundCode,
  parseMultiOrderAllocationCell,
  canExportOfficialReceiptPdf,
  isVerifiedCashVoucher,
  OUTSIDE_PC_APPROVAL_STATUSES,
  OUTSIDE_PC_DISBURSEMENT_STATUSES,
  OUTSIDE_VOUCHER_STATUS_LABELS,
  RECONCILE_2027_DYNAMIC_HEADER_SPECS,
  resolveReconcile2027DynamicHeaders,
  guardReconcile2027FormulaCells,
  evaluateMultiOrderReimportSafety,
  parseBooking2026Cell,
  computeMixedBooking2026Remaining,
  isBooking2026ExcludedFrom2027Pnl,
  get2027OnlyAmountVnd,
  validateBooking2026ReserveConflict
} from '../_lib/opsFinanceSchema.js';
import {
  assertAccountingSubroleAllowed,
  assertCanClassifyCashflow,
  canClassifyCashflowActor,
  canManageTestDataFlagActor,
  resolveAccountingSubrole,
  canActorActAsFounder,
  canActorCreateOutsideVoucher,
  canActorDisburseApprovedPc
} from '../_lib/opsPolicyGuards.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsPatchDoc,
  fsBatchGetDocs,
  fsListCollection,
  fsDrainCollection,
  fsRunQuery,
  fsDocName,
  runFirestoreTransaction,
  allocateCanonicalPcBatchInTx,
  allocateCounterBatchInTx,
  allocatePaddedCounterInTx,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  enforceOrderNotLocked,
  canActorMutateVouchers,
  buildOrderActivePtcHydration,
  isPilotPersonaReadOnly,
  assertNotReadOnlyPersona,
  getGoogleSheetsDriveSaToken,
  assertNotForbiddenTemplateSheet,
  resolveReconcile2027SheetId,
  resolveReconcile2027WritableSheetId
} from '../_lib/opsFirestore.js';
import {
  DEFAULT_TIERS,
  SALES_POINTS_RULES,
  CTV_POINTS_CHANNEL_RATES,
  cleanLoyaltyDocId,
  buildCanonicalLoyaltyKey,
  buildCreditEntryId,
  buildPilotIsolatedDocId,
  creditCtvLoyaltyBatchForSingleCtvInTx,
  reverseCtvLoyaltyInTx,
  adjustCtvLoyaltyDeltaInTx,
  queuePendingLoyaltyInTx,
  maturePendingLoyaltyInTx,
  isOrderCheckedOutVn,
  computeEligibleHotelRoomNights,
  resolveCtvPointRateForOrder,
  resolveOrderReversalPoints
} from '../_lib/loyaltyCore.js';
import {
  buildDebitTxAllocOutIdemKey,
  buildDebitTxUseIdemKey,
  isDebitTxUseLockActive,
  extractPcVoucherCodeFromRow,
  evaluateDebitStatementRowForAutoPc,
  evaluateDebitStatementRowMatchFirst,
  applyMatchedDebitToExistingPcDoc,
  recomputeOrderPaymentSchedulesFifo,
  buildAutoPcVoucherDoc
} from '../_lib/debitAutoPcEngine.js';
import {
  AGKK_DEFAULT_SHEET_ID,
  AGKK_SUPPLIERS,
  AGKK_TX_TYPES,
  normalizeAgKkSupplierCode,
  getAgKkSupplierMeta,
  normalizeAgKkPeriod,
  evaluateAgKkBankVerificationGate,
  buildAgKkTransactionIdemKey,
  parseAgKkSheetSnapshot,
  validateAgKkOpeningBalanceUniqueness,
  validateAgKkTransactionInput,
  computeAgKkLedgerSummary,
  deduplicateAgKkSupplierReportRows,
  reconcileAgKkOrdersWithReport,
  buildAgKkSheetBatchUpdate,
  assertAgKkBatchUpdateSafety
} from '../_lib/agKkFundEngine.js';

const MAX_IMPORT_TX_PER_CALL = 100;
const MAX_RECONCILE_ROWS_PER_CALL = 10;
const MAX_RECONCILE_UNIQUE_ORDERS_PER_CALL = OPS_CONSTANTS.MAX_RECONCILE_ORDERS_PER_CALL;
const MAX_RECONCILE_ALLOCATIONS_PER_CALL = 20;

/**
 * v6.8.25 (#3): Reconcile 2027 operational specification.
 * - Up to 5,000 rows per sheet (beyond legacy 500-row ceiling) with >= 80% (4,000 rows) capacity warning.
 * - No email scanning, no Tourkit dependency, 2026 files untouched.
 * - Only yellow confirmation columns L (Company) / W (Phuong Linh) trigger atomic receipt issuance;
 *   suggestion columns Q / X are strictly read-only.
 */
export const RECONCILE_2027_SPEC = Object.freeze({
  startDate: '2027-01-01',
  maxRows: 5000,
  warnThresholdRatio: 0.8,
  warnRows: 4000,
  companyPasteRange: 'A2:J5000',
  phuongLinhPasteRange: 'A2:U5000',
  companyConfirmCol: 'L',
  phuongLinhConfirmCol: 'W',
  companySuggestCol: 'Q',
  phuongLinhSuggestCol: 'X',
  companyReasonCol: 'R',
  phuongLinhReasonCol: 'AA',
  emailScanEnabled: false,
  tourkitEnabled: false
});

export const RECONCILE_2027_EDITABLE_SHEET_COLS = Object.freeze(['L', 'N', 'O', 'U', 'V', 'W', 'Y', 'Z', 'AC', 'AD', 'AI', 'AJ', 'AN', 'AO']);
export const RECONCILE_2027_FORMULA_PROTECTED_COLS = Object.freeze([
  'M', 'P', 'Q', 'R', 'S', 'X', 'AE', 'AF', 'AG', 'AH', 'AK', 'AL', 'AM'
]);

export const BOOKING_2026_CLASSIFICATIONS = Object.freeze({
  NONE_2027: 'NONE_2027',
  PURE_2026: 'PURE_2026',
  MIXED_2026_2027: 'MIXED_2026_2027'
});
export const BOOKING_2026_SYNC_STATES = Object.freeze({
  SYNCED: 'SYNCED',
  PENDING_SHEET_WRITEBACK: 'PENDING_SHEET_WRITEBACK',
  CONFLICT_PENDING_VERIFY: 'CONFLICT_PENDING_VERIFY',
  SHEET_GATE_OFF: 'SHEET_GATE_OFF'
});
export const BOOKING_2026_SHEET_COLOR_HEX = '#E8F0FE';
const BOOKING_2026_VIEW_ACTIONS = new Set(['list_booking_2026']);
const BOOKING_2026_WRITE_ACTIONS = new Set(['classify_booking_2026']);

/**
 * Thẻ 32 M07/M08: Direct 4-tab statement sources (ZERO dependency on legacy 2 summary tabs).
 */
export const RECONCILE_2027_4TAB_DIRECT_SOURCES = Object.freeze({
  dependsOnLegacySummaryTabs: false,
  tabs: RECONCILE_2027_4TAB_COLS
});

/**
 * Thẻ 32 M08: Tingee / HENO package purchase block (Q:AE) on tab "ĐỐI SOÁT QR TINGEE" (gid=192775602).
 * - Protects formula column AA (AA7, AA8, ...) from any overwrite.
 * - Counts column U (actualPaidVnd) into cash outflow ONLY when column AC === 'Đã đối soát'.
 */
export const TINGEE_PACKAGE_BLOCK_QAE_SPEC = Object.freeze({
  tabName: 'ĐỐI SOÁT QR TINGEE',
  gid: 192775602,
  dataStartRow: 7,
  colStart: 'Q',
  colEnd: 'AE',
  actualPaidCol: 'U',
  protectedFormulaCol: 'AA',
  protectedFormulaCellExample: 'AA7',
  reconcileStatusCol: 'AC',
  requiredReconcileStatus: 'Đã đối soát'
});

function sheetColLetterToNum(col) {
  let n = 0;
  const up = String(col || '').trim().toUpperCase();
  for (let i = 0; i < up.length; i += 1) {
    n = n * 26 + (up.charCodeAt(i) - 64);
  }
  return n;
}

function foldViLowerSimple(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function assertTingeePackageFormulaAA7Protected(ranges = []) {
  const list = Array.isArray(ranges) ? ranges : [ranges];
  const aaColNum = sheetColLetterToNum('AA');
  const qColNum = sheetColLetterToNum('Q');
  const aeColNum = sheetColLetterToNum('AE');
  const rangeRe = /^(?:(?:'[^']+'|[^!]+)!)?([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/i;

  for (const rawRange of list) {
    const rStr = String(rawRange || '').trim();
    const m = rangeRe.exec(rStr);
    if (!m) {
      throw Object.assign(new Error(`Invalid Tingee Q:AE range: ${rStr}`), {
        status: 400,
        code: 'INVALID_TINGEE_PACKAGE_RANGE'
      });
    }
    const cStart = sheetColLetterToNum(m[1]);
    const cEnd = sheetColLetterToNum(m[3] || m[1]);
    const rStart = m[2] ? Number(m[2]) : 1;
    const rEnd = m[4] ? Number(m[4]) : (m[2] ? Number(m[2]) : 1);
    if (rStart < 7 || rEnd < 7) {
      throw Object.assign(new Error(`Tingee Q:AE write blocked on header/summary row < 7 (${rStr}).`), {
        status: 409,
        code: 'TINGEE_AA7_FORMULA_PROTECTED'
      });
    }
    if (cStart < qColNum || cEnd > aeColNum || cEnd < cStart) {
      throw Object.assign(new Error(`Tingee Q:AE write out of Q:AE bounds (${rStr}).`), {
        status: 409,
        code: 'TINGEE_AA7_FORMULA_PROTECTED'
      });
    }
    if (cStart <= aaColNum && aaColNum <= cEnd) {
      throw Object.assign(
        new Error(`Cấm ghi đè cột công thức AA (bao gồm AA7) trên khối mua gói Tingee Q:AE (${rStr}).`),
        { status: 409, code: 'TINGEE_AA7_FORMULA_PROTECTED', range: rStr }
      );
    }
  }
  return { ok: true, formulaAA7Protected: true };
}

export function buildTingeePackageSafeWriteRanges(rowIndex, fields = {}, tabName = TINGEE_PACKAGE_BLOCK_QAE_SPEC.tabName) {
  const r = Math.floor(Number(rowIndex));
  if (!Number.isFinite(r) || r < 7) {
    throw Object.assign(new Error(`Row index for Tingee Q:AE must be >= 7 (got ${rowIndex}).`), {
      status: 409,
      code: 'TINGEE_AA7_FORMULA_PROTECTED'
    });
  }
  const f = fields && typeof fields === 'object' ? fields : {};
  const data = [];
  const leftCols = [
    ['Q', f.voucherDate],
    ['R', f.entryType],
    ['S', f.packageCode],
    ['T', f.invoiceAmountVnd],
    ['U', f.actualPaidVnd],
    ['V', f.fundingSource],
    ['W', f.bankStatementRowId],
    ['X', f.pcVoucherNo],
    ['Y', f.quotaGranted],
    ['Z', f.quotaUsed]
  ];
  const rightCols = [
    ['AB', f.expiryDate],
    ['AC', f.reconcileStatus],
    ['AD', f.invoiceRef],
    ['AE', f.note]
  ];
  // Strictly emit cell ranges skipping AA{r} so AA7 formula is NEVER touched
  for (const [col, val] of [...leftCols, ...rightCols]) {
    if (val === undefined) continue;
    const range = `'${tabName}'!${col}${r}`;
    assertTingeePackageFormulaAA7Protected([range]);
    data.push({ range, majorDimension: 'ROWS', values: [[val === null ? '' : val]] });
  }
  return {
    ok: true,
    rowIndex: r,
    formulaAA7Protected: true,
    batchUpdatePayload: { valueInputOption: 'RAW', data }
  };
}

export function evaluateTingeePackageBlockQAE(rawRows = [], { startRow = 7 } = {}) {
  const list = Array.isArray(rawRows) ? rawRows : [];
  let reconciledCashOutflowVnd = 0;
  let excludedUnreconciledVnd = 0;
  let includedCount = 0;
  let excludedCount = 0;
  const rows = [];

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    let rowIndex = startRow + i;
    let packageCode = '';
    let actualPaidVnd = 0;
    let reconcileStatus = '';
    let formulaCellAA = '';
    let bankStatementRowId = '';
    let pcVoucherNo = '';

    if (Array.isArray(item)) {
      packageCode = sanitizeOpsText(item[2] ?? '', 80).toUpperCase();
      actualPaidVnd = parseSheetMoneyVnd(item[4]);
      bankStatementRowId = sanitizeOpsText(item[6] ?? '', 80).toUpperCase();
      pcVoucherNo = sanitizeOpsText(item[7] ?? '', 48).toUpperCase();
      formulaCellAA = String(item[10] ?? '');
      reconcileStatus = sanitizeOpsText(item[12] ?? '', 80);
    } else if (item && typeof item === 'object') {
      rowIndex = Number(item.rowIndex) || (startRow + i);
      packageCode = sanitizeOpsText(item.packageCode ?? item.S ?? item.colS ?? '', 80).toUpperCase();
      actualPaidVnd = parseSheetMoneyVnd(item.actualPaidVnd ?? item.U ?? item.colU ?? 0);
      bankStatementRowId = sanitizeOpsText(item.bankStatementRowId ?? item.W ?? item.colW ?? '', 80).toUpperCase();
      pcVoucherNo = sanitizeOpsText(item.pcVoucherNo ?? item.X ?? item.colX ?? '', 48).toUpperCase();
      formulaCellAA = String(item.formulaCellAA ?? item.AA ?? item.colAA ?? '');
      reconcileStatus = sanitizeOpsText(item.reconcileStatus ?? item.AC ?? item.colAC ?? '', 80);
    } else {
      continue;
    }

    if (!packageCode && actualPaidVnd <= 0 && !reconcileStatus) continue;
    const isReconciled = foldViLowerSimple(reconcileStatus) === 'da doi soat';
    const includedInCashOutflow = Boolean(isReconciled && actualPaidVnd > 0);
    const cashOutflowVnd = includedInCashOutflow ? actualPaidVnd : 0;

    if (includedInCashOutflow) {
      reconciledCashOutflowVnd += actualPaidVnd;
      includedCount += 1;
    } else if (actualPaidVnd > 0) {
      excludedUnreconciledVnd += actualPaidVnd;
      excludedCount += 1;
    }

    rows.push({
      rowIndex,
      packageCode,
      actualPaidVnd,
      bankStatementRowId,
      pcVoucherNo,
      formulaCellAA,
      reconcileStatus,
      isReconciled,
      includedInCashOutflow,
      cashOutflowVnd
    });
  }

  return {
    ok: true,
    tabName: TINGEE_PACKAGE_BLOCK_QAE_SPEC.tabName,
    gid: TINGEE_PACKAGE_BLOCK_QAE_SPEC.gid,
    formulaAA7Protected: true,
    reconciledCashOutflowVnd,
    excludedUnreconciledVnd,
    includedCount,
    excludedCount,
    rows
  };
}

export const RECONCILE_2027_V23_1_SPEC = Object.freeze({
  version: RECONCILE_2027_V23_1_MAPPING.version,
  startDate: RECONCILE_2027_V23_1_MAPPING.startDate,
  maxRows: RECONCILE_2027_V23_1_MAPPING.maxRowsPerTab,
  maxRowsPerTab: RECONCILE_2027_V23_1_MAPPING.maxRowsPerTab,
  summaryMaxRows: RECONCILE_2027_V23_1_MAPPING.summaryMaxRows,
  warnThresholdRatio: RECONCILE_2027_V23_1_MAPPING.warnThresholdRatio,
  warnRows: RECONCILE_2027_V23_1_MAPPING.warnRowsPerTab,
  warnRowsPerTab: RECONCILE_2027_V23_1_MAPPING.warnRowsPerTab,
  summaryWarnRows: Math.round(
    RECONCILE_2027_V23_1_MAPPING.summaryMaxRows * RECONCILE_2027_V23_1_MAPPING.warnThresholdRatio
  ),
  companyPasteRange: RECONCILE_2027_V23_1_MAPPING.columns.standard.pasteRange,
  phuongLinhPasteRange: RECONCILE_2027_V23_1_MAPPING.columns.pl.pasteRange,
  companyConfirmCol: RECONCILE_2027_V23_1_MAPPING.columns.standard.confirmCol,
  companySuggestCol: RECONCILE_2027_V23_1_MAPPING.columns.standard.suggestCol,
  companyCategoryCol: RECONCILE_2027_V23_1_MAPPING.columns.standard.categoryCol,
  companyNoteCol: RECONCILE_2027_V23_1_MAPPING.columns.standard.noteCol,
  phuongLinhConfirmCol: RECONCILE_2027_V23_1_MAPPING.columns.pl.confirmCol,
  phuongLinhSuggestCol: RECONCILE_2027_V23_1_MAPPING.columns.pl.suggestCol,
  phuongLinhCategoryCol: RECONCILE_2027_V23_1_MAPPING.columns.pl.categoryCol,
  phuongLinhNoteCol: RECONCILE_2027_V23_1_MAPPING.columns.pl.noteCol,
  phuongLinhWebVoucherCodeCol: RECONCILE_2027_V23_1_MAPPING.columns.pl.webVoucherCodeCol,
  phuongLinhWebSyncStatusCol: RECONCILE_2027_V23_1_MAPPING.columns.pl.webSyncStatusCol,
  plAcAdVerifiedEmpty20261225: RECONCILE_2027_V23_1_MAPPING.columns.pl.acAdVerifiedEmpty20261225 === true,
  sharedRight: RECONCILE_2027_V23_1_MAPPING.columns.sharedRight,
  realSources: RECONCILE_2027_V23_1_MAPPING.realSources,
  realSourceIds: RECONCILE_2027_V23_1_MAPPING.realSourceIds,
  qrAndQuoteAllowedSource: RECONCILE_2027_V23_1_MAPPING.qrAndQuoteAllowedSource,
  offsetSource: RECONCILE_2027_V23_1_MAPPING.offsetSource,
  readonlySuggestCols: RECONCILE_2027_V23_1_MAPPING.columns.readonlySuggestCols,
  confirmCols: RECONCILE_2027_V23_1_MAPPING.columns.confirmCols,
  editableSheetCols: RECONCILE_2027_EDITABLE_SHEET_COLS,
  formulaReadonlySheetCols: RECONCILE_2027_FORMULA_PROTECTED_COLS,
  categories30Count: RECONCILE_2027_CATEGORIES_30.length,
  emailScanEnabled: false,
  tourkitEnabled: false
});

const YELLOW_CONFIRM_COLUMNS = new Set([
  RECONCILE_2027_SPEC.companyConfirmCol,
  RECONCILE_2027_SPEC.phuongLinhConfirmCol
]);
const SUGGESTION_READONLY_COLUMNS = new Set([
  RECONCILE_2027_V23_1_SPEC.companySuggestCol,
  RECONCILE_2027_SPEC.companySuggestCol,
  RECONCILE_2027_SPEC.phuongLinhSuggestCol
]);

/**
 * v6.11.41 (T31-5): Exact 4-tab schema of File Đối soát 2027 (1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc).
 * INVARIANT: ONLY confirmed internal code columns (`L` on TK công ty / TK NTS / Nguồn khác, `W` on TK PL)
 * may credit `order.actualReceived` and `order.crmCashEvents`. Suggestion columns (`M` / `X`) are strictly READ-ONLY.
 */
export const RECONCILE_2027_4TAB_SCHEMA = Object.freeze({
  spreadsheetId: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc',
  headerRow: 1,
  tabs: Object.freeze({
    COMPANY_BANK: Object.freeze({
      sourceId: 'COMPANY_BANK',
      sheetTab: 'TK công ty',
      gid: 1503,
      columnLayout: 'STANDARD',
      headerRow: 1,
      dateCol: 'C',
      debitCol: 'E',
      creditCol: 'F',
      balanceCol: 'G',
      partnerCol: 'H',
      descriptionCol: 'I',
      txRefCol: 'J',
      confirmCol: 'L',
      suggestCol: 'M',
      categoryCol: 'N',
      rowIdCol: 'AC',
      allocatedCol: 'AE',
      booking2026Col: 'AN',
      booking2026AmountCol: 'AO'
    }),
    NTS_ACCOUNT: Object.freeze({
      sourceId: 'NTS_ACCOUNT',
      sheetTab: 'TK NTS',
      gid: 2026122301,
      columnLayout: 'STANDARD',
      headerRow: 1,
      dateCol: 'C',
      debitCol: 'E',
      creditCol: 'F',
      balanceCol: 'G',
      partnerCol: 'H',
      descriptionCol: 'I',
      txRefCol: 'J',
      confirmCol: 'L',
      suggestCol: 'M',
      categoryCol: 'N',
      rowIdCol: 'AC',
      allocatedCol: 'AE',
      booking2026Col: 'AN',
      booking2026AmountCol: 'AO'
    }),
    OTHER_SOURCE: Object.freeze({
      sourceId: 'OTHER_SOURCE',
      sheetTab: 'Nguồn khác',
      gid: 2026122302,
      columnLayout: 'STANDARD',
      headerRow: 1,
      dateCol: 'C',
      debitCol: 'E',
      creditCol: 'F',
      balanceCol: 'G',
      partnerCol: 'H',
      descriptionCol: 'I',
      txRefCol: 'J',
      confirmCol: 'L',
      suggestCol: 'M',
      categoryCol: 'N',
      rowIdCol: 'AC',
      allocatedCol: 'AE',
      booking2026Col: 'AN',
      booking2026AmountCol: 'AO'
    }),
    PL_ACCOUNT: Object.freeze({
      sourceId: 'PL_ACCOUNT',
      sheetTab: 'TK PL',
      gid: 1504,
      columnLayout: 'PL',
      headerRow: 1,
      dateCol: 'D',
      txRefCol: 'F',
      debitCol: 'I',
      creditCol: 'J',
      balanceCol: '',
      descriptionCol: 'K',
      partnerCol: 'O',
      confirmCol: 'W',
      suggestCol: 'X',
      categoryCol: 'Y',
      allocatedCol: 'AE',
      booking2026Col: 'AN',
      booking2026AmountCol: 'AO'
    })
  })
});

function readSheetRowColValue(rawRow = {}, colLetter = '') {
  const col = String(colLetter || '').trim().toUpperCase();
  if (!col || !rawRow || typeof rawRow !== 'object') return '';
  const cells = rawRow.cells && typeof rawRow.cells === 'object' ? rawRow.cells : null;
  if (cells && cells[col] !== undefined && cells[col] !== null) return cells[col];
  if (rawRow[`col${col}`] !== undefined && rawRow[`col${col}`] !== null) return rawRow[`col${col}`];
  if (rawRow[col] !== undefined && rawRow[col] !== null) return rawRow[col];
  return '';
}

export function parseSheetMoneyVnd(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.max(0, Math.round(Math.abs(raw))) : 0;
  }
  const s = String(raw ?? '').trim();
  if (!s || s === '-' || s === '—' || s === '–') return 0;
  // Never mis-parse date/time strings as money
  if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(s) || /^\d{4}-\d{2}-\d{2}/.test(s)) return 0;
  let cleaned = s.replace(/[đĐ]|vnd/gi, '').replace(/\s+/g, '').replace(/[^0-9.,-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === ',') return 0;
  // VN dot-thousands ("11.840.000", "21.000", "11.840.000,00")
  if (/^-?\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(/,\d{1,2}$/, '');
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(cleaned)) {
    // US comma-thousands ("11,840,000", "92,286,338.00")
    cleaned = cleaned.replace(/,/g, '').replace(/\.\d{1,2}$/, '');
  } else if (/^-?\d+,\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.');
  } else if (!/^-?\d+\.\d{1,2}$/.test(cleaned)) {
    // Fallback removing thousands separators only (NEVER blindly multiply by 1000!)
    cleaned = cleaned.replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(/,/g, '');
  }
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(Math.abs(n)) : 0;
}

export const normalizeStatementMoneyCellVnd = parseSheetMoneyVnd;

/**
 * Parse a bank running balance cell (preserves 0 and negative balances; returns null when blank/unparseable).
 */
export function parseSheetBalanceVnd(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw) : null;
  }
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—' || s === '–') return null;
  if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(s) || /^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  const sign = s.startsWith('-') ? -1 : 1;
  let cleaned = s.replace(/[đĐ]|vnd/gi, '').replace(/\s+/g, '').replace(/[^0-9.,-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === ',') return null;
  cleaned = cleaned.replace(/^-/, '');
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(/,\d{1,2}$/, '');
  } else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, '').replace(/\.\d{1,2}$/, '');
  } else if (/^\d+,\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.');
  } else if (!/^\d+\.\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(/,/g, '');
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n * sign) : null;
}

export const RECONCILE_AMOUNT_RECOVERY_FLAGS = Object.freeze({
  RECOVERED_X1000_BY_BALANCE_DIFF: 'RECOVERED_X1000_BY_BALANCE_DIFF',
  SUSPECT_US_LOCALE_AMOUNT_LT_1000: 'SUSPECT_US_LOCALE_AMOUNT_LT_1000'
});

/**
 * Safe 000-recovery verified strictly by adjacent running-balance difference:
 * - ONLY recovers `amount * 1000` when `amount` is a positive integer `< 1000` AND
 *   adjacent balance diff matches EXACTLY (`Math.abs(balDelta) === amount * 1000` with `balDelta !== 0`),
 *   tagging `RECOVERED_X1000_BY_BALANCE_DIFF` for accountant review.
 * - Without exact balance-diff proof, NEVER blindly multiplies by 1000: preserves `amount` unchanged
 *   and flags `SUSPECT_US_LOCALE_AMOUNT_LT_1000`.
 */
export function recoverLocaleAmountByBalanceDiff(rawAmountVnd, opts = {}) {
  const amount = typeof rawAmountVnd === 'number' ? rawAmountVnd : parseSheetMoneyVnd(rawAmountVnd);
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1000 || !Number.isInteger(amount)) {
    const safeAmt = Number.isFinite(amount) ? Math.max(0, Math.round(Math.abs(amount))) : 0;
    return {
      amountVnd: safeAmt,
      originalAmountVnd: safeAmt,
      recovered: false,
      suspect: false,
      flag: '',
      warningCode: '',
      balDelta: null,
      needsAccountantReview: false
    };
  }

  const candidate = amount * 1000;
  const prevBal = parseSheetBalanceVnd(opts?.prevBalanceVnd ?? opts?.prevBalance);
  const currBal = parseSheetBalanceVnd(opts?.currBalanceVnd ?? opts?.balanceVnd ?? opts?.currBalance);
  const nextBal = parseSheetBalanceVnd(opts?.nextBalanceVnd ?? opts?.nextBalance);
  const explicitDelta = opts?.balDelta !== undefined && opts?.balDelta !== null && Number.isFinite(Number(opts.balDelta))
    ? Math.round(Number(opts.balDelta))
    : null;

  const candidateDeltas = [];
  if (explicitDelta !== null) candidateDeltas.push(explicitDelta);
  if (prevBal !== null && currBal !== null) candidateDeltas.push(Math.round(currBal - prevBal));
  if (currBal !== null && nextBal !== null) candidateDeltas.push(Math.round(currBal - nextBal));

  const matchedDelta = candidateDeltas.find((d) => d !== 0 && Math.abs(d) === candidate);
  if (matchedDelta !== undefined) {
    return {
      amountVnd: candidate,
      originalAmountVnd: amount,
      recovered: true,
      suspect: true,
      flag: RECONCILE_AMOUNT_RECOVERY_FLAGS.RECOVERED_X1000_BY_BALANCE_DIFF,
      warningCode: RECONCILE_AMOUNT_RECOVERY_FLAGS.RECOVERED_X1000_BY_BALANCE_DIFF,
      balDelta: matchedDelta,
      needsAccountantReview: true
    };
  }

  return {
    amountVnd: amount,
    originalAmountVnd: amount,
    recovered: false,
    suspect: true,
    flag: RECONCILE_AMOUNT_RECOVERY_FLAGS.SUSPECT_US_LOCALE_AMOUNT_LT_1000,
    warningCode: RECONCILE_AMOUNT_RECOVERY_FLAGS.SUSPECT_US_LOCALE_AMOUNT_LT_1000,
    balDelta: candidateDeltas.length > 0 ? candidateDeltas[0] : null,
    needsAccountantReview: true
  };
}

/**
 * Normalize money values strictly on mapped debit/credit columns (honoring dynamic headerCols if provided),
 * leaving date/time, txRef, description, and partner cells 100% verbatim untouched.
 */
export function normalizeMappedStatementMoneyRow(tabOrSourceOrGid, rawValues = [], opts = {}) {
  const tabMeta = resolveReconcile2027TabMeta(tabOrSourceOrGid);
  const out = Array.isArray(rawValues) ? rawValues.slice() : [];
  if (!tabMeta) return out;
  const schema = RECONCILE_2027_4TAB_SCHEMA.tabs[tabMeta.id];
  const debitCol = String(opts?.resolvedCols?.debitCol || schema.debitCol).trim().toUpperCase();
  const creditCol = String(opts?.resolvedCols?.creditCol || schema.creditCol).trim().toUpperCase();
  const dIdx = colLetterToIndex0(debitCol);
  const cIdx = colLetterToIndex0(creditCol);
  if (dIdx >= 0 && dIdx < out.length && String(out[dIdx] ?? '').trim() !== '') {
    out[dIdx] = parseSheetMoneyVnd(out[dIdx]);
  }
  if (cIdx >= 0 && cIdx < out.length && String(out[cIdx] ?? '').trim() !== '') {
    out[cIdx] = parseSheetMoneyVnd(out[cIdx]);
  }
  return out;
}

export function isOutflowBankTxRecord(txObj) {
  if (!txObj || typeof txObj !== 'object') return false;
  const dir = String(txObj.direction || '').trim().toUpperCase();
  if (dir === 'OUT' || dir === 'CHI' || dir === 'DEBIT') return true;
  const debit = Number(txObj.debitVnd ?? txObj.debit ?? 0);
  const credit = Number(txObj.creditVnd ?? txObj.credit ?? 0);
  if (Number.isFinite(debit) && debit > 0 && (!Number.isFinite(credit) || credit <= 0)) return true;
  return false;
}

/**
 * Detect AG (Thế Giới Vé Rẻ / AG29) or KK (KKday) supplier fund top-up on OUT bank rows
 * so outflow top-ups (e.g. CONG TY TNHH THE GIOI VE RE / MBCT Ag29 up 92,286,338đ)
 * classify cleanly as NAP_QUY_NCC instead of falling into Thu khác.
 */
export function detectSupplierTopupOutflow(row = {}) {
  if (!row || typeof row !== 'object') return null;
  if (!isOutflowBankTxRecord(row)) return null;
  const beneficiary = foldViLowerSimple([
    row.bankPayerName,
    row.beneficiaryName,
    row.partnerName,
    row.receiverName,
    row.beneficiaryAccount,
    row.partnerBankColU,
    row.partyName
  ].filter(Boolean).join(' '));
  const memo = foldViLowerSimple([
    row.description,
    row.memo,
    row.note,
    row.content
  ].filter(Boolean).join(' '));
  if (
    beneficiary.includes('the gioi ve re')
    || memo.includes('the gioi ve re')
    || /\bag29\b/.test(memo)
    || /\bmbct\s*ag29\b/.test(memo)
    || /\bnap\s*quy\s*ag\b/.test(memo)
    || /\btopup\s*ag\b/.test(memo)
  ) {
    return {
      matched: true,
      supplierCode: 'AG',
      supplierKey: 'AG29',
      supplierLabel: 'AG · Thế Giới Vé Rẻ',
      category30Id: 'NAP_QUY_NCC',
      category30Label: 'Nạp quỹ NCC',
      businessCategory: BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE
    };
  }
  if (
    beneficiary.includes('kkday')
    || memo.includes('kkday')
    || /\bnap\s*quy\s*kk\b/.test(memo)
    || /\btopup\s*kk\b/.test(memo)
  ) {
    return {
      matched: true,
      supplierCode: 'KK',
      supplierKey: 'KKDAY',
      supplierLabel: 'KK · KKday',
      category30Id: 'NAP_QUY_NCC',
      category30Label: 'Nạp quỹ NCC',
      businessCategory: BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE
    };
  }
  return null;
}

/**
 * Strict QR Tingee cross-reconciliation guard when matching a bank statement row against an existing Tingee PT lock:
 *   - Must be IN on COMPANY_BANK, exact amount match, compatible orderCode, and no duplicate ref on another row.
 *   - Returns green 'Đã đối soát QR' + 0 second PT + 0 second QR point + 0 double revenue on match;
 *     returns red error + review queue flag on amount/order/account/duplicate mismatch!
 */
export function evaluateTingeeQrStatementReconcileMatch({ row = {}, existingLock = null } = {}) {
  const lock = existingLock && typeof existingLock === 'object' ? existingLock : {};
  const existingVoucher = String(
    (Array.isArray(lock.voucherNos) && lock.voucherNos[0])
    || lock.voucherNo
    || ''
  ).trim();
  if (isOutflowBankTxRecord(row)) {
    return {
      ok: false,
      outcome: 'ERROR',
      errorCode: 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT',
      rowColorState: 'red',
      statusLabel: 'Lỗi: Giao dịch CHI không thể đối soát QR Phiếu thu',
      qrReconcileStatusLabel: '',
      queueForReview: true,
      createSecondPt: false,
      qrPointsDelta: 0,
      revenueDelta: 0
    };
  }
  const lockSource = String(lock.sourceGroup || lock.fundAccountGroup || '').trim().toUpperCase();
  const rowSource = String(row.sourceGroup || row.fundAccountGroup || '').trim().toUpperCase();
  if (lockSource && rowSource && lockSource !== rowSource) {
    return {
      ok: false,
      outcome: 'ERROR',
      errorCode: 'QR_TINGEE_ACCOUNT_MISMATCH',
      rowColorState: 'red',
      statusLabel: `Lệch tài khoản QR Tingee (${rowSource} ≠ ${lockSource})`,
      qrReconcileStatusLabel: '',
      queueForReview: true,
      createSecondPt: false,
      qrPointsDelta: 0,
      revenueDelta: 0
    };
  }
  const lockAmount = Math.max(0, Math.round(Number(lock.amountVnd ?? lock.amount) || 0));
  const rowAmount = Math.max(0, Math.round(Number(row.amountVnd ?? row.amount) || 0));
  if (lockAmount > 0 && rowAmount > 0 && lockAmount !== rowAmount) {
    return {
      ok: false,
      outcome: 'ERROR',
      errorCode: 'QR_TINGEE_AMOUNT_MISMATCH',
      rowColorState: 'red',
      statusLabel: `Lệch tiền QR Tingee (${rowAmount.toLocaleString('vi-VN')}đ ≠ ${lockAmount.toLocaleString('vi-VN')}đ)`,
      qrReconcileStatusLabel: '',
      queueForReview: true,
      createSecondPt: false,
      qrPointsDelta: 0,
      revenueDelta: 0
    };
  }
  const lockOrder = String(lock.orderCode || (Array.isArray(lock.orderCodes) && lock.orderCodes[0]) || '').trim().toUpperCase();
  const confirmedCodes = extractSuggestedOrderCodes(row.confirmedCodeCell || '');
  if (lockOrder && confirmedCodes.length > 0 && (confirmedCodes.length !== 1 || confirmedCodes[0] !== lockOrder)) {
    return {
      ok: false,
      outcome: 'ERROR',
      errorCode: 'QR_TINGEE_ORDER_MISMATCH',
      rowColorState: 'red',
      statusLabel: confirmedCodes.length > 1
        ? `Đa mã đơn lệch QR Tingee (${confirmedCodes.join(', ')} ≠ ${lockOrder})`
        : `Lệch mã đơn QR Tingee (${confirmedCodes[0]} ≠ ${lockOrder})`,
      qrReconcileStatusLabel: '',
      queueForReview: true,
      createSecondPt: false,
      qrPointsDelta: 0,
      revenueDelta: 0
    };
  }
  const lockRowIdx = Math.floor(Number(lock.sheetRowIndex) || 0);
  const curRowIdx = Math.floor(Number(row.rowIndex ?? row.sheetRowIndex) || 0);
  if (lock.statementVerified === true && lockRowIdx >= 2 && curRowIdx >= 2 && lockRowIdx !== curRowIdx) {
    return {
      ok: false,
      outcome: 'DUPLICATE',
      errorCode: 'DUPLICATE_TX_REF',
      rowColorState: 'red',
      statusLabel: `Trùng mã bút toán QR đã đối soát ở dòng ${lockRowIdx}`,
      qrReconcileStatusLabel: '',
      queueForReview: true,
      createSecondPt: false,
      qrPointsDelta: 0,
      revenueDelta: 0
    };
  }
  return {
    ok: true,
    outcome: 'STATEMENT_VERIFIED_EXISTING_PT',
    errorCode: '',
    voucherNo: existingVoucher,
    rowColorState: 'green',
    statusLabel: `Đã đối chiếu sao kê (${existingVoucher})`,
    qrReconcileStatusLabel: 'Đã đối soát QR',
    queueForReview: false,
    needsPatchVerify: lock.statementVerified !== true,
    createSecondPt: false,
    qrPointsDelta: 0,
    revenueDelta: 0
  };
}

/**
 * Parse a raw 4-tab File Đối soát 2027 row strictly by its tab schema.
 * NEVER promotes suggestion columns `M` / `X` into `confirmedCodeCell` or `orderCode`!
 */
export function parseReconcile2027SheetTabRow(tabOrSourceOrGid, rawRow = {}, opts = {}) {
  const tabMeta = resolveReconcile2027TabMeta(tabOrSourceOrGid);
  if (!tabMeta) {
    return { ok: false, error: 'INVALID_SHEET_TAB', message: 'Tab khong thuoc 4 tab File Doi soat 2027.' };
  }
  const schema = RECONCILE_2027_4TAB_SCHEMA.tabs[tabMeta.id];
  const dynCols = opts?.resolvedCols && typeof opts.resolvedCols === 'object' ? opts.resolvedCols : {};
  const debitCol = String(dynCols.debitCol || schema.debitCol).trim().toUpperCase();
  const creditCol = String(dynCols.creditCol || schema.creditCol).trim().toUpperCase();
  const txDate = String(readSheetRowColValue(rawRow, schema.dateCol) || rawRow.txDate || rawRow.date || '').trim();
  const debitVndRaw = parseSheetMoneyVnd(readSheetRowColValue(rawRow, debitCol) || rawRow.debitVnd || rawRow.debit || '');
  const creditVndRaw = parseSheetMoneyVnd(readSheetRowColValue(rawRow, creditCol) || rawRow.creditVnd || rawRow.credit || '');
  // Strict outflow integrity: debitVnd > 0 && creditVnd <= 0 MUST ALWAYS resolve to OUT
  const direction = debitVndRaw > 0 && creditVndRaw <= 0
    ? BANK_TX_DIRECTIONS.OUT
    : (creditVndRaw > 0 && debitVndRaw <= 0 ? BANK_TX_DIRECTIONS.IN : normalizeDirection(rawRow.direction));
  const amountVndRaw = direction === BANK_TX_DIRECTIONS.OUT && debitVndRaw > 0
    ? debitVndRaw
    : (direction === BANK_TX_DIRECTIONS.IN && creditVndRaw > 0
        ? creditVndRaw
        : Math.round(Math.abs(Number(rawRow.amountVnd ?? rawRow.amount) || 0)));
  const balanceCol = String(dynCols.balanceCol || schema.balanceCol || '').trim().toUpperCase();
  const currBalanceVnd = parseSheetBalanceVnd(
    opts?.currBalanceVnd ?? opts?.balanceVnd ?? rawRow.currBalanceVnd ?? rawRow.balanceVnd ?? (balanceCol ? readSheetRowColValue(rawRow, balanceCol) : null)
  );
  const amountRecovery = recoverLocaleAmountByBalanceDiff(amountVndRaw, {
    prevBalanceVnd: opts?.prevBalanceVnd ?? rawRow.prevBalanceVnd,
    currBalanceVnd,
    nextBalanceVnd: opts?.nextBalanceVnd ?? rawRow.nextBalanceVnd,
    balDelta: opts?.balDelta ?? rawRow.balDelta
  });
  const amountVnd = amountRecovery.amountVnd;
  const debitVnd = (direction === BANK_TX_DIRECTIONS.OUT && debitVndRaw > 0 && amountRecovery.recovered) ? amountVnd : debitVndRaw;
  const creditVnd = (direction === BANK_TX_DIRECTIONS.IN && creditVndRaw > 0 && amountRecovery.recovered) ? amountVnd : creditVndRaw;
  const description = sanitizeOpsText(readSheetRowColValue(rawRow, schema.descriptionCol) || rawRow.description || rawRow.memo || '', 500);
  const bankPayerName = sanitizeOpsText(
    readSheetRowColValue(rawRow, schema.partnerCol)
      || rawRow.bankPayerName
      || rawRow.payerName
      || rawRow.remitterName
      || rawRow.partnerName
      || rawRow.counterpartyName
      || '',
    160
  );
  const txRef = sanitizeOpsText(readSheetRowColValue(rawRow, schema.txRefCol) || rawRow.txRef || rawRow.bankTxRef || rawRow.txKey || '', 120);
  // STRICT INVARIANT: confirmed code ONLY from schema.confirmCol ('L' for standard 3 tabs, 'W' for TK PL)!
  const confirmedCodeCell = String(readSheetRowColValue(rawRow, schema.confirmCol) || '').trim();
  // Suggestion column ('M' or 'X') is strictly READ-ONLY — NEVER used as confirmed order code!
  const suggestedCodeCellReadOnly = String(readSheetRowColValue(rawRow, schema.suggestCol) || '').trim();
  const suggestionMatch = resolveReconcileSuggestionMatch({
    suggestedCodeCellReadOnly,
    description
  });
  const category30 = String(readSheetRowColValue(rawRow, schema.categoryCol) || rawRow.category30 || '').trim();
  const rowId = schema.rowIdCol ? String(readSheetRowColValue(rawRow, schema.rowIdCol) || rawRow.rowId || '').trim() : String(rawRow.rowId || '').trim();
  const allocatedColValue = readSheetRowColValue(rawRow, schema.allocatedCol);
  const supplierTopup = detectSupplierTopupOutflow({
    direction,
    debitVnd,
    creditVnd,
    bankPayerName,
    description
  });

  return {
    ok: true,
    tabMeta,
    schema,
    sourceId: schema.sourceId,
    sheetTab: schema.sheetTab,
    gid: schema.gid,
    partnerCol: schema.partnerCol,
    sourceColumn: schema.confirmCol,
    suggestColumnReadOnly: schema.suggestCol,
    txDate,
    direction,
    debitVnd,
    creditVnd,
    amountVnd,
    ...(amountRecovery.flag ? {
      amountRecoveryFlag: amountRecovery.flag,
      moneyLocaleWarning: amountRecovery.warningCode,
      recoveredByBalanceDiff: amountRecovery.recovered,
      originalAmountVnd: amountRecovery.originalAmountVnd,
      balanceDiffEvidenceVnd: amountRecovery.balDelta,
      needsAccountantReview: amountRecovery.needsAccountantReview
    } : {}),
    description,
    bankPayerName,
    payerName: bankPayerName,
    txRef,
    confirmedCodeCell,
    suggestedCodeCellReadOnly,
    hasConfirmedCode: Boolean(confirmedCodeCell),
    isSuggestionOnly: !confirmedCodeCell && Boolean(suggestedCodeCellReadOnly),
    matchSource: suggestionMatch.matchSource,
    fallbackSuggestedCodes: suggestionMatch.matchSource === RECONCILE_MATCH_SOURCES.REGEX_FALLBACK ? suggestionMatch.suggestedCodes : [],
    aiPending: suggestionMatch.aiPending,
    brokenOrderFragments: suggestionMatch.brokenFragments,
    category30: category30 || (supplierTopup ? supplierTopup.category30Label : ''),
    isSupplierFundTopup: Boolean(supplierTopup?.matched),
    supplierTopupCode: supplierTopup?.supplierCode || '',
    supplierTopupLabel: supplierTopup?.supplierLabel || '',
    suggestedCategory30Id: supplierTopup?.category30Id || '',
    suggestedCategory30Label: supplierTopup?.category30Label || '',
    rowId,
    allocatedColValue
  };
}
const EDITABLE_SHEET_COL_SET = new Set(RECONCILE_2027_EDITABLE_SHEET_COLS);
const FORMULA_PROTECTED_COL_SET = new Set(RECONCILE_2027_FORMULA_PROTECTED_COLS);

const MUTATION_ACTIONS = new Set([
  'import_transactions',
  'import_reconcile_sheet',
  'import_debit_auto_pc',
  'reconcile_confirm_yellow_cell',
  'sync_reconcile_2027_sheet_row',
  'sync_reconcile_2027_sheet',
  'simulate_pilot_bank_movement',
  'allocate',
  'reverse_allocation',
  'resolve_review_item',
  'drain_pending_loyalty',
  'resolve_grace_order'
]);

// ============================================================================
// v6.11.62 (Thẻ 35 M35.11): Reconcile 2027 2-Way Row Coloring, Subrequest Cap,
// 3-Layer Idempotency Locks, Strict Row Validation & QR Tingee / Points Policy
// ============================================================================
export const RECONCILE_2027_LOCK_COLLECTION = 'ops_reconcile_locks';
export const RECONCILE_2027_QR_INTENTS_COLLECTION = 'ops_qr_payment_intents';
export const RECONCILE_2027_QR_POINTS_LEDGER_COLLECTION = 'ops_qr_points_ledger';
export const RECONCILE_2027_MAX_BATCH_ROWS = 30;
export const RECONCILE_2027_MAX_SUBREQUESTS_PER_TURN = 12;

export function hexColorToSheetsRgb(hex = '#FFFFFF') {
  const clean = String(hex || '#FFFFFF').trim().replace(/^#/, '');
  const norm = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, 'F').slice(0, 6);
  const r = parseInt(norm.slice(0, 2), 16);
  const g = parseInt(norm.slice(2, 4), 16);
  const b = parseInt(norm.slice(4, 6), 16);
  return {
    red: Math.round(((Number.isFinite(r) ? r : 255) / 255) * 10000) / 10000,
    green: Math.round(((Number.isFinite(g) ? g : 255) / 255) * 10000) / 10000,
    blue: Math.round(((Number.isFinite(b) ? b : 255) / 255) * 10000) / 10000
  };
}

/**
 * Resolve canonical 3-color Sheet row palette (M35.11):
 *   - white (#FFFFFF): thiếu thông tin (missing date/txRef/code/amount)
 *   - red   (#FCE8E6): sai mã / lệch tiền / trùng / dư chưa đối soát
 *   - green (#E6F4EA): đã khớp & lập phiếu
 */
export function resolveReconcile2027SheetRowColorSpec(rowColorState = 'white') {
  const key = String(rowColorState || 'white').trim().toLowerCase();
  if (key === 'booking_2026' || key === 'pure_booking_2026' || key === 'classified_booking_2026') {
    const hex = BOOKING_2026_SHEET_COLOR_HEX;
    return { state: 'booking_2026', hex, rgb: hexColorToSheetsRgb(hex), label: 'Booking 2026 (ngoài sổ 2027)' };
  }
  if (key === 'green' || key === 'matched' || key === 'issued' || key === 'ok') {
    const hex = RECONCILE_2027_ROW_COLORS.GREEN;
    return { state: 'green', hex, rgb: hexColorToSheetsRgb(hex), label: 'Đã khớp & lập phiếu' };
  }
  if (
    key === 'red'
    || key === 'error'
    || key === 'mismatch'
    || key === 'duplicate'
    || key === 'surplus_unreconciled'
    || key === 'green_partial_surplus'
    || key === 'partial_surplus'
  ) {
    const hex = RECONCILE_2027_ROW_COLORS.RED;
    return { state: 'red', hex, rgb: hexColorToSheetsRgb(hex), label: 'Sai mã / lệch tiền / trùng / dư chưa đối soát' };
  }
  const hex = RECONCILE_2027_ROW_COLORS.WHITE;
  return { state: 'white', hex, rgb: hexColorToSheetsRgb(hex), label: 'Thiếu thông tin' };
}

/**
 * Build Google Sheets `spreadsheets:batchUpdate` payload to color entire rows (A:AO = cols 0..41)
 * in a SINGLE HTTP request so total subrequests stay strictly <= 12/turn.
 */
export function buildReconcile2027RowColorBatchRequests(entries = [], { endColumnIndex = 41 } = {}) {
  const requests = [];
  const endCol = Math.max(1, Math.min(52, Math.floor(Number(endColumnIndex) || 41)));
  for (const item of (Array.isArray(entries) ? entries : [])) {
    if (!item || typeof item !== 'object') continue;
    const sheetIdNum = Number(item.sheetId ?? item.gid ?? item.sourceTabGid);
    const rowIdx1 = Math.floor(Number(item.rowIndex ?? item.liveRow ?? item.sheetRowIndex) || 0);
    if (!Number.isFinite(sheetIdNum) || rowIdx1 < 2) continue;
    const colorSpec = resolveReconcile2027SheetRowColorSpec(item.rowColorState || item.colorState || 'white');
    requests.push({
      repeatCell: {
        range: {
          sheetId: sheetIdNum,
          startRowIndex: rowIdx1 - 1,
          endRowIndex: rowIdx1,
          startColumnIndex: 0,
          endColumnIndex: endCol
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: colorSpec.rgb
          }
        },
        fields: 'userEnteredFormat.backgroundColor'
      }
    });
  }
  return { requests };
}

/**
 * Parse date string/serial from Reconcile 2027 Sheet strictly rejecting corrupted serials like `4,630,039,647`.
 */
export function parseReconcile2027StrictDateIso(rawVal) {
  if (rawVal === null || rawVal === undefined) return '';
  if (typeof rawVal === 'number') {
    if (!Number.isFinite(rawVal) || rawVal < 40000 || rawVal > 75000) return '';
    const utcMs = Date.UTC(1899, 11, 30) + Math.floor(rawVal) * 86400000;
    const d = new Date(utcMs);
    const y = d.getUTCFullYear();
    if (y < 2020 || y > 2099) return '';
    return `${y}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  const s = String(rawVal).trim();
  if (!s) return '';
  // Reject huge formatted numbers such as "4,630,039,647" (corrupted serial on test row 3)
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s) || /^\d{6,}$/.test(s)) return '';
  const isoM = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoM) {
    const y = Number(isoM[1]);
    const mo = Number(isoM[2]);
    const d = Number(isoM[3]);
    if (y >= 2020 && y <= 2099 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return '';
  }
  const vnM = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (vnM) {
    const d = Number(vnM[1]);
    const mo = Number(vnM[2]);
    const y = Number(vnM[3]);
    if (y >= 2020 && y <= 2099 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return '';
  }
  return '';
}

/**
 * Pure M35.11 policy evaluator for QR Tingee vs manual transfer vs replaced QR vs outgoing PC:
 *   - Verified QR Tingee (COMPANY_BANK, IN, exact code+amount, active intent): auto PT + notify Sales + max +1 QR point/original order
 *   - Replaced/old QR (`REPLACED`) or unclear intent: hold in PTC (chờ đối soát), 0 auto-PT, 0 QR points
 *   - Manual bank transfer reconciled by Lan Anh: PT + notify Sales + 0 QR points
 *   - Outgoing PC: follows approved document (voucher issued != transferred), 0 QR points
 */
export function evaluateReconcile2027QrAndPointsPolicy({
  fundAccountGroup = 'COMPANY_BANK',
  direction = BANK_TX_DIRECTIONS.IN,
  isTingeeQr = false,
  qrIntentStatus = '',
  exactCodeAndAmountMatched = false,
  priorOrderQrPointsAwarded = false,
  hasApprovedDisbursementDoc = true
} = {}) {
  const dir = normalizeDirection(direction);
  const intentSt = String(qrIntentStatus || '').trim().toUpperCase();
  if (dir === BANK_TX_DIRECTIONS.OUT) {
    return {
      route: hasApprovedDisbursementDoc ? 'PC' : 'HOLD_UNAPPROVED_PC',
      autoIssueVoucher: hasApprovedDisbursementDoc,
      voucherIssuedEqualsTransferred: false,
      notifySales: false,
      qrPointsDelta: 0,
      reason: hasApprovedDisbursementDoc ? 'APPROVED_DOC_PC' : 'MISSING_APPROVED_DISBURSEMENT_DOC'
    };
  }
  if (intentSt === 'REPLACED' || intentSt === 'EXPIRED' || intentSt === 'UNCLEAR') {
    return {
      route: 'PTC',
      autoIssueVoucher: false,
      notifySales: false,
      qrPointsDelta: 0,
      reason: intentSt === 'REPLACED' ? 'REPLACED_QR_TO_PENDING' : 'UNCLEAR_QR_TO_PENDING'
    };
  }
  if (isTingeeQr) {
    if (fundAccountGroup === 'COMPANY_BANK' && exactCodeAndAmountMatched) {
      return {
        route: 'PT',
        autoIssueVoucher: true,
        notifySales: true,
        qrPointsDelta: priorOrderQrPointsAwarded ? 0 : 1,
        maxQrPointsPerOriginalOrder: 1,
        reason: 'VERIFIED_TINGEE_QR_AUTO_PT'
      };
    }
    return {
      route: 'PTC',
      autoIssueVoucher: false,
      notifySales: false,
      qrPointsDelta: 0,
      reason: 'QR_MISMATCH_OR_NON_COMPANY_TO_PENDING'
    };
  }
  // Regular bank transfer reconciled by Accountant (Lan Anh): PT + notify Sales + 0 QR points
  return {
    route: 'PT',
    autoIssueVoucher: true,
    notifySales: true,
    qrPointsDelta: 0,
    reason: 'MANUAL_TRANSFER_RECONCILED_PT'
  };
}

export function evaluateReconcile2027Capacity(rowCount, spec = RECONCILE_2027_SPEC) {
  const activeSpec = spec && typeof spec === 'object' ? spec : RECONCILE_2027_SPEC;
  const currentRows = Math.max(0, Math.floor(Number(rowCount) || 0));
  const maxRows = Math.max(1, Math.floor(Number(activeSpec.maxRows ?? activeSpec.maxRowsPerTab) || 5000));
  const warnRatio = Number(activeSpec.warnThresholdRatio) || 0.8;
  const warnRows = Math.max(1, Math.floor(Number(activeSpec.warnRows ?? activeSpec.warnRowsPerTab) || Math.round(maxRows * warnRatio)));
  const ratio = currentRows / maxRows;
  const usagePct = Math.round(ratio * 1000) / 10;
  const overCapacity = currentRows > maxRows;
  const atCapacityLimit = currentRows >= maxRows;
  const warnCapacity80 = currentRows >= warnRows;
  const remainingRows = Math.max(0, maxRows - currentRows);
  const status = overCapacity ? 'OVER_CAPACITY' : (warnCapacity80 ? 'WARNING_80' : 'OK');
  const warningMessage = overCapacity
    ? `Vuot gioi han ${maxRows.toLocaleString('vi-VN')} dong cua file Doi soat 2027 (hien tai: ${currentRows.toLocaleString('vi-VN')} dong).`
    : (warnCapacity80
        ? `Canh bao dung luong >= 80%: da dung ${currentRows.toLocaleString('vi-VN')} / ${maxRows.toLocaleString('vi-VN')} dong (${usagePct}%). Vui long chuan bi tach ky.`
        : '');

  const summaryMaxRows = Math.max(1, Math.floor(Number(activeSpec.summaryMaxRows) || RECONCILE_2027_V23_1_SPEC.summaryMaxRows));
  const summaryWarnRows = Math.max(1, Math.floor(Number(activeSpec.summaryWarnRows) || Math.round(summaryMaxRows * warnRatio)));
  const hasSummaryInput = activeSpec.summaryRowCount !== undefined && activeSpec.summaryRowCount !== null;
  const summaryCurrentRows = hasSummaryInput ? Math.max(0, Math.floor(Number(activeSpec.summaryRowCount) || 0)) : currentRows;
  const summaryUsagePct = Math.round((summaryCurrentRows / summaryMaxRows) * 1000) / 10;
  const summaryOverCapacity = summaryCurrentRows > summaryMaxRows;
  const summaryWarnCapacity80 = summaryCurrentRows >= summaryWarnRows;
  const summaryStatus = summaryOverCapacity ? 'OVER_CAPACITY' : (summaryWarnCapacity80 ? 'WARNING_80' : 'OK');
  const summaryWarningMessage = summaryOverCapacity
    ? `Tong hop 4 tab vuot gioi han ${summaryMaxRows.toLocaleString('vi-VN')} dong (hien tai: ${summaryCurrentRows.toLocaleString('vi-VN')} dong).`
    : (summaryWarnCapacity80
        ? `Canh bao tong hop >= 80%: da dung ${summaryCurrentRows.toLocaleString('vi-VN')} / ${summaryMaxRows.toLocaleString('vi-VN')} dong (${summaryUsagePct}%).`
        : '');

  const out = {
    currentRows,
    maxRows,
    warnRows,
    warnThresholdRatio: warnRatio,
    usagePct,
    remainingRows,
    exceedsLegacy500: currentRows > 500,
    supportedBeyond500: !overCapacity,
    warnCapacity80,
    atCapacityLimit,
    overCapacity,
    status,
    warningMessage,
    summaryMaxRows,
    summaryWarnRows,
    summaryCurrentRows,
    summaryUsagePct,
    summaryWarnCapacity80,
    summaryOverCapacity,
    summaryStatus,
    summaryWarningMessage,
    spec: RECONCILE_2027_SPEC,
    v23Spec: RECONCILE_2027_V23_1_SPEC
  };

  if (activeSpec.tabCounts && typeof activeSpec.tabCounts === 'object') {
    const perTab = {};
    for (const src of RECONCILE_2027_V23_1_SPEC.realSources) {
      const cnt = Math.max(0, Math.floor(Number(activeSpec.tabCounts[src.id]) || 0));
      const tPct = Math.round((cnt / maxRows) * 1000) / 10;
      const tOver = cnt > maxRows;
      const tWarn = cnt >= warnRows;
      perTab[src.id] = {
        sourceId: src.id,
        label: src.label,
        sheetTab: src.sheetTab,
        currentRows: cnt,
        maxRows,
        warnRows,
        usagePct: tPct,
        warnCapacity80: tWarn,
        overCapacity: tOver,
        status: tOver ? 'OVER_CAPACITY' : (tWarn ? 'WARNING_80' : 'OK')
      };
    }
    out.perTab = perTab;
  }

  return out;
}

export async function computeReconcile2027L1KeyAsync({
  bankAccountKey = '',
  txRefNormalized = '',
  txDateIso = '',
  direction = BANK_TX_DIRECTIONS.IN,
  amountVnd = 0
} = {}) {
  const dir = normalizeDirection(direction);
  const acct = String(bankAccountKey || '').trim().toUpperCase().replace(/\s+/g, '');
  const ref = normalizeReconcileTxRef(txRefNormalized);
  const dt = String(txDateIso || '').trim().slice(0, 10);
  const amt = Math.max(0, Math.round(Number(amountVnd) || 0));
  return computeReconcileIdempotencyKeyAsync({
    bankAccountKey: `${acct}::${dir}`,
    txRefNormalized: ref,
    txDateIso: dt,
    amountVnd: amt
  });
}

export function parseYellowCellAllocations(input = {}, expectedAmountVnd = 0, opts = {}) {
  const amount = Math.max(0, Math.round(Number(expectedAmountVnd) || 0));
  const allowPartialSurplus = opts?.allowPartialSurplus === true || input?.allowPartialSurplus === true;
  const orderRemainingVnd = opts?.orderRemainingVnd ?? input?.orderRemainingVnd ?? input?.singleCodeRemainingVnd ?? input?.remainingAmount;
  const parseOpts = {
    allowPartialSurplus,
    ...(orderRemainingVnd !== undefined && orderRemainingVnd !== null && orderRemainingVnd !== '' ? { orderRemainingVnd } : {})
  };
  if (Array.isArray(input?.allocations) && input.allocations.length > 0) {
    const normalizedAllocs = input.allocations.map((entry) => ({
      orderCode: entry?.orderCode,
      amount: entry?.amountVnd !== undefined ? entry.amountVnd : entry?.amount
    }));
    return parseReconcileRowAllocationPlan({ allocations: normalizedAllocs }, amount, parseOpts);
  }
  const sourceCol = String(input?.sourceColumn || input?.triggerColumn || input?.column || '').trim().toUpperCase();
  const tabHint = input?.sheetTab || input?.tabName || input?.gid || '';
  const tabMeta = tabHint ? resolveReconcile2027TabMeta(tabHint) : null;
  const isPl = sourceCol === 'W' || tabMeta?.columnLayout === 'PL';
  const confirmedFromCol = isPl ? input?.colW : input?.colL;
  // STRICT INVARIANT: NEVER read colM, colX, colQ, suggestedOrderCode, or suggestedAllocationCell!
  const cellVal = input?.yellowCellValue
    ?? input?.cellValue
    ?? input?.allocationCell
    ?? input?.confirmedAllocationCell
    ?? confirmedFromCol
    ?? (!tabMeta && !sourceCol ? (input?.colL ?? input?.colW) : undefined)
    ?? input?.orderCode
    ?? '';
  return parseReconcileRowAllocationPlan({ allocationCell: cellVal }, amount, parseOpts);
}

export function evaluateYellowCellConfirmation(input = {}) {
  const sourceColumn = String(input?.sourceColumn || input?.triggerColumn || input?.column || '').trim().toUpperCase();
  if (SUGGESTION_READONLY_COLUMNS.has(sourceColumn)) {
    return {
      ok: false,
      status: 400,
      action: 'REJECT_SUGGESTION_COLUMN',
      error: 'SUGGESTION_COLUMN_READONLY',
      sourceColumn,
      holdPending: false,
      reopenedExisting: false,
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      partialWrites: 0,
      message: `Cot goi y ${sourceColumn} chi de tham khao, khong kich hoat tu lap Phieu thu. Chi o vang xac nhan L/W moi kich hoat.`
    };
  }
  if (!YELLOW_CONFIRM_COLUMNS.has(sourceColumn)) {
    return {
      ok: false,
      status: 400,
      action: 'REJECT_INVALID_COLUMN',
      error: 'INVALID_CONFIRM_COLUMN',
      sourceColumn,
      holdPending: false,
      reopenedExisting: false,
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      partialWrites: 0,
      message: 'Chi chap nhan o vang xac nhan L (TK Cong ty / TK NTS / Nguon khac) hoac W (TK PL).'
    };
  }

  // Enforce 4-tab exact column parity when sheetTab / tabName / gid is supplied
  const explicitTabHint = input?.sheetTab || input?.tabName || (input?.gid !== undefined && input?.gid !== null ? String(input.gid) : '');
  if (explicitTabHint) {
    const tabMeta = resolveReconcile2027TabMeta(explicitTabHint);
    if (tabMeta) {
      const expectedConfirmCol = tabMeta.columnLayout === 'PL' ? 'W' : 'L';
      if (sourceColumn !== expectedConfirmCol) {
        return {
          ok: false,
          status: 400,
          action: 'REJECT_INVALID_COLUMN',
          error: 'INVALID_CONFIRM_COLUMN',
          sourceColumn,
          expectedConfirmCol,
          sheetTab: tabMeta.sheetTab,
          holdPending: false,
          reopenedExisting: false,
          autoVatFromPaymentDate: false,
          autoSendToCustomer: false,
          partialWrites: 0,
          message: `Tab "${tabMeta.sheetTab}" chi chap nhan cot ma noi bo xac nhan ${expectedConfirmCol}, khong dung cot ${sourceColumn}.`
        };
      }
    }
  }

  // Strict invariant: unreconciled cash NEVER posts to order.actualReceived or crmCashEvents
  if (
    input?.isUnreconciled === true
    || input?.reconciled === false
    || String(input?.reconcileStatus || '').trim().toLowerCase() === 'unreconciled'
  ) {
    return {
      ok: true,
      status: 200,
      action: 'HOLD_PENDING',
      reason: 'UNRECONCILED_NOT_ELIGIBLE_FOR_RECEIPT',
      sourceColumn,
      holdPending: true,
      reopenedExisting: false,
      allocations: [],
      candidateCodes: [],
      allocatedTotalVnd: 0,
      expectedAmountVnd: Math.max(0, Math.round(Number(input?.amountVnd ?? input?.amount) || 0)),
      isPartialSurplus: false,
      surplusAmount: 0,
      diffVnd: 0,
      rowColorState: 'red',
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      partialWrites: 0,
      capacity: evaluateReconcile2027Capacity(0),
      message: 'Giao dich chua doi soat — khong cong vao thuc thu don hang hoac crmCashEvents.'
    };
  }

  const sheetRowIndex = Math.max(0, Math.floor(Number(input?.sheetRowIndex ?? input?.rowIndex) || 0));
  const totalSheetRows = Math.max(sheetRowIndex, Math.floor(Number(input?.totalSheetRows) || 0));
  const capacity = evaluateReconcile2027Capacity(totalSheetRows);
  if (sheetRowIndex > RECONCILE_2027_SPEC.maxRows) {
    return {
      ok: false,
      status: 400,
      action: 'REJECT_ROW_LIMIT',
      error: 'RECONCILE_2027_ROW_LIMIT_EXCEEDED',
      sourceColumn,
      holdPending: false,
      reopenedExisting: false,
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      partialWrites: 0,
      capacity,
      message: `Dong ${sheetRowIndex} vuot gioi han ${RECONCILE_2027_SPEC.maxRows} dong cua file Doi soat 2027.`
    };
  }

  const amountVnd = Math.round(Number(input?.amountVnd ?? input?.amount) || 0);
  if (input?.clearConfirmedCode === true) {
    return {
      ok: true,
      status: 200,
      action: 'CLEAR_CONFIRMED_CODE',
      reason: '',
      sourceColumn,
      holdPending: false,
      reopenedExisting: false,
      allocations: [],
      candidateCodes: [],
      allocatedTotalVnd: 0,
      expectedAmountVnd: Math.max(0, amountVnd),
      isPartialSurplus: false,
      surplusAmount: 0,
      diffVnd: 0,
      rowColorState: 'white',
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      capacity
    };
  }

  if (!Number.isFinite(amountVnd) || amountVnd <= 0) {
    return {
      ok: true,
      status: 200,
      action: 'HOLD_PENDING',
      reason: 'INVALID_AMOUNT',
      sourceColumn,
      holdPending: true,
      reopenedExisting: false,
      allocations: [],
      allocatedTotalVnd: 0,
      expectedAmountVnd: 0,
      isPartialSurplus: false,
      surplusAmount: 0,
      diffVnd: 0,
      rowColorState: 'red',
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      partialWrites: 0,
      capacity,
      message: 'So tien giao dich khong hop le — giu trang thai cho doi soat, khong ghi phieu thu.'
    };
  }

  const direction = normalizeDirection(input?.direction || BANK_TX_DIRECTIONS.IN);
  const rawFundGroup = input?.fundAccountGroup || input?.sourceGroup || input?.accountGroup || (sourceColumn === 'W' ? 'PL_ACCOUNT' : 'COMPANY_BANK');
  const fundGroup = resolveCanonicalFundAccountGroup(rawFundGroup);
  const rawCat = input?.category30 ?? input?.category ?? '';
  const dirCheck = evaluateDirectorBookingReceiptException({
    accountGroup: fundGroup,
    category30: rawCat,
    directorParty: input?.directorParty || '',
    confirmedCodeCell: input?.yellowCellValue ?? input?.cellValue ?? input?.allocationCell ?? input?.confirmedAllocationCell ?? input?.colL ?? input?.colW ?? input?.orderCode ?? '',
    direction,
    amountVnd
  });

  // Exception 21.5 Case B: Director remits back to COMPANY_BANK -> ONLY reduce director debt (never book receipt)
  if (dirCheck.reduceDirectorDebt === true) {
    return {
      ok: true,
      status: 200,
      action: 'REDUCE_DIRECTOR_DEBT',
      reason: dirCheck.reason,
      sourceColumn,
      holdPending: false,
      reopenedExisting: false,
      allocations: [],
      candidateCodes: dirCheck.orderCodes || [],
      allocatedTotalVnd: 0,
      expectedAmountVnd: amountVnd,
      isPartialSurplus: false,
      surplusAmount: 0,
      diffVnd: 0,
      rowColorState: 'green',
      directorException: dirCheck,
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      capacity
    };
  }

  const allowPartialSurplus = input?.allowPartialSurplus === true;
  const plan = parseYellowCellAllocations(input, amountVnd, {
    allowPartialSurplus,
    orderRemainingVnd: input?.orderRemainingVnd ?? input?.singleCodeRemainingVnd ?? input?.remainingAmount
  });
  const sumOk = allowPartialSurplus
    ? (plan.totalAllocated > 0 && plan.totalAllocated <= amountVnd)
    : (plan.totalAllocated === amountVnd);

  if (!plan.ok || !plan.allocations.length || !sumOk) {
    const reason = plan.errorCode || (plan.totalAllocated > amountVnd ? 'ALLOCATION_EXCEEDS_AMOUNT' : (plan.totalAllocated !== amountVnd ? 'ALLOCATION_SUM_MISMATCH' : 'MISSING_ORDER_CODE'));
    return {
      ok: true,
      status: 200,
      action: 'HOLD_PENDING',
      reason,
      sourceColumn,
      singleCodeImplicit: Boolean(plan.singleCodeImplicit),
      holdPending: true,
      reopenedExisting: false,
      allocations: [],
      candidateCodes: plan.candidateCodes || [],
      allocatedTotalVnd: plan.totalAllocated || 0,
      expectedAmountVnd: amountVnd,
      isPartialSurplus: false,
      surplusAmount: 0,
      diffVnd: (plan.totalAllocated || 0) - amountVnd,
      rowColorState: 'red',
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      partialWrites: 0,
      capacity,
      message: reason === 'SINGLE_CODE_EXCEEDS_REMAINING'
        ? 'Giao dịch 1 mã đơn vượt quá số còn phải thu/chi — chặn cứng, không tự đổi tiền và không tự lập phiếu.'
        : (reason === 'ALLOCATION_SUM_MISMATCH' || reason === 'ALLOCATION_EXCEEDS_AMOUNT'
            ? `Tong phan bo (${(plan.totalAllocated || 0).toLocaleString('vi-VN')}d) lech so tien thuc nhan (${amountVnd.toLocaleString('vi-VN')}d) — giu cho doi soat, 0 ghi nua chung.`
            : 'O vang L/W chua du ma don hop le — giu cho doi soat, 0 ghi phieu thu.')
    };
  }

  const surplusAmount = Math.max(0, amountVnd - plan.totalAllocated);
  const isPartialSurplus = allowPartialSurplus && surplusAmount > 0;
  return {
    ok: true,
    status: 200,
    action: 'READY_TO_ISSUE',
    reason: '',
    sourceColumn,
    singleCodeImplicit: Boolean(plan.singleCodeImplicit),
    holdPending: false,
    reopenedExisting: false,
    allocations: plan.allocations.map((a) => ({ orderCode: a.orderCode, amountVnd: a.amount, amount: a.amount, implicitAmount: Boolean(a.implicitAmount) })),
    candidateCodes: plan.candidateCodes,
    allocatedTotalVnd: plan.totalAllocated,
    expectedAmountVnd: amountVnd,
    isPartialSurplus,
    surplusAmount,
    diffVnd: plan.totalAllocated - amountVnd,
    rowColorState: isPartialSurplus ? 'green_partial_surplus' : 'green',
    directorException: dirCheck,
    autoVatFromPaymentDate: false,
    autoSendToCustomer: false,
    capacity
  };
}

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona, X-TT-Pilot-Test-Mode',
    Vary: 'Origin'
  };
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

function canReconcile(actor) {
  return Boolean(actor?.isSuperAdmin || actor?.isAccountant || actor?.isFounderViewer);
}

/**
 * KT37.05: Booking 2026 tab visibility — strictly Founder & Lan Anh (NV005 / general accountant).
 * Hard-blocks NV006 (Tax), NV007 (Payment), Sales, Manager, CEO, CTV & read-only Persona preview.
 */
function canViewBooking2026(actor, dataEnv = 'pilot') {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPersonaPreview === true || (actor.pilotPersonaActive && actor.isPersonaReadOnly !== false)) {
    return false;
  }
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.PAYMENT) return false;
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true || actor.isCeo === true) return false;
  if (isLanAnhGeneralAccountant(actor, { dataEnv })) return true;
  if (canActorActAsFounder(actor)) return true;
  return false;
}

/**
 * KT37.05: Booking 2026 classification write — strictly Lan Anh (NV005 / general accountant, non-readonly).
 * Blocks Founder, SuperAdmin, NV006 (Tax), NV007 (Payment), Sales, Manager, CEO, CTV & Persona preview!
 */
function canWriteBooking2026(actor, dataEnv = 'pilot') {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPersonaReadOnly === true || actor.isPersonaPreview === true) return false;
  if (canActorActAsFounder(actor)) return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isCeo === true) return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.PAYMENT) return false;
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true) return false;
  return isLanAnhGeneralAccountant(actor, { dataEnv });
}

function deriveBooking2026TxFields(txObj = {}) {
  const t = txObj && typeof txObj === 'object' ? txObj : {};
  const amount = Math.max(0, Math.round(Number(t.amount ?? t.amountVnd) || 0));
  const rawClass = String(t.booking2026Classification || '').trim().toUpperCase();
  const isPure = rawClass === BOOKING_2026_CLASSIFICATIONS.PURE_2026
    || t.isPureBooking2026 === true
    || t.status === 'classified_booking_2026'
    || Number(t.bookingYear) === 2026
    || (t.isBooking2026 === true && t.isMixedBooking2026 !== true && rawClass !== BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027 && Number(t.allocatable2027Vnd ?? 0) <= 0);
  const rawB26Amt = Math.max(0, Math.round(Number(t.booking2026AmountVnd ?? t.booking2026Amount) || 0));
  const isMixed = !isPure && (
    rawClass === BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027
    || t.isMixedBooking2026 === true
    || (rawB26Amt > 0 && (amount === 0 || rawB26Amt < amount))
  );
  const booking2026Classification = isPure
    ? BOOKING_2026_CLASSIFICATIONS.PURE_2026
    : (isMixed ? BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027 : BOOKING_2026_CLASSIFICATIONS.NONE_2027);
  const booking2026AmountVnd = isPure
    ? amount
    : (isMixed ? Math.min(amount || rawB26Amt, rawB26Amt) : 0);
  const allocatable2027Vnd = isPure
    ? 0
    : (isMixed ? Math.max(0, amount - booking2026AmountVnd) : amount);
  const rawSyncState = String(t.booking2026SyncState || '').trim().toUpperCase();
  const booking2026SyncState = Object.prototype.hasOwnProperty.call(BOOKING_2026_SYNC_STATES, rawSyncState)
    ? rawSyncState
    : BOOKING_2026_SYNC_STATES.SYNCED;
  return {
    booking2026Classification,
    isBooking2026: isPure || isMixed,
    isPureBooking2026: isPure,
    isMixedBooking2026: isMixed,
    booking2026AmountVnd,
    allocatable2027Vnd,
    booking2026OrderRef: sanitizeOpsText(t.booking2026OrderRef || '', 120),
    booking2026Note: sanitizeOpsText(t.booking2026Note || '', 500),
    booking2026Reason: sanitizeOpsText(t.booking2026Reason || '', 300),
    booking2026Version: Math.max(0, Math.floor(Number(t.booking2026Version) || 0)),
    booking2026UpdatedBy: sanitizeOpsText(t.booking2026UpdatedBy || '', 160),
    booking2026UpdatedAt: sanitizeOpsText(t.booking2026UpdatedAt || '', 40),
    booking2026History: Array.isArray(t.booking2026History) ? t.booking2026History : [],
    booking2026SyncState
  };
}

/**
 * Pure Booking 2026 row validator wrapping Wave 0 helpers (`parseBooking2026Cell`,
 * `validateBooking2026ReserveConflict`, `computeMixedBooking2026Remaining`).
 */
export function evaluateBooking2026RowClassification({
  rawAn = '',
  rawAo = '',
  txAmountVnd = 0,
  existingAllocated2027Vnd = 0,
  existingVoucherCount = 0,
  reserveFundCode = '',
  category30 = '',
  mode = ''
} = {}) {
  const txAmount = Math.max(0, Math.round(Number(txAmountVnd) || 0));
  const alloc2027 = Math.max(0, Math.round(Number(existingAllocated2027Vnd) || 0));
  const voucherCount = Math.max(0, Math.floor(Number(existingVoucherCount) || 0));
  const modeNorm = String(mode || '').trim().toUpperCase();

  let effAn = rawAn;
  let effAo = rawAo;
  if (modeNorm === BOOKING_2026_CLASSIFICATIONS.NONE_2027) {
    effAn = false;
    effAo = '';
  } else if (modeNorm === BOOKING_2026_CLASSIFICATIONS.PURE_2026) {
    if (alloc2027 > 0 || voucherCount > 0) {
      return {
        ok: false,
        status: 409,
        booking2026Classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
        isBooking2026: false,
        isPureBooking2026: false,
        isMixedBooking2026: false,
        booking2026Flag: false,
        booking2026AmountVnd: 0,
        allocatable2027Vnd: txAmount,
        errorCode: 'BOOKING_2026_HAS_2027_VOUCHER',
        message: 'Giao dịch đã có phiếu thu/chi hoặc phân bổ đơn 2027 — không thể đánh dấu thuần Booking 2026.'
      };
    }
    effAn = true;
    effAo = '';
  } else if (modeNorm === BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027) {
    const aoNum = Math.round(Number(rawAo) || 0);
    if (!Number.isFinite(Number(rawAo)) || aoNum <= 0) {
      return {
        ok: false,
        status: 400,
        booking2026Classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
        isBooking2026: false,
        isPureBooking2026: false,
        isMixedBooking2026: false,
        booking2026Flag: false,
        booking2026AmountVnd: 0,
        allocatable2027Vnd: txAmount,
        errorCode: 'INVALID_BOOKING2026_AMOUNT',
        message: 'Giao dịch hỗn hợp 2026+2027 bắt buộc nhập số tiền Booking 2026 > 0.'
      };
    }
    if (txAmount > 0 && aoNum >= txAmount) {
      return {
        ok: false,
        status: 400,
        booking2026Classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
        isBooking2026: false,
        isPureBooking2026: false,
        isMixedBooking2026: false,
        booking2026Flag: false,
        booking2026AmountVnd: 0,
        allocatable2027Vnd: txAmount,
        errorCode: 'BOOKING2026_MIXED_MUST_BE_LESS_THAN_TX',
        message: 'Số tiền Booking 2026 hỗn hợp phải nhỏ hơn tổng tiền giao dịch sao kê.'
      };
    }
    effAn = false;
    effAo = aoNum;
  }

  const parsed = parseBooking2026Cell(effAn, effAo, txAmount);
  if (!parsed.ok) {
    return {
      ok: false,
      status: 400,
      booking2026Classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
      isBooking2026: false,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      booking2026Flag: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: txAmount,
      errorCode: parsed.errorCode || 'INVALID_BOOKING2026_AMOUNT',
      message: parsed.message || 'Cột Booking 2026 (AN:AO) không hợp lệ.'
    };
  }

  if (parsed.isPureBooking2026 && (alloc2027 > 0 || voucherCount > 0)) {
    return {
      ok: false,
      status: 409,
      booking2026Classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
      isBooking2026: false,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      booking2026Flag: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: txAmount,
      errorCode: 'BOOKING_2026_HAS_2027_VOUCHER',
      message: 'Giao dịch đã có phiếu thu/chi hoặc phân bổ đơn 2027 — không thể đánh dấu thuần Booking 2026.'
    };
  }

  if (parsed.isMixedBooking2026 && txAmount > 0 && (parsed.booking2026AmountVnd + alloc2027 > txAmount)) {
    return {
      ok: false,
      status: 409,
      booking2026Classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
      isBooking2026: false,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      booking2026Flag: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: txAmount,
      errorCode: 'BOOKING2026_EXCEEDS_REMAINING_AFTER_2027_ALLOC',
      message: 'Tổng phần Booking 2026 và số tiền đã phân bổ 2027 vượt quá tổng tiền giao dịch sao kê.'
    };
  }

  const reserveCheck = validateBooking2026ReserveConflict({
    isBooking2026: parsed.isBooking2026,
    booking2026AmountVnd: parsed.booking2026AmountVnd,
    reserveFundCode,
    category30
  });
  if (!reserveCheck.ok) {
    return {
      ok: false,
      status: 409,
      booking2026Classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
      isBooking2026: false,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      booking2026Flag: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: txAmount,
      errorCode: reserveCheck.errorCode,
      message: reserveCheck.message
    };
  }

  const booking2026Classification = parsed.isPureBooking2026
    ? BOOKING_2026_CLASSIFICATIONS.PURE_2026
    : (parsed.isMixedBooking2026 ? BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027 : BOOKING_2026_CLASSIFICATIONS.NONE_2027);
  return {
    ok: true,
    status: 200,
    booking2026Classification,
    isBooking2026: parsed.isBooking2026,
    isPureBooking2026: parsed.isPureBooking2026,
    isMixedBooking2026: parsed.isMixedBooking2026,
    booking2026Flag: parsed.booking2026Flag,
    booking2026AmountVnd: parsed.booking2026AmountVnd,
    allocatable2027Vnd: parsed.allocatable2027Vnd,
    sourceFormat: parsed.sourceFormat,
    errorCode: '',
    message: ''
  };
}

function isSheetsGridLimitError(status, bodyText = '') {
  if (status !== 400) return false;
  const low = String(bodyText || '').toLowerCase();
  return low.includes('exceeds grid limits')
    || low.includes('unable to parse range')
    || low.includes('max column')
    || low.includes('invalid range')
    || low.includes('column index')
    || low.includes('ao')
    || low.includes('an');
}

async function fetchReconcile2027TabsBatchGetWithFallback(env, sheetId, requestedTabs, sheetsToken, fetcher, { rowRange = 'A2', endRow = 5000, valueRenderOption = 'FORMATTED_VALUE' } = {}) {
  const widths = [
    { col: 'AO', endColumnIndex: 41 },
    { col: 'AN', endColumnIndex: 40 },
    { col: 'AM', endColumnIndex: 39 }
  ];
  let lastRes = null;
  let lastDetail = '';
  let attempts = 0;
  for (let i = 0; i < widths.length; i += 1) {
    const w = widths[i];
    attempts += 1;
    const rangeParams = requestedTabs
      .map((t) => `ranges=${encodeURIComponent(`'${t.sheetTab}'!${rowRange}:${w.col}${endRow}`)}`)
      .join('&');
    const getUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?${rangeParams}&valueRenderOption=${valueRenderOption}`;
    const res = await fetcher(getUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${sheetsToken}` }
    });
    if (res && res.ok) {
      const json = await res.json().catch(() => ({}));
      return {
        ok: true,
        res,
        json,
        colWidthUsed: w.col,
        endColumnIndex: w.endColumnIndex,
        fallbackUsed: i > 0,
        attempts
      };
    }
    lastRes = res;
    lastDetail = res && typeof res.text === 'function' ? await res.text().catch(() => '') : '';
    if (i < widths.length - 1 && res && isSheetsGridLimitError(res.status, lastDetail)) {
      continue;
    }
    break;
  }
  return {
    ok: false,
    res: lastRes,
    status: lastRes?.status >= 400 && lastRes?.status < 500 ? lastRes.status : 502,
    error: `SHEETS_BATCH_GET_HTTP_${lastRes?.status || 0}`,
    detail: lastDetail.slice(0, 300),
    attempts
  };
}

function canActorProbeReconcile2027Headers(actor, dataEnv = 'pilot') {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaPreview === true || actor.isPersonaReadOnly === true) return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX) return false;
  if (canActorActAsFounder(actor)) return true;
  if (canActorCreateOutsideVoucher(actor, { dataEnv })) return true;
  if (canActorDisburseApprovedPc(actor)) return true;
  return false;
}

function normalizeRefToken(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function findMatchingOutsidePcForBankDebit(bankTx, candidateOutsidePcs = [], explicitVoucherNo = '') {
  if (!bankTx || normalizeDirection(bankTx.direction) !== BANK_TX_DIRECTIONS.OUT) return null;
  const txAmt = Math.max(0, Math.round(Number(bankTx.amount) || 0));
  if (txAmt <= 0) return null;
  const wantVoucherNo = String(explicitVoucherNo || '').trim().toUpperCase();
  const txRefNorm = normalizeRefToken(bankTx.txRef || bankTx.bankTxRef || '');
  const descUpper = String(bankTx.description || bankTx.memo || '').trim().toUpperCase();
  const descNorm = normalizeRefToken(descUpper);

  for (const pc of candidateOutsidePcs) {
    if (!pc || typeof pc !== 'object') continue;
    const vNo = String(pc.voucherNo || '').trim().toUpperCase();
    if (!vNo) continue;
    if (String(pc.status || '').trim().toLowerCase() === 'voided') continue;
    if (String(pc.orderCode || '').trim()) continue;
    const pcDisbSt = String(pc.disbursementStatus || pc.status || '').trim().toLowerCase();
    const isMatchableOutsidePcStatus = (
      pcDisbSt === OUTSIDE_PC_DISBURSEMENT_STATUSES.TRANSFERRED_WAITING_STATEMENT
      || pcDisbSt === OUTSIDE_PC_DISBURSEMENT_STATUSES.APPROVED_WAITING_PAYMENT
      || pcDisbSt === DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER
      || pcDisbSt === 'approved_pending_transfer'
      || pcDisbSt === 'waiting_statement'
    );
    if (!isMatchableOutsidePcStatus) {
      continue;
    }
    const pcAmt = Math.max(0, Math.round(Number(pc.amount) || 0));
    if (wantVoucherNo) {
      if (vNo === wantVoucherNo && txAmt >= pcAmt) return pc;
      continue;
    }
    if (pcAmt !== txAmt) continue;
    const pcUncNorm = normalizeRefToken(pc.uncRef || '');
    if (txRefNorm && pcUncNorm && (txRefNorm === pcUncNorm || txRefNorm.includes(pcUncNorm) || pcUncNorm.includes(txRefNorm))) {
      return pc;
    }
    if (descUpper && descUpper.includes(vNo)) return pc;
    if (pcUncNorm && pcUncNorm.length >= 4 && descNorm && descNorm.includes(pcUncNorm)) return pc;
  }
  return null;
}

function buildMatchedPaidOutsidePcUpdate(prevPc, bankTx, actor, nowIso) {
  const rawTxDate = String(bankTx?.txDate || '').trim().slice(0, 10);
  const statementDate = /^\d{4}-\d{2}-\d{2}$/.test(rawTxDate) ? rawTxDate : nowIso.slice(0, 10);
  const matchedAmt = Math.max(0, Math.round(Number(bankTx?.amount ?? prevPc?.amount ?? prevPc?.actualPaidVnd) || 0));
  return {
    ...prevPc,
    status: 'paid',
    isVerified: true,
    verificationStatus: 'verified',
    actualPaidVnd: matchedAmt,
    disbursementStatus: OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID,
    disbursementStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS.matched_paid,
    statementDate,
    statementDateLabel: statementDate,
    waitingBankStatement: false,
    linkedBankTxId: bankTx.txId,
    bankTxId: bankTx.txId,
    matchedStatementAt: nowIso,
    matchedStatementBy: actor.email,
    matchedStatementByName: actor.name || actor.email,
    updatedAt: nowIso
  };
}

/* ============================================================================
 * Thẻ 32 M07/M08: Match-First PCxxxx Engine, Anti-Reuse Lock (txdebit_use_*) &
 * 1-batchGet + 1-batchUpdate Firestore-First / Idempotent Sheet-Second Engine
 * ============================================================================ */

const CANONICAL_PC_CODE_RE = /\b(PC\d{4,})\b/i;

const MATCHABLE_PC_STATUSES = new Set([
  DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER,
  DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID,
  OUTSIDE_PC_DISBURSEMENT_STATUSES.TRANSFERRED_WAITING_STATEMENT,
  OUTSIDE_PC_DISBURSEMENT_STATUSES.APPROVED_WAITING_PAYMENT,
  'waiting_statement',
  'approved_pending_transfer',
  'partial_paid'
]);

export function extractPcCodeFromDebitRow(raw = {}) {
  if (!raw || typeof raw !== 'object') return '';
  const tabHint = raw.reconcileSheetGid || raw.sourceTabGid || raw.gid || raw.reconcileSheetTab || raw.sheetTab || raw.tabName || raw.fundAccountGroup || raw.accountGroup || '';
  const tabSpec = resolveReconcile2027TabCols(tabHint);
  const isPl = tabSpec?.layout === 'PL';
  const candidates = [
    raw.pcVoucherNo,
    raw.matchedPcNo,
    raw.voucherNo,
    raw.webVoucherCode,
    isPl ? (raw.colAC ?? raw.AC ?? raw.cells?.AC) : (raw.colU ?? raw.U ?? raw.cells?.U),
    raw.description,
    raw.memo,
    raw.txRef,
    raw.bankTxRef,
    raw.confirmedCodeCell,
    raw.allocationCell,
    typeof raw.orderCode === 'string' ? raw.orderCode : ''
  ];
  for (const c of candidates) {
    const s = String(c ?? '').trim();
    if (!s) continue;
    const m = CANONICAL_PC_CODE_RE.exec(s);
    if (m && m[1]) return String(m[1]).toUpperCase();
  }
  return '';
}

export function buildTxDebitUseLockKey(dataEnv = 'pilot', txFingerprint = '') {
  const cleanEnv = String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  const cleanFp = cleanOpsDocId(String(txFingerprint || '').trim().toUpperCase(), 80);
  if (!cleanFp) return '';
  return cleanOpsDocId(`txdebit_use_${cleanEnv}_${cleanFp}`, 120);
}

/**
 * Pure Match-First evaluator for Bank Debit (OUT) row against an existing PCxxxx voucher.
 * - Blocks reuse when `txDebitLock.status === 'active'` (1 debit tx CANNOT pay 2 PCs).
 * - Allows re-matching when `txDebitLock.status === 'released_by_reversal'`.
 * - Verifies `(pcNo, fundAccountGroup, amount <= remainingToPay)` so NO duplicate PC is ever generated.
 */
export function evaluateDebitMatchFirstPc(row = {}, pcDoc = null, { targetEnv = 'pilot', txDebitLock = null, orderDoc = null } = {}) {
  const amount = Math.round(Math.abs(Number(row?.amount) || 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { outcome: 'HOLD_RCQ', reason: 'INVALID_AMOUNT', message: 'So tien giao dich phai > 0.' };
  }
  const pcNo = String(pcDoc?.voucherNo || row?.candidatePcNo || '').trim().toUpperCase();

  // Anti-reuse lock check (status === 'active' blocks; 'released_by_reversal' permits re-use!)
  if (txDebitLock && typeof txDebitLock === 'object' && String(txDebitLock.status || '').trim().toLowerCase() === 'active') {
    const lockedPc = String(txDebitLock.voucherNo || '').trim().toUpperCase();
    if (pcNo && lockedPc && lockedPc === pcNo) {
      return {
        outcome: 'IDEMPOTENT_SKIP',
        reason: 'TX_DEBIT_ALREADY_MATCHED_SAME_PC',
        pcNo,
        message: `Giao dich da duoc noi vao ${pcNo} truoc do (bo qua trung lap).`
      };
    }
    return {
      outcome: 'HOLD_RCQ',
      reason: 'TX_DEBIT_ALREADY_USED',
      pcNo,
      lockedByVoucherNo: lockedPc,
      message: `Giao dich sao ke nay da duoc dung cho ${lockedPc || 'phieu chi khac'} — cam tai su dung 2 lan.`
    };
  }

  if (!pcDoc || typeof pcDoc !== 'object') {
    return { outcome: 'NO_EXISTING_PC', reason: 'PC_NOT_FOUND', pcNo };
  }
  const pcEnv = pcDoc.dataEnv === 'live' ? 'live' : 'pilot';
  if (pcEnv !== targetEnv) {
    return { outcome: 'HOLD_RCQ', reason: 'DATA_ENV_MISMATCH', pcNo, message: `Phieu chi ${pcNo} khac moi truong ${targetEnv}.` };
  }
  if (String(pcDoc.voucherType || '').trim().toUpperCase() !== VOUCHER_TYPES.PAYMENT) {
    return { outcome: 'HOLD_RCQ', reason: 'NOT_PAYMENT_VOUCHER', pcNo, message: `${pcNo} khong phai Phieu chi.` };
  }
  const stLower = String(pcDoc.status || '').trim().toLowerCase();
  const disbLower = String(pcDoc.disbursementStatus || '').trim().toLowerCase();
  if (stLower === 'voided' || stLower === 'cancelled' || stLower === 'rejected' || disbLower === 'cancelled') {
    return { outcome: 'HOLD_RCQ', reason: 'PC_VOIDED_OR_CANCELLED', pcNo, message: `Phieu chi ${pcNo} da huy.` };
  }

  const pcTotal = Math.max(0, Math.round(Number(pcDoc.amount) || 0));
  const pcPaidBefore = pcDoc.actualPaidVnd !== undefined && pcDoc.actualPaidVnd !== null
    ? Math.max(0, Math.round(Number(pcDoc.actualPaidVnd) || 0))
    : ((stLower === 'paid' || disbLower === OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID || disbLower === 'paid') ? pcTotal : 0);
  const pcRemainingBefore = Math.max(0, pcTotal - pcPaidBefore);

  if (pcRemainingBefore <= 0 || stLower === 'paid' || disbLower === OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID) {
    return {
      outcome: 'HOLD_RCQ',
      reason: 'PC_ALREADY_PAID',
      pcNo,
      message: `Phieu chi ${pcNo} da chi du — giu cho doi soat, khong tao PC thu 2.`
    };
  }

  const isMatchableStatus = MATCHABLE_PC_STATUSES.has(stLower)
    || MATCHABLE_PC_STATUSES.has(disbLower)
    || pcDoc.waitingBankStatement === true;
  if (!isMatchableStatus) {
    return {
      outcome: 'HOLD_RCQ',
      reason: 'PC_STATUS_NOT_MATCHABLE',
      pcNo,
      message: `Phieu chi ${pcNo} khong o trang thai cho chuyen / chi mot phan.`
    };
  }

  // Verify source account match when PC specifies a real bank/fund source
  const pcSourceRaw = String(pcDoc.fundAccountGroup || pcDoc.accountGroup || '').trim();
  const rowSourceRaw = String(row.fundAccountGroup || row.accountGroup || '').trim();
  const pcSourceNorm = pcSourceRaw ? normalizeFundAccountGroup(pcSourceRaw) : '';
  const rowSourceNorm = rowSourceRaw ? normalizeFundAccountGroup(rowSourceRaw) : '';
  if (rowSourceNorm === 'SUPPLIER_FUND_OFFSET') {
    return { outcome: 'HOLD_RCQ', reason: 'OFFSET_NOT_BANK_SOURCE', pcNo, message: 'Bu tru quy NCC khong phai tai khoan sao ke ngan hang.' };
  }
  if (pcSourceNorm && rowSourceNorm && pcSourceNorm !== rowSourceNorm) {
    return {
      outcome: 'HOLD_RCQ',
      reason: 'PC_SOURCE_MISMATCH',
      pcNo,
      expectedSource: pcSourceNorm,
      actualSource: rowSourceNorm,
      message: `Lech nguon chi ${pcNo}: Phieu chi chon ${pcSourceNorm} nhung sao ke thuoc ${rowSourceNorm}.`
    };
  }

  if (amount > pcRemainingBefore) {
    return {
      outcome: 'HOLD_RCQ',
      reason: 'PC_AMOUNT_EXCEEDS_REMAINING',
      pcNo,
      pcRemainingBefore,
      requestedAmount: amount,
      message: `So tien sao ke (${amount}) vuot so con phai chi cua ${pcNo} (${pcRemainingBefore}).`
    };
  }

  const linkedOrderCode = cleanOpsDocId(String(pcDoc.orderCode || '').trim().toUpperCase(), 48);
  if (linkedOrderCode) {
    if (!orderDoc || orderDoc.isDeleted === true || orderDoc.status === 'deleted') {
      return { outcome: 'HOLD_RCQ', reason: 'ORDER_NOT_FOUND', pcNo, orderCode: linkedOrderCode, message: `Khong tim thay don ${linkedOrderCode} cua ${pcNo}.` };
    }
    if (orderDoc.status === OPS_ITEM_STATUSES.CANCELLED) {
      return { outcome: 'HOLD_RCQ', reason: 'ORDER_NOT_ELIGIBLE', pcNo, orderCode: linkedOrderCode, message: `Don ${linkedOrderCode} da huy.` };
    }
    if ((orderDoc.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      return { outcome: 'HOLD_RCQ', reason: 'DATA_ENV_MISMATCH', pcNo, orderCode: linkedOrderCode, message: `Don ${linkedOrderCode} khac moi truong.` };
    }
    if (orderDoc.isLocked === true) {
      return { outcome: 'HOLD_RCQ', reason: 'ORDER_LOCKED', pcNo, orderCode: linkedOrderCode, message: `Don ${linkedOrderCode} da khoa so.` };
    }
  }

  const nextPcPaid = pcPaidBefore + amount;
  const nextPcRemaining = Math.max(0, pcTotal - nextPcPaid);
  const isFullPaid = nextPcRemaining === 0;
  const dncNo = cleanOpsDocId(String(pcDoc.disbursementProposalNo || pcDoc.proposalNo || pcDoc.dncNo || '').trim().toUpperCase(), 48);

  return {
    outcome: 'MATCH_EXISTING_PC',
    pcNo,
    dncNo,
    orderCode: linkedOrderCode,
    fundAccountGroup: rowSourceNorm || pcSourceNorm || 'COMPANY_BANK',
    accountGroup: rowSourceNorm || pcSourceNorm || 'COMPANY_BANK',
    amount,
    pcTotal,
    pcPaidBefore,
    nextPcPaid,
    nextPcRemaining,
    isFullPaid,
    nextStatus: isFullPaid ? DISBURSEMENT_PROPOSAL_STATUSES.PAID : DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID,
    nextDisbursementStatus: isFullPaid ? OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID : DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID,
    nextStatusLabel: isFullPaid ? 'Đã chi' : 'Chi một phần'
  };
}

function colLetterToIndex0(colLetter) {
  return Math.max(0, sheetColLetterToNum(colLetter) - 1);
}

function normalizeDateTokenForSheetMatch(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(s);
  if (m) return `${m[3]}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`;
  return s.slice(0, 10);
}

/**
 * Locate the LIVE row index on one of the 4 ĐỐI SOÁT 2027 tabs using immutable key (sourceTabGid + txFingerprint)
 * — NEVER trusts static sheetRowIndex!
 */
export function findLiveReconcile2027RowInValues(tabValues = [], tabSpec, target = {}) {
  if (!Array.isArray(tabValues) || !tabSpec) return null;
  const refIdx = colLetterToIndex0(tabSpec.txCodeCol);
  const dateIdx = colLetterToIndex0(tabSpec.txDateCol);
  const debitIdx = colLetterToIndex0(tabSpec.debitCol);
  const creditIdx = colLetterToIndex0(tabSpec.creditCol);
  const rowIdIdx = tabSpec.rowIdCol ? colLetterToIndex0(tabSpec.rowIdCol) : -1;

  const targetFp = String(target.txFingerprint || '').trim().toUpperCase();
  const targetFpRef = targetFp.startsWith('REF:') ? targetFp.slice(4) : '';
  const targetRefNorm = String(target.bankTxRef || target.txRef || targetFpRef || '').trim().toUpperCase().replace(/\s+/g, '');
  const targetDate = normalizeDateTokenForSheetMatch(target.txDate || '');
  const targetDir = normalizeDirection(target.direction || BANK_TX_DIRECTIONS.OUT);
  const targetAmt = Math.max(0, Math.round(Number(target.amount) || 0));

  for (let i = 0; i < tabValues.length; i += 1) {
    const r = Array.isArray(tabValues[i]) ? tabValues[i] : [];
    const liveRow = i + 2; // Values fetched starting at row 2 (`A2:AD5000`)
    const rowRef = String(r[refIdx] ?? '').trim().toUpperCase().replace(/\s+/g, '');
    const rowIdVal = rowIdIdx >= 0 ? String(r[rowIdIdx] ?? '').trim().toUpperCase() : '';

    // Priority 1: Exact immutable key match via rowId or bankTxRef/txFingerprint
    if (targetFp && rowIdVal && (rowIdVal === targetFp || `REF:${rowIdVal}` === targetFp)) {
      return { liveRow, rowValues: r };
    }
    if (targetRefNorm && rowRef && rowRef === targetRefNorm) {
      const rowAmt = targetDir === BANK_TX_DIRECTIONS.OUT
        ? parseSheetMoneyVnd(r[debitIdx])
        : parseSheetMoneyVnd(r[creditIdx]);
      if (!targetAmt || rowAmt === 0 || rowAmt === targetAmt) {
        return { liveRow, rowValues: r };
      }
    }
  }

  // Priority 2: Fallback tuple match (txDate + direction + amount) when no bankTxRef exists on row
  if (targetDate && targetAmt > 0) {
    for (let i = 0; i < tabValues.length; i += 1) {
      const r = Array.isArray(tabValues[i]) ? tabValues[i] : [];
      const liveRow = i + 2;
      const rDate = normalizeDateTokenForSheetMatch(r[dateIdx]);
      const rAmt = targetDir === BANK_TX_DIRECTIONS.OUT
        ? parseSheetMoneyVnd(r[debitIdx])
        : parseSheetMoneyVnd(r[creditIdx]);
      if (rDate === targetDate && rAmt === targetAmt) {
        return { liveRow, rowValues: r };
      }
    }
  }
  return null;
}

/**
 * Firestore-First, Idempotent Sheet-Second writeback/reversal across 4 tabs of ĐỐI SOÁT 2027:
 * - Strictly 1 `values:batchGet` + 1 `values:batchUpdate` (<= 2 Sheets HTTP subrequests total!).
 * - Locates LIVE row by immutable key `(sourceTabGid + txFingerprint)`.
 * - 3 standard tabs (`TK công ty` 1503, `TK NTS` 2026122301, `Nguồn khác` 2026122302): writes/clears `U` & `V`.
 * - `TK PL` (1504): checks `AC` is empty OR equals `pcNo` before writing `AC` & `AD`; NEVER touches `U` or `W`!
 * - Reversal mode (`mode === 'reverse'`): ONLY clears `U/V` or `AC/AD` if current live cell matches `pcNo`!
 * - Zero-Wipe: catches Sheets 403/429/5xx cleanly without throwing away Firestore state.
 */
export async function syncMatchedVoucherWritebacksToReconcile2027Sheet({
  env,
  sheetId,
  targets = [],
  mode = 'write',
  applyRowColors = false,
  fetcher = fetch
} = {}) {
  const cleanSheetId = assertNotForbiddenTemplateSheet(sheetId, env);
  const validTargets = (Array.isArray(targets) ? targets : [])
    .map((t) => {
      const tabSpec = resolveReconcile2027TabCols(t?.sourceTabGid || t?.sheetTab || t?.fundAccountGroup || t?.accountGroup || '');
      if (!tabSpec) return null;
      return { ...t, tabSpec };
    })
    .filter(Boolean);

  if (!cleanSheetId || validTargets.length === 0) {
    return { ok: true, skipped: true, batchGetCalls: 0, batchUpdateCalls: 0, written: [], skippedConflicts: [], notFound: [] };
  }

  if (!String(env?.FB_SA_CLIENT_EMAIL || '').trim() || !String(env?.FB_SA_PRIVATE_KEY || '').trim()) {
    return {
      ok: false,
      status: mode === 'reverse' ? 'pending_reversal_sync' : 'pending_writeback',
      error: 'MISSING_SA_CREDENTIALS',
      batchGetCalls: 0,
      batchUpdateCalls: 0,
      written: [],
      skippedConflicts: [],
      notFound: []
    };
  }

  let sheetsToken;
  try {
    sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
  } catch (err) {
    return {
      ok: false,
      status: mode === 'reverse' ? 'pending_reversal_sync' : 'pending_writeback',
      error: err?.message || 'SHEETS_TOKEN_ERROR',
      batchGetCalls: 0,
      batchUpdateCalls: 0,
      written: [],
      skippedConflicts: [],
      notFound: []
    };
  }

  // Group unique tabs -> 1 SINGLE `values:batchGet`
  const uniqueTabs = [];
  const seenTabNames = new Set();
  for (const t of validTargets) {
    if (!seenTabNames.has(t.tabSpec.sheetTab)) {
      seenTabNames.add(t.tabSpec.sheetTab);
      uniqueTabs.push(t.tabSpec);
    }
  }

  const rangeParams = uniqueTabs
    .map((tab) => `ranges=${encodeURIComponent(`'${tab.sheetTab}'!A2:AD5000`)}`)
    .join('&');
  const getUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanSheetId)}/values:batchGet?${rangeParams}&valueRenderOption=FORMULA`;

  let batchGetRes;
  try {
    batchGetRes = await fetcher(getUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${sheetsToken}` }
    });
  } catch (err) {
    return {
      ok: false,
      status: mode === 'reverse' ? 'pending_reversal_sync' : 'pending_writeback',
      error: err?.message || 'SHEETS_BATCH_GET_NETWORK_ERROR',
      batchGetCalls: 1,
      batchUpdateCalls: 0,
      written: [],
      skippedConflicts: [],
      notFound: []
    };
  }

  if (!batchGetRes || !batchGetRes.ok) {
    return {
      ok: false,
      status: mode === 'reverse' ? 'pending_reversal_sync' : 'pending_writeback',
      upstreamStatus: Number(batchGetRes?.status || 0),
      error: `SHEETS_BATCH_GET_HTTP_${batchGetRes?.status || 0}`,
      batchGetCalls: 1,
      batchUpdateCalls: 0,
      written: [],
      skippedConflicts: [],
      notFound: []
    };
  }

  const getJson = await batchGetRes.json().catch(() => ({}));
  const valueRanges = Array.isArray(getJson?.valueRanges) ? getJson.valueRanges : [];
  const tabValuesByName = new Map();
  for (let i = 0; i < uniqueTabs.length; i += 1) {
    tabValuesByName.set(uniqueTabs[i].sheetTab, Array.isArray(valueRanges[i]?.values) ? valueRanges[i].values : []);
  }

  const updateData = [];
  const colorEntries = [];
  const written = [];
  const skippedConflicts = [];
  const notFound = [];

  for (const t of validTargets) {
    const { tabSpec } = t;
    const isPlTab = tabSpec.fundAccountGroup === 'PL_ACCOUNT' || tabSpec.columnLayout === 'PL';
    const codeCol = tabSpec.voucherCodeCol;   // 'U' (3 tabs) or 'AC' (TK PL)
    const statusCol = tabSpec.voucherStatusCol; // 'V' (3 tabs) or 'AD' (TK PL)
    const wantsAmountCol = !isPlTab && (t.writeAmountCol === true || (t.voucherAmount !== undefined && t.voucherAmount !== null && t.voucherAmount !== ''));
    const amountCol = wantsAmountCol ? 'W' : '';

    // Defense-in-depth: NEVER write protected TK PL bank columns U / V / W / X
    if (isProtectedReconcile2027BankCol(tabSpec.fundAccountGroup, codeCol) || isProtectedReconcile2027BankCol(tabSpec.fundAccountGroup, statusCol)) {
      skippedConflicts.push({
        txId: t.txId || '',
        pcNo: t.pcNo || '',
        reason: 'PROTECTED_BANK_COL_BLOCKED',
        sheetTab: tabSpec.sheetTab
      });
      continue;
    }

    const tabRows = tabValuesByName.get(tabSpec.sheetTab) || [];
    const hit = findLiveReconcile2027RowInValues(tabRows, tabSpec, t);
    if (!hit) {
      notFound.push({ txId: t.txId || '', pcNo: t.pcNo || '', txFingerprint: t.txFingerprint || '', sheetTab: tabSpec.sheetTab });
      continue;
    }

    const { liveRow, rowValues } = hit;
    const liveCodeVal = String(rowValues[colLetterToIndex0(codeCol)] ?? '').trim();
    const liveStatusVal = String(rowValues[colLetterToIndex0(statusCol)] ?? '').trim();
    const liveAmtVal = amountCol ? String(rowValues[colLetterToIndex0(amountCol)] ?? '').trim() : '';
    const expectedPcNo = String(t.pcNo || t.voucherNo || '').trim().toUpperCase();

    // Formula guard: NEVER overwrite a formula cell starting with '='
    if (liveCodeVal.startsWith('=') || liveStatusVal.startsWith('=') || (amountCol && liveAmtVal.startsWith('='))) {
      skippedConflicts.push({
        txId: t.txId || '',
        pcNo: expectedPcNo,
        liveRow,
        sheetTab: tabSpec.sheetTab,
        reason: 'FORMULA_CELL_PROTECTED'
      });
      continue;
    }

    if (mode === 'reverse') {
      // Step 5 Rollback invariant: ONLY clear U/V (and W if standard) or AC/AD when current live cell matches exact pcNo!
      if (!liveCodeVal || liveCodeVal.toUpperCase() !== expectedPcNo) {
        skippedConflicts.push({
          txId: t.txId || '',
          pcNo: expectedPcNo,
          liveRow,
          sheetTab: tabSpec.sheetTab,
          liveValue: liveCodeVal,
          reason: liveCodeVal ? 'LIVE_CELL_MISMATCH_SKIP_CLEAR' : 'ALREADY_EMPTY'
        });
        continue;
      }
      const endCol = amountCol || statusCol;
      updateData.push({
        range: `'${tabSpec.sheetTab}'!${codeCol}${liveRow}:${endCol}${liveRow}`,
        majorDimension: 'ROWS',
        values: [amountCol ? ['', '', ''] : ['', '']]
      });
      if (applyRowColors || t.rowColorState) {
        colorEntries.push({ sheetId: tabSpec.gid, rowIndex: liveRow, rowColorState: t.rowColorState || 'white' });
      }
      written.push({
        txId: t.txId || '',
        pcNo: expectedPcNo,
        sheetTab: tabSpec.sheetTab,
        sourceTabGid: tabSpec.gid,
        liveRow,
        columns: amountCol ? [codeCol, statusCol, amountCol] : [codeCol, statusCol],
        cleared: true
      });
    } else {
      // Write invariant (especially TK PL col AC): cell MUST be empty OR already equal to pcNo!
      if (liveCodeVal && liveCodeVal.toUpperCase() !== expectedPcNo) {
        skippedConflicts.push({
          txId: t.txId || '',
          pcNo: expectedPcNo,
          liveRow,
          sheetTab: tabSpec.sheetTab,
          liveValue: liveCodeVal,
          reason: `CONFLICT_NONEMPTY_${codeCol}`
        });
        continue;
      }
      const statusText = sanitizeOpsText(t.statusLabel || 'Đã chi', 80);
      const endCol = amountCol || statusCol;
      const amtNum = amountCol ? Math.max(0, Math.round(Number(t.voucherAmount) || 0)) : null;
      const rowWriteVals = amountCol ? [expectedPcNo, statusText, amtNum] : [expectedPcNo, statusText];
      updateData.push({
        range: `'${tabSpec.sheetTab}'!${codeCol}${liveRow}:${endCol}${liveRow}`,
        majorDimension: 'ROWS',
        values: [rowWriteVals]
      });
      if (applyRowColors || t.rowColorState) {
        colorEntries.push({ sheetId: tabSpec.gid, rowIndex: liveRow, rowColorState: t.rowColorState || 'green' });
      }
      written.push({
        txId: t.txId || '',
        pcNo: expectedPcNo,
        sheetTab: tabSpec.sheetTab,
        sourceTabGid: tabSpec.gid,
        liveRow,
        columns: amountCol ? [codeCol, statusCol, amountCol] : [codeCol, statusCol],
        values: rowWriteVals
      });
    }
  }

  if (updateData.length === 0) {
    return {
      ok: true,
      status: 'synced',
      batchGetCalls: 1,
      batchUpdateCalls: 0,
      colorBatchUpdateCalls: 0,
      written,
      skippedConflicts,
      notFound,
      batchUpdatePayload: null,
      colorBatchUpdatePayload: null
    };
  }

  const batchUpdatePayload = {
    valueInputOption: 'RAW',
    data: updateData
  };
  const postUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanSheetId)}/values:batchUpdate`;

  let batchUpdateRes;
  try {
    batchUpdateRes = await fetcher(postUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sheetsToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(batchUpdatePayload)
    });
  } catch (err) {
    return {
      ok: false,
      status: mode === 'reverse' ? 'pending_reversal_sync' : 'pending_writeback',
      error: err?.message || 'SHEETS_BATCH_UPDATE_NETWORK_ERROR',
      batchGetCalls: 1,
      batchUpdateCalls: 1,
      colorBatchUpdateCalls: 0,
      written: [],
      skippedConflicts,
      notFound,
      batchUpdatePayload
    };
  }

  if (!batchUpdateRes || !batchUpdateRes.ok) {
    return {
      ok: false,
      status: mode === 'reverse' ? 'pending_reversal_sync' : 'pending_writeback',
      upstreamStatus: Number(batchUpdateRes?.status || 0),
      error: `SHEETS_BATCH_UPDATE_HTTP_${batchUpdateRes?.status || 0}`,
      batchGetCalls: 1,
      batchUpdateCalls: 1,
      colorBatchUpdateCalls: 0,
      written: [],
      skippedConflicts,
      notFound,
      batchUpdatePayload
    };
  }

  let colorBatchUpdateCalls = 0;
  let colorBatchUpdatePayload = null;
  if (colorEntries.length > 0) {
    colorBatchUpdatePayload = buildReconcile2027RowColorBatchRequests(colorEntries);
    if (colorBatchUpdatePayload.requests.length > 0) {
      const colorUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanSheetId)}:batchUpdate`;
      colorBatchUpdateCalls = 1;
      await fetcher(colorUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sheetsToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(colorBatchUpdatePayload)
      }).catch(() => null);
    }
  }

  return {
    ok: true,
    status: 'synced',
    batchGetCalls: 1,
    batchUpdateCalls: 1,
    colorBatchUpdateCalls,
    written,
    skippedConflicts,
    notFound,
    batchUpdatePayload,
    colorBatchUpdatePayload
  };
}

async function fetchReconcile2027SheetHeaderAndFormulaSamples(env, sheetId, tabName, fetcher) {
  if (!String(env?.FB_SA_CLIENT_EMAIL || '').trim() || !String(env?.FB_SA_PRIVATE_KEY || '').trim()) {
    return {
      ok: false,
      status: 503,
      error: 'MISSING_SA_CREDENTIALS',
      message: 'Chua cau hinh FB_SA_CLIENT_EMAIL / FB_SA_PRIVATE_KEY cho Google Sheets API.'
    };
  }
  const sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
  const widths = ['AO', 'AN', 'AM'];
  let res = null;
  let detail = '';
  let colWidthUsed = 'AO';
  for (let i = 0; i < widths.length; i += 1) {
    colWidthUsed = widths[i];
    const r1 = encodeURIComponent(`'${tabName}'!A1:${colWidthUsed}2`);
    const r2 = encodeURIComponent(`'${tabName}'!A3:${colWidthUsed}7`);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?ranges=${r1}&ranges=${r2}&valueRenderOption=FORMULA`;
    res = await fetcher(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${sheetsToken}` }
    });
    if (res && res.ok) break;
    detail = res && typeof res.text === 'function' ? await res.text().catch(() => '') : '';
    if (i < widths.length - 1 && res && isSheetsGridLimitError(res.status, detail)) {
      continue;
    }
    break;
  }
  if (!res || !res.ok) {
    return {
      ok: false,
      status: 409,
      error: 'SHEET_HEADER_DRIFT_BLOCKED',
      upstreamStatus: res?.status || 0,
      detail: detail.slice(0, 300),
      message: `Khong doc duoc tieu de tab "${tabName}" tu Google Sheets — chan ghi Fail-Closed.`
    };
  }
  const json = await res.json().catch(() => ({}));
  const valueRanges = Array.isArray(json?.valueRanges) ? json.valueRanges : [];
  const headerRows = Array.isArray(valueRanges[0]?.values) ? valueRanges[0].values : [];
  const hasFormulaRange = valueRanges.length >= 2 && valueRanges[1] && typeof valueRanges[1] === 'object';
  const formulaSampleRows = hasFormulaRange
    ? (Array.isArray(valueRanges[1].values) ? valueRanges[1].values : [])
    : null;
  return { ok: true, headerRows, formulaSampleRows, colWidthUsed };
}

/**
 * Read-through, write-coalescing transaction proxy.
 * Allows calling syncOrderAndIndexInTx & loyaltyCore helpers multiple times inside 1 ACID Firestore tx
 * without issuing redundant batchGet HTTP subrequests or duplicate writes to the same document path.
 */
function createCoalescingTxProxy(rawTx, env) {
  const readCache = new Map();
  const pendingWrites = new Map();

  return {
    id: rawTx.id,
    async batchGet(docNames = []) {
      const uniqueMissing = [];
      const seen = new Set();
      for (const dn of docNames) {
        if (!dn || readCache.has(dn) || seen.has(dn)) continue;
        seen.add(dn);
        uniqueMissing.push(dn);
      }
      if (uniqueMissing.length > 0) {
        const fetched = await rawTx.batchGet(uniqueMissing);
        for (const dn of uniqueMissing) {
          const snap = fetched.get(dn) || { exists: false, data: null, updateTime: '' };
          readCache.set(dn, snap);
        }
      }
      const out = new Map();
      for (const dn of docNames) {
        const snap = readCache.get(dn);
        out.set(
          dn,
          snap
            ? { ...snap, data: snap.data ? { ...snap.data } : null }
            : { exists: false, data: null, updateTime: '' }
        );
      }
      return out;
    },
    set(collection, docId, dataObj, opts = {}) {
      const dn = fsDocName(env, collection, docId);
      const prev = readCache.get(dn);
      const prevData = prev?.exists && prev.data ? prev.data : {};
      const updateMask = Array.isArray(opts?.updateMask) && opts.updateMask.length ? opts.updateMask : null;
      const nextData = updateMask ? { ...prevData, ...dataObj } : { ...dataObj };
      readCache.set(dn, { exists: true, data: nextData, updateTime: prev?.updateTime || '' });

      const prevPending = pendingWrites.get(dn);
      if (prevPending && prevPending.kind === 'set') {
        if (prevPending.updateMask && updateMask) {
          const mergedMask = Array.from(new Set([...prevPending.updateMask, ...updateMask]));
          pendingWrites.set(dn, {
            kind: 'set',
            collection,
            docId,
            dataObj: { ...prevPending.dataObj, ...dataObj },
            updateMask: mergedMask
          });
        } else if (!prevPending.updateMask && updateMask) {
          pendingWrites.set(dn, {
            kind: 'set',
            collection,
            docId,
            dataObj: { ...prevPending.dataObj, ...dataObj },
            updateMask: null
          });
        } else {
          pendingWrites.set(dn, { kind: 'set', collection, docId, dataObj: { ...dataObj }, updateMask });
        }
      } else {
        pendingWrites.set(dn, { kind: 'set', collection, docId, dataObj: { ...dataObj }, updateMask });
      }
    },
    delete(collection, docId) {
      const dn = fsDocName(env, collection, docId);
      readCache.set(dn, { exists: false, data: null, updateTime: '' });
      pendingWrites.set(dn, { kind: 'delete', collection, docId });
    },
    flush() {
      for (const op of pendingWrites.values()) {
        if (op.kind === 'delete') {
          rawTx.delete(op.collection, op.docId);
        } else {
          rawTx.set(op.collection, op.docId, op.dataObj, op.updateMask ? { updateMask: op.updateMask } : {});
        }
      }
      pendingWrites.clear();
    }
  };
}

function collectOrderIndexDocNames(env, orders = []) {
  const names = new Set();
  for (const o of orders) {
    if (!o || !o.orderCode) continue;
    const dataEnv = o.dataEnv === 'live' ? 'live' : 'pilot';
    names.add(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${dataEnv}_manifest`));
    const activeBucket = o.indexActiveBucket || `${dataEnv}_active_${hashOrderCode(o.orderCode)}`;
    names.add(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, activeBucket));
    if (o.indexMonthShard) {
      names.add(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, o.indexMonthShard));
    }
  }
  return Array.from(names);
}

async function loadLoyaltyConfig(env, saToken, fetcher) {
  const [portalSnap, opsCfgSnap] = await Promise.all([
    fsGetDoc(env, saToken, 'portal_loyalty_config', 'default', fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'loyalty_config', fetcher).catch(() => null)
  ]);
  const d = { ...(portalSnap?.data || {}), ...(opsCfgSnap?.data || {}) };
  const pointsPerRoomNight = Number(d.pointsPerRoomNight) > 0 ? Number(d.pointsPerRoomNight) : 1;
  const webPointsPerRoomNight = Number(d.webPointsPerRoomNight) > 0
    ? Math.round(Number(d.webPointsPerRoomNight))
    : CTV_POINTS_CHANNEL_RATES.WEB_POINTS_PER_ROOM_NIGHT;
  const legacyWebPointsPerRoomNight = Number(d.legacyWebPointsPerRoomNight) > 0
    ? Math.round(Number(d.legacyWebPointsPerRoomNight))
    : CTV_POINTS_CHANNEL_RATES.LEGACY_WEB_POINTS_PER_ROOM_NIGHT;
  const outsideWebPointsPerRoomNight = Number(d.outsideWebPointsPerRoomNight) > 0
    ? Math.round(Number(d.outsideWebPointsPerRoomNight))
    : CTV_POINTS_CHANNEL_RATES.OUTSIDE_WEB_POINTS_PER_ROOM_NIGHT;
  const rawEff = String(d.webPointsEffectiveFrom || d.effectiveFrom || '').trim();
  const webPointsEffectiveFrom = /^\d{4}-\d{2}-\d{2}/.test(rawEff)
    ? rawEff.slice(0, 10)
    : CTV_POINTS_CHANNEL_RATES.DEFAULT_WEB_5PTS_EFFECTIVE_FROM;
  const policyVersion = Number(d.policyVersion) > 0 ? Math.floor(Number(d.policyVersion)) : 2;
  const tiers = Array.isArray(d.tiers) && d.tiers.length ? d.tiers : DEFAULT_TIERS;
  return {
    pointsPerRoomNight,
    webPointsPerRoomNight,
    legacyWebPointsPerRoomNight,
    outsideWebPointsPerRoomNight,
    webPointsEffectiveFrom,
    effectiveFrom: webPointsEffectiveFrom,
    policyVersion,
    tiers
  };
}

function resolveOpsOrderLoyaltyRate(order = {}, loyaltyCfg = {}, nowMs = Date.now()) {
  const normalizedOrder = {
    ...order,
    bookingDate: order?.bookingDate || order?.bookedDate || order?.createdAt || ''
  };
  const ch = resolveOrderLoyaltyChannel(order);
  const rateChannel = ch === 'web' ? 'web' : 'outside_web';
  return resolveCtvPointRateForOrder({
    order: normalizedOrder,
    config: loyaltyCfg,
    sourceChannel: rateChannel,
    items: Array.isArray(order?.items) ? order.items : null,
    nowMs
  });
}

async function resolveExactReversalPointsInTx(tx, env, { order = {}, orderEnv = 'live', curCycle = 1, creditedNights = 0, loyaltyCfg = {} } = {}) {
  const normalizedOrder = {
    ...order,
    bookingDate: order?.bookingDate || order?.bookedDate || order?.createdAt || ''
  };
  if (Number(normalizedOrder.loyaltyCreditedPoints) > 0) {
    return resolveOrderReversalPoints({
      order: normalizedOrder,
      ledgerDoc: null,
      config: loyaltyCfg,
      creditedNights
    });
  }
  const key = normalizedOrder.canonicalLoyaltyKey || buildCanonicalLoyaltyKey(normalizedOrder.sourceCtvRequestId, normalizedOrder.orderCode);
  const candidateIds = [];
  const lastId = cleanLoyaltyDocId(normalizedOrder.loyaltyLastEntryId || '');
  if (lastId) candidateIds.push(lastId);
  const fallbackId = buildPilotIsolatedDocId(buildCreditEntryId(key, curCycle), orderEnv);
  if (fallbackId && !candidateIds.includes(fallbackId)) candidateIds.push(fallbackId);

  let ledgerDoc = null;
  if (candidateIds.length > 0) {
    const docNames = candidateIds.map((id) => fsDocName(env, 'portal_loyalty_ledger', id));
    const ledgerMap = await tx.batchGet(docNames);
    for (const dn of docNames) {
      const snap = ledgerMap.get(dn);
      if (snap?.exists && snap.data) {
        ledgerDoc = {
          ...snap.data,
          pointsDelta: snap.data.pointsDelta ?? snap.data.earnedPoints
        };
        break;
      }
    }
  }
  return resolveOrderReversalPoints({
    order: normalizedOrder,
    ledgerDoc,
    config: loyaltyCfg,
    creditedNights
  });
}

function isEligibleCtvUid(rawUid) {
  const uid = cleanLoyaltyDocId(rawUid);
  return Boolean(uid && !uid.startsWith('ctv_code_'));
}

function getOrderRoomNights(order) {
  // v6.8.13 (#5): hotel-only eligible room-nights when the order carries its items; else fall back to totalRoomNights.
  if (Array.isArray(order?.items) && order.items.length > 0) {
    return Math.max(0, Math.floor(Number(computeEligibleHotelRoomNights(order.items)) || 0));
  }
  return Math.max(0, Math.floor(Number(order?.totalRoomNights ?? order?.verifiedRoomNights) || 0));
}

function hasValidCheckOutDate(order) {
  return /^\d{4}-\d{2}-\d{2}/.test(String(order?.checkOut || '').trim());
}

/**
 * v6.8.13 (#5): Pilot loyalty is fully isolated (pilot__ prefix). It only runs when explicitly enabled
 * per order (enablePilotIsolatedLoyalty) or globally (config.pilotEndToEndReady) so legacy Pilot Firewall behaviour is preserved.
 */
function isPilotIsolatedLoyaltyAllowed(order, config = {}) {
  return order?.enablePilotIsolatedLoyalty === true || config?.pilotEndToEndReady === true;
}

function resolveOrderLoyaltyChannel(order) {
  const raw = String(order?.sourceChannel || order?.channel || '').trim().toLowerCase();
  if (raw === 'zalo' || raw === 'web') return raw;
  return order?.sourceCtvRequestId ? 'web' : 'zalo';
}

/** Orders already queued for loyalty that are still waiting for their check-out date must NOT be re-queued by every drain. */
function isAwaitingCheckoutLoyalty(order, nowMs = Date.now()) {
  return order?.loyaltyAwaitCheckout === true && hasValidCheckOutDate(order) && !isOrderCheckedOutVn(order.checkOut, nowMs);
}

/**
 * Cancel a queued (not yet matured) pending loyalty item when its payment allocation is reversed.
 */
function cancelPendingLoyaltyInTx(tx, env, order, dataEnv, actorEmail = '') {
  const key = order.canonicalLoyaltyKey || buildCanonicalLoyaltyKey(order.sourceCtvRequestId, order.orderCode);
  const pendingId = buildPendingLoyaltyIndexDocId(dataEnv, key);
  const uid = cleanLoyaltyDocId(order.ctvUid);
  const rewardId = dataEnv === 'pilot' ? `pilot__${uid}` : uid;
  const pendName = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, pendingId);
  const rewName = fsDocName(env, 'portal_ctv_rewards', rewardId);
  return tx.batchGet([pendName, rewName]).then((snap) => {
    const pend = snap.get(pendName);
    if (!pend?.exists || pend.data?.status !== 'PENDING_CHECKOUT') return { cancelled: false };
    const rew = snap.get(rewName)?.data || {};
    const nowIso = new Date().toISOString();
    const pts = Math.max(0, Number(pend.data.pendingPoints) || 0);
    tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, pendingId, {
      ...pend.data,
      status: 'CANCELLED',
      cancelledAt: nowIso,
      cancelledBy: actorEmail,
      updatedAt: nowIso
    });
    tx.set('portal_ctv_rewards', rewardId, {
      ...rew,
      pendingPoints: Math.max(0, (Number(rew.pendingPoints) || 0) - pts),
      updatedAt: nowIso
    });
    return { cancelled: true, pendingPoints: pts };
  });
}

function normalizeDirection(raw) {
  const u = String(raw || '').trim().toUpperCase();
  if (u === BANK_TX_DIRECTIONS.OUT || u === 'DEBIT' || u === 'CHI') return BANK_TX_DIRECTIONS.OUT;
  return BANK_TX_DIRECTIONS.IN;
}

const CANONICAL_FUND_ACCOUNT_GROUP_KEYS = new Set(Object.keys(OPS_FUND_ACCOUNT_GROUPS));

function resolveCanonicalFundAccountGroup(rawGroup) {
  const upper = String(rawGroup || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (upper === 'SUPPLIER_FUND_OFFSET' || upper === 'BU_TRU_QUY' || upper === 'BU_TRU_CONG_NO_QUY') {
    return 'SUPPLIER_FUND_OFFSET';
  }
  if (CANONICAL_FUND_ACCOUNT_GROUP_KEYS.has(upper)) return upper;
  if (!upper || upper === 'COMPANY_ACCOUNT' || upper === 'COMPANY' || upper === 'TK_CONG_TY') return 'COMPANY_BANK';
  if (upper === 'PL' || upper === 'TK_PL' || upper === 'PL_ACCOUNT' || upper === 'PERSONAL' || upper === 'PERSONAL_ACCOUNT') return 'PL_ACCOUNT';
  if (upper === 'NTS' || upper === 'TK_NTS' || upper === 'NTS_ACCOUNT') return 'NTS_ACCOUNT';
  if (upper === 'OTHER' || upper === 'NGUON_KHAC' || upper === 'OTHER_SOURCE' || upper === 'CASH') return 'OTHER_SOURCE';
  return normalizeFundAccountGroup(upper);
}

function resolveAccountGroupBit(rawGroup) {
  const upper = String(rawGroup || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (upper === 'SUPPLIER_FUND_OFFSET' || upper === 'BU_TRU_QUY' || upper === 'BU_TRU_CONG_NO_QUY') {
    return { accountGroup: ACCOUNT_GROUPS.SUPPLIER_FUND_OFFSET, fundAccountGroup: 'SUPPLIER_FUND_OFFSET', bit: 0 };
  }
  if (CANONICAL_FUND_ACCOUNT_GROUP_KEYS.has(upper)) {
    const bit = upper === 'COMPANY_BANK'
      ? ACCOUNT_GROUP_BITS.COMPANY_ACCOUNT
      : (upper === 'OTHER_SOURCE' ? ACCOUNT_GROUP_BITS.CASH : ACCOUNT_GROUP_BITS.PERSONAL_ACCOUNT);
    return { accountGroup: upper, fundAccountGroup: upper, bit };
  }
  const grp = normalizeAccountGroup(rawGroup) || ACCOUNT_GROUPS.COMPANY;
  return {
    accountGroup: grp,
    fundAccountGroup: resolveCanonicalFundAccountGroup(grp),
    bit: ACCOUNT_GROUP_BITS[grp] || ACCOUNT_GROUP_BITS.COMPANY_ACCOUNT
  };
}

function matchesTxAccountGroupFilter(txObj, rawFilter) {
  const f = String(rawFilter || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (!f || f === 'ALL') return true;
  const isOffset = txObj?.isSupplierFundOffset === true
    || String(txObj?.effectiveSourceGroup || '').toUpperCase() === 'SUPPLIER_FUND_OFFSET'
    || resolveCanonicalFundAccountGroup(txObj?.fundAccountGroup || txObj?.accountGroup || '') === 'SUPPLIER_FUND_OFFSET';
  if (f === 'SUPPLIER_FUND_OFFSET' || f === 'BU_TRU_QUY' || f === 'BU_TRU_CONG_NO_QUY') {
    return isOffset;
  }
  if (f === 'REAL_SOURCES') {
    return !isOffset && RECONCILE_2027_V23_1_SPEC.realSourceIds.includes(
      resolveCanonicalFundAccountGroup(txObj?.fundAccountGroup || txObj?.accountGroup || '')
    );
  }
  if (isOffset) return false;
  const txFund = resolveCanonicalFundAccountGroup(txObj?.fundAccountGroup || txObj?.accountGroup || '');
  if (CANONICAL_FUND_ACCOUNT_GROUP_KEYS.has(f)) return txFund === f;
  const legacyF = normalizeAccountGroup(f);
  if (legacyF === ACCOUNT_GROUPS.COMPANY) return txFund === 'COMPANY_BANK' || txObj?.accountGroup === ACCOUNT_GROUPS.COMPANY;
  if (legacyF) return normalizeAccountGroup(txObj?.accountGroup) === legacyF;
  return txFund === normalizeFundAccountGroup(f);
}

function deriveReconcileRowColorState(txObj = {}) {
  const explicit = String(txObj?.rowColorState || '').trim().toLowerCase();
  if (explicit === 'booking_2026' || explicit === 'green' || explicit === 'green_partial_surplus' || explicit === 'red' || explicit === 'white') {
    return explicit;
  }
  const b26 = deriveBooking2026TxFields(txObj);
  if (b26.isPureBooking2026) {
    return 'booking_2026';
  }
  if (txObj?.hasValidationError === true || txObj?.categoryDirectionValid === false || txObj?.status === 'error' || Boolean(txObj?.pendingReason)) {
    return 'red';
  }
  const amount = Math.max(0, Math.round(Number(txObj?.amount) || 0));
  const target2027 = b26.isMixedBooking2026 ? b26.allocatable2027Vnd : amount;
  const allocated = Math.max(0, Math.round(Number(txObj?.allocatedAmount) || 0));
  const surplus = Math.max(0, Math.round(Number(txObj?.surplusPendingAmount) || 0));
  if (allocated > 0 && (surplus > 0 || (target2027 > 0 && allocated < target2027))) {
    return 'green_partial_surplus';
  }
  if (txObj?.status === 'allocated' || (target2027 > 0 && allocated >= target2027)) {
    return 'green';
  }
  return 'white';
}

function formatNormalizedAllocationCell(allocations = []) {
  return (Array.isArray(allocations) ? allocations : [])
    .filter((a) => a && a.orderCode && Number(a.amount ?? a.amountVnd) > 0)
    .map((a) => `${String(a.orderCode).trim().toUpperCase()}: ${Math.round(Number(a.amount ?? a.amountVnd)).toLocaleString('en-US')}`)
    .join('\n');
}

function resolveReconcile2027TabMeta(rawSourceOrTab) {
  const raw = String(rawSourceOrTab ?? '').trim();
  if (!raw) return null;
  if (raw === '1503' || raw.toLowerCase() === 'gid=1503') {
    return RECONCILE_2027_V23_1_MAPPING.realSources[0];
  }
  if (raw === '1504' || raw.toLowerCase() === 'gid=1504') {
    return RECONCILE_2027_V23_1_MAPPING.realSources[1];
  }
  if (raw === '2026122301' || raw.toLowerCase() === 'gid=2026122301') {
    return RECONCILE_2027_V23_1_MAPPING.realSources[2];
  }
  if (raw === '2026122302' || raw.toLowerCase() === 'gid=2026122302') {
    return RECONCILE_2027_V23_1_MAPPING.realSources[3];
  }
  const folded = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!folded) return null;
  // Strictly read directly from the 4 real statement tabs — reject legacy summary tabs!
  if (
    folded.includes('TONG_HOP')
    || folded.includes('BANG_TONG')
    || folded.includes('TONG_THU_CHI')
    || folded === 'SUMMARY'
    || folded === 'SUMMARY_ALL'
  ) {
    return null;
  }
  if (folded === 'COMPANY_BANK' || folded === 'TK_CONG_TY' || folded === 'CONG_TY' || folded === 'COMPANY_ACCOUNT') {
    return RECONCILE_2027_V23_1_MAPPING.realSources[0];
  }
  if (folded === 'PL_ACCOUNT' || folded === 'TK_PL' || folded === 'PL' || folded === 'PHUONG_LINH' || folded === 'TK_PHUONG_LINH') {
    return RECONCILE_2027_V23_1_MAPPING.realSources[1];
  }
  if (folded === 'NTS_ACCOUNT' || folded === 'TK_NTS' || folded === 'NTS') {
    return RECONCILE_2027_V23_1_MAPPING.realSources[2];
  }
  if (folded === 'OTHER_SOURCE' || folded === 'NGUON_KHAC' || folded === 'OTHER') {
    return RECONCILE_2027_V23_1_MAPPING.realSources[3];
  }
  return null;
}

async function assertPeriodNotClosedInTx(tx, env, dataEnv, txDateIso) {
  const day = String(txDateIso || '').trim().slice(0, 10);
  const ym = day.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ym)) return null;
  const yyyy = ym.slice(0, 4);
  const monthNum = Number(ym.slice(5, 7));
  const quarter = Math.ceil(monthNum / 3);
  const candidateIds = Array.from(new Set([
    cleanOpsDocId(`${dataEnv}_period_${ym}`, 64),
    /^\d{4}-\d{2}-\d{2}$/.test(day) ? cleanOpsDocId(`${dataEnv}_day_${day}`, 64) : '',
    cleanOpsDocId(`${dataEnv}_${ym}`, 64),
    cleanOpsDocId(`${dataEnv}_period_${yyyy}-Q${quarter}`, 64),
    cleanOpsDocId(`${dataEnv}_period_${yyyy}`, 64)
  ].filter(Boolean)));
  const docNames = candidateIds.map((id) => fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, id));
  const snapMap = await tx.batchGet(docNames);
  for (let i = 0; i < docNames.length; i++) {
    const snap = snapMap.get(docNames[i]);
    if (!snap?.exists || !snap.data) continue;
    const d = snap.data;
    const isClosed = String(d.status || '').trim().toLowerCase() === 'closed'
      || (d.frozenSnapshot === true && String(d.status || '').trim().toLowerCase() !== 'open');
    if (isClosed) {
      throw Object.assign(
        new Error(`Ky ${d.periodKey || ym} da chot so, khong duoc sua truc tiep. Vui long lap but toan dieu chinh (ADJ).`),
        {
          status: 409,
          code: 'PERIOD_CLOSED_USE_ADJUSTMENT',
          payload: {
            periodKey: d.periodKey || ym,
            closureId: d.closureId || candidateIds[i],
            txDateIso: day
          }
        }
      );
    }
  }
  return null;
}

function parseCandidateOrderCodes(raw) {
  if (Array.isArray(raw)) {
    const out = [];
    for (const item of raw) {
      const c = cleanOpsDocId(String(item || '').trim().toUpperCase(), 48);
      if (c && !out.includes(c)) out.push(c);
    }
    return out;
  }
  const str = String(raw || '').trim();
  if (!str) return [];
  const parts = str.split(/[,;/\s]+/).map((p) => cleanOpsDocId(p.trim().toUpperCase(), 48)).filter(Boolean);
  return Array.from(new Set(parts));
}

function sanitizeCounterPrefix(raw, fallback) {
  const clean = sanitizeOpsText(raw || '', 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return clean || fallback;
}

function buildTxAllocIdemKey(dataEnv, txKey, orderCode) {
  const cleanTx = cleanOpsDocId(String(txKey || '').trim().toUpperCase(), 64);
  const cleanOrd = cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 32);
  if (!cleanTx || !cleanOrd) return '';
  return cleanOpsDocId(`txalloc_${dataEnv}_${cleanTx}__${cleanOrd}`, 120);
}

export const MULTI_TYPE_ORDER_CODE_RE = /^(?:TIMES(?:BK|TD|DVL)|BOOKING|TOUR|LT|LANDTOUR|VE|VMB|AIR|MB|XE)[A-Z0-9_-]*\d+[A-Z0-9_-]*$/i;

export function classifyOrderCodeServiceKind(rawOrderCode) {
  const code = String(rawOrderCode || '').trim().toUpperCase();
  if (!code) return 'OTHER';
  if (/^(?:TIMESBK|BOOKING)/.test(code)) return 'BOOKING';
  if (/^(?:TIMESTD|TOUR)/.test(code)) return 'TOUR_GROUP';
  if (/^TIMESDVL/.test(code)) return 'RETAIL_SERVICE';
  if (/^(?:AIR|VMB|MB)/.test(code)) return 'AIR';
  if (/^(?:LT|LANDTOUR)/.test(code)) return 'LANDTOUR';
  if (/^VE/.test(code)) return 'TICKET';
  if (/^XE/.test(code)) return 'CAR';
  return 'OTHER';
}

export function classifyBankTxSpecialScenario(rawInput) {
  let candidate = '';
  if (typeof rawInput === 'string') {
    candidate = rawInput;
  } else if (rawInput && typeof rawInput === 'object') {
    const probes = [
      rawInput.specialScenario,
      rawInput.specialScenarioCode,
      rawInput.category30,
      rawInput.category30Label,
      rawInput.category30Id,
      rawInput.category,
      rawInput.statusColumnLabel,
      rawInput.fundLabel,
      rawInput.description
    ];
    for (const p of probes) {
      if (!p) continue;
      const found = classifyReconcileSpecialScenario(p);
      if (found) {
        candidate = p;
        break;
      }
    }
  }
  const base = classifyReconcileSpecialScenario(candidate);
  if (!base) return null;
  const code = base.code || base.scenario;
  return {
    ...base,
    code,
    scenario: code,
    isBankInterest: code === RECONCILE_SPECIAL_SCENARIOS.BANK_INTEREST,
    isSupplierRefund: code === RECONCILE_SPECIAL_SCENARIOS.SUPPLIER_REFUND,
    isPendingSettlement: code === RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND,
    separatedFromSupplierRefund: code === RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND,
    isInternalTransferNeutral: code === RECONCILE_SPECIAL_SCENARIOS.CASH_INTERNAL_TRANSFER,
    isNonOrderServiceFee: code === RECONCILE_SPECIAL_SCENARIOS.NON_ORDER_SERVICE_FEE
  };
}

export function parseMultiTypeOrderAllocationCell(rawCell, opts = {}) {
  const allowPartialSurplus = opts && opts.allowPartialSurplus === true;
  const allowSingleCodeImplicit = !opts || opts.allowSingleCodeImplicit !== false;
  const text = String(rawCell ?? '').trim();
  if (!text) {
    return {
      ok: false,
      allocations: [],
      totalAllocated: 0,
      hasDuplicateOrder: false,
      invalidLines: [],
      orderKinds: [],
      isMixedOrderTypes: false,
      errorCode: 'EMPTY_ALLOCATION_CELL',
      ...(allowPartialSurplus ? { isPartialSurplus: false, surplusAmount: 0, rowColorState: 'red' } : {})
    };
  }

  const lines = text.split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean);

  // M35.11 Unified Parser: delegate standard TIMES(BK|TD|DVL) bare single-code & remaining check to Wave 0 opsFinanceSchema.js
  if (allowSingleCodeImplicit && lines.length === 1 && MULTI_TYPE_ORDER_CODE_RE.test(lines[0])) {
    const code = lines[0].toUpperCase();
    const orderKind = classifyOrderCodeServiceKind(code);
    if (/^TIMES(?:BK|TD|DVL)[A-Z0-9]+$/i.test(code)) {
      const w0 = parseMultiOrderAllocationCell(lines[0], opts);
      return {
        ...w0,
        allocations: (w0.allocations || []).map((a) => ({ ...a, orderKind })),
        orderKinds: w0.allocations && w0.allocations.length ? [orderKind] : [],
        isMixedOrderTypes: false
      };
    }
    const expectedAmount = Math.round(Number(opts.expectedAmount || 0));
    const rawRem = opts.orderRemainingVnd ?? opts.singleCodeRemainingVnd ?? opts.remainingAmount;
    const hasRemaining = rawRem !== undefined && rawRem !== null && rawRem !== '' && Number.isFinite(Number(rawRem));
    if (hasRemaining) {
      const remainingAmount = Math.max(0, Math.round(Number(rawRem)));
      if (expectedAmount > remainingAmount || (expectedAmount > 0 && remainingAmount <= 0)) {
        return {
          ok: false,
          singleCodeImplicit: true,
          orderCode: code,
          allocations: [],
          totalAllocated: 0,
          expectedAmount,
          remainingAmount,
          excessAmount: Math.max(0, expectedAmount - remainingAmount),
          hasDuplicateOrder: false,
          invalidLines: [],
          orderKinds: [],
          isMixedOrderTypes: false,
          errorCode: 'SINGLE_CODE_EXCEEDS_REMAINING',
          rowColorState: 'red',
          ...(allowPartialSurplus ? { isPartialSurplus: false, surplusAmount: 0 } : {})
        };
      }
      const matchedAmount = expectedAmount > 0 ? expectedAmount : remainingAmount;
      return {
        ok: true,
        singleCodeImplicit: true,
        orderCode: code,
        allocations: [{ orderCode: code, orderKind, amount: matchedAmount, rawLine: lines[0], implicitAmount: true }],
        totalAllocated: matchedAmount,
        remainingAmount,
        hasDuplicateOrder: false,
        invalidLines: [],
        orderKinds: [orderKind],
        isMixedOrderTypes: false,
        errorCode: '',
        ...(allowPartialSurplus ? { isPartialSurplus: false, surplusAmount: 0, rowColorState: 'white' } : {})
      };
    }
    const implicitAmount = expectedAmount > 0 ? expectedAmount : null;
    return {
      ok: true,
      singleCodeImplicit: true,
      needsOrderRemainingCheck: true,
      orderCode: code,
      allocations: [{ orderCode: code, orderKind, amount: implicitAmount, rawLine: lines[0], implicitAmount: true }],
      totalAllocated: implicitAmount || 0,
      hasDuplicateOrder: false,
      invalidLines: [],
      orderKinds: [orderKind],
      isMixedOrderTypes: false,
      errorCode: '',
      ...(allowPartialSurplus ? { isPartialSurplus: false, surplusAmount: 0, rowColorState: 'white' } : {})
    };
  }

  // If every line starts with standard TIMES(BK|TD|DVL), reuse Wave 0 parseMultiOrderAllocationCell directly
  const allTimesCodes = lines.every((line) => /^TIMES(?:BK|TD|DVL)[A-Z0-9]+\s*[:=\-\u2013\u2014]/i.test(line));
  if (allTimesCodes) {
    const w0 = parseMultiOrderAllocationCell(text, opts);
    const enrichedAllocs = (w0.allocations || []).map((a) => ({
      ...a,
      orderKind: classifyOrderCodeServiceKind(a.orderCode)
    }));
    const kinds = Array.from(new Set(enrichedAllocs.map((a) => a.orderKind)));
    return {
      ...w0,
      allocations: enrichedAllocs,
      orderKinds: kinds,
      isMixedOrderTypes: kinds.length > 1
    };
  }

  const allocations = [];
  const invalidLines = [];
  const seen = new Set();
  let hasDuplicateOrder = false;
  let totalAllocated = 0;

  for (const line of lines) {
    const m = line.match(/^([A-Z0-9_-]+)\s*[:=\-\u2013\u2014]\s*([0-9.,\s]+?)\s*(?:đ|vnd)?$/i);
    if (!m || !MULTI_TYPE_ORDER_CODE_RE.test(m[1])) {
      invalidLines.push(line);
      continue;
    }
    const orderCode = m[1].toUpperCase();
    const rawNum = m[2].replace(/\s+/g, '');
    if (/\d[.,]\d{1,2}$/.test(rawNum) && !/^\d{1,3}(?:[.,]\d{3})+$/.test(rawNum)) {
      invalidLines.push(line);
      continue;
    }
    const amount = Number(rawNum.replace(/[.,]/g, ''));
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      invalidLines.push(line);
      continue;
    }
    if (seen.has(orderCode)) hasDuplicateOrder = true;
    seen.add(orderCode);
    const orderKind = classifyOrderCodeServiceKind(orderCode);
    allocations.push({ orderCode, orderKind, amount, rawLine: line });
    totalAllocated += amount;
  }

  const orderKinds = Array.from(new Set(allocations.map((a) => a.orderKind)));
  const isMixedOrderTypes = orderKinds.length > 1;

  if (invalidLines.length > 0) {
    return {
      ok: false,
      allocations,
      totalAllocated,
      hasDuplicateOrder,
      invalidLines,
      orderKinds,
      isMixedOrderTypes,
      errorCode: 'INVALID_ALLOCATION_LINE',
      ...(allowPartialSurplus ? { isPartialSurplus: false, surplusAmount: 0, rowColorState: 'red' } : {})
    };
  }
  if (hasDuplicateOrder) {
    return {
      ok: false,
      allocations,
      totalAllocated,
      hasDuplicateOrder,
      invalidLines,
      orderKinds,
      isMixedOrderTypes,
      errorCode: 'DUPLICATE_ORDER_IN_CELL',
      ...(allowPartialSurplus ? { isPartialSurplus: false, surplusAmount: 0, rowColorState: 'red' } : {})
    };
  }
  if (!allocations.length) {
    return {
      ok: false,
      allocations,
      totalAllocated,
      hasDuplicateOrder,
      invalidLines,
      orderKinds,
      isMixedOrderTypes,
      errorCode: 'EMPTY_ALLOCATION_CELL',
      ...(allowPartialSurplus ? { isPartialSurplus: false, surplusAmount: 0, rowColorState: 'red' } : {})
    };
  }

  const expectedAmount = Number(opts.expectedAmount || 0);
  if (allowPartialSurplus) {
    if (expectedAmount > 0) {
      const expected = Math.round(expectedAmount);
      if (totalAllocated > expected) {
        return {
          ok: false,
          allocations,
          totalAllocated,
          hasDuplicateOrder: false,
          invalidLines: [],
          orderKinds,
          isMixedOrderTypes,
          errorCode: 'ALLOCATION_EXCEEDS_AMOUNT',
          isPartialSurplus: false,
          surplusAmount: 0,
          excessAmount: totalAllocated - expected,
          rowColorState: 'red'
        };
      }
      if (totalAllocated < expected) {
        return {
          ok: true,
          allocations,
          totalAllocated,
          hasDuplicateOrder: false,
          invalidLines: [],
          orderKinds,
          isMixedOrderTypes,
          errorCode: '',
          isPartialSurplus: true,
          surplusAmount: expected - totalAllocated,
          rowColorState: 'green_partial_surplus'
        };
      }
    }
    return {
      ok: true,
      allocations,
      totalAllocated,
      hasDuplicateOrder: false,
      invalidLines: [],
      orderKinds,
      isMixedOrderTypes,
      errorCode: '',
      isPartialSurplus: false,
      surplusAmount: 0,
      rowColorState: 'white'
    };
  }

  if (expectedAmount > 0 && Math.round(expectedAmount) !== totalAllocated) {
    return {
      ok: false,
      allocations,
      totalAllocated,
      hasDuplicateOrder: false,
      invalidLines: [],
      orderKinds,
      isMixedOrderTypes,
      errorCode: 'ALLOCATION_SUM_MISMATCH'
    };
  }

  return {
    ok: true,
    allocations,
    totalAllocated,
    hasDuplicateOrder: false,
    invalidLines: [],
    orderKinds,
    isMixedOrderTypes,
    errorCode: ''
  };
}

export function evaluateCommitPoolBankTxPlanB(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  if (src.insertColumns === true || src.allowInsertColumn === true) {
    return {
      ok: false,
      status: 400,
      error: 'COMMIT_PLAN_B_NO_COLUMN_INSERT',
      reserveFundColumnsPreserved: COMMIT_POOL_SHEET_PLAN_B.reserveFundColumnsPreserved,
      columnsInserted: false,
      message: 'Phương án B tuyệt đối không chèn thêm cột vào Sheet Đối soát 2027 (bảo toàn AJ:AM cho Quỹ Dự phòng).'
    };
  }

  const allowedCols = [COMMIT_POOL_SHEET_PLAN_B.receiptColumn, COMMIT_POOL_SHEET_PLAN_B.paymentColumn];
  const rawExplicitCol = String(src.sheetColumn || src.targetColumn || '').trim().toUpperCase();
  if (rawExplicitCol && !allowedCols.includes(rawExplicitCol)) {
    return {
      ok: false,
      status: 403,
      error: 'COMMIT_PLAN_B_COLUMN_FORBIDDEN',
      blockedColumn: rawExplicitCol,
      allowedColumns: allowedCols,
      reserveFundColumnsPreserved: COMMIT_POOL_SHEET_PLAN_B.reserveFundColumnsPreserved,
      columnsInserted: false,
      message: `Phương án B chỉ được ghi mục Commit vào cột ${allowedCols.join('/')} và tuyệt đối bảo toàn ${COMMIT_POOL_SHEET_PLAN_B.reserveFundColumnsPreserved} cho Quỹ Dự phòng.`
    };
  }

  const tabMeta = resolveReconcile2027TabMeta(src.sheetTab || src.tabName || src.fundAccountGroup || src.accountGroup || 'COMPANY_BANK');
  const direction = normalizeDirection(src.direction || BANK_TX_DIRECTIONS.IN);
  let targetColumn = rawExplicitCol;
  if (!targetColumn) {
    targetColumn = tabMeta?.columnLayout === 'PL'
      ? COMMIT_POOL_SHEET_PLAN_B.paymentColumn
      : COMMIT_POOL_SHEET_PLAN_B.receiptColumn;
  }

  const rawCatInput = String(src.commitCategory || src.sheetCategory || src.category30 || src.categoryKey || src.category || '').trim();
  const normCatKey = rawCatInput
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[\s/-]+/g, '_');

  let commitCategoryKey = '';
  let commitCategoryLabel = '';
  if (
    normCatKey === 'PARTNER_DEPOSIT_IN'
    || normCatKey.includes('NHAN_COC_DOI_TAC')
  ) {
    commitCategoryKey = 'PARTNER_DEPOSIT_IN';
    commitCategoryLabel = COMMIT_POOL_SHEET_PLAN_B.categories.PARTNER_DEPOSIT_IN;
  } else if (
    normCatKey === 'PARTNER_DEPOSIT_REFUND'
    || normCatKey.includes('HOAN_COC_DOI_TAC')
  ) {
    commitCategoryKey = 'PARTNER_DEPOSIT_REFUND';
    commitCategoryLabel = COMMIT_POOL_SHEET_PLAN_B.categories.PARTNER_DEPOSIT_REFUND;
  } else if (
    normCatKey === 'SUPPLIER_COMMIT_DEPOSIT'
    || normCatKey.includes('COC_TRA_TRUOC_NCC')
    || normCatKey.includes('TRA_TRUOC_NCC')
  ) {
    commitCategoryKey = 'SUPPLIER_COMMIT_DEPOSIT';
    commitCategoryLabel = COMMIT_POOL_SHEET_PLAN_B.categories.SUPPLIER_COMMIT_DEPOSIT;
  } else if (direction === BANK_TX_DIRECTIONS.OUT) {
    commitCategoryKey = 'SUPPLIER_COMMIT_DEPOSIT';
    commitCategoryLabel = COMMIT_POOL_SHEET_PLAN_B.categories.SUPPLIER_COMMIT_DEPOSIT;
  } else {
    commitCategoryKey = 'PARTNER_DEPOSIT_IN';
    commitCategoryLabel = COMMIT_POOL_SHEET_PLAN_B.categories.PARTNER_DEPOSIT_IN;
  }

  const commitContractId = cleanOpsDocId(String(src.commitContractId || src.contractId || '').trim(), 96);
  const partnerName = sanitizeOpsText(src.partnerName || src.commitPartnerName || '', 120);
  const commitSyncStatus = (commitContractId && partnerName) ? 'LINKED_READY_SYNC' : 'PENDING_COMMIT_LINK';

  return {
    ok: true,
    status: 200,
    mode: COMMIT_POOL_SHEET_PLAN_B.mode,
    targetColumn,
    allowedColumns: allowedCols,
    reserveFundColumnsPreserved: COMMIT_POOL_SHEET_PLAN_B.reserveFundColumnsPreserved,
    columnsInserted: false,
    direction,
    commitCategoryKey,
    commitCategoryLabel,
    commitContractId,
    partnerName,
    commitSyncStatus,
    sheetPlanB: COMMIT_POOL_SHEET_PLAN_B
  };
}

export function inspectSuggestedOrderCodes(text) {
  const src = String(text || '');
  // Exclude bank transfer ref prefixes like MB / MBCT / MBVCB (e.g. MBCT270115, MB123456)
  const re = /\b(?:TIMES(?:BK|TD|DVL)|BOOKING|TOUR|LT|LANDTOUR|VE|VMB|AIR|XE)[A-Z0-9_-]*\d+[A-Z0-9_-]*/gi;
  const codes = [];
  const brokenFragments = [];
  const seen = new Set();
  let m;
  while ((m = re.exec(src)) !== null) {
    const code = String(m[0] || '').toUpperCase();
    if (/^MB(?:CT|VCB|FT|BANK)?\d/i.test(code)) continue;
    const after = src.slice(m.index + m[0].length);
    // Reject broken split-digit fragments including newline or up to 3 stray digits (e.g. "TIMESTD42 0", "TIMESTD42\n0", "TIMESTD42 012")
    const splitDigitM = /^[ \t\r\n]+(\d{1,3})(?=$|[\s,;)\]])/.exec(after);
    if (splitDigitM && !/^[ \t\r\n]+\d{1,3}[\/\-.:]\d/.test(after)) {
      brokenFragments.push(`${code} ${splitDigitM[1]}`);
      continue;
    }
    if (!seen.has(code)) {
      seen.add(code);
      codes.push(code);
    }
  }
  return { codes, brokenFragments };
}

export function extractSuggestedOrderCodes(text) {
  return inspectSuggestedOrderCodes(text).codes;
}

export const RECONCILE_MATCH_SOURCES = Object.freeze({
  FORMULA_MX: 'formula_mx',
  REGEX_FALLBACK: 'regex_fallback',
  AI_PENDING: 'ai_pending'
});

/**
 * Formula-first suggestion matcher (M/X priority):
 *  1) If Sheet formula suggestion column M/X has a non-empty value -> `matchSource = 'formula_mx'`
 *     (NEVER overwrites M/X and NEVER invokes regex/AI fallback over M/X).
 *  2) Only when M/X is blank -> runs strict regex fallback (`inspectSuggestedOrderCodes`) -> `matchSource = 'regex_fallback'`.
 *  3) Only when both M/X is blank AND regex finds 0 codes -> `matchSource = 'ai_pending'` (marks pending, NEVER fakes an AI call).
 */
export function resolveReconcileSuggestionMatch({ suggestedCodeCellReadOnly = '', description = '' } = {}) {
  const formulaRaw = String(suggestedCodeCellReadOnly ?? '').trim();
  const hasFormulaValue = Boolean(formulaRaw && formulaRaw !== '-' && formulaRaw !== '—' && formulaRaw !== '–');
  if (hasFormulaValue) {
    return {
      matchSource: RECONCILE_MATCH_SOURCES.FORMULA_MX,
      suggestedCode: formulaRaw,
      suggestedCodes: extractSuggestedOrderCodes(formulaRaw),
      suggestedCodeCellReadOnly: formulaRaw,
      fallbackUsed: false,
      aiPending: false,
      aiInvoked: false,
      brokenFragments: []
    };
  }
  const inspected = inspectSuggestedOrderCodes(description || '');
  if (inspected.codes.length > 0) {
    return {
      matchSource: RECONCILE_MATCH_SOURCES.REGEX_FALLBACK,
      suggestedCode: inspected.codes.join(', '),
      suggestedCodes: inspected.codes,
      suggestedCodeCellReadOnly: '',
      fallbackUsed: true,
      aiPending: false,
      aiInvoked: false,
      brokenFragments: inspected.brokenFragments
    };
  }
  return {
    matchSource: RECONCILE_MATCH_SOURCES.AI_PENDING,
    suggestedCode: '',
    suggestedCodes: [],
    suggestedCodeCellReadOnly: '',
    fallbackUsed: true,
    aiPending: true,
    aiInvoked: false,
    brokenFragments: inspected.brokenFragments
  };
}

function parseReconcileRowAllocationPlan(raw, amount, opts = {}) {
  const allowPartialSurplus = opts?.allowPartialSurplus === true;
  if (Array.isArray(raw?.allocations) && raw.allocations.length > 0) {
    const allocations = [];
    const seen = new Set();
    let hasDuplicateOrder = false;
    let totalAllocated = 0;
    const rawLines = [];
    for (const entry of raw.allocations) {
      const code = cleanOpsDocId(entry?.orderCode || '', 48).toUpperCase();
      const amt = Math.round(Number(entry?.amount) || 0);
      rawLines.push(`${code}: ${amt}`);
      if (!MULTI_TYPE_ORDER_CODE_RE.test(code) || !Number.isSafeInteger(amt) || amt <= 0) {
        return {
          ok: false,
          allocations,
          totalAllocated,
          candidateCodes: extractSuggestedOrderCodes(rawLines.join('\n')),
          rawLines,
          orderKinds: Array.from(new Set(allocations.map((a) => a.orderKind))),
          isMixedOrderTypes: false,
          isPartialSurplus: false,
          surplusAmount: 0,
          errorCode: 'INVALID_ALLOCATION_LINE'
        };
      }
      if (seen.has(code)) hasDuplicateOrder = true;
      seen.add(code);
      allocations.push({ orderCode: code, orderKind: classifyOrderCodeServiceKind(code), amount: amt, rawLine: `${code}: ${amt}` });
      totalAllocated += amt;
    }
    const candidateCodes = Array.from(seen);
    const orderKinds = Array.from(new Set(allocations.map((a) => a.orderKind)));
    const isMixedOrderTypes = orderKinds.length > 1;
    if (hasDuplicateOrder) {
      return { ok: false, allocations, totalAllocated, candidateCodes, rawLines, orderKinds, isMixedOrderTypes, isPartialSurplus: false, surplusAmount: 0, errorCode: 'DUPLICATE_ORDER_IN_CELL' };
    }
    if (allowPartialSurplus) {
      if (amount > 0 && totalAllocated > amount) {
        return { ok: false, allocations, totalAllocated, candidateCodes, rawLines, orderKinds, isMixedOrderTypes, isPartialSurplus: false, surplusAmount: 0, errorCode: 'ALLOCATION_EXCEEDS_AMOUNT' };
      }
      const surplusAmount = amount > 0 ? Math.max(0, amount - totalAllocated) : 0;
      return {
        ok: true,
        allocations,
        totalAllocated,
        candidateCodes,
        rawLines,
        orderKinds,
        isMixedOrderTypes,
        isPartialSurplus: surplusAmount > 0,
        surplusAmount,
        errorCode: ''
      };
    }
    if (totalAllocated !== amount) {
      return { ok: false, allocations, totalAllocated, candidateCodes, rawLines, orderKinds, isMixedOrderTypes, isPartialSurplus: false, surplusAmount: 0, errorCode: 'ALLOCATION_SUM_MISMATCH' };
    }
    return { ok: true, allocations, totalAllocated, candidateCodes, rawLines, orderKinds, isMixedOrderTypes, isPartialSurplus: false, surplusAmount: 0, errorCode: '' };
  }

  const explicitCell = raw?.allocationCell
    ?? raw?.confirmedAllocationCell
    ?? raw?.colL
    ?? raw?.colW
    ?? raw?.multiOrderCell
    ?? raw?.allocationsText
    ?? raw?.allocationText
    ?? '';
  const fallbackOrderStr = Array.isArray(raw?.orderCode)
    ? raw.orderCode.join('\n')
    : String(raw?.orderCode || '').trim();
  const cellText = String(explicitCell || '').trim() || fallbackOrderStr;

  if (!cellText) {
    return { ok: false, allocations: [], totalAllocated: 0, candidateCodes: [], rawLines: [], orderKinds: [], isMixedOrderTypes: false, isPartialSurplus: false, surplusAmount: 0, errorCode: 'MISSING_ORDER_CODE' };
  }

  const rawLines = cellText.split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean);
  const parsed = parseMultiTypeOrderAllocationCell(cellText, {
    expectedAmount: amount,
    allowPartialSurplus,
    allowSingleCodeImplicit: true,
    ...(opts?.orderRemainingVnd !== undefined ? { orderRemainingVnd: opts.orderRemainingVnd } : {}),
    ...(opts?.singleCodeRemainingVnd !== undefined ? { singleCodeRemainingVnd: opts.singleCodeRemainingVnd } : {}),
    ...(opts?.remainingAmount !== undefined ? { remainingAmount: opts.remainingAmount } : {})
  });
  const candidateCodes = Array.from(new Set([
    ...parsed.allocations.map((a) => a.orderCode),
    ...(parsed.orderCode ? [parsed.orderCode] : []),
    ...extractSuggestedOrderCodes(cellText)
  ]));
  return {
    ok: parsed.ok,
    singleCodeImplicit: Boolean(parsed.singleCodeImplicit),
    needsOrderRemainingCheck: Boolean(parsed.needsOrderRemainingCheck),
    allocations: parsed.allocations,
    totalAllocated: parsed.totalAllocated,
    candidateCodes,
    rawLines,
    orderKinds: parsed.orderKinds || [],
    isMixedOrderTypes: Boolean(parsed.isMixedOrderTypes),
    isPartialSurplus: Boolean(parsed.isPartialSurplus),
    surplusAmount: Math.max(0, Math.round(Number(parsed.surplusAmount) || 0)),
    errorCode: parsed.errorCode || ''
  };
}

/**
 * Process all PENDING_CREDIT / ADJUSTMENT_PENDING live orders belonging to a SINGLE CTV in 1 atomic tx.
 * Hard Pilot Firewall: ONLY runs for dataEnv === 'live'.
 */
async function processSingleCtvLoyaltyGroup(env, saToken, actor, { ctvUid, orderCodes = [] }, loyaltyCfg, nowIso, fetcher, auditAction, opts = {}) {
  const targetEnv = opts?.dataEnv === 'pilot' ? 'pilot' : 'live';
  const isPilotRun = targetEnv === 'pilot';
  if (!isEligibleCtvUid(ctvUid) || !orderCodes.length) {
    return { ctvUid, creditedOrders: [], adjustedOrders: [], queuedOrders: [], updatedOrders: [] };
  }

  return runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);
    const ordNames = orderCodes.map((code) => fsDocName(env, OPS_COLLECTIONS.ORDERS, code));
    const ordMap = await tx.batchGet(ordNames);

    const liveOrders = [];
    for (const code of orderCodes) {
      const snap = ordMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, code));
      if (!snap?.exists || !snap.data) continue;
      const o = { ...snap.data, orderCode: snap.data.orderCode || code };
      if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (isPilotRun && !isPilotIsolatedLoyaltyAllowed(o, { pilotEndToEndReady: opts?.pilotEndToEndReady === true })) continue;
      if (cleanLoyaltyDocId(o.ctvUid) !== cleanLoyaltyDocId(ctvUid)) continue;
      liveOrders.push(o);
    }

    if (!liveOrders.length) {
      tx.flush();
      return { ctvUid, creditedOrders: [], adjustedOrders: [], queuedOrders: [], updatedOrders: [] };
    }

    const idxNames = collectOrderIndexDocNames(env, liveOrders);
    if (idxNames.length) await tx.batchGet(idxNames);

    const pendingCreditOrders = [];
    const adjustmentOrders = [];
    for (const o of liveOrders) {
      const state = o.loyaltySyncState || OPS_LOYALTY_STATES.NONE;
      if (
        o.ctvLoyaltyLocked === true
        || state === OPS_LOYALTY_STATES.LOCKED_NO_POINTS
        || state === OPS_LOYALTY_STATES.REVOKED
      ) {
        continue;
      }
      const rn = getOrderRoomNights(o);
      const creditedRn = Math.max(0, Math.floor(Number(o.creditedRoomNights) || 0));
      if (state === OPS_LOYALTY_STATES.PENDING_CREDIT && rn > 0) {
        pendingCreditOrders.push(o);
      } else if (state === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING && rn !== creditedRn) {
        adjustmentOrders.push(o);
      }
    }

    const creditedOrders = [];
    const adjustedOrders = [];
    const queuedOrders = [];
    const updatedOrders = [];

    // v6.8.13 (#5): split by check-out gate. Orders w/o a valid check-out date keep the legacy immediate-credit path.
    const nowMs = Date.parse(nowIso) || Date.now();
    const queueOrders = [];
    const matureOrders = [];
    const creditNowOrders = [];
    for (const o of pendingCreditOrders) {
      if (hasValidCheckOutDate(o) && !isOrderCheckedOutVn(o.checkOut, nowMs)) {
        queueOrders.push(o);
      } else if (o.loyaltyAwaitCheckout === true) {
        matureOrders.push(o);
      } else {
        creditNowOrders.push(o);
      }
    }

    // 1) Not yet checked out -> pendingPoints only (0 usablePoints), isolated by pilot__ prefix on Pilot.
    for (const o of queueOrders) {
      const rn = getOrderRoomNights(o);
      const rateInfo = resolveOpsOrderLoyaltyRate(o, loyaltyCfg, nowMs);
      const q = await queuePendingLoyaltyInTx(tx, env, {
        ctvUid,
        ctvShortCode: o.ctvShortCode || '',
        orderCode: o.orderCode,
        sourceCtvRequestId: o.sourceCtvRequestId || '',
        checkOut: o.checkOut,
        roomNights: rn,
        pointsPerRoomNight: rateInfo.usableRatePerNight ?? rateInfo.ratePerNight,
        tierPointsPerRoomNight: rateInfo.tierRatePerNight ?? rateInfo.ratePerNight,
        loyaltyCycle: Math.max(1, Math.floor(Number(o.loyaltyCycle) || 1)),
        sourceChannel: resolveOrderLoyaltyChannel(o),
        salesEmail: o.salesEmail || o.assignedSalesEmail || '',
        branch: o.branchCode || o.branch || '',
        actorEmail: actor.email,
        dataEnv: targetEnv,
        allowPilotIsolated: isPilotRun
      });
      if (q.pendingIndexId && !q.alreadyCredited) {
        tx.set(
          OPS_COLLECTIONS.LOOKUP_INDEX,
          q.pendingIndexId,
          {
            loyaltyPolicyVersion: rateInfo.policyVersion,
            loyaltyPointsPerRoomNightSnapshot: rateInfo.ratePerNight
          },
          { updateMask: ['loyaltyPolicyVersion', 'loyaltyPointsPerRoomNightSnapshot'] }
        );
      }
      const pendingPts = q.pendingPoints || Math.round(rn * rateInfo.ratePerNight);
      const nextOrder = {
        ...o,
        loyaltyCycle: Math.max(1, Math.floor(Number(o.loyaltyCycle) || 1)),
        canonicalLoyaltyKey: o.canonicalLoyaltyKey || buildCanonicalLoyaltyKey(o.sourceCtvRequestId, o.orderCode),
        loyaltyPolicyVersion: rateInfo.policyVersion,
        loyaltyPointsPerRoomNightSnapshot: rateInfo.ratePerNight,
        ...(q.alreadyCredited
          ? {
              loyaltySyncState: OPS_LOYALTY_STATES.CREDITED,
              creditedRoomNights: rn,
              loyaltyCreditedPoints: Math.round(rn * rateInfo.ratePerNight),
              loyaltyAwaitCheckout: false
            }
          : { loyaltyAwaitCheckout: true, loyaltyPendingPoints: pendingPts, loyaltyPendingQueuedAt: nowIso })
      };
      const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
      updatedOrders.push(synced);
      queuedOrders.push({
        orderCode: o.orderCode,
        roomNights: rn,
        ratePerNight: rateInfo.ratePerNight,
        policyVersion: rateInfo.policyVersion,
        pendingPoints: pendingPts,
        checkOut: String(o.checkOut || '').slice(0, 10),
        pendingIndexId: q.pendingIndexId || '',
        alreadyCredited: Boolean(q.alreadyCredited)
      });
    }

    // 2) Already checked out and previously queued -> mature pending into usablePoints.
    const stillCreditNow = [...creditNowOrders];
    for (const o of matureOrders) {
      const key = o.canonicalLoyaltyKey || buildCanonicalLoyaltyKey(o.sourceCtvRequestId, o.orderCode);
      const pendName = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, buildPendingLoyaltyIndexDocId(targetEnv, key));
      const pendSnap = (await tx.batchGet([pendName])).get(pendName);
      if (!pendSnap?.exists || pendSnap.data?.status !== 'PENDING_CHECKOUT') {
        stillCreditNow.push(o);
        continue;
      }
      const mat = await maturePendingLoyaltyInTx(tx, env, {
        pendingDoc: {
          ...pendSnap.data,
          checkOut: hasValidCheckOutDate(o) ? String(o.checkOut).slice(0, 10) : pendSnap.data.checkOut,
          indexId: pendSnap.data.indexId || buildPendingLoyaltyIndexDocId(targetEnv, key)
        },
        tiers: loyaltyCfg.tiers,
        actorEmail: actor.email,
        nowMs,
        allowPilotIsolated: isPilotRun
      });
      if (mat.reason) continue;
      const rn = getOrderRoomNights(o);
      const fallbackRate = resolveOpsOrderLoyaltyRate(o, loyaltyCfg, nowMs);
      const maturedNights = Math.max(0, Math.floor(Number(pendSnap.data.roomNights) || rn));
      const maturedRate = Math.max(
        1,
        Math.round(Number(pendSnap.data.loyaltyPointsPerRoomNightSnapshot || pendSnap.data.pointsPerRoomNight || o.loyaltyPointsPerRoomNightSnapshot) || fallbackRate.ratePerNight)
      );
      const maturedPolicyVer = Math.max(
        1,
        Math.floor(Number(pendSnap.data.loyaltyPolicyVersion || o.loyaltyPolicyVersion) || fallbackRate.policyVersion)
      );
      const maturedPoints = Math.max(
        0,
        Math.round(Number(mat.credited?.[0]?.pointsAwarded || pendSnap.data.pendingPoints || (maturedNights * maturedRate)))
      );
      const nextOrder = {
        ...o,
        loyaltySyncState: OPS_LOYALTY_STATES.CREDITED,
        creditedRoomNights: maturedNights,
        loyaltyPolicyVersion: maturedPolicyVer,
        loyaltyPointsPerRoomNightSnapshot: maturedRate,
        loyaltyCreditedPoints: maturedPoints,
        loyaltyLastEntryId: mat.credited?.[0]?.entryId || o.loyaltyLastEntryId || '',
        loyaltyAwaitCheckout: false,
        loyaltyCycle: Math.max(1, Math.floor(Number(o.loyaltyCycle) || 1)),
        canonicalLoyaltyKey: key,
        loyaltyCreditedAt: nowIso
      };
      const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
      updatedOrders.push(synced);
      creditedOrders.push(mat.credited?.[0] || {
        orderCode: o.orderCode,
        roomNights: maturedNights,
        ratePerNight: maturedRate,
        pointsAwarded: maturedPoints,
        idempotent: true,
        maturedFromPending: true
      });
    }

    // 3) Immediate credit (checked out, or no check-out date on legacy orders).
    // Group by bookingDate-anchored rate so mixed 2026 (2đ) / 2027 (5đ) / outside-web (1đ) orders each receive their exact rate.
    if (stillCreditNow.length > 0) {
      const rateByCode = new Map();
      const groupsByRate = new Map();
      for (const o of stillCreditNow) {
        const rateInfo = resolveOpsOrderLoyaltyRate(o, loyaltyCfg, nowMs);
        rateByCode.set(o.orderCode, rateInfo);
        if (!groupsByRate.has(rateInfo.ratePerNight)) groupsByRate.set(rateInfo.ratePerNight, []);
        groupsByRate.get(rateInfo.ratePerNight).push(o);
      }

      const creditedByCode = new Map();
      for (const [ratePerNight, rateOrders] of groupsByRate.entries()) {
        const creditRes = await creditCtvLoyaltyBatchForSingleCtvInTx(tx, env, {
          ctvUid,
          orders: rateOrders.map((o) => {
            const ri = rateByCode.get(o.orderCode) || {};
            return {
              orderCode: o.orderCode,
              sourceCtvRequestId: o.sourceCtvRequestId || '',
              loyaltyCycle: Math.max(1, Math.floor(Number(o.loyaltyCycle) || 1)),
              roomNights: getOrderRoomNights(o),
              usablePointsPerRoomNight: ri.usableRatePerNight ?? ri.ratePerNight ?? ratePerNight,
              tierPointsPerRoomNight: ri.tierRatePerNight ?? ri.ratePerNight ?? ratePerNight,
              sourceChannel: resolveOrderLoyaltyChannel(o),
              ctvShortCode: o.ctvShortCode || ''
            };
          }),
          pointsPerRoomNight: ratePerNight,
          tiers: loyaltyCfg.tiers,
          actorEmail: actor.email,
          dataEnv: targetEnv,
          allowPilotIsolated: isPilotRun
        });
        for (const c of (creditRes.credited || [])) {
          creditedByCode.set(c.orderCode, c);
        }
      }

      for (const o of stillCreditNow) {
        const rn = getOrderRoomNights(o);
        const rateInfo = rateByCode.get(o.orderCode) || resolveOpsOrderLoyaltyRate(o, loyaltyCfg, nowMs);
        const rec = creditedByCode.get(o.orderCode);
        const awardedPoints = Math.max(
          0,
          Math.round(Number(rec?.pointsAwarded ?? o.loyaltyCreditedPoints ?? (rn * rateInfo.ratePerNight)))
        );
        const nextOrder = {
          ...o,
          loyaltySyncState: OPS_LOYALTY_STATES.CREDITED,
          creditedRoomNights: rn,
          loyaltyPolicyVersion: rateInfo.policyVersion,
          loyaltyPointsPerRoomNightSnapshot: rateInfo.ratePerNight,
          loyaltyCreditedPoints: awardedPoints,
          loyaltyCycle: Math.max(1, Math.floor(Number(o.loyaltyCycle) || 1)),
          canonicalLoyaltyKey: o.canonicalLoyaltyKey || buildCanonicalLoyaltyKey(o.sourceCtvRequestId, o.orderCode),
          loyaltyCreditedAt: nowIso,
          loyaltyLastEntryId: rec?.entryId || o.loyaltyLastEntryId || ''
        };
        const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
        updatedOrders.push(synced);
        if (rec) {
          creditedOrders.push({ ...rec, ratePerNight: rateInfo.ratePerNight, policyVersion: rateInfo.policyVersion });
        } else {
          creditedOrders.push({ orderCode: o.orderCode, roomNights: rn, ratePerNight: rateInfo.ratePerNight, pointsAwarded: awardedPoints, idempotent: true });
        }
      }
    }

    for (const o of adjustmentOrders) {
      const rn = getOrderRoomNights(o);
      const creditedRn = Math.max(0, Math.floor(Number(o.creditedRoomNights) || 0));
      const deltaNights = rn - creditedRn;
      if (deltaNights === 0) continue;
      const rateInfo = resolveOpsOrderLoyaltyRate(o, loyaltyCfg, nowMs);
      const nextAdjSeq = Math.max(0, Math.floor(Number(o.loyaltyAdjSeq) || 0)) + 1;
      const adjRes = await adjustCtvLoyaltyDeltaInTx(tx, env, {
        ctvUid,
        orderCode: o.orderCode,
        sourceCtvRequestId: o.sourceCtvRequestId || '',
        adjSeq: nextAdjSeq,
        deltaNights,
        pointsPerRoomNight: rateInfo.ratePerNight,
        tiers: loyaltyCfg.tiers,
        reason: 'Dieu chinh so dem phong sau doi soat',
        actorEmail: actor.email,
        dataEnv: targetEnv,
        allowPilotIsolated: isPilotRun
      });

      const prevCreditedPts = Number(o.loyaltyCreditedPoints) > 0
        ? Math.round(Number(o.loyaltyCreditedPoints))
        : Math.round(creditedRn * rateInfo.ratePerNight);
      const nextCreditedPts = Math.max(0, prevCreditedPts + Math.round(deltaNights * rateInfo.ratePerNight));
      const nextOrder = {
        ...o,
        loyaltySyncState: OPS_LOYALTY_STATES.CREDITED,
        creditedRoomNights: rn,
        loyaltyPolicyVersion: rateInfo.policyVersion,
        loyaltyPointsPerRoomNightSnapshot: rateInfo.ratePerNight,
        loyaltyCreditedPoints: nextCreditedPts,
        loyaltyAdjSeq: nextAdjSeq,
        loyaltyCreditedAt: nowIso,
        loyaltyLastEntryId: adjRes?.entryId || o.loyaltyLastEntryId || ''
      };
      const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
      updatedOrders.push(synced);
      adjustedOrders.push({
        orderCode: o.orderCode,
        deltaNights,
        ratePerNight: rateInfo.ratePerNight,
        policyVersion: rateInfo.policyVersion,
        entryId: adjRes?.entryId || '',
        adjusted: Boolean(adjRes?.adjusted)
      });
    }

    if (updatedOrders.length > 0) {
      appendOpsAuditInTx(tx, {
        actor,
        action: auditAction,
        entityType: 'loyalty',
        entityId: cleanLoyaltyDocId(ctvUid),
        dataEnv: targetEnv,
        detail: {
          ctvUid,
          creditedCount: creditedOrders.length,
          adjustedCount: adjustedOrders.length,
          queuedCount: queuedOrders.length,
          orderCodes: updatedOrders.map((u) => u.orderCode)
        }
      });
    }

    tx.flush();
    return { ctvUid, creditedOrders, adjustedOrders, queuedOrders, updatedOrders };
  }, { fetcher });
}

async function handleListTransactions(env, saToken, actor, config, body, nowMs, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filterDir = body?.direction ? normalizeDirection(body.direction) : '';
  const unallocatedOnly = body?.unallocatedOnly === true;
  const filterBank = sanitizeOpsText(body?.bankAccount || '', 120).toLowerCase();
  const filterAccountGroup = String(body?.fundAccountGroup || body?.accountGroup || '').trim().toUpperCase();
  const filterVoucherPreset = String(body?.voucherFilter || '').trim().toLowerCase();
  const q = sanitizeOpsText(body?.q || '', 120).toLowerCase();

  const activeBucketNames = [];
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
    activeBucketNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_active_${i}`));
  }

  const [txListRes, allocListRes, activeMap] = await Promise.all([
    fsListCollection(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsBatchGetDocs(env, saToken, activeBucketNames, null, fetcher).catch(() => new Map())
  ]);

  const canSeeBooking2026 = canViewBooking2026(actor, targetEnv);
  const includeBooking2026 = body?.includeBooking2026 === true && canSeeBooking2026;
  let booking2026Count = 0;
  let pureBooking2026Count = 0;
  let mixedBooking2026Count = 0;

  const transactions = [];
  for (const row of (txListRes?.docs || [])) {
    const t = { ...(row.data || {}), txId: String(row.data?.txId || row.id || '') };
    const tEnv = t.dataEnv === 'live' ? 'live' : 'pilot';
    if (tEnv !== targetEnv) continue;
    const amount = Math.max(0, Math.round(Number(t.amount) || 0));
    const allocatedAmount = Math.max(0, Math.round(Number(t.allocatedAmount) || 0));
    const b26 = deriveBooking2026TxFields({ ...t, amount });
    if (b26.isBooking2026) {
      booking2026Count += 1;
      if (b26.isPureBooking2026) pureBooking2026Count += 1;
      if (b26.isMixedBooking2026) mixedBooking2026Count += 1;
    }
    if (b26.isPureBooking2026 && !includeBooking2026) continue;
    const remainingAmount = b26.isPureBooking2026
      ? 0
      : Math.max(0, b26.allocatable2027Vnd - allocatedAmount);
    Object.assign(t, b26);
    t.amount = amount;
    t.allocatedAmount = allocatedAmount;
    t.remainingAmount = remainingAmount;
    // Enforce outflow direction whenever debitVnd > 0 && creditVnd <= 0 (protects existing Live docs too)
    if (isOutflowBankTxRecord(t)) {
      t.direction = BANK_TX_DIRECTIONS.OUT;
      const topup = detectSupplierTopupOutflow(t);
      if (topup) {
        t.isSupplierFundTopup = true;
        t.supplierTopupCode = t.supplierTopupCode || topup.supplierCode;
        t.supplierTopupKey = t.supplierTopupKey || topup.supplierKey;
        t.supplierTopupLabel = t.supplierTopupLabel || topup.supplierLabel;
        t.suggestedCategory30Id = t.suggestedCategory30Id || topup.category30Id;
        t.suggestedCategory30Label = t.suggestedCategory30Label || topup.category30Label;
        if (!t.category30Id && !t.category30Label) {
          t.category30Id = topup.category30Id;
          t.category30Label = topup.category30Label;
        }
      }
    } else {
      t.direction = normalizeDirection(t.direction);
    }
    t.fundAccountGroup = resolveCanonicalFundAccountGroup(t.fundAccountGroup || t.accountGroup || '');
    t.qrEligibleAccountGroup = isQrEligibleAccountGroup(t.fundAccountGroup);
    const isQrTx = Boolean(
      t.isVerifiedDynamicQr === true
      || String(t.paymentChannel || '').toLowerCase() === 'qr_tingee'
      || String(t.sourceTag || '').toUpperCase() === 'QR_AUTO_RECEIPT'
      || String(t.sourceTag || '').toUpperCase() === 'TINGEE_QR_AUTO_RECEIPT'
    );
    t.paymentChannel = isQrTx ? 'qr_tingee' : 'bank_transfer_normal';
    t.paymentChannelLabel = isQrTx ? 'QR Tingee' : 'Chuyển khoản thường';
    if (!t.specialScenario) {
      const detectedScenario = classifyBankTxSpecialScenario(t);
      if (detectedScenario) t.specialScenario = detectedScenario;
    }
    if (filterDir && t.direction !== filterDir) continue;
    if (unallocatedOnly && remainingAmount <= 0) continue;
    if (filterAccountGroup && !matchesTxAccountGroupFilter(t, filterAccountGroup)) continue;
    if (filterVoucherPreset === 'qr_auto_receipt' && !isQrTx) continue;
    if (filterVoucherPreset === 'normal_transfer' && isQrTx) continue;
    if (filterVoucherPreset === 'pending_ptc' && !(t.status === 'pending_ptc' || String(t.linkedPtcVoucherNo || '').startsWith('PTC'))) continue;
    if (filterBank && !String(t.bankAccount || '').toLowerCase().includes(filterBank)) continue;
    if (q) {
      const hay = `${t.txId} ${t.canonicalTxCode || ''} ${t.txRef || ''} ${t.bankAccount || ''} ${t.description || ''} ${t.statusColumnLabel || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    transactions.push(t);
  }
  transactions.sort((a, b) => String(b.txDate || b.createdAt || '').localeCompare(String(a.txDate || a.createdAt || '')));

  const allocations = [];
  for (const row of (allocListRes?.docs || [])) {
    const a = { ...(row.data || {}), allocationId: String(row.data?.allocationId || row.id || '') };
    const aEnv = a.dataEnv === 'live' ? 'live' : 'pilot';
    if (aEnv !== targetEnv) continue;
    allocations.push(a);
  }
  allocations.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const graceOrderCodes = [];
  let pendingLoyaltyOrdersCount = 0;
  for (const bName of activeBucketNames) {
    const entries = activeMap.get(bName)?.data?.entries;
    if (!entries || typeof entries !== 'object') continue;
    for (const rawVal of Object.values(entries)) {
      const dec = decodeOrderIndexEntry(rawVal);
      if (!dec) continue;
      if (dec.loyaltySyncState === OPS_LOYALTY_STATES.REVERSAL_PENDING_REVIEW) {
        graceOrderCodes.push(dec.orderCode);
      } else if (
        dec.loyaltySyncState === OPS_LOYALTY_STATES.PENDING_CREDIT
        || dec.loyaltySyncState === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING
      ) {
        pendingLoyaltyOrdersCount += 1;
      }
    }
  }

  const graceOrders = [];
  if (graceOrderCodes.length > 0) {
    const nowSec = Math.floor(nowMs / 1000);
    const toFetch = graceOrderCodes.slice(0, 30).map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
    const graceMap = await fsBatchGetDocs(env, saToken, toFetch, null, fetcher).catch(() => new Map());
    for (const c of graceOrderCodes.slice(0, 30)) {
      const snap = graceMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
      if (!snap?.exists || !snap.data) continue;
      const o = snap.data;
      const graceUntilEpochSec = Number(o.graceUntilEpochSec || 0);
      graceOrders.push({
        orderCode: o.orderCode || c,
        guestRepName: o.guestRepName || '',
        ctvUid: o.ctvUid || '',
        ctvName: o.ctvName || '',
        totalReceivable: Number(o.totalReceivable) || 0,
        actualReceived: Number(o.actualReceived) || 0,
        creditedRoomNights: Number(o.creditedRoomNights) || 0,
        loyaltySyncState: o.loyaltySyncState || '',
        graceUntilEpochSec,
        isOverdue: graceUntilEpochSec > 0 && nowSec >= graceUntilEpochSec,
        loyaltyGraceReason: o.loyaltyGraceReason || ''
      });
    }
  }

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    canMutateVouchers: canActorMutateVouchers(actor),
    ...(canSeeBooking2026 ? {
      booking2026Count,
      pureBooking2026Count,
      mixedBooking2026Count,
      canViewBooking2026: true,
      canEditBooking2026: canWriteBooking2026(actor, targetEnv)
    } : {}),
    transactions,
    allocations,
    graceOrders,
    pendingLoyaltyOrdersCount,
    reconcile2027Spec: RECONCILE_2027_SPEC,
    reconcile2027Capacity: evaluateReconcile2027Capacity(transactions.length)
  }, 200, corsHeaders);
}

async function handleImportTransactions(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  const rawList = Array.isArray(body?.transactions)
    ? body.transactions
    : (body?.transaction && typeof body.transaction === 'object' ? [body.transaction] : []);
  if (!rawList.length) {
    return jsonResponse(
      { ok: false, error: 'TRANSACTIONS_REQUIRED', message: 'Can truyen danh sach giao dich sao ke.' },
      400,
      corsHeaders
    );
  }
  if (rawList.length > MAX_IMPORT_TX_PER_CALL) {
    return jsonResponse(
      { ok: false, error: 'IMPORT_LIMIT_EXCEEDED', maxPerCall: MAX_IMPORT_TX_PER_CALL },
      400,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  const normalized = [];
  const invalidRows = [];
  const batchOcc = new Map();

  rawList.forEach((row, idx) => {
    const amount = Math.round(Math.abs(Number(row?.amount) || 0));
    if (!Number.isFinite(amount) || amount <= 0) {
      invalidRows.push({ index: idx, error: 'INVALID_AMOUNT' });
      return;
    }
    const direction = normalizeDirection(row?.direction);
    const bankAccount = sanitizeOpsText(row?.bankAccount || '', 160);
    const txRef = sanitizeOpsText(row?.txRef || row?.bankTxRef || row?.reference || '', 120);
    const txDate = sanitizeOpsText(row?.txDate || nowIso.slice(0, 10), 32);
    const description = sanitizeOpsText(row?.description || row?.memo || '', 500);
    const sourceType = sanitizeOpsText(row?.sourceType || 'bank_statement', 32).toLowerCase() || 'bank_statement';
    const { accountGroup, fundAccountGroup } = resolveAccountGroupBit(row?.fundAccountGroup || row?.accountGroup || '');
    const orderCode = cleanOpsDocId(row?.orderCode || '', 48).toUpperCase();

    const occKey = `${sourceType}|${txDate.slice(0, 10)}|${direction}|${amount}|${orderCode || 'NONE'}`;
    const occIdx = batchOcc.get(occKey) || 0;
    batchOcc.set(occKey, occIdx + 1);
    const fp = buildCanonicalTxFingerprints({
      bankTxRef: txRef,
      sourceType,
      txDate,
      direction,
      amount,
      orderCode
    }, occIdx);

    let txId = cleanOpsDocId(row?.txId || '', 96);
    if (!txId) {
      if (txRef) {
        txId = cleanOpsDocId(`tx_${targetEnv}_${txRef}`, 96);
      } else {
        const rand = Math.random().toString(36).slice(2, 7);
        txId = cleanOpsDocId(`tx_${targetEnv}_${Date.now()}_${idx}_${rand}`, 96);
      }
    }
    const specialScenario = classifyBankTxSpecialScenario(row);
    const explicitOutsideVoucherNo = cleanOpsDocId(row?.voucherNo || row?.matchedVoucherNo || row?.outsideVoucherNo || '', 64).toUpperCase();
    normalized.push({
      txId,
      dataEnv: targetEnv,
      direction,
      amount,
      allocatedAmount: 0,
      remainingAmount: amount,
      status: 'unallocated',
      accountGroup,
      fundAccountGroup,
      bankAccount,
      txRef,
      txDate,
      description,
      sourceType,
      ...(explicitOutsideVoucherNo ? { _explicitOutsideVoucherNo: explicitOutsideVoucherNo } : {}),
      ...(specialScenario ? {
        specialScenario,
        specialScenarioCode: specialScenario.code,
        accountingBucket: specialScenario.accountingBucket,
        accountingBucketLabel: specialScenario.accountingBucketLabel
      } : {}),
      tier1RefKey: fp.tier1RefKey,
      tier2BatchKey: fp.tier2BatchKey,
      tier3CrossSourceKey: fp.tier3CrossSourceKey,
      importedBy: actor.email,
      createdAt: nowIso,
      updatedAt: nowIso
    });
  });

  if (!normalized.length) {
    return jsonResponse(
      { ok: false, error: 'NO_VALID_TRANSACTIONS', invalidRows },
      400,
      corsHeaders
    );
  }

  // v6.10.7 (T25-M04): Pre-load transferred_waiting_statement outside-order PC vouchers for debit auto-matching
  const hasOutTx = normalized.some((t) => t.direction === BANK_TX_DIRECTIONS.OUT);
  let candidateOutsidePcs = [];
  if (hasOutTx) {
    const vList = await fsListCollection(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] }));
    candidateOutsidePcs = (vList?.docs || [])
      .map((r) => ({ ...(r?.data || {}), voucherNo: String(r?.data?.voucherNo || r?.id || '').trim().toUpperCase() }))
      .filter((v) => (
        (v.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv
        && v.voucherType === VOUCHER_TYPES.PAYMENT
        && !String(v.orderCode || '').trim()
        && String(v.status || '').trim().toLowerCase() !== 'voided'
        && String(v.disbursementStatus || '').trim().toLowerCase() === OUTSIDE_PC_DISBURSEMENT_STATUSES.TRANSFERRED_WAITING_STATEMENT
      ));
  }

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docNames = normalized.map((t) => fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, t.txId));
    const pcDocNames = candidateOutsidePcs.map((p) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, p.voucherNo));
    const existingMap = await tx.batchGet([...docNames, ...pcDocNames]);

    const liveCandidatePcs = [];
    for (const p of candidateOutsidePcs) {
      const snap = existingMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, p.voucherNo));
      if (snap?.exists && snap.data) {
        liveCandidatePcs.push({ ...snap.data, voucherNo: snap.data.voucherNo || p.voucherNo });
      }
    }

    const imported = [];
    const skippedDuplicates = [];
    const matchedOutsidePaymentVouchers = [];
    const claimedPcNos = new Set();
    const seenInBatch = new Set();

    for (const rawItem of normalized) {
      const { _explicitOutsideVoucherNo, ...item } = rawItem;
      if (seenInBatch.has(item.txId)) {
        skippedDuplicates.push(item.txId);
        continue;
      }
      seenInBatch.add(item.txId);
      const existing = existingMap.get(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, item.txId));
      if (existing?.exists) {
        skippedDuplicates.push(item.txId);
        continue;
      }

      let storedTx = item;
      if (item.direction === BANK_TX_DIRECTIONS.OUT && liveCandidatePcs.length > 0) {
        const availablePcs = liveCandidatePcs.filter((p) => !claimedPcNos.has(p.voucherNo));
        const matchedPc = findMatchingOutsidePcForBankDebit(item, availablePcs, _explicitOutsideVoucherNo || '');
        if (matchedPc) {
          claimedPcNos.add(matchedPc.voucherNo);
          const upgradedPc = buildMatchedPaidOutsidePcUpdate(matchedPc, item, actor, nowIso);
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, matchedPc.voucherNo, upgradedPc);
          matchedOutsidePaymentVouchers.push(upgradedPc);
          storedTx = {
            ...item,
            linkedVoucherNo: matchedPc.voucherNo,
            matchedOutsideVoucherNo: matchedPc.voucherNo,
            allocatedAmount: item.amount,
            remainingAmount: 0,
            status: 'allocated'
          };
          appendOpsAuditInTx(tx, {
            actor,
            action: 'match_outside_pc_bank_statement',
            entityType: 'voucher',
            entityId: matchedPc.voucherNo,
            dataEnv: targetEnv,
            detail: {
              voucherNo: matchedPc.voucherNo,
              bankTxId: item.txId,
              amount: matchedPc.amount,
              statementDate: upgradedPc.statementDate,
              disbursementStatus: upgradedPc.disbursementStatus
            }
          });
        }
      }

      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, storedTx.txId, storedTx);
      imported.push(storedTx);
    }

    if (imported.length > 0) {
      appendOpsAuditInTx(tx, {
        actor,
        action: 'bank_tx_import',
        entityType: 'bank_tx',
        entityId: imported[0].txId,
        dataEnv: targetEnv,
        detail: {
          importedCount: imported.length,
          skippedCount: skippedDuplicates.length,
          matchedOutsidePcCount: matchedOutsidePaymentVouchers.length
        }
      });
    }

    return { imported, skippedDuplicates, matchedOutsidePaymentVouchers };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    importedCount: txResult.imported.length,
    skippedCount: txResult.skippedDuplicates.length,
    skippedDuplicates: txResult.skippedDuplicates,
    invalidRows,
    transactions: txResult.imported,
    matchedOutsidePaymentVouchers: txResult.matchedOutsidePaymentVouchers
  }, 200, corsHeaders);
}

/**
 * v6.8.6 (#7, #28): Core reconcile sheet engine (A:J+L & A:U+W multi-order allocation + 7-condition All-or-Nothing + Batch Cap):
 *   - Batch caps: <= 10 transactions, <= 10 unique target orders, <= 20 total allocations per call (400 BATCH_LIMIT_EXCEEDED).
 *   - 3-Tier GDxxxx deduplication (bankTxRef / txKey Tier 1, batch occurrence Tier 2, cross-source Tier 3).
 *   - Direction IN (7-condition All-or-Nothing):
 *       PASS 7/7 -> 1 GD (allocated) + N independent PT (PT1001.. via allocateCounterBatchInTx) + remainingReceivableAfter snapshot + txalloc_* locks.
 *       FAIL any -> 1 GD (unallocated) + 1 PTC (pending, linkedBankTxId: gdCode, 0 RCQ duplicate -> 0 triple-count in VIEC CUA TOI).
 *   - Direction OUT -> preserves single-order actualPaid allocation, statusColumnLabel fund ledgers (+OUT / -IN) & RCQ fallback.
 */
function buildDeterministicAllocateDedupKey(txId, orderCode) {
  const cleanOrder = cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 32);
  const cleanTx = cleanOpsDocId(String(txId || '').trim().toUpperCase(), 40);
  const full = `ALLOC_${cleanTx}_${cleanOrder}`;
  if (full.length <= 48) return cleanOpsDocId(full, 48);
  const maxTxLen = Math.max(6, 48 - 7 - cleanOrder.length);
  return cleanOpsDocId(`ALLOC_${cleanTx.slice(0, maxTxLen)}_${cleanOrder}`, 48);
}

async function dispatchReconcileReceiptNotificationsBatch(
  env,
  saToken,
  payloads = [],
  { dataEnv = 'pilot', fetcher = fetch, nowIso = new Date().toISOString(), waitUntil = null } = {}
) {
  const list = Array.isArray(payloads) ? payloads.filter(Boolean) : [];
  if (list.length === 0) return { ok: true, count: 0, skipped: true };

  const runBatch = async () => {
    const dispatched = [];
    const recipientIdentities = [];
    const seenRec = new Set();

    for (const item of list) {
      const res = await dispatchReceiptNotificationAfterCommit(
        env,
        saToken,
        {
          ...item,
          dataEnv: item.dataEnv || dataEnv,
          receiptSource: item.receiptSource || 'bank_transfer',
          writeBellDoc: item.writeBellDoc !== false,
          skipStampBump: true
        },
        { fetcher, nowIso }
      ).catch((err) => ({
        ok: false,
        error: String(err?.message || 'RECEIPT_NOTIF_ERROR').slice(0, 160),
        owner: {
          ownerUid: item.ownerUid || '',
          ownerEmail: item.ownerEmail || '',
          ownerStaffId: item.ownerStaffId || ''
        }
      }));
      dispatched.push(res);

      const isDuplicateOnly = Boolean(
        res?.bell?.idempotent === true
        && (res?.webPush?.idempotent === true || res?.webPush?.reason === 'ALREADY_DELIVERED' || res?.webPush?.reason === 'PUSH_NOT_CONFIGURED' || res?.webPush?.skipped === true)
      );
      if (isDuplicateOnly) continue;

      const o = res?.owner || {};
      const uid = String(o.ownerUid || item.ownerUid || '').trim();
      const email = String(o.ownerEmail || item.ownerEmail || '').trim().toLowerCase();
      const staffId = normalizeCanonicalStaffId(o.ownerStaffId || item.ownerStaffId || '');
      if (uid || email || staffId) {
        const dedup = `${uid}|${email}|${staffId}`;
        if (!seenRec.has(dedup)) {
          seenRec.add(dedup);
          recipientIdentities.push({ uid, email, staffId });
        }
      }
    }

    let stamp = { skipped: true, reason: 'NO_NEW_RECIPIENTS' };
    if (recipientIdentities.length > 0) {
      stamp = await bumpNotifStamp(
        env,
        saToken,
        {
          dataEnv: list[0]?.dataEnv || dataEnv,
          recipientIdentities,
          eventType: TINGEE_PAYMENT_NOTIFICATION_TYPE
        },
        fetcher
      ).catch((err) => ({ ok: false, error: String(err?.message || 'BUMP_STAMP_ERROR').slice(0, 160) }));
    }

    return {
      ok: true,
      count: dispatched.length,
      dispatched,
      stamp
    };
  };

  const task = runBatch().catch((err) => ({
    ok: false,
    count: 0,
    error: String(err?.message || 'RECEIPT_BATCH_ERROR').slice(0, 200)
  }));
  if (typeof waitUntil === 'function') {
    try { waitUntil(task); } catch (_) {}
    return { ok: true, queued: true, count: list.length };
  }
  return await task;
}

async function executeImportReconcileSheetCore(env, saToken, actor, config, body, nowIso, fetcher, waitUntil = null) {
  const rawRows = Array.isArray(body?.rows)
    ? body.rows
    : (Array.isArray(body?.transactions) ? body.transactions : []);
  if (!rawRows.length) {
    return {
      status: 400,
      payload: { ok: false, error: 'ROWS_REQUIRED', message: 'Can truyen danh sach dong tu File Doi soat hoac File Ve may bay.' }
    };
  }
  if (rawRows.length > MAX_RECONCILE_ROWS_PER_CALL) {
    return {
      status: 400,
      payload: {
        ok: false,
        error: 'BATCH_LIMIT_EXCEEDED',
        maxTransactionsPerCall: MAX_RECONCILE_ROWS_PER_CALL,
        maxOrdersPerCall: MAX_RECONCILE_UNIQUE_ORDERS_PER_CALL,
        maxAllocationsPerCall: MAX_RECONCILE_ALLOCATIONS_PER_CALL,
        receivedTransactions: rawRows.length,
        message: `Toi da ${MAX_RECONCILE_ROWS_PER_CALL} giao dich moi luot doi soat de dam bao gioi han Cloudflare Edge.`
      }
    };
  }

  // Normalize 4-tab File Đối soát 2027 rows & enforce strict confirmed-only column invariant (L/W ONLY; reject M/Q/X!)
  const normalizedInputRows = [];
  for (let idx = 0; idx < rawRows.length; idx++) {
    const raw = rawRows[idx] && typeof rawRows[idx] === 'object' ? rawRows[idx] : {};
    const explicitCol = String(raw.sourceColumn || raw.triggerColumn || raw.column || '').trim().toUpperCase();
    if (explicitCol && SUGGESTION_READONLY_COLUMNS.has(explicitCol)) {
      return {
        status: 400,
        payload: {
          ok: false,
          error: 'SUGGESTION_COLUMN_READONLY',
          rowIndex: idx,
          sourceColumn: explicitCol,
          message: `Cot goi y ${explicitCol} chi de tham khao, tuyet doi khong nap thanh thuc thu don hang hoac crmCashEvents.`
        }
      };
    }

    const tabHint = raw.sheetTab || raw.tabName || (raw.gid !== undefined && raw.gid !== null ? String(raw.gid) : '');
    const has4TabSheetShape = Boolean(
      tabHint && (
        raw.cells
        || raw.colC !== undefined || raw.colD !== undefined || raw.colE !== undefined || raw.colF !== undefined
        || raw.colI !== undefined || raw.colJ !== undefined || raw.colK !== undefined
        || raw.colL !== undefined || raw.colM !== undefined || raw.colW !== undefined || raw.colX !== undefined
      )
    );

    if (has4TabSheetShape) {
      const parsedTab = parseReconcile2027SheetTabRow(tabHint, raw);
      if (!parsedTab.ok) {
        return {
          status: 400,
          payload: { ok: false, error: parsedTab.error || 'INVALID_SHEET_TAB', rowIndex: idx, message: parsedTab.message }
        };
      }
      if (explicitCol && explicitCol !== parsedTab.sourceColumn) {
        return {
          status: 400,
          payload: {
            ok: false,
            error: 'INVALID_CONFIRM_COLUMN',
            rowIndex: idx,
            sourceColumn: explicitCol,
            expectedConfirmCol: parsedTab.sourceColumn,
            sheetTab: parsedTab.sheetTab,
            message: `Tab "${parsedTab.sheetTab}" chi nhan cot xac nhan ${parsedTab.sourceColumn}, khong nhan cot ${explicitCol}.`
          }
        };
      }
      // Strictly ONLY confirmed L/W enters allocationCell; suggestion M/X is NEVER promoted!
      normalizedInputRows.push({
        ...raw,
        direction: parsedTab.direction,
        amount: parsedTab.amountVnd,
        txDate: parsedTab.txDate || raw.txDate || raw.date || '',
        txRef: parsedTab.txRef || raw.txRef || raw.bankTxRef || '',
        bankTxRef: parsedTab.txRef || raw.bankTxRef || raw.txRef || '',
        description: parsedTab.description || raw.description || '',
        bankPayerName: parsedTab.bankPayerName || raw.bankPayerName || raw.payerName || raw.remitterName || raw.partnerName || '',
        payerName: parsedTab.bankPayerName || raw.payerName || raw.bankPayerName || raw.remitterName || raw.partnerName || '',
        fundAccountGroup: raw.fundAccountGroup || parsedTab.sourceId,
        accountGroup: raw.accountGroup || parsedTab.sourceId,
        allocationCell: parsedTab.confirmedCodeCell,
        confirmedAllocationCell: parsedTab.confirmedCodeCell,
        orderCode: parsedTab.confirmedCodeCell,
        colL: parsedTab.sourceColumn === 'L' ? parsedTab.confirmedCodeCell : '',
        colW: parsedTab.sourceColumn === 'W' ? parsedTab.confirmedCodeCell : '',
        suggestedCodeReadOnly: parsedTab.suggestedCodeCellReadOnly,
        reconcileSheetTab: parsedTab.sheetTab,
        reconcileSheetGid: parsedTab.gid,
        reconcileRowId: parsedTab.rowId
      });
    } else {
      normalizedInputRows.push(raw);
    }
  }

  // Pre-parse allocation plans & enforce <= 10 unique target orders and <= 20 total allocations
  const preParsedPlans = [];
  const batchUniqueOrderCodes = new Set();
  let totalCandidateAllocations = 0;

  for (let idx = 0; idx < normalizedInputRows.length; idx++) {
    const raw = normalizedInputRows[idx];
    const amount = Math.round(Math.abs(Number(raw?.amount) || 0));
    const direction = normalizeDirection(raw?.direction);
    const isUnreconciledRow = raw?.isUnreconciled === true
      || raw?.reconciled === false
      || String(raw?.reconcileStatus || '').trim().toLowerCase() === 'unreconciled';
    if (direction === BANK_TX_DIRECTIONS.IN) {
      const plan = isUnreconciledRow
        ? { ok: false, allocations: [], totalAllocated: 0, candidateCodes: [], rawLines: [], errorCode: 'UNRECONCILED_TRANSACTION' }
        : (amount > 0
          ? parseReconcileRowAllocationPlan(raw, amount)
          : { ok: false, allocations: [], totalAllocated: 0, candidateCodes: [], rawLines: [], errorCode: 'INVALID_AMOUNT' });
      preParsedPlans.push(plan);
      const countLines = plan.allocations.length > 0 ? plan.allocations.length : plan.candidateCodes.length;
      totalCandidateAllocations += countLines;
      for (const a of plan.allocations) batchUniqueOrderCodes.add(a.orderCode);
      for (const c of plan.candidateCodes) batchUniqueOrderCodes.add(c);
    } else {
      const cand = isUnreconciledRow ? [] : parseCandidateOrderCodes(raw?.orderCode);
      preParsedPlans.push({
        ok: !isUnreconciledRow && cand.length === 1,
        allocations: (!isUnreconciledRow && cand.length === 1) ? [{ orderCode: cand[0], amount, rawLine: cand[0] }] : [],
        totalAllocated: (!isUnreconciledRow && cand.length === 1) ? amount : 0,
        candidateCodes: cand,
        rawLines: cand,
        errorCode: isUnreconciledRow
          ? 'UNRECONCILED_TRANSACTION'
          : (cand.length > 1 ? 'AMBIGUOUS_ORDER_CODE' : (cand.length === 0 ? 'MISSING_ORDER_CODE' : ''))
      });
      totalCandidateAllocations += cand.length;
      for (const c of cand) batchUniqueOrderCodes.add(c);
    }
  }

  if (
    batchUniqueOrderCodes.size > MAX_RECONCILE_UNIQUE_ORDERS_PER_CALL
    || totalCandidateAllocations > MAX_RECONCILE_ALLOCATIONS_PER_CALL
  ) {
    return {
      status: 400,
      payload: {
        ok: false,
        error: 'BATCH_LIMIT_EXCEEDED',
        maxTransactionsPerCall: MAX_RECONCILE_ROWS_PER_CALL,
        maxOrdersPerCall: MAX_RECONCILE_UNIQUE_ORDERS_PER_CALL,
        maxAllocationsPerCall: MAX_RECONCILE_ALLOCATIONS_PER_CALL,
        receivedTransactions: rawRows.length,
        receivedOrders: batchUniqueOrderCodes.size,
        receivedAllocations: totalCandidateAllocations,
        message: `Vuot gioi han luot doi soat (toi da ${MAX_RECONCILE_ROWS_PER_CALL} giao dich, ${MAX_RECONCILE_UNIQUE_ORDERS_PER_CALL} don duy nhat, ${MAX_RECONCILE_ALLOCATIONS_PER_CALL} dong phan bo).`
      }
    };
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const defaultSourceType = sanitizeOpsText(body?.sourceType || 'reconcile_sheet', 32).toLowerCase() || 'reconcile_sheet';

  // Read existing bank transactions & active payment allocations for 3-tier dedup + multi-order re-import safety
  const [existingTxList, existingAllocList] = await Promise.all([
    fsListCollection(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] }))
  ]);
  const existingAllocationsByTxId = new Map();
  for (const aRow of (existingAllocList?.docs || [])) {
    const a = aRow?.data || {};
    if ((a.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (a.status === ALLOCATION_STATUSES.REVERSED || a.isDeleted === true) continue;
    const tid = String(a.txId || '').trim();
    if (!tid) continue;
    if (!existingAllocationsByTxId.has(tid)) existingAllocationsByTxId.set(tid, []);
    existingAllocationsByTxId.get(tid).push(a);
  }
  const existingByTier1 = new Map();
  const existingByTier2 = new Map();
  const existingByTier3 = new Map();

  for (const docRow of (existingTxList?.docs || [])) {
    const t = docRow?.data || {};
    if ((t.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const id = String(t.txId || docRow.id || '');
    const t1 = String(t.tier1RefKey || (t.txRef ? `ref:${String(t.txRef).trim().toUpperCase().replace(/\s+/g, '')}` : ''));
    const t2 = String(t.tier2BatchKey || '');
    const t3 = String(t.tier3CrossSourceKey || buildCanonicalTxFingerprints({
      sourceType: t.sourceType || 'bank_statement',
      txDate: t.txDate || '',
      direction: t.direction || 'IN',
      amount: t.amount || 0,
      orderCode: t.orderCode || ''
    }, 0).tier3CrossSourceKey);
    const entry = { txId: id, sourceType: String(t.sourceType || 'bank_statement').toLowerCase(), data: t };
    if (t1) existingByTier1.set(t1, entry);
    if (t2) existingByTier2.set(t2, entry);
    if (t3) {
      if (!existingByTier3.has(t3)) existingByTier3.set(t3, []);
      existingByTier3.get(t3).push(entry);
    }
  }

  const invalidRows = [];
  const skippedDuplicates = [];
  const crossSourceReviewRows = [];
  const acceptedRows = [];
  const seenTier1InBatch = new Set();
  const seenTier2InBatch = new Set();
  const occCounterMap = new Map();
  let blockedOverAllocationError = null;

  normalizedInputRows.forEach((raw, idx) => {
    if (blockedOverAllocationError) return;
    const amount = Math.round(Math.abs(Number(raw?.amount) || 0));
    if (!Number.isFinite(amount) || amount <= 0) {
      invalidRows.push({ index: idx, error: 'INVALID_AMOUNT' });
      return;
    }
    const sourceType = sanitizeOpsText(raw?.sourceType || defaultSourceType, 32).toLowerCase() || defaultSourceType;
    const direction = normalizeDirection(raw?.direction);
    const txDate = sanitizeOpsText(raw?.txDate || raw?.date || nowIso.slice(0, 10), 32);
    const bankTxRef = sanitizeOpsText(raw?.txKey || raw?.bankTxRef || raw?.txRef || raw?.reference || '', 120);
    const bankAccount = sanitizeOpsText(raw?.bankAccount || '', 160);
    const description = sanitizeOpsText(raw?.description || raw?.memo || '', 500);
    const bankPayerName = sanitizeOpsText(
      raw?.bankPayerName
        || raw?.payerName
        || raw?.remitterName
        || raw?.partnerName
        || raw?.counterpartyName
        || raw?.colH
        || raw?.colO
        || '',
      160
    );
    const statusColumnLabel = sanitizeOpsText(raw?.statusColumnLabel || raw?.tinhTrang || raw?.fundLabel || '', 120);
    const supplierCode = cleanOpsDocId(raw?.supplierCode || '', 24).toUpperCase();
    const rawSourceInput = String(raw?.fundAccountGroup || raw?.accountGroup || '').trim();
    const { accountGroup, fundAccountGroup, bit: accountGroupBit } = resolveAccountGroupBit(rawSourceInput);
    const allocPlan = preParsedPlans[idx];
    const rawOrderCodeStr = Array.isArray(raw?.orderCode)
      ? raw.orderCode.join(', ')
      : String(raw?.allocationCell ?? raw?.confirmedAllocationCell ?? raw?.colL ?? raw?.colW ?? raw?.orderCode ?? '').trim();
    const candidateCodes = allocPlan.candidateCodes;
    const ambiguousOrderCode = direction === BANK_TX_DIRECTIONS.OUT && candidateCodes.length > 1;
    const cleanOrderCode = candidateCodes.length === 1 ? candidateCodes[0] : '';
    const fpOrderKey = cleanOrderCode || allocPlan.allocations.map((a) => a.orderCode).sort().join('+') || 'NONE';

    const occKey = `${sourceType}|${txDate.slice(0, 10)}|${direction}|${amount}|${fpOrderKey}`;
    const occurrenceIndex = occCounterMap.get(occKey) || 0;
    occCounterMap.set(occKey, occurrenceIndex + 1);

    const fp = buildCanonicalTxFingerprints({
      bankTxRef,
      sourceType,
      txDate,
      direction,
      amount,
      orderCode: fpOrderKey === 'NONE' ? '' : fpOrderKey
    }, occurrenceIndex);

    const candidatePcNo = direction === BANK_TX_DIRECTIONS.OUT ? extractPcCodeFromDebitRow(raw) : '';
    const rowTabSpec = resolveReconcile2027TabCols(
      raw?.reconcileSheetGid || raw?.sourceTabGid || raw?.gid || raw?.reconcileSheetTab || raw?.sheetTab || raw?.tabName || fundAccountGroup || accountGroup
    );
    const txFingerprint = fp.tier1RefKey || fp.tier2BatchKey;
    const txDebitUseKey = direction === BANK_TX_DIRECTIONS.OUT
      ? buildTxDebitUseLockKey(targetEnv, txFingerprint)
      : '';

    // v6.10.7 (T25-M04) + Thẻ 32 M07: Multi-order re-import safety & reversal re-match support
    const existingMatchedEntry = (fp.tier1RefKey && existingByTier1.has(fp.tier1RefKey))
      ? { entry: existingByTier1.get(fp.tier1RefKey), reason: 'TIER1_BANK_REF_DUPLICATE', key: fp.tier1RefKey }
      : (existingByTier2.has(fp.tier2BatchKey)
        ? { entry: existingByTier2.get(fp.tier2BatchKey), reason: 'TIER2_BATCH_DUPLICATE', key: fp.tier2BatchKey }
        : null);

    let reusedExistingTxId = '';
    if (existingMatchedEntry) {
      const existingTxData = existingMatchedEntry.entry.data || {};
      const existingAllocs = existingAllocationsByTxId.get(existingMatchedEntry.entry.txId) || [];
      const wasReversedAndReleased = Boolean(
        direction === BANK_TX_DIRECTIONS.OUT
        && existingAllocs.length === 0
        && String(existingTxData.status || '').toLowerCase() === 'unallocated'
        && Number(existingTxData.allocatedAmount || 0) === 0
        && Boolean(existingTxData.lastReversedAt)
      );
      if (wasReversedAndReleased) {
        reusedExistingTxId = existingMatchedEntry.entry.txId;
      } else {
        const existingLinkedPc = String(existingTxData.linkedVoucherNo || '').trim().toUpperCase();
        if (direction === BANK_TX_DIRECTIONS.OUT && candidatePcNo && existingLinkedPc && candidatePcNo !== existingLinkedPc) {
          skippedDuplicates.push({
            index: idx,
            reason: 'TX_DEBIT_ALREADY_USED',
            lockedByVoucherNo: existingLinkedPc,
            requestedVoucherNo: candidatePcNo,
            existingTxId: existingMatchedEntry.entry.txId,
            key: existingMatchedEntry.key
          });
          return;
        }
        const explicitIncoming = Array.isArray(raw?.allocations) && raw.allocations.length
          ? raw.allocations.map((a) => ({
              orderCode: cleanOpsDocId(a?.orderCode || '', 48).toUpperCase(),
              amount: Math.max(0, Math.round(Number(a?.amount) || 0))
            })).filter((a) => a.orderCode && a.amount > 0)
          : allocPlan.allocations;
        if (existingAllocs.length > 0 && explicitIncoming.length > 0) {
          const safety = evaluateMultiOrderReimportSafety(existingTxData, existingAllocs, explicitIncoming);
          if (!safety.ok) {
            blockedOverAllocationError = {
              status: safety.status || 409,
              payload: {
                ok: false,
                error: safety.errorCode || 'REIMPORT_OVER_ALLOCATION_BLOCKED',
                txId: existingMatchedEntry.entry.txId,
                rowIndex: idx,
                reimportSafety: safety,
                message: safety.message
              }
            };
            return;
          }
          skippedDuplicates.push({
            index: idx,
            reason: safety.action || existingMatchedEntry.reason,
            existingTxId: existingMatchedEntry.entry.txId,
            key: existingMatchedEntry.key,
            reimportSafety: safety
          });
          return;
        }
        skippedDuplicates.push({ index: idx, reason: existingMatchedEntry.reason, key: existingMatchedEntry.key });
        return;
      }
    }

    // In-batch Tier 1 / Tier 2 duplicates
    if (fp.tier1RefKey && seenTier1InBatch.has(fp.tier1RefKey)) {
      skippedDuplicates.push({ index: idx, reason: 'TIER1_BANK_REF_DUPLICATE', key: fp.tier1RefKey });
      return;
    }
    if (seenTier2InBatch.has(fp.tier2BatchKey)) {
      skippedDuplicates.push({ index: idx, reason: 'TIER2_BATCH_DUPLICATE', key: fp.tier2BatchKey });
      return;
    }
    // Tier 3: Cross-source collision without bankTxRef -> queue for accountant review (never auto-double-count!)
    if (!fp.tier1RefKey) {
      const xMatches = existingByTier3.get(fp.tier3CrossSourceKey) || [];
      const crossHit = xMatches.find((m) => m.sourceType !== sourceType);
      if (crossHit) {
        crossSourceReviewRows.push({
          index: idx,
          reason: 'CROSS_SOURCE_COLLISION',
          existingTxId: crossHit.txId,
          existingSourceType: crossHit.sourceType,
          sourceType,
          direction,
          amount,
          txDate,
          orderCode: cleanOrderCode,
          rawOrderCode: rawOrderCodeStr,
          statusColumnLabel,
          bankAccount,
          description,
          fingerprints: fp
        });
        return;
      }
    }

    if (fp.tier1RefKey) seenTier1InBatch.add(fp.tier1RefKey);
    seenTier2InBatch.add(fp.tier2BatchKey);

    acceptedRows.push({
      index: idx,
      sourceType,
      direction,
      amount,
      txDate,
      bankTxRef,
      txKey: txFingerprint,
      txFingerprint,
      txDebitUseKey,
      candidatePcNo,
      reusedExistingTxId,
      sourceTabGid: Number(raw?.reconcileSheetGid || raw?.sourceTabGid || rowTabSpec?.gid || 0),
      sheetTab: String(raw?.reconcileSheetTab || raw?.sheetTab || rowTabSpec?.sheetTab || ''),
      bankAccount,
      description,
      bankPayerName,
      payerName: bankPayerName,
      statusColumnLabel,
      supplierCode,
      accountGroup,
      fundAccountGroup,
      rawSourceInput,
      accountGroupBit,
      rawOrderCodeStr,
      candidateCodes,
      ambiguousOrderCode,
      cleanOrderCode,
      allocPlan,
      occurrenceIndex,
      fingerprints: fp
    });
  });

  if (blockedOverAllocationError) {
    return blockedOverAllocationError;
  }

  if (!acceptedRows.length && !crossSourceReviewRows.length) {
    return {
      status: 200,
      payload: {
        ok: true,
        dataEnv: targetEnv,
        sourceType: defaultSourceType,
        importedCount: 0,
        autoAllocatedCount: 0,
        createdPtCount: 0,
        createdPcCount: 0,
        matchedPcCount: 0,
        createdPtcCount: 0,
        fundLedgerCount: 0,
        reviewQueueCount: 0,
        skippedCount: skippedDuplicates.length,
        transactions: [],
        allocations: [],
        createdVouchers: [],
        createdPaymentVouchers: [],
        matchedPaymentVouchers: [],
        updatedDisbursementProposals: [],
        updatedPayrollObligations: [],
        pendingReceipts: [],
        fundLedgerEntries: [],
        reviewQueueItems: [],
        orders: [],
        skippedDuplicates,
        invalidRows,
        sheetWriteback: { ok: true, skipped: true, batchGetCalls: 0, batchUpdateCalls: 0 }
      }
    };
  }

  const cfgPrefixPt = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT');
  const cfgPrefixPc = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPc, 'PC');
  const strictDebitSource = body?.strictDebitSource === true;
  const requirePositivePayable = body?.requirePositivePayable === true;
  const confirmIndependentInstallment = body?.confirmIndependentInstallment === true;
  const independentInstallmentReason = sanitizeOpsText(
    body?.independentInstallmentReason || body?.reason || '',
    400
  );

  // Lazy Pre-flight Hydration (Pilot Bug B): fetch any legacy pending PTCs for involved IN orders before TX
  const preflightOrderCodes = [];
  const preflightCodeSet = new Set();
  for (const r of acceptedRows) {
    if (r.direction !== BANK_TX_DIRECTIONS.IN) continue;
    for (const a of r.allocPlan.allocations) {
      if (a.orderCode && !preflightCodeSet.has(a.orderCode)) {
        preflightCodeSet.add(a.orderCode);
        preflightOrderCodes.push(a.orderCode);
      }
    }
  }
  const preflightPtcsByOrder = new Map();
  if (preflightOrderCodes.length > 0) {
    const qRes = await fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.VOUCHERS_CASH,
      { fieldPath: 'orderCode', op: 'IN', values: preflightOrderCodes, limit: 200, fallbackToBounded: true, maxFallbackDocs: 600 },
      fetcher
    ).catch(() => ({ docs: [] }));
    for (const row of (qRes?.docs || [])) {
      const v = { ...(row?.data || {}), voucherNo: String(row?.data?.voucherNo || row?.id || '').trim().toUpperCase() };
      const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
      if (vEnv !== targetEnv) continue;
      const vt = String(v.voucherType || '').trim().toUpperCase();
      if (vt !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT && !v.voucherNo.startsWith('PTC')) continue;
      if (String(v.status || 'pending').trim().toLowerCase() !== 'pending') continue;
      const oc = String(v.orderCode || '').trim().toUpperCase();
      if (!oc) continue;
      if (!preflightPtcsByOrder.has(oc)) preflightPtcsByOrder.set(oc, []);
      preflightPtcsByOrder.get(oc).push({ ...v, voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT });
    }
  }

  const txResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);

    // Pre-fetch ALL unique referenced orders + candidate PC vouchers + txalloc_*/txdebit_use_* locks + counter docs in ONE single batchGet!
    const uniqueOrderCodeSet = new Set();
    const txAllocDocNames = new Set();
    const candidatePcNoSet = new Set();
    for (const r of acceptedRows) {
      for (const a of r.allocPlan.allocations) {
        uniqueOrderCodeSet.add(a.orderCode);
        if (r.direction === BANK_TX_DIRECTIONS.IN) {
          const k = buildTxAllocIdemKey(targetEnv, r.txKey, a.orderCode);
          if (k) txAllocDocNames.add(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, k));
        }
      }
      if (Array.isArray(r.candidateCodes)) {
        for (const c of r.candidateCodes) {
          if (c) uniqueOrderCodeSet.add(c);
        }
      }
      if (r.cleanOrderCode) {
        uniqueOrderCodeSet.add(r.cleanOrderCode);
        if (r.direction === BANK_TX_DIRECTIONS.OUT) {
          const outKey = buildDebitTxAllocOutIdemKey(targetEnv, r.txKey, r.cleanOrderCode);
          if (outKey) txAllocDocNames.add(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, outKey));
        }
      }
      if (r.direction === BANK_TX_DIRECTIONS.OUT) {
        if (r.candidatePcNo) candidatePcNoSet.add(r.candidatePcNo);
        if (r.txDebitUseKey) txAllocDocNames.add(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, r.txDebitUseKey));
      }
    }
    const uniqueOrderCodes = Array.from(uniqueOrderCodeSet);
    const orderDocNames = uniqueOrderCodes.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
    const candidatePcDocNames = Array.from(candidatePcNoSet).map((pc) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, pc));
    const counterDocNames = [
      fsDocName(env, OPS_COLLECTIONS.COUNTERS, `${targetEnv}_GD`),
      fsDocName(env, OPS_COLLECTIONS.COUNTERS, `${targetEnv}_${cfgPrefixPt}`),
      fsDocName(env, OPS_COLLECTIONS.COUNTERS, `${targetEnv}_${cfgPrefixPc}`),
      fsDocName(env, OPS_COLLECTIONS.COUNTERS, `${targetEnv}_PTC`)
    ];
    const initialReads = [...orderDocNames, ...candidatePcDocNames, ...Array.from(txAllocDocNames), ...counterDocNames];
    const initialSnapMap = initialReads.length ? await tx.batchGet(initialReads) : new Map();

    // Hydrate candidate PC docs + discover any linked DNC proposals & PC orderCodes not yet loaded
    const evalPcState = new Map();
    const writePcState = new Map();
    const linkedDncNoSet = new Set();
    const linkedPayrollObIdSet = new Set();
    const extraPcOrderCodeSet = new Set();
    for (const pcNo of candidatePcNoSet) {
      const snap = initialSnapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, pcNo));
      if (snap?.exists && snap.data) {
        const clonedPc = { ...snap.data, voucherNo: snap.data.voucherNo || pcNo };
        evalPcState.set(pcNo, { ...clonedPc });
        writePcState.set(pcNo, { ...clonedPc });
        const dncNo = cleanOpsDocId(String(clonedPc.disbursementProposalNo || clonedPc.proposalNo || clonedPc.dncNo || '').trim().toUpperCase(), 48);
        if (dncNo) linkedDncNoSet.add(dncNo);
        const pcObId = cleanOpsDocId(String(clonedPc.payrollObligationId || clonedPc.obligationId || '').trim(), 120);
        if (pcObId) linkedPayrollObIdSet.add(pcObId);
        const pcOrd = cleanOpsDocId(String(clonedPc.orderCode || '').trim().toUpperCase(), 48);
        if (pcOrd && !uniqueOrderCodeSet.has(pcOrd)) extraPcOrderCodeSet.add(pcOrd);
      }
    }

    const existingOrders = [];
    const evalOrderState = new Map();
    const writeOrderState = new Map();
    const allCandidatePtcNos = new Set();
    const preHydrationByOrder = new Map();
    for (const c of uniqueOrderCodes) {
      const snap = initialSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
      if (snap?.exists && snap.data) {
        const cloned = { ...snap.data, orderCode: snap.data.orderCode || c };
        existingOrders.push(cloned);
        evalOrderState.set(c, { ...cloned });
        writeOrderState.set(c, { ...cloned });
        const preH = buildOrderActivePtcHydration(cloned, preflightPtcsByOrder.get(c) || []);
        preHydrationByOrder.set(c, preH);
        for (const no of preH.activePendingPtcNos) allCandidatePtcNos.add(no);
      }
    }
    const extraPcOrderDocNames = Array.from(extraPcOrderCodeSet).map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
    const extraPcOrderIdxDocNames = Array.from(extraPcOrderCodeSet).flatMap((c) => [
      fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_manifest`),
      fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_active_${hashOrderCode(c)}`)
    ]);
    const linkedDncDocNames = Array.from(linkedDncNoSet).map((d) => fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, d));
    const linkedPayrollObDocNames = Array.from(linkedPayrollObIdSet).map((id) => fsDocName(env, OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, id));
    const idxNames = collectOrderIndexDocNames(env, existingOrders);
    const ptcDocNames = Array.from(allCandidatePtcNos).map((no) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, no));
    const secondaryBatch = Array.from(new Set([...idxNames, ...ptcDocNames, ...extraPcOrderDocNames, ...extraPcOrderIdxDocNames, ...linkedDncDocNames, ...linkedPayrollObDocNames]));
    const secondarySnapMap = secondaryBatch.length ? await tx.batchGet(secondaryBatch) : new Map();

    // Hydrate extra PC-linked orders & DNC docs (only fetch monthShard if already pinned on order)
    const extraMonthShards = [];
    for (const c of extraPcOrderCodeSet) {
      const snap = secondarySnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
      if (snap?.exists && snap.data) {
        const cloned = { ...snap.data, orderCode: snap.data.orderCode || c };
        evalOrderState.set(c, { ...cloned });
        writeOrderState.set(c, { ...cloned });
        if (cloned.indexMonthShard) {
          extraMonthShards.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, cloned.indexMonthShard));
        }
      }
    }
    if (extraMonthShards.length > 0) {
      await tx.batchGet(Array.from(new Set(extraMonthShards)));
    }
    const writeDncState = new Map();
    const fallbackPayrollObIds = new Set();
    for (const dncNo of linkedDncNoSet) {
      const snap = secondarySnapMap.get(fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, dncNo));
      if (snap?.exists && snap.data) {
        writeDncState.set(dncNo, { ...snap.data, proposalNo: snap.data.proposalNo || dncNo });
        const dncObId = cleanOpsDocId(String(snap.data.payrollObligationId || snap.data.obligationId || '').trim(), 120);
        if (dncObId && !linkedPayrollObIdSet.has(dncObId)) {
          fallbackPayrollObIds.add(dncObId);
          linkedPayrollObIdSet.add(dncObId);
        }
      }
    }
    const writePayrollObligationState = new Map();
    for (const obId of linkedPayrollObIdSet) {
      if (fallbackPayrollObIds.has(obId)) continue;
      const snap = secondarySnapMap.get(fsDocName(env, OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, obId));
      if (snap?.exists && snap.data) {
        writePayrollObligationState.set(obId, { ...snap.data, docId: snap.data.docId || obId });
      }
    }
    if (fallbackPayrollObIds.size > 0) {
      const fbSnapMap = await tx.batchGet(
        Array.from(fallbackPayrollObIds).map((id) => fsDocName(env, OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, id))
      );
      for (const obId of fallbackPayrollObIds) {
        const snap = fbSnapMap.get(fsDocName(env, OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, obId));
        if (snap?.exists && snap.data) {
          writePayrollObligationState.set(obId, { ...snap.data, docId: snap.data.docId || obId });
        }
      }
    }

    const activePendingPtcsByOrder = new Map();
    for (const [c, preH] of preHydrationByOrder.entries()) {
      const freshDocs = [];
      for (const no of preH.activePendingPtcNos) {
        const snap = secondarySnapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, no));
        if (snap?.exists && snap.data) {
          const rawSt = String(snap.data.status || 'pending').trim().toLowerCase();
          const normSt = rawSt === 'approved' ? 'converted' : rawSt;
          freshDocs.push({ ...snap.data, voucherNo: snap.data.voucherNo || no, status: normSt });
        } else {
          freshDocs.push({ voucherNo: no, voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT, status: 'deleted' });
        }
      }
      const postH = buildOrderActivePtcHydration(evalOrderState.get(c), freshDocs);
      activePendingPtcsByOrder.set(c, postH);
      const wOrd = writeOrderState.get(c);
      if (wOrd) wOrd.activePendingPtcNos = postH.activePendingPtcNos;
    }

    // Pass 1: Evaluate all rows All-or-Nothing (7 conditions for IN; Match-First PCxxxx -> Auto-PC fallback for OUT)
    const claimedTxAllocInBatch = new Set();
    const claimedOutTxAllocInBatch = new Set();
    const claimedDebitUseInBatch = new Map();
    const rowPlans = [];
    let totalPtNeeded = 0;
    let totalPcNeeded = 0;
    let totalPtcNeeded = 0;
    let totalNewGdNeeded = 0;

    for (const r of acceptedRows) {
      if (r.direction === BANK_TX_DIRECTIONS.IN) {
        let failReason = '';
        if (!r.allocPlan.ok) {
          if (!r.allocPlan.rawLines.length && r.statusColumnLabel) {
            rowPlans.push({ kind: 'FUND_ONLY_IN', r });
            continue;
          }
          failReason = r.allocPlan.errorCode || 'MISSING_ORDER_CODE';
        } else {
          // Conditions 4, 6, 7 across ALL lines of this transaction before applying ANY line
          for (const line of r.allocPlan.allocations) {
            const ord = evalOrderState.get(line.orderCode);
            if (!ord || ord.isDeleted === true || ord.status === 'deleted') {
              failReason = 'ORDER_NOT_FOUND';
              break;
            }
            if (ord.status === OPS_ITEM_STATUSES.CANCELLED) {
              failReason = 'ORDER_NOT_ELIGIBLE';
              break;
            }
            if ((ord.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
              failReason = 'DATA_ENV_MISMATCH';
              break;
            }
            if (ord.isLocked === true) {
              failReason = 'ORDER_LOCKED';
              break;
            }
            const txAllocKey = buildTxAllocIdemKey(targetEnv, r.txKey, line.orderCode);
            if (txAllocKey) {
              const existingLock = initialSnapMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, txAllocKey));
              if (existingLock?.exists || claimedTxAllocInBatch.has(txAllocKey)) {
                failReason = 'DUPLICATE_TX_ORDER_ALLOCATION';
                break;
              }
            }
            // Condition 7: allocAmount <= remainingReceivable (cumulative within batch!)
            const tr = Math.max(0, Math.round(Number(ord.totalReceivable) || 0));
            const ar = Math.max(0, Math.round(Number(ord.actualReceived) || 0));
            const refPaid = Math.max(0, Math.round(Number(ord.customerRefundPaid) || 0));
            const remRec = Math.max(0, tr - Math.max(0, ar - refPaid));
            if (line.amount > remRec) {
              failReason = 'EXCEEDS_REMAINING_RECEIVABLE';
              break;
            }
            // Pilot Bug B Hybrid Lock Guard: block duplicate PT creation when matching pending PTC exists on order
            const orderPtcHydration = activePendingPtcsByOrder.get(line.orderCode);
            if (orderPtcHydration && orderPtcHydration.activeRecords.length > 0) {
              const matchingPtcs = orderPtcHydration.activeRecords.filter((p) => {
                const pEnv = p.dataEnv === 'live' ? 'live' : 'pilot';
                if (pEnv !== targetEnv) return false;
                if (String(p.status || 'pending').trim().toLowerCase() !== 'pending') return false;
                const pendingAmt = p.remainingAmount !== undefined && p.remainingAmount !== null
                  ? Math.max(0, Math.round(Number(p.remainingAmount) || 0))
                  : Math.max(0, Math.round(Number(p.amount) || 0));
                return pendingAmt === line.amount;
              });
              if (matchingPtcs.length > 0 && !(confirmIndependentInstallment && independentInstallmentReason.length >= 3)) {
                const matchingNos = matchingPtcs.map((p) => String(p.voucherNo || '').trim().toUpperCase()).filter(Boolean);
                throw Object.assign(
                  new Error(`Đơn ${line.orderCode} đang có Phiếu thu chờ (${matchingNos.join(', ')}) cùng số tiền ${line.amount}đ. Vui lòng chuyển đổi từ PTC hoặc xác nhận thu độc lập đợt 2 kèm lý do.`),
                  {
                    status: 409,
                    code: 'PENDING_PTC_DUPLICATE_GUARD',
                    payload: {
                      orderCode: line.orderCode,
                      requestedAmount: line.amount,
                      pendingPtcNos: matchingNos,
                      allActivePendingPtcNos: orderPtcHydration.activePendingPtcNos,
                      requiresIndependentConfirmation: true
                    }
                  }
                );
              }
            }
          }
        }

        if (!failReason) {
          // Commit virtual cumulative state for subsequent rows in this batch
          for (const line of r.allocPlan.allocations) {
            const ord = evalOrderState.get(line.orderCode);
            ord.actualReceived = Math.max(0, Math.round(Number(ord.actualReceived) || 0)) + line.amount;
            const txAllocKey = buildTxAllocIdemKey(targetEnv, r.txKey, line.orderCode);
            if (txAllocKey) claimedTxAllocInBatch.add(txAllocKey);
          }
          totalPtNeeded += r.allocPlan.allocations.length;
          rowPlans.push({ kind: 'PASS_IN', r });
        } else {
          totalPtcNeeded += 1;
          rowPlans.push({ kind: 'FAIL_IN_PTC', r, failReason });
        }
      } else {
        // Direction OUT (Thẻ 32 M07 Match-First PCxxxx -> T29 #6 Auto-PC fallback)
        const existingDebitLockSnap = r.txDebitUseKey
          ? initialSnapMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, r.txDebitUseKey))
          : null;
        const inBatchLock = r.txDebitUseKey ? claimedDebitUseInBatch.get(r.txDebitUseKey) : null;
        const effectiveDebitLock = inBatchLock || (existingDebitLockSnap?.exists ? existingDebitLockSnap.data : null);

        if (r.candidatePcNo && evalPcState.has(r.candidatePcNo)) {
          const pcCandidate = evalPcState.get(r.candidatePcNo);
          const pcOrderCode = cleanOpsDocId(String(pcCandidate.orderCode || '').trim().toUpperCase(), 48);
          const pcOrderDoc = pcOrderCode ? evalOrderState.get(pcOrderCode) : null;
          const matchRes = evaluateDebitMatchFirstPc(
            {
              ...r,
              accountGroup: r.rawSourceInput || r.accountGroup,
              fundAccountGroup: r.rawSourceInput || r.fundAccountGroup
            },
            pcCandidate,
            { targetEnv, txDebitLock: effectiveDebitLock, orderDoc: pcOrderDoc }
          );

          if (matchRes.outcome === 'MATCH_EXISTING_PC') {
            pcCandidate.actualPaidVnd = matchRes.nextPcPaid;
            pcCandidate.remainingToPayVnd = matchRes.nextPcRemaining;
            pcCandidate.status = matchRes.nextStatus;
            pcCandidate.disbursementStatus = matchRes.nextDisbursementStatus;
            if (pcOrderDoc) {
              pcOrderDoc.actualPaid = Math.max(0, Math.round(Number(pcOrderDoc.actualPaid) || 0)) + matchRes.amount;
            }
            if (r.txDebitUseKey) {
              claimedDebitUseInBatch.set(r.txDebitUseKey, { status: 'active', voucherNo: matchRes.pcNo });
            }
            if (!r.reusedExistingTxId) totalNewGdNeeded += 1;
            rowPlans.push({ kind: 'OUT_MATCH_EXISTING_PC', r, matchRes, prevDebitLock: effectiveDebitLock });
          } else if (matchRes.outcome === 'IDEMPOTENT_SKIP') {
            skippedDuplicates.push({
              index: r.index,
              reason: matchRes.reason,
              voucherNo: matchRes.pcNo,
              key: r.txDebitUseKey || r.txKey
            });
          } else {
            if (!r.reusedExistingTxId) totalNewGdNeeded += 1;
            rowPlans.push({
              kind: 'OUT_HOLD',
              r,
              evalRes: { statusLabel: 'Chờ đối soát', reviewReason: matchRes.reason },
              reviewReason: matchRes.reason || 'PC_MATCH_FAILED',
              holdInReviewQueue: true
            });
          }
        } else if (effectiveDebitLock && String(effectiveDebitLock.status || '').toLowerCase() === 'active') {
          if (!r.reusedExistingTxId) totalNewGdNeeded += 1;
          rowPlans.push({
            kind: 'OUT_HOLD',
            r,
            evalRes: { statusLabel: 'Chờ đối soát', reviewReason: 'TX_DEBIT_ALREADY_USED' },
            reviewReason: 'TX_DEBIT_ALREADY_USED',
            holdInReviewQueue: true
          });
        } else {
          // Fallback: T29 #6 Auto-PC engine with txalloc_out_{env}_{txKey}_{orderCode} idempotency
          const claimedForRow = new Set(claimedOutTxAllocInBatch);
          if (r.cleanOrderCode) {
            const outIdemKey = buildDebitTxAllocOutIdemKey(targetEnv, r.txKey, r.cleanOrderCode);
            if (outIdemKey) {
              const existingOutLock = initialSnapMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, outIdemKey));
              if (existingOutLock?.exists && String(existingOutLock.data?.status || '').toLowerCase() !== 'released_by_reversal') {
                claimedForRow.add(outIdemKey);
              }
            }
          }
          const evalRes = evaluateDebitStatementRowForAutoPc(
            {
              ...r,
              accountGroup: r.rawSourceInput || r.accountGroup,
              fundAccountGroup: r.rawSourceInput || r.fundAccountGroup
            },
            evalOrderState,
            claimedForRow,
            {
              dataEnv: targetEnv,
              strictSource: strictDebitSource,
              requirePositivePayable
            }
          );
          if (evalRes.matched) {
            const ord = evalOrderState.get(evalRes.orderCode);
            if (ord) {
              ord.actualPaid = evalRes.actualPaidAfter;
              ord.remainingPayable = evalRes.remainingPayableAfter;
            }
            if (evalRes.txAllocOutKey) claimedOutTxAllocInBatch.add(evalRes.txAllocOutKey);
            if (r.txDebitUseKey) {
              claimedDebitUseInBatch.set(r.txDebitUseKey, { status: 'active', voucherNo: '' });
            }
            totalPcNeeded += 1;
            if (!r.reusedExistingTxId) totalNewGdNeeded += 1;
            rowPlans.push({ kind: 'OUT_AUTO_PC', r, evalRes, prevDebitLock: effectiveDebitLock });
          } else {
            if (!r.reusedExistingTxId) totalNewGdNeeded += 1;
            rowPlans.push({
              kind: 'OUT_HOLD',
              r,
              evalRes,
              reviewReason: evalRes.reviewReason || '',
              holdInReviewQueue: evalRes.holdInReviewQueue === true
            });
          }
        }
      }
    }

    // Count new GD codes needed for IN rows as well
    for (const p of rowPlans) {
      if (p.kind === 'PASS_IN' || p.kind === 'FAIL_IN_PTC' || p.kind === 'FUND_ONLY_IN') {
        totalNewGdNeeded += 1;
      }
    }

    // Pass 2: Batch-allocate GD, PT (1001), canonical PC (PC0001.. via allocateCanonicalPcBatchInTx), PTC counters!
    const gdCodes = totalNewGdNeeded > 0
      ? await allocateCounterBatchInTx(tx, env, targetEnv, 'GD', totalNewGdNeeded, { defaultStart: 1, padWidth: 4 })
      : [];
    const ptCodes = totalPtNeeded > 0
      ? await allocateCounterBatchInTx(tx, env, targetEnv, cfgPrefixPt, totalPtNeeded, { defaultStart: 1001 })
      : [];
    const pcCodes = totalPcNeeded > 0
      ? await allocateCanonicalPcBatchInTx(tx, env, targetEnv, cfgPrefixPc, totalPcNeeded)
      : [];
    const ptcCodes = totalPtcNeeded > 0
      ? await allocateCounterBatchInTx(tx, env, targetEnv, 'PTC', totalPtcNeeded, { defaultStart: 1, padWidth: 4 })
      : [];

    let gdCursor = 0;
    let ptCursor = 0;
    let pcCursor = 0;
    let ptcCursor = 0;

    const transactions = [];
    const allocations = [];
    const createdVouchers = [];
    const createdPaymentVouchers = [];
    const matchedPaymentVouchers = [];
    const updatedDisbursementProposals = [];
    const updatedPayrollObligations = [];
    const sheetWritebackTargets = [];
    const pendingReceipts = [];
    const fundLedgerEntries = [];
    const reviewQueueItems = [];
    const receiptNotifPayloads = [];
    const updatedOrdersByCode = new Map();
    const stamp = Date.now();

    for (let i = 0; i < rowPlans.length; i++) {
      const planItem = rowPlans[i];
      const { r } = planItem;
      const gdCode = r.reusedExistingTxId ? r.reusedExistingTxId : gdCodes[gdCursor++];

      if (planItem.kind === 'PASS_IN') {
        const linePtNos = [];
        const allocatedOrderCodes = [];

        for (let k = 0; k < r.allocPlan.allocations.length; k++) {
          const line = r.allocPlan.allocations[k];
          const ptNo = ptCodes[ptCursor++];
          linePtNos.push(ptNo);
          allocatedOrderCodes.push(line.orderCode);

          const curOrder = writeOrderState.get(line.orderCode);
          const totalRec = Math.max(0, Math.round(Number(curOrder.totalReceivable) || 0));
          const actualReceivedBefore = Math.max(0, Math.round(Number(curOrder.actualReceived) || 0));
          const refundPaid = Math.max(0, Math.round(Number(curOrder.customerRefundPaid) || 0));
          const actualReceivedAfter = actualReceivedBefore + line.amount;
          const netRecAfter = Math.max(0, actualReceivedAfter - refundPaid);
          const remainingReceivableAfter = Math.max(0, totalRec - netRecAfter);
          const customerRefundRequired = Math.max(0, actualReceivedAfter - totalRec);
          const customerRefundRemaining = Math.max(0, netRecAfter - totalRec);

          const allocId = cleanOpsDocId(`alloc_${gdCode}_${line.orderCode}_${stamp}_${i}_${k}`, 120);
          const allocDoc = {
            allocationId: allocId,
            txId: gdCode,
            voucherNo: ptNo,
            orderCode: line.orderCode,
            dataEnv: targetEnv,
            direction: BANK_TX_DIRECTIONS.IN,
            amount: line.amount,
            status: ALLOCATION_STATUSES.ACTIVE,
            accountGroup: r.accountGroup,
            bankAccount: r.bankAccount,
            txRef: r.bankTxRef,
            txDate: r.txDate,
            sourceType: r.sourceType,
            note: r.description || `Tu dong doi soat (${r.sourceType})`,
            allocatedBy: actor.email,
            allocatedAt: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, allocDoc);
          allocations.push(allocDoc);

          const realBankPayer = sanitizeOpsText(r.bankPayerName || r.payerName || '', 160);
          const payerName = realBankPayer || sanitizeOpsText(curOrder.guestRepName || curOrder.ctvName || '', 160);
          const ptDoc = {
            voucherNo: ptNo,
            voucherType: VOUCHER_TYPES.RECEIPT,
            voucherScope: VOUCHER_SCOPES.ORDER_PAYMENT,
            businessCategory: BUSINESS_CATEGORIES.ORDER_RECEIPT,
            accountGroup: r.accountGroup,
            accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
            dataEnv: targetEnv,
            orderCode: line.orderCode,
            orderGuestRepName: String(curOrder.guestRepName || ''),
            salesEmail: String(curOrder.salesEmail || ''),
            branch: String(curOrder.branch || actor.branch || ''),
            fundLabel: r.statusColumnLabel,
            supplierCode: r.supplierCode,
            bankTxId: gdCode,
            linkedBankTxId: gdCode,
            bankTxKey: r.txKey,
            orderTotalReceivableAtIssue: totalRec,
            actualReceivedBefore,
            actualReceivedAfter,
            remainingReceivableAfter,
            amount: line.amount,
            signedAmount: line.amount,
            partyName: payerName,
            bankPayerName: realBankPayer,
            payerName,
            payerVerificationStatus: realBankPayer ? 'verified_bank_statement' : 'unverified_statement',
            receiverName: '',
            reason: `Thanh toán cho đơn hàng ${line.orderCode}`,
            paymentMethod: 'bank_transfer',
            bankAccount: r.bankAccount,
            voucherDate: r.txDate,
            txDate: r.txDate,
            note: r.description || `Tự động đối soát (${r.sourceType})`,
            status: 'active',
            isVerified: true,
            verificationStatus: 'verified',
            verifiedAt: nowIso,
            verifiedBy: actor.email,
            exportablePdf: true,
            appliedToOrderCash: true,
            ...(confirmIndependentInstallment && independentInstallmentReason.length >= 3 ? {
              independentInstallmentConfirmed: true,
              independentInstallmentReason
            } : {}),
            createdBy: actor.email,
            createdByName: actor.name,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptNo, ptDoc);
          createdVouchers.push(ptDoc);

          const txAllocKey = buildTxAllocIdemKey(targetEnv, r.txKey, line.orderCode);
          if (txAllocKey) {
            tx.set(OPS_COLLECTIONS.IDEMPOTENCY, txAllocKey, {
              idempotencyKey: txAllocKey,
              action: 'tx_order_allocation',
              dataEnv: targetEnv,
              txKey: r.txKey,
              txId: gdCode,
              orderCode: line.orderCode,
              voucherNo: ptNo,
              amount: line.amount,
              sourceType: r.sourceType,
              createdBy: actor.email,
              createdAt: nowIso
            });
          }

          const nextOrder = { ...curOrder };
          const prevMask = Math.max(0, Math.min(63, Math.floor(Number(curOrder.confirmedAccountMask ?? curOrder.accountMask) || 0)));
          nextOrder.actualReceived = actualReceivedAfter;
          nextOrder.netCustomerReceived = netRecAfter;
          nextOrder.remainingReceivable = remainingReceivableAfter;
          nextOrder.customerRefundRequired = customerRefundRequired;
          nextOrder.customerRefundRemaining = customerRefundRemaining;
          nextOrder.confirmedAccountMask = prevMask | r.accountGroupBit;
          nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
            id: ptNo,
            type: 'RECEIPT',
            date: r.txDate || nowIso,
            amountVnd: line.amount
          });
          if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && totalRec > 0 && netRecAfter >= totalRec && customerRefundRemaining === 0) {
            nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
          }
          const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
          writeOrderState.set(synced.orderCode, synced);
          updatedOrdersByCode.set(synced.orderCode, synced);

          const recOwnerUid = String(synced.salesUid || synced.ownerUid || '').trim();
          const recOwnerEmail = String(synced.salesEmail || synced.createdBy || '').trim().toLowerCase();
          const recOwnerStaffId = normalizeCanonicalStaffId(synced.salesStaffId || synced.staffId || '');
          if (recOwnerUid || recOwnerEmail || recOwnerStaffId) {
            receiptNotifPayloads.push({
              dataEnv: targetEnv,
              ptNo,
              orderCode: synced.orderCode,
              order: synced,
              ownerUid: recOwnerUid,
              ownerEmail: recOwnerEmail,
              ownerStaffId: recOwnerStaffId,
              branchCode: formatCanonicalBranchCode(synced.branchCode || synced.branch || ''),
              amountReceived: line.amount,
              remainingReceivable: remainingReceivableAfter,
              paidFull: remainingReceivableAfter === 0 && line.amount > 0,
              receiptSource: 'bank_transfer',
              source: 'reconcile_sheet_import',
              txCode: String(r.bankTxRef || gdCode || ''),
              actorEmail: actor.email,
              actorName: actor.name || 'Kế toán tổng hợp',
              writeBellDoc: true,
              skipStampBump: true
            });
          }
        }

        const bankTxDoc = {
          txId: gdCode,
          canonicalTxCode: gdCode,
          dataEnv: targetEnv,
          direction: BANK_TX_DIRECTIONS.IN,
          amount: r.amount,
          allocatedAmount: r.amount,
          remainingAmount: 0,
          status: 'allocated',
          accountGroup: r.accountGroup,
          bankAccount: r.bankAccount,
          txRef: r.bankTxRef,
          txDate: r.txDate,
          description: r.description,
          bankPayerName: sanitizeOpsText(r.bankPayerName || r.payerName || '', 160),
          payerName: sanitizeOpsText(r.bankPayerName || r.payerName || '', 160),
          sourceType: r.sourceType,
          orderCode: allocatedOrderCodes[0] || '',
          allocatedOrderCodes,
          linkedVoucherNo: linePtNos[0] || '',
          linkedVoucherNos: linePtNos,
          statusColumnLabel: r.statusColumnLabel,
          supplierCode: r.supplierCode,
          occurrenceIndex: r.occurrenceIndex,
          tier1RefKey: r.fingerprints.tier1RefKey,
          tier2BatchKey: r.fingerprints.tier2BatchKey,
          tier3CrossSourceKey: r.fingerprints.tier3CrossSourceKey,
          importedBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, bankTxDoc);
        transactions.push(bankTxDoc);
      } else if (planItem.kind === 'FAIL_IN_PTC') {
        // Failed All-or-Nothing IN row -> 1 GD (unallocated) + 1 PTC (pending), 0 PT, 0 RCQ!
        const ptcNo = ptcCodes[ptcCursor++];
        const bankTxDoc = {
          txId: gdCode,
          canonicalTxCode: gdCode,
          dataEnv: targetEnv,
          direction: BANK_TX_DIRECTIONS.IN,
          amount: r.amount,
          allocatedAmount: 0,
          remainingAmount: r.amount,
          status: 'unallocated',
          accountGroup: r.accountGroup,
          bankAccount: r.bankAccount,
          txRef: r.bankTxRef,
          txDate: r.txDate,
          description: r.description,
          sourceType: r.sourceType,
          orderCode: '',
          linkedPtcVoucherNo: ptcNo,
          linkedVoucherNo: ptcNo,
          pendingReason: planItem.failReason,
          statusColumnLabel: r.statusColumnLabel,
          supplierCode: r.supplierCode,
          occurrenceIndex: r.occurrenceIndex,
          tier1RefKey: r.fingerprints.tier1RefKey,
          tier2BatchKey: r.fingerprints.tier2BatchKey,
          tier3CrossSourceKey: r.fingerprints.tier3CrossSourceKey,
          importedBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, bankTxDoc);
        transactions.push(bankTxDoc);

        const matchedExistingOrders = [];
        const ptcOrderCodeCandidates = new Set([
          ...(Array.isArray(r.allocPlan?.allocations) ? r.allocPlan.allocations.map((a) => a.orderCode) : []),
          ...(Array.isArray(r.allocPlan?.candidateCodes) ? r.allocPlan.candidateCodes : []),
          ...(r.cleanOrderCode ? [r.cleanOrderCode] : [])
        ]);
        for (const c of ptcOrderCodeCandidates) {
          if (c && writeOrderState.has(c)) matchedExistingOrders.push(c);
        }
        const linkedSingleOrderCode = matchedExistingOrders.length === 1 ? matchedExistingOrders[0] : '';

        const ptcDoc = {
          voucherNo: ptcNo,
          voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
          voucherScope: linkedSingleOrderCode ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt',
          businessCategory: BUSINESS_CATEGORIES.ORDER_RECEIPT,
          accountGroup: r.accountGroup,
          accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
          dataEnv: targetEnv,
          orderCode: linkedSingleOrderCode,
          branch: linkedSingleOrderCode ? String(writeOrderState.get(linkedSingleOrderCode)?.branch || actor.branch || '') : String(actor.branch || ''),
          fundLabel: r.statusColumnLabel,
          supplierCode: r.supplierCode,
          bankTxId: gdCode,
          linkedBankTxId: gdCode,
          bankTxKey: r.txKey,
          bankTxRef: r.bankTxRef,
          pendingReason: planItem.failReason,
          suggestedOrderCodes: r.allocPlan.candidateCodes,
          rawAllocationLines: r.allocPlan.rawLines,
          amount: r.amount,
          signedAmount: r.amount,
          allocatedAmount: 0,
          remainingAmount: r.amount,
          approvedVoucherNos: [],
          partyName: '',
          payerName: '',
          receiverName: '',
          reason: r.description || `Phiếu thu chờ xử lý (${gdCode})`,
          paymentMethod: 'bank_transfer',
          bankAccount: r.bankAccount,
          voucherDate: r.txDate,
          txDate: r.txDate,
          note: r.description || r.rawOrderCodeStr,
          status: 'pending',
          exportablePdf: false,
          appliedToOrderCash: false,
          sourceType: r.sourceType,
          createdBy: actor.email,
          createdByName: actor.name,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptcNo, ptcDoc);
        pendingReceipts.push(ptcDoc);

        // Hybrid Lock Sync (Pilot Bug B): keep order.activePendingPtcNos synced on every referenced existing order
        for (const ordCode of matchedExistingOrders) {
          const curOrder = writeOrderState.get(ordCode);
          if (!curOrder) continue;
          const nextOrder = {
            ...curOrder,
            activePendingPtcNos: mergeActivePendingPtcNos(curOrder.activePendingPtcNos, { add: ptcNo })
          };
          const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
          writeOrderState.set(synced.orderCode, synced);
          updatedOrdersByCode.set(synced.orderCode, synced);
        }
      } else if (planItem.kind === 'FUND_ONLY_IN') {
        const bankTxDoc = {
          txId: gdCode,
          canonicalTxCode: gdCode,
          dataEnv: targetEnv,
          direction: BANK_TX_DIRECTIONS.IN,
          amount: r.amount,
          allocatedAmount: 0,
          remainingAmount: r.amount,
          status: 'unallocated',
          accountGroup: r.accountGroup,
          bankAccount: r.bankAccount,
          txRef: r.bankTxRef,
          txDate: r.txDate,
          description: r.description,
          sourceType: r.sourceType,
          orderCode: '',
          statusColumnLabel: r.statusColumnLabel,
          supplierCode: r.supplierCode,
          occurrenceIndex: r.occurrenceIndex,
          tier1RefKey: r.fingerprints.tier1RefKey,
          tier2BatchKey: r.fingerprints.tier2BatchKey,
          tier3CrossSourceKey: r.fingerprints.tier3CrossSourceKey,
          importedBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, bankTxDoc);
        transactions.push(bankTxDoc);
      } else if (planItem.kind === 'OUT_MATCH_EXISTING_PC') {
        // Thẻ 32 M07 Match-First: Link bank debit to EXISTING PCxxxx & DNCxxxx (ZERO 2nd PC created!)
        const { matchRes, prevDebitLock } = planItem;
        const pcNo = matchRes.pcNo;
        const dncNo = matchRes.dncNo;
        const prevPc = writePcState.get(pcNo) || {};
        const matchedOrder = matchRes.orderCode ? writeOrderState.get(matchRes.orderCode) : null;
        const rawTxDate = String(r.txDate || '').trim().slice(0, 10);
        const statementDate = /^\d{4}-\d{2}-\d{2}$/.test(rawTxDate) ? rawTxDate : nowIso.slice(0, 10);
        const prevMatchedTxIds = Array.isArray(prevPc.matchedBankTxIds) ? prevPc.matchedBankTxIds.slice() : [];
        if (!prevMatchedTxIds.includes(gdCode)) prevMatchedTxIds.push(gdCode);
        const { bit: matchBit } = resolveAccountGroupBit(matchRes.fundAccountGroup);

        const bankTxDoc = {
          txId: gdCode,
          canonicalTxCode: gdCode,
          dataEnv: targetEnv,
          direction: BANK_TX_DIRECTIONS.OUT,
          amount: r.amount,
          allocatedAmount: matchRes.amount,
          remainingAmount: Math.max(0, r.amount - matchRes.amount),
          status: 'allocated',
          accountGroup: matchRes.accountGroup,
          fundAccountGroup: matchRes.fundAccountGroup,
          bankAccount: r.bankAccount,
          txRef: r.bankTxRef,
          bankTxRef: r.bankTxRef,
          txFingerprint: r.txFingerprint,
          sourceTabGid: r.sourceTabGid || 0,
          sheetTab: r.sheetTab || '',
          txDate: statementDate,
          statementDate,
          description: r.description,
          sourceType: r.sourceType,
          orderCode: matchRes.orderCode || '',
          allocatedOrderCodes: matchRes.orderCode ? [matchRes.orderCode] : [],
          linkedVoucherNo: pcNo,
          linkedVoucherNos: [pcNo],
          disbursementProposalNo: dncNo,
          matchedExistingPc: true,
          sheetWritebackStatus: body?.syncToSheet === true ? 'pending_writeback' : 'not_requested',
          statusColumnLabel: r.statusColumnLabel,
          supplierCode: r.supplierCode || String(prevPc.supplierCode || matchedOrder?.primarySupplierCode || ''),
          occurrenceIndex: r.occurrenceIndex,
          tier1RefKey: r.fingerprints.tier1RefKey,
          tier2BatchKey: r.fingerprints.tier2BatchKey,
          tier3CrossSourceKey: r.fingerprints.tier3CrossSourceKey,
          importedBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, bankTxDoc);
        transactions.push(bankTxDoc);

        const allocId = cleanOpsDocId(`alloc_${gdCode}_${pcNo}_${stamp}_${i}`, 120);
        const allocDoc = {
          allocationId: allocId,
          txId: gdCode,
          voucherNo: pcNo,
          disbursementProposalNo: dncNo,
          orderCode: matchRes.orderCode || '',
          dataEnv: targetEnv,
          direction: BANK_TX_DIRECTIONS.OUT,
          amount: matchRes.amount,
          status: ALLOCATION_STATUSES.ACTIVE,
          accountGroup: matchRes.accountGroup,
          fundAccountGroup: matchRes.fundAccountGroup,
          bankAccount: r.bankAccount,
          txRef: r.bankTxRef,
          txFingerprint: r.txFingerprint,
          sourceTabGid: r.sourceTabGid || 0,
          sheetTab: r.sheetTab || '',
          txDate: statementDate,
          sourceType: r.sourceType,
          matchedExistingPc: true,
          note: r.description || `Đối soát tự động khớp mã ${pcNo} (${r.sourceType})`,
          allocatedBy: actor.email,
          allocatedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, allocDoc);
        allocations.push(allocDoc);

        const updatedPcDoc = {
          ...prevPc,
          voucherNo: pcNo,
          status: matchRes.nextStatus,
          disbursementStatus: matchRes.nextDisbursementStatus,
          disbursementStatusLabel: matchRes.nextStatusLabel,
          actualPaidVnd: matchRes.nextPcPaid,
          remainingToPayVnd: matchRes.nextPcRemaining,
          waitingBankStatement: !matchRes.isFullPaid,
          appliedToOrderCash: Boolean(matchRes.orderCode),
          statementDate,
          statementDateLabel: statementDate,
          txDate: statementDate,
          linkedBankTxId: gdCode,
          reconciledBankTxId: gdCode,
          bankTxId: gdCode,
          matchedBankTxIds: prevMatchedTxIds,
          txFingerprint: r.txFingerprint,
          sourceTabGid: r.sourceTabGid || prevPc.sourceTabGid || 0,
          sheetTab: r.sheetTab || prevPc.sheetTab || '',
          sheetWritebackStatus: body?.syncToSheet === true ? 'pending_writeback' : (prevPc.sheetWritebackStatus || 'not_requested'),
          isVerified: true,
          verificationStatus: 'verified',
          matchedStatementAt: nowIso,
          matchedStatementBy: actor.email,
          matchedStatementByName: actor.name || actor.email,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, pcNo, updatedPcDoc);
        writePcState.set(pcNo, updatedPcDoc);
        matchedPaymentVouchers.push(updatedPcDoc);

        if (dncNo && writeDncState.has(dncNo)) {
          const prevDnc = writeDncState.get(dncNo);
          const updatedDnc = {
            ...prevDnc,
            proposalNo: dncNo,
            status: matchRes.nextStatus,
            statusLabel: matchRes.nextStatusLabel,
            actualPaidVnd: matchRes.nextPcPaid,
            remainingToPayVnd: matchRes.nextPcRemaining,
            waitingBankStatement: !matchRes.isFullPaid,
            linkedPcVoucherNo: pcNo,
            linkedBankTxId: gdCode,
            reconciledBankTxId: gdCode,
            statementDate,
            paidAt: matchRes.isFullPaid ? nowIso : (prevDnc.paidAt || ''),
            updatedAt: nowIso
          };
          tx.set(OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, dncNo, updatedDnc);
          writeDncState.set(dncNo, updatedDnc);
          updatedDisbursementProposals.push(updatedDnc);
        }

        const linkedDncObj = dncNo && writeDncState.has(dncNo) ? writeDncState.get(dncNo) : null;
        const payrollObId = cleanOpsDocId(String(
          prevPc.payrollObligationId
          || prevPc.obligationId
          || linkedDncObj?.payrollObligationId
          || linkedDncObj?.obligationId
          || ''
        ).trim(), 120);
        if (payrollObId && writePayrollObligationState.has(payrollObId)) {
          const prevOb = writePayrollObligationState.get(payrollObId);
          const prevPayments = Array.isArray(prevOb.payments) ? prevOb.payments : [];
          const bankTxKey = String(gdCode || r.txId || '').trim().toLowerCase();
          if (bankTxKey && !prevPayments.some((p) => String(p?.bankTxId || '').trim().toLowerCase() === bankTxKey)) {
            const totalObAmt = Math.max(0, Math.round(Number(prevOb.amountVnd ?? prevOb.totalPayableVnd) || 0));
            const prevPaidOb = Math.max(
              0,
              Math.round(Number(prevOb.paidVerifiedVnd ?? prevOb.verifiedPaidVnd ?? prevOb.actualPaidVnd) || 0)
            );
            const nextPaidOb = Math.min(totalObAmt || (prevPaidOb + matchRes.amount), prevPaidOb + matchRes.amount);
            const nextRemOb = Math.max(0, totalObAmt - nextPaidOb);
            const nextObStatus = nextRemOb === 0 ? 'PAID' : 'PARTIAL_PAID';
            const nextObDoc = {
              ...prevOb,
              docId: payrollObId,
              payments: [
                ...prevPayments,
                {
                  bankTxId: gdCode || r.txId || '',
                  pcNo,
                  dncNo: dncNo || '',
                  statementDate,
                  amountVnd: matchRes.amount,
                  note: `Đối soát sao kê tự động (${pcNo})`,
                  costCenterOffice: prevOb.costCenterOffice || prevPc.costCenterOffice || 'HQ',
                  recordedByEmail: String(actor.email || '').trim().toLowerCase(),
                  recordedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
                  recordedByStaffId: String(actor.staffId || '').trim().toUpperCase(),
                  recordedAt: nowIso
                }
              ],
              paidVerifiedVnd: nextPaidOb,
              verifiedPaidVnd: nextPaidOb,
              remainingToPayVnd: nextRemOb,
              status: nextObStatus,
              statusLabel: nextRemOb === 0 ? 'Đã chi' : 'Chi một phần',
              updatedAt: nowIso
            };
            tx.set(OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, payrollObId, nextObDoc);
            writePayrollObligationState.set(payrollObId, nextObDoc);
            updatedPayrollObligations.push(nextObDoc);
          }
        }

        if (r.txDebitUseKey) {
          tx.set(OPS_COLLECTIONS.IDEMPOTENCY, r.txDebitUseKey, {
            ...(prevDebitLock && typeof prevDebitLock === 'object' ? prevDebitLock : {}),
            idempotencyKey: r.txDebitUseKey,
            action: 'txdebit_use_lock',
            dataEnv: targetEnv,
            status: 'active',
            voucherNo: pcNo,
            disbursementProposalNo: dncNo,
            orderCode: matchRes.orderCode || '',
            txId: gdCode,
            txFingerprint: r.txFingerprint,
            sourceTabGid: r.sourceTabGid || 0,
            amount: matchRes.amount,
            claimedBy: actor.email,
            claimedAt: nowIso,
            updatedAt: nowIso
          });
        }

        if (matchedOrder) {
          const actualPaidBefore = Math.max(0, Math.round(Number(matchedOrder.actualPaid) || 0));
          const fifo = recomputeOrderPaymentSchedulesFifo(matchedOrder, actualPaidBefore + matchRes.amount);
          const nextOrder = { ...matchedOrder };
          const prevMask = Math.max(0, Math.min(63, Math.floor(Number(matchedOrder.confirmedAccountMask ?? matchedOrder.accountMask) || 0)));
          nextOrder.actualPaid = fifo.actualPaid;
          nextOrder.remainingPayable = fifo.remainingPayable;
          nextOrder.paymentSchedules = fifo.paymentSchedules;
          nextOrder.nextPaymentDueDate = fifo.nextPaymentDueDate;
          nextOrder.confirmedAccountMask = prevMask | (matchBit << 3);
          const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
          writeOrderState.set(synced.orderCode, synced);
          updatedOrdersByCode.set(synced.orderCode, synced);
        }

        sheetWritebackTargets.push({
          txId: gdCode,
          pcNo,
          dncNo,
          statusLabel: matchRes.nextStatusLabel,
          sourceTabGid: r.sourceTabGid || 0,
          sheetTab: r.sheetTab || '',
          fundAccountGroup: matchRes.fundAccountGroup,
          txFingerprint: r.txFingerprint,
          bankTxRef: r.bankTxRef,
          txDate: statementDate,
          direction: BANK_TX_DIRECTIONS.OUT,
          amount: r.amount
        });
      } else if (planItem.kind === 'OUT_AUTO_PC') {
        // OUT Auto-PC row (T29 #6): Atomic 1x canonical PC creation + txalloc_out + txdebit_use lock + FIFO paymentSchedules + index `pd`
        const { evalRes, prevDebitLock } = planItem;
        const matchedOrder = writeOrderState.get(evalRes.orderCode);
        const pcNo = pcCodes[pcCursor++];
        const actualPaidBefore = Math.max(0, Math.round(Number(matchedOrder.actualPaid) || 0));
        const actualPaidAfter = actualPaidBefore + evalRes.amount;
        const fifo = recomputeOrderPaymentSchedulesFifo(matchedOrder, actualPaidAfter);

        const bankTxDoc = {
          txId: gdCode,
          canonicalTxCode: gdCode,
          dataEnv: targetEnv,
          direction: BANK_TX_DIRECTIONS.OUT,
          amount: r.amount,
          allocatedAmount: evalRes.amount,
          remainingAmount: Math.max(0, r.amount - evalRes.amount),
          status: 'allocated',
          accountGroup: evalRes.accountGroup,
          fundAccountGroup: evalRes.fundAccountGroup,
          bankAccount: r.bankAccount,
          txRef: r.bankTxRef,
          bankTxRef: r.bankTxRef,
          txFingerprint: r.txFingerprint,
          sourceTabGid: r.sourceTabGid || 0,
          sheetTab: r.sheetTab || '',
          txDate: r.txDate,
          statementDate: r.txDate,
          description: r.description,
          sourceType: r.sourceType,
          orderCode: matchedOrder.orderCode,
          allocatedOrderCodes: [matchedOrder.orderCode],
          linkedVoucherNo: pcNo,
          linkedVoucherNos: [pcNo],
          sheetWritebackStatus: body?.syncToSheet === true ? 'pending_writeback' : 'not_requested',
          statusColumnLabel: r.statusColumnLabel,
          supplierCode: r.supplierCode || String(matchedOrder.primarySupplierCode || ''),
          occurrenceIndex: r.occurrenceIndex,
          tier1RefKey: r.fingerprints.tier1RefKey,
          tier2BatchKey: r.fingerprints.tier2BatchKey,
          tier3CrossSourceKey: r.fingerprints.tier3CrossSourceKey,
          importedBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, bankTxDoc);
        transactions.push(bankTxDoc);

        const allocId = cleanOpsDocId(`alloc_${gdCode}_${matchedOrder.orderCode}_${stamp}_${i}`, 120);
        const allocDoc = {
          allocationId: allocId,
          txId: gdCode,
          voucherNo: pcNo,
          orderCode: matchedOrder.orderCode,
          dataEnv: targetEnv,
          direction: BANK_TX_DIRECTIONS.OUT,
          amount: evalRes.amount,
          status: ALLOCATION_STATUSES.ACTIVE,
          accountGroup: evalRes.accountGroup,
          fundAccountGroup: evalRes.fundAccountGroup,
          bankAccount: r.bankAccount,
          txRef: r.bankTxRef,
          txFingerprint: r.txFingerprint,
          sourceTabGid: r.sourceTabGid || 0,
          sheetTab: r.sheetTab || '',
          txDate: r.txDate,
          sourceType: r.sourceType,
          note: r.description || `Tự động xuất PC từ sao kê Nợ (${r.sourceType})`,
          allocatedBy: actor.email,
          allocatedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, allocDoc);
        allocations.push(allocDoc);

        const pcDoc = buildAutoPcVoucherDoc({
          pcNo,
          gdCode,
          txKey: r.txKey,
          dataEnv: targetEnv,
          order: matchedOrder,
          row: r,
          evalResult: {
            ...evalRes,
            actualPaidBefore,
            actualPaidAfter: fifo.actualPaid,
            remainingPayableAfter: fifo.remainingPayable
          },
          actor,
          nowIso
        });
        pcDoc.txFingerprint = r.txFingerprint;
        pcDoc.sourceTabGid = r.sourceTabGid || 0;
        pcDoc.sheetTab = r.sheetTab || '';
        pcDoc.actualPaidVnd = evalRes.amount;
        pcDoc.remainingToPayVnd = 0;
        pcDoc.matchedBankTxIds = [gdCode];
        tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, pcNo, pcDoc);
        createdVouchers.push(pcDoc);
        createdPaymentVouchers.push(pcDoc);

        if (evalRes.txAllocOutKey) {
          tx.set(OPS_COLLECTIONS.IDEMPOTENCY, evalRes.txAllocOutKey, {
            idempotencyKey: evalRes.txAllocOutKey,
            action: 'tx_order_out_auto_pc',
            dataEnv: targetEnv,
            status: 'active',
            direction: BANK_TX_DIRECTIONS.OUT,
            txKey: r.txKey,
            txId: gdCode,
            orderCode: matchedOrder.orderCode,
            voucherNo: pcNo,
            amount: evalRes.amount,
            sourceType: r.sourceType,
            createdBy: actor.email,
            createdAt: nowIso
          });
        }
        if (r.txDebitUseKey) {
          tx.set(OPS_COLLECTIONS.IDEMPOTENCY, r.txDebitUseKey, {
            ...(prevDebitLock && typeof prevDebitLock === 'object' ? prevDebitLock : {}),
            idempotencyKey: r.txDebitUseKey,
            action: 'txdebit_use_lock',
            dataEnv: targetEnv,
            status: 'active',
            voucherNo: pcNo,
            orderCode: matchedOrder.orderCode,
            txId: gdCode,
            txFingerprint: r.txFingerprint,
            sourceTabGid: r.sourceTabGid || 0,
            amount: evalRes.amount,
            claimedBy: actor.email,
            claimedAt: nowIso,
            updatedAt: nowIso
          });
        }

        const nextOrder = { ...matchedOrder };
        const prevMask = Math.max(0, Math.min(63, Math.floor(Number(matchedOrder.confirmedAccountMask ?? matchedOrder.accountMask) || 0)));
        nextOrder.actualPaid = fifo.actualPaid;
        nextOrder.remainingPayable = fifo.remainingPayable;
        nextOrder.paymentSchedules = fifo.paymentSchedules;
        nextOrder.nextPaymentDueDate = fifo.nextPaymentDueDate;
        nextOrder.confirmedAccountMask = prevMask | (evalRes.accountGroupBit << 3);
        const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
        writeOrderState.set(synced.orderCode, synced);
        updatedOrdersByCode.set(synced.orderCode, synced);

        sheetWritebackTargets.push({
          txId: gdCode,
          pcNo,
          statusLabel: 'Đã chi',
          sourceTabGid: r.sourceTabGid || 0,
          sheetTab: r.sheetTab || '',
          fundAccountGroup: evalRes.fundAccountGroup,
          txFingerprint: r.txFingerprint,
          bankTxRef: r.bankTxRef,
          txDate: r.txDate,
          direction: BANK_TX_DIRECTIONS.OUT,
          amount: r.amount
        });
      } else {
        // OUT unmatched / invalid row -> hold strictly as Chờ đối soát (0 PC created, 0 actualPaid mutation!)
        const bankTxDoc = {
          txId: gdCode,
          canonicalTxCode: gdCode,
          dataEnv: targetEnv,
          direction: BANK_TX_DIRECTIONS.OUT,
          amount: r.amount,
          allocatedAmount: 0,
          remainingAmount: r.amount,
          status: 'unallocated',
          reviewStatusLabel: planItem.evalRes?.statusLabel || 'Chờ đối soát',
          pendingReason: planItem.reviewReason || '',
          accountGroup: r.accountGroup,
          fundAccountGroup: r.fundAccountGroup || r.accountGroup,
          bankAccount: r.bankAccount,
          txRef: r.bankTxRef,
          txDate: r.txDate,
          description: r.description,
          sourceType: r.sourceType,
          orderCode: r.cleanOrderCode,
          statusColumnLabel: r.statusColumnLabel,
          supplierCode: r.supplierCode,
          occurrenceIndex: r.occurrenceIndex,
          tier1RefKey: r.fingerprints.tier1RefKey,
          tier2BatchKey: r.fingerprints.tier2BatchKey,
          tier3CrossSourceKey: r.fingerprints.tier3CrossSourceKey,
          importedBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, bankTxDoc);
        transactions.push(bankTxDoc);

        if (planItem.holdInReviewQueue && planItem.reviewReason) {
          const queueId = cleanOpsDocId(`RCQ_${gdCode}_${i}`, 96);
          const qDoc = {
            itemId: queueId,
            dataEnv: targetEnv,
            status: 'pending',
            reviewStatusLabel: 'Chờ đối soát',
            reason: planItem.reviewReason,
            sourceType: r.sourceType,
            txId: gdCode,
            direction: BANK_TX_DIRECTIONS.OUT,
            amount: r.amount,
            txDate: r.txDate,
            bankTxRef: r.bankTxRef,
            bankAccount: r.bankAccount,
            accountGroup: r.accountGroup,
            fundAccountGroup: r.fundAccountGroup || r.accountGroup,
            rawOrderCode: r.rawOrderCodeStr,
            candidateOrderCodes: r.candidateCodes,
            statusColumnLabel: r.statusColumnLabel,
            description: r.description,
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          tx.set(OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, queueId, qDoc);
          reviewQueueItems.push(qDoc);
        }
      }

      // Status column ("Tinh trang") -> ops_fund_ledgers (OUT = +amount, IN = -amount) WITHOUT inverting order actualReceived/actualPaid
      if (r.statusColumnLabel) {
        const delta = computeFundLedgerDelta({
          direction: r.direction,
          amount: r.amount,
          statusColumnLabel: r.statusColumnLabel
        });
        if (delta.fundKey) {
          const entryId = cleanOpsDocId(`FND_${gdCode}`, 80);
          const fDoc = {
            ledgerEntryId: entryId,
            dataEnv: targetEnv,
            fundKey: delta.fundKey,
            fundLabel: delta.fundLabel,
            supplierCode: r.supplierCode,
            direction: delta.direction,
            amount: delta.amount,
            signedDelta: delta.signedDelta,
            sourceType: r.sourceType,
            txId: gdCode,
            orderCode: r.allocPlan.allocations[0]?.orderCode || r.cleanOrderCode || '',
            entryDate: r.txDate,
            note: r.description || `${delta.fundLabel} (${gdCode})`,
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          tx.set(OPS_COLLECTIONS.FUND_LEDGERS, entryId, fDoc);
          fundLedgerEntries.push(fDoc);
        }
      }
    }

    // Write Tier 3 Cross-Source Collision rows to review queue (0 duplicate GD created)
    for (let j = 0; j < crossSourceReviewRows.length; j++) {
      const x = crossSourceReviewRows[j];
      const queueId = cleanOpsDocId(`RCQ_XSRC_${stamp}_${j}`, 96);
      const qDoc = {
        itemId: queueId,
        dataEnv: targetEnv,
        status: 'pending',
        reason: 'CROSS_SOURCE_COLLISION',
        sourceType: x.sourceType,
        existingTxId: x.existingTxId,
        existingSourceType: x.existingSourceType,
        direction: x.direction,
        amount: x.amount,
        txDate: x.txDate,
        bankAccount: x.bankAccount,
        rawOrderCode: x.rawOrderCode,
        statusColumnLabel: x.statusColumnLabel,
        description: x.description,
        tier3CrossSourceKey: x.fingerprints.tier3CrossSourceKey,
        createdBy: actor.email,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, queueId, qDoc);
      reviewQueueItems.push(qDoc);
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'import_reconcile_sheet',
      entityType: 'reconcile_sheet',
      entityId: transactions[0]?.txId || reviewQueueItems[0]?.itemId || `batch_${stamp}`,
      dataEnv: targetEnv,
      detail: {
        sourceType: defaultSourceType,
        importedCount: transactions.length,
        autoAllocatedCount: allocations.length,
        createdPtCount: createdVouchers.length - createdPaymentVouchers.length,
        createdPcCount: createdPaymentVouchers.length,
        createdPtcCount: pendingReceipts.length,
        fundLedgerCount: fundLedgerEntries.length,
        reviewQueueCount: reviewQueueItems.length,
        skippedCount: skippedDuplicates.length
      }
    });

    tx.flush();
    return {
      transactions,
      allocations,
      createdVouchers,
      createdPaymentVouchers,
      matchedPaymentVouchers,
      updatedDisbursementProposals,
      updatedPayrollObligations,
      sheetWritebackTargets,
      pendingReceipts,
      fundLedgerEntries,
      reviewQueueItems,
      receiptNotifPayloads,
      orders: Array.from(updatedOrdersByCode.values())
    };
  }, { fetcher });

  if (Array.isArray(txResult.receiptNotifPayloads) && txResult.receiptNotifPayloads.length > 0) {
    await dispatchReconcileReceiptNotificationsBatch(
      env,
      saToken,
      txResult.receiptNotifPayloads,
      { dataEnv: targetEnv, fetcher, nowIso, waitUntil }
    );
  }

  // Firestore-First, Idempotent Sheet-Second: 1 values:batchGet + 1 values:batchUpdate (Zero-Wipe on error!)
  let sheetWriteback = { ok: true, skipped: true, batchGetCalls: 0, batchUpdateCalls: 0 };
  if (body?.syncToSheet === true && txResult.sheetWritebackTargets.length > 0) {
    const sheetId = resolveReconcile2027SheetId(env, config);
    if (sheetId) {
      sheetWriteback = await syncMatchedVoucherWritebacksToReconcile2027Sheet({
        env,
        sheetId,
        targets: txResult.sheetWritebackTargets,
        mode: 'write',
        fetcher
      });
      if (sheetWriteback.ok && sheetWriteback.written.length > 0) {
        await runFirestoreTransaction(env, saToken, async (tx) => {
          for (const w of sheetWriteback.written) {
            if (w.txId) {
              tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, w.txId, {
                sheetWritebackStatus: 'synced',
                sheetSyncedAt: nowIso,
                sheetLiveRow: w.liveRow
              }, { updateMask: ['sheetWritebackStatus', 'sheetSyncedAt', 'sheetLiveRow'] });
            }
            if (w.pcNo) {
              tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, w.pcNo, {
                sheetWritebackStatus: 'synced',
                sheetSyncedAt: nowIso
              }, { updateMask: ['sheetWritebackStatus', 'sheetSyncedAt'] });
            }
          }
        }, { fetcher }).catch(() => {});
      }
    } else {
      sheetWriteback = { ok: false, status: 'pending_writeback', error: 'MISSING_RECONCILE_2027_SHEET_ID', batchGetCalls: 0, batchUpdateCalls: 0 };
    }
  }

  return {
    status: 200,
    payload: {
      ok: true,
      dataEnv: targetEnv,
      sourceType: defaultSourceType,
      importedCount: txResult.transactions.length,
      autoAllocatedCount: txResult.allocations.length,
      createdPtCount: txResult.createdVouchers.length - txResult.createdPaymentVouchers.length,
      createdPcCount: txResult.createdPaymentVouchers.length,
      matchedPcCount: txResult.matchedPaymentVouchers.length,
      createdPtcCount: txResult.pendingReceipts.length,
      fundLedgerCount: txResult.fundLedgerEntries.length,
      reviewQueueCount: txResult.reviewQueueItems.length,
      skippedCount: skippedDuplicates.length,
      transactions: txResult.transactions,
      allocations: txResult.allocations,
      createdVouchers: txResult.createdVouchers,
      createdPaymentVouchers: txResult.createdPaymentVouchers,
      matchedPaymentVouchers: txResult.matchedPaymentVouchers,
      updatedDisbursementProposals: txResult.updatedDisbursementProposals,
      updatedPayrollObligations: txResult.updatedPayrollObligations,
      pendingReceipts: txResult.pendingReceipts,
      fundLedgerEntries: txResult.fundLedgerEntries,
      reviewQueueItems: txResult.reviewQueueItems,
      orders: txResult.orders,
      sheetWriteback,
      skippedDuplicates,
      invalidRows
    }
  };
}

async function handleImportReconcileSheet(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders, waitUntil = null) {
  const res = await executeImportReconcileSheetCore(env, saToken, actor, config, body, nowIso, fetcher, waitUntil);
  return jsonResponse(res.payload, res.status, corsHeaders);
}

async function handleImportDebitAutoPc(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  const rawInput = Array.isArray(body?.rows)
    ? body.rows
    : (Array.isArray(body?.transactions) ? body.transactions : (body?.row ? [body.row] : []));
  const forcedOutRows = rawInput.map((row) => ({
    ...(row && typeof row === 'object' ? row : {}),
    direction: BANK_TX_DIRECTIONS.OUT
  }));
  const res = await executeImportReconcileSheetCore(
    env,
    saToken,
    actor,
    config,
    {
      ...body,
      rows: forcedOutRows,
      sourceType: body?.sourceType || 'bank_debit_statement',
      strictDebitSource: body?.strictDebitSource !== false,
      requirePositivePayable: body?.requirePositivePayable !== false
    },
    nowIso,
    fetcher
  );
  return jsonResponse(res.payload, res.status, corsHeaders);
}

const PILOT_SIM_SCENARIO_ALIASES = Object.freeze({
  exact_single: 'exact_single',
  full_payment: 'exact_single',
  case1: 'exact_single',
  '1': 'exact_single',
  deposit_partial: 'deposit_partial',
  partial_deposit: 'deposit_partial',
  deposit: 'deposit_partial',
  case2: 'deposit_partial',
  '2': 'deposit_partial',
  split_two_exact: 'split_two_exact',
  multi_order_exact: 'split_two_exact',
  split_exact: 'split_two_exact',
  case3: 'split_two_exact',
  '3': 'split_two_exact',
  split_mismatch: 'split_mismatch',
  multi_order_mismatch: 'split_mismatch',
  sum_mismatch: 'split_mismatch',
  case4: 'split_mismatch',
  '4': 'split_mismatch',
  missing_code: 'missing_code',
  no_order_code: 'missing_code',
  case5: 'missing_code',
  '5': 'missing_code',
  invalid_code: 'invalid_code',
  not_found_code: 'invalid_code',
  unknown_code: 'invalid_code',
  case6: 'invalid_code',
  '6': 'invalid_code',
  duplicate_replay: 'duplicate_replay',
  duplicate_tx: 'duplicate_replay',
  duplicate: 'duplicate_replay',
  case7: 'duplicate_replay',
  '7': 'duplicate_replay'
});

const PILOT_SIM_SUPPORTED_SCENARIOS = Object.freeze([
  'exact_single',
  'deposit_partial',
  'split_two_exact',
  'split_mismatch',
  'missing_code',
  'invalid_code',
  'duplicate_replay'
]);

/**
 * v6.8.6 (#7 — Muc 7.5): Pilot-only bank movement simulator covering all 7 test scenarios.
 * Strictly blocked 403 PILOT_ONLY_ACTION on Live and 403 ACCOUNTANT_ONLY_MUTATION for Founder/Persona/Sales.
 */
async function handleSimulatePilotBankMovement(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  if (config.activeDataEnv !== 'pilot' || body?.dataEnv === 'live') {
    return jsonResponse(
      {
        ok: false,
        error: 'PILOT_ONLY_ACTION',
        message: 'Chức năng mô phỏng biến động số dư chỉ được phép chạy trên môi trường Pilot.'
      },
      403,
      corsHeaders
    );
  }

  const rawScenario = String(body?.scenario || 'exact_single').trim().toLowerCase();
  const scenario = PILOT_SIM_SCENARIO_ALIASES[rawScenario] || '';
  const hasCustomRows = Array.isArray(body?.customRows) && body.customRows.length > 0;
  if (!hasCustomRows && !scenario) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_SIMULATION_SCENARIO',
        supportedScenarios: PILOT_SIM_SUPPORTED_SCENARIOS,
        message: 'Kịch bản mô phỏng không hợp lệ.'
      },
      400,
      corsHeaders
    );
  }

  const simDate = nowIso.slice(0, 10);
  const simTag = cleanOpsDocId(body?.clientRequestId || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, 32).toUpperCase();
  const pilotBankAccount = 'PILOT_SIM · 000000000000 (MẪU TEST PILOT)';

  let rows = [];
  if (hasCustomRows) {
    rows = body.customRows.map((r, i) => ({
      ...r,
      direction: 'IN',
      sourceType: 'pilot_sim',
      bankAccount: r?.bankAccount || pilotBankAccount,
      accountGroup: r?.accountGroup || ACCOUNT_GROUPS.COMPANY,
      txDate: r?.txDate || simDate,
      bankTxRef: r?.bankTxRef || r?.txKey || r?.txRef || `PILOT_SIM_CUSTOM_${simTag}_${i}`
    }));
  } else {
    const requestedCodes = Array.isArray(body?.orderCodes)
      ? body.orderCodes.map((c) => cleanOpsDocId(c, 48).toUpperCase()).filter(Boolean)
      : [];

    const loadCandidateOrders = async (minNeeded) => {
      const found = [];
      if (requestedCodes.length > 0) {
        const names = requestedCodes.slice(0, 10).map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
        const map = await fsBatchGetDocs(env, saToken, names, null, fetcher).catch(() => new Map());
        for (const c of requestedCodes.slice(0, 10)) {
          const snap = map.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
          if (!snap?.exists || !snap.data) continue;
          const o = { ...snap.data, orderCode: snap.data.orderCode || c };
          if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== 'pilot') continue;
          if (o.isDeleted === true || o.status === 'deleted' || o.status === OPS_ITEM_STATUSES.CANCELLED || o.isLocked === true) continue;
          found.push(o);
        }
      }
      if (found.length < minNeeded) {
        const listRes = await fsListCollection(env, saToken, OPS_COLLECTIONS.ORDERS, { pageSize: 100 }, fetcher).catch(() => ({ docs: [] }));
        const seen = new Set(found.map((o) => o.orderCode));
        for (const docRow of (listRes?.docs || [])) {
          const o = { ...(docRow.data || {}), orderCode: String(docRow.data?.orderCode || docRow.id || '').toUpperCase() };
          if (!o.orderCode || seen.has(o.orderCode)) continue;
          if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== 'pilot') continue;
          if (o.isDeleted === true || o.status === 'deleted' || o.status === OPS_ITEM_STATUSES.CANCELLED || o.isLocked === true) continue;
          const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
          const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
          const refPaid = Math.max(0, Math.round(Number(o.customerRefundPaid) || 0));
          const rem = Math.max(0, tr - Math.max(0, ar - refPaid));
          if (rem > 0) {
            found.push(o);
            seen.add(o.orderCode);
            if (found.length >= minNeeded) break;
          }
        }
      }
      return found;
    };

    const calcRem = (o) => {
      const tr = Math.max(0, Math.round(Number(o?.totalReceivable) || 0));
      const ar = Math.max(0, Math.round(Number(o?.actualReceived) || 0));
      const refPaid = Math.max(0, Math.round(Number(o?.customerRefundPaid) || 0));
      return Math.max(0, tr - Math.max(0, ar - refPaid));
    };

    if (scenario === 'exact_single') {
      const orders = await loadCandidateOrders(1);
      if (!orders.length || calcRem(orders[0]) <= 0) {
        return jsonResponse(
          { ok: false, error: 'NO_ELIGIBLE_PILOT_ORDER', message: 'Không tìm thấy đơn Pilot còn phải thu > 0 để mô phỏng thanh toán đủ.' },
          400,
          corsHeaders
        );
      }
      const o1 = orders[0];
      const rem1 = calcRem(o1);
      rows = [{
        direction: 'IN',
        amount: rem1,
        txDate: simDate,
        sourceType: 'pilot_sim',
        accountGroup: ACCOUNT_GROUPS.COMPANY,
        bankAccount: pilotBankAccount,
        bankTxRef: `PILOT_SIM_EXACT_${simTag}`,
        allocationCell: `${o1.orderCode}: ${rem1}`,
        description: `[PILOT_SIM] Thanh toán đủ 100% đơn ${o1.orderCode}`
      }];
    } else if (scenario === 'deposit_partial') {
      const orders = await loadCandidateOrders(1);
      if (!orders.length || calcRem(orders[0]) <= 0) {
        return jsonResponse(
          { ok: false, error: 'NO_ELIGIBLE_PILOT_ORDER', message: 'Không tìm thấy đơn Pilot còn phải thu > 0 để mô phỏng đặt cọc.' },
          400,
          corsHeaders
        );
      }
      const o1 = orders[0];
      const rem1 = calcRem(o1);
      const depositAmt = rem1 > 1 ? Math.max(1, Math.min(rem1 - 1, Math.floor(rem1 * 0.4))) : rem1;
      rows = [{
        direction: 'IN',
        amount: depositAmt,
        txDate: simDate,
        sourceType: 'pilot_sim',
        accountGroup: ACCOUNT_GROUPS.COMPANY,
        bankAccount: pilotBankAccount,
        bankTxRef: `PILOT_SIM_DEPOSIT_${simTag}`,
        allocationCell: `${o1.orderCode}: ${depositAmt}`,
        description: `[PILOT_SIM] Đặt cọc 1 phần cho đơn ${o1.orderCode}`
      }];
    } else if (scenario === 'split_two_exact') {
      const orders = await loadCandidateOrders(2);
      if (orders.length < 2 || calcRem(orders[0]) <= 0 || calcRem(orders[1]) <= 0) {
        return jsonResponse(
          { ok: false, error: 'NEED_TWO_ELIGIBLE_PILOT_ORDERS', message: 'Cần ít nhất 2 đơn Pilot còn phải thu > 0 để mô phỏng tách 2 đơn.' },
          400,
          corsHeaders
        );
      }
      const [o1, o2] = orders;
      const a1 = Math.min(3000000, calcRem(o1));
      const a2 = Math.min(5000000, calcRem(o2));
      rows = [{
        direction: 'IN',
        amount: a1 + a2,
        txDate: simDate,
        sourceType: 'pilot_sim',
        accountGroup: ACCOUNT_GROUPS.COMPANY,
        bankAccount: pilotBankAccount,
        bankTxRef: `PILOT_SIM_SPLIT_${simTag}`,
        allocationCell: `${o1.orderCode}: ${a1}\n${o2.orderCode}: ${a2}`,
        description: `[PILOT_SIM] Chuyển 1 khoản tách 2 đơn ${o1.orderCode} & ${o2.orderCode} khớp 100%`
      }];
    } else if (scenario === 'split_mismatch') {
      const orders = await loadCandidateOrders(2);
      const code1 = orders[0]?.orderCode || 'TIMESBK0127';
      const code2 = orders[1]?.orderCode || 'TIMESBK0227';
      const a1 = orders[0] ? Math.min(3000000, Math.max(100000, calcRem(orders[0]))) : 3000000;
      const a2 = orders[1] ? Math.min(4500000, Math.max(100000, calcRem(orders[1]))) : 4500000;
      const txTotal = a1 + a2 + 500000;
      rows = [{
        direction: 'IN',
        amount: txTotal,
        txDate: simDate,
        sourceType: 'pilot_sim',
        accountGroup: ACCOUNT_GROUPS.COMPANY,
        bankAccount: pilotBankAccount,
        bankTxRef: `PILOT_SIM_MISMATCH_${simTag}`,
        allocationCell: `${code1}: ${a1}\n${code2}: ${a2}`,
        description: `[PILOT_SIM] Tách 2 đơn lệch tổng (${a1 + a2} / ${txTotal}) -> đẩy Phiếu thu chờ`
      }];
    } else if (scenario === 'missing_code') {
      rows = [{
        direction: 'IN',
        amount: 2000000,
        txDate: simDate,
        sourceType: 'pilot_sim',
        accountGroup: ACCOUNT_GROUPS.COMPANY,
        bankAccount: pilotBankAccount,
        bankTxRef: `PILOT_SIM_MISSING_${simTag}`,
        allocationCell: '',
        orderCode: '',
        description: '[PILOT_SIM] Khách chuyển khoản không ghi mã đơn hàng'
      }];
    } else if (scenario === 'invalid_code') {
      rows = [{
        direction: 'IN',
        amount: 2500000,
        txDate: simDate,
        sourceType: 'pilot_sim',
        accountGroup: ACCOUNT_GROUPS.COMPANY,
        bankAccount: pilotBankAccount,
        bankTxRef: `PILOT_SIM_INVALID_${simTag}`,
        allocationCell: 'TIMESBK999999: 2500000',
        description: '[PILOT_SIM] Khách ghi sai mã đơn không tồn tại TIMESBK999999'
      }];
    } else if (scenario === 'duplicate_replay') {
      let replayRef = sanitizeOpsText(body?.replayTxRef || body?.bankTxRef || '', 120);
      let replayAmount = Math.max(0, Math.round(Number(body?.amount) || 0));
      let replayCell = sanitizeOpsText(body?.allocationCell || '', 240);
      if (!replayRef) {
        const existingTxList = await fsListCollection(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, { pageSize: 200 }, fetcher).catch(() => ({ docs: [] }));
        for (const docRow of (existingTxList?.docs || [])) {
          const t = docRow?.data || {};
          if ((t.dataEnv === 'live' ? 'live' : 'pilot') !== 'pilot') continue;
          if (t.txRef) {
            replayRef = String(t.txRef);
            replayAmount = Math.max(100000, Math.round(Number(t.amount) || 2000000));
            replayCell = t.orderCode ? `${t.orderCode}: ${replayAmount}` : '';
            break;
          }
        }
      }
      if (replayRef) {
        rows = [{
          direction: 'IN',
          amount: replayAmount || 2000000,
          txDate: simDate,
          sourceType: 'pilot_sim',
          accountGroup: ACCOUNT_GROUPS.COMPANY,
          bankAccount: pilotBankAccount,
          bankTxRef: replayRef,
          allocationCell: replayCell,
          description: `[PILOT_SIM] Bắn lặp lại giao dịch trùng ${replayRef}`
        }];
      } else {
        const dupRef = `PILOT_SIM_DUP_${simTag}`;
        rows = [
          {
            direction: 'IN',
            amount: 2000000,
            txDate: simDate,
            sourceType: 'pilot_sim',
            accountGroup: ACCOUNT_GROUPS.COMPANY,
            bankAccount: pilotBankAccount,
            bankTxRef: dupRef,
            allocationCell: '',
            description: `[PILOT_SIM] Giao dịch gốc ${dupRef}`
          },
          {
            direction: 'IN',
            amount: 2000000,
            txDate: simDate,
            sourceType: 'pilot_sim',
            accountGroup: ACCOUNT_GROUPS.COMPANY,
            bankAccount: pilotBankAccount,
            bankTxRef: dupRef,
            allocationCell: '',
            description: `[PILOT_SIM] Bắn lặp lại giao dịch trùng ${dupRef}`
          }
        ];
      }
    }
  }

  const simRes = await executeImportReconcileSheetCore(
    env,
    saToken,
    actor,
    config,
    { dataEnv: 'pilot', sourceType: 'pilot_sim', rows },
    nowIso,
    fetcher
  );
  return jsonResponse(
    {
      ...simRes.payload,
      simulated: true,
      isPilotSimulation: true,
      scenario: scenario || 'custom',
      pilotBanner: 'MẪU TEST PILOT — DỮ LIỆU MÔ PHỎNG BIẾN ĐỘNG SỐ DƯ, KHÔNG PHẢI GIAO DỊCH THẬT'
    },
    simRes.status,
    corsHeaders
  );
}

async function handleListFundLedgers(env, saToken, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filterFundKey = sanitizeOpsText(body?.fundKey || '', 64).toUpperCase();
  const filterMonth = String(body?.month || '').trim().slice(0, 7);
  const q = sanitizeOpsText(body?.q || '', 120).toLowerCase();

  const res = await fsListCollection(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] }));
  const entries = [];
  const byFundMap = new Map();

  for (const row of (res?.docs || [])) {
    const d = { ...(row.data || {}), ledgerEntryId: String(row.data?.ledgerEntryId || row.id || '') };
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (filterFundKey && String(d.fundKey || '').toUpperCase() !== filterFundKey) continue;
    if (filterMonth && !String(d.entryDate || d.createdAt || '').startsWith(filterMonth)) continue;
    if (q) {
      const hay = `${d.fundLabel || ''} ${d.fundKey || ''} ${d.orderCode || ''} ${d.txId || ''} ${d.voucherNo || ''} ${d.note || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    entries.push(d);

    const fk = String(d.fundKey || 'UNCLASSIFIED');
    if (!byFundMap.has(fk)) {
      byFundMap.set(fk, {
        fundKey: fk,
        fundLabel: d.fundLabel || fk,
        supplierCode: d.supplierCode || '',
        totalOut: 0,
        totalIn: 0,
        balance: 0,
        entryCount: 0
      });
    }
    const agg = byFundMap.get(fk);
    const amt = Math.max(0, Math.round(Number(d.amount) || 0));
    const delta = Math.round(Number(d.signedDelta) || 0);
    if (d.direction === 'OUT') agg.totalOut += amt;
    else agg.totalIn += amt;
    agg.balance += delta;
    agg.entryCount += 1;
  }

  entries.sort((a, b) => String(b.entryDate || b.createdAt || '').localeCompare(String(a.entryDate || a.createdAt || '')));
  const byFund = Array.from(byFundMap.values()).sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    entries,
    byFund,
    totalEntries: entries.length
  }, 200, corsHeaders);
}

async function handleListReviewQueue(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const statusFilter = String(body?.status || 'pending').trim().toLowerCase();

  const res = await fsListCollection(env, saToken, OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, { pageSize: 400 }, fetcher).catch(() => ({ docs: [] }));
  const items = [];
  let pendingCount = 0;

  for (const row of (res?.docs || [])) {
    const item = { ...(row.data || {}), itemId: String(row.data?.itemId || row.id || '') };
    if ((item.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const st = String(item.status || 'pending').toLowerCase();
    if (st === 'pending') pendingCount += 1;
    if (statusFilter !== 'all' && st !== statusFilter) continue;
    items.push(item);
  }

  items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    canMutateVouchers: canActorMutateVouchers(actor),
    items,
    pendingCount
  }, 200, corsHeaders);
}

async function handleResolveReviewItem(env, saToken, actor, body, nowIso, fetcher, corsHeaders) {
  const itemId = cleanOpsDocId(body?.itemId || body?.reviewId || body?.id || '', 96);
  if (!itemId) {
    return jsonResponse({ ok: false, error: 'MISSING_REVIEW_ITEM_ID' }, 400, corsHeaders);
  }

  const rawResolution = String(body?.resolution || body?.decision || '').trim().toLowerCase();
  const resolutionAliasMap = {
    assign_order: 'allocate_order',
    dismiss_duplicate: 'mark_duplicate'
  };
  const resolution = resolutionAliasMap[rawResolution] || rawResolution;
  if (!['allocate_order', 'assign_fund', 'mark_duplicate', 'dismiss'].includes(resolution)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_RESOLUTION', message: 'resolution phai la allocate_order, assign_fund, mark_duplicate hoac dismiss.' },
      400,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(body?.orderCode || '', 48).toUpperCase();
  const fundLabel = sanitizeOpsText(body?.fundLabel || body?.statusColumnLabel || '', 120);
  const note = sanitizeOpsText(body?.note || '', 400);

  if (resolution === 'allocate_order' && !orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  if (resolution === 'assign_fund' && !fundLabel) {
    return jsonResponse({ ok: false, error: 'FUND_LABEL_REQUIRED' }, 400, corsHeaders);
  }

  const txResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);
    const qDocName = fsDocName(env, OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, itemId);
    const qMap = await tx.batchGet([qDocName]);
    const qSnap = qMap.get(qDocName);
    if (!qSnap?.exists || !qSnap.data) {
      throw Object.assign(new Error('REVIEW_ITEM_NOT_FOUND'), { status: 404, code: 'REVIEW_ITEM_NOT_FOUND' });
    }
    const item = { ...qSnap.data, itemId: qSnap.data.itemId || itemId };
    if (String(item.status || 'pending').toLowerCase() !== 'pending') {
      throw Object.assign(new Error('REVIEW_ITEM_ALREADY_RESOLVED'), { status: 409, code: 'REVIEW_ITEM_ALREADY_RESOLVED' });
    }

    const dataEnv = item.dataEnv === 'live' ? 'live' : 'pilot';
    const amount = Math.max(0, Math.round(Number(item.amount) || 0));
    const direction = normalizeDirection(item.direction);
    let updatedOrder = null;
    let fundLedgerEntry = null;

    if (resolution === 'allocate_order') {
      const ordDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const reads = [ordDocName];
      if (item.txId) reads.push(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, item.txId));
      const snapMap = await tx.batchGet(reads);
      const ordSnap = snapMap.get(ordDocName);
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      const order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
      enforceOrderNotLocked(order);

      const txId = item.txId || await allocatePaddedCounterInTx(tx, env, dataEnv, 'GD', { minDigits: 4, defaultStart: 1 });
      const btSnap = item.txId ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, item.txId)) : null;
      const bankTx = btSnap?.exists && btSnap.data ? btSnap.data : {
        txId,
        canonicalTxCode: txId,
        dataEnv,
        direction,
        amount,
        allocatedAmount: 0,
        remainingAmount: amount,
        accountGroup: item.accountGroup || ACCOUNT_GROUPS.COMPANY,
        bankAccount: item.bankAccount || '',
        txDate: item.txDate || nowIso.slice(0, 10),
        description: item.description || '',
        sourceType: item.sourceType || 'review_resolution',
        createdAt: nowIso
      };

      const { accountGroup, bit } = resolveAccountGroupBit(bankTx.accountGroup || item.accountGroup);
      const allocId = cleanOpsDocId(`alloc_${txId}_${orderCode}_${Date.now()}`, 120);
      tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, {
        allocationId: allocId,
        txId,
        orderCode,
        dataEnv,
        direction,
        amount,
        status: ALLOCATION_STATUSES.ACTIVE,
        accountGroup,
        bankAccount: bankTx.bankAccount || '',
        txDate: bankTx.txDate || '',
        note: note || `Xu ly hang cho ${itemId}`,
        allocatedBy: actor.email,
        allocatedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      });

      const nextAllocated = Math.min(amount, Math.max(0, Math.round(Number(bankTx.allocatedAmount) || 0)) + amount);
      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, {
        ...bankTx,
        txId,
        orderCode,
        allocatedAmount: nextAllocated,
        remainingAmount: Math.max(0, amount - nextAllocated),
        status: amount - nextAllocated === 0 ? 'allocated' : 'partial',
        updatedAt: nowIso
      });

      const nextOrder = { ...order };
      const prevMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));
      if (direction === BANK_TX_DIRECTIONS.IN) {
        const totalRec = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
        const nextReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0)) + amount;
        const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
        const netRec = Math.max(0, nextReceived - refundPaid);
        nextOrder.actualReceived = nextReceived;
        nextOrder.netCustomerReceived = netRec;
        nextOrder.remainingReceivable = Math.max(0, totalRec - netRec);
        nextOrder.customerRefundRequired = Math.max(0, nextReceived - totalRec);
        nextOrder.customerRefundRemaining = Math.max(0, netRec - totalRec);
        nextOrder.confirmedAccountMask = prevMask | bit;
        nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
          id: allocId,
          type: 'RECEIPT',
          date: bankTx.txDate || nowIso,
          amountVnd: amount
        });
        if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && totalRec > 0 && netRec >= totalRec && nextOrder.customerRefundRemaining === 0) {
          nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
        }
      } else {
        nextOrder.actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0)) + amount;
        nextOrder.confirmedAccountMask = prevMask | (bit << 3);
      }
      updatedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
    } else if (resolution === 'assign_fund') {
      const delta = computeFundLedgerDelta({ direction, amount, statusColumnLabel: fundLabel });
      if (delta.fundKey) {
        const entryId = cleanOpsDocId(`FND_${item.txId || itemId}`, 80);
        fundLedgerEntry = {
          ledgerEntryId: entryId,
          dataEnv,
          fundKey: delta.fundKey,
          fundLabel: delta.fundLabel,
          direction: delta.direction,
          amount: delta.amount,
          signedDelta: delta.signedDelta,
          sourceType: 'review_resolution',
          txId: item.txId || '',
          orderCode: '',
          entryDate: item.txDate || nowIso.slice(0, 10),
          note: note || item.description || delta.fundLabel,
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.FUND_LEDGERS, entryId, fundLedgerEntry);
      }
    }

    const updatedItem = {
      ...item,
      status: resolution === 'dismiss' || resolution === 'mark_duplicate' ? 'dismissed' : 'resolved',
      resolution,
      resolvedOrderCode: orderCode,
      resolvedFundLabel: fundLabel,
      resolutionNote: note,
      resolvedBy: actor.email,
      resolvedByName: actor.name,
      resolvedAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, itemId, updatedItem);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'resolve_reconcile_review_item',
      entityType: 'reconcile_review_queue',
      entityId: itemId,
      dataEnv,
      detail: { resolution, orderCode, fundLabel, note }
    });

    tx.flush();
    return { item: updatedItem, order: updatedOrder, fundLedgerEntry };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    item: txResult.item,
    order: txResult.order,
    fundLedgerEntry: txResult.fundLedgerEntry
  }, 200, corsHeaders);
}

async function handleAllocate(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders, waitUntil = null) {
  const txId = cleanOpsDocId(body?.txId || '', 96);
  if (!txId) {
    return jsonResponse({ ok: false, error: 'MISSING_TX_ID', message: 'Thieu ma giao dich sao ke (txId).' }, 400, corsHeaders);
  }

  const explicitOutsideVoucherNo = cleanOpsDocId(body?.outsideVoucherNo || body?.voucherNo || '', 64).toUpperCase();
  const rawAllocations = Array.isArray(body?.allocations) ? body.allocations : [];

  // v6.10.7 (T25-M04): Match bank statement Debit (OUT) to an outside-order PC in transferred_waiting_statement
  if (explicitOutsideVoucherNo && rawAllocations.length === 0) {
    const matchRes = await runFirestoreTransaction(env, saToken, async (tx) => {
      const txDocName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, txId);
      const pcDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, explicitOutsideVoucherNo);
      const snapMap = await tx.batchGet([txDocName, pcDocName]);
      const txSnap = snapMap.get(txDocName);
      const pcSnap = snapMap.get(pcDocName);
      if (!txSnap?.exists || !txSnap.data) {
        throw Object.assign(new Error('BANK_TX_NOT_FOUND'), { status: 404, code: 'BANK_TX_NOT_FOUND' });
      }
      if (!pcSnap?.exists || !pcSnap.data) {
        throw Object.assign(new Error(`Khong tim thay phieu chi ${explicitOutsideVoucherNo}.`), { status: 404, code: 'VOUCHER_NOT_FOUND' });
      }
      const bankTx = { ...txSnap.data, txId: txSnap.data.txId || txId };
      const b26Match = deriveBooking2026TxFields(bankTx);
      if (b26Match.isPureBooking2026) {
        throw Object.assign(
          new Error('Giao dịch đã phân loại thuần Booking 2026 — không thể khớp phiếu chi 2027.'),
          { status: 409, code: 'BOOKING_2026_TX_LOCKED' }
        );
      }
      const pcDoc = { ...pcSnap.data, voucherNo: pcSnap.data.voucherNo || explicitOutsideVoucherNo };
      const txEnv = bankTx.dataEnv === 'live' ? 'live' : 'pilot';
      const pcEnv = pcDoc.dataEnv === 'live' ? 'live' : 'pilot';
      if (txEnv !== pcEnv) {
        throw Object.assign(new Error('DATA_ENV_MISMATCH'), { status: 409, code: 'DATA_ENV_MISMATCH' });
      }
      if (normalizeDirection(bankTx.direction) !== BANK_TX_DIRECTIONS.OUT) {
        throw Object.assign(
          new Error('Chi giao dich sao ke No (OUT) moi duoc khop vao phieu chi ngoai don.'),
          { status: 409, code: 'OUTSIDE_PC_REQUIRES_BANK_DEBIT' }
        );
      }
      if (pcDoc.voucherType !== VOUCHER_TYPES.PAYMENT || String(pcDoc.orderCode || '').trim()) {
        throw Object.assign(
          new Error(`Chung tu ${explicitOutsideVoucherNo} khong phai Phieu chi ngoai don (PC).`),
          { status: 400, code: 'NOT_OUTSIDE_PAYMENT_VOUCHER' }
        );
      }
      if (String(pcDoc.disbursementStatus || '').trim().toLowerCase() !== OUTSIDE_PC_DISBURSEMENT_STATUSES.TRANSFERRED_WAITING_STATEMENT) {
        throw Object.assign(
          new Error(`Phieu chi ${explicitOutsideVoucherNo} khong o trang thai Da chuyen - cho sao ke.`),
          { status: 409, code: 'PC_NOT_WAITING_STATEMENT' }
        );
      }
      const pcAmount = Math.max(0, Math.round(Number(pcDoc.amount) || 0));
      const txAllocatedCur = Math.max(0, Math.round(Number(bankTx.allocatedAmount) || 0));
      const txRemaining = b26Match.isMixedBooking2026
        ? computeMixedBooking2026Remaining({
            txAmountVnd: bankTx.amount,
            allocated2027Vnd: txAllocatedCur,
            booking2026AmountVnd: b26Match.booking2026AmountVnd
          }).remainingAmount
        : Math.max(0, Math.round(Number(bankTx.remainingAmount ?? bankTx.amount) || 0));
      if (pcAmount > txRemaining) {
        throw Object.assign(
          new Error(`So tien phieu chi (${pcAmount}) vuot qua so du chua phan bo cua sao ke (${txRemaining}).`),
          { status: 409, code: 'ALLOCATION_EXCEEDS_REMAINING' }
        );
      }

      const updatedPc = buildMatchedPaidOutsidePcUpdate(pcDoc, bankTx, actor, nowIso);
      const nextAllocated = txAllocatedCur + pcAmount;
      const nextRemaining = Math.max(0, b26Match.allocatable2027Vnd - nextAllocated);
      const updatedTx = {
        ...bankTx,
        allocatedAmount: nextAllocated,
        remainingAmount: nextRemaining,
        linkedVoucherNo: pcDoc.voucherNo,
        matchedOutsideVoucherNo: pcDoc.voucherNo,
        status: nextRemaining === 0 ? 'allocated' : 'partial',
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, pcDoc.voucherNo, updatedPc);
      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, updatedTx);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'match_outside_pc_bank_statement',
        entityType: 'voucher',
        entityId: pcDoc.voucherNo,
        dataEnv: txEnv,
        detail: {
          voucherNo: pcDoc.voucherNo,
          bankTxId: txId,
          amount: pcAmount,
          statementDate: updatedPc.statementDate,
          disbursementStatus: updatedPc.disbursementStatus
        }
      });
      return { txEnv, transaction: updatedTx, voucher: updatedPc };
    }, { fetcher });

    return jsonResponse({
      ok: true,
      dataEnv: matchRes.txEnv,
      transaction: matchRes.transaction,
      matchedOutsidePaymentVoucher: matchRes.voucher,
      voucher: matchRes.voucher
    }, 200, corsHeaders);
  }

  if (!rawAllocations.length) {
    return jsonResponse({ ok: false, error: 'EMPTY_ALLOCATIONS', message: 'Can chon it nhat 1 don hang de phan bo.' }, 400, corsHeaders);
  }

  // Hard Cloudflare Free 50-subrequest limit guard: max 10 orders per allocate call
  if (rawAllocations.length > OPS_CONSTANTS.MAX_RECONCILE_ORDERS_PER_CALL) {
    return jsonResponse(
      {
        ok: false,
        error: 'BATCH_LIMIT_EXCEEDED',
        maxOrdersPerCall: OPS_CONSTANTS.MAX_RECONCILE_ORDERS_PER_CALL,
        received: rawAllocations.length,
        message: `Toi da phan bo ${OPS_CONSTANTS.MAX_RECONCILE_ORDERS_PER_CALL} don moi luot de dam bao gioi han Cloudflare Edge.`
      },
      400,
      corsHeaders
    );
  }

  const allocByOrder = new Map();
  for (const item of rawAllocations) {
    const orderCode = cleanOpsDocId(item?.orderCode || '', 48).toUpperCase();
    const amount = Math.round(Number(item?.amount) || 0);
    if (!orderCode || !Number.isFinite(amount) || amount <= 0) {
      return jsonResponse(
        { ok: false, error: 'INVALID_ALLOCATION', message: 'Moi dong phan bo phai co orderCode hop le va so tien > 0.' },
        400,
        corsHeaders
      );
    }
    const note = sanitizeOpsText(item?.note || '', 300);
    const prev = allocByOrder.get(orderCode);
    if (prev) {
      prev.amount += amount;
      if (note) prev.note = prev.note ? `${prev.note}; ${note}` : note;
    } else {
      allocByOrder.set(orderCode, { orderCode, amount, note });
    }
  }
  const mergedAllocations = Array.from(allocByOrder.values());

  const allowPartialSurplus = body?.allowPartialSurplus === true;
  const rebindFromAllocationIds = Array.isArray(body?.rebindFromAllocationIds)
    ? body.rebindFromAllocationIds.map((id) => cleanOpsDocId(id, 120)).filter(Boolean)
    : [];
  const cfgPrefixPc = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPc, 'PC');

  // v6.10.7 (T25-M04): Multi-order re-import safety guard on existing active allocations for txId
  if (rebindFromAllocationIds.length === 0) {
    const [existingTxSnap, allocListRes] = await Promise.all([
      fsGetDoc(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, fetcher).catch(() => null),
      fsListCollection(env, saToken, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] }))
    ]);
    if (existingTxSnap?.data) {
      const activeExistingAllocs = (allocListRes?.docs || [])
        .map((r) => r?.data)
        .filter((a) => a && a.txId === txId && a.status !== ALLOCATION_STATUSES.REVERSED && a.isDeleted !== true);
      if (activeExistingAllocs.length > 0) {
        const reimportSafety = evaluateMultiOrderReimportSafety(existingTxSnap.data, activeExistingAllocs, mergedAllocations);
        if (reimportSafety.action === 'SKIP_IDEMPOTENT_SAME_SPLIT') {
          return jsonResponse({
            ok: true,
            idempotentSkip: true,
            dataEnv: existingTxSnap.data.dataEnv === 'live' ? 'live' : 'pilot',
            reimportSafety,
            transaction: existingTxSnap.data,
            allocations: activeExistingAllocs,
            orders: []
          }, 200, corsHeaders);
        }
        if (!reimportSafety.ok) {
          return jsonResponse({
            ok: false,
            error: reimportSafety.errorCode || 'REIMPORT_OVER_ALLOCATION_BLOCKED',
            reimportSafety,
            message: reimportSafety.message
          }, reimportSafety.status || 409, corsHeaders);
        }
      }
    }
  }

  // Phase 1: 1 ACID Firestore Transaction for bank tx + allocations + all orders + sharded index
  const phase1 = await runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);
    const txDocName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, txId);
    const orderDocNames = mergedAllocations.map((a) => fsDocName(env, OPS_COLLECTIONS.ORDERS, a.orderCode));
    const priorAllocDocNames = rebindFromAllocationIds.map((id) => fsDocName(env, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, id));

    const snapMap = await tx.batchGet([txDocName, ...orderDocNames, ...priorAllocDocNames]);
    const txSnap = snapMap.get(txDocName);
    if (!txSnap?.exists || !txSnap.data) {
      throw Object.assign(new Error('BANK_TX_NOT_FOUND'), { status: 404, code: 'BANK_TX_NOT_FOUND' });
    }
    const bankTx = { ...txSnap.data, txId: txSnap.data.txId || txId };
    const b26Tx = deriveBooking2026TxFields(bankTx);
    if (b26Tx.isPureBooking2026) {
      throw Object.assign(
        new Error('Giao dịch đã phân loại thuần Booking 2026 — không thể phân bổ vào đơn hàng 2027.'),
        { status: 409, code: 'BOOKING_2026_TX_LOCKED' }
      );
    }
    const txEnv = bankTx.dataEnv === 'live' ? 'live' : 'pilot';
    const rawStoredDir = String(bankTx.direction || '').trim().toUpperCase();
    const isBankTxOutflow = isOutflowBankTxRecord(bankTx);
    const requestedReceiptMode = Boolean(
      body?.asReceipt === true
      || String(body?.voucherType || '').trim().toUpperCase() === 'PT'
      || String(body?.voucherType || '').trim().toUpperCase() === 'PTC'
      || String(body?.voucherType || '').trim().toUpperCase() === 'PENDING_RECEIPT'
      || String(body?.targetDirection || body?.direction || '').trim().toUpperCase() === 'IN'
      || String(body?.mode || '').trim().toUpperCase() === 'RECEIPT'
    );
    const corruptedDebitMarkedIn = Boolean(
      rawStoredDir === 'IN'
      && Number(bankTx.debitVnd ?? bankTx.debit ?? 0) > 0
      && Number(bankTx.creditVnd ?? bankTx.credit ?? 0) <= 0
    );
    if (isBankTxOutflow && (requestedReceiptMode || corruptedDebitMarkedIn)) {
      throw Object.assign(
        new Error('Chặn phân bổ: Giao dịch sao kê chiều CHI (OUT / cột Chi) tuyệt đối không được xác nhận thành Phiếu thu (PT/PTC) hay cộng Thực thu.'),
        { status: 409, code: 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT' }
      );
    }
    const direction = isBankTxOutflow ? BANK_TX_DIRECTIONS.OUT : normalizeDirection(bankTx.direction);

    // Closed-period hard check against ops_operating_closures
    await assertPeriodNotClosedInTx(tx, env, txEnv, bankTx.txDate || nowIso.slice(0, 10));

    const rawSourceGrp = body?.fundAccountGroup || body?.sourceGroup || bankTx.fundAccountGroup || bankTx.accountGroup || body?.accountGroup || '';
    const { accountGroup, fundAccountGroup, bit: accountGroupBit } = resolveAccountGroupBit(rawSourceGrp);

    // Validate category30 vs direction if supplied
    const rawCat30 = body?.category30 ?? bankTx.category30Id ?? bankTx.category30Label ?? '';
    let catValidation = null;
    if (rawCat30) {
      catValidation = validateReconcile2027CategoryDirection(rawCat30, direction);
      if (!catValidation.ok) {
        throw Object.assign(
          new Error(`Muc Thu/Chi khong hop le hoac sai chieu (${catValidation.errorCode}).`),
          { status: 400, code: catValidation.errorCode, payload: { rowColorState: 'red' } }
        );
      }
    }

    const directorParty = sanitizeOpsText(body?.directorParty || bankTx.directorParty || '', 120);
    const directorEx = evaluateDirectorBookingReceiptException({
      accountGroup: fundAccountGroup,
      category30: rawCat30,
      directorParty,
      confirmedCodeCell: mergedAllocations.map((a) => a.orderCode).join('\n'),
      direction,
      amountVnd: mergedAllocations.reduce((s, a) => s + a.amount, 0)
    });
    if (directorEx.reduceDirectorDebt === true) {
      throw Object.assign(
        new Error('Giam doc chuyen tra tien ve TK Cong ty chi giam cong no Giam doc, tuyet doi khong ghi nhan them phieu thu don hang.'),
        { status: 409, code: 'DIRECTOR_REMIT_NO_BOOKING_CREDIT' }
      );
    }

    const txAmount = Math.max(0, Math.round(Number(bankTx.amount) || 0));
    let prevAllocated = Math.max(0, Math.round(Number(bankTx.allocatedAmount) || 0));

    // Reversal-before-rebind when rebinding prior active allocations on this txId
    const reversedPriorAllocations = [];
    const reversedOrdersMap = new Map();
    if (rebindFromAllocationIds.length > 0) {
      const priorOrderCodesToLoad = new Set();
      const activePriorAllocs = [];
      for (const priorId of rebindFromAllocationIds) {
        const pSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, priorId));
        if (!pSnap?.exists || !pSnap.data) continue;
        const pAlloc = { ...pSnap.data, allocationId: pSnap.data.allocationId || priorId };
        if (pAlloc.txId !== txId || pAlloc.status === ALLOCATION_STATUSES.REVERSED) continue;
        activePriorAllocs.push(pAlloc);
        if (pAlloc.orderCode) priorOrderCodesToLoad.add(pAlloc.orderCode);
      }
      if (priorOrderCodesToLoad.size > 0) {
        const extraOrdNames = Array.from(priorOrderCodesToLoad).map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
        const extraOrdMap = await tx.batchGet(extraOrdNames);
        for (const [k, v] of extraOrdMap.entries()) snapMap.set(k, v);
      }
      for (const pAlloc of activePriorAllocs) {
        const pOrdSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, pAlloc.orderCode));
        if (!pOrdSnap?.exists || !pOrdSnap.data) continue;
        const pOrder = reversedOrdersMap.get(pAlloc.orderCode) || { ...pOrdSnap.data, orderCode: pOrdSnap.data.orderCode || pAlloc.orderCode };
        enforceOrderNotLocked(pOrder);
        const pAmt = Math.max(0, Math.round(Number(pAlloc.amount) || 0));
        const nextPOrd = { ...pOrder };
        if (normalizeDirection(pAlloc.direction) === BANK_TX_DIRECTIONS.IN) {
          const totalRec = Math.max(0, Math.round(Number(nextPOrd.totalReceivable) || 0));
          const nextRec = Math.max(0, Math.round(Number(nextPOrd.actualReceived) || 0) - pAmt);
          const refPaid = Math.max(0, Math.round(Number(nextPOrd.customerRefundPaid) || 0));
          const netRec = Math.max(0, nextRec - refPaid);
          nextPOrd.actualReceived = nextRec;
          nextPOrd.netCustomerReceived = netRec;
          nextPOrd.remainingReceivable = Math.max(0, totalRec - netRec);
          nextPOrd.customerRefundRequired = Math.max(0, nextRec - totalRec);
          nextPOrd.customerRefundRemaining = Math.max(0, netRec - totalRec);
          nextPOrd.crmCashEvents = appendCrmCashEvent(nextPOrd, {
            id: pAlloc.allocationId,
            type: 'RECEIPT',
            date: pAlloc.txDate || nowIso,
            amountVnd: 0,
            voided: true
          });
          if (pAlloc.voucherNo) {
            nextPOrd.crmCashEvents = appendCrmCashEvent(nextPOrd, {
              id: pAlloc.voucherNo,
              type: 'RECEIPT',
              date: pAlloc.txDate || nowIso,
              amountVnd: 0,
              voided: true
            });
          }
          if (nextPOrd.status === OPS_ITEM_STATUSES.COMPLETED && netRec < totalRec) {
            nextPOrd.status = OPS_ITEM_STATUSES.CONFIRMED;
          }
        } else {
          nextPOrd.actualPaid = Math.max(0, Math.round(Number(nextPOrd.actualPaid) || 0) - pAmt);
        }
        const syncedRev = await syncOrderAndIndexInTx(tx, env, nextPOrd);
        reversedOrdersMap.set(syncedRev.orderCode, syncedRev);
        tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, pAlloc.allocationId, {
          ...pAlloc,
          status: ALLOCATION_STATUSES.REVERSED,
          reversalReason: sanitizeOpsText(body?.reason || 'Dao phan bo cu truoc khi gan lai ma dung', 300),
          reversedBy: actor.email,
          reversedAt: nowIso,
          updatedAt: nowIso
        });
        prevAllocated = Math.max(0, prevAllocated - pAmt);
        reversedPriorAllocations.push(pAlloc.allocationId);
      }
    }

    const allocatableCeiling = b26Tx.isMixedBooking2026 ? b26Tx.allocatable2027Vnd : txAmount;
    const remainingAmount = Math.max(0, allocatableCeiling - prevAllocated);
    const batchTotal = mergedAllocations.reduce((s, a) => s + a.amount, 0);

    if (batchTotal > remainingAmount) {
      throw Object.assign(
        new Error(`So tien phan bo (${batchTotal}) vuot qua so du chua phan bo (${remainingAmount}).`),
        { status: 409, code: 'ALLOCATION_EXCEEDS_REMAINING' }
      );
    }

    const loadedOrders = [];
    for (const item of mergedAllocations) {
      const preReversed = reversedOrdersMap.get(item.orderCode);
      const ordSnap = preReversed ? { exists: true, data: preReversed } : snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, item.orderCode));
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(new Error(`Khong tim thay don ${item.orderCode}.`), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      const order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || item.orderCode };
      const ordEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
      if (ordEnv !== txEnv) {
        throw Object.assign(new Error('DATA_ENV_MISMATCH'), { status: 409, code: 'DATA_ENV_MISMATCH' });
      }
      enforceOrderNotLocked(order);
      loadedOrders.push({ item, order });
    }

    const idxNames = collectOrderIndexDocNames(env, loadedOrders.map((x) => x.order));
    if (idxNames.length) await tx.batchGet(idxNames);

    const createdAllocations = [];
    const syncedOrders = [];
    const loyaltyCandidates = [];
    const receiptNotifPayloads = [];
    const stamp = Date.now();

    for (let i = 0; i < loadedOrders.length; i++) {
      const { item, order } = loadedOrders[i];
      const allocId = cleanOpsDocId(`alloc_${txId}_${order.orderCode}_${stamp}_${i}`, 120);
      const allocDoc = {
        allocationId: allocId,
        txId,
        orderCode: order.orderCode,
        dataEnv: txEnv,
        direction,
        amount: item.amount,
        status: ALLOCATION_STATUSES.ACTIVE,
        accountGroup,
        fundAccountGroup,
        bankAccount: bankTx.bankAccount || '',
        txRef: bankTx.txRef || '',
        txDate: bankTx.txDate || '',
        note: item.note || '',
        allocatedBy: actor.email,
        allocatedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, allocDoc);
      createdAllocations.push(allocDoc);

      const nextOrder = { ...order };
      const prevMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));

      if (direction === BANK_TX_DIRECTIONS.IN) {
        const totalRec = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
        const nextReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0)) + item.amount;
        const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
        const netRec = Math.max(0, nextReceived - refundPaid);
        const refundRemaining = Math.max(0, netRec - totalRec);

        nextOrder.actualReceived = nextReceived;
        nextOrder.netCustomerReceived = netRec;
        nextOrder.remainingReceivable = Math.max(0, totalRec - netRec);
        nextOrder.customerRefundRequired = Math.max(0, nextReceived - totalRec);
        nextOrder.customerRefundRemaining = refundRemaining;
        nextOrder.confirmedAccountMask = prevMask | accountGroupBit;
        nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
          id: allocId,
          type: 'RECEIPT',
          date: bankTx.txDate || nowIso,
          amountVnd: item.amount
        });

        if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && totalRec > 0 && netRec >= totalRec && refundRemaining === 0) {
          nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;

          if (isEligibleCtvUid(nextOrder.ctvUid)) {
            const rn = getOrderRoomNights(nextOrder);
            const curState = nextOrder.loyaltySyncState || OPS_LOYALTY_STATES.NONE;
            const isLoyaltyBlocked = nextOrder.ctvLoyaltyLocked === true
              || curState === OPS_LOYALTY_STATES.LOCKED_NO_POINTS
              || curState === OPS_LOYALTY_STATES.REVOKED;
            if (!isLoyaltyBlocked) {
              const creditedRn = Math.max(0, Math.floor(Number(nextOrder.creditedRoomNights) || 0));
              nextOrder.loyaltyCycle = Math.max(1, Math.floor(Number(nextOrder.loyaltyCycle) || 1));
              nextOrder.canonicalLoyaltyKey = nextOrder.canonicalLoyaltyKey
                || buildCanonicalLoyaltyKey(nextOrder.sourceCtvRequestId, nextOrder.orderCode);

              if (rn > 0 && (curState === OPS_LOYALTY_STATES.NONE || curState === OPS_LOYALTY_STATES.PENDING_CREDIT)) {
                nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.PENDING_CREDIT;
              } else if (curState === OPS_LOYALTY_STATES.CREDITED && rn !== creditedRn) {
                nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.ADJUSTMENT_PENDING;
              } else if (curState === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING && rn !== creditedRn) {
                nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.ADJUSTMENT_PENDING;
              } else if (curState === OPS_LOYALTY_STATES.REVERSAL_PENDING_REVIEW) {
                nextOrder.graceUntilEpochSec = 0;
                nextOrder.loyaltySyncState = rn !== creditedRn
                  ? OPS_LOYALTY_STATES.ADJUSTMENT_PENDING
                  : OPS_LOYALTY_STATES.CREDITED;
              }

              if (
                nextOrder.loyaltySyncState === OPS_LOYALTY_STATES.PENDING_CREDIT
                || nextOrder.loyaltySyncState === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING
              ) {
                loyaltyCandidates.push({
                  ctvUid: cleanLoyaltyDocId(nextOrder.ctvUid),
                  orderCode: nextOrder.orderCode,
                  pilotAllowed: isPilotIsolatedLoyaltyAllowed(nextOrder, config)
                });
              }
            }
          }
        }
      } else {
        nextOrder.actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0)) + item.amount;
        nextOrder.confirmedAccountMask = prevMask | (accountGroupBit << 3);
      }

      const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
      syncedOrders.push(synced);
      if (direction === BANK_TX_DIRECTIONS.IN) {
        const recOwnerUid = String(synced.salesUid || synced.ownerUid || '').trim();
        const recOwnerEmail = String(synced.salesEmail || synced.createdBy || '').trim().toLowerCase();
        const recOwnerStaffId = normalizeCanonicalStaffId(synced.salesStaffId || synced.staffId || '');
        if (recOwnerUid || recOwnerEmail || recOwnerStaffId) {
          const remainingAfter = Math.max(0, Math.round(Number(synced.remainingReceivable) || 0));
          receiptNotifPayloads.push({
            dataEnv: txEnv,
            ptNo: buildDeterministicAllocateDedupKey(txId, synced.orderCode),
            orderCode: synced.orderCode,
            order: synced,
            ownerUid: recOwnerUid,
            ownerEmail: recOwnerEmail,
            ownerStaffId: recOwnerStaffId,
            branchCode: formatCanonicalBranchCode(synced.branchCode || synced.branch || ''),
            amountReceived: item.amount,
            remainingReceivable: remainingAfter,
            paidFull: remainingAfter === 0 && item.amount > 0,
            receiptSource: 'bank_transfer',
            source: 'reconcile_allocate',
            txCode: String(bankTx.txRef || bankTx.bankRef || txId || ''),
            actorEmail: actor.email,
            actorName: actor.name || 'Kế toán tổng hợp',
            writeBellDoc: true,
            skipStampBump: true
          });
        }
      }
    }

    const nextAllocated = prevAllocated + batchTotal;
    const nextRemaining = Math.max(0, allocatableCeiling - nextAllocated);

    // Partial surplus holding voucher (never silently drops surplus when allowPartialSurplus === true)
    let surplusPendingVoucher = null;
    if (allowPartialSurplus && nextRemaining > 0) {
      const surplusPrefix = direction === BANK_TX_DIRECTIONS.IN ? 'PTC' : `${cfgPrefixPc}C`;
      const [surplusNo] = await allocateCounterBatchInTx(tx, env, txEnv, surplusPrefix, 1, { defaultStart: 1, padWidth: 4 });
      surplusPendingVoucher = {
        voucherNo: surplusNo,
        voucherType: direction === BANK_TX_DIRECTIONS.IN ? EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT : VOUCHER_TYPES.PAYMENT,
        voucherScope: direction === BANK_TX_DIRECTIONS.IN ? 'general_receipt' : VOUCHER_SCOPES.ORDER_PAYMENT,
        businessCategory: direction === BANK_TX_DIRECTIONS.IN ? BUSINESS_CATEGORIES.ORDER_RECEIPT : BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT,
        accountGroup,
        fundAccountGroup,
        accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
        dataEnv: txEnv,
        orderCode: '',
        bankTxId: txId,
        linkedBankTxId: txId,
        pendingReason: 'PARTIAL_SURPLUS_REMAINDER',
        amount: nextRemaining,
        signedAmount: direction === BANK_TX_DIRECTIONS.IN ? nextRemaining : -nextRemaining,
        allocatedAmount: 0,
        remainingAmount: nextRemaining,
        voucherDate: bankTx.txDate || nowIso.slice(0, 10),
        txDate: bankTx.txDate || nowIso.slice(0, 10),
        reason: `Phan tien du cho doi soat sau phan bo ${txId}`,
        status: 'pending',
        exportablePdf: false,
        appliedToOrderCash: false,
        createdBy: actor.email,
        createdByName: actor.name,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, surplusNo, surplusPendingVoucher);
    }

    // Exception 21.5 Case A dual posting in 1 atomic tx
    let directorDebtEntry = null;
    if (directorEx.isDualPosting === true) {
      const debtEntryId = cleanOpsDocId(`DDEB_${txId}_${stamp}`, 96);
      directorDebtEntry = {
        ledgerEntryId: debtEntryId,
        dataEnv: txEnv,
        ledgerType: 'DIRECTOR_DEBT',
        fundKey: 'CONG_NO_GIAM_DOC',
        fundLabel: 'Công nợ Giám đốc',
        directorParty: directorEx.directorParty,
        direction: BANK_TX_DIRECTIONS.IN,
        movementKind: 'PRINCIPAL',
        entrySubType: 'EXCEPTION_21_5_BOOKING_RECEIPT',
        amount: batchTotal,
        principalAmount: batchTotal,
        interestAmount: 0,
        signedDelta: batchTotal,
        accountGroup: 'OTHER_SOURCE',
        fundAccountGroup: 'OTHER_SOURCE',
        txId,
        orderCode: mergedAllocations[0]?.orderCode || '',
        orderCodes: mergedAllocations.map((a) => a.orderCode),
        entryDate: bankTx.txDate || nowIso.slice(0, 10),
        note: `Ngoai le 21.5: Thu don ${mergedAllocations.map((a) => a.orderCode).join(', ')} qua TK Giam doc (${directorEx.directorParty})`,
        createdBy: actor.email,
        createdByName: actor.name,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.FUND_LEDGERS, debtEntryId, directorDebtEntry);
    }

    const rowColorState = nextRemaining === 0
      ? 'green'
      : (nextAllocated > 0 ? 'green_partial_surplus' : 'white');
    const updatedTx = {
      ...bankTx,
      accountGroup,
      fundAccountGroup,
      ...(catValidation?.category ? {
        category30Id: catValidation.category.id,
        category30Label: catValidation.category.label
      } : {}),
      ...(directorParty ? { directorParty } : {}),
      allocatedAmount: nextAllocated,
      remainingAmount: nextRemaining,
      surplusPendingAmount: surplusPendingVoucher ? nextRemaining : (bankTx.surplusPendingAmount || 0),
      surplusPendingVoucherNo: surplusPendingVoucher ? surplusPendingVoucher.voucherNo : (bankTx.surplusPendingVoucherNo || ''),
      rowColorState,
      status: nextRemaining === 0 ? 'allocated' : (nextAllocated > 0 ? 'partial' : 'unallocated'),
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, updatedTx);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'reconcile_allocate',
      entityType: 'bank_tx',
      entityId: txId,
      dataEnv: txEnv,
      detail: {
        direction,
        accountGroup,
        fundAccountGroup,
        batchTotal,
        orderCodes: mergedAllocations.map((a) => a.orderCode),
        reversedPriorAllocations,
        surplusPendingVoucherNo: surplusPendingVoucher?.voucherNo || '',
        directorDebtEntryId: directorDebtEntry?.ledgerEntryId || '',
        pendingLoyaltyOrders: loyaltyCandidates.length
      }
    });

    tx.flush();
    return {
      txEnv,
      transaction: updatedTx,
      allocations: createdAllocations,
      orders: syncedOrders,
      loyaltyCandidates,
      surplusPendingVoucher,
      directorDebtEntry,
      reversedPriorAllocations,
      receiptNotifPayloads
    };
  }, { fetcher });

  if (Array.isArray(phase1.receiptNotifPayloads) && phase1.receiptNotifPayloads.length > 0) {
    await dispatchReconcileReceiptNotificationsBatch(
      env,
      saToken,
      phase1.receiptNotifPayloads,
      { dataEnv: phase1.txEnv, fetcher, nowIso, waitUntil }
    );
  }

  // Phase 2: Bounded inline loyalty credit (MAX_INLINE_CTV_LOYALTY_GROUPS = 4).
  // Live runs always; Pilot runs ONLY for explicitly enabled isolated-loyalty orders (pilot__ prefix, 0 bleed into Live).
  const finalOrdersByCode = new Map(phase1.orders.map((o) => [o.orderCode, o]));
  const isPilotAllocEnv = phase1.txEnv === 'pilot';
  const runnableCandidates = isPilotAllocEnv
    ? phase1.loyaltyCandidates.filter((c) => c.pilotAllowed === true)
    : phase1.loyaltyCandidates;
  const allocatedOrderKinds = Array.from(new Set(
    (Array.isArray(phase1.allocations) ? phase1.allocations : []).map((a) => classifyOrderCodeServiceKind(a.orderCode))
  ));
  if (runnableCandidates.length === 0) {
    return jsonResponse({
      ok: true,
      dataEnv: phase1.txEnv,
      transaction: phase1.transaction,
      allocations: phase1.allocations,
      orders: phase1.orders,
      orderKinds: allocatedOrderKinds,
      isMixedOrderTypes: allocatedOrderKinds.length > 1,
      surplusPendingVoucher: phase1.surplusPendingVoucher,
      directorDebtEntry: phase1.directorDebtEntry,
      reversedPriorAllocations: phase1.reversedPriorAllocations,
      loyalty: {
        pilotFirewallSkipped: isPilotAllocEnv && phase1.loyaltyCandidates.length > 0,
        processedGroups: 0,
        creditedOrders: [],
        adjustedOrders: [],
        queuedOrders: []
      },
      needsDrain: false,
      remainingLoyaltyGroups: 0,
      remaining: 0
    }, 200, corsHeaders);
  }

  const groupMap = new Map();
  for (const cand of runnableCandidates) {
    if (!groupMap.has(cand.ctvUid)) groupMap.set(cand.ctvUid, []);
    groupMap.get(cand.ctvUid).push(cand.orderCode);
  }
  const allGroups = Array.from(groupMap.entries()).map(([ctvUid, orderCodes]) => ({ ctvUid, orderCodes }));
  const inlineGroups = allGroups.slice(0, OPS_CONSTANTS.MAX_INLINE_CTV_LOYALTY_GROUPS);
  const remainingGroups = allGroups.slice(OPS_CONSTANTS.MAX_INLINE_CTV_LOYALTY_GROUPS);

  const loyaltyCfg = await loadLoyaltyConfig(env, saToken, fetcher);
  const creditedOrders = [];
  const adjustedOrders = [];
  const queuedOrders = [];
  const groupErrors = [];
  let processedGroups = 0;

  for (const grp of inlineGroups) {
    try {
      const res = await processSingleCtvLoyaltyGroup(
        env,
        saToken,
        actor,
        grp,
        loyaltyCfg,
        nowIso,
        fetcher,
        'loyalty_credit_inline',
        { dataEnv: phase1.txEnv, pilotEndToEndReady: config?.pilotEndToEndReady === true }
      );
      processedGroups += 1;
      creditedOrders.push(...res.creditedOrders);
      adjustedOrders.push(...res.adjustedOrders);
      queuedOrders.push(...(res.queuedOrders || []));
      for (const uo of res.updatedOrders) {
        finalOrdersByCode.set(uo.orderCode, uo);
      }
    } catch (err) {
      groupErrors.push({ ctvUid: grp.ctvUid, error: err?.code || err?.message || 'LOYALTY_GROUP_FAILED' });
    }
  }

  const remainingCount = remainingGroups.length + groupErrors.length;
  return jsonResponse({
    ok: true,
    dataEnv: phase1.txEnv,
    transaction: phase1.transaction,
    allocations: phase1.allocations,
    orders: Array.from(finalOrdersByCode.values()),
    orderKinds: allocatedOrderKinds,
    isMixedOrderTypes: allocatedOrderKinds.length > 1,
    loyalty: {
      processedGroups,
      creditedOrders,
      adjustedOrders,
      queuedOrders,
      errors: groupErrors
    },
    needsDrain: remainingCount > 0,
    remainingLoyaltyGroups: remainingCount,
    remaining: remainingCount
  }, 200, corsHeaders);
}

async function handleDrainPendingLoyalty(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'pilot'
    ? 'pilot'
    : (body?.dataEnv === 'live' ? 'live' : config.activeDataEnv);
  const pilotLoyaltyEnabled = config?.pilotEndToEndReady === true;
  const hasExplicitCodes = Array.isArray(body?.orderCodes) && body.orderCodes.length > 0;

  if (targetEnv === 'pilot' && !pilotLoyaltyEnabled && !hasExplicitCodes) {
    return jsonResponse({
      ok: true,
      dataEnv: 'pilot',
      pilotFirewallSkipped: true,
      processedGroups: 0,
      creditedOrders: [],
      adjustedOrders: [],
      queuedOrders: [],
      remaining: 0,
      remainingLoyaltyGroups: 0,
      needsDrain: false
    }, 200, corsHeaders);
  }

  const drainNowMs = Date.parse(nowIso) || Date.now();
  const isDrainable = (o) => {
    if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv || !isEligibleCtvUid(o.ctvUid)) return false;
    if (targetEnv === 'pilot' && !isPilotIsolatedLoyaltyAllowed(o, config)) return false;
    if (isAwaitingCheckoutLoyalty(o, drainNowMs)) return false;
    const st = o.loyaltySyncState || OPS_LOYALTY_STATES.NONE;
    const rn = getOrderRoomNights(o);
    const crn = Math.max(0, Math.floor(Number(o.creditedRoomNights) || 0));
    return (st === OPS_LOYALTY_STATES.PENDING_CREDIT && rn > 0) || (st === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING && rn !== crn);
  };

  const candidateCodes = new Set();
  if (Array.isArray(body?.orderCodes)) {
    for (const c of body.orderCodes) {
      const clean = cleanOpsDocId(c, 48).toUpperCase();
      if (clean) candidateCodes.add(clean);
    }
  }

  const activeBucketNames = [];
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
    activeBucketNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_active_${i}`));
  }
  const activeMap = await fsBatchGetDocs(env, saToken, activeBucketNames, null, fetcher).catch(() => new Map());
  for (const bName of activeBucketNames) {
    const entries = activeMap.get(bName)?.data?.entries;
    if (!entries || typeof entries !== 'object') continue;
    for (const rawVal of Object.values(entries)) {
      const dec = decodeOrderIndexEntry(rawVal);
      if (!dec) continue;
      if (
        dec.loyaltySyncState === OPS_LOYALTY_STATES.PENDING_CREDIT
        || dec.loyaltySyncState === OPS_LOYALTY_STATES.ADJUSTMENT_PENDING
      ) {
        candidateCodes.add(dec.orderCode);
      }
    }
  }

  const pendingOrders = [];
  if (candidateCodes.size > 0) {
    const codesArr = Array.from(candidateCodes).slice(0, 60);
    const ordMap = await fsBatchGetDocs(
      env,
      saToken,
      codesArr.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c)),
      null,
      fetcher
    ).catch(() => new Map());
    for (const c of codesArr) {
      const snap = ordMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
      if (!snap?.exists || !snap.data) continue;
      const o = { ...snap.data, orderCode: snap.data.orderCode || c };
      if (isDrainable(o)) pendingOrders.push(o);
    }
  } else {
    const listRes = await fsListCollection(env, saToken, OPS_COLLECTIONS.ORDERS, { pageSize: 200 }, fetcher).catch(() => ({ docs: [] }));
    for (const row of (listRes?.docs || [])) {
      const o = { ...(row.data || {}), orderCode: String(row.data?.orderCode || row.id || '') };
      if (isDrainable(o)) pendingOrders.push(o);
    }
  }

  if (!pendingOrders.length) {
    return jsonResponse({
      ok: true,
      dataEnv: targetEnv,
      processedGroups: 0,
      creditedOrders: [],
      adjustedOrders: [],
      queuedOrders: [],
      remaining: 0,
      remainingLoyaltyGroups: 0,
      needsDrain: false
    }, 200, corsHeaders);
  }

  const groupMap = new Map();
  for (const o of pendingOrders) {
    const uid = cleanLoyaltyDocId(o.ctvUid);
    if (!groupMap.has(uid)) groupMap.set(uid, []);
    groupMap.get(uid).push(o.orderCode);
  }
  const allGroups = Array.from(groupMap.entries()).map(([ctvUid, orderCodes]) => ({ ctvUid, orderCodes }));
  const batchGroups = allGroups.slice(0, OPS_CONSTANTS.MAX_INLINE_CTV_LOYALTY_GROUPS);
  const leftoverGroups = allGroups.slice(OPS_CONSTANTS.MAX_INLINE_CTV_LOYALTY_GROUPS);

  const loyaltyCfg = await loadLoyaltyConfig(env, saToken, fetcher);
  const creditedOrders = [];
  const adjustedOrders = [];
  const queuedOrders = [];
  const groupErrors = [];
  let processedGroups = 0;

  for (const grp of batchGroups) {
    try {
      const res = await processSingleCtvLoyaltyGroup(
        env,
        saToken,
        actor,
        grp,
        loyaltyCfg,
        nowIso,
        fetcher,
        'loyalty_credit_drain',
        { dataEnv: targetEnv, pilotEndToEndReady: pilotLoyaltyEnabled }
      );
      processedGroups += 1;
      creditedOrders.push(...res.creditedOrders);
      adjustedOrders.push(...res.adjustedOrders);
      queuedOrders.push(...(res.queuedOrders || []));
    } catch (err) {
      groupErrors.push({ ctvUid: grp.ctvUid, error: err?.code || err?.message || 'LOYALTY_DRAIN_FAILED' });
    }
  }

  const remaining = leftoverGroups.length + groupErrors.length;
  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    processedGroups,
    creditedOrders,
    adjustedOrders,
    queuedOrders,
    errors: groupErrors,
    remaining,
    remainingLoyaltyGroups: remaining,
    needsDrain: remaining > 0
  }, 200, corsHeaders);
}

async function handleReverseAllocation(env, saToken, actor, config, body, nowMs, nowIso, fetcher, corsHeaders) {
  const allocationId = cleanOpsDocId(body?.allocationId || body?.allocId || '', 120);
  if (!allocationId) {
    return jsonResponse({ ok: false, error: 'MISSING_ALLOCATION_ID', message: 'Thieu ma phan bo (allocationId).' }, 400, corsHeaders);
  }

  const rawReversalMode = String(body?.reversalMode || '').trim().toUpperCase();
  if (rawReversalMode && rawReversalMode !== REVERSAL_MODES.KEEP_GRACE_24H && rawReversalMode !== REVERSAL_MODES.REVERSE_NOW) {
    return jsonResponse(
      { ok: false, error: 'INVALID_REVERSAL_MODE', message: 'reversalMode bat buoc la KEEP_GRACE_24H hoac REVERSE_NOW.' },
      400,
      corsHeaders
    );
  }
  const reversalMode = rawReversalMode || REVERSAL_MODES.REVERSE_NOW;

  const reason = sanitizeOpsText(body?.reason || 'Dao phan bo giao dich sao ke', 400);
  const loyaltyCfg = reversalMode === REVERSAL_MODES.REVERSE_NOW
    ? await loadLoyaltyConfig(env, saToken, fetcher)
    : { pointsPerRoomNight: 1, tiers: DEFAULT_TIERS };

  const txResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);
    const allocDocName = fsDocName(env, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocationId);
    const allocMap = await tx.batchGet([allocDocName]);
    const allocSnap = allocMap.get(allocDocName);
    if (!allocSnap?.exists || !allocSnap.data) {
      throw Object.assign(new Error('ALLOCATION_NOT_FOUND'), { status: 404, code: 'ALLOCATION_NOT_FOUND' });
    }
    const alloc = { ...allocSnap.data, allocationId: allocSnap.data.allocationId || allocationId };
    if (alloc.status === ALLOCATION_STATUSES.REVERSED) {
      throw Object.assign(new Error('ALLOCATION_ALREADY_REVERSED'), { status: 409, code: 'ALLOCATION_ALREADY_REVERSED' });
    }

    const direction = normalizeDirection(alloc.direction);
    // For IN allocations, keep strict explicit reversalMode contract when caller omitted reversalMode
    if (direction === BANK_TX_DIRECTIONS.IN && !rawReversalMode) {
      throw Object.assign(
        new Error('reversalMode bat buoc la KEEP_GRACE_24H hoac REVERSE_NOW.'),
        { status: 400, code: 'INVALID_REVERSAL_MODE' }
      );
    }

    // Rollback Step 1: Support BOTH order disbursements AND outside-order disbursements (orderCode === '' -> NO 404!)
    const cleanOrderCode = cleanOpsDocId(String(alloc.orderCode || '').trim().toUpperCase(), 48);
    const hasOrderCode = Boolean(cleanOrderCode);
    const cleanVoucherNo = cleanOpsDocId(String(alloc.voucherNo || '').trim().toUpperCase(), 64);

    const txDocName = alloc.txId ? fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, alloc.txId) : '';
    const ordDocName = hasOrderCode ? fsDocName(env, OPS_COLLECTIONS.ORDERS, cleanOrderCode) : '';
    const pcDocName = cleanVoucherNo ? fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, cleanVoucherNo) : '';

    const reads1 = [txDocName, ordDocName, pcDocName].filter(Boolean);
    const pairMap = reads1.length ? await tx.batchGet(reads1) : new Map();

    let order = null;
    if (hasOrderCode) {
      const ordSnap = pairMap.get(ordDocName);
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || cleanOrderCode };
      enforceOrderNotLocked(order);
    }

    const bankSnap = txDocName ? pairMap.get(txDocName) : null;
    const bankTx = bankSnap?.exists && bankSnap.data ? { ...bankSnap.data, txId: bankSnap.data.txId || alloc.txId } : null;
    const pcSnap = pcDocName ? pairMap.get(pcDocName) : null;
    const pcDoc = pcSnap?.exists && pcSnap.data ? { ...pcSnap.data, voucherNo: pcSnap.data.voucherNo || cleanVoucherNo } : null;

    const recordEnv = (order?.dataEnv || alloc.dataEnv || bankTx?.dataEnv || pcDoc?.dataEnv || 'pilot') === 'live' ? 'live' : 'pilot';
    const allocAmount = Math.max(0, Math.round(Number(alloc.amount) || 0));

    // Read linked DNC proposal & anti-reuse locks (txdebit_use_* and legacy txalloc_out_*) in 1 batchGet
    const dncNo = cleanOpsDocId(
      String(alloc.disbursementProposalNo || pcDoc?.disbursementProposalNo || pcDoc?.proposalNo || pcDoc?.dncNo || '').trim().toUpperCase(),
      48
    );
    const txFingerprint = String(
      alloc.txFingerprint
      || bankTx?.txFingerprint
      || pcDoc?.txFingerprint
      || bankTx?.tier1RefKey
      || bankTx?.tier2BatchKey
      || bankTx?.txRef
      || alloc.txRef
      || alloc.txId
      || ''
    ).trim();
    const debitUseLockKey = direction === BANK_TX_DIRECTIONS.OUT
      ? buildTxDebitUseLockKey(recordEnv, txFingerprint)
      : '';
    const legacyOutLockKey = (direction === BANK_TX_DIRECTIONS.OUT && hasOrderCode && txFingerprint)
      ? buildDebitTxAllocOutIdemKey(recordEnv, txFingerprint, cleanOrderCode)
      : '';

    const reads2 = [];
    const dncDocName = dncNo ? fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, dncNo) : '';
    const debitLockDocName = debitUseLockKey ? fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, debitUseLockKey) : '';
    const legacyOutLockDocName = legacyOutLockKey ? fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, legacyOutLockKey) : '';
    if (dncDocName) reads2.push(dncDocName);
    if (debitLockDocName) reads2.push(debitLockDocName);
    if (legacyOutLockDocName && legacyOutLockDocName !== debitLockDocName) reads2.push(legacyOutLockDocName);
    const secondaryMap = reads2.length ? await tx.batchGet(reads2) : new Map();

    const dncSnap = dncDocName ? secondaryMap.get(dncDocName) : null;
    const dncDoc = dncSnap?.exists && dncSnap.data ? { ...dncSnap.data, proposalNo: dncSnap.data.proposalNo || dncNo } : null;

    const updatedAlloc = {
      ...alloc,
      status: ALLOCATION_STATUSES.REVERSED,
      reversalMode,
      reversalReason: reason,
      reversedBy: actor.email,
      reversedAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocationId, updatedAlloc);

    let updatedTx = null;
    if (bankTx) {
      const btAmount = Math.max(0, Math.round(Number(bankTx.amount) || 0));
      const nextAllocated = Math.max(0, Math.round(Number(bankTx.allocatedAmount) || 0) - allocAmount);
      const nextRemaining = Math.max(0, btAmount - nextAllocated);
      updatedTx = {
        ...bankTx,
        allocatedAmount: nextAllocated,
        remainingAmount: nextRemaining,
        status: nextAllocated === 0 ? 'unallocated' : (nextRemaining === 0 ? 'allocated' : 'partial'),
        ...(nextAllocated === 0 ? {
          linkedVoucherNo: '',
          linkedVoucherNos: [],
          matchedExistingPc: false
        } : {}),
        lastReversedAt: nowIso,
        lastReversedBy: actor.email,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, alloc.txId, updatedTx);
    }

    // Rollback Step 2: Keep PCxxxx intact, revert PC & DNC to approved_pending_transfer or partial_paid + reversalHistory[]
    let updatedPc = null;
    let updatedDnc = null;
    if (direction === BANK_TX_DIRECTIONS.OUT && pcDoc && String(pcDoc.voucherType || '').toUpperCase() === VOUCHER_TYPES.PAYMENT) {
      const pcTotal = Math.max(0, Math.round(Number(pcDoc.amount) || 0));
      const prevPaid = pcDoc.actualPaidVnd !== undefined && pcDoc.actualPaidVnd !== null
        ? Math.max(0, Math.round(Number(pcDoc.actualPaidVnd) || 0))
        : pcTotal;
      const nextPaid = Math.max(0, prevPaid - allocAmount);
      const nextRemaining = Math.max(0, pcTotal - nextPaid);
      const nextPcStatus = nextPaid === 0
        ? DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER
        : DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID;
      const nextPcStatusLabel = nextPaid === 0 ? 'Chờ chuyển' : 'Chi một phần';
      const reversalEntry = {
        allocationId,
        txId: alloc.txId || '',
        amount: allocAmount,
        reason,
        reversedBy: actor.email,
        reversedAt: nowIso,
        paidBefore: prevPaid,
        paidAfter: nextPaid,
        statusAfter: nextPcStatus
      };
      const prevHistory = Array.isArray(pcDoc.reversalHistory) ? pcDoc.reversalHistory.slice() : [];
      const nextMatchedBankTxIds = (Array.isArray(pcDoc.matchedBankTxIds) ? pcDoc.matchedBankTxIds : [])
        .filter((id) => id && id !== alloc.txId);

      updatedPc = {
        ...pcDoc,
        voucherNo: pcDoc.voucherNo, // Strictly preserve canonical PCxxxx code!
        status: nextPcStatus,
        disbursementStatus: nextPcStatus,
        disbursementStatusLabel: nextPcStatusLabel,
        actualPaidVnd: nextPaid,
        remainingToPayVnd: nextRemaining,
        waitingBankStatement: true,
        appliedToOrderCash: nextPaid > 0 && hasOrderCode,
        linkedBankTxId: nextPaid === 0 ? '' : (nextMatchedBankTxIds[nextMatchedBankTxIds.length - 1] || ''),
        reconciledBankTxId: nextPaid === 0 ? '' : (nextMatchedBankTxIds[nextMatchedBankTxIds.length - 1] || ''),
        bankTxId: nextPaid === 0 ? '' : (nextMatchedBankTxIds[nextMatchedBankTxIds.length - 1] || ''),
        statementDate: nextPaid === 0 ? '' : (pcDoc.statementDate || ''),
        statementDateLabel: nextPaid === 0 ? '' : (pcDoc.statementDateLabel || ''),
        matchedBankTxIds: nextMatchedBankTxIds,
        reversalHistory: [...prevHistory, reversalEntry],
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, pcDoc.voucherNo, updatedPc);

      if (dncDoc) {
        const prevDncHistory = Array.isArray(dncDoc.reversalHistory) ? dncDoc.reversalHistory.slice() : [];
        updatedDnc = {
          ...dncDoc,
          proposalNo: dncDoc.proposalNo,
          status: nextPcStatus,
          statusLabel: nextPcStatusLabel,
          actualPaidVnd: nextPaid,
          remainingToPayVnd: nextRemaining,
          waitingBankStatement: true,
          linkedBankTxId: nextPaid === 0 ? '' : (nextMatchedBankTxIds[nextMatchedBankTxIds.length - 1] || ''),
          reconciledBankTxId: nextPaid === 0 ? '' : (nextMatchedBankTxIds[nextMatchedBankTxIds.length - 1] || ''),
          statementDate: nextPaid === 0 ? '' : (dncDoc.statementDate || ''),
          paidAt: nextPaid === 0 ? '' : (dncDoc.paidAt || ''),
          reversalHistory: [...prevDncHistory, reversalEntry],
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, dncDoc.proposalNo, updatedDnc);
      }
    }

    // Rollback Step 4: Release txdebit_use_{env}_{txFingerprint} with full audit trail
    let releasedDebitLock = null;
    if (direction === BANK_TX_DIRECTIONS.OUT && debitUseLockKey) {
      const prevLockSnap = secondaryMap.get(debitLockDocName);
      const prevLock = prevLockSnap?.exists && prevLockSnap.data ? prevLockSnap.data : {};
      releasedDebitLock = {
        ...prevLock,
        idempotencyKey: debitUseLockKey,
        action: 'txdebit_use_lock',
        dataEnv: recordEnv,
        txFingerprint,
        status: 'released_by_reversal',
        releasedAt: nowIso,
        releasedBy: actor.email,
        previousVoucherNo: cleanVoucherNo || prevLock.voucherNo || '',
        releaseCount: Math.max(0, Math.floor(Number(prevLock.releaseCount) || 0)) + 1,
        lastReversalAllocationId: allocationId,
        lastReversalReason: reason,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, debitUseLockKey, releasedDebitLock);
    }
    if (direction === BANK_TX_DIRECTIONS.OUT && legacyOutLockKey) {
      const prevLegacySnap = secondaryMap.get(legacyOutLockDocName);
      if (prevLegacySnap?.exists && prevLegacySnap.data) {
        tx.set(OPS_COLLECTIONS.IDEMPOTENCY, legacyOutLockKey, {
          ...prevLegacySnap.data,
          status: 'released_by_reversal',
          releasedAt: nowIso,
          releasedBy: actor.email,
          previousVoucherNo: cleanVoucherNo || prevLegacySnap.data.voucherNo || '',
          updatedAt: nowIso
        });
      }
    }

    // Rollback Step 3: If orderCode is present, recompute actualReceived/loyalty (IN) OR actualPaid + FIFO paymentSchedules (OUT) + syncOrderAndIndexInTx
    let syncedOrder = null;
    let loyaltyReversal = null;
    if (order) {
      const nextOrder = { ...order };
      if (direction === BANK_TX_DIRECTIONS.IN) {
        const totalRec = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
        const nextReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0) - allocAmount);
        const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
        const netRec = Math.max(0, nextReceived - refundPaid);
        nextOrder.actualReceived = nextReceived;
        nextOrder.netCustomerReceived = netRec;
        nextOrder.remainingReceivable = Math.max(0, totalRec - netRec);
        nextOrder.customerRefundRequired = Math.max(0, nextReceived - totalRec);
        nextOrder.customerRefundRemaining = Math.max(0, netRec - totalRec);
        nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
          id: alloc.allocationId,
          type: 'RECEIPT',
          date: alloc.txDate || nowIso,
          amountVnd: 0,
          voided: true
        });
        if (alloc.voucherNo) {
          nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
            id: alloc.voucherNo,
            type: 'RECEIPT',
            date: alloc.txDate || nowIso,
            amountVnd: 0,
            voided: true
          });
        }

        if (nextOrder.status === OPS_ITEM_STATUSES.COMPLETED && netRec < totalRec) {
          nextOrder.status = OPS_ITEM_STATUSES.CONFIRMED;
        }

        if (netRec < totalRec) {
          const curState = nextOrder.loyaltySyncState || OPS_LOYALTY_STATES.NONE;
          if (curState === OPS_LOYALTY_STATES.CREDITED) {
            if (reversalMode === REVERSAL_MODES.KEEP_GRACE_24H) {
              const nowSec = Math.floor(nowMs / 1000);
              nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.REVERSAL_PENDING_REVIEW;
              nextOrder.graceUntilEpochSec = nowSec + OPS_CONSTANTS.GRACE_PERIOD_SEC;
              nextOrder.loyaltyGraceStartedAt = nowIso;
              nextOrder.loyaltyGraceReason = reason;
              loyaltyReversal = { mode: REVERSAL_MODES.KEEP_GRACE_24H, graceUntilEpochSec: nextOrder.graceUntilEpochSec };
            } else {
              const curCycle = Math.max(1, Math.floor(Number(nextOrder.loyaltyCycle) || 1));
              const creditedNights = Math.max(0, Math.floor(Number(nextOrder.creditedRoomNights ?? getOrderRoomNights(nextOrder)) || 0));
              const revInfo = await resolveExactReversalPointsInTx(tx, env, {
                order: nextOrder,
                orderEnv: recordEnv,
                curCycle,
                creditedNights,
                loyaltyCfg
              });
              const pointsToReverse = revInfo.pointsToReverse;

              if (recordEnv === 'live' && isEligibleCtvUid(nextOrder.ctvUid)) {
                const revRes = await reverseCtvLoyaltyInTx(tx, env, {
                  ctvUid: nextOrder.ctvUid,
                  orderCode: nextOrder.orderCode,
                  sourceCtvRequestId: nextOrder.sourceCtvRequestId || '',
                  loyaltyCycle: curCycle,
                  roomNights: creditedNights,
                  pointsToReverse,
                  tiers: loyaltyCfg.tiers,
                  reason,
                  actorEmail: actor.email,
                  dataEnv: 'live'
                });
                loyaltyReversal = { ...revRes, pointsReversed: pointsToReverse, reversalSource: revInfo.source };
              } else {
                loyaltyReversal = { mode: REVERSAL_MODES.REVERSE_NOW, pointsReversed: pointsToReverse, reversalSource: revInfo.source, pilotFirewallSkipped: recordEnv === 'pilot' };
              }
              nextOrder.loyaltyCycle = curCycle + 1;
              nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.NONE;
              nextOrder.creditedRoomNights = 0;
              nextOrder.loyaltyCreditedPoints = 0;
              nextOrder.graceUntilEpochSec = 0;
            }
          } else if (curState === OPS_LOYALTY_STATES.PENDING_CREDIT) {
            if (nextOrder.loyaltyAwaitCheckout === true) {
              await cancelPendingLoyaltyInTx(tx, env, nextOrder, recordEnv, actor.email);
              nextOrder.loyaltyAwaitCheckout = false;
              nextOrder.loyaltyPendingPoints = 0;
            }
            nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.NONE;
          }
        }
      } else {
        // OUT reversal: decrement actualPaid AND recompute FIFO paymentSchedules & nextPaymentDueDate (`pd`)!
        const nextActualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0) - allocAmount);
        const fifo = recomputeOrderPaymentSchedulesFifo(nextOrder, nextActualPaid);
        nextOrder.actualPaid = fifo.actualPaid;
        nextOrder.remainingPayable = fifo.remainingPayable;
        nextOrder.paymentSchedules = fifo.paymentSchedules;
        nextOrder.nextPaymentDueDate = fifo.nextPaymentDueDate;
      }

      syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'reconcile_reverse_allocation',
      entityType: 'allocation',
      entityId: allocationId,
      dataEnv: recordEnv,
      detail: {
        txId: alloc.txId,
        orderCode: cleanOrderCode,
        voucherNo: cleanVoucherNo,
        disbursementProposalNo: dncNo,
        amount: allocAmount,
        direction,
        reversalMode,
        reason,
        nextPcStatus: updatedPc?.status || '',
        nextDncStatus: updatedDnc?.status || '',
        releasedDebitLockKey: debitUseLockKey,
        nextLoyaltySyncState: syncedOrder?.loyaltySyncState || ''
      }
    });

    tx.flush();
    return {
      allocation: updatedAlloc,
      transaction: updatedTx,
      order: syncedOrder,
      voucher: updatedPc,
      disbursementProposal: updatedDnc,
      releasedDebitLock,
      loyaltyReversal,
      sheetReversalMeta: direction === BANK_TX_DIRECTIONS.OUT && cleanVoucherNo ? {
        txId: alloc.txId || '',
        pcNo: cleanVoucherNo,
        sourceTabGid: alloc.sourceTabGid || bankTx?.sourceTabGid || pcDoc?.sourceTabGid || 0,
        sheetTab: alloc.sheetTab || bankTx?.sheetTab || pcDoc?.sheetTab || '',
        fundAccountGroup: alloc.fundAccountGroup || bankTx?.fundAccountGroup || pcDoc?.fundAccountGroup || alloc.accountGroup || '',
        txFingerprint,
        bankTxRef: alloc.txRef || bankTx?.bankTxRef || bankTx?.txRef || '',
        txDate: alloc.txDate || bankTx?.txDate || '',
        direction: BANK_TX_DIRECTIONS.OUT,
        amount: Math.max(0, Math.round(Number(bankTx?.amount ?? allocAmount) || 0))
      } : null
    };
  }, { fetcher });

  // Rollback Step 5 (Firestore-First, Idempotent Sheet-Second):
  // Read live cell & ONLY clear U/V (3 tabs) or AC/AD (TK PL) if currently matching exact pcNo!
  // On Sheets error -> tag pending_reversal_sync (Zero-Wipe).
  let sheetReversal = { ok: true, skipped: true, batchGetCalls: 0, batchUpdateCalls: 0 };
  const sheetId = resolveReconcile2027SheetId(env, config);
  const shouldSyncSheet = Boolean(
    txResult.sheetReversalMeta
    && body?.syncToSheet !== false
    && sheetId
    && (body?.syncToSheet === true || (String(env?.FB_SA_CLIENT_EMAIL || '').trim() && String(env?.FB_SA_PRIVATE_KEY || '').trim()))
  );
  if (shouldSyncSheet && txResult.sheetReversalMeta) {
    sheetReversal = await syncMatchedVoucherWritebacksToReconcile2027Sheet({
      env,
      sheetId,
      targets: [txResult.sheetReversalMeta],
      mode: 'reverse',
      fetcher
    });
    const nextSheetStatus = sheetReversal.ok ? 'reversal_synced' : 'pending_reversal_sync';
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocationId, {
        sheetWritebackStatus: nextSheetStatus,
        sheetReversalSyncedAt: sheetReversal.ok ? nowIso : '',
        sheetReversalError: sheetReversal.ok ? '' : String(sheetReversal.error || '')
      }, { updateMask: ['sheetWritebackStatus', 'sheetReversalSyncedAt', 'sheetReversalError'] });
      if (txResult.voucher?.voucherNo) {
        tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, txResult.voucher.voucherNo, {
          sheetWritebackStatus: nextSheetStatus
        }, { updateMask: ['sheetWritebackStatus'] });
      }
      if (txResult.transaction?.txId) {
        tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, txResult.transaction.txId, {
          sheetWritebackStatus: nextSheetStatus
        }, { updateMask: ['sheetWritebackStatus'] });
      }
    }, { fetcher }).catch(() => {});
    if (txResult.allocation) txResult.allocation.sheetWritebackStatus = nextSheetStatus;
    if (txResult.voucher) txResult.voucher.sheetWritebackStatus = nextSheetStatus;
    if (txResult.transaction) txResult.transaction.sheetWritebackStatus = nextSheetStatus;
  }

  return jsonResponse({
    ok: true,
    allocation: txResult.allocation,
    transaction: txResult.transaction,
    order: txResult.order,
    voucher: txResult.voucher,
    disbursementProposal: txResult.disbursementProposal,
    releasedDebitLock: txResult.releasedDebitLock,
    loyaltyReversal: txResult.loyaltyReversal,
    sheetReversal
  }, 200, corsHeaders);
}

async function handleResolveGraceOrder(env, saToken, actor, body, nowIso, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 48).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'MISSING_ORDER_CODE', message: 'Thieu ma don hang (orderCode).' }, 400, corsHeaders);
  }

  const decision = String(body?.decision || '').trim().toUpperCase();
  if (decision !== 'REVERSE_NOW' && decision !== 'KEEP_CREDITED') {
    return jsonResponse(
      { ok: false, error: 'INVALID_DECISION', message: 'decision bat buoc la REVERSE_NOW hoac KEEP_CREDITED.' },
      400,
      corsHeaders
    );
  }

  const reason = sanitizeOpsText(body?.reason || '', 400);
  if (reason.length < 3) {
    return jsonResponse(
      { ok: false, error: 'REASON_REQUIRED', message: 'Bat buoc nhap ly do xu ly an han (toi thieu 3 ky tu).' },
      400,
      corsHeaders
    );
  }

  const loyaltyCfg = decision === 'REVERSE_NOW'
    ? await loadLoyaltyConfig(env, saToken, fetcher)
    : { pointsPerRoomNight: 1, tiers: DEFAULT_TIERS };

  const txResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);
    const ordDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const ordMap = await tx.batchGet([ordDocName]);
    const ordSnap = ordMap.get(ordDocName);
    if (!ordSnap?.exists || !ordSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
    enforceOrderNotLocked(order);

    if (order.loyaltySyncState !== OPS_LOYALTY_STATES.REVERSAL_PENDING_REVIEW) {
      throw Object.assign(
        new Error('Don hang khong o trang thai REVERSAL_PENDING_REVIEW.'),
        { status: 409, code: 'ORDER_NOT_IN_GRACE_REVIEW' }
      );
    }

    const orderEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
    const nextOrder = { ...order };
    let loyaltyReversal = null;

    if (decision === 'REVERSE_NOW') {
      const curCycle = Math.max(1, Math.floor(Number(nextOrder.loyaltyCycle) || 1));
      const creditedNights = Math.max(0, Math.floor(Number(nextOrder.creditedRoomNights ?? getOrderRoomNights(nextOrder)) || 0));
      const revInfo = await resolveExactReversalPointsInTx(tx, env, {
        order: nextOrder,
        orderEnv,
        curCycle,
        creditedNights,
        loyaltyCfg
      });
      const pointsToReverse = revInfo.pointsToReverse;

      if (orderEnv === 'live' && isEligibleCtvUid(nextOrder.ctvUid)) {
        const revRes = await reverseCtvLoyaltyInTx(tx, env, {
          ctvUid: nextOrder.ctvUid,
          orderCode: nextOrder.orderCode,
          sourceCtvRequestId: nextOrder.sourceCtvRequestId || '',
          loyaltyCycle: curCycle,
          roomNights: creditedNights,
          pointsToReverse,
          tiers: loyaltyCfg.tiers,
          reason,
          actorEmail: actor.email,
          dataEnv: 'live'
        });
        loyaltyReversal = { ...revRes, pointsReversed: pointsToReverse, reversalSource: revInfo.source };
      } else {
        loyaltyReversal = { decision: 'REVERSE_NOW', pointsReversed: pointsToReverse, reversalSource: revInfo.source, pilotFirewallSkipped: orderEnv === 'pilot' };
      }

      nextOrder.loyaltyCycle = curCycle + 1;
      nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.NONE;
      nextOrder.creditedRoomNights = 0;
      nextOrder.loyaltyCreditedPoints = 0;
      nextOrder.graceUntilEpochSec = 0;
    } else {
      nextOrder.loyaltySyncState = OPS_LOYALTY_STATES.CREDITED;
      nextOrder.graceUntilEpochSec = 0;
    }

    nextOrder.graceResolvedAt = nowIso;
    nextOrder.graceResolvedBy = actor.email;
    nextOrder.graceResolution = decision;
    nextOrder.graceResolutionReason = reason;

    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'reconcile_resolve_grace',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: orderEnv,
      detail: {
        decision,
        reason,
        nextLoyaltySyncState: syncedOrder.loyaltySyncState,
        nextLoyaltyCycle: syncedOrder.loyaltyCycle
      }
    });

    tx.flush();
    return { order: syncedOrder, loyaltyReversal };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    order: txResult.order,
    decision,
    loyaltyReversal: txResult.loyaltyReversal
  }, 200, corsHeaders);
}

async function handleConfirmYellowCell(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders, waitUntil = null) {
  const preCheck = evaluateYellowCellConfirmation(body);
  if (!preCheck.ok) {
    return jsonResponse(
      {
        ok: false,
        error: preCheck.error,
        action: preCheck.action,
        sourceColumn: preCheck.sourceColumn,
        autoVatFromPaymentDate: false,
        autoSendToCustomer: false,
        capacity: preCheck.capacity || evaluateReconcile2027Capacity(0),
        message: preCheck.message
      },
      preCheck.status || 400,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const direction = normalizeDirection(body?.direction || BANK_TX_DIRECTIONS.IN);
  const amountVnd = preCheck.expectedAmountVnd;
  const txDateIso = sanitizeOpsText(body?.txDateIso || body?.txDate || body?.date || nowIso.slice(0, 10), 32).slice(0, 10);
  const bankAccountKey = sanitizeOpsText(
    body?.bankAccountKey || body?.bankAccount || (preCheck.sourceColumn === 'W' ? 'PHUONG_LINH_ACCOUNT' : 'COMPANY_ACCOUNT'),
    160
  );
  const txRefRaw = sanitizeOpsText(body?.txRefNormalized || body?.txRef || body?.bankTxRef || body?.txKey || '', 120);
  const txRefNormalized = normalizeReconcileTxRef(txRefRaw);
  const description = sanitizeOpsText(body?.description || body?.memo || '', 500);
  const yellowBankPayerName = sanitizeOpsText(
    body?.bankPayerName
      || body?.payerName
      || body?.remitterName
      || body?.partnerName
      || body?.counterpartyName
      || (preCheck.sourceColumn === RECONCILE_2027_SPEC.phuongLinhConfirmCol ? body?.colO : body?.colH)
      || '',
    160
  );
  const defaultAccGroup = preCheck.sourceColumn === RECONCILE_2027_SPEC.phuongLinhConfirmCol
    ? ACCOUNT_GROUPS.PERSONAL
    : ACCOUNT_GROUPS.COMPANY;
  const rawSourceGroup = body?.fundAccountGroup || body?.sourceGroup || body?.accountGroup || defaultAccGroup;
  const { accountGroup, fundAccountGroup, bit: accountGroupBit } = resolveAccountGroupBit(rawSourceGroup);
  const rawCategory30 = body?.category30 ?? body?.category ?? '';
  const directorParty = sanitizeOpsText(body?.directorParty || '', 120);
  const reserveFundCode = normalizeReserveFundCode(body?.reserveFundCode || '', { allowDynamic: true });
  const rawYellowCell = String(
    body?.yellowCellValue ?? body?.cellValue ?? body?.allocationCell ?? body?.confirmedAllocationCell ?? body?.colL ?? body?.colW ?? body?.orderCode ?? ''
  ).trim();
  const rebindConfirmedCode = body?.rebindConfirmedCode === true || body?.forceRebind === true || body?.replacePreviousCode === true;
  const clearConfirmedCode = body?.clearConfirmedCode === true;

  let catValidation = null;
  if (rawCategory30 && !clearConfirmedCode) {
    catValidation = validateReconcile2027CategoryDirection(rawCategory30, direction);
    if (!catValidation.ok) {
      return jsonResponse({
        ok: false,
        error: catValidation.errorCode,
        action: 'REJECT_INVALID_CATEGORY_DIRECTION',
        sourceColumn: preCheck.sourceColumn,
        rowColorState: 'red',
        autoVatFromPaymentDate: false,
        autoSendToCustomer: false,
        capacity: preCheck.capacity,
        message: `Muc Thu/Chi khong hop le hoac sai chieu (${catValidation.errorCode}).`
      }, 400, corsHeaders);
    }
  }

  const directorException = evaluateDirectorBookingReceiptException({
    accountGroup: fundAccountGroup,
    category30: rawCategory30,
    directorParty,
    confirmedCodeCell: rawYellowCell || preCheck.allocations.map((a) => a.orderCode).join('\n'),
    direction,
    amountVnd
  });

  if (
    !clearConfirmedCode
    && catValidation?.category?.isDirectorDebt
    && fundAccountGroup === 'OTHER_SOURCE'
    && direction === BANK_TX_DIRECTIONS.IN
    && preCheck.allocations.length > 0
    && !directorException.directorParty
  ) {
    return jsonResponse({
      ok: false,
      error: 'MISSING_DIRECTOR_PARTY',
      action: 'REJECT_MISSING_DIRECTOR_PARTY',
      sourceColumn: preCheck.sourceColumn,
      rowColorState: 'red',
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      capacity: preCheck.capacity,
      message: 'Ngoai le 21.5 bat buoc chon Doi tuong Cong no Giam doc (cot AI).'
    }, 400, corsHeaders);
  }

  if (preCheck.holdPending) {
    return jsonResponse({
      ok: true,
      dataEnv: targetEnv,
      action: 'HOLD_PENDING',
      holdPending: true,
      reopenedExisting: false,
      reason: preCheck.reason,
      sourceColumn: preCheck.sourceColumn,
      allocatedTotalVnd: preCheck.allocatedTotalVnd,
      expectedAmountVnd: preCheck.expectedAmountVnd,
      isPartialSurplus: false,
      surplusAmount: 0,
      diffVnd: preCheck.diffVnd,
      rowColorState: preCheck.rowColorState || 'red',
      voucherNo: '',
      voucherNos: [],
      createdVouchers: [],
      allocations: [],
      orders: [],
      partialWrites: 0,
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      capacity: preCheck.capacity,
      message: preCheck.message
    }, 200, corsHeaders);
  }

  const reconcileIdemKey = await computeReconcile2027L1KeyAsync({
    bankAccountKey,
    txRefNormalized: txRefNormalized || `YELLOW_${preCheck.sourceColumn}_${txDateIso}_${amountVnd}`,
    txDateIso,
    direction,
    amountVnd
  });
  const legacyL1Key = direction === BANK_TX_DIRECTIONS.IN && txRefNormalized
    ? await computeReconcileIdempotencyKeyAsync({
        bankAccountKey,
        txRefNormalized,
        txDateIso,
        amountVnd
      })
    : '';

  const cfgPrefixPt = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT');
  const cfgPrefixPc = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPc, 'PC');
  const voucherPrefixForDir = direction === BANK_TX_DIRECTIONS.OUT ? cfgPrefixPc : cfgPrefixPt;
  const l1LockDocId = cleanOpsDocId(`rec_l1_${targetEnv}_${reconcileIdemKey}`, 120);
  const legacyLockDocId = legacyL1Key ? cleanOpsDocId(`rec_pt_${targetEnv}_${legacyL1Key}`, 120) : '';
  const recLockDocId = cleanOpsDocId(`${targetEnv}_${reconcileIdemKey}`, 120);
  const canonicalTxLockId = txRefNormalized
    ? buildCanonicalTxLockId(fundAccountGroup || bankAccountKey || 'COMPANY_BANK', txRefNormalized, targetEnv)
    : '';
  const qrWebhookLockKey = txRefNormalized ? buildQrBankEventLockKey(bankAccountKey, txRefNormalized) : '';

  const yellowUniqueOrderCodes = Array.from(new Set(preCheck.allocations.map((a) => a.orderCode)));
  const yellowPreflightPtcsByOrder = new Map();
  if (direction === BANK_TX_DIRECTIONS.IN && yellowUniqueOrderCodes.length > 0 && !clearConfirmedCode && preCheck.action !== 'REDUCE_DIRECTOR_DEBT') {
    const qRes = await fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.VOUCHERS_CASH,
      { fieldPath: 'orderCode', op: 'IN', values: yellowUniqueOrderCodes, limit: 100, fallbackToBounded: true, maxFallbackDocs: 600 },
      fetcher
    ).catch(() => ({ docs: [] }));
    for (const row of (qRes?.docs || [])) {
      const v = { ...(row?.data || {}), voucherNo: String(row?.data?.voucherNo || row?.id || '').trim().toUpperCase() };
      const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
      if (vEnv !== targetEnv) continue;
      const vt = String(v.voucherType || '').trim().toUpperCase();
      if (vt !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT && !v.voucherNo.startsWith('PTC')) continue;
      if (String(v.status || 'pending').trim().toLowerCase() !== 'pending') continue;
      const oc = String(v.orderCode || '').trim().toUpperCase();
      if (!oc) continue;
      if (!yellowPreflightPtcsByOrder.has(oc)) yellowPreflightPtcsByOrder.set(oc, []);
      yellowPreflightPtcsByOrder.get(oc).push({ ...v, voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT });
    }
  }

  const txResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);

    // Enforce closed-period lock against ops_operating_closures BEFORE any write
    await assertPeriodNotClosedInTx(tx, env, targetEnv, txDateIso);

    const uniqueOrderCodes = Array.from(new Set(preCheck.allocations.map((a) => a.orderCode)));
    const readNames = [
      fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, l1LockDocId),
      fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, recLockDocId),
      ...uniqueOrderCodes.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c)),
      fsDocName(env, OPS_COLLECTIONS.COUNTERS, `${targetEnv}_GD`),
      fsDocName(env, OPS_COLLECTIONS.COUNTERS, `${targetEnv}_${voucherPrefixForDir}`),
      fsDocName(env, OPS_COLLECTIONS.COUNTERS, `${targetEnv}_PTC`)
    ];
    if (legacyLockDocId) {
      readNames.push(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, legacyLockDocId));
    }
    if (canonicalTxLockId && canonicalTxLockId !== recLockDocId) {
      readNames.push(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, canonicalTxLockId));
    }
    if (qrWebhookLockKey) {
      readNames.push(fsDocName(env, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, qrWebhookLockKey));
    }

    const snapMap = await tx.batchGet(readNames);
    const l1Snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, l1LockDocId));
    const recLockSnap = snapMap.get(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, recLockDocId));
    const canonicalLockSnap = (canonicalTxLockId && canonicalTxLockId !== recLockDocId)
      ? snapMap.get(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, canonicalTxLockId))
      : null;
    const qrWebhookSnap = qrWebhookLockKey
      ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, qrWebhookLockKey))
      : null;
    const legacySnap = legacyLockDocId
      ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, legacyLockDocId))
      : null;

    const existingLock = (l1Snap?.exists && l1Snap.data)
      ? l1Snap.data
      : ((canonicalLockSnap?.exists && canonicalLockSnap.data && canonicalLockSnap.data.voucherType !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT)
          ? canonicalLockSnap.data
          : ((recLockSnap?.exists && recLockSnap.data)
              ? recLockSnap.data
              : ((qrWebhookSnap?.exists && qrWebhookSnap.data && !rebindConfirmedCode && !clearConfirmedCode)
                  ? { ...qrWebhookSnap.data, duplicateSource: 'QR_WEBHOOK_LOCK' }
                  : ((legacySnap?.exists && legacySnap.data) ? legacySnap.data : null))));
    const existingLockDocId = (l1Snap?.exists && l1Snap.data) ? l1LockDocId : legacyLockDocId;

    if (existingLock && !rebindConfirmedCode && !clearConfirmedCode) {
      const existingVoucherNos = Array.isArray(existingLock.voucherNos) && existingLock.voucherNos.length
        ? existingLock.voucherNos
        : (existingLock.voucherNo ? [existingLock.voucherNo] : []);
      tx.flush();
      return {
        action: 'REOPEN_EXISTING',
        holdPending: false,
        reopenedExisting: true,
        reason: 'L1_IDEMPOTENCY_REOPEN',
        reconcileIdemKey,
        txId: String(existingLock.txId || ''),
        voucherNo: existingVoucherNos[0] || '',
        voucherNos: existingVoucherNos,
        createdVouchers: [],
        allocations: [],
        orders: [],
        partialWrites: 0,
        preservedPriorReceipts: true,
        message: 'Giao dich da co Phieu thu truoc do — mo lai phieu cu theo khoa L1, khong tao trung.'
      };
    }

    if (clearConfirmedCode && !existingLock) {
      tx.flush();
      return {
        action: 'NOTHING_TO_CLEAR',
        holdPending: false,
        reopenedExisting: false,
        reversedBeforeRebind: false,
        reason: 'NO_PRIOR_CONFIRMED_LOCK',
        reconcileIdemKey,
        txId: '',
        voucherNo: '',
        voucherNos: [],
        voidedVoucherNos: [],
        createdVouchers: [],
        allocations: [],
        orders: [],
        partialWrites: 0,
        rowColorState: 'white',
        message: 'Khong co ma xac nhan truoc do de xoa dao.'
      };
    }

    // Reversal-before-rebind: atomically void prior vouchers, reverse prior allocations & prior orders BEFORE new issuance
    const voidedVoucherNos = [];
    const reversedAllocationIds = [];
    const reversedOrderState = new Map();
    let reversedDirectorDebtEntry = null;
    const rebindReason = sanitizeOpsText(
      body?.reason || 'Dao phieu cu truoc khi doi/xoa ma xac nhan (Reversal-before-rebind)',
      300
    );

    if (existingLock && (rebindConfirmedCode || clearConfirmedCode)) {
      const priorVoucherNos = Array.isArray(existingLock.voucherNos) && existingLock.voucherNos.length
        ? existingLock.voucherNos
        : (existingLock.voucherNo ? [existingLock.voucherNo] : []);
      const priorAllocIds = Array.isArray(existingLock.allocationIds) ? existingLock.allocationIds : [];
      const priorOrderCodes = Array.isArray(existingLock.orderCodes) ? existingLock.orderCodes : [];
      const priorSurplusNo = String(existingLock.surplusPendingVoucherNo || '').trim();
      const priorDirectorEntryId = String(existingLock.directorDebtEntryId || '').trim();
      const priorTxId = String(existingLock.txId || '').trim();

      const priorReads = [
        ...priorVoucherNos.map((no) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, no)),
        ...priorAllocIds.map((id) => fsDocName(env, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, id)),
        ...priorOrderCodes.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c))
      ];
      if (priorSurplusNo) priorReads.push(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, priorSurplusNo));
      if (priorDirectorEntryId) priorReads.push(fsDocName(env, OPS_COLLECTIONS.FUND_LEDGERS, priorDirectorEntryId));
      if (priorTxId) priorReads.push(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, priorTxId));

      const priorMap = priorReads.length ? await tx.batchGet(priorReads) : new Map();

      // Load prior orders into reversedOrderState
      const priorOrdersArr = [];
      for (const c of priorOrderCodes) {
        const s = priorMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c)) || snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
        if (s?.exists && s.data) {
          const cloned = { ...s.data, orderCode: s.data.orderCode || c };
          enforceOrderNotLocked(cloned);
          reversedOrderState.set(c, cloned);
          priorOrdersArr.push(cloned);
        }
      }
      const priorIdxNames = collectOrderIndexDocNames(env, priorOrdersArr);
      if (priorIdxNames.length) await tx.batchGet(priorIdxNames);

      // Void all prior vouchers
      const amountByOrderFromVouchers = new Map();
      for (const vNo of priorVoucherNos) {
        const vSnap = priorMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, vNo));
        if (vSnap?.exists && vSnap.data && String(vSnap.data.status || '').toLowerCase() !== 'voided') {
          const vd = vSnap.data;
          if (vd.orderCode && Number(vd.amount) > 0) {
            const oc = String(vd.orderCode).toUpperCase();
            amountByOrderFromVouchers.set(oc, (amountByOrderFromVouchers.get(oc) || 0) + Math.round(Number(vd.amount)));
          }
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, vNo, {
            ...vd,
            status: 'voided',
            voidReason: rebindReason,
            voidedBy: actor.email,
            voidedAt: nowIso,
            reversedBeforeRebind: true,
            updatedAt: nowIso
          });
          voidedVoucherNos.push(vNo);
        }
      }

      if (priorSurplusNo) {
        const spSnap = priorMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, priorSurplusNo));
        if (spSnap?.exists && spSnap.data && String(spSnap.data.status || '').toLowerCase() !== 'voided') {
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, priorSurplusNo, {
            ...spSnap.data,
            status: 'voided',
            voidReason: rebindReason,
            voidedBy: actor.email,
            voidedAt: nowIso,
            reversedBeforeRebind: true,
            updatedAt: nowIso
          });
          voidedVoucherNos.push(priorSurplusNo);
        }
      }

      // Reverse prior allocations & accumulate order reversal amounts
      const orderReversalDeltas = new Map();
      const priorDir = normalizeDirection(existingLock.direction || direction);
      if (priorAllocIds.length > 0) {
        for (const aId of priorAllocIds) {
          const aSnap = priorMap.get(fsDocName(env, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, aId));
          if (!aSnap?.exists || !aSnap.data) continue;
          const ad = aSnap.data;
          if (ad.status === ALLOCATION_STATUSES.REVERSED) continue;
          tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, aId, {
            ...ad,
            status: ALLOCATION_STATUSES.REVERSED,
            reversalReason: rebindReason,
            reversedBy: actor.email,
            reversedAt: nowIso,
            updatedAt: nowIso
          });
          reversedAllocationIds.push(aId);
          const oc = String(ad.orderCode || '').toUpperCase();
          if (oc && Number(ad.amount) > 0) {
            orderReversalDeltas.set(oc, (orderReversalDeltas.get(oc) || 0) + Math.round(Number(ad.amount)));
          }
        }
      } else if (Array.isArray(existingLock.orderAmounts) && existingLock.orderAmounts.length > 0) {
        for (const oa of existingLock.orderAmounts) {
          const oc = String(oa?.orderCode || '').toUpperCase();
          const amt = Math.round(Number(oa?.amount) || 0);
          if (oc && amt > 0) orderReversalDeltas.set(oc, (orderReversalDeltas.get(oc) || 0) + amt);
        }
      } else {
        for (const [oc, amt] of amountByOrderFromVouchers.entries()) {
          orderReversalDeltas.set(oc, amt);
        }
      }

      for (const [oc, revAmt] of orderReversalDeltas.entries()) {
        const curO = reversedOrderState.get(oc);
        if (!curO || revAmt <= 0) continue;
        const nextO = { ...curO };
        if (priorDir === BANK_TX_DIRECTIONS.IN) {
          const totalRec = Math.max(0, Math.round(Number(curO.totalReceivable) || 0));
          const nextRec = Math.max(0, Math.round(Number(curO.actualReceived) || 0) - revAmt);
          const refPaid = Math.max(0, Math.round(Number(curO.customerRefundPaid) || 0));
          const netRec = Math.max(0, nextRec - refPaid);
          nextO.actualReceived = nextRec;
          nextO.netCustomerReceived = netRec;
          nextO.remainingReceivable = Math.max(0, totalRec - netRec);
          nextO.customerRefundRequired = Math.max(0, nextRec - totalRec);
          nextO.customerRefundRemaining = Math.max(0, netRec - totalRec);
          let nextEvs = Array.isArray(nextO.crmCashEvents) ? nextO.crmCashEvents : [];
          for (const voidId of [...reversedAllocationIds, ...voidedVoucherNos]) {
            nextEvs = appendCrmCashEvent(nextEvs, { id: voidId, type: 'RECEIPT', date: nowIso, amountVnd: 0, voided: true });
          }
          nextO.crmCashEvents = nextEvs;
          if (nextO.status === OPS_ITEM_STATUSES.COMPLETED && netRec < totalRec) {
            nextO.status = OPS_ITEM_STATUSES.CONFIRMED;
          }
        } else {
          nextO.actualPaid = Math.max(0, Math.round(Number(curO.actualPaid) || 0) - revAmt);
        }
        const syncedRev = await syncOrderAndIndexInTx(tx, env, nextO);
        reversedOrderState.set(oc, syncedRev);
      }

      // Reverse prior director debt ledger entry if one was written
      if (priorDirectorEntryId) {
        const ddSnap = priorMap.get(fsDocName(env, OPS_COLLECTIONS.FUND_LEDGERS, priorDirectorEntryId));
        if (ddSnap?.exists && ddSnap.data) {
          const oldDd = ddSnap.data;
          const revEntryId = cleanOpsDocId(`DDEB_REV_${priorDirectorEntryId}_${Date.now()}`, 96);
          reversedDirectorDebtEntry = {
            ...oldDd,
            ledgerEntryId: revEntryId,
            signedDelta: -Math.round(Number(oldDd.signedDelta) || 0),
            isReversal: true,
            reversesEntryId: priorDirectorEntryId,
            entrySubType: 'REVERSAL_BEFORE_REBIND',
            note: rebindReason,
            createdBy: actor.email,
            createdByName: actor.name,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          tx.set(OPS_COLLECTIONS.FUND_LEDGERS, revEntryId, reversedDirectorDebtEntry);
        }
      }

      if (clearConfirmedCode) {
        if (priorTxId) {
          const btSnap = priorMap.get(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, priorTxId));
          if (btSnap?.exists && btSnap.data) {
            tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, priorTxId, {
              ...btSnap.data,
              allocatedAmount: 0,
              remainingAmount: Math.max(0, Math.round(Number(btSnap.data.amount) || amountVnd)),
              surplusPendingAmount: 0,
              surplusPendingVoucherNo: '',
              orderCode: '',
              allocatedOrderCodes: [],
              linkedVoucherNo: '',
              linkedVoucherNos: [],
              rowColorState: 'white',
              status: 'unallocated',
              updatedAt: nowIso
            });
          }
        }
        if (existingLockDocId) {
          tx.delete(OPS_COLLECTIONS.IDEMPOTENCY, existingLockDocId);
        }
        tx.delete(RECONCILE_2027_LOCK_COLLECTION, recLockDocId);
        appendOpsAuditInTx(tx, {
          actor,
          action: 'reconcile_clear_confirmed_code',
          entityType: 'reconcile_2027',
          entityId: priorTxId || l1LockDocId,
          dataEnv: targetEnv,
          detail: {
            reconcileIdemKey,
            voidedVoucherNos,
            reversedAllocationIds,
            reversedOrderCodes: Array.from(reversedOrderState.keys()),
            reason: rebindReason
          }
        });
        tx.flush();
        return {
          action: 'REVERSED_CLEARED',
          holdPending: false,
          reopenedExisting: false,
          reversedBeforeRebind: true,
          reason: '',
          reconcileIdemKey,
          txId: priorTxId,
          voucherNo: '',
          voucherNos: [],
          voidedVoucherNos,
          reversedAllocationIds,
          createdVouchers: [],
          allocations: [],
          orders: Array.from(reversedOrderState.values()),
          reversedDirectorDebtEntry,
          partialWrites: 0,
          rowColorState: 'white',
          message: `Da dao ${voidedVoucherNos.length} phieu cu (${voidedVoucherNos.join(', ')}) va xoa ma xac nhan sach se.`
        };
      }
    }

    // Exception 21.5 Case B: Director remits back to COMPANY_BANK -> ONLY reduce director debt (NEVER double-credit booking!)
    if (preCheck.action === 'REDUCE_DIRECTOR_DEBT' || directorException.reduceDirectorDebt === true) {
      const gdCodes = await allocateCounterBatchInTx(tx, env, targetEnv, 'GD', 1, { defaultStart: 1, padWidth: 4 });
      const gdCode = gdCodes[0];
      const debtEntryId = cleanOpsDocId(`DDEB_${gdCode}`, 96);
      const directorDebtEntry = {
        ledgerEntryId: debtEntryId,
        dataEnv: targetEnv,
        ledgerType: 'DIRECTOR_DEBT',
        fundKey: 'CONG_NO_GIAM_DOC',
        fundLabel: 'Công nợ Giám đốc',
        directorParty: directorException.directorParty || directorParty || '',
        direction: BANK_TX_DIRECTIONS.OUT,
        movementKind: 'PRINCIPAL',
        debtEffect: 'REDUCE_DIRECTOR_DEBT',
        entrySubType: 'DIRECTOR_REMIT_TO_COMPANY_BANK',
        amount: amountVnd,
        principalAmount: amountVnd,
        interestAmount: 0,
        signedDelta: -amountVnd,
        accountGroup,
        fundAccountGroup,
        txId: gdCode,
        orderCode: '',
        orderCodes: [],
        entryDate: txDateIso,
        note: description || 'Giam doc chuyen tra tien ve TK Cong ty (chi giam cong no Giam doc, khong ghi trung phieu thu don hang)',
        createdBy: actor.email,
        createdByName: actor.name,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.FUND_LEDGERS, debtEntryId, directorDebtEntry);

      const bankTxDoc = {
        txId: gdCode,
        canonicalTxCode: gdCode,
        dataEnv: targetEnv,
        direction,
        amount: amountVnd,
        allocatedAmount: amountVnd,
        remainingAmount: 0,
        status: 'allocated',
        rowColorState: 'green',
        accountGroup,
        fundAccountGroup,
        category30Id: 'CONG_NO_GIAM_DOC',
        category30Label: 'Công nợ Giám đốc',
        directorParty: directorException.directorParty || directorParty || '',
        bankAccount: bankAccountKey,
        txRef: txRefNormalized,
        txDate: txDateIso,
        description,
        sourceType: 'reconcile_2027_yellow_cell',
        sourceConfirmColumn: preCheck.sourceColumn,
        reconcileIdemKey,
        orderCode: '',
        allocatedOrderCodes: [],
        linkedVoucherNo: '',
        linkedVoucherNos: [],
        directorDebtEntryId: debtEntryId,
        bookingCredited: false,
        autoVatFromPaymentDate: false,
        autoSendToCustomer: false,
        importedBy: actor.email,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, bankTxDoc);

      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, l1LockDocId, {
        idempotencyKey: l1LockDocId,
        reconcileIdemKey,
        action: 'REDUCE_DIRECTOR_DEBT',
        dataEnv: targetEnv,
        sourceConfirmColumn: preCheck.sourceColumn,
        bankAccountKey,
        txRefNormalized,
        txDateIso,
        direction,
        amountVnd,
        txId: gdCode,
        voucherNo: '',
        voucherNos: [],
        allocationIds: [],
        orderCodes: [],
        directorDebtEntryId: debtEntryId,
        bookingCredited: false,
        createdBy: actor.email,
        createdAt: nowIso
      });

      appendOpsAuditInTx(tx, {
        actor,
        action: 'reconcile_director_debt_repayment',
        entityType: 'director_debt',
        entityId: debtEntryId,
        dataEnv: targetEnv,
        detail: {
          txId: gdCode,
          reconcileIdemKey,
          directorParty: directorDebtEntry.directorParty,
          amountVnd,
          signedDelta: -amountVnd,
          bookingCredited: false
        }
      });

      tx.flush();
      return {
        action: 'REDUCE_DIRECTOR_DEBT',
        holdPending: false,
        reopenedExisting: false,
        reversedBeforeRebind: voidedVoucherNos.length > 0,
        bookingCredited: false,
        reason: 'DIRECTOR_REMIT_TO_COMPANY_BANK',
        reconcileIdemKey,
        txId: gdCode,
        voucherNo: '',
        voucherNos: [],
        voidedVoucherNos,
        createdVouchers: [],
        allocations: [],
        orders: Array.from(reversedOrderState.values()),
        directorDebtEntry,
        directorDebtDelta: -amountVnd,
        rowColorState: 'green',
        partialWrites: 0,
        preservedPriorReceipts: true,
        message: 'Da ghi giam Cong no Giam doc khi chuyen tra ve TK Cong ty (khong ghi trung phieu thu don hang).'
      };
    }

    // Atomic all-or-nothing validation across ALL split lines before ANY write
    const existingOrders = [];
    const evalOrders = new Map();
    const writeOrders = new Map();
    for (const code of uniqueOrderCodes) {
      const preRev = reversedOrderState.get(code);
      if (preRev) {
        existingOrders.push({ ...preRev });
        evalOrders.set(code, { ...preRev });
        writeOrders.set(code, { ...preRev });
        continue;
      }
      const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, code));
      if (snap?.exists && snap.data) {
        const cloned = { ...snap.data, orderCode: snap.data.orderCode || code };
        existingOrders.push(cloned);
        evalOrders.set(code, { ...cloned });
        writeOrders.set(code, { ...cloned });
      }
    }

    for (const line of preCheck.allocations) {
      const ord = evalOrders.get(line.orderCode);
      if (!ord || ord.isDeleted === true || ord.status === 'deleted') {
        tx.flush();
        return {
          action: 'HOLD_PENDING',
          holdPending: true,
          reopenedExisting: false,
          reason: 'ORDER_NOT_FOUND',
          failedOrderCode: line.orderCode,
          reconcileIdemKey,
          txId: '',
          voucherNo: '',
          voucherNos: [],
          createdVouchers: [],
          allocations: [],
          orders: [],
          partialWrites: 0,
          rowColorState: 'red',
          message: `Khong tim thay ma don ${line.orderCode} — giu trang thai cho doi soat, 0 ghi nua chung.`
        };
      }
      if (ord.status === OPS_ITEM_STATUSES.CANCELLED) {
        tx.flush();
        return {
          action: 'HOLD_PENDING',
          holdPending: true,
          reopenedExisting: false,
          reason: 'ORDER_NOT_ELIGIBLE',
          failedOrderCode: line.orderCode,
          reconcileIdemKey,
          txId: '',
          voucherNo: '',
          voucherNos: [],
          createdVouchers: [],
          allocations: [],
          orders: [],
          partialWrites: 0,
          rowColorState: 'red',
          message: `Don ${line.orderCode} da huy — giu trang thai cho doi soat, 0 ghi nua chung.`
        };
      }
      if ((ord.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
        tx.flush();
        return {
          action: 'HOLD_PENDING',
          holdPending: true,
          reopenedExisting: false,
          reason: 'DATA_ENV_MISMATCH',
          failedOrderCode: line.orderCode,
          reconcileIdemKey,
          txId: '',
          voucherNo: '',
          voucherNos: [],
          createdVouchers: [],
          allocations: [],
          orders: [],
          partialWrites: 0,
          rowColorState: 'red',
          message: `Don ${line.orderCode} khong thuoc moi truong ${targetEnv} — giu trang thai cho doi soat.`
        };
      }
      if (ord.isLocked === true) {
        tx.flush();
        return {
          action: 'HOLD_PENDING',
          holdPending: true,
          reopenedExisting: false,
          reason: 'ORDER_LOCKED',
          failedOrderCode: line.orderCode,
          reconcileIdemKey,
          txId: '',
          voucherNo: '',
          voucherNos: [],
          createdVouchers: [],
          allocations: [],
          orders: [],
          partialWrites: 0,
          rowColorState: 'red',
          message: `Don ${line.orderCode} da khoa — giu trang thai cho doi soat, 0 ghi nua chung.`
        };
      }

      if (direction === BANK_TX_DIRECTIONS.IN) {
        const evalRes = evaluatePendingReceiptAction({ order: ord, amountVnd: line.amountVnd });
        if (evalRes.action !== 'ISSUE_RECEIPT') {
          const isSingleExceed = preCheck.singleCodeImplicit === true && (evalRes.reason === 'OVERPAID_OR_MISMATCH');
          tx.flush();
          return {
            action: 'HOLD_PENDING',
            holdPending: true,
            reopenedExisting: false,
            reason: isSingleExceed ? 'SINGLE_CODE_EXCEEDS_REMAINING' : (evalRes.reason || 'OVERPAID_OR_MISMATCH'),
            failedOrderCode: line.orderCode,
            reconcileIdemKey,
            txId: '',
            voucherNo: '',
            voucherNos: [],
            createdVouchers: [],
            allocations: [],
            orders: [],
            partialWrites: 0,
            rowColorState: 'red',
            message: isSingleExceed
              ? `Giao dịch 1 mã đơn ${line.orderCode} (${line.amountVnd.toLocaleString('vi-VN')}đ) vượt số còn phải thu (${(evalRes.remainingBefore || 0).toLocaleString('vi-VN')}đ) — chặn cứng, không tự đổi tiền và không lập phiếu.`
              : (evalRes.message || `Phan bo don ${line.orderCode} vuot con phai thu — giu cho doi soat.`)
          };
        }
        // Pilot Bug B Hybrid Lock + Lazy Pre-flight Hydration Guard on yellow-cell confirmation
        const confirmIndependent = body?.confirmIndependentInstallment === true;
        const independentReason = sanitizeOpsText(body?.independentInstallmentReason || body?.reason || '', 400);
        const yellowPtcHydration = buildOrderActivePtcHydration(ord, yellowPreflightPtcsByOrder.get(line.orderCode) || []);
        if (yellowPtcHydration.activePendingPtcNos.length > 0) {
          const yPtcNames = yellowPtcHydration.activePendingPtcNos.map((no) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, no));
          const yPtcMap = await tx.batchGet(yPtcNames);
          const yFreshDocs = [];
          for (const no of yellowPtcHydration.activePendingPtcNos) {
            const s = yPtcMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, no));
            if (s?.exists && s.data) {
              const rawSt = String(s.data.status || 'pending').trim().toLowerCase();
              const normSt = rawSt === 'approved' ? 'converted' : rawSt;
              yFreshDocs.push({ ...s.data, voucherNo: s.data.voucherNo || no, status: normSt });
            } else {
              yFreshDocs.push({ voucherNo: no, voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT, status: 'deleted' });
            }
          }
          const postY = buildOrderActivePtcHydration(ord, yFreshDocs);
          const matchingY = postY.activeRecords.filter((p) => {
            const pEnv = p.dataEnv === 'live' ? 'live' : 'pilot';
            if (pEnv !== targetEnv) return false;
            if (String(p.status || 'pending').trim().toLowerCase() !== 'pending') return false;
            const pendingAmt = p.remainingAmount !== undefined && p.remainingAmount !== null
              ? Math.max(0, Math.round(Number(p.remainingAmount) || 0))
              : Math.max(0, Math.round(Number(p.amount) || 0));
            return pendingAmt === line.amountVnd;
          });
          if (matchingY.length > 0 && !(confirmIndependent && independentReason.length >= 3)) {
            const matchingNos = matchingY.map((p) => String(p.voucherNo || '').trim().toUpperCase()).filter(Boolean);
            throw Object.assign(
              new Error(`Đơn ${line.orderCode} đang có Phiếu thu chờ (${matchingNos.join(', ')}) cùng số tiền ${line.amountVnd}đ. Vui lòng chuyển đổi từ PTC hoặc xác nhận thu độc lập đợt 2 kèm lý do.`),
              {
                status: 409,
                code: 'PENDING_PTC_DUPLICATE_GUARD',
                payload: {
                  orderCode: line.orderCode,
                  requestedAmount: line.amountVnd,
                  pendingPtcNos: matchingNos,
                  allActivePendingPtcNos: postY.activePendingPtcNos,
                  requiresIndependentConfirmation: true
                }
              }
            );
          }
        }
        ord.actualReceived = Math.max(0, Math.round(Number(ord.actualReceived) || 0)) + line.amountVnd;
        ord.remainingReceivable = evalRes.remainingAfter;
      } else {
        const totalPay = Math.max(0, Math.round(Number(ord.totalPayable ?? ord.totalNet) || 0));
        const actualPaidBefore = Math.max(0, Math.round(Number(ord.actualPaid) || 0));
        const remainingPayable = ord.remainingPayable !== undefined && ord.remainingPayable !== null
          ? Math.max(0, Math.round(Number(ord.remainingPayable) || 0))
          : Math.max(0, totalPay - actualPaidBefore);
        if (preCheck.singleCodeImplicit === true && totalPay > 0 && line.amountVnd > remainingPayable) {
          tx.flush();
          return {
            action: 'HOLD_PENDING',
            holdPending: true,
            reopenedExisting: false,
            reason: 'SINGLE_CODE_EXCEEDS_REMAINING',
            failedOrderCode: line.orderCode,
            reconcileIdemKey,
            txId: '',
            voucherNo: '',
            voucherNos: [],
            createdVouchers: [],
            allocations: [],
            orders: [],
            partialWrites: 0,
            rowColorState: 'red',
            message: `Giao dịch 1 mã đơn ${line.orderCode} (${line.amountVnd.toLocaleString('vi-VN')}đ) vượt số còn phải chi (${remainingPayable.toLocaleString('vi-VN')}đ) — chặn cứng, không tự đổi tiền và không lập phiếu.`
          };
        }
        ord.actualPaid = actualPaidBefore + line.amountVnd;
        if (totalPay > 0) ord.remainingPayable = Math.max(0, totalPay - ord.actualPaid);
      }
    }

    // All split lines validated -> commit atomically in 1 transaction
    const idxNames = collectOrderIndexDocNames(env, existingOrders);
    if (idxNames.length) await tx.batchGet(idxNames);

    const gdCodes = await allocateCounterBatchInTx(tx, env, targetEnv, 'GD', 1, { defaultStart: 1, padWidth: 4 });
    const voucherCodes = direction === BANK_TX_DIRECTIONS.OUT
      ? await allocateCanonicalPcBatchInTx(tx, env, targetEnv, voucherPrefixForDir, preCheck.allocations.length)
      : await allocateCounterBatchInTx(tx, env, targetEnv, voucherPrefixForDir, preCheck.allocations.length, { defaultStart: 1001 });
    const gdCode = gdCodes[0];
    const stamp = Date.now();
    const createdVouchers = [];
    const allocations = [];
    const allocationIds = [];
    const orderAmounts = [];
    const receiptNotifPayloads = [];
    const updatedOrdersMap = new Map(reversedOrderState);
    const allocatedOrderCodes = [];

    for (let k = 0; k < preCheck.allocations.length; k++) {
      const line = preCheck.allocations[k];
      const vNo = voucherCodes[k];
      allocatedOrderCodes.push(line.orderCode);
      orderAmounts.push({ orderCode: line.orderCode, amount: line.amountVnd });

      const curOrder = writeOrders.get(line.orderCode);
      const totalRec = Math.max(0, Math.round(Number(curOrder.totalReceivable) || 0));
      const actualReceivedBefore = Math.max(0, Math.round(Number(curOrder.actualReceived) || 0));
      const refundPaid = Math.max(0, Math.round(Number(curOrder.customerRefundPaid) || 0));
      const actualReceivedAfter = direction === BANK_TX_DIRECTIONS.IN
        ? actualReceivedBefore + line.amountVnd
        : actualReceivedBefore;
      const netRecAfter = Math.max(0, actualReceivedAfter - refundPaid);
      const remainingReceivableAfter = Math.max(0, totalRec - netRecAfter);
      const customerRefundRequired = Math.max(0, actualReceivedAfter - totalRec);
      const customerRefundRemaining = Math.max(0, netRecAfter - totalRec);

      const allocId = cleanOpsDocId(`alloc_${gdCode}_${line.orderCode}_${stamp}_${k}`, 120);
      allocationIds.push(allocId);
      const allocDoc = {
        allocationId: allocId,
        txId: gdCode,
        voucherNo: vNo,
        orderCode: line.orderCode,
        dataEnv: targetEnv,
        direction,
        amount: line.amountVnd,
        status: ALLOCATION_STATUSES.ACTIVE,
        accountGroup,
        fundAccountGroup,
        bankAccount: bankAccountKey,
        txRef: txRefNormalized,
        txDate: txDateIso,
        sourceType: 'reconcile_2027_yellow_cell',
        sourceConfirmColumn: preCheck.sourceColumn,
        reconcileIdemKey,
        note: description || `Tu dong lap phieu tu o vang ${preCheck.sourceColumn} (Doi soat 2027)`,
        allocatedBy: actor.email,
        allocatedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, allocDoc);
      allocations.push(allocDoc);

      const realBankPayer = yellowBankPayerName;
      const payerName = realBankPayer || sanitizeOpsText(curOrder.guestRepName || curOrder.ctvName || '', 160);
      const isOut = direction === BANK_TX_DIRECTIONS.OUT;
      const isYellowSupplierTopup = isOut && isSupplierFundTopupCategory(catValidation?.category);
      const vDoc = {
        voucherNo: vNo,
        voucherType: isOut ? VOUCHER_TYPES.PAYMENT : VOUCHER_TYPES.RECEIPT,
        voucherScope: isYellowSupplierTopup ? VOUCHER_SCOPES.SUPPLIER_FUND_TOPUP : VOUCHER_SCOPES.ORDER_PAYMENT,
        businessCategory: isYellowSupplierTopup
          ? BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE
          : (catValidation?.category?.legacyBusinessCategory || (isOut ? BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT : BUSINESS_CATEGORIES.ORDER_RECEIPT)),
        ...(catValidation?.category ? {
          category30Id: catValidation.category.id,
          category30Label: catValidation.category.label
        } : {}),
        ...(directorParty ? { directorParty } : {}),
        ...(reserveFundCode ? { reserveFundCode } : {}),
        accountGroup,
        fundAccountGroup,
        accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
        dataEnv: targetEnv,
        orderCode: line.orderCode,
        orderGuestRepName: String(curOrder.guestRepName || ''),
        salesEmail: String(curOrder.salesEmail || ''),
        branch: String(curOrder.branch || actor.branch || ''),
        bankTxId: gdCode,
        linkedBankTxId: gdCode,
        bankTxKey: reconcileIdemKey,
        reconcileIdemKey,
        sourceConfirmColumn: preCheck.sourceColumn,
        autoVatFromPaymentDate: false,
        autoSendToCustomer: false,
        orderTotalReceivableAtIssue: totalRec,
        actualReceivedBefore,
        actualReceivedAfter,
        remainingReceivableAfter,
        amount: line.amountVnd,
        signedAmount: isOut ? -line.amountVnd : line.amountVnd,
        partyName: payerName,
        bankPayerName: isOut ? '' : realBankPayer,
        payerName: isOut ? '' : payerName,
        payerVerificationStatus: isOut ? '' : (realBankPayer ? 'verified_bank_statement' : 'unverified_statement'),
        receiverName: isOut ? payerName : '',
        reason: isOut
          ? `Thanh toán NCC cho đơn hàng ${line.orderCode}`
          : `Thanh toán cho đơn hàng ${line.orderCode}`,
        paymentMethod: 'bank_transfer',
        bankAccount: bankAccountKey,
        voucherDate: txDateIso,
        txDate: txDateIso,
        note: description || `Tự lập ${isOut ? 'PC' : 'PT'} từ ô vàng ${preCheck.sourceColumn} (Đối soát 2027)`,
        status: 'active',
        isVerified: true,
        verificationStatus: 'verified',
        verifiedAt: nowIso,
        verifiedBy: actor.email,
        exportablePdf: canExportOfficialReceiptPdf({
          voucherType: isOut ? VOUCHER_TYPES.PAYMENT : VOUCHER_TYPES.RECEIPT,
          status: 'active',
          isVerified: true,
          bankTxId: gdCode,
          orderCode: line.orderCode,
          appliedToOrderCash: true
        }) && !isOut,
        appliedToOrderCash: true,
        createdBy: actor.email,
        createdByName: actor.name,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, vNo, vDoc);
      createdVouchers.push(vDoc);

      const nextOrder = { ...curOrder };
      const prevMask = Math.max(0, Math.min(63, Math.floor(Number(curOrder.confirmedAccountMask ?? curOrder.accountMask) || 0)));
      if (!isOut) {
        nextOrder.actualReceived = actualReceivedAfter;
        nextOrder.netCustomerReceived = netRecAfter;
        nextOrder.remainingReceivable = remainingReceivableAfter;
        nextOrder.customerRefundRequired = customerRefundRequired;
        nextOrder.customerRefundRemaining = customerRefundRemaining;
        nextOrder.confirmedAccountMask = prevMask | accountGroupBit;
        nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
          id: vNo,
          type: 'RECEIPT',
          date: txDateIso || nowIso,
          amountVnd: line.amountVnd
        });
        if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && totalRec > 0 && netRecAfter >= totalRec && customerRefundRemaining === 0) {
          nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
        }
      } else if (vDoc.businessCategory === BUSINESS_CATEGORIES.CUSTOMER_REFUND) {
        const nextRefundPaid = refundPaid + line.amountVnd;
        const netRecRefunded = Math.max(0, actualReceivedBefore - nextRefundPaid);
        nextOrder.customerRefundPaid = nextRefundPaid;
        nextOrder.netCustomerReceived = netRecRefunded;
        nextOrder.remainingReceivable = Math.max(0, totalRec - netRecRefunded);
        nextOrder.customerRefundRemaining = Math.max(0, netRecRefunded - totalRec);
        nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
          id: vNo,
          type: 'REFUND',
          date: txDateIso || nowIso,
          amountVnd: line.amountVnd
        });
        nextOrder.confirmedAccountMask = prevMask | (accountGroupBit << 3);
      } else {
        nextOrder.actualPaid = Math.max(0, Math.round(Number(curOrder.actualPaid) || 0)) + line.amountVnd;
        nextOrder.confirmedAccountMask = prevMask | (accountGroupBit << 3);
      }
      const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
      writeOrders.set(synced.orderCode, synced);
      updatedOrdersMap.set(synced.orderCode, synced);
      if (!isOut) {
        const recOwnerUid = String(synced.salesUid || synced.ownerUid || '').trim();
        const recOwnerEmail = String(synced.salesEmail || synced.createdBy || '').trim().toLowerCase();
        const recOwnerStaffId = normalizeCanonicalStaffId(synced.salesStaffId || synced.staffId || '');
        if (recOwnerUid || recOwnerEmail || recOwnerStaffId) {
          receiptNotifPayloads.push({
            dataEnv: targetEnv,
            ptNo: vNo,
            orderCode: synced.orderCode,
            order: synced,
            ownerUid: recOwnerUid,
            ownerEmail: recOwnerEmail,
            ownerStaffId: recOwnerStaffId,
            branchCode: formatCanonicalBranchCode(synced.branchCode || synced.branch || ''),
            amountReceived: line.amountVnd,
            remainingReceivable: remainingReceivableAfter,
            paidFull: remainingReceivableAfter === 0 && line.amountVnd > 0,
            receiptSource: 'bank_transfer',
            source: 'reconcile_yellow_cell',
            txCode: String(txRefNormalized || gdCode || ''),
            actorEmail: actor.email,
            actorName: actor.name || 'Kế toán tổng hợp',
            writeBellDoc: true,
            skipStampBump: true
          });
        }
      }
    }

    // Partial surplus holding voucher (never silently dropped when allowPartialSurplus === true)
    let surplusPendingVoucher = null;
    if (preCheck.isPartialSurplus && preCheck.surplusAmount > 0) {
      const surplusPrefix = direction === BANK_TX_DIRECTIONS.OUT ? `${cfgPrefixPc}C` : 'PTC';
      const [surplusNo] = await allocateCounterBatchInTx(tx, env, targetEnv, surplusPrefix, 1, { defaultStart: 1, padWidth: 4 });
      surplusPendingVoucher = {
        voucherNo: surplusNo,
        voucherType: direction === BANK_TX_DIRECTIONS.OUT ? VOUCHER_TYPES.PAYMENT : EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
        voucherScope: direction === BANK_TX_DIRECTIONS.OUT ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt',
        businessCategory: direction === BANK_TX_DIRECTIONS.OUT ? BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT : BUSINESS_CATEGORIES.ORDER_RECEIPT,
        accountGroup,
        fundAccountGroup,
        accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
        dataEnv: targetEnv,
        orderCode: '',
        bankTxId: gdCode,
        linkedBankTxId: gdCode,
        bankTxKey: reconcileIdemKey,
        reconcileIdemKey,
        sourceConfirmColumn: preCheck.sourceColumn,
        pendingReason: 'PARTIAL_SURPLUS_REMAINDER',
        amount: preCheck.surplusAmount,
        signedAmount: direction === BANK_TX_DIRECTIONS.OUT ? -preCheck.surplusAmount : preCheck.surplusAmount,
        allocatedAmount: 0,
        remainingAmount: preCheck.surplusAmount,
        voucherDate: txDateIso,
        txDate: txDateIso,
        reason: `Phan tien du cho doi soat (${gdCode})`,
        status: 'pending',
        exportablePdf: false,
        appliedToOrderCash: false,
        createdBy: actor.email,
        createdByName: actor.name,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, surplusNo, surplusPendingVoucher);
    }

    // Exception 21.5 Case A: OTHER_SOURCE + Cong no Giam doc + valid directorParty + booking code in L (IN)
    // Atomically BOTH records booking receipt AND increases director-owes-company balance in ops_fund_ledgers
    let directorDebtEntry = null;
    if (directorException.isDualPosting === true) {
      const debtEntryId = cleanOpsDocId(`DDEB_${gdCode}`, 96);
      directorDebtEntry = {
        ledgerEntryId: debtEntryId,
        dataEnv: targetEnv,
        ledgerType: 'DIRECTOR_DEBT',
        fundKey: 'CONG_NO_GIAM_DOC',
        fundLabel: 'Công nợ Giám đốc',
        directorParty: directorException.directorParty,
        direction: BANK_TX_DIRECTIONS.IN,
        movementKind: 'PRINCIPAL',
        debtEffect: 'INCREASE_DIRECTOR_DEBT',
        entrySubType: 'EXCEPTION_21_5_BOOKING_RECEIPT',
        amount: amountVnd,
        principalAmount: amountVnd,
        interestAmount: 0,
        signedDelta: amountVnd,
        accountGroup: 'OTHER_SOURCE',
        fundAccountGroup: 'OTHER_SOURCE',
        txId: gdCode,
        orderCode: allocatedOrderCodes[0] || '',
        orderCodes: allocatedOrderCodes,
        voucherNos: voucherCodes,
        entryDate: txDateIso,
        note: description || `Ngoai le 21.5: Khach chuyen tien don ${allocatedOrderCodes.join(', ')} qua TK Giam doc (${directorException.directorParty})`,
        createdBy: actor.email,
        createdByName: actor.name,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.FUND_LEDGERS, debtEntryId, directorDebtEntry);
    }

    const rowColorState = preCheck.isPartialSurplus ? 'green_partial_surplus' : 'green';
    const bankTxDoc = {
      txId: gdCode,
      canonicalTxCode: gdCode,
      dataEnv: targetEnv,
      direction,
      amount: amountVnd,
      allocatedAmount: preCheck.allocatedTotalVnd,
      remainingAmount: preCheck.surplusAmount || 0,
      surplusPendingAmount: preCheck.surplusAmount || 0,
      surplusPendingVoucherNo: surplusPendingVoucher?.voucherNo || '',
      status: preCheck.isPartialSurplus ? 'partial' : 'allocated',
      rowColorState,
      accountGroup,
      fundAccountGroup,
      ...(catValidation?.category ? {
        category30Id: catValidation.category.id,
        category30Label: catValidation.category.label
      } : {}),
      ...(directorParty ? { directorParty } : {}),
      ...(reserveFundCode ? { reserveFundCode } : {}),
      ...(directorDebtEntry ? { directorDebtEntryId: directorDebtEntry.ledgerEntryId } : {}),
      bankAccount: bankAccountKey,
      txRef: txRefNormalized,
      txDate: txDateIso,
      description,
      bankPayerName: yellowBankPayerName,
      payerName: yellowBankPayerName,
      sourceType: 'reconcile_2027_yellow_cell',
      sourceConfirmColumn: preCheck.sourceColumn,
      reconcileIdemKey,
      orderCode: allocatedOrderCodes[0] || '',
      allocatedOrderCodes,
      linkedVoucherNo: voucherCodes[0] || '',
      linkedVoucherNos: voucherCodes,
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      importedBy: actor.email,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, bankTxDoc);

    const lockPayload = {
      idempotencyKey: l1LockDocId,
      reconcileIdemKey,
      action: voidedVoucherNos.length > 0 ? 'REBOUND_AFTER_REVERSAL' : 'reconcile_confirm_yellow_cell',
      dataEnv: targetEnv,
      sourceConfirmColumn: preCheck.sourceColumn,
      bankAccountKey,
      txRefNormalized,
      txDateIso,
      direction,
      amountVnd,
      txId: gdCode,
      voucherNo: voucherCodes[0] || '',
      voucherNos: voucherCodes,
      allocationIds,
      orderCodes: allocatedOrderCodes,
      orderAmounts,
      surplusPendingVoucherNo: surplusPendingVoucher?.voucherNo || '',
      directorDebtEntryId: directorDebtEntry?.ledgerEntryId || '',
      previousVoidedVoucherNos: voidedVoucherNos,
      autoVatFromPaymentDate: false,
      autoSendToCustomer: false,
      createdBy: actor.email,
      createdAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.IDEMPOTENCY, l1LockDocId, lockPayload);
    tx.set(RECONCILE_2027_LOCK_COLLECTION, recLockDocId, {
      ...lockPayload,
      lockId: recLockDocId,
      canonicalTxLockId: canonicalTxLockId || recLockDocId,
      qrWebhookLockKey: qrWebhookLockKey || ''
    });
    if (canonicalTxLockId && canonicalTxLockId !== recLockDocId) {
      tx.set(RECONCILE_2027_LOCK_COLLECTION, canonicalTxLockId, {
        ...lockPayload,
        lockId: canonicalTxLockId,
        canonicalTxLockId,
        voucherType: direction === BANK_TX_DIRECTIONS.OUT ? VOUCHER_TYPES.PAYMENT : VOUCHER_TYPES.RECEIPT,
        qrWebhookLockKey: qrWebhookLockKey || ''
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: voidedVoucherNos.length > 0 ? 'reconcile_rebind_after_reversal' : 'reconcile_confirm_yellow_cell',
      entityType: 'reconcile_2027',
      entityId: gdCode,
      dataEnv: targetEnv,
      detail: {
        sourceColumn: preCheck.sourceColumn,
        reconcileIdemKey,
        amountVnd,
        allocatedTotalVnd: preCheck.allocatedTotalVnd,
        surplusAmount: preCheck.surplusAmount || 0,
        surplusPendingVoucherNo: surplusPendingVoucher?.voucherNo || '',
        voucherNos: voucherCodes,
        voidedVoucherNos,
        orderCodes: allocatedOrderCodes,
        directorDebtEntryId: directorDebtEntry?.ledgerEntryId || '',
        exception215DualPosting: Boolean(directorDebtEntry),
        autoVatFromPaymentDate: false,
        autoSendToCustomer: false
      }
    });

    tx.flush();
    return {
      action: voidedVoucherNos.length > 0 ? 'REBOUND_AFTER_REVERSAL' : 'ISSUE_RECEIPT',
      holdPending: false,
      reopenedExisting: false,
      reversedBeforeRebind: voidedVoucherNos.length > 0,
      reason: '',
      reconcileIdemKey,
      txId: gdCode,
      voucherNo: voucherCodes[0] || '',
      voucherNos: voucherCodes,
      voidedVoucherNos,
      reversedAllocationIds,
      createdVouchers,
      surplusPendingVoucher,
      isPartialSurplus: preCheck.isPartialSurplus,
      surplusAmount: preCheck.surplusAmount || 0,
      rowColorState,
      allocations,
      orders: Array.from(updatedOrdersMap.values()),
      directorDebtEntry,
      exception215Applied: Boolean(directorDebtEntry),
      reversedDirectorDebtEntry,
      receiptNotifPayloads,
      partialWrites: 0,
      preservedPriorReceipts: true,
      message: voidedVoucherNos.length > 0
        ? `Da dao ${voidedVoucherNos.length} phieu cu (${voidedVoucherNos.join(', ')}) va lap ${voucherCodes.length} phieu moi (${voucherCodes.join(', ')}) tu o vang ${preCheck.sourceColumn}.`
        : `Da lap ${voucherCodes.length} Phieu thu (${voucherCodes.join(', ')}) tu o vang ${preCheck.sourceColumn}. Khong tu gui cho khach va khong tu tinh VAT theo ngay tien ve.`
    };
  }, { fetcher });

  if (!txResult.reopenedExisting && !txResult.holdPending && Array.isArray(txResult.receiptNotifPayloads) && txResult.receiptNotifPayloads.length > 0) {
    await dispatchReconcileReceiptNotificationsBatch(
      env,
      saToken,
      txResult.receiptNotifPayloads,
      { dataEnv: targetEnv, fetcher, nowIso, waitUntil }
    );
  }

  const { receiptNotifPayloads: _omitYellowNotifPayloads, ...publicTxResult } = txResult || {};
  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    sourceColumn: preCheck.sourceColumn,
    ...publicTxResult,
    autoVatFromPaymentDate: false,
    autoSendToCustomer: false,
    capacity: preCheck.capacity
  }, 200, corsHeaders);
}

async function handleListTransactionsPaginated(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const page = Math.max(1, Math.floor(Number(body?.page) || 1));
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(body?.pageSize) || 50)));
  const filterSource = String(body?.sourceGroup || body?.fundAccountGroup || body?.accountGroup || '').trim().toUpperCase();
  const filterDir = body?.direction ? normalizeDirection(body.direction) : '';
  const filterColor = String(body?.rowColorState || body?.colorState || '').trim().toLowerCase();
  const filterCatRaw = body?.category30 ?? body?.category ?? '';
  const filterCat = filterCatRaw ? normalizeReconcile2027Category(filterCatRaw) : null;
  const search = sanitizeOpsText(body?.search || body?.q || '', 120).toLowerCase();
  const filterMonth = String(body?.month || '').trim().slice(0, 7);
  const fromDate = String(body?.fromDate || '').trim().slice(0, 10);
  const toDate = String(body?.toDate || '').trim().slice(0, 10);
  const unallocatedOnly = body?.unallocatedOnly === true;

  const allDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.BANK_TRANSACTIONS,
    { pageSize: 500, maxDocs: RECONCILE_2027_V23_1_SPEC.summaryMaxRows, maxPages: 25 },
    fetcher
  ).catch(() => []);

  const tabCounts = {
    COMPANY_BANK: 0,
    PL_ACCOUNT: 0,
    NTS_ACCOUNT: 0,
    OTHER_SOURCE: 0
  };
  const tabMaxRowIdx = {
    COMPANY_BANK: 0,
    PL_ACCOUNT: 0,
    NTS_ACCOUNT: 0,
    OTHER_SOURCE: 0
  };
  let offsetCount = 0;
  let offsetTotalAmount = 0;

  const canSeeBooking2026 = canViewBooking2026(actor, targetEnv);
  const includeBooking2026 = body?.includeBooking2026 === true && canSeeBooking2026;
  let booking2026Count = 0;
  let pureBooking2026Count = 0;
  let mixedBooking2026Count = 0;

  const filtered = [];
  for (const row of (Array.isArray(allDocs) ? allDocs : [])) {
    const t = { ...(row.data || {}), txId: String(row.data?.txId || row.id || '') };
    const tEnv = t.dataEnv === 'live' ? 'live' : 'pilot';
    if (tEnv !== targetEnv) continue;

    const amount = Math.max(0, Math.round(Number(t.amount) || 0));
    const allocatedAmount = Math.max(0, Math.round(Number(t.allocatedAmount) || 0));
    const b26 = deriveBooking2026TxFields({ ...t, amount });
    if (b26.isBooking2026) {
      booking2026Count += 1;
      if (b26.isPureBooking2026) pureBooking2026Count += 1;
      if (b26.isMixedBooking2026) mixedBooking2026Count += 1;
    }
    if (b26.isPureBooking2026 && !includeBooking2026) continue;
    const remainingAmount = b26.isPureBooking2026
      ? 0
      : Math.max(0, b26.allocatable2027Vnd - allocatedAmount);
    const catObj = normalizeReconcile2027Category(t.category30Id || t.category30Label || t.category30 || t.statusColumnLabel || '');
    const isOffset = t.isSupplierFundOffset === true
      || Boolean(catObj?.isOffset)
      || resolveCanonicalFundAccountGroup(t.effectiveSourceGroup || t.fundAccountGroup || t.accountGroup || '') === 'SUPPLIER_FUND_OFFSET';
    const baseFundGroup = resolveCanonicalFundAccountGroup(t.fundAccountGroup || t.accountGroup || '');
    const effectiveSourceGroup = isOffset ? 'SUPPLIER_FUND_OFFSET' : baseFundGroup;
    const rowColorState = deriveReconcileRowColorState({
      ...t,
      ...b26,
      amount,
      allocatedAmount,
      remainingAmount
    });

    if (isOffset) {
      offsetCount += 1;
      offsetTotalAmount += amount;
    } else if (Object.prototype.hasOwnProperty.call(tabCounts, baseFundGroup)) {
      tabCounts[baseFundGroup] += 1;
      const rIdx = Math.max(0, Math.floor(Number(t.sheetRowIndex) || 0));
      if (rIdx > tabMaxRowIdx[baseFundGroup]) tabMaxRowIdx[baseFundGroup] = rIdx;
    }

    const enriched = {
      ...t,
      ...b26,
      amount,
      allocatedAmount,
      remainingAmount,
      fundAccountGroup: effectiveSourceGroup,
      effectiveSourceGroup,
      isSupplierFundOffset: isOffset,
      qrEligibleAccountGroup: !isOffset && isQrEligibleAccountGroup(effectiveSourceGroup),
      category30Id: catObj ? catObj.id : String(t.category30Id || ''),
      category30Label: catObj ? catObj.label : String(t.category30Label || ''),
      rowColorState
    };

    if (filterSource && !matchesTxAccountGroupFilter(enriched, filterSource)) continue;
    if (filterDir && normalizeDirection(enriched.direction) !== filterDir) continue;
    if (unallocatedOnly && remainingAmount <= 0) continue;
    if (filterCatRaw) {
      if (filterCat) {
        if (enriched.category30Id !== filterCat.id) continue;
      } else {
        const needle = String(filterCatRaw).trim().toLowerCase();
        if (!`${enriched.category30Id} ${enriched.category30Label}`.toLowerCase().includes(needle)) continue;
      }
    }
    if (filterColor && filterColor !== 'all') {
      if (filterColor === 'green') {
        if (rowColorState !== 'green' && rowColorState !== 'green_partial_surplus') continue;
      } else if (rowColorState !== filterColor) {
        continue;
      }
    }
    const txDateStr = String(enriched.txDate || enriched.createdAt || '').slice(0, 10);
    if (filterMonth && !txDateStr.startsWith(filterMonth)) continue;
    if (fromDate && txDateStr && txDateStr < fromDate) continue;
    if (toDate && txDateStr && txDateStr > toDate) continue;
    if (search) {
      const hay = [
        enriched.txId,
        enriched.canonicalTxCode,
        enriched.txRef,
        enriched.bankAccount,
        enriched.description,
        enriched.orderCode,
        Array.isArray(enriched.allocatedOrderCodes) ? enriched.allocatedOrderCodes.join(' ') : '',
        enriched.category30Id,
        enriched.category30Label,
        enriched.directorParty,
        enriched.reserveFundCode,
        enriched.statusColumnLabel,
        enriched.note
      ].join(' ').toLowerCase();
      if (!hay.includes(search)) continue;
    }

    filtered.push(enriched);
  }

  if (body?.sortBy === 'sheetRowIndex') {
    filtered.sort((a, b) => (Number(a.sheetRowIndex) || 0) - (Number(b.sheetRowIndex) || 0));
  } else {
    filtered.sort((a, b) => String(b.txDate || b.createdAt || '').localeCompare(String(a.txDate || a.createdAt || '')));
  }

  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const clampedPage = Math.min(page, totalPages);
  const startIdx = (clampedPage - 1) * pageSize;
  const pageItems = filtered.slice(startIdx, startIdx + pageSize);

  const effectiveTabCounts = {};
  let maxTabRows = 0;
  let combinedRealRows = 0;
  for (const srcId of RECONCILE_2027_V23_1_SPEC.realSourceIds) {
    const eff = Math.max(tabCounts[srcId] || 0, tabMaxRowIdx[srcId] || 0);
    effectiveTabCounts[srcId] = eff;
    if (eff > maxTabRows) maxTabRows = eff;
    combinedRealRows += eff;
  }

  const capacity = evaluateReconcile2027Capacity(maxTabRows, {
    maxRows: RECONCILE_2027_V23_1_SPEC.maxRowsPerTab,
    warnRows: RECONCILE_2027_V23_1_SPEC.warnRowsPerTab,
    summaryMaxRows: RECONCILE_2027_V23_1_SPEC.summaryMaxRows,
    summaryWarnRows: RECONCILE_2027_V23_1_SPEC.summaryWarnRows,
    summaryRowCount: combinedRealRows,
    tabCounts: effectiveTabCounts
  });

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    canMutateVouchers: canActorMutateVouchers(actor),
    ...(canSeeBooking2026 ? {
      booking2026Count,
      pureBooking2026Count,
      mixedBooking2026Count,
      canViewBooking2026: true,
      canEditBooking2026: canWriteBooking2026(actor, targetEnv)
    } : {}),
    page: clampedPage,
    pageSize,
    totalItems,
    totalPages,
    hasNextPage: clampedPage < totalPages,
    hasPrevPage: clampedPage > 1,
    items: pageItems,
    transactions: pageItems,
    sourceBreakdown: {
      realSources: {
        COMPANY_BANK: tabCounts.COMPANY_BANK,
        PL_ACCOUNT: tabCounts.PL_ACCOUNT,
        NTS_ACCOUNT: tabCounts.NTS_ACCOUNT,
        OTHER_SOURCE: tabCounts.OTHER_SOURCE
      },
      supplierFundOffset: {
        count: offsetCount,
        totalAmount: offsetTotalAmount,
        separatedFromRealSources: true
      }
    },
    capacity,
    reconcile2027Spec: RECONCILE_2027_SPEC,
    reconcile2027V23Spec: RECONCILE_2027_V23_1_SPEC
  }, 200, corsHeaders);
}

async function handlePreviewMultiCodeAllocation(env, saToken, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawCell = String(
    body?.rawCell ?? body?.allocationCell ?? body?.yellowCellValue ?? body?.cellText ?? ''
  ).trim();
  const expectedAmount = Math.max(0, Math.round(Number(body?.expectedAmount ?? body?.amountVnd ?? body?.amount) || 0));
  const direction = normalizeDirection(body?.direction || BANK_TX_DIRECTIONS.IN);
  const rawCategory30 = body?.category30 ?? body?.category ?? '';
  const fundAccountGroup = resolveCanonicalFundAccountGroup(
    body?.fundAccountGroup || body?.sourceGroup || body?.accountGroup || 'COMPANY_BANK'
  );
  const directorParty = sanitizeOpsText(body?.directorParty || '', 120);
  const reserveFundCode = normalizeReserveFundCode(body?.reserveFundCode || '', { allowDynamic: true });

  const errors = [];
  const warnings = [];

  let categoryValidation = null;
  if (rawCategory30) {
    categoryValidation = validateReconcile2027CategoryDirection(rawCategory30, direction);
    if (!categoryValidation.ok) {
      errors.push({
        code: categoryValidation.errorCode,
        message: `Muc Thu/Chi khong hop le hoac sai chieu ${direction}.`
      });
    }
  }

  const directorException = evaluateDirectorBookingReceiptException({
    accountGroup: fundAccountGroup,
    category30: rawCategory30,
    directorParty,
    confirmedCodeCell: rawCell,
    direction,
    amountVnd: expectedAmount
  });

  let parsed = {
    ok: false,
    allocations: [],
    totalAllocated: 0,
    hasDuplicateOrder: false,
    invalidLines: [],
    errorCode: 'EMPTY_ALLOCATION_CELL',
    isPartialSurplus: false,
    surplusAmount: 0,
    rowColorState: 'white'
  };

  const specialScenario = classifyBankTxSpecialScenario({
    specialScenario: body?.specialScenario,
    category30: rawCategory30,
    statusColumnLabel: body?.statusColumnLabel || body?.fundLabel || '',
    description: body?.description || ''
  });

  if (rawCell) {
    parsed = parseMultiTypeOrderAllocationCell(rawCell, {
      expectedAmount,
      allowPartialSurplus: true,
      allowSingleCodeImplicit: true
    });
    if (!parsed.ok) {
      errors.push({
        code: parsed.errorCode || 'INVALID_ALLOCATION_CELL',
        invalidLines: parsed.invalidLines || [],
        message: `O ma xac nhan khong hop le (${parsed.errorCode || 'INVALID_ALLOCATION_CELL'}).`
      });
    }
  }

  const uniqueCodes = Array.from(new Set(parsed.allocations.map((a) => a.orderCode)));
  const orderChecks = [];
  const missingOrderCodes = [];

  if (uniqueCodes.length > 0) {
    const orderDocNames = uniqueCodes.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
    const bucketNames = Array.from(new Set(
      uniqueCodes.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_active_${hashOrderCode(c)}`))
    ));
    const snapMap = await fsBatchGetDocs(env, saToken, [...orderDocNames, ...bucketNames], null, fetcher).catch(() => new Map());

    for (const line of parsed.allocations) {
      const ordSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, line.orderCode));
      let ord = ordSnap?.exists && ordSnap.data ? { ...ordSnap.data, orderCode: ordSnap.data.orderCode || line.orderCode } : null;
      let foundInIndexOnly = false;
      if (!ord) {
        const bName = fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_active_${hashOrderCode(line.orderCode)}`);
        const entries = snapMap.get(bName)?.data?.entries;
        if (entries && typeof entries === 'object' && entries[line.orderCode]) {
          const dec = decodeOrderIndexEntry(entries[line.orderCode]);
          if (dec) {
            ord = dec;
            foundInIndexOnly = true;
          }
        }
      }

      const lineErrors = [];
      if (!ord || ord.isDeleted === true || ord.status === 'deleted') {
        missingOrderCodes.push(line.orderCode);
        lineErrors.push('ORDER_NOT_FOUND');
      } else {
        const ordEnv = ord.dataEnv === 'live' ? 'live' : (foundInIndexOnly ? targetEnv : 'pilot');
        if (ordEnv !== targetEnv) lineErrors.push('DATA_ENV_MISMATCH');
        if (ord.status === OPS_ITEM_STATUSES.CANCELLED) lineErrors.push('ORDER_CANCELLED');
        if (ord.isLocked === true) lineErrors.push('ORDER_LOCKED');
        const tr = Math.max(0, Math.round(Number(ord.totalReceivable) || 0));
        const ar = Math.max(0, Math.round(Number(ord.actualReceived) || 0));
        const refPaid = Math.max(0, Math.round(Number(ord.customerRefundPaid) || 0));
        const remRec = ord.remainingReceivable !== undefined && ord.remainingReceivable !== null
          ? Math.max(0, Math.round(Number(ord.remainingReceivable) || 0))
          : Math.max(0, tr - Math.max(0, ar - refPaid));
        const totalPay = Math.max(0, Math.round(Number(ord.totalPayable ?? ord.totalNet) || 0));
        const ap = Math.max(0, Math.round(Number(ord.actualPaid) || 0));
        const remPay = ord.remainingPayable !== undefined && ord.remainingPayable !== null
          ? Math.max(0, Math.round(Number(ord.remainingPayable) || 0))
          : Math.max(0, totalPay - ap);
        if (direction === BANK_TX_DIRECTIONS.IN && tr > 0 && line.amount > remRec) {
          lineErrors.push(parsed.singleCodeImplicit ? 'SINGLE_CODE_EXCEEDS_REMAINING' : 'EXCEEDS_REMAINING_RECEIVABLE');
        }
        if (direction === BANK_TX_DIRECTIONS.OUT && totalPay > 0 && line.amount > remPay) {
          lineErrors.push(parsed.singleCodeImplicit ? 'SINGLE_CODE_EXCEEDS_REMAINING' : 'EXCEEDS_REMAINING_PAYABLE');
        }
        orderChecks.push({
          orderCode: line.orderCode,
          amount: line.amount,
          exists: true,
          foundInIndexOnly,
          status: ord.status || '',
          isLocked: ord.isLocked === true,
          guestRepName: ord.guestRepName || '',
          totalReceivable: tr,
          actualReceived: ar,
          remainingReceivable: remRec,
          totalPayable: totalPay,
          actualPaid: ap,
          remainingPayable: remPay,
          errors: lineErrors
        });
        for (const eCode of lineErrors) {
          errors.push({ code: eCode, orderCode: line.orderCode });
        }
        continue;
      }

      orderChecks.push({
        orderCode: line.orderCode,
        amount: line.amount,
        exists: false,
        foundInIndexOnly: false,
        status: '',
        isLocked: false,
        guestRepName: '',
        totalReceivable: 0,
        actualReceived: 0,
        remainingReceivable: 0,
        actualPaid: 0,
        errors: lineErrors
      });
      errors.push({ code: 'ORDER_NOT_FOUND', orderCode: line.orderCode });
    }
  }

  if (
    categoryValidation?.category?.isDirectorDebt
    && fundAccountGroup === 'OTHER_SOURCE'
    && direction === BANK_TX_DIRECTIONS.IN
    && parsed.allocations.length > 0
    && !directorException.directorParty
  ) {
    errors.push({
      code: 'MISSING_DIRECTOR_PARTY',
      message: 'Ngoai le 21.5 bat buoc chon Doi tuong Cong no Giam doc (cot AI).'
    });
  }

  if (directorException.reduceDirectorDebt && parsed.allocations.length > 0) {
    warnings.push({
      code: 'DIRECTOR_REMIT_NO_BOOKING_CREDIT',
      message: 'Giam doc chuyen tra tien ve TK Cong ty chi giam Cong no Giam doc, se khong ghi trung phieu thu don hang.'
    });
  }

  if (parsed.isPartialSurplus && parsed.surplusAmount > 0) {
    warnings.push({
      code: 'PARTIAL_SURPLUS_HELD_PENDING',
      surplusAmount: parsed.surplusAmount,
      message: `Con du ${parsed.surplusAmount.toLocaleString('vi-VN')}d se duoc giu o trang thai phieu cho, khong bo sot.`
    });
  }

  let rowColorState = 'white';
  if (errors.length > 0) {
    rowColorState = 'red';
  } else if (!rawCell) {
    if ((categoryValidation?.ok || Boolean(specialScenario)) && expectedAmount > 0 && (directorException.reduceDirectorDebt || !['THANH_TOAN_NCC', 'HOAN_TIEN_KHACH'].includes(categoryValidation?.category?.id || ''))) {
      rowColorState = 'green';
    } else {
      rowColorState = 'white';
    }
  } else if (expectedAmount <= 0) {
    rowColorState = 'white';
  } else if (parsed.isPartialSurplus && parsed.surplusAmount > 0) {
    rowColorState = 'green_partial_surplus';
  } else {
    rowColorState = 'green';
  }

  const normalizedCellText = formatNormalizedAllocationCell(parsed.allocations);

  return jsonResponse({
    ok: true,
    valid: errors.length === 0 && (rowColorState === 'green' || rowColorState === 'green_partial_surplus'),
    dataEnv: targetEnv,
    direction,
    fundAccountGroup,
    rowColorState,
    allocations: parsed.allocations,
    orderKinds: parsed.orderKinds || [],
    isMixedOrderTypes: Boolean(parsed.isMixedOrderTypes),
    specialScenario,
    totalAllocated: parsed.totalAllocated,
    expectedAmount,
    isPartialSurplus: Boolean(parsed.isPartialSurplus),
    surplusAmount: Math.max(0, Math.round(Number(parsed.surplusAmount) || 0)),
    normalizedCellText,
    categoryValidation,
    directorException,
    reserveFundCode,
    missingOrderCodes,
    orderChecks,
    errors,
    warnings
  }, 200, corsHeaders);
}

/**
 * v6.10.7 (T25-M04): Read-only 3-Step Fail-Closed Header Handshake & Formula-Cell Probe
 * for the 4 real tabs of 'Doi soat 2027'. Allowed ONLY for Founder, NV005 (Lan Anh), and NV007 (Phuong Linh).
 */
async function handleProbeReconcile2027Headers(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  if (!canActorProbeReconcile2027Headers(actor, targetEnv)) {
    const subrole = resolveAccountingSubrole(actor);
    if (subrole === ACCOUNTING_SUBROLES.TAX) {
      return assertAccountingSubroleAllowed(actor, [ACCOUNTING_SUBROLES.GENERAL, ACCOUNTING_SUBROLES.PAYMENT], corsHeaders);
    }
    return jsonResponse(
      {
        ok: false,
        error: 'RECONCILE_HEADER_PROBE_FORBIDDEN',
        message: 'Chi Founder, Ke toan tong hop (NV005) hoac Ke toan thanh toan (NV007) duoc doc kiem dinh tieu de Sheet Doi soat 2027.'
      },
      403,
      corsHeaders
    );
  }

  const tabMeta = resolveReconcile2027TabMeta(
    body?.sheetTab || body?.tabName || body?.sourceGroup || body?.fundAccountGroup || body?.accountGroup || 'COMPANY_BANK'
  );
  if (!tabMeta) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_SHEET_TAB',
        message: 'Chi cho phep kiem dinh 4 tab nguon tien thuc: TK cong ty, TK PL, TK NTS, Nguon khac.'
      },
      400,
      corsHeaders
    );
  }

  let headerRows = Array.isArray(body?.headerRows) ? body.headerRows : null;
  let formulaSampleRows = Array.isArray(body?.formulaSampleRows) ? body.formulaSampleRows : null;
  let sheetId = '';

  if (headerRows === null) {
    const expectedEnvSheetId = resolveReconcile2027SheetId(env, config);
    const requestedSheetId = sanitizeOpsText(body?.sheetId || '', 128);
    const rawSheetId = requestedSheetId || expectedEnvSheetId;
    if (!rawSheetId) {
      return jsonResponse(
        { ok: false, error: 'MISSING_RECONCILE_2027_SHEET_ID', message: 'Chua cau hinh RECONCILE_2027_SHEET_ID.' },
        400,
        corsHeaders
      );
    }
    sheetId = assertNotForbiddenTemplateSheet(rawSheetId, env);
    if (expectedEnvSheetId && requestedSheetId && requestedSheetId !== expectedEnvSheetId) {
      return jsonResponse(
        { ok: false, error: 'UNAUTHORIZED_RECONCILE_SHEET_ID', message: 'sheetId khong khop voi RECONCILE_2027_SHEET_ID da cau hinh.' },
        403,
        corsHeaders
      );
    }
    const fetched = await fetchReconcile2027SheetHeaderAndFormulaSamples(env, sheetId, tabMeta.sheetTab, fetcher);
    if (!fetched.ok) {
      return jsonResponse(
        { ok: false, error: fetched.error, message: fetched.message, detail: fetched.detail || '' },
        fetched.status || 409,
        corsHeaders
      );
    }
    headerRows = fetched.headerRows;
    if (formulaSampleRows === null) formulaSampleRows = fetched.formulaSampleRows;
  }

  const requiredKeys = Array.isArray(body?.requiredKeys) && body.requiredKeys.length
    ? body.requiredKeys
    : ['confirmCol', 'categoryCol', 'noteCol'];
  const headerCheck = resolveReconcile2027DynamicHeaders(headerRows, {
    tabName: tabMeta.sheetTab,
    requiredKeys
  });
  if (!headerCheck.ok) {
    return jsonResponse(
      {
        ok: false,
        error: headerCheck.errorCode || 'SHEET_HEADER_DRIFT_BLOCKED',
        tabName: tabMeta.sheetTab,
        sourceGroup: tabMeta.id,
        headerCheck,
        missingHeaders: headerCheck.missingHeaders,
        duplicateHeaders: headerCheck.duplicateHeaders,
        columns: headerCheck.columns,
        message: headerCheck.message
      },
      409,
      corsHeaders
    );
  }

  const targetCols = Array.isArray(body?.targetCols) && body.targetCols.length
    ? body.targetCols
    : [
        headerCheck.columns.confirmCol,
        headerCheck.columns.categoryCol,
        headerCheck.columns.noteCol,
        headerCheck.columns.webVoucherCodeCol,
        headerCheck.columns.webSyncStatusCol
      ].filter(Boolean);

  if (formulaSampleRows === null) {
    return jsonResponse(
      {
        ok: false,
        error: 'SHEET_FORMULA_SAMPLE_UNAVAILABLE',
        tabName: tabMeta.sheetTab,
        sourceGroup: tabMeta.id,
        headerCheck,
        columns: headerCheck.columns,
        safeToWrite: false,
        message: `Khong co du lieu mau cong thuc (formulaSampleRows) tren tab "${tabMeta.sheetTab}" — chan ghi Fail-Closed de bao ve cong thuc bang tinh.`
      },
      409,
      corsHeaders
    );
  }

  const formulaCheck = guardReconcile2027FormulaCells(formulaSampleRows, targetCols, {
    tabName: tabMeta.sheetTab
  });
  if (!formulaCheck.ok) {
    return jsonResponse(
      {
        ok: false,
        error: formulaCheck.errorCode || 'SHEET_FORMULA_CELL_PROTECTED',
        tabName: tabMeta.sheetTab,
        sourceGroup: tabMeta.id,
        headerCheck,
        formulaCheck,
        blockedColumns: formulaCheck.blockedColumns,
        columns: headerCheck.columns,
        message: formulaCheck.message
      },
      409,
      corsHeaders
    );
  }

  return jsonResponse({
    ok: true,
    readOnly: true,
    dataEnv: targetEnv,
    sheetId,
    sourceGroup: tabMeta.id,
    tabName: tabMeta.sheetTab,
    columnLayout: tabMeta.columnLayout,
    columns: headerCheck.columns,
    specs: RECONCILE_2027_DYNAMIC_HEADER_SPECS,
    headerCheck,
    formulaCheck,
    safeToWrite: true
  }, 200, corsHeaders);
}

async function handleSyncReconcile2027SheetRow(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const dryRun = body?.dryRun === true;

  const expectedEnvSheetId = resolveReconcile2027SheetId(env, config);
  const requestedSheetId = sanitizeOpsText(body?.sheetId || '', 128);
  const rawSheetId = requestedSheetId || expectedEnvSheetId;
  if (!rawSheetId) {
    return jsonResponse(
      { ok: false, error: 'MISSING_RECONCILE_2027_SHEET_ID', message: 'Chua cau hinh RECONCILE_2027_SHEET_ID.' },
      400,
      corsHeaders
    );
  }
  const sheetId = assertNotForbiddenTemplateSheet(rawSheetId, env);
  if (expectedEnvSheetId && requestedSheetId && requestedSheetId !== expectedEnvSheetId) {
    return jsonResponse(
      {
        ok: false,
        error: 'UNAUTHORIZED_RECONCILE_SHEET_ID',
        message: 'sheetId khong khop voi RECONCILE_2027_SHEET_ID da cau hinh tren he thong.'
      },
      403,
      corsHeaders
    );
  }

  const tabMeta = resolveReconcile2027TabMeta(body?.sheetTab || body?.tabName || body?.sourceGroup || body?.fundAccountGroup || body?.accountGroup || '');
  if (!tabMeta) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_SHEET_TAB',
        message: 'Chi cho phep dong bo 4 tab nguon tien thuc: TK cong ty, TK PL, TK NTS, Nguon khac.'
      },
      400,
      corsHeaders
    );
  }

  const rowIndex = Math.floor(Number(body?.rowIndex ?? body?.sheetRowIndex) || 0);
  if (!Number.isSafeInteger(rowIndex) || rowIndex < 2 || rowIndex > RECONCILE_2027_V23_1_SPEC.maxRowsPerTab) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_SHEET_ROW_INDEX',
        minRow: 2,
        maxRow: RECONCILE_2027_V23_1_SPEC.maxRowsPerTab,
        message: `rowIndex phai nam trong khoang 2..${RECONCILE_2027_V23_1_SPEC.maxRowsPerTab}.`
      },
      400,
      corsHeaders
    );
  }

  // v6.10.7 (T25-M04) & v6.11.51 (08.2): 3-Step Fail-Closed Header Handshake + Formula-Cell Guard
  const hasExplicitHeaderRows = body?.headerRows !== undefined;
  const hasExplicitFormulaSamples = body?.formulaSampleRows !== undefined;
  const explicitFormulaSamplesInvalid = hasExplicitFormulaSamples && !Array.isArray(body.formulaSampleRows);
  const shouldFetchLiveHandshake = body?.verifyLiveHeaders === true || body?.probeHeaders === true;
  let headerRows = hasExplicitHeaderRows ? (Array.isArray(body.headerRows) ? body.headerRows : []) : null;
  let formulaSampleRows = Array.isArray(body?.formulaSampleRows) ? body.formulaSampleRows : null;

  if (shouldFetchLiveHandshake && headerRows === null) {
    const fetched = await fetchReconcile2027SheetHeaderAndFormulaSamples(env, sheetId, tabMeta.sheetTab, fetcher);
    if (!fetched.ok) {
      return jsonResponse(
        { ok: false, error: fetched.error, message: fetched.message, detail: fetched.detail || '' },
        fetched.status || 409,
        corsHeaders
      );
    }
    headerRows = fetched.headerRows;
    if (formulaSampleRows === null) formulaSampleRows = fetched.formulaSampleRows;
  }

  let headerCheck = null;
  let dynamicColumns = null;
  const dynamicWritableCols = new Set();
  const dynamicReadonlyCols = new Set();

  if (headerRows !== null) {
    headerCheck = resolveReconcile2027DynamicHeaders(headerRows, {
      tabName: tabMeta.sheetTab,
      requiredKeys: Array.isArray(body?.requiredKeys) && body.requiredKeys.length
        ? body.requiredKeys
        : ['confirmCol', 'categoryCol', 'noteCol']
    });
    if (!headerCheck.ok) {
      return jsonResponse(
        {
          ok: false,
          error: headerCheck.errorCode || 'SHEET_HEADER_DRIFT_BLOCKED',
          tabName: tabMeta.sheetTab,
          sourceGroup: tabMeta.id,
          missingHeaders: headerCheck.missingHeaders,
          duplicateHeaders: headerCheck.duplicateHeaders,
          columns: headerCheck.columns,
          message: headerCheck.message
        },
        409,
        corsHeaders
      );
    }
    dynamicColumns = headerCheck.columns;
    for (const k of ['confirmCol', 'categoryCol', 'noteCol', 'webVoucherCodeCol', 'webSyncStatusCol']) {
      if (dynamicColumns[k]) dynamicWritableCols.add(dynamicColumns[k]);
    }
    if (tabMeta.columnLayout === 'PL' && (!dynamicColumns.webVoucherCodeCol || !dynamicColumns.webSyncStatusCol)) {
      const hRow0 = Array.isArray(headerRows?.[0]) ? headerRows[0] : [];
      const hRow1 = Array.isArray(headerRows?.[1]) ? headerRows[1] : [];
      const acHdr = `${String(hRow0[28] ?? '').trim()} ${String(hRow1[28] ?? '').trim()}`.trim();
      const adHdr = `${String(hRow0[29] ?? '').trim()} ${String(hRow1[29] ?? '').trim()}`.trim();
      if (!acHdr && !adHdr) {
        dynamicWritableCols.add('AC');
        dynamicWritableCols.add('AD');
      }
    }
    dynamicWritableCols.add('AI');
    dynamicWritableCols.add('AJ');
    if (canWriteBooking2026(actor, targetEnv)) {
      dynamicWritableCols.add('AN');
      dynamicWritableCols.add('AO');
    }
    for (const k of ['suggestCol', 'descriptionCol', 'journalCol']) {
      if (dynamicColumns[k]) dynamicReadonlyCols.add(dynamicColumns[k]);
    }
  }

  // KT37.05: Strictly restrict any writes targeting Booking 2026 cols AN / AO to Lan Anh (NV005)!
  const bodyTargetsBooking2026Cols = Boolean(
    body?.booking2026Flag !== undefined
    || body?.booking2026AmountVnd !== undefined
    || (body?.cells && typeof body.cells === 'object' && !Array.isArray(body.cells) && Object.keys(body.cells).some((k) => {
      const up = String(k || '').trim().toUpperCase();
      return up === 'AN' || up === 'AO';
    }))
  );
  if (bodyTargetsBooking2026Cols && !canWriteBooking2026(actor, targetEnv)) {
    return jsonResponse(
      {
        ok: false,
        error: 'BOOKING_2026_LAN_ANH_ONLY',
        message: 'Chỉ Lan Anh (Kế toán tổng hợp - NV005) mới được phép ghi cột Booking 2026 (AN/AO).'
      },
      403,
      corsHeaders
    );
  }

  const isPlTab = tabMeta.columnLayout === 'PL';
  const baseLayout = isPlTab ? RECONCILE_2027_V23_1_MAPPING.columns.pl : RECONCILE_2027_V23_1_MAPPING.columns.standard;
  const tabLayout = dynamicColumns
    ? {
        ...baseLayout,
        confirmCol: dynamicColumns.confirmCol || baseLayout.confirmCol,
        suggestCol: dynamicColumns.suggestCol || baseLayout.suggestCol,
        categoryCol: dynamicColumns.categoryCol || baseLayout.categoryCol,
        noteCol: dynamicColumns.noteCol || baseLayout.noteCol,
        webVoucherCodeCol: dynamicColumns.webVoucherCodeCol || baseLayout.webVoucherCodeCol || '',
        webSyncStatusCol: dynamicColumns.webSyncStatusCol || baseLayout.webSyncStatusCol || ''
      }
    : baseLayout;
  const cellsToWrite = new Map();

  // Check raw explicit cells map FIRST -> hard-block formula columns, TK PL protected U/V bank columns & non-whitelisted columns
  if (body?.cells && typeof body.cells === 'object' && !Array.isArray(body.cells)) {
    const blockedFormulaCols = [];
    const blockedPlBankCols = [];
    const nonWhitelistedCols = [];
    for (const [rawCol, val] of Object.entries(body.cells)) {
      const col = String(rawCol || '').trim().toUpperCase();
      if (!col) continue;
      // Thẻ 32 M07: On TK PL, columns U (Ngân hàng đối tác) & V are NEVER writable!
      if (isPlTab && (col === 'U' || col === 'V')) {
        blockedPlBankCols.push(col);
        continue;
      }
      if (dynamicColumns) {
        if (dynamicReadonlyCols.has(col) || (!dynamicWritableCols.has(col) && FORMULA_PROTECTED_COL_SET.has(col))) {
          blockedFormulaCols.push(col);
          continue;
        }
        if (!dynamicWritableCols.has(col)) {
          nonWhitelistedCols.push(col);
          continue;
        }
      } else {
        if (FORMULA_PROTECTED_COL_SET.has(col)) {
          blockedFormulaCols.push(col);
          continue;
        }
        if (!EDITABLE_SHEET_COL_SET.has(col) || (!isPlTab && (col === 'AC' || col === 'AD'))) {
          nonWhitelistedCols.push(col);
          continue;
        }
      }
      if (col === 'AN') {
        const bVal = typeof val === 'boolean'
          ? val
          : ['true', 'x', 'yes', 'co', '1'].includes(foldReconcileStatusToken(val));
        cellsToWrite.set(col, bVal);
      } else if (col === 'AO') {
        const aoStr = val === null || val === undefined ? '' : String(val).trim();
        const aoNum = aoStr ? Math.max(0, Math.round(Number(aoStr.replace(/[.,\sđvnd]/gi, '')) || 0)) : 0;
        cellsToWrite.set(col, aoNum > 0 ? aoNum : '');
      } else {
        cellsToWrite.set(col, val === null || val === undefined ? '' : String(val));
      }
    }
    if (blockedPlBankCols.length > 0) {
      return jsonResponse(
        {
          ok: false,
          error: 'PROTECTED_PL_BANK_COLUMN_FORBIDDEN',
          code: 'PL_PROTECTED_COLUMN_WRITE_BLOCKED',
          blockedColumns: blockedPlBankCols,
          tabName: tabMeta.sheetTab,
          message: `Tren tab TK PL tuyet doi khong duoc ghi de cot ${blockedPlBankCols.join(', ')} (Ngan hang doi tac). Ma phieu Web ghi vao AC/AD.`
        },
        403,
        corsHeaders
      );
    }
    if (blockedFormulaCols.length > 0) {
      return jsonResponse(
        {
          ok: false,
          error: 'FORMULA_COLUMN_WRITE_FORBIDDEN',
          blockedColumns: blockedFormulaCols,
          editableColumns: dynamicColumns ? Array.from(dynamicWritableCols) : RECONCILE_2027_EDITABLE_SHEET_COLS,
          message: `Tuyet doi cam ghi de len cot cong thuc / goi y: ${blockedFormulaCols.join(', ')}.`
        },
        403,
        corsHeaders
      );
    }
    if (nonWhitelistedCols.length > 0) {
      return jsonResponse(
        {
          ok: false,
          error: 'COLUMN_NOT_WHITELISTED',
          blockedColumns: nonWhitelistedCols,
          editableColumns: dynamicColumns ? Array.from(dynamicWritableCols) : RECONCILE_2027_EDITABLE_SHEET_COLS,
          message: `Chi duoc phep ghi cac cot cho phep (${(dynamicColumns ? Array.from(dynamicWritableCols) : RECONCILE_2027_EDITABLE_SHEET_COLS).join(', ')}).`
        },
        400,
        corsHeaders
      );
    }
  }

  // Also map semantic fields onto the tab's editable columns (dynamically resolved when headerRows provided)
  let resolvedRowCategoryMeta = null;
  if (body?.confirmedCode !== undefined || body?.normalizedCellText !== undefined || body?.confirmedCodeCell !== undefined) {
    const codeVal = body.normalizedCellText !== undefined
      ? body.normalizedCellText
      : (body.confirmedCode !== undefined ? body.confirmedCode : body.confirmedCodeCell);
    cellsToWrite.set(tabLayout.confirmCol, sanitizeOpsText(codeVal ?? '', 1000));
  }
  if (body?.category30 !== undefined) {
    const rawCat = String(body.category30 ?? '').trim();
    if (!rawCat) {
      cellsToWrite.set(tabLayout.categoryCol, '');
    } else {
      const normCat = normalizeReconcile2027Category(rawCat);
      if (!normCat) {
        return jsonResponse(
          { ok: false, error: 'UNKNOWN_RECONCILE_2027_CATEGORY', message: `Muc Thu/Chi khong hop le: ${rawCat}` },
          400,
          corsHeaders
        );
      }
      if (body?.direction !== undefined && String(body.direction || '').trim() !== '') {
        const dirCheck = validateReconcile2027CategoryDirection(normCat, normalizeDirection(body.direction));
        if (!dirCheck.ok) {
          return jsonResponse(
            {
              ok: false,
              error: dirCheck.errorCode || 'CATEGORY_DIRECTION_MISMATCH',
              message: `Muc "${normCat.label}" khong hop le voi chieu giao dich ${normalizeDirection(body.direction)}.`
            },
            400,
            corsHeaders
          );
        }
      }
      resolvedRowCategoryMeta = normCat;
      cellsToWrite.set(tabLayout.categoryCol, normCat.label);
    }
  }
  if (body?.note !== undefined) {
    cellsToWrite.set(tabLayout.noteCol, sanitizeOpsText(body.note ?? '', 500));
  }
  const canonicalVoucherCodeCol = isPlTab ? (tabLayout.webVoucherCodeCol || 'AC') : (tabLayout.webVoucherCodeCol || 'U');
  const canonicalVoucherStatusCol = isPlTab ? (tabLayout.webSyncStatusCol || 'AD') : (tabLayout.webSyncStatusCol || 'V');
  if (body?.webVoucherCode !== undefined || body?.voucherNo !== undefined) {
    const webCode = sanitizeOpsText(body.webVoucherCode ?? body.voucherNo ?? '', 64);
    cellsToWrite.set(canonicalVoucherCodeCol, webCode);
  }
  if (body?.webSyncStatus !== undefined || body?.syncStatus !== undefined) {
    const syncSt = sanitizeOpsText(body.webSyncStatus ?? body.syncStatus ?? '', 64);
    cellsToWrite.set(canonicalVoucherStatusCol, syncSt);
  }
  // M35.11: On 3 standard tabs (TK công ty, TK NTS, Nguồn khác), write voucher amount to col W;
  // on TK PL, NEVER write voucher amount to W (confirmCol) or AE (formula ĐÃ PHÂN BỔ)!
  if (!isPlTab && (body?.voucherAmount !== undefined || body?.webVoucherAmount !== undefined)) {
    const rawAmtVal = body.voucherAmount !== undefined ? body.voucherAmount : body.webVoucherAmount;
    const cleanAmtVal = rawAmtVal === '' || rawAmtVal === null ? '' : Math.max(0, Math.round(Number(rawAmtVal) || 0));
    cellsToWrite.set('W', cleanAmtVal);
  }
  if (body?.directorParty !== undefined) {
    cellsToWrite.set('AI', sanitizeOpsText(body.directorParty ?? '', 120));
  }
  if (body?.reserveFundCode !== undefined) {
    const rawDp = String(body.reserveFundCode ?? '').trim();
    if (!rawDp) {
      cellsToWrite.set('AJ', '');
    } else {
      const normDp = normalizeReserveFundCode(rawDp, { allowDynamic: true });
      if (!normDp) {
        return jsonResponse(
          { ok: false, error: 'INVALID_RESERVE_FUND_CODE', message: `Ma Quy Du phong khong hop le: ${rawDp}` },
          400,
          corsHeaders
        );
      }
      cellsToWrite.set('AJ', normDp);
    }
  }
  if (body?.booking2026Flag !== undefined) {
    const bVal = typeof body.booking2026Flag === 'boolean'
      ? body.booking2026Flag
      : ['true', 'x', 'yes', 'co', '1'].includes(foldReconcileStatusToken(body.booking2026Flag));
    cellsToWrite.set('AN', bVal);
  }
  if (body?.booking2026AmountVnd !== undefined) {
    const rawAo = body.booking2026AmountVnd;
    const aoNum = rawAo === '' || rawAo === null ? 0 : Math.max(0, Math.round(Number(rawAo) || 0));
    cellsToWrite.set('AO', aoNum > 0 ? aoNum : '');
  }

  if (cellsToWrite.size === 0) {
    return jsonResponse(
      { ok: false, error: 'NO_EDITABLE_CELLS_PROVIDED', message: 'Can truyen it nhat 1 o hop le de dong bo.' },
      400,
      corsHeaders
    );
  }

  // Step 3 Formula-Cell Guard (Fail-Closed 08.2): NEVER overwrite any target column when formulaSampleRows is missing/null
  // or contains any formula cell ('=...').
  const targetWriteCols = Array.from(cellsToWrite.keys());
  const writesVoucherTargetCols = targetWriteCols.some((c) => c === 'U' || c === 'V' || c === 'AC' || c === 'AD');
  const mustEnforceFormulaSamples = Boolean(
    explicitFormulaSamplesInvalid
    || headerRows !== null
    || shouldFetchLiveHandshake
    || body?.requireFormulaGuard === true
    || (!dryRun && writesVoucherTargetCols)
  );
  let formulaCheck = null;
  if (formulaSampleRows === null) {
    if (mustEnforceFormulaSamples) {
      return jsonResponse(
        {
          ok: false,
          error: 'SHEET_FORMULA_SAMPLE_UNAVAILABLE',
          tabName: tabMeta.sheetTab,
          sourceGroup: tabMeta.id,
          targetColumns: targetWriteCols,
          headerCheck,
          message: `Khong co du lieu mau cong thuc (formulaSampleRows) de kiem chung cot ghi (${targetWriteCols.join(', ')}) tren tab "${tabMeta.sheetTab}" — chan ghi Fail-Closed.`
        },
        409,
        corsHeaders
      );
    }
  } else {
    formulaCheck = guardReconcile2027FormulaCells(formulaSampleRows, targetWriteCols, {
      tabName: tabMeta.sheetTab
    });
    if (!formulaCheck.ok) {
      return jsonResponse(
        {
          ok: false,
          error: formulaCheck.errorCode || 'SHEET_FORMULA_CELL_PROTECTED',
          tabName: tabMeta.sheetTab,
          sourceGroup: tabMeta.id,
          blockedColumns: formulaCheck.blockedColumns,
          headerCheck,
          formulaCheck,
          message: formulaCheck.message
        },
        409,
        corsHeaders
      );
    }
  }

  // Normalize any category30/reserveFundCode supplied directly via cells[categoryCol/N/Y/AJ]
  for (const catCol of Array.from(new Set(['N', 'Y', tabLayout.categoryCol].filter(Boolean)))) {
    if (cellsToWrite.has(catCol)) {
      const v = String(cellsToWrite.get(catCol) || '').trim();
      if (v) {
        const normCat = normalizeReconcile2027Category(v);
        if (normCat) {
          cellsToWrite.set(catCol, normCat.label);
          if (!resolvedRowCategoryMeta) resolvedRowCategoryMeta = normCat;
        }
      }
    }
  }
  const rowCategoryResponseMeta = resolvedRowCategoryMeta
    ? (() => {
        const isOff = isOfficeIncomeCategory(resolvedRowCategoryMeta);
        const officeBranchCode = isOff ? String(resolvedRowCategoryMeta.officeBranchCode || '') : '';
        return {
          category30Id: resolvedRowCategoryMeta.id,
          category30Label: resolvedRowCategoryMeta.label,
          businessCategory: isOff
            ? BUSINESS_CATEGORIES.OFFICE_INCOME
            : (resolvedRowCategoryMeta.businessCategory || resolvedRowCategoryMeta.legacyBusinessCategory || ''),
          isOfficeIncome: isOff,
          ...(officeBranchCode ? { officeBranchCode, branchCode: officeBranchCode } : {})
        };
      })()
    : {};
  if (cellsToWrite.has('AJ')) {
    const v = String(cellsToWrite.get('AJ') || '').trim();
    if (v) {
      const normDp = normalizeReserveFundCode(v, { allowDynamic: true });
      if (!normDp) {
        return jsonResponse(
          { ok: false, error: 'INVALID_RESERVE_FUND_CODE', message: `Ma Quy Du phong khong hop le: ${v}` },
          400,
          corsHeaders
        );
      }
      cellsToWrite.set('AJ', normDp);
    }
  }

  const updatedColumns = Array.from(cellsToWrite.keys());
  const batchUpdatePayload = {
    valueInputOption: 'RAW',
    data: updatedColumns.map((col) => ({
      range: `'${tabMeta.sheetTab}'!${col}${rowIndex}`,
      majorDimension: 'ROWS',
      values: [[cellsToWrite.get(col)]]
    }))
  };
  const requestedRowColor = body?.rowColorState !== undefined && body?.rowColorState !== null && String(body.rowColorState).trim() !== ''
    ? String(body.rowColorState).trim()
    : '';
  const colorSpec = requestedRowColor ? resolveReconcile2027SheetRowColorSpec(requestedRowColor) : null;
  const colorBatchUpdatePayload = colorSpec
    ? buildReconcile2027RowColorBatchRequests([{
        sheetId: Number(RECONCILE_2027_4TAB_SCHEMA.tabs[tabMeta.id]?.gid || tabMeta.gid || 0),
        rowIndex,
        rowColorState: colorSpec.state
      }])
    : null;

  if (dryRun) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      pushed: false,
      dataEnv: targetEnv,
      sheetId,
      sourceGroup: tabMeta.id,
      tabName: tabMeta.sheetTab,
      rowIndex,
      updatedColumns,
      ...rowCategoryResponseMeta,
      ...(colorSpec ? { rowColorState: colorSpec.state, rowColorHex: colorSpec.hex, colorBatchUpdatePayload } : {}),
      ...(dynamicColumns ? { resolvedColumns: dynamicColumns } : {}),
      ...(headerCheck ? { headerCheck } : {}),
      ...(formulaCheck ? { formulaCheck } : {}),
      batchUpdatePayload
    }, 200, corsHeaders);
  }

  if (!String(env?.FB_SA_CLIENT_EMAIL || '').trim() || !String(env?.FB_SA_PRIVATE_KEY || '').trim()) {
    return jsonResponse(
      {
        ok: false,
        error: 'MISSING_SA_CREDENTIALS',
        message: 'Chua cau hinh FB_SA_CLIENT_EMAIL / FB_SA_PRIVATE_KEY cho Google Sheets API.',
        dryRun: false,
        pushed: false,
        batchUpdatePayload
      },
      503,
      corsHeaders
    );
  }

  const sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
  const sheetsUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`;
  const sheetsRes = await fetcher(sheetsUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sheetsToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(batchUpdatePayload)
  });

  if (!sheetsRes.ok) {
    const detail = await sheetsRes.text().catch(() => '');
    return jsonResponse(
      {
        ok: false,
        error: 'SHEETS_API_WRITE_FAILED',
        upstreamStatus: sheetsRes.status,
        detail: detail.slice(0, 300),
        sheetId,
        tabName: tabMeta.sheetTab,
        rowIndex,
        batchUpdatePayload
      },
      sheetsRes.status >= 400 && sheetsRes.status < 500 ? sheetsRes.status : 502,
      corsHeaders
    );
  }

  const sheetsResponse = await sheetsRes.json().catch(() => ({}));
  let colorApplied = false;
  if (colorBatchUpdatePayload && colorBatchUpdatePayload.requests.length > 0) {
    const colorUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}:batchUpdate`;
    const colorRes = await fetcher(colorUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sheetsToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(colorBatchUpdatePayload)
    }).catch(() => null);
    colorApplied = Boolean(colorRes && colorRes.ok);
  }

  await runFirestoreTransaction(env, saToken, async (tx) => {
    appendOpsAuditInTx(tx, {
      actor,
      action: 'sync_reconcile_2027_sheet_row',
      entityType: 'reconcile_2027_sheet',
      entityId: cleanOpsDocId(`${tabMeta.id}_R${rowIndex}`, 64),
      dataEnv: targetEnv,
      detail: {
        sheetId,
        sourceGroup: tabMeta.id,
        tabName: tabMeta.sheetTab,
        rowIndex,
        updatedColumns,
        ...(colorSpec ? { rowColorState: colorSpec.state, rowColorHex: colorSpec.hex, colorApplied } : {}),
        syncedAt: nowIso
      }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dryRun: false,
    pushed: true,
    dataEnv: targetEnv,
    sheetId,
    sourceGroup: tabMeta.id,
    tabName: tabMeta.sheetTab,
    rowIndex,
    updatedColumns,
    ...rowCategoryResponseMeta,
    ...(colorSpec ? { rowColorState: colorSpec.state, rowColorHex: colorSpec.hex, colorApplied, colorBatchUpdatePayload } : {}),
    ...(dynamicColumns ? { resolvedColumns: dynamicColumns } : {}),
    ...(headerCheck ? { headerCheck } : {}),
    ...(formulaCheck ? { formulaCheck } : {}),
    batchUpdatePayload,
    sheetsResponse
  }, 200, corsHeaders);
}

function foldReconcileStatusToken(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isReconcile2027TerminalGreenRow(v, totalOccurrencesInTab = 1) {
  if (!v || totalOccurrencesInTab !== 1) return false;
  // KT37.05: NEVER skip rows where Booking 2026 cols AN/AO are populated or status mentions Booking 2026
  if (v.isBooking2026 === true || v.isClassifiedBooking2026 === true) return false;
  const anRaw = String(v.rawBooking2026AN ?? '').trim();
  const aoRaw = String(v.rawBooking2026AmountAO ?? '').trim();
  if (aoRaw && aoRaw !== '-' && aoRaw !== '—' && aoRaw !== '0') return false;
  if (anRaw) {
    const anFold = foldReconcileStatusToken(anRaw);
    if (anFold !== 'false' && anFold !== '0' && anFold !== 'no' && anFold !== 'khong' && anRaw !== '-' && anRaw !== '—') {
      return false;
    }
  }
  const code = String(v.existingVoucherCode || '').trim().toUpperCase();
  if (!code || code.startsWith('PTC')) return false;
  if (!/^(?:PT|PC)\d{3,}/i.test(code)) return false;
  const st = foldReconcileStatusToken(v.existingVoucherStatus);
  if (!st) return false;
  if (
    st.includes('booking 2026')
    || st.includes('cho')
    || st.includes('loi')
    || st.includes('mot phan')
    || st.includes('partial')
    || st.includes('thieu')
    || st.includes('sai')
    || st.includes('du ')
    || st.includes('trung')
  ) {
    return false;
  }
  return st.includes('da khop') || st.includes('da doi chieu') || st.includes('da lap') || st.includes('da chi');
}

function isSupplierFundTopupCategory(catObj) {
  if (!catObj || typeof catObj !== 'object') return false;
  const id = String(catObj.id || '').trim().toUpperCase();
  if (id === 'NAP_QUY_NCC' || id === 'COC_TRA_TRUOC_NCC') return true;
  const biz = String(catObj.businessCategory || catObj.legacyBusinessCategory || '').trim().toUpperCase();
  return biz === BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE;
}

function buildAutoAgKkTopupLedgerEntry({
  dataEnv = 'pilot',
  supplierCode = 'AG',
  amountVnd = 0,
  txDateIso = '',
  statementRowId = '',
  bankTxId = '',
  voucherNo = '',
  description = '',
  actor = null,
  nowIso = new Date().toISOString()
} = {}) {
  const cleanEnv = String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  const code = normalizeAgKkSupplierCode(supplierCode);
  const amt = Math.max(0, Math.round(Number(amountVnd) || 0));
  if (!code || amt <= 0) return null;
  const txDate = /^\d{4}-\d{2}-\d{2}/.test(String(txDateIso || '').trim())
    ? String(txDateIso).trim().slice(0, 10)
    : nowIso.slice(0, 10);
  const period = normalizeAgKkPeriod(txDate, txDate);
  const stmtRef = sanitizeOpsText(String(statementRowId || bankTxId || '').trim(), 64);
  const idemKey = buildAgKkTransactionIdemKey({
    dataEnv: cleanEnv,
    supplierCode: code,
    txType: AGKK_TX_TYPES.TOPUP,
    statementRowId: stmtRef,
    amountVnd: amt,
    txDate
  });
  const docId = cleanOpsDocId(`AGKK_TX__${idemKey}`, 128);
  return {
    docId,
    idemKey,
    doc: {
      id: docId,
      docId,
      recordType: 'tx',
      idemKey,
      dataEnv: cleanEnv,
      supplierCode: code,
      txType: AGKK_TX_TYPES.TOPUP,
      txLabel: 'Nạp quỹ NCC',
      txDate,
      period,
      amountVnd: amt,
      signedAmountVnd: amt,
      orderCode: '',
      orderCodes: [],
      allocations: [],
      allocationId: '',
      statementRowId: stmtRef,
      bankTxId: sanitizeOpsText(String(bankTxId || '').trim(), 64),
      pcVoucherNo: sanitizeOpsText(String(voucherNo || '').trim().toUpperCase(), 40),
      sheetRowIndex: null,
      bankStatementDebitMatched: true,
      bankStatementCreditMatched: false,
      createsBankDebit: true,
      createsBankCredit: false,
      linksPcOnce: false,
      bankCashflowImpactVnd: -amt,
      autoCreatedFromReconcile: true,
      reason: '',
      evidenceRef: stmtRef || sanitizeOpsText(String(bankTxId || '').trim(), 64),
      approvedBy: sanitizeOpsText(actor?.email || '', 120),
      note: sanitizeOpsText(description || `Tự ghi sổ nạp quỹ ${code} từ đối soát sao kê`, 300),
      status: 'posted',
      createdAt: nowIso,
      createdBy: sanitizeOpsText(actor?.email || '', 120),
      createdByName: sanitizeOpsText(actor?.name || actor?.email || '', 120),
      createdByStaffId: sanitizeOpsText(actor?.staffId || '', 32),
      updatedAt: nowIso
    }
  };
}

function resolveOpexGroupFromReconcileCategory(catObj) {
  if (!catObj) return OPEX_GROUPS.OTHER;
  if (isSupplierFundTopupCategory(catObj)) return '';
  const biz = String(catObj.businessCategory || catObj.legacyBusinessCategory || '').toUpperCase();
  if (biz === BUSINESS_CATEGORIES.OPEX_SALARY) return OPEX_GROUPS.SALARY;
  if (biz === BUSINESS_CATEGORIES.OPEX_MARKETING) return OPEX_GROUPS.MARKETING;
  if (biz === BUSINESS_CATEGORIES.OPEX_OFFICE) return OPEX_GROUPS.OFFICE;
  const folded = foldReconcileStatusToken(`${catObj.id || ''} ${catObj.label || ''}`);
  if (folded.includes('luong') || folded.includes('nhan su') || folded.includes('bao hiem')) return OPEX_GROUPS.SALARY;
  if (folded.includes('marketing') || folded.includes('quang cao')) return OPEX_GROUPS.MARKETING;
  if (folded.includes('van phong') || folded.includes('thue vp') || folded.includes('co dinh')) return OPEX_GROUPS.OFFICE;
  return OPEX_GROUPS.OTHER;
}

function buildReconcileReviewQueueDocId(targetEnv, sourceGroup, rowIndex, txRefNormalized = '') {
  return cleanOpsDocId(
    `rec27_err_${targetEnv}_${sourceGroup}_r${rowIndex}_${txRefNormalized || 'noref'}`,
    96
  );
}

/**
 * M35.11 + Tab 36 (M01–M09): Strict single-row validator for 4-tab Reconcile 2027 statement rows.
 * Guarantees test/invalid rows (missing col J txRef, corrupted date `4,630,039,647`, wrong year)
 * NEVER become real vouchers, while supporting:
 *   - Valid 2027 uncoded inflows -> auto-PTC candidate (M04 / C04)
 *   - Outflows with PCxxxx -> Match-First candidate (M06 / C07)
 *   - Outflows with valid internal expense category & empty booking code -> Internal PC candidate (M06 / C07)
 *   - Bank payer name strictly from col H (3 standard tabs) / col O (TK PL) (M08 / C08)
 *   - Col AI (Director Party) & Col AJ (Reserve Fund Code) read from A2:AM5000 (M02 / C09)
 */
export function validateReconcile2027StatementRow(tabMetaOrId, rawValues = [], rowIndex = 2, opts = {}) {
  const tabMeta = typeof tabMetaOrId === 'string'
    ? resolveReconcile2027TabMeta(tabMetaOrId)
    : (tabMetaOrId?.id ? tabMetaOrId : resolveReconcile2027TabMeta(tabMetaOrId?.sheetTab || ''));
  if (!tabMeta) {
    return { ok: false, errorCode: 'INVALID_SHEET_TAB', rowColorState: 'red', skipRow: true };
  }
  const schema = RECONCILE_2027_4TAB_SCHEMA.tabs[tabMeta.id];
  const arr = Array.isArray(rawValues) ? rawValues : [];
  const dynCols = opts?.resolvedCols && typeof opts.resolvedCols === 'object' ? opts.resolvedCols : {};
  const debitCol = String(dynCols.debitCol || schema.debitCol).trim().toUpperCase();
  const creditCol = String(dynCols.creditCol || schema.creditCol).trim().toUpperCase();
  const getCol = (col) => (col ? String(arr[colLetterToIndex0(col)] ?? '').trim() : '');

  const rawDate = getCol(schema.dateCol);
  const isPl = schema.columnLayout === 'PL';
  const rawPostingDate = !isPl ? getCol('D') : '';
  const debitVndRaw = parseSheetMoneyVnd(getCol(debitCol));
  const creditVndRaw = parseSheetMoneyVnd(getCol(creditCol));
  const balanceCol = String(dynCols.balanceCol || schema.balanceCol || '').trim().toUpperCase();
  const balIdx = balanceCol ? colLetterToIndex0(balanceCol) : -1;
  const readArrBal = (rowArr) => (balIdx >= 0 && Array.isArray(rowArr) ? parseSheetBalanceVnd(rowArr[balIdx]) : null);
  const txRef = sanitizeOpsText(getCol(schema.txRefCol), 120);
  const description = sanitizeOpsText(getCol(schema.descriptionCol), 500);
  const bankPayerName = sanitizeOpsText(getCol(schema.partnerCol), 160);
  const confirmedCodeCell = getCol(schema.confirmCol);
  const suggestedCodeReadOnly = getCol(schema.suggestCol);
  const suggestionMatch = resolveReconcileSuggestionMatch({
    suggestedCodeCellReadOnly: suggestedCodeReadOnly,
    description
  });
  const category30 = getCol(schema.categoryCol);
  const noteCol = getCol(isPl ? 'Z' : 'O');
  const existingVoucherCode = getCol(isPl ? 'AC' : 'U');
  const existingVoucherStatus = getCol(isPl ? 'AD' : 'V');
  const allocatedColAE = getCol('AE');
  const directorParty = sanitizeOpsText(getCol('AI'), 120);
  const reserveFundCode = normalizeReserveFundCode(getCol('AJ'), { allowDynamic: true });
  const rawBooking2026AN = getCol('AN');
  const rawBooking2026AmountAO = getCol('AO');
  const hasBooking2026Token = Boolean(
    (rawBooking2026AmountAO && rawBooking2026AmountAO !== '0' && rawBooking2026AmountAO !== '-')
    || (rawBooking2026AN && !['false', '0', 'no', 'khong', '-', '—'].includes(foldReconcileStatusToken(rawBooking2026AN)))
  );

  // Completely blank row -> skip silently
  if (!rawDate && !debitVndRaw && !creditVndRaw && !txRef && !confirmedCodeCell && !description && !category30 && !hasBooking2026Token) {
    return { ok: false, isBlankRow: true, skipRow: true, errorCode: 'EMPTY_ROW', rowColorState: 'white', rowIndex, tabMeta, schema };
  }

  const txDateIso = parseReconcile2027StrictDateIso(rawDate);
  const postingDateIso = rawPostingDate ? parseReconcile2027StrictDateIso(rawPostingDate) : '';
  const direction = creditVndRaw > 0 && debitVndRaw === 0
    ? BANK_TX_DIRECTIONS.IN
    : (debitVndRaw > 0 && creditVndRaw === 0 ? BANK_TX_DIRECTIONS.OUT : '');
  const amountVndRaw = direction === BANK_TX_DIRECTIONS.IN ? creditVndRaw : (direction === BANK_TX_DIRECTIONS.OUT ? debitVndRaw : 0);
  const amountRecovery = amountVndRaw > 0
    ? recoverLocaleAmountByBalanceDiff(amountVndRaw, {
        prevBalanceVnd: opts?.prevBalanceVnd !== undefined ? opts.prevBalanceVnd : readArrBal(opts?.prevRowValues),
        currBalanceVnd: opts?.currBalanceVnd !== undefined ? opts.currBalanceVnd : readArrBal(arr),
        nextBalanceVnd: opts?.nextBalanceVnd !== undefined ? opts.nextBalanceVnd : readArrBal(opts?.nextRowValues),
        balDelta: opts?.balDelta
      })
    : { amountVnd: 0, originalAmountVnd: 0, recovered: false, suspect: false, flag: '', warningCode: '', balDelta: null, needsAccountantReview: false };
  const amountVnd = amountRecovery.amountVnd;
  const debitVnd = (direction === BANK_TX_DIRECTIONS.OUT && debitVndRaw > 0 && amountRecovery.recovered) ? amountVnd : debitVndRaw;
  const creditVnd = (direction === BANK_TX_DIRECTIONS.IN && creditVndRaw > 0 && amountRecovery.recovered) ? amountVnd : creditVndRaw;
  const supplierTopup = detectSupplierTopupOutflow({
    direction,
    debitVnd,
    creditVnd,
    bankPayerName,
    description,
    note: noteCol
  });

  const base = {
    rowIndex,
    tabMeta,
    schema,
    sourceGroup: tabMeta.id,
    sheetTab: schema.sheetTab,
    gid: schema.gid,
    isPl,
    rawDate,
    txDateIso,
    postingDateIso,
    txRef,
    txRefNormalized: normalizeReconcileTxRef(txRef),
    debitVnd,
    creditVnd,
    direction,
    amountVnd,
    ...(amountRecovery.flag ? {
      amountRecoveryFlag: amountRecovery.flag,
      moneyLocaleWarning: amountRecovery.warningCode,
      recoveredByBalanceDiff: amountRecovery.recovered,
      originalAmountVnd: amountRecovery.originalAmountVnd,
      balanceDiffEvidenceVnd: amountRecovery.balDelta,
      needsAccountantReview: amountRecovery.needsAccountantReview
    } : {}),
    description,
    partnerCol: schema.partnerCol,
    bankPayerName,
    payerName: bankPayerName,
    confirmedCodeCell,
    suggestedCodeReadOnly,
    matchSource: suggestionMatch.matchSource,
    fallbackSuggestedCodes: suggestionMatch.matchSource === RECONCILE_MATCH_SOURCES.REGEX_FALLBACK ? suggestionMatch.suggestedCodes : [],
    aiPending: suggestionMatch.aiPending,
    brokenOrderFragments: suggestionMatch.brokenFragments,
    category30,
    note: noteCol,
    directorParty,
    reserveFundCode,
    rawBooking2026AN,
    rawBooking2026AmountAO,
    existingVoucherCode,
    existingVoucherStatus,
    allocatedColAE,
    isSupplierFundTopup: Boolean(supplierTopup?.matched),
    supplierTopupCode: supplierTopup?.supplierCode || '',
    supplierTopupKey: supplierTopup?.supplierKey || '',
    supplierTopupLabel: supplierTopup?.supplierLabel || '',
    suggestedCategory30Id: supplierTopup?.category30Id || '',
    suggestedCategory30Label: supplierTopup?.category30Label || ''
  };

  if (!rawDate) {
    return { ...base, ok: false, errorCode: 'MISSING_TX_DATE', rowColorState: 'white', statusLabel: 'Thiếu ngày giao dịch' };
  }
  if (!txDateIso) {
    return { ...base, ok: false, errorCode: 'INVALID_TX_DATE', rowColorState: 'red', statusLabel: 'Sai định dạng ngày' };
  }
  if (!txRef) {
    return { ...base, ok: false, errorCode: 'MISSING_TX_REF', rowColorState: 'white', statusLabel: 'Thiếu mã bút toán' };
  }
  if (!direction || amountVnd <= 0) {
    return { ...base, ok: false, errorCode: 'INVALID_AMOUNT', rowColorState: 'white', statusLabel: 'Thiếu hoặc lỗi số tiền' };
  }

  // KT37.05: Evaluate Booking 2026 cols AN & AO BEFORE any PTC / PC / order matching logic!
  const b26Check = evaluateBooking2026RowClassification({
    rawAn: rawBooking2026AN,
    rawAo: rawBooking2026AmountAO,
    txAmountVnd: amountVnd,
    reserveFundCode,
    category30
  });
  if (!b26Check.ok) {
    return {
      ...base,
      booking2026Classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
      isBooking2026: false,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: amountVnd,
      ok: false,
      errorCode: b26Check.errorCode,
      rowColorState: 'red',
      statusLabel: b26Check.message || 'Lỗi Booking 2026 (AN:AO)'
    };
  }
  Object.assign(base, {
    booking2026Classification: b26Check.booking2026Classification,
    isBooking2026: b26Check.isBooking2026,
    isPureBooking2026: b26Check.isPureBooking2026,
    isMixedBooking2026: b26Check.isMixedBooking2026,
    booking2026AmountVnd: b26Check.booking2026AmountVnd,
    allocatable2027Vnd: b26Check.allocatable2027Vnd
  });
  // PURE Booking 2026 (AN=TRUE): NEVER becomes auto-PTC or creates PT/PC 2027; kept intact in bank statement!
  if (b26Check.isPureBooking2026) {
    return {
      ...base,
      ok: true,
      isAutoPtcCandidate: false,
      isClassifiedBooking2026: true,
      outcome: 'CLASSIFIED_BOOKING_2026',
      errorCode: '',
      rowColorState: 'booking_2026',
      statusLabel: 'Booking 2026 (ngoài sổ 2027)'
    };
  }

  // Match-First PCxxxx detection on outflow rows (col L/W or bank memo) — M06 / C07
  if (direction === BANK_TX_DIRECTIONS.OUT) {
    const pcExtract = extractPcVoucherCodeFromRow({ confirmedCodeCell, description });
    if (pcExtract.ambiguous) {
      return {
        ...base,
        ok: false,
        errorCode: 'AMBIGUOUS_PC_CODE',
        rowColorState: 'red',
        statusLabel: 'Trùng nhiều mã PC (chờ Lan Anh)'
      };
    }
    if (pcExtract.pcNo) {
      if (category30) {
        const catCheck = validateReconcile2027CategoryDirection(category30, direction);
        if (!catCheck.ok) {
          return { ...base, ok: false, errorCode: catCheck.errorCode, rowColorState: 'red', statusLabel: 'Sai chiều mục Thu/Chi' };
        }
      }
      return {
        ...base,
        ok: true,
        isPcMatchFirstCandidate: true,
        matchedPcCode: pcExtract.pcNo,
        pcCodeSource: pcExtract.source,
        errorCode: '',
        rowColorState: 'white',
        statusLabel: `Đủ điều kiện khớp ${pcExtract.pcNo}`
      };
    }
  }

  if (!confirmedCodeCell) {
    if (category30) {
      const catCheck = validateReconcile2027CategoryDirection(category30, direction);
      if (!catCheck.ok) {
        return { ...base, ok: false, errorCode: catCheck.errorCode, rowColorState: 'red', statusLabel: 'Sai chiều mục Thu/Chi' };
      }
      // v6.11.65 (Item #7): Non-order Office Income (4 office categories, IN-only) on col N / Y
      if (catCheck.category && isOfficeIncomeCategory(catCheck.category) && direction === BANK_TX_DIRECTIONS.IN) {
        const officeBranchCode = String(catCheck.category.officeBranchCode || '');
        return {
          ...base,
          ok: true,
          isOfficeIncomeNonOrder: true,
          officeIncomeCategory: catCheck.category,
          category30Id: catCheck.category.id,
          category30Label: catCheck.category.label,
          businessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
          officeBranchCode,
          branchCode: officeBranchCode,
          errorCode: '',
          rowColorState: 'white',
          statusLabel: 'Thu văn phòng (ngoài đơn)'
        };
      }
      // Tab 36 M06 / C07: Internal operating expense or Supplier Fund Top-up (NAP_QUY_NCC / COC_TRA_TRUOC_NCC) without booking code
      if (catCheck.category && direction === BANK_TX_DIRECTIONS.OUT) {
        const isTopupCat = isSupplierFundTopupCategory(catCheck.category);
        return {
          ...base,
          ok: true,
          isInternalExpenseNonOrder: true,
          internalExpenseCategory: catCheck.category,
          category30Id: catCheck.category.id,
          category30Label: catCheck.category.label,
          voucherScope: isTopupCat ? VOUCHER_SCOPES.SUPPLIER_FUND_TOPUP : VOUCHER_SCOPES.OPERATING_EXPENSE,
          businessCategory: isTopupCat
            ? BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE
            : (catCheck.category.businessCategory || catCheck.category.legacyBusinessCategory || BUSINESS_CATEGORIES.OPEX_OTHER),
          opexGroup: isTopupCat ? '' : resolveOpexGroupFromReconcileCategory(catCheck.category),
          isSupplierFundTopup: isTopupCat || base.isSupplierFundTopup,
          errorCode: '',
          rowColorState: 'white',
          statusLabel: isTopupCat
            ? (base.supplierTopupCode ? `Nạp quỹ NCC (${base.supplierTopupCode})` : 'Nạp quỹ / Cọc NCC')
            : 'Chi nội bộ (không mã đơn)'
        };
      }
    }
    // Tab 36 M04 / C04: Valid incoming credit row with empty col L/W -> auto-create PTC (unallocated cash receipt)
    if (direction === BANK_TX_DIRECTIONS.IN) {
      return {
        ...base,
        ok: true,
        isAutoPtcCandidate: true,
        errorCode: '',
        rowColorState: 'white',
        statusLabel: 'Tiền vào chưa mã — tự lập PTC'
      };
    }
    return { ...base, ok: false, errorCode: 'MISSING_CONFIRMED_CODE', rowColorState: 'white', statusLabel: 'Chưa xác nhận mã' };
  }

  if (category30) {
    const catCheck = validateReconcile2027CategoryDirection(category30, direction);
    if (!catCheck.ok) {
      return { ...base, ok: false, errorCode: catCheck.errorCode, rowColorState: 'red', statusLabel: 'Sai chiều mục Thu/Chi' };
    }
    if (catCheck.category && isOfficeIncomeCategory(catCheck.category)) {
      const officeBranchCode = String(catCheck.category.officeBranchCode || '');
      return {
        ...base,
        ok: true,
        officeIncomeCategory: catCheck.category,
        category30Id: catCheck.category.id,
        category30Label: catCheck.category.label,
        businessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
        officeBranchCode,
        branchCode: officeBranchCode,
        errorCode: '',
        rowColorState: 'white',
        statusLabel: 'Đủ điều kiện kiểm mã'
      };
    }
  }

  return { ...base, ok: true, errorCode: '', rowColorState: 'white', statusLabel: 'Đủ điều kiện kiểm mã' };
}

/**
 * v6.11.77 (Tab 36 P0 M01–M09): Full 2-way 4-tab sync (`sync_reconcile_2027_sheet`):
 *   - 1 `values:batchGet` reading `A2:AM5000` across ALL 4 real sources (`TK công ty`, `TK PL`, `TK NTS`, `Nguồn khác`)
 *   - 3-Class RAM Pre-Filter (`TERMINAL_GREEN` skip 0-read / `ACTIVE_CANDIDATE` / `PENDING_OR_ERROR`) + Per-Tab Fair Quota + `cursor`
 *   - Keeps total subrequests strictly <= 9 per turn (well under budget ceiling 12)
 *   - Shared `CanonicalTxLockId` lock anti-Dual-PT with `tingee-webhook` & `ops-sheet-bridge` + Half-Committed Sheet-Truth Recovery
 *   - Queues ALL error/incomplete/wrong-year/duplicate rows into `ops_reconcile_review_queue` (0 silent drop!)
 *   - Auto-creates `PTC` for valid uncoded 2027 inflows and Re-opens `PTC -> PT` when accountant fills col L/W
 *   - Match-First `PCxxxx` via `debitAutoPcEngine.js` (0 duplicate PC) + Internal expenses without booking code
 *   - Preserves `TK PL!U:W` 100% untouched (writes ONLY `AC:AD` on `TK PL`, `U:W` on 3 standard tabs)
 *   - Extracts `bankPayerName` strictly from col H (3 standard tabs) / col O (`TK PL`)
 */
async function handleSyncReconcile2027Sheet(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders, waitUntil = null) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const dryRun = body?.dryRun === true;
  const maxBatchRows = Math.max(1, Math.min(RECONCILE_2027_MAX_BATCH_ROWS, Math.floor(Number(body?.maxRows ?? body?.batchSize) || RECONCILE_2027_MAX_BATCH_ROWS)));
  const targetYear = Math.floor(Number(body?.targetYear) || 2027);
  const enforceYear2027 = body?.allowNon2027 !== true;

  const writable = resolveReconcile2027WritableSheetId(env, config, body?.sheetId || '');
  if (!writable.ok) {
    return jsonResponse(
      { ok: false, error: writable.errorCode, message: writable.message },
      writable.errorCode.includes('FORBIDDEN') ? 403 : 400,
      corsHeaders
    );
  }
  const sheetId = writable.sheetId;

  const requestedTabs = Array.isArray(body?.tabs) && body.tabs.length
    ? body.tabs.map((t) => resolveReconcile2027TabMeta(t)).filter(Boolean)
    : RECONCILE_2027_SOURCE_TABS.map((s) => resolveReconcile2027TabMeta(s.sourceGroup)).filter(Boolean);
  if (!requestedTabs.length) {
    return jsonResponse({ ok: false, error: 'INVALID_SHEET_TAB', message: 'Không có tab hợp lệ trong 4 tab Đối soát 2027.' }, 400, corsHeaders);
  }

  // Parse cursor (supports opaque JSON string or object `{ doneRowsByTab: { [sheetTab]: number[] } }`)
  const priorDoneByTab = new Map();
  if (body?.cursor) {
    let parsedCursor = body.cursor;
    if (typeof parsedCursor === 'string') {
      try { parsedCursor = JSON.parse(parsedCursor); } catch { parsedCursor = null; }
    }
    const rawMap = parsedCursor?.doneRowsByTab && typeof parsedCursor.doneRowsByTab === 'object'
      ? parsedCursor.doneRowsByTab
      : null;
    if (rawMap) {
      for (const [tabKey, rowArr] of Object.entries(rawMap)) {
        if (Array.isArray(rowArr)) {
          priorDoneByTab.set(tabKey, new Set(rowArr.map((n) => Math.floor(Number(n) || 0)).filter((n) => n >= 2)));
        }
      }
    }
  }

  let subrequestCount = 0;
  let sheetsToken = '';
  let batchEndColIndex = 41;
  let batchColWidthUsed = 'AO';
  const tabValuesByName = new Map();

  if (body?.tabValues && typeof body.tabValues === 'object') {
    for (const tabMeta of requestedTabs) {
      const vals = body.tabValues[tabMeta.sheetTab] || body.tabValues[tabMeta.id] || [];
      tabValuesByName.set(tabMeta.sheetTab, Array.isArray(vals) ? vals : []);
    }
  } else {
    if (!String(env?.FB_SA_CLIENT_EMAIL || '').trim() || !String(env?.FB_SA_PRIVATE_KEY || '').trim()) {
      return jsonResponse(
        { ok: false, error: 'MISSING_SA_CREDENTIALS', message: 'Chưa cấu hình FB_SA_CLIENT_EMAIL / FB_SA_PRIVATE_KEY.' },
        503,
        corsHeaders
      );
    }
    sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
    // Read full width A2:AO5000 with dynamic fallback A2:AN5000 -> A2:AM5000 if live Sheet is 39/40 cols!
    const bgRes = await fetchReconcile2027TabsBatchGetWithFallback(env, sheetId, requestedTabs, sheetsToken, fetcher, {
      rowRange: 'A2',
      endRow: 5000,
      valueRenderOption: 'FORMATTED_VALUE'
    });
    subrequestCount += bgRes.attempts || 1;
    if (!bgRes.ok) {
      return jsonResponse(
        { ok: false, error: bgRes.error, detail: bgRes.detail || '', message: 'Không đọc được 4 tab Đối soát 2027 từ Google Sheets.' },
        bgRes.status || 502,
        corsHeaders
      );
    }
    batchEndColIndex = bgRes.endColumnIndex || 39;
    batchColWidthUsed = bgRes.colWidthUsed || 'AM';
    const vRanges = Array.isArray(bgRes.json?.valueRanges) ? bgRes.json.valueRanges : [];
    for (let i = 0; i < requestedTabs.length; i += 1) {
      tabValuesByName.set(requestedTabs[i].sheetTab, Array.isArray(vRanges[i]?.values) ? vRanges[i].values : []);
    }
  }

  // Stage 1 (Pure RAM, 0 Firestore reads):
  //   - Compute Sheet-Truth txRef occurrence counts per tab (for 4-branch Half-Committed Recovery vs Duplicate detection)
  //   - Skip TERMINAL_GREEN rows (0 Firestore reads, 0 batch budget consumed)
  //   - Fairly select up to maxBatchRows across all 4 tabs (prioritizing ACTIVE_CANDIDATE rows so errors cannot starve valid rows)
  let skippedTerminalGreenCount = 0;
  const tabTxRefCountsByTab = new Map();
  const tabFirstRowByTxRef = new Map();
  const tabPools = [];

  for (const tabMeta of requestedTabs) {
    const rawRows = tabValuesByName.get(tabMeta.sheetTab) || [];
    const txRefCounts = new Map();
    const firstRowForRef = new Map();
    const parsedAll = [];

    for (let idx = 0; idx < rawRows.length; idx += 1) {
      const rowIndex = idx + 2;
      const v = validateReconcile2027StatementRow(tabMeta, rawRows[idx], rowIndex, {
        prevRowValues: idx > 0 ? rawRows[idx - 1] : null,
        nextRowValues: idx + 1 < rawRows.length ? rawRows[idx + 1] : null
      });
      if (v.isBlankRow) continue;
      if (v.txRefNormalized) {
        txRefCounts.set(v.txRefNormalized, (txRefCounts.get(v.txRefNormalized) || 0) + 1);
        if (!firstRowForRef.has(v.txRefNormalized)) {
          firstRowForRef.set(v.txRefNormalized, rowIndex);
        }
      }
      parsedAll.push(v);
    }
    tabTxRefCountsByTab.set(tabMeta.sheetTab, txRefCounts);
    tabFirstRowByTxRef.set(tabMeta.sheetTab, firstRowForRef);

    const doneSet = priorDoneByTab.get(tabMeta.sheetTab) || new Set();
    const activeItems = [];
    const errorItems = [];
    for (const v of parsedAll) {
      const occCount = v.txRefNormalized ? (txRefCounts.get(v.txRefNormalized) || 1) : 1;
      v.totalOccurrencesInTab = occCount;
      v.isSecondOrLaterDuplicateInTab = Boolean(
        v.txRefNormalized
        && occCount > 1
        && firstRowForRef.get(v.txRefNormalized) !== v.rowIndex
      );

      if (doneSet.has(v.rowIndex)) continue;

      if (isReconcile2027TerminalGreenRow(v, occCount)) {
        skippedTerminalGreenCount += 1;
        continue;
      }

      if (v.ok && !v.isSecondOrLaterDuplicateInTab) {
        activeItems.push(v);
      } else {
        errorItems.push(v);
      }
    }
    // Preserve natural sheet order when total fits in one turn; prioritize active rows first when spanning turns
    tabPools.push({
      tabMeta,
      sheetTab: tabMeta.sheetTab,
      activeItems,
      errorItems,
      totalPending: activeItems.length + errorItems.length
    });
  }

  const totalPendingAllTabs = tabPools.reduce((s, p) => s + p.totalPending, 0);
  const selectedRawRows = [];
  if (totalPendingAllTabs <= maxBatchRows) {
    // Everything fits in 1 turn -> preserve exact natural row order per tab
    for (const pool of tabPools) {
      const combined = [...pool.activeItems, ...pool.errorItems].sort((a, b) => a.rowIndex - b.rowIndex);
      selectedRawRows.push(...combined);
    }
  } else {
    // Per-Tab Fair Quota: guarantee all 4 tabs make progress on Turn 1 without starvation!
    // Pass A: Fairly pull ACTIVE_CANDIDATE rows across all tabs first
    let remainingBudget = maxBatchRows;
    const pickedByTab = new Map(tabPools.map((p) => [p.sheetTab, []]));

    const distributeRoundRobin = (fieldName) => {
      let progress = true;
      while (remainingBudget > 0 && progress) {
        progress = false;
        const activePools = tabPools.filter((p) => p[fieldName].length > 0);
        if (!activePools.length) break;
        const fairSlice = Math.max(1, Math.floor(remainingBudget / activePools.length));
        for (const pool of activePools) {
          if (remainingBudget <= 0) break;
          const take = Math.min(pool[fieldName].length, fairSlice, remainingBudget);
          if (take > 0) {
            const items = pool[fieldName].splice(0, take);
            pickedByTab.get(pool.sheetTab).push(...items);
            remainingBudget -= take;
            progress = true;
          }
        }
      }
    };

    distributeRoundRobin('activeItems');
    distributeRoundRobin('errorItems');

    for (const pool of tabPools) {
      const rowsForTab = pickedByTab.get(pool.sheetTab) || [];
      rowsForTab.sort((a, b) => a.rowIndex - b.rowIndex);
      selectedRawRows.push(...rowsForTab);
    }
  }

  const remainingAfterTurn = Math.max(0, totalPendingAllTabs - selectedRawRows.length);
  const hasMore = remainingAfterTurn > 0;
  let nextCursor = null;
  if (hasMore) {
    const doneRowsByTab = {};
    for (const pool of tabPools) {
      const prevSet = priorDoneByTab.get(pool.sheetTab) || new Set();
      const merged = new Set(prevSet);
      for (const r of selectedRawRows) {
        if (r.sheetTab === pool.sheetTab) merged.add(r.rowIndex);
      }
      if (merged.size > 0) {
        doneRowsByTab[pool.sheetTab] = Array.from(merged).sort((a, b) => a - b);
      }
    }
    nextCursor = { doneRowsByTab };
  }

  // Stage 1b: Build lock/order/PC read lists for selected rows
  const scannedRows = [];
  const seenAccountTxRef = new Set();
  const candidateOrderCodeSet = new Set();
  const candidatePcCodeSet = new Set();
  const candidateTxUseKeySet = new Set();
  const lockCheckSpecs = [];

  for (const v of selectedRawRows) {
    if (!v.ok) {
      scannedRows.push({
        ...v,
        outcome: v.rowColorState === 'red' ? 'ERROR' : 'MISSING_INFO',
        queueForReview: true
      });
      continue;
    }

    const acctRefKey = `${v.sourceGroup}::${v.txRefNormalized}`;
    if (v.isSecondOrLaterDuplicateInTab || seenAccountTxRef.has(acctRefKey)) {
      scannedRows.push({
        ...v,
        ok: false,
        outcome: 'DUPLICATE',
        errorCode: 'DUPLICATE_TX_REF',
        rowColorState: 'red',
        statusLabel: 'Trùng bút toán trong tài khoản',
        queueForReview: true
      });
      continue;
    }
    seenAccountTxRef.add(acctRefKey);

    const idemKey = await computeReconcile2027L1KeyAsync({
      bankAccountKey: v.sourceGroup,
      txRefNormalized: v.txRefNormalized,
      txDateIso: v.txDateIso,
      direction: v.direction,
      amountVnd: v.amountVnd
    });
    const recLockDocId = cleanOpsDocId(`${targetEnv}_${idemKey}`, 120);
    const canonicalTxLockId = buildCanonicalTxLockId(v.sourceGroup, v.txRefNormalized, targetEnv);
    const qrLockKey = buildQrBankEventLockKey(v.sourceGroup, v.txRefNormalized);

    if (v.isClassifiedBooking2026 === true || v.isOfficeIncomeNonOrder === true || v.isInternalExpenseNonOrder === true || v.isAutoPtcCandidate === true) {
      lockCheckSpecs.push({ rowPos: scannedRows.length, idemKey, recLockDocId, canonicalTxLockId, qrLockKey });
      scannedRows.push({
        ...v,
        ok: true,
        outcome: v.isClassifiedBooking2026 === true ? 'CLASSIFIED_BOOKING_2026' : 'CANDIDATE',
        allocParse: { ok: true, allocations: [], singleCodeImplicit: false },
        idemKey,
        recLockDocId,
        canonicalTxLockId,
        qrLockKey
      });
      continue;
    }

    if (v.isPcMatchFirstCandidate === true && v.matchedPcCode) {
      const txUseIdemKey = buildDebitTxUseIdemKey(targetEnv, `${v.sourceGroup}_${v.txRefNormalized}`);
      candidatePcCodeSet.add(v.matchedPcCode);
      if (txUseIdemKey) candidateTxUseKeySet.add(txUseIdemKey);
      lockCheckSpecs.push({ rowPos: scannedRows.length, idemKey, recLockDocId, canonicalTxLockId, qrLockKey });
      scannedRows.push({
        ...v,
        ok: true,
        outcome: 'CANDIDATE',
        allocParse: { ok: true, allocations: [], singleCodeImplicit: false },
        txUseIdemKey,
        idemKey,
        recLockDocId,
        canonicalTxLockId,
        qrLockKey
      });
      continue;
    }

    const allocParse = parseMultiTypeOrderAllocationCell(v.confirmedCodeCell, {
      expectedAmount: v.isMixedBooking2026 ? v.allocatable2027Vnd : v.amountVnd,
      allowPartialSurplus: true,
      allowSingleCodeImplicit: true
    });
    if (!allocParse.ok) {
      scannedRows.push({
        ...v,
        ok: false,
        outcome: 'ERROR',
        errorCode: allocParse.errorCode || 'INVALID_ALLOCATION_CELL',
        rowColorState: 'red',
        statusLabel: allocParse.errorCode === 'ALLOCATION_EXCEEDS_AMOUNT' ? 'Phân bổ vượt tiền GD' : 'Sai cú pháp mã đơn',
        queueForReview: true
      });
      continue;
    }

    for (const a of (allocParse.allocations || [])) {
      candidateOrderCodeSet.add(a.orderCode);
    }

    lockCheckSpecs.push({ rowPos: scannedRows.length, idemKey, recLockDocId, canonicalTxLockId, qrLockKey });
    scannedRows.push({
      ...v,
      ok: true,
      outcome: 'CANDIDATE',
      allocParse,
      idemKey,
      recLockDocId,
      canonicalTxLockId,
      qrLockKey
    });
  }

  // Stage 2: 1 SINGLE Firestore batchGet for ALL candidate orders + PC vouchers + txdebit_use locks + CanonicalTxLockId + legacy locks + closures!
  const orderCodesList = Array.from(candidateOrderCodeSet);
  const pcCodesList = Array.from(candidatePcCodeSet);
  const txUseKeysList = Array.from(candidateTxUseKeySet);
  const periodYms = Array.from(new Set(scannedRows.filter((r) => r.txDateIso).map((r) => r.txDateIso.slice(0, 7))));
  const batchReadNames = [
    ...orderCodesList.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c)),
    ...pcCodesList.map((c) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, c)),
    ...txUseKeysList.map((k) => fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, k)),
    ...lockCheckSpecs.filter((l) => l.canonicalTxLockId).map((l) => fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, l.canonicalTxLockId)),
    ...lockCheckSpecs.map((l) => fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, l.recLockDocId)),
    ...lockCheckSpecs.map((l) => fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, cleanOpsDocId(`rec_l1_${targetEnv}_${l.idemKey}`, 120))),
    ...lockCheckSpecs.filter((l) => l.qrLockKey).map((l) => fsDocName(env, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, l.qrLockKey)),
    ...periodYms.map((ym) => fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, cleanOpsDocId(`${targetEnv}_period_${ym}`, 64)))
  ];
  const uniqueReadNames = Array.from(new Set(batchReadNames));
  let fsSnapMap = new Map();
  if (uniqueReadNames.length > 0) {
    subrequestCount += 1;
    fsSnapMap = await fsBatchGetDocs(env, saToken, uniqueReadNames, null, fetcher).catch(() => new Map());
  }

  // Stage 3: Evaluate each candidate against orders, existing PCs, unified locks, Sheet-Truth recovery, closures & year 2027 guard
  const ordersWorking = new Map();
  for (const c of orderCodesList) {
    const snap = fsSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
    if (snap?.exists && snap.data) {
      ordersWorking.set(c, { ...snap.data, orderCode: snap.data.orderCode || c });
    }
  }
  const existingPcWorking = new Map();
  for (const pcNo of pcCodesList) {
    const snap = fsSnapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, pcNo));
    if (snap?.exists && snap.data) {
      existingPcWorking.set(pcNo, { ...snap.data, voucherNo: snap.data.voucherNo || pcNo });
    }
  }
  const activeTxUseLocksWorking = new Map();
  for (const k of txUseKeysList) {
    const snap = fsSnapMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, k));
    if (snap?.exists && snap.data) {
      activeTxUseLocksWorking.set(k, snap.data);
    }
  }

  const readyToCommit = [];
  const statementVerifyRows = [];
  const recoveredLocksToMarkSynced = [];

  for (const row of scannedRows) {
    if (row.outcome === 'CLASSIFIED_BOOKING_2026') {
      const canonicalLockSnap = row.canonicalTxLockId
        ? fsSnapMap.get(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, row.canonicalTxLockId))
        : null;
      const recLockSnap = fsSnapMap.get(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, row.recLockDocId));
      const dupLock = (canonicalLockSnap?.exists && canonicalLockSnap.data)
        || (recLockSnap?.exists && recLockSnap.data)
        || null;
      if (dupLock) {
        const existingVoucher = String(dupLock.voucherNo || (Array.isArray(dupLock.voucherNos) && dupLock.voucherNos[0]) || '').trim();
        const isReal2027Voucher = dupLock.voucherType !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT
          && dupLock.voucherType !== 'BOOKING_2026'
          && Boolean(existingVoucher)
          && !existingVoucher.startsWith('PTC');
        if (isReal2027Voucher) {
          row.ok = false;
          row.outcome = 'ERROR';
          row.errorCode = 'BOOKING_2026_HAS_2027_VOUCHER';
          row.rowColorState = 'red';
          row.statusLabel = `Xung đột: đã có phiếu 2027 (${existingVoucher})`;
          row.queueForReview = true;
          continue;
        }
        if (dupLock.voucherType === 'BOOKING_2026') {
          row.rowColorState = 'booking_2026';
          row.statusLabel = 'Booking 2026 (ngoài sổ 2027)';
          continue;
        }
        if (dupLock.voucherType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || existingVoucher.startsWith('PTC')) {
          row.reopenPtcLock = { ...dupLock, ptcVoucherNo: existingVoucher };
        }
      }
      row.resolvedAllocs = [];
      row.totalAllocated = 0;
      row.surplusAmount = 0;
      row.isPartialSurplus = false;
      row.rowColorState = 'booking_2026';
      row.statusLabel = 'Booking 2026 (ngoài sổ 2027)';
      readyToCommit.push(row);
      continue;
    }
    if (row.outcome !== 'CANDIDATE') continue;

    // Unified 4-layer lock lookup (CanonicalTxLockId + recLockDocId + rec_l1_* + legacy qr_*)
    const canonicalLockSnap = row.canonicalTxLockId
      ? fsSnapMap.get(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, row.canonicalTxLockId))
      : null;
    const recLockSnap = fsSnapMap.get(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, row.recLockDocId));
    const l1Snap = fsSnapMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, cleanOpsDocId(`rec_l1_${targetEnv}_${row.idemKey}`, 120)));
    const qrSnap = row.qrLockKey ? fsSnapMap.get(fsDocName(env, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, row.qrLockKey)) : null;

    const dupLock = (canonicalLockSnap?.exists && canonicalLockSnap.data)
      || (recLockSnap?.exists && recLockSnap.data)
      || (l1Snap?.exists && l1Snap.data)
      || (qrSnap?.exists && qrSnap.data)
      || null;

    if (dupLock) {
      const existingVoucher = String(
        (Array.isArray(dupLock.voucherNos) && dupLock.voucherNos[0])
        || dupLock.voucherNo
        || dupLock.ptcVoucherNo
        || row.existingVoucherCode
        || ''
      ).trim();
      const isExistingPtc = dupLock.voucherType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || existingVoucher.startsWith('PTC');

      // Case 1: Re-open existing PTC when Lan Anh fills col L/W (C04)
      if (isExistingPtc && !row.isAutoPtcCandidate && (row.confirmedCodeCell || row.isOfficeIncomeNonOrder)) {
        row.reopenPtcLock = { ...dupLock, ptcVoucherNo: existingVoucher };
      } else if (isExistingPtc && row.isAutoPtcCandidate) {
        // Already has PTC and col L/W is still empty -> keep existing PTC (0 duplicate PTC!)
        row.ok = false;
        row.outcome = 'EXISTING_PTC';
        row.voucherNo = existingVoucher;
        row.rowColorState = 'white';
        row.statusLabel = `PTC Chờ mã đơn (${existingVoucher})`;
        continue;
      } else if (
        (dupLock.source === 'tingee_webhook' || dupLock.source === 'mb_vietqr_webhook' || dupLock.sourceType === 'mb_vietqr_webhook')
        && dupLock.voucherType === VOUCHER_TYPES.RECEIPT
      ) {
        // Case 2: Shared CanonicalTxLockId cross-reconciliation with Tingee Webhook PT (C01)!
        // Strictly validates direction, account, exact amount, order, and duplicate ref; NEVER creates a 2nd PT or 2nd QR point!
        const qrMatch = evaluateTingeeQrStatementReconcileMatch({ row, existingLock: dupLock });
        if (!qrMatch.ok) {
          row.ok = false;
          row.outcome = qrMatch.outcome;
          row.errorCode = qrMatch.errorCode;
          row.rowColorState = 'red';
          row.statusLabel = qrMatch.statusLabel;
          row.qrReconcileStatusLabel = '';
          row.queueForReview = true;
          continue;
        }
        row.ok = true;
        row.outcome = 'STATEMENT_VERIFIED_EXISTING_PT';
        row.voucherNo = existingVoucher;
        row.rowColorState = 'green';
        row.statusLabel = qrMatch.statusLabel;
        row.qrReconcileStatusLabel = qrMatch.qrReconcileStatusLabel;
        row.verifyLockDoc = dupLock;
        if (qrMatch.needsPatchVerify) {
          statementVerifyRows.push(row);
        }
        continue;
      } else if (
        row.totalOccurrencesInTab === 1
        && !row.existingVoucherCode
        && (dupLock.writebackState === 'PENDING_SHEET_WRITEBACK' || dupLock.sheetWritebackSucceeded === false)
      ) {
        // Case 3: Branch 3 Sheet-Truth Count Half-Committed Recovery (C11)!
        // Firestore committed PT/PC earlier but Sheets batchUpdate failed (503) -> write back green voucher, 0 duplicate PT, 0 red error!
        row.ok = true;
        row.outcome = 'RECOVERED_SHEET_WRITEBACK';
        row.recoveredWriteback = true;
        row.voucherNo = existingVoucher;
        row.totalAllocated = Number(dupLock.allocatedTotalVnd ?? dupLock.amountVnd ?? row.amountVnd) || row.amountVnd;
        row.rowColorState = 'green';
        row.statusLabel = dupLock.statusLabel || `Đã lập ${existingVoucher}`;
        recoveredLocksToMarkSynced.push({
          canonicalTxLockId: row.canonicalTxLockId,
          recLockDocId: row.recLockDocId,
          lockDoc: dupLock
        });
        continue;
      } else {
        // Case 4: Standard idempotent replay / already synced
        row.ok = false;
        row.outcome = 'DUPLICATE_REOPEN';
        row.errorCode = 'DUPLICATE_TX_REF';
        row.voucherNo = existingVoucher;
        row.rowColorState = existingVoucher ? 'green' : 'red';
        row.statusLabel = existingVoucher ? `Đã lập ${existingVoucher}` : 'Trùng bút toán đã đối soát';
        continue;
      }
    }

    // Closed-period guard (checked BEFORE Year-2027 guard so explicitly closed prior periods return PERIOD_CLOSED_ADJUSTMENT_REQUIRED)
    const ym = row.txDateIso.slice(0, 7);
    const closureSnap = fsSnapMap.get(fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, cleanOpsDocId(`${targetEnv}_period_${ym}`, 64)));
    if (closureSnap?.exists && closureSnap.data && String(closureSnap.data.status || '').toLowerCase() === 'closed') {
      row.ok = false;
      row.outcome = 'CLOSED_PERIOD_ADJUSTMENT_REQUIRED';
      row.errorCode = 'PERIOD_CLOSED_ADJUSTMENT_REQUIRED';
      row.requiresOpenPeriodAdjustment = true;
      row.rowColorState = 'red';
      row.statusLabel = 'Kỳ đã khóa — lập điều chỉnh kỳ mở chờ Founder duyệt';
      row.queueForReview = true;
      continue;
    }

    // Tab 36 M03 / C03: Year-2027 Guard -> block non-2027 rows & push into ops_reconcile_review_queue!
    const txYear = Number(row.txDateIso.slice(0, 4));
    if (enforceYear2027 && txYear !== targetYear) {
      row.ok = false;
      row.outcome = 'ERROR';
      row.errorCode = 'WRONG_YEAR_NOT_2027';
      row.rowColorState = 'red';
      row.statusLabel = `Giao dịch năm ${txYear} không thuộc kỳ ${targetYear}`;
      row.queueForReview = true;
      continue;
    }

    // Tab 36 M04 / C04: Auto-create PTC for valid 2027 uncoded inflows
    if (row.isAutoPtcCandidate === true) {
      row.resolvedAllocs = [];
      row.totalAllocated = 0;
      row.surplusAmount = 0;
      row.isPartialSurplus = false;
      row.rowColorState = 'white';
      row.outcome = 'ISSUED_PTC';
      row.statusLabel = 'PTC Chờ mã đơn';
      readyToCommit.push(row);
      continue;
    }

    // Tab 36 M06 / C07: Match-First existing PCxxxx via debitAutoPcEngine.js (0 duplicate PC!)
    if (row.isPcMatchFirstCandidate === true && row.matchedPcCode) {
      const effPcAmount = row.isMixedBooking2026 ? row.allocatable2027Vnd : row.amountVnd;
      const matchRes = evaluateDebitStatementRowMatchFirst(
        {
          direction: row.direction,
          amount: effPcAmount,
          fundAccountGroup: row.sourceGroup,
          accountGroup: row.sourceGroup,
          txDate: row.txDateIso,
          txRef: row.txRefNormalized,
          bankTxRef: row.txRefNormalized,
          txFingerprint: `${row.sourceGroup}_${row.txRefNormalized}`,
          confirmedCodeCell: row.confirmedCodeCell,
          description: row.description,
          bankPayerName: row.bankPayerName
        },
        {
          existingPcMap: existingPcWorking,
          orderMap: ordersWorking,
          activeTxUseLocks: activeTxUseLocksWorking,
          dataEnv: targetEnv,
          strictSource: true,
          allowFallbackAutoCreate: false
        }
      );
      if (!matchRes.matched || !matchRes.matchedExistingPc) {
        row.ok = false;
        row.outcome = 'ERROR';
        row.errorCode = matchRes.reviewReason || 'EXISTING_PC_MISMATCH';
        row.rowColorState = 'red';
        row.statusLabel = matchRes.statusLabel || 'Lỗi khớp phiếu chi';
        row.queueForReview = true;
        continue;
      }
      row.pcMatchResult = matchRes;
      row.resolvedAllocs = [];
      row.totalAllocated = effPcAmount;
      row.surplusAmount = 0;
      row.isPartialSurplus = matchRes.isPartialPayment === true;
      row.outcome = 'MATCHED_EXISTING_PC';
      row.voucherNo = matchRes.pcNo;
      row.webVoucherLink = matchRes.webVoucherLink;
      row.rowColorState = matchRes.isPartialPayment ? 'white' : 'green';
      row.statusLabel = matchRes.isPartialPayment
        ? `Chi một phần (${matchRes.pcNo})`
        : `Đã chi (${matchRes.pcNo})`;
      // Update in-memory working PC so a 2nd installment in the same batch sees updated remainingToPayVnd!
      const curPc = existingPcWorking.get(matchRes.pcNo);
      if (curPc) {
        curPc.actualPaidVnd = matchRes.actualPaidVndAfter;
        curPc.remainingToPayVnd = matchRes.remainingToPayVndAfter;
        curPc.status = matchRes.nextPcStatus;
        curPc.disbursementStatus = matchRes.nextDisbursementStatus;
      }
      if (matchRes.txUseIdemKey) {
        activeTxUseLocksWorking.set(matchRes.txUseIdemKey, { status: 'active', voucherNo: matchRes.pcNo });
      }
      readyToCommit.push(row);
      continue;
    }

    // Tab 36 M06 / C07: Standalone Internal Operating Expense PC without booking code
    if (row.isInternalExpenseNonOrder === true && row.internalExpenseCategory) {
      row.resolvedAllocs = [];
      row.totalAllocated = row.isMixedBooking2026 ? row.allocatable2027Vnd : row.amountVnd;
      row.surplusAmount = 0;
      row.isPartialSurplus = false;
      row.rowColorState = 'green';
      row.outcome = 'ISSUED';
      row.statusLabel = 'Đã khớp & lập PC nội bộ';
      readyToCommit.push(row);
      continue;
    }

    // v6.11.65 (Item #7): Non-order Office Income row (Thu văn phòng - Trụ sở/HN/ĐN/PT) -> standalone PT, 0 booking order allocation
    if (row.isOfficeIncomeNonOrder === true && row.officeIncomeCategory) {
      row.resolvedAllocs = [];
      row.totalAllocated = row.isMixedBooking2026 ? row.allocatable2027Vnd : row.amountVnd;
      row.surplusAmount = 0;
      row.isPartialSurplus = false;
      row.rowColorState = 'green';
      row.outcome = 'ISSUED';
      row.businessCategory = BUSINESS_CATEGORIES.OFFICE_INCOME;
      row.officeBranchCode = String(row.officeIncomeCategory.officeBranchCode || '');
      row.branchCode = row.officeBranchCode;
      row.statusLabel = 'Đã khớp & lập PT (Thu văn phòng)';
      readyToCommit.push(row);
      continue;
    }

    // Validate all allocations on the row
    let rowErr = '';
    let rowStatusMsg = '';
    const resolvedAllocs = [];
    for (const a of (row.allocParse.allocations || [])) {
      const ord = ordersWorking.get(a.orderCode);
      if (!ord || ord.isDeleted === true || ord.status === 'deleted') {
        rowErr = 'ORDER_NOT_FOUND';
        rowStatusMsg = `Không thấy mã đơn ${a.orderCode}`;
        break;
      }
      if ((ord.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
        rowErr = 'DATA_ENV_MISMATCH';
        rowStatusMsg = `Sai môi trường đơn ${a.orderCode}`;
        break;
      }
      if (ord.status === OPS_ITEM_STATUSES.CANCELLED) {
        rowErr = 'ORDER_CANCELLED';
        rowStatusMsg = `Đơn ${a.orderCode} đã hủy`;
        break;
      }
      if (ord.isLocked === true) {
        rowErr = 'ORDER_LOCKED';
        rowStatusMsg = `Đơn ${a.orderCode} đã khóa`;
        break;
      }

      const tr = Math.max(0, Math.round(Number(ord.totalReceivable) || 0));
      const ar = Math.max(0, Math.round(Number(ord.actualReceived) || 0));
      const refPaid = Math.max(0, Math.round(Number(ord.customerRefundPaid) || 0));
      const remRec = ord.remainingReceivable !== undefined && ord.remainingReceivable !== null
        ? Math.max(0, Math.round(Number(ord.remainingReceivable) || 0))
        : Math.max(0, tr - Math.max(0, ar - refPaid));
      const tp = Math.max(0, Math.round(Number(ord.totalPayable ?? ord.totalNet) || 0));
      const ap = Math.max(0, Math.round(Number(ord.actualPaid) || 0));
      const remPay = ord.remainingPayable !== undefined && ord.remainingPayable !== null
        ? Math.max(0, Math.round(Number(ord.remainingPayable) || 0))
        : Math.max(0, tp - ap);

      const allocAmt = Math.max(0, Math.round(Number(a.amount) || 0));
      if (row.direction === BANK_TX_DIRECTIONS.IN) {
        if (row.allocParse.singleCodeImplicit && (allocAmt > remRec || remRec <= 0)) {
          rowErr = 'SINGLE_CODE_EXCEEDS_REMAINING';
          rowStatusMsg = `Vượt còn phải thu (${remRec.toLocaleString('vi-VN')}đ) — không tự lập phiếu`;
          break;
        }
        if (tr > 0 && allocAmt > remRec) {
          rowErr = 'EXCEEDS_REMAINING_RECEIVABLE';
          rowStatusMsg = `Phân bổ ${a.orderCode} vượt còn phải thu`;
          break;
        }
      } else {
        if (row.allocParse.singleCodeImplicit && tp > 0 && (allocAmt > remPay || remPay <= 0)) {
          rowErr = 'SINGLE_CODE_EXCEEDS_REMAINING';
          rowStatusMsg = `Vượt còn phải chi (${remPay.toLocaleString('vi-VN')}đ) — không tự lập phiếu`;
          break;
        }
        if (tp > 0 && allocAmt > remPay) {
          rowErr = 'EXCEEDS_REMAINING_PAYABLE';
          rowStatusMsg = `Phân bổ ${a.orderCode} vượt còn phải chi`;
          break;
        }
      }
      resolvedAllocs.push({ orderCode: a.orderCode, amountVnd: allocAmt });
    }

    if (rowErr) {
      row.ok = false;
      row.outcome = 'ERROR';
      row.errorCode = rowErr;
      row.rowColorState = 'red';
      row.statusLabel = rowStatusMsg;
      row.queueForReview = true;
      continue;
    }

    const totalAllocated = resolvedAllocs.reduce((s, a) => s + a.amountVnd, 0);
    const effective2027Ceiling = row.isMixedBooking2026 ? row.allocatable2027Vnd : row.amountVnd;
    const surplusAmount = Math.max(0, effective2027Ceiling - totalAllocated);
    row.resolvedAllocs = resolvedAllocs;
    row.totalAllocated = totalAllocated;
    row.surplusAmount = surplusAmount;
    row.isPartialSurplus = surplusAmount > 0;
    // M35.11 3-color rule: surplus unreconciled -> light red (#FCE8E6); exact matched & issued -> light green (#E6F4EA)
    row.rowColorState = surplusAmount > 0 ? 'red' : 'green';
    row.outcome = surplusAmount > 0 ? 'ISSUED_WITH_SURPLUS' : 'ISSUED';
    row.statusLabel = surplusAmount > 0
      ? `Đã lập phiếu · Dư ${surplusAmount.toLocaleString('vi-VN')}đ chờ đối soát`
      : (row.direction === BANK_TX_DIRECTIONS.OUT ? 'Đã khớp & lập PC' : 'Đã khớp & lập PT');

    // Reserve working balances in memory for subsequent rows in same batch
    for (const a of resolvedAllocs) {
      const ord = ordersWorking.get(a.orderCode);
      if (!ord) continue;
      if (row.direction === BANK_TX_DIRECTIONS.IN) {
        ord.actualReceived = Math.max(0, Math.round(Number(ord.actualReceived) || 0)) + a.amountVnd;
        ord.remainingReceivable = Math.max(0, Math.round(Number(ord.totalReceivable) || 0) - ord.actualReceived);
      } else {
        ord.actualPaid = Math.max(0, Math.round(Number(ord.actualPaid) || 0)) + a.amountVnd;
        if (Number(ord.totalPayable ?? ord.totalNet) > 0) {
          ord.remainingPayable = Math.max(0, Math.round(Number(ord.totalPayable ?? ord.totalNet) || 0) - ord.actualPaid);
        }
      }
    }
    readyToCommit.push(row);
  }

  const reviewQueueRows = scannedRows.filter((r) => r.queueForReview === true);

  // Stage 4: Commit ready rows + statement verify patches + review queue items in 1 SINGLE atomic Firestore transaction (when !dryRun)
  const receiptNotifPayloads = [];
  const committedLocksPendingWriteback = [];
  if (!dryRun && (readyToCommit.length > 0 || statementVerifyRows.length > 0 || reviewQueueRows.length > 0)) {
    subrequestCount += 1;
    const cfgPrefixPt = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT');
    const cfgPrefixPc = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPc, 'PC');

    // Item #13: Preload AG/KK bank verification profiles for any NAP_QUY_NCC outflow matching AG/KK
    const agkkTopupBankProfiles = new Map();
    const agkkCandidateSuppliers = new Set();
    for (const r of readyToCommit) {
      if (r.isInternalExpenseNonOrder === true && String(r.internalExpenseCategory?.id || '').toUpperCase() === 'NAP_QUY_NCC') {
        const sCode = normalizeAgKkSupplierCode(r.supplierTopupCode || detectSupplierTopupOutflow(r)?.supplierCode || '');
        if (sCode) agkkCandidateSuppliers.add(sCode);
      }
    }
    if (agkkCandidateSuppliers.size > 0) {
      await Promise.all(Array.from(agkkCandidateSuppliers).map(async (sCode) => {
        const bp = await loadAgKkBankProfile(env, saToken, targetEnv, sCode, fetcher).catch(() => null);
        agkkTopupBankProfiles.set(sCode, bp);
      }));
    }

    await runFirestoreTransaction(env, saToken, async (rawTx) => {
      const tx = createCoalescingTxProxy(rawTx, env);

      const pcMatchRows = readyToCommit.filter((r) => r.outcome === 'MATCHED_EXISTING_PC');
      const reopenPtcNos = readyToCommit.map((r) => r.reopenPtcLock?.ptcVoucherNo).filter(Boolean);
      const pcOrderCodes = pcMatchRows.map((r) => r.pcMatchResult?.orderCode).filter(Boolean);
      const pcDncNos = pcMatchRows.map((r) => r.pcMatchResult?.linkedDncNo).filter(Boolean);
      const verifyVoucherNos = statementVerifyRows.map((r) => r.voucherNo).filter(Boolean);
      const verifyTxIds = statementVerifyRows.map((r) => r.verifyLockDoc?.txId).filter(Boolean);

      const agkkPrecheckDocIds = [];
      for (const r of readyToCommit) {
        if (r.isInternalExpenseNonOrder === true && String(r.internalExpenseCategory?.id || '').toUpperCase() === 'NAP_QUY_NCC') {
          const sCode = normalizeAgKkSupplierCode(r.supplierTopupCode || detectSupplierTopupOutflow(r)?.supplierCode || '');
          if (sCode) {
            const effAmt = r.isMixedBooking2026 ? r.allocatable2027Vnd : r.amountVnd;
            const built = buildAutoAgKkTopupLedgerEntry({
              dataEnv: targetEnv,
              supplierCode: sCode,
              amountVnd: effAmt,
              txDateIso: r.txDateIso,
              statementRowId: r.txRefNormalized || r.idemKey || ''
            });
            if (built?.docId) agkkPrecheckDocIds.push(built.docId);
          }
        }
      }

      const uniqueOrdersToWrite = Array.from(new Set([
        ...readyToCommit.flatMap((r) => (r.resolvedAllocs || []).map((a) => a.orderCode)),
        ...pcOrderCodes
      ]));
      const txReadNames = [
        ...uniqueOrdersToWrite.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c)),
        ...pcMatchRows.map((r) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, r.matchedPcCode)),
        ...pcDncNos.map((d) => fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, d)),
        ...reopenPtcNos.map((p) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, p)),
        ...verifyVoucherNos.map((v) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, v)),
        ...verifyTxIds.map((t) => fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, t)),
        ...agkkPrecheckDocIds.map((id) => fsDocName(env, OPS_COLLECTIONS.AGKK_LEDGER, id)),
        ...readyToCommit.map((r) => fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, r.recLockDocId)),
        ...readyToCommit.filter((r) => r.canonicalTxLockId).map((r) => fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, r.canonicalTxLockId)),
        fsDocName(env, OPS_COLLECTIONS.COUNTERS, `${targetEnv}_GD`),
        fsDocName(env, OPS_COLLECTIONS.COUNTERS, `${targetEnv}_${cfgPrefixPt}`),
        fsDocName(env, OPS_COLLECTIONS.COUNTERS, `${targetEnv}_${cfgPrefixPc}`),
        fsDocName(env, OPS_COLLECTIONS.COUNTERS, `${targetEnv}_PTC`)
      ];
      const txSnapMap = await tx.batchGet(Array.from(new Set(txReadNames)));
      const liveOrdersMap = new Map();
      for (const c of uniqueOrdersToWrite) {
        const s = txSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
        if (s?.exists && s.data) liveOrdersMap.set(c, { ...s.data, orderCode: s.data.orderCode || c });
      }
      const livePcMap = new Map();
      for (const r of pcMatchRows) {
        const s = txSnapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, r.matchedPcCode));
        if (s?.exists && s.data) livePcMap.set(r.matchedPcCode, { ...s.data, voucherNo: s.data.voucherNo || r.matchedPcCode });
      }
      const liveDncMap = new Map();
      for (const d of pcDncNos) {
        const s = txSnapMap.get(fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, d));
        if (s?.exists && s.data) liveDncMap.set(d, { ...s.data, proposalNo: s.data.proposalNo || d });
      }
      const idxNames = collectOrderIndexDocNames(env, Array.from(liveOrdersMap.values()));
      if (idxNames.length) await tx.batchGet(idxNames);

      const ptNeeded = readyToCommit.reduce((s, r) => {
        if (r.outcome === 'CLASSIFIED_BOOKING_2026' || r.isAutoPtcCandidate === true || r.outcome === 'MATCHED_EXISTING_PC' || r.isInternalExpenseNonOrder === true) return s;
        if (r.isOfficeIncomeNonOrder === true) return s + 1;
        return s + (r.direction === BANK_TX_DIRECTIONS.IN ? r.resolvedAllocs.length : 0);
      }, 0);
      const pcNeeded = readyToCommit.reduce((s, r) => {
        if (r.outcome === 'CLASSIFIED_BOOKING_2026' || r.outcome === 'MATCHED_EXISTING_PC') return s;
        if (r.isInternalExpenseNonOrder === true) return s + 1;
        return s + (r.direction === BANK_TX_DIRECTIONS.OUT ? r.resolvedAllocs.length : 0);
      }, 0);
      const ptcNeeded = readyToCommit.reduce((s, r) => {
        if (r.outcome === 'CLASSIFIED_BOOKING_2026') return s;
        if (r.direction === BANK_TX_DIRECTIONS.OUT || isOutflowBankTxRecord(r)) return s;
        if (r.isAutoPtcCandidate === true) return s + 1;
        return s + (r.surplusAmount > 0 ? 1 : 0);
      }, 0);

      const gdCodes = readyToCommit.length > 0
        ? await allocateCounterBatchInTx(tx, env, targetEnv, 'GD', readyToCommit.length, { defaultStart: 1, padWidth: 4 })
        : [];
      const ptCodes = ptNeeded > 0 ? await allocateCounterBatchInTx(tx, env, targetEnv, cfgPrefixPt, ptNeeded, { defaultStart: 1001 }) : [];
      const pcCodes = pcNeeded > 0 ? await allocateCanonicalPcBatchInTx(tx, env, targetEnv, cfgPrefixPc, pcNeeded) : [];
      const ptcCodes = ptcNeeded > 0 ? await allocateCounterBatchInTx(tx, env, targetEnv, 'PTC', ptcNeeded, { defaultStart: 1, padWidth: 4 }) : [];

      let gdCursor = 0;
      let ptCursor = 0;
      let pcCursor = 0;
      let ptcCursor = 0;
      const stamp = Date.now();

      // 4a. Patch Tingee-issued PT locks/vouchers/txs as statementVerified=true (C01, 0 duplicate PT!)
      for (const vRow of statementVerifyRows) {
        const lockDoc = vRow.verifyLockDoc || {};
        const nextLock = {
          ...lockDoc,
          statementVerified: true,
          qrReconcileStatusLabel: 'Đã đối soát QR',
          statementVerifiedAt: nowIso,
          statementVerifiedBy: actor.email,
          sheetTab: vRow.sheetTab,
          sheetRowIndex: vRow.rowIndex,
          writebackState: 'PENDING_SHEET_WRITEBACK',
          updatedAt: nowIso
        };
        if (vRow.canonicalTxLockId) {
          tx.set(RECONCILE_2027_LOCK_COLLECTION, vRow.canonicalTxLockId, nextLock);
        }
        if (vRow.voucherNo) {
          const vSnap = txSnapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, vRow.voucherNo));
          if (vSnap?.exists && vSnap.data) {
            tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, vRow.voucherNo, {
              ...vSnap.data,
              statementVerified: true,
              qrReconcileStatusLabel: 'Đã đối soát QR',
              statementVerifiedAt: nowIso,
              statementVerifiedBy: actor.email,
              ...(vRow.bankPayerName ? { bankPayerName: vRow.bankPayerName, payerVerificationStatus: 'verified_bank_statement' } : {}),
              updatedAt: nowIso
            });
          }
        }
        if (lockDoc.txId) {
          const tSnap = txSnapMap.get(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, lockDoc.txId));
          if (tSnap?.exists && tSnap.data) {
            tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, lockDoc.txId, {
              ...tSnap.data,
              statementVerified: true,
              qrReconcileStatusLabel: 'Đã đối soát QR',
              statementVerifiedAt: nowIso,
              sheetTab: vRow.sheetTab,
              sheetRowIndex: vRow.rowIndex,
              ...(vRow.bankPayerName ? { bankPayerName: vRow.bankPayerName } : {}),
              updatedAt: nowIso
            });
          }
        }
        committedLocksPendingWriteback.push({ canonicalTxLockId: vRow.canonicalTxLockId, recLockDocId: '' });
      }

      // 4b. Persist ALL error/incomplete/wrong-year/duplicate rows into ops_reconcile_review_queue (C03, 0 silent drop!)
      for (const eRow of reviewQueueRows) {
        const qId = buildReconcileReviewQueueDocId(targetEnv, eRow.sourceGroup, eRow.rowIndex, eRow.txRefNormalized);
        tx.set(OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, qId, {
          itemId: qId,
          dataEnv: targetEnv,
          status: 'pending',
          sourceType: 'reconcile_2027_sheet_sync',
          sheetTab: eRow.sheetTab,
          sourceGroup: eRow.sourceGroup,
          gid: eRow.gid,
          sheetRowIndex: eRow.rowIndex,
          txDate: eRow.txDateIso || '',
          rawDate: eRow.rawDate || '',
          txRef: eRow.txRef || '',
          direction: eRow.direction || '',
          amount: eRow.amountVnd || 0,
          bankPayerName: eRow.bankPayerName || '',
          description: eRow.description || '',
          confirmedCodeCell: eRow.confirmedCodeCell || '',
          errorCode: eRow.errorCode || 'RECONCILE_ROW_ERROR',
          reason: eRow.errorCode || 'RECONCILE_ROW_ERROR',
          statusLabel: eRow.statusLabel || '',
          rowColorState: eRow.rowColorState || 'red',
          createdAt: nowIso,
          updatedAt: nowIso
        });
      }

      // 4c. Commit all ready rows (PTC, Match-First PC, Internal PC, Office Income PT, Order PT/PC, Re-open PTC->PT)
      for (const row of readyToCommit) {
        const lockExisting = txSnapMap.get(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, row.recLockDocId));
        const canonicalExisting = row.canonicalTxLockId
          ? txSnapMap.get(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, row.canonicalTxLockId))
          : null;
        const txLockHit = (canonicalExisting?.exists && canonicalExisting.data)
          || (lockExisting?.exists && lockExisting.data)
          || null;
        const isReopenPtcTx = Boolean(row.reopenPtcLock && txLockHit && (txLockHit.voucherType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || String(txLockHit.voucherNo || '').startsWith('PTC')));
        if (txLockHit && !isReopenPtcTx) {
          row.outcome = 'DUPLICATE_REOPEN';
          row.voucherNo = String(txLockHit.voucherNo || '');
          row.rowColorState = row.voucherNo ? 'green' : 'red';
          continue;
        }

        const gdCode = gdCodes[gdCursor++];
        const { accountGroup, fundAccountGroup, bit: accountGroupBit } = resolveAccountGroupBit(row.sourceGroup);
        const catObj = row.officeIncomeCategory || row.internalExpenseCategory || (row.category30 ? normalizeReconcile2027Category(row.category30) : null);
        const isRowOfficeIncome = isOfficeIncomeCategory(catObj);
        const officeBranchCode = isRowOfficeIncome ? String(catObj.officeBranchCode || '') : '';
        const realBankPayer = sanitizeOpsText(row.bankPayerName || row.payerName || '', 160);
        const rowVoucherNos = [];
        const rowAllocIds = [];
        const isOut = row.direction === BANK_TX_DIRECTIONS.OUT;

        // Branch 0 (KT37.05): Pure Booking 2026 — keep bank tx intact, create ZERO PT/PC/PTC 2027!
        if (row.outcome === 'CLASSIFIED_BOOKING_2026') {
          if (row.reopenPtcLock?.ptcVoucherNo) {
            const oldPtcNo = row.reopenPtcLock.ptcVoucherNo;
            const oldPtcSnap = txSnapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, oldPtcNo));
            if (oldPtcSnap?.exists && oldPtcSnap.data) {
              tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, oldPtcNo, {
                ...oldPtcSnap.data,
                status: 'classified_booking_2026',
                booking2026Classification: BOOKING_2026_CLASSIFICATIONS.PURE_2026,
                isBooking2026: true,
                isPureBooking2026: true,
                isMixedBooking2026: false,
                booking2026AmountVnd: row.amountVnd,
                allocatable2027Vnd: 0,
                bookingYear: 2026,
                remainingAmount: 0,
                updatedAt: nowIso
              });
            }
          }
          const b26LockObj = {
            lockId: row.canonicalTxLockId || row.recLockDocId,
            canonicalTxLockId: row.canonicalTxLockId,
            reconcileIdemKey: row.idemKey,
            dataEnv: targetEnv,
            sourceGroup: row.sourceGroup,
            sheetTab: row.sheetTab,
            sheetRowIndex: row.rowIndex,
            txRefNormalized: row.txRefNormalized,
            txDateIso: row.txDateIso,
            direction: row.direction,
            amountVnd: row.amountVnd,
            txId: gdCode,
            voucherNo: '',
            voucherNos: [],
            voucherType: 'BOOKING_2026',
            statusLabel: 'Booking 2026 (ngoài sổ 2027)',
            writebackState: 'PENDING_SHEET_WRITEBACK',
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          tx.set(RECONCILE_2027_LOCK_COLLECTION, row.recLockDocId, b26LockObj);
          if (row.canonicalTxLockId && row.canonicalTxLockId !== row.recLockDocId) {
            tx.set(RECONCILE_2027_LOCK_COLLECTION, row.canonicalTxLockId, b26LockObj);
          }
          tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, {
            txId: gdCode,
            canonicalTxCode: gdCode,
            canonicalTxLockId: row.canonicalTxLockId,
            dataEnv: targetEnv,
            sourceType: 'reconcile_2027_sheet_sync',
            sheetTab: row.sheetTab,
            sourceTabGid: row.gid,
            sheetRowIndex: row.rowIndex,
            accountGroup,
            fundAccountGroup,
            direction: row.direction,
            amount: row.amountVnd,
            allocatedAmount: 0,
            remainingAmount: 0,
            txDate: row.txDateIso,
            txRef: row.txRefNormalized,
            description: row.description,
            bankPayerName: realBankPayer,
            payerName: realBankPayer,
            booking2026Classification: BOOKING_2026_CLASSIFICATIONS.PURE_2026,
            isBooking2026: true,
            isPureBooking2026: true,
            isMixedBooking2026: false,
            booking2026AmountVnd: row.amountVnd,
            allocatable2027Vnd: 0,
            bookingYear: 2026,
            booking2026OrderRef: '',
            booking2026Note: row.note || '',
            booking2026Reason: 'Đồng bộ từ cột AN trên Sheet Đối soát 2027',
            booking2026Version: 1,
            booking2026UpdatedBy: actor.email,
            booking2026UpdatedAt: nowIso,
            booking2026History: [{
              version: 1,
              from: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
              to: BOOKING_2026_CLASSIFICATIONS.PURE_2026,
              fromAmountVnd: 0,
              toAmountVnd: row.amountVnd,
              note: row.note || '',
              reason: 'Sheet AN=TRUE',
              updatedBy: actor.email,
              updatedAt: nowIso
            }],
            booking2026SyncState: BOOKING_2026_SYNC_STATES.SYNCED,
            rowColorState: 'booking_2026',
            status: 'classified_booking_2026',
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          });
          row.txId = gdCode;
          row.voucherNo = '';
          row.voucherNos = [];
          row.statusLabel = 'Booking 2026 (ngoài sổ 2027)';
          committedLocksPendingWriteback.push({ canonicalTxLockId: row.canonicalTxLockId, recLockDocId: row.recLockDocId });
          continue;
        }

        // Branch A: Auto-PTC for valid 2027 uncoded inflows ONLY (M04 / C04 — NEVER for OUTFLOW!)
        if (row.isAutoPtcCandidate === true && !isOut && !isOutflowBankTxRecord(row)) {
          const ptcNo = ptcCodes[ptcCursor++];
          const ptcRemaining2027Vnd = row.isMixedBooking2026 ? row.allocatable2027Vnd : row.amountVnd;
          rowVoucherNos.push(ptcNo);
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptcNo, {
            voucherNo: ptcNo,
            voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
            voucherScope: 'general_receipt',
            businessCategory: BUSINESS_CATEGORIES.ORDER_RECEIPT,
            accountGroup,
            fundAccountGroup,
            accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
            dataEnv: targetEnv,
            orderCode: '',
            bankTxId: gdCode,
            linkedBankTxId: gdCode,
            canonicalTxLockId: row.canonicalTxLockId,
            reconcileIdemKey: row.idemKey,
            pendingReason: 'MISSING_CONFIRMED_CODE_2027',
            // KT37.05 P0-1 contract: store GROSS bank amount on mixed PTC so ops-vouchers subtracts booking2026AmountVnd ONCE
            amount: row.amountVnd,
            allocatedAmount: 0,
            remainingAmount: ptcRemaining2027Vnd,
            signedAmount: ptcRemaining2027Vnd,
            ...(row.isMixedBooking2026 ? {
              booking2026Classification: BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027,
              isBooking2026: true,
              isPureBooking2026: false,
              isMixedBooking2026: true,
              booking2026AmountVnd: row.booking2026AmountVnd,
              allocatable2027Vnd: row.allocatable2027Vnd
            } : {}),
            partyName: realBankPayer,
            bankPayerName: realBankPayer,
            payerName: realBankPayer,
            payerVerificationStatus: realBankPayer ? 'verified_bank_statement' : 'unverified_statement',
            reason: row.description || `Phiếu thu chờ mã đơn (${gdCode})`,
            paymentMethod: 'bank_transfer',
            bankAccount: row.sourceGroup,
            voucherDate: row.txDateIso,
            txDate: row.txDateIso,
            statementDate: row.txDateIso,
            status: 'pending',
            exportablePdf: false,
            appliedToOrderCash: false,
            createdBy: actor.email,
            createdByName: actor.name,
            createdAt: nowIso,
            updatedAt: nowIso
          });

          const ptcLockObj = {
            lockId: row.canonicalTxLockId || row.recLockDocId,
            canonicalTxLockId: row.canonicalTxLockId,
            reconcileIdemKey: row.idemKey,
            dataEnv: targetEnv,
            sourceGroup: row.sourceGroup,
            sheetTab: row.sheetTab,
            sheetRowIndex: row.rowIndex,
            txRefNormalized: row.txRefNormalized,
            txDateIso: row.txDateIso,
            direction: row.direction,
            amountVnd: row.amountVnd,
            txId: gdCode,
            voucherNo: ptcNo,
            ptcVoucherNo: ptcNo,
            voucherNos: [ptcNo],
            voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
            statusLabel: `PTC Chờ mã đơn (${ptcNo})`,
            writebackState: 'PENDING_SHEET_WRITEBACK',
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          tx.set(RECONCILE_2027_LOCK_COLLECTION, row.recLockDocId, ptcLockObj);
          if (row.canonicalTxLockId && row.canonicalTxLockId !== row.recLockDocId) {
            tx.set(RECONCILE_2027_LOCK_COLLECTION, row.canonicalTxLockId, ptcLockObj);
          }
          tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, {
            txId: gdCode,
            canonicalTxCode: gdCode,
            canonicalTxLockId: row.canonicalTxLockId,
            dataEnv: targetEnv,
            sourceType: 'reconcile_2027_sheet_sync',
            sheetTab: row.sheetTab,
            sourceTabGid: row.gid,
            sheetRowIndex: row.rowIndex,
            accountGroup,
            fundAccountGroup,
            direction: row.direction,
            amount: row.amountVnd,
            allocatedAmount: 0,
            remainingAmount: row.isMixedBooking2026 ? row.allocatable2027Vnd : row.amountVnd,
            booking2026Classification: row.booking2026Classification || BOOKING_2026_CLASSIFICATIONS.NONE_2027,
            isBooking2026: Boolean(row.isBooking2026),
            isPureBooking2026: Boolean(row.isPureBooking2026),
            isMixedBooking2026: Boolean(row.isMixedBooking2026),
            booking2026AmountVnd: row.booking2026AmountVnd || 0,
            allocatable2027Vnd: row.isMixedBooking2026 ? row.allocatable2027Vnd : row.amountVnd,
            booking2026SyncState: BOOKING_2026_SYNC_STATES.SYNCED,
            txDate: row.txDateIso,
            txRef: row.txRefNormalized,
            description: row.description,
            bankPayerName: realBankPayer,
            payerName: realBankPayer,
            linkedVoucherNo: ptcNo,
            linkedPtcVoucherNo: ptcNo,
            linkedVoucherNos: [ptcNo],
            rowColorState: 'white',
            status: 'pending_ptc',
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          });

          row.txId = gdCode;
          row.voucherNo = ptcNo;
          row.voucherNos = [ptcNo];
          row.statusLabel = `PTC Chờ mã đơn (${ptcNo})`;
          committedLocksPendingWriteback.push({ canonicalTxLockId: row.canonicalTxLockId, recLockDocId: row.recLockDocId });
          continue;
        }

        // Branch B: Match-First Existing PCxxxx (M06 / C07 / C08 — 0 duplicate PC!)
        if (row.outcome === 'MATCHED_EXISTING_PC' && row.pcMatchResult) {
          const mRes = row.pcMatchResult;
          const pcDocCur = livePcMap.get(mRes.pcNo) || null;
          if (!pcDocCur) {
            row.outcome = 'ERROR';
            row.errorCode = 'PC_NOT_FOUND';
            row.rowColorState = 'red';
            continue;
          }
          const dncNo = mRes.linkedDncNo || String(pcDocCur.linkedDncNo || pcDocCur.disbursementProposalNo || pcDocCur.proposalNo || '').trim().toUpperCase();
          const dncDocCur = dncNo ? (liveDncMap.get(dncNo) || null) : null;

          const applied = applyMatchedDebitToExistingPcDoc({
            pcDoc: pcDocCur,
            dncDoc: dncDocCur,
            gdCode,
            txKey: `${row.sourceGroup}_${row.txRefNormalized}`,
            txFingerprint: `${row.sourceGroup}_${row.txRefNormalized}`,
            row: {
              txDate: row.txDateIso,
              txRef: row.txRefNormalized,
              bankTxRef: row.txRefNormalized,
              description: row.description,
              bankPayerName: realBankPayer,
              amount: row.amountVnd
            },
            matchResult: mRes,
            actor,
            nowIso
          });

          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, applied.updatedPcDoc.voucherNo, applied.updatedPcDoc);
          livePcMap.set(applied.updatedPcDoc.voucherNo, applied.updatedPcDoc);
          if (applied.updatedDncDoc && dncNo) {
            tx.set(OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, dncNo, applied.updatedDncDoc);
            liveDncMap.set(dncNo, applied.updatedDncDoc);
          }
          if (applied.txUseIdemKey && applied.txUseLockDoc) {
            tx.set(OPS_COLLECTIONS.IDEMPOTENCY, applied.txUseIdemKey, applied.txUseLockDoc);
          }

          const linkedOrderCode = mRes.orderCode || String(pcDocCur.orderCode || '').trim().toUpperCase();
          if (linkedOrderCode && liveOrdersMap.has(linkedOrderCode)) {
            const curOrder = liveOrdersMap.get(linkedOrderCode);
            const nextOrder = { ...curOrder };
            const prevMask = Math.max(0, Math.min(63, Math.floor(Number(curOrder.confirmedAccountMask ?? curOrder.accountMask) || 0)));
            if (mRes.isCustomerRefund === true || pcDocCur.businessCategory === BUSINESS_CATEGORIES.CUSTOMER_REFUND) {
              // C08: Cancelled-order customer refund — Zero-Wipe historical PT (`actualReceived` preserved!)
              const nextRefundPaid = Math.max(0, Math.round(Number(curOrder.customerRefundPaid) || 0)) + row.amountVnd;
              const curActualRec = Math.max(0, Math.round(Number(curOrder.actualReceived) || 0));
              nextOrder.customerRefundPaid = nextRefundPaid;
              nextOrder.netCustomerReceived = Math.max(0, curActualRec - nextRefundPaid);
              nextOrder.customerRefundRemaining = Math.max(0, Math.round(Number(curOrder.customerRefundRequired ?? curActualRec) || 0) - nextRefundPaid);
              nextOrder.confirmedAccountMask = prevMask | (accountGroupBit << 3);
            } else {
              const nextPaid = Math.max(0, Math.round(Number(curOrder.actualPaid) || 0)) + row.amountVnd;
              const fifo = recomputeOrderPaymentSchedulesFifo(curOrder, nextPaid);
              nextOrder.actualPaid = fifo.actualPaid;
              nextOrder.remainingPayable = fifo.remainingPayable;
              nextOrder.paymentSchedules = fifo.paymentSchedules;
              nextOrder.nextPaymentDueDate = fifo.nextPaymentDueDate;
              nextOrder.confirmedAccountMask = prevMask | (accountGroupBit << 3);
            }
            const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
            liveOrdersMap.set(synced.orderCode, synced);
          }

          const effPcAmt = row.isMixedBooking2026 ? row.allocatable2027Vnd : row.amountVnd;
          const allocId = cleanOpsDocId(`alloc_${gdCode}_${applied.updatedPcDoc.voucherNo}_${stamp}`, 120);
          tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, {
            allocationId: allocId,
            txId: gdCode,
            voucherNo: applied.updatedPcDoc.voucherNo,
            orderCode: linkedOrderCode,
            dataEnv: targetEnv,
            direction: BANK_TX_DIRECTIONS.OUT,
            amount: effPcAmt,
            status: ALLOCATION_STATUSES.ACTIVE,
            accountGroup,
            fundAccountGroup,
            txRef: row.txRefNormalized,
            txDate: row.txDateIso,
            sourceType: 'reconcile_2027_sheet_match_first_pc',
            reconcileIdemKey: row.idemKey,
            allocatedBy: actor.email,
            allocatedAt: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso
          });

          const pcLockObj = {
            lockId: row.canonicalTxLockId || row.recLockDocId,
            canonicalTxLockId: row.canonicalTxLockId,
            reconcileIdemKey: row.idemKey,
            dataEnv: targetEnv,
            sourceGroup: row.sourceGroup,
            sheetTab: row.sheetTab,
            sheetRowIndex: row.rowIndex,
            txRefNormalized: row.txRefNormalized,
            txDateIso: row.txDateIso,
            direction: row.direction,
            amountVnd: row.amountVnd,
            allocatedTotalVnd: effPcAmt,
            txId: gdCode,
            voucherNo: applied.updatedPcDoc.voucherNo,
            voucherNos: [applied.updatedPcDoc.voucherNo],
            voucherType: VOUCHER_TYPES.PAYMENT,
            matchedExistingPc: true,
            webVoucherLink: applied.updatedPcDoc.webVoucherLink,
            statusLabel: row.statusLabel,
            writebackState: 'PENDING_SHEET_WRITEBACK',
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          tx.set(RECONCILE_2027_LOCK_COLLECTION, row.recLockDocId, pcLockObj);
          if (row.canonicalTxLockId && row.canonicalTxLockId !== row.recLockDocId) {
            tx.set(RECONCILE_2027_LOCK_COLLECTION, row.canonicalTxLockId, pcLockObj);
          }
          tx.set(OPS_COLLECTIONS.IDEMPOTENCY, cleanOpsDocId(`rec_l1_${targetEnv}_${row.idemKey}`, 120), pcLockObj);
          tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, {
            txId: gdCode,
            canonicalTxCode: gdCode,
            canonicalTxLockId: row.canonicalTxLockId,
            dataEnv: targetEnv,
            sourceType: 'reconcile_2027_sheet_sync',
            sheetTab: row.sheetTab,
            sourceTabGid: row.gid,
            sheetRowIndex: row.rowIndex,
            accountGroup,
            fundAccountGroup,
            direction: BANK_TX_DIRECTIONS.OUT,
            amount: row.amountVnd,
            allocatedAmount: effPcAmt,
            remainingAmount: 0,
            ...(row.isMixedBooking2026 ? {
              booking2026Classification: BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027,
              isBooking2026: true,
              isPureBooking2026: false,
              isMixedBooking2026: true,
              booking2026AmountVnd: row.booking2026AmountVnd,
              allocatable2027Vnd: row.allocatable2027Vnd
            } : {}),
            txDate: row.txDateIso,
            txRef: row.txRefNormalized,
            description: row.description,
            bankPayerName: realBankPayer,
            confirmedCodeCell: row.confirmedCodeCell,
            orderCode: linkedOrderCode,
            linkedVoucherNo: applied.updatedPcDoc.voucherNo,
            linkedVoucherNos: [applied.updatedPcDoc.voucherNo],
            webVoucherLink: applied.updatedPcDoc.webVoucherLink,
            rowColorState: row.rowColorState,
            status: 'allocated',
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          });

          row.txId = gdCode;
          row.voucherNo = applied.updatedPcDoc.voucherNo;
          row.voucherNos = [applied.updatedPcDoc.voucherNo];
          row.webVoucherLink = applied.updatedPcDoc.webVoucherLink;
          committedLocksPendingWriteback.push({ canonicalTxLockId: row.canonicalTxLockId, recLockDocId: row.recLockDocId });
          continue;
        }

        // Branch C: Standalone Internal Operating Expense PC OR Supplier Fund Top-up (NAP_QUY_NCC / COC_TRA_TRUOC_NCC) without booking code (M06 / C07 + Item #13)
        if (row.isInternalExpenseNonOrder === true && row.internalExpenseCategory) {
          const pcNo = pcCodes[pcCursor++];
          const effIntAmt = row.isMixedBooking2026 ? row.allocatable2027Vnd : row.amountVnd;
          const webLink = `https://ctv.timestravel.vn/?opsView=reconcile&voucher=${encodeURIComponent(pcNo)}`;
          const isTopupCat = isSupplierFundTopupCategory(row.internalExpenseCategory);
          const effectiveVoucherScope = isTopupCat ? VOUCHER_SCOPES.SUPPLIER_FUND_TOPUP : VOUCHER_SCOPES.OPERATING_EXPENSE;
          const effectiveBizCat = isTopupCat
            ? BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE
            : (row.businessCategory || BUSINESS_CATEGORIES.OPEX_OTHER);
          const effectiveOpexGroup = isTopupCat ? '' : (row.opexGroup || OPEX_GROUPS.OTHER);

          // Item #13: Auto-write idempotent AG/KK TOPUP ledger entry on NAP_QUY_NCC (respecting evaluateAgKkBankVerificationGate!)
          let agkkAutoTopupMeta = null;
          if (String(row.internalExpenseCategory.id || '').toUpperCase() === 'NAP_QUY_NCC') {
            const topupSupplierCode = normalizeAgKkSupplierCode(
              row.supplierTopupCode || detectSupplierTopupOutflow(row)?.supplierCode || ''
            );
            if (topupSupplierCode) {
              const bankGate = evaluateAgKkBankVerificationGate({
                supplierCode: topupSupplierCode,
                dataEnv: targetEnv,
                bankProfile: agkkTopupBankProfiles.get(topupSupplierCode) || null,
                config
              });
              if (!bankGate.allowedWrite) {
                agkkAutoTopupMeta = {
                  supplierCode: topupSupplierCode,
                  created: false,
                  held: true,
                  code: bankGate.code,
                  message: bankGate.message
                };
              } else {
                const builtTopup = buildAutoAgKkTopupLedgerEntry({
                  dataEnv: targetEnv,
                  supplierCode: topupSupplierCode,
                  amountVnd: effIntAmt,
                  txDateIso: row.txDateIso,
                  statementRowId: row.txRefNormalized || row.idemKey || gdCode,
                  bankTxId: gdCode,
                  voucherNo: pcNo,
                  description: row.description || `Nạp quỹ ${topupSupplierCode}`,
                  actor,
                  nowIso
                });
                if (builtTopup) {
                  const agkkName = fsDocName(env, OPS_COLLECTIONS.AGKK_LEDGER, builtTopup.docId);
                  const alreadyExists = Boolean(txSnapMap.get(agkkName)?.exists);
                  if (!alreadyExists) {
                    tx.set(OPS_COLLECTIONS.AGKK_LEDGER, builtTopup.docId, builtTopup.doc);
                    appendOpsAuditInTx(tx, {
                      actor,
                      action: 'auto_agkk_topup_from_reconcile',
                      entityType: 'agkk_fund_ledger',
                      entityId: builtTopup.docId,
                      dataEnv: targetEnv,
                      detail: {
                        supplierCode: topupSupplierCode,
                        amountVnd: effIntAmt,
                        txDate: row.txDateIso,
                        bankTxId: gdCode,
                        voucherNo: pcNo,
                        idemKey: builtTopup.idemKey
                      }
                    });
                  }
                  agkkAutoTopupMeta = {
                    supplierCode: topupSupplierCode,
                    created: !alreadyExists,
                    idempotent: alreadyExists,
                    held: false,
                    docId: builtTopup.docId,
                    idemKey: builtTopup.idemKey,
                    amountVnd: effIntAmt
                  };
                }
              }
            }
          }

          rowVoucherNos.push(pcNo);
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, pcNo, {
            voucherNo: pcNo,
            voucherType: VOUCHER_TYPES.PAYMENT,
            voucherScope: effectiveVoucherScope,
            businessCategory: effectiveBizCat,
            opexGroup: effectiveOpexGroup,
            category30: row.internalExpenseCategory.id,
            category30Id: row.internalExpenseCategory.id,
            category30Label: row.internalExpenseCategory.label,
            ...(agkkAutoTopupMeta ? { agkkAutoTopup: agkkAutoTopupMeta, supplierTopupCode: agkkAutoTopupMeta.supplierCode } : {}),
            accountGroup,
            fundAccountGroup,
            accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
            dataEnv: targetEnv,
            orderCode: '',
            bankTxId: gdCode,
            linkedBankTxId: gdCode,
            canonicalTxLockId: row.canonicalTxLockId,
            reconcileIdemKey: row.idemKey,
            amount: effIntAmt,
            actualPaidVnd: effIntAmt,
            remainingToPayVnd: 0,
            signedAmount: -effIntAmt,
            partyName: realBankPayer || row.internalExpenseCategory.label,
            bankPayerName: realBankPayer,
            receiverName: realBankPayer || row.internalExpenseCategory.label,
            reason: row.description || row.internalExpenseCategory.label,
            paymentMethod: 'bank_transfer',
            bankAccount: row.sourceGroup,
            directorParty: row.directorParty || '',
            reserveFundCode: row.reserveFundCode || '',
            voucherDate: row.txDateIso,
            txDate: row.txDateIso,
            statementDate: row.txDateIso,
            status: 'paid',
            disbursementStatus: OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID,
            disbursementStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS.matched_paid,
            waitingBankStatement: false,
            isVerified: true,
            verificationStatus: 'verified',
            webVoucherLink: webLink,
            exportablePdf: true,
            appliedToOrderCash: false,
            createdBy: actor.email,
            createdByName: actor.name,
            createdAt: nowIso,
            updatedAt: nowIso
          });

          const intLockObj = {
            lockId: row.canonicalTxLockId || row.recLockDocId,
            canonicalTxLockId: row.canonicalTxLockId,
            reconcileIdemKey: row.idemKey,
            dataEnv: targetEnv,
            sourceGroup: row.sourceGroup,
            sheetTab: row.sheetTab,
            sheetRowIndex: row.rowIndex,
            txRefNormalized: row.txRefNormalized,
            txDateIso: row.txDateIso,
            direction: row.direction,
            amountVnd: row.amountVnd,
            allocatedTotalVnd: effIntAmt,
            txId: gdCode,
            voucherNo: pcNo,
            voucherNos: [pcNo],
            voucherType: VOUCHER_TYPES.PAYMENT,
            voucherScope: effectiveVoucherScope,
            businessCategory: effectiveBizCat,
            category30Id: row.internalExpenseCategory.id,
            category30Label: row.internalExpenseCategory.label,
            ...(agkkAutoTopupMeta ? { agkkAutoTopup: agkkAutoTopupMeta } : {}),
            webVoucherLink: webLink,
            statusLabel: row.statusLabel,
            writebackState: 'PENDING_SHEET_WRITEBACK',
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          tx.set(RECONCILE_2027_LOCK_COLLECTION, row.recLockDocId, intLockObj);
          if (row.canonicalTxLockId && row.canonicalTxLockId !== row.recLockDocId) {
            tx.set(RECONCILE_2027_LOCK_COLLECTION, row.canonicalTxLockId, intLockObj);
          }
          tx.set(OPS_COLLECTIONS.IDEMPOTENCY, cleanOpsDocId(`rec_l1_${targetEnv}_${row.idemKey}`, 120), intLockObj);
          tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, {
            txId: gdCode,
            canonicalTxCode: gdCode,
            canonicalTxLockId: row.canonicalTxLockId,
            dataEnv: targetEnv,
            sourceType: 'reconcile_2027_sheet_sync',
            sheetTab: row.sheetTab,
            sourceTabGid: row.gid,
            sheetRowIndex: row.rowIndex,
            accountGroup,
            fundAccountGroup,
            direction: row.direction,
            amount: row.amountVnd,
            allocatedAmount: effIntAmt,
            remainingAmount: 0,
            ...(row.isMixedBooking2026 ? {
              booking2026Classification: BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027,
              isBooking2026: true,
              isPureBooking2026: false,
              isMixedBooking2026: true,
              booking2026AmountVnd: row.booking2026AmountVnd,
              allocatable2027Vnd: row.allocatable2027Vnd
            } : {}),
            txDate: row.txDateIso,
            txRef: row.txRefNormalized,
            description: row.description,
            bankPayerName: realBankPayer,
            category30Id: row.internalExpenseCategory.id,
            category30Label: row.internalExpenseCategory.label,
            businessCategory: effectiveBizCat,
            ...(agkkAutoTopupMeta ? { agkkAutoTopup: agkkAutoTopupMeta } : {}),
            directorParty: row.directorParty || '',
            reserveFundCode: row.reserveFundCode || '',
            linkedVoucherNo: pcNo,
            linkedVoucherNos: [pcNo],
            webVoucherLink: webLink,
            rowColorState: 'green',
            status: 'allocated',
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          });

          row.txId = gdCode;
          row.voucherNo = pcNo;
          row.voucherNos = [pcNo];
          row.webVoucherLink = webLink;
          if (agkkAutoTopupMeta) row.agkkAutoTopup = agkkAutoTopupMeta;
          committedLocksPendingWriteback.push({ canonicalTxLockId: row.canonicalTxLockId, recLockDocId: row.recLockDocId });
          continue;
        }

        // Branch D: Non-order Office Income PT
        if (row.isOfficeIncomeNonOrder === true && catObj && isRowOfficeIncome) {
          const vNo = ptCodes[ptCursor++];
          const effOffAmt = row.isMixedBooking2026 ? row.allocatable2027Vnd : row.amountVnd;
          rowVoucherNos.push(vNo);
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, vNo, {
            voucherNo: vNo,
            voucherType: VOUCHER_TYPES.RECEIPT,
            voucherScope: VOUCHER_SCOPES.GENERAL_RECEIPT || 'general_receipt',
            businessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
            isOfficeIncome: true,
            category30: catObj.id,
            category30Id: catObj.id,
            category30Label: catObj.label,
            officeBranchCode,
            branchCode: officeBranchCode,
            branch: officeBranchCode,
            branchOffice: officeBranchCode,
            accountGroup,
            fundAccountGroup,
            accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
            dataEnv: targetEnv,
            orderCode: '',
            orderGuestRepName: '',
            salesEmail: '',
            bankTxId: gdCode,
            linkedBankTxId: gdCode,
            canonicalTxLockId: row.canonicalTxLockId,
            reconcileIdemKey: row.idemKey,
            amount: effOffAmt,
            signedAmount: effOffAmt,
            partyName: realBankPayer || catObj.label,
            bankPayerName: realBankPayer,
            payerName: realBankPayer || catObj.label,
            payerVerificationStatus: realBankPayer ? 'verified_bank_statement' : 'unverified_statement',
            receiverName: '',
            reason: row.description || catObj.label,
            paymentMethod: 'bank_transfer',
            bankAccount: row.sourceGroup,
            voucherDate: row.txDateIso,
            txDate: row.txDateIso,
            statementDate: row.txDateIso,
            status: 'active',
            isVerified: true,
            verificationStatus: 'verified',
            qrPointsAwarded: 0,
            exportablePdf: true,
            appliedToOrderCash: false,
            createdBy: actor.email,
            createdByName: actor.name,
            createdAt: nowIso,
            updatedAt: nowIso
          });

          const lockObj = {
            lockId: row.canonicalTxLockId || row.recLockDocId,
            canonicalTxLockId: row.canonicalTxLockId,
            reconcileIdemKey: row.idemKey,
            dataEnv: targetEnv,
            sourceGroup: row.sourceGroup,
            sheetTab: row.sheetTab,
            sheetRowIndex: row.rowIndex,
            txRefNormalized: row.txRefNormalized,
            txDateIso: row.txDateIso,
            direction: row.direction,
            amountVnd: row.amountVnd,
            allocatedTotalVnd: effOffAmt,
            txId: gdCode,
            voucherNo: vNo,
            voucherNos: [vNo],
            voucherType: VOUCHER_TYPES.RECEIPT,
            businessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
            category30Id: catObj.id,
            category30Label: catObj.label,
            officeBranchCode,
            branchCode: officeBranchCode,
            surplusPendingVoucherNo: '',
            allocationIds: [],
            statusLabel: row.statusLabel,
            writebackState: 'PENDING_SHEET_WRITEBACK',
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          };
          tx.set(RECONCILE_2027_LOCK_COLLECTION, row.recLockDocId, lockObj);
          if (row.canonicalTxLockId && row.canonicalTxLockId !== row.recLockDocId) {
            tx.set(RECONCILE_2027_LOCK_COLLECTION, row.canonicalTxLockId, lockObj);
          }
          tx.set(OPS_COLLECTIONS.IDEMPOTENCY, cleanOpsDocId(`rec_l1_${targetEnv}_${row.idemKey}`, 120), lockObj);
          tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, {
            txId: gdCode,
            canonicalTxCode: gdCode,
            canonicalTxLockId: row.canonicalTxLockId,
            dataEnv: targetEnv,
            sourceType: 'reconcile_2027_sheet_sync',
            sheetTab: row.sheetTab,
            sourceTabGid: row.gid,
            sheetRowIndex: row.rowIndex,
            accountGroup,
            fundAccountGroup,
            direction: row.direction,
            amount: row.amountVnd,
            allocatedAmount: effOffAmt,
            remainingAmount: 0,
            ...(row.isMixedBooking2026 ? {
              booking2026Classification: BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027,
              isBooking2026: true,
              isPureBooking2026: false,
              isMixedBooking2026: true,
              booking2026AmountVnd: row.booking2026AmountVnd,
              allocatable2027Vnd: row.allocatable2027Vnd
            } : {}),
            surplusPendingAmount: 0,
            surplusPendingVoucherNo: '',
            txDate: row.txDateIso,
            txRef: row.txRefNormalized,
            description: row.description,
            bankPayerName: realBankPayer,
            payerName: realBankPayer,
            confirmedCodeCell: '',
            businessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
            isOfficeIncome: true,
            category30Id: catObj.id,
            category30Label: catObj.label,
            lastSyncedSheetCategory: catObj.label,
            officeBranchCode,
            branchCode: officeBranchCode,
            branch: officeBranchCode,
            linkedVoucherNo: vNo,
            linkedVoucherNos: [vNo],
            rowColorState: row.rowColorState,
            status: 'allocated',
            createdBy: actor.email,
            createdAt: nowIso,
            updatedAt: nowIso
          });

          row.txId = gdCode;
          row.voucherNo = vNo;
          row.voucherNos = [vNo];
          row.surplusPendingVoucherNo = '';
          committedLocksPendingWriteback.push({ canonicalTxLockId: row.canonicalTxLockId, recLockDocId: row.recLockDocId });
          continue;
        }

        // Branch E: Order allocations (PT or PC, including Re-open PTC -> PT when accountant fills col L/W!)
        for (let k = 0; k < row.resolvedAllocs.length; k += 1) {
          const line = row.resolvedAllocs[k];
          const vNo = isOut ? pcCodes[pcCursor++] : ptCodes[ptCursor++];
          rowVoucherNos.push(vNo);
          const curOrder = liveOrdersMap.get(line.orderCode);
          if (!curOrder) continue;

          const totalRec = Math.max(0, Math.round(Number(curOrder.totalReceivable) || 0));
          const actualRecBefore = Math.max(0, Math.round(Number(curOrder.actualReceived) || 0));
          const refundPaid = Math.max(0, Math.round(Number(curOrder.customerRefundPaid) || 0));
          const actualRecAfter = !isOut ? actualRecBefore + line.amountVnd : actualRecBefore;
          const netRecAfter = Math.max(0, actualRecAfter - refundPaid);
          const remRecAfter = Math.max(0, totalRec - netRecAfter);

          const allocId = cleanOpsDocId(`alloc_${gdCode}_${line.orderCode}_${stamp}_${k}`, 120);
          rowAllocIds.push(allocId);
          tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, {
            allocationId: allocId,
            txId: gdCode,
            voucherNo: vNo,
            orderCode: line.orderCode,
            dataEnv: targetEnv,
            direction: row.direction,
            amount: line.amountVnd,
            status: ALLOCATION_STATUSES.ACTIVE,
            accountGroup,
            fundAccountGroup,
            bankAccount: row.sourceGroup,
            txRef: row.txRefNormalized,
            txDate: row.txDateIso,
            sourceType: 'reconcile_2027_sheet_sync',
            sourceConfirmColumn: row.schema.confirmCol,
            reconcileIdemKey: row.idemKey,
            allocatedBy: actor.email,
            allocatedAt: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso
          });

          const payerName = realBankPayer || sanitizeOpsText(curOrder.guestRepName || curOrder.ctvName || '', 160);
          const resolvedOrderRowBizCat = isRowOfficeIncome
            ? BUSINESS_CATEGORIES.OFFICE_INCOME
            : (catObj?.businessCategory || catObj?.legacyBusinessCategory || (isOut ? BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT : BUSINESS_CATEGORIES.ORDER_RECEIPT));
          const resolvedOrderRowBranch = officeBranchCode || String(curOrder.branchCode || curOrder.branch || actor.branch || '');
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, vNo, {
            voucherNo: vNo,
            voucherType: isOut ? VOUCHER_TYPES.PAYMENT : VOUCHER_TYPES.RECEIPT,
            voucherScope: isRowOfficeIncome ? (VOUCHER_SCOPES.GENERAL_RECEIPT || 'general_receipt') : VOUCHER_SCOPES.ORDER_PAYMENT,
            businessCategory: resolvedOrderRowBizCat,
            ...(isRowOfficeIncome ? { isOfficeIncome: true, officeBranchCode } : {}),
            ...(catObj ? { category30: catObj.id, category30Id: catObj.id, category30Label: catObj.label } : {}),
            accountGroup,
            fundAccountGroup,
            accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
            dataEnv: targetEnv,
            orderCode: line.orderCode,
            orderGuestRepName: String(curOrder.guestRepName || ''),
            salesEmail: String(curOrder.salesEmail || ''),
            branchCode: resolvedOrderRowBranch,
            branch: resolvedOrderRowBranch,
            bankTxId: gdCode,
            linkedBankTxId: gdCode,
            canonicalTxLockId: row.canonicalTxLockId,
            ...(row.reopenPtcLock?.ptcVoucherNo ? { convertedFromPtcNo: row.reopenPtcLock.ptcVoucherNo } : {}),
            reconcileIdemKey: row.idemKey,
            amount: line.amountVnd,
            signedAmount: isOut ? -line.amountVnd : line.amountVnd,
            partyName: payerName,
            bankPayerName: realBankPayer,
            payerName: isOut ? '' : payerName,
            payerVerificationStatus: isOut ? '' : (realBankPayer ? 'verified_bank_statement' : 'unverified_statement'),
            receiverName: isOut ? payerName : '',
            reason: isOut ? `Thanh toán NCC cho đơn hàng ${line.orderCode}` : `Thanh toán cho đơn hàng ${line.orderCode}`,
            paymentMethod: 'bank_transfer',
            bankAccount: row.sourceGroup,
            voucherDate: row.txDateIso,
            txDate: row.txDateIso,
            statementDate: row.txDateIso,
            status: isOut ? 'paid' : 'active',
            ...(isOut ? {
              disbursementStatus: OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID,
              disbursementStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS.matched_paid,
              waitingBankStatement: false,
              actualPaidVnd: line.amountVnd,
              remainingToPayVnd: 0
            } : {}),
            isVerified: true,
            verificationStatus: 'verified',
            statementVerified: true,
            qrPointsAwarded: 0,
            webVoucherLink: `https://ctv.timestravel.vn/?opsView=reconcile&voucher=${encodeURIComponent(vNo)}`,
            exportablePdf: !isOut,
            appliedToOrderCash: true,
            createdBy: actor.email,
            createdByName: actor.name,
            createdAt: nowIso,
            updatedAt: nowIso
          });

          const nextOrder = { ...curOrder };
          const prevMask = Math.max(0, Math.min(63, Math.floor(Number(curOrder.confirmedAccountMask ?? curOrder.accountMask) || 0)));
          if (!isOut) {
            nextOrder.actualReceived = actualRecAfter;
            nextOrder.netCustomerReceived = netRecAfter;
            nextOrder.remainingReceivable = remRecAfter;
            nextOrder.confirmedAccountMask = prevMask | accountGroupBit;
            nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
              id: vNo,
              type: 'RECEIPT',
              date: row.txDateIso || nowIso,
              amountVnd: line.amountVnd
            });
            if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && totalRec > 0 && netRecAfter >= totalRec) {
              nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
            }
            const recOwnerUid = String(nextOrder.salesUid || nextOrder.ownerUid || '').trim();
            const recOwnerEmail = String(nextOrder.salesEmail || nextOrder.createdBy || '').trim().toLowerCase();
            const recOwnerStaffId = normalizeCanonicalStaffId(nextOrder.salesStaffId || nextOrder.staffId || '');
            if (recOwnerUid || recOwnerEmail || recOwnerStaffId) {
              receiptNotifPayloads.push({
                dataEnv: targetEnv,
                ptNo: vNo,
                orderCode: nextOrder.orderCode,
                order: nextOrder,
                ownerUid: recOwnerUid,
                ownerEmail: recOwnerEmail,
                ownerStaffId: recOwnerStaffId,
                branchCode: formatCanonicalBranchCode(nextOrder.branchCode || nextOrder.branch || ''),
                amountReceived: line.amountVnd,
                remainingReceivable: remRecAfter,
                paidFull: remRecAfter === 0 && line.amountVnd > 0,
                receiptSource: 'bank_transfer',
                source: 'reconcile_2027_sheet_sync',
                txCode: row.txRefNormalized || gdCode,
                actorEmail: actor.email,
                actorName: actor.name || 'Kế toán tổng hợp',
                writeBellDoc: true,
                skipStampBump: true
              });
            }
          } else {
            nextOrder.actualPaid = Math.max(0, Math.round(Number(curOrder.actualPaid) || 0)) + line.amountVnd;
            if (Number(curOrder.totalPayable ?? curOrder.totalNet) > 0) {
              nextOrder.remainingPayable = Math.max(0, Math.round(Number(curOrder.totalPayable ?? curOrder.totalNet) || 0) - nextOrder.actualPaid);
            }
            nextOrder.confirmedAccountMask = prevMask | (accountGroupBit << 3);
          }
          const synced = await syncOrderAndIndexInTx(tx, env, nextOrder);
          liveOrdersMap.set(synced.orderCode, synced);
        }

        // If converting from an earlier PTC (C04 Re-open PTC -> PT), mark old PTC allocated cleanly
        if (row.reopenPtcLock?.ptcVoucherNo) {
          const oldPtcNo = row.reopenPtcLock.ptcVoucherNo;
          const oldPtcSnap = txSnapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, oldPtcNo));
          if (oldPtcSnap?.exists && oldPtcSnap.data) {
            tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, oldPtcNo, {
              ...oldPtcSnap.data,
              status: 'allocated',
              convertedToVoucherNos: rowVoucherNos,
              allocatedAmount: row.totalAllocated,
              remainingAmount: row.surplusAmount,
              convertedAt: nowIso,
              convertedBy: actor.email,
              updatedAt: nowIso
            });
          }
        }

        let surplusPtcNo = '';
        if (row.surplusAmount > 0 && !isOut && !isOutflowBankTxRecord(row)) {
          surplusPtcNo = ptcCodes[ptcCursor++];
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, surplusPtcNo, {
            voucherNo: surplusPtcNo,
            voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
            voucherScope: 'general_receipt',
            businessCategory: BUSINESS_CATEGORIES.ORDER_RECEIPT,
            accountGroup,
            fundAccountGroup,
            dataEnv: targetEnv,
            orderCode: '',
            bankTxId: gdCode,
            linkedBankTxId: gdCode,
            canonicalTxLockId: row.canonicalTxLockId,
            reconcileIdemKey: row.idemKey,
            pendingReason: 'PARTIAL_SURPLUS_REMAINDER',
            amount: row.surplusAmount,
            remainingAmount: row.surplusAmount,
            bankPayerName: realBankPayer,
            payerName: realBankPayer,
            voucherDate: row.txDateIso,
            txDate: row.txDateIso,
            reason: `Phần dư chưa đối soát (${gdCode})`,
            status: 'pending',
            exportablePdf: false,
            appliedToOrderCash: false,
            createdBy: actor.email,
            createdByName: actor.name,
            createdAt: nowIso,
            updatedAt: nowIso
          });
        }

        const lockObj = {
          lockId: row.canonicalTxLockId || row.recLockDocId,
          canonicalTxLockId: row.canonicalTxLockId,
          reconcileIdemKey: row.idemKey,
          dataEnv: targetEnv,
          sourceGroup: row.sourceGroup,
          sheetTab: row.sheetTab,
          sheetRowIndex: row.rowIndex,
          txRefNormalized: row.txRefNormalized,
          txDateIso: row.txDateIso,
          direction: row.direction,
          amountVnd: row.amountVnd,
          allocatedTotalVnd: row.totalAllocated,
          txId: gdCode,
          voucherNo: rowVoucherNos[0] || '',
          voucherNos: rowVoucherNos,
          voucherType: isOut ? VOUCHER_TYPES.PAYMENT : VOUCHER_TYPES.RECEIPT,
          ...(row.reopenPtcLock?.ptcVoucherNo ? { convertedFromPtcNo: row.reopenPtcLock.ptcVoucherNo } : {}),
          surplusPendingVoucherNo: surplusPtcNo,
          allocationIds: rowAllocIds,
          statusLabel: row.statusLabel,
          writebackState: 'PENDING_SHEET_WRITEBACK',
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(RECONCILE_2027_LOCK_COLLECTION, row.recLockDocId, lockObj);
        if (row.canonicalTxLockId && row.canonicalTxLockId !== row.recLockDocId) {
          tx.set(RECONCILE_2027_LOCK_COLLECTION, row.canonicalTxLockId, lockObj);
        }
        tx.set(OPS_COLLECTIONS.IDEMPOTENCY, cleanOpsDocId(`rec_l1_${targetEnv}_${row.idemKey}`, 120), lockObj);
        tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdCode, {
          txId: gdCode,
          canonicalTxCode: gdCode,
          canonicalTxLockId: row.canonicalTxLockId,
          dataEnv: targetEnv,
          sourceType: 'reconcile_2027_sheet_sync',
          sheetTab: row.sheetTab,
          sourceTabGid: row.gid,
          sheetRowIndex: row.rowIndex,
          accountGroup,
          fundAccountGroup,
          direction: row.direction,
          amount: row.amountVnd,
          allocatedAmount: row.totalAllocated,
          remainingAmount: row.surplusAmount,
          surplusPendingAmount: row.surplusAmount,
          surplusPendingVoucherNo: surplusPtcNo,
          txDate: row.txDateIso,
          txRef: row.txRefNormalized,
          description: row.description,
          bankPayerName: realBankPayer,
          payerName: realBankPayer,
          confirmedCodeCell: row.confirmedCodeCell,
          directorParty: row.directorParty || '',
          reserveFundCode: row.reserveFundCode || '',
          booking2026Classification: row.booking2026Classification || BOOKING_2026_CLASSIFICATIONS.NONE_2027,
          isBooking2026: Boolean(row.isBooking2026),
          isPureBooking2026: Boolean(row.isPureBooking2026),
          isMixedBooking2026: Boolean(row.isMixedBooking2026),
          booking2026AmountVnd: row.booking2026AmountVnd || 0,
          allocatable2027Vnd: row.isMixedBooking2026 ? row.allocatable2027Vnd : row.amountVnd,
          booking2026SyncState: BOOKING_2026_SYNC_STATES.SYNCED,
          linkedVoucherNo: rowVoucherNos[0] || '',
          linkedVoucherNos: rowVoucherNos,
          rowColorState: row.rowColorState,
          status: row.surplusAmount > 0 ? 'partial' : 'allocated',
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        });

        row.txId = gdCode;
        row.voucherNo = rowVoucherNos.join(', ');
        row.voucherNos = rowVoucherNos;
        row.surplusPendingVoucherNo = surplusPtcNo;
        committedLocksPendingWriteback.push({ canonicalTxLockId: row.canonicalTxLockId, recLockDocId: row.recLockDocId });
      }

      appendOpsAuditInTx(tx, {
        actor,
        action: 'sync_reconcile_2027_sheet',
        entityType: 'reconcile_2027_sheet',
        entityId: cleanOpsDocId(`sync4tab_${Date.now()}`, 64),
        dataEnv: targetEnv,
        detail: {
          sheetId,
          rowsCommitted: readyToCommit.length,
          statementVerifiedCount: statementVerifyRows.length,
          queuedReviewCount: reviewQueueRows.length,
          syncedAt: nowIso
        }
      });
      tx.flush();
    }, { fetcher });
  }

  // Stage 5: Build 1 `values:batchUpdate` (U/V/W on 3 tabs; AC/AD ONLY on TK PL — NEVER U/V/W!) + 1 `spreadsheets:batchUpdate` (3-color shading)
  const valueWriteData = [];
  const colorEntries = [];
  for (const row of scannedRows) {
    const colorSpec = resolveReconcile2027SheetRowColorSpec(row.rowColorState);
    row.rowColorHex = colorSpec.hex;
    colorEntries.push({
      sheetId: row.gid,
      rowIndex: row.rowIndex,
      rowColorState: colorSpec.state
    });

    const voucherText = String(row.voucherNo || '').trim();
    if (row.outcome === 'CLASSIFIED_BOOKING_2026') {
      if (row.isPl) {
        valueWriteData.push({
          range: `'${row.sheetTab}'!AD${row.rowIndex}`,
          majorDimension: 'ROWS',
          values: [[sanitizeOpsText(row.statusLabel || 'Booking 2026 (ngoài sổ 2027)', 100)]]
        });
      } else {
        valueWriteData.push({
          range: `'${row.sheetTab}'!V${row.rowIndex}`,
          majorDimension: 'ROWS',
          values: [[sanitizeOpsText(row.statusLabel || 'Booking 2026 (ngoài sổ 2027)', 100)]]
        });
      }
    } else if (voucherText || row.statusLabel) {
      if (row.isPl) {
        // STRICT INVARIANT: On TK PL, ONLY write AC (voucher code) & AD (status); NEVER touch U/V/W!
        valueWriteData.push({
          range: `'${row.sheetTab}'!AC${row.rowIndex}:AD${row.rowIndex}`,
          majorDimension: 'ROWS',
          values: [[voucherText || row.existingVoucherCode || '', sanitizeOpsText(row.statusLabel || '', 100)]]
        });
      } else {
        const amtOut = row.totalAllocated > 0 ? row.totalAllocated : '';
        valueWriteData.push({
          range: `'${row.sheetTab}'!U${row.rowIndex}:W${row.rowIndex}`,
          majorDimension: 'ROWS',
          values: [[voucherText || row.existingVoucherCode || '', sanitizeOpsText(row.statusLabel || '', 100), amtOut]]
        });
      }
    }
  }

  const valueWritePayload = valueWriteData.length > 0
    ? { valueInputOption: 'RAW', data: valueWriteData }
    : null;
  const colorBatchUpdatePayload = buildReconcile2027RowColorBatchRequests(colorEntries, { endColumnIndex: batchEndColIndex });

  let valuesPushed = false;
  let colorsPushed = false;
  if (!dryRun && !body?.skipSheetWriteback) {
    if (!sheetsToken && String(env?.FB_SA_CLIENT_EMAIL || '').trim() && String(env?.FB_SA_PRIVATE_KEY || '').trim()) {
      sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
    }
    if (sheetsToken && valueWritePayload) {
      subrequestCount += 1;
      const vRes = await fetcher(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(valueWritePayload)
      }).catch(() => null);
      valuesPushed = Boolean(vRes && vRes.ok);
    }
    if (sheetsToken && colorBatchUpdatePayload.requests.length > 0) {
      subrequestCount += 1;
      const cRes = await fetcher(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}:batchUpdate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(colorBatchUpdatePayload)
      }).catch(() => null);
      colorsPushed = Boolean(cRes && cRes.ok);
    }

    // Mark locks SHEET_SYNCED ONLY when values:batchUpdate actually succeeded!
    // If Sheets returned 503 (valuesPushed === false), locks stay PENDING_SHEET_WRITEBACK for C11 recovery.
    const allLocksToMarkSynced = [...committedLocksPendingWriteback, ...recoveredLocksToMarkSynced];
    if (valuesPushed && allLocksToMarkSynced.length > 0) {
      subrequestCount += 1;
      await runFirestoreTransaction(env, saToken, async (rawTx) => {
        const tx = createCoalescingTxProxy(rawTx, env);
        const lockNames = [];
        for (const entry of allLocksToMarkSynced) {
          if (entry.canonicalTxLockId) lockNames.push(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, entry.canonicalTxLockId));
          if (entry.recLockDocId && entry.recLockDocId !== entry.canonicalTxLockId) {
            lockNames.push(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, entry.recLockDocId));
          }
        }
        const uniqueLockNames = Array.from(new Set(lockNames));
        const snapMap = uniqueLockNames.length ? await tx.batchGet(uniqueLockNames) : new Map();
        for (const entry of allLocksToMarkSynced) {
          for (const lid of [entry.canonicalTxLockId, entry.recLockDocId]) {
            if (!lid) continue;
            const sn = snapMap.get(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, lid));
            if (sn?.exists && sn.data) {
              tx.set(RECONCILE_2027_LOCK_COLLECTION, lid, {
                ...sn.data,
                writebackState: 'SHEET_SYNCED',
                sheetWritebackSucceeded: true,
                sheetSyncedAt: nowIso,
                updatedAt: nowIso
              });
            }
          }
        }
        tx.flush();
      }, { fetcher }).catch(() => {});
    }
  }

  if (!dryRun && receiptNotifPayloads.length > 0) {
    await dispatchReconcileReceiptNotificationsBatch(
      env,
      saToken,
      receiptNotifPayloads,
      { dataEnv: targetEnv, fetcher, nowIso, waitUntil }
    );
  }

  const issuedCount = scannedRows.filter((r) => r.outcome === 'ISSUED' || r.outcome === 'ISSUED_WITH_SURPLUS').length;
  const issuedPtcCount = scannedRows.filter((r) => r.outcome === 'ISSUED_PTC').length;
  const classifiedBooking2026Count = scannedRows.filter((r) => r.outcome === 'CLASSIFIED_BOOKING_2026').length;
  const matchedExistingPcCount = scannedRows.filter((r) => r.outcome === 'MATCHED_EXISTING_PC').length;
  const statementVerifiedCount = scannedRows.filter((r) => r.outcome === 'STATEMENT_VERIFIED_EXISTING_PT').length;
  const recoveredWritebackCount = scannedRows.filter((r) => r.outcome === 'RECOVERED_SHEET_WRITEBACK').length;
  const surplusCount = scannedRows.filter((r) => r.outcome === 'ISSUED_WITH_SURPLUS').length;
  const duplicateCount = scannedRows.filter((r) => r.outcome === 'DUPLICATE' || r.outcome === 'DUPLICATE_REOPEN').length;
  const missingInfoCount = scannedRows.filter((r) => r.outcome === 'MISSING_INFO').length;
  const errorCount = scannedRows.filter((r) => r.outcome === 'ERROR' || r.outcome === 'CLOSED_PERIOD_ADJUSTMENT_REQUIRED').length;

  return jsonResponse({
    ok: true,
    dryRun,
    dataEnv: targetEnv,
    sheetId,
    tabsProcessed: requestedTabs.map((t) => t.sheetTab),
    batchLimit: maxBatchRows,
    maxSubrequestsBudget: RECONCILE_2027_MAX_SUBREQUESTS_PER_TURN,
    subrequestCount,
    totalRowsScanned: scannedRows.length,
    skippedTerminalGreenCount,
    hasMore,
    nextCursor,
    remainingPendingRows: remainingAfterTurn,
    issuedCount,
    issuedPtcCount,
    classifiedBooking2026Count,
    matchedExistingPcCount,
    sheetColWidthUsed: batchColWidthUsed,
    statementVerifiedCount,
    recoveredWritebackCount,
    queuedReviewCount: reviewQueueRows.length,
    surplusCount,
    duplicateCount,
    missingInfoCount,
    errorCount,
    valuesPushed,
    colorsPushed,
    valueWritePayload,
    colorBatchUpdatePayload,
    rows: scannedRows.map((r) => ({
      sheetTab: r.sheetTab,
      sourceGroup: r.sourceGroup,
      gid: r.gid,
      rowIndex: r.rowIndex,
      txDateIso: r.txDateIso || '',
      txRef: r.txRef || '',
      canonicalTxLockId: r.canonicalTxLockId || '',
      direction: r.direction || '',
      amountVnd: r.amountVnd || 0,
      bankPayerName: r.bankPayerName || '',
      directorParty: r.directorParty || '',
      reserveFundCode: r.reserveFundCode || '',
      booking2026Classification: r.booking2026Classification || BOOKING_2026_CLASSIFICATIONS.NONE_2027,
      isBooking2026: Boolean(r.isBooking2026),
      isPureBooking2026: Boolean(r.isPureBooking2026),
      isMixedBooking2026: Boolean(r.isMixedBooking2026),
      booking2026AmountVnd: r.booking2026AmountVnd || 0,
      allocatable2027Vnd: r.isPureBooking2026 ? 0 : (r.isMixedBooking2026 ? r.allocatable2027Vnd : (r.amountVnd || 0)),
      confirmedCodeCell: r.confirmedCodeCell || '',
      category30Id: r.category30Id || r.officeIncomeCategory?.id || r.internalExpenseCategory?.id || '',
      category30Label: r.category30Label || r.officeIncomeCategory?.label || r.internalExpenseCategory?.label || '',
      businessCategory: r.businessCategory || '',
      officeBranchCode: r.officeBranchCode || '',
      branchCode: r.branchCode || '',
      outcome: r.outcome,
      errorCode: r.errorCode || '',
      voucherNo: r.voucherNo || '',
      webVoucherLink: r.webVoucherLink || '',
      recoveredWriteback: Boolean(r.recoveredWriteback),
      surplusAmount: r.surplusAmount || 0,
      surplusPendingVoucherNo: r.surplusPendingVoucherNo || '',
      rowColorState: resolveReconcile2027SheetRowColorSpec(r.rowColorState).state,
      rowColorHex: r.rowColorHex,
      statusLabel: r.statusLabel || '',
      qrReconcileStatusLabel: r.qrReconcileStatusLabel || '',
      isSupplierFundTopup: Boolean(r.isSupplierFundTopup),
      supplierTopupCode: r.supplierTopupCode || '',
      suggestedCategory30Id: r.suggestedCategory30Id || '',
      suggestedCategory30Label: r.suggestedCategory30Label || '',
      requiresOpenPeriodAdjustment: Boolean(r.requiresOpenPeriodAdjustment)
    }))
  }, 200, corsHeaders);
}

const CANONICAL_WEB_VOUCHER_HEADER = 'MÃ PHIẾU (WEB)';
const CANONICAL_WEB_STATUS_HEADER = 'TRẠNG THÁI PHIẾU (WEB)';
const NORMALIZE_2027_PRESERVED_COLS = Object.freeze(['L', 'W', 'M', 'X', 'AA', 'AE', 'U_PL', 'V_PL']);

function foldReconcile2027HeaderCell(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function inspectReconcile2027RangeCells(rows = [], { startRowIdx = 1, endRowIdx = 49, colIndices = [] } = {}) {
  const formulaCells = [];
  const nonEmptyCells = [];
  const maxR = Math.min(Array.isArray(rows) ? rows.length : 0, endRowIdx + 1);
  for (let r = startRowIdx; r < maxR; r += 1) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    for (const c of colIndices) {
      const val = String(row[c] ?? '').trim();
      if (!val) continue;
      const colLetter = c === 20 ? 'U' : (c === 21 ? 'V' : (c === 28 ? 'AC' : (c === 29 ? 'AD' : String(c))));
      if (val.startsWith('=')) {
        formulaCells.push({ col: colLetter, row: r + 1, formulaPreview: val.slice(0, 60) });
      } else {
        nonEmptyCells.push({ col: colLetter, row: r + 1, valuePreview: val.slice(0, 60) });
      }
    }
  }
  return { formulaCells, nonEmptyCells };
}

/**
 * Thẻ 33 (08.2): Explicit administrative action to normalize Reconcile 2027 headers safely:
 * - Only Founder / SuperAdmin (blocks Pilot Persona, Sales, Manager, Tax/Payment/General non-admin)
 * - dryRun defaults to true
 * - TK công ty (gid=1503): U1 -> 'MÃ PHIẾU (WEB)' (only when U1 is empty / 'MA PHIEU THU' / 'MA PHIEU WEB', and U2:V50 has 0 formulas)
 * - TK PL (gid=1504): AC1 -> 'MÃ PHIẾU (WEB)', AD1 -> 'TRẠNG THÁI PHIẾU (WEB)' (strictly verifies AC2:AD50 is 100% empty & 0 formulas)
 * - Strictly preserves L/W, M/X, amount columns, AA, AE, and TK PL U/V; writes full before/after audit log on apply.
 */
async function handleNormalizeReconcile2027Headers(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  if (isPilotPersonaReadOnly(actor)) {
    return assertNotReadOnlyPersona(actor, corsHeaders, {
      errorCode: 'PERSONA_PREVIEW_READ_ONLY',
      message: 'Chế độ xem thử vai trò (Persona) không được phép chuẩn hóa tiêu đề Sheet ĐỐI SOÁT 2027.'
    });
  }
  if (actor?.isSuperAdmin !== true) {
    return jsonResponse(
      {
        ok: false,
        error: 'ADMIN_ONLY_ACTION',
        message: 'Chỉ Founder / SuperAdmin mới được chạy chuẩn hóa tiêu đề Sheet ĐỐI SOÁT 2027.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const dryRun = body?.dryRun !== false;

  if (!dryRun) {
    const rawCfgDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
    const rawCfg = rawCfgDoc?.data && typeof rawCfgDoc.data === 'object' ? rawCfgDoc.data : {};
    const finCfg = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object' ? config.financeLiveConfig : {};
    const ksCheck = assertFinanceWriteAllowed({
      ...finCfg,
      ...rawCfg,
      killSwitchFinanceWrite: rawCfg.killSwitchFinanceWrite === true || finCfg.killSwitchFinanceWrite === true
    });
    if (!ksCheck.ok) {
      return jsonResponse(
        {
          ok: false,
          error: ksCheck.error,
          message: ksCheck.message,
          killSwitch: 'killSwitchFinanceWrite'
        },
        ksCheck.status || 423,
        corsHeaders
      );
    }
  }

  const expectedEnvSheetId = resolveReconcile2027SheetId(env, config);
  const requestedSheetId = sanitizeOpsText(body?.sheetId || '', 128);
  const rawSheetId = requestedSheetId || expectedEnvSheetId;
  if (!rawSheetId) {
    return jsonResponse(
      { ok: false, error: 'MISSING_RECONCILE_2027_SHEET_ID', message: 'Chưa cấu hình RECONCILE_2027_SHEET_ID.' },
      400,
      corsHeaders
    );
  }
  const sheetId = assertNotForbiddenTemplateSheet(rawSheetId, env);
  if (expectedEnvSheetId && requestedSheetId && requestedSheetId !== expectedEnvSheetId) {
    return jsonResponse(
      {
        ok: false,
        error: 'UNAUTHORIZED_RECONCILE_SHEET_ID',
        message: 'sheetId không khớp với RECONCILE_2027_SHEET_ID đã cấu hình.'
      },
      403,
      corsHeaders
    );
  }

  const COMPANY_TAB = 'TK công ty';
  const PL_TAB = 'TK PL';
  const COMPANY_GID = 1503;
  const PL_GID = 1504;

  let companyRows = null;
  let plRows = null;
  if (body?.tabSnapshots && typeof body.tabSnapshots === 'object') {
    companyRows = Array.isArray(body.tabSnapshots[COMPANY_TAB])
      ? body.tabSnapshots[COMPANY_TAB]
      : (Array.isArray(body.tabSnapshots.COMPANY_BANK) ? body.tabSnapshots.COMPANY_BANK : null);
    plRows = Array.isArray(body.tabSnapshots[PL_TAB])
      ? body.tabSnapshots[PL_TAB]
      : (Array.isArray(body.tabSnapshots.PL_ACCOUNT) ? body.tabSnapshots.PL_ACCOUNT : null);
  } else {
    if (!String(env?.FB_SA_CLIENT_EMAIL || '').trim() || !String(env?.FB_SA_PRIVATE_KEY || '').trim()) {
      return jsonResponse(
        { ok: false, error: 'MISSING_SA_CREDENTIALS', message: 'Chưa cấu hình FB_SA_CLIENT_EMAIL / FB_SA_PRIVATE_KEY cho Google Sheets API.' },
        503,
        corsHeaders
      );
    }
    const sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
    const rCompany = encodeURIComponent(`'${COMPANY_TAB}'!A1:AE50`);
    const rPl = encodeURIComponent(`'${PL_TAB}'!A1:AE50`);
    const getUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?ranges=${rCompany}&ranges=${rPl}&valueRenderOption=FORMULA`;
    const getRes = await fetcher(getUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${sheetsToken}` }
    });
    if (!getRes.ok) {
      const detail = await getRes.text().catch(() => '');
      return jsonResponse(
        {
          ok: false,
          error: 'SHEET_FORMULA_SAMPLE_UNAVAILABLE',
          upstreamStatus: getRes.status,
          detail: detail.slice(0, 300),
          message: 'Không đọc được dữ liệu A1:AE50 từ Google Sheets ĐỐI SOÁT 2027 — chặn Fail-Closed.'
        },
        409,
        corsHeaders
      );
    }
    const getJson = await getRes.json().catch(() => ({}));
    const vRanges = Array.isArray(getJson?.valueRanges) ? getJson.valueRanges : [];
    companyRows = Array.isArray(vRanges[0]?.values) ? vRanges[0].values : null;
    plRows = Array.isArray(vRanges[1]?.values) ? vRanges[1].values : null;
  }

  if (!Array.isArray(companyRows) || companyRows.length === 0 || !Array.isArray(plRows) || plRows.length === 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'SHEET_FORMULA_SAMPLE_UNAVAILABLE',
        message: 'Thiếu dữ liệu hàng tiêu đề/mẫu của TK công ty hoặc TK PL — chặn chuẩn hóa Fail-Closed.'
      },
      409,
      corsHeaders
    );
  }

  const plannedUpdates = [];
  const beforeSnapshot = {};
  const afterSnapshot = {};

  // 1. Validate TK công ty (gid=1503): U1 -> MÃ PHIẾU (WEB), 0 formulas in U2:V50
  const companyRow1 = Array.isArray(companyRows[0]) ? companyRows[0] : [];
  const u1Raw = String(companyRow1[20] ?? '').trim();
  const v1Raw = String(companyRow1[21] ?? '').trim();
  const u1Fold = foldReconcile2027HeaderCell(u1Raw);
  const companyDataInspect = inspectReconcile2027RangeCells(companyRows, {
    startRowIdx: 1,
    endRowIdx: 49,
    colIndices: [20, 21]
  });
  if (u1Raw.startsWith('=') || v1Raw.startsWith('=') || companyDataInspect.formulaCells.length > 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'SHEET_FORMULA_CELL_PROTECTED',
        tabName: COMPANY_TAB,
        gid: COMPANY_GID,
        blockedColumns: companyDataInspect.formulaCells.length > 0
          ? companyDataInspect.formulaCells
          : [{ col: u1Raw.startsWith('=') ? 'U' : 'V', row: 1, formulaPreview: (u1Raw.startsWith('=') ? u1Raw : v1Raw).slice(0, 60) }],
        message: 'Phát hiện ô công thức trong cột U/V của tab TK công ty — chặn chuẩn hóa Fail-Closed.'
      },
      409,
      corsHeaders
    );
  }
  const allowedCompanyU1 = new Set(['', 'MA PHIEU THU', 'MA PHIEU WEB', 'MA PHIEU (WEB)']);
  if (!allowedCompanyU1.has(u1Fold)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SHEET_HEADER_DRIFT_BLOCKED',
        tabName: COMPANY_TAB,
        gid: COMPANY_GID,
        cell: 'U1',
        currentValue: u1Raw,
        message: `Ô U1 của tab TK công ty đang chứa tiêu đề lạ ("${u1Raw}") — chặn ghi đè Fail-Closed.`
      },
      409,
      corsHeaders
    );
  }
  beforeSnapshot[`'${COMPANY_TAB}'!U1`] = u1Raw;
  afterSnapshot[`'${COMPANY_TAB}'!U1`] = CANONICAL_WEB_VOUCHER_HEADER;
  if (u1Raw !== CANONICAL_WEB_VOUCHER_HEADER) {
    plannedUpdates.push({
      tabName: COMPANY_TAB,
      gid: COMPANY_GID,
      cell: 'U1',
      range: `'${COMPANY_TAB}'!U1`,
      before: u1Raw,
      after: CANONICAL_WEB_VOUCHER_HEADER
    });
  }

  // 2. Validate TK PL (gid=1504): AC1 -> MÃ PHIẾU (WEB), AD1 -> TRẠNG THÁI PHIẾU (WEB), AC2:AD50 MUST be empty & 0 formulas
  const plRow1 = Array.isArray(plRows[0]) ? plRows[0] : [];
  const ac1Raw = String(plRow1[28] ?? '').trim();
  const ad1Raw = String(plRow1[29] ?? '').trim();
  const ac1Fold = foldReconcile2027HeaderCell(ac1Raw);
  const ad1Fold = foldReconcile2027HeaderCell(ad1Raw);
  const plDataInspect = inspectReconcile2027RangeCells(plRows, {
    startRowIdx: 1,
    endRowIdx: 49,
    colIndices: [28, 29]
  });
  if (ac1Raw.startsWith('=') || ad1Raw.startsWith('=') || plDataInspect.formulaCells.length > 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'SHEET_FORMULA_CELL_PROTECTED',
        tabName: PL_TAB,
        gid: PL_GID,
        blockedColumns: plDataInspect.formulaCells.length > 0
          ? plDataInspect.formulaCells
          : [{ col: ac1Raw.startsWith('=') ? 'AC' : 'AD', row: 1, formulaPreview: (ac1Raw.startsWith('=') ? ac1Raw : ad1Raw).slice(0, 60) }],
        message: 'Phát hiện ô công thức trong cột AC/AD của tab TK PL — chặn chuẩn hóa Fail-Closed.'
      },
      409,
      corsHeaders
    );
  }
  const allowedPlAc1 = new Set(['', 'MA PHIEU WEB', 'MA PHIEU (WEB)']);
  const allowedPlAd1 = new Set(['', 'TRANG THAI PHIEU WEB', 'TRANG THAI PHIEU (WEB)']);
  if (!allowedPlAc1.has(ac1Fold) || !allowedPlAd1.has(ad1Fold)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SHEET_HEADER_DRIFT_BLOCKED',
        tabName: PL_TAB,
        gid: PL_GID,
        currentValues: { AC1: ac1Raw, AD1: ad1Raw },
        message: `Ô AC1/AD1 của tab TK PL đang chứa tiêu đề lạ ("${ac1Raw}" / "${ad1Raw}") — chặn ghi đè Fail-Closed.`
      },
      409,
      corsHeaders
    );
  }
  const plAlreadyNormalized = ac1Raw === CANONICAL_WEB_VOUCHER_HEADER && ad1Raw === CANONICAL_WEB_STATUS_HEADER;
  if (!plAlreadyNormalized && plDataInspect.nonEmptyCells.length > 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'RECONCILE_PL_TARGET_RANGE_NOT_EMPTY',
        tabName: PL_TAB,
        gid: PL_GID,
        nonEmptyCells: plDataInspect.nonEmptyCells.slice(0, 20),
        message: `Phát hiện ${plDataInspect.nonEmptyCells.length} ô đang có dữ liệu trong vùng AC2:AD50 của tab TK PL — chặn ghi AC1/AD1 để bảo vệ dữ liệu.`
      },
      409,
      corsHeaders
    );
  }
  beforeSnapshot[`'${PL_TAB}'!AC1`] = ac1Raw;
  beforeSnapshot[`'${PL_TAB}'!AD1`] = ad1Raw;
  afterSnapshot[`'${PL_TAB}'!AC1`] = CANONICAL_WEB_VOUCHER_HEADER;
  afterSnapshot[`'${PL_TAB}'!AD1`] = CANONICAL_WEB_STATUS_HEADER;
  if (ac1Raw !== CANONICAL_WEB_VOUCHER_HEADER) {
    plannedUpdates.push({
      tabName: PL_TAB,
      gid: PL_GID,
      cell: 'AC1',
      range: `'${PL_TAB}'!AC1`,
      before: ac1Raw,
      after: CANONICAL_WEB_VOUCHER_HEADER
    });
  }
  if (ad1Raw !== CANONICAL_WEB_STATUS_HEADER) {
    plannedUpdates.push({
      tabName: PL_TAB,
      gid: PL_GID,
      cell: 'AD1',
      range: `'${PL_TAB}'!AD1`,
      before: ad1Raw,
      after: CANONICAL_WEB_STATUS_HEADER
    });
  }

  const tabsReport = [
    {
      tabName: COMPANY_TAB,
      gid: COMPANY_GID,
      currentU1: u1Raw,
      targetU1: CANONICAL_WEB_VOUCHER_HEADER,
      needsUpdate: u1Raw !== CANONICAL_WEB_VOUCHER_HEADER,
      formulaCountCheckedRange: 0,
      preservedAnchors: {
        L1: String(companyRow1[11] ?? '').trim(),
        M1: String(companyRow1[12] ?? '').trim(),
        AA1: String(companyRow1[26] ?? '').trim(),
        AE1: String(companyRow1[30] ?? '').trim()
      }
    },
    {
      tabName: PL_TAB,
      gid: PL_GID,
      currentAC1: ac1Raw,
      currentAD1: ad1Raw,
      targetAC1: CANONICAL_WEB_VOUCHER_HEADER,
      targetAD1: CANONICAL_WEB_STATUS_HEADER,
      ac2Ad50Empty: plDataInspect.nonEmptyCells.length === 0,
      needsUpdate: !plAlreadyNormalized,
      formulaCountCheckedRange: 0,
      preservedAnchors: {
        W1: String(plRow1[22] ?? '').trim(),
        X1: String(plRow1[23] ?? '').trim(),
        AA1: String(plRow1[26] ?? '').trim(),
        AE1: String(plRow1[30] ?? '').trim()
      }
    }
  ];

  const batchUpdatePayload = plannedUpdates.length > 0
    ? {
        valueInputOption: 'RAW',
        data: plannedUpdates.map((u) => ({
          range: u.range,
          majorDimension: 'ROWS',
          values: [[u.after]]
        }))
      }
    : null;

  if (dryRun) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      pushed: false,
      alreadyNormalized: plannedUpdates.length === 0,
      dataEnv: targetEnv,
      sheetId,
      tabs: tabsReport,
      plannedUpdates,
      preservedColumns: NORMALIZE_2027_PRESERVED_COLS,
      batchUpdatePayload
    }, 200, corsHeaders);
  }

  let sheetsResponse = null;
  if (batchUpdatePayload) {
    if (!String(env?.FB_SA_CLIENT_EMAIL || '').trim() || !String(env?.FB_SA_PRIVATE_KEY || '').trim()) {
      return jsonResponse(
        { ok: false, error: 'MISSING_SA_CREDENTIALS', message: 'Chưa cấu hình FB_SA_CLIENT_EMAIL / FB_SA_PRIVATE_KEY cho Google Sheets API.' },
        503,
        corsHeaders
      );
    }
    const sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
    const postUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`;
    const postRes = await fetcher(postUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sheetsToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(batchUpdatePayload)
    });
    if (!postRes.ok) {
      const detail = await postRes.text().catch(() => '');
      return jsonResponse(
        {
          ok: false,
          error: 'SHEETS_API_WRITE_FAILED',
          upstreamStatus: postRes.status,
          detail: detail.slice(0, 300),
          sheetId,
          batchUpdatePayload
        },
        postRes.status >= 400 && postRes.status < 500 ? postRes.status : 502,
        corsHeaders
      );
    }
    sheetsResponse = await postRes.json().catch(() => ({}));
  }

  await runFirestoreTransaction(env, saToken, async (tx) => {
    appendOpsAuditInTx(tx, {
      actor,
      action: 'normalize_reconcile_2027_headers',
      entityType: 'reconcile_2027_sheet',
      entityId: cleanOpsDocId(`HEADERS_${sheetId.slice(0, 24)}`, 64),
      dataEnv: targetEnv,
      detail: {
        sheetId,
        dryRun: false,
        pushed: Boolean(batchUpdatePayload),
        plannedUpdates,
        beforeSnapshot,
        afterSnapshot,
        preservedColumns: NORMALIZE_2027_PRESERVED_COLS,
        normalizedAt: nowIso
      }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dryRun: false,
    pushed: Boolean(batchUpdatePayload),
    alreadyNormalized: !batchUpdatePayload,
    auditLogged: true,
    dataEnv: targetEnv,
    sheetId,
    tabs: tabsReport,
    plannedUpdates,
    beforeSnapshot,
    afterSnapshot,
    preservedColumns: NORMALIZE_2027_PRESERVED_COLS,
    batchUpdatePayload,
    sheetsResponse
  }, 200, corsHeaders);
}

async function handleQrStaffPointsSummary(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filterMonth = String(body?.month || body?.periodKey || '').trim().slice(0, 7);
  const filterStaffId = normalizeCanonicalStaffId(body?.staffId || '');
  const includeTestData = body?.includeTestData === true && canManageTestDataFlagActor(actor);

  const [ledgerRes, voucherRes, sysRawSnap] = await Promise.all([
    fsListCollection(env, saToken, OPS_COLLECTIONS.SALES_POINTS_LEDGER, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null)
  ]);

  const sysRaw = sysRawSnap?.data && typeof sysRawSnap.data === 'object' ? sysRawSnap.data : {};
  const mbAutoReceiptLiveEnabled = sysRaw.mbAutoReceiptLiveEnabled === true
    || config?.financeLiveConfig?.mbAutoReceiptLiveEnabled === true;

  const amountByOrder = new Map();
  for (const row of (voucherRes?.docs || [])) {
    const v = row?.data || {};
    if ((v.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (!includeTestData && isRecordTestData(v)) continue;
    if (String(v.status || 'active').toLowerCase() === 'voided') continue;
    const srcTagUp = String(v.sourceTag || '').toUpperCase();
    if (srcTagUp !== 'QR_AUTO_RECEIPT' && srcTagUp !== 'TINGEE_QR_AUTO_RECEIPT' && v.isVerifiedDynamicQr !== true) continue;
    const oc = String(v.orderCode || '').trim().toUpperCase();
    if (!oc) continue;
    amountByOrder.set(oc, (amountByOrder.get(oc) || 0) + Math.max(0, Math.round(Number(v.amount) || 0)));
  }

  const byStaff = new Map();
  const byBranch = new Map();
  const byMonth = new Map();
  let testQrPointsTotal = 0;
  for (const row of (ledgerRes?.docs || [])) {
    const entry = row?.data || {};
    if (String(entry.eventType || '').trim().toUpperCase() !== 'QR_PAID') continue;
    if (entry.dataEnv && (entry.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const pk = String(entry.periodKey || entry.createdAt || '').slice(0, 7);
    if (filterMonth && pk && pk !== filterMonth) continue;
    if (isRecordTestData(entry)) {
      testQrPointsTotal += Math.max(0, Math.round(Number(entry.pointsDelta) || 0));
      if (!includeTestData) continue;
    }
    const staffId = normalizeCanonicalStaffId(entry.staffId || '') || String(entry.staffId || '').trim().toUpperCase();
    if (!staffId) continue;
    if (filterStaffId && staffId !== filterStaffId) continue;
    const branchLabel = sanitizeOpsText(entry.branch || entry.branchCode || 'Chưa phân VP', 60) || 'Chưa phân VP';

    if (!byStaff.has(staffId)) {
      byStaff.set(staffId, {
        staffId,
        salesName: sanitizeOpsText(entry.salesName || staffId, 120),
        salesEmail: String(entry.salesEmail || '').trim().toLowerCase(),
        branch: branchLabel,
        qrPointsTotal: 0,
        orderPointsMap: new Map(),
        orders: []
      });
    }
    const rec = byStaff.get(staffId);
    if (!rec.branch || rec.branch === 'Chưa phân VP') rec.branch = branchLabel;
    const delta = Math.round(Number(entry.pointsDelta) || 0);
    rec.qrPointsTotal += delta;
    const oc = String(entry.rootOrderCode || entry.orderCode || '').trim().toUpperCase();
    if (oc) {
      rec.orderPointsMap.set(oc, (rec.orderPointsMap.get(oc) || 0) + delta);
      rec.orders.push({
        orderCode: String(entry.orderCode || oc),
        rootOrderCode: oc,
        voucherNo: String(entry.voucherNo || ''),
        bankRef: String(entry.bankRef || ''),
        branch: branchLabel,
        periodKey: pk,
        pointsDelta: delta,
        type: String(entry.type || 'CREDIT'),
        amountVnd: amountByOrder.get(oc) || 0,
        createdAt: String(entry.createdAt || '')
      });
    }
    if (!byBranch.has(branchLabel)) byBranch.set(branchLabel, { branch: branchLabel, qrPointsTotal: 0, orderSet: new Set(), amountVnd: 0 });
    const bRec = byBranch.get(branchLabel);
    bRec.qrPointsTotal += delta;
    if (oc && delta > 0 && !bRec.orderSet.has(oc)) {
      bRec.orderSet.add(oc);
      bRec.amountVnd += amountByOrder.get(oc) || 0;
    }
    const mKey = pk || 'Khác';
    if (!byMonth.has(mKey)) byMonth.set(mKey, { month: mKey, qrPointsTotal: 0, orderSet: new Set(), amountVnd: 0 });
    const mRec = byMonth.get(mKey);
    mRec.qrPointsTotal += delta;
    if (oc && delta > 0 && !mRec.orderSet.has(oc)) {
      mRec.orderSet.add(oc);
      mRec.amountVnd += amountByOrder.get(oc) || 0;
    }
  }

  const rows = [];
  let totalPoints = 0;
  let totalOrders = 0;
  let totalValueVnd = 0;
  for (const rec of byStaff.values()) {
    const netPoints = Math.max(0, rec.qrPointsTotal);
    let activeOrderCount = 0;
    let totalQrAmt = 0;
    for (const [oc, pts] of rec.orderPointsMap.entries()) {
      if (pts > 0) {
        activeOrderCount += 1;
        totalQrAmt += amountByOrder.get(oc) || 0;
      }
    }
    const valVnd = netPoints * SALES_POINTS_RULES.POINT_VALUE_VND;
    totalPoints += netPoints;
    totalOrders += activeOrderCount;
    totalValueVnd += valVnd;
    rows.push({
      staffId: rec.staffId,
      salesName: rec.salesName,
      salesEmail: rec.salesEmail,
      branch: rec.branch || 'Chưa phân VP',
      qrAutoPaidOrdersCount: activeOrderCount,
      qrPointsTotal: netPoints,
      qrPointsValueVnd: valVnd,
      qrAutoReceiptAmountVnd: totalQrAmt,
      expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
      expenseGroupLabel: 'Chi phí Marketing',
      deductedFromCommission: false,
      orders: rec.orders
    });
  }
  rows.sort((a, b) => b.qrPointsTotal - a.qrPointsTotal || a.staffId.localeCompare(b.staffId));
  const byBranchRows = Array.from(byBranch.values())
    .map((b) => ({ branch: b.branch, qrAutoPaidOrdersCount: b.orderSet.size, qrPointsTotal: Math.max(0, b.qrPointsTotal), qrAutoReceiptAmountVnd: b.amountVnd }))
    .sort((a, b) => b.qrAutoPaidOrdersCount - a.qrAutoPaidOrdersCount);
  const byMonthRows = Array.from(byMonth.values())
    .map((m) => ({ month: m.month, qrAutoPaidOrdersCount: m.orderSet.size, qrPointsTotal: Math.max(0, m.qrPointsTotal), qrAutoReceiptAmountVnd: m.amountVnd }))
    .sort((a, b) => b.month.localeCompare(a.month));

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    month: filterMonth,
    mbAutoReceiptLiveEnabled,
    manualTransferEarnsQrPoints: false,
    expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
    expenseGroupLabel: 'Chi phí Marketing',
    deductedFromCommission: false,
    accountGroups: OPS_FUND_ACCOUNT_GROUPS,
    rows,
    byBranch: byBranchRows,
    byMonth: byMonthRows,
    totals: {
      staffCount: rows.length,
      qrAutoPaidOrdersCount: totalOrders,
      qrPointsTotal: totalPoints,
      testQrPointsTotal,
      qrPointsValueVnd: totalValueVnd
    }
  }, 200, corsHeaders);
}

/* ============================================================================
 * Thẻ 32 M07: 2-Way Cashflow Classification API (`list_cashflow_classify` & `save_cashflow_classify`)
 * - Hard-locked by BZ permission (`assertCanClassifyCashflow`: NV001 / NV005 TRUE; NV007 / NV006 / Sales 403).
 * - Uses standardized Sheet `Mục thu/chi` catalog (`RECONCILE_2027_CATEGORIES_30`).
 * - Pre-reads live cell `N` (TK công ty / TK NTS / Nguồn khác) or `Y` (TK PL) via 1 `values:batchGet`
 *   locating live row by immutable `(sourceTabGid + txFingerprint)`.
 * - Returns `409 SHEET_CATEGORY_CONFLICT` with both `webCategory` & `sheetCategory` when edited concurrently
 *   (`resolution: 'keep_web' | 'keep_sheet'`).
 * - NEVER changes amount, NEVER changes `Đã chi` status, NEVER creates a new voucher!
 * ============================================================================ */

const CASHFLOW_CLASSIFY_ACTIONS = new Set(['list_cashflow_classify', 'save_cashflow_classify']);

async function handleListCashflowClassify(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const includeTestData = body?.includeTestData === true && canManageTestDataFlagActor(actor);
  const sourceFilterRaw = String(body?.fundAccountGroup || body?.sourceGroup || 'ALL').trim().toUpperCase();
  const monthFilter = String(body?.month || body?.ym || '').trim().slice(0, 7);
  const dirFilterRaw = String(body?.direction || 'OUT').trim().toUpperCase();
  const catFilter = String(body?.categoryFilter || 'all').trim().toLowerCase();
  const search = foldViLowerSimple(body?.search || '');

  const [txDocsRes, voucherDocsRes] = await Promise.all([
    fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.BANK_TRANSACTIONS,
      { fieldPath: 'dataEnv', op: 'EQUAL', value: targetEnv, limit: 2000, fallbackToBounded: true, maxFallbackDocs: 2000 },
      fetcher
    ).catch(() => ({ docs: [] })),
    fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.VOUCHERS_CASH,
      { fieldPath: 'dataEnv', op: 'EQUAL', value: targetEnv, limit: 2000, fallbackToBounded: true, maxFallbackDocs: 2000 },
      fetcher
    ).catch(() => ({ docs: [] }))
  ]);

  const voucherByNo = new Map();
  for (const row of (voucherDocsRes?.docs || [])) {
    const v = row?.data || {};
    const vNo = String(v.voucherNo || row.id || '').trim().toUpperCase();
    if (vNo) voucherByNo.set(vNo, v);
  }

  const items = [];
  for (const row of (txDocsRes?.docs || [])) {
    const t = row?.data || {};
    const txId = String(t.txId || row.id || '').trim();
    if (!txId) continue;
    if ((t.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (!includeTestData && isRecordTestData(t)) continue;
    if (t.isSupplierFundOffset === true || String(t.fundAccountGroup || t.accountGroup || '').toUpperCase() === 'SUPPLIER_FUND_OFFSET') {
      continue;
    }

    const dir = normalizeDirection(t.direction);
    if (dirFilterRaw !== 'ALL' && dir !== dirFilterRaw) continue;

    const tabSpec = resolveReconcile2027TabCols(
      t.sourceTabGid || t.sheetTab || t.bankTabSourceGroup || t.fundAccountGroup || t.accountGroup || 'COMPANY_BANK'
    ) || RECONCILE_2027_4TAB_COLS.COMPANY_BANK;

    if (sourceFilterRaw && sourceFilterRaw !== 'ALL' && tabSpec.fundAccountGroup !== sourceFilterRaw) {
      continue;
    }

    const txDate = String(t.statementDate || t.txDate || '').slice(0, 10);
    if (monthFilter && txDate && txDate.slice(0, 7) !== monthFilter) continue;

    const linkedVoucherNo = String(t.linkedVoucherNo || (Array.isArray(t.linkedVoucherNos) ? t.linkedVoucherNos[0] : '') || '').trim().toUpperCase();
    const linkedVoucher = linkedVoucherNo ? voucherByNo.get(linkedVoucherNo) : null;
    const rawCatLabel = String(t.category30Label || linkedVoucher?.category30Label || '').trim();
    const rawCatId = String(t.category30Id || linkedVoucher?.category30Id || '').trim();
    const isClassified = Boolean(rawCatLabel || rawCatId);

    if (catFilter === 'unclassified' && isClassified) continue;
    if (catFilter === 'classified' && !isClassified) continue;
    if (catFilter && catFilter !== 'all' && catFilter !== 'unclassified' && catFilter !== 'classified') {
      if (foldViLowerSimple(rawCatId) !== catFilter && foldViLowerSimple(rawCatLabel) !== catFilter) continue;
    }

    if (search) {
      const hay = foldViLowerSimple([
        txId,
        linkedVoucherNo,
        t.orderCode,
        t.description,
        t.txRef,
        t.bankTxRef,
        linkedVoucher?.partyName,
        linkedVoucher?.receiverName,
        rawCatLabel
      ].filter(Boolean).join(' '));
      if (!hay.includes(search)) continue;
    }

    items.push({
      txId,
      txDate,
      direction: dir,
      amount: Math.max(0, Math.round(Number(t.amount) || 0)),
      fundAccountGroup: tabSpec.fundAccountGroup,
      sheetTab: tabSpec.sheetTab,
      sourceTabGid: tabSpec.gid,
      categoryCol: tabSpec.categoryCol,
      voucherCodeCol: tabSpec.voucherCodeCol,
      txFingerprint: String(t.txFingerprint || t.tier1RefKey || t.tier2BatchKey || t.txRef || t.bankTxRef || txId),
      bankTxRef: String(t.bankTxRef || t.txRef || ''),
      description: String(t.description || ''),
      voucherNo: linkedVoucherNo,
      disbursementProposalNo: String(t.disbursementProposalNo || linkedVoucher?.disbursementProposalNo || ''),
      orderCode: String(t.orderCode || linkedVoucher?.orderCode || ''),
      partyName: String(linkedVoucher?.receiverName || linkedVoucher?.partyName || ''),
      disbursementStatus: String(linkedVoucher?.disbursementStatus || linkedVoucher?.status || t.status || ''),
      category30Id: rawCatId,
      category30Label: rawCatLabel,
      businessCategory: String(t.businessCategory || linkedVoucher?.businessCategory || ''),
      officeBranchCode: String(t.officeBranchCode || linkedVoucher?.officeBranchCode || ''),
      branchCode: String(t.branchCode || t.branch || linkedVoucher?.branchCode || linkedVoucher?.branch || ''),
      sheetCategoryValue: String(t.lastSyncedSheetCategory ?? rawCatLabel ?? ''),
      note: String(t.classifyNote || t.note || ''),
      classifyNote: String(t.classifyNote || t.note || ''),
      categorySyncStatus: String(t.categorySyncStatus || 'synced'),
      isClassified
    });
  }

  items.sort((a, b) => String(b.txDate).localeCompare(String(a.txDate)) || String(b.txId).localeCompare(String(a.txId)));
  const classifiedCount = items.filter((i) => i.isClassified).length;
  const outCategories = RECONCILE_2027_CATEGORIES_34.filter((c) => Array.isArray(c.directions) && c.directions.includes('OUT'));
  const inCategories = RECONCILE_2027_CATEGORIES_34.filter((c) => Array.isArray(c.directions) && c.directions.includes('IN'));

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    categories: RECONCILE_2027_CATEGORIES_34,
    officeIncomeCategories: OFFICE_INCOME_CATEGORIES_4,
    outCategories,
    inCategories,
    items,
    summary: {
      totalCount: items.length,
      classifiedCount,
      unclassifiedCount: items.length - classifiedCount,
      totalAmountVnd: items.reduce((s, x) => s + x.amount, 0)
    }
  }, 200, corsHeaders);
}

async function handleSaveCashflowClassify(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  const txId = cleanOpsDocId(body?.txId || '', 96);
  if (!txId) {
    return jsonResponse({ ok: false, error: 'MISSING_TX_ID', message: 'Thieu ma giao dich sao ke (txId).' }, 400, corsHeaders);
  }
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const resolution = String(body?.resolution || '').trim().toLowerCase(); // '' | 'keep_web' | 'keep_sheet'
  if (resolution && resolution !== 'keep_web' && resolution !== 'keep_sheet') {
    return jsonResponse({ ok: false, error: 'INVALID_CONFLICT_RESOLUTION', message: 'resolution chi nhan keep_web hoac keep_sheet.' }, 400, corsHeaders);
  }

  const txSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, fetcher);
  if (!txSnap?.data) {
    return jsonResponse({ ok: false, error: 'BANK_TX_NOT_FOUND', message: `Khong tim thay giao dich ${txId}.` }, 404, corsHeaders);
  }
  const bankTx = { ...txSnap.data, txId: txSnap.data.txId || txId };
  const txEnv = bankTx.dataEnv === 'live' ? 'live' : 'pilot';
  if (txEnv !== targetEnv) {
    return jsonResponse({ ok: false, error: 'DATA_ENV_MISMATCH', message: 'Giao dich khong thuoc moi truong hien tai.' }, 409, corsHeaders);
  }

  const direction = normalizeDirection(bankTx.direction);
  const rawCategory = String(body?.category30 ?? body?.category ?? body?.categoryLabel ?? body?.categoryId ?? '').trim();
  const classifyNote = sanitizeOpsText(body?.note ?? body?.classifyNote ?? bankTx.classifyNote ?? '', 500);
  let normalizedCat = null;
  if (rawCategory && resolution !== 'keep_sheet') {
    const catCheck = validateReconcile2027CategoryDirection(rawCategory, direction);
    if (!catCheck.ok || !catCheck.category) {
      return jsonResponse({
        ok: false,
        error: catCheck.errorCode || 'UNKNOWN_RECONCILE_2027_CATEGORY',
        message: `Muc thu/chi khong hop le hoac sai chieu giao dich: ${rawCategory}`
      }, 400, corsHeaders);
    }
    normalizedCat = catCheck.category;
  }
  const desiredWebCategory = normalizedCat ? normalizedCat.label : '';
  const desiredWebCategoryId = normalizedCat ? normalizedCat.id : '';

  const tabSpec = resolveReconcile2027TabCols(
    body?.sourceTabGid || body?.sheetTab || bankTx.sourceTabGid || bankTx.sheetTab || bankTx.bankTabSourceGroup || bankTx.fundAccountGroup || bankTx.accountGroup || 'COMPANY_BANK'
  );
  if (!tabSpec) {
    return jsonResponse({ ok: false, error: 'INVALID_SHEET_TAB', message: 'Khong xac dinh duoc tab File Doi soat 2027.' }, 400, corsHeaders);
  }
  const categoryCol = tabSpec.categoryCol; // 'N' (3 tabs) or 'Y' (TK PL)
  const txFingerprint = String(
    bankTx.txFingerprint || bankTx.tier1RefKey || bankTx.tier2BatchKey || bankTx.bankTxRef || bankTx.txRef || txId
  ).trim();
  const expectedSheetCategory = body?.expectedSheetCategory !== undefined
    ? String(body.expectedSheetCategory ?? '').trim()
    : String(bankTx.lastSyncedSheetCategory ?? bankTx.category30Label ?? '').trim();

  // Step 1: Read live cell N (3 tabs) or Y (TK PL) via 1 values:batchGet to detect 2-way conflict BEFORE writing!
  const sheetId = resolveReconcile2027SheetId(env, config);
  const shouldUseSheets = Boolean(
    body?.syncToSheet !== false
    && sheetId
    && String(env?.FB_SA_CLIENT_EMAIL || '').trim()
    && String(env?.FB_SA_PRIVATE_KEY || '').trim()
  );

  let sheetsToken = '';
  let liveRowIndex = null;
  let liveSheetCategory = expectedSheetCategory;
  let sheetReadOk = false;
  let sheetReadError = '';
  let batchGetCalls = 0;
  let batchUpdateCalls = 0;

  if (shouldUseSheets) {
    try {
      sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
      const getUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchGet?ranges=${encodeURIComponent(`'${tabSpec.sheetTab}'!A2:AD5000`)}&valueRenderOption=FORMULA`;
      batchGetCalls += 1;
      const getRes = await fetcher(getUrl, {
        method: 'GET',
        headers: { Authorization: `Bearer ${sheetsToken}` }
      });
      if (!getRes || !getRes.ok) {
        sheetReadError = `SHEETS_BATCH_GET_HTTP_${getRes?.status || 0}`;
      } else {
        const getJson = await getRes.json().catch(() => ({}));
        const tabValues = Array.isArray(getJson?.valueRanges?.[0]?.values) ? getJson.valueRanges[0].values : [];
        const hit = findLiveReconcile2027RowInValues(tabValues, tabSpec, {
          txFingerprint,
          bankTxRef: bankTx.bankTxRef || bankTx.txRef || '',
          txDate: bankTx.statementDate || bankTx.txDate || '',
          direction,
          amount: bankTx.amount
        });
        if (hit) {
          liveRowIndex = hit.liveRow;
          liveSheetCategory = String(hit.rowValues[colLetterToIndex0(categoryCol)] ?? '').trim();
          sheetReadOk = true;
          if (liveSheetCategory.startsWith('=')) {
            return jsonResponse({
              ok: false,
              error: 'SHEET_FORMULA_CELL_PROTECTED',
              sheetTab: tabSpec.sheetTab,
              categoryCol,
              liveRowIndex,
              message: `O ${categoryCol}${liveRowIndex} tren tab ${tabSpec.sheetTab} dang chua cong thuc — cam ghi de.`
            }, 409, corsHeaders);
          }
        } else {
          sheetReadError = 'LIVE_SHEET_ROW_NOT_FOUND';
        }
      }
    } catch (err) {
      sheetReadError = err?.message || 'SHEETS_BATCH_GET_ERROR';
    }
  } else if (body?.liveSheetCategory !== undefined) {
    liveSheetCategory = String(body.liveSheetCategory ?? '').trim();
    sheetReadOk = true;
  }

  // 2-Way Conflict Detection: live Sheet cell N/Y changed vs expectedSheetCategory AND differs from desiredWebCategory!
  const hasConflict = Boolean(
    sheetReadOk
    && foldViLowerSimple(liveSheetCategory) !== foldViLowerSimple(expectedSheetCategory)
    && foldViLowerSimple(liveSheetCategory) !== foldViLowerSimple(desiredWebCategory)
  );
  if (hasConflict && !resolution) {
    return jsonResponse({
      ok: false,
      error: 'SHEET_CATEGORY_CONFLICT',
      code: 'SHEET_CATEGORY_CONFLICT',
      txId,
      sheetTab: tabSpec.sheetTab,
      sourceTabGid: tabSpec.gid,
      categoryCol,
      liveRowIndex,
      webCategory: desiredWebCategory,
      expectedSheetCategory,
      sheetCategory: liveSheetCategory,
      resolutionOptions: ['keep_web', 'keep_sheet'],
      message: `O phan loai ${categoryCol} tren tab "${tabSpec.sheetTab}" da thay doi thanh "${liveSheetCategory}" (khac ban dong bo truoc "${expectedSheetCategory}"). Vui long chon giu ban Web hoac giu ban Sheet.`
    }, 409, corsHeaders);
  }

  // Determine final winning category (keep_sheet adopts Sheet's category without overwriting Sheet!)
  let finalCatObj = normalizedCat;
  let finalCategoryLabel = desiredWebCategory;
  let finalCategoryId = desiredWebCategoryId;
  if (resolution === 'keep_sheet') {
    const normSheet = liveSheetCategory ? normalizeReconcile2027Category(liveSheetCategory) : null;
    finalCatObj = normSheet;
    finalCategoryLabel = normSheet ? normSheet.label : liveSheetCategory;
    finalCategoryId = normSheet ? normSheet.id : '';
  }
  const finalIsOfficeIncome = isOfficeIncomeCategory(finalCatObj);
  const finalIsSupplierTopup = isSupplierFundTopupCategory(finalCatObj)
    || finalCategoryId === 'NAP_QUY_NCC'
    || finalCategoryId === 'COC_TRA_TRUOC_NCC';
  const finalBusinessCategory = finalIsOfficeIncome
    ? BUSINESS_CATEGORIES.OFFICE_INCOME
    : (finalIsSupplierTopup
      ? BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE
      : (finalCatObj?.businessCategory || finalCatObj?.legacyBusinessCategory || ''));
  const finalOfficeBranchCode = finalIsOfficeIncome ? String(finalCatObj?.officeBranchCode || '') : '';
  const finalBranchCode = finalOfficeBranchCode || '';

  // Item #13: Auto-ledger TOPUP preparation for NAP_QUY_NCC outflows matching AG (AG29) or KK (KKday)
  let agkkClassifyCandidate = null;
  let agkkClassifyGate = null;
  if (direction === BANK_TX_DIRECTIONS.OUT && finalCategoryId === 'NAP_QUY_NCC') {
    const detectedTopup = detectSupplierTopupOutflow({ ...bankTx, direction });
    const resolvedAgKkCode = normalizeAgKkSupplierCode(
      body?.supplierCode || body?.agkkSupplierCode || detectedTopup?.supplierCode || ''
    );
    if (resolvedAgKkCode) {
      const bankProfile = body?.bankProfile || await loadAgKkBankProfile(env, saToken, txEnv, resolvedAgKkCode, fetcher).catch(() => null);
      agkkClassifyGate = evaluateAgKkBankVerificationGate({
        supplierCode: resolvedAgKkCode,
        dataEnv: txEnv,
        sheetA4Text: sanitizeOpsText(body?.sheetA4Text || '', 240),
        bankProfile,
        config
      });
      if (agkkClassifyGate.allowedWrite) {
        agkkClassifyCandidate = buildAutoAgKkTopupLedgerEntry({
          dataEnv: txEnv,
          supplierCode: resolvedAgKkCode,
          amountVnd: bankTx.amountVnd ?? bankTx.amount ?? 0,
          txDateIso: bankTx.statementDate || bankTx.txDate || nowIso.slice(0, 10),
          statementRowId: bankTx.txRef || bankTx.bankTxRef || txId,
          bankTxId: txId,
          voucherNo: cleanOpsDocId(String(bankTx.linkedVoucherNo || (Array.isArray(bankTx.linkedVoucherNos) ? bankTx.linkedVoucherNos[0] : '') || '').trim().toUpperCase(), 64),
          description: classifyNote || bankTx.description || `Nạp quỹ ${resolvedAgKkCode}`,
          actor,
          nowIso
        });
      }
    }
  }

  const willWriteSheet = Boolean(shouldUseSheets && sheetReadOk && liveRowIndex && resolution !== 'keep_sheet');
  const initialSyncStatus = resolution === 'keep_sheet'
    ? 'synced'
    : (shouldUseSheets ? 'pending_writeback' : 'synced');

  // Step 2 (Firestore-First): Update ONLY category metadata on bankTx (+ linked PC/PT if exists)
  // and atomically write idempotent AG/KK TOPUP ledger entry when NAP_QUY_NCC matches AG/KK & passes bank verification gate!
  // STRICT INVARIANT: NEVER change amount, NEVER change status/disbursementStatus ("Đã chi"), NEVER create a new voucher!
  const linkedVoucherNo = cleanOpsDocId(
    String(bankTx.linkedVoucherNo || (Array.isArray(bankTx.linkedVoucherNos) ? bankTx.linkedVoucherNos[0] : '') || '').trim().toUpperCase(),
    64
  );

  const fsResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const txDocName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, txId);
    const vDocName = linkedVoucherNo ? fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, linkedVoucherNo) : '';
    const agkkDocName = agkkClassifyCandidate?.docId
      ? fsDocName(env, OPS_COLLECTIONS.AGKK_LEDGER, agkkClassifyCandidate.docId)
      : '';
    const readList = [txDocName];
    if (vDocName) readList.push(vDocName);
    if (agkkDocName) readList.push(agkkDocName);
    const snapMap = await tx.batchGet(readList);
    const latestTx = snapMap.get(txDocName)?.data;
    if (!latestTx) throw Object.assign(new Error('BANK_TX_NOT_FOUND'), { status: 404, code: 'BANK_TX_NOT_FOUND' });

    let agkkAutoTopup = null;
    if (agkkClassifyGate && !agkkClassifyGate.allowedWrite) {
      agkkAutoTopup = {
        supplierCode: agkkClassifyGate.supplierCode,
        created: false,
        idempotent: false,
        held: true,
        code: agkkClassifyGate.code,
        message: agkkClassifyGate.message
      };
    } else if (agkkClassifyCandidate && agkkDocName) {
      const existingAgkk = snapMap.get(agkkDocName);
      const alreadyExists = Boolean(existingAgkk?.exists && existingAgkk.data);
      if (!alreadyExists) {
        tx.set(OPS_COLLECTIONS.AGKK_LEDGER, agkkClassifyCandidate.docId, agkkClassifyCandidate.doc);
        appendOpsAuditInTx(tx, {
          actor,
          action: 'auto_agkk_topup_from_classify',
          entityType: 'agkk_fund_ledger',
          entityId: agkkClassifyCandidate.docId,
          dataEnv: txEnv,
          detail: {
            supplierCode: agkkClassifyCandidate.doc.supplierCode,
            amountVnd: agkkClassifyCandidate.doc.amountVnd,
            txDate: agkkClassifyCandidate.doc.txDate,
            bankTxId: txId,
            idemKey: agkkClassifyCandidate.idemKey
          }
        });
      }
      agkkAutoTopup = {
        supplierCode: agkkClassifyCandidate.doc.supplierCode,
        created: !alreadyExists,
        idempotent: alreadyExists,
        held: false,
        docId: agkkClassifyCandidate.docId,
        idemKey: agkkClassifyCandidate.idemKey,
        amountVnd: agkkClassifyCandidate.doc.amountVnd
      };
    }

    const nextTx = {
      ...latestTx,
      category30Id: finalCategoryId,
      category30Label: finalCategoryLabel,
      ...(finalBusinessCategory ? { businessCategory: finalBusinessCategory } : {}),
      isOfficeIncome: finalIsOfficeIncome,
      ...(finalIsSupplierTopup ? { isSupplierFundTopup: true } : {}),
      ...(agkkAutoTopup ? { agkkAutoTopup } : {}),
      ...(finalOfficeBranchCode ? { officeBranchCode: finalOfficeBranchCode, branchCode: finalBranchCode, branch: finalBranchCode } : {}),
      classifyNote,
      categoryCol,
      sourceTabGid: tabSpec.gid,
      sheetTab: tabSpec.sheetTab,
      categorySyncStatus: initialSyncStatus,
      ...(resolution === 'keep_sheet' ? { lastSyncedSheetCategory: finalCategoryLabel, categorySyncedAt: nowIso } : {}),
      categoryUpdatedBy: actor.email,
      categoryUpdatedAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, nextTx);

    let updatedVoucher = null;
    const vSnap = vDocName ? snapMap.get(vDocName) : null;
    if (vSnap?.exists && vSnap.data) {
      // Strictly preserve amount, status, disbursementStatus ("Đã chi"), voucherNo — update ONLY category fields!
      updatedVoucher = {
        ...vSnap.data,
        category30Id: finalCategoryId,
        category30Label: finalCategoryLabel,
        classifyNote,
        ...(finalBusinessCategory ? { businessCategory: finalBusinessCategory } : {}),
        ...(finalIsSupplierTopup ? {
          voucherScope: VOUCHER_SCOPES.SUPPLIER_FUND_TOPUP,
          opexGroup: '',
          isSupplierFundTopup: true
        } : {}),
        ...(agkkAutoTopup ? { agkkAutoTopup } : {}),
        ...(finalIsOfficeIncome ? {
          isOfficeIncome: true,
          officeBranchCode: finalOfficeBranchCode,
          branchCode: finalBranchCode,
          branch: finalBranchCode,
          branchOffice: finalBranchCode
        } : {}),
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, linkedVoucherNo, updatedVoucher);
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_cashflow_classify',
      entityType: 'bank_tx',
      entityId: txId,
      dataEnv: txEnv,
      detail: {
        sheetTab: tabSpec.sheetTab,
        sourceTabGid: tabSpec.gid,
        categoryCol,
        previousCategory: bankTx.category30Label || '',
        nextCategory: finalCategoryLabel,
        resolution: resolution || 'direct',
        linkedVoucherNo,
        ...(agkkAutoTopup ? { agkkAutoTopup } : {})
      }
    });

    return { transaction: nextTx, voucher: updatedVoucher, agkkAutoTopup };
  }, { fetcher });

  // Step 3 (Idempotent Sheet-Second): Write ONLY `{sheetTab}!{N|Y}{liveRow}` via 1 values:batchUpdate (Zero-Wipe on error!)
  let sheetSyncStatus = initialSyncStatus;
  let sheetWriteWarning = sheetReadError || '';
  let batchUpdatePayload = null;

  if (willWriteSheet) {
    batchUpdatePayload = {
      valueInputOption: 'RAW',
      data: [{
        range: `'${tabSpec.sheetTab}'!${categoryCol}${liveRowIndex}`,
        majorDimension: 'ROWS',
        values: [[finalCategoryLabel]]
      }]
    };
    const postUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`;
    batchUpdateCalls += 1;
    try {
      const putRes = await fetcher(postUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sheetsToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(batchUpdatePayload)
      });
      if (putRes && putRes.ok) {
        sheetSyncStatus = 'synced';
        sheetWriteWarning = '';
        await fsPatchDoc(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, {
          categorySyncStatus: 'synced',
          lastSyncedSheetCategory: finalCategoryLabel,
          categorySyncedAt: nowIso
        }, ['categorySyncStatus', 'lastSyncedSheetCategory', 'categorySyncedAt'], fetcher).catch(() => {});
        fsResult.transaction.categorySyncStatus = 'synced';
        fsResult.transaction.lastSyncedSheetCategory = finalCategoryLabel;
      } else {
        sheetSyncStatus = 'pending_writeback';
        sheetWriteWarning = `SHEETS_BATCH_UPDATE_HTTP_${putRes?.status || 0}`;
      }
    } catch (err) {
      sheetSyncStatus = 'pending_writeback';
      sheetWriteWarning = err?.message || 'SHEETS_BATCH_UPDATE_ERROR';
    }
  }

  return jsonResponse({
    ok: true,
    dataEnv: txEnv,
    txId,
    sheetTab: tabSpec.sheetTab,
    sourceTabGid: tabSpec.gid,
    categoryCol,
    liveRowIndex,
    category30Id: finalCategoryId,
    category30Label: finalCategoryLabel,
    businessCategory: finalBusinessCategory,
    isOfficeIncome: finalIsOfficeIncome,
    officeBranchCode: finalOfficeBranchCode,
    branchCode: finalBranchCode,
    note: classifyNote,
    classifyNote,
    resolution: resolution || 'direct',
    categorySyncStatus: sheetSyncStatus,
    sheetWriteWarning,
    batchGetCalls,
    batchUpdateCalls,
    batchUpdatePayload,
    agkkAutoTopup: fsResult.agkkAutoTopup || null,
    transaction: fsResult.transaction,
    voucher: fsResult.voucher
  }, 200, corsHeaders);
}

function canTagCommitPoolBankTx(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  if (isCheckboxRbacSource(actor.rbacSource)) {
    return Boolean(
      actor.isSuperAdmin === true
      || actor.canCollectReconcile === true
      || actor.canManageSupplierFundDeposit === true
    );
  }
  return Boolean(actor.isAccountant === true || actor.isSuperAdmin === true || actor.isManager === true);
}

async function handleTagCommitPoolBankTx(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  if (isPilotPersonaReadOnly(actor)) {
    return assertNotReadOnlyPersona(actor, corsHeaders, {
      errorCode: 'RECONCILE_FORBIDDEN',
      message: 'Chế độ xem thử vai trò (Persona) không được gắn thẻ giao dịch Cọc chung Commit.'
    });
  }
  if (!canTagCommitPoolBankTx(actor)) {
    return jsonResponse(
      { ok: false, error: 'RECONCILE_FORBIDDEN', message: 'Chỉ Kế toán / Quản lý / SuperAdmin mới được gắn thẻ giao dịch Commit PA-B.' },
      403,
      corsHeaders
    );
  }

  const txId = cleanOpsDocId(body?.txId || '', 96);
  if (!txId) {
    return jsonResponse({ ok: false, error: 'MISSING_TX_ID', message: 'Thiếu mã giao dịch sao kê (txId).' }, 400, corsHeaders);
  }

  const evalRes = evaluateCommitPoolBankTxPlanB(body);
  if (!evalRes.ok) {
    return jsonResponse(evalRes, evalRes.status || 400, corsHeaders);
  }

  const specialScenario = classifyBankTxSpecialScenario(body);
  const note = sanitizeOpsText(body?.note || '', 400);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const txDocName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, txId);
    const snapMap = await tx.batchGet([txDocName]);
    const txSnap = snapMap.get(txDocName);
    if (!txSnap?.exists || !txSnap.data) {
      throw Object.assign(new Error('BANK_TX_NOT_FOUND'), { status: 404, code: 'BANK_TX_NOT_FOUND' });
    }
    const bankTx = { ...txSnap.data, txId: txSnap.data.txId || txId };
    const dataEnv = bankTx.dataEnv === 'live' ? 'live' : (body?.dataEnv === 'live' ? 'live' : (config?.activeDataEnv === 'live' ? 'live' : 'pilot'));

    const effectivePlan = evaluateCommitPoolBankTxPlanB({
      ...body,
      direction: body?.direction || bankTx.direction,
      fundAccountGroup: body?.fundAccountGroup || body?.accountGroup || bankTx.fundAccountGroup || bankTx.accountGroup
    });
    if (!effectivePlan.ok) {
      throw Object.assign(new Error(effectivePlan.message || effectivePlan.error), {
        status: effectivePlan.status || 400,
        code: effectivePlan.error,
        payload: effectivePlan
      });
    }

    const updatedTx = {
      ...bankTx,
      txId,
      dataEnv,
      commitPoolTagged: true,
      commitSheetPlan: effectivePlan.mode,
      commitSheetColumn: effectivePlan.targetColumn,
      reserveFundColumnsPreserved: effectivePlan.reserveFundColumnsPreserved,
      columnsInserted: false,
      commitCategoryKey: effectivePlan.commitCategoryKey,
      commitCategoryLabel: effectivePlan.commitCategoryLabel,
      commitContractId: effectivePlan.commitContractId,
      partnerName: effectivePlan.partnerName,
      commitPartnerName: effectivePlan.partnerName,
      commitSyncStatus: effectivePlan.commitSyncStatus,
      ...(specialScenario ? {
        specialScenario,
        specialScenarioCode: specialScenario.code,
        accountingBucket: specialScenario.accountingBucket,
        accountingBucketLabel: specialScenario.accountingBucketLabel
      } : {}),
      commitTagNote: note,
      commitTaggedBy: actor.email,
      commitTaggedByName: actor.name,
      commitTaggedAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, updatedTx);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'tag_commit_pool_bank_tx',
      entityType: 'bank_tx',
      entityId: txId,
      dataEnv,
      detail: {
        txId,
        commitSheetPlan: effectivePlan.mode,
        targetColumn: effectivePlan.targetColumn,
        reserveFundColumnsPreserved: effectivePlan.reserveFundColumnsPreserved,
        commitCategoryKey: effectivePlan.commitCategoryKey,
        commitContractId: effectivePlan.commitContractId,
        partnerName: effectivePlan.partnerName,
        commitSyncStatus: effectivePlan.commitSyncStatus
      }
    });

    return { plan: effectivePlan, transaction: updatedTx };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    txId,
    commitSheetPlan: txResult.plan.mode,
    sheetPlanB: COMMIT_POOL_SHEET_PLAN_B,
    targetColumn: txResult.plan.targetColumn,
    allowedColumns: txResult.plan.allowedColumns,
    reserveFundColumnsPreserved: txResult.plan.reserveFundColumnsPreserved,
    columnsInserted: false,
    commitCategoryKey: txResult.plan.commitCategoryKey,
    commitCategoryLabel: txResult.plan.commitCategoryLabel,
    commitContractId: txResult.plan.commitContractId,
    partnerName: txResult.plan.partnerName,
    commitSyncStatus: txResult.plan.commitSyncStatus,
    specialScenario: txResult.transaction.specialScenario || null,
    transaction: txResult.transaction
  }, 200, corsHeaders);
}

const OPENING_BALANCES_2027_DOC_ID = 'opening_balances_2027';

async function listCollectionBoundedReconcile(env, saToken, collection, fetcher, maxPages = 3, pageSize = 300) {
  const out = [];
  let pageToken = '';
  for (let p = 0; p < maxPages; p++) {
    const res = await fsListCollection(env, saToken, collection, { pageSize, pageToken }, fetcher).catch(() => null);
    const docs = Array.isArray(res?.docs) ? res.docs : [];
    out.push(...docs);
    pageToken = String(res?.nextPageToken || '').trim();
    if (!pageToken) break;
  }
  return out;
}

function normalizeChecklistYm(raw, nowMs) {
  const s = String(raw || '').trim();
  const m = /^(\d{4})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}`;
  const vn = getVnDateParts(nowMs);
  return `${vn.yyyy}-${vn.mm}`;
}

function recordMatchesPeriodYm(dateRaw, ym) {
  if (!ym) return true;
  const s = String(dateRaw || '').trim();
  if (!s) return true;
  const m = /^(\d{4}-\d{2})/.exec(s);
  if (!m) return true;
  return m[1] === ym;
}

async function handleGetPeriodPreCloseChecklist(env, saToken, actor, config, body, nowMs, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const ym = normalizeChecklistYm(body?.ym || body?.periodKey || body?.month, nowMs);
  const vnToday = getVnDateParts(nowMs).isoDate;
  const closureDocId = cleanOpsDocId(`${targetEnv}_period_${ym}`, 64);

  const [
    bankTxRows,
    voucherRows,
    fundLedgerRows,
    invoiceRows,
    orderRows,
    openingSnap,
    closureSnap
  ] = await Promise.all([
    listCollectionBoundedReconcile(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, fetcher, 4, 300),
    listCollectionBoundedReconcile(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 4, 300),
    listCollectionBoundedReconcile(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, fetcher, 3, 300),
    listCollectionBoundedReconcile(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher, 3, 300),
    listCollectionBoundedReconcile(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher, 4, 300),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, OPENING_BALANCES_2027_DOC_ID, fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.OPERATING_CLOSURES, closureDocId, fetcher).catch(() => null)
  ]);

  const approvedExceptionSet = new Set();
  const collectApproved = (list) => {
    for (const ex of (Array.isArray(list) ? list : [])) {
      if (typeof ex === 'string' && ex.trim()) {
        approvedExceptionSet.add(ex.trim().toUpperCase());
      } else if (ex && typeof ex === 'object' && ex.id && ex.approved !== false) {
        approvedExceptionSet.add(String(ex.id).trim().toUpperCase());
      }
    }
  };
  collectApproved(closureSnap?.data?.approvedExceptions);
  collectApproved(body?.approvedExceptions);

  const buckets = {};
  for (const spec of ACCOUNTING_PERIOD_CHECKLIST_ITEMS) {
    buckets[spec.id] = [];
  }

  // 1. UNMATCHED_BANK_TX (ops_bank_transactions)
  for (const row of bankTxRows) {
    const d = row?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (d.isDeleted === true || String(d.status || '').toLowerCase() === 'voided') continue;
    if (!recordMatchesPeriodYm(d.txDate || d.txDateIso || d.createdAt || '', ym)) continue;
    const status = String(d.status || '').trim().toLowerCase();
    const amount = Math.max(0, Math.round(Number(d.amount) || 0));
    const allocated = Math.max(0, Math.round(Number(d.allocatedAmount) || 0));
    const b26 = deriveBooking2026TxFields({ ...d, amount });
    if (b26.isPureBooking2026 || status === 'classified_booking_2026') {
      continue;
    }
    const remaining = b26.isMixedBooking2026
      ? computeMixedBooking2026Remaining({
          txAmountVnd: amount,
          allocated2027Vnd: allocated,
          booking2026AmountVnd: b26.booking2026AmountVnd
        }).remainingAmount
      : (d.remainingAmount !== undefined
        ? Math.max(0, Math.round(Number(d.remainingAmount) || 0))
        : Math.max(0, amount - allocated));
    const isUnmatched = Boolean(
      remaining > 0
      || status === 'unallocated'
      || status === 'pending'
      || status === 'error'
      || d.hasValidationError === true
    );
    if (isUnmatched) {
      buckets.UNMATCHED_BANK_TX.push({
        id: String(d.txId || row.id || ''),
        txDate: String(d.txDate || d.txDateIso || ''),
        amount,
        remainingAmount: remaining,
        status: status || 'unallocated',
        bankAccountKey: String(d.bankAccountKey || d.accountGroup || '')
      });
    }
  }

  // 2. PENDING_TRANSFERRED_NO_STMT & 3. UNSETTLED_ADVANCES (ops_vouchers_cash)
  for (const row of voucherRows) {
    const d = row?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (d.isDeleted === true) continue;
    const status = String(d.status || '').trim().toLowerCase();
    if (status === 'voided' || status === 'cancelled' || status === 'rejected') continue;

    const recordType = String(d.recordType || d.kind || '').trim().toLowerCase();
    const vType = String(d.voucherType || '').trim().toUpperCase();
    const cat = String(d.category30 || d.businessCategory || '').trim().toUpperCase();

    const isAdvance = recordType === 'advance_request'
      || recordType === 'advance'
      || vType === 'ADVANCE'
      || cat === 'TAM_UNG'
      || cat === 'ADVANCE';

    if (isAdvance) {
      const isSettled = status === 'settled' || status === 'closed' || d.settled === true || Boolean(d.settledAt);
      const dueDate = String(d.dueDate || d.settlementDueDate || '').trim().slice(0, 10);
      const periodEnd = `${ym}-31`;
      const isOverdueOrInPeriod = dueDate
        ? (dueDate <= vnToday || dueDate <= periodEnd)
        : recordMatchesPeriodYm(d.voucherDate || d.createdAt || '', ym);
      if (!isSettled && isOverdueOrInPeriod) {
        buckets.UNSETTLED_ADVANCES.push({
          id: String(d.advanceId || d.voucherNo || row.id || ''),
          orderCode: String(d.orderCode || ''),
          amount: Math.max(0, Math.round(Number(d.amount ?? d.amountVnd) || 0)),
          dueDate,
          status: status || 'approved'
        });
      }
      continue;
    }

    const payStatus = String(d.paymentStatus || d.transferStatus || status).trim().toLowerCase();
    const isTransferred = payStatus === 'transferred' || (recordType === 'payment_request' && Boolean(d.transferredAt));
    const isStatementMatched = d.reconciled === true || d.statementMatched === true || Boolean(d.reconciledTxId || d.bankTxId || d.reconciledAt);
    if (
      isTransferred
      && !isStatementMatched
      && recordMatchesPeriodYm(d.transferredAt || d.voucherDate || d.createdAt || '', ym)
    ) {
      buckets.PENDING_TRANSFERRED_NO_STMT.push({
        id: String(d.voucherNo || d.requestId || row.id || ''),
        orderCode: String(d.orderCode || ''),
        amount: Math.max(0, Math.round(Number(d.amount ?? d.amountVnd) || 0)),
        transferredAt: String(d.transferredAt || d.voucherDate || '')
      });
    }
  }

  // 4. PENDING_CREDIT_OFFSETS (ops_fund_ledgers)
  for (const row of fundLedgerRows) {
    const d = row?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (d.isDeleted === true) continue;
    const status = String(d.status || d.offsetStatus || '').trim().toLowerCase();
    const kind = String(d.recordType || d.ledgerType || d.kind || '').trim().toLowerCase();
    const isCreditOffset = kind.includes('credit_offset')
      || kind === 'supplier_credit_offset'
      || d.isCreditOffsetProposal === true;
    const isPending = status === 'pending' || status === 'pending_approval' || status === 'proposed' || status === 'waiting_approval';
    if (isCreditOffset && isPending && recordMatchesPeriodYm(d.createdAt || d.offsetDate || '', ym)) {
      buckets.PENDING_CREDIT_OFFSETS.push({
        id: String(d.offsetId || d.ledgerEntryId || row.id || ''),
        creditCode: String(d.creditCode || ''),
        orderCode: String(d.orderCode || ''),
        amount: Math.max(0, Math.round(Number(d.amount ?? d.offsetAmountVnd) || 0)),
        status
      });
    }
  }

  // 5. UNISSUED_VAT_DUE & 6. MISSING_NET_ORDERS (ops_invoice_requests & ops_orders)
  const issuedOrderSet = new Set();
  const pendingVatOrderMap = new Map();
  for (const row of invoiceRows) {
    const d = row?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (d.isDeleted === true) continue;
    const oc = String(d.orderCode || '').trim().toUpperCase();
    const st = String(d.status || '').trim().toLowerCase();
    if (st === 'issued' && oc) {
      issuedOrderSet.add(oc);
    } else if (st !== 'rejected' && st !== 'cancelled' && st !== 'voided') {
      if (recordMatchesPeriodYm(d.requestedAt || d.createdAt || '', ym)) {
        const key = oc || String(row.id || '');
        pendingVatOrderMap.set(key, {
          id: String(d.requestId || row.id || ''),
          orderCode: oc,
          status: st || 'pending',
          totalAmount: Math.max(0, Math.round(Number(d.totalAmount ?? d.amount) || 0))
        });
      }
    }
  }

  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (isOrderExcludedFromReporting(d)) continue;
    if (!recordMatchesPeriodYm(d.bookedDate || d.checkIn || d.createdAt || '', ym)) continue;

    const missingNet = Number(d.netMissingCount || 0) > 0
      || d.orderProfit === null
      || String(d.netStatus || '').trim().toLowerCase() === 'missing';
    if (missingNet) {
      buckets.MISSING_NET_ORDERS.push({
        id: orderCode,
        orderCode,
        guestRepName: sanitizeOpsText(d.guestRepName || '', 80),
        netMissingCount: Number(d.netMissingCount || 0)
      });
    }

    const paidCompanyBank = Number(d.actualReceived || 0) > 0
      && (d.hasCompanyBankReceipt === true || resolveCanonicalFundAccountGroup(d.primaryFundAccountGroup || d.accountGroup || '') === 'COMPANY_BANK');
    if (!issuedOrderSet.has(orderCode) && (d.vatRequired === true || d.needsVat === true || paidCompanyBank)) {
      if (!pendingVatOrderMap.has(orderCode)) {
        pendingVatOrderMap.set(orderCode, {
          id: orderCode,
          orderCode,
          status: 'unissued_vat_due',
          totalAmount: Math.max(0, Math.round(Number(d.totalReceivable) || 0))
        });
      }
    }
  }
  buckets.UNISSUED_VAT_DUE.push(...pendingVatOrderMap.values());

  const counts = {};
  const items = ACCOUNTING_PERIOD_CHECKLIST_ITEMS.map((spec) => {
    const list = buckets[spec.id] || [];
    const count = list.length;
    counts[spec.id] = count;
    const hasApprovedException = approvedExceptionSet.has(spec.id);
    const isBlocker = Boolean(spec.material === true && count > 0 && !hasApprovedException);
    return {
      id: spec.id,
      label: spec.label,
      material: spec.material === true,
      count,
      hasApprovedException,
      isBlocker,
      sampleItems: list.slice(0, 20)
    };
  });

  const materialBlockers = items.filter((it) => it.isBlocker);
  const canClosePeriod = materialBlockers.length === 0;

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    ym,
    canClosePeriod,
    materialBlockers,
    counts,
    items,
    openingBalances2027: openingSnap?.exists ? openingSnap.data : null,
    checkedBy: actor.email,
    checkedAt: new Date(nowMs).toISOString()
  }, 200, corsHeaders);
}

function normalizeOpeningBalanceEntries(raw, kind) {
  if (Array.isArray(raw)) {
    return raw
      .filter((x) => x && typeof x === 'object')
      .map((x) => {
        const amt = Math.round(Number(x.balanceVnd ?? x.amountVnd ?? x.amount ?? 0) || 0);
        if (kind === 'bank') {
          return {
            accountGroup: resolveCanonicalFundAccountGroup(x.accountGroup || x.fundAccountGroup || 'COMPANY_BANK'),
            accountName: sanitizeOpsText(x.accountName || x.label || '', 120),
            bankName: sanitizeOpsText(x.bankName || '', 80),
            accountNumber: sanitizeOpsText(x.accountNumber || '', 48),
            balanceVnd: amt
          };
        }
        if (kind === 'customer') {
          return {
            orderCode: cleanOpsDocId(x.orderCode || '', 40).toUpperCase(),
            customerName: sanitizeOpsText(x.customerName || x.guestRepName || '', 120),
            amountVnd: Math.max(0, amt),
            note: sanitizeOpsText(x.note || '', 240)
          };
        }
        if (kind === 'supplier') {
          return {
            supplierCode: sanitizeOpsText(x.supplierCode || '', 32).toUpperCase(),
            supplierName: sanitizeOpsText(x.supplierName || '', 120),
            orderCode: cleanOpsDocId(x.orderCode || '', 40).toUpperCase(),
            amountVnd: Math.max(0, amt),
            note: sanitizeOpsText(x.note || '', 240)
          };
        }
        return {
          creditCode: sanitizeOpsText(x.creditCode || '', 32).toUpperCase(),
          supplierCode: sanitizeOpsText(x.supplierCode || '', 32).toUpperCase(),
          supplierName: sanitizeOpsText(x.supplierName || '', 120),
          amountVnd: Math.max(0, amt),
          note: sanitizeOpsText(x.note || '', 240)
        };
      });
  }
  if (raw && typeof raw === 'object' && kind === 'bank') {
    return Object.entries(raw).map(([k, v]) => ({
      accountGroup: resolveCanonicalFundAccountGroup(k),
      accountName: sanitizeOpsText(k, 80),
      bankName: '',
      accountNumber: '',
      balanceVnd: Math.round(Number(v) || 0)
    }));
  }
  return [];
}

async function handleSaveOpeningBalances2027(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  if (isPilotPersonaReadOnly(actor)) {
    return assertNotReadOnlyPersona(actor, corsHeaders, {
      errorCode: 'ACCOUNTANT_ONLY_MUTATION',
      message: 'Chế độ xem thử vai trò (Persona) không được lưu Số dư đầu kỳ 2027.'
    });
  }
  if (!canActorMutateVouchers(actor) && actor?.isSuperAdmin !== true) {
    return jsonResponse(
      {
        ok: false,
        error: 'ACCOUNTANT_ONLY_MUTATION',
        message: 'Chỉ Kế toán Tổng hợp (NV005) hoặc SuperAdmin mới được lưu Số dư đầu kỳ 2027.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const asOfDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.asOfDate || '').trim())
    ? String(body.asOfDate).trim()
    : '2027-01-01';

  const bankAccounts = normalizeOpeningBalanceEntries(body?.bankAccounts, 'bank');
  const customerReceivables = normalizeOpeningBalanceEntries(body?.customerReceivables, 'customer');
  const supplierPayables = normalizeOpeningBalanceEntries(body?.supplierPayables, 'supplier');
  const supplierCredits = normalizeOpeningBalanceEntries(body?.supplierCredits, 'credit');

  const sumBy = (arr, field) => arr.reduce((s, x) => s + (Number(x?.[field]) || 0), 0);
  const totals = {
    bankAccountsVnd: bankAccounts.length
      ? sumBy(bankAccounts, 'balanceVnd')
      : Math.round(Number(body?.bankAccountsTotalVnd) || 0),
    customerReceivablesVnd: customerReceivables.length
      ? sumBy(customerReceivables, 'amountVnd')
      : Math.max(0, Math.round(Number(body?.customerReceivablesTotalVnd) || 0)),
    supplierPayablesVnd: supplierPayables.length
      ? sumBy(supplierPayables, 'amountVnd')
      : Math.max(0, Math.round(Number(body?.supplierPayablesTotalVnd) || 0)),
    supplierCreditsVnd: supplierCredits.length
      ? sumBy(supplierCredits, 'amountVnd')
      : Math.max(0, Math.round(Number(body?.supplierCreditsTotalVnd) || 0))
  };

  const savedDoc = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, OPENING_BALANCES_2027_DOC_ID);
    const snapMap = await tx.batchGet([docName]);
    const prev = snapMap.get(docName)?.data || null;

    const nextDoc = {
      docId: OPENING_BALANCES_2027_DOC_ID,
      dataEnv: targetEnv,
      asOfDate,
      verified: body?.verified !== false,
      note: sanitizeOpsText(body?.note || '', 500),
      bankAccounts,
      customerReceivables,
      supplierPayables,
      supplierCredits,
      totals,
      isOpeningBalance: true,
      affects2027Revenue: false,
      affects2027Cashflow: false,
      createdBy: prev?.createdBy || actor.email,
      createdAt: prev?.createdAt || nowIso,
      updatedBy: actor.email,
      updatedByName: actor.name || actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, OPENING_BALANCES_2027_DOC_ID, nextDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_opening_balances_2027',
      entityType: 'system_config',
      entityId: OPENING_BALANCES_2027_DOC_ID,
      dataEnv: targetEnv,
      detail: {
        asOfDate,
        totals,
        affects2027Revenue: false,
        affects2027Cashflow: false
      }
    });

    return nextDoc;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    docId: OPENING_BALANCES_2027_DOC_ID,
    collection: OPS_COLLECTIONS.SYSTEM_CONFIG,
    affects2027Revenue: false,
    affects2027Cashflow: false,
    openingBalances: savedDoc
  }, 200, corsHeaders);
}

/* ============================================================================
 * v6.11.12 (Thẻ 29 Đợt 2 — #5 [T29-M05]): Quỹ & Đối soát NCC AG / KK
 * 4 Actions:
 *   - get_agkk_fund_ledger
 *   - submit_agkk_transaction
 *   - import_agkk_supplier_report
 *   - reconcile_agkk_sheet
 * ============================================================================ */

const AGKK_ALL_ACTIONS = new Set([
  'get_agkk_fund_ledger',
  'submit_agkk_transaction',
  'import_agkk_supplier_report',
  'reconcile_agkk_sheet'
]);

const AGKK_WRITE_ACTIONS = new Set([
  'submit_agkk_transaction',
  'import_agkk_supplier_report',
  'reconcile_agkk_sheet'
]);

function canActorReadAgKkFund(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isCtv === true) return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'sales' || persona === 'ctv' || persona === 'accountant_tax' || persona === 'accountant_payment') {
    return false;
  }
  const role = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv') return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.PAYMENT) return false;
  return Boolean(
    canReconcile(actor)
    || canActorActAsFounder(actor)
    || actor.isFounderViewer === true
    || actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isSuperAdmin === true
  );
}

function canActorWriteAgKkFund(actor) {
  if (!canActorReadAgKkFund(actor)) return false;
  if (isPilotPersonaReadOnly(actor) || actor.isPersonaReadOnly === true) return false;
  if (actor.readOnly === true || actor.isReadOnly === true || actor.isReadOnlyViewer === true) return false;
  if (actor.permissions?.agkk_read_only === true || actor.permissions?.readOnly === true) return false;
  if (actor.isCeo === true) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'viewer' || role === 'read_only' || role === 'founder_viewer') return false;
  return Boolean(canActorMutateVouchers(actor) || canActorActAsFounder(actor));
}

function resolveAgKkSheetId(env = {}, config = {}, requestedSheetId = '') {
  const explicit = sanitizeOpsText(requestedSheetId || '', 128);
  const envConfigured = resolveReconcile2027SheetId(env, config);
  const chosen = explicit || envConfigured || AGKK_DEFAULT_SHEET_ID;
  return assertNotForbiddenTemplateSheet(chosen, env);
}

async function loadAgKkLedgerDocs(env, saToken, targetEnv, supplierCode, fetcher) {
  const listRes = await fsListCollection(env, saToken, OPS_COLLECTIONS.AGKK_LEDGER, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] }));
  const allDocs = Array.isArray(listRes?.docs) ? listRes.docs : (Array.isArray(listRes) ? listRes : []);
  const transactions = [];
  const reportsByPeriod = new Map();
  for (const doc of (Array.isArray(allDocs) ? allDocs : [])) {
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : null;
    if (!d) continue;
    const docEnv = String(d.dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
    if (docEnv !== targetEnv) continue;
    if (normalizeAgKkSupplierCode(d.supplierCode) !== supplierCode) continue;
    if (d.recordType === 'supplier_report') {
      const per = normalizeAgKkPeriod(d.period || '');
      reportsByPeriod.set(per, { ...d, id: doc.id });
    } else if (d.recordType === 'tx' || d.txType) {
      transactions.push({ ...d, id: doc.id });
    }
  }
  return { transactions, reportsByPeriod };
}

async function loadAgKkBankProfile(env, saToken, targetEnv, supplierCode, fetcher) {
  const candidates = [
    `SUPFUND_${targetEnv}_${supplierCode}`,
    `SUPFUND__${targetEnv}__${supplierCode}`,
    `AGKK_BANK__${targetEnv}__${supplierCode}`
  ];
  for (const docId of candidates) {
    const doc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, docId, fetcher).catch(() => null);
    if (doc?.data && typeof doc.data === 'object') return doc.data;
  }
  return null;
}

async function fetchAgKkSheetRows(env, sheetId, tabName, fetcher) {
  if (!String(env?.FB_SA_CLIENT_EMAIL || '').trim() || !String(env?.FB_SA_PRIVATE_KEY || '').trim()) {
    return {
      ok: false,
      status: 503,
      error: 'MISSING_SA_CREDENTIALS',
      message: 'Chua cau hinh FB_SA_CLIENT_EMAIL / FB_SA_PRIVATE_KEY cho Google Sheets API.'
    };
  }
  const sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
  const range = encodeURIComponent(`'${tabName}'!A1:M250`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${range}`;
  const res = await fetcher(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${sheetsToken}` }
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    return {
      ok: false,
      status: res.status >= 400 && res.status < 500 ? res.status : 502,
      error: 'SHEETS_API_READ_FAILED',
      message: `Khong the doc tab ${tabName} tu Google Sheet.`,
      detail: detail.slice(0, 300)
    };
  }
  const data = await res.json().catch(() => ({}));
  return {
    ok: true,
    rows: Array.isArray(data?.values) ? data.values : []
  };
}

async function handleGetAgKkFundLedger(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const supplierCode = normalizeAgKkSupplierCode(body?.supplierCode || body?.supplier || 'AG');
  if (!supplierCode) {
    return jsonResponse({ ok: false, error: 'INVALID_AGKK_SUPPLIER', message: 'Mã NCC quỹ tiền chỉ hỗ trợ AG hoặc KK.' }, 400, corsHeaders);
  }
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const period = normalizeAgKkPeriod(body?.period || body?.month || '');
  const sheetId = resolveAgKkSheetId(env, config, body?.sheetId || '');
  const supplierMeta = getAgKkSupplierMeta(supplierCode, sheetId);

  const [{ transactions, reportsByPeriod }, bankProfile] = await Promise.all([
    loadAgKkLedgerDocs(env, saToken, targetEnv, supplierCode, fetcher),
    loadAgKkBankProfile(env, saToken, targetEnv, supplierCode, fetcher)
  ]);

  let sheetA4Text = sanitizeOpsText(body?.sheetA4Text || '', 240);
  let sheetSnapshot = null;
  if (Array.isArray(body?.sheetRows) || Array.isArray(body?.sheetSnapshotRows)) {
    sheetSnapshot = parseAgKkSheetSnapshot(body.sheetRows || body.sheetSnapshotRows, { supplierCode });
    if (!sheetA4Text) sheetA4Text = sheetSnapshot.a4Text;
  } else if (body?.readSheet === true) {
    const fetched = await fetchAgKkSheetRows(env, sheetId, supplierMeta.tabName, fetcher);
    if (fetched.ok) {
      sheetSnapshot = parseAgKkSheetSnapshot(fetched.rows, { supplierCode });
      if (!sheetA4Text) sheetA4Text = sheetSnapshot.a4Text;
    }
  }

  if (sheetSnapshot?.duplicateOpeningBalance) {
    return jsonResponse({
      ok: false,
      error: 'DUPLICATE_OPENING_BALANCE_ROW',
      code: 'DUPLICATE_OPENING_BALANCE_ROW',
      supplierCode,
      openingBalanceRowCount: sheetSnapshot.openingBalanceCount,
      message: `Tab ${supplierMeta.tabName} có ${sheetSnapshot.openingBalanceCount} dòng "Số dư đầu kỳ". Vui lòng giữ duy nhất 1 dòng nghiệp vụ "Số dư đầu kỳ" (không ghi đè ô A3).`
    }, 409, corsHeaders);
  }

  const supplierReport = reportsByPeriod.get(period) || null;
  const ledgerSummary = computeAgKkLedgerSummary({
    supplierCode,
    period,
    transactions,
    supplierReport
  });
  if (!ledgerSummary.ok) {
    return jsonResponse({
      ok: false,
      error: ledgerSummary.code,
      code: ledgerSummary.code,
      message: ledgerSummary.message
    }, ledgerSummary.status || 409, corsHeaders);
  }

  const reconcileResult = reconcileAgKkOrdersWithReport({
    supplierCode,
    period,
    transactions,
    reportRows: Array.isArray(supplierReport?.rows) ? supplierReport.rows : []
  });

  const bankGate = evaluateAgKkBankVerificationGate({
    supplierCode,
    dataEnv: targetEnv,
    sheetA4Text,
    bankProfile: body?.bankProfile || bankProfile,
    config
  });

  const canMutateRole = canActorWriteAgKkFund(actor);
  const canMutateNow = canMutateRole && bankGate.allowedWrite;

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    supplier: supplierMeta,
    period,
    hasData: ledgerSummary.hasData,
    emptyStateLabel: ledgerSummary.emptyStateLabel,
    summary: {
      ...ledgerSummary.summary,
      pendingReconcileCount: reconcileResult.pendingCount,
      matchedReconcileCount: reconcileResult.matchedCount
    },
    bankVerification: {
      isBankUnverified: bankGate.isBankUnverified,
      liveWriteLocked: bankGate.liveWriteLocked,
      pilotBypass: bankGate.pilotBypass,
      verificationStatus: bankGate.verificationStatus,
      sheetA4Text: bankGate.sheetA4Text,
      warningMessage: bankGate.warningMessage
    },
    canMutate: canMutateNow,
    canMutateRole,
    transactions: ledgerSummary.periodTransactions,
    reconcileItems: reconcileResult.items,
    reconcileCounts: {
      total: reconcileResult.totalCount,
      matched: reconcileResult.matchedCount,
      pending: reconcileResult.pendingCount
    },
    supplierReport: supplierReport
      ? {
          period,
          reportedBalanceVnd: supplierReport.reportedBalanceVnd ?? null,
          importedAt: supplierReport.updatedAt || supplierReport.createdAt || '',
          importedBy: supplierReport.updatedBy || supplierReport.createdBy || '',
          rowCount: Array.isArray(supplierReport.rows) ? supplierReport.rows.length : 0
        }
      : null
  }, 200, corsHeaders);
}

async function handleSubmitAgKkTransaction(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  const supplierCode = normalizeAgKkSupplierCode(body?.supplierCode || body?.supplier || '');
  if (!supplierCode) {
    return jsonResponse({ ok: false, error: 'INVALID_AGKK_SUPPLIER', message: 'Mã NCC quỹ tiền chỉ hỗ trợ AG hoặc KK.' }, 400, corsHeaders);
  }
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const sheetId = resolveAgKkSheetId(env, config, body?.sheetId || '');
  const supplierMeta = getAgKkSupplierMeta(supplierCode, sheetId);

  const [{ transactions, reportsByPeriod }, bankProfile] = await Promise.all([
    loadAgKkLedgerDocs(env, saToken, targetEnv, supplierCode, fetcher),
    loadAgKkBankProfile(env, saToken, targetEnv, supplierCode, fetcher)
  ]);

  let sheetA4Text = sanitizeOpsText(body?.sheetA4Text || '', 240);
  if (!sheetA4Text && Array.isArray(body?.sheetSnapshotRows)) {
    const snap = parseAgKkSheetSnapshot(body.sheetSnapshotRows, { supplierCode });
    sheetA4Text = snap.a4Text;
  }

  // Fail-Closed Gate: Live write blocked 423 when STK unverified (A4 = "CHƯA XÁC MINH" or unverified profile)
  const bankGate = evaluateAgKkBankVerificationGate({
    supplierCode,
    dataEnv: targetEnv,
    sheetA4Text,
    bankProfile: body?.bankProfile || bankProfile,
    config
  });
  if (!bankGate.allowedWrite) {
    return jsonResponse({
      ok: false,
      error: bankGate.code,
      code: bankGate.code,
      supplierCode,
      dataEnv: targetEnv,
      liveWriteLocked: true,
      message: bankGate.message
    }, bankGate.status || 423, corsHeaders);
  }

  const validation = validateAgKkTransactionInput(
    { ...body, supplierCode },
    { existingTransactions: transactions, dataEnv: targetEnv }
  );
  if (!validation.ok) {
    return jsonResponse({
      ok: false,
      error: validation.code,
      code: validation.code,
      message: validation.message
    }, validation.status || 400, corsHeaders);
  }

  const docId = cleanOpsDocId(`AGKK_TX__${validation.idemKey}`, 128);
  const existingDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.AGKK_LEDGER, docId, fetcher).catch(() => null);
  if (existingDoc?.data) {
    const per = validation.normalized.period;
    const summaryRes = computeAgKkLedgerSummary({
      supplierCode,
      period: per,
      transactions,
      supplierReport: reportsByPeriod.get(per) || null
    });
    return jsonResponse({
      ok: true,
      idempotent: true,
      docId,
      dataEnv: targetEnv,
      supplier: supplierMeta,
      transaction: { ...existingDoc.data, id: docId },
      summary: summaryRes.ok ? summaryRes.summary : null
    }, 200, corsHeaders);
  }

  const txDoc = {
    ...validation.normalized,
    id: docId,
    docId,
    createdAt: nowIso,
    createdBy: actor.email,
    createdByName: actor.name || actor.email,
    createdByStaffId: actor.staffId || '',
    updatedAt: nowIso
  };

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.AGKK_LEDGER, docId);
    const snapMap = await tx.batchGet([docName]);
    const prev = snapMap.get(docName)?.data || null;
    if (prev) return { idempotent: true, doc: prev };

    tx.set(OPS_COLLECTIONS.AGKK_LEDGER, docId, txDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'submit_agkk_transaction',
      entityType: 'agkk_fund_ledger',
      entityId: docId,
      dataEnv: targetEnv,
      detail: {
        supplierCode,
        txType: txDoc.txType,
        period: txDoc.period,
        amountVnd: txDoc.amountVnd,
        signedAmountVnd: txDoc.signedAmountVnd,
        orderCode: txDoc.orderCode,
        createsBankDebit: txDoc.createsBankDebit,
        createsBankCredit: txDoc.createsBankCredit,
        linksPcOnce: txDoc.linksPcOnce
      }
    });
    return { idempotent: false, doc: txDoc };
  }, { fetcher });

  const updatedTransactions = saved.idempotent ? transactions : [...transactions, saved.doc];
  const per = txDoc.period;
  const summaryRes = computeAgKkLedgerSummary({
    supplierCode,
    period: per,
    transactions: updatedTransactions,
    supplierReport: reportsByPeriod.get(per) || null
  });

  return jsonResponse({
    ok: true,
    idempotent: saved.idempotent,
    docId,
    dataEnv: targetEnv,
    supplier: supplierMeta,
    period: per,
    transaction: saved.doc,
    summary: summaryRes.ok ? summaryRes.summary : null
  }, 200, corsHeaders);
}

async function handleImportAgKkSupplierReport(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  const supplierCode = normalizeAgKkSupplierCode(body?.supplierCode || body?.supplier || '');
  if (!supplierCode) {
    return jsonResponse({ ok: false, error: 'INVALID_AGKK_SUPPLIER', message: 'Mã NCC quỹ tiền chỉ hỗ trợ AG hoặc KK.' }, 400, corsHeaders);
  }
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const period = normalizeAgKkPeriod(body?.period || body?.month || '');
  const sheetId = resolveAgKkSheetId(env, config, body?.sheetId || '');
  const supplierMeta = getAgKkSupplierMeta(supplierCode, sheetId);

  const [{ transactions, reportsByPeriod }, bankProfile] = await Promise.all([
    loadAgKkLedgerDocs(env, saToken, targetEnv, supplierCode, fetcher),
    loadAgKkBankProfile(env, saToken, targetEnv, supplierCode, fetcher)
  ]);

  let sheetA4Text = sanitizeOpsText(body?.sheetA4Text || '', 240);
  if (!sheetA4Text && Array.isArray(body?.sheetSnapshotRows)) {
    const snap = parseAgKkSheetSnapshot(body.sheetSnapshotRows, { supplierCode });
    sheetA4Text = snap.a4Text;
  }

  const bankGate = evaluateAgKkBankVerificationGate({
    supplierCode,
    dataEnv: targetEnv,
    sheetA4Text,
    bankProfile: body?.bankProfile || bankProfile,
    config
  });
  if (!bankGate.allowedWrite) {
    return jsonResponse({
      ok: false,
      error: bankGate.code,
      code: bankGate.code,
      supplierCode,
      dataEnv: targetEnv,
      liveWriteLocked: true,
      message: bankGate.message
    }, bankGate.status || 423, corsHeaders);
  }

  const reportDocId = cleanOpsDocId(`AGKK_RPT__${targetEnv}__${supplierCode}__${period}`, 128);
  const prevReport = reportsByPeriod.get(period) || null;
  const incomingRows = Array.isArray(body?.rows) ? body.rows : [];
  const dedup = deduplicateAgKkSupplierReportRows({
    supplierCode,
    period,
    existingRows: Array.isArray(prevReport?.rows) ? prevReport.rows : [],
    incomingRows
  });

  const hasReportedBalance = body?.reportedBalanceVnd !== undefined && body?.reportedBalanceVnd !== null && body?.reportedBalanceVnd !== '';
  const reportedBalanceVnd = hasReportedBalance
    ? Math.round(Number(body.reportedBalanceVnd))
    : (prevReport?.reportedBalanceVnd ?? null);

  if (hasReportedBalance && !Number.isFinite(reportedBalanceVnd)) {
    return jsonResponse({ ok: false, error: 'INVALID_REPORTED_BALANCE', message: 'Số dư NCC báo không hợp lệ.' }, 400, corsHeaders);
  }

  const reportDoc = {
    recordType: 'supplier_report',
    id: reportDocId,
    docId: reportDocId,
    dataEnv: targetEnv,
    supplierCode,
    period,
    reportedBalanceVnd,
    sourceFileName: sanitizeOpsText(body?.sourceFileName || prevReport?.sourceFileName || '', 160),
    rows: dedup.rows,
    createdAt: prevReport?.createdAt || nowIso,
    createdBy: prevReport?.createdBy || actor.email,
    updatedAt: nowIso,
    updatedBy: actor.email
  };

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.AGKK_LEDGER, reportDocId, reportDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'import_agkk_supplier_report',
      entityType: 'agkk_supplier_report',
      entityId: reportDocId,
      dataEnv: targetEnv,
      detail: {
        supplierCode,
        period,
        reportedBalanceVnd,
        importedCount: dedup.importedCount,
        skippedDuplicates: dedup.skippedDuplicates,
        totalRows: dedup.totalCount
      }
    });
  }, { fetcher });

  const summaryRes = computeAgKkLedgerSummary({
    supplierCode,
    period,
    transactions,
    supplierReport: reportDoc
  });
  const reconcileResult = reconcileAgKkOrdersWithReport({
    supplierCode,
    period,
    transactions,
    reportRows: dedup.rows
  });

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    supplier: supplierMeta,
    period,
    importedCount: dedup.importedCount,
    skippedDuplicates: dedup.skippedDuplicates,
    totalReportRows: dedup.totalCount,
    summary: summaryRes.ok
      ? {
          ...summaryRes.summary,
          pendingReconcileCount: reconcileResult.pendingCount,
          matchedReconcileCount: reconcileResult.matchedCount
        }
      : null,
    reconcileItems: reconcileResult.items,
    supplierReport: {
      period,
      reportedBalanceVnd,
      rowCount: dedup.totalCount,
      updatedAt: nowIso
    }
  }, 200, corsHeaders);
}

async function handleReconcileAgKkSheet(env, saToken, actor, config, body, nowIso, fetcher, corsHeaders) {
  const supplierCode = normalizeAgKkSupplierCode(body?.supplierCode || body?.supplier || '');
  if (!supplierCode) {
    return jsonResponse({ ok: false, error: 'INVALID_AGKK_SUPPLIER', message: 'Mã NCC quỹ tiền chỉ hỗ trợ AG hoặc KK.' }, 400, corsHeaders);
  }
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const dryRun = body?.dryRun === true;
  const sheetId = resolveAgKkSheetId(env, config, body?.sheetId || '');
  const supplierMeta = getAgKkSupplierMeta(supplierCode, sheetId);

  const bankProfile = await loadAgKkBankProfile(env, saToken, targetEnv, supplierCode, fetcher);

  // Read live Sheet (or supplied test snapshot) for A4 check, Opening Balance check, and Pre-write Anchor Check
  let rawSheetRows = Array.isArray(body?.sheetSnapshotRows) ? body.sheetSnapshotRows : null;
  if (!rawSheetRows) {
    const fetched = await fetchAgKkSheetRows(env, sheetId, supplierMeta.tabName, fetcher);
    if (!fetched.ok) {
      return jsonResponse({
        ok: false,
        error: fetched.error,
        message: fetched.message,
        detail: fetched.detail || ''
      }, fetched.status || 502, corsHeaders);
    }
    rawSheetRows = fetched.rows;
  }

  const snapshot = parseAgKkSheetSnapshot(rawSheetRows, { supplierCode });
  const effectiveA4 = sanitizeOpsText(body?.sheetA4Text || snapshot.a4Text || '', 240);

  // Fail-Closed Gate 1: Live write blocked 423 when A4 = "CHƯA XÁC MINH" or bank unverified
  const bankGate = evaluateAgKkBankVerificationGate({
    supplierCode,
    dataEnv: targetEnv,
    sheetA4Text: effectiveA4,
    bankProfile: body?.bankProfile || bankProfile,
    config
  });
  if (!bankGate.allowedWrite) {
    return jsonResponse({
      ok: false,
      error: bankGate.code,
      code: bankGate.code,
      supplierCode,
      dataEnv: targetEnv,
      liveWriteLocked: true,
      message: bankGate.message
    }, bankGate.status || 423, corsHeaders);
  }

  // Fail-Closed Gate 2: Duplicate "Số dư đầu kỳ" row on Sheet -> 409 DUPLICATE_OPENING_BALANCE_ROW
  if (snapshot.duplicateOpeningBalance) {
    return jsonResponse({
      ok: false,
      error: 'DUPLICATE_OPENING_BALANCE_ROW',
      code: 'DUPLICATE_OPENING_BALANCE_ROW',
      supplierCode,
      openingBalanceRowCount: snapshot.openingBalanceCount,
      message: `Tab ${supplierMeta.tabName} có ${snapshot.openingBalanceCount} dòng "Số dư đầu kỳ". Dừng đồng bộ để bảo toàn công thức hàng 3.`
    }, 409, corsHeaders);
  }

  // Normalize rowWrites from body.rows or single row fields
  const rawWrites = Array.isArray(body?.rows) && body.rows.length > 0
    ? body.rows
    : (body?.rowIndex !== undefined ? [body] : []);

  if (rawWrites.length === 0) {
    return jsonResponse({ ok: false, error: 'NO_SHEET_ROWS_TO_WRITE', message: 'Không có hàng đối soát cần ghi trả.' }, 400, corsHeaders);
  }

  const rowMap = new Map(snapshot.dataRows.map((r) => [r.rowIndex, r]));
  const preparedWrites = [];

  for (const rw of rawWrites) {
    const rIdx = Math.floor(Number(rw?.rowIndex));
    const existingRow = rowMap.get(rIdx) || null;
    const rawRowArr = Array.isArray(rawSheetRows[rIdx - 1]) ? rawSheetRows[rIdx - 1] : [];
    const actualRowAG = existingRow ? existingRow.colsAG : rawRowArr.slice(0, 7);

    // Server-side duplicate sync key guard: NCC + Col L (allocationId) + Col M (statementRowId)
    const allocId = sanitizeOpsText(rw?.allocationId ?? rw?.valuesLM?.[0] ?? '', 120);
    const stmtId = sanitizeOpsText(rw?.statementRowId ?? rw?.valuesLM?.[1] ?? '', 120);
    if (allocId || stmtId) {
      const syncKey = `${supplierCode}__${allocId.toUpperCase()}__${stmtId.toUpperCase()}`;
      const existingOwnerRow = snapshot.existingSyncKeys.get(syncKey);
      if (existingOwnerRow && existingOwnerRow !== rIdx) {
        return jsonResponse({
          ok: false,
          error: 'DUPLICATE_AGKK_SYNC_KEY',
          code: 'DUPLICATE_AGKK_SYNC_KEY',
          rowIndex: rIdx,
          existingRowIndex: existingOwnerRow,
          message: `Khóa đối soát (${supplierCode} / ${allocId} / ${stmtId}) đã tồn tại ở hàng ${existingOwnerRow}.`
        }, 409, corsHeaders);
      }
    }

    preparedWrites.push({
      rowIndex: rIdx,
      actualRowAG,
      expectedAnchor: rw?.expectedAnchor || null,
      webStatus: rw?.webStatus ?? rw?.valuesHJ?.[0] ?? '',
      pcVoucherNo: rw?.pcVoucherNo ?? rw?.valuesHJ?.[1] ?? '',
      checkStatus: rw?.checkStatus ?? rw?.valuesHJ?.[2] ?? '',
      allocationId: allocId,
      statementRowId: stmtId
    });
  }

  const built = buildAgKkSheetBatchUpdate({
    supplierCode,
    sheetTab: supplierMeta.tabName,
    rowWrites: preparedWrites
  });
  if (!built.ok) {
    return jsonResponse({
      ok: false,
      error: built.code,
      code: built.code,
      rowIndex: built.rowIndex,
      diffs: built.diffs,
      message: built.message
    }, built.status || 400, corsHeaders);
  }

  assertAgKkBatchUpdateSafety(built.batchUpdatePayload);

  if (dryRun) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      pushed: false,
      dataEnv: targetEnv,
      supplier: supplierMeta,
      verifiedAnchors: built.verifiedAnchors,
      batchUpdatePayload: built.batchUpdatePayload
    }, 200, corsHeaders);
  }

  if (!String(env?.FB_SA_CLIENT_EMAIL || '').trim() || !String(env?.FB_SA_PRIVATE_KEY || '').trim()) {
    return jsonResponse({
      ok: false,
      error: 'MISSING_SA_CREDENTIALS',
      message: 'Chua cau hinh FB_SA_CLIENT_EMAIL / FB_SA_PRIVATE_KEY cho Google Sheets API.',
      batchUpdatePayload: built.batchUpdatePayload
    }, 503, corsHeaders);
  }

  const sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
  const sheetsUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values:batchUpdate`;
  const sheetsRes = await fetcher(sheetsUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${sheetsToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(built.batchUpdatePayload)
  });

  if (!sheetsRes.ok) {
    const detail = await sheetsRes.text().catch(() => '');
    return jsonResponse({
      ok: false,
      error: 'SHEETS_API_WRITE_FAILED',
      upstreamStatus: sheetsRes.status,
      detail: detail.slice(0, 300),
      sheetId,
      tabName: supplierMeta.tabName,
      batchUpdatePayload: built.batchUpdatePayload
    }, sheetsRes.status >= 400 && sheetsRes.status < 500 ? sheetsRes.status : 502, corsHeaders);
  }

  const sheetsResponse = await sheetsRes.json().catch(() => ({}));

  await runFirestoreTransaction(env, saToken, async (tx) => {
    appendOpsAuditInTx(tx, {
      actor,
      action: 'reconcile_agkk_sheet',
      entityType: 'agkk_sheet_sync',
      entityId: cleanOpsDocId(`${supplierCode}_${nowIso.slice(0, 10)}_${preparedWrites.map((w) => w.rowIndex).join('_')}`, 64),
      dataEnv: targetEnv,
      detail: {
        supplierCode,
        sheetId,
        tabName: supplierMeta.tabName,
        gid: supplierMeta.gid,
        rows: preparedWrites.map((w) => w.rowIndex),
        ranges: built.batchUpdatePayload.data.map((d) => d.range),
        syncedAt: nowIso
      }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dryRun: false,
    pushed: true,
    dataEnv: targetEnv,
    supplier: supplierMeta,
    verifiedAnchors: built.verifiedAnchors,
    batchUpdatePayload: built.batchUpdatePayload,
    sheetsResponse
  }, 200, corsHeaders);
}

// ============================================================================
// KT37.05 (Batch 4/4): Dedicated Booking 2026 Endpoints (list & classify)
// ============================================================================

async function handleListBooking2026(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filterMonth = String(body?.month || '').trim().slice(0, 7);
  const filterSourceRaw = String(body?.sourceGroup || body?.accountGroup || body?.fundAccountGroup || '').trim().toUpperCase();
  const filterDirRaw = String(body?.direction || '').trim().toUpperCase();
  const filterDir = filterDirRaw === 'IN' || filterDirRaw === 'THU' || filterDirRaw === 'CREDIT'
    ? BANK_TX_DIRECTIONS.IN
    : (filterDirRaw === 'OUT' || filterDirRaw === 'CHI' || filterDirRaw === 'DEBIT' ? BANK_TX_DIRECTIONS.OUT : '');
  const filterModeRaw = String(body?.mode || 'ALL').trim().toUpperCase();
  const filterMode = filterModeRaw === BOOKING_2026_CLASSIFICATIONS.PURE_2026 || filterModeRaw === BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027
    ? filterModeRaw
    : 'ALL';
  const search = sanitizeOpsText(body?.search || body?.q || '', 160).toLowerCase();

  const allDocs = await fsDrainCollection(
    env,
    saToken,
    OPS_COLLECTIONS.BANK_TRANSACTIONS,
    { pageSize: 500, maxDocs: RECONCILE_2027_V23_1_SPEC.summaryMaxRows, maxPages: 25 },
    fetcher
  ).catch(() => []);

  let bankPreservedTotalInVnd = 0;
  let bankPreservedTotalOutVnd = 0;
  let totalCount = 0;
  let pureCount = 0;
  let mixedCount = 0;
  let totalInVnd = 0;
  let totalOutVnd = 0;
  const items = [];

  for (const row of (Array.isArray(allDocs) ? allDocs : [])) {
    const raw = row?.data && typeof row.data === 'object' ? row.data : {};
    const tEnv = raw.dataEnv === 'live' ? 'live' : 'pilot';
    if (tEnv !== targetEnv) continue;
    if (raw.isDeleted === true || String(raw.status || '').toLowerCase() === 'voided') continue;

    const amount = Math.max(0, Math.round(Number(raw.amount) || 0));
    const allocatedAmount = Math.max(0, Math.round(Number(raw.allocatedAmount) || 0));
    const txDir = normalizeDirection(raw.direction);
    const txDateStr = String(raw.txDate || raw.createdAt || '').slice(0, 10);
    const effGroup = resolveCanonicalFundAccountGroup(raw.fundAccountGroup || raw.accountGroup || '');
    const b26 = deriveBooking2026TxFields({ ...raw, amount });
    const txEnriched = {
      ...raw,
      txId: String(raw.txId || row.id || ''),
      amount,
      allocatedAmount,
      remainingAmount: b26.isPureBooking2026 ? 0 : Math.max(0, b26.allocatable2027Vnd - allocatedAmount),
      direction: txDir,
      fundAccountGroup: effGroup,
      effectiveSourceGroup: effGroup,
      ...b26
    };

    if (filterMonth && !txDateStr.startsWith(filterMonth)) continue;
    if (filterSourceRaw && !matchesTxAccountGroupFilter(txEnriched, filterSourceRaw)) continue;

    // 100% bank continuity totals (includes 2026 + 2027 + other real bank movements)
    if (txDir === BANK_TX_DIRECTIONS.IN) bankPreservedTotalInVnd += amount;
    else bankPreservedTotalOutVnd += amount;

    if (!b26.isBooking2026) continue;
    if (filterDir && txDir !== filterDir) continue;
    if (filterMode !== 'ALL' && b26.booking2026Classification !== filterMode) continue;
    if (search) {
      const hay = [
        txEnriched.txId,
        txEnriched.canonicalTxCode,
        txEnriched.txRef,
        txEnriched.bankTxRef,
        txEnriched.bankAccount,
        txEnriched.bankPayerName,
        txEnriched.description,
        txEnriched.booking2026OrderRef,
        txEnriched.booking2026Note,
        txEnriched.booking2026Reason,
        txEnriched.note
      ].join(' ').toLowerCase();
      if (!hay.includes(search)) continue;
    }

    totalCount += 1;
    if (b26.isPureBooking2026) pureCount += 1;
    else if (b26.isMixedBooking2026) mixedCount += 1;
    if (txDir === BANK_TX_DIRECTIONS.IN) totalInVnd += b26.booking2026AmountVnd;
    else totalOutVnd += b26.booking2026AmountVnd;
    items.push(txEnriched);
  }

  items.sort((a, b) => String(b.txDate || b.createdAt || '').localeCompare(String(a.txDate || a.createdAt || '')));
  const rawCfgDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const rawCfg = rawCfgDoc?.data && typeof rawCfgDoc.data === 'object' ? rawCfgDoc.data : {};
  const safetyGates = resolveLiveSafetyGates({ ...(config?.financeLiveConfig || {}), ...rawCfg }, targetEnv);

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    items,
    summary: {
      totalCount,
      pureCount,
      mixedCount,
      totalInVnd,
      totalOutVnd,
      netVnd: totalInVnd - totalOutVnd,
      bankPreservedTotalInVnd,
      bankPreservedTotalOutVnd
    },
    canEdit: canWriteBooking2026(actor, targetEnv),
    sheetWritebackGateOpen: safetyGates.booking2026SheetWritebackLive === true,
    safetyGates
  }, 200, corsHeaders);
}

async function handleClassifyBooking2026(env, saToken, actor, config, rawCfg, body, nowIso, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const txId = cleanOpsDocId(body?.txId || '', 96);
  if (!txId) {
    return jsonResponse({ ok: false, error: 'MISSING_TX_ID', message: 'Thiếu mã giao dịch sao kê (txId).' }, 400, corsHeaders);
  }
  const modeRaw = String(body?.mode || body?.classification || '').trim().toUpperCase();
  const validModes = [
    BOOKING_2026_CLASSIFICATIONS.PURE_2026,
    BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027,
    BOOKING_2026_CLASSIFICATIONS.NONE_2027
  ];
  if (!validModes.includes(modeRaw)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_BOOKING_2026_MODE',
        message: 'Chế độ phân loại Booking 2026 phải là PURE_2026, MIXED_2026_2027 hoặc NONE_2027.'
      },
      400,
      corsHeaders
    );
  }
  const orderRef = sanitizeOpsText(body?.orderRef ?? body?.booking2026OrderRef ?? '', 120);
  const note = sanitizeOpsText(body?.note ?? body?.booking2026Note ?? '', 500);
  const reason = sanitizeOpsText(body?.reason ?? body?.booking2026Reason ?? '', 300);
  const resolution = sanitizeOpsText(body?.resolution || '', 64);
  const dryRun = body?.dryRun === true;
  const syncToSheet = body?.syncToSheet !== false;
  const hasExpectedVersion = body?.expectedVersion !== undefined && body?.expectedVersion !== null && body?.expectedVersion !== '';
  const expectedVersion = hasExpectedVersion ? Math.floor(Number(body.expectedVersion)) : null;
  const rawAoInput = body?.booking2026AmountVnd ?? body?.booking2026Amount ?? '';

  const explicitGateOff = rawCfg?.booking2026SheetWritebackLive === false
    || config?.booking2026SheetWritebackLive === false
    || config?.financeLiveConfig?.booking2026SheetWritebackLive === false;
  const sheetGateOpen = !explicitGateOff;
  const initialSyncState = sheetGateOpen
    ? BOOKING_2026_SYNC_STATES.PENDING_SHEET_WRITEBACK
    : BOOKING_2026_SYNC_STATES.SHEET_GATE_OFF;

  const allocListRes = await fsListCollection(env, saToken, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] }));
  const candidateAllocIds = (allocListRes?.docs || [])
    .filter((r) => r?.data && r.data.txId === txId && r.data.status !== ALLOCATION_STATUSES.REVERSED && r.data.isDeleted !== true)
    .map((r) => cleanOpsDocId(r.data.allocationId || r.id || '', 120))
    .filter(Boolean);

  if (dryRun) {
    const txSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, fetcher).catch(() => null);
    if (!txSnap?.exists || !txSnap.data) {
      return jsonResponse({ ok: false, error: 'BANK_TX_NOT_FOUND', message: 'Không tìm thấy giao dịch sao kê.' }, 404, corsHeaders);
    }
    const bankTx = { ...txSnap.data, txId: txSnap.data.txId || txId };
    if ((bankTx.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      return jsonResponse({ ok: false, error: 'DATA_ENV_MISMATCH' }, 409, corsHeaders);
    }
    const txAmount = Math.max(0, Math.round(Number(bankTx.amount) || 0));
    const prev = deriveBooking2026TxFields({ ...bankTx, amount: txAmount });
    if (hasExpectedVersion && expectedVersion !== prev.booking2026Version) {
      return jsonResponse({
        ok: false,
        error: 'BOOKING_2026_CONFLICT',
        currentVersion: prev.booking2026Version,
        currentClassification: prev.booking2026Classification,
        currentBooking2026AmountVnd: prev.booking2026AmountVnd,
        message: 'Giao dịch đã được thay đổi bởi thao tác khác. Vui lòng tải lại để xác minh.'
      }, 409, corsHeaders);
    }
    const existingAllocated2027Vnd = Math.max(0, Math.round(Number(bankTx.allocatedAmount) || 0));
    const nonPtcVouchers = [
      ...(Array.isArray(bankTx.linkedVoucherNos) ? bankTx.linkedVoucherNos : []),
      bankTx.linkedVoucherNo || ''
    ].map((v) => String(v || '').trim().toUpperCase()).filter((v) => v && !v.startsWith('PTC'));
    const existingVoucherCount = candidateAllocIds.length + new Set(nonPtcVouchers).size;
    const evalRes = evaluateBooking2026RowClassification({
      rawAo: rawAoInput,
      txAmountVnd: txAmount,
      existingAllocated2027Vnd,
      existingVoucherCount,
      reserveFundCode: bankTx.reserveFundCode || '',
      category30: bankTx.category30Label || bankTx.category30Id || bankTx.category30 || '',
      mode: modeRaw
    });
    if (!evalRes.ok) {
      return jsonResponse({ ok: false, error: evalRes.errorCode, message: evalRes.message }, evalRes.status || 400, corsHeaders);
    }
    const isDowngradeOrUnmark = (prev.booking2026Classification !== BOOKING_2026_CLASSIFICATIONS.NONE_2027 && modeRaw === BOOKING_2026_CLASSIFICATIONS.NONE_2027)
      || (prev.booking2026Classification === BOOKING_2026_CLASSIFICATIONS.PURE_2026 && modeRaw === BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027)
      || (prev.booking2026Classification === BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027 && modeRaw === BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027 && evalRes.booking2026AmountVnd < prev.booking2026AmountVnd);
    if (isDowngradeOrUnmark && !reason) {
      return jsonResponse({
        ok: false,
        error: 'BOOKING_2026_REASON_REQUIRED',
        message: 'Bắt buộc nhập lý do khi bỏ đánh dấu hoặc giảm số tiền Booking 2026.'
      }, 400, corsHeaders);
    }
    return jsonResponse({
      ok: true,
      dryRun: true,
      dataEnv: targetEnv,
      wouldWriteSheet: Boolean(sheetGateOpen && syncToSheet),
      booking2026SyncState: initialSyncState,
      classification: evalRes
    }, 200, corsHeaders);
  }

  const txResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
    const tx = createCoalescingTxProxy(rawTx, env);
    const txDocName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, txId);
    const allocDocNames = candidateAllocIds.map((id) => fsDocName(env, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, id));
    const snapMap = await tx.batchGet([txDocName, ...allocDocNames]);
    const txSnap = snapMap.get(txDocName);
    if (!txSnap?.exists || !txSnap.data) {
      throw Object.assign(new Error('Không tìm thấy giao dịch sao kê.'), { status: 404, code: 'BANK_TX_NOT_FOUND' });
    }
    const bankTx = { ...txSnap.data, txId: txSnap.data.txId || txId };
    const txEnv = bankTx.dataEnv === 'live' ? 'live' : 'pilot';
    if (txEnv !== targetEnv) {
      throw Object.assign(new Error('DATA_ENV_MISMATCH'), { status: 409, code: 'DATA_ENV_MISMATCH' });
    }
    const txAmount = Math.max(0, Math.round(Number(bankTx.amount) || 0));
    const prev = deriveBooking2026TxFields({ ...bankTx, amount: txAmount });

    if (hasExpectedVersion && expectedVersion !== prev.booking2026Version) {
      throw Object.assign(
        new Error('Giao dịch đã được cập nhật phiên bản mới hơn. Vui lòng tải lại để kiểm tra xung đột.'),
        {
          status: 409,
          code: 'BOOKING_2026_CONFLICT',
          payload: {
            currentVersion: prev.booking2026Version,
            currentClassification: prev.booking2026Classification,
            currentBooking2026AmountVnd: prev.booking2026AmountVnd
          }
        }
      );
    }

    let activeAllocSum = 0;
    let activeAllocCount = 0;
    for (const aId of candidateAllocIds) {
      const aSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, aId));
      if (aSnap?.exists && aSnap.data && aSnap.data.status !== ALLOCATION_STATUSES.REVERSED && aSnap.data.isDeleted !== true) {
        activeAllocCount += 1;
        activeAllocSum += Math.max(0, Math.round(Number(aSnap.data.amount) || 0));
      }
    }
    const existingAllocated2027Vnd = Math.max(
      Math.max(0, Math.round(Number(bankTx.allocatedAmount) || 0)),
      activeAllocSum
    );
    const nonPtcVouchers = new Set([
      ...(Array.isArray(bankTx.linkedVoucherNos) ? bankTx.linkedVoucherNos : []),
      bankTx.linkedVoucherNo || ''
    ].map((v) => String(v || '').trim().toUpperCase()).filter((v) => v && !v.startsWith('PTC')));
    const existingVoucherCount = activeAllocCount + nonPtcVouchers.size;

    const evalRes = evaluateBooking2026RowClassification({
      rawAo: rawAoInput,
      txAmountVnd: txAmount,
      existingAllocated2027Vnd,
      existingVoucherCount,
      reserveFundCode: bankTx.reserveFundCode || '',
      category30: bankTx.category30Label || bankTx.category30Id || bankTx.category30 || '',
      mode: modeRaw
    });
    if (!evalRes.ok) {
      throw Object.assign(new Error(evalRes.message), { status: evalRes.status || 400, code: evalRes.errorCode });
    }

    const isDowngradeOrUnmark = (prev.booking2026Classification !== BOOKING_2026_CLASSIFICATIONS.NONE_2027 && modeRaw === BOOKING_2026_CLASSIFICATIONS.NONE_2027)
      || (prev.booking2026Classification === BOOKING_2026_CLASSIFICATIONS.PURE_2026 && modeRaw === BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027)
      || (prev.booking2026Classification === BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027 && modeRaw === BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027 && evalRes.booking2026AmountVnd < prev.booking2026AmountVnd);
    if (isDowngradeOrUnmark && !reason) {
      throw Object.assign(
        new Error('Bắt buộc nhập lý do khi bỏ đánh dấu hoặc giảm số tiền Booking 2026.'),
        { status: 400, code: 'BOOKING_2026_REASON_REQUIRED' }
      );
    }

    // Load linked open PTC documents (never creates PT/PC/commission 2027!)
    const candidatePtcNos = Array.from(new Set([
      bankTx.linkedPtcVoucherNo || '',
      bankTx.surplusPendingVoucherNo || '',
      String(bankTx.linkedVoucherNo || '').toUpperCase().startsWith('PTC') ? bankTx.linkedVoucherNo : '',
      ...(Array.isArray(bankTx.linkedVoucherNos) ? bankTx.linkedVoucherNos.filter((v) => String(v || '').toUpperCase().startsWith('PTC')) : [])
    ].map((v) => cleanOpsDocId(String(v || '').toUpperCase(), 64)).filter(Boolean)));

    const updatedPtcNos = [];
    if (candidatePtcNos.length > 0) {
      const ptcNames = candidatePtcNos.map((p) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, p));
      const ptcSnaps = await tx.batchGet(ptcNames);
      for (const pNo of candidatePtcNos) {
        const pSnap = ptcSnaps.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, pNo));
        if (!pSnap?.exists || !pSnap.data) continue;
        const pDoc = pSnap.data;
        const pStatus = String(pDoc.status || '').toLowerCase();
        if (pStatus !== 'pending' && pStatus !== 'classified_booking_2026') continue;
        if (evalRes.isPureBooking2026) {
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, pNo, {
            ...pDoc,
            status: 'classified_booking_2026',
            booking2026Classification: BOOKING_2026_CLASSIFICATIONS.PURE_2026,
            isBooking2026: true,
            isPureBooking2026: true,
            isMixedBooking2026: false,
            booking2026AmountVnd: txAmount,
            allocatable2027Vnd: 0,
            bookingYear: 2026,
            remainingAmount: 0,
            booking2026OrderRef: orderRef || pDoc.booking2026OrderRef || '',
            booking2026Note: note || pDoc.booking2026Note || '',
            booking2026Reason: reason || pDoc.booking2026Reason || '',
            booking2026UpdatedBy: actor.email,
            booking2026UpdatedAt: nowIso,
            updatedAt: nowIso
          });
          updatedPtcNos.push(pNo);
        } else if (evalRes.isMixedBooking2026) {
          const nextPtcRem2027 = Math.max(0, evalRes.allocatable2027Vnd - existingAllocated2027Vnd);
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, pNo, {
            ...pDoc,
            status: 'pending',
            booking2026Classification: BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027,
            isBooking2026: true,
            isPureBooking2026: false,
            isMixedBooking2026: true,
            booking2026AmountVnd: evalRes.booking2026AmountVnd,
            allocatable2027Vnd: evalRes.allocatable2027Vnd,
            bookingYear: null,
            // KT37.05 P0-1 contract: store GROSS bank amount on mixed PTC so ops-vouchers subtracts booking2026AmountVnd ONCE
            amount: txAmount,
            remainingAmount: nextPtcRem2027,
            signedAmount: normalizeDirection(bankTx.direction) === BANK_TX_DIRECTIONS.OUT ? -nextPtcRem2027 : nextPtcRem2027,
            booking2026OrderRef: orderRef || pDoc.booking2026OrderRef || '',
            booking2026Note: note || pDoc.booking2026Note || '',
            booking2026Reason: reason || pDoc.booking2026Reason || '',
            booking2026UpdatedBy: actor.email,
            booking2026UpdatedAt: nowIso,
            updatedAt: nowIso
          });
          updatedPtcNos.push(pNo);
        } else {
          const restoredAmt = Math.max(0, txAmount - existingAllocated2027Vnd);
          tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, pNo, {
            ...pDoc,
            status: 'pending',
            booking2026Classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
            isBooking2026: false,
            isPureBooking2026: false,
            isMixedBooking2026: false,
            booking2026AmountVnd: 0,
            allocatable2027Vnd: txAmount,
            bookingYear: null,
            amount: txAmount,
            remainingAmount: restoredAmt,
            signedAmount: normalizeDirection(bankTx.direction) === BANK_TX_DIRECTIONS.OUT ? -restoredAmt : restoredAmt,
            booking2026OrderRef: '',
            booking2026Note: note || pDoc.booking2026Note || '',
            booking2026Reason: reason,
            booking2026UpdatedBy: actor.email,
            booking2026UpdatedAt: nowIso,
            updatedAt: nowIso
          });
          updatedPtcNos.push(pNo);
        }
      }
    }

    const nextVersion = prev.booking2026Version + 1;
    const nextRemaining = evalRes.isPureBooking2026
      ? 0
      : Math.max(0, evalRes.allocatable2027Vnd - existingAllocated2027Vnd);
    const nextStatus = evalRes.isPureBooking2026
      ? 'classified_booking_2026'
      : (existingAllocated2027Vnd > 0 && nextRemaining === 0
        ? 'allocated'
        : (existingAllocated2027Vnd > 0 ? 'partial' : (updatedPtcNos.length > 0 ? 'pending_ptc' : 'unallocated')));
    const nextRowColorState = evalRes.isPureBooking2026
      ? 'booking_2026'
      : deriveReconcileRowColorState({
          ...bankTx,
          status: nextStatus,
          allocatedAmount: existingAllocated2027Vnd,
          amount: txAmount,
          booking2026Classification: evalRes.booking2026Classification,
          isBooking2026: evalRes.isBooking2026,
          isPureBooking2026: evalRes.isPureBooking2026,
          isMixedBooking2026: evalRes.isMixedBooking2026,
          booking2026AmountVnd: evalRes.booking2026AmountVnd,
          allocatable2027Vnd: evalRes.allocatable2027Vnd
        });

    const historyEntry = {
      version: nextVersion,
      from: prev.booking2026Classification,
      to: evalRes.booking2026Classification,
      fromAmountVnd: prev.booking2026AmountVnd,
      toAmountVnd: evalRes.booking2026AmountVnd,
      orderRef: evalRes.isBooking2026 ? (orderRef || prev.booking2026OrderRef) : '',
      note,
      reason,
      resolution,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const nextHistory = [...prev.booking2026History, historyEntry];

    const updatedTx = {
      ...bankTx,
      booking2026Classification: evalRes.booking2026Classification,
      isBooking2026: evalRes.isBooking2026,
      isPureBooking2026: evalRes.isPureBooking2026,
      isMixedBooking2026: evalRes.isMixedBooking2026,
      booking2026AmountVnd: evalRes.booking2026AmountVnd,
      allocatable2027Vnd: evalRes.allocatable2027Vnd,
      bookingYear: evalRes.isPureBooking2026 ? 2026 : null,
      booking2026OrderRef: evalRes.isBooking2026 ? (orderRef || prev.booking2026OrderRef) : '',
      booking2026Note: note,
      booking2026Reason: reason,
      booking2026Version: nextVersion,
      booking2026UpdatedBy: actor.email,
      booking2026UpdatedAt: nowIso,
      booking2026History: nextHistory,
      booking2026SyncState: initialSyncState,
      remainingAmount: nextRemaining,
      unallocatedAmount: nextRemaining,
      status: nextStatus,
      rowColorState: nextRowColorState,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, updatedTx);

    // Sync canonical lock doc (same txId 2-way Web <-> Sheet) when canonicalTxLockId exists
    const lockId = cleanOpsDocId(bankTx.canonicalTxLockId || '', 120);
    if (lockId) {
      const lockSnapMap = await tx.batchGet([fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, lockId)]);
      const lockSnap = lockSnapMap.get(fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, lockId));
      const baseLock = (lockSnap?.exists && lockSnap.data) ? lockSnap.data : {};
      tx.set(RECONCILE_2027_LOCK_COLLECTION, lockId, {
        ...baseLock,
        lockId,
        canonicalTxLockId: lockId,
        dataEnv: txEnv,
        txId,
        voucherType: evalRes.isPureBooking2026
          ? 'BOOKING_2026'
          : (baseLock.voucherType === 'BOOKING_2026' ? (updatedPtcNos.length > 0 ? EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT : '') : (baseLock.voucherType || '')),
        booking2026Classification: evalRes.booking2026Classification,
        booking2026AmountVnd: evalRes.booking2026AmountVnd,
        updatedAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'classify_booking_2026',
      entityType: 'bank_tx',
      entityId: txId,
      dataEnv: txEnv,
      detail: {
        from: prev.booking2026Classification,
        to: evalRes.booking2026Classification,
        booking2026AmountVnd: evalRes.booking2026AmountVnd,
        allocatable2027Vnd: evalRes.allocatable2027Vnd,
        version: nextVersion,
        reason,
        resolution,
        updatedPtcNos,
        booking2026SyncState: initialSyncState
      }
    });
    tx.flush();
    return { updatedTx, evalRes, updatedPtcNos };
  }, { fetcher });

  let finalTx = txResult.updatedTx;
  let sheetWriteback = {
    attempted: false,
    pushed: false,
    gateOpen: sheetGateOpen,
    syncState: initialSyncState,
    reason: sheetGateOpen ? 'SKIPPED_BY_CALLER' : 'SHEET_GATE_OFF'
  };

  const hasSaCreds = Boolean(String(env?.FB_SA_CLIENT_EMAIL || '').trim() && String(env?.FB_SA_PRIVATE_KEY || '').trim());
  if (sheetGateOpen && syncToSheet) {
    if (!hasSaCreds) {
      sheetWriteback = { attempted: false, pushed: false, gateOpen: true, syncState: BOOKING_2026_SYNC_STATES.PENDING_SHEET_WRITEBACK, reason: 'MISSING_SA_CREDENTIALS' };
    } else {
      try {
        const writable = resolveReconcile2027WritableSheetId(env, config, body?.sheetId || '');
        const tabMeta = resolveReconcile2027TabMeta(finalTx.sheetTab || finalTx.bankTabSourceGroup || finalTx.fundAccountGroup || finalTx.accountGroup || '');
        const txRefNorm = normalizeReconcileTxRef(finalTx.txRef || finalTx.bankTxRef || '');
        if (!writable.ok || !tabMeta || !txRefNorm) {
          sheetWriteback = { attempted: false, pushed: false, gateOpen: true, syncState: BOOKING_2026_SYNC_STATES.PENDING_SHEET_WRITEBACK, reason: !writable.ok ? writable.errorCode : (!tabMeta ? 'UNKNOWN_SHEET_TAB' : 'MISSING_TX_REF') };
        } else {
          const schema = RECONCILE_2027_4TAB_SCHEMA.tabs[tabMeta.id];
          const sheetsToken = await getGoogleSheetsDriveSaToken(env, fetcher);
          const bgRes = await fetchReconcile2027TabsBatchGetWithFallback(env, writable.sheetId, [tabMeta], sheetsToken, fetcher, {
            rowRange: 'A2',
            endRow: 5000,
            valueRenderOption: 'FORMATTED_VALUE'
          });
          if (!bgRes.ok) {
            sheetWriteback = { attempted: true, pushed: false, gateOpen: true, syncState: BOOKING_2026_SYNC_STATES.PENDING_SHEET_WRITEBACK, reason: bgRes.error };
          } else {
            const rows = Array.isArray(bgRes.json?.valueRanges?.[0]?.values) ? bgRes.json.valueRanges[0].values : [];
            const refColIdx = colLetterToIndex0(schema.txRefCol);
            const matchedRowNums = [];
            for (let i = 0; i < rows.length; i += 1) {
              const r = Array.isArray(rows[i]) ? rows[i] : [];
              if (normalizeReconcileTxRef(r[refColIdx] || '') === txRefNorm) {
                matchedRowNums.push(i + 2);
              }
            }
            if (matchedRowNums.length !== 1) {
              sheetWriteback = {
                attempted: true,
                pushed: false,
                gateOpen: true,
                syncState: matchedRowNums.length > 1 ? BOOKING_2026_SYNC_STATES.CONFLICT_PENDING_VERIFY : BOOKING_2026_SYNC_STATES.PENDING_SHEET_WRITEBACK,
                reason: matchedRowNums.length > 1 ? 'DUPLICATE_LIVE_SHEET_ROW' : 'LIVE_SHEET_ROW_NOT_FOUND'
              };
            } else {
              const liveRow = matchedRowNums[0];
              const hdrCheck = await fetchReconcile2027SheetHeaderAndFormulaSamples(env, writable.sheetId, tabMeta.sheetTab, fetcher);
              if (!hdrCheck.ok || !Array.isArray(hdrCheck.formulaSampleRows)) {
                sheetWriteback = { attempted: true, pushed: false, gateOpen: true, syncState: BOOKING_2026_SYNC_STATES.PENDING_SHEET_WRITEBACK, reason: hdrCheck.error || 'SHEET_FORMULA_SAMPLE_UNAVAILABLE' };
              } else {
                const fGuard = guardReconcile2027FormulaCells(hdrCheck.formulaSampleRows, ['AN', 'AO'], { tabName: tabMeta.sheetTab });
                if (!fGuard.ok) {
                  sheetWriteback = { attempted: true, pushed: false, gateOpen: true, syncState: BOOKING_2026_SYNC_STATES.PENDING_SHEET_WRITEBACK, reason: fGuard.errorCode || 'SHEET_FORMULA_CELL_PROTECTED' };
                } else {
                  // STRICT INVARIANT: Writes ONLY AN (boolean) & AO (number/empty) — NEVER touches TK PL!U:W!
                  const anVal = txResult.evalRes.isPureBooking2026 === true;
                  const aoVal = txResult.evalRes.isMixedBooking2026 ? txResult.evalRes.booking2026AmountVnd : '';
                  const wPayload = {
                    valueInputOption: 'RAW',
                    data: [
                      { range: `'${tabMeta.sheetTab}'!AN${liveRow}`, majorDimension: 'ROWS', values: [[anVal]] },
                      { range: `'${tabMeta.sheetTab}'!AO${liveRow}`, majorDimension: 'ROWS', values: [[aoVal]] }
                    ]
                  };
                  const wRes = await fetcher(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(writable.sheetId)}/values:batchUpdate`, {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${sheetsToken}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify(wPayload)
                  }).catch(() => null);
                  if (wRes && wRes.ok) {
                    sheetWriteback = { attempted: true, pushed: true, gateOpen: true, syncState: BOOKING_2026_SYNC_STATES.SYNCED, tabName: tabMeta.sheetTab, rowIndex: liveRow, anVal, aoVal };
                  } else {
                    sheetWriteback = { attempted: true, pushed: false, gateOpen: true, syncState: BOOKING_2026_SYNC_STATES.PENDING_SHEET_WRITEBACK, reason: `SHEETS_WRITE_HTTP_${wRes?.status || 0}` };
                  }
                }
              }
            }
          }
        }
      } catch (wErr) {
        sheetWriteback = { attempted: true, pushed: false, gateOpen: true, syncState: BOOKING_2026_SYNC_STATES.PENDING_SHEET_WRITEBACK, reason: wErr?.code || wErr?.message || 'SHEET_WRITE_ERROR' };
      }

      finalTx = { ...finalTx, booking2026SyncState: sheetWriteback.syncState, updatedAt: nowIso };
      await fsPatchDoc(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, txId, {
        booking2026SyncState: sheetWriteback.syncState,
        updatedAt: nowIso
      }, ['booking2026SyncState', 'updatedAt'], fetcher).catch(() => {});
    }
  }

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    transaction: finalTx,
    updatedPtcNos: txResult.updatedPtcNos,
    sheetWriteback,
    booking2026SyncState: finalTx.booking2026SyncState
  }, 200, corsHeaders);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, corsHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();

  // KT37.05 (Batch 4/4): Dedicated Booking 2026 RBAC BEFORE assertAccountingSubroleAllowed & MUTATION_ACTIONS
  if (BOOKING_2026_VIEW_ACTIONS.has(action)) {
    const b26EnvHint = body?.dataEnv === 'live' ? 'live' : 'pilot';
    if (!canViewBooking2026(auth.actor, b26EnvHint)) {
      return jsonResponse(
        {
          ok: false,
          error: 'BOOKING_2026_FORBIDDEN',
          message: 'Chỉ Founder và Lan Anh (Kế toán tổng hợp - NV005) được xem tab Đối soát 2026.'
        },
        403,
        corsHeaders
      );
    }
    try {
      const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
      const effEnv = body?.dataEnv === 'live' ? 'live' : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
      if (!canViewBooking2026(auth.actor, effEnv)) {
        return jsonResponse(
          {
            ok: false,
            error: 'BOOKING_2026_FORBIDDEN',
            message: 'Chỉ Founder và Lan Anh (Kế toán tổng hợp - NV005) được xem tab Đối soát 2026.'
          },
          403,
          corsHeaders
        );
      }
      return await handleListBooking2026(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    } catch (err) {
      const status = Number(err?.status) || 500;
      const extra = (err?.payload && typeof err.payload === 'object') ? err.payload : {};
      return jsonResponse(
        { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR', ...extra },
        status >= 400 && status < 600 ? status : 500,
        corsHeaders
      );
    }
  }

  if (BOOKING_2026_WRITE_ACTIONS.has(action)) {
    const b26EnvHint = body?.dataEnv === 'live' ? 'live' : 'pilot';
    if (!canWriteBooking2026(auth.actor, b26EnvHint)) {
      return jsonResponse(
        {
          ok: false,
          error: 'BOOKING_2026_LAN_ANH_ONLY',
          message: 'Chỉ Lan Anh (Kế toán tổng hợp - NV005) mới được phân loại hoặc bỏ đánh dấu Booking 2026.'
        },
        403,
        corsHeaders
      );
    }
    const b26NowMs = Number(context.nowMs || Date.now());
    const b26NowIso = new Date(b26NowMs).toISOString();
    try {
      const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
      const effEnv = body?.dataEnv === 'live' ? 'live' : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
      if (!canWriteBooking2026(auth.actor, effEnv)) {
        return jsonResponse(
          {
            ok: false,
            error: 'BOOKING_2026_LAN_ANH_ONLY',
            message: 'Chỉ Lan Anh (Kế toán tổng hợp - NV005) mới được phân loại hoặc bỏ đánh dấu Booking 2026.'
          },
          403,
          corsHeaders
        );
      }
      const rawCfgDoc = await fsGetDoc(env, auth.saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
      const rawCfg = rawCfgDoc?.data && typeof rawCfgDoc.data === 'object' ? rawCfgDoc.data : {};
      if (body?.dryRun !== true) {
        const finCfg = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object' ? config.financeLiveConfig : {};
        const ksCheck = assertFinanceWriteAllowed({
          ...finCfg,
          ...rawCfg,
          killSwitchFinanceWrite: rawCfg.killSwitchFinanceWrite === true || finCfg.killSwitchFinanceWrite === true
        });
        if (!ksCheck.ok) {
          return jsonResponse(
            {
              ok: false,
              error: ksCheck.error,
              message: ksCheck.message,
              killSwitch: 'killSwitchFinanceWrite'
            },
            ksCheck.status || 423,
            corsHeaders
          );
        }
      }
      return await handleClassifyBooking2026(env, auth.saToken, auth.actor, config, rawCfg, body, b26NowIso, fetcher, corsHeaders);
    } catch (err) {
      const status = Number(err?.status) || 500;
      const extra = (err?.payload && typeof err.payload === 'object') ? err.payload : {};
      return jsonResponse(
        { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR', ...extra },
        status >= 400 && status < 600 ? status : 500,
        corsHeaders
      );
    }
  }

  // KT37.05: Early RBAC gate for sync_reconcile_2027_sheet_row writes targeting Booking 2026 cols AN/AO
  if (action === 'sync_reconcile_2027_sheet_row') {
    const writesB26Cols = Boolean(
      body?.booking2026Flag !== undefined
      || body?.booking2026AmountVnd !== undefined
      || (body?.cells && typeof body.cells === 'object' && !Array.isArray(body.cells) && Object.keys(body.cells).some((k) => {
        const up = String(k || '').trim().toUpperCase();
        return up === 'AN' || up === 'AO';
      }))
    );
    const b26EnvHint = body?.dataEnv === 'live' ? 'live' : 'pilot';
    if (writesB26Cols && !canWriteBooking2026(auth.actor, b26EnvHint)) {
      return jsonResponse(
        {
          ok: false,
          error: 'BOOKING_2026_LAN_ANH_ONLY',
          message: 'Chỉ Lan Anh (Kế toán tổng hợp - NV005) mới được ghi cột Booking 2026 (AN/AO).'
        },
        403,
        corsHeaders
      );
    }
  }

  // v6.10.7 (T25-M04): Read-only header probe allowed for Founder / NV005 / NV007 (blocks NV006, Sales, Manager, CTV, Pilot Persona)
  if (action === 'probe_reconcile_2027_headers') {
    try {
      const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
      return await handleProbeReconcile2027Headers(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    } catch (err) {
      const status = Number(err?.status) || 500;
      const extra = (err?.payload && typeof err.payload === 'object') ? err.payload : {};
      return jsonResponse(
        { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR', ...extra },
        status >= 400 && status < 600 ? status : 500,
        corsHeaders
      );
    }
  }

  // v6.11.51 (Thẻ 33 — 08.2): Explicit Founder/Admin action to normalize Reconcile 2027 U1 & AC1/AD1 headers
  if (action === 'normalize_reconcile_2027_headers') {
    const normNowMs = Number(context.nowMs || Date.now());
    const normNowIso = new Date(normNowMs).toISOString();
    try {
      const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
      return await handleNormalizeReconcile2027Headers(env, auth.saToken, auth.actor, config, body, normNowIso, fetcher, corsHeaders);
    } catch (err) {
      const status = Number(err?.status) || 500;
      const extra = (err?.payload && typeof err.payload === 'object') ? err.payload : {};
      return jsonResponse(
        { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR', ...extra },
        status >= 400 && status < 600 ? status : 500,
        corsHeaders
      );
    }
  }

  // v6.11.46 (Thẻ 32 M07): 2-Way Cashflow Classification strictly guarded by BZ (`assertCanClassifyCashflow`)
  if (CASHFLOW_CLASSIFY_ACTIONS.has(action)) {
    const classifyDeny = assertCanClassifyCashflow(auth.actor, corsHeaders);
    if (classifyDeny) return classifyDeny;
    const cfNowMs = Number(context.nowMs || Date.now());
    const cfNowIso = new Date(cfNowMs).toISOString();
    try {
      const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
      if (action === 'save_cashflow_classify') {
        const rawCfgDoc = await fsGetDoc(env, auth.saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
        const rawCfg = rawCfgDoc?.data && typeof rawCfgDoc.data === 'object' ? rawCfgDoc.data : {};
        const finCfg = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object' ? config.financeLiveConfig : {};
        const ksCheck = assertFinanceWriteAllowed({
          ...finCfg,
          ...rawCfg,
          killSwitchFinanceWrite: rawCfg.killSwitchFinanceWrite === true || finCfg.killSwitchFinanceWrite === true
        });
        if (!ksCheck.ok) {
          return jsonResponse(
            {
              ok: false,
              error: ksCheck.error,
              message: ksCheck.message,
              killSwitch: 'killSwitchFinanceWrite'
            },
            ksCheck.status || 423,
            corsHeaders
          );
        }
        return await handleSaveCashflowClassify(env, auth.saToken, auth.actor, config, body, cfNowIso, fetcher, corsHeaders);
      }
      return await handleListCashflowClassify(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    } catch (err) {
      const status = Number(err?.status) || 500;
      const extra = (err?.payload && typeof err.payload === 'object') ? err.payload : {};
      return jsonResponse(
        { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR', ...extra },
        status >= 400 && status < 600 ? status : 500,
        corsHeaders
      );
    }
  }

  // v6.8.43 (3-Role Accounting Isolation): NV006 (Tax) & NV007 (Payment) HARD-BLOCKED from general reconcile & period close
  const subroleDeny = assertAccountingSubroleAllowed(auth.actor, [ACCOUNTING_SUBROLES.GENERAL], corsHeaders);
  if (subroleDeny) return subroleDeny;

  // v6.11.12 (T29-M05): Dedicated RBAC & routing for AG / KK Supplier Fund & Reconciliation actions
  if (AGKK_ALL_ACTIONS.has(action)) {
    if (!canActorReadAgKkFund(auth.actor)) {
      return jsonResponse(
        {
          ok: false,
          error: 'AGKK_FUND_FORBIDDEN',
          message: 'Chỉ Kế toán tổng hợp (NV005) hoặc Founder mới được truy cập Quỹ & Đối soát AG / KK.'
        },
        403,
        corsHeaders
      );
    }
    if (AGKK_WRITE_ACTIONS.has(action) && !canActorWriteAgKkFund(auth.actor)) {
      if (isPilotPersonaReadOnly(auth.actor)) {
        return assertNotReadOnlyPersona(auth.actor, corsHeaders, {
          errorCode: 'AGKK_READONLY_FORBIDDEN',
          message: 'Vai trò chỉ xem không được ghi sổ hoặc đồng bộ Quỹ AG / KK.'
        });
      }
      return jsonResponse(
        {
          ok: false,
          error: 'AGKK_READONLY_FORBIDDEN',
          message: 'Chỉ Kế toán tổng hợp (NV005) hoặc Founder có quyền ghi mới được thao tác trên Quỹ AG / KK.'
        },
        403,
        corsHeaders
      );
    }
    const agkkNowMs = Number(context.nowMs || Date.now());
    const agkkNowIso = new Date(agkkNowMs).toISOString();
    try {
      const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
      if (AGKK_WRITE_ACTIONS.has(action) && body?.dryRun !== true) {
        const rawCfgDoc = await fsGetDoc(env, auth.saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
        const rawCfg = rawCfgDoc?.data && typeof rawCfgDoc.data === 'object' ? rawCfgDoc.data : {};
        const finCfg = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object' ? config.financeLiveConfig : {};
        const ksCheck = assertFinanceWriteAllowed({
          ...finCfg,
          ...rawCfg,
          killSwitchFinanceWrite: rawCfg.killSwitchFinanceWrite === true || finCfg.killSwitchFinanceWrite === true
        });
        if (!ksCheck.ok) {
          return jsonResponse(
            {
              ok: false,
              error: ksCheck.error,
              message: ksCheck.message,
              killSwitch: 'killSwitchFinanceWrite'
            },
            ksCheck.status || 423,
            corsHeaders
          );
        }
      }
      if (action === 'get_agkk_fund_ledger') {
        return await handleGetAgKkFundLedger(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
      }
      if (action === 'submit_agkk_transaction') {
        return await handleSubmitAgKkTransaction(env, auth.saToken, auth.actor, config, body, agkkNowIso, fetcher, corsHeaders);
      }
      if (action === 'import_agkk_supplier_report') {
        return await handleImportAgKkSupplierReport(env, auth.saToken, auth.actor, config, body, agkkNowIso, fetcher, corsHeaders);
      }
      if (action === 'reconcile_agkk_sheet') {
        return await handleReconcileAgKkSheet(env, auth.saToken, auth.actor, config, body, agkkNowIso, fetcher, corsHeaders);
      }
    } catch (err) {
      const status = Number(err?.status) || 500;
      const extra = (err?.payload && typeof err.payload === 'object') ? err.payload : {};
      return jsonResponse(
        { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR', ...extra },
        status >= 400 && status < 600 ? status : 500,
        corsHeaders
      );
    }
  }

  // Strict RBAC: mutations require isStrictAccountant (Founder, Persona & Sales receive 403 ACCOUNTANT_ONLY_MUTATION)
  if (MUTATION_ACTIONS.has(action) && !canActorMutateVouchers(auth.actor)) {
    if (isPilotPersonaReadOnly(auth.actor)) {
      return assertNotReadOnlyPersona(auth.actor, corsHeaders, {
        errorCode: 'ACCOUNTANT_ONLY_MUTATION',
        message: 'Chế độ xem thử vai trò (Persona) chỉ cho phép xem giao diện, không trao quyền đối soát hoặc mô phỏng.'
      });
    }
    return jsonResponse(
      {
        ok: false,
        error: 'ACCOUNTANT_ONLY_MUTATION',
        message: 'Chi Ke toan nghiep vu moi duoc nhap sao ke, doi soat, phan bo hoac xu ly hang cho (Founder chi xem).'
      },
      403,
      corsHeaders
    );
  }

  if (action !== 'tag_commit_pool_bank_tx' && !canReconcile(auth.actor)) {
    return jsonResponse(
      { ok: false, error: 'RECONCILE_FORBIDDEN', message: 'Chi Ke toan hoac Founder moi co quyen xem doi soat sao ke.' },
      403,
      corsHeaders
    );
  }

  const nowMs = Number(context.nowMs || Date.now());
  const nowIso = new Date(nowMs).toISOString();

  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if ((MUTATION_ACTIONS.has(action) || action === 'tag_commit_pool_bank_tx' || action === 'save_opening_balances_2027') && body?.saveAsDraft !== true) {
      const rawCfgDoc = await fsGetDoc(env, auth.saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
      const rawCfg = rawCfgDoc?.data && typeof rawCfgDoc.data === 'object' ? rawCfgDoc.data : {};
      const finCfg = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object' ? config.financeLiveConfig : {};
      const ksCheck = assertFinanceWriteAllowed({
        ...finCfg,
        ...rawCfg,
        killSwitchFinanceWrite: rawCfg.killSwitchFinanceWrite === true || finCfg.killSwitchFinanceWrite === true
      });
      if (!ksCheck.ok) {
        return jsonResponse(
          {
            ok: false,
            error: ksCheck.error,
            message: ksCheck.message,
            killSwitch: 'killSwitchFinanceWrite'
          },
          ksCheck.status || 423,
          corsHeaders
        );
      }
    }
    if (action === 'tag_commit_pool_bank_tx') {
      return await handleTagCommitPoolBankTx(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'list_transactions') {
      return await handleListTransactions(env, auth.saToken, auth.actor, config, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'list_transactions_paginated') {
      return await handleListTransactionsPaginated(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'preview_multi_code_allocation') {
      return await handlePreviewMultiCodeAllocation(env, auth.saToken, config, body, fetcher, corsHeaders);
    }
    if (action === 'sync_reconcile_2027_sheet_row') {
      return await handleSyncReconcile2027SheetRow(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'sync_reconcile_2027_sheet') {
      return await handleSyncReconcile2027Sheet(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders, context.waitUntil);
    }
    if (action === 'list_fund_ledgers') {
      return await handleListFundLedgers(env, auth.saToken, config, body, fetcher, corsHeaders);
    }
    if (action === 'list_review_queue') {
      return await handleListReviewQueue(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'import_transactions') {
      return await handleImportTransactions(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'import_reconcile_sheet') {
      return await handleImportReconcileSheet(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders, context.waitUntil);
    }
    if (action === 'import_debit_auto_pc') {
      return await handleImportDebitAutoPc(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'reconcile_confirm_yellow_cell') {
      return await handleConfirmYellowCell(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders, context.waitUntil);
    }
    if (action === 'simulate_pilot_bank_movement') {
      return await handleSimulatePilotBankMovement(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'resolve_review_item') {
      return await handleResolveReviewItem(env, auth.saToken, auth.actor, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'allocate') {
      return await handleAllocate(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders, context.waitUntil);
    }
    if (action === 'drain_pending_loyalty') {
      return await handleDrainPendingLoyalty(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'reverse_allocation') {
      return await handleReverseAllocation(env, auth.saToken, auth.actor, config, body, nowMs, nowIso, fetcher, corsHeaders);
    }
    if (action === 'resolve_grace_order') {
      return await handleResolveGraceOrder(env, auth.saToken, auth.actor, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'get_period_pre_close_checklist') {
      return await handleGetPeriodPreCloseChecklist(env, auth.saToken, auth.actor, config, body, nowMs, fetcher, corsHeaders);
    }
    if (action === 'save_opening_balances_2027') {
      return await handleSaveOpeningBalances2027(env, auth.saToken, auth.actor, config, body, nowIso, fetcher, corsHeaders);
    }
    if (action === 'qr_staff_points_summary') {
      return await handleQrStaffPointsSummary(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const extra = (err?.payload && typeof err.payload === 'object') ? err.payload : {};
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR', ...extra },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
