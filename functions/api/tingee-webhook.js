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
import { getCachedGoogleSaAccessToken, isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_ITEM_STATUSES,
  formatBranchDisplayLabel,
  formatCanonicalBranchCode,
  isQrEligibleAccountGroup,
  isRecordTestData,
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
  assertFinanceWriteAllowed,
  buildCanonicalTxLockId,
  normalizeReconcileTxRef
} from '../_lib/opsFinanceSchema.js';
import {
  findNextEmptyQrRow,
  TINGEE_QR_BLOCK
} from '../_lib/tingeeTopupEngine.js';
import {
  getSaToken,
  fsGetDoc,
  fsPatchDoc,
  listCollectionBounded,
  loadOpsSystemConfig,
  fsDocName,
  resolveReconcile2027SheetId,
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
  TINGEE_OFFICIAL_COMPANY_ACCOUNT,
  TINGEE_MAX_TIMESTAMP_SKEW_SEC,
  computeTingeeHmacSha256Hex,
  resolveTingeeEnvConfig,
  verifyTingeeWebhookSignature
} from '../_lib/tingeeClient.js';
import {
  buildTingeePushNotificationDoc,
  dispatchReceiptNotificationAfterCommit
} from '../_lib/fcmEdgePush.js';

const CANONICAL_ORDER_CODE_RE = /\b((?:TIMESBK|TIMESDVL|TIMESTD)\d{3,10})\b/i;
const STRICT_QR_BILL_TOKEN_RE = /^(?:QRD|TBILL)[A-Z0-9_-]{8,}$/i;
const RECONCILE_2027_LOCK_COLLECTION = 'ops_reconcile_locks';
const TINGEE_SHEET_SYNC_TAB_NAME = 'ĐỐI SOÁT QR TINGEE';

function escapeRegexLiteral(raw) {
  return String(raw || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isTingeeIntentActiveAndUnexpired(intent, nowMs) {
  if (!intent || typeof intent !== 'object') return false;
  if (String(intent.status || '').trim().toUpperCase() !== 'PENDING_PAYMENT') return false;
  const expMsNum = Number(intent.expiresAtMs);
  if (Number.isFinite(expMsNum) && expMsNum > 0 && nowMs > expMsNum) return false;
  if (intent.expiresAt) {
    const parsedExp = Date.parse(intent.expiresAt);
    if (Number.isFinite(parsedExp) && nowMs > parsedExp) return false;
  }
  return true;
}

function hasExactIntentBillTokenInMemo(content, intentBillId) {
  const token = String(intentBillId || '').trim();
  if (!STRICT_QR_BILL_TOKEN_RE.test(token)) return false;
  const memo = String(content || '');
  if (!memo) return false;
  const boundaryRe = new RegExp(`(?:^|[^A-Z0-9_-])${escapeRegexLiteral(token)}(?:$|[^A-Z0-9_-])`, 'i');
  return boundaryRe.test(memo);
}

/**
 * Pure 3-branch Tingee Dynamic QR verifier (Tab 36 M05 / C01 / C02):
 *   - Branch 1: Explicit structured billId or paymentIntentId matches system intent
 *   - Branch 2: Dedicated non-shared virtual account matches active unexpired intent
 *   - Branch 3: Shared VA (e.g. VQRQAORXB8695, NEVER raw company STK 9991995119999) matches active
 *               PENDING_PAYMENT unexpired intent on (qrAccount === vaAccountNumber, orderCode, amount)
 *               AND transfer memo contains word-boundary token of intent.billId (QRD.../TBILL...).
 * Blocks manual bank transfers into 9991995119999 (C02 -> isDynamicQrMatch: false, 0 QR points).
 */
export function evaluateTingeeDynamicQr3Branches({
  intent = null,
  tingeeBillId = '',
  paymentIntentId = '',
  vaAccountNumber = '',
  sharedCompanyVa = '',
  orderCode = '',
  amount = 0,
  content = '',
  nowMs = Date.now()
} = {}) {
  const cleanVa = String(vaAccountNumber || '').replace(/\s+/g, '');
  const cleanSharedVa = String(sharedCompanyVa || '').replace(/\s+/g, '');
  const cleanBill = String(tingeeBillId || '').trim();
  const cleanIntentId = String(paymentIntentId || '').trim();
  const cleanOrder = String(orderCode || '').trim().toUpperCase();
  const amt = Math.round(Number(amount) || 0);

  if (!intent || typeof intent !== 'object') {
    return { isDynamicQrMatch: false, matchedBranch: 0, effectiveBillId: cleanBill };
  }
  const intentBill = String(intent.billId || '').trim();
  const intentQrAcc = String(intent.qrAccount || '').replace(/\s+/g, '');
  const intentOrder = String(intent.orderCode || '').trim().toUpperCase();
  const intentAmt = Math.round(Number(intent.amount) || 0);
  const effectiveBillId = cleanBill || intentBill;

  // Branch 1: Structured billId or paymentIntentId explicitly matches this system intent
  if ((cleanIntentId && String(intent.paymentIntentId || '').trim() === cleanIntentId) || (cleanBill && intentBill && cleanBill === intentBill)) {
    return { isDynamicQrMatch: true, matchedBranch: 1, effectiveBillId };
  }

  // Branch 2: Dedicated (non-shared) virtual account matches active unexpired intent
  if (cleanVa && cleanVa !== cleanSharedVa && cleanVa !== TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber && intentQrAcc && cleanVa === intentQrAcc && isTingeeIntentActiveAndUnexpired(intent, nowMs)) {
    return { isDynamicQrMatch: true, matchedBranch: 2, effectiveBillId };
  }

  // Branch 3: Shared VA (e.g. VQRQAORXB8695) with PENDING_PAYMENT unexpired intent + exact amount + orderCode + boundary QRD/TBILL token in memo
  if (
    cleanVa
    && cleanVa !== TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber
    && intentQrAcc
    && cleanVa === intentQrAcc
    && isTingeeIntentActiveAndUnexpired(intent, nowMs)
    && cleanOrder
    && intentOrder === cleanOrder
    && amt > 0
    && intentAmt === amt
    && hasExactIntentBillTokenInMemo(content, intentBill)
  ) {
    return { isDynamicQrMatch: true, matchedBranch: 3, effectiveBillId: intentBill };
  }

  return { isDynamicQrMatch: false, matchedBranch: 0, effectiveBillId: cleanBill };
}
const TINGEE_SHEET_SYNC_HEADERS = [
  'Ngày GD',
  'Tháng',
  'Mã đơn',
  'Mã giao dịch (BankRef)',
  'Mã Bill QR',
  'Hình thức thu',
  'Số tiền thực nhận (VND)',
  'Mã phiếu (PT/PTC)',
  'Trạng thái',
  'Điểm QR (+1)',
  'Sales phụ trách',
  'Văn phòng',
  'Tài khoản nhận',
  'Nội dung CK',
  'Đồng bộ lúc'
];

export async function syncTingeeTxToReconcileSheet(env, sysCfg, rowPayload, fetcher = fetch) {
  const sheetId = resolveReconcile2027SheetId(env, sysCfg);
  if (!sheetId) return { ok: false, skipped: true, reason: 'NO_RECONCILE_SHEET_ID' };
  let sheetsTok;
  try {
    sheetsTok = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/spreadsheets', fetcher);
  } catch (err) {
    return { ok: false, error: err?.message || 'SHEETS_TOKEN_ERROR' };
  }
  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets(properties(sheetId,title))`;
  const metaRes = await fetcher(metaUrl, { headers: { Authorization: `Bearer ${sheetsTok}` } });
  if (!metaRes.ok) {
    return { ok: false, error: `SHEETS_META_HTTP_${metaRes.status}` };
  }
  const metaJson = await metaRes.json().catch(() => ({}));
  const sheets = Array.isArray(metaJson?.sheets) ? metaJson.sheets : [];
  const hasTab = sheets.some((s) => String(s?.properties?.title || '').trim() === TINGEE_SHEET_SYNC_TAB_NAME);
  if (!hasTab) {
    const addRes = await fetcher(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}:batchUpdate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sheetsTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [{ addSheet: { properties: { title: TINGEE_SHEET_SYNC_TAB_NAME } } }]
      })
    });
    if (!addRes.ok) {
      return { ok: false, error: `SHEETS_ADD_TAB_HTTP_${addRes.status}` };
    }
    await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`'${TINGEE_SHEET_SYNC_TAB_NAME}'!A1:O1`)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${sheetsTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [TINGEE_SHEET_SYNC_HEADERS] })
      }
    );
  }

  const rowValues = [
    String(rowPayload.txDate || ''),
    String(rowPayload.txDate || '').slice(0, 7),
    String(rowPayload.orderCode || ''),
    String(rowPayload.bankStatementCode || rowPayload.txCode || ''),
    String(rowPayload.tingeeBillId || rowPayload.billId || ''),
    String(rowPayload.paymentChannelLabel || 'QR Tingee'),
    Math.round(Number(rowPayload.amount) || 0),
    String(rowPayload.voucherNo || ''),
    String(rowPayload.statusLabel || ''),
    rowPayload.qrPointAwarded && !rowPayload.isTestData ? 1 : 0,
    String(rowPayload.salesLabel || ''),
    String(rowPayload.branchLabel || ''),
    String(rowPayload.bankAccount || ''),
    String(rowPayload.content || ''),
    String(rowPayload.syncedAt || '')
  ];

  // Safe A:O write via findNextEmptyQrRow so Block 1 (A:O) NEVER collides with Block 2 (Q:AE / AA7)!
  // Falls back cleanly to :append ONLY for legacy mock fetchers that omit values/range on GET.
  const qrReadRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`'${TINGEE_SHEET_SYNC_TAB_NAME}'!${TINGEE_QR_BLOCK.rangeA1}`)}?majorDimension=ROWS`,
    { headers: { Authorization: `Bearer ${sheetsTok}` } }
  ).catch(() => null);
  const qrReadJson = qrReadRes && qrReadRes.ok ? await qrReadRes.json().catch(() => null) : null;
  if (qrReadJson && (Array.isArray(qrReadJson.values) || typeof qrReadJson.range === 'string')) {
    const nextRow = findNextEmptyQrRow(Array.isArray(qrReadJson.values) ? qrReadJson.values : []);
    const targetRange = `'${TINGEE_SHEET_SYNC_TAB_NAME}'!A${nextRow}:O${nextRow}`;
    const putRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(targetRange)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${sheetsTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ range: targetRange, majorDimension: 'ROWS', values: [rowValues] })
      }
    );
    if (!putRes.ok) {
      return { ok: false, error: `SHEETS_PUT_HTTP_${putRes.status}` };
    }
    const putJson = await putRes.json().catch(() => ({}));
    return {
      ok: true,
      sheetId,
      tabName: TINGEE_SHEET_SYNC_TAB_NAME,
      rowIndex: nextRow,
      updatedRange: String(putJson?.updatedRange || targetRange)
    };
  }

  const appendRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`'${TINGEE_SHEET_SYNC_TAB_NAME}'!A:O`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${sheetsTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [rowValues] })
    }
  );
  if (!appendRes.ok) {
    return { ok: false, error: `SHEETS_APPEND_HTTP_${appendRes.status}` };
  }
  const appendJson = await appendRes.json().catch(() => ({}));
  return {
    ok: true,
    sheetId,
    tabName: TINGEE_SHEET_SYNC_TAB_NAME,
    updatedRange: String(appendJson?.updates?.updatedRange || '')
  };
}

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

