/**
 * Times Travel CTV v6.6 — Anti-KV-Flood Personal CTV OTP Gateway (functions/api/ctv-otp.js)
 * - Supports GET /api/ctv-otp?action=capabilities -> { ok: true, email: true, zalo: Boolean(...) }
 * - Supports POST /api/ctv-otp with action: 'send' | 'verify'
 * - Validates inviteCode ('TIMES160120' or active portal_ctv_invites/{CODE} via Service Account)
 * - Isolate RAM Rate-Limit + AT MOST 1 KV key `otp_gate:<targetHash>` on env.TT_SEC_KV (60s cooldown, max 5 sends / 30m, max 5 verify failures / 30m)
 * - Primary Email OTP via GAS Gmail Relay (`sendCtvOtpEmail`) + optional Zalo ZNS OTP
 * - Fallback A2 (`FALLBACK_MANUAL_VERIFY` + cooldown refund) when relay is unconfigured, throttled, or times out
 */
import {
  DEFAULT_PUBLIC_SIGNUP_CODE,
  normalizeVnPhone,
  isValidVnPhone,
  verifyTurnstile,
  getClientIp,
  sha256HexEdge,
  hmacSha256HexEdge,
  signHmacToken,
  verifyHmacToken,
  timingSafeEqualStr,
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  jsonResponse
} from '../_lib/edgeAuth.js';

const DEFAULT_CONFIG_GAS_URL = 'https://script.google.com/macros/s/AKfycbwzbNY_dWIADXQhgiltgGljh3fHMJCKL8FoJ0_XiM3FFnKwA0PBHElRF5Xe7n46ei0/exec';
const OTP_CHALLENGE_TTL_SEC = 600; // 10 minutes
const OTP_PROOF_TTL_SEC = 1800; // 30 minutes
const OTP_WINDOW_MS = 1800 * 1000; // 30 minutes
const OTP_WINDOW_SEC = 1800;
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_SENDS = 5;
const OTP_MAX_VERIFY_FAILS = 5;
const MAX_RAM_GATE_ENTRIES = 2000;

const OTP_RAM_GATE = new Map();

export function clearOtpRamCacheForTest() {
  OTP_RAM_GATE.clear();
}

function getOtpSecret(env) {
  return String(env?.OTP_HMAC_SECRET || env?.SESSION_HMAC_SECRET || env?.FB_SA_PRIVATE_KEY || '');
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

export async function computeOtpTargetHash(email, phone) {
  const normEmail = String(email || '').trim().toLowerCase();
  const normPhone = normalizeVnPhone(phone);
  return (await sha256HexEdge(`${normEmail}|${normPhone}`)).slice(0, 32);
}

export async function computeOtpCodeHash(targetHash, otpCode) {
  return sha256HexEdge(`${targetHash}:${String(otpCode || '').trim()}`);
}

function generateSixDigitOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 1000000).padStart(6, '0');
}

function setRamGate(gateKey, state) {
  if (!OTP_RAM_GATE.has(gateKey) && OTP_RAM_GATE.size >= MAX_RAM_GATE_ENTRIES) {
    const oldestKey = OTP_RAM_GATE.keys().next().value;
    if (oldestKey !== undefined) OTP_RAM_GATE.delete(oldestKey);
  }
  OTP_RAM_GATE.set(gateKey, { ...state });
}

function freshGateState(nowMs) {
  return {
    windowStartMs: nowMs,
    sendCount: 0,
    lastSentAtMs: 0,
    verifyFailures: 0
  };
}

function normalizeGateObj(raw, nowMs) {
  if (!raw || typeof raw !== 'object') return null;
  const ws = Number(raw.windowStartMs || 0);
  if (!Number.isFinite(ws) || ws <= 0 || nowMs - ws >= OTP_WINDOW_MS) {
    return null;
  }
  return {
    windowStartMs: ws,
    sendCount: Math.max(0, Number(raw.sendCount || 0)),
    lastSentAtMs: Math.max(0, Number(raw.lastSentAtMs || 0)),
    verifyFailures: Math.max(0, Number(raw.verifyFailures || 0))
  };
}

