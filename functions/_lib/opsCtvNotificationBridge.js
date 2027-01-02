/**
 * Times Travel CTV v6.11.59 — Wave 0 Shared 3-Channel Notification Bridge (M34.01 & M34.04)
 *
 * Security & Quota Invariants:
 * - buildStrictSingleRecipientMimeRaw: ZERO hidden `Cc:` and ZERO `Bcc:` headers (never calls
 *   opsGmailAdapter.buildRfc2822RawEmail which forces Cc: founder@timestravel.vn).
 * - evaluateNotificationEmailGate: enforces killSwitchRealEmailSend + Pilot Firewall allowlist + `[PILOT] ` prefix.
 * - resolveSystemNotificationMailbox: 5-tier system mailbox order; NEVER picks Sales B's personal mailbox to email Sales A.
 * - notif_stamp_live / notif_stamp_pilot: 1-doc per dataEnv with SHA-256 12-char `byRecipient` map (0 PII, LRU cap 120)
 *   + 3s Edge RAM cache to prevent Thundering Herd (< 29% Spark quota).
 * - dispatchCtvRequest3ChannelNotification: 3 channels (Email + Web Bell + 0-PII Web Push) Fail-Closed with deliveryLog.
 * - hashTrackToken & buildPublicTrackUrl: SHA-256 hex only (0 plaintext token in Firestore), official domain https://ctv.timestravel.vn.
 */
import { b64uEncodeBytes, sha256HexEdge } from './edgeAuth.js';
import {
  OPS_COLLECTIONS,
  cleanOpsDocId,
  normalizeCanonicalStaffId,
  sanitizeOpsText
} from './opsSchema.js';
import {
  SUPER_ADMIN_EMAIL,
  fsDocName,
  fsGetDoc,
  fsListCollection,
  fsPatchDoc,
  loadOpsSystemConfig,
  runFirestoreTransaction
} from './opsFirestore.js';
import {
  decryptSecretPayloadWithMeta,
  encodeMimeUtf8Word,
  gmailSendRawMessage,
  refreshGmailAccessToken
} from './opsGmailAdapter.js';
import {
  buildCtvRequestPushCopy,
  buildOpsCtvRequestNotificationDoc,
  normalizeCtvRequestPushEventKind,
  resolveSalesOwnerIdentity,
  sendOpsCtvRequestWebPush
} from './fcmEdgePush.js';

const enc = new TextEncoder();
const COMPANY_DOMAIN = '@timestravel.vn';
const OFFICIAL_WEB_ORIGIN = 'https://ctv.timestravel.vn';
const STRICT_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;

export const NOTIF_STAMP_DOC_PREFIX = 'notif_stamp';
export const NOTIF_STAMP_MAX_KEYS = 120;
export const NOTIF_STAMP_CACHE_TTL_MS = 3000;

const CTV_EMAIL_SUBJECT_LABELS = Object.freeze({
  created: 'YÊU CẦU ĐƠN MỚI',
  confirmed: 'KHÁCH CHỐT ĐƠN',
  replied: 'PHẢN HỒI MỚI'
});

const SYSTEM_MAILBOX_PRIORITY_EMAILS = Object.freeze([
  'booking@timestravel.vn',
  'noreply@timestravel.vn',
  'ops@timestravel.vn',
  'founder@timestravel.vn'
]);

const FRIENDLY_MAILBOX_NAMES = Object.freeze({
  op: 'Op Timestravel',
  ops: 'Ops Timestravel',
  booking: 'Booking Timestravel',
  noreply: 'Times Travel',
  sales: 'Sales Timestravel',
  founder: 'Founder Timestravel',
  ceo: 'CEO Timestravel',
  cskh: 'CSKH Timestravel',
  ketoan: 'Kế Toán Timestravel',
  touroperators: 'Tour Operators Timestravel',
  dieuhanh: 'Điều Hành Timestravel',
  ados: 'ADOS Timestravel',
  smhn: 'Sales HN Timestravel',
  ceohn: 'VP Hà Nội Timestravel'
});

