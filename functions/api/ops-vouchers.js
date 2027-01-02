/**
 * Times Travel CTV v6.8.5 — Cash Vouchers, PTC/GD/CQ Ledger, RBAC Closure & Finance Hub Summary API
 * (functions/api/ops-vouchers.js)
 * Actions:
 *   - list: list PTC / PT / PC / ADJ / CQ vouchers (strips PC/CQ/COST_ADJUST/OPEX & payment totals for Sales)
 *   - create: Strict Accountant ONLY (403 ACCOUNTANT_ONLY_MUTATION for Founder/Sales); supports PTC, PT, PC, CUSTOMER_REFUND, non-booking OPEX/Fund
 *   - approve_pending_receipt: Strict Accountant ONLY; converts PTC -> PT + GDxxxx, updates order actualReceived & confirmedAccountMask
 *   - create_fund_transfer: Strict Accountant ONLY; issues CQ0001.. internal transfer / collection remit / advance reimburse (0 revenue/expense double-count)
 *   - create_adjustment: Strict Accountant ONLY; issues ADJ with carry-forward protection on closed periods
 *   - get_pdf_data: 100% READ-ONLY; blocks 403 VOUCHER_FORBIDDEN for Sales on PC/CQ/COST_ADJUST/OPEX and strips actualPaid
 *   - close_operating_period: Strict Accountant ONLY; freezes ops_operating_closures snapshot (immutable once closed)
 *   - finance_hub_summary: aggregates counts for "VIEC CUA TOI" card in OpsFinanceHubView.js
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_ITEM_STATUSES,
  OPS_FUND_ACCOUNT_GROUPS,
  OPS_SUPPLIER_FUND_OFFSET_GROUP,
  PAYMENT_DISBURSEMENT_METHODS,
  SUPPLIER_FUND_RECORD_KINDS,
  SUPPLIER_VOUCHER_STATUSES,
  DISBURSEMENT_PROPOSAL_STATUSES,
  DISBURSEMENT_PROPOSAL_STATUS_LABELS,
  DISBURSEMENT_KINDS,
  formatDisbursementTransferCopyText,
  isRecordTestData,
  normalizeDisbursementMethod,
  normalizeFundAccountGroup,
  isQrEligibleAccountGroup,
  normalizeCanonicalStaffId,
  cleanOpsDocId,
  computeOrderNetAndProfit,
  decodeOrderIndexEntry,
  deriveOrderStatusFromItems,
  formatCanonicalBranchCode,
  getVnDateParts,
  mergeActivePendingPtcNos,
  sanitizeOpsText,
  isOrderExcludedFromReporting,
  computeActiveOrderMetricsForReporting,
  computeLockCommissionCombo,
  classifyDueStatusVn,
  formatPaymentMethodVi,
  canReceiveDepositReminder
} from '../_lib/opsSchema.js';
import { normalizeDebitBankSource } from '../_lib/debitAutoPcEngine.js';
import { SALES_POINTS_RULES } from '../_lib/loyaltyCore.js';
import { appendCrmCashEvent } from '../_lib/crmSyncHelper.js';
import {
  TINGEE_PAYMENT_NOTIFICATION_TYPE,
  buildTingeePushNotificationDoc,
  dispatchReceiptNotificationAfterCommit
} from '../_lib/fcmEdgePush.js';
import { bumpNotifStamp } from '../_lib/opsCtvNotificationBridge.js';
import {
  VOUCHER_TYPES,
  EXTENDED_VOUCHER_TYPES,
  ACCOUNT_GROUPS,
  ACCOUNT_GROUP_BITS,
  BUSINESS_CATEGORIES,
  VOUCHER_SCOPES,
  OPEX_GROUPS,
  OPEX_GROUP_LABELS,
  ACCOUNTING_IMPACTS,
  ALLOCATION_STATUSES,
  RECONCILE_2027_CATEGORIES_30,
  RECONCILE_2027_V23_1_MAPPING,
  DIRECTOR_DEBT_DEFAULT_PARTIES,
  CEO_DEBT_DIRECTIONS,
  OPENING_BALANCE_STATUSES,
  RESERVE_FUND_CODES_5,
  assertFinanceWriteAllowed,
  computeReconcileIdempotencyKeyAsync,
  evaluatePendingReceiptAction,
  normalizeVoucherType,
  normalizeAccountGroup,
  normalizeAccountingImpact,
  normalizeReconcile2027Category,
  matchesVoucherCategoryFilter,
  validateReconcile2027CategoryDirection,
  computeDirectorDebtBalance,
  formatDirectorLoanCode,
  formatCeoDebtCode,
  normalizeCeoDebtAgreement,
  isCeoDebtOpeningVerified,
  canMutateCeoDebt,
  evaluateDirectorBookingReceiptException,
  normalizeReserveFundCode,
  computeReserveFundSummary,
  validateReserveFundSplit,
  computeFundLedgerDelta,
  sanitizeReceiptPdfPayload,
  canExportOfficialReceiptPdf,
  isVerifiedCashVoucher,
  UNVERIFIED_RECEIPT_PDF_REASON,
  OUTSIDE_PC_APPROVAL_STATUSES,
  OUTSIDE_PC_DISBURSEMENT_STATUSES,
  OUTSIDE_VOUCHER_STATUS_LABELS,
  ACCOUNTING_SUBROLES,
  resolveAccountingSubrole,
  stripRestrictedFieldsForAccountingSubrole,
  classifyCodPriorityBucketVn,
  evaluateSufficientReceiptForDisbursement,
  detectDuplicatePaymentRequest,
  checkBeneficiaryBankChanged
} from '../_lib/opsFinanceSchema.js';
import {
  assertAccountingSubroleAllowed,
  canActorActAsFounder,
  canActorCreateOutsideVoucher,
  canActorApproveOutsidePaymentVoucher,
  canActorDisburseApprovedPc,
  canCreateDisbursementProposalActor,
  canApproveDisbursementActor,
  canIssuePaymentVoucherActor,
  canClassifyCashflowActor,
  canManageTestDataFlagActor,
  assertOutsideVoucherCreator,
  assertFounderPaymentApprover,
  assertApprovedPcDisburser,
  assertCanCreateDisbursementProposal,
  assertCanApproveDisbursement,
  assertCanIssuePaymentVoucher,
  assertCanManageTestDataFlag
} from '../_lib/opsPolicyGuards.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsBatchGetDocs,
  fsListCollection,
  fsRunQuery,
  listCollectionBounded,
  fsDocName,
  runFirestoreTransaction,
  allocateCounterBatchInTx,
  allocatePaddedCounterInTx,
  allocateCanonicalPcBatchInTx,
  allocateCanonicalDncInTx,
  checkAndClaimIdempotencyInTx,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  enforceOrderNotLocked,
  canActorMutateVouchers,
  canActorSeeActualPaid,
  canActorViewScopedRecord,
  resolveScopedRecordBranchCode,
  buildOrderActivePtcHydration,
  isPilotPersonaReadOnly,
  assertNotReadOnlyPersona
} from '../_lib/opsFirestore.js';

const VALID_IMPACTS = new Set(Object.values(ACCOUNTING_IMPACTS));
const VALID_PAYMENT_METHODS = new Set(['bank_transfer', 'cash', 'card', 'other']);
const VALID_BUSINESS_CATEGORIES = new Set(Object.values(BUSINESS_CATEGORIES));
const TRANSFER_CATEGORIES = new Set([
  BUSINESS_CATEGORIES.INTERNAL_FUND_MOVE,
  BUSINESS_CATEGORIES.PERSONAL_COLLECTION_REMIT,
  BUSINESS_CATEGORIES.PERSONAL_ADVANCE_REIMBURSE
]);
const SALES_FORBIDDEN_CATEGORIES = new Set([
  BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT,
  BUSINESS_CATEGORIES.OPEX_SALARY,
  BUSINESS_CATEGORIES.OPEX_OFFICE,
  BUSINESS_CATEGORIES.OPEX_MARKETING,
  BUSINESS_CATEGORIES.OPEX_OTHER,
  BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE,
  BUSINESS_CATEGORIES.PERSONAL_COLLECTION_REMIT,
  BUSINESS_CATEGORIES.PERSONAL_ADVANCE_REIMBURSE,
  BUSINESS_CATEGORIES.INTERNAL_FUND_MOVE
]);

const LAN_ANH_OUTSIDE_VOUCHER_ACTIONS = new Set([
  'create',
  'create_receipt',
  'approve_pending_receipt',
  'confirm_pending_receipt',
  'convert_pending_to_order',
  'void_voucher',
  'cancel_pending_receipt',
  'create_fund_transfer',
  'create_adjustment',
  'close_operating_period',
  'create_period_adjustment',
  'record_director_debt_movement',
  'split_reserve_fund_tx'
]);

const FOUNDER_PAYMENT_APPROVAL_ACTIONS = new Set([
  'approve_payment_voucher'
]);

const NV007_DISBURSEMENT_ACTIONS = new Set([
  'mark_pc_transferred'
]);

const DISBURSEMENT_PROPOSAL_APPROVE_ACTIONS = new Set([
  'return_disbursement_proposal',
  'approve_disbursement_proposal'
]);

const DISBURSEMENT_PROPOSAL_ISSUE_PC_ACTIONS = new Set([
  'issue_pc_from_disbursement_proposal'
]);

const TAX_ACCOUNTANT_BLOCKED_ACTIONS = new Set([
  'list_payment_hub',
  'create_payment_request',
  'mark_payment_transferred',
  'create_advance_request',
  'approve_advance_request',
  'settle_advance_request',
  'create',
  'create_receipt',
  'approve_pending_receipt',
  'confirm_pending_receipt',
  'convert_pending_to_order',
  'void_voucher',
  'cancel_pending_receipt',
  'create_fund_transfer',
  'create_adjustment',
  'close_operating_period',
  'create_period_adjustment',
  'approve_period_adjustment',
  'list_director_debt',
  'record_director_debt_movement',
  'create_ceo_debt_agreement',
  'create_director_debt_agreement',
  'set_director_opening_balance',
  'manage_director_party',
  'list_reserve_funds',
  'save_reserve_fund_budget',
  'split_reserve_fund_tx',
  'qr_staff_points_summary',
  'finance_hub_summary',
  'toggle_pc_unc_sent'
]);

const PAYMENT_ACCOUNTANT_BLOCKED_ACTIONS = new Set([
  'approve_advance_request',
  'close_operating_period',
  'create_period_adjustment',
  'approve_period_adjustment',
  'list_director_debt',
  'record_director_debt_movement',
  'create_ceo_debt_agreement',
  'create_director_debt_agreement',
  'set_director_opening_balance',
  'manage_director_party',
  'list_reserve_funds',
  'save_reserve_fund_budget',
  'split_reserve_fund_tx',
  'qr_staff_points_summary',
  'finance_hub_summary'
]);

const PAYMENT_HUB_RECORD_KINDS = new Set(['payment_request', 'advance_request']);
const VALID_ADVANCE_TYPES = new Set(['booking_advance', 'staff_advance']);

function isPaymentHubRecord(doc) {
  if (!doc || typeof doc !== 'object') return false;
  return PAYMENT_HUB_RECORD_KINDS.has(String(doc.recordKind || '').trim().toLowerCase());
}

function deepStripForAccountingSubrole(payload, actor) {
  const subrole = resolveAccountingSubrole(actor);
  if (subrole !== ACCOUNTING_SUBROLES.TAX && subrole !== ACCOUNTING_SUBROLES.PAYMENT) {
    return payload;
  }
  const walk = (node) => {
    if (node === null || node === undefined || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((el) => walk(el));
    const stripped = stripRestrictedFieldsForAccountingSubrole(node, actor);
    const out = {};
    for (const [k, v] of Object.entries(stripped)) {
      out[k] = (v && typeof v === 'object') ? walk(v) : v;
    }
    return out;
  };
  return walk(payload);
}

function normalizePaymentSourceGroup(raw) {
  const u = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (!u || u === 'ALL') return 'ALL';
  if (u === 'COMPANY_ACCOUNT' || u === 'COMPANY_BANK' || u === 'COMPANY' || u === 'TK_CONG_TY') return 'COMPANY_ACCOUNT';
  if (u === 'PERSONAL_ACCOUNT' || u === 'PERSONAL' || u === 'PL_ACCOUNT' || u === 'NTS_ACCOUNT' || u === 'TK_CA_NHAN') return 'PERSONAL_ACCOUNT';
  if (u === 'CASH' || u === 'TIEN_MAT' || u === 'OTHER_SOURCE') return 'CASH';
  if (u === 'SUPPLIER_FUND_OFFSET' || u === 'BU_TRU_QUY' || u === 'SUPPLIER_CREDIT_OFFSET') return 'SUPPLIER_FUND_OFFSET';
  return 'COMPANY_ACCOUNT';
}

function canActorViewPaymentHub(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (resolveAccountingSubrole(actor) === ACCOUNTING_SUBROLES.TAX) return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.staffRole === 'founder'
    || actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isPaymentAccountant === true
    || actor.canExecutePayment === true
    || resolveAccountingSubrole(actor) === ACCOUNTING_SUBROLES.GENERAL
    || resolveAccountingSubrole(actor) === ACCOUNTING_SUBROLES.PAYMENT
  );
}

function canActorExecutePaymentHubMutation(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isPilotPersonaReadOnly(actor) || actor.pilotPersonaActive) return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX) return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isPaymentAccountant === true
    || actor.canExecutePayment === true
    || subrole === ACCOUNTING_SUBROLES.GENERAL
    || subrole === ACCOUNTING_SUBROLES.PAYMENT
  );
}

function canActorApproveAdvanceRequest(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isPilotPersonaReadOnly(actor) || actor.pilotPersonaActive) return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.PAYMENT) return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.staffRole === 'founder'
    || actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || subrole === ACCOUNTING_SUBROLES.GENERAL
  );
}

const VALID_APPROVAL_STATUSES = new Set([
  'draft',
  'pending_approval',
  'approved_waiting_payment',
  'approved',
  'rejected'
]);

function canActorViewDirectorDebt(actor) {
  if (!actor) return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.staffRole === 'founder'
    || actor.isAccountant === true
    || actor.isStrictAccountant === true
  );
}

function normalizeMonthYm(raw, fallbackYm = '') {
  const s = String(raw || '').trim();
  const m = /^(\d{4})[-/]?(\d{2})/.exec(s);
  if (m) {
    const mo = Number(m[2]);
    if (mo >= 1 && mo <= 12) return `${m[1]}-${m[2]}`;
  }
  return fallbackYm || getVnDateParts().ym;
}

function normalizeBranchOffice2027(raw) {
  const s = sanitizeOpsText(raw || '', 48);
  if (!s) return '';
  const f = foldVi(s).replace(/[^a-z0-9]+/g, ' ').trim();
  if (f === 'hq' || f === 'tru so' || f === 'truso' || f === 'headquarters' || f === 'head office') return 'Trụ sở';
  const canon = formatCanonicalBranchCode(s);
  if (canon) return canon;
  return s;
}

function addMonthsYm(startYm, offset) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(startYm || ''));
  if (!m) return '';
  const totalMonths = Number(m[1]) * 12 + (Number(m[2]) - 1) + Number(offset || 0);
  const y = Math.floor(totalMonths / 12);
  const mo = (totalMonths % 12) + 1;
  return `${y}-${String(mo).padStart(2, '0')}`;
}

function buildAllocationSchedule(totalAmount, periods, startYm) {
  const n = Math.max(1, Math.min(60, Math.floor(Number(periods) || 1)));
  const total = Math.max(0, Math.round(Number(totalAmount) || 0));
  if (n <= 1 || !startYm) return [];
  const base = Math.floor(total / n);
  const schedule = [];
  let allocated = 0;
  for (let i = 0; i < n; i++) {
    const amt = i === n - 1 ? (total - allocated) : base;
    allocated += amt;
    schedule.push({
      periodIndex: i + 1,
      ym: addMonthsYm(startYm, i),
      amount: amt
    });
  }
  return schedule;
}

function normalizeDirectorPartyKey(raw) {
  return foldVi(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

function normalizeDirectorDebtDirection(rawDirection = '') {
  const f = foldVi(rawDirection || '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (
    f === 'director_owes_company'
    || f === 'ceo_borrows_company'
    || f === 'phai_thu'
    || f === 'phai_thu_gd'
    || f === 'receivable'
    || f === 'gd_vay_cty'
    || f === 'gd_no_cty'
    || f === 'giam_doc_no_cong_ty'
    || f === 'company_lends_ceo'
  ) {
    return {
      debtDirection: CEO_DEBT_DIRECTIONS.CEO_BORROWS_COMPANY,
      directionKey: 'director_owes_company',
      side: 'PHAI_THU',
      sideLabel: 'Phải thu Giám đốc'
    };
  }
  return {
    debtDirection: CEO_DEBT_DIRECTIONS.COMPANY_BORROWS_CEO,
    directionKey: 'company_owes_director',
    side: 'PHAI_TRA',
    sideLabel: 'Phải trả Giám đốc'
  };
}

function makeEmptyTwoWayDirectorDebtBucket(openingPrincipalVnd = 0, openingInterestVnd = 0) {
  return {
    openingPrincipalVnd: Math.max(0, Math.round(Number(openingPrincipalVnd) || 0)),
    openingInterestVnd: Math.max(0, Math.round(Number(openingInterestVnd) || 0)),
    principalIncreaseVnd: 0,
    principalRepaidVnd: 0,
    principalInVnd: 0,
    principalOutVnd: 0,
    closingPrincipalVnd: Math.max(0, Math.round(Number(openingPrincipalVnd) || 0)),
    interestInVnd: 0,
    interestOutVnd: 0,
    interestTotalVnd: Math.max(0, Math.round(Number(openingInterestVnd) || 0))
  };
}

function finalizeTwoWayDirectorDebtBuckets(payableBucket, receivableBucket) {
  payableBucket.principalIncreaseVnd = payableBucket.principalInVnd;
  payableBucket.principalRepaidVnd = payableBucket.principalOutVnd;
  payableBucket.closingPrincipalVnd = payableBucket.openingPrincipalVnd + payableBucket.principalInVnd - payableBucket.principalOutVnd;
  payableBucket.interestTotalVnd = payableBucket.openingInterestVnd + payableBucket.interestInVnd + payableBucket.interestOutVnd;

  receivableBucket.principalIncreaseVnd = receivableBucket.principalOutVnd;
  receivableBucket.principalRepaidVnd = receivableBucket.principalInVnd;
  receivableBucket.closingPrincipalVnd = receivableBucket.openingPrincipalVnd + receivableBucket.principalOutVnd - receivableBucket.principalInVnd;
  receivableBucket.interestTotalVnd = receivableBucket.openingInterestVnd + receivableBucket.interestInVnd + receivableBucket.interestOutVnd;

  return {
    companyOwesDirector: {
      debtDirection: CEO_DEBT_DIRECTIONS.COMPANY_BORROWS_CEO,
      directionKey: 'company_owes_director',
      side: 'PHAI_TRA',
      sideLabel: 'Phải trả Giám đốc',
      ...payableBucket
    },
    directorOwesCompany: {
      debtDirection: CEO_DEBT_DIRECTIONS.CEO_BORROWS_COMPANY,
      directionKey: 'director_owes_company',
      side: 'PHAI_THU',
      sideLabel: 'Phải thu Giám đốc',
      ...receivableBucket
    },
    interestSeparated: true
  };
}

function ensureDirectorDebtMetaDefaults(rawDoc, dataEnv) {
  const doc = rawDoc && typeof rawDoc === 'object' ? rawDoc : {};
  const existingParties = Array.isArray(doc.parties) ? doc.parties : [];
  const byKey = new Map();
  const ordered = [];

  for (const p of existingParties) {
    if (!p || typeof p !== 'object') continue;
    const name = sanitizeOpsText(p.name || p.partyName || '', 120);
    const key = normalizeDirectorPartyKey(p.partyKey || name);
    if (!name || !key || byKey.has(key)) continue;
    const legacyOpening = Math.round(Number(p.openingBalance) || 0);
    const openingPayableVnd = p.openingPayableVnd !== undefined && p.openingPayableVnd !== null
      ? Math.max(0, Math.round(Number(p.openingPayableVnd) || 0))
      : Math.max(0, legacyOpening);
    const openingReceivableVnd = p.openingReceivableVnd !== undefined && p.openingReceivableVnd !== null
      ? Math.max(0, Math.round(Number(p.openingReceivableVnd) || 0))
      : Math.max(0, -legacyOpening);
    const openingInterestPayableVnd = Math.max(0, Math.round(Number(p.openingInterestPayableVnd) || 0));
    const openingInterestReceivableVnd = Math.max(0, Math.round(Number(p.openingInterestReceivableVnd) || 0));
    const normalized = {
      partyKey: key,
      name,
      hidden: p.hidden === true,
      isDefault: p.isDefault === true || DIRECTOR_DEBT_DEFAULT_PARTIES.some((d) => normalizeDirectorPartyKey(d) === key),
      openingBalance: legacyOpening,
      openingPayableVnd,
      openingReceivableVnd,
      openingInterestPayableVnd,
      openingInterestReceivableVnd,
      openingBalanceStatus: p.openingBalanceStatus === OPENING_BALANCE_STATUSES.VERIFIED
        ? OPENING_BALANCE_STATUSES.VERIFIED
        : OPENING_BALANCE_STATUSES.PENDING_VERIFICATION,
      openingBalanceDate: '2027-01-01',
      openingBalanceSetAt: String(p.openingBalanceSetAt || ''),
      openingBalanceSetBy: String(p.openingBalanceSetBy || ''),
      openingBalanceApprovedBy: String(p.openingBalanceApprovedBy || ''),
      openingBalanceHistory: Array.isArray(p.openingBalanceHistory) ? p.openingBalanceHistory : [],
      pendingOpeningBalanceEdit: p.pendingOpeningBalanceEdit && typeof p.pendingOpeningBalanceEdit === 'object'
        ? p.pendingOpeningBalanceEdit
        : null,
      createdAt: String(p.createdAt || ''),
      createdBy: String(p.createdBy || 'system')
    };
    byKey.set(key, normalized);
    ordered.push(normalized);
  }

  for (const defName of DIRECTOR_DEBT_DEFAULT_PARTIES) {
    const key = normalizeDirectorPartyKey(defName);
    if (!byKey.has(key)) {
      const defParty = {
        partyKey: key,
        name: defName,
        hidden: false,
        isDefault: true,
        openingBalance: 0,
        openingPayableVnd: 0,
        openingReceivableVnd: 0,
        openingInterestPayableVnd: 0,
        openingInterestReceivableVnd: 0,
        openingBalanceStatus: OPENING_BALANCE_STATUSES.PENDING_VERIFICATION,
        openingBalanceDate: '2027-01-01',
        openingBalanceSetAt: '',
        openingBalanceSetBy: '',
        openingBalanceApprovedBy: '',
        openingBalanceHistory: [],
        pendingOpeningBalanceEdit: null,
        createdAt: '',
        createdBy: 'system'
      };
      byKey.set(key, defParty);
      ordered.push(defParty);
    }
  }

  return {
    metaId: `director_debt_meta_${dataEnv}`,
    dataEnv,
    openingBalanceDate: '2027-01-01',
    parties: ordered,
    updatedAt: String(doc.updatedAt || ''),
    updatedBy: String(doc.updatedBy || '')
  };
}

function isLegacyLinhHuyLedgerRecord(doc) {
  if (!doc || typeof doc !== 'object') return false;
  if (String(doc.ledgerType || '').toUpperCase() === 'DIRECTOR_DEBT') return false;
  const fLabel = foldVi(doc.fundLabel || doc.statusColumnLabel || '');
  const fKey = String(doc.fundKey || '').trim().toUpperCase();
  const fCat = foldVi(doc.category30 || '');
  return fLabel.includes('cong no linh huy')
    || fKey.includes('CONG_NO_LINH_HUY')
    || fCat.includes('cong no linh huy');
}

async function checkFinanceKillSwitchResponse(env, saToken, config, fetcher, corsHeaders) {
  const ksCfg = await loadFinanceKillSwitchConfig(env, saToken, config, fetcher);
  const ksCheck = assertFinanceWriteAllowed(ksCfg);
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
  return null;
}

async function loadFinanceKillSwitchConfig(env, saToken, config, fetcher) {
  const rawDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const raw = rawDoc?.data && typeof rawDoc.data === 'object' ? rawDoc.data : {};
  const fin = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object' ? config.financeLiveConfig : {};
  return {
    ...fin,
    ...raw,
    killSwitchFinanceWrite: raw.killSwitchFinanceWrite === true || fin.killSwitchFinanceWrite === true,
    killSwitchRealEmailSend: raw.killSwitchRealEmailSend === true || fin.killSwitchRealEmailSend === true
  };
}

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona',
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

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function isPureBooking2026Record(r) {
  if (!r || typeof r !== 'object') return false;
  if (r.booking2026Classification === 'PURE_2026') return true;
  if (r.isPureBooking2026 === true) return true;
  if (Number(r.bookingYear) === 2026) return true;
  return r.isBooking2026 === true
    && r.isMixedBooking2026 !== true
    && r.booking2026Classification !== 'MIXED_2026_2027';
}

function getBooking2026SliceVnd(r, totalAmt = 0) {
  const total = Math.max(0, Math.round(Number(totalAmt) || 0));
  if (!r || typeof r !== 'object') return 0;
  if (isPureBooking2026Record(r)) return total;
  const rawSlice = Math.max(0, Math.round(Number(r.booking2026AmountVnd ?? r.booking2026Amount ?? 0) || 0));
  return total > 0 ? Math.min(total, rawSlice) : rawSlice;
}

function hasBooking2026RequestFlag(obj) {
  if (!obj || typeof obj !== 'object') return false;
  return obj.isBooking2026 === true
    || obj.isPureBooking2026 === true
    || obj.isMixedBooking2026 === true
    || Number(obj.bookingYear) === 2026
    || obj.booking2026Classification === 'PURE_2026'
    || obj.booking2026Classification === 'MIXED_2026_2027';
}

function hasReserveFundTie(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const isQuyDuPhong = (s) => {
    const up = String(s || '').trim().toUpperCase();
    return up === 'QUY_DU_PHONG' || up.includes('QUY_DU_PHONG');
  };
  if (String(obj.reserveFundCode || '').trim()) return true;
  if (String(obj.dpCode || '').trim()) return true;
  if (Array.isArray(obj.reserveFundCodes) && obj.reserveFundCodes.some((c) => String(c || '').trim())) return true;
  return isQuyDuPhong(obj.category30)
    || isQuyDuPhong(obj.category30Id)
    || isQuyDuPhong(obj.businessCategory)
    || isQuyDuPhong(obj.fundKey)
    || isQuyDuPhong(obj.fundLabel)
    || isQuyDuPhong(obj.statusColumnLabel);
}

function forbiddenFinanceMutationResponse(actor, corsHeaders, message) {
  if (isPilotPersonaReadOnly(actor)) {
    return assertNotReadOnlyPersona(actor, corsHeaders, {
      errorCode: 'ACCOUNTANT_ONLY_MUTATION',
      message: message || 'Chế độ xem thử vai trò (Persona) chỉ cho phép xem giao diện, không trao quyền lập hoặc chuyển phiếu.'
    });
  }
  return jsonResponse(
    {
      ok: false,
      error: 'ACCOUNTANT_ONLY_MUTATION',
      message
    },
    403,
    corsHeaders
  );
}

function buildTxAllocIdemKey(dataEnv, txKey, orderCode) {
  const cleanTx = cleanOpsDocId(String(txKey || '').trim().toUpperCase(), 64);
  const cleanOrd = cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 32);
  if (!cleanTx || !cleanOrd) return '';
  return cleanOpsDocId(`txalloc_${dataEnv}_${cleanTx}__${cleanOrd}`, 120);
}

function isStrictInternalOrderCode(code) {
  return /^TIMES(?:BK|TD|DVL)[A-Z0-9_-]+$/i.test(String(code || '').trim());
}

function isPaymentSensitiveVoucher(voucher) {
  if (!voucher || typeof voucher !== 'object') return false;
  const vt = normalizeVoucherType(voucher.voucherType);
  if (vt === VOUCHER_TYPES.PAYMENT || vt === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER) return true;
  const impact = String(voucher.accountingImpact || '').trim().toUpperCase();
  if (impact === ACCOUNTING_IMPACTS.COST_ADJUST) return true;
  const scope = String(voucher.voucherScope || '').trim().toLowerCase();
  if (scope === VOUCHER_SCOPES.OPERATING_EXPENSE || scope === 'fund_transfer' || scope === 'fund_advance') return true;
  const cat = String(voucher.businessCategory || '').trim().toUpperCase();
  if (SALES_FORBIDDEN_CATEGORIES.has(cat)) return true;
  return false;
}

const PENDING_RECEIPT_STATUSES = new Set([
  'pending',
  'pending_verify',
  'pending_confirm',
  'unverified',
  'waiting',
  'waiting_confirm',
  'draft'
]);

const NON_EXPORTABLE_VOUCHER_STATUSES = new Set([
  ...PENDING_RECEIPT_STATUSES,
  'voided',
  'cancelled',
  'canceled',
  'deleted',
  'rejected'
]);

export function isOutflowVoucherOrTxRecord(doc) {
  if (!doc || typeof doc !== 'object') return false;
  const dir = String(doc.direction || '').trim().toUpperCase();
  if (dir === 'OUT' || dir === 'CHI' || dir === 'DEBIT') return true;
  const debit = Number(doc.debitVnd ?? doc.debit ?? 0);
  const credit = Number(doc.creditVnd ?? doc.credit ?? 0);
  if (Number.isFinite(debit) && debit > 0 && (!Number.isFinite(credit) || credit <= 0)) return true;
  return false;
}

export function isPendingOrUnverifiedVoucher(voucher, normalizedType = '') {
  if (!voucher || typeof voucher !== 'object') return false;
  const vt = normalizedType || normalizeVoucherType(voucher.voucherType);
  const vNo = String(voucher.voucherNo || '').trim().toUpperCase();
  const st = String(voucher.status || '').trim().toLowerCase();
  if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || vNo.startsWith('PTC')) return true;
  if (PENDING_RECEIPT_STATUSES.has(st)) return true;
  if (voucher.isVerified === false) return true;
  if (vt === VOUCHER_TYPES.RECEIPT && !isVerifiedCashVoucher({ ...voucher, voucherType: vt })) return true;
  return false;
}

function computeVoucherExportablePdf(voucher) {
  if (!voucher || typeof voucher !== 'object') return false;
  const vt = normalizeVoucherType(voucher.voucherType);
  if (vt === VOUCHER_TYPES.ADJUSTMENT) {
    if (voucher.isDeleted === true || voucher.exportablePdf === false || voucher.isVerified === false) return false;
    const st = String(voucher.status || 'active').trim().toLowerCase();
    return !NON_EXPORTABLE_VOUCHER_STATUSES.has(st);
  }
  return canExportOfficialReceiptPdf({ ...voucher, voucherType: vt });
}

export function evaluatePaymentDueReminder24h(orders = [], actor = null, nowMs = Date.now()) {
  if (!canReceiveDepositReminder(actor)) {
    return { eligible: false, count: 0, reminders: [] };
  }
  const list = Array.isArray(orders) ? orders : [];
  const baseMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const windowMs = 24 * 3_600_000;
  const reminders = [];
  for (const o of list) {
    if (!o || typeof o !== 'object' || o.isDeleted === true) continue;
    const st = String(o.status || '').trim().toLowerCase();
    if (st === 'cancelled' || st === 'deleted') continue;
    const tp = Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
    const ap = Math.max(0, Math.round(Number(o.actualPaid) || 0));
    if (tp > 0 && ap >= tp) continue;
    if (tp <= 0 && String(o.paymentStatus || '').trim().toLowerCase() === 'paid') continue;
    const deadlineRaw = String(
      o.depositDeadline
      || o.paymentDeadline
      || o.supplierPaymentDeadline
      || o.codeReturnPaymentDeadline
      || o.paymentDueDate
      || ''
    ).trim();
    if (!deadlineRaw) continue;
    let deadlineMs = Date.parse(deadlineRaw);
    if (/^\d{4}-\d{2}-\d{2}$/.test(deadlineRaw)) {
      deadlineMs = Date.parse(`${deadlineRaw}T17:00:00+07:00`);
    }
    if (!Number.isFinite(deadlineMs)) continue;
    const remMs = deadlineMs - baseMs;
    if (remMs <= 0 || remMs > windowMs) continue;
    reminders.push({
      orderCode: String(o.orderCode || '').trim().toUpperCase(),
      supplierName: sanitizeOpsText(o.primaryServiceName || o.guestRepName || 'Nhà cung cấp', 120),
      deadline: deadlineRaw,
      hoursRemaining: Math.max(1, Math.ceil(remMs / 3_600_000)),
      remainingPayable: Math.max(0, tp - ap),
      targetRole: 'payment_accountant'
    });
  }
  return { eligible: true, count: reminders.length, reminders };
}

function isOrderPendingCommission(order) {
  if (!order || typeof order !== 'object') return false;
  if (isOrderExcludedFromReporting(order)) return false;
  if (order.isLocked === true) return false;
  const cs = String(order.commissionStatus || 'pending').trim().toLowerCase();
  if (cs === 'approved' || cs === 'locked' || cs === 'rejected') return false;
  return true;
}

function toVnIsoDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ts = Date.parse(s);
  if (Number.isFinite(ts)) return getVnDateParts(ts).isoDate;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1] : '';
}

async function loadStaffBranchByEmailMap(env, saToken, actor, fetcher) {
  if (!actor || !actor.isManager || actor.isSuperAdmin || actor.isAccountant || actor.isFounderViewer || actor.canViewAllBranches) {
    return null;
  }
  const rows = await listCollectionBounded(
    env,
    saToken,
    OPS_COLLECTIONS.STAFF_PROFILES,
    { maxPages: 2, pageSize: 250, maxDocs: 500 },
    fetcher
  ).catch(() => []);
  const map = {};
  for (const row of rows) {
    const d = row?.data || {};
    const email = String(d.email || d.staffEmail || row.id || '').trim().toLowerCase();
    const bc = formatCanonicalBranchCode(d.branchCode || d.branch || d.office || '');
    if (email && bc) map[email] = bc;
  }
  return map;
}

async function preflightQueryPendingPtcsForOrder(env, saToken, orderCode, dataEnv, fetcher) {
  const cleanCode = cleanOpsDocId(orderCode || '', 48).toUpperCase();
  if (!cleanCode) return [];
  const qRes = await fsRunQuery(
    env,
    saToken,
    OPS_COLLECTIONS.VOUCHERS_CASH,
    { fieldPath: 'orderCode', op: 'EQUAL', value: cleanCode, limit: 100, fallbackToBounded: true, maxFallbackDocs: 600 },
    fetcher
  ).catch(() => ({ docs: [] }));
  const out = [];
  for (const row of (qRes?.docs || [])) {
    const v = { ...(row?.data || {}), voucherNo: String(row?.data?.voucherNo || row?.id || '').trim().toUpperCase() };
    const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (vEnv !== dataEnv) continue;
    const vt = normalizeVoucherType(v.voucherType);
    if (vt !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT && !v.voucherNo.startsWith('PTC')) continue;
    const st = String(v.status || 'pending').trim().toLowerCase();
    if (st !== 'pending') continue;
    out.push({ ...v, voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT });
  }
  return out;
}

function canActorViewOrder(actor, order, opts = {}) {
  if (!actor || !order) return false;
  if (actor.isSuperAdmin || actor.isAccountant || actor.isFounderViewer || actor.canViewAllBranches) return true;
  const normalized = { ...order, createdByEmail: order.createdByEmail || order.createdBy || '' };
  return canActorViewScopedRecord(actor, normalized, opts);
}

function canActorViewVoucher(actor, voucher, opts = {}) {
  if (!actor || !voucher) return false;
  if (actor.isSuperAdmin || actor.isAccountant || actor.isFounderViewer || actor.canViewAllBranches) return true;
  const normalized = { ...voucher, createdByEmail: voucher.createdByEmail || voucher.createdBy || '' };
  return canActorViewScopedRecord(actor, normalized, opts);
}

function normalizeIsoDate(raw, fallbackIso) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || '').trim());
  return m ? m[1] : String(fallbackIso || new Date().toISOString()).slice(0, 10);
}

function sanitizeCounterPrefix(raw, fallback) {
  const clean = sanitizeOpsText(raw || '', 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return clean || fallback;
}

function normalizeBusinessCategory(raw, fallback = '') {
  const u = String(raw || '').trim().toUpperCase();
  if (u === 'OFFICE_INCOME' || u === BUSINESS_CATEGORIES.OFFICE_INCOME) {
    return BUSINESS_CATEGORIES.OFFICE_INCOME;
  }
  if (VALID_BUSINESS_CATEGORIES.has(u)) return u;
  return fallback;
}

const CANONICAL_FUND_ACCOUNT_GROUP_KEYS = new Set([
  ...Object.keys(OPS_FUND_ACCOUNT_GROUPS),
  OPS_SUPPLIER_FUND_OFFSET_GROUP.key
]);

function resolveCanonicalFundAccountGroup(rawAccountGroup, paymentMethod = '') {
  const upper = String(rawAccountGroup || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (CANONICAL_FUND_ACCOUNT_GROUP_KEYS.has(upper)) return upper;
  const pmLower = String(paymentMethod || '').trim().toLowerCase();
  if (pmLower === 'supplier_fund' || pmLower === 'supplier_fund_offset' || pmLower === 'bu_tru_quy') {
    return OPS_SUPPLIER_FUND_OFFSET_GROUP.key;
  }
  if (!upper || upper === 'COMPANY_ACCOUNT' || upper === 'COMPANY' || upper === 'TK_CONG_TY') {
    return pmLower === 'cash' ? 'OTHER_SOURCE' : 'COMPANY_BANK';
  }
  if (upper === 'PL' || upper === 'TK_PL' || upper === 'PL_ACCOUNT') return 'PL_ACCOUNT';
  if (upper === 'NTS' || upper === 'TK_NTS' || upper === 'NTS_ACCOUNT') return 'NTS_ACCOUNT';
  return normalizeFundAccountGroup(upper);
}

function resolveDefaultAccountGroup(rawAccountGroup, paymentMethod) {
  const upper = String(rawAccountGroup || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (CANONICAL_FUND_ACCOUNT_GROUP_KEYS.has(upper)) return upper;
  const norm = normalizeAccountGroup(rawAccountGroup);
  if (norm) return norm;
  if (paymentMethod === 'cash') return ACCOUNT_GROUPS.CASH;
  return ACCOUNT_GROUPS.COMPANY;
}

function matchesAccountGroupFilter(record, filterRaw) {
  const f = String(filterRaw || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (!f || f === 'ALL') return true;
  const recFund = resolveCanonicalFundAccountGroup(record?.fundAccountGroup || record?.accountGroup || '', record?.paymentMethod || '');
  const recLegacy = normalizeAccountGroup(record?.accountGroup || '');
  if (CANONICAL_FUND_ACCOUNT_GROUP_KEYS.has(f)) {
    return recFund === f;
  }
  const normLegacyFilter = normalizeAccountGroup(f);
  if (normLegacyFilter === ACCOUNT_GROUPS.COMPANY) {
    return recLegacy === ACCOUNT_GROUPS.COMPANY || recFund === 'COMPANY_BANK';
  }
  if (normLegacyFilter) return recLegacy === normLegacyFilter;
  return recFund === normalizeFundAccountGroup(f);
}

function isQrAutoReceiptVoucher(v) {
  if (!v || typeof v !== 'object') return false;
  return String(v.sourceTag || '').trim().toUpperCase() === 'QR_AUTO_RECEIPT' || v.isVerifiedDynamicQr === true;
}

function resolveNextOpenPeriodYm(closedYm) {
  const currYm = getVnDateParts().ym;
  if (currYm > closedYm) return currYm;
  const m = /^(\d{4})-(\d{2})$/.exec(String(closedYm || ''));
  if (!m) return currYm;
  let y = Number(m[1]);
  let mo = Number(m[2]) + 1;
  if (mo > 12) {
    y += 1;
    mo = 1;
  }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

/**
 * Check if voucherDate belongs to an already-closed operating period.
 * NEVER mutates or overwrites the closed period snapshot; appends carry-forward adjustment to open period ledger.
 */
async function recordCarryForwardIfClosedInTx(tx, env, {
  dataEnv,
  voucherDate,
  sourceVoucherNo,
  voucherType,
  amount,
  signedAmount,
  businessCategory = '',
  orderCode = '',
  reason = '',
  actor,
  nowIso
}) {
  const ym = String(voucherDate || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(ym)) return null;
  const closedId = cleanOpsDocId(`${dataEnv}_period_${ym}`, 64);
  const closedDocName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, closedId);
  const closedMap = await tx.batchGet([closedDocName]);
  const closedSnap = closedMap.get(closedDocName);
  if (!closedSnap?.exists || closedSnap.data?.status !== 'closed') {
    return null;
  }

  const targetOpenPeriodYm = resolveNextOpenPeriodYm(ym);
  const cfDocId = cleanOpsDocId(`${dataEnv}_carry_forward_${targetOpenPeriodYm}`, 64);
  const cfDocName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, cfDocId);
  const cfMap = await tx.batchGet([cfDocName]);
  const existingCf = cfMap.get(cfDocName)?.data || {};
  const prevList = Array.isArray(existingCf.carryForwardAdjustments) ? existingCf.carryForwardAdjustments : [];

  const adjustment = {
    adjustmentId: cleanOpsDocId(`cf_${sourceVoucherNo}_${Date.now()}`, 80),
    sourceVoucherNo,
    sourcePeriodYm: ym,
    targetOpenPeriodYm,
    voucherType,
    amount: Math.max(0, Math.round(Number(amount) || 0)),
    signedAmount: Math.round(Number(signedAmount) || 0),
    businessCategory,
    orderCode,
    reason: sanitizeOpsText(reason, 300),
    recordedAt: nowIso,
    recordedBy: actor?.email || ''
  };

  const nextList = [...prevList, adjustment];
  tx.set(OPS_COLLECTIONS.OPERATING_CLOSURES, cfDocId, {
    ...existingCf,
    closureId: cfDocId,
    dataEnv,
    closureType: 'carry_forward',
    periodKey: targetOpenPeriodYm,
    status: 'open',
    carryForwardAdjustments: nextList,
    carryForwardCount: nextList.length,
    updatedBy: actor?.email || '',
    updatedAt: nowIso
  });

  return {
    sourcePeriodYm: ym,
    targetOpenPeriodYm,
    closureId: cfDocId,
    adjustment
  };
}

/**
 * RBAC-safe Order Finance Snapshot.
 * Backdoor #1 guard: when !canActorSeeActualPaid(actor), actualPaid is completely removed and account mask is clamped to receipt bits (0..2).
 */
function toOrderFinanceSnapshot(order, actor = null) {
  if (!order) return null;
  const canSeeActual = canActorSeeActualPaid(actor);
  const excluded = isOrderExcludedFromReporting(order);
  const activeMetrics = computeActiveOrderMetricsForReporting(order);
  const tr = excluded ? 0 : Math.max(0, Math.round(Number(activeMetrics.receivable) || 0));
  const ar = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const netCustomerReceived = Math.max(0, ar - refundPaid);
  const remainingReceivable = excluded ? 0 : Math.max(0, tr - netCustomerReceived);
  const cancelFeeSupplierVnd = Math.max(0, Math.round(Number(activeMetrics.cancelFeeSupplierVnd) || 0));
  const cancelFeeCustomerVnd = Math.max(0, Math.round(Number(activeMetrics.cancelFeeCustomerVnd) || 0));
  const customerRefundRequired = excluded
    ? Math.max(0, Math.round(Number(order.customerRefundRequired ?? Math.max(0, ar - cancelFeeCustomerVnd)) || 0))
    : Math.max(0, Math.round(Number(order.customerRefundRequired ?? Math.max(0, ar - tr)) || 0));
  const customerRefundRemaining = Math.max(0, customerRefundRequired - refundPaid);
  const tp = excluded ? 0 : Math.max(0, Math.round(Number(activeMetrics.payable) || 0));
  const ap = Math.max(0, Math.round(Number(order.actualPaid) || 0));
  const rawMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));

  const snap = {
    orderCode: String(order.orderCode || ''),
    orderType: String(order.orderType || ''),
    status: String(order.status || ''),
    cancelRequestStatus: String(order.cancelRequestStatus || ''),
    refundTaskStatus: String(order.refundTaskStatus || ''),
    supplierRoomReleased: order.supplierRoomReleased === true,
    guestRepName: String(order.guestRepName || ''),
    guestPhone: String(order.guestPhone || ''),
    ctvName: String(order.ctvName || ''),
    salesName: String(order.salesName || ''),
    salesEmail: String(order.salesEmail || ''),
    branch: String(order.branch || ''),
    primaryServiceName: String(order.primaryServiceName || ''),
    checkIn: String(order.checkIn || ''),
    checkOut: String(order.checkOut || ''),
    totalReceivable: tr,
    actualReceived: ar,
    customerRefundPaid: refundPaid,
    netCustomerReceived,
    remainingReceivable,
    cancelFeeSupplierVnd,
    cancelFeeCustomerVnd,
    customerRefundRequired,
    customerRefundRemaining,
    totalPayable: tp,
    confirmedAccountMask: canSeeActual ? rawMask : (rawMask & 7),
    activePendingPtcNos: Array.isArray(order.activePendingPtcNos) ? order.activePendingPtcNos : [],
    isLocked: order.isLocked === true,
    lockCommissionCombo: computeLockCommissionCombo(order)
  };
  if (canSeeActual) {
    snap.actualPaid = ap;
  }
  return snap;
}

async function loadOrderItemsInTx(tx, env, order) {
  const ids = Array.isArray(order?.itemIds)
    ? order.itemIds.map((id) => cleanOpsDocId(id, 96)).filter(Boolean)
    : [];
  if (!ids.length) return [];
  const docNames = ids.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
  const map = await tx.batchGet(docNames);
  const items = [];
  for (const dn of docNames) {
    const snap = map.get(dn);
    if (snap?.exists && snap.data) items.push(snap.data);
  }
  return items;
}

async function handleListVouchers(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filterOrderCode = cleanOpsDocId(body?.orderCode || '').toUpperCase();
  const rawType = String(body?.voucherType || body?.type || body?.tab || '').trim().toUpperCase();
  const isReceiptTabQuery = rawType === 'PT' || rawType === 'RECEIPT' || rawType === 'RECEIPTS';
  const isPendingTabQuery = rawType === 'PTC' || rawType === 'PENDING_RECEIPT' || rawType === 'PENDING_RECEIPTS';
  const filterType = rawType
    ? (isReceiptTabQuery
        ? VOUCHER_TYPES.RECEIPT
        : (isPendingTabQuery ? EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT : normalizeVoucherType(rawType)))
    : '';
  const filterScope = String(body?.voucherScope || '').trim().toLowerCase();
  const filterOpexGroup = String(body?.opexGroup || '').trim().toUpperCase();
  const filterCategory = String(body?.businessCategory || '').trim().toUpperCase();
  const filterCategory30Raw = body?.categoryFilter ?? body?.voucherCategory ?? body?.category30 ?? '';
  const isAllCategoryFilter = !filterCategory30Raw
    || String(filterCategory30Raw).trim().toUpperCase() === 'ALL'
    || foldVi(filterCategory30Raw) === 'tat ca';
  const effectiveCategoryFilterRaw = isAllCategoryFilter ? '' : String(filterCategory30Raw).trim();
  const effectiveDirectionTab = isReceiptTabQuery || filterType === VOUCHER_TYPES.RECEIPT
    ? 'PT'
    : (filterType === VOUCHER_TYPES.PAYMENT ? 'PC' : '');
  const filterBranchOffice = normalizeBranchOffice2027(body?.branchOffice || '');
  const rawAccountGroupFilter = String(body?.fundAccountGroup || body?.accountGroup || '').trim().toUpperCase();
  const filterVoucherPreset = String(body?.voucherFilter || '').trim().toLowerCase();
  const filterStatus = String(body?.status || '').trim().toLowerCase();
  const filterMonth = String(body?.month || '').trim().slice(0, 7);
  const includeClosures = body?.includeClosures === true;
  const canSeeActual = canActorSeeActualPaid(actor);
  const staffBranchByEmail = await loadStaffBranchByEmailMap(env, saToken, actor, fetcher);
  const scopeOpts = staffBranchByEmail ? { staffBranchByEmail } : {};

  let orderObj = null;
  if (filterOrderCode) {
    const orderSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, filterOrderCode, fetcher).catch(() => null);
    if (orderSnap?.data) {
      orderObj = { ...orderSnap.data, orderCode: orderSnap.data.orderCode || filterOrderCode };
      if (!canActorViewOrder(actor, orderObj, scopeOpts)) {
        return jsonResponse(
          { ok: false, error: 'FORBIDDEN', message: 'Ban khong co quyen xem chung tu cua don hang nay.' },
          403,
          corsHeaders
        );
      }
    }
  }

  const [listRes, closuresRows] = await Promise.all([
    listCollectionBounded(
      env,
      saToken,
      OPS_COLLECTIONS.VOUCHERS_CASH,
      { pageSize: 500, maxPages: 4, maxDocs: 2000 },
      fetcher
    ).then((docs) => ({ docs })).catch(() => ({ docs: [] })),
    includeClosures && canSeeActual
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.OPERATING_CLOSURES, { maxPages: 2, pageSize: 200, maxDocs: 400 }, fetcher).catch(() => [])
      : Promise.resolve([])
  ]);

  const vouchers = [];
  let pendingReceiptCount = 0;
  let totalPendingReceiptAmount = 0;
  let qrAutoReceiptCount = 0;
  let totalQrAutoReceiptAmount = 0;
  let receiptCount = 0;
  let paymentCount = 0;
  let adjustmentCount = 0;
  let fundTransferCount = 0;
  let totalReceiptAmount = 0;
  let totalPaymentAmount = 0;
  let totalFundTransferAmount = 0;
  let operatingExpenseTotal = 0;
  const operatingExpensesByGroup = {
    OPEX_SALARY: 0,
    OPEX_OFFICE: 0,
    OPEX_MARKETING: 0,
    OPEX_OTHER: 0
  };

  const excludeTestData = body?.excludeTestData === true;
  const testDataMode = String(body?.testDataMode || '').trim().toLowerCase();
  const canInspectTestMode = canManageTestDataFlagActor(actor);
  const includeBooking2026 = body?.includeBooking2026 === true;
  let booking2026Count = 0;
  let blockedOutflowPtcCount = 0;

  // Batch-load linked bank transactions for PTC / unverified receipt vouchers to detect miscreated outflow PTCs
  const linkedTxIdSet = new Set();
  for (const row of (listRes?.docs || [])) {
    const rd = row?.data;
    if (!rd) continue;
    const vNoUp = String(rd.voucherNo || row.id || '').toUpperCase();
    const rawVtCheck = normalizeVoucherType(rd.voucherType);
    if (
      vNoUp.startsWith('PTC')
      || rawVtCheck === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT
      || (rawVtCheck === VOUCHER_TYPES.RECEIPT && isPendingOrUnverifiedVoucher(rd, rawVtCheck))
    ) {
      const ltx = cleanOpsDocId(rd.linkedBankTxId || rd.bankTxId || '', 96);
      if (ltx) linkedTxIdSet.add(ltx);
    }
  }
  const linkedTxById = new Map();
  if (linkedTxIdSet.size > 0) {
    const txIds = Array.from(linkedTxIdSet).slice(0, 200);
    const txDocNames = txIds.map((id) => fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, id));
    const txSnaps = await fsBatchGetDocs(env, saToken, txDocNames, null, fetcher).catch(() => new Map());
    for (let i = 0; i < txIds.length; i += 1) {
      const snap = txSnaps.get(txDocNames[i]);
      if (snap?.exists && snap.data) {
        linkedTxById.set(txIds[i], snap.data);
      }
    }
  }

  for (const row of (listRes?.docs || [])) {
    const v = { ...(row.data || {}), voucherNo: String(row.data?.voucherNo || row.id || '') };
    if (isPaymentHubRecord(v)) continue;
    if (String(v.recordKind || '').trim().toLowerCase() === 'disbursement_proposal') continue;
    const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (vEnv !== targetEnv) continue;
    const isTestRec = isRecordTestData(v);
    if (testDataMode === 'only_test') {
      if (!canInspectTestMode || !isTestRec) continue;
    } else if (excludeTestData && isTestRec) {
      continue;
    }
    const isPure2026Voucher = String(v.status || '').trim().toLowerCase() === 'classified_booking_2026'
      || isPureBooking2026Record(v);
    if (isPure2026Voucher && !includeBooking2026) continue;
    const rawVt = normalizeVoucherType(v.voucherType);
    if (rawVt === 'DNC') continue;
    const vt = v.voucherNo.toUpperCase().startsWith('PTC')
      ? EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT
      : rawVt;
    const effectiveScope = v.voucherScope || (
      vt === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER
        ? 'fund_transfer'
        : (v.orderCode
          ? VOUCHER_SCOPES.ORDER_PAYMENT
          : (vt === VOUCHER_TYPES.PAYMENT ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt'))
    );
    const fundAccountGroup = resolveCanonicalFundAccountGroup(v.fundAccountGroup || v.accountGroup || '', v.paymentMethod || '');
    const pendingLike = isPendingOrUnverifiedVoucher(v, vt);
    const isOutsidePc = vt === VOUCHER_TYPES.PAYMENT && !String(v.orderCode || '').trim();
    const rawReason = String(v.reason || '').trim();
    const rawParty = String(v.partyName || '').trim();
    const rawSupplier = String(v.supplierName || '').trim();
    const rawReceiver = String(v.receiverName || '').trim();
    const normLegacyOutside = (txt) => {
      if (!isOutsidePc || !txt) return txt;
      const low = txt.toLowerCase();
      if (low === 'chi ngoài đơn' || low === 'chi ngoài đơn hàng' || low === 'chi ngoai don' || low === 'chi ngoai don hang') {
        return 'Chi nội bộ';
      }
      return txt;
    };
    if (isOutsidePc) {
      if (rawReason) v.reason = normLegacyOutside(rawReason);
      if (rawParty) v.partyName = normLegacyOutside(rawParty);
      if (rawSupplier) v.supplierName = normLegacyOutside(rawSupplier);
      if (rawReceiver) v.receiverName = normLegacyOutside(rawReceiver);
    }
    const normApprovalStatus = isOutsidePc
      ? (String(v.approvalStatus || '').trim().toLowerCase() || OUTSIDE_PC_APPROVAL_STATUSES.PENDING_APPROVAL)
      : String(v.approvalStatus || '').trim().toLowerCase();
    const normDisbursementStatus = isOutsidePc
      ? (String(v.disbursementStatus || '').trim().toLowerCase() || OUTSIDE_PC_DISBURSEMENT_STATUSES.UNPAID)
      : String(v.disbursementStatus || '').trim().toLowerCase();
    const normStatementDate = String(v.statementDate || '').trim();
    const rawCat30Norm = normalizeReconcile2027Category(
      v.category30 || v.category30Id || v.reconcileCategory30 || v.category30Label || v.categoryLabel || ''
    );
    const linkedTxId = cleanOpsDocId(v.linkedBankTxId || v.bankTxId || '', 96);
    const linkedTxDoc = linkedTxId ? (linkedTxById.get(linkedTxId) || null) : null;
    const isOutflowTaintedReceipt = (
      vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT
      || vt === VOUCHER_TYPES.RECEIPT
    ) && (isOutflowVoucherOrTxRecord(v) || isOutflowVoucherOrTxRecord(linkedTxDoc));
    const enriched = {
      ...v,
      voucherType: vt,
      direction: isOutflowTaintedReceipt
        ? 'OUT'
        : (v.direction || (vt === VOUCHER_TYPES.PAYMENT ? 'OUT' : (vt === VOUCHER_TYPES.RECEIPT || vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT ? 'IN' : ''))),
      ...(isOutflowTaintedReceipt ? {
        outflowBlockedAsReceipt: true,
        outflowBlockCode: 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT',
        canConfirmAsReceipt: false
      } : {}),
      ...(rawCat30Norm ? {
        category30: rawCat30Norm.id,
        category30Id: rawCat30Norm.id,
        category30Label: rawCat30Norm.label
      } : {}),
      voucherScope: effectiveScope,
      fundAccountGroup,
      paymentMethodLabel: formatPaymentMethodVi(v.paymentMethod || '', fundAccountGroup, v.bankAccount || ''),
      qrEligibleAccountGroup: isQrEligibleAccountGroup(fundAccountGroup),
      exportablePdf: isOutflowTaintedReceipt ? false : computeVoucherExportablePdf({ ...v, voucherType: vt }),
      statementDate: normStatementDate,
      statementDateLabel: normStatementDate || OUTSIDE_VOUCHER_STATUS_LABELS.waiting_statement,
      ...(isOutsidePc ? {
        isOutsideOrderVoucher: true,
        approvalStatus: normApprovalStatus,
        approvalStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS[normApprovalStatus] || normApprovalStatus,
        disbursementStatus: normDisbursementStatus,
        disbursementStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS[normDisbursementStatus] || normDisbursementStatus
      } : {})
    };

    // Backdoor #2 guard: completely strip PC, CQ, COST_ADJUST, operating_expense for Sales
    if (!canSeeActual && isPaymentSensitiveVoucher(enriched)) continue;
    if (isOutflowTaintedReceipt) {
      blockedOutflowPtcCount += 1;
      // Never show outflow-tainted PTC / receipt in PTC or PT tab queries (statement totals remain 100% preserved)
      if (
        isPendingTabQuery
        || isReceiptTabQuery
        || filterType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT
        || filterType === VOUCHER_TYPES.RECEIPT
        || filterVoucherPreset === 'pending_ptc'
      ) {
        continue;
      }
    }

    if (filterOrderCode && String(enriched.orderCode || '').toUpperCase() !== filterOrderCode) continue;
    // The 20 #14 P0.2: HARD SEPARATION of PTC & pending/pending_verify/unverified from PT (Phiếu thu) tab
    if (isReceiptTabQuery || filterType === VOUCHER_TYPES.RECEIPT) {
      if (vt !== VOUCHER_TYPES.RECEIPT || pendingLike) continue;
    } else if (isPendingTabQuery || filterType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) {
      const stLower = String(enriched.status || 'pending').trim().toLowerCase();
      const isPendingReceiptRow = vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT
        || (vt === VOUCHER_TYPES.RECEIPT && pendingLike);
      if (!isPendingReceiptRow) continue;
      if (filterStatus && stLower !== filterStatus) continue;
    } else if (filterType && vt !== filterType) {
      continue;
    }
    if (filterVoucherPreset === 'qr_auto_receipt' && !(vt === VOUCHER_TYPES.RECEIPT && !pendingLike && isQrAutoReceiptVoucher(enriched))) continue;
    if (filterVoucherPreset === 'pending_ptc' && !((vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || (vt === VOUCHER_TYPES.RECEIPT && pendingLike)) && PENDING_RECEIPT_STATUSES.has(String(enriched.status || 'pending').toLowerCase()))) continue;
    if (filterScope && effectiveScope !== filterScope) continue;
    if (filterOpexGroup && String(enriched.opexGroup || '').toUpperCase() !== filterOpexGroup) continue;
    if (filterCategory && String(enriched.businessCategory || '').toUpperCase() !== filterCategory) continue;
    if (effectiveCategoryFilterRaw && !matchesVoucherCategoryFilter(enriched, effectiveCategoryFilterRaw, effectiveDirectionTab)) continue;
    if (filterBranchOffice && normalizeBranchOffice2027(enriched.branchOffice || enriched.branch || '') !== filterBranchOffice) continue;
    if (rawAccountGroupFilter && !matchesAccountGroupFilter(enriched, rawAccountGroupFilter)) continue;
    if (filterStatus && String(enriched.status || 'active').toLowerCase() !== filterStatus) continue;
    if (filterMonth) {
      const vDate = normalizeIsoDate(enriched.voucherDate || enriched.createdAt || '', '');
      if (!vDate || !vDate.startsWith(filterMonth)) continue;
    }
    if (!filterOrderCode && !canActorViewVoucher(actor, enriched, scopeOpts)) continue;

    vouchers.push(enriched);
    if (enriched.status !== 'voided') {
      const isPure2026Enriched = String(enriched.status || '').trim().toLowerCase() === 'classified_booking_2026'
        || isPureBooking2026Record(enriched);
      if (isPure2026Enriched) {
        booking2026Count += 1;
        continue;
      }
      const rawAmt = Math.max(0, Math.round(Number(enriched.amount) || 0));
      const amt = Math.max(0, rawAmt - getBooking2026SliceVnd(enriched, rawAmt));
      if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || (vt === VOUCHER_TYPES.RECEIPT && pendingLike)) {
        if (!isOutflowTaintedReceipt && PENDING_RECEIPT_STATUSES.has(String(enriched.status || 'pending').toLowerCase())) {
          pendingReceiptCount += 1;
          totalPendingReceiptAmount += amt;
        }
      } else if (vt === VOUCHER_TYPES.RECEIPT) {
        if (!isOutflowTaintedReceipt) {
          receiptCount += 1;
          totalReceiptAmount += amt;
          if (isQrAutoReceiptVoucher(enriched)) {
            qrAutoReceiptCount += 1;
            totalQrAutoReceiptAmount += amt;
          }
        }
      } else if (vt === VOUCHER_TYPES.PAYMENT && canSeeActual) {
        paymentCount += 1;
        totalPaymentAmount += amt;
        if (effectiveScope === VOUCHER_SCOPES.OPERATING_EXPENSE && !enriched.orderCode) {
          const grp = OPEX_GROUP_LABELS[enriched.opexGroup] ? enriched.opexGroup : OPEX_GROUPS.OTHER;
          operatingExpensesByGroup[grp] += amt;
          operatingExpenseTotal += amt;
        }
      } else if (vt === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER && canSeeActual) {
        fundTransferCount += 1;
        totalFundTransferAmount += amt;
      } else if (vt === VOUCHER_TYPES.ADJUSTMENT) {
        adjustmentCount += 1;
      }
    }
  }

  vouchers.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const closures = [];
  if (includeClosures && canSeeActual) {
    for (const cRow of closuresRows) {
      const cd = cRow?.data || {};
      const cEnv = cd.dataEnv === 'live' ? 'live' : 'pilot';
      if (cEnv !== targetEnv) continue;
      closures.push({ closureId: cd.closureId || cRow.id, ...cd });
    }
    closures.sort((a, b) => String(b.closedAt || b.periodKey || '').localeCompare(String(a.closedAt || a.periodKey || '')));
  }

  const summary = {
    totalCount: vouchers.length,
    booking2026Count,
    blockedOutflowPtcCount,
    pendingReceiptCount,
    totalPendingReceiptAmount,
    qrAutoReceiptCount,
    totalQrAutoReceiptAmount,
    receiptCount,
    adjustmentCount,
    totalReceiptAmount
  };
  if (canSeeActual) {
    summary.paymentCount = paymentCount;
    summary.totalPaymentAmount = totalPaymentAmount;
    summary.fundTransferCount = fundTransferCount;
    summary.totalFundTransferAmount = totalFundTransferAmount;
    summary.operatingExpenseTotal = operatingExpenseTotal;
    summary.operatingExpensesByGroup = operatingExpensesByGroup;
  }

  return jsonResponse(deepStripForAccountingSubrole({
    ok: true,
    dataEnv: targetEnv,
    canMutateVouchers: canActorMutateVouchers(actor),
    canCreateOutsideVoucher: canActorCreateOutsideVoucher(actor, { dataEnv: targetEnv }),
    canApprovePaymentVoucher: canActorApproveOutsidePaymentVoucher(actor),
    canDisburseApprovedPayment: canActorDisburseApprovedPc(actor),
    canSeeActualPaid: canSeeActual,
    vouchers,
    closures,
    order: toOrderFinanceSnapshot(orderObj, actor),
    summary
  }, actor), 200, corsHeaders);
}

async function handleCreateVoucher(env, saToken, actor, config, body, fetcher, corsHeaders, waitUntil = null) {
  const raw = (body?.voucher && typeof body.voucher === 'object') ? body.voucher : (body || {});
  const creatorDataEnv = raw.dataEnv === 'live'
    ? 'live'
    : (raw.dataEnv === 'pilot'
      ? 'pilot'
      : (body?.dataEnv === 'live' ? 'live' : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv)));
  const creatorDeny = assertOutsideVoucherCreator(actor, corsHeaders, { dataEnv: creatorDataEnv });
  if (creatorDeny) return creatorDeny;
  const rawTypeStr = String(raw.voucherType || raw.type || '').trim().toUpperCase();
  const voucherType = normalizeVoucherType(rawTypeStr);
  if (!voucherType || voucherType === 'DNC') {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_VOUCHER_TYPE',
        message: voucherType === 'DNC'
          ? 'Đề nghị chi (DNC) phải lập qua action save_disbursement_proposal trên ops_disbursement_proposals.'
          : 'Loại chứng từ không hợp lệ (chỉ chấp nhận PT, PTC, PC).'
      },
      400,
      corsHeaders
    );
  }
  if (voucherType === VOUCHER_TYPES.ADJUSTMENT) {
    return jsonResponse(
      { ok: false, error: 'INVALID_VOUCHER_TYPE', message: 'Phieu dieu chinh (ADJ) phai lap qua action create_adjustment.' },
      400,
      corsHeaders
    );
  }
  if (voucherType === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER) {
    return jsonResponse(
      { ok: false, error: 'INVALID_VOUCHER_TYPE', message: 'Phieu chuyen quy (CQ) phai lap qua action create_fund_transfer.' },
      400,
      corsHeaders
    );
  }

  const amount = Math.round(Number(raw.amount) || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return jsonResponse(
      { ok: false, error: 'INVALID_AMOUNT', message: 'So tien lap phieu phai lon hon 0.' },
      400,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(raw.orderCode || body?.orderCode || '').toUpperCase();
  const rawScope = String(raw.voucherScope || body?.voucherScope || '').trim().toLowerCase();
  const rawOpexGroup = String(raw.opexGroup || body?.opexGroup || '').trim().toUpperCase();
  const rawCategory = String(raw.businessCategory || body?.businessCategory || '').trim().toUpperCase();
  const rawCategory30Input = raw.category30 !== undefined ? raw.category30 : (body?.category30 !== undefined ? body.category30 : '');
  if (
    (hasBooking2026RequestFlag(raw) || hasBooking2026RequestFlag(body))
    && (Boolean(orderCode) || hasReserveFundTie(raw) || hasReserveFundTie(body))
  ) {
    return jsonResponse(
      {
        ok: false,
        error: 'BOOKING_2026_NO_2027_VOUCHER_OR_RESERVE',
        message: 'Không được tạo phiếu PT/PC/PTC 2027 gắn mã đơn hàng 2027 hoặc Quỹ dự phòng (QUY_DU_PHONG) cho giao dịch Booking 2026.'
      },
      400,
      corsHeaders
    );
  }
  const voucherDirection = voucherType === VOUCHER_TYPES.PAYMENT ? 'OUT' : 'IN';
  if (
    (voucherType === VOUCHER_TYPES.RECEIPT || voucherType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT)
    && (isOutflowVoucherOrTxRecord(raw) || isOutflowVoucherOrTxRecord(body))
  ) {
    return jsonResponse(
      {
        ok: false,
        error: 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT',
        message: 'Giao dịch chiều CHI (OUT / cột Chi) tuyệt đối không được lập Phiếu thu (PT) hoặc Phiếu thu chờ (PTC).'
      },
      409,
      corsHeaders
    );
  }
  let category30 = '';
  let category30Label = '';
  let category30Meta = null;
  if (rawCategory30Input !== '' && rawCategory30Input !== null && rawCategory30Input !== undefined) {
    const catValidation = validateReconcile2027CategoryDirection(rawCategory30Input, voucherDirection);
    if (!catValidation.ok) {
      return jsonResponse(
        {
          ok: false,
          error: catValidation.errorCode || 'INVALID_RECONCILE_2027_CATEGORY',
          direction: voucherDirection,
          message: catValidation.errorCode === 'CATEGORY_DIRECTION_MISMATCH'
            ? `Mục thu/chi "${catValidation.category?.label || rawCategory30Input}" không hợp lệ cho chiều ${voucherDirection === 'IN' ? 'Thu (IN)' : 'Chi (OUT)'}.`
            : `Mục thu/chi 2027 "${String(rawCategory30Input)}" không nằm trong danh mục 30 mục chuẩn.`
        },
        400,
        corsHeaders
      );
    }
    category30 = catValidation.category.id;
    category30Label = catValidation.category.label;
    category30Meta = catValidation.category;
  }

  const rawMethod = String(raw.paymentMethod || 'bank_transfer').trim().toLowerCase();
  const paymentMethod = VALID_PAYMENT_METHODS.has(rawMethod) ? rawMethod : 'bank_transfer';

  const disbursementMethod = voucherType === VOUCHER_TYPES.PAYMENT
    ? normalizeDisbursementMethod(raw.disbursementMethod ?? body?.disbursementMethod ?? '')
    : '';
  const isSupplierFundDisbursement = voucherType === VOUCHER_TYPES.PAYMENT
    && disbursementMethod === PAYMENT_DISBURSEMENT_METHODS.SUPPLIER_FUND;
  const isSupplierVoucherDisbursement = voucherType === VOUCHER_TYPES.PAYMENT
    && disbursementMethod === PAYMENT_DISBURSEMENT_METHODS.SUPPLIER_VOUCHER;
  const isNonCashOffsetDisbursement = isSupplierFundDisbursement || isSupplierVoucherDisbursement;

  const supplierFundId = cleanOpsDocId(raw.supplierFundId || body?.supplierFundId || raw.fundAccountId || body?.fundAccountId || '', 96);
  const supplierVoucherKey = cleanOpsDocId(raw.supplierVoucherKey || body?.supplierVoucherKey || raw.voucherKey || body?.voucherKey || '', 128);

  if (isSupplierVoucherDisbursement && !supplierVoucherKey) {
    return jsonResponse(
      {
        ok: false,
        error: 'SUPPLIER_VOUCHER_REQUIRED',
        message: 'Bắt buộc chọn mã Voucher NCC hợp lệ (supplierVoucherKey) khi lập phiếu chi theo phương thức Voucher NCC.'
      },
      400,
      corsHeaders
    );
  }

  const explicitAccountGroupRaw = raw.fundAccountGroup || raw.accountGroup || body?.fundAccountGroup || body?.accountGroup || '';
  const defaultOffsetRaw = isNonCashOffsetDisbursement
    ? OPS_SUPPLIER_FUND_OFFSET_GROUP.key
    : ((!explicitAccountGroupRaw && category30Meta?.isOffset) ? OPS_SUPPLIER_FUND_OFFSET_GROUP.key : explicitAccountGroupRaw);
  const accountGroup = isNonCashOffsetDisbursement
    ? (ACCOUNT_GROUPS.SUPPLIER_FUND_OFFSET || OPS_SUPPLIER_FUND_OFFSET_GROUP.key)
    : resolveDefaultAccountGroup(defaultOffsetRaw, paymentMethod);
  const fundAccountGroup = isNonCashOffsetDisbursement
    ? OPS_SUPPLIER_FUND_OFFSET_GROUP.key
    : resolveCanonicalFundAccountGroup(defaultOffsetRaw || accountGroup, paymentMethod);
  const isSupplierFundOffset = Boolean(
    isNonCashOffsetDisbursement
    || fundAccountGroup === OPS_SUPPLIER_FUND_OFFSET_GROUP.key
    || accountGroup === ACCOUNT_GROUPS.SUPPLIER_FUND_OFFSET
    || accountGroup === OPS_SUPPLIER_FUND_OFFSET_GROUP.key
  );
  const voucherAccountingImpact = isSupplierFundOffset ? 'NON_CASH_OFFSET' : ACCOUNTING_IMPACTS.CASH_ONLY;
  const voucherCreatesBankStatement = !isSupplierFundOffset;
  const voucherCreatesBankCashflow = !isSupplierFundOffset;

  if (
    (raw.isVerifiedDynamicQr === true || raw.qrChannel === true || String(raw.sourceTag || '').trim().toUpperCase() === 'QR_AUTO_RECEIPT')
    && !isQrEligibleAccountGroup(fundAccountGroup)
  ) {
    return jsonResponse(
      {
        ok: false,
        error: 'QR_REQUIRES_COMPANY_BANK',
        message: 'Giao dịch QR / CTV chỉ được phép sử dụng nguồn tiền TK Công ty (COMPANY_BANK).'
      },
      400,
      corsHeaders
    );
  }

  const rawAllocPeriods = raw.allocationPeriods !== undefined
    ? raw.allocationPeriods
    : body?.allocationPeriods;
  let allocationPeriods = 1;
  if (rawAllocPeriods !== undefined && rawAllocPeriods !== null && String(rawAllocPeriods).trim() !== '') {
    const parsedPeriods = Number(rawAllocPeriods);
    if (!Number.isInteger(parsedPeriods) || parsedPeriods < 1 || parsedPeriods > 60) {
      return jsonResponse(
        {
          ok: false,
          error: 'INVALID_ALLOCATION_PERIODS',
          message: 'Số kỳ phân bổ (allocationPeriods) phải là số nguyên từ 1 đến 60 tháng.'
        },
        400,
        corsHeaders
      );
    }
    allocationPeriods = parsedPeriods;
  }

  const fundLabel = sanitizeOpsText(raw.fundLabel || raw.statusColumnLabel || body?.fundLabel || '', 120);
  const supplierCode = cleanOpsDocId(raw.supplierCode || body?.supplierCode || '', 24).toUpperCase();
  const bankTxId = cleanOpsDocId(raw.bankTxId || raw.linkedTxId || body?.bankTxId || body?.linkedTxId || '', 96);
  const linkedBankTxIdRaw = cleanOpsDocId(raw.linkedBankTxId || body?.linkedBankTxId || '', 96);
  const reconcileTxIdRaw = cleanOpsDocId(raw.reconcileTxId || body?.reconcileTxId || '', 96);
  const reconcileIdemKeyRaw = cleanOpsDocId(raw.reconcileIdemKey || body?.reconcileIdemKey || '', 128);
  const sourcePtcVoucherNoRaw = cleanOpsDocId(raw.sourcePtcVoucherNo || body?.sourcePtcVoucherNo || '', 64);
  const requireBankProof = body?.requireBankProof === true || raw.requireBankProof === true;
  const pmLower = String(paymentMethod || '').trim().toLowerCase();
  const isCashPaymentMethod = pmLower === 'cash' || pmLower === 'tien_mat';
  const sourceTagUpper = String(raw.sourceTag || body?.sourceTag || '').trim().toUpperCase();
  const isQrVerifiedReceipt = raw.isVerifiedDynamicQr === true || sourceTagUpper === 'QR_AUTO_RECEIPT';
  const hasBankProofForPt = Boolean(
    bankTxId
    || linkedBankTxIdRaw
    || reconcileTxIdRaw
    || reconcileIdemKeyRaw
    || sourcePtcVoucherNoRaw
    || isQrVerifiedReceipt
  );

  // v6.8.41 (T22-M01A): 2-layer lock for official PT creation from UI (requireBankProof: true)
  if (voucherType === VOUCHER_TYPES.RECEIPT && requireBankProof && !isCashPaymentMethod && !hasBankProofForPt) {
    return jsonResponse(
      {
        ok: false,
        error: 'BANK_TX_ID_REQUIRED_FOR_PT',
        message: 'Lập Phiếu thu (PT) chuyển khoản bắt buộc phải có giao dịch sao kê đã xác nhận (bankTxId). Vui lòng lập Phiếu thu chờ (PTC) nếu tiền chưa vào sao kê.'
      },
      400,
      corsHeaders
    );
  }

  const rawApprovalLower = String(raw.approvalStatus || body?.approvalStatus || '').trim().toLowerCase();
  const isCashApprovedReceipt = voucherType === VOUCHER_TYPES.RECEIPT
    && isCashPaymentMethod
    && Boolean(
      ['approved', 'confirmed'].includes(rawApprovalLower)
      || actor?.isStrictAccountant === true
      || actor?.isAccountant === true
      || actor?.isSuperAdmin === true
    );
  const isVerifiedReceiptCreate = voucherType === VOUCHER_TYPES.RECEIPT
    ? Boolean(hasBankProofForPt || isCashApprovedReceipt || raw.isVerified === true)
    : !((voucherType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT));

  const isPendingReceipt = voucherType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT;
  const isOpexCategory = Boolean(OPEX_GROUP_LABELS[rawCategory] || (category30Meta && category30Meta.opexGroup));
  const isCustomerRefund = voucherType === VOUCHER_TYPES.PAYMENT && (
    rawCategory === BUSINESS_CATEGORIES.CUSTOMER_REFUND || category30 === 'HOAN_TIEN_KHACH'
  );

  const isOfficeIncomeCat = Boolean(
    category30Meta
    && (
      category30Meta.isOfficeIncome === true
      || category30Meta.businessCategory === BUSINESS_CATEGORIES.OFFICE_INCOME
      || Boolean(category30Meta.officeBranchCode)
    )
  );
  const officeBranchCode = isOfficeIncomeCat
    ? String(category30Meta?.officeBranchCode || raw.officeBranchCode || body?.officeBranchCode || '').trim().toUpperCase()
    : String(raw.officeBranchCode || body?.officeBranchCode || '').trim().toUpperCase();

  let voucherScope = VOUCHER_SCOPES.ORDER_PAYMENT;
  let opexGroup = '';
  let businessCategory = '';

  if (voucherType === VOUCHER_TYPES.PAYMENT) {
    if (rawScope === VOUCHER_SCOPES.OPERATING_EXPENSE || (isOpexCategory && !orderCode && !rawScope)) {
      if (orderCode) {
        return jsonResponse(
          {
            ok: false,
            error: 'OPEX_MUST_NOT_LINK_ORDER',
            message: 'Phieu chi phi van hanh (operating_expense) khong duoc gan ma don hang de tranh cong trung chi phi NCC.'
          },
          400,
          corsHeaders
        );
      }
      const chosenOpex = rawOpexGroup || (OPEX_GROUP_LABELS[rawCategory] ? rawCategory : (category30Meta?.opexGroup || OPEX_GROUPS.OTHER));
      if (chosenOpex && !OPEX_GROUP_LABELS[chosenOpex]) {
        return jsonResponse(
          {
            ok: false,
            error: 'INVALID_OPEX_GROUP',
            message: 'Nhom chi phi van hanh phai la OPEX_SALARY, OPEX_OFFICE, OPEX_MARKETING hoac OPEX_OTHER.'
          },
          400,
          corsHeaders
        );
      }
      voucherScope = VOUCHER_SCOPES.OPERATING_EXPENSE;
      opexGroup = OPEX_GROUP_LABELS[chosenOpex] ? chosenOpex : OPEX_GROUPS.OTHER;
      businessCategory = opexGroup;
    } else if (rawCategory === BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE && !orderCode) {
      voucherScope = 'fund_advance';
      businessCategory = BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE;
    } else if (rawScope && rawScope !== VOUCHER_SCOPES.ORDER_PAYMENT && rawScope !== 'fund_advance') {
      return jsonResponse(
        {
          ok: false,
          error: 'INVALID_VOUCHER_SCOPE',
          message: 'voucherScope phai la order_payment, operating_expense hoac fund_advance.'
        },
        400,
        corsHeaders
      );
    } else {
      voucherScope = rawScope || VOUCHER_SCOPES.ORDER_PAYMENT;
      businessCategory = normalizeBusinessCategory(
        rawCategory || (category30Meta?.legacyBusinessCategory || ''),
        isCustomerRefund ? BUSINESS_CATEGORIES.CUSTOMER_REFUND : BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT
      );
    }
  } else {
    voucherScope = orderCode ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt';
    if (isOfficeIncomeCat || rawCategory === BUSINESS_CATEGORIES.OFFICE_INCOME) {
      businessCategory = BUSINESS_CATEGORIES.OFFICE_INCOME;
    } else {
      businessCategory = normalizeBusinessCategory(
        rawCategory || (category30Meta?.businessCategory || category30Meta?.legacyBusinessCategory || ''),
        orderCode ? BUSINESS_CATEGORIES.ORDER_RECEIPT : BUSINESS_CATEGORIES.OTHER_INCOME
      );
    }
  }

  const nowIso = new Date().toISOString();
  const voucherDate = normalizeIsoDate(raw.voucherDate, nowIso);
  const paymentDate = normalizeIsoDate(raw.paymentDate || body?.paymentDate || voucherDate, nowIso);
  const benefitMonth = normalizeMonthYm(raw.benefitMonth || body?.benefitMonth, voucherDate.slice(0, 7));
  const allocationStartMonth = normalizeMonthYm(raw.allocationStartMonth || body?.allocationStartMonth || benefitMonth, voucherDate.slice(0, 7));
  const allocationSchedule = allocationPeriods > 1 ? buildAllocationSchedule(amount, allocationPeriods, allocationStartMonth) : [];
  const allocationMonthlyAmount = allocationPeriods > 1 ? Math.round(amount / allocationPeriods) : amount;
  // v6.10.7 (T25-M04): Server ALWAYS enforces pending_approval + unpaid + statementDate='' for outside-order PC vouchers (never trusts client approvalStatus)
  const isOutsidePaymentVoucher = voucherType === VOUCHER_TYPES.PAYMENT && !orderCode;
  const isOutsideReceiptVoucher = voucherType === VOUCHER_TYPES.RECEIPT && !orderCode;
  const rawApprovalStatus = String(raw.approvalStatus || body?.approvalStatus || '').trim().toLowerCase();
  const approvalStatus = isOutsidePaymentVoucher
    ? OUTSIDE_PC_APPROVAL_STATUSES.PENDING_APPROVAL
    : (VALID_APPROVAL_STATUSES.has(rawApprovalStatus)
      ? rawApprovalStatus
      : (isPendingReceipt ? 'pending_approval' : 'approved'));
  const disbursementStatus = isOutsidePaymentVoucher
    ? OUTSIDE_PC_DISBURSEMENT_STATUSES.UNPAID
    : '';
  const partyName = sanitizeOpsText(
    raw.partyName || (voucherType === VOUCHER_TYPES.PAYMENT ? raw.receiverName : raw.payerName) || raw.recipientName || raw.counterpartyName || '',
    160
  );
  const recipientName = sanitizeOpsText(
    raw.recipientName || body?.recipientName || (voucherType === VOUCHER_TYPES.PAYMENT ? (raw.receiverName || partyName) : partyName) || '',
    160
  );
  const explicitBranchOffice = normalizeBranchOffice2027(raw.branchOffice || body?.branchOffice || raw.officeCode || body?.officeCode || raw.branch || '');
  const reason = sanitizeOpsText(raw.reason || raw.description || '', 500);
  const bankAccount = sanitizeOpsText(raw.bankAccount || '', 160);
  const expenseCategory = sanitizeOpsText(raw.expenseCategory || category30Label || (opexGroup ? OPEX_GROUP_LABELS[opexGroup] : ''), 120);
  const note = sanitizeOpsText(raw.note || '', 500);
  const clientRequestId = sanitizeOpsText(
    raw.clientRequestId || body?.clientRequestId || raw.idempotencyKey || body?.idempotencyKey || '',
    120
  );
  const confirmOverpayment = raw.confirmOverpayment === true || body?.confirmOverpayment === true;
  const confirmIndependentInstallment = raw.confirmIndependentInstallment === true || body?.confirmIndependentInstallment === true;
  const independentInstallmentReason = sanitizeOpsText(
    raw.independentInstallmentReason || body?.independentInstallmentReason || raw.reason || body?.reason || '',
    400
  );

  // PTC NEVER mutates order cash; PT/PC linked to an order (order_payment) and CUSTOMER_REFUND apply to order cash by default unless explicitly opted out
  const explicitOptOut = raw.applyToOrderCash === false || body?.applyToOrderCash === false;
  const requestedApplyCash = !isPendingReceipt && !explicitOptOut && (
    raw.applyToOrderCash === true
    || body?.applyToOrderCash === true
    || Boolean(orderCode && voucherScope === VOUCHER_SCOPES.ORDER_PAYMENT)
    || isCustomerRefund
  );
  const applyToOrderCash = Boolean(requestedApplyCash && orderCode && voucherScope !== VOUCHER_SCOPES.OPERATING_EXPENSE);

  // Lazy Pre-flight Hydration (Pilot Bug B): collect any legacy pending PTCs for this order (even without bankTxId or activePendingPtcNos)
  const preflightEnvGuess = raw.dataEnv === 'live' ? 'live' : (raw.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const preflightPtcs = (!isPendingReceipt && voucherType === VOUCHER_TYPES.RECEIPT && orderCode)
    ? await preflightQueryPendingPtcsForOrder(env, saToken, orderCode, preflightEnvGuess, fetcher)
    : [];

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    let order = null;
    const txCheckId = bankTxId || linkedBankTxIdRaw || reconcileTxIdRaw || '';
    const preReadNames = [];
    if (orderCode) preReadNames.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode));
    if (txCheckId && (voucherType === VOUCHER_TYPES.RECEIPT || voucherType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT)) {
      preReadNames.push(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, txCheckId));
    }
    const preMap = preReadNames.length ? await tx.batchGet(preReadNames) : new Map();
    if (txCheckId && (voucherType === VOUCHER_TYPES.RECEIPT || voucherType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT)) {
      const linkedTxSnap = preMap.get(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, txCheckId));
      if (linkedTxSnap?.exists && linkedTxSnap.data && isOutflowVoucherOrTxRecord(linkedTxSnap.data)) {
        throw Object.assign(
          new Error('Giao dịch sao kê chiều CHI (OUT) không được lập Phiếu thu (PT) hoặc Phiếu thu chờ (PTC).'),
          { status: 409, code: 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT' }
        );
      }
    }
    if (orderCode) {
      const ordDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const ordSnap = preMap.get(ordDocName);
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
    }

    const dataEnv = order
      ? (order.dataEnv === 'live' ? 'live' : 'pilot')
      : (raw.dataEnv === 'live' ? 'live' : (raw.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv));

    // Layer 1 Idempotency BEFORE checking locks/overpayment or incrementing counter
    const idemKeyId = clientRequestId ? `vreq_${dataEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'create_voucher',
          dataEnv,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snapPayload = null;
      try {
        snapPayload = JSON.parse(idem.record?.responseSnapshotJson || 'null');
      } catch {}
      return {
        idempotentReplay: true,
        voucherNo: snapPayload?.voucherNo || '',
        voucher: snapPayload?.voucher || null,
        orderSnapshot: snapPayload?.order || null,
        order,
        fundLedgerEntry: snapPayload?.fundLedgerEntry || null,
        carryForward: snapPayload?.carryForwardAdjustment || null
      };
    }

    if (order) {
      enforceOrderNotLocked(order);
    }

    // Hybrid Lock + Lazy Pre-flight Hydration (Pilot Bug B): prevent duplicate PT when matching pending PTC exists
    let hydratedActivePendingPtcNos = null;
    let coexistingPendingPtcNos = [];
    if (!isPendingReceipt && voucherType === VOUCHER_TYPES.RECEIPT && order) {
      const preHydration = buildOrderActivePtcHydration(order, preflightPtcs);
      let authoritativePtcDocs = preHydration.activeRecords;
      if (preHydration.activePendingPtcNos.length > 0) {
        const ptcDocNames = preHydration.activePendingPtcNos.map((no) => fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, no));
        const ptcSnapMap = await tx.batchGet(ptcDocNames);
        const freshDocs = [];
        for (const no of preHydration.activePendingPtcNos) {
          const snap = ptcSnapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, no));
          if (snap?.exists && snap.data) {
            const rawSt = String(snap.data.status || 'pending').trim().toLowerCase();
            const normSt = rawSt === 'approved' ? 'converted' : rawSt;
            freshDocs.push({ ...snap.data, voucherNo: snap.data.voucherNo || no, status: normSt });
          } else {
            freshDocs.push({ voucherNo: no, voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT, status: 'deleted' });
          }
        }
        const postHydration = buildOrderActivePtcHydration(order, freshDocs);
        hydratedActivePendingPtcNos = postHydration.activePendingPtcNos;
        authoritativePtcDocs = postHydration.activeRecords;
      } else {
        hydratedActivePendingPtcNos = [];
      }

      const matchingPendingPtcs = authoritativePtcDocs.filter((p) => {
        const pEnv = p.dataEnv === 'live' ? 'live' : 'pilot';
        if (pEnv !== dataEnv) return false;
        const st = String(p.status || 'pending').trim().toLowerCase();
        if (st !== 'pending') return false;
        const pendingAmt = p.remainingAmount !== undefined && p.remainingAmount !== null
          ? Math.max(0, Math.round(Number(p.remainingAmount) || 0))
          : Math.max(0, Math.round(Number(p.amount) || 0));
        return pendingAmt === amount;
      });

      if (matchingPendingPtcs.length > 0) {
        coexistingPendingPtcNos = matchingPendingPtcs
          .map((p) => String(p.voucherNo || '').trim().toUpperCase())
          .filter(Boolean);
        const allowIndependent = confirmIndependentInstallment === true && independentInstallmentReason.length >= 3;
        if (!allowIndependent) {
          throw Object.assign(
            new Error(
              confirmIndependentInstallment === true
                ? `Cần nhập lý do rõ ràng (>= 3 ký tự) khi xác nhận thu độc lập đợt 2 trùng số tiền với PTC (${coexistingPendingPtcNos.join(', ')}).`
                : `Đơn ${order.orderCode} đang có Phiếu thu chờ (${coexistingPendingPtcNos.join(', ')}) cùng số tiền ${amount}đ. Vui lòng chuyển đổi từ PTC thay vì lập PT mới để tránh cấp đúp, hoặc xác nhận thu độc lập đợt 2 kèm lý do.`
            ),
            {
              status: 409,
              code: 'PENDING_PTC_DUPLICATE_GUARD',
              payload: {
                orderCode: order.orderCode,
                requestedAmount: amount,
                pendingPtcNos: coexistingPendingPtcNos,
                allActivePendingPtcNos: hydratedActivePendingPtcNos,
                pendingPtcs: matchingPendingPtcs.map((p) => ({
                  voucherNo: String(p.voucherNo || '').trim().toUpperCase(),
                  amount: Math.max(0, Math.round(Number(p.amount) || 0)),
                  remainingAmount: p.remainingAmount !== undefined && p.remainingAmount !== null
                    ? Math.max(0, Math.round(Number(p.remainingAmount) || 0))
                    : Math.max(0, Math.round(Number(p.amount) || 0)),
                  voucherDate: String(p.voucherDate || p.txDate || ''),
                  bankTxId: String(p.bankTxId || p.linkedBankTxId || ''),
                  status: String(p.status || 'pending'),
                  exportablePdf: false
                })),
                requiresIndependentConfirmation: true
              }
            }
          );
        }
      }
    }

    // Tier-2 Overpayment guard when Accountant manually creates PT exceeding remainingReceivable
    if (!isPendingReceipt && voucherType === VOUCHER_TYPES.RECEIPT && applyToOrderCash && order) {
      const trBefore = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const arBefore = Math.max(0, Math.round(Number(order.actualReceived) || 0));
      const refPaidBefore = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const netBefore = Math.max(0, arBefore - refPaidBefore);
      const remainingBefore = Math.max(0, trBefore - netBefore);
      if (amount > remainingBefore && !confirmOverpayment) {
        throw Object.assign(
          new Error(`Số tiền thu (${amount}) vượt quá Còn phải thu (${remainingBefore}). Cần xác nhận thu thừa trước khi lập phiếu.`),
          {
            status: 409,
            code: 'OVERPAYMENT_CONFIRMATION_REQUIRED',
            payload: {
              orderCode: order.orderCode,
              remainingReceivable: remainingBefore,
              requestedAmount: amount,
              excessAmount: amount - remainingBefore
            }
          }
        );
      }
    }

    let linkedBankTx = null;
    const txIdsToCheck = Array.from(new Set([bankTxId, linkedBankTxIdRaw].filter(Boolean)));
    if (txIdsToCheck.length > 0) {
      const btNames = txIdsToCheck.map((id) => fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, id));
      const btMap = await tx.batchGet(btNames);
      for (const checkId of txIdsToCheck) {
        const btSnap = btMap.get(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, checkId));
        if (!btSnap?.exists || !btSnap.data) continue;
        if (
          String(btSnap.data.status || '').trim().toLowerCase() === 'classified_booking_2026'
          || isPureBooking2026Record(btSnap.data)
        ) {
          throw Object.assign(
            new Error(`Giao dịch sao kê ${checkId} đã được phân loại Booking 2026 thuần — không thể tạo phiếu PT/PC/PTC 2027.`),
            { status: 409, code: 'BANK_TX_IS_BOOKING_2026' }
          );
        }
        if (checkId === bankTxId) {
          if (btSnap.data.linkedVoucherNo && btSnap.data.status !== 'unallocated') {
            throw Object.assign(
              new Error(`Giao dich ${bankTxId} da duoc lien ket voi phieu ${btSnap.data.linkedVoucherNo}.`),
              { status: 409, code: 'BANK_TX_ALREADY_LINKED' }
            );
          }
          linkedBankTx = btSnap.data;
        }
      }
    }

    // v6.8.38 (#2): Pre-check Supplier Fund balance / Supplier Voucher lock before allocating counter
    let matchedSupplierFund = null;
    let resolvedSupplierFundId = supplierFundId;
    if (isSupplierFundDisbursement) {
      const cleanShortFund = cleanOpsDocId(String(supplierFundId || '').trim().toUpperCase(), 48).toUpperCase();
      const candidateFundIds = Array.from(new Set([
        supplierFundId,
        cleanShortFund && !cleanShortFund.startsWith('SFD__') ? cleanOpsDocId(`SFD__${dataEnv}__${cleanShortFund}`, 96) : '',
        cleanShortFund && !cleanShortFund.startsWith('SFD__') ? cleanOpsDocId(`SFD__${cleanShortFund}`, 96) : '',
        supplierCode ? cleanOpsDocId(`SFD__${dataEnv}__${supplierCode}`, 96) : '',
        supplierCode ? cleanOpsDocId(`SFD__${supplierCode}`, 96) : ''
      ].filter(Boolean)));
      if (candidateFundIds.length > 0) {
        const fundDocNames = candidateFundIds.map((id) => fsDocName(env, OPS_COLLECTIONS.FUND_LEDGERS, id));
        const fundMap = await tx.batchGet(fundDocNames);
        for (const cid of candidateFundIds) {
          const snap = fundMap.get(fsDocName(env, OPS_COLLECTIONS.FUND_LEDGERS, cid));
          if (snap?.exists && snap.data) {
            const bal = Math.max(0, Math.round(Number(snap.data.balanceVnd) || 0));
            if (bal < amount) {
              throw Object.assign(
                new Error(`Số dư Quỹ tiền NCC (${bal}đ) không đủ để chi bù trừ ${amount}đ.`),
                {
                  status: 400,
                  code: 'INSUFFICIENT_SUPPLIER_FUND_BALANCE',
                  payload: {
                    supplierFundId: cid,
                    balanceVnd: bal,
                    requestedAmount: amount
                  }
                }
              );
            }
            resolvedSupplierFundId = cid;
            matchedSupplierFund = {
              id: cid,
              data: snap.data,
              balanceBefore: bal,
              balanceAfter: bal - amount
            };
            break;
          }
        }
      }
    }

    let matchedSupplierVoucher = null;
    if (isSupplierVoucherDisbursement && supplierVoucherKey) {
      const vchDocName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, supplierVoucherKey);
      const vchMap = await tx.batchGet([vchDocName]);
      const vchSnap = vchMap.get(vchDocName);
      if (vchSnap?.exists && vchSnap.data) {
        const vStatus = String(vchSnap.data.status || '').trim().toUpperCase();
        const issuedOrder = String(vchSnap.data.issuedToOrderCode || '').trim().toUpperCase();
        if (
          (vStatus === SUPPLIER_VOUCHER_STATUSES.ISSUED || vStatus === SUPPLIER_VOUCHER_STATUSES.USED)
          && issuedOrder
          && orderCode
          && issuedOrder !== orderCode
        ) {
          throw Object.assign(
            new Error(`Mã Voucher NCC ${supplierVoucherKey} đã được cấp cho đơn khác (${issuedOrder}).`),
            {
              status: 409,
              code: 'VOUCHER_ALREADY_ISSUED_OR_USED',
              payload: { supplierVoucherKey, issuedToOrderCode: issuedOrder }
            }
          );
        }
        matchedSupplierVoucher = vchSnap.data;
      }
    }

    let voucherNo = '';
    if (isPendingReceipt) {
      voucherNo = await allocatePaddedCounterInTx(tx, env, dataEnv, 'PTC', { minDigits: 4, defaultStart: 1 });
    } else if (voucherType === VOUCHER_TYPES.PAYMENT) {
      const cfgPrefixPc = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPc, 'PC');
      const [allocatedNo] = await allocateCanonicalPcBatchInTx(tx, env, dataEnv, cfgPrefixPc, 1);
      voucherNo = allocatedNo;
    } else {
      const cfgPrefixPt = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT');
      const [allocatedNo] = await allocateCounterBatchInTx(tx, env, dataEnv, cfgPrefixPt, 1, { defaultStart: 1001 });
      voucherNo = allocatedNo;
    }

    const signedAmount = voucherType === VOUCHER_TYPES.PAYMENT ? -amount : amount;
    const carryForward = isPendingReceipt
      ? null
      : await recordCarryForwardIfClosedInTx(tx, env, {
          dataEnv,
          voucherDate,
          sourceVoucherNo: voucherNo,
          voucherType,
          amount,
          signedAmount,
          businessCategory,
          orderCode: order ? order.orderCode : '',
          reason,
          actor,
          nowIso
        });

    let receiptSnapshotFields = {};
    if (!isPendingReceipt && voucherType === VOUCHER_TYPES.RECEIPT && order) {
      const orderTotalRec = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const actualReceivedBefore = Math.max(0, Math.round(Number(order.actualReceived) || 0));
      const refundPaidBefore = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const actualReceivedAfter = applyToOrderCash ? (actualReceivedBefore + amount) : actualReceivedBefore;
      const netRecAfter = Math.max(0, actualReceivedAfter - refundPaidBefore);
      const remainingReceivableAfter = Math.max(0, orderTotalRec - netRecAfter);
      receiptSnapshotFields = {
        orderTotalReceivableAtIssue: orderTotalRec,
        actualReceivedBefore,
        actualReceivedAfter,
        remainingReceivableAfter
      };
    }

    const finalPartyName = partyName || (order ? sanitizeOpsText(order.guestRepName || order.ctvName || '', 160) : '');
    const resolvedBranchCode = officeBranchCode
      || (order ? String(order.branch || '') : String(explicitBranchOffice || actor.branch || ''));
    const finalBranchOffice = officeBranchCode
      ? normalizeBranchOffice2027(officeBranchCode)
      : (explicitBranchOffice || normalizeBranchOffice2027(order ? String(order.branch || '') : String(actor.branch || '')));
    const serverStatementDate = isOutsidePaymentVoucher
      ? ''
      : (linkedBankTx?.txDate ? normalizeIsoDate(linkedBankTx.txDate, '') : '');
    const serverStatementDateLabel = serverStatementDate || OUTSIDE_VOUCHER_STATUS_LABELS.waiting_statement;
    const isReconciledLegacyPc = Boolean(
      voucherType === VOUCHER_TYPES.PAYMENT
      && !isOutsidePaymentVoucher
      && !isSupplierFundOffset
      && linkedBankTx
      && serverStatementDate
    );
    const voucherDoc = {
      voucherNo,
      voucherType,
      voucherScope,
      opexGroup,
      businessCategory,
      category30,
      category30Label,
      accountGroup,
      fundAccountGroup,
      qrEligibleAccountGroup: isQrEligibleAccountGroup(fundAccountGroup),
      accountingImpact: voucherAccountingImpact,
      isCostAllocationOnly: isSupplierFundOffset,
      createsBankCashflow: voucherCreatesBankCashflow,
      ...(voucherType === VOUCHER_TYPES.PAYMENT ? {
        disbursementMethod,
        createsBankStatement: voucherCreatesBankStatement,
        ...(isSupplierFundDisbursement ? { supplierFundId: resolvedSupplierFundId } : {}),
        ...(isSupplierVoucherDisbursement ? { supplierVoucherKey } : {})
      } : {}),
      dataEnv,
      orderCode: order ? order.orderCode : '',
      isOutsideOrderVoucher: Boolean(isOutsidePaymentVoucher || isOutsideReceiptVoucher),
      orderGuestRepName: order ? String(order.guestRepName || '') : '',
      salesEmail: order ? String(order.salesEmail || '') : '',
      branch: resolvedBranchCode,
      branchCode: officeBranchCode || resolvedBranchCode,
      ...(officeBranchCode ? { officeBranchCode } : {}),
      branchOffice: finalBranchOffice,
      supplierCode,
      fundLabel,
      bankTxId,
      ...(isPendingReceipt ? { linkedBankTxId: bankTxId || '', allocatedAmount: 0, remainingAmount: amount, approvedVoucherNos: [] } : {}),
      ...receiptSnapshotFields,
      amount,
      signedAmount,
      partyName: finalPartyName,
      recipientName: recipientName || finalPartyName,
      payerName: voucherType === VOUCHER_TYPES.PAYMENT ? '' : finalPartyName,
      receiverName: voucherType === VOUCHER_TYPES.PAYMENT ? (recipientName || finalPartyName) : '',
      reason: reason || (voucherScope === VOUCHER_SCOPES.OPERATING_EXPENSE
        ? `Chi phi van hanh (${OPEX_GROUP_LABELS[opexGroup] || 'Khac'})`
        : (isPendingReceipt
          ? `Phieu thu cho xac nhan don ${orderCode || voucherNo}`
          : (voucherType === VOUCHER_TYPES.RECEIPT
            ? `Thu tien don ${orderCode || voucherNo}`
            : (isCustomerRefund ? `Hoan tien khach don ${orderCode || voucherNo}` : `Chi tien don ${orderCode || voucherNo}`)))),
      paymentMethod,
      bankAccount,
      expenseCategory,
      voucherDate,
      statementDate: serverStatementDate,
      statementDateLabel: serverStatementDateLabel,
      paymentDate,
      benefitMonth,
      approvalStatus: isOutsidePaymentVoucher
        ? OUTSIDE_PC_APPROVAL_STATUSES.PENDING_APPROVAL
        : (isCashApprovedReceipt && !approvalStatus ? 'approved' : approvalStatus),
      ...(isOutsidePaymentVoucher ? {
        approvalStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS.pending_approval,
        disbursementStatus,
        disbursementStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS.unpaid,
        approvedBy: '',
        approvedAt: '',
        approvalNote: '',
        transferredBy: '',
        transferredAt: '',
        uncRef: '',
        uncFileId: ''
      } : {}),
      allocationPeriods,
      allocationStartMonth,
      allocationMonthlyAmount,
      allocationSchedule,
      note,
      status: isPendingReceipt ? 'pending' : 'active',
      ...(voucherType === VOUCHER_TYPES.RECEIPT
        ? (isVerifiedReceiptCreate
            ? {
                isVerified: true,
                verificationStatus: 'verified',
                verifiedAt: nowIso,
                verifiedBy: actor.email,
                exportablePdf: true
              }
            : {
                isVerified: false,
                verificationStatus: 'unverified',
                exportablePdf: false
              })
        : (voucherType === VOUCHER_TYPES.PAYMENT
            ? {
                isReconciled: isReconciledLegacyPc,
                reconcileStatus: isReconciledLegacyPc ? 'reconciled' : 'pending',
                isPaid: isReconciledLegacyPc,
                paymentStatus: isReconciledLegacyPc ? 'paid' : 'unpaid',
                isVerified: isReconciledLegacyPc,
                verificationStatus: isReconciledLegacyPc ? 'verified' : 'pending',
                actualPaidVnd: isReconciledLegacyPc ? amount : 0,
                remainingToPayVnd: isReconciledLegacyPc ? 0 : amount,
                waitingBankStatement: !isReconciledLegacyPc && !isSupplierFundOffset,
                exportablePdf: true
              }
            : {
                exportablePdf: !isPendingReceipt
              })),
      ...(linkedBankTxIdRaw && !isPendingReceipt ? { linkedBankTxId: linkedBankTxIdRaw } : {}),
      ...(reconcileTxIdRaw ? { reconcileTxId: reconcileTxIdRaw } : {}),
      ...(reconcileIdemKeyRaw ? { reconcileIdemKey: reconcileIdemKeyRaw } : {}),
      ...(sourcePtcVoucherNoRaw ? { sourcePtcVoucherNo: sourcePtcVoucherNoRaw } : {}),
      ...(raw.isVerifiedDynamicQr === true ? { isVerifiedDynamicQr: true } : {}),
      ...(sourceTagUpper ? { sourceTag: sourceTagUpper } : {}),
      appliedToOrderCash: applyToOrderCash,
      ...(coexistingPendingPtcNos.length > 0 && confirmIndependentInstallment ? {
        independentInstallmentConfirmed: true,
        independentInstallmentReason,
        coexistingPendingPtcNos
      } : {}),
      isCarryForwardAdjustment: Boolean(carryForward),
      carryForwardFromPeriod: carryForward?.sourcePeriodYm || '',
      carryForwardToPeriod: carryForward?.targetOpenPeriodYm || '',
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, voucherDoc);

    if (matchedSupplierFund) {
      const allocEntryId = cleanOpsDocId(`SFA_${voucherNo}`, 80);
      tx.set(OPS_COLLECTIONS.FUND_LEDGERS, matchedSupplierFund.id, {
        ...matchedSupplierFund.data,
        balanceVnd: matchedSupplierFund.balanceAfter,
        totalAllocatedVnd: Math.max(0, Math.round(Number(matchedSupplierFund.data.totalAllocatedVnd) || 0)) + amount,
        lastAllocationId: allocEntryId,
        updatedBy: actor.email,
        updatedAt: nowIso
      });
      tx.set(OPS_COLLECTIONS.FUND_LEDGERS, allocEntryId, {
        ledgerEntryId: allocEntryId,
        allocationId: allocEntryId,
        recordKind: SUPPLIER_FUND_RECORD_KINDS.ALLOCATION,
        dataEnv,
        fundAccountId: matchedSupplierFund.id,
        supplierId: matchedSupplierFund.data.supplierCode || supplierCode,
        supplierCode: matchedSupplierFund.data.supplierCode || supplierCode,
        supplierName: matchedSupplierFund.data.supplierName || '',
        orderCode: order ? order.orderCode : '',
        voucherNo,
        mode: 'ALLOCATE',
        direction: 'OUT',
        amountVnd: amount,
        amount,
        balanceBeforeVnd: matchedSupplierFund.balanceBefore,
        balanceAfterVnd: matchedSupplierFund.balanceAfter,
        accountingImpact: 'NON_CASH_OFFSET',
        createsBankStatement: false,
        entryDate: voucherDate,
        note: voucherDoc.reason,
        createdBy: actor.email,
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }

    if (matchedSupplierVoucher && supplierVoucherKey) {
      tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, supplierVoucherKey, {
        ...matchedSupplierVoucher,
        status: SUPPLIER_VOUCHER_STATUSES.ISSUED,
        issuedToOrderCode: order ? order.orderCode : (matchedSupplierVoucher.issuedToOrderCode || ''),
        paymentVoucherNo: voucherNo,
        sentToSupplierAt: matchedSupplierVoucher.sentToSupplierAt || nowIso,
        autoReleaseLocked: true,
        updatedBy: actor.email,
        updatedAt: nowIso
      });
    }

    if (linkedBankTx && bankTxId) {
      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxId, {
        ...linkedBankTx,
        linkedVoucherNo: voucherNo,
        ...(isPendingReceipt ? { linkedPtcVoucherNo: voucherNo } : {}),
        businessCategory: linkedBankTx.businessCategory || businessCategory,
        fundLabel: linkedBankTx.fundLabel || fundLabel,
        supplierCode: linkedBankTx.supplierCode || supplierCode,
        updatedAt: nowIso
      });
    }

    let fundLedgerEntry = null;
    if (!isPendingReceipt && fundLabel) {
      const delta = computeFundLedgerDelta({
        direction: voucherType === VOUCHER_TYPES.RECEIPT ? 'IN' : 'OUT',
        amount,
        statusColumnLabel: fundLabel
      });
      if (delta.fundKey) {
        const entryId = cleanOpsDocId(`FND_${voucherNo}`, 80);
        fundLedgerEntry = {
          ledgerEntryId: entryId,
          dataEnv,
          fundKey: delta.fundKey,
          fundLabel: delta.fundLabel,
          supplierCode,
          direction: delta.direction,
          amount: delta.amount,
          signedDelta: delta.signedDelta,
          sourceType: 'voucher',
          voucherNo,
          bankTxId,
          orderCode: order ? order.orderCode : '',
          entryDate: voucherDate,
          note: voucherDoc.reason,
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.FUND_LEDGERS, entryId, fundLedgerEntry);
      }
    }

    let updatedOrder = order;
    if (isPendingReceipt && order) {
      const nextOrder = {
        ...order,
        activePendingPtcNos: mergeActivePendingPtcNos(order.activePendingPtcNos, { add: voucherNo })
      };
      updatedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
    } else if (applyToOrderCash && order) {
      const nextOrder = { ...order };
      if (Array.isArray(hydratedActivePendingPtcNos)) {
        nextOrder.activePendingPtcNos = hydratedActivePendingPtcNos;
      }
      const groupBit = ACCOUNT_GROUP_BITS[accountGroup] || 0;
      const prevMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));

      if (isCustomerRefund) {
        // Customer refund increases customerRefundPaid ONLY; NEVER reduces actualReceived or increases supplier actualPaid
        nextOrder.customerRefundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0)) + amount;
        nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
          id: voucherNo,
          type: 'REFUND',
          date: voucherDate,
          amountVnd: amount
        });
        const items = await loadOrderItemsInTx(tx, env, nextOrder);
        if (items.length > 0) {
          const fin = computeOrderNetAndProfit(nextOrder, items);
          nextOrder.netCustomerReceived = fin.netCustomerReceived;
          nextOrder.remainingReceivable = fin.remainingReceivable;
          nextOrder.customerRefundRequired = fin.customerRefundRequired;
          nextOrder.customerRefundRemaining = fin.customerRefundRemaining;
          nextOrder.status = deriveOrderStatusFromItems(nextOrder, items);
        } else {
          const tr = Math.max(0, Math.round(Number(nextOrder.totalReceivable) || 0));
          const ar = Math.max(0, Math.round(Number(nextOrder.actualReceived) || 0));
          const netRec = Math.max(0, ar - nextOrder.customerRefundPaid);
          nextOrder.netCustomerReceived = netRec;
          nextOrder.remainingReceivable = Math.max(0, tr - netRec);
          nextOrder.customerRefundRequired = Math.max(0, ar - tr);
          nextOrder.customerRefundRemaining = Math.max(0, netRec - tr);
        }
      } else if (voucherType === VOUCHER_TYPES.RECEIPT) {
        const nextReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0)) + amount;
        const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
        const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
        const netRec = Math.max(0, nextReceived - refundPaid);
        nextOrder.actualReceived = nextReceived;
        nextOrder.netCustomerReceived = netRec;
        nextOrder.remainingReceivable = Math.max(0, tr - netRec);
        nextOrder.customerRefundRequired = Math.max(0, nextReceived - tr);
        nextOrder.customerRefundRemaining = Math.max(0, netRec - tr);
        nextOrder.confirmedAccountMask = prevMask | groupBit;
        nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
          id: voucherNo,
          type: 'RECEIPT',
          date: voucherDate,
          amountVnd: amount
        });
        const items = await loadOrderItemsInTx(tx, env, nextOrder);
        if (items.length > 0) {
          const fin = computeOrderNetAndProfit(nextOrder, items);
          nextOrder.netCustomerReceived = fin.netCustomerReceived;
          nextOrder.remainingReceivable = fin.remainingReceivable;
          nextOrder.customerRefundRequired = fin.customerRefundRequired;
          nextOrder.customerRefundRemaining = fin.customerRefundRemaining;
          nextOrder.status = deriveOrderStatusFromItems(nextOrder, items);
        } else if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && tr > 0 && netRec >= tr && nextOrder.customerRefundRemaining === 0) {
          nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
        }
      } else {
        nextOrder.actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0)) + amount;
        nextOrder.confirmedAccountMask = prevMask | (groupBit << 3);
      }
      updatedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
    }

    let pushPayload = null;
    if (!isPendingReceipt && !isCustomerRefund && voucherType === VOUCHER_TYPES.RECEIPT && applyToOrderCash && updatedOrder) {
      const ownerEmail = String(updatedOrder.salesEmail || updatedOrder.createdBy || '').trim().toLowerCase();
      const ownerStaffId = normalizeCanonicalStaffId(updatedOrder.salesStaffId || updatedOrder.staffId || '');
      let ownerUid = String(updatedOrder.salesUid || updatedOrder.ownerUid || '').trim();
      if (!ownerUid && ownerStaffId) {
        const spName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, ownerStaffId);
        const spSnap = (await tx.batchGet([spName]).catch(() => new Map())).get(spName);
        ownerUid = String(spSnap?.data?.uid || (Array.isArray(spSnap?.data?.linkedUids) ? spSnap.data.linkedUids[0] : '') || '').trim();
      }
      if (ownerUid || ownerEmail || ownerStaffId) {
        const remainingAfter = Math.max(0, Math.round(Number(updatedOrder.remainingReceivable) || 0));
        const branchCode = formatCanonicalBranchCode(updatedOrder.branchCode || updatedOrder.branch || '');
        if (ownerUid) {
          const notifDoc = buildTingeePushNotificationDoc({
            dataEnv,
            ptNo: voucherNo,
            orderCode: updatedOrder.orderCode,
            ownerUid,
            ownerEmail,
            ownerStaffId,
            branchCode,
            amountReceived: amount,
            remainingReceivable: remainingAfter,
            paidFull: remainingAfter === 0 && amount > 0,
            receiptSource: 'bank_transfer',
            source: 'voucher_create_pt',
            txCode: String(raw.bankTxRef || bankTxId || ''),
            actorEmail: actor.email,
            actorName: actor.name || 'Kế toán tổng hợp',
            nowIso
          });
          tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notifDoc.notificationId, notifDoc);
        }
        pushPayload = {
          dataEnv,
          ptNo: voucherNo,
          orderCode: updatedOrder.orderCode,
          order: updatedOrder,
          ownerUid,
          ownerEmail,
          ownerStaffId,
          branchCode,
          amountReceived: amount,
          remainingReceivable: remainingAfter,
          paidFull: remainingAfter === 0 && amount > 0,
          receiptSource: 'bank_transfer',
          source: 'voucher_create_pt',
          txCode: String(raw.bankTxRef || bankTxId || ''),
          actorEmail: actor.email,
          actorName: actor.name || 'Kế toán tổng hợp',
          writeBellDoc: !ownerUid
        };
      }
    }

    const orderSnap = toOrderFinanceSnapshot(updatedOrder, actor);
    if (idem && !idem.alreadyExists) {
      idem.commitClaim({
        voucherNo,
        voucher: voucherDoc,
        order: orderSnap,
        fundLedgerEntry,
        carryForwardAdjustment: carryForward
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: isPendingReceipt ? 'voucher_create_ptc' : 'voucher_create',
      entityType: 'voucher',
      entityId: voucherNo,
      dataEnv,
      detail: {
        voucherType,
        voucherScope,
        businessCategory,
        accountGroup,
        opexGroup,
        fundLabel,
        bankTxId,
        orderCode: voucherDoc.orderCode,
        amount,
        appliedToOrderCash: applyToOrderCash,
        ...(coexistingPendingPtcNos.length > 0 && confirmIndependentInstallment ? {
          confirmIndependentInstallment: true,
          independentInstallmentReason,
          coexistingPendingPtcNos
        } : {}),
        carryForwardToPeriod: carryForward?.targetOpenPeriodYm || ''
      }
    });

    return { idempotentReplay: false, voucherNo, voucher: voucherDoc, order: updatedOrder, orderSnapshot: orderSnap, fundLedgerEntry, carryForward, pushPayload };
  }, { fetcher });

  if (!txResult.idempotentReplay && txResult.pushPayload) {
    const dispatchPromise = dispatchReceiptNotificationAfterCommit(
      env,
      saToken,
      txResult.pushPayload,
      { fetcher, nowIso, waitUntil }
    );
    if (typeof waitUntil !== 'function') {
      await dispatchPromise;
    }
  }

  return jsonResponse({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    voucherNo: txResult.voucherNo,
    voucher: txResult.voucher,
    order: txResult.orderSnapshot !== undefined ? txResult.orderSnapshot : toOrderFinanceSnapshot(txResult.order, actor),
    fundLedgerEntry: txResult.fundLedgerEntry,
    carryForwardAdjustment: txResult.carryForward
  }, 200, corsHeaders);
}

async function handleApprovePendingReceipt(env, saToken, actor, config, body, fetcher, corsHeaders, waitUntil = null) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi co quyen duyet Phieu thu cho (PTC).'
    );
  }

  const ptcVoucherNo = cleanOpsDocId(body?.voucherNo || body?.ptcVoucherNo || '', 64);
  if (!ptcVoucherNo) {
    return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_NO', message: 'Thieu ma phieu thu cho (PTC).' }, 400, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const txDate = normalizeIsoDate(body?.txDate || body?.voucherDate, nowIso);
  const bankTxRef = sanitizeOpsText(body?.bankTxRef || body?.txRef || '', 120);
  const overrideBankAccount = sanitizeOpsText(body?.bankAccount || '', 160);
  const note = sanitizeOpsText(body?.note || '', 500);
  const overrideOrderCode = cleanOpsDocId(body?.orderCode || '', 48).toUpperCase();
  const clientRequestId = sanitizeOpsText(body?.clientRequestId || body?.idempotencyKey || '', 120);
  const confirmOverpayment = body?.confirmOverpayment === true;

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const ptcDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, ptcVoucherNo);
    const ptcMap = await tx.batchGet([ptcDocName]);
    const ptcSnap = ptcMap.get(ptcDocName);
    if (!ptcSnap?.exists || !ptcSnap.data) {
      throw Object.assign(new Error('VOUCHER_NOT_FOUND'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }

    const ptc = { ...ptcSnap.data, voucherNo: ptcSnap.data.voucherNo || ptcVoucherNo };
    if (normalizeVoucherType(ptc.voucherType) !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) {
      throw Object.assign(new Error('NOT_PENDING_RECEIPT'), { status: 409, code: 'NOT_PENDING_RECEIPT' });
    }
    // Hard v6.11.94 outflow guard: block approving any PTC tainted with OUT direction or debit > 0 && credit <= 0
    if (isOutflowVoucherOrTxRecord(ptc)) {
      throw Object.assign(
        new Error('Chặn xác nhận: Giao dịch chiều CHI (OUT) không được duyệt thành Phiếu thu (PT) hay ghi nhận doanh thu.'),
        { status: 409, code: 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT' }
      );
    }
    const preCheckGdId = cleanOpsDocId(ptc.linkedBankTxId || ptc.bankTxId || '', 96);
    if (preCheckGdId) {
      const gdCheckName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, preCheckGdId);
      const gdCheckMap = await tx.batchGet([gdCheckName]);
      const gdCheckSnap = gdCheckMap.get(gdCheckName);
      if (gdCheckSnap?.exists && gdCheckSnap.data && isOutflowVoucherOrTxRecord(gdCheckSnap.data)) {
        throw Object.assign(
          new Error('Chặn xác nhận: Giao dịch sao kê gốc là chiều CHI (OUT) — tuyệt đối không được duyệt thành Phiếu thu (PT).'),
          { status: 409, code: 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT' }
        );
      }
    }
    if (
      String(ptc.status || '').trim().toLowerCase() === 'classified_booking_2026'
      || isPureBooking2026Record(ptc)
    ) {
      throw Object.assign(
        new Error('Phiếu thu chờ (PTC) đã được phân loại Booking 2026 thuần — không thể duyệt tạo Phiếu thu (PT) 2027.'),
        { status: 409, code: 'PTC_CLASSIFIED_BOOKING_2026' }
      );
    }
    const dataEnv = ptc.dataEnv === 'live' ? 'live' : 'pilot';

    const idemKeyId = clientRequestId ? `vreq_${dataEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'approve_pending_receipt',
          dataEnv,
          ptcVoucherNo,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snap = null;
      try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
      return {
        idempotentReplay: true,
        reopenedExisting: Boolean(snap?.receiptVoucher?.voucherNo),
        holdPending: false,
        action: snap?.receiptVoucher?.voucherNo ? 'REOPEN_EXISTING' : 'ISSUE_RECEIPT',
        reconcileIdemKey: snap?.reconcileIdemKey || ptc.reconcileIdemKey || '',
        evaluation: snap?.evaluation || null,
        pendingVoucher: snap?.pendingVoucher || ptc,
        receiptVoucher: snap?.receiptVoucher || null,
        bankTransaction: snap?.bankTransaction || null,
        orderSnapshot: snap?.order || null,
        order: null,
        carryForward: snap?.carryForwardAdjustment || null
      };
    }

    const ptcTotal = Math.max(0, Math.round(Number(ptc.amount) || 0));
    const ptcAllocatedBefore = Math.max(0, Math.round(Number(ptc.allocatedAmount) || 0));
    const ptcBooking2026Slice = getBooking2026SliceVnd(ptc, ptcTotal);
    const ptcAllocatable2027 = ptcBooking2026Slice > 0
      ? Math.max(0, ptcTotal - ptcBooking2026Slice)
      : (ptc.allocatable2027Vnd !== undefined && ptc.allocatable2027Vnd !== null
          ? Math.max(0, Math.min(ptcTotal, Math.round(Number(ptc.allocatable2027Vnd) || 0)))
          : ptcTotal);
    const rawPtcRemaining = ptc.remainingAmount !== undefined && ptc.remainingAmount !== null
      ? Math.max(0, Math.round(Number(ptc.remainingAmount) || 0))
      : Math.max(0, ptcTotal - ptcAllocatedBefore);
    const cappedPtcRemaining2027 = ptcBooking2026Slice > 0
      ? Math.max(0, Math.min(rawPtcRemaining, Math.max(0, ptcAllocatable2027 - ptcAllocatedBefore)))
      : rawPtcRemaining;
    const requestedApproveAmount = (body?.amount !== undefined && body?.amount !== null && String(body.amount).trim() !== '')
      ? Math.round(Number(body.amount) || 0)
      : null;
    if (ptcBooking2026Slice > 0) {
      if (requestedApproveAmount !== null && requestedApproveAmount > cappedPtcRemaining2027) {
        throw Object.assign(
          new Error(`Số tiền duyệt (${requestedApproveAmount}) vượt quá phần Booking 2027 còn phân bổ (${cappedPtcRemaining2027}); phần Booking 2026 (${ptcBooking2026Slice}) đã bị khóa.`),
          {
            status: 409,
            code: 'BOOKING_2026_PORTION_LOCKED',
            payload: {
              ptcTotal,
              booking2026AmountVnd: ptcBooking2026Slice,
              allocatable2027Vnd: ptcAllocatable2027,
              remaining2027Vnd: cappedPtcRemaining2027,
              requestedAmount: requestedApproveAmount
            }
          }
        );
      }
      if (cappedPtcRemaining2027 <= 0) {
        throw Object.assign(
          new Error('Phần Booking 2027 của PTC này đã phân bổ hết; phần Booking 2026 còn lại đã bị khóa.'),
          {
            status: 409,
            code: 'BOOKING_2026_PORTION_LOCKED',
            payload: {
              ptcTotal,
              booking2026AmountVnd: ptcBooking2026Slice,
              allocatable2027Vnd: ptcAllocatable2027,
              remaining2027Vnd: 0
            }
          }
        );
      }
    }
    const amount = ptcBooking2026Slice > 0
      ? (requestedApproveAmount !== null && requestedApproveAmount > 0 ? requestedApproveAmount : cappedPtcRemaining2027)
      : rawPtcRemaining;
    const bankAccount = overrideBankAccount || String(ptc.bankAccount || '');
    const effectiveTxRef = bankTxRef || String(ptc.bankTxRef || ptc.txRef || ptc.linkedBankTxId || ptcVoucherNo);
    const reconcileIdemKey = sanitizeOpsText(body?.reconcileIdemKey || ptc.reconcileIdemKey || '', 64)
      || await computeReconcileIdempotencyKeyAsync({
        bankAccountKey: bankAccount,
        txRefNormalized: effectiveTxRef,
        txDateIso: txDate || ptc.txDate || ptc.voucherDate || '',
        amountVnd: amount || ptcTotal
      });

    // Contract L1: Reopen existing non-voided receipt voucher if PTC already approved or reconcileIdemKey matched
    const prevApprovedNo = cleanOpsDocId(
      ptc.approvedVoucherNo || (Array.isArray(ptc.approvedVoucherNos) ? ptc.approvedVoucherNos[0] : ''),
      64
    );
    const recIdemDocId = `rec_pt_${dataEnv}_${cleanOpsDocId(reconcileIdemKey, 64)}`;
    const recIdem = await checkAndClaimIdempotencyInTx(tx, env, recIdemDocId, () => ({
      action: 'reconcile_ptc_receipt',
      dataEnv,
      ptcVoucherNo,
      reconcileIdemKey,
      actorEmail: actor.email
    }));

    let existingVoucher = null;
    if (prevApprovedNo) {
      const prevMap = await tx.batchGet([fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, prevApprovedNo)]);
      const prevSnap = prevMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, prevApprovedNo));
      if (prevSnap?.exists && prevSnap.data) {
        existingVoucher = { ...prevSnap.data, id: prevApprovedNo, voucherNo: prevSnap.data.voucherNo || prevApprovedNo };
      }
    } else if (recIdem?.alreadyExists) {
      let recSnap = null;
      try { recSnap = JSON.parse(recIdem.record?.responseSnapshotJson || 'null'); } catch {}
      const matchedNo = cleanOpsDocId(recSnap?.voucherNo || recSnap?.receiptVoucher?.voucherNo || '', 64);
      if (matchedNo) {
        const prevMap = await tx.batchGet([fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, matchedNo)]);
        const prevSnap = prevMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, matchedNo));
        if (prevSnap?.exists && prevSnap.data) {
          existingVoucher = { ...prevSnap.data, id: matchedNo, voucherNo: prevSnap.data.voucherNo || matchedNo };
        } else if (recSnap?.receiptVoucher) {
          existingVoucher = { ...recSnap.receiptVoucher, id: matchedNo, voucherNo: matchedNo };
        }
      }
    }

    if (existingVoucher) {
      const reopenEval = evaluatePendingReceiptAction({
        order: null,
        amountVnd: amount || ptcTotal,
        existingVoucher
      });
      if (reopenEval.action === 'REOPEN_EXISTING') {
        return {
          idempotentReplay: true,
          reopenedExisting: true,
          holdPending: false,
          action: 'REOPEN_EXISTING',
          reconcileIdemKey,
          evaluation: reopenEval,
          pendingVoucher: ptc,
          receiptVoucher: existingVoucher,
          bankTransaction: null,
          orderSnapshot: null,
          order: null,
          carryForward: null
        };
      }
    }

    if (String(ptc.status || '').toLowerCase() !== 'pending') {
      throw Object.assign(new Error('PTC_ALREADY_PROCESSED'), { status: 409, code: 'PTC_ALREADY_PROCESSED' });
    }

    const orderCode = overrideOrderCode || cleanOpsDocId(ptc.orderCode || '', 48).toUpperCase();
    const existingGdId = cleanOpsDocId(ptc.linkedBankTxId || ptc.bankTxId || '', 96);
    const extraReads = [];
    if (orderCode) extraReads.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode));
    if (existingGdId) extraReads.push(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, existingGdId));
    const extraMap = extraReads.length ? await tx.batchGet(extraReads) : new Map();

    let order = null;
    if (orderCode) {
      const ordSnap = extraMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode));
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
      enforceOrderNotLocked(order);
    }

    // Contract L1: Evaluate pending receipt action (missing order or overpaid -> holdPending, no duplicate PT)
    const l1Eval = evaluatePendingReceiptAction({
      order,
      amountVnd: amount,
      existingVoucher: null
    });
    if (l1Eval.action === 'HOLD_PENDING' && !confirmOverpayment) {
      return {
        idempotentReplay: false,
        reopenedExisting: false,
        holdPending: true,
        action: 'HOLD_PENDING',
        reconcileIdemKey,
        evaluation: l1Eval,
        pendingVoucher: ptc,
        receiptVoucher: null,
        bankTransaction: null,
        orderSnapshot: order ? toOrderFinanceSnapshot(order, actor) : null,
        order,
        carryForward: null
      };
    }

    const accountGroup = resolveDefaultAccountGroup(
      body?.accountGroup || ptc.accountGroup || '',
      ptc.paymentMethod || 'bank_transfer'
    );
    const cfgPrefixPt = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT');
    const [ptVoucherNo] = await allocateCounterBatchInTx(tx, env, dataEnv, cfgPrefixPt, 1, { defaultStart: 1001 });

    // Reuse existing linked GDxxxx if present (0 duplicate GD!)
    let gdTxId = existingGdId;
    const existingGdSnap = existingGdId ? extraMap.get(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, existingGdId)) : null;
    const existingGd = existingGdSnap?.exists && existingGdSnap.data ? existingGdSnap.data : null;
    if (existingGd) {
      if (
        String(existingGd.status || '').trim().toLowerCase() === 'classified_booking_2026'
        || isPureBooking2026Record(existingGd)
      ) {
        throw Object.assign(
          new Error(`Giao dịch sao kê ${existingGdId} đã được phân loại Booking 2026 thuần — không thể duyệt tạo PT 2027.`),
          { status: 409, code: 'BANK_TX_IS_BOOKING_2026' }
        );
      }
      const gdAmtCheck = Math.max(0, Math.round(Number(existingGd.amount) || ptcTotal));
      const gdSliceCheck = getBooking2026SliceVnd(existingGd, gdAmtCheck);
      if (gdSliceCheck > 0) {
        const gdAllocBefore = Math.max(0, Math.round(Number(existingGd.allocatedAmount) || 0));
        const gdAllocatable2027 = Math.max(0, gdAmtCheck - gdSliceCheck);
        if (gdAllocBefore + amount > gdAllocatable2027) {
          throw Object.assign(
            new Error(`Số tiền duyệt (${amount}) vượt quá phần Booking 2027 còn phân bổ (${Math.max(0, gdAllocatable2027 - gdAllocBefore)}) trên giao dịch ${existingGdId}.`),
            {
              status: 409,
              code: 'BOOKING_2026_PORTION_LOCKED',
              payload: {
                txId: existingGdId,
                txAmount: gdAmtCheck,
                booking2026AmountVnd: gdSliceCheck,
                allocatable2027Vnd: gdAllocatable2027,
                remaining2027Vnd: Math.max(0, gdAllocatable2027 - gdAllocBefore),
                requestedAmount: amount
              }
            }
          );
        }
      }
    }
    if (!gdTxId) {
      gdTxId = await allocatePaddedCounterInTx(tx, env, dataEnv, 'GD', { minDigits: 4, defaultStart: 1 });
    }

    const carryForward = await recordCarryForwardIfClosedInTx(tx, env, {
      dataEnv,
      voucherDate: txDate,
      sourceVoucherNo: ptVoucherNo,
      voucherType: VOUCHER_TYPES.RECEIPT,
      amount,
      signedAmount: amount,
      businessCategory: ptc.businessCategory || BUSINESS_CATEGORIES.ORDER_RECEIPT,
      orderCode,
      reason: ptc.reason || `Duyet ${ptcVoucherNo}`,
      actor,
      nowIso
    });

    const prevApprovedNos = Array.isArray(ptc.approvedVoucherNos)
      ? ptc.approvedVoucherNos
      : (ptc.approvedVoucherNo ? [ptc.approvedVoucherNo] : []);
    const nextApprovedNos = [...prevApprovedNos, ptVoucherNo];

    const nextPtcAllocated = ptcBooking2026Slice > 0 ? (ptcAllocatedBefore + amount) : ptcTotal;
    const nextPtcRemaining = ptcBooking2026Slice > 0 ? Math.max(0, ptcAllocatable2027 - nextPtcAllocated) : 0;
    const nextPtcStatus = nextPtcRemaining === 0 ? 'approved' : 'pending';
    const updatedPtc = {
      ...ptc,
      status: nextPtcStatus,
      exportablePdf: false,
      allocatedAmount: nextPtcAllocated,
      remainingAmount: nextPtcRemaining,
      approvedVoucherNo: ptVoucherNo,
      approvedVoucherNos: nextApprovedNos,
      reconcileIdemKey,
      linkedBankTxId: gdTxId,
      bankTxId: gdTxId,
      approvedBy: actor.email,
      approvedByName: actor.name,
      approvedAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptcVoucherNo, updatedPtc);

    let receiptSnapshotFields = {};
    if (order) {
      const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const actualReceivedBefore = Math.max(0, Math.round(Number(order.actualReceived) || 0));
      const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const actualReceivedAfter = actualReceivedBefore + amount;
      const netRecAfter = Math.max(0, actualReceivedAfter - refundPaid);
      receiptSnapshotFields = {
        orderTotalReceivableAtIssue: tr,
        actualReceivedBefore,
        actualReceivedAfter,
        remainingReceivableAfter: Math.max(0, tr - netRecAfter)
      };
    }

    const receiptDoc = {
      voucherNo: ptVoucherNo,
      voucherType: VOUCHER_TYPES.RECEIPT,
      voucherScope: order ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt',
      businessCategory: ptc.businessCategory || BUSINESS_CATEGORIES.ORDER_RECEIPT,
      accountGroup,
      accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
      dataEnv,
      orderCode,
      orderGuestRepName: order ? String(order.guestRepName || '') : String(ptc.orderGuestRepName || ''),
      salesEmail: order ? String(order.salesEmail || '') : String(ptc.salesEmail || ''),
      branch: order ? String(order.branch || '') : String(ptc.branch || actor.branch || ''),
      fundLabel: String(ptc.fundLabel || ''),
      supplierCode: String(ptc.supplierCode || ''),
      sourcePtcVoucherNo: ptcVoucherNo,
      reconcileIdemKey,
      bankTxId: gdTxId,
      linkedBankTxId: gdTxId,
      ...receiptSnapshotFields,
      amount,
      signedAmount: amount,
      partyName: String(ptc.partyName || (order ? order.guestRepName || order.ctvName || '' : '')),
      payerName: String(ptc.payerName || ptc.partyName || (order ? order.guestRepName || order.ctvName || '' : '')),
      receiverName: '',
      reason: String(ptc.reason || `Thu tien don ${orderCode || ptVoucherNo}`),
      paymentMethod: ptc.paymentMethod || 'bank_transfer',
      bankAccount,
      voucherDate: txDate,
      txDate,
      note: note || String(ptc.note || ''),
      status: 'active',
      isVerified: true,
      verificationStatus: 'verified',
      verifiedAt: nowIso,
      verifiedBy: actor.email,
      exportablePdf: true,
      appliedToOrderCash: Boolean(order),
      isCarryForwardAdjustment: Boolean(carryForward),
      carryForwardFromPeriod: carryForward?.sourcePeriodYm || '',
      carryForwardToPeriod: carryForward?.targetOpenPeriodYm || '',
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptVoucherNo, receiptDoc);

    const prevGdLinkedNos = Array.isArray(existingGd?.linkedVoucherNos) ? existingGd.linkedVoucherNos : [];
    const nextGdLinkedNos = Array.from(new Set([...prevGdLinkedNos, ptVoucherNo]));
    const gdTotalAmt = existingGd ? Math.max(0, Math.round(Number(existingGd.amount) || amount)) : amount;
    const effectiveGd2026Slice = existingGd
      ? Math.max(
          getBooking2026SliceVnd(existingGd, gdTotalAmt),
          gdTotalAmt === ptcTotal ? ptcBooking2026Slice : 0
        )
      : ptcBooking2026Slice;
    const gdAllocatable2027 = Math.max(0, gdTotalAmt - effectiveGd2026Slice);
    const nextGdAllocated = order
      ? Math.min(gdAllocatable2027, Math.max(0, Math.round(Number(existingGd?.allocatedAmount) || 0)) + amount)
      : Math.max(0, Math.round(Number(existingGd?.allocatedAmount) || 0));
    const nextGdRemaining = Math.max(0, gdAllocatable2027 - nextGdAllocated);

    const bankTxDoc = existingGd
      ? {
          ...existingGd,
          txId: gdTxId,
          canonicalTxCode: existingGd.canonicalTxCode || gdTxId,
          allocatedAmount: nextGdAllocated,
          remainingAmount: nextGdRemaining,
          status: nextGdRemaining === 0 ? 'allocated' : (nextGdAllocated > 0 ? 'partial' : 'unallocated'),
          linkedVoucherNo: ptVoucherNo,
          linkedVoucherNos: nextGdLinkedNos,
          sourcePtcVoucherNo: existingGd.sourcePtcVoucherNo || ptcVoucherNo,
          orderCode: orderCode || existingGd.orderCode || '',
          updatedAt: nowIso
        }
      : {
          txId: gdTxId,
          canonicalTxCode: gdTxId,
          dataEnv,
          direction: 'IN',
          amount,
          allocatedAmount: order ? amount : 0,
          remainingAmount: order ? 0 : amount,
          status: order ? 'allocated' : 'unallocated',
          accountGroup,
          bankAccount,
          txRef: bankTxRef,
          txDate,
          description: receiptDoc.reason,
          sourceType: 'ptc_approval',
          sourceVoucherNo: ptVoucherNo,
          sourcePtcVoucherNo: ptcVoucherNo,
          linkedVoucherNo: ptVoucherNo,
          linkedVoucherNos: [ptVoucherNo],
          orderCode,
          importedBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
    tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdTxId, bankTxDoc);

    if (ptc.fundLabel) {
      const delta = computeFundLedgerDelta({ direction: 'IN', amount, statusColumnLabel: ptc.fundLabel });
      if (delta.fundKey) {
        const entryId = cleanOpsDocId(`FND_${ptVoucherNo}`, 80);
        tx.set(OPS_COLLECTIONS.FUND_LEDGERS, entryId, {
          ledgerEntryId: entryId,
          dataEnv,
          fundKey: delta.fundKey,
          fundLabel: delta.fundLabel,
          supplierCode: String(ptc.supplierCode || ''),
          direction: delta.direction,
          amount: delta.amount,
          signedDelta: delta.signedDelta,
          sourceType: 'ptc_approval',
          voucherNo: ptVoucherNo,
          bankTxId: gdTxId,
          orderCode,
          entryDate: txDate,
          note: receiptDoc.reason,
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        });
      }
    }

    let updatedOrder = order;
    let pushPayload = null;
    if (order) {
      const nextOrder = { ...order };
      const groupBit = ACCOUNT_GROUP_BITS[accountGroup] || 0;
      const prevMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));
      const nextReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0)) + amount;
      const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const netRec = Math.max(0, nextReceived - refundPaid);
      nextOrder.actualReceived = nextReceived;
      nextOrder.netCustomerReceived = netRec;
      nextOrder.remainingReceivable = Math.max(0, tr - netRec);
      nextOrder.customerRefundRequired = Math.max(0, nextReceived - tr);
      nextOrder.customerRefundRemaining = Math.max(0, netRec - tr);
      nextOrder.confirmedAccountMask = prevMask | groupBit;
      nextOrder.activePendingPtcNos = mergeActivePendingPtcNos(order.activePendingPtcNos, { remove: ptcVoucherNo });
      nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
        id: ptVoucherNo,
        type: 'RECEIPT',
        date: txDate,
        amountVnd: amount
      });

      const items = await loadOrderItemsInTx(tx, env, nextOrder);
      if (items.length > 0) {
        nextOrder.status = deriveOrderStatusFromItems(nextOrder, items);
      } else if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && tr > 0 && netRec >= tr && nextOrder.customerRefundRemaining === 0) {
        nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
      }
      updatedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);

      const ownerEmail = String(updatedOrder.salesEmail || updatedOrder.createdBy || '').trim().toLowerCase();
      const ownerStaffId = normalizeCanonicalStaffId(updatedOrder.salesStaffId || updatedOrder.staffId || '');
      let ownerUid = String(updatedOrder.salesUid || updatedOrder.ownerUid || '').trim();
      if (!ownerUid && ownerStaffId) {
        const spName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, ownerStaffId);
        const spSnap = (await tx.batchGet([spName]).catch(() => new Map())).get(spName);
        ownerUid = String(spSnap?.data?.uid || (Array.isArray(spSnap?.data?.linkedUids) ? spSnap.data.linkedUids[0] : '') || '').trim();
      }
      if (ownerUid || ownerEmail || ownerStaffId) {
        const remainingAfter = Math.max(0, Math.round(Number(updatedOrder.remainingReceivable) || 0));
        const notifDoc = buildTingeePushNotificationDoc({
          dataEnv,
          ptNo: ptVoucherNo,
          orderCode: updatedOrder.orderCode,
          ownerUid,
          ownerEmail,
          ownerStaffId,
          branchCode: formatCanonicalBranchCode(updatedOrder.branchCode || updatedOrder.branch || ''),
          amountReceived: amount,
          remainingReceivable: remainingAfter,
          paidFull: remainingAfter === 0 && amount > 0,
          receiptSource: 'bank_transfer',
          source: 'ptc_allocation',
          txCode: String(ptc.bankRef || bankTxRef || ''),
          actorEmail: actor.email,
          actorName: actor.name || 'Kế toán tổng hợp',
          nowIso
        });
        tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notifDoc.notificationId, notifDoc);
        pushPayload = {
          dataEnv,
          ptNo: ptVoucherNo,
          orderCode: updatedOrder.orderCode,
          ownerUid,
          ownerEmail,
          ownerStaffId,
          amountReceived: amount,
          remainingReceivable: remainingAfter,
          paidFull: remainingAfter === 0 && amount > 0,
          receiptSource: 'bank_transfer',
          source: 'ptc_allocation'
        };
      }
    }

    const orderSnap = toOrderFinanceSnapshot(updatedOrder, actor);
    if (recIdem && !recIdem.alreadyExists) {
      recIdem.commitClaim({
        voucherNo: ptVoucherNo,
        reconcileIdemKey,
        receiptVoucher: receiptDoc,
        pendingVoucher: updatedPtc
      });
    }
    if (idem && !idem.alreadyExists) {
      idem.commitClaim({
        reconcileIdemKey,
        evaluation: l1Eval,
        pendingVoucher: updatedPtc,
        receiptVoucher: receiptDoc,
        bankTransaction: bankTxDoc,
        order: orderSnap,
        carryForwardAdjustment: carryForward
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'approve_pending_receipt',
      entityType: 'voucher',
      entityId: ptcVoucherNo,
      dataEnv,
      detail: {
        ptcVoucherNo,
        ptVoucherNo,
        gdTxId,
        orderCode,
        amount,
        accountGroup,
        reconcileIdemKey,
        carryForwardToPeriod: carryForward?.targetOpenPeriodYm || ''
      }
    });

    return {
      idempotentReplay: false,
      reopenedExisting: false,
      holdPending: false,
      action: l1Eval.action,
      reconcileIdemKey,
      evaluation: l1Eval,
      pendingVoucher: updatedPtc,
      receiptVoucher: receiptDoc,
      bankTransaction: bankTxDoc,
      order: updatedOrder,
      orderSnapshot: orderSnap,
      carryForward,
      pushPayload
    };
  }, { fetcher });

  if (!txResult.idempotentReplay && !txResult.holdPending && txResult.pushPayload) {
    const dispatchPromise = dispatchReceiptNotificationAfterCommit(
      env,
      saToken,
      { ...txResult.pushPayload, writeBellDoc: false },
      { fetcher, nowIso, waitUntil }
    );
    if (typeof waitUntil !== 'function') {
      await dispatchPromise;
    }
  }

  return jsonResponse({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    reopenedExisting: Boolean(txResult.reopenedExisting),
    holdPending: Boolean(txResult.holdPending),
    action: txResult.action || 'ISSUE_RECEIPT',
    voucherNo: txResult.receiptVoucher?.voucherNo || '',
    reconcileIdemKey: txResult.reconcileIdemKey || '',
    evaluation: txResult.evaluation || null,
    message: txResult.evaluation?.message || '',
    pendingVoucher: txResult.pendingVoucher,
    receiptVoucher: txResult.receiptVoucher,
    bankTransaction: txResult.bankTransaction,
    order: txResult.orderSnapshot !== undefined ? txResult.orderSnapshot : toOrderFinanceSnapshot(txResult.order, actor),
    carryForwardAdjustment: txResult.carryForward
  }, 200, corsHeaders);
}

/**
 * v6.8.6 (#7, #28): "Chuyen sang don hang" from Pending Receipt (PTC) tab.
 * - Strict Accountant ONLY (403 ACCOUNTANT_ONLY_MUTATION + reason PERSONA_PREVIEW_READ_ONLY for Persona).
 * - Strict TIMESBK order existence lookup (0 auto-create, 0 fuzzy name match).
 * - Supports 100% full OR partial allocation while keeping 1 original PTC (tracks allocatedAmount / remainingAmount).
 * - Reuses ptc.linkedBankTxId (0 new GDxxxx created when linkedBankTxId exists).
 * - 2-Layer Idempotency: vreq_* inside TX before counter allocation + txalloc_* (txKey + orderCode).
 * - 2-Tier Overpayment Guard: returns 409 OVERPAYMENT_CONFIRMATION_REQUIRED unless confirmOverpayment === true.
 */
async function handleConvertPendingToOrder(env, saToken, actor, config, body, fetcher, corsHeaders, waitUntil = null) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi co quyen chuyen Phieu thu cho sang don hang.'
    );
  }

  const ptcVoucherNo = cleanOpsDocId(body?.ptcVoucherNo || body?.voucherNo || '', 64);
  if (!ptcVoucherNo) {
    return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_NO', message: 'Thieu ma Phieu thu cho (PTC).' }, 400, corsHeaders);
  }

  const rawAllocations = Array.isArray(body?.allocations) && body.allocations.length
    ? body.allocations
    : (body?.orderCode ? [{ orderCode: body.orderCode, amount: body?.amount, reason: body?.reason }] : []);

  if (!rawAllocations.length) {
    return jsonResponse(
      { ok: false, error: 'ALLOCATIONS_REQUIRED', message: 'Can chon it nhat 1 ma don hang (TIMESBK...) de chuyen phieu.' },
      400,
      corsHeaders
    );
  }
  if (rawAllocations.length > OPS_CONSTANTS.MAX_RECONCILE_ORDERS_PER_CALL) {
    return jsonResponse(
      {
        ok: false,
        error: 'BATCH_LIMIT_EXCEEDED',
        maxOrdersPerCall: OPS_CONSTANTS.MAX_RECONCILE_ORDERS_PER_CALL,
        received: rawAllocations.length
      },
      400,
      corsHeaders
    );
  }

  const parsedLines = [];
  const seenOrderCodes = new Set();
  for (const item of rawAllocations) {
    const orderCode = cleanOpsDocId(item?.orderCode || '', 48).toUpperCase();
    if (!orderCode || !isStrictInternalOrderCode(orderCode)) {
      return jsonResponse(
        {
          ok: false,
          error: 'INVALID_ORDER_CODE',
          orderCode,
          message: 'Ma don hang phai la ma noi bo hop le (TIMESBK / TIMESTD / TIMESDVL...).'
        },
        400,
        corsHeaders
      );
    }
    if (seenOrderCodes.has(orderCode)) {
      return jsonResponse(
        {
          ok: false,
          error: 'DUPLICATE_ORDER_IN_ALLOCATIONS',
          orderCode,
          message: `Ma don hang ${orderCode} bi lap trong danh sach phan bo.`
        },
        400,
        corsHeaders
      );
    }
    seenOrderCodes.add(orderCode);
    const hasExplicitAmount = item?.amount !== undefined && item?.amount !== null && String(item.amount).trim() !== '';
    const amount = hasExplicitAmount ? Math.round(Number(item.amount) || 0) : null;
    if (hasExplicitAmount && (!Number.isSafeInteger(amount) || amount <= 0)) {
      return jsonResponse(
        { ok: false, error: 'INVALID_AMOUNT', orderCode, message: 'So tien phan bo cho moi don phai la so nguyen > 0.' },
        400,
        corsHeaders
      );
    }
    if (!hasExplicitAmount && rawAllocations.length > 1) {
      return jsonResponse(
        { ok: false, error: 'INVALID_AMOUNT', orderCode, message: 'Khi chia nhieu don, bat buoc nhap so tien cho tung don.' },
        400,
        corsHeaders
      );
    }
    parsedLines.push({
      orderCode,
      amount,
      reason: sanitizeOpsText(item?.reason || '', 300)
    });
  }

  const nowIso = new Date().toISOString();
  const txDate = normalizeIsoDate(body?.txDate || body?.voucherDate, nowIso);
  const note = sanitizeOpsText(body?.note || '', 500);
  const confirmOverpayment = body?.confirmOverpayment === true;
  const clientRequestId = sanitizeOpsText(body?.clientRequestId || body?.idempotencyKey || '', 120);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const ptcDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, ptcVoucherNo);
    const orderDocNames = parsedLines.map((l) => fsDocName(env, OPS_COLLECTIONS.ORDERS, l.orderCode));
    const initialMap = await tx.batchGet([ptcDocName, ...orderDocNames]);

    const ptcSnap = initialMap.get(ptcDocName);
    if (!ptcSnap?.exists || !ptcSnap.data) {
      throw Object.assign(new Error('VOUCHER_NOT_FOUND'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    const ptc = { ...ptcSnap.data, voucherNo: ptcSnap.data.voucherNo || ptcVoucherNo };
    if (normalizeVoucherType(ptc.voucherType) !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) {
      throw Object.assign(new Error('NOT_PENDING_RECEIPT'), { status: 409, code: 'NOT_PENDING_RECEIPT' });
    }
    // Hard v6.11.94 outflow guard: block converting any PTC tainted with OUT direction or linked to an OUT bank tx
    if (isOutflowVoucherOrTxRecord(ptc)) {
      throw Object.assign(
        new Error('Chặn chuyển đổi: Giao dịch chiều CHI (OUT) không được chuyển thành Phiếu thu (PT) cho đơn hàng.'),
        { status: 409, code: 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT' }
      );
    }
    const convertGdId = cleanOpsDocId(ptc.linkedBankTxId || ptc.bankTxId || '', 96);
    if (convertGdId) {
      const gdCheckName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, convertGdId);
      const gdCheckMap = await tx.batchGet([gdCheckName]);
      const gdCheckSnap = gdCheckMap.get(gdCheckName);
      if (gdCheckSnap?.exists && gdCheckSnap.data && isOutflowVoucherOrTxRecord(gdCheckSnap.data)) {
        throw Object.assign(
          new Error('Chặn chuyển đổi: Giao dịch sao kê gốc là chiều CHI (OUT) — tuyệt đối không được chuyển thành Phiếu thu (PT).'),
          { status: 409, code: 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT' }
        );
      }
    }
    if (
      String(ptc.status || '').trim().toLowerCase() === 'classified_booking_2026'
      || isPureBooking2026Record(ptc)
    ) {
      throw Object.assign(
        new Error('Phiếu thu chờ (PTC) đã được phân loại Booking 2026 thuần — không thể chuyển sang đơn hàng 2027.'),
        { status: 409, code: 'PTC_CLASSIFIED_BOOKING_2026' }
      );
    }

    const dataEnv = ptc.dataEnv === 'live' ? 'live' : 'pilot';

    // Layer 1 Idempotency (vreq_*) checked BEFORE ptc.status or counter increments
    const idemKeyId = clientRequestId ? `vreq_${dataEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'convert_pending_to_order',
          dataEnv,
          ptcVoucherNo,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snap = null;
      try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
      return {
        idempotentReplay: true,
        ptc: snap?.ptc || snap?.pendingVoucher || ptc,
        createdVouchers: Array.isArray(snap?.createdVouchers) ? snap.createdVouchers : [],
        bankTransaction: snap?.bankTransaction || null,
        orders: Array.isArray(snap?.orders) ? snap.orders : [],
        carryForwards: Array.isArray(snap?.carryForwards) ? snap.carryForwards : []
      };
    }

    if (String(ptc.status || '').toLowerCase() !== 'pending') {
      throw Object.assign(new Error('PTC_ALREADY_PROCESSED'), { status: 409, code: 'PTC_ALREADY_PROCESSED' });
    }

    const ptcTotal = Math.max(0, Math.round(Number(ptc.amount) || 0));
    const ptcAllocatedBefore = Math.max(0, Math.round(Number(ptc.allocatedAmount) || 0));
    const ptcBooking2026Slice = getBooking2026SliceVnd(ptc, ptcTotal);
    const ptcAllocatable2027 = ptcBooking2026Slice > 0
      ? Math.max(0, ptcTotal - ptcBooking2026Slice)
      : (ptc.allocatable2027Vnd !== undefined && ptc.allocatable2027Vnd !== null
          ? Math.max(0, Math.min(ptcTotal, Math.round(Number(ptc.allocatable2027Vnd) || 0)))
          : ptcTotal);
    const rawPtcRemainingBefore = ptc.remainingAmount !== undefined && ptc.remainingAmount !== null
      ? Math.max(0, Math.round(Number(ptc.remainingAmount) || 0))
      : Math.max(0, ptcTotal - ptcAllocatedBefore);
    const ptcRemainingBefore = ptcBooking2026Slice > 0
      ? Math.max(0, Math.min(rawPtcRemainingBefore, Math.max(0, ptcAllocatable2027 - ptcAllocatedBefore)))
      : rawPtcRemainingBefore;

    if (ptcRemainingBefore <= 0) {
      throw Object.assign(
        new Error(
          ptcBooking2026Slice > 0
            ? 'Phần Booking 2027 của PTC này đã phân bổ hết; phần Booking 2026 còn lại đã bị khóa.'
            : 'PTC_NO_REMAINING_AMOUNT'
        ),
        {
          status: 409,
          code: ptcBooking2026Slice > 0 ? 'BOOKING_2026_PORTION_LOCKED' : 'PTC_NO_REMAINING_AMOUNT'
        }
      );
    }

    const normalizedAllocations = parsedLines.map((l) => ({
      orderCode: l.orderCode,
      amount: l.amount === null ? ptcRemainingBefore : l.amount,
      reason: l.reason
    }));
    const batchTotal = normalizedAllocations.reduce((s, a) => s + a.amount, 0);
    if (batchTotal <= 0) {
      throw Object.assign(new Error('INVALID_AMOUNT'), { status: 400, code: 'INVALID_AMOUNT' });
    }
    if (batchTotal > ptcRemainingBefore) {
      if (ptcBooking2026Slice > 0) {
        throw Object.assign(
          new Error(`Tổng phân bổ (${batchTotal}) vượt quá phần Booking 2027 còn lại (${ptcRemainingBefore}); phần Booking 2026 (${ptcBooking2026Slice}) đã bị khóa.`),
          {
            status: 409,
            code: 'BOOKING_2026_PORTION_LOCKED',
            payload: {
              ptcTotal,
              booking2026AmountVnd: ptcBooking2026Slice,
              allocatable2027Vnd: ptcAllocatable2027,
              ptcRemaining: ptcRemainingBefore,
              requestedTotal: batchTotal
            }
          }
        );
      }
      throw Object.assign(
        new Error(`Tong phan bo (${batchTotal}) vuot qua so du con lai cua phieu cho (${ptcRemainingBefore}).`),
        {
          status: 409,
          code: 'ALLOCATION_EXCEEDS_PTC_REMAINING',
          payload: { ptcRemaining: ptcRemainingBefore, requestedTotal: batchTotal }
        }
      );
    }

    // Strict order lookup + 2-tier overpayment check
    const loadedEntries = [];
    for (const alloc of normalizedAllocations) {
      const ordSnap = initialMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, alloc.orderCode));
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(
          new Error(`Khong tim thay don hang ${alloc.orderCode} trong he thong (khong tu tao don moi).`),
          { status: 404, code: 'ORDER_NOT_FOUND', payload: { orderCode: alloc.orderCode } }
        );
      }
      const order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || alloc.orderCode };
      const ordEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
      if (ordEnv !== dataEnv) {
        throw Object.assign(new Error('DATA_ENV_MISMATCH'), { status: 409, code: 'DATA_ENV_MISMATCH' });
      }
      if (order.isDeleted === true || order.status === 'deleted' || order.status === OPS_ITEM_STATUSES.CANCELLED) {
        throw Object.assign(
          new Error(`Don hang ${order.orderCode} da huy hoac da xoa, khong the gan phieu thu.`),
          { status: 409, code: 'ORDER_NOT_ELIGIBLE', payload: { orderCode: order.orderCode } }
        );
      }
      enforceOrderNotLocked(order);

      const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const ar = Math.max(0, Math.round(Number(order.actualReceived) || 0));
      const refPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const netRec = Math.max(0, ar - refPaid);
      const orderRemaining = Math.max(0, tr - netRec);
      if (alloc.amount > orderRemaining && !confirmOverpayment) {
        throw Object.assign(
          new Error(`So tien gan (${alloc.amount}) vuot Con phai thu (${orderRemaining}) cua don ${order.orderCode}. Can xac nhan thu thua.`),
          {
            status: 409,
            code: 'OVERPAYMENT_CONFIRMATION_REQUIRED',
            payload: {
              orderCode: order.orderCode,
              remainingReceivable: orderRemaining,
              requestedAmount: alloc.amount,
              excessAmount: alloc.amount - orderRemaining
            }
          }
        );
      }
      loadedEntries.push({ alloc, order });
    }

    // Layer 2 Idempotency (txalloc_*) + Reuse existing linkedBankTxId (0 new GDxxxx!)
    const existingGdId = cleanOpsDocId(ptc.linkedBankTxId || ptc.bankTxId || '', 96);
    const txKey = String(ptc.bankTxKey || ptc.tier1RefKey || existingGdId || '').trim();
    const secondReads = [];
    const txAllocKeyByOrder = new Map();
    if (existingGdId) {
      secondReads.push(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, existingGdId));
    }
    if (txKey) {
      for (const { alloc } of loadedEntries) {
        const k = buildTxAllocIdemKey(dataEnv, txKey, alloc.orderCode);
        if (k) {
          txAllocKeyByOrder.set(alloc.orderCode, k);
          secondReads.push(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, k));
        }
      }
    }
    const secondMap = secondReads.length ? await tx.batchGet(secondReads) : new Map();

    for (const [ordCode, txAllocKey] of txAllocKeyByOrder.entries()) {
      const snap = secondMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, txAllocKey));
      if (snap?.exists) {
        throw Object.assign(
          new Error(`Giao dich nay da duoc phan bo vao don ${ordCode} truoc do (chong lap phieu trung).`),
          { status: 409, code: 'DUPLICATE_TX_ORDER_ALLOCATION', payload: { orderCode: ordCode, txAllocKey } }
        );
      }
    }

    const existingGdSnap = existingGdId ? secondMap.get(fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, existingGdId)) : null;
    const existingGd = existingGdSnap?.exists && existingGdSnap.data ? existingGdSnap.data : null;
    if (existingGd) {
      if (
        String(existingGd.status || '').trim().toLowerCase() === 'classified_booking_2026'
        || isPureBooking2026Record(existingGd)
      ) {
        throw Object.assign(
          new Error(`Giao dịch sao kê ${existingGdId} đã được phân loại Booking 2026 thuần — không thể chuyển sang đơn hàng 2027.`),
          { status: 409, code: 'BANK_TX_IS_BOOKING_2026' }
        );
      }
      const gdAmtCheck = Math.max(0, Math.round(Number(existingGd.amount) || ptcTotal));
      const gdSliceCheck = getBooking2026SliceVnd(existingGd, gdAmtCheck);
      if (gdSliceCheck > 0) {
        const gdAllocBefore = Math.max(0, Math.round(Number(existingGd.allocatedAmount) || 0));
        const gdAllocatable2027 = Math.max(0, gdAmtCheck - gdSliceCheck);
        if (gdAllocBefore + batchTotal > gdAllocatable2027) {
          throw Object.assign(
            new Error(`Tổng phân bổ (${batchTotal}) vượt quá phần Booking 2027 còn lại (${Math.max(0, gdAllocatable2027 - gdAllocBefore)}) trên giao dịch ${existingGdId}.`),
            {
              status: 409,
              code: 'BOOKING_2026_PORTION_LOCKED',
              payload: {
                txId: existingGdId,
                txAmount: gdAmtCheck,
                booking2026AmountVnd: gdSliceCheck,
                allocatable2027Vnd: gdAllocatable2027,
                remaining2027Vnd: Math.max(0, gdAllocatable2027 - gdAllocBefore),
                requestedTotal: batchTotal
              }
            }
          );
        }
      }
    }
    const gdTxId = existingGdId || await allocatePaddedCounterInTx(tx, env, dataEnv, 'GD', { minDigits: 4, defaultStart: 1 });

    // Batch-allocate N PT numbers in ONE counter read-write starting at 1001
    const cfgPrefixPt = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPt, 'PT');
    const ptNos = await allocateCounterBatchInTx(tx, env, dataEnv, cfgPrefixPt, loadedEntries.length, { defaultStart: 1001 });

    const accountGroup = resolveDefaultAccountGroup(
      body?.accountGroup || ptc.accountGroup || '',
      ptc.paymentMethod || 'bank_transfer'
    );
    const groupBit = ACCOUNT_GROUP_BITS[accountGroup] || 0;
    const bankAccount = sanitizeOpsText(body?.bankAccount || ptc.bankAccount || '', 160);
    const createdVouchers = [];
    const updatedOrderSnapshots = [];
    const carryForwards = [];
    const pushPayloads = [];
    const stamp = Date.now();
    const willExhaustPtc = Math.max(0, ptcAllocatable2027 - (ptcAllocatedBefore + batchTotal)) === 0;

    for (let i = 0; i < loadedEntries.length; i++) {
      const { alloc, order } = loadedEntries[i];
      const ptNo = ptNos[i];
      const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const actualReceivedBefore = Math.max(0, Math.round(Number(order.actualReceived) || 0));
      const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const actualReceivedAfter = actualReceivedBefore + alloc.amount;
      const netRecAfter = Math.max(0, actualReceivedAfter - refundPaid);
      const remainingReceivableAfter = Math.max(0, tr - netRecAfter);
      const customerRefundRequired = Math.max(0, actualReceivedAfter - tr);
      const customerRefundRemaining = Math.max(0, netRecAfter - tr);

      const carryForward = await recordCarryForwardIfClosedInTx(tx, env, {
        dataEnv,
        voucherDate: txDate,
        sourceVoucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        amount: alloc.amount,
        signedAmount: alloc.amount,
        businessCategory: ptc.businessCategory || BUSINESS_CATEGORIES.ORDER_RECEIPT,
        orderCode: order.orderCode,
        reason: alloc.reason || `Thanh toan cho don hang ${order.orderCode}`,
        actor,
        nowIso
      });
      if (carryForward) carryForwards.push(carryForward);

      const payerName = sanitizeOpsText(
        ptc.payerName || ptc.partyName || order.guestRepName || order.ctvName || '',
        160
      );
      const receiptDoc = {
        voucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        voucherScope: VOUCHER_SCOPES.ORDER_PAYMENT,
        businessCategory: ptc.businessCategory || BUSINESS_CATEGORIES.ORDER_RECEIPT,
        accountGroup,
        accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
        dataEnv,
        orderCode: order.orderCode,
        orderGuestRepName: String(order.guestRepName || ''),
        salesEmail: String(order.salesEmail || ''),
        branch: String(order.branch || ptc.branch || actor.branch || ''),
        fundLabel: String(ptc.fundLabel || ''),
        supplierCode: String(ptc.supplierCode || ''),
        sourcePtcVoucherNo: ptcVoucherNo,
        bankTxId: gdTxId,
        linkedBankTxId: gdTxId,
        bankTxKey: txKey,
        orderTotalReceivableAtIssue: tr,
        actualReceivedBefore,
        actualReceivedAfter,
        remainingReceivableAfter,
        amount: alloc.amount,
        signedAmount: alloc.amount,
        partyName: payerName,
        payerName,
        receiverName: '',
        reason: alloc.reason || `Thanh toán cho đơn hàng ${order.orderCode}`,
        paymentMethod: ptc.paymentMethod || 'bank_transfer',
        bankAccount,
        voucherDate: txDate,
        txDate,
        note: note || String(ptc.note || ''),
        status: 'active',
        isVerified: true,
        verificationStatus: 'verified',
        verifiedAt: nowIso,
        verifiedBy: actor.email,
        exportablePdf: true,
        appliedToOrderCash: true,
        overpaymentConfirmed: Boolean(confirmOverpayment && customerRefundRemaining > 0),
        isCarryForwardAdjustment: Boolean(carryForward),
        carryForwardFromPeriod: carryForward?.sourcePeriodYm || '',
        carryForwardToPeriod: carryForward?.targetOpenPeriodYm || '',
        createdBy: actor.email,
        createdByName: actor.name,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptNo, receiptDoc);
      createdVouchers.push(receiptDoc);

      const allocId = cleanOpsDocId(`alloc_${gdTxId}_${order.orderCode}_${stamp}_${i}`, 120);
      tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, {
        allocationId: allocId,
        txId: gdTxId,
        voucherNo: ptNo,
        sourcePtcVoucherNo: ptcVoucherNo,
        orderCode: order.orderCode,
        dataEnv,
        direction: 'IN',
        amount: alloc.amount,
        status: ALLOCATION_STATUSES.ACTIVE,
        accountGroup,
        bankAccount,
        txDate,
        note: note || `Chuyen tu ${ptcVoucherNo}`,
        allocatedBy: actor.email,
        allocatedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      });

      const txAllocKey = txAllocKeyByOrder.get(order.orderCode);
      if (txAllocKey) {
        tx.set(OPS_COLLECTIONS.IDEMPOTENCY, txAllocKey, {
          idempotencyKey: txAllocKey,
          action: 'tx_order_allocation',
          dataEnv,
          txKey,
          txId: gdTxId,
          orderCode: order.orderCode,
          voucherNo: ptNo,
          sourcePtcVoucherNo: ptcVoucherNo,
          amount: alloc.amount,
          createdBy: actor.email,
          createdAt: nowIso
        });
      }

      const nextOrder = { ...order };
      const prevMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));
      nextOrder.actualReceived = actualReceivedAfter;
      nextOrder.netCustomerReceived = netRecAfter;
      nextOrder.remainingReceivable = remainingReceivableAfter;
      nextOrder.customerRefundRequired = customerRefundRequired;
      nextOrder.customerRefundRemaining = customerRefundRemaining;
      nextOrder.confirmedAccountMask = prevMask | groupBit;
      nextOrder.crmCashEvents = appendCrmCashEvent(nextOrder, {
        id: ptNo,
        type: 'RECEIPT',
        date: txDate,
        amountVnd: alloc.amount
      });
      if (willExhaustPtc) {
        nextOrder.activePendingPtcNos = mergeActivePendingPtcNos(order.activePendingPtcNos, { remove: ptcVoucherNo });
      }

      const items = await loadOrderItemsInTx(tx, env, nextOrder);
      if (items.length > 0) {
        const fin = computeOrderNetAndProfit(nextOrder, items);
        nextOrder.netCustomerReceived = fin.netCustomerReceived;
        nextOrder.remainingReceivable = fin.remainingReceivable;
        nextOrder.customerRefundRequired = fin.customerRefundRequired;
        nextOrder.customerRefundRemaining = fin.customerRefundRemaining;
        nextOrder.status = deriveOrderStatusFromItems(nextOrder, items);
      } else if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && tr > 0 && netRecAfter >= tr && customerRefundRemaining === 0) {
        nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
      }

      const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);
      updatedOrderSnapshots.push(toOrderFinanceSnapshot(syncedOrder, actor));

      const ownerEmail = String(syncedOrder.salesEmail || syncedOrder.createdBy || '').trim().toLowerCase();
      const ownerStaffId = normalizeCanonicalStaffId(syncedOrder.salesStaffId || syncedOrder.staffId || '');
      let ownerUid = String(syncedOrder.salesUid || syncedOrder.ownerUid || '').trim();
      if (!ownerUid && ownerStaffId) {
        const spName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, ownerStaffId);
        const spSnap = (await tx.batchGet([spName]).catch(() => new Map())).get(spName);
        ownerUid = String(spSnap?.data?.uid || (Array.isArray(spSnap?.data?.linkedUids) ? spSnap.data.linkedUids[0] : '') || '').trim();
      }
      if (ownerUid || ownerEmail || ownerStaffId) {
        const remainingAfter = Math.max(0, Math.round(Number(syncedOrder.remainingReceivable) || 0));
        const notifDoc = buildTingeePushNotificationDoc({
          dataEnv,
          ptNo,
          orderCode: syncedOrder.orderCode,
          ownerUid,
          ownerEmail,
          ownerStaffId,
          branchCode: formatCanonicalBranchCode(syncedOrder.branchCode || syncedOrder.branch || ''),
          amountReceived: alloc.amount,
          remainingReceivable: remainingAfter,
          paidFull: remainingAfter === 0 && alloc.amount > 0,
          receiptSource: 'bank_transfer',
          source: 'ptc_allocation',
          txCode: String(ptc.bankRef || ptc.bankTxRef || ''),
          actorEmail: actor.email,
          actorName: actor.name || 'Kế toán tổng hợp',
          nowIso
        });
        tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notifDoc.notificationId, notifDoc);
        pushPayloads.push({
          dataEnv,
          ptNo,
          orderCode: syncedOrder.orderCode,
          ownerUid,
          ownerEmail,
          ownerStaffId,
          amountReceived: alloc.amount,
          remainingReceivable: remainingAfter,
          paidFull: remainingAfter === 0 && alloc.amount > 0,
          receiptSource: 'bank_transfer',
          source: 'ptc_allocation'
        });
      }
    }

    // Update existing GDxxxx (or create 1 if PTC was manual with no linkedBankTxId)
    const gdTotalAmt = existingGd ? Math.max(0, Math.round(Number(existingGd.amount) || ptcTotal)) : ptcTotal;
    const effectiveGd2026Slice = existingGd
      ? Math.max(
          getBooking2026SliceVnd(existingGd, gdTotalAmt),
          gdTotalAmt === ptcTotal ? ptcBooking2026Slice : 0
        )
      : ptcBooking2026Slice;
    const gdAllocatable2027 = Math.max(0, gdTotalAmt - effectiveGd2026Slice);
    const prevGdAllocated = existingGd ? Math.max(0, Math.round(Number(existingGd.allocatedAmount) || 0)) : 0;
    const nextGdAllocated = Math.min(gdAllocatable2027, prevGdAllocated + batchTotal);
    const nextGdRemaining = Math.max(0, gdAllocatable2027 - nextGdAllocated);
    const prevGdLinkedNos = Array.isArray(existingGd?.linkedVoucherNos) ? existingGd.linkedVoucherNos : [];
    const nextGdLinkedNos = Array.from(new Set([...prevGdLinkedNos, ...ptNos]));
    const prevGdOrders = Array.isArray(existingGd?.allocatedOrderCodes) ? existingGd.allocatedOrderCodes : [];
    const nextGdOrders = Array.from(new Set([...prevGdOrders, ...loadedEntries.map((e) => e.order.orderCode)]));

    const bankTxDoc = existingGd
      ? {
          ...existingGd,
          txId: gdTxId,
          canonicalTxCode: existingGd.canonicalTxCode || gdTxId,
          allocatedAmount: nextGdAllocated,
          remainingAmount: nextGdRemaining,
          status: nextGdRemaining === 0 ? 'allocated' : 'partial',
          linkedVoucherNo: ptNos[ptNos.length - 1] || existingGd.linkedVoucherNo || '',
          linkedVoucherNos: nextGdLinkedNos,
          allocatedOrderCodes: nextGdOrders,
          orderCode: existingGd.orderCode || loadedEntries[0].order.orderCode,
          updatedAt: nowIso
        }
      : {
          txId: gdTxId,
          canonicalTxCode: gdTxId,
          dataEnv,
          direction: 'IN',
          amount: ptcTotal,
          allocatedAmount: nextGdAllocated,
          remainingAmount: nextGdRemaining,
          status: nextGdRemaining === 0 ? 'allocated' : 'partial',
          accountGroup,
          bankAccount,
          txRef: sanitizeOpsText(body?.bankTxRef || ptc.bankTxRef || '', 120),
          txDate,
          description: String(ptc.reason || `Chuyen tu ${ptcVoucherNo}`),
          sourceType: 'ptc_conversion',
          sourcePtcVoucherNo: ptcVoucherNo,
          linkedPtcVoucherNo: ptcVoucherNo,
          linkedVoucherNo: ptNos[ptNos.length - 1] || '',
          linkedVoucherNos: nextGdLinkedNos,
          allocatedOrderCodes: nextGdOrders,
          orderCode: loadedEntries[0].order.orderCode,
          importedBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
    tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, gdTxId, bankTxDoc);

    // Keep 1 original PTC tracking allocatedAmount / remainingAmount (no child PTCs!)
    const nextPtcAllocated = ptcAllocatedBefore + batchTotal;
    const nextPtcRemaining = Math.max(0, ptcAllocatable2027 - nextPtcAllocated);
    const nextPtcStatus = nextPtcRemaining === 0 ? 'approved' : 'pending';
    const prevApprovedNos = Array.isArray(ptc.approvedVoucherNos)
      ? ptc.approvedVoucherNos
      : (ptc.approvedVoucherNo ? [ptc.approvedVoucherNo] : []);
    const nextApprovedNos = [...prevApprovedNos, ...ptNos];

    const updatedPtc = {
      ...ptc,
      status: nextPtcStatus,
      exportablePdf: false,
      allocatedAmount: nextPtcAllocated,
      remainingAmount: nextPtcRemaining,
      approvedVoucherNo: nextApprovedNos[nextApprovedNos.length - 1] || '',
      approvedVoucherNos: nextApprovedNos,
      linkedBankTxId: gdTxId,
      bankTxId: gdTxId,
      ...(nextPtcStatus === 'approved'
        ? { approvedBy: actor.email, approvedByName: actor.name, approvedAt: nowIso }
        : {}),
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptcVoucherNo, updatedPtc);

    if (idem && !idem.alreadyExists) {
      idem.commitClaim({
        ptc: updatedPtc,
        pendingVoucher: updatedPtc,
        createdVouchers,
        bankTransaction: bankTxDoc,
        orders: updatedOrderSnapshots,
        carryForwards
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'convert_pending_to_order',
      entityType: 'voucher',
      entityId: ptcVoucherNo,
      dataEnv,
      detail: {
        ptcVoucherNo,
        gdTxId,
        reusedExistingGd: Boolean(existingGd),
        createdPtNos: ptNos,
        allocations: normalizedAllocations.map((a) => ({ orderCode: a.orderCode, amount: a.amount })),
        batchTotal,
        nextPtcRemaining,
        nextPtcStatus,
        confirmOverpayment
      }
    });

    return {
      idempotentReplay: false,
      ptc: updatedPtc,
      createdVouchers,
      bankTransaction: bankTxDoc,
      orders: updatedOrderSnapshots,
      carryForwards,
      pushPayloads
    };
  }, { fetcher });

  let webPushResults = [];
  if (!txResult.idempotentReplay && Array.isArray(txResult.pushPayloads) && txResult.pushPayloads.length > 0) {
    const pushPromise = (async () => {
      const dispatched = await Promise.all(
        txResult.pushPayloads.map((p) =>
          dispatchReceiptNotificationAfterCommit(
            env,
            saToken,
            { ...p, writeBellDoc: false, skipStampBump: true },
            { fetcher, nowIso }
          ).catch(() => ({ ok: false, error: 'PUSH_SEND_ERROR', orderCode: p.orderCode, owner: p }))
        )
      );
      const recipientIdentities = [];
      const seenRec = new Set();
      dispatched.forEach((d, idx) => {
        const o = d?.owner || txResult.pushPayloads[idx] || {};
        const uid = String(o.ownerUid || '').trim();
        const email = String(o.ownerEmail || '').trim().toLowerCase();
        const staffId = normalizeCanonicalStaffId(o.ownerStaffId || '');
        if (uid || email || staffId) {
          const key = `${uid}|${email}|${staffId}`;
          if (!seenRec.has(key)) {
            seenRec.add(key);
            recipientIdentities.push({ uid, email, staffId });
          }
        }
      });
      if (recipientIdentities.length > 0) {
        await bumpNotifStamp(
          env,
          saToken,
          {
            dataEnv: txResult.pushPayloads[0]?.dataEnv || config.activeDataEnv,
            recipientIdentities,
            eventType: TINGEE_PAYMENT_NOTIFICATION_TYPE
          },
          fetcher
        ).catch(() => {});
      }
      return dispatched.map((d) => d?.webPush || d);
    })();
    if (typeof waitUntil === 'function') {
      waitUntil(pushPromise);
      webPushResults = txResult.pushPayloads.map((p) => ({ queued: true, orderCode: p.orderCode, ptNo: p.ptNo }));
    } else {
      webPushResults = await pushPromise;
    }
  }

  return jsonResponse({
    ok: true,
    webPushResults,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    ptc: txResult.ptc,
    pendingVoucher: txResult.ptc,
    createdVouchers: txResult.createdVouchers,
    receiptVouchers: txResult.createdVouchers,
    receiptVoucher: txResult.createdVouchers[0] || null,
    bankTransaction: txResult.bankTransaction,
    orders: txResult.orders,
    order: txResult.orders[0] || null,
    carryForwardAdjustments: txResult.carryForwards
  }, 200, corsHeaders);
}

async function handleCreateFundTransfer(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi co quyen lap phieu chuyen quy / tat toan thu ho - ung ho (CQ).'
    );
  }

  const raw = (body?.transfer && typeof body.transfer === 'object')
    ? body.transfer
    : ((body?.voucher && typeof body.voucher === 'object') ? body.voucher : (body || {}));
  const amount = Math.round(Number(raw.amount) || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return jsonResponse({ ok: false, error: 'INVALID_AMOUNT', message: 'So tien chuyen quy phai lon hon 0.' }, 400, corsHeaders);
  }

  const fromAccountGroup = normalizeAccountGroup(raw.fromAccountGroup || '');
  const toAccountGroup = normalizeAccountGroup(raw.toAccountGroup || '');
  if (!fromAccountGroup || !toAccountGroup) {
    return jsonResponse(
      { ok: false, error: 'ACCOUNT_GROUPS_REQUIRED', message: 'Bat buoc chon Nguon tien (fromAccountGroup) va Dich tien (toAccountGroup).' },
      400,
      corsHeaders
    );
  }

  const rawCat = String(raw.businessCategory || '').trim().toUpperCase();
  const businessCategory = TRANSFER_CATEGORIES.has(rawCat) ? rawCat : BUSINESS_CATEGORIES.INTERNAL_FUND_MOVE;
  const refVoucherNo = cleanOpsDocId(raw.refVoucherNo || '', 64);
  const bankTxId = cleanOpsDocId(raw.bankTxId || raw.linkedTxId || body?.bankTxId || body?.linkedTxId || '', 96);
  const fromBankAccount = sanitizeOpsText(raw.fromBankAccount || '', 160);
  const toBankAccount = sanitizeOpsText(raw.toBankAccount || '', 160);
  const partyName = sanitizeOpsText(raw.partyName || '', 160);
  const reason = sanitizeOpsText(raw.reason || raw.description || 'Chuyen quy noi bo / tat toan thu ho - ung ho', 500);
  const note = sanitizeOpsText(raw.note || '', 500);
  const nowIso = new Date().toISOString();
  const voucherDate = normalizeIsoDate(raw.voucherDate, nowIso);
  const dataEnv = raw.dataEnv === 'live' ? 'live' : (raw.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    let refVoucher = null;
    if (refVoucherNo) {
      const refName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, refVoucherNo);
      const refMap = await tx.batchGet([refName]);
      const refSnap = refMap.get(refName);
      if (refSnap?.exists && refSnap.data) {
        refVoucher = refSnap.data;
      }
    }

    const voucherNo = await allocatePaddedCounterInTx(tx, env, dataEnv, 'CQ', { minDigits: 4, defaultStart: 1 });
    const cqDoc = {
      voucherNo,
      voucherType: EXTENDED_VOUCHER_TYPES.FUND_TRANSFER,
      voucherScope: 'fund_transfer',
      businessCategory,
      accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
      excludeFromRevenueAndExpense: true,
      dataEnv,
      orderCode: '',
      fromAccountGroup,
      toAccountGroup,
      accountGroup: fromAccountGroup,
      fromBankAccount,
      toBankAccount,
      refVoucherNo,
      bankTxId,
      amount,
      signedAmount: 0,
      partyName,
      reason,
      voucherDate,
      note,
      branch: String(actor.branch || ''),
      status: 'active',
      appliedToOrderCash: false,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, cqDoc);

    if (refVoucher && refVoucherNo) {
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, refVoucherNo, {
        ...refVoucher,
        settledByTransferNo: voucherNo,
        settlementStatus: 'settled',
        settledAt: nowIso,
        updatedAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'voucher_create_fund_transfer',
      entityType: 'voucher',
      entityId: voucherNo,
      dataEnv,
      detail: {
        voucherNo,
        businessCategory,
        fromAccountGroup,
        toAccountGroup,
        refVoucherNo,
        bankTxId,
        amount
      }
    });

    return { voucherNo, voucher: cqDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    voucherNo: txResult.voucherNo,
    voucher: txResult.voucher
  }, 200, corsHeaders);
}

async function handleCreateAdjustmentVoucher(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi co quyen lap phieu dieu chinh (Founder chi xem).'
    );
  }

  const raw = (body?.adjustment && typeof body.adjustment === 'object') ? body.adjustment : (body || {});
  const rawImpact = String(raw.accountingImpact || '').trim().toUpperCase();
  if (rawImpact && !VALID_IMPACTS.has(rawImpact)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_ACCOUNTING_IMPACT', message: 'accountingImpact phai la CASH_ONLY, REVENUE_ADJUST hoac COST_ADJUST.' },
      400,
      corsHeaders
    );
  }
  const accountingImpact = normalizeAccountingImpact(VOUCHER_TYPES.ADJUSTMENT, rawImpact || ACCOUNTING_IMPACTS.CASH_ONLY);

  const signedAmount = Math.round(Number(raw.signedAmount ?? raw.amount) || 0);
  if (!Number.isFinite(signedAmount) || signedAmount === 0) {
    return jsonResponse(
      { ok: false, error: 'INVALID_AMOUNT', message: 'signedAmount cua phieu dieu chinh phai khac 0.' },
      400,
      corsHeaders
    );
  }

  const reason = sanitizeOpsText(raw.reason || raw.description || '', 500);
  if (reason.length < 3) {
    return jsonResponse(
      { ok: false, error: 'REASON_REQUIRED', message: 'Bat buoc nhap ly do dieu chinh (toi thieu 3 ky tu).' },
      400,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(raw.orderCode || body?.orderCode || '').toUpperCase();
  const refVoucherNo = cleanOpsDocId(raw.refVoucherNo || '');
  const nowIso = new Date().toISOString();
  const voucherDate = normalizeIsoDate(raw.voucherDate, nowIso);
  const partyName = sanitizeOpsText(raw.partyName || '', 160);
  const note = sanitizeOpsText(raw.note || '', 500);
  const clientRequestId = sanitizeOpsText(
    raw.clientRequestId || body?.clientRequestId || raw.idempotencyKey || body?.idempotencyKey || '',
    120
  );

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    let order = null;
    if (orderCode) {
      const ordDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const ordMap = await tx.batchGet([ordDocName]);
      const ordSnap = ordMap.get(ordDocName);
      if (!ordSnap?.exists || !ordSnap.data) {
        throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
    }

    const dataEnv = order
      ? (order.dataEnv === 'live' ? 'live' : 'pilot')
      : (raw.dataEnv === 'live' ? 'live' : (raw.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv));

    const idemKeyId = clientRequestId ? `vreq_${dataEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'create_adjustment',
          dataEnv,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snap = null;
      try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
      return {
        idempotentReplay: true,
        voucherNo: snap?.voucherNo || '',
        voucher: snap?.voucher || null,
        carryForward: snap?.carryForwardAdjustment || null
      };
    }

    if (order) {
      enforceOrderNotLocked(order);
    }

    const [voucherNo] = await allocateCounterBatchInTx(tx, env, dataEnv, 'ADJ', 1, { defaultStart: 1001 });
    const carryForward = await recordCarryForwardIfClosedInTx(tx, env, {
      dataEnv,
      voucherDate,
      sourceVoucherNo: voucherNo,
      voucherType: VOUCHER_TYPES.ADJUSTMENT,
      amount: Math.abs(signedAmount),
      signedAmount,
      businessCategory: accountingImpact,
      orderCode: order ? order.orderCode : '',
      reason,
      actor,
      nowIso
    });

    const voucherDoc = {
      voucherNo,
      voucherType: VOUCHER_TYPES.ADJUSTMENT,
      accountingImpact,
      dataEnv,
      orderCode: order ? order.orderCode : '',
      orderGuestRepName: order ? String(order.guestRepName || '') : '',
      salesEmail: order ? String(order.salesEmail || '') : '',
      branch: order ? String(order.branch || '') : String(actor.branch || ''),
      amount: Math.abs(signedAmount),
      signedAmount,
      refVoucherNo,
      partyName: partyName || (order ? sanitizeOpsText(order.guestRepName || '', 160) : ''),
      reason,
      voucherDate,
      note,
      status: 'active',
      appliedToOrderCash: false,
      isCarryForwardAdjustment: Boolean(carryForward),
      carryForwardFromPeriod: carryForward?.sourcePeriodYm || '',
      carryForwardToPeriod: carryForward?.targetOpenPeriodYm || '',
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, voucherDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'voucher_create_adjustment',
      entityType: 'voucher',
      entityId: voucherNo,
      dataEnv,
      detail: {
        accountingImpact,
        signedAmount,
        orderCode: voucherDoc.orderCode,
        refVoucherNo,
        reason,
        carryForwardToPeriod: carryForward?.targetOpenPeriodYm || ''
      }
    });

    if (idem && !idem.alreadyExists) {
      idem.commitClaim({
        voucherNo,
        voucher: voucherDoc,
        carryForwardAdjustment: carryForward
      });
    }

    return { idempotentReplay: false, voucherNo, voucher: voucherDoc, carryForward };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    voucherNo: txResult.voucherNo,
    voucher: txResult.voucher,
    carryForwardAdjustment: txResult.carryForward
  }, 200, corsHeaders);
}

async function handleVoidVoucher(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi co quyen huy phieu thu cho (PTC) hoac chung tu.'
    );
  }

  const voucherNo = cleanOpsDocId(body?.voucherNo || body?.ptcVoucherNo || '', 64);
  if (!voucherNo) {
    return jsonResponse({ ok: false, error: 'MISSING_VOUCHER_NO', message: 'Thieu ma phieu can huy.' }, 400, corsHeaders);
  }
  const voidReason = sanitizeOpsText(body?.reason || body?.note || '', 400);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const vDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo);
    const vMap = await tx.batchGet([vDocName]);
    const vSnap = vMap.get(vDocName);
    if (!vSnap?.exists || !vSnap.data) {
      throw Object.assign(new Error('VOUCHER_NOT_FOUND'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    const existing = { ...vSnap.data, voucherNo: vSnap.data.voucherNo || voucherNo };
    const vt = normalizeVoucherType(existing.voucherType);
    const dataEnv = existing.dataEnv === 'live' ? 'live' : 'pilot';

    if (String(existing.status || '').toLowerCase() === 'voided') {
      return { alreadyVoided: true, voucher: { ...existing, exportablePdf: false }, orders: [] };
    }
    if (String(existing.sourceType || '').trim().toLowerCase().startsWith('payroll_') || existing.payrollObligationId || existing.obligationId) {
      throw Object.assign(
        new Error('Chứng từ phát sinh từ Bảng lương đã chốt — không được hủy trực tiếp làm mất nghĩa vụ lương/BH/thuế. Vui lòng tạo điều chỉnh chênh lệch ở kỳ sau.'),
        { status: 409, code: 'PAYROLL_VOUCHER_LOCKED' }
      );
    }

    const candidateOrderCodes = new Set();
    const primaryOrderCode = cleanOpsDocId(existing.orderCode || '', 48).toUpperCase();
    if (primaryOrderCode) candidateOrderCodes.add(primaryOrderCode);
    if (Array.isArray(existing.suggestedOrderCodes)) {
      for (const c of existing.suggestedOrderCodes) {
        const clean = cleanOpsDocId(c || '', 48).toUpperCase();
        if (clean) candidateOrderCodes.add(clean);
      }
    }

    const orderCodes = Array.from(candidateOrderCodes);
    const updatedOrders = [];
    if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT && orderCodes.length > 0) {
      const ordSnapMap = await tx.batchGet(orderCodes.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c)));
      for (const c of orderCodes) {
        const oSnap = ordSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
        if (!oSnap?.exists || !oSnap.data) continue;
        const ord = { ...oSnap.data, orderCode: oSnap.data.orderCode || c };
        const nextPtcNos = mergeActivePendingPtcNos(ord.activePendingPtcNos, { remove: voucherNo });
        const synced = await syncOrderAndIndexInTx(tx, env, { ...ord, activePendingPtcNos: nextPtcNos });
        updatedOrders.push(toOrderFinanceSnapshot(synced, actor));
      }
    }

    const voidedVoucher = {
      ...existing,
      status: 'voided',
      exportablePdf: false,
      voidReason,
      voidedBy: actor.email,
      voidedByName: actor.name,
      voidedAt: nowIso,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, voidedVoucher);

    appendOpsAuditInTx(tx, {
      actor,
      action: vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT ? 'cancel_pending_receipt' : 'voucher_void',
      entityType: 'voucher',
      entityId: voucherNo,
      dataEnv,
      detail: {
        voucherNo,
        voucherType: vt,
        orderCodes,
        voidReason
      }
    });

    return { alreadyVoided: false, voucher: voidedVoucher, orders: updatedOrders };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    alreadyVoided: Boolean(txResult.alreadyVoided),
    voucherNo,
    voucher: txResult.voucher,
    orders: txResult.orders,
    order: txResult.orders[0] || null
  }, 200, corsHeaders);
}

/**
 * 100% READ-ONLY PDF payload fetcher: ZERO Firestore writes, ZERO mutation to actualReceived/actualPaid.
 * Backdoor #3 guard: hard 403 VOUCHER_FORBIDDEN for Sales requesting PC/CQ/COST_ADJUST/operating_expense PDF;
 * strips actualPaid from order snapshot for Sales.
 */
async function handleGetPdfData(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const voucherNo = cleanOpsDocId(body?.voucherNo || body?.id || '');
  if (!voucherNo) {
    return jsonResponse(
      { ok: false, error: 'MISSING_VOUCHER_NO', message: 'Thieu so phieu (voucherNo).' },
      400,
      corsHeaders
    );
  }

  const voucherSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, fetcher);
  if (!voucherSnap?.data) {
    return jsonResponse(
      { ok: false, error: 'VOUCHER_NOT_FOUND', message: `Khong tim thay phieu ${voucherNo}.` },
      404,
      corsHeaders
    );
  }

  const voucher = { ...voucherSnap.data, voucherNo: voucherSnap.data.voucherNo || voucherNo };
  const vt = normalizeVoucherType(voucher.voucherType);
  if (!canActorSeeActualPaid(actor) && isPaymentSensitiveVoucher(voucher)) {
    return jsonResponse(
      {
        ok: false,
        error: 'VOUCHER_FORBIDDEN',
        message: 'Vai tro Sales khong co quyen xem hoac in phieu chi (PC), chuyen quy (CQ) hoac dieu chinh gia von.'
      },
      403,
      corsHeaders
    );
  }

  const staffBranchByEmail = await loadStaffBranchByEmailMap(env, saToken, actor, fetcher);
  const scopeOpts = staffBranchByEmail ? { staffBranchByEmail } : {};

  let orderObj = null;
  if (voucher.orderCode) {
    const orderCode = cleanOpsDocId(voucher.orderCode).toUpperCase();
    const orderSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher).catch(() => null);
    if (orderSnap?.data) {
      orderObj = { ...orderSnap.data, orderCode: orderSnap.data.orderCode || orderCode };
      if (!canActorViewOrder(actor, orderObj, scopeOpts)) {
        return jsonResponse(
          { ok: false, error: 'FORBIDDEN', message: 'Ban khong co quyen xuat phieu cua don hang nay.' },
          403,
          corsHeaders
        );
      }
    } else if (!canActorViewVoucher(actor, voucher, scopeOpts)) {
      return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403, corsHeaders);
    }
  } else if (!canActorViewVoucher(actor, voucher, scopeOpts)) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403, corsHeaders);
  }

  if (!computeVoucherExportablePdf({ ...voucher, voucherType: vt })) {
    return jsonResponse(
      {
        ok: false,
        error: 'VOUCHER_NOT_EXPORTABLE',
        reason: UNVERIFIED_RECEIPT_PDF_REASON,
        exportablePdf: false,
        isVerified: false,
        voucherNo: voucher.voucherNo,
        voucherType: vt,
        status: String(voucher.status || ''),
        order: orderObj ? { orderCode: String(orderObj.orderCode || '') } : null,
        message: 'Phiếu thu chưa xác nhận tiền về (hoặc phiếu thu chờ / đã hủy) không được phép xuất PDF.'
      },
      403,
      corsHeaders
    );
  }

  const fundAccountGroup = resolveCanonicalFundAccountGroup(
    voucher.fundAccountGroup || voucher.accountGroup || '',
    voucher.paymentMethod || ''
  );
  const paymentMethodDisplay = formatPaymentMethodVi(
    voucher.paymentMethod || '',
    fundAccountGroup,
    voucher.bankAccount || ''
  );

  if (vt === VOUCHER_TYPES.RECEIPT) {
    const rawReceiptPdf = sanitizeReceiptPdfPayload(voucher, orderObj, {
      companyName: 'CÔNG TY TNHH DU LỊCH TIMES TRAVEL',
      address: 'Hà Nội · Đà Nẵng · Phú Thọ',
      hotline: '0348.191.188',
      website: 'https://ctv.timestravel.vn'
    });
    const receiptPdf = {
      ...rawReceiptPdf,
      paymentMethod: paymentMethodDisplay,
      paymentMethodLabel: paymentMethodDisplay,
      fundAccountGroup,
      isVerified: true
    };
    const safeVoucher = {
      voucherNo: receiptPdf.voucherNo,
      voucherType: receiptPdf.voucherType,
      voucherDate: receiptPdf.receiptDate,
      receiptDate: receiptPdf.receiptDate,
      dataEnv: voucher.dataEnv === 'live' ? 'live' : 'pilot',
      orderCode: receiptPdf.orderCode,
      partyName: receiptPdf.payerName,
      payerName: receiptPdf.payerName,
      paymentMethod: paymentMethodDisplay,
      paymentMethodLabel: paymentMethodDisplay,
      fundAccountGroup,
      amount: receiptPdf.amount,
      amountInWords: receiptPdf.amountInWords,
      reason: receiptPdf.reason,
      remainingReceivableAfter: receiptPdf.remainingReceivableAfter,
      remainingLabel: receiptPdf.remainingLabel,
      orderTotalReceivable: receiptPdf.orderTotalReceivable,
      isSnapshotRemaining: receiptPdf.isSnapshotRemaining,
      createdByName: receiptPdf.issuedByName,
      issuedByName: receiptPdf.issuedByName,
      vatDisclaimer: receiptPdf.vatDisclaimer,
      status: String(voucher.status || 'active'),
      isVerified: true,
      exportablePdf: true
    };
    const safeOrder = orderObj
      ? {
          orderCode: String(orderObj.orderCode || ''),
          guestRepName: String(orderObj.guestRepName || ''),
          guestPhone: String(orderObj.guestPhone || ''),
          primaryServiceName: String(orderObj.primaryServiceName || ''),
          checkIn: String(orderObj.checkIn || ''),
          checkOut: String(orderObj.checkOut || ''),
          totalReceivable: receiptPdf.orderTotalReceivable,
          remainingReceivable: receiptPdf.remainingReceivableAfter
        }
      : null;
    return jsonResponse({
      ok: true,
      readOnly: true,
      exportablePdf: true,
      voucher: safeVoucher,
      receiptPdf,
      remainingReceivableAfter: receiptPdf.remainingReceivableAfter,
      order: safeOrder,
      companyProfile: {
        name: 'CONG TY TNHH DU LICH TIMES TRAVEL',
        displayName: receiptPdf.brand.companyName,
        shortName: 'Times Travel',
        address: receiptPdf.brand.address,
        hotline: receiptPdf.brand.hotline,
        website: receiptPdf.brand.website,
        disclaimer: receiptPdf.vatDisclaimer,
        vatDisclaimer: receiptPdf.vatDisclaimer
      },
      financeLiveConfig: {
        voucherPrefixPt: config.financeLiveConfig?.voucherPrefixPt || 'PT',
        voucherPrefixPc: config.financeLiveConfig?.voucherPrefixPc || 'PC'
      }
    }, 200, corsHeaders);
  }

  return jsonResponse({
    ok: true,
    readOnly: true,
    exportablePdf: true,
    voucher: {
      ...voucher,
      paymentMethod: paymentMethodDisplay,
      paymentMethodLabel: paymentMethodDisplay,
      fundAccountGroup,
      exportablePdf: true
    },
    order: toOrderFinanceSnapshot(orderObj, actor),
    companyProfile: {
      name: 'CONG TY TNHH DU LICH TIMES TRAVEL',
      displayName: 'Công ty TNHH Du lịch Times Travel',
      shortName: 'Times Travel',
      disclaimer: 'Xuất phiếu không thực hiện thu/chi tiền.'
    },
    financeLiveConfig: {
      voucherPrefixPt: config.financeLiveConfig?.voucherPrefixPt || 'PT',
      voucherPrefixPc: config.financeLiveConfig?.voucherPrefixPc || 'PC'
    }
  }, 200, corsHeaders);
}

function resolveClosureDateRange(closureType, periodKey, bodyFrom, bodyTo) {
  const fromDirect = /^(\d{4}-\d{2}-\d{2})/.exec(String(bodyFrom || '').trim());
  const toDirect = /^(\d{4}-\d{2}-\d{2})/.exec(String(bodyTo || '').trim());
  if (fromDirect && toDirect) {
    return fromDirect[1] <= toDirect[1]
      ? { fromDate: fromDirect[1], toDate: toDirect[1] }
      : { fromDate: toDirect[1], toDate: fromDirect[1] };
  }
  const dayM = /^(\d{4}-\d{2}-\d{2})$/.exec(periodKey);
  if (dayM) return { fromDate: dayM[1], toDate: dayM[1] };
  const ymM = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (ymM) {
    const y = Number(ymM[1]);
    const m = Number(ymM[2]);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
      fromDate: `${ymM[1]}-${ymM[2]}-01`,
      toDate: `${ymM[1]}-${ymM[2]}-${String(lastDay).padStart(2, '0')}`
    };
  }
  const vn = getVnDateParts();
  return closureType === 'day'
    ? { fromDate: vn.isoDate, toDate: vn.isoDate }
    : { fromDate: `${vn.ym}-01`, toDate: vn.isoDate };
}

async function handleCloseOperatingPeriod(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chi Ke toan nghiep vu moi duoc chot so ky van hanh (Founder chi xem).'
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawType = String(body?.closureType || 'period').trim().toLowerCase();
  const closureType = rawType === 'day' || rawType === 'daily' ? 'day' : 'period';
  const vn = getVnDateParts();
  const rawKey = sanitizeOpsText(body?.periodKey || (closureType === 'day' ? vn.isoDate : vn.ym), 32);
  const periodKey = rawKey || (closureType === 'day' ? vn.isoDate : vn.ym);
  const { fromDate, toDate } = resolveClosureDateRange(closureType, periodKey, body?.fromDate, body?.toDate);
  const note = sanitizeOpsText(body?.note || '', 500);

  const voucherRows = await listCollectionBounded(
    env,
    saToken,
    OPS_COLLECTIONS.VOUCHERS_CASH,
    { maxPages: 4, pageSize: 300, maxDocs: 1200 },
    fetcher
  ).catch(() => []);

  const byGroup = {
    OPEX_SALARY: 0,
    OPEX_OFFICE: 0,
    OPEX_MARKETING: 0,
    OPEX_OTHER: 0
  };
  let totalOpex = 0;
  let voucherCount = 0;

  for (const row of voucherRows) {
    const v = row?.data || {};
    if (isPaymentHubRecord(v)) continue;
    if (v.status === 'voided' || v.status === 'pending') continue;
    const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (vEnv !== targetEnv) continue;
    if (normalizeVoucherType(v.voucherType) !== VOUCHER_TYPES.PAYMENT) continue;
    if (v.voucherScope !== VOUCHER_SCOPES.OPERATING_EXPENSE || v.orderCode) continue;
    const vDate = normalizeIsoDate(v.voucherDate || v.createdAt || '', '');
    if (!vDate || vDate < fromDate || vDate > toDate) continue;
    const amt = Math.max(0, Math.round(Number(v.amount) || 0));
    const grp = OPEX_GROUP_LABELS[v.opexGroup] ? v.opexGroup : OPEX_GROUPS.OTHER;
    byGroup[grp] += amt;
    totalOpex += amt;
    voucherCount += 1;
  }

  const nowIso = new Date().toISOString();
  const closureId = cleanOpsDocId(`${targetEnv}_${closureType}_${periodKey}`, 64);

  const closure = await runFirestoreTransaction(env, saToken, async (tx) => {
    const cName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, closureId);
    const snapMap = await tx.batchGet([cName]);
    const existing = snapMap.get(cName)?.data || null;
    if (existing && existing.status === 'closed') {
      throw Object.assign(
        new Error(`Ky ${periodKey} da duoc dong bang chot so, khong duoc ghi de snapshot ky cu.`),
        { status: 409, code: 'PERIOD_ALREADY_CLOSED' }
      );
    }

    const doc = {
      closureId,
      dataEnv: targetEnv,
      closureType,
      periodKey,
      fromDate,
      toDate,
      totalOpex,
      voucherCount,
      byGroup,
      frozenSnapshot: true,
      carryForwardAdjustments: Array.isArray(existing?.carryForwardAdjustments) ? existing.carryForwardAdjustments : [],
      status: 'closed',
      note,
      closedBy: actor.email,
      closedByName: actor.name,
      closedAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.OPERATING_CLOSURES, closureId, doc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'close_operating_period',
      entityType: 'operating_closure',
      entityId: closureId,
      dataEnv: targetEnv,
      detail: { closureType, periodKey, fromDate, toDate, totalOpex, voucherCount, byGroup }
    });
    return doc;
  }, { fetcher });

  return jsonResponse({ ok: true, closure }, 200, corsHeaders);
}

/**
 * Aggregates live counts for the "VIEC CUA TOI" card in OpsFinanceHubView.js (Mau 1).
 */
async function handleFinanceHubSummary(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const canSeeActual = canActorSeeActualPaid(actor);
  const rawYm = String(body?.ym || body?.month || '').trim();
  const targetYm = /^\d{4}-\d{2}$/.test(rawYm) ? rawYm : getVnDateParts().ym;
  const isBranchScopedManager = Boolean(
    actor?.isManager && !actor?.isSuperAdmin && !actor?.isAccountant && !actor?.isFounderViewer && !actor?.canViewAllBranches
  );
  const requestedBranchCode = isBranchScopedManager
    ? formatCanonicalBranchCode(actor.branchCode || actor.branch || '')
    : formatCanonicalBranchCode(body?.branchCode || body?.branch || '');
  const staffBranchByEmail = await loadStaffBranchByEmailMap(env, saToken, actor, fetcher);
  const scopeOpts = staffBranchByEmail ? { staffBranchByEmail } : {};

  const activeBucketNames = [];
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
    activeBucketNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_active_${i}`));
  }

  const [
    voucherList,
    bankTxList,
    reviewQueueList,
    invoiceList,
    activeIndexMap,
    orderDocsList
  ] = await Promise.all([
    fsListCollection(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    canSeeActual
      ? fsListCollection(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, { pageSize: 400 }, fetcher).catch(() => ({ docs: [] }))
      : Promise.resolve({ docs: [] }),
    canSeeActual
      ? fsListCollection(env, saToken, OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }))
      : Promise.resolve({ docs: [] }),
    fsListCollection(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, { pageSize: 400 }, fetcher).catch(() => ({ docs: [] })),
    fsBatchGetDocs(env, saToken, activeBucketNames, null, fetcher).catch(() => new Map()),
    fsListCollection(env, saToken, OPS_COLLECTIONS.ORDERS, { pageSize: 400 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  let pendingPtcCount = 0;
  let pendingInPtcCount = 0;
  let pendingInPtcAmount = 0;
  let qrAutoReceiptCount = 0;
  const pendingPtcNos = new Set();
  const linkedGdIdsOfPendingPtc = new Set();
  const bankTxByIdMap = new Map();
  for (const row of (bankTxList?.docs || [])) {
    const t = row?.data || {};
    const tid = String(t.txId || row.id || '').trim();
    if (tid) bankTxByIdMap.set(tid, t);
  }
  for (const row of (voucherList?.docs || [])) {
    const v = row?.data || {};
    if (isPaymentHubRecord(v)) continue;
    const vNo = String(v.voucherNo || row.id || '').trim();
    if ((v.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const vt = normalizeVoucherType(v.voucherType);
    if (vt === VOUCHER_TYPES.RECEIPT && String(v.status || 'active').toLowerCase() !== 'voided' && isQrAutoReceiptVoucher(v)) {
      if (canActorViewVoucher(actor, v, scopeOpts)) qrAutoReceiptCount += 1;
    }
    if (vt !== EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) continue;
    const vSt = String(v.status || '').toLowerCase();
    if (vSt !== 'pending') continue;
    if (isPureBooking2026Record(v) || vSt === 'classified_booking_2026') continue;
    const linkedGd = String(v.linkedBankTxId || v.bankTxId || '').trim();
    const linkedTxObj = linkedGd ? bankTxByIdMap.get(linkedGd) : null;
    if (isOutflowVoucherOrTxRecord(v) || (linkedTxObj && isOutflowVoucherOrTxRecord(linkedTxObj))) continue;
    if (linkedTxObj && (isPureBooking2026Record(linkedTxObj) || String(linkedTxObj.status || '').toLowerCase() === 'classified_booking_2026')) continue;
    if (!canActorViewVoucher(actor, v, scopeOpts)) continue;
    const grossPtcAmt = Math.max(0, Math.round(Number(v.amount) || 0));
    const b26Slice = getBooking2026SliceVnd(v, grossPtcAmt);
    const ptcAlloc = Math.max(0, Math.round(Number(v.allocatedAmount) || 0));
    const ptcRem = v.remainingAmount !== undefined && v.remainingAmount !== null
      ? Math.max(0, Math.round(Number(v.remainingAmount) || 0))
      : Math.max(0, grossPtcAmt - b26Slice - ptcAlloc);
    pendingPtcCount += 1;
    pendingInPtcCount += 1;
    pendingInPtcAmount += ptcRem;
    if (vNo) pendingPtcNos.add(vNo);
    if (linkedGd) linkedGdIdsOfPendingPtc.add(linkedGd);
  }

  let unallocatedGdCount = 0;
  let pendingInGdCount = 0;
  let pendingInGdAmount = 0;
  let pendingOutGdCount = 0;
  let pendingOutGdAmount = 0;
  if (canSeeActual) {
    for (const row of (bankTxList?.docs || [])) {
      const t = row?.data || {};
      const txId = String(t.txId || row.id || '').trim();
      if ((t.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (isPureBooking2026Record(t) || String(t.status || '').toLowerCase() === 'classified_booking_2026') continue;
      const amt = Math.max(0, Math.round(Number(t.amount) || 0));
      const b26Slice = getBooking2026SliceVnd(t, amt);
      const alloc = Math.max(0, Math.round(Number(t.allocatedAmount) || 0));
      const rem = Math.max(0, amt - b26Slice - alloc);
      if (rem <= 0) continue;
      if (isOutflowVoucherOrTxRecord(t)) {
        pendingOutGdCount += 1;
        pendingOutGdAmount += rem;
        unallocatedGdCount += 1;
        continue;
      }
      // Anti-triple-count: exclude IN GDxxxx already tracked by a pending PTC
      if (txId && linkedGdIdsOfPendingPtc.has(txId)) continue;
      if (t.linkedPtcVoucherNo && pendingPtcNos.has(String(t.linkedPtcVoucherNo).trim())) continue;
      pendingInGdCount += 1;
      pendingInGdAmount += rem;
      unallocatedGdCount += 1;
    }
  }

  let reconcileReviewCount = 0;
  if (canSeeActual) {
    for (const row of (reviewQueueList?.docs || [])) {
      const q = row?.data || {};
      if ((q.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (String(q.status || 'pending').toLowerCase() === 'pending') reconcileReviewCount += 1;
    }
  }

  let pendingVatCount = 0;
  for (const row of (invoiceList?.docs || [])) {
    const inv = row?.data || {};
    if ((inv.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const st = String(inv.status || '').toLowerCase();
    if (st !== 'requested' && st !== 'verified') continue;
    if (!canActorViewOrder(actor, inv, scopeOpts)) continue;
    pendingVatCount += 1;
  }

  let pendingCommissionCount = 0;
  const pendingRefundOrderCodes = new Set();
  const recheckOrderCodes = new Set();
  const openEditOrderCodes = new Set();

  for (const bName of activeBucketNames) {
    const entries = activeIndexMap.get(bName)?.data?.entries;
    if (!entries || typeof entries !== 'object') continue;
    for (const rawVal of Object.values(entries)) {
      const dec = decodeOrderIndexEntry(rawVal);
      if (!dec || dec.isDeleted) continue;
      if (!canActorViewOrder(actor, dec, scopeOpts)) continue;
      if (requestedBranchCode && resolveScopedRecordBranchCode(dec, scopeOpts) !== requestedBranchCode) continue;
      const decDateIso = toVnIsoDate(dec.bookedDate || dec.createdAt || dec.checkIn || '');
      const matchesCommissionYm = body?.allMonths === true || (decDateIso && decDateIso.startsWith(targetYm));
      if (!isOrderExcludedFromReporting(dec) && matchesCommissionYm && isOrderPendingCommission(dec)) {
        pendingCommissionCount += 1;
      }
      if (dec.hasPendingRefund === true) {
        pendingRefundOrderCodes.add(dec.orderCode);
      }
      if (dec.editRequestState === 'submitted_recheck') {
        recheckOrderCodes.add(dec.orderCode);
      } else if (dec.editRequestState === 'open') {
        openEditOrderCodes.add(dec.orderCode);
      }
    }
  }

  // Track cancelled & partially_cancelled financial/refund totals separately without leaking into active KPIs
  let cancelledCount = 0;
  let partiallyCancelledCount = 0;
  let pendingCancelApprovalCount = 0;
  let cancelledActualReceived = 0;
  let cancelledActualPaid = 0;
  let cancelledFeeSupplierVnd = 0;
  let cancelledFeeCustomerVnd = 0;
  let cancelledRefundRequiredVnd = 0;
  let overdueDebtCount = 0;
  let dueSoonDebtCount = 0;
  let upcomingDebtCount = 0;
  const visibleActiveOrdersForDue = [];
  const hubNowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now();

  for (const row of (orderDocsList?.docs || [])) {
    const o = row?.data || {};
    const orderCode = String(o.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (o.isDeleted === true || String(o.status || '').toLowerCase() === 'deleted') continue;
    const ord = { ...o, orderCode };
    if (!canActorViewOrder(actor, ord, scopeOpts)) continue;
    if (requestedBranchCode && resolveScopedRecordBranchCode(ord, scopeOpts) !== requestedBranchCode) continue;

    if (String(ord.cancelRequestStatus || '').toLowerCase() === 'pending_approval') {
      pendingCancelApprovalCount += 1;
    }
    const st = String(ord.status || '').trim().toLowerCase();
    if (st !== OPS_ITEM_STATUSES.CANCELLED) {
      const tp = Math.max(0, Math.round(Number(ord.totalPayable ?? ord.totalNet) || 0));
      const ap = canSeeActual ? Math.max(0, Math.round(Number(ord.actualPaid) || 0)) : 0;
      const tr = Math.max(0, Math.round(Number(ord.totalReceivable) || 0));
      const ar = Math.max(0, Math.round(Number(ord.actualReceived) || 0));
      const hasDebt = (canSeeActual && tp - ap > 0) || (tr - ar > 0);
      if (hasDebt) {
        visibleActiveOrdersForDue.push(ord);
        const dueDate = String(ord.paymentDueDate || ord.paymentDeadline || ord.supplierPaymentDeadline || ord.checkIn || '').slice(0, 10);
        const dueCls = classifyDueStatusVn(dueDate, hubNowMs);
        if (dueCls.status === 'overdue') overdueDebtCount += 1;
        else if (dueCls.status === 'due_soon') dueSoonDebtCount += 1;
        else if (dueCls.status === 'upcoming') upcomingDebtCount += 1;
      }
    }
    if (st === OPS_ITEM_STATUSES.CANCELLED || st === 'partially_cancelled') {
      const m = computeActiveOrderMetricsForReporting(ord);
      if (st === OPS_ITEM_STATUSES.CANCELLED) cancelledCount += 1;
      else partiallyCancelledCount += 1;
      cancelledActualReceived += Math.max(0, Math.round(Number(m.actualReceived) || 0));
      if (canSeeActual) {
        cancelledActualPaid += Math.max(0, Math.round(Number(m.actualPaid) || 0));
      }
      cancelledFeeSupplierVnd += Math.max(0, Math.round(Number(m.cancelFeeSupplierVnd) || 0));
      cancelledFeeCustomerVnd += Math.max(0, Math.round(Number(m.cancelFeeCustomerVnd) || 0));
      cancelledRefundRequiredVnd += Math.max(0, Math.round(Number(m.customerRefundRequired) || 0));
      if (ord.refundTaskStatus === 'pending_disbursement' || Number(ord.customerRefundRemaining || 0) > 0) {
        pendingRefundOrderCodes.add(orderCode);
      }
    }
  }

  const pendingRefundOrdersCount = pendingRefundOrderCodes.size;
  const cancelledOrdersSummary = {
    cancelledCount,
    partiallyCancelledCount,
    pendingCancelApprovalCount,
    totalActualReceived: cancelledActualReceived,
    ...(canSeeActual ? { totalActualPaid: cancelledActualPaid } : {}),
    totalCancelFeeSupplierVnd: cancelledFeeSupplierVnd,
    totalCancelFeeCustomerVnd: cancelledFeeCustomerVnd,
    totalCustomerRefundRequired: cancelledRefundRequiredVnd
  };

  const recheckCommentsCount = recheckOrderCodes.size;
  const openEditRequestsCount = openEditOrderCodes.size;
  const totalMyTasks = pendingPtcCount
    + unallocatedGdCount
    + reconcileReviewCount
    + pendingVatCount
    + pendingCommissionCount
    + recheckCommentsCount
    + pendingRefundOrdersCount;

  const commissionFilterParams = {
    subTab: 'commissions',
    tab: 'pending',
    commissionTab: 'pending',
    status: 'pending',
    ym: targetYm,
    month: targetYm,
    branchCode: requestedBranchCode,
    branch: requestedBranchCode
  };

  const sysRawSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const sysRaw = sysRawSnap?.data && typeof sysRawSnap.data === 'object' ? sysRawSnap.data : {};
  const mbAutoReceiptLiveEnabled = sysRaw.mbAutoReceiptLiveEnabled === true
    || config?.financeLiveConfig?.mbAutoReceiptLiveEnabled === true;

  const paymentDueReminder24h = evaluatePaymentDueReminder24h(visibleActiveOrdersForDue, actor, hubNowMs);

  return jsonResponse(deepStripForAccountingSubrole({
    ok: true,
    dataEnv: targetEnv,
    ym: targetYm,
    branchCode: requestedBranchCode,
    commissionFilterParams,
    canMutateVouchers: canActorMutateVouchers(actor),
    canSeeActualPaid: canSeeActual,
    isFounderViewer: Boolean(actor.isFounderViewer),
    isStrictAccountant: Boolean(actor.isStrictAccountant),
    canReceivePaymentDueReminder: paymentDueReminder24h.eligible,
    mbAutoReceiptLiveEnabled,
    accountGroups: OPS_FUND_ACCOUNT_GROUPS,
    supplierFundOffsetGroup: OPS_SUPPLIER_FUND_OFFSET_GROUP,
    summary: {
      pendingPtcCount,
      pendingInPtcCount,
      pendingInPtcAmount,
      pendingInGdCount,
      pendingInGdAmount,
      pendingOutGdCount,
      pendingOutGdAmount,
      qrAutoReceiptCount,
      unallocatedGdCount,
      reconcileReviewCount,
      pendingVatCount,
      pendingCommissionCount,
      recheckCommentsCount,
      openEditRequestsCount,
      pendingRefundOrdersCount,
      pendingCancelApprovalCount,
      overdueDebtCount,
      dueSoonDebtCount,
      upcomingDebtCount,
      paymentDueReminder24hCount: paymentDueReminder24h.count,
      canReceivePaymentDueReminder: paymentDueReminder24h.eligible,
      totalMyTasks,
      mbAutoReceiptLiveEnabled
    },
    paymentDueReminders24h: paymentDueReminder24h.reminders,
    cancelledOrdersSummary,
    pendingPtcCount,
    pendingInPtcCount,
    pendingInPtcAmount,
    pendingInGdCount,
    pendingInGdAmount,
    pendingOutGdCount,
    pendingOutGdAmount,
    qrAutoReceiptCount,
    unallocatedGdCount,
    reconcileReviewCount,
    pendingVatCount,
    pendingCommissionCount,
    recheckCommentsCount,
    openEditRequestsCount,
    pendingRefundOrdersCount,
    overdueDebtCount,
    dueSoonDebtCount,
    upcomingDebtCount,
    paymentDueReminder24hCount: paymentDueReminder24h.count,
    totalMyTasks
  }, actor), 200, corsHeaders);
}

/**
 * Dedicated per-Sales QR Points summary (`Điểm QR nhân sự`) for OpsFinanceHubView & OpsReconcileView.
 */
async function handleQrStaffPointsSummary(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filterMonth = String(body?.month || body?.periodKey || '').trim().slice(0, 7);
  const filterStaffId = normalizeCanonicalStaffId(body?.staffId || '');
  const canViewAll = Boolean(
    actor?.isSuperAdmin
    || (!actor?.isTaxAccountant && !actor?.isPaymentAccountant && actor?.isAccountant)
    || actor?.isFounderViewer
    || actor?.isManager
    || actor?.canViewAllBranches
  );
  const actorStaffId = normalizeCanonicalStaffId(actor?.staffId || '');
  const actorEmail = String(actor?.email || '').trim().toLowerCase();

  const [ledgerRes, voucherRes, sysRawSnap] = await Promise.all([
    fsListCollection(env, saToken, OPS_COLLECTIONS.SALES_POINTS_LEDGER, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null)
  ]);

  const sysRaw = sysRawSnap?.data && typeof sysRawSnap.data === 'object' ? sysRawSnap.data : {};
  const mbAutoReceiptLiveEnabled = sysRaw.mbAutoReceiptLiveEnabled === true
    || config?.financeLiveConfig?.mbAutoReceiptLiveEnabled === true;

  const includeTestData = body?.includeTestData === true && canManageTestDataFlagActor(actor);

  const amountByOrder = new Map();
  for (const row of (voucherRes?.docs || [])) {
    const v = row?.data || {};
    if (isPaymentHubRecord(v)) continue;
    if (!includeTestData && isRecordTestData(v)) continue;
    if ((v.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (String(v.status || 'active').toLowerCase() === 'voided') continue;
    if (normalizeVoucherType(v.voucherType) !== VOUCHER_TYPES.RECEIPT) continue;
    if (!isQrAutoReceiptVoucher(v)) continue;
    const oc = String(v.orderCode || '').trim().toUpperCase();
    if (!oc) continue;
    amountByOrder.set(oc, (amountByOrder.get(oc) || 0) + Math.max(0, Math.round(Number(v.amount) || 0)));
  }

  const byStaff = new Map();
  for (const row of (ledgerRes?.docs || [])) {
    const entry = row?.data || {};
    if (String(entry.eventType || '').trim().toUpperCase() !== 'QR_PAID') continue;
    if (!includeTestData && isRecordTestData(entry)) continue;
    if (entry.dataEnv && (entry.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (filterMonth) {
      const pk = String(entry.periodKey || entry.createdAt || '').slice(0, 7);
      if (pk && pk !== filterMonth) continue;
    }
    const staffId = normalizeCanonicalStaffId(entry.staffId || '') || String(entry.staffId || '').trim().toUpperCase();
    if (!staffId) continue;
    if (filterStaffId && staffId !== filterStaffId) continue;
    const entryEmail = String(entry.salesEmail || '').trim().toLowerCase();
    if (!canViewAll && staffId !== actorStaffId && (!actorEmail || entryEmail !== actorEmail)) continue;

    if (!byStaff.has(staffId)) {
      byStaff.set(staffId, {
        staffId,
        salesName: sanitizeOpsText(entry.salesName || staffId, 120),
        salesEmail: entryEmail,
        qrPointsTotal: 0,
        qrPointsValueVnd: 0,
        qrAutoReceiptAmountVnd: 0,
        expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
        deductedFromCommission: false,
        orderPointsMap: new Map(),
        orders: []
      });
    }
    const rec = byStaff.get(staffId);
    const delta = Math.round(Number(entry.pointsDelta) || 0);
    rec.qrPointsTotal += delta;
    const oc = String(entry.rootOrderCode || entry.orderCode || '').trim().toUpperCase();
    if (oc) {
      rec.orderPointsMap.set(oc, (rec.orderPointsMap.get(oc) || 0) + delta);
      rec.orders.push({
        orderCode: String(entry.orderCode || oc),
        rootOrderCode: oc,
        voucherNo: String(entry.voucherNo || ''),
        pointsDelta: delta,
        type: String(entry.type || 'CREDIT'),
        amountVnd: amountByOrder.get(oc) || 0,
        createdAt: String(entry.createdAt || '')
      });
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
    totals: {
      staffCount: rows.length,
      qrAutoPaidOrdersCount: totalOrders,
      qrPointsTotal: totalPoints,
      qrPointsValueVnd: totalValueVnd
    }
  }, 200, corsHeaders);
}

/**
 * #1.3 Closed-Period Adjustment: Accountant creates adjustment in an OPEN period referencing a CLOSED period.
 * NEVER mutates the closed period snapshot; awaits Founder approval.
 */
async function handleCreatePeriodAdjustment(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chỉ Kế toán nghiệp vụ mới được lập bút toán điều chỉnh kỳ đã khóa.'
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const closedPeriodKey = sanitizeOpsText(body?.closedPeriodKey || body?.sourceClosedPeriod || body?.periodKey || '', 32);
  if (!/^\d{4}-\d{2}(?:-\d{2})?$/.test(closedPeriodKey)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_CLOSED_PERIOD_KEY', message: 'Kỳ đã khóa (closedPeriodKey) phải đúng định dạng YYYY-MM hoặc YYYY-MM-DD.' },
      400,
      corsHeaders
    );
  }

  const targetOpenPeriodKey = sanitizeOpsText(
    body?.targetOpenPeriodKey || body?.openPeriodKey || resolveNextOpenPeriodYm(closedPeriodKey.slice(0, 7)),
    32
  );
  if (!/^\d{4}-\d{2}$/.test(targetOpenPeriodKey) || targetOpenPeriodKey === closedPeriodKey) {
    return jsonResponse(
      { ok: false, error: 'INVALID_TARGET_OPEN_PERIOD', message: 'Kỳ mở nhận điều chỉnh (targetOpenPeriodKey) phải khác kỳ đã khóa và đúng định dạng YYYY-MM.' },
      400,
      corsHeaders
    );
  }

  const reason = sanitizeOpsText(body?.reason || body?.description || '', 500);
  if (reason.length < 3) {
    return jsonResponse(
      { ok: false, error: 'REASON_REQUIRED', message: 'Bắt buộc nhập lý do điều chỉnh kỳ đã khóa (tối thiểu 3 ký tự).' },
      400,
      corsHeaders
    );
  }

  const beforeSnapshot = body?.beforeSnapshot && typeof body.beforeSnapshot === 'object' ? body.beforeSnapshot : null;
  const afterSnapshot = body?.afterSnapshot && typeof body.afterSnapshot === 'object' ? body.afterSnapshot : null;
  if (!beforeSnapshot || !afterSnapshot) {
    return jsonResponse(
      { ok: false, error: 'SNAPSHOT_REQUIRED', message: 'Bắt buộc cung cấp đầy đủ beforeSnapshot và afterSnapshot.' },
      400,
      corsHeaders
    );
  }

  const signedAmount = Math.round(Number(body?.signedAmount ?? body?.amount) || 0);
  const rawImpact = String(body?.accountingImpact || ACCOUNTING_IMPACTS.CASH_ONLY).trim().toUpperCase();
  const accountingImpact = VALID_IMPACTS.has(rawImpact) ? rawImpact : ACCOUNTING_IMPACTS.CASH_ONLY;
  const cat30Obj = body?.category30 ? normalizeReconcile2027Category(body.category30) : null;
  if (body?.category30 && !cat30Obj) {
    return jsonResponse(
      { ok: false, error: 'UNKNOWN_RECONCILE_2027_CATEGORY', message: 'Mục thu/chi 2027 không hợp lệ.' },
      400,
      corsHeaders
    );
  }

  const refVoucherNo = cleanOpsDocId(body?.refVoucherNo || '', 64);
  const orderCode = cleanOpsDocId(body?.orderCode || '', 48).toUpperCase();
  const clientRequestId = sanitizeOpsText(body?.clientRequestId || body?.idempotencyKey || '', 120);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const idemKeyId = clientRequestId ? `padj_${targetEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'create_period_adjustment',
          dataEnv: targetEnv,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snap = null;
      try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
      return {
        idempotentReplay: true,
        adjustmentId: snap?.adjustmentId || '',
        adjustment: snap?.adjustment || null
      };
    }

    const closedType = closedPeriodKey.length === 10 ? 'day' : 'period';
    const closedDocId = cleanOpsDocId(`${targetEnv}_${closedType}_${closedPeriodKey}`, 64);
    const targetClosedDocId = cleanOpsDocId(`${targetEnv}_period_${targetOpenPeriodKey}`, 64);
    const cfDocId = cleanOpsDocId(`${targetEnv}_carry_forward_${targetOpenPeriodKey}`, 64);

    const closedDocName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, closedDocId);
    const targetClosedDocName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, targetClosedDocId);
    const cfDocName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, cfDocId);
    const snapMap = await tx.batchGet([closedDocName, targetClosedDocName, cfDocName]);

    const closedSnap = snapMap.get(closedDocName);
    if (!closedSnap?.exists || closedSnap.data?.status !== 'closed') {
      throw Object.assign(
        new Error(`Kỳ ${closedPeriodKey} chưa được chốt sổ nên không cần tạo bút toán điều chỉnh kỳ đã khóa.`),
        { status: 409, code: 'PERIOD_NOT_CLOSED' }
      );
    }

    const targetClosedSnap = snapMap.get(targetClosedDocName);
    if (targetClosedSnap?.exists && targetClosedSnap.data?.status === 'closed') {
      throw Object.assign(
        new Error(`Kỳ đích ${targetOpenPeriodKey} đã bị khóa, hãy chọn một kỳ đang mở.`),
        { status: 409, code: 'TARGET_PERIOD_CLOSED' }
      );
    }

    const adjustmentId = await allocatePaddedCounterInTx(tx, env, targetEnv, 'PADJ', { minDigits: 4, defaultStart: 1 });
    const adjustmentDoc = {
      voucherNo: adjustmentId,
      adjustmentId,
      voucherType: VOUCHER_TYPES.ADJUSTMENT,
      adjustmentKind: 'PERIOD_ADJUSTMENT',
      accountingImpact,
      dataEnv: targetEnv,
      closedPeriodKey,
      sourceClosedPeriod: closedPeriodKey,
      targetOpenPeriodKey,
      targetPeriod: targetOpenPeriodKey,
      refVoucherNo,
      orderCode,
      category30: cat30Obj ? cat30Obj.id : '',
      category30Label: cat30Obj ? cat30Obj.label : '',
      signedAmount,
      amount: Math.abs(signedAmount),
      beforeSnapshot,
      afterSnapshot,
      reason,
      voucherDate: `${targetOpenPeriodKey}-01`,
      status: 'PENDING_FOUNDER_APPROVAL',
      exportablePdf: false,
      appliedToOrderCash: false,
      isCarryForwardAdjustment: false,
      carryForwardFromPeriod: closedPeriodKey,
      carryForwardToPeriod: targetOpenPeriodKey,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, adjustmentId, adjustmentDoc);

    // Record reference in OPEN period carry-forward ledger (NEVER mutates closed period doc!)
    const existingCf = snapMap.get(cfDocName)?.data || {};
    const prevPending = Array.isArray(existingCf.pendingPeriodAdjustments) ? existingCf.pendingPeriodAdjustments : [];
    const nextPending = [
      ...prevPending,
      {
        adjustmentId,
        sourceClosedPeriod: closedPeriodKey,
        targetPeriod: targetOpenPeriodKey,
        signedAmount,
        reason,
        beforeSnapshot,
        afterSnapshot,
        status: 'PENDING_FOUNDER_APPROVAL',
        createdBy: actor.email,
        createdAt: nowIso
      }
    ];
    tx.set(OPS_COLLECTIONS.OPERATING_CLOSURES, cfDocId, {
      ...existingCf,
      closureId: cfDocId,
      dataEnv: targetEnv,
      closureType: 'carry_forward',
      periodKey: targetOpenPeriodKey,
      status: 'open',
      carryForwardAdjustments: Array.isArray(existingCf.carryForwardAdjustments) ? existingCf.carryForwardAdjustments : [],
      pendingPeriodAdjustments: nextPending,
      updatedBy: actor.email,
      updatedAt: nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_period_adjustment',
      entityType: 'period_adjustment',
      entityId: adjustmentId,
      dataEnv: targetEnv,
      detail: {
        adjustmentId,
        closedPeriodKey,
        targetOpenPeriodKey,
        signedAmount,
        reason,
        beforeSnapshot,
        afterSnapshot,
        status: 'PENDING_FOUNDER_APPROVAL'
      }
    });

    if (idem && !idem.alreadyExists) {
      idem.commitClaim({ adjustmentId, adjustment: adjustmentDoc });
    }

    return { idempotentReplay: false, adjustmentId, adjustment: adjustmentDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    adjustmentId: txResult.adjustmentId,
    status: txResult.adjustment?.status || 'PENDING_FOUNDER_APPROVAL',
    adjustment: txResult.adjustment,
    closedPeriodUntouched: true
  }, 200, corsHeaders);
}

/**
 * #1.3 Closed-Period Adjustment Approval: Founder / SuperAdmin ONLY approves or rejects pending adjustment.
 * Applies approved adjustment safely in OPEN period without ever mutating the closed period snapshot.
 */
async function handleApprovePeriodAdjustment(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const personaErr = assertNotReadOnlyPersona(actor, corsHeaders, {
    errorCode: 'PERSONA_PREVIEW_READ_ONLY',
    message: 'Chế độ xem thử vai trò (Persona) không được phép duyệt bút toán điều chỉnh kỳ.'
  });
  if (personaErr) return personaErr;

  if (!canActorActAsFounder(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FOUNDER_ONLY_ACTION',
        message: 'Chỉ Founder / SuperAdmin mới có quyền duyệt hoặc từ chối bút toán điều chỉnh kỳ đã khóa.'
      },
      403,
      corsHeaders
    );
  }

  const ksErr = await checkFinanceKillSwitchResponse(env, saToken, config, fetcher, corsHeaders);
  if (ksErr) return ksErr;

  const adjustmentId = cleanOpsDocId(body?.adjustmentId || body?.voucherNo || '', 64);
  if (!adjustmentId) {
    return jsonResponse({ ok: false, error: 'MISSING_ADJUSTMENT_ID', message: 'Thiếu mã bút toán điều chỉnh (adjustmentId).' }, 400, corsHeaders);
  }

  const rawDecision = String(body?.decision || (body?.approved === false ? 'REJECT' : 'APPROVE')).trim().toUpperCase();
  let decision = '';
  if (rawDecision === 'APPROVE' || rawDecision === 'APPROVED') decision = 'APPROVED';
  else if (rawDecision === 'REJECT' || rawDecision === 'REJECTED') decision = 'REJECTED';
  if (!decision) {
    return jsonResponse({ ok: false, error: 'INVALID_DECISION', message: 'decision phải là APPROVE hoặc REJECT.' }, 400, corsHeaders);
  }

  const note = sanitizeOpsText(body?.note || body?.approvalNote || body?.rejectReason || '', 400);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const adjDocName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, adjustmentId);
    const adjMap = await tx.batchGet([adjDocName]);
    const adjSnap = adjMap.get(adjDocName);
    if (!adjSnap?.exists || !adjSnap.data) {
      throw Object.assign(new Error('ADJUSTMENT_NOT_FOUND'), { status: 404, code: 'ADJUSTMENT_NOT_FOUND' });
    }

    const existing = { ...adjSnap.data, adjustmentId: adjSnap.data.adjustmentId || adjustmentId };
    if (existing.adjustmentKind !== 'PERIOD_ADJUSTMENT') {
      throw Object.assign(new Error('NOT_PERIOD_ADJUSTMENT'), { status: 400, code: 'NOT_PERIOD_ADJUSTMENT' });
    }
    if (existing.status !== 'PENDING_FOUNDER_APPROVAL') {
      throw Object.assign(
        new Error(`Bút toán điều chỉnh ${adjustmentId} đã được xử lý (${existing.status}).`),
        { status: 409, code: 'ADJUSTMENT_ALREADY_PROCESSED' }
      );
    }

    const dataEnv = existing.dataEnv === 'live' ? 'live' : 'pilot';
    const targetOpenPeriodKey = String(existing.targetOpenPeriodKey || existing.targetPeriod || '').trim();
    const closedPeriodKey = String(existing.closedPeriodKey || existing.sourceClosedPeriod || '').trim();

    const targetClosedDocId = cleanOpsDocId(`${dataEnv}_period_${targetOpenPeriodKey}`, 64);
    const cfDocId = cleanOpsDocId(`${dataEnv}_carry_forward_${targetOpenPeriodKey}`, 64);
    const targetClosedName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, targetClosedDocId);
    const cfName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, cfDocId);
    const pMap = await tx.batchGet([targetClosedName, cfName]);

    if (decision === 'APPROVED' && pMap.get(targetClosedName)?.data?.status === 'closed') {
      throw Object.assign(
        new Error(`Kỳ mở ${targetOpenPeriodKey} đã bị khóa trước khi duyệt.`),
        { status: 409, code: 'TARGET_PERIOD_CLOSED' }
      );
    }

    const updatedAdjustment = {
      ...existing,
      status: decision,
      isCarryForwardAdjustment: decision === 'APPROVED',
      ...(decision === 'APPROVED'
        ? {
            approvedBy: actor.email,
            approvedByName: actor.name,
            approvedAt: nowIso,
            approvalNote: note,
            appliedToOpenPeriod: targetOpenPeriodKey
          }
        : {
            rejectedBy: actor.email,
            rejectedByName: actor.name,
            rejectedAt: nowIso,
            rejectReason: note
          }),
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, adjustmentId, updatedAdjustment);

    // Update OPEN period carry-forward doc ONLY (closed period snapshot remains 100% immutable!)
    const existingCf = pMap.get(cfName)?.data || {};
    const prevPending = Array.isArray(existingCf.pendingPeriodAdjustments) ? existingCf.pendingPeriodAdjustments : [];
    const nextPending = prevPending.map((item) => (
      item && item.adjustmentId === adjustmentId
        ? { ...item, status: decision, resolvedBy: actor.email, resolvedAt: nowIso, resolveNote: note }
        : item
    ));
    const prevApplied = Array.isArray(existingCf.carryForwardAdjustments) ? existingCf.carryForwardAdjustments : [];
    const nextApplied = decision === 'APPROVED'
      ? [
          ...prevApplied.filter((item) => item?.adjustmentId !== adjustmentId),
          {
            adjustmentId,
            voucherNo: adjustmentId,
            sourceClosedPeriod: closedPeriodKey,
            targetPeriod: targetOpenPeriodKey,
            orderCode: existing.orderCode || '',
            accountingImpact: existing.accountingImpact || ACCOUNTING_IMPACTS.CASH_ONLY,
            signedAmount: Math.round(Number(existing.signedAmount) || 0),
            beforeSnapshot: existing.beforeSnapshot || null,
            afterSnapshot: existing.afterSnapshot || null,
            reason: existing.reason || '',
            status: 'APPROVED',
            approvedBy: actor.email,
            approvedAt: nowIso,
            createdBy: existing.createdBy || '',
            createdAt: existing.createdAt || nowIso
          }
        ]
      : prevApplied;

    tx.set(OPS_COLLECTIONS.OPERATING_CLOSURES, cfDocId, {
      ...existingCf,
      closureId: cfDocId,
      dataEnv,
      closureType: 'carry_forward',
      periodKey: targetOpenPeriodKey,
      status: 'open',
      carryForwardAdjustments: nextApplied,
      carryForwardCount: nextApplied.length,
      pendingPeriodAdjustments: nextPending,
      updatedBy: actor.email,
      updatedAt: nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: decision === 'APPROVED' ? 'approve_period_adjustment' : 'reject_period_adjustment',
      entityType: 'period_adjustment',
      entityId: adjustmentId,
      dataEnv,
      detail: {
        adjustmentId,
        decision,
        closedPeriodKey,
        targetOpenPeriodKey,
        signedAmount: existing.signedAmount,
        beforeSnapshot: existing.beforeSnapshot,
        afterSnapshot: existing.afterSnapshot,
        approver: actor.email,
        timestamp: nowIso,
        note
      }
    });

    return { adjustment: updatedAdjustment };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    adjustmentId,
    status: txResult.adjustment.status,
    adjustment: txResult.adjustment,
    closedPeriodUntouched: true
  }, 200, corsHeaders);
}

/**
 * #19 & #22 Director Debt: Strictly Accountant & Founder ONLY (403 for Sales/Manager/CTV).
 * Lists active & hidden parties, 01/01/2027 opening balances, principal/interest totals, loan codes,
 * and migrated legacy 'Công nợ Linh Huy' history.
 */
async function handleListDirectorDebt(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorViewDirectorDebt(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'DIRECTOR_DEBT_FORBIDDEN',
        message: 'Chỉ Kế toán và Founder mới có quyền truy cập dữ liệu Công nợ Giám đốc.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const filterPartyKey = body?.partyKey
    ? normalizeDirectorPartyKey(body.partyKey)
    : (body?.directorParty || body?.partyName ? normalizeDirectorPartyKey(body.directorParty || body.partyName) : '');
  const metaDocId = cleanOpsDocId(`director_debt_meta_${targetEnv}`, 64);

  const [metaSnap, ledgerRows] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId, fetcher).catch(() => null),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, { maxPages: 4, pageSize: 300, maxDocs: 1200 }, fetcher).catch(() => [])
  ]);

  const meta = ensureDirectorDebtMetaDefaults(metaSnap?.data, targetEnv);
  const partyMap = new Map();
  for (const p of meta.parties) {
    partyMap.set(p.partyKey, {
      ...p,
      totalPrincipalIn: 0,
      totalPrincipalOut: 0,
      totalInterestIn: 0,
      totalInterestOut: 0,
      payableBucket: makeEmptyTwoWayDirectorDebtBucket(p.openingPayableVnd, p.openingInterestPayableVnd),
      receivableBucket: makeEmptyTwoWayDirectorDebtBucket(p.openingReceivableVnd, p.openingInterestReceivableVnd),
      loanCodesSet: new Set(),
      agreementCodesSet: new Set(),
      movements: []
    });
  }

  const allMovements = [];
  const legacyMigratedRecords = [];
  const allLoanCodesSet = new Set();
  const allAgreementCodesSet = new Set();
  const agreementsByCode = new Map();
  let legacyUnassignedPrincipalIn = 0;
  let legacyUnassignedPrincipalOut = 0;
  let legacyUnassignedInterestIn = 0;
  let legacyUnassignedInterestOut = 0;

  const ensureAgreementSubLedger = (code, seed = {}) => {
    const cleanCode = sanitizeOpsText(code || '', 32).toUpperCase();
    if (!cleanCode) return null;
    if (!agreementsByCode.has(cleanCode)) {
      const dirInfo = normalizeDirectorDebtDirection(seed.debtDirection || seed.directionKey || seed.side || 'company_owes_director');
      agreementsByCode.set(cleanCode, {
        agreementCode: cleanCode,
        immutableCode: true,
        partyKey: seed.partyKey || '',
        directorParty: seed.directorParty || '',
        debtDirection: dirInfo.debtDirection,
        directionKey: dirInfo.directionKey,
        side: dirInfo.side,
        sideLabel: dirInfo.sideLabel,
        openingPrincipalVnd: Math.max(0, Math.round(Number(seed.openingPrincipalVnd ?? seed.principalVnd) || 0)),
        interestRatePct: Number.isFinite(Number(seed.interestRatePct)) ? Number(seed.interestRatePct) : 0,
        startDate: String(seed.startDate || ''),
        dueDate: String(seed.dueDate || ''),
        status: String(seed.status || 'active'),
        note: sanitizeOpsText(seed.note || '', 400),
        principalIncreaseVnd: 0,
        principalRepaidVnd: 0,
        remainingPrincipalVnd: Math.max(0, Math.round(Number(seed.openingPrincipalVnd ?? seed.principalVnd) || 0)),
        interestInVnd: 0,
        interestOutVnd: 0,
        interestTotalVnd: 0,
        interestSeparated: true,
        movements: []
      });
    }
    return agreementsByCode.get(cleanCode);
  };

  // Pass 1: Hydrate explicit DIRECTOR_DEBT_AGREEMENT docs first so opening/direction metadata is authoritative
  for (const row of ledgerRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    if (String(d.status || 'active').toLowerCase() === 'voided') continue;
    if (String(d.ledgerType || '').toUpperCase() !== 'DIRECTOR_DEBT_AGREEMENT') continue;
    const code = sanitizeOpsText(d.agreementCode || d.loanCode || row.id || '', 32).toUpperCase();
    if (!code) continue;
    const resolvedPartyKey = normalizeDirectorPartyKey(d.partyKey || d.directorParty || '');
    const matchedParty = resolvedPartyKey ? partyMap.get(resolvedPartyKey) : null;
    if (filterPartyKey && resolvedPartyKey && resolvedPartyKey !== filterPartyKey) continue;
    allAgreementCodesSet.add(code);
    if (matchedParty) matchedParty.agreementCodesSet.add(code);
    ensureAgreementSubLedger(code, {
      ...d,
      partyKey: matchedParty ? matchedParty.partyKey : resolvedPartyKey,
      directorParty: matchedParty ? matchedParty.name : sanitizeOpsText(d.directorParty || '', 120)
    });
  }

  const inferLegacyPartyKey = (doc) => {
    if (doc.directorParty) {
      const k = normalizeDirectorPartyKey(doc.directorParty);
      if (partyMap.has(k)) return k;
    }
    const hint = foldVi(`${doc.partyName || ''} ${doc.note || ''} ${doc.reason || ''}`);
    const hasLinh = /\blinh\b/.test(hint);
    const hasHuy = /\bhuy\b/.test(hint);
    if (hasLinh && !hasHuy && partyMap.has('MAI_KHANH_LINH')) return 'MAI_KHANH_LINH';
    if (hasHuy && !hasLinh && partyMap.has('PHAM_QUANG_HUY')) return 'PHAM_QUANG_HUY';
    return '';
  };

  for (const row of ledgerRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    if (String(d.status || 'active').toLowerCase() === 'voided') continue;

    const isNative = String(d.ledgerType || '').toUpperCase() === 'DIRECTOR_DEBT';
    const isLegacy = !isNative && isLegacyLinhHuyLedgerRecord(d);
    if (!isNative && !isLegacy) continue;

    const dir = String(d.direction || 'IN').trim().toUpperCase() === 'OUT' ? 'OUT' : 'IN';
    const amount = Math.max(0, Math.round(Number(d.amount) || 0));
    const isInterest = d.isInterest === true;
    const loanCode = sanitizeOpsText(d.loanCode || '', 32).toUpperCase();
    const agreementCode = sanitizeOpsText(d.agreementCode || (/^CNGD-/.test(loanCode) ? loanCode : ''), 32).toUpperCase();
    if (loanCode) allLoanCodesSet.add(loanCode);
    if (agreementCode) allAgreementCodesSet.add(agreementCode);

    const existingAgr = agreementCode ? agreementsByCode.get(agreementCode) : null;
    const dirInfo = normalizeDirectorDebtDirection(
      d.debtDirection || d.directionKey || d.side || existingAgr?.debtDirection || 'company_owes_director'
    );

    let resolvedPartyKey = '';
    if (isNative) {
      resolvedPartyKey = normalizeDirectorPartyKey(d.partyKey || d.directorParty || '');
    } else {
      resolvedPartyKey = inferLegacyPartyKey(d);
    }

    const matchedParty = resolvedPartyKey ? partyMap.get(resolvedPartyKey) : null;
    const movement = {
      ledgerEntryId: String(d.ledgerEntryId || row.id || ''),
      ledgerType: 'DIRECTOR_DEBT',
      dataEnv: recEnv,
      partyKey: matchedParty ? matchedParty.partyKey : (resolvedPartyKey || 'LEGACY_LINH_HUY'),
      directorParty: matchedParty ? matchedParty.name : sanitizeOpsText(d.directorParty || 'Công nợ Linh Huy (Lịch sử cũ)', 120),
      direction: dir,
      debtDirection: dirInfo.debtDirection,
      directionKey: dirInfo.directionKey,
      side: dirInfo.side,
      sideLabel: dirInfo.sideLabel,
      amount,
      isInterest,
      principalAmount: isInterest ? 0 : amount,
      interestAmount: isInterest ? amount : 0,
      loanCode,
      agreementCode,
      dualPostingOrderCode: String(d.dualPostingOrderCode || d.orderCode || '').trim().toUpperCase(),
      isException21_5: d.isException21_5 === true || Boolean(d.dualPostingOrderCode),
      accountGroup: String(d.accountGroup || ''),
      voucherNo: String(d.voucherNo || ''),
      bankTxId: String(d.bankTxId || ''),
      bankTxRef: String(d.bankTxRef || ''),
      entryDate: String(d.entryDate || d.txDate || d.createdAt || '').slice(0, 10),
      note: sanitizeOpsText(d.note || '', 400),
      migratedFromLegacy: isLegacy,
      legacyLabel: isLegacy ? sanitizeOpsText(d.fundLabel || 'Công nợ Linh Huy', 120) : '',
      category30: 'CONG_NO_GIAM_DOC',
      category30Label: 'Công nợ Giám đốc',
      createdBy: String(d.createdBy || ''),
      createdAt: String(d.createdAt || '')
    };

    if (isLegacy) {
      legacyMigratedRecords.push(movement);
    }

    if (matchedParty) {
      if (isInterest) {
        if (dir === 'IN') matchedParty.totalInterestIn += amount;
        else matchedParty.totalInterestOut += amount;
      } else {
        if (dir === 'IN') matchedParty.totalPrincipalIn += amount;
        else matchedParty.totalPrincipalOut += amount;
      }
      const targetBucket = dirInfo.debtDirection === CEO_DEBT_DIRECTIONS.CEO_BORROWS_COMPANY
        ? matchedParty.receivableBucket
        : matchedParty.payableBucket;
      if (isInterest) {
        if (dir === 'IN') targetBucket.interestInVnd += amount;
        else targetBucket.interestOutVnd += amount;
      } else {
        if (dir === 'IN') targetBucket.principalInVnd += amount;
        else targetBucket.principalOutVnd += amount;
      }
      if (loanCode) matchedParty.loanCodesSet.add(loanCode);
      if (agreementCode) matchedParty.agreementCodesSet.add(agreementCode);
      matchedParty.movements.push(movement);
    } else if (isLegacy) {
      if (isInterest) {
        if (dir === 'IN') legacyUnassignedInterestIn += amount;
        else legacyUnassignedInterestOut += amount;
      } else {
        if (dir === 'IN') legacyUnassignedPrincipalIn += amount;
        else legacyUnassignedPrincipalOut += amount;
      }
    }

    const subLedgerCode = agreementCode || loanCode;
    if (subLedgerCode && (!filterPartyKey || movement.partyKey === filterPartyKey)) {
      const agr = ensureAgreementSubLedger(subLedgerCode, {
        partyKey: movement.partyKey,
        directorParty: movement.directorParty,
        debtDirection: dirInfo.debtDirection,
        openingPrincipalVnd: 0,
        startDate: movement.entryDate
      });
      if (agr) {
        if (isInterest) {
          if (dir === 'IN') agr.interestInVnd += amount;
          else agr.interestOutVnd += amount;
          agr.interestTotalVnd = agr.interestInVnd + agr.interestOutVnd;
        } else if (agr.debtDirection === CEO_DEBT_DIRECTIONS.CEO_BORROWS_COMPANY) {
          if (dir === 'OUT') agr.principalIncreaseVnd += amount;
          else agr.principalRepaidVnd += amount;
        } else {
          if (dir === 'IN') agr.principalIncreaseVnd += amount;
          else agr.principalRepaidVnd += amount;
        }
        agr.remainingPrincipalVnd = agr.openingPrincipalVnd + agr.principalIncreaseVnd - agr.principalRepaidVnd;
        agr.movements.push(movement);
      }
    }

    if (!filterPartyKey || movement.partyKey === filterPartyKey) {
      allMovements.push(movement);
    }
  }

  allMovements.sort((a, b) => String(b.entryDate || b.createdAt || '').localeCompare(String(a.entryDate || a.createdAt || '')));
  legacyMigratedRecords.sort((a, b) => String(b.entryDate || b.createdAt || '').localeCompare(String(a.entryDate || a.createdAt || '')));

  let grandOpening = 0;
  let grandPrincipalIn = legacyUnassignedPrincipalIn;
  let grandPrincipalOut = legacyUnassignedPrincipalOut;
  let grandInterestIn = legacyUnassignedInterestIn;
  let grandInterestOut = legacyUnassignedInterestOut;
  const grandPayableBucket = makeEmptyTwoWayDirectorDebtBucket(0, 0);
  const grandReceivableBucket = makeEmptyTwoWayDirectorDebtBucket(0, 0);
  grandPayableBucket.principalInVnd += legacyUnassignedPrincipalIn;
  grandPayableBucket.principalOutVnd += legacyUnassignedPrincipalOut;
  grandPayableBucket.interestInVnd += legacyUnassignedInterestIn;
  grandPayableBucket.interestOutVnd += legacyUnassignedInterestOut;

  const parties = [];
  for (const p of partyMap.values()) {
    if (filterPartyKey && p.partyKey !== filterPartyKey) continue;
    const bal = computeDirectorDebtBalance({
      openingBalance: p.openingBalance,
      totalPrincipalIn: p.totalPrincipalIn,
      totalPrincipalOut: p.totalPrincipalOut,
      totalInterestIn: p.totalInterestIn,
      totalInterestOut: p.totalInterestOut
    });
    const twoWay = finalizeTwoWayDirectorDebtBuckets(p.payableBucket, p.receivableBucket);
    grandOpening += bal.openingBalance;
    grandPrincipalIn += bal.totalPrincipalIn;
    grandPrincipalOut += bal.totalPrincipalOut;
    grandInterestIn += bal.totalInterestIn;
    grandInterestOut += bal.totalInterestOut;

    grandPayableBucket.openingPrincipalVnd += twoWay.companyOwesDirector.openingPrincipalVnd;
    grandPayableBucket.openingInterestVnd += twoWay.companyOwesDirector.openingInterestVnd;
    grandPayableBucket.principalInVnd += twoWay.companyOwesDirector.principalInVnd;
    grandPayableBucket.principalOutVnd += twoWay.companyOwesDirector.principalOutVnd;
    grandPayableBucket.interestInVnd += twoWay.companyOwesDirector.interestInVnd;
    grandPayableBucket.interestOutVnd += twoWay.companyOwesDirector.interestOutVnd;

    grandReceivableBucket.openingPrincipalVnd += twoWay.directorOwesCompany.openingPrincipalVnd;
    grandReceivableBucket.openingInterestVnd += twoWay.directorOwesCompany.openingInterestVnd;
    grandReceivableBucket.principalInVnd += twoWay.directorOwesCompany.principalInVnd;
    grandReceivableBucket.principalOutVnd += twoWay.directorOwesCompany.principalOutVnd;
    grandReceivableBucket.interestInVnd += twoWay.directorOwesCompany.interestInVnd;
    grandReceivableBucket.interestOutVnd += twoWay.directorOwesCompany.interestOutVnd;

    p.movements.sort((a, b) => String(b.entryDate || b.createdAt || '').localeCompare(String(a.entryDate || a.createdAt || '')));
    const partyOpeningVerified = isCeoDebtOpeningVerified(p);
    parties.push({
      partyKey: p.partyKey,
      name: p.name,
      hidden: p.hidden === true,
      isDefault: p.isDefault === true,
      openingBalanceDate: '2027-01-01',
      openingBalance: bal.openingBalance,
      openingPayableVnd: p.openingPayableVnd,
      openingReceivableVnd: p.openingReceivableVnd,
      openingInterestPayableVnd: p.openingInterestPayableVnd,
      openingInterestReceivableVnd: p.openingInterestReceivableVnd,
      openingBalanceStatus: p.openingBalanceStatus,
      openingVerified: partyOpeningVerified,
      openingLockScope: 'ceo_debt_only',
      openingBalanceSetAt: p.openingBalanceSetAt,
      openingBalanceSetBy: p.openingBalanceSetBy,
      openingBalanceApprovedBy: p.openingBalanceApprovedBy,
      pendingOpeningBalanceEdit: p.pendingOpeningBalanceEdit,
      totalPrincipalIn: bal.totalPrincipalIn,
      totalPrincipalOut: bal.totalPrincipalOut,
      totalInterestIn: bal.totalInterestIn,
      totalInterestOut: bal.totalInterestOut,
      closingBalance: bal.closingBalance,
      closingPrincipalBalance: bal.closingPrincipalBalance,
      netInterest: bal.netInterest,
      twoWayBalance: twoWay,
      interestSeparated: true,
      loanCodes: Array.from(p.loanCodesSet).sort(),
      agreementCodes: Array.from(p.agreementCodesSet).sort(),
      movementsCount: p.movements.length,
      movements: p.movements
    });
  }

  const totals = computeDirectorDebtBalance({
    openingBalance: grandOpening,
    totalPrincipalIn: grandPrincipalIn,
    totalPrincipalOut: grandPrincipalOut,
    totalInterestIn: grandInterestIn,
    totalInterestOut: grandInterestOut
  });
  const twoWayTotals = finalizeTwoWayDirectorDebtBuckets(grandPayableBucket, grandReceivableBucket);

  const legacyUnassignedBalance = computeDirectorDebtBalance({
    openingBalance: 0,
    totalPrincipalIn: legacyUnassignedPrincipalIn,
    totalPrincipalOut: legacyUnassignedPrincipalOut,
    totalInterestIn: legacyUnassignedInterestIn,
    totalInterestOut: legacyUnassignedInterestOut
  });

  const agreements = Array.from(agreementsByCode.values()).map((a) => ({
    ...a,
    movementsCount: a.movements.length,
    movements: a.movements.sort((x, y) => String(y.entryDate || y.createdAt || '').localeCompare(String(x.entryDate || x.createdAt || '')))
  })).sort((a, b) => a.agreementCode.localeCompare(b.agreementCode));

  const activePartiesList = parties.filter((p) => !p.hidden);
  const anyPartyOpeningVerified = activePartiesList.some((p) => p.openingVerified === true);
  const allActivePartiesOpeningVerified = activePartiesList.length > 0 && activePartiesList.every((p) => p.openingVerified === true);

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    openingBalanceDate: '2027-01-01',
    openingLockStatus: {
      scope: 'ceo_debt_only',
      blocksOtherFinanceOps: false,
      anyPartyVerified: anyPartyOpeningVerified,
      allActivePartiesVerified: allActivePartiesOpeningVerified
    },
    canMutate: canActorMutateVouchers(actor),
    canManageParties: canActorActAsFounder(actor),
    parties,
    activeParties: activePartiesList,
    hiddenParties: parties.filter((p) => p.hidden),
    movements: allMovements,
    loanCodes: Array.from(allLoanCodesSet).sort(),
    agreementCodes: Array.from(allAgreementCodesSet).sort(),
    agreements,
    legacyMigratedRecords,
    legacyMigratedSummary: {
      count: legacyMigratedRecords.length,
      unassignedBalance: legacyUnassignedBalance
    },
    totals,
    twoWayTotals
  }, 200, corsHeaders);
}

/**
 * #19 Director Debt Movement: Strict Accountant ONLY (blocks Founder, Sales, Pilot Persona read-only).
 * Records simple IN (Thu) / OUT (Chi), separates interest vs principal, supports optional sequential VAY000001
 * and Exception 21.5 dualPostingOrderCode metadata.
 */
async function handleRecordDirectorDebtMovement(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chỉ Kế toán nghiệp vụ mới được ghi nhận phát sinh Công nợ Giám đốc.'
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawParty = sanitizeOpsText(body?.directorParty || body?.partyName || '', 120);
  const partyKeyInput = normalizeDirectorPartyKey(body?.partyKey || rawParty);
  if (!partyKeyInput) {
    return jsonResponse({ ok: false, error: 'DIRECTOR_PARTY_REQUIRED', message: 'Bắt buộc chọn đối tượng Giám đốc.' }, 400, corsHeaders);
  }

  const rawDir = foldVi(body?.direction || '').toUpperCase();
  let direction = '';
  if (rawDir === 'IN' || rawDir === 'THU') direction = 'IN';
  else if (rawDir === 'OUT' || rawDir === 'CHI') direction = 'OUT';
  if (!direction) {
    return jsonResponse({ ok: false, error: 'INVALID_DIRECTION', message: 'direction phải là IN (Thu) hoặc OUT (Chi).' }, 400, corsHeaders);
  }

  const rawPrincipal = Math.max(0, Math.round(Number(body?.principalAmount) || 0));
  const rawInterest = Math.max(0, Math.round(Number(body?.interestAmount) || 0));
  const amount = Math.round(Number(body?.amount ?? body?.amountVnd ?? (rawPrincipal > 0 ? rawPrincipal : rawInterest)) || 0);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return jsonResponse({ ok: false, error: 'INVALID_AMOUNT', message: 'Số tiền phải lớn hơn 0.' }, 400, corsHeaders);
  }

  const isInterest = body?.isInterest === true || (body?.amount === undefined && body?.amountVnd === undefined && rawPrincipal <= 0 && rawInterest > 0);
  const createLoanCode = body?.createLoanCode === true;
  const createAgreementCode = body?.createAgreementCode === true || String(body?.codeFormat || '').trim().toUpperCase() === 'CNGD';
  const explicitLoanCode = sanitizeOpsText(body?.loanCode || '', 32).toUpperCase();
  const explicitAgreementCode = sanitizeOpsText(body?.agreementCode || body?.ceoDebtCode || '', 32).toUpperCase();
  const dirInfo = normalizeDirectorDebtDirection(body?.debtDirection ?? body?.directionKey ?? body?.side ?? body?.directionType ?? 'company_owes_director');
  const dualPostingOrderCode = cleanOpsDocId(body?.dualPostingOrderCode || '', 48).toUpperCase();
  const accountGroup = resolveCanonicalFundAccountGroup(body?.accountGroup || body?.fundAccountGroup || 'OTHER_SOURCE', 'bank_transfer');
  const nowIso = new Date().toISOString();
  const entryDate = normalizeIsoDate(body?.entryDate || body?.txDate || body?.voucherDate, nowIso);
  const agreementYear = Math.max(2020, Math.min(2100, Number(body?.year || String(entryDate).slice(0, 4)) || 2027));
  const note = sanitizeOpsText(body?.note || body?.reason || '', 500);
  const bankTxId = cleanOpsDocId(body?.bankTxId || '', 96);
  const bankTxRef = sanitizeOpsText(body?.bankTxRef || body?.txRef || '', 96).toUpperCase();
  const voucherNo = cleanOpsDocId(body?.voucherNo || '', 64);
  const clientRequestId = sanitizeOpsText(body?.clientRequestId || body?.idempotencyKey || '', 120);
  const metaDocId = cleanOpsDocId(`director_debt_meta_${targetEnv}`, 64);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const idemKeyId = clientRequestId ? `ddbt_${targetEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'record_director_debt_movement',
          dataEnv: targetEnv,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snap = null;
      try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
      return {
        idempotentReplay: true,
        entryId: snap?.entryId || '',
        movement: snap?.movement || null,
        loanCode: snap?.loanCode || '',
        agreementCode: snap?.agreementCode || ''
      };
    }

    // M13 bankTxRef dedup lock (prevents duplicate posting of the same bank statement ref)
    const bankRefLockId = bankTxRef ? `ddbt_btx_${targetEnv}_${cleanOpsDocId(bankTxRef, 80)}` : '';
    const bankRefLock = bankRefLockId
      ? await checkAndClaimIdempotencyInTx(tx, env, bankRefLockId, () => ({
          action: 'record_director_debt_movement_bank_ref',
          dataEnv: targetEnv,
          bankTxRef
        }))
      : null;
    if (bankRefLock?.alreadyExists) {
      throw Object.assign(
        new Error(`Mã bút toán ngân hàng ${bankTxRef} đã được ghi nhận vào sổ Công nợ Giám đốc.`),
        { status: 409, code: 'DUPLICATE_DIRECTOR_DEBT_BANK_REF', payload: { bankTxRef } }
      );
    }

    const metaDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId);
    const metaMap = await tx.batchGet([metaDocName]);
    const meta = ensureDirectorDebtMetaDefaults(metaMap.get(metaDocName)?.data, targetEnv);
    const matchedParty = meta.parties.find((p) => p.partyKey === partyKeyInput);
    if (!matchedParty) {
      throw Object.assign(
        new Error(`Đối tượng Giám đốc "${rawParty || partyKeyInput}" không tồn tại trong danh sách.`),
        { status: 400, code: 'UNKNOWN_DIRECTOR_PARTY' }
      );
    }
    if (matchedParty.hidden === true) {
      throw Object.assign(
        new Error(`Đối tượng Giám đốc "${matchedParty.name}" đang ở trạng thái Ẩn, không thể ghi nhận phát sinh mới.`),
        { status: 409, code: 'DIRECTOR_PARTY_HIDDEN' }
      );
    }

    // M13 Scoped Opening Balance Guard: blocks ONLY CEO Debt mutations when 01/01/2027 opening is unverified (423 CEO_DEBT_OPENING_UNVERIFIED).
    // NEVER blocks normal income/expense vouchers!
    if (!isCeoDebtOpeningVerified(matchedParty)) {
      throw Object.assign(
        new Error(`Chưa xác minh số dư đầu kỳ Công nợ Giám đốc 01/01/2027 cho "${matchedParty.name}" — chỉ tạm khóa ghi Công nợ Giám đốc, không chặn các nghiệp vụ thu/chi khác.`),
        {
          status: 423,
          code: 'CEO_DEBT_OPENING_UNVERIFIED',
          payload: {
            errorCode: 'CEO_DEBT_OPENING_UNVERIFIED',
            scope: 'ceo_debt_only',
            blocksOtherFinanceOps: false,
            partyKey: matchedParty.partyKey,
            directorParty: matchedParty.name,
            openingBalanceStatus: matchedParty.openingBalanceStatus
          }
        }
      );
    }

    let loanCode = explicitLoanCode;
    let agreementCode = explicitAgreementCode || (/^CNGD-\d{4}-\d{3,}$/.test(explicitLoanCode) ? explicitLoanCode : '');
    if (createAgreementCode && !agreementCode) {
      const [allocatedAgr] = await allocateCounterBatchInTx(tx, env, targetEnv, `CNGD_${agreementYear}`, 1, {
        defaultStart: 1,
        formatFn: (seq) => formatCeoDebtCode(seq, agreementYear)
      });
      agreementCode = allocatedAgr;
      if (!loanCode && !createLoanCode) loanCode = allocatedAgr;
    }
    if (createLoanCode) {
      const [allocatedLoan] = await allocateCounterBatchInTx(tx, env, targetEnv, 'VAY', 1, {
        defaultStart: 1,
        formatFn: (seq) => formatDirectorLoanCode(seq)
      });
      loanCode = allocatedLoan;
    }

    const entryId = await allocatePaddedCounterInTx(tx, env, targetEnv, 'DDEB', { minDigits: 4, defaultStart: 1 });
    const exceptionEval = evaluateDirectorBookingReceiptException({
      accountGroup,
      category30: 'CONG_NO_GIAM_DOC',
      directorParty: matchedParty.name,
      confirmedCodeCell: dualPostingOrderCode,
      direction,
      amountVnd: amount
    });

    const movementDoc = {
      ledgerEntryId: entryId,
      ledgerType: 'DIRECTOR_DEBT',
      dataEnv: targetEnv,
      fundKey: 'CONG_NO_GIAM_DOC',
      fundLabel: 'Công nợ Giám đốc',
      category30: 'CONG_NO_GIAM_DOC',
      category30Label: 'Công nợ Giám đốc',
      partyKey: matchedParty.partyKey,
      directorParty: matchedParty.name,
      direction,
      debtDirection: dirInfo.debtDirection,
      directionKey: dirInfo.directionKey,
      side: dirInfo.side,
      sideLabel: dirInfo.sideLabel,
      amount,
      signedDelta: direction === 'IN' ? amount : -amount,
      isInterest,
      principalAmount: isInterest ? 0 : amount,
      interestAmount: isInterest ? amount : 0,
      loanCode,
      agreementCode,
      immutableAgreementCode: Boolean(agreementCode),
      dualPostingOrderCode,
      isException21_5: Boolean(dualPostingOrderCode) || exceptionEval.isDualPosting === true,
      exception21_5Reason: exceptionEval.reason,
      accountGroup,
      bankTxId,
      bankTxRef,
      voucherNo,
      orderCode: dualPostingOrderCode,
      entryDate,
      note,
      status: 'active',
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, entryId, movementDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'record_director_debt_movement',
      entityType: 'director_debt',
      entityId: entryId,
      dataEnv: targetEnv,
      detail: {
        entryId,
        directorParty: matchedParty.name,
        direction,
        debtDirection: dirInfo.debtDirection,
        directionKey: dirInfo.directionKey,
        side: dirInfo.side,
        amount,
        isInterest,
        loanCode,
        agreementCode,
        bankTxRef,
        dualPostingOrderCode,
        accountGroup,
        entryDate
      }
    });

    if (idem && !idem.alreadyExists) {
      idem.commitClaim({ entryId, movement: movementDoc, loanCode, agreementCode });
    }
    if (bankRefLock && !bankRefLock.alreadyExists) {
      bankRefLock.commitClaim({ entryId, bankTxRef });
    }

    return { idempotentReplay: false, entryId, movement: movementDoc, loanCode, agreementCode };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    entryId: txResult.entryId,
    loanCode: txResult.loanCode,
    agreementCode: txResult.agreementCode,
    movement: txResult.movement
  }, 200, corsHeaders);
}

/**
 * M13 — Create immutable CEO Debt agreement (`CNGD-2027-001`) separating 2 directions
 * (`company_owes_director` Phải trả vs `director_owes_company` Phải thu) and Principal vs Interest.
 * Strictly guarded by `canMutateCeoDebt` (403 for non-Founder/non-NV005, 423 CEO_DEBT_OPENING_UNVERIFIED
 * ONLY when opening balance 01/01/2027 is unverified — NEVER blocks other finance operations).
 */
async function handleCreateCeoDebtAgreement(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const personaErr = assertNotReadOnlyPersona(actor, corsHeaders, {
    errorCode: 'PERSONA_PREVIEW_READ_ONLY',
    message: 'Chế độ xem thử vai trò (Persona) không được phép tạo thỏa thuận Công nợ Giám đốc.'
  });
  if (personaErr) return personaErr;

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawParty = sanitizeOpsText(body?.directorParty || body?.partyName || '', 120);
  const partyKeyInput = normalizeDirectorPartyKey(body?.partyKey || rawParty);
  if (!partyKeyInput) {
    return jsonResponse({ ok: false, error: 'DIRECTOR_PARTY_REQUIRED', message: 'Bắt buộc chọn đối tượng Giám đốc.' }, 400, corsHeaders);
  }

  // Enforce RBAC BEFORE kill-switch and opening check
  const rbacProbe = canMutateCeoDebt(actor, { openingBalanceStatus: OPENING_BALANCE_STATUSES.VERIFIED }, { action: 'create_ceo_debt_agreement' });
  if (!rbacProbe.ok) {
    return jsonResponse(
      { ok: false, error: rbacProbe.errorCode, scope: rbacProbe.scope, blocksOtherFinanceOps: false, message: rbacProbe.message },
      rbacProbe.status,
      corsHeaders
    );
  }

  const ksErr = await checkFinanceKillSwitchResponse(env, saToken, config, fetcher, corsHeaders);
  if (ksErr) return ksErr;

  const nowIso = new Date().toISOString();
  const year = Math.max(2020, Math.min(2100, Math.floor(Number(body?.year || 2027) || 2027)));
  const dirInfo = normalizeDirectorDebtDirection(body?.debtDirection ?? body?.directionKey ?? body?.side ?? body?.directionType ?? 'company_owes_director');
  const metaDocId = cleanOpsDocId(`director_debt_meta_${targetEnv}`, 64);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const metaDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId);
    const metaMap = await tx.batchGet([metaDocName]);
    const meta = ensureDirectorDebtMetaDefaults(metaMap.get(metaDocName)?.data, targetEnv);
    const matchedParty = meta.parties.find((p) => p.partyKey === partyKeyInput);
    if (!matchedParty) {
      throw Object.assign(
        new Error(`Đối tượng Giám đốc "${rawParty || partyKeyInput}" không tồn tại.`),
        { status: 400, code: 'UNKNOWN_DIRECTOR_PARTY' }
      );
    }
    if (matchedParty.hidden === true) {
      throw Object.assign(
        new Error(`Đối tượng Giám đốc "${matchedParty.name}" đang ở trạng thái Ẩn.`),
        { status: 409, code: 'DIRECTOR_PARTY_HIDDEN' }
      );
    }

    const guard = canMutateCeoDebt(actor, matchedParty, { action: 'create_ceo_debt_agreement' });
    if (!guard.ok) {
      throw Object.assign(new Error(guard.message), {
        status: guard.status,
        code: guard.errorCode,
        payload: {
          errorCode: guard.errorCode,
          scope: guard.scope,
          blocksOtherFinanceOps: false,
          partyKey: matchedParty.partyKey,
          openingBalanceStatus: matchedParty.openingBalanceStatus
        }
      });
    }

    const [agreementCode] = await allocateCounterBatchInTx(tx, env, targetEnv, `CNGD_${year}`, 1, {
      defaultStart: 1,
      formatFn: (seq) => formatCeoDebtCode(seq, year)
    });

    const normalized = normalizeCeoDebtAgreement({
      ...body,
      agreementCode,
      year,
      directorParty: matchedParty.name,
      debtDirection: dirInfo.debtDirection,
      startDate: body?.startDate || body?.agreementDate || nowIso.slice(0, 10)
    }, { year });

    const docId = cleanOpsDocId(`CNGD_AGR_${targetEnv}_${agreementCode}`, 80);
    const agreementDoc = {
      ledgerEntryId: docId,
      ledgerType: 'DIRECTOR_DEBT_AGREEMENT',
      dataEnv: targetEnv,
      partyKey: matchedParty.partyKey,
      directorParty: matchedParty.name,
      agreementCode: normalized.agreementCode,
      loanCode: normalized.agreementCode,
      immutableCode: true,
      debtDirection: dirInfo.debtDirection,
      directionKey: dirInfo.directionKey,
      side: dirInfo.side,
      sideLabel: dirInfo.sideLabel,
      openingPrincipalVnd: normalized.principalVnd,
      principalVnd: normalized.principalVnd,
      interestVnd: normalized.interestVnd,
      interestRatePct: normalized.interestRatePct,
      interestSeparated: true,
      startDate: normalized.startDate,
      dueDate: normalized.dueDate,
      status: normalized.status,
      note: normalized.note,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, docId, agreementDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_ceo_debt_agreement',
      entityType: 'director_debt_agreement',
      entityId: agreementCode,
      dataEnv: targetEnv,
      detail: {
        agreementCode,
        partyKey: matchedParty.partyKey,
        directorParty: matchedParty.name,
        debtDirection: dirInfo.debtDirection,
        directionKey: dirInfo.directionKey,
        principalVnd: normalized.principalVnd,
        interestRatePct: normalized.interestRatePct
      }
    });

    return { agreementCode, agreement: agreementDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    agreementCode: txResult.agreementCode,
    immutableCode: true,
    agreement: txResult.agreement
  }, 200, corsHeaders);
}

/**
 * #19 Director Opening Balance (01/01/2027): Accountant or Founder sets initial balance;
 * editing an already-set balance requires Founder approval & records full before-after audit.
 * NEVER creates any fake cash voucher or bank transaction!
 */
async function handleSetDirectorOpeningBalance(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const personaErr = assertNotReadOnlyPersona(actor, corsHeaders, {
    errorCode: 'PERSONA_PREVIEW_READ_ONLY',
    message: 'Chế độ xem thử vai trò (Persona) không được phép sửa số dư đầu kỳ.'
  });
  if (personaErr) return personaErr;

  const isFounder = canActorActAsFounder(actor);
  const isStrictAcc = canActorMutateVouchers(actor);
  if (!isFounder && !isStrictAcc) {
    return jsonResponse(
      {
        ok: false,
        error: 'DIRECTOR_DEBT_FORBIDDEN',
        message: 'Chỉ Kế toán nghiệp vụ hoặc Founder mới được thiết lập số dư đầu kỳ Công nợ Giám đốc.'
      },
      403,
      corsHeaders
    );
  }

  const ksErr = await checkFinanceKillSwitchResponse(env, saToken, config, fetcher, corsHeaders);
  if (ksErr) return ksErr;

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawParty = sanitizeOpsText(body?.directorParty || body?.partyName || '', 120);
  const partyKeyInput = normalizeDirectorPartyKey(body?.partyKey || rawParty);
  if (!partyKeyInput) {
    return jsonResponse({ ok: false, error: 'DIRECTOR_PARTY_REQUIRED', message: 'Bắt buộc chọn đối tượng Giám đốc.' }, 400, corsHeaders);
  }

  const rawBalance = Number(body?.openingBalance ?? body?.balance ?? 0);
  if (!Number.isFinite(rawBalance)) {
    return jsonResponse({ ok: false, error: 'INVALID_OPENING_BALANCE', message: 'Số dư đầu kỳ không hợp lệ.' }, 400, corsHeaders);
  }
  const hasExplicitPayable = body?.openingPayableVnd !== undefined && body?.openingPayableVnd !== null && body?.openingPayableVnd !== '';
  const hasExplicitReceivable = body?.openingReceivableVnd !== undefined && body?.openingReceivableVnd !== null && body?.openingReceivableVnd !== '';
  const openingPayableVnd = hasExplicitPayable
    ? Math.max(0, Math.round(Number(body.openingPayableVnd) || 0))
    : Math.max(0, Math.round(rawBalance));
  const openingReceivableVnd = hasExplicitReceivable
    ? Math.max(0, Math.round(Number(body.openingReceivableVnd) || 0))
    : Math.max(0, Math.round(-rawBalance));
  const openingInterestPayableVnd = Math.max(0, Math.round(Number(body?.openingInterestPayableVnd) || 0));
  const openingInterestReceivableVnd = Math.max(0, Math.round(Number(body?.openingInterestReceivableVnd) || 0));
  const openingBalance = (hasExplicitPayable || hasExplicitReceivable)
    ? (openingPayableVnd - openingReceivableVnd)
    : Math.round(rawBalance);

  const rawStatus = String(body?.openingBalanceStatus || body?.openingStatus || '').trim().toUpperCase();
  const openingBalanceStatus = rawStatus === OPENING_BALANCE_STATUSES.VERIFIED || body?.verified === true
    ? OPENING_BALANCE_STATUSES.VERIFIED
    : OPENING_BALANCE_STATUSES.PENDING_VERIFICATION;
  const reason = sanitizeOpsText(body?.reason || body?.note || '', 400);
  const requestFounderApproval = body?.requestFounderApproval === true;
  const nowIso = new Date().toISOString();
  const metaDocId = cleanOpsDocId(`director_debt_meta_${targetEnv}`, 64);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const metaDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId);
    const metaMap = await tx.batchGet([metaDocName]);
    const meta = ensureDirectorDebtMetaDefaults(metaMap.get(metaDocName)?.data, targetEnv);
    const idx = meta.parties.findIndex((p) => p.partyKey === partyKeyInput);
    if (idx < 0) {
      throw Object.assign(
        new Error(`Không tìm thấy đối tượng Giám đốc "${rawParty || partyKeyInput}".`),
        { status: 404, code: 'DIRECTOR_PARTY_NOT_FOUND' }
      );
    }

    const prevParty = meta.parties[idx];
    const alreadySet = Boolean(prevParty.openingBalanceSetAt);
    const before = {
      openingBalance: prevParty.openingBalance,
      openingBalanceStatus: prevParty.openingBalanceStatus,
      openingBalanceSetAt: prevParty.openingBalanceSetAt,
      openingBalanceSetBy: prevParty.openingBalanceSetBy
    };

    if (alreadySet && !isFounder) {
      if (!requestFounderApproval) {
        throw Object.assign(
          new Error('Số dư đầu kỳ 01/01/2027 đã được thiết lập. Chỉnh sửa lại số dư đầu kỳ yêu cầu Founder phê duyệt.'),
          {
            status: 403,
            code: 'FOUNDER_APPROVAL_REQUIRED',
            payload: { requiresFounderApproval: true, partyKey: prevParty.partyKey }
          }
        );
      }

      const pendingEdit = {
        openingBalance,
        openingBalanceStatus,
        reason,
        requestedBy: actor.email,
        requestedByName: actor.name,
        requestedAt: nowIso
      };
      const updatedParty = {
        ...prevParty,
        pendingOpeningBalanceEdit: pendingEdit
      };
      const nextParties = meta.parties.map((p, i) => (i === idx ? updatedParty : p));
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId, {
        ...meta,
        parties: nextParties,
        updatedBy: actor.email,
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'request_director_opening_balance_edit',
        entityType: 'director_debt_meta',
        entityId: `${metaDocId}:${prevParty.partyKey}`,
        dataEnv: targetEnv,
        detail: { partyKey: prevParty.partyKey, directorParty: prevParty.name, before, requestedAfter: pendingEdit }
      });
      return { pendingFounderApproval: true, party: updatedParty, before, after: before };
    }

    const after = {
      openingBalance,
      openingPayableVnd,
      openingReceivableVnd,
      openingInterestPayableVnd,
      openingInterestReceivableVnd,
      openingBalanceStatus,
      openingBalanceDate: '2027-01-01',
      openingBalanceSetAt: nowIso,
      openingBalanceSetBy: actor.email,
      openingBalanceApprovedBy: isFounder ? actor.email : (prevParty.openingBalanceApprovedBy || '')
    };

    const historyEntry = {
      changedAt: nowIso,
      changedBy: actor.email,
      changedByRole: actor.staffRole || '',
      approvedBy: isFounder ? actor.email : '',
      reason,
      before,
      after: {
        openingBalance: after.openingBalance,
        openingBalanceStatus: after.openingBalanceStatus
      }
    };

    const updatedParty = {
      ...prevParty,
      ...after,
      pendingOpeningBalanceEdit: null,
      openingBalanceHistory: [...(Array.isArray(prevParty.openingBalanceHistory) ? prevParty.openingBalanceHistory : []), historyEntry]
    };
    const nextParties = meta.parties.map((p, i) => (i === idx ? updatedParty : p));

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId, {
      ...meta,
      parties: nextParties,
      updatedBy: actor.email,
      updatedAt: nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: alreadySet ? 'edit_director_opening_balance' : 'set_director_opening_balance',
      entityType: 'director_debt_meta',
      entityId: `${metaDocId}:${prevParty.partyKey}`,
      dataEnv: targetEnv,
      detail: {
        partyKey: prevParty.partyKey,
        directorParty: prevParty.name,
        openingBalanceDate: '2027-01-01',
        before,
        after,
        reason,
        fakeTransactionsCreated: 0
      }
    });

    return { pendingFounderApproval: false, party: updatedParty, before, after };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    pendingFounderApproval: Boolean(txResult.pendingFounderApproval),
    status: txResult.pendingFounderApproval ? 'PENDING_FOUNDER_APPROVAL' : txResult.party.openingBalanceStatus,
    openingBalanceDate: '2027-01-01',
    party: txResult.party,
    before: txResult.before,
    after: txResult.after,
    fakeTransactionsCreated: 0
  }, 200, corsHeaders);
}

/**
 * #19 Director Party Management: Founder / SuperAdmin ONLY can add new party or toggle hidden.
 * NEVER deletes a party or its ledger history!
 */
async function handleManageDirectorParty(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const personaErr = assertNotReadOnlyPersona(actor, corsHeaders, {
    errorCode: 'PERSONA_PREVIEW_READ_ONLY',
    message: 'Chế độ xem thử vai trò (Persona) không được phép quản trị danh sách Giám đốc.'
  });
  if (personaErr) return personaErr;

  if (!canActorActAsFounder(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FOUNDER_ONLY_ACTION',
        message: 'Chỉ Founder / SuperAdmin mới có quyền thêm hoặc ẩn đối tượng Công nợ Giám đốc.'
      },
      403,
      corsHeaders
    );
  }

  const ksErr = await checkFinanceKillSwitchResponse(env, saToken, config, fetcher, corsHeaders);
  if (ksErr) return ksErr;

  const operation = String(body?.operation || body?.op || body?.mode || 'add').trim().toLowerCase();
  if (operation === 'delete' || operation === 'remove' || body?.delete === true) {
    return jsonResponse(
      {
        ok: false,
        error: 'DIRECTOR_PARTY_DELETE_FORBIDDEN',
        message: 'Không được phép xóa đối tượng Công nợ Giám đốc hoặc lịch sử giao dịch — chỉ được chuyển trạng thái Ẩn (hidden: true).'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawName = sanitizeOpsText(body?.partyName || body?.directorParty || body?.name || '', 120);
  const partyKeyInput = normalizeDirectorPartyKey(body?.partyKey || rawName);
  if (!partyKeyInput || (operation === 'add' && rawName.length < 2)) {
    return jsonResponse({ ok: false, error: 'INVALID_PARTY_NAME', message: 'Tên đối tượng Giám đốc phải có ít nhất 2 ký tự.' }, 400, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const metaDocId = cleanOpsDocId(`director_debt_meta_${targetEnv}`, 64);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const metaDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId);
    const metaMap = await tx.batchGet([metaDocName]);
    const meta = ensureDirectorDebtMetaDefaults(metaMap.get(metaDocName)?.data, targetEnv);

    if (operation === 'add') {
      if (meta.parties.some((p) => p.partyKey === partyKeyInput)) {
        throw Object.assign(new Error(`Đối tượng "${rawName}" đã tồn tại.`), { status: 409, code: 'DIRECTOR_PARTY_EXISTS' });
      }
      const newParty = {
        partyKey: partyKeyInput,
        name: rawName,
        hidden: false,
        isDefault: false,
        openingBalance: 0,
        openingBalanceStatus: OPENING_BALANCE_STATUSES.PENDING_VERIFICATION,
        openingBalanceDate: '2027-01-01',
        openingBalanceSetAt: '',
        openingBalanceSetBy: '',
        openingBalanceApprovedBy: '',
        openingBalanceHistory: [],
        pendingOpeningBalanceEdit: null,
        createdAt: nowIso,
        createdBy: actor.email
      };
      const nextParties = [...meta.parties, newParty];
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId, {
        ...meta,
        parties: nextParties,
        updatedBy: actor.email,
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'director_party_add',
        entityType: 'director_debt_meta',
        entityId: `${metaDocId}:${newParty.partyKey}`,
        dataEnv: targetEnv,
        detail: { partyKey: newParty.partyKey, name: newParty.name }
      });
      return { party: newParty, parties: nextParties };
    }

    if (operation === 'hide' || operation === 'unhide' || operation === 'show' || operation === 'toggle_hidden' || operation === 'set_hidden') {
      const idx = meta.parties.findIndex((p) => p.partyKey === partyKeyInput);
      if (idx < 0) {
        throw Object.assign(new Error('DIRECTOR_PARTY_NOT_FOUND'), { status: 404, code: 'DIRECTOR_PARTY_NOT_FOUND' });
      }
      const prev = meta.parties[idx];
      let nextHidden = prev.hidden === true;
      if (operation === 'hide') nextHidden = true;
      else if (operation === 'unhide' || operation === 'show') nextHidden = false;
      else if (operation === 'set_hidden') nextHidden = body?.hidden === true;
      else nextHidden = !prev.hidden;

      const updatedParty = { ...prev, hidden: nextHidden, updatedAt: nowIso, updatedBy: actor.email };
      const nextParties = meta.parties.map((p, i) => (i === idx ? updatedParty : p));
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId, {
        ...meta,
        parties: nextParties,
        updatedBy: actor.email,
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: nextHidden ? 'director_party_hide' : 'director_party_unhide',
        entityType: 'director_debt_meta',
        entityId: `${metaDocId}:${updatedParty.partyKey}`,
        dataEnv: targetEnv,
        detail: { partyKey: updatedParty.partyKey, name: updatedParty.name, hiddenBefore: prev.hidden, hiddenAfter: nextHidden }
      });
      return { party: updatedParty, parties: nextParties };
    }

    throw Object.assign(new Error('INVALID_OPERATION'), { status: 400, code: 'INVALID_OPERATION' });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    party: txResult.party,
    parties: txResult.parties
  }, 200, corsHeaders);
}

/**
 * #21 Reserve Fund 5 DP Codes: lists all 5 codes, budgets (default null = 0 virtual cost),
 * monthly & YTD accrual vs actual bank spend, with affectsAccountingProfit: false & affectsLanAnhCommission: false.
 */
async function handleListReserveFunds(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorSeeActualPaid(actor) && !canActorViewDirectorDebt(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'RESERVE_FUND_FORBIDDEN',
        message: 'Bạn không có quyền xem dữ liệu Quỹ dự phòng nội bộ.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const year = /^\d{4}$/.test(String(body?.year || '').trim()) ? String(body.year).trim() : '2027';
  const targetMonth = /^\d{4}-\d{2}$/.test(String(body?.month || body?.targetMonth || '').trim())
    ? String(body.month || body.targetMonth).trim()
    : '';
  const cfgDocId = cleanOpsDocId(`reserve_fund_2027_${targetEnv}`, 64);

  const [cfgSnap, ledgerRows] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, cfgDocId, fetcher).catch(() => null),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, { maxPages: 4, pageSize: 300, maxDocs: 1200 }, fetcher).catch(() => [])
  ]);

  const rawBudgets = cfgSnap?.data?.budgets && typeof cfgSnap.data.budgets === 'object' ? cfgSnap.data.budgets : {};
  const annualBudgets = {};
  const monthlyBudgets = {};
  for (const def of RESERVE_FUND_CODES_5) {
    const val = rawBudgets[def.code];
    if (val === null || val === undefined || val === '') {
      annualBudgets[def.code] = null;
      monthlyBudgets[def.code] = null;
    } else {
      const n = Math.max(0, Math.round(Number(val) || 0));
      annualBudgets[def.code] = n;
      monthlyBudgets[def.code] = Math.round(n / 12);
    }
  }

  const reserveTxRows = [];
  for (const row of ledgerRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    if (String(d.ledgerType || '').toUpperCase() !== 'RESERVE_FUND_DP') continue;
    if (String(d.status || 'active').toLowerCase() === 'voided') continue;
    reserveTxRows.push({
      ledgerEntryId: String(d.ledgerEntryId || row.id || ''),
      ...d
    });
  }
  reserveTxRows.sort((a, b) => String(b.txDate || b.entryDate || b.createdAt || '').localeCompare(String(a.txDate || a.entryDate || a.createdAt || '')));

  const ytdSummary = computeReserveFundSummary(annualBudgets, reserveTxRows, year);
  const effectiveMonth = targetMonth || `${year}-01`;
  const monthlySummary = computeReserveFundSummary(monthlyBudgets, reserveTxRows, effectiveMonth);

  const activeSummary = targetMonth ? monthlySummary : ytdSummary;
  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    year,
    targetMonth,
    codes: RESERVE_FUND_CODES_5,
    budgets: annualBudgets,
    monthlyBudgets,
    items: activeSummary.items,
    totals: activeSummary.totals,
    summary: activeSummary,
    monthlySummary,
    ytdSummary,
    transactions: reserveTxRows,
    affectsAccountingProfit: false,
    affectsLanAnhCommission: false,
    virtualCostWhenEmpty: 0
  }, 200, corsHeaders);
}

/**
 * #21 Reserve Fund Annual Budget Save: Founder or Accountant (blocks Pilot Persona read-only & Sales).
 * Accepts null/empty per DP code to keep blank with 0 virtual cost.
 */
async function handleSaveReserveFundBudget(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const personaErr = assertNotReadOnlyPersona(actor, corsHeaders, {
    errorCode: 'PERSONA_PREVIEW_READ_ONLY',
    message: 'Chế độ xem thử vai trò (Persona) không được phép lưu ngân sách Quỹ dự phòng.'
  });
  if (personaErr) return personaErr;

  if (!canActorMutateVouchers(actor) && !canActorActAsFounder(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'RESERVE_FUND_FORBIDDEN',
        message: 'Chỉ Kế toán nghiệp vụ hoặc Founder mới có quyền cập nhật kế hoạch Quỹ dự phòng.'
      },
      403,
      corsHeaders
    );
  }

  const ksErr = await checkFinanceKillSwitchResponse(env, saToken, config, fetcher, corsHeaders);
  if (ksErr) return ksErr;

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const year = /^\d{4}$/.test(String(body?.year || '').trim()) ? String(body.year).trim() : '2027';
  const cfgDocId = cleanOpsDocId(`reserve_fund_2027_${targetEnv}`, 64);

  const patchEntries = [];
  if (Array.isArray(body?.budgets)) {
    for (const item of body.budgets) {
      if (!item || typeof item !== 'object') continue;
      patchEntries.push([item.code || item.reserveFundCode || '', item.annualBudget ?? item.budgetAmount ?? item.amount]);
    }
  } else if (body?.budgets && typeof body.budgets === 'object') {
    for (const [k, v] of Object.entries(body.budgets)) {
      const val = (v && typeof v === 'object') ? (v.annualBudget ?? v.budgetAmount ?? v.amount) : v;
      patchEntries.push([k, val]);
    }
  } else if (body?.code || body?.reserveFundCode) {
    patchEntries.push([body.code || body.reserveFundCode, body.annualBudget ?? body.budgetAmount ?? body.amount]);
  } else {
    return jsonResponse({ ok: false, error: 'BUDGETS_REQUIRED', message: 'Thiếu dữ liệu ngân sách Quỹ dự phòng.' }, 400, corsHeaders);
  }

  const validatedPatch = {};
  for (const [rawCode, rawVal] of patchEntries) {
    const code = normalizeReserveFundCode(rawCode);
    if (!code) {
      return jsonResponse(
        { ok: false, error: 'INVALID_RESERVE_FUND_CODE', message: `Mã Quỹ dự phòng "${String(rawCode)}" không thuộc 5 mã chuẩn.` },
        400,
        corsHeaders
      );
    }
    if (rawVal === null || rawVal === undefined || String(rawVal).trim() === '') {
      validatedPatch[code] = null;
    } else {
      const num = Number(rawVal);
      if (!Number.isFinite(num) || num < 0) {
        return jsonResponse(
          { ok: false, error: 'INVALID_BUDGET_AMOUNT', message: `Ngân sách mã ${code} phải >= 0 hoặc để trống.` },
          400,
          corsHeaders
        );
      }
      validatedPatch[code] = Math.round(num);
    }
  }

  const nowIso = new Date().toISOString();
  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const cfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, cfgDocId);
    const snapMap = await tx.batchGet([cfgName]);
    const prevDoc = snapMap.get(cfgName)?.data || {};
    const prevBudgets = prevDoc.budgets && typeof prevDoc.budgets === 'object' ? prevDoc.budgets : {};

    const nextBudgets = {};
    for (const def of RESERVE_FUND_CODES_5) {
      if (Object.prototype.hasOwnProperty.call(validatedPatch, def.code)) {
        nextBudgets[def.code] = validatedPatch[def.code];
      } else if (Object.prototype.hasOwnProperty.call(prevBudgets, def.code)) {
        nextBudgets[def.code] = prevBudgets[def.code];
      } else {
        nextBudgets[def.code] = null;
      }
    }

    const nextDoc = {
      configId: cfgDocId,
      dataEnv: targetEnv,
      year,
      budgets: nextBudgets,
      affectsAccountingProfit: false,
      affectsLanAnhCommission: false,
      updatedBy: actor.email,
      updatedByName: actor.name,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, cfgDocId, nextDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_reserve_fund_budget',
      entityType: 'reserve_fund_config',
      entityId: cfgDocId,
      dataEnv: targetEnv,
      detail: { year, beforeBudgets: prevBudgets, afterBudgets: nextBudgets }
    });

    return { budgets: nextBudgets };
  }, { fetcher });

  const ytdSummary = computeReserveFundSummary(txResult.budgets, [], year);
  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    year,
    budgets: txResult.budgets,
    ytdSummary,
    affectsAccountingProfit: false,
    affectsLanAnhCommission: false,
    virtualCostWhenEmpty: 0
  }, 200, corsHeaders);
}

/**
 * #21 Split 1 Bank Transaction across multiple DP Reserve Fund codes atomically on Web.
 * Strict Accountant ONLY (blocks Founder, Sales, Pilot Persona read-only).
 */
async function handleSplitReserveFundTx(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorMutateVouchers(actor)) {
    return forbiddenFinanceMutationResponse(
      actor,
      corsHeaders,
      'Chỉ Kế toán nghiệp vụ mới được tách giao dịch Quỹ dự phòng theo mã DP.'
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const totalAmount = Math.round(Number(body?.totalAmount ?? body?.amount) || 0);
  const splits = Array.isArray(body?.splits) ? body.splits : [];
  const validation = validateReserveFundSplit(totalAmount, splits);
  if (!validation.ok) {
    return jsonResponse(
      {
        ok: false,
        error: validation.errorCode,
        validation,
        message: 'Phân tách mã Quỹ dự phòng không khớp tổng số tiền hoặc mã DP không hợp lệ.'
      },
      400,
      corsHeaders
    );
  }

  const rawDir = foldVi(body?.direction || 'OUT').toUpperCase();
  const direction = (rawDir === 'IN' || rawDir === 'THU') ? 'IN' : 'OUT';
  const nowIso = new Date().toISOString();
  const txDate = normalizeIsoDate(body?.txDate || body?.entryDate || body?.voucherDate, nowIso);
  const bankTxId = cleanOpsDocId(body?.bankTxId || '', 96);
  const voucherNo = cleanOpsDocId(body?.voucherNo || '', 64);
  const accountGroup = resolveCanonicalFundAccountGroup(body?.accountGroup || body?.fundAccountGroup || 'COMPANY_BANK', 'bank_transfer');
  const note = sanitizeOpsText(body?.note || '', 500);
  const clientRequestId = sanitizeOpsText(body?.clientRequestId || body?.idempotencyKey || '', 120);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const idemKeyId = clientRequestId ? `rfsp_${targetEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'split_reserve_fund_tx',
          dataEnv: targetEnv,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snap = null;
      try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
      return {
        idempotentReplay: true,
        entryId: snap?.entryId || '',
        splitTx: snap?.splitTx || null
      };
    }

    let linkedBankTx = null;
    if (bankTxId) {
      const btName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxId);
      const btMap = await tx.batchGet([btName]);
      const btSnap = btMap.get(btName);
      if (btSnap?.exists && btSnap.data) {
        linkedBankTx = btSnap.data;
      }
    }

    const entryId = await allocatePaddedCounterInTx(tx, env, targetEnv, 'RFDP', { minDigits: 4, defaultStart: 1 });
    const splitCodes = validation.splits.map((s) => s.code);
    const splitDoc = {
      ledgerEntryId: entryId,
      ledgerType: 'RESERVE_FUND_DP',
      dataEnv: targetEnv,
      fundKey: 'QUY_DU_PHONG',
      fundLabel: 'Quỹ dự phòng',
      category30: 'QUY_DU_PHONG',
      category30Label: 'Quỹ dự phòng',
      direction,
      amount: validation.totalAmount,
      totalAmount: validation.totalAmount,
      splits: validation.splits,
      splitCodes,
      bankTxId,
      voucherNo,
      accountGroup,
      txDate,
      entryDate: txDate,
      ym: txDate.slice(0, 7),
      note,
      affectsAccountingProfit: false,
      affectsLanAnhCommission: false,
      status: 'active',
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.FUND_LEDGERS, entryId, splitDoc);

    if (linkedBankTx && bankTxId) {
      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxId, {
        ...linkedBankTx,
        category30: linkedBankTx.category30 || 'QUY_DU_PHONG',
        reserveFundSplitId: entryId,
        reserveFundCodes: splitCodes,
        updatedAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'split_reserve_fund_tx',
      entityType: 'reserve_fund_tx',
      entityId: entryId,
      dataEnv: targetEnv,
      detail: {
        entryId,
        bankTxId,
        voucherNo,
        direction,
        totalAmount: validation.totalAmount,
        splits: validation.splits,
        txDate
      }
    });

    if (idem && !idem.alreadyExists) {
      idem.commitClaim({ entryId, splitTx: splitDoc });
    }

    return { idempotentReplay: false, entryId, splitTx: splitDoc };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    entryId: txResult.entryId,
    splitTx: txResult.splitTx,
    validation,
    affectsAccountingProfit: false,
    affectsLanAnhCommission: false
  }, 200, corsHeaders);
}

/* ============================================================================
 * v6.8.43 (T21-M03 & M15B #1/#2) — Payment Hub, Real-Date COD, Sufficient
 * Receipt Gate, Advance Lifecycle & Anti-Duplicate / Bank-Change Lock
 * Stored additively inside OPS_COLLECTIONS.VOUCHERS_CASH via recordKind:
 *   - 'payment_request'
 *   - 'advance_request'
 * ZERO new Firestore collections; ZERO corruption of computeThreeFinancialMetrics.
 * ============================================================================ */

function normalizeOrderCodesList(rawOrderCodes, primaryOrderCode = '') {
  const out = [];
  const seen = new Set();
  const pushOne = (raw) => {
    const clean = cleanOpsDocId(String(raw || '').trim().toUpperCase(), 48).toUpperCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  };
  if (Array.isArray(rawOrderCodes)) {
    for (const c of rawOrderCodes) pushOne(c);
  } else if (typeof rawOrderCodes === 'string' && rawOrderCodes.trim()) {
    for (const part of rawOrderCodes.split(/[,;\n\r\s]+/)) pushOne(part);
  }
  if (primaryOrderCode) pushOne(primaryOrderCode);
  return out;
}

function extractBeneficiaryBank(raw = {}) {
  const src = (raw?.beneficiaryBank && typeof raw.beneficiaryBank === 'object') ? raw.beneficiaryBank : raw;
  const bankAccountNumber = sanitizeOpsText(src?.bankAccountNumber || src?.accountNumber || raw?.bankAccountNumber || '', 64);
  const bankName = sanitizeOpsText(src?.bankName || raw?.bankName || '', 120);
  const bankAccountHolder = sanitizeOpsText(src?.bankAccountHolder || src?.accountHolder || raw?.bankAccountHolder || '', 140);
  if (!bankAccountNumber && !bankName && !bankAccountHolder) return null;
  return { bankAccountNumber, bankName, bankAccountHolder };
}

function extractApprovedSupplierBank(supDoc = null) {
  if (!supDoc || typeof supDoc !== 'object') return null;
  const nested = (supDoc.approvedBankProfile && typeof supDoc.approvedBankProfile === 'object')
    ? supDoc.approvedBankProfile
    : ((supDoc.bankInfo && typeof supDoc.bankInfo === 'object') ? supDoc.bankInfo : supDoc);
  const bankAccountNumber = sanitizeOpsText(nested.bankAccountNumber || nested.accountNumber || supDoc.bankAccountNumber || supDoc.accountNumber || '', 64);
  const bankName = sanitizeOpsText(nested.bankName || supDoc.bankName || '', 120);
  const bankAccountHolder = sanitizeOpsText(nested.bankAccountHolder || nested.accountHolder || supDoc.bankAccountHolder || supDoc.accountHolder || '', 140);
  if (!bankAccountNumber && !bankName && !bankAccountHolder) return null;
  return { bankAccountNumber, bankName, bankAccountHolder };
}

function matchesPaymentHubSearch(item, qFolded) {
  if (!qFolded) return true;
  const parts = [
    item.requestId,
    item.advanceId,
    item.voucherNo,
    item.orderCode,
    ...(Array.isArray(item.orderCodes) ? item.orderCodes : []),
    item.supplierCode,
    item.supplierName,
    item.guestRepName,
    item.staffId,
    item.staffName,
    item.staffEmail,
    item.uncRef,
    item.reason,
    item.note,
    item.beneficiaryBank?.bankAccountNumber,
    item.beneficiaryBank?.bankName,
    item.beneficiaryBank?.bankAccountHolder
  ];
  return foldVi(parts.filter(Boolean).join(' ')).includes(qFolded);
}

function matchesPaymentSourceFilter(recordSource, sourceFilter) {
  if (!sourceFilter || sourceFilter === 'ALL') return true;
  return normalizePaymentSourceGroup(recordSource) === sourceFilter;
}

function isBankTxReconciledForPaymentRequest(pr, bankTxs) {
  if (!pr || !Array.isArray(bankTxs) || !bankTxs.length) return null;
  const prId = String(pr.requestId || pr.id || pr.voucherNo || '').trim().toUpperCase();
  const prUnc = String(pr.uncRef || '').trim().toUpperCase();
  const explicitTxId = String(pr.reconciledBankTxId || pr.bankTxId || '').trim().toUpperCase();
  for (const tx of bankTxs) {
    if (!tx) continue;
    const txId = String(tx.txId || tx.id || '').trim().toUpperCase();
    const txLinkedReq = String(tx.linkedPaymentRequestId || tx.paymentRequestId || '').trim().toUpperCase();
    const txUnc = String(tx.uncRef || tx.bankRef || tx.referenceCode || '').trim().toUpperCase();
    const isReconciledTx = tx.reconciled === true
      || String(tx.status || '').trim().toLowerCase() === 'reconciled'
      || String(tx.reconcileStatus || '').trim().toLowerCase() === 'reconciled'
      || Number(tx.allocatedAmount || 0) > 0;
    if (explicitTxId && txId && explicitTxId === txId) return tx;
    if (prId && txLinkedReq && txLinkedReq === prId) return tx;
    if (prUnc && txUnc && prUnc === txUnc && isReconciledTx) return tx;
  }
  return null;
}

async function handleListPaymentHub(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const subroleErr = assertAccountingSubroleAllowed(
    actor,
    [ACCOUNTING_SUBROLES.GENERAL, ACCOUNTING_SUBROLES.PAYMENT],
    corsHeaders
  );
  if (subroleErr) return subroleErr;
  if (!canActorViewPaymentHub(actor)) {
    return jsonResponse(
      { ok: false, error: 'PAYMENT_HUB_FORBIDDEN', message: 'Bạn không có quyền truy cập khu vực Thanh toán.' },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const qRaw = sanitizeOpsText(body?.q || '', 120);
  const qFolded = foldVi(qRaw);
  const sourceFilter = normalizePaymentSourceGroup(body?.sourceFilter || 'ALL');
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now();
  const codBucketFilter = String(body?.codBucket || '').trim().toLowerCase();

  const [voucherList, orderList, bankTxList] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, { pageSize: 500, maxPages: 4, maxDocs: 2000 }, fetcher).then((docs) => ({ docs })).catch(() => ({ docs: [] })),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, { pageSize: 500, maxPages: 4, maxDocs: 2000 }, fetcher).then((docs) => ({ docs })).catch(() => ({ docs: [] })),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, { pageSize: 500, maxPages: 4, maxDocs: 2000 }, fetcher).then((docs) => ({ docs })).catch(() => ({ docs: [] }))
  ]);

  const bankTxs = [];
  for (const row of (bankTxList?.docs || [])) {
    const t = row?.data || {};
    if ((t.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    bankTxs.push({ txId: String(t.txId || row.id || ''), ...t });
  }

  const allPaymentRequests = [];
  const allAdvances = [];
  const approvedAdvanceByOrder = new Map();

  for (const row of (voucherList?.docs || [])) {
    const d = row?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (d.isDeleted === true || String(d.status || '').toLowerCase() === 'voided') continue;
    const rk = String(d.recordKind || '').trim().toLowerCase();
    if (rk === 'payment_request') {
      const reqId = String(d.requestId || d.voucherNo || row.id || '');
      const srcGrp = normalizePaymentSourceGroup(d.sourceGroup || d.accountGroup || d.fundAccountGroup || 'COMPANY_ACCOUNT');
      const pr = {
        ...d,
        id: reqId,
        requestId: reqId,
        voucherNo: reqId,
        sourceGroup: srcGrp,
        amountVnd: Math.max(0, Math.round(Number(d.amountVnd ?? d.amount) || 0)),
        creditOffsetVnd: Math.max(0, Math.round(Number(d.creditOffsetVnd) || 0)),
        orderCodes: normalizeOrderCodesList(d.orderCodes, d.orderCode)
      };
      allPaymentRequests.push(pr);
    } else if (rk === 'advance_request') {
      const advId = String(d.advanceId || d.voucherNo || row.id || '');
      const srcGrp = normalizePaymentSourceGroup(d.sourceGroup || d.accountGroup || 'COMPANY_ACCOUNT');
      const amt = Math.max(0, Math.round(Number(d.amountVnd ?? d.amount) || 0));
      const st = String(d.status || 'pending_approval').trim().toLowerCase();
      const dueCls = classifyCodPriorityBucketVn(d.dueDate || '', nowMs);
      const adv = {
        ...d,
        id: advId,
        advanceId: advId,
        voucherNo: advId,
        advanceType: VALID_ADVANCE_TYPES.has(d.advanceType) ? d.advanceType : 'booking_advance',
        status: st,
        sourceGroup: srcGrp,
        amountVnd: amt,
        dueBucket: dueCls.bucket,
        dueLabel: dueCls.label,
        isOverdue: st === 'approved' && dueCls.bucket === 'overdue'
      };
      allAdvances.push(adv);
      if (st === 'approved' && adv.advanceType === 'booking_advance' && adv.orderCode) {
        const oc = String(adv.orderCode).trim().toUpperCase();
        approvedAdvanceByOrder.set(oc, (approvedAdvanceByOrder.get(oc) || 0) + amt);
      }
    }
  }

  // Classify payment requests into the 3 workflow lists
  const pendingTransfer = [];
  const transferredWaitingStatement = [];
  const reconciledOnStatement = [];

  for (const pr of allPaymentRequests) {
    if (!matchesPaymentSourceFilter(pr.sourceGroup, sourceFilter)) continue;
    if (!matchesPaymentHubSearch(pr, qFolded)) continue;

    const wf = String(pr.workflowStatus || '').trim().toLowerCase();
    const st = String(pr.status || '').trim().toLowerCase();
    if (wf === 'reconciled_on_statement' || st === 'reconciled') {
      reconciledOnStatement.push({ ...pr, workflowStatus: 'reconciled_on_statement' });
    } else if (wf === 'transferred_waiting_statement' || st === 'transferred') {
      const matchedTx = isBankTxReconciledForPaymentRequest(pr, bankTxs);
      if (matchedTx) {
        reconciledOnStatement.push({
          ...pr,
          workflowStatus: 'reconciled_on_statement',
          reconciledBankTxId: matchedTx.txId || matchedTx.id || pr.reconciledBankTxId || '',
          reconciledAt: pr.reconciledAt || matchedTx.updatedAt || matchedTx.txDate || ''
        });
      } else {
        transferredWaitingStatement.push({ ...pr, workflowStatus: 'transferred_waiting_statement' });
      }
    } else {
      pendingTransfer.push({ ...pr, workflowStatus: 'pending_transfer' });
    }
  }

  const byNewest = (a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
  pendingTransfer.sort(byNewest);
  transferredWaitingStatement.sort(byNewest);
  reconciledOnStatement.sort(byNewest);

  // Compute real-date COD priority buckets via classifyCodPriorityBucketVn
  const codBuckets = {
    overdue: [],
    today: [],
    next_7_days: [],
    future: [],
    no_due: []
  };

  for (const row of (orderList?.docs || [])) {
    const o = row?.data || {};
    const orderCode = String(o.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (o.isDeleted === true || String(o.status || '').toLowerCase() === 'deleted' || String(o.status || '').toLowerCase() === 'cancelled') continue;

    const totalReceivable = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const actualReceived = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const totalPayable = Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
    const actualPaid = Math.max(0, Math.round(Number(o.actualPaid) || 0));
    const creditOffsetVnd = Math.max(0, Math.round(Number(o.creditOffsetVnd) || 0));
    const remainingPayable = Math.max(0, totalPayable - actualPaid - creditOffsetVnd);
    if (remainingPayable <= 0) continue;

    const dueDate = String(
      o.codDueDate
      || o.paymentDueDate
      || o.supplierPaymentDeadline
      || o.paymentDeadline
      || o.depositDeadline
      || o.checkIn
      || ''
    ).trim().slice(0, 10);
    const codCls = classifyCodPriorityBucketVn(dueDate, nowMs);
    const approvedAdvanceVnd = approvedAdvanceByOrder.get(orderCode) || 0;
    const receiptCheck = evaluateSufficientReceiptForDisbursement({
      totalReceivable,
      actualReceived,
      approvedAdvanceVnd,
      requestedPayVnd: remainingPayable,
      creditOffsetVnd
    });

    const codItem = {
      orderCode,
      guestRepName: sanitizeOpsText(o.guestRepName || '', 120),
      supplierCode: sanitizeOpsText(o.supplierCode || o.primarySupplierCode || '', 48).toUpperCase(),
      supplierName: sanitizeOpsText(o.supplierName || o.primaryServiceName || '', 160),
      checkIn: String(o.checkIn || '').slice(0, 10),
      checkOut: String(o.checkOut || '').slice(0, 10),
      dueDate,
      codBucket: codCls.bucket,
      codLabel: codCls.label,
      daysDiff: codCls.daysDiff,
      isDueOrOverdue: codCls.isDueOrOverdue,
      totalReceivable,
      actualReceived,
      totalPayable,
      actualPaid,
      creditOffsetVnd,
      remainingPayable,
      approvedAdvanceVnd,
      sufficientReceiptOk: receiptCheck.ok,
      sufficientReceiptShortfallVnd: receiptCheck.shortfallVnd,
      fundedBy: receiptCheck.fundedBy,
      sourceGroup: normalizePaymentSourceGroup(o.paymentSourceGroup || 'COMPANY_ACCOUNT')
    };

    if (!matchesPaymentHubSearch(codItem, qFolded)) continue;
    if (codBucketFilter && codBucketFilter !== 'all' && codItem.codBucket !== codBucketFilter) continue;

    const bucketArr = codBuckets[codCls.bucket] || codBuckets.no_due;
    bucketArr.push(codItem);
  }

  for (const arr of Object.values(codBuckets)) {
    arr.sort((a, b) => String(a.dueDate || '9999-99-99').localeCompare(String(b.dueDate || '9999-99-99')));
  }

  const sumVnd = (list, field = 'amountVnd') => list.reduce((s, r) => s + Math.max(0, Math.round(Number(r[field]) || 0)), 0);

  const codSummary = {
    overdueCount: codBuckets.overdue.length,
    overdueTotalVnd: sumVnd(codBuckets.overdue, 'remainingPayable'),
    todayCount: codBuckets.today.length,
    todayTotalVnd: sumVnd(codBuckets.today, 'remainingPayable'),
    next7DaysCount: codBuckets.next_7_days.length,
    next7DaysTotalVnd: sumVnd(codBuckets.next_7_days, 'remainingPayable'),
    futureCount: codBuckets.future.length,
    futureTotalVnd: sumVnd(codBuckets.future, 'remainingPayable')
  };

  // Filter advances & compute 4 advance summary stats
  const filteredAdvances = allAdvances
    .filter((a) => matchesPaymentSourceFilter(a.sourceGroup, sourceFilter) && matchesPaymentHubSearch(a, qFolded))
    .sort(byNewest);

  let pendingApprovalCount = 0;
  let activeAdvanceTotalVnd = 0;
  let overdueAdvanceCount = 0;
  let settledTotalVnd = 0;
  for (const a of filteredAdvances) {
    if (a.status === 'pending_approval') {
      pendingApprovalCount += 1;
    } else if (a.status === 'approved') {
      activeAdvanceTotalVnd += a.amountVnd;
      if (a.isOverdue) overdueAdvanceCount += 1;
    } else if (a.status === 'settled') {
      settledTotalVnd += Math.max(0, Math.round(Number(a.settledAmountVnd || a.amountVnd) || 0));
    }
  }

  const payload = {
    ok: true,
    dataEnv: targetEnv,
    q: qRaw,
    sourceFilter,
    accountingSubrole: resolveAccountingSubrole(actor),
    pendingTransfer,
    transferredWaitingStatement,
    reconciledOnStatement,
    workflowCounts: {
      pendingTransferCount: pendingTransfer.length,
      pendingTransferTotalVnd: sumVnd(pendingTransfer),
      transferredWaitingStatementCount: transferredWaitingStatement.length,
      transferredWaitingStatementTotalVnd: sumVnd(transferredWaitingStatement),
      reconciledOnStatementCount: reconciledOnStatement.length,
      reconciledOnStatementTotalVnd: sumVnd(reconciledOnStatement)
    },
    codBuckets,
    codSummary,
    advanceSummary: {
      pendingApprovalCount,
      activeAdvanceTotalVnd,
      overdueAdvanceCount,
      settledTotalVnd
    },
    advances: filteredAdvances,
    permissions: {
      canCreatePaymentRequest: canActorExecutePaymentHubMutation(actor),
      canMarkTransferred: canActorExecutePaymentHubMutation(actor),
      canCreateAdvance: canActorExecutePaymentHubMutation(actor),
      canApproveAdvance: canActorApproveAdvanceRequest(actor),
      canSettleAdvance: canActorExecutePaymentHubMutation(actor)
    }
  };

  return jsonResponse(deepStripForAccountingSubrole(payload, actor), 200, corsHeaders);
}

async function handleCreatePaymentRequest(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const subroleErr = assertAccountingSubroleAllowed(
    actor,
    [ACCOUNTING_SUBROLES.GENERAL, ACCOUNTING_SUBROLES.PAYMENT],
    corsHeaders
  );
  if (subroleErr) return subroleErr;

  const personaErr = assertNotReadOnlyPersona(actor, corsHeaders, {
    errorCode: 'PERSONA_PREVIEW_READ_ONLY',
    message: 'Chế độ xem thử vai trò (Persona) không được phép tạo yêu cầu thanh toán.'
  });
  if (personaErr) return personaErr;

  if (!canActorExecutePaymentHubMutation(actor)) {
    return jsonResponse(
      { ok: false, error: 'PAYMENT_ACTION_FORBIDDEN', message: 'Chỉ Kế toán Tổng hợp hoặc Kế toán Thanh toán được tạo yêu cầu chi.' },
      403,
      corsHeaders
    );
  }

  const ksErr = await checkFinanceKillSwitchResponse(env, saToken, config, fetcher, corsHeaders);
  if (ksErr) return ksErr;

  const raw = (body?.paymentRequest && typeof body.paymentRequest === 'object')
    ? body.paymentRequest
    : ((body?.request && typeof body.request === 'object') ? body.request : (body || {}));
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  const orderCodes = normalizeOrderCodesList(raw.orderCodes, raw.orderCode);
  const orderCode = orderCodes[0] || '';
  if (!orderCode) {
    return jsonResponse(
      { ok: false, error: 'ORDER_CODE_REQUIRED', message: 'Vui lòng nhập ít nhất 1 mã booking (orderCode hoặc orderCodes[]).' },
      400,
      corsHeaders
    );
  }

  const amountVnd = Math.round(Number(raw.amountVnd ?? raw.amount) || 0);
  if (!Number.isFinite(amountVnd) || amountVnd <= 0) {
    return jsonResponse(
      { ok: false, error: 'INVALID_AMOUNT', message: 'Số tiền yêu cầu chi phải lớn hơn 0.' },
      400,
      corsHeaders
    );
  }

  const itemId = sanitizeOpsText(raw.itemId || '', 96);
  const supplierCode = cleanOpsDocId(raw.supplierCode || '', 48).toUpperCase();
  const supplierName = sanitizeOpsText(raw.supplierName || '', 160);
  const requestedCreditOffsetVnd = Math.max(0, Math.round(Number(raw.creditOffsetVnd) || 0));
  const rawSourceGroup = raw.sourceGroup || raw.accountGroup || raw.fundAccountGroup || 'COMPANY_ACCOUNT';
  const sourceGroup = normalizePaymentSourceGroup(rawSourceGroup === 'ALL' ? 'COMPANY_ACCOUNT' : rawSourceGroup);
  const dueDate = normalizeIsoDate(raw.dueDate || '', '');
  const note = sanitizeOpsText(raw.note || raw.reason || '', 500);
  const incomingBank = extractBeneficiaryBank(raw);
  const bankChangeVerifiedByTwoStep = raw.bankChangeVerifiedByTwoStep === true || body?.bankChangeVerifiedByTwoStep === true;
  const bankChangeAuditNote = sanitizeOpsText(raw.bankChangeAuditNote || body?.bankChangeAuditNote || '', 300);
  const clientRequestId = sanitizeOpsText(raw.clientRequestId || body?.clientRequestId || raw.idempotencyKey || '', 120);

  const rawAllocations = Array.isArray(raw.orderAllocations) ? raw.orderAllocations : [];
  const orderAllocations = rawAllocations
    .map((a) => ({
      orderCode: cleanOpsDocId(a?.orderCode || '', 48).toUpperCase(),
      itemId: sanitizeOpsText(a?.itemId || '', 96),
      amountVnd: Math.max(0, Math.round(Number(a?.amountVnd ?? a?.amount) || 0))
    }))
    .filter((a) => a.orderCode && a.amountVnd > 0);

  const orderDocNames = orderCodes.map((oc) => fsDocName(env, OPS_COLLECTIONS.ORDERS, oc));
  const [voucherList, orderMap, supplierSnap] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, { pageSize: 500, maxPages: 4, maxDocs: 2000 }, fetcher).then((docs) => ({ docs })).catch(() => ({ docs: [] })),
    orderDocNames.length ? fsBatchGetDocs(env, saToken, orderDocNames, null, fetcher).catch(() => new Map()) : Promise.resolve(new Map()),
    supplierCode ? fsGetDoc(env, saToken, OPS_COLLECTIONS.SUPPLIERS, supplierCode, fetcher).catch(() => null) : Promise.resolve(null)
  ]);

  const existingPaymentRequests = [];
  let approvedAdvanceVnd = 0;
  const orderCodeSet = new Set(orderCodes);
  for (const row of (voucherList?.docs || [])) {
    const d = row?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (d.isDeleted === true || String(d.status || '').toLowerCase() === 'voided') continue;
    const rk = String(d.recordKind || '').trim().toLowerCase();
    if (rk === 'payment_request') {
      existingPaymentRequests.push({
        id: String(d.requestId || d.voucherNo || row.id || ''),
        ...d,
        orderCodes: normalizeOrderCodesList(d.orderCodes, d.orderCode)
      });
    } else if (rk === 'advance_request') {
      const st = String(d.status || '').trim().toLowerCase();
      if (st === 'approved' && d.advanceType === 'booking_advance') {
        const advOrder = String(d.orderCode || '').trim().toUpperCase();
        if (advOrder && orderCodeSet.has(advOrder)) {
          approvedAdvanceVnd += Math.max(0, Math.round(Number(d.amountVnd ?? d.amount) || 0));
        }
      }
    }
  }

  // M15B #1: Anti-duplicate payment request detection (supports partial payments & multi-order UNC cleanly)
  const incomingOrderCodesKey = [...orderCodes].sort().join('|');
  const candidateExisting = existingPaymentRequests.filter((r) => {
    const rCodes = Array.isArray(r.orderCodes) && r.orderCodes.length ? r.orderCodes : [String(r.orderCode || '').toUpperCase()];
    const rKey = [...rCodes].sort().join('|');
    if (orderCodes.length > 1 || rCodes.length > 1) {
      return rKey === incomingOrderCodesKey;
    }
    return true;
  });

  const dupCheck = detectDuplicatePaymentRequest(candidateExisting, {
    orderCode,
    itemId,
    supplierCode,
    amountVnd
  });
  if (dupCheck.isDuplicate) {
    return jsonResponse(
      {
        ok: false,
        error: dupCheck.errorCode || 'DUPLICATE_PAYMENT_REQUEST',
        matchedId: dupCheck.matchedId,
        matchedStatus: dupCheck.matchedStatus,
        message: dupCheck.reason
      },
      409,
      corsHeaders
    );
  }

  // Also check explicit per-order allocations in multi-order UNC against single-order existing requests
  for (const alloc of orderAllocations) {
    const allocDup = detectDuplicatePaymentRequest(existingPaymentRequests, {
      orderCode: alloc.orderCode,
      itemId: alloc.itemId || itemId,
      supplierCode,
      amountVnd: alloc.amountVnd
    });
    if (allocDup.isDuplicate) {
      return jsonResponse(
        {
          ok: false,
          error: allocDup.errorCode || 'DUPLICATE_PAYMENT_REQUEST',
          matchedId: allocDup.matchedId,
          matchedStatus: allocDup.matchedStatus,
          message: allocDup.reason
        },
        409,
        corsHeaders
      );
    }
  }

  // M15B #2: Beneficiary bank change lock against supplier's approved bank profile
  const approvedProfile = extractApprovedSupplierBank(supplierSnap?.data || null);
  const bankCheck = checkBeneficiaryBankChanged(approvedProfile, incomingBank);
  if (bankCheck.changed) {
    if (!bankChangeVerifiedByTwoStep || bankChangeAuditNote.length < 3) {
      return jsonResponse(
        {
          ok: false,
          error: bankCheck.errorCode || 'BENEFICIARY_BANK_CHANGED_VERIFY_REQUIRED',
          requiresTwoStepVerify: true,
          changes: bankCheck.changes,
          approvedBank: approvedProfile,
          incomingBank,
          message: bankCheck.message
        },
        409,
        corsHeaders
      );
    }
  }

  // M03: "Đủ thu mới chi" gate (actualReceived + approvedAdvanceVnd + creditOffsetVnd >= requested disbursement)
  let totalReceivable = 0;
  let actualReceived = 0;
  let totalPayable = 0;
  let actualPaid = 0;
  let orderCreditOffsetVnd = 0;
  let foundOrdersCount = 0;

  for (const dn of orderDocNames) {
    const snap = orderMap.get(dn);
    if (!snap?.exists || !snap.data) continue;
    const o = snap.data;
    foundOrdersCount += 1;
    totalReceivable += Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    actualReceived += Math.max(0, Math.round(Number(o.actualReceived) || 0));
    totalPayable += Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
    actualPaid += Math.max(0, Math.round(Number(o.actualPaid) || 0));
    orderCreditOffsetVnd += Math.max(0, Math.round(Number(o.creditOffsetVnd) || 0));
  }

  const effectiveCreditOffsetVnd = Math.max(requestedCreditOffsetVnd, orderCreditOffsetVnd);
  const receiptCheck = evaluateSufficientReceiptForDisbursement({
    totalReceivable: foundOrdersCount > 0 ? totalReceivable : Math.max(0, Math.round(Number(raw.totalReceivable) || 0)),
    actualReceived: foundOrdersCount > 0 ? actualReceived : Math.max(0, Math.round(Number(raw.actualReceived) || 0)),
    approvedAdvanceVnd,
    requestedPayVnd: amountVnd,
    creditOffsetVnd: effectiveCreditOffsetVnd
  });

  if (!receiptCheck.ok) {
    return jsonResponse(
      deepStripForAccountingSubrole({
        ok: false,
        error: receiptCheck.errorCode || 'INSUFFICIENT_CUSTOMER_RECEIPT',
        shortfallVnd: receiptCheck.shortfallVnd,
        totalReceivable,
        actualReceived,
        approvedAdvanceVnd,
        creditOffsetVnd: effectiveCreditOffsetVnd,
        requestedPayVnd: amountVnd,
        receiptCheck,
        message: receiptCheck.message
      }, actor),
      409,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const idemKeyId = clientRequestId ? `payreq_${targetEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'create_payment_request',
          dataEnv: targetEnv,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snap = null;
      try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
      return {
        idempotentReplay: true,
        requestId: snap?.requestId || '',
        paymentRequest: snap?.paymentRequest || null
      };
    }

    const requestId = await allocatePaddedCounterInTx(tx, env, targetEnv, 'PAYREQ', { minDigits: 5, defaultStart: 1 });
    const reqDoc = {
      voucherNo: requestId,
      requestId,
      id: requestId,
      recordKind: 'payment_request',
      voucherType: VOUCHER_TYPES.ADJUSTMENT,
      accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
      voucherScope: 'payment_hub',
      affectsCashflow: false,
      exportablePdf: false,
      isCarryForwardAdjustment: false,
      dataEnv: targetEnv,
      workflowStatus: 'pending_transfer',
      status: 'pending',
      orderCode,
      orderCodes,
      orderAllocations,
      itemId,
      supplierCode,
      supplierName: supplierName || sanitizeOpsText(supplierSnap?.data?.name || supplierSnap?.data?.supplierName || '', 160),
      amountVnd,
      amount: amountVnd,
      creditOffsetVnd: effectiveCreditOffsetVnd,
      netBankPayNeeded: receiptCheck.netBankPayNeeded,
      approvedAdvanceVnd,
      fundedBy: receiptCheck.fundedBy,
      totalReceivable,
      actualReceived,
      totalPayable,
      actualPaid,
      remainingPayable: Math.max(0, totalPayable - actualPaid - effectiveCreditOffsetVnd),
      sourceGroup,
      accountGroup: sourceGroup,
      fundAccountGroup: resolveCanonicalFundAccountGroup(sourceGroup, sourceGroup === 'CASH' ? 'cash' : 'bank_transfer'),
      dueDate,
      beneficiaryBank: incomingBank || approvedProfile || null,
      bankChangeVerifiedByTwoStep: bankCheck.changed ? true : false,
      bankChangeAuditNote: bankCheck.changed ? bankChangeAuditNote : '',
      bankChangeDiff: bankCheck.changed ? bankCheck.changes : [],
      note,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, requestId, reqDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: bankCheck.changed ? 'payment_request_bank_change_verified' : 'create_payment_request',
      entityType: 'payment_request',
      entityId: requestId,
      dataEnv: targetEnv,
      detail: {
        requestId,
        orderCode,
        orderCodes,
        itemId,
        supplierCode,
        amountVnd,
        creditOffsetVnd: effectiveCreditOffsetVnd,
        fundedBy: receiptCheck.fundedBy,
        sourceGroup,
        bankChanged: bankCheck.changed,
        bankChangeVerifiedByTwoStep: bankCheck.changed ? true : false,
        bankChangeAuditNote: bankCheck.changed ? bankChangeAuditNote : '',
        approvedBank: bankCheck.changed ? approvedProfile : null,
        incomingBank: bankCheck.changed ? incomingBank : null,
        bankChangeDiff: bankCheck.changed ? bankCheck.changes : []
      }
    });

    if (idem && !idem.alreadyExists) {
      idem.commitClaim({ requestId, paymentRequest: reqDoc });
    }

    return { idempotentReplay: false, requestId, paymentRequest: reqDoc };
  }, { fetcher });

  return jsonResponse(deepStripForAccountingSubrole({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    requestId: txResult.requestId,
    paymentRequest: txResult.paymentRequest,
    receiptCheck
  }, actor), 200, corsHeaders);
}

async function handleMarkPaymentTransferred(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const subroleErr = assertAccountingSubroleAllowed(
    actor,
    [ACCOUNTING_SUBROLES.GENERAL, ACCOUNTING_SUBROLES.PAYMENT],
    corsHeaders
  );
  if (subroleErr) return subroleErr;

  const personaErr = assertNotReadOnlyPersona(actor, corsHeaders, {
    errorCode: 'PERSONA_PREVIEW_READ_ONLY',
    message: 'Chế độ xem thử vai trò (Persona) không được phép xác nhận đã chuyển khoản.'
  });
  if (personaErr) return personaErr;

  if (!canActorExecutePaymentHubMutation(actor)) {
    return jsonResponse(
      { ok: false, error: 'PAYMENT_ACTION_FORBIDDEN', message: 'Chỉ Kế toán Tổng hợp hoặc Kế toán Thanh toán được đánh dấu đã chuyển khoản.' },
      403,
      corsHeaders
    );
  }

  const ksErr = await checkFinanceKillSwitchResponse(env, saToken, config, fetcher, corsHeaders);
  if (ksErr) return ksErr;

  const requestId = cleanOpsDocId(body?.requestId || body?.id || body?.voucherNo || '', 64);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED', message: 'Thiếu mã yêu cầu chi (requestId).' }, 400, corsHeaders);
  }

  const uncRef = sanitizeOpsText(body?.uncRef || body?.bankRef || '', 120);
  if (!uncRef) {
    return jsonResponse({ ok: false, error: 'UNC_REF_REQUIRED', message: 'Vui lòng nhập mã giao dịch / tham chiếu UNC.' }, 400, corsHeaders);
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowIso = new Date().toISOString();
  const transferredAt = sanitizeOpsText(body?.transferredAt || nowIso, 64) || nowIso;
  const bankAccountKey = sanitizeOpsText(body?.bankAccountKey || body?.sourceGroup || body?.accountGroup || 'COMPANY_ACCOUNT', 64);
  const overrideOrderCodes = normalizeOrderCodesList(body?.orderCodes, '');
  const transferNote = sanitizeOpsText(body?.note || '', 400);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, requestId);
    const snapMap = await tx.batchGet([docName]);
    const snap = snapMap.get(docName);
    if (!snap?.exists || !snap.data || String(snap.data.recordKind || '').toLowerCase() !== 'payment_request') {
      throw Object.assign(new Error(`Không tìm thấy yêu cầu chi ${requestId}.`), { status: 404, code: 'PAYMENT_REQUEST_NOT_FOUND' });
    }
    const prev = snap.data;
    if ((prev.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      throw Object.assign(new Error('Yêu cầu chi không thuộc môi trường dữ liệu hiện tại.'), { status: 404, code: 'PAYMENT_REQUEST_NOT_FOUND' });
    }
    const prevWf = String(prev.workflowStatus || 'pending_transfer').toLowerCase();
    if (prevWf !== 'pending_transfer') {
      throw Object.assign(
        new Error(`Yêu cầu chi ${requestId} đang ở trạng thái ${prevWf}, không thể chuyển lại sang Đã chuyển – chờ sao kê.`),
        { status: 409, code: 'INVALID_STATUS_TRANSITION' }
      );
    }

    const mergedOrderCodes = overrideOrderCodes.length
      ? overrideOrderCodes
      : normalizeOrderCodesList(prev.orderCodes, prev.orderCode);

    const updated = {
      ...prev,
      workflowStatus: 'transferred_waiting_statement',
      status: 'transferred',
      uncRef,
      transferredAt,
      transferredBy: actor.email,
      transferredByName: actor.name,
      bankAccountKey,
      orderCodes: mergedOrderCodes,
      transferNote,
      waitingBankStatement: true,
      affectsCashflow: false,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, requestId, updated);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'mark_payment_transferred',
      entityType: 'payment_request',
      entityId: requestId,
      dataEnv: targetEnv,
      detail: {
        requestId,
        uncRef,
        bankAccountKey,
        transferredAt,
        orderCodes: mergedOrderCodes,
        amountVnd: prev.amountVnd
      }
    });

    return updated;
  }, { fetcher });

  return jsonResponse(deepStripForAccountingSubrole({
    ok: true,
    requestId,
    waitingBankStatement: true,
    affectsCashflow: false,
    paymentRequest: txResult
  }, actor), 200, corsHeaders);
}

async function handleCreateAdvanceRequest(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const subroleErr = assertAccountingSubroleAllowed(
    actor,
    [ACCOUNTING_SUBROLES.GENERAL, ACCOUNTING_SUBROLES.PAYMENT],
    corsHeaders
  );
  if (subroleErr) return subroleErr;

  const personaErr = assertNotReadOnlyPersona(actor, corsHeaders, {
    errorCode: 'PERSONA_PREVIEW_READ_ONLY',
    message: 'Chế độ xem thử vai trò (Persona) không được phép tạo đề nghị ứng tiền.'
  });
  if (personaErr) return personaErr;

  if (!canActorExecutePaymentHubMutation(actor)) {
    return jsonResponse(
      { ok: false, error: 'PAYMENT_ACTION_FORBIDDEN', message: 'Chỉ Kế toán Tổng hợp hoặc Kế toán Thanh toán được tạo đề nghị ứng tiền.' },
      403,
      corsHeaders
    );
  }

  const raw = (body?.advanceRequest && typeof body.advanceRequest === 'object') ? body.advanceRequest : (body || {});
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const advanceType = String(raw.advanceType || 'booking_advance').trim().toLowerCase();
  if (!VALID_ADVANCE_TYPES.has(advanceType)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_ADVANCE_TYPE', message: 'Loại ứng tiền phải là booking_advance hoặc staff_advance.' },
      400,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(raw.orderCode || '', 48).toUpperCase();
  const actorSubrole = resolveAccountingSubrole(actor);
  const isNv007PaymentActor = Boolean(
    actorSubrole === ACCOUNTING_SUBROLES.PAYMENT
    || canActorDisburseApprovedPc(actor)
  );
  if (isNv007PaymentActor && advanceType === 'staff_advance' && !isStrictInternalOrderCode(orderCode)) {
    return jsonResponse(
      {
        ok: false,
        error: 'OUTSIDE_ADVANCE_FORBIDDEN_FOR_NV007',
        message: 'Kế toán thanh toán Phương Linh (NV007) không được tạo đề nghị ứng tiền ngoài đơn (thiếu mã đơn hợp lệ).'
      },
      403,
      corsHeaders
    );
  }

  const ksErr = await checkFinanceKillSwitchResponse(env, saToken, config, fetcher, corsHeaders);
  if (ksErr) return ksErr;

  const amountVnd = Math.round(Number(raw.amountVnd ?? raw.amount) || 0);
  if (!Number.isFinite(amountVnd) || amountVnd <= 0) {
    return jsonResponse({ ok: false, error: 'INVALID_AMOUNT', message: 'Số tiền ứng phải lớn hơn 0.' }, 400, corsHeaders);
  }

  if (advanceType === 'booking_advance' && !orderCode) {
    return jsonResponse(
      { ok: false, error: 'ORDER_CODE_REQUIRED', message: 'Ứng tiền booking bắt buộc chọn mã đơn (orderCode).' },
      400,
      corsHeaders
    );
  }

  const reason = sanitizeOpsText(raw.reason || raw.note || '', 500);
  if (reason.length < 3) {
    return jsonResponse(
      { ok: false, error: 'REASON_REQUIRED', message: 'Vui lòng nhập lý do ứng tiền (tối thiểu 3 ký tự).' },
      400,
      corsHeaders
    );
  }

  const dueDate = normalizeIsoDate(raw.dueDate || '', '');
  if (!dueDate) {
    return jsonResponse(
      { ok: false, error: 'DUE_DATE_REQUIRED', message: 'Vui lòng nhập hạn hoàn ứng / thanh toán bù trừ (YYYY-MM-DD).' },
      400,
      corsHeaders
    );
  }

  const staffId = normalizeCanonicalStaffId(raw.staffId || '') || sanitizeOpsText(raw.staffId || '', 24).toUpperCase();
  const staffName = sanitizeOpsText(raw.staffName || '', 120);
  const staffEmail = sanitizeOpsText(raw.staffEmail || '', 120).toLowerCase();
  const supplierCode = cleanOpsDocId(raw.supplierCode || '', 48).toUpperCase();
  const supplierName = sanitizeOpsText(raw.supplierName || '', 160);
  const rawSourceGroup = raw.sourceGroup || raw.accountGroup || 'COMPANY_ACCOUNT';
  const sourceGroup = normalizePaymentSourceGroup(rawSourceGroup === 'ALL' ? 'COMPANY_ACCOUNT' : rawSourceGroup);
  const clientRequestId = sanitizeOpsText(raw.clientRequestId || body?.clientRequestId || '', 120);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const idemKeyId = clientRequestId ? `adv_${targetEnv}_${cleanOpsDocId(clientRequestId, 90)}` : '';
    const idem = idemKeyId
      ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
          action: 'create_advance_request',
          dataEnv: targetEnv,
          actorEmail: actor.email,
          clientRequestId
        }))
      : null;
    if (idem?.alreadyExists) {
      let snap = null;
      try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
      return {
        idempotentReplay: true,
        advanceId: snap?.advanceId || '',
        advanceRequest: snap?.advanceRequest || null
      };
    }

    const advanceId = await allocatePaddedCounterInTx(tx, env, targetEnv, 'ADV', { minDigits: 5, defaultStart: 1 });
    const advDoc = {
      voucherNo: advanceId,
      advanceId,
      id: advanceId,
      recordKind: 'advance_request',
      voucherType: VOUCHER_TYPES.ADJUSTMENT,
      accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
      voucherScope: 'payment_hub',
      affectsCashflow: false,
      exportablePdf: false,
      isCarryForwardAdjustment: false,
      noDoubleExpense: true,
      dataEnv: targetEnv,
      advanceType,
      status: 'pending_approval',
      orderCode,
      supplierCode,
      supplierName,
      staffId,
      staffName,
      staffEmail,
      amountVnd,
      amount: amountVnd,
      settledAmountVnd: 0,
      refundAmountVnd: 0,
      dueDate,
      reason,
      sourceGroup,
      accountGroup: sourceGroup,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, advanceId, advDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_advance_request',
      entityType: 'advance_request',
      entityId: advanceId,
      dataEnv: targetEnv,
      detail: { advanceId, advanceType, orderCode, staffId, staffName, amountVnd, dueDate, reason }
    });

    if (idem && !idem.alreadyExists) {
      idem.commitClaim({ advanceId, advanceRequest: advDoc });
    }

    return { idempotentReplay: false, advanceId, advanceRequest: advDoc };
  }, { fetcher });

  return jsonResponse(deepStripForAccountingSubrole({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    advanceId: txResult.advanceId,
    advanceRequest: txResult.advanceRequest
  }, actor), 200, corsHeaders);
}

async function handleApproveAdvanceRequest(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const subroleErr = assertAccountingSubroleAllowed(
    actor,
    [ACCOUNTING_SUBROLES.GENERAL],
    corsHeaders
  );
  if (subroleErr) return subroleErr;

  const personaErr = assertNotReadOnlyPersona(actor, corsHeaders, {
    errorCode: 'PERSONA_PREVIEW_READ_ONLY',
    message: 'Chế độ xem thử vai trò (Persona) không được phép duyệt ứng tiền.'
  });
  if (personaErr) return personaErr;

  if (!canActorApproveAdvanceRequest(actor)) {
    return jsonResponse(
      { ok: false, error: 'ADVANCE_APPROVAL_FORBIDDEN', message: 'Chỉ Super Admin, Founder hoặc Kế toán Tổng hợp (NV005) mới có quyền duyệt ứng tiền.' },
      403,
      corsHeaders
    );
  }

  const ksErr = await checkFinanceKillSwitchResponse(env, saToken, config, fetcher, corsHeaders);
  if (ksErr) return ksErr;

  const advanceId = cleanOpsDocId(body?.advanceId || body?.id || body?.voucherNo || '', 64);
  if (!advanceId) {
    return jsonResponse({ ok: false, error: 'ADVANCE_ID_REQUIRED', message: 'Thiếu mã đề nghị ứng tiền (advanceId).' }, 400, corsHeaders);
  }

  const decisionRaw = String(body?.decision || 'approve').trim().toLowerCase();
  const decision = decisionRaw === 'reject' ? 'reject' : 'approve';
  const approvalNote = sanitizeOpsText(body?.approvalNote || body?.note || '', 400);
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, advanceId);
    const snapMap = await tx.batchGet([docName]);
    const snap = snapMap.get(docName);
    if (!snap?.exists || !snap.data || String(snap.data.recordKind || '').toLowerCase() !== 'advance_request') {
      throw Object.assign(new Error(`Không tìm thấy đề nghị ứng tiền ${advanceId}.`), { status: 404, code: 'ADVANCE_REQUEST_NOT_FOUND' });
    }
    const prev = snap.data;
    if ((prev.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      throw Object.assign(new Error('Đề nghị ứng tiền không thuộc môi trường dữ liệu hiện tại.'), { status: 404, code: 'ADVANCE_REQUEST_NOT_FOUND' });
    }
    if (String(prev.status || '').toLowerCase() !== 'pending_approval') {
      throw Object.assign(
        new Error(`Đề nghị ứng tiền ${advanceId} đã được xử lý (${prev.status}).`),
        { status: 409, code: 'INVALID_STATUS_TRANSITION' }
      );
    }

    const nextDoc = {
      ...prev,
      status: decision === 'reject' ? 'rejected' : 'approved',
      approvedBy: actor.email,
      approvedByName: actor.name,
      approvedAt: nowIso,
      approvalNote,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, advanceId, nextDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'approve_advance_request',
      entityType: 'advance_request',
      entityId: advanceId,
      dataEnv: targetEnv,
      detail: { advanceId, decision, amountVnd: prev.amountVnd, orderCode: prev.orderCode, approvalNote }
    });
    return nextDoc;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    advanceId,
    decision,
    advanceRequest: updated
  }, 200, corsHeaders);
}

async function handleSettleAdvanceRequest(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const subroleErr = assertAccountingSubroleAllowed(
    actor,
    [ACCOUNTING_SUBROLES.GENERAL, ACCOUNTING_SUBROLES.PAYMENT],
    corsHeaders
  );
  if (subroleErr) return subroleErr;

  const personaErr = assertNotReadOnlyPersona(actor, corsHeaders, {
    errorCode: 'PERSONA_PREVIEW_READ_ONLY',
    message: 'Chế độ xem thử vai trò (Persona) không được phép tất toán ứng tiền.'
  });
  if (personaErr) return personaErr;

  if (!canActorExecutePaymentHubMutation(actor)) {
    return jsonResponse(
      { ok: false, error: 'PAYMENT_ACTION_FORBIDDEN', message: 'Chỉ Kế toán Tổng hợp hoặc Kế toán Thanh toán được tất toán khoản ứng.' },
      403,
      corsHeaders
    );
  }

  const ksErr = await checkFinanceKillSwitchResponse(env, saToken, config, fetcher, corsHeaders);
  if (ksErr) return ksErr;

  const advanceId = cleanOpsDocId(body?.advanceId || body?.id || body?.voucherNo || '', 64);
  if (!advanceId) {
    return jsonResponse({ ok: false, error: 'ADVANCE_ID_REQUIRED', message: 'Thiếu mã đề nghị ứng tiền (advanceId).' }, 400, corsHeaders);
  }

  const settlementVoucherNo = cleanOpsDocId(body?.settlementVoucherNo || '', 64);
  const refundVoucherNo = cleanOpsDocId(body?.refundVoucherNo || '', 64);
  const settlementNote = sanitizeOpsText(body?.settlementNote || body?.note || '', 400);
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, advanceId);
    const snapMap = await tx.batchGet([docName]);
    const snap = snapMap.get(docName);
    if (!snap?.exists || !snap.data || String(snap.data.recordKind || '').toLowerCase() !== 'advance_request') {
      throw Object.assign(new Error(`Không tìm thấy khoản ứng tiền ${advanceId}.`), { status: 404, code: 'ADVANCE_REQUEST_NOT_FOUND' });
    }
    const prev = snap.data;
    if ((prev.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      throw Object.assign(new Error('Khoản ứng tiền không thuộc môi trường dữ liệu hiện tại.'), { status: 404, code: 'ADVANCE_REQUEST_NOT_FOUND' });
    }
    if (String(prev.status || '').toLowerCase() !== 'approved') {
      throw Object.assign(
        new Error(`Khoản ứng tiền ${advanceId} phải ở trạng thái đã duyệt (approved) mới được tất toán.`),
        { status: 409, code: 'INVALID_STATUS_TRANSITION' }
      );
    }

    const prevAmount = Math.max(0, Math.round(Number(prev.amountVnd ?? prev.amount) || 0));
    const settledAmountVnd = body?.settledAmountVnd !== undefined
      ? Math.max(0, Math.round(Number(body.settledAmountVnd) || 0))
      : prevAmount;
    const refundAmountVnd = Math.max(0, Math.round(Number(body?.refundAmountVnd) || 0));

    const nextDoc = {
      ...prev,
      status: 'settled',
      settledAt: nowIso,
      settledBy: actor.email,
      settledByName: actor.name,
      settlementVoucherNo,
      refundVoucherNo,
      settledAmountVnd,
      refundAmountVnd,
      settlementNote,
      noDoubleExpense: true,
      affectsCashflow: false,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, advanceId, nextDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'settle_advance_request',
      entityType: 'advance_request',
      entityId: advanceId,
      dataEnv: targetEnv,
      detail: {
        advanceId,
        settledAmountVnd,
        refundAmountVnd,
        settlementVoucherNo,
        refundVoucherNo,
        noDoubleExpense: true
      }
    });
    return nextDoc;
  }, { fetcher });

  return jsonResponse(deepStripForAccountingSubrole({
    ok: true,
    advanceId,
    noDoubleExpense: true,
    advanceRequest: updated
  }, actor), 200, corsHeaders);
}

/**
 * v6.10.7 (T25-M04): Founder ONLY approves or rejects outside-order PC vouchers.
 * Valid transitions: pending_approval -> approved_waiting_payment | rejected.
 */
async function handleApprovePaymentVoucher(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const approverDeny = assertFounderPaymentApprover(actor, corsHeaders);
  if (approverDeny) return approverDeny;

  const voucherNo = cleanOpsDocId(body?.voucherNo || body?.id || '', 64).toUpperCase();
  if (!voucherNo) {
    return jsonResponse(
      { ok: false, error: 'VOUCHER_NO_REQUIRED', message: 'Thiếu mã phiếu chi (voucherNo).' },
      400,
      corsHeaders
    );
  }

  const rawDecision = String(body?.decision || body?.approvalAction || 'approve').trim().toLowerCase();
  const isApprove = rawDecision === 'approve' || rawDecision === 'approved' || rawDecision === 'approved_waiting_payment';
  const isReject = rawDecision === 'reject' || rawDecision === 'rejected';
  if (!isApprove && !isReject) {
    return jsonResponse(
      { ok: false, error: 'INVALID_DECISION', message: 'Quyết định duyệt phải là approve hoặc reject.' },
      400,
      corsHeaders
    );
  }

  const approvalNote = sanitizeOpsText(body?.approvalNote || body?.note || body?.reason || '', 500);
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo);
    const snapMap = await tx.batchGet([docName]);
    const snap = snapMap.get(docName);
    if (!snap?.exists || !snap.data) {
      throw Object.assign(new Error(`Không tìm thấy phiếu chi ${voucherNo}.`), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    const prev = snap.data;
    if ((prev.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      throw Object.assign(new Error('Phiếu chi không thuộc môi trường dữ liệu hiện tại.'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    if (normalizeVoucherType(prev.voucherType) !== VOUCHER_TYPES.PAYMENT) {
      throw Object.assign(new Error(`Chứng từ ${voucherNo} không phải là Phiếu chi (PC).`), { status: 400, code: 'NOT_PAYMENT_VOUCHER' });
    }
    if (String(prev.status || '').trim().toLowerCase() === 'voided') {
      throw Object.assign(new Error(`Phiếu chi ${voucherNo} đã bị hủy.`), { status: 409, code: 'VOUCHER_VOIDED' });
    }
    const prevApproval = String(prev.approvalStatus || '').trim().toLowerCase();
    if (prevApproval !== OUTSIDE_PC_APPROVAL_STATUSES.PENDING_APPROVAL) {
      throw Object.assign(
        new Error(`Phiếu chi ${voucherNo} đang ở trạng thái ${prevApproval || 'unknown'}, không thể duyệt/từ chối lại.`),
        { status: 409, code: 'INVALID_APPROVAL_TRANSITION' }
      );
    }

    const nextApprovalStatus = isReject
      ? OUTSIDE_PC_APPROVAL_STATUSES.REJECTED
      : OUTSIDE_PC_APPROVAL_STATUSES.APPROVED_WAITING_PAYMENT;
    const prevDisbursement = String(prev.disbursementStatus || OUTSIDE_PC_DISBURSEMENT_STATUSES.UNPAID).trim().toLowerCase();
    const nextDoc = {
      ...prev,
      approvalStatus: nextApprovalStatus,
      approvalStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS[nextApprovalStatus] || nextApprovalStatus,
      disbursementStatus: prevDisbursement || OUTSIDE_PC_DISBURSEMENT_STATUSES.UNPAID,
      disbursementStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS[prevDisbursement || OUTSIDE_PC_DISBURSEMENT_STATUSES.UNPAID] || prevDisbursement,
      approvedBy: actor.email,
      approvedByName: actor.name || actor.email,
      approvedAt: nowIso,
      approvalNote,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, nextDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'approve_payment_voucher',
      entityType: 'voucher',
      entityId: voucherNo,
      dataEnv: targetEnv,
      detail: {
        voucherNo,
        decision: isReject ? 'reject' : 'approve',
        previousApprovalStatus: prevApproval,
        nextApprovalStatus,
        approvalNote,
        amount: prev.amount
      }
    });
    return nextDoc;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    voucherNo,
    decision: isReject ? 'reject' : 'approve',
    approvalStatus: updated.approvalStatus,
    disbursementStatus: updated.disbursementStatus,
    voucher: updated
  }, 200, corsHeaders);
}

/**
 * v6.10.7 (T25-M04): Phuong Linh (NV007) ONLY disburses Founder-approved outside-order PC vouchers.
 * Marks transferred_waiting_statement + UNC metadata; NEVER marks matched_paid or increments actualPaid.
 */
async function handleMarkPcTransferred(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const disburserDeny = assertApprovedPcDisburser(actor, corsHeaders);
  if (disburserDeny) return disburserDeny;

  const voucherNo = cleanOpsDocId(body?.voucherNo || body?.id || '', 64).toUpperCase();
  if (!voucherNo) {
    return jsonResponse(
      { ok: false, error: 'VOUCHER_NO_REQUIRED', message: 'Thiếu mã phiếu chi (voucherNo).' },
      400,
      corsHeaders
    );
  }

  const uncRef = sanitizeOpsText(body?.uncRef || body?.bankRef || '', 120);
  if (!uncRef) {
    return jsonResponse(
      { ok: false, error: 'UNC_REF_REQUIRED', message: 'Vui lòng nhập mã giao dịch / số UNC.' },
      400,
      corsHeaders
    );
  }

  const uncFileId = sanitizeOpsText(body?.uncFileId || body?.uncUrl || '', 240);
  const nowIso = new Date().toISOString();
  const transferredAt = sanitizeOpsText(body?.transferredAt || nowIso, 64) || nowIso;
  const transferNote = sanitizeOpsText(body?.transferNote || body?.note || '', 400);
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo);
    const snapMap = await tx.batchGet([docName]);
    const snap = snapMap.get(docName);
    if (!snap?.exists || !snap.data) {
      throw Object.assign(new Error(`Không tìm thấy phiếu chi ${voucherNo}.`), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    const prev = snap.data;
    if ((prev.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      throw Object.assign(new Error('Phiếu chi không thuộc môi trường dữ liệu hiện tại.'), { status: 404, code: 'VOUCHER_NOT_FOUND' });
    }
    if (normalizeVoucherType(prev.voucherType) !== VOUCHER_TYPES.PAYMENT) {
      throw Object.assign(new Error(`Chứng từ ${voucherNo} không phải là Phiếu chi (PC).`), { status: 400, code: 'NOT_PAYMENT_VOUCHER' });
    }
    if (String(prev.status || '').trim().toLowerCase() === 'voided') {
      throw Object.assign(new Error(`Phiếu chi ${voucherNo} đã bị hủy.`), { status: 409, code: 'VOUCHER_VOIDED' });
    }

    const prevApproval = String(prev.approvalStatus || '').trim().toLowerCase();
    if (prevApproval !== OUTSIDE_PC_APPROVAL_STATUSES.APPROVED_WAITING_PAYMENT) {
      throw Object.assign(
        new Error(`Phiếu chi ${voucherNo} chưa được Founder duyệt (trạng thái hiện tại: ${prevApproval || 'pending_approval'}).`),
        { status: 409, code: 'PC_NOT_APPROVED_BY_FOUNDER' }
      );
    }

    const prevDisbursement = String(prev.disbursementStatus || OUTSIDE_PC_DISBURSEMENT_STATUSES.UNPAID).trim().toLowerCase();
    if (prevDisbursement !== OUTSIDE_PC_DISBURSEMENT_STATUSES.UNPAID) {
      throw Object.assign(
        new Error(`Phiếu chi ${voucherNo} đã được chuyển tiền trước đó (${prevDisbursement}).`),
        { status: 409, code: 'PC_ALREADY_TRANSFERRED' }
      );
    }

    const nextDoc = {
      ...prev,
      disbursementStatus: OUTSIDE_PC_DISBURSEMENT_STATUSES.TRANSFERRED_WAITING_STATEMENT,
      disbursementStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS.transferred_waiting_statement,
      uncRef,
      uncFileId,
      transferredAt,
      transferredBy: actor.email,
      transferredByName: actor.name || actor.email,
      transferNote,
      waitingBankStatement: true,
      statementDate: prev.statementDate || '',
      statementDateLabel: prev.statementDate || OUTSIDE_VOUCHER_STATUS_LABELS.waiting_statement,
      appliedToOrderCash: false,
      actualPaidUpdated: false,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, voucherNo, nextDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'mark_pc_transferred',
      entityType: 'voucher',
      entityId: voucherNo,
      dataEnv: targetEnv,
      detail: {
        voucherNo,
        uncRef,
        uncFileId,
        transferredAt,
        transferNote,
        amount: prev.amount,
        disbursementStatus: OUTSIDE_PC_DISBURSEMENT_STATUSES.TRANSFERRED_WAITING_STATEMENT,
        waitingBankStatement: true,
        actualPaidUpdated: false
      }
    });
    return nextDoc;
  }, { fetcher });

  return jsonResponse(deepStripForAccountingSubrole({
    ok: true,
    voucherNo,
    disbursementStatus: updated.disbursementStatus,
    disbursementStatusLabel: updated.disbursementStatusLabel,
    waitingBankStatement: true,
    actualPaidUpdated: false,
    voucher: updated
  }, actor), 200, corsHeaders);
}

/* ============================================================================
 * v6.11.46 (Thẻ 32 — M07 & M05):
 *   - 6 Disbursement Proposal Actions on dedicated `ops_disbursement_proposals`
 *     collection (NEVER writes DNCxxxx into `ops_vouchers_cash`!):
 *       1. list_disbursement_proposals
 *       2. save_disbursement_proposal
 *       3. submit_disbursement_proposal
 *       4. return_disbursement_proposal
 *       5. approve_disbursement_proposal
 *       6. issue_pc_from_disbursement_proposal
 *   - M05 `set_test_data_flag` (Real Founder/SuperAdmin ONLY; 0 deletions)
 * ============================================================================ */

const DISBURSEMENT_SORT_MODES = new Set(['due_asc', 'amount_desc', 'newest', 'priority']);
const DISBURSEMENT_FOUNDER_DEFAULT_STAFF_ID = 'NV001';
const DISBURSEMENT_FOUNDER_DEFAULT_EMAIL = 'founder@timestravel.vn';
const DISBURSEMENT_PAYMENT_DEFAULT_STAFF_ID = 'NV007';

function canActorViewDisbursementProposals(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX && actor.isSuperAdmin !== true && actor.isFounderViewer !== true) {
    return false;
  }
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  const has78ColRight = Boolean(
    actor.canCreateDisbursementProposal === true || perms.canCreateDisbursementProposal === true || perms.col_BY === true
    || actor.canApproveDisbursement === true || perms.canApproveDisbursement === true || perms.col_BT === true
    || actor.canCreatePaymentVoucher === true || perms.canCreatePaymentVoucher === true || perms.col_AO === true
    || actor.canManagePaymentUnc === true || actor.canExecutePayment === true || actor.canDisbursePayment === true || perms.col_BL === true || perms.canManagePaymentUnc === true
  );
  if (has78ColRight) return true;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || String(actor.staffRole || actor.role || '').trim().toLowerCase() === 'founder'
    || actor.isGeneralAccountant === true
    || actor.isPaymentAccountant === true
    || subrole === ACCOUNTING_SUBROLES.GENERAL
    || subrole === ACCOUNTING_SUBROLES.PAYMENT
  );
}

function normalizeDisbursementKind(raw, orderCode = '') {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'outside_order' || s === 'outside' || s === 'chi_ngoai_don' || s === 'non_order') {
    return DISBURSEMENT_KINDS.OUTSIDE_ORDER;
  }
  if (s === 'order' || s === 'order_payment' || s === 'chi_don_hang') {
    return DISBURSEMENT_KINDS.ORDER;
  }
  return orderCode ? DISBURSEMENT_KINDS.ORDER : DISBURSEMENT_KINDS.OUTSIDE_ORDER;
}

function normalizeDisbursementDueTime(raw) {
  const s = String(raw || '').trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return '';
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return '';
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function buildDisbursementDueAtIso(dueDate = '', dueTime = '') {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(dueDate || '').trim()) ? String(dueDate).trim() : '';
  if (!d) return '';
  const t = normalizeDisbursementDueTime(dueTime);
  return `${d}T${t || '23:59'}`;
}

function normalizeDisbursementAttachments(rawAttachments) {
  if (!Array.isArray(rawAttachments)) return [];
  const out = [];
  for (const item of rawAttachments.slice(0, 10)) {
    if (!item) continue;
    if (typeof item === 'string') {
      const clean = sanitizeOpsText(item, 240);
      if (clean) out.push({ fileId: clean, fileName: clean, url: '', mimeType: '', size: 0 });
      continue;
    }
    if (typeof item === 'object') {
      const fileId = sanitizeOpsText(item.fileId || item.id || '', 120);
      const fileName = sanitizeOpsText(item.fileName || item.name || fileId || 'chung-tu', 180);
      const url = sanitizeOpsText(item.url || item.href || '', 320);
      const mimeType = sanitizeOpsText(item.mimeType || item.type || '', 80);
      const size = Math.max(0, Math.round(Number(item.size) || 0));
      if (fileId || fileName || url) {
        out.push({ fileId, fileName, url, mimeType, size });
      }
    }
  }
  return out;
}

function computeOrderDisbursementFinancials(order = null, { supplierCode = '', supplierName = '', requestedAmountVnd = 0, existingOrderPcs = [] } = {}) {
  const ord = order && typeof order === 'object' ? order : {};
  const totalReceivableVnd = Math.max(0, Math.round(Number(ord.totalReceivable) || 0));
  const voucherDiscountVnd = Math.max(0, Math.round(Number(ord.voucherDiscountVnd) || 0));
  const netReceivableVnd = Math.max(0, totalReceivableVnd - voucherDiscountVnd);
  const rawReceivedVnd = Math.max(0, Math.round(Number(ord.actualReceived) || 0));
  const refundPaidVnd = Math.max(0, Math.round(Number(ord.customerRefundPaid) || 0));
  const customerPaidVnd = Math.max(0, rawReceivedVnd - refundPaidVnd);
  const customerShortfallVnd = Math.max(0, netReceivableVnd - customerPaidVnd);
  const insufficientCustomerReceipt = Boolean(
    (netReceivableVnd > 0 && customerShortfallVnd > 0)
    || (netReceivableVnd === 0 && requestedAmountVnd > 0 && customerPaidVnd < requestedAmountVnd)
  );

  const orderTotalPayableVnd = Math.max(0, Math.round(Number(ord.totalPayable ?? ord.totalNet) || 0));
  const orderActualPaidVnd = Math.max(0, Math.round(Number(ord.actualPaid) || 0));
  const orderCreditOffsetVnd = Math.max(
    0,
    Math.round(Number(ord.supplierCreditOffsetApprovedVnd ?? ord.supplierCreditOffsetVnd ?? ord.creditOffsetVnd) || 0)
  );

  // Build per-supplier payable breakdown from active order items
  const rawItems = Array.isArray(ord.items) ? ord.items : (Array.isArray(ord.orderItems) ? ord.orderItems : []);
  const byKey = new Map();
  for (const it of rawItems) {
    if (!it || typeof it !== 'object') continue;
    const itSt = String(it.status || '').trim().toLowerCase();
    if (itSt === 'cancelled' || itSt === 'canceled' || itSt === 'voided' || itSt === 'deleted') continue;
    const sCode = cleanOpsDocId(it.supplierCode || '', 48).toUpperCase();
    const sName = sanitizeOpsText(it.supplierName || it.serviceName || it.hotelName || '', 160);
    const key = sCode || foldVi(sName);
    if (!key) continue;
    const itemPayable = Math.max(
      0,
      Math.round(Number(it.totalPayable ?? it.payableVnd ?? it.totalNet ?? it.netTotal ?? it.netAmountVnd ?? it.costVnd) || 0)
    );
    const itemPaid = Math.max(0, Math.round(Number(it.actualPaid ?? it.paidVnd) || 0));
    const itemOffset = Math.max(0, Math.round(Number(it.creditOffsetVnd ?? it.supplierCreditOffsetVnd) || 0));
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        supplierCode: sCode,
        supplierName: sName || sCode,
        totalPayableVnd: 0,
        itemPaidVnd: 0,
        creditOffsetVnd: 0
      });
    }
    const bucket = byKey.get(key);
    if (!bucket.supplierCode && sCode) bucket.supplierCode = sCode;
    if ((!bucket.supplierName || bucket.supplierName === bucket.supplierCode) && sName) bucket.supplierName = sName;
    bucket.totalPayableVnd += itemPayable;
    bucket.itemPaidVnd += itemPaid;
    bucket.creditOffsetVnd += itemOffset;
  }

  // Fallback to order-level primary supplier when order has no itemized payables
  if (byKey.size === 0) {
    const pCode = cleanOpsDocId(ord.primarySupplierCode || ord.supplierCode || '', 48).toUpperCase();
    const pName = sanitizeOpsText(ord.primarySupplierName || ord.supplierName || ord.primaryServiceName || '', 160);
    const pKey = pCode || foldVi(pName) || '__ORDER_DEFAULT__';
    byKey.set(pKey, {
      key: pKey,
      supplierCode: pCode,
      supplierName: pName || pCode || 'Nhà cung cấp',
      totalPayableVnd: orderTotalPayableVnd,
      itemPaidVnd: orderActualPaidVnd,
      creditOffsetVnd: orderCreditOffsetVnd
    });
  }

  // Aggregate real paid PC vouchers per supplier for this order
  const pcs = Array.isArray(existingOrderPcs) ? existingOrderPcs : [];
  const voucherPaidByKey = new Map();
  for (const v of pcs) {
    if (!v || typeof v !== 'object') continue;
    if (v.isDeleted === true || isRecordTestData(v)) continue;
    const st = String(v.status || '').trim().toLowerCase();
    if (st === 'voided' || st === 'cancelled' || st === 'rejected') continue;
    if (normalizeVoucherType(v.voucherType) !== VOUCHER_TYPES.PAYMENT) continue;
    const disb = String(v.disbursementStatus || '').trim().toLowerCase();
    let paidAmt = 0;
    if (st === DISBURSEMENT_PROPOSAL_STATUSES.PAID || disb === OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID) {
      paidAmt = Math.max(0, Math.round(Number(v.actualPaidVnd ?? v.amount) || 0));
    } else if (st === DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID || disb === DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID) {
      paidAmt = Math.max(0, Math.round(Number(v.actualPaidVnd) || 0));
    } else if (st === 'active' && v.waitingBankStatement !== true && v.appliedToOrderCash !== false) {
      paidAmt = Math.max(0, Math.round(Number(v.actualPaidVnd ?? v.amount) || 0));
    }
    if (paidAmt <= 0) continue;
    const vSupCode = cleanOpsDocId(v.supplierCode || '', 48).toUpperCase();
    const vSupNameFold = foldVi(v.supplierName || v.receiverName || v.partyName || '');
    let targetBucketKey = '';
    if (vSupCode && byKey.has(vSupCode)) {
      targetBucketKey = vSupCode;
    } else if (vSupNameFold) {
      for (const b of byKey.values()) {
        if (b.supplierName && foldVi(b.supplierName) === vSupNameFold) {
          targetBucketKey = b.key;
          break;
        }
      }
    }
    if (!targetBucketKey && byKey.size === 1) {
      targetBucketKey = Array.from(byKey.keys())[0];
    }
    if (targetBucketKey) {
      voucherPaidByKey.set(targetBucketKey, (voucherPaidByKey.get(targetBucketKey) || 0) + paidAmt);
    }
  }

  const singleSupplier = byKey.size === 1;
  const supplierOptions = [];
  for (const b of byKey.values()) {
    const voucherPaid = voucherPaidByKey.get(b.key) || 0;
    const totalPayable = b.totalPayableVnd > 0 ? b.totalPayableVnd : (singleSupplier ? orderTotalPayableVnd : 0);
    const alreadyPaidVnd = singleSupplier
      ? Math.max(b.itemPaidVnd, voucherPaid, orderActualPaidVnd)
      : Math.max(b.itemPaidVnd, voucherPaid);
    const creditOffsetVnd = singleSupplier
      ? Math.max(b.creditOffsetVnd, orderCreditOffsetVnd)
      : b.creditOffsetVnd;
    const remainingToPayVnd = Math.max(0, totalPayable - alreadyPaidVnd - creditOffsetVnd);
    supplierOptions.push({
      supplierCode: b.supplierCode,
      supplierName: b.supplierName,
      totalPayableVnd: totalPayable,
      alreadyPaidVnd,
      creditOffsetVnd,
      remainingToPayVnd
    });
  }

  const wantedCode = cleanOpsDocId(supplierCode || '', 48).toUpperCase();
  const wantedNameFold = foldVi(supplierName || '');
  let matchedSupplier = null;
  if (wantedCode) {
    matchedSupplier = supplierOptions.find((s) => s.supplierCode && s.supplierCode === wantedCode) || null;
  }
  if (!matchedSupplier && wantedNameFold) {
    matchedSupplier = supplierOptions.find((s) => s.supplierName && foldVi(s.supplierName) === wantedNameFold) || null;
  }
  if (!matchedSupplier && supplierOptions.length === 1) {
    matchedSupplier = supplierOptions[0];
  }

  const orderRemainingToPayVnd = Math.max(0, orderTotalPayableVnd - orderActualPaidVnd - orderCreditOffsetVnd);
  const resolvedTotalPayableVnd = matchedSupplier ? matchedSupplier.totalPayableVnd : orderTotalPayableVnd;
  const resolvedAlreadyPaidVnd = matchedSupplier ? matchedSupplier.alreadyPaidVnd : orderActualPaidVnd;
  const resolvedRemainingToPayVnd = matchedSupplier ? matchedSupplier.remainingToPayVnd : orderRemainingToPayVnd;

  return {
    orderCode: String(ord.orderCode || '').trim().toUpperCase(),
    customerTotalReceivableVnd: netReceivableVnd,
    customerPaidVnd,
    customerShortfallVnd,
    insufficientCustomerReceipt,
    orderTotalPayableVnd,
    orderActualPaidVnd,
    orderRemainingToPayVnd,
    supplierCode: matchedSupplier ? matchedSupplier.supplierCode : wantedCode,
    supplierName: matchedSupplier ? matchedSupplier.supplierName : sanitizeOpsText(supplierName || '', 160),
    supplierTotalPayableVnd: resolvedTotalPayableVnd,
    supplierAlreadyPaidBeforeVnd: resolvedAlreadyPaidVnd,
    remainingToPayVnd: resolvedRemainingToPayVnd,
    supplierOptions
  };
}

function buildDisbursementNotificationDoc({
  dataEnv = 'pilot',
  type = 'disbursement_proposal_submitted',
  proposalNo = '',
  voucherNo = '',
  orderCode = '',
  targetStaffId = '',
  targetEmail = '',
  targetRole = '',
  title = '',
  message = '',
  amountVnd = 0,
  insufficientCustomerReceipt = false,
  returnReason = '',
  transferCopyText = '',
  actor = {},
  nowIso = new Date().toISOString()
} = {}) {
  const cleanEnv = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanDnc = cleanOpsDocId(String(proposalNo || '').trim().toUpperCase(), 48);
  const cleanPc = cleanOpsDocId(String(voucherNo || '').trim().toUpperCase(), 48);
  const cleanTarget = cleanOpsDocId(String(targetStaffId || targetEmail || targetRole || 'TARGET').trim().toUpperCase(), 40);
  const stamp = Date.now();
  const notifId = cleanOpsDocId(`NOTI_DNC_${cleanDnc}_${type}_${cleanTarget}_${stamp}`, 120);

  return {
    notificationId: notifId,
    dataEnv: cleanEnv,
    eventId: cleanPc || cleanDnc,
    type,
    kind: type,
    group: 'disbursement',
    groupLabel: 'Duyệt chi',
    label: 'Đề nghị chi',
    typeLabel: 'Đề nghị chi',
    badgeLabel: 'Đề nghị chi',
    notificationLabel: 'Đề nghị chi',
    audience: 'internal',
    internalOnly: true,
    proposalId: cleanDnc,
    proposalNo: cleanDnc,
    voucherId: cleanPc,
    voucherNo: cleanPc,
    orderCode: String(orderCode || '').trim().toUpperCase(),
    amountVnd: Math.max(0, Math.round(Number(amountVnd) || 0)),
    insufficientCustomerReceipt: Boolean(insufficientCustomerReceipt),
    returnReason: sanitizeOpsText(returnReason || '', 400),
    transferCopyText: sanitizeOpsText(transferCopyText || '', 120),
    title: sanitizeOpsText(title, 180),
    message: sanitizeOpsText(message, 500),
    targetStaffId: normalizeCanonicalStaffId(targetStaffId || '') || String(targetStaffId || '').trim().toUpperCase(),
    targetEmail: String(targetEmail || '').trim().toLowerCase(),
    targetRole: String(targetRole || '').trim().toLowerCase(),
    actorEmail: String(actor?.email || '').trim().toLowerCase(),
    actorName: sanitizeOpsText(actor?.name || actor?.email || '', 120),
    actorStaffId: normalizeCanonicalStaffId(actor?.staffId || '') || String(actor?.staffId || '').trim().toUpperCase(),
    isRead: false,
    readBy: [],
    linkUrl: '/#ops/finance/disbursement',
    klvLinkUrl: `/KLV?view=finance&zone=disbursement&dnc=${encodeURIComponent(cleanDnc)}`,
    createdAt: nowIso
  };
}

function isDisbursementOwner(proposal, actor) {
  if (!proposal || !actor) return false;
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const actorStaff = normalizeCanonicalStaffId(actor.staffId || '') || String(actor.staffId || '').trim().toUpperCase();
  const pEmail = String(proposal.createdBy || '').trim().toLowerCase();
  const pStaff = normalizeCanonicalStaffId(proposal.createdByStaffId || '') || String(proposal.createdByStaffId || '').trim().toUpperCase();
  return Boolean((actorEmail && pEmail && actorEmail === pEmail) || (actorStaff && pStaff && actorStaff === pStaff));
}

function classifyProposalMainTab(p) {
  const st = String(p?.status || '').trim().toLowerCase();
  if (st === DISBURSEMENT_PROPOSAL_STATUSES.PAID) return 'paid';
  if (
    st === DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID
    || st === 'waiting_reconcile'
    || (st === DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER && (p?.waitingReconcile === true || p?.transferredWaitingStatement === true || p?.reconcileStatus === 'mismatch'))
  ) {
    return 'waiting_reconcile';
  }
  if (st === DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER) return 'approved_pending_transfer';
  if (st === DISBURSEMENT_PROPOSAL_STATUSES.PENDING_APPROVAL) return 'pending_approval';
  if (st === DISBURSEMENT_PROPOSAL_STATUSES.RETURNED) return 'returned';
  return 'draft';
}

function sortDisbursementProposals(list, sortBy = 'due_asc') {
  const mode = DISBURSEMENT_SORT_MODES.has(sortBy) ? sortBy : 'due_asc';
  const dueKey = (x) => String(x.dueAtIso || (x.dueDate ? `${x.dueDate}T${x.dueTime || '23:59'}` : '') || '9999-12-31T23:59');
  const createdKey = (x) => String(x.submittedAt || x.updatedAt || x.createdAt || '');
  return [...list].sort((a, b) => {
    if (mode === 'amount_desc') {
      return (Number(b.amountVnd || 0) - Number(a.amountVnd || 0)) || dueKey(a).localeCompare(dueKey(b));
    }
    if (mode === 'newest') {
      return createdKey(b).localeCompare(createdKey(a)) || String(b.proposalNo || '').localeCompare(String(a.proposalNo || ''));
    }
    if (mode === 'priority') {
      const pa = a.isPriority === true ? 0 : 1;
      const pb = b.isPriority === true ? 0 : 1;
      if (pa !== pb) return pa - pb;
      const ra = Number(a.priorityOrder) > 0 ? Number(a.priorityOrder) : 999999;
      const rb = Number(b.priorityOrder) > 0 ? Number(b.priorityOrder) : 999999;
      if (ra !== rb) return ra - rb;
      return dueKey(a).localeCompare(dueKey(b));
    }
    // default: due_asc
    return dueKey(a).localeCompare(dueKey(b)) || createdKey(a).localeCompare(createdKey(b));
  });
}

async function handleListDisbursementProposals(env, saToken, actor, config, body, fetcher, corsHeaders) {
  if (!canActorViewDisbursementProposals(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'DISBURSEMENT_PROPOSAL_VIEW_FORBIDDEN',
        message: 'Tài khoản không có quyền truy cập khu vực Đề nghị chi.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawTab = String(body?.tab || body?.status || '').trim().toLowerCase();
  const rawSubFilter = String(body?.subFilter || body?.myFilter || '').trim().toLowerCase();
  const rawSort = String(body?.sortBy || body?.sort || 'due_asc').trim().toLowerCase();
  const sortBy = DISBURSEMENT_SORT_MODES.has(rawSort) ? rawSort : 'due_asc';
  const scope = String(body?.scope || '').trim().toLowerCase();
  const filterOrderCode = cleanOpsDocId(body?.orderCode || '', 48).toUpperCase();
  const filterSupplierCode = cleanOpsDocId(body?.supplierCode || '', 48).toUpperCase();
  const filterSupplierName = sanitizeOpsText(body?.supplierName || '', 160);
  const filterSourceRaw = String(body?.fundAccountGroup || body?.sourceFilter || '').trim();
  const filterSourceNorm = filterSourceRaw && filterSourceRaw.toUpperCase() !== 'ALL'
    ? normalizeDebitBankSource(filterSourceRaw, { strict: false })
    : null;
  const qFolded = foldVi(sanitizeOpsText(body?.q || '', 120));
  const includeTestData = body?.includeTestData === true && canManageTestDataFlagActor(actor);
  const isFounderOrSuper = Boolean(actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isFounder === true || String(actor.staffRole || actor.role || '').toLowerCase() === 'founder');

  const reads = [
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, { pageSize: 500, maxPages: 4, maxDocs: 2000 }, fetcher).catch(() => [])
  ];
  if (filterOrderCode) {
    reads.push(fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, filterOrderCode, fetcher).catch(() => null));
    reads.push(
      fsRunQuery(
        env,
        saToken,
        OPS_COLLECTIONS.VOUCHERS_CASH,
        { fieldPath: 'orderCode', op: 'EQUAL', value: filterOrderCode, limit: 200 },
        fetcher
      ).catch(() => ({ docs: [] }))
    );
  }

  const [proposalRows, orderSnap, orderVoucherQuery] = await Promise.all(reads);

  let orderDisbursementInfo = null;
  if (filterOrderCode && orderSnap?.data) {
    const ord = { ...orderSnap.data, orderCode: orderSnap.data.orderCode || filterOrderCode };
    if ((ord.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv && ord.isDeleted !== true) {
      const orderPcs = (orderVoucherQuery?.docs || [])
        .map((r) => r?.data || {})
        .filter((v) => (v.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);
      orderDisbursementInfo = computeOrderDisbursementFinancials(ord, {
        supplierCode: filterSupplierCode,
        supplierName: filterSupplierName,
        existingOrderPcs: orderPcs
      });
    }
  }

  const allProposals = [];
  const counts = {
    pending_approval: 0,
    approved_pending_transfer: 0,
    waiting_reconcile: 0,
    paid: 0,
    draft: 0,
    returned: 0,
    totalPendingApprovalAmountVnd: 0
  };
  const myProposals = [];
  const myDrafts = [];
  const myReturned = [];
  let myPendingApprovalCount = 0;
  let myPendingApprovalTotalVnd = 0;

  for (const row of (proposalRows || [])) {
    const d = row?.data || {};
    const proposalNo = String(d.proposalNo || row.id || '').trim().toUpperCase();
    if (!proposalNo) continue;
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (d.isDeleted === true || String(d.status || '').toLowerCase() === 'cancelled') continue;
    if (!includeTestData && isRecordTestData(d)) continue;

    const status = String(d.status || DISBURSEMENT_PROPOSAL_STATUSES.DRAFT).trim().toLowerCase();
    const isMine = isDisbursementOwner(d, actor);
    // Private drafts are visible only to creator or Founder/SuperAdmin
    if (status === DISBURSEMENT_PROPOSAL_STATUSES.DRAFT && !isMine && !isFounderOrSuper) continue;

    const mainTab = classifyProposalMainTab(d);
    const amountVnd = Math.max(0, Math.round(Number(d.amountVnd ?? d.amount) || 0));
    const linkedPcVoucherNo = String(d.linkedPcVoucherNo || '').trim().toUpperCase();
    const isOutsideItem = !String(d.orderCode || '').trim();
    const normLegacyProposalTxt = (txt) => {
      const s = String(txt || '').trim();
      if (!isOutsideItem || !s) return s;
      const low = s.toLowerCase();
      if (low === 'chi ngoài đơn' || low === 'chi ngoài đơn hàng' || low === 'chi ngoai don' || low === 'chi ngoai don hang') {
        return 'Chi nội bộ';
      }
      return s;
    };
    const dSourceType = String(d.sourceType || '').trim();
    const isPayrollDnc = dSourceType.toLowerCase().startsWith('payroll_');
    const payrollFields = {};
    if (dSourceType) payrollFields.sourceType = dSourceType;
    if (d.payrollRunId !== undefined && d.payrollRunId !== '') payrollFields.payrollRunId = String(d.payrollRunId);
    if (d.payrollVersion !== undefined && d.payrollVersion !== null && d.payrollVersion !== '') payrollFields.payrollVersion = Number(d.payrollVersion);
    const resolvedPayrollObId = (d.payrollObligationId !== undefined && d.payrollObligationId !== '')
      ? String(d.payrollObligationId)
      : ((d.obligationId !== undefined && d.obligationId !== '') ? String(d.obligationId) : '');
    if (resolvedPayrollObId) payrollFields.payrollObligationId = resolvedPayrollObId;
    if (d.obligationKey !== undefined && d.obligationKey !== '') payrollFields.obligationKey = String(d.obligationKey);
    if (d.obligationType !== undefined && d.obligationType !== '') payrollFields.obligationType = String(d.obligationType);
    if (d.costCenterOffice !== undefined && d.costCenterOffice !== '') payrollFields.costCenterOffice = String(d.costCenterOffice);
    if (d.ym !== undefined && d.ym !== '') payrollFields.ym = String(d.ym);
    if (d.staffId !== undefined && d.staffId !== '') payrollFields.staffId = String(d.staffId);
    if (d.staffName !== undefined && d.staffName !== '') payrollFields.staffName = String(d.staffName);
    if (d.remainingToPayVnd !== undefined && d.remainingToPayVnd !== null && d.remainingToPayVnd !== '') {
      payrollFields.remainingToPayVnd = Math.max(0, Math.round(Number(d.remainingToPayVnd) || 0));
    }
    if (d.actualPaidVnd !== undefined && d.actualPaidVnd !== null && d.actualPaidVnd !== '') {
      payrollFields.actualPaidVnd = Math.max(0, Math.round(Number(d.actualPaidVnd) || 0));
    }
    if (Array.isArray(d.installments)) {
      payrollFields.installments = d.installments;
    }
    if (isPayrollDnc) {
      payrollFields.isPayrollLocked = true;
      payrollFields.contentLocked = true;
    }

    const item = {
      ...d,
      id: proposalNo,
      proposalNo,
      supplierName: normLegacyProposalTxt(d.supplierName) || (isOutsideItem ? 'Chi nội bộ' : String(d.supplierName || '')),
      content: normLegacyProposalTxt(d.content),
      reason: normLegacyProposalTxt(d.reason),
      status,
      statusLabel: DISBURSEMENT_PROPOSAL_STATUS_LABELS[status] || status,
      mainTab,
      amountVnd,
      linkedPcVoucherNo,
      transferCopyText: d.transferCopyText || (linkedPcVoucherNo ? formatDisbursementTransferCopyText(linkedPcVoucherNo, d.orderCode || '') : ''),
      uncSent: Boolean(d.uncSent === true),
      uncSentAt: String(d.uncSentAt || ''),
      uncSentBy: String(d.uncSentBy || ''),
      uncSentByName: String(d.uncSentByName || ''),
      ...payrollFields,
      isMine
    };

    if (counts[mainTab] !== undefined) counts[mainTab] += 1;
    if (mainTab === 'pending_approval') counts.totalPendingApprovalAmountVnd += amountVnd;

    if (isMine) {
      myProposals.push(item);
      if (status === DISBURSEMENT_PROPOSAL_STATUSES.DRAFT) myDrafts.push(item);
      if (status === DISBURSEMENT_PROPOSAL_STATUSES.RETURNED) myReturned.push(item);
      if (status === DISBURSEMENT_PROPOSAL_STATUSES.PENDING_APPROVAL) {
        myPendingApprovalCount += 1;
        myPendingApprovalTotalVnd += amountVnd;
      }
    }
    allProposals.push(item);
  }

  let filtered = allProposals;
  if (scope === 'mine') {
    filtered = filtered.filter((p) => p.isMine);
  }
  if (rawSubFilter === 'draft' || rawTab === 'draft') {
    filtered = filtered.filter((p) => p.status === DISBURSEMENT_PROPOSAL_STATUSES.DRAFT);
  } else if (rawSubFilter === 'returned' || rawTab === 'returned') {
    filtered = filtered.filter((p) => p.status === DISBURSEMENT_PROPOSAL_STATUSES.RETURNED);
  } else if (rawSubFilter === 'draft_and_returned' || rawSubFilter === 'my_editable' || rawTab === 'draft_and_returned') {
    filtered = filtered.filter((p) => p.status === DISBURSEMENT_PROPOSAL_STATUSES.DRAFT || p.status === DISBURSEMENT_PROPOSAL_STATUSES.RETURNED);
  } else if (rawTab && rawTab !== 'all') {
    filtered = filtered.filter((p) => p.mainTab === rawTab || p.status === rawTab);
  }

  if (filterOrderCode) {
    filtered = filtered.filter((p) => String(p.orderCode || '').toUpperCase() === filterOrderCode);
  }
  if (filterSourceNorm && filterSourceNorm.ok && filterSourceNorm.fundAccountGroup) {
    filtered = filtered.filter((p) => String(p.fundAccountGroup || '').toUpperCase() === filterSourceNorm.fundAccountGroup);
  }
  if (qFolded) {
    filtered = filtered.filter((p) => {
      const hay = foldVi([
        p.proposalNo,
        p.linkedPcVoucherNo,
        p.orderCode,
        p.supplierCode,
        p.supplierName,
        p.content,
        p.note,
        p.createdByName,
        p.staffId,
        p.staffName,
        p.ym,
        p.costCenterOffice,
        p.obligationKey
      ].filter(Boolean).join(' '));
      return hay.includes(qFolded);
    });
  }

  const sortedProposals = sortDisbursementProposals(filtered, sortBy);
  const sortedMyProposals = sortDisbursementProposals(myProposals, 'newest');

  return jsonResponse(deepStripForAccountingSubrole({
    ok: true,
    dataEnv: targetEnv,
    tab: rawTab || 'all',
    subFilter: rawSubFilter,
    sortBy,
    proposals: sortedProposals,
    counts,
    myProposals: sortedMyProposals,
    myDrafts: sortDisbursementProposals(myDrafts, 'newest'),
    myReturned: sortDisbursementProposals(myReturned, 'newest'),
    mySummary: {
      pendingApprovalCount: myPendingApprovalCount,
      pendingApprovalTotalVnd: myPendingApprovalTotalVnd,
      draftCount: myDrafts.length,
      returnedCount: myReturned.length
    },
    orderDisbursementInfo,
    capabilities: {
      canCreateDisbursementProposal: canCreateDisbursementProposalActor(actor),
      canApproveDisbursement: canApproveDisbursementActor(actor),
      canIssuePaymentVoucher: canIssuePaymentVoucherActor(actor),
      canClassifyCashflow: canClassifyCashflowActor(actor),
      canManageTestDataFlag: canManageTestDataFlagActor(actor)
    }
  }, actor), 200, corsHeaders);
}

function extractDisbursementDueParts(raw = {}, fallbackDate = '', fallbackTime = '') {
  let dueDate = normalizeIsoDate(raw?.dueDate !== undefined ? raw.dueDate : '', '');
  let dueTime = normalizeDisbursementDueTime(raw?.dueTime !== undefined ? raw.dueTime : '');
  const rawDueAt = String(raw?.dueAt || raw?.dueAtIso || raw?.paymentDueAt || '').trim();
  if ((!dueDate || !dueTime) && rawDueAt) {
    const m = rawDueAt.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}:\d{2}))?/);
    if (m) {
      if (!dueDate) dueDate = normalizeIsoDate(m[1], '');
      if (!dueTime && m[2]) dueTime = normalizeDisbursementDueTime(m[2]);
    }
  }
  if (!dueDate && fallbackDate) dueDate = normalizeIsoDate(fallbackDate, '');
  if (!dueTime && fallbackTime) dueTime = normalizeDisbursementDueTime(fallbackTime);
  return {
    dueDate,
    dueTime,
    dueAtIso: buildDisbursementDueAtIso(dueDate, dueTime)
  };
}

async function handleSaveDisbursementProposal(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const raw = (body?.proposal && typeof body.proposal === 'object') ? body.proposal : (body || {});
  const rawExistingNo = cleanOpsDocId(
    raw.proposalNo || body?.proposalNo || raw.dncNo || body?.dncNo || raw.proposalId || body?.proposalId || raw.id || body?.id || '',
    96
  );
  const existingNo = rawExistingNo.toUpperCase();
  const isPriorityOnlyUpdate = Boolean(
    existingNo
    && (raw.isPriority !== undefined || raw.priorityOrder !== undefined)
    && raw.amountVnd === undefined
    && raw.amount === undefined
    && raw.supplierName === undefined
    && raw.content === undefined
    && raw.orderCode === undefined
  );

  if (isPriorityOnlyUpdate) {
    if (!canApproveDisbursementActor(actor) && !canCreateDisbursementProposalActor(actor)) {
      return jsonResponse(
        { ok: false, error: 'DISBURSEMENT_PROPOSAL_CREATE_FORBIDDEN', message: 'Bạn không có quyền sắp xếp ưu tiên đề nghị chi.' },
        403,
        corsHeaders
      );
    }
  } else {
    const createDeny = assertCanCreateDisbursementProposal(actor, corsHeaders);
    if (createDeny) return createDeny;
  }

  const targetEnv = (raw.dataEnv || body?.dataEnv) === 'live'
    ? 'live'
    : ((raw.dataEnv || body?.dataEnv) === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowIso = new Date().toISOString();

  if (isPriorityOnlyUpdate) {
    const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
      let targetDocId = existingNo;
      let docName = fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, targetDocId);
      let snap = (await tx.batchGet([docName])).get(docName);
      if ((!snap?.exists || !snap.data) && rawExistingNo && rawExistingNo !== existingNo) {
        targetDocId = rawExistingNo;
        docName = fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, targetDocId);
        snap = (await tx.batchGet([docName])).get(docName);
      }
      if (!snap?.exists || !snap.data) {
        throw Object.assign(new Error(`Không tìm thấy đề nghị chi ${existingNo}.`), { status: 404, code: 'PROPOSAL_NOT_FOUND' });
      }
      const prev = snap.data;
      if ((prev.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
        throw Object.assign(new Error('Đề nghị chi không thuộc môi trường dữ liệu hiện tại.'), { status: 404, code: 'PROPOSAL_NOT_FOUND' });
      }
      const nextDoc = {
        ...prev,
        isPriority: raw.isPriority !== undefined ? Boolean(raw.isPriority) : prev.isPriority === true,
        priorityOrder: raw.priorityOrder !== undefined ? Math.max(0, Math.floor(Number(raw.priorityOrder) || 0)) : Math.max(0, Math.floor(Number(prev.priorityOrder) || 0)),
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, targetDocId, nextDoc);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'update_disbursement_priority',
        entityType: 'disbursement_proposal',
        entityId: targetDocId,
        dataEnv: targetEnv,
        detail: { proposalNo: targetDocId, isPriority: nextDoc.isPriority, priorityOrder: nextDoc.priorityOrder }
      });
      return nextDoc;
    }, { fetcher });

    const outNo = String(updated?.proposalNo || updated?.docId || existingNo);
    return jsonResponse(deepStripForAccountingSubrole({
      ok: true,
      proposalNo: outNo,
      dncNo: outNo,
      proposal: updated,
      notificationSent: false
    }, actor), 200, corsHeaders);
  }

  const rawOrderCode = cleanOpsDocId(raw.orderCode || '', 48).toUpperCase();
  const disbursementKind = normalizeDisbursementKind(raw.disbursementKind || raw.kind || raw.type || '', rawOrderCode);
  const isOrderDisb = disbursementKind === DISBURSEMENT_KINDS.ORDER;
  const orderCode = isOrderDisb ? rawOrderCode : '';

  if (
    (hasBooking2026RequestFlag(raw) || hasBooking2026RequestFlag(body))
    && (Boolean(rawOrderCode) || hasReserveFundTie(raw) || hasReserveFundTie(body))
  ) {
    return jsonResponse(
      {
        ok: false,
        error: 'BOOKING_2026_NO_2027_VOUCHER_OR_RESERVE',
        message: 'Không được lập đề nghị chi 2027 gắn mã đơn hàng 2027 hoặc Quỹ dự phòng (QUY_DU_PHONG) cho giao dịch Booking 2026.'
      },
      400,
      corsHeaders
    );
  }
  const dncBankTxId = cleanOpsDocId(raw.bankTxId || raw.linkedBankTxId || body?.bankTxId || body?.linkedBankTxId || '', 96);
  if (dncBankTxId) {
    const btSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, dncBankTxId, fetcher).catch(() => null);
    if (
      btSnap?.data
      && (
        String(btSnap.data.status || '').trim().toLowerCase() === 'classified_booking_2026'
        || isPureBooking2026Record(btSnap.data)
      )
    ) {
      return jsonResponse(
        {
          ok: false,
          error: 'BANK_TX_IS_BOOKING_2026',
          message: `Giao dịch sao kê ${dncBankTxId} đã được phân loại Booking 2026 thuần — không thể lập đề nghị chi 2027.`
        },
        409,
        corsHeaders
      );
    }
  }

  if (isOrderDisb && !orderCode) {
    return jsonResponse(
      { ok: false, error: 'ORDER_CODE_REQUIRED', message: 'Chi đơn hàng bắt buộc phải chọn Mã đơn hàng.' },
      400,
      corsHeaders
    );
  }

  const amountVnd = Math.round(Number(raw.amountVnd ?? raw.amount) || 0);
  if (!Number.isFinite(amountVnd) || amountVnd <= 0) {
    return jsonResponse(
      { ok: false, error: 'INVALID_AMOUNT', message: 'Số tiền đề nghị chi phải lớn hơn 0.' },
      400,
      corsHeaders
    );
  }

  const srcCheck = normalizeDebitBankSource(raw.fundAccountGroup || raw.accountGroup || raw.sourceGroup || 'COMPANY_BANK', { strict: false });
  if (!srcCheck.ok) {
    return jsonResponse(
      { ok: false, error: 'INVALID_FUND_ACCOUNT_GROUP', message: 'Nguồn chi phải là một trong 4 nguồn hợp lệ (TK Công ty, TK PL, TK NTS, Nguồn khác).' },
      400,
      corsHeaders
    );
  }

  const supplierCode = isOrderDisb ? cleanOpsDocId(raw.supplierCode || '', 48).toUpperCase() : '';
  const supplierName = sanitizeOpsText(raw.supplierName || raw.partyName || raw.receiverName || '', 160);
  const content = sanitizeOpsText(raw.content || raw.reason || raw.description || '', 500);
  if (!isOrderDisb && !supplierName && !content) {
    return jsonResponse(
      { ok: false, error: 'SUPPLIER_OR_CONTENT_REQUIRED', message: 'Chi nội bộ cần nhập tên nhà cung cấp/người nhận hoặc nội dung chi.' },
      400,
      corsHeaders
    );
  }

  const { dueDate, dueTime, dueAtIso } = extractDisbursementDueParts(raw, '', '');
  const note = sanitizeOpsText(raw.note || '', 500);
  const attachments = normalizeDisbursementAttachments(raw.attachments);
  const isPriority = raw.isPriority === true;
  const priorityOrder = Math.max(0, Math.floor(Number(raw.priorityOrder) || 0));
  const clientRequestId = sanitizeOpsText(raw.clientRequestId || body?.clientRequestId || '', 120);

  // Pre-read order & its PCs for accurate supplier remainingToPayVnd & customer receipt shortfall
  let orderFin = null;
  let orderBranch = '';
  if (isOrderDisb) {
    const [ordSnap, ordVoucherQuery] = await Promise.all([
      fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher).catch(() => null),
      fsRunQuery(
        env,
        saToken,
        OPS_COLLECTIONS.VOUCHERS_CASH,
        { fieldPath: 'orderCode', op: 'EQUAL', value: orderCode, limit: 200 },
        fetcher
      ).catch(() => ({ docs: [] }))
    ]);
    if (!ordSnap?.data) {
      return jsonResponse(
        { ok: false, error: 'ORDER_NOT_FOUND', message: `Không tìm thấy đơn hàng ${orderCode}.` },
        404,
        corsHeaders
      );
    }
    const ord = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
    if ((ord.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      return jsonResponse(
        { ok: false, error: 'ORDER_NOT_FOUND', message: `Đơn hàng ${orderCode} không thuộc môi trường dữ liệu hiện tại.` },
        404,
        corsHeaders
      );
    }
    if (ord.isDeleted === true || String(ord.status || '').toLowerCase() === 'cancelled') {
      return jsonResponse(
        { ok: false, error: 'ORDER_CANCELLED_OR_DELETED', message: `Đơn hàng ${orderCode} đã hủy hoặc bị xóa.` },
        409,
        corsHeaders
      );
    }
    const orderPcs = (ordVoucherQuery?.docs || [])
      .map((r) => r?.data || {})
      .filter((v) => (v.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);
    orderFin = computeOrderDisbursementFinancials(ord, {
      supplierCode,
      supplierName,
      requestedAmountVnd: amountVnd,
      existingOrderPcs: orderPcs
    });
    orderBranch = String(ord.branch || '');
  }

  const isFounderOrSuper = Boolean(actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isFounder === true || String(actor.staffRole || actor.role || '').toLowerCase() === 'founder');

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const idemKey = (!existingNo && clientRequestId)
      ? cleanOpsDocId(`dnc_save_${targetEnv}_${clientRequestId}`, 120)
      : '';
    const idem = idemKey ? await checkAndClaimIdempotencyInTx(tx, env, idemKey) : null;
    if (idem?.alreadyExists) {
      let parsedSnap = null;
      try {
        parsedSnap = idem.record?.responseSnapshotJson ? JSON.parse(idem.record.responseSnapshotJson) : null;
      } catch (_) {}
      const replayProposal = parsedSnap?.proposal || idem.record?.proposal || null;
      if (replayProposal) {
        return { idempotentReplay: true, proposal: replayProposal };
      }
    }

    let prev = null;
    let proposalNo = existingNo;
    if (existingNo) {
      let docName = fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalNo);
      let snap = (await tx.batchGet([docName])).get(docName);
      if ((!snap?.exists || !snap.data) && rawExistingNo && rawExistingNo !== existingNo) {
        proposalNo = rawExistingNo;
        docName = fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalNo);
        snap = (await tx.batchGet([docName])).get(docName);
      }
      if (!snap?.exists || !snap.data) {
        throw Object.assign(new Error(`Không tìm thấy đề nghị chi ${existingNo}.`), { status: 404, code: 'PROPOSAL_NOT_FOUND' });
      }
      prev = snap.data;
      if ((prev.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
        throw Object.assign(new Error('Đề nghị chi không thuộc môi trường dữ liệu hiện tại.'), { status: 404, code: 'PROPOSAL_NOT_FOUND' });
      }
      if (String(prev.sourceType || '').trim().toLowerCase().startsWith('payroll_')) {
        throw Object.assign(
          new Error('Đề nghị chi phát sinh tự động từ Bảng lương đã chốt — vui lòng tạo điều chỉnh chênh lệch kỳ sau thay vì sửa trực tiếp.'),
          { status: 409, code: 'PAYROLL_DNC_LOCKED' }
        );
      }
      const prevSt = String(prev.status || '').trim().toLowerCase();
      if (prevSt !== DISBURSEMENT_PROPOSAL_STATUSES.DRAFT && prevSt !== DISBURSEMENT_PROPOSAL_STATUSES.RETURNED) {
        throw Object.assign(
          new Error(`Đề nghị chi ${existingNo} đang ở trạng thái ${prevSt}, đã khóa không thể chỉnh sửa nội dung.`),
          { status: 409, code: 'PROPOSAL_LOCKED_FOR_EDIT' }
        );
      }
      if (!isFounderOrSuper && !isDisbursementOwner(prev, actor)) {
        throw Object.assign(
          new Error('Chỉ người tạo đề nghị hoặc Founder mới được chỉnh sửa bản nháp / đề nghị bị trả lại này.'),
          { status: 403, code: 'PROPOSAL_EDIT_FORBIDDEN' }
        );
      }
    } else {
      proposalNo = await allocateCanonicalDncInTx(tx, env, targetEnv, 'DNC');
    }

    const nextStatus = prev && String(prev.status || '').toLowerCase() === DISBURSEMENT_PROPOSAL_STATUSES.RETURNED && raw.resetToDraft !== true
      ? DISBURSEMENT_PROPOSAL_STATUSES.RETURNED
      : DISBURSEMENT_PROPOSAL_STATUSES.DRAFT;

    const finalSupplierCode = isOrderDisb ? (orderFin?.supplierCode || supplierCode) : '';
    const cleanOutsideSupplier = (!isOrderDisb && /^(?:chi ngoài đơn(?: hàng)?|chi ngoai don(?: hang)?)$/i.test(supplierName))
      ? 'Chi nội bộ'
      : supplierName;
    const finalSupplierName = isOrderDisb
      ? (supplierName || orderFin?.supplierName || 'Nhà cung cấp')
      : (cleanOutsideSupplier || 'Chi nội bộ');

    const proposalDoc = {
      ...(prev || {}),
      proposalNo,
      id: proposalNo,
      recordKind: 'disbursement_proposal',
      dataEnv: targetEnv,
      disbursementKind,
      orderCode,
      supplierCode: finalSupplierCode,
      supplierName: finalSupplierName,
      isManualSupplierName: !isOrderDisb,
      amountVnd,
      approvedAmountVnd: 0,
      actualPaidVnd: 0,
      remainingToPayVnd: isOrderDisb ? (orderFin?.remainingToPayVnd ?? amountVnd) : amountVnd,
      supplierTotalPayableVnd: isOrderDisb ? (orderFin?.supplierTotalPayableVnd || 0) : 0,
      supplierAlreadyPaidBeforeVnd: isOrderDisb ? (orderFin?.supplierAlreadyPaidBeforeVnd || 0) : 0,
      customerTotalReceivableVnd: isOrderDisb ? (orderFin?.customerTotalReceivableVnd || 0) : 0,
      customerPaidVnd: isOrderDisb ? (orderFin?.customerPaidVnd || 0) : 0,
      customerShortfallVnd: isOrderDisb ? (orderFin?.customerShortfallVnd || 0) : 0,
      insufficientCustomerReceipt: isOrderDisb ? Boolean(orderFin?.insufficientCustomerReceipt) : false,
      dueDate,
      dueTime,
      dueAtIso,
      fundAccountGroup: srcCheck.fundAccountGroup,
      sourceLabel: srcCheck.label,
      content,
      note,
      attachments,
      isPriority,
      priorityOrder,
      status: nextStatus,
      statusLabel: DISBURSEMENT_PROPOSAL_STATUS_LABELS[nextStatus] || nextStatus,
      contentLocked: false,
      linkedPcVoucherNo: '',
      transferCopyText: '',
      returnReason: nextStatus === DISBURSEMENT_PROPOSAL_STATUSES.RETURNED ? String(prev?.returnReason || '') : '',
      returnHistory: Array.isArray(prev?.returnHistory) ? prev.returnHistory : [],
      branch: orderBranch || String(prev?.branch || actor.branch || ''),
      isTestData: Boolean(prev?.isTestData === true || raw.isTestData === true && canManageTestDataFlagActor(actor)),
      createdBy: prev ? String(prev.createdBy || actor.email) : String(actor.email || ''),
      createdByName: prev ? String(prev.createdByName || actor.name || actor.email) : sanitizeOpsText(actor.name || actor.email || '', 120),
      createdByStaffId: prev ? String(prev.createdByStaffId || actor.staffId || '') : (normalizeCanonicalStaffId(actor.staffId || '') || String(actor.staffId || '')),
      createdAt: prev ? String(prev.createdAt || nowIso) : nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalNo, proposalDoc);
    if (idem && !idem.alreadyExists) {
      idem.commitClaim({ proposalNo, proposal: proposalDoc });
    }
    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_disbursement_proposal',
      entityType: 'disbursement_proposal',
      entityId: proposalNo,
      dataEnv: targetEnv,
      detail: {
        proposalNo,
        isNew: !prev,
        disbursementKind,
        orderCode,
        supplierCode: finalSupplierCode,
        supplierName: finalSupplierName,
        amountVnd,
        fundAccountGroup: srcCheck.fundAccountGroup,
        insufficientCustomerReceipt: proposalDoc.insufficientCustomerReceipt,
        status: nextStatus
      }
    });
    return { idempotentReplay: false, proposal: proposalDoc };
  }, { fetcher });

  return jsonResponse(deepStripForAccountingSubrole({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    proposalNo: txResult.proposal.proposalNo,
    dncNo: txResult.proposal.proposalNo,
    proposal: txResult.proposal,
    linkedPcVoucherNo: '',
    notificationSent: false,
    supplierCreated: false
  }, actor), 200, corsHeaders);
}

async function handleSubmitDisbursementProposal(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const createDeny = assertCanCreateDisbursementProposal(actor, corsHeaders);
  if (createDeny) return createDeny;

  const raw = (body?.proposal && typeof body.proposal === 'object') ? body.proposal : (body || {});
  const targetEnv = (raw.dataEnv || body?.dataEnv) === 'live'
    ? 'live'
    : ((raw.dataEnv || body?.dataEnv) === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawExistingNo = cleanOpsDocId(
    raw.proposalNo || body?.proposalNo || raw.dncNo || body?.dncNo || raw.proposalId || body?.proposalId || raw.id || body?.id || '',
    96
  );
  const existingNo = rawExistingNo.toUpperCase();
  const clientRequestId = sanitizeOpsText(raw.clientRequestId || body?.clientRequestId || '', 120);
  const nowIso = new Date().toISOString();

  // If submitting an existing draft/returned proposal, load it first to inspect orderCode for fresh financial calculation
  let preloadedProposal = null;
  if (existingNo) {
    let preSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, existingNo, fetcher).catch(() => null);
    if (!preSnap?.data && rawExistingNo && rawExistingNo !== existingNo) {
      preSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, rawExistingNo, fetcher).catch(() => null);
    }
    if (!preSnap?.data) {
      return jsonResponse(
        { ok: false, error: 'PROPOSAL_NOT_FOUND', message: `Không tìm thấy đề nghị chi ${existingNo}.` },
        404,
        corsHeaders
      );
    }
    preloadedProposal = preSnap.data;
    if (String(preloadedProposal.sourceType || '').trim().toLowerCase().startsWith('payroll_')) {
      return jsonResponse(
        {
          ok: false,
          error: 'PAYROLL_DNC_LOCKED',
          message: 'Đề nghị chi phát sinh tự động từ Bảng lương đã chốt — vui lòng tạo điều chỉnh chênh lệch kỳ sau thay vì sửa trực tiếp.'
        },
        409,
        corsHeaders
      );
    }
  }

  const effectiveOrderCode = cleanOpsDocId(
    raw.orderCode !== undefined ? raw.orderCode : (preloadedProposal?.orderCode || ''),
    48
  ).toUpperCase();
  const effectiveKind = normalizeDisbursementKind(
    raw.disbursementKind || raw.kind || preloadedProposal?.disbursementKind || '',
    effectiveOrderCode
  );
  const isOrderDisb = effectiveKind === DISBURSEMENT_KINDS.ORDER;
  const orderCode = isOrderDisb ? effectiveOrderCode : '';
  const amountVnd = Math.round(Number(raw.amountVnd ?? raw.amount ?? preloadedProposal?.amountVnd) || 0);
  if (isOrderDisb && !orderCode) {
    return jsonResponse(
      { ok: false, error: 'ORDER_CODE_REQUIRED', message: 'Chi đơn hàng bắt buộc phải chọn Mã đơn hàng.' },
      400,
      corsHeaders
    );
  }
  if (!Number.isFinite(amountVnd) || amountVnd <= 0) {
    return jsonResponse(
      { ok: false, error: 'INVALID_AMOUNT', message: 'Số tiền đề nghị chi phải lớn hơn 0.' },
      400,
      corsHeaders
    );
  }

  const srcCheck = normalizeDebitBankSource(
    raw.fundAccountGroup || raw.accountGroup || raw.sourceGroup || preloadedProposal?.fundAccountGroup || 'COMPANY_BANK',
    { strict: false }
  );
  if (!srcCheck.ok) {
    return jsonResponse(
      { ok: false, error: 'INVALID_FUND_ACCOUNT_GROUP', message: 'Nguồn chi phải thuộc 4 nguồn tài khoản hợp lệ.' },
      400,
      corsHeaders
    );
  }

  const supplierCode = isOrderDisb
    ? cleanOpsDocId(raw.supplierCode !== undefined ? raw.supplierCode : (preloadedProposal?.supplierCode || ''), 48).toUpperCase()
    : '';
  const supplierName = sanitizeOpsText(
    raw.supplierName !== undefined ? raw.supplierName : (preloadedProposal?.supplierName || raw.partyName || raw.receiverName || ''),
    160
  );
  const content = sanitizeOpsText(
    raw.content !== undefined ? raw.content : (preloadedProposal?.content || raw.reason || raw.description || ''),
    500
  );
  if (!isOrderDisb && !supplierName && !content) {
    return jsonResponse(
      { ok: false, error: 'SUPPLIER_OR_CONTENT_REQUIRED', message: 'Chi nội bộ cần nhập tên nhà cung cấp hoặc nội dung chi.' },
      400,
      corsHeaders
    );
  }

  let orderFin = null;
  let orderBranch = '';
  if (isOrderDisb) {
    const [ordSnap, ordVoucherQuery] = await Promise.all([
      fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher).catch(() => null),
      fsRunQuery(
        env,
        saToken,
        OPS_COLLECTIONS.VOUCHERS_CASH,
        { fieldPath: 'orderCode', op: 'EQUAL', value: orderCode, limit: 200 },
        fetcher
      ).catch(() => ({ docs: [] }))
    ]);
    if (!ordSnap?.data) {
      return jsonResponse(
        { ok: false, error: 'ORDER_NOT_FOUND', message: `Không tìm thấy đơn hàng ${orderCode}.` },
        404,
        corsHeaders
      );
    }
    const ord = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || orderCode };
    if ((ord.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      return jsonResponse(
        { ok: false, error: 'ORDER_NOT_FOUND', message: `Đơn hàng ${orderCode} không thuộc môi trường dữ liệu hiện tại.` },
        404,
        corsHeaders
      );
    }
    if (ord.isDeleted === true || String(ord.status || '').toLowerCase() === 'cancelled') {
      return jsonResponse(
        { ok: false, error: 'ORDER_CANCELLED_OR_DELETED', message: `Đơn hàng ${orderCode} đã hủy hoặc bị xóa.` },
        409,
        corsHeaders
      );
    }
    const orderPcs = (ordVoucherQuery?.docs || [])
      .map((r) => r?.data || {})
      .filter((v) => (v.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);
    orderFin = computeOrderDisbursementFinancials(ord, {
      supplierCode,
      supplierName,
      requestedAmountVnd: amountVnd,
      existingOrderPcs: orderPcs
    });
    orderBranch = String(ord.branch || '');
  }

  const isFounderOrSuper = Boolean(actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isFounder === true || String(actor.staffRole || actor.role || '').toLowerCase() === 'founder');

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const idemKey = (!existingNo && clientRequestId)
      ? cleanOpsDocId(`dnc_submit_${targetEnv}_${clientRequestId}`, 120)
      : '';
    const idem = idemKey ? await checkAndClaimIdempotencyInTx(tx, env, idemKey) : null;
    if (idem?.alreadyExists) {
      let parsedSnap = null;
      try {
        parsedSnap = idem.record?.responseSnapshotJson ? JSON.parse(idem.record.responseSnapshotJson) : null;
      } catch (_) {}
      const replayProposal = parsedSnap?.proposal || idem.record?.proposal || null;
      if (replayProposal) {
        return {
          idempotentReplay: true,
          proposal: replayProposal,
          notification: parsedSnap?.notification || idem.record?.notification || null
        };
      }
    }

    let prev = null;
    let proposalNo = existingNo;
    if (existingNo) {
      const docName = fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, existingNo);
      const snap = (await tx.batchGet([docName])).get(docName);
      if (!snap?.exists || !snap.data) {
        throw Object.assign(new Error(`Không tìm thấy đề nghị chi ${existingNo}.`), { status: 404, code: 'PROPOSAL_NOT_FOUND' });
      }
      prev = snap.data;
      if ((prev.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
        throw Object.assign(new Error('Đề nghị chi không thuộc môi trường dữ liệu hiện tại.'), { status: 404, code: 'PROPOSAL_NOT_FOUND' });
      }
      const prevSt = String(prev.status || '').trim().toLowerCase();
      if (prevSt !== DISBURSEMENT_PROPOSAL_STATUSES.DRAFT && prevSt !== DISBURSEMENT_PROPOSAL_STATUSES.RETURNED) {
        throw Object.assign(
          new Error(`Đề nghị chi ${existingNo} đang ở trạng thái ${prevSt}, chỉ được gửi duyệt từ Nháp hoặc Bị trả lại.`),
          { status: 409, code: 'INVALID_PROPOSAL_TRANSITION' }
        );
      }
      if (!isFounderOrSuper && !isDisbursementOwner(prev, actor)) {
        throw Object.assign(
          new Error('Chỉ người tạo đề nghị hoặc Founder mới được gửi duyệt đề nghị chi này.'),
          { status: 403, code: 'PROPOSAL_SUBMIT_FORBIDDEN' }
        );
      }
    } else {
      proposalNo = await allocateCanonicalDncInTx(tx, env, targetEnv, 'DNC');
    }

    const { dueDate, dueTime, dueAtIso } = extractDisbursementDueParts(raw, prev?.dueDate || '', prev?.dueTime || '');
    const note = sanitizeOpsText(raw.note !== undefined ? raw.note : (prev?.note || ''), 500);
    const attachments = raw.attachments !== undefined
      ? normalizeDisbursementAttachments(raw.attachments)
      : (Array.isArray(prev?.attachments) ? prev.attachments : []);
    const finalSupplierCode = isOrderDisb ? (orderFin?.supplierCode || supplierCode) : '';
    const cleanOutsideSupplier = (!isOrderDisb && /^(?:chi ngoài đơn(?: hàng)?|chi ngoai don(?: hang)?)$/i.test(supplierName))
      ? 'Chi nội bộ'
      : supplierName;
    const finalSupplierName = isOrderDisb
      ? (supplierName || orderFin?.supplierName || 'Nhà cung cấp')
      : (cleanOutsideSupplier || 'Chi nội bộ');
    const insufficient = isOrderDisb ? Boolean(orderFin?.insufficientCustomerReceipt) : false;
    const customerPaidVnd = isOrderDisb ? (orderFin?.customerPaidVnd || 0) : 0;
    const customerShortfallVnd = isOrderDisb ? (orderFin?.customerShortfallVnd || 0) : 0;
    const customerReceiptWarning = insufficient
      ? `Cảnh báo: Đơn ${orderCode} mới thu ${customerPaidVnd}đ, còn thiếu ${customerShortfallVnd}đ tiền khách. Cần Founder duyệt ứng chi.`
      : '';

    const proposalDoc = {
      ...(prev || {}),
      proposalNo,
      id: proposalNo,
      recordKind: 'disbursement_proposal',
      dataEnv: targetEnv,
      disbursementKind: effectiveKind,
      orderCode,
      supplierCode: finalSupplierCode,
      supplierName: finalSupplierName,
      isManualSupplierName: !isOrderDisb,
      amountVnd,
      approvedAmountVnd: 0,
      actualPaidVnd: 0,
      remainingToPayVnd: isOrderDisb ? (orderFin?.remainingToPayVnd ?? amountVnd) : amountVnd,
      supplierTotalPayableVnd: isOrderDisb ? (orderFin?.supplierTotalPayableVnd || 0) : 0,
      supplierAlreadyPaidBeforeVnd: isOrderDisb ? (orderFin?.supplierAlreadyPaidBeforeVnd || 0) : 0,
      customerTotalReceivableVnd: isOrderDisb ? (orderFin?.customerTotalReceivableVnd || 0) : 0,
      customerPaidVnd,
      customerShortfallVnd,
      insufficientCustomerReceipt: insufficient,
      customerReceiptWarning,
      dueDate,
      dueTime,
      dueAtIso,
      fundAccountGroup: srcCheck.fundAccountGroup,
      sourceLabel: srcCheck.label,
      content,
      note,
      attachments,
      isPriority: raw.isPriority !== undefined ? Boolean(raw.isPriority) : Boolean(prev?.isPriority),
      priorityOrder: raw.priorityOrder !== undefined ? Math.max(0, Math.floor(Number(raw.priorityOrder) || 0)) : Math.max(0, Math.floor(Number(prev?.priorityOrder) || 0)),
      status: DISBURSEMENT_PROPOSAL_STATUSES.PENDING_APPROVAL,
      statusLabel: DISBURSEMENT_PROPOSAL_STATUS_LABELS.pending_approval,
      contentLocked: true,
      linkedPcVoucherNo: '',
      transferCopyText: '',
      submittedBy: String(actor.email || ''),
      submittedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
      submittedAt: nowIso,
      branch: orderBranch || String(prev?.branch || actor.branch || ''),
      isTestData: Boolean(prev?.isTestData === true),
      createdBy: prev ? String(prev.createdBy || actor.email) : String(actor.email || ''),
      createdByName: prev ? String(prev.createdByName || actor.name || actor.email) : sanitizeOpsText(actor.name || actor.email || '', 120),
      createdByStaffId: prev ? String(prev.createdByStaffId || actor.staffId || '') : (normalizeCanonicalStaffId(actor.staffId || '') || String(actor.staffId || '')),
      createdAt: prev ? String(prev.createdAt || nowIso) : nowIso,
      updatedAt: nowIso
    };

    const notifDoc = buildDisbursementNotificationDoc({
      dataEnv: targetEnv,
      type: 'disbursement_proposal_submitted',
      proposalNo,
      orderCode,
      targetStaffId: DISBURSEMENT_FOUNDER_DEFAULT_STAFF_ID,
      targetEmail: DISBURSEMENT_FOUNDER_DEFAULT_EMAIL,
      targetRole: 'founder',
      title: `Đề nghị chi mới ${proposalNo} cần duyệt`,
      message: insufficient
        ? `${proposalDoc.createdByName} gửi duyệt ${proposalNo} (${amountVnd}đ - ${finalSupplierName}). Lưu ý: đơn ${orderCode} chưa thu đủ tiền khách (thiếu ${customerShortfallVnd}đ).`
        : `${proposalDoc.createdByName} gửi duyệt ${proposalNo} (${amountVnd}đ - ${finalSupplierName}).`,
      amountVnd,
      insufficientCustomerReceipt: insufficient,
      actor,
      nowIso
    });

    tx.set(OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalNo, proposalDoc);
    tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notifDoc.notificationId, notifDoc);
    if (idem && !idem.alreadyExists) {
      idem.commitClaim({ proposalNo, proposal: proposalDoc, notification: notifDoc });
    }
    appendOpsAuditInTx(tx, {
      actor,
      action: 'submit_disbursement_proposal',
      entityType: 'disbursement_proposal',
      entityId: proposalNo,
      dataEnv: targetEnv,
      detail: {
        proposalNo,
        disbursementKind: effectiveKind,
        orderCode,
        amountVnd,
        insufficientCustomerReceipt: insufficient,
        customerPaidVnd,
        customerShortfallVnd,
        notificationId: notifDoc.notificationId
      }
    });
    return { idempotentReplay: false, proposal: proposalDoc, notification: notifDoc };
  }, { fetcher });

  if (!txResult.idempotentReplay) {
    await bumpNotifStamp(
      env,
      saToken,
      {
        dataEnv: targetEnv,
        recipientIdentities: [
          { email: DISBURSEMENT_FOUNDER_DEFAULT_EMAIL, staffId: DISBURSEMENT_FOUNDER_DEFAULT_STAFF_ID, includeFounderRole: true },
          { email: 'book.timestravel@gmail.com', includeFounderRole: true }
        ],
        includeFounderRole: true,
        eventType: 'disbursement_proposal_submitted'
      },
      fetcher
    ).catch(() => {});
  }

  return jsonResponse(deepStripForAccountingSubrole({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    proposalNo: txResult.proposal.proposalNo,
    dncNo: txResult.proposal.proposalNo,
    status: txResult.proposal.status,
    insufficientCustomerReceipt: txResult.proposal.insufficientCustomerReceipt,
    customerPaidVnd: txResult.proposal.customerPaidVnd,
    customerShortfallVnd: txResult.proposal.customerShortfallVnd,
    proposal: txResult.proposal,
    notificationId: txResult.notification?.notificationId || '',
    linkedPcVoucherNo: ''
  }, actor), 200, corsHeaders);
}

async function handleReturnDisbursementProposal(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const approveDeny = assertCanApproveDisbursement(actor, corsHeaders);
  if (approveDeny) return approveDeny;

  const proposalNo = cleanOpsDocId(
    body?.proposalNo || body?.dncNo || body?.proposalId || body?.id || '',
    48
  ).toUpperCase();
  if (!proposalNo) {
    return jsonResponse(
      { ok: false, error: 'PROPOSAL_NO_REQUIRED', message: 'Thiếu mã đề nghị chi (proposalNo).' },
      400,
      corsHeaders
    );
  }

  const returnReason = sanitizeOpsText(body?.returnReason || body?.reason || body?.note || '', 500);
  if (!returnReason) {
    return jsonResponse(
      { ok: false, error: 'RETURN_REASON_REQUIRED', message: 'Bắt buộc nhập lý do trả lại đề nghị chi.' },
      400,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalNo);
    const snap = (await tx.batchGet([docName])).get(docName);
    if (!snap?.exists || !snap.data) {
      throw Object.assign(new Error(`Không tìm thấy đề nghị chi ${proposalNo}.`), { status: 404, code: 'PROPOSAL_NOT_FOUND' });
    }
    const prev = snap.data;
    if ((prev.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      throw Object.assign(new Error('Đề nghị chi không thuộc môi trường dữ liệu hiện tại.'), { status: 404, code: 'PROPOSAL_NOT_FOUND' });
    }
    if (String(prev.linkedPcVoucherNo || '').trim()) {
      throw Object.assign(
        new Error(`Đề nghị chi ${proposalNo} đã được cấp phiếu chi ${prev.linkedPcVoucherNo}, không thể trả lại.`),
        { status: 409, code: 'DNC_ALREADY_ISSUED_PC', payload: { linkedPcVoucherNo: prev.linkedPcVoucherNo } }
      );
    }
    const prevSt = String(prev.status || '').trim().toLowerCase();
    if (prevSt !== DISBURSEMENT_PROPOSAL_STATUSES.PENDING_APPROVAL) {
      throw Object.assign(
        new Error(`Chỉ có thể trả lại đề nghị chi đang ở trạng thái Chờ duyệt (hiện tại: ${prevSt}).`),
        { status: 409, code: 'INVALID_PROPOSAL_TRANSITION' }
      );
    }

    const prevHistory = Array.isArray(prev.returnHistory) ? prev.returnHistory : [];
    const isPayrollDnc = String(prev.sourceType || '').trim().toLowerCase().startsWith('payroll_');
    const nextDoc = {
      ...prev,
      status: DISBURSEMENT_PROPOSAL_STATUSES.RETURNED,
      statusLabel: DISBURSEMENT_PROPOSAL_STATUS_LABELS.returned,
      contentLocked: isPayrollDnc ? true : false,
      returnReason,
      returnedBy: String(actor.email || ''),
      returnedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
      returnedAt: nowIso,
      returnHistory: [
        ...prevHistory,
        {
          reason: returnReason,
          returnedBy: String(actor.email || ''),
          returnedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
          returnedAt: nowIso
        }
      ],
      updatedAt: nowIso
    };

    const notifDoc = buildDisbursementNotificationDoc({
      dataEnv: targetEnv,
      type: 'disbursement_proposal_returned',
      proposalNo,
      orderCode: prev.orderCode || '',
      targetStaffId: prev.createdByStaffId || DISBURSEMENT_PAYMENT_DEFAULT_STAFF_ID,
      targetEmail: prev.createdBy || '',
      targetRole: 'accountant_payment',
      title: `Đề nghị chi ${proposalNo} bị trả lại`,
      message: `${nextDoc.returnedByName} đã trả lại đề nghị ${proposalNo}. Lý do: ${returnReason}`,
      amountVnd: prev.amountVnd || 0,
      returnReason,
      actor,
      nowIso
    });

    tx.set(OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalNo, nextDoc);
    tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notifDoc.notificationId, notifDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'return_disbursement_proposal',
      entityType: 'disbursement_proposal',
      entityId: proposalNo,
      dataEnv: targetEnv,
      detail: {
        proposalNo,
        returnReason,
        notificationId: notifDoc.notificationId
      }
    });
    return { proposal: nextDoc, notification: notifDoc };
  }, { fetcher });

  await bumpNotifStamp(
    env,
    saToken,
    {
      dataEnv: targetEnv,
      recipientIdentities: [
        { email: txResult.proposal.createdBy || '', staffId: txResult.proposal.createdByStaffId || DISBURSEMENT_PAYMENT_DEFAULT_STAFF_ID },
        { email: 'agm.timestravel@gmail.com', staffId: DISBURSEMENT_PAYMENT_DEFAULT_STAFF_ID }
      ],
      includeFounderRole: true,
      eventType: 'disbursement_proposal_returned'
    },
    fetcher
  ).catch(() => {});

  return jsonResponse({
    ok: true,
    proposalNo,
    dncNo: proposalNo,
    status: txResult.proposal.status,
    returnReason,
    proposal: txResult.proposal,
    notificationId: txResult.notification.notificationId
  }, 200, corsHeaders);
}

/**
 * Shared double-locked Transaction core for issuing EXACTLY ONE canonical PC voucher (PC0001..)
 * from a pending_approval DNC proposal — used by BOTH:
 *   - Founder / BT (`approve_disbursement_proposal`)
 *   - Lan Anh / AO (`issue_pc_from_disbursement_proposal`)
 * Guarantees 0 duplicate PCs even under simultaneous execution!
 */
async function executeDoubleLockedIssuePcForDnc({
  env,
  saToken,
  actor,
  config,
  body,
  mode, // 'founder_bt' | 'accountant_ao'
  fetcher,
  corsHeaders
}) {
  const proposalNo = cleanOpsDocId(
    body?.proposalNo || body?.dncNo || body?.proposalId || body?.id || '',
    48
  ).toUpperCase();
  if (!proposalNo) {
    return jsonResponse(
      { ok: false, error: 'PROPOSAL_NO_REQUIRED', message: 'Thiếu mã đề nghị chi (proposalNo).' },
      400,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const clientRequestId = sanitizeOpsText(body?.clientRequestId || body?.idempotencyKey || '', 120);
  const approvalNote = sanitizeOpsText(body?.approvalNote || body?.note || '', 500);
  const requestedApprovedAmount = body?.approvedAmountVnd !== undefined ? Math.round(Number(body.approvedAmountVnd) || 0) : 0;
  const nowIso = new Date().toISOString();
  const cfgPrefixPc = sanitizeCounterPrefix(config.financeLiveConfig?.voucherPrefixPc, 'PC');
  const isFounderApprove = mode === 'founder_bt';
  const issueIdemKey = cleanOpsDocId(`dnc_issue_pc_${targetEnv}_${proposalNo}`, 120);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const dncDocName = fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalNo);
    const idemDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, issueIdemKey);
    const snapMap = await tx.batchGet([dncDocName, idemDocName]);
    const dncSnap = snapMap.get(dncDocName);
    const idemSnap = snapMap.get(idemDocName);

    if (!dncSnap?.exists || !dncSnap.data) {
      throw Object.assign(new Error(`Không tìm thấy đề nghị chi ${proposalNo}.`), { status: 404, code: 'PROPOSAL_NOT_FOUND' });
    }
    const dnc = dncSnap.data;
    if ((dnc.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      throw Object.assign(new Error('Đề nghị chi không thuộc môi trường dữ liệu hiện tại.'), { status: 404, code: 'PROPOSAL_NOT_FOUND' });
    }

    // Lock #1: Idempotency doc `ops_idempotency/dnc_issue_pc_{env}_{dncNo}`
    if (idemSnap?.exists && idemSnap.data) {
      const existingPcNo = String(idemSnap.data.linkedPcVoucherNo || idemSnap.data.voucherNo || dnc.linkedPcVoucherNo || '').trim().toUpperCase();
      if (clientRequestId && String(idemSnap.data.clientRequestId || '') === clientRequestId) {
        return {
          idempotentReplay: true,
          proposalNo,
          voucherNo: existingPcNo,
          proposal: dnc,
          voucher: idemSnap.data.voucher || null,
          notificationId: String(idemSnap.data.notificationId || '')
        };
      }
      throw Object.assign(
        new Error(`Đề nghị chi ${proposalNo} đã được cấp phiếu chi ${existingPcNo || 'PC'} trước đó (chống cấp trùng).`),
        {
          status: 409,
          code: 'DNC_ALREADY_ISSUED_PC',
          payload: { proposalNo, linkedPcVoucherNo: existingPcNo }
        }
      );
    }

    // Lock #2: `dnc.status === 'pending_approval' && !dnc.linkedPcVoucherNo`
    const existingLinkedPc = String(dnc.linkedPcVoucherNo || '').trim().toUpperCase();
    if (existingLinkedPc) {
      throw Object.assign(
        new Error(`Đề nghị chi ${proposalNo} đã gắn phiếu chi ${existingLinkedPc}, không thể cấp mã PC thứ 2.`),
        {
          status: 409,
          code: 'DNC_ALREADY_ISSUED_PC',
          payload: { proposalNo, linkedPcVoucherNo: existingLinkedPc }
        }
      );
    }

    const prevStatus = String(dnc.status || '').trim().toLowerCase();
    if (prevStatus !== DISBURSEMENT_PROPOSAL_STATUSES.PENDING_APPROVAL) {
      throw Object.assign(
        new Error(`Đề nghị chi ${proposalNo} đang ở trạng thái ${prevStatus}, chỉ có thể duyệt / lập PC khi đang Chờ duyệt.`),
        { status: 409, code: 'INVALID_PROPOSAL_TRANSITION' }
      );
    }

    // When customer hasn't paid enough, ONLY Founder / BT can approve advance disbursement
    if (dnc.insufficientCustomerReceipt === true && !canApproveDisbursementActor(actor)) {
      throw Object.assign(
        new Error(`Đề nghị chi ${proposalNo} thuộc đơn chưa thu đủ tiền khách; bắt buộc Founder hoặc người có quyền Duyệt chi (BT) duyệt ứng chi.`),
        { status: 403, code: 'INSUFFICIENT_RECEIPT_REQUIRES_BT_APPROVAL' }
      );
    }

    const approvedAmountVnd = requestedApprovedAmount > 0
      ? requestedApprovedAmount
      : Math.max(0, Math.round(Number(dnc.amountVnd ?? dnc.amount) || 0));
    if (approvedAmountVnd <= 0) {
      throw Object.assign(new Error('Số tiền duyệt chi phải lớn hơn 0.'), { status: 400, code: 'INVALID_AMOUNT' });
    }

    const srcCheck = normalizeDebitBankSource(dnc.fundAccountGroup || 'COMPANY_BANK', { strict: false });
    const fundAccountGroup = srcCheck.ok ? srcCheck.fundAccountGroup : 'COMPANY_BANK';
    const isOrderDisb = dnc.disbursementKind === DISBURSEMENT_KINDS.ORDER || Boolean(dnc.orderCode);
    const dncSourceType = String(dnc.sourceType || '').trim();
    const isPayrollDnc = dncSourceType.toLowerCase().startsWith('payroll_');
    const payrollPcFields = isPayrollDnc ? {
      sourceType: dncSourceType,
      payrollRunId: String(dnc.payrollRunId || ''),
      payrollVersion: dnc.payrollVersion !== undefined && dnc.payrollVersion !== null ? Number(dnc.payrollVersion) : 1,
      payrollObligationId: String(dnc.payrollObligationId || dnc.obligationId || ''),
      obligationKey: String(dnc.obligationKey || ''),
      obligationType: String(dnc.obligationType || ''),
      costCenterOffice: String(dnc.costCenterOffice || ''),
      ym: String(dnc.ym || ''),
      staffId: String(dnc.staffId || ''),
      staffName: String(dnc.staffName || ''),
      opexGroup: OPEX_GROUPS.SALARY,
      reconcileCategory30: 'LUONG_BAO_HIEM'
    } : {};

    // Allocate EXACTLY ONE canonical PC code via shared atomic counter (`PC0001..`, padWidth: 4, never resets yearly)
    const [pcNo] = await allocateCanonicalPcBatchInTx(tx, env, targetEnv, cfgPrefixPc, 1);
    const transferCopyText = formatDisbursementTransferCopyText(pcNo, dnc.orderCode || '');

    const pcVoucherDoc = {
      voucherNo: pcNo,
      voucherType: VOUCHER_TYPES.PAYMENT,
      voucherScope: isOrderDisb ? VOUCHER_SCOPES.ORDER_PAYMENT : VOUCHER_SCOPES.OPERATING_EXPENSE,
      businessCategory: isOrderDisb
        ? BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT
        : (isPayrollDnc ? BUSINESS_CATEGORIES.OPEX_SALARY : BUSINESS_CATEGORIES.OPEX_OTHER),
      ...payrollPcFields,
      accountGroup: srcCheck.accountGroup || fundAccountGroup,
      fundAccountGroup,
      sourceLabel: srcCheck.label || dnc.sourceLabel || 'TK Công ty',
      accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
      createsBankCashflow: true,
      createsBankStatement: true,
      dataEnv: targetEnv,
      orderCode: String(dnc.orderCode || '').trim().toUpperCase(),
      isOutsideOrderVoucher: !isOrderDisb,
      disbursementKind: isOrderDisb ? DISBURSEMENT_KINDS.ORDER : DISBURSEMENT_KINDS.OUTSIDE_ORDER,
      linkedDncNo: proposalNo,
      proposalNo,
      proposalCreatedBy: String(dnc.createdBy || ''),
      proposalCreatedByName: String(dnc.createdByName || ''),
      proposalCreatedByStaffId: String(dnc.createdByStaffId || ''),
      supplierCode: String(dnc.supplierCode || '').trim().toUpperCase(),
      supplierName: (!isOrderDisb && /^(?:chi ngoài đơn(?: hàng)?|chi ngoai don(?: hang)?)$/i.test(String(dnc.supplierName || '').trim()))
        ? 'Chi nội bộ'
        : String(dnc.supplierName || (!isOrderDisb ? 'Chi nội bộ' : '')),
      partyName: (!isOrderDisb && /^(?:chi ngoài đơn(?: hàng)?|chi ngoai don(?: hang)?)$/i.test(String(dnc.supplierName || '').trim()))
        ? 'Chi nội bộ'
        : String(dnc.supplierName || (!isOrderDisb ? 'Chi nội bộ' : '')),
      recipientName: (!isOrderDisb && /^(?:chi ngoài đơn(?: hàng)?|chi ngoai don(?: hang)?)$/i.test(String(dnc.supplierName || '').trim()))
        ? 'Chi nội bộ'
        : String(dnc.supplierName || (!isOrderDisb ? 'Chi nội bộ' : '')),
      receiverName: (!isOrderDisb && /^(?:chi ngoài đơn(?: hàng)?|chi ngoai don(?: hang)?)$/i.test(String(dnc.supplierName || '').trim()))
        ? 'Chi nội bộ'
        : String(dnc.supplierName || (!isOrderDisb ? 'Chi nội bộ' : '')),
      payerName: '',
      amount: approvedAmountVnd,
      signedAmount: -approvedAmountVnd,
      approvedAmountVnd,
      actualPaidVnd: 0,
      remainingToPayVnd: approvedAmountVnd,
      reason: (!isOrderDisb && /^(?:chi ngoài đơn(?: hàng)?|chi ngoai don(?: hang)?)$/i.test(String(dnc.content || '').trim()))
        ? 'Chi nội bộ'
        : String(dnc.content || (isOrderDisb ? `Chi thanh toán NCC đơn ${dnc.orderCode}` : 'Chi nội bộ')),
      note: String(dnc.note || ''),
      attachments: Array.isArray(dnc.attachments) ? dnc.attachments : [],
      dueDate: String(dnc.dueDate || ''),
      dueTime: String(dnc.dueTime || ''),
      paymentMethod: fundAccountGroup === 'OTHER_SOURCE' ? 'cash' : 'bank_transfer',
      voucherDate: nowIso.slice(0, 10),
      statementDate: '',
      statementDateLabel: OUTSIDE_VOUCHER_STATUS_LABELS.waiting_statement,
      status: DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER,
      statusLabel: DISBURSEMENT_PROPOSAL_STATUS_LABELS.approved_pending_transfer,
      approvalStatus: OUTSIDE_PC_APPROVAL_STATUSES.APPROVED_WAITING_PAYMENT,
      approvalStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS.approved_waiting_payment,
      disbursementStatus: DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER,
      disbursementStatusLabel: DISBURSEMENT_PROPOSAL_STATUS_LABELS.approved_pending_transfer,
      waitingBankStatement: true,
      appliedToOrderCash: false,
      actualPaidUpdated: false,
      isReconciled: false,
      reconcileStatus: 'pending',
      isPaid: false,
      paymentStatus: 'unpaid',
      isVerified: false,
      verificationStatus: 'pending',
      exportablePdf: true,
      transferCopyText,
      insufficientCustomerReceipt: dnc.insufficientCustomerReceipt === true,
      advanceApprovedByFounder: Boolean(dnc.insufficientCustomerReceipt === true && canApproveDisbursementActor(actor)),
      approvedBy: isFounderApprove ? String(actor.email || '') : String(dnc.approvedBy || ''),
      approvedByName: isFounderApprove ? sanitizeOpsText(actor.name || actor.email || '', 120) : String(dnc.approvedByName || ''),
      approvedAt: isFounderApprove ? nowIso : String(dnc.approvedAt || ''),
      approvalNote,
      issuedBy: String(actor.email || ''),
      issuedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
      issuedByStaffId: normalizeCanonicalStaffId(actor.staffId || '') || String(actor.staffId || ''),
      issuedByRole: mode,
      issuedAt: nowIso,
      visibleToFounder: true,
      branch: String(dnc.branch || actor.branch || ''),
      isTestData: dnc.isTestData === true,
      createdBy: String(actor.email || ''),
      createdByName: sanitizeOpsText(actor.name || actor.email || '', 120),
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const nextDncDoc = {
      ...dnc,
      status: DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER,
      statusLabel: DISBURSEMENT_PROPOSAL_STATUS_LABELS.approved_pending_transfer,
      contentLocked: true,
      linkedPcVoucherNo: pcNo,
      transferCopyText,
      approvedAmountVnd,
      actualPaidVnd: 0,
      remainingToPayVnd: approvedAmountVnd,
      waitingBankStatement: true,
      advanceApprovedByFounder: Boolean(dnc.insufficientCustomerReceipt === true && canApproveDisbursementActor(actor)),
      approvedBy: isFounderApprove ? String(actor.email || '') : String(dnc.approvedBy || ''),
      approvedByName: isFounderApprove ? sanitizeOpsText(actor.name || actor.email || '', 120) : String(dnc.approvedByName || ''),
      approvedAt: isFounderApprove ? nowIso : String(dnc.approvedAt || ''),
      approvalNote,
      issuedBy: String(actor.email || ''),
      issuedByName: sanitizeOpsText(actor.name || actor.email || '', 120),
      issuedByStaffId: normalizeCanonicalStaffId(actor.staffId || '') || String(actor.staffId || ''),
      issuedByRole: mode,
      issuedAt: nowIso,
      resolvedPendingFounderApproval: !isFounderApprove,
      visibleToFounder: true,
      updatedAt: nowIso
    };

    const notifDoc = buildDisbursementNotificationDoc({
      dataEnv: targetEnv,
      type: isFounderApprove ? 'disbursement_proposal_approved' : 'disbursement_pc_issued',
      proposalNo,
      voucherNo: pcNo,
      orderCode: dnc.orderCode || '',
      targetStaffId: dnc.createdByStaffId || DISBURSEMENT_PAYMENT_DEFAULT_STAFF_ID,
      targetEmail: dnc.createdBy || '',
      targetRole: 'accountant_payment',
      title: isFounderApprove
        ? `Đề nghị ${proposalNo} đã duyệt - Mã phiếu ${pcNo}`
        : `Đã lập phiếu chi ${pcNo} từ đề nghị ${proposalNo}`,
      message: isFounderApprove
        ? `${nextDncDoc.approvedByName} đã duyệt ${proposalNo} (${approvedAmountVnd}đ). Nội dung CK: ${transferCopyText}.`
        : `${nextDncDoc.issuedByName} đã lập phiếu chi ${pcNo} (${approvedAmountVnd}đ) từ ${proposalNo}. Nội dung CK: ${transferCopyText}.`,
      amountVnd: approvedAmountVnd,
      transferCopyText,
      actor,
      nowIso
    });

    tx.set(OPS_COLLECTIONS.IDEMPOTENCY, issueIdemKey, {
      idempotencyKey: issueIdemKey,
      action: isFounderApprove ? 'approve_disbursement_proposal' : 'issue_pc_from_disbursement_proposal',
      dataEnv: targetEnv,
      proposalNo,
      voucherNo: pcNo,
      linkedPcVoucherNo: pcNo,
      issuedBy: String(actor.email || ''),
      issuedByRole: mode,
      clientRequestId,
      notificationId: notifDoc.notificationId,
      voucher: pcVoucherDoc,
      createdAt: nowIso
    });
    tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, pcNo, pcVoucherDoc);
    tx.set(OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, proposalNo, nextDncDoc);
    tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notifDoc.notificationId, notifDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: isFounderApprove ? 'approve_disbursement_proposal' : 'issue_pc_from_disbursement_proposal',
      entityType: 'disbursement_proposal',
      entityId: proposalNo,
      dataEnv: targetEnv,
      detail: {
        proposalNo,
        voucherNo: pcNo,
        approvedAmountVnd,
        fundAccountGroup,
        transferCopyText,
        issuedByRole: mode,
        waitingBankStatement: true,
        status: DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER,
        insufficientCustomerReceipt: dnc.insufficientCustomerReceipt === true,
        notificationId: notifDoc.notificationId
      }
    });

    return {
      idempotentReplay: false,
      proposalNo,
      voucherNo: pcNo,
      transferCopyText,
      proposal: nextDncDoc,
      voucher: pcVoucherDoc,
      notificationId: notifDoc.notificationId
    };
  }, { fetcher });

  if (!txResult.idempotentReplay) {
    await bumpNotifStamp(
      env,
      saToken,
      {
        dataEnv: targetEnv,
        recipientIdentities: [
          { email: txResult.proposal?.createdBy || '', staffId: txResult.proposal?.createdByStaffId || DISBURSEMENT_PAYMENT_DEFAULT_STAFF_ID },
          { email: 'agm.timestravel@gmail.com', staffId: DISBURSEMENT_PAYMENT_DEFAULT_STAFF_ID }
        ],
        includeFounderRole: true,
        eventType: isFounderApprove ? 'disbursement_proposal_approved' : 'disbursement_pc_issued'
      },
      fetcher
    ).catch(() => {});
  }

  return jsonResponse({
    ok: true,
    idempotentReplay: Boolean(txResult.idempotentReplay),
    proposalNo: txResult.proposalNo,
    dncNo: txResult.proposalNo,
    voucherNo: txResult.voucherNo,
    pcVoucherNo: txResult.voucherNo,
    linkedPcVoucherNo: txResult.voucherNo,
    transferCopyText: txResult.transferCopyText || txResult.proposal?.transferCopyText || '',
    status: txResult.proposal?.status || DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER,
    waitingBankStatement: true,
    paidRecorded: false,
    proposal: txResult.proposal,
    voucher: txResult.voucher,
    notificationId: txResult.notificationId || ''
  }, 200, corsHeaders);
}

/**
 * v6.11.65 (Hạng mục 12): Tracking-only checkbox "Đã gửi ủy nhiệm chi" on an approved PC voucher.
 * Allowed actors: KTTT (NV007 / accountant_payment), Founder, KTTH (NV005 / accountant_general).
 * STRICT INVARIANT: ONLY writes `uncSent`, `uncSentAt`, `uncSentBy`, `uncSentByName`.
 * NEVER changes `status` to 'paid'/'confirmed', NEVER mutates `actualPaid`, NEVER writes ledger!
 */
function canActorTogglePcUncSent(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX && actor.isSuperAdmin !== true && actor.isFounderViewer !== true) {
    return false;
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || role === 'founder'
    || subrole === ACCOUNTING_SUBROLES.PAYMENT
    || subrole === ACCOUNTING_SUBROLES.GENERAL
    || actor.isPaymentAccountant === true
    || actor.isGeneralAccountant === true
    || actor.isAccountant === true
    || actor.canApproveDisbursement === true
    || actor.canCreateDisbursementProposal === true
    || actor.canManagePaymentUnc === true
    || actor.canExecutePayment === true
    || perms.col_BL === true
    || perms.col_BY === true
    || perms.col_BT === true
    || perms.col_AO === true
  );
}

async function handleTogglePcUncSent(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const roDeny = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roDeny) return roDeny;
  if (!canActorTogglePcUncSent(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'PC_UNC_TOGGLE_FORBIDDEN',
        message: 'Chỉ Kế toán thanh toán, Kế toán tổng hợp hoặc Founder mới được cập nhật trạng thái theo dõi Đã gửi ủy nhiệm chi.'
      },
      403,
      corsHeaders
    );
  }

  const voucherNoInput = cleanOpsDocId(
    body?.voucherNo || body?.pcVoucherNo || body?.voucherId || body?.id || '',
    64
  ).toUpperCase();
  const proposalNoInput = cleanOpsDocId(
    body?.proposalNo || body?.dncNo || body?.proposalId || '',
    64
  ).toUpperCase();
  if (!voucherNoInput && !proposalNoInput) {
    return jsonResponse(
      { ok: false, error: 'VOUCHER_OR_PROPOSAL_REQUIRED', message: 'Thiếu mã phiếu chi (voucherNo) hoặc mã đề nghị (proposalNo).' },
      400,
      corsHeaders
    );
  }

  const explicitUncSent = typeof body?.uncSent === 'boolean' ? body.uncSent : null;
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    let resolvedVoucherNo = voucherNoInput;
    let resolvedProposalNo = proposalNoInput;

    const initialReads = [];
    if (resolvedVoucherNo) initialReads.push(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, resolvedVoucherNo));
    if (resolvedProposalNo) initialReads.push(fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, resolvedProposalNo));
    const snapMap = await tx.batchGet(initialReads);

    let vSnap = resolvedVoucherNo ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, resolvedVoucherNo)) : null;
    let pSnap = resolvedProposalNo ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, resolvedProposalNo)) : null;

    // Auto-resolve linked counterpart if only one side was passed
    const extraReads = [];
    if (vSnap?.exists && vSnap.data && !resolvedProposalNo) {
      const linkedDnc = cleanOpsDocId(vSnap.data.linkedDncNo || vSnap.data.proposalNo || '', 64).toUpperCase();
      if (linkedDnc) {
        resolvedProposalNo = linkedDnc;
        extraReads.push(fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, linkedDnc));
      }
    }
    if (pSnap?.exists && pSnap.data && !resolvedVoucherNo) {
      const linkedPc = cleanOpsDocId(pSnap.data.linkedPcVoucherNo || pSnap.data.voucherNo || '', 64).toUpperCase();
      if (linkedPc) {
        resolvedVoucherNo = linkedPc;
        extraReads.push(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, linkedPc));
      }
    }
    if (extraReads.length > 0) {
      const extraMap = await tx.batchGet(extraReads);
      if (resolvedVoucherNo && !vSnap) {
        vSnap = extraMap.get(fsDocName(env, OPS_COLLECTIONS.VOUCHERS_CASH, resolvedVoucherNo));
      }
      if (resolvedProposalNo && !pSnap) {
        pSnap = extraMap.get(fsDocName(env, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, resolvedProposalNo));
      }
    }

    const vPrev = vSnap?.exists && vSnap.data ? vSnap.data : null;
    const pPrev = pSnap?.exists && pSnap.data ? pSnap.data : null;
    if (!vPrev && !pPrev) {
      throw Object.assign(
        new Error(`Không tìm thấy phiếu chi ${resolvedVoucherNo || resolvedProposalNo}.`),
        { status: 404, code: 'VOUCHER_NOT_FOUND' }
      );
    }

    const envCheckDoc = vPrev || pPrev;
    if ((envCheckDoc.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
      throw Object.assign(
        new Error('Phiếu chi không thuộc môi trường dữ liệu hiện tại.'),
        { status: 404, code: 'VOUCHER_NOT_FOUND' }
      );
    }
    if (vPrev && normalizeVoucherType(vPrev.voucherType) !== VOUCHER_TYPES.PAYMENT) {
      throw Object.assign(
        new Error(`Chứng từ ${resolvedVoucherNo} không phải Phiếu chi (PC).`),
        { status: 400, code: 'NOT_PAYMENT_VOUCHER' }
      );
    }
    const vStatus = String(vPrev?.status || '').trim().toLowerCase();
    const pStatus = String(pPrev?.status || '').trim().toLowerCase();
    const vDisb = String(vPrev?.disbursementStatus || '').trim().toLowerCase();
    if (vStatus === 'voided' || pStatus === 'voided' || pStatus === 'cancelled') {
      throw Object.assign(
        new Error(`Phiếu chi ${resolvedVoucherNo || resolvedProposalNo} đã bị hủy.`),
        { status: 409, code: 'VOUCHER_VOIDED' }
      );
    }
    if (vStatus === 'paid' || pStatus === 'paid' || vDisb === OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID) {
      throw Object.assign(
        new Error(`Phiếu chi ${resolvedVoucherNo || resolvedProposalNo} đã khớp sao kê Đã chi.`),
        { status: 409, code: 'PC_ALREADY_PAID' }
      );
    }

    const currentUncSent = Boolean(vPrev?.uncSent === true || pPrev?.uncSent === true);
    const nextUncSent = explicitUncSent !== null ? explicitUncSent : !currentUncSent;
    const trackingPatch = {
      uncSent: nextUncSent,
      uncSentAt: nextUncSent ? nowIso : '',
      uncSentBy: nextUncSent ? String(actor.email || '') : '',
      uncSentByName: nextUncSent ? sanitizeOpsText(actor.name || actor.email || '', 120) : '',
      updatedAt: nowIso
    };

    // STRICT INVARIANT: Do NOT touch status, disbursementStatus, waitingReconcile,
    // transferredWaitingStatement, actualPaid, actualPaidVnd, appliedToOrderCash, orders, or ledger!
    let nextVoucher = null;
    if (vPrev && resolvedVoucherNo) {
      nextVoucher = { ...vPrev, ...trackingPatch };
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, resolvedVoucherNo, nextVoucher);
    }
    let nextProposal = null;
    if (pPrev && resolvedProposalNo) {
      nextProposal = { ...pPrev, ...trackingPatch };
      tx.set(OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, resolvedProposalNo, nextProposal);
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'toggle_pc_unc_sent',
      entityType: resolvedVoucherNo ? 'voucher' : 'disbursement_proposal',
      entityId: resolvedVoucherNo || resolvedProposalNo,
      dataEnv: targetEnv,
      detail: {
        voucherNo: resolvedVoucherNo,
        proposalNo: resolvedProposalNo,
        uncSent: nextUncSent,
        uncSentAt: trackingPatch.uncSentAt,
        trackingOnly: true,
        statusUnchanged: String((nextVoucher || nextProposal)?.status || ''),
        actualPaidUpdated: false,
        ledgerWritten: false
      }
    });

    return {
      voucherNo: resolvedVoucherNo,
      proposalNo: resolvedProposalNo,
      uncSent: nextUncSent,
      uncSentAt: trackingPatch.uncSentAt,
      uncSentBy: trackingPatch.uncSentBy,
      uncSentByName: trackingPatch.uncSentByName,
      status: String((nextVoucher || nextProposal)?.status || ''),
      voucher: nextVoucher,
      proposal: nextProposal
    };
  }, { fetcher });

  return jsonResponse(deepStripForAccountingSubrole({
    ok: true,
    ...txOut,
    trackingOnly: true,
    actualPaidUpdated: false,
    ledgerWritten: false
  }, actor), 200, corsHeaders);
}

async function handleApproveDisbursementProposal(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const approveDeny = assertCanApproveDisbursement(actor, corsHeaders);
  if (approveDeny) return approveDeny;
  return executeDoubleLockedIssuePcForDnc({
    env,
    saToken,
    actor,
    config,
    body,
    mode: 'founder_bt',
    fetcher,
    corsHeaders
  });
}

async function handleIssuePcFromDisbursementProposal(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const issueDeny = assertCanIssuePaymentVoucher(actor, corsHeaders);
  if (issueDeny) return issueDeny;
  return executeDoubleLockedIssuePcForDnc({
    env,
    saToken,
    actor,
    config,
    body,
    mode: 'accountant_ao',
    fetcher,
    corsHeaders
  });
}

function normalizeIdArray(raw, { uppercase = false, maxItems = 50, maxLen = 96 } = {}) {
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' && raw.trim() ? raw.split(/[,;\s\n\r]+/) : []);
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const cleaned = cleanOpsDocId(String(item || '').trim(), maxLen);
    const finalId = uppercase ? cleaned.toUpperCase() : cleaned;
    if (finalId && !seen.has(finalId)) {
      seen.add(finalId);
      out.push(finalId);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

/**
 * v6.11.46 (Thẻ 32 — M05): Explicit `isTestData` flag toggle by real Founder/SuperAdmin ONLY.
 * - Hard-blocked 403 outside real Founder/SuperAdmin (NEVER Pilot Read-Only or Persona).
 * - Single atomic Firestore Transaction updating targeted orders/vouchers/bankTxs/allocations/proposals/ledger
 *   AND recomputing `qrPaidPoints`/`qrPaidOrdersCount` vs `testQrPaidPoints`/`testQrPaidOrdersCount` on
 *   `ops_sales_points_summary`.
 * - ZERO history deletion (`deletedCount: 0`); full audit trail written to `ops_audit_logs`.
 */
async function handleSetTestDataFlag(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const founderDeny = assertCanManageTestDataFlag(actor, corsHeaders);
  if (founderDeny) return founderDeny;

  if (typeof body?.isTestData !== 'boolean') {
    return jsonResponse(
      { ok: false, error: 'INVALID_TEST_DATA_FLAG', message: 'Trường isTestData phải là boolean (true hoặc false).' },
      400,
      corsHeaders
    );
  }
  const nextFlag = body.isTestData;
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const cascadeByOrder = body?.cascadeByOrder !== false;
  const reason = sanitizeOpsText(body?.reason || body?.note || '', 400);
  const nowIso = new Date().toISOString();

  const orderCodes = normalizeIdArray(body?.orderCodes, { uppercase: true, maxItems: 30, maxLen: 48 });
  const explicitVoucherIds = normalizeIdArray(body?.voucherIds ?? body?.voucherNos, { uppercase: true, maxItems: 50, maxLen: 64 });
  const explicitBankTxIds = normalizeIdArray(body?.bankTxIds, { uppercase: false, maxItems: 50, maxLen: 96 });
  const explicitAllocationIds = normalizeIdArray(body?.allocationIds, { uppercase: false, maxItems: 50, maxLen: 120 });
  const explicitProposalNos = normalizeIdArray(body?.proposalNos, { uppercase: true, maxItems: 50, maxLen: 48 });
  const explicitLedgerIds = normalizeIdArray(body?.ledgerIds, { uppercase: false, maxItems: 50, maxLen: 120 });

  // Support shorthand UI payload `{ targetType: 'order' | 'voucher' | 'bundle' | 'proposal' | 'bank_tx', ids: [...] }`
  const rawShorthandIds = normalizeIdArray(body?.ids, { uppercase: false, maxItems: 50, maxLen: 96 });
  const targetTypeNorm = String(body?.targetType || '').trim().toLowerCase();
  const pushUnique = (arr, val) => { if (val && !arr.includes(val)) arr.push(val); };
  for (const rawId of rawShorthandIds) {
    const up = rawId.toUpperCase();
    if (targetTypeNorm === 'order') {
      pushUnique(orderCodes, up);
    } else if (targetTypeNorm === 'voucher') {
      pushUnique(explicitVoucherIds, up);
    } else if (targetTypeNorm === 'proposal') {
      pushUnique(explicitProposalNos, up);
    } else if (targetTypeNorm === 'bank_tx' || targetTypeNorm === 'banktx') {
      pushUnique(explicitBankTxIds, rawId);
    } else {
      // 'bundle' or unspecified: classify by canonical prefix
      if (/^TIMESBK/i.test(up)) {
        pushUnique(orderCodes, up);
      } else if (/^DNC\d+/i.test(up)) {
        pushUnique(explicitProposalNos, up);
      } else if (/^(PT|PC|PTC|CQ|GD)\d+/i.test(up)) {
        pushUnique(explicitVoucherIds, up);
      } else if (/^(TX|BANK|FT|MBB)/i.test(up)) {
        pushUnique(explicitBankTxIds, rawId);
      } else {
        pushUnique(orderCodes, up);
        pushUnique(explicitVoucherIds, up);
      }
    }
  }

  if (
    !orderCodes.length
    && !explicitVoucherIds.length
    && !explicitBankTxIds.length
    && !explicitAllocationIds.length
    && !explicitProposalNos.length
    && !explicitLedgerIds.length
  ) {
    return jsonResponse(
      {
        ok: false,
        error: 'TARGET_IDS_REQUIRED',
        message: 'Cần cung cấp ít nhất một ID trong orderCodes, voucherIds, bankTxIds, allocationIds, proposalNos hoặc ledgerIds.'
      },
      400,
      corsHeaders
    );
  }

  const voucherIdSet = new Set(explicitVoucherIds);
  const bankTxIdSet = new Set(explicitBankTxIds);
  const allocationIdSet = new Set(explicitAllocationIds);
  const proposalNoSet = new Set(explicitProposalNos);
  const ledgerIdSet = new Set(explicitLedgerIds);
  const touchedStaffIdSet = new Set();

  // Pre-Tx Discovery (single-field fsRunQuery -> 0 composite indexes, automatic bounded fallback in tests)
  const discoveryPromises = [];
  if (orderCodes.length > 0 && cascadeByOrder) {
    discoveryPromises.push(
      fsRunQuery(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, { fieldPath: 'orderCode', op: 'IN', values: orderCodes, limit: 200 }, fetcher)
        .then((res) => ({ kind: 'vouchers', docs: res?.docs || [] }))
        .catch(() => ({ kind: 'vouchers', docs: [] }))
    );
    discoveryPromises.push(
      fsRunQuery(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, { fieldPath: 'orderCode', op: 'IN', values: orderCodes, limit: 200 }, fetcher)
        .then((res) => ({ kind: 'bankTxs', docs: res?.docs || [] }))
        .catch(() => ({ kind: 'bankTxs', docs: [] }))
    );
    discoveryPromises.push(
      fsRunQuery(env, saToken, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, { fieldPath: 'orderCode', op: 'IN', values: orderCodes, limit: 200 }, fetcher)
        .then((res) => ({ kind: 'allocations', docs: res?.docs || [] }))
        .catch(() => ({ kind: 'allocations', docs: [] }))
    );
    discoveryPromises.push(
      fsRunQuery(env, saToken, OPS_COLLECTIONS.SALES_POINTS_LEDGER, { fieldPath: 'orderCode', op: 'IN', values: orderCodes, limit: 200 }, fetcher)
        .then((res) => ({ kind: 'ledger', docs: res?.docs || [] }))
        .catch(() => ({ kind: 'ledger', docs: [] }))
    );
    discoveryPromises.push(
      fsRunQuery(env, saToken, OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, { fieldPath: 'orderCode', op: 'IN', values: orderCodes, limit: 200 }, fetcher)
        .then((res) => ({ kind: 'proposals', docs: res?.docs || [] }))
        .catch(() => ({ kind: 'proposals', docs: [] }))
    );
  }
  if (explicitVoucherIds.length > 0) {
    discoveryPromises.push(
      fsRunQuery(env, saToken, OPS_COLLECTIONS.SALES_POINTS_LEDGER, { fieldPath: 'voucherNo', op: 'IN', values: explicitVoucherIds.slice(0, 30), limit: 200 }, fetcher)
        .then((res) => ({ kind: 'ledger', docs: res?.docs || [] }))
        .catch(() => ({ kind: 'ledger', docs: [] }))
    );
  }

  const discoveryResults = discoveryPromises.length ? await Promise.all(discoveryPromises) : [];
  for (const res of discoveryResults) {
    for (const row of (res.docs || [])) {
      const d = row?.data || {};
      if (d.dataEnv && (d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      const docId = String(row.id || '').trim();
      if (!docId) continue;
      if (res.kind === 'vouchers') voucherIdSet.add(docId);
      else if (res.kind === 'bankTxs') bankTxIdSet.add(docId);
      else if (res.kind === 'allocations') allocationIdSet.add(docId);
      else if (res.kind === 'proposals') proposalNoSet.add(docId);
      else if (res.kind === 'ledger') {
        ledgerIdSet.add(docId);
        const sid = normalizeCanonicalStaffId(d.staffId || '') || String(d.staffId || '').trim().toUpperCase();
        if (sid) touchedStaffIdSet.add(sid);
      }
    }
  }

  // Also capture staffIds from any explicitly passed ledgerIds
  if (explicitLedgerIds.length > 0) {
    const expLedgerNames = explicitLedgerIds.map((id) => fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_LEDGER, id));
    const expLedgerMap = await fsBatchGetDocs(env, saToken, expLedgerNames, null, fetcher).catch(() => new Map());
    for (const snap of expLedgerMap.values()) {
      const sid = normalizeCanonicalStaffId(snap?.data?.staffId || '') || String(snap?.data?.staffId || '').trim().toUpperCase();
      if (sid) touchedStaffIdSet.add(sid);
    }
  }

  // Load ALL sales points ledger rows for affected staffIds so summary recomputation is 100% exact & drift-free
  const allLedgerByStaff = new Map();
  const touchedStaffIds = Array.from(touchedStaffIdSet);
  if (touchedStaffIds.length > 0) {
    const staffLedgerQuery = await fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.SALES_POINTS_LEDGER,
      { fieldPath: 'staffId', op: 'IN', values: touchedStaffIds.slice(0, 30), limit: 1000 },
      fetcher
    ).catch(() => ({ docs: [] }));
    for (const row of (staffLedgerQuery?.docs || [])) {
      const d = row?.data || {};
      if (d.dataEnv && (d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      const sid = normalizeCanonicalStaffId(d.staffId || '') || String(d.staffId || '').trim().toUpperCase();
      if (!sid) continue;
      if (!allLedgerByStaff.has(sid)) allLedgerByStaff.set(sid, new Map());
      allLedgerByStaff.get(sid).set(String(row.id || d.entryId || ''), { id: String(row.id || d.entryId || ''), ...d });
    }
  }

  const targetBuckets = [
    { collection: OPS_COLLECTIONS.ORDERS, key: 'orders', ids: orderCodes },
    { collection: OPS_COLLECTIONS.VOUCHERS_CASH, key: 'vouchers', ids: Array.from(voucherIdSet) },
    { collection: OPS_COLLECTIONS.BANK_TRANSACTIONS, key: 'bankTxs', ids: Array.from(bankTxIdSet) },
    { collection: OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, key: 'allocations', ids: Array.from(allocationIdSet) },
    { collection: OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, key: 'proposals', ids: Array.from(proposalNoSet) },
    { collection: OPS_COLLECTIONS.SALES_POINTS_LEDGER, key: 'salesPointsLedger', ids: Array.from(ledgerIdSet) }
  ];

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docNamesToRead = [];
    for (const b of targetBuckets) {
      for (const id of b.ids) {
        docNamesToRead.push(fsDocName(env, b.collection, id));
      }
    }
    for (const sid of touchedStaffIds) {
      docNamesToRead.push(fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_SUMMARY, sid));
    }

    const uniqueNames = Array.from(new Set(docNamesToRead));
    const snapMap = new Map();
    for (let i = 0; i < uniqueNames.length; i += 100) {
      const part = await tx.batchGet(uniqueNames.slice(i, i + 100));
      for (const [k, v] of part.entries()) snapMap.set(k, v);
    }

    const updatedCounts = {
      orders: 0,
      vouchers: 0,
      bankTxs: 0,
      allocations: 0,
      proposals: 0,
      salesPointsLedger: 0,
      salesPointsSummary: 0
    };
    const updatedIds = {
      orders: [],
      vouchers: [],
      bankTxs: [],
      allocations: [],
      proposals: [],
      salesPointsLedger: [],
      salesPointsSummary: []
    };
    const changes = [];
    const updatedLedgerById = new Map();
    const extraStaffIdsInTx = new Set(touchedStaffIds);

    for (const b of targetBuckets) {
      for (const id of b.ids) {
        const docName = fsDocName(env, b.collection, id);
        const snap = snapMap.get(docName);
        if (!snap?.exists || !snap.data) continue;
        const prev = snap.data;
        if (prev.dataEnv && (prev.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;

        const prevIsTest = isRecordTestData(prev);
        const nextDoc = {
          ...prev,
          isTestData: nextFlag,
          ...(nextFlag ? {} : { isAcceptanceTest: false }),
          ...(prev.isAcceptanceTest === true && !nextFlag ? { originalIsAcceptanceTest: true } : {}),
          testDataFlaggedAt: nowIso,
          testDataFlaggedBy: String(actor.email || ''),
          testDataFlagReason: reason,
          updatedAt: nowIso
        };
        tx.set(b.collection, id, nextDoc);
        updatedCounts[b.key] += 1;
        updatedIds[b.key].push(id);
        changes.push({
          collection: b.collection,
          docId: id,
          prevIsTestData: prevIsTest,
          nextIsTestData: nextFlag
        });

        if (b.collection === OPS_COLLECTIONS.SALES_POINTS_LEDGER) {
          updatedLedgerById.set(id, { id, ...nextDoc });
          const sid = normalizeCanonicalStaffId(nextDoc.staffId || '') || String(nextDoc.staffId || '').trim().toUpperCase();
          if (sid) extraStaffIdsInTx.add(sid);
        }
      }
    }

    // Recompute ops_sales_points_summary/{staffId}: separate qrPaidPoints (real) vs testQrPaidPoints (TEST)
    const updatedSummaries = {};
    for (const sid of extraStaffIdsInTx) {
      const sumDocName = fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_SUMMARY, sid);
      let sumSnap = snapMap.get(sumDocName);
      if (!sumSnap) {
        sumSnap = (await tx.batchGet([sumDocName])).get(sumDocName);
      }
      const staffEntriesMap = new Map(allLedgerByStaff.get(sid) || []);
      for (const [lid, ldoc] of updatedLedgerById.entries()) {
        const lsid = normalizeCanonicalStaffId(ldoc.staffId || '') || String(ldoc.staffId || '').trim().toUpperCase();
        if (lsid === sid) staffEntriesMap.set(lid, ldoc);
      }
      if (!sumSnap?.exists && staffEntriesMap.size === 0) continue;

      let realQrPointsSum = 0;
      let testQrPointsSum = 0;
      const realOrderPoints = new Map();
      const testOrderPoints = new Map();

      for (const entry of staffEntriesMap.values()) {
        if (String(entry.eventType || '').trim().toUpperCase() !== 'QR_PAID') continue;
        const delta = Math.round(Number(entry.pointsDelta) || 0);
        const rootOrd = String(entry.rootOrderCode || entry.orderCode || entry.id || '').trim().toUpperCase();
        if (isRecordTestData(entry)) {
          testQrPointsSum += delta;
          if (rootOrd) testOrderPoints.set(rootOrd, (testOrderPoints.get(rootOrd) || 0) + delta);
        } else {
          realQrPointsSum += delta;
          if (rootOrd) realOrderPoints.set(rootOrd, (realOrderPoints.get(rootOrd) || 0) + delta);
        }
      }

      const nextQrPaidPoints = Math.max(0, realQrPointsSum);
      const nextTestQrPaidPoints = Math.max(0, testQrPointsSum);
      let nextQrPaidOrdersCount = 0;
      for (const pts of realOrderPoints.values()) {
        if (pts > 0) nextQrPaidOrdersCount += 1;
      }
      let nextTestQrPaidOrdersCount = 0;
      for (const pts of testOrderPoints.values()) {
        if (pts > 0) nextTestQrPaidOrdersCount += 1;
      }

      const prevSum = (sumSnap?.exists && sumSnap.data) ? sumSnap.data : {
        staffId: sid,
        availablePoints: 0,
        pendingReversalDebt: 0,
        lifetimeEarnedPoints: 0,
        qrPaidPoints: 0,
        qrPaidOrdersCount: 0,
        testQrPaidPoints: 0,
        testQrPaidOrdersCount: 0,
        expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
        deductedFromCommission: false,
        createdAt: nowIso
      };
      const prevQrPoints = Math.max(0, Math.round(Number(prevSum.qrPaidPoints) || 0));
      const realDelta = nextQrPaidPoints - prevQrPoints;
      const nextAvailablePoints = Math.max(0, Math.round(Number(prevSum.availablePoints) || 0) + realDelta);
      const nextLifetimeEarnedPoints = Math.max(0, Math.round(Number(prevSum.lifetimeEarnedPoints) || 0) + realDelta);

      const nextSum = {
        ...prevSum,
        staffId: sid,
        availablePoints: nextAvailablePoints,
        lifetimeEarnedPoints: nextLifetimeEarnedPoints,
        qrPaidPoints: nextQrPaidPoints,
        qrPaidOrdersCount: nextQrPaidOrdersCount,
        testQrPaidPoints: nextTestQrPaidPoints,
        testQrPaidOrdersCount: nextTestQrPaidOrdersCount,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.SALES_POINTS_SUMMARY, sid, nextSum);
      updatedCounts.salesPointsSummary += 1;
      updatedIds.salesPointsSummary.push(sid);
      updatedSummaries[sid] = {
        staffId: sid,
        availablePoints: nextAvailablePoints,
        qrPaidPoints: nextQrPaidPoints,
        qrPaidOrdersCount: nextQrPaidOrdersCount,
        testQrPaidPoints: nextTestQrPaidPoints,
        testQrPaidOrdersCount: nextTestQrPaidOrdersCount
      };
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'set_test_data_flag',
      entityType: 'test_data_flag',
      entityId: orderCodes[0] || explicitVoucherIds[0] || explicitBankTxIds[0] || explicitAllocationIds[0] || 'BATCH',
      dataEnv: targetEnv,
      detail: {
        isTestData: nextFlag,
        reason,
        cascadeByOrder,
        updatedCounts,
        updatedIds,
        deletedCount: 0
      }
    });

    return { updatedCounts, updatedIds, updatedSummaries, changes };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    isTestData: nextFlag,
    dataEnv: targetEnv,
    reason,
    deletedCount: 0,
    updatedCounts: txResult.updatedCounts,
    updatedIds: txResult.updatedIds,
    updatedSummaries: txResult.updatedSummaries,
    changes: txResult.changes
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
  try {
    // v6.8.43 3-Role Accounting Isolation: enforce BEFORE legacy write guards so NV006 / NV007 get crisp 403 ACCOUNTING_SUBROLE_FORBIDDEN
    const actorSubrole = resolveAccountingSubrole(auth.actor);
    if (actorSubrole === ACCOUNTING_SUBROLES.TAX && TAX_ACCOUNTANT_BLOCKED_ACTIONS.has(action)) {
      const denyRes = assertAccountingSubroleAllowed(auth.actor, [ACCOUNTING_SUBROLES.GENERAL], corsHeaders);
      if (denyRes) return denyRes;
    }
    if (actorSubrole === ACCOUNTING_SUBROLES.PAYMENT && PAYMENT_ACCOUNTANT_BLOCKED_ACTIONS.has(action)) {
      const denyRes = assertAccountingSubroleAllowed(auth.actor, [ACCOUNTING_SUBROLES.GENERAL], corsHeaders);
      if (denyRes) return denyRes;
    }

    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    const guardDataEnv = (body?.voucher?.dataEnv || body?.dataEnv) === 'live'
      ? 'live'
      : ((body?.voucher?.dataEnv || body?.dataEnv) === 'pilot' ? 'pilot' : config.activeDataEnv);

    // v6.10.7 (T25-M04) + v6.11.46 (T32-M07/M05): strictly segregated finance write action sets BEFORE dispatch.
    // RBAC 403 is ALWAYS enforced BEFORE killSwitchFinanceWrite (423).
    const isLanAnhOutsideWrite = LAN_ANH_OUTSIDE_VOUCHER_ACTIONS.has(action);
    const isFounderApprovalWrite = FOUNDER_PAYMENT_APPROVAL_ACTIONS.has(action);
    const isNv007DisbursementWrite = NV007_DISBURSEMENT_ACTIONS.has(action);
    const isDncApproveWrite = DISBURSEMENT_PROPOSAL_APPROVE_ACTIONS.has(action);
    const isDncIssuePcWrite = DISBURSEMENT_PROPOSAL_ISSUE_PC_ACTIONS.has(action);

    if (isLanAnhOutsideWrite) {
      const denyCreator = assertOutsideVoucherCreator(auth.actor, corsHeaders, { dataEnv: guardDataEnv });
      if (denyCreator) return denyCreator;
    } else if (isFounderApprovalWrite) {
      const denyApprover = assertFounderPaymentApprover(auth.actor, corsHeaders);
      if (denyApprover) return denyApprover;
    } else if (isNv007DisbursementWrite) {
      const denyDisburser = assertApprovedPcDisburser(auth.actor, corsHeaders);
      if (denyDisburser) return denyDisburser;
    } else if (isDncApproveWrite) {
      const denyDncApprover = assertCanApproveDisbursement(auth.actor, corsHeaders);
      if (denyDncApprover) return denyDncApprover;
    } else if (isDncIssuePcWrite) {
      const denyDncIssuer = assertCanIssuePaymentVoucher(auth.actor, corsHeaders);
      if (denyDncIssuer) return denyDncIssuer;
    } else if (action === 'submit_disbursement_proposal') {
      const denyDncSubmit = assertCanCreateDisbursementProposal(auth.actor, corsHeaders);
      if (denyDncSubmit) return denyDncSubmit;
    } else if (action === 'set_test_data_flag') {
      const denyTestFlag = assertCanManageTestDataFlag(auth.actor, corsHeaders);
      if (denyTestFlag) return denyTestFlag;
    }

    const needsKillSwitchCheck = Boolean(
      (isLanAnhOutsideWrite || isFounderApprovalWrite || isNv007DisbursementWrite || isDncApproveWrite || isDncIssuePcWrite || action === 'submit_disbursement_proposal')
      && body?.saveAsDraft !== true
    );
    if (needsKillSwitchCheck) {
      const ksCfg = await loadFinanceKillSwitchConfig(env, auth.saToken, config, fetcher);
      const ksCheck = assertFinanceWriteAllowed(ksCfg);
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

    if (action === 'list') {
      return await handleListVouchers(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'create' || action === 'create_receipt') {
      const effectiveBody = action === 'create_receipt'
        ? { ...body, voucher: { ...(body?.voucher || body || {}), voucherType: VOUCHER_TYPES.RECEIPT } }
        : body;
      return await handleCreateVoucher(env, auth.saToken, auth.actor, config, effectiveBody, fetcher, corsHeaders, context.waitUntil);
    }
    if (action === 'approve_pending_receipt' || action === 'confirm_pending_receipt') {
      return await handleApprovePendingReceipt(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders, context.waitUntil);
    }
    if (action === 'convert_pending_to_order') {
      return await handleConvertPendingToOrder(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders, context.waitUntil);
    }
    if (action === 'void_voucher' || action === 'cancel_pending_receipt') {
      return await handleVoidVoucher(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'create_fund_transfer') {
      return await handleCreateFundTransfer(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'create_adjustment') {
      return await handleCreateAdjustmentVoucher(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'get_pdf_data') {
      return await handleGetPdfData(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'close_operating_period') {
      return await handleCloseOperatingPeriod(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'finance_hub_summary') {
      return await handleFinanceHubSummary(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'qr_staff_points_summary') {
      return await handleQrStaffPointsSummary(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'create_period_adjustment') {
      return await handleCreatePeriodAdjustment(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'approve_period_adjustment') {
      return await handleApprovePeriodAdjustment(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'list_director_debt') {
      return await handleListDirectorDebt(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'record_director_debt_movement') {
      return await handleRecordDirectorDebtMovement(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'create_ceo_debt_agreement' || action === 'create_director_debt_agreement') {
      return await handleCreateCeoDebtAgreement(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'set_director_opening_balance') {
      return await handleSetDirectorOpeningBalance(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'manage_director_party') {
      return await handleManageDirectorParty(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'list_reserve_funds') {
      return await handleListReserveFunds(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'save_reserve_fund_budget') {
      return await handleSaveReserveFundBudget(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'split_reserve_fund_tx') {
      return await handleSplitReserveFundTx(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'list_payment_hub') {
      return await handleListPaymentHub(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'create_payment_request') {
      return await handleCreatePaymentRequest(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'mark_payment_transferred') {
      return await handleMarkPaymentTransferred(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'create_advance_request') {
      return await handleCreateAdvanceRequest(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'approve_advance_request') {
      return await handleApproveAdvanceRequest(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'settle_advance_request') {
      return await handleSettleAdvanceRequest(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'approve_payment_voucher') {
      return await handleApprovePaymentVoucher(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'mark_pc_transferred') {
      return await handleMarkPcTransferred(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'toggle_pc_unc_sent') {
      return await handleTogglePcUncSent(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'list_disbursement_proposals') {
      return await handleListDisbursementProposals(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'save_disbursement_proposal') {
      return await handleSaveDisbursementProposal(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'submit_disbursement_proposal') {
      return await handleSubmitDisbursementProposal(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'return_disbursement_proposal') {
      return await handleReturnDisbursementProposal(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'approve_disbursement_proposal') {
      return await handleApproveDisbursementProposal(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'issue_pc_from_disbursement_proposal') {
      return await handleIssuePcFromDisbursementProposal(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'set_test_data_flag') {
      return await handleSetTestDataFlag(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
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
