/**
 * Times Travel CTV v6.1 — Zero-Dependency Cloudflare Edge Crypto, Firebase Auth & KV Guard Library.
 * Uses Web Crypto API (RS256 & HMAC-SHA256) natively on Cloudflare Workers / Pages Functions & Node 20+.
 */

export const PROD_ORIGIN = 'https://ctv.timestravel.vn';
export const PILOT_PERSONA_HEADER = 'X-TT-Pilot-Persona';
export const PILOT_TEST_MODE_HEADER = 'X-TT-Pilot-Test-Mode';
export const PILOT_TEST_MODES = Object.freeze({
  PREVIEW: 'preview',
  INTERACTIVE: 'interactive'
});
export const PILOT_TEST_7_ROLES = Object.freeze([
  'founder',
  'ceo',
  'accountant_general',
  'accountant_payment',
  'accountant_tax',
  'sales',
  'ctv'
]);
export const ALLOWED_PILOT_PERSONAS = Object.freeze([
  'founder',
  'ceo',
  'accountant',
  'accountant_general',
  'accountant_tax',
  'accountant_payment',
  'manager',
  'operator',
  'product',
  'sales',
  'ctv'
]);
export const DEFAULT_CORS_ALLOW_HEADERS = 'Content-Type, Authorization, X-TT-Pilot-Persona, X-TT-Pilot-Test-Mode';

export function normalizePilotPersona(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function normalizePilotTestMode(raw) {
  const norm = String(raw || '').trim().toLowerCase();
  if (norm === PILOT_TEST_MODES.INTERACTIVE) return PILOT_TEST_MODES.INTERACTIVE;
  if (norm === PILOT_TEST_MODES.PREVIEW) return PILOT_TEST_MODES.PREVIEW;
  return norm;
}

export function isAllowedPilotPersona(raw) {
  const norm = normalizePilotPersona(raw);
  return Boolean(norm && ALLOWED_PILOT_PERSONAS.includes(norm));
}

export function readPilotPersonaHeader(request) {
  if (!request || typeof request.headers?.get !== 'function') return '';
  return normalizePilotPersona(request.headers.get(PILOT_PERSONA_HEADER) || '');
}

export function readPilotTestModeHeader(request) {
  if (!request || typeof request.headers?.get !== 'function') return '';
  return normalizePilotTestMode(request.headers.get(PILOT_TEST_MODE_HEADER) || '');
}

export function buildStandardCorsHeaders(origin, methods = 'GET, POST, OPTIONS') {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': DEFAULT_CORS_ALLOW_HEADERS,
    Vary: 'Origin'
  };
}
export const SESSION_COOKIE_NAME = 'tt_ctv_sess';
export const SESSION_TTL_SEC = 400 * 24 * 3600; // 400 days RFC 6265bis max + sliding renewal on /api/ctv-refresh (effectively permanent until explicit sign-out or admin lock)
export const REVOKED_ACCESS_CODES = Object.freeze(['MAIHAIDANG', 'TIMES160120']);
export const DEFAULT_QUICK_ACCESS_CODE = 'TIMESTRAVEL2027';
export const DEFAULT_PUBLIC_SIGNUP_CODE = '';
export const DEFAULT_QUICK_CODE_EPOCH = 2;
export const FORBIDDEN_PRICE_SHEET_ID = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';

export async function isForbiddenTargetSheetId(sheetId) {
  const raw = String(sheetId || '').trim();
  if (!raw) return false;
  const urlMatch = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,})/i.exec(raw);
  const candidate = urlMatch ? urlMatch[1] : raw;
  if (timingSafeEqualStr(candidate, FORBIDDEN_PRICE_SHEET_ID)) return true;
  const forbiddenHash = await sha256HexEdge(FORBIDDEN_PRICE_SHEET_ID);
  if (timingSafeEqualStr(candidate.toLowerCase(), forbiddenHash)) return true;
  const candidateHash = await sha256HexEdge(candidate);
  return timingSafeEqualStr(candidateHash, forbiddenHash);
}

export const EXPLICIT_STAFF_REFERRAL_CODE7_BY_EMAIL = Object.freeze({
  'book.timestravel@gmail.com': 'BOOKTIM',
  'founder@timestravel.vn': 'BOOKTIM',
  'ceo@timestravel.vn': 'PHAMHUY',
  'smpt@timestravel.vn': 'PTHAOPT',
  'ados@timestravel.vn': 'PLINHAD',
  'op@timestravel.vn': 'NGOCBIC',
  'smdn@timestravel.vn': 'GIANGDN',
  'ceohn@timestravel.vn': 'CHINHHN',
  'smhn@timestravel.vn': 'TRANGHN'
});

export const FOUNDER_PAIR_EMAILS = Object.freeze(['book.timestravel@gmail.com', 'founder@timestravel.vn']);
export const AUTO_REVOKE_PROTECTED_EMAILS = Object.freeze([
  'book.timestravel@gmail.com',
  'founder@timestravel.vn',
  'quycryparis@gmail.com'
]);
const FOUNDER_EMAILS_SET = new Set(FOUNDER_PAIR_EMAILS);
const AUTO_REVOKE_PROTECTED_SET = new Set(AUTO_REVOKE_PROTECTED_EMAILS);

export function isAutoRevokeProtectedEmail(email) {
  return AUTO_REVOKE_PROTECTED_SET.has(String(email || '').trim().toLowerCase());
}

export function deriveStaffCodeFromEmail(email) {
  const raw = String(email || '').trim().toLowerCase();
  const atIdx = raw.indexOf('@');
  if (atIdx <= 0) return '';
  if (EXPLICIT_STAFF_REFERRAL_CODE7_BY_EMAIL[raw]) {
    return EXPLICIT_STAFF_REFERRAL_CODE7_BY_EMAIL[raw];
  }
  const local = raw.slice(0, atIdx).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (local.length < 7) return '';
  return local.slice(0, 7);
}

export function deriveLegacyStaffCode8FromEmail(email) {
  const raw = String(email || '').trim();
  const atIdx = raw.indexOf('@');
  if (atIdx <= 0) return '';
  const local = raw.slice(0, atIdx).replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
  return local.length >= 2 ? local : '';
}

export function deriveLegacyStaffCode7FromEmail(email) {
  return deriveStaffCodeFromEmail(email);
}

export function normalizeStaffCodeInput(raw) {
  return String(raw || '').trim().toUpperCase();
}

export function isValidPrimaryStaffReferralCode7(raw) {
  return /^[A-Z0-9]{7}$/.test(normalizeStaffCodeInput(raw));
}

export function isValidStaffReferralCode(raw) {
  return /^[A-Z0-9]{2,32}$/.test(normalizeStaffCodeInput(raw));
}

export function generateUniqueStaffReferralCode(staffId, usedCodesSet = null) {
  const cleanId = String(staffId || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleanId) return '';
  const used = new Set();
  if (usedCodesSet instanceof Set || Array.isArray(usedCodesSet)) {
    for (const item of usedCodesSet) {
      const norm = normalizeStaffCodeInput(item);
      if (norm) used.add(norm);
    }
  }
  const base = `TT${cleanId}`.slice(0, 32);
  if (!used.has(base)) return base;
  for (let suffix = 2; suffix < 10000; suffix += 1) {
    const suffixStr = String(suffix);
    const candidate = `${base.slice(0, Math.max(2, 32 - suffixStr.length))}${suffixStr}`;
    if (!used.has(candidate)) return candidate;
  }
  return '';
}

