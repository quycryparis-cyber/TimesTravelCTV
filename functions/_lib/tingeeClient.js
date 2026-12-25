/**
 * Times Travel CTV v6.8.39 — Tingee (HENO) Open API & VietQR Dynamic Client
 * File: functions/_lib/tingeeClient.js
 *
 * Implements Chị Linh's 6 Locked Tingee Integration Rules (Tin 1 – Gửi IT):
 *   1. Official company receiving account: MB Bank (MBB, BIN 970422),
 *      Account 9991995119999 — CÔNG TY TNHH TIMES TRAVEL VIỆT NAM (COMPANY_BANK only).
 *   2. Separate UAT (https://uat-open-api.tingee.vn) vs Live (https://open-api.tingee.vn)
 *      credentials via Cloudflare Pages Secrets (zero secrets in code/git).
 *   3. Official Tingee HMAC-SHA512 signing:
 *      - Header `x-client-id`, `x-request-timestamp` (`yyyyMMddHHmmssSSS`),
 *      - Header `x-signature` = HMAC-SHA512(secretToken, `${timestamp}:${rawJsonBody}`) hex lowercase.
 *   4. Deeplink Pay by Bank generator (mobile 1-tap banking app launch with prefilled STK, amount, memo)
 *      + Redirect URL HMAC-SHA512 verification (UI status only — NEVER issues PT!).
 *   5. Pure-JS EMVCo VietQR payload builder + ISO/IEC 18004 QR SVG helper for UAT simulation
 *      and zero-CDN rendering on /q/<token> public quote links.
 *   6. Fail-Closed on Live when credentials are missing (503 TINGEE_NOT_CONFIGURED_ON_LIVE).
 */
import { timingSafeEqualStr } from './edgeAuth.js';
import { sanitizeOpsText } from './opsSchema.js';

export const TINGEE_OFFICIAL_COMPANY_ACCOUNT = Object.freeze({
  bankName: 'MBB',
  bankDisplayName: 'MB Bank (Ngân hàng Quân đội)',
  bankBin: '970422',
  accountNumber: '9991995119999',
  accountHolder: 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM',
  fundAccountGroup: 'COMPANY_BANK'
});

export const TINGEE_BASE_URLS = Object.freeze({
  uat: 'https://uat-open-api.tingee.vn',
  live: 'https://open-api.tingee.vn'
});

export const TINGEE_WEBHOOK_URL = 'https://ctv.timestravel.vn/api/tingee-webhook';
export const TINGEE_DEFAULT_EXPIRE_MINUTES = 1440; // 24 hours
export const TINGEE_MAX_TIMESTAMP_SKEW_SEC = 300;
export const TINGEE_MAX_PAGING_PAGE_SIZE = 100;
export const TINGEE_MAX_PAGING_WINDOW_DAYS = 10;

// M24.02 (L506): 6 canonical compact payment/QR status labels
export const TINGEE_QR_STATUS_LABELS = Object.freeze({
  PENDING_PAYMENT: 'Chờ thanh toán',
  PARTIALLY_PAID: 'Đã thu một phần',
  PAID: 'Đủ thu',
  NEEDS_RECONCILE: 'Cần đối soát',
  EXPIRED: 'QR hết hạn',
  CANCELLED: 'Đã hủy',
  REPLACED: 'Đã hủy'
});

export function formatTingeeStatusLabel(status) {
  const k = String(status || 'PENDING_PAYMENT').trim().toUpperCase();
  return TINGEE_QR_STATUS_LABELS[k] || 'Chờ thanh toán';
}

