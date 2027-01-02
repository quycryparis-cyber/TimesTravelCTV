/**
 * Times Travel CTV v6.8.1 — Gmail OAuth 2-Way Bridge & AES-256-GCM Secret Adapter
 * Zero-dependency Web Crypto API module compatible with Cloudflare Pages Functions & Node 20+.
 *
 * Security invariants:
 *   - AES-256-GCM encryption/decryption MUST use env.OPS_OAUTH_MASTER_KEY (optional rotation via OPS_OAUTH_MASTER_KEY_PREV)
 *   - NEVER falls back to FB_SA_PRIVATE_KEY
 *   - RFC 2822 MIME builder ALWAYS enforces founder@timestravel.vn in CC server-side
 */
import { b64uEncodeBytes, b64uDecodeBytes } from './edgeAuth.js';
import { OPS_FOUNDER_CC } from './opsSchema.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

const GOOGLE_OAUTH_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_OAUTH_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
export const GMAIL_REQUIRED_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.settings.basic'
];
const TESTING_MODE_WARN_MAX_SEC = 14 * 24 * 3600; // <= 14 days catches Google's 7-day Testing refresh token expiry

function createMissingMasterKeyError() {
  return Object.assign(
    new Error('MISSING_OPS_OAUTH_MASTER_KEY'),
    {
      code: 'MISSING_OPS_OAUTH_MASTER_KEY',
      status: 503
    }
  );
}

function getRequiredMasterKeyRaw(env) {
  const raw = String(env?.OPS_OAUTH_MASTER_KEY || '').trim();
  if (!raw) {
    throw createMissingMasterKeyError();
  }
  return raw;
}

async function deriveAes256KeyFromRaw(rawSecret, usages) {
  const cleaned = String(rawSecret || '').trim();
  if (!cleaned) {
    throw createMissingMasterKeyError();
  }
  let keyBytes;
  if (/^[0-9a-fA-F]{64}$/.test(cleaned)) {
    keyBytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      keyBytes[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
    }
  } else {
    const hashBuf = await crypto.subtle.digest('SHA-256', enc.encode(cleaned));
    keyBytes = new Uint8Array(hashBuf);
  }
  return crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

/**
 * Encrypt an OAuth secret payload using AES-256-GCM with env.OPS_OAUTH_MASTER_KEY.
 * Never falls back to FB_SA_PRIVATE_KEY.
 */
export async function encryptSecretPayload(payloadObj, env) {
  const masterKeyRaw = getRequiredMasterKeyRaw(env);
  const keyVer = String(env?.OPS_OAUTH_KEY_VER || 'v1').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'v1';
  const cryptoKey = await deriveAes256KeyFromRaw(masterKeyRaw, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plainStr = typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj ?? {});
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    enc.encode(plainStr)
  );
  return `enc.v1.${keyVer}.${b64uEncodeBytes(iv)}.${b64uEncodeBytes(new Uint8Array(cipherBuf))}`;
}

function parseEncryptedEnvelope(encrypted) {
  if (!encrypted) return null;
  if (typeof encrypted === 'string') {
    const parts = encrypted.split('.');
    if (parts.length === 5 && parts[0] === 'enc' && parts[1] === 'v1') {
      return {
        keyVer: parts[2] || 'v1',
        iv: parts[3],
        ct: parts[4]
      };
    }
    return null;
  }
  if (typeof encrypted === 'object' && encrypted.iv && encrypted.ct) {
    return {
      keyVer: String(encrypted.keyVer || 'v1'),
      iv: String(encrypted.iv),
      ct: String(encrypted.ct)
    };
  }
  return null;
}

async function tryDecryptWithSecret(envelope, rawSecret) {
  const cryptoKey = await deriveAes256KeyFromRaw(rawSecret, ['decrypt']);
  const ivBytes = b64uDecodeBytes(envelope.iv);
  const ctBytes = b64uDecodeBytes(envelope.ct);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: ivBytes },
    cryptoKey,
    ctBytes
  );
  const plainText = dec.decode(plainBuf);
  try {
    return JSON.parse(plainText);
  } catch {
    return plainText;
  }
}

/**
 * Decrypt an AES-256-GCM secret payload with rotation support via env.OPS_OAUTH_MASTER_KEY_PREV.
 * Never falls back to FB_SA_PRIVATE_KEY.
 */
export async function decryptSecretPayloadWithMeta(encrypted, env) {
  const primaryRaw = getRequiredMasterKeyRaw(env);
  const envelope = parseEncryptedEnvelope(encrypted);
  if (!envelope) {
    throw Object.assign(new Error('INVALID_ENCRYPTED_PAYLOAD'), {
      code: 'INVALID_ENCRYPTED_PAYLOAD',
      status: 400
    });
  }

  try {
    const payload = await tryDecryptWithSecret(envelope, primaryRaw);
    return { payload, usedPrevKey: false, keyVer: envelope.keyVer };
  } catch (primaryErr) {
    const prevRaw = String(env?.OPS_OAUTH_MASTER_KEY_PREV || '').trim();
    if (prevRaw) {
      try {
        const payload = await tryDecryptWithSecret(envelope, prevRaw);
        return { payload, usedPrevKey: true, keyVer: envelope.keyVer };
      } catch {
        // Fall through to decryption error
      }
    }
    throw Object.assign(new Error('OAUTH_SECRET_DECRYPT_FAILED'), {
      code: 'OAUTH_SECRET_DECRYPT_FAILED',
      status: 500,
      cause: primaryErr?.message || ''
    });
  }
}

