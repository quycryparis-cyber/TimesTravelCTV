/**
 * Times Travel CTV v6.8.31 — Open MB Bank VietQR Dynamic / MB Paygate Webhook Architecture
 * File: functions/api/mb-vietqr-webhook.js
 *
 * Security & Safety Guarantees:
 *   1. Verifies HMAC-SHA256 signature (`X-MB-Signature`) + timestamp skew <= 300s (`X-MB-Timestamp`) + HTTPS TLS.
 *      Fail-Closed 503 MB_PAYGATE_SECRET_NOT_CONFIGURED when secret is missing in live mode.
 *   2. Hard Live Safety Gate (`mbAutoReceiptLiveEnabled: false` DEFAULT OFF):
 *      Rejects live auto-receipt writes with 503 MB_AUTO_RECEIPT_LIVE_OFF unless explicitly enabled
 *      in `ops_system_config/default` after MB Bank certification.
 *      Supports full simulated A-Z testing in `pilot` / `simulatedMode: true`.
 *   3. Atomic Idempotency Lock (`buildQrBankEventLockKey(bankAccount, bankRef)` in `ops_qr_webhook_events`)
 *      plus cross-check against `ops_bank_transactions` inside 1 ACID Firestore transaction:
 *      0 duplicate PT, 0 duplicate QR points on replay or duplicate bank statement.
 *   4. Strict Routing & 4-Account-Group Isolation:
 *      - ONLY `COMPANY_BANK` (`isQrEligibleAccountGroup === true`) is eligible for QR auto-receipt & +1 QR point.
 *      - `PL_ACCOUNT`, `NTS_ACCOUNT`, `OTHER_SOURCE` NEVER auto-issue PT or +1 QR point (routed to PTC).
 *      - Manual transfer (`isVerifiedDynamicQr !== true`) NEVER awards +1 QR point (routed to PTC).
 *      - Overpayment (`amount > remainingReceivable`) or unmatched order -> PTC (`OVERPAYMENT_TO_PTC` / `UNMATCHED_ORDER_TO_PTC`).
 *      - Valid dynamic QR match (`amount <= remainingReceivable`) -> auto-issues canonical A4 PT (`sourceTag: 'QR_AUTO_RECEIPT'`).
 *      - Parallel `+1` QR Sales point (`QR_PAID__<ROOT_ORDER_CODE>`, `expenseGroup: 'MARKETING_EXPENSE'`, `deductedFromCommission: false`)
 *        is awarded ONCE ONLY when cumulative verified dynamic QR receipts cover 100% of net payable (`allReceiptsViaDynamicQr === true`).
 *      - Reversal/cancel/refund records reversal without mutating locked/closed periods and blocks duplicate positive QR points.
 *   5. Zero Unicode Emoji, Zero secrets in code/Sheets.
 */
import {
  hmacSha256HexEdge,
  timingSafeEqualStr,
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_ITEM_STATUSES,
  OPS_FUND_ACCOUNT_GROUPS,
  normalizeFundAccountGroup,
  isQrEligibleAccountGroup,
  buildQrBankEventLockKey,
  normalizeCanonicalStaffId,
  formatCanonicalBranchCode,
  cleanOpsDocId,
  sanitizeOpsText,
  hashOrderCode,
  getVnDateParts,
  mergeActivePendingPtcNos
} from '../_lib/opsSchema.js';
import {
  VOUCHER_TYPES,
  EXTENDED_VOUCHER_TYPES,
  ACCOUNT_GROUP_BITS,
  BUSINESS_CATEGORIES,
  VOUCHER_SCOPES,
  ACCOUNTING_IMPACTS,
  BANK_TX_DIRECTIONS,
  ALLOCATION_STATUSES,
  assertFinanceWriteAllowed,
  buildCanonicalTxLockId,
  normalizeReconcileTxRef
} from '../_lib/opsFinanceSchema.js';
import {
  getSaToken,
  fsGetDoc,
  fsDocName,
  runFirestoreTransaction,
  allocateCounterBatchInTx,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx
} from '../_lib/opsFirestore.js';
import {
  SALES_POINTS_RULES,
  buildSalesPointDedupKey
} from '../_lib/loyaltyCore.js';
import { appendCrmCashEvent } from '../_lib/crmSyncHelper.js';
import {
  buildTingeePushNotificationDoc,
  dispatchReceiptNotificationAfterCommit
} from '../_lib/fcmEdgePush.js';

export const MB_WEBHOOK_DEFAULTS = Object.freeze({
  maxTimestampSkewSec: 300,
  defaultLiveAutoReceiptEnabled: false,
  headerSignature: 'X-MB-Signature',
  headerTimestamp: 'X-MB-Timestamp',
  sourceTagAutoReceipt: 'QR_AUTO_RECEIPT',
  sourceTagManualToPtc: 'MANUAL_TRANSFER_TO_PTC',
  sourceTagNonCompanyToPtc: 'NON_COMPANY_ACCOUNT_TO_PTC'
});

const REVERSAL_EVENT_TYPES = new Set(['REVERSAL', 'REFUND', 'CANCEL', 'CANCELLED', 'CHARGEBACK', 'VOID']);
const CANONICAL_ORDER_CODE_RE = /\b((?:TIMESBK|TIMESDVL|TIMESTD)\d{3,10})\b/i;
const RECONCILE_2027_LOCK_COLLECTION = 'ops_reconcile_locks';

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-MB-Signature, X-MB-Timestamp, X-MB-Secret',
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

/**
 * Extracts exact canonical internal order code (`TIMESBK...` / `TIMESDVL...` / `TIMESTD...`) from bank memo.
 */
export function extractCanonicalOrderCodeFromMemo(memo) {
  const m = CANONICAL_ORDER_CODE_RE.exec(String(memo || '').trim());
  return m ? String(m[1]).trim().toUpperCase() : '';
}

function normalizeRootOrderCode(orderCode, explicitRoot = '') {
  const raw = String(explicitRoot || orderCode || '').trim().toUpperCase();
  return cleanOpsDocId(raw.replace(/[-_](?:SPLIT|SUB|EXT|ADD|V)\d*$/i, ''), 48);
}

function normalizeIsoDate(raw, fallbackIso) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || '').trim());
  return m ? m[1] : String(fallbackIso || new Date().toISOString()).slice(0, 10);
}

function resolveWebhookFundAccountGroup(rawGroup, bankAccount = '', sysCfg = {}) {
  const rawStr = String(rawGroup || '').trim().toUpperCase();
  if (rawStr) {
    if (rawStr === 'COMPANY_ACCOUNT') return 'COMPANY_BANK';
    return normalizeFundAccountGroup(rawStr);
  }
  const cleanAcc = String(bankAccount || '').replace(/\s+/g, '');
  const list = Array.isArray(sysCfg?.financeLiveConfig?.bankAccounts) ? sysCfg.financeLiveConfig.bankAccounts : [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const num = String(item.accountNumber || item.accountNo || item.number || '').replace(/\s+/g, '');
    if (num && cleanAcc && num === cleanAcc) {
      const cfgGrp = String(item.fundAccountGroup || item.accountGroup || '').trim().toUpperCase();
      if (cfgGrp === 'COMPANY_ACCOUNT') return 'COMPANY_BANK';
      return normalizeFundAccountGroup(cfgGrp || 'COMPANY_BANK');
    }
  }
  return 'COMPANY_BANK';
}

function parseTimestampSec(rawTs) {
  const str = String(rawTs ?? '').trim();
  if (!str) return NaN;
  if (/^\d{10,13}$/.test(str)) {
    const n = Number(str);
    return str.length >= 13 ? Math.floor(n / 1000) : Math.floor(n);
  }
  const ms = Date.parse(str);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}

/**
 * Canonical MB Paygate HMAC-SHA256 signing formula: HMAC_SHA256(secret, `${timestamp}.${rawBody}`).
 */
export async function computeMbWebhookHmacHex(rawBody, timestamp, secret) {
  const canonicalPayload = `${String(timestamp ?? '').trim()}.${String(rawBody ?? '')}`;
  return hmacSha256HexEdge(canonicalPayload, String(secret || ''));
}

/**
 * Verifies MB Bank webhook HMAC-SHA256 signature and timestamp skew (<= 300s).
 */