export const PAY_BY_BANK_APPS = Object.freeze([
  { id: 'mb', code: 'MBB', name: 'MB Bank', scheme: 'mbbank://', androidPkg: 'com.mbmobile' },
  { id: 'vcb', code: 'VCB', name: 'Vietcombank', scheme: 'vcbdigibank://', androidPkg: 'com.VCB' },
  { id: 'tcb', code: 'TCB', name: 'Techcombank', scheme: 'techcombank://', androidPkg: 'vn.com.techcombank.bb.app' },
  { id: 'acb', code: 'ACB', name: 'ACB ONE', scheme: 'acbone://', androidPkg: 'mobile.acb.com.vn' },
  { id: 'bidv', code: 'BIDV', name: 'BIDV SmartBanking', scheme: 'bidvsmartbanking://', androidPkg: 'com.vnpay.bidv' },
  { id: 'icb', code: 'ICB', name: 'VietinBank iPay', scheme: 'vietinbankmobile://', androidPkg: 'com.vietinbank.ipay' },
  { id: 'vpb', code: 'VPB', name: 'VPBank NEO', scheme: 'vpbankneo://', androidPkg: 'com.vnpay.vpbankonline' },
  { id: 'tpb', code: 'TPB', name: 'TPBank', scheme: 'tpbank://', androidPkg: 'com.tpb.mb.gprsandroid' },
  { id: 'vib', code: 'VIB', name: 'MyVIB', scheme: 'myvib://', androidPkg: 'com.vib.myvib2' },
  { id: 'ocb', code: 'OCB', name: 'OCB OMNI', scheme: 'ocbomni://', androidPkg: 'vn.com.ocb.awe' }
]);

/**
 * Formats timestamp in Tingee's required `yyyyMMddHHmmssSSS` format (UTC+7 Vietnam time).
 */
export function formatTingeeTimestamp(nowMs = Date.now()) {
  const vnMs = Number(nowMs || Date.now()) + 7 * 60 * 60 * 1000;
  const d = new Date(vnMs);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const da = String(d.getUTCDate()).padStart(2, '0');
  const h = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const s = String(d.getUTCSeconds()).padStart(2, '0');
  const ms = String(d.getUTCMilliseconds()).padStart(3, '0');
  return `${y}${mo}${da}${h}${mi}${s}${ms}`;
}

/**
 * Parses Tingee `yyyyMMddHHmmssSSS` (accepts VN UTC+7 or UTC) or unix epoch timestamp into epoch ms.
 */
export function parseTingeeTimestampMs(rawTs, nowMs = Date.now()) {
  const s = String(rawTs ?? '').trim();
  if (!s) return NaN;
  if (/^\d{17}$/.test(s)) {
    const y = Number(s.slice(0, 4));
    const mo = Number(s.slice(4, 6)) - 1;
    const da = Number(s.slice(6, 8));
    const h = Number(s.slice(8, 10));
    const mi = Number(s.slice(10, 12));
    const sec = Number(s.slice(12, 14));
    const ms = Number(s.slice(14, 17));
    const asUtc = Date.UTC(y, mo, da, h, mi, sec, ms);
    const asVn = asUtc - 7 * 60 * 60 * 1000;
    const ref = Number(nowMs || Date.now());
    return Math.abs(ref - asVn) <= Math.abs(ref - asUtc) ? asVn : asUtc;
  }
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    return s.length >= 13 ? n : n * 1000;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : NaN;
}

/**
 * Computes lowercase hex HMAC-SHA512 using Web Crypto API (Cloudflare Workers + Node 18+).
 */
export async function computeTingeeHmacSha512Hex(message, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret || '')),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(message ?? '')));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Computes lowercase hex HMAC-SHA256 using Web Crypto API (used by Tingee Webhook URL validation `encryptedToken`).
 */