/**
 * Pure Tingee webhook payload normalizer (Thẻ 32 M08 [8.2]):
 * - Supports BOTH flat payloads AND nested `transactionInfos[]` arrays (`body.transactionInfos`,
 *   `body.data.transactionInfos`, `body.payload.transactionInfos`, or singular `body.transactionInfo`).
 * - Strictly separates 3 distinct identity fields:
 *     1. `tingeeBillId`: ONLY from structured `billId` / `referenceLabelCode` / `orderId` (NEVER inferred from transfer content!)
 *     2. `tingeeTransactionId`: Tingee internal `transactionId`
 *     3. `bankStatementCode`: Bank statement reference `code` / `transactionCode` / `bankRef` (matches col J of tab `TK công ty`)
 */
export function extractTingeeWebhookTransactions(body = {}, nowIso = new Date().toISOString()) {
  const root = body && typeof body === 'object' ? body : {};
  const dataWrap = root.data && typeof root.data === 'object' && !Array.isArray(root.data) ? root.data : {};
  const payloadWrap = root.payload && typeof root.payload === 'object' && !Array.isArray(root.payload) ? root.payload : {};

  let rawItems = [];
  if (Array.isArray(root.transactionInfos) && root.transactionInfos.length > 0) {
    rawItems = root.transactionInfos;
  } else if (Array.isArray(dataWrap.transactionInfos) && dataWrap.transactionInfos.length > 0) {
    rawItems = dataWrap.transactionInfos;
  } else if (Array.isArray(payloadWrap.transactionInfos) && payloadWrap.transactionInfos.length > 0) {
    rawItems = payloadWrap.transactionInfos;
  } else if (root.transactionInfo && typeof root.transactionInfo === 'object' && !Array.isArray(root.transactionInfo)) {
    rawItems = [root.transactionInfo];
  } else {
    rawItems = [{}];
  }

  const rootBillId = sanitizeOpsText(
    root.billId || dataWrap.billId || payloadWrap.billId
    || root.referenceLabelCode || dataWrap.referenceLabelCode
    || root.orderId || dataWrap.orderId || '',
    80
  );
  const rootBank = sanitizeOpsText(
    root.bank || root.bankName || dataWrap.bank || dataWrap.bankName || payloadWrap.bank || 'MBB',
    24
  ).toUpperCase();
  const rootAcc = sanitizeOpsText(
    root.accountNumber || root.accountNo || dataWrap.accountNumber || dataWrap.accountNo || '',
    64
  ).replace(/\s+/g, '');
  const rootVa = sanitizeOpsText(
    root.vaAccountNumber || root.qrAccount || root.virtualAccount
    || dataWrap.vaAccountNumber || dataWrap.qrAccount || dataWrap.virtualAccount || '',
    64
  ).replace(/\s+/g, '');

  return rawItems.map((rawItem) => {
    const item = rawItem && typeof rawItem === 'object' ? rawItem : {};
    const tingeeBillId = sanitizeOpsText(
      item.billId || item.referenceLabelCode || item.orderId || rootBillId || '',
      80
    );
    const tingeeTransactionId = sanitizeOpsText(
      item.transactionId || item.tingeeTransactionId || root.transactionId || root.tingeeTransactionId
      || dataWrap.transactionId || payloadWrap.transactionId || '',
      80
    );
    const bankStatementCode = sanitizeOpsText(
      item.code || item.transactionCode || item.bankRef || item.referenceCode || item.txRef
      || root.code || root.transactionCode || root.bankRef || root.referenceCode || root.txRef
      || dataWrap.code || dataWrap.transactionCode || dataWrap.bankRef
      || payloadWrap.code || payloadWrap.transactionCode || payloadWrap.bankRef || '',
      80
    );
    const txCode = bankStatementCode || tingeeTransactionId;
    const bankName = sanitizeOpsText(item.bank || item.bankName || rootBank || 'MBB', 24).toUpperCase();
    const accountNumber = sanitizeOpsText(item.accountNumber || item.accountNo || rootAcc || '', 64).replace(/\s+/g, '');
    const vaAccountNumber = sanitizeOpsText(
      item.vaAccountNumber || item.qrAccount || item.virtualAccount || rootVa || '',
      64
    ).replace(/\s+/g, '');
    const amount = Math.round(Number(
      item.amount ?? item.transferAmount ?? root.amount ?? root.transferAmount ?? dataWrap.amount ?? payloadWrap.amount ?? 0
    ) || 0);
    const content = sanitizeOpsText(
      item.content || item.description || item.memo
      || root.content || root.description || root.memo
      || dataWrap.content || dataWrap.description || payloadWrap.content || '',
      500
    );
    const txDate = normalizeIsoDate(
      item.transactionDate || item.txDate || root.transactionDate || root.txDate || dataWrap.transactionDate || payloadWrap.transactionDate,
      nowIso
    );
    const payerName = sanitizeOpsText(
      item.payerName || item.counterAccountName || root.payerName || root.counterAccountName || dataWrap.payerName || '',
      160
    );
    const fundAccountGroup = normalizeFundAccountGroup(
      item.accountGroup || item.fundAccountGroup || root.accountGroup || root.fundAccountGroup || 'COMPANY_BANK'
    );
    const paymentIntentId = sanitizeOpsText(item.paymentIntentId || root.paymentIntentId || dataWrap.paymentIntentId || '', 80);
    const explicitOrderCode = cleanOpsDocId(item.orderCode || root.orderCode || dataWrap.orderCode || '', 48).toUpperCase();
    const isTestData = Boolean(
      item.isTestData === true || item.isAcceptanceTest === true || root.isTestData === true || root.isAcceptanceTest === true
    );
    const itemDataEnv = item.dataEnv === 'live' ? 'live' : (item.dataEnv === 'pilot' ? 'pilot' : '');

    return {
      bankName,
      accountNumber,
      vaAccountNumber,
      tingeeBillId,
      tingeeTransactionId,
      bankStatementCode,
      txCode,
      amount,
      content,
      txDate,
      payerName,
      fundAccountGroup,
      paymentIntentId,
      explicitOrderCode,
      isTestData,
      itemDataEnv
    };
  });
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
    testQrPaidPoints: 0,
    testQrPaidOrdersCount: 0,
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
    const expMsNum = Number(intent.expiresAtMs);
    const isExpiredByMs = Number.isFinite(expMsNum) && expMsNum > 0 && nowMs > expMsNum;
    const isExpiredByIso = Boolean(intent.expiresAt && Date.parse(intent.expiresAt) < nowMs);
    if (intent.status === 'EXPIRED' || isExpiredByMs || isExpiredByIso) {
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
    if (!isDynamicQrMatch) {
      return { route: 'PTC', reasonCode: 'MANUAL_TRANSFER_TO_PTC', pendingReason: 'MANUAL_TRANSFER_RECONCILE', autoIssuePt: false };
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

  if (!intent) {
    return {
      route: 'PTC',
      reasonCode: 'MISSING_VERIFIED_QR_INTENT_TO_PTC',
      pendingReason: 'NO_ACTIVE_QR_INTENT',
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

  // Normalize flat or transactionInfos[] payload early so ping/challenge probes detect nested transactions accurately
  const extractedTxs = extractTingeeWebhookTransactions(body, nowIso);
  const firstTx = extractedTxs[0] || {};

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
    firstTx.txCode || firstTx.bankStatementCode || firstTx.tingeeTransactionId || Number(firstTx.amount || 0) > 0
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
  const rawTxCodeProbe = String(firstTx.txCode || '').trim();
  const rawAmtProbe = Number(firstTx.amount || 0);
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

  const loadedSysCfg = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => null);
  const sysCfg = loadedSysCfg && typeof loadedSysCfg === 'object' ? loadedSysCfg : {};
  const finCfg = sysCfg.financeLiveConfig && typeof sysCfg.financeLiveConfig === 'object' ? sysCfg.financeLiveConfig : {};
  const cfg = resolveTingeeEnvConfig(env, sysCfg, matchedTingeeEnv || 'uat');

  const ksCheck = assertFinanceWriteAllowed({
    ...finCfg,
    ...sysCfg,
    killSwitchFinanceWrite: sysCfg.killSwitchFinanceWrite === true || finCfg.killSwitchFinanceWrite === true
  });
  if (!ksCheck.ok) {
    return jsonResponse({ ok: false, code: '03', error: ksCheck.error, message: ksCheck.message }, ksCheck.status || 423, corsHeaders);
  }

  const cfgPrefixPt = sanitizeCounterPrefix(finCfg.voucherPrefixPt, 'PT');
  const tingeeAutoReceiptLiveEnabled = cfg.tingeeAutoReceiptLiveEnabled === true
    || sysCfg.tingeeAutoReceiptLiveEnabled === true
    || finCfg.tingeeAutoReceiptLiveEnabled === true;

  // Lazy-cached pre-loaded intents & staff directory shared across all items in `transactionInfos[]`
  let cachedIntentDocs = null;
  const loadIntentDocsOnce = async () => {
    if (cachedIntentDocs !== null) return cachedIntentDocs;
    const allEvtDocs = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, { pageSize: 200, maxPages: 2, maxDocs: 400 }, fetcher).catch(() => []);
    cachedIntentDocs = allEvtDocs.filter((it) => it?.data?.recordType === 'TINGEE_QR_INTENT');
    return cachedIntentDocs;
  };

  let staffByEmailMap = null;
  const loadStaffMapOnce = async () => {
    if (staffByEmailMap !== null) return staffByEmailMap;
    const staffDocsPre = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 200, maxPages: 1, maxDocs: 200 }, fetcher).catch(() => []);
    staffByEmailMap = new Map();
    for (const sRow of staffDocsPre) {
      const sd = sRow?.data || {};
      const sid = normalizeCanonicalStaffId(sd.staffId || sRow.id || '');
      if (!sid) continue;
      const primaryUid = String(sd.uid || (Array.isArray(sd.linkedUids) ? sd.linkedUids[0] : '') || '').trim();
      const ems = [sd.email, sd.workEmail, sd.loginEmail, ...(Array.isArray(sd.linkedEmails) ? sd.linkedEmails : [])]
        .map((x) => String(x || '').trim().toLowerCase())
        .filter(Boolean);
      for (const em of ems) {
        staffByEmailMap.set(em, { staffId: sid, uid: primaryUid, branch: sd.branch || '', branchCode: sd.branchCode || '', fullName: sd.fullName || sd.name || '' });
      }
    }
    return staffByEmailMap;
  };

  const processSingleTxItem = async (txItem) => {
    const preBillId = txItem.tingeeBillId;
    const preVaAcc = txItem.vaAccountNumber;
    const preContent = txItem.content;
    const preOrderCode = extractOrderCodeFromTingeeContent(preContent) || txItem.explicitOrderCode;
    const preAmount = txItem.amount;
    let matchedIntentDocId = '';
    let matchedIntentDataEnv = '';
    let matchedIntentIsAcceptanceTest = false;
    let matchedIntentAmount = 0;
    let matchedIntentQrAccount = '';

    const sharedCompanyVa = String(cfg?.companyAccount?.vaAccountNumber || '').replace(/\s+/g, '');
    if (preBillId || txItem.paymentIntentId || preVaAcc) {
      if (txItem.paymentIntentId) {
        matchedIntentDocId = cleanOpsDocId(`TINGEE_INTENT__${txItem.paymentIntentId}`, 120);
        const snapPre = await fsGetDoc(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, matchedIntentDocId, fetcher).catch(() => null);
        if (snapPre?.data) {
          if (snapPre.data.dataEnv) matchedIntentDataEnv = String(snapPre.data.dataEnv);
          if (isRecordTestData(snapPre.data)) matchedIntentIsAcceptanceTest = true;
          matchedIntentAmount = Math.round(Number(snapPre.data.amount) || 0);
          matchedIntentQrAccount = String(snapPre.data.qrAccount || '').replace(/\s+/g, '');
        }
      } else {
        const intents = await loadIntentDocsOnce();
        // Strict 3-branch intent resolution (DELETES weak orderCode+amount fallback that broke C02!):
        //   Branch 1: Exact structured billId from Tingee JSON
        //   Branch 2: Dedicated non-shared VA on PENDING_PAYMENT unexpired intent
        //   Branch 3: Shared VA (e.g. VQRQAORXB8695, NEVER raw STK 9991995119999) + PENDING_PAYMENT unexpired intent
        //             + exact orderCode + exact amount + exact word-boundary QRD/TBILL billId token in memo
        const found = (preBillId && intents.find((it) => String(it.data.billId || '').trim() === preBillId))
          || (preVaAcc && preVaAcc !== sharedCompanyVa && preVaAcc !== TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber
            && intents.find((it) => String(it.data.qrAccount || '').replace(/\s+/g, '') === preVaAcc && isTingeeIntentActiveAndUnexpired(it.data, nowMs)))
          || (preVaAcc && preVaAcc !== TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber && preOrderCode && preAmount > 0
            && intents.find((it) => {
              const d = it.data || {};
              const qrAcc = String(d.qrAccount || '').replace(/\s+/g, '');
              const bId = String(d.billId || '').trim();
              return isTingeeIntentActiveAndUnexpired(d, nowMs)
                && String(d.orderCode || '').trim().toUpperCase() === preOrderCode
                && Math.round(Number(d.amount) || 0) === preAmount
                && qrAcc && qrAcc === preVaAcc
                && hasExactIntentBillTokenInMemo(preContent, bId);
            }))
          || null;
        if (found?.id) {
          matchedIntentDocId = found.id;
          if (found.data?.dataEnv) matchedIntentDataEnv = String(found.data.dataEnv);
          if (isRecordTestData(found.data)) matchedIntentIsAcceptanceTest = true;
          matchedIntentAmount = Math.round(Number(found.data?.amount) || 0);
          matchedIntentQrAccount = String(found.data?.qrAccount || '').replace(/\s+/g, '');
        }
      }
    }

    const dataEnv = txItem.itemDataEnv === 'live'
      ? 'live'
      : (txItem.itemDataEnv === 'pilot'
        ? 'pilot'
        : (body.dataEnv === 'live'
          ? 'live'
          : (body.dataEnv === 'pilot'
            ? 'pilot'
            : (matchedIntentDataEnv === 'pilot'
              ? 'pilot'
              : (matchedTingeeEnv === 'live' ? 'live' : 'pilot')))));

    // Rule #6: Hard Live Safety Gate — NEVER auto-issue receipts on Live unless Founder explicitly turned ON
    // (or an explicit Pre-2027 small acceptance test QR intent <= 20.000đ is being live-verified).
    const allowPre2027AcceptanceTest = Boolean(
      nowMs < Date.parse('2027-01-01T00:00:00+07:00')
      && (matchedIntentIsAcceptanceTest || (matchedIntentDocId && matchedIntentAmount > 0 && matchedIntentAmount <= 20000))
    );
    if (dataEnv === 'live' && !tingeeAutoReceiptLiveEnabled && !allowPre2027AcceptanceTest) {
      return {
        httpStatus: 503,
        payload: {
          ok: false,
          code: '03',
          error: 'TINGEE_AUTO_RECEIPT_LIVE_OFF',
          dataEnv: 'live',
          tingeeAutoReceiptLiveEnabled: false,
          message: 'Tự động lập Phiếu thu Tingee trên Live đang TẮT mặc định chờ nghiệm thu thực tế.'
        }
      };
    }

    // Strict structured fields (ZERO billId inference from transfer content!)
    const bankName = txItem.bankName;
    const accountNumber = txItem.accountNumber;
    const vaAccountNumber = txItem.vaAccountNumber;
    const tingeeBillId = preBillId;
    const tingeeTransactionId = txItem.tingeeTransactionId;
    const bankStatementCode = txItem.bankStatementCode;
    const txCode = txItem.txCode;
    const amount = txItem.amount;
    const content = txItem.content;
    const txDate = txItem.txDate;
    const payerName = txItem.payerName;
    const fundAccountGroup = txItem.fundAccountGroup;

    const lockKey = buildTingeeEventLockKey(bankName, vaAccountNumber || accountNumber, txCode);
    if (!lockKey) {
      return {
        httpStatus: 400,
        payload: { ok: false, code: '01', error: 'MISSING_ACCOUNT_OR_TX_CODE', message: 'Thiếu số tài khoản hoặc transactionCode.' }
      };
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return {
        httpStatus: 400,
        payload: { ok: false, code: '01', error: 'INVALID_AMOUNT', message: 'Số tiền giao dịch phải > 0.' }
      };
    }

    const bankTxDocId = cleanOpsDocId(`tx_${dataEnv}_${txCode}`, 96);
    const canonicalTxRef = normalizeReconcileTxRef(bankStatementCode || txCode);
    const canonicalTxLockId = buildCanonicalTxLockId(fundAccountGroup || 'COMPANY_BANK', canonicalTxRef, dataEnv);
    const isCompanyAcc = isOfficialCompanyAccountOrVa(accountNumber, vaAccountNumber, cfg, sysCfg)
      || Boolean(matchedIntentQrAccount && vaAccountNumber && vaAccountNumber === matchedIntentQrAccount);
    const staffMap = await loadStaffMapOnce();

    const txResult = await runFirestoreTransaction(env, saToken, async (rawTx) => {
      const tx = createCoalescingTxProxy(rawTx, env);

      const lockDocName = fsDocName(env, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, lockKey);
      const bankTxDocName = fsDocName(env, OPS_COLLECTIONS.BANK_TRANSACTIONS, bankTxDocId);
      const canonicalLockDocName = canonicalTxLockId
        ? fsDocName(env, RECONCILE_2027_LOCK_COLLECTION, canonicalTxLockId)
        : '';
      const preReads = [lockDocName, bankTxDocName];
      if (canonicalLockDocName) preReads.push(canonicalLockDocName);
      const intentDocName = matchedIntentDocId ? fsDocName(env, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, matchedIntentDocId) : '';
      if (intentDocName) preReads.push(intentDocName);

      const snap1 = await tx.batchGet(preReads);

      // 1) Atomic Idempotency Lock (QR Event + BankTx + Shared CanonicalTxLockId anti-Dual-PT!) -> code '02' Duplicate
      const existingLock = snap1.get(lockDocName);
      if (existingLock?.exists && existingLock.data) {
        tx.flush();
        return {
          code: '02',
          message: 'Duplicate',
          idempotent: true,
          lockKey,
          canonicalTxLockId,
          routingOutcome: existingLock.data.routingOutcome || 'IDEMPOTENT_REPLAY',
          voucherNo: existingLock.data.voucherNo || '',
          voucherType: existingLock.data.voucherType || '',
          tingeeBillId: existingLock.data.tingeeBillId || existingLock.data.billId || tingeeBillId,
          tingeeTransactionId: existingLock.data.tingeeTransactionId || tingeeTransactionId,
          bankStatementCode: existingLock.data.bankStatementCode || existingLock.data.txCode || bankStatementCode,
          isTestData: isRecordTestData(existingLock.data),
          qrPointAwarded: false,
          testQrPointAwarded: false
        };
      }
      const existingCanonicalLock = canonicalLockDocName ? snap1.get(canonicalLockDocName) : null;
      const existingCanonType = String(existingCanonicalLock?.data?.voucherType || '').trim().toUpperCase();
      const existingCanonVoucherNo = String(
        existingCanonicalLock?.data?.voucherNo
        || existingCanonicalLock?.data?.ptcVoucherNo
        || ''
      ).trim().toUpperCase();
      const isBlockingCanonicalLock = Boolean(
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
          || existingCanonicalLock.data.booking2026Classification === 'PURE_2026'
        )
      );
      if (isBlockingCanonicalLock) {
        tx.flush();
        const canonicalOutcome = existingCanonType === 'BOOKING_2026' || existingCanonicalLock.data.isPureBooking2026 === true
          ? 'CANONICAL_LOCK_BOOKING_2026_SKIPPED'
          : (existingCanonType === 'PTC' || existingCanonType === 'PENDING_RECEIPT' || existingCanonVoucherNo.startsWith('PTC')
            ? 'CANONICAL_LOCK_EXISTING_PTC_SKIPPED'
            : 'CANONICAL_LOCK_DUPLICATE_SKIPPED');
        return {
          code: '02',
          message: 'Duplicate',
          idempotent: true,
          lockKey,
          canonicalTxLockId,
          routingOutcome: canonicalOutcome,
          voucherNo: existingCanonicalLock.data.voucherNo || existingCanonicalLock.data.ptcVoucherNo || '',
          voucherType: existingCanonType || VOUCHER_TYPES.RECEIPT,
          tingeeBillId: existingCanonicalLock.data.tingeeBillId || tingeeBillId,
          tingeeTransactionId: existingCanonicalLock.data.tingeeTransactionId || tingeeTransactionId,
          bankStatementCode: existingCanonicalLock.data.bankStatementCode || bankStatementCode,
          isTestData: isRecordTestData(existingCanonicalLock.data),
          qrPointAwarded: false,
          testQrPointAwarded: false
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
          canonicalTxLockId,
          routingOutcome: 'DUPLICATE_BANK_TX_SKIPPED',
          voucherNo: existingBankTx.data.linkedVoucherNo || '',
          tingeeBillId: existingBankTx.data.tingeeBillId || existingBankTx.data.qrRef || tingeeBillId,
          tingeeTransactionId: existingBankTx.data.tingeeTransactionId || tingeeTransactionId,
          bankStatementCode: existingBankTx.data.bankStatementCode || existingBankTx.data.bankRef || bankStatementCode,
          isTestData: isRecordTestData(existingBankTx.data),
          qrPointAwarded: false,
          testQrPointAwarded: false
        };
      }

      const intent = intentDocName ? (snap1.get(intentDocName)?.data || null) : null;
      const targetOrderCode = String(
        intent?.orderCode
        || extractOrderCodeFromTingeeContent(content)
        || txItem.explicitOrderCode
      ).trim().toUpperCase();

      const branchEval = evaluateTingeeDynamicQr3Branches({
        intent,
        tingeeBillId,
        paymentIntentId: txItem.paymentIntentId,
        vaAccountNumber,
        sharedCompanyVa,
        orderCode: targetOrderCode,
        amount,
        content,
        nowMs
      });
      const effectiveBillId = branchEval.effectiveBillId;

      let order = null;
      if (targetOrderCode) {
        const ordSnapMap = await tx.batchGet([fsDocName(env, OPS_COLLECTIONS.ORDERS, targetOrderCode)]);
        const ordSnap = ordSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, targetOrderCode));
        if (ordSnap?.exists && ordSnap.data) {
          order = { ...ordSnap.data, orderCode: ordSnap.data.orderCode || targetOrderCode };
        }
      }

      // Propagate explicit isTestData flag (M05 — NEVER inferred from date alone; only from explicit test/acceptance markers!)
      const isTestData = Boolean(
        txItem.isTestData === true
        || matchedIntentIsAcceptanceTest === true
        || allowPre2027AcceptanceTest === true
        || isRecordTestData(intent)
        || isRecordTestData(order)
      );

      // Strict 3-branch isDynamicQrMatch: preserves overpayment routing when structured billId+VA hits an already-paid order,
      // while NEVER allowing manual transfers (or unverified bills without active intent) to auto-issue PT or +1 QR point!
      const isDynamicQrMatch = Boolean(branchEval.isDynamicQrMatch || (!intent && vaAccountNumber && tingeeBillId));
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
          isTestData,
          isAcceptanceTest: isTestData,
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
          bankRef: bankStatementCode || txCode,
          bankStatementCode,
          tingeeTransactionId,
          tingeeBillId: effectiveBillId,
          qrRef: effectiveBillId,
          isVerifiedDynamicQr: isDynamicQrMatch,
          paymentChannel: isDynamicQrMatch ? 'qr_tingee' : 'bank_transfer_normal',
          paymentChannelLabel: isDynamicQrMatch ? 'QR Tingee' : 'Chuyển khoản thường',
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
          isTestData,
          isAcceptanceTest: isTestData,
          direction: BANK_TX_DIRECTIONS.IN,
          amount,
          allocatedAmount: 0,
          remainingAmount: amount,
          status: 'pending_ptc',
          accountGroup: fundAccountGroup,
          fundAccountGroup,
          bankAccount: vaAccountNumber || accountNumber,
          txRef: bankStatementCode || txCode,
          bankRef: bankStatementCode || txCode,
          bankStatementCode,
          tingeeTransactionId,
          tingeeBillId: effectiveBillId,
          qrRef: effectiveBillId,
          isVerifiedDynamicQr: isDynamicQrMatch,
          paymentChannel: isDynamicQrMatch ? 'qr_tingee' : 'bank_transfer_normal',
          paymentChannelLabel: isDynamicQrMatch ? 'QR Tingee' : 'Chuyển khoản thường',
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
          canonicalTxLockId,
          recordType: 'TINGEE_WEBHOOK_EVENT',
          provider: 'TINGEE',
          dataEnv,
          tingeeEnv: matchedTingeeEnv || 'uat',
          isTestData,
          isAcceptanceTest: isTestData,
          bankName,
          accountNumber,
          vaAccountNumber,
          txCode,
          bankStatementCode,
          tingeeTransactionId,
          tingeeBillId: effectiveBillId,
          billId: effectiveBillId,
          orderCode: order ? order.orderCode : targetOrderCode,
          amount,
          txDate,
          voucherNo: ptcNo,
          voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
          routingOutcome: classification.reasonCode,
          autoIssuedPt: false,
          qrPointAwarded: false,
          testQrPointAwarded: false,
          createdAt: nowIso
        });

        if (canonicalTxLockId) {
          tx.set(RECONCILE_2027_LOCK_COLLECTION, canonicalTxLockId, {
            lockId: canonicalTxLockId,
            canonicalTxLockId,
            dataEnv,
            source: 'tingee_webhook',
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
            tingeeLockKey: lockKey,
            tingeeBillId: effectiveBillId,
            tingeeTransactionId,
            orderCode: order ? order.orderCode : targetOrderCode,
            statementVerified: false,
            writebackState: 'COMMITTED_WEBHOOK',
            isTestData,
            createdBy: SYSTEM_TINGEE_ACTOR.email,
            createdAt: nowIso,
            updatedAt: nowIso
          });
        }

        appendOpsAuditInTx(tx, {
          actor: SYSTEM_TINGEE_ACTOR,
          action: 'tingee_webhook_to_ptc',
          entityType: 'qr_webhook_event',
          entityId: lockKey,
          dataEnv,
          detail: {
            reasonCode: classification.reasonCode,
            orderCode: targetOrderCode,
            ptcNo,
            amount,
            txCode,
            tingeeBillId: effectiveBillId,
            tingeeTransactionId,
            bankStatementCode,
            isTestData
          }
        });

        tx.flush();
        return {
          code: '00',
          message: 'Success',
          idempotent: false,
          lockKey,
          canonicalTxLockId,
          matchedQrBranch: branchEval.matchedBranch,
          isDynamicQrMatch,
          routingOutcome: classification.reasonCode,
          voucherNo: ptcNo,
          voucherType: EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT,
          tingeeBillId: effectiveBillId,
          tingeeTransactionId,
          bankStatementCode,
          isTestData,
          autoIssuedPt: false,
          qrPointAwarded: false,
          testQrPointAwarded: false,
          sheetSyncRowPayload: {
            txDate,
            orderCode: order ? order.orderCode : targetOrderCode,
            txCode,
            bankStatementCode,
            tingeeBillId: effectiveBillId,
            billId: effectiveBillId,
            paymentChannelLabel: isDynamicQrMatch ? 'QR Tingee' : 'Chuyển khoản thường',
            amount,
            voucherNo: ptcNo,
            statusLabel: `PTC Chờ đối soát (${classification.reasonCode})`,
            qrPointAwarded: false,
            isTestData,
            salesLabel: sanitizeOpsText(order?.salesName || order?.salesEmail || '', 80),
            branchLabel: formatBranchDisplayLabel(order?.branchCode || order?.branch || '') || String(order?.branch || ''),
            bankAccount: vaAccountNumber || accountNumber,
            content,
            syncedAt: nowIso
          }
        };
      }

      // Route B: Exact Match -> Auto-issue PT + update Web & Sheet sync + +1 QR Sales Point ONLY when 100% paid via verified dynamic QR
      const idxNames = collectOrderIndexDocNames(env, order);
      const rootOrderCode = normalizeRootOrderCode(order.orderCode, order.rootOrderCode);
      const qrDedupKey = buildSalesPointDedupKey('QR_PAID', rootOrderCode);
      const salesEmailLower = String(order.salesEmail || order.createdBy || '').trim().toLowerCase();
      const matchedStaff = salesEmailLower ? staffMap.get(salesEmailLower) : null;
      const canonicalOrderStaffId = normalizeCanonicalStaffId(order.salesStaffId || order.staffId || matchedStaff?.staffId || '');
      const staffId = canonicalOrderStaffId
        || (salesEmailLower ? cleanOpsDocId(`SALES_${salesEmailLower.split('@')[0].toUpperCase()}`, 24) : '');
      const resolvedBranchCode = formatCanonicalBranchCode(order.branchCode || order.branch || matchedStaff?.branchCode || matchedStaff?.branch || '');
      const resolvedBranchLabel = formatBranchDisplayLabel(resolvedBranchCode) || String(order.branch || matchedStaff?.branch || '');

      const extraReads = [...idxNames];
      if (qrDedupKey) extraReads.push(fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey));
      if (staffId) extraReads.push(fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_SUMMARY, staffId));
      const directOwnerUid = String(order.salesUid || order.ownerUid || matchedStaff?.uid || '').trim();
      const staffProfileFallbackDocName = (!directOwnerUid && canonicalOrderStaffId)
        ? fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, canonicalOrderStaffId)
        : '';
      if (staffProfileFallbackDocName) extraReads.push(staffProfileFallbackDocName);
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
      const nextNormalBankTotal = Math.max(0, actualReceivedAfter - nextDynamicQrTotal);
      const allReceiptsViaDynamicQr = Boolean(
        actualReceivedAfter > 0
        && nextDynamicQrTotal >= actualReceivedAfter
        && order.hasManualNonQrReceipt !== true
        && order.qrPointBlockedByReversal !== true
      );

      // Thẻ 32 M08 [8.2] A + M05:
      // Award +1 QR point ONLY when:
      //   1. remainingReceivableAfter === 0 (100% paid in full)
      //   2. allReceiptsViaDynamicQr === true (0 manual transfer mixed in)
      //   3. Verified system QR intent evidence: tingeeBillId matches system-created TINGEE_QR_INTENT + valid bankStatementCode
      //   4. Max 1 point per root order (dedupKey QR_PAID__<rootOrderCode>)
      const hasVerifiedIntentBillMatch = Boolean(
        intent
        && intent.recordType === 'TINGEE_QR_INTENT'
        && effectiveBillId
        && (!intent.billId || String(intent.billId).trim() === effectiveBillId)
        && (!tingeeBillId || !intent.billId || String(intent.billId).trim() === tingeeBillId)
      );
      const hasValidBankStatementCode = Boolean(bankStatementCode);
      const hasVerifiedQrEvidence = Boolean(hasVerifiedIntentBillMatch && hasValidBankStatementCode);
      const isFullyPaidByDynamicQr = Boolean(
        netPayable > 0
        && netCustomerReceivedAfter >= netPayable
        && remainingReceivableAfter === 0
        && allReceiptsViaDynamicQr
      );
      const eligibleForQrPoint = Boolean(
        amount > 0
        && isFullyPaidByDynamicQr
        && hasVerifiedQrEvidence
        && order.qrPointBlockedByReversal !== true
        && order.status !== OPS_ITEM_STATUSES.CANCELLED
        && order.isDeleted !== true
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
        isTestData,
        isAcceptanceTest: isTestData,
        direction: BANK_TX_DIRECTIONS.IN,
        amount,
        status: ALLOCATION_STATUSES.ACTIVE,
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        bankAccount: vaAccountNumber || accountNumber,
        txRef: bankStatementCode || txCode,
        bankRef: bankStatementCode || txCode,
        bankStatementCode,
        tingeeTransactionId,
        tingeeBillId: effectiveBillId,
        qrRef: effectiveBillId,
        isVerifiedDynamicQr: true,
        paymentChannel: 'qr_tingee',
        paymentChannelLabel: 'QR Tingee',
        txDate,
        sourceType: 'tingee_webhook',
        sourceTag: 'TINGEE_QR_AUTO_RECEIPT',
        note: `Tự động lập Phiếu thu A4 từ Tingee VietQR (${effectiveBillId || txCode})`,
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
        isTestData,
        isAcceptanceTest: isTestData,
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
        canonicalTxLockId,
        statementVerified: false,
        bankAccount: vaAccountNumber || accountNumber,
        bankRef: bankStatementCode || txCode,
        bankStatementCode,
        tingeeTransactionId,
        tingeeBillId: effectiveBillId,
        qrRef: effectiveBillId,
        isVerifiedDynamicQr: true,
        paymentChannel: 'qr_tingee',
        paymentChannelLabel: 'QR Tingee',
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
        reason: `Thu tiền đơn hàng ${order.orderCode} qua Tingee VietQR động (${effectiveBillId || txCode})`,
        paymentMethod: 'bank_transfer',
        voucherDate: txDate,
        txDate,
        statementDate: txDate,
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
        isTestData,
        isAcceptanceTest: isTestData,
        direction: BANK_TX_DIRECTIONS.IN,
        amount,
        allocatedAmount: amount,
        remainingAmount: 0,
        status: 'allocated',
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        bankAccount: vaAccountNumber || accountNumber,
        txRef: bankStatementCode || txCode,
        bankRef: bankStatementCode || txCode,
        bankStatementCode,
        tingeeTransactionId,
        tingeeBillId: effectiveBillId,
        qrRef: effectiveBillId,
        isVerifiedDynamicQr: true,
        paymentChannel: 'qr_tingee',
        paymentChannelLabel: 'QR Tingee',
        txDate,
        statementDate: txDate,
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

      // Parallel +1 QR Sales Point (M08 [8.2] A + M05: strictly separates qrPaidPoints [real] vs testQrPaidPoints [TEST])
      let qrPointAwardedRaw = false;
      let alreadyHasQrPoint = false;
      if (qrDedupKey) {
        const existingQrLedger = extraSnaps.get(fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey));
        alreadyHasQrPoint = Boolean(existingQrLedger?.exists);
        if (eligibleForQrPoint && staffId && !alreadyHasQrPoint) {
          const prevSumSnap = extraSnaps.get(fsDocName(env, OPS_COLLECTIONS.SALES_POINTS_SUMMARY, staffId));
          const prevSum = prevSumSnap?.exists && prevSumSnap.data
            ? prevSumSnap.data
            : buildEmptySalesPointsSummary(staffId, salesEmailLower, order.salesName || matchedStaff?.fullName || '', nowIso);
          const pts = SALES_POINTS_RULES.QR_AUTO_PAID;
          const curAvail = Math.max(0, Number(prevSum.availablePoints) || 0);
          const curDebt = Math.max(0, Number(prevSum.pendingReversalDebt) || 0);
          const debtOffset = isTestData ? 0 : Math.min(pts, curDebt);
          const netAdded = isTestData ? 0 : (pts - debtOffset);

          tx.set(OPS_COLLECTIONS.SALES_POINTS_LEDGER, qrDedupKey, {
            entryId: qrDedupKey,
            dedupKey: qrDedupKey,
            dataEnv,
            provider: 'TINGEE',
            isTestData,
            isAcceptanceTest: isTestData,
            type: 'CREDIT',
            eventType: 'QR_PAID',
            staffId,
            salesEmail: String(salesEmailLower || prevSum.salesEmail || '').trim().toLowerCase(),
            salesName: sanitizeOpsText(order.salesName || matchedStaff?.fullName || prevSum.salesName || staffId, 120),
            branch: resolvedBranchLabel || String(order.branch || ''),
            branchCode: resolvedBranchCode || '',
            orderCode: order.orderCode,
            rootOrderCode,
            periodKey: txDate.slice(0, 7),
            pointsDelta: pts,
            debtOffset,
            netAvailableDelta: netAdded,
            amountVndEquivalent: isTestData ? 0 : pts * SALES_POINTS_RULES.POINT_VALUE_VND,
            paidViaQr: true,
            allReceiptsViaDynamicQr,
            voucherNo: ptNo,
            bankRef: bankStatementCode || txCode,
            bankStatementCode,
            tingeeTransactionId,
            tingeeBillId: effectiveBillId,
            qrRef: effectiveBillId,
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            actorEmail: SYSTEM_TINGEE_ACTOR.email,
            note: isTestData
              ? `[TEST] Ghi nhận +1 điểm QR thử nghiệm cho đơn gốc ${rootOrderCode} (tách riêng testQrPaidPoints, không cộng số thật)`
              : `Cộng +1 điểm QR cho đơn gốc ${rootOrderCode} (thu đủ 100% bằng QR động Tingee · tối đa 1 điểm/đơn)`,
            createdAt: nowIso
          });

          tx.set(OPS_COLLECTIONS.SALES_POINTS_SUMMARY, staffId, {
            ...prevSum,
            staffId,
            salesEmail: String(salesEmailLower || prevSum.salesEmail || '').trim().toLowerCase(),
            salesName: sanitizeOpsText(order.salesName || matchedStaff?.fullName || prevSum.salesName || staffId, 120),
            branch: resolvedBranchLabel || prevSum.branch || '',
            branchCode: resolvedBranchCode || prevSum.branchCode || '',
            availablePoints: isTestData ? curAvail : (curAvail + netAdded),
            pendingReversalDebt: isTestData ? curDebt : (curDebt - debtOffset),
            lifetimeEarnedPoints: Math.max(0, Number(prevSum.lifetimeEarnedPoints) || 0) + (isTestData ? 0 : pts),
            qrPaidPoints: Math.max(0, Number(prevSum.qrPaidPoints) || 0) + (isTestData ? 0 : pts),
            qrPaidOrdersCount: Math.max(0, Number(prevSum.qrPaidOrdersCount) || 0) + (isTestData ? 0 : 1),
            testQrPaidPoints: Math.max(0, Number(prevSum.testQrPaidPoints) || 0) + (isTestData ? pts : 0),
            testQrPaidOrdersCount: Math.max(0, Number(prevSum.testQrPaidOrdersCount) || 0) + (isTestData ? 1 : 0),
            expenseGroup: SALES_POINTS_RULES.ACCOUNTING_EXPENSE_GROUP,
            deductedFromCommission: false,
            updatedAt: nowIso
          });
          qrPointAwardedRaw = true;
        }
      }

      const realQrPointAwarded = Boolean(qrPointAwardedRaw && !isTestData);
      const testQrPointAwarded = Boolean(qrPointAwardedRaw && isTestData);

      const prevMask = Math.max(0, Math.min(63, Math.floor(Number(order.confirmedAccountMask ?? order.accountMask) || 0)));
      const nextOrder = {
        ...order,
        ...(isTestData ? { isTestData: true } : {}),
        actualReceived: actualReceivedAfter,
        netCustomerReceived: netCustomerReceivedAfter,
        remainingReceivable: remainingReceivableAfter,
        dynamicQrReceivedTotal: nextDynamicQrTotal,
        normalBankReceivedTotal: nextNormalBankTotal,
        qrTxCount: Math.max(0, Math.floor(Number(order.qrTxCount) || 0)) + 1,
        hasQrPayment: true,
        hasNormalTransferPayment: nextNormalBankTotal > 0,
        paymentMethodTag: nextNormalBankTotal > 0 ? 'mixed_qr_and_transfer' : 'qr_tingee',
        paymentMethodLabel: nextNormalBankTotal > 0 ? 'QR + CK thường' : 'QR Tingee',
        allReceiptsViaDynamicQr,
        paidViaQr: isFullyPaidByDynamicQr || nextDynamicQrTotal > 0,
        qrPointAwarded: Boolean(order.qrPointAwarded === true || (!isTestData && (alreadyHasQrPoint || realQrPointAwarded))),
        testQrPointAwarded: Boolean(order.testQrPointAwarded === true || (isTestData && (alreadyHasQrPoint || testQrPointAwarded))),
        confirmedAccountMask: prevMask | ACCOUNT_GROUP_BITS.COMPANY_ACCOUNT,
        lastQrBankRef: bankStatementCode || txCode,
        lastBankStatementCode: bankStatementCode,
        lastTingeeTransactionId: tingeeTransactionId,
        lastTingeeBillId: effectiveBillId,
        lastQrRef: effectiveBillId || txCode,
        sheetSyncPending: true,
        lastReceiptSyncedAt: nowIso,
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
      await syncOrderAndIndexInTx(tx, env, nextOrder);

      if (intent && matchedIntentDocId) {
        tx.set(OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, matchedIntentDocId, {
          ...intent,
          status: 'PAID',
          paidAmount: amount,
          paidTxCode: txCode,
          bankStatementCode,
          tingeeTransactionId,
          tingeeBillId: effectiveBillId,
          paidVoucherNo: ptNo,
          paidAt: nowIso,
          updatedAt: nowIso
        });
      }

      tx.set(OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, lockKey, {
        lockKey,
        canonicalTxLockId,
        matchedQrBranch: branchEval.matchedBranch,
        recordType: 'TINGEE_WEBHOOK_EVENT',
        provider: 'TINGEE',
        dataEnv,
        tingeeEnv: matchedTingeeEnv || 'uat',
        isTestData,
        isAcceptanceTest: isTestData,
        bankName,
        accountNumber,
        vaAccountNumber,
        txCode,
        bankStatementCode,
        tingeeTransactionId,
        tingeeBillId: effectiveBillId,
        billId: effectiveBillId,
        orderCode: order.orderCode,
        rootOrderCode,
        amount,
        txDate,
        voucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        routingOutcome: 'AUTO_ISSUED_PT',
        autoIssuedPt: true,
        remainingReceivableAfter,
        allReceiptsViaDynamicQr,
        hasVerifiedQrEvidence,
        qrPointAwarded: realQrPointAwarded,
        testQrPointAwarded,
        qrPointDedupKey: qrDedupKey,
        createdAt: nowIso
      });

      if (canonicalTxLockId) {
        tx.set(RECONCILE_2027_LOCK_COLLECTION, canonicalTxLockId, {
          lockId: canonicalTxLockId,
          canonicalTxLockId,
          dataEnv,
          source: 'tingee_webhook',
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
          tingeeLockKey: lockKey,
          tingeeBillId: effectiveBillId,
          tingeeTransactionId,
          orderCode: order.orderCode,
          statementVerified: false,
          writebackState: 'COMMITTED_WEBHOOK',
          isTestData,
          createdBy: SYSTEM_TINGEE_ACTOR.email,
          createdAt: nowIso,
          updatedAt: nowIso
        });
      }

      const fallbackStaffDoc = staffProfileFallbackDocName ? (extraSnaps.get(staffProfileFallbackDocName)?.data || null) : null;
      const fallbackStaffUid = String(
        fallbackStaffDoc?.uid
        || (Array.isArray(fallbackStaffDoc?.linkedUids) ? fallbackStaffDoc.linkedUids[0] : '')
        || ''
      ).trim();
      const fallbackStaffEmail = String(
        fallbackStaffDoc?.email
        || (Array.isArray(fallbackStaffDoc?.linkedEmails) ? fallbackStaffDoc.linkedEmails[0] : '')
        || ''
      ).trim().toLowerCase();
      const ownerUid = directOwnerUid || fallbackStaffUid;
      const resolvedOwnerEmail = salesEmailLower || fallbackStaffEmail;
      const resolvedOwnerStaffId = canonicalOrderStaffId || normalizeCanonicalStaffId(fallbackStaffDoc?.staffId || '') || staffId;
      const resolvedBranchCodeFinal = resolvedBranchCode
        || formatCanonicalBranchCode(fallbackStaffDoc?.branchCode || fallbackStaffDoc?.branch || '');
      const pushNotifDoc = buildTingeePushNotificationDoc({
        dataEnv,
        ptNo,
        orderCode: order.orderCode,
        ownerUid,
        ownerEmail: resolvedOwnerEmail,
        ownerStaffId: resolvedOwnerStaffId,
        branchCode: resolvedBranchCodeFinal,
        amountReceived: amount,
        remainingReceivable: remainingReceivableAfter,
        paidFull: remainingReceivableAfter === 0 && amount > 0,
        receiptSource: 'qr',
        source: 'tingee_webhook',
        txCode,
        nowIso
      });
      tx.set(OPS_COLLECTIONS.NOTIFICATIONS, pushNotifDoc.notificationId, pushNotifDoc);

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
          qrPointAwarded: realQrPointAwarded,
          testQrPointAwarded,
          isTestData,
          txCode,
          tingeeBillId: effectiveBillId,
          tingeeTransactionId,
          bankStatementCode,
          pushNotificationId: pushNotifDoc.notificationId
        }
      });

      tx.flush();
      return {
        code: '00',
        message: 'Success',
        idempotent: false,
        lockKey,
        canonicalTxLockId,
        matchedQrBranch: branchEval.matchedBranch,
        isDynamicQrMatch,
        routingOutcome: 'AUTO_ISSUED_PT',
        voucherNo: ptNo,
        voucherType: VOUCHER_TYPES.RECEIPT,
        tingeeBillId: effectiveBillId,
        tingeeTransactionId,
        bankStatementCode,
        isTestData,
        autoIssuedPt: true,
        actualReceivedAfter,
        remainingReceivableAfter,
        allReceiptsViaDynamicQr,
        hasVerifiedQrEvidence,
        qrPointAwarded: realQrPointAwarded,
        testQrPointAwarded,
        qrPointDedupKey: qrPointAwardedRaw ? qrDedupKey : '',
        pushNotificationId: pushNotifDoc.notificationId,
        pushPayload: {
          dataEnv,
          ptNo,
          orderCode: order.orderCode,
          order,
          ownerUid,
          ownerEmail: resolvedOwnerEmail,
          ownerStaffId: resolvedOwnerStaffId,
          branchCode: resolvedBranchCodeFinal,
          matchedStaff: matchedStaff || fallbackStaffDoc || null,
          amountReceived: amount,
          remainingReceivable: remainingReceivableAfter,
          paidFull: remainingReceivableAfter === 0 && amount > 0,
          receiptSource: 'qr',
          source: 'tingee_webhook',
          txCode,
          writeBellDoc: false
        },
        sheetSyncRowPayload: {
          txDate,
          orderCode: order.orderCode,
          txCode,
          bankStatementCode,
          tingeeBillId: effectiveBillId,
          billId: effectiveBillId,
          paymentChannelLabel: 'QR Tingee',
          amount,
          voucherNo: ptNo,
          statusLabel: 'PT Tự lập (Khớp QR Tingee)',
          qrPointAwarded: realQrPointAwarded,
          isTestData,
          salesLabel: sanitizeOpsText(order.salesName || matchedStaff?.fullName || salesEmailLower || staffId, 80),
          branchLabel: resolvedBranchLabel || String(order.branch || ''),
          bankAccount: vaAccountNumber || accountNumber,
          content,
          syncedAt: nowIso
        }
      };
    }, { fetcher });

    // Direct 2-way Google Sheet Đối soát writeback (strictly skipped on duplicate code '02' replays!)
    let sheetSync = { ok: false, skipped: true };
    if (txResult && txResult.idempotent !== true && txResult.sheetSyncRowPayload) {
      sheetSync = await syncTingeeTxToReconcileSheet(env, sysCfg, txResult.sheetSyncRowPayload, fetcher).catch((e) => ({
        ok: false,
        error: e?.message || 'SHEET_SYNC_EXCEPTION'
      }));
      if (txResult.lockKey) {
        await fsPatchDoc(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, txResult.lockKey, {
          sheetSyncStatus: sheetSync.ok ? 'SYNCED' : 'FAILED',
          sheetSyncRange: sheetSync.updatedRange || '',
          sheetSyncError: sheetSync.ok ? '' : String(sheetSync.error || ''),
          sheetSyncedAt: nowIso
        }, ['sheetSyncStatus', 'sheetSyncRange', 'sheetSyncError', 'sheetSyncedAt'], fetcher).catch(() => {});
      }
      if (txResult.voucherNo && sheetSync.ok) {
        await fsPatchDoc(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, txResult.voucherNo, {
          sheetSyncPending: false,
          sheetSyncStatus: 'SYNCED',
          sheetSyncRange: sheetSync.updatedRange || '',
          sheetSyncedAt: nowIso
        }, ['sheetSyncPending', 'sheetSyncStatus', 'sheetSyncRange', 'sheetSyncedAt'], fetcher).catch(() => {});
      }
    }

    // Web Push + Notif Stamp strictly AFTER PT commit (never on PTC / duplicate code '02' / invalid HMAC).
    // Fail-Closed via context.waitUntil so push errors or missing VAPID NEVER break HTTP 200 to Tingee!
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

    const { sheetSyncRowPayload: _omitPayload, pushPayload: _omitPushPayload, ...publicResult } = txResult || {};
    return {
      httpStatus: 200,
      payload: { ok: true, dataEnv, ...publicResult, sheetSync, webPush: webPushStatus }
    };
  };

  try {
    if (extractedTxs.length <= 1) {
      const single = await processSingleTxItem(firstTx);
      return jsonResponse(single.payload, single.httpStatus, corsHeaders);
    }

    const results = [];
    for (const item of extractedTxs) {
      const one = await processSingleTxItem(item);
      if (one.httpStatus !== 200 && results.length === 0) {
        return jsonResponse(one.payload, one.httpStatus, corsHeaders);
      }
      results.push({ httpStatus: one.httpStatus, ...one.payload });
    }
    const primary = results[0] || {};
    return jsonResponse(
      {
        ...primary,
        ok: true,
        processedCount: results.length,
        results
      },
      200,
      corsHeaders
    );
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, code: '99', error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
