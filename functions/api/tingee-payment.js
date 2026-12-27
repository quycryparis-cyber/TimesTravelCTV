/**
 * Times Travel CTV v6.8.39 — Tingee Dynamic VietQR & Pay by Bank API
 * File: functions/api/tingee-payment.js
 *
 * Enforces Chị Linh's 6 Locked Rules (Tin 1 – Gửi IT):
 *   - Rule #1: Official MB account 9991995119999 — CÔNG TY TNHH TIMES TRAVEL VIỆT NAM (COMPANY_BANK only).
 *   - Rule #2 & #4: ONLY Sales / Internal Staff can create/cancel/replace QR. CTV receives HTTP 403 TINGEE_QR_CTV_FORBIDDEN.
 *   - Rule #3: Amount strictly > 0 and <= remainingReceivableVnd (when order-bound) or <= quoteTotal (when pre-order quote).
 *              Changing amount cancels/replaces old unpaid QR (`delete-dynamic-qr` + status REPLACED) without modifying order totalReceivable.
 *   - Rule #4: Every QR binds to an exact internal orderCode (or quoteCode BG000xxx without creating duplicate orders).
 *              Supports CTV price QR after Sales converts CTV request into an order.
 *   - Rule #6: Separate UAT vs Live credentials, returns Webhook URL + 6-point UAT Acceptance Checklist.
 *   - Zero new Firestore collections: stores QR intents in already-locked `ops_qr_webhook_events` (`TINGEE_INTENT__<id>`).
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_ITEM_STATUSES,
  cleanOpsDocId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  getSaToken,
  resolveOpsActor,
  fsGetDoc,
  fsPatchDoc,
  listCollectionBounded,
  loadOpsSystemConfig
} from '../_lib/opsFirestore.js';
import {
  TINGEE_OFFICIAL_COMPANY_ACCOUNT,
  TINGEE_DEFAULT_EXPIRE_MINUTES,
  formatTingeeStatusLabel,
  resolveTingeeEnvConfig,
  tingeeGenerateDynamicQr,
  tingeeGetDynamicQrStatus,
  tingeeDeleteDynamicQr,
  tingeeGetPagingTransactions,
  verifyTingeeDeeplinkRedirectSignature,
  normalizeTingeeMemoAscii,
  buildTingeeUatChecklist
} from '../_lib/tingeeClient.js';

const INTENT_DOC_PREFIX = 'TINGEE_INTENT__';
const ALLOWED_STAFF_ROLES = new Set([
  'super_admin', 'admin', 'founder', 'director', 'agm', 'manager', 'ops_manager', 'team_lead',
  'sales', 'accountant', 'ops_accountant', 'ops', 'operator', 'ops_operator', 'product', 'ops_product'
]);
const RECONCILE_ROLES = new Set(['super_admin', 'admin', 'founder', 'director', 'agm', 'manager', 'ops_manager', 'accountant', 'ops_accountant']);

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

function isSalesOrInternalActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isCtv === true || String(actor.staffRole || '').toLowerCase() === 'ctv') return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (ALLOWED_STAFF_ROLES.has(role)) return true;
  if (actor.isSuperAdmin === true || actor.isAdmin === true || actor.isManager === true || actor.isAccountant === true || actor.canAccessOps === true) return true;
  return false;
}

function computeOrderRemainingVnd(order = {}) {
  const grossTotal = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  const voucherDiscountVnd = Math.max(0, Math.round(Number(order.voucherDiscountVnd) || 0));
  const netPayable = Math.max(0, grossTotal - voucherDiscountVnd);
  const actualReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const netReceived = Math.max(0, actualReceived - refundPaid);
  return {
    grossTotal,
    voucherDiscountVnd,
    netPayable,
    actualReceived,
    netReceived,
    remainingReceivableVnd: Math.max(0, netPayable - netReceived)
  };
}

function makeIntentDocId(intentId) {
  return cleanOpsDocId(`${INTENT_DOC_PREFIX}${intentId}`, 120);
}

function makeNewIntentId() {
  // M24.03 (L516): Standard 36-char UUID v4 (8-4-4-4-12), unique, never reused
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function sanitizeClientIntentOutput(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const st = doc.status || 'PENDING_PAYMENT';
  const safeBank = doc.companyAccount && typeof doc.companyAccount === 'object'
    ? {
        bankName: doc.companyAccount.bankName || TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankName,
        bankDisplayName: doc.companyAccount.bankDisplayName || TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankDisplayName,
        bankBin: doc.companyAccount.bankBin || TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankBin,
        accountNumber: doc.companyAccount.accountNumber || TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber,
        accountHolder: doc.companyAccount.accountHolder || TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountHolder
      }
    : {
        bankName: TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankName,
        bankDisplayName: TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankDisplayName,
        bankBin: TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankBin,
        accountNumber: TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber,
        accountHolder: TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountHolder
      };
  return {
    paymentIntentId: doc.paymentIntentId || '',
    orderCode: doc.orderCode || '',
    quoteCode: doc.quoteCode || '',
    touchpoint: doc.touchpoint || '',
    payerType: doc.payerType || 'CUSTOMER',
    pricingMode: doc.pricingMode || 'SELLING_PRICE',
    amount: Math.round(Number(doc.amount) || 0),
    remainingReceivableAtCreate: Number.isFinite(Number(doc.remainingReceivableAtCreate))
      ? Math.round(Number(doc.remainingReceivableAtCreate))
      : null,
    memo: doc.memo || '',
    billId: doc.billId || '',
    qrAccount: doc.qrAccount || '',
    qrCode: doc.qrCode || '',
    qrCodeImage: doc.qrCodeImage || '',
    expiresAt: doc.expiresAt || '',
    status: st,
    statusLabel: formatTingeeStatusLabel(st),
    tingeeEnv: doc.tingeeEnv || 'uat',
    simulatedUat: doc.simulatedUat === true,
    isAcceptanceTest: doc.isAcceptanceTest === true,
    companyAccount: safeBank,
    deeplinks: doc.deeplinks || null,
    replacedByIntentId: doc.replacedByIntentId || '',
    paidVoucherNo: doc.paidVoucherNo || '',
    createdByEmail: doc.createdByEmail || '',
    createdAt: doc.createdAt || '',
    updatedAt: doc.updatedAt || ''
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

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: 'INVALID_JSON_OBJECT' }, 400, corsHeaders);
  }

  const action = String(body.action || '').trim().toLowerCase();

  // Public redirect return signature check (UI status hint only — NEVER creates PT!)
  if (action === 'verify_deeplink_return') {
    const sysCfg = await loadOpsSystemConfig(env, await getSaToken(env, fetcher).catch(() => ''), fetcher).catch(() => ({}));
    const cfg = resolveTingeeEnvConfig(env, sysCfg, body.tingeeEnv || '');
    const res = await verifyTingeeDeeplinkRedirectSignature(body.params || {}, cfg.secretToken);
    if (!res.ok) {
      return jsonResponse({ ok: false, error: res.error, autoReceiptIssued: false }, 400, corsHeaders);
    }
    return jsonResponse({
      ok: true,
      verified: true,
      deepLinkStatus: res.deepLinkStatus,
      uiStatus: 'AWAITING_BANK_WEBHOOK',
      autoReceiptIssued: false,
      message: 'Đã nhận phản hồi từ ứng dụng ngân hàng. Hệ thống sẽ tự cập nhật sau khi nhận xác nhận biến động số dư từ ngân hàng.'
    }, 200, corsHeaders);
  }

  let saToken;
  try {
    saToken = await getSaToken(env, fetcher);
  } catch (err) {
    return jsonResponse({ ok: false, error: err?.message || 'SA_TOKEN_ERROR' }, 500, corsHeaders);
  }

  const authRes = await resolveOpsActor(request, env, fetcher).catch((err) => ({
    ok: false,
    status: err?.status || 401,
    error: err?.code || 'AUTH_REQUIRED'
  }));
  if (!authRes || !authRes.ok || !authRes.actor) {
    // Authenticated CTV or non-staff calling Tingee QR API -> explicit 403 TINGEE_QR_CTV_FORBIDDEN
    if (authRes?.error === 'OPS_FORBIDDEN' || authRes?.error === 'OPS_ACCESS_DENIED' || authRes?.error === 'NOT_OPS_STAFF' || authRes?.status === 403) {
      return jsonResponse(
        {
          ok: false,
          error: 'TINGEE_QR_CTV_FORBIDDEN',
          message: 'CTV không có quyền tự tạo mã QR thanh toán. Vui lòng gửi yêu cầu để Sales tạo đơn và gửi mã QR thanh toán.'
        },
        403,
        corsHeaders
      );
    }
    return jsonResponse(
      { ok: false, error: authRes?.error || 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập tài khoản nhân sự để thao tác mã QR Tingee.' },
      authRes?.status || 401,
      corsHeaders
    );
  }
  const actor = authRes.actor;
  if (authRes.saToken) saToken = authRes.saToken;

  // Strict Rule #2 & #4: CTV is FORBIDDEN from creating, cancelling, replacing or syncing Tingee QR!
  if (!isSalesOrInternalActor(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'TINGEE_QR_CTV_FORBIDDEN',
        message: 'CTV không có quyền tự tạo mã QR thanh toán. Vui lòng gửi yêu cầu để Sales tạo đơn và gửi mã QR thanh toán.'
      },
      403,
      corsHeaders
    );
  }

  const sysCfg = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({}));
  const cfg = resolveTingeeEnvConfig(env, sysCfg, body.tingeeEnv || '');
  const dataEnv = body.dataEnv === 'live'
    ? 'live'
    : (body.dataEnv === 'pilot' ? 'pilot' : (sysCfg?.activeDataEnv === 'live' ? 'live' : 'pilot'));

  try {
    if (action === 'config_status') {
      if (actor?.canViewTechnicalAdmin !== true) {
        return jsonResponse(
          {
            ok: false,
            error: 'TECHNICAL_ADMIN_FORBIDDEN',
            message: 'Chỉ tài khoản Founder/Quản trị kỹ thuật mới có quyền xem trạng thái cấu hình Tingee.'
          },
          403,
          corsHeaders
        );
      }
      const evtDocs = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, { pageSize: 200, maxPages: 1, maxDocs: 200 }, fetcher).catch(() => []);
      const hasReplacedQrProof = evtDocs.some((it) => {
        const d = it?.data;
        return d && d.recordType === 'TINGEE_QR_INTENT' && (d.status === 'REPLACED' || (Array.isArray(d.replacedIntentIds) && d.replacedIntentIds.length > 0));
      });
      const hasWebhookEventProof = evtDocs.some((it) => it?.data?.recordType === 'TINGEE_WEBHOOK_EVENT');
      const statusSummary = {
        tingeeEnv: cfg.tingeeEnv,
        dataEnv,
        hasCredentials: cfg.hasCredentials,
        hasUatCredentials: cfg.hasUatCredentials,
        hasLiveCredentials: cfg.hasLiveCredentials,
        tingeeAutoReceiptLiveEnabled: cfg.tingeeAutoReceiptLiveEnabled,
        chk4InstallmentReplacePassed: Boolean(hasReplacedQrProof || sysCfg?.tingeeChecklistStatus?.chk4Passed === true),
        chk5WebhookVerifiedPassed: Boolean(hasWebhookEventProof || sysCfg?.tingeeChecklistStatus?.chk5Passed === true),
        webhookUrl: cfg.webhookUrl,
        companyAccount: cfg.companyAccount
      };
      return jsonResponse({
        ok: true,
        ...statusSummary,
        uatChecklist: buildTingeeUatChecklist(statusSummary)
      }, 200, corsHeaders);
    }

    if (action === 'create_dynamic_qr') {
      if (actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true) {
        return jsonResponse({ ok: false, error: 'PERSONA_PREVIEW_READ_ONLY', message: 'Chế độ xem thử vai trò không được phép tạo mã QR.' }, 403, corsHeaders);
      }

      const rawOrderCode = cleanOpsDocId(body.orderCode || '', 48).toUpperCase();
      const rawQuoteCode = cleanOpsDocId(body.quoteCode || '', 48).toUpperCase();
      const touchpoint = sanitizeOpsText(body.touchpoint || 'order_detail', 48).toLowerCase();
      const payerType = String(body.payerType || 'CUSTOMER').trim().toUpperCase() === 'CTV' ? 'CTV' : 'CUSTOMER';
      const pricingMode = payerType === 'CTV' ? 'CTV_PRICE' : 'SELLING_PRICE';
      const amount = Math.round(Number(body.amount) || 0);

      if (!rawOrderCode && !rawQuoteCode) {
        return jsonResponse(
          { ok: false, error: 'REFERENCE_CODE_REQUIRED', message: 'Mọi mã QR phải gắn đúng mã đơn nội bộ (TIMESBK) hoặc mã báo giá (BG) hợp lệ.' },
          400,
          corsHeaders
        );
      }
      if (!Number.isSafeInteger(amount) || amount <= 0) {
        return jsonResponse(
          { ok: false, error: 'INVALID_QR_AMOUNT', message: 'Số tiền tạo mã QR phải lớn hơn 0đ.' },
          400,
          corsHeaders
        );
      }

      let remainingReceivableVnd = null;
      let order = null;

      if (rawOrderCode) {
        const orderSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, rawOrderCode, fetcher);
        if (!orderSnap?.data) {
          return jsonResponse(
            { ok: false, error: 'ORDER_NOT_FOUND', message: `Không tìm thấy đơn hàng nội bộ ${rawOrderCode}.` },
            404,
            corsHeaders
          );
        }
        order = { ...orderSnap.data, orderCode: orderSnap.data.orderCode || rawOrderCode };
        if (order.isDeleted === true || order.status === OPS_ITEM_STATUSES.CANCELLED || order.status === 'deleted') {
          return jsonResponse(
            { ok: false, error: 'ORDER_CANCELLED', message: `Đơn ${rawOrderCode} đã hủy hoặc bị xóa, không thể tạo mã QR.` },
            409,
            corsHeaders
          );
        }
        if (order.isLocked === true) {
          return jsonResponse(
            { ok: false, error: 'ORDER_LOCKED', message: `Đơn ${rawOrderCode} đã khóa sổ, không thể tạo mã QR mới.` },
            409,
            corsHeaders
          );
        }
        const remCalc = computeOrderRemainingVnd(order);
        const isPendingPrice = String(order.pricingStatus || '').trim().toUpperCase() === 'PENDING_PRICE'
          || order.totalReceivable === null
          || order.totalReceivable === undefined
          || (remCalc.netPayable <= 0 && remCalc.netReceived <= 0);
        if (isPendingPrice) {
          return jsonResponse(
            {
              ok: false,
              error: 'ORDER_PENDING_PRICE',
              message: `Đơn ${rawOrderCode} chưa có Tổng phải thu (Chờ giá bán / 0đ) — vui lòng cập nhật giá bán trước khi tạo mã QR động Tingee.`
            },
            400,
            corsHeaders
          );
        }
        // When Sales creates QR at CTV price on a converted CTV order, cap at order remaining receivable
        remainingReceivableVnd = remCalc.remainingReceivableVnd;
        if (remCalc.netPayable > 0 && remainingReceivableVnd <= 0) {
          return jsonResponse(
            { ok: false, error: 'ORDER_ALREADY_PAID', message: `Đơn ${rawOrderCode} đã thu đủ tiền (còn phải thu 0đ).` },
            400,
            corsHeaders
          );
        }
        if (amount > remainingReceivableVnd) {
          return jsonResponse(
            {
              ok: false,
              error: 'AMOUNT_EXCEEDS_REMAINING',
              remainingReceivableVnd,
              message: `Số tiền tạo QR (${amount.toLocaleString('vi-VN')}đ) không được vượt quá số còn phải thu (${remainingReceivableVnd.toLocaleString('vi-VN')}đ).`
            },
            400,
            corsHeaders
          );
        }
      } else {
        // Pre-order quote (Tra kỳ nghỉ / Combo / Báo giá dịch vụ)
        const maxQuotePayable = Math.round(Number(body.maxPayableAmount ?? body.quoteTotal ?? 0) || 0);
        if (maxQuotePayable > 0 && amount > maxQuotePayable) {
          return jsonResponse(
            {
              ok: false,
              error: 'AMOUNT_EXCEEDS_REMAINING',
              remainingReceivableVnd: maxQuotePayable,
              message: `Số tiền tạo QR (${amount.toLocaleString('vi-VN')}đ) không được vượt quá tổng tiền báo giá (${maxQuotePayable.toLocaleString('vi-VN')}đ).`
            },
            400,
            corsHeaders
          );
        }
        remainingReceivableVnd = maxQuotePayable > 0 ? maxQuotePayable : amount;
      }

      // Rule #3: When changing amount or replacing QR, cancel old unpaid QR(s) without mutating order totalReceivable
      const replaceIntentIds = [];
      const explicitReplaceId = cleanOpsDocId(body.replaceIntentId || '', 96);
      const shouldReplacePrevious = body.replacePrevious !== false;
      const toCancelDocs = [];

      if (explicitReplaceId) {
        const oldSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, makeIntentDocId(explicitReplaceId), fetcher).catch(() => null);
        if (oldSnap?.data && oldSnap.data.status === 'PENDING_PAYMENT') {
          toCancelDocs.push(oldSnap.data);
        }
      } else if (shouldReplacePrevious) {
        const allDocs = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, { pageSize: 200, maxPages: 2, maxDocs: 400 }, fetcher).catch(() => []);
        for (const item of allDocs) {
          const d = item?.data;
          if (!d || d.recordType !== 'TINGEE_QR_INTENT' || d.status !== 'PENDING_PAYMENT') continue;
          const sameOrder = rawOrderCode && d.orderCode === rawOrderCode;
          const sameQuote = !rawOrderCode && rawQuoteCode && d.quoteCode === rawQuoteCode;
          if (sameOrder || sameQuote) toCancelDocs.push(d);
        }
      }

      const refCode = rawOrderCode || rawQuoteCode;
      const paymentIntentId = makeNewIntentId();
      const memo = normalizeTingeeMemoAscii(refCode, 50).replace(/\s+/g, '');

      const genRes = await tingeeGenerateDynamicQr({
        config: cfg,
        amount,
        content: memo,
        expireInMinute: Number(body.expireInMinute) || TINGEE_DEFAULT_EXPIRE_MINUTES,
        redirectUrl: sanitizeOpsText(body.redirectUrl || '', 300),
        extraInfo: [
          { name: 'refCode', value: refCode },
          { name: 'intentId', value: paymentIntentId },
          { name: 'touchpoint', value: touchpoint },
          { name: 'payerType', value: payerType }
        ],
        fetcher,
        nowMs
      });
      if (!genRes.ok) {
        return jsonResponse(
          { ok: false, error: genRes.error || 'TINGEE_GENERATE_QR_FAILED', message: genRes.message || 'Không tạo được mã QR Tingee.' },
          genRes.status || 502,
          corsHeaders
        );
      }

      // Cancel superseded unpaid QR intents cleanly on Tingee & Firestore
      for (const oldDoc of toCancelDocs) {
        await tingeeDeleteDynamicQr({
          config: cfg,
          qrAccount: oldDoc.qrAccount,
          billId: oldDoc.billId,
          fetcher,
          nowMs
        }).catch(() => {});
        const updatedOld = {
          ...oldDoc,
          status: 'REPLACED',
          replacedByIntentId: paymentIntentId,
          replacedAt: nowIso,
          updatedAt: nowIso
        };
        await fsPatchDoc(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, makeIntentDocId(oldDoc.paymentIntentId), updatedOld, null, fetcher).catch(() => {});
        replaceIntentIds.push(oldDoc.paymentIntentId);
      }

      const isPre2027Window = nowMs < Date.parse('2027-01-01T00:00:00+07:00');
      const isAcceptanceTest = Boolean(
        body.isAcceptanceTest === true
        && isPre2027Window
        && (actor.isSuperAdmin === true || actor.isFounderViewer === true || String(actor.staffRole || '').toLowerCase() === 'founder' || String(actor.staffRole || '').toLowerCase() === 'super_admin' || String(actor.staffRole || '').toLowerCase() === 'admin')
      );

      const intentDoc = {
        recordType: 'TINGEE_QR_INTENT',
        paymentIntentId,
        dataEnv,
        tingeeEnv: cfg.tingeeEnv,
        simulatedUat: genRes.simulatedUat === true,
        isAcceptanceTest,
        orderCode: rawOrderCode,
        quoteCode: rawQuoteCode,
        touchpoint,
        payerType,
        pricingMode,
        amount,
        remainingReceivableAtCreate: remainingReceivableVnd,
        memo,
        billId: genRes.billId,
        qrAccount: genRes.qrAccount,
        referenceLabelCode: genRes.referenceLabelCode,
        qrCode: genRes.qrCode,
        qrCodeImage: genRes.qrCodeImage || '',
        expiresAt: genRes.expiresAt,
        companyAccount: genRes.companyAccount || cfg.companyAccount,
        deeplinks: genRes.deeplinks,
        status: 'PENDING_PAYMENT',
        replacedIntentIds: replaceIntentIds,
        createdByUid: actor.uid || '',
        createdByEmail: actor.email || '',
        createdByName: actor.name || '',
        createdAt: nowIso,
        updatedAt: nowIso
      };

      await fsPatchDoc(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, makeIntentDocId(paymentIntentId), intentDoc, null, fetcher);

      return jsonResponse({
        ok: true,
        ...sanitizeClientIntentOutput(intentDoc),
        remainingReceivableVnd,
        replacedIntentIds: replaceIntentIds
      }, 200, corsHeaders);
    }

    if (action === 'cancel_qr') {
      const paymentIntentId = cleanOpsDocId(body.paymentIntentId || '', 96);
      if (!paymentIntentId) {
        return jsonResponse({ ok: false, error: 'PAYMENT_INTENT_ID_REQUIRED' }, 400, corsHeaders);
      }
      const docId = makeIntentDocId(paymentIntentId);
      const snap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, docId, fetcher);
      if (!snap?.data) {
        return jsonResponse({ ok: false, error: 'INTENT_NOT_FOUND' }, 404, corsHeaders);
      }
      const prev = snap.data;
      if (prev.status === 'PAID') {
        return jsonResponse({ ok: false, error: 'INTENT_ALREADY_PAID', message: 'Mã QR này đã được thanh toán, không thể hủy.' }, 409, corsHeaders);
      }
      await tingeeDeleteDynamicQr({
        config: cfg,
        qrAccount: prev.qrAccount,
        billId: prev.billId,
        fetcher,
        nowMs
      }).catch(() => {});
      const next = {
        ...prev,
        status: 'CANCELLED',
        cancelledByEmail: actor.email || '',
        cancelledAt: nowIso,
        updatedAt: nowIso
      };
      await fsPatchDoc(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, docId, next, null, fetcher);
      return jsonResponse({ ok: true, intent: sanitizeClientIntentOutput(next) }, 200, corsHeaders);
    }

    if (action === 'get_qr_status') {
      const paymentIntentId = cleanOpsDocId(body.paymentIntentId || '', 96);
      if (!paymentIntentId) {
        return jsonResponse({ ok: false, error: 'PAYMENT_INTENT_ID_REQUIRED' }, 400, corsHeaders);
      }
      const snap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, makeIntentDocId(paymentIntentId), fetcher);
      if (!snap?.data) {
        return jsonResponse({ ok: false, error: 'INTENT_NOT_FOUND' }, 404, corsHeaders);
      }
      let doc = snap.data;
      if (doc.status === 'PENDING_PAYMENT' && doc.expiresAt && Date.parse(doc.expiresAt) < nowMs) {
        doc = { ...doc, status: 'EXPIRED', updatedAt: nowIso };
        await fsPatchDoc(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, makeIntentDocId(paymentIntentId), doc, null, fetcher).catch(() => {});
      }
      let remoteStatus = null;
      if (body.refreshRemote === true && doc.status === 'PENDING_PAYMENT' && cfg.hasCredentials) {
        remoteStatus = await tingeeGetDynamicQrStatus({
          config: cfg,
          qrAccount: doc.qrAccount,
          billId: doc.billId,
          fetcher,
          nowMs
        }).catch(() => null);
      }
      return jsonResponse({
        ok: true,
        intent: sanitizeClientIntentOutput(doc),
        remoteStatus
      }, 200, corsHeaders);
    }

    if (action === 'list_order_qr_intents') {
      const orderCode = cleanOpsDocId(body.orderCode || '', 48).toUpperCase();
      const quoteCode = cleanOpsDocId(body.quoteCode || '', 48).toUpperCase();
      if (!orderCode && !quoteCode) {
        return jsonResponse({ ok: false, error: 'REFERENCE_CODE_REQUIRED' }, 400, corsHeaders);
      }
      const allDocs = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.QR_WEBHOOK_EVENTS, { pageSize: 200, maxPages: 2, maxDocs: 400 }, fetcher).catch(() => []);
      const intents = allDocs
        .map((it) => it?.data)
        .filter((d) => d && d.recordType === 'TINGEE_QR_INTENT' && ((orderCode && d.orderCode === orderCode) || (quoteCode && d.quoteCode === quoteCode)))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .map(sanitizeClientIntentOutput);
      return jsonResponse({ ok: true, intents }, 200, corsHeaders);
    }

    if (action === 'sync_paging_transactions') {
      const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
      if (!RECONCILE_ROLES.has(role) && !actor.isSuperAdmin && !actor.isAdmin) {
        return jsonResponse({ ok: false, error: 'RECONCILE_ROLE_REQUIRED', message: 'Chỉ Kế toán hoặc Quản trị viên mới được đối soát giao dịch Tingee.' }, 403, corsHeaders);
      }
      const pagingRes = await tingeeGetPagingTransactions({
        config: cfg,
        fromDate: body.fromDate,
        toDate: body.toDate,
        pageNumber: body.pageNumber || 1,
        pageSize: body.pageSize || 50,
        fetcher,
        nowMs
      });
      if (!pagingRes.ok) {
        return jsonResponse(
          { ok: false, error: pagingRes.error || 'PAGING_FAILED', message: pagingRes.message || 'Không tra soát được giao dịch Tingee.' },
          pagingRes.status || 502,
          corsHeaders
        );
      }
      return jsonResponse({
        ok: true,
        tingeeEnv: cfg.tingeeEnv,
        simulatedUat: pagingRes.simulatedUat === true,
        items: Array.isArray(pagingRes.data?.items) ? pagingRes.data.items : (Array.isArray(pagingRes.items) ? pagingRes.items : [])
      }, 200, corsHeaders);
    }

    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION' }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