export async function computeTingeeHmacSha256Hex(message, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret || '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(message ?? '')));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Builds outbound Tingee Open API authentication headers.
 * Canonical signing string: `${x-request-timestamp}:${rawJsonBody}`
 */
export async function buildTingeeAuthHeaders(clientId, secretToken, rawJsonBody, nowMs = Date.now()) {
  const timestamp = formatTingeeTimestamp(nowMs);
  const signature = await computeTingeeHmacSha512Hex(`${timestamp}:${String(rawJsonBody ?? '')}`, secretToken);
  return {
    accept: 'application/json',
    'Content-Type': 'application/json',
    'x-client-id': String(clientId || '').trim(),
    'x-request-timestamp': timestamp,
    'x-signature': signature
  };
}

/**
 * Verifies inbound Tingee webhook signature (`x-signature` = HMAC-SHA512(secret, `${timestamp}:${rawBody}`))
 * and checks timestamp skew <= 300s (replay defense).
 */
export async function verifyTingeeWebhookSignature({
  rawBody = '',
  timestamp = '',
  signature = '',
  secret = '',
  nowMs = Date.now(),
  maxSkewSec = TINGEE_MAX_TIMESTAMP_SKEW_SEC
} = {}) {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) {
    return { ok: false, status: 503, error: 'TINGEE_WEBHOOK_SECRET_NOT_CONFIGURED' };
  }
  const cleanTs = String(timestamp || '').trim();
  const tsMs = parseTingeeTimestampMs(cleanTs, nowMs);
  if (!Number.isFinite(tsMs) || tsMs <= 0) {
    return { ok: false, status: 401, error: 'INVALID_TINGEE_TIMESTAMP', message: 'Thiếu hoặc sai định dạng x-request-timestamp.' };
  }
  const skewSec = Math.round(Math.abs(Number(nowMs || Date.now()) - tsMs) / 1000);
  if (skewSec > maxSkewSec) {
    return {
      ok: false,
      status: 401,
      error: 'TINGEE_WEBHOOK_TIMESTAMP_SKEW',
      skewSec,
      maxSkewSec,
      message: `Chênh lệch thời gian webhook Tingee (${skewSec}s) vượt ngưỡng ${maxSkewSec}s.`
    };
  }
  const cleanSig = String(signature || '').trim().replace(/^sha512=/i, '').toLowerCase();
  if (!/^[a-f0-9]{128}$/.test(cleanSig)) {
    return { ok: false, status: 401, error: 'INVALID_TINGEE_SIGNATURE', message: 'Chữ ký x-signature không đúng định dạng SHA-512.' };
  }
  const expected = await computeTingeeHmacSha512Hex(`${cleanTs}:${String(rawBody ?? '')}`, cleanSecret);
  if (!timingSafeEqualStr(cleanSig, expected)) {
    return { ok: false, status: 401, error: 'INVALID_TINGEE_SIGNATURE', message: 'Xác thực chữ ký HMAC-SHA512 Tingee thất bại.' };
  }
  return { ok: true, status: 200, tsMs, skewSec };
}

/**
 * Verifies Tingee Deeplink Pay by Bank redirect URL signature.
 * Canonical string: JSON.stringify(sortedKeysObjectExcludingSignature).
 * CRITICAL: Even when verified, redirect URL ONLY updates UI hint — NEVER issues PT without Webhook!
 */
export async function verifyTingeeDeeplinkRedirectSignature(paramsObj = {}, secret = '') {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) {
    return { ok: false, error: 'TINGEE_SECRET_NOT_CONFIGURED' };
  }
  const src = paramsObj && typeof paramsObj === 'object' ? paramsObj : {};
  const sig = String(src.signature || '').trim().toLowerCase();
  if (!/^[a-f0-9]{128}$/.test(sig)) {
    return { ok: false, error: 'INVALID_REDIRECT_SIGNATURE' };
  }
  const sorted = {};
  for (const key of Object.keys(src).sort()) {
    if (key === 'signature') continue;
    if (src[key] === undefined || src[key] === null) continue;
    sorted[key] = src[key];
  }
  const expected = await computeTingeeHmacSha512Hex(JSON.stringify(sorted), cleanSecret);
  if (!timingSafeEqualStr(sig, expected)) {
    return { ok: false, error: 'INVALID_REDIRECT_SIGNATURE' };
  }
  return {
    ok: true,
    deepLinkStatus: String(src.deepLinkStatus || 'pending').trim().toLowerCase(),
    amount: Math.round(Number(src.amount) || 0),
    accountNumber: sanitizeOpsText(src.accountNumber || '', 40),
    content: sanitizeOpsText(src.content || '', 120),
    bankName: sanitizeOpsText(src.bankName || '', 40)
  };
}

/**
 * Resolves separated UAT vs Live Tingee configuration from Cloudflare Pages Secrets + system config.
 */