function isMgtTabActiveReferralStatus(raw) {
  const norm = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (!norm) return true;
  return norm === 'ACTIVE' || norm === 'DANG DUNG' || norm === 'BAT' || norm === 'HOAT DONG';
}

export function isValidStaffCodeFormat(raw) {
  return /^[A-Z0-9_-]{2,32}$/.test(normalizeStaffCodeInput(raw));
}

const DEFAULT_REVOKED_STAFF_CODES_SET = Object.freeze(['DDOMICE', 'DDOMICEH']);

function isValidStaffEmailBasic(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function getIdentityOwnerKey(item) {
  if (FOUNDER_EMAILS_SET.has(item.email)) return '__founder_pair__';
  if (item.staffId) return `staff:${item.staffId}`;
  return item.email;
}

/**
 * Resolves staff referral codes:
 * - Single-source records from tab "MÃ GIỚI THIỆU" (`referralCodeSource === 'ma_gioi_thieu_tab'`):
 *   strictly use `src.staffCode` / `src.referralCode` (2..32 alphanumeric chars); NEVER derive 7 chars from email.
 * - Legacy records: exact 7-character primary staff referral codes (no auto-padding for < 7 char emails),
 *   hidden legacy 8-character & short aliases, Founder pair unification (BOOKTIM),
 *   shared-mailbox & emailVerified guards, and conflict detection (never auto-appends 1, 2).
 */
export function resolveStaffCodeAssignments(staffRecords = [], { revokedCodes = DEFAULT_REVOKED_STAFF_CODES_SET } = {}) {
  const list = Array.isArray(staffRecords) ? staffRecords : [];
  const revokedSet = new Set(
    [...DEFAULT_REVOKED_STAFF_CODES_SET, ...(Array.isArray(revokedCodes) || revokedCodes instanceof Set ? revokedCodes : [])]
      .map((c) => normalizeStaffCodeInput(c))
      .filter(Boolean)
  );

  const prepared = list.map((rec) => {
    const src = rec && typeof rec === 'object' ? rec : {};
    const email = String(src.email || '').trim().toLowerCase();
    const staffId = String(src.staffId || '').trim().toUpperCase();
    const isFromMgtTab = String(src.referralCodeSource || '').trim().toLowerCase() === 'ma_gioi_thieu_tab';
    const status = String(src.status || 'ACTIVE').trim().toUpperCase();
    const isActive = src.active !== false
      && src.departed !== true
      && src.paused !== true
      && status !== 'REVOKED'
      && status !== 'INACTIVE'
      && status !== 'DEPARTED'
      && status !== 'PAUSED';
    const hasValidEmail = isValidStaffEmailBasic(email);
    const emailVerified = src.emailVerified !== false;
    const isSharedMailbox = src.isSharedMailbox === true;
    const hasIdentity = hasValidEmail || (isFromMgtTab && Boolean(staffId));
    const eligible = isActive && hasIdentity && emailVerified && !isSharedMailbox;

    if (isFromMgtTab) {
      const rawRefStatus = String(src.referralCodeStatus || '').trim();
      const isMgtCodeLocked = Boolean(
        src.referralCodeLocked === true
        || (rawRefStatus && !isMgtTabActiveReferralStatus(rawRefStatus))
      );
      const mgtRawCode = normalizeStaffCodeInput(src.staffCodeOverride || src.staffCode || src.referralCode || '');
      const candidatePrimary = (eligible && !isMgtCodeLocked && mgtRawCode && isValidStaffReferralCode(mgtRawCode))
        ? mgtRawCode
        : '';
      const candidateAliases = [];
      if (candidatePrimary && Array.isArray(src.staffCodeAliases)) {
        const seenAlias = new Set();
        for (const a of src.staffCodeAliases) {
          const norm = normalizeStaffCodeInput(a);
          if (!norm || !isValidStaffReferralCode(norm) || revokedSet.has(norm) || norm === candidatePrimary || seenAlias.has(norm)) continue;
          seenAlias.add(norm);
          candidateAliases.push(norm);
        }
      }
      return {
        src,
        email,
        staffId,
        isActive,
        hasValidEmail,
        emailVerified,
        isSharedMailbox,
        eligible,
        needsExplicitCode7: false,
        derived7: '',
        legacy8: '',
        candidatePrimary,
        candidateAliases
      };
    }

    const explicitOverride = normalizeStaffCodeInput(src.staffCodeOverride || src.staffCode || '');
    const derived7 = eligible ? deriveStaffCodeFromEmail(email) : '';
    const legacy8 = eligible ? deriveLegacyStaffCode8FromEmail(email) : '';
    const localPrefix = hasValidEmail
      ? email.slice(0, email.indexOf('@')).replace(/[^a-zA-Z0-9]/g, '').toUpperCase()
      : '';
    const validOverride7 = explicitOverride && isValidPrimaryStaffReferralCode7(explicitOverride) ? explicitOverride : '';
    const candidatePrimary = eligible ? (validOverride7 || derived7) : '';
    const needsExplicitCode7 = Boolean(eligible && !candidatePrimary && localPrefix.length >= 2 && localPrefix.length < 7);

    const rawAliases = [];
    if (Array.isArray(src.staffCodeAliases)) rawAliases.push(...src.staffCodeAliases);
    if (Array.isArray(src.legacyStaffCodes)) rawAliases.push(...src.legacyStaffCodes);
    if (legacy8 && legacy8 !== candidatePrimary) rawAliases.push(legacy8);
    if (localPrefix.length >= 2 && localPrefix.length < 7 && localPrefix !== candidatePrimary) {
      rawAliases.push(localPrefix);
    }
    if (FOUNDER_EMAILS_SET.has(email)) {
      rawAliases.push('BOOKTIME', 'FOUNDER');
    }

    const candidateAliases = [];
    const seenAlias = new Set();
    for (const a of rawAliases) {
      const norm = normalizeStaffCodeInput(a);
      if (!norm || !isValidStaffCodeFormat(norm) || revokedSet.has(norm) || norm === candidatePrimary || seenAlias.has(norm)) continue;
      seenAlias.add(norm);
      candidateAliases.push(norm);
    }

    return {
      src,
      email,
      staffId,
      isActive,
      hasValidEmail,
      emailVerified,
      isSharedMailbox,
      eligible,
      needsExplicitCode7,
      derived7,
      legacy8,
      candidatePrimary,
      candidateAliases
    };
  });

  // Track primary code ownership by logical person (Founder pair & duplicate email/staffId do not self-conflict)
  const primaryOwners = new Map();
  for (const item of prepared) {
    if (!item.eligible || !item.candidatePrimary || revokedSet.has(item.candidatePrimary)) continue;
    if (!primaryOwners.has(item.candidatePrimary)) primaryOwners.set(item.candidatePrimary, new Set());
    primaryOwners.get(item.candidatePrimary).add(getIdentityOwnerKey(item));
  }

  // Track candidate alias ownership across active non-conflicting records
  const aliasOwners = new Map();
  for (const item of prepared) {
    if (!item.eligible || !item.candidatePrimary || revokedSet.has(item.candidatePrimary)) continue;
    if ((primaryOwners.get(item.candidatePrimary)?.size || 0) > 1) continue;
    for (const alias of item.candidateAliases) {
      if (!aliasOwners.has(alias)) aliasOwners.set(alias, new Set());
      aliasOwners.get(alias).add(getIdentityOwnerKey(item));
    }
  }

  return prepared.map((item) => {
    const ownerKey = getIdentityOwnerKey(item);
    if (!item.eligible || !item.candidatePrimary || revokedSet.has(item.candidatePrimary)) {
      return {
        ...item.src,
        email: item.email,
        staffCode: '',
        staffCodeConflict: false,
        conflictCode: '',
        needsExplicitCode7: item.needsExplicitCode7,
        legacyStaffCodes: [],
        staffCodeAliases: []
      };
    }

    const owners = primaryOwners.get(item.candidatePrimary);
    if (owners && owners.size > 1) {
      // Conflict across >= 2 distinct active staff identities: NEVER auto-assign (no 1, 2 suffix); flag for Admin
      return {
        ...item.src,
        email: item.email,
        staffCode: '',
        staffCodeConflict: true,
        conflictCode: item.candidatePrimary,
        needsExplicitCode7: false,
        legacyStaffCodes: [],
        staffCodeAliases: []
      };
    }

    const safeLegacy = [];
    for (const alias of item.candidateAliases) {
      if (revokedSet.has(alias)) continue;
      const pOwners = primaryOwners.get(alias);
      if (pOwners && (pOwners.size > 1 || (pOwners.size === 1 && !pOwners.has(ownerKey)))) continue;
      const aOwners = aliasOwners.get(alias);
      if (aOwners && aOwners.size > 1) continue;
      safeLegacy.push(alias);
    }

    const aliases = [item.candidatePrimary, ...safeLegacy];
    return {
      ...item.src,
      email: item.email,
      staffCode: item.candidatePrimary,
      staffCodeConflict: false,
      conflictCode: '',
      needsExplicitCode7: false,
      legacyStaffCodes: safeLegacy,
      staffCodeAliases: aliases
    };
  });
}

export function sanitizeSpreadsheetCell(raw, { maxLen = 240 } = {}) {
  const str = String(raw ?? '');
  const limit = Math.max(1, Number(maxLen) || 240);
  const hadLeadingFormulaTrigger = /^\s*[=+\-@\t\r]/.test(str);
  let cleaned = str.replace(/[\r\n\t\x00-\x1F]+/g, ' ').trim();
  if (!cleaned) return '';
  if (/^\s*[=+\-@]/.test(cleaned) || (hadLeadingFormulaTrigger && /^[=+\-@]/.test(cleaned))) {
    cleaned = "'" + cleaned;
  }
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

export function maskPhoneForSheet(phone) {
  const norm = normalizeVnPhone(phone);
  const digits = norm.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length >= 7) {
    return `${digits.slice(0, 3)}***${digits.slice(-4)}`;
  }
  if (digits.length > 4) {
    return `***${digits.slice(-4)}`;
  }
  return '***';
}

export function normalizeVnPhone(raw) {
  const cleaned = String(raw || '').trim().replace(/[\s.()-]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+84')) return '0' + cleaned.slice(3);
  if (cleaned.startsWith('84') && cleaned.length === 11) return '0' + cleaned.slice(2);
  return cleaned;
}

export function isValidVnPhone(raw) {
  return /^0[35789]\d{8}$/.test(normalizeVnPhone(raw));
}

export const ADMIN_PERMISSION_KEYS = Object.freeze([
  'design_media',
  'deals_stopsales',
  'inventory_flights',
  'write_content',
  'edit_hotel_sync',
  'approve_ctv',
  'ai_email_connect',
  'manage_requests',
  'manage_sales_duty',
  'manage_ctv_vouchers',
  'manage_voucher_catalog',
  'ops_access',
  'ops_orders',
  'ops_suppliers',
  'ops_email_send',
  'ops_finance',
  'ops_commissions',
  'ops_golive',
  'ops_staff_view',
  'ops_staff_sensitive',
  'ops_delete_orders'
]);

export const OPS_ROLE_KEYS = Object.freeze([
  'super_admin',
  'ops_manager',
  'ops_accountant',
  'ops_product',
  'ops_operator',
  'ops_sales'
]);

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64uEncodeBytes(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64uEncodeJson(obj) {
  return b64uEncodeBytes(enc.encode(JSON.stringify(obj)));
}

export function b64uDecodeBytes(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = String(str).replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function b64uDecodeJson(str) {
  return JSON.parse(dec.decode(b64uDecodeBytes(str)));
}

export function timingSafeEqualStr(a, b) {
  const sa = enc.encode(String(a || ''));
  const sb = enc.encode(String(b || ''));
  const maxLen = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (sa[i] || 0) ^ (sb[i] || 0);
  }
  return diff === 0;
}

export async function sha256HexEdge(text) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(String(text || '')));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hmacSha256HexEdge(message, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret || '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(message || '')));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

function pemToArrayBuffer(pem) {
  const cleaned = String(pem || '')
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  return b64uDecodeBytes(cleaned.replace(/\+/g, '-').replace(/\//g, '_')).buffer;
}

export async function signRs256Jwt(payload, privateKeyPem, extraHeader = {}) {
  const header = { alg: 'RS256', typ: 'JWT', ...extraHeader };
  const signingInput = `${b64uEncodeJson(header)}.${b64uEncodeJson(payload)}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(signingInput));
  return `${signingInput}.${b64uEncodeBytes(new Uint8Array(sig))}`;
}

export async function signHmacToken(payload, secret) {
  const body = b64uEncodeJson(payload);
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret || '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  return `${body}.${b64uEncodeBytes(new Uint8Array(sig))}`;
}

export async function verifyHmacToken(token, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret || '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expectedSig = b64uEncodeBytes(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body))));
  if (!timingSafeEqualStr(sig, expectedSig)) return null;
  try {
    const payload = b64uDecodeJson(body);
    if (payload.exp && nowSec > Number(payload.exp)) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Mint a real Firebase Custom Token (signed RS256 by Service Account).
 * Firebase Auth Web SDK accepts this via signInWithCustomToken(auth, token).
 */
export async function mintFirebaseCustomToken(env, uid, claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const saEmail = env.FB_SA_CLIENT_EMAIL;
  const saKey = env.FB_SA_PRIVATE_KEY;
  if (!saEmail || !saKey) throw new Error('MISSING_FB_SA_SECRETS');
  return signRs256Jwt(
    {
      iss: saEmail,
      sub: saEmail,
      aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
      iat: now,
      exp: now + 3600,
      uid: String(uid).slice(0, 128),
      claims
    },
    saKey
  );
}

/**
 * Mint a Google OAuth2 Access Token for Service Account (Firestore & IdentityToolkit Admin APIs).
 */
export async function getGoogleSaAccessToken(env, scope, fetcher = fetch) {
  const now = Math.floor(Date.now() / 1000);
  const assertion = await signRs256Jwt(
    {
      iss: env.FB_SA_CLIENT_EMAIL,
      scope,
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600
    },
    env.FB_SA_PRIVATE_KEY
  );
  const res = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) throw new Error('GOOGLE_OAUTH_FAILED');
  return data.access_token;
}

export function parseCtvCodesConfig(rawJson) {
  try {
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    if (!parsed || typeof parsed !== 'object' || !parsed.codes || typeof parsed.codes !== 'object') {
      return { epoch: 1, quickCodeEpoch: DEFAULT_QUICK_CODE_EPOCH, codes: {} };
    }
    const parsedQuickEpoch = Number(parsed.quickCodeEpoch || DEFAULT_QUICK_CODE_EPOCH);
    return {
      epoch: Number(parsed.epoch || 1),
      quickCodeEpoch: Number.isFinite(parsedQuickEpoch) && parsedQuickEpoch >= DEFAULT_QUICK_CODE_EPOCH
        ? parsedQuickEpoch
        : DEFAULT_QUICK_CODE_EPOCH,
      codes: parsed.codes
    };
  } catch {
    return { epoch: 1, quickCodeEpoch: DEFAULT_QUICK_CODE_EPOCH, codes: {} };
  }
}

export function matchShortAccessCode(inputCode, config, nowMs = Date.now()) {
  const normalized = String(inputCode || '').trim().toUpperCase();
  if (normalized.length < 4 || normalized.length > 64) return null;
  for (const revoked of REVOKED_ACCESS_CODES) {
    if (timingSafeEqualStr(normalized, revoked)) return null;
  }
  const codes = (config && typeof config === 'object' && config.codes && typeof config.codes === 'object')
    ? config.codes
    : {};
  const epoch = Number(config?.epoch || 1);
  const quickCodeEpoch = Math.max(DEFAULT_QUICK_CODE_EPOCH, Number(config?.quickCodeEpoch || DEFAULT_QUICK_CODE_EPOCH));
  for (const [codeKey, meta] of Object.entries(codes)) {
    const candidate = String(codeKey || '').trim().toUpperCase();
    if (!candidate || !timingSafeEqualStr(normalized, candidate)) continue;
    const status = String(meta?.status || 'active').toLowerCase();
    if (status === 'revoked' || status === 'disabled') return null;
    if (meta?.expiresAt) {
      const expMs = Date.parse(String(meta.expiresAt));
      if (Number.isFinite(expMs) && nowMs > expMs) return null;
    }
    const isQuick = timingSafeEqualStr(candidate, DEFAULT_QUICK_ACCESS_CODE) || String(meta?.group || '').toLowerCase() === 'quick';
    return {
      code: candidate,
      group: String(meta?.group || (isQuick ? 'quick' : 'general')).replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || (isQuick ? 'quick' : 'general'),
      status,
      epoch,
      ...(isQuick ? { isQuickCode: true, quickCodeEpoch } : {})
    };
  }
  if (timingSafeEqualStr(normalized, DEFAULT_QUICK_ACCESS_CODE)) {
    return {
      code: DEFAULT_QUICK_ACCESS_CODE,
      group: 'quick',
      status: 'active',
      epoch,
      quickCodeEpoch,
      isQuickCode: true
    };
  }
  return null;
}

export async function verifyTurnstile(token, ip, secretKey, fetcher = fetch) {
  if (!secretKey) return { ok: true, skipped: true }; // Local dev without secret
  if (!token || typeof token !== 'string' || token.length < 10) return { ok: false, reason: 'MISSING_TURNSTILE' };
  const res = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      secret: secretKey,
      response: token,
      remoteip: ip || ''
    })
  });
  const data = await res.json().catch(() => null);
  return { ok: Boolean(data?.success), reason: data?.['error-codes']?.[0] || '' };
}

/**
 * KV Sliding/Fixed Window Rate Limiter.
 * Example: maxAttempts=5, windowSec=1800 -> blocks on 5th failed attempt for 30 minutes (HTTP 429).
 */
export async function checkRateLimit(kv, key, { maxAttempts = 5, windowSec = 1800 } = {}) {
  if (!kv) return { allowed: true, count: 0, remaining: maxAttempts };
  const raw = await kv.get(key);
  const count = Number(raw || 0);
  if (count >= maxAttempts) {
    return { allowed: false, count, remaining: 0, retryAfterSec: windowSec };
  }
  return { allowed: true, count, remaining: Math.max(0, maxAttempts - count) };
}

export async function recordRateLimitHit(kv, key, { windowSec = 1800 } = {}) {
  if (!kv) return 1;
  const next = Number((await kv.get(key)) || 0) + 1;
  await kv.put(key, String(next), { expirationTtl: windowSec });
  return next;
}

export async function resetRateLimit(kv, key) {
  if (!kv) return;
  try { await kv.delete(key); } catch {}
}

export function getClientIp(request) {
  return request.headers.get('CF-Connecting-IP')
    || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim()
    || '0.0.0.0';
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function buildSessionCookieHeader(token, { clear = false, remember = true } = {}) {
  if (clear) {
    return `${SESSION_COOKIE_NAME}=; Path=/api/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
  }
  const base = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/api/; HttpOnly; Secure; SameSite=Lax`;
  return remember === false ? base : `${base}; Max-Age=${SESSION_TTL_SEC}`;
}

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

export function isAllowedOrigin(origin, env = {}) {
  if (!origin) return true; // Same-origin navigations or non-CORS requests
  const prod = String(env.PUBLIC_ORIGIN || PROD_ORIGIN).replace(/\/$/, '');
  if (origin === prod) return true;
  if (/^https:\/\/(?:[a-z0-9-]+\.)?(?:timestravelctv-app|timestravel-ctv)\.pages\.dev$/i.test(origin)) return true;
  if (/^http:\/\/localhost(?::\d+)?$/i.test(origin) || /^http:\/\/127\.0\.0\.1(?::\d+)?$/i.test(origin)) return true;
  return false;
}

export function parseFirestoreValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(parseFirestoreValue);
  if ('mapValue' in v) {
    const obj = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) obj[k] = parseFirestoreValue(val);
    return obj;
  }
  return null;
}

export function parseFirestoreDoc(doc) {
  if (!doc || !doc.fields) return null;
  const out = {};
  for (const [k, v] of Object.entries(doc.fields)) out[k] = parseFirestoreValue(v);
  return out;
}

export function toFirestoreValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFirestoreValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = toFirestoreValue(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

/* ===== v6.2 High-Scale Edge Helpers (SA Token Isolate Cache + Firebase ID Token RS256 JWK Verify + v6.8.4 2-Tier Lock Cache) ===== */
const SA_TOKEN_CACHE = new Map();
const SA_TOKEN_INFLIGHT = new Map();
const CTV_APPROVAL_CACHE = new Map();
const CTV_APPROVAL_INFLIGHT = new Map();
const ACCOUNT_LOCK_CACHE = new Map();
const ACCOUNT_LOCK_INFLIGHT = new Map();
const CTV_LOCK_CACHE = new Map();
const CTV_LOCK_INFLIGHT = new Map();
const ACTIVE_DATA_ENV_CACHE = new Map();
const ACCOUNT_LOCK_TTL_MS = 2000;
const ACCOUNT_LOCK_STALE_GRACE_MS = 15000;
const ACTIVE_DATA_ENV_TTL_MS = 5000;
let GOOGLE_JWK_CACHE = { keys: null, expMs: 0 };

export const CTV_LOCKED_MESSAGE_VI = 'Tài khoản thành viên của bạn đang tạm khóa. Vui lòng liên hệ Times Travel để được hỗ trợ.';

export function buildCtvLockDocId(dataEnv = 'pilot', uid = '') {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanUid = String(uid || '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 96);
  if (!cleanUid) return '';
  return `ctv_${envTag}__${cleanUid}`;
}

export function clearEdgeAuthCachesForTest() {
  SA_TOKEN_CACHE.clear();
  SA_TOKEN_INFLIGHT.clear();
  CTV_APPROVAL_CACHE.clear();
  CTV_APPROVAL_INFLIGHT.clear();
  ACCOUNT_LOCK_CACHE.clear();
  ACCOUNT_LOCK_INFLIGHT.clear();
  CTV_LOCK_CACHE.clear();
  CTV_LOCK_INFLIGHT.clear();
  ACTIVE_DATA_ENV_CACHE.clear();
  GOOGLE_JWK_CACHE = { keys: null, expMs: 0 };
}

export function invalidateAccountLockCache(dataEnv = '', uid = '') {
  if (!dataEnv && !uid) {
    ACCOUNT_LOCK_CACHE.clear();
    CTV_LOCK_CACHE.clear();
    return;
  }
  if (uid) {
    const cleanUid = String(uid).trim();
    for (const key of Array.from(CTV_LOCK_CACHE.keys())) {
      if (key.endsWith(`__${cleanUid}`)) CTV_LOCK_CACHE.delete(key);
    }
  }
  if (dataEnv) {
    const docId = dataEnv === 'live' ? 'live_registry' : 'pilot_registry';
    const ctvPrefix = `|ctv_${dataEnv === 'live' ? 'live' : 'pilot'}__`;
    for (const key of Array.from(ACCOUNT_LOCK_CACHE.keys())) {
      if (key.endsWith(`|${docId}`)) ACCOUNT_LOCK_CACHE.delete(key);
    }
    for (const key of Array.from(CTV_LOCK_CACHE.keys())) {
      if (key.includes(ctvPrefix)) CTV_LOCK_CACHE.delete(key);
    }
  }
}

export async function resolveActiveDataEnvCachedEdge(env, fetcher = fetch, { bypassCache = false } = {}) {
  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const now = Date.now();
  if (!bypassCache) {
    const cached = ACTIVE_DATA_ENV_CACHE.get(projectId);
    if (cached && cached.expMs > now) return cached.dataEnv;
  }
  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return env?.OPS_ACTIVE_DATA_ENV === 'live' ? 'live' : 'pilot';
  }
  try {
    const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/ops_system_config/default`;
    const res = await fetcher(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${saToken}` }
    });
    if (res.ok) {
      const doc = parseFirestoreDoc(await res.json().catch(() => null)) || {};
      const resolved = doc.activeDataEnv === 'live' ? 'live' : 'pilot';
      ACTIVE_DATA_ENV_CACHE.set(projectId, { dataEnv: resolved, expMs: Date.now() + ACTIVE_DATA_ENV_TTL_MS });
      return resolved;
    }
  } catch {
    // Fallback to cached or env default
  }
  const stale = ACTIVE_DATA_ENV_CACHE.get(projectId);
  if (stale?.dataEnv) return stale.dataEnv;
  return env?.OPS_ACTIVE_DATA_ENV === 'live' ? 'live' : 'pilot';
}

export async function getCachedGoogleSaAccessToken(env, scope, fetcher = fetch) {
  const key = `${env?.FB_SA_CLIENT_EMAIL || ''}|${scope || ''}`;
  const now = Date.now();
  const hit = SA_TOKEN_CACHE.get(key);
  if (hit && hit.token && hit.expMs > now + 60_000) {
    return hit.token;
  }
  if (SA_TOKEN_INFLIGHT.has(key)) {
    return SA_TOKEN_INFLIGHT.get(key);
  }
  const p = (async () => {
    try {
      const token = await getGoogleSaAccessToken(env, scope, fetcher);
      SA_TOKEN_CACHE.set(key, { token, expMs: Date.now() + 50 * 60 * 1000 });
      return token;
    } finally {
      SA_TOKEN_INFLIGHT.delete(key);
    }
  })();
  SA_TOKEN_INFLIGHT.set(key, p);
  return p;
}

async function fetchAccountLockRegistry(env, dataEnv = 'pilot', bypassCache = false, fetcher = fetch, { failClosed = false } = {}) {
  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const docId = dataEnv === 'live' ? 'live_registry' : 'pilot_registry';
  const cacheKey = `${projectId}|${docId}`;
  const now = Date.now();
  const cached = ACCOUNT_LOCK_CACHE.get(cacheKey);
  if (!bypassCache) {
    if (cached && cached.expMs > now) return { ok: true, data: cached.data };
    if (ACCOUNT_LOCK_INFLIGHT.has(cacheKey)) return ACCOUNT_LOCK_INFLIGHT.get(cacheKey);
  }
  const loader = (async () => {
    try {
      const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/ops_account_locks/${encodeURIComponent(docId)}`;
      const res = await fetcher(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${saToken}` }
      });
      if (res.status === 404) {
        const empty = { byEmail: {}, byUid: {} };
        ACCOUNT_LOCK_CACHE.set(cacheKey, { data: empty, expMs: Date.now() + ACCOUNT_LOCK_TTL_MS, fetchedAt: Date.now() });
        return { ok: true, data: empty };
      }
      if (!res.ok) {
        if (!bypassCache && cached && (Date.now() - cached.fetchedAt) <= ACCOUNT_LOCK_STALE_GRACE_MS) {
          return { ok: true, data: cached.data, stale: true };
        }
        if (failClosed) {
          return { ok: false, unavailable: true, status: 503, upstreamStatus: res.status };
        }
        return { ok: true, data: { byEmail: {}, byUid: {} } };
      }
      const doc = parseFirestoreDoc(await res.json().catch(() => null)) || {};
      const data = {
        byEmail: (doc.byEmail && typeof doc.byEmail === 'object') ? doc.byEmail : {},
        byUid: (doc.byUid && typeof doc.byUid === 'object') ? doc.byUid : {}
      };
      ACCOUNT_LOCK_CACHE.set(cacheKey, { data, expMs: Date.now() + ACCOUNT_LOCK_TTL_MS, fetchedAt: Date.now() });
      return { ok: true, data };
    } catch {
      if (!bypassCache && cached && (Date.now() - cached.fetchedAt) <= ACCOUNT_LOCK_STALE_GRACE_MS) {
        return { ok: true, data: cached.data, stale: true };
      }
      if (failClosed) {
        return { ok: false, unavailable: true, status: 503 };
      }
      return { ok: true, data: { byEmail: {}, byUid: {} } };
    } finally {
      if (!bypassCache) ACCOUNT_LOCK_INFLIGHT.delete(cacheKey);
    }
  })();
  if (!bypassCache) ACCOUNT_LOCK_INFLIGHT.set(cacheKey, loader);
  return loader;
}

/**
 * v6.10.8 (T25-M01 — Hybrid O(1) Per-CTV Lock Doc Reader):
 * Reads ops_account_locks/ctv_${dataEnv}__${uid} (< 450 bytes, never hits 1 MiB bottleneck).
 * - Auth / Mutation paths (bypassCache: true, failClosed: true): Fail-Closed 503 on Firestore 5xx/timeout.
 * - Read paths (catalog-edge): 2000ms TTL + inflight coalescing + 15000ms stale grace -> Fail-Closed 503 after 15s.
 */
async function fetchPerCtvLockDoc(env, dataEnv = 'pilot', uid = '', bypassCache = false, fetcher = fetch, { failClosed = false } = {}) {
  const docId = buildCtvLockDocId(dataEnv, uid);
  if (!docId) return { ok: true, entry: null };
  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const cacheKey = `${projectId}|${docId}`;
  const now = Date.now();
  const cached = CTV_LOCK_CACHE.get(cacheKey);
  if (!bypassCache) {
    if (cached && cached.expMs > now) return { ok: true, entry: cached.entry };
    if (CTV_LOCK_INFLIGHT.has(cacheKey)) return CTV_LOCK_INFLIGHT.get(cacheKey);
  }
  const loader = (async () => {
    try {
      const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/ops_account_locks/${encodeURIComponent(docId)}`;
      const res = await fetcher(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${saToken}` }
      });
      if (res.status === 404) {
        CTV_LOCK_CACHE.set(cacheKey, { entry: null, expMs: Date.now() + ACCOUNT_LOCK_TTL_MS, fetchedAt: Date.now() });
        return { ok: true, entry: null };
      }
      if (!res.ok) {
        if (!bypassCache && cached && (Date.now() - cached.fetchedAt) <= ACCOUNT_LOCK_STALE_GRACE_MS) {
          return { ok: true, entry: cached.entry, stale: true };
        }
        if (failClosed) {
          return { ok: false, unavailable: true, status: 503, upstreamStatus: res.status };
        }
        return { ok: true, entry: null };
      }
      const entry = parseFirestoreDoc(await res.json().catch(() => null)) || null;
      CTV_LOCK_CACHE.set(cacheKey, { entry, expMs: Date.now() + ACCOUNT_LOCK_TTL_MS, fetchedAt: Date.now() });
      return { ok: true, entry };
    } catch {
      if (!bypassCache && cached && (Date.now() - cached.fetchedAt) <= ACCOUNT_LOCK_STALE_GRACE_MS) {
        return { ok: true, entry: cached.entry, stale: true };
      }
      if (failClosed) {
        return { ok: false, unavailable: true, status: 503 };
      }
      return { ok: true, entry: null };
    } finally {
      if (!bypassCache) CTV_LOCK_INFLIGHT.delete(cacheKey);
    }
  })();
  if (!bypassCache) CTV_LOCK_INFLIGHT.set(cacheKey, loader);
  return loader;
}

/**
 * Layer 4 of CTV Lock (Live-only Identity Toolkit disableUser — strict Pilot Firewall!).
 */
export async function setFirebaseUserDisabledLiveOnly(env, { uid = '', disabled = true, dataEnv = 'pilot' } = {}, fetcher = fetch) {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid) return { ok: false, status: 400, error: 'MISSING_UID' };
  if (String(dataEnv || 'pilot').trim().toLowerCase() !== 'live') {
    return { ok: true, skipped: true, reason: 'PILOT_FIREWALL_NO_IDENTITY_TOOLKIT' };
  }
  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return { ok: false, skipped: true, error: 'SA_NOT_CONFIGURED', fallbackLayersActive: true };
  }
  try {
    const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
    const idToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/identitytoolkit', fetcher);
    const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`;
    const res = await fetcher(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ localId: cleanUid, disableUser: Boolean(disabled) })
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        error: res.status === 403 ? 'IDENTITY_TOOLKIT_IAM_REQUIRED' : `IDENTITY_TOOLKIT_HTTP_${res.status}`,
        detail: txt.slice(0, 200),
        fallbackLayersActive: true
      };
    }
    return { ok: true, status: 200, uid: cleanUid, disabled: Boolean(disabled), liveApplied: true };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      error: 'IDENTITY_TOOLKIT_REQUEST_FAILED',
      detail: String(err?.message || '').slice(0, 200),
      fallbackLayersActive: true
    };
  }
}

/**
 * 2-Tier + Hybrid O(1) Edge Account Lock Guard (v6.8.4 Item #10 + v6.10.8 T25-M01):
 *   - Resolves activeDataEnv automatically when dataEnv is omitted (fixes legacy hardcoded 'pilot' bug!).
 *   - Checks BOTH staff registry (ops_account_locks/${env}_registry) AND per-CTV O(1) doc (ops_account_locks/ctv_${env}__${uid}).
 *   - Supports failClosed: true -> returns { locked: true, unavailable: true, status: 503, error: 'AUTH_LOCK_CHECK_UNAVAILABLE' }.
 */
export async function assertNotLoginLockedEdge(
  env,
  { email = '', uid = '', iatSec = 0, dataEnv = '', bypassCache = false, failClosed = false, checkCtvPerDoc = true } = {},
  fetcher = fetch
) {
  const emailLower = String(email || '').trim().toLowerCase();
  const uidClean = String(uid || '').trim();
  if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return { locked: false, skipped: true };
  }
  if (!emailLower && (!uidClean || uidClean.startsWith('ctv_code_'))) {
    return { locked: false, skipped: true };
  }

  const resolvedEnv = (dataEnv === 'live' || dataEnv === 'pilot')
    ? dataEnv
    : await resolveActiveDataEnvCachedEdge(env, fetcher, { bypassCache: false });

  // 1. O(1) Per-CTV Lock Check (priority for personal CTV UIDs)
  if (checkCtvPerDoc !== false && uidClean && !uidClean.startsWith('ctv_code_')) {
    const ctvLockRes = await fetchPerCtvLockDoc(env, resolvedEnv, uidClean, bypassCache, fetcher, { failClosed });
    if (ctvLockRes.unavailable) {
      return {
        locked: true,
        unavailable: true,
        status: 503,
        error: 'AUTH_LOCK_CHECK_UNAVAILABLE',
        reason: 'Không thể xác minh trạng thái tài khoản lúc này. Vui lòng thử lại sau.'
      };
    }
    const ctvEntry = ctvLockRes.entry;
    if (ctvEntry && typeof ctvEntry === 'object') {
      if (ctvEntry.locked === true) {
        return {
          locked: true,
          status: 403,
          error: 'ACCOUNT_LOGIN_LOCKED',
          reason: String(ctvEntry.reason || CTV_LOCKED_MESSAGE_VI),
          ctvUid: uidClean,
          clearCookieHeader: buildSessionCookieHeader('', { clear: true })
        };
      }
      const ctvMinIat = Number(ctvEntry.minIatSec || 0);
      const tokenIat = Number(iatSec || 0);
      if (ctvMinIat > 0 && tokenIat > 0 && tokenIat < ctvMinIat) {
        return {
          locked: true,
          status: 403,
          error: 'ACCOUNT_LOGIN_LOCKED',
          reason: CTV_LOCKED_MESSAGE_VI,
          ctvUid: uidClean,
          clearCookieHeader: buildSessionCookieHeader('', { clear: true })
        };
      }
    }
  }

  // 2. Staff / Legacy Registry Check (ops_account_locks/${env}_registry)
  const regRes = await fetchAccountLockRegistry(env, resolvedEnv, bypassCache, fetcher, { failClosed });
  if (regRes.unavailable) {
    return {
      locked: true,
      unavailable: true,
      status: 503,
      error: 'AUTH_LOCK_CHECK_UNAVAILABLE',
      reason: 'Không thể xác minh trạng thái tài khoản lúc này. Vui lòng thử lại sau.'
    };
  }
  const reg = regRes.data || { byEmail: {}, byUid: {} };
  const entry = (emailLower && reg.byEmail?.[emailLower])
    || (uidClean && reg.byUid?.[uidClean])
    || null;
  if (!entry || typeof entry !== 'object') {
    return { locked: false, dataEnv: resolvedEnv };
  }
  if (entry.locked === true) {
    return {
      locked: true,
      status: 403,
      error: 'ACCOUNT_LOGIN_LOCKED',
      reason: String(entry.reason || (entry.accountType === 'ctv' ? CTV_LOCKED_MESSAGE_VI : 'Tài khoản đã bị Quản trị khóa đăng nhập. Vui lòng liên hệ Quản trị viên.')),
      staffId: String(entry.staffId || ''),
      clearCookieHeader: buildSessionCookieHeader('', { clear: true })
    };
  }
  const minIatSec = Number(entry.minIatSec || 0);
  const tokenIat = Number(iatSec || 0);
  if (minIatSec > 0 && tokenIat > 0 && tokenIat < minIatSec) {
    return {
      locked: true,
      status: 403,
      error: 'ACCOUNT_LOGIN_LOCKED',
      reason: 'Phiên đăng nhập cũ đã hết hiệu lực sau khi mở khóa tài khoản. Vui lòng đăng nhập lại.',
      staffId: String(entry.staffId || ''),
      clearCookieHeader: buildSessionCookieHeader('', { clear: true })
    };
  }
  return { locked: false, dataEnv: resolvedEnv };
}

export async function verifyFirebaseIdTokenAndLockEdge(
  idToken,
  env,
  { bypassCache = true, dataEnv = '', failClosed = false } = {},
  fetcher = fetch
) {
  const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
  const verified = await verifyFirebaseIdTokenEdge(idToken, projectId, fetcher);
  if (!verified) return { ok: false, status: 401, error: 'AUTH_REQUIRED', verified: null };
  const lock = await assertNotLoginLockedEdge(
    env,
    { email: verified.email, uid: verified.uid, iatSec: verified.iat, dataEnv, bypassCache, failClosed },
    fetcher
  );
  if (lock.unavailable) {
    return {
      ok: false,
      status: 503,
      error: 'AUTH_LOCK_CHECK_UNAVAILABLE',
      reason: lock.reason,
      verified
    };
  }
  if (lock.locked) {
    return {
      ok: false,
      status: 403,
      error: 'ACCOUNT_LOGIN_LOCKED',
      reason: lock.reason,
      clearCookieHeader: lock.clearCookieHeader,
      verified
    };
  }
  return { ok: true, status: 200, verified };
}

async function fetchGoogleJwks(fetcher = fetch) {
  const now = Date.now();
  if (GOOGLE_JWK_CACHE.keys && GOOGLE_JWK_CACHE.expMs > now) {
    return GOOGLE_JWK_CACHE.keys;
  }
  const res = await fetcher('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!res.ok) throw new Error('JWK_FETCH_FAILED');
  const data = await res.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  GOOGLE_JWK_CACHE = { keys, expMs: now + 6 * 3600 * 1000 };
  return keys;
}

export async function verifyFirebaseIdTokenEdge(idToken, projectId = 'timestravelctv', fetcher = fetch) {
  if (!idToken || typeof idToken !== 'string') return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  let header, payload;
  try {
    header = b64uDecodeJson(parts[0]);
    payload = b64uDecodeJson(parts[1]);
  } catch {
    return null;
  }
  if (!header || header.alg !== 'RS256' || !header.kid) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload || payload.aud !== projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (!payload.sub || typeof payload.sub !== 'string') return null;
  if (Number(payload.exp || 0) <= nowSec) return null;

  try {
    const keys = await fetchGoogleJwks(fetcher);
    const jwk = keys.find((k) => k && k.kid === header.kid);
    if (!jwk) return null;
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = b64uDecodeBytes(parts[2]);
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      sigBytes,
      enc.encode(`${parts[0]}.${parts[1]}`)
    );
    if (!valid) return null;
    const approvalStatus = payload.approvalStatus !== undefined && payload.approvalStatus !== null
      ? String(payload.approvalStatus).trim().toUpperCase()
      : '';
    const hasExplicitApprovalClaim = Boolean(
      payload.ctvApproved !== undefined
      || payload.ctvAccess !== undefined
      || approvalStatus
    );
    return {
      uid: payload.sub,
      email: String(payload.email || '').toLowerCase(),
      iat: Number(payload.iat || 0),
      role: String(payload.role || 'ctv'),
      isSuperAdmin: payload.isSuperAdmin === true || String(payload.email || '').toLowerCase() === 'book.timestravel@gmail.com',
      isAdmin: payload.isAdmin === true,
      isStaff: payload.isStaff === true,
      ctvAccess: payload.ctvAccess === false ? false : true,
      ctvApproved: payload.ctvApproved === false ? false : true,
      approvalStatus,
      hasExplicitApprovalClaim,
      isQuickCode: payload.isQuickCode === true || String(payload.role || '').toLowerCase() === 'quick' || String(payload.sub || '') === 'ctv_code_quick',
      quickCodeEpoch: Number(payload.quickCodeEpoch || 0),
      sid: String(payload.sid || ''),
      epoch: Number(payload.epoch || 0)
    };
  } catch {
    return null;
  }
}

export const verifyFirebaseIdToken = verifyFirebaseIdTokenEdge;

async function resolveBearerCtvApprovalFromFirestore(uid, env, fetcher = fetch) {
  if (!uid || !env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    return { approved: true, approvalStatus: 'APPROVED' };
  }
  const now = Date.now();
  const cached = CTV_APPROVAL_CACHE.get(uid);
  if (cached && cached.expMs > now) {
    return cached.val;
  }
  if (CTV_APPROVAL_INFLIGHT.has(uid)) {
    return CTV_APPROVAL_INFLIGHT.get(uid);
  }
  const p = (async () => {
    try {
      const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
      const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/portal_ctv_accounts/${encodeURIComponent(uid)}`;
      const res = await fetcher(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${saToken}` }
      });
      if (res.status === 404) {
        // Legacy Grace Rule: existing CTV account without portal_ctv_accounts doc
        const val = { approved: true, approvalStatus: 'APPROVED' };
        CTV_APPROVAL_CACHE.set(uid, { val, expMs: Date.now() + 60_000 });
        return val;
      }
      if (!res.ok) {
        return { approved: true, approvalStatus: 'APPROVED' };
      }
      const doc = parseFirestoreDoc(await res.json().catch(() => null));
      const docStatus = String(doc?.approvalStatus || '').trim().toUpperCase();
      // Legacy Grace Rule: empty approvalStatus -> approved; explicit PENDING_APPROVAL / REJECTED -> blocked 403
      const approved = !docStatus || docStatus === 'APPROVED';
      const val = { approved, approvalStatus: docStatus || 'APPROVED' };
      CTV_APPROVAL_CACHE.set(uid, { val, expMs: Date.now() + (approved ? 60_000 : 30_000) });
      return val;
    } catch {
      return { approved: true, approvalStatus: 'APPROVED' };
    } finally {
      CTV_APPROVAL_INFLIGHT.delete(uid);
    }
  })();
  CTV_APPROVAL_INFLIGHT.set(uid, p);
  return p;
}

