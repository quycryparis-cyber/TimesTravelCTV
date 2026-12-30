/**
 * Times Travel CTV v6.8.11 — Anti-KV-Flood Personal CTV OTP Gateway (functions/api/ctv-otp.js)
 * - Supports GET /api/ctv-otp?action=capabilities -> { ok: true, email: true, zalo: Boolean(...), zaloPilotSim: Boolean(...), challengeTtlSec: 900, cooldownSec: 60 }
 * - Supports POST /api/ctv-otp with action: 'send' | 'verify'
 * - Validates optional staffCode / inviteCode (active staff referral code or portal_ctv_invites/{CODE}; empty -> pending approval; shared quick access codes rejected)
 * - Isolate RAM Rate-Limit + KV `otp_gate:<targetHash>` (60s cooldown, max 5 sends / 30m, max 5 verify failures / 30m) + KV `otp_active:<phoneHash>` activeNonce (invalidates prior OTP immediately on resend)
 * - Zalo OTP 0đ Pilot mode (`channel: 'zalo_pilot_sim'`, `deliveryMode: 'PILOT_SIMULATED'`) when ZALO_ZNS_ACCESS_TOKEN is unset; NEVER substitutes Email/SMS for Zalo phone verification; NEVER leaks OTP in Production live
 * - Fallback (`FALLBACK_MANUAL_VERIFY` + `phoneVerificationStatus: 'PENDING_PHONE_VERIFY'` + cooldown refund) when Zalo ZNS delivery fails
 */
import {
  AUTO_REVOKE_PROTECTED_EMAILS,
  DEFAULT_QUICK_ACCESS_CODE,
  FOUNDER_PAIR_EMAILS,
  REVOKED_ACCESS_CODES,
  deriveStaffCodeFromEmail,
  deriveLegacyStaffCode8FromEmail,
  isAutoRevokeProtectedEmail,
  isValidPrimaryStaffReferralCode7,
  resolveStaffCodeAssignments,
  normalizeStaffCodeInput,
  isValidStaffCodeFormat,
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
  resolveActiveDataEnvCachedEdge,
  parseFirestoreDoc,
  jsonResponse
} from '../_lib/edgeAuth.js';
import { resolveOpsActor } from '../_lib/opsFirestore.js';

export { AUTO_REVOKE_PROTECTED_EMAILS, FOUNDER_PAIR_EMAILS, isAutoRevokeProtectedEmail };
export const REVOKED_STAFF_CODES = new Set(['DDOMICE', 'DDOMICEH']);

const DEPARTED_STAFF_EMAILS = new Set(['ddomicehn@timestravel.vn']);
const FOUNDER_PAIR_SET = new Set(FOUNDER_PAIR_EMAILS);

export const DEFAULT_ACTIVE_STAFF_CODES = Object.freeze({
  BOOKTIM: Object.freeze({ code: 'BOOKTIM', legacyCode: 'BOOKTIME', staffId: 'NV001', email: 'book.timestravel@gmail.com', name: 'Mai Khánh Linh', role: 'Founder & DOS' }),
  PHAMHUY: Object.freeze({ code: 'PHAMHUY', legacyCode: 'CEO', staffId: 'NV002', email: 'ceo@timestravel.vn', name: 'Phạm Quang Huy', role: 'CEO' }),
  PTHAOPT: Object.freeze({ code: 'PTHAOPT', legacyCode: 'SMPT', staffId: 'NV003', email: 'smpt@timestravel.vn', name: 'Kiều Phương Thảo', role: 'Sales Manager' }),
  SALES06: Object.freeze({ code: 'SALES06', staffId: 'NV004', email: 'sales06@timestravel.vn', name: 'Phùng Đức Toàn', role: 'Sales Executive' }),
  DIEUHAN: Object.freeze({ code: 'DIEUHAN', legacyCode: 'DIEUHANH', staffId: 'NV005', email: 'dieuhanh.timestravel@gmail.com', name: 'Nguyễn Thị Lan Anh', role: 'Accountant' }),
  TIMESTR: Object.freeze({ code: 'TIMESTR', legacyCode: 'TIMESTRA', staffId: 'NV006', email: 'timestravelvietnam@gmail.com', name: 'Đỗ Thị Bích Thơm', role: 'Accountant' }),
  PLINHAD: Object.freeze({ code: 'PLINHAD', legacyCode: 'ADOS', staffId: 'NV007', email: 'ados@timestravel.vn', name: 'Nguyễn Thị Phương Linh', role: 'AGM' }),
  SALES08: Object.freeze({ code: 'SALES08', staffId: 'NV008', email: 'sales08@timestravel.vn', name: 'Nguyễn Thị Hồng Hoa (Ngọc Hoa)', role: 'Sales Executive & Ticketing' }),
  NGOCBIC: Object.freeze({ code: 'NGOCBIC', legacyCode: 'OP', staffId: 'NV009', email: 'op@timestravel.vn', name: 'Nguyễn Thị Ngọc Bích', role: 'OP' }),
  SALES17: Object.freeze({ code: 'SALES17', staffId: 'NV010', email: 'sales17@timestravel.vn', name: 'Đỗ Khánh Huyền', role: 'Sales Executive' }),
  TOUROPE: Object.freeze({ code: 'TOUROPE', legacyCode: 'TOUROPER', staffId: 'NV011', email: 'touroperators@timestravel.vn', name: 'Lê Ngọc Trúc Quỳnh', role: 'Tour Operator' }),
  SALES10: Object.freeze({ code: 'SALES10', staffId: 'NV012', email: 'sales10@timestravel.vn', name: 'Nguyễn Minh Thắng', role: 'Sales Executive' }),
  GIANGDN: Object.freeze({ code: 'GIANGDN', legacyCode: 'SMDN', staffId: 'NV013', email: 'smdn@timestravel.vn', name: 'Nguyễn Thị Kiều Giang', role: 'Sales Manager' }),
  SALES12: Object.freeze({ code: 'SALES12', staffId: 'NV014', email: 'sales12@timestravel.vn', name: 'Nguyễn Thị Lệ Trinh', role: 'Sales Executive' }),
  SALES20: Object.freeze({ code: 'SALES20', staffId: 'NV015', email: 'sales20@timestravel.vn', name: 'Võ Tấn Hà Tiên', role: 'Sales Executive' }),
  SALES23: Object.freeze({ code: 'SALES23', staffId: 'NV016', email: 'sales23@timestravel.vn', name: 'Vũ Thị Minh Anh', role: 'Sales Executive' }),
  CHINHHN: Object.freeze({ code: 'CHINHHN', legacyCode: 'CEOHN', staffId: 'NV020', email: 'ceohn@timestravel.vn', name: 'Bùi Thị Thúy Chinh', role: 'Director of Sales' }),
  TRANGHN: Object.freeze({ code: 'TRANGHN', legacyCode: 'SMHN', staffId: 'NV021', email: 'smhn@timestravel.vn', name: 'Hoa Hồng Trang', role: 'Sales Manager' }),
  SALES1T: Object.freeze({ code: 'SALES1T', legacyCode: 'SALES1TI', staffId: 'NV022', email: 'sales1timestravelhn@gmail.com', name: 'Nguyễn Ngọc Linh', role: 'Sales Executive' }),
  TTNV023: Object.freeze({ code: 'TTNV023', staffId: 'NV023', email: 'micehn@timestravel.vn', name: 'Đỗ Hải Anh', role: 'Sales Executive' }),
  SALES18: Object.freeze({ code: 'SALES18', staffId: 'NV024', email: 'sales18timestravelhn@gmail.com', name: 'Nguyễn Thị Thu Hiền', role: 'Sales Executive' })
});

export const LEGACY_STAFF_CODE_ALIASES = Object.freeze({
  BOOKTIME: 'BOOKTIM',
  FOUNDER: 'BOOKTIM',
  DIEUHANH: 'DIEUHAN',
  TIMESTRA: 'TIMESTR',
  TOUROPER: 'TOUROPE',
  SALES1TI: 'SALES1T',
  CEO: 'PHAMHUY',
  OP: 'NGOCBIC',
  SMPT: 'PTHAOPT',
  ADOS: 'PLINHAD',
  SMDN: 'GIANGDN',
  CEOHN: 'CHINHHN',
  SMHN: 'TRANGHN'
});

const DEFAULT_CONFIG_GAS_URL = 'https://script.google.com/macros/s/AKfycbwzbNY_dWIADXQhgiltgGljh3fHMJCKL8FoJ0_XiM3FFnKwA0PBHElRF5Xe7n46ei0/exec';
export const OTP_CHALLENGE_TTL_SEC = 900; // 15 minutes
export const OTP_COOLDOWN_SEC = 60; // 60 seconds
const OTP_PROOF_TTL_SEC = 1800; // 30 minutes
const OTP_WINDOW_MS = 1800 * 1000; // 30 minutes
const OTP_WINDOW_SEC = 1800;
const OTP_COOLDOWN_MS = OTP_COOLDOWN_SEC * 1000;
const OTP_MAX_SENDS = 5;
const OTP_MAX_VERIFY_FAILS = 5;
const OTP_PHONE_15M_MAX = 3;
const OTP_PHONE_24H_MAX = 5;
const OTP_IP_15M_MAX = 5;
const OTP_IP_24H_MAX = 15;
const OTP_15M_MS = 15 * 60 * 1000;
const OTP_24H_MS = 24 * 60 * 60 * 1000;
const OTP_24H_SEC = 24 * 60 * 60;
const OTP_MIN_FORM_DWELL_MS = 1200;
const MAX_RAM_GATE_ENTRIES = 2000;

const OTP_RAM_GATE = new Map();
const OTP_ACTIVE_NONCE_RAM = new Map();
const OTP_SHIELD_RAM = new Map();

export function clearOtpRamCacheForTest() {
  OTP_RAM_GATE.clear();
  OTP_ACTIVE_NONCE_RAM.clear();
  OTP_SHIELD_RAM.clear();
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

export async function computePhoneHash(phone) {
  const normPhone = normalizeVnPhone(phone);
  return (await sha256HexEdge(`phone:${normPhone}`)).slice(0, 32);
}

export async function computeOtpCodeHash(targetHash, otpCode) {
  return sha256HexEdge(`${targetHash}:${String(otpCode || '').trim()}`);
}

function generateSixDigitOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 1000000).padStart(6, '0');
}

function generateActiveOtpNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function writeActiveOtpNonce(kv, activeKey, nonce, nowMs, phoneShieldObj = null) {
  const existing = OTP_ACTIVE_NONCE_RAM.get(activeKey);
  const payload = {
    nonce,
    expMs: nowMs + OTP_CHALLENGE_TTL_SEC * 1000,
    ...(phoneShieldObj ? { phoneShield: phoneShieldObj } : (existing?.phoneShield ? { phoneShield: existing.phoneShield } : {}))
  };
  if (!OTP_ACTIVE_NONCE_RAM.has(activeKey) && OTP_ACTIVE_NONCE_RAM.size >= MAX_RAM_GATE_ENTRIES) {
    const oldestKey = OTP_ACTIVE_NONCE_RAM.keys().next().value;
    if (oldestKey !== undefined) OTP_ACTIVE_NONCE_RAM.delete(oldestKey);
  }
  OTP_ACTIVE_NONCE_RAM.set(activeKey, payload);
  if (kv && typeof kv.put === 'function') {
    await kv.put(activeKey, phoneShieldObj ? JSON.stringify({ nonce, phoneShield: phoneShieldObj }) : nonce, {
      expirationTtl: phoneShieldObj ? OTP_24H_SEC : OTP_CHALLENGE_TTL_SEC
    });
  }
}

async function readActiveOtpNonce(kv, activeKey, nowMs) {
  if (kv && typeof kv.get === 'function') {
    try {
      const kvVal = await kv.get(activeKey);
      if (kvVal) {
        const s = String(kvVal).trim();
        if (s.startsWith('{')) {
          const parsed = JSON.parse(s);
          if (parsed?.nonce) return String(parsed.nonce).trim();
        }
        return s;
      }
    } catch {
      // Fall through to isolate RAM cache on transient KV read error
    }
  }
  const hit = OTP_ACTIVE_NONCE_RAM.get(activeKey);
  if (!hit) return '';
  if (nowMs > hit.expMs) {
    OTP_ACTIVE_NONCE_RAM.delete(activeKey);
    return '';
  }
  return String(hit.nonce || '');
}

function hasZaloLiveCredentials(env, kvHasToken = false) {
  const tpl = String(env?.ZALO_OTP_TEMPLATE_ID || '').trim();
  if (!tpl) return false;
  if (String(env?.ZALO_ZNS_ACCESS_TOKEN || '').trim()) return true;
  if (kvHasToken && String(env?.ZALO_APP_ID || '').trim() && String(env?.ZALO_APP_SECRET || '').trim()) return true;
  return Boolean(
    String(env?.ZALO_APP_ID || '').trim()
    && String(env?.ZALO_APP_SECRET || '').trim()
    && String(env?.ZALO_ZNS_REFRESH_TOKEN || '').trim()
  );
}

async function readKvZaloTokenStatus(env) {
  const kv = env?.TT_SEC_KV;
  if (!kv || typeof kv.get !== 'function') return { hasToken: false, oaId: '' };
  try {
    const raw = await kv.get('zalo_oa_token_v4');
    if (!raw) return { hasToken: false, oaId: '' };
    const parsed = JSON.parse(raw);
    const hasToken = Boolean(parsed && (parsed.refreshToken || parsed.accessToken));
    return { hasToken, oaId: String(parsed?.oaId || '') };
  } catch {
    return { hasToken: false, oaId: '' };
  }
}

/**
 * 3-Dimensional Anti-Spam Shield (Per-Phone & Per-IP, 15m + 24h rolling counters in RAM + TT_SEC_KV).
 */
async function checkAndReadMultiDimShield(kv, shieldKey, nowMs, { max15m, max24h, cooldownMs = 0 }) {
  const normalizeShield = (raw) => {
    if (!raw || typeof raw !== 'object') return null;
    const dayStart = Number(raw.dayStartMs || 0);
    const shortStart = Number(raw.shortStartMs || 0);
    const inDay = Number.isFinite(dayStart) && dayStart > 0 && (nowMs - dayStart < OTP_24H_MS);
    const inShort = Number.isFinite(shortStart) && shortStart > 0 && (nowMs - shortStart < OTP_15M_MS);
    if (!inDay && !inShort) return null;
    return {
      dayStartMs: inDay ? dayStart : nowMs,
      dayCount: inDay ? Math.max(0, Number(raw.dayCount || 0)) : 0,
      shortStartMs: inShort ? shortStart : nowMs,
      shortCount: inShort ? Math.max(0, Number(raw.shortCount || 0)) : 0,
      lastSentAtMs: Math.max(0, Number(raw.lastSentAtMs || 0))
    };
  };

  let state = normalizeShield(OTP_SHIELD_RAM.get(shieldKey));
  if (!state && kv && typeof kv.get === 'function') {
    try {
      const rawStr = await kv.get(shieldKey);
      if (rawStr) state = normalizeShield(JSON.parse(rawStr));
    } catch {
      state = null;
    }
  }
  if (!state) {
    state = { dayStartMs: nowMs, dayCount: 0, shortStartMs: nowMs, shortCount: 0, lastSentAtMs: 0 };
  }

  if (cooldownMs > 0 && state.lastSentAtMs > 0 && (nowMs - state.lastSentAtMs < cooldownMs)) {
    return {
      blocked: true,
      code: 'OTP_COOLDOWN',
      retryAfterSec: Math.max(1, Math.ceil((cooldownMs - (nowMs - state.lastSentAtMs)) / 1000)),
      state
    };
  }
  if (state.shortCount >= max15m) {
    return {
      blocked: true,
      code: 'OTP_SHORT_WINDOW_LIMIT',
      retryAfterSec: Math.max(1, Math.ceil((state.shortStartMs + OTP_15M_MS - nowMs) / 1000)),
      state
    };
  }
  if (state.dayCount >= max24h) {
    return {
      blocked: true,
      code: 'OTP_DAILY_LIMIT',
      retryAfterSec: Math.max(1, Math.ceil((state.dayStartMs + OTP_24H_MS - nowMs) / 1000)),
      state
    };
  }
  return { blocked: false, state };
}

async function incrementMultiDimShield(kv, shieldKey, prevState, nowMs, { persistToKv = false } = {}) {
  const next = {
    dayStartMs: (nowMs - prevState.dayStartMs < OTP_24H_MS) ? prevState.dayStartMs : nowMs,
    dayCount: ((nowMs - prevState.dayStartMs < OTP_24H_MS) ? prevState.dayCount : 0) + 1,
    shortStartMs: (nowMs - prevState.shortStartMs < OTP_15M_MS) ? prevState.shortStartMs : nowMs,
    shortCount: ((nowMs - prevState.shortStartMs < OTP_15M_MS) ? prevState.shortCount : 0) + 1,
    lastSentAtMs: nowMs
  };
  if (!OTP_SHIELD_RAM.has(shieldKey) && OTP_SHIELD_RAM.size >= MAX_RAM_GATE_ENTRIES) {
    const oldest = OTP_SHIELD_RAM.keys().next().value;
    if (oldest !== undefined) OTP_SHIELD_RAM.delete(oldest);
  }
  OTP_SHIELD_RAM.set(shieldKey, next);
  if (persistToKv && kv && typeof kv.put === 'function') {
    const elapsedSec = Math.max(0, Math.floor((nowMs - next.dayStartMs) / 1000));
    await kv.put(shieldKey, JSON.stringify(next), { expirationTtl: Math.max(60, OTP_24H_SEC - elapsedSec) }).catch(() => {});
  }
  return next;
}

/**
 * Pre-ZNS Duplicate-Phone Check against ops_lookup_index/phone__<normPhone> (saves ZNS cost on already-registered phones).
 */