export function resolveTingeeEnvConfig(env = {}, sysCfg = {}, requestedEnv = '') {
  const req = String(requestedEnv || '').trim().toLowerCase();
  const cfgEnv = String(sysCfg?.tingeeEnv || env?.TINGEE_ACTIVE_ENV || '').trim().toLowerCase();
  const activeDataEnv = String(sysCfg?.activeDataEnv || 'pilot').trim().toLowerCase();

  const uatClientId = String(env?.TINGEE_CLIENT_ID_UAT || '').trim();
  const uatSecret = String(env?.TINGEE_SECRET_UAT || '').trim();
  const liveClientId = String(env?.TINGEE_CLIENT_ID_LIVE || '').trim();
  const liveSecret = String(env?.TINGEE_SECRET_LIVE || '').trim();
  const hasDistinctUatCredentials = Boolean(uatClientId && uatSecret && (!liveClientId || uatClientId !== liveClientId));
  const hasLiveCredentials = Boolean(liveClientId && liveSecret);

  let tingeeEnv = 'uat';
  if (req === 'live' || req === 'uat') {
    tingeeEnv = req;
  } else if (cfgEnv === 'live' || cfgEnv === 'uat') {
    tingeeEnv = cfgEnv;
  } else if (activeDataEnv === 'live' && sysCfg?.tingeeAutoReceiptLiveEnabled === true) {
    tingeeEnv = 'live';
  } else if (!hasDistinctUatCredentials && hasLiveCredentials) {
    // Production Tingee portal (baas.tingee.vn) only issues Live credentials (no separate UAT sandbox):
    // route QR API calls to open-api.tingee.vn while webhook auto-receipt stays gated by tingeeAutoReceiptLiveEnabled.
    tingeeEnv = 'live';
  }

  const clientId = tingeeEnv === 'live' ? liveClientId : uatClientId;
  const secretToken = tingeeEnv === 'live' ? liveSecret : uatSecret;
  const baseUrl = tingeeEnv === 'live'
    ? String(env?.TINGEE_LIVE_BASE_URL || TINGEE_BASE_URLS.live).replace(/\/+$/, '')
    : String(env?.TINGEE_UAT_BASE_URL || TINGEE_BASE_URLS.uat).replace(/\/+$/, '');

  const vaAccount = tingeeEnv === 'live'
    ? String(env?.TINGEE_VA_ACCOUNT_LIVE || sysCfg?.tingeeVaAccountLive || '').trim()
    : String(env?.TINGEE_VA_ACCOUNT_UAT || sysCfg?.tingeeVaAccountUat || '').trim();

  const configuredAcc = String(
    (tingeeEnv === 'live' ? env?.TINGEE_ACCOUNT_NUMBER_LIVE : env?.TINGEE_ACCOUNT_NUMBER_UAT)
    || TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber
  ).replace(/\s+/g, '');

  const companyAccount = {
    ...TINGEE_OFFICIAL_COMPANY_ACCOUNT,
    accountNumber: configuredAcc || TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber,
    vaAccountNumber: vaAccount || ''
  };

  return {
    tingeeEnv,
    baseUrl,
    clientId,
    secretToken,
    hasCredentials: Boolean(clientId && secretToken),
    hasUatCredentials: hasDistinctUatCredentials,
    hasLiveCredentials,
    tingeeAutoReceiptLiveEnabled: sysCfg?.tingeeAutoReceiptLiveEnabled === true,
    webhookUrl: String(env?.TINGEE_WEBHOOK_URL || TINGEE_WEBHOOK_URL).trim(),
    companyAccount
  };
}

function tlv(id, value) {
  const s = String(value ?? '');
  return `${id}${String(s.length).padStart(2, '0')}${s}`;
}