/**
 * Reads combined Isolate RAM + single KV key `otp_gate:<targetHash>`.
 * Short-circuits in RAM if already blocked (0 KV reads/writes under flood).
 */
async function readOtpGate(kv, gateKey, nowMs, { checkSendBlock = false, checkVerifyBlock = false } = {}) {
  const ramHit = normalizeGateObj(OTP_RAM_GATE.get(gateKey), nowMs);
  if (ramHit) {
    if (checkSendBlock) {
      if (ramHit.sendCount >= OTP_MAX_SENDS) return { state: ramHit, fromRamBlock: true };
      if (ramHit.lastSentAtMs > 0 && nowMs - ramHit.lastSentAtMs < OTP_COOLDOWN_MS) {
        return { state: ramHit, fromRamBlock: true };
      }
    }
    if (checkVerifyBlock && ramHit.verifyFailures >= OTP_MAX_VERIFY_FAILS) {
      return { state: ramHit, fromRamBlock: true };
    }
  }

  let kvState = null;
  if (kv && typeof kv.get === 'function') {
    try {
      const rawStr = await kv.get(gateKey);
      if (rawStr) kvState = normalizeGateObj(JSON.parse(rawStr), nowMs);
    } catch {
      kvState = null;
    }
  }

  if (!ramHit && !kvState) {
    const fresh = freshGateState(nowMs);
    return { state: fresh, fromRamBlock: false };
  }
  if (ramHit && !kvState) {
    return { state: ramHit, fromRamBlock: false };
  }
  if (!ramHit && kvState) {
    setRamGate(gateKey, kvState);
    return { state: kvState, fromRamBlock: false };
  }
  const merged = {
    windowStartMs: Math.min(ramHit.windowStartMs, kvState.windowStartMs),
    sendCount: Math.max(ramHit.sendCount, kvState.sendCount),
    lastSentAtMs: Math.max(ramHit.lastSentAtMs, kvState.lastSentAtMs),
    verifyFailures: Math.max(ramHit.verifyFailures, kvState.verifyFailures)
  };
  setRamGate(gateKey, merged);
  return { state: merged, fromRamBlock: false };
}

async function writeOtpGate(kv, gateKey, state, nowMs) {
  setRamGate(gateKey, state);
  if (!kv || typeof kv.put !== 'function') return;
  const elapsedSec = Math.max(0, Math.floor((nowMs - state.windowStartMs) / 1000));
  const ttlSec = Math.max(60, OTP_WINDOW_SEC - elapsedSec);
  await kv.put(gateKey, JSON.stringify(state), { expirationTtl: ttlSec });
}

