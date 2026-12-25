/**
 * Times Travel CTV v6.8.39 — Tingee (HENO) Real-Time Bank Balance Webhook
 * Endpoint: POST https://ctv.timestravel.vn/api/tingee-webhook
 *
 * Enforces Chị Linh's Rules #1, #5 & #6 (Tin 1 – Gửi IT):
 *   1. Official Tingee HMAC-SHA512 verification:
 *      `x-signature` === HMAC-SHA512(secretToken, `${x-request-timestamp}:${rawBody}`) + timestamp skew <= 300s.
 *      Invalid signature -> HTTP 401 and ZERO accounting writes.
 *   2. Hard Live Safety Gate (`tingeeAutoReceiptLiveEnabled: false` DEFAULT OFF):
 *      Rejects Live auto-receipt writes with 503 TINGEE_AUTO_RECEIPT_LIVE_OFF until Founder enables Live after real test.
 *      Supports full UAT / Pilot end-to-end verification safely.
 *   3. Atomic Idempotency Lock in `ops_qr_webhook_events` (`TINGEE_EVT__<bank>__<acc>__<txCode>`):
 *      Tingee retries up to 5x at 1-min intervals -> duplicate returns HTTP 200 `{ code: '02', message: 'Duplicate' }`
 *      with 0 duplicate PT/PTC and 0 duplicate +1 QR points.
 *   4. Strict Routing (Rule #5):
 *      - Exact match (verified MB company account 9991995119999 or linked VA + valid orderCode/billId
 *        + active non-expired intent if intent exists + exact amount match with intent AND amount <= remainingReceivable
 *        + order not cancelled/locked) -> auto-issues canonical PT (`TINGEE_QR_AUTO_RECEIPT`), updates Web order
 *        (`actualReceived`, `remainingReceivable`, `sheetSyncPending: true`) and marks intent `PAID`.
 *      - Underpayment / Overpayment / Wrong memo / Expired or replaced QR / Unmatched order / Cancelled or locked order
 *        / Non-company account -> routes strictly to Chờ đối soát (`PTC`), 0 auto-PT, 0 duplicate vouchers.
 *   5. +1 QR Sales Point (`QR_PAID__<ROOT_ORDER_CODE>`):
 *      Awarded ONCE ONLY (max 1 point per root order, `MARKETING_EXPENSE`, not deducted from commission)
 *      when 100% of net payable is covered by verified dynamic QR receipts.
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_ITEM_STATUSES,
  isQrEligibleAccountGroup,
  normalizeFundAccountGroup,
  normalizeCanonicalStaffId,
  cleanOpsDocId,
  sanitizeOpsText,
  hashOrderCode,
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
  assertFinanceWriteAllowed
} from '../_lib/opsFinanceSchema.js';
import {
  getSaToken,
  fsGetDoc,
  listCollectionBounded,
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
import {
  TINGEE_OFFICIAL_COMPANY_ACCOUNT,
  TINGEE_MAX_TIMESTAMP_SKEW_SEC,
  computeTingeeHmacSha256Hex,
  resolveTingeeEnvConfig,
  verifyTingeeWebhookSignature
} from '../_lib/tingeeClient.js';

const CANONICAL_ORDER_CODE_RE = /\b((?:TIMESBK|TIMESDVL|TIMESTD)\d{3,10})\b/i;

const SYSTEM_TINGEE_ACTOR = Object.freeze({
  uid: 'system:tingee_webhook',
  email: 'system:tingee_webhook',
  name: 'Tingee VietQR Webhook',
  staffRole: 'system_webhook'
});

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-client-id, x-request-timestamp, x-signature',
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

export function extractOrderCodeFromTingeeContent(content = '') {
  const m = CANONICAL_ORDER_CODE_RE.exec(String(content || '').trim());
  return m ? String(m[1]).trim().toUpperCase() : '';
}

function normalizeRootOrderCode(orderCode, explicitRoot = '') {
  const raw = String(explicitRoot || orderCode || '').trim().toUpperCase();
  return cleanOpsDocId(raw.replace(/[-_](?:SPLIT|SUB|EXT|ADD|V)\d*$/i, ''), 48);
}

function normalizeIsoDate(raw, fallbackIso) {
  const s = String(raw || '').trim();
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (iso) return iso[1];
  const compact = /^(\d{4})(\d{2})(\d{2})/.exec(s);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  return String(fallbackIso || new Date().toISOString()).slice(0, 10);
}

function sanitizeCounterPrefix(raw, fallback) {
  const clean = sanitizeOpsText(raw || '', 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return clean || fallback;
}

function buildTingeeEventLockKey(bankName, accountNumber, txCode) {
  const b = String(bankName || 'MBB').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 16) || 'MBB';
  const a = String(accountNumber || '').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 32);
  const t = String(txCode || '').replace(/[^A-Z0-9_-]/gi, '').toUpperCase().slice(0, 64);
  if (!a || !t) return '';
  return cleanOpsDocId(`TINGEE_EVT__${b}__${a}__${t}`, 120);
}

function isOfficialCompanyAccountOrVa(accountNumber, vaAccountNumber, cfg, sysCfg = {}) {
  const cleanAcc = String(accountNumber || '').replace(/\s+/g, '');
  const cleanVa = String(vaAccountNumber || '').replace(/\s+/g, '');
  const allowed = new Set([
    TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber,
    String(cfg?.companyAccount?.accountNumber || '').replace(/\s+/g, ''),
    String(cfg?.companyAccount?.vaAccountNumber || '').replace(/\s+/g, '')
  ].filter(Boolean));

  const extraList = Array.isArray(sysCfg?.financeLiveConfig?.bankAccounts) ? sysCfg.financeLiveConfig.bankAccounts : [];
  for (const item of extraList) {
    if (!item || typeof item !== 'object') continue;
    const grp = normalizeFundAccountGroup(item.fundAccountGroup || item.accountGroup || 'COMPANY_BANK');
    if (grp !== 'COMPANY_BANK') continue;
    const num = String(item.accountNumber || item.accountNo || item.number || '').replace(/\s+/g, '');
    if (num) allowed.add(num);
  }
  return Boolean((cleanAcc && allowed.has(cleanAcc)) || (cleanVa && allowed.has(cleanVa)));
}

function createCoalescingTxProxy(rawTx, env) {
  const readCache = new Map();
  const pendingWrites = new Map();
  return {
    id: rawTx.id,
    async batchGet(docNames = []) {
      const missing = [];
      const seen = new Set();
      for (const dn of docNames) {
        if (!dn || readCache.has(dn) || seen.has(dn)) continue;
        seen.add(dn);
        missing.push(dn);
      }
      if (missing.length) {
        const fetched = await rawTx.batchGet(missing);
        for (const dn of missing) {
          readCache.set(dn, fetched.get(dn) || { exists: false, data: null, updateTime: '' });
        }
      }
      const out = new Map();
      for (const dn of docNames) {
        const snap = readCache.get(dn);
        out.set(dn, snap ? { ...snap, data: snap.data ? { ...snap.data } : null } : { exists: false, data: null, updateTime: '' });
      }
      return out;
    },
    set(collection, docId, dataObj) {
      const dn = fsDocName(env, collection, docId);
      const prev = readCache.get(dn);
      readCache.set(dn, { exists: true, data: { ...dataObj }, updateTime: prev?.updateTime || '' });
      pendingWrites.set(dn, { kind: 'set', collection, docId, dataObj: { ...dataObj } });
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
  if (order.indexMonthShard) names.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, order.indexMonthShard));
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

/**
 * Pure routing classifier for Tingee webhook credit events (Rule #5).
 */