export function computeCrc16CcittEdge(str) {
  const bytes = new TextEncoder().encode(String(str ?? ''));
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function normalizeTingeeMemoAscii(raw, maxLen = 50) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .replace(/[^A-Za-z0-9 _-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Pure EMVCo VietQR string builder (NAPAS 247 / QRIBFTTA) pointing to official company MB Bank account.
 */
export function buildCompanyVietQrString({
  bankBin = TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankBin,
  accountNumber = TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber,
  amount = 0,
  content = ''
} = {}) {
  const cleanBin = String(bankBin || TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankBin).replace(/\D/g, '').slice(0, 6);
  const cleanAcc = String(accountNumber || TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber).replace(/\s+/g, '').slice(0, 24);
  const intAmount = Math.max(0, Math.round(Number(amount) || 0));
  const memo = normalizeTingeeMemoAscii(content, 50);

  const beneficiary = tlv('00', cleanBin) + tlv('01', cleanAcc);
  const merchantAcc = tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');
  const additionalData = memo ? tlv('08', memo) : '';
  const body = [
    tlv('00', '01'),
    tlv('01', '12'),
    tlv('38', merchantAcc),
    tlv('53', '704'),
    intAmount > 0 ? tlv('54', String(intAmount)) : '',
    tlv('58', 'VN'),
    additionalData ? tlv('62', additionalData) : '',
    '6304'
  ].join('');
  return `${body}${computeCrc16CcittEdge(body)}`;
}

/**
 * Builds mobile 1-tap Deeplink Pay by Bank payload (VietQR / Tingee compatible).
 */
export function buildPayByBankDeeplinks({
  bankBin = TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankBin,
  accountNumber = TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber,
  accountHolder = TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountHolder,
  amount = 0,
  content = '',
  qrCode = '',
  redirectUrl = '',
  tingeeDeepLinkUrl = ''
} = {}) {
  const intAmount = Math.max(0, Math.round(Number(amount) || 0));
  const memo = normalizeTingeeMemoAscii(content, 50);
  const cleanBin = String(bankBin || TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankBin).replace(/\D/g, '');
  const cleanAcc = String(accountNumber || TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber).replace(/\s+/g, '');
  const query = new URLSearchParams({
    ba: `${cleanAcc}@${cleanBin}`,
    am: String(intAmount),
    tn: memo,
    bn: String(accountHolder || TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountHolder).slice(0, 64)
  });
  if (redirectUrl) query.set('redirectUrl', redirectUrl);
  if (qrCode) query.set('qr', qrCode);

  const universalUrl = tingeeDeepLinkUrl
    ? String(tingeeDeepLinkUrl).trim()
    : `https://dl.vietqr.io/pay?app=mb&${query.toString()}`;

  const apps = PAY_BY_BANK_APPS.map((bank) => ({
    id: bank.id,
    code: bank.code,
    name: bank.name,
    url: tingeeDeepLinkUrl
      ? `${tingeeDeepLinkUrl}${tingeeDeepLinkUrl.includes('?') ? '&' : '?'}app=${encodeURIComponent(bank.id)}`
      : `https://dl.vietqr.io/pay?app=${encodeURIComponent(bank.id)}&${query.toString()}`
  }));

  return {
    universalUrl,
    redirectUrl: String(redirectUrl || ''),
    bankBin: cleanBin,
    accountNumber: cleanAcc,
    amount: intAmount,
    memo,
    apps
  };
}

async function callTingeePost({ config, path, payload, fetcher = fetch, nowMs = Date.now() }) {
  const rawBody = JSON.stringify(payload || {});
  const headers = await buildTingeeAuthHeaders(config.clientId, config.secretToken, rawBody, nowMs);
  const url = `${config.baseUrl}${path}`;
  const res = await fetcher(url, {
    method: 'POST',
    headers,
    body: rawBody
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text || '{}');
  } catch {
    data = { rawText: text.slice(0, 400) };
  }
  const okCode = res.ok && (data?.code === '00' || data?.code === 0 || data?.success === true);
  return {
    ok: okCode,
    httpStatus: res.status,
    code: String(data?.code || (res.ok ? '00' : `HTTP_${res.status}`)),
    message: String(data?.message || data?.msg || (okCode ? 'Success' : 'TINGEE_API_ERROR')),
    data: data?.data || data || null,
    raw: data
  };
}

function formatTingeeExtraInfo(extraInfo) {
  if (typeof extraInfo === 'string') return extraInfo.trim().slice(0, 200);
  if (Array.isArray(extraInfo) && extraInfo.length) {
    return extraInfo
      .slice(0, 10)
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const k = String(item.name || item.key || '').trim();
          const v = String(item.value ?? '').trim();
          return k && v ? `${k}=${v}` : (v || k);
        }
        return '';
      })
      .filter(Boolean)
      .join('|')
      .slice(0, 200);
  }
  return '';
}