async function validateInviteCodeEdge(rawCode, env, fetcher) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code || !/^[A-Z0-9_-]{4,32}$/.test(code)) {
    return { valid: false, error: 'INVALID_INVITE_CODE', message: 'Mã đăng ký CTV không hợp lệ.' };
  }
  if (code === DEFAULT_PUBLIC_SIGNUP_CODE) {
    return { valid: true, code, kind: 'SHARED_SIGNUP' };
  }
  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return { valid: false, error: 'INVALID_INVITE_CODE', message: 'Mã mời riêng không tồn tại hoặc chưa cấu hình xác minh.' };
  }
  try {
    const projectId = String(env.FB_PROJECT_ID || env.FIREBASE_PROJECT_ID || 'timestravelctv');
    const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    const res = await fetcher(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/portal_ctv_invites/${encodeURIComponent(code)}`,
      { headers: { Authorization: `Bearer ${saToken}` } }
    );
    if (res.status === 404 || !res.ok) {
      return { valid: false, error: 'INVALID_INVITE_CODE', message: 'Mã mời CTV không tồn tại.' };
    }
    const doc = parseFirestoreDoc(await res.json().catch(() => null));
    if (!doc) {
      return { valid: false, error: 'INVALID_INVITE_CODE', message: 'Mã mời CTV không tồn tại.' };
    }
    if (doc.active === false || String(doc.status || 'ACTIVE').toUpperCase() === 'REVOKED') {
      return { valid: false, error: 'INVITE_REVOKED', message: 'Mã mời CTV này đã bị thu hồi.' };
    }
    if (doc.expiresAt) {
      const expMs = Date.parse(String(doc.expiresAt));
      if (Number.isFinite(expMs) && Date.now() > expMs) {
        return { valid: false, error: 'INVITE_EXPIRED', message: 'Mã mời CTV này đã hết hạn.' };
      }
    }
    const maxUses = Number(doc.maxUses || 0);
    const usedCount = Number(doc.usedCount || 0);
    if (maxUses > 0 && usedCount >= maxUses) {
      return { valid: false, error: 'INVITE_MAX_USES', message: 'Mã mời CTV này đã hết lượt sử dụng.' };
    }
    return {
      valid: true,
      code,
      kind: 'PERSONAL_INVITE',
      assignedSalesEmail: String(doc.assignedSalesEmail || ''),
      assignedSalesName: String(doc.assignedSalesName || '')
    };
  } catch {
    return { valid: false, error: 'INVITE_LOOKUP_FAILED', message: 'Chưa kiểm tra được mã mời riêng. Vui lòng thử lại.' };
  }
}

function resolveGasRelayUrl(env) {
  if (env && Object.prototype.hasOwnProperty.call(env, 'GAS_WEB_APP_URL')) {
    return String(env.GAS_WEB_APP_URL || '').trim();
  }
  if (env && Object.prototype.hasOwnProperty.call(env, 'WEB_APP_URL')) {
    return String(env.WEB_APP_URL || '').trim();
  }
  return DEFAULT_CONFIG_GAS_URL;
}

async function sendViaZaloZns({ phone, otpCode, fullName, targetHash, nowSec, env, fetcher }) {
  const accessToken = String(env?.ZALO_ZNS_ACCESS_TOKEN || '').trim();
  const templateId = String(env?.ZALO_OTP_TEMPLATE_ID || '').trim();
  if (!accessToken || !templateId) {
    return { delivered: false, reason: 'ZALO_NOT_CONFIGURED' };
  }
  const timeoutMs = Math.max(1000, Number(env?.OTP_RELAY_TIMEOUT_MS || 8000));
  try {
    const res = await fetcher('https://business.openapi.zalo.me/message/template', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        access_token: accessToken
      },
      body: JSON.stringify({
        phone: '84' + phone.slice(1),
        template_id: templateId,
        template_data: {
          otp: otpCode,
          full_name: String(fullName || '').slice(0, 60) || 'CTV Times Travel'
        },
        tracking_id: `tt_otp_${nowSec}_${targetHash.slice(0, 8)}`
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const data = await res.json().catch(() => null);
    if (res.ok && (data?.error === 0 || data?.ok === true)) {
      return { delivered: true };
    }
    return { delivered: false, reason: String(data?.message || data?.error || `ZALO_HTTP_${res.status}`) };
  } catch (err) {
    return { delivered: false, reason: err?.name === 'TimeoutError' ? 'ZALO_TIMEOUT' : 'ZALO_NETWORK_ERROR' };
  }
}

async function sendViaGasEmail({ email, otpCode, fullName, nowSec, secret, env, fetcher }) {
  const gasUrl = resolveGasRelayUrl(env);
  if (!gasUrl || !/^https?:\/\//i.test(gasUrl)) {
    return { delivered: false, reason: 'EMAIL_RELAY_NOT_CONFIGURED' };
  }
  const relaySecret = String(env?.GAS_OTP_HMAC_SECRET || env?.GAS_WEBHOOK_KEY || secret);
  const sig = await hmacSha256HexEdge(`sendCtvOtpEmail|${email}|${otpCode}|${nowSec}`, relaySecret);
  const timeoutMs = Math.max(1000, Number(env?.OTP_RELAY_TIMEOUT_MS || 9000));
  const payload = {
    action: 'sendCtvOtpEmail',
    email,
    otpCode,
    fullName: String(fullName || '').trim().slice(0, 80),
    ts: nowSec,
    sig,
    ...(env?.GAS_WEBHOOK_KEY ? { webhookKey: String(env.GAS_WEBHOOK_KEY) } : {})
  };
  try {
    const res = await fetcher(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok === true && !data?.quotaExceeded) {
      return { delivered: true };
    }
    return { delivered: false, reason: String(data?.error || `GAS_HTTP_${res.status}`) };
  } catch (err) {
    return { delivered: false, reason: err?.name === 'TimeoutError' ? 'GAS_TIMEOUT' : 'GAS_NETWORK_ERROR' };
  }
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const action = String(url.searchParams.get('action') || 'capabilities').toLowerCase();
  if (action !== 'capabilities') {
    return jsonResponse({ ok: false, error: 'INVALID_ACTION' }, 400);
  }
  return jsonResponse({
    ok: true,
    email: true,
    zalo: Boolean(env?.ZALO_ZNS_ACCESS_TOKEN && env?.ZALO_OTP_TEMPLATE_ID)
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  const secret = getOtpSecret(env);
  if (!secret) {
    return jsonResponse({ ok: false, error: 'OTP_SECRET_NOT_CONFIGURED' }, 503);
  }

  const action = String(body?.action || '').trim().toLowerCase();
  if (action !== 'send' && action !== 'verify') {
    return jsonResponse({ ok: false, error: 'INVALID_ACTION' }, 400);
  }

  const email = String(body?.email || '').trim().toLowerCase();
  const phone = normalizeVnPhone(body?.phone);
  if (!isValidEmail(email)) {
    return jsonResponse({ ok: false, error: 'INVALID_EMAIL', message: 'Email đăng ký không đúng định dạng.' }, 400);
  }
  if (!isValidVnPhone(phone)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_PHONE', message: 'Số điện thoại không hợp lệ (cần chuẩn SĐT di động Việt Nam 10 số).' },
      400
    );
  }

  const targetHash = await computeOtpTargetHash(email, phone);
  const gateKey = `otp_gate:${targetHash}`;
  const nowMs = Number(context.nowMs || Date.now());
  const nowSec = Math.floor(nowMs / 1000);

  if (action === 'send') {
    const fullName = String(body?.fullName || '').trim();
    const channel = String(body?.channel || 'email').trim().toLowerCase() === 'zalo' ? 'zalo' : 'email';

    // 1. Validate invite code ('TIMES160120' or active portal_ctv_invites/{CODE})
    const inv = await validateInviteCodeEdge(body?.inviteCode, env, fetcher);
    if (!inv.valid) {
      return jsonResponse({ ok: false, error: inv.error, message: inv.message }, 403);
    }

    // 2. Verify Turnstile bot shield (skipped when TURNSTILE_SECRET_KEY is unset)
    const ip = getClientIp(request);
    const ts = await verifyTurnstile(body?.turnstileToken, ip, env?.TURNSTILE_SECRET_KEY, fetcher);
    if (!ts.ok) {
      return jsonResponse({ ok: false, error: 'TURNSTILE_FAILED', reason: ts.reason || 'BOT_CHECK_FAILED' }, 403);
    }

    // 3. Enforce Isolate RAM + single KV key rate limit (60s cooldown, max 5 sends / 30 min)
    const { state } = await readOtpGate(env?.TT_SEC_KV, gateKey, nowMs, { checkSendBlock: true });
    if (state.sendCount >= OTP_MAX_SENDS) {
      const retryAfterSec = Math.max(1, Math.ceil((state.windowStartMs + OTP_WINDOW_MS - nowMs) / 1000));
      return jsonResponse(
        {
          ok: false,
          error: 'OTP_RATE_LIMITED',
          retryAfterSec,
          message: 'Bạn đã yêu cầu gửi mã OTP quá 5 lần trong 30 phút. Vui lòng thử lại sau.'
        },
        429,
        { 'Retry-After': String(retryAfterSec) }
      );
    }
    if (state.lastSentAtMs > 0 && nowMs - state.lastSentAtMs < OTP_COOLDOWN_MS) {
      const retryAfterSec = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - (nowMs - state.lastSentAtMs)) / 1000));
      return jsonResponse(
        {
          ok: false,
          error: 'OTP_COOLDOWN',
          retryAfterSec,
          message: `Vui lòng đợi ${retryAfterSec} giây trước khi gửi lại mã OTP.`
        },
        429,
        { 'Retry-After': String(retryAfterSec) }
      );
    }

    // Tentatively reserve in Isolate RAM while attempting delivery (refunded immediately on Fallback A2!)
    const prevSendCount = state.sendCount;
    const prevLastSentAtMs = state.lastSentAtMs;
    setRamGate(gateKey, {
      ...state,
      sendCount: prevSendCount + 1,
      lastSentAtMs: nowMs
    });

    const otpCode = String(context._testFixedOtp || generateSixDigitOtp());
    const otpHash = await computeOtpCodeHash(targetHash, otpCode);
    const otpChallengeToken = await signHmacToken(
      {
        typ: 'otp_challenge',
        targetHash,
        otpHash,
        channel,
        inviteCode: inv.code,
        iat: nowSec,
        exp: nowSec + OTP_CHALLENGE_TTL_SEC
      },
      secret
    );

    const delivery = channel === 'zalo'
      ? await sendViaZaloZns({ phone, otpCode, fullName, targetHash, nowSec, env, fetcher })
      : await sendViaGasEmail({ email, otpCode, fullName, nowSec, secret, env, fetcher });

    if (!delivery.delivered) {
      // Dự phòng A2: Refund cooldown & strike so CTV is never dropped or unfairly penalized
      setRamGate(gateKey, {
        ...state,
        sendCount: prevSendCount,
        lastSentAtMs: prevLastSentAtMs
      });
      const fallbackToken = await signHmacToken(
        {
          typ: 'otp_fallback',
          manualVerify: true,
          targetHash,
          email,
          phone,
          channel,
          inviteCode: inv.code,
          reason: delivery.reason || 'RELAY_BUSY',
          iat: nowSec,
          exp: nowSec + OTP_PROOF_TTL_SEC
        },
        secret
      );
      return jsonResponse({
        ok: true,
        deliveryStatus: 'FALLBACK_MANUAL_VERIFY',
        fallbackToken,
        channel,
        inviteCode: inv.code,
        message: 'Hệ thống gửi mã tự động đang bận. Bạn có thể hoàn tất gửi hồ sơ để Quản trị viên đối chiếu SĐT/Zalo và duyệt mở quyền.'
      });
    }

    // Persist cooldown & send count to single KV key `otp_gate:<targetHash>`
    const nextState = {
      ...state,
      sendCount: prevSendCount + 1,
      lastSentAtMs: nowMs
    };
    await writeOtpGate(env?.TT_SEC_KV, gateKey, nextState, nowMs);

    return jsonResponse({
      ok: true,
      deliveryStatus: 'SENT',
      channel,
      inviteCode: inv.code,
      expiresInSec: OTP_CHALLENGE_TTL_SEC,
      cooldownSec: 60,
      otpChallengeToken,
      message: channel === 'zalo'
        ? 'Đã gửi mã OTP 6 chữ số qua Zalo. Vui lòng nhập mã trong vòng 10 phút.'
        : `Đã gửi mã OTP 6 chữ số tới ${email}. Vui lòng kiểm tra hộp thư đến hoặc Spam.`
    });
  }

  // action === 'verify'
  const otpCode = String(body?.otpCode || '').trim();
  if (!/^\d{6}$/.test(otpCode)) {
    return jsonResponse({ ok: false, verified: false, error: 'INVALID_OTP_FORMAT', message: 'Mã OTP phải gồm đúng 6 chữ số.' }, 400);
  }

  const { state } = await readOtpGate(env?.TT_SEC_KV, gateKey, nowMs, { checkVerifyBlock: true });
  if (state.verifyFailures >= OTP_MAX_VERIFY_FAILS) {
    const retryAfterSec = Math.max(1, Math.ceil((state.windowStartMs + OTP_WINDOW_MS - nowMs) / 1000));
    return jsonResponse(
      {
        ok: false,
        verified: false,
        error: 'OTP_VERIFY_LOCKED',
        retryAfterSec,
        message: 'Bạn đã nhập sai mã OTP quá 5 lần. Vui lòng thử lại sau 30 phút.'
      },
      429,
      { 'Retry-After': String(retryAfterSec) }
    );
  }

  const challenge = await verifyHmacToken(String(body?.otpChallengeToken || ''), secret, nowSec);
  if (!challenge || challenge.typ !== 'otp_challenge' || Number(challenge.exp || 0) < nowSec) {
    return jsonResponse(
      {
        ok: false,
        verified: false,
        error: 'INVALID_OR_EXPIRED_CHALLENGE',
        message: 'Mã OTP đã hết hạn hoặc phiên xác thực không hợp lệ. Vui lòng bấm gửi lại mã OTP.'
      },
      401
    );
  }

  if (!timingSafeEqualStr(String(challenge.targetHash || ''), targetHash)) {
    return jsonResponse(
      {
        ok: false,
        verified: false,
        error: 'TARGET_MISMATCH',
        message: 'Email hoặc Số điện thoại không khớp với mã OTP đã gửi.'
      },
      401
    );
  }

  const candidateHash = await computeOtpCodeHash(targetHash, otpCode);
  if (!timingSafeEqualStr(candidateHash, String(challenge.otpHash || ''))) {
    const nextFails = state.verifyFailures + 1;
    const nextState = { ...state, verifyFailures: nextFails };
    await writeOtpGate(env?.TT_SEC_KV, gateKey, nextState, nowMs);
    const remaining = Math.max(0, OTP_MAX_VERIFY_FAILS - nextFails);
    return jsonResponse(
      {
        ok: false,
        verified: false,
        error: remaining === 0 ? 'OTP_VERIFY_LOCKED' : 'INVALID_OTP',
        remaining,
        message: remaining > 0
          ? `Mã OTP chưa đúng (còn ${remaining} lần thử).`
          : 'Đã tạm khóa xác thực OTP 30 phút do nhập sai quá 5 lần.'
      },
      remaining === 0 ? 429 : 401
    );
  }

  if (state.verifyFailures > 0) {
    const clearedState = { ...state, verifyFailures: 0 };
    await writeOtpGate(env?.TT_SEC_KV, gateKey, clearedState, nowMs);
  }

  const otpProofToken = await signHmacToken(
    {
      typ: 'otp_proof',
      verified: true,
      targetHash,
      email,
      phone,
      channel: String(challenge.channel || 'email'),
      inviteCode: String(challenge.inviteCode || DEFAULT_PUBLIC_SIGNUP_CODE),
      iat: nowSec,
      exp: nowSec + OTP_PROOF_TTL_SEC
    },
    secret
  );

  return jsonResponse({
    ok: true,
    verified: true,
    channel: String(challenge.channel || 'email'),
    inviteCode: String(challenge.inviteCode || DEFAULT_PUBLIC_SIGNUP_CODE),
    otpProofToken
  });
}