export function classifyTingeeCreditEvent({
  isCompanyAccount = false,
  fundAccountGroup = 'COMPANY_BANK',
  order = null,
  orderCode = '',
  intent = null,
  amount = 0,
  isDynamicQrMatch = false,
  dataEnv = 'pilot',
  nowMs = Date.now()
} = {}) {
  const normGroup = normalizeFundAccountGroup(fundAccountGroup);
  if (!isCompanyAccount || !isQrEligibleAccountGroup(normGroup)) {
    return { route: 'PTC', reasonCode: 'NON_COMPANY_ACCOUNT_TO_PTC', pendingReason: 'NON_COMPANY_ACCOUNT', autoIssuePt: false };
  }
  if (!orderCode || !order) {
    return {
      route: 'PTC',
      reasonCode: 'UNMATCHED_ORDER_TO_PTC',
      pendingReason: orderCode ? 'ORDER_NOT_FOUND' : 'MISSING_ORDER_CODE',
      autoIssuePt: false
    };
  }
  const orderEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
  if (orderEnv !== dataEnv || order.isDeleted === true || order.status === OPS_ITEM_STATUSES.CANCELLED || order.status === 'deleted') {
    return { route: 'PTC', reasonCode: 'CANCELLED_OR_DELETED_ORDER_TO_PTC', pendingReason: 'ORDER_NOT_ELIGIBLE', autoIssuePt: false };
  }
  if (order.isLocked === true) {
    return { route: 'PTC', reasonCode: 'ORDER_LOCKED_TO_PTC', pendingReason: 'ORDER_LOCKED', autoIssuePt: false };
  }
  if (intent) {
    if (intent.status === 'CANCELLED' || intent.status === 'REPLACED') {
      return { route: 'PTC', reasonCode: 'REPLACED_OR_CANCELLED_QR_TO_PTC', pendingReason: 'QR_SUPERSEDED', autoIssuePt: false };
    }
    if (intent.status === 'EXPIRED' || (intent.expiresAt && Date.parse(intent.expiresAt) < nowMs)) {
      return { route: 'PTC', reasonCode: 'EXPIRED_QR_TO_PTC', pendingReason: 'QR_EXPIRED', autoIssuePt: false };
    }
    const expectedAmt = Math.round(Number(intent.amount) || 0);
    if (expectedAmt > 0 && amount !== expectedAmt) {
      return {
        route: 'PTC',
        reasonCode: amount < expectedAmt ? 'UNDERPAYMENT_VS_QR_TO_PTC' : 'OVERPAYMENT_VS_QR_TO_PTC',
        pendingReason: amount < expectedAmt ? 'AMOUNT_LESS_THAN_QR' : 'AMOUNT_GREATER_THAN_QR',
        autoIssuePt: false
      };
    }
  } else if (!isDynamicQrMatch) {
    return { route: 'PTC', reasonCode: 'MANUAL_TRANSFER_TO_PTC', pendingReason: 'MANUAL_TRANSFER_RECONCILE', autoIssuePt: false };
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
      remainingReceivable,
      netPayable
    };
  }

  return {
    route: 'PT',
    reasonCode: 'AUTO_ISSUED_PT',
    pendingReason: '',
    autoIssuePt: true,
    remainingReceivable,
    netPayable,
    actualReceivedBefore: actualReceived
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
    return jsonResponse({ ok: false, code: '01', error: 'INVALID_JSON', message: 'Invalid JSON payload' }, 400, corsHeaders);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ ok: false, code: '01', error: 'INVALID_JSON_OBJECT', message: 'Invalid JSON object' }, 400, corsHeaders);
  }

  // Resolve secret matching clientId (UAT vs Live separated cleanly)
  const reqClientId = String(request.headers.get('x-client-id') || '').trim();
  const reqTimestamp = String(request.headers.get('x-request-timestamp') || '').trim();
  const reqSignature = String(request.headers.get('x-signature') || '').trim();

  const liveClientId = String(env?.TINGEE_CLIENT_ID_LIVE || '').trim();
  const liveSecret = String(env?.TINGEE_SECRET_LIVE || '').trim();
  const uatClientId = String(env?.TINGEE_CLIENT_ID_UAT || '').trim();
  const uatSecret = String(env?.TINGEE_SECRET_UAT || '').trim();

  let matchedTingeeEnv = '';
  let candidateSecret = '';
  if (reqClientId && liveClientId && reqClientId === liveClientId) {
    matchedTingeeEnv = 'live';
    candidateSecret = liveSecret;
  } else if (reqClientId && uatClientId && reqClientId === uatClientId) {
    matchedTingeeEnv = 'uat';
    candidateSecret = uatSecret;
  } else if (body.tingeeEnv === 'live' && liveSecret) {
    matchedTingeeEnv = 'live';
    candidateSecret = liveSecret;
  } else if (uatSecret) {
    matchedTingeeEnv = 'uat';
    candidateSecret = uatSecret;
  } else if (liveSecret) {
    matchedTingeeEnv = 'live';
    candidateSecret = liveSecret;
  }

  // Tingee Portal Webhook URL Validation (Method 1: Challenge-Response `plainToken` -> `encryptedToken = HMAC-SHA256(plainToken)`).
  // Strictly read-only: returns HTTP 200 with encryptedToken and performs ZERO Firestore / accounting writes.
  const rawPlainToken = String(
    body.plainToken
    || body?.payload?.plainToken
    || body?.data?.plainToken
    || ''
  ).trim();
  const rawEventLower = String(body.event || body.type || body.eventType || '').trim().toLowerCase();
  const hasTxFields = Boolean(
    body.transactionCode || body.bankRef || body.referenceCode || body.txRef || Number(body.amount ?? body.transferAmount ?? 0) > 0
  );
  if (rawPlainToken && !hasTxFields && (!rawEventLower || rawEventLower.includes('validat') || rawEventLower === 'ping' || rawEventLower === 'test' || rawEventLower === 'verify')) {
    const challengeSecret = (reqClientId && liveClientId && reqClientId === liveClientId)
      ? liveSecret
      : (reqClientId && uatClientId && reqClientId === uatClientId)
        ? uatSecret
        : (liveSecret || uatSecret);
    if (!challengeSecret) {
      return jsonResponse(
        { ok: false, code: '01', error: 'TINGEE_WEBHOOK_SECRET_NOT_CONFIGURED', message: 'Chưa cấu hình Secret Token Tingee.' },
        503,
        corsHeaders
      );
    }
    const encryptedToken = await computeTingeeHmacSha256Hex(rawPlainToken, challengeSecret);
    return jsonResponse(
      {
        ok: true,
        code: '00',
        message: 'Success',
        plainToken: rawPlainToken,
        encryptedToken
      },
      200,
      corsHeaders
    );
  }

  const authCheck = await verifyTingeeWebhookSignature({
    rawBody,
    timestamp: reqTimestamp,
    signature: reqSignature,
    secret: candidateSecret,
    nowMs,
    maxSkewSec: TINGEE_MAX_TIMESTAMP_SKEW_SEC
  });
  if (!authCheck.ok) {
    return jsonResponse(
      {
        ok: false,
        code: '01',
        error: authCheck.error,
        message: authCheck.message || 'Xác thực chữ ký Tingee thất bại.'
      },
      authCheck.status || 401,
      corsHeaders
    );
  }

  // Signed Tingee Webhook URL Verification / Ping probe (returns HTTP 200 code '00' with ZERO accounting writes)
  const rawTxCodeProbe = String(body.transactionCode || body.bankRef || body.referenceCode || body.txRef || '').trim();
  const rawAmtProbe = Number(body.amount ?? body.transferAmount ?? 0);
  const rawTypeProbe = String(body.type || body.event || body.eventType || '').trim().toUpperCase();
  if ((!rawTxCodeProbe && (!Number.isFinite(rawAmtProbe) || rawAmtProbe <= 0)) || rawTypeProbe === 'PING' || rawTypeProbe === 'TEST' || rawTypeProbe === 'VERIFY') {
    return jsonResponse(
      {
        ok: true,
        code: '00',
        message: 'Success',
        verified: true,
        ping: true,
        tingeeEnv: matchedTingeeEnv || 'uat'
      },
      200,
      corsHeaders
    );
  }

  let saToken;
  try {
    saToken = await getSaToken(env, fetcher);
  } catch (err) {
    return jsonResponse({ ok: false, code: '99', error: err?.message || 'SA_TOKEN_ERROR' }, 500, corsHeaders);
  }

  const sysCfgSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const sysCfg = sysCfgSnap?.data && typeof sysCfgSnap.data === 'object' ? sysCfgSnap.data : {};
  const finCfg = sysCfg.financeLiveConfig && typeof sysCfg.financeLiveConfig === 'object' ? sysCfg.financeLiveConfig : {};
  const cfg = resolveTingeeEnvConfig(env, sysCfg, matchedTingeeEnv || 'uat');

  // Look up matching Tingee QR intent early so a real Tingee webhook for a Pilot test QR
  // safely routes to Pilot (`dataEnv: 'pilot'`) without touching Live books or weakening the Live Safety Gate.
  const preBillId = sanitizeOpsText(body.billId || body.referenceLabelCode || '', 80);
  let matchedIntentDocId = '';
  let matchedIntentDataEnv = '';
  if (preBillId || body.paymentIntentId) {
    if (body.paymentIntentId) {
      matchedIntentDocId = cleanOpsDocId(`TINGEE_INTENT__${body.paymentIntentId}`, 120);
      const snapPre = await fsGetDoc(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, matchedIntentDocId, fetcher).catch(() => null);
      if (snapPre?.data?.dataEnv) matchedIntentDataEnv = String(snapPre.data.dataEnv);
    } else {
      const allEvtDocs = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, { pageSize: 200, maxPages: 2, maxDocs: 400 }, fetcher).catch(() => []);
      const found = allEvtDocs.find((it) => it?.data?.recordType === 'TINGEE_QR_INTENT' && it.data.billId === preBillId);
      if (found?.id) {
        matchedIntentDocId = found.id;
        if (found.data?.dataEnv) matchedIntentDataEnv = String(found.data.dataEnv);
      }
    }
  }

  const dataEnv = body.dataEnv === 'live'
    ? 'live'
    : (body.dataEnv === 'pilot'
      ? 'pilot'
      : (matchedIntentDataEnv === 'pilot'
        ? 'pilot'
        : (matchedTingeeEnv === 'live' ? 'live' : 'pilot')));

  // Rule #6: Hard Live Safety Gate — NEVER auto-issue receipts on Live unless Founder explicitly turned ON
  const tingeeAutoReceiptLiveEnabled = sysCfg.tingeeAutoReceiptLiveEnabled === true || finCfg.tingeeAutoReceiptLiveEnabled === true;
  if (dataEnv === 'live' && !tingeeAutoReceiptLiveEnabled) {
    return jsonResponse(
      {
        ok: false,
        code: '03',
        error: 'TINGEE_AUTO_RECEIPT_LIVE_OFF',
        dataEnv: 'live',
        tingeeAutoReceiptLiveEnabled: false,
        message: 'Tự động lập Phiếu thu Tingee trên Live đang TẮT mặc định chờ nghiệm thu thực tế.'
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
    return jsonResponse({ ok: false, code: '03', error: ksCheck.error, message: ksCheck.message }, ksCheck.status || 423, corsHeaders);
  }

  // Parse Tingee standard webhook payload fields
  const bankName = sanitizeOpsText(body.bank || body.bankName || 'MBB', 24).toUpperCase();
  const accountNumber = sanitizeOpsText(body.accountNumber || body.accountNo || '', 64).replace(/\s+/g, '');
  const vaAccountNumber = sanitizeOpsText(body.vaAccountNumber || body.qrAccount || '', 64).replace(/\s+/g, '');
  const txCode = sanitizeOpsText(body.transactionCode || body.bankRef || body.referenceCode || body.txRef || '', 80);
  const amount = Math.round(Number(body.amount ?? body.transferAmount ?? 0) || 0);
  const content = sanitizeOpsText(body.content || body.description || body.memo || '', 500);
  const billId = preBillId;
  const txDate = normalizeIsoDate(body.transactionDate || body.txDate, nowIso);
  const payerName = sanitizeOpsText(body.payerName || body.counterAccountName || '', 160);
  const fundAccountGroup = normalizeFundAccountGroup(body.accountGroup || body.fundAccountGroup || 'COMPANY_BANK');

  const lockKey = buildTingeeEventLockKey(bankName, vaAccountNumber || accountNumber, txCode);
  if (!lockKey) {
    return jsonResponse({ ok: false, code: '01', error: 'MISSING_ACCOUNT_OR_TX_CODE', message: 'Thiếu số tài khoản hoặc transactionCode.' }, 400, corsHeaders);
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return jsonResponse({ ok: false, code: '01', error: 'INVALID_AMOUNT', message: 'Số tiền giao dịch phải > 0.' }, 400, corsHeaders);
  }

  const cfgPrefixPt = sanitizeCounterPrefix(finCfg.voucherPrefixPt, 'PT');
  const bankTxDocId = cleanOpsDocId(`tx_${dataEnv}_${txCode}`, 96);
  const isCompanyAcc = isOfficialCompanyAccountOrVa(accountNumber, vaAccountNumber, cfg, sysCfg);

  try {
    const txResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
      const tx = createCoalescingTxProxy(rawTx, env);

      const lockDocName = fsDocName(env, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, lockKey);
      const bankTxDocName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxDocId);
      const preReads = [lockDocName, bankTxDocName];
      const intentDocName = matchedIntentDocId ? fsDocName(env, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, matchedIntentDocId) : '';
      if (intentDocName) preReads.push(intentDocName);

      const snap1 = await tx.batchGet(preReads);

      // 1) Atomic Idempotency Lock -> code '02' Duplicate, 0 duplicate PT/PTC, 0 duplicate QR point
      const existingLock = snap1.get(lockDocName);
      if (existingLock?.exists && existingLock.data) {
        tx.flush();
        return {
          code: '02',
          message: 'Duplicate',
          idempotent: true,
          lockKey,
          routingOutcome: existingLock.data.routingOutcome || 'IDEMPOTENT_REPLAY',
          voucherNo: existingLock.data.voucherNo || '',
          voucherType: existingLock.data.voucherType || '',
          qrPointAwarded: false
        };
      }
      const existingBankTx = snap1.get(bankTxDocName);
      if (existingBankTx?.exists && existingBankTx.data) {
        tx.flush();
        return {
          code: '02',
          message: 'Duplicate',
          idempotent: true,
          lockKey,
          routingOutcome: 'DUPLICATE_BANK_TX_SKIPPED',
          voucherNo: existingBankTx.data.linkedVoucherNo || '',
          qrPointAwarded: false
        };
      }

      const intent = intentDocName ? (snap1.get(intentDocName)?.data || null) : null;
      const targetOrderCode = String(
        intent?.orderCode
        || extractOrderCodeFromTingeeContent(content)
        || cleanOpsDocId(body.orderCode || '', 48).toUpperCase()
      ).trim().toUpperCase();

      let order = null;
      if (targetOrderCode) {
        const ordSnapMap = await tx.batchGet([fsDocName(env, OPS_COLLECTIONS.ORDERS, targetOrderCode)]);
        const ordSnap = ordSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, targetOrderCode));
        if (ordSnap?.exists && ordSnap.data) {
          order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || targetOrderCode };
        }
      }

      const isDynamicQrMatch = Boolean(intent || (vaAccountNumber && billId));
      const classification = classifyTingeeCreditEvent({
        isCompanyAccount: isCompanyAcc,
        fundAccountGroup,
        order,
        orderCode: targetOrderCode,
        intent,
        amount,
        isDynamicQrMatch,
        dataEnv,
        nowMs
      });

      const gdCodes = await allocateCounterBatchInTx(tx, env, dataEnv, 'GD', 1, { defaultStart: 1, padWidth: 4 });
      const gdCode = gdCodes[0];

      // Route A: PTC (Chờ đối soát — underpayment, overpayment, wrong memo, expired/replaced QR, cancelled/locked order, non-company acc)
      if (classification.route === 'PTC') {
        const ptcCodes = await allocateCounterBatchInTx(tx, env, dataEnv, 'PTC', 1, { defaultStart: 1, padWidth: 4 });
        const ptcNo = ptcCodes[0];

        const ptcDoc = {
          voucherNo: ptcNo,
          voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
          voucherScope: order ? VOUCHER_SCOPES.ORDER_PAYMENT : 'general_receipt',
          businessCategory: BUSINESS_CATEGORIES.ORDER_RECEIPT,
          accountGroup: fundAccountGroup,
          fundAccountGroup,
          accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
          dataEnv,
          provider: 'TINGEE',
          orderCode: order ? order.orderCode : '',
          suggestedOrderCodes: targetOrderCode ? [targetOrderCode] : [],
          salesEmail: String(order?.salesEmail || ''),
          salesName: String(order?.salesName || ''),
          salesStaffId: normalizeCanonicalStaffId(order?.salesStaffId || order?.staffId || ''),
          branch: String(order?.branch || ''),
          bankTxId: bankTxDocId,
          linkedBankTxId: bankTxDocId,
          canonicalTxCode: gdCode,
          bankAccount: vaAccountNumber || accountNumber,
          bankRef: txCode,
          qrRef: billId,
          isVerifiedDynamicQr: isDynamicQrMatch,
          sourceTag: `TINGEE_${classification.reasonCode}`,
          pendingReason: classification.pendingReason,
          routingReasonCode: classification.reasonCode,
          amount,
          allocatedAmount: 0,
          remainingAmount: amount,
          signedAmount: amount,
          partyName: payerName || String(order?.guestRepName || order?.ctvName || ''),
          payerName: payerName || String(order?.guestRepName || order?.ctvName || ''),
          reason: content || `Phiếu thu chờ đối soát Tingee (${classification.reasonCode})`,
          paymentMethod: 'bank_transfer',
          voucherDate: txDate,
          txDate,
          status: 'pending',
          exportablePdf: false,
          appliedToOrderCash: false,
          createdBy: SYSTEM_TINGEE_ACTOR.email,
          createdByName: SYSTEM_TINGEE_ACTOR.name,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptcNo, ptcDoc);

        tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxDocId, {
          txId: bankTxDocId,
          canonicalTxCode: gdCode,
          dataEnv,
          provider: 'TINGEE',
          direction: BANK_TX_DIRECTIONS.IN,
          amount,
          allocatedAmount: 0,
          remainingAmount: amount,
          status: 'pending_ptc',
          accountGroup: fundAccountGroup,
          fundAccountGroup,
          bankAccount: vaAccountNumber || accountNumber,
          txRef: txCode,
          bankRef: txCode,
          qrRef: billId,
          isVerifiedDynamicQr: isDynamicQrMatch,
          txDate,
          description: content,
          sourceType: 'tingee_webhook',
          sourceTag: `TINGEE_${classification.reasonCode}`,
          orderCode: order ? order.orderCode : '',
          linkedPtcVoucherNo: ptcNo,
          linkedVoucherNo: ptcNo,
          qrEventLockKey: lockKey,
          importedBy: SYSTEM_TINGEE_ACTOR.email,
          createdAt: nowIso,
          updatedAt: nowIso
        });

        if (order && (order.dataEnv === 'live' ? 'live' : 'pilot') === dataEnv && order.isLocked !== true && order.isDeleted !== true) {
          const idxNames = collectOrderIndexDocNames(env, order);
          if (idxNames.length) await tx.batchGet(idxNames);
          await syncOrderAndIndexInTx(tx, env, {
            ...order,
            activePendingPtcNos: mergeActivePendingPtcNos(order.activePendingPtcNos, { add: ptcNo })
          });
        }

        tx.set(OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, lockKey, {
          lockKey,
          recordType: 'TINGEE_WEBHOOK_EVENT',
          provider: 'TINGEE',
          dataEnv,
          tingeeEnv: matchedTingeeEnv || 'uat',
          bankName,
          accountNumber,
          vaAccountNumber,
          txCode,
          billId,
          orderCode: order ? order.orderCode : targetOrderCode,
          amount,
          txDate,
          voucherNo: ptcNo,
          voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
          routingOutcome: classification.reasonCode,
          autoIssuedPt: false,
          qrPointAwarded: false,
          createdAt: nowIso
        });

        appendOpsAuditInTx(tx, {
          actor: SYSTEM_TINGEE_ACTOR,
          action: 'tingee_webhook_to_ptc',
          entityType: 'qr_webhook_event',
          entityId: lockKey,
          dataEnv,
          detail: { reasonCode: classification.reasonCode, orderCode: targetOrderCode, ptcNo, amount, txCode }
        });

        tx.flush();
        return {
          code: '00',
          message: 'Success',
          idempotent: false,
          lockKey,
          routingOutcome: classification.reasonCode,
          voucherNo: ptcNo,
          voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
          autoIssuedPt: false,
          qrPointAwarded: false
        };
      }

      // Route B: Exact Match -> Auto-issue PT + update Web & Sheet sync flag + +1 QR Sales Point (max 1/root order)
      const idxNames = collectOrderIndexDocNames(env, order);
      const rootOrderCode = normalizeRootOrderCode(order.orderCode, order.rootOrderCode);
      const qrDedupKey = buildSalesPointDedupKey('QR_PAID', rootOrderCode);
      const staffId = normalizeCanonicalStaffId(order.salesStaffId || order.staffId || '');

      const extraReads = [...idxNames];
      if (qrDedupKey) extraReads.push(fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey));
      if (staffId) extraReads.push(fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_SUMMARY, staffId));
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
      tx.set(OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, allocId, {
        allocationId: allocId,
        txId: bankTxDocId,
        canonicalTxCode: gdCode,
        voucherNo: ptNo,
        orderCode: order.orderCode,
        dataEnv,
        provider: 'TINGEE',
        direction: BANK_TX_DIRECTIONS.IN,
        amount,
        status: ALLOCATION_STATUSES.ACTIVE,
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        bankAccount: vaAccountNumber || accountNumber,
        txRef: txCode,
        bankRef: txCode,
        qrRef: billId,
        isVerifiedDynamicQr: true,
        txDate,
        sourceType: 'tingee_webhook',
        sourceTag: 'TINGEE_QR_AUTO_RECEIPT',
        note: `Tự động lập Phiếu thu A4 từ Tingee VietQR (${billId || txCode})`,
        allocatedBy: SYSTEM_TINGEE_ACTOR.email,
        allocatedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      });

      const resolvedPayer = payerName || sanitizeOpsText(order.guestRepName || order.ctvName || '', 160);
      tx.set(OPS_COLLECTIONS.VOUCHERS_CASH, ptNo, {
        voucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        voucherScope: VOUCHER_SCOPES.ORDER_PAYMENT,
        businessCategory: BUSINESS_CATEGORIES.ORDER_RECEIPT,
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
        dataEnv,
        provider: 'TINGEE',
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
        bankAccount: vaAccountNumber || accountNumber,
        bankRef: txCode,
        qrRef: billId,
        isVerifiedDynamicQr: true,
        sourceTag: 'TINGEE_QR_AUTO_RECEIPT',
        autoReceiptFormat: 'A4',
        orderTotalReceivableAtIssue: grossTotal,
        orderNetPayableAtIssue: netPayable,
        actualReceivedBefore,
        actualReceivedAfter,
        remainingReceivableAfter,
        amount,
        signedAmount: amount,
        partyName: resolvedPayer,
        payerName: resolvedPayer,
        reason: `Thu tiền đơn hàng ${order.orderCode} qua Tingee VietQR động (${billId || txCode})`,
        paymentMethod: 'bank_transfer',
        voucherDate: txDate,
        txDate,
        note: content || `Tingee QR tự lập phiếu (${txCode})`,
        status: 'active',
        exportablePdf: true,
        appliedToOrderCash: true,
        sheetSyncPending: true,
        createdBy: SYSTEM_TINGEE_ACTOR.email,
        createdByName: SYSTEM_TINGEE_ACTOR.name,
        createdAt: nowIso,
        updatedAt: nowIso
      });

      tx.set(OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxDocId, {
        txId: bankTxDocId,
        canonicalTxCode: gdCode,
        dataEnv,
        provider: 'TINGEE',
        direction: BANK_TX_DIRECTIONS.IN,
        amount,
        allocatedAmount: amount,
        remainingAmount: 0,
        status: 'allocated',
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        bankAccount: vaAccountNumber || accountNumber,
        txRef: txCode,
        bankRef: txCode,
        qrRef: billId,
        isVerifiedDynamicQr: true,
        txDate,
        description: content,
        sourceType: 'tingee_webhook',
        sourceTag: 'TINGEE_QR_AUTO_RECEIPT',
        orderCode: order.orderCode,
        allocatedOrderCodes: [order.orderCode],
        linkedVoucherNo: ptNo,
        linkedVoucherNos: [ptNo],
        qrEventLockKey: lockKey,
        importedBy: SYSTEM_TINGEE_ACTOR.email,
        createdAt: nowIso,
        updatedAt: nowIso
      });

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
        lastQrBankRef: txCode,
        lastQrRef: billId || txCode,
        sheetSyncPending: true,
        lastReceiptSyncedAt: nowIso
      };
      if (nextOrder.status !== OPS_ITEM_STATUSES.CANCELLED && netPayable > 0 && remainingReceivableAfter === 0) {
        nextOrder.status = OPS_ITEM_STATUSES.COMPLETED;
      }
      await syncOrderAndIndexInTx(tx, env, nextOrder);

      if (intent && matchedIntentDocId) {
        tx.set(OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, matchedIntentDocId, {
          ...intent,
          status: 'PAID',
          paidAmount: amount,
          paidTxCode: txCode,
          paidVoucherNo: ptNo,
          paidAt: nowIso,
          updatedAt: nowIso
        });
      }

      // Parallel +1 QR Sales Point (max 1 point per root order, ONLY when 100% net payable covered by verified dynamic QR)
      let qrPointAwarded = false;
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

          tx.set(OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey, {
            entryId: qrDedupKey,
            dedupKey: qrDedupKey,
            dataEnv,
            provider: 'TINGEE',
            type: 'CREDIT',
            eventType: 'QR_PAID',
            staffId,
            salesEmail: String(order.salesEmail || prevSum.salesEmail || '').trim().toLowerCase(),
            salesName: sanitizeOpsText(order.salesName || prevSum.salesName || '', 120),
            orderCode: order.orderCode,
            rootOrderCode,
            periodKey: txDate.slice(0, 7),
            pointsDelta: pts,
            debtOffset,
            netAvailableDelta: netAdded,
            amountVndEquivalent: pts * SALES_POINTS_RULES.POINT_VALUE_VND,
            paidViaQr: true,
            allReceiptsViaDynamicQr: true,
            voucherNo: ptNo,
            bankRef: txCode,
            qrRef: billId,
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            actorEmail: SYSTEM_TINGEE_ACTOR.email,
            note: `Cộng +1 điểm QR cho đơn gốc ${rootOrderCode} (thanh toán đủ 100% qua Tingee VietQR động)`,
            createdAt: nowIso
          });

          tx.set(OPS_COLLECTIONS.SALES_POINTS_SUMMARY, staffId, {
            ...prevSum,
            staffId,
            salesEmail: String(order.salesEmail || prevSum.salesEmail || '').trim().toLowerCase(),
            salesName: sanitizeOpsText(order.salesName || prevSum.salesName || '', 120),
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

      tx.set(OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, lockKey, {
        lockKey,
        recordType: 'TINGEE_WEBHOOK_EVENT',
        provider: 'TINGEE',
        dataEnv,
        tingeeEnv: matchedTingeeEnv || 'uat',
        bankName,
        accountNumber,
        vaAccountNumber,
        txCode,
        billId,
        orderCode: order.orderCode,
        rootOrderCode,
        amount,
        txDate,
        voucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        routingOutcome: 'AUTO_ISSUED_PT',
        autoIssuedPt: true,
        remainingReceivableAfter,
        qrPointAwarded,
        qrPointDedupKey: qrDedupKey,
        createdAt: nowIso
      });

      appendOpsAuditInTx(tx, {
        actor: SYSTEM_TINGEE_ACTOR,
        action: 'tingee_webhook_auto_pt',
        entityType: 'qr_webhook_event',
        entityId: lockKey,
        dataEnv,
        detail: {
          orderCode: order.orderCode,
          ptNo,
          gdCode,
          amount,
          remainingReceivableAfter,
          qrPointAwarded,
          txCode
        }
      });

      tx.flush();
      return {
        code: '00',
        message: 'Success',
        idempotent: false,
        lockKey,
        routingOutcome: 'AUTO_ISSUED_PT',
        voucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        autoIssuedPt: true,
        actualReceivedAfter,
        remainingReceivableAfter,
        qrPointAwarded,
        qrPointDedupKey: qrPointAwarded ? qrDedupKey : ''
      };
    }, { fetcher });

    return jsonResponse({ ok: true, dataEnv, ...txResult }, 200, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, code: '99', error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