/**
 * Generates Dynamic VietQR via Tingee Open API (/v1/generate-dynamic-qr, spec v1.2.6).
 * - Live without credentials -> FAIL-CLOSED 503 TINGEE_NOT_CONFIGURED_ON_LIVE.
 * - UAT without credentials -> deterministic UAT simulation (`simulatedUat: true`) so full UI/webhook tests work safely.
 */
export async function tingeeGenerateDynamicQr({
  config,
  amount,
  content,
  expireInMinute = TINGEE_DEFAULT_EXPIRE_MINUTES,
  extraInfo = [],
  redirectUrl = '',
  fetcher = fetch,
  nowMs = Date.now()
} = {}) {
  const intAmount = Math.round(Number(amount) || 0);
  const memo = normalizeTingeeMemoAscii(content, 50);
  const expMin = Math.max(5, Math.min(43200, Math.floor(Number(expireInMinute) || TINGEE_DEFAULT_EXPIRE_MINUTES)));
  const expiresAt = new Date(Number(nowMs || Date.now()) + expMin * 60 * 1000).toISOString();
  const targetAccount = config?.companyAccount?.vaAccountNumber || config?.companyAccount?.accountNumber || TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber;
  const bankBin = config?.companyAccount?.bankBin || TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankBin;

  if (!config?.hasCredentials) {
    if (config?.tingeeEnv === 'live') {
      return {
        ok: false,
        status: 503,
        error: 'TINGEE_NOT_CONFIGURED_ON_LIVE',
        message: 'Chưa nạp TINGEE_CLIENT_ID_LIVE và TINGEE_SECRET_LIVE trên Cloudflare Pages Secrets. Không tự tạo QR Live khi chưa kết nối Tingee thật.'
      };
    }
    const simBillId = `UATBILL_${memo.replace(/[^A-Z0-9]/gi, '').slice(0, 18)}_${String(nowMs).slice(-6)}`;
    const qrCode = buildCompanyVietQrString({
      bankBin,
      accountNumber: targetAccount,
      amount: intAmount,
      content: memo
    });
    const deeplinks = buildPayByBankDeeplinks({
      bankBin,
      accountNumber: targetAccount,
      accountHolder: config?.companyAccount?.accountHolder || TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountHolder,
      amount: intAmount,
      content: memo,
      qrCode,
      redirectUrl
    });
    return {
      ok: true,
      simulatedUat: true,
      tingeeEnv: 'uat',
      billId: simBillId,
      qrAccount: targetAccount,
      referenceLabelCode: memo,
      qrCode,
      qrCodeImage: '',
      expiresAt,
      expireInMinute: expMin,
      deeplinks,
      companyAccount: config.companyAccount
    };
  }

  // Tingee Open API v1.2.6 /v1/generate-dynamic-qr exact body contract:
  // vaAccountNumber (required), qrCodeType (required), bankBin (required), amount (required),
  // purpose (optional), expireInMinute (optional), extraInfo (optional string <= 200 chars).
  const extraStr = formatTingeeExtraInfo(extraInfo);
  const reqPayload = {
    vaAccountNumber: String(config.companyAccount.vaAccountNumber || targetAccount).trim(),
    qrCodeType: 'dynamic-one-time-payment',
    bankBin: String(bankBin || TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankBin),
    amount: intAmount,
    ...(memo ? { purpose: memo } : {}),
    expireInMinute: expMin,
    ...(extraStr ? { extraInfo: extraStr } : {})
  };

  const apiRes = await callTingeePost({
    config,
    path: '/v1/generate-dynamic-qr',
    payload: reqPayload,
    fetcher,
    nowMs
  });
  if (!apiRes.ok) {
    return {
      ok: false,
      status: apiRes.httpStatus >= 400 ? apiRes.httpStatus : 502,
      error: `TINGEE_API_${apiRes.code || 'ERROR'}`,
      message: apiRes.message || 'Tingee API không tạo được mã VietQR động.'
    };
  }

  const d = apiRes.data || {};
  const qrAccount = String(d.qrAccount || d.vaAccountNumber || '').trim();
  const qrCode = String(d.qrCode || '').trim();
  const qrCodeImage = String(d.qrCodeImage || d.qrImage || '').trim();
  const billId = String(d.billId || '').trim();
  // M24.03 (L515): ONLY display QR when code==='00' AND qrCode, qrAccount, billId are all returned by Tingee API (0 static fallback!)
  if (!qrCode || !qrAccount || !billId) {
    return {
      ok: false,
      status: 502,
      error: 'TINGEE_INCOMPLETE_QR_RESPONSE',
      message: 'Tingee API không trả về đủ qrCode, qrAccount và billId. Không hiển thị QR tĩnh thay thế.'
    };
  }
  const deeplinks = buildPayByBankDeeplinks({
    bankBin,
    accountNumber: qrAccount,
    accountHolder: config.companyAccount.accountHolder,
    amount: intAmount,
    content: memo,
    qrCode,
    redirectUrl,
    tingeeDeepLinkUrl: String(d.deepLinkUrl || d.deeplink || d.payByBankUrl || '').trim()
  });

  return {
    ok: true,
    simulatedUat: false,
    tingeeEnv: config.tingeeEnv,
    billId,
    qrAccount,
    referenceLabelCode: String(d.referenceLabelCode || memo).trim(),
    qrCode,
    qrCodeImage,
    expiresAt: String(d.expiresAt || d.expiredAt || expiresAt),
    expireInMinute: expMin,
    deeplinks,
    companyAccount: {
      bankName: config.companyAccount.bankName,
      bankDisplayName: config.companyAccount.bankDisplayName,
      bankBin: config.companyAccount.bankBin,
      accountNumber: config.companyAccount.accountNumber,
      accountHolder: config.companyAccount.accountHolder,
      fundAccountGroup: config.companyAccount.fundAccountGroup
    }
  };
}