async function isPhoneAlreadyRegisteredActiveCtv(normPhone, env, fetcher = fetch) {
  if (!normPhone || !env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) return false;
  try {
    const projectId = String(env?.FB_PROJECT_ID || env?.FIREBASE_PROJECT_ID || 'timestravelctv');
    const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    const docId = `phone__${normPhone.replace(/\D/g, '')}`;
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/ops_lookup_index/${encodeURIComponent(docId)}`;
    const res = await fetcher(url, { method: 'GET', headers: { Authorization: `Bearer ${saToken}` } });
    if (!res.ok) return false;
    const doc = parseFirestoreDoc(await res.json().catch(() => null));
    if (!doc || doc.active === false) return false;
    const st = String(doc.status || 'ACTIVE').trim().toUpperCase();
    if (st === 'INACTIVE' || st === 'DELETED' || st === 'REJECTED') return false;
    return Boolean(doc.ctvUid || doc.activeCtvUid || doc.ownerUid || (Array.isArray(doc.profiles) && doc.profiles.some((p) => p && p.active !== false && (p.ctvUid || p.uid))));
  } catch {
    return false;
  }
}

/**
 * Resolves fresh Zalo OA v4 access_token with automatic OAuth refresh_token rotation cached in TT_SEC_KV.
 */
async function resolveZaloZnsAccessToken(env, kv, fetcher = fetch, { forceRefresh = false, nowMs = Date.now() } = {}) {
  const staticToken = String(env?.ZALO_ZNS_ACCESS_TOKEN || '').trim();
  const appId = String(env?.ZALO_APP_ID || '').trim();
  const appSecret = String(env?.ZALO_APP_SECRET || '').trim();
  const envRefresh = String(env?.ZALO_ZNS_REFRESH_TOKEN || '').trim();

  let cached = null;
  if (kv && typeof kv.get === 'function') {
    try {
      const raw = await kv.get('zalo_oa_token_v4');
      if (raw) cached = JSON.parse(raw);
    } catch {
      cached = null;
    }
  }

  if (!forceRefresh && cached?.accessToken && Number(cached.expiresAtMs || 0) > nowMs + 300_000) {
    return String(cached.accessToken);
  }

  const refreshTok = String(cached?.refreshToken || envRefresh || '').trim();
  if (appId && appSecret && refreshTok) {
    try {
      const formBody = new URLSearchParams({
        app_id: appId,
        refresh_token: refreshTok,
        grant_type: 'refresh_token'
      });
      const res = await fetcher('https://oauth.zaloapp.com/v4/oa/access_token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          secret_key: appSecret
        },
        body: formBody.toString()
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.access_token) {
        const expSec = Math.max(3600, Number(data.expires_in) || 90000);
        const nextCache = {
          accessToken: String(data.access_token),
          refreshToken: String(data.refresh_token || refreshTok),
          expiresAtMs: nowMs + expSec * 1000,
          updatedAt: new Date(nowMs).toISOString()
        };
        if (kv && typeof kv.put === 'function') {
          await kv.put('zalo_oa_token_v4', JSON.stringify(nextCache), { expirationTtl: 90 * 24 * 3600 }).catch(() => {});
        }
        return nextCache.accessToken;
      }
    } catch {
      // Fall through to static token if refresh failed
    }
  }
  return staticToken;
}

function isExplicitZaloPilotMode(env) {
  const explicitPilot = String(env?.ZALO_OTP_PILOT_MODE || env?.OTP_PILOT_MODE || '').trim().toLowerCase();
  return ['1', 'true', 'pilot', 'sim'].includes(explicitPilot);
}

function isProductionTimestravelHost(request) {
  try {
    const host = new URL(request.url).hostname.toLowerCase();
    return host === 'ctv.timestravel.vn' || host.endsWith('.timestravel.vn');
  } catch {
    return false;
  }
}

function isLocalOrPreviewHost(request) {
  try {
    const host = new URL(request.url).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.pages.dev');
  } catch {
    return false;
  }
}

export function resolveOtpDataEnv(request, env, opts = {}) {
  const rawEnvVals = [env?.DATA_ENV, env?.APP_ENV, env?.ENVIRONMENT]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);
  if (rawEnvVals.some((v) => v === 'live' || v === 'production' || v === 'prod')) {
    return 'live';
  }
  const explicitPilot = isExplicitZaloPilotMode(env);
  const isProdHost = isProductionTimestravelHost(request);
  const effectiveZaloLive = typeof opts.zaloLive === 'boolean'
    ? opts.zaloLive
    : hasZaloLiveCredentials(env, Boolean(opts.kvHasToken));
  const cfgActiveEnv = String(opts.configActiveDataEnv || '').trim().toLowerCase();

  // Production Live Guard: on ctv.timestravel.vn / *.timestravel.vn, when real Zalo ZNS
  // credentials are active OR ops_system_config/default.activeDataEnv === 'live' and explicit
  // Zalo pilot mode is NOT turned on ('off'/empty), ALWAYS resolve 'live' — never let
  // unrelated OPS_GMAIL_SEND_MODE='preview_only' or lingering legacy DATA_ENV='pilot' downgrade OTP.
  if (!explicitPilot && isProdHost && (effectiveZaloLive || cfgActiveEnv === 'live')) {
    return 'live';
  }
  if (!explicitPilot && cfgActiveEnv === 'live' && !isLocalOrPreviewHost(request)) {
    return 'live';
  }

  if (rawEnvVals.some((v) => ['pilot', 'dev', 'development', 'preview', 'staging', 'test'].includes(v))) {
    return 'pilot';
  }
  const gmailMode = String(env?.OPS_GMAIL_SEND_MODE || '').trim().toLowerCase();
  if ((gmailMode === 'preview_only' || gmailMode === 'pilot') && !effectiveZaloLive && !isProdHost) {
    return 'pilot';
  }
  if (explicitPilot) {
    return 'pilot';
  }
  if (isProdHost) {
    return 'live';
  }
  if (isLocalOrPreviewHost(request)) {
    return 'pilot';
  }
  return 'pilot';
}

export function isZaloPilotSimEnabled(request, env, rawChannel = '', opts = {}) {
  const effectiveZaloLive = typeof opts.zaloLive === 'boolean'
    ? opts.zaloLive
    : hasZaloLiveCredentials(env, Boolean(opts.kvHasToken));
  // Hard production guard (#3.1 B): NEVER simulate or expose OTP when live ZNS credentials are configured
  if (String(env?.ZALO_ZNS_ACCESS_TOKEN || '').trim() || effectiveZaloLive) {
    return false;
  }
  // Hard Fail-Closed on Live: NEVER allow pilot_sim on Live, EVEN IF client sends channel='zalo_pilot_sim'
  if (resolveOtpDataEnv(request, env, { ...opts, zaloLive: effectiveZaloLive }) === 'live') {
    return false;
  }
  const explicitFlag = String(env?.ZALO_OTP_PILOT_MODE || env?.OTP_PILOT_MODE || '').trim().toLowerCase();
  if (['0', 'false', 'off', 'disabled'].includes(explicitFlag)) return false;
  if (['1', 'true', 'pilot', 'sim'].includes(explicitFlag)) return true;
  const appEnv = String(env?.APP_ENV || env?.DATA_ENV || env?.ENVIRONMENT || '').trim().toLowerCase();
  if (['pilot', 'dev', 'development', 'preview', 'staging', 'test'].includes(appEnv)) return true;
  if (rawChannel === 'zalo_pilot_sim') return true;
  if (isLocalOrPreviewHost(request)) {
    return true;
  }
  return false;
}

export async function resolveOtpRuntimeEnv(request, env, fetcher = fetch, { rawChannel = 'zalo', skipKv = false } = {}) {
  const kvTokenInfo = skipKv ? { hasToken: false, oaId: '' } : await readKvZaloTokenStatus(env);
  const zaloLive = hasZaloLiveCredentials(env, kvTokenInfo.hasToken);
  let configActiveDataEnv = '';
  let dataEnv = resolveOtpDataEnv(request, env, {
    zaloLive,
    kvHasToken: kvTokenInfo.hasToken,
    configActiveDataEnv
  });
  if (
    dataEnv !== 'live'
    && !isExplicitZaloPilotMode(env)
    && !isLocalOrPreviewHost(request)
    && env?.FB_SA_CLIENT_EMAIL
    && env?.FB_SA_PRIVATE_KEY
  ) {
    configActiveDataEnv = await resolveActiveDataEnvCachedEdge(env, fetcher).catch(() => '');
    if (configActiveDataEnv === 'live') {
      dataEnv = resolveOtpDataEnv(request, env, {
        zaloLive,
        kvHasToken: kvTokenInfo.hasToken,
        configActiveDataEnv
      });
    }
  }
  const zaloPilotSim = isZaloPilotSimEnabled(request, env, rawChannel, {
    zaloLive,
    kvHasToken: kvTokenInfo.hasToken,
    configActiveDataEnv
  });
  return {
    kvTokenInfo,
    zaloLive,
    dataEnv,
    zaloPilotSim,
    pilotSimBannedOnLive: dataEnv === 'live'
  };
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

function isValidReferralCodeAlnum2To32(raw) {
  return /^[A-Z0-9]{2,32}$/.test(normalizeStaffCodeInput(raw));
}

export async function lookupStaffCodeEdge(rawCode, env, fetcher = fetch) {
  const code = normalizeStaffCodeInput(rawCode);
  if (!code) {
    return { valid: true, code: '', kind: 'NO_STAFF_CODE', staff: null };
  }
  if (
    timingSafeEqualStr(code, DEFAULT_QUICK_ACCESS_CODE)
    || REVOKED_ACCESS_CODES.some((rev) => timingSafeEqualStr(code, rev))
  ) {
    return {
      valid: false,
      status: 400,
      error: 'INVALID_STAFF_CODE',
      reason: 'SHARED_ACCESS_CODE_NOT_ALLOWED',
      message: 'Đây là mã truy cập chung, không phải mã giới thiệu nhân viên. Vui lòng sửa lại mã nhân viên hoặc để trống ô này để đăng ký chờ Quản trị viên duyệt.'
    };
  }
  if (!isValidStaffCodeFormat(code)) {
    return {
      valid: false,
      status: 400,
      error: 'INVALID_STAFF_CODE',
      reason: 'INVALID_FORMAT',
      message: 'Mã nhân viên không đúng định dạng (2–32 ký tự chữ, số, gạch ngang hoặc gạch dưới).'
    };
  }
  if (REVOKED_STAFF_CODES.has(code)) {
    return {
      valid: false,
      status: 400,
      error: 'INVALID_STAFF_CODE',
      reason: 'STAFF_DEPARTED',
      message: 'Mã nhân viên này không còn hiệu lực (nhân sự đã nghỉ việc).'
    };
  }

  const mgtGovernedEmails = new Set();
  const mgtGovernedStaffIds = new Set();
  const hasSa = Boolean(env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY);
  if (hasSa) {
    try {
      const projectId = String(env.FB_PROJECT_ID || env.FIREBASE_PROJECT_ID || 'timestravelctv');
      const fsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
      const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);

      // 1. Direct lookup in portal_staff_codes/{CODE}
      const scRes = await fetcher(`${fsBase}/portal_staff_codes/${encodeURIComponent(code)}`, {
        headers: { Authorization: `Bearer ${saToken}` }
      });
      if (scRes.ok) {
        const doc = parseFirestoreDoc(await scRes.json().catch(() => null));
        if (doc) {
          const docEmail = String(doc.email || doc.staffEmail || '').trim().toLowerCase();
          const docStatus = String(doc.status || 'ACTIVE').trim().toUpperCase();
          const docSource = String(doc.source || '').trim().toLowerCase();
          const docStaffId = String(doc.staffId || '').trim().toUpperCase();
          const isRevokedOrLocked = (
            doc.active === false
            || doc.departed === true
            || docStatus === 'REVOKED'
            || docStatus === 'LOCKED'
            || docStatus === 'INACTIVE'
            || docStatus === 'TẠM KHÓA'
            || docStatus === 'TAM_KHOA'
            || docStatus === 'KHÓA'
            || DEPARTED_STAFF_EMAILS.has(docEmail)
          );
          if (isRevokedOrLocked) {
            return {
              valid: false,
              status: 400,
              error: 'INVALID_STAFF_CODE',
              reason: (doc.departed === true || DEPARTED_STAFF_EMAILS.has(docEmail))
                ? 'STAFF_DEPARTED'
                : (docStatus === 'LOCKED' || docStatus === 'TẠM KHÓA' || docStatus === 'TAM_KHOA' || docStatus === 'KHÓA'
                  ? 'STAFF_CODE_LOCKED'
                  : 'STAFF_CODE_REVOKED'),
              message: 'Mã nhân viên này đã ngừng hoạt động, bị tạm khóa hoặc đã được thay đổi.'
            };
          }
          if (doc.emailVerified === false) {
            return {
              valid: false,
              status: 400,
              error: 'INVALID_STAFF_CODE',
              reason: 'EMAIL_NOT_VERIFIED',
              message: 'Email nhân sự chưa được xác minh nên mã nhân viên chưa có hiệu lực.'
            };
          }
          const rawCand = normalizeStaffCodeInput(doc.canonicalCode || doc.primaryCode || doc.code || code);
          let canonicalCode = '';
          if (docSource === 'ma_gioi_thieu_tab') {
            canonicalCode = rawCand || code;
          } else {
            const mappedCand = LEGACY_STAFF_CODE_ALIASES[rawCand] || rawCand;
            canonicalCode = (isValidReferralCodeAlnum2To32(mappedCand) ? mappedCand : '')
              || (isValidPrimaryStaffReferralCode7(mappedCand) ? mappedCand : '')
              || LEGACY_STAFF_CODE_ALIASES[code]
              || deriveStaffCodeFromEmail(docEmail)
              || mappedCand
              || code;
          }
          const rawLegacy = docSource === 'ma_gioi_thieu_tab'
            ? normalizeStaffCodeInput(doc.legacyCode || (canonicalCode !== code ? code : ''))
            : normalizeStaffCodeInput(
              doc.legacyCode || (canonicalCode !== code ? code : deriveLegacyStaffCode8FromEmail(docEmail))
            );
          const legacyCode = rawLegacy && rawLegacy !== canonicalCode ? rawLegacy : '';
          const isLegacyAlias = canonicalCode !== code;
          return {
            valid: true,
            code: canonicalCode,
            matchedCode: code,
            isLegacyAlias,
            kind: 'STAFF_CODE',
            staff: {
              code: canonicalCode,
              legacyCode,
              staffId: docStaffId,
              email: docEmail,
              name: String(doc.name || doc.staffName || docEmail || canonicalCode).trim(),
              role: String(doc.role || doc.staffRole || 'sales').trim()
            }
          };
        }
      }

      // 2. Lookup in portal_admins collection (supports 2-32 alnum ma_gioi_thieu_tab codes + legacy 7/8-char fallback)
      const admRes = await fetcher(`${fsBase}/portal_admins?pageSize=120`, {
        headers: { Authorization: `Bearer ${saToken}` }
      });
      if (admRes.ok) {
        const admData = await admRes.json().catch(() => null);
        const docs = Array.isArray(admData?.documents) ? admData.documents : [];
        const parsedAdmins = [];
        for (const rawDoc of docs) {
          const doc = parseFirestoreDoc(rawDoc);
          if (!doc) continue;
          const docEmail = String(doc.email || String(rawDoc.name || '').split('/').pop() || '').trim().toLowerCase();
          parsedAdmins.push({ ...doc, email: docEmail });
        }

        const resolvedList = resolveStaffCodeAssignments(parsedAdmins, { revokedCodes: REVOKED_STAFF_CODES });
        const resolvedByEmail = new Map();
        for (const r of resolvedList) {
          if (r.email) resolvedByEmail.set(r.email, r);
        }

        const activeMatchesByOwner = new Map();
        const departedMatches = [];
        const unverifiedMatches = [];

        for (const doc of parsedAdmins) {
          const docEmail = doc.email;
          if (!docEmail) continue;
          const docStaffId = String(doc.staffId || '').trim().toUpperCase();
          const ownerKey = FOUNDER_PAIR_SET.has(docEmail) ? '__founder_pair__' : (docStaffId || docEmail);
          const isMgtSource = String(doc.referralCodeSource || '').trim().toLowerCase() === 'ma_gioi_thieu_tab';
          const isInactiveOrDeparted = !isAutoRevokeProtectedEmail(docEmail)
            && (doc.active === false || doc.departed === true || DEPARTED_STAFF_EMAILS.has(docEmail));
          const isVerified = doc.emailVerified !== false;

          if (isMgtSource) {
            mgtGovernedEmails.add(docEmail);
            if (docStaffId) mgtGovernedStaffIds.add(docStaffId);
            const refCode = normalizeStaffCodeInput(doc.referralCode || '');
            const stCode = normalizeStaffCodeInput(doc.staffCode || '');
            const exactMgtMatch = Boolean((refCode && refCode === code) || (stCode && stCode === code));
            if (!exactMgtMatch) continue;
            const refStatus = String(doc.referralCodeStatus || 'ACTIVE').trim().toUpperCase();
            const isMgtLocked = [
              'REVOKED', 'LOCKED', 'INACTIVE', 'TẠM KHÓA', 'TAM_KHOA', 'KHÓA',
              'LOCKED_BY_STATUS', 'LOCKED_INACTIVE_STAFF'
            ].includes(refStatus);
            if (isInactiveOrDeparted || isMgtLocked) {
              departedMatches.push(doc);
              continue;
            }
            if (!isVerified) {
              unverifiedMatches.push(doc);
              continue;
            }
            const chosenMgtCode = refCode || stCode || code;
            activeMatchesByOwner.set(ownerKey, {
              doc,
              email: docEmail,
              staffId: docStaffId,
              isMgtSource: true,
              explicitCode: chosenMgtCode,
              explicitCanonical: chosenMgtCode,
              derived7: '',
              legacy8: '',
              aliasSet: new Set()
            });
            continue;
          }

          const resolvedRec = resolvedByEmail.get(docEmail) || null;
          const explicitCode = normalizeStaffCodeInput(doc.referralCode || doc.staffCode || '');
          const rawDerived7 = deriveStaffCodeFromEmail(docEmail);
          const rawLegacy8 = deriveLegacyStaffCode8FromEmail(docEmail);
          const atIdx = docEmail.indexOf('@');
          const localPrefix = atIdx > 0 ? docEmail.slice(0, atIdx).replace(/[^a-zA-Z0-9]/g, '').toUpperCase() : '';
          const derived7 = isVerified ? rawDerived7 : '';
          const legacy8 = isVerified ? rawLegacy8 : '';
          const aliasSet = new Set();
          if (Array.isArray(doc.staffCodeAliases)) {
            for (const a of doc.staffCodeAliases) {
              const norm = normalizeStaffCodeInput(a);
              if (norm) aliasSet.add(norm);
            }
          }
          if (Array.isArray(doc.legacyStaffCodes)) {
            for (const a of doc.legacyStaffCodes) {
              const norm = normalizeStaffCodeInput(a);
              if (norm) aliasSet.add(norm);
            }
          }
          if (Array.isArray(resolvedRec?.staffCodeAliases)) {
            for (const a of resolvedRec.staffCodeAliases) {
              const norm = normalizeStaffCodeInput(a);
              if (norm) aliasSet.add(norm);
            }
          }
          const mappedExplicit = explicitCode ? (LEGACY_STAFF_CODE_ALIASES[explicitCode] || explicitCode) : '';
          const explicitCanonical = isValidReferralCodeAlnum2To32(mappedExplicit) ? mappedExplicit : '';

          if (isInactiveOrDeparted) {
            if (
              explicitCode === code
              || rawDerived7 === code
              || rawLegacy8 === code
              || (localPrefix && localPrefix === code)
              || aliasSet.has(code)
            ) {
              departedMatches.push(doc);
            }
            continue;
          }

          if (!isVerified) {
            if (
              explicitCode === code
              || rawDerived7 === code
              || rawLegacy8 === code
              || (localPrefix && localPrefix === code)
              || aliasSet.has(code)
            ) {
              unverifiedMatches.push(doc);
            }
            continue;
          }

          const matchesShortPrefix = Boolean(derived7 && localPrefix.length >= 2 && localPrefix.length < 7 && localPrefix === code);
          const matchesActive = (
            explicitCode === code
            || explicitCanonical === code
            || derived7 === code
            || legacy8 === code
            || matchesShortPrefix
            || aliasSet.has(code)
          );
          if (matchesActive) {
            activeMatchesByOwner.set(ownerKey, {
              doc,
              email: docEmail,
              staffId: docStaffId,
              isMgtSource: false,
              explicitCode,
              explicitCanonical,
              derived7,
              legacy8,
              aliasSet
            });
          }
        }

        if (activeMatchesByOwner.size > 1) {
          return {
            valid: false,
            status: 400,
            error: 'STAFF_CODE_CONFLICT',
            reason: 'DUPLICATE_STAFF_CODE',
            message: 'Mã nhân viên bị trùng, vui lòng liên hệ Quản trị viên xử lý.'
          };
        }

        if (activeMatchesByOwner.size === 1) {
          const match = [...activeMatchesByOwner.values()][0];
          const matchedEmail = match.email;
          const resolvedRec = resolvedByEmail.get(matchedEmail);
          if (!match.isMgtSource && resolvedRec?.staffCodeConflict && (!match.explicitCanonical || match.explicitCanonical === resolvedRec.conflictCode)) {
            return {
              valid: false,
              status: 400,
              error: 'STAFF_CODE_CONFLICT',
              reason: 'DUPLICATE_STAFF_CODE',
              message: 'Mã nhân viên bị trùng, vui lòng liên hệ Quản trị viên xử lý.'
            };
          }
          const canonicalCode = match.explicitCanonical
            || resolvedRec?.staffCode
            || match.derived7
            || LEGACY_STAFF_CODE_ALIASES[code]
            || code;
          const rawLegacy = match.isMgtSource
            ? (canonicalCode !== code ? code : '')
            : (canonicalCode !== code
              ? code
              : (match.legacy8 && match.legacy8 !== canonicalCode ? match.legacy8 : ''));
          const isLegacyAlias = canonicalCode !== code;
          return {
            valid: true,
            code: canonicalCode,
            matchedCode: code,
            isLegacyAlias,
            kind: 'STAFF_CODE',
            staff: {
              code: canonicalCode,
              legacyCode: rawLegacy,
              staffId: String(match.staffId || match.doc.staffId || '').trim().toUpperCase(),
              email: matchedEmail,
              name: String(match.doc.name || matchedEmail || canonicalCode).trim(),
              role: String(match.doc.staffRole || match.doc.role || 'sales').trim()
            }
          };
        }

        if (departedMatches.length > 0) {
          return {
            valid: false,
            status: 400,
            error: 'INVALID_STAFF_CODE',
            reason: 'STAFF_DEPARTED',
            message: 'Mã nhân viên này đã ngừng hoạt động hoặc nhân sự đã nghỉ việc.'
          };
        }

        if (unverifiedMatches.length > 0) {
          return {
            valid: false,
            status: 400,
            error: 'INVALID_STAFF_CODE',
            reason: 'EMAIL_NOT_VERIFIED',
            message: 'Email nhân sự chưa được xác minh nên mã nhân viên chưa có hiệu lực.'
          };
        }
      }

      // 3. Backward-compatible lookup in portal_ctv_invites/{CODE}
      const invRes = await fetcher(`${fsBase}/portal_ctv_invites/${encodeURIComponent(code)}`, {
        headers: { Authorization: `Bearer ${saToken}` }
      });
      if (invRes.ok) {
        const doc = parseFirestoreDoc(await invRes.json().catch(() => null));
        if (doc) {
          if (doc.active === false || String(doc.status || 'ACTIVE').toUpperCase() === 'REVOKED') {
            return {
              valid: false,
              status: 400,
              error: 'INVALID_STAFF_CODE',
              reason: 'INVITE_REVOKED',
              message: 'Mã mời CTV này đã bị thu hồi.'
            };
          }
          if (doc.expiresAt) {
            const expMs = Date.parse(String(doc.expiresAt));
            if (Number.isFinite(expMs) && Date.now() > expMs) {
              return {
                valid: false,
                status: 400,
                error: 'INVALID_STAFF_CODE',
                reason: 'INVITE_EXPIRED',
                message: 'Mã mời CTV này đã hết hạn.'
              };
            }
          }
          const maxUses = Number(doc.maxUses || 0);
          const usedCount = Number(doc.usedCount || 0);
          if (maxUses > 0 && usedCount >= maxUses) {
            return {
              valid: false,
              status: 400,
              error: 'INVALID_STAFF_CODE',
              reason: 'INVITE_MAX_USES',
              message: 'Mã mời CTV này đã hết lượt sử dụng.'
            };
          }
          const assignedEmail = String(doc.assignedSalesEmail || '').trim().toLowerCase();
          const assignedName = String(doc.assignedSalesName || '').trim();
          const assignedStaffId = String(doc.assignedSalesStaffId || doc.staffId || '').trim().toUpperCase();
          return {
            valid: true,
            code,
            kind: 'PERSONAL_INVITE',
            assignedSalesEmail: assignedEmail,
            assignedSalesName: assignedName,
            assignedSalesStaffId: assignedStaffId,
            staff: assignedEmail
              ? { code, staffId: assignedStaffId, email: assignedEmail, name: assignedName || assignedEmail, role: 'sales' }
              : null
          };
        }
      }
    } catch {
      // Fall through to built-in active staff table if Firestore lookup had a transient issue
    }
  }

  // 4. Fallback built-in active staff directory (excludes departed DDOMICE/DDOMICEH & skips staff governed by ma_gioi_thieu_tab)
  const isFallbackGovernedByMgt = (entry) => Boolean(
    entry && (
      (entry.email && mgtGovernedEmails.has(String(entry.email).toLowerCase()))
      || (entry.staffId && mgtGovernedStaffIds.has(String(entry.staffId).toUpperCase()))
    )
  );
  const fallbackStaff = DEFAULT_ACTIVE_STAFF_CODES[code];
  if (fallbackStaff && !isFallbackGovernedByMgt(fallbackStaff)) {
    return {
      valid: true,
      code: fallbackStaff.code,
      matchedCode: code,
      isLegacyAlias: false,
      kind: 'STAFF_CODE',
      staff: {
        code: fallbackStaff.code,
        legacyCode: fallbackStaff.legacyCode || '',
        staffId: fallbackStaff.staffId || '',
        email: fallbackStaff.email,
        name: fallbackStaff.name,
        role: fallbackStaff.role
      }
    };
  }

  const aliasedCanonicalKey = LEGACY_STAFF_CODE_ALIASES[code];
  const aliasedStaff = aliasedCanonicalKey ? DEFAULT_ACTIVE_STAFF_CODES[aliasedCanonicalKey] : null;
  if (aliasedStaff && !isFallbackGovernedByMgt(aliasedStaff)) {
    return {
      valid: true,
      code: aliasedStaff.code,
      matchedCode: code,
      isLegacyAlias: true,
      kind: 'STAFF_CODE',
      staff: {
        code: aliasedStaff.code,
        legacyCode: code,
        staffId: aliasedStaff.staffId || '',
        email: aliasedStaff.email,
        name: aliasedStaff.name,
        role: aliasedStaff.role
      }
    };
  }

  return {
    valid: false,
    status: 400,
    error: 'INVALID_STAFF_CODE',
    reason: 'NOT_FOUND',
    message: 'Mã nhân viên không tồn tại hoặc không còn hiệu lực. Bạn có thể sửa lại mã đúng hoặc để trống ô này để đăng ký chờ Quản trị viên duyệt.'
  };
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

const ZALO_TPL_SCHEMA_RAM = new Map();
const ZALO_TPL_SCHEMA_TTL_MS = 6 * 3600 * 1000;

function buildZaloTemplateDataForParams(paramNames, { otpCode, fullName }) {
  const safeName = String(fullName || '').trim().slice(0, 60) || 'CTV Times Travel';
  const cleanNames = Array.isArray(paramNames) ? paramNames.map((n) => String(n || '').trim()).filter(Boolean) : [];
  if (!cleanNames.length) {
    return { otp: otpCode };
  }
  const out = {};
  for (const name of cleanNames) {
    const lower = name.toLowerCase();
    if (lower === 'otp' || lower.includes('otp') || lower === 'code' || lower === 'ma_xac_minh' || lower === 'verify_code') {
      out[name] = otpCode;
    } else if (lower.includes('name') || lower.includes('ten') || lower.includes('customer') || lower.includes('khach')) {
      out[name] = safeName;
    } else if (lower.includes('time') || lower.includes('expire') || lower.includes('ttl') || lower.includes('phut')) {
      out[name] = '15 phút';
    } else {
      out[name] = otpCode;
    }
  }
  return out;
}

async function fetchZaloTemplateInfo({ templateId, accessToken, env, kv, fetcher, nowMs = Date.now(), bypassCache = false }) {
  const tid = String(templateId || '').trim();
  if (!tid || !accessToken) return null;
  const cacheKey = `zalo_tpl_info_v1:${tid}`;
  if (!bypassCache) {
    const ramHit = ZALO_TPL_SCHEMA_RAM.get(cacheKey);
    if (ramHit && ramHit.expiresAtMs > nowMs) return ramHit.value;
    if (kv && typeof kv.get === 'function') {
      try {
        const raw = await kv.get(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.paramNames)) {
            ZALO_TPL_SCHEMA_RAM.set(cacheKey, { value: parsed, expiresAtMs: nowMs + ZALO_TPL_SCHEMA_TTL_MS });
            return parsed;
          }
        }
      } catch {}
    }
  }
  try {
    const infoUrl = `https://business.openapi.zalo.me/template/info/v2?template_id=${encodeURIComponent(tid)}`;
    const res = await fetcher(infoUrl, {
      method: 'GET',
      headers: { access_token: accessToken },
      signal: AbortSignal.timeout(6000)
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      return { ok: false, httpStatus: res.status, zaloError: data?.error ?? null, zaloMessage: String(data?.message || `HTTP_${res.status}`) };
    }
    if (data.error !== 0) {
      return { ok: false, httpStatus: res.status, zaloError: data.error, zaloMessage: String(data.message || '') };
    }
    const tpl = data.data || {};
    const listParams = Array.isArray(tpl.listParams) ? tpl.listParams : [];
    const paramNames = listParams.map((p) => String(p?.name || '').trim()).filter(Boolean);
    const info = {
      ok: true,
      httpStatus: res.status,
      zaloError: 0,
      zaloMessage: String(data.message || 'Success'),
      templateStatus: String(tpl.status || ''),
      templateName: String(tpl.templateName || ''),
      templateQuality: String(tpl.templateQuality || ''),
      price: tpl.price ?? null,
      paramNames
    };
    ZALO_TPL_SCHEMA_RAM.set(cacheKey, { value: info, expiresAtMs: nowMs + ZALO_TPL_SCHEMA_TTL_MS });
    if (kv && typeof kv.put === 'function') {
      await kv.put(cacheKey, JSON.stringify(info), { expirationTtl: 6 * 3600 }).catch(() => {});
    }
    return info;
  } catch (err) {
    return { ok: false, httpStatus: 0, zaloError: null, zaloMessage: err?.name === 'TimeoutError' ? 'ZALO_TIMEOUT' : 'ZALO_NETWORK_ERROR' };
  }
}

async function sendViaZaloZns({ phone, otpCode, fullName, targetHash, nowSec, nowMs = Date.now(), env, fetcher }) {
  const templateId = String(env?.ZALO_OTP_TEMPLATE_ID || '').trim();
  if (!templateId) return { delivered: false, reason: 'ZALO_NOT_CONFIGURED' };
  const timeoutMs = Math.max(1000, Number(env?.OTP_RELAY_TIMEOUT_MS || 8000));

  const callZns = async (accessToken, templateData) => {
    const res = await fetcher('https://business.openapi.zalo.me/message/template', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        access_token: accessToken
      },
      body: JSON.stringify({
        phone: '84' + phone.slice(1),
        template_id: templateId,
        template_data: templateData,
        tracking_id: `tt_otp_${nowSec}_${targetHash.slice(0, 8)}`
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const data = await res.json().catch(() => null);
    return { res, data };
  };

  try {
    let accessToken = await resolveZaloZnsAccessToken(env, env?.TT_SEC_KV, fetcher, { forceRefresh: false, nowMs });
    if (!accessToken) return { delivered: false, reason: 'ZALO_NOT_CONFIGURED' };

    // Send { otp } directly first (1 HTTP call, standard Zalo ZNS OTP schema); if Zalo rejects
    // template_data (-108 / -105 / -135), dynamically inspect template/info/v2 & retry with exact listParams!
    const primaryTemplateData = { otp: otpCode };

    let { res, data } = await callZns(accessToken, primaryTemplateData);
    if (res.ok && (data?.error === 0 || data?.ok === true)) {
      return { delivered: true };
    }
    // Auto-refresh OA v4 token once on expired token (-216 / -124)
    if (data?.error === -216 || data?.error === -124 || res.status === 401) {
      const refreshed = await resolveZaloZnsAccessToken(env, env?.TT_SEC_KV, fetcher, { forceRefresh: true, nowMs });
      if (refreshed && refreshed !== accessToken) {
        accessToken = refreshed;
        ({ res, data } = await callZns(accessToken, primaryTemplateData));
        if (res.ok && (data?.error === 0 || data?.ok === true)) {
          return { delivered: true };
        }
      }
    }
    // If Zalo reports template_data mismatch (-108 / -105 / -135), inspect exact approved params and retry once
    const isParamMismatch = data?.error === -108 || data?.error === -105 || data?.error === -135
      || /template.?data|param|invalid data/i.test(String(data?.message || ''));
    if (isParamMismatch) {
      const tplInfo = await fetchZaloTemplateInfo({ templateId, accessToken, env, kv: env?.TT_SEC_KV, fetcher, nowMs });
      const altData = (tplInfo?.ok && Array.isArray(tplInfo.paramNames) && tplInfo.paramNames.length > 0)
        ? buildZaloTemplateDataForParams(tplInfo.paramNames, { otpCode, fullName })
        : { otp: otpCode, full_name: String(fullName || '').slice(0, 60) || 'CTV Times Travel' };
      ({ res, data } = await callZns(accessToken, altData));
      if (res.ok && (data?.error === 0 || data?.ok === true)) {
        return { delivered: true };
      }
    }
    const errCode = data?.error !== undefined && data?.error !== null ? `ZALO_ERR_${data.error}` : `ZALO_HTTP_${res.status}`;
    const errMsg = String(data?.message || '').trim();
    return { delivered: false, reason: errMsg ? `${errCode}:${errMsg}` : errCode };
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

function buildZaloReadiness(env, zaloLive, kvTokenInfo = null) {
  const hasAppId = Boolean(String(env?.ZALO_APP_ID || '').trim());
  const hasAppSecret = Boolean(String(env?.ZALO_APP_SECRET || '').trim());
  const hasTemplateId = Boolean(String(env?.ZALO_OTP_TEMPLATE_ID || '').trim());
  const hasAccessOrRefreshToken = Boolean(
    String(env?.ZALO_ZNS_ACCESS_TOKEN || '').trim()
    || String(env?.ZALO_ZNS_REFRESH_TOKEN || '').trim()
    || kvTokenInfo?.hasToken
  );
  const zaloPilotMode = String(env?.ZALO_OTP_PILOT_MODE || env?.OTP_PILOT_MODE || '').trim().toLowerCase() || 'off';
  const liveDeliveryReady = Boolean(zaloLive);

  const steps = [
    {
      id: 'ZALO_OA_PACKAGE',
      label: 'Gói Zalo OA Tăng trưởng',
      status: 'PASS',
      detail: 'Đã nâng cấp Gói Tăng trưởng 25/12/2026 – 24/12/2027'
    },
    {
      id: 'ZALO_APP_CREDENTIALS',
      label: 'Thông số ứng dụng Zalo App',
      status: (hasAppId && hasAppSecret) ? 'PASS' : 'BLOCKED',
      detail: (hasAppId && hasAppSecret)
        ? 'Đã nạp đủ ZALO_APP_ID và ZALO_APP_SECRET trên Cloudflare Pages'
        : 'Thiếu ZALO_APP_ID / ZALO_APP_SECRET trên Cloudflare Pages'
    },
    {
      id: 'ZALO_OTP_TEMPLATE',
      label: 'Mẫu ZNS OTP đã duyệt',
      status: hasTemplateId ? 'PASS' : 'BLOCKED',
      detail: hasTemplateId
        ? 'Đã nạp ZALO_OTP_TEMPLATE_ID mẫu ZNS OTP đã duyệt'
        : 'Thiếu ZALO_OTP_TEMPLATE_ID mẫu ZNS OTP đã duyệt'
    },
    {
      id: 'ZALO_OAUTH_TOKEN',
      label: 'Ủy quyền OAuth OA v4',
      status: hasAccessOrRefreshToken ? 'PASS' : 'BLOCKED',
      detail: hasAccessOrRefreshToken
        ? 'Đã cấp ZALO_ZNS_ACCESS_TOKEN / REFRESH_TOKEN (tự xoay vòng token OA v4 trên KV)'
        : 'Chưa ủy quyền OAuth OA v4 để cấp ZALO_ZNS_ACCESS_TOKEN / REFRESH_TOKEN'
    },
    {
      id: 'ZALO_LIVE_DELIVERY',
      label: 'Kích hoạt gửi ZNS OTP thật',
      status: liveDeliveryReady ? 'PASS' : 'PENDING',
      detail: liveDeliveryReady
        ? 'Đã sẵn sàng gửi ZNS OTP thật trên hệ thống Live'
        : 'Đang tắt gửi ZNS thật (Fail-Closed / Pilot) cho tới khi đủ bước 2–4'
    }
  ];

  const firstPending = steps.find((s) => s.status !== 'PASS');
  const blockedAtStep = firstPending ? firstPending.id : 'NONE_READY';

  const nextActionMap = {
    ZALO_APP_CREDENTIALS: 'Quản trị viên nạp ZALO_APP_ID và ZALO_APP_SECRET vào Cloudflare Pages Secrets để mở khóa bước kết nối Zalo OA.',
    ZALO_OTP_TEMPLATE: 'Quản trị viên tạo/duyệt mẫu ZNS OTP trên Zalo Cloud và nạp ZALO_OTP_TEMPLATE_ID vào Cloudflare Pages Secrets.',
    ZALO_OAUTH_TOKEN: 'Quản trị viên hoàn tất ủy quyền OAuth OA v4 và nạp ZALO_ZNS_REFRESH_TOKEN (hoặc ZALO_ZNS_ACCESS_TOKEN) vào Cloudflare Pages Secrets.',
    ZALO_LIVE_DELIVERY: 'Hoàn tất cấu hình đầy đủ thông số Zalo ZNS trên Cloudflare Pages để kích hoạt gửi mã OTP thật trên Live.',
    NONE_READY: 'Cổng Zalo OA / ZNS OTP đã đủ điều kiện và sẵn sàng gửi mã OTP thật cho CTV.'
  };

  return {
    oaPackageActive: true,
    oaPackageLabel: 'Zalo OA Gói Tăng trưởng (25/12/2026 – 24/12/2027)',
    hasAppId,
    hasAppSecret,
    hasTemplateId,
    hasAccessOrRefreshToken,
    zaloPilotMode,
    liveDeliveryReady,
    steps,
    blockedAtStep,
    nextActionVi: nextActionMap[blockedAtStep] || nextActionMap.ZALO_LIVE_DELIVERY
  };
}

function renderZaloOauthHtml({ ok = false, title = '', detail = '', status = 200 } = {}) {
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const badgeColor = ok ? '#0f766e' : '#b45309';
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="font-family:system-ui,-apple-system,sans-serif;background:#faf7f4;color:#111827;margin:0;padding:32px 16px;display:flex;justify-content:center;"><div style="max-width:560px;width:100%;background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:24px;box-shadow:0 8px 24px rgba(0,0,0,.06);"><div style="display:inline-block;padding:4px 12px;border-radius:999px;background:${badgeColor};color:#fff;font-size:12px;font-weight:700;margin-bottom:12px;">${ok ? 'ỦY QUYỀN THÀNH CÔNG' : 'CẦN BỔ SUNG CẤU HÌNH'}</div><h1 style="margin:0 0 10px;font-size:20px;line-height:1.35;">${esc(title)}</h1><p style="margin:0 0 18px;font-size:14.5px;line-height:1.6;color:#374151;">${esc(detail)}</p><a href="https://ctv.timestravel.vn/KLV" style="display:inline-block;padding:10px 16px;border-radius:10px;background:#9e1b43;color:#fff;text-decoration:none;font-weight:600;font-size:14px;">Quay về Khu làm việc Times Travel</a></div></body></html>`;
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const url = new URL(request.url);

  // Zalo OA v4 OAuth Callback (?code=...&oa_id=...): exchanges authorization_code -> stores access/refresh tokens in TT_SEC_KV
  const oauthCode = String(url.searchParams.get('code') || '').trim();
  const oauthOaId = String(url.searchParams.get('oa_id') || '').trim();
  if (oauthCode) {
    const appId = String(env?.ZALO_APP_ID || '').trim();
    const appSecret = String(env?.ZALO_APP_SECRET || '').trim();
    if (!appId || !appSecret) {
      return renderZaloOauthHtml({
        ok: false,
        status: 503,
        title: 'Đã nhận mã ủy quyền Zalo OA, nhưng thiếu ZALO_APP_ID / ZALO_APP_SECRET trên Cloudflare',
        detail: 'Vui lòng nạp ZALO_APP_ID (3056119660362701399) và ZALO_APP_SECRET vào Cloudflare Pages -> Settings -> Variables and Secrets (Production), lưu & redeploy, rồi bấm lại đường dẫn ủy quyền Zalo OA 1 lần nữa để hệ thống tự động đổi và lưu Token bảo mật.'
      });
    }
    try {
      const formBody = new URLSearchParams({
        app_id: appId,
        code: oauthCode,
        grant_type: 'authorization_code'
      });
      const tokenRes = await fetcher('https://oauth.zaloapp.com/v4/oa/access_token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          secret_key: appSecret
        },
        body: formBody.toString()
      });
      const tokenData = await tokenRes.json().catch(() => null);
      if (!tokenRes.ok || !tokenData?.access_token) {
        return renderZaloOauthHtml({
          ok: false,
          status: 502,
          title: 'Đổi mã ủy quyền Zalo OA chưa thành công',
          detail: `Zalo trả về lỗi (${String(tokenData?.error_name || tokenData?.error || tokenRes.status)}): ${String(tokenData?.error_description || 'Mã ủy quyền có thể đã hết hạn hoặc ZALO_APP_SECRET chưa khớp. Vui lòng kiểm tra ZALO_APP_SECRET và mở lại link ủy quyền.')}`
        });
      }
      const nowMs = Date.now();
      const expSec = Math.max(3600, Number(tokenData.expires_in) || 90000);
      const nextCache = {
        accessToken: String(tokenData.access_token),
        refreshToken: String(tokenData.refresh_token || ''),
        oaId: oauthOaId,
        expiresAtMs: nowMs + expSec * 1000,
        updatedAt: new Date(nowMs).toISOString()
      };
      if (env?.TT_SEC_KV && typeof env.TT_SEC_KV.put === 'function') {
        await env.TT_SEC_KV.put('zalo_oa_token_v4', JSON.stringify(nextCache), { expirationTtl: 90 * 24 * 3600 });
      }
      return renderZaloOauthHtml({
        ok: true,
        status: 200,
        title: `Đã ủy quyền Zalo OA ${oauthOaId ? `(${oauthOaId}) ` : ''}thành công!`,
        detail: 'Hệ thống Times Travel đã tự động đổi và lưu bảo mật Access Token + Refresh Token OA v4 vào Cloudflare KV (tự làm mới định kỳ, không cần copy thủ công). Bạn có thể quay về Zalo Cloud để tạo Mẫu ZNS OTP và kiểm tra thẻ Zalo OTP xanh trong Khu làm việc.'
      });
    } catch {
      return renderZaloOauthHtml({
        ok: false,
        status: 502,
        title: 'Kết nối tới máy chủ Zalo OAuth bị gián đoạn',
        detail: 'Vui lòng mở lại đường dẫn ủy quyền Zalo OA sau vài giây.'
      });
    }
  }

  const action = String(url.searchParams.get('action') || 'capabilities').toLowerCase();
  if (action === 'capabilities') {
    const { zaloLive, dataEnv, zaloPilotSim, pilotSimBannedOnLive } = await resolveOtpRuntimeEnv(
      request,
      env,
      fetcher,
      { rawChannel: 'zalo' }
    );
    return jsonResponse({
      ok: true,
      email: true,
      zalo: zaloLive,
      zaloPilotSim,
      dataEnv,
      pilotSimBannedOnLive,
      challengeTtlSec: OTP_CHALLENGE_TTL_SEC,
      cooldownSec: OTP_COOLDOWN_SEC
    });
  }
  if (action === 'admin_readiness') {
    const authHdr = String(request.headers.get('Authorization') || '').trim();
    if (!authHdr.startsWith('Bearer ')) {
      return jsonResponse(
        {
          ok: false,
          error: 'TECHNICAL_ADMIN_FORBIDDEN',
          message: 'Chỉ tài khoản Founder/Quản trị kỹ thuật mới có quyền xem trạng thái cấu hình Zalo OTP.'
        },
        403,
        { 'Cache-Control': 'no-store' }
      );
    }
    const auth = await resolveOpsActor(request, env, fetcher).catch(() => ({ ok: false, status: 403, error: 'TECHNICAL_ADMIN_FORBIDDEN' }));
    if (!auth?.ok || auth.actor?.canViewTechnicalAdmin !== true) {
      return jsonResponse(
        {
          ok: false,
          error: 'TECHNICAL_ADMIN_FORBIDDEN',
          message: 'Chỉ tài khoản Founder/Quản trị kỹ thuật mới có quyền xem trạng thái cấu hình Zalo OTP.'
        },
        403,
        { 'Cache-Control': 'no-store' }
      );
    }
    const { kvTokenInfo, zaloLive, dataEnv, zaloPilotSim, pilotSimBannedOnLive } = await resolveOtpRuntimeEnv(
      request,
      env,
      fetcher,
      { rawChannel: 'zalo' }
    );
    const zaloReadiness = buildZaloReadiness(env, zaloLive, kvTokenInfo);
    return jsonResponse(
      {
        ok: true,
        email: true,
        zalo: zaloLive,
        zaloPilotSim,
        dataEnv,
        pilotSimBannedOnLive,
        challengeTtlSec: OTP_CHALLENGE_TTL_SEC,
        cooldownSec: OTP_COOLDOWN_SEC,
        zaloReadiness
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }
  if (action === 'zalo_probe') {
    const authHdr = String(request.headers.get('Authorization') || '').trim();
    if (!authHdr.startsWith('Bearer ')) {
      return jsonResponse({ ok: false, error: 'TECHNICAL_ADMIN_FORBIDDEN' }, 403, { 'Cache-Control': 'no-store' });
    }
    const auth = await resolveOpsActor(request, env, fetcher).catch(() => ({ ok: false, status: 403, error: 'TECHNICAL_ADMIN_FORBIDDEN' }));
    if (!auth?.ok || auth.actor?.canViewTechnicalAdmin !== true) {
      return jsonResponse({ ok: false, error: 'TECHNICAL_ADMIN_FORBIDDEN' }, 403, { 'Cache-Control': 'no-store' });
    }
    const templateId = String(env?.ZALO_OTP_TEMPLATE_ID || '').trim();
    const nowMs = Date.now();
    let accessToken = await resolveZaloZnsAccessToken(env, env?.TT_SEC_KV, fetcher, { forceRefresh: false, nowMs });
    let info = await fetchZaloTemplateInfo({ templateId, accessToken, env, kv: env?.TT_SEC_KV, fetcher, nowMs, bypassCache: true });
    let refreshedOnProbe = false;
    if (info && (info.zaloError === -216 || info.zaloError === -124)) {
      const refreshed = await resolveZaloZnsAccessToken(env, env?.TT_SEC_KV, fetcher, { forceRefresh: true, nowMs });
      if (refreshed && refreshed !== accessToken) {
        accessToken = refreshed;
        refreshedOnProbe = true;
        info = await fetchZaloTemplateInfo({ templateId, accessToken, env, kv: env?.TT_SEC_KV, fetcher, nowMs, bypassCache: true });
      }
    }
    let allTemplates = [];
    if (accessToken) {
      try {
        const listRes = await fetcher('https://business.openapi.zalo.me/template/all?offset=0&limit=50', {
          method: 'GET',
          headers: { access_token: accessToken },
          signal: AbortSignal.timeout(6000)
        });
        const listJson = await listRes.json().catch(() => null);
        if (listRes.ok && listJson?.error === 0 && Array.isArray(listJson.data)) {
          allTemplates = listJson.data.map((t) => ({
            templateId: String(t?.templateId || ''),
            templateName: String(t?.templateName || ''),
            status: String(t?.status || ''),
            createdTime: t?.createdTime ?? null
          }));
        }
      } catch {}
    }
    return jsonResponse(
      {
        ok: Boolean(info?.ok),
        hasTemplateId: Boolean(templateId),
        hasAccessToken: Boolean(accessToken),
        refreshedOnProbe,
        templateStatus: info?.templateStatus || null,
        templateName: info?.templateName || null,
        templateQuality: info?.templateQuality || null,
        price: info?.price ?? null,
        paramNames: Array.isArray(info?.paramNames) ? info.paramNames : [],
        zaloError: info?.zaloError ?? null,
        zaloMessage: info?.zaloMessage || null,
        allTemplates
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }
  return jsonResponse({ ok: false, error: 'INVALID_ACTION' }, 400);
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
  const phoneHash = await computePhoneHash(phone);
  const gateKey = `otp_gate:${targetHash}`;
  const activeNonceKey = `otp_active:${phoneHash}`;
  const nowMs = Number(context.nowMs || Date.now());
  const nowSec = Math.floor(nowMs / 1000);

  if (action === 'send') {
    const fullName = String(body?.fullName || '').trim();
    const rawChannel = String(body?.channel || 'zalo').trim().toLowerCase();
    const isZaloFlow = rawChannel === 'zalo' || rawChannel === 'zalo_pilot_sim';
    const { zaloLive, dataEnv, zaloPilotSim } = await resolveOtpRuntimeEnv(
      request,
      env,
      fetcher,
      { rawChannel, skipKv: !isZaloFlow }
    );
    const pilotSimAllowed = isZaloFlow && zaloPilotSim;
    const effectiveChannel = isZaloFlow
      ? (pilotSimAllowed ? 'zalo_pilot_sim' : 'zalo')
      : 'email';
    const deliveryMode = effectiveChannel === 'zalo_pilot_sim'
      ? 'PILOT_SIMULATED'
      : (effectiveChannel === 'zalo' ? 'ZALO_ZNS' : 'EMAIL');

    // 1. Validate optional staffCode / inviteCode (shared access codes disabled; empty -> NO_STAFF_CODE; invalid -> 400)
    const hasStaffCodeField = Object.prototype.hasOwnProperty.call(body || {}, 'staffCode');
    const rawCode = hasStaffCodeField ? body.staffCode : body?.inviteCode;
    const inv = await lookupStaffCodeEdge(rawCode, env, fetcher);
    if (!inv.valid) {
      return jsonResponse(
        { ok: false, error: inv.error, reason: inv.reason, message: inv.message },
        inv.status || 400
      );
    }

    // 1b. Hard Fail-Closed Zalo OA/ZNS Production Guard (#3.1 B & #9.3):
    // NEVER simulate or leak OTP on Live when Production ZNS credentials are missing!
    const isPilotRequest = body?.isPilot === true;
    const effectiveLiveMode = dataEnv === 'live' && !isPilotRequest;
    if (isZaloFlow && (dataEnv === 'live' || effectiveLiveMode) && !zaloLive) {
      return jsonResponse(
        {
          ok: false,
          error: 'ZALO_ZNS_NOT_CONFIGURED_ON_LIVE',
          pilotSimBannedOnLive: true,
          dataEnv: 'live',
          message: 'Chưa cấu hình token Zalo ZNS trên Live — không thể gửi OTP thật'
        },
        503
      );
    }

    // 2. Verify Turnstile bot shield + Honeypot + Human Dwell Time BEFORE spending ZNS quota
    const hpVal = String(body?.websiteHp || body?.companyHp || '').trim();
    if (hpVal) {
      return jsonResponse({ ok: false, error: 'BOT_BEHAVIOR_BLOCKED', message: 'Yêu cầu bị chặn bởi lớp chống bot tự động.' }, 403);
    }
    const formOpenedAtMs = Number(body?.formOpenedAtMs || 0);
    if (Number.isFinite(formOpenedAtMs) && formOpenedAtMs > 0 && (nowMs - formOpenedAtMs) >= 0 && (nowMs - formOpenedAtMs) < OTP_MIN_FORM_DWELL_MS) {
      return jsonResponse({ ok: false, error: 'BOT_BEHAVIOR_BLOCKED', message: 'Thao tác quá nhanh. Vui lòng kiểm tra lại thông tin và thử lại sau vài giây.' }, 403);
    }

    const ip = getClientIp(request);
    const ts = await verifyTurnstile(body?.turnstileToken, ip, env?.TURNSTILE_SECRET_KEY, fetcher);
    if (!ts.ok) {
      return jsonResponse({ ok: false, error: 'TURNSTILE_FAILED', reason: ts.reason || 'BOT_CHECK_FAILED' }, 403);
    }

    // 2b. Pre-ZNS Duplicate-Phone Check (runs ONLY before real paid Zalo ZNS delivery — 0đ wasted ZNS!)
    if (effectiveChannel === 'zalo' && zaloLive && body?.skipDuplicatePhoneCheck !== true) {
      const dupPhone = await isPhoneAlreadyRegisteredActiveCtv(phone, env, fetcher);
      if (dupPhone) {
        return jsonResponse(
          {
            ok: false,
            error: 'DUPLICATE_PHONE_BLOCKED',
            message: 'Số điện thoại này đã được đăng ký tài khoản CTV trên hệ thống. Vui lòng đăng nhập hoặc liên hệ quản trị viên.'
          },
          409
        );
      }
    }

    // 3. Enforce 3-Dimensional Anti-Spam Shield (Anti-KV-Flood: phoneShield stored inside otp_active:<phoneHash>, ipShield in RAM + KV only on burst >= 3)
    const ipHash = (await sha256HexEdge(`ip:${ip || 'unknown'}`)).slice(0, 24);
    const phoneShieldKey = `otp_phone_shield:${phoneHash}`;
    const ipShieldKey = `otp_ip_shield:${ipHash}`;

    const isPaidZaloZns = effectiveChannel === 'zalo' && zaloLive;
    const phoneShield = isPaidZaloZns
      ? await checkAndReadMultiDimShield(env?.TT_SEC_KV, phoneShieldKey, nowMs, {
          max15m: OTP_PHONE_15M_MAX,
          max24h: OTP_PHONE_24H_MAX,
          cooldownMs: OTP_COOLDOWN_MS
        })
      : { blocked: false, state: { dayStartMs: nowMs, dayCount: 0, shortStartMs: nowMs, shortCount: 0, lastSentAtMs: 0 } };
    if (phoneShield.blocked) {
      return jsonResponse(
        {
          ok: false,
          error: phoneShield.code === 'OTP_COOLDOWN' ? 'OTP_COOLDOWN' : 'OTP_PHONE_RATE_LIMITED',
          retryAfterSec: phoneShield.retryAfterSec,
          message: phoneShield.code === 'OTP_COOLDOWN'
            ? `Vui lòng đợi ${phoneShield.retryAfterSec} giây trước khi gửi lại mã OTP.`
            : 'Số điện thoại này đã vượt giới hạn nhận mã OTP chống spam. Vui lòng thử lại sau.'
        },
        429,
        { 'Retry-After': String(phoneShield.retryAfterSec) }
      );
    }

    const ipShield = isPaidZaloZns
      ? await checkAndReadMultiDimShield(env?.TT_SEC_KV, ipShieldKey, nowMs, {
          max15m: OTP_IP_15M_MAX,
          max24h: OTP_IP_24H_MAX,
          cooldownMs: 0
        })
      : { blocked: false, state: { dayStartMs: nowMs, dayCount: 0, shortStartMs: nowMs, shortCount: 0, lastSentAtMs: 0 } };
    if (ipShield.blocked) {
      return jsonResponse(
        {
          ok: false,
          error: 'OTP_IP_RATE_LIMITED',
          retryAfterSec: ipShield.retryAfterSec,
          message: 'Thiết bị/mạng của bạn vừa gửi quá nhiều yêu cầu OTP. Vui lòng thử lại sau ít phút.'
        },
        429,
        { 'Retry-After': String(ipShield.retryAfterSec) }
      );
    }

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

    // Tentatively reserve in Isolate RAM while attempting delivery (refunded immediately on fallback)
    const prevSendCount = state.sendCount;
    const prevLastSentAtMs = state.lastSentAtMs;
    setRamGate(gateKey, {
      ...state,
      sendCount: prevSendCount + 1,
      lastSentAtMs: nowMs
    });

    const otpCode = String(context._testFixedOtp || generateSixDigitOtp());
    const activeNonce = generateActiveOtpNonce();
    const otpHash = await computeOtpCodeHash(targetHash, otpCode);
    const otpChallengeToken = await signHmacToken(
      {
        typ: 'otp_challenge',
        targetHash,
        phoneHash,
        activeNonce,
        otpHash,
        channel: effectiveChannel,
        deliveryMode,
        staffCode: inv.code,
        staffCodeKind: inv.kind,
        inviteCode: inv.code,
        iat: nowSec,
        exp: nowSec + OTP_CHALLENGE_TTL_SEC
      },
      secret
    );

    let delivery;
    if (effectiveChannel === 'zalo_pilot_sim') {
      // Pilot 0đ simulated Zalo OTP (NEVER substitutes Email/SMS, NEVER runs when ZALO_ZNS_ACCESS_TOKEN exists)
      delivery = { delivered: true, simulated: true };
    } else if (effectiveChannel === 'zalo') {
      // Strict Zalo ZNS only — NEVER fallback to Email or SMS to verify a Zalo phone number
      delivery = zaloLive
        ? await sendViaZaloZns({ phone, otpCode, fullName, targetHash, nowSec, nowMs, env, fetcher })
        : { delivered: false, reason: 'ZALO_NOT_CONFIGURED' };
    } else {
      delivery = await sendViaGasEmail({ email, otpCode, fullName, nowSec, secret, env, fetcher });
    }

    if (!delivery.delivered) {
      // Fallback: refund cooldown & strike and move to PENDING_PHONE_VERIFY (no Email/SMS substitution)
      setRamGate(gateKey, {
        ...state,
        sendCount: prevSendCount,
        lastSentAtMs: prevLastSentAtMs
      });
      const fallbackToken = await signHmacToken(
        {
          typ: 'otp_fallback',
          manualVerify: true,
          phoneVerificationStatus: 'PENDING_PHONE_VERIFY',
          targetHash,
          email,
          phone,
          channel: effectiveChannel,
          deliveryMode: 'FALLBACK_PENDING_PHONE_VERIFY',
          staffCode: inv.code,
          staffCodeKind: inv.kind,
          inviteCode: inv.code,
          reason: delivery.reason || 'ZALO_DELIVERY_FAILED',
          iat: nowSec,
          exp: nowSec + OTP_PROOF_TTL_SEC
        },
        secret
      );
      return jsonResponse({
        ok: true,
        deliveryStatus: 'FALLBACK_MANUAL_VERIFY',
        deliveryMode: 'FALLBACK_PENDING_PHONE_VERIFY',
        phoneVerificationStatus: 'PENDING_PHONE_VERIFY',
        phoneVerificationLabel: 'Chờ xác thực số điện thoại',
        fallbackToken,
        zaloReason: String(delivery.reason || 'ZALO_DELIVERY_FAILED'),
        channel: effectiveChannel,
        staffCode: inv.code,
        staffCodeKind: inv.kind,
        inviteCode: inv.code,
        staff: inv.staff || null,
        message: isZaloFlow
          ? 'Chưa thể gửi mã OTP qua Zalo lúc này. Bạn có thể tiếp tục gửi đăng ký ở trạng thái "Chờ xác thực số điện thoại" để Quản trị viên đối chiếu SĐT Zalo và duyệt tài khoản.'
          : 'Hệ thống gửi mã tự động đang bận. Bạn có thể hoàn tất gửi hồ sơ để Quản trị viên đối chiếu SĐT/Zalo và duyệt mở quyền.'
      });
    }

    // Persist cooldown/send count (`otp_gate:<targetHash>`) and activeNonce (`otp_active:<phoneHash>`)
    const nextState = {
      ...state,
      sendCount: prevSendCount + 1,
      lastSentAtMs: nowMs
    };
    await writeOtpGate(env?.TT_SEC_KV, gateKey, nextState, nowMs);
    if (isPaidZaloZns) {
      const nextPhoneShield = await incrementMultiDimShield(env?.TT_SEC_KV, phoneShieldKey, phoneShield.state, nowMs, { persistToKv: false });
      await incrementMultiDimShield(env?.TT_SEC_KV, ipShieldKey, ipShield.state, nowMs, { persistToKv: ipShield.state.shortCount + 1 >= 3 });
      await writeActiveOtpNonce(env?.TT_SEC_KV, activeNonceKey, activeNonce, nowMs, nextPhoneShield);
    } else {
      await writeActiveOtpNonce(env?.TT_SEC_KV, activeNonceKey, activeNonce, nowMs);
    }

    const exposePilotOtp = Boolean(
      dataEnv !== 'live'
      && !zaloLive
      && effectiveChannel === 'zalo_pilot_sim'
      && delivery.simulated === true
      && !String(env?.ZALO_ZNS_ACCESS_TOKEN || '').trim()
    );

    return jsonResponse({
      ok: true,
      deliveryStatus: 'SENT',
      deliveryMode,
      channel: effectiveChannel,
      phoneVerificationStatus: 'PENDING_PHONE_VERIFY',
      staffCode: inv.code,
      staffCodeKind: inv.kind,
      inviteCode: inv.code,
      staff: inv.staff || null,
      expiresInSec: OTP_CHALLENGE_TTL_SEC,
      cooldownSec: OTP_COOLDOWN_SEC,
      otpChallengeToken,
      ...(exposePilotOtp ? { pilotOtp: otpCode } : {}),
      message: effectiveChannel === 'zalo_pilot_sim'
        ? 'Chế độ Pilot 0 đồng: đã tạo mã OTP Zalo mô phỏng (hiệu lực 15 phút). Vui lòng nhập mã để xác thực số điện thoại.'
        : (effectiveChannel === 'zalo'
            ? 'Đã gửi mã OTP 6 chữ số qua Zalo. Vui lòng nhập mã trong vòng 15 phút.'
            : `Đã gửi mã OTP 6 chữ số tới ${email}. Vui lòng kiểm tra hộp thư đến hoặc Spam.`)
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

  if (challenge.activeNonce) {
    const currentActiveNonce = await readActiveOtpNonce(env?.TT_SEC_KV, activeNonceKey, nowMs);
    if (!currentActiveNonce || !timingSafeEqualStr(String(challenge.activeNonce), currentActiveNonce)) {
      return jsonResponse(
        {
          ok: false,
          verified: false,
          error: 'OTP_SUPERSEDED',
          message: 'Mã OTP cũ đã bị vô hiệu hóa do có mã mới hơn. Vui lòng nhập mã OTP mới nhất.'
        },
        401
      );
    }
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

  const resolvedCode = String(challenge.staffCode ?? challenge.inviteCode ?? '');
  const resolvedKind = String(challenge.staffCodeKind || (resolvedCode ? 'STAFF_CODE' : 'NO_STAFF_CODE'));
  const resolvedChannel = String(challenge.channel || 'zalo');
  const resolvedDeliveryMode = String(
    challenge.deliveryMode
    || (resolvedChannel === 'zalo_pilot_sim' ? 'PILOT_SIMULATED' : (resolvedChannel === 'zalo' ? 'ZALO_ZNS' : 'EMAIL'))
  );
  const otpVerificationOrigin = resolvedChannel === 'zalo_pilot_sim' || resolvedDeliveryMode === 'PILOT_SIMULATED'
    ? 'zalo_pilot_sim'
    : (resolvedChannel === 'zalo' ? 'zalo_zns_live' : 'email_otp');

  // Defense-in-depth Fail-Closed on Live: NEVER accept a Pilot-simulated OTP challenge on Live
  if (otpVerificationOrigin === 'zalo_pilot_sim') {
    const { dataEnv: verifyDataEnv } = await resolveOtpRuntimeEnv(request, env, fetcher, { rawChannel: resolvedChannel });
    if (verifyDataEnv === 'live') {
      return jsonResponse(
        {
          ok: false,
          verified: false,
          error: 'PILOT_OTP_BANNED_ON_LIVE',
          pilotSimBannedOnLive: true,
          message: 'Chưa cấu hình token Zalo ZNS trên Live — không thể gửi OTP thật'
        },
        503
      );
    }
  }

  const otpProofToken = await signHmacToken(
    {
      typ: 'otp_proof',
      verified: true,
      phoneVerificationStatus: 'VERIFIED',
      targetHash,
      email,
      phone,
      channel: resolvedChannel,
      deliveryMode: resolvedDeliveryMode,
      otpVerificationOrigin,
      staffCode: resolvedCode,
      staffCodeKind: resolvedKind,
      inviteCode: resolvedCode,
      iat: nowSec,
      exp: nowSec + OTP_PROOF_TTL_SEC
    },
    secret
  );

  return jsonResponse({
    ok: true,
    verified: true,
    phoneVerificationStatus: 'VERIFIED',
    channel: resolvedChannel,
    deliveryMode: resolvedDeliveryMode,
    otpVerificationOrigin,
    staffCode: resolvedCode,
    staffCodeKind: resolvedKind,
    inviteCode: resolvedCode,
    otpProofToken
  });
}