export async function verifyMbWebhookAuth({
  rawBody = '',
  signature = '',
  timestamp = '',
  secret = '',
  nowMs = Date.now(),
  maxSkewSec = MB_WEBHOOK_DEFAULTS.maxTimestampSkewSec
} = {}) {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) {
    return { ok: false, status: 503, error: 'MB_PAYGATE_SECRET_NOT_CONFIGURED' };
  }
  const rawTs = String(timestamp ?? '').trim();
  const tsSec = parseTimestampSec(rawTs);
  if (!Number.isFinite(tsSec) || tsSec <= 0) {
    return { ok: false, status: 401, error: 'INVALID_MB_TIMESTAMP', message: 'Thiếu hoặc sai định dạng X-MB-Timestamp.' };
  }
  const nowSec = Math.floor(Number(nowMs || Date.now()) / 1000);
  const skewSec = Math.abs(nowSec - tsSec);
  if (skewSec > maxSkewSec) {
    return {
      ok: false,
      status: 401,
      error: 'MB_WEBHOOK_TIMESTAMP_SKEW',
      skewSec,
      maxSkewSec,
      message: `Chênh lệch thời gian webhook (${skewSec}s) vượt ngưỡng cho phép ${maxSkewSec}s.`
    };
  }

  const cleanSig = String(signature || '').trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanSig)) {
    return { ok: false, status: 401, error: 'INVALID_MB_SIGNATURE', message: 'Chữ ký X-MB-Signature không hợp lệ.' };
  }
  const expectedHex = (await computeMbWebhookHmacHex(rawBody, rawTs, cleanSecret)).toLowerCase();
  if (!timingSafeEqualStr(cleanSig, expectedHex)) {
    return { ok: false, status: 401, error: 'INVALID_MB_SIGNATURE', message: 'Xác thực chữ ký HMAC-SHA256 MB Bank thất bại.' };
  }
  return { ok: true, status: 200, tsSec, skewSec };
}

function isRequestHttpsOrLocal(urlStr) {
  const s = String(urlStr || '').trim().toLowerCase();
  if (!s) return true;
  if (s.startsWith('https://')) return true;
  if (/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(s)) return true;
  return false;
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
          readCache.set(dn, fetched.get(dn) || { exists: false, data: null, updateTime: '' });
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
      pendingWrites.set(dn, { kind: 'set', collection, docId, dataObj: nextData, updateMask: null });
    },
    delete(collection, docId) {
      const dn = fsDocName(env, collection, docId);
      readCache.set(dn, { exists: false, data: null, updateTime: '' });
      pendingWrites.set(dn, { kind: 'delete', collection, docId });
    },
    flush() {
      for (const op of pendingWrites.values()) {
        if (op.kind === 'delete') rawTx.delete(op.collection, op.docId);
        else rawTx.set(op.collection, op.docId, op.dataObj);
      }
      pendingWrites.clear();
    }
  };
}