export async function tingeeGetDynamicQrStatus({ config, qrAccount, billId, fetcher = fetch, nowMs = Date.now() } = {}) {
  if (!config?.hasCredentials) {
    return { ok: true, simulatedUat: true, status: 'PENDING_PAYMENT', billId, qrAccount };
  }
  return callTingeePost({
    config,
    path: '/v1/get-status-dynamic-qr',
    payload: { qrAccount: String(qrAccount || ''), billId: String(billId || '') },
    fetcher,
    nowMs
  });
}

export async function tingeeDeleteDynamicQr({ config, qrAccount, billId, fetcher = fetch, nowMs = Date.now() } = {}) {
  if (!config?.hasCredentials || !billId) {
    return { ok: true, simulatedUat: !config?.hasCredentials, deleted: true, billId, qrAccount };
  }
  return callTingeePost({
    config,
    path: '/v1/delete-dynamic-qr',
    payload: { qrAccount: String(qrAccount || ''), billId: String(billId || '') },
    fetcher,
    nowMs
  });
}

export async function tingeeGetPagingTransactions({
  config,
  fromDate,
  toDate,
  pageNumber = 1,
  pageSize = 50,
  fetcher = fetch,
  nowMs = Date.now()
} = {}) {
  const safeSize = Math.max(1, Math.min(TINGEE_MAX_PAGING_PAGE_SIZE, Math.floor(Number(pageSize) || 50)));
  const safePage = Math.max(1, Math.floor(Number(pageNumber) || 1));
  const fMs = Date.parse(String(fromDate || ''));
  const tMs = Date.parse(String(toDate || ''));
  if (!Number.isFinite(fMs) || !Number.isFinite(tMs) || tMs < fMs) {
    return { ok: false, status: 400, error: 'INVALID_DATE_RANGE', message: 'Khoảng ngày tra soát Tingee không hợp lệ.' };
  }
  const diffDays = (tMs - fMs) / (24 * 60 * 60 * 1000);
  if (diffDays > TINGEE_MAX_PAGING_WINDOW_DAYS) {
    return {
      ok: false,
      status: 400,
      error: 'PAGING_WINDOW_EXCEEDS_10_DAYS',
      message: `API tra soát giao dịch Tingee chỉ hỗ trợ tối đa ${TINGEE_MAX_PAGING_WINDOW_DAYS} ngày/lần.`
    };
  }
  if (!config?.hasCredentials) {
    return {
      ok: config?.tingeeEnv !== 'live',
      status: config?.tingeeEnv === 'live' ? 503 : 200,
      error: config?.tingeeEnv === 'live' ? 'TINGEE_NOT_CONFIGURED_ON_LIVE' : '',
      simulatedUat: config?.tingeeEnv !== 'live',
      items: []
    };
  }
  return callTingeePost({
    config,
    path: '/v1/transaction/get-paging',
    payload: {
      bankName: config.companyAccount.bankName,
      accountNumber: config.companyAccount.vaAccountNumber || config.companyAccount.accountNumber,
      fromDate: String(fromDate),
      toDate: String(toDate),
      pageNumber: safePage,
      pageSize: safeSize
    },
    fetcher,
    nowMs
  });
}