export async function decryptSecretPayload(encrypted, env) {
  const res = await decryptSecretPayloadWithMeta(encrypted, env);
  return res.payload;
}

/**
 * Sanitize RFC 2822 header values against CR/LF header injection.
 */
function sanitizeHeaderValue(raw, maxLen = 998) {
  const clean = String(raw ?? '').replace(/[\r\n\x00-\x1F\x7F]+/g, ' ').trim();
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

function normalizeEmailToken(raw) {
  const cleaned = sanitizeHeaderValue(raw, 254).toLowerCase();
  if (!cleaned || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(cleaned)) return '';
  return cleaned;
}

export function normalizeEmailList(input) {
  const rawItems = Array.isArray(input) ? input : String(input || '').split(/[,;]/);
  const out = [];
  const seen = new Set();
  for (const item of rawItems) {
    const email = normalizeEmailToken(item);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

/**
 * Server-side mandatory Founder CC enforcement.
 * Even if client payload explicitly removes founder@timestravel.vn, it is ALWAYS retained.
 */
export function ensureFounderInCc(ccList = []) {
  const list = normalizeEmailList(ccList);
  const founder = OPS_FOUNDER_CC.toLowerCase();
  if (!list.includes(founder)) {
    list.unshift(founder);
  }
  return list;
}

function toStandardBase64(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) {
    bin += String.fromCharCode(arr[i]);
  }
  return btoa(bin);
}

/**
 * RFC 2047 UTF-8 Base64 encoded-word for non-ASCII email headers (e.g., Vietnamese Subject).
 */
export function encodeMimeUtf8Word(rawText) {
  const clean = sanitizeHeaderValue(rawText, 900);
  if (!clean) return '';
  if (/^[\x20-\x7E]+$/.test(clean)) {
    return clean;
  }
  const chunks = [];
  let current = '';
  for (const ch of clean) {
    const next = current + ch;
    if (enc.encode(next).length > 42 && current) {
      chunks.push(`=?UTF-8?B?${toStandardBase64(enc.encode(current))}?=`);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current) {
    chunks.push(`=?UTF-8?B?${toStandardBase64(enc.encode(current))}?=`);
  }
  return chunks.join('\r\n ');
}

function normalizeMessageIdHeader(raw) {
  const clean = sanitizeHeaderValue(raw, 400);
  if (!clean) return '';
  if (clean.startsWith('<') && clean.endsWith('>')) return clean;
  if (clean.includes('<') && clean.includes('>')) return clean;
  return `<${clean.replace(/[<>]/g, '')}>`;
}

function wrapBase64Lines(b64, lineLen = 76) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  if (!clean) return '';
  const chunks = [];
  for (let i = 0; i < clean.length; i += lineLen) {
    chunks.push(clean.slice(i, i + lineLen));
  }
  return chunks.join('\r\n');
}

function escapePlainTextToSimpleHtml(text) {
  const escaped = String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  return `<div style="font-family: Arial, sans-serif; font-size: 14px; line-height: 1.5; color: #111827;">${escaped.replace(/\n/g, '<br>')}</div>`;
}

function generateMimeBoundary(prefix = 'tt_mime') {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `==${prefix}_${hex}==`;
}

const ALLOWED_INLINE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export const MAX_ATTACHMENT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per file
export const MAX_ATTACHMENTS_TOTAL_BYTES = 15 * 1024 * 1024; // 15 MB total
export const MAX_ATTACHMENTS_COUNT = 10;

const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv'
]);

const BLOCKED_ATTACHMENT_EXT_RE = /\.(?:exe|bat|cmd|sh|js|mjs|cjs|vbs|ps1|msi|dll|scr|html?|svg|jar|com|pif|hta|php|py|rb)$/i;

function computeBase64DecodedByteLength(cleanB64) {
  const len = cleanB64.length;
  if (!len || (len % 4) === 1) return -1;
  let padding = 0;
  if (cleanB64.endsWith('==')) padding = 2;
  else if (cleanB64.endsWith('=')) padding = 1;
  return Math.floor((len * 3) / 4) - padding;
}