function collectOrderIndexDocNames(env, order) {
  if (!order || !order.orderCode) return [];
  const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
  const names = [
    fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${dataEnv}_manifest`),
    fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, order.indexActiveBucket || `${dataEnv}_active_${hashOrderCode(order.orderCode)}`)
  ];
  if (order.indexMonthShard) {
    names.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, order.indexMonthShard));
  }
  return names;
}

function buildEmptySalesPointsSummary(staffId, salesEmail, salesName, nowIso) {
  return {
    staffId,
    salesEmail: String(salesEmail || '').trim().toLowerCase(),
    salesName: sanitizeOpsText(salesName || '', 120),
    availablePoints: 0,
    pendingReversalDebt: 0,
    lifetimeEarnedPoints: 0,
    lifetimeReversedPoints: 0,
    lifetimePaidOutPoints: 0,
    verifiedCtvCount: 0,
    referralPoints: 0,
    firstWebOrderPoints: 0,
    nextWebOrderPoints: 0,
    outsideWebOrderPoints: 0,
    qrPaidPoints: 0,
    qrPaidOrdersCount: 0,
    lastClosedPeriodKey: '',
    expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
    deductedFromCommission: false,
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

function sanitizeCounterPrefix(raw, fallback) {
  const clean = sanitizeOpsText(raw || '', 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return clean || fallback;
}

const SYSTEM_WEBHOOK_ACTOR = Object.freeze({
  uid: 'system:mb_vietqr_webhook',
  email: 'system:mb_vietqr_webhook',
  name: 'MB Bank VietQR Webhook',
  staffRole: 'system_webhook'
});

/**
 * Pure event router classifier for testing & deterministic auditability.
 */
export function classifyMbWebhookCreditEvent({
  accountGroup = 'COMPANY_BANK',
  order = null,
  orderCode = '',
  amount = 0,
  isVerifiedDynamicQr = false,
  dataEnv = 'pilot'
} = {}) {
  const normGroup = resolveWebhookFundAccountGroup(accountGroup);
  if (!isQrEligibleAccountGroup(normGroup)) {
    return {
      route: 'PTC',
      reasonCode: 'NON_COMPANY_ACCOUNT_TO_PTC',
      pendingReason: 'NON_COMPANY_ACCOUNT',
      autoIssuePt: false,
      eligibleForQrPoint: false,
      fundAccountGroup: normGroup
    };
  }
  if (!orderCode || !order) {
    return {
      route: 'PTC',
      reasonCode: 'UNMATCHED_ORDER_TO_PTC',
      pendingReason: orderCode ? 'ORDER_NOT_FOUND' : 'MISSING_ORDER_CODE',
      autoIssuePt: false,
      eligibleForQrPoint: false,
      fundAccountGroup: normGroup
    };
  }
  const orderEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
  if (orderEnv !== dataEnv || order.isDeleted === true || order.status === OPS_ITEM_STATUSES.CANCELLED || order.status === 'deleted') {
    return {
      route: 'PTC',
      reasonCode: 'UNMATCHED_ORDER_TO_PTC',
      pendingReason: 'ORDER_NOT_ELIGIBLE',
      autoIssuePt: false,
      eligibleForQrPoint: false,
      fundAccountGroup: normGroup
    };
  }
  if (order.isLocked === true) {
    return {
      route: 'PTC',
      reasonCode: 'ORDER_LOCKED_TO_PTC',
      pendingReason: 'ORDER_LOCKED',
      autoIssuePt: false,
      eligibleForQrPoint: false,
      fundAccountGroup: normGroup
    };
  }
  if (isVerifiedDynamicQr !== true) {
    return {
      route: 'PTC',
      reasonCode: 'MANUAL_TRANSFER_TO_PTC',
      pendingReason: 'MANUAL_TRANSFER_RECONCILE',
      autoIssuePt: false,
      eligibleForQrPoint: false,
      fundAccountGroup: normGroup
    };
  }

  const grossTotal = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  const voucherDiscountVnd = Math.max(0, Math.round(Number(order.voucherDiscountVnd) || 0));
  const netPayable = Math.max(0, grossTotal - voucherDiscountVnd);
  const actualReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const netCustomerReceived = Math.max(0, actualReceived - refundPaid);
  const remainingReceivable = Math.max(0, netPayable - netCustomerReceived);

  if (netPayable <= 0 || remainingReceivable <= 0 || amount > remainingReceivable) {
    return {
      route: 'PTC',
      reasonCode: 'OVERPAYMENT_TO_PTC',
      pendingReason: 'EXCEEDS_REMAINING_RECEIVABLE',
      autoIssuePt: false,
      eligibleForQrPoint: false,
      fundAccountGroup: normGroup,
      remainingReceivable,
      netPayable
    };
  }

  return {
    route: 'PT',
    reasonCode: 'AUTO_ISSUED_PT',
    pendingReason: '',
    autoIssuePt: true,
    eligibleForQrPoint: true,
    fundAccountGroup: normGroup,
    remainingReceivable,
    netPayable,
    actualReceivedBefore: actualReceived,
    netCustomerReceivedBefore: netCustomerReceived
  };
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const nowMs = Number(context.nowMs || Date.now());
  const nowIso = new Date(nowMs).toISOString();
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  const rawBody = await request.text();
  let body;
  try {
    body = JSON.parse(rawBody || '{}');
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: 'INVALID_JSON_OBJECT' }, 400, corsHeaders);
  }

  const simulatedMode = body.simulatedMode === true;

  // 1. TLS transport check (fail-closed on non-HTTPS non-localhost live calls)
  if (!simulatedMode && !isRequestHttpsOrLocal(request.url)) {
    return jsonResponse(
      { ok: false, error: 'TLS_REQUIRED', message: 'Webhook MB Bank bắt buộc kết nối HTTPS/TLS.' },
      403,
      corsHeaders
    );
  }

  // 2. Fail-Closed Secret Configuration Check (503 MB_PAYGATE_SECRET_NOT_CONFIGURED)
  const webhookSecret = String(env?.MB_PAYGATE_WEBHOOK_SECRET || env?.MB_VIETQR_WEBHOOK_SECRET || '').trim();
  if (!webhookSecret) {
    return jsonResponse(
      {
        ok: false,
        error: 'MB_PAYGATE_SECRET_NOT_CONFIGURED',
        message: 'Chưa cấu hình khóa bí mật MB_PAYGATE_WEBHOOK_SECRET trên máy chủ Edge.'
      },
      503,
      corsHeaders
    );
  }

  // 3. HMAC-SHA256 Signature + Timestamp Skew (<= 300s) Verification
  const signatureHdr = request.headers.get(MB_WEBHOOK_DEFAULTS.headerSignature) || request.headers.get('x-mb-signature') || '';
  const timestampHdr = request.headers.get(MB_WEBHOOK_DEFAULTS.headerTimestamp) || request.headers.get('x-mb-timestamp') || '';
  const authCheck = await verifyMbWebhookAuth({
    rawBody,
    signature: signatureHdr,
    timestamp: timestampHdr,
    secret: webhookSecret,
    nowMs,
    maxSkewSec: MB_WEBHOOK_DEFAULTS.maxTimestampSkewSec
  });
  if (!authCheck.ok) {
    return jsonResponse(
      {
        ok: false,
        error: authCheck.error,
        message: authCheck.message || 'Xác thực webhook MB Bank thất bại.',
        ...(authCheck.skewSec !== undefined ? { skewSec: authCheck.skewSec, maxSkewSec: authCheck.maxSkewSec } : {})
      },
      authCheck.status || 401,
      corsHeaders
    );
  }

  // 4. Load system config & enforce Hard Live Safety Gate (mbAutoReceiptLiveEnabled: false DEFAULT OFF)
  let saToken;
  try {
    saToken = await getSaToken(env, fetcher);
  } catch (err) {
    return jsonResponse({ ok: false, error: err?.message || 'SA_TOKEN_ERROR' }, 500, corsHeaders);
  }

  const sysCfgSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const sysCfg = sysCfgSnap?.data && typeof sysCfgSnap.data === 'object' ? sysCfgSnap.data : {};
  const finCfg = sysCfg.financeLiveConfig && typeof sysCfg.financeLiveConfig === 'object' ? sysCfg.financeLiveConfig : {};

  const requestedEnv = body.dataEnv === 'live' ? 'live' : (body.dataEnv === 'pilot' ? 'pilot' : '');
  const dataEnv = requestedEnv || (sysCfg.activeDataEnv === 'live' ? 'live' : 'pilot');
  const mbAutoReceiptLiveEnabled = sysCfg.mbAutoReceiptLiveEnabled === true || finCfg.mbAutoReceiptLiveEnabled === true;

  if (dataEnv === 'live' && !mbAutoReceiptLiveEnabled) {
    return jsonResponse(
      {
        ok: false,
        error: 'MB_AUTO_RECEIPT_LIVE_OFF',
        dataEnv: 'live',
        mbAutoReceiptLiveEnabled: false,
        message: 'Tự động lập Phiếu thu MB Bank VietQR trên Live đang TẮT mặc định cho đến khi hoàn tất chứng nhận MB Bank.'
      },
      503,
      corsHeaders
    );
  }

  const ksCheck = assertFinanceWriteAllowed({
    ...finCfg,
    ...sysCfg,
    killSwitchFinanceWrite: sysCfg.killSwitchFinanceWrite === true || finCfg.killSwitchFinanceWrite === true
  });
  if (!ksCheck.ok) {
    return jsonResponse(
      { ok: false, error: ksCheck.error, message: ksCheck.message, killSwitch: 'killSwitchFinanceWrite' },
      ksCheck.status || 423,
      corsHeaders
    );
  }

  // 5. Normalize & Validate Event Payload
  const rawEventType = String(body.eventType || body.type || 'CREDIT').trim().toUpperCase();
  const isReversal = REVERSAL_EVENT_TYPES.has(rawEventType);
  const bankAccount = sanitizeOpsText(body.bankAccount || body.accountNumber || body.accountNo || '', 64);
  const bankRef = sanitizeOpsText(body.bankRef || body.ftCode || body.txRef || body.referenceCode || '', 80);
  const originalBankRef = sanitizeOpsText(body.originalBankRef || body.origBankRef || body.refBankRef || bankRef, 80);
  const amount = Math.round(Number(body.amount ?? body.amountVnd ?? 0) || 0);
  const memo = sanitizeOpsText(body.memo || body.description || body.transferContent || '', 500);
  const qrRef = sanitizeOpsText(body.qrRef || body.dynamicQrRef || body.vietQrRef || '', 80);
  const txDate = normalizeIsoDate(body.txDate || body.transactionDate, nowIso);
  const bankPayerName = sanitizeOpsText(
    body.bankPayerName || body.payerName || body.remitterName || body.senderName || body.counterpartyName || '',
    160
  );
  const payerName = bankPayerName;
  const payerVerificationStatus = bankPayerName ? 'verified_qr' : 'unverified_qr';
  const fundAccountGroup = resolveWebhookFundAccountGroup(body.accountGroup || body.fundAccountGroup || '', bankAccount, sysCfg);
  const isVerifiedDynamicQr = Boolean(
    body.isVerifiedDynamicQr === true
    && qrRef.length >= 4
    && isQrEligibleAccountGroup(fundAccountGroup)
  );
  const memoOrderCode = extractCanonicalOrderCodeFromMemo(memo) || cleanOpsDocId(body.orderCode || '', 48).toUpperCase();

  const baseLockKey = buildQrBankEventLockKey(bankAccount, bankRef);
  if (!baseLockKey) {
    return jsonResponse(
      { ok: false, error: 'MISSING_BANK_ACCOUNT_OR_REF', message: 'Thiếu số tài khoản (bankAccount) hoặc mã giao dịch ngân hàng (bankRef).' },
      400,
      corsHeaders
    );
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return jsonResponse(
      { ok: false, error: 'INVALID_AMOUNT', message: 'Số tiền giao dịch phải lớn hơn 0.' },
      400,
      corsHeaders
    );
  }

  const cfgPrefixPt = sanitizeCounterPrefix(finCfg.voucherPrefixPt, 'PT');
  const bankTxDocId = cleanOpsDocId(`tx_${dataEnv}_${bankRef}`, 96);

  try {
    if (isReversal) {
      const originalLockKey = buildQrBankEventLockKey(bankAccount, originalBankRef);
      const revLockKey = (bankRef === originalBankRef)
        ? cleanOpsDocId(`${baseLockKey}__REV`, 120)
        : baseLockKey;

      const revResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
        const tx = createCoalescingTxProxy(rawTx, env);
        const revLockDocName = fsDocName(env, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, revLockKey);
        const origLockDocName = originalLockKey ? fsDocName(env, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, originalLockKey) : '';
        const preReads = [revLockDocName, ...(origLockDocName && origLockDocName !== revLockDocName ? [origLockDocName] : [])];
        const snapMap = await tx.batchGet(preReads);

        const existingRev = snapMap.get(revLockDocName);
        if (existingRev?.exists && existingRev.data) {
          tx.flush();
          return {
            idempotent: true,
            eventType: 'REVERSAL',
            lockKey: revLockKey,
            routingOutcome: existingRev.data.routingOutcome || 'REVERSAL_RECORDED',
            closedPeriodProtected: Boolean(existingRev.data.closedPeriodProtected),
            qrPointReversed: Boolean(existingRev.data.qrPointReversed),
            event: existingRev.data
          };
        }

        const origEvent = origLockDocName ? (snapMap.get(origLockDocName)?.data || null) : null;
        const targetOrderCode = String(origEvent?.orderCode || memoOrderCode || '').trim().toUpperCase();
        const origTxDate = normalizeIsoDate(origEvent?.txDate || txDate, nowIso);
        const origPeriodYm = origTxDate.slice(0, 7);
        const closedPeriodId = cleanOpsDocId(`${dataEnv}_period_${origPeriodYm}`, 64);

        const secondReads = [fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, closedPeriodId)];
        if (targetOrderCode) secondReads.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, targetOrderCode));
        const snap2 = await tx.batchGet(secondReads);

        const closedSnap = snap2.get(fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, closedPeriodId));
        const isClosedPeriod = Boolean(closedSnap?.exists && closedSnap.data?.status === 'closed');
        const orderSnap = targetOrderCode ? snap2.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, targetOrderCode)) : null;
        const order = orderSnap?.exists && orderSnap.data
          ? { ...orderSnap.data, orderCode: orderSnap.data.orderCode || targetOrderCode }
          : null;

        const rootOrderCode = order ? normalizeRootOrderCode(order.orderCode, order.rootOrderCode) : normalizeRootOrderCode(targetOrderCode);
        const qrDedupKey = rootOrderCode ? buildSalesPointDedupKey('QR_PAID', rootOrderCode) : '';
        const qrRevEntryId = qrDedupKey ? cleanOpsDocId(`REV_${qrDedupKey}`, 120) : '';

        let qrPointReversed = false;
        let reversedStaffId = '';
        let carryForwardRecord = null;
        let adjustmentVoucherNo = '';

        if (qrDedupKey) {
          const qrEntryName = fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey);
          const qrRevName = fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrRevEntryId);
          const qrSnaps = await tx.batchGet([qrEntryName, qrRevName]);
          const origQrEntry = qrSnaps.get(qrEntryName)?.data || null;
          const existingQrRev = qrSnaps.get(qrRevName);

          if (origQrEntry && origQrEntry.reversed !== true && !existingQrRev?.exists) {
            reversedStaffId = normalizeCanonicalStaffId(origQrEntry.staffId || order?.salesStaffId || '');
            const ptsToReverse = Math.max(1, Math.round(Number(origQrEntry.pointsDelta) || SALES_POINTS_RULES.QR_AUTO_PAID));

            tx.set(OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey, {
              ...origQrEntry,
              reversed: true,
              reversedAt: nowIso,
              reversalEventLockKey: revLockKey,
              updatedAt: nowIso
            });

            tx.set(OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrRevEntryId, {
              entryId: qrRevEntryId,
              dedupKey: qrRevEntryId,
              originalDedupKey: qrDedupKey,
              dataEnv,
              type: 'REVERSAL',
              eventType: 'QR_PAID',
              staffId: reversedStaffId,
              salesEmail: origQrEntry.salesEmail || order?.salesEmail || '',
              salesName: origQrEntry.salesName || order?.salesName || '',
              orderCode: targetOrderCode,
              rootOrderCode,
              periodKey: txDate.slice(0, 7),
              pointsDelta: -ptsToReverse,
              amountVndEquivalent: -ptsToReverse * SALES_POINTS_RULES.POINT_VALUE_VND,
              expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
              deductedFromCommission: false,
              reason: sanitizeOpsText(body.reason || 'Hoàn/hủy giao dịch VietQR từ webhook MB Bank', 300),
              actorEmail: SYSTEM_WEBHOOK_ACTOR.email,
              createdAt: nowIso
            });

            if (reversedStaffId) {
              const sumName = fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_SUMMARY, reversedStaffId);
              const sumMap = await tx.batchGet([sumName]);
              const prevSum = sumMap.get(sumName)?.data || buildEmptySalesPointsSummary(reversedStaffId, origQrEntry.salesEmail, origQrEntry.salesName, nowIso);
              const curAvail = Math.max(0, Number(prevSum.availablePoints) || 0);
              let nextAvail = curAvail;
              let nextDebt = Math.max(0, Number(prevSum.pendingReversalDebt) || 0);
              if (nextAvail >= ptsToReverse) {
                nextAvail -= ptsToReverse;
              } else {
                nextDebt += (ptsToReverse - nextAvail);
                nextAvail = 0;
              }
              tx.set(OPS_COLLECTIONS.SALES_POINTS_SUMMARY, reversedStaffId, {
                ...prevSum,
                availablePoints: nextAvail,
                pendingReversalDebt: nextDebt,
                lifetimeReversedPoints: Math.max(0, Number(prevSum.lifetimeReversedPoints) || 0) + ptsToReverse,
                qrPaidPoints: Math.max(0, (Number(prevSum.qrPaidPoints) || 0) - ptsToReverse),
                qrPaidOrdersCount: Math.max(0, (Number(prevSum.qrPaidOrdersCount) || 0) - 1),
                expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
                deductedFromCommission: false,
                updatedAt: nowIso
              });
            }
            qrPointReversed = true;
          } else if (!origQrEntry) {
            // Write anti-resurrection tombstone so retries after cancellation never credit +1 QR point
            tx.set(OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey, {
              entryId: qrDedupKey,
              dedupKey: qrDedupKey,
              dataEnv,
              type: 'REVERSAL_BLOCK',
              eventType: 'QR_PAID',
              staffId: normalizeCanonicalStaffId(order?.salesStaffId || ''),
              orderCode: targetOrderCode,
              rootOrderCode,
              pointsDelta: 0,
              reversed: true,
              blockedByReversal: true,
              expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
              deductedFromCommission: false,
              actorEmail: SYSTEM_WEBHOOK_ACTOR.email,
              createdAt: nowIso
            });
          }
        }

        // Record adjustment voucher (never mutates a closed period snapshot or locked order)
        const adjCodes = await allocateCounterBatchInTx(tx, env, dataEnv, 'ADJ', 1, { defaultStart: 1, padWidth: 4 });
        adjustmentVoucherNo = adjCodes[0];
        const openPeriodYm = isClosedPeriod ? resolveNextOpenPeriodYm(origPeriodYm) : txDate.slice(0, 7);

        tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, adjustmentVoucherNo, {
          voucherNo: adjustmentVoucherNo,
          voucherType: VOUCHER_TYPES.ADJUSTMENT,
          voucherScope: VOUCHER_SCOPES.ORDER_PAYMENT,
          businessCategory: BUSINESS_CATEGORIES.CUSTOMER_REFUND,
          accountGroup: fundAccountGroup,
          fundAccountGroup,
          accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
          dataEnv,
          orderCode: targetOrderCode,
          bankAccount,
          bankRef,
          originalBankRef,
          qrRef,
          sourceTag: 'QR_WEBHOOK_REVERSAL',
          amount,
          signedAmount: -amount,
          voucherDate: isClosedPeriod ? `${openPeriodYm}-01` : txDate,
          originalPeriodYm: origPeriodYm,
          carryForwardToOpenPeriod: isClosedPeriod,
          reason: sanitizeOpsText(body.reason || `Hoàn/hủy giao dịch VietQR ${originalBankRef}`, 300),
          status: 'active',
          exportablePdf: false,
          createdBy: SYSTEM_WEBHOOK_ACTOR.email,
          createdByName: SYSTEM_WEBHOOK_ACTOR.name,
          createdAt: nowIso,
          updatedAt: nowIso
        });

        if (isClosedPeriod) {
          const cfDocId = cleanOpsDocId(`${dataEnv}_carry_forward_${openPeriodYm}`, 64);
          const cfDocName = fsDocName(env, OPS_COLLECTIONS.OPERATING_CLOSURES, cfDocId);
          const cfMap = await tx.batchGet([cfDocName]);
          const existingCf = cfMap.get(cfDocName)?.data || {};
          const prevList = Array.isArray(existingCf.carryForwardAdjustments) ? existingCf.carryForwardAdjustments : [];
          carryForwardRecord = {
            adjustmentId: cleanOpsDocId(`cf_${adjustmentVoucherNo}_${revLockKey}`, 96),
            sourceVoucherNo: adjustmentVoucherNo,
            sourcePeriodYm: origPeriodYm,
            targetOpenPeriodYm: openPeriodYm,
            voucherType: VOUCHER_TYPES.ADJUSTMENT,
            amount,
            signedAmount: -amount,
            orderCode: targetOrderCode,
            bankRef,
            originalBankRef,
            reason: 'Đảo giao dịch VietQR phát sinh sau khi khóa kỳ — ghi nhận chuyển kỳ mở, không sửa kỳ đã chốt',
            recordedAt: nowIso,
            recordedBy: SYSTEM_WEBHOOK_ACTOR.email
          };
          tx.set(OPS_COLLECTIONS.OPERATING_CLOSURES, cfDocId, {
            ...existingCf,
            closureId: cfDocId,
            dataEnv,
            closureType: 'carry_forward',
            periodKey: openPeriodYm,
            status: 'open',
            carryForwardAdjustments: [...prevList, carryForwardRecord],
            carryForwardCount: prevList.length + 1,
            updatedAt: nowIso
          });
        } else if (order && order.isLocked !== true) {
          const idxNames = collectOrderIndexDocNames(env, order);
          if (idxNames.length) await tx.batchGet(idxNames);
          const nextActual = Math.max(0, Math.round(Number(order.actualReceived) || 0) - amount);
          const nextQrTotal = Math.max(0, Math.round(Number(order.dynamicQrReceivedTotal) || 0) - amount);
          const grossTotal = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
          const voucherDiscountVnd = Math.max(0, Math.round(Number(order.voucherDiscountVnd) || 0));
          const netPayable = Math.max(0, grossTotal - voucherDiscountVnd);
          const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
          const netRec = Math.max(0, nextActual - refundPaid);
          const nextCashEvents = origEvent?.voucherNo
            ? appendCrmCashEvent(order, {
                id: origEvent.voucherNo,
                type: 'RECEIPT',
                date: txDate,
                amountVnd: 0,
                voided: true
              })
            : (Array.isArray(order.crmCashEvents) ? order.crmCashEvents : []);
          await syncOrderAndIndexInTx(tx, env, {
            ...order,
            actualReceived: nextActual,
            netCustomerReceived: netRec,
            remainingReceivable: Math.max(0, netPayable - netRec),
            dynamicQrReceivedTotal: nextQrTotal,
            paidViaQr: false,
            qrPointBlockedByReversal: true,
            lastQrReversalRef: bankRef,
            crmCashEvents: nextCashEvents
          });
        }

        const revEventDoc = {
          lockKey: revLockKey,
          originalLockKey,
          dataEnv,
          eventType: 'REVERSAL',
          bankAccount,
          bankRef,
          originalBankRef,
          qrRef,
          accountGroup: fundAccountGroup,
          fundAccountGroup,
          amount,
          txDate,
          orderCode: targetOrderCode,
          adjustmentVoucherNo,
          routingOutcome: isClosedPeriod ? 'REVERSAL_CARRY_FORWARD' : 'REVERSAL_RECORDED',
          closedPeriodProtected: isClosedPeriod,
          lockedOrderProtected: Boolean(order?.isLocked === true),
          qrPointReversed,
          qrPointDedupKey: qrDedupKey,
          reversedStaffId,
          simulatedMode,
          createdAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, revLockKey, revEventDoc);

        appendOpsAuditInTx(tx, {
          actor: SYSTEM_WEBHOOK_ACTOR,
          action: 'mb_vietqr_webhook_reversal',
          entityType: 'qr_webhook_event',
          entityId: revLockKey,
          dataEnv,
          detail: {
            bankAccount,
            bankRef,
            originalBankRef,
            orderCode: targetOrderCode,
            amount,
            adjustmentVoucherNo,
            closedPeriodProtected: isClosedPeriod,
            qrPointReversed
          }
        });

        tx.flush();
        return {
          idempotent: false,
          eventType: 'REVERSAL',
          lockKey: revLockKey,
          routingOutcome: revEventDoc.routingOutcome,
          adjustmentVoucherNo,
          closedPeriodProtected: isClosedPeriod,
          lockedOrderProtected: Boolean(order?.isLocked === true),
          carryForwardRecord,
          qrPointReversed,
          event: revEventDoc
        };
      }, { fetcher });

      return jsonResponse({ ok: true, dataEnv, ...revResult }, 200, corsHeaders);
    }

    // CREDIT / PAYMENT Webhook Event (Atomic Tx)
    const canonicalTxRef = normalizeReconcileTxRef(bankRef);
    const canonicalTxLockId = canonicalTxRef
      ? buildCanonicalTxLockId(fundAccountGroup || 'COMPANY_BANK', canonicalTxRef, dataEnv)
      : '';
    const txResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
      const tx = createCoalescingTxProxy(rawTx, env);

      const lockDocName = fsDocName(env, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, baseLockKey);
      const bankTxDocName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxDocId);
      const canonicalLockDocName = canonicalTxLockId
        ? fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, canonicalTxLockId)
        : '';
      const preReads = [lockDocName, bankTxDocName];
      if (canonicalLockDocName) preReads.push(canonicalLockDocName);
      if (memoOrderCode) preReads.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, memoOrderCode));
      const snapMap = await tx.batchGet(preReads);

      // 1) Atomic Idempotency Check: same (bankAccount + bankRef) OR shared CanonicalTxLockId OR duplicate bank statement tx
      const existingLock = snapMap.get(lockDocName);
      if (existingLock?.exists && existingLock.data) {
        tx.flush();
        return {
          idempotent: true,
          duplicateSource: 'QR_WEBHOOK_LOCK',
          lockKey: baseLockKey,
          canonicalTxLockId,
          routingOutcome: existingLock.data.routingOutcome || 'IDEMPOTENT_REPLAY',
          voucherNo: existingLock.data.voucherNo || '',
          voucherType: existingLock.data.voucherType || '',
          qrPointAwarded: false,
          event: existingLock.data
        };
      }

      const existingCanonicalLock = canonicalLockDocName ? snapMap.get(canonicalLockDocName) : null;
      const existingCanonType = String(existingCanonicalLock?.data?.voucherType || '').trim().toUpperCase();
      const existingCanonVoucherNo = String(
        existingCanonicalLock?.data?.voucherNo
        || existingCanonicalLock?.data?.ptcVoucherNo
        || ''
      ).trim().toUpperCase();
      if (
        existingCanonicalLock?.exists
        && existingCanonicalLock.data
        && (
          existingCanonType === VOUCHER_TYPES.RECEIPT
          || existingCanonType === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT
          || existingCanonType === 'PTC'
          || existingCanonType === 'PENDING_RECEIPT'
          || existingCanonType === 'BOOKING_2026'
          || existingCanonVoucherNo.startsWith('PT')
          || existingCanonicalLock.data.isPureBooking2026 === true
        )
      ) {
        tx.flush();
        return {
          idempotent: true,
          duplicateSource: 'CANONICAL_RECONCILE_LOCK',
          lockKey: baseLockKey,
          canonicalTxLockId,
          routingOutcome: 'CANONICAL_LOCK_DUPLICATE_SKIPPED',
          voucherNo: existingCanonicalLock.data.voucherNo || existingCanonicalLock.data.ptcVoucherNo || '',
          voucherType: existingCanonType || VOUCHER_TYPES.RECEIPT,
          qrPointAwarded: false
        };
      }

      const existingBankTx = snapMap.get(bankTxDocName);
      if (existingBankTx?.exists && existingBankTx.data) {
        tx.flush();
        return {
          idempotent: true,
          duplicateSource: 'BANK_STATEMENT_TX_EXISTS',
          lockKey: baseLockKey,
          routingOutcome: 'DUPLICATE_BANK_STATEMENT_SKIPPED',
          txId: bankTxDocId,
          voucherNo: existingBankTx.data.linkedVoucherNo || '',
          voucherType: existingBankTx.data.linkedVoucherNo?.startsWith('PTC') ? 'PTC' : 'PT',
          qrPointAwarded: false
        };
      }

      const orderSnap = memoOrderCode ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, memoOrderCode)) : null;
      const order = orderSnap?.exists && orderSnap.data
        ? { ...orderSnap.data, orderCode: orderSnap.data.orderCode || memoOrderCode }
        : null;

      const classification = classifyMbWebhookCreditEvent({
        accountGroup: fundAccountGroup,
        order,
        orderCode: memoOrderCode,
        amount,
        isVerifiedDynamicQr,
        dataEnv
      });

      const gdCodes = await allocateCounterBatchInTx(tx, env, dataEnv, 'GD', 1, { defaultStart: 1, padWidth: 4 });
      const gdCode = gdCodes[0];

      // Route A: PTC (Non-company account, unmatched order, manual transfer, locked order, or overpayment)
      if (classification.route === 'PTC') {
        const ptcCodes = await allocateCounterBatchInTx(tx, env, dataEnv, 'PTC', 1, { defaultStart: 1, padWidth: 4 });
        const ptcNo = ptcCodes[0];
        const sourceTag = classification.reasonCode === 'NON_COMPANY_ACCOUNT_TO_PTC'
          ? MB_WEBHOOK_DEFAULTS.sourceTagNonCompanyToPtc
          : (classification.reasonCode === 'MANUAL_TRANSFER_TO_PTC'
              ? MB_WEBHOOK_DEFAULTS.sourceTagManualToPtc
              : classification.reasonCode);

        const ptcDoc = {
          voucherNo: ptcNo,
          voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
          voucherScope: order ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt',
          businessCategory: BUSINESS_CATEGORIES.ORDER_RECEIPT,
          accountGroup: fundAccountGroup,
          fundAccountGroup,
          accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
          dataEnv,
          orderCode: order ? order.orderCode : '',
          suggestedOrderCodes: memoOrderCode ? [memoOrderCode] : [],
          salesEmail: String(order?.salesEmail || ''),
          salesName: String(order?.salesName || ''),
          salesStaffId: normalizeCanonicalStaffId(order?.salesStaffId || order?.staffId || ''),
          branch: String(order?.branch || ''),
          bankTxId: bankTxDocId,
          linkedBankTxId: bankTxDocId,
          canonicalTxCode: gdCode,
          bankAccount,
          bankRef,
          qrRef,
          isVerifiedDynamicQr,
          sourceTag,
          pendingReason: classification.pendingReason,
          routingReasonCode: classification.reasonCode,
          amount,
          allocatedAmount: 0,
          remainingAmount: amount,
          signedAmount: amount,
          partyName: bankPayerName || String(order?.guestRepName || order?.ctvName || ''),
          bankPayerName,
          payerName: bankPayerName,
          payerVerificationStatus,
          reason: memo || `Phiếu thu chờ từ webhook MB Bank (${classification.reasonCode})`,
          paymentMethod: 'bank_transfer',
          voucherDate: txDate,
          txDate,
          status: 'pending',
          exportablePdf: false,
          appliedToOrderCash: false,
          createdBy: SYSTEM_WEBHOOK_ACTOR.email,
          createdByName: SYSTEM_WEBHOOK_ACTOR.name,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptcNo, ptcDoc);

        const bankTxDoc = {
          txId: bankTxDocId,
          canonicalTxCode: gdCode,
          dataEnv,
          direction: BANK_TX_DIRECTIONS.IN,
          amount,
          allocatedAmount: 0,
          remainingAmount: amount,
          status: 'pending_ptc',
          accountGroup: fundAccountGroup,
          fundAccountGroup,
          bankAccount,
          txRef: bankRef,
          bankRef,
          qrRef,
          isVerifiedDynamicQr,
          txDate,
          description: memo,
          bankPayerName,
          payerName: bankPayerName,
          payerVerificationStatus,
          sourceType: 'mb_vietqr_webhook',
          sourceTag,
          orderCode: order ? order.orderCode : '',
          linkedPtcVoucherNo: ptcNo,
          linkedVoucherNo: ptcNo,
          qrEventLockKey: baseLockKey,
          importedBy: SYSTEM_WEBHOOK_ACTOR.email,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxDocId, bankTxDoc);

        if (order && (order.dataEnv === 'live' ? 'live' : 'pilot') === dataEnv && order.isLocked !== true && order.isDeleted !== true) {
          const idxNames = collectOrderIndexDocNames(env, order);
          if (idxNames.length) await tx.batchGet(idxNames);
          await syncOrderAndIndexInTx(tx, env, {
            ...order,
            activePendingPtcNos: mergeActivePendingPtcNos(order.activePendingPtcNos, { add: ptcNo }),
            ...(classification.reasonCode === 'MANUAL_TRANSFER_TO_PTC' ? { hasManualNonQrTransferSeen: true } : {})
          });
        }

        const eventDoc = {
          lockKey: baseLockKey,
          canonicalTxLockId,
          source: 'mb_vietqr_webhook',
          dataEnv,
          eventType: 'CREDIT',
          bankAccount,
          bankRef,
          qrRef,
          isVerifiedDynamicQr,
          accountGroup: fundAccountGroup,
          fundAccountGroup,
          orderCode: order ? order.orderCode : memoOrderCode,
          amount,
          txDate,
          txId: bankTxDocId,
          canonicalTxCode: gdCode,
          voucherNo: ptcNo,
          voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
          sourceTag,
          routingOutcome: classification.reasonCode,
          autoIssuedPt: false,
          qrPointAwarded: false,
          simulatedMode,
          createdAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, baseLockKey, eventDoc);
        if (canonicalTxLockId) {
          tx.set(RECONCILE_2027_LOCK_COLLECTION, canonicalTxLockId, {
            lockId: canonicalTxLockId,
            canonicalTxLockId,
            dataEnv,
            source: 'mb_vietqr_webhook',
            sourceType: 'mb_vietqr_webhook',
            sourceGroup: fundAccountGroup || 'COMPANY_BANK',
            txRefNormalized: canonicalTxRef,
            bankStatementCode: canonicalTxRef,
            txDateIso: txDate,
            direction: BANK_TX_DIRECTIONS.IN,
            amountVnd: amount,
            txId: bankTxDocId,
            voucherNo: ptcNo,
            ptcVoucherNo: ptcNo,
            voucherNos: [ptcNo],
            voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
            qrEventLockKey: baseLockKey,
            orderCode: order ? order.orderCode : memoOrderCode,
            statementVerified: false,
            writebackState: 'COMMITTED_WEBHOOK',
            createdBy: SYSTEM_WEBHOOK_ACTOR.email,
            createdAt: nowIso,
            updatedAt: nowIso
          });
        }

        appendOpsAuditInTx(tx, {
          actor: SYSTEM_WEBHOOK_ACTOR,
          action: 'mb_vietqr_webhook_to_ptc',
          entityType: 'qr_webhook_event',
          entityId: baseLockKey,
          dataEnv,
          detail: {
            reasonCode: classification.reasonCode,
            fundAccountGroup,
            orderCode: order ? order.orderCode : memoOrderCode,
            ptcNo,
            amount,
            isVerifiedDynamicQr
          }
        });

        tx.flush();
        return {
          idempotent: false,
          eventType: 'CREDIT',
          lockKey: baseLockKey,
          routingOutcome: classification.reasonCode,
          reasonCode: classification.reasonCode,
          fundAccountGroup,
          voucherNo: ptcNo,
          voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
          txId: bankTxDocId,
          autoIssuedPt: false,
          qrPointAwarded: false,
          voucher: ptcDoc,
          event: eventDoc
        };
      }

      // Route B: Valid Dynamic QR Match -> Auto-issue canonical A4 PT + parallel +1 QR Sales point when 100% QR-paid
      const idxNames = collectOrderIndexDocNames(env, order);
      const rootOrderCode = normalizeRootOrderCode(order.orderCode, order.rootOrderCode);
      const qrDedupKey = buildSalesPointDedupKey('QR_PAID', rootOrderCode);
      const staffId = normalizeCanonicalStaffId(order.salesStaffId || order.staffId || body.staffId || '');
      const directOwnerUid = String(order.salesUid || order.ownerUid || '').trim();
      const salesEmailLower = String(order.salesEmail || order.createdBy || '').trim().toLowerCase();

      const extraReads = [...idxNames];
      if (qrDedupKey) extraReads.push(fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey));
      if (staffId) extraReads.push(fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_SUMMARY, staffId));
      const staffProfileDocName = (!directOwnerUid && staffId)
        ? fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, staffId)
        : '';
      if (staffProfileDocName) extraReads.push(staffProfileDocName);
      const extraSnaps = extraReads.length ? await tx.batchGet(extraReads) : new Map();

      const ptCodes = await allocateCounterBatchInTx(tx, env, dataEnv, cfgPrefixPt, 1, { defaultStart: 1001 });
      const ptNo = ptCodes[0];

      const grossTotal = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
      const voucherDiscountVnd = Math.max(0, Math.round(Number(order.voucherDiscountVnd) || 0));
      const netPayable = Math.max(0, grossTotal - voucherDiscountVnd);
      const actualReceivedBefore = Math.max(0, Math.round(Number(order.actualReceived) || 0));
      const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
      const actualReceivedAfter = actualReceivedBefore + amount;
      const netCustomerReceivedAfter = Math.max(0, actualReceivedAfter - refundPaid);
      const remainingReceivableAfter = Math.max(0, netPayable - netCustomerReceivedAfter);

      const prevDynamicQrTotal = Math.max(0, Math.round(Number(order.dynamicQrReceivedTotal) || 0));
      const nextDynamicQrTotal = prevDynamicQrTotal + amount;
      const allReceiptsViaDynamicQr = Boolean(
        actualReceivedAfter > 0
        && nextDynamicQrTotal >= actualReceivedAfter
        && order.hasManualNonQrReceipt !== true
        && order.qrPointBlockedByReversal !== true
      );
      const isFullyPaidByDynamicQr = Boolean(
        netPayable > 0
        && netCustomerReceivedAfter >= netPayable
        && remainingReceivableAfter === 0
        && allReceiptsViaDynamicQr
      );

      const allocId = cleanOpsDocId(`alloc_${gdCode}_${order.orderCode}_${nowMs}`, 120);
      const allocDoc = {
        allocationId: allocId,
        txId: bankTxDocId,
        canonicalTxCode: gdCode,
        voucherNo: ptNo,
        orderCode: order.orderCode,
        dataEnv,
        direction: BANK_TX_DIRECTIONS.IN,
        amount,
        status: ALLOCATION_STATUSES.ACTIVE,
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        bankAccount,
        txRef: bankRef,
        bankRef,
        qrRef,
        isVerifiedDynamicQr: true,
        txDate,
        sourceType: 'mb_vietqr_webhook',
        sourceTag: MB_WEBHOOK_DEFAULTS.sourceTagAutoReceipt,
        note: `Tự động lập Phiếu thu A4 từ MB Bank VietQR (${qrRef})`,
        allocatedBy: SYSTEM_WEBHOOK_ACTOR.email,
        allocatedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, allocDoc);

      const resolvedParty = bankPayerName || sanitizeOpsText(order.guestRepName || order.ctvName || '', 160);
      const ptDoc = {
        voucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        voucherScope: VOUCHER_SCOPES.ORDER_PAYMENT,
        businessCategory: BUSINESS_CATEGORIES.ORDER_RECEIPT,
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
        dataEnv,
        orderCode: order.orderCode,
        rootOrderCode,
        orderGuestRepName: String(order.guestRepName || ''),
        salesEmail: String(order.salesEmail || ''),
        salesName: String(order.salesName || ''),
        salesStaffId: staffId,
        branch: String(order.branch || ''),
        bankTxId: bankTxDocId,
        linkedBankTxId: bankTxDocId,
        canonicalTxCode: gdCode,
        bankAccount,
        bankRef,
        qrRef,
        isVerifiedDynamicQr: true,
        sourceTag: MB_WEBHOOK_DEFAULTS.sourceTagAutoReceipt,
        autoReceiptFormat: 'A4',
        autoVatFromPaymentDate: false,
        autoSendToCustomer: false,
        orderTotalReceivableAtIssue: grossTotal,
        orderNetPayableAtIssue: netPayable,
        actualReceivedBefore,
        actualReceivedAfter,
        remainingReceivableAfter,
        amount,
        signedAmount: amount,
        partyName: resolvedParty,
        bankPayerName,
        payerName: bankPayerName,
        payerVerificationStatus,
        receiverName: '',
        reason: `Thu tiền đơn hàng ${order.orderCode} qua MB Bank VietQR động (${qrRef})`,
        paymentMethod: 'bank_transfer',
        voucherDate: txDate,
        txDate,
        note: memo || `QR tự lập phiếu (${bankRef})`,
        status: 'active',
        exportablePdf: true,
        appliedToOrderCash: true,
        createdBy: SYSTEM_WEBHOOK_ACTOR.email,
        createdByName: SYSTEM_WEBHOOK_ACTOR.name,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptNo, ptDoc);

      const bankTxDoc = {
        txId: bankTxDocId,
        canonicalTxCode: gdCode,
        dataEnv,
        direction: BANK_TX_DIRECTIONS.IN,
        amount,
        allocatedAmount: amount,
        remainingAmount: 0,
        status: 'allocated',
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        bankAccount,
        txRef: bankRef,
        bankRef,
        qrRef,
        isVerifiedDynamicQr: true,
        txDate,
        description: memo,
        bankPayerName,
        payerName: bankPayerName,
        payerVerificationStatus,
        sourceType: 'mb_vietqr_webhook',
        sourceTag: MB_WEBHOOK_DEFAULTS.sourceTagAutoReceipt,
        orderCode: order.orderCode,
        allocatedOrderCodes: [order.orderCode],
        linkedVoucherNo: ptNo,
        linkedVoucherNos: [ptNo],
        qrEventLockKey: baseLockKey,
        importedBy: SYSTEM_WEBHOOK_ACTOR.email,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxDocId, bankTxDoc);

      const prevMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));
      const nextOrder = {
        ...order,
        actualReceived: actualReceivedAfter,
        netCustomerReceived: netCustomerReceivedAfter,
        remainingReceivable: remainingReceivableAfter,
        dynamicQrReceivedTotal: nextDynamicQrTotal,
        allReceiptsViaDynamicQr,
        paidViaQr: isFullyPaidByDynamicQr,
        confirmedAccountMask: prevMask | ACCOUNT_GROUP_BITS.COMPANY_ACCOUNT,
        lastQrBankRef: bankRef,
        lastQrRef: qrRef,
        crmCashEvents: appendCrmCashEvent(order, {
          id: ptNo,
          type: 'RECEIPT',
          date: txDate,
          amountVnd: amount
        })
      };
      if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && netPayable > 0 && remainingReceivableAfter === 0) {
        nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
      }
      const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);

      // Parallel +1 QR Sales Point (ONLY when 100% net payable covered by verified dynamic QR)
      let qrPointAwarded = false;
      let qrPointEntry = null;
      if (isFullyPaidByDynamicQr && qrDedupKey && staffId) {
        const existingQrLedger = extraSnaps.get(fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey));
        if (!existingQrLedger?.exists) {
          const prevSumSnap = extraSnaps.get(fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_SUMMARY, staffId));
          const prevSum = prevSumSnap?.exists && prevSumSnap.data
            ? prevSumSnap.data
            : buildEmptySalesPointsSummary(staffId, order.salesEmail, order.salesName, nowIso);
          const pts = SALES_POINTS_RULES.QR_AUTO_PAID;
          const curAvail = Math.max(0, Number(prevSum.availablePoints) || 0);
          const curDebt = Math.max(0, Number(prevSum.pendingReversalDebt) || 0);
          const debtOffset = Math.min(pts, curDebt);
          const netAdded = pts - debtOffset;

          qrPointEntry = {
            entryId: qrDedupKey,
            dedupKey: qrDedupKey,
            dataEnv,
            type: 'CREDIT',
            eventType: 'QR_PAID',
            staffId,
            salesEmail: String(order.salesEmail || prevSum.salesEmail || '').trim().toLowerCase(),
            salesName: sanitizeOpsText(order.salesName || prevSum.salesName || '', 120),
            ctvId: String(order.ctvUid || order.ctvId || '').trim(),
            orderCode: order.orderCode,
            rootOrderCode,
            sourceChannel: String(order.sourceChannel || 'web').trim().toLowerCase(),
            periodKey: txDate.slice(0, 7),
            pointsDelta: pts,
            debtOffset,
            netAvailableDelta: netAdded,
            amountVndEquivalent: pts * SALES_POINTS_RULES.POINT_VALUE_VND,
            paidViaQr: true,
            allReceiptsViaDynamicQr: true,
            voucherNo: ptNo,
            bankRef,
            qrRef,
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            actorEmail: SYSTEM_WEBHOOK_ACTOR.email,
            note: `Cộng song song +1 điểm QR cho đơn ${order.orderCode} (thanh toán đủ 100% qua VietQR động)`,
            createdAt: nowIso
          };
          tx.set(OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey, qrPointEntry);

          tx.set(OPS_COLLECTIONS.SALES_POINTS_SUMMARY, staffId, {
            ...prevSum,
            staffId,
            salesEmail: qrPointEntry.salesEmail,
            salesName: qrPointEntry.salesName,
            availablePoints: curAvail + netAdded,
            pendingReversalDebt: curDebt - debtOffset,
            lifetimeEarnedPoints: Math.max(0, Number(prevSum.lifetimeEarnedPoints) || 0) + pts,
            qrPaidPoints: Math.max(0, Number(prevSum.qrPaidPoints) || 0) + pts,
            qrPaidOrdersCount: Math.max(0, Number(prevSum.qrPaidOrdersCount) || 0) + 1,
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            updatedAt: nowIso
          });
          qrPointAwarded = true;
        }
      }

      const eventDoc = {
        lockKey: baseLockKey,
        canonicalTxLockId,
        source: 'mb_vietqr_webhook',
        dataEnv,
        eventType: 'CREDIT',
        bankAccount,
        bankRef,
        qrRef,
        isVerifiedDynamicQr: true,
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        orderCode: order.orderCode,
        rootOrderCode,
        amount,
        txDate,
        txId: bankTxDocId,
        canonicalTxCode: gdCode,
        bankPayerName,
        payerName: bankPayerName,
        payerVerificationStatus,
        voucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        sourceTag: MB_WEBHOOK_DEFAULTS.sourceTagAutoReceipt,
        routingOutcome: 'AUTO_ISSUED_PT',
        autoIssuedPt: true,
        remainingReceivableAfter,
        allReceiptsViaDynamicQr,
        isFullyPaidByDynamicQr,
        qrPointAwarded,
        qrPointDedupKey: qrDedupKey,
        staffId,
        simulatedMode,
        createdAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, baseLockKey, eventDoc);
      if (canonicalTxLockId) {
        tx.set(RECONCILE_2027_LOCK_COLLECTION, canonicalTxLockId, {
          lockId: canonicalTxLockId,
          canonicalTxLockId,
          dataEnv,
          source: 'mb_vietqr_webhook',
          sourceType: 'mb_vietqr_webhook',
          sourceGroup: 'COMPANY_BANK',
          txRefNormalized: canonicalTxRef,
          bankStatementCode: canonicalTxRef,
          txDateIso: txDate,
          direction: BANK_TX_DIRECTIONS.IN,
          amountVnd: amount,
          txId: bankTxDocId,
          voucherNo: ptNo,
          voucherNos: [ptNo],
          voucherType: VOUCHER_TYPES.RECEIPT,
          qrEventLockKey: baseLockKey,
          orderCode: order.orderCode,
          orderCodes: [order.orderCode],
          statementVerified: false,
          writebackState: 'COMMITTED_WEBHOOK',
          createdBy: SYSTEM_WEBHOOK_ACTOR.email,
          createdAt: nowIso,
          updatedAt: nowIso
        });
      }

      const staffProfileDoc = staffProfileDocName ? (extraSnaps.get(staffProfileDocName)?.data || null) : null;
      const fallbackOwnerUid = String(
        staffProfileDoc?.uid
        || (Array.isArray(staffProfileDoc?.linkedUids) ? staffProfileDoc.linkedUids[0] : '')
        || ''
      ).trim();
      const fallbackOwnerEmail = String(
        staffProfileDoc?.email
        || (Array.isArray(staffProfileDoc?.linkedEmails) ? staffProfileDoc.linkedEmails[0] : '')
        || ''
      ).trim().toLowerCase();
      const ownerUid = directOwnerUid || fallbackOwnerUid;
      const ownerEmail = salesEmailLower || fallbackOwnerEmail;
      const resolvedBranchCode = formatCanonicalBranchCode(
        order.branchCode || order.branch || staffProfileDoc?.branchCode || staffProfileDoc?.branch || ''
      );

      let pushNotificationId = '';
      let pushPayload = null;
      if (ownerUid || ownerEmail || staffId) {
        if (ownerUid) {
          const pushNotifDoc = buildTingeePushNotificationDoc({
            dataEnv,
            ptNo,
            orderCode: order.orderCode,
            ownerUid,
            ownerEmail,
            ownerStaffId: staffId,
            branchCode: resolvedBranchCode,
            amountReceived: amount,
            remainingReceivable: remainingReceivableAfter,
            paidFull: remainingReceivableAfter === 0 && amount > 0,
            receiptSource: 'qr',
            source: 'mb_vietqr_webhook',
            txCode: bankRef,
            actorEmail: SYSTEM_WEBHOOK_ACTOR.email,
            actorName: SYSTEM_WEBHOOK_ACTOR.name,
            nowIso
          });
          tx.set(OPS_COLLECTIONS.NOTIFICATIONS, pushNotifDoc.notificationId, pushNotifDoc);
          pushNotificationId = pushNotifDoc.notificationId;
        }
        pushPayload = {
          dataEnv,
          ptNo,
          orderCode: order.orderCode,
          order: syncedOrder,
          ownerUid,
          ownerEmail,
          ownerStaffId: staffId,
          branchCode: resolvedBranchCode,
          matchedStaff: staffProfileDoc || null,
          amountReceived: amount,
          remainingReceivable: remainingReceivableAfter,
          paidFull: remainingReceivableAfter === 0 && amount > 0,
          receiptSource: 'qr',
          source: 'mb_vietqr_webhook',
          txCode: bankRef,
          actorEmail: SYSTEM_WEBHOOK_ACTOR.email,
          actorName: SYSTEM_WEBHOOK_ACTOR.name,
          writeBellDoc: !ownerUid
        };
      }

      appendOpsAuditInTx(tx, {
        actor: SYSTEM_WEBHOOK_ACTOR,
        action: 'mb_vietqr_webhook_auto_pt',
        entityType: 'qr_webhook_event',
        entityId: baseLockKey,
        dataEnv,
        detail: {
          orderCode: order.orderCode,
          ptNo,
          gdCode,
          amount,
          remainingReceivableAfter,
          allReceiptsViaDynamicQr,
          qrPointAwarded,
          qrPointDedupKey: qrDedupKey,
          staffId,
          pushNotificationId
        }
      });

      tx.flush();
      return {
        idempotent: false,
        eventType: 'CREDIT',
        lockKey: baseLockKey,
        routingOutcome: 'AUTO_ISSUED_PT',
        fundAccountGroup: 'COMPANY_BANK',
        voucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        txId: bankTxDocId,
        canonicalTxCode: gdCode,
        autoIssuedPt: true,
        remainingReceivableAfter,
        allReceiptsViaDynamicQr,
        isFullyPaidByDynamicQr,
        qrPointAwarded,
        qrPointDedupKey: qrPointAwarded ? qrDedupKey : '',
        qrPointEntry,
        voucher: ptDoc,
        order: syncedOrder,
        event: eventDoc,
        pushNotificationId,
        pushPayload
      };
    }, { fetcher });

    // Web Bell + Web Push + Notif Stamp strictly AFTER PT commit (never on PTC / Reversal / Duplicate replay).
    // Fail-Closed via context.waitUntil so push errors or missing VAPID NEVER break HTTP 200 to MB Bank!
    let webPushStatus = { skipped: true };
    if (txResult && txResult.idempotent !== true && txResult.autoIssuedPt === true && txResult.pushPayload) {
      const dispatchPromise = dispatchReceiptNotificationAfterCommit(
        env,
        saToken,
        txResult.pushPayload,
        { fetcher, nowIso, waitUntil: context.waitUntil }
      );
      if (typeof context.waitUntil === 'function') {
        webPushStatus = { queued: true, deliveryId: txResult.pushNotificationId || '' };
      } else {
        const dispatchRes = await dispatchPromise;
        webPushStatus = dispatchRes?.webPush || dispatchRes;
      }
    }

    const { pushPayload: _omitPushPayload, ...publicResult } = txResult || {};
    return jsonResponse({
      ok: true,
      dataEnv,
      accountGroups: OPS_FUND_ACCOUNT_GROUPS,
      ...publicResult,
      webPush: webPushStatus
    }, 200, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