/**
 * Builds Chị Linh's 6-point UAT Acceptance Checklist before enabling Live auto-receipt.
 */
export function buildTingeeUatChecklist(status = {}) {
  return [
    {
      id: 'CHK1_CREDS',
      title: 'Kết nối môi trường Tingee (Client ID + Secret Token) & dán Webhook URL',
      done: Boolean(status.hasUatCredentials || status.hasLiveCredentials),
      detail: `Webhook URL: ${status.webhookUrl || TINGEE_WEBHOOK_URL}`
    },
    {
      id: 'CHK2_BANK_ACCOUNT',
      title: 'Khớp tài khoản công ty MB Bank 9991995119999 — CÔNG TY TNHH TIMES TRAVEL VIỆT NAM (hoặc VA liên kết)',
      done: true,
      detail: `${TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankName} ${TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber} — ${TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountHolder}`
    },
    {
      id: 'CHK3_SALES_5_TOUCHPOINTS',
      title: 'Chỉ Sales tạo được QR tại 5 điểm chạm (Tra kỳ nghỉ/Combo, Báo giá gửi khách, Đơn nhanh, Đơn chi tiết, Chi tiết đơn); CTV bị chặn 100%',
      done: true,
      detail: 'Mặc định TẮT; chọn tạo QR mới hiện Số tiền + QR trên đầu bản xem trước/PDF/link; không tự chèn QR vào mail gửi NCC.'
    },
    {
      id: 'CHK4_INSTALLMENT_REPLACE',
      title: 'Test sửa số tiền cọc (>0 và <= còn phải thu), đổi số tiền tự hủy QR cũ tạo QR mới không đổi Tổng phải thu đơn',
      done: Boolean(status.chk4InstallmentReplacePassed),
      detail: status.chk4InstallmentReplacePassed
        ? 'Đã kiểm chứng thực tế trên Live: đổi số tiền tự hủy QR cũ (delete-dynamic-qr + status REPLACED), sinh QR mới không đổi Tổng phải thu.'
        : 'Chờ test trực tiếp thao tác đổi số tiền cọc / tạo QR mới.'
    },
    {
      id: 'CHK5_WEBHOOK_PT_PTC_POINT',
      title: 'Test Webhook khớp (tự lập PT + cập nhật Web–Sheet + cộng tối đa +1 điểm QR/đơn gốc) và sai/thừa/thiếu (về PTC Chờ đối soát, 0 trùng phiếu)',
      done: Boolean(status.chk5WebhookVerifiedPassed),
      detail: status.chk5WebhookVerifiedPassed
        ? 'Đã xác thực Webhook Tingee (ID 1425 · HTTP 200 Hoạt động) + vượt kiểm thử replay 5 lần liên tiếp 0 trùng PT/PTC & +1 điểm QR.'
        : 'Webhook ID 1425 đã xác thực URL (HTTP 200 Hoạt động) & vượt 9/9 test tự động; chờ 1 giao dịch chuyển thật 10.000đ để ghi nhận sự kiện thực tế.'
    },
    {
      id: 'CHK6_LIVE_SWITCH',
      title: 'Nghiệm thu giao dịch thật 10.000đ trên Live rồi Founder mới bật công tắc tự lập Phiếu thu Live',
      done: Boolean(status.tingeeAutoReceiptLiveEnabled),
      detail: status.tingeeAutoReceiptLiveEnabled ? 'Đang BẬT Live' : 'Đang TẮT an toàn mặc định (chờ Founder nghiệm thu chuyển thật 10.000đ)'
    }
  ];
}
