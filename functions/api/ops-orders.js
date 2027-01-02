/**
 * Times Travel CTV v6.8.1 — Core Ops Orders & Service Items API (functions/api/ops-orders.js)
 * Actions:
 *   - list: fast 1-4 doc read via ops_order_index ({env}_active_0..3 & {env}_m_{YYYYMM}_p*) with RBAC
 *   - detail: returns ops_orders/{orderCode} + ops_order_items + computeUncReminders with RBAC
 *   - create_quick: atomic order code allocation (TIMESBK/TIMESDVL/TIMESTD), item creation, NET/profit calc
 *   - update_header: updates order header (enforceOrderNotLocked), recomputes NET/profit & index
 *   - upsert_item: add/update multi-service cards (hotels, cars, flights, tickets, surcharges, per-line NET)
 *   - set_supplier_code: manual supplierCodeRef (+ accept/dismiss AI suggestion) with updatedBy/At audit
 *   - request_cancel: records #HUY request in cancelHistory[] WITHOUT transitioning status to cancelled
 *   - confirm_cancel: Operator/Admin/Accountant confirms cancellation with fee/refund note
 *   - convert_ctv_request: converts portal_orders/{requestId} into Ops order (3-layer Pilot Firewall enforced)
 *   - unc_alerts: 24h & 2h missing-UNC reminders (notifyManager ONLY at <= 2h)
 */
import {
  DEFAULT_CORS_ALLOW_HEADERS,
  isAllowedOrigin,
  getGoogleSaAccessToken,
  normalizeVnPhone,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_ITEM_STATUSES,
  OPS_LOYALTY_STATES,
  OPS_ORDER_TYPES,
  OPS_SERVICE_TYPES,
  ORDER_PRICING_STATUSES,
  CTV_REQUEST_CATEGORIES,
  DEFAULT_ROOM_BED_TYPE,
  FOUNDER_SUPER_ADMIN_EMAIL,
  CEO_STAFF_ID,
  CEO_EMAIL,
  TAX_ACCOUNTANT_STAFF_ID,
  PAYMENT_ACCOUNTANT_STAFF_ID,
  cleanOpsDocId,
  sanitizeOpsText,
  normalizeOrderType,
  normalizeBedType,
  normalizeChildAgesText,
  normalizeCustomerTypeV6812,
  normalizeCtvRequestCategory,
  normalizeAccountingNote,
  isCheckboxRbacSource,
  computeOrderHasCompleteNet,
  hasValidSellPrice,
  computeOrderPricingStatus,
  prefixForOrderType,
  isValidInternalOrderCode,
  diffIsoNights,
  computeOrderNetAndProfit,
  computeNextPaymentDueDate,
  deriveOrderStatusFromItems,
  decodeOrderIndexEntry,
  computeUncReminders,
  formatCanonicalBranchCode,
  extractActiveHotelCheckOuts,
  extractCancelledHotelCheckOuts,
  buildVatDocId,
  buildCommissionDocId,
  buildDeleteRequestDocId,
  buildCommentDocId,
  buildLookupIndexDocId,
  buildCodeReturnTemplate,
  buildGasWatchIndexDocId,
  buildDeterministicNotificationId,
  isYcRequestCode,
  parseUnifiedRequestCode,
  getVnDateParts,
  formatVndOps,
  computeActiveOrderMetricsForReporting,
  computeLockCommissionCombo,
  normalizeSupplierCodesList,
  formatSupplierCodesDisplay,
  isCatalogSupplierRequiredForServiceType,
  isAutoFillEligibleSupplierEmailStatus,
  isGroupCommissionServiceType,
  sanitizeSupplierBookingToAndCc,
  buildSupplierVoucherEmailLine,
  CRM_CUSTOMER_SOURCE_LABELS,
  getStrictOrderCustomerSourceKey,
  normalizeOrderCustomerSourcePreserveEmpty,
  validateMandatoryCustomerSource,
  appendSupplierCodeHistory
} from '../_lib/opsSchema.js';
import {
  attachSupplierVouchersInTx,
  transitionSupplierVouchersOnOrderCancelInTx,
  normalizeAttachedSupplierVoucherList
} from '../_lib/supplierVoucherTx.js';
import {
  verifyStrictFirebaseBearer,
  isCtvRequestVisibleToSales,
  isOrderHasCodeUnreturned,
  stampImmutableBookingDate,
  computeOrderCodeReturnState,
  sanitizeOrderPayloadForActor,
  assertOrderLoyaltyLocker
} from '../_lib/opsPolicyGuards.js';
import {
  normalizeSupportRequestEnv,
  isSupportRequestInEnv,
  projectCtvSafeRequestRecord
} from '../_lib/ctvRequestSanitizer.js';
import {
  ACCOUNT_GROUP_BITS,
  ACCOUNTING_SUBROLES,
  VOUCHER_TYPES,
  EXTENDED_VOUCHER_TYPES,
  normalizeAccountGroup,
  normalizeVoucherType,
  resolveAccountingSubrole,
  deepStripRestrictedFieldsForTaxAccountant
} from '../_lib/opsFinanceSchema.js';
import {
  classifyPayerEntity,
  isConfirmedReceiptForTax,
  projectTaxSafeOrderRow,
  resolveVatOpenQueueBucket
} from '../_lib/opsTaxReportCore.js';
import {
  SUPER_ADMIN_EMAIL,
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsBatchGetDocs,
  fsPatchDoc,
  fsListCollection,
  fsRunQuery,
  fsDocName,
  runFirestoreTransaction,
  nextOpsCounterInTx,
  allocateBookingOrderCodeInTx,
  canActorViewScopedRecord,
  canActorEditOrder,
  canActorEditOrderStrict as canActorEditOrderStrictCore,
  canActorViewOrderProfit,
  isOwnOrderForActor,
  canActorDeleteOrder,
  canActorSeeActualPaid,
  stripActualPaidForActor,
  stripAccountingNote,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  enforceOrderNotLocked,
  enforcePilotFirewall,
  assertNotReadOnlyPersona,
  assertActorPermissionOr403,
  writeDeterministicNotificationInTx,
  isPilotPersonaReadOnly
} from '../_lib/opsFirestore.js';
import {
  DEFAULT_TIERS,
  buildCanonicalLoyaltyKey,
  buildPilotIsolatedDocId,
  resolveTierForPointsV6813,
  resolveEffectiveLoyaltyTiersByDate,
  resolveCtvPointRateForOrder,
  resolveOrderReversalPoints,
  isOrderCheckedOutVn,
  isOrderPaidEnoughAfterVoucher,
  creditCtvLoyaltyBatchForSingleCtvInTx,
  revokeOrderLoyaltyNoDebtInTx,
  transitionOrderVoucherToPendingRefundInTx
} from '../_lib/loyaltyCore.js';
import { parseChildAgesAndBirthdates } from '../../src/utils/ChildAgeBirthdateParser.js';
import {
  applyCommitDeductionInTx,
  buildCommitDeductionMark,
  computeItemRoomNights
} from './ops-suppliers.js';
import {
  CTV_SELF_READ_ACTIONS as CORE_CTV_SELF_READ_ACTIONS,
  CTV_REQUEST_CORE_ACTIONS,
  handleCtvSelfReadRequests as coreHandleCtvSelfReadRequests,
  dispatchCtvRequestAction
} from '../_lib/ctvRequestsCore.js';

/**
 * Thẻ 31 M02: Normalize 2-option customer type (`RETAIL | CTV_AGENCY`, backward-compatible with `CTV`/`AGENCY`).
 * When `RETAIL`, force-clears all partner/CTV/Agency link fields so 2 types can NEVER coexist on 1 order.
 */
function resolveOrderCustomerTypeM02(rawType, fallbackHasPartner = false) {
  const folded = String(rawType || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .toUpperCase();
  if (folded === 'RETAIL' || folded === 'KHACH_LE' || folded === 'KHACH LE' || folded === 'K') {
    return 'RETAIL';
  }
  if (folded === 'CTV_AGENCY' || folded === 'CTV/AGENCY' || folded === 'CONG TAC VIEN/DAI LY' || folded === 'CTV' || folded === 'CONG TAC VIEN') {
    return 'CTV';
  }
  if (folded === 'AGENCY' || folded === 'DAI LY' || folded === 'DAI_LY' || folded === 'AGENT' || folded === 'D') {
    return 'AGENCY';
  }
  if (folded) return normalizeCustomerTypeV6812(rawType);
  return fallbackHasPartner ? 'CTV' : 'RETAIL';
}

function enforceOrderCustomerFieldsM02(orderObj = {}) {
  const cType = resolveOrderCustomerTypeM02(orderObj.customerType, false);
  if (cType === 'RETAIL') {
    return {
      ...orderObj,
      customerType: 'RETAIL',
      customerMode: 'RETAIL',
      ctvUid: '',
      ctvName: '',
      ctvProfileCode: '',
      ctvEmail: '',
      ctvPhone: '',
      ctvUnidentified: false,
      partnerCustomerId: '',
      agencyId: ''
    };
  }
  return {
    ...orderObj,
    customerType: cType,
    customerMode: 'CTV_AGENCY'
  };
}

/**
 * M18 (v6.11.77): Unconditionally resolve & validate mandatory customerSource on order creation.
 * - From CTV/Web request (when no explicit customerSource provided) -> auto 'online_web'
 * - ALL roles (Sales/ADOS/Founder): blank/missing -> 400 CUSTOMER_SOURCE_REQUIRED;
 *   invalid/legacy ('all', 'outside_web', unknown) -> 400 INVALID_CUSTOMER_SOURCE.
 */
function resolveOrderCustomerSourceOnCreate(rawBody = {}, headerObj = {}, sourceCtvRequestId = '') {
  const hasHeaderSrc = headerObj && Object.prototype.hasOwnProperty.call(headerObj, 'customerSource');
  const hasBodySrc = rawBody && Object.prototype.hasOwnProperty.call(rawBody, 'customerSource');
  const explicitRaw = hasHeaderSrc
    ? headerObj.customerSource
    : (hasBodySrc ? rawBody.customerSource : undefined);
  const explicitTrim = String(explicitRaw ?? '').trim();
  const rawChannel = String(headerObj?.sourceChannel || rawBody?.sourceChannel || '').trim().toLowerCase();

  if (!explicitTrim && (sourceCtvRequestId || rawChannel === 'web' || rawChannel === 'online_web')) {
    return {
      ok: true,
      customerSource: 'online_web',
      customerSourceLabel: CRM_CUSTOMER_SOURCE_LABELS.online_web
    };
  }

  const candidateRaw = explicitTrim
    ? explicitRaw
    : (
      (headerObj && Object.prototype.hasOwnProperty.call(headerObj, 'sourceChannel') ? headerObj.sourceChannel : undefined)
      ?? (rawBody && Object.prototype.hasOwnProperty.call(rawBody, 'sourceChannel') ? rawBody.sourceChannel : undefined)
      ?? (headerObj && Object.prototype.hasOwnProperty.call(headerObj, 'sourceLabel') ? headerObj.sourceLabel : undefined)
      ?? (rawBody && Object.prototype.hasOwnProperty.call(rawBody, 'sourceLabel') ? rawBody.sourceLabel : undefined)
      ?? explicitRaw
      ?? ''
    );

  const check = validateMandatoryCustomerSource(candidateRaw);
  if (!check.ok) {
    return {
      ok: false,
      error: check.error,
      message: check.message
    };
  }
  return {
    ok: true,
    customerSource: check.key,
    customerSourceLabel: check.label
  };
}

/**
 * M35.16: Build compact read-only VAT summary for order list rows.
 * STRICT: NEVER falls back to order.guestRepName!
 */
function buildCompactVatSummaryForOrder(req, order = {}) {
  const hasReqDoc = Boolean(req && typeof req === 'object');
  const rawStatus = String(
    req?.status
    || req?.vatStatus
    || order?.vatStatus
    || order?.invoiceStatus
    || ''
  ).trim().toLowerCase();
  const inactive = new Set(['rejected', 'withdrawn', 'voided', 'cancelled', 'canceled', 'deleted']);
  const hasVat = hasReqDoc
    ? (req.requestedBySales !== false && !inactive.has(rawStatus))
    : Boolean(
        !inactive.has(rawStatus)
        && (
          order?.needsInvoice === true
          || order?.vatRequired === true
          || order?.hasVatRequest === true
          || Boolean(order?.invoiceRequestId)
          || Boolean(rawStatus && rawStatus !== 'none' && rawStatus !== 'unrequested')
        )
      );
  if (!hasVat) return null;
  const status = rawStatus || 'requested';
  const rawBt = String(req?.buyerType || order?.invoiceBuyerType || 'business').trim().toLowerCase();
  const buyerType = (rawBt === 'individual' || rawBt === 'ca_nhan' || rawBt === 'personal') ? 'individual' : 'business';
  const recipientName = sanitizeOpsText(
    req?.companyName || req?.buyerName || order?.invoiceCompanyName || order?.companyName || '',
    200
  );
  const rawAmt = req?.requestedInvoiceAmount
    ?? req?.requestedAmount
    ?? req?.invoiceAmount
    ?? req?.totalAmount
    ?? order?.requestedInvoiceAmount;
  const requestedInvoiceAmount = (rawAmt !== null && rawAmt !== undefined && String(rawAmt).trim() !== '' && Number.isFinite(Number(rawAmt)))
    ? Math.max(0, Math.round(Number(rawAmt)))
    : null;
  return {
    status,
    vatStatus: status,
    requestedInvoiceAmount,
    buyerType,
    buyerName: recipientName,
    companyName: recipientName,
    recipientName,
    taxCode: sanitizeOpsText(req?.taxCode || req?.mst || order?.invoiceTaxCode || order?.taxCode || '', 32),
    invoiceContent: sanitizeOpsText(req?.invoiceContent || '', 260),
    invoiceNumber: sanitizeOpsText(req?.invoiceNumber || order?.invoiceNumber || '', 64)
  };
}

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': DEFAULT_CORS_ALLOW_HEADERS,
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

function normalizeEmail(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  return s && s.includes('@') ? s : '';
}

function normalizeEmailListField(raw) {
  const parts = Array.isArray(raw)
    ? raw.flatMap((x) => String(x ?? '').split(/[;,]/))
    : String(raw ?? '').split(/[;,]/);
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    const email = normalizeEmail(part);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

function formatCanonicalBedConfigLabel(raw, fallback = 'Double') {
  const norm = normalizeBedType(raw);
  if (norm === 'twin') return 'Twin';
  if (norm === 'double') return 'Double';
  const clean = sanitizeOpsText(raw || '', 24);
  return clean || fallback;
}

function normalizeBedConfigsForServer(rawConfigs, targetQty = 0, fallbackBedType = 'Double') {
  if (!Array.isArray(rawConfigs) || rawConfigs.length === 0) return null;
  const fallbackBed = formatCanonicalBedConfigLabel(fallbackBedType, 'Double');
  const rows = [];
  for (const raw of rawConfigs) {
    if (!raw || typeof raw !== 'object') continue;
    const rawQty = Number(raw.qty ?? raw.rooms ?? 1);
    const qty = Number.isSafeInteger(rawQty) && rawQty >= 1 ? Math.min(99, rawQty) : 1;
    const bedType = formatCanonicalBedConfigLabel(raw.bedType || raw.bedPreference || '', fallbackBed);
    const ebRaw = String(raw.extraBed || '').trim().toLowerCase();
    const extraBed = raw.extraBed === true
      || ebRaw === 'yes'
      || ebRaw === 'có'
      || ebRaw === 'co'
      || Number(raw.extraBedCount || 0) > 0;
    rows.push({ qty, bedType, extraBed });
  }
  if (!rows.length) return null;
  const safeTarget = Number.isSafeInteger(Number(targetQty)) && Number(targetQty) >= 1
    ? Math.floor(Number(targetQty))
    : rows.reduce((s, r) => s + r.qty, 0);
  if (safeTarget === 1) {
    return [{ qty: 1, bedType: rows[0].bedType, extraBed: Boolean(rows[0].extraBed) }];
  }
  const sum = rows.reduce((s, r) => s + r.qty, 0);
  if (sum < safeTarget) {
    rows[0] = { ...rows[0], qty: rows[0].qty + (safeTarget - sum) };
  } else if (sum > safeTarget) {
    let excess = sum - safeTarget;
    for (let i = rows.length - 1; i >= 0 && excess > 0; i -= 1) {
      if (rows[i].qty <= excess) {
        excess -= rows[i].qty;
        rows.splice(i, 1);
      } else {
        rows[i] = { ...rows[i], qty: rows[i].qty - excess };
        excess = 0;
      }
    }
    if (!rows.length) {
      rows.push({ qty: safeTarget, bedType: fallbackBed, extraBed: false });
    }
  }
  return rows;
}

export function validateRoomLinesBedConfigs(rawLines, serviceType = 'hotel') {
  if (serviceType !== 'hotel' || !Array.isArray(rawLines) || !rawLines.length) {
    return { ok: true, errors: [] };
  }
  const errors = [];
  rawLines.forEach((line, idx) => {
    if (!line || typeof line !== 'object' || !Array.isArray(line.bedConfigs) || !line.bedConfigs.length) return;
    const totalRooms = Math.floor(Number(line.qty ?? line.rooms ?? 0) || 0);
    if (!Number.isSafeInteger(totalRooms) || totalRooms < 1) {
      errors.push(`Hạng phòng #${idx + 1}: Tổng số phòng phải tối thiểu là 1.`);
      return;
    }
    let allocated = 0;
    for (const c of line.bedConfigs) {
      const q = Number(c?.qty ?? c?.rooms);
      if (!Number.isSafeInteger(q) || q < 1) {
        errors.push(`Hạng phòng #${idx + 1}: Số phòng ở mỗi dòng loại giường phải >= 1.`);
        return;
      }
      allocated += q;
    }
    if (allocated !== totalRooms) {
      errors.push(`Hạng phòng #${idx + 1}: Tổng phân bổ giường (${allocated}) chưa khớp tổng số phòng (${totalRooms}).`);
    }
  });
  return { ok: errors.length === 0, errors };
}

export function formatBedConfigsSummaryViServer(line = {}) {
  if (!line || typeof line !== 'object') return '';
  if (Array.isArray(line.bedConfigs) && line.bedConfigs.length > 0) {
    return line.bedConfigs
      .filter((c) => c && typeof c === 'object')
      .map((c) => {
        const q = Math.max(1, Math.floor(Number(c.qty ?? c.rooms ?? 1) || 1));
        const bt = formatCanonicalBedConfigLabel(c.bedType || c.bedPreference || '', 'Double');
        const hasEb = c.extraBed === true || Number(c.extraBedCount || 0) > 0;
        return `${q} ${bt}${hasEb ? ' (có giường phụ)' : ''}`;
      })
      .join(' + ');
  }
  const q = Math.max(1, Math.floor(Number(line.qty ?? line.rooms ?? 1) || 1));
  const rawBt = normalizeBedType(line.bedType || line.bedPreference || '');
  const bt = rawBt ? formatCanonicalBedConfigLabel(rawBt, 'Double') : '';
  const hasEb = line.hasExtraBed === true || line.extraBed === true || Number(line.extraBedQty || 0) > 0;
  if (!bt && !hasEb) return '';
  return `${q} ${bt || 'Double'}${hasEb ? ' (có giường phụ)' : ''}`;
}

export function normalizeRoomLinesInput(rawLines, serviceType = 'hotel', prevRoomLines = []) {
  if (!Array.isArray(rawLines)) return [];
  const prevList = Array.isArray(prevRoomLines) ? prevRoomLines : [];
  const defaultHotelBed = normalizeBedType(DEFAULT_ROOM_BED_TYPE);
  return rawLines.map((line, idx) => {
    const src = (line && typeof line === 'object') ? line : {};
    const roomName = sanitizeOpsText(src.roomName || src.label || `Dòng ${idx + 1}`, 120);
    const qty = Math.max(0, Number(src.qty ?? src.rooms ?? 1) || 0);
    const explicitBed = normalizeBedType(src.bedType || src.bedPreference || '');
    let preservedBed = '';
    if (!explicitBed && prevList.length > 0) {
      const prevAtIdx = prevList[idx];
      const prevByName = prevList.find(
        (p) => p && sanitizeOpsText(p.roomName || p.label || '', 120).toLowerCase() === roomName.toLowerCase()
      );
      const matchedPrev = prevAtIdx && (
        sanitizeOpsText(prevAtIdx.roomName || prevAtIdx.label || '', 120).toLowerCase() === roomName.toLowerCase()
        || prevList.length === rawLines.length
      ) ? prevAtIdx : prevByName;
      if (matchedPrev) {
        preservedBed = normalizeBedType(matchedPrev.bedType || matchedPrev.bedPreference || '');
      }
    }
    const baseBedType = explicitBed || preservedBed || (serviceType === 'hotel' ? defaultHotelBed : '');
    const normalizedBedConfigs = serviceType === 'hotel' && Array.isArray(src.bedConfigs) && src.bedConfigs.length > 0
      ? normalizeBedConfigsForServer(src.bedConfigs, qty, baseBedType)
      : null;

    let bedType = baseBedType;
    let hasExtraBed = false;
    let extraBedQty = 0;
    if (normalizedBedConfigs && normalizedBedConfigs.length > 0) {
      bedType = normalizeBedType(normalizedBedConfigs[0].bedType) || baseBedType || defaultHotelBed;
      hasExtraBed = normalizedBedConfigs.some((c) => c.extraBed === true);
      extraBedQty = hasExtraBed
        ? Math.min(20, normalizedBedConfigs.reduce((sum, c) => sum + (c.extraBed ? c.qty : 0), 0))
        : 0;
    } else {
      const explicitExtraBedOff = src.hasExtraBed === false;
      hasExtraBed = !explicitExtraBedOff && (src.hasExtraBed === true || src.extraBed === true || Number(src.extraBedQty || 0) > 0);
      extraBedQty = hasExtraBed ? Math.max(1, Math.min(20, Math.floor(Number(src.extraBedQty) || 1))) : 0;
    }
    const manualRoomReason = sanitizeOpsText(src.manualRoomReason || '', 200);
    const isManualRoom = Boolean(src.isManualRoom === true || manualRoomReason);
    const normalized = {
      ...src,
      roomName,
      label: roomName,
      qty,
      bedType,
      extraBed: hasExtraBed,
      hasExtraBed,
      extraBedQty,
      isManualRoom,
      manualRoomReason
    };
    if (normalizedBedConfigs) {
      normalized.bedConfigs = normalizedBedConfigs;
    }
    if (serviceType === 'hotel' && src.checkIn !== undefined) {
      normalized.checkIn = normalizeIsoDate(src.checkIn);
    }
    if (serviceType === 'hotel' && src.checkOut !== undefined) {
      normalized.checkOut = normalizeIsoDate(src.checkOut);
    }
    if (src.nights !== undefined && src.nights !== null && src.nights !== '') {
      const parsedNights = Math.round(Number(src.nights));
      if (Number.isFinite(parsedNights) && parsedNights >= 1) {
        normalized.nights = Math.min(365, parsedNights);
      } else {
        delete normalized.nights;
      }
    } else if (normalized.nights !== undefined) {
      delete normalized.nights;
    }
    if (src.sellingPrice !== undefined && src.sellingPrice !== null && src.sellingPrice !== '') {
      normalized.sellingPrice = Math.max(0, Math.round(Number(src.sellingPrice) || 0));
    }
    if (src.unitSelling !== undefined && src.unitSelling !== null && src.unitSelling !== '') {
      normalized.unitSelling = Math.max(0, Math.round(Number(src.unitSelling) || 0));
    }
    if (src.unitSell !== undefined && src.unitSell !== null && src.unitSell !== '') {
      normalized.unitSell = Math.max(0, Math.round(Number(src.unitSell) || 0));
    }
    if (src.sellPricePerNight !== undefined && src.sellPricePerNight !== null && src.sellPricePerNight !== '') {
      normalized.sellPricePerNight = Math.max(0, Math.round(Number(src.sellPricePerNight) || 0));
    }
    if (src.totalSellVnd !== undefined && src.totalSellVnd !== null && src.totalSellVnd !== '') {
      normalized.totalSellVnd = Math.max(0, Math.round(Number(src.totalSellVnd) || 0));
    }
    if (src.sellTotal !== undefined && src.sellTotal !== null && src.sellTotal !== '') {
      normalized.sellTotal = Math.max(0, Math.round(Number(src.sellTotal) || 0));
    }
    return normalized;
  });
}

function normalizeServiceType(raw, fallback = 'hotel') {
  const v = String(raw || '').trim().toLowerCase();
  return OPS_SERVICE_TYPES.includes(v) ? v : fallback;
}

function normalizeIsoDate(raw) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || '').trim());
  return m ? m[1] : '';
}

function buildStaffBranchByEmailMap(staffDirectory) {
  const out = {};
  if (staffDirectory?.byEmail instanceof Map) {
    for (const [email, entry] of staffDirectory.byEmail.entries()) {
      if (email && entry?.branchCode) out[email] = entry.branchCode;
    }
  }
  return out;
}

function isBranchScopedManager(actor) {
  if (!actor) return false;
  if (isCheckboxRbacSource(actor.rbacSource)) {
    return Boolean(
      !actor.isSuperAdmin
      && !actor.isAccountant
      && String(actor.dataScope || '').trim().toLowerCase() === 'branch'
    );
  }
  return Boolean(
    actor.isManager
    && !actor.isSuperAdmin
    && !actor.isAccountant
    && !actor.canViewAllBranches
    && !actor.isOperator
  );
}

const TAX_EXTRA_RESTRICTED_KEY_RE = /^(?:commission.*|.*creditoffset.*|supplierpay.*|supplierpayment.*|nextpaymentdue.*|hascompletenet|netmissingcount|groupcommission.*|paymentschedules|uncreminders|fundledgers|crmcustomer|disbursementrequests|paymentvouchers|rawbanktransactions|bankstatement|totalnet|unitnet|netcost|actualpaid|totalpayable|supplierpaid|orderprofit|projectedprofit|actualprofit|realizedprofit|remainingpayable|salescommissionamount|companyretainedamount)$/i;

function isActorTaxAccountantRole(actor) {
  if (!actor || typeof actor !== 'object' || actor.isSuperAdmin === true || actor.isFounderViewer === true) return false;
  const sub = resolveAccountingSubrole(actor);
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  const isGenOrPay = Boolean(
    actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isPaymentAccountant === true
    || sub === ACCOUNTING_SUBROLES.GENERAL
    || sub === ACCOUNTING_SUBROLES.PAYMENT
  );
  const hasTaxCheckboxOnly = Boolean(
    !isGenOrPay
    && (perms.col_BK === true || actor.canManageVatInvoice === true || actor.canIssueVat === true)
    && perms.col_AS !== true
    && actor.canExportReports !== true
  );
  return Boolean(
    actor.isTaxAccountant === true
    || sub === ACCOUNTING_SUBROLES.TAX
    || role === 'accountant_tax'
    || role === 'ops_vat_only'
    || role === 'vat_accountant'
    || hasTaxCheckboxOnly
  );
}

function stripTaxRestrictedDeep(payload, actor) {
  if (!payload || typeof payload !== 'object' || !isActorTaxAccountantRole(actor)) return payload;
  const baseStripped = deepStripRestrictedFieldsForTaxAccountant(payload, actor);
  const active = new WeakSet();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return node;
    if (node instanceof Date) return new Date(node.getTime());
    if (active.has(node)) return undefined;
    active.add(node);
    try {
      if (Array.isArray(node)) {
        const arr = [];
        for (let i = 0; i < node.length; i += 1) {
          const item = walk(node[i]);
          if (item !== undefined) arr.push(item);
        }
        return arr;
      }
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        if (TAX_EXTRA_RESTRICTED_KEY_RE.test(k)) continue;
        const nextVal = walk(v);
        if (nextVal !== undefined) out[k] = nextVal;
      }
      return out;
    } finally {
      active.delete(node);
    }
  };
  return walk(baseStripped) || {};
}

function canActorExportOrders(actor) {
  if (!actor || typeof actor !== 'object') return { allowed: false, mode: 'none' };
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) {
    return { allowed: true, mode: 'full' };
  }
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (isActorTaxAccountantRole(actor)) {
    const hasVatGate = Boolean(
      perms.col_BK === true
      || actor.canManageVatInvoice === true
      || actor.canIssueVat === true
      || actor.isTaxAccountant === true
      || resolveAccountingSubrole(actor) === ACCOUNTING_SUBROLES.TAX
    );
    return { allowed: hasVatGate, mode: 'tax_safe' };
  }
  if (isCheckboxRbacSource(actor.rbacSource)) {
    const allowed = Boolean(
      actor.canExportReports === true
      || perms.col_AS === true
      || actor.isGeneralAccountant === true
    );
    return { allowed, mode: 'full' };
  }
  if (actor.canExportReports === false) {
    return { allowed: false, mode: 'none' };
  }
  return { allowed: true, mode: 'full' };
}

function filterConfirmedReceiptsForTaxProjection(receipts = []) {
  const out = [];
  for (const r of (Array.isArray(receipts) ? receipts : [])) {
    if (!r || typeof r !== 'object') continue;
    const classified = classifyConfirmedReceiptForFilter(r);
    if (!classified.eligible) continue;
    out.push(r);
  }
  return out;
}

function extractVerifiedPayerSummaryForOrder(order, receipts = []) {
  const ordCode = cleanOpsDocId(order?.orderCode || order?.id || '', 48).toUpperCase();
  const scopedReceipts = [];
  for (const rawR of (Array.isArray(receipts) ? receipts : [])) {
    if (!rawR || typeof rawR !== 'object') continue;
    const allocList = Array.isArray(rawR.allocations)
      ? rawR.allocations
      : (Array.isArray(rawR.orderAllocations) ? rawR.orderAllocations : null);
    if (allocList && allocList.length > 0) {
      const { allocations: _a, orderAllocations: _oa, matchedOrders: _mo, ...baseR } = rawR;
      for (const a of allocList) {
        if (!a || typeof a !== 'object') continue;
        const aSt = String(a.status || '').trim().toLowerCase();
        if (['void', 'voided', 'cancelled', 'canceled', 'deleted', 'reversed', 'rejected'].includes(aSt)) continue;
        const aCode = cleanOpsDocId(a.orderCode || '', 48).toUpperCase();
        if (ordCode && aCode !== ordCode) continue;
        scopedReceipts.push({
          ...baseR,
          orderCode: aCode || ordCode,
          amount: a.amount ?? a.allocatedAmount ?? a.amountVnd ?? baseR.amount,
          bankPayerName: a.bankPayerName || baseR.bankPayerName || baseR.bankCounterpartyName || '',
          payerVerificationStatus: a.payerVerificationStatus || baseR.payerVerificationStatus || ''
        });
      }
      continue;
    }
    const rCode = cleanOpsDocId(rawR.orderCode || '', 48).toUpperCase();
    if (ordCode && rCode && rCode !== ordCode) continue;
    scopedReceipts.push(rawR);
  }

  const verifiedReceipts = scopedReceipts.filter((r) => isConfirmedReceiptForTax(r));
  const actualReceived = Math.max(0, Math.round(Number(order?.actualReceived) || 0));
  const confirmedSum = verifiedReceipts.reduce((s, r) => {
    const amt = Number(r?.amount ?? r?.allocatedAmount ?? r?.amountVnd ?? 0);
    return s + (Number.isFinite(amt) && amt > 0 ? Math.round(amt) : 0);
  }, 0);
  const effectiveReceived = confirmedSum > 0 ? confirmedSum : actualReceived;

  const payerNames = [];
  const seen = new Set();
  for (const v of verifiedReceipts) {
    const verSt = String(v.payerVerificationStatus || '').trim().toLowerCase();
    const rawPayer = sanitizeOpsText(
      v.bankPayerName
        || v.bankCounterpartyName
        || (verSt === 'unverified_qr' || verSt === 'unverified_statement'
          ? ''
          : (v.payerName || v.senderName || v.remitterName || v.counterpartyName || v.partnerName || '')),
      140
    );
    if (!rawPayer) continue;
    const k = rawPayer.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      payerNames.push(rawPayer);
    }
  }

  const payerEntity = classifyPayerEntity({
    actualReceived: effectiveReceived,
    confirmedReceipts: verifiedReceipts,
    payerNames,
    order
  });

  return {
    payerNames,
    payerNamesLabel: payerNames.join(', '),
    payerEntityDisplay: payerEntity.displayText
  };
}

function buildTaxSafeOrderProjection(order, { vatRequest = null, confirmedReceipts = [], actor = null } = {}) {
  const verifiedReceipts = filterConfirmedReceiptsForTaxProjection(confirmedReceipts);
  const projected = projectTaxSafeOrderRow(order, {
    vatRequest,
    confirmedReceipts: verifiedReceipts
  });
  const taxOrdSrcKey = getStrictOrderCustomerSourceKey(order.customerSource || '');
  const taxVatSummary = buildCompactVatSummaryForOrder(vatRequest, order);
  const safeCombined = {
    ...projected,
    orderType: order.orderType || '',
    status: order.status || '',
    guestRepName: sanitizeOpsText(order.guestRepName || order.customerName || '', 120),
    customerType: normalizeCustomerTypeV6812(order.customerType || ''),
    customerSource: taxOrdSrcKey,
    customerSourceLabel: taxOrdSrcKey ? (CRM_CUSTOMER_SOURCE_LABELS[taxOrdSrcKey] || '') : '',
    ...(taxVatSummary ? { vatSummary: taxVatSummary } : {}),
    actualReceived: Math.max(0, Math.round(Number(order.actualReceived) || 0)),
    voucherDiscountVnd: Math.max(0, Math.round(Number(order.voucherDiscountVnd) || 0)),
    needsInvoice: Boolean(projected.hasVatRequest || order.needsInvoice === true),
    invoiceRequestId: sanitizeOpsText(vatRequest?.requestId || vatRequest?.id || order.invoiceRequestId || '', 80),
    branch: sanitizeOpsText(order.branch || projected.branchCode || '', 60),
    salesEmail: normalizeEmail(order.salesEmail || order.createdBy || ''),
    salesName: sanitizeOpsText(order.salesName || order.salesStaffName || projected.createdByName || '', 120),
    salesStaffId: sanitizeOpsText(order.salesStaffId || '', 16).toUpperCase(),
    primaryServiceName: sanitizeOpsText(order.primaryServiceName || projected.serviceSummary || '', 160),
    createdAt: String(order.createdAt || ''),
    updatedAt: String(order.updatedAt || ''),
    updatedAtEpoch: Number(order.updatedAtEpoch) || 0
  };
  return stripTaxRestrictedDeep(safeCombined, actor);
}

function sanitizeOrderForActor(order, actor) {
  if (!order || typeof order !== 'object' || !actor || typeof actor !== 'object') {
    return sanitizeOrderPayloadForActor(stripActualPaidForActor(order, actor), actor);
  }
  const canViewProfit = canActorViewOrderProfit(actor, order);
  const isPayRole = isActorPaymentAccountantRole(actor);
  // Thẻ 31 M07: On NV007's OWN order (canViewProfit === true), preserve NET/orderProfit (bypass blanket PAYMENT strip);
  // on OTHER Sales' orders (canViewProfit === false), strictly strip 100% orderProfit & commission*!
  const base = (isPayRole && canViewProfit)
    ? stripActualPaidForActor(order, actor)
    : sanitizeOrderPayloadForActor(stripActualPaidForActor(order, actor), actor);
  if (!base || typeof base !== 'object') return base;
  if (isActorTaxAccountantRole(actor)) {
    return stripTaxRestrictedDeep(base, actor);
  }
  let clean = base;
  const ensureClone = () => {
    if (clean === base) clean = { ...base };
    return clean;
  };
  if (!canViewProfit) {
    const target = ensureClone();
    for (const k of Object.keys(target)) {
      if (k === 'orderProfit' || /^commission/i.test(k) || k === 'salesCommissionAmount' || k === 'companyRetainedAmount' || k === 'groupCommissionCostVnd') {
        delete target[k];
      }
    }
  } else if (isPayRole && actor.canApproveCommission !== true) {
    const target = ensureClone();
    for (const k of Object.keys(target)) {
      if (/^commission/i.test(k) || k === 'salesCommissionAmount' || k === 'companyRetainedAmount') {
        delete target[k];
      }
    }
  }
  if (!canActorSeeActualPaid(actor)) {
    if (
      Object.prototype.hasOwnProperty.call(clean, 'supplierPayStatus')
      || Object.prototype.hasOwnProperty.call(clean, 'actualPaid')
      || Object.prototype.hasOwnProperty.call(clean, 'remainingPayable')
    ) {
      const target = ensureClone();
      delete target.supplierPayStatus;
      delete target.actualPaid;
      delete target.remainingPayable;
    }
  }
  return clean;
}

function canActorViewOrder(actor, order, opts = {}) {
  if (!actor || !order) return false;
  const normalized = order.createdByEmail || !order.createdBy
    ? order
    : { ...order, createdByEmail: order.createdBy };
  return canActorViewScopedRecord(actor, normalized, opts);
}

function hasExplicitCmCancelPolicy(actor) {
  if (!actor || typeof actor !== 'object') return false;
  return Boolean(
    actor.hasLiveCmHeader === true
    || actor.permissions?.hasLiveCmHeader === true
    || actor.permissions?.col_CM !== undefined
    || actor.canCancelRefundOrder !== undefined
  );
}

function hasStrictCmCancelGrant(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.active === false) return false;
  return Boolean(
    actor.permissions?.col_CM === true
    || actor.canCancelRefundOrder === true
  );
}

function canActorConfirmCancel(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  if (hasExplicitCmCancelPolicy(actor)) {
    // v6.11.95 (Col CM): Strict server-side guard — NEVER bypassed by isSuperAdmin when col_CM === false
    return hasStrictCmCancelGrant(actor);
  }
  if (isCheckboxRbacSource(actor.rbacSource)) {
    return Boolean(actor.isSuperAdmin === true || actor.canApproveCancel === true || actor.permissions?.canApproveCancel === true);
  }
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true) return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.canApproveCancel === true
    || actor.permissions?.canApproveCancel === true
    || actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
  );
}

function canActorLockOrder(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  if (isCheckboxRbacSource(actor.rbacSource)) {
    return Boolean(actor.isSuperAdmin === true || actor.canLockOrder === true);
  }
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true) return false;
  if (actor.isCeo === true && actor.permissions?.canLockOrder !== true) return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.canLockOrder === true
    || actor.permissions?.canLockOrder === true
    || actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
  );
}

function isActorCeoRole(actor) {
  if (!actor || typeof actor !== 'object') return false;
  return Boolean(
    actor.isCeo === true
    || String(actor.staffRole || '').trim().toLowerCase() === 'ceo'
    || String(actor.staffId || '').trim().toUpperCase() === CEO_STAFF_ID
    || String(actor.email || '').trim().toLowerCase() === CEO_EMAIL
  );
}

function isActorPaymentAccountantRole(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  const role = String(actor.staffRole || '').trim().toLowerCase();
  const sid = String(actor.staffId || '').trim().toUpperCase();
  return Boolean(
    !actor.isSuperAdmin
    && (
      actor.isPaymentAccountant === true
      || sub === 'accountant_payment'
      || role === 'accountant_payment'
      || role === 'ops_payment_only'
      || sid === PAYMENT_ACCOUNTANT_STAFF_ID
    )
  );
}

function canActorEditOrderStrict(actor, order) {
  if (!actor || !order || isPilotPersonaReadOnly(actor)) return false;
  if (order.isDeleted === true || order.status === 'deleted') return false;
  // Thẻ 31 M07: Delegate to Wave 0 canonical strict ownership/76-col guard (zero NV007 hardcode!)
  return canActorEditOrderStrictCore(actor, order);
}

function canActorSavePaymentSchedule(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  if (actor.isTaxAccountant === true) return false;
  if (isActorCeoRole(actor) && !actor.isSuperAdmin) return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || isActorPaymentAccountantRole(actor)
    || actor.canExecutePayment === true
    || actor.permissions?.col_BL === true
    || actor.permissions?.ops_payment_only === true
  );
}

function canActorNormalizeOrderBranchHq(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  if (isActorCeoRole(actor) && !actor.isSuperAdmin) return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || String(actor.staffRole || '').trim().toLowerCase() === 'founder'
  );
}

function canActorAdminSoftDelete(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.canAdminSoftDelete === true
    || actor.permissions?.canAdminSoftDelete === true
  );
}

function hasAnySupplierConfirmCode(order = {}, items = []) {
  if (order?.supplierCodeConfirmed === true) return true;
  if (String(order?.primarySupplierCodeRef || order?.supplierCodeRef || '').trim()) return true;
  const list = Array.isArray(items) && items.length > 0
    ? items
    : (Array.isArray(order?.items) ? order.items : []);
  return list.some((it) => Boolean(it && (it.supplierCodeConfirmed === true || String(it.supplierCodeRef || '').trim())));
}

async function hasActiveVouchersForOrder(env, saToken, orderCode, dataEnv, fetcher) {
  const cleanCode = cleanOpsDocId(orderCode || '', 48).toUpperCase();
  if (!cleanCode) return false;
  const qRes = await fsRunQuery(
    env,
    saToken,
    OPS_COLLECTIONS.VOUCHERS_CASH,
    { fieldPath: 'orderCode', op: 'EQUAL', value: cleanCode, limit: 50, fallbackToBounded: true, maxFallbackDocs: 600 },
    fetcher
  ).catch(() => ({ docs: [] }));
  for (const row of (qRes?.docs || [])) {
    const v = row?.data || {};
    const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (dataEnv && vEnv !== dataEnv) continue;
    const st = String(v.status || 'active').trim().toLowerCase();
    if (st !== 'voided' && st !== 'cancelled' && st !== 'deleted') {
      return true;
    }
  }
  return false;
}

function assertActorCanEditAndNotLocked(actor, order) {
  if (!canActorEditOrderStrict(actor, { ...order, isLocked: false })) {
    throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
  }
  enforceOrderNotLocked(order);
}

function enumerateIsoNightsForRelease(checkIn, checkOut) {
  const ci = normalizeIsoDate(checkIn);
  const co = normalizeIsoDate(checkOut);
  if (!ci || !co || co <= ci) return [];
  const start = Date.parse(`${ci}T00:00:00Z`);
  const end = Date.parse(`${co}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const out = [];
  let cursor = start;
  let guard = 0;
  while (cursor < end && guard < 366) {
    const d = new Date(cursor);
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`);
    cursor += 86400000;
    guard += 1;
  }
  return out;
}

function isUsableStaffDisplayName(rawName, email = '') {
  const clean = sanitizeOpsText(rawName || '', 120);
  if (!clean || clean.includes('@')) return false;
  const localPart = String(email || '').trim().toLowerCase().split('@')[0] || '';
  if (localPart && clean.toLowerCase() === localPart) return false;
  return true;
}

async function loadStaffDirectoryForHydration(env, saToken, fetcher) {
  const byEmail = new Map();
  const byStaffId = new Map();
  const [profilesRes, adminsRes] = await Promise.all([
    fsListCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, 'portal_admins', { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  const registerRecord = (rec, id, priority) => {
    if (!rec || typeof rec !== 'object') return;
    const email = normalizeEmail(rec.email || rec.loginEmail || (String(id || '').includes('@') ? id : ''));
    const staffId = sanitizeOpsText(rec.staffId || (!String(id || '').includes('@') ? id : ''), 16).toUpperCase();
    const rawName = sanitizeOpsText(rec.fullName || rec.name || rec.displayName || '', 120);
    const fullName = isUsableStaffDisplayName(rawName, email) ? rawName : '';
    const branchCode = formatCanonicalBranchCode(rec.branchCode || rec.branch || rec.office || '');
    const entry = { email, staffId, fullName, branchCode, priority };

    if (email) {
      const prev = byEmail.get(email);
      if (!prev || priority >= prev.priority) {
        byEmail.set(email, {
          email,
          staffId: entry.staffId || prev?.staffId || '',
          fullName: entry.fullName || prev?.fullName || '',
          branchCode: entry.branchCode || prev?.branchCode || '',
          priority
        });
      }
    }
    if (staffId) {
      const prev = byStaffId.get(staffId);
      if (!prev || priority >= prev.priority) {
        byStaffId.set(staffId, {
          email: entry.email || prev?.email || '',
          staffId,
          fullName: entry.fullName || prev?.fullName || '',
          branchCode: entry.branchCode || prev?.branchCode || '',
          priority
        });
      }
    }
  };

  for (const doc of (Array.isArray(adminsRes?.docs) ? adminsRes.docs : [])) {
    registerRecord(doc?.data, doc?.id, 1);
  }
  for (const doc of (Array.isArray(profilesRes?.docs) ? profilesRes.docs : [])) {
    registerRecord(doc?.data, doc?.id, 2);
  }
  return { byEmail, byStaffId };
}

function hydrateOrderStaffFields(order, staffDirectory) {
  if (!order || typeof order !== 'object') return order;
  const email = normalizeEmail(order.salesEmail || '');
  const staffId = sanitizeOpsText(order.salesStaffId || '', 16).toUpperCase();
  const profile = (staffId && staffDirectory?.byStaffId?.get(staffId))
    || (email && staffDirectory?.byEmail?.get(email))
    || null;

  const salesStaffName = profile?.fullName || '';
  const resolvedStaffId = staffId || profile?.staffId || '';
  const branchCode = formatCanonicalBranchCode(
    order.branchCode || order.branch || profile?.branchCode || ''
  );

  return {
    ...order,
    salesStaffId: resolvedStaffId,
    salesStaffName,
    branchCode
  };
}

function shiftMonthKey(ym, deltaMonths) {
  if (!/^\d{6}$/.test(String(ym || ''))) return '';
  let y = Number(String(ym).slice(0, 4));
  let m = Number(String(ym).slice(4, 6)) + Number(deltaMonths || 0);
  while (m <= 0) {
    m += 12;
    y -= 1;
  }
  while (m > 12) {
    m -= 12;
    y += 1;
  }
  return `${y}${String(m).padStart(2, '0')}`;
}

function collectMonthKeysInRange(dateFrom, dateTo, explicitMonth, { lookbackMonths = 0 } = {}) {
  const out = new Set();
  if (explicitMonth) {
    const clean = String(explicitMonth).replace(/[^0-9]/g, '').slice(0, 6);
    if (/^\d{6}$/.test(clean)) {
      out.add(clean);
      for (let i = 1; i <= lookbackMonths; i++) {
        const prev = shiftMonthKey(clean, -i);
        if (prev) out.add(prev);
      }
    }
  }
  const f = normalizeIsoDate(dateFrom);
  const t = normalizeIsoDate(dateTo);
  if (f && t && f <= t) {
    const startYm = `${f.slice(0, 4)}${f.slice(5, 7)}`;
    for (let i = 1; i <= lookbackMonths; i++) {
      const prev = shiftMonthKey(startYm, -i);
      if (prev) out.add(prev);
    }
    let y = Number(f.slice(0, 4));
    let m = Number(f.slice(5, 7));
    const endY = Number(t.slice(0, 4));
    const endM = Number(t.slice(5, 7));
    let guard = 0;
    while ((y < endY || (y === endY && m <= endM)) && guard < 18) {
      out.add(`${y}${String(m).padStart(2, '0')}`);
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
      guard += 1;
    }
  } else if (f) {
    const ym = `${f.slice(0, 4)}${f.slice(5, 7)}`;
    out.add(ym);
    for (let i = 1; i <= lookbackMonths; i++) {
      const prev = shiftMonthKey(ym, -i);
      if (prev) out.add(prev);
    }
  } else if (t) {
    const ym = `${t.slice(0, 4)}${t.slice(5, 7)}`;
    out.add(ym);
    for (let i = 1; i <= Math.max(1, lookbackMonths); i++) {
      const prev = shiftMonthKey(ym, -i);
      if (prev) out.add(prev);
    }
  }
  return Array.from(out);
}

function normalizeRequestedAccountGroups(body = {}) {
  const raw = body?.accountGroups ?? body?.accountGroup ?? '';
  const list = Array.isArray(raw)
    ? raw
    : String(raw || '').split(/[,;]/);
  const valid = new Set();
  for (const item of list) {
    const norm = normalizeAccountGroup(item);
    if (norm && ACCOUNT_GROUP_BITS[norm]) {
      valid.add(norm);
    }
  }
  return Array.from(valid);
}

function extractHotelCheckInDatesFromItems(items = []) {
  const activeSet = new Set();
  const cancelledSet = new Set();
  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it || String(it.serviceType || 'hotel').toLowerCase() !== 'hotel') continue;
    const isCancelled = it.itemStatus === OPS_ITEM_STATUSES.CANCELLED;
    const targetSet = isCancelled ? cancelledSet : activeSet;
    const mainCi = normalizeIsoDate(it.checkIn);
    if (mainCi) targetSet.add(mainCi);
    if (Array.isArray(it.roomLines)) {
      for (const rl of it.roomLines) {
        const rlCi = normalizeIsoDate(rl?.checkIn);
        if (rlCi) targetSet.add(rlCi);
      }
    }
  }
  return {
    activeHotelCheckIns: Array.from(activeSet).sort(),
    cancelledHotelCheckIns: Array.from(cancelledSet).sort()
  };
}

export function summarizeRoomLinesForDiff(roomLines = []) {
  return (Array.isArray(roomLines) ? roomLines : []).map((ln) => {
    const name = sanitizeOpsText(ln?.roomName || ln?.label || '', 60);
    const qty = Math.max(0, Number(ln?.qty ?? ln?.rooms ?? 1) || 0);
    const nights = Math.max(1, Number(ln?.nights) || 1);
    const bed = normalizeBedType(ln?.bedType || ln?.bedPreference || '');
    const eb = (ln?.hasExtraBed === true || ln?.extraBed === true || Number(ln?.extraBedQty || 0) > 0)
      ? Math.max(1, Math.floor(Number(ln?.extraBedQty) || 1))
      : 0;
    const bedCfgSig = Array.isArray(ln?.bedConfigs) && ln.bedConfigs.length > 0
      ? formatBedConfigsSummaryViServer(ln)
      : '';
    const net = ln?.netStatus === 'missing' || ln?.unitNet === null || ln?.unitNet === undefined || ln?.unitNet === ''
      ? 'Chờ NET'
      : String(Math.round(Number(ln.unitNet) || 0));
    return bedCfgSig
      ? `${name}|${qty}|${nights}|${bed}|${eb}|${net}|cfg:${bedCfgSig}`
      : `${name}|${qty}|${nights}|${bed}|${eb}|${net}`;
  }).join(';');
}

function summarizeSurchargesForDiff(surcharges = []) {
  return (Array.isArray(surcharges) ? surcharges : []).map((sc) => {
    const label = sanitizeOpsText(sc?.label || sc?.type || '', 60);
    const qty = Math.max(0, Number(sc?.qty ?? 1) || 0);
    const net = sc?.netStatus === 'missing' || sc?.unitNet === null || sc?.unitNet === undefined || sc?.unitNet === ''
      ? 'Chờ NET'
      : String(Math.round(Number(sc.unitNet) || 0));
    return `${label}|${qty}|${net}`;
  }).join(';');
}

function computeCanonicalOrderDiffs({ prevOrder = null, nextOrder = {}, prevItems = [], nextItems = [], affectedItemId = '', actionHint = '' } = {}) {
  const diffs = [];
  if (prevOrder && typeof prevOrder === 'object') {
    const oldRec = Math.max(0, Math.round(Number(prevOrder.totalReceivable) || 0));
    const newRec = Math.max(0, Math.round(Number(nextOrder.totalReceivable) || 0));
    if (oldRec !== newRec) {
      diffs.push(`Tổng thu: ${formatVndOps(oldRec)} -> ${formatVndOps(newRec)}`);
    }
    if (String(prevOrder.guestRepName || '') !== String(nextOrder.guestRepName || '')) {
      diffs.push(`Tên khách: "${prevOrder.guestRepName || ''}" -> "${nextOrder.guestRepName || ''}"`);
    }
    if (String(prevOrder.guestPhone || '') !== String(nextOrder.guestPhone || '')) {
      diffs.push(`SĐT khách: ${prevOrder.guestPhone || 'Trống'} -> ${nextOrder.guestPhone || 'Trống'}`);
    }
    if (String(prevOrder.ctvName || '') !== String(nextOrder.ctvName || '')) {
      diffs.push(`CTV: ${prevOrder.ctvName || 'Trống'} -> ${nextOrder.ctvName || 'Trống'}`);
    }
    if (String(prevOrder.branchCode || prevOrder.branch || '') !== String(nextOrder.branchCode || nextOrder.branch || '')) {
      diffs.push(`Chi nhánh: ${prevOrder.branchCode || prevOrder.branch || ''} -> ${nextOrder.branchCode || nextOrder.branch || ''}`);
    }
    if (String(prevOrder.salesEmail || '') !== String(nextOrder.salesEmail || '')) {
      diffs.push(`NVPT: ${prevOrder.salesName || prevOrder.salesEmail || ''} -> ${nextOrder.salesName || nextOrder.salesEmail || ''}`);
    }
    if (String(prevOrder.internalNote || '') !== String(nextOrder.internalNote || '')) {
      diffs.push('Cập nhật ghi chú nội bộ');
    }
  }

  const prevMap = new Map((Array.isArray(prevItems) ? prevItems : []).map((it) => [it.itemId, it]));
  const targetItems = affectedItemId
    ? (Array.isArray(nextItems) ? nextItems : []).filter((it) => it.itemId === affectedItemId)
    : (Array.isArray(nextItems) ? nextItems : []);

  let serviceName = '';
  for (const nextIt of targetItems) {
    const prevIt = prevMap.get(nextIt.itemId) || null;
    const svcLabel = sanitizeOpsText(nextIt.supplierName || nextIt.title || nextIt.itemId || 'Dịch vụ', 60);
    if (!serviceName) serviceName = svcLabel;

    if (!prevIt) {
      const range = nextIt.checkIn ? ` (${nextIt.checkIn}${nextIt.checkOut ? ` - ${nextIt.checkOut}` : ''})` : '';
      diffs.push(`Thêm dịch vụ ${svcLabel}${range}`);
      continue;
    }

    if (prevIt.itemStatus !== OPS_ITEM_STATUSES.CANCELLED && nextIt.itemStatus === OPS_ITEM_STATUSES.CANCELLED) {
      const feePart = Number(nextIt.cancelFeeVnd || 0) > 0 ? ` · Phí hủy ${formatVndOps(nextIt.cancelFeeVnd)}` : '';
      diffs.push(`Hủy dịch vụ ${svcLabel}${feePart}`);
      continue;
    }

    if (String(prevIt.supplierName || '') !== String(nextIt.supplierName || '')) {
      diffs.push(`Dịch vụ: "${prevIt.supplierName || ''}" -> "${nextIt.supplierName || ''}"`);
    }
    if (String(prevIt.checkIn || '') !== String(nextIt.checkIn || '') || String(prevIt.checkOut || '') !== String(nextIt.checkOut || '')) {
      diffs.push(`Ngày lưu trú (${svcLabel}): ${prevIt.checkIn || '?'}–${prevIt.checkOut || '?'} -> ${nextIt.checkIn || '?'}–${nextIt.checkOut || '?'}`);
    }
    if (String(prevIt.supplierCodeRef || '') !== String(nextIt.supplierCodeRef || '')) {
      diffs.push(`Mã CODE (${svcLabel}): ${prevIt.supplierCodeRef || 'Trống'} -> ${nextIt.supplierCodeRef || 'Trống'}`);
    }
    const oldRoomsSig = summarizeRoomLinesForDiff(prevIt.roomLines);
    const newRoomsSig = summarizeRoomLinesForDiff(nextIt.roomLines);
    const oldNetLabel = Number(prevIt.netMissingCount || 0) > 0 ? 'Chờ NET' : formatVndOps(prevIt.itemNetTotal || 0);
    const newNetLabel = Number(nextIt.netMissingCount || 0) > 0 ? 'Chờ NET' : formatVndOps(nextIt.itemNetTotal || 0);
    if (oldRoomsSig !== newRoomsSig || oldNetLabel !== newNetLabel) {
      const oldBedsDesc = (Array.isArray(prevIt.roomLines) ? prevIt.roomLines : [])
        .map((ln) => {
          const cfg = formatBedConfigsSummaryViServer(ln);
          const rn = sanitizeOpsText(ln?.roomName || ln?.label || '', 40);
          return cfg ? `${rn ? `${rn}: ` : ''}${cfg}` : '';
        })
        .filter(Boolean)
        .join('; ');
      const newBedsDesc = (Array.isArray(nextIt.roomLines) ? nextIt.roomLines : [])
        .map((ln) => {
          const cfg = formatBedConfigsSummaryViServer(ln);
          const rn = sanitizeOpsText(ln?.roomName || ln?.label || '', 40);
          return cfg ? `${rn ? `${rn}: ` : ''}${cfg}` : '';
        })
        .filter(Boolean)
        .join('; ');
      if (oldBedsDesc !== newBedsDesc && (oldBedsDesc || newBedsDesc)) {
        diffs.push(`Cấu hình giường (${svcLabel}): ${oldBedsDesc || 'Mặc định'} -> ${newBedsDesc || 'Mặc định'}`);
      }
      diffs.push(`Hạng phòng / NET (${svcLabel}): ${oldNetLabel} -> ${newNetLabel}`);
    }
    const oldScSig = summarizeSurchargesForDiff(prevIt.surcharges);
    const newScSig = summarizeSurchargesForDiff(nextIt.surcharges);
    if (oldScSig !== newScSig) {
      diffs.push(`Phụ thu (${svcLabel}) thay đổi`);
    }
    const oldPax = `${Number(prevIt.adults || 0)}NL/${Number(prevIt.children || 0)}TE/${Number(prevIt.infants || 0)}EB`;
    const newPax = `${Number(nextIt.adults || 0)}NL/${Number(nextIt.children || 0)}TE/${Number(nextIt.infants || 0)}EB`;
    if (oldPax !== newPax) {
      diffs.push(`Số khách (${svcLabel}): ${oldPax} -> ${newPax}`);
    }
    if (String(prevIt.supplierNote || '') !== String(nextIt.supplierNote || '')) {
      diffs.push(`Ghi chú NCC (${svcLabel}) thay đổi`);
    }
  }

  if (diffs.length === 0 && actionHint === 'confirm_cancel' && prevOrder?.status !== nextOrder?.status) {
    diffs.push(`Trạng thái đơn: ${prevOrder?.status || ''} -> ${nextOrder?.status || ''}`);
  }

  return { diffs, serviceName };
}

async function allocateNextOrderCommentIdInTx(tx, env, dataEnv, orderCode) {
  const counterId = `${dataEnv}_CMT_${orderCode}`;
  const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
  const cMap = await tx.batchGet([counterName]);
  const existing = cMap.get(counterName);
  const cur = existing?.exists ? existing.data : {};
  const prevSeq = Math.max(0, Math.floor(Number(cur.currentSeq) || 0));
  let candidateStart = prevSeq + 1;

  let chosenSeq = null;
  let chosenId = '';
  for (let windowIdx = 0; windowIdx < 3 && !chosenId; windowIdx++) {
    const seqs = [];
    const ids = [];
    const names = [];
    for (let i = 0; i < 8; i++) {
      const seq = candidateStart + i;
      const cid = buildCommentDocId(orderCode, seq);
      seqs.push(seq);
      ids.push(cid);
      names.push(fsDocName(env, OPS_COLLECTIONS.ORDER_COMMENTS, cid));
    }
    const snap = await tx.batchGet(names);
    for (let i = 0; i < names.length; i++) {
      const hit = snap.get(names[i]);
      if (!hit || hit.exists !== true) {
        chosenSeq = seqs[i];
        chosenId = ids[i];
        break;
      }
    }
    candidateStart += 8;
  }

  if (!chosenId) {
    chosenSeq = prevSeq + 1;
    chosenId = buildCommentDocId(orderCode, chosenSeq);
  }

  const nowIso = new Date().toISOString();
  tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv,
    prefix: `CMT-${orderCode}-`,
    startNumber: 1,
    currentSeq: chosenSeq,
    updatedAt: nowIso
  });

  return { commentId: chosenId, seq: chosenSeq };
}

const ALLOWED_COMMENT_CHANGE_SOURCES = new Set(['manual', 'ai_accepted', 'ai_suggested', 'system']);

function normalizeCommentChangeSource(raw, fallback = 'manual') {
  const clean = String(raw || '').trim().toLowerCase();
  return ALLOWED_COMMENT_CHANGE_SOURCES.has(clean) ? clean : fallback;
}

async function appendAutoDiffCommentInTx(tx, env, {
  actor,
  prevOrder,
  nextOrder,
  prevItems = [],
  nextItems = [],
  affectedItemId = '',
  actionHint = '',
  changeSource = 'manual',
  nowIso
}) {
  const { diffs, serviceName } = computeCanonicalOrderDiffs({
    prevOrder,
    nextOrder,
    prevItems,
    nextItems,
    affectedItemId,
    actionHint
  });
  if (!diffs.length) return null;

  const orderCode = String(nextOrder.orderCode || '').toUpperCase();
  const dataEnv = nextOrder.dataEnv === 'live' ? 'live' : 'pilot';
  const resolvedChangeSource = normalizeCommentChangeSource(changeSource, 'manual');
  const { commentId } = await allocateNextOrderCommentIdInTx(tx, env, dataEnv, orderCode);
  const summaryBody = `${actor?.name || actor?.email || 'Hệ thống'} đã cập nhật đơn: ${diffs.join(' · ')}`;

  const commentDoc = {
    commentId,
    orderCode,
    dataEnv,
    commentType: 'system_diff',
    changeSource: resolvedChangeSource,
    body: sanitizeOpsText(summaryBody, 1200),
    changedFields: diffs,
    itemId: affectedItemId || '',
    serviceName,
    authorEmail: actor?.email || '',
    authorName: actor?.name || '',
    authorRole: actor?.staffRole || '',
    readBy: actor?.email ? [actor.email] : [],
    createdAt: nowIso
  };
  tx.set(OPS_COLLECTIONS.ORDER_COMMENTS, commentId, commentDoc);

  // Web notifications only (0 emails)
  const qOrder = encodeURIComponent(orderCode);
  const qCmt = encodeURIComponent(commentId);
  const linkUrl = `/KLV?order=${qOrder}&comment=${qCmt}`;
  const salesEmail = String(nextOrder.salesEmail || '').trim().toLowerCase();
  const actorEmail = String(actor?.email || '').trim().toLowerCase();

  if (salesEmail && salesEmail !== actorEmail) {
    const nId = cleanOpsDocId(`ntf_${Date.now()}_${orderCode}_s_${Math.random().toString(36).slice(2, 6)}`, 96);
    tx.set(OPS_COLLECTIONS.NOTIFICATIONS, nId, {
      notificationId: nId,
      dataEnv,
      type: 'order_system_diff',
      orderCode,
      commentId,
      title: `Cập nhật đơn · ${orderCode}`,
      message: sanitizeOpsText(summaryBody, 240),
      targetEmail: salesEmail,
      targetRole: '',
      branchCode: nextOrder.branchCode || '',
      actorEmail,
      actorName: actor?.name || actorEmail,
      isRead: false,
      readBy: [],
      linkUrl,
      createdAt: nowIso
    });
  }

  if (!actor?.isStrictAccountant) {
    const nId = cleanOpsDocId(`ntf_${Date.now()}_${orderCode}_a_${Math.random().toString(36).slice(2, 6)}`, 96);
    tx.set(OPS_COLLECTIONS.NOTIFICATIONS, nId, {
      notificationId: nId,
      dataEnv,
      type: 'order_system_diff',
      orderCode,
      commentId,
      title: `Cập nhật đơn · ${orderCode}`,
      message: sanitizeOpsText(summaryBody, 240),
      targetEmail: '',
      targetRole: 'accountant',
      branchCode: nextOrder.branchCode || '',
      actorEmail,
      actorName: actor?.name || actorEmail,
      isRead: false,
      readBy: [],
      linkUrl,
      createdAt: nowIso
    });
  }

  return commentDoc;
}

/**
 * v6.8.20 (#6*): bookingDate 3-state helper.
 * - undefined / null / '' => { provided: false|true, value: '' } (caller decides default)
 * - 'YYYY-MM-DD' valid calendar date => { ok: true, value }
 * - anything else => { ok: false }
 */
function parseBookingDateInput(rawValue) {
  const s = String(rawValue ?? '').trim();
  if (!s) return { ok: true, value: '' };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return { ok: false, value: '' };
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const u = new Date(Date.UTC(y, mo - 1, d));
  if (u.getUTCFullYear() !== y || u.getUTCMonth() !== mo - 1 || u.getUTCDate() !== d) return { ok: false, value: '' };
  return { ok: true, value: s };
}

function resolveCreateBookingDate(rawValue, nowMs = Date.now()) {
  if (rawValue !== undefined && rawValue !== null && String(rawValue).trim() !== '') {
    const parsed = parseBookingDateInput(rawValue);
    if (!parsed.ok) return { ok: false, value: '', stamp: null };
  }
  const stamp = stampImmutableBookingDate(nowMs);
  return { ok: true, value: stamp.bookingDate, stamp };
}

function invalidBookingDateResponse(corsHeaders) {
  return jsonResponse(
    { ok: false, error: 'INVALID_BOOKING_DATE', message: 'Ngày booking phải đúng định dạng YYYY-MM-DD và là ngày hợp lệ.' },
    400,
    corsHeaders
  );
}

function validateItemsRoomsCountOrError(items = [], corsHeaders = {}) {
  const list = Array.isArray(items) ? items : [];
  for (let idx = 0; idx < list.length; idx += 1) {
    const it = list[idx];
    if (!it || typeof it !== 'object') continue;
    const svcType = normalizeServiceType(it.serviceType, 'hotel');
    if (svcType === 'hotel' && it.roomsCount !== undefined && it.roomsCount !== null && it.roomsCount !== '') {
      const n = Number(it.roomsCount);
      if (!Number.isInteger(n) || n <= 0) {
        return jsonResponse(
          {
            ok: false,
            error: 'INVALID_ROOMS_COUNT',
            message: 'Số phòng phải là số nguyên dương lớn hơn 0.'
          },
          400,
          corsHeaders
        );
      }
    }
    if (svcType === 'hotel' && Array.isArray(it.roomLines) && it.roomLines.length > 0) {
      let totalRoomQty = 0;
      for (const rl of it.roomLines) {
        if (!rl || typeof rl !== 'object') continue;
        const rawQty = rl.qty !== undefined ? rl.qty : rl.rooms;
        if (rawQty !== undefined && rawQty !== null && rawQty !== '') {
          const q = Number(rawQty);
          if (!Number.isInteger(q) || q <= 0) {
            return jsonResponse(
              {
                ok: false,
                error: 'INVALID_ROOMS_COUNT',
                message: 'Số lượng phòng trên từng hạng phòng phải là số nguyên dương lớn hơn 0.'
              },
              400,
              corsHeaders
            );
          }
          totalRoomQty += q;
        } else {
          totalRoomQty += 1;
        }
      }
      if (totalRoomQty <= 0) {
        return jsonResponse(
          {
            ok: false,
            error: 'INVALID_ROOMS_COUNT',
            message: 'Tổng số phòng khách sạn phải lớn hơn 0.'
          },
          400,
          corsHeaders
        );
      }
    }
  }
  return null;
}

const CHILD_AGES_RAW_MAX = 240;

function agesFromCompactText(text) {
  const norm = normalizeChildAgesText(text);
  return norm ? norm.split(',').map((t) => Number(t)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 17) : [];
}

/**
 * v6.8.20 (#4): 3-layer child ages stored on item.
 * - childAgesRaw: exactly what Sales typed (trimmed, <= 240 chars) -- email preview / form roundtrip only
 * - childAgesEntries: safe normalized entries derived server-side (never trusted from client)
 * - childAgesPublic: integer ages 0..17 only (zero birthdate strings)
 * - childAgesText: legacy compact CSV (backward compatible)
 */
function resolveChildAgesLayers(raw, prev, checkIn) {
  const rawHasRaw = raw.childAgesRaw !== undefined;
  const rawHasText = raw.childAgesText !== undefined || raw.childAges !== undefined;
  const prevRaw = String(prev.childAgesRaw || '').trim();

  if (rawHasRaw) {
    const childAgesRaw = String(raw.childAgesRaw ?? '').trim().slice(0, CHILD_AGES_RAW_MAX);
    if (!childAgesRaw) {
      const legacy = rawHasText ? normalizeChildAgesText(raw.childAgesText ?? raw.childAges ?? '') : '';
      return {
        childAgesRaw: '',
        childAgesEntries: [],
        childAgesPublic: agesFromCompactText(legacy),
        childAgesText: legacy
      };
    }
    const parsed = parseChildAgesAndBirthdates(childAgesRaw, { expectedCount: null, checkInDate: checkIn });
    if (!parsed.ok) {
      throw Object.assign(new Error(parsed.errors[0] || 'Tuổi / ngày sinh trẻ em không hợp lệ.'), {
        status: 400,
        code: 'CHILD_AGES_INVALID'
      });
    }
    return {
      childAgesRaw,
      childAgesEntries: parsed.childAgesEntries,
      childAgesPublic: parsed.childAgesPublic,
      childAgesText: rawHasText ? normalizeChildAgesText(raw.childAgesText ?? raw.childAges ?? '') : parsed.agesCsv
    };
  }

  if (rawHasText) {
    // Legacy payload (text only): no typed raw string exists, keep layers consistent and birthdate-free.
    const legacy = normalizeChildAgesText(raw.childAgesText ?? raw.childAges ?? '');
    return {
      childAgesRaw: '',
      childAgesEntries: [],
      childAgesPublic: agesFromCompactText(legacy),
      childAgesText: legacy
    };
  }

  if (prevRaw) {
    const parsedPrev = parseChildAgesAndBirthdates(prevRaw, { expectedCount: null, checkInDate: checkIn });
    if (parsedPrev.ok && parsedPrev.childAgesEntries.length) {
      return {
        childAgesRaw: prevRaw,
        childAgesEntries: parsedPrev.childAgesEntries,
        childAgesPublic: parsedPrev.childAgesPublic,
        childAgesText: normalizeChildAgesText(prev.childAgesText ?? prev.childAges ?? '') || parsedPrev.agesCsv
      };
    }
  }

  const legacyPrev = normalizeChildAgesText(prev.childAgesText ?? prev.childAges ?? '');
  const prevEntries = Array.isArray(prev.childAgesEntries) ? prev.childAgesEntries : [];
  const prevPublic = Array.isArray(prev.childAgesPublic)
    ? prev.childAgesPublic.filter((n) => Number.isInteger(n) && n >= 0 && n <= 17)
    : agesFromCompactText(legacyPrev);
  return {
    childAgesRaw: prevRaw,
    childAgesEntries: prevEntries,
    childAgesPublic: prevPublic,
    childAgesText: legacyPrev
  };
}

/**
 * v6.8.20 (#4): carry the CTV request child-age layers into an order item.
 * Raw is forwarded only if it parses (a stale/invalid CTV string must never block claiming the request);
 * entries are always re-derived server-side by normalizeItemInput.
 */
function carryCtvChildAges(primary, ctvReq, checkIn) {
  const pick = (k) => (primary && primary[k] !== undefined && primary[k] !== null && primary[k] !== '')
    ? primary[k]
    : (ctvReq ? ctvReq[k] : undefined);
  const rawStr = String(pick('childAgesRaw') ?? '').trim().slice(0, CHILD_AGES_RAW_MAX);
  const out = {};
  if (rawStr) {
    const parsed = parseChildAgesAndBirthdates(rawStr, { expectedCount: null, checkInDate: checkIn });
    if (parsed.ok) out.childAgesRaw = rawStr;
  }
  const pub = pick('childAgesPublic');
  if (Array.isArray(pub)) {
    const ints = pub.filter((n) => Number.isInteger(n) && n >= 0 && n <= 17);
    if (ints.length) out.childAgesPublicFallback = ints.join(',');
  }
  return out;
}

async function assertCatalogSuppliersForItemsInTx(env, saToken, fetcher, {
  body = {},
  rawItemsInput = [],
  prevItemsById = new Map(),
  supplierLookup = new Map()
} = {}) {
  if (body?.strictCatalogSupplier === false) return;
  const items = Array.isArray(rawItemsInput) ? rawItemsInput : [];
  if (!items.length) return;

  const missingErrors = [];
  const notFoundErrors = [];

  for (let idx = 0; idx < items.length; idx += 1) {
    const raw = items[idx];
    if (!raw || typeof raw !== 'object') continue;
    const reqItemId = cleanOpsDocId(raw.itemId || '', 96);
    const prevItem = (reqItemId && prevItemsById instanceof Map) ? (prevItemsById.get(reqItemId) || null) : null;
    const svcType = normalizeServiceType(raw.serviceType ?? prevItem?.serviceType, 'hotel');
    if (!isCatalogSupplierRequiredForServiceType(svcType)) continue;

    const supCode = cleanOpsDocId(raw.supplierCode ?? prevItem?.supplierCode ?? '', 40).toUpperCase();
    const allowLegacy = Boolean(body?.allowLegacyTempSupplier === true || raw.allowLegacyTempSupplier === true);
    const isUnchangedLegacyTemp = Boolean(
      prevItem
      && !prevItem.supplierCode
      && prevItem.tempSupplierName
      && !supCode
      && (raw.tempSupplierName === undefined || sanitizeOpsText(raw.tempSupplierName, 160) === sanitizeOpsText(prevItem.tempSupplierName, 160))
    );

    if (!supCode) {
      if (!allowLegacy && !isUnchangedLegacyTemp) {
        missingErrors.push({ index: idx, serviceType: svcType });
      }
      continue;
    }

    const foundSup = supplierLookup instanceof Map ? supplierLookup.get(supCode) : null;
    if (!foundSup || foundSup.active === false) {
      notFoundErrors.push({ index: idx, serviceType: svcType, supplierCode: supCode });
    }
  }

  if (missingErrors.length === 0 && notFoundErrors.length === 0) return;

  let shouldEnforce = body?.strictCatalogSupplier === true || (supplierLookup instanceof Map && supplierLookup.size > 0);
  if (!shouldEnforce) {
    const probe = await fsListCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 1 }, fetcher)
      .catch(() => ({ docs: [] }));
    shouldEnforce = Array.isArray(probe?.docs) && probe.docs.length > 0;
  }
  if (!shouldEnforce) return;

  if (missingErrors.length > 0) {
    throw Object.assign(
      new Error('Dịch vụ chính/đoàn bắt buộc chọn Nhà cung cấp có thật trong danh mục. Vui lòng nhờ Phòng Sản phẩm bổ sung NCC trước.'),
      {
        status: 400,
        code: 'SUPPLIER_CATALOG_REQUIRED',
        extra: { serviceType: missingErrors[0].serviceType, itemIndex: missingErrors[0].index }
      }
    );
  }

  const firstMissing = notFoundErrors[0];
  throw Object.assign(
    new Error(`Không tìm thấy Nhà cung cấp mã ${firstMissing.supplierCode} trong danh mục. Vui lòng nhờ Phòng Sản phẩm bổ sung NCC trước.`),
    {
      status: 400,
      code: 'SUPPLIER_NOT_FOUND_IN_CATALOG',
      extra: { supplierCode: firstMissing.supplierCode, serviceType: firstMissing.serviceType, itemIndex: firstMissing.index }
    }
  );
}

async function applySupplierVouchersToItemsInTx(tx, env, {
  orderCode = '',
  rawItemsInput = [],
  normalizedItems = [],
  prevItemsById = new Map(),
  actor = {},
  dataEnv = 'pilot',
  nowMs = Date.now(),
  nowIso = new Date(nowMs).toISOString()
} = {}) {
  const claimedInTx = new Set();
  const out = [];

  for (let idx = 0; idx < normalizedItems.length; idx += 1) {
    const item = normalizedItems[idx];
    const raw = (Array.isArray(rawItemsInput) && rawItemsInput[idx] && typeof rawItemsInput[idx] === 'object')
      ? rawItemsInput[idx]
      : {};
    const prevItem = (prevItemsById instanceof Map && item?.itemId)
      ? (prevItemsById.get(item.itemId) || null)
      : null;

    const hasExplicitVoucherInput = (
      raw.supplierVouchers !== undefined
      || raw.supplierVoucherKeys !== undefined
      || raw.attachedSupplierVouchers !== undefined
    );

    if (!hasExplicitVoucherInput) {
      out.push(item);
      continue;
    }

    const rawVoucherList = raw.supplierVouchers !== undefined
      ? raw.supplierVouchers
      : (raw.attachedSupplierVouchers !== undefined ? raw.attachedSupplierVouchers : raw.supplierVoucherKeys);

    const normalizedReq = normalizeAttachedSupplierVoucherList(rawVoucherList, item.supplierCode || '');
    for (const reqV of normalizedReq) {
      if (claimedInTx.has(reqV.voucherKey)) {
        throw Object.assign(
          new Error(`Mã Voucher ${reqV.voucherCode || reqV.voucherKey} bị chọn trùng trên nhiều dịch vụ trong cùng đơn.`),
          { status: 409, code: 'SUPPLIER_VOUCHER_CONFLICT', payload: { voucherKey: reqV.voucherKey } }
        );
      }
      claimedInTx.add(reqV.voucherKey);
    }

    const prevVouchers = prevItem
      ? (prevItem.supplierVouchers || prevItem.attachedSupplierVouchers || prevItem.supplierVoucherKeys || [])
      : [];

    const attachRes = await attachSupplierVouchersInTx(tx, env, {
      orderCode,
      itemId: item.itemId,
      supplierCode: item.supplierCode || '',
      vouchers: rawVoucherList,
      prevVouchers,
      actor,
      dataEnv,
      nowMs,
      nowIso
    });

    out.push({
      ...item,
      supplierVouchers: attachRes.attachedVouchers,
      supplierVoucherKeys: attachRes.voucherKeys,
      supplierVoucherCodes: attachRes.voucherCodes,
      voucherEmailLine: attachRes.voucherEmailLine,
      createsBankStatement: false,
      addsToReceivable: false,
      ...(attachRes.disbursementMethod ? { disbursementMethod: attachRes.disbursementMethod } : {})
    });
  }

  return out;
}

function normalizeItemInput(raw = {}, { orderCode, itemId, existing = null, supplierLookup = null, nowIso, allowCancelStatusTransition = false }) {
  const prev = existing && typeof existing === 'object' ? existing : {};
  const serviceType = normalizeServiceType(raw.serviceType ?? prev.serviceType, 'hotel');
  const supplierCode = cleanOpsDocId(raw.supplierCode ?? prev.supplierCode ?? '', 40).toUpperCase();
  const sup = supplierLookup && supplierCode ? supplierLookup.get(supplierCode) : null;

  const checkIn = raw.checkIn !== undefined ? normalizeIsoDate(raw.checkIn) : String(prev.checkIn || '');
  const checkOut = raw.checkOut !== undefined ? normalizeIsoDate(raw.checkOut) : String(prev.checkOut || '');
  const computedNights = diffIsoNights(checkIn, checkOut);
  const nights = raw.nights !== undefined
    ? Math.max(1, Math.floor(Number(raw.nights) || computedNights || 1))
    : (computedNights || Math.max(1, Number(prev.nights) || 1));

  // bookingEmailOverride stays strictly scoped to THIS order item — NEVER mutates ops_suppliers
  const bookingEmailOverride = raw.bookingEmailOverride !== undefined
    ? normalizeEmail(raw.bookingEmailOverride)
    : String(prev.bookingEmailOverride || '');
  const bookingCcOverride = raw.bookingCcOverride !== undefined
    ? normalizeEmailListField(raw.bookingCcOverride)
    : normalizeEmailListField(prev.bookingCcOverride || []);
  const resolveEligibleSupplierBookingEmail = (supplierRec) => {
    if (!supplierRec || typeof supplierRec !== 'object') return '';
    const sanitized = sanitizeSupplierBookingToAndCc(supplierRec.bookingEmail || '', '');
    if (!sanitized.to) return '';
    const rawStatus = sanitizeOpsText(supplierRec.emailVerifiedStatus || supplierRec.emailStatus || '', 80);
    const eligible = rawStatus
      ? isAutoFillEligibleSupplierEmailStatus(rawStatus)
      : supplierRec.emailVerified === true;
    return eligible ? sanitized.to : '';
  };
  const verifiedSupplierEmail = raw.verifiedSupplierEmail !== undefined
    ? sanitizeSupplierBookingToAndCc(raw.verifiedSupplierEmail, '').to
    : (sanitizeSupplierBookingToAndCc(prev.verifiedSupplierEmail || '', '').to || resolveEligibleSupplierBookingEmail(sup));

  const facilityId = raw.facilityId !== undefined
    ? cleanOpsDocId(raw.facilityId, 96)
    : cleanOpsDocId(prev.facilityId || sup?.facilityId || '', 96);
  const rawTempSupplierName = raw.tempSupplierName !== undefined
    ? sanitizeOpsText(raw.tempSupplierName, 160)
    : sanitizeOpsText(prev.tempSupplierName || '', 160);
  const tempSupplierName = supplierCode ? '' : rawTempSupplierName;
  const supplierPendingMapping = Boolean(!supplierCode && tempSupplierName);

  const explicitSupplierName = raw.supplierName !== undefined ? sanitizeOpsText(raw.supplierName, 160) : '';
  const supplierName = explicitSupplierName
    || (raw.supplierCode !== undefined && sup?.name ? sanitizeOpsText(sup.name, 160) : '')
    || tempSupplierName
    || sanitizeOpsText(prev.supplierName ?? sup?.name ?? raw.title ?? '', 160);
  const title = sanitizeOpsText(raw.title ?? prev.title ?? supplierName ?? 'Dich vu', 160);

  const prevRoomLines = Array.isArray(prev.roomLines) ? prev.roomLines : [];
  const rawRoomLines = raw.roomLines !== undefined
    ? (Array.isArray(raw.roomLines) ? raw.roomLines : [])
    : prevRoomLines;
  if (raw.roomLines !== undefined && serviceType === 'hotel') {
    const bedCfgCheck = validateRoomLinesBedConfigs(rawRoomLines, serviceType);
    if (!bedCfgCheck.ok) {
      throw Object.assign(
        new Error(bedCfgCheck.errors[0] || 'Tổng phân bổ loại giường chưa khớp tổng số phòng.'),
        { status: 400, code: 'INVALID_BED_CONFIGS_SUM', extra: { errors: bedCfgCheck.errors } }
      );
    }
  }
  const roomLines = normalizeRoomLinesInput(rawRoomLines, serviceType, prevRoomLines);
  const surcharges = raw.surcharges !== undefined
    ? (Array.isArray(raw.surcharges) ? raw.surcharges : [])
    : (Array.isArray(prev.surcharges) ? prev.surcharges : []);

  const childLayers = resolveChildAgesLayers(raw, prev, checkIn);
  const childAgesText = childLayers.childAgesText;

  const isGroupCommission = isGroupCommissionServiceType(serviceType);
  const rawSellProbe = {
    ...prev,
    ...raw,
    serviceType,
    nights,
    checkIn,
    checkOut,
    roomLines,
    surcharges,
    roomsCount: serviceType === 'hotel'
      ? (raw.roomsCount !== undefined ? Math.max(0, Math.floor(Number(raw.roomsCount) || 0)) : Number(prev.roomsCount || 0))
      : 0
  };
  const explicitRawSell = raw.sellingAmount !== undefined && raw.sellingAmount !== null && String(raw.sellingAmount).trim() !== ''
    ? Math.max(0, Math.round(Number(raw.sellingAmount) || 0))
    : null;
  const lineLevelSellCalc = computeItemSellPriceSummary(rawSellProbe, { lineLevelOnly: true });
  const fullItemSellCalc = computeItemSellPriceSummary(rawSellProbe);
  const sellingAmount = isGroupCommission
    ? 0
    : (lineLevelSellCalc.hasSell
      ? lineLevelSellCalc.sellTotal
      : (explicitRawSell !== null
        ? explicitRawSell
        : (fullItemSellCalc.hasSell
          ? fullItemSellCalc.sellTotal
          : Math.max(0, Math.round(Number(prev.sellingAmount) || 0)))));

  const resolvedNetAmount = raw.netAmount !== undefined
    ? raw.netAmount
    : (isGroupCommission && (raw.commissionAmount !== undefined || raw.groupCommissionVnd !== undefined)
      ? (raw.commissionAmount ?? raw.groupCommissionVnd)
      : prev.netAmount);
  const resolvedUnitNet = raw.unitNet !== undefined
    ? raw.unitNet
    : (isGroupCommission && resolvedNetAmount !== undefined && prev.unitNet === undefined
      ? resolvedNetAmount
      : prev.unitNet);

  const catalogProductId = raw.catalogProductId !== undefined
    ? cleanOpsDocId(raw.catalogProductId, 64)
    : cleanOpsDocId(prev.catalogProductId || '', 64);
  const catalogProductName = raw.catalogProductName !== undefined
    ? sanitizeOpsText(raw.catalogProductName, 160)
    : sanitizeOpsText(prev.catalogProductName || '', 160);
  const productDescription = raw.productDescription !== undefined
    ? sanitizeOpsText(raw.productDescription, 500)
    : sanitizeOpsText(prev.productDescription || '', 500);

  const preservedVouchers = Array.isArray(prev.supplierVouchers) ? prev.supplierVouchers : [];
  const preservedVoucherKeys = Array.isArray(prev.supplierVoucherKeys)
    ? prev.supplierVoucherKeys
    : preservedVouchers.map((v) => v?.voucherKey).filter(Boolean);
  const preservedVoucherCodes = Array.isArray(prev.supplierVoucherCodes)
    ? prev.supplierVoucherCodes
    : preservedVouchers.map((v) => v?.voucherCode).filter(Boolean);
  const preservedVoucherEmailLine = typeof prev.voucherEmailLine === 'string' && prev.voucherEmailLine
    ? prev.voucherEmailLine
    : buildSupplierVoucherEmailLine(preservedVouchers);

  const validStatuses = Object.values(OPS_ITEM_STATUSES);
  const prevStatus = String(prev.itemStatus || '').trim().toLowerCase();
  const hasExplicitStatus = raw.itemStatus !== undefined && raw.itemStatus !== null && String(raw.itemStatus).trim() !== '';
  const explicitRequestedStatus = hasExplicitStatus ? String(raw.itemStatus).trim().toLowerCase() : '';
  if (!allowCancelStatusTransition) {
    // v6.11.97 (Mục 11a): Strictly block cancel/uncancel status transitions through upsert/normalize — MUST use confirm_cancel / uncancel_order (col CM).
    if (
      (explicitRequestedStatus === OPS_ITEM_STATUSES.CANCELLED && prevStatus !== OPS_ITEM_STATUSES.CANCELLED)
      || (prevStatus === OPS_ITEM_STATUSES.CANCELLED && hasExplicitStatus && explicitRequestedStatus !== OPS_ITEM_STATUSES.CANCELLED)
    ) {
      throw Object.assign(
        new Error('Không được hủy hoặc hoàn hủy dịch vụ qua lưu sửa đơn. Mọi thao tác hủy / hoàn hủy bắt buộc đi qua confirm_cancel / uncancel_order (cột CM).'),
        { status: 403, code: 'CANCEL_REFUND_FORBIDDEN', extra: { missingPermission: 'canCancelRefundOrder' } }
      );
    }
  }
  const requestedStatus = String(raw.itemStatus ?? prev.itemStatus ?? OPS_ITEM_STATUSES.DRAFT_UNSENT).trim().toLowerCase();
  const itemStatus = validStatuses.includes(requestedStatus) ? requestedStatus : OPS_ITEM_STATUSES.DRAFT_UNSENT;

  const base = {
    ...prev,
    itemId,
    orderCode,
    serviceType,
    supplierCode,
    facilityId,
    tempSupplierName,
    supplierPendingMapping,
    supplierName,
    title,
    catalogProductId,
    catalogProductName,
    productDescription,
    checkIn,
    checkOut,
    nights,
    flightDate: raw.flightDate !== undefined ? normalizeIsoDate(raw.flightDate) : String(prev.flightDate || ''),
    serviceDate: raw.serviceDate !== undefined ? normalizeIsoDate(raw.serviceDate) : String(prev.serviceDate || ''),
    routeLabel: raw.routeLabel !== undefined ? sanitizeOpsText(raw.routeLabel, 120) : String(prev.routeLabel || ''),
    roomSummary: raw.roomSummary !== undefined ? sanitizeOpsText(raw.roomSummary, 200) : String(prev.roomSummary || ''),
    roomsCount: serviceType === 'hotel'
      ? (raw.roomsCount !== undefined ? Math.max(0, Math.floor(Number(raw.roomsCount) || 0)) : Number(prev.roomsCount || 0))
      : 0,
    ...(raw.ticketQty !== undefined || prev.ticketQty !== undefined
      ? { ticketQty: Math.max(0, Math.floor(Number(raw.ticketQty ?? prev.ticketQty ?? 0) || 0)) }
      : {}),
    ...(raw.quantity !== undefined || prev.quantity !== undefined
      ? { quantity: Math.max(0, Math.floor(Number(raw.quantity ?? prev.quantity ?? 0) || 0)) }
      : {}),
    ...(raw.qty !== undefined || prev.qty !== undefined
      ? { qty: Math.max(0, Math.floor(Number(raw.qty ?? prev.qty ?? 0) || 0)) }
      : {}),
    ...(raw.unitLabel !== undefined || prev.unitLabel !== undefined
      ? { unitLabel: sanitizeOpsText(raw.unitLabel ?? prev.unitLabel ?? '', 32) }
      : {}),
    adults: raw.adults !== undefined ? Math.max(0, Math.floor(Number(raw.adults) || 0)) : Number(prev.adults || 0),
    children: raw.children !== undefined ? Math.max(0, Math.floor(Number(raw.children) || 0)) : Number(prev.children || 0),
    infants: raw.infants !== undefined ? Math.max(0, Math.floor(Number(raw.infants) || 0)) : Number(prev.infants || 0),
    childAgesText,
    childAgesRaw: childLayers.childAgesRaw,
    childAgesEntries: childLayers.childAgesEntries,
    childAgesPublic: childLayers.childAgesPublic,
    paxSummary: raw.paxSummary !== undefined ? sanitizeOpsText(raw.paxSummary, 80) : String(prev.paxSummary || ''),
    roomLines,
    surcharges,
    sellingAmount,
    isGroupCommission,
    netAmount: resolvedNetAmount,
    unitNet: resolvedUnitNet,
    netStatus: raw.netStatus !== undefined ? raw.netStatus : prev.netStatus,
    supplierVouchers: preservedVouchers,
    supplierVoucherKeys: preservedVoucherKeys,
    supplierVoucherCodes: preservedVoucherCodes,
    voucherEmailLine: preservedVoucherEmailLine,
    createsBankStatement: false,
    addsToReceivable: false,
    bookingEmailOverride,
    bookingCcOverride,
    verifiedSupplierEmail,
    supplierNote: raw.supplierNote !== undefined ? sanitizeOpsText(raw.supplierNote, 1000) : String(prev.supplierNote || ''),
    internalNote: raw.internalNote !== undefined ? sanitizeOpsText(raw.internalNote, 1000) : String(prev.internalNote || ''),
    supplierCodeRef: prev.supplierCodeRef || (raw.supplierCodeRef ? sanitizeOpsText(raw.supplierCodeRef, 40).toUpperCase() : ''),
    uncDueAt: raw.uncDueAt !== undefined ? sanitizeOpsText(raw.uncDueAt, 40) : String(prev.uncDueAt || ''),
    uncFiles: Array.isArray(prev.uncFiles) ? prev.uncFiles : [],
    cancelHistory: Array.isArray(prev.cancelHistory) ? prev.cancelHistory : [],
    itemStatus,
    createdAt: prev.createdAt || nowIso,
    updatedAt: nowIso
  };
  return base;
}

function parsePositiveSellVnd(raw) {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'string' && raw.trim() === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

export function computeItemSellPriceSummary(item = {}, { lineLevelOnly = false } = {}) {
  if (!item || typeof item !== 'object' || item.isDeleted === true) {
    return { hasSell: false, sellTotal: 0 };
  }
  const st = String(item.itemStatus || item.status || '').trim().toLowerCase();
  if (st === OPS_ITEM_STATUSES.CANCELLED || st === 'deleted') {
    return { hasSell: false, sellTotal: 0 };
  }
  const serviceType = String(item.serviceType || 'hotel').trim().toLowerCase();
  if (isGroupCommissionServiceType(serviceType)) {
    return { hasSell: false, sellTotal: 0 };
  }
  const isHotel = serviceType === 'hotel';
  const defaultNights = Math.max(1, Number(item.nights) || diffIsoNights(item.checkIn, item.checkOut) || 1);

  let linesSum = 0;
  let hasLineSell = false;
  const roomLines = Array.isArray(item.roomLines) ? item.roomLines : [];
  for (const rl of roomLines) {
    if (!rl || typeof rl !== 'object') continue;
    const qty = Math.max(0, Number(rl.qty ?? rl.rooms ?? 1) || 0);
    const lineNights = isHotel
      ? Math.max(1, Number(rl.nights) || diffIsoNights(rl.checkIn || item.checkIn, rl.checkOut || item.checkOut) || defaultNights)
      : Math.max(1, Number(rl.nights ?? rl.days ?? 1) || 1);
    const unitSell = parsePositiveSellVnd(
      rl.sellPricePerNight ?? rl.unitSell ?? rl.unitSelling ?? rl.sellingPrice ?? rl.sellPrice
    );
    if (unitSell > 0 && qty > 0) {
      hasLineSell = true;
      linesSum += Math.round(unitSell * qty * lineNights);
      continue;
    }
    const lineTotal = parsePositiveSellVnd(rl.totalSellVnd ?? rl.lineSellTotal ?? rl.sellTotal);
    if (lineTotal > 0) {
      hasLineSell = true;
      linesSum += lineTotal;
    }
  }

  let surchargeSum = 0;
  let hasSurchargeSell = false;
  const surcharges = Array.isArray(item.surcharges) ? item.surcharges : [];
  for (const sc of surcharges) {
    if (!sc || typeof sc !== 'object') continue;
    const qty = Math.max(0, Number(sc.qty ?? 1) || 0);
    const scNights = Math.max(1, Number(sc.nights ?? sc.days ?? 1) || 1);
    const unitSell = parsePositiveSellVnd(
      sc.unitSell ?? sc.unitSelling ?? sc.sellingPrice ?? sc.sellPrice ?? sc.unitPrice
    );
    if (unitSell > 0 && qty > 0) {
      hasSurchargeSell = true;
      surchargeSum += Math.round(unitSell * qty * scNights);
      continue;
    }
    const scTotal = parsePositiveSellVnd(sc.totalSellVnd ?? sc.lineSellTotal ?? sc.sellTotal);
    if (scTotal > 0) {
      hasSurchargeSell = true;
      surchargeSum += scTotal;
    }
  }

  if (hasLineSell || hasSurchargeSell) {
    return { hasSell: true, sellTotal: linesSum + surchargeSum };
  }
  if (lineLevelOnly) {
    return { hasSell: false, sellTotal: 0 };
  }

  const perNightItemSell = parsePositiveSellVnd(item.sellPricePerNight);
  if (perNightItemSell > 0) {
    const roomsFromLines = roomLines.reduce((s, r) => s + Math.max(0, Number(r?.qty ?? r?.rooms ?? 0) || 0), 0);
    const rooms = Math.max(1, Number(item.roomsCount) || roomsFromLines || 1);
    return { hasSell: true, sellTotal: Math.round(perNightItemSell * rooms * defaultNights) };
  }

  const directSell = parsePositiveSellVnd(
    item.totalSellVnd
      ?? item.lineSellTotal
      ?? item.sellTotal
      ?? item.sellingAmount
      ?? item.sellAmount
      ?? item.unitSell
      ?? item.unitSelling
      ?? item.sellingPrice
      ?? item.sellPrice
  );
  if (directSell > 0) {
    return { hasSell: true, sellTotal: directSell };
  }
  return { hasSell: false, sellTotal: 0 };
}

export function computeOrderItemsSellSummary(items = []) {
  let activeSellableCount = 0;
  let activePricedCount = 0;
  let missingSellCount = 0;
  let itemsSellTotal = 0;
  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it || typeof it !== 'object' || it.isDeleted === true) continue;
    const st = String(it.itemStatus || it.status || '').trim().toLowerCase();
    if (st === OPS_ITEM_STATUSES.CANCELLED || st === 'deleted') continue;
    if (isGroupCommissionServiceType(it.serviceType)) continue;
    activeSellableCount += 1;
    const res = computeItemSellPriceSummary(it);
    if (res.hasSell && res.sellTotal > 0) {
      activePricedCount += 1;
      itemsSellTotal += res.sellTotal;
    } else {
      missingSellCount += 1;
    }
  }
  return {
    activeSellableCount,
    activePricedCount,
    missingSellCount,
    itemsSellTotal
  };
}

export function recalculateOrderTotals(orderBase = {}, rawItems = [], opts = {}) {
  return buildOrderWithSummary(orderBase, rawItems, opts);
}

function buildOrderWithSummary(orderBase, rawItems = [], opts = {}) {
  const allowItemSellFallback = opts?.allowItemSellFallback !== false;
  const sellSummary = computeOrderItemsSellSummary(rawItems);
  const hasExplicitPositiveHeaderRec = hasValidSellPrice(orderBase);
  const effectiveInputReceivable = hasExplicitPositiveHeaderRec
    ? Math.round(Number(orderBase.totalReceivable))
    : (allowItemSellFallback && sellSummary.itemsSellTotal > 0 ? sellSummary.itemsSellTotal : null);

  const fin = computeOrderNetAndProfit(
    { ...orderBase, totalReceivable: effectiveInputReceivable ?? 0 },
    rawItems
  );
  const items = fin.computedItems;
  const activeItems = items.filter((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED);
  const primaryItem = activeItems[0] || items[0] || null;

  const { activeHotelCheckIns, cancelledHotelCheckIns } = extractHotelCheckInDatesFromItems(items);
  const checkIns = activeItems.map((it) => normalizeIsoDate(it.checkIn)).filter(Boolean).sort();
  const checkOuts = activeItems.map((it) => normalizeIsoDate(it.checkOut)).filter(Boolean).sort();
  const serviceCodeSummaries = activeItems.map((it) => {
    const codes = normalizeSupplierCodesList(
      Array.isArray(it.supplierCodes) && it.supplierCodes.length > 0 ? it.supplierCodes : it.supplierCodeRef
    );
    const codeRef = formatSupplierCodesDisplay(codes);
    const dismissedIds = Array.isArray(it.dismissedAiSuggestionIds) ? it.dismissedAiSuggestionIds : [];
    const rawSug = it.emailCodeSuggestion && typeof it.emailCodeSuggestion === 'object' ? it.emailCodeSuggestion : null;
    const sugId = sanitizeOpsText(rawSug?.sourceMessageId || rawSug?.suggestionId || rawSug?.emailId || '', 128);
    const sugCode = normalizeSupplierCodesList(rawSug?.bestCode || it.suggestedSupplierCode || '')[0] || '';
    const sugDismissed = Boolean(
      String(rawSug?.status || it.supplierCodeSuggestionStatus || '').toLowerCase() === 'dismissed'
      || (sugId && dismissedIds.includes(sugId))
    );
    const isManualSource = String(it.supplierCodeSource || '').trim().toLowerCase() === 'manual';
    const aiSuggestion = (sugCode && !sugDismissed && !(isManualSource && codes.length > 0))
      ? {
        code: sugCode,
        suggestionId: sugId || sugCode,
        sourceMessageId: sugId
      }
      : null;
    return {
      itemId: it.itemId || '',
      supplierName: sanitizeOpsText(it.supplierName || it.title || '', 100),
      serviceType: String(it.serviceType || 'hotel').toLowerCase(),
      checkIn: normalizeIsoDate(it.checkIn),
      checkOut: normalizeIsoDate(it.checkOut),
      itemStatus: String(it.itemStatus || OPS_ITEM_STATUSES.DRAFT_UNSENT),
      supplierCodes: codes,
      supplierCodeRef: codeRef,
      supplierCodeSource: String(it.supplierCodeSource || ''),
      codeReturnedToCtv: it.codeReturnedToCtv === true || it.codeReturnedToCustomer === true,
      dismissedAiSuggestionIds: dismissedIds,
      ...(aiSuggestion ? { aiSuggestion } : {})
    };
  });
  const supplierCodes = serviceCodeSummaries
    .map((s) => s.supplierCodeRef)
    .filter(Boolean);
  const missingCodeCount = serviceCodeSummaries.filter((s) => !s.supplierCodeRef).length;
  const supplierCodeStatus = serviceCodeSummaries.length > 0 && missingCodeCount === 0
    ? 'ready'
    : (supplierCodes.length > 0 ? 'partial' : 'pending');

  const status = deriveOrderStatusFromItems(
    {
      ...orderBase,
      totalReceivable: fin.totalReceivable,
      actualReceived: fin.actualReceived,
      customerRefundPaid: fin.customerRefundPaid
    },
    items
  );

  const activeCoSet = new Set(
    extractActiveHotelCheckOuts(items.length > 0 ? { status } : { ...orderBase, status }, items)
  );
  const cancelledCoSet = new Set(
    extractCancelledHotelCheckOuts(items.length > 0 ? { status } : { ...orderBase, status }, items)
  );
  for (const it of items) {
    if (!it || String(it.serviceType || 'hotel').toLowerCase() !== 'hotel') continue;
    const targetCoSet = it.itemStatus === OPS_ITEM_STATUSES.CANCELLED ? cancelledCoSet : activeCoSet;
    if (Array.isArray(it.roomLines)) {
      for (const rl of it.roomLines) {
        const rlCo = normalizeIsoDate(rl?.checkOut);
        if (rlCo) targetCoSet.add(rlCo);
      }
    }
  }
  const activeHotelCheckOuts = Array.from(activeCoSet).sort();
  const cancelledHotelCheckOuts = Array.from(cancelledCoSet).sort();
  const resolvedCheckOut = status === OPS_ITEM_STATUSES.CANCELLED
    ? (cancelledHotelCheckOuts[cancelledHotelCheckOuts.length - 1] || normalizeIsoDate(orderBase.checkOut) || '')
    : (activeHotelCheckOuts[activeHotelCheckOuts.length - 1]
      || checkOuts[checkOuts.length - 1]
      || (items.length === 0 ? normalizeIsoDate(orderBase.checkOut) : '')
      || '');

  const bookedTs = Date.parse(orderBase.bookedAt || orderBase.createdAt || '');
  const bookedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(orderBase.bookedDate || ''))
    ? String(orderBase.bookedDate).slice(0, 10)
    : getVnDateParts(Number.isFinite(bookedTs) ? bookedTs : Date.now()).isoDate;

  const createdTs = Date.parse(orderBase.createdAt || '');
  const createdDateVn = /^\d{4}-\d{2}-\d{2}$/.test(String(orderBase.createdDateVn || ''))
    ? String(orderBase.createdDateVn).slice(0, 10)
    : (Number.isFinite(createdTs) ? getVnDateParts(createdTs).isoDate : '');

  const codeReturnState = computeOrderCodeReturnState(items, {
    prevOrder: orderBase
  });

  // v6.11.53 (#6): Sell price pricingStatus depends strictly on sell price, NEVER kept as PENDING_PRICE / Chờ giá bán
  // solely because NET cost is missing (missing NET is tracked independently by hasCompleteNet / netMissingCount).
  // Preserve totalReceivable: null + pricingStatus: 'PENDING_PRICE' when sell price is genuinely missing (NEVER fake 0đ).
  const hasValidOrderSell = effectiveInputReceivable !== null && effectiveInputReceivable > 0;
  const pricingStatus = hasValidOrderSell
    ? ORDER_PRICING_STATUSES.COMPLETE
    : ORDER_PRICING_STATUSES.PENDING_PRICE;
  const isPendingPrice = !hasValidOrderSell;
  // Thẻ 31 M01: If ANY active service is missing NET -> hasCompleteNet = false and orderProfit = null!
  const effectiveHasCompleteNet = Boolean(
    fin.hasCompleteNet && (items.length === 0 || computeOrderHasCompleteNet(orderBase, items))
  );
  const resolvedTotalReceivable = isPendingPrice ? null : fin.totalReceivable;
  const resolvedOrderProfit = (isPendingPrice || !effectiveHasCompleteNet) ? null : fin.orderProfit;
  const resolvedRemainingReceivable = isPendingPrice ? 0 : fin.remainingReceivable;
  const resolvedBookingIntent = String(orderBase.bookingIntent || '').trim().toLowerCase() === 'room_inquiry'
    ? 'room_inquiry'
    : (String(orderBase.guestRepName || '').trim() ? 'confirm_booking' : 'room_inquiry');

  const mergedOrder = {
    ...orderBase,
    status,
    pricingStatus,
    bookingIntent: resolvedBookingIntent,
    bookedDate,
    ...(createdDateVn ? { createdDateVn } : {}),
    itemIds: items.map((it) => it.itemId).filter(Boolean),
    itemCount: items.length,
    serviceType: String(primaryItem?.serviceType || orderBase.serviceType || '').trim().toLowerCase(),
    roomSummary: sanitizeOpsText(primaryItem?.roomSummary || orderBase.roomSummary || '', 200),
    ...(primaryItem?.ticketQty !== undefined ? { ticketQty: Math.max(0, Math.floor(Number(primaryItem.ticketQty) || 0)) } : {}),
    ...(primaryItem?.quantity !== undefined ? { quantity: Math.max(0, Math.floor(Number(primaryItem.quantity) || 0)) } : {}),
    primaryServiceName: sanitizeOpsText(
      primaryItem?.supplierName || primaryItem?.title || orderBase.primaryServiceName || '',
      120
    ),
    primarySupplierCodeRef: sanitizeOpsText(supplierCodes[0] || '', 64),
    primarySupplierCode: sanitizeOpsText(
      primaryItem?.supplierCode || items.find((it) => it?.supplierCode)?.supplierCode || orderBase.primarySupplierCode || orderBase.supplierCode || '',
      24
    ).toUpperCase(),
    supplierCodes: serviceCodeSummaries[0]?.supplierCodes || [],
    supplierCodeStatus,
    missingCodeCount,
    serviceCodeSummaries,
    codedItemsCount: codeReturnState.codedItemsCount,
    unreturnedCodeItemsCount: codeReturnState.unreturnedCodeItemsCount,
    codeReturnedToCustomer: codeReturnState.codeReturnedToCustomer,
    ...(codeReturnState.codeReturnedAt ? { codeReturnedAt: codeReturnState.codeReturnedAt } : {}),
    ...(codeReturnState.codeReturnedBy ? { codeReturnedBy: codeReturnState.codeReturnedBy } : {}),
    checkIn: activeHotelCheckIns[0] || checkIns[0] || cancelledHotelCheckIns[0] || normalizeIsoDate(orderBase.checkIn) || '',
    checkOut: resolvedCheckOut,
    activeHotelCheckIns,
    cancelledHotelCheckIns,
    activeHotelCheckOuts,
    cancelledHotelCheckOuts,
    totalReceivable: resolvedTotalReceivable,
    actualReceived: fin.actualReceived,
    customerRefundPaid: fin.customerRefundPaid,
    netCustomerReceived: fin.netCustomerReceived,
    customerRefundRequired: isPendingPrice ? 0 : fin.customerRefundRequired,
    customerRefundRemaining: isPendingPrice ? 0 : fin.customerRefundRemaining,
    remainingReceivable: resolvedRemainingReceivable,
    totalNet: fin.totalNet,
    totalPayable: fin.totalPayable,
    groupCommissionCostVnd: fin.groupCommissionCostVnd || 0,
    actualPaid: fin.actualPaid,
    netMissingCount: fin.netMissingCount,
    missingLines: fin.missingLines,
    hasCompleteNet: effectiveHasCompleteNet,
    orderProfit: resolvedOrderProfit,
    hasAccountingNote: Boolean(String(orderBase.accountingNote || '').trim()),
    totalRooms: fin.totalRooms,
    totalRoomNights: fin.totalRoomNights,
    roomNightByMonth: fin.roomNightByMonth,
    ...(Array.isArray(orderBase.paymentSchedules) ? { paymentSchedules: orderBase.paymentSchedules } : {})
  };
  const computedDue = computeNextPaymentDueDate(mergedOrder);
  if (computedDue) {
    mergedOrder.nextPaymentDueDate = computedDue;
    if (!mergedOrder.supplierPaymentDueDate) mergedOrder.supplierPaymentDueDate = computedDue;
  } else if (Array.isArray(orderBase.paymentSchedules)) {
    mergedOrder.nextPaymentDueDate = '';
  }

  return { order: mergedOrder, items, fin };
}

async function loadOrderItemsFromSnap(env, saToken, order, fetcher, tx = null) {
  const ids = Array.isArray(order?.itemIds) && order.itemIds.length
    ? order.itemIds.map((id) => cleanOpsDocId(id, 96)).filter(Boolean)
    : [];
  if (!ids.length) {
    const count = Math.min(30, Math.max(0, Number(order?.itemCount) || 0));
    for (let i = 1; i <= count; i++) ids.push(`${order.orderCode}_i${i}`);
  }
  if (!ids.length) return [];
  const docNames = ids.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
  const map = tx
    ? await tx.batchGet(docNames)
    : await fsBatchGetDocs(env, saToken, docNames, null, fetcher);
  const items = [];
  for (const id of ids) {
    const snap = map.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
    if (snap?.exists && snap.data) {
      items.push({ itemId: id, ...snap.data });
    }
  }
  return items;
}

function normalizeItemsForReconciliation(items = []) {
  return (Array.isArray(items) ? items : []).map((it) => {
    if (!it || typeof it !== 'object') return it;
    const hasRoomLines = Array.isArray(it.roomLines) && it.roomLines.length > 0;
    const hasSurcharges = Array.isArray(it.surcharges) && it.surcharges.length > 0;
    if (!hasRoomLines && !hasSurcharges && it.netAmount === undefined && it.unitNet === undefined && it.netStatus !== 'missing') {
      const fallbackNet = it.itemNetTotal ?? it.lineNetTotal ?? it.totalNet ?? it.netTotal;
      if (fallbackNet !== undefined && fallbackNet !== null && String(fallbackNet).trim() !== '' && Number.isFinite(Number(fallbackNet))) {
        return { ...it, netAmount: Math.max(0, Math.round(Number(fallbackNet))) };
      }
    }
    return it;
  });
}

export function reconcileOrderHeaderFromItems(rawOrder, items = []) {
  if (!rawOrder || typeof rawOrder !== 'object') return rawOrder;
  const itemList = Array.isArray(items) ? items : [];
  if (itemList.length === 0) return rawOrder;

  const normalizedItems = normalizeItemsForReconciliation(itemList);
  const { order: rebuilt } = buildOrderWithSummary(rawOrder, normalizedItems, {
    allowItemSellFallback: rawOrder.isLocked !== true
  });

  const reconciledRec = rebuilt.totalReceivable;
  const reconciledPricingStatus = rebuilt.pricingStatus;
  const actualReceived = Math.max(0, Math.round(Number(rawOrder.actualReceived) || 0));
  const refundPaid = Math.max(0, Math.round(Number(rawOrder.customerRefundPaid) || 0));
  const netReceived = Math.max(0, actualReceived - refundPaid);
  const remainingReceivable = reconciledRec !== null && reconciledRec > 0
    ? Math.max(0, reconciledRec - netReceived)
    : 0;
  const actualPaid = Math.max(0, Math.round(Number(rawOrder.actualPaid) || 0));
  const creditOffset = Math.max(
    0,
    Math.round(Number(rawOrder.supplierCreditOffsetApprovedVnd ?? rawOrder.supplierCreditOffsetVnd) || 0)
  );
  const remainingPayable = rebuilt.hasCompleteNet
    ? Math.max(0, Math.max(0, Math.round(Number(rebuilt.totalPayable) || 0)) - actualPaid - creditOffset)
    : 0;

  const rawPrimarySvc = String(rawOrder.primaryServiceName || '').trim();
  const rebuiltPrimarySvc = String(rebuilt.primaryServiceName || '').trim();
  const shouldUpgradeSvcName = !String(rawOrder.orderName || '').trim()
    && Boolean(rebuiltPrimarySvc)
    && (rawPrimarySvc.length === 0 || (rawPrimarySvc.length <= 8 && rebuiltPrimarySvc.length > rawPrimarySvc.length));

  return {
    ...rawOrder,
    totalReceivable: reconciledRec,
    pricingStatus: reconciledPricingStatus,
    remainingReceivable,
    totalNet: rebuilt.totalNet,
    totalPayable: rebuilt.totalPayable,
    remainingPayable,
    groupCommissionCostVnd: rebuilt.groupCommissionCostVnd,
    hasCompleteNet: rebuilt.hasCompleteNet,
    netMissingCount: rebuilt.netMissingCount,
    missingLines: rebuilt.missingLines,
    orderProfit: rebuilt.orderProfit,
    primarySupplierCode: rebuilt.primarySupplierCode,
    primarySupplierCodeRef: rebuilt.primarySupplierCodeRef,
    supplierCodes: rebuilt.supplierCodes,
    supplierCodeStatus: rebuilt.supplierCodeStatus,
    missingCodeCount: rebuilt.missingCodeCount,
    serviceCodeSummaries: rebuilt.serviceCodeSummaries,
    codedItemsCount: rebuilt.codedItemsCount,
    unreturnedCodeItemsCount: rebuilt.unreturnedCodeItemsCount,
    codeReturnedToCustomer: rebuilt.codeReturnedToCustomer,
    ...(shouldUpgradeSvcName ? { primaryServiceName: rebuiltPrimarySvc } : {})
  };
}

function orderNeedsItemReconciliation(o) {
  if (!o || typeof o !== 'object' || !o.orderCode) return false;
  const st = String(o.status || '').trim().toLowerCase();
  if (st === 'deleted' || o.isDeleted === true || st === 'cancelled' || o.isCancelled === true) return false;
  const totalRec = Number(o.totalReceivable || 0);
  const rawNet = o.totalNet ?? o.totalPayable;
  const totalNet = (rawNet === null || rawNet === undefined || String(rawNet).trim() === '') ? 0 : Number(rawNet);
  const suspectZeroNet = totalRec > 0 && (!Number.isFinite(totalNet) || totalNet <= 0);
  const missingCode = !String(o.primarySupplierCodeRef || '').trim()
    || String(o.supplierCodeStatus || '').trim().toLowerCase() === 'pending';
  const hasItemsHint = (Array.isArray(o.itemIds) && o.itemIds.length > 0) || Number(o.itemCount || 0) > 0;
  const shortSvc = !String(o.orderName || '').trim()
    && hasItemsHint
    && String(o.primaryServiceName || '').trim().length <= 8;
  return suspectZeroNet || missingCode || shortSvc;
}

async function batchLoadOrderItemsMap(env, saToken, targetOrders = [], fetcher = fetch) {
  const itemsByOrder = new Map();
  if (!env || !saToken || !Array.isArray(targetOrders) || targetOrders.length === 0) {
    return itemsByOrder;
  }
  const seenOrders = new Set();
  const docIdsByOrder = new Map();
  const allDocNames = [];
  const seenDocNames = new Set();
  const fallbackQueryCodes = [];

  for (const o of targetOrders) {
    const oc = cleanOpsDocId(o?.orderCode || '', 40).toUpperCase();
    if (!oc || seenOrders.has(oc)) continue;
    seenOrders.add(oc);
    const explicitIds = Array.isArray(o.itemIds) && o.itemIds.length > 0
      ? o.itemIds.map((id) => cleanOpsDocId(id, 96)).filter(Boolean)
      : [];
    const ids = explicitIds.length > 0
      ? explicitIds
      : (() => {
        const cnt = Math.min(30, Math.max(1, Number(o.itemCount) || 1));
        const arr = [];
        for (let i = 1; i <= cnt; i += 1) arr.push(`${oc}_i${i}`);
        return arr;
      })();
    docIdsByOrder.set(oc, ids);
    for (const id of ids) {
      const name = fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id);
      if (!seenDocNames.has(name)) {
        seenDocNames.add(name);
        allDocNames.push(name);
      }
    }
  }

  if (allDocNames.length > 0) {
    try {
      const itemMap = new Map();
      for (let i = 0; i < allDocNames.length; i += 200) {
        const chunkRes = await fsBatchGetDocs(env, saToken, allDocNames.slice(i, i + 200), null, fetcher);
        for (const [k, v] of chunkRes.entries()) itemMap.set(k, v);
      }
      for (const [oc, ids] of docIdsByOrder.entries()) {
        const found = [];
        for (const id of ids) {
          const snap = itemMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
          if (snap?.exists && snap.data) {
            found.push({ itemId: id, ...snap.data });
          }
        }
        if (found.length > 0) {
          itemsByOrder.set(oc, found);
        } else {
          fallbackQueryCodes.push(oc);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  if (fallbackQueryCodes.length > 0 && fallbackQueryCodes.length <= 60) {
    try {
      const qRes = await fsRunQuery(
        env,
        saToken,
        OPS_COLLECTIONS.ORDER_ITEMS,
        { fieldPath: 'orderCode', op: 'IN', values: fallbackQueryCodes, limit: 400, fallbackToBounded: true, maxFallbackDocs: 400 },
        fetcher
      );
      const codeSet = new Set(fallbackQueryCodes);
      for (const row of (qRes?.docs || [])) {
        const d = row?.data || {};
        const oc = cleanOpsDocId(d.orderCode || '', 40).toUpperCase();
        if (!oc || !codeSet.has(oc)) continue;
        const arr = itemsByOrder.get(oc) || [];
        arr.push({ itemId: row.id || d.itemId || '', ...d });
        itemsByOrder.set(oc, arr);
      }
    } catch {
      // Non-fatal
    }
  }

  return itemsByOrder;
}

/* ==================== T30-M08 ORDER FILTER V2 PURE HELPERS ==================== */

export const ORDER_FILTER_V2_PAYMENT_SOURCES = Object.freeze(['company', 'pl', 'nts', 'other']);
export const ORDER_FILTER_V2_COLLECTION_METHODS = Object.freeze(['', 'bank_transfer', 'qr_code', 'cash', 'other']);

const CONFIRMED_RECEIPT_STATUSES = new Set([
  'confirmed',
  'verified',
  'approved',
  'active',
  'completed',
  'paid',
  'posted',
  'settled'
]);

const UNCONFIRMED_OR_INVALID_RECEIPT_STATUSES = new Set([
  'pending',
  'pending_ptc',
  'pending_payment',
  'pending_approval',
  'pending_verify',
  'unverified',
  'unconfirmed',
  'draft',
  'created',
  'qr_created',
  'awaiting_payment',
  'expired',
  'cancelled',
  'canceled',
  'voided',
  'deleted',
  'rejected',
  'reversed',
  'failed'
]);

const NON_CASH_OFFSET_TOKENS = new Set([
  'supplier_fund_offset',
  'credit_offset',
  'supplier_credit_offset',
  'supplier_fund',
  'bu_tru_quy',
  'bu_tru_quy_ncc',
  'bu_tru_cong_no_ncc',
  'offset_ncc',
  'supplier_offset',
  'quy_ncc_offset',
  'non_cash_offset',
  'voucher_ncc',
  'supplier_voucher',
  'internal_offset',
  'pending_reconcile',
  'pending_ptc',
  'ptc',
  'qr_intent',
  'tingee_qr_intent',
  'fund_transfer',
  'cq'
]);

const VERIFIED_QR_METHOD_TOKENS = new Set([
  'qr_code',
  'qr',
  'qr_tingee',
  'tingee_qr',
  'tingee',
  'vietqr',
  'dynamic_qr',
  'mb_vietqr'
]);

const VERIFIED_QR_SOURCE_TAGS = new Set([
  'TINGEE_QR_AUTO_RECEIPT',
  'QR_AUTO_RECEIPT',
  'MB_VIETQR_AUTO_RECEIPT'
]);

const NORMAL_BANK_METHOD_TOKENS = new Set([
  'bank_transfer',
  'normal_transfer',
  'transfer',
  'chuyen_khoan',
  'chuyen_khoan_thuong',
  'ck',
  'ck_thuong',
  'bank',
  'wire'
]);

function normalizeFilterToken(raw) {
  return foldVi(String(raw ?? ''))
    .replace(/[\s/-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .replace(/^_+|_+$/g, '');
}

function normalizePaymentSourceV2Key(raw) {
  const tok = normalizeFilterToken(raw);
  if (!tok || tok === 'all' || tok === 'tat_ca') return '';
  if (tok === 'company' || tok === 'company_bank' || tok === 'company_account' || tok === 'tk_cong_ty' || tok === 'cong_ty' || tok === 'congty') {
    return 'company';
  }
  if (tok === 'pl' || tok === 'pl_account' || tok === 'tk_pl') {
    return 'pl';
  }
  if (tok === 'nts' || tok === 'nts_account' || tok === 'tk_nts') {
    return 'nts';
  }
  if (tok === 'other' || tok === 'other_source' || tok === 'nguon_khac' || tok === 'khac' || tok === 'tien_mat' || tok === 'cash') {
    return 'other';
  }
  return '';
}

function normalizeCollectionMethodV2(raw) {
  const tok = normalizeFilterToken(raw);
  if (!tok || tok === 'all' || tok === 'tat_ca') return '';
  if (VERIFIED_QR_METHOD_TOKENS.has(tok)) return 'qr_code';
  if (tok === 'cash' || tok === 'tien_mat') return 'cash';
  if (NORMAL_BANK_METHOD_TOKENS.has(tok)) return 'bank_transfer';
  if (tok === 'other' || tok === 'hinh_thuc_khac' || tok === 'card' || tok === 'the' || tok === 'credit_card' || tok === 'pos' || tok === 'e_wallet' || tok === 'vi_dien_tu') {
    return 'other';
  }
  return '';
}

function normalizeMonthYm(raw) {
  const s = String(raw || '').trim();
  const dash = /^(\d{4})-(\d{2})/.exec(s);
  if (dash) return `${dash[1]}-${dash[2]}`;
  const digits = s.replace(/[^0-9]/g, '');
  if (/^\d{6}$/.test(digits)) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}`;
  return '';
}

function normalizeCommissionStatusFilter(raw) {
  const tok = normalizeFilterToken(raw);
  if (!tok || tok === 'all' || tok === 'tat_ca') return '';
  if (tok === 'pending' || tok === 'cho_duyet') return 'pending';
  if (tok === 'approved' || tok === 'da_duyet') return 'approved';
  if (tok === 'rejected' || tok === 'khong_duyet' || tok === 'tu_choi') return 'rejected';
  return '';
}

function normalizePayStatusFilter(raw) {
  const tok = normalizeFilterToken(raw);
  if (!tok || tok === 'all' || tok === 'tat_ca') return '';
  if (tok === 'unpaid' || tok === 'chua_thu' || tok === 'chua_chi') return 'unpaid';
  if (tok === 'partial' || tok === 'thu_mot_phan' || tok === 'chi_mot_phan' || tok === 'mot_phan') return 'partial';
  if (tok === 'paid' || tok === 'da_thu_du' || tok === 'da_chi_du' || tok === 'da_du') return 'paid';
  return '';
}

function normalizeVatFilterV2(raw) {
  const tok = normalizeFilterToken(raw);
  if (!tok || tok === 'all' || tok === 'tat_ca') return '';
  if (tok === 'required' || tok === 'yes' || tok === 'co_yeu_cau' || tok === 'vat' || tok === 'requested' || tok === 'has_vat' || tok === 'true') {
    return 'required';
  }
  if (tok === 'not_required' || tok === 'no' || tok === 'khong_yeu_cau' || tok === 'no_vat' || tok === 'none' || tok === 'false') {
    return 'not_required';
  }
  return '';
}

export function resolveOrderBookedDateVn(order = {}) {
  if (!order || typeof order !== 'object') return '';
  const direct = normalizeIsoDate(order.bookedDate || order.bookingDate || '');
  if (direct) return direct;
  const isoTs = order.bookedAt || order.createdAt || '';
  if (isoTs) {
    const ms = Date.parse(isoTs);
    if (Number.isFinite(ms)) return getVnDateParts(ms).isoDate;
  }
  if (Number.isFinite(Number(order.updatedAtEpoch)) && Number(order.updatedAtEpoch) > 0) {
    return getVnDateParts(Number(order.updatedAtEpoch) * 1000).isoDate;
  }
  return '';
}

export function hasOrderVatRequirement(order = {}) {
  if (!order || typeof order !== 'object') return false;
  const vatSt = String(order.vatStatus || order.invoiceStatus || '').trim().toLowerCase();
  if (['requested', 'verified', 'issued', 'pending', 'approved', 'in_progress', 'processing'].includes(vatSt)) {
    return true;
  }
  if (['rejected', 'voided', 'withdrawn', 'cancelled', 'unrequested', 'none'].includes(vatSt)) {
    return false;
  }
  const invNo = String(order.invoiceNumber || '').trim();
  const hasRealInvNo = Boolean(invNo && !/^[0\-\s._/]+$/.test(invNo));
  return Boolean(
    order.needsInvoice === true
    || order.vatRequired === true
    || order.invoiceRequired === true
    || String(order.invoiceRequestId || '').trim()
    || hasRealInvNo
  );
}

/**
 * Classifies customer collection status strictly:
 * - Undetermined sell price ("Cho gia ban" / PENDING_PRICE / null / empty / <= 0)
 *   is NEVER coerced to 0 and NEVER classified as 'paid'!
 */
export function classifyOrderCustomerPayStatus(order = {}) {
  if (!order || typeof order !== 'object') return 'unpaid';
  const rawTr = order.totalReceivable;
  const isPendingPrice = Boolean(
    String(order.pricingStatus || '').trim().toUpperCase() === ORDER_PRICING_STATUSES.PENDING_PRICE
    || rawTr === null
    || rawTr === undefined
    || String(rawTr).trim() === ''
    || !Number.isFinite(Number(rawTr))
    || Number(rawTr) <= 0
  );
  const rawAr = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const netReceived = order.netCustomerReceived !== undefined && order.netCustomerReceived !== null && String(order.netCustomerReceived).trim() !== ''
    ? Math.max(0, Math.round(Number(order.netCustomerReceived) || 0))
    : Math.max(0, rawAr - refundPaid);

  if (isPendingPrice) {
    // NEVER treat missing sell price as 0 or 'paid'!
    return netReceived > 0 ? 'partial' : 'unpaid';
  }
  const grossReceivable = Math.max(0, Math.round(Number(rawTr)));
  const voucherDiscountVnd = Math.max(0, Math.round(Number(order.voucherDiscountVnd) || 0));
  const netReceivable = Math.max(0, grossReceivable - voucherDiscountVnd);
  if (netReceivable <= 0) {
    return netReceived > 0 ? 'partial' : 'unpaid';
  }
  if (netReceived <= 0) return 'unpaid';
  if (netReceived >= netReceivable) return 'paid';
  return 'partial';
}

/**
 * Classifies supplier payment status strictly:
 * - Undetermined NET ("Cho NET" / netMissingCount > 0 / hasCompleteNet === false / null / <= 0)
 *   is NEVER coerced to 0 and NEVER classified as 'paid'!
 */
export function classifyOrderSupplierPayStatus(order = {}) {
  if (!order || typeof order !== 'object') return 'unpaid';
  const rawPayable = (order.totalPayable !== undefined && order.totalPayable !== null && String(order.totalPayable).trim() !== '')
    ? order.totalPayable
    : order.totalNet;
  const hasMissingNet = Boolean(
    Number(order.netMissingCount || 0) > 0
    || order.hasCompleteNet === false
    || rawPayable === null
    || rawPayable === undefined
    || String(rawPayable).trim() === ''
    || !Number.isFinite(Number(rawPayable))
    || Number(rawPayable) <= 0
    || isOrderMissingNetForList(order)
  );
  const actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0));
  const creditOffset = Math.max(
    0,
    Math.round(Number(order.supplierCreditOffsetApprovedVnd ?? order.supplierCreditOffsetVnd) || 0)
  );
  const effectivePaid = actualPaid + creditOffset;

  if (hasMissingNet) {
    // NEVER treat missing NET as 0 or 'paid'!
    return effectivePaid > 0 ? 'partial' : 'unpaid';
  }
  const payable = Math.max(0, Math.round(Number(rawPayable)));
  if (effectivePaid <= 0) return 'unpaid';
  if (effectivePaid >= payable) return 'paid';
  return 'partial';
}

function resolveActorFilterCapabilities(actor) {
  if (!actor || typeof actor !== 'object') {
    return {
      isSuper: false,
      isTaxAccountant: false,
      isPaymentAccountant: false,
      isGeneralAccountant: false,
      isSalesOnly: false,
      canFilterStaff: true,
      canFilterBranch: true,
      canFilterSupplierPayStatus: true,
      canFilterCommissionStatus: true,
      canFilterNet: true,
      canSeePaid: true,
      enforcedScope: { mode: 'all', email: '', staffId: '', branchCode: '' }
    };
  }
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const subrole = resolveAccountingSubrole(actor);
  const actorEmail = normalizeEmail(actor.email || '');
  const actorStaffId = sanitizeOpsText(actor.staffId || '', 16).toUpperCase();
  const actorBranchCode = formatCanonicalBranchCode(actor.branchCode || actor.branch || '');
  const isSuper = Boolean(actor.isSuperAdmin === true || actor.isFounderViewer === true || role === 'super_admin' || role === 'founder');

  // v6.11.65 (Item #13): Hard split of Phuong Linh's 2 emails (matches canActorViewScopedRecord 1:1):
  // - ados@timestravel.vn: ALWAYS sales own-only (NEVER sees other Sales' orders, NEVER sees actualPaid)
  // - agm.timestravel@gmail.com / agm.*: ALWAYS accountant_payment (NEVER sees broad order list of other Sales)
  const isPhuongLinhAdos = !isSuper && actorEmail === 'ados@timestravel.vn';
  const isPhuongLinhAgm = !isSuper && (actorEmail === 'agm.timestravel@gmail.com' || actorEmail.startsWith('agm.'));

  if (isPhuongLinhAdos) {
    return {
      isSuper: false,
      isTaxAccountant: false,
      isPaymentAccountant: false,
      isGeneralAccountant: false,
      isSalesOnly: true,
      canFilterStaff: false,
      canFilterBranch: false,
      canFilterSupplierPayStatus: false,
      canFilterCommissionStatus: true,
      canFilterNet: true,
      canSeePaid: false,
      enforcedScope: { mode: 'own', email: actorEmail, staffId: actorStaffId, branchCode: actorBranchCode }
    };
  }

  const isTax = !isSuper && !isPhuongLinhAgm && isActorTaxAccountantRole(actor);
  const isPay = !isSuper && !isTax && (
    isPhuongLinhAgm
    || isActorPaymentAccountantRole(actor)
    || subrole === ACCOUNTING_SUBROLES.PAYMENT
  );
  const isGen = !isSuper && !isTax && !isPay && Boolean(
    actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || subrole === ACCOUNTING_SUBROLES.GENERAL
    || role === 'accountant_general'
    || role === 'accountant'
    || role === 'ops_accountant'
  );
  const isCeo = !isSuper && !isPay && isActorCeoRole(actor);
  const isMgr = !isPay && Boolean(
    isSuper
    || isCeo
    || actor.isManager === true
    || actor.canViewAllBranches === true
    || ['manager', 'ops_manager', 'director', 'team_lead'].includes(role)
  );
  const isBroadAcc = Boolean(
    isSuper
    || isGen
    || isTax
    || (actor.isAccountant === true && !isPay && actor.canViewAllOrders !== false)
  );
  const isOp = !isPay && Boolean(actor.isOperator === true || role === 'operator' || role === 'ops_operator');
  const isSalesOnly = Boolean(!isSuper && !isBroadAcc && !isPay && !isMgr && !isOp);

  // Payment Accountant (incl. agm.timestravel@gmail.com): NEVER sees broad Sales order list; only own or payment-assigned orders
  if (isPay) {
    return {
      isSuper: false,
      isTaxAccountant: false,
      isPaymentAccountant: true,
      isGeneralAccountant: false,
      isSalesOnly: false,
      canFilterStaff: false,
      canFilterBranch: false,
      canFilterSupplierPayStatus: true,
      canFilterCommissionStatus: Boolean(actor.canApproveCommission === true),
      canFilterNet: Boolean(actor.canViewNetCost !== false),
      canSeePaid: true,
      enforcedScope: { mode: 'own_or_payment_assigned', email: actorEmail, staffId: actorStaffId, branchCode: actorBranchCode }
    };
  }

  if (isCheckboxRbacSource(actor.rbacSource)) {
    const scope75 = String(actor.dataScope || 'own').trim().toLowerCase();
    const canViewAll75 = Boolean(isSuper || (scope75 === 'all' && actor.canViewAllOrders !== false));
    const enforcedScope = canViewAll75
      ? { mode: 'all', email: actorEmail, staffId: actorStaffId, branchCode: actorBranchCode }
      : (scope75 === 'branch'
        ? { mode: 'branch', email: actorEmail, staffId: actorStaffId, branchCode: actorBranchCode }
        : { mode: 'own', email: actorEmail, staffId: actorStaffId, branchCode: actorBranchCode });
    const canSeePaid75 = !isTax && Boolean(isSuper || actor.canSeeActualPaid === true);
    return {
      isSuper,
      isTaxAccountant: isTax,
      isPaymentAccountant: false,
      isGeneralAccountant: isGen,
      isSalesOnly: scope75 === 'own' && !isSuper && !isBroadAcc,
      canFilterStaff: Boolean(canViewAll75 || scope75 === 'branch'),
      canFilterBranch: Boolean(canViewAll75),
      canFilterSupplierPayStatus: canSeePaid75,
      canFilterCommissionStatus: Boolean(!isTax && (isSuper || actor.canViewProfitAndCommission === true || actor.canApproveCommission === true)),
      canFilterNet: Boolean(!isTax && (isSuper || actor.canViewNetCost === true)),
      canSeePaid: canSeePaid75,
      enforcedScope
    };
  }

  const canViewAll = Boolean(
    isSuper
    || isBroadAcc
    || isCeo
    || (actor.canViewAllBranches === true && actor.canViewAllOrders !== false)
    || isOp
    || role === 'director'
  );
  const enforcedScope = canViewAll
    ? { mode: 'all', email: actorEmail, staffId: actorStaffId, branchCode: actorBranchCode }
    : (isMgr
      ? { mode: 'branch', email: actorEmail, staffId: actorStaffId, branchCode: actorBranchCode }
      : { mode: 'own', email: actorEmail, staffId: actorStaffId, branchCode: actorBranchCode });

  const canSeePaid = !isTax && !isSalesOnly && (
    actor.canSeeActualPaid !== undefined
      ? Boolean(actor.canSeeActualPaid)
      : Boolean(isSuper || isGen || isMgr || isCeo)
  );
  const canFilterCommissionStatus = Boolean(
    !isTax
    && (actor.canViewProfitAndCommission !== false || actor.canApproveCommission === true)
  );
  const canFilterNet = Boolean(!isTax && actor.canViewNetCost !== false);

  return {
    isSuper,
    isTaxAccountant: isTax,
    isPaymentAccountant: false,
    isGeneralAccountant: isGen,
    isSalesOnly,
    canFilterStaff: Boolean(isSuper || isBroadAcc || isMgr || isOp),
    canFilterBranch: Boolean(isSuper || isBroadAcc || isCeo || (actor.canViewAllBranches === true && actor.canViewAllOrders !== false) || role === 'director'),
    canFilterSupplierPayStatus: canSeePaid,
    canFilterCommissionStatus,
    canFilterNet,
    canSeePaid,
    enforcedScope
  };
}

/**
 * Pure normalizer + server-side RBAC enforcement for Order List Filter V2.
 * Separates paymentSources (4 account groups) from collectionMethod (5 methods),
 * keeps backward compatibility with legacy params (paymentChannel, fundSource, bookedFrom/To, accountGroup),
 * and strips unauthorized filters server-side for sales / accountant_tax / accountant_payment.
 */
export function normalizeOrderFilterV2(rawBody = {}, actor = null) {
  const body = rawBody && typeof rawBody === 'object' ? rawBody : {};
  const caps = resolveActorFilterCapabilities(actor);
  const rbacStrippedFilters = [];

  const allowIncludeDeleted = body.includeDeleted === true && Boolean(
    caps.isSuper
    || caps.isGeneralAccountant
    || (actor?.isSuperAdmin === true)
    || (actor?.isAccountant === true && !caps.isPaymentAccountant && !caps.isSalesOnly)
  );
  const orderType = body.orderType && String(body.orderType).toUpperCase() !== 'ALL'
    ? normalizeOrderType(body.orderType)
    : '';
  const rawStatusInput = body.orderStatus !== undefined ? body.orderStatus : body.status;
  const statusList = Array.isArray(rawStatusInput)
    ? rawStatusInput.map((s) => String(s || '').trim().toLowerCase()).filter((s) => s && s !== 'all')
    : (rawStatusInput && String(rawStatusInput).trim().toUpperCase() !== 'ALL'
      ? [String(rawStatusInput).trim().toLowerCase()]
      : []);
  const isFilteringCancelled = statusList.includes('cancelled');
  const excludeCancelled = body.excludeCancelled === true;

  const qRaw = String(body.q ?? body.search ?? '').trim();
  const qFold = foldVi(qRaw);
  const qDigits = normalizeVnPhone(qRaw).replace(/\D/g, '');

  const rawCustomerType = sanitizeOpsText(body.customerType || '', 40);
  const customerType = rawCustomerType && rawCustomerType.toUpperCase() !== 'ALL'
    ? normalizeCustomerTypeV6812(rawCustomerType)
    : '';
  const rawCustomerSource = sanitizeOpsText(body.customerSource || '', 60);
  const rawCustomerSourceFold = foldVi(rawCustomerSource);
  const customerSource = rawCustomerSource && rawCustomerSourceFold !== 'all' && rawCustomerSourceFold !== 'tat ca'
    ? getStrictOrderCustomerSourceKey(rawCustomerSource)
    : '';
  const rawServiceType = sanitizeOpsText(body.serviceType || '', 40).toLowerCase();
  const serviceType = rawServiceType && rawServiceType !== 'all' ? rawServiceType : '';

  const rawHasVat = body.hasVatRequest;
  let hasVatRequest = '';
  if (rawHasVat === true || ['yes', 'co', 'true', '1'].includes(normalizeFilterToken(rawHasVat))) {
    hasVatRequest = 'yes';
  } else if (rawHasVat === false || ['no', 'khong', 'false', '0'].includes(normalizeFilterToken(rawHasVat))) {
    hasVatRequest = 'no';
  }
  const rawVatStatus = normalizeFilterToken(body.vatStatus || '');
  const vatStatus = rawVatStatus && rawVatStatus !== 'all' && rawVatStatus !== 'tat_ca' ? rawVatStatus : '';

  const rawAmountField = String(body.amountField || body.amountMode || 'totalReceivable').trim();
  const amountField = rawAmountField === 'requestedInvoiceAmount' ? 'requestedInvoiceAmount' : 'totalReceivable';
  const rawMinAmt = body.amountMin !== undefined ? body.amountMin : body.minAmount;
  const rawMaxAmt = body.amountMax !== undefined ? body.amountMax : body.maxAmount;
  const amountMin = (rawMinAmt !== undefined && rawMinAmt !== null && String(rawMinAmt).trim() !== '' && Number.isFinite(Number(rawMinAmt)))
    ? Number(rawMinAmt)
    : null;
  const amountMax = (rawMaxAmt !== undefined && rawMaxAmt !== null && String(rawMaxAmt).trim() !== '' && Number.isFinite(Number(rawMaxAmt)))
    ? Number(rawMaxAmt)
    : null;

  const monthYm = normalizeMonthYm(body.month || body.periodMonth || '');
  const orderDateFrom = normalizeIsoDate(body.orderDateFrom || body.bookedFrom || '');
  const orderDateTo = normalizeIsoDate(body.orderDateTo || body.bookedTo || '');
  const checkInFrom = normalizeIsoDate(body.checkInFrom || body.dateFrom || '');
  const checkInTo = normalizeIsoDate(body.checkInTo || body.dateTo || '');
  const checkOutFrom = normalizeIsoDate(body.checkOutFrom || '');
  const checkOutTo = normalizeIsoDate(body.checkOutTo || '');

  // 1. paymentSources (V2 priority) vs legacy fundSource / accountGroup
  const hasExplicitV2Sources = body.paymentSources !== undefined || body.paymentSource !== undefined;
  const hasLegacyFundSource = !hasExplicitV2Sources && (
    body.fundSources !== undefined
    || body.fundSource !== undefined
    || body.fundAccountGroups !== undefined
    || body.fundAccountGroup !== undefined
  );
  const rawSourcesInput = hasExplicitV2Sources
    ? (body.paymentSources !== undefined ? body.paymentSources : body.paymentSource)
    : (hasLegacyFundSource
      ? (body.fundSources ?? body.fundSource ?? body.fundAccountGroups ?? body.fundAccountGroup)
      : null);

  const paymentSourceSet = new Set();
  if (rawSourcesInput !== null && rawSourcesInput !== undefined) {
    const tokens = Array.isArray(rawSourcesInput)
      ? rawSourcesInput
      : String(rawSourcesInput || '').split(/[,;]/);
    for (const tok of tokens) {
      const norm = normalizePaymentSourceV2Key(tok);
      if (norm) paymentSourceSet.add(norm);
    }
  }

  let legacyAccountGroups = [];
  if (!hasExplicitV2Sources && !hasLegacyFundSource && (body.accountGroups !== undefined || body.accountGroup !== undefined)) {
    const rawAcc = body.accountGroups !== undefined ? body.accountGroups : body.accountGroup;
    const accTokens = Array.isArray(rawAcc) ? rawAcc : String(rawAcc || '').split(/[,;]/);
    const v2FromAcc = [];
    const legacyMaskAcc = [];
    for (const tok of accTokens) {
      const legacyNorm = normalizeAccountGroup(tok);
      if (legacyNorm && ACCOUNT_GROUP_BITS[legacyNorm]) {
        legacyMaskAcc.push(legacyNorm);
      } else {
        const v2Norm = normalizePaymentSourceV2Key(tok);
        if (v2Norm) v2FromAcc.push(v2Norm);
      }
    }
    if (v2FromAcc.length > 0 && legacyMaskAcc.length === 0) {
      for (const s of v2FromAcc) paymentSourceSet.add(s);
    } else {
      legacyAccountGroups = Array.from(new Set(legacyMaskAcc));
    }
  }
  const paymentSources = ORDER_FILTER_V2_PAYMENT_SOURCES.filter((s) => paymentSourceSet.has(s));

  // 2. collectionMethod (V2 priority) vs legacy paymentChannel / paymentMethod
  const rawMethodInput = body.collectionMethod !== undefined
    ? body.collectionMethod
    : (body.paymentChannel !== undefined ? body.paymentChannel : body.paymentMethod);
  const collectionMethod = normalizeCollectionMethodV2(rawMethodInput);

  // 3. RBAC-enforced staffId & salesEmail
  const rawStaffId = sanitizeOpsText(body.staffId || '', 120).trim();
  const rawStaffUpper = rawStaffId && !rawStaffId.includes('@') ? rawStaffId.toUpperCase() : '';
  const rawStaffEmail = rawStaffId.includes('@') ? normalizeEmail(rawStaffId) : '';
  const rawSalesEmail = normalizeEmail(body.salesEmail || '');
  let staffId = '';
  let salesEmail = '';
  if (caps.canFilterStaff) {
    staffId = rawStaffUpper;
    salesEmail = rawSalesEmail || rawStaffEmail;
  } else {
    const actorSid = caps.enforcedScope.staffId;
    const actorEm = caps.enforcedScope.email;
    const isOtherStaffId = Boolean(rawStaffUpper && (!actorSid || rawStaffUpper !== actorSid));
    const isOtherStaffEmail = Boolean(rawStaffEmail && (!actorEm || rawStaffEmail !== actorEm));
    const isOtherSalesEmail = Boolean(rawSalesEmail && (!actorEm || rawSalesEmail !== actorEm));
    if (isOtherStaffId || isOtherStaffEmail) rbacStrippedFilters.push('staffId');
    if (isOtherSalesEmail) rbacStrippedFilters.push('salesEmail');
  }

  // 4. RBAC-enforced branch
  const rawBranch = sanitizeOpsText(body.branch || '', 80);
  let branchRaw = '';
  let branch = '';
  if (rawBranch && String(rawBranch).toUpperCase() !== 'ALL') {
    if (caps.canFilterBranch) {
      branchRaw = rawBranch;
      branch = foldVi(String(rawBranch).replace(/^VP\s+/i, ''));
    } else {
      rbacStrippedFilters.push('branch');
    }
  }

  // 5. RBAC-enforced commissionStatus, customerPayStatus, supplierPayStatus, vatFilter, netFilter
  const rawCommissionStatus = normalizeCommissionStatusFilter(body.commissionStatus || '');
  let commissionStatus = '';
  if (rawCommissionStatus) {
    if (caps.canFilterCommissionStatus) {
      commissionStatus = rawCommissionStatus;
    } else {
      rbacStrippedFilters.push('commissionStatus');
    }
  }

  const customerPayStatus = normalizePayStatusFilter(body.customerPayStatus || '');

  const rawSupplierPayStatus = normalizePayStatusFilter(body.supplierPayStatus || '');
  let supplierPayStatus = '';
  if (rawSupplierPayStatus) {
    if (caps.canFilterSupplierPayStatus) {
      supplierPayStatus = rawSupplierPayStatus;
    } else {
      rbacStrippedFilters.push('supplierPayStatus');
    }
  }

  const vatFilter = normalizeVatFilterV2(body.vatFilter || '');
  const todoFilter = String(body.todoFilter || '').trim().toLowerCase();
  const rawNetFilter = String(body.netFilter || '').trim().toLowerCase();
  let netFilter = '';
  if (rawNetFilter) {
    if (caps.canFilterNet) {
      netFilter = rawNetFilter;
    } else {
      rbacStrippedFilters.push('netFilter');
    }
  }

  return {
    orderType,
    status: statusList,
    isFilteringCancelled,
    excludeCancelled,
    includeDeleted: allowIncludeDeleted,
    q: qRaw,
    qFold,
    qDigits,
    monthYm,
    orderDateFrom,
    orderDateTo,
    bookedFrom: orderDateFrom,
    bookedTo: orderDateTo,
    checkInFrom,
    checkInTo,
    checkOutFrom,
    checkOutTo,
    staffId,
    salesEmail,
    branch,
    branchRaw,
    commissionStatus,
    customerPayStatus,
    supplierPayStatus,
    vatFilter,
    hasVatRequest,
    vatStatus,
    customerType,
    customerSource,
    serviceType,
    amountField,
    amountMin,
    amountMax,
    paymentSources,
    collectionMethod,
    legacyAccountGroups,
    todoFilter,
    netFilter,
    canSeePaid: caps.canSeePaid,
    rbacStrippedFilters,
    enforcedScope: caps.enforcedScope
  };
}

/**
 * Classifies a single receipt/voucher record strictly for Order Filter V2:
 * - Excludes pending/PTC, voided/cancelled/deleted, PC/CQ/ADJ, non-cash offsets (supplier_fund_offset / credit_offset),
 *   and unverified QR intents or transfers that merely mention orderCode in memo.
 * - Separates paymentSource ('company'|'pl'|'nts'|'other') from collectionMethod ('qr_code'|'cash'|'bank_transfer'|'other').
 */
export function classifyConfirmedReceiptForFilter(receipt = {}) {
  if (!receipt || typeof receipt !== 'object') {
    return { eligible: false, reason: 'INVALID_RECEIPT', paymentSource: '', collectionMethod: '', amount: 0 };
  }

  // 1. Reject non-receipt voucher types (PTC, PC, CQ, ADJ) & QR intents
  const rawRecordType = String(receipt.recordType || receipt.recordKind || '').trim().toUpperCase();
  if (rawRecordType === 'TINGEE_QR_INTENT' || rawRecordType === 'QR_INTENT' || rawRecordType === 'SUPPLIER_CREDIT_OFFSET_PROPOSAL') {
    return { eligible: false, reason: 'NON_RECEIPT_RECORD', paymentSource: '', collectionMethod: '', amount: 0 };
  }
  const rawVt = String(receipt.voucherType || receipt.type || '').trim();
  if (rawVt) {
    const vt = normalizeVoucherType(rawVt);
    if (vt !== VOUCHER_TYPES.RECEIPT) {
      return {
        eligible: false,
        reason: vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT ? 'PENDING_PTC' : 'NOT_RECEIPT_VOUCHER',
        paymentSource: '',
        collectionMethod: '',
        amount: 0
      };
    }
  }
  if (String(receipt.direction || '').trim().toUpperCase() === 'OUT') {
    return { eligible: false, reason: 'NOT_RECEIPT_VOUCHER', paymentSource: '', collectionMethod: '', amount: 0 };
  }
  if (String(receipt.voucherScope || '').trim().toLowerCase() === 'operating_expense') {
    return { eligible: false, reason: 'NOT_RECEIPT_VOUCHER', paymentSource: '', collectionMethod: '', amount: 0 };
  }

  // 2. Reject unconfirmed / pending / voided / cancelled / non-applied receipts
  const statusTok = normalizeFilterToken(receipt.status || receipt.receiptStatus || '');
  if (statusTok && UNCONFIRMED_OR_INVALID_RECEIPT_STATUSES.has(statusTok)) {
    return { eligible: false, reason: 'PENDING_OR_UNCONFIRMED', paymentSource: '', collectionMethod: '', amount: 0 };
  }
  if (
    receipt.isPending === true
    || receipt.pending === true
    || receipt.isVerified === false
    || receipt.waitingBankStatement === true
    || receipt.isFundTransfer === true
    || receipt.appliedToOrderCash === false
    || receipt.confirmed === false
    || receipt.hasVoucher === false
    || receipt.hasReceiptDoc === false
    || receipt.hasCashReceipt === false
    || receipt.qrCreatedOnly === true
    || receipt.isQrIntent === true
  ) {
    return { eligible: false, reason: 'PENDING_OR_UNCONFIRMED', paymentSource: '', collectionMethod: '', amount: 0 };
  }
  const hasConfirmedStatus = Boolean(statusTok && CONFIRMED_RECEIPT_STATUSES.has(statusTok));
  const hasExplicitConfirmedFlag = Boolean(
    receipt.isVerified === true
    || receipt.verified === true
    || receipt.confirmed === true
    || receipt.isVerifiedDynamicQr === true
  );
  if (!hasConfirmedStatus && !hasExplicitConfirmedFlag) {
    return { eligible: false, reason: 'PENDING_OR_UNCONFIRMED', paymentSource: '', collectionMethod: '', amount: 0 };
  }

  // 3. Reject non-positive amount when amount is explicitly provided
  let amount = 0;
  if (receipt.amount !== undefined && receipt.amount !== null && String(receipt.amount).trim() !== '') {
    amount = Math.round(Number(receipt.amount) || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      return { eligible: false, reason: 'NON_POSITIVE_AMOUNT', paymentSource: '', collectionMethod: '', amount: 0 };
    }
  }

  // 4. Reject non-cash offsets / supplier_fund_offset / credit_offset / pending reconcile
  const offsetCheckTokens = [
    receipt.paymentMethod,
    receipt.method,
    receipt.collectionMethod,
    receipt.paymentChannel,
    receipt.accountGroup,
    receipt.fundAccountGroup,
    receipt.paymentSource,
    receipt.fundSource,
    receipt.accountingImpact,
    receipt.sourceTag,
    receipt.businessCategory
  ].map(normalizeFilterToken).filter(Boolean);

  if (
    receipt.isOffset === true
    || receipt.isSupplierFundOffset === true
    || receipt.isCashFlow === false
    || receipt.createsBankCashflow === false
    || offsetCheckTokens.some((tok) => NON_CASH_OFFSET_TOKENS.has(tok))
  ) {
    return { eligible: false, reason: 'NON_CASH_OFFSET', paymentSource: '', collectionMethod: '', amount: 0 };
  }

  // 5. Determine collectionMethod STRICTLY (qr_code vs cash vs bank_transfer vs other)
  const rawMethodTok = normalizeFilterToken(receipt.collectionMethod || receipt.method || receipt.paymentMethod || '');
  const rawChannelTok = normalizeFilterToken(receipt.paymentChannel || '');
  const sourceTagUpper = String(receipt.sourceTag || '').trim().toUpperCase();
  const verStatusTok = normalizeFilterToken(receipt.verificationStatus || receipt.qrVerificationStatus || '');
  const isQrMethodDeclared = VERIFIED_QR_METHOD_TOKENS.has(rawMethodTok) || VERIFIED_QR_METHOD_TOKENS.has(rawChannelTok);
  const isExplicitlyUnverifiedQr = Boolean(
    receipt.verified === false
    || receipt.qrVerified === false
    || receipt.isVerifiedDynamicQr === false
  );
  const isVerifiedQr = Boolean(
    !isExplicitlyUnverifiedQr
    && (
      receipt.isVerifiedDynamicQr === true
      || VERIFIED_QR_SOURCE_TAGS.has(sourceTagUpper)
      || (isQrMethodDeclared && (
        receipt.verified === true
        || receipt.qrVerified === true
        || receipt.webhookVerified === true
        || ['verified', 'confirmed', 'approved'].includes(verStatusTok)
      ))
    )
  );

  let collectionMethod = '';
  if (isVerifiedQr) {
    collectionMethod = 'qr_code';
  } else if (isQrMethodDeclared) {
    // Declared as QR method/channel but NOT verified QR (e.g. QR created only, or verified === false)
    if (receipt.isManualTransfer === true || (NORMAL_BANK_METHOD_TOKENS.has(rawMethodTok) && !VERIFIED_QR_METHOD_TOKENS.has(rawMethodTok))) {
      collectionMethod = 'bank_transfer';
    } else {
      return { eligible: false, reason: 'UNVERIFIED_QR', paymentSource: '', collectionMethod: '', amount: 0 };
    }
  } else if (rawMethodTok === 'cash' || rawMethodTok === 'tien_mat' || rawChannelTok === 'cash' || rawChannelTok === 'tien_mat') {
    // Cash requires confirmed status or explicit confirmed flag (already verified above)
    collectionMethod = 'cash';
  } else if (NORMAL_BANK_METHOD_TOKENS.has(rawMethodTok) || NORMAL_BANK_METHOD_TOKENS.has(rawChannelTok)) {
    collectionMethod = 'bank_transfer';
  } else if (rawMethodTok || rawChannelTok) {
    collectionMethod = 'other';
  } else if (normalizeFilterToken(receipt.accountGroup) === 'cash') {
    collectionMethod = 'cash';
  } else if (receipt.bankTxId || receipt.linkedBankTxId || receipt.bankAccount || receipt.bankRef) {
    collectionMethod = 'bank_transfer';
  } else {
    return { eligible: false, reason: 'UNKNOWN_METHOD', paymentSource: '', collectionMethod: '', amount: 0 };
  }

  // 6. Determine paymentSource ('company' | 'pl' | 'nts' | 'other') strictly separated from collectionMethod
  let paymentSource = '';
  const sourceCandidates = [
    receipt.paymentSource,
    receipt.fundSource,
    receipt.fundAccountGroup,
    receipt.accountGroup,
    receipt.bankAccountGroup,
    receipt.sourceAccount
  ];
  for (const cand of sourceCandidates) {
    const mapped = normalizePaymentSourceV2Key(cand);
    if (mapped) {
      paymentSource = mapped;
      break;
    }
  }
  if (!paymentSource) {
    const legacyAccTok = normalizeFilterToken(receipt.accountGroup || receipt.fundAccountGroup || '');
    if (legacyAccTok === 'personal_account' || legacyAccTok === 'personal' || legacyAccTok === 'tk_ca_nhan') {
      const hint = foldVi([receipt.bankAccount, receipt.fundLabel, receipt.accountLabel, receipt.note].filter(Boolean).join(' '));
      if (/\bpl\b/.test(hint)) paymentSource = 'pl';
      else if (/\bnts\b/.test(hint)) paymentSource = 'nts';
      else paymentSource = 'other';
    } else if (legacyAccTok === 'cash' || legacyAccTok === 'tien_mat') {
      paymentSource = 'other';
    } else if (collectionMethod === 'qr_code') {
      // Verified Tingee / MB VietQR receipts are strictly on TK Cong ty
      paymentSource = 'company';
    }
  }

  return {
    eligible: true,
    reason: '',
    paymentSource,
    collectionMethod,
    amount
  };
}

/**
 * Evaluates paymentSources + collectionMethod on an order WITHOUT duplicating rows:
 * - If BOTH paymentSources and collectionMethod are selected, requires at least ONE confirmed receipt
 *   satisfying BOTH paymentSource in paymentSources AND collectionMethod === filter.collectionMethod.
 * - If only one is selected, requires at least ONE confirmed receipt satisfying that condition.
 */
export function matchesOrderPaymentFilterV2(order = {}, receipts = null, filterV2 = {}, opts = {}) {
  const f = filterV2 && typeof filterV2 === 'object' ? filterV2 : {};
  const sources = Array.isArray(f.paymentSources) ? f.paymentSources.filter(Boolean) : [];
  const method = String(f.collectionMethod || '').trim().toLowerCase();
  const hasSourceFilter = sources.length > 0;
  const hasMethodFilter = Boolean(method);

  if (!hasSourceFilter && !hasMethodFilter) return true;
  if (!order || typeof order !== 'object') return false;

  const hasExplicitReceiptsArg = Array.isArray(receipts);
  const embeddedReceipts = Array.isArray(order.confirmedReceipts)
    ? order.confirmedReceipts
    : (Array.isArray(order.receipts)
      ? order.receipts
      : (Array.isArray(order.vouchers) ? order.vouchers : null));
  const rawReceipts = hasExplicitReceiptsArg
    ? receipts
    : (Array.isArray(embeddedReceipts) ? embeddedReceipts : []);

  const eligible = [];
  for (const rec of rawReceipts) {
    const c = classifyConfirmedReceiptForFilter(rec);
    if (c.eligible) eligible.push(c);
  }

  // Fallback ONLY when no explicit/authoritative receipt list was provided AND order has webhook-verified dynamicQrReceivedTotal > 0.
  // NEVER synthesize QR from qrGenerated/qrUrl/memo, and NEVER synthesize cash/other without confirmed receipts!
  const isAuthoritative = Boolean(
    opts?.receiptsAuthoritative === true
    || (hasExplicitReceiptsArg && rawReceipts.length > 0)
    || (Array.isArray(embeddedReceipts) && embeddedReceipts.length > 0)
  );
  if (eligible.length === 0 && !isAuthoritative) {
    const qrAmt = Math.max(0, Math.round(Number(order.dynamicQrReceivedTotal) || 0));
    if (qrAmt > 0 && order.qrPointBlockedByReversal !== true) {
      eligible.push({
        eligible: true,
        reason: '',
        paymentSource: 'company',
        collectionMethod: 'qr_code',
        amount: qrAmt
      });
    }
  }

  if (eligible.length === 0) return false;
  const sourceSet = new Set(sources);
  return eligible.some((r) => {
    if (hasSourceFilter && !sourceSet.has(r.paymentSource)) return false;
    if (hasMethodFilter && r.collectionMethod !== method) return false;
    return true;
  });
}

function collectOrderHotelDatesForFilter(order = {}, kind = 'checkIn', isFilteringCancelled = false) {
  const isCheckOut = kind === 'checkOut';
  const activeField = isCheckOut ? 'activeHotelCheckOuts' : 'activeHotelCheckIns';
  const cancelledField = isCheckOut ? 'cancelledHotelCheckOuts' : 'cancelledHotelCheckIns';
  const singleField = isCheckOut ? 'checkOut' : 'checkIn';

  let activeDates = Array.isArray(order[activeField]) ? order[activeField].filter(Boolean) : [];
  let cancelledDates = Array.isArray(order[cancelledField]) ? order[cancelledField].filter(Boolean) : [];

  if (activeDates.length === 0 && cancelledDates.length === 0 && Array.isArray(order.items) && order.items.length > 0) {
    if (isCheckOut) {
      activeDates = extractActiveHotelCheckOuts(order.items);
      cancelledDates = extractCancelledHotelCheckOuts(order.items);
    } else {
      const extracted = extractHotelCheckInDatesFromItems(order.items);
      activeDates = extracted.activeHotelCheckIns;
      cancelledDates = extracted.cancelledHotelCheckIns;
    }
  }

  if (String(order.status || '').trim().toLowerCase() === 'cancelled') {
    if (!isFilteringCancelled) return [];
    return Array.from(new Set([
      ...cancelledDates,
      ...(order[singleField] ? [normalizeIsoDate(order[singleField])] : [])
    ].filter(Boolean)));
  }

  const out = activeDates.length > 0
    ? activeDates.slice()
    : (order[singleField] ? [normalizeIsoDate(order[singleField])].filter(Boolean) : []);
  if (isFilteringCancelled && cancelledDates.length > 0) {
    for (const cd of cancelledDates) {
      if (cd && !out.includes(cd)) out.push(cd);
    }
  }
  return out;
}

/**
 * Pure unified AND matcher for Order List Filter V2 (shared by list and export paths).
 */
export function matchesOrderFilterV2(order = {}, filterV2 = {}, opts = {}) {
  if (!order || typeof order !== 'object') return false;
  const f = filterV2 && typeof filterV2 === 'object' ? filterV2 : {};

  if (!f.includeDeleted && (order.status === 'deleted' || order.isDeleted === true)) return false;
  if (f.excludeCancelled && (order.status === 'cancelled' || order.status === 'deleted' || order.isDeleted === true)) return false;

  // Server-enforced RBAC scope (works even in pure unit tests without Firestore actor helper)
  const scope = f.enforcedScope;
  if (scope && scope.mode === 'own') {
    const ordEmail = normalizeEmail(order.salesEmail || order.ownerEmail || order.createdByEmail || order.createdBy || '');
    const ordSid = sanitizeOpsText(order.salesStaffId || '', 16).toUpperCase();
    const matchByEmail = Boolean(scope.email && ordEmail && ordEmail === scope.email);
    const matchBySid = Boolean(scope.staffId && ordSid && ordSid === scope.staffId);
    if (!matchByEmail && !matchBySid) return false;
  } else if (scope && scope.mode === 'own_or_payment_assigned') {
    const ordEmail = normalizeEmail(order.salesEmail || order.ownerEmail || order.createdByEmail || order.createdBy || '');
    const assignedEmail = normalizeEmail(order.paymentAssigneeEmail || order.assignedPaymentEmail || '');
    const matchOwn = Boolean(scope.email && ordEmail && ordEmail === scope.email);
    const matchAssigned = Boolean(scope.email && assignedEmail && assignedEmail === scope.email);
    if (!matchOwn && !matchAssigned) return false;
  } else if (scope && scope.mode === 'branch') {
    const ordBranch = formatCanonicalBranchCode(order.branchCode || order.branch || '');
    if (!scope.branchCode || !ordBranch || ordBranch !== scope.branchCode) return false;
  }

  if (f.orderType && order.orderType !== f.orderType) return false;
  if (Array.isArray(f.status) && f.status.length > 0) {
    if (!f.status.includes(String(order.status || '').trim().toLowerCase())) return false;
  }
  if (f.todoFilter && !matchesTodoFilterForList(order, f.todoFilter)) return false;
  if (f.netFilter === 'missing_net' && !isOrderMissingNetForList(order)) return false;

  if (f.staffId) {
    const ordSid = sanitizeOpsText(order.salesStaffId || '', 16).toUpperCase();
    let matchedStaff = Boolean(ordSid && ordSid === f.staffId);
    if (!matchedStaff && opts?.staffDirectory?.byStaffId instanceof Map) {
      const profile = opts.staffDirectory.byStaffId.get(f.staffId);
      const ordEmail = normalizeEmail(order.salesEmail || order.createdBy || '');
      if (profile?.email && ordEmail && profile.email === ordEmail) matchedStaff = true;
    }
    if (!matchedStaff) return false;
  }
  if (f.salesEmail && normalizeEmail(order.salesEmail || order.createdBy || '') !== f.salesEmail) {
    return false;
  }
  if (f.branch) {
    const ordBr = foldVi(String(order.branch || '').replace(/^VP\s+/i, ''));
    const ordBrCode = foldVi(String(order.branchCode || ''));
    const targetCode = foldVi(formatCanonicalBranchCode(f.branchRaw || f.branch || ''));
    if (ordBr !== f.branch && (!targetCode || ordBrCode !== targetCode)) return false;
  }

  // Filter: Month/Period & Order Date (same GMT+7 booked date predicate — zero contradiction!)
  if (f.monthYm || f.orderDateFrom || f.orderDateTo) {
    const refBooked = resolveOrderBookedDateVn(order);
    if (!refBooked) return false;
    if (f.monthYm && !refBooked.startsWith(f.monthYm)) return false;
    if (f.orderDateFrom && refBooked < f.orderDateFrom) return false;
    if (f.orderDateTo && refBooked > f.orderDateTo) return false;
  }

  // Filter: Hotel check-in date (active hotels only; cancelled ONLY when status includes 'cancelled')
  if (f.checkInFrom || f.checkInTo) {
    if (order.orderType === OPS_ORDER_TYPES.RETAIL_SERVICE) return false;
    const candidateDates = collectOrderHotelDatesForFilter(order, 'checkIn', Boolean(f.isFilteringCancelled));
    const hasMatch = candidateDates.some((d) => {
      if (!d) return false;
      if (f.checkInFrom && d < f.checkInFrom) return false;
      if (f.checkInTo && d > f.checkInTo) return false;
      return true;
    });
    if (!hasMatch) return false;
  }

  // Filter: Hotel check-out date (active hotels only; cancelled ONLY when status includes 'cancelled')
  if (f.checkOutFrom || f.checkOutTo) {
    if (order.orderType === OPS_ORDER_TYPES.RETAIL_SERVICE) return false;
    const candidateCheckOuts = collectOrderHotelDatesForFilter(order, 'checkOut', Boolean(f.isFilteringCancelled));
    const hasCoMatch = candidateCheckOuts.some((d) => {
      if (!d) return false;
      if (f.checkOutFrom && d < f.checkOutFrom) return false;
      if (f.checkOutTo && d > f.checkOutTo) return false;
      return true;
    });
    if (!hasCoMatch) return false;
  }

  // Filter: Commission status (pending / approved / rejected)
  if (f.commissionStatus) {
    const ordComm = String(order.commissionStatus || 'pending').trim().toLowerCase() || 'pending';
    if (ordComm !== f.commissionStatus) return false;
  }

  // Filter: Customer payment status (unpaid / partial / paid — Chờ giá bán NEVER 0 or paid)
  if (f.customerPayStatus) {
    if (classifyOrderCustomerPayStatus(order) !== f.customerPayStatus) return false;
  }

  // Filter: Supplier payment status (unpaid / partial / paid — Chờ NET NEVER 0 or paid)
  if (f.supplierPayStatus) {
    if (classifyOrderSupplierPayStatus(order) !== f.supplierPayStatus) return false;
  }

  // Filter: VAT (required / not_required) & extended hasVatRequest / vatStatus
  if (f.vatFilter) {
    const hasVat = hasOrderVatRequirement(order);
    if (f.vatFilter === 'required' && !hasVat) return false;
    if (f.vatFilter === 'not_required' && hasVat) return false;
  }
  if (f.hasVatRequest === 'yes' || f.hasVatRequest === 'no') {
    const hasVat = order.hasVatRequest !== undefined ? Boolean(order.hasVatRequest) : hasOrderVatRequirement(order);
    if (f.hasVatRequest === 'yes' && !hasVat) return false;
    if (f.hasVatRequest === 'no' && hasVat) return false;
  }
  if (f.vatStatus) {
    const bucketInfo = order.vatBucket && typeof order.vatBucket === 'object'
      ? order.vatBucket
      : resolveVatOpenQueueBucket(order._vatRequest || null, order);
    const ordVatSt = String(order.vatStatus || '').trim().toLowerCase()
      || (bucketInfo.bucket === 'issued' ? 'issued'
        : (bucketInfo.bucket === 'processing' ? 'processing'
          : (bucketInfo.bucket === 'waiting_sales' ? 'returned'
            : (bucketInfo.bucket === 'unaccepted' || bucketInfo.bucket === 'sales_updated' ? 'requested' : 'none'))));
    if (ordVatSt !== f.vatStatus && String(bucketInfo.bucket || '').toLowerCase() !== f.vatStatus) {
      return false;
    }
  }

  // Filter: customerType, customerSource & serviceType
  if (f.customerType) {
    const ordCusType = normalizeCustomerTypeV6812(order.customerType || '');
    if (ordCusType !== f.customerType) return false;
  }
  if (f.customerSource) {
    const ordSrcKey = getStrictOrderCustomerSourceKey(order.customerSource || '');
    if (ordSrcKey !== f.customerSource) return false;
  }
  if (f.serviceType) {
    const firstIt = Array.isArray(order.items) && order.items[0] ? order.items[0] : null;
    const ordSvcType = String(order.serviceType || firstIt?.serviceType || '').trim().toLowerCase();
    if (ordSvcType !== f.serviceType) return false;
  }

  // Filter: amountField ('totalReceivable' | 'requestedInvoiceAmount') + amountMin / amountMax
  if (f.amountMin !== null || f.amountMax !== null) {
    const rawTargetAmt = f.amountField === 'requestedInvoiceAmount'
      ? (order.requestedInvoiceAmount ?? order._vatRequest?.requestedAmount ?? order._vatRequest?.invoiceAmount ?? order._vatRequest?.totalAmount ?? null)
      : order.totalReceivable;
    const numericAmt = (rawTargetAmt !== null && rawTargetAmt !== undefined && String(rawTargetAmt).trim() !== '' && Number.isFinite(Number(rawTargetAmt)))
      ? Number(rawTargetAmt)
      : null;
    if (numericAmt === null) return false;
    if (f.amountMin !== null && numericAmt < f.amountMin) return false;
    if (f.amountMax !== null && numericAmt > f.amountMax) return false;
  }

  // Filter: V2 Payment Sources + Collection Method (strict confirmed receipts, zero row duplication)
  if ((Array.isArray(f.paymentSources) && f.paymentSources.length > 0) || f.collectionMethod) {
    let orderReceipts = null;
    if (Array.isArray(opts?.receipts)) {
      orderReceipts = opts.receipts;
    } else if (opts?.receiptsByOrder instanceof Map) {
      orderReceipts = opts.receiptsByOrder.get(order.orderCode) || [];
    } else if (opts?.receiptsByOrder && typeof opts.receiptsByOrder === 'object' && Object.prototype.hasOwnProperty.call(opts.receiptsByOrder, order.orderCode)) {
      orderReceipts = opts.receiptsByOrder[order.orderCode] || [];
    }
    if (!matchesOrderPaymentFilterV2(order, orderReceipts, f, opts)) return false;
  }

  // Backward-compat: legacy 6-bit Confirmed Account Group bitmask (ONLY when legacy accountGroup was used without V2 paymentSources)
  if (Array.isArray(f.legacyAccountGroups) && f.legacyAccountGroups.length > 0) {
    const canSeePaid = f.canSeePaid !== false;
    let requestedAccountMask = 0;
    for (const grp of f.legacyAccountGroups) {
      const bit = ACCOUNT_GROUP_BITS[grp] || 0;
      if (!bit) continue;
      requestedAccountMask |= canSeePaid ? (bit | (bit << 3)) : bit;
    }
    if (requestedAccountMask > 0) {
      const rawMask = Math.max(0, Math.min(63, Number(order.confirmedAccountMask) || 0));
      const effectiveMask = canSeePaid ? rawMask : (rawMask & 7);
      if ((effectiveMask & requestedAccountMask) === 0) return false;
    }
  }

  // Search query (supports orderCode, companyName, MST/taxCode, invoiceNumber, guestRepName, payerNames)
  if (f.qFold) {
    const hay = foldVi([
      order.orderCode,
      order.primarySupplierCodeRef,
      order.primaryServiceName,
      order.serviceSummary,
      order.guestRepName,
      order.customerOrCompanyName,
      order.companyName,
      order.buyerName,
      order.taxCode,
      order.mst,
      order.invoiceNumber,
      order.payerNamesLabel,
      order._vatRequest?.companyName,
      order._vatRequest?.buyerName,
      order._vatRequest?.taxCode,
      order._vatRequest?.mst,
      order._vatRequest?.invoiceNumber,
      order.ctvName,
      order.salesStaffName,
      order.salesName,
      order.salesEmail,
      order.salesStaffId,
      order.branchCode,
      order.allotmentTag
    ].join(' '));
    const phoneDigits = normalizeVnPhone(order.guestPhone || '').replace(/\D/g, '');
    const textHit = hay.includes(f.qFold);
    const phoneHit = Boolean(f.qDigits && f.qDigits.length >= 3 && phoneDigits.includes(f.qDigits));
    if (!textHit && !phoneHit) return false;
  }

  return true;
}

/* ==================== ACTION HANDLERS ==================== */

async function handleListOrders(env, saToken, actor, body, config, fetcher, corsHeaders, { isExport = false, exportScope = '' } = {}) {
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  const filterV2 = normalizeOrderFilterV2(body, actor);
  const {
    orderDateFrom,
    orderDateTo,
    checkInFrom,
    checkInTo,
    checkOutFrom,
    checkOutTo,
    status: statusList
  } = filterV2;

  const hasHistoricalStatus = statusList.includes('cancelled') || statusList.includes('completed');
  const useMonthShards = Boolean(
    isExport
    || body?.month
    || body?.includeArchived === true
    || orderDateFrom
    || orderDateTo
    || checkInFrom
    || checkInTo
    || checkOutFrom
    || checkOutTo
    || filterV2.paymentSources.length > 0
    || Boolean(filterV2.collectionMethod)
    || filterV2.legacyAccountGroups.length > 0
    || Boolean(filterV2.customerPayStatus)
    || Boolean(filterV2.supplierPayStatus)
    || Boolean(filterV2.commissionStatus)
    || Boolean(filterV2.vatFilter)
    || Boolean(filterV2.hasVatRequest)
    || Boolean(filterV2.vatStatus)
    || Boolean(filterV2.customerType)
    || Boolean(filterV2.customerSource)
    || Boolean(filterV2.serviceType)
    || filterV2.amountMin !== null
    || filterV2.amountMax !== null
    || Boolean(filterV2.staffId)
    || hasHistoricalStatus
  );

  const staffDirectoryPromise = loadStaffDirectoryForHydration(env, saToken, fetcher);
  let indexDocNames = [];
  if (useMonthShards) {
    const manifestName = fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${dataEnv}_manifest`);
    const activeNames = [];
    for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
      activeNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${dataEnv}_active_${i}`));
    }
    const firstMap = await fsBatchGetDocs(env, saToken, [manifestName, ...activeNames], null, fetcher);
    const manifest = firstMap.get(manifestName)?.data || {};
    const monthParts = manifest.monthParts && typeof manifest.monthParts === 'object' ? manifest.monthParts : {};
    const manifestMonths = Object.keys(monthParts).filter((k) => /^\d{6}$/.test(k)).sort();

    const targetMonthSet = new Set();
    if (orderDateFrom || orderDateTo || body?.month) {
      for (const ym of collectMonthKeysInRange(orderDateFrom, orderDateTo, body?.month, { lookbackMonths: 1 })) {
        targetMonthSet.add(ym);
      }
      if (orderDateFrom && !orderDateTo) {
        const startYm = shiftMonthKey(`${orderDateFrom.slice(0, 4)}${orderDateFrom.slice(5, 7)}`, -1);
        for (const ym of manifestMonths) {
          if (ym >= startYm) targetMonthSet.add(ym);
        }
      } else if (!orderDateFrom && orderDateTo) {
        const endYm = `${orderDateTo.slice(0, 4)}${orderDateTo.slice(5, 7)}`;
        for (const ym of manifestMonths) {
          if (ym <= endYm) targetMonthSet.add(ym);
        }
      }
    }
    if (checkInFrom || checkInTo) {
      for (const ym of collectMonthKeysInRange(checkInFrom, checkInTo, '', { lookbackMonths: 2 })) {
        targetMonthSet.add(ym);
      }
      const endCiYm = checkInTo ? `${checkInTo.slice(0, 4)}${checkInTo.slice(5, 7)}` : '';
      const candidateManifest = endCiYm ? manifestMonths.filter((ym) => ym <= endCiYm) : manifestMonths;
      for (const ym of candidateManifest.slice(-12)) {
        targetMonthSet.add(ym);
      }
    }
    if (checkOutFrom || checkOutTo) {
      for (const ym of collectMonthKeysInRange(checkOutFrom, checkOutTo, '', { lookbackMonths: 2 })) {
        targetMonthSet.add(ym);
      }
      const endCoYm = checkOutTo ? `${checkOutTo.slice(0, 4)}${checkOutTo.slice(5, 7)}` : '';
      const candidateManifest = endCoYm ? manifestMonths.filter((ym) => ym <= endCoYm) : manifestMonths;
      for (const ym of candidateManifest.slice(-12)) {
        targetMonthSet.add(ym);
      }
    }
    if (targetMonthSet.size === 0) {
      for (const ym of manifestMonths.slice(-12)) {
        targetMonthSet.add(ym);
      }
    }

    const targetMonths = Array.from(targetMonthSet).sort();
    const shardNames = [];
    for (const ym of targetMonths) {
      const totalParts = Math.min(10, Math.max(1, Number(monthParts[ym]?.totalParts) || 1));
      for (let p = 1; p <= totalParts; p++) {
        shardNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${dataEnv}_m_${ym}_p${p}`));
      }
    }

    const [shardMap, staffDirectory] = await Promise.all([
      shardNames.length ? fsBatchGetDocs(env, saToken, shardNames.slice(0, 40), null, fetcher) : Promise.resolve(new Map()),
      staffDirectoryPromise
    ]);
    const combined = new Map([...firstMap.entries(), ...shardMap.entries()]);
    indexDocNames = [...activeNames, ...shardNames.slice(0, 40)];
    return await finishListFilter(combined, indexDocNames, actor, body, dataEnv, corsHeaders, staffDirectory, { env, saToken, fetcher, filterV2, isExport, exportScope });
  }

  // Fast default path: 1 single batchGet reading 4 active bucket docs ({env}_active_0..3)
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
    indexDocNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${dataEnv}_active_${i}`));
  }
  const [snapMap, staffDirectory] = await Promise.all([
    fsBatchGetDocs(env, saToken, indexDocNames, null, fetcher),
    staffDirectoryPromise
  ]);
  return await finishListFilter(snapMap, indexDocNames, actor, body, dataEnv, corsHeaders, staffDirectory, { env, saToken, fetcher, filterV2, isExport, exportScope });
}

function isOrderMissingNetForList(o) {
  if (!o || typeof o !== 'object') return false;
  if (o.isDeleted === true) return false;
  const st = String(o.status || '').trim().toLowerCase();
  if (st === 'cancelled' || st === 'deleted') return false;
  if (String(o.pricingStatus || '').trim().toUpperCase() === ORDER_PRICING_STATUSES.PENDING_PRICE) return false;
  if (Array.isArray(o.items) && o.items.length > 0) {
    const activeItems = o.items.filter((it) => {
      if (!it || typeof it !== 'object') return false;
      const itSt = String(it.itemStatus || it.status || '').trim().toLowerCase();
      return itSt !== 'cancelled' && itSt !== 'deleted' && it.isDeleted !== true;
    });
    if (activeItems.length > 0) {
      const anyMissing = activeItems.some((it) => {
        if (Number(it.netMissingCount) > 0 || String(it.netStatus || '').trim().toLowerCase() === 'missing') return true;
        const rawItemNet = it.itemNetTotal ?? it.lineNetTotal ?? it.netTotal;
        if (rawItemNet === null || rawItemNet === undefined || String(rawItemNet).trim() === '') return true;
        return !Number.isFinite(Number(rawItemNet)) || Number(rawItemNet) <= 0;
      });
      if (anyMissing) return true;
    }
  }
  if (Number(o.netMissingCount || 0) > 0) return true;
  if (o.hasCompleteNet === false) return true;
  const rawNet = (o.totalNet !== undefined && o.totalNet !== null && String(o.totalNet).trim() !== '')
    ? o.totalNet
    : o.totalPayable;
  const netMissingByVal = rawNet === undefined || rawNet === null || String(rawNet).trim() === '' || Number(rawNet) <= 0;
  return netMissingByVal && (o.orderProfit === null || o.orderProfit === undefined);
}

function matchesTodoFilterForList(o, todoFilter) {
  if (!todoFilter) return true;
  if (o.isDeleted === true) return false;
  const st = String(o.status || '').trim().toLowerCase();
  if (st === 'cancelled' || st === 'deleted') return false;
  if (todoFilter === 'has_code_unreturned') {
    return isOrderHasCodeUnreturned(o);
  }
  if (todoFilter === 'waiting_code') {
    const hasCode = Boolean(String(o.primarySupplierCodeRef || '').trim());
    if (st === OPS_ITEM_STATUSES.DRAFT_UNSENT || st === OPS_ITEM_STATUSES.SEND_ERROR) return false;
    return st === OPS_ITEM_STATUSES.WAITING_SUPPLIER || (!hasCode && st !== OPS_ITEM_STATUSES.COMPLETED);
  }
  if (todoFilter === 'unsent_orders') {
    return st === OPS_ITEM_STATUSES.DRAFT_UNSENT || st === OPS_ITEM_STATUSES.SEND_ERROR;
  }
  if (todoFilter === 'missing_net') {
    return isOrderMissingNetForList(o);
  }
  return true;
}

/**
 * v6.11.65 (Item #9 — D01/D02): Compute full-filter summary across ALL matched orders BEFORE pagination slicing.
 * - Excludes cancelled/deleted orders completely from sums & active count (reports activeOrderCount & cancelledExcludedCount).
 * - Tracks pendingPriceOrNetCount / hasPendingPrice / hasPendingNet and NEVER treats pending price or missing NET as 0.
 * - Computes all 8 financial metrics (totalReceivable, actualReceived, remainingReceivable, totalPayable, actualPaid,
 *   remainingPayable, projectedProfit, actualProfit).
 * - RBAC hard guard: strips actualPaid & remainingPayable when !canActorSeeActualPaid(actor); strips payable & profit for Tax Accountant.
 */
export function computeOrderListFilterSummary(orders = [], actor = null) {
  const list = Array.isArray(orders) ? orders : [];
  const canSeePaid = actor ? canActorSeeActualPaid(actor) : true;
  const isTax = actor ? isActorTaxAccountantRole(actor) : false;

  let activeOrderCount = 0;
  let cancelledExcludedCount = 0;
  let pendingPriceCount = 0;
  let pendingNetCount = 0;
  let pendingPriceOrNetCount = 0;

  let completeReceivableCount = 0;
  let completePayableCount = 0;
  let completeProfitCount = 0;
  let realizedProfitOrderCount = 0;

  let totalReceivable = 0;
  let actualReceived = 0;
  let remainingReceivable = 0;
  let totalPayable = 0;
  let actualPaid = 0;
  let remainingPayable = 0;
  let projectedProfit = 0;
  let actualProfit = 0;

  for (const o of list) {
    if (!o || typeof o !== 'object') continue;
    const st = String(o.status || '').trim().toLowerCase();
    const isCancelled = (
      st === 'cancelled'
      || st === 'canceled'
      || st === 'deleted'
      || o.isCancelled === true
      || o.isDeleted === true
    );
    if (isCancelled) {
      cancelledExcludedCount += 1;
      continue;
    }

    activeOrderCount += 1;

    const isPendingPrice = Boolean(
      String(o.pricingStatus || '').trim().toUpperCase() === ORDER_PRICING_STATUSES.PENDING_PRICE
      || o.isPendingPrice === true
      || o.totalReceivable === null
    );

    const rawNetVal = (o.totalNet !== undefined && o.totalNet !== null && String(o.totalNet).trim() !== '')
      ? o.totalNet
      : o.totalPayable;
    const hasMissingNetVal = (
      rawNetVal === undefined
      || rawNetVal === null
      || String(rawNetVal).trim() === ''
      || !Number.isFinite(Number(rawNetVal))
      || (Number(rawNetVal) <= 0 && (o.orderProfit === null || o.orderProfit === undefined || isPendingPrice))
    );
    const isPendingNet = Boolean(
      Number(o.netMissingCount || 0) > 0
      || o.hasCompleteNet === false
      || o.hasMissingNet === true
      || o.totalPayable === null
      || o.totalNet === null
      || isOrderMissingNetForList(o)
      || (isPendingPrice && hasMissingNetVal)
    );

    if (isPendingPrice) pendingPriceCount += 1;
    if (isPendingNet) pendingNetCount += 1;
    if (isPendingPrice || isPendingNet) pendingPriceOrNetCount += 1;

    const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    actualReceived += ar;

    let tr = 0;
    let remRec = 0;
    if (!isPendingPrice) {
      completeReceivableCount += 1;
      tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
      remRec = (o.remainingReceivable !== undefined && o.remainingReceivable !== null && o.remainingReceivable !== '')
        ? Math.max(0, Math.round(Number(o.remainingReceivable) || 0))
        : Math.max(0, tr - ar);
      totalReceivable += tr;
      remainingReceivable += remRec;
    }

    const ap = Math.max(0, Math.round(Number(o.actualPaid) || 0));
    const creditOffset = Math.max(
      0,
      Math.round(Number(o.supplierCreditOffsetApprovedVnd ?? o.supplierCreditOffsetVnd) || 0)
    );
    actualPaid += ap;

    let tp = 0;
    if (!isPendingNet) {
      completePayableCount += 1;
      tp = Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
      const remPay = (o.remainingPayable !== undefined && o.remainingPayable !== null && o.remainingPayable !== '')
        ? Math.max(0, Math.round(Number(o.remainingPayable) || 0))
        : Math.max(0, tp - ap - creditOffset);
      totalPayable += tp;
      remainingPayable += remPay;
    }

    if (!isPendingPrice && !isPendingNet) {
      completeProfitCount += 1;
      const expProfit = (typeof o.orderProfit === 'number' && Number.isFinite(o.orderProfit))
        ? Math.round(o.orderProfit)
        : (tr - tp);
      projectedProfit += expProfit;

      const explicitRealized = o.realizedProfit ?? o.actualProfit ?? o.profitActual;
      if (explicitRealized !== undefined && explicitRealized !== null && explicitRealized !== '' && Number.isFinite(Number(explicitRealized))) {
        realizedProfitOrderCount += 1;
        actualProfit += Math.round(Number(explicitRealized));
      } else if (tr > 0 && remRec === 0 && ar >= tr) {
        realizedProfitOrderCount += 1;
        const effectiveCost = canSeePaid ? Math.max(tp, ap + creditOffset) : tp;
        actualProfit += Math.round(ar - effectiveCost);
      }
    }
  }

  const hasPendingPrice = pendingPriceCount > 0;
  const hasPendingNet = pendingNetCount > 0;

  const finalTotalReceivable = (activeOrderCount > 0 && completeReceivableCount === 0 && hasPendingPrice)
    ? null
    : totalReceivable;
  const finalRemainingReceivable = (activeOrderCount > 0 && completeReceivableCount === 0 && hasPendingPrice)
    ? null
    : remainingReceivable;
  const finalTotalPayable = (activeOrderCount > 0 && completePayableCount === 0 && hasPendingNet)
    ? null
    : totalPayable;
  const finalRemainingPayable = (activeOrderCount > 0 && completePayableCount === 0 && hasPendingNet)
    ? null
    : remainingPayable;
  const finalProjectedProfit = (activeOrderCount > 0 && completeProfitCount === 0 && (hasPendingPrice || hasPendingNet))
    ? null
    : projectedProfit;
  const finalActualProfit = (activeOrderCount > 0 && completeProfitCount === 0 && (hasPendingPrice || hasPendingNet))
    ? null
    : actualProfit;

  const summary = {
    totalMatchedCount: list.length,
    activeOrderCount,
    cancelledExcludedCount,
    pendingPriceCount,
    pendingNetCount,
    pendingPriceOrNetCount,
    hasPendingPrice,
    hasPendingNet,
    completeReceivableCount,
    completePayableCount,
    completeProfitCount,
    realizedProfitOrderCount,
    totalReceivable: finalTotalReceivable,
    actualReceived,
    remainingReceivable: finalRemainingReceivable
  };

  if (!isTax) {
    summary.totalPayable = finalTotalPayable;
    if (canSeePaid) {
      summary.actualPaid = actualPaid;
      summary.remainingPayable = finalRemainingPayable;
    }
    summary.projectedProfit = finalProjectedProfit;
    summary.actualProfit = finalActualProfit;
  }

  return summary;
}

function applyAuthoritativeOrderDocFields(o, d) {
  if (!d || typeof d !== 'object') return o;
  const hasPosDocRec = hasValidSellPrice(d);
  const isPendingPriceDoc = !hasPosDocRec
    && (String(d.pricingStatus || '').trim().toUpperCase() === ORDER_PRICING_STATUSES.PENDING_PRICE
      || d.totalReceivable === null);
  const resolvedDocPricingStatus = hasPosDocRec
    ? ORDER_PRICING_STATUSES.COMPLETE
    : (d.pricingStatus || (isPendingPriceDoc ? ORDER_PRICING_STATUSES.PENDING_PRICE : ''));
  const firstSummarySupplier = Array.isArray(d.serviceCodeSummaries) && d.serviceCodeSummaries.length > 0
    ? sanitizeOpsText(d.serviceCodeSummaries[0]?.supplierName || d.serviceCodeSummaries[0]?.title || '', 160)
    : '';
  const fullPrimaryServiceName = sanitizeOpsText(
    d.primaryServiceName || firstSummarySupplier || d.serviceSummary || o.primaryServiceName || '',
    160
  );
  const ordSrcKey = getStrictOrderCustomerSourceKey(d.customerSource || '');
  return {
    ...o,
    ...(fullPrimaryServiceName ? { primaryServiceName: fullPrimaryServiceName } : {}),
    ...(d.orderName !== undefined ? { orderName: sanitizeOpsText(d.orderName, 160) } : {}),
    ...(d.orderNameLocked !== undefined ? { orderNameLocked: d.orderNameLocked === true } : {}),
    ...(d.guestRepName ? { guestRepName: sanitizeOpsText(d.guestRepName, 120) } : {}),
    ...(d.guestPhone !== undefined ? { guestPhone: sanitizeOpsText(d.guestPhone, 32) } : {}),
    ...(d.ctvName !== undefined ? { ctvName: sanitizeOpsText(d.ctvName, 120) } : {}),
    ...(d.agencyName !== undefined ? { agencyName: sanitizeOpsText(d.agencyName, 120) } : {}),
    ...(d.ctvProfileCode !== undefined ? { ctvProfileCode: sanitizeOpsText(d.ctvProfileCode, 32) } : {}),
    ...(d.customerMode ? { customerMode: sanitizeOpsText(d.customerMode, 32) } : {}),
    ...(d.primarySupplierCode ? { primarySupplierCode: sanitizeOpsText(d.primarySupplierCode, 24).toUpperCase() } : {}),
    ...(Array.isArray(d.itemIds) && d.itemIds.length > 0 ? { itemIds: d.itemIds } : {}),
    ...(d.serviceType ? { serviceType: String(d.serviceType).trim().toLowerCase() } : {}),
    ...(d.serviceSummary ? { serviceSummary: sanitizeOpsText(d.serviceSummary, 240) } : {}),
    ...(d.roomSummary ? { roomSummary: sanitizeOpsText(d.roomSummary, 240) } : {}),
    ...(d.roomsCount !== undefined ? { roomsCount: Math.max(0, Math.floor(Number(d.roomsCount) || 0)) } : {}),
    ...(d.customerType ? { customerType: normalizeCustomerTypeV6812(d.customerType) } : {}),
    customerSource: ordSrcKey,
    customerSourceLabel: ordSrcKey ? (CRM_CUSTOMER_SOURCE_LABELS[ordSrcKey] || '') : '',
    ...(d.invoiceBuyerType ? { invoiceBuyerType: sanitizeOpsText(d.invoiceBuyerType, 32) } : {}),
    ...(d.invoiceCompanyName ? { invoiceCompanyName: sanitizeOpsText(d.invoiceCompanyName, 200) } : {}),
    ...(d.invoiceTaxCode ? { invoiceTaxCode: sanitizeOpsText(d.invoiceTaxCode, 32) } : {}),
    ...(d.taxCode ? { taxCode: sanitizeOpsText(d.taxCode, 32) } : {}),
    ...(d.companyName ? { companyName: sanitizeOpsText(d.companyName, 200) } : {}),
    ...(d.vatConfirmedAt ? { vatConfirmedAt: String(d.vatConfirmedAt) } : {}),
    ...(d.vatConfirmedByName ? { vatConfirmedByName: sanitizeOpsText(d.vatConfirmedByName, 120) } : {}),
    ...(d.note !== undefined ? { note: sanitizeOpsText(d.note, 400) } : {}),
    ...(d.bookedDate || d.bookingDate ? { bookedDate: normalizeIsoDate(d.bookedDate || d.bookingDate) || o.bookedDate } : {}),
    ...(d.salesStaffId ? { salesStaffId: sanitizeOpsText(d.salesStaffId, 16).toUpperCase() } : {}),
    ...(d.cancelRequestStatus ? { cancelRequestStatus: d.cancelRequestStatus } : {}),
    ...(d.hasPendingCancelRequest !== undefined ? { hasPendingCancelRequest: Boolean(d.hasPendingCancelRequest) } : {}),
    ...(d.pendingCancelRequest ? { pendingCancelRequest: d.pendingCancelRequest } : {}),
    ...(resolvedDocPricingStatus ? { pricingStatus: resolvedDocPricingStatus } : {}),
    ...(isPendingPriceDoc
      ? { totalReceivable: null }
      : (d.totalReceivable !== undefined ? { totalReceivable: Math.max(0, Math.round(Number(d.totalReceivable) || 0)) } : {})),
    ...(d.voucherDiscountVnd !== undefined ? { voucherDiscountVnd: Math.max(0, Math.round(Number(d.voucherDiscountVnd) || 0)) } : {}),
    ...(d.actualReceived !== undefined ? { actualReceived: Math.max(0, Math.round(Number(d.actualReceived) || 0)) } : {}),
    ...(d.customerRefundPaid !== undefined ? { customerRefundPaid: Math.max(0, Math.round(Number(d.customerRefundPaid) || 0)) } : {}),
    ...(d.netCustomerReceived !== undefined ? { netCustomerReceived: Math.max(0, Math.round(Number(d.netCustomerReceived) || 0)) } : {}),
    ...(d.totalNet !== undefined ? { totalNet: d.totalNet === null ? null : Math.max(0, Math.round(Number(d.totalNet) || 0)) } : {}),
    ...(d.totalPayable !== undefined ? { totalPayable: d.totalPayable === null ? null : Math.max(0, Math.round(Number(d.totalPayable) || 0)) } : {}),
    ...(d.actualPaid !== undefined ? { actualPaid: Math.max(0, Math.round(Number(d.actualPaid) || 0)) } : {}),
    ...(d.orderProfit !== undefined ? { orderProfit: d.orderProfit } : {}),
    ...(d.hasCompleteNet !== undefined ? { hasCompleteNet: Boolean(d.hasCompleteNet) } : {}),
    ...(d.hasAccountingNote !== undefined
      ? { hasAccountingNote: Boolean(d.hasAccountingNote) }
      : (String(d.accountingNote || '').trim() ? { hasAccountingNote: true } : {})),
    ...(d.netMissingCount !== undefined ? { netMissingCount: Number(d.netMissingCount) || 0 } : {}),
    ...(d.commissionStatus ? { commissionStatus: String(d.commissionStatus).trim().toLowerCase() } : {}),
    ...(d.needsInvoice !== undefined ? { needsInvoice: d.needsInvoice === true } : {}),
    ...(d.vatRequired !== undefined ? { vatRequired: d.vatRequired === true } : {}),
    ...(d.vatStatus !== undefined ? { vatStatus: String(d.vatStatus || '').trim().toLowerCase() } : {}),
    ...(d.invoiceStatus !== undefined ? { invoiceStatus: String(d.invoiceStatus || '').trim().toLowerCase() } : {}),
    ...(d.invoiceNumber !== undefined ? { invoiceNumber: String(d.invoiceNumber || '') } : {}),
    ...(d.invoiceRequestId !== undefined ? { invoiceRequestId: String(d.invoiceRequestId || '') } : {}),
    ...(d.dynamicQrReceivedTotal !== undefined ? { dynamicQrReceivedTotal: Math.max(0, Math.round(Number(d.dynamicQrReceivedTotal) || 0)) } : {}),
    ...(d.qrPointAwarded !== undefined ? { qrPointAwarded: d.qrPointAwarded === true } : {}),
    ...(d.paidViaQr !== undefined ? { paidViaQr: d.paidViaQr === true } : {}),
    ...(d.qrPointBlockedByReversal !== undefined ? { qrPointBlockedByReversal: d.qrPointBlockedByReversal === true } : {}),
    ...(Array.isArray(d.activeHotelCheckIns) && d.activeHotelCheckIns.length > 0 ? { activeHotelCheckIns: d.activeHotelCheckIns } : {}),
    ...(Array.isArray(d.cancelledHotelCheckIns) && d.cancelledHotelCheckIns.length > 0 ? { cancelledHotelCheckIns: d.cancelledHotelCheckIns } : {}),
    ...(Array.isArray(d.activeHotelCheckOuts) && d.activeHotelCheckOuts.length > 0 ? { activeHotelCheckOuts: d.activeHotelCheckOuts } : {}),
    ...(Array.isArray(d.cancelledHotelCheckOuts) && d.cancelledHotelCheckOuts.length > 0 ? { cancelledHotelCheckOuts: d.cancelledHotelCheckOuts } : {}),
    ...(d.primarySupplierCodeRef !== undefined ? { primarySupplierCodeRef: String(d.primarySupplierCodeRef || '') } : {}),
    ...(Array.isArray(d.supplierCodes) ? { supplierCodes: d.supplierCodes } : {}),
    ...(d.supplierCodeStatus ? { supplierCodeStatus: d.supplierCodeStatus } : {}),
    ...(d.missingCodeCount !== undefined ? { missingCodeCount: Number(d.missingCodeCount) || 0 } : {}),
    ...(Array.isArray(d.serviceCodeSummaries) ? { serviceCodeSummaries: d.serviceCodeSummaries } : {}),
    ...(d.codeReturnedToCustomer !== undefined ? { codeReturnedToCustomer: d.codeReturnedToCustomer === true } : {}),
    ...(d.unreturnedCodeItemsCount !== undefined ? { unreturnedCodeItemsCount: Math.max(0, Number(d.unreturnedCodeItemsCount) || 0) } : {}),
    ...(Array.isArray(d.paymentSchedules) ? { paymentSchedules: d.paymentSchedules } : {}),
    ...(d.nextPaymentDueDate !== undefined ? { nextPaymentDueDate: String(d.nextPaymentDueDate || '') } : {}),
    ...(d.supplierPaymentDueDate !== undefined ? { supplierPaymentDueDate: String(d.supplierPaymentDueDate || '') } : {}),
    ...(d.supplierCreditOffsetApprovedVnd !== undefined ? { supplierCreditOffsetApprovedVnd: Math.max(0, Math.round(Number(d.supplierCreditOffsetApprovedVnd) || 0)) } : {})
  };
}

async function finishListFilter(snapMap, indexDocNames, actor, body, dataEnv, corsHeaders, staffDirectory = null, hydrateCtx = null) {
  const byCode = new Map();
  let indexDocsRead = 0;

  for (const name of indexDocNames) {
    const snap = snapMap.get(name);
    if (!snap?.exists || !snap.data) continue;
    indexDocsRead += 1;
    const entries = snap.data.entries && typeof snap.data.entries === 'object' ? snap.data.entries : {};
    for (const rawVal of Object.values(entries)) {
      const decoded = decodeOrderIndexEntry(rawVal);
      if (!decoded || !decoded.orderCode) continue;
      const prev = byCode.get(decoded.orderCode);
      if (!prev || decoded.updatedAtEpoch >= prev.updatedAtEpoch) {
        byCode.set(decoded.orderCode, decoded);
      }
    }
  }

  const filterV2 = hydrateCtx?.filterV2 || normalizeOrderFilterV2(body, actor);
  const isExport = hydrateCtx?.isExport === true;
  const allowIncludeDeleted = filterV2.includeDeleted;
  const staffBranchByEmail = buildStaffBranchByEmailMap(staffDirectory);

  let candidateOrders = Array.from(byCode.values()).map((o) => hydrateOrderStaffFields(o, staffDirectory));
  const hydratedOrderCodes = new Set();

  // Optional pre-filter batch hydrate of live order metadata when <= 600 candidates.
  // (Always backed by mandatory Post-Pagination Hydration below even when total > 600!)
  if (hydrateCtx?.env && hydrateCtx?.saToken && candidateOrders.length > 0 && candidateOrders.length <= 600) {
    try {
      const fullMap = new Map();
      for (let i = 0; i < candidateOrders.length; i += 200) {
        const chunkNames = candidateOrders
          .slice(i, i + 200)
          .map((o) => fsDocName(hydrateCtx.env, OPS_COLLECTIONS.ORDERS, o.orderCode));
        const chunkRes = await fsBatchGetDocs(hydrateCtx.env, hydrateCtx.saToken, chunkNames, null, hydrateCtx.fetcher);
        for (const [k, v] of chunkRes.entries()) fullMap.set(k, v);
      }
      candidateOrders = candidateOrders.map((o) => {
        const snap = fullMap.get(fsDocName(hydrateCtx.env, OPS_COLLECTIONS.ORDERS, o.orderCode));
        if (!snap?.exists || !snap.data) return o;
        hydratedOrderCodes.add(o.orderCode);
        return applyAuthoritativeOrderDocFields(o, snap.data);
      });
    } catch {
      // Non-fatal: continue with index data
    }
  }

  // T29-M06: Tag pending supplier credit offset proposals on list rows (especially for NV007 M04-04 badge)
  if (hydrateCtx?.env && hydrateCtx?.saToken && (actor.isSuperAdmin || actor.isGeneralAccountant || isActorPaymentAccountantRole(actor))) {
    try {
      const pendingOffRes = await fsRunQuery(
        hydrateCtx.env,
        hydrateCtx.saToken,
        OPS_COLLECTIONS.FUND_LEDGERS,
        { fieldPath: 'status', op: 'EQUAL', value: 'pending_approval', limit: 200, fallbackToBounded: true, maxFallbackDocs: 300 },
        hydrateCtx.fetcher
      ).catch(() => ({ docs: [] }));
      const pendingByOrder = new Map();
      for (const row of (pendingOffRes?.docs || [])) {
        const d = row?.data || {};
        const rk = String(d.recordKind || '').trim().toUpperCase();
        if (rk !== 'SUPPLIER_CREDIT_OFFSET_PROPOSAL') continue;
        const pEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
        if (pEnv !== dataEnv) continue;
        const targetOc = cleanOpsDocId(d.targetOrderCode || d.orderCode || '', 40).toUpperCase();
        if (!targetOc) continue;
        const curEntry = pendingByOrder.get(targetOc) || { count: 0, totalVnd: 0 };
        curEntry.count += 1;
        curEntry.totalVnd += Math.max(0, Math.round(Number(d.amountVnd) || 0));
        pendingByOrder.set(targetOc, curEntry);
      }
      if (pendingByOrder.size > 0) {
        candidateOrders = candidateOrders.map((o) => {
          const hit = pendingByOrder.get(o.orderCode);
          if (!hit) return o;
          return {
            ...o,
            hasPendingCreditOffset: true,
            pendingCreditOffsetCount: hit.count,
            pendingCreditOffsetTotalVnd: hit.totalVnd
          };
        });
      }
    } catch {
      // Non-fatal
    }
  }

  const isTaxAccountant = isActorTaxAccountantRole(actor);
  const exportScope = String(hydrateCtx?.exportScope || '').trim();
  const vatFlaggedOrderCodes = candidateOrders
    .filter((o) => {
      const st = String(o.vatStatus || o.invoiceStatus || '').trim().toLowerCase();
      return Boolean(
        o.needsInvoice === true
        || o.vatRequired === true
        || o.hasVatRequest === true
        || Boolean(o.invoiceRequestId)
        || (st && !['none', 'unrequested', 'rejected', 'withdrawn', 'voided', 'cancelled', 'canceled', 'deleted'].includes(st))
      );
    })
    .map((o) => o.orderCode)
    .filter(Boolean);
  const needsVatRequestLookup = Boolean(
    isTaxAccountant
    || filterV2.hasVatRequest
    || filterV2.vatStatus
    || filterV2.amountField === 'requestedInvoiceAmount'
    || Boolean(filterV2.qFold)
    || vatFlaggedOrderCodes.length > 0
  );
  const vatRequestByOrder = new Map();
  if (needsVatRequestLookup && hydrateCtx?.env && hydrateCtx?.saToken && candidateOrders.length > 0) {
    try {
      const lookupAllCandidates = Boolean(
        isTaxAccountant
        || filterV2.hasVatRequest
        || filterV2.vatStatus
        || filterV2.amountField === 'requestedInvoiceAmount'
        || Boolean(filterV2.qFold)
      );
      const candidateCodes = (lookupAllCandidates
        ? candidateOrders.map((o) => o.orderCode).filter(Boolean)
        : vatFlaggedOrderCodes);
      const vatRes = await fsRunQuery(
        hydrateCtx.env,
        hydrateCtx.saToken,
        OPS_COLLECTIONS.INVOICE_REQUESTS,
        { fieldPath: 'orderCode', op: 'IN', values: candidateCodes, limit: 1000, fallbackToBounded: true, maxFallbackDocs: 1000 },
        hydrateCtx.fetcher
      ).catch(() => ({ docs: [] }));
      const rankVatReq = (req) => {
        const st = String(req?.status || '').trim().toLowerCase();
        if (st === 'issued') return 5;
        if (st === 'processing' || st === 'verified') return 4;
        if (st === 'requested' || st === 'pending') return 3;
        if (st === 'returned') return 2;
        return 1;
      };
      for (const row of (vatRes?.docs || [])) {
        const d = row?.data || {};
        const rEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
        if (d.dataEnv && rEnv !== dataEnv) continue;
        const oc = cleanOpsDocId(d.orderCode || '', 48).toUpperCase();
        if (!oc) continue;
        const reqObj = { requestId: row.id || d.requestId || '', ...d };
        const prev = vatRequestByOrder.get(oc);
        if (!prev || rankVatReq(reqObj) > rankVatReq(prev)
          || (rankVatReq(reqObj) === rankVatReq(prev) && String(reqObj.updatedAt || reqObj.createdAt || '') >= String(prev.updatedAt || prev.createdAt || ''))) {
          vatRequestByOrder.set(oc, reqObj);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  if (vatRequestByOrder.size > 0) {
    candidateOrders = candidateOrders.map((o) => {
      const req = vatRequestByOrder.get(o.orderCode) || null;
      if (!req) return o;
      const vatBucket = resolveVatOpenQueueBucket(req, o);
      const reqSt = String(req.status || req.vatStatus || '').trim().toLowerCase();
      const hasVatReq = Boolean(req.requestedBySales !== false && !['withdrawn', 'rejected', 'cancelled', 'canceled', 'voided', 'deleted'].includes(reqSt));
      const rawReqAmt = hasVatReq ? (req.requestedAmount ?? req.invoiceAmount ?? req.totalAmount ?? req.amount) : null;
      const requestedInvoiceAmount = (rawReqAmt !== null && rawReqAmt !== undefined && String(rawReqAmt).trim() !== '' && Number.isFinite(Number(rawReqAmt)))
        ? Math.max(0, Math.round(Number(rawReqAmt)))
        : null;
      const vatSummary = buildCompactVatSummaryForOrder(req, o);
      return {
        ...o,
        _vatRequest: req,
        hasVatRequest: hasVatReq,
        requestedInvoiceAmount,
        vatBucket,
        ...(vatSummary ? { vatSummary } : {}),
        ...(req.companyName ? { companyName: sanitizeOpsText(req.companyName, 200) } : {}),
        ...(req.buyerName ? { buyerName: sanitizeOpsText(req.buyerName, 200) } : {}),
        ...(req.taxCode || req.mst ? { taxCode: sanitizeOpsText(req.taxCode || req.mst, 32) } : {}),
        ...(req.invoiceNumber ? { invoiceNumber: sanitizeOpsText(req.invoiceNumber, 64) } : {})
      };
    });
  }

  // Ensure every row preserves strict customerSource ('' for legacy empty orders) and compact vatSummary if VAT exists
  candidateOrders = candidateOrders.map((o) => {
    const ordSrcKey = getStrictOrderCustomerSourceKey(o.customerSource || '');
    const ordSrcLabel = ordSrcKey ? (CRM_CUSTOMER_SOURCE_LABELS[ordSrcKey] || '') : '';
    const existingSummary = o.vatSummary || buildCompactVatSummaryForOrder(o._vatRequest || null, o);
    return {
      ...o,
      customerSource: ordSrcKey,
      customerSourceLabel: ordSrcLabel,
      ...(existingSummary ? { vatSummary: existingSummary } : {})
    };
  });

  // Stage 1: Cheap non-payment visibility & scalar/date filters (AND)
  const filterWithoutPayment = { ...filterV2, paymentSources: [], collectionMethod: '' };
  let orders = candidateOrders.filter((o) => {
    if (!canActorViewOrder(actor, o, { allowDeleted: allowIncludeDeleted, staffBranchByEmail })) return false;
    return matchesOrderFilterV2(o, filterWithoutPayment, { staffDirectory });
  });

  // Stage 2: Strict confirmed-receipt lookup (for payment filters, Tax Accountant, AND Sales/ADOS/Manager/Accountant `Đã thu` payer display)
  const needsPaymentFilter = filterV2.paymentSources.length > 0 || Boolean(filterV2.collectionMethod);
  const needsReceiptLookupBeforeSlice = needsPaymentFilter || isTaxAccountant;
  const receiptsByOrder = new Map();
  const loadReceiptsIntoMap = async (targetOrders) => {
    let loadedCount = 0;
    let querySucceeded = false;
    if (!hydrateCtx?.env || !hydrateCtx?.saToken || !Array.isArray(targetOrders) || targetOrders.length === 0) {
      return { loadedCount, querySucceeded };
    }
    try {
      const orderCodes = targetOrders.map((o) => o.orderCode).filter(Boolean);
      const orderCodeSet = new Set(orderCodes.map((c) => String(c).toUpperCase()));
      const vRes = await fsRunQuery(
        hydrateCtx.env,
        hydrateCtx.saToken,
        OPS_COLLECTIONS.VOUCHERS_CASH,
        { fieldPath: 'orderCode', op: 'IN', values: orderCodes, limit: 2000, fallbackToBounded: true, maxFallbackDocs: 2000 },
        hydrateCtx.fetcher
      );
      querySucceeded = true;
      for (const row of (vRes?.docs || [])) {
        const v = row?.data || {};
        const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
        if (vEnv !== dataEnv) continue;
        const baseVoucher = { voucherId: row.id || '', ...v };
        const allocList = Array.isArray(v.allocations)
          ? v.allocations
          : (Array.isArray(v.orderAllocations) ? v.orderAllocations : null);
        if (allocList && allocList.length > 0) {
          for (const a of allocList) {
            if (!a || typeof a !== 'object') continue;
            const aOc = cleanOpsDocId(a.orderCode || '', 48).toUpperCase();
            if (!aOc || !orderCodeSet.has(aOc)) continue;
            loadedCount += 1;
            const arr = receiptsByOrder.get(aOc) || [];
            arr.push(baseVoucher);
            receiptsByOrder.set(aOc, arr);
          }
          continue;
        }
        const oc = cleanOpsDocId(v.orderCode || '', 48).toUpperCase();
        if (!oc || !orderCodeSet.has(oc)) continue;
        loadedCount += 1;
        const arr = receiptsByOrder.get(oc) || [];
        arr.push(baseVoucher);
        receiptsByOrder.set(oc, arr);
      }
    } catch {
      querySucceeded = false;
    }
    return { loadedCount, querySucceeded };
  };

  if (needsReceiptLookupBeforeSlice && orders.length > 0) {
    const { loadedCount: vouchersLoadedCount, querySucceeded: vouchersQuerySucceeded } = await loadReceiptsIntoMap(orders);
    if (needsPaymentFilter) {
      const authoritativeAll = Boolean(vouchersQuerySucceeded && vouchersLoadedCount > 0);
      orders = orders.filter((o) => {
        const recs = receiptsByOrder.get(o.orderCode) || [];
        return matchesOrderPaymentFilterV2(o, recs, filterV2, {
          receiptsAuthoritative: authoritativeAll || receiptsByOrder.has(o.orderCode)
        });
      });
    }
  }

  orders.sort((a, b) => (b.updatedAtEpoch || 0) - (a.updatedAtEpoch || 0) || b.orderCode.localeCompare(a.orderCode));

  // M16/M17: Reconcile suspect orders (totalNet === 0 && totalReceivable > 0 OR missing primarySupplierCodeRef OR supplierCodeStatus === 'pending')
  // against canonical ops_order_items BEFORE computing filterSummary so List & filterSummary NEVER use stale header totals!
  const itemReconciledOrderCodes = new Set();
  if (hydrateCtx?.env && hydrateCtx?.saToken && orders.length > 0) {
    const suspectBeforeSummary = orders.filter((o) => orderNeedsItemReconciliation(o)).slice(0, 400);
    if (suspectBeforeSummary.length > 0) {
      const suspectItemsMap = await batchLoadOrderItemsMap(
        hydrateCtx.env,
        hydrateCtx.saToken,
        suspectBeforeSummary,
        hydrateCtx.fetcher
      );
      if (suspectItemsMap.size > 0) {
        orders = orders.map((o) => {
          const foundItems = suspectItemsMap.get(o.orderCode);
          if (!foundItems || foundItems.length === 0) return o;
          itemReconciledOrderCodes.add(o.orderCode);
          return reconcileOrderHeaderFromItems(o, foundItems);
        });
      }
    }
  }

  // v6.11.65 (Item #9): Compute filterSummary on the ENTIRE matched (and reconciled) order set BEFORE pagination slicing!
  const matchedOrdersAll = orders;
  let filterSummary = computeOrderListFilterSummary(matchedOrdersAll, actor);

  const total = matchedOrdersAll.length;
  const maxLimit = isExport ? 2000 : 500;
  const defaultLimit = isExport ? 1000 : 200;
  const limit = Math.min(maxLimit, Math.max(1, Math.floor(Number(body?.limit ?? body?.pageSize) || defaultLimit)));
  const requestedPage = Number(body?.page);
  const offset = (body?.offset !== undefined && body?.offset !== null && body?.offset !== '')
    ? Math.max(0, Math.floor(Number(body.offset) || 0))
    : (Number.isFinite(requestedPage) && requestedPage >= 1 ? (Math.floor(requestedPage) - 1) * limit : 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(totalPages, Math.floor(offset / limit) + 1);
  const pageSize = limit;
  orders = matchedOrdersAll.slice(offset, offset + limit);

  // M23 (v6.11.77) + M16/M17: ALWAYS run Post-Pagination Hydration from authoritative ops_orders AND reconcile
  // hydrated current-page orders from canonical ops_order_items (even when total candidateOrders > 600!).
  if (hydrateCtx?.env && hydrateCtx?.saToken && orders.length > 0) {
    let pageFinancialsChanged = false;
    const missingHydration = orders.filter((o) => o?.orderCode && !hydratedOrderCodes.has(o.orderCode));
    if (missingHydration.length > 0) {
      try {
        const pageDocMap = new Map();
        for (let i = 0; i < missingHydration.length; i += 200) {
          const chunkNames = missingHydration
            .slice(i, i + 200)
            .map((o) => fsDocName(hydrateCtx.env, OPS_COLLECTIONS.ORDERS, o.orderCode));
          const chunkRes = await fsBatchGetDocs(hydrateCtx.env, hydrateCtx.saToken, chunkNames, null, hydrateCtx.fetcher);
          for (const [k, v] of chunkRes.entries()) pageDocMap.set(k, v);
        }
        orders = orders.map((o) => {
          if (!o?.orderCode || hydratedOrderCodes.has(o.orderCode)) return o;
          const snap = pageDocMap.get(fsDocName(hydrateCtx.env, OPS_COLLECTIONS.ORDERS, o.orderCode));
          if (!snap?.exists || !snap.data) return o;
          hydratedOrderCodes.add(o.orderCode);
          // Force re-reconciliation after authoritative ops_orders doc is applied
          itemReconciledOrderCodes.delete(o.orderCode);
          pageFinancialsChanged = true;
          return applyAuthoritativeOrderDocFields(o, snap.data);
        });
      } catch {
        // Non-fatal: continue with available data
      }
    }

    // Reconcile all current-page orders not yet reconciled against canonical ops_order_items
    // (fixes stale totalNet/orderProfit/CODE AND recovers truncated primaryServiceName <= 8 chars!)
    const pageNeedItems = orders.filter((o) => {
      if (!o?.orderCode || itemReconciledOrderCodes.has(o.orderCode)) return false;
      const st = String(o.status || '').trim().toLowerCase();
      if (st === 'deleted' || o.isDeleted === true) return false;
      return true;
    });
    if (pageNeedItems.length > 0) {
      const pageItemsMap = await batchLoadOrderItemsMap(
        hydrateCtx.env,
        hydrateCtx.saToken,
        pageNeedItems,
        hydrateCtx.fetcher
      );
      if (pageItemsMap.size > 0) {
        orders = orders.map((o) => {
          const foundItems = pageItemsMap.get(o.orderCode);
          if (!foundItems || foundItems.length === 0) return o;
          itemReconciledOrderCodes.add(o.orderCode);
          const reconciled = reconcileOrderHeaderFromItems(o, foundItems);
          if (
            reconciled.totalNet !== o.totalNet
            || reconciled.totalPayable !== o.totalPayable
            || reconciled.orderProfit !== o.orderProfit
            || reconciled.hasCompleteNet !== o.hasCompleteNet
            || reconciled.totalReceivable !== o.totalReceivable
          ) {
            pageFinancialsChanged = true;
          }
          return reconciled;
        });
      }
    }

    if (pageFinancialsChanged) {
      const updatedByCode = new Map(orders.map((o) => [o.orderCode, o]));
      const reconciledAll = matchedOrdersAll.map((o) => updatedByCode.get(o.orderCode) || o);
      filterSummary = computeOrderListFilterSummary(reconciledAll, actor);
    }
  }

  if (!needsReceiptLookupBeforeSlice && orders.length > 0) {
    await loadReceiptsIntoMap(orders);
  }

  if (isTaxAccountant) {
    orders = orders.map((o) => {
      const vatRequest = vatRequestByOrder.get(o.orderCode) || o._vatRequest || null;
      const confirmedReceipts = receiptsByOrder.has(o.orderCode)
        ? receiptsByOrder.get(o.orderCode)
        : (Array.isArray(o.confirmedReceipts) ? o.confirmedReceipts : (Array.isArray(o.receipts) ? o.receipts : []));
      return buildTaxSafeOrderProjection(o, { vatRequest, confirmedReceipts, actor });
    });
  } else {
    orders = orders.map((o) => {
      const clean = { ...o };
      if (Object.prototype.hasOwnProperty.call(clean, '_vatRequest')) delete clean._vatRequest;
      const orderReceipts = receiptsByOrder.has(o.orderCode)
        ? receiptsByOrder.get(o.orderCode)
        : (Array.isArray(o.confirmedReceipts) ? o.confirmedReceipts : (Array.isArray(o.receipts) ? o.receipts : []));
      const payerSummary = extractVerifiedPayerSummaryForOrder(o, orderReceipts);
      clean.payerNames = payerSummary.payerNames;
      clean.payerNamesLabel = payerSummary.payerNamesLabel;
      clean.payerEntityDisplay = payerSummary.payerEntityDisplay;
      return sanitizeOrderForActor(clean, actor);
    });
  }

  const responsePayload = {
    ok: true,
    dataEnv,
    orders,
    total,
    page,
    pageSize,
    totalPages,
    filterSummary,
    indexDocsRead,
    ...(isExport ? { exported: true } : {}),
    ...(isExport && exportScope ? { exportScope } : {}),
    ...(isTaxAccountant ? { taxSafeProjection: true } : {}),
    ...(filterV2.rbacStrippedFilters.length > 0 ? { rbacStrippedFilters: filterV2.rbacStrippedFilters } : {})
  };
  return jsonResponse(
    isTaxAccountant ? stripTaxRestrictedDeep(responsePayload, actor) : responsePayload,
    200,
    corsHeaders
  );
}

async function handleOrderDetail(env, saToken, actor, body, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const orderDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher);
  if (!orderDoc || !orderDoc.data) {
    return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404, corsHeaders);
  }
  const rawOrder = { orderCode, ...orderDoc.data };
  const actorEmailDetail = normalizeEmail(actor.email || '');
  const isPayOrAdosDetail = Boolean(
    actor.isSuperAdmin !== true
    && (
      actorEmailDetail === 'ados@timestravel.vn'
      || actorEmailDetail === 'agm.timestravel@gmail.com'
      || actorEmailDetail.startsWith('agm.')
      || isActorPaymentAccountantRole(actor)
    )
  );
  const allowDeletedDetail = Boolean(
    actor.isSuperAdmin === true
    || (!isPayOrAdosDetail && (actor.isGeneralAccountant === true || actor.isTaxAccountant === true || actor.isAccountant === true))
  );
  if ((rawOrder.status === 'deleted' || rawOrder.isDeleted === true) && !allowDeletedDetail) {
    return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND', message: 'Đơn hàng đã bị xóa mềm.' }, 404, corsHeaders);
  }
  const needsBranchLookup = isBranchScopedManager(actor)
    && !formatCanonicalBranchCode(rawOrder.branchCode || rawOrder.branch || '');
  const staffDirectoryPromise = loadStaffDirectoryForHydration(env, saToken, fetcher);
  const staffBranchByEmail = needsBranchLookup
    ? buildStaffBranchByEmailMap(await staffDirectoryPromise)
    : null;
  if (!canActorViewOrder(actor, rawOrder, { allowDeleted: allowDeletedDetail, staffBranchByEmail })) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN', message: 'Ban khong co quyen xem don hang nay.' }, 403, corsHeaders);
  }

  const isTaxAccountant = isActorTaxAccountantRole(actor);
  const orderDataEnv = rawOrder.dataEnv === 'live' ? 'live' : 'pilot';

  // FM1 (Thẻ 33 M05): Tax Accountant NEVER queries FUND_LEDGERS and NEVER receives root paymentSchedules /
  // creditOffsetProposals / pendingCreditOffsets / uncReminders or any NET / supplier / profit / commission / CRM field.
  if (isTaxAccountant) {
    const [items, staffDirectory, vatReqRes, receiptsRes] = await Promise.all([
      loadOrderItemsFromSnap(env, saToken, rawOrder, fetcher, null),
      staffDirectoryPromise,
      fsRunQuery(
        env,
        saToken,
        OPS_COLLECTIONS.INVOICE_REQUESTS,
        { fieldPath: 'orderCode', op: 'EQUAL', value: orderCode, limit: 10, fallbackToBounded: true, maxFallbackDocs: 200 },
        fetcher
      ).catch(() => ({ docs: [] })),
      fsRunQuery(
        env,
        saToken,
        OPS_COLLECTIONS.VOUCHERS_CASH,
        { fieldPath: 'orderCode', op: 'EQUAL', value: orderCode, limit: 100, fallbackToBounded: true, maxFallbackDocs: 300 },
        fetcher
      ).catch(() => ({ docs: [] }))
    ]);

    const vatDocs = (vatReqRes?.docs || [])
      .map((r) => ({ requestId: r.id, ...(r.data || {}) }))
      .filter((d) => !d.dataEnv || (d.dataEnv === 'live' ? 'live' : 'pilot') === orderDataEnv);
    const vatRequest = vatDocs[0] || null;

    const rawReceipts = (receiptsRes?.docs || [])
      .map((r) => ({ voucherId: r.id, ...(r.data || {}) }))
      .filter((v) => (v.dataEnv === 'live' ? 'live' : 'pilot') === orderDataEnv);
    const confirmedReceipts = rawReceipts.length > 0
      ? rawReceipts
      : (Array.isArray(rawOrder.confirmedReceipts) ? rawOrder.confirmedReceipts : []);

    const hydratedRaw = hydrateOrderStaffFields({ ...rawOrder, items }, staffDirectory);
    const taxProjectedOrder = buildTaxSafeOrderProjection(hydratedRaw, { vatRequest, confirmedReceipts, actor });
    const sanitizedFull = sanitizeOrderForActor(hydratedRaw, actor);
    const safeOrder = stripTaxRestrictedDeep({
      ...sanitizedFull,
      ...taxProjectedOrder
    }, actor);
    const safeItems = stripTaxRestrictedDeep(sanitizeOrderPayloadForActor(items, actor), actor);

    return jsonResponse(
      stripTaxRestrictedDeep({
        ok: true,
        order: safeOrder,
        items: safeItems,
        taxSafeProjection: true
      }, actor),
      200,
      corsHeaders
    );
  }

  const [items, staffDirectory, creditOffsetRes, detailReceiptsRes] = await Promise.all([
    loadOrderItemsFromSnap(env, saToken, rawOrder, fetcher, null),
    staffDirectoryPromise,
    fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.FUND_LEDGERS,
      { fieldPath: 'targetOrderCode', op: 'EQUAL', value: orderCode, limit: 50, fallbackToBounded: true, maxFallbackDocs: 200 },
      fetcher
    ).catch(() => ({ docs: [] })),
    fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.VOUCHERS_CASH,
      { fieldPath: 'orderCode', op: 'EQUAL', value: orderCode, limit: 100, fallbackToBounded: true, maxFallbackDocs: 300 },
      fetcher
    ).catch(() => ({ docs: [] }))
  ]);
  const rawDetailReceipts = (detailReceiptsRes?.docs || [])
    .map((r) => ({ voucherId: r.id, ...(r.data || {}) }))
    .filter((v) => (v.dataEnv === 'live' ? 'live' : 'pilot') === orderDataEnv);
  const detailReceiptsForPayer = rawDetailReceipts.length > 0
    ? rawDetailReceipts
    : (Array.isArray(rawOrder.confirmedReceipts) ? rawOrder.confirmedReceipts : (Array.isArray(rawOrder.receipts) ? rawOrder.receipts : []));
  const detailPayerSummary = extractVerifiedPayerSummaryForOrder(rawOrder, detailReceiptsForPayer);
  const creditOffsetProposals = (creditOffsetRes?.docs || [])
    .map((r) => ({ id: r.id, ...(r.data || {}) }))
    .filter((d) => String(d.recordKind || '').toUpperCase() === 'SUPPLIER_CREDIT_OFFSET_PROPOSAL'
      && (d.dataEnv === 'live' ? 'live' : 'pilot') === orderDataEnv)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const pendingCreditOffsets = creditOffsetProposals.filter((p) => String(p.status || '').toLowerCase() === 'pending_approval');
  const computedDue = computeNextPaymentDueDate(rawOrder);
  const detailReconciledOrder = items.length > 0
    ? reconcileOrderHeaderFromItems(rawOrder, items)
    : (() => {
      const detailSellSummary = computeOrderItemsSellSummary(items);
      const rawHasPosRec = hasValidSellPrice(rawOrder);
      const reconciledDetailTotalRec = rawHasPosRec
        ? Math.round(Number(rawOrder.totalReceivable))
        : (rawOrder.isLocked !== true && detailSellSummary.itemsSellTotal > 0 ? detailSellSummary.itemsSellTotal : null);
      const reconciledDetailPricingStatus = reconciledDetailTotalRec !== null && reconciledDetailTotalRec > 0
        ? ORDER_PRICING_STATUSES.COMPLETE
        : ORDER_PRICING_STATUSES.PENDING_PRICE;
      const detailActualReceived = Math.max(0, Math.round(Number(rawOrder.actualReceived) || 0));
      const detailRefundPaid = Math.max(0, Math.round(Number(rawOrder.customerRefundPaid) || 0));
      const detailNetReceived = Math.max(0, detailActualReceived - detailRefundPaid);
      const detailRemainingRec = reconciledDetailTotalRec !== null && reconciledDetailTotalRec > 0
        ? Math.max(0, reconciledDetailTotalRec - detailNetReceived)
        : 0;
      const detailHasCompleteNet = rawOrder.hasCompleteNet !== undefined
        ? (rawOrder.hasCompleteNet === true && Number(rawOrder.netMissingCount || 0) === 0)
        : (rawOrder.orderProfit !== null && rawOrder.orderProfit !== undefined && Number(rawOrder.netMissingCount || 0) === 0);
      const detailOrderProfit = reconciledDetailTotalRec !== null && reconciledDetailTotalRec > 0 && detailHasCompleteNet
        ? (rawHasPosRec && rawOrder.hasCompleteNet === undefined && rawOrder.orderProfit !== undefined
          ? rawOrder.orderProfit
          : (reconciledDetailTotalRec - Math.max(0, Math.round(Number(rawOrder.totalNet) || 0))))
        : null;
      return {
        ...rawOrder,
        totalReceivable: reconciledDetailTotalRec,
        pricingStatus: reconciledDetailPricingStatus,
        remainingReceivable: detailRemainingRec,
        hasCompleteNet: detailHasCompleteNet,
        orderProfit: detailOrderProfit
      };
    })();
  const detailCustomerSource = getStrictOrderCustomerSourceKey(rawOrder.customerSource || '');
  const enrichedRawOrder = {
    ...detailReconciledOrder,
    customerSource: detailCustomerSource,
    customerSourceLabel: detailCustomerSource ? (CRM_CUSTOMER_SOURCE_LABELS[detailCustomerSource] || '') : '',
    paymentSchedules: Array.isArray(rawOrder.paymentSchedules) ? rawOrder.paymentSchedules : [],
    nextPaymentDueDate: computedDue || String(rawOrder.nextPaymentDueDate || ''),
    creditOffsetProposals,
    pendingCreditOffsets,
    hasPendingCreditOffset: pendingCreditOffsets.length > 0,
    pendingCreditOffsetCount: pendingCreditOffsets.length,
    pendingCreditOffsetTotalVnd: pendingCreditOffsets.reduce((s, p) => s + Math.max(0, Math.round(Number(p.amountVnd) || 0)), 0),
    payerNames: detailPayerSummary.payerNames,
    payerNamesLabel: detailPayerSummary.payerNamesLabel,
    payerEntityDisplay: detailPayerSummary.payerEntityDisplay
  };
  const order = sanitizeOrderForActor(hydrateOrderStaffFields(enrichedRawOrder, staffDirectory), actor);
  const safeItems = (isActorPaymentAccountantRole(actor) && canActorViewOrderProfit(actor, rawOrder))
    ? items
    : sanitizeOrderPayloadForActor(items, actor);
  const uncReminders = computeUncReminders(order, safeItems);

  return jsonResponse({
    ok: true,
    order,
    items: safeItems,
    uncReminders,
    paymentSchedules: enrichedRawOrder.paymentSchedules,
    creditOffsetProposals
  }, 200, corsHeaders);
}

async function handleLookupOrderOrQuote(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const rawCode = cleanOpsDocId(body?.code || '', 40).toUpperCase();
  let orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  let quoteCode = cleanOpsDocId(body?.quoteCode || body?.sourceQuoteCode || '', 40).toUpperCase();
  if (rawCode && !orderCode && !quoteCode) {
    if (isValidInternalOrderCode(rawCode)) orderCode = rawCode;
    else quoteCode = rawCode;
  }
  if (!orderCode && !quoteCode) {
    return jsonResponse(
      { ok: false, error: 'LOOKUP_CODE_REQUIRED', message: 'Vui lòng nhập mã đơn hoặc mã báo giá để tra cứu.' },
      400,
      corsHeaders
    );
  }
  if (orderCode && !isValidInternalOrderCode(orderCode)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_ORDER_CODE', message: 'Mã đơn nội bộ không đúng định dạng TIMESBK/TIMESDVL/TIMESTD.' },
      400,
      corsHeaders
    );
  }

  const readNames = [];
  const orderDocName = orderCode ? fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode) : '';
  if (orderDocName) readNames.push(orderDocName);
  const quoteIdxDocId = quoteCode ? buildLookupIndexDocId('bg', quoteCode) : '';
  const quoteIdxDocName = quoteIdxDocId ? fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, quoteIdxDocId) : '';
  if (quoteIdxDocName) readNames.push(quoteIdxDocName);

  const snapMap = await fsBatchGetDocs(env, saToken, readNames, null, fetcher);
  const orderSnap = orderDocName ? snapMap.get(orderDocName) : null;
  const existingOrder = orderSnap?.exists && orderSnap.data ? { orderCode, ...orderSnap.data } : null;
  const quoteIdxSnap = quoteIdxDocName ? snapMap.get(quoteIdxDocName) : null;
  const quoteIdx = quoteIdxSnap?.exists && quoteIdxSnap.data ? quoteIdxSnap.data : null;
  const linkedOrderCode = cleanOpsDocId(quoteIdx?.linkedOrderCode || '', 40).toUpperCase();

  // Conflict checks when BOTH orderCode and quoteCode are provided
  if (orderCode && quoteCode) {
    if (linkedOrderCode && linkedOrderCode !== orderCode) {
      return jsonResponse(
        {
          ok: false,
          error: 'ORDER_QUOTE_CONFLICT',
          message: `Mã báo giá ${quoteCode} đã gắn với đơn ${linkedOrderCode}, mâu thuẫn với mã đơn ${orderCode}.`,
          orderCode,
          quoteCode,
          existingOrderCode: linkedOrderCode
        },
        409,
        corsHeaders
      );
    }
    const orderLinkedQuote = cleanOpsDocId(existingOrder?.sourceQuoteCode || '', 40).toUpperCase();
    if (existingOrder && orderLinkedQuote && orderLinkedQuote !== quoteCode) {
      return jsonResponse(
        {
          ok: false,
          error: 'ORDER_QUOTE_CONFLICT',
          message: `Đơn ${orderCode} đã gắn với mã báo giá ${orderLinkedQuote}, mâu thuẫn với mã báo giá ${quoteCode}.`,
          orderCode,
          quoteCode,
          orderSourceQuoteCode: orderLinkedQuote
        },
        409,
        corsHeaders
      );
    }
  }

  // Case 1: Quote code already converted to an order -> open that existing order
  if (quoteCode && linkedOrderCode && (!orderCode || linkedOrderCode === orderCode)) {
    let targetOrder = existingOrder;
    if (!targetOrder) {
      const linkedSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, linkedOrderCode, fetcher).catch(() => null);
      if (linkedSnap?.data) {
        targetOrder = { orderCode: linkedOrderCode, ...linkedSnap.data };
      }
    }
    if (targetOrder) {
      if (!canActorViewOrder(actor, targetOrder)) {
        return jsonResponse(
          { ok: false, error: 'ORDER_ACCESS_DENIED', message: 'Bạn không có quyền xem đơn hàng gắn với mã báo giá này.' },
          403,
          corsHeaders
        );
      }
      const items = await loadOrderItemsFromSnap(env, saToken, targetOrder, fetcher);
      const isTax = isActorTaxAccountantRole(actor);
      const payload = {
        ok: true,
        found: true,
        kind: 'quote_already_ordered',
        alreadyOrdered: true,
        quoteCode,
        orderCode: linkedOrderCode,
        existingOrderCode: linkedOrderCode,
        order: sanitizeOrderForActor(targetOrder, actor),
        items: sanitizeOrderPayloadForActor(items, actor)
      };
      return jsonResponse(isTax ? stripTaxRestrictedDeep(payload, actor) : payload, 200, corsHeaders);
    }
  }

  // Case 2: Existing order matched by orderCode
  if (existingOrder) {
    if (!canActorViewOrder(actor, existingOrder)) {
      return jsonResponse(
        { ok: false, error: 'ORDER_ACCESS_DENIED', message: 'Bạn không có quyền truy cập đơn hàng này.' },
        403,
        corsHeaders
      );
    }
    const items = await loadOrderItemsFromSnap(env, saToken, existingOrder, fetcher);
    const isTax = isActorTaxAccountantRole(actor);
    const payload = {
      ok: true,
      found: true,
      kind: 'order',
      alreadyOrdered: false,
      orderCode,
      quoteCode: quoteCode || String(existingOrder.sourceQuoteCode || ''),
      order: sanitizeOrderForActor(existingOrder, actor),
      items: sanitizeOrderPayloadForActor(items, actor)
    };
    return jsonResponse(isTax ? stripTaxRestrictedDeep(payload, actor) : payload, 200, corsHeaders);
  }

  // Case 3: Quote found (not yet converted to an order)
  if (quoteIdx) {
    let quoteDoc = null;
    if (quoteIdx.shareToken) {
      const qSnap = await fsGetDoc(env, saToken, 'portal_shared_quotes', String(quoteIdx.shareToken), fetcher).catch(() => null);
      if (qSnap?.data) quoteDoc = qSnap.data;
    }
    return jsonResponse(
      {
        ok: true,
        found: true,
        kind: 'quote',
        alreadyOrdered: false,
        quoteCode,
        orderCode: '',
        quote: sanitizeOrderPayloadForActor({
          quoteCode,
          shareToken: String(quoteIdx.shareToken || ''),
          quoteVersion: quoteIdx.quoteVersion || quoteDoc?.version || 1,
          hotelName: quoteIdx.hotelName || quoteDoc?.snapshot?.hotelName || '',
          fromDate: quoteIdx.fromDate || quoteDoc?.snapshot?.fromDate || '',
          toDate: quoteIdx.toDate || quoteDoc?.snapshot?.toDate || '',
          clientSellingTotal: quoteIdx.clientSellingTotal ?? quoteDoc?.internalMeta?.clientSellingTotal ?? quoteDoc?.snapshot?.grandTotal ?? null,
          baseCtvTotal: quoteIdx.baseCtvTotal ?? quoteDoc?.internalMeta?.baseCtvTotal ?? null,
          ctvUid: quoteIdx.ctvUid || quoteDoc?.internalMeta?.ctvUid || '',
          ctvName: quoteIdx.ctvName || quoteDoc?.internalMeta?.ctvName || '',
          ctvProfileCode: quoteIdx.ctvProfileCode || quoteDoc?.internalMeta?.ctvProfileCode || '',
          snapshot: quoteDoc?.snapshot || null,
          internalMeta: quoteDoc?.internalMeta || null
        }, actor)
      },
      200,
      corsHeaders
    );
  }

  return jsonResponse(
    {
      ok: true,
      found: false,
      kind: 'not_found',
      orderCode,
      quoteCode
    },
    200,
    corsHeaders
  );
}

async function handleCreateQuick(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs = Date.now()) {
  if (isCheckboxRbacSource(actor.rbacSource)) {
    if (actor.canCreateEditOrder !== true && actor.permissions?.canCreateEditOrder !== true) {
      return jsonResponse(
        { ok: false, error: 'ORDER_CREATE_FORBIDDEN', message: 'Tài khoản chưa được tích quyền Tạo / sửa đơn (G+AL) trên Sheet PHÂN QUYỀN.' },
        403,
        corsHeaders
      );
    }
  } else if (actor.isTaxAccountant === true || (isActorPaymentAccountantRole(actor) && actor.canCreateEditOrder !== true && actor.permissions?.canCreateEditOrder !== true)) {
    return jsonResponse(
      { ok: false, error: 'ACCOUNTING_SUBROLE_FORBIDDEN', message: 'Kế toán thanh toán / thuế không được tạo đơn hàng.' },
      403,
      corsHeaders
    );
  }
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  // v6.8.41 (T22-M04): Never auto-replace guestRepName with ctvName; guestRepName is OPTIONAL for room_inquiry!
  const guestRepName = sanitizeOpsText(body?.guestRepName || body?.customer?.defaultGuestRepName || '', 120);
  const explicitIntent = String(body?.bookingIntent || '').trim().toLowerCase();
  const bookingIntent = explicitIntent === 'room_inquiry' || explicitIntent === 'confirm_booking'
    ? explicitIntent
    : (guestRepName ? 'confirm_booking' : 'room_inquiry');

  const requestedCode = body?.orderCode ? cleanOpsDocId(body.orderCode, 32).toUpperCase() : '';
  const draftOrderCode = body?.draftOrderCode ? cleanOpsDocId(body.draftOrderCode, 32).toUpperCase() : '';
  if (requestedCode && !isValidInternalOrderCode(requestedCode)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_ORDER_CODE', message: 'Ma don noi bo khong dung dinh dang TIMESBK/TIMESDVL/TIMESTD.' },
      400,
      corsHeaders
    );
  }
  if (draftOrderCode && !isValidInternalOrderCode(draftOrderCode)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_ORDER_CODE', message: 'Ma don nhap khong dung dinh dang TIMESBK/TIMESDVL/TIMESTD.' },
      400,
      corsHeaders
    );
  }

  // v6.8.41 (T22-M03): Always stamp bookingDate GMT+7 on server; silently ignore legacy backfillReferenceDate (version-skew v6.8.40).
  const quickBookingDate = resolveCreateBookingDate(body?.bookingDate, nowMs);
  if (!quickBookingDate.ok) return invalidBookingDateResponse(corsHeaders);
  const bookingDateStamp = quickBookingDate.stamp;
  const bookingDate = bookingDateStamp.bookingDate;

  let rawItemsInput = [];
  if (Array.isArray(body?.items) && body.items.length > 0) {
    rawItemsInput = body.items;
  } else if (body?.item && typeof body.item === 'object') {
    rawItemsInput = [body.item];
  } else {
    rawItemsInput = [{
      serviceType: body?.serviceType || 'hotel',
      supplierCode: body?.supplierCode || '',
      facilityId: body?.facilityId || '',
      tempSupplierName: body?.tempSupplierName || '',
      supplierName: body?.supplierName || body?.hotelName || '',
      title: body?.title || body?.supplierName || body?.hotelName || 'Dich vu',
      routeLabel: body?.routeLabel || '',
      checkIn: body?.checkIn || '',
      checkOut: body?.checkOut || '',
      nights: body?.nights,
      roomsCount: body?.roomsCount,
      adults: body?.adults,
      children: body?.children,
      infants: body?.infants,
      childAgesText: body?.childAgesText !== undefined ? body.childAgesText : body?.childAges,
      childAgesRaw: body?.childAgesRaw,
      roomLines: body?.roomLines,
      surcharges: body?.surcharges,
      sellingAmount: body?.sellingAmount,
      netAmount: body?.netAmount,
      unitNet: body?.unitNet,
      netStatus: body?.netStatus,
      bookingEmailOverride: body?.bookingEmailOverride || '',
      bookingCcOverride: body?.bookingCcOverride,
      verifiedSupplierEmail: body?.verifiedSupplierEmail || '',
      supplierNote: body?.supplierNote || '',
      uncDueAt: body?.uncDueAt || '',
      catalogProductId: body?.catalogProductId,
      catalogProductName: body?.catalogProductName,
      productDescription: body?.productDescription,
      supplierVouchers: body?.supplierVouchers,
      supplierVoucherKeys: body?.supplierVoucherKeys,
      attachedSupplierVouchers: body?.attachedSupplierVouchers,
      allowLegacyTempSupplier: body?.allowLegacyTempSupplier
    }];
  }

  const roomsErr = validateItemsRoomsCountOrError(rawItemsInput, corsHeaders);
  if (roomsErr) return roomsErr;

  const quickSourceReqIdPreview = cleanOpsDocId(body?.sourceCtvRequestId || '', 128);
  const quickCustomerSourceRes = resolveOrderCustomerSourceOnCreate(body, body, quickSourceReqIdPreview);
  if (!quickCustomerSourceRes.ok) {
    return jsonResponse(
      { ok: false, error: quickCustomerSourceRes.error, message: quickCustomerSourceRes.message },
      400,
      corsHeaders
    );
  }

  const orderType = normalizeOrderType(body?.orderType, rawItemsInput);
  const cleanIdemKey = cleanOpsDocId(body?.idempotencyKey || body?.quickSessionIdemKey || '', 96);
  const idemDocId = cleanIdemKey ? cleanOpsDocId(`${dataEnv}_${cleanIdemKey}`, 120) : '';
  const sourceQuoteCode = cleanOpsDocId(body?.sourceQuoteCode || body?.quoteCode || '', 32).toUpperCase();
  const sourceQuoteVersion = sanitizeOpsText(body?.sourceQuoteVersion || body?.quoteVersion || '', 40);
  const quotedClientSellingTotal = Math.max(0, Math.round(Number(body?.quotedClientSellingTotal ?? 0) || 0));
  const ctvProfileCode = cleanOpsDocId(body?.ctvProfileCode || '', 32).toUpperCase();
  const ctvUnidentified = Boolean(body?.ctvUnidentified === true);
  const allowReuseQuoteCode = Boolean(body?.allowReuseQuoteCode === true);
  const quoteIdxDocId = sourceQuoteCode ? buildLookupIndexDocId('bg', sourceQuoteCode) : '';
  const nowIso = bookingDateStamp.bookedAt;

  // Determine optional sell price: NEVER coerce missing/blank sell price to 0; store null + PENDING_PRICE!
  const hasExplicitRecInput = body?.totalReceivable !== undefined
    && body?.totalReceivable !== null
    && String(body.totalReceivable).trim() !== '';
  const parsedExplicitRec = hasExplicitRecInput ? Math.round(Number(body.totalReceivable)) : NaN;
  const itemsSellSummary = computeOrderItemsSellSummary(rawItemsInput);
  const resolvedInputReceivable = Number.isFinite(parsedExplicitRec) && parsedExplicitRec > 0
    ? parsedExplicitRec
    : (itemsSellSummary.itemsSellTotal > 0 ? itemsSellSummary.itemsSellTotal : null);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const supplierCodes = Array.from(new Set(
      rawItemsInput.map((it) => cleanOpsDocId(it?.supplierCode || '', 40).toUpperCase()).filter(Boolean)
    ));
    const preReadNames = supplierCodes.map((sc) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, sc));
    const lookupCodeToRead = draftOrderCode || requestedCode;
    if (lookupCodeToRead) {
      preReadNames.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, lookupCodeToRead));
    }
    if (requestedCode && draftOrderCode && requestedCode !== draftOrderCode) {
      preReadNames.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, requestedCode));
    }
    const idemDocName = idemDocId ? fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, idemDocId) : '';
    if (idemDocName) {
      preReadNames.push(idemDocName);
    }
    const quoteIdxDocName = quoteIdxDocId ? fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, quoteIdxDocId) : '';
    if (quoteIdxDocName) {
      preReadNames.push(quoteIdxDocName);
    }

    const preMap = preReadNames.length ? await tx.batchGet(preReadNames) : new Map();

    // v6.8.41 (T22-M04): Same-session draftOrderCode update prevents duplicate order codes when going back & re-saving
    const existingDraftSnap = draftOrderCode ? preMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, draftOrderCode)) : null;
    const isUpdatingDraft = Boolean(draftOrderCode && existingDraftSnap?.exists && existingDraftSnap.data);

    // Idempotency replay check inside transaction (prevents duplicate order codes on double-tap/retry)
    if (idemDocName && !isUpdatingDraft) {
      const idemSnap = preMap.get(idemDocName);
      if (idemSnap?.exists && idemSnap.data?.orderCode) {
        const existingCode = cleanOpsDocId(idemSnap.data.orderCode, 40).toUpperCase();
        const existingOrderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, existingCode);
        const exMap = await tx.batchGet([existingOrderName]);
        const exOrderSnap = exMap.get(existingOrderName);
        const existingOrder = exOrderSnap?.exists && exOrderSnap.data
          ? { orderCode: existingCode, ...exOrderSnap.data }
          : { orderCode: existingCode };
        const existingItems = exOrderSnap?.exists && exOrderSnap.data
          ? await loadOrderItemsFromSnap(env, saToken, existingOrder, fetcher, tx)
          : [];
        return { idempotent: true, orderCode: existingCode, order: existingOrder, items: existingItems };
      }
    }

    const quoteIdxSnap = quoteIdxDocName ? preMap.get(quoteIdxDocName) : null;
    const prevQuoteIdx = quoteIdxSnap?.exists && quoteIdxSnap.data ? quoteIdxSnap.data : null;
    const existingQuoteOrderCode = String(prevQuoteIdx?.linkedOrderCode || '').trim().toUpperCase();
    const targetCodeForConflict = draftOrderCode || requestedCode;

    // Conflict check: both orderCode and quoteCode supplied, and quote already belongs to a DIFFERENT order -> 409 ORDER_QUOTE_CONFLICT
    if (sourceQuoteCode && targetCodeForConflict && existingQuoteOrderCode && existingQuoteOrderCode !== targetCodeForConflict && !allowReuseQuoteCode) {
      throw Object.assign(
        new Error(`Mã báo giá ${sourceQuoteCode} đã gắn với đơn ${existingQuoteOrderCode}, mâu thuẫn với mã đơn ${targetCodeForConflict}.`),
        {
          status: 409,
          code: 'ORDER_QUOTE_CONFLICT',
          extra: {
            orderCode: targetCodeForConflict,
            existingOrderCode: existingQuoteOrderCode,
            sourceQuoteCode
          }
        }
      );
    }

    const requestedSnap = requestedCode ? preMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, requestedCode)) : null;
    if (requestedCode && !isUpdatingDraft && requestedSnap?.exists) {
      const existingReqQuote = cleanOpsDocId(requestedSnap.data?.sourceQuoteCode || '', 32).toUpperCase();
      if (sourceQuoteCode && existingReqQuote && existingReqQuote !== sourceQuoteCode) {
        throw Object.assign(
          new Error(`Đơn ${requestedCode} đã gắn với mã báo giá ${existingReqQuote}, mâu thuẫn với mã báo giá ${sourceQuoteCode}.`),
          {
            status: 409,
            code: 'ORDER_QUOTE_CONFLICT',
            extra: {
              orderCode: requestedCode,
              sourceQuoteCode,
              orderSourceQuoteCode: existingReqQuote
            }
          }
        );
      }
      throw Object.assign(new Error(`Ma don ${requestedCode} da ton tai.`), {
        status: 409,
        code: 'ORDER_CODE_ALREADY_EXISTS'
      });
    }

    if (sourceQuoteCode && existingQuoteOrderCode && (!isUpdatingDraft || existingQuoteOrderCode !== draftOrderCode) && !allowReuseQuoteCode) {
      throw Object.assign(
        new Error(`Mã báo giá ${sourceQuoteCode} đã được gắn với đơn ${existingQuoteOrderCode}. Vui lòng mở đơn cũ hoặc xác nhận dùng lại cho giao dịch riêng.`),
        {
          status: 409,
          code: 'QUOTE_CODE_ALREADY_ORDERED',
          extra: {
            existingOrderCode: existingQuoteOrderCode,
            sourceQuoteCode
          }
        }
      );
    }

    const supplierLookup = new Map();
    for (const sc of supplierCodes) {
      const snap = preMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, sc));
      if (snap?.exists && snap.data) supplierLookup.set(sc, snap.data);
    }

    if (isUpdatingDraft) {
      const prevDraft = { orderCode: draftOrderCode, ...existingDraftSnap.data };
      assertActorCanEditAndNotLocked(actor, prevDraft);
      const prevDraftQuote = cleanOpsDocId(prevDraft.sourceQuoteCode || '', 32).toUpperCase();
      if (sourceQuoteCode && prevDraftQuote && prevDraftQuote !== sourceQuoteCode) {
        throw Object.assign(
          new Error(`Đơn ${draftOrderCode} đã gắn với mã báo giá ${prevDraftQuote}, mâu thuẫn với mã báo giá ${sourceQuoteCode}.`),
          {
            status: 409,
            code: 'ORDER_QUOTE_CONFLICT',
            extra: {
              orderCode: draftOrderCode,
              sourceQuoteCode,
              orderSourceQuoteCode: prevDraftQuote
            }
          }
        );
      }
      const prevItems = await loadOrderItemsFromSnap(env, saToken, prevDraft, fetcher, tx);
      const prevItemById = new Map(prevItems.map((it) => [it.itemId, it]));
      await assertCatalogSuppliersForItemsInTx(env, saToken, fetcher, {
        body,
        rawItemsInput,
        prevItemsById: prevItemById,
        supplierLookup
      });
      const baseNormalizedItems = rawItemsInput.map((raw, idx) => {
        const itemId = cleanOpsDocId(raw?.itemId || prevItems[idx]?.itemId || `${draftOrderCode}_i${idx + 1}`, 96);
        return normalizeItemInput(raw, {
          orderCode: draftOrderCode,
          itemId,
          supplierLookup,
          existing: prevItemById.get(itemId) || null,
          nowIso
        });
      });
      const normalizedItems = await applySupplierVouchersToItemsInTx(tx, env, {
        orderCode: draftOrderCode,
        rawItemsInput,
        normalizedItems: baseNormalizedItems,
        prevItemsById: prevItemById,
        actor,
        dataEnv,
        nowMs,
        nowIso
      });

      const draftCustomerType = resolveOrderCustomerTypeM02(
        body?.customerType ?? prevDraft.customerType,
        Boolean(body?.ctvUid || body?.ctvName || ctvProfileCode || ctvUnidentified || body?.partnerCustomerId || body?.agencyId)
      );
      const draftAccountingNote = body?.accountingNote !== undefined
        ? normalizeAccountingNote(body.accountingNote)
        : normalizeAccountingNote(prevDraft.accountingNote || '');
      const draftCustomerSource = quickCustomerSourceRes.customerSource
        || getStrictOrderCustomerSourceKey(prevDraft.customerSource || '');
      const draftCustomerSourceCheck = validateMandatoryCustomerSource(draftCustomerSource);
      if (!draftCustomerSourceCheck.ok) {
        throw Object.assign(
          new Error(draftCustomerSourceCheck.message),
          { status: 400, code: draftCustomerSourceCheck.error }
        );
      }
      const updatedBase = enforceOrderCustomerFieldsM02({
        ...prevDraft,
        orderCode: draftOrderCode,
        orderType,
        guestRepName,
        bookingIntent,
        guestPhone: normalizeVnPhone(body?.guestPhone ?? prevDraft.guestPhone ?? ''),
        customerType: draftCustomerType,
        customerSource: draftCustomerSourceCheck.key,
        customerSourceLabel: draftCustomerSourceCheck.label,
        ctvUid: cleanOpsDocId(body?.ctvUid ?? prevDraft.ctvUid ?? '', 128),
        ctvName: sanitizeOpsText(body?.ctvName ?? prevDraft.ctvName ?? '', 120),
        ctvProfileCode: ctvProfileCode || prevDraft.ctvProfileCode || '',
        ctvUnidentified,
        ctvEmail: normalizeEmail(body?.ctvEmail ?? prevDraft.ctvEmail ?? ''),
        ctvPhone: normalizeVnPhone(body?.ctvPhone ?? prevDraft.ctvPhone ?? ''),
        partnerCustomerId: cleanOpsDocId(body?.partnerCustomerId ?? prevDraft.partnerCustomerId ?? '', 64),
        agencyId: cleanOpsDocId(body?.agencyId ?? prevDraft.agencyId ?? '', 64),
        sourceQuoteCode: sourceQuoteCode || prevDraft.sourceQuoteCode || '',
        sourceQuoteVersion: sourceQuoteVersion || prevDraft.sourceQuoteVersion || '',
        quotedClientSellingTotal: quotedClientSellingTotal || prevDraft.quotedClientSellingTotal || 0,
        totalReceivable: resolvedInputReceivable,
        urgent: Boolean(body?.urgent === true),
        tourGroupName: sanitizeOpsText(body?.tourGroupName ?? prevDraft.tourGroupName ?? '', 120),
        supplierNote: sanitizeOpsText(body?.supplierNote ?? prevDraft.supplierNote ?? '', 1000),
        internalNote: sanitizeOpsText(body?.internalNote ?? prevDraft.internalNote ?? '', 1200),
        accountingNote: draftAccountingNote,
        hasAccountingNote: Boolean(draftAccountingNote),
        // Preserve immutable bookingDate / createdAt / createdDateVn & legacy backfillReferenceDate
        bookingDate: prevDraft.bookingDate,
        bookedDate: prevDraft.bookedDate,
        bookedAt: prevDraft.bookedAt,
        bookedDateTimeVn: prevDraft.bookedDateTimeVn,
        createdAt: prevDraft.createdAt,
        createdDateVn: prevDraft.createdDateVn,
        updatedBy: actor.email,
        updatedAt: nowIso
      });

      const { order: computedOrder, items: computedItems } = buildOrderWithSummary(updatedBase, normalizedItems);
      for (const item of computedItems) {
        tx.set(OPS_COLLECTIONS.ORDER_ITEMS, item.itemId, item);
      }
      const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: false });

      if (sourceQuoteCode && quoteIdxDocId) {
        const prevLinked = Array.isArray(prevQuoteIdx?.linkedOrderCodes) ? prevQuoteIdx.linkedOrderCodes.filter(Boolean) : [];
        const linkedOrderCodes = Array.from(new Set([...(existingQuoteOrderCode ? [existingQuoteOrderCode] : []), ...prevLinked, draftOrderCode]));
        tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, quoteIdxDocId, {
          ...(prevQuoteIdx || {}),
          indexId: quoteIdxDocId,
          kind: prevQuoteIdx?.kind || 'quote_code',
          quoteCode: sourceQuoteCode,
          dataEnv,
          linkedOrderCode: draftOrderCode,
          linkedOrderCodes,
          linkedOrderAt: nowIso,
          linkedOrderBy: actor.email,
          updatedAt: nowIso
        });
      }

      appendOpsAuditInTx(tx, {
        actor,
        action: 'update_quick_draft_order',
        entityType: 'order',
        entityId: draftOrderCode,
        dataEnv,
        detail: {
          orderType,
          sourceQuoteCode,
          itemCount: computedItems.length,
          totalReceivable: finalOrder.totalReceivable,
          pricingStatus: finalOrder.pricingStatus,
          bookingIntent: finalOrder.bookingIntent
        }
      });

      return { idempotent: true, updatedDraft: true, orderCode: draftOrderCode, order: finalOrder, items: computedItems };
    }

    await assertCatalogSuppliersForItemsInTx(env, saToken, fetcher, {
      body,
      rawItemsInput,
      supplierLookup
    });

    const orderCode = requestedCode || (
      orderType === OPS_ORDER_TYPES.BOOKING
        ? await allocateBookingOrderCodeInTx(tx, env, dataEnv, nowMs)
        : await nextOpsCounterInTx(tx, env, dataEnv, prefixForOrderType(orderType))
    );

    const salesEmail = (actor.isSuperAdmin || actor.isManager) && body?.salesEmail
      ? normalizeEmail(body.salesEmail) || actor.email
      : actor.email;
    const salesName = (actor.isSuperAdmin || actor.isManager) && body?.salesName
      ? sanitizeOpsText(body.salesName, 80)
      : actor.name;
    const salesStaffId = sanitizeOpsText(body?.salesStaffId || (salesEmail === actor.email ? actor.staffId : ''), 16).toUpperCase();
    const branch = sanitizeOpsText(body?.branch || actor.branch || 'Đà Nẵng', 40);
    const branchCode = formatCanonicalBranchCode(body?.branchCode || branch || actor.branchCode || '');

    const baseNormalizedItems = rawItemsInput.map((raw, idx) => {
      const itemId = cleanOpsDocId(raw?.itemId || `${orderCode}_i${idx + 1}`, 96);
      return normalizeItemInput(raw, { orderCode, itemId, supplierLookup, nowIso });
    });
    const normalizedItems = await applySupplierVouchersToItemsInTx(tx, env, {
      orderCode,
      rawItemsInput,
      normalizedItems: baseNormalizedItems,
      actor,
      dataEnv,
      nowMs,
      nowIso
    });

    const quickCustomerType = resolveOrderCustomerTypeM02(
      body?.customerType,
      Boolean(body?.ctvUid || body?.ctvName || ctvProfileCode || ctvUnidentified || body?.partnerCustomerId || body?.agencyId)
    );
    const quickCtvUid = quickCustomerType === 'RETAIL' ? '' : cleanOpsDocId(body?.ctvUid || '', 128);
    const quickSourceReqId = cleanOpsDocId(body?.sourceCtvRequestId || '', 128);
    const quickLoyaltySnap = (quickCustomerType !== 'RETAIL' && (quickCtvUid || quickSourceReqId || quickCustomerType === 'CTV'))
      ? await resolveOrderLoyaltySnapshotInTx(tx, env, {
          dataEnv,
          ctvUid: quickCtvUid,
          sourceChannel: body?.sourceChannel || (quickSourceReqId ? 'web' : 'outside_web'),
          sourceCtvRequestId: quickSourceReqId,
          bookingDate: bookingDate || bookingDateStamp.bookedDate,
          createdAt: nowIso,
          nowMs
        })
      : null;
    const quickAccountingNote = normalizeAccountingNote(body?.accountingNote || '');
    const quickProposedDueDate = normalizeIsoDate(body?.proposedPaymentDueDate || body?.proposedSupplierPaymentDueDate || '');

    const baseOrder = enforceOrderCustomerFieldsM02({
      orderCode,
      dataEnv,
      orderType,
      guestRepName,
      bookingIntent,
      guestPhone: normalizeVnPhone(body?.guestPhone || ''),
      customerId: cleanOpsDocId(body?.customerId || '', 64),
      customerType: quickCustomerType,
      customerSource: quickCustomerSourceRes.customerSource,
      customerSourceLabel: quickCustomerSourceRes.customerSourceLabel,
      ctvUid: quickCtvUid,
      ctvName: sanitizeOpsText(body?.ctvName || '', 120),
      ctvProfileCode,
      ctvUnidentified,
      ctvEmail: normalizeEmail(body?.ctvEmail || ''),
      ctvPhone: normalizeVnPhone(body?.ctvPhone || ''),
      partnerCustomerId: cleanOpsDocId(body?.partnerCustomerId || '', 64),
      agencyId: cleanOpsDocId(body?.agencyId || '', 64),
      sourceQuoteCode,
      sourceQuoteVersion,
      quotedClientSellingTotal,
      salesEmail,
      salesName,
      salesStaffId,
      branch,
      branchCode,
      totalReceivable: resolvedInputReceivable,
      actualReceived: Math.max(0, Math.round(Number(body?.actualReceived) || 0)),
      actualPaid: Math.max(0, Math.round(Number(body?.actualPaid) || 0)),
      allotmentTag: sanitizeOpsText(body?.allotmentTag || '', 40),
      tourGroupName: sanitizeOpsText(body?.tourGroupName || '', 120),
      supplierNote: sanitizeOpsText(body?.supplierNote || '', 1000),
      urgent: Boolean(body?.urgent === true),
      internalNote: sanitizeOpsText(body?.internalNote || '', 1200),
      accountingNote: quickAccountingNote,
      hasAccountingNote: Boolean(quickAccountingNote),
      ...(quickProposedDueDate ? {
        proposedPaymentDueDate: quickProposedDueDate,
        proposedPaymentDueNote: sanitizeOpsText(body?.proposedPaymentDueNote || '', 240),
        proposedPaymentDueBy: actor.email,
        proposedPaymentDueAt: nowIso,
        proposedPaymentDueStatus: 'proposed'
      } : {}),
      bookingDate,
      bookedDate: bookingDateStamp.bookedDate,
      bookedAt: bookingDateStamp.bookedAt,
      bookedDateTimeVn: bookingDateStamp.bookedDateTimeVn,
      sourceCtvRequestId: quickSourceReqId,
      canonicalLoyaltyKey: buildCanonicalLoyaltyKey(quickSourceReqId, orderCode),
      ...(quickLoyaltySnap || {}),
      loyaltySyncState: OPS_LOYALTY_STATES.NONE,
      loyaltyCycle: 1,
      isLocked: false,
      commissionStatus: 'pending',
      deleteRequested: false,
      isDeleted: false,
      cancelHistory: [],
      hasPendingCancelRequest: false,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      createdDateVn: getVnDateParts(Date.parse(nowIso) || Date.now()).isoDate,
      updatedAt: nowIso
    });

    const { order: computedOrder, items: computedItems } = buildOrderWithSummary(baseOrder, normalizedItems);

    for (const item of computedItems) {
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, item.itemId, item);
    }

    // Thẻ 31 M09: syncOrderAndIndexInTx automatically runs In-Tx Atomic Delta for ops_customer_sales_links (0 double-count, 0 outside_web junk!)
    const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: true });

    if (sourceQuoteCode && quoteIdxDocId) {
      const prevLinked = Array.isArray(prevQuoteIdx?.linkedOrderCodes) ? prevQuoteIdx.linkedOrderCodes.filter(Boolean) : [];
      const linkedOrderCodes = Array.from(new Set([...(existingQuoteOrderCode ? [existingQuoteOrderCode] : []), ...prevLinked, orderCode]));
      tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, quoteIdxDocId, {
        ...(prevQuoteIdx || {}),
        indexId: quoteIdxDocId,
        kind: prevQuoteIdx?.kind || 'quote_code',
        quoteCode: sourceQuoteCode,
        dataEnv,
        linkedOrderCode: orderCode,
        linkedOrderCodes,
        linkedOrderAt: nowIso,
        linkedOrderBy: actor.email,
        ...(sourceQuoteVersion ? { sourceQuoteVersion } : {}),
        ...(quotedClientSellingTotal > 0 ? { quotedClientSellingTotal } : {}),
        updatedAt: nowIso
      });
    }

    if (idemDocId) {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, idemDocId, {
        idempotencyKey: cleanIdemKey,
        dataEnv,
        orderCode,
        action: 'create_quick',
        createdBy: actor.email,
        createdAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_quick_order',
      entityType: 'order',
      entityId: orderCode,
      dataEnv,
      detail: {
        orderType,
        reusedProvidedCode: Boolean(requestedCode),
        sourceQuoteCode,
        allowReuseQuoteCode,
        itemCount: computedItems.length,
        totalReceivable: finalOrder.totalReceivable,
        quotedClientSellingTotal,
        totalNet: finalOrder.totalNet,
        hasCompleteNet: finalOrder.hasCompleteNet
      }
    });

    return { idempotent: false, orderCode, order: finalOrder, items: computedItems };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    ...txOut,
    order: stripActualPaidForActor(txOut.order, actor)
  }, txOut.idempotent ? 200 : 201, corsHeaders);
}

async function handleCreateDetailed(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs = Date.now()) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (isCheckboxRbacSource(actor.rbacSource)) {
    if (actor.canCreateEditOrder !== true && actor.permissions?.canCreateEditOrder !== true) {
      return jsonResponse(
        { ok: false, error: 'ORDER_CREATE_FORBIDDEN', message: 'Tài khoản chưa được tích quyền Tạo / sửa đơn (G+AL) trên Sheet PHÂN QUYỀN.' },
        403,
        corsHeaders
      );
    }
  } else if (actor.isTaxAccountant === true || (isActorPaymentAccountantRole(actor) && actor.canCreateEditOrder !== true && actor.permissions?.canCreateEditOrder !== true)) {
    return jsonResponse(
      { ok: false, error: 'ACCOUNTING_SUBROLE_FORBIDDEN', message: 'Kế toán thanh toán / thuế không được tạo đơn hàng.' },
      403,
      corsHeaders
    );
  }

  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const orderIn = (body?.order && typeof body.order === 'object') ? body.order : {};
  const header = { ...(body && typeof body === 'object' ? body : {}), ...orderIn };

  // Never auto-replace guestRepName with ctvName
  const guestRepName = sanitizeOpsText(header.guestRepName || header.customer?.defaultGuestRepName || '', 120);
  if (!guestRepName) {
    return jsonResponse(
      { ok: false, error: 'GUEST_REP_NAME_REQUIRED', message: 'Vui lòng nhập tên khách đại diện (không dùng tên CTV thay thế).' },
      400,
      corsHeaders
    );
  }

  const rawItemsInput = Array.isArray(body?.items)
    ? body.items
    : (Array.isArray(orderIn?.items) ? orderIn.items : []);
  if (rawItemsInput.length === 0) {
    return jsonResponse(
      { ok: false, error: 'ITEMS_REQUIRED', message: 'Vui lòng thêm ít nhất 1 dịch vụ vào đơn hàng.' },
      400,
      corsHeaders
    );
  }
  if (rawItemsInput.length > 20) {
    return jsonResponse(
      { ok: false, error: 'TOO_MANY_ITEMS', message: 'Mỗi đơn hàng chi tiết tối đa 20 dịch vụ.' },
      400,
      corsHeaders
    );
  }

  const roomsErr = validateItemsRoomsCountOrError(rawItemsInput, corsHeaders);
  if (roomsErr) return roomsErr;

  const detSourceReqIdPreview = cleanOpsDocId(header.sourceCtvRequestId || '', 128);
  const detCustomerSourceRes = resolveOrderCustomerSourceOnCreate(body, header, detSourceReqIdPreview);
  if (!detCustomerSourceRes.ok) {
    return jsonResponse(
      { ok: false, error: detCustomerSourceRes.error, message: detCustomerSourceRes.message },
      400,
      corsHeaders
    );
  }

  const requestedCode = header.orderCode ? cleanOpsDocId(header.orderCode, 32).toUpperCase() : '';
  if (requestedCode && !isValidInternalOrderCode(requestedCode)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_ORDER_CODE', message: 'Mã đơn nội bộ không đúng định dạng TIMESBK/TIMESDVL/TIMESTD.' },
      400,
      corsHeaders
    );
  }

  const detailedBookingDate = resolveCreateBookingDate(header.bookingDate, nowMs);
  if (!detailedBookingDate.ok) return invalidBookingDateResponse(corsHeaders);
  const bookingDateStamp = detailedBookingDate.stamp;
  const bookingDate = bookingDateStamp.bookingDate;
  // v6.8.41 (T22-M03): Silently ignore legacy backfillReferenceDate on create (version-skew v6.8.40).

  const orderType = normalizeOrderType(header.orderType, rawItemsInput);
  const cleanIdemKey = cleanOpsDocId(body?.idempotencyKey || orderIn?.idempotencyKey || '', 96);
  const idemDocId = cleanIdemKey ? cleanOpsDocId(`${dataEnv}_${cleanIdemKey}`, 120) : '';
  const sourceQuoteCode = cleanOpsDocId(header.sourceQuoteCode || header.quoteCode || '', 32).toUpperCase();
  const sourceQuoteVersion = sanitizeOpsText(header.sourceQuoteVersion || header.quoteVersion || '', 40);
  const quotedClientSellingTotal = Math.max(0, Math.round(Number(header.quotedClientSellingTotal ?? 0) || 0));
  const ctvProfileCode = cleanOpsDocId(header.ctvProfileCode || '', 32).toUpperCase();
  const ctvUnidentified = Boolean(header.ctvUnidentified === true);
  const allowReuseQuoteCode = Boolean(header.allowReuseQuoteCode === true || body?.allowReuseQuoteCode === true);
  const quoteIdxDocId = sourceQuoteCode ? buildLookupIndexDocId('bg', sourceQuoteCode) : '';
  const convertLockDocId = detSourceReqIdPreview ? buildConvertLockDocId(dataEnv, detSourceReqIdPreview) : '';
  const pilotClaimLockDocId = (detSourceReqIdPreview && dataEnv === 'pilot') ? buildPilotClaimLockDocId(detSourceReqIdPreview) : '';
  const nowIso = bookingDateStamp.bookedAt;

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const supplierCodes = Array.from(new Set(
      rawItemsInput.map((it) => cleanOpsDocId(it?.supplierCode || '', 40).toUpperCase()).filter(Boolean)
    ));
    const preReadNames = supplierCodes.map((sc) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, sc));
    if (requestedCode) {
      preReadNames.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, requestedCode));
    }
    const idemDocName = idemDocId ? fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, idemDocId) : '';
    if (idemDocName) {
      preReadNames.push(idemDocName);
    }
    const quoteIdxDocName = quoteIdxDocId ? fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, quoteIdxDocId) : '';
    if (quoteIdxDocName) {
      preReadNames.push(quoteIdxDocName);
    }
    const convertLockDocName = convertLockDocId ? fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, convertLockDocId) : '';
    if (convertLockDocName) {
      preReadNames.push(convertLockDocName);
    }
    const pilotClaimLockDocName = pilotClaimLockDocId ? fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotClaimLockDocId) : '';
    if (pilotClaimLockDocName) {
      preReadNames.push(pilotClaimLockDocName);
    }
    const pilotReqDocName = (detSourceReqIdPreview && dataEnv === 'pilot')
      ? fsDocName(env, OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, detSourceReqIdPreview)
      : '';
    if (pilotReqDocName) {
      preReadNames.push(pilotReqDocName);
    }
    const liveReqDocName = detSourceReqIdPreview ? fsDocName(env, 'portal_orders', detSourceReqIdPreview) : '';
    if (liveReqDocName) {
      preReadNames.push(liveReqDocName);
    }

    const preMap = preReadNames.length ? await tx.batchGet(preReadNames) : new Map();

    // Idempotency replay check inside transaction (prevents duplicate order codes on double-tap/retry)
    if (idemDocName) {
      const idemSnap = preMap.get(idemDocName);
      if (idemSnap?.exists && idemSnap.data?.orderCode) {
        const existingCode = cleanOpsDocId(idemSnap.data.orderCode, 40).toUpperCase();
        const existingOrderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, existingCode);
        const exMap = await tx.batchGet([existingOrderName]);
        const exOrderSnap = exMap.get(existingOrderName);
        const existingOrder = exOrderSnap?.exists && exOrderSnap.data
          ? { orderCode: existingCode, ...exOrderSnap.data }
          : { orderCode: existingCode };
        const existingItems = exOrderSnap?.exists && exOrderSnap.data
          ? await loadOrderItemsFromSnap(env, saToken, existingOrder, fetcher, tx)
          : [];
        return { idempotent: true, orderCode: existingCode, order: existingOrder, items: existingItems };
      }
    }

    const pilotReqSnap = pilotReqDocName ? preMap.get(pilotReqDocName) : null;
    const liveReqSnap = liveReqDocName ? preMap.get(liveReqDocName) : null;
    const resolvedSourceReq = (pilotReqSnap?.exists && pilotReqSnap.data)
      ? { col: OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, data: pilotReqSnap.data }
      : ((liveReqSnap?.exists && liveReqSnap.data) ? { col: 'portal_orders', data: liveReqSnap.data } : null);

    if (detSourceReqIdPreview) {
      const convLockSnap = convertLockDocName ? preMap.get(convertLockDocName) : null;
      const pilotClaimSnap = pilotClaimLockDocName ? preMap.get(pilotClaimLockDocName) : null;
      const existingReqOrderCode = String(
        convLockSnap?.data?.linkedOrderCode
        || convLockSnap?.data?.linkedOpsOrderCode
        || convLockSnap?.data?.convertingLock?.orderCode
        || pilotClaimSnap?.data?.linkedOrderCode
        || pilotClaimSnap?.data?.linkedOpsOrderCode
        || resolvedSourceReq?.data?.linkedOrderCode
        || resolvedSourceReq?.data?.linkedOpsOrderCode
        || ''
      ).trim().toUpperCase();
      if (existingReqOrderCode || convLockSnap?.data?.convertingLock) {
        throw Object.assign(
          new Error(`Yêu cầu ${detSourceReqIdPreview} đã được chuyển thành đơn${existingReqOrderCode ? ` ${existingReqOrderCode}` : ''}. Vui lòng mở đơn cũ để tránh tạo trùng.`),
          {
            status: 409,
            code: 'ALREADY_CONVERTED',
            extra: {
              existingOrderCode: existingReqOrderCode,
              linkedOrderCode: existingReqOrderCode,
              sourceCtvRequestId: detSourceReqIdPreview
            }
          }
        );
      }
    }

    if (requestedCode && preMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, requestedCode))?.exists) {
      throw Object.assign(new Error(`Mã đơn ${requestedCode} đã tồn tại.`), {
        status: 409,
        code: 'ORDER_CODE_ALREADY_EXISTS'
      });
    }

    const quoteIdxSnap = quoteIdxDocName ? preMap.get(quoteIdxDocName) : null;
    const prevQuoteIdx = quoteIdxSnap?.exists && quoteIdxSnap.data ? quoteIdxSnap.data : null;
    const existingQuoteOrderCode = String(prevQuoteIdx?.linkedOrderCode || '').trim().toUpperCase();
    if (sourceQuoteCode && requestedCode && existingQuoteOrderCode && existingQuoteOrderCode !== requestedCode && !allowReuseQuoteCode) {
      throw Object.assign(
        new Error(`Mã báo giá ${sourceQuoteCode} đã gắn với đơn ${existingQuoteOrderCode}, mâu thuẫn với mã đơn ${requestedCode}.`),
        {
          status: 409,
          code: 'ORDER_QUOTE_CONFLICT',
          extra: {
            orderCode: requestedCode,
            existingOrderCode: existingQuoteOrderCode,
            sourceQuoteCode
          }
        }
      );
    }
    if (sourceQuoteCode && existingQuoteOrderCode && !allowReuseQuoteCode) {
      throw Object.assign(
        new Error(`Mã báo giá ${sourceQuoteCode} đã được gắn với đơn ${existingQuoteOrderCode}. Vui lòng mở đơn cũ hoặc xác nhận dùng lại cho giao dịch riêng.`),
        {
          status: 409,
          code: 'QUOTE_CODE_ALREADY_ORDERED',
          extra: {
            existingOrderCode: existingQuoteOrderCode,
            sourceQuoteCode
          }
        }
      );
    }

    const supplierLookup = new Map();
    for (const sc of supplierCodes) {
      const snap = preMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, sc));
      if (snap?.exists && snap.data) supplierLookup.set(sc, snap.data);
    }

    await assertCatalogSuppliersForItemsInTx(env, saToken, fetcher, {
      body,
      rawItemsInput,
      supplierLookup
    });

    const orderCode = requestedCode || (
      orderType === OPS_ORDER_TYPES.BOOKING
        ? await allocateBookingOrderCodeInTx(tx, env, dataEnv, nowMs)
        : await nextOpsCounterInTx(tx, env, dataEnv, prefixForOrderType(orderType))
    );

    const salesEmail = (actor.isSuperAdmin || actor.isManager) && header.salesEmail
      ? normalizeEmail(header.salesEmail) || actor.email
      : actor.email;
    const salesName = (actor.isSuperAdmin || actor.isManager) && header.salesName
      ? sanitizeOpsText(header.salesName, 80)
      : actor.name;
    const salesStaffId = sanitizeOpsText(header.salesStaffId || (salesEmail === actor.email ? actor.staffId : ''), 16).toUpperCase();
    const branch = sanitizeOpsText(header.branch || actor.branch || 'Đà Nẵng', 40);
    const branchCode = formatCanonicalBranchCode(header.branchCode || branch || actor.branchCode || '');

    const baseNormalizedItems = rawItemsInput.map((raw, idx) => {
      const itemId = cleanOpsDocId(raw?.itemId || `${orderCode}_i${idx + 1}`, 96);
      const itemInput = { ...(raw && typeof raw === 'object' ? raw : {}), itemStatus: OPS_ITEM_STATUSES.DRAFT_UNSENT };
      return normalizeItemInput(itemInput, { orderCode, itemId, supplierLookup, nowIso });
    });
    const normalizedItems = await applySupplierVouchersToItemsInTx(tx, env, {
      orderCode,
      rawItemsInput,
      normalizedItems: baseNormalizedItems,
      actor,
      dataEnv,
      nowMs,
      nowIso
    });

    const detailedSellSummary = computeOrderItemsSellSummary(normalizedItems);
    const servicesSellingTotal = detailedSellSummary.itemsSellTotal;
    const discountAmount = Math.round(Number(header.discountAmount ?? 0) || 0);
    const adjustmentAmount = Math.round(Number(header.adjustmentAmount ?? 0) || 0);
    const hasExplicitReceivable = header.totalReceivable !== undefined
      && header.totalReceivable !== null
      && String(header.totalReceivable).trim() !== '';
    const parsedHeaderReceivable = hasExplicitReceivable ? Math.round(Number(header.totalReceivable) || 0) : 0;
    const derivedReceivable = Math.max(
      0,
      servicesSellingTotal
        - (header.discountAmount !== undefined ? Math.max(0, discountAmount) : 0)
        + (header.adjustmentAmount !== undefined && header.discountAmount === undefined ? adjustmentAmount : 0)
    );
    const totalReceivable = hasExplicitReceivable
      ? (parsedHeaderReceivable > 0 ? parsedHeaderReceivable : null)
      : (derivedReceivable > 0 ? derivedReceivable : null);

    const detCustomerType = resolveOrderCustomerTypeM02(
      header.customerType,
      Boolean(header.ctvUid || header.ctvName || ctvProfileCode || ctvUnidentified || header.partnerCustomerId || header.agencyId)
    );
    const detCtvUid = detCustomerType === 'RETAIL' ? '' : cleanOpsDocId(header.ctvUid || '', 128);
    const detSourceReqId = cleanOpsDocId(header.sourceCtvRequestId || '', 128);
    const detLoyaltySnap = (detCustomerType !== 'RETAIL' && (detCtvUid || detSourceReqId || detCustomerType === 'CTV'))
      ? await resolveOrderLoyaltySnapshotInTx(tx, env, {
          dataEnv,
          ctvUid: detCtvUid,
          sourceChannel: header.sourceChannel || (detSourceReqId ? 'web' : 'outside_web'),
          sourceCtvRequestId: detSourceReqId,
          bookingDate: bookingDate || bookingDateStamp.bookedDate,
          createdAt: nowIso,
          nowMs
        })
      : null;
    const detAccountingNote = normalizeAccountingNote(header.accountingNote || '');
    const detProposedDueDate = normalizeIsoDate(header.proposedPaymentDueDate || header.proposedSupplierPaymentDueDate || '');

    const baseOrder = enforceOrderCustomerFieldsM02({
      orderCode,
      dataEnv,
      orderType,
      guestRepName,
      guestPhone: normalizeVnPhone(header.guestPhone || ''),
      customerId: cleanOpsDocId(header.customerId || '', 64),
      customerType: detCustomerType,
      customerSource: detCustomerSourceRes.customerSource,
      customerSourceLabel: detCustomerSourceRes.customerSourceLabel,
      ctvUid: detCtvUid,
      ctvName: sanitizeOpsText(header.ctvName || '', 120),
      ctvProfileCode,
      ctvUnidentified,
      ctvEmail: normalizeEmail(header.ctvEmail || ''),
      ctvPhone: normalizeVnPhone(header.ctvPhone || ''),
      partnerCustomerId: cleanOpsDocId(header.partnerCustomerId || '', 64),
      agencyId: cleanOpsDocId(header.agencyId || '', 64),
      sourceQuoteCode,
      sourceQuoteVersion,
      quotedClientSellingTotal,
      payerName: sanitizeOpsText(header.payerName || '', 120),
      orderName: sanitizeOpsText(header.orderName || '', 160),
      orderNameLocked: Boolean(header.orderNameLocked === true),
      salesEmail,
      salesName,
      salesStaffId,
      branch,
      branchCode,
      servicesSellingTotal,
      discountAmount,
      adjustmentAmount,
      totalReceivable,
      actualReceived: Math.max(0, Math.round(Number(header.actualReceived) || 0)),
      actualPaid: Math.max(0, Math.round(Number(header.actualPaid) || 0)),
      allotmentTag: sanitizeOpsText(header.allotmentTag || '', 40),
      tourGroupName: sanitizeOpsText(header.tourGroupName || '', 120),
      supplierNote: sanitizeOpsText(header.supplierNote || '', 1000),
      internalNote: sanitizeOpsText(header.internalNote || '', 1200),
      accountingNote: detAccountingNote,
      hasAccountingNote: Boolean(detAccountingNote),
      ...(detProposedDueDate ? {
        proposedPaymentDueDate: detProposedDueDate,
        proposedPaymentDueNote: sanitizeOpsText(header.proposedPaymentDueNote || '', 240),
        proposedPaymentDueBy: actor.email,
        proposedPaymentDueAt: nowIso,
        proposedPaymentDueStatus: 'proposed'
      } : {}),
      urgent: Boolean(header.urgent === true),
      sourceCtvRequestId: detSourceReqId,
      canonicalLoyaltyKey: buildCanonicalLoyaltyKey(detSourceReqId, orderCode),
      ...(detLoyaltySnap || {}),
      loyaltySyncState: OPS_LOYALTY_STATES.NONE,
      loyaltyCycle: 1,
      isLocked: false,
      commissionStatus: 'pending',
      deleteRequested: false,
      isDeleted: false,
      cancelHistory: [],
      hasPendingCancelRequest: false,
      bookingDate,
      bookedDate: bookingDateStamp.bookedDate,
      bookedAt: bookingDateStamp.bookedAt,
      bookedDateTimeVn: bookingDateStamp.bookedDateTimeVn,
      createdVia: 'create_detailed',
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      createdDateVn: getVnDateParts(Date.parse(nowIso) || Date.now()).isoDate,
      updatedAt: nowIso
    });

    const { order: computedOrder, items: computedItems } = buildOrderWithSummary(baseOrder, normalizedItems);

    for (const item of computedItems) {
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, item.itemId, item);
    }

    // Thẻ 31 M09: syncOrderAndIndexInTx automatically runs In-Tx Atomic Delta for ops_customer_sales_links (0 double-count, 0 outside_web junk!)
    const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: true });

    if (sourceQuoteCode && quoteIdxDocId) {
      const prevLinked = Array.isArray(prevQuoteIdx?.linkedOrderCodes) ? prevQuoteIdx.linkedOrderCodes.filter(Boolean) : [];
      const linkedOrderCodes = Array.from(new Set([...(existingQuoteOrderCode ? [existingQuoteOrderCode] : []), ...prevLinked, orderCode]));
      tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, quoteIdxDocId, {
        ...(prevQuoteIdx || {}),
        indexId: quoteIdxDocId,
        kind: prevQuoteIdx?.kind || 'quote_code',
        quoteCode: sourceQuoteCode,
        dataEnv,
        linkedOrderCode: orderCode,
        linkedOrderCodes,
        linkedOrderAt: nowIso,
        linkedOrderBy: actor.email,
        ...(sourceQuoteVersion ? { sourceQuoteVersion } : {}),
        ...(quotedClientSellingTotal > 0 ? { quotedClientSellingTotal } : {}),
        updatedAt: nowIso
      });
    }

    if (detSourceReqId && convertLockDocId) {
      const convertingLock = { lockedBy: actor.email, orderCode, lockedAt: nowIso };
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, convertLockDocId, {
        lockId: convertLockDocId,
        requestId: detSourceReqId,
        dataEnv,
        action: 'create_detailed',
        convertedVia: 'create_detailed',
        convertingLock,
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        claimedBySalesEmail: actor.email,
        createdAt: nowIso,
        updatedAt: nowIso
      });
      if (resolvedSourceReq?.col === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
        tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, detSourceReqId, {
          ...resolvedSourceReq.data,
          linkedOrderCode: orderCode,
          linkedOpsOrderCode: orderCode,
          linkedOpsOrderAt: nowIso,
          linkedOpsBy: actor.email,
          convertingLock,
          convertedVia: 'create_detailed',
          claimedBySalesEmail: resolvedSourceReq.data.claimedBySalesEmail || actor.email,
          claimedBySalesName: resolvedSourceReq.data.claimedBySalesName || actor.name,
          claimedAt: resolvedSourceReq.data.claimedAt || nowIso,
          assignedSalesEmail: resolvedSourceReq.data.assignedSalesEmail || actor.email,
          assignedSalesName: resolvedSourceReq.data.assignedSalesName || actor.name,
          status: 'Đã tạo đơn',
          statusLabel: 'Đã tạo đơn',
          updatedAt: nowIso
        });
      } else if (resolvedSourceReq?.col === 'portal_orders') {
        const isPilotOrderDoc = resolvedSourceReq.data?.dataEnv === 'pilot' || resolvedSourceReq.data?.isPilotTest === true;
        if (dataEnv === 'live' || isPilotOrderDoc) {
          const reqLinkPatch = {
            linkedOrderCode: orderCode,
            linkedOpsOrderCode: orderCode,
            linkedOpsOrderAt: nowIso,
            linkedOpsBy: actor.email,
            convertingLock,
            convertedVia: 'create_detailed',
            claimedBySalesEmail: resolvedSourceReq.data.claimedBySalesEmail || actor.email,
            claimedBySalesName: resolvedSourceReq.data.claimedBySalesName || actor.name,
            claimedAt: resolvedSourceReq.data.claimedAt || nowIso,
            assignedSalesEmail: resolvedSourceReq.data.assignedSalesEmail || actor.email,
            assignedSalesName: resolvedSourceReq.data.assignedSalesName || actor.name,
            status: 'Đã tạo đơn',
            statusLabel: 'Đã tạo đơn',
            updatedAt: nowIso
          };
          tx.set('portal_orders', detSourceReqId, reqLinkPatch, { updateMask: Object.keys(reqLinkPatch) });
        } else if (pilotClaimLockDocId) {
          tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotClaimLockDocId, {
            lockId: pilotClaimLockDocId,
            requestId: detSourceReqId,
            dataEnv: 'pilot',
            action: 'create_detailed',
            convertedVia: 'create_detailed',
            convertingLock,
            linkedOrderCode: orderCode,
            linkedOpsOrderCode: orderCode,
            claimedBySalesEmail: actor.email,
            claimedBySalesName: actor.name,
            claimedAt: nowIso,
            status: 'Đã tạo đơn',
            statusLabel: 'Đã tạo đơn',
            createdAt: nowIso,
            updatedAt: nowIso
          });
        }
      }
    }

    if (idemDocId) {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, idemDocId, {
        idempotencyKey: cleanIdemKey,
        dataEnv,
        orderCode,
        action: 'create_detailed',
        createdBy: actor.email,
        createdAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_detailed_order',
      entityType: 'order',
      entityId: orderCode,
      dataEnv,
      detail: {
        orderType,
        reusedProvidedCode: Boolean(requestedCode),
        sourceQuoteCode,
        allowReuseQuoteCode,
        itemCount: computedItems.length,
        servicesSellingTotal,
        discountAmount,
        adjustmentAmount,
        totalReceivable: finalOrder.totalReceivable,
        quotedClientSellingTotal,
        totalNet: finalOrder.totalNet,
        hasCompleteNet: finalOrder.hasCompleteNet,
        emailAutoSent: false
      }
    });

    return { idempotent: false, orderCode, order: finalOrder, items: computedItems };
  }, { fetcher });

  // Saving a detailed order NEVER auto-sends emails.
  return jsonResponse({
    ok: true,
    ...txOut,
    emailAutoSent: false,
    order: stripActualPaidForActor(txOut.order, actor)
  }, txOut.idempotent ? 200 : 201, corsHeaders);
}

async function handleUpdateHeader(env, saToken, actor, body, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const patch = (body?.patch && typeof body.patch === 'object') ? body.patch : {};

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    // Thẻ 31 M01 [1.4]: KTTH & KTTT (non-owner) are READ-ONLY for accountingNote (403 ACCOUNTING_NOTE_READONLY_FOR_ACCOUNTANT)
    if (Object.prototype.hasOwnProperty.call(patch, 'accountingNote')) {
      const isAccountantBlockedFromAccountingNote = Boolean(
        !actor.isSuperAdmin
        && !actor.isFounderViewer
        && (
          actor.isGeneralAccountant === true
          || actor.isStrictAccountant === true
          || actor.isTaxAccountant === true
          || (isActorPaymentAccountantRole(actor) && !isOwnOrderForActor(actor, cur))
        )
      );
      if (isAccountantBlockedFromAccountingNote) {
        throw Object.assign(
          new Error('Kế toán chỉ được xem Ghi chú cho kế toán của Sales, không được ghi đè.'),
          { status: 403, code: 'ACCOUNTING_NOTE_READONLY_FOR_ACCOUNTANT' }
        );
      }
    }
    assertActorCanEditAndNotLocked(actor, cur);

    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
    let nextBase = { ...cur };

    if (patch.guestRepName !== undefined) {
      const cleaned = sanitizeOpsText(patch.guestRepName, 120);
      if (!cleaned) throw Object.assign(new Error('GUEST_REP_NAME_REQUIRED'), { status: 400, code: 'GUEST_REP_NAME_REQUIRED' });
      nextBase.guestRepName = cleaned;
    }
    if (patch.guestPhone !== undefined) nextBase.guestPhone = normalizeVnPhone(patch.guestPhone);
    // v6.8.33 (#15) & v6.8.41 (T22-M03): bookingDate is strictly IMMUTABLE after creation;
    // reject bookingDate mutation (400 BOOKING_DATE_IMMUTABLE), and silently ignore legacy backfillReferenceDate
    // from version-skew v6.8.40 clients while preserving 100% existing historical data on old orders.
    if (Object.prototype.hasOwnProperty.call(patch, 'bookingDate')) {
      const requestedBd = String(patch.bookingDate ?? '').trim();
      const existingBd = String(cur.bookingDate ?? '').trim();
      if (requestedBd !== existingBd) {
        throw Object.assign(
          new Error('Ngày đặt (bookingDate) được khóa cố định theo thời điểm tạo đơn trên máy chủ và không được chỉnh sửa.'),
          { status: 400, code: 'BOOKING_DATE_IMMUTABLE' }
        );
      }
    }
    // Preserve any historical backfillReferenceDate untouched; ignore incoming patch.backfillReferenceDate silently.
    // v6.8.23 (#14): NEVER overwrite createdAt or createdDateVn on update; NEVER substitute createdDateVn for bookingDate
    if (cur.createdAt) nextBase.createdAt = cur.createdAt;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(cur.createdDateVn || ''))) {
      nextBase.createdDateVn = String(cur.createdDateVn).slice(0, 10);
    } else if (cur.createdAt) {
      const curCreatedTs = Date.parse(cur.createdAt);
      if (Number.isFinite(curCreatedTs)) nextBase.createdDateVn = getVnDateParts(curCreatedTs).isoDate;
    }
    if (patch.customerId !== undefined) nextBase.customerId = cleanOpsDocId(patch.customerId, 64);
    if (patch.customerType !== undefined) {
      nextBase.customerType = resolveOrderCustomerTypeM02(patch.customerType, false);
    }
    if (patch.ctvUid !== undefined) nextBase.ctvUid = cleanOpsDocId(patch.ctvUid, 128);
    if (patch.ctvName !== undefined) nextBase.ctvName = sanitizeOpsText(patch.ctvName, 120);
    if (patch.ctvProfileCode !== undefined) nextBase.ctvProfileCode = cleanOpsDocId(patch.ctvProfileCode, 32).toUpperCase();
    if (patch.ctvUnidentified !== undefined) nextBase.ctvUnidentified = Boolean(patch.ctvUnidentified === true);
    if (patch.partnerCustomerId !== undefined) nextBase.partnerCustomerId = cleanOpsDocId(patch.partnerCustomerId, 64);
    if (patch.agencyId !== undefined) nextBase.agencyId = cleanOpsDocId(patch.agencyId, 64);
    if (patch.customerType !== undefined) {
      nextBase = enforceOrderCustomerFieldsM02(nextBase);
    }
    const touchesCustomerSource = Boolean(
      Object.prototype.hasOwnProperty.call(patch, 'customerSource')
      || Object.prototype.hasOwnProperty.call(patch, 'sourceChannel')
      || Object.prototype.hasOwnProperty.call(patch, 'sourceLabel')
    );
    if (touchesCustomerSource) {
      const rawPatchSrc = Object.prototype.hasOwnProperty.call(patch, 'customerSource')
        ? patch.customerSource
        : (Object.prototype.hasOwnProperty.call(patch, 'sourceChannel') ? patch.sourceChannel : patch.sourceLabel);
      const srcCheck = validateMandatoryCustomerSource(rawPatchSrc);
      if (!srcCheck.ok) {
        throw Object.assign(
          new Error(srcCheck.message),
          { status: 400, code: srcCheck.error }
        );
      }
      nextBase.customerSource = srcCheck.key;
      nextBase.customerSourceLabel = srcCheck.label;
    }
    if (patch.accountingNote !== undefined) {
      const cleanedAccNote = normalizeAccountingNote(patch.accountingNote);
      nextBase.accountingNote = cleanedAccNote;
      nextBase.hasAccountingNote = Boolean(cleanedAccNote);
    }
    if (patch.proposedPaymentDueDate !== undefined || patch.proposedSupplierPaymentDueDate !== undefined) {
      const proposedDue = normalizeIsoDate(patch.proposedPaymentDueDate ?? patch.proposedSupplierPaymentDueDate ?? '');
      nextBase.proposedPaymentDueDate = proposedDue;
      nextBase.proposedPaymentDueBy = actor.email;
      nextBase.proposedPaymentDueAt = new Date().toISOString();
      nextBase.proposedPaymentDueStatus = proposedDue ? 'proposed' : '';
    }
    if (patch.proposedPaymentDueAmountVnd !== undefined) {
      nextBase.proposedPaymentDueAmountVnd = Math.max(0, Math.round(Number(patch.proposedPaymentDueAmountVnd) || 0));
    }
    if (patch.proposedPaymentDueNote !== undefined) {
      nextBase.proposedPaymentDueNote = sanitizeOpsText(patch.proposedPaymentDueNote, 240);
    }
    if (patch.quotedClientSellingTotal !== undefined) {
      nextBase.quotedClientSellingTotal = Math.max(0, Math.round(Number(patch.quotedClientSellingTotal) || 0));
    }
    if (patch.ctvEmail !== undefined) nextBase.ctvEmail = normalizeEmail(patch.ctvEmail);
    if (patch.ctvPhone !== undefined) nextBase.ctvPhone = normalizeVnPhone(patch.ctvPhone);
    if (patch.payerName !== undefined) nextBase.payerName = sanitizeOpsText(patch.payerName, 120);
    if (patch.orderName !== undefined) nextBase.orderName = sanitizeOpsText(patch.orderName, 160);
    if (patch.orderNameLocked !== undefined) nextBase.orderNameLocked = Boolean(patch.orderNameLocked === true);
    if (patch.discountAmount !== undefined) nextBase.discountAmount = Math.round(Number(patch.discountAmount) || 0);
    if (patch.adjustmentAmount !== undefined) nextBase.adjustmentAmount = Math.round(Number(patch.adjustmentAmount) || 0);
    if (patch.supplierNote !== undefined) nextBase.supplierNote = sanitizeOpsText(patch.supplierNote, 1000);
    if (patch.urgent !== undefined) nextBase.urgent = Boolean(patch.urgent === true);
    if (patch.bookingIntent !== undefined) {
      const bi = String(patch.bookingIntent || '').trim().toLowerCase();
      if (bi === 'room_inquiry' || bi === 'confirm_booking') nextBase.bookingIntent = bi;
    }
    let explicitClearedReceivable = false;
    if (patch.totalReceivable !== undefined) {
      if (patch.totalReceivable === null || String(patch.totalReceivable).trim() === '') {
        nextBase.totalReceivable = null;
        explicitClearedReceivable = true;
      } else {
        const nextRec = Math.round(Number(patch.totalReceivable) || 0);
        nextBase.totalReceivable = nextRec > 0 ? nextRec : null;
        if (nextRec <= 0) explicitClearedReceivable = true;
      }
    }
    if (patch.actualReceived !== undefined && !actor.isTaxAccountant && !isActorCeoRole(actor) && (actor.isSuperAdmin || actor.isAccountant || actor.isManager)) {
      nextBase.actualReceived = Math.max(0, Math.round(Number(patch.actualReceived) || 0));
    }
    if (patch.actualPaid !== undefined && !actor.isTaxAccountant && !isActorCeoRole(actor) && (actor.canSeeActualPaid === true || actor.isSuperAdmin || actor.isGeneralAccountant || actor.isPaymentAccountant || actor.isManager)) {
      nextBase.actualPaid = Math.max(0, Math.round(Number(patch.actualPaid) || 0));
    }
    if (patch.allotmentTag !== undefined) nextBase.allotmentTag = sanitizeOpsText(patch.allotmentTag, 40);
    if (patch.tourGroupName !== undefined) nextBase.tourGroupName = sanitizeOpsText(patch.tourGroupName, 120);
    if (patch.internalNote !== undefined) nextBase.internalNote = sanitizeOpsText(patch.internalNote, 1200);
    if (patch.orderType !== undefined) nextBase.orderType = normalizeOrderType(patch.orderType, items);
    if (patch.branch !== undefined && !isActorCeoRole(actor) && (actor.isSuperAdmin || actor.isManager)) {
      nextBase.branch = sanitizeOpsText(patch.branch, 40);
      nextBase.branchCode = formatCanonicalBranchCode(patch.branchCode || patch.branch || '');
    }
    if (patch.salesEmail !== undefined && !isActorCeoRole(actor) && (actor.isSuperAdmin || actor.isManager)) {
      const nextSales = normalizeEmail(patch.salesEmail);
      if (nextSales) nextBase.salesEmail = nextSales;
    }
    if (patch.salesName !== undefined && !isActorCeoRole(actor) && (actor.isSuperAdmin || actor.isManager)) {
      nextBase.salesName = sanitizeOpsText(patch.salesName, 80);
    }

    // OrderCode is strictly immutable across edits (including stay date changes)
    nextBase.orderCode = orderCode;
    nextBase.updatedBy = actor.email;
    const { order: computedOrder, items: computedItems } = buildOrderWithSummary(nextBase, items, {
      allowItemSellFallback: !explicitClearedReceivable
    });
    const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: false });

    const autoDiffComment = await appendAutoDiffCommentInTx(tx, env, {
      actor,
      prevOrder: cur,
      nextOrder: finalOrder,
      prevItems: items,
      nextItems: computedItems,
      actionHint: 'update_header',
      changeSource: 'manual',
      nowIso: new Date().toISOString()
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'update_order_header',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: finalOrder.dataEnv,
      detail: { changedKeys: Object.keys(patch), autoDiffCommentId: autoDiffComment?.commentId || '' }
    });

    return { order: stripActualPaidForActor(finalOrder, actor), items: computedItems, autoDiffComment };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleUpsertItem(env, saToken, actor, body, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const rawItem = (body?.item && typeof body.item === 'object') ? body.item : null;
  if (!rawItem) {
    return jsonResponse({ ok: false, error: 'ITEM_PAYLOAD_REQUIRED' }, 400, corsHeaders);
  }
  // v6.11.97 (Mục 11a): Hard block setting itemStatus='cancelled' via upsert_item (must go through confirm_cancel / uncancel_order gated by col CM).
  const rawRequestedItemStatus = rawItem.itemStatus !== undefined && rawItem.itemStatus !== null
    ? String(rawItem.itemStatus).trim().toLowerCase()
    : '';
  if (rawRequestedItemStatus === OPS_ITEM_STATUSES.CANCELLED) {
    return jsonResponse(
      {
        ok: false,
        error: 'CANCEL_REFUND_FORBIDDEN',
        missingPermission: 'canCancelRefundOrder',
        message: 'Không được hủy dịch vụ qua upsert_item. Mọi thao tác hủy / hoàn hủy bắt buộc đi qua confirm_cancel / uncancel_order (cột CM).'
      },
      403,
      corsHeaders
    );
  }
  const roomsErr = validateItemsRoomsCountOrError([rawItem], corsHeaders);
  if (roomsErr) return roomsErr;
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const supCode = cleanOpsDocId(rawItem.supplierCode || '', 40).toUpperCase();
    const readNames = [orderName];
    if (supCode) readNames.push(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, supCode));
    const snapMap = await tx.batchGet(readNames);

    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    assertActorCanEditAndNotLocked(actor, cur);

    const supplierLookup = new Map();
    if (supCode) {
      const supSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, supCode));
      if (supSnap?.exists && supSnap.data) supplierLookup.set(supCode, supSnap.data);
    }

    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
    const requestedItemId = rawItem.itemId ? cleanOpsDocId(rawItem.itemId, 96) : '';
    const existingIdx = requestedItemId ? items.findIndex((it) => it.itemId === requestedItemId) : -1;

    let itemId = requestedItemId;
    if (!itemId) {
      let seq = items.length + 1;
      const existingIds = new Set(items.map((it) => it.itemId));
      while (existingIds.has(`${orderCode}_i${seq}`)) seq += 1;
      itemId = `${orderCode}_i${seq}`;
    }

    const prevItem = existingIdx >= 0 ? items[existingIdx] : null;
    const prevItemStatus = String(prevItem?.itemStatus || '').trim().toLowerCase();
    if (
      rawRequestedItemStatus === OPS_ITEM_STATUSES.CANCELLED
      || (prevItemStatus === OPS_ITEM_STATUSES.CANCELLED && rawRequestedItemStatus && rawRequestedItemStatus !== OPS_ITEM_STATUSES.CANCELLED)
    ) {
      throw Object.assign(
        new Error('Không được hủy hoặc hoàn hủy dịch vụ qua upsert_item. Mọi thao tác hủy / hoàn hủy bắt buộc đi qua confirm_cancel / uncancel_order (cột CM).'),
        { status: 403, code: 'CANCEL_REFUND_FORBIDDEN', extra: { missingPermission: 'canCancelRefundOrder' } }
      );
    }
    const prevItemsById = new Map(prevItem ? [[itemId, prevItem]] : []);
    await assertCatalogSuppliersForItemsInTx(env, saToken, fetcher, {
      body,
      rawItemsInput: [{ ...rawItem, itemId }],
      prevItemsById,
      supplierLookup
    });

    const baseNormalized = normalizeItemInput(rawItem, {
      orderCode,
      itemId,
      existing: prevItem,
      supplierLookup,
      nowIso
    });
    const [normalizedRaw] = await applySupplierVouchersToItemsInTx(tx, env, {
      orderCode,
      rawItemsInput: [rawItem],
      normalizedItems: [baseNormalized],
      prevItemsById,
      actor,
      dataEnv: cur.dataEnv === 'live' ? 'live' : 'pilot',
      nowMs: Date.now(),
      nowIso
    });
    const normalized = { ...normalizedRaw };
    if (prevItem) {
      const prevCodeRef = String(prevItem.supplierCodeRef || '').trim();
      const nextCodeRef = String(normalized.supplierCodeRef || '').trim();
      if (nextCodeRef !== prevCodeRef && nextCodeRef) {
        normalized.supplierCodeHistory = appendSupplierCodeHistory(prevItem.supplierCodeHistory || [], {
          code: nextCodeRef,
          previousCode: prevCodeRef,
          source: 'manual',
          actorEmail: actor.email,
          recordedAt: nowIso
        });
        normalized.codeConflictAlert = null;
      } else if (Array.isArray(prevItem.supplierCodeHistory) && !Array.isArray(normalized.supplierCodeHistory)) {
        normalized.supplierCodeHistory = prevItem.supplierCodeHistory;
      }
    }

    const nextItems = items.slice();
    if (existingIdx >= 0) {
      nextItems[existingIdx] = normalized;
    } else {
      nextItems.push(normalized);
    }

    const prevSellSummary = computeOrderItemsSellSummary(items);
    const nextSellSummary = computeOrderItemsSellSummary(nextItems);
    const curTotalRec = hasValidSellPrice(cur) ? Math.round(Number(cur.totalReceivable)) : 0;
    const hasManualReceivableOverride = Boolean(
      Number(cur.adjustmentAmount || 0) !== 0
      || Number(cur.discountAmount || 0) !== 0
      || Number(cur.receivableAdjustmentVnd || 0) !== 0
      || (prevSellSummary.itemsSellTotal > 0 && curTotalRec > 0 && curTotalRec !== prevSellSummary.itemsSellTotal)
    );
    const nextOrderBase = { ...cur, updatedBy: actor.email };
    if (body?.totalReceivable !== undefined) {
      if (body.totalReceivable === null || String(body.totalReceivable).trim() === '') {
        nextOrderBase.totalReceivable = null;
      } else {
        const reqRec = Math.round(Number(body.totalReceivable) || 0);
        nextOrderBase.totalReceivable = reqRec > 0 ? reqRec : null;
      }
    } else if (curTotalRec <= 0 && nextSellSummary.itemsSellTotal > 0) {
      nextOrderBase.totalReceivable = nextSellSummary.itemsSellTotal;
    } else if (
      curTotalRec > 0
      && prevSellSummary.itemsSellTotal > 0
      && nextSellSummary.itemsSellTotal > 0
      && nextSellSummary.itemsSellTotal !== prevSellSummary.itemsSellTotal
      && !hasManualReceivableOverride
    ) {
      nextOrderBase.totalReceivable = nextSellSummary.itemsSellTotal;
    } else if (curTotalRec <= 0 && nextSellSummary.itemsSellTotal === 0) {
      nextOrderBase.totalReceivable = null;
    }

    const { order: computedOrder, items: computedItems } = buildOrderWithSummary(
      nextOrderBase,
      nextItems
    );
    const savedItem = computedItems.find((it) => it.itemId === itemId) || normalized;

    tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, savedItem);
    const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: false });

    const autoDiffComment = await appendAutoDiffCommentInTx(tx, env, {
      actor,
      prevOrder: cur,
      nextOrder: finalOrder,
      prevItems: items,
      nextItems: computedItems,
      affectedItemId: itemId,
      actionHint: 'upsert_item',
      changeSource: 'manual',
      nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: existingIdx >= 0 ? 'update_order_item' : 'add_order_item',
      entityType: 'order_item',
      entityId: itemId,
      dataEnv: finalOrder.dataEnv,
      detail: {
        orderCode,
        itemId,
        serviceType: savedItem.serviceType,
        itemNetTotal: savedItem.itemNetTotal,
        netMissingCount: savedItem.netMissingCount,
        autoDiffCommentId: autoDiffComment?.commentId || ''
      }
    });

    return { order: stripActualPaidForActor(finalOrder, actor), item: savedItem, items: computedItems, autoDiffComment };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleQuickSaveSupplierCode(env, saToken, actor, body, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const requestedItemId = cleanOpsDocId(body?.itemId || '', 96);
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const dismissAiSuggestionId = sanitizeOpsText(body?.dismissAiSuggestionId || '', 128);
  const explicitMode = String(body?.mode || '').trim().toLowerCase();
  const isDismissOnly = Boolean(
    (dismissAiSuggestionId || body?.dismissSuggestion === true || explicitMode === 'dismiss_suggestion')
    && body?.supplierCodes === undefined
    && body?.supplierCodeRef === undefined
    && explicitMode !== 'accept_suggestion'
  );
  const rawSource = String(body?.source || (explicitMode === 'accept_suggestion' ? 'ai_accepted' : 'manual')).trim().toLowerCase();
  const normalizedSource = (rawSource === 'ai_accepted' || rawSource === 'ai' || rawSource === 'ai_suggestion')
    ? 'ai_accepted'
    : 'manual';
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    if (cur.isDeleted === true || String(cur.status || '').toLowerCase() === 'deleted') {
      throw Object.assign(new Error('ORDER_DELETED'), { status: 409, code: 'ORDER_DELETED' });
    }
    // Thẻ 32 M14: Locked orders (isLocked === true) are strictly read-only across ALL order/service edit actions -> 409 ORDER_LOCKED
    assertActorCanEditAndNotLocked(actor, cur);

    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
    let idx = -1;
    if (requestedItemId) {
      idx = items.findIndex((it) => it.itemId === requestedItemId);
      if (idx < 0) {
        throw Object.assign(new Error('ITEM_NOT_FOUND'), { status: 404, code: 'ITEM_NOT_FOUND' });
      }
    } else {
      const activeIdxs = items
        .map((it, i) => ({ it, i }))
        .filter(({ it }) => it && String(it.itemStatus || '').toLowerCase() !== OPS_ITEM_STATUSES.CANCELLED);
      if (activeIdxs.length === 1) {
        idx = activeIdxs[0].i;
      } else if (activeIdxs.length > 1) {
        throw Object.assign(
          new Error('Đơn có nhiều dịch vụ — vui lòng chọn đúng dịch vụ cần cập nhật CODE.'),
          { status: 400, code: 'ITEM_ID_REQUIRED' }
        );
      } else {
        throw Object.assign(new Error('ITEM_NOT_FOUND'), { status: 404, code: 'ITEM_NOT_FOUND' });
      }
    }

    const target = { ...items[idx] };
    const previousCodes = normalizeSupplierCodesList(
      Array.isArray(target.supplierCodes) && target.supplierCodes.length > 0
        ? target.supplierCodes
        : target.supplierCodeRef
    );
    const prevDismissed = Array.isArray(target.dismissedAiSuggestionIds)
      ? target.dismissedAiSuggestionIds.map((x) => sanitizeOpsText(x, 128)).filter(Boolean)
      : [];

    const effectiveDismissId = dismissAiSuggestionId
      || (body?.dismissSuggestion === true || explicitMode === 'dismiss_suggestion'
        ? sanitizeOpsText(
          target.emailCodeSuggestion?.sourceMessageId
            || target.emailCodeSuggestion?.suggestionId
            || target.emailCodeSuggestion?.emailId
            || target.suggestedSupplierCode
            || '',
          128
        )
        : '');

    if (effectiveDismissId || body?.dismissSuggestion === true || explicitMode === 'dismiss_suggestion') {
      const nextDismissed = effectiveDismissId && !prevDismissed.includes(effectiveDismissId)
        ? [...prevDismissed, effectiveDismissId]
        : prevDismissed.slice();
      target.dismissedAiSuggestionIds = nextDismissed;
      target.suggestedSupplierCode = '';
      target.supplierCodeSuggestionStatus = 'dismissed';
      target.supplierCodeSuggestionReviewedBy = actor.email;
      target.supplierCodeSuggestionReviewedAt = nowIso;
      if (target.emailCodeSuggestion && typeof target.emailCodeSuggestion === 'object') {
        target.emailCodeSuggestion = {
          ...target.emailCodeSuggestion,
          status: 'dismissed',
          reviewedBy: actor.email,
          reviewedAt: nowIso
        };
      }
      target.updatedAt = nowIso;
    }

    let nextCodes = previousCodes.slice();
    let appliedSource = String(target.supplierCodeSource || 'manual');

    if (!isDismissOnly) {
      const existingIsManual = String(target.supplierCodeSource || '').trim().toLowerCase() === 'manual';
      if (normalizedSource === 'ai_accepted' && existingIsManual && previousCodes.length > 0) {
        throw Object.assign(
          new Error('CODE đã được Sales nhập hoặc sửa tay — gợi ý AI không được phép ghi đè.'),
          { status: 409, code: 'MANUAL_CODE_PROTECTED' }
        );
      }

      const suggestedFallback = (typeof target.emailCodeSuggestion === 'object' && target.emailCodeSuggestion?.bestCode)
        || (typeof target.emailCodeSuggestion === 'string' ? target.emailCodeSuggestion : '')
        || target.suggestedSupplierCode
        || '';
      const rawInput = body?.supplierCodes !== undefined
        ? body.supplierCodes
        : (body?.supplierCodeRef !== undefined
          ? body.supplierCodeRef
          : (explicitMode === 'accept_suggestion' ? suggestedFallback : ''));

      const rawTextCheck = Array.isArray(rawInput)
        ? rawInput.map((x) => String(x ?? '').trim()).filter(Boolean).join(',')
        : String(rawInput ?? '').trim();

      nextCodes = normalizeSupplierCodesList(rawInput);
      if (rawTextCheck.length > 0 && nextCodes.length === 0) {
        throw Object.assign(
          new Error('Mã CODE không hợp lệ (không dùng mã nội bộ TIMESBK/TIMESDVL/TIMESTD).'),
          { status: 400, code: 'INVALID_SUPPLIER_CODE' }
        );
      }

      target.supplierCodes = nextCodes;
      target.supplierCodeRef = formatSupplierCodesDisplay(nextCodes);
      target.supplierCodeSource = normalizedSource;
      target.supplierCodeUpdatedBy = actor.email;
      target.supplierCodeUpdatedByName = actor.name || actor.email;
      target.supplierCodeUpdatedAt = nowIso;
      target.codeConflictAlert = null;
      appliedSource = normalizedSource;

      if (normalizedSource === 'ai_accepted') {
        target.supplierCodeSuggestionStatus = 'accepted';
        if (target.emailCodeSuggestion && typeof target.emailCodeSuggestion === 'object') {
          target.emailCodeSuggestion = {
            ...target.emailCodeSuggestion,
            status: 'accepted',
            reviewedBy: actor.email,
            reviewedAt: nowIso
          };
        }
      }

      if (
        nextCodes.length > 0
        && target.itemStatus !== OPS_ITEM_STATUSES.CANCELLED
        && target.itemStatus !== OPS_ITEM_STATUSES.COMPLETED
      ) {
        target.itemStatus = OPS_ITEM_STATUSES.CONFIRMED;
      }
      target.updatedAt = nowIso;
    }

    const historyEntry = {
      historyId: `cdh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      code: formatSupplierCodesDisplay(nextCodes),
      previousCode: formatSupplierCodesDisplay(previousCodes),
      previousCodes,
      nextCodes,
      previousCodeRef: formatSupplierCodesDisplay(previousCodes),
      nextCodeRef: formatSupplierCodesDisplay(nextCodes),
      actorEmail: actor.email,
      actorName: actor.name || actor.email,
      timestamp: nowIso,
      recordedAt: nowIso,
      source: isDismissOnly ? 'ai_dismissed' : appliedSource,
      ...(effectiveDismissId ? { dismissedAiSuggestionId: effectiveDismissId } : {})
    };
    target.supplierCodeHistory = [
      ...(Array.isArray(target.supplierCodeHistory) ? target.supplierCodeHistory : []),
      historyEntry
    ];

    const nextItems = items.slice();
    nextItems[idx] = target;

    const { order: computedOrder, items: computedItems } = buildOrderWithSummary(
      { ...cur, updatedBy: actor.email, updatedAt: nowIso },
      nextItems
    );

    // Strictly preserve locked money/commission/dates when editing CODE on a locked order!
    const safeOrder = cur.isLocked === true
      ? {
        ...computedOrder,
        isLocked: true,
        ...(cur.lockedAt ? { lockedAt: cur.lockedAt } : {}),
        ...(cur.lockedBy ? { lockedBy: cur.lockedBy } : {}),
        totalReceivable: cur.totalReceivable,
        totalNet: cur.totalNet,
        totalPayable: cur.totalPayable,
        orderProfit: cur.orderProfit,
        remainingReceivable: cur.remainingReceivable,
        commissionStatus: cur.commissionStatus,
        checkIn: cur.checkIn,
        checkOut: cur.checkOut,
        ...(cur.status === OPS_ITEM_STATUSES.COMPLETED || cur.status === OPS_ITEM_STATUSES.CANCELLED
          ? { status: cur.status }
          : {})
      }
      : computedOrder;

    const savedItem = computedItems[idx] || target;
    tx.set(OPS_COLLECTIONS.ORDER_ITEMS, savedItem.itemId, savedItem);
    const finalOrder = await syncOrderAndIndexInTx(tx, env, safeOrder, { isNew: false });

    const autoDiffComment = !isDismissOnly
      ? await appendAutoDiffCommentInTx(tx, env, {
          actor,
          prevOrder: cur,
          nextOrder: finalOrder,
          prevItems: items,
          nextItems: computedItems,
          affectedItemId: savedItem.itemId,
          actionHint: 'quick_save_supplier_code',
          changeSource: appliedSource === 'ai_accepted' ? 'ai_accepted' : 'manual',
          nowIso
        })
      : null;

    appendOpsAuditInTx(tx, {
      actor,
      action: 'quick_save_supplier_code',
      entityType: 'order_item',
      entityId: savedItem.itemId,
      dataEnv: finalOrder.dataEnv,
      detail: {
        orderCode,
        itemId: savedItem.itemId,
        previousCodes,
        nextCodes,
        previousCodeRef: formatSupplierCodesDisplay(previousCodes),
        nextCodeRef: savedItem.supplierCodeRef || '',
        source: isDismissOnly ? 'ai_dismissed' : appliedSource,
        dismissedAiSuggestionId: effectiveDismissId,
        wasLockedOrder: cur.isLocked === true,
        timestamp: nowIso,
        autoDiffCommentId: autoDiffComment?.commentId || ''
      }
    });

    return {
      order: stripActualPaidForActor(finalOrder, actor),
      item: savedItem,
      items: computedItems,
      historyEntry,
      autoDiffComment
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleSetSupplierCode(env, saToken, actor, body, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const itemId = cleanOpsDocId(body?.itemId || '', 96);
  if (!orderCode || !itemId) {
    return jsonResponse({ ok: false, error: 'ORDER_AND_ITEM_REQUIRED' }, 400, corsHeaders);
  }

  const mode = body?.dismissSuggestion === true
    ? 'dismiss_suggestion'
    : (String(body?.mode || 'manual').trim().toLowerCase());
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    assertActorCanEditAndNotLocked(actor, cur);

    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
    const idx = items.findIndex((it) => it.itemId === itemId);
    if (idx < 0) {
      throw Object.assign(new Error('ITEM_NOT_FOUND'), { status: 404, code: 'ITEM_NOT_FOUND' });
    }

    const target = { ...items[idx] };
    if (mode === 'dismiss_suggestion') {
      const dismissId = sanitizeOpsText(
        body?.dismissAiSuggestionId
          || target.emailCodeSuggestion?.sourceMessageId
          || target.emailCodeSuggestion?.suggestionId
          || target.suggestedSupplierCode
          || '',
        128
      );
      const prevDismissed = Array.isArray(target.dismissedAiSuggestionIds) ? target.dismissedAiSuggestionIds : [];
      if (dismissId && !prevDismissed.includes(dismissId)) {
        target.dismissedAiSuggestionIds = [...prevDismissed, dismissId];
      }
      target.suggestedSupplierCode = '';
      if (target.emailCodeSuggestion && typeof target.emailCodeSuggestion === 'object') {
        target.emailCodeSuggestion = {
          ...target.emailCodeSuggestion,
          status: 'dismissed',
          reviewedBy: actor.email,
          reviewedAt: nowIso
        };
      }
      target.supplierCodeSuggestionStatus = 'dismissed';
      target.supplierCodeSuggestionReviewedBy = actor.email;
      target.supplierCodeSuggestionReviewedAt = nowIso;
      target.updatedAt = nowIso;
    } else {
      const suggestedFallback = (typeof target.emailCodeSuggestion === 'object' && target.emailCodeSuggestion?.bestCode)
        || (typeof target.emailCodeSuggestion === 'string' ? target.emailCodeSuggestion : '')
        || target.suggestedSupplierCode
        || '';
      const rawCode = mode === 'accept_suggestion'
        ? (body?.supplierCodeRef || suggestedFallback)
        : (body?.supplierCodes !== undefined ? body.supplierCodes : (body?.supplierCodeRef || ''));
      const codesList = normalizeSupplierCodesList(rawCode);
      const cleanCode = formatSupplierCodesDisplay(codesList) || sanitizeOpsText(rawCode, 40).toUpperCase();
      if (!cleanCode) {
        throw Object.assign(new Error('SUPPLIER_CODE_REQUIRED'), { status: 400, code: 'SUPPLIER_CODE_REQUIRED' });
      }
      const prevSetCodes = normalizeSupplierCodesList(
        Array.isArray(target.supplierCodes) && target.supplierCodes.length > 0
          ? target.supplierCodes
          : target.supplierCodeRef
      );
      const prevSetCodeRef = formatSupplierCodesDisplay(prevSetCodes);
      target.supplierCodes = codesList.length > 0 ? codesList : [cleanCode];
      target.supplierCodeRef = cleanCode;
      target.supplierCodeSource = mode === 'accept_suggestion' ? 'ai_accepted' : 'manual';
      target.supplierCodeUpdatedBy = actor.email;
      target.supplierCodeUpdatedByName = actor.name;
      target.supplierCodeUpdatedAt = nowIso;
      target.codeConflictAlert = null;
      const setHistoryEntry = {
        historyId: `cdh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        code: cleanCode,
        previousCode: prevSetCodeRef,
        previousCodes: prevSetCodes,
        nextCodes: target.supplierCodes,
        previousCodeRef: prevSetCodeRef,
        nextCodeRef: cleanCode,
        actorEmail: actor.email,
        actorName: actor.name || actor.email,
        timestamp: nowIso,
        recordedAt: nowIso,
        source: target.supplierCodeSource
      };
      target.supplierCodeHistory = [
        ...(Array.isArray(target.supplierCodeHistory) ? target.supplierCodeHistory : []),
        setHistoryEntry
      ];
      if (mode === 'accept_suggestion') {
        target.supplierCodeSuggestionStatus = 'accepted';
        if (target.emailCodeSuggestion && typeof target.emailCodeSuggestion === 'object') {
          target.emailCodeSuggestion = {
            ...target.emailCodeSuggestion,
            status: 'accepted',
            reviewedBy: actor.email,
            reviewedAt: nowIso
          };
        }
      }
      if (target.itemStatus !== OPS_ITEM_STATUSES.CANCELLED && target.itemStatus !== OPS_ITEM_STATUSES.COMPLETED) {
        target.itemStatus = OPS_ITEM_STATUSES.CONFIRMED;
      }
      target.updatedAt = nowIso;
    }

    const nextItems = items.slice();
    nextItems[idx] = target;

    const { order: computedOrder, items: computedItems } = buildOrderWithSummary(
      { ...cur, updatedBy: actor.email },
      nextItems
    );
    const savedItem = computedItems[idx] || target;

    tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, savedItem);
    const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: false });

    const autoDiffComment = mode !== 'dismiss_suggestion'
      ? await appendAutoDiffCommentInTx(tx, env, {
          actor,
          prevOrder: cur,
          nextOrder: finalOrder,
          prevItems: items,
          nextItems: computedItems,
          affectedItemId: itemId,
          actionHint: 'set_supplier_code',
          changeSource: mode === 'accept_suggestion' ? 'ai_accepted' : 'manual',
          nowIso
        })
      : null;

    appendOpsAuditInTx(tx, {
      actor,
      action: 'set_supplier_code',
      entityType: 'order_item',
      entityId: itemId,
      dataEnv: finalOrder.dataEnv,
      detail: {
        orderCode,
        itemId,
        mode,
        supplierCodeRef: savedItem.supplierCodeRef || '',
        itemStatus: savedItem.itemStatus,
        autoDiffCommentId: autoDiffComment?.commentId || ''
      }
    });

    return { order: stripActualPaidForActor(finalOrder, actor), item: savedItem, items: computedItems, autoDiffComment };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

/* ==================== v6.8.13 (#13): COMMIT DEDUCTION + PENDING-ATTACH THREAD ==================== */

function canActorAccessPendingThread(actor, thread, opts = {}) {
  if (!actor || !thread) return false;
  const normalized = {
    ...thread,
    createdByEmail: thread.createdByEmail || thread.actualActorLoginEmail || ''
  };
  return canActorViewScopedRecord(actor, normalized, opts);
}

async function handleDeductSupplierCommit(env, saToken, actor, body, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const itemId = cleanOpsDocId(body?.itemId || '', 96);
  const threadDocId = cleanOpsDocId(body?.threadDocId || '', 128);
  const selectedFundId = cleanOpsDocId(body?.fundId || body?.selectedFundId || '', 64);
  if (!(orderCode && itemId) && !threadDocId) {
    return jsonResponse({ ok: false, error: 'ORDER_AND_ITEM_OR_THREAD_REQUIRED' }, 400, corsHeaders);
  }
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    // ---- Branch 1: order item anchor ----
    if (orderCode && itemId) {
      const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const snapMap = await tx.batchGet([orderName]);
      const existing = snapMap.get(orderName);
      if (!existing?.exists || !existing.data) {
        throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
      }
      const cur = { orderCode, ...existing.data };
      assertActorCanEditAndNotLocked(actor, cur);
      const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
      const item = items.find((it) => it.itemId === itemId);
      if (!item) throw Object.assign(new Error('ITEM_NOT_FOUND'), { status: 404, code: 'ITEM_NOT_FOUND' });
      if (String(item.serviceType || 'hotel').toLowerCase() !== 'hotel') {
        throw Object.assign(new Error('COMMIT_ONLY_FOR_HOTEL'), { status: 400, code: 'COMMIT_ONLY_FOR_HOTEL' });
      }
      if (!String(item.supplierCodeRef || '').trim()) {
        throw Object.assign(new Error('CODE_REQUIRED_FOR_COMMIT_DEDUCT'), {
          status: 409,
          code: 'CODE_REQUIRED_FOR_COMMIT_DEDUCT',
          extra: { message: 'Chua co CODE xac nhan cua NCC, khong the tru quy Commit.' }
        });
      }
      const dataEnv = cur.dataEnv === 'live' ? 'live' : 'pilot';
      const priorMark = item.commitDeduction && typeof item.commitDeduction === 'object' ? item.commitDeduction : null;
      const anchorId = priorMark?.commitStatus === 'deducted' && priorMark.anchorId ? priorMark.anchorId : itemId;
      const result = await applyCommitDeductionInTx(tx, env, {
        dataEnv,
        supplierCode: item.supplierCode,
        anchorId,
        qtyRoomNights: computeItemRoomNights(item),
        checkIn: item.checkIn,
        checkOut: item.checkOut,
        selectedFundId,
        confirmationCode: item.supplierCodeRef,
        actor,
        source: 'sales_select'
      });
      const mark = buildCommitDeductionMark(result);
      if (result.commitStatus === 'deducted' || result.commitStatus === 'already_deducted') {
        tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, { commitDeduction: mark, updatedAt: nowIso }, { updateMask: ['commitDeduction', 'updatedAt'] });
        appendOpsAuditInTx(tx, {
          actor,
          action: 'deduct_supplier_commit',
          entityType: 'order_item',
          entityId: itemId,
          dataEnv,
          detail: { orderCode, itemId, commitStatus: result.commitStatus, fundId: result.fundId || '', qtyRoomNights: result.qtyRoomNights || 0 }
        });
      }
      return { target: 'order_item', orderCode, itemId, result, mark };
    }

    // ---- Branch 2: pending-attach thread anchor ----
    const threadName = fsDocName(env, OPS_COLLECTIONS.EMAIL_THREADS, threadDocId);
    const tMap = await tx.batchGet([threadName]);
    const thread = tMap.get(threadName)?.exists ? tMap.get(threadName).data : null;
    if (!thread) throw Object.assign(new Error('THREAD_NOT_FOUND'), { status: 404, code: 'THREAD_NOT_FOUND' });
    const threadStaffBranchByEmail = isBranchScopedManager(actor)
      && !formatCanonicalBranchCode(thread.branchCode || thread.branch || '')
      ? buildStaffBranchByEmailMap(await loadStaffDirectoryForHydration(env, saToken, fetcher))
      : null;
    if (!canActorAccessPendingThread(actor, thread, { staffBranchByEmail: threadStaffBranchByEmail })) {
      throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
    }
    if (thread.pendingAttach !== true || thread.attachedOrderCode) {
      throw Object.assign(new Error('THREAD_NOT_PENDING_ATTACH'), { status: 409, code: 'THREAD_NOT_PENDING_ATTACH' });
    }
    if (!String(thread.confirmedCode || '').trim()) {
      throw Object.assign(new Error('CODE_REQUIRED_FOR_COMMIT_DEDUCT'), { status: 409, code: 'CODE_REQUIRED_FOR_COMMIT_DEDUCT' });
    }
    const dataEnv = thread.dataEnv === 'live' ? 'live' : 'pilot';
    const qty = Math.max(0, Math.floor(Number(thread.roomsCount) || 1)) * Math.max(0, Math.floor(Number(thread.nights) || diffIsoNights(thread.checkIn, thread.checkOut) || 0));
    const result = await applyCommitDeductionInTx(tx, env, {
      dataEnv,
      supplierCode: thread.supplierCode,
      anchorId: threadDocId,
      qtyRoomNights: qty,
      checkIn: thread.checkIn,
      checkOut: thread.checkOut,
      selectedFundId,
      confirmationCode: thread.confirmedCode,
      actor,
      source: 'sales_select'
    });
    const mark = buildCommitDeductionMark(result);
    if (result.commitStatus === 'deducted' || result.commitStatus === 'already_deducted') {
      tx.set(OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, { commitDeduction: mark, updatedAt: nowIso }, { updateMask: ['commitDeduction', 'updatedAt'] });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'deduct_supplier_commit',
        entityType: 'email_thread',
        entityId: threadDocId,
        dataEnv,
        detail: { threadDocId, commitStatus: result.commitStatus, fundId: result.fundId || '', qtyRoomNights: result.qtyRoomNights || 0 }
      });
    }
    return { target: 'pending_thread', threadDocId, result, mark };
  }, { fetcher });

  const status = txOut.result.commitStatus;
  if (status === 'invalid_fund_selection') {
    return jsonResponse({
      ok: false,
      error: 'FUND_NOT_MATCHING',
      commitStatus: status,
      matchingFunds: txOut.result.matchingFunds || []
    }, 400, corsHeaders);
  }
  return jsonResponse({
    ok: true,
    commitStatus: status,
    fundId: txOut.result.fundId || '',
    qtyRoomNights: txOut.result.qtyRoomNights || 0,
    matchingFunds: txOut.mark.matchingFunds,
    commitDeduction: txOut.mark,
    target: txOut.target,
    orderCode: txOut.orderCode || '',
    itemId: txOut.itemId || '',
    threadDocId: txOut.threadDocId || ''
  }, 200, corsHeaders);
}

async function handleAttachPendingThread(env, saToken, actor, body, fetcher, corsHeaders) {
  const threadDocId = cleanOpsDocId(body?.threadDocId || '', 128);
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const requestedItemId = cleanOpsDocId(body?.targetItemId || body?.itemId || '', 96);
  if (!threadDocId || !orderCode) {
    return jsonResponse({ ok: false, error: 'THREAD_AND_ORDER_REQUIRED' }, 400, corsHeaders);
  }
  if (!isValidInternalOrderCode(orderCode)) {
    return jsonResponse({ ok: false, error: 'INVALID_ORDER_CODE' }, 400, corsHeaders);
  }
  const addAsNewService = body?.addAsNewService === true;
  const confirmQtyMismatch = body?.confirmQtyMismatch === true;
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const threadName = fsDocName(env, OPS_COLLECTIONS.EMAIL_THREADS, threadDocId);
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([threadName, orderName]);
    const threadSnap = snapMap.get(threadName);
    if (!threadSnap?.exists || !threadSnap.data) {
      throw Object.assign(new Error('THREAD_NOT_FOUND'), { status: 404, code: 'THREAD_NOT_FOUND' });
    }
    const thread = threadSnap.data;
    const threadStaffBranchByEmail = isBranchScopedManager(actor)
      && !formatCanonicalBranchCode(thread.branchCode || thread.branch || '')
      ? buildStaffBranchByEmailMap(await loadStaffDirectoryForHydration(env, saToken, fetcher))
      : null;
    if (!canActorAccessPendingThread(actor, thread, { staffBranchByEmail: threadStaffBranchByEmail })) {
      throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
    }
    const orderSnap = snapMap.get(orderName);
    if (!orderSnap?.exists || !orderSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...orderSnap.data };

    if (thread.attachedOrderCode) {
      if (String(thread.attachedOrderCode).toUpperCase() === orderCode) {
        return { alreadyAttached: true, order: stripActualPaidForActor(cur, actor), itemId: thread.attachedItemId || '' };
      }
      throw Object.assign(new Error('THREAD_ALREADY_ATTACHED'), {
        status: 409,
        code: 'THREAD_ALREADY_ATTACHED',
        extra: { attachedOrderCode: thread.attachedOrderCode }
      });
    }
    if (thread.pendingAttach !== true) {
      throw Object.assign(new Error('THREAD_NOT_PENDING_ATTACH'), { status: 409, code: 'THREAD_NOT_PENDING_ATTACH' });
    }
    assertActorCanEditAndNotLocked(actor, cur);
    if (cur.status === 'cancelled' || cur.status === 'deleted' || cur.isDeleted === true) {
      throw Object.assign(new Error('ORDER_NOT_OPEN'), { status: 409, code: 'ORDER_NOT_OPEN' });
    }
    const dataEnv = cur.dataEnv === 'live' ? 'live' : 'pilot';
    if ((thread.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) {
      throw Object.assign(new Error('DATA_ENV_MISMATCH'), { status: 409, code: 'DATA_ENV_MISMATCH' });
    }

    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
    const threadSupplier = cleanOpsDocId(thread.supplierCode || '', 40).toUpperCase();
    const isHotel = (it) => String(it.serviceType || 'hotel').toLowerCase() === 'hotel' && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED;

    let target = null;
    if (requestedItemId) {
      target = items.find((it) => it.itemId === requestedItemId) || null;
      if (!target) throw Object.assign(new Error('ITEM_NOT_FOUND'), { status: 404, code: 'ITEM_NOT_FOUND' });
      if (!isHotel(target)) {
        throw Object.assign(new Error('TARGET_NOT_HOTEL_SERVICE'), { status: 400, code: 'TARGET_NOT_HOTEL_SERVICE' });
      }
      const tSup = cleanOpsDocId(target.supplierCode || '', 40).toUpperCase();
      if (threadSupplier && tSup && tSup !== threadSupplier) {
        throw Object.assign(new Error('SUPPLIER_MISMATCH'), {
          status: 409,
          code: 'SUPPLIER_MISMATCH',
          extra: { threadSupplierCode: threadSupplier, itemSupplierCode: tSup }
        });
      }
    } else {
      const candidates = items.filter((it) => isHotel(it) && cleanOpsDocId(it.supplierCode || '', 40).toUpperCase() === threadSupplier);
      if (candidates.length === 1) {
        target = candidates[0];
      } else if (candidates.length > 1) {
        throw Object.assign(new Error('TARGET_ITEM_AMBIGUOUS'), {
          status: 409,
          code: 'TARGET_ITEM_AMBIGUOUS',
          extra: { candidates: candidates.map((it) => ({ itemId: it.itemId, supplierName: it.supplierName || '', checkIn: it.checkIn || '', checkOut: it.checkOut || '' })) }
        });
      } else if (!addAsNewService) {
        throw Object.assign(new Error('NO_MATCHING_HOTEL_SERVICE'), {
          status: 409,
          code: 'NO_MATCHING_HOTEL_SERVICE',
          extra: { canAddAsNewService: true, threadSupplierCode: threadSupplier }
        });
      }
    }

    if (target && target.emailThreadDocId && target.emailThreadDocId !== threadDocId) {
      throw Object.assign(new Error('ITEM_ALREADY_HAS_EMAIL_THREAD'), {
        status: 409,
        code: 'ITEM_ALREADY_HAS_EMAIL_THREAD',
        extra: { itemId: target.itemId, emailThreadDocId: target.emailThreadDocId }
      });
    }

    const threadMark = thread.commitDeduction && typeof thread.commitDeduction === 'object' ? thread.commitDeduction : null;
    const deductedN = threadMark && (threadMark.commitStatus === 'deducted' || threadMark.commitStatus === 'already_deducted')
      ? Math.max(0, Math.round(Number(threadMark.qtyRoomNights) || 0))
      : 0;

    let itemId = '';
    let nextItem = null;
    let isNewService = false;
    if (target) {
      itemId = target.itemId;
      const actualM = computeItemRoomNights(target);
      if (deductedN > 0 && actualM !== deductedN && !confirmQtyMismatch) {
        throw Object.assign(new Error('COMMIT_QTY_MISMATCH'), {
          status: 409,
          code: 'COMMIT_QTY_MISMATCH',
          extra: { expectedRoomNights: deductedN, actualRoomNights: actualM, targetItemId: itemId }
        });
      }
      nextItem = { ...target };
    } else {
      isNewService = true;
      let seq = items.length + 1;
      const existingIds = new Set(items.map((it) => it.itemId));
      while (existingIds.has(`${orderCode}_i${seq}`)) seq += 1;
      itemId = `${orderCode}_i${seq}`;
      const nights = Math.max(1, Math.floor(Number(thread.nights) || diffIsoNights(thread.checkIn, thread.checkOut) || 1));
      const rooms = Math.max(1, Math.floor(Number(thread.roomsCount) || 1));
      nextItem = normalizeItemInput({
        serviceType: 'hotel',
        supplierCode: threadSupplier,
        supplierName: thread.supplierName || '',
        checkIn: thread.checkIn || '',
        checkOut: thread.checkOut || '',
        nights,
        roomsCount: rooms,
        roomLines: [{ roomName: sanitizeOpsText(thread.roomName || 'Hang phong theo email', 120), qty: rooms, nights }],
        itemStatus: OPS_ITEM_STATUSES.WAITING_SUPPLIER
      }, { orderCode, itemId, existing: null, supplierLookup: null, nowIso });
    }

    nextItem.emailThreadDocId = threadDocId;
    nextItem.gmailThreadId = thread.gmailThreadId || nextItem.gmailThreadId || '';
    nextItem.lastSentAt = thread.lastOutboundAt || thread.createdAt || nextItem.lastSentAt || nowIso;
    nextItem.lastSentBy = thread.actualActorLoginEmail || thread.salesEmail || nextItem.lastSentBy || '';
    nextItem.lastSenderMailbox = thread.senderCompanyEmail || nextItem.lastSenderMailbox || '';
    nextItem.lastDeliveryMode = thread.deliveryMode || nextItem.lastDeliveryMode || '';
    nextItem.attachedFromPendingThread = threadDocId;
    nextItem.updatedAt = nowIso;

    const threadCode = sanitizeOpsText(thread.confirmedCode || '', 40).toUpperCase();
    if (threadCode && !String(nextItem.supplierCodeRef || '').trim()) {
      nextItem.supplierCodeRef = threadCode;
      nextItem.supplierCodeSource = 'email_suggested';
      nextItem.codeSource = 'email_suggested';
      if (nextItem.itemStatus !== OPS_ITEM_STATUSES.CANCELLED && nextItem.itemStatus !== OPS_ITEM_STATUSES.COMPLETED) {
        nextItem.itemStatus = OPS_ITEM_STATUSES.CONFIRMED;
      }
    } else if (nextItem.itemStatus === OPS_ITEM_STATUSES.DRAFT_UNSENT || nextItem.itemStatus === OPS_ITEM_STATUSES.SEND_ERROR) {
      nextItem.itemStatus = OPS_ITEM_STATUSES.WAITING_SUPPLIER;
    }
    if (thread.emailCodeSuggestion && typeof thread.emailCodeSuggestion === 'object' && !nextItem.emailCodeSuggestion) {
      nextItem.emailCodeSuggestion = thread.emailCodeSuggestion;
    }
    if (threadMark) {
      nextItem.commitDeduction = {
        ...threadMark,
        anchorId: threadMark.anchorId || threadDocId,
        attachedFromThread: threadDocId,
        ...(deductedN > 0 && isNewService === false && computeItemRoomNights(nextItem) !== deductedN
          ? { qtyMismatchAcknowledged: { expectedRoomNights: deductedN, actualRoomNights: computeItemRoomNights(nextItem) } }
          : {})
      };
    }

    const nextItems = items.slice();
    const idx = items.findIndex((it) => it.itemId === itemId);
    if (idx >= 0) nextItems[idx] = nextItem;
    else nextItems.push(nextItem);

    const { order: computedOrder, items: computedItems } = buildOrderWithSummary({ ...cur, updatedBy: actor.email }, nextItems);
    const savedItem = computedItems.find((it) => it.itemId === itemId) || nextItem;
    tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, savedItem);
    const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: false });

    tx.set(OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, {
      orderCode,
      itemId,
      pendingAttach: false,
      attachedOrderCode: orderCode,
      attachedItemId: itemId,
      attachedAt: nowIso,
      attachedBy: actor.email,
      updatedAt: nowIso
    }, { updateMask: ['orderCode', 'itemId', 'pendingAttach', 'attachedOrderCode', 'attachedItemId', 'attachedAt', 'attachedBy', 'updatedAt'] });

    const watchId = buildGasWatchIndexDocId(dataEnv, threadDocId);
    const watchName = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, watchId);
    const watchMap = await tx.batchGet([watchName]);
    if (watchMap.get(watchName)?.exists) {
      tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, watchId, {
        orderCode,
        itemId,
        pendingAttach: false,
        updatedAt: nowIso
      }, { updateMask: ['orderCode', 'itemId', 'pendingAttach', 'updatedAt'] });
    }

    const autoDiffComment = await appendAutoDiffCommentInTx(tx, env, {
      actor,
      prevOrder: cur,
      nextOrder: finalOrder,
      prevItems: items,
      nextItems: computedItems,
      affectedItemId: itemId,
      actionHint: 'attach_pending_thread',
      changeSource: 'manual',
      nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'attach_pending_thread',
      entityType: 'order_item',
      entityId: itemId,
      dataEnv,
      detail: {
        orderCode,
        itemId,
        threadDocId,
        addedAsNewService: isNewService,
        carriedCode: savedItem.supplierCodeRef || '',
        commitStatus: threadMark?.commitStatus || '',
        autoDiffCommentId: autoDiffComment?.commentId || ''
      }
    });

    return {
      alreadyAttached: false,
      addedAsNewService: isNewService,
      order: stripActualPaidForActor(finalOrder, actor),
      item: savedItem,
      items: computedItems,
      itemId,
      commitDeduction: savedItem.commitDeduction || null
    };
  }, { fetcher });

  return jsonResponse({ ok: true, threadDocId, orderCode, ...txOut }, 200, corsHeaders);
}

async function handleRequestCancel(env, saToken, actor, body, fetcher, corsHeaders) {
  if (actor?.canRequestCancel === false) {
    return assertActorPermissionOr403(
      actor,
      'canRequestCancel',
      corsHeaders,
      'Tài khoản không có quyền gửi yêu cầu hủy booking.'
    );
  }
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const singleItemId = cleanOpsDocId(body?.itemId || '', 96);
  const rawItemIds = Array.isArray(body?.itemIds)
    ? body.itemIds.map((x) => cleanOpsDocId(x, 96)).filter(Boolean)
    : [];
  const requestedItemIds = rawItemIds.length > 0
    ? Array.from(new Set(rawItemIds))
    : (singleItemId ? [singleItemId] : []);
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason || '', 600);
  if (!reason) {
    return jsonResponse({ ok: false, error: 'CANCEL_REASON_REQUIRED', message: 'Vui lòng nhập lý do yêu cầu hủy (#HUY).' }, 400, corsHeaders);
  }
  const roomCount = Math.max(0, Math.floor(Number(body?.roomCount ?? body?.cancelRoomCount ?? 0) || 0));
  const rawDates = body?.dates ?? body?.cancelDates ?? [];
  const cancelDates = (Array.isArray(rawDates) ? rawDates : String(rawDates || '').split(/[,;]/))
    .map((d) => normalizeIsoDate(d))
    .filter(Boolean);
  const supplierEvidenceRef = sanitizeOpsText(body?.supplierEvidenceRef || body?.evidenceRef || '', 240);
  const rawScope = String(body?.cancelScope ?? body?.cancelType ?? '').trim().toLowerCase();
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    assertActorCanEditAndNotLocked(actor, cur);
    if (String(cur.status || '').trim().toLowerCase() === OPS_ITEM_STATUSES.CANCELLED) {
      throw Object.assign(new Error('Đơn hàng đã được hủy trước đó.'), { status: 409, code: 'ALREADY_CANCELLED' });
    }
    if (
      String(cur.cancelRequestStatus || '').trim().toLowerCase() === 'pending_approval'
      || cur.hasPendingCancelRequest === true
    ) {
      throw Object.assign(
        new Error('Đơn hàng này đang có yêu cầu hủy chờ Kế toán duyệt. Vui lòng chờ duyệt hoặc rút yêu cầu cũ trước.'),
        { status: 409, code: 'CANCEL_REQUEST_ALREADY_PENDING' }
      );
    }

    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
    for (const tid of requestedItemIds) {
      if (!items.some((it) => it.itemId === tid)) {
        throw Object.assign(new Error('ITEM_NOT_FOUND'), { status: 404, code: 'ITEM_NOT_FOUND' });
      }
    }

    const isPartialScope = rawScope === 'partial'
      || roomCount > 0
      || cancelDates.length > 0
      || (requestedItemIds.length > 0 && items.length > 0 && requestedItemIds.length < items.length);
    const cancelScope = isPartialScope ? 'partial' : 'full';

    const cancelRequest = {
      requestId: `huy_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      action: 'request_cancel',
      tag: '#HUY',
      cancelScope,
      itemId: requestedItemIds[0] || '',
      itemIds: requestedItemIds,
      roomCount: roomCount > 0 ? roomCount : null,
      dates: cancelDates,
      reason,
      supplierEvidenceRef,
      requestedBy: actor.email,
      requestedByName: actor.name,
      requestedAt: nowIso,
      status: 'pending_approval'
    };

    const targetIdSet = new Set(requestedItemIds);
    const nextItems = items.slice();
    let updatedItem = null;
    for (let i = 0; i < nextItems.length; i++) {
      if (targetIdSet.size > 0 && !targetIdSet.has(nextItems[i].itemId)) continue;
      if (targetIdSet.size === 0) continue;
      const prevItem = nextItems[i];
      // IMPORTANT: NEVER change itemStatus to 'cancelled' or deduct inventory/money/points on request_cancel
      const nextIt = {
        ...prevItem,
        cancelRequested: true,
        cancelRequestStatus: 'pending_approval',
        cancelRequestedAt: nowIso,
        cancelReason: reason,
        supplierEvidenceRef: supplierEvidenceRef || prevItem.supplierEvidenceRef || '',
        cancelHistory: [...(Array.isArray(prevItem.cancelHistory) ? prevItem.cancelHistory : []), cancelRequest],
        updatedAt: nowIso
      };
      nextItems[i] = nextIt;
      if (!updatedItem) updatedItem = nextIt;
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, nextIt.itemId, nextIt);
    }

    const orderCancelHistory = [...(Array.isArray(cur.cancelHistory) ? cur.cancelHistory : []), cancelRequest];
    // Preserve current order.status, money, inventory, and loyalty 100% untouched until Accountant approves cancel
    const nextOrder = {
      ...cur,
      cancelRequestStatus: 'pending_approval',
      cancelPreviousStatus: cur.status || OPS_ITEM_STATUSES.CONFIRMED,
      pendingCancelRequest: cancelRequest,
      cancelHistory: orderCancelHistory,
      hasPendingCancelRequest: true,
      supplierEvidenceRef: supplierEvidenceRef || cur.supplierEvidenceRef || '',
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    writeDeterministicNotificationInTx(tx, {
      dataEnv: finalOrder.dataEnv,
      eventId: cancelRequest.requestId,
      recipientKey: 'accountant',
      eventType: 'cancel_requested_internal',
      targetRole: 'accountant',
      orderCode,
      title: `Yêu cầu hủy đơn · ${orderCode}`,
      message: `${actor.name || actor.email} gửi yêu cầu hủy (${cancelScope === 'partial' ? 'một phần' : 'toàn phần'}): ${reason}`,
      branchCode: finalOrder.branchCode || '',
      actor,
      nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'request_cancel',
      entityType: requestedItemIds.length === 1 ? 'order_item' : 'order',
      entityId: requestedItemIds.length === 1 ? requestedItemIds[0] : orderCode,
      dataEnv: finalOrder.dataEnv,
      detail: {
        orderCode,
        cancelScope,
        itemIds: requestedItemIds,
        roomCount,
        dates: cancelDates,
        supplierEvidenceRef,
        tag: '#HUY',
        reason
      }
    });

    return { order: stripActualPaidForActor(finalOrder, actor), item: updatedItem, items: nextItems, cancelRequest };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleWithdrawCancel(env, saToken, actor, body, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason || 'Rút yêu cầu hủy', 600);
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    const canWithdraw = Boolean(
      canActorEditOrderStrict(actor, { ...cur, isLocked: false })
      || (actor.isManager === true && !isActorCeoRole(actor))
      || actor.isSuperAdmin === true
    );
    if (!canWithdraw) {
      throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
    }
    enforceOrderNotLocked(cur);
    if (String(cur.status || '').trim().toLowerCase() === OPS_ITEM_STATUSES.CANCELLED) {
      throw Object.assign(new Error('Đơn hàng đã được Kế toán duyệt hủy, không thể rút yêu cầu.'), { status: 409, code: 'ALREADY_CANCELLED' });
    }
    const curCancelStatus = String(cur.cancelRequestStatus || '').trim().toLowerCase();
    if (curCancelStatus !== 'pending_approval' && cur.hasPendingCancelRequest !== true) {
      throw Object.assign(new Error('Đơn hàng không có yêu cầu hủy đang chờ duyệt.'), { status: 400, code: 'NO_PENDING_CANCEL_REQUEST' });
    }

    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
    const withdrawRecord = {
      requestId: `huy_wdr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      action: 'withdraw_cancel',
      tag: '#HUY_WITHDRAWN',
      reason,
      withdrawnBy: actor.email,
      withdrawnByName: actor.name || actor.email,
      withdrawnAt: nowIso,
      status: 'withdrawn'
    };

    const nextItems = items.map((it) => {
      if (!it || (it.cancelRequested !== true && String(it.cancelRequestStatus || '').toLowerCase() !== 'pending_approval')) {
        return it;
      }
      const updated = {
        ...it,
        cancelRequested: false,
        cancelRequestStatus: 'withdrawn',
        cancelWithdrawnAt: nowIso,
        cancelWithdrawnBy: actor.email,
        cancelHistory: [...(Array.isArray(it.cancelHistory) ? it.cancelHistory : []), withdrawRecord],
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, updated.itemId, updated);
      return updated;
    });

    const updatedOrderHistory = (Array.isArray(cur.cancelHistory) ? cur.cancelHistory : []).map((h) => {
      if (h && (h.status === 'pending_approval' || h.status === 'pending_confirmation')) {
        return { ...h, status: 'withdrawn', withdrawnBy: actor.email, withdrawnAt: nowIso, withdrawReason: reason };
      }
      return h;
    });
    updatedOrderHistory.push(withdrawRecord);

    const restoredStatus = cur.cancelPreviousStatus || cur.status || OPS_ITEM_STATUSES.CONFIRMED;
    const nextOrder = {
      ...cur,
      status: restoredStatus,
      cancelRequestStatus: 'withdrawn',
      hasPendingCancelRequest: false,
      pendingCancelRequest: null,
      cancelWithdrawnBy: actor.email,
      cancelWithdrawnByName: actor.name || actor.email,
      cancelWithdrawnAt: nowIso,
      cancelHistory: updatedOrderHistory,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'withdraw_cancel',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: finalOrder.dataEnv,
      detail: { orderCode, restoredStatus, reason }
    });

    return { order: stripActualPaidForActor(finalOrder, actor), items: nextItems, withdrawRecord };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleRejectCancel(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canActorConfirmCancel(actor)) {
    if (hasExplicitCmCancelPolicy(actor)) {
      return jsonResponse(
        {
          ok: false,
          error: 'CANCEL_REFUND_FORBIDDEN',
          missingPermission: 'canCancelRefundOrder',
          message: 'Tài khoản không có quyền Hủy / Hoàn hủy đơn (cột CM).'
        },
        403,
        corsHeaders
      );
    }
    return assertActorPermissionOr403(
      actor,
      'canApproveCancel',
      corsHeaders,
      'Chỉ Kế toán có quyền duyệt hủy booking mới được từ chối yêu cầu hủy.'
    );
  }
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason || '', 600);
  if (!reason) {
    return jsonResponse(
      { ok: false, error: 'CANCEL_REJECT_REASON_REQUIRED', message: 'Bắt buộc nhập lý do từ chối yêu cầu hủy booking.' },
      400,
      corsHeaders
    );
  }
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);

    const rejectRecord = {
      requestId: `huy_rej_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      action: 'reject_cancel',
      tag: '#HUY_REJECTED',
      reason,
      rejectedBy: actor.email,
      rejectedByName: actor.name,
      rejectedAt: nowIso,
      status: 'rejected'
    };

    const nextItems = items.map((it) => {
      if (!it || it.cancelRequested !== true) return it;
      const updated = {
        ...it,
        cancelRequested: false,
        cancelRequestStatus: 'rejected',
        cancelRejectReason: reason,
        cancelHistory: [...(Array.isArray(it.cancelHistory) ? it.cancelHistory : []), rejectRecord],
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, updated.itemId, updated);
      return updated;
    });

    const updatedOrderHistory = (Array.isArray(cur.cancelHistory) ? cur.cancelHistory : []).map((h) => {
      if (h && (h.status === 'pending_approval' || h.status === 'pending_confirmation')) {
        return { ...h, status: 'rejected', rejectedBy: actor.email, rejectedAt: nowIso, rejectReason: reason };
      }
      return h;
    });
    updatedOrderHistory.push(rejectRecord);

    // Leave order.status and financials untouched
    const nextOrder = {
      ...cur,
      cancelRequestStatus: 'rejected',
      hasPendingCancelRequest: false,
      pendingCancelRequest: null,
      cancelRejectReason: reason,
      cancelRejectedBy: actor.email,
      cancelRejectedByName: actor.name,
      cancelRejectedAt: nowIso,
      cancelHistory: updatedOrderHistory,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    const salesEmail = normalizeEmail(finalOrder.salesEmail || '');
    if (salesEmail) {
      writeDeterministicNotificationInTx(tx, {
        dataEnv: finalOrder.dataEnv,
        eventId: rejectRecord.requestId,
        recipientKey: salesEmail,
        eventType: 'cancel_rejected',
        targetEmail: salesEmail,
        orderCode,
        title: `Từ chối yêu cầu hủy · ${orderCode}`,
        message: `${actor.name || actor.email} từ chối yêu cầu hủy: ${reason}`,
        branchCode: finalOrder.branchCode || '',
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'reject_cancel',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: finalOrder.dataEnv,
      detail: { orderCode, reason }
    });

    return { order: stripActualPaidForActor(finalOrder, actor), items: nextItems, rejectRecord };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleConfirmCancel(env, saToken, actor, body, fetcher, corsHeaders, nowMs = Date.now()) {
  if (!canActorConfirmCancel(actor)) {
    if (hasExplicitCmCancelPolicy(actor)) {
      return jsonResponse(
        {
          ok: false,
          error: 'CANCEL_REFUND_FORBIDDEN',
          missingPermission: 'canCancelRefundOrder',
          message: 'Tài khoản không có quyền Hủy / Hoàn hủy đơn (cột CM).'
        },
        403,
        corsHeaders
      );
    }
    return assertActorPermissionOr403(
      actor,
      'canApproveCancel',
      corsHeaders,
      'Chỉ Kế toán có quyền duyệt hủy booking hoặc Quản trị cấp cao mới được xác nhận hủy đơn.'
    );
  }
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const singleItemId = cleanOpsDocId(body?.itemId || '', 96);
  const rawItemIds = Array.isArray(body?.itemIds)
    ? body.itemIds.map((x) => cleanOpsDocId(x, 96)).filter(Boolean)
    : [];
  const requestedItemIds = rawItemIds.length > 0
    ? Array.from(new Set(rawItemIds))
    : (singleItemId ? [singleItemId] : []);
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const cancelFeeSupplierVnd = Math.max(
    0,
    Math.round(Number(body?.cancelFeeSupplierVnd ?? body?.supplierCancelFeeVnd ?? body?.cancelFeeVnd ?? body?.cancellationFee ?? 0) || 0)
  );
  const cancelFeeCustomerVnd = Math.max(
    0,
    Math.round(Number(body?.cancelFeeCustomerVnd ?? body?.customerCancelFeeVnd ?? body?.cancelFeeVnd ?? body?.cancellationFee ?? 0) || 0)
  );
  const supplierRoomReleased = body?.supplierRoomReleased === true;
  const inventoryReleaseSource = sanitizeOpsText(
    body?.inventoryReleaseSource || body?.roomReleaseSource || (supplierRoomReleased ? 'supplier_confirmed' : 'none'),
    64
  );
  const cancelRoomCount = Math.max(0, Math.floor(Number(body?.roomCount ?? body?.cancelRoomCount ?? 0) || 0));
  const rawDates = body?.dates ?? body?.cancelDates ?? [];
  const cancelDates = (Array.isArray(rawDates) ? rawDates : String(rawDates || '').split(/[,;]/))
    .map((d) => normalizeIsoDate(d))
    .filter(Boolean);
  const explicitScope = String(body?.cancelScope ?? body?.cancelType ?? '').trim().toLowerCase();
  const refundNote = sanitizeOpsText(body?.refundNote || body?.note || '', 800);
  const reason = sanitizeOpsText(body?.reason || '', 600);
  const effectiveNowMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const nowIso = new Date(effectiveNowMs).toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    enforceOrderNotLocked(cur);

    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
    for (const tid of requestedItemIds) {
      if (!items.some((it) => it.itemId === tid)) {
        throw Object.assign(new Error('ITEM_NOT_FOUND'), { status: 404, code: 'ITEM_NOT_FOUND' });
      }
    }

    const activeItemsBefore = items.filter((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED);
    const targetIdSet = new Set(requestedItemIds);
    const isItemSubsetPartial = requestedItemIds.length > 0
      && items.length > 0
      && activeItemsBefore.some((it) => !targetIdSet.has(it.itemId));
    const isWithinItemPartial = (cancelRoomCount > 0 || cancelDates.length > 0) && !isItemSubsetPartial;
    const isPartialCancel = explicitScope === 'partial' || isItemSubsetPartial || isWithinItemPartial;

    // Collect inventory release per-night metadata
    const perNightRelease = [];
    let releasedNightsTotal = 0;
    const recordNightsFromItem = (it, roomsOverride = null) => {
      const nightsList = cancelDates.length > 0
        ? cancelDates
        : enumerateIsoNightsForRelease(it.checkIn, it.checkOut);
      const qty = roomsOverride !== null
        ? Math.max(1, roomsOverride)
        : Math.max(1, Number(it.totalRooms || it.roomsCount || 1) || 1);
      for (const nDate of nightsList) {
        perNightRelease.push({
          itemId: it.itemId || '',
          supplierCode: it.supplierCode || '',
          date: nDate,
          rooms: qty,
          source: inventoryReleaseSource
        });
        releasedNightsTotal += qty;
      }
    };

    const confirmRecord = {
      requestId: `huy_ok_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      action: 'confirm_cancel',
      tag: '#HUY_CONFIRMED',
      cancelScope: isPartialCancel ? 'partial' : 'full',
      itemId: requestedItemIds[0] || '',
      itemIds: requestedItemIds,
      roomCount: cancelRoomCount > 0 ? cancelRoomCount : null,
      dates: cancelDates,
      reason,
      cancelFeeVnd: cancelFeeCustomerVnd,
      cancelFeeSupplierVnd,
      cancelFeeCustomerVnd,
      supplierRoomReleased,
      inventoryReleaseSource,
      refundNote,
      confirmedBy: actor.email,
      confirmedByName: actor.name,
      confirmedAt: nowIso,
      status: 'approved'
    };

    const nextItems = items.map((it) => {
      const isTargeted = requestedItemIds.length > 0 ? targetIdSet.has(it.itemId) : true;
      if (!isTargeted) return it;

      if (isWithinItemPartial && !isItemSubsetPartial) {
        // Partial cancel within an item (e.g., cancelling some rooms or dates while keeping rest active)
        const origRooms = Math.max(1, Number(it.totalRooms || it.roomsCount || 1) || 1);
        const roomsToCancel = cancelRoomCount > 0 ? Math.min(origRooms - 1, cancelRoomCount) : 0;
        const origNights = Math.max(1, Number(it.nights) || diffIsoNights(it.checkIn, it.checkOut) || 1);
        const nightsToCancel = cancelDates.length > 0 ? Math.min(origNights - 1, cancelDates.length) : 0;
        const remainingRooms = Math.max(1, origRooms - roomsToCancel);
        const remainingNights = Math.max(1, origNights - nightsToCancel);
        recordNightsFromItem(it, roomsToCancel > 0 ? roomsToCancel : origRooms);

        const nextRoomLines = Array.isArray(it.roomLines) && it.roomLines.length > 0
          ? it.roomLines.map((rl, idx) => {
              if (idx !== 0) return rl;
              const rlQty = Math.max(1, Number(rl.qty ?? rl.rooms ?? 1) || 1);
              const nextQty = roomsToCancel > 0 ? Math.max(1, rlQty - roomsToCancel) : rlQty;
              const rlNights = Math.max(1, Number(rl.nights) || origNights);
              const nextNights = nightsToCancel > 0 ? Math.max(1, rlNights - nightsToCancel) : rlNights;
              return { ...rl, qty: nextQty, nights: nextNights };
            })
          : it.roomLines;

        const ratio = (remainingRooms * remainingNights) / Math.max(1, origRooms * origNights);
        const origSell = Number(it.lineSellTotal ?? it.sellTotal ?? it.sellingAmount ?? 0) || 0;
        const nextSell = origSell > 0 ? Math.round(origSell * ratio) : origSell;
        const updated = {
          ...it,
          roomsCount: remainingRooms,
          rooms: remainingRooms,
          nights: remainingNights,
          roomLines: nextRoomLines,
          sellingAmount: nextSell,
          lineSellTotal: nextSell,
          cancelRequested: false,
          cancelRequestStatus: 'approved',
          partialCancelMeta: {
            cancelledRooms: roomsToCancel,
            cancelledDates: cancelDates,
            cancelledNights: nightsToCancel,
            cancelFeeSupplierVnd,
            cancelFeeCustomerVnd,
            supplierRoomReleased,
            approvedAt: nowIso,
            approvedBy: actor.email
          },
          cancelHistory: [...(Array.isArray(it.cancelHistory) ? it.cancelHistory : []), confirmRecord],
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.ORDER_ITEMS, updated.itemId, updated);
        return updated;
      }

      // Full item cancellation (either all items or subset of items)
      recordNightsFromItem(it);
      const prevItemSt = String(it.itemStatus || '').trim().toLowerCase();
      const updated = {
        ...it,
        ...(prevItemSt && prevItemSt !== OPS_ITEM_STATUSES.CANCELLED && !it.previousStatusBeforeCancel
          ? { previousStatusBeforeCancel: prevItemSt }
          : {}),
        itemStatus: OPS_ITEM_STATUSES.CANCELLED,
        cancelRequested: false,
        cancelRequestStatus: 'approved',
        cancelledAt: nowIso,
        cancelledBy: actor.email,
        cancelFeeVnd: cancelFeeCustomerVnd,
        cancelFeeSupplierVnd,
        cancelFeeCustomerVnd,
        supplierCancelFeeVnd: cancelFeeSupplierVnd,
        supplierRoomReleased,
        refundNote,
        cancelHistory: [...(Array.isArray(it.cancelHistory) ? it.cancelHistory : []), confirmRecord],
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, updated.itemId, updated);
      return updated;
    });

    if (items.length === 0 && supplierRoomReleased && (cancelDates.length > 0 || cancelRoomCount > 0)) {
      const qty = Math.max(1, cancelRoomCount || Number(cur.totalRooms || 1) || 1);
      const datesList = cancelDates.length > 0 ? cancelDates : enumerateIsoNightsForRelease(cur.checkIn, cur.checkOut);
      for (const nDate of datesList) {
        perNightRelease.push({ itemId: '', supplierCode: '', date: nDate, rooms: qty, source: inventoryReleaseSource });
        releasedNightsTotal += qty;
      }
    }

    const inventoryReleaseMeta = {
      supplierRoomReleased,
      source: inventoryReleaseSource,
      releasedNights: supplierRoomReleased ? releasedNightsTotal : 0,
      perNight: supplierRoomReleased ? perNightRelease : [],
      recordedAt: nowIso,
      recordedBy: actor.email
    };

    const updatedOrderHistory = (Array.isArray(cur.cancelHistory) ? cur.cancelHistory : []).map((h) => {
      if (h && (h.status === 'pending_approval' || h.status === 'pending_confirmation') && (!requestedItemIds.length || !h.itemId || targetIdSet.has(h.itemId))) {
        return { ...h, status: 'approved', confirmedBy: actor.email, confirmedAt: nowIso };
      }
      return h;
    });
    updatedOrderHistory.push(confirmRecord);
    const hasPendingCancelRequest = updatedOrderHistory.some((h) => h && (h.status === 'pending_approval' || h.status === 'pending_confirmation'));

    // Preserve ALL prior cash receipt / payment history (NEVER auto-transfer or deduct actualReceived/actualPaid!)
    const actualReceived = Math.max(0, Math.round(Number(cur.actualReceived) || 0));
    const actualPaid = Math.max(0, Math.round(Number(cur.actualPaid) || 0));
    const customerRefundPaid = Math.max(0, Math.round(Number(cur.customerRefundPaid) || 0));

    const prevCancelFeeSup = Math.max(0, Math.round(Number(cur.cancelFeeSupplierVnd) || 0));
    const prevCancelFeeCus = Math.max(0, Math.round(Number(cur.cancelFeeCustomerVnd) || 0));
    const totalCancelFeeSupplierVnd = prevCancelFeeSup + cancelFeeSupplierVnd;
    const totalCancelFeeCustomerVnd = prevCancelFeeCus + cancelFeeCustomerVnd;

    const { order: computedOrder, items: computedItems } = buildOrderWithSummary(
      {
        ...cur,
        actualReceived,
        actualPaid,
        customerRefundPaid,
        cancelHistory: updatedOrderHistory,
        hasPendingCancelRequest,
        cancelFeeVnd: totalCancelFeeCustomerVnd,
        refundNote: refundNote || cur.refundNote || '',
        updatedBy: actor.email
      },
      nextItems
    );

    const activeItemsAfterCancel = computedItems.filter((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED);
    const remainingActiveItems = activeItemsAfterCancel.length;
    const anyRemainingActive = remainingActiveItems > 0;
    const wasAlreadyCancelled = String(cur.status || '').trim().toLowerCase() === OPS_ITEM_STATUSES.CANCELLED;
    let effectivePartial = !wasAlreadyCancelled && isPartialCancel && (computedItems.length === 0 || anyRemainingActive);

    // For partial cancel, calculate active non-cancelled receivable/net/nights cleanly
    let activeReceivable = 0;
    let activeNet = 0;
    let activeRoomNights = 0;
    if (effectivePartial) {
      const normItemsForMetrics = computedItems.map((it) => ({
        ...it,
        lineSellTotal: it.lineSellTotal ?? it.sellTotal ?? it.totalSell ?? it.sellingAmount ?? it.amount ?? 0,
        rooms: it.rooms ?? it.totalRooms ?? it.roomsCount ?? 1
      }));
      const activeItemsOnly = normItemsForMetrics.filter((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED);
      const anyItemHasSell = activeItemsOnly.some((it) => Number(it.lineSellTotal || 0) > 0);
      const activeMetrics = computeActiveOrderMetricsForReporting(
        { ...computedOrder, status: 'partially_cancelled' },
        normItemsForMetrics
      );

      if (body?.activeTotalReceivable !== undefined) {
        activeReceivable = Math.max(0, Math.round(Number(body.activeTotalReceivable) || 0));
      } else if (body?.cancelledReceivableVnd !== undefined) {
        activeReceivable = Math.max(0, Math.round(Number(cur.totalReceivable || 0)) - Math.max(0, Math.round(Number(body.cancelledReceivableVnd) || 0)));
      } else if (anyItemHasSell) {
        activeReceivable = Math.max(0, Math.round(activeMetrics.receivable));
      } else {
        const origNights = Math.max(0, Number(cur.totalRoomNights || 0));
        const nextNights = Math.max(0, Number(computedOrder.totalRoomNights || 0));
        activeReceivable = (origNights > 0 && nextNights < origNights)
          ? Math.round((Number(cur.totalReceivable || 0) * nextNights) / origNights)
          : Math.max(0, Math.round(Number(cur.totalReceivable || 0)));
      }
      // Active NET strictly excludes supplierCancelFeeVnd of cancelled items (tracked separately in cancelFeeSupplierVnd)
      activeNet = activeItemsOnly.reduce((s, it) => s + Math.max(0, Math.round(Number(it.itemNetTotal || 0))), 0);
      if (computedItems.length === 0) {
        activeNet = body?.activeTotalNet !== undefined
          ? Math.max(0, Math.round(Number(body.activeTotalNet) || 0))
          : Math.max(0, Math.round(Number(cur.totalNet || 0)) - Math.max(0, Math.round(Number(body?.cancelledNetVnd || 0))));
      }
      activeRoomNights = computedItems.length > 0
        ? Math.max(0, Number(computedOrder.totalRoomNights || activeMetrics.nights || 0))
        : Math.max(0, Number(cur.totalRoomNights || 0) - releasedNightsTotal);

      // v6.10.9 (T26-M02): Quick orders (computedItems.length === 0) cancelled in 2 consecutive steps
      // promote to full cancel once activeReceivable <= 0 or remaining room nights are exhausted.
      const quickOrderExhausted = computedItems.length === 0 && (
        activeReceivable <= 0
        || (Number(cur.totalRoomNights || 0) > 0 && releasedNightsTotal > 0 && activeRoomNights <= 0)
      );
      if (quickOrderExhausted) {
        effectivePartial = false;
        activeReceivable = 0;
        activeNet = 0;
        activeRoomNights = 0;
        confirmRecord.cancelScope = 'full';
      }

      computedOrder.originalTotalReceivable = cur.originalTotalReceivable ?? Math.max(0, Math.round(Number(cur.totalReceivable) || 0));
      computedOrder.originalTotalNet = cur.originalTotalNet ?? Math.max(0, Math.round(Number(cur.totalNet) || 0));
      computedOrder.originalRoomNights = cur.originalRoomNights ?? Math.max(0, Number(cur.totalRoomNights || 0));
      computedOrder.totalReceivable = activeReceivable;
      computedOrder.totalNet = activeNet;
      computedOrder.totalPayable = activeNet;
      computedOrder.orderProfit = computedOrder.hasCompleteNet ? (activeReceivable - activeNet) : null;
      computedOrder.totalRoomNights = activeRoomNights;
      computedOrder.remainingReceivable = Math.max(0, activeReceivable - Math.max(0, actualReceived - customerRefundPaid));
    }

    const finalStatus = effectivePartial ? 'partially_cancelled' : OPS_ITEM_STATUSES.CANCELLED;
    const isFullOrderCancel = finalStatus === OPS_ITEM_STATUSES.CANCELLED || !effectivePartial;
    const activeReceivableAfterCancel = effectivePartial
      ? Math.max(0, Math.round(Number(activeReceivable) || 0))
      : 0;
    const isEffectivelyFullCancel = Boolean(
      isFullOrderCancel
      || (computedItems.length > 0 && remainingActiveItems === 0)
      || activeReceivableAfterCancel <= 0
    );
    const remainingEligibleServiceTypes = isEffectivelyFullCancel
      ? []
      : (computedItems.length > 0
        ? activeItemsAfterCancel
            .map((it) => String(it?.serviceType || 'hotel').trim().toLowerCase())
            .filter(Boolean)
        : [String(
            cur.serviceType
            || cur.primaryServiceType
            || (cur.orderType === OPS_ORDER_TYPES.LANDTOUR
              ? 'landtour'
              : (cur.orderType === OPS_ORDER_TYPES.RETAIL_SERVICE ? 'other' : 'hotel'))
          ).trim().toLowerCase()]);

    // Compute customerRefundRequired = Math.max(0, actualReceived - cancelFeeCustomerVnd) for full cancel,
    // or excess over (activeReceivable + cancelFeeCustomerVnd) for partial cancel
    const customerRefundRequired = body?.customerRefundRequired !== undefined
      ? Math.max(0, Math.round(Number(body.customerRefundRequired) || 0))
      : (effectivePartial
        ? Math.max(0, actualReceived - activeReceivable - totalCancelFeeCustomerVnd)
        : Math.max(0, actualReceived - totalCancelFeeCustomerVnd));
    const customerRefundRemaining = Math.max(0, customerRefundRequired - customerRefundPaid);
    const refundTaskStatus = customerRefundRequired > 0 ? 'pending_disbursement' : 'not_required';
    const refundTask = customerRefundRequired > 0
      ? {
          taskId: `ref_${orderCode}_${Date.now()}`,
          orderCode,
          status: 'pending_disbursement',
          amountVnd: customerRefundRequired,
          remainingVnd: customerRefundRemaining,
          cancelFeeCustomerVnd: totalCancelFeeCustomerVnd,
          cancelFeeSupplierVnd: totalCancelFeeSupplierVnd,
          actualReceivedSnapshot: actualReceived,
          actualPaidSnapshot: actualPaid,
          autoTransferred: false,
          note: refundNote || reason,
          createdAt: nowIso,
          createdBy: actor.email
        }
      : null;

    if (!wasAlreadyCancelled && finalStatus === OPS_ITEM_STATUSES.CANCELLED && !cur.previousStatusBeforeCancel) {
      computedOrder.previousStatusBeforeCancel = String(cur.status || '').trim().toLowerCase() || 'pending';
    }
    computedOrder.status = finalStatus;
    computedOrder.cancelRequestStatus = 'approved';
    computedOrder.pendingCancelRequest = null;
    computedOrder.hasPendingCancelRequest = hasPendingCancelRequest;
    computedOrder.cancelFeeSupplierVnd = totalCancelFeeSupplierVnd;
    computedOrder.cancelFeeCustomerVnd = totalCancelFeeCustomerVnd;
    computedOrder.supplierRoomReleased = supplierRoomReleased;
    computedOrder.inventoryReleaseMeta = inventoryReleaseMeta;
    computedOrder.actualReceived = actualReceived;
    computedOrder.actualPaid = actualPaid;
    computedOrder.customerRefundPaid = customerRefundPaid;
    computedOrder.customerRefundRequired = customerRefundRequired;
    computedOrder.customerRefundRemaining = customerRefundRemaining;
    computedOrder.refundTaskStatus = refundTaskStatus;
    computedOrder.refundTask = refundTask;
    computedOrder.hasPendingRefund = customerRefundRemaining > 0;
    computedOrder.cancelledAt = nowIso;
    computedOrder.cancelledBy = actor.email;

    // v6.10.9 (T26-M02): Atomically transition attached CTV voucher to PENDING_REFUND_REVIEW
    // inside the same Firestore transaction (100% idempotent on repeat cancel calls).
    const hasAttachedCtvVoucher = Boolean(
      String(
        computedOrder.ctvVoucherCode
        || computedOrder.appliedVoucherCode
        || computedOrder.voucherCode
        || computedOrder.appliedOffer?.voucherCode
        || computedOrder.loyaltyVoucherCode
        || ''
      ).trim()
    );
    const voucherRefundTransition = hasAttachedCtvVoucher
      ? await transitionOrderVoucherToPendingRefundInTx(tx, env, {
          orderDoc: computedOrder,
          isEffectivelyFullCancel,
          activeReceivableAfterCancel,
          remainingEligibleServiceTypes,
          actor,
          reason: reason || refundNote || '',
          dataEnv: computedOrder.dataEnv || cur.dataEnv || 'live',
          nowMs: effectiveNowMs,
          nowIso
        })
      : { hasVoucher: false, transitioned: false, voucherCode: '', nextStatus: '' };

    if (voucherRefundTransition?.transitioned === true) {
      computedOrder.voucherRefundReviewStatus = 'PENDING_REFUND_REVIEW';
      computedOrder.ctvVoucherStatus = 'PENDING_REFUND_REVIEW';
      computedOrder.voucherRefundReviewAt = nowIso;
      computedOrder.voucherRefundReviewCode = voucherRefundTransition.voucherCode || '';
      computedOrder.voucherRefundCancelScope = voucherRefundTransition.cancelScope || '';
    } else if (voucherRefundTransition?.alreadyPendingReview === true) {
      computedOrder.voucherRefundReviewStatus = 'PENDING_REFUND_REVIEW';
      computedOrder.ctvVoucherStatus = 'PENDING_REFUND_REVIEW';
    }

    // v6.11.9 ([6.2]): Atomically transition attached Supplier Vouchers ONLY on items newly
    // transitioning into CANCELLED in this transaction — NEVER touch vouchers from previously
    // cancelled items that may already have been restored & re-attached to another order!
    const prevCancelledItemIdSet = new Set(
      (Array.isArray(items) ? items : [])
        .filter((it) => it && it.itemStatus === OPS_ITEM_STATUSES.CANCELLED)
        .map((it) => it.itemId)
    );
    const cancelledItemsForSupplierVouchers = nextItems.filter((it) => (
      it
      && it.itemStatus === OPS_ITEM_STATUSES.CANCELLED
      && !prevCancelledItemIdSet.has(it.itemId)
      && (requestedItemIds.length === 0 || targetIdSet.has(it.itemId))
    ));
    const supplierVoucherCancelTransition = await transitionSupplierVouchersOnOrderCancelInTx(tx, env, {
      orderCode,
      cancelledItems: cancelledItemsForSupplierVouchers,
      actor,
      reason: reason || refundNote || '',
      nowIso
    });
    if (supplierVoucherCancelTransition?.hasSupplierVouchers && supplierVoucherCancelTransition.transitionedKeys.length > 0) {
      computedOrder.supplierVoucherRefundReviewStatus = supplierVoucherCancelTransition.status;
      computedOrder.supplierVoucherRefundReviewLabel = supplierVoucherCancelTransition.statusLabel;
      computedOrder.supplierVoucherCancelledKeys = supplierVoucherCancelTransition.transitionedKeys;
    }

    // v6.11.68 (Item 9): Sync ops_invoice_requests/VAT-<orderCode> when order is confirmed cancelled
    if (finalStatus === OPS_ITEM_STATUSES.CANCELLED) {
      const vatDocId = buildVatDocId(orderCode);
      const vatDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, vatDocId);
      const vatSnapMap = await tx.batchGet([vatDocName]);
      const vatSnap = vatSnapMap.get(vatDocName);
      if (vatSnap?.exists && vatSnap.data) {
        const curVat = vatSnap.data;
        const curVatStatus = String(curVat.status || '').trim().toLowerCase();
        if (curVatStatus !== 'issued') {
          tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, vatDocId, {
            ...curVat,
            status: 'cancelled_order',
            vatStatus: 'cancelled_order',
            orderCancelled: true,
            orderStatus: 'cancelled',
            canIssueNewVat: false,
            canEditBySales: false,
            cancelledAt: nowIso,
            cancelledBy: actor.email,
            updatedBy: actor.email,
            updatedAt: nowIso
          });
          computedOrder.invoiceStatus = 'cancelled_order';
          computedOrder.vatStatus = 'cancelled_order';
        } else {
          tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, vatDocId, {
            ...curVat,
            orderCancelledAfterIssue: true,
            orderCancelled: true,
            orderStatus: 'cancelled',
            orderCancelledAt: nowIso,
            updatedBy: actor.email,
            updatedAt: nowIso
          });
          writeDeterministicNotificationInTx(tx, {
            dataEnv: computedOrder.dataEnv || cur.dataEnv || 'live',
            eventId: `${confirmRecord.requestId}_vat_cancelled_after_issue`,
            recipientKey: 'accountant_tax',
            eventType: 'vat_order_cancelled_after_issue',
            targetRole: 'accountant_tax',
            orderCode,
            title: `Đơn đã hủy sau khi xuất HĐ · ${orderCode}`,
            message: `Đơn ${orderCode} đã xuất hóa đơn VAT${curVat.invoiceNumber ? ` (${curVat.invoiceNumber})` : ''} vừa được xác nhận hủy. Vui lòng kiểm tra xử lý hóa đơn điều chỉnh/thay thế theo quy định.`,
            branchCode: computedOrder.branchCode || cur.branchCode || '',
            actor,
            nowIso
          });
        }
      }
    }

    const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: false });

    const autoDiffComment = await appendAutoDiffCommentInTx(tx, env, {
      actor,
      prevOrder: cur,
      nextOrder: finalOrder,
      prevItems: items,
      nextItems: computedItems,
      affectedItemId: requestedItemIds[0] || '',
      actionHint: 'confirm_cancel',
      changeSource: 'manual',
      nowIso
    });

    const salesEmail = normalizeEmail(finalOrder.salesEmail || '');
    if (salesEmail) {
      writeDeterministicNotificationInTx(tx, {
        dataEnv: finalOrder.dataEnv,
        eventId: confirmRecord.requestId,
        recipientKey: salesEmail,
        eventType: 'cancel_approved',
        targetEmail: salesEmail,
        orderCode,
        title: `Đã duyệt hủy đơn · ${orderCode}`,
        message: `Kế toán đã duyệt hủy (${effectivePartial ? 'một phần' : 'toàn phần'}). Hoàn khách chờ chi: ${formatVndOps(customerRefundRequired)}.`,
        branchCode: finalOrder.branchCode || '',
        actor,
        nowIso
      });
    }
    if (customerRefundRequired > 0) {
      writeDeterministicNotificationInTx(tx, {
        dataEnv: finalOrder.dataEnv,
        eventId: `${confirmRecord.requestId}_refund`,
        recipientKey: 'payment_accountant',
        eventType: 'refund_task_created',
        targetRole: 'payment_accountant',
        orderCode,
        title: `Chờ chi hoàn khách · ${orderCode}`,
        message: `Đơn ${orderCode} cần chi hoàn khách ${formatVndOps(customerRefundRequired)} (đã thu ${formatVndOps(actualReceived)}, phí hủy khách ${formatVndOps(totalCancelFeeCustomerVnd)}).`,
        branchCode: finalOrder.branchCode || '',
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'confirm_cancel',
      entityType: requestedItemIds.length === 1 ? 'order_item' : 'order',
      entityId: requestedItemIds.length === 1 ? requestedItemIds[0] : orderCode,
      dataEnv: finalOrder.dataEnv,
      detail: {
        orderCode,
        cancelScope: effectivePartial ? 'partial' : 'full',
        itemIds: requestedItemIds,
        cancelFeeSupplierVnd,
        cancelFeeCustomerVnd,
        supplierRoomReleased,
        releasedNights: inventoryReleaseMeta.releasedNights,
        customerRefundRequired,
        refundTaskStatus,
        refundNote,
        orderStatus: finalOrder.status,
        voucherRefundReviewStatus: finalOrder.voucherRefundReviewStatus || '',
        voucherRefundTransitioned: Boolean(voucherRefundTransition?.transitioned),
        supplierVoucherRefundReviewStatus: finalOrder.supplierVoucherRefundReviewStatus || '',
        supplierVoucherCancelledKeys: supplierVoucherCancelTransition?.transitionedKeys || [],
        autoDiffCommentId: autoDiffComment?.commentId || ''
      }
    });

    return {
      order: stripActualPaidForActor(finalOrder, actor),
      items: computedItems,
      refundTask,
      inventoryReleaseMeta,
      voucherRefundTransition,
      supplierVoucherCancelTransition,
      autoDiffComment
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

function canActorUncancelOrder(actor) {
  if (!actor || typeof actor !== 'object' || isPilotPersonaReadOnly(actor)) return false;
  if (hasExplicitCmCancelPolicy(actor)) {
    // v6.11.95 (Col CM): Strict server-side guard — NEVER bypassed by isSuperAdmin when col_CM === false
    return hasStrictCmCancelGrant(actor);
  }
  if (actor.isSuperAdmin === true) return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (role === 'founder' || role === 'super_admin') return true;
  if (isActorCeoRole(actor)) return false;
  if (isActorTaxAccountantRole(actor) || isActorPaymentAccountantRole(actor)) return false;
  if (actor.isOperator === true && actor.isGeneralAccountant !== true) return false;
  const sub = resolveAccountingSubrole(actor);
  if (actor.isGeneralAccountant === true || sub === ACCOUNTING_SUBROLES.GENERAL || role === 'accountant_general') {
    return true;
  }
  if (
    actor.isStrictAccountant === true
    && (actor.canApproveCancel === true || actor.permissions?.canApproveCancel === true)
  ) {
    return true;
  }
  return false;
}

function isActiveCustomerRefundVoucherForUncancel(v = {}) {
  if (!v || typeof v !== 'object') return false;
  const st = String(v.status || '').trim().toLowerCase();
  if (['cancelled', 'canceled', 'voided', 'deleted', 'rejected', 'draft'].includes(st)) return false;
  const vt = String(v.voucherType || v.type || '').trim().toUpperCase();
  const dir = String(v.direction || '').trim().toUpperCase();
  const isOutOrRefund = vt === 'PC' || vt === 'REFUND' || dir === 'OUT' || v.isCustomerRefund === true;
  if (!isOutOrRefund) return false;
  const hay = foldVi([
    v.businessCategory,
    v.category30,
    v.category,
    v.voucherCategory,
    v.subType,
    v.type,
    v.reason,
    v.description
  ].join(' '));
  return Boolean(
    v.isCustomerRefund === true
    || vt === 'REFUND'
    || hay.includes('customer_refund')
    || hay.includes('hoan_tien_khach')
    || hay.includes('hoan tien khach')
    || hay.includes('hoan khach')
    || hay.includes('refund')
  );
}

/**
 * M35.15: Uncancel a cancelled order (Founder / KTTH ONLY).
 * 5 Hard-Blocks:
 *   1) 403 UNCANCEL_ORDER_FORBIDDEN (not Founder / KTTH)
 *   2) 409 ORDER_NOT_CANCELLED (status !== 'cancelled' or isDeleted)
 *   3) 409 ORDER_LOCKED_UNLOCK_FIRST (isLocked === true)
 *   4) 409 PERIOD_CLOSED_UNCANCEL_FORBIDDEN (ops_commission_closures locked/closed for order month)
 *   5) 409 UNCANCEL_BLOCKED_REFUND_DISBURSED (active customer refund PC voucher or customerRefundPaid > 0)
 * 3 Soft-Warnings (requires acknowledgeWarnings: true + reason >= 5 chars when present):
 *   (a) Commit / Allotment / room released
 *   (b) Existing PT/PC vouchers or VAT request
 *   (c) Supplier/CTV voucher refund review
 * STRICT ZERO SIDE EFFECTS: NEVER mutates vouchers/money, NEVER credits/reverses loyalty points, NEVER sends emails.
 */
async function handleUncancelOrder(env, saToken, actor, body, fetcher, corsHeaders, nowMs = Date.now()) {
  if (!canActorUncancelOrder(actor)) {
    if (hasExplicitCmCancelPolicy(actor)) {
      return jsonResponse(
        {
          ok: false,
          error: 'CANCEL_REFUND_FORBIDDEN',
          missingPermission: 'canCancelRefundOrder',
          message: 'Tài khoản không có quyền Hủy / Hoàn hủy đơn (cột CM).'
        },
        403,
        corsHeaders
      );
    }
    return jsonResponse(
      {
        ok: false,
        error: 'UNCANCEL_ORDER_FORBIDDEN',
        message: 'Chỉ Founder hoặc Kế toán tổng hợp mới có quyền hoàn hủy đơn hàng.'
      },
      403,
      corsHeaders
    );
  }
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const orderSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher);
  if (!orderSnap || !orderSnap.data) {
    return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404, corsHeaders);
  }
  const preOrder = { orderCode, ...orderSnap.data };
  const preStatus = String(preOrder.status || '').trim().toLowerCase();
  if (preOrder.isDeleted === true || preStatus === 'deleted' || preStatus !== OPS_ITEM_STATUSES.CANCELLED) {
    return jsonResponse(
      {
        ok: false,
        error: 'ORDER_NOT_CANCELLED',
        message: 'Chỉ có thể hoàn hủy đơn hàng đang ở trạng thái Đã hủy.'
      },
      409,
      corsHeaders
    );
  }
  if (preOrder.isLocked === true) {
    return jsonResponse(
      {
        ok: false,
        error: 'ORDER_LOCKED_UNLOCK_FIRST',
        message: 'Đơn hàng đang bị khóa. Vui lòng Mở khóa đơn trước khi hoàn hủy.'
      },
      409,
      corsHeaders
    );
  }

  const orderDataEnv = preOrder.dataEnv === 'live' ? 'live' : 'pilot';
  const refDateStr = String(
    preOrder.checkOut
    || preOrder.checkIn
    || preOrder.bookedDate
    || preOrder.bookingDate
    || preOrder.createdDateVn
    || preOrder.createdAt
    || ''
  ).trim();
  const refYm = /^\d{4}-\d{2}/.test(refDateStr) ? refDateStr.slice(0, 7) : '';

  const [vouchersRes, vatRes, closureSnapEnv, closureSnapPlain, closuresQueryRes] = await Promise.all([
    fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.VOUCHERS_CASH,
      { fieldPath: 'orderCode', op: 'EQUAL', value: orderCode, limit: 200, fallbackToBounded: true, maxFallbackDocs: 300 },
      fetcher
    ).catch(() => ({ docs: [] })),
    fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.INVOICE_REQUESTS,
      { fieldPath: 'orderCode', op: 'EQUAL', value: orderCode, limit: 20, fallbackToBounded: true, maxFallbackDocs: 100 },
      fetcher
    ).catch(() => ({ docs: [] })),
    refYm ? fsGetDoc(env, saToken, OPS_COLLECTIONS.COMMISSION_CLOSURES, `${orderDataEnv}__${refYm}`, fetcher).catch(() => null) : Promise.resolve(null),
    refYm ? fsGetDoc(env, saToken, OPS_COLLECTIONS.COMMISSION_CLOSURES, refYm, fetcher).catch(() => null) : Promise.resolve(null),
    refYm
      ? fsRunQuery(
          env,
          saToken,
          OPS_COLLECTIONS.COMMISSION_CLOSURES,
          { fieldPath: 'periodYm', op: 'EQUAL', value: refYm, limit: 20, fallbackToBounded: true, maxFallbackDocs: 100 },
          fetcher
        ).catch(() => ({ docs: [] }))
      : Promise.resolve({ docs: [] })
  ]);

  const closureCandidates = [];
  if (closureSnapEnv?.data) closureCandidates.push({ id: `${orderDataEnv}__${refYm}`, ...closureSnapEnv.data });
  if (closureSnapPlain?.data) closureCandidates.push({ id: refYm, ...closureSnapPlain.data });
  for (const row of (closuresQueryRes?.docs || [])) {
    if (row?.data) closureCandidates.push({ id: row.id || '', ...row.data });
  }
  const closedClosure = closureCandidates.find((cd) => {
    const cEnv = cd.dataEnv === 'live' ? 'live' : (cd.dataEnv === 'pilot' ? 'pilot' : orderDataEnv);
    if (cEnv !== orderDataEnv) return false;
    const cYm = String(cd.periodYm || cd.month || cd.ym || '').slice(0, 7);
    if (refYm && cYm && cYm !== refYm) return false;
    const st = String(cd.status || '').trim().toLowerCase();
    return Boolean(cd.isLocked === true || ['locked', 'closed', 'finalized', 'paid', 'approved'].includes(st));
  });
  if (closedClosure) {
    return jsonResponse(
      {
        ok: false,
        error: 'PERIOD_CLOSED_UNCANCEL_FORBIDDEN',
        message: `Kỳ kế toán/hoa hồng tháng ${refYm} đã chốt khóa — không được phép hoàn hủy đơn hàng này.`,
        periodYm: refYm,
        closureId: closedClosure.closureId || closedClosure.id || ''
      },
      409,
      corsHeaders
    );
  }

  const orderVouchers = (vouchersRes?.docs || [])
    .map((r) => ({ voucherId: r.id || '', ...(r.data || {}) }))
    .filter((v) => {
      const vEnv = v.dataEnv === 'live' ? 'live' : (v.dataEnv === 'pilot' ? 'pilot' : orderDataEnv);
      if (vEnv !== orderDataEnv) return false;
      const st = String(v.status || '').trim().toLowerCase();
      return !['cancelled', 'canceled', 'voided', 'deleted', 'rejected'].includes(st);
    });

  const activeRefundVouchers = orderVouchers.filter((v) => isActiveCustomerRefundVoucherForUncancel(v));
  const customerRefundPaid = Math.max(0, Math.round(Number(preOrder.customerRefundPaid) || 0));
  if (activeRefundVouchers.length > 0 || customerRefundPaid > 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'UNCANCEL_BLOCKED_REFUND_DISBURSED',
        aliasError: 'ACTIVE_REFUND_VOUCHER_EXISTS',
        message: 'Đơn hàng đã có phiếu chi hoàn tiền khách đang hiệu lực. Kế toán bắt buộc xử lý/hủy chứng từ hoàn tiền trước khi hoàn hủy đơn.',
        customerRefundPaid,
        refundVouchers: activeRefundVouchers.map((v) => ({
          voucherId: v.voucherId || '',
          voucherNo: v.voucherNo || v.voucherId || '',
          amount: Math.max(0, Math.round(Number(v.amount ?? v.amountVnd) || 0)),
          status: v.status || ''
        }))
      },
      409,
      corsHeaders
    );
  }

  const activeReceipts = orderVouchers.filter((v) => {
    const vt = String(v.voucherType || v.type || '').trim().toUpperCase();
    const dir = String(v.direction || '').trim().toUpperCase();
    return vt === 'PT' || vt === 'RECEIPT' || dir === 'IN';
  });
  const activePayments = orderVouchers.filter((v) => {
    const vt = String(v.voucherType || v.type || '').trim().toUpperCase();
    const dir = String(v.direction || '').trim().toUpperCase();
    return (vt === 'PC' || vt === 'PAYMENT' || dir === 'OUT') && !isActiveCustomerRefundVoucherForUncancel(v);
  });
  const activeVatDocs = (vatRes?.docs || [])
    .map((r) => ({ requestId: r.id || '', ...(r.data || {}) }))
    .filter((d) => {
      const vEnv = d.dataEnv === 'live' ? 'live' : (d.dataEnv === 'pilot' ? 'pilot' : orderDataEnv);
      if (vEnv !== orderDataEnv) return false;
      const st = String(d.status || d.vatStatus || '').trim().toLowerCase();
      return !['rejected', 'withdrawn', 'cancelled', 'canceled', 'voided', 'deleted'].includes(st);
    });
  const hasVatRequest = Boolean(
    activeVatDocs.length > 0
    || preOrder.needsInvoice === true
    || (preOrder.vatStatus && !['none', 'unrequested', 'rejected', 'withdrawn', 'cancelled'].includes(String(preOrder.vatStatus).toLowerCase()))
  );

  const voucherAudit = {
    activeReceiptsCount: activeReceipts.length,
    activePaymentsCount: activePayments.length,
    activeRefundCount: 0,
    totalReceiptVnd: activeReceipts.reduce((s, v) => s + Math.max(0, Math.round(Number(v.amount ?? v.amountVnd) || 0)), 0),
    totalPaymentVnd: activePayments.reduce((s, v) => s + Math.max(0, Math.round(Number(v.amount ?? v.amountVnd) || 0)), 0),
    voucherNos: orderVouchers.map((v) => v.voucherNo || v.voucherId).filter(Boolean),
    hasVatRequest,
    actualReceived: Math.max(0, Math.round(Number(preOrder.actualReceived) || 0)),
    actualPaid: Math.max(0, Math.round(Number(preOrder.actualPaid) || 0))
  };

  const warnings = [];
  const hasRoomOrCommitSignal = Boolean(
    preOrder.supplierRoomReleased === true
    || preOrder.allotmentReleased === true
    || preOrder.inventoryReleaseMeta?.supplierRoomReleased === true
    || Boolean(String(preOrder.allotmentTag || '').trim())
    || preOrder.commitDeducted === true
    || preOrder.hasCommitDeduction === true
    || Boolean(preOrder.commitDeductionId)
  );
  if (hasRoomOrCommitSignal) {
    warnings.push({
      code: 'CHECK_ROOM_AND_COMMIT_FUND',
      severity: 'warning',
      message: 'Đơn thuộc quỹ phòng Commit/Allotment hoặc từng nhả phòng khi hủy — vui lòng kiểm tra lại quỹ phòng thực tế với NCC.'
    });
  }
  if (
    voucherAudit.activeReceiptsCount > 0
    || voucherAudit.activePaymentsCount > 0
    || voucherAudit.actualReceived > 0
    || voucherAudit.actualPaid > 0
    || hasVatRequest
  ) {
    warnings.push({
      code: 'CHECK_EXISTING_VOUCHERS_AND_VAT',
      severity: 'warning',
      message: 'Đơn có chứng từ thu/chi hoặc yêu cầu hóa đơn VAT hiện hữu — hệ thống KHÔNG tự đảo tiền, vui lòng tự rà soát chứng từ & VAT.'
    });
  }
  const hasAttachedVoucherReview = Boolean(
    preOrder.supplierVoucherRefundReviewStatus
    || (Array.isArray(preOrder.supplierVoucherCancelledKeys) && preOrder.supplierVoucherCancelledKeys.length > 0)
    || preOrder.voucherRefundReviewStatus
    || String(preOrder.ctvVoucherStatus || '').toUpperCase() === 'PENDING_REFUND_REVIEW'
  );
  if (hasAttachedVoucherReview) {
    warnings.push({
      code: 'CHECK_ATTACHED_VOUCHERS',
      severity: 'warning',
      message: 'Đơn có Voucher NCC/CTV từng chuyển trạng thái hủy/chờ hoàn — vui lòng kiểm tra lại hiệu lực voucher thủ công.'
    });
  }

  const acknowledgeWarnings = Boolean(body?.acknowledgeWarnings === true || body?.confirmWarnings === true);
  const reason = sanitizeOpsText(body?.reason ?? body?.note ?? '', 600);

  if (warnings.length > 0 && !acknowledgeWarnings) {
    return jsonResponse(
      {
        ok: false,
        requiresConfirmation: true,
        orderCode,
        warnings,
        voucherAudit,
        message: 'Vui lòng xác nhận kiểm tra lại quỹ phòng và chứng từ trước khi hoàn hủy. Hệ thống KHÔNG tự đảo tiền, KHÔNG tự cộng điểm, KHÔNG tự gửi lại email.'
      },
      200,
      corsHeaders
    );
  }
  if (warnings.length > 0 && acknowledgeWarnings && reason.length < 5) {
    return jsonResponse(
      {
        ok: false,
        error: 'UNCANCEL_REASON_TOO_SHORT',
        message: 'Vui lòng nhập lý do hoàn hủy tối thiểu 5 ký tự.'
      },
      400,
      corsHeaders
    );
  }

  const effectiveNowMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const nowIso = new Date(effectiveNowMs).toISOString();
  const validPrevStatuses = new Set([
    'draft_unsent',
    'pending',
    'waiting_supplier',
    'confirmed',
    'completed',
    'partially_cancelled',
    'send_error'
  ]);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    const curSt = String(cur.status || '').trim().toLowerCase();
    if (cur.isDeleted === true || curSt === 'deleted' || curSt !== OPS_ITEM_STATUSES.CANCELLED) {
      throw Object.assign(new Error('Chỉ có thể hoàn hủy đơn đang ở trạng thái Đã hủy.'), {
        status: 409,
        code: 'ORDER_NOT_CANCELLED'
      });
    }
    if (cur.isLocked === true) {
      throw Object.assign(new Error('Đơn hàng đang bị khóa. Vui lòng Mở khóa đơn trước khi hoàn hủy.'), {
        status: 409,
        code: 'ORDER_LOCKED_UNLOCK_FIRST'
      });
    }

    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
    const restoredItems = items.map((it) => {
      if (!it || String(it.itemStatus || '').trim().toLowerCase() !== OPS_ITEM_STATUSES.CANCELLED) return it;
      const prevItSt = String(it.previousStatusBeforeCancel || '').trim().toLowerCase();
      const nextItSt = validPrevStatuses.has(prevItSt)
        ? prevItSt
        : (String(it.supplierCodeRef || '').trim() || it.supplierCodeConfirmed === true
          ? OPS_ITEM_STATUSES.CONFIRMED
          : OPS_ITEM_STATUSES.WAITING_SUPPLIER);
      const updatedIt = {
        ...it,
        itemStatus: nextItSt,
        cancelRequested: false,
        cancelRequestStatus: '',
        uncancelledAt: nowIso,
        uncancelledBy: actor.email,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, updatedIt.itemId, updatedIt);
      return updatedIt;
    });

    const rawPrevOrderSt = String(cur.previousStatusBeforeCancel || cur.statusBeforeCancel || '').trim().toLowerCase();
    const restoredStatus = validPrevStatuses.has(rawPrevOrderSt)
      ? rawPrevOrderSt
      : (hasAnySupplierConfirmCode(cur, restoredItems) ? OPS_ITEM_STATUSES.CONFIRMED : 'pending');

    const uncancelRecord = {
      requestId: `hoanhuy_${effectiveNowMs}_${Math.random().toString(36).slice(2, 6)}`,
      action: 'uncancel_order',
      tag: '#HOAN_HUY',
      reason,
      restoredFromStatus: 'cancelled',
      restoredToStatus: restoredStatus,
      warningsAcknowledged: warnings.map((w) => w.code),
      uncancelledBy: actor.email,
      uncancelledByName: actor.name,
      uncancelledAt: nowIso
    };
    const nextCancelHistory = [...(Array.isArray(cur.cancelHistory) ? cur.cancelHistory : []), uncancelRecord];

    // STRICT ZERO SIDE EFFECTS: preserve actualReceived, actualPaid, customerRefundPaid, loyaltySyncState, loyaltyCycle untouched!
    const nextOrder = {
      ...cur,
      orderCode,
      status: restoredStatus,
      cancelRequestStatus: '',
      hasPendingCancelRequest: false,
      pendingCancelRequest: null,
      cancelHistory: nextCancelHistory,
      uncancelledAt: nowIso,
      uncancelledBy: actor.email,
      uncancelledByName: actor.name,
      uncancelReason: reason,
      uncancelAudit: {
        uncancelledAt: nowIso,
        uncancelledBy: actor.email,
        uncancelledByName: actor.name,
        reason,
        restoredFromStatus: 'cancelled',
        restoredToStatus: restoredStatus,
        warningsAcknowledged: warnings.map((w) => w.code),
        voucherAudit
      },
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'uncancel_order',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: finalOrder.dataEnv === 'live' ? 'live' : 'pilot',
      detail: {
        orderCode,
        restoredFromStatus: 'cancelled',
        restoredToStatus: restoredStatus,
        reason,
        warningsAcknowledged: warnings.map((w) => w.code),
        voucherAudit,
        sideEffects: {
          vouchersMutated: false,
          loyaltyMutated: false,
          emailSent: false
        }
      }
    });

    return {
      orderCode,
      previousStatus: 'cancelled',
      restoredStatus,
      warnings,
      voucherAudit,
      sideEffects: {
        vouchersMutated: false,
        loyaltyMutated: false,
        emailSent: false
      },
      order: sanitizeOrderForActor(finalOrder, actor),
      items: restoredItems
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleLockOrder(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canActorLockOrder(actor)) {
    return assertActorPermissionOr403(
      actor,
      'canLockOrder',
      corsHeaders,
      'Chỉ Kế toán có quyền khóa đơn hoặc Quản trị cấp cao mới được khóa đơn hàng.'
    );
  }
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason ?? body?.note ?? '', 600);
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    if (cur.isDeleted === true || cur.status === 'deleted') {
      throw Object.assign(new Error('ORDER_ALREADY_DELETED'), { status: 409, code: 'ORDER_ALREADY_DELETED' });
    }

    // Decoupled 100%: locking MUST NEVER overwrite commissionStatus!
    const preservedCommissionStatus = cur.commissionStatus !== undefined ? cur.commissionStatus : 'pending';
    const nextOrder = {
      ...cur,
      isLocked: true,
      lockedBy: actor.email,
      lockedByName: actor.name,
      lockedAt: nowIso,
      lockNote: reason,
      commissionStatus: preservedCommissionStatus,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'lock_order',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: finalOrder.dataEnv,
      detail: {
        orderCode,
        reason,
        preservedCommissionStatus
      }
    });

    return {
      order: stripActualPaidForActor(finalOrder, actor),
      lockCommissionCombo: computeLockCommissionCombo(finalOrder)
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}


async function handleUnlockOrderInOrders(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canActorLockOrder(actor)) {
    return assertActorPermissionOr403(
      actor,
      'canLockOrder',
      corsHeaders,
      'Chỉ Kế toán có quyền khóa/mở khóa hoặc Quản trị cấp cao mới được mở khóa đơn hàng.'
    );
  }
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason ?? body?.note ?? '', 600);
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    if (cur.isLocked !== true) {
      throw Object.assign(new Error('Đơn hàng hiện không ở trạng thái khóa.'), { status: 409, code: 'ORDER_NOT_LOCKED' });
    }

    // Decoupled 100%: unlocking MUST NEVER overwrite commissionStatus!
    const preservedCommissionStatus = cur.commissionStatus !== undefined ? cur.commissionStatus : 'pending';
    const unlockHistory = Array.isArray(cur.unlockHistory) ? [...cur.unlockHistory] : [];
    unlockHistory.push({
      unlockedBy: actor.email,
      unlockedByName: actor.name,
      unlockedAt: nowIso,
      reason,
      previousLockedBy: cur.lockedBy || '',
      previousLockedAt: cur.lockedAt || ''
    });

    const nextOrder = {
      ...cur,
      isLocked: false,
      unlockedBy: actor.email,
      unlockedByName: actor.name,
      unlockedAt: nowIso,
      lastUnlockReason: reason,
      unlockHistory,
      commissionStatus: preservedCommissionStatus,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'unlock_order',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: finalOrder.dataEnv,
      detail: {
        orderCode,
        reason,
        preservedCommissionStatus
      }
    });

    return {
      order: stripActualPaidForActor(finalOrder, actor),
      lockCommissionCombo: computeLockCommissionCombo(finalOrder)
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

/**
 * v6.10.7 (T25-M07) & v6.10.9 (T26-M05): Freeze CTV tier & loyalty policy version snapshot at order creation/confirmation time
 * using date-effective VN schedule (resolveEffectiveLoyaltyTiersByDate) with fail-safe try/catch so order creation never fails.
 */
async function resolveOrderLoyaltySnapshotInTx(tx, env, {
  dataEnv = 'live',
  ctvUid = '',
  sourceChannel = '',
  sourceCtvRequestId = '',
  bookingDate = '',
  createdAt = '',
  nowMs = Date.now()
} = {}) {
  const explicitChannel = String(sourceChannel || '').trim().toLowerCase();
  const effectiveChannel = explicitChannel || (sourceCtvRequestId ? 'web' : 'outside_web');
  try {
    const envTag = dataEnv === 'pilot' ? 'pilot' : 'live';
    const cleanUid = cleanOpsDocId(ctvUid || '', 128);
    const opsCfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'loyalty_config');
    const portalCfgName = fsDocName(env, 'portal_loyalty_config', 'default');
    const rewardDocId = (cleanUid && !cleanUid.startsWith('ctv_code_'))
      ? buildPilotIsolatedDocId(cleanUid, envTag)
      : '';
    const rewardDocName = rewardDocId ? fsDocName(env, 'portal_ctv_rewards', rewardDocId) : '';

    const readNames = [opsCfgName, portalCfgName];
    if (rewardDocName) readNames.push(rewardDocName);
    const snapMap = await tx.batchGet(readNames);

    const portalCfg = snapMap.get(portalCfgName)?.data || {};
    const opsCfg = snapMap.get(opsCfgName)?.data || {};
    const loyaltyCfg = { ...portalCfg, ...opsCfg };
    const effectiveSchedule = resolveEffectiveLoyaltyTiersByDate(loyaltyCfg, nowMs);
    const tiers = Array.isArray(effectiveSchedule?.activeTiers) && effectiveSchedule.activeTiers.length
      ? effectiveSchedule.activeTiers
      : (Array.isArray(loyaltyCfg.tiers) && loyaltyCfg.tiers.length ? loyaltyCfg.tiers : DEFAULT_TIERS);
    const rewardData = rewardDocName ? (snapMap.get(rewardDocName)?.data || {}) : {};
    const recognizedFloor = String(rewardData.recognizedMinTierKey || rewardData.tierKey || '').trim().toUpperCase();
    const tier = resolveTierForPointsV6813(Number(rewardData.tierPoints) || 0, tiers, {
      recognizedMinTierKey: recognizedFloor
    });

    const effectiveBookingDate = bookingDate || effectiveSchedule?.todayVnIso || createdAt;
    const rateInfo = resolveCtvPointRateForOrder({
      order: {
        sourceChannel: effectiveChannel,
        sourceCtvRequestId,
        bookingDate: effectiveBookingDate,
        createdAt,
        loyaltyTierSnapshot: tier.key
      },
      config: loyaltyCfg,
      sourceChannel: effectiveChannel,
      nowMs
    });

    return {
      sourceChannel: rateInfo.sourceChannel,
      loyaltyTierSnapshot: tier.key,
      loyaltyTierScheduleSnapshot: effectiveSchedule?.activeSchedule || 'POLICY_2027',
      loyaltyTierPointsPerRoomNightSnapshot: rateInfo.tierRatePerNight,
      loyaltyPointsPerRoomNightSnapshot: rateInfo.usableRatePerNight,
      loyaltyPolicyVersion: rateInfo.policyVersion
    };
  } catch {
    const fallbackRate = resolveCtvPointRateForOrder({
      order: {
        sourceChannel: effectiveChannel,
        sourceCtvRequestId,
        bookingDate: bookingDate || createdAt,
        createdAt,
        loyaltyTierSnapshot: 'SILVER'
      },
      config: {},
      sourceChannel: effectiveChannel,
      nowMs
    });
    return {
      sourceChannel: fallbackRate.sourceChannel,
      loyaltyTierSnapshot: 'SILVER',
      loyaltyTierScheduleSnapshot: 'FALLBACK_SAFE',
      loyaltyTierPointsPerRoomNightSnapshot: fallbackRate.tierRatePerNight,
      loyaltyPointsPerRoomNightSnapshot: fallbackRate.usableRatePerNight,
      loyaltyPolicyVersion: fallbackRate.policyVersion
    };
  }
}

/**
 * v6.10.7 (T25-M07): 1. lock_order_ctv_loyalty (Founder & NV005 Lan Anh ONLY; reason required; zero financial mutation)
 */
async function handleLockOrderCtvLoyalty(env, saToken, actor, body, fetcher, corsHeaders, nowMs) {
  const preGuard = assertOrderLoyaltyLocker(actor, corsHeaders, { dataEnv: body?.dataEnv });
  if (preGuard) return preGuard;
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason ?? '', 600);
  if (!reason) {
    return jsonResponse(
      { ok: false, error: 'REASON_REQUIRED', message: 'Vui lòng nhập lý do khóa tích điểm CTV cho đơn hàng.' },
      400,
      corsHeaders
    );
  }
  const nowIso = new Date(nowMs).toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    if (cur.isDeleted === true || cur.status === 'deleted') {
      throw Object.assign(new Error('ORDER_ALREADY_DELETED'), { status: 409, code: 'ORDER_ALREADY_DELETED' });
    }
    const envTag = cur.dataEnv === 'pilot' ? 'pilot' : 'live';
    const orderEnvGuard = assertOrderLoyaltyLocker(actor, corsHeaders, { dataEnv: envTag });
    if (orderEnvGuard) {
      throw Object.assign(new Error('ORDER_LOYALTY_LOCK_FORBIDDEN'), { status: 403, code: 'ORDER_LOYALTY_LOCK_FORBIDDEN' });
    }

    const prevState = cur.loyaltySyncState || OPS_LOYALTY_STATES.NONE;
    const isAlreadyFinalized = prevState === OPS_LOYALTY_STATES.CREDITED || prevState === OPS_LOYALTY_STATES.REVOKED;
    const nextLoyaltyState = isAlreadyFinalized ? prevState : OPS_LOYALTY_STATES.LOCKED_NO_POINTS;

    // Cancel any queued pending checkout loyalty item so auto-mature after check-out can NEVER credit it
    let cancelledPendingPoints = 0;
    const canonicalKey = cur.canonicalLoyaltyKey || buildCanonicalLoyaltyKey(cur.sourceCtvRequestId || '', orderCode);
    const pendIndexId = cleanOpsDocId(`loyalty_pending__${envTag}__${canonicalKey}`, 128);
    const pendName = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, pendIndexId);
    const cleanUid = cleanOpsDocId(cur.ctvUid || '', 128);
    const rewardDocId = (cleanUid && !cleanUid.startsWith('ctv_code_')) ? buildPilotIsolatedDocId(cleanUid, envTag) : '';
    const rewardName = rewardDocId ? fsDocName(env, 'portal_ctv_rewards', rewardDocId) : '';
    const extraNames = [pendName];
    if (rewardName) extraNames.push(rewardName);
    const extraSnap = await tx.batchGet(extraNames);
    const pendSnap = extraSnap.get(pendName);
    if (pendSnap?.exists && pendSnap.data?.status === 'PENDING_CHECKOUT') {
      cancelledPendingPoints = Math.max(0, Number(pendSnap.data.pendingPoints) || 0);
      tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, pendIndexId, {
        ...pendSnap.data,
        status: 'CANCELLED_LOCKED_NO_POINTS',
        lockedReason: reason,
        lockedBy: actor.email,
        lockedAt: nowIso,
        updatedAt: nowIso
      });
      if (rewardName && cancelledPendingPoints > 0) {
        const rwData = extraSnap.get(rewardName)?.data || {};
        tx.set('portal_ctv_rewards', rewardDocId, {
          ...rwData,
          uid: rwData.uid || cleanUid,
          ctvUid: cleanUid,
          dataEnv: envTag,
          pendingPoints: Math.max(0, (Number(rwData.pendingPoints) || 0) - cancelledPendingPoints),
          updatedAt: nowIso
        });
      }
    }

    // STRICT: NEVER mutate financial totals, vouchers, receipts, or commissionStatus!
    const nextOrder = {
      ...cur,
      ctvLoyaltyLocked: true,
      ctvLoyaltyLockReason: reason,
      ctvLoyaltyLockedBy: actor.email,
      ctvLoyaltyLockedByName: actor.name || '',
      ctvLoyaltyLockedAt: nowIso,
      loyaltyPreviousSyncState: prevState,
      loyaltySyncState: nextLoyaltyState,
      ...(isAlreadyFinalized ? {} : { loyaltyAwaitCheckout: false, loyaltyPendingPoints: 0 }),
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'lock_order_ctv_loyalty',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: envTag,
      detail: {
        orderCode,
        reason,
        prevLoyaltySyncState: prevState,
        nextLoyaltySyncState: nextLoyaltyState,
        cancelledPendingPoints
      }
    });

    return {
      orderCode,
      ctvLoyaltyLocked: true,
      loyaltySyncState: nextLoyaltyState,
      cancelledPendingPoints,
      order: stripActualPaidForActor(finalOrder, actor)
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

/**
 * v6.10.7 (T25-M07): 2. unlock_order_ctv_loyalty (Founder & NV005 Lan Anh ONLY; idempotent auto-credit if checked-out & 100% paid)
 */
async function handleUnlockOrderCtvLoyalty(env, saToken, actor, body, fetcher, corsHeaders, nowMs) {
  const preGuard = assertOrderLoyaltyLocker(actor, corsHeaders, { dataEnv: body?.dataEnv });
  if (preGuard) return preGuard;
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason ?? body?.note ?? '', 600);
  const nowIso = new Date(nowMs).toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const opsCfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'loyalty_config');
    const portalCfgName = fsDocName(env, 'portal_loyalty_config', 'default');
    const snapMap = await tx.batchGet([orderName, opsCfgName, portalCfgName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    if (cur.isDeleted === true || cur.status === 'deleted') {
      throw Object.assign(new Error('ORDER_ALREADY_DELETED'), { status: 409, code: 'ORDER_ALREADY_DELETED' });
    }
    const envTag = cur.dataEnv === 'pilot' ? 'pilot' : 'live';
    const orderEnvGuard = assertOrderLoyaltyLocker(actor, corsHeaders, { dataEnv: envTag });
    if (orderEnvGuard) {
      throw Object.assign(new Error('ORDER_LOYALTY_LOCK_FORBIDDEN'), { status: 403, code: 'ORDER_LOYALTY_LOCK_FORBIDDEN' });
    }

    const loyaltyCfg = {
      ...(snapMap.get(portalCfgName)?.data || {}),
      ...(snapMap.get(opsCfgName)?.data || {})
    };
    const tiers = Array.isArray(loyaltyCfg.tiers) && loyaltyCfg.tiers.length ? loyaltyCfg.tiers : DEFAULT_TIERS;
    const prevState = cur.loyaltySyncState || OPS_LOYALTY_STATES.NONE;
    const cleanUid = cleanOpsDocId(cur.ctvUid || '', 128);
    const nights = Math.max(0, Math.floor(Number(cur.totalRoomNights ?? cur.verifiedRoomNights) || 0));
    const isOrderActive = cur.status !== 'cancelled' && cur.status !== 'deleted' && cur.isDeleted !== true;
    const isEligibleNow = Boolean(
      isOrderActive
      && cleanUid
      && !cleanUid.startsWith('ctv_code_')
      && nights > 0
      && prevState !== OPS_LOYALTY_STATES.CREDITED
      && prevState !== OPS_LOYALTY_STATES.REVOKED
      && isOrderCheckedOutVn(cur.checkOut, nowMs)
      && isOrderPaidEnoughAfterVoucher(cur)
    );

    let autoCredited = false;
    let creditedPoints = 0;
    let creditedTierPoints = 0;
    let nextState = prevState === OPS_LOYALTY_STATES.LOCKED_NO_POINTS
      ? OPS_LOYALTY_STATES.NONE
      : prevState;
    const creditFields = {};

    if (isEligibleNow) {
      const rateInfo = resolveCtvPointRateForOrder({ order: cur, config: loyaltyCfg, nowMs });
      const creditRes = await creditCtvLoyaltyBatchForSingleCtvInTx(tx, env, {
        ctvUid: cleanUid,
        orders: [{
          orderCode,
          sourceCtvRequestId: cur.sourceCtvRequestId || '',
          loyaltyCycle: Math.max(1, Math.floor(Number(cur.loyaltyCycle) || 1)),
          roomNights: nights,
          usablePointsPerRoomNight: rateInfo.usableRatePerNight,
          tierPointsPerRoomNight: rateInfo.tierRatePerNight,
          sourceChannel: rateInfo.sourceChannel,
          ctvShortCode: cur.ctvShortCode || ''
        }],
        pointsPerRoomNight: rateInfo.usableRatePerNight,
        tiers,
        actorEmail: actor.email,
        dataEnv: envTag,
        allowPilotIsolated: true
      });
      if (creditRes.credited.length > 0) {
        autoCredited = true;
        creditedPoints = creditRes.credited[0].pointsAwarded;
        creditedTierPoints = creditRes.credited[0].tierPointsAwarded;
        nextState = OPS_LOYALTY_STATES.CREDITED;
        creditFields.creditedRoomNights = nights;
        creditFields.loyaltyCreditedPoints = creditedPoints;
        creditFields.loyaltyCreditedTierPoints = creditedTierPoints;
        creditFields.loyaltyPointsPerRoomNightSnapshot = rateInfo.usableRatePerNight;
        creditFields.loyaltyTierPointsPerRoomNightSnapshot = rateInfo.tierRatePerNight;
        creditFields.loyaltyPolicyVersion = rateInfo.policyVersion;
        creditFields.loyaltyTierSnapshot = cur.loyaltyTierSnapshot || rateInfo.tierKey || 'SILVER';
        creditFields.loyaltyLastEntryId = creditRes.credited[0].entryId;
        creditFields.loyaltyCreditedAt = nowIso;
      } else if (creditRes.skipped.includes(orderCode)) {
        nextState = OPS_LOYALTY_STATES.CREDITED;
      }
    }

    const nextOrder = {
      ...cur,
      ctvLoyaltyLocked: false,
      ctvLoyaltyUnlockReason: reason,
      ctvLoyaltyUnlockedBy: actor.email,
      ctvLoyaltyUnlockedByName: actor.name || '',
      ctvLoyaltyUnlockedAt: nowIso,
      loyaltySyncState: nextState,
      ...creditFields,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'unlock_order_ctv_loyalty',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: envTag,
      detail: {
        orderCode,
        reason,
        prevLoyaltySyncState: prevState,
        nextLoyaltySyncState: nextState,
        autoCredited,
        creditedPoints,
        creditedTierPoints
      }
    });

    return {
      orderCode,
      ctvLoyaltyLocked: false,
      loyaltySyncState: nextState,
      autoCredited,
      creditedPoints,
      creditedTierPoints,
      order: stripActualPaidForActor(finalOrder, actor)
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

/**
 * v6.10.7 (T25-M07): 3. revoke_order_ctv_loyalty (Founder & NV005 Lan Anh ONLY; reason required;
 * append-only REVOKE_BY_ADMIN; zero debt; queues LOYALTY_REVOKE_INSUFFICIENT_POINTS for Founder on shortfall; zero financial mutation)
 */
async function handleRevokeOrderCtvLoyalty(env, saToken, actor, body, fetcher, corsHeaders, nowMs) {
  const preGuard = assertOrderLoyaltyLocker(actor, corsHeaders, { dataEnv: body?.dataEnv });
  if (preGuard) return preGuard;
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason ?? '', 600);
  if (!reason) {
    return jsonResponse(
      { ok: false, error: 'REASON_REQUIRED', message: 'Vui lòng nhập lý do thu hồi điểm CTV cho đơn hàng.' },
      400,
      corsHeaders
    );
  }
  const nowIso = new Date(nowMs).toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const opsCfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'loyalty_config');
    const portalCfgName = fsDocName(env, 'portal_loyalty_config', 'default');
    const snapMap = await tx.batchGet([orderName, opsCfgName, portalCfgName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    if (cur.isDeleted === true || cur.status === 'deleted') {
      throw Object.assign(new Error('ORDER_ALREADY_DELETED'), { status: 409, code: 'ORDER_ALREADY_DELETED' });
    }
    const envTag = cur.dataEnv === 'pilot' ? 'pilot' : 'live';
    const orderEnvGuard = assertOrderLoyaltyLocker(actor, corsHeaders, { dataEnv: envTag });
    if (orderEnvGuard) {
      throw Object.assign(new Error('ORDER_LOYALTY_LOCK_FORBIDDEN'), { status: 403, code: 'ORDER_LOYALTY_LOCK_FORBIDDEN' });
    }

    if (cur.loyaltySyncState === OPS_LOYALTY_STATES.REVOKED) {
      return {
        idempotent: true,
        alreadyRevoked: true,
        orderCode,
        loyaltySyncState: OPS_LOYALTY_STATES.REVOKED,
        ctvLoyaltyLocked: true,
        revId: cur.ctvLoyaltyRevokeEntryId || '',
        shortfallPoints: Number(cur.ctvLoyaltyRevokeShortfallPoints || 0),
        reviewQueueId: cur.ctvLoyaltyRevokeReviewQueueId || '',
        order: stripActualPaidForActor(cur, actor)
      };
    }

    const cleanUid = cleanOpsDocId(cur.ctvUid || '', 128);
    const wasCredited = cur.loyaltySyncState === OPS_LOYALTY_STATES.CREDITED
      || Number(cur.loyaltyCreditedPoints) > 0
      || Number(cur.creditedRoomNights) > 0;
    if (!wasCredited || !cleanUid || cleanUid.startsWith('ctv_code_')) {
      throw Object.assign(
        new Error('Đơn hàng chưa được cộng điểm CTV nên không thể thu hồi.'),
        { status: 409, code: 'ORDER_LOYALTY_NOT_CREDITED' }
      );
    }

    const loyaltyCfg = {
      ...(snapMap.get(portalCfgName)?.data || {}),
      ...(snapMap.get(opsCfgName)?.data || {})
    };
    const tiers = Array.isArray(loyaltyCfg.tiers) && loyaltyCfg.tiers.length ? loyaltyCfg.tiers : DEFAULT_TIERS;
    const creditedNights = Math.max(0, Math.floor(Number(cur.creditedRoomNights || cur.totalRoomNights) || 0));

    let creditLedgerDoc = null;
    if (cur.loyaltyLastEntryId) {
      const ledName = fsDocName(env, 'portal_loyalty_ledger', cleanOpsDocId(cur.loyaltyLastEntryId, 128));
      creditLedgerDoc = (await tx.batchGet([ledName])).get(ledName)?.data || null;
    }

    const revCalc = resolveOrderReversalPoints({
      order: cur,
      ledgerDoc: creditLedgerDoc,
      config: loyaltyCfg,
      creditedNights
    });
    const usablePointsToRevoke = Math.max(0, Math.round(Number(revCalc.pointsToReverse) || 0));
    let tierPointsToRevoke = usablePointsToRevoke;
    if (Number(cur.loyaltyCreditedTierPoints) > 0) {
      tierPointsToRevoke = Math.round(Number(cur.loyaltyCreditedTierPoints));
    } else if (Math.abs(Number(creditLedgerDoc?.tierPointsDelta || 0)) > 0) {
      tierPointsToRevoke = Math.round(Math.abs(Number(creditLedgerDoc.tierPointsDelta)));
    } else if (creditedNights > 0 && Number(cur.loyaltyTierPointsPerRoomNightSnapshot) > 0) {
      tierPointsToRevoke = Math.round(creditedNights * Number(cur.loyaltyTierPointsPerRoomNightSnapshot));
    }

    const revokeRes = await revokeOrderLoyaltyNoDebtInTx(tx, env, {
      ctvUid: cleanUid,
      orderCode,
      sourceCtvRequestId: cur.sourceCtvRequestId || '',
      loyaltyCycle: Math.max(1, Math.floor(Number(cur.loyaltyCycle) || 1)),
      roomNights: creditedNights,
      usablePointsToRevoke,
      tierPointsToRevoke,
      tiers,
      reason,
      actorEmail: actor.email,
      dataEnv: envTag,
      allowPilotIsolated: true
    });

    // STRICT: NEVER mutate financial totals, receipts, vouchers, or commissionStatus!
    const nextOrder = {
      ...cur,
      loyaltySyncState: OPS_LOYALTY_STATES.REVOKED,
      ctvLoyaltyLocked: true,
      ctvLoyaltyLockReason: reason,
      ctvLoyaltyLockedBy: actor.email,
      ctvLoyaltyLockedByName: actor.name || '',
      ctvLoyaltyLockedAt: nowIso,
      ctvLoyaltyRevoked: true,
      ctvLoyaltyRevokeReason: reason,
      ctvLoyaltyRevokedBy: actor.email,
      ctvLoyaltyRevokedByName: actor.name || '',
      ctvLoyaltyRevokedAt: nowIso,
      ctvLoyaltyRevokeEntryId: revokeRes.revId || '',
      ctvLoyaltyRevokeShortfallPoints: revokeRes.shortfallPoints || 0,
      ctvLoyaltyRevokeReviewQueueId: revokeRes.reviewQueueId || '',
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'revoke_order_ctv_loyalty',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: envTag,
      detail: {
        orderCode,
        reason,
        ctvUid: cleanUid,
        revId: revokeRes.revId,
        usablePointsToRevoke,
        tierPointsToRevoke,
        actualDeductedUsable: revokeRes.actualDeductedUsable,
        shortfallPoints: revokeRes.shortfallPoints,
        pointDebt: revokeRes.pointDebt,
        reviewQueueId: revokeRes.reviewQueueId || ''
      }
    });

    return {
      idempotent: Boolean(revokeRes.alreadyRevoked),
      alreadyRevoked: Boolean(revokeRes.alreadyRevoked),
      orderCode,
      loyaltySyncState: OPS_LOYALTY_STATES.REVOKED,
      ctvLoyaltyLocked: true,
      revId: revokeRes.revId,
      usablePointsToRevoke,
      tierPointsToRevoke,
      usablePointsAfter: revokeRes.usablePoints,
      tierPointsAfter: revokeRes.tierPoints,
      pointDebt: revokeRes.pointDebt,
      actualDeductedUsable: revokeRes.actualDeductedUsable,
      shortfallPoints: revokeRes.shortfallPoints || 0,
      reviewQueueId: revokeRes.reviewQueueId || '',
      order: stripActualPaidForActor(finalOrder, actor)
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

const OVERDUE_CTV_REQUEST_MS = 30 * 60_000;

function buildConvertLockDocId(dataEnv, requestId) {
  const envKey = dataEnv === 'live' ? 'live' : 'pilot';
  return cleanOpsDocId(`conv_lock__${envKey}__${cleanOpsDocId(requestId, 90)}`, 120);
}

function buildPilotReplyOverlayDocId(requestId) {
  return cleanOpsDocId(`req_reply__pilot__${cleanOpsDocId(requestId, 96)}`, 120);
}

function computeRequestLifecycleAndOverdue(rec = {}, nowMs = Date.now()) {
  const isSupport = rec.requestKind === 'SUPPORT_FEEDBACK' || rec.category === CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK;
  const stRaw = String(rec.status || '').trim();
  const stUpper = stRaw.toUpperCase();
  const linkedCode = String(rec.linkedOrderCode || rec.linkedOpsOrderCode || '').trim();
  const claimedBy = normalizeEmail(rec.claimedBySalesEmail || rec.claimedByEmail || rec.linkedOpsBy || '');
  const assignedBy = normalizeEmail(rec.assignedSalesEmail || rec.assignedOwnerEmail || rec.salesEmail || '');
  const publicReplies = Array.isArray(rec.publicReplies) ? rec.publicReplies : [];
  const hasInquiryResult = Boolean(String(rec.inquiryResult || '').trim() || String(rec.inquiryRespondedAt || '').trim());
  const isDoneStatus = rec.markedDone === true
    || stRaw === 'Đã hủy'
    || stRaw === 'Hoàn thành'
    || stRaw === 'Đã xử lý'
    || stRaw === 'Đã kiểm phòng'
    || stRaw === 'Đã tạo đơn'
    || stRaw === 'Đã tạo booking'
    || stUpper === 'DONE'
    || stUpper === 'RESOLVED'
    || stUpper === 'CLOSED'
    || stUpper === 'CANCELLED';

  const isDone = isSupport
    ? isDoneStatus
    : Boolean(isDoneStatus || (rec.requestKind === 'ROOM_INQUIRY' && hasInquiryResult) || linkedCode);

  const isInProgress = !isDone && Boolean(
    claimedBy
    || publicReplies.length > 0
    || stRaw === 'Đang xử lý'
    || stUpper === 'IN_PROGRESS'
    || stUpper === 'PROCESSING'
    || String(rec.lastRespondedAt || '').trim()
  );

  const lifecycleStatus = isDone ? 'done' : (isInProgress ? 'in_progress' : 'pending');
  const isPending = lifecycleStatus === 'pending';
  // T31-3 (v6.11.41): Tab "Cần xử lý" (actionable) CHỈ gồm yêu cầu chưa ai nhận (pending: !isDone && !isInProgress && !claimedBy)
  const isActionable = lifecycleStatus === 'pending';
  const isUnassigned = !assignedBy && !claimedBy;

  const createdAtMs = Date.parse(String(rec.createdAt || ''));
  const elapsedMs = Number.isFinite(createdAtMs) ? (nowMs - createdAtMs) : NaN;
  const isOverdue30m = Boolean(isPending && Number.isFinite(elapsedMs) && elapsedMs >= OVERDUE_CTV_REQUEST_MS);
  const overdueMinutes = isOverdue30m ? Math.floor(elapsedMs / 60_000) : 0;

  return {
    lifecycleStatus,
    isPending,
    isInProgress,
    isDone,
    isActionable,
    isUnassigned,
    isOverdue30m,
    overdueMinutes
  };
}

const CTV_SHORT_CODE_EXACT_RE = /^(GIA|HT|BS)\d{4,}$/;

function classifyCtvShortPrefixStrict(rec = {}, sourceCollection = '') {
  const obj = rec && typeof rec === 'object' ? rec : {};
  const existingShort = String(obj.shortCode || '').trim().toUpperCase();
  if (CTV_SHORT_CODE_EXACT_RE.test(existingShort)) {
    return existingShort.slice(0, existingShort.startsWith('GIA') ? 3 : 2);
  }
  const explicitPfx = String(obj.shortPrefix || '').trim().toUpperCase();
  if (explicitPfx === 'GIA' || explicitPfx === 'HT' || explicitPfx === 'BS') {
    // Allow keyword override only when explicitPfx was generic fallback on unbackfilled legacy doc
    if (CTV_SHORT_CODE_EXACT_RE.test(String(obj.requestCode || '').trim().toUpperCase())) {
      return explicitPfx;
    }
  }

  const rawTokens = [
    obj.typeId,
    obj.supportType,
    obj.topic,
    obj.requestType,
    obj.type,
    obj.category,
    obj.requestCategory,
    obj.requestKind
  ].map((x) => String(x || '').trim().toLowerCase().replace(/[\s-]+/g, '_')).filter(Boolean);

  for (const tok of rawTokens) {
    if (
      tok === 'add_price'
      || tok === 'add_hotel_price'
      || tok === 'add_hotel'
      || tok === 'missing_hotel'
      || tok === 'them_gia_ks'
      || tok === 'catalog_request'
      || tok === 'bo_sung_bang_gia'
      || tok === 'bs'
    ) {
      return 'BS';
    }
  }

  const textProbe = foldSearchText([
    obj.title,
    obj.subject,
    obj.supportTypeLabel,
    obj.typeLabel,
    obj.hotelName,
    obj.summary,
    obj.message,
    obj.note
  ].filter(Boolean).join(' '));

  if (/\b(?:bo sung bang gia|them bang gia|bo sung gia|them gia ks|them khach san|chua co tren web)\b/.test(textProbe)) {
    return 'BS';
  }

  for (const tok of rawTokens) {
    if (
      tok === 'better_price'
      || tok === 'best_price'
      || tok === 'price_inquiry'
      || tok === 'booking'
      || tok === 'booking_request'
      || tok === 'booking_inquiry'
      || tok === 'quote_booking'
      || tok === 'room_inquiry'
      || tok === 'check_room'
      || tok === 'confirm_booking'
      || tok === 'hoi_gia'
      || tok === 'hoi_phong'
      || tok === 'gia'
    ) {
      return 'GIA';
    }
  }

  for (const tok of rawTokens) {
    if (
      tok === 'urgent_support'
      || tok === 'urgent'
      || tok === 'support'
      || tok === 'feedback'
      || tok === 'feedback_support'
      || tok === 'feedback_web'
      || tok === 'web_feedback'
      || tok === 'report_bug'
      || tok === 'bug_report'
      || tok === 'bao_loi'
      || tok === 'other_support'
      || tok === 'support_feedback'
      || tok === 'support_intake'
      || tok === 'check_policy'
      || tok === 'gop_y'
      || tok === 'ho_tro'
      || tok === 'khieu_nai'
      || tok === 'complaint'
      || tok === 'thong_tin_gap'
      || tok === 'ht'
    ) {
      return 'HT';
    }
  }

  if (/\b(?:gop y|ho tro|khieu nai|bao loi|loi web|web tien hon|album anh|phan anh|thac mac)\b/.test(textProbe)) {
    return 'HT';
  }
  if (/\b(?:hoi gia|kiem phong|hoi phong|dat phong|booking|ve cap treo|ve vui choi|bao gia)\b/.test(textProbe)) {
    return 'GIA';
  }

  const idProbe = String(obj.requestCode || obj.legacyRequestId || obj.requestId || obj.id || '').trim().toUpperCase();
  if (sourceCollection === 'portal_support_requests' || /^TT-/i.test(idProbe)) {
    return 'HT';
  }
  if (explicitPfx === 'GIA' || explicitPfx === 'HT' || explicitPfx === 'BS') return explicitPfx;
  return 'GIA';
}

function buildDisplayShortCodeFallback(rec = {}, shortPrefix = 'GIA') {
  const shortCode = String(rec.shortCode || '').trim().toUpperCase();
  if (CTV_SHORT_CODE_EXACT_RE.test(shortCode)) return shortCode;
  const rawCode = String(rec.requestCode || rec.legacyRequestId || rec.requestId || rec.id || '').trim().toUpperCase();
  if (CTV_SHORT_CODE_EXACT_RE.test(rawCode)) return rawCode;
  const ttMatch = /^TT-([A-Z0-9-]+)$/.exec(rawCode);
  if (ttMatch) return `${shortPrefix}-${ttMatch[1]}`;
  const ordMatch = /^ORD_([A-Z0-9]{4,})/.exec(rawCode);
  if (ordMatch) return `${shortPrefix}-${ordMatch[1].slice(0, 6)}`;
  return rawCode || shortPrefix;
}

function isFounderActorOrders(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const email = normalizeEmail(actor.email || '');
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || role === 'founder'
    || role === 'super_admin'
    || email === SUPER_ADMIN_EMAIL
    || email === FOUNDER_SUPER_ADMIN_EMAIL
    || staffId === 'NV001'
  );
}

async function handleBackfillCtvRequestShortCodesStrict(env, saToken, actor, body, config, fetcher, corsHeaders) {
  if (!isFounderActorOrders(actor)) {
    return jsonResponse({
      ok: false,
      error: 'FOUNDER_ONLY_BACKFILL',
      message: 'Chỉ Founder mới có quyền chạy cấp hồi tố mã ngắn GIA/HT/BS.'
    }, 403, corsHeaders);
  }
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const dryRun = body?.dryRun !== false;
  const chunkSize = Math.max(1, Math.min(25, Math.floor(Number(body?.chunkSize) || 15)));
  const cursor = String(body?.cursor || body?.lastDocId || '').trim();
  const primaryCollection = dataEnv === 'pilot'
    ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS
    : 'portal_orders';
  const counterIdFor = (pfx) => `ctv_req_seq_${dataEnv}_${pfx}`;

  const [listedPrimary, listedSupport, cGiaDoc, cHtDoc, cBsDoc] = await Promise.all([
    fsListCollection(env, saToken, primaryCollection, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, 'portal_support_requests', { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.COUNTERS, counterIdFor('GIA'), fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.COUNTERS, counterIdFor('HT'), fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.COUNTERS, counterIdFor('BS'), fetcher).catch(() => null)
  ]);

  const allCandidates = [];
  for (const doc of (Array.isArray(listedPrimary?.docs) ? listedPrimary.docs : [])) {
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (dataEnv === 'live' && (d.dataEnv === 'pilot' || d.isPilotTest === true)) continue;
    if (dataEnv === 'pilot' && d.dataEnv && d.dataEnv !== 'pilot' && d.isPilotTest !== true) continue;
    allCandidates.push({ collection: primaryCollection, id: doc.id, data: d });
  }
  for (const doc of (Array.isArray(listedSupport?.docs) ? listedSupport.docs : [])) {
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (!isSupportRequestInEnv(d, dataEnv)) continue;
    allCandidates.push({ collection: 'portal_support_requests', id: doc.id, data: d });
  }

  allCandidates.sort((a, b) => (
    String(a.data?.createdAt || '').localeCompare(String(b.data?.createdAt || ''))
    || String(a.id || '').localeCompare(String(b.id || ''))
  ));

  const seqByPrefix = {
    GIA: Math.max(0, Math.floor(Number(cGiaDoc?.data?.currentSeq) || 0)),
    HT: Math.max(0, Math.floor(Number(cHtDoc?.data?.currentSeq) || 0)),
    BS: Math.max(0, Math.floor(Number(cBsDoc?.data?.currentSeq) || 0))
  };

  for (const cand of allCandidates) {
    const existingCode = String(cand.data?.shortCode || '').trim().toUpperCase();
    const m = /^(GIA|HT|BS)(\d{4,})$/.exec(existingCode);
    if (m) {
      const pfx = m[1];
      const num = Number(m[2]);
      if (num > seqByPrefix[pfx]) seqByPrefix[pfx] = num;
    }
  }

  const needsBackfill = allCandidates.filter((c) => !CTV_SHORT_CODE_EXACT_RE.test(String(c.data?.shortCode || '').trim().toUpperCase()));
  let startIdx = 0;
  if (cursor) {
    const foundIdx = needsBackfill.findIndex((c) => `${c.collection}/${c.id}` === cursor || c.id === cursor);
    if (foundIdx >= 0) startIdx = foundIdx + 1;
  }
  const batch = needsBackfill.slice(startIdx, startIdx + chunkSize);
  const nextCursor = (startIdx + batch.length) < needsBackfill.length && batch.length > 0
    ? `${batch[batch.length - 1].collection}/${batch[batch.length - 1].id}`
    : '';

  const assignments = [];
  for (const item of batch) {
    const pfx = classifyCtvShortPrefixStrict(
      { ...item.data, requestId: item.id, requestCode: item.data?.requestCode || item.id },
      item.collection
    );
    seqByPrefix[pfx] += 1;
    const shortCode = `${pfx}${String(seqByPrefix[pfx]).padStart(4, '0')}`;
    assignments.push({
      collection: item.collection,
      requestId: item.id,
      legacyRequestId: sanitizeOpsText(item.data?.legacyRequestId || item.data?.requestCode || item.id, 80),
      createdAt: String(item.data?.createdAt || ''),
      shortPrefix: pfx,
      shortCode
    });
  }

  if (!dryRun && assignments.length > 0) {
    const nowIso = new Date().toISOString();
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const counterIds = ['GIA', 'HT', 'BS'].map((pfx) => ({
        pfx,
        id: counterIdFor(pfx),
        docName: fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIdFor(pfx))
      }));
      const cMap = await tx.batchGet(counterIds.map((c) => c.docName));

      for (const a of assignments) {
        const patch = {
          shortCode: a.shortCode,
          shortPrefix: a.shortPrefix,
          requestCode: a.shortCode,
          legacyRequestId: a.legacyRequestId,
          updatedAt: nowIso
        };
        tx.set(a.collection, a.requestId, patch, { updateMask: Object.keys(patch) });
      }
      for (const c of counterIds) {
        const curSeq = Math.max(0, Math.floor(Number(cMap.get(c.docName)?.data?.currentSeq) || 0));
        const nextSeq = Math.max(curSeq, seqByPrefix[c.pfx]);
        if (nextSeq > curSeq) {
          tx.set(OPS_COLLECTIONS.COUNTERS, c.id, {
            counterId: c.id,
            dataEnv,
            prefix: c.pfx,
            startNumber: 1,
            currentSeq: nextSeq,
            neverResetYearly: true,
            updatedAt: nowIso
          });
        }
      }
      appendOpsAuditInTx(tx, {
        actor,
        action: 'backfill_ctv_request_short_codes',
        entityType: 'ctv_requests_backfill',
        entityId: `${dataEnv}_${Date.now()}`,
        dataEnv,
        detail: { count: assignments.length, counters: seqByPrefix }
      });
    }, { fetcher });
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    dryRun,
    totalScanned: allCandidates.length,
    totalPendingBackfill: needsBackfill.length,
    processedCount: assignments.length,
    remainingCount: Math.max(0, needsBackfill.length - (startIdx + batch.length)),
    nextCursor,
    countersAfter: seqByPrefix,
    assignments
  }, 200, corsHeaders);
}

function foldSearchText(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

function matchesUnifiedRequestSearch(item, rawSearch) {
  const q = String(rawSearch || '').trim();
  if (!q) return true;
  const parsedQ = parseUnifiedRequestCode(q);
  const itemCode = String(item.requestCode || '').trim().toUpperCase();
  const itemId = String(item.requestId || '').trim().toUpperCase();
  const itemParsed = parseUnifiedRequestCode(itemCode || itemId);

  if (parsedQ.isYc && itemParsed.isYc && parsedQ.normalized === itemParsed.normalized) {
    return true;
  }
  if (parsedQ.isTt && itemParsed.isTt && parsedQ.normalized === itemParsed.normalized) {
    return true;
  }
  const haystack = [
    item.requestCode,
    item.requestId,
    item.legacyRequestId,
    item.quoteCode,
    item.linkedOrderCode,
    item.linkedOpsOrderCode,
    item.hotelName,
    item.title,
    item.roomName,
    item.ctvName,
    item.ctvPhone,
    item.ctvZalo,
    item.ctvEmail,
    item.guestRepName,
    item.summary
  ].filter(Boolean).join(' ');
  const hayUpper = haystack.toUpperCase();
  for (const tok of parsedQ.searchTokens) {
    if (tok && hayUpper.includes(tok.toUpperCase())) return true;
  }
  return foldSearchText(haystack).includes(foldSearchText(q));
}

async function resolveRequestIdByCodeIfNeeded(env, saToken, dataEnv, rawId, fetcher) {
  const cleanId = cleanOpsDocId(rawId || '', 128);
  if (!cleanId) return '';
  if (!isYcRequestCode(cleanId)) return cleanId;
  const primaryCol = dataEnv === 'pilot' ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS : 'portal_orders';
  const direct = await fsGetDoc(env, saToken, primaryCol, cleanId, fetcher).catch(() => null);
  if (direct?.exists) return cleanId;
  if (dataEnv === 'pilot') {
    const liveDirect = await fsGetDoc(env, saToken, 'portal_orders', cleanId, fetcher).catch(() => null);
    if (liveDirect?.exists) return cleanId;
  }
  const listed = await fsListCollection(env, saToken, primaryCol, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }));
  const targetNorm = parseUnifiedRequestCode(cleanId).normalized;
  for (const d of (Array.isArray(listed?.docs) ? listed.docs : [])) {
    const code = parseUnifiedRequestCode(d?.data?.requestCode || d?.id || '').normalized;
    if (code === targetNorm) return cleanOpsDocId(d.id, 128);
  }
  return cleanId;
}

function resolveCtvRequestType3(rec = {}, sourceCollection = '') {
  const rawType = String(rec?.requestType || rec?.type || '').trim().toLowerCase();
  if (rawType === 'urgent_support' || rawType === 'urgent') return 'urgent_support';
  if (rawType === 'feedback_support' || rawType === 'support_feedback') return 'feedback_support';
  if (rawType === 'booking_inquiry' || rawType === 'quote_booking' || rawType === 'booking_request' || rawType === 'room_inquiry') {
    return 'booking_inquiry';
  }
  const cat = String(rec?.category || rec?.requestCategory || '').trim().toLowerCase();
  const code = String(rec?.requestCode || rec?.requestId || rec?.id || '').trim().toUpperCase();
  const isSupport = sourceCollection === 'portal_support_requests'
    || rec?.requestKind === 'SUPPORT_FEEDBACK'
    || cat === 'support'
    || cat === 'support_feedback'
    || /^TT-/i.test(code);
  if (isSupport) {
    const prio = String(rec?.priority || rec?.urgency || '').trim().toLowerCase();
    const tid = String(rec?.typeId || rec?.topic || '').trim().toLowerCase();
    if (prio === 'urgent' || prio === 'high' || /(?:urgent|checkin|emergency|gap)/i.test(tid)) {
      return 'urgent_support';
    }
    return 'feedback_support';
  }
  return 'booking_inquiry';
}

function normalizeAvailabilityOutcome(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (key === 'available' || key === 'con_phong') {
    return { outcome: 'available', inquiryResult: 'CON_PHONG', label: 'Còn phòng', defaultStatus: 'Chờ khách chốt' };
  }
  if (key === 'sold_out' || key === 'het_phong') {
    return { outcome: 'sold_out', inquiryResult: 'HET_PHONG', label: 'Hết phòng', defaultStatus: 'Đã phản hồi' };
  }
  if (key === 'changed' || key === 'co_thay_doi') {
    return { outcome: 'changed', inquiryResult: 'CO_THAY_DOI', label: 'Có thay đổi', defaultStatus: 'Chờ khách chốt' };
  }
  if (key === 'custom') {
    return { outcome: 'custom', inquiryResult: '', label: 'Phản hồi', defaultStatus: '' };
  }
  return { outcome: '', inquiryResult: '', label: '', defaultStatus: '' };
}

async function resolveCtvRequestDocInTx(tx, env, dataEnv, requestId) {
  const cleanId = cleanOpsDocId(requestId || '', 128);
  if (!cleanId) return { exists: false, sourceCollection: '', docData: null };
  if (dataEnv === 'pilot') {
    const pilotName = fsDocName(env, OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, cleanId);
    const liveName = fsDocName(env, 'portal_orders', cleanId);
    const snapMap = await tx.batchGet([pilotName, liveName]);
    const pilotSnap = snapMap.get(pilotName);
    if (pilotSnap?.exists && pilotSnap.data) {
      return { exists: true, sourceCollection: OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, docData: pilotSnap.data };
    }
    const liveSnap = snapMap.get(liveName);
    if (liveSnap?.exists && liveSnap.data) {
      if (String(liveSnap.data.dataEnv || '').trim().toLowerCase() === 'live') {
        return { exists: false, sourceCollection: '', docData: null };
      }
      return { exists: true, sourceCollection: 'portal_orders', docData: liveSnap.data };
    }
    return { exists: false, sourceCollection: '', docData: null };
  }
  const liveName = fsDocName(env, 'portal_orders', cleanId);
  const snapMap = await tx.batchGet([liveName]);
  const liveSnap = snapMap.get(liveName);
  if (!liveSnap?.exists || !liveSnap.data) {
    return { exists: false, sourceCollection: '', docData: null };
  }
  const d = liveSnap.data;
  if (d.dataEnv === 'pilot' || d.isPilotTest === true) {
    return { exists: false, sourceCollection: '', docData: null };
  }
  return { exists: true, sourceCollection: 'portal_orders', docData: d };
}

async function resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId) {
  const primary = await resolveCtvRequestDocInTx(tx, env, dataEnv, requestId);
  if (primary.exists) return primary;
  const cleanId = cleanOpsDocId(requestId || '', 128);
  if (!cleanId) return { exists: false, sourceCollection: '', docData: null };
  const supName = fsDocName(env, 'portal_support_requests', cleanId);
  const supMap = await tx.batchGet([supName]);
  const supSnap = supMap.get(supName);
  if (!supSnap?.exists || !supSnap.data) {
    return { exists: false, sourceCollection: '', docData: null };
  }
  const d = supSnap.data;
  if (!isSupportRequestInEnv(d, dataEnv)) {
    return { exists: false, sourceCollection: '', docData: null };
  }
  return { exists: true, sourceCollection: 'portal_support_requests', docData: d };
}

async function handleConvertCtvRequest(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs = Date.now()) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const rawRequestId = cleanOpsDocId(body?.requestId || body?.sourceCtvRequestId || body?.requestCode || '', 128);
  if (!rawRequestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }
  const requestId = await resolveRequestIdByCodeIfNeeded(env, saToken, dataEnv, rawRequestId, fetcher);

  // Pilot Firewall guard: explicit attempt to force live writes while in pilot env is blocked 403
  if (body?.forceWriteLive === true) {
    enforcePilotFirewall(dataEnv, 'write_live_portal_orders');
  }

  const requestedCode = body?.orderCode ? cleanOpsDocId(body.orderCode, 32).toUpperCase() : '';
  if (requestedCode && !isValidInternalOrderCode(requestedCode)) {
    return jsonResponse({ ok: false, error: 'INVALID_ORDER_CODE' }, 400, corsHeaders);
  }
  const cleanIdemKey = cleanOpsDocId(body?.idempotencyKey || '', 96);
  const idemDocId = cleanIdemKey ? cleanOpsDocId(`${dataEnv}_${cleanIdemKey}`, 120) : '';
  const bookingDateStamp = stampImmutableBookingDate(nowMs);
  const bookingDate = bookingDateStamp.bookingDate;
  const nowIso = bookingDateStamp.bookedAt;
  const pilotLockDocId = buildPilotClaimLockDocId(requestId);
  const convertLockDocId = buildConvertLockDocId(dataEnv, requestId);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId);
    const bodyVoucherId = cleanOpsDocId(body?.voucherGrantId || body?.voucherId || '', 128);
    const convertLockDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, convertLockDocId);
    const toRead = [convertLockDocName];
    if (bodyVoucherId) toRead.push(fsDocName(env, 'voucher_grants', bodyVoucherId));
    if (requestedCode) toRead.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, requestedCode));
    const idemDocName = idemDocId ? fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, idemDocId) : '';
    if (idemDocName) toRead.push(idemDocName);
    const pilotLockDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotLockDocId);
    if (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders') {
      toRead.push(pilotLockDocName);
    }

    const snapMap = toRead.length ? await tx.batchGet(toRead) : new Map();

    if (idemDocName) {
      const idemSnap = snapMap.get(idemDocName);
      if (idemSnap?.exists && idemSnap.data?.orderCode) {
        const existingCode = cleanOpsDocId(idemSnap.data.orderCode, 40).toUpperCase();
        const exName = fsDocName(env, OPS_COLLECTIONS.ORDERS, existingCode);
        const exMap = await tx.batchGet([exName]);
        const exOrd = exMap.get(exName)?.data ? { orderCode: existingCode, ...exMap.get(exName).data } : { orderCode: existingCode };
        const exItems = exMap.get(exName)?.data ? await loadOrderItemsFromSnap(env, saToken, exOrd, fetcher, tx) : [];
        return {
          idempotent: true,
          alreadyConverted: true,
          dataEnv,
          pilotIsolated: dataEnv === 'pilot',
          requestId,
          requestCode: sanitizeOpsText(resolvedReq.docData?.requestCode || requestId, 40),
          orderCode: existingCode,
          linkedOrderCode: existingCode,
          order: exOrd,
          items: exItems
        };
      }
    }

    if (!resolvedReq.exists || !resolvedReq.docData) {
      throw Object.assign(new Error('CTV_REQUEST_NOT_FOUND'), { status: 404, code: 'CTV_REQUEST_NOT_FOUND' });
    }
    const ctvReq = resolvedReq.docData;

    // v6.9.4 (T23-M06 + [6.1]): Urgent support & feedback/support requests MUST NEVER generate a Booking!
    const reqType3 = resolveCtvRequestType3(ctvReq, resolvedReq.sourceCollection);
    if (
      resolvedReq.sourceCollection === 'portal_support_requests'
      || reqType3 === 'urgent_support'
      || reqType3 === 'feedback_support'
    ) {
      throw Object.assign(
        new Error('Yêu cầu Thông tin gấp hoặc Góp ý & hỗ trợ chỉ xử lý phản hồi và hoàn tất, tuyệt đối không sinh Booking.'),
        {
          status: 400,
          code: 'SUPPORT_REQUEST_NO_BOOKING',
          extra: { requestId, requestType: reqType3 }
        }
      );
    }

    // Shared atomic lock across claim_ctv_request <-> convert_ctv_request (prevents double-click / 2 concurrent Sales creating 2 TIMESBK)
    const convertLockData = snapMap.get(convertLockDocName)?.exists ? snapMap.get(convertLockDocName).data : null;
    const pilotLockData = (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders')
      ? (snapMap.get(pilotLockDocName)?.data || null)
      : null;
    const lockedOrderCode = String(
      convertLockData?.linkedOrderCode
      || convertLockData?.linkedOpsOrderCode
      || pilotLockData?.linkedOrderCode
      || pilotLockData?.linkedOpsOrderCode
      || ctvReq.linkedOrderCode
      || ctvReq.linkedOpsOrderCode
      || ''
    ).trim().toUpperCase();
    const hasConvertingLock = Boolean(
      convertLockData?.convertingLock
      || pilotLockData?.convertingLock
      || ctvReq.convertingLock
    );
    const lockedClaimedBy = normalizeEmail(
      pilotLockData?.claimedBySalesEmail
      || ctvReq.claimedBySalesEmail
      || ctvReq.claimedByEmail
      || ctvReq.linkedOpsBy
      || convertLockData?.convertingLock?.lockedBy
      || ''
    );
    const lockedClaimedName = sanitizeOpsText(
      pilotLockData?.claimedBySalesName
      || ctvReq.claimedBySalesName
      || ctvReq.claimedByName
      || ctvReq.assignedSalesName
      || lockedClaimedBy
      || 'Sales khác',
      80
    );
    const lockedClaimedAt = String(
      pilotLockData?.claimedAt
      || ctvReq.claimedAt
      || ctvReq.linkedOpsOrderAt
      || ''
    ).trim();
    const claimedVia = String(pilotLockData?.claimedVia || ctvReq.claimedVia || '');

    if (lockedOrderCode || hasConvertingLock) {
      if (claimedVia === 'claim_ctv_request' && lockedClaimedBy && lockedClaimedBy !== actor.email) {
        throw Object.assign(
          new Error(`Yêu cầu đã được ${lockedClaimedName} tiếp nhận${lockedOrderCode ? ` (${lockedOrderCode})` : ''}.`),
          {
            status: 409,
            code: 'ALREADY_CLAIMED_BY_SALES',
            extra: {
              linkedOrderCode: lockedOrderCode,
              linkedOpsOrderCode: lockedOrderCode,
              claimedByName: lockedClaimedName,
              claimedByEmail: lockedClaimedBy,
              claimedBySalesEmail: lockedClaimedBy,
              claimedAt: lockedClaimedAt
            }
          }
        );
      }
      throw Object.assign(
        new Error(`Yêu cầu này đã được chuyển thành booking${lockedOrderCode ? ` (${lockedOrderCode})` : ''}.`),
        {
          status: 409,
          code: 'ALREADY_CONVERTED',
          extra: {
            linkedOrderCode: lockedOrderCode,
            linkedOpsOrderCode: lockedOrderCode,
            claimedByName: lockedClaimedName,
            claimedByEmail: lockedClaimedBy,
            claimedBySalesEmail: lockedClaimedBy,
            claimedAt: lockedClaimedAt
          }
        }
      );
    }

    if (lockedClaimedBy && lockedClaimedBy !== actor.email) {
      throw Object.assign(
        new Error(`Yêu cầu đã được ${lockedClaimedName} tiếp nhận.`),
        {
          status: 409,
          code: 'ALREADY_CLAIMED_BY_SALES',
          extra: {
            linkedOrderCode: '',
            linkedOpsOrderCode: '',
            claimedByName: lockedClaimedName,
            claimedByEmail: lockedClaimedBy,
            claimedBySalesEmail: lockedClaimedBy,
            claimedAt: lockedClaimedAt
          }
        }
      );
    }

    // Lock #18.2: ROOM_INQUIRY MUST NEVER be silently converted into CONFIRM_BOOKING
    const reqKind = resolveCtvRequestKind(ctvReq);
    if (reqKind === 'ROOM_INQUIRY' && body?.forceConvertInquiry !== true) {
      throw Object.assign(
        new Error('Yêu cầu hỏi phòng (ROOM_INQUIRY) chỉ xử lý phản hồi kiểm phòng, không tự chuyển thành đơn Chốt phòng.'),
        { status: 400, code: 'INQUIRY_CANNOT_BE_CONVERTED_AS_ORDER' }
      );
    }

    if (requestedCode && snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, requestedCode))?.exists) {
      throw Object.assign(new Error(`Ma don ${requestedCode} da ton tai.`), {
        status: 409,
        code: 'ORDER_CODE_ALREADY_EXISTS'
      });
    }

    const voucherGrantId = bodyVoucherId || cleanOpsDocId(ctvReq.voucherGrantId || ctvReq.voucherId || '', 128);
    let voucherSnap = voucherGrantId ? snapMap.get(fsDocName(env, 'voucher_grants', voucherGrantId)) : null;
    if (voucherGrantId && !voucherSnap) {
      const vMap = await tx.batchGet([fsDocName(env, 'voucher_grants', voucherGrantId)]);
      voucherSnap = vMap.get(fsDocName(env, 'voucher_grants', voucherGrantId));
    }

    if (dataEnv === 'live' && voucherGrantId && voucherSnap?.exists && voucherSnap.data) {
      const vStatus = String(voucherSnap.data.status || '').trim();
      if (vStatus === 'Đã dùng' || vStatus.toUpperCase() === 'USED') {
        throw Object.assign(new Error('Voucher CTV nay da duoc su dung cho don khac.'), {
          status: 409,
          code: 'VOUCHER_ALREADY_USED'
        });
      }
    }

    const rawItemsInput = buildDefaultItemsFromCtvRequest(ctvReq, body);
    const roomsErr = validateItemsRoomsCountOrError(rawItemsInput, corsHeaders);
    if (roomsErr) {
      throw Object.assign(new Error('Số phòng phải là số nguyên dương lớn hơn 0.'), {
        status: 400,
        code: 'INVALID_ROOMS_COUNT'
      });
    }

    const orderType = normalizeOrderType(body?.orderType, rawItemsInput);
    const orderCode = requestedCode || (
      orderType === OPS_ORDER_TYPES.BOOKING
        ? await allocateBookingOrderCodeInTx(tx, env, dataEnv, nowMs)
        : await nextOpsCounterInTx(tx, env, dataEnv, prefixForOrderType(orderType))
    );
    const canonicalLoyaltyKey = buildCanonicalLoyaltyKey(requestId, orderCode);

    // Preserve explicit guestRepName — NEVER silently replace with ctvName
    const guestRepName = sanitizeOpsText(
      body?.guestRepName || ctvReq.guestRepName || ctvReq.customerName || 'Khach dai dien',
      120
    );

    const normalizedItems = rawItemsInput.map((raw, idx) => {
      const itemId = cleanOpsDocId(raw?.itemId || `${orderCode}_i${idx + 1}`, 96);
      return normalizeItemInput(raw, { orderCode, itemId, nowIso });
    });

    const salesEmail = normalizeEmail(body?.salesEmail || ctvReq.assignedSalesEmail || '') || actor.email;
    const salesName = sanitizeOpsText(body?.salesName || ctvReq.assignedSalesName || actor.name, 80);
    const branch = sanitizeOpsText(body?.branch || actor.branch || 'Đà Nẵng', 40);
    const branchCode = formatCanonicalBranchCode(body?.branchCode || branch || actor.branchCode || '');
    const preservedCheckIn = normalizeIsoDate(body?.checkIn || ctvReq.checkIn || ctvReq.fromDate || normalizedItems[0]?.checkIn || '');
    const preservedCheckOut = normalizeIsoDate(body?.checkOut || ctvReq.checkOut || ctvReq.toDate || normalizedItems[0]?.checkOut || '');

    const convCtvUid = cleanOpsDocId(body?.ctvUid || ctvReq.ctvUid || '', 128);
    const convLoyaltySnap = await resolveOrderLoyaltySnapshotInTx(tx, env, {
      dataEnv,
      ctvUid: convCtvUid,
      sourceChannel: body?.sourceChannel || ctvReq.sourceChannel || 'web',
      sourceCtvRequestId: requestId,
      bookingDate: bookingDate || bookingDateStamp.bookedDate,
      createdAt: nowIso,
      nowMs
    });

    const baseOrder = {
      orderCode,
      dataEnv,
      orderType,
      guestRepName,
      guestPhone: normalizeVnPhone(body?.guestPhone || ctvReq.guestPhone || ''),
      customerId: cleanOpsDocId(body?.customerId || '', 64),
      customerType: 'CTV',
      ctvUid: convCtvUid,
      ctvName: sanitizeOpsText(body?.ctvName || ctvReq.ctvName || '', 120),
      ctvEmail: normalizeEmail(body?.ctvEmail || ctvReq.ctvEmail || ''),
      ctvPhone: normalizeVnPhone(body?.ctvPhone || ctvReq.ctvPhone || ''),
      salesEmail,
      salesName,
      salesStaffId: sanitizeOpsText(body?.salesStaffId || (salesEmail === actor.email ? actor.staffId : ''), 16).toUpperCase(),
      branch,
      branchCode,
      checkIn: preservedCheckIn,
      checkOut: preservedCheckOut,
      bookingDate,
      bookedDate: bookingDateStamp.bookedDate,
      bookedAt: bookingDateStamp.bookedAt,
      bookedDateTimeVn: bookingDateStamp.bookedDateTimeVn,
      totalReceivable: Math.max(0, Math.round(Number(body?.totalReceivable ?? ctvReq.totalReceivable ?? 0) || 0)),
      actualReceived: Math.max(0, Math.round(Number(body?.actualReceived ?? 0) || 0)),
      actualPaid: 0,
      allotmentTag: sanitizeOpsText(body?.allotmentTag || '', 40),
      internalNote: sanitizeOpsText(body?.internalNote || ctvReq.summary || '', 1200),
      sourceCtvRequestId: requestId,
      sourceRequestCollection: resolvedReq.sourceCollection,
      canonicalLoyaltyKey,
      ...convLoyaltySnap,
      voucherGrantId,
      loyaltySyncState: OPS_LOYALTY_STATES.NONE,
      loyaltyCycle: 1,
      isLocked: false,
      commissionStatus: 'pending',
      deleteRequested: false,
      isDeleted: false,
      cancelHistory: [],
      hasPendingCancelRequest: false,
      ...(dataEnv === 'pilot' ? {
        pilotSimulatedLink: {
          sourceCtvRequestId: requestId,
          sourceCollection: resolvedReq.sourceCollection,
          voucherGrantId,
          voucherSimulatedStatus: voucherGrantId ? 'Da dung (mo phong Pilot)' : '',
          livePortalTouched: false,
          liveVoucherTouched: false
        }
      } : {}),
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      createdDateVn: getVnDateParts(Date.parse(nowIso) || Date.now()).isoDate,
      updatedAt: nowIso
    };

    const { order: computedOrder, items: computedItems } = buildOrderWithSummary(baseOrder, normalizedItems);
    for (const item of computedItems) {
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, item.itemId, item);
    }

    const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: true });

    if (idemDocId) {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, idemDocId, {
        idempotencyKey: cleanIdemKey,
        dataEnv,
        orderCode,
        action: 'convert_ctv_request',
        sourceCtvRequestId: requestId,
        createdBy: actor.email,
        createdAt: nowIso
      });
    }

    const convertingLock = {
      lockedBy: actor.email,
      orderCode,
      lockedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.IDEMPOTENCY, convertLockDocId, {
      lockId: convertLockDocId,
      requestId,
      dataEnv,
      action: 'convert_ctv_request',
      convertedVia: 'convert_ctv_request',
      convertingLock,
      linkedOrderCode: orderCode,
      linkedOpsOrderCode: orderCode,
      claimedBySalesEmail: actor.email,
      createdAt: nowIso,
      updatedAt: nowIso
    });

    // 3-Layer Pilot Firewall + Shared Atomic Lock:
    if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, {
        ...ctvReq,
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        linkedOpsOrderAt: nowIso,
        linkedOpsBy: actor.email,
        convertingLock,
        convertedVia: 'convert_ctv_request',
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: ctvReq.claimedAt || nowIso,
        assignedSalesEmail: ctvReq.assignedSalesEmail || actor.email,
        assignedSalesName: ctvReq.assignedSalesName || actor.name,
        status: 'Đã tạo booking',
        updatedAt: nowIso
      });
    } else if (dataEnv === 'pilot') {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotLockDocId, {
        lockId: pilotLockDocId,
        requestId,
        dataEnv: 'pilot',
        action: 'convert_ctv_request',
        convertedVia: 'convert_ctv_request',
        convertingLock,
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: nowIso,
        status: 'Đã tạo booking',
        createdAt: nowIso,
        updatedAt: nowIso
      });
    } else if (dataEnv === 'live') {
      tx.set('portal_orders', requestId, {
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        linkedOpsOrderAt: nowIso,
        linkedOpsBy: actor.email,
        convertingLock,
        convertedVia: 'convert_ctv_request',
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: ctvReq.claimedAt || nowIso,
        assignedSalesEmail: ctvReq.assignedSalesEmail || actor.email,
        assignedSalesName: ctvReq.assignedSalesName || actor.name,
        status: ctvReq.status === 'Mới nhận' ? 'Đang xử lý' : (ctvReq.status || 'Đang xử lý'),
        updatedAt: nowIso
      }, {
        updateMask: [
          'linkedOrderCode',
          'linkedOpsOrderCode',
          'linkedOpsOrderAt',
          'linkedOpsBy',
          'convertingLock',
          'convertedVia',
          'claimedBySalesEmail',
          'claimedBySalesName',
          'claimedAt',
          'assignedSalesEmail',
          'assignedSalesName',
          'status',
          'updatedAt'
        ]
      });

      if (voucherGrantId && voucherSnap?.exists) {
        tx.set('voucher_grants', voucherGrantId, {
          status: 'Đã dùng',
          usedAt: nowIso,
          usedByOrderCode: orderCode,
          usedByActor: actor.email,
          updatedAt: nowIso
        }, { updateMask: ['status', 'usedAt', 'usedByOrderCode', 'usedByActor', 'updatedAt'] });
      }
    }

    const reqCodeDisplay = sanitizeOpsText(ctvReq.requestCode || requestId, 40);
    const ctvEmail = normalizeEmail(body?.ctvEmail || ctvReq.ctvEmail || '');
    const ctvUid = cleanOpsDocId(body?.ctvUid || ctvReq.ctvUid || '', 128);
    let ctvNotif = null;
    if (ctvEmail || ctvUid) {
      ctvNotif = writeDeterministicNotificationInTx(tx, {
        dataEnv,
        eventId: `${requestId}_converted`,
        recipientKey: ctvEmail || ctvUid,
        eventType: 'ctv_booking_converted',
        targetEmail: ctvEmail,
        targetRole: 'ctv',
        audience: 'ctv',
        internalOnly: false,
        orderCode,
        requestId,
        title: `Yêu cầu ${reqCodeDisplay} đã tạo booking ${orderCode}`,
        message: sanitizeOpsText(`${actor.name || 'Sales Times Travel'} đã chuyển yêu cầu ${reqCodeDisplay} thành đơn booking ${orderCode}.`, 240),
        linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'convert_ctv_request',
      entityType: 'order',
      entityId: orderCode,
      dataEnv,
      detail: {
        sourceCtvRequestId: requestId,
        requestCode: reqCodeDisplay,
        sourceCollection: resolvedReq.sourceCollection,
        canonicalLoyaltyKey,
        voucherGrantId,
        ctvNotificationId: ctvNotif?.notificationId || '',
        pilotIsolated: dataEnv === 'pilot'
      }
    });

    return {
      idempotent: false,
      dataEnv,
      pilotIsolated: dataEnv === 'pilot',
      requestId,
      requestCode: reqCodeDisplay,
      orderCode,
      linkedOrderCode: orderCode,
      ctvBellNotified: Boolean(ctvNotif?.notificationId),
      ctvNotificationId: ctvNotif?.notificationId || '',
      order: stripActualPaidForActor(finalOrder, actor),
      items: computedItems
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, txOut.idempotent ? 200 : 201, corsHeaders);
}

async function handleUncAlerts(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now();

  // 1. Read the 4 active buckets in 1 batchGet
  const bucketNames = [];
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
    bucketNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${dataEnv}_active_${i}`));
  }
  const bucketMap = await fsBatchGetDocs(env, saToken, bucketNames, null, fetcher);

  const decodedBucketEntries = [];
  let needsUncBranchLookup = false;
  for (const name of bucketNames) {
    const snap = bucketMap.get(name);
    if (!snap?.exists || !snap.data?.entries) continue;
    for (const rawVal of Object.values(snap.data.entries)) {
      const e = decodeOrderIndexEntry(rawVal);
      if (!e || !e.orderCode) continue;
      if (e.status === OPS_ITEM_STATUSES.CANCELLED || e.status === 'deleted' || e.isDeleted === true) continue;
      if (isBranchScopedManager(actor) && !formatCanonicalBranchCode(e.branchCode || e.branch || '')) {
        needsUncBranchLookup = true;
      }
      decodedBucketEntries.push(e);
    }
  }
  const uncStaffBranchByEmail = needsUncBranchLookup
    ? buildStaffBranchByEmailMap(await loadStaffDirectoryForHydration(env, saToken, fetcher))
    : null;

  const activeEntries = [];
  const seenCodes = new Set();
  for (const e of decodedBucketEntries) {
    if (seenCodes.has(e.orderCode)) continue;
    if (!canActorViewOrder(actor, e, { staffBranchByEmail: uncStaffBranchByEmail })) continue;
    seenCodes.add(e.orderCode);
    activeEntries.push(e);
  }

  if (!activeEntries.length) {
    return jsonResponse({ ok: true, dataEnv, alerts: [], urgent2hCount: 0, warning24hCount: 0 }, 200, corsHeaders);
  }

  // 2. Batch-get up to 80 active orders to collect itemIds
  const candidateOrders = activeEntries.slice(0, 80);
  const orderDocNames = candidateOrders.map((e) => fsDocName(env, OPS_COLLECTIONS.ORDERS, e.orderCode));
  const orderMap = await fsBatchGetDocs(env, saToken, orderDocNames, null, fetcher);

  const loadedOrders = [];
  const allItemIds = [];
  for (const e of candidateOrders) {
    const snap = orderMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, e.orderCode));
    if (!snap?.exists || !snap.data) continue;
    const ord = { orderCode: e.orderCode, ...snap.data };
    if (ord.status === OPS_ITEM_STATUSES.CANCELLED || ord.status === 'deleted' || ord.isDeleted === true) continue;
    const ids = Array.isArray(ord.itemIds) ? ord.itemIds.filter(Boolean) : [];
    for (const id of ids) allItemIds.push(id);
    loadedOrders.push({ order: ord, itemIds: ids });
  }

  // 3. Batch-get items in chunks of 100
  const itemById = new Map();
  for (let i = 0; i < allItemIds.length; i += 100) {
    const chunkIds = allItemIds.slice(i, i + 100);
    const names = chunkIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
    const iMap = await fsBatchGetDocs(env, saToken, names, null, fetcher);
    for (const id of chunkIds) {
      const snap = iMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
      if (snap?.exists && snap.data) itemById.set(id, { itemId: id, ...snap.data });
    }
  }

  const alerts = [];
  for (const { order, itemIds } of loadedOrders) {
    const items = itemIds.map((id) => itemById.get(id)).filter(Boolean);
    const reminders = computeUncReminders(order, items, nowMs);
    for (const r of reminders) {
      const matchedItem = items.find((it) => it.itemId === r.itemId);
      alerts.push({
        ...r,
        uncDueAt: matchedItem?.uncDueAt || '',
        guestRepName: order.guestRepName || '',
        salesEmail: order.salesEmail || '',
        salesName: order.salesName || '',
        branch: order.branch || ''
      });
    }
  }

  alerts.sort((a, b) => (a.hoursLeft || 0) - (b.hoursLeft || 0));
  const urgent2hCount = alerts.filter((a) => a.tier === '2h_urgent').length;
  const warning24hCount = alerts.filter((a) => a.tier === '24h_warning').length;

  return jsonResponse({
    ok: true,
    dataEnv,
    alerts,
    urgent2hCount,
    warning24hCount
  }, 200, corsHeaders);
}

async function handleRequestDeleteOrder(env, saToken, actor, body, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason || '', 600);
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const delDocId = buildDeleteRequestDocId(orderCode);
    const delName = fsDocName(env, OPS_COLLECTIONS.DELETE_REQUESTS, delDocId);
    const snapMap = await tx.batchGet([orderName, delName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    if (cur.status === 'deleted' || cur.isDeleted === true) {
      throw Object.assign(new Error('Đơn hàng đã bị xóa trước đó.'), { status: 409, code: 'ORDER_ALREADY_DELETED' });
    }
    assertActorCanEditAndNotLocked(actor, cur);

    const dataEnv = cur.dataEnv === 'live' ? 'live' : 'pilot';
    const delRequest = {
      requestId: delDocId,
      orderCode,
      dataEnv,
      status: 'pending',
      reason,
      requestedBy: actor.email,
      requestedByName: actor.name,
      requestedAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.DELETE_REQUESTS, delDocId, delRequest);

    const nextOrder = {
      ...cur,
      deleteRequested: true,
      deleteRequestId: delDocId,
      deleteRequestReason: reason,
      deleteRequestedBy: actor.email,
      deleteRequestedByName: actor.name,
      deleteRequestedAt: nowIso,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'request_delete_order',
      entityType: 'order',
      entityId: orderCode,
      dataEnv,
      detail: { orderCode, deleteRequestId: delDocId, reason }
    });

    return { order: stripActualPaidForActor(finalOrder, actor), deleteRequest: delRequest };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleRejectDeleteOrder(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canActorDeleteOrder(actor)) {
    return jsonResponse(
      { ok: false, error: 'ORDER_DELETE_FORBIDDEN', message: 'Chỉ Kế toán được phân quyền hoặc Quản trị cấp cao mới được xử lý yêu cầu xóa đơn.' },
      403,
      corsHeaders
    );
  }
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason || '', 600);
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const delDocId = buildDeleteRequestDocId(orderCode);
    const delName = fsDocName(env, OPS_COLLECTIONS.DELETE_REQUESTS, delDocId);
    const snapMap = await tx.batchGet([orderName, delName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    const prevDel = snapMap.get(delName)?.data || {};
    const dataEnv = cur.dataEnv === 'live' ? 'live' : 'pilot';

    const delRequest = {
      ...prevDel,
      requestId: delDocId,
      orderCode,
      dataEnv,
      status: 'rejected',
      rejectReason: reason,
      rejectedBy: actor.email,
      rejectedByName: actor.name,
      rejectedAt: nowIso,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.DELETE_REQUESTS, delDocId, delRequest);

    const nextOrder = {
      ...cur,
      deleteRequested: false,
      deleteRequestRejectedAt: nowIso,
      deleteRequestRejectedBy: actor.email,
      deleteRequestRejectReason: reason,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'reject_delete_order',
      entityType: 'order',
      entityId: orderCode,
      dataEnv,
      detail: { orderCode, deleteRequestId: delDocId, reason }
    });

    return { order: stripActualPaidForActor(finalOrder, actor), deleteRequest: delRequest };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleConfirmDeleteOrder(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canActorAdminSoftDelete(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'SOFT_DELETE_ADMIN_ONLY',
        message: 'Chỉ Quản trị viên (Admin) có quyền xóa mềm mới được phép xóa đơn nháp/tạo nhầm.'
      },
      403,
      corsHeaders
    );
  }
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason || '', 600);
  if (reason.length < 3) {
    return jsonResponse(
      {
        ok: false,
        error: 'SOFT_DELETE_REASON_REQUIRED',
        message: 'Bắt buộc nhập lý do xóa mềm (tối thiểu 3 ký tự) để lưu nhật ký kiểm toán.'
      },
      400,
      corsHeaders
    );
  }
  const nowIso = new Date().toISOString();

  // Pre-flight check for any active financial vouchers linked to this order + Soft-Launch cutoff (before 2027-01-01)
  const [hasActiveVouchersPreflight, sysCfgForDel] = await Promise.all([
    hasActiveVouchersForOrder(env, saToken, orderCode, '', fetcher),
    loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ liveAccountingStartDate: '2027-01-01' }))
  ]);
  const accountingStartDate = String(sysCfgForDel?.liveAccountingStartDate || '2027-01-01').slice(0, 10);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const vatDocId = buildVatDocId(orderCode);
    const commDocId = buildCommissionDocId(orderCode);
    const delDocId = buildDeleteRequestDocId(orderCode);
    const vatName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, vatDocId);
    const commName = fsDocName(env, OPS_COLLECTIONS.COMMISSIONS, commDocId);
    const delName = fsDocName(env, OPS_COLLECTIONS.DELETE_REQUESTS, delDocId);

    const snapMap = await tx.batchGet([orderName, vatName, commName, delName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    if (cur.status === 'deleted' || cur.isDeleted === true) {
      throw Object.assign(new Error('Đơn hàng đã bị xóa trước đó.'), { status: 409, code: 'ORDER_ALREADY_DELETED' });
    }

    const orderBookedOrCreated = String(cur.bookedDate || cur.createdAt || nowIso).slice(0, 10);
    const isPreAccountingSoftLaunchOrder = Boolean(
      accountingStartDate && /^\d{4}-\d{2}-\d{2}$/.test(accountingStartDate)
      && orderBookedOrCreated && orderBookedOrCreated < accountingStartDate
      && (actor.isSuperAdmin || actor.canAdminSoftDelete || String(actor.staffRole || '').toLowerCase() === 'admin' || String(actor.staffRole || '').toLowerCase() === 'founder')
    );

    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
    // (a) Must be draft/mistaken order with NO supplier confirmation code (relaxed during pre-2027 soft-launch test window)
    if (!isPreAccountingSoftLaunchOrder && hasAnySupplierConfirmCode(cur, items)) {
      throw Object.assign(
        new Error('Đơn hàng đã có CODE xác nhận nhà cung cấp — không thể xóa mềm, vui lòng dùng quy trình Hủy booking.'),
        { status: 409, code: 'SOFT_DELETE_BLOCKED_HAS_SUPPLIER_CODE' }
      );
    }

    const extraReads = [];
    const legacyVatId = cleanOpsDocId(cur.invoiceRequestId || '', 96);
    const legacyCommId = cleanOpsDocId(cur.commissionId || '', 96);
    const legacyVatName = legacyVatId && legacyVatId !== vatDocId ? fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, legacyVatId) : '';
    const legacyCommName = legacyCommId && legacyCommId !== commDocId ? fsDocName(env, OPS_COLLECTIONS.COMMISSIONS, legacyCommId) : '';
    if (legacyVatName) extraReads.push(legacyVatName);
    if (legacyCommName) extraReads.push(legacyCommName);
    const extraMap = extraReads.length ? await tx.batchGet(extraReads) : new Map();

    const vatSnap = snapMap.get(vatName);
    const commSnap = snapMap.get(commName);
    const legacyVatSnap = legacyVatName ? extraMap.get(legacyVatName) : null;
    const legacyCommSnap = legacyCommName ? extraMap.get(legacyCommName) : null;

    const hasReceived = Number(cur.actualReceived || 0) > 0;
    const hasPaid = Number(cur.actualPaid || 0) > 0;
    const hasRefundPaid = Number(cur.customerRefundPaid || 0) > 0;
    const hasPendingPtc = Array.isArray(cur.activePendingPtcNos) && cur.activePendingPtcNos.length > 0;
    const hasAccountMask = Number(cur.confirmedAccountMask || cur.accountMask || 0) > 0;
    const hasIssuedInvoice = (
      String(cur.invoiceStatus || '').toLowerCase() === 'issued'
      || String(vatSnap?.data?.status || '').toLowerCase() === 'issued'
      || String(legacyVatSnap?.data?.status || '').toLowerCase() === 'issued'
    );
    const hasPaidCommission = (
      String(cur.commissionPayoutStatus || '').toLowerCase() === 'paid'
      || String(commSnap?.data?.payoutStatus || '').toLowerCase() === 'paid'
      || String(legacyCommSnap?.data?.payoutStatus || '').toLowerCase() === 'paid'
    );

    // (b) Must have NO financial receipts/payments or active vouchers (relaxed for pre-2027 soft-launch test orders)
    if (!isPreAccountingSoftLaunchOrder && (hasReceived || hasPaid || hasRefundPaid || hasActiveVouchersPreflight || hasPendingPtc || hasAccountMask || hasIssuedInvoice || hasPaidCommission)) {
      throw Object.assign(
        new Error('Đơn hàng đã có phát sinh thu/chi, chứng từ tài chính, hóa đơn đã xuất hoặc hoa hồng đã chi trả — không thể xóa mềm.'),
        { status: 409, code: 'SOFT_DELETE_BLOCKED_HAS_FINANCE' }
      );
    }

    const voidedDocs = [];
    const voidComm = (docId, snap) => {
      if (!snap?.exists || !snap.data) return;
      tx.set(OPS_COLLECTIONS.COMMISSIONS, docId, {
        ...snap.data,
        status: 'voided',
        approvalStatus: 'voided',
        voidedBy: actor.email,
        voidedByName: actor.name,
        voidedAt: nowIso,
        voidReason: reason || 'Đơn hàng đã bị xóa mềm',
        updatedAt: nowIso
      });
      voidedDocs.push(docId);
    };
    const voidVat = (docId, snap) => {
      if (!snap?.exists || !snap.data) return;
      tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, docId, {
        ...snap.data,
        status: 'voided',
        voidedBy: actor.email,
        voidedByName: actor.name,
        voidedAt: nowIso,
        voidReason: reason || 'Đơn hàng đã bị xóa mềm',
        updatedAt: nowIso
      });
      voidedDocs.push(docId);
    };

    voidComm(commDocId, commSnap);
    if (legacyCommId && legacyCommSnap) voidComm(legacyCommId, legacyCommSnap);
    voidVat(vatDocId, vatSnap);
    if (legacyVatId && legacyVatSnap) voidVat(legacyVatId, legacyVatSnap);

    const dataEnv = cur.dataEnv === 'live' ? 'live' : 'pilot';
    const prevDel = snapMap.get(delName)?.data || null;
    if (prevDel || cur.deleteRequested === true) {
      tx.set(OPS_COLLECTIONS.DELETE_REQUESTS, delDocId, {
        ...(prevDel || {}),
        requestId: delDocId,
        orderCode,
        dataEnv,
        status: 'confirmed',
        confirmedBy: actor.email,
        confirmedByName: actor.name,
        confirmedAt: nowIso,
        confirmReason: reason,
        updatedAt: nowIso
      });
    }

    const nextOrder = {
      ...cur,
      status: 'deleted',
      isDeleted: true,
      deletedAt: nowIso,
      deletedBy: actor.email,
      deletedByName: actor.name,
      deleteReason: reason,
      deleteRequested: false,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'soft_delete',
      entityType: 'order',
      entityId: orderCode,
      dataEnv,
      detail: { orderCode, reason, voidedDocs }
    });

    return { order: finalOrder, voidedDocs };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

const INQUIRY_RESULT_LABELS = Object.freeze({
  CON_PHONG: 'Còn phòng',
  HET_PHONG: 'Hết phòng',
  CO_THAY_DOI: 'Có thay đổi'
});

function buildPilotClaimLockDocId(requestId) {
  return cleanOpsDocId(`claim_req__pilot__${cleanOpsDocId(requestId, 96)}`, 120);
}

function buildPilotInquiryResponseDocId(requestId) {
  return cleanOpsDocId(`inq_resp__pilot__${cleanOpsDocId(requestId, 96)}`, 120);
}

function resolveCtvRequestKind(rec = {}) {
  const raw = String(rec?.requestKind || rec?.intent || '').trim().toUpperCase();
  if (raw === 'ROOM_INQUIRY' || raw === 'INQUIRY' || raw === 'CHECK_ROOM') return 'ROOM_INQUIRY';
  return 'CONFIRM_BOOKING';
}

function buildDefaultItemsFromCtvRequest(ctvReq = {}, body = {}) {
  if (Array.isArray(body?.items) && body.items.length > 0) return body.items;
  if (body?.item && typeof body.item === 'object') return [body.item];
  if (Array.isArray(ctvReq.items) && ctvReq.items.length > 0) return ctvReq.items;
  if (Array.isArray(ctvReq.hotels) && ctvReq.hotels.length > 0) {
    return ctvReq.hotels.map((h) => {
      const checkIn = normalizeIsoDate(h?.checkIn || h?.fromDate || ctvReq.checkIn || ctvReq.fromDate || '');
      const checkOut = normalizeIsoDate(h?.checkOut || h?.toDate || ctvReq.checkOut || ctvReq.toDate || '');
      const nights = Math.max(1, Number(h?.nights) || diffIsoNights(checkIn, checkOut) || 1);
      const rawRooms = Array.isArray(h?.roomLines) && h.roomLines.length > 0
        ? h.roomLines
        : (Array.isArray(h?.rooms) && h.rooms.length > 0
          ? h.rooms.map((r) => ({
              roomName: sanitizeOpsText(r?.roomName || r?.name || 'Theo yêu cầu', 120),
              qty: Math.max(1, Number(r?.qty ?? r?.rooms ?? 1) || 1),
              nights,
              bedType: r?.bedType || DEFAULT_ROOM_BED_TYPE
            }))
          : [{
              roomName: sanitizeOpsText(h?.roomName || h?.roomSummary || 'Theo yêu cầu', 120),
              qty: Math.max(1, Number(h?.roomsCount || h?.rooms || 1) || 1),
              nights,
              bedType: DEFAULT_ROOM_BED_TYPE
            }]);
      return {
        serviceType: h?.serviceType || 'hotel',
        supplierCode: h?.supplierCode || '',
        facilityId: h?.facilityId || h?.hotelId || '',
        supplierName: h?.supplierName || h?.hotelName || 'Khách sạn',
        title: h?.title || h?.hotelName || 'Dịch vụ từ yêu cầu CTV',
        checkIn,
        checkOut,
        nights,
        roomsCount: Math.max(1, Number(h?.roomsCount || h?.rooms || 1) || 1),
        adults: Number(h?.adults ?? ctvReq.adults ?? 2) || 2,
        children: Number(h?.children ?? ctvReq.children ?? 0) || 0,
        childAgesText: h?.childAgesText ?? h?.childAges ?? ctvReq.childAgesText ?? ctvReq.childAges ?? (carryCtvChildAges(h, ctvReq, checkIn).childAgesPublicFallback || ''),
        ...(carryCtvChildAges(h, ctvReq, checkIn).childAgesRaw ? { childAgesRaw: carryCtvChildAges(h, ctvReq, checkIn).childAgesRaw } : {}),
        roomLines: rawRooms,
        supplierNote: h?.supplierNote || ctvReq.summary || ctvReq.note || ''
      };
    });
  }

  const checkIn = normalizeIsoDate(body?.checkIn || ctvReq.checkIn || ctvReq.fromDate || '');
  const checkOut = normalizeIsoDate(body?.checkOut || ctvReq.checkOut || ctvReq.toDate || '');
  const nights = Math.max(1, Number(body?.nights || ctvReq.nights) || diffIsoNights(checkIn, checkOut) || 1);
  const roomsQty = Math.max(1, Number(body?.roomsCount || ctvReq.roomsCount || ctvReq.rooms || 1) || 1);
  const roomLines = Array.isArray(body?.roomLines) && body.roomLines.length > 0
    ? body.roomLines
    : (Array.isArray(ctvReq.roomLines) && ctvReq.roomLines.length > 0
      ? ctvReq.roomLines
      : [{
          roomName: sanitizeOpsText(body?.roomName || ctvReq.roomName || ctvReq.roomSummary || 'Theo yêu cầu', 120),
          qty: roomsQty,
          nights,
          bedType: DEFAULT_ROOM_BED_TYPE
        }]);

  return [{
    serviceType: body?.serviceType || 'hotel',
    supplierCode: body?.supplierCode || ctvReq.supplierCode || '',
    facilityId: body?.facilityId || ctvReq.facilityId || ctvReq.hotelId || '',
    supplierName: body?.supplierName || ctvReq.hotelName || 'Khách sạn',
    title: body?.title || ctvReq.hotelName || 'Dịch vụ từ yêu cầu CTV',
    checkIn,
    checkOut,
    nights,
    roomsCount: roomsQty,
    adults: Number(body?.adults ?? ctvReq.adults ?? 2) || 2,
    children: Number(body?.children ?? ctvReq.children ?? 0) || 0,
    childAgesText: body?.childAgesText ?? body?.childAges ?? ctvReq.childAgesText ?? ctvReq.childAges ?? (carryCtvChildAges(body, ctvReq, checkIn).childAgesPublicFallback || ''),
    ...(carryCtvChildAges(body, ctvReq, checkIn).childAgesRaw ? { childAgesRaw: carryCtvChildAges(body, ctvReq, checkIn).childAgesRaw } : {}),
    roomLines,
    surcharges: body?.surcharges,
    netAmount: body?.netAmount,
    unitNet: body?.unitNet,
    bookingEmailOverride: body?.bookingEmailOverride || '',
    supplierNote: body?.supplierNote || ctvReq.summary || ctvReq.note || ''
  }];
}

async function handleClaimCtvRequest(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs = Date.now(), { isClaimAndReply = false } = {}) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const rawRequestId = cleanOpsDocId(body?.requestId || body?.sourceCtvRequestId || body?.requestCode || '', 128);
  if (!rawRequestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED', message: 'Thiếu mã yêu cầu CTV (requestId).' }, 400, corsHeaders);
  }
  if (body?.forceWriteLive === true) {
    enforcePilotFirewall(dataEnv, 'write_live_portal_orders');
  }
  const requestId = await resolveRequestIdByCodeIfNeeded(env, saToken, dataEnv, rawRequestId, fetcher);
  const claimOnly = isClaimAndReply
    || body?.claimOnly === true
    || String(body?.mode || '').trim().toLowerCase() === 'claim_only';
  const initialPublicReply = isClaimAndReply
    ? sanitizeOpsText(body?.publicReply ?? body?.replyText ?? '', 2000)
    : '';
  const initialInternalNote = isClaimAndReply
    ? sanitizeOpsText(body?.internalNote ?? '', 2000)
    : '';
  const initialOutcome = isClaimAndReply
    ? normalizeAvailabilityOutcome(body?.availabilityOutcome || '')
    : { outcome: '', inquiryResult: '', label: '', defaultStatus: '' };
  const initialMarkDone = isClaimAndReply && body?.markDone === true;

  const bookingDateStamp = stampImmutableBookingDate(nowMs);
  const bookingDate = bookingDateStamp.bookingDate;
  const nowIso = bookingDateStamp.bookedAt;
  const pilotLockDocId = buildPilotClaimLockDocId(requestId);
  const convertLockDocId = buildConvertLockDocId(dataEnv, requestId);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId);
    if (!resolvedReq.exists || !resolvedReq.docData) {
      throw Object.assign(new Error('CTV_REQUEST_NOT_FOUND'), { status: 404, code: 'CTV_REQUEST_NOT_FOUND' });
    }
    const ctvReq = resolvedReq.docData;
    const reqCodeDisplay = sanitizeOpsText(ctvReq.requestCode || requestId, 40);
    const reqType3 = resolveCtvRequestType3(ctvReq, resolvedReq.sourceCollection);

    // Support ticket claim path (TT-XXXXXX in portal_support_requests) — NEVER generates Booking
    if (resolvedReq.sourceCollection === 'portal_support_requests') {
      const existingClaimer = normalizeEmail(
        ctvReq.claimedByEmail || ctvReq.claimedBySalesEmail || ctvReq.assignedSalesEmail || ''
      );
      const existingClaimerName = sanitizeOpsText(
        ctvReq.claimedByName || ctvReq.claimedBySalesName || ctvReq.assignedSalesName || existingClaimer || 'Sales khác',
        80
      );
      const existingClaimedAt = String(ctvReq.claimedAt || '').trim();
      if (existingClaimer && existingClaimer !== actor.email) {
        throw Object.assign(
          new Error(`Yêu cầu đã được ${existingClaimerName} tiếp nhận.`),
          {
            status: 409,
            code: 'ALREADY_CLAIMED_BY_SALES',
            extra: {
              claimedByName: existingClaimerName,
              claimedByEmail: existingClaimer,
              claimedBySalesEmail: existingClaimer,
              claimedAt: existingClaimedAt
            }
          }
        );
      }
      const publicReplies = Array.isArray(ctvReq.publicReplies) ? ctvReq.publicReplies.slice() : [];
      const internalNotes = Array.isArray(ctvReq.internalNotes) ? ctvReq.internalNotes.slice() : [];
      let newReplyId = '';
      if (initialPublicReply) {
        newReplyId = `pub_${publicReplies.length + 1}`;
        publicReplies.push({
          replyId: newReplyId,
          body: initialPublicReply,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          visibleToCtv: true,
          createdAt: nowIso
        });
      }
      if (initialInternalNote) {
        internalNotes.push({
          noteId: `int_${internalNotes.length + 1}`,
          body: initialInternalNote,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          internalOnly: true,
          visibleToCtv: false,
          createdAt: nowIso
        });
      }
      let nextStatus = String(ctvReq.status || 'NEW').toUpperCase() === 'NEW' ? 'IN_PROGRESS' : String(ctvReq.status || 'IN_PROGRESS');
      let nextStatusLabel = nextStatus === 'IN_PROGRESS' ? 'Đang xử lý' : String(ctvReq.statusLabel || 'Đang xử lý');
      if (initialMarkDone) {
        nextStatus = 'RESOLVED';
        nextStatusLabel = 'Đã xử lý';
      }
      const nextClaimedAt = ctvReq.claimedAt || nowIso;
      tx.set('portal_support_requests', requestId, {
        ...ctvReq,
        status: nextStatus,
        statusLabel: nextStatusLabel,
        markedDone: initialMarkDone || ctvReq.markedDone === true,
        claimedByEmail: actor.email,
        claimedBySalesEmail: actor.email,
        claimedByName: actor.name || actor.email,
        claimedBySalesName: actor.name || actor.email,
        claimedAt: nextClaimedAt,
        assignedOwnerEmail: actor.email,
        assignedSalesEmail: actor.email,
        assignedSalesName: actor.name || actor.email,
        publicReplies,
        internalNotes,
        ...(initialPublicReply ? { latestReply: initialPublicReply, latestReplyAt: nowIso, lastRespondedAt: nowIso, lastRespondedBy: actor.email } : {}),
        updatedAt: nowIso
      });
      const ctvEmail = normalizeEmail(ctvReq.ctvEmail || ctvReq.email || '');
      const ctvUid = cleanOpsDocId(ctvReq.ctvUid || '', 128);
      let ctvNotif = null;
      if (ctvEmail || ctvUid) {
        ctvNotif = writeDeterministicNotificationInTx(tx, {
          dataEnv,
          eventId: initialPublicReply ? `${requestId}_${newReplyId}` : `${requestId}_claimed`,
          recipientKey: ctvEmail || ctvUid,
          eventType: initialPublicReply ? 'ctv_request_reply' : 'ctv_request_claimed',
          targetEmail: ctvEmail,
          targetRole: 'ctv',
          audience: 'ctv',
          internalOnly: false,
          requestId,
          title: initialPublicReply ? `Phản hồi yêu cầu ${reqCodeDisplay}` : `Đã tiếp nhận yêu cầu ${reqCodeDisplay}`,
          message: sanitizeOpsText(
            initialPublicReply
              ? `${actor.name || 'Sales Times Travel'}: ${initialPublicReply}`
              : `${actor.name || 'Sales Times Travel'} đã tiếp nhận xử lý yêu cầu ${reqCodeDisplay}.`,
            240
          ),
          linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
          actor,
          nowIso
        });
      }
      appendOpsAuditInTx(tx, {
        actor,
        action: isClaimAndReply ? 'claim_and_reply' : 'claim_ctv_request',
        entityType: 'support_ticket',
        entityId: requestId,
        dataEnv,
        detail: {
          requestId,
          requestCode: reqCodeDisplay,
          assignedSalesEmail: actor.email,
          claimOnly: true,
          publicReplySaved: Boolean(initialPublicReply),
          internalNoteSaved: Boolean(initialInternalNote)
        }
      });
      return {
        httpStatus: 200,
        dataEnv,
        pilotIsolated: dataEnv === 'pilot',
        requestId,
        requestCode: reqCodeDisplay,
        requestType: reqType3,
        status: nextStatus,
        statusLabel: nextStatusLabel,
        claimedByEmail: actor.email,
        claimedByName: actor.name || actor.email,
        claimedAt: nextClaimedAt,
        assignedSalesEmail: actor.email,
        assignedSalesName: actor.name || actor.email,
        publicReplies,
        internalNotes,
        ctvBellNotified: Boolean(ctvNotif?.notificationId),
        ctvNotificationId: ctvNotif?.notificationId || ''
      };
    }

    const pilotLockDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotLockDocId);
    const pilotReplyDocId = buildPilotReplyOverlayDocId(requestId);
    const pilotReplyDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId);
    const convertLockDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, convertLockDocId);
    const lockReadNames = [convertLockDocName];
    if (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders') {
      lockReadNames.push(pilotLockDocName, pilotReplyDocName);
    }
    const lockMap = await tx.batchGet(lockReadNames);
    const convertLockData = lockMap.get(convertLockDocName)?.exists ? lockMap.get(convertLockDocName).data : null;
    const pilotLockData = (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders')
      ? (lockMap.get(pilotLockDocName)?.data || null)
      : null;
    const pilotReplyData = (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders')
      ? (lockMap.get(pilotReplyDocName)?.data || null)
      : null;

    // Atomic duplicate-claim guard on BOTH Pilot and Live (prevents 2 Sales claiming/creating 2 TIMESBK codes)
    const existingOrderCode = String(
      convertLockData?.linkedOrderCode
      || convertLockData?.linkedOpsOrderCode
      || pilotLockData?.linkedOrderCode
      || pilotLockData?.linkedOpsOrderCode
      || ctvReq.linkedOrderCode
      || ctvReq.linkedOpsOrderCode
      || ''
    ).trim().toUpperCase();
    const existingClaimedBy = normalizeEmail(
      pilotLockData?.claimedBySalesEmail
      || pilotLockData?.claimedByEmail
      || ctvReq.claimedBySalesEmail
      || ctvReq.claimedByEmail
      || ctvReq.linkedOpsBy
      || ''
    );
    const existingAssignedBy = normalizeEmail(
      pilotLockData?.assignedSalesEmail
      || ctvReq.assignedSalesEmail
      || ''
    );
    const existingOwnerEmail = existingClaimedBy || (existingAssignedBy && existingAssignedBy !== actor.email ? existingAssignedBy : '');
    const existingOwnerName = sanitizeOpsText(
      pilotLockData?.claimedBySalesName
      || pilotLockData?.assignedSalesName
      || ctvReq.claimedBySalesName
      || ctvReq.claimedByName
      || ctvReq.assignedSalesName
      || existingOwnerEmail
      || 'Sales khác',
      80
    );
    const existingClaimedAt = String(
      pilotLockData?.claimedAt
      || ctvReq.claimedAt
      || ctvReq.linkedOpsOrderAt
      || ''
    ).trim();

    if (existingOrderCode || existingClaimedBy || (existingAssignedBy && existingAssignedBy !== actor.email)) {
      if (claimOnly && !existingOrderCode && existingClaimedBy === actor.email && !initialPublicReply && !initialInternalNote) {
        return {
          httpStatus: 200,
          idempotent: true,
          dataEnv,
          pilotIsolated: dataEnv === 'pilot',
          requestId,
          requestCode: reqCodeDisplay,
          requestType: reqType3,
          status: sanitizeOpsText(pilotLockData?.status || ctvReq.status || 'Đang xử lý', 60),
          claimedByEmail: actor.email,
          claimedByName: actor.name || actor.email,
          claimedAt: existingClaimedAt || nowIso,
          assignedSalesEmail: actor.email,
          assignedSalesName: actor.name || actor.email,
          ctvBellNotified: false
        };
      }
      if (!(claimOnly && !existingOrderCode && existingClaimedBy === actor.email)) {
        throw Object.assign(
          new Error(`Yêu cầu đã được ${existingOwnerName} tiếp nhận${existingOrderCode ? ` (${existingOrderCode})` : ''}.`),
          {
            status: 409,
            code: 'ALREADY_CLAIMED_BY_SALES',
            extra: {
              linkedOrderCode: existingOrderCode,
              linkedOpsOrderCode: existingOrderCode,
              claimedByName: existingOwnerName,
              claimedByEmail: existingOwnerEmail || existingClaimedBy,
              claimedBySalesEmail: existingOwnerEmail || existingClaimedBy,
              claimedAt: existingClaimedAt
            }
          }
        );
      }
    }

    // Claim-only / claim_and_reply mode: atomically assigns Sales & notifies CTV WITHOUT creating TIMESBK yet
    if (claimOnly) {
      const publicReplies = Array.isArray(pilotReplyData?.publicReplies)
        ? pilotReplyData.publicReplies.slice()
        : (Array.isArray(ctvReq.publicReplies) ? ctvReq.publicReplies.slice() : []);
      const internalNotes = Array.isArray(pilotReplyData?.internalNotes)
        ? pilotReplyData.internalNotes.slice()
        : (Array.isArray(ctvReq.internalNotes) ? ctvReq.internalNotes.slice() : []);
      let newReplyId = '';
      if (initialPublicReply) {
        newReplyId = `pub_${publicReplies.length + 1}`;
        publicReplies.push({
          replyId: newReplyId,
          body: initialPublicReply,
          availabilityOutcome: initialOutcome.outcome || '',
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          visibleToCtv: true,
          createdAt: nowIso
        });
      }
      if (initialInternalNote) {
        internalNotes.push({
          noteId: `int_${internalNotes.length + 1}`,
          body: initialInternalNote,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          internalOnly: true,
          visibleToCtv: false,
          createdAt: nowIso
        });
      }
      const nextStatus = initialMarkDone
        ? 'Hoàn thành'
        : (initialOutcome.defaultStatus || 'Đang xử lý');
      const nextClaimedAt = ctvReq.claimedAt || nowIso;

      if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
        tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, {
          ...ctvReq,
          claimedByEmail: actor.email,
          claimedBySalesEmail: actor.email,
          claimedByName: actor.name || actor.email,
          claimedBySalesName: actor.name || actor.email,
          claimedAt: nextClaimedAt,
          claimedVia: isClaimAndReply ? 'claim_and_reply' : 'claim_only',
          assignedSalesEmail: actor.email,
          assignedSalesName: actor.name || actor.email,
          assignmentStatus: 'ASSIGNED',
          status: nextStatus,
          markedDone: initialMarkDone || ctvReq.markedDone === true,
          publicReplies,
          internalNotes,
          ...(initialOutcome.outcome ? {
            availabilityOutcome: initialOutcome.outcome,
            ...(initialOutcome.inquiryResult ? {
              inquiryResult: initialOutcome.inquiryResult,
              inquiryResultLabel: initialOutcome.label,
              inquiryRespondedBy: actor.email,
              inquiryRespondedAt: nowIso
            } : {})
          } : {}),
          ...(initialPublicReply ? { latestReply: initialPublicReply, latestReplyAt: nowIso, lastRespondedAt: nowIso, lastRespondedBy: actor.email } : {}),
          updatedAt: nowIso
        });
      } else if (dataEnv === 'live') {
        const livePatch = {
          claimedByEmail: actor.email,
          claimedBySalesEmail: actor.email,
          claimedByName: actor.name || actor.email,
          claimedBySalesName: actor.name || actor.email,
          claimedAt: nextClaimedAt,
          claimedVia: isClaimAndReply ? 'claim_and_reply' : 'claim_only',
          assignedSalesEmail: actor.email,
          assignedSalesName: actor.name || actor.email,
          assignmentStatus: 'ASSIGNED',
          status: nextStatus,
          updatedAt: nowIso
        };
        if (initialPublicReply || initialInternalNote || initialMarkDone) {
          livePatch.publicReplies = publicReplies;
          livePatch.internalNotes = internalNotes;
          livePatch.markedDone = initialMarkDone || ctvReq.markedDone === true;
          if (initialOutcome.outcome) livePatch.availabilityOutcome = initialOutcome.outcome;
          if (initialPublicReply) {
            livePatch.latestReply = initialPublicReply;
            livePatch.latestReplyAt = nowIso;
            livePatch.lastRespondedAt = nowIso;
            livePatch.lastRespondedBy = actor.email;
          }
        }
        tx.set('portal_orders', requestId, livePatch, { updateMask: Object.keys(livePatch) });
      } else {
        tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotLockDocId, {
          ...(pilotLockData || {}),
          lockId: pilotLockDocId,
          requestId,
          dataEnv: 'pilot',
          action: isClaimAndReply ? 'claim_and_reply' : 'claim_ctv_request',
          claimedVia: isClaimAndReply ? 'claim_and_reply' : 'claim_only',
          claimedByEmail: actor.email,
          claimedBySalesEmail: actor.email,
          claimedByName: actor.name || actor.email,
          claimedBySalesName: actor.name || actor.email,
          claimedAt: nextClaimedAt,
          assignedSalesEmail: actor.email,
          assignedSalesName: actor.name || actor.email,
          status: nextStatus,
          createdAt: pilotLockData?.createdAt || nowIso,
          updatedAt: nowIso
        });
        if (initialPublicReply || initialInternalNote || initialMarkDone || initialOutcome.outcome) {
          tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId, {
            ...(pilotReplyData || {}),
            overlayId: pilotReplyDocId,
            requestId,
            dataEnv: 'pilot',
            action: isClaimAndReply ? 'claim_and_reply' : 'claim_ctv_request',
            status: nextStatus,
            markedDone: initialMarkDone || pilotReplyData?.markedDone === true,
            publicReplies,
            internalNotes,
            ...(initialOutcome.outcome ? {
              availabilityOutcome: initialOutcome.outcome,
              ...(initialOutcome.inquiryResult ? {
                inquiryResult: initialOutcome.inquiryResult,
                inquiryResultLabel: initialOutcome.label,
                inquiryRespondedBy: actor.email,
                inquiryRespondedAt: nowIso
              } : {})
            } : {}),
            ...(initialPublicReply ? {
              latestReply: initialPublicReply,
              latestReplyAt: nowIso,
              firstRespondedAt: pilotReplyData?.firstRespondedAt || ctvReq.firstRespondedAt || nowIso,
              lastRespondedAt: nowIso,
              lastRespondedBy: actor.email
            } : {}),
            createdAt: pilotReplyData?.createdAt || nowIso,
            updatedAt: nowIso
          });
        }
      }

      const ctvEmail = normalizeEmail(body?.ctvEmail || ctvReq.ctvEmail || '');
      const ctvUid = cleanOpsDocId(body?.ctvUid || ctvReq.ctvUid || '', 128);
      let ctvNotif = null;
      if (ctvEmail || ctvUid) {
        ctvNotif = writeDeterministicNotificationInTx(tx, {
          dataEnv,
          eventId: initialPublicReply ? `${requestId}_${newReplyId}` : `${requestId}_claimed`,
          recipientKey: ctvEmail || ctvUid,
          eventType: initialPublicReply ? 'ctv_request_reply' : 'ctv_request_claimed',
          targetEmail: ctvEmail,
          targetRole: 'ctv',
          audience: 'ctv',
          internalOnly: false,
          requestId,
          title: initialPublicReply ? `Phản hồi yêu cầu ${reqCodeDisplay}` : `Đã tiếp nhận yêu cầu ${reqCodeDisplay}`,
          message: sanitizeOpsText(
            initialPublicReply
              ? `${actor.name || 'Sales Times Travel'}: ${initialPublicReply}`
              : `${actor.name || 'Sales Times Travel'} đã tiếp nhận xử lý yêu cầu ${reqCodeDisplay}.`,
            240
          ),
          linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
          actor,
          nowIso
        });
      }

      appendOpsAuditInTx(tx, {
        actor,
        action: isClaimAndReply ? 'claim_and_reply' : 'claim_ctv_request',
        entityType: 'ctv_request',
        entityId: requestId,
        dataEnv,
        detail: {
          requestId,
          requestCode: reqCodeDisplay,
          claimOnly: true,
          assignedSalesEmail: actor.email,
          publicReplySaved: Boolean(initialPublicReply),
          internalNoteSaved: Boolean(initialInternalNote),
          ctvNotificationId: ctvNotif?.notificationId || ''
        }
      });

      return {
        httpStatus: 200,
        dataEnv,
        pilotIsolated: dataEnv === 'pilot',
        requestId,
        requestCode: reqCodeDisplay,
        requestType: reqType3,
        status: nextStatus,
        claimedByEmail: actor.email,
        claimedByName: actor.name || actor.email,
        claimedAt: nextClaimedAt,
        assignedSalesEmail: actor.email,
        assignedSalesName: actor.name || actor.email,
        publicReplies,
        internalNotes,
        ctvBellNotified: Boolean(ctvNotif?.notificationId),
        ctvNotificationId: ctvNotif?.notificationId || ''
      };
    }

    if (reqType3 === 'urgent_support' || reqType3 === 'feedback_support') {
      throw Object.assign(
        new Error('Yêu cầu Thông tin gấp hoặc Góp ý & hỗ trợ chỉ xử lý phản hồi và hoàn tất, tuyệt đối không sinh Booking.'),
        { status: 400, code: 'SUPPORT_REQUEST_NO_BOOKING', extra: { requestId, requestType: reqType3 } }
      );
    }

    const reqKind = resolveCtvRequestKind(ctvReq);
    if (reqKind === 'ROOM_INQUIRY' && body?.forceClaim !== true) {
      throw Object.assign(
        new Error('Yêu cầu hỏi phòng chỉ xử lý bằng phản hồi Còn phòng / Hết phòng / Có thay đổi, không tự sinh mã TIMESBK.'),
        { status: 400, code: 'INQUIRY_CANNOT_BE_CLAIMED_AS_ORDER' }
      );
    }

    const rawItemsInput = buildDefaultItemsFromCtvRequest(ctvReq, body);
    const roomsErr = validateItemsRoomsCountOrError(rawItemsInput, corsHeaders);
    if (roomsErr) {
      throw Object.assign(new Error('Số phòng phải là số nguyên dương lớn hơn 0.'), {
        status: 400,
        code: 'INVALID_ROOMS_COUNT'
      });
    }
    const supplierCodes = Array.from(new Set(
      rawItemsInput.map((it) => cleanOpsDocId(it?.supplierCode || '', 40).toUpperCase()).filter(Boolean)
    ));
    const sourceQuoteCode = cleanOpsDocId(body?.sourceQuoteCode || ctvReq.quoteCode || ctvReq.sourceQuoteCode || '', 32).toUpperCase();
    const quoteIdxDocId = sourceQuoteCode ? buildLookupIndexDocId('bg', sourceQuoteCode) : '';

    const extraReadNames = supplierCodes.map((sc) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, sc));
    const quoteIdxDocName = quoteIdxDocId ? fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, quoteIdxDocId) : '';
    if (quoteIdxDocName) extraReadNames.push(quoteIdxDocName);
    const extraMap = extraReadNames.length ? await tx.batchGet(extraReadNames) : new Map();

    const supplierLookup = new Map();
    for (const sc of supplierCodes) {
      const snap = extraMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, sc));
      if (snap?.exists && snap.data) supplierLookup.set(sc, snap.data);
    }

    const orderType = normalizeOrderType(body?.orderType, rawItemsInput);
    const orderCode = orderType === OPS_ORDER_TYPES.BOOKING
      ? await allocateBookingOrderCodeInTx(tx, env, dataEnv, nowMs)
      : await nextOpsCounterInTx(tx, env, dataEnv, prefixForOrderType(orderType));
    const canonicalLoyaltyKey = buildCanonicalLoyaltyKey(requestId, orderCode);

    const guestRepName = sanitizeOpsText(
      body?.guestRepName || ctvReq.guestRepName || ctvReq.customerName || 'Khách đại diện',
      120
    );
    const normalizedItems = rawItemsInput.map((raw, idx) => {
      const itemId = cleanOpsDocId(raw?.itemId || `${orderCode}_i${idx + 1}`, 96);
      return normalizeItemInput(raw, { orderCode, itemId, supplierLookup, nowIso });
    });

    const branch = sanitizeOpsText(body?.branch || actor.branch || 'Đà Nẵng', 40);
    const branchCode = formatCanonicalBranchCode(body?.branchCode || branch || actor.branchCode || '');
    const preservedCheckIn = normalizeIsoDate(body?.checkIn || ctvReq.checkIn || ctvReq.fromDate || normalizedItems[0]?.checkIn || '');
    const preservedCheckOut = normalizeIsoDate(body?.checkOut || ctvReq.checkOut || ctvReq.toDate || normalizedItems[0]?.checkOut || '');
    const totalReceivable = Math.max(
      0,
      Math.round(Number(body?.totalReceivable ?? ctvReq.baseCtvTotal ?? ctvReq.totalReceivable ?? 0) || 0)
    );
    const quotedClientSellingTotal = Math.max(
      0,
      Math.round(Number(body?.quotedClientSellingTotal ?? ctvReq.clientSellingTotal ?? ctvReq.quotedClientSellingTotal ?? 0) || 0)
    );

    const claimCtvUid = cleanOpsDocId(body?.ctvUid || ctvReq.ctvUid || '', 128);
    const claimLoyaltySnap = await resolveOrderLoyaltySnapshotInTx(tx, env, {
      dataEnv,
      ctvUid: claimCtvUid,
      sourceChannel: body?.sourceChannel || ctvReq.sourceChannel || 'web',
      sourceCtvRequestId: requestId,
      bookingDate: bookingDate || bookingDateStamp.bookedDate,
      createdAt: nowIso,
      nowMs
    });

    const baseOrder = {
      orderCode,
      dataEnv,
      orderType,
      guestRepName,
      guestPhone: normalizeVnPhone(body?.guestPhone || ctvReq.guestPhone || ''),
      customerId: cleanOpsDocId(body?.customerId || ctvReq.customerId || '', 64),
      customerType: normalizeCustomerTypeV6812(body?.customerType || ctvReq.customerType || 'CTV'),
      ctvUid: claimCtvUid,
      ctvName: sanitizeOpsText(body?.ctvName || ctvReq.ctvName || '', 120),
      ctvProfileCode: cleanOpsDocId(body?.ctvProfileCode || ctvReq.ctvProfileCode || '', 32).toUpperCase(),
      ctvUnidentified: Boolean(body?.ctvUnidentified === true),
      ctvEmail: normalizeEmail(body?.ctvEmail || ctvReq.ctvEmail || ''),
      ctvPhone: normalizeVnPhone(body?.ctvPhone || ctvReq.ctvPhone || ''),
      sourceQuoteCode,
      sourceQuoteVersion: sanitizeOpsText(body?.sourceQuoteVersion || ctvReq.quoteVersion || '', 40),
      quotedClientSellingTotal,
      salesEmail: actor.email,
      salesName: actor.name,
      salesStaffId: sanitizeOpsText(actor.staffId || '', 16).toUpperCase(),
      claimedBySalesEmail: actor.email,
      claimedAt: nowIso,
      branch,
      branchCode,
      checkIn: preservedCheckIn,
      checkOut: preservedCheckOut,
      bookingDate,
      bookedDate: bookingDateStamp.bookedDate,
      bookedAt: bookingDateStamp.bookedAt,
      bookedDateTimeVn: bookingDateStamp.bookedDateTimeVn,
      totalReceivable,
      actualReceived: 0,
      actualPaid: 0,
      allotmentTag: sanitizeOpsText(body?.allotmentTag || '', 40),
      internalNote: sanitizeOpsText(body?.internalNote || ctvReq.summary || ctvReq.note || '', 1200),
      sourceCtvRequestId: requestId,
      sourceRequestCollection: resolvedReq.sourceCollection,
      canonicalLoyaltyKey,
      ...claimLoyaltySnap,
      loyaltySyncState: OPS_LOYALTY_STATES.NONE,
      loyaltyCycle: 1,
      isLocked: false,
      commissionStatus: 'pending',
      deleteRequested: false,
      isDeleted: false,
      cancelHistory: [],
      hasPendingCancelRequest: false,
      ...(dataEnv === 'pilot' ? {
        pilotSimulatedLink: {
          sourceCtvRequestId: requestId,
          sourceCollection: resolvedReq.sourceCollection,
          pilotLockDocId,
          livePortalTouched: false
        }
      } : {}),
      createdVia: 'claim_ctv_request',
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      createdDateVn: getVnDateParts(Date.parse(nowIso) || Date.now()).isoDate,
      updatedAt: nowIso
    };

    const { order: computedOrder, items: computedItems } = buildOrderWithSummary(baseOrder, normalizedItems);
    for (const item of computedItems) {
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, item.itemId, item);
    }

    const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: true });

    if (sourceQuoteCode && quoteIdxDocId) {
      const prevQuoteIdx = extraMap.get(quoteIdxDocName)?.data || {};
      const prevLinked = Array.isArray(prevQuoteIdx.linkedOrderCodes) ? prevQuoteIdx.linkedOrderCodes.filter(Boolean) : [];
      tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, quoteIdxDocId, {
        ...prevQuoteIdx,
        indexId: quoteIdxDocId,
        kind: prevQuoteIdx.kind || 'quote_code',
        quoteCode: sourceQuoteCode,
        dataEnv,
        linkedOrderCode: orderCode,
        linkedOrderCodes: Array.from(new Set([...prevLinked, orderCode])),
        linkedOrderAt: nowIso,
        linkedOrderBy: actor.email,
        updatedAt: nowIso
      });
    }

    // Atomic claim lock:
    // - ops_pilot_ctv_requests: lock directly on pilot request doc
    // - portal_orders on Pilot: lock on shared ops_idempotency doc (ZERO writes to live portal_orders!)
    // - portal_orders on Live: lock directly on portal_orders
    if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, {
        ...ctvReq,
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        linkedOpsOrderAt: nowIso,
        linkedOpsBy: actor.email,
        claimedVia: 'claim_ctv_request',
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: nowIso,
        assignedSalesEmail: actor.email,
        assignedSalesName: actor.name,
        assignmentStatus: 'ASSIGNED',
        status: 'Đang xử lý',
        updatedAt: nowIso
      });
    } else if (dataEnv === 'live') {
      tx.set('portal_orders', requestId, {
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        linkedOpsOrderAt: nowIso,
        linkedOpsBy: actor.email,
        claimedVia: 'claim_ctv_request',
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: nowIso,
        assignedSalesEmail: actor.email,
        assignedSalesName: actor.name,
        assignmentStatus: 'ASSIGNED',
        status: 'Đang xử lý',
        updatedAt: nowIso
      }, {
        updateMask: [
          'linkedOrderCode',
          'linkedOpsOrderCode',
          'linkedOpsOrderAt',
          'linkedOpsBy',
          'claimedVia',
          'claimedBySalesEmail',
          'claimedBySalesName',
          'claimedAt',
          'assignedSalesEmail',
          'assignedSalesName',
          'assignmentStatus',
          'status',
          'updatedAt'
        ]
      });
    } else {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotLockDocId, {
        lockId: pilotLockDocId,
        requestId,
        dataEnv: 'pilot',
        action: 'claim_ctv_request',
        claimedVia: 'claim_ctv_request',
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: nowIso,
        assignedSalesEmail: actor.email,
        assignedSalesName: actor.name,
        status: 'Đang xử lý',
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }

    const ctvEmail = normalizeEmail(body?.ctvEmail || ctvReq.ctvEmail || '');
    const ctvUid = cleanOpsDocId(body?.ctvUid || ctvReq.ctvUid || '', 128);
    let ctvNotif = null;
    if (ctvEmail || ctvUid) {
      ctvNotif = writeDeterministicNotificationInTx(tx, {
        dataEnv,
        eventId: `${requestId}_claimed`,
        recipientKey: ctvEmail || ctvUid,
        eventType: 'ctv_request_claimed',
        targetEmail: ctvEmail,
        targetRole: 'ctv',
        audience: 'ctv',
        internalOnly: false,
        orderCode,
        requestId,
        title: `Đã tiếp nhận yêu cầu ${reqCodeDisplay}`,
        message: sanitizeOpsText(`${actor.name || 'Sales Times Travel'} đã tiếp nhận yêu cầu ${reqCodeDisplay} (mã đơn ${orderCode}).`, 240),
        linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'claim_ctv_request',
      entityType: 'order',
      entityId: orderCode,
      dataEnv,
      detail: {
        requestId,
        requestCode: reqCodeDisplay,
        sourceCollection: resolvedReq.sourceCollection,
        orderCode,
        sourceQuoteCode,
        firstItemId: computedItems[0]?.itemId || '',
        ctvNotificationId: ctvNotif?.notificationId || '',
        pilotIsolated: dataEnv === 'pilot'
      }
    });

    return {
      httpStatus: 201,
      dataEnv,
      pilotIsolated: dataEnv === 'pilot',
      requestId,
      requestCode: reqCodeDisplay,
      status: 'Đang xử lý',
      assignedSalesEmail: actor.email,
      assignedSalesName: actor.name || actor.email,
      ctvBellNotified: Boolean(ctvNotif?.notificationId),
      ctvNotificationId: ctvNotif?.notificationId || '',
      orderCode,
      linkedOrderCode: orderCode,
      order: stripActualPaidForActor(finalOrder, actor),
      items: computedItems,
      firstItemId: computedItems[0]?.itemId || ''
    };
  }, { fetcher });

  const { httpStatus, ...payload } = txOut;
  return jsonResponse({ ok: true, ...payload }, httpStatus || 201, corsHeaders);
}

async function handleListCtvRequests(env, saToken, actor, body, config, fetcher, corsHeaders, contextNowMs = Date.now()) {
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : contextNowMs;
  const isUnified = body?.unified === true;
  const rawStatusFilter = String(body?.statusFilter || body?.status || (isUnified ? 'actionable' : 'pending')).trim().toLowerCase();
  const statusFilter = rawStatusFilter === 'needs_action' ? 'actionable' : rawStatusFilter;
  const kindFilter = String(body?.requestKind || 'all').trim().toUpperCase();
  const rawCategory = String(body?.category || '').trim().toLowerCase();
  const searchQuery = String(body?.search ?? body?.q ?? body?.query ?? '').trim();
  const isYcBookingFilter = rawCategory === 'yc_booking' || rawCategory === 'yc' || rawCategory === 'booking';
  const isTtSupportFilter = rawCategory === 'tt' || rawCategory === 'tt_support' || rawCategory === 'support_feedback';
  const categoryFilter = isTtSupportFilter
    ? CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK
    : (rawCategory && rawCategory !== 'all' && !isYcBookingFilter
      ? normalizeCtvRequestCategory(rawCategory, '')
      : '');
  const includeSupport = Boolean(
    isUnified
    || body?.includeSupport === true
    || categoryFilter === CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK
    || rawCategory === 'all'
    || Boolean(searchQuery)
  );
  const limit = Math.min(500, Math.max(1, Math.floor(Number(body?.limit) || 200)));

  // Strict environment isolation (0% Pilot <-> Live leakage):
  // - Pilot reads ops_pilot_ctv_requests (plus optional support tickets tagged dataEnv='pilot')
  // - Live reads portal_orders excluding pilot-tagged docs (plus optional support tickets tagged dataEnv='live')
  const primaryCollection = dataEnv === 'pilot'
    ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS
    : 'portal_orders';

  const [listedPrimary, listedSupport] = await Promise.all([
    fsListCollection(env, saToken, primaryCollection, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    includeSupport
      ? fsListCollection(env, saToken, 'portal_support_requests', { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }))
      : Promise.resolve({ docs: [] })
  ]);

  const rawDocs = (Array.isArray(listedPrimary?.docs) ? listedPrimary.docs : []).filter((doc) => {
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) return false;
    if (dataEnv === 'live') {
      return d.dataEnv !== 'pilot' && d.isPilotTest !== true;
    }
    return !d.dataEnv || d.dataEnv === 'pilot' || d.isPilotTest === true;
  });

  // Sort newest first BEFORE chunked overlay batchGet (removes old slice(0, 50) truncation!)
  rawDocs.sort((a, b) => String(b?.data?.createdAt || '').localeCompare(String(a?.data?.createdAt || '')));

  // Overlay any Pilot idempotency locks/responses/replies in chunks of 30 (no slice(0, 50) cutoff)
  const pilotOverlayMap = new Map();
  if (dataEnv === 'pilot' && rawDocs.length > 0) {
    const allIds = rawDocs.map((d) => cleanOpsDocId(d?.id || '', 128)).filter(Boolean);
    for (let i = 0; i < allIds.length; i += 30) {
      const chunkIds = allIds.slice(i, i + 30);
      const overlayDocNames = [];
      for (const rid of chunkIds) {
        overlayDocNames.push(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotClaimLockDocId(rid)));
        overlayDocNames.push(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotInquiryResponseDocId(rid)));
        overlayDocNames.push(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotReplyOverlayDocId(rid)));
      }
      const oMap = overlayDocNames.length
        ? await fsBatchGetDocs(env, saToken, overlayDocNames, null, fetcher).catch(() => new Map())
        : new Map();
      for (const rid of chunkIds) {
        const claimSnap = oMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotClaimLockDocId(rid)));
        const inqSnap = oMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotInquiryResponseDocId(rid)));
        const replySnap = oMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotReplyOverlayDocId(rid)));
        if (claimSnap?.exists || inqSnap?.exists || replySnap?.exists) {
          pilotOverlayMap.set(rid, {
            claim: claimSnap?.exists ? claimSnap.data : null,
            inquiry: inqSnap?.exists ? inqSnap.data : null,
            reply: replySnap?.exists ? replySnap.data : null
          });
        }
      }
    }
  }

  let pendingCount = 0;
  let inquiryPendingCount = 0;
  let bookingPendingCount = 0;
  let supportPendingCount = 0;
  let actionableCount = 0;
  let unassignedCount = 0;
  let overdue30mCount = 0;
  let ycCount = 0;
  let ttCount = 0;
  const typeCounts = { all: 0, booking_inquiry: 0, urgent_support: 0, feedback_support: 0 };
  const allVisible = [];

  for (const doc of rawDocs) {
    const requestId = cleanOpsDocId(doc?.id || '', 128);
    if (!requestId) continue;
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    const overlay = pilotOverlayMap.get(requestId) || null;
    const claimOv = overlay?.claim || null;
    const inqOv = overlay?.inquiry || null;
    const replyOv = overlay?.reply || null;

    const requestKind = resolveCtvRequestKind(d);
    const category = normalizeCtvRequestCategory(
      d.category || d.requestCategory || (requestKind === 'ROOM_INQUIRY' ? CTV_REQUEST_CATEGORIES.ROOM_INQUIRY : CTV_REQUEST_CATEGORIES.BOOKING_REQUEST)
    );
    const linkedOpsOrderCode = String(claimOv?.linkedOrderCode || claimOv?.linkedOpsOrderCode || d.linkedOrderCode || d.linkedOpsOrderCode || '').trim().toUpperCase();
    const claimedBySalesEmail = normalizeEmail(claimOv?.claimedBySalesEmail || d.claimedBySalesEmail || d.linkedOpsBy || '');
    const claimedBySalesName = sanitizeOpsText(claimOv?.claimedBySalesName || d.claimedBySalesName || '', 80);
    const claimedAt = String(claimOv?.claimedAt || d.claimedAt || d.linkedOpsOrderAt || '');
    const inquiryResult = String(inqOv?.inquiryResult || d.inquiryResult || '').trim().toUpperCase();
    const inquiryResultLabel = sanitizeOpsText(
      inqOv?.inquiryResultLabel || d.inquiryResultLabel || INQUIRY_RESULT_LABELS[inquiryResult] || '',
      60
    );
    const inquiryNote = sanitizeOpsText(inqOv?.inquiryNote || d.inquiryNote || '', 1000);
    const inquiryRespondedBy = normalizeEmail(inqOv?.inquiryRespondedBy || d.inquiryRespondedBy || '');
    const inquiryRespondedAt = String(inqOv?.inquiryRespondedAt || d.inquiryRespondedAt || '');
    const publicReplies = Array.isArray(replyOv?.publicReplies)
      ? replyOv.publicReplies
      : (Array.isArray(d.publicReplies) ? d.publicReplies : []);
    const internalNotes = Array.isArray(replyOv?.internalNotes)
      ? replyOv.internalNotes
      : (Array.isArray(d.internalNotes) ? d.internalNotes : []);
    const markedDone = Boolean(replyOv?.markedDone === true || d.markedDone === true);
    const status = sanitizeOpsText(
      replyOv?.status || claimOv?.status || inqOv?.status || d.status || (requestKind === 'ROOM_INQUIRY' ? 'Chờ kiểm phòng' : 'Mới nhận'),
      60
    );

    const assignedSalesEmail = normalizeEmail(claimOv?.assignedSalesEmail || d.assignedSalesEmail || d.salesEmail || '');
    const visibilityDoc = {
      ...d,
      assignedSalesEmail,
      claimedBySalesEmail,
      branchCode: d.branchCode || d.branch || ''
    };
    // Strict visibility guard (#17.3 & #9): normal Sales sees ONLY their own assigned/claimed requests
    // (hides unassigned requests and hides requests claimed/assigned to another Sales).
    if (!isCtvRequestVisibleToSales(visibilityDoc, actor)) {
      continue;
    }

    const lifecycle = computeRequestLifecycleAndOverdue({
      requestKind,
      category,
      status,
      linkedOrderCode: linkedOpsOrderCode,
      linkedOpsOrderCode,
      claimedBySalesEmail,
      assignedSalesEmail,
      publicReplies,
      inquiryResult,
      inquiryRespondedAt,
      markedDone,
      lastRespondedAt: replyOv?.lastRespondedAt || d.lastRespondedAt || '',
      createdAt: d.createdAt || ''
    }, nowMs);

    if (lifecycle.isPending) {
      pendingCount += 1;
      if (requestKind === 'ROOM_INQUIRY') inquiryPendingCount += 1;
      else bookingPendingCount += 1;
    }
    if (lifecycle.isActionable) actionableCount += 1;
    if (lifecycle.isActionable && lifecycle.isUnassigned) unassignedCount += 1;
    if (lifecycle.isOverdue30m) overdue30mCount += 1;
    ycCount += 1;
    const requestType = resolveCtvRequestType3(d, primaryCollection);
    typeCounts.all += 1;
    typeCounts[requestType] = (typeCounts[requestType] || 0) + 1;

    const requestCode = sanitizeOpsText(d.requestCode || requestId, 40);
    const ctvPhone = normalizeVnPhone(d.ctvPhone || d.phone || '');
    const ctvZalo = sanitizeOpsText(d.ctvZalo || d.zalo || ctvPhone, 32);

    allVisible.push({
      requestId,
      legacyRequestId: sanitizeOpsText(d.legacyRequestId || requestId, 80),
      requestCode,
      codeKind: parseUnifiedRequestCode(requestCode).kind,
      category,
      requestCategory: category,
      requestType,
      priority: sanitizeOpsText(d.priority || 'normal', 24),
      requestKind,
      channel: sanitizeOpsText(d.channel || d.lastChannel || 'web', 24),
      dataEnv,
      status,
      lifecycleStatus: lifecycle.lifecycleStatus,
      isPending: lifecycle.isPending,
      isActionable: lifecycle.isActionable,
      isUnassigned: lifecycle.isUnassigned,
      isOverdue30m: lifecycle.isOverdue30m,
      overdueMinutes: lifecycle.overdueMinutes,
      quoteCode: cleanOpsDocId(d.quoteCode || d.sourceQuoteCode || '', 32).toUpperCase(),
      relatedOrderCode: cleanOpsDocId(d.relatedOrderCode || linkedOpsOrderCode || '', 40).toUpperCase(),
      hotelName: sanitizeOpsText(d.hotelName || d.productTitle || '', 160),
      roomName: sanitizeOpsText(d.roomName || d.roomSummary || '', 160),
      checkIn: normalizeIsoDate(d.checkIn || d.fromDate || ''),
      checkOut: normalizeIsoDate(d.checkOut || d.toDate || ''),
      roomsCount: Math.max(1, Number(d.roomsCount || d.rooms || 1) || 1),
      adults: Math.max(0, Number(d.adults ?? 2) || 0),
      children: Math.max(0, Number(d.children ?? 0) || 0),
      guestRepName: sanitizeOpsText(d.guestRepName || d.guestName || d.customerName || '', 120),
      guestPhone: normalizeVnPhone(d.guestPhone || ''),
      ctvUid: cleanOpsDocId(d.ctvUid || '', 128),
      ctvName: sanitizeOpsText(d.ctvName || d.name || '', 120),
      ctvProfileCode: cleanOpsDocId(d.ctvProfileCode || '', 32).toUpperCase(),
      ctvEmail: normalizeEmail(d.ctvEmail || d.email || ''),
      ctvPhone,
      ctvZalo,
      assignedSalesEmail,
      assignedSalesName: sanitizeOpsText(claimOv?.assignedSalesName || d.assignedSalesName || '', 80),
      baseCtvTotal: Math.max(0, Math.round(Number(d.baseCtvTotal ?? d.totalReceivable ?? d.totalVnd ?? 0) || 0)),
      clientSellingTotal: Math.max(0, Math.round(Number(d.clientSellingTotal ?? d.quotedClientSellingTotal ?? 0) || 0)),
      summary: sanitizeOpsText(d.summary || d.note || d.notes || '', 600),
      linkedOrderCode: linkedOpsOrderCode,
      linkedOpsOrderCode,
      claimedByEmail: claimedBySalesEmail,
      claimedByName: claimedBySalesName,
      claimedBySalesEmail,
      claimedBySalesName,
      claimedAt,
      availabilityOutcome: sanitizeOpsText(replyOv?.availabilityOutcome || d.availabilityOutcome || '', 32),
      replyTemplateKey: sanitizeOpsText(replyOv?.replyTemplateKey || d.replyTemplateKey || '', 40),
      inquiryResult,
      inquiryResultLabel,
      inquiryNote,
      inquiryRespondedBy,
      inquiryRespondedAt,
      publicReplies,
      internalNotes,
      markedDone,
      createdAt: String(d.createdAt || ''),
      updatedAt: String(replyOv?.updatedAt || claimOv?.updatedAt || d.updatedAt || '')
    });
  }

  // Merge support_feedback tickets from portal_support_requests when requested
  if (includeSupport) {
    const supportDocs = Array.isArray(listedSupport?.docs) ? listedSupport.docs : [];
    for (const sDoc of supportDocs) {
      const rid = cleanOpsDocId(sDoc?.id || '', 128);
      if (!rid) continue;
      const d = sDoc?.data && typeof sDoc.data === 'object' ? sDoc.data : {};
      if (d.isDeleted === true) continue;
      if (!isSupportRequestInEnv(d, dataEnv)) continue;
      const recEnv = normalizeSupportRequestEnv(d);

      const assignedOwnerEmail = normalizeEmail(d.assignedOwnerEmail || d.assignedSalesEmail || '');
      const claimedByEmail = normalizeEmail(d.claimedByEmail || d.claimedBySalesEmail || '');
      const ownerTeam = String(d.ownerTeam || '').trim().toLowerCase();
      const canSeeSupport = Boolean(
        actor.isSuperAdmin
        || actor.isFounderViewer
        || actor.isManager
        || actor.isOperator
        || actor.canViewAllBranches
        || (ownerTeam === 'product' && actor.isProduct)
        || (assignedOwnerEmail && assignedOwnerEmail === String(actor.email || '').toLowerCase())
        || (claimedByEmail && claimedByEmail === String(actor.email || '').toLowerCase())
      );
      if (!canSeeSupport) continue;

      const publicReplies = Array.isArray(d.publicReplies) ? d.publicReplies : [];
      const internalNotes = Array.isArray(d.internalNotes) ? d.internalNotes : [];
      const requestType = resolveCtvRequestType3(d, 'portal_support_requests');
      const lifecycle = computeRequestLifecycleAndOverdue({
        requestKind: 'SUPPORT_FEEDBACK',
        category: CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK,
        status: d.status || 'NEW',
        claimedByEmail,
        assignedOwnerEmail,
        publicReplies,
        markedDone: d.markedDone === true,
        lastRespondedAt: d.lastRespondedAt || '',
        createdAt: d.createdAt || ''
      }, nowMs);

      if (lifecycle.isPending) {
        pendingCount += 1;
        supportPendingCount += 1;
      }
      if (lifecycle.isActionable) actionableCount += 1;
      if (lifecycle.isActionable && lifecycle.isUnassigned) unassignedCount += 1;
      if (lifecycle.isOverdue30m) overdue30mCount += 1;
      ttCount += 1;
      typeCounts.all += 1;
      typeCounts[requestType] = (typeCounts[requestType] || 0) + 1;

      const requestCode = sanitizeOpsText(d.requestCode || rid, 40);
      const ctvPhone = normalizeVnPhone(d.ctvPhone || d.phone || '');
      const ctvZalo = sanitizeOpsText(d.ctvZalo || d.zalo || ctvPhone, 32);

      allVisible.push({
        requestId: rid,
        legacyRequestId: rid,
        requestCode,
        codeKind: parseUnifiedRequestCode(requestCode).kind,
        category: CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK,
        requestCategory: 'SUPPORT',
        requestType,
        priority: sanitizeOpsText(d.priority || (requestType === 'urgent_support' ? 'urgent' : 'normal'), 24),
        requestKind: 'SUPPORT_FEEDBACK',
        typeId: sanitizeOpsText(d.typeId || 'other_support', 40),
        channel: sanitizeOpsText(d.channel || 'web', 24),
        dataEnv: recEnv,
        status: sanitizeOpsText(d.status || 'NEW', 40),
        statusLabel: sanitizeOpsText(d.statusLabel || d.status || 'Mới nhận', 60),
        lifecycleStatus: lifecycle.lifecycleStatus,
        isPending: lifecycle.isPending,
        isActionable: lifecycle.isActionable,
        isUnassigned: lifecycle.isUnassigned,
        isOverdue30m: lifecycle.isOverdue30m,
        overdueMinutes: lifecycle.overdueMinutes,
        title: sanitizeOpsText(d.title || d.subject || '', 160),
        hotelName: sanitizeOpsText(d.hotelName || d.title || '', 160),
        relatedOrderCode: cleanOpsDocId(d.relatedOrderCode || d.orderCode || '', 40).toUpperCase(),
        ctvUid: cleanOpsDocId(d.ctvUid || '', 128),
        ctvName: sanitizeOpsText(d.ctvName || d.name || '', 120),
        ctvEmail: normalizeEmail(d.ctvEmail || d.email || ''),
        ctvPhone,
        ctvZalo,
        ownerTeam,
        ownerLabel: sanitizeOpsText(d.ownerLabel || '', 80),
        assignedOwnerEmail,
        assignedSalesEmail: assignedOwnerEmail,
        assignedSalesName: sanitizeOpsText(d.assignedSalesName || d.ownerLabel || '', 80),
        claimedByEmail,
        claimedBySalesEmail: claimedByEmail,
        claimedByName: sanitizeOpsText(d.claimedByName || d.claimedBySalesName || '', 80),
        claimedAt: String(d.claimedAt || ''),
        linkedOrderCode: '',
        linkedOpsOrderCode: '',
        slaMinutes: Number(d.slaMinutes || 0) || 0,
        slaDueAt: String(d.slaDueAt || ''),
        publicReplies,
        internalNotes,
        markedDone: lifecycle.lifecycleStatus === 'done',
        summary: sanitizeOpsText(d.summary || d.message || d.notes || '', 600),
        createdAt: String(d.createdAt || ''),
        updatedAt: String(d.updatedAt || '')
      });
    }
  }

  let filtered = allVisible;
  if (statusFilter === 'actionable') {
    filtered = filtered.filter((r) => r.isActionable);
  } else if (statusFilter === 'unassigned') {
    filtered = filtered.filter((r) => r.isUnassigned && r.isActionable);
  } else if (statusFilter === 'overdue_30m') {
    filtered = filtered.filter((r) => r.isOverdue30m);
  } else if (statusFilter === 'waiting_confirm') {
    filtered = filtered.filter((r) => /chờ khách chốt|chờ ctv/i.test(String(r.status || r.statusLabel || '')));
  } else if (statusFilter === 'claimed') {
    filtered = filtered.filter((r) => Boolean(r.claimedBySalesEmail) || r.lifecycleStatus === 'in_progress');
  } else if (statusFilter === 'pending') {
    filtered = filtered.filter((r) => r.lifecycleStatus === 'pending');
  } else if (statusFilter === 'in_progress') {
    filtered = filtered.filter((r) => r.lifecycleStatus === 'in_progress');
  } else if (statusFilter === 'done') {
    filtered = filtered.filter((r) => r.lifecycleStatus === 'done');
  }

  if (kindFilter === 'ROOM_INQUIRY' || kindFilter === 'CONFIRM_BOOKING' || kindFilter === 'SUPPORT_FEEDBACK') {
    filtered = filtered.filter((r) => r.requestKind === kindFilter);
  }
  const typeFilterRaw = String(body?.requestType || body?.typeFilter || '').trim().toLowerCase();
  if (typeFilterRaw === 'booking_inquiry' || typeFilterRaw === 'quote_booking') {
    filtered = filtered.filter((r) => r.requestType === 'booking_inquiry');
  } else if (typeFilterRaw === 'urgent_support') {
    filtered = filtered.filter((r) => r.requestType === 'urgent_support');
  } else if (typeFilterRaw === 'feedback_support') {
    filtered = filtered.filter((r) => r.requestType === 'feedback_support');
  }
  if (isYcBookingFilter) {
    filtered = filtered.filter((r) => r.requestKind !== 'SUPPORT_FEEDBACK');
  } else if (categoryFilter) {
    filtered = filtered.filter((r) => r.category === categoryFilter);
  }
  const assigneeFilter = String(body?.assignee || body?.assignedSalesEmail || '').trim().toLowerCase();
  if (assigneeFilter && assigneeFilter !== 'all') {
    if (assigneeFilter === 'unassigned') {
      filtered = filtered.filter((r) => r.isUnassigned);
    } else if (assigneeFilter === 'product' || assigneeFilter === '__product__') {
      filtered = filtered.filter((r) => String(r.ownerTeam || '').toLowerCase() === 'product');
    } else {
      filtered = filtered.filter((r) => (
        String(r.assignedSalesEmail || '').toLowerCase() === assigneeFilter
        || String(r.claimedBySalesEmail || '').toLowerCase() === assigneeFilter
        || String(r.assignedOwnerEmail || '').toLowerCase() === assigneeFilter
      ));
    }
  }
  if (searchQuery) {
    filtered = filtered.filter((r) => matchesUnifiedRequestSearch(r, searchQuery));
  }

  filtered.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || b.requestId.localeCompare(a.requestId));
  const sliced = filtered.slice(0, limit);

  return jsonResponse({
    ok: true,
    dataEnv,
    items: sliced,
    requests: sliced,
    total: filtered.length,
    pendingCount,
    inquiryPendingCount,
    bookingPendingCount,
    supportPendingCount,
    counts: {
      actionableCount,
      unassignedCount,
      overdue30mCount,
      ycCount,
      ttCount,
      totalCount: allVisible.length
    },
    typeCounts
  }, 200, corsHeaders);
}

async function handleRespondCtvRequest(env, saToken, actor, body, config, fetcher, corsHeaders, contextNowMs = Date.now(), { internalOnlyMode = false } = {}) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const rawRequestId = cleanOpsDocId(body?.requestId || body?.requestCode || body?.sourceCtvRequestId || '', 128);
  if (!rawRequestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED', message: 'Thiếu mã yêu cầu (requestId).' }, 400, corsHeaders);
  }
  const publicReplyText = internalOnlyMode
    ? ''
    : sanitizeOpsText(body?.publicReply ?? body?.replyText ?? '', 2000);
  const internalNoteText = sanitizeOpsText(
    body?.internalNote ?? (internalOnlyMode ? (body?.note ?? body?.text ?? '') : ''),
    2000
  );
  const outcomeInfo = internalOnlyMode
    ? { outcome: '', inquiryResult: '', label: '', defaultStatus: '' }
    : normalizeAvailabilityOutcome(body?.availabilityOutcome || '');
  const replyTemplateKey = sanitizeOpsText(body?.replyTemplateKey || outcomeInfo.outcome || '', 40);
  const explicitNextStatus = sanitizeOpsText(body?.nextStatus || '', 60);
  const markDone = !internalOnlyMode && body?.markDone === true;
  if (!publicReplyText && !internalNoteText && !markDone) {
    return jsonResponse(
      { ok: false, error: 'REPLY_CONTENT_REQUIRED', message: 'Vui lòng nhập phản hồi gửi CTV, ghi chú nội bộ hoặc chọn hoàn tất.' },
      400,
      corsHeaders
    );
  }

  const requestId = await resolveRequestIdByCodeIfNeeded(env, saToken, dataEnv, rawRequestId, fetcher);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : contextNowMs;
  const nowIso = new Date(nowMs).toISOString();
  const pilotReplyDocId = buildPilotReplyOverlayDocId(requestId);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId);
    if (!resolvedReq.exists || !resolvedReq.docData) {
      throw Object.assign(new Error('CTV_REQUEST_NOT_FOUND'), { status: 404, code: 'CTV_REQUEST_NOT_FOUND' });
    }
    const cur = resolvedReq.docData;
    const isSupport = resolvedReq.sourceCollection === 'portal_support_requests';

    // Strict RBAC guard: normal Sales can only respond to their own assigned/claimed requests
    if (!isSupport) {
      const visibilityDoc = {
        ...cur,
        assignedSalesEmail: normalizeEmail(cur.assignedSalesEmail || cur.salesEmail || ''),
        claimedBySalesEmail: normalizeEmail(cur.claimedBySalesEmail || cur.linkedOpsBy || ''),
        branchCode: cur.branchCode || cur.branch || ''
      };
      if (!isCtvRequestVisibleToSales(visibilityDoc, actor)) {
        throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
      }
    } else {
      const assignedOwnerEmail = normalizeEmail(cur.assignedOwnerEmail || cur.assignedSalesEmail || '');
      const claimedByEmail = normalizeEmail(cur.claimedByEmail || cur.claimedBySalesEmail || '');
      const ownerTeam = String(cur.ownerTeam || '').trim().toLowerCase();
      const canActSupport = Boolean(
        actor.isSuperAdmin
        || actor.isFounderViewer
        || actor.isManager
        || actor.isOperator
        || actor.canViewAllBranches
        || (ownerTeam === 'product' && actor.isProduct)
        || (assignedOwnerEmail && assignedOwnerEmail === actor.email)
        || (claimedByEmail && claimedByEmail === actor.email)
      );
      if (!canActSupport) {
        throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
      }
    }

    let pilotReplyOverlay = null;
    if (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders') {
      const ovName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId);
      const ovMap = await tx.batchGet([ovName]);
      pilotReplyOverlay = ovMap.get(ovName)?.exists ? ovMap.get(ovName).data : null;
    }

    const basePublicReplies = Array.isArray(pilotReplyOverlay?.publicReplies)
      ? pilotReplyOverlay.publicReplies
      : (Array.isArray(cur.publicReplies) ? cur.publicReplies : []);
    const baseInternalNotes = Array.isArray(pilotReplyOverlay?.internalNotes)
      ? pilotReplyOverlay.internalNotes
      : (Array.isArray(cur.internalNotes) ? cur.internalNotes : []);

    const publicReplies = basePublicReplies.slice();
    const internalNotes = baseInternalNotes.slice();
    let newReplyId = '';

    if (publicReplyText) {
      newReplyId = `pub_${publicReplies.length + 1}`;
      publicReplies.push({
        replyId: newReplyId,
        body: publicReplyText,
        availabilityOutcome: outcomeInfo.outcome || '',
        replyTemplateKey,
        authorEmail: actor.email,
        authorName: actor.name || actor.email,
        authorRole: actor.staffRole || '',
        visibleToCtv: true,
        createdAt: nowIso
      });
    }
    if (internalNoteText) {
      internalNotes.push({
        noteId: `int_${internalNotes.length + 1}`,
        body: internalNoteText,
        authorEmail: actor.email,
        authorName: actor.name || actor.email,
        authorRole: actor.staffRole || '',
        internalOnly: true,
        visibleToCtv: false,
        createdAt: nowIso
      });
    }

    let nextStatus = sanitizeOpsText(pilotReplyOverlay?.status || cur.status || (isSupport ? 'NEW' : 'Mới nhận'), 60);
    let nextStatusLabel = sanitizeOpsText(cur.statusLabel || nextStatus, 60);
    if (markDone) {
      nextStatus = isSupport ? 'RESOLVED' : 'Hoàn thành';
      nextStatusLabel = isSupport ? 'Đã xử lý' : 'Hoàn thành';
    } else if (explicitNextStatus) {
      nextStatus = explicitNextStatus;
      nextStatusLabel = explicitNextStatus;
    } else if (outcomeInfo.defaultStatus) {
      nextStatus = outcomeInfo.defaultStatus;
      nextStatusLabel = outcomeInfo.defaultStatus;
    } else if (
      nextStatus === 'NEW'
      || nextStatus === 'Mới nhận'
      || nextStatus === 'Chờ kiểm phòng'
    ) {
      nextStatus = isSupport ? 'IN_PROGRESS' : 'Đang xử lý';
      nextStatusLabel = 'Đang xử lý';
    }

    const requestCode = sanitizeOpsText(cur.requestCode || requestId, 40);
    const outcomePatch = outcomeInfo.outcome
      ? {
          availabilityOutcome: outcomeInfo.outcome,
          replyTemplateKey,
          ...(outcomeInfo.inquiryResult ? {
            inquiryResult: outcomeInfo.inquiryResult,
            inquiryResultLabel: outcomeInfo.label,
            inquiryRespondedBy: actor.email,
            inquiryRespondedAt: nowIso
          } : {})
        }
      : (replyTemplateKey ? { replyTemplateKey } : {});
    const latestReplyPatch = publicReplyText
      ? { latestReply: publicReplyText, latestReplyAt: nowIso }
      : {};

    if (resolvedReq.sourceCollection === 'portal_support_requests') {
      tx.set('portal_support_requests', requestId, {
        ...cur,
        status: nextStatus,
        statusLabel: nextStatusLabel,
        markedDone: markDone || cur.markedDone === true,
        publicReplies,
        internalNotes,
        ...outcomePatch,
        ...latestReplyPatch,
        firstRespondedAt: cur.firstRespondedAt || nowIso,
        lastRespondedAt: nowIso,
        lastRespondedBy: actor.email,
        ...(markDone ? { resolvedByEmail: actor.email, resolvedByName: actor.name || actor.email, resolvedAt: nowIso } : {}),
        updatedAt: nowIso,
        updatedBy: actor.email
      });
    } else if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, {
        ...cur,
        status: nextStatus,
        markedDone: markDone || cur.markedDone === true,
        publicReplies,
        internalNotes,
        ...outcomePatch,
        ...latestReplyPatch,
        firstRespondedAt: cur.firstRespondedAt || nowIso,
        lastRespondedAt: nowIso,
        lastRespondedBy: actor.email,
        ...(markDone ? { doneAt: nowIso, doneByEmail: actor.email } : {}),
        updatedAt: nowIso
      });
    } else if (dataEnv === 'live') {
      const liveReplyPatch = {
        status: nextStatus,
        markedDone: markDone || cur.markedDone === true,
        publicReplies,
        internalNotes,
        ...outcomePatch,
        ...latestReplyPatch,
        firstRespondedAt: cur.firstRespondedAt || nowIso,
        lastRespondedAt: nowIso,
        lastRespondedBy: actor.email,
        ...(markDone ? { doneAt: nowIso, doneByEmail: actor.email } : {}),
        updatedAt: nowIso
      };
      tx.set('portal_orders', requestId, liveReplyPatch, {
        updateMask: Object.keys(liveReplyPatch)
      });
    } else {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId, {
        overlayId: pilotReplyDocId,
        requestId,
        dataEnv: 'pilot',
        action: 'respond_ctv_request',
        status: nextStatus,
        markedDone: markDone || pilotReplyOverlay?.markedDone === true,
        publicReplies,
        internalNotes,
        ...outcomePatch,
        ...latestReplyPatch,
        firstRespondedAt: pilotReplyOverlay?.firstRespondedAt || cur.firstRespondedAt || nowIso,
        lastRespondedAt: nowIso,
        lastRespondedBy: actor.email,
        createdAt: pilotReplyOverlay?.createdAt || nowIso,
        updatedAt: nowIso
      });
    }

    // Deterministic CTV Bell notification ONLY when publicReply is saved (NEVER leaks internalNote!)
    let ctvNotif = null;
    const ctvEmail = normalizeEmail(cur.ctvEmail || cur.email || '');
    const ctvUid = cleanOpsDocId(cur.ctvUid || '', 128);
    if (publicReplyText && (ctvEmail || ctvUid)) {
      ctvNotif = writeDeterministicNotificationInTx(tx, {
        dataEnv,
        eventId: `${requestId}_${newReplyId}`,
        recipientKey: ctvEmail || ctvUid,
        eventType: 'ctv_request_reply',
        targetEmail: ctvEmail,
        targetRole: 'ctv',
        audience: 'ctv',
        internalOnly: false,
        requestId,
        title: `Phản hồi yêu cầu ${requestCode}`,
        message: sanitizeOpsText(`${actor.name || 'Sales Times Travel'}: ${publicReplyText}`, 240),
        linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'respond_ctv_request',
      entityType: isSupport ? 'support_ticket' : 'ctv_request',
      entityId: requestId,
      dataEnv,
      detail: {
        requestId,
        requestCode,
        status: nextStatus,
        publicReplySaved: Boolean(publicReplyText),
        internalNoteSaved: Boolean(internalNoteText),
        markDone,
        ctvNotificationId: ctvNotif?.notificationId || ''
      }
    });

    return {
      dataEnv,
      requestId,
      requestCode,
      status: nextStatus,
      availabilityOutcome: outcomeInfo.outcome || '',
      replyTemplateKey,
      publicReplySaved: Boolean(publicReplyText),
      internalNoteSaved: Boolean(internalNoteText),
      ctvBellNotified: Boolean(ctvNotif?.notificationId),
      ctvNotificationId: ctvNotif?.notificationId || '',
      publicReplies,
      internalNotes
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleCheckOverdueCtvRequests30m(env, saToken, actor, body, config, fetcher, corsHeaders, contextNowMs = Date.now()) {
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : contextNowMs;
  const nowIso = new Date(nowMs).toISOString();

  const primaryCollection = dataEnv === 'pilot'
    ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS
    : 'portal_orders';

  const [listedPrimary, listedSupport, listedAdmins] = await Promise.all([
    fsListCollection(env, saToken, primaryCollection, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, 'portal_support_requests', { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, 'portal_admins', { pageSize: 150 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  const activeManagersAndFounders = [];
  for (const admDoc of (Array.isArray(listedAdmins?.docs) ? listedAdmins.docs : [])) {
    const d = admDoc?.data && typeof admDoc.data === 'object' ? admDoc.data : {};
    if (d.active === false || d.departed === true) continue;
    const email = normalizeEmail(d.email || admDoc?.id || '');
    if (!email) continue;
    const role = String(d.staffRole || d.role || '').trim().toLowerCase();
    const isTop = role === 'super_admin' || role === 'admin' || role === 'founder' || email === SUPER_ADMIN_EMAIL;
    const isMgr = role === 'manager' || role === 'ops_manager' || role === 'sales_manager';
    if (isTop || isMgr) {
      activeManagersAndFounders.push({
        email,
        role: isTop ? 'super_admin' : 'manager',
        isTop,
        branchCode: formatCanonicalBranchCode(d.branchCode || d.branch || '')
      });
    }
  }
  if (activeManagersAndFounders.length === 0) {
    activeManagersAndFounders.push({
      email: SUPER_ADMIN_EMAIL,
      role: 'super_admin',
      isTop: true,
      branchCode: ''
    });
  }

  const overdueRequests = [];

  for (const doc of (Array.isArray(listedPrimary?.docs) ? listedPrimary.docs : [])) {
    const requestId = cleanOpsDocId(doc?.id || '', 128);
    if (!requestId) continue;
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (dataEnv === 'live' && (d.dataEnv === 'pilot' || d.isPilotTest === true)) continue;
    if (dataEnv === 'pilot' && d.dataEnv && d.dataEnv !== 'pilot' && d.isPilotTest !== true) continue;
    const requestKind = resolveCtvRequestKind(d);
    const lifecycle = computeRequestLifecycleAndOverdue({
      requestKind,
      category: d.category || d.requestCategory,
      status: d.status,
      linkedOrderCode: d.linkedOrderCode || d.linkedOpsOrderCode,
      linkedOpsOrderCode: d.linkedOpsOrderCode,
      claimedBySalesEmail: d.claimedBySalesEmail || d.linkedOpsBy,
      assignedSalesEmail: d.assignedSalesEmail || d.salesEmail,
      publicReplies: d.publicReplies,
      inquiryResult: d.inquiryResult,
      inquiryRespondedAt: d.inquiryRespondedAt,
      markedDone: d.markedDone,
      lastRespondedAt: d.lastRespondedAt,
      createdAt: d.createdAt
    }, nowMs);
    if (lifecycle.isOverdue30m) {
      overdueRequests.push({
        requestId,
        requestCode: sanitizeOpsText(d.requestCode || requestId, 40),
        hotelName: sanitizeOpsText(d.hotelName || d.productTitle || 'Dịch vụ', 120),
        ctvName: sanitizeOpsText(d.ctvName || d.name || 'CTV', 80),
        branchCode: formatCanonicalBranchCode(d.branchCode || d.branch || ''),
        overdueMinutes: lifecycle.overdueMinutes
      });
    }
  }

  for (const doc of (Array.isArray(listedSupport?.docs) ? listedSupport.docs : [])) {
    const requestId = cleanOpsDocId(doc?.id || '', 128);
    if (!requestId) continue;
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (!isSupportRequestInEnv(d, dataEnv)) continue;
    const lifecycle = computeRequestLifecycleAndOverdue({
      requestKind: 'SUPPORT_FEEDBACK',
      category: CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK,
      status: d.status || 'NEW',
      claimedByEmail: d.claimedByEmail || d.claimedBySalesEmail,
      assignedOwnerEmail: d.assignedOwnerEmail || d.assignedSalesEmail,
      publicReplies: d.publicReplies,
      markedDone: d.markedDone,
      lastRespondedAt: d.lastRespondedAt,
      createdAt: d.createdAt
    }, nowMs);
    if (lifecycle.isOverdue30m) {
      overdueRequests.push({
        requestId,
        requestCode: sanitizeOpsText(d.requestCode || requestId, 40),
        hotelName: sanitizeOpsText(d.title || d.hotelName || 'Hỗ trợ CTV', 120),
        ctvName: sanitizeOpsText(d.ctvName || d.name || 'CTV', 80),
        branchCode: formatCanonicalBranchCode(d.branchCode || d.branch || ''),
        overdueMinutes: lifecycle.overdueMinutes
      });
    }
  }

  const overdueRequestCodes = overdueRequests.map((r) => r.requestCode);
  const candidatePlans = [];
  for (const req of overdueRequests) {
    const recipients = activeManagersAndFounders.filter((m) => (
      m.isTop || !req.branchCode || !m.branchCode || m.branchCode === req.branchCode
    ));
    const uniqueTargets = recipients.length ? recipients : [activeManagersAndFounders[0]];
    for (const target of uniqueTargets) {
      const notificationId = buildDeterministicNotificationId(req.requestId, target.email, 'ctv_request_overdue_30m');
      candidatePlans.push({
        req,
        target,
        notificationId,
        docName: fsDocName(env, OPS_COLLECTIONS.NOTIFICATIONS, notificationId)
      });
    }
  }

  // Idempotent pre-check: NEVER overwrite or re-create already-existing escalation bells (0 spam!)
  const existingNotifIds = new Set();
  for (let i = 0; i < candidatePlans.length; i += 80) {
    const chunk = candidatePlans.slice(i, i + 80);
    const snapMap = await fsBatchGetDocs(env, saToken, chunk.map((c) => c.docName), null, fetcher).catch(() => new Map());
    for (const item of chunk) {
      if (snapMap.get(item.docName)?.exists) {
        existingNotifIds.add(item.notificationId);
      }
    }
  }

  const missingPlans = candidatePlans.filter((p) => !existingNotifIds.has(p.notificationId));
  const newlyNotifiedManagerSet = new Set();

  if (missingPlans.length > 0) {
    const toWrite = missingPlans.slice(0, 400);
    try {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const plan of toWrite) {
          writeDeterministicNotificationInTx(tx, {
            dataEnv,
            eventId: plan.req.requestId,
            recipientKey: plan.target.email,
            eventType: 'ctv_request_overdue_30m',
            targetEmail: plan.target.email,
            targetRole: plan.target.role,
            audience: 'internal',
            internalOnly: true,
            requestId: plan.req.requestId,
            title: `Quá hạn 30 phút chưa phản hồi · ${plan.req.requestCode}`,
            message: sanitizeOpsText(
              `Yêu cầu ${plan.req.requestCode} của ${plan.req.ctvName} (${plan.req.hotelName}) đã chờ ${plan.req.overdueMinutes} phút chưa có Sales phản hồi.`,
              260
            ),
            linkUrl: `/KLV?tab=ctv_requests&requestId=${encodeURIComponent(plan.req.requestId)}`,
            branchCode: plan.req.branchCode,
            actor,
            nowIso
          });
          newlyNotifiedManagerSet.add(plan.target.email);
        }
      }, { fetcher });
    } catch (txErr) {
      if (txErr?.status === 404 && String(txErr?.message || '').startsWith('FS_BEGIN_TX_FAILED')) {
        for (const plan of toWrite) {
          await fsPatchDoc(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, plan.notificationId, {
            notificationId: plan.notificationId,
            dataEnv,
            eventId: plan.req.requestId,
            type: 'ctv_request_overdue_30m',
            kind: 'ctv_request_overdue_30m',
            audience: 'internal',
            internalOnly: true,
            requestId: plan.req.requestId,
            title: `Quá hạn 30 phút chưa phản hồi · ${plan.req.requestCode}`,
            message: sanitizeOpsText(
              `Yêu cầu ${plan.req.requestCode} của ${plan.req.ctvName} (${plan.req.hotelName}) đã chờ ${plan.req.overdueMinutes} phút chưa có Sales phản hồi.`,
              260
            ),
            targetEmail: plan.target.email,
            targetRole: plan.target.role,
            branchCode: plan.req.branchCode,
            actorEmail: actor.email,
            actorName: actor.name || actor.email,
            isRead: false,
            readBy: [],
            linkUrl: `/KLV?tab=ctv_requests&requestId=${encodeURIComponent(plan.req.requestId)}`,
            createdAt: nowIso
          }, null, fetcher).catch(() => null);
          newlyNotifiedManagerSet.add(plan.target.email);
        }
      } else {
        throw txErr;
      }
    }
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    overdueCount: overdueRequests.length,
    notifiedManagerIds: Array.from(newlyNotifiedManagerSet),
    overdueRequestCodes,
    newlyNotifiedCount: missingPlans.length,
    alreadyNotifiedCount: existingNotifIds.size
  }, 200, corsHeaders);
}

async function handleRespondCtvInquiry(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const requestId = cleanOpsDocId(body?.requestId || body?.sourceCtvRequestId || '', 128);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED', message: 'Thiếu mã yêu cầu hỏi phòng (requestId).' }, 400, corsHeaders);
  }
  const rawResult = String(body?.result || body?.inquiryResult || '').trim().toUpperCase();
  if (!Object.prototype.hasOwnProperty.call(INQUIRY_RESULT_LABELS, rawResult)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_INQUIRY_RESULT', message: 'Kết quả kiểm phòng chỉ nhận: CON_PHONG, HET_PHONG hoặc CO_THAY_DOI.' },
      400,
      corsHeaders
    );
  }
  const resultLabel = INQUIRY_RESULT_LABELS[rawResult];
  const note = sanitizeOpsText(body?.note || body?.responseNote || '', 1000);
  const nowIso = new Date().toISOString();
  const pilotRespDocId = buildPilotInquiryResponseDocId(requestId);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveCtvRequestDocInTx(tx, env, dataEnv, requestId);
    if (!resolvedReq.exists || !resolvedReq.docData) {
      throw Object.assign(new Error('CTV_REQUEST_NOT_FOUND'), { status: 404, code: 'CTV_REQUEST_NOT_FOUND' });
    }
    const ctvReq = resolvedReq.docData;

    // Issue #7 & #18.2: NEVER allocate TIMESBK or create ops_orders for ROOM_INQUIRY!
    if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, {
        ...ctvReq,
        inquiryResult: rawResult,
        inquiryResultLabel: resultLabel,
        inquiryNote: note,
        inquiryRespondedBy: actor.email,
        inquiryRespondedByName: actor.name,
        inquiryRespondedAt: nowIso,
        status: 'Đã kiểm phòng',
        updatedAt: nowIso
      });
    } else if (dataEnv === 'live') {
      tx.set('portal_orders', requestId, {
        inquiryResult: rawResult,
        inquiryResultLabel: resultLabel,
        inquiryNote: note,
        inquiryRespondedBy: actor.email,
        inquiryRespondedByName: actor.name,
        inquiryRespondedAt: nowIso,
        status: 'Đã kiểm phòng',
        updatedAt: nowIso
      }, {
        updateMask: [
          'inquiryResult',
          'inquiryResultLabel',
          'inquiryNote',
          'inquiryRespondedBy',
          'inquiryRespondedByName',
          'inquiryRespondedAt',
          'status',
          'updatedAt'
        ]
      });
    } else {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotRespDocId, {
        responseId: pilotRespDocId,
        requestId,
        dataEnv: 'pilot',
        action: 'respond_ctv_inquiry',
        inquiryResult: rawResult,
        inquiryResultLabel: resultLabel,
        inquiryNote: note,
        inquiryRespondedBy: actor.email,
        inquiryRespondedByName: actor.name,
        inquiryRespondedAt: nowIso,
        status: 'Đã kiểm phòng',
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }

    const ctvEmail = normalizeEmail(ctvReq.ctvEmail || '');
    const hotelLabel = sanitizeOpsText(ctvReq.hotelName || 'Khách sạn', 100);
    const notif = writeDeterministicNotificationInTx(tx, {
      dataEnv,
      eventId: requestId,
      recipientKey: ctvEmail || cleanOpsDocId(ctvReq.ctvUid || 'ctv', 64),
      eventType: 'ctv_inquiry_response',
      targetEmail: ctvEmail,
      targetRole: 'ctv',
      audience: 'ctv',
      internalOnly: false,
      requestId,
      title: `Phản hồi kiểm phòng: ${resultLabel}`,
      message: sanitizeOpsText(`${hotelLabel} — ${resultLabel}${note ? `: ${note}` : ''}`, 240),
      linkUrl: '/?tab=ctv-requests',
      actor,
      nowIso
    });
    const notificationId = notif?.notificationId || '';

    appendOpsAuditInTx(tx, {
      actor,
      action: 'respond_ctv_inquiry',
      entityType: 'ctv_request',
      entityId: requestId,
      dataEnv,
      detail: {
        requestId,
        sourceCollection: resolvedReq.sourceCollection,
        result: rawResult,
        resultLabel,
        note,
        notificationId,
        orderCodeCreated: false
      }
    });

    return {
      dataEnv,
      requestId,
      result: rawResult,
      resultLabel,
      note,
      status: 'Đã kiểm phòng',
      respondedBy: actor.email,
      respondedAt: nowIso,
      notificationId,
      orderCodeCreated: false
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

/* ==================== v6.8.33 (#16): SUPPORT TICKET WORKFLOW (claim / respond / resolve) ==================== */

async function handleSupportTicketAction(env, saToken, actor, body, config, mode, fetcher, corsHeaders) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const requestId = cleanOpsDocId(body?.requestId || body?.requestCode || body?.ticketId || '', 128);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED', message: 'Thiếu mã yêu cầu hỗ trợ (requestId).' }, 400, corsHeaders);
  }
  const publicReplyText = sanitizeOpsText(body?.publicReply ?? body?.replyText ?? body?.reply ?? body?.message ?? body?.note ?? '', 2000);
  const internalNoteText = sanitizeOpsText(body?.internalNote ?? '', 2000);
  if (mode === 'respond' && !publicReplyText && !internalNoteText) {
    return jsonResponse(
      { ok: false, error: 'REPLY_CONTENT_REQUIRED', message: 'Vui lòng nhập nội dung phản hồi hoặc ghi chú nội bộ.' },
      400,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, 'portal_support_requests', requestId);
    const snapMap = await tx.batchGet([docName]);
    const snap = snapMap.get(docName);
    if (!snap?.exists || !snap.data) {
      throw Object.assign(new Error('SUPPORT_TICKET_NOT_FOUND'), { status: 404, code: 'SUPPORT_TICKET_NOT_FOUND' });
    }
    const cur = snap.data;
    if (!isSupportRequestInEnv(cur, dataEnv)) {
      throw Object.assign(new Error('SUPPORT_TICKET_NOT_FOUND'), { status: 404, code: 'SUPPORT_TICKET_NOT_FOUND' });
    }
    const ticketEnv = normalizeSupportRequestEnv(cur);

    const publicReplies = Array.isArray(cur.publicReplies) ? cur.publicReplies.slice() : [];
    const internalNotes = Array.isArray(cur.internalNotes) ? cur.internalNotes.slice() : [];
    let nextStatus = String(cur.status || 'NEW').toUpperCase();
    let nextStatusLabel = String(cur.statusLabel || 'Mới nhận');
    let claimedByEmail = normalizeEmail(cur.claimedByEmail || cur.claimedBySalesEmail || '');
    let claimedByName = sanitizeOpsText(cur.claimedByName || cur.claimedBySalesName || '', 80);
    let claimedAt = String(cur.claimedAt || '');
    const assignedOwnerEmail = normalizeEmail(cur.assignedOwnerEmail || cur.assignedSalesEmail || '');
    const existingOwner = claimedByEmail || assignedOwnerEmail;
    const ownerTeam = String(cur.ownerTeam || '').trim().toLowerCase();
    const canActSupport = Boolean(
      actor.isSuperAdmin
      || actor.isFounderViewer
      || actor.isManager
      || actor.isOperator
      || actor.canViewAllBranches
      || (ownerTeam === 'product' && actor.isProduct)
      || (assignedOwnerEmail && assignedOwnerEmail === actor.email)
      || (claimedByEmail && claimedByEmail === actor.email)
      || (!existingOwner && ownerTeam !== 'product' && (actor.isSales || actor.isProduct))
    );
    let ctvNotif = null;

    if (mode === 'claim') {
      if (existingOwner && existingOwner !== actor.email) {
        const ownerName = claimedByName || sanitizeOpsText(cur.assignedOwnerName || cur.assignedSalesName || existingOwner || 'Sales khác', 80);
        throw Object.assign(
          new Error(`Yêu cầu đã được ${ownerName} tiếp nhận.`),
          {
            status: 409,
            code: 'ALREADY_CLAIMED_BY_SALES',
            extra: {
              claimedByName: ownerName,
              claimedByEmail: existingOwner,
              claimedBySalesEmail: existingOwner,
              claimedAt
            }
          }
        );
      }
      if (!claimedByEmail) {
        claimedByEmail = actor.email;
        claimedByName = actor.name || actor.email;
        claimedAt = nowIso;
      }
      if (nextStatus === 'NEW') {
        nextStatus = 'IN_PROGRESS';
        nextStatusLabel = 'Đang xử lý';
      }
    } else if (mode === 'respond') {
      if (!canActSupport) {
        throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
      }
      if (!claimedByEmail) {
        claimedByEmail = actor.email;
        claimedByName = actor.name || actor.email;
        claimedAt = nowIso;
      }
      if (nextStatus === 'NEW') {
        nextStatus = 'IN_PROGRESS';
        nextStatusLabel = 'Đang xử lý';
      }
      if (publicReplyText) {
        const replyId = `rep_${publicReplies.length + 1}`;
        publicReplies.push({
          replyId,
          body: publicReplyText,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          createdAt: nowIso
        });
        const ctvEmail = normalizeEmail(cur.ctvEmail || cur.email || '');
        if (ctvEmail || cur.ctvUid) {
          ctvNotif = writeDeterministicNotificationInTx(tx, {
            dataEnv: ticketEnv,
            eventId: `${requestId}_${replyId}`,
            recipientKey: ctvEmail || cleanOpsDocId(cur.ctvUid || 'ctv', 64),
            eventType: 'ctv_support_reply',
            targetEmail: ctvEmail,
            targetRole: 'ctv',
            audience: 'ctv',
            internalOnly: false,
            requestId,
            title: `Phản hồi yêu cầu ${cur.requestCode || requestId}`,
            message: sanitizeOpsText(`${actor.name || 'Times Travel'}: ${publicReplyText}`, 240),
            linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
            actor,
            nowIso
          });
        }
      }
      if (internalNoteText) {
        internalNotes.push({
          noteId: `int_${internalNotes.length + 1}`,
          body: internalNoteText,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          internalOnly: true,
          createdAt: nowIso
        });
      }
    } else if (mode === 'resolve') {
      if (!canActSupport) {
        throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
      }
      if (!claimedByEmail) {
        claimedByEmail = actor.email;
        claimedByName = actor.name || actor.email;
        claimedAt = nowIso;
      }
      nextStatus = 'RESOLVED';
      nextStatusLabel = 'Đã xử lý';
      if (publicReplyText) {
        publicReplies.push({
          replyId: `rep_${publicReplies.length + 1}`,
          body: publicReplyText,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          createdAt: nowIso
        });
      }
      if (internalNoteText) {
        internalNotes.push({
          noteId: `int_${internalNotes.length + 1}`,
          body: internalNoteText,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          internalOnly: true,
          createdAt: nowIso
        });
      }
      const ctvEmail = normalizeEmail(cur.ctvEmail || cur.email || '');
      if (ctvEmail || cur.ctvUid) {
        ctvNotif = writeDeterministicNotificationInTx(tx, {
          dataEnv: ticketEnv,
          eventId: `${requestId}_resolved`,
          recipientKey: ctvEmail || cleanOpsDocId(cur.ctvUid || 'ctv', 64),
          eventType: 'ctv_support_resolved',
          targetEmail: ctvEmail,
          targetRole: 'ctv',
          audience: 'ctv',
          internalOnly: false,
          requestId,
          title: `Đã hoàn tất yêu cầu ${cur.requestCode || requestId}`,
          message: sanitizeOpsText(publicReplyText || 'Yêu cầu hỗ trợ của bạn đã được xử lý xong.', 240),
          linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
          actor,
          nowIso
        });
      }
    }

    const nextDoc = {
      ...cur,
      status: nextStatus,
      statusLabel: nextStatusLabel,
      claimedByEmail,
      claimedByName,
      claimedAt,
      publicReplies,
      internalNotes,
      ...(mode === 'resolve' ? { resolvedByEmail: actor.email, resolvedByName: actor.name || actor.email, resolvedAt: nowIso } : {}),
      updatedAt: nowIso,
      updatedBy: actor.email
    };
    tx.set('portal_support_requests', requestId, nextDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: `${mode}_support_ticket`,
      entityType: 'support_ticket',
      entityId: requestId,
      dataEnv: ticketEnv,
      detail: {
        requestId,
        status: nextStatus,
        hasPublicReply: Boolean(publicReplyText),
        hasInternalNote: Boolean(internalNoteText),
        ctvNotificationId: ctvNotif?.notificationId || ''
      }
    });

    return {
      dataEnv: ticketEnv,
      requestId,
      requestCode: nextDoc.requestCode || requestId,
      status: nextStatus,
      statusLabel: nextStatusLabel,
      ticket: nextDoc,
      ctvNotificationId: ctvNotif?.notificationId || '',
      ctvBellNotified: Boolean(ctvNotif?.notificationId)
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

async function handleMarkCodeReturned(env, saToken, actor, body, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const itemId = cleanOpsDocId(body?.itemId || '', 96);
  if (!orderCode || !itemId) {
    return jsonResponse({ ok: false, error: 'ORDER_AND_ITEM_REQUIRED', message: 'Cần truyền orderCode và itemId.' }, 400, corsHeaders);
  }
  const paymentDeadline = sanitizeOpsText(body?.paymentDeadline || body?.codeReturnPaymentDeadline || '', 80);
  const cleanChannel = sanitizeOpsText(body?.channel || body?.codeReturnedChannel || 'web', 32).toLowerCase() || 'web';
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    assertActorCanEditAndNotLocked(actor, cur);

    const items = await loadOrderItemsFromSnap(env, saToken, cur, fetcher, tx);
    const idx = items.findIndex((it) => it.itemId === itemId);
    if (idx < 0) {
      throw Object.assign(new Error('ITEM_NOT_FOUND'), { status: 404, code: 'ITEM_NOT_FOUND' });
    }

    const target = { ...items[idx] };
    const codeRef = sanitizeOpsText(target.supplierCodeRef || body?.supplierCodeRef || '', 40).toUpperCase();
    if (!codeRef) {
      throw Object.assign(
        new Error('Dịch vụ chưa có mã CODE xác nhận của nhà cung cấp để đánh dấu đã trả CODE.'),
        { status: 400, code: 'SUPPLIER_CODE_REQUIRED' }
      );
    }

    const roomNameText = Array.isArray(target.roomLines) && target.roomLines.length > 0
      ? target.roomLines.map((rl) => sanitizeOpsText(rl?.roomName || rl?.label || '', 120)).filter(Boolean).join(', ')
      : sanitizeOpsText(target.roomSummary || '', 160);
    const returnTemplateText = buildCodeReturnTemplate({
      orderCode,
      guestRepName: cur.guestRepName || '',
      hotelName: target.supplierName || target.title || '',
      roomName: roomNameText,
      checkIn: target.checkIn || cur.checkIn || '',
      checkOut: target.checkOut || cur.checkOut || '',
      supplierCodeRef: codeRef,
      paymentDeadline: paymentDeadline || target.codeReturnPaymentDeadline || ''
    });

    // Step 1: Idempotent Guard — DO NOT overwrite original codeReturnedAt/By or emit duplicate audit/bell
    if (target.codeReturnedToCtv === true) {
      return {
        idempotent: true,
        alreadyReturned: true,
        orderCode,
        itemId,
        item: target,
        order: stripActualPaidForActor(cur, actor),
        returnTemplateText
      };
    }

    // Step 2: Persist handover proof on item + recompute order-level CODE summary, unreturnedCodeItemsCount & codeReturnedToCustomer
    const normalizedItemCodes = normalizeSupplierCodesList(
      Array.isArray(target.supplierCodes) && target.supplierCodes.length > 0
        ? target.supplierCodes
        : codeRef
    );
    target.supplierCodes = normalizedItemCodes;
    target.supplierCodeRef = formatSupplierCodesDisplay(normalizedItemCodes) || codeRef;
    target.codeReturnedToCtv = true;
    target.codeReturnedAt = nowIso;
    target.codeReturnedBy = actor.email;
    target.codeReturnedByName = actor.name;
    target.codeReturnedChannel = cleanChannel;
    target.codeReturnPaymentDeadline = paymentDeadline;
    target.updatedAt = nowIso;

    const updatedItems = items.slice();
    updatedItems[idx] = target;
    const codeReturnState = computeOrderCodeReturnState(updatedItems, {
      nowIso,
      actorEmail: actor.email,
      prevOrder: cur
    });
    const { order: rebuiltCodeSummary } = buildOrderWithSummary(
      cur,
      normalizeItemsForReconciliation(updatedItems),
      { allowItemSellFallback: cur.isLocked !== true }
    );

    const nextOrder = {
      ...cur,
      primarySupplierCodeRef: rebuiltCodeSummary.primarySupplierCodeRef,
      supplierCodes: rebuiltCodeSummary.supplierCodes,
      supplierCodeStatus: rebuiltCodeSummary.supplierCodeStatus,
      missingCodeCount: rebuiltCodeSummary.missingCodeCount,
      serviceCodeSummaries: rebuiltCodeSummary.serviceCodeSummaries,
      codedItemsCount: codeReturnState.codedItemsCount,
      unreturnedCodeItemsCount: codeReturnState.unreturnedCodeItemsCount,
      codeReturnedToCustomer: codeReturnState.codeReturnedToCustomer,
      codeReturnedAt: codeReturnState.codeReturnedAt,
      codeReturnedBy: codeReturnState.codeReturnedBy,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, target);

    // Step 3: Sync sharded order index immediately so Dashboard count & todoFilter='has_code_unreturned' update atomically
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    // Step 4: Deterministic CTV Bell Notification (ZERO NET/profit/internal note leakage)
    const dataEnv = finalOrder.dataEnv === 'live' ? 'live' : 'pilot';
    const ctvEmail = normalizeEmail(cur.ctvEmail || '');
    const ctvUid = cleanOpsDocId(cur.ctvUid || '', 128);
    let ctvNotificationId = '';
    if (ctvEmail || ctvUid) {
      ctvNotificationId = cleanOpsDocId(`notif_coderet__${orderCode}__${itemId}`, 120);
      const hotelLabel = sanitizeOpsText(target.supplierName || target.title || 'Dịch vụ', 100);
      tx.set(OPS_COLLECTIONS.NOTIFICATIONS, ctvNotificationId, {
        notificationId: ctvNotificationId,
        dataEnv,
        eventId: `${orderCode}__${itemId}`,
        type: 'code_returned',
        kind: 'code_returned',
        audience: 'ctv',
        internalOnly: false,
        orderCode,
        itemId,
        channel: cleanChannel,
        title: `Đã bàn giao mã xác nhận · ${orderCode}`,
        message: sanitizeOpsText(`${hotelLabel} · Mã CODE: ${codeRef}${paymentDeadline ? ` · Hạn TT: ${paymentDeadline}` : ''}`, 240),
        targetEmail: ctvEmail,
        targetUid: ctvUid,
        targetRole: 'ctv',
        actorEmail: actor.email,
        actorName: actor.name || actor.email,
        isRead: false,
        readBy: [],
        linkUrl: `/?tab=ctv-orders&orderCode=${encodeURIComponent(orderCode)}`,
        createdAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'mark_code_returned',
      entityType: 'order_item',
      entityId: itemId,
      dataEnv,
      detail: {
        orderCode,
        itemId,
        supplierCodeRef: codeRef,
        codeReturnedChannel: cleanChannel,
        codeReturnPaymentDeadline: paymentDeadline,
        unreturnedCodeItemsCount: codeReturnState.unreturnedCodeItemsCount,
        codeReturnedToCustomer: codeReturnState.codeReturnedToCustomer,
        ctvNotificationId
      }
    });

    return {
      idempotent: false,
      alreadyReturned: false,
      orderCode,
      itemId,
      item: target,
      order: stripActualPaidForActor(finalOrder, actor),
      unreturnedCodeItemsCount: codeReturnState.unreturnedCodeItemsCount,
      codeReturnedToCustomer: codeReturnState.codeReturnedToCustomer,
      ctvNotificationId,
      returnTemplateText
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

const CTV_SELF_READ_ACTIONS = new Set([
  'ctv_list_my_requests',
  'list_my_ctv_requests',
  'ctv_request_detail',
  'get_my_ctv_request'
]);

async function handleCtvSelfReadRequests(request, env, body, action, fetcher, corsHeaders) {
  const auth = await verifyStrictFirebaseBearer(request, env, { fetcher, bypassLockCache: true });
  if (!auth.ok) {
    const errHeaders = auth.clearCookieHeader ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader } : corsHeaders;
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
  }
  const saToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  const config = await loadOpsSystemConfig(env, saToken, fetcher);
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const primaryCollection = dataEnv === 'pilot'
    ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS
    : 'portal_orders';

  const [listedPrimary, listedSupport] = await Promise.all([
    fsListCollection(env, saToken, primaryCollection, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, 'portal_support_requests', { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  const myUid = String(auth.uid || '').trim();
  const myEmail = normalizeEmail(auth.email || '');
  const targetId = cleanOpsDocId(body?.requestId || body?.requestCode || '', 128);
  const limit = Math.min(200, Math.max(1, Math.floor(Number(body?.limit) || 100)));

  const safeList = [];
  for (const doc of (Array.isArray(listedPrimary?.docs) ? listedPrimary.docs : [])) {
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (dataEnv === 'live' && (d.dataEnv === 'pilot' || d.isPilotTest === true)) continue;
    if (dataEnv === 'pilot' && d.dataEnv && !isSupportRequestInEnv(d, 'pilot')) continue;
    const rUid = String(d.ctvUid || '').trim();
    const rEmail = normalizeEmail(d.ctvEmail || d.email || '');
    if (!((myUid && rUid && rUid === myUid) || (myEmail && rEmail && rEmail === myEmail))) continue;
    const safe = projectCtvSafeRequestRecord({
      ...d,
      id: doc.id,
      requestId: d.requestId || doc.id,
      requestType: resolveCtvRequestType3(d, primaryCollection),
      dataEnv
    });
    if (safe) safeList.push(safe);
  }
  for (const doc of (Array.isArray(listedSupport?.docs) ? listedSupport.docs : [])) {
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (!isSupportRequestInEnv(d, dataEnv)) continue;
    const rUid = String(d.ctvUid || '').trim();
    const rEmail = normalizeEmail(d.ctvEmail || d.email || '');
    if (!((myUid && rUid && rUid === myUid) || (myEmail && rEmail && rEmail === myEmail))) continue;
    const safe = projectCtvSafeRequestRecord({
      ...d,
      id: doc.id,
      requestId: d.requestId || doc.id,
      requestType: resolveCtvRequestType3(d, 'portal_support_requests'),
      dataEnv: normalizeSupportRequestEnv(d)
    });
    if (safe) safeList.push(safe);
  }

  safeList.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(b.requestId || '').localeCompare(String(a.requestId || '')));

  if (action === 'ctv_request_detail' || action === 'get_my_ctv_request') {
    const found = safeList.find((r) => r.requestId === targetId || r.id === targetId || r.requestCode === targetId);
    if (!found) {
      return jsonResponse({ ok: false, error: 'CTV_REQUEST_NOT_FOUND' }, 404, corsHeaders);
    }
    return jsonResponse({ ok: true, dataEnv, request: found }, 200, corsHeaders);
  }

  const sliced = safeList.slice(0, limit);
  return jsonResponse({ ok: true, dataEnv, items: sliced, requests: sliced, total: sliced.length }, 200, corsHeaders);
}

async function handleUpdateCtvRequestMeta(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs = Date.now()) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const rawRequestId = cleanOpsDocId(body?.requestId || body?.requestCode || '', 128);
  if (!rawRequestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }
  const requestId = await resolveRequestIdByCodeIfNeeded(env, saToken, dataEnv, rawRequestId, fetcher);
  const canReassign = Boolean(actor.isSuperAdmin || actor.isManager || actor.isFounderViewer || actor.isOperator || actor.canViewAllBranches);
  const nextAssigneeEmail = body?.assignedSalesEmail !== undefined ? normalizeEmail(body.assignedSalesEmail) : undefined;
  const nextAssigneeName = body?.assignedSalesName !== undefined ? sanitizeOpsText(body.assignedSalesName, 80) : undefined;
  const nextStatus = body?.status !== undefined ? sanitizeOpsText(body.status, 60) : undefined;
  if (nextAssigneeEmail !== undefined && !canReassign) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN', message: 'Chỉ Quản lý hoặc Admin mới được phân công lại người phụ trách.' }, 403, corsHeaders);
  }
  const nowIso = new Date(nowMs).toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId);
    if (!resolvedReq.exists || !resolvedReq.docData) {
      throw Object.assign(new Error('CTV_REQUEST_NOT_FOUND'), { status: 404, code: 'CTV_REQUEST_NOT_FOUND' });
    }
    const cur = resolvedReq.docData;
    const isSupport = resolvedReq.sourceCollection === 'portal_support_requests';
    if (!canReassign) {
      const owner = normalizeEmail(cur.claimedBySalesEmail || cur.claimedByEmail || cur.assignedSalesEmail || cur.assignedOwnerEmail || '');
      if (owner && owner !== actor.email) {
        throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
      }
    }
    const patch = { updatedAt: nowIso, updatedBy: actor.email };
    if (nextAssigneeEmail !== undefined) {
      patch.assignedSalesEmail = nextAssigneeEmail;
      patch.assignedSalesName = nextAssigneeName || (nextAssigneeEmail ? nextAssigneeEmail : 'Chưa phân công');
      patch.assignmentStatus = nextAssigneeEmail ? 'ASSIGNED' : 'UNASSIGNED';
      if (isSupport) patch.assignedOwnerEmail = nextAssigneeEmail;
    }
    if (nextStatus !== undefined && nextStatus) {
      patch.status = nextStatus;
      patch.statusLabel = nextStatus;
      if (/hoàn tất|hoàn thành|đã xử lý|resolved|done/i.test(nextStatus)) {
        patch.markedDone = true;
      }
    }

    if (resolvedReq.sourceCollection === 'portal_support_requests') {
      tx.set('portal_support_requests', requestId, { ...cur, ...patch });
    } else if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, { ...cur, ...patch });
    } else if (dataEnv === 'live') {
      tx.set('portal_orders', requestId, patch, { updateMask: Object.keys(patch) });
    } else {
      const pilotReplyDocId = buildPilotReplyOverlayDocId(requestId);
      const ovName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId);
      const ovMap = await tx.batchGet([ovName]);
      const existingOv = ovMap.get(ovName)?.exists ? ovMap.get(ovName).data : {};
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId, {
        ...existingOv,
        overlayId: pilotReplyDocId,
        requestId,
        dataEnv: 'pilot',
        ...patch
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'update_ctv_request_meta',
      entityType: isSupport ? 'support_ticket' : 'ctv_request',
      entityId: requestId,
      dataEnv,
      detail: patch
    });

    return { dataEnv, requestId, ...patch };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

/**
 * T29-M06: Multi-installment Supplier Payment Schedule (FIFO Waterfall -> nextPaymentDueDate -> index pd)
 * Allowed for KTTT (NV007), KTTH (NV005), and Founder/SuperAdmin.
 */
async function handleSavePaymentSchedule(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canActorSavePaymentSchedule(actor)) {
    return jsonResponse(
      { ok: false, error: 'PAYMENT_SCHEDULE_FORBIDDEN', message: 'Bạn không có quyền đặt lịch thanh toán NCC cho đơn hàng này.' },
      403,
      corsHeaders
    );
  }
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const rawList = Array.isArray(body?.schedules)
    ? body.schedules
    : (Array.isArray(body?.paymentSchedules) ? body.paymentSchedules : null);
  if (!rawList) {
    return jsonResponse(
      { ok: false, error: 'SCHEDULES_REQUIRED', message: 'Danh sách các đợt thanh toán không hợp lệ.' },
      400,
      corsHeaders
    );
  }
  if (rawList.length > 24) {
    return jsonResponse(
      { ok: false, error: 'TOO_MANY_SCHEDULES', message: 'Tối đa 24 đợt thanh toán trên một đơn hàng.' },
      400,
      corsHeaders
    );
  }

  const normalizedSchedules = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const raw = rawList[i];
    if (!raw || typeof raw !== 'object') continue;
    const dueDate = normalizeIsoDate(raw.dueDate || raw.date || '');
    if (!dueDate) {
      return jsonResponse(
        { ok: false, error: 'INVALID_SCHEDULE_DATE', message: `Đợt #${i + 1}: Vui lòng nhập ngày hạn thanh toán hợp lệ (YYYY-MM-DD).` },
        400,
        corsHeaders
      );
    }
    const amountVnd = Math.max(0, Math.round(Number(raw.amountVnd ?? raw.amount) || 0));
    const stRaw = String(raw.status || 'pending').trim().toLowerCase();
    const status = ['pending', 'partial', 'paid', 'completed', 'cancelled', 'voided'].includes(stRaw) ? stRaw : 'pending';
    const label = sanitizeOpsText(raw.label || `Đợt ${i + 1}`, 80) || `Đợt ${i + 1}`;
    const note = sanitizeOpsText(raw.note || '', 240);
    const id = cleanOpsDocId(raw.id || `ps_${i + 1}`, 48) || `ps_${i + 1}`;
    normalizedSchedules.push({ id, label, dueDate, amountVnd, status, note });
  }
  normalizedSchedules.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    enforceOrderNotLocked(cur);
    const curSt = String(cur.status || '').trim().toLowerCase();
    if (cur.isDeleted === true || curSt === 'deleted' || curSt === 'cancelled') {
      throw Object.assign(
        new Error('Không thể đặt lịch thanh toán cho đơn đã hủy hoặc đã xóa.'),
        { status: 409, code: 'ORDER_CANCELLED_OR_DELETED' }
      );
    }

    const rawTotalPayable = cur.totalPayable !== undefined && cur.totalPayable !== null
      ? cur.totalPayable
      : cur.totalNet;
    const totalPayable = Math.max(0, Math.round(Number(rawTotalPayable) || 0));
    const actualPaid = Math.max(0, Math.round(Number(cur.actualPaid) || 0));
    const creditOffset = Math.max(
      0,
      Math.round(Number(cur.supplierCreditOffsetApprovedVnd ?? cur.supplierCreditOffsetVnd) || 0)
    );
    const totalPaidOut = actualPaid + creditOffset;
    const remainingPayable = Math.max(0, totalPayable - totalPaidOut);

    // M35.08: Hard server-side guard blocking total scheduled installments exceeding remainingPayable
    const scheduledTotal = normalizedSchedules.reduce(
      (sum, row) => sum + ((row.status === 'cancelled' || row.status === 'voided') ? 0 : Math.max(0, Number(row.amountVnd) || 0)),
      0
    );
    if (scheduledTotal > remainingPayable) {
      const excessAmount = scheduledTotal - remainingPayable;
      throw Object.assign(
        new Error(
          `Tổng lịch thanh toán dự kiến (${formatVndOps(scheduledTotal)}) vượt số tiền còn phải chi NCC (${formatVndOps(remainingPayable)}) là ${formatVndOps(excessAmount)}. Vui lòng giảm số tiền các đợt trước khi lưu.`
        ),
        {
          status: 400,
          code: 'SCHEDULE_EXCEEDS_REMAINING_PAYABLE',
          extra: {
            remainingPayable,
            scheduledTotal,
            excessAmount,
            totalPayable,
            totalPaidOut
          }
        }
      );
    }

    const fifoSchedules = normalizedSchedules.map((row, idx) => {
      const base = { ...row, installmentNo: idx + 1 };
      if (base.status === 'cancelled' || base.status === 'voided') {
        return { ...base, paidAppliedVnd: 0, remainingVnd: 0 };
      }
      if (base.status === 'paid' || base.status === 'completed') {
        return { ...base, status: 'paid', paidAppliedVnd: base.amountVnd, remainingVnd: 0 };
      }
      return {
        ...base,
        status: 'pending',
        paidAppliedVnd: 0,
        remainingVnd: base.amountVnd
      };
    });

    const nextBase = {
      ...cur,
      orderCode,
      paymentSchedules: fifoSchedules,
      paymentScheduleBasis: 'remaining_payable',
      paymentScheduleUpdatedBy: actor.email,
      paymentScheduleUpdatedAt: nowIso,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const nextPaymentDueDate = computeNextPaymentDueDate(nextBase);
    nextBase.nextPaymentDueDate = nextPaymentDueDate;
    nextBase.supplierPaymentDueDate = nextPaymentDueDate;

    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextBase, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_payment_schedule',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: finalOrder.dataEnv === 'live' ? 'live' : 'pilot',
      detail: {
        installmentsCount: fifoSchedules.length,
        scheduledTotal,
        remainingPayable,
        nextPaymentDueDate,
        pd: nextPaymentDueDate ? nextPaymentDueDate.replace(/-/g, '') : ''
      }
    });

    return {
      orderCode,
      paymentSchedules: fifoSchedules,
      nextPaymentDueDate,
      pd: nextPaymentDueDate ? nextPaymentDueDate.replace(/-/g, '') : '',
      remainingPayable,
      scheduledTotal,
      unscheduledRemaining: Math.max(0, remainingPayable - scheduledTotal),
      order: sanitizeOrderForActor(finalOrder, actor)
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

/**
 * Thẻ 31 M01 [1.3]: Sales proposes supplier payment due date on an unlocked order
 * WITHOUT approving disbursement or creating any payment voucher (PC).
 */
async function handleProposePaymentDueDate(env, saToken, actor, body, fetcher, corsHeaders) {
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const dueDate = normalizeIsoDate(body?.proposedPaymentDueDate || body?.dueDate || body?.date || '');
  if (!dueDate) {
    return jsonResponse(
      { ok: false, error: 'INVALID_PROPOSED_DUE_DATE', message: 'Vui lòng nhập ngày đề xuất hạn thanh toán NCC hợp lệ (YYYY-MM-DD).' },
      400,
      corsHeaders
    );
  }
  const amountVnd = body?.amountVnd !== undefined && body?.amountVnd !== null && body?.amountVnd !== ''
    ? Math.max(0, Math.round(Number(body.amountVnd) || 0))
    : null;
  const note = sanitizeOpsText(body?.note || body?.proposedPaymentDueNote || '', 240);
  const nowIso = new Date().toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderName]);
    const existing = snapMap.get(orderName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const cur = { orderCode, ...existing.data };
    assertActorCanEditAndNotLocked(actor, cur);
    const curSt = String(cur.status || '').trim().toLowerCase();
    if (cur.isDeleted === true || curSt === 'deleted' || curSt === 'cancelled') {
      throw Object.assign(new Error('Không thể đề xuất hạn thanh toán cho đơn đã hủy hoặc đã xóa.'), {
        status: 409,
        code: 'ORDER_CANCELLED_OR_DELETED'
      });
    }
    const nextBase = {
      ...cur,
      orderCode,
      proposedPaymentDueDate: dueDate,
      ...(amountVnd !== null ? { proposedPaymentDueAmountVnd: amountVnd } : {}),
      proposedPaymentDueNote: note,
      proposedPaymentDueBy: actor.email,
      proposedPaymentDueByName: actor.name || actor.email,
      proposedPaymentDueAt: nowIso,
      proposedPaymentDueStatus: 'proposed',
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const finalOrder = await syncOrderAndIndexInTx(tx, env, nextBase, { isNew: false });
    appendOpsAuditInTx(tx, {
      actor,
      action: 'propose_payment_due_date',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: finalOrder.dataEnv === 'live' ? 'live' : 'pilot',
      detail: { proposedPaymentDueDate: dueDate, amountVnd, note, autoApproved: false, voucherCreated: false }
    });
    return {
      orderCode,
      proposedPaymentDueDate: dueDate,
      proposedPaymentDueAmountVnd: amountVnd,
      proposedPaymentDueNote: note,
      proposedPaymentDueStatus: 'proposed',
      autoApproved: false,
      voucherCreated: false,
      order: sanitizeOrderForActor(finalOrder, actor)
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

/**
 * T29-M04: Normalize branch VP Đà Nẵng -> Trụ sở (HQ) for NV001's 2 orders (TIMESBK2226 & TIMESBK2126)
 * across all 6 collections:
 *   1. ops_orders
 *   2. ops_order_index
 *   3. ops_vouchers_cash
 *   4. ops_commissions
 *   5. ops_invoice_requests
 *   6. ops_sales_points_ledger
 * STRICT SAFETY: Founder/SuperAdmin ONLY; defaults to dryRun: true; verifies owner === NV001;
 * preserves 100% orderCode, selling price, NET, vouchers, and history.
 */
const NORMALIZE_HQ_DEFAULT_ORDERS = Object.freeze(['TIMESBK2226', 'TIMESBK2126']);
const NORMALIZE_HQ_TARGET_BRANCH = 'Trụ sở';
const NORMALIZE_HQ_TARGET_BRANCH_CODE = 'HQ';
const NORMALIZE_HQ_6_COLLECTIONS = Object.freeze([
  OPS_COLLECTIONS.ORDERS,
  OPS_COLLECTIONS.ORDER_INDEX,
  OPS_COLLECTIONS.VOUCHERS_CASH,
  OPS_COLLECTIONS.COMMISSIONS,
  OPS_COLLECTIONS.INVOICE_REQUESTS,
  OPS_COLLECTIONS.SALES_POINTS_LEDGER
]);

function isOrderOwnedByExpectedStaff(order = {}, expectedStaffId = 'NV001', staffDirectory = null) {
  const targetId = String(expectedStaffId || 'NV001').trim().toUpperCase();
  const orderStaffId = String(order.salesStaffId || '').trim().toUpperCase();
  if (orderStaffId && orderStaffId === targetId) return true;
  const salesEmail = normalizeEmail(order.salesEmail || order.createdBy || '');
  if (targetId === 'NV001' && salesEmail === FOUNDER_SUPER_ADMIN_EMAIL) return true;
  if (salesEmail && staffDirectory?.byEmail instanceof Map) {
    const entry = staffDirectory.byEmail.get(salesEmail);
    if (entry && String(entry.staffId || '').trim().toUpperCase() === targetId) return true;
  }
  return false;
}

async function handleNormalizeOrderBranchHq(env, saToken, actor, body, config, fetcher, corsHeaders) {
  if (!canActorNormalizeOrderBranchHq(actor)) {
    return jsonResponse(
      { ok: false, error: 'FOUNDER_ONLY_ACTION', message: 'Chỉ Founder / SuperAdmin mới được chuẩn hóa văn phòng Trụ sở (HQ).' },
      403,
      corsHeaders
    );
  }
  // Fail-Closed default: dryRun = true unless explicitly passed false
  const dryRun = body?.dryRun !== false;
  const expectedOwnerStaffId = sanitizeOpsText(body?.expectedOwnerStaffId || 'NV001', 16).toUpperCase() || 'NV001';
  const rawCodes = Array.isArray(body?.orderCodes) && body.orderCodes.length > 0
    ? body.orderCodes
    : NORMALIZE_HQ_DEFAULT_ORDERS;
  const orderCodes = Array.from(
    new Set(rawCodes.map((c) => cleanOpsDocId(c, 40).toUpperCase()).filter(Boolean))
  ).slice(0, 20);

  if (orderCodes.length === 0) {
    return jsonResponse({ ok: false, error: 'ORDER_CODES_REQUIRED' }, 400, corsHeaders);
  }

  const staffDirectory = await loadStaffDirectoryForHydration(env, saToken, fetcher).catch(() => null);
  const nowIso = new Date().toISOString();
  const secondaryCollections = [
    OPS_COLLECTIONS.VOUCHERS_CASH,
    OPS_COLLECTIONS.COMMISSIONS,
    OPS_COLLECTIONS.INVOICE_REQUESTS,
    OPS_COLLECTIONS.SALES_POINTS_LEDGER
  ];

  const results = [];
  let totalDocsToUpdate = 0;
  let totalDocsUpdated = 0;

  for (const orderCode of orderCodes) {
    const orderDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher).catch(() => null);
    if (!orderDoc || !orderDoc.data) {
      results.push({
        orderCode,
        eligible: false,
        status: 'NOT_FOUND',
        ownerVerified: false,
        diffs: []
      });
      continue;
    }
    const order = { orderCode, ...orderDoc.data };
    const ownerVerified = isOrderOwnedByExpectedStaff(order, expectedOwnerStaffId, staffDirectory);
    if (!ownerVerified) {
      results.push({
        orderCode,
        eligible: false,
        status: 'OWNER_MISMATCH',
        ownerVerified: false,
        actualOwner: {
          salesStaffId: String(order.salesStaffId || ''),
          salesEmail: String(order.salesEmail || order.createdBy || '')
        },
        expectedOwnerStaffId,
        reason: `Chủ sở hữu đơn không khớp ${expectedOwnerStaffId} — từ chối chỉnh sửa.`,
        diffs: []
      });
      continue;
    }

    const diffs = [];
    const orderNeedsUpdate = String(order.branch || '').trim() !== NORMALIZE_HQ_TARGET_BRANCH
      || formatCanonicalBranchCode(order.branchCode || order.branch || '') !== NORMALIZE_HQ_TARGET_BRANCH_CODE;
    diffs.push({
      collection: OPS_COLLECTIONS.ORDERS,
      docId: orderCode,
      before: { branch: String(order.branch || ''), branchCode: String(order.branchCode || '') },
      after: { branch: NORMALIZE_HQ_TARGET_BRANCH, branchCode: NORMALIZE_HQ_TARGET_BRANCH_CODE },
      willUpdate: orderNeedsUpdate
    });
    diffs.push({
      collection: OPS_COLLECTIONS.ORDER_INDEX,
      docId: String(order.indexMonthShard || order.indexActiveBucket || `${order.dataEnv === 'live' ? 'live' : 'pilot'}_index`),
      before: { branchCode: String(order.branchCode || '') },
      after: { branchCode: NORMALIZE_HQ_TARGET_BRANCH_CODE },
      willUpdate: orderNeedsUpdate
    });

    const secondaryMatches = [];
    for (const colName of secondaryCollections) {
      const qRes = await fsRunQuery(
        env,
        saToken,
        colName,
        { fieldPath: 'orderCode', op: 'EQUAL', value: orderCode, limit: 100, fallbackToBounded: true, maxFallbackDocs: 500 },
        fetcher
      ).catch(() => ({ docs: [] }));
      for (const row of (qRes?.docs || [])) {
        const docId = String(row.id || '').trim();
        const d = row.data || {};
        if (!docId) continue;
        if (String(d.orderCode || '').trim().toUpperCase() !== orderCode) continue;
        const needsUpd = String(d.branch || '').trim() !== NORMALIZE_HQ_TARGET_BRANCH
          || formatCanonicalBranchCode(d.branchCode || d.branch || '') !== NORMALIZE_HQ_TARGET_BRANCH_CODE;
        diffs.push({
          collection: colName,
          docId,
          before: { branch: String(d.branch || ''), branchCode: String(d.branchCode || '') },
          after: { branch: NORMALIZE_HQ_TARGET_BRANCH, branchCode: NORMALIZE_HQ_TARGET_BRANCH_CODE },
          willUpdate: needsUpd
        });
        if (needsUpd) {
          secondaryMatches.push({ collection: colName, docId, data: d });
        }
      }
    }

    const orderDiffCount = diffs.filter((d) => d.willUpdate).length;
    totalDocsToUpdate += orderDiffCount;

    if (!dryRun && orderDiffCount > 0) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
        const snapMap = await tx.batchGet([orderName]);
        const freshSnap = snapMap.get(orderName);
        if (!freshSnap?.exists || !freshSnap.data) {
          throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
        }
        const freshOrder = { orderCode, ...freshSnap.data };
        if (!isOrderOwnedByExpectedStaff(freshOrder, expectedOwnerStaffId, staffDirectory)) {
          throw Object.assign(new Error('OWNER_MISMATCH'), { status: 409, code: 'OWNER_MISMATCH' });
        }
        // Preserve 100% orderCode, selling price, NET, items, vouchers, history — ONLY update branch & branchCode
        const nextOrder = {
          ...freshOrder,
          orderCode,
          branch: NORMALIZE_HQ_TARGET_BRANCH,
          branchCode: NORMALIZE_HQ_TARGET_BRANCH_CODE,
          branchNormalizedAt: nowIso,
          branchNormalizedBy: actor.email,
          updatedAt: nowIso
        };
        await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

        for (const item of secondaryMatches) {
          tx.set(item.collection, item.docId, {
            ...item.data,
            branch: NORMALIZE_HQ_TARGET_BRANCH,
            branchCode: NORMALIZE_HQ_TARGET_BRANCH_CODE,
            branchNormalizedAt: nowIso,
            branchNormalizedBy: actor.email,
            updatedAt: nowIso
          });
        }

        appendOpsAuditInTx(tx, {
          actor,
          action: 'normalize_order_branch_hq',
          entityType: 'order',
          entityId: orderCode,
          dataEnv: freshOrder.dataEnv === 'live' ? 'live' : 'pilot',
          detail: {
            expectedOwnerStaffId,
            fromBranch: freshOrder.branch || '',
            fromBranchCode: freshOrder.branchCode || '',
            toBranch: NORMALIZE_HQ_TARGET_BRANCH,
            toBranchCode: NORMALIZE_HQ_TARGET_BRANCH_CODE,
            updatedDocsCount: orderDiffCount
          }
        });
      }, { fetcher });
      totalDocsUpdated += orderDiffCount;
    }

    results.push({
      orderCode,
      eligible: true,
      status: dryRun ? 'DRY_RUN_PREVIEW' : (orderDiffCount > 0 ? 'UPDATED' : 'ALREADY_HQ'),
      ownerVerified: true,
      preservedInvariants: {
        orderCode: order.orderCode,
        totalReceivable: order.totalReceivable ?? null,
        totalNet: order.totalNet ?? 0,
        totalPayable: order.totalPayable ?? 0,
        actualReceived: order.actualReceived ?? 0,
        actualPaid: order.actualPaid ?? 0
      },
      diffs,
      docsAffected: orderDiffCount
    });
  }

  return jsonResponse({
    ok: true,
    dryRun,
    expectedOwnerStaffId,
    targetBranch: NORMALIZE_HQ_TARGET_BRANCH,
    targetBranchCode: NORMALIZE_HQ_TARGET_BRANCH_CODE,
    collectionsScanned: [...NORMALIZE_HQ_6_COLLECTIONS],
    totalDocsToUpdate,
    totalDocsUpdated,
    results
  }, 200, corsHeaders);
}

const ORDER_MUTATION_ACTIONS = new Set([
  'create_quick',
  'create_detailed',
  'update_header',
  'upsert_item',
  'set_supplier_code',
  'quick_save_supplier_code',
  'update_supplier_code',
  'mark_code_returned',
  'save_payment_schedule',
  'propose_payment_due_date',
  'normalize_order_branch_hq',
  'request_cancel',
  'withdraw_cancel',
  'confirm_cancel',
  'uncancel_order',
  'restore_cancelled_order',
  'convert_ctv_request',
  'convert_ctv_request_to_order',
  'convert_ctv_request_to_booking',
  'claim_ctv_request',
  'claim_and_reply',
  'respond_ctv_request',
  'reply_ctv_request',
  'add_ctv_request_internal_note',
  'assign_ctv_request',
  'update_ctv_request_status',
  'update_ctv_request_meta',
  'respond_ctv_inquiry',
  'check_overdue_ctv_requests_30m',
  'check_overdue_30m',
  'save_ctv_reply_templates',
  'backfill_ctv_request_short_codes',
  'claim_support',
  'claim_support_ticket',
  'respond_support',
  'reply_support_ticket',
  'resolve_support',
  'resolve_support_ticket',
  'deduct_supplier_commit',
  'attach_pending_thread',
  'reject_cancel',
  'approve_cancel',
  'lock_order',
  'unlock_order',
  'lock_order_ctv_loyalty',
  'unlock_order_ctv_loyalty',
  'revoke_order_ctv_loyalty',
  'request_delete_order',
  'reject_delete_order',
  'confirm_delete_order',
  'delete_order',
  'soft_delete'
]);

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const nowMs = Number.isFinite(Number(context?.nowMs)) ? Number(context.nowMs) : Date.now();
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

  const action = String(body?.action || '').trim().toLowerCase();
  if (CORE_CTV_SELF_READ_ACTIONS.has(action)) {
    return await coreHandleCtvSelfReadRequests(request, env, body, action, fetcher, corsHeaders);
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, corsHeaders);
  }
  if (ORDER_MUTATION_ACTIONS.has(action)) {
    const roBlock = assertNotReadOnlyPersona(auth.actor, corsHeaders);
    if (roBlock) return roBlock;
  }
  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if (action === 'list') {
      return await handleListOrders(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, { isExport: false });
    }
    if (action === 'export' || action === 'export_orders') {
      const expGate = canActorExportOrders(auth.actor);
      if (!expGate.allowed) {
        return jsonResponse(
          {
            ok: false,
            error: 'EXPORT_ORDERS_FORBIDDEN',
            message: 'Bạn chưa được cấp quyền xuất danh sách đơn hàng.'
          },
          403,
          corsHeaders
        );
      }
      return await handleListOrders(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, {
        isExport: true,
        exportScope: expGate.mode === 'tax_safe' ? 'tax_vat_safe' : 'standard'
      });
    }
    if (action === 'detail') {
      return await handleOrderDetail(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'lookup_order_or_quote') {
      return await handleLookupOrderOrQuote(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'create_quick') {
      return await handleCreateQuick(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, nowMs);
    }
    if (action === 'create_detailed') {
      return await handleCreateDetailed(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, nowMs);
    }
    if (action === 'update_header') {
      return await handleUpdateHeader(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'upsert_item' || action === 'upsert_order_item' || action === 'add_order_item') {
      return await handleUpsertItem(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'set_supplier_code') {
      return await handleSetSupplierCode(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'quick_save_supplier_code' || action === 'update_supplier_code') {
      return await handleQuickSaveSupplierCode(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'mark_code_returned') {
      return await handleMarkCodeReturned(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'save_payment_schedule') {
      return await handleSavePaymentSchedule(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'propose_payment_due_date') {
      return await handleProposePaymentDueDate(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'normalize_order_branch_hq') {
      return await handleNormalizeOrderBranchHq(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'deduct_supplier_commit') {
      return await handleDeductSupplierCommit(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'attach_pending_thread') {
      return await handleAttachPendingThread(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'request_cancel') {
      return await handleRequestCancel(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'withdraw_cancel') {
      return await handleWithdrawCancel(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'reject_cancel') {
      return await handleRejectCancel(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'confirm_cancel' || action === 'approve_cancel') {
      return await handleConfirmCancel(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, nowMs);
    }
    if (action === 'uncancel_order' || action === 'restore_cancelled_order') {
      return await handleUncancelOrder(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, nowMs);
    }
    if (action === 'lock_order') {
      return await handleLockOrder(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'unlock_order') {
      return await handleUnlockOrderInOrders(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'lock_order_ctv_loyalty') {
      return await handleLockOrderCtvLoyalty(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, nowMs);
    }
    if (action === 'unlock_order_ctv_loyalty') {
      return await handleUnlockOrderCtvLoyalty(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, nowMs);
    }
    if (action === 'revoke_order_ctv_loyalty') {
      return await handleRevokeOrderCtvLoyalty(env, auth.saToken, auth.actor, body, fetcher, corsHeaders, nowMs);
    }
    // Thẻ 31 M04: Thin delegator routing all CTV Request & Support Ticket actions to functions/_lib/ctvRequestsCore.js
    const mappedCtvAction = action === 'convert_ctv_request_to_booking'
      ? 'convert_ctv_request'
      : (action === 'check_overdue_30m' ? 'check_overdue_ctv_requests_30m' : action);
    if (mappedCtvAction === 'backfill_ctv_request_short_codes') {
      return await handleBackfillCtvRequestShortCodesStrict(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (CTV_REQUEST_CORE_ACTIONS.has(mappedCtvAction)) {
      let ctvReqChildAges = null;
      if (
        (mappedCtvAction === 'claim_ctv_request' || mappedCtvAction === 'convert_ctv_request')
        && body?.requestId
        && !Array.isArray(body?.items)
        && !body?.item
      ) {
        const reqSnap = await fsGetDoc(env, auth.saToken, 'portal_orders', cleanOpsDocId(body.requestId, 128), fetcher).catch(() => null);
        const rd = reqSnap?.data || null;
        if (rd && (rd.childAgesRaw !== undefined || rd.childAgesPublic !== undefined || rd.childAgesEntries !== undefined || rd.childAgesText !== undefined)) {
          ctvReqChildAges = rd;
        }
      }
      const normalizeItemForCtv = (raw, opts) => {
        if (
          ctvReqChildAges
          && raw
          && typeof raw === 'object'
          && raw.childAgesRaw === undefined
          && raw.childAgesPublic === undefined
          && raw.childAgesEntries === undefined
        ) {
          const checkInRef = normalizeIsoDate(raw.checkIn || ctvReqChildAges.checkIn || '');
          const carried = carryCtvChildAges(body, ctvReqChildAges, checkInRef);
          return normalizeItemInput({
            ...raw,
            childAgesText: body?.childAgesText ?? body?.childAges ?? ctvReqChildAges.childAgesText ?? ctvReqChildAges.childAges ?? (carried.childAgesPublicFallback || ''),
            ...(carried.childAgesRaw ? { childAgesRaw: carried.childAgesRaw } : {})
          }, opts);
        }
        return normalizeItemInput(raw, opts);
      };

      const isListReq = mappedCtvAction === 'list_ctv_requests';
      const dispatchBody = isListReq
        ? { ...body, statusFilter: 'all', status: 'all', shortPrefix: '', limit: 500 }
        : body;

      const ctvRes = await dispatchCtvRequestAction(mappedCtvAction, {
        env,
        saToken: auth.saToken,
        actor: auth.actor,
        body: dispatchBody,
        config,
        fetcher,
        corsHeaders,
        nowMs,
        deps: {
          normalizeItemInput: normalizeItemForCtv,
          buildOrderWithSummary,
          loadOrderItemsFromSnap,
          validateItemsRoomsCountOrError,
          resolveOrderLoyaltySnapshotInTx
        }
      });
      if (isListReq && ctvRes && ctvRes.status === 200) {
        const cloned = await ctvRes.clone().json().catch(() => null);
        if (cloned && Array.isArray(cloned.items || cloned.requests)) {
          const effNowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : nowMs;
          const isUnified = body?.unified === true;
          const rawSf = String(body?.statusFilter || body?.status || (isUnified ? 'actionable' : 'pending')).trim().toLowerCase();
          const reqStatusFilter = rawSf === 'needs_action' ? 'actionable' : rawSf;
          const reqLimit = Math.min(500, Math.max(1, Math.floor(Number(body?.limit) || 200)));
          const rawList = Array.isArray(cloned.items) ? cloned.items : cloned.requests;

          // Dedupe strictly by canonical requestId so tab "Tất cả" sees each request exactly ONCE
          const seenIds = new Set();
          const deduped = [];
          for (const rec of rawList) {
            if (!rec || typeof rec !== 'object') continue;
            const key = String(rec.requestId || rec.id || '').trim().toLowerCase();
            if (!key || seenIds.has(key)) continue;
            seenIds.add(key);

            const srcCol = rec.requestKind === 'SUPPORT_FEEDBACK' ? 'portal_support_requests' : '';
            const shortPrefix = classifyCtvShortPrefixStrict(rec, srcCol);
            const displayShortCode = buildDisplayShortCodeFallback(rec, shortPrefix);
            const lc = computeRequestLifecycleAndOverdue(rec, effNowMs);
            const rawOwnerTeam = String(rec.ownerTeam || '').trim().toLowerCase();
            const hasSalesOwner = Boolean(
              normalizeEmail(rec.assignedSalesEmail || rec.assignedOwnerEmail || '')
              || normalizeEmail(rec.claimedBySalesEmail || rec.claimedByEmail || '')
            );
            const safeOwnerTeam = (!hasSalesOwner && (rawOwnerTeam === 'web_admin' || rawOwnerTeam === 'it' || rawOwnerTeam === 'product'))
              ? 'founder'
              : (rec.ownerTeam || '');

            deduped.push({
              ...rec,
              legacyRequestId: rec.legacyRequestId || rec.requestId,
              shortPrefix,
              displayShortCode,
              ownerTeam: safeOwnerTeam,
              lifecycleStatus: lc.lifecycleStatus,
              isPending: lc.isPending,
              isInProgress: lc.isInProgress,
              isActionable: lc.isActionable,
              isUnassigned: lc.isUnassigned,
              isOverdue30m: lc.isOverdue30m,
              overdueMinutes: lc.overdueMinutes
            });
          }

          let actionableCount = 0;
          let pendingCount = 0;
          let inProgressCount = 0;
          let doneCount = 0;
          let unassignedCount = 0;
          let overdue30mCount = 0;
          let inquiryPendingCount = 0;
          let bookingPendingCount = 0;
          let supportPendingCount = 0;
          let ycCount = 0;
          let ttCount = 0;
          const shortPrefixCounts = { GIA: 0, HT: 0, BS: 0 };

          for (const r of deduped) {
            if (r.lifecycleStatus === 'pending') {
              pendingCount += 1;
              actionableCount += 1;
              if (r.requestKind === 'SUPPORT_FEEDBACK') supportPendingCount += 1;
              else if (r.requestKind === 'ROOM_INQUIRY') inquiryPendingCount += 1;
              else bookingPendingCount += 1;
            } else if (r.lifecycleStatus === 'in_progress') {
              inProgressCount += 1;
            } else {
              doneCount += 1;
            }
            if (r.isActionable && r.isUnassigned) unassignedCount += 1;
            if (r.isOverdue30m) overdue30mCount += 1;
            if (r.requestKind === 'SUPPORT_FEEDBACK') ttCount += 1;
            else ycCount += 1;
            if (r.shortPrefix === 'BS') shortPrefixCounts.BS += 1;
            else if (r.shortPrefix === 'HT') shortPrefixCounts.HT += 1;
            else shortPrefixCounts.GIA += 1;
          }

          let filtered = deduped;
          if (reqStatusFilter === 'actionable' || reqStatusFilter === 'pending') {
            filtered = deduped.filter((r) => r.lifecycleStatus === 'pending');
          } else if (reqStatusFilter === 'in_progress') {
            filtered = deduped.filter((r) => r.lifecycleStatus === 'in_progress');
          } else if (reqStatusFilter === 'done') {
            filtered = deduped.filter((r) => r.lifecycleStatus === 'done');
          } else if (reqStatusFilter === 'unassigned') {
            filtered = deduped.filter((r) => r.isActionable && r.isUnassigned);
          } else if (reqStatusFilter === 'overdue_30m') {
            filtered = deduped.filter((r) => r.isOverdue30m);
          } else if (reqStatusFilter === 'waiting_confirm') {
            filtered = deduped.filter((r) => /chờ khách chốt|chờ ctv/i.test(String(r.status || r.statusLabel || '')));
          } else if (reqStatusFilter === 'claimed') {
            filtered = deduped.filter((r) => Boolean(r.claimedBySalesEmail || r.claimedByEmail) || r.lifecycleStatus === 'in_progress');
          }

          const reqShortPrefix = String(body?.shortPrefix || '').trim().toUpperCase();
          if (reqShortPrefix === 'GIA' || reqShortPrefix === 'HT' || reqShortPrefix === 'BS') {
            filtered = filtered.filter((r) => r.shortPrefix === reqShortPrefix);
          }

          const sliced = filtered.slice(0, reqLimit);
          return jsonResponse({
            ...cloned,
            items: sliced,
            requests: sliced,
            total: filtered.length,
            pendingCount,
            inProgressCount,
            doneCount,
            inquiryPendingCount,
            bookingPendingCount,
            supportPendingCount,
            counts: {
              actionableCount,
              unassignedCount,
              overdue30mCount,
              ycCount,
              ttCount,
              totalCount: deduped.length
            },
            shortPrefixCounts
          }, 200, corsHeaders);
        }
      }
      return ctvRes;
    }
    if (action === 'unc_alerts') {
      return await handleUncAlerts(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'request_delete_order') {
      return await handleRequestDeleteOrder(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'reject_delete_order') {
      return await handleRejectDeleteOrder(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'confirm_delete_order' || action === 'delete_order' || action === 'soft_delete') {
      return await handleConfirmDeleteOrder(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const payloadExtra = err?.payload && typeof err.payload === 'object' ? err.payload : {};
    const extra = err?.extra && typeof err.extra === 'object' ? err.extra : {};
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR', ...payloadExtra, ...extra },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