function sanitizeFriendlyDisplayName(raw) {
  return String(raw ?? '')
    .replace(/[\r\n\x00-\x1F\x7F]+/g, ' ')
    .replace(/["<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

function isUsableFriendlyDisplayName(rawName, email = '') {
  const clean = sanitizeFriendlyDisplayName(rawName);
  if (!clean || clean.length < 2 || clean.includes('@')) return false;
  const localPart = String(email || '').trim().toLowerCase().split('@')[0] || '';
  if (localPart && clean.toLowerCase() === localPart) return false;
  return true;
}

export function deriveFriendlyMailboxName(companyEmail = '') {
  const emailNorm = String(companyEmail || '').trim().toLowerCase();
  if (!emailNorm || !emailNorm.includes('@')) return 'Times Travel';
  const localPart = emailNorm.split('@')[0].trim().toLowerCase();
  if (!localPart) return 'Times Travel';
  if (FRIENDLY_MAILBOX_NAMES[localPart]) return FRIENDLY_MAILBOX_NAMES[localPart];
  const words = localPart
    .split(/[._-]+/)
    .map((w) => w.trim())
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  if (!words.length) return 'Times Travel';
  const joined = words.join(' ');
  return /timestravel|times travel/i.test(joined) ? joined : `${joined} Timestravel`;
}

export function formatNotificationFromHeader(cred = {}) {
  const email = normalizeSingleEmail(cred?.companyEmail || '');
  if (!email) return '';
  const candidates = [cred?.sendAsDisplayName, cred?.displayName, deriveFriendlyMailboxName(email)];
  let chosen = '';
  for (const cand of candidates) {
    if (isUsableFriendlyDisplayName(cand, email)) {
      chosen = sanitizeFriendlyDisplayName(cand);
      break;
    }
  }
  if (!chosen) return email;
  if (/^[\x20-\x7E]+$/.test(chosen)) {
    const needsQuote = /[()<>@,;:\\".[\]]/.test(chosen);
    const formatted = needsQuote
      ? `"${chosen.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
      : chosen;
    return `${formatted} <${email}>`;
  }
  const encoded = encodeMimeUtf8Word(chosen).replace(/\r\n\s+/g, ' ');
  return `${encoded} <${email}>`;
}

const STAMP_RAM_CACHE = new Map();
const EMAIL_INFLIGHT_LOCKS = new Set();

export function clearNotifStampCacheForTest() {
  STAMP_RAM_CACHE.clear();
  EMAIL_INFLIGHT_LOCKS.clear();
}

function normalizeDataEnv(dataEnv, isPilot) {
  if (typeof isPilot === 'boolean') return isPilot ? 'pilot' : 'live';
  return String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
}

export function buildNotifStampDocId(dataEnv = 'pilot', isPilot = undefined) {
  return `${NOTIF_STAMP_DOC_PREFIX}_${normalizeDataEnv(dataEnv, isPilot)}`;
}

function sanitizeHeaderValue(raw, maxLen = 998) {
  const clean = String(raw ?? '').replace(/[\r\n\x00-\x1F\x7F]+/g, ' ').trim();
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

function normalizeSingleEmail(raw) {
  const clean = sanitizeHeaderValue(raw, 254).toLowerCase();
  if (!clean || clean.includes(',') || clean.includes(';') || !STRICT_EMAIL_RE.test(clean)) return '';
  return clean;
}

function toStandardBase64(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) {
    bin += String.fromCharCode(arr[i]);
  }
  return btoa(bin);
}

function wrapBase64Lines(b64, lineLen = 76) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  if (!clean) return '';
  const out = [];
  for (let i = 0; i < clean.length; i += lineLen) {
    out.push(clean.slice(i, i + lineLen));
  }
  return out.join('\r\n');
}

function generateBoundary(prefix = 'tt_notif') {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `==${prefix}_${hex}==`;
}

function escapeHtmlText(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function plainTextToSimpleHtml(text) {
  const escaped = escapeHtmlText(String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n'));
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#111827;">${escaped.replace(/\n/g, '<br>')}</div>`;
}

/**
 * Hash any recipient identifier/email to a 12-char lowercase hex token (0 PII).
 */
export async function hashRecipientKey(recipientIdOrEmail) {
  const clean = String(recipientIdOrEmail || '').trim();
  if (!clean) return '';
  const normalized = clean.includes('@') ? clean.toLowerCase() : clean;
  const fullHex = await sha256HexEdge(normalized);
  return fullHex.slice(0, 12);
}

/**
 * Compute zero-PII recipient keys for ops_system_config/notif_stamp_{live|pilot}.byRecipient:
 *   u_<sha256_12(uid)>, e_<sha256_12(emailLower)>, s_<sha256_12(staffIdUpper)>, r_founder
 */
export async function computeRecipientStampKeys({
  uid = '',
  email = '',
  staffId = '',
  includeFounderRole = false
} = {}) {
  const keys = [];
  const seen = new Set();
  const pushKey = (k) => {
    if (k && !seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  };

  const cleanUid = String(uid || '').trim();
  if (cleanUid) {
    const h = await sha256HexEdge(cleanUid);
    pushKey(`u_${h.slice(0, 12)}`);
  }

  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail) {
    const h = await sha256HexEdge(cleanEmail);
    pushKey(`e_${h.slice(0, 12)}`);
  }

  const cleanStaffId = normalizeCanonicalStaffId(staffId || '') || String(staffId || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (cleanStaffId && !cleanStaffId.includes('@')) {
    const h = await sha256HexEdge(cleanStaffId);
    pushKey(`s_${h.slice(0, 12)}`);
  }

  if (includeFounderRole === true) {
    pushKey('r_founder');
  }

  return keys;
}

const PREHASHED_STAMP_KEY_RE = /^(?:[ues]_[a-f0-9]{12}|r_founder)$/;

async function collectKeysFromMixedInputs(items = [], includeFounderRole = false) {
  const keys = [];
  const seen = new Set();
  const add = (k) => {
    if (k && !seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  };

  for (const item of (Array.isArray(items) ? items : [])) {
    if (!item) continue;
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (!trimmed) continue;
      if (PREHASHED_STAMP_KEY_RE.test(trimmed)) {
        add(trimmed);
      } else if (trimmed.includes('@')) {
        const h = await sha256HexEdge(trimmed.toLowerCase());
        add(`e_${h.slice(0, 12)}`);
      } else if (/^NV\d{3,}$/i.test(trimmed)) {
        const h = await sha256HexEdge(trimmed.toUpperCase());
        add(`s_${h.slice(0, 12)}`);
      } else {
        const h = await sha256HexEdge(trimmed);
        add(`u_${h.slice(0, 12)}`);
      }
    } else if (typeof item === 'object') {
      const computed = await computeRecipientStampKeys({
        uid: item.uid || item.ownerUid || item.recipientUid || '',
        email: item.email || item.ownerEmail || item.recipientEmail || '',
        staffId: item.staffId || item.ownerStaffId || item.recipientStaffId || '',
        includeFounderRole: item.includeFounderRole === true
      });
      for (const k of computed) add(k);
    }
  }

  if (includeFounderRole === true) {
    add('r_founder');
  }
  return keys;
}

function pruneByRecipientLru(rawMap = {}, maxKeys = NOTIF_STAMP_MAX_KEYS) {
  const entries = [];
  for (const [k, v] of Object.entries(rawMap || {})) {
    if (!PREHASHED_STAMP_KEY_RE.test(k)) continue;
    const revNum = Number(v);
    if (!Number.isFinite(revNum) || revNum <= 0) continue;
    entries.push([k, revNum]);
  }
  entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const capped = entries.slice(0, Math.max(1, Number(maxKeys) || NOTIF_STAMP_MAX_KEYS));
  const out = {};
  for (const [k, v] of capped) {
    out[k] = v;
  }
  return out;
}

/**
 * Atomically bump per-recipient notification stamp in ops_system_config/notif_stamp_{live|pilot}.
 * Supports both signatures:
 *   - bumpNotifStamp(env, saToken, { dataEnv, recipientIdentities, includeFounderRole, broadcast, nowMs, eventType }, fetcher)
 *   - bumpNotifStamp(env, saToken, recipientKeysArray, { isPilot, dataEnv, eventType, includeFounderRole, broadcast, nowMs, fetcher })
 */
export async function bumpNotifStamp(env, saToken, arg3 = {}, arg4 = undefined) {
  let opts;
  let fetcher = fetch;
  if (Array.isArray(arg3)) {
    const extra = (arg4 && typeof arg4 === 'object') ? arg4 : {};
    opts = {
      dataEnv: normalizeDataEnv(extra.dataEnv, extra.isPilot),
      recipientIdentities: arg3,
      includeFounderRole: extra.includeFounderRole === true,
      broadcast: extra.broadcast === true,
      nowMs: Number.isFinite(Number(extra.nowMs)) ? Number(extra.nowMs) : Date.now(),
      eventType: String(extra.eventType || '').trim()
    };
    if (typeof extra.fetcher === 'function') fetcher = extra.fetcher;
  } else {
    const cfg = (arg3 && typeof arg3 === 'object') ? arg3 : {};
    const extra = (arg4 && typeof arg4 === 'object') ? arg4 : {};
    if (typeof arg4 === 'function') fetcher = arg4;
    else if (typeof extra.fetcher === 'function') fetcher = extra.fetcher;
    else if (typeof cfg.fetcher === 'function') fetcher = cfg.fetcher;
    const rawList = Array.isArray(cfg.recipientIdentities)
      ? cfg.recipientIdentities
      : (Array.isArray(cfg.recipientKeys) ? cfg.recipientKeys : []);
    opts = {
      dataEnv: normalizeDataEnv(cfg.dataEnv, cfg.isPilot),
      recipientIdentities: rawList,
      includeFounderRole: cfg.includeFounderRole === true,
      broadcast: cfg.broadcast === true,
      nowMs: Number.isFinite(Number(cfg.nowMs)) ? Number(cfg.nowMs) : Date.now(),
      eventType: String(cfg.eventType || '').trim()
    };
  }

  const normEnv = opts.dataEnv;
  const docId = buildNotifStampDocId(normEnv);

  try {
    const targetKeys = await collectKeysFromMixedInputs(opts.recipientIdentities, opts.includeFounderRole);
    const nowIso = new Date(opts.nowMs).toISOString();

    const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
      const fullName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, docId);
      const snapMap = await tx.batchGet([fullName]);
      const existing = snapMap.get(fullName)?.data || {};
      const prevRev = Math.max(0, Number(existing.rev || 0) || 0);
      const prevBroadcastRev = Math.max(0, Number(existing.broadcastRev || 0) || 0);
      const nextRev = Math.max(prevRev + 1, Math.floor(opts.nowMs));
      const nextBroadcastRev = opts.broadcast ? nextRev : prevBroadcastRev;

      const mergedByRecipient = {
        ...(existing.byRecipient && typeof existing.byRecipient === 'object' ? existing.byRecipient : {})
      };
      for (const key of targetKeys) {
        mergedByRecipient[key] = nextRev;
      }
      const prunedByRecipient = pruneByRecipientLru(mergedByRecipient, NOTIF_STAMP_MAX_KEYS);

      const nextDoc = {
        docId,
        dataEnv: normEnv,
        rev: nextRev,
        broadcastRev: nextBroadcastRev,
        byRecipient: prunedByRecipient,
        lastEventType: sanitizeOpsText(opts.eventType || '', 48),
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, docId, nextDoc);
      return { rev: nextRev, doc: nextDoc };
    }, { fetcher });

    STAMP_RAM_CACHE.set(normEnv, { doc: txRes.doc, fetchedAtMs: opts.nowMs });

    return {
      ok: true,
      rev: txRes.rev,
      docId,
      dataEnv: normEnv,
      updatedKeys: targetKeys
    };
  } catch (err) {
    return {
      ok: false,
      rev: 0,
      docId,
      dataEnv: normEnv,
      updatedKeys: [],
      error: String(err?.message || 'BUMP_NOTIF_STAMP_FAILED').slice(0, 160)
    };
  }
}

/**
 * Read per-actor notification stamp with 3-second Edge Isolate RAM cache to prevent Thundering Herd.
 * Only actors whose own hash key (or broadcastRev) advanced will trigger list_notifications.
 */
export async function readActorNotifStamp(
  env,
  saToken,
  {
    dataEnv = 'pilot',
    isPilot = undefined,
    actor = {},
    recipientKeys = [],
    nowMs = Date.now(),
    bypassCache = false
  } = {},
  fetcher = fetch
) {
  const normEnv = normalizeDataEnv(dataEnv, isPilot);
  const docId = buildNotifStampDocId(normEnv);
  const nowNum = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();

  let doc = null;
  let fromCache = false;
  const cached = STAMP_RAM_CACHE.get(normEnv);
  if (!bypassCache && cached && (nowNum - cached.fetchedAtMs) < NOTIF_STAMP_CACHE_TTL_MS && (nowNum - cached.fetchedAtMs) >= 0) {
    doc = cached.doc;
    fromCache = true;
  } else {
    try {
      const snap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, docId, fetcher);
      doc = snap?.data && typeof snap.data === 'object' ? snap.data : {};
      STAMP_RAM_CACHE.set(normEnv, { doc, fetchedAtMs: nowNum });
    } catch (err) {
      return {
        ok: false,
        dataEnv: normEnv,
        actorRev: 0,
        broadcastRev: 0,
        updatedAt: '',
        fromCache: false,
        error: String(err?.message || 'READ_NOTIF_STAMP_FAILED').slice(0, 160)
      };
    }
  }

  const includeFounderRole = Boolean(actor?.isSuperAdmin === true || actor?.isFounderViewer === true);
  const actorKeys = await computeRecipientStampKeys({
    uid: actor?.uid || '',
    email: actor?.email || '',
    staffId: actor?.staffId || '',
    includeFounderRole
  });
  const extraKeys = await collectKeysFromMixedInputs(recipientKeys, false);
  const allKeys = Array.from(new Set([...actorKeys, ...extraKeys]));

  const broadcastRev = Math.max(0, Number(doc?.broadcastRev || 0) || 0);
  const byRecipient = (doc?.byRecipient && typeof doc.byRecipient === 'object') ? doc.byRecipient : {};
  let actorRev = broadcastRev;
  for (const k of allKeys) {
    const v = Number(byRecipient[k] || 0);
    if (Number.isFinite(v) && v > actorRev) {
      actorRev = v;
    }
  }

  return {
    ok: true,
    dataEnv: normEnv,
    actorRev,
    broadcastRev,
    rev: Math.max(0, Number(doc?.rev || 0) || 0),
    updatedAt: String(doc?.updatedAt || ''),
    fromCache
  };
}

/**
 * Alias supporting readNotifStamp(env, saToken, recipientKeys, { isPilot, ... }) as well as object-style calls.
 */
export async function readNotifStamp(env, saToken, arg3 = {}, arg4 = undefined) {
  if (Array.isArray(arg3)) {
    const extra = (arg4 && typeof arg4 === 'object') ? arg4 : {};
    return readActorNotifStamp(
      env,
      saToken,
      {
        dataEnv: extra.dataEnv,
        isPilot: extra.isPilot,
        actor: extra.actor || {},
        recipientKeys: arg3,
        nowMs: extra.nowMs,
        bypassCache: extra.bypassCache === true
      },
      typeof extra.fetcher === 'function' ? extra.fetcher : fetch
    );
  }
  const fetcher = typeof arg4 === 'function' ? arg4 : (typeof arg4?.fetcher === 'function' ? arg4.fetcher : fetch);
  return readActorNotifStamp(env, saToken, arg3 || {}, fetcher);
}

/**
 * Build RFC 2822 raw MIME for a STRICT SINGLE RECIPIENT.
 * Security invariant: ZERO `Cc:` header and ZERO `Bcc:` header (never invokes opsGmailAdapter.buildRfc2822RawEmail).
 */
export function buildStrictSingleRecipientMimeRaw({
  from = '',
  to = '',
  subject = '',
  bodyText = '',
  bodyHtml = '',
  nowDate = new Date()
} = {}) {
  const cleanTo = normalizeSingleEmail(to);
  if (!cleanTo) {
    throw Object.assign(new Error('INVALID_SINGLE_RECIPIENT'), {
      code: 'INVALID_SINGLE_RECIPIENT',
      status: 400
    });
  }
  const cleanFrom = sanitizeHeaderValue(from, 254);
  const cleanSubject = sanitizeHeaderValue(subject, 500);
  const encodedSubject = encodeMimeUtf8Word(cleanSubject);
  const dateHeader = (nowDate instanceof Date && !Number.isNaN(nowDate.getTime()))
    ? nowDate.toUTCString()
    : new Date().toUTCString();

  const boundary = generateBoundary('tt_ctv_alt');
  const normalizedPlain = String(bodyText ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n/g, '\r\n');
  const htmlContent = String(bodyHtml || '').trim()
    ? String(bodyHtml)
    : plainTextToSimpleHtml(bodyText);

  const plainB64 = wrapBase64Lines(toStandardBase64(enc.encode(normalizedPlain)));
  const htmlB64 = wrapBase64Lines(toStandardBase64(enc.encode(htmlContent)));

  const headers = [];
  if (cleanFrom) headers.push(`From: ${cleanFrom}`);
  headers.push(`To: ${cleanTo}`);
  headers.push(`Subject: ${encodedSubject}`);
  headers.push(`Date: ${dateHeader}`);
  headers.push('MIME-Version: 1.0');
  headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);

  const parts = [
    `--${boundary}\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${plainB64}`,
    `--${boundary}\r\nContent-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${htmlB64}`,
    `--${boundary}--`
  ];
  const mimeText = `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`;
  const raw = b64uEncodeBytes(enc.encode(mimeText));

  return {
    raw,
    mimeText,
    from: cleanFrom,
    to: cleanTo,
    subject: cleanSubject
  };
}

function parseAllowlist(raw) {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
  }
  return String(raw || '')
    .split(/[,;]/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Evaluate whether sending a real notification email is permitted under Pilot Firewall & Kill Switch.
 */
export function evaluateNotificationEmailGate({
  dataEnv = 'pilot',
  isPilot = undefined,
  config = {},
  recipientEmail = ''
} = {}) {
  const normEnv = normalizeDataEnv(dataEnv, isPilot);
  const cleanTo = normalizeSingleEmail(recipientEmail);
  const pilotPrefix = normEnv === 'pilot' ? '[PILOT] ' : '';

  if (!cleanTo) {
    return {
      allowed: false,
      status: 'skipped_invalid_recipient',
      subjectPrefix: pilotPrefix
    };
  }

  const killSwitch = Boolean(
    config?.killSwitchRealEmailSend === true
    || config?.financeLiveConfig?.killSwitchRealEmailSend === true
  );
  if (killSwitch) {
    return {
      allowed: false,
      status: 'skipped_kill_switch',
      subjectPrefix: pilotPrefix
    };
  }

  if (normEnv === 'pilot') {
    const allowlist = parseAllowlist(config?.pilotEmailAllowlist);
    if (!allowlist.includes(cleanTo)) {
      return {
        allowed: false,
        status: 'skipped_pilot_firewall',
        subjectPrefix: '[PILOT] '
      };
    }
    return {
      allowed: true,
      status: 'allowed_pilot_allowlist',
      subjectPrefix: '[PILOT] '
    };
  }

  const sendMode = String(config?.gmailSendMode || '').trim().toLowerCase();
  if (sendMode === 'preview_only') {
    return {
      allowed: false,
      status: 'skipped_preview_only',
      subjectPrefix: ''
    };
  }

  return {
    allowed: true,
    status: 'allowed_live',
    subjectPrefix: ''
  };
}

function isUsableSystemMailboxCred(cred) {
  if (!cred || typeof cred !== 'object') return false;
  if (cred.active === false || cred.verified === false) return false;
  const email = String(cred.companyEmail || '').trim().toLowerCase();
  if (!email || !email.endsWith(COMPANY_DOMAIN)) return false;
  return Boolean(cred.encryptedTokens);
}

/**
 * Resolve system notification mailbox in strict 5-tier priority order:
 *   1) Configured system mailbox (env.OPS_SYSTEM_ALERT_MAILBOX or config.systemNotificationMailboxEmail)
 *   2) Active shared_desk mailbox (booking@ / noreply@ / ops@ prioritized)
 *   3) System address mailbox (booking@ -> noreply@ -> ops@ -> founder@)
 *   4) Recipient's OWN personal mailbox (self-send only)
 *   5) Fail-Closed: skipped_no_mailbox
 * NEVER selects another Sales staff's personal mailbox (e.g., Sales B) to email Sales A!
 */
export async function resolveSystemNotificationMailbox(
  env,
  saToken,
  { config = {}, recipientEmail = '' } = {},
  fetcher = fetch
) {
  const cleanRecipient = normalizeSingleEmail(recipientEmail);
  const listed = await fsListCollection(env, saToken, OPS_COLLECTIONS.MAIL_CREDENTIALS, { pageSize: 100 }, fetcher)
    .catch(() => ({ docs: [] }));

  const validCreds = [];
  const byEmail = new Map();
  for (const doc of (listed.docs || [])) {
    const email = String(doc?.data?.companyEmail || doc?.id || '').trim().toLowerCase();
    const cred = { companyEmail: email, ...(doc?.data || {}) };
    if (!isUsableSystemMailboxCred(cred)) continue;
    validCreds.push(cred);
    byEmail.set(email, cred);
  }

  if (!validCreds.length) {
    return { ok: false, cred: null, reason: 'skipped_no_mailbox' };
  }

  // Tier 1: Explicit OPS_SYSTEM_ALERT_MAILBOX or config.systemNotificationMailboxEmail
  const configuredEmail = normalizeSingleEmail(
    env?.OPS_SYSTEM_ALERT_MAILBOX || config?.systemNotificationMailboxEmail || ''
  );
  if (configuredEmail && byEmail.has(configuredEmail)) {
    return { ok: true, cred: byEmail.get(configuredEmail), reason: 'configured_system_mailbox' };
  }

  // Tier 2: shared_desk mailboxes (prioritizing booking@, noreply@, ops@)
  const sharedDeskCreds = validCreds.filter(
    (c) => String(c.mailboxScope || '').trim().toLowerCase() === 'shared_desk'
  );
  if (sharedDeskCreds.length > 0) {
    for (const sysAddr of SYSTEM_MAILBOX_PRIORITY_EMAILS) {
      const hit = sharedDeskCreds.find((c) => c.companyEmail === sysAddr);
      if (hit) return { ok: true, cred: hit, reason: 'shared_desk' };
    }
    return { ok: true, cred: sharedDeskCreds[0], reason: 'shared_desk' };
  }

  // Tier 3: Standard system/founder company addresses (booking@ -> noreply@ -> ops@ -> founder@)
  for (const sysAddr of SYSTEM_MAILBOX_PRIORITY_EMAILS) {
    if (byEmail.has(sysAddr)) {
      return { ok: true, cred: byEmail.get(sysAddr), reason: sysAddr === 'founder@timestravel.vn' ? 'founder_mailbox' : 'system_mailbox' };
    }
  }

  // Tier 4: Recipient's OWN mailbox ONLY (NEVER another Sales staff's personal mailbox!)
  if (cleanRecipient) {
    const ownMailbox = validCreds.find((c) => {
      const ownerLogin = String(c.ownerLoginEmail || c.ownerEmail || '').trim().toLowerCase();
      return c.companyEmail === cleanRecipient || ownerLogin === cleanRecipient;
    });
    if (ownMailbox) {
      return { ok: true, cred: ownMailbox, reason: 'recipient_own_mailbox' };
    }
  }

  // Tier 5: Fail-Closed
  return { ok: false, cred: null, reason: 'skipped_no_mailbox' };
}

export const resolveSystemAlertMailbox = resolveSystemNotificationMailbox;

/**
 * SHA-256 hex hash of publicTrackToken (0 plaintext stored in Firestore).
 */
export async function hashTrackToken(rawToken) {
  const clean = String(rawToken || '').trim();
  if (!clean) return '';
  return sha256HexEdge(clean);
}

/**
 * Build public guest secure tracking URL strictly on official domain https://ctv.timestravel.vn.
 */
export function buildPublicTrackUrl(requestCode, rawToken, { origin = OFFICIAL_WEB_ORIGIN } = {}) {
  const cleanCode = cleanOpsDocId(String(requestCode || '').trim().toUpperCase(), 64);
  const cleanToken = String(rawToken || '').trim();
  const safeOrigin = String(origin || OFFICIAL_WEB_ORIGIN).trim().replace(/\/+$/, '') || OFFICIAL_WEB_ORIGIN;
  if (!cleanCode || !cleanToken) return '';
  return `${safeOrigin}/?track=${encodeURIComponent(cleanCode)}&t=${encodeURIComponent(cleanToken)}`;
}

function buildCtvNotificationEmailContent({
  subjectPrefix = '',
  eventKind = 'created',
  requestId = '',
  shortCode = '',
  sourceType = '',
  pushSourceType = '',
  actorName = '',
  ctvName = '',
  customerName = '',
  guestName = '',
  serviceTitle = '',
  summaryText = '',
  linkedOrderCode = ''
}) {
  const normKind = normalizeCtvRequestPushEventKind(eventKind);
  let label = CTV_EMAIL_SUBJECT_LABELS[normKind] || CTV_EMAIL_SUBJECT_LABELS.created;
  if (normKind === 'created') {
    const pushCopy = buildCtvRequestPushCopy({
      eventKind: 'created',
      actorName,
      ctvName,
      customerName,
      guestName,
      sourceType: pushSourceType || sourceType
    });
    label = pushCopy?.title || 'Yêu cầu mới – CTV gửi yêu cầu';
  }
  const codeDisplay = cleanOpsDocId(String(shortCode || requestId || 'HO-SO').trim().toUpperCase(), 48);
  const subject = `${subjectPrefix}${label} | [${codeDisplay}]`;
  const klvUrl = requestId
    ? `${OFFICIAL_WEB_ORIGIN}/KLV?tab=ctv_requests&requestId=${encodeURIComponent(requestId)}`
    : `${OFFICIAL_WEB_ORIGIN}/KLV?tab=ctv_requests`;
  const srcLabel = sourceType === 'guest'
    ? 'Khách lẻ'
    : (sourceType === 'quote_share' ? 'Link báo giá' : 'CTV / Hệ thống');

  const lines = [
    `${label} — Hồ sơ [${codeDisplay}]`,
    `Nguồn gửi: ${srcLabel}`,
    serviceTitle ? `Dịch vụ: ${sanitizeOpsText(serviceTitle, 180)}` : '',
    linkedOrderCode ? `Mã đơn liên kết: ${sanitizeOpsText(linkedOrderCode, 48)}` : '',
    summaryText ? `Nội dung: ${sanitizeOpsText(summaryText, 600)}` : '',
    '',
    `Mở Khu làm việc Times Travel: ${klvUrl}`
  ].filter((x, i, arr) => x !== '' || (i > 0 && arr[i - 1] !== ''));
  const bodyText = lines.join('\n');

  const bodyHtml = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#111827;max-width:600px;">',
    `<h2 style="margin:0 0 12px;font-size:16px;color:#154033;">${escapeHtmlText(label)} | [${escapeHtmlText(codeDisplay)}]</h2>`,
    `<p style="margin:4px 0;"><strong>Nguồn gửi:</strong> ${escapeHtmlText(srcLabel)}</p>`,
    serviceTitle ? `<p style="margin:4px 0;"><strong>Dịch vụ:</strong> ${escapeHtmlText(sanitizeOpsText(serviceTitle, 180))}</p>` : '',
    linkedOrderCode ? `<p style="margin:4px 0;"><strong>Mã đơn liên kết:</strong> ${escapeHtmlText(sanitizeOpsText(linkedOrderCode, 48))}</p>` : '',
    summaryText ? `<p style="margin:8px 0;padding:10px 12px;background:#f8fafc;border-left:3px solid #154033;">${escapeHtmlText(sanitizeOpsText(summaryText, 600)).replace(/\n/g, '<br>')}</p>` : '',
    `<p style="margin:14px 0 0;"><a href="${escapeHtmlText(klvUrl)}" style="display:inline-block;padding:10px 16px;background:#154033;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;">Mở hồ sơ trên Khu làm việc</a></p>`,
    '</div>'
  ].filter(Boolean).join('');

  return { subject, bodyText, bodyHtml, klvUrl };
}

/**
 * Dispatch CTV/Guest request notification across all 3 channels:
 *   1) Company Email (strict 0 Cc, Pilot Firewall, 5-tier system mailbox)
 *   2) Web Bell (ops_notifications + bumpNotifStamp)
 *   3) Web Push FCM (0 PII, Fail-Closed)
 * Never throws and never breaks primary CTV/Guest request submission if any channel fails.
 */
export function dispatchCtvRequest3ChannelNotification(
  env,
  saToken,
  payload = {},
  {
    fetcher = fetch,
    waitUntil = null,
    timeoutMs = undefined,
    forceAllowUnconfigured = false
  } = {}
) {
  const run = async () => {
    const normEnv = normalizeDataEnv(payload.dataEnv, payload.isPilot);
    const normKind = normalizeCtvRequestPushEventKind(payload.eventKind || payload.eventType);
    const nowIso = String(payload.nowIso || new Date().toISOString());
    const cleanRequestId = cleanOpsDocId(String(payload.requestId || '').trim(), 120);
    const cleanShortCode = cleanOpsDocId(String(payload.shortCode || payload.requestCode || cleanRequestId).trim().toUpperCase(), 48);
    const cleanEventId = cleanOpsDocId(String(payload.eventId || `${cleanRequestId || cleanShortCode}_${normKind}`).trim(), 64);
    const includeFounderRole = payload.includeFounderRole === true;

    const rawRecipient = (payload.recipient && typeof payload.recipient === 'object') ? payload.recipient : {};
    const resolvedOwner = await resolveSalesOwnerIdentity(
      env,
      saToken,
      {
        ownerUid: rawRecipient.uid || payload.recipientUid || '',
        ownerEmail: rawRecipient.email || payload.recipientEmail || '',
        ownerStaffId: rawRecipient.staffId || payload.recipientStaffId || '',
        ownerName: rawRecipient.name || payload.recipientName || '',
        branchCode: rawRecipient.branchCode || payload.branchCode || ''
      },
      fetcher
    );

    const targetEmail = resolvedOwner.ownerEmail || (includeFounderRole ? SUPER_ADMIN_EMAIL : '');
    const effectiveConfig = (payload.config && typeof payload.config === 'object')
      ? payload.config
      : await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: normEnv }));

    const deliveryLog = {
      email: { channel: 'email', status: 'pending', sent: false, at: nowIso },
      bell: { channel: 'bell', status: 'pending', written: false, at: nowIso },
      webPush: { channel: 'webPush', status: 'pending', sentCount: 0, at: nowIso },
      stamp: { channel: 'stamp', status: 'pending', rev: 0, at: nowIso }
    };

    // --- Channel 1: Company Email (strict 0 Cc, Pilot Firewall, atomic ops_idempotency lock) ---
    const emailTask = (async () => {
      const emailIdemDocId = cleanOpsDocId(`ctv_email_${cleanEventId || 'unknown'}`, 120);
      const inFlightKey = `${String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || '')}:${normEnv}:${emailIdemDocId}`;
      let acquiredInFlight = false;
      let acquiredDbLock = false;
      try {
        const gate = evaluateNotificationEmailGate({
          dataEnv: normEnv,
          config: effectiveConfig,
          recipientEmail: targetEmail
        });
        if (!gate.allowed) {
          deliveryLog.email = {
            channel: 'email',
            status: gate.status,
            sent: false,
            to: targetEmail,
            at: nowIso
          };
          return;
        }

        const mailboxRes = await resolveSystemNotificationMailbox(
          env,
          saToken,
          { config: effectiveConfig, recipientEmail: targetEmail },
          fetcher
        );
        if (!mailboxRes.ok || !mailboxRes.cred) {
          deliveryLog.email = {
            channel: 'email',
            status: mailboxRes.reason || 'skipped_no_mailbox',
            sent: false,
            to: targetEmail,
            at: nowIso
          };
          return;
        }

        // Synchronous in-isolate guard + atomic Firestore ops_idempotency lock to prevent concurrent/retried duplicates
        if (EMAIL_INFLIGHT_LOCKS.has(inFlightKey)) {
          deliveryLog.email = {
            channel: 'email',
            status: 'deduped_already_sent',
            sent: false,
            idempotent: true,
            to: targetEmail,
            idempotencyDocId: emailIdemDocId,
            at: nowIso
          };
          return;
        }
        EMAIL_INFLIGHT_LOCKS.add(inFlightKey);
        acquiredInFlight = true;

        const idemDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, emailIdemDocId);
        const lockRes = await runFirestoreTransaction(env, saToken, async (tx) => {
          const snapMap = await tx.batchGet([idemDocName]);
          const existing = snapMap.get(idemDocName);
          if (existing?.exists && existing.data) {
            const st = String(existing.data.status || '').trim().toLowerCase();
            if (st === 'sent' || st === 'sending') {
              return { acquired: false, existing: existing.data };
            }
          }
          tx.set(OPS_COLLECTIONS.IDEMPOTENCY, emailIdemDocId, {
            idempotencyId: emailIdemDocId,
            kind: 'ctv_notification_email',
            dataEnv: normEnv,
            eventId: cleanEventId,
            eventKind: normKind,
            requestId: cleanRequestId,
            to: targetEmail,
            status: 'sending',
            createdAt: nowIso,
            updatedAt: nowIso
          });
          return { acquired: true };
        }, { fetcher });

        if (!lockRes?.acquired) {
          deliveryLog.email = {
            channel: 'email',
            status: 'deduped_already_sent',
            sent: false,
            idempotent: true,
            to: targetEmail,
            idempotencyDocId: emailIdemDocId,
            gmailMessageId: lockRes?.existing?.gmailMessageId || '',
            at: nowIso
          };
          return;
        }
        acquiredDbLock = true;

        const cred = mailboxRes.cred;
        const { payload: tokenData } = await decryptSecretPayloadWithMeta(cred.encryptedTokens, env);
        const refreshToken = String(tokenData?.refreshToken || tokenData?.refresh_token || '').trim();
        const refreshed = await refreshGmailAccessToken(env, refreshToken, fetcher);
        const emailActorName = payload.pushActorName !== undefined
          ? payload.pushActorName
          : (payload.actorName || '');
        const emailContent = buildCtvNotificationEmailContent({
          subjectPrefix: gate.subjectPrefix,
          eventKind: normKind,
          requestId: cleanRequestId,
          shortCode: cleanShortCode,
          sourceType: payload.sourceType || '',
          pushSourceType: payload.pushSourceType || '',
          actorName: emailActorName,
          ctvName: payload.ctvName || '',
          customerName: payload.customerName || '',
          guestName: payload.guestName || '',
          serviceTitle: payload.serviceTitle || '',
          summaryText: payload.summaryText || '',
          linkedOrderCode: payload.linkedOrderCode || ''
        });
        const formattedFrom = formatNotificationFromHeader(cred) || cred.companyEmail;
        const mime = buildStrictSingleRecipientMimeRaw({
          from: formattedFrom,
          to: targetEmail,
          subject: emailContent.subject,
          bodyText: emailContent.bodyText,
          bodyHtml: emailContent.bodyHtml
        });
        const sentRes = await gmailSendRawMessage(refreshed.accessToken, { raw: mime.raw }, fetcher);
        await fsPatchDoc(
          env,
          saToken,
          OPS_COLLECTIONS.IDEMPOTENCY,
          emailIdemDocId,
          {
            status: 'sent',
            from: cred.companyEmail,
            fromHeader: formattedFrom,
            gmailMessageId: sentRes.id || '',
            gmailThreadId: sentRes.threadId || '',
            updatedAt: new Date().toISOString()
          },
          ['status', 'from', 'fromHeader', 'gmailMessageId', 'gmailThreadId', 'updatedAt'],
          fetcher
        ).catch(() => null);
        deliveryLog.email = {
          channel: 'email',
          status: 'sent',
          sent: true,
          from: cred.companyEmail,
          fromHeader: formattedFrom,
          mailboxTier: mailboxRes.reason,
          to: targetEmail,
          subject: mime.subject,
          gmailMessageId: sentRes.id,
          gmailThreadId: sentRes.threadId,
          idempotencyDocId: emailIdemDocId,
          at: nowIso
        };
      } catch (err) {
        if (acquiredDbLock) {
          await fsPatchDoc(
            env,
            saToken,
            OPS_COLLECTIONS.IDEMPOTENCY,
            emailIdemDocId,
            {
              status: 'failed',
              lastError: String(err?.message || 'EMAIL_DISPATCH_ERROR').slice(0, 180),
              updatedAt: new Date().toISOString()
            },
            ['status', 'lastError', 'updatedAt'],
            fetcher
          ).catch(() => null);
        }
        deliveryLog.email = {
          channel: 'email',
          status: 'error',
          sent: false,
          to: targetEmail,
          error: String(err?.message || 'EMAIL_DISPATCH_ERROR').slice(0, 180),
          at: nowIso
        };
      } finally {
        if (acquiredInFlight) EMAIL_INFLIGHT_LOCKS.delete(inFlightKey);
      }
    })();

    // --- Channel 2: Web Bell (ops_notifications + bumpNotifStamp) ---
    const bellAndStampTask = (async () => {
      if (payload.skipBellWrite === true) {
        deliveryLog.bell = { channel: 'bell', status: 'skipped_by_caller', written: false, at: nowIso };
      } else {
        try {
          const bellDoc = buildOpsCtvRequestNotificationDoc({
            dataEnv: normEnv,
            eventKind: normKind,
            eventId: cleanEventId,
            requestId: cleanRequestId,
            shortCode: cleanShortCode,
            sourceType: payload.sourceType || '',
            serviceTitle: payload.serviceTitle || '',
            summaryText: payload.summaryText || '',
            linkedOrderCode: payload.linkedOrderCode || '',
            recipientUid: resolvedOwner.ownerUid,
            recipientEmail: targetEmail,
            recipientStaffId: resolvedOwner.ownerStaffId,
            includeFounderRole,
            branchCode: resolvedOwner.branchCode,
            actorEmail: payload.actorEmail || '',
            actorName: payload.actorName || '',
            nowIso
          });
          const bellWrite = await runFirestoreTransaction(env, saToken, async (tx) => {
            const docName = fsDocName(env, OPS_COLLECTIONS.NOTIFICATIONS, bellDoc.notificationId);
            const snap = await tx.batchGet([docName]);
            if (snap.get(docName)?.exists) {
              return { idempotent: true, notificationId: bellDoc.notificationId };
            }
            tx.set(OPS_COLLECTIONS.NOTIFICATIONS, bellDoc.notificationId, bellDoc);
            return { idempotent: false, notificationId: bellDoc.notificationId };
          }, { fetcher });
          deliveryLog.bell = {
            channel: 'bell',
            status: bellWrite.idempotent ? 'idempotent' : 'written',
            written: !bellWrite.idempotent,
            idempotent: bellWrite.idempotent,
            notificationId: bellWrite.notificationId,
            at: nowIso
          };
        } catch (err) {
          deliveryLog.bell = {
            channel: 'bell',
            status: 'error',
            written: false,
            error: String(err?.message || 'BELL_WRITE_ERROR').slice(0, 180),
            at: nowIso
          };
        }
      }

      const stampRes = await bumpNotifStamp(
        env,
        saToken,
        {
          dataEnv: normEnv,
          recipientIdentities: [{
            uid: resolvedOwner.ownerUid,
            email: targetEmail,
            staffId: resolvedOwner.ownerStaffId
          }],
          includeFounderRole,
          eventType: `ctv_request_${normKind}`
        },
        fetcher
      );
      deliveryLog.stamp = {
        channel: 'stamp',
        status: stampRes.ok ? 'bumped' : 'error',
        rev: stampRes.rev || 0,
        docId: stampRes.docId || '',
        updatedKeys: stampRes.updatedKeys || [],
        ...(stampRes.error ? { error: stampRes.error } : {}),
        at: nowIso
      };
    })();

    // --- Channel 3: Web Push FCM (2-line safe copy, 0 SĐT/NET/lợi nhuận, Fail-Closed) ---
    const pushTask = (async () => {
      const pushActorName = payload.pushActorName !== undefined
        ? payload.pushActorName
        : (payload.actorName || '');
      const pushRes = await sendOpsCtvRequestWebPush(
        env,
        saToken,
        {
          dataEnv: normEnv,
          eventKind: normKind,
          eventId: cleanEventId,
          requestId: cleanRequestId,
          shortCode: cleanShortCode,
          actorName: pushActorName,
          ctvName: payload.ctvName || '',
          customerName: payload.customerName || '',
          guestName: payload.guestName || '',
          sourceType: payload.pushSourceType || payload.sourceType || '',
          hotelName: payload.hotelName || payload.serviceTitle || '',
          dateRange: payload.dateRange || '',
          checkIn: payload.checkIn || '',
          checkOut: payload.checkOut || '',
          roomCount: payload.roomCount !== undefined ? payload.roomCount : (payload.roomsCount ?? ''),
          orderCode: payload.orderCode || payload.linkedOrderCode || '',
          recipientUid: resolvedOwner.ownerUid,
          recipientEmail: targetEmail,
          recipientStaffId: resolvedOwner.ownerStaffId,
          includeFounderRole
        },
        {
          fetcher,
          nowIso,
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
          forceAllowUnconfigured
        }
      );
      deliveryLog.webPush = {
        channel: 'webPush',
        status: pushRes.skipped ? (pushRes.reason || 'skipped') : (pushRes.ok ? 'sent' : (pushRes.reason || 'error')),
        ok: Boolean(pushRes.ok),
        skipped: Boolean(pushRes.skipped),
        idempotent: Boolean(pushRes.idempotent),
        reason: pushRes.reason || '',
        deliveryId: pushRes.deliveryId || '',
        sentCount: Number(pushRes.sentCount || 0),
        failedCount: Number(pushRes.failedCount || 0),
        cleanedInvalidCount: Number(pushRes.cleanedInvalidCount || 0),
        at: nowIso
      };
    })();

    await Promise.allSettled([emailTask, bellAndStampTask, pushTask]);

    return {
      ok: true,
      dataEnv: normEnv,
      eventKind: normKind,
      eventId: cleanEventId,
      requestId: cleanRequestId,
      shortCode: cleanShortCode,
      deliveryLog
    };
  };

  const task = run().catch((err) => ({
    ok: false,
    error: String(err?.message || 'DISPATCH_3CH_ERROR').slice(0, 200),
    deliveryLog: {
      email: { channel: 'email', status: 'error', sent: false },
      bell: { channel: 'bell', status: 'error', written: false },
      webPush: { channel: 'webPush', status: 'error', sentCount: 0 },
      stamp: { channel: 'stamp', status: 'error', rev: 0 }
    }
  }));
  if (typeof waitUntil === 'function') {
    try { waitUntil(task); } catch (_) {}
  }
  return task;
}

export const dispatchCtvEvent3Channels = dispatchCtvRequest3ChannelNotification;