function encodeRfc5987Value(str) {
  return encodeURIComponent(String(str || ''))
    .replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Strictly validate email file attachments (fail closed).
 * Accepts [{ filename, mimeType, base64 }] (also contentBase64 / dataBase64 / bytesBase64 / bytes).
 */
export function validateEmailAttachments(attachments = []) {
  if (attachments === undefined || attachments === null) return { attachments: [], totalBytes: 0 };
  if (!Array.isArray(attachments)) {
    throw Object.assign(new Error('INVALID_ATTACHMENTS_LIST'), {
      code: 'INVALID_ATTACHMENTS_LIST',
      status: 400
    });
  }
  if (attachments.length === 0) return { attachments: [], totalBytes: 0 };
  if (attachments.length > MAX_ATTACHMENTS_COUNT) {
    throw Object.assign(new Error(`Tối đa ${MAX_ATTACHMENTS_COUNT} tệp đính kèm cho mỗi email.`), {
      code: 'TOO_MANY_ATTACHMENTS',
      status: 400
    });
  }

  const normalized = [];
  let totalBytes = 0;

  for (let i = 0; i < attachments.length; i += 1) {
    const item = attachments[i];
    if (!item || typeof item !== 'object') {
      throw Object.assign(new Error(`Tệp đính kèm #${i + 1} không hợp lệ.`), {
        code: 'INVALID_ATTACHMENT',
        status: 400
      });
    }

    const rawFilename = sanitizeHeaderValue(item.filename || item.name || '', 160);
    // Strip path segments and forbidden header/path characters
    const baseName = rawFilename.split(/[\\/]/).pop() || '';
    const cleanFilename = baseName.replace(/["<>|:*?\r\n\x00-\x1F\x7F]+/g, '_').trim();
    if (!cleanFilename || cleanFilename === '.' || cleanFilename === '..' || !cleanFilename.includes('.')) {
      throw Object.assign(new Error(`Tên tệp đính kèm #${i + 1} không hợp lệ.`), {
        code: 'INVALID_ATTACHMENT_FILENAME',
        status: 400
      });
    }
    if (BLOCKED_ATTACHMENT_EXT_RE.test(cleanFilename)) {
      throw Object.assign(new Error(`Định dạng tệp "${cleanFilename}" không được phép đính kèm.`), {
        code: 'UNSUPPORTED_ATTACHMENT_MIME',
        status: 400
      });
    }

    const rawMime = sanitizeHeaderValue(item.mimeType || item.type || '', 120).toLowerCase().split(';')[0].trim();
    const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    if (!mimeType || !ALLOWED_ATTACHMENT_MIMES.has(mimeType)) {
      throw Object.assign(new Error(`Loại tệp "${mimeType || 'unknown'}" không được hỗ trợ đính kèm.`), {
        code: 'UNSUPPORTED_ATTACHMENT_MIME',
        status: 400
      });
    }

    let cleanB64 = '';
    let byteLength = 0;
    const rawB64 = item.base64 ?? item.contentBase64 ?? item.dataBase64 ?? item.bytesBase64;
    if (typeof rawB64 === 'string' && rawB64.trim()) {
      cleanB64 = rawB64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
      if (!cleanB64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64) || (cleanB64.length % 4) !== 0) {
        throw Object.assign(new Error(`Dữ liệu tệp "${cleanFilename}" bị lỗi hoặc không đúng chuẩn Base64.`), {
          code: 'INVALID_ATTACHMENT_DATA',
          status: 400
        });
      }
      byteLength = computeBase64DecodedByteLength(cleanB64);
    } else if (item.bytes instanceof Uint8Array && item.bytes.byteLength > 0) {
      byteLength = item.bytes.byteLength;
      cleanB64 = toStandardBase64(item.bytes);
    } else if (item.bytes instanceof ArrayBuffer && item.bytes.byteLength > 0) {
      const view = new Uint8Array(item.bytes);
      byteLength = view.byteLength;
      cleanB64 = toStandardBase64(view);
    } else {
      throw Object.assign(new Error(`Thiếu nội dung tệp đính kèm "${cleanFilename}".`), {
        code: 'INVALID_ATTACHMENT_DATA',
        status: 400
      });
    }

    if (byteLength <= 0) {
      throw Object.assign(new Error(`Tệp đính kèm "${cleanFilename}" rỗng.`), {
        code: 'INVALID_ATTACHMENT_DATA',
        status: 400
      });
    }
    if (byteLength > MAX_ATTACHMENT_FILE_BYTES) {
      throw Object.assign(new Error(`Tệp "${cleanFilename}" vượt quá giới hạn 5 MB mỗi tệp.`), {
        code: 'ATTACHMENT_TOO_LARGE',
        status: 400
      });
    }
    totalBytes += byteLength;
    if (totalBytes > MAX_ATTACHMENTS_TOTAL_BYTES) {
      throw Object.assign(new Error('Tổng dung lượng tệp đính kèm vượt quá giới hạn 15 MB.'), {
        code: 'ATTACHMENTS_TOTAL_TOO_LARGE',
        status: 400
      });
    }

    const safeAsciiName = cleanFilename
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .replace(/[^A-Za-z0-9._ -]/g, '_')
      .replace(/\s+/g, '_') || `attachment_${i + 1}`;

    normalized.push({
      filename: cleanFilename,
      safeAsciiName,
      mimeType,
      base64: cleanB64,
      byteLength
    });
  }

  return { attachments: normalized, totalBytes };
}

function normalizeInlineImages(inlineImages = []) {
  if (!Array.isArray(inlineImages) || inlineImages.length === 0) return [];
  const out = [];
  const seenCids = new Set();
  for (let i = 0; i < inlineImages.length; i += 1) {
    const item = inlineImages[i];
    if (!item || typeof item !== 'object') continue;
    const rawCid = sanitizeHeaderValue(item.cid || '', 128).replace(/[<>]/g, '').replace(/\s+/g, '');
    if (!rawCid) continue;
    const cidKey = rawCid.toLowerCase();
    if (seenCids.has(cidKey)) continue;
    const rawMime = sanitizeHeaderValue(item.mimeType || 'image/png', 64).toLowerCase().split(';')[0].trim();
    const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    if (!ALLOWED_INLINE_IMAGE_MIMES.has(mimeType)) continue;

    let b64 = '';
    const rawB64 = item.bytesBase64 ?? item.contentBase64 ?? item.dataBase64 ?? item.base64;
    if (typeof rawB64 === 'string' && rawB64.trim()) {
      b64 = rawB64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
    } else if (item.bytes instanceof Uint8Array && item.bytes.byteLength > 0) {
      b64 = toStandardBase64(item.bytes);
    } else if (item.bytes instanceof ArrayBuffer && item.bytes.byteLength > 0) {
      b64 = toStandardBase64(new Uint8Array(item.bytes));
    }
    if (!b64) continue;

    const ext = mimeType === 'image/jpeg' ? 'jpg' : (mimeType === 'image/webp' ? 'webp' : (mimeType === 'image/gif' ? 'gif' : 'png'));
    const fallbackName = `${rawCid.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '_') || `inline_${i + 1}`}.${ext}`;
    const filename = sanitizeHeaderValue(item.filename || fallbackName, 120).replace(/["\\\/]/g, '_') || fallbackName;
    seenCids.add(cidKey);
    out.push({
      cid: rawCid,
      mimeType,
      bytesBase64: b64,
      filename
    });
  }
  return out;
}

function normalizeReplyToHeader(rawReplyTo) {
  const raw = sanitizeHeaderValue(rawReplyTo || '', 254);
  if (!raw) return '';
  const angleMatch = /<([^<>]+)>/.exec(raw);
  if (angleMatch) {
    const addr = normalizeEmailToken(angleMatch[1]);
    return addr || '';
  }
  return normalizeEmailToken(raw);
}

/**
 * Build a UTF-8 RFC 2822 email encoded as base64url for Gmail REST API (`raw`).
 * Supports In-Reply-To, References, Reply-To, UTF-8 MIME encoded-word Subject, HTML body,
 * 2-level RFC 2387/2046 MIME (multipart/alternative -> multipart/related CID inline images),
 * and real file attachments wrapped in outer multipart/mixed.
 * Enforces founder@timestravel.vn in Cc by default (`enforceFounderCc = true`);
 * customer emails explicitly pass `enforceFounderCc: false` for optional internal CC.
 */
export function buildRfc2822RawEmail({
  from = '',
  to = '',
  cc = [],
  replyTo = '',
  subject = '',
  bodyText = '',
  bodyHtml = '',
  inlineImages = [],
  attachments = [],
  inReplyTo = '',
  references = '',
  enforceFounderCc = true
} = {}) {
  const toList = normalizeEmailList(to);
  if (!toList.length) {
    throw Object.assign(new Error('MISSING_RECIPIENT_EMAIL'), {
      code: 'MISSING_RECIPIENT_EMAIL',
      status: 400
    });
  }
  const { attachments: validAttachments, totalBytes: attachmentsTotalBytes } = validateEmailAttachments(attachments);

  const finalCc = enforceFounderCc !== false ? ensureFounderInCc(cc) : normalizeEmailList(cc);
  const cleanFrom = sanitizeHeaderValue(from, 254);
  const cleanReplyTo = normalizeReplyToHeader(replyTo);
  const cleanSubject = sanitizeHeaderValue(subject, 500);
  const encodedSubject = encodeMimeUtf8Word(cleanSubject);
  const cleanInReplyTo = normalizeMessageIdHeader(inReplyTo);
  const cleanRefs = sanitizeHeaderValue(references, 900)
    ? sanitizeHeaderValue(references, 900)
        .split(/\s+/)
        .map(normalizeMessageIdHeader)
        .filter(Boolean)
        .join(' ')
    : cleanInReplyTo;

  const headers = [];
  if (cleanFrom) headers.push(`From: ${cleanFrom}`);
  headers.push(`To: ${toList.join(', ')}`);
  if (finalCc.length > 0) headers.push(`Cc: ${finalCc.join(', ')}`);
  if (cleanReplyTo) headers.push(`Reply-To: ${cleanReplyTo}`);
  headers.push(`Subject: ${encodedSubject}`);
  if (cleanInReplyTo) headers.push(`In-Reply-To: ${cleanInReplyTo}`);
  if (cleanRefs) headers.push(`References: ${cleanRefs}`);
  headers.push('MIME-Version: 1.0');

  const normalizedPlain = String(bodyText ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n');
  const validInlineImages = normalizeInlineImages(inlineImages);
  const hasHtmlBody = Boolean(String(bodyHtml || '').trim());

  let bodyContentTypeHeader = '';
  let bodyTransferHeader = '';
  let innerBodyPayload = '';

  if (validInlineImages.length > 0) {
    // 2-level RFC 2387/2046 MIME:
    //   multipart/alternative (Part 1: text/plain Base64, Part 2: multipart/related)
    //   multipart/related; type="text/html" (Part 2a: text/html Base64, Part 2b..n: inline CID images)
    const altBoundary = generateMimeBoundary('tt_alt');
    const relBoundary = generateMimeBoundary('tt_rel');
    const htmlContent = hasHtmlBody ? String(bodyHtml) : escapePlainTextToSimpleHtml(bodyText);
    const plainB64 = wrapBase64Lines(toStandardBase64(enc.encode(normalizedPlain)));
    const htmlB64 = wrapBase64Lines(toStandardBase64(enc.encode(htmlContent)));

    bodyContentTypeHeader = `Content-Type: multipart/alternative; boundary="${altBoundary}"`;
    const relatedParts = [
      `--${relBoundary}\r\nContent-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${htmlB64}`
    ];
    for (const img of validInlineImages) {
      relatedParts.push(
        `--${relBoundary}\r\n`
        + `Content-Type: ${img.mimeType}; name="${img.filename}"\r\n`
        + `Content-ID: <${img.cid}>\r\n`
        + `Content-Disposition: inline; filename="${img.filename}"\r\n`
        + `Content-Transfer-Encoding: base64\r\n\r\n`
        + `${wrapBase64Lines(img.bytesBase64)}`
      );
    }
    relatedParts.push(`--${relBoundary}--`);

    const bodyParts = [
      `--${altBoundary}\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${plainB64}`,
      `--${altBoundary}\r\nContent-Type: multipart/related; type="text/html"; boundary="${relBoundary}"\r\n\r\n${relatedParts.join('\r\n')}`,
      `--${altBoundary}--`
    ];
    innerBodyPayload = bodyParts.join('\r\n');
  } else if (hasHtmlBody) {
    const altBoundary = generateMimeBoundary('tt_alt');
    const plainB64 = wrapBase64Lines(toStandardBase64(enc.encode(normalizedPlain)));
    const htmlB64 = wrapBase64Lines(toStandardBase64(enc.encode(String(bodyHtml))));
    bodyContentTypeHeader = `Content-Type: multipart/alternative; boundary="${altBoundary}"`;
    const bodyParts = [
      `--${altBoundary}\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${plainB64}`,
      `--${altBoundary}\r\nContent-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${htmlB64}`,
      `--${altBoundary}--`
    ];
    innerBodyPayload = bodyParts.join('\r\n');
  } else {
    bodyContentTypeHeader = 'Content-Type: text/plain; charset="UTF-8"';
    bodyTransferHeader = 'Content-Transfer-Encoding: 8bit';
    innerBodyPayload = normalizedPlain;
  }

  let mimeText = '';
  if (validAttachments.length > 0) {
    const mixBoundary = generateMimeBoundary('tt_mix');
    headers.push(`Content-Type: multipart/mixed; boundary="${mixBoundary}"`);
    const innerPartHeaders = [bodyContentTypeHeader, ...(bodyTransferHeader ? [bodyTransferHeader] : [])].join('\r\n');
    const mixedParts = [
      `--${mixBoundary}\r\n${innerPartHeaders}\r\n\r\n${innerBodyPayload}`
    ];
    for (const att of validAttachments) {
      const encodedName = encodeMimeUtf8Word(att.filename) || att.safeAsciiName;
      const rfc5987Name = encodeRfc5987Value(att.filename);
      mixedParts.push(
        `--${mixBoundary}\r\n`
        + `Content-Type: ${att.mimeType}; name="${encodedName}"\r\n`
        + `Content-Disposition: attachment; filename="${att.safeAsciiName}"; filename*=UTF-8''${rfc5987Name}\r\n`
        + `Content-Transfer-Encoding: base64\r\n\r\n`
        + `${wrapBase64Lines(att.base64)}`
      );
    }
    mixedParts.push(`--${mixBoundary}--`);
    mimeText = `${headers.join('\r\n')}\r\n\r\n${mixedParts.join('\r\n')}`;
  } else {
    headers.push(bodyContentTypeHeader);
    if (bodyTransferHeader) headers.push(bodyTransferHeader);
    mimeText = `${headers.join('\r\n')}\r\n\r\n${innerBodyPayload}`;
  }

  const raw = b64uEncodeBytes(enc.encode(mimeText));

  return {
    raw,
    mimeText,
    to: toList,
    cc: finalCc,
    replyTo: cleanReplyTo,
    subject: cleanSubject,
    inReplyTo: cleanInReplyTo,
    references: cleanRefs,
    inlineImageCount: validInlineImages.length,
    attachmentCount: validAttachments.length,
    attachmentsTotalBytes
  };
}

/**
 * Detect Google Workspace OAuth Testing mode (7-day refresh token expiration) early.
 */
export function inspectOAuthTokenHealth(tokenData = {}, nowMs = Date.now()) {
  const rawExp = tokenData?.refresh_token_expires_in;
  const sec = Number(rawExp);
  if (rawExp !== undefined && rawExp !== null && Number.isFinite(sec) && sec > 0) {
    const isTestingModeWarning = sec <= TESTING_MODE_WARN_MAX_SEC;
    return {
      isTestingModeWarning,
      refreshTokenExpiresInSec: Math.round(sec),
      refreshTokenExpiresAt: new Date(nowMs + sec * 1000).toISOString(),
      warningCode: isTestingModeWarning ? 'OAUTH_TESTING_MODE_7D' : '',
      warningMessage: isTestingModeWarning
        ? 'Google OAuth app đang ở chế độ Testing (refresh token hết hạn sau ~7 ngày). Cần chuyển OAuth Consent Screen sang Internal hoặc Production.'
        : ''
    };
  }
  return {
    isTestingModeWarning: false,
    refreshTokenExpiresInSec: null,
    refreshTokenExpiresAt: '',
    warningCode: '',
    warningMessage: ''
  };
}

export function buildGoogleOAuthAuthorizeUrl(env, { state, redirectUri, loginHint = '' } = {}) {
  const clientId = String(env?.GOOGLE_OAUTH_CLIENT_ID || '').trim();
  if (!clientId) {
    throw Object.assign(new Error('GOOGLE_OAUTH_NOT_CONFIGURED'), {
      code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
      status: 503
    });
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: String(redirectUri || ''),
    response_type: 'code',
    scope: GMAIL_REQUIRED_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'select_account consent',
    include_granted_scopes: 'true',
    hd: 'timestravel.vn',
    state: String(state || '')
  });
  const cleanHint = String(loginHint || '').trim().toLowerCase();
  if (cleanHint && cleanHint.endsWith('@timestravel.vn')) {
    params.set('login_hint', cleanHint);
  }
  return `${GOOGLE_OAUTH_AUTH_ENDPOINT}?${params.toString()}`;
}

export async function exchangeGoogleOAuthCode(env, { code, redirectUri } = {}, fetcher = fetch) {
  const clientId = String(env?.GOOGLE_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = String(env?.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw Object.assign(new Error('GOOGLE_OAUTH_NOT_CONFIGURED'), {
      code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
      status: 503
    });
  }
  const res = await fetcher(GOOGLE_OAUTH_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: String(code || ''),
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: String(redirectUri || ''),
      grant_type: 'authorization_code'
    })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) {
    throw Object.assign(new Error(data?.error || 'GOOGLE_OAUTH_EXCHANGE_FAILED'), {
      code: data?.error || 'GOOGLE_OAUTH_EXCHANGE_FAILED',
      status: 502,
      detail: data?.error_description || ''
    });
  }
  const nowMs = Date.now();
  const expiresIn = Math.max(60, Number(data.expires_in) || 3600);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresIn,
    expiresAt: new Date(nowMs + expiresIn * 1000).toISOString(),
    scope: String(data.scope || ''),
    tokenType: String(data.token_type || 'Bearer'),
    tokenHealth: inspectOAuthTokenHealth(data, nowMs)
  };
}

export async function refreshGmailAccessToken(env, refreshToken, fetcher = fetch) {
  const clientId = String(env?.GOOGLE_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = String(env?.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw Object.assign(new Error('GOOGLE_OAUTH_NOT_CONFIGURED'), {
      code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
      status: 503
    });
  }
  const cleanRefresh = String(refreshToken || '').trim();
  if (!cleanRefresh) {
    throw Object.assign(new Error('MISSING_REFRESH_TOKEN'), {
      code: 'MISSING_REFRESH_TOKEN',
      status: 401
    });
  }
  const res = await fetcher(GOOGLE_OAUTH_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: cleanRefresh,
      grant_type: 'refresh_token'
    })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) {
    throw Object.assign(new Error(data?.error || 'GMAIL_TOKEN_REFRESH_FAILED'), {
      code: data?.error || 'GMAIL_TOKEN_REFRESH_FAILED',
      status: 502,
      detail: data?.error_description || ''
    });
  }
  const nowMs = Date.now();
  const expiresIn = Math.max(60, Number(data.expires_in) || 3600);
  return {
    accessToken: data.access_token,
    expiresIn,
    expiresAt: new Date(nowMs + expiresIn * 1000).toISOString(),
    scope: String(data.scope || ''),
    tokenType: String(data.token_type || 'Bearer'),
    tokenHealth: inspectOAuthTokenHealth(data, nowMs)
  };
}

export async function gmailGetProfile(accessToken, fetcher = fetch) {
  const res = await fetcher(`${GMAIL_API_BASE}/profile`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.emailAddress) {
    throw Object.assign(new Error('GMAIL_PROFILE_FAILED'), {
      code: 'GMAIL_PROFILE_FAILED',
      status: res.status || 502
    });
  }
  return {
    emailAddress: String(data.emailAddress).trim().toLowerCase(),
    messagesTotal: Number(data.messagesTotal) || 0,
    threadsTotal: Number(data.threadsTotal) || 0,
    historyId: String(data.historyId || '')
  };
}

export async function gmailSendRawMessage(accessToken, { raw, threadId = '' } = {}, fetcher = fetch) {
  if (!raw) {
    throw Object.assign(new Error('MISSING_RAW_MIME'), { code: 'MISSING_RAW_MIME', status: 400 });
  }
  const payload = { raw };
  if (threadId) payload.threadId = String(threadId);
  const res = await fetcher(`${GMAIL_API_BASE}/messages/send`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.id) {
    throw Object.assign(new Error(data?.error?.message || `GMAIL_SEND_FAILED_${res.status}`), {
      code: 'GMAIL_SEND_FAILED',
      status: res.status || 502,
      detail: data?.error?.status || ''
    });
  }
  return {
    id: String(data.id),
    threadId: String(data.threadId || threadId || ''),
    labelIds: Array.isArray(data.labelIds) ? data.labelIds : []
  };
}

export async function gmailGetThread(accessToken, threadId, { format = 'full' } = {}, fetcher = fetch) {
  const cleanId = String(threadId || '').trim();
  if (!cleanId) {
    throw Object.assign(new Error('MISSING_THREAD_ID'), { code: 'MISSING_THREAD_ID', status: 400 });
  }
  const url = `${GMAIL_API_BASE}/threads/${encodeURIComponent(cleanId)}?format=${encodeURIComponent(format)}`;
  const res = await fetcher(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    throw Object.assign(new Error(`GMAIL_GET_THREAD_FAILED_${res.status}`), {
      code: res.status === 401 || res.status === 403 ? 'GMAIL_AUTH_REVOKED' : 'GMAIL_GET_THREAD_FAILED',
      status: res.status || 502
    });
  }
  return data;
}

/**
 * List Gmail messages matching a bounded search query `q` (used as fallback when NCC changes Subject or CCs).
 */
export async function gmailListMessages(accessToken, { q = '', maxResults = 15 } = {}, fetcher = fetch) {
  const params = new URLSearchParams();
  const cleanQ = String(q || '').trim();
  if (cleanQ) params.set('q', cleanQ);
  const cappedMax = Math.max(1, Math.min(50, Math.floor(Number(maxResults) || 15)));
  params.set('maxResults', String(cappedMax));
  const url = `${GMAIL_API_BASE}/messages?${params.toString()}`;
  const res = await fetcher(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    throw Object.assign(new Error(`GMAIL_LIST_MESSAGES_FAILED_${res.status}`), {
      code: res.status === 401 || res.status === 403 ? 'GMAIL_AUTH_REVOKED' : 'GMAIL_LIST_MESSAGES_FAILED',
      status: res.status || 502
    });
  }
  return {
    messages: Array.isArray(data.messages)
      ? data.messages
        .filter((m) => m && m.id)
        .map((m) => ({
          id: String(m.id),
          threadId: String(m.threadId || '')
        }))
      : [],
    nextPageToken: String(data.nextPageToken || ''),
    resultSizeEstimate: Number(data.resultSizeEstimate) || 0
  };
}

/**
 * Fetch a single Gmail message by messageId (`format=full` by default).
 */
export async function gmailGetMessage(accessToken, messageId, { format = 'full' } = {}, fetcher = fetch) {
  const cleanId = String(messageId || '').trim();
  if (!cleanId) {
    throw Object.assign(new Error('MISSING_MESSAGE_ID'), { code: 'MISSING_MESSAGE_ID', status: 400 });
  }
  const url = `${GMAIL_API_BASE}/messages/${encodeURIComponent(cleanId)}?format=${encodeURIComponent(format)}`;
  const res = await fetcher(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    throw Object.assign(new Error(`GMAIL_GET_MESSAGE_FAILED_${res.status}`), {
      code: res.status === 401 || res.status === 403 ? 'GMAIL_AUTH_REVOKED' : 'GMAIL_GET_MESSAGE_FAILED',
      status: res.status || 502
    });
  }
  return data;
}

export const MAX_OCR_STREAM_ATTACHMENT_BYTES = Math.floor(3.5 * 1024 * 1024); // 3.5 MB hard streaming cap

/**
 * Stream a single Gmail message attachment by attachmentId (Zero-Storage: decoded directly in memory).
 */
export async function gmailGetAttachment(
  accessToken,
  messageId,
  attachmentId,
  { maxBytes = MAX_OCR_STREAM_ATTACHMENT_BYTES } = {},
  fetcher = fetch
) {
  const cleanMsgId = String(messageId || '').trim();
  const cleanAttId = String(attachmentId || '').trim();
  if (!cleanMsgId || !cleanAttId) {
    throw Object.assign(new Error('MISSING_ATTACHMENT_ID'), { code: 'MISSING_ATTACHMENT_ID', status: 400 });
  }
  const url = `${GMAIL_API_BASE}/messages/${encodeURIComponent(cleanMsgId)}/attachments/${encodeURIComponent(cleanAttId)}`;
  const res = await fetcher(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    throw Object.assign(new Error(`GMAIL_GET_ATTACHMENT_FAILED_${res.status}`), {
      code: res.status === 401 || res.status === 403 ? 'GMAIL_AUTH_REVOKED' : 'GMAIL_GET_ATTACHMENT_FAILED',
      status: res.status || 502
    });
  }
  const declaredSize = Number(data.size) || 0;
  if (maxBytes > 0 && declaredSize > maxBytes) {
    throw Object.assign(new Error('ATTACHMENT_TOO_LARGE'), {
      code: 'ATTACHMENT_TOO_LARGE',
      status: 413,
      size: declaredSize,
      maxBytes
    });
  }
  const rawB64u = String(data.data || '').replace(/\s+/g, '');
  const bytes = rawB64u ? b64uDecodeBytes(rawB64u) : new Uint8Array(0);
  if (maxBytes > 0 && bytes.byteLength > maxBytes) {
    throw Object.assign(new Error('ATTACHMENT_TOO_LARGE'), {
      code: 'ATTACHMENT_TOO_LARGE',
      status: 413,
      size: bytes.byteLength,
      maxBytes
    });
  }
  return {
    messageId: cleanMsgId,
    attachmentId: cleanAttId,
    size: bytes.byteLength || declaredSize,
    bytes
  };
}

function getGmailHeader(headers = [], name) {
  const target = String(name || '').toLowerCase();
  for (const h of (Array.isArray(headers) ? headers : [])) {
    if (String(h?.name || '').toLowerCase() === target) {
      return String(h?.value || '');
    }
  }
  return '';
}

function decodeGmailBodyData(rawData) {
  if (!rawData) return '';
  try {
    return dec.decode(b64uDecodeBytes(String(rawData).replace(/\s+/g, '')));
  } catch {
    return '';
  }
}

function collectPartsFromPayload(payload, acc = null) {
  const out = acc || { plainParts: [], htmlParts: [], attachments: [] };
  if (!payload || typeof payload !== 'object') return out;

  const mime = String(payload.mimeType || '').toLowerCase().split(';')[0].trim();
  const filename = sanitizeHeaderValue(payload.filename || '', 200);
  const headers = Array.isArray(payload.headers) ? payload.headers : [];
  const disposition = getGmailHeader(headers, 'Content-Disposition').toLowerCase();
  const contentId = getGmailHeader(headers, 'Content-ID').replace(/[<>]/g, '').trim();
  const attachmentId = String(payload.body?.attachmentId || '').trim();
  const size = Math.max(0, Number(payload.body?.size) || 0);
  const hasAttachmentBinary = Boolean(
    attachmentId
    || (filename && (mime === 'application/pdf' || mime.startsWith('image/') || disposition.includes('attachment')))
  );

  if (hasAttachmentBinary) {
    const isInline = Boolean(
      (disposition.startsWith('inline') || Boolean(contentId))
      && !disposition.startsWith('attachment')
    );
    out.attachments.push({
      partId: String(payload.partId || ''),
      attachmentId,
      filename: filename || (mime === 'application/pdf' ? `attachment_${out.attachments.length + 1}.pdf` : `attachment_${out.attachments.length + 1}`),
      mimeType: mime === 'image/jpg' ? 'image/jpeg' : (mime || 'application/octet-stream'),
      size,
      contentId,
      disposition,
      isInline,
      inlineDataBase64: !attachmentId && payload.body?.data ? String(payload.body.data) : ''
    });
  } else if (mime === 'text/plain' && payload.body?.data) {
    out.plainParts.push(decodeGmailBodyData(payload.body.data));
  } else if (mime === 'text/html' && payload.body?.data) {
    out.htmlParts.push(decodeGmailBodyData(payload.body.data));
  }

  if (Array.isArray(payload.parts) && payload.parts.length) {
    for (const part of payload.parts) {
      collectPartsFromPayload(part, out);
    }
  }
  return out;
}

function collectPlainTextFromPayload(payload) {
  const parts = collectPartsFromPayload(payload);
  if (parts.plainParts.length) return parts.plainParts.join('\n');
  if (parts.htmlParts.length) {
    return parts.htmlParts.join('\n').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  if (payload?.body?.data) {
    const mime = String(payload.mimeType || '').toLowerCase();
    const raw = decodeGmailBodyData(payload.body.data);
    return mime === 'text/html' ? raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : raw;
  }
  return '';
}

/**
 * Parse Gmail thread messages into clean normalized objects for thread viewer & 6-stage CODE extraction.
 * Preserves BOTH `bodyText` and `bodyHtml` (so HTML tables are never dropped when stub text/plain exists),
 * extracts attachment metadata for 3-Tier OCR Relay, and sorts ascending by `internalDateMs`.
 */
export function extractMessagesFromGmailThread(threadJson = {}) {
  const rawMsgs = Array.isArray(threadJson?.messages) ? threadJson.messages : [];
  const mapped = rawMsgs.map((msg, idx) => {
    const headers = msg?.payload?.headers || [];
    const collected = collectPartsFromPayload(msg?.payload);
    const bodyHtml = collected.htmlParts.join('\n');
    const bodyText = collected.plainParts.length
      ? collected.plainParts.join('\n')
      : (collectPlainTextFromPayload(msg?.payload) || String(msg?.snippet || ''));
    return {
      gmailMessageId: String(msg?.id || ''),
      gmailThreadId: String(msg?.threadId || threadJson?.id || ''),
      rfcMessageId: getGmailHeader(headers, 'Message-ID'),
      inReplyTo: getGmailHeader(headers, 'In-Reply-To'),
      references: getGmailHeader(headers, 'References'),
      from: getGmailHeader(headers, 'From'),
      to: getGmailHeader(headers, 'To'),
      cc: getGmailHeader(headers, 'Cc'),
      subject: getGmailHeader(headers, 'Subject'),
      date: getGmailHeader(headers, 'Date'),
      internalDateMs: Number(msg?.internalDate) || 0,
      snippet: String(msg?.snippet || ''),
      bodyText,
      bodyHtml,
      attachments: collected.attachments,
      _origIdx: idx
    };
  });
  mapped.sort((a, b) => {
    if (a.internalDateMs !== b.internalDateMs) return a.internalDateMs - b.internalDateMs;
    return a._origIdx - b._origIdx;
  });
  return mapped.map(({ _origIdx, ...rest }) => {
    void _origIdx;
    return rest;
  });
}