function peekBearerClaims(authHdr) {
  if (!authHdr || !authHdr.startsWith('Bearer ')) return null;
  const parts = authHdr.slice(7).trim().split('.');
  if (parts.length !== 3) return null;
  try {
    return b64uDecodeJson(parts[1]);
  } catch {
    return null;
  }
}

export async function authenticateEdgeReader(request, env, fetcher = fetch) {
  const authHdr = request.headers.get('Authorization') || '';
  const cookies = parseCookies(request.headers.get('Cookie') || '');
  const rawSess = cookies[SESSION_COOKIE_NAME];
  let cookiePendingBlock = false;
  if (rawSess) {
    const secret = env?.SESSION_HMAC_SECRET || env?.FB_SA_PRIVATE_KEY;
    if (secret) {
      const sess = await verifyHmacToken(rawSess, secret);
      if (sess && sess.uid && sess.group) {
        const sessStatus = String(sess.approvalStatus || '').trim().toUpperCase();
        if (
          sess.approved === false
          || sess.ctvAccess === false
          || sess.ctvApproved === false
          || ['PENDING_APPROVAL', 'REJECTED'].includes(sessStatus)
        ) {
          cookiePendingBlock = true;
        } else {
          const cfg = parseCtvCodesConfig(env?.CTV_CODES_JSON);
          const peeked = peekBearerClaims(authHdr);
          const bearerStatus = String(peeked?.approvalStatus || '').trim().toUpperCase();
          const bearerConflictsCookie = Boolean(
            peeked && (
              (peeked.sub && String(peeked.sub) !== String(sess.uid))
              || peeked.ctvAccess === false
              || peeked.ctvApproved === false
              || ['PENDING_APPROVAL', 'REJECTED'].includes(bearerStatus)
            )
          );
          const sessIsQuick = sess.isQuickCode === true || String(sess.group || '').toLowerCase() === 'quick';
          if (!bearerConflictsCookie && sessIsQuick && Number(sess.quickCodeEpoch || 0) < Number(cfg.quickCodeEpoch || DEFAULT_QUICK_CODE_EPOCH)) {
            return {
              ok: false,
              status: 401,
              error: 'QUICK_CODE_REVOKED',
              clearCookieHeader: buildSessionCookieHeader('', { clear: true }),
              uid: sess.uid
            };
          }
          if (Number(sess.epoch || 0) >= Number(cfg.epoch || 1)) {
            if (!bearerConflictsCookie) {
              const lockCheck = await assertNotLoginLockedEdge(
                env,
                { email: String(sess.email || '').toLowerCase(), uid: sess.uid, iatSec: Number(sess.iat || 0), bypassCache: false, failClosed: true },
                fetcher
              );
              if (lockCheck.unavailable) {
                return {
                  ok: false,
                  status: 503,
                  error: 'AUTH_LOCK_CHECK_UNAVAILABLE',
                  reason: lockCheck.reason,
                  uid: sess.uid,
                  email: String(sess.email || '').toLowerCase()
                };
              }
              if (lockCheck.locked) {
                return {
                  ok: false,
                  status: 403,
                  error: 'ACCOUNT_LOGIN_LOCKED',
                  reason: lockCheck.reason,
                  clearCookieHeader: lockCheck.clearCookieHeader,
                  uid: sess.uid,
                  email: String(sess.email || '').toLowerCase()
                };
              }
              const quickSessionId = sessIsQuick
                ? (String(sess.sid || '').trim() || (await sha256HexEdge(rawSess)).slice(0, 24))
                : '';
              return {
                ok: true,
                mode: 'cookie',
                uid: sess.uid,
                group: sess.group,
                email: String(sess.email || '').toLowerCase(),
                approved: true,
                approvalStatus: sessStatus || 'APPROVED',
                isQuickCode: sessIsQuick,
                quickSessionId
              };
            }
          }
        }
      }
    }
  }
  if (authHdr.startsWith('Bearer ')) {
    const token = authHdr.slice(7).trim();
    const projectId = String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv');
    const verified = await verifyFirebaseIdTokenEdge(token, projectId, fetcher);
    if (verified) {
      if (verified.isQuickCode) {
        const cfg = parseCtvCodesConfig(env?.CTV_CODES_JSON);
        if (Number(verified.quickCodeEpoch || 0) < Number(cfg.quickCodeEpoch || DEFAULT_QUICK_CODE_EPOCH)) {
          return {
            ok: false,
            status: 401,
            error: 'QUICK_CODE_REVOKED',
            clearCookieHeader: buildSessionCookieHeader('', { clear: true }),
            uid: verified.uid,
            email: verified.email
          };
        }
      }
      if (verified.approvalStatus === 'LOCKED') {
        return {
          ok: false,
          status: 403,
          error: 'ACCOUNT_LOGIN_LOCKED',
          reason: CTV_LOCKED_MESSAGE_VI,
          clearCookieHeader: buildSessionCookieHeader('', { clear: true }),
          uid: verified.uid,
          email: verified.email
        };
      }
      if (
        verified.ctvAccess === false
        || verified.ctvApproved === false
        || ['PENDING_APPROVAL', 'REJECTED'].includes(verified.approvalStatus)
      ) {
        return {
          ok: false,
          status: 403,
          error: 'ACCOUNT_PENDING_APPROVAL',
          approvalStatus: verified.approvalStatus || 'PENDING_APPROVAL',
          uid: verified.uid,
          email: verified.email
        };
      }
      if (
        !verified.isSuperAdmin
        && !verified.isAdmin
        && !verified.isStaff
        && !verified.hasExplicitApprovalClaim
        && !String(verified.uid || '').startsWith('ctv_code_')
      ) {
        const fsApproval = await resolveBearerCtvApprovalFromFirestore(verified.uid, env, fetcher);
        if (!fsApproval.approved) {
          if (String(fsApproval.approvalStatus || '').toUpperCase() === 'LOCKED') {
            return {
              ok: false,
              status: 403,
              error: 'ACCOUNT_LOGIN_LOCKED',
              reason: CTV_LOCKED_MESSAGE_VI,
              clearCookieHeader: buildSessionCookieHeader('', { clear: true }),
              uid: verified.uid,
              email: verified.email
            };
          }
          return {
            ok: false,
            status: 403,
            error: 'ACCOUNT_PENDING_APPROVAL',
            approvalStatus: fsApproval.approvalStatus || 'PENDING_APPROVAL',
            uid: verified.uid,
            email: verified.email
          };
        }
      }
      const bearerLock = await assertNotLoginLockedEdge(
        env,
        { email: verified.email, uid: verified.uid, iatSec: verified.iat, bypassCache: false, failClosed: true },
        fetcher
      );
      if (bearerLock.unavailable) {
        return {
          ok: false,
          status: 503,
          error: 'AUTH_LOCK_CHECK_UNAVAILABLE',
          reason: bearerLock.reason,
          uid: verified.uid,
          email: verified.email
        };
      }
      if (bearerLock.locked) {
        return {
          ok: false,
          status: 403,
          error: 'ACCOUNT_LOGIN_LOCKED',
          reason: bearerLock.reason,
          clearCookieHeader: bearerLock.clearCookieHeader,
          uid: verified.uid,
          email: verified.email
        };
      }
      const bearerIsQuick = verified.isQuickCode === true || String(verified.uid || '') === 'ctv_code_quick';
      const quickSessionId = bearerIsQuick
        ? (String(verified.sid || '').trim() || (await sha256HexEdge(token)).slice(0, 24))
        : '';
      return {
        ok: true,
        mode: 'bearer',
        uid: verified.uid,
        email: verified.email,
        group: verified.isSuperAdmin ? 'super_admin' : verified.role,
        approved: true,
        approvalStatus: verified.approvalStatus || 'APPROVED',
        isQuickCode: bearerIsQuick,
        quickSessionId
      };
    }
  }
  if (cookiePendingBlock) {
    return { ok: false, status: 403, error: 'ACCOUNT_PENDING_APPROVAL' };
  }
  return { ok: false, status: 401, error: 'AUTH_REQUIRED' };
}
