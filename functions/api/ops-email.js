/**
 * Times Travel CTV v6.8.1 — 2-Way Email Bridge API (@timestravel.vn) & 3-Tier CODE Sync
 * Endpoints:
 *   POST /api/ops-email  (actions: preview_booking_email, send_item_email, send_cancel_reply_all,
 *                         sync_supplier_replies, get_thread, oauth_start)
 *   GET  /api/ops-email?action=oauth_callback&code=...&state=...
 *
 * Security & operational invariants:
 *   - RS256 Firebase ID Token + server-side portal_admins RBAC via resolveOpsActor
 *   - Mailbox send permission is decoupled from login account: ONLY verified @timestravel.vn
 *     mailboxes in ops_mail_credentials (personal | shared_desk with allowedLoginEmails[]) may send real email
 *   - Dual audit tracing: actualActorLoginEmail + senderCompanyEmail
 *   - Pilot Firewall: preview_only never calls Gmail; pilot_allowlist checks recipient; live blocked on pilot dataEnv
 *   - Server ALWAYS forces founder@timestravel.vn in CC (including #HUY Reply All)
 *   - sync_supplier_replies processes <= OPS_CONSTANTS.MAX_EMAIL_SYNC_THREADS (8) per call
 *     and returns 5 replyCheckStatus values (confirmed_with_code | code_needs_review | waiting_reply |
 *     manual_code_kept | sync_error); NEVER overwrites a manual supplierCodeRef and NEVER treats CODE as payment.
 *   - v6.8.13: gas_poll_active_threads / gas_push_reply (HMAC OPS_GAS_WEBHOOK_SECRET, checked BEFORE resolveOpsActor),
 *     send_pending_attach_email / list_pending_attach_threads (pending-attach threads never mint a TIMESBK code)
 */
import {
  jsonResponse,
  parseFirestoreDoc,
  signHmacToken,
  verifyHmacToken
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_DEFAULT_CC,
  OPS_ITEM_STATUSES,
  ORDER_PRICING_STATUSES,
  buildBookingEmailPayload,
  buildDeterministicNotificationId,
  buildSupplierVoucherEmailLine,
  buildGasWatchIndexDocId,
  buildSenderHistoryDocId,
  canonicalizeSupplierEmailStatus,
  cleanOpsDocId,
  deriveOrderStatusFromItems,
  diffIsoNights,
  enforceMandatoryCc,
  extractSupplierCodeSuggestion,
  formatCanonicalBranchCode,
  formatVndOps,
  hasValidSellPrice,
  isAutoFillEligibleSupplierEmailStatus,
  isDisallowedSupplierBookingEmail,
  MAX_CLEAN_SIGNATURE_HTML_CHARS,
  MAX_RAW_SIGNATURE_HTML_CHARS,
  normalizeBedType,
  normalizeChildAgesText,
  sanitizeEmailSignatureHtml,
  sanitizeEmailSignatureHtmlWithMeta,
  sanitizeOpsText,
  sanitizeSupplierBookingToAndCc,
  validateImageMagicBytes
} from '../_lib/opsSchema.js';
import {
  assertSignatureImageWriteAuthorized,
  buildSignatureImageR2Key
} from '../_lib/opsPolicyGuards.js';
import {
  OFFICIAL_COMPANY_PAYMENT_ACCOUNT,
  buildCompanyVietQrPayloadEdge,
  renderQrPngBytesEdge
} from '../_lib/qrSvgEdge.js';
import {
  appendOpsAuditInTx,
  assertNotReadOnlyPersona,
  canActorViewScopedRecord,
  enforceOrderNotLocked,
  enforcePilotFirewall,
  fsBaseUrl,
  fsBatchGetDocs,
  fsDocName,
  fsGetDoc,
  fsListCollection,
  fsPatchDoc,
  fsRunQuery,
  getSaToken,
  loadOpsSystemConfig,
  resolveOpsActor,
  runFirestoreTransaction,
  stripAccountingNote,
  syncOrderAndIndexInTx
} from '../_lib/opsFirestore.js';
import {
  buildGoogleOAuthAuthorizeUrl,
  buildRfc2822RawEmail,
  decryptSecretPayloadWithMeta,
  encodeMimeUtf8Word,
  encryptSecretPayload,
  ensureFounderInCc,
  exchangeGoogleOAuthCode,
  extractMessagesFromGmailThread,
  gmailGetAttachment,
  gmailGetMessage,
  gmailGetProfile,
  gmailGetThread,
  gmailListMessages,
  gmailSendRawMessage,
  MAX_OCR_STREAM_ATTACHMENT_BYTES,
  normalizeEmailList,
  refreshGmailAccessToken,
  validateEmailAttachments
} from '../_lib/opsGmailAdapter.js';
import {
  buildCustomerConfirmationEmail,
  sanitizeCustomerDisplayOverrides,
  scrubCustomerEmailForbiddenContent
} from '../_lib/opsEmailTemplates.js';
import {
  TET_EMAIL_SIGNATURE_SLOT_MARKER,
  applyTetGoldFrameBorderToCustomerHtml,
  getTetEmailHeaderInlineImage,
  injectSignatureIntoTetFramedHtml,
  wrapPlainEmailWithTetHeaderHtml
} from '../_lib/opsTetEmailHeader.js';
import {
  SUPPLIER_EMAIL_INTENTS,
  classifySupplierEmailIntent,
  disambiguateMultiCodeForService,
  extractSupplierCodeCandidates,
  extractTextFromPdfBytesPureJs,
  stripEmailQuotedAndNoise,
  stripEmailQuotedAndNoiseDetailed
} from '../_lib/opsCodeExtractor.js';
import {
  applyCommitDeductionInTx,
  buildCommitDeductionMark,
  buildCommitDocIdCandidates,
  computeItemRoomNights
} from './ops-suppliers.js';
import { issueSupplierVouchersOnSendInTx } from '../_lib/supplierVoucherTx.js';
import { assertRealEmailSendAllowed } from '../_lib/opsFinanceSchema.js';
import { bumpNotifStamp } from '../_lib/opsCtvNotificationBridge.js';
import { formatChildrenEmailLine } from '../../src/utils/ChildAgeBirthdateParser.js';

const COMPANY_DOMAIN = '@timestravel.vn';
const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MANDATORY_CC_SET = new Set(OPS_DEFAULT_CC.map((addr) => String(addr).trim().toLowerCase()));

async function checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders = {}) {
  const rawCfgDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const rawCfg = rawCfgDoc?.data && typeof rawCfgDoc.data === 'object' ? rawCfgDoc.data : {};
  const finCfg = config?.financeLiveConfig && typeof config.financeLiveConfig === 'object' ? config.financeLiveConfig : {};
  const ksCheck = assertRealEmailSendAllowed({
    ...finCfg,
    ...rawCfg,
    killSwitchRealEmailSend: rawCfg.killSwitchRealEmailSend === true || finCfg.killSwitchRealEmailSend === true
  });
  if (!ksCheck.ok) {
    return jsonResponse(
      {
        ok: false,
        error: ksCheck.error,
        message: ksCheck.message,
        killSwitch: 'killSwitchRealEmailSend'
      },
      ksCheck.status || 423,
      corsHeaders
    );
  }
  return null;
}
const EMAIL_READ_ONLY_ACTIONS = new Set([
  'preview_booking_email',
  'preview_customer_email',
  'get_email_signature',
  'get_last_sender_recipient',
  'get_mail_connection_status',
  'get_thread',
  'list_pending_attach_threads'
]);

const PERMANENT_GMAIL_MODE_RECOMMENDED = 'Google Workspace Internal (0đ phí, vĩnh viễn không hết hạn 7 ngày)';

const SIGNATURE_EMBED_MARKER = '<!-- tt-sig-v1 -->';
const SIGNATURE_MAX_IMAGE_BYTES = 300 * 1024;
const SIGNATURE_UPLOAD_MAX_PER_HOUR = 15;
const MEMORY_SIG_UPLOAD_RL = new Map();

function isCtvOrPilotCtvActor(actor) {
  if (!actor || typeof actor !== 'object') return true;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  return Boolean(
    actor.isCtv === true
    || role === 'ctv'
    || role === 'quick_code'
    || role === 'access_code'
    || role === 'guest'
    || persona === 'ctv'
  );
}

function isPlaceholderGuestName(rawName) {
  const raw = sanitizeOpsText(rawName || '', 120).trim();
  if (!raw) return true;
  const folded = foldVi(raw).replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
  if (!folded || folded.length < 2) return true;
  return (
    folded === 'khach dai dien'
    || folded === 'khach le'
    || folded === 'khach'
    || folded === 'cho bo sung'
    || folded === 'chua co'
    || folded === 'chua ro'
    || folded === 'na'
    || folded === 'test'
  );
}

function resolveSupplierEmailPurpose(body, order) {
  const raw = String(body?.emailPurpose || '').trim().toLowerCase();
  if (raw === 'room_inquiry' || raw === 'confirm_booking') return raw;
  const orderIntent = String(order?.bookingIntent || '').trim().toLowerCase();
  if (orderIntent === 'room_inquiry' || isPlaceholderGuestName(order?.guestRepName || '')) {
    return 'room_inquiry';
  }
  return 'confirm_booking';
}

function validateBookingFieldsForConfirm(order, item) {
  const missingFields = [];
  const guestName = sanitizeOpsText(order?.guestRepName || '', 120);
  if (isPlaceholderGuestName(guestName)) {
    missingFields.push('guestRepName');
  }
  const svcType = String(item?.serviceType || 'hotel').trim().toLowerCase();
  const supName = sanitizeOpsText(item?.supplierName || item?.title || order?.primaryServiceName || '', 120);
  const checkIn = String(item?.checkIn || item?.flightDate || order?.checkIn || '').trim().slice(0, 10);
  const checkOut = String(item?.checkOut || order?.checkOut || '').trim().slice(0, 10);

  if (svcType === 'hotel') {
    if (!supName) missingFields.push('supplierName');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn)) missingFields.push('checkIn');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkOut)) {
      missingFields.push('checkOut');
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(checkIn) && checkOut <= checkIn) {
      missingFields.push('checkOut');
    }
    const roomLines = Array.isArray(item?.roomLines) ? item.roomLines : [];
    const totalRooms = roomLines.length > 0
      ? roomLines.reduce((s, r) => s + Math.max(0, Number(r?.qty ?? r?.rooms ?? 0) || 0), 0)
      : Math.max(0, Number(item?.roomsCount || 0) || 0);
    if (totalRooms < 1) missingFields.push('roomLines');
    if (item?.adults !== undefined && item?.adults !== null && Number(item.adults) <= 0 && Number(item?.children || 0) <= 0 && !String(item?.paxSummary || '').trim()) {
      missingFields.push('adults');
    }
  } else if (svcType === 'landtour' || svcType === 'tour') {
    if (!supName && !sanitizeOpsText(order?.tourGroupName || '', 120)) missingFields.push('tourName');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn)) missingFields.push('startDate');
    const pax = (Number(item?.adults) || 0) + (Number(item?.children) || 0) + (Number(item?.infants) || 0);
    if (item?.adults !== undefined && pax < 1 && !String(item?.paxSummary || '').trim()) {
      missingFields.push('pax');
    }
  } else {
    if (!supName) missingFields.push('serviceName');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn)) missingFields.push('useDate');
  }
  return Array.from(new Set(missingFields));
}

function adaptBookingEmailForRoomInquiry(built, order, emailPurpose) {
  if (emailPurpose !== 'room_inquiry') return built;
  const hasRealGuest = !isPlaceholderGuestName(order?.guestRepName || '');
  if (hasRealGuest) return built;
  const subject = String(built.subject || '')
    .replace(/\s*\|\s*KHÁCH ĐẠI DIỆN(?=\s*\||$)/giu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const bodyLines = String(built.bodyText || '').split('\n').filter((line) => {
    const t = line.trim();
    if (/^-\s*Tên khách:\s*KHÁCH ĐẠI DIỆN$/iu.test(t)) return false;
    return true;
  });
  return {
    ...built,
    subject,
    bodyText: bodyLines.join('\n'),
    guestRepName: ''
  };
}

function decodeBase64ToBytes(b64Str) {
  const clean = String(b64Str || '').replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) return null;
  try {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function bytesToSimpleHtml(plainText) {
  const escaped = String(plainText ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  return `<div style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.55; color: #111827;">${escaped.replace(/\n/g, '<br>')}</div>`;
}

function stripHtmlToPlainText(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function resolveActorStaffId(actor, requestedStaffId = '') {
  const req = String(requestedStaffId || '').trim();
  if (req) return req;
  if (actor?.staffId && String(actor.staffId).trim()) return String(actor.staffId).trim();
  const emailLocal = String(actor?.email || '').split('@')[0].replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40);
  return emailLocal ? `STAFF_${emailLocal.toUpperCase()}` : '';
}

function escapeSigText(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildDefaultPersonalSignatureHtml({ staffDoc = null, actor = null } = {}) {
  const name = sanitizeOpsText(staffDoc?.name || actor?.name || '', 120).trim();
  const roleLabel = sanitizeOpsText(
    staffDoc?.publicTitle || staffDoc?.title || actor?.publicTitle || actor?.title || '',
    120
  ).trim();
  const email = normalizeValidEmail(staffDoc?.email || staffDoc?.loginEmail || actor?.email || '');
  const phone = sanitizeOpsText(staffDoc?.phone || staffDoc?.hotline || actor?.phone || '', 40).trim();
  if (!name && !email && !phone) return '';

  const lines = [
    '<div style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; color: #0f172a; line-height: 1.5;">'
  ];
  if (name) {
    lines.push(
      `<div><strong style="color: #9e1b43;">${escapeSigText(name)}</strong>${roleLabel ? ` · <span>${escapeSigText(roleLabel)}</span>` : ''}</div>`
    );
  }
  lines.push('<div><strong>CÔNG TY TNHH TIMES TRAVEL VIỆT NAM</strong></div>');
  if (email || phone) {
    const contactParts = [];
    if (email) {
      contactParts.push(`Email: <a href="mailto:${escapeSigText(email)}" style="color: #9e1b43; text-decoration: underline;">${escapeSigText(email)}</a>`);
    }
    if (phone) {
      contactParts.push(`Điện thoại: ${escapeSigText(phone)}`);
    }
    lines.push(`<div>${contactParts.join(' · ')}</div>`);
  }
  lines.push('<div>Website: <a href="https://timestravel.vn" target="_blank" rel="noopener noreferrer" style="color: #9e1b43; text-decoration: underline;">https://timestravel.vn</a></div>');
  lines.push('</div>');
  return sanitizeEmailSignatureHtml(lines.join(''));
}

async function loadStaffEmailSignatureRecord({ env, saToken, staffId, actor = null, fetcher }) {
  const cleanStaffId = String(staffId || '').trim();
  const [staffDoc, cfgDoc] = await Promise.all([
    cleanStaffId ? fsGetDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, cleanStaffId, fetcher).catch(() => null) : Promise.resolve(null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null)
  ]);
  const rawSig = staffDoc?.data?.emailSignature && typeof staffDoc.data.emailSignature === 'object'
    ? staffDoc.data.emailSignature
    : null;
  const companyTemplate = cfgDoc?.data?.companyEmailSignatureTemplate && typeof cfgDoc.data.companyEmailSignatureTemplate === 'object'
    ? cfgDoc.data.companyEmailSignatureTemplate
    : null;
  const normalizedImages = Array.isArray(rawSig?.images)
    ? rawSig.images
      .filter((img) => img && (Number(img.slot) === 1 || Number(img.slot) === 2) && String(img.r2Key || '').startsWith(`signatures/${cleanStaffId}/`))
      .slice(0, 2)
      .map((img) => ({
        slot: Number(img.slot),
        r2Key: String(img.r2Key),
        mimeType: String(img.mimeType || 'image/png'),
        cid: `tt-sig-${Number(img.slot)}@timestravel.vn`,
        alt: sanitizeOpsText(img.alt || `Logo ${Number(img.slot)}`, 80),
        width: Math.max(0, Math.min(480, Math.round(Number(img.width) || 0))),
        height: Math.max(0, Math.min(240, Math.round(Number(img.height) || 0))),
        previewUrl: `/api/media-img?k=${encodeURIComponent(String(img.r2Key))}&v=${encodeURIComponent(String(rawSig?.updatedAt || '1'))}`
      }))
    : [];
  // Default ON for untouched staff accounts and legacy rows without explicit opt-out.
  // Only disable when explicitlyDisabled === true (user unchecked & saved).
  const explicitlyDisabled = rawSig?.explicitlyDisabled === true;
  const enabled = !explicitlyDisabled;
  const savedCleanHtml = rawSig ? sanitizeEmailSignatureHtml(rawSig.html || '') : '';
  const shouldUseFallback = enabled && !savedCleanHtml;
  const fallbackHtml = shouldUseFallback
    ? buildDefaultPersonalSignatureHtml({ staffDoc: staffDoc?.data || null, actor })
    : '';
  const effectiveHtml = savedCleanHtml || fallbackHtml;
  const effectivePlainText = rawSig && savedCleanHtml
    ? sanitizeOpsText(rawSig.plainText || stripHtmlToPlainText(savedCleanHtml), 1200)
    : sanitizeOpsText(stripHtmlToPlainText(effectiveHtml), 1200);
  const signature = {
    enabled,
    explicitlyDisabled,
    html: effectiveHtml,
    plainText: effectivePlainText,
    images: rawSig ? normalizedImages : [],
    updatedAt: String(rawSig?.updatedAt || ''),
    updatedBy: String(rawSig?.updatedBy || ''),
    isDefaultFallback: Boolean(shouldUseFallback && fallbackHtml)
  };
  return { staffId: cleanStaffId, staffDoc: staffDoc?.data || null, signature, companyTemplate };
}

async function loadR2SignatureInlineImages(env, signatureImages = []) {
  if (!Array.isArray(signatureImages) || signatureImages.length === 0) return [];
  const r2 = env?.TT_MEDIA_R2;
  if (!r2 || typeof r2.get !== 'function') return [];
  const out = [];
  for (const img of signatureImages.slice(0, 2)) {
    const slot = Number(img?.slot);
    const r2Key = String(img?.r2Key || '').trim();
    if ((slot !== 1 && slot !== 2) || !/^signatures\/[A-Za-z0-9._@-]{2,64}\/slot_[12]\.(?:png|jpg|webp|gif)$/.test(r2Key)) {
      continue;
    }
    try {
      const obj = await r2.get(r2Key);
      if (!obj) continue;
      let bytes = null;
      if (typeof obj.arrayBuffer === 'function') {
        bytes = new Uint8Array(await obj.arrayBuffer());
      } else if (obj.body instanceof Uint8Array) {
        bytes = obj.body;
      }
      if (!bytes || !bytes.byteLength || bytes.byteLength > SIGNATURE_MAX_IMAGE_BYTES) continue;
      const check = validateImageMagicBytes(bytes);
      if (!check.ok) continue;
      out.push({
        slot,
        cid: `tt-sig-${slot}@timestravel.vn`,
        mimeType: check.mime,
        bytes,
        filename: `signature_slot_${slot}.${check.ext}`
      });
    } catch {
      // Skip unreadable R2 object gracefully without blocking email send
    }
  }
  return out;
}

async function composeEmailWithSalesSignature({ env, saToken, actor, bodyText = '', bodyHtml = '', extraInlineImages = [], fetcher }) {
  const staffId = resolveActorStaffId(actor);
  const loaded = staffId
    ? await loadStaffEmailSignatureRecord({ env, saToken, staffId, actor, fetcher }).catch(() => null)
    : null;
  const sig = loaded?.signature || null;
  const baseHtml = bodyHtml && String(bodyHtml).trim() ? String(bodyHtml) : bytesToSimpleHtml(bodyText);
  const inlineImages = Array.isArray(extraInlineImages) ? [...extraInlineImages] : [];

  if (!sig || sig.enabled === false || !sig.html || baseHtml.includes(SIGNATURE_EMBED_MARKER)) {
    const cleanedHtml = baseHtml.includes(TET_EMAIL_SIGNATURE_SLOT_MARKER)
      ? baseHtml.split(TET_EMAIL_SIGNATURE_SLOT_MARKER).join('')
      : baseHtml;
    return {
      bodyText: String(bodyText || ''),
      bodyHtml: cleanedHtml,
      inlineImages,
      signatureApplied: baseHtml.includes(SIGNATURE_EMBED_MARKER),
      signatureStaffId: staffId
    };
  }

  let sigHtml = sanitizeEmailSignatureHtml(sig.html);
  const sigR2Images = await loadR2SignatureInlineImages(env, sig.images || []);
  for (const r2Img of sigR2Images) {
    inlineImages.push(r2Img);
    const imgMeta = (sig.images || []).find((m) => Number(m.slot) === r2Img.slot);
    if (imgMeta?.r2Key) {
      const targetKey = imgMeta.r2Key;
      sigHtml = sigHtml.replace(/(\bsrc\s*=\s*)(["'])([^"']+)\2/gi, (full, prefix, quote, rawUrl) => {
        const unescaped = String(rawUrl || '').replace(/&amp;/gi, '&').trim();
        if (!/(?:^|\/)api\/media-img\?/i.test(unescaped)) return full;
        try {
          const parsed = new URL(unescaped, 'https://ctv.timestravel.vn');
          if (!parsed.pathname.endsWith('/api/media-img')) return full;
          const kVal = parsed.searchParams.get('k') || parsed.searchParams.get('key') || '';
          if (kVal === targetKey) {
            return `${prefix}${quote}cid:${r2Img.cid}${quote}`;
          }
        } catch {
          const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const fallbackRe = new RegExp(`(?:^|[?&])(?:k|key)=(?:${esc(encodeURIComponent(targetKey))}|${esc(targetKey)})(?:&|$)`, 'i');
          if (fallbackRe.test(unescaped)) {
            return `${prefix}${quote}cid:${r2Img.cid}${quote}`;
          }
        }
        return full;
      });
    }
    if (!sigHtml.includes(`cid:${r2Img.cid}`)) {
      const wAttr = imgMeta?.width ? ` width="${imgMeta.width}"` : '';
      sigHtml += `<div style="margin-top:6px;"><img src="cid:${r2Img.cid}" alt="${sanitizeOpsText(imgMeta?.alt || 'Logo', 60)}"${wAttr} style="max-width:220px;height:auto;display:block;"></div>`;
    }
  }

  const isFramedTetHtml = baseHtml.includes(TET_EMAIL_SIGNATURE_SLOT_MARKER)
    || baseHtml.includes('timestravel-tet-mai-2027')
    || baseHtml.includes('data-tt-tet-frame="1"');
  const sigBlockStyle = isFramedTetHtml
    ? 'margin-top:18px;padding-top:14px;border-top:1px solid #EFE3C6;max-width:100%;overflow-x:auto;box-sizing:border-box;'
    : 'margin-top:16px;max-width:100%;overflow-x:auto;box-sizing:border-box;';
  const sigWrapperHtml = `<div data-tt-sig="v1" style="${sigBlockStyle}">${SIGNATURE_EMBED_MARKER}${sigHtml}</div>`;
  const finalHtml = injectSignatureIntoTetFramedHtml(baseHtml, sigWrapperHtml);
  const plainSig = sig.plainText || stripHtmlToPlainText(sigHtml);
  const finalText = plainSig && !String(bodyText || '').includes(plainSig)
    ? `${String(bodyText || '').trimEnd()}\n\n--\n${plainSig}`
    : String(bodyText || '');

  return {
    bodyText: finalText,
    bodyHtml: finalHtml,
    inlineImages,
    signatureApplied: true,
    signatureStaffId: staffId
  };
}

async function checkSignatureUploadRateLimit(env, staffId) {
  const hourBucket = Math.floor(Date.now() / 3600_000);
  const key = `sig_upload_rl:${staffId}:${hourBucket}`;
  const kv = env?.OPS_RATE_KV || env?.TT_SEC_KV || env?.TT_CACHE_KV || env?.KV || null;
  if (kv && typeof kv.get === 'function' && typeof kv.put === 'function') {
    const raw = await kv.get(key).catch(() => null);
    const cur = Math.max(0, Math.floor(Number(raw) || 0));
    if (cur >= SIGNATURE_UPLOAD_MAX_PER_HOUR) {
      return { allowed: false, count: cur, limit: SIGNATURE_UPLOAD_MAX_PER_HOUR };
    }
    await kv.put(key, String(cur + 1), { expirationTtl: 3900 }).catch(() => {});
    return { allowed: true, count: cur + 1, limit: SIGNATURE_UPLOAD_MAX_PER_HOUR };
  }
  const cur = MEMORY_SIG_UPLOAD_RL.get(key) || 0;
  if (cur >= SIGNATURE_UPLOAD_MAX_PER_HOUR) {
    return { allowed: false, count: cur, limit: SIGNATURE_UPLOAD_MAX_PER_HOUR };
  }
  MEMORY_SIG_UPLOAD_RL.set(key, cur + 1);
  if (MEMORY_SIG_UPLOAD_RL.size > 500) MEMORY_SIG_UPLOAD_RL.clear();
  return { allowed: true, count: cur + 1, limit: SIGNATURE_UPLOAD_MAX_PER_HOUR };
}

/**
 * v6.11.9 ([6.2]): Ensures `Áp dụng voucher số: <code1, code2>` appears EXACTLY ONCE
 * in supplier booking emails when the item carries attached supplier vouchers.
 * NEVER duplicates if already present in bodyText.
 */
export function ensureSupplierVoucherLineInBody(bodyText, item = {}) {
  const text = String(bodyText ?? '');
  const rawList = Array.isArray(item?.supplierVouchers) && item.supplierVouchers.length > 0
    ? item.supplierVouchers
    : (Array.isArray(item?.attachedSupplierVouchers) && item.attachedSupplierVouchers.length > 0
      ? item.attachedSupplierVouchers
      : (Array.isArray(item?.supplierVoucherCodes) ? item.supplierVoucherCodes : []));
  const voucherLine = buildSupplierVoucherEmailLine(rawList);
  if (!voucherLine) return text;
  if (text.includes(voucherLine) || /(?:^|\n)\s*-?\s*Áp dụng voucher số\s*:/iu.test(text)) {
    return text;
  }
  const lines = text.split('\n');
  const checkInIdx = lines.findIndex((ln) => /^-\s*Ngày check in:/iu.test(ln.trim()));
  if (checkInIdx >= 0) {
    lines.splice(checkInIdx + 1, 0, `- ${voucherLine}`);
    return lines.join('\n');
  }
  const noteIdx = lines.findIndex((ln) => /^#Note\b/iu.test(ln.trim()));
  if (noteIdx >= 0) {
    lines.splice(noteIdx, 0, `- ${voucherLine}`, '');
    return lines.join('\n');
  }
  return `${text.trimEnd()}\n- ${voucherLine}`;
}

/**
 * v6.11.9 ([6.2]): Defense-in-depth guard so supplier voucher numbers can NEVER leak into customer emails.
 */
export function stripSupplierVoucherLinesFromCustomerText(bodyText) {
  return String(bodyText ?? '')
    .split('\n')
    .filter((ln) => !/^\s*-?\s*Áp dụng voucher số\s*:/iu.test(ln))
    .join('\n');
}

const ACCOUNTING_NOTE_LINE_RE = /^\s*(?:[-*•]\s*)?(?:ghi\s*ch[uú]\s*(?:cho\s*)?k[eế]\s*to[aá]n|accounting\s*note|accountingNote|hasAccountingNote)\s*[:：\-]?/iu;

function stripAccountingNoteFromEmailText(rawText, rawAccountingNote = '') {
  let out = String(rawText ?? '');
  if (!out) return '';
  const needle = String(rawAccountingNote || '').trim();
  if (needle && needle.length >= 3) {
    out = out.split(needle).join('');
  }
  return out
    .split(/\r?\n/)
    .filter((ln) => !ACCOUNTING_NOTE_LINE_RE.test(ln))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function buildCustomerEmailTemplate({ order = {}, items = [], includeQr = false, qrAmount = 0, remainingReceivable = 0 } = {}) {
  const safeOrder = stripAccountingNote(order);
  const orderCode = sanitizeOpsText(safeOrder.orderCode || '', 32).toUpperCase();
  const guestName = sanitizeOpsText(safeOrder.guestRepName || '', 120);
  const primaryItem = (Array.isArray(items) && items.find((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED)) || items[0] || {};
  const serviceName = sanitizeOpsText(primaryItem.supplierName || primaryItem.title || safeOrder.primaryServiceName || 'Dịch vụ Times Travel', 120);
  const checkIn = String(primaryItem.checkIn || safeOrder.checkIn || '').slice(0, 10);
  const checkOut = String(primaryItem.checkOut || safeOrder.checkOut || '').slice(0, 10);
  const fmtDate = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
  };
  const datePart = checkIn && checkOut && checkOut !== checkIn
    ? `${fmtDate(checkIn)} - ${fmtDate(checkOut)}`
    : (fmtDate(checkIn) || '');
  const subject = [
    'TIMES TRAVEL',
    orderCode,
    serviceName.toUpperCase(),
    guestName ? guestName.toUpperCase() : '',
    datePart
  ].filter(Boolean).join(' | ');

  const lines = [
    guestName ? `Kính gửi Anh/Chị ${guestName},` : 'Kính gửi Quý khách,',
    '',
    'Times Travel gửi thông tin xác nhận đơn dịch vụ của Quý khách như sau:',
    `- Mã đơn nội bộ: ${orderCode}`,
    `- Dịch vụ / Khách sạn: ${serviceName}`
  ];
  if (datePart) lines.push(`- Thời gian sử dụng: ${datePart}`);
  if (hasValidSellPrice(safeOrder)) {
    lines.push(`- Tổng tiền thanh toán: ${formatVndOps(safeOrder.totalReceivable)}`);
    lines.push(`- Số tiền còn phải thu: ${formatVndOps(remainingReceivable)}`);
  }
  if (includeQr && qrAmount > 0) {
    lines.push(
      '',
      `Số tiền yêu cầu thanh toán đợt này: ${formatVndOps(qrAmount)}`,
      `- Ngân hàng: ${OFFICIAL_COMPANY_PAYMENT_ACCOUNT.bankName}`,
      `- Số tài khoản: ${OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber}`,
      `- Chủ tài khoản: ${OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountName}`,
      `- Nội dung chuyển khoản: ${orderCode}`
    );
  }
  lines.push('', 'Quý khách vui lòng kiểm tra lại thông tin và phản hồi nếu cần điều chỉnh.', 'Trân trọng cảm ơn!');
  return {
    subject: stripAccountingNoteFromEmailText(subject, order?.accountingNote),
    bodyText: stripAccountingNoteFromEmailText(lines.join('\n'), order?.accountingNote)
  };
}

const URGENT_PREFIX_RE = /^(?:\[GẤP\]\s*)+/u;

/**
 * v6.8.20 (#9): exactly ONE "[GẤP] " prefix, never "[GẤP] [GẤP]".
 * urgent === true -> ensure one prefix; urgent === false -> strip; undefined -> keep presence but dedupe.
 */
export function normalizeUrgentSubject(subject, urgent) {
  const raw = String(subject ?? '').trim();
  const stripped = raw.replace(URGENT_PREFIX_RE, '').trim();
  const hadPrefix = stripped !== raw;
  const wantPrefix = typeof urgent === 'boolean' ? urgent : hadPrefix;
  return wantPrefix ? `[GẤP] ${stripped}` : stripped;
}

/**
 * v6.8.20 (#4): replace the legacy "- Tuổi trẻ em: ..." bullet with ONE line "- Trẻ em: N bé (...)"
 * that preserves how Sales typed ages / birthdates. Legacy items that only have childAgesText keep the old bullet.
 */
export function applyChildrenEmailLineToBody(bodyText, item = {}) {
  const text = String(bodyText ?? '');
  const children = Math.max(0, Math.floor(Number(item?.children) || 0));
  if (children <= 0) return text;
  const rawTyped = String(item.childAgesRaw || '').trim();
  const entries = Array.isArray(item.childAgesEntries) && item.childAgesEntries.length ? item.childAgesEntries : null;
  const legacyText = normalizeChildAgesText(item.childAgesText ?? item.childAges ?? '');
  if (!rawTyped && !entries && legacyText) return text;
  const line = formatChildrenEmailLine({
    childrenCount: children,
    childAgesRaw: rawTyped,
    childAgesEntries: entries,
    checkInDate: String(item.checkIn || '').slice(0, 10)
  });
  if (!line) return text;
  const lines = text.split('\n').filter((ln) => !/^-\s*(?:Tuổi trẻ em|Trẻ em):/u.test(ln.trim()));
  let at = lines.findIndex((ln) => /^-\s*Ngày check in:/u.test(ln.trim()));
  if (at < 0) at = lines.findIndex((ln) => /^-\s*Số lượng phòng:/u.test(ln.trim())) + 1;
  if (at <= 0) return text;
  lines.splice(at, 0, `- ${line}`);
  return lines.join('\n');
}

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona, X-TT-Gas-Timestamp, X-TT-Gas-Signature',
    Vary: 'Origin'
  };
}

function normalizeRoomLinesForPreview(rawLines) {
  if (!Array.isArray(rawLines)) return [];
  return rawLines.map((line, idx) => {
    const src = (line && typeof line === 'object') ? line : {};
    const roomName = sanitizeOpsText(src.roomName || src.label || `Hạng phòng ${idx + 1}`, 120);
    const qty = Math.max(1, Number(src.qty ?? src.rooms ?? 1) || 1);
    const bedType = normalizeBedType(src.bedType || src.bedPreference || '');
    const hasExtraBed = src.hasExtraBed !== false && (src.hasExtraBed === true || Number(src.extraBedQty || 0) > 0);
    const extraBedQty = hasExtraBed ? Math.max(1, Math.min(20, Math.floor(Number(src.extraBedQty) || 1))) : 0;
    return {
      ...src,
      roomName,
      label: roomName,
      qty,
      bedType,
      hasExtraBed,
      extraBedQty
    };
  });
}

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function normalizeValidEmail(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  return s && STRICT_EMAIL_RE.test(s) ? s : '';
}

function extractSupplierCcEmails(rawList, primaryTo = '') {
  const toNorm = normalizeValidEmail(primaryTo);
  const parts = Array.isArray(rawList)
    ? rawList.flatMap((x) => String(x ?? '').split(/[;,\r\n]+/))
    : String(rawList ?? '').split(/[;,\r\n]+/);
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    const email = normalizeValidEmail(part);
    if (!email) continue;
    if (isDisallowedSupplierBookingEmail(email)) continue;
    if (toNorm && email === toNorm) continue;
    if (MANDATORY_CC_SET.has(email)) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

async function resolveCanonicalSupplier(env, saToken, rawCode, fetcher) {
  const code = cleanOpsDocId(rawCode || '', 40).toUpperCase();
  if (!code) return null;
  const snap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SUPPLIERS, code, fetcher).catch(() => null);
  if (!snap?.data) return null;
  if (snap.data.isAliasRedirect === true && snap.data.supersededByCode) {
    const nextCode = cleanOpsDocId(snap.data.supersededByCode, 40).toUpperCase();
    const targetSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SUPPLIERS, nextCode, fetcher).catch(() => null);
    if (targetSnap?.data && targetSnap.data.isAliasRedirect !== true) {
      return { supplierCode: nextCode, ...targetSnap.data };
    }
    return null;
  }
  return { supplierCode: code, ...snap.data };
}

function evaluateVerifiedSupplierRecipient(supplier) {
  if (!supplier || typeof supplier !== 'object') {
    return {
      verified: false,
      to: '',
      supplierCc: [],
      status: 'Chưa có email',
      emailVerifiedStatus: 'Chưa có email'
    };
  }
  const rawStatus = sanitizeOpsText(supplier.emailVerifiedStatus || supplier.emailStatus || '', 60);
  const hasExplicitStatus = Boolean(rawStatus);
  const sanitized = sanitizeSupplierBookingToAndCc(
    supplier.bookingEmail || '',
    supplier.bookingCcEmails ?? supplier.bookingCc ?? supplier.bookingCcText ?? []
  );
  const validTo = sanitized.to;
  const statusVerified = hasExplicitStatus
    ? isAutoFillEligibleSupplierEmailStatus(rawStatus)
    : supplier.emailVerified === true;
  if (statusVerified && validTo) {
    const supplierCc = sanitized.ccList.filter((addr) => !MANDATORY_CC_SET.has(addr));
    const canonicalStatus = hasExplicitStatus
      ? canonicalizeSupplierEmailStatus(rawStatus, validTo)
      : 'Đã xác minh';
    return {
      verified: true,
      to: validTo,
      supplierCc,
      status: canonicalStatus,
      emailVerifiedStatus: canonicalStatus
    };
  }
  const unverifiedStatus = canonicalizeSupplierEmailStatus(rawStatus, validTo);
  return {
    verified: false,
    to: '',
    supplierCc: [],
    status: unverifiedStatus,
    emailVerifiedStatus: unverifiedStatus
  };
}

function isBranchScopedManager(actor) {
  return Boolean(
    actor
    && actor.isManager
    && !actor.isSuperAdmin
    && !actor.isAccountant
    && !actor.canViewAllBranches
    && !actor.isOperator
  );
}

async function loadStaffBranchByEmail(env, saToken, fetcher) {
  const map = {};
  const [adminsRes, profilesRes] = await Promise.all([
    fsListCollection(env, saToken, 'portal_admins', { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }))
  ]);
  for (const doc of [...(adminsRes?.docs || []), ...(profilesRes?.docs || [])]) {
    const rec = doc?.data;
    if (!rec || typeof rec !== 'object') continue;
    const email = normalizeValidEmail(rec.email || rec.loginEmail || (String(doc?.id || '').includes('@') ? doc.id : ''));
    const bc = formatCanonicalBranchCode(rec.branchCode || rec.branch || rec.office || '');
    if (email && bc) map[email] = bc;
  }
  return map;
}

export function canActorAccessOrder(actor, order, opts = {}) {
  if (!actor || !order) return false;
  const normalized = order.createdByEmail || !order.createdBy
    ? order
    : { ...order, createdByEmail: order.createdBy };
  return canActorViewScopedRecord(actor, normalized, opts);
}

function isMailboxAuthorizedForActor(cred, actor) {
  if (!cred || typeof cred !== 'object') return false;
  if (cred.active === false || cred.verified === false) return false;
  const companyEmail = String(cred.companyEmail || '').trim().toLowerCase();
  if (!companyEmail || !companyEmail.endsWith(COMPANY_DOMAIN)) return false;
  const scope = String(cred.mailboxScope || 'personal').trim().toLowerCase();
  if (scope !== 'personal' && scope !== 'shared_desk') return false;
  const explicitlyRevokedEmailSend = actor?.permissions?.ops_email_send === false
    && actor?.isSuperAdmin !== true
    && actor?.canSendSupplierEmail !== true
    && actor?.canUseAiGmail !== true
    && actor?.permissions?.ai_email_connect !== true;
  if (explicitlyRevokedEmailSend) return false;

  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  if (!actorEmail) return false;

  const allowed = Array.isArray(cred.allowedLoginEmails)
    ? cred.allowedLoginEmails.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
    : [];
  if (allowed.includes(actorEmail)) return true;

  if (scope === 'personal') {
    const ownerLogin = String(cred.ownerLoginEmail || cred.ownerEmail || cred.companyEmail || '').trim().toLowerCase();
    if (ownerLogin === actorEmail) return true;
  }
  return false;
}

function resolveDelegationMode(cred, actor) {
  const scope = String(cred?.mailboxScope || 'personal').trim().toLowerCase();
  if (scope === 'shared_desk') return 'shared_desk';
  const companyEmail = String(cred?.companyEmail || '').trim().toLowerCase();
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  return companyEmail === actorEmail ? 'direct_personal' : 'delegated_personal';
}

const COMPANY_DESK_DISPLAY_NAMES = Object.freeze({
  op: 'Op Timestravel',
  ops: 'Ops Timestravel',
  booking: 'Booking Timestravel',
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

function sanitizeSenderDisplayName(raw) {
  return String(raw ?? '')
    .replace(/[\r\n\x00-\x1F\x7F]+/g, ' ')
    .replace(/["<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

/**
 * Checks whether a candidate display name is a genuine human/desk name and NOT a bare email
 * or truncated email prefix (e.g. rejects "op" or "op@timestravel.vn" for op@timestravel.vn).
 */
export function isUsableSenderDisplayName(rawName, email = '') {
  const clean = sanitizeSenderDisplayName(rawName);
  if (!clean || clean.length < 2) return false;
  if (clean.includes('@')) return false;
  const emailNorm = String(email || '').trim().toLowerCase();
  const localPart = emailNorm.includes('@') ? emailNorm.split('@')[0] : '';
  if (localPart && clean.toLowerCase() === localPart) return false;
  return true;
}

/**
 * Branded fallback display name for @timestravel.vn mailboxes so From NEVER collapses to bare "op".
 */
export function deriveCompanyMailboxFallbackDisplayName(companyEmail = '') {
  const emailNorm = String(companyEmail || '').trim().toLowerCase();
  if (!emailNorm || !emailNorm.includes('@')) return 'Times Travel';
  const localPart = emailNorm.split('@')[0].trim().toLowerCase();
  if (!localPart) return 'Times Travel';
  if (COMPANY_DESK_DISPLAY_NAMES[localPart]) {
    return COMPANY_DESK_DISPLAY_NAMES[localPart];
  }
  const words = localPart
    .split(/[._-]+/)
    .map((w) => w.trim())
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  if (!words.length) return 'Times Travel';
  const joined = words.join(' ');
  return /timestravel|times travel/i.test(joined) ? joined : `${joined} Timestravel`;
}

/**
 * Checks whether a candidate display name is just the synthetic desk fallback (e.g. "Op Timestravel").
 */
function isSyntheticDeskFallbackDisplayName(rawName, email = '') {
  const clean = sanitizeSenderDisplayName(rawName).toLowerCase();
  if (!clean) return false;
  const fallback = deriveCompanyMailboxFallbackDisplayName(email).toLowerCase();
  return Boolean(fallback && clean === fallback);
}

/**
 * Formats an RFC 2822 From header ("Display Name <email>" or RFC 2047 UTF-8 for Vietnamese).
 * When displayName is absent or invalid (e.g. bare local-part "op" or raw email), returns
 * the bare cleanEmail so Gmail automatically preserves the mailbox's real Send-As Display Name.
 */
export function formatRfc2822FromHeader(displayName, email) {
  const cleanEmail = normalizeValidEmail(email);
  if (!cleanEmail) return '';
  const cleanName = isUsableSenderDisplayName(displayName, cleanEmail)
    ? sanitizeSenderDisplayName(displayName)
    : '';
  if (!cleanName) return cleanEmail;
  if (/^[\x20-\x7E]+$/.test(cleanName)) {
    const needsQuote = /[()<>@,;:\\".[\]]/.test(cleanName);
    const formattedName = needsQuote
      ? `"${cleanName.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
      : cleanName;
    return `${formattedName} <${cleanEmail}>`;
  }
  const encodedName = encodeMimeUtf8Word(cleanName).replace(/\r\n\s+/g, ' ');
  return `${encodedName} <${cleanEmail}>`;
}

async function fetchGmailSendAsDisplayNameWithMeta(accessToken, companyEmail, fetcher = fetch) {
  const cleanToken = String(accessToken || '').trim();
  const cleanEmail = normalizeValidEmail(companyEmail);
  if (!cleanToken || !cleanEmail || typeof fetcher !== 'function') {
    return { displayName: '', status: 0 };
  }
  try {
    const url = `https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs/${encodeURIComponent(cleanEmail)}`;
    const res = await fetcher(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cleanToken}` }
    });
    const status = Number(res?.status) || 0;
    if (!res?.ok) return { displayName: '', status };
    const data = await res.json().catch(() => null);
    const sendAsName = sanitizeSenderDisplayName(data?.displayName || '');
    return {
      displayName: isUsableSenderDisplayName(sendAsName, cleanEmail) ? sendAsName : '',
      status
    };
  } catch {
    return { displayName: '', status: 0 };
  }
}

/**
 * Best-effort Gmail SendAs displayName lookup (`users.settings.sendAs.get`).
 * Never throws or blocks sending when unavailable (403/404/network/mock).
 */
export async function fetchGmailSendAsDisplayName(accessToken, companyEmail, fetcher = fetch) {
  const res = await fetchGmailSendAsDisplayNameWithMeta(accessToken, companyEmail, fetcher);
  return res.displayName;
}

/**
 * Resolves the authoritative RFC 2822 From header for outbound web emails:
 *   1. Gmail SendAs displayName (cached on cred.sendAsDisplayName or fetched live via SendAs API)
 *   2. Stored cred.displayName (if genuinely usable — rejects raw email, bare prefix "op", and synthetic desk fallback)
 *   3. Staff profile / portal_admins/{companyEmail} name (or actor.name when personal mailbox)
 *   4. Branded company desk fallback via deriveCompanyMailboxFallbackDisplayName(email)
 *      (e.g. "Op Timestravel <op@timestravel.vn>") so recipient clients NEVER collapse to bare "op"
 * Also attaches non-blocking `sendAsConsentHint: true` when stored scope lacks `gmail.settings.basic`
 * (or SendAs API returned 403 without cached SendAs name).
 */
export async function resolveSenderFromHeader({
  env = null,
  saToken = '',
  cred = null,
  actor = null,
  accessToken = '',
  grantedScope = '',
  fetcher = fetch
} = {}) {
  const email = normalizeValidEmail(cred?.companyEmail || actor?.email || '');
  if (!email) {
    return { displayName: '', email: '', fromHeader: '', sendAsConsentHint: false };
  }

  const rawScope = String(
    grantedScope
    || cred?.oauthScope
    || cred?.scope
    || (Array.isArray(cred?.grantedScopes) ? cred.grantedScopes.join(' ') : '')
    || ''
  ).trim();
  const scopeHasSendAs = rawScope ? rawScope.includes('gmail.settings.basic') : null;

  const localPart = email.includes('@') ? email.split('@')[0].trim().toLowerCase() : '';
  const isCompanyDeskMailbox = Boolean(
    localPart && Object.prototype.hasOwnProperty.call(COMPANY_DESK_DISPLAY_NAMES, localPart)
  );

  let resolvedName = '';
  let sendAsHttpStatus = 0;
  const hasCachedSendAs = isUsableSenderDisplayName(cred?.sendAsDisplayName, email);
  if (hasCachedSendAs) {
    resolvedName = sanitizeSenderDisplayName(cred.sendAsDisplayName);
  }
  if (!resolvedName && accessToken) {
    const liveSendAsRes = await fetchGmailSendAsDisplayNameWithMeta(accessToken, email, fetcher);
    sendAsHttpStatus = liveSendAsRes.status;
    if (isUsableSenderDisplayName(liveSendAsRes.displayName, email)) {
      resolvedName = liveSendAsRes.displayName;
    }
  }

  // v6.11.99 (#11b): For company desk mailboxes (e.g. op@timestravel.vn in COMPANY_DESK_DISPLAY_NAMES),
  // when Gmail SendAs (cache/live) is empty, prefer branded desk display name ("Op Timestravel")
  // BEFORE falling back to a personal staff name from cred.displayName / portal_admins / actor.
  if (!resolvedName && isCompanyDeskMailbox) {
    resolvedName = deriveCompanyMailboxFallbackDisplayName(email);
  }

  if (
    !resolvedName
    && isUsableSenderDisplayName(cred?.displayName, email)
    && !isSyntheticDeskFallbackDisplayName(cred?.displayName, email)
  ) {
    resolvedName = sanitizeSenderDisplayName(cred.displayName);
  }

  if (!resolvedName && env && saToken) {
    const adminDoc = await fsGetDoc(env, saToken, 'portal_admins', email, fetcher).catch(() => null);
    const adminName = adminDoc?.data?.displayName || adminDoc?.data?.name || adminDoc?.data?.fullName || '';
    if (isUsableSenderDisplayName(adminName, email) && !isSyntheticDeskFallbackDisplayName(adminName, email)) {
      resolvedName = sanitizeSenderDisplayName(adminName);
    } else if (adminDoc?.data?.staffId) {
      const staffSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, String(adminDoc.data.staffId), fetcher).catch(() => null);
      const staffName = staffSnap?.data?.displayName || staffSnap?.data?.name || staffSnap?.data?.fullName || '';
      if (isUsableSenderDisplayName(staffName, email) && !isSyntheticDeskFallbackDisplayName(staffName, email)) {
        resolvedName = sanitizeSenderDisplayName(staffName);
      }
    }
  }

  const actorEmail = normalizeValidEmail(actor?.email || '');
  const isActorOwnMailbox = Boolean(
    actorEmail
    && (email === actorEmail
      || (String(cred?.mailboxScope || 'personal').toLowerCase() === 'personal'
        && normalizeValidEmail(cred?.ownerLoginEmail || cred?.ownerEmail || '') === actorEmail))
  );
  if (!resolvedName && isActorOwnMailbox) {
    const actorCandidate = actor?.displayName || actor?.name || '';
    if (isUsableSenderDisplayName(actorCandidate, email) && !isSyntheticDeskFallbackDisplayName(actorCandidate, email)) {
      resolvedName = sanitizeSenderDisplayName(actorCandidate);
    }
  }

  if (!resolvedName) {
    resolvedName = deriveCompanyMailboxFallbackDisplayName(email);
  }

  const sendAsConsentHint = Boolean(
    scopeHasSendAs === false
    || (scopeHasSendAs === null && sendAsHttpStatus === 403 && !hasCachedSendAs)
  );

  return {
    displayName: resolvedName,
    email,
    fromHeader: formatRfc2822FromHeader(resolvedName, email),
    sendAsConsentHint
  };
}

function toSafeMailboxSummary(cred, actor) {
  const companyEmail = String(cred.companyEmail || '').trim().toLowerCase();
  const localPart = companyEmail.includes('@') ? companyEmail.split('@')[0].trim().toLowerCase() : '';
  const isCompanyDeskMailbox = Boolean(
    localPart && Object.prototype.hasOwnProperty.call(COMPANY_DESK_DISPLAY_NAMES, localPart)
  );
  const preferredName = isUsableSenderDisplayName(cred.sendAsDisplayName, companyEmail)
    ? sanitizeSenderDisplayName(cred.sendAsDisplayName)
    : (isCompanyDeskMailbox
      ? deriveCompanyMailboxFallbackDisplayName(companyEmail)
      : (isUsableSenderDisplayName(cred.displayName, companyEmail)
        ? sanitizeSenderDisplayName(cred.displayName)
        : deriveCompanyMailboxFallbackDisplayName(companyEmail)));
  const rawScope = String(
    cred?.oauthScope
    || cred?.scope
    || (Array.isArray(cred?.grantedScopes) ? cred.grantedScopes.join(' ') : '')
    || ''
  ).trim();
  const sendAsConsentHint = Boolean(rawScope && !rawScope.includes('gmail.settings.basic'));
  return {
    companyEmail,
    displayName: sanitizeOpsText(preferredName || companyEmail, 80),
    mailboxScope: String(cred.mailboxScope || 'personal'),
    delegationMode: resolveDelegationMode(cred, actor),
    tokenHealthWarning: Boolean(cred.tokenHealth?.isTestingModeWarning),
    tokenHealthMessage: String(cred.tokenHealth?.warningMessage || ''),
    ...(sendAsConsentHint ? { sendAsConsentHint: true } : {})
  };
}

async function listAuthorizedMailboxes(env, saToken, actor, fetcher) {
  const listed = await fsListCollection(env, saToken, OPS_COLLECTIONS.MAIL_CREDENTIALS, { pageSize: 100 }, fetcher)
    .catch(() => ({ docs: [] }));
  const matched = [];
  for (const doc of (listed.docs || [])) {
    const cred = { companyEmail: doc.id, ...(doc.data || {}) };
    if (isMailboxAuthorizedForActor(cred, actor)) {
      matched.push(cred);
    }
  }
  return matched;
}

async function resolveActorPreferredSenderMailbox(env, saToken, actor, fetcher) {
  const fromActor = String(actor?.preferredSenderMailbox || '').trim().toLowerCase();
  if (fromActor && fromActor.endsWith(COMPANY_DOMAIN)) return fromActor;
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  if (!actorEmail) return '';
  const doc = await fsGetDoc(env, saToken, 'portal_admins', actorEmail, fetcher).catch(() => null);
  const fromDoc = String(doc?.data?.preferredSenderMailbox || '').trim().toLowerCase();
  return (fromDoc && fromDoc.endsWith(COMPANY_DOMAIN)) ? fromDoc : '';
}

function buildSenderMailboxesPreview(authorizedMailboxes, actor, preferred) {
  const summaries = (authorizedMailboxes || []).map((m) => toSafeMailboxSummary(m, actor));
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const pref = String(preferred || '').trim().toLowerCase();
  const selectedCompanyEmail = (
    (pref && summaries.find((m) => m.companyEmail === pref)?.companyEmail)
    || summaries.find((m) => m.mailboxScope === 'personal' && m.companyEmail === actorEmail)?.companyEmail
    || summaries[0]?.companyEmail
    || ''
  );
  const senderMailboxes = summaries.map((m) => ({
    ...m,
    isSelected: Boolean(selectedCompanyEmail && m.companyEmail === selectedCompanyEmail)
  }));
  return {
    preferredMailboxEmail: selectedCompanyEmail,
    senderMailboxes
  };
}

async function resolveSenderMailboxCredential(env, saToken, actor, requestedCompanyEmail, fetcher) {
  const target = String(requestedCompanyEmail || '').trim().toLowerCase();
  if (target) {
    const doc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.MAIL_CREDENTIALS, target, fetcher).catch(() => null);
    if (!doc?.data) return null;
    const cred = { companyEmail: doc.id, ...doc.data };
    return isMailboxAuthorizedForActor(cred, actor) ? cred : null;
  }
  const all = await listAuthorizedMailboxes(env, saToken, actor, fetcher);
  if (!all.length) return null;
  const preferred = await resolveActorPreferredSenderMailbox(env, saToken, actor, fetcher);
  if (preferred) {
    const matchedPreferred = all.find((c) => String(c.companyEmail || '').trim().toLowerCase() === preferred);
    if (matchedPreferred) return matchedPreferred;
  }
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const ownPersonal = all.find((c) => c.mailboxScope === 'personal' && String(c.companyEmail || '').trim().toLowerCase() === actorEmail);
  return ownPersonal || all[0];
}

async function loadOrderAndItems(env, saToken, orderCode, itemId, fetcher) {
  const cleanCode = cleanOpsDocId(orderCode, 40).toUpperCase();
  if (!cleanCode) return { order: null, items: [], targetItem: null };
  const orderDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, cleanCode, fetcher);
  if (!orderDoc?.data) return { order: null, items: [], targetItem: null };
  const order = { orderCode: cleanCode, ...orderDoc.data };

  const cleanItemId = cleanOpsDocId(itemId, 96);
  const itemIds = Array.isArray(order.itemIds)
    ? order.itemIds.map((id) => cleanOpsDocId(id, 96)).filter(Boolean)
    : [];
  if (cleanItemId && !itemIds.includes(cleanItemId)) {
    itemIds.push(cleanItemId);
  }

  const items = [];
  if (itemIds.length > 0) {
    const docNames = itemIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
    const snapMap = await fsBatchGetDocs(env, saToken, docNames, null, fetcher);
    for (const id of itemIds) {
      const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
      if (snap?.exists && snap.data) {
        items.push({ itemId: id, ...snap.data });
      }
    }
  } else if (cleanItemId) {
    const itemDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, cleanItemId, fetcher);
    if (itemDoc?.data) {
      items.push({ itemId: cleanItemId, ...itemDoc.data });
    }
  }

  const targetItem = cleanItemId
    ? items.find((it) => it.itemId === cleanItemId && (!it.orderCode || String(it.orderCode).toUpperCase() === cleanCode)) || null
    : (items[0] || null);

  return { order, items, targetItem };
}

function buildThreadDocId(orderCode, itemId) {
  return cleanOpsDocId(`${String(orderCode || '').toUpperCase()}_${String(itemId || '')}`, 128);
}

function buildOutboxId(orderCode, itemId, kind = 'send') {
  const rand = Math.random().toString(36).slice(2, 8);
  return cleanOpsDocId(`${Date.now()}_${kind}_${orderCode}_${itemId}_${rand}`, 128);
}

function getOAuthCallbackUrl(request, env) {
  const origin = String(env?.PUBLIC_ORIGIN || new URL(request.url).origin).replace(/\/$/, '');
  return `${origin}/api/ops-email?action=oauth_callback`;
}

function requireOAuthMasterKey(env) {
  const key = String(env?.OPS_OAUTH_MASTER_KEY || '').trim();
  if (!key) {
    throw Object.assign(new Error('MISSING_OPS_OAUTH_MASTER_KEY'), {
      code: 'MISSING_OPS_OAUTH_MASTER_KEY',
      status: 503
    });
  }
  return key;
}

async function handlePreviewBookingEmail({ env, saToken, actor, config, body, fetcher }) {
  const { order, targetItem } = await loadOrderAndItems(env, saToken, body.orderCode, body.itemId, fetcher);
  if (!order) return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404);
  const staffBranchByEmail = isBranchScopedManager(actor)
    && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  if (!canActorAccessOrder(actor, order, { staffBranchByEmail })) return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);
  if (!targetItem) return jsonResponse({ ok: false, error: 'ORDER_ITEM_NOT_FOUND' }, 404);

  const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
  const rawSupCode = cleanOpsDocId(targetItem.supplierCode || body.supplierCode || '', 40).toUpperCase();
  const [supplier, mailboxes, preferred] = await Promise.all([
    rawSupCode ? resolveCanonicalSupplier(env, saToken, rawSupCode, fetcher) : Promise.resolve(null),
    listAuthorizedMailboxes(env, saToken, actor, fetcher),
    resolveActorPreferredSenderMailbox(env, saToken, actor, fetcher)
  ]);
  const mailboxPreview = buildSenderMailboxesPreview(mailboxes, actor, preferred);

  const canonicalSupplierCode = supplier?.supplierCode || rawSupCode;
  const verifiedRec = evaluateVerifiedSupplierRecipient(supplier);

  const overrideTo = normalizeValidEmail(targetItem.bookingEmailOverride || '');
  const finalTo = overrideTo || (verifiedRec.verified ? verifiedRec.to : '');
  const overrideSupplierCc = extractSupplierCcEmails(targetItem.bookingCcOverride || targetItem.supplierCc || [], finalTo);
  const finalSupplierCc = overrideSupplierCc.length > 0
    ? overrideSupplierCc
    : (verifiedRec.verified ? verifiedRec.supplierCc : []);

  const extraBodyCc = extractSupplierCcEmails(body.cc || [], finalTo);
  const mergedSupplierCc = extractSupplierCcEmails([...finalSupplierCc, ...extraBodyCc], finalTo);

  const previewRoomLines = normalizeRoomLinesForPreview(
    Array.isArray(body.roomLines) ? body.roomLines : targetItem.roomLines
  );
  const previewChildAgesText = normalizeChildAgesText(
    body.childAgesText ?? body.childAges ?? targetItem.childAgesText ?? targetItem.childAges ?? ''
  );

  const previewChildAgesRaw = String(body.childAgesRaw ?? targetItem.childAgesRaw ?? '').trim().slice(0, 240);
  const previewChildAgesEntries = body.childAgesRaw !== undefined ? null : targetItem.childAgesEntries;
  const previewSupplierVouchers = Array.isArray(body.supplierVouchers)
    ? body.supplierVouchers
    : (Array.isArray(targetItem.supplierVouchers) ? targetItem.supplierVouchers : []);
  const previewVoucherEmailLine = buildSupplierVoucherEmailLine(previewSupplierVouchers);
  const builtBase = buildBookingEmailPayload({
    order: stripAccountingNote(order),
    item: stripAccountingNote({
      ...targetItem,
      roomLines: previewRoomLines,
      childAgesText: previewChildAgesText,
      supplierVouchers: previewSupplierVouchers,
      bookingEmailOverride: finalTo,
      verifiedSupplierEmail: verifiedRec.verified ? verifiedRec.to : ''
    }),
    urgent: body.urgent === true,
    customNote: stripAccountingNoteFromEmailText(body.customNote || '', order?.accountingNote),
    ccList: mergedSupplierCc
  });
  const emailPurpose = resolveSupplierEmailPurpose(body, order);
  const builtWithChildren = applyChildrenEmailLineToBody(builtBase.bodyText, {
    ...targetItem,
    childAgesText: previewChildAgesText,
    childAgesRaw: previewChildAgesRaw,
    childAgesEntries: previewChildAgesEntries
  });
  const builtRaw = {
    ...builtBase,
    subject: stripAccountingNoteFromEmailText(builtBase.subject, order?.accountingNote),
    bodyText: stripAccountingNoteFromEmailText(ensureSupplierVoucherLineInBody(builtWithChildren, {
      ...targetItem,
      supplierVouchers: previewSupplierVouchers
    }), order?.accountingNote)
  };
  const built = adaptBookingEmailForRoomInquiry(builtRaw, order, emailPurpose);
  const missingConfirmFields = validateBookingFieldsForConfirm(order, targetItem);
  const staffId = resolveActorStaffId(actor);
  const sigRec = staffId ? await loadStaffEmailSignatureRecord({ env, saToken, staffId, actor, fetcher }).catch(() => null) : null;

  let lastSenderRecipient = null;
  if (canonicalSupplierCode) {
    const histId = buildSenderHistoryDocId(dataEnv, actor.email, canonicalSupplierCode);
    const histDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SENDER_RECIPIENT_HISTORY, histId, fetcher).catch(() => null);
    if (histDoc?.data && normalizeValidEmail(histDoc.data.to)) {
      const hTo = normalizeValidEmail(histDoc.data.to);
      lastSenderRecipient = {
        to: hTo,
        supplierCc: extractSupplierCcEmails(histDoc.data.supplierCc || [], hTo),
        lastSentAt: histDoc.data.lastSentAt || histDoc.data.updatedAt || '',
        lastOrderCode: histDoc.data.lastOrderCode || '',
        mode: histDoc.data.mode || '',
        dataEnv,
        salesEmail: actor.email,
        supplierCode: canonicalSupplierCode,
        historyDocId: histId
      };
    }
  }

  return jsonResponse({
    ok: true,
    orderCode: order.orderCode,
    itemId: targetItem.itemId,
    supplierCode: canonicalSupplierCode,
    dataEnv,
    to: finalTo,
    cc: enforceMandatoryCc(mergedSupplierCc),
    supplierCc: mergedSupplierCc,
    mandatoryCc: [...OPS_DEFAULT_CC],
    supplierEmailVerified: verifiedRec.verified,
    emailVerifiedStatus: verifiedRec.status,
    verifiedRecipient: {
      verified: verifiedRec.verified,
      to: verifiedRec.to,
      supplierCc: verifiedRec.supplierCc,
      status: verifiedRec.status
    },
    lastSenderRecipient,
    hasLastSenderRecipient: Boolean(lastSenderRecipient),
    childAgesText: previewChildAgesText,
    roomLines: previewRoomLines,
    subject: built.subject,
    bodyText: built.bodyText,
    voucherEmailLine: previewVoucherEmailLine,
    emailPurpose,
    missingConfirmFields,
    hasSalesSignature: Boolean(sigRec?.signature?.enabled && sigRec?.signature?.html),
    salesSignatureHtml: sigRec?.signature?.enabled ? sigRec.signature.html : '',
    salesSignatureImages: sigRec?.signature?.enabled ? (sigRec.signature.images || []) : [],
    tetHeaderIncluded: true,
    templateApproved: built.templateApproved,
    guestRepName: built.guestRepName,
    preferredMailboxEmail: mailboxPreview.preferredMailboxEmail,
    senderMailboxes: mailboxPreview.senderMailboxes,
    gmailSendMode: config.gmailSendMode
  });
}

async function handleGetLastSenderRecipient({ env, saToken, actor, config, body, fetcher }) {
  const rawCode = cleanOpsDocId(body.supplierCode || '', 40).toUpperCase();
  if (!rawCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED', message: 'Cần truyền mã nhà cung cấp để tra lịch sử email lần trước.' }, 400);
  }
  const dataEnv = config.activeDataEnv === 'live' && body.dataEnv === 'live' ? 'live' : 'pilot';
  const supplier = await resolveCanonicalSupplier(env, saToken, rawCode, fetcher);
  const canonicalCode = supplier?.supplierCode || rawCode;
  const historyDocId = buildSenderHistoryDocId(dataEnv, actor.email, canonicalCode);
  const histDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SENDER_RECIPIENT_HISTORY, historyDocId, fetcher).catch(() => null);
  const recTo = normalizeValidEmail(histDoc?.data?.to || '');

  return jsonResponse({
    ok: true,
    found: Boolean(recTo),
    dataEnv,
    salesEmail: actor.email,
    supplierCode: canonicalCode,
    historyDocId,
    recipient: recTo
      ? {
          to: recTo,
          supplierCc: extractSupplierCcEmails(histDoc.data.supplierCc || [], recTo),
          mandatoryCc: [...OPS_DEFAULT_CC],
          lastSentAt: histDoc.data.lastSentAt || histDoc.data.updatedAt || '',
          lastOrderCode: histDoc.data.lastOrderCode || '',
          mode: histDoc.data.mode || ''
        }
      : null
  });
}

const CONNECTABLE_INTERNAL_ROLES = new Set([
  'super_admin', 'admin', 'it', 'founder', 'director', 'agm', 'manager', 'ops_manager', 'team_lead',
  'sales', 'ops', 'operator', 'ops_operator', 'product', 'ops_product', 'accountant', 'ops_accountant'
]);

function canActorConnectMailbox(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isPersonaReadOnly === true || actor.isPilotPersonaReadOnly === true) return false;
  if (isCtvOrPilotCtvActor(actor)) return false;
  const explicitlyRevokedEmailSend = actor.permissions?.ops_email_send === false
    && actor.isSuperAdmin !== true
    && actor.canSendSupplierEmail !== true
    && actor.canUseAiGmail !== true
    && actor.permissions?.ai_email_connect !== true;
  if (explicitlyRevokedEmailSend) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isSuperAdmin
    || actor.isManager
    || actor.isOperator
    || actor.canCreateEditOrder === true
    || actor.canSendSupplierEmail === true
    || actor.canUseAiGmail === true
    || actor.permissions?.ai_email_connect === true
    || actor.permissions?.ops_email_send === true
    || CONNECTABLE_INTERNAL_ROLES.has(role)
    || String(actor.email || '').trim().toLowerCase().endsWith(COMPANY_DOMAIN)
  );
}

function resolveGmailOauthAudienceState({ env, config, rawSysCfg, connected = false, isTestingModeWarning = false }) {
  const cfgAudience = String(rawSysCfg?.gmailOauthAudience || config?.gmailOauthAudience || '').trim().toLowerCase();
  const envAudience = String(env?.GOOGLE_OAUTH_AUDIENCE || '').trim().toLowerCase();
  const explicitAudience = cfgAudience || envAudience || '';
  const isExplicitInternal = explicitAudience === 'internal';
  const isExplicitExternal = explicitAudience === 'external' || explicitAudience === 'testing' || explicitAudience === 'external_testing';
  const workspaceInternalConfigured = Boolean(
    !isTestingModeWarning
    && (isExplicitInternal || (!isExplicitExternal && connected))
  );
  const gmailOauthAudience = isTestingModeWarning || isExplicitExternal
    ? 'external_testing'
    : (workspaceInternalConfigured ? 'internal' : 'unknown');
  return {
    explicitAudience,
    gmailOauthAudience,
    workspaceInternalConfigured,
    isExplicitExternal
  };
}

function buildEmailReadiness({ env, config, rawSysCfg, connected, connectedMailboxCount, gmailSendMode, isTestingModeWarning = false }) {
  const hasMasterKey = Boolean(String(env?.OPS_OAUTH_MASTER_KEY || '').trim());
  const hasOauthClient = Boolean(
    String(env?.GOOGLE_OAUTH_CLIENT_ID || '').trim()
    && String(env?.GOOGLE_OAUTH_CLIENT_SECRET || '').trim()
  );
  const {
    gmailOauthAudience,
    workspaceInternalConfigured,
    isExplicitExternal
  } = resolveGmailOauthAudienceState({ env, config, rawSysCfg, connected, isTestingModeWarning });
  const safeMode = String(gmailSendMode || 'preview_only');

  const workspaceAudienceDetail = workspaceInternalConfigured
    ? 'Đã cấu hình OAuth Client trong Google Workspace timestravel.vn ở chế độ Internal (0đ, vĩnh viễn không hết hạn 7 ngày)'
    : ((isTestingModeWarning || isExplicitExternal)
      ? 'Hiện ứng dụng đang ở chế độ External – Testing (hết hạn sau 7 ngày, bấm gia hạn 1 chạm) — Quản trị viên nên chuyển OAuth Client sang Google Workspace timestravel.vn chế độ Internal (0đ, vĩnh viễn)'
      : 'Chưa xác nhận chế độ Google Workspace Internal (nếu chạy External – Testing sẽ tự hết hạn sau 7 ngày) — Quản trị viên xác nhận OAuth Client Internal trong Google Workspace timestravel.vn để dùng vĩnh viễn 0đ');

  const steps = [
    {
      id: 'OAUTH_MASTER_KEY',
      label: 'Khóa mã hóa AES-256-GCM (OPS_OAUTH_MASTER_KEY)',
      status: hasMasterKey ? 'PASS' : 'BLOCKED',
      detail: hasMasterKey
        ? 'Đã nạp khóa mã hóa OPS_OAUTH_MASTER_KEY trên Cloudflare Pages'
        : 'Thiếu OPS_OAUTH_MASTER_KEY trên Cloudflare Pages để mã hóa token OAuth'
    },
    {
      id: 'OAUTH_CLIENT_CONFIG',
      label: 'Thông số Google OAuth Client',
      status: hasOauthClient ? 'PASS' : 'BLOCKED',
      detail: hasOauthClient
        ? 'Đã nạp đủ GOOGLE_OAUTH_CLIENT_ID và GOOGLE_OAUTH_CLIENT_SECRET'
        : 'Thiếu GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET trên Cloudflare Pages'
    },
    {
      id: 'WORKSPACE_INTERNAL_AUDIENCE',
      label: 'Chế độ Google Workspace Internal (0đ, vĩnh viễn)',
      status: workspaceInternalConfigured ? 'PASS' : 'PENDING',
      detail: workspaceAudienceDetail
    },
    {
      id: 'STAFF_MAILBOX_CONNECTED',
      label: 'Hộp thư nhân viên @timestravel.vn đã kết nối',
      status: connected ? 'PASS' : 'PENDING',
      detail: connected
        ? `Đã kết nối ${connectedMailboxCount} hộp thư công ty ${COMPANY_DOMAIN}`
        : 'Nhân viên @timestravel.vn chưa bấm kết nối hộp thư'
    },
    {
      id: 'GMAIL_LIVE_SEND_MODE',
      label: 'Chế độ gửi email thật (Live)',
      status: safeMode === 'live' ? 'PASS' : 'PENDING',
      detail: safeMode === 'live'
        ? 'Đã bật gửi email thật trực tiếp qua Gmail API (gmailSendMode = live)'
        : `Đang tắt gửi thật (gmailSendMode = ${safeMode})`
    }
  ];

  const firstPending = steps.find((s) => s.status !== 'PASS');
  const blockedAtStep = firstPending ? firstPending.id : 'NONE_READY';

  const nextActionMap = {
    OAUTH_MASTER_KEY: 'Quản trị viên nạp biến bí mật OPS_OAUTH_MASTER_KEY (AES-256-GCM) lên Cloudflare Pages Secrets.',
    OAUTH_CLIENT_CONFIG: 'Quản trị viên nạp GOOGLE_OAUTH_CLIENT_ID và GOOGLE_OAUTH_CLIENT_SECRET lên Cloudflare Pages Secrets.',
    WORKSPACE_INTERNAL_AUDIENCE: 'Quản trị viên xác nhận OAuth Client trong tổ chức Google Workspace timestravel.vn ở chế độ Internal (0đ, vĩnh viễn) và đặt gmailOauthAudience/GOOGLE_OAUTH_AUDIENCE = internal.',
    STAFF_MAILBOX_CONNECTED: 'Nhân viên bấm "Kết nối Gmail công ty ngay (1 chạm)" và đăng nhập đúng tài khoản @timestravel.vn.',
    GMAIL_LIVE_SEND_MODE: 'Sau khi nghiệm thu xong trên Pilot, Quản trị viên bật activeDataEnv = live và gmailSendMode = live để gửi email thật.',
    NONE_READY: 'Cổng Gmail Internal @timestravel.vn đã hoàn tất nghiệm thu và sẵn sàng gửi email thật vĩnh viễn.'
  };

  return {
    hasMasterKey,
    hasOauthClient,
    gmailSendMode: safeMode,
    requiredDomain: COMPANY_DOMAIN,
    gmailOauthAudience,
    workspaceInternalConfigured,
    isTestingModeWarning: Boolean(isTestingModeWarning),
    connectedMailboxCount: Math.max(0, Number(connectedMailboxCount) || 0),
    steps,
    blockedAtStep,
    nextActionVi: nextActionMap[blockedAtStep] || nextActionMap.GMAIL_LIVE_SEND_MODE
  };
}

async function handleSetPreferredMailbox({ env, saToken, actor, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (isCtvOrPilotCtvActor(actor)) {
    return jsonResponse({
      ok: false,
      error: 'FORBIDDEN',
      message: 'Tài khoản CTV không có quyền chọn hộp thư gửi công ty.'
    }, 403, corsHeaders);
  }

  const companyEmail = String(body.companyEmail || body.senderCompanyEmail || '').trim().toLowerCase();
  if (!companyEmail || !companyEmail.endsWith(COMPANY_DOMAIN)) {
    return jsonResponse({
      ok: false,
      error: 'INVALID_COMPANY_MAILBOX',
      message: 'Chỉ cho phép chọn hộp thư công ty @timestravel.vn.'
    }, 400, corsHeaders);
  }

  const doc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.MAIL_CREDENTIALS, companyEmail, fetcher).catch(() => null);
  const cred = doc?.data ? { companyEmail: doc.id, ...doc.data } : null;
  if (!cred || !isMailboxAuthorizedForActor(cred, actor)) {
    return jsonResponse({
      ok: false,
      error: 'MAILBOX_NOT_AUTHORIZED',
      message: 'Bạn chưa được cấp quyền sử dụng hộp thư này.'
    }, 403, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  if (actorEmail) {
    await fsPatchDoc(
      env,
      saToken,
      'portal_admins',
      actorEmail,
      {
        preferredSenderMailbox: companyEmail,
        preferredSenderMailboxUpdatedAt: nowIso
      },
      ['preferredSenderMailbox', 'preferredSenderMailboxUpdatedAt'],
      fetcher
    );
  }

  return jsonResponse({
    ok: true,
    preferredMailboxEmail: companyEmail,
    primaryMailbox: {
      ...toSafeMailboxSummary(cred, actor),
      isSelected: true
    },
    message: `Đã chọn hộp thư gửi mặc định: ${companyEmail}`
  }, 200, corsHeaders);
}

async function handleGetMailConnectionStatus({ env, saToken, actor, config, fetcher, corsHeaders }) {
  const [authorizedMailboxes, rawSysCfgDoc, preferred] = await Promise.all([
    listAuthorizedMailboxes(env, saToken, actor, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null),
    resolveActorPreferredSenderMailbox(env, saToken, actor, fetcher)
  ]);
  const rawSysCfg = rawSysCfgDoc?.data && typeof rawSysCfgDoc.data === 'object' ? rawSysCfgDoc.data : {};
  const rawMailboxes = authorizedMailboxes.map((cred) => ({
    ...toSafeMailboxSummary(cred, actor),
    connectedAt: String(cred.connectedAt || ''),
    updatedAt: String(cred.updatedAt || '')
  }));
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const selectedCompanyEmail = (
    (preferred && rawMailboxes.find((m) => m.companyEmail === preferred)?.companyEmail)
    || rawMailboxes.find((m) => m.mailboxScope === 'personal' && m.companyEmail === actorEmail)?.companyEmail
    || rawMailboxes[0]?.companyEmail
    || ''
  );
  const mailboxes = rawMailboxes.map((m) => ({
    ...m,
    isSelected: Boolean(selectedCompanyEmail && m.companyEmail === selectedCompanyEmail)
  }));
  const primaryMailbox = mailboxes.find((m) => m.isSelected) || null;
  const connected = mailboxes.length > 0;
  const oauthConfigured = Boolean(
    String(env?.GOOGLE_OAUTH_CLIENT_ID || '').trim()
    && String(env?.GOOGLE_OAUTH_CLIENT_SECRET || '').trim()
    && String(env?.OPS_OAUTH_MASTER_KEY || '').trim()
  );
  const warningMailbox = mailboxes.find((m) => m.tokenHealthWarning === true) || null;
  const isTestingModeWarning = Boolean(primaryMailbox?.tokenHealthWarning || warningMailbox?.tokenHealthWarning);
  const warningMessage = isTestingModeWarning
    ? String(
      primaryMailbox?.tokenHealthMessage
      || warningMailbox?.tokenHealthMessage
      || 'Ứng dụng Google OAuth đang ở chế độ Testing — kết nối Gmail có thể tự hết hạn sau 7 ngày. Hãy bấm "Gia hạn kết nối Gmail ngay" hoặc chuyển sang Google Workspace Internal để dùng vĩnh viễn 0đ phí.'
    )
    : '';
  const canConnect = canActorConnectMailbox(actor);
  const gmailSendMode = String(config?.gmailSendMode || 'preview_only');
  const canSendEmailNow = Boolean(connected && gmailSendMode === 'live');
  const audienceState = resolveGmailOauthAudienceState({
    env,
    config,
    rawSysCfg,
    connected,
    isTestingModeWarning
  });
  const basePayload = {
    ok: true,
    connected,
    mailboxes,
    primaryMailbox,
    preferredMailboxEmail: primaryMailbox?.companyEmail || '',
    requiredDomain: COMPANY_DOMAIN,
    canConnect,
    canSendEmailNow,
    tokenHealth: {
      isTestingModeWarning,
      warningMessage,
      workspaceInternalConfigured: audienceState.workspaceInternalConfigured,
      gmailOauthAudience: audienceState.gmailOauthAudience,
      permanentModeRecommended: PERMANENT_GMAIL_MODE_RECOMMENDED
    }
  };

  if (actor?.canViewTechnicalAdmin === true) {
    const emailReadiness = buildEmailReadiness({
      env,
      config,
      rawSysCfg,
      connected,
      connectedMailboxCount: mailboxes.length,
      gmailSendMode,
      isTestingModeWarning
    });
    return jsonResponse({
      ...basePayload,
      oauthConfigured,
      gmailSendMode,
      emailReadiness
    }, 200, corsHeaders);
  }

  return jsonResponse(basePayload, 200, corsHeaders);
}

async function handleSimulatePilotSend({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (config.activeDataEnv === 'live') {
    return jsonResponse({
      ok: false,
      error: 'PILOT_ONLY_SIMULATION',
      message: 'Chế độ mô phỏng gửi email chỉ được phép chạy trên môi trường Pilot.'
    }, 403);
  }

  let order = null;
  let items = [];
  let targetItem = null;
  if (body.orderCode) {
    const loaded = await loadOrderAndItems(env, saToken, body.orderCode, body.itemId, fetcher);
    order = loaded.order;
    items = Array.isArray(loaded.items) ? loaded.items : [];
    targetItem = loaded.targetItem;
    if (!order) return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404);
    const simStaffBranchByEmail = isBranchScopedManager(actor)
      && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
      ? await loadStaffBranchByEmail(env, saToken, fetcher)
      : null;
    if (!canActorAccessOrder(actor, order, { staffBranchByEmail: simStaffBranchByEmail })) return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);
    if (order.dataEnv && order.dataEnv !== 'pilot') {
      return jsonResponse({ ok: false, error: 'PILOT_ONLY_SIMULATION', message: 'Không được mô phỏng trên đơn Live.' }, 403);
    }
    if (body.itemId && !targetItem) {
      return jsonResponse({ ok: false, error: 'ORDER_ITEM_NOT_FOUND' }, 404);
    }
    enforceOrderNotLocked(order);
  }

  const outcome = String(body.outcome || 'error').trim().toLowerCase();
  const isSuccess = outcome === 'success';
  const rawSupCode = cleanOpsDocId(targetItem?.supplierCode || body.supplierCode || '', 40).toUpperCase();
  const supplier = rawSupCode ? await resolveCanonicalSupplier(env, saToken, rawSupCode, fetcher) : null;
  const canonicalCode = supplier?.supplierCode || rawSupCode;

  const toEmail = normalizeValidEmail(body.to || '');
  if (isSuccess && !toEmail) {
    return jsonResponse({
      ok: false,
      error: 'MISSING_RECIPIENT_EMAIL',
      message: 'Cần nhập email người nhận (To) hợp lệ để mô phỏng gửi thành công.'
    }, 400);
  }

  const supplierCc = extractSupplierCcEmails(body.supplierCc ?? body.cc ?? [], toEmail);
  const mergedCc = enforceMandatoryCc(supplierCc);
  const subject = sanitizeOpsText(normalizeUrgentSubject(body.subject || '[PILOT SIMULATION]', typeof body.urgent === 'boolean' ? body.urgent : undefined), 500);
  const bodyText = String(body.bodyText || '');
  const nowIso = new Date().toISOString();
  const outboxId = buildOutboxId(order?.orderCode || canonicalCode || 'PILOT', targetItem?.itemId || 'sim', isSuccess ? 'sim_ok' : 'sim_err');
  const historyDocId = canonicalCode ? buildSenderHistoryDocId('pilot', actor.email, canonicalCode) : '';

  let updatedItem = null;
  let nextOrderStatus = order?.status || '';

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
      outboxId,
      dataEnv: 'pilot',
      kind: 'pilot_simulation',
      orderCode: order?.orderCode || '',
      itemId: targetItem?.itemId || '',
      supplierCode: canonicalCode,
      to: toEmail,
      cc: mergedCc,
      supplierCc,
      subject,
      bodyText,
      sendMode: 'pilot_simulation',
      sendStatus: isSuccess ? 'pilot_simulated_sent' : 'pilot_simulated_error',
      actualActorLoginEmail: actor.email,
      createdAt: nowIso,
      updatedAt: nowIso
    });

    // T21-M14: Atomically transition item to waiting_supplier + sync order & sharded index so Dashboard updates immediately (0 real Gmail sent)
    if (isSuccess && order && targetItem) {
      updatedItem = {
        ...targetItem,
        itemStatus: OPS_ITEM_STATUSES.WAITING_SUPPLIER,
        emailSentAt: nowIso,
        emailSentMode: 'pilot_sim',
        lastSentAt: nowIso,
        lastSentBy: actor.email,
        lastDeliveryMode: 'PILOT_SIMULATED',
        lastSendError: '',
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, targetItem.itemId, updatedItem);
      const hasTarget = items.some((it) => it.itemId === targetItem.itemId);
      const nextItems = hasTarget
        ? items.map((it) => (it.itemId === targetItem.itemId ? updatedItem : it))
        : [...items, updatedItem];
      nextOrderStatus = deriveOrderStatusFromItems(order, nextItems);
      await syncOrderAndIndexInTx(tx, env, { ...order, status: nextOrderStatus, updatedAt: nowIso });
    }

    // ONLY persist sender recipient history when outcome === 'success' AND supplierCode exists.
    // NEVER overwrite shared ops_suppliers directory!
    if (isSuccess && canonicalCode && historyDocId) {
      tx.set(OPS_COLLECTIONS.SENDER_RECIPIENT_HISTORY, historyDocId, {
        historyDocId,
        dataEnv: 'pilot',
        salesEmail: actor.email,
        salesName: actor.name || '',
        supplierCode: canonicalCode,
        to: toEmail,
        supplierCc,
        lastOrderCode: order?.orderCode || '',
        lastItemId: targetItem?.itemId || '',
        mode: 'pilot_simulation',
        lastSentAt: nowIso,
        updatedAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: isSuccess ? 'email_pilot_simulated_success' : 'email_pilot_simulated_error',
      entityType: 'order_item',
      entityId: targetItem?.itemId || canonicalCode || outboxId,
      dataEnv: 'pilot',
      detail: {
        orderCode: order?.orderCode || '',
        supplierCode: canonicalCode,
        outcome: isSuccess ? 'success' : 'error',
        savedHistory: Boolean(isSuccess && canonicalCode),
        itemStatus: updatedItem?.itemStatus || targetItem?.itemStatus || '',
        orderStatus: nextOrderStatus,
        to: toEmail,
        supplierCc
      }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    simulated: true,
    sent: false,
    outcome: isSuccess ? 'success' : 'error',
    savedHistory: Boolean(isSuccess && canonicalCode),
    historyDocId: isSuccess ? historyDocId : '',
    dataEnv: 'pilot',
    mode: 'pilot_simulation',
    orderCode: order?.orderCode || '',
    itemId: targetItem?.itemId || '',
    itemStatus: updatedItem?.itemStatus || targetItem?.itemStatus || '',
    orderStatus: nextOrderStatus,
    emailSentAt: updatedItem?.emailSentAt || '',
    emailSentMode: updatedItem?.emailSentMode || '',
    supplierCode: canonicalCode,
    to: toEmail,
    supplierCc,
    cc: mergedCc,
    mandatoryCc: [...OPS_DEFAULT_CC],
    outboxId,
    message: isSuccess
      ? 'Mô phỏng gửi thành công (Pilot, 0 gửi Gmail thật). Trạng thái đơn đã chuyển sang Chờ NCC và đã lưu lịch sử người nhận riêng cho nút "Dùng email lần trước".'
      : 'Mô phỏng gửi lỗi (Pilot, 0 gửi Gmail thật). Hệ thống KHÔNG lưu lịch sử người nhận cho lần gửi lỗi này.'
  });
}

async function getRefreshedMailboxAccessToken(env, saToken, cred, fetcher) {
  if (!cred?.encryptedTokens) {
    throw Object.assign(new Error('MAILBOX_TOKEN_MISSING'), {
      code: 'MAILBOX_TOKEN_MISSING',
      status: 503
    });
  }
  const { payload: tokenData, usedPrevKey } = await decryptSecretPayloadWithMeta(cred.encryptedTokens, env);
  const refreshToken = String(tokenData?.refreshToken || tokenData?.refresh_token || '').trim();
  const refreshed = await refreshGmailAccessToken(env, refreshToken, fetcher);

  // Lazy key rotation re-encryption when decrypted with OPS_OAUTH_MASTER_KEY_PREV
  if (usedPrevKey && cred.companyEmail) {
    const reEncrypted = await encryptSecretPayload(
      {
        ...tokenData,
        accessToken: refreshed.accessToken,
        expiresAt: refreshed.expiresAt
      },
      env
    ).catch(() => null);
    if (reEncrypted) {
      await fsPatchDoc(
        env,
        saToken,
        OPS_COLLECTIONS.MAIL_CREDENTIALS,
        cred.companyEmail,
        {
          encryptedTokens: reEncrypted,
          tokenHealth: refreshed.tokenHealth,
          updatedAt: new Date().toISOString()
        },
        ['encryptedTokens', 'tokenHealth', 'updatedAt'],
        fetcher
      ).catch(() => null);
    }
  }
  return {
    ...refreshed,
    storedScope: String(refreshed.scope || tokenData?.scope || cred?.oauthScope || cred?.scope || '').trim()
  };
}

async function completePilotSimulatedBookingSend({
  env,
  saToken,
  actor,
  order,
  items,
  targetItem,
  toEmail,
  forcedCc,
  subject,
  bodyText,
  attachments = [],
  outboxId,
  nowIso,
  requestedSenderCompanyEmail,
  fetcher,
  corsHeaders
}) {
  const optCred = await resolveSenderMailboxCredential(env, saToken, actor, requestedSenderCompanyEmail, fetcher).catch(() => null);
  const senderCompanyEmail = optCred?.companyEmail
    || sanitizeOpsText(requestedSenderCompanyEmail || '', 120).toLowerCase()
    || actor.email;
  const delegationMode = optCred ? resolveDelegationMode(optCred, actor) : 'pilot_simulated';
  const threadDocId = buildThreadDocId(order.orderCode, targetItem.itemId);
  const existingThreadDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, fetcher).catch(() => null);
  const prevMessages = Array.isArray(existingThreadDoc?.data?.messages) ? existingThreadDoc.data.messages : [];
  const simThreadId = existingThreadDoc?.data?.gmailThreadId || `pilot_thr_${threadDocId}`;
  const simMessageId = `pilot_msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const salesEmail = normalizeValidEmail(order?.salesEmail || order?.createdByEmail || actor.email || '');
  const attachmentNames = Array.isArray(attachments) ? attachments.map((a) => a.filename).filter(Boolean) : [];
  const lastRfcMessageId = existingThreadDoc?.data?.lastRfcMessageId || `<${simMessageId}@pilot.timestravel.vn>`;
  const references = existingThreadDoc?.data?.references || lastRfcMessageId;

  const safeBodyText = ensureSupplierVoucherLineInBody(bodyText, targetItem);
  const targetVouchers = Array.isArray(targetItem.supplierVouchers) && targetItem.supplierVouchers.length > 0
    ? targetItem.supplierVouchers
    : (Array.isArray(targetItem.attachedSupplierVouchers) && targetItem.attachedSupplierVouchers.length > 0
      ? targetItem.attachedSupplierVouchers
      : (Array.isArray(targetItem.supplierVoucherKeys) ? targetItem.supplierVoucherKeys : []));

  const nextMessageEntry = {
    direction: 'outbound',
    kind: 'booking',
    deliveryMode: 'PILOT_SIMULATED',
    simulated: true,
    gmailMessageId: simMessageId,
    gmailThreadId: simThreadId,
    from: senderCompanyEmail,
    to: toEmail,
    cc: forcedCc,
    subject,
    bodyText: safeBodyText,
    attachmentCount: attachmentNames.length,
    attachmentNames,
    actualActorLoginEmail: actor.email,
    senderCompanyEmail,
    sentAt: nowIso
  };

  const updatedItem = {
    ...targetItem,
    itemStatus: OPS_ITEM_STATUSES.WAITING_SUPPLIER,
    ...(Array.isArray(targetItem.supplierVouchers) && targetItem.supplierVouchers.length > 0
      ? {
          supplierVouchers: targetItem.supplierVouchers.map((v) => ({
            ...v,
            status: 'ISSUED'
          }))
        }
      : {}),
    emailThreadDocId: threadDocId,
    gmailThreadId: simThreadId,
    lastSentAt: nowIso,
    lastSentBy: actor.email,
    lastSenderMailbox: senderCompanyEmail,
    lastDeliveryMode: 'PILOT_SIMULATED',
    lastSendError: '',
    updatedAt: nowIso
  };

  let issuedVoucherKeys = [];
  await runFirestoreTransaction(env, saToken, async (tx) => {
    if (targetVouchers.length > 0) {
      const issuedRes = await issueSupplierVouchersOnSendInTx(tx, env, {
        orderCode: order.orderCode,
        itemId: targetItem.itemId,
        vouchers: targetVouchers,
        actor,
        nowIso
      });
      issuedVoucherKeys = issuedRes.issuedVoucherKeys || [];
    }

    tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
      outboxId,
      dataEnv: 'pilot',
      kind: 'booking',
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      serviceItemId: targetItem.itemId,
      salesEmail,
      to: toEmail,
      cc: forcedCc,
      subject,
      bodyText: safeBodyText,
      attachmentCount: attachmentNames.length,
      attachmentNames,
      sendMode: 'pilot_simulated',
      deliveryMode: 'PILOT_SIMULATED',
      simulated: true,
      sendStatus: 'pilot_simulated_sent',
      gmailMessageId: simMessageId,
      gmailThreadId: simThreadId,
      actualActorLoginEmail: actor.email,
      senderCompanyEmail,
      delegationMode,
      createdAt: nowIso,
      updatedAt: nowIso
    });

    tx.set(OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, {
      threadDocId,
      dataEnv: 'pilot',
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      serviceItemId: targetItem.itemId,
      salesEmail,
      supplierCode: cleanOpsDocId(targetItem.supplierCode || '', 40).toUpperCase(),
      supplierName: sanitizeOpsText(targetItem.supplierName || targetItem.title || '', 160),
      guestRepName: sanitizeOpsText(order.guestRepName || '', 120),
      checkIn: String(targetItem.checkIn || order.checkIn || '').slice(0, 10),
      checkOut: String(targetItem.checkOut || order.checkOut || '').slice(0, 10),
      roomName: sanitizeOpsText(targetItem.roomName || targetItem.roomLines?.[0]?.roomName || '', 120),
      gmailThreadId: simThreadId,
      lastGmailMessageId: simMessageId,
      lastRfcMessageId,
      references,
      subject,
      to: toEmail,
      cc: forcedCc,
      senderCompanyEmail,
      actualActorLoginEmail: actor.email,
      delegationMode,
      deliveryMode: 'PILOT_SIMULATED',
      simulated: true,
      messages: [...prevMessages, nextMessageEntry].slice(-40),
      messageCount: prevMessages.length + 1,
      lastOutboundAt: nowIso,
      createdAt: existingThreadDoc?.data?.createdAt || nowIso,
      updatedAt: nowIso
    });

    tx.set(OPS_COLLECTIONS.ORDER_ITEMS, targetItem.itemId, updatedItem);

    const nextItems = items.map((it) => (it.itemId === targetItem.itemId ? updatedItem : it));
    const nextOrderStatus = deriveOrderStatusFromItems(order, nextItems);
    await syncOrderAndIndexInTx(tx, env, { ...order, status: nextOrderStatus });

    const sentSupCode = cleanOpsDocId(targetItem.supplierCode || '', 40).toUpperCase();
    if (sentSupCode && toEmail) {
      const historyDocId = buildSenderHistoryDocId('pilot', actor.email, sentSupCode);
      const sentSupplierCc = extractSupplierCcEmails(forcedCc || [], toEmail);
      tx.set(OPS_COLLECTIONS.SENDER_RECIPIENT_HISTORY, historyDocId, {
        historyDocId,
        dataEnv: 'pilot',
        salesEmail: actor.email,
        salesName: actor.name || '',
        supplierCode: sentSupCode,
        to: toEmail,
        supplierCc: sentSupplierCc,
        lastOrderCode: order.orderCode,
        lastItemId: targetItem.itemId,
        mode: 'pilot_simulated',
        lastSentAt: nowIso,
        updatedAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'email_sent_pilot_simulated',
      entityType: 'order_item',
      entityId: targetItem.itemId,
      dataEnv: 'pilot',
      detail: {
        orderCode: order.orderCode,
        outboxId,
        threadDocId,
        threadId: simThreadId,
        deliveryMode: 'PILOT_SIMULATED',
        to: toEmail,
        cc: forcedCc,
        attachmentCount: attachmentNames.length,
        actualActorLoginEmail: actor.email,
        senderCompanyEmail
      }
    });
  }, { fetcher });

  await writeGasWatchIndexBestEffort(env, saToken, fetcher, {
    dataEnv: 'pilot',
    threadDocId,
    orderCode: order.orderCode,
    itemId: targetItem.itemId,
    serviceItemId: targetItem.itemId,
    salesEmail,
    supplierName: sanitizeOpsText(targetItem.supplierName || targetItem.title || '', 160),
    guestRepName: sanitizeOpsText(order.guestRepName || '', 120),
    checkIn: String(targetItem.checkIn || order.checkIn || '').slice(0, 10),
    checkOut: String(targetItem.checkOut || order.checkOut || '').slice(0, 10),
    roomName: sanitizeOpsText(targetItem.roomName || targetItem.roomLines?.[0]?.roomName || '', 120),
    gmailThreadId: simThreadId,
    lastRfcMessageId,
    references,
    senderCompanyEmail,
    supplierCode: cleanOpsDocId(targetItem.supplierCode || '', 40).toUpperCase(),
    simulated: true,
    nowIso
  });

  return jsonResponse({
    ok: true,
    sent: true,
    simulated: true,
    deliveryMode: 'PILOT_SIMULATED',
    mode: 'pilot_simulated',
    sendStatus: 'pilot_simulated_sent',
    outboxId,
    threadDocId,
    threadId: simThreadId,
    gmailThreadId: simThreadId,
    gmailMessageId: simMessageId,
    orderCode: order.orderCode,
    itemId: targetItem.itemId,
    serviceItemId: targetItem.itemId,
    itemStatus: OPS_ITEM_STATUSES.WAITING_SUPPLIER,
    item: updatedItem,
    to: toEmail,
    cc: forcedCc,
    subject,
    bodyText: safeBodyText,
    attachmentCount: attachmentNames.length,
    attachmentNames,
    issuedVoucherKeys,
    senderCompanyEmail,
    actualActorLoginEmail: actor.email,
    salesEmail,
    delegationMode,
    message: 'Đã ghi nhận gửi email trên môi trường Pilot (PILOT_SIMULATED, không gửi thư thật ra Gmail ngoài).'
  }, 200, corsHeaders);
}

async function handleSendItemEmail({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const { order, items, targetItem } = await loadOrderAndItems(env, saToken, body.orderCode, body.itemId, fetcher);
  if (!order) return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404);
  const sendStaffBranchByEmail = isBranchScopedManager(actor)
    && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  if (!canActorAccessOrder(actor, order, { staffBranchByEmail: sendStaffBranchByEmail })) return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);
  if (!targetItem) return jsonResponse({ ok: false, error: 'ORDER_ITEM_NOT_FOUND' }, 404);

  enforceOrderNotLocked(order);

  // Fail-Closed Go-Live Kill Switch ALWAYS runs before payload validation on Live sends
  if (order.dataEnv === 'live' && config.gmailSendMode !== 'preview_only') {
    const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
    if (ksBlocked) return ksBlocked;
  }

  const emailPurpose = resolveSupplierEmailPurpose(body, order);
  if (emailPurpose === 'confirm_booking') {
    const missingFields = validateBookingFieldsForConfirm(order, targetItem);
    if (missingFields.length > 0) {
      return jsonResponse(
        {
          ok: false,
          error: 'MISSING_REQUIRED_BOOKING_INFO',
          emailPurpose: 'confirm_booking',
          missingFields,
          message: `Thiếu thông tin bắt buộc để gửi Đặt chỗ chính thức (${missingFields.join(', ')}). Vui lòng bổ sung hoặc chuyển sang chế độ Hỏi phòng / Kiểm tra dịch vụ.`
        },
        400,
        corsHeaders
      );
    }
  }

  const fallbackBase = buildBookingEmailPayload({
    order: stripAccountingNote(order),
    item: stripAccountingNote(targetItem),
    urgent: body.urgent === true,
    customNote: stripAccountingNoteFromEmailText(body.customNote || '', order?.accountingNote),
    ccList: body.cc || []
  });
  const fallbackRaw = { ...fallbackBase, bodyText: applyChildrenEmailLineToBody(fallbackBase.bodyText, targetItem) };
  const fallbackBuilt = adaptBookingEmailForRoomInquiry(fallbackRaw, order, emailPurpose);

  const toList = normalizeEmailList(body.to || fallbackBuilt.to);
  if (!toList.length) {
    return jsonResponse({ ok: false, error: 'MISSING_RECIPIENT_EMAIL', message: 'Thiếu email người nhận hợp lệ.' }, 400);
  }
  const toEmail = toList[0];
  // v6.8.41 (T22-M04): ALWAYS enforce all 3 mandatory internal CCs (founder@, agm., dieuhanh.) on supplier emails!
  const forcedCc = enforceMandatoryCc(body.cc !== undefined ? body.cc : []);
  const subject = stripAccountingNoteFromEmailText(
    sanitizeOpsText(normalizeUrgentSubject(body.subject || fallbackBuilt.subject, typeof body.urgent === 'boolean' ? body.urgent : undefined), 500),
    order?.accountingNote
  );
  const bodyText = stripAccountingNoteFromEmailText(
    ensureSupplierVoucherLineInBody(String(body.bodyText ?? fallbackBuilt.bodyText), targetItem),
    order?.accountingNote
  );
  // Fail-closed attachment validation BEFORE touching Gmail or Firestore
  let validatedAttachments = [];
  try {
    validatedAttachments = validateEmailAttachments(body.attachments).attachments;
  } catch (attErr) {
    return jsonResponse({
      ok: false,
      error: attErr?.code || 'INVALID_ATTACHMENT',
      message: attErr?.message || 'Tệp đính kèm không hợp lệ.'
    }, attErr?.status || 400, corsHeaders);
  }
  const attachmentNames = validatedAttachments.map((a) => a.filename);
  const salesEmail = normalizeValidEmail(order?.salesEmail || order?.createdByEmail || actor.email || '');
  const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
  const sendMode = config.gmailSendMode;
  const nowIso = new Date().toISOString();
  const outboxId = buildOutboxId(order.orderCode, targetItem.itemId, 'booking');

  // Mode 1: preview_only
  // - On Pilot: complete end-to-end flow via PILOT_SIMULATED (real Pilot thread + waiting_supplier, NEVER touches external Gmail!)
  // - On Live: preserve strict preview_only draft-blocking guard
  if (sendMode === 'preview_only') {
    if (dataEnv === 'pilot') {
      return completePilotSimulatedBookingSend({
        env,
        saToken,
        actor,
        order,
        items,
        targetItem,
        toEmail,
        forcedCc,
        subject,
        bodyText,
        attachments: validatedAttachments,
        outboxId,
        nowIso,
        requestedSenderCompanyEmail: body.senderCompanyEmail,
        fetcher,
        corsHeaders
      });
    }
    const optCred = await resolveSenderMailboxCredential(env, saToken, actor, body.senderCompanyEmail, fetcher).catch(() => null);
    const senderCompanyEmail = optCred?.companyEmail || sanitizeOpsText(body.senderCompanyEmail || '', 120).toLowerCase();
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
        outboxId,
        dataEnv,
        kind: 'booking',
        orderCode: order.orderCode,
        itemId: targetItem.itemId,
        to: toEmail,
        cc: forcedCc,
        subject,
        bodyText,
        sendMode: 'preview_only',
        sendStatus: 'preview_blocked',
        actualActorLoginEmail: actor.email,
        senderCompanyEmail,
        delegationMode: optCred ? resolveDelegationMode(optCred, actor) : 'none',
        createdAt: nowIso,
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'email_preview_blocked',
        entityType: 'order_item',
        entityId: targetItem.itemId,
        dataEnv,
        detail: {
          orderCode: order.orderCode,
          outboxId,
          to: toEmail,
          cc: forcedCc,
          actualActorLoginEmail: actor.email,
          senderCompanyEmail
        }
      });
    }, { fetcher });

    return jsonResponse({
      ok: true,
      sent: false,
      mode: 'preview_only',
      sendStatus: 'preview_blocked',
      outboxId,
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      to: toEmail,
      cc: forcedCc,
      subject,
      actualActorLoginEmail: actor.email,
      senderCompanyEmail,
      mailboxAuthorized: Boolean(optCred),
      message: 'Hệ thống đang ở chế độ Xem trước (preview_only). Đã lưu bản nháp vào hộp thư chờ, chưa gửi email thật ra ngoài.'
    });
  }

  // Mode 2 / 3: Real send firewall checks BEFORE touching Gmail
  if (sendMode === 'live') {
    const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
    if (ksBlocked) return ksBlocked;
    enforcePilotFirewall(dataEnv, 'send_live_gmail');
    enforcePilotFirewall(config.activeDataEnv, 'send_live_gmail');
  } else if (sendMode === 'pilot_allowlist') {
    // On Pilot, if account has no OAuth Gmail mailbox connected yet, allow full A->Z simulated send (0 external Gmail)
    if (dataEnv === 'pilot') {
      const pilotCredCheck = await resolveSenderMailboxCredential(env, saToken, actor, body.senderCompanyEmail, fetcher).catch(() => null);
      if (!pilotCredCheck || !pilotCredCheck.encryptedTokens || !config.hasOauthMasterKey) {
        return completePilotSimulatedBookingSend({
          env,
          saToken,
          actor,
          order,
          items,
          targetItem,
          toEmail,
          forcedCc,
          subject,
          bodyText,
          attachments: validatedAttachments,
          outboxId,
          nowIso,
          requestedSenderCompanyEmail: body.senderCompanyEmail,
          fetcher,
          corsHeaders
        });
      }
    }
    const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
    if (ksBlocked) return ksBlocked;
    const allowlist = Array.isArray(config.pilotEmailAllowlist) ? config.pilotEmailAllowlist : [];
    const disallowedRecipients = [toEmail, ...forcedCc].filter((addr) => addr && !allowlist.includes(addr));
    if (disallowedRecipients.length > 0) {
      return jsonResponse({
        ok: false,
        error: 'PILOT_ALLOWLIST_BLOCKED',
        message: 'Có địa chỉ người nhận hoặc CC không nằm trong danh sách cho phép thử nghiệm (pilotEmailAllowlist).',
        to: toEmail,
        disallowedRecipients
      }, 403);
    }
  } else {
    return jsonResponse({ ok: false, error: 'UNSUPPORTED_GMAIL_SEND_MODE', mode: sendMode }, 400);
  }

  // Decoupled mailbox authorization check (@timestravel.vn verified credential required)
  const cred = await resolveSenderMailboxCredential(env, saToken, actor, body.senderCompanyEmail, fetcher);
  if (!cred) {
    return jsonResponse({
      ok: false,
      error: 'MAILBOX_NOT_AUTHORIZED',
      message: 'Tài khoản đăng nhập chưa được cấp quyền gửi từ hộp thư @timestravel.vn đã xác minh.'
    }, 403);
  }

  const delegationMode = resolveDelegationMode(cred, actor);
  const refreshed = await getRefreshedMailboxAccessToken(env, saToken, cred, fetcher);
  const senderFrom = await resolveSenderFromHeader({
    env,
    saToken,
    cred,
    actor,
    accessToken: refreshed.accessToken,
    grantedScope: refreshed.storedScope,
    fetcher
  });
  const tetBookingHtml = wrapPlainEmailWithTetHeaderHtml(bodyText);
  const composed = await composeEmailWithSalesSignature({
    env,
    saToken,
    actor,
    bodyText,
    bodyHtml: tetBookingHtml,
    extraInlineImages: [getTetEmailHeaderInlineImage()],
    fetcher
  });
  const actorReplyTo = String(actor.email || '').trim().toLowerCase().endsWith(COMPANY_DOMAIN)
    ? actor.email
    : (cred.companyEmail || actor.email);
  const builtMime = buildRfc2822RawEmail({
    from: senderFrom.fromHeader,
    to: toEmail,
    cc: forcedCc,
    replyTo: actorReplyTo,
    subject,
    bodyText: composed.bodyText,
    bodyHtml: composed.bodyHtml,
    inlineImages: composed.inlineImages,
    attachments: validatedAttachments
  });

  let gmailResult;
  try {
    gmailResult = await gmailSendRawMessage(refreshed.accessToken, { raw: builtMime.raw }, fetcher);
  } catch (sendErr) {
    // Only mark THIS single itemId as send_error; preserve orderCode and other items untouched
    const errMsg = sanitizeOpsText(sendErr?.message || 'GMAIL_SEND_FAILED', 240);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
        outboxId,
        dataEnv,
        kind: 'booking',
        orderCode: order.orderCode,
        itemId: targetItem.itemId,
        to: toEmail,
        cc: builtMime.cc,
        subject: builtMime.subject,
        bodyText,
        sendMode,
        sendStatus: 'send_error',
        errorMessage: errMsg,
        actualActorLoginEmail: actor.email,
        senderCompanyEmail: cred.companyEmail,
        delegationMode,
        createdAt: nowIso,
        updatedAt: nowIso
      });
      const updatedItem = {
        ...targetItem,
        itemStatus: OPS_ITEM_STATUSES.SEND_ERROR,
        lastSendError: errMsg,
        lastSendAttemptAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, targetItem.itemId, updatedItem);
      const nextItems = items.map((it) => (it.itemId === targetItem.itemId ? updatedItem : it));
      const nextOrderStatus = deriveOrderStatusFromItems(order, nextItems);
      await syncOrderAndIndexInTx(tx, env, { ...order, status: nextOrderStatus });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'email_send_error',
        entityType: 'order_item',
        entityId: targetItem.itemId,
        dataEnv,
        detail: {
          orderCode: order.orderCode,
          outboxId,
          to: toEmail,
          actualActorLoginEmail: actor.email,
          senderCompanyEmail: cred.companyEmail,
          error: errMsg
        }
      });
    }, { fetcher });

    return jsonResponse({
      ok: false,
      error: 'EMAIL_SEND_FAILED',
      message: errMsg,
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      itemStatus: OPS_ITEM_STATUSES.SEND_ERROR,
      outboxId
    }, 502);
  }

  // Success: persist outbox + ops_email_threads + update ONLY this item to waiting_supplier + syncOrderAndIndexInTx
  const threadDocId = buildThreadDocId(order.orderCode, targetItem.itemId);
  const existingThreadDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, fetcher).catch(() => null);
  const prevMessages = Array.isArray(existingThreadDoc?.data?.messages) ? existingThreadDoc.data.messages : [];
  const lastRfcMessageId = existingThreadDoc?.data?.lastRfcMessageId || `<${gmailResult.id}@mail.gmail.com>`;
  const references = existingThreadDoc?.data?.references || lastRfcMessageId;
  const nextMessageEntry = {
    direction: 'outbound',
    kind: 'booking',
    gmailMessageId: gmailResult.id,
    gmailThreadId: gmailResult.threadId,
    from: cred.companyEmail,
    to: toEmail,
    cc: builtMime.cc,
    subject: builtMime.subject,
    bodyText,
    attachmentCount: attachmentNames.length,
    attachmentNames,
    actualActorLoginEmail: actor.email,
    senderCompanyEmail: cred.companyEmail,
    sentAt: nowIso
  };

  const realSendVouchers = Array.isArray(targetItem.supplierVouchers) && targetItem.supplierVouchers.length > 0
    ? targetItem.supplierVouchers
    : (Array.isArray(targetItem.attachedSupplierVouchers) && targetItem.attachedSupplierVouchers.length > 0
      ? targetItem.attachedSupplierVouchers
      : (Array.isArray(targetItem.supplierVoucherKeys) ? targetItem.supplierVoucherKeys : []));

  let issuedVoucherKeys = [];
  await runFirestoreTransaction(env, saToken, async (tx) => {
    if (realSendVouchers.length > 0) {
      const issuedRes = await issueSupplierVouchersOnSendInTx(tx, env, {
        orderCode: order.orderCode,
        itemId: targetItem.itemId,
        vouchers: realSendVouchers,
        actor,
        nowIso
      });
      issuedVoucherKeys = issuedRes.issuedVoucherKeys || [];
    }

    tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
      outboxId,
      dataEnv,
      kind: 'booking',
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      serviceItemId: targetItem.itemId,
      salesEmail,
      to: toEmail,
      cc: builtMime.cc,
      subject: builtMime.subject,
      bodyText,
      attachmentCount: attachmentNames.length,
      attachmentNames,
      sendMode,
      sendStatus: 'sent',
      gmailMessageId: gmailResult.id,
      gmailThreadId: gmailResult.threadId,
      actualActorLoginEmail: actor.email,
      senderCompanyEmail: cred.companyEmail,
      delegationMode,
      createdAt: nowIso,
      updatedAt: nowIso
    });

    tx.set(OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, {
      threadDocId,
      dataEnv,
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      serviceItemId: targetItem.itemId,
      salesEmail,
      supplierCode: cleanOpsDocId(targetItem.supplierCode || '', 40).toUpperCase(),
      supplierName: sanitizeOpsText(targetItem.supplierName || targetItem.title || '', 160),
      guestRepName: sanitizeOpsText(order.guestRepName || '', 120),
      checkIn: String(targetItem.checkIn || order.checkIn || '').slice(0, 10),
      checkOut: String(targetItem.checkOut || order.checkOut || '').slice(0, 10),
      roomName: sanitizeOpsText(targetItem.roomName || targetItem.roomLines?.[0]?.roomName || '', 120),
      gmailThreadId: gmailResult.threadId,
      lastGmailMessageId: gmailResult.id,
      lastRfcMessageId,
      references,
      subject: builtMime.subject,
      to: toEmail,
      cc: builtMime.cc,
      senderCompanyEmail: cred.companyEmail,
      actualActorLoginEmail: actor.email,
      delegationMode,
      messages: [...prevMessages, nextMessageEntry].slice(-40),
      messageCount: prevMessages.length + 1,
      lastOutboundAt: nowIso,
      createdAt: existingThreadDoc?.data?.createdAt || nowIso,
      updatedAt: nowIso
    });

    const updatedItem = {
      ...targetItem,
      itemStatus: OPS_ITEM_STATUSES.WAITING_SUPPLIER,
      ...(Array.isArray(targetItem.supplierVouchers) && targetItem.supplierVouchers.length > 0
        ? {
            supplierVouchers: targetItem.supplierVouchers.map((v) => ({
              ...v,
              status: 'ISSUED'
            }))
          }
        : {}),
      emailThreadDocId: threadDocId,
      gmailThreadId: gmailResult.threadId,
      lastSentAt: nowIso,
      lastSentBy: actor.email,
      lastSenderMailbox: cred.companyEmail,
      lastSendError: '',
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.ORDER_ITEMS, targetItem.itemId, updatedItem);

    const nextItems = items.map((it) => (it.itemId === targetItem.itemId ? updatedItem : it));
    const nextOrderStatus = deriveOrderStatusFromItems(order, nextItems);
    await syncOrderAndIndexInTx(tx, env, { ...order, status: nextOrderStatus });

    // Record per-Sales per-Supplier recipient history ONLY after real send succeeds (never on draft/error)
    const sentSupCode = cleanOpsDocId(targetItem.supplierCode || '', 40).toUpperCase();
    if (sentSupCode && toEmail) {
      const historyDocId = buildSenderHistoryDocId(dataEnv, actor.email, sentSupCode);
      const sentSupplierCc = extractSupplierCcEmails(builtMime.cc || [], toEmail);
      tx.set(OPS_COLLECTIONS.SENDER_RECIPIENT_HISTORY, historyDocId, {
        historyDocId,
        dataEnv,
        salesEmail: actor.email,
        salesName: actor.name || '',
        supplierCode: sentSupCode,
        to: toEmail,
        supplierCc: sentSupplierCc,
        lastOrderCode: order.orderCode,
        lastItemId: targetItem.itemId,
        mode: sendMode,
        lastSentAt: nowIso,
        updatedAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'email_sent',
      entityType: 'order_item',
      entityId: targetItem.itemId,
      dataEnv,
      detail: {
        orderCode: order.orderCode,
        outboxId,
        threadDocId,
        gmailMessageId: gmailResult.id,
        gmailThreadId: gmailResult.threadId,
        to: toEmail,
        cc: builtMime.cc,
        actualActorLoginEmail: actor.email,
        senderCompanyEmail: cred.companyEmail,
        delegationMode
      }
    });
  }, { fetcher });

  await writeGasWatchIndexBestEffort(env, saToken, fetcher, {
    dataEnv,
    threadDocId,
    orderCode: order.orderCode,
    itemId: targetItem.itemId,
    serviceItemId: targetItem.itemId,
    salesEmail,
    supplierName: sanitizeOpsText(targetItem.supplierName || targetItem.title || '', 160),
    guestRepName: sanitizeOpsText(order.guestRepName || '', 120),
    checkIn: String(targetItem.checkIn || order.checkIn || '').slice(0, 10),
    checkOut: String(targetItem.checkOut || order.checkOut || '').slice(0, 10),
    roomName: sanitizeOpsText(targetItem.roomName || targetItem.roomLines?.[0]?.roomName || '', 120),
    gmailThreadId: gmailResult.threadId,
    lastRfcMessageId,
    references,
    to: toEmail,
    cc: builtMime.cc,
    senderCompanyEmail: cred.companyEmail,
    supplierCode: cleanOpsDocId(targetItem.supplierCode || '', 40).toUpperCase(),
    simulated: false,
    nowIso
  });

  return jsonResponse({
    ok: true,
    sent: true,
    mode: sendMode,
    sendStatus: 'sent',
    outboxId,
    threadDocId,
    orderCode: order.orderCode,
    itemId: targetItem.itemId,
    serviceItemId: targetItem.itemId,
    itemStatus: OPS_ITEM_STATUSES.WAITING_SUPPLIER,
    gmailMessageId: gmailResult.id,
    gmailThreadId: gmailResult.threadId,
    to: toEmail,
    cc: builtMime.cc,
    bodyText,
    attachmentCount: attachmentNames.length,
    attachmentNames,
    issuedVoucherKeys,
    senderCompanyEmail: cred.companyEmail,
    actualActorLoginEmail: actor.email,
    salesEmail,
    delegationMode,
    tokenHealthWarning: Boolean(refreshed.tokenHealth?.isTestingModeWarning)
  });
}

async function handleSendCancelReplyAll({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (actor?.canRequestCancel === false) {
    return jsonResponse({
      ok: false,
      error: 'CANCEL_REQUEST_FORBIDDEN',
      permission: 'canRequestCancel',
      message: 'Tài khoản không có quyền gửi yêu cầu hủy booking (#HUY).'
    }, 403, corsHeaders);
  }
  const { order, targetItem } = await loadOrderAndItems(env, saToken, body.orderCode, body.itemId, fetcher);
  if (!order) return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404);
  const cancelStaffBranchByEmail = isBranchScopedManager(actor)
    && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  if (!canActorAccessOrder(actor, order, { staffBranchByEmail: cancelStaffBranchByEmail })) return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);
  if (!targetItem) return jsonResponse({ ok: false, error: 'ORDER_ITEM_NOT_FOUND' }, 404);

  enforceOrderNotLocked(order);

  const reason = sanitizeOpsText(body.reason || '', 500);
  if (!reason) {
    return jsonResponse({ ok: false, error: 'CANCEL_REASON_REQUIRED', message: 'Vui lòng nhập lý do yêu cầu hủy.' }, 400);
  }

  const threadDocId = targetItem.emailThreadDocId || buildThreadDocId(order.orderCode, targetItem.itemId);
  const threadDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, fetcher).catch(() => null);
  const thread = threadDoc?.data || {};
  const gmailThreadId = String(body.gmailThreadId || thread.gmailThreadId || targetItem.gmailThreadId || '').trim();
  if (!gmailThreadId) {
    return jsonResponse({
      ok: false,
      error: 'NO_GMAIL_THREAD',
      message: 'Chưa có chuỗi email gửi/nhận với nhà cung cấp trên Gmail cho dịch vụ này. Hệ thống không tạo Reply All giả.'
    }, 400, corsHeaders);
  }
  const inReplyTo = String(body.inReplyTo || thread.lastRfcMessageId || '').trim();
  const references = String(body.references || thread.references || inReplyTo || '').trim();

  const toEmail = normalizeEmailList(body.to || thread.to || targetItem.bookingEmailOverride || targetItem.verifiedSupplierEmail || '')[0] || '';
  if (!toEmail) {
    return jsonResponse({ ok: false, error: 'MISSING_RECIPIENT_EMAIL', message: 'Thiếu email nhà cung cấp để gửi yêu cầu #HUY.' }, 400);
  }

  // Server ALWAYS forces founder@timestravel.vn in CC even if client omits or removes it
  const mergedCc = ensureFounderInCc([
    ...(Array.isArray(thread.cc) ? thread.cc : []),
    ...normalizeEmailList(body.cc || [])
  ]);

  const baseSubj = sanitizeOpsText(thread.subject || buildBookingEmailPayload({ order, item: targetItem }).subject, 400);
  const hasRe = /^re:/i.test(baseSubj);
  const hasHuy = /#HUY\b/i.test(baseSubj);
  const subject = `${hasRe ? '' : 'Re: '}${hasHuy ? baseSubj : `#HUY ${baseSubj}`}`.trim();
  const bodyText = [
    'Dear Team,',
    '',
    `#HUY YÊU CẦU HỦY BOOKING — ${order.orderCode}`,
    `- Tên khách sạn / dịch vụ: ${sanitizeOpsText(targetItem.supplierName || targetItem.title || '', 120)}`,
    `- Tên khách: ${sanitizeOpsText(order.guestRepName || '', 120)}`,
    `- Lý do yêu cầu hủy: ${reason}`,
    '',
    'Nhờ khách sạn / đối tác kiểm tra điều kiện hủy và phản hồi xác nhận sớm giúp Times Travel.',
    'Trân trọng.'
  ].join('\n');

  const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
  const sendMode = config.gmailSendMode;
  const nowIso = new Date().toISOString();
  const outboxId = buildOutboxId(order.orderCode, targetItem.itemId, 'huy');
  const prevCancelHistory = Array.isArray(targetItem.cancelHistory) ? targetItem.cancelHistory : [];

  // Mode preview_only -> log preview draft + record cancelHistory ONLY (NEVER auto-cancel)
  if (sendMode === 'preview_only') {
    const optCred = await resolveSenderMailboxCredential(env, saToken, actor, body.senderCompanyEmail, fetcher).catch(() => null);
    const senderCompanyEmail = optCred?.companyEmail || sanitizeOpsText(body.senderCompanyEmail || thread.senderCompanyEmail || '', 120).toLowerCase();
    const cancelEntry = {
      id: outboxId,
      kind: 'cancel_email_preview',
      tag: '#HUY',
      reason,
      to: toEmail,
      cc: mergedCc,
      gmailThreadId,
      requestedBy: actor.email,
      requestedByName: actor.name,
      senderCompanyEmail,
      createdAt: nowIso
    };
    const nextCancelHistory = [...prevCancelHistory, cancelEntry];

    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
        outboxId,
        dataEnv,
        kind: 'cancel_reply_all',
        orderCode: order.orderCode,
        itemId: targetItem.itemId,
        to: toEmail,
        cc: mergedCc,
        subject,
        bodyText,
        gmailThreadId,
        inReplyTo,
        references,
        sendMode: 'preview_only',
        sendStatus: 'preview_blocked',
        actualActorLoginEmail: actor.email,
        senderCompanyEmail,
        createdAt: nowIso,
        updatedAt: nowIso
      });
      // CRITICAL: do NOT change itemStatus to cancelled; only record cancelHistory
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, targetItem.itemId, {
        ...targetItem,
        cancelHistory: nextCancelHistory,
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'email_cancel_preview_blocked',
        entityType: 'order_item',
        entityId: targetItem.itemId,
        dataEnv,
        detail: {
          orderCode: order.orderCode,
          reason,
          cc: mergedCc,
          actualActorLoginEmail: actor.email,
          senderCompanyEmail
        }
      });
    }, { fetcher });

    return jsonResponse({
      ok: true,
      sent: false,
      mode: 'preview_only',
      sendStatus: 'preview_blocked',
      outboxId,
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      itemStatus: targetItem.itemStatus,
      gmailThreadId,
      inReplyTo,
      references,
      cc: mergedCc,
      cancelHistory: nextCancelHistory,
      message: 'Đang ở chế độ Xem trước (preview_only). Đã lưu yêu cầu #HUY vào lịch sử (chưa tự chuyển trạng thái Đã hủy).'
    });
  }

  if (sendMode === 'live') {
    const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
    if (ksBlocked) return ksBlocked;
    enforcePilotFirewall(dataEnv, 'send_live_gmail');
    enforcePilotFirewall(config.activeDataEnv, 'send_live_gmail');
  } else if (sendMode === 'pilot_allowlist') {
    const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
    if (ksBlocked) return ksBlocked;
    const allowlist = Array.isArray(config.pilotEmailAllowlist) ? config.pilotEmailAllowlist : [];
    const disallowedRecipients = [toEmail, ...mergedCc].filter((addr) => addr && !allowlist.includes(addr));
    if (disallowedRecipients.length > 0) {
      return jsonResponse({ ok: false, error: 'PILOT_ALLOWLIST_BLOCKED', to: toEmail, disallowedRecipients }, 403);
    }
  } else {
    return jsonResponse({ ok: false, error: 'UNSUPPORTED_GMAIL_SEND_MODE', mode: sendMode }, 400);
  }

  const cred = await resolveSenderMailboxCredential(
    env,
    saToken,
    actor,
    body.senderCompanyEmail || thread.senderCompanyEmail,
    fetcher
  );
  if (!cred) {
    return jsonResponse({
      ok: false,
      error: 'MAILBOX_NOT_AUTHORIZED',
      message: 'Tài khoản đăng nhập chưa được cấp quyền gửi từ hộp thư @timestravel.vn đã xác minh.'
    }, 403);
  }

  const delegationMode = resolveDelegationMode(cred, actor);
  const refreshed = await getRefreshedMailboxAccessToken(env, saToken, cred, fetcher);
  const senderFrom = await resolveSenderFromHeader({
    env,
    saToken,
    cred,
    actor,
    accessToken: refreshed.accessToken,
    grantedScope: refreshed.storedScope,
    fetcher
  });
  const tetCancelHtml = wrapPlainEmailWithTetHeaderHtml(bodyText);
  const composed = await composeEmailWithSalesSignature({
    env,
    saToken,
    actor,
    bodyText,
    bodyHtml: tetCancelHtml,
    extraInlineImages: [getTetEmailHeaderInlineImage()],
    fetcher
  });
  const actorReplyTo = String(actor.email || '').trim().toLowerCase().endsWith(COMPANY_DOMAIN)
    ? actor.email
    : (cred.companyEmail || actor.email);
  const builtMime = buildRfc2822RawEmail({
    from: senderFrom.fromHeader,
    to: toEmail,
    cc: mergedCc,
    replyTo: actorReplyTo,
    subject,
    bodyText: composed.bodyText,
    bodyHtml: composed.bodyHtml,
    inlineImages: composed.inlineImages,
    inReplyTo,
    references
  });

  const gmailResult = await gmailSendRawMessage(
    refreshed.accessToken,
    { raw: builtMime.raw, threadId: gmailThreadId },
    fetcher
  );

  const cancelEntry = {
    id: outboxId,
    kind: 'cancel_email_sent',
    tag: '#HUY',
    reason,
    to: toEmail,
    cc: builtMime.cc,
    gmailThreadId: gmailResult.threadId,
    gmailMessageId: gmailResult.id,
    requestedBy: actor.email,
    requestedByName: actor.name,
    senderCompanyEmail: cred.companyEmail,
    createdAt: nowIso
  };
  const nextCancelHistory = [...prevCancelHistory, cancelEntry];

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
      outboxId,
      dataEnv,
      kind: 'cancel_reply_all',
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      to: toEmail,
      cc: builtMime.cc,
      subject: builtMime.subject,
      bodyText,
      gmailThreadId: gmailResult.threadId,
      gmailMessageId: gmailResult.id,
      inReplyTo: builtMime.inReplyTo,
      references: builtMime.references,
      sendMode,
      sendStatus: 'sent',
      actualActorLoginEmail: actor.email,
      senderCompanyEmail: cred.companyEmail,
      delegationMode,
      createdAt: nowIso,
      updatedAt: nowIso
    });

    const prevMessages = Array.isArray(thread.messages) ? thread.messages : [];
    tx.set(OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, {
      ...thread,
      threadDocId,
      dataEnv,
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      gmailThreadId: gmailResult.threadId,
      lastGmailMessageId: gmailResult.id,
      cc: builtMime.cc,
      senderCompanyEmail: cred.companyEmail,
      actualActorLoginEmail: actor.email,
      delegationMode,
      messages: [
        ...prevMessages,
        {
          direction: 'outbound',
          kind: 'cancel_reply_all',
          gmailMessageId: gmailResult.id,
          gmailThreadId: gmailResult.threadId,
          from: cred.companyEmail,
          to: toEmail,
          cc: builtMime.cc,
          subject: builtMime.subject,
          bodyText,
          actualActorLoginEmail: actor.email,
          senderCompanyEmail: cred.companyEmail,
          sentAt: nowIso
        }
      ].slice(-40),
      messageCount: prevMessages.length + 1,
      lastOutboundAt: nowIso,
      updatedAt: nowIso
    });

    // CRITICAL: NEVER auto-transition itemStatus to cancelled here; only append cancelHistory
    tx.set(OPS_COLLECTIONS.ORDER_ITEMS, targetItem.itemId, {
      ...targetItem,
      cancelHistory: nextCancelHistory,
      updatedAt: nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'email_cancel_reply_all_sent',
      entityType: 'order_item',
      entityId: targetItem.itemId,
      dataEnv,
      detail: {
        orderCode: order.orderCode,
        reason,
        gmailThreadId: gmailResult.threadId,
        gmailMessageId: gmailResult.id,
        cc: builtMime.cc,
        actualActorLoginEmail: actor.email,
        senderCompanyEmail: cred.companyEmail
      }
    });
  }, { fetcher });

  await writeGasWatchIndexBestEffort(env, saToken, fetcher, {
    dataEnv,
    threadDocId,
    orderCode: order.orderCode,
    itemId: targetItem.itemId,
    serviceItemId: targetItem.itemId,
    salesEmail: normalizeValidEmail(order?.salesEmail || thread?.salesEmail || actor.email || ''),
    gmailThreadId: gmailResult.threadId,
    lastRfcMessageId: thread.lastRfcMessageId || `<${gmailResult.id}@mail.gmail.com>`,
    references: builtMime.references || thread.references || '',
    senderCompanyEmail: cred.companyEmail,
    supplierCode: cleanOpsDocId(targetItem.supplierCode || '', 40).toUpperCase(),
    simulated: false,
    nowIso
  });

  return jsonResponse({
    ok: true,
    sent: true,
    mode: sendMode,
    sendStatus: 'sent',
    outboxId,
    orderCode: order.orderCode,
    itemId: targetItem.itemId,
    itemStatus: targetItem.itemStatus,
    gmailThreadId: gmailResult.threadId,
    gmailMessageId: gmailResult.id,
    inReplyTo: builtMime.inReplyTo,
    references: builtMime.references,
    cc: builtMime.cc,
    senderCompanyEmail: cred.companyEmail,
    actualActorLoginEmail: actor.email,
    cancelHistory: nextCancelHistory
  });
}

/**
 * v6.9 — Reply All to an existing supplier Gmail thread (exact threadId + In-Reply-To + References)
 * from the exact Sales sender mailbox, enforcing mandatory 3 internal CCs deduped with NCC CCs,
 * real multipart/mixed attachments (fail-closed validation), and optional confirmCode flag.
 */
async function handleReplySupplierThread({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const { order, items, targetItem } = await loadOrderAndItems(env, saToken, body.orderCode, body.itemId, fetcher);
  if (!order) return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404, corsHeaders);
  const replyStaffBranchByEmail = isBranchScopedManager(actor)
    && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  if (!canActorAccessOrder(actor, order, { staffBranchByEmail: replyStaffBranchByEmail })) {
    return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403, corsHeaders);
  }
  if (!targetItem) return jsonResponse({ ok: false, error: 'ORDER_ITEM_NOT_FOUND' }, 404, corsHeaders);

  enforceOrderNotLocked(order);

  // Fail-closed attachment validation BEFORE touching Gmail or Firestore
  let validatedAttachments = [];
  try {
    validatedAttachments = validateEmailAttachments(body.attachments).attachments;
  } catch (attErr) {
    return jsonResponse({
      ok: false,
      error: attErr?.code || 'INVALID_ATTACHMENT',
      message: attErr?.message || 'Tệp đính kèm không hợp lệ.'
    }, attErr?.status || 400, corsHeaders);
  }
  const attachmentNames = validatedAttachments.map((a) => a.filename);

  const threadDocId = cleanOpsDocId(
    body.threadDocId || targetItem.emailThreadDocId || buildThreadDocId(order.orderCode, targetItem.itemId),
    128
  );
  const threadDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, fetcher).catch(() => null);
  const thread = threadDoc?.data || {};

  const gmailThreadId = String(body.gmailThreadId || thread.gmailThreadId || targetItem.gmailThreadId || '').trim();
  if (!gmailThreadId) {
    return jsonResponse({
      ok: false,
      error: 'NO_GMAIL_THREAD',
      message: 'Chưa có chuỗi email gửi/nhận với nhà cung cấp trên Gmail cho dịch vụ này. Hệ thống không tạo Reply All giả.'
    }, 400, corsHeaders);
  }
  const inReplyTo = String(body.inReplyTo || thread.lastRfcMessageId || '').trim();
  const references = String(body.references || thread.references || inReplyTo || '').trim();

  const toList = normalizeEmailList(
    body.to !== undefined && String(body.to || '').trim()
      ? body.to
      : (thread.to || targetItem.bookingEmailOverride || targetItem.verifiedSupplierEmail || '')
  );
  if (!toList.length) {
    return jsonResponse({ ok: false, error: 'MISSING_RECIPIENT_EMAIL', message: 'Thiếu email người nhận hợp lệ để trả lời NCC.' }, 400, corsHeaders);
  }

  // Reply All + Mandatory 3 CC enforced and deduplicated via enforceMandatoryCc
  const rawCcSource = body.cc !== undefined
    ? normalizeEmailList(body.cc)
    : normalizeEmailList(thread.cc || []);
  const forcedCc = enforceMandatoryCc(rawCcSource);

  const defaultBaseSubj = sanitizeOpsText(thread.subject || buildBookingEmailPayload({ order: stripAccountingNote(order), item: stripAccountingNote(targetItem) }).subject, 400);
  const defaultReplySubj = /^re:/i.test(defaultBaseSubj) ? defaultBaseSubj : `Re: ${defaultBaseSubj}`;
  const subject = stripAccountingNoteFromEmailText(
    sanitizeOpsText(body.subject || defaultReplySubj, 500),
    order?.accountingNote
  );
  const rawBodyInput = body.body !== undefined ? body.body : (body.bodyText !== undefined ? body.bodyText : '');
  const bodyText = stripAccountingNoteFromEmailText(String(rawBodyInput || ''), order?.accountingNote).trim();
  if (!bodyText) {
    return jsonResponse({ ok: false, error: 'EMPTY_REPLY_BODY', message: 'Vui lòng nhập nội dung trả lời nhà cung cấp.' }, 400, corsHeaders);
  }

  const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
  const sendMode = config.gmailSendMode;
  const nowIso = new Date().toISOString();
  const outboxId = buildOutboxId(order.orderCode, targetItem.itemId, 'reply_ncc');
  const salesEmail = normalizeValidEmail(order?.salesEmail || thread?.salesEmail || order?.createdByEmail || actor.email || '');

  // Optional confirmCode flag (true or explicit CODE string)
  const wantsConfirmCode = body.confirmCode === true || (typeof body.confirmCode === 'string' && body.confirmCode.trim().length > 0);
  const confirmedCodeValue = wantsConfirmCode
    ? sanitizeOpsText(
      typeof body.confirmCode === 'string' && body.confirmCode.trim()
        ? body.confirmCode
        : (targetItem.supplierCodeRef || targetItem.suggestedSupplierCode || targetItem.emailCodeSuggestion?.bestCode || ''),
      40
    ).toUpperCase()
    : '';

  const applyConfirmCodeToItem = (itemObj) => {
    if (!wantsConfirmCode || !confirmedCodeValue) return itemObj;
    return {
      ...itemObj,
      supplierCodeRef: confirmedCodeValue,
      supplierCodes: [confirmedCodeValue],
      suggestedSupplierCode: confirmedCodeValue,
      supplierCodeSource: 'confirmed',
      codeSource: 'manual',
      codeSuggestionBadge: '',
      codeSuggestionPending: false,
      codeConfirmedBySales: true,
      codeConfirmedAt: nowIso,
      codeConfirmedBy: actor.email,
      supplierCodeUpdatedAt: nowIso,
      supplierCodeUpdatedBy: actor.email,
      itemStatus: itemObj.itemStatus === OPS_ITEM_STATUSES.COMPLETED ? OPS_ITEM_STATUSES.COMPLETED : OPS_ITEM_STATUSES.CONFIRMED,
      updatedAt: nowIso
    };
  };

  const requestedMailbox = String(body.senderCompanyEmail || thread.senderCompanyEmail || '').trim().toLowerCase();
  const isPilotSim = (sendMode === 'preview_only' && dataEnv === 'pilot')
    || (sendMode === 'pilot_allowlist' && dataEnv === 'pilot' && !(await resolveSenderMailboxCredential(env, saToken, actor, requestedMailbox, fetcher).catch(() => null))?.encryptedTokens);

  if (isPilotSim || (sendMode === 'preview_only' && dataEnv === 'live')) {
    const optCred = await resolveSenderMailboxCredential(env, saToken, actor, requestedMailbox, fetcher).catch(() => null);
    const senderCompanyEmail = optCred?.companyEmail || requestedMailbox || actor.email;
    const delegationMode = optCred ? resolveDelegationMode(optCred, actor) : (isPilotSim ? 'pilot_simulated' : 'none');
    const simMessageId = `pilot_reply_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const nextGmailThreadId = gmailThreadId || `pilot_thr_${threadDocId}`;
    const nextRfcId = `<${simMessageId}@pilot.timestravel.vn>`;
    const nextRefs = [references, nextRfcId].filter(Boolean).join(' ');

    let updatedItem = targetItem;
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
        outboxId,
        dataEnv,
        kind: 'reply_supplier_thread',
        orderCode: order.orderCode,
        itemId: targetItem.itemId,
        serviceItemId: targetItem.itemId,
        salesEmail,
        to: toList.join(', '),
        cc: forcedCc,
        subject,
        bodyText,
        attachmentCount: attachmentNames.length,
        attachmentNames,
        gmailThreadId: nextGmailThreadId,
        inReplyTo,
        references: nextRefs,
        sendMode: isPilotSim ? 'pilot_simulated' : 'preview_only',
        sendStatus: isPilotSim ? 'pilot_simulated_sent' : 'preview_blocked',
        actualActorLoginEmail: actor.email,
        senderCompanyEmail,
        delegationMode,
        createdAt: nowIso,
        updatedAt: nowIso
      });

      if (isPilotSim) {
        const prevMessages = Array.isArray(thread.messages) ? thread.messages : [];
        tx.set(OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, {
          ...thread,
          threadDocId,
          dataEnv,
          orderCode: order.orderCode,
          itemId: targetItem.itemId,
          serviceItemId: targetItem.itemId,
          salesEmail,
          gmailThreadId: nextGmailThreadId,
          lastGmailMessageId: simMessageId,
          lastRfcMessageId: nextRfcId,
          references: nextRefs,
          subject,
          to: toList.join(', '),
          cc: forcedCc,
          senderCompanyEmail,
          actualActorLoginEmail: actor.email,
          delegationMode,
          deliveryMode: 'PILOT_SIMULATED',
          simulated: true,
          messages: [
            ...prevMessages,
            {
              direction: 'outbound',
              kind: 'reply_supplier_thread',
              deliveryMode: 'PILOT_SIMULATED',
              simulated: true,
              gmailMessageId: simMessageId,
              gmailThreadId: nextGmailThreadId,
              from: senderCompanyEmail,
              to: toList.join(', '),
              cc: forcedCc,
              subject,
              bodyText,
              attachmentCount: attachmentNames.length,
              attachmentNames,
              actualActorLoginEmail: actor.email,
              senderCompanyEmail,
              sentAt: nowIso
            }
          ].slice(-40),
          messageCount: prevMessages.length + 1,
          lastOutboundAt: nowIso,
          createdAt: thread.createdAt || nowIso,
          updatedAt: nowIso
        });

        if (wantsConfirmCode && confirmedCodeValue) {
          updatedItem = applyConfirmCodeToItem(targetItem);
          tx.set(OPS_COLLECTIONS.ORDER_ITEMS, targetItem.itemId, updatedItem);
          const nextItems = items.map((it) => (it.itemId === targetItem.itemId ? updatedItem : it));
          const nextOrderStatus = deriveOrderStatusFromItems(order, nextItems);
          const nextPrimaryCode = (
            nextItems.find((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED && String(it.supplierCodeRef || '').trim())?.supplierCodeRef
            || confirmedCodeValue
          );
          await syncOrderAndIndexInTx(tx, env, {
            ...order,
            status: nextOrderStatus,
            primarySupplierCodeRef: nextPrimaryCode
          });
        }
      }

      appendOpsAuditInTx(tx, {
        actor,
        action: isPilotSim ? 'email_supplier_reply_pilot_simulated' : 'email_supplier_reply_preview_blocked',
        entityType: 'order_item',
        entityId: targetItem.itemId,
        dataEnv,
        detail: {
          orderCode: order.orderCode,
          threadDocId,
          gmailThreadId: nextGmailThreadId,
          to: toList,
          cc: forcedCc,
          attachmentCount: attachmentNames.length,
          codeConfirmed: Boolean(wantsConfirmCode && confirmedCodeValue),
          confirmedCodeValue,
          senderCompanyEmail
        }
      });
    }, { fetcher });

    return jsonResponse({
      ok: true,
      sent: isPilotSim,
      simulated: isPilotSim,
      deliveryMode: isPilotSim ? 'PILOT_SIMULATED' : 'PREVIEW_ONLY',
      sendStatus: isPilotSim ? 'pilot_simulated_sent' : 'preview_blocked',
      outboxId,
      threadDocId,
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      serviceItemId: targetItem.itemId,
      gmailThreadId: nextGmailThreadId,
      gmailMessageId: isPilotSim ? simMessageId : '',
      inReplyTo,
      references: nextRefs,
      to: toList,
      cc: forcedCc,
      subject,
      attachmentCount: attachmentNames.length,
      attachmentNames,
      codeConfirmed: Boolean(wantsConfirmCode && confirmedCodeValue),
      supplierCodeRef: updatedItem.supplierCodeRef || '',
      senderCompanyEmail,
      actualActorLoginEmail: actor.email
    }, 200, corsHeaders);
  }

  if (sendMode === 'live') {
    const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
    if (ksBlocked) return ksBlocked;
    enforcePilotFirewall(dataEnv, 'send_live_gmail');
    enforcePilotFirewall(config.activeDataEnv, 'send_live_gmail');
  } else if (sendMode === 'pilot_allowlist') {
    const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
    if (ksBlocked) return ksBlocked;
    const allowlist = Array.isArray(config.pilotEmailAllowlist) ? config.pilotEmailAllowlist : [];
    const disallowedRecipients = [...toList, ...forcedCc].filter((addr) => addr && !allowlist.includes(addr));
    if (disallowedRecipients.length > 0) {
      return jsonResponse({
        ok: false,
        error: 'PILOT_ALLOWLIST_BLOCKED',
        message: 'Có địa chỉ người nhận hoặc CC không nằm trong danh sách cho phép thử nghiệm.',
        disallowedRecipients
      }, 403, corsHeaders);
    }
  } else {
    return jsonResponse({ ok: false, error: 'UNSUPPORTED_GMAIL_SEND_MODE', mode: sendMode }, 400, corsHeaders);
  }

  const cred = await resolveSenderMailboxCredential(env, saToken, actor, requestedMailbox, fetcher);
  if (!cred) {
    return jsonResponse({
      ok: false,
      error: 'MAILBOX_NOT_AUTHORIZED',
      message: 'Tài khoản đăng nhập chưa được cấp quyền gửi từ hộp thư @timestravel.vn đã xác minh.'
    }, 403, corsHeaders);
  }

  const delegationMode = resolveDelegationMode(cred, actor);
  const refreshed = await getRefreshedMailboxAccessToken(env, saToken, cred, fetcher);
  const senderFrom = await resolveSenderFromHeader({
    env,
    saToken,
    cred,
    actor,
    accessToken: refreshed.accessToken,
    grantedScope: refreshed.storedScope,
    fetcher
  });
  const tetReplyHtml = wrapPlainEmailWithTetHeaderHtml(bodyText);
  const composed = await composeEmailWithSalesSignature({
    env,
    saToken,
    actor,
    bodyText,
    bodyHtml: tetReplyHtml,
    extraInlineImages: [getTetEmailHeaderInlineImage()],
    fetcher
  });
  const actorReplyTo = String(actor.email || '').trim().toLowerCase().endsWith(COMPANY_DOMAIN)
    ? actor.email
    : (cred.companyEmail || actor.email);

  const builtMime = buildRfc2822RawEmail({
    from: senderFrom.fromHeader,
    to: toList,
    cc: forcedCc,
    replyTo: actorReplyTo,
    subject,
    bodyText: composed.bodyText,
    bodyHtml: composed.bodyHtml,
    inlineImages: composed.inlineImages,
    attachments: validatedAttachments,
    inReplyTo,
    references
  });

  const gmailResult = await gmailSendRawMessage(
    refreshed.accessToken,
    { raw: builtMime.raw, threadId: gmailThreadId },
    fetcher
  );

  const nextRfcId = `<${gmailResult.id}@mail.gmail.com>`;
  const nextRefs = [builtMime.references, nextRfcId].filter(Boolean).join(' ');
  let updatedItem = targetItem;

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
      outboxId,
      dataEnv,
      kind: 'reply_supplier_thread',
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      serviceItemId: targetItem.itemId,
      salesEmail,
      to: toList.join(', '),
      cc: builtMime.cc,
      subject: builtMime.subject,
      bodyText,
      attachmentCount: attachmentNames.length,
      attachmentNames,
      gmailThreadId: gmailResult.threadId,
      gmailMessageId: gmailResult.id,
      inReplyTo: builtMime.inReplyTo,
      references: nextRefs,
      sendMode,
      sendStatus: 'sent',
      actualActorLoginEmail: actor.email,
      senderCompanyEmail: cred.companyEmail,
      delegationMode,
      createdAt: nowIso,
      updatedAt: nowIso
    });

    const prevMessages = Array.isArray(thread.messages) ? thread.messages : [];
    tx.set(OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, {
      ...thread,
      threadDocId,
      dataEnv,
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      serviceItemId: targetItem.itemId,
      salesEmail,
      gmailThreadId: gmailResult.threadId,
      lastGmailMessageId: gmailResult.id,
      lastRfcMessageId: nextRfcId,
      references: nextRefs,
      subject: builtMime.subject,
      to: toList.join(', '),
      cc: builtMime.cc,
      senderCompanyEmail: cred.companyEmail,
      actualActorLoginEmail: actor.email,
      delegationMode,
      messages: [
        ...prevMessages,
        {
          direction: 'outbound',
          kind: 'reply_supplier_thread',
          gmailMessageId: gmailResult.id,
          gmailThreadId: gmailResult.threadId,
          from: cred.companyEmail,
          to: toList.join(', '),
          cc: builtMime.cc,
          subject: builtMime.subject,
          bodyText,
          attachmentCount: attachmentNames.length,
          attachmentNames,
          actualActorLoginEmail: actor.email,
          senderCompanyEmail: cred.companyEmail,
          sentAt: nowIso
        }
      ].slice(-40),
      messageCount: prevMessages.length + 1,
      lastOutboundAt: nowIso,
      createdAt: thread.createdAt || nowIso,
      updatedAt: nowIso
    });

    if (wantsConfirmCode && confirmedCodeValue) {
      updatedItem = applyConfirmCodeToItem(targetItem);
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, targetItem.itemId, updatedItem);
      const nextItems = items.map((it) => (it.itemId === targetItem.itemId ? updatedItem : it));
      const nextOrderStatus = deriveOrderStatusFromItems(order, nextItems);
      const nextPrimaryCode = (
        nextItems.find((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED && String(it.supplierCodeRef || '').trim())?.supplierCodeRef
        || confirmedCodeValue
      );
      await syncOrderAndIndexInTx(tx, env, {
        ...order,
        status: nextOrderStatus,
        primarySupplierCodeRef: nextPrimaryCode
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'email_supplier_reply_sent',
      entityType: 'order_item',
      entityId: targetItem.itemId,
      dataEnv,
      detail: {
        orderCode: order.orderCode,
        threadDocId,
        gmailThreadId: gmailResult.threadId,
        gmailMessageId: gmailResult.id,
        to: toList,
        cc: builtMime.cc,
        attachmentCount: attachmentNames.length,
        codeConfirmed: Boolean(wantsConfirmCode && confirmedCodeValue),
        confirmedCodeValue,
        actualActorLoginEmail: actor.email,
        senderCompanyEmail: cred.companyEmail
      }
    });
  }, { fetcher });

  await writeGasWatchIndexBestEffort(env, saToken, fetcher, {
    dataEnv,
    threadDocId,
    orderCode: order.orderCode,
    itemId: targetItem.itemId,
    serviceItemId: targetItem.itemId,
    salesEmail,
    gmailThreadId: gmailResult.threadId,
    lastRfcMessageId: nextRfcId,
    references: nextRefs,
    to: toList.join(', '),
    cc: builtMime.cc,
    senderCompanyEmail: cred.companyEmail,
    supplierCode: cleanOpsDocId(targetItem.supplierCode || '', 40).toUpperCase(),
    simulated: false,
    nowIso
  });

  return jsonResponse({
    ok: true,
    sent: true,
    deliveryMode: 'GMAIL',
    mode: sendMode,
    sendStatus: 'sent',
    outboxId,
    threadDocId,
    orderCode: order.orderCode,
    itemId: targetItem.itemId,
    serviceItemId: targetItem.itemId,
    gmailThreadId: gmailResult.threadId,
    gmailMessageId: gmailResult.id,
    inReplyTo: builtMime.inReplyTo,
    references: nextRefs,
    to: toList,
    cc: builtMime.cc,
    subject: builtMime.subject,
    attachmentCount: attachmentNames.length,
    attachmentNames,
    codeConfirmed: Boolean(wantsConfirmCode && confirmedCodeValue),
    supplierCodeRef: updatedItem.supplierCodeRef || '',
    senderCompanyEmail: cred.companyEmail,
    actualActorLoginEmail: actor.email,
    delegationMode
  }, 200, corsHeaders);
}

/* ==================== v6.11.77 (M19 / M19.1 / M19.2): 6-STAGE AI CODE RECOGNITION & ZERO-STORAGE OCR RELAY ==================== */

const GAS_WEBHOOK_ACTIONS = new Set([
  'gas_poll_active_threads',
  'gas_push_reply',
  'gas_claim_ocr_jobs',
  'gas_fetch_ocr_blob',
  'gas_submit_ocr_text'
]);
const OPS_OCR_JOBS_COLLECTION = 'ops_ocr_jobs';
const OCR_JOB_LEASE_MS = 120 * 1000; // 120s lease
const OCR_JOB_MAX_ATTEMPTS = 3;
const OCR_JOB_MAX_BYTES = MAX_OCR_STREAM_ATTACHMENT_BYTES; // 3.5 MB hard streaming cap
const POST_CONFIRM_WATCH_GRACE_MS = 3 * 24 * 60 * 60 * 1000; // checkOut + 3 days
const GAS_REPLAY_WINDOW_SEC = 300;
const GAS_WATCH_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const GAS_MAX_CONFIRM_JOBS_PER_POLL = 2;
const SYNC_MAX_CONFIRM_JOBS_PER_CALL = 3;
const GAS_SYSTEM_ACTOR = Object.freeze({
  email: 'gas-watcher@timestravel.vn',
  name: 'Apps Script Watcher',
  staffRole: 'system'
});
const REPLY_CHECK_STATUSES = Object.freeze({
  CONFIRMED: 'confirmed_with_code',
  NEEDS_REVIEW: 'code_needs_review',
  WAITING: 'waiting_reply',
  MANUAL_KEPT: 'manual_code_kept',
  SYNC_ERROR: 'sync_error'
});

const FREE_WEBMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.com.vn',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'icloud.com',
  'me.com',
  'msn.com',
  'aol.com',
  'protonmail.com',
  'zoho.com',
  'timestravel.vn',
  'example.com',
  'invalid'
]);

const DECORATIVE_OR_NON_CONFIRM_FILENAME_RE = /(?:^|[\s._-])(?:logo|icon|banner|avatar|footer|header|signature|sig|qr|vietqr|unc|chuyen.?khoan|bien.?lai|receipt|transfer|bank|payment|social|facebook|zalo|instagram)(?:[\s._-]|$)/i;
const CONFIRMATION_FILENAME_HINT_RE = /(?:confirm|xac.?nhan|booking|reserv|voucher|hotel|room|code|itinerary)/i;

function computePostConfirmWatchExpiresAt(checkOutIso = '', nowMs = Date.now()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(checkOutIso || '').trim());
  if (m) {
    const coMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59);
    if (Number.isFinite(coMs)) {
      return new Date(Math.max(nowMs + 24 * 60 * 60 * 1000, coMs + POST_CONFIRM_WATCH_GRACE_MS)).toISOString();
    }
  }
  return new Date(nowMs + GAS_WATCH_TTL_MS).toISOString();
}

function extractSingleEmailFromHeader(rawHeader) {
  const raw = String(rawHeader || '').trim();
  if (!raw) return '';
  const angleMatch = /<([^<>@\s]+@[^<>@\s]+\.[^<>@\s]+)>/.exec(raw);
  if (angleMatch) return normalizeValidEmail(angleMatch[1]);
  const plainMatch = /([^\s<>,;"'@]+@[^\s<>,;"'@]+\.[^\s<>,;"'@]+)/.exec(raw);
  return plainMatch ? normalizeValidEmail(plainMatch[1]) : '';
}

function isAuthLossErrorCode(errCodeOrMsg = '', httpStatus = 0) {
  if (httpStatus === 401 || httpStatus === 403) return true;
  const s = String(errCodeOrMsg || '').toLowerCase();
  return (
    s.includes('invalid_grant')
    || s.includes('missing_refresh_token')
    || s.includes('gmail_token_refresh_failed')
    || s.includes('gmail_auth_revoked')
    || s.includes('reauth_required')
    || s.includes('oauth_secret_decrypt_failed')
    || s.includes('skipped_no_mailbox_cred')
    || s.includes('token_error')
    || s.includes('unauthorized')
  );
}

function collectAllowedSupplierIdentities({ supplier = null, item = null, thread = null } = {}) {
  const allowedEmails = new Set();
  const allowedDomains = new Set();

  const collectAddr = (val) => {
    if (!val) return;
    const list = Array.isArray(val) ? val : String(val).split(/[;,\r\n]+/);
    for (const raw of list) {
      const em = extractSingleEmailFromHeader(raw);
      if (!em || em.endsWith(COMPANY_DOMAIN) || MANDATORY_CC_SET.has(em)) continue;
      allowedEmails.add(em);
      const dom = em.split('@')[1] || '';
      if (dom && !FREE_WEBMAIL_DOMAINS.has(dom)) {
        allowedDomains.add(dom);
      }
    }
  };

  if (supplier && typeof supplier === 'object') {
    collectAddr(supplier.bookingEmail);
    collectAddr(supplier.bookingCcEmails);
    collectAddr(supplier.bookingCc);
    collectAddr(supplier.bookingCcText);
    collectAddr(supplier.alternateEmails);
    collectAddr(supplier.alternateBookingEmails);
    collectAddr(supplier.verifiedEmails);
    if (Array.isArray(supplier.verifiedDomains)) {
      for (const d of supplier.verifiedDomains) {
        const cleanDom = String(d || '').trim().toLowerCase().replace(/^@/, '');
        if (cleanDom && !FREE_WEBMAIL_DOMAINS.has(cleanDom)) allowedDomains.add(cleanDom);
      }
    }
  }
  if (item && typeof item === 'object') {
    collectAddr(item.verifiedSupplierEmail);
    collectAddr(item.bookingEmailOverride);
    collectAddr(item.bookingCcOverride);
    collectAddr(item.supplierCc);
  }
  if (thread && typeof thread === 'object') {
    collectAddr(thread.to);
    collectAddr(thread.cc);
    collectAddr(thread.verifiedSupplierEmails);
  }

  return { allowedEmails, allowedDomains };
}

function senderMatchesAllowedIdentities(senderEmail, { allowedEmails, allowedDomains }) {
  if (!senderEmail) return '';
  if (allowedEmails.has(senderEmail)) return 'exact_email';
  const senderDomain = senderEmail.split('@')[1] || '';
  if (senderDomain && !FREE_WEBMAIL_DOMAINS.has(senderDomain) && allowedDomains.has(senderDomain)) {
    return 'verified_domain';
  }
  return '';
}

function textContainsIsoDateStrict(rawText = '', isoDate = '') {
  const cleanIso = String(isoDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanIso)) return false;
  const [, yyyy, mm, dd] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanIso);
  const dNum = Number(dd);
  const mNum = Number(mm);
  const raw = String(rawText || '');
  const variants = [
    cleanIso,
    `${dd}/${mm}/${yyyy}`,
    `${dd}-${mm}-${yyyy}`,
    `${dd}.${mm}.${yyyy}`,
    `${dNum}/${mNum}/${yyyy}`,
    `${dNum}-${mNum}-${yyyy}`,
    `${dd}/${mm}`,
    `${dd}-${mm}`,
    `${dNum}/${mNum}`,
    `${dNum}-${mNum}`
  ];
  for (const v of variants) {
    const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<!\\d)${escaped}(?!\\d)`);
    if (re.test(raw)) return true;
  }
  return false;
}

function stripHonorificsFolded(rawName = '') {
  return foldVi(rawName)
    .replace(/^(?:anh|chi|co|chu|ong|ba|mr|mrs|ms|miss|dr)\.?\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDistinctivePhraseFold(raw = '') {
  return foldVi(raw)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function itemRoomLabelFold(it = null) {
  if (!it || typeof it !== 'object') return '';
  return extractDistinctivePhraseFold(
    it.roomName || it.roomLines?.[0]?.roomName || it.title || ''
  );
}

function itemSupplierLabelFold(it = null, supplier = null, thread = null) {
  return extractDistinctivePhraseFold(
    it?.supplierName || supplier?.name || thread?.supplierName || ''
  );
}

function isServiceItemOpenForMatch(it = null) {
  if (!it || typeof it !== 'object') return false;
  if (it.isDeleted === true) return false;
  const st = String(it.itemStatus || '').trim().toLowerCase();
  return st !== OPS_ITEM_STATUSES.CANCELLED && st !== 'deleted';
}

function isOrderOpenForMatch(ord = null) {
  if (!ord || typeof ord !== 'object') return true;
  if (ord.isDeleted === true || ord.isCancelled === true) return false;
  const st = String(ord.status || '').trim().toLowerCase();
  return st !== 'deleted' && st !== 'cancelled';
}

/**
 * Strict proof verifier for cross-thread inbound supplier replies (subject change / CC reply).
 * Requires:
 *   1) Verified supplier sender (already checked by caller)
 *   2) Exact `orderCode` match (single orderCode in email) OR exact `supplier + guestName + stayDates` match
 *   3) Exact service match & ZERO ambiguity against sibling items / other active orders
 * Fail-closed: returns `AMBIGUOUS_CROSS_THREAD_MATCH` or `CROSS_THREAD_SERVICE_MISMATCH` whenever uncertain.
 */
function verifyCrossThreadStrictProof(
  msg = {},
  {
    thread = null,
    supplier = null,
    item = null,
    order = null,
    senderEmail = '',
    senderMatchType = '',
    siblingItems = null,
    activeOrderItems = null
  } = {}
) {
  const plainHtml = String(msg.bodyHtml || '').replace(/<[^>]+>/g, ' ');
  const combinedRaw = `${String(msg.subject || '')}\n${String(msg.bodyText || '')}\n${plainHtml}`;
  const combinedFold = foldVi(combinedRaw);

  const targetOrderCode = String(order?.orderCode || thread?.orderCode || item?.orderCode || '').trim().toUpperCase();
  const targetItemId = String(item?.itemId || thread?.serviceItemId || thread?.itemId || '').trim();
  const mentionedOrders = [
    ...new Set((combinedRaw.match(/\bTIMES(?:BK|DVL|STD)\d{3,10}\b/gi) || []).map((x) => x.toUpperCase()))
  ];

  let hasOrderCodeMatch = false;
  if (mentionedOrders.length > 1) {
    return {
      verified: false,
      reason: 'AMBIGUOUS_CROSS_THREAD_MATCH',
      senderEmail,
      crossThread: true,
      mentionedOrders
    };
  }
  if (mentionedOrders.length === 1) {
    if (targetOrderCode && mentionedOrders[0] !== targetOrderCode) {
      return {
        verified: false,
        reason: 'CROSS_THREAD_DIFFERENT_ORDER_CODE',
        senderEmail,
        crossThread: true,
        mentionedOrders
      };
    }
    hasOrderCodeMatch = Boolean(targetOrderCode && mentionedOrders[0] === targetOrderCode);
  }

  const matchesGuestAndStayDates = (candItem, candOrder, candThread) => {
    const guestFold = stripHonorificsFolded(
      candOrder?.guestRepName || candThread?.guestRepName || candItem?.guestRepName || ''
    );
    if (!guestFold || guestFold.length < 3 || !combinedFold.includes(guestFold)) return false;
    const ci = String(candItem?.checkIn || candThread?.checkIn || candOrder?.checkIn || '').slice(0, 10);
    const co = String(candItem?.checkOut || candThread?.checkOut || candOrder?.checkOut || '').slice(0, 10);
    if (!ci || !textContainsIsoDateStrict(combinedRaw, ci)) return false;
    if (co && !textContainsIsoDateStrict(combinedRaw, co)) return false;
    return true;
  };

  const hasSupplierGuestStayDatesMatch = Boolean(
    senderMatchType && matchesGuestAndStayDates(item, order, thread)
  );

  if (!hasOrderCodeMatch && !hasSupplierGuestStayDatesMatch) {
    return {
      verified: false,
      reason: 'CROSS_THREAD_PROOF_INSUFFICIENT',
      senderEmail,
      crossThread: true
    };
  }

  // Exact service check on target item (reject explicit check-in date contradiction or service type mismatch)
  const targetCi = String(item?.checkIn || thread?.checkIn || order?.checkIn || '').slice(0, 10);
  const targetCo = String(item?.checkOut || thread?.checkOut || order?.checkOut || '').slice(0, 10);
  if (targetCi && detectExplicitCheckInDateMismatch(combinedRaw, targetCi)) {
    return {
      verified: false,
      reason: 'CROSS_THREAD_SERVICE_MISMATCH',
      senderEmail,
      crossThread: true
    };
  }

  const targetServiceType = String(item?.serviceType || '').trim().toLowerCase();
  const targetSupFold = itemSupplierLabelFold(item, supplier, thread);
  const targetRoomFold = itemRoomLabelFold(item);
  const nonRoomTypes = new Set(['flight', 'transfer', 'ticket', 'tour']);
  if (
    nonRoomTypes.has(targetServiceType)
    && /(?:mã\s*đặt\s*phòng|room\s*confirmation|hạng\s*phòng|check[\s-]*in\s*phòng)/iu.test(combinedRaw)
    && (!targetSupFold || !combinedFold.includes(targetSupFold))
  ) {
    return {
      verified: false,
      reason: 'CROSS_THREAD_SERVICE_MISMATCH',
      senderEmail,
      crossThread: true
    };
  }

  const targetSupplierCode = cleanOpsDocId(item?.supplierCode || thread?.supplierCode || '', 40).toUpperCase();
  const targetDatesMatch = Boolean(
    targetCi && textContainsIsoDateStrict(combinedRaw, targetCi)
    && (!targetCo || textContainsIsoDateStrict(combinedRaw, targetCo))
  );
  const targetRoomMatch = Boolean(targetRoomFold && targetRoomFold.length >= 4 && combinedFold.includes(targetRoomFold));
  const targetSupNameMatch = Boolean(targetSupFold && targetSupFold.length >= 4 && combinedFold.includes(targetSupFold));

  // Sibling items on the SAME order: enforce exact service disambiguation (Fail-Closed on multi-service ambiguity/mismatch)
  const openSiblings = (Array.isArray(siblingItems) ? siblingItems : [])
    .filter((sib) => sib && sib.itemId && sib.itemId !== targetItemId && isServiceItemOpenForMatch(sib));

  for (const sib of openSiblings) {
    const sibSupplierCode = cleanOpsDocId(sib.supplierCode || '', 40).toUpperCase();
    const sibIdentities = collectAllowedSupplierIdentities({ item: sib });
    const sibMatchesSender = Boolean(
      (targetSupplierCode && sibSupplierCode && sibSupplierCode === targetSupplierCode)
      || senderMatchesAllowedIdentities(senderEmail, sibIdentities)
    );
    const sibCi = String(sib.checkIn || '').slice(0, 10);
    const sibCo = String(sib.checkOut || '').slice(0, 10);
    const sibDatesMatch = Boolean(
      sibCi && textContainsIsoDateStrict(combinedRaw, sibCi)
      && (!sibCo || textContainsIsoDateStrict(combinedRaw, sibCo))
    );
    const sibRoomFold = itemRoomLabelFold(sib);
    const sibSupFold = itemSupplierLabelFold(sib);
    const sibRoomMatch = Boolean(sibRoomFold && sibRoomFold.length >= 4 && combinedFold.includes(sibRoomFold));
    const sibSupNameMatch = Boolean(sibSupFold && sibSupFold.length >= 4 && combinedFold.includes(sibSupFold));

    if (!sibMatchesSender) {
      // Email explicitly names another sibling's supplier/room and NOT target's -> service mismatch!
      if ((sibSupNameMatch && !targetSupNameMatch) || (sibRoomMatch && !targetRoomMatch)) {
        return {
          verified: false,
          reason: 'CROSS_THREAD_SERVICE_MISMATCH',
          senderEmail,
          crossThread: true
        };
      }
      continue;
    }

    // Same supplier sibling on the same order -> MUST be uniquely disambiguated by room or dates!
    const targetUniquelyWins = (
      (targetRoomMatch && !sibRoomMatch)
      || (targetDatesMatch && !sibDatesMatch)
    );
    const sibUniquelyWins = (
      (sibRoomMatch && !targetRoomMatch)
      || (sibDatesMatch && !targetDatesMatch)
    );
    if (sibUniquelyWins && !targetUniquelyWins) {
      return {
        verified: false,
        reason: 'CROSS_THREAD_SERVICE_MISMATCH',
        senderEmail,
        crossThread: true
      };
    }
    if (!targetUniquelyWins) {
      return {
        verified: false,
        reason: 'AMBIGUOUS_CROSS_THREAD_MATCH',
        senderEmail,
        crossThread: true,
        ambiguousItemIds: [targetItemId, sib.itemId]
      };
    }
  }

  // Other active orders/items (e.g., 2 active orders with same supplier + guest + stayDates when email has no orderCode)
  const otherActives = (Array.isArray(activeOrderItems) ? activeOrderItems : []).filter((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const candItem = entry.item || entry;
    const candOrder = entry.order || null;
    const candItemId = String(candItem?.itemId || entry.thread?.serviceItemId || entry.thread?.itemId || '').trim();
    const candOrderCode = String(candOrder?.orderCode || entry.thread?.orderCode || candItem?.orderCode || '').trim().toUpperCase();
    if (candItemId && candItemId === targetItemId) return false;
    if (candOrderCode && candOrderCode === targetOrderCode && !candItemId) return false;
    if (!isServiceItemOpenForMatch(candItem) || !isOrderOpenForMatch(candOrder)) return false;
    return true;
  });

  if (!hasOrderCodeMatch && otherActives.length > 0) {
    for (const entry of otherActives) {
      const candItem = entry.item || entry;
      const candOrder = entry.order || null;
      const candThread = entry.thread || null;
      const candSupplier = entry.supplier || null;
      const candIdentities = collectAllowedSupplierIdentities({
        supplier: candSupplier,
        item: candItem,
        thread: candThread
      });
      const candSupCode = cleanOpsDocId(candItem?.supplierCode || candThread?.supplierCode || '', 40).toUpperCase();
      const candMatchesSender = Boolean(
        (targetSupplierCode && candSupCode && candSupCode === targetSupplierCode)
        || senderMatchesAllowedIdentities(senderEmail, candIdentities)
      );
      if (!candMatchesSender) continue;
      if (matchesGuestAndStayDates(candItem, candOrder, candThread)) {
        return {
          verified: false,
          reason: 'AMBIGUOUS_CROSS_THREAD_MATCH',
          senderEmail,
          crossThread: true,
          ambiguousOrderCodes: [
            targetOrderCode,
            String(candOrder?.orderCode || candThread?.orderCode || candItem?.orderCode || '').trim().toUpperCase()
          ].filter(Boolean)
        };
      }
    }
  }

  return {
    verified: true,
    matchType: senderMatchType,
    senderEmail,
    crossThread: true,
    crossThreadProof: hasOrderCodeMatch ? 'order_code' : 'supplier_guest_stay_dates'
  };
}

/**
 * M19.1 #1 & Đề 16: Strict NCC sender + Gmail thread verification (Fail-Closed).
 * Matches inbound `From` against verified supplier bookingEmail / bookingCcEmails / alternateEmails /
 * corporate domain (never free webmail domain!) OR verified supplier recipient on this exact thread.
 * When `allowCrossThreadMatch: true`, also accepts replies from another Gmail thread (subject change / CC reply)
 * ONLY with strict proof: verified sender + (exact `orderCode` OR exact `supplier + guestName + stayDates`)
 * + exact service match with zero multi-item/multi-order ambiguity.
 */
export function verifySupplierInboundSenderAndThread(
  msg = {},
  {
    thread = null,
    supplier = null,
    item = null,
    order = null,
    dataEnv = 'pilot',
    allowCrossThreadMatch = false,
    siblingItems = null,
    activeOrderItems = null
  } = {}
) {
  const senderEmail = extractSingleEmailFromHeader(msg.from || '');
  const expectedThreadId = String(thread?.gmailThreadId || '').trim();
  const msgThreadId = String(msg.gmailThreadId || '').trim();
  const isCrossThread = Boolean(expectedThreadId && msgThreadId && msgThreadId !== expectedThreadId);

  if (isCrossThread && !allowCrossThreadMatch) {
    return {
      verified: false,
      reason: 'THREAD_ID_MISMATCH',
      senderEmail,
      expectedThreadId,
      actualThreadId: msgThreadId
    };
  }

  if (!senderEmail) {
    return { verified: false, reason: 'MISSING_SENDER_EMAIL', senderEmail: '' };
  }

  // Never treat internal company emails as supplier confirmation
  if (senderEmail.endsWith(COMPANY_DOMAIN) || MANDATORY_CC_SET.has(senderEmail)) {
    return { verified: false, reason: 'INTERNAL_COMPANY_SENDER', senderEmail };
  }

  // Simulated Pilot threads on pilot env allow the dedicated synthetic pilot NCC sender
  if (!isCrossThread && dataEnv === 'pilot' && isSimulatedThread(thread) && senderEmail === 'ncc.pilot@pilot-supplier.invalid') {
    return { verified: true, matchType: 'pilot_simulated', senderEmail };
  }

  const identities = collectAllowedSupplierIdentities({ supplier, item, thread });
  if (identities.allowedEmails.size === 0 && identities.allowedDomains.size === 0) {
    return { verified: false, reason: 'NO_VERIFIED_SUPPLIER_EMAIL', senderEmail };
  }

  const senderMatchType = senderMatchesAllowedIdentities(senderEmail, identities);
  if (!senderMatchType) {
    return {
      verified: false,
      reason: 'UNTRUSTED_SENDER',
      senderEmail,
      allowedEmails: [...identities.allowedEmails]
    };
  }

  if (isCrossThread) {
    return verifyCrossThreadStrictProof(msg, {
      thread,
      supplier,
      item,
      order,
      senderEmail,
      senderMatchType,
      siblingItems,
      activeOrderItems
    });
  }

  return { verified: true, matchType: senderMatchType, senderEmail };
}

/**
 * Normalizes space-separated explicit labels & clause-level other-booking references before
 * invoking pure `extractSupplierCodeCandidates` (preserving exact casing and leading zeros).
 */
function prepareSupplierTextForExtraction(rawText = '', rawHtml = '', serviceContext = {}) {
  const stripped = stripEmailQuotedAndNoiseDetailed(rawText, rawHtml);
  let text = stripped.latestText || '';
  if (!text) return { preparedText: '', cleanedLatest: '', stripped };

  // 1) Convert clause-level "xếp gần nhóm booking <CODE>" / "gần booking <CODE>" (Đề 08)
  //    into explicit referenced-other-booking phrasing so opsCodeExtractor demotes it cleanly.
  text = text.replace(
    /((?:xếp\s*gần|gần(?:\s*nhóm)?|ghép\s*gần|cùng\s*tầng\s*với|liên\s*kết\s*với)\s+(?:nhóm\s+)?)(booking|mã\s*đặt\s*phòng|code)\s*[:：#\-]?\s*([A-Za-z0-9][A-Za-z0-9\-/]{2,24})/giu,
    (_m, pre, lbl, code) => `${pre}tham chiếu other booking ${lbl}: ${code}`
  );

  // 2) For Đề 07 ("Code 100001 hiện còn 1 villa của Khách A. Em xin xác nhận booking dưới đây: Confirmation number 100002; Guest Khách B"):
  //    If a clause explicitly mentions another guest ("của Khách X") different from target guestName, mark it as other booking ref.
  const targetGuestFold = foldVi(serviceContext?.guestName || serviceContext?.guestRepName || '');
  if (targetGuestFold && targetGuestFold.length >= 3) {
    text = text.replace(
      /\b(code|mã|booking)\s*[:：#\-]?\s*([A-Za-z0-9][A-Za-z0-9\-/]*\d[A-Za-z0-9\-/]*)([^.\n]{0,80}?\bcủa\s+)([^\n.;,]{2,40})/giu,
      (full, lbl, code, mid, otherGuest) => {
        const otherFold = foldVi(otherGuest);
        if (otherFold && !otherFold.includes(targetGuestFold) && !targetGuestFold.includes(otherFold)) {
          return `tham chiếu other booking ${lbl}: ${code}${mid}${otherGuest}`;
        }
        return full;
      }
    );
  }

  // 3) Normalize space-separated explicit labels ("Confirmation number 100002", "Mã đặt phòng khách sạn 5051001",
  //    "Mã đặt phòng BK1376875", "Em xác nhận booking BK1376875", "Gửi code BK1376875",
  //    "Hotel confirmation number 009876", "new confirmation 222222", "Confirmed code 123456")
  //    ONLY when followed by whitespace + digit-bearing code token or `Party <digits>`.
  const spaceLabelRe = /\b(mã\s*xác\s*nhận\s*đặt\s*phòng|mã\s*đặt\s*phòng\s*khách\s*sạn|mã\s*đặt\s*phòng|mã\s*xác\s*nhận\s*booking|mã\s*booking|code\s*đặt\s*phòng|gửi\s*(?:lại\s*)?(?:code(?:\s*(?:đặt\s*phòng|booking|xác\s*nhận))?|xác\s*nhận(?:\s*(?:đặt\s*phòng|booking|phòng))?)|(?:đã\s*)?xác\s*nhận\s*(?:đặt\s*phòng|booking|phòng)|mã\s*xác\s*nhận|mã\s*đơn\s*hàng\s*khách\s*sạn|hotel\s*confirmation\s*(?:number|no\.?|code|ref\.?)|booking\s*confirmation\s*(?:number|no\.?|code|ref\.?)|new\s*confirmation(?:\s*(?:number|no\.?|code))?|confirmed\s*code|confirmation\s*(?:number|no\.?|code|ref\.?|id)|reservation\s*(?:number|no\.?|code|ref\.?|id)|booking\s*(?:number|no\.?|code|ref\.?|reference|id)|hotel\s*ref\.?|pnr)\s+(?=(?:Party\s+\d|[A-Za-z0-9][A-Za-z0-9\-/]*\d))/giu;
  text = text.replace(spaceLabelRe, (full, label) => {
    // Normalize "new confirmation" -> "new confirmation code:" so Group A catches Đề 17 cleanly!
    if (/^new\s*confirmation$/i.test(label.trim())) {
      return 'new confirmation code: ';
    }
    return `${label}: `;
  });

  // 4) Also normalize bare "Code 100001" when followed by digit token (so Group B sees it for Đề 07/16)
  text = text.replace(/\b(code)\s+(?=(?:Party\s+\d|[A-Za-z0-9][A-Za-z0-9\-/]*\d))/gi, '$1: ');

  return { preparedText: text, cleanedLatest: stripped.latestText, stripped };
}

const CONDITIONAL_CONFIRM_CUE_RE = /(?:hạn\s*thanh\s*toán|payment\s*deadline|deposit\s*deadline|cấn\s*trừ|commit|trong\s*vòng\s*\d+\s*h|\b24h\b|\b48h\b|có\s*điều\s*kiện|conditional|giữ\s*phòng\s*đến|release\s*(?:date|time)|auto[\s-]*release)/iu;

function detectExplicitCheckInDateMismatch(text = '', expectedIso = '') {
  const cleanIso = String(expectedIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanIso)) return false;
  const [, yyyy, mm, dd] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanIso);
  const dNum = Number(dd);
  const mNum = Number(mm);
  const expectedVariants = [
    cleanIso,
    `${dd}/${mm}/${yyyy}`,
    `${dd}-${mm}-${yyyy}`,
    `${dd}/${mm}`,
    `${dNum}/${mNum}/${yyyy}`,
    `${dNum}/${mNum}`
  ];
  const raw = String(text || '');
  if (expectedVariants.some((v) => raw.includes(v))) return false;

  // Check explicit full-date check-in first (DD/MM/YYYY or YYYY-MM-DD)
  const fullCi = /(?:nh[aậ]n\s*ph[oò]ng|check[\s-]*in|\bci\b)\s*[:\-]?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{4}-\d{2}-\d{2})/i.exec(raw);
  if (fullCi) {
    const found = fullCi[1].replace(/-/g, '/');
    let normIso = '';
    if (/^\d{4}\/\d{2}\/\d{2}$/.test(found)) {
      normIso = found.replace(/\//g, '-');
    } else {
      const p = found.split('/');
      if (p.length === 3) normIso = `${p[2]}-${p[1].padStart(2, '0')}-${p[0].padStart(2, '0')}`;
    }
    if (normIso && normIso !== cleanIso) return true;
  }

  // Also check explicit yearless check-in (e.g. "CI 12/01" or "Check in 1/1")
  const shortCi = /(?:nh[aậ]n\s*ph[oò]ng|check[\s-]*in|\bci\b)\s*[:\-]?\s*(\d{1,2})[/-](\d{1,2})(?![/-]\d)/i.exec(raw);
  if (shortCi) {
    const foundD = Number(shortCi[1]);
    const foundM = Number(shortCi[2]);
    if (foundD >= 1 && foundD <= 31 && foundM >= 1 && foundM <= 12) {
      if (foundD !== dNum || foundM !== mNum) return true;
    }
  }
  return false;
}

function filterConfirmationAttachments(attachments = []) {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const eligible = [];
  for (const att of attachments) {
    if (!att || typeof att !== 'object') continue;
    const mime = String(att.mimeType || '').toLowerCase();
    const filename = String(att.filename || '').trim();
    const size = Math.max(0, Number(att.size) || 0);
    const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(filename);
    const isImg = mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp' || /\.(?:png|jpe?g|webp)$/i.test(filename);
    if (!isPdf && !isImg) continue;
    // Skip decorative logos, icons, banners, QR, UNC receipts
    if (DECORATIVE_OR_NON_CONFIRM_FILENAME_RE.test(filename)) continue;
    if (att.isInline && !CONFIRMATION_FILENAME_HINT_RE.test(filename)) continue;
    // Skip tiny inline/decorative icons (< 4KB) when size is known
    if (isImg && size > 0 && size < 4096 && !CONFIRMATION_FILENAME_HINT_RE.test(filename)) continue;
    eligible.push({
      ...att,
      isPdf,
      isImg
    });
  }
  // Prioritize PDFs before images
  eligible.sort((a, b) => (a.isPdf === b.isPdf ? 0 : (a.isPdf ? -1 : 1)));
  return eligible;
}

/**
 * Full 6-stage analysis of ONE single inbound supplier message (latest unprocessed message ONLY).
 * Preserves exact casing, leading zeros, hyphens/slashes, and "Party 1234567".
 */
export function analyzeSupplierInboundMessage(
  msg = {},
  { order = null, item = null, thread = null, supplier = null, sourceAttachment = null } = {}
) {
  const orderCode = String(order?.orderCode || thread?.orderCode || '').trim().toUpperCase();
  const existingCode = String(item?.supplierCodeRef || '').trim(); // EXACT casing preserved!
  const serviceContext = {
    guestName: String(order?.guestRepName || thread?.guestRepName || item?.guestRepName || '').trim(),
    roomName: String(item?.roomName || item?.roomLines?.[0]?.roomName || thread?.roomName || '').trim(),
    hotelName: String(item?.supplierName || item?.title || thread?.supplierName || supplier?.name || '').trim(),
    checkIn: String(item?.checkIn || thread?.checkIn || order?.checkIn || '').slice(0, 10),
    checkOut: String(item?.checkOut || thread?.checkOut || order?.checkOut || '').slice(0, 10)
  };
  const nccStripPartyPrefix = Boolean(supplier?.stripPartyPrefix === true || supplier?.codeRules?.stripPartyPrefix === true);

  const { preparedText, cleanedLatest, stripped } = prepareSupplierTextForExtraction(
    msg.bodyText || '',
    msg.bodyHtml || '',
    serviceContext
  );
  const subject = String(msg.subject || '').trim();

  // Extract from prepared body + subject via Wave 0 pure module
  const extracted = extractSupplierCodeCandidates(preparedText, '', subject, {
    orderCode,
    existingCode,
    serviceContext,
    nccStripPartyPrefix
  });

  // Also run body-only extraction so we can detect Subject-Only unverified codes (Đề 12!)
  const bodyOnlyExtracted = extractSupplierCodeCandidates(preparedText, '', '', {
    orderCode,
    existingCode,
    serviceContext,
    nccStripPartyPrefix
  });

  const conditionalMatch = CONDITIONAL_CONFIRM_CUE_RE.exec(cleanedLatest);
  const conditionalConfirmation = Boolean(conditionalMatch);
  const conditionalNote = conditionalConfirmation
    ? sanitizeOpsText(
        (cleanedLatest.split('\n').find((ln) => CONDITIONAL_CONFIRM_CUE_RE.test(ln)) || cleanedLatest).slice(0, 200),
        200
      )
    : '';

  // Attached supplier vouchers blocklist
  const attachedVoucherSet = new Set();
  const rawVouchers = [
    ...(Array.isArray(item?.supplierVouchers) ? item.supplierVouchers : []),
    ...(Array.isArray(item?.attachedSupplierVouchers) ? item.attachedSupplierVouchers : []),
    ...(Array.isArray(item?.supplierVoucherCodes) ? item.supplierVoucherCodes : [])
  ];
  for (const v of rawVouchers) {
    const codeStr = typeof v === 'string' ? v : (v?.code || v?.voucherCode || v?.voucherNumber || '');
    const norm = String(codeStr || '').trim().toUpperCase();
    if (norm) attachedVoucherSet.add(norm);
  }

  // Filter out attached vouchers from candidates (preserve exact casing!)
  const keptCandidates = [];
  const rejected = [...(extracted.rejectedCandidates || [])];
  for (const cand of (extracted.candidates || [])) {
    const exact = String(cand || '').trim();
    if (!exact) continue;
    const upper = exact.toUpperCase();
    if (attachedVoucherSet.has(upper) || (orderCode && upper === orderCode)) {
      rejected.push({ code: exact, reason: 'ATTACHED_VOUCHER_OR_OWN_ORDER' });
      continue;
    }
    keptCandidates.push(exact);
  }

  let bestCode = extracted.bestCode && keptCandidates.includes(extracted.bestCode)
    ? extracted.bestCode
    : (keptCandidates.length === 1 && !extracted.ambiguous ? keptCandidates[0] : '');

  // Subject-Only Guard (Đề 12): If code only appears in Subject and NOT in cleaned body/attachment -> HOLD_PENDING!
  let subjectOnlyUnverified = false;
  if (bestCode && !bodyOnlyExtracted.bestCode && !cleanedLatest.includes(bestCode)) {
    subjectOnlyUnverified = true;
    bestCode = '';
  }

  // Cross-order mismatch guard (different TIMESBK* order code in body)
  const mentionedOrders = (cleanedLatest.match(/\bTIMES(?:BK|DVL|STD)\d{3,10}\b/gi) || []).map((x) => x.toUpperCase());
  const uniqueMentionedOrders = [...new Set(mentionedOrders)];
  let contextMismatch = false;
  let mismatchReason = '';
  if (orderCode && uniqueMentionedOrders.length > 0 && !uniqueMentionedOrders.includes(orderCode)) {
    contextMismatch = true;
    mismatchReason = 'DIFFERENT_ORDER_CODE';
  }
  if (!contextMismatch && detectExplicitCheckInDateMismatch(cleanedLatest, serviceContext.checkIn)) {
    contextMismatch = true;
    mismatchReason = 'CHECKIN_DATE_MISMATCH';
  }
  if (contextMismatch) {
    bestCode = '';
  }

  // Determine recommendedAction & confirmationClarity cleanly
  let recommendedAction = extracted.recommendedAction || 'HOLD_PENDING';
  let confirmationClarity = 'none';
  let conflictWithExisting = false;

  if (extracted.intent === SUPPLIER_EMAIL_INTENTS.CANCEL_OR_HOLD) {
    recommendedAction = extracted.recommendedAction || 'ALERT_CANCEL_REVIEW';
    confirmationClarity = 'none';
    bestCode = '';
  } else if (extracted.intent === SUPPLIER_EMAIL_INTENTS.PAYMENT_RECEIPT) {
    recommendedAction = 'IGNORE_PAYMENT_ONLY';
    confirmationClarity = 'none';
    bestCode = '';
  } else if (extracted.intent === SUPPLIER_EMAIL_INTENTS.AVAILABILITY_OR_QUOTE) {
    recommendedAction = 'HOLD_PENDING';
    confirmationClarity = 'none';
    bestCode = '';
  } else if (bestCode) {
    confirmationClarity = 'clear';
    if (existingCode && existingCode !== bestCode) {
      conflictWithExisting = true;
      recommendedAction = 'ALERT_CONFLICT_KEEP_EXISTING';
    } else {
      recommendedAction = 'SUGGEST_CODE';
    }
  } else if (keptCandidates.length > 0 || contextMismatch || subjectOnlyUnverified || extracted.ambiguous) {
    confirmationClarity = 'ambiguous';
    recommendedAction = 'HOLD_PENDING';
  }

  return {
    intent: extracted.intent,
    recommendedAction,
    candidates: keptCandidates,
    rejectedCandidates: rejected,
    bestCode,
    confidence: bestCode ? (extracted.confidence || 'high') : (confirmationClarity === 'ambiguous' ? 'ambiguous' : 'none'),
    confirmationClarity,
    ambiguous: Boolean(extracted.ambiguous || subjectOnlyUnverified),
    multipleFound: keptCandidates.length > 1,
    conflictWithManual: Boolean(existingCode && bestCode && existingCode !== bestCode),
    conflictWithExisting,
    keepExistingCode: conflictWithExisting ? existingCode : '',
    contextMismatch,
    mismatchReason: mismatchReason || (subjectOnlyUnverified ? 'SUBJECT_ONLY_UNVERIFIED' : ''),
    conditionalConfirmation,
    conditionalNote,
    evidenceSnippet: sanitizeOpsText(extracted.evidenceSnippet || cleanedLatest.slice(0, 220), 260),
    latestText: cleanedLatest,
    hadQuotedHistory: Boolean(stripped.hadQuotedHistory),
    sourceAttachment: sourceAttachment || null
  };
}

function bytesToHex(buf) {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bytesToHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

function timingSafeEqualStr(a, b) {
  const x = String(a || '');
  const y = String(b || '');
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

/**
 * Verify Apps Script webhook HMAC BEFORE any Firebase actor resolution.
 * Signed message = `${timestamp}.${rawBody}` (header mode) or `${timestamp}.${JSON(body without gasSignature)}` (body mode).
 */
export async function verifyGasWebhookSignature({ env, request, rawBody, body, nowMs = Date.now() }) {
  const secret = String(env?.OPS_GAS_WEBHOOK_SECRET || '').trim();
  if (!secret) return { ok: false, status: 503, error: 'GAS_WEBHOOK_NOT_CONFIGURED' };

  const headerSig = String(request?.headers?.get?.('X-TT-Gas-Signature') || '').trim();
  const headerTs = String(request?.headers?.get?.('X-TT-Gas-Timestamp') || '').trim();
  const bodySig = String(body?.gasSignature || '').trim();
  const bodyTs = String(body?.gasTimestamp || '').trim();

  let provided = '';
  let tsRaw = '';
  let message = '';
  if (headerSig && headerTs) {
    provided = headerSig;
    tsRaw = headerTs;
    message = `${headerTs}.${rawBody}`;
  } else if (bodySig && bodyTs) {
    const { gasSignature: _omit, ...unsigned } = body || {};
    void _omit;
    provided = bodySig;
    tsRaw = bodyTs;
    message = `${bodyTs}.${JSON.stringify(unsigned)}`;
  } else {
    return { ok: false, status: 401, error: 'GAS_SIGNATURE_MISSING', reason: 'GAS_SIGNATURE_MISSING' };
  }

  const tsNum = Number(tsRaw);
  if (!Number.isFinite(tsNum) || tsNum <= 0) {
    return { ok: false, status: 401, error: 'GAS_TIMESTAMP_SKEW', reason: 'GAS_TIMESTAMP_SKEW' };
  }
  const tsSec = tsNum > 1e12 ? Math.floor(tsNum / 1000) : Math.floor(tsNum);
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - tsSec) > GAS_REPLAY_WINDOW_SEC) {
    return { ok: false, status: 401, error: 'GAS_TIMESTAMP_SKEW', reason: 'GAS_TIMESTAMP_SKEW' };
  }

  const expected = await hmacSha256Hex(secret, message);
  const normalized = provided.toLowerCase().replace(/^sha256=/, '');
  if (!timingSafeEqualStr(expected, normalized)) {
    return { ok: false, status: 401, error: 'GAS_SIGNATURE_INVALID', reason: 'GAS_SIGNATURE_INVALID' };
  }
  return { ok: true };
}

function buildGmailWebUrl(gmailThreadId) {
  const id = String(gmailThreadId || '').trim();
  if (!id || id.startsWith('pilot_thr_')) return '';
  return `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(id)}`;
}

function resolveItemCodeSource(item) {
  if (!item || !String(item.supplierCodeRef || '').trim()) return '';
  const src = String(item.codeSource || item.supplierCodeSource || '').trim().toLowerCase();
  return src === 'email_suggested' || src === 'email_auto' ? 'email_suggested' : 'manual';
}

function canActorAccessPendingThread(actor, thread, opts = {}) {
  if (!actor || !thread) return false;
  const normalized = {
    ...thread,
    createdByEmail: thread.createdByEmail || thread.actualActorLoginEmail || ''
  };
  return canActorViewScopedRecord(actor, normalized, opts);
}

function isSimulatedThread(thread) {
  return thread?.deliveryMode === 'PILOT_SIMULATED' || String(thread?.gmailThreadId || '').startsWith('pilot_thr_');
}

function isPendingAttachThread(thread) {
  return thread?.pendingAttach === true && !thread?.attachedOrderCode;
}

function normalizeStoredInboundMessages(thread) {
  const list = Array.isArray(thread?.messages) ? thread.messages : [];
  return list
    .filter((m) => m && m.direction === 'inbound')
    .map((m) => ({
      gmailMessageId: String(m.gmailMessageId || ''),
      from: String(m.from || ''),
      subject: String(m.subject || ''),
      bodyText: String(m.bodyText || ''),
      snippet: String(m.snippet || m.bodyText || '').slice(0, 300),
      internalDateMs: Number(m.internalDateMs) || Date.parse(m.receivedAt || '') || 0
    }));
}

function buildSimulatedPilotReply(thread, spec, nowIso) {
  const src = spec && typeof spec === 'object' ? spec : {};
  const forcedCode = sanitizeOpsText(src.supplierCode || src.code || '', 24).toUpperCase();
  let text = String(src.replyText || '').trim();
  if (!text) {
    const code = forcedCode || `PLT${String(Math.floor(100000 + Math.random() * 900000))}`;
    text = `Dear Times Travel,\nMã xác nhận: ${code}\nTrân trọng.`;
  } else if (forcedCode && !text.toUpperCase().includes(forcedCode)) {
    text = `${text}\nMã xác nhận: ${forcedCode}`;
  }
  const nowMs = Date.now();
  return {
    direction: 'inbound',
    kind: 'supplier_reply',
    deliveryMode: 'PILOT_SIMULATED',
    simulated: true,
    gmailMessageId: `pilot_in_${nowMs}_${Math.random().toString(36).slice(2, 8)}`,
    gmailThreadId: thread.gmailThreadId || '',
    from: 'ncc.pilot@pilot-supplier.invalid',
    to: thread.senderCompanyEmail || '',
    subject: sanitizeOpsText(`Re: ${thread.subject || 'Booking'}`, 300),
    bodyText: text,
    snippet: text.slice(0, 300),
    receivedAt: nowIso,
    internalDateMs: nowMs
  };
}

function buildWatchDoc({
  dataEnv,
  threadDocId,
  orderCode = '',
  itemId = '',
  serviceItemId = '',
  salesEmail = '',
  supplierName = '',
  guestRepName = '',
  checkIn = '',
  checkOut = '',
  roomName = '',
  gmailThreadId = '',
  lastRfcMessageId = '',
  references = '',
  to = '',
  cc = [],
  senderCompanyEmail = '',
  supplierCode = '',
  pendingAttach = false,
  simulated = false,
  nowIso
}) {
  const env = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanItemId = String(serviceItemId || itemId || '');
  const cleanCheckOut = String(checkOut || '').slice(0, 10);
  return {
    docId: buildGasWatchIndexDocId(env, threadDocId),
    kind: 'booking_thread_watch',
    dataEnv: env,
    threadDocId,
    orderCode,
    itemId: cleanItemId,
    serviceItemId: cleanItemId,
    salesEmail: normalizeValidEmail(salesEmail),
    supplierName: sanitizeOpsText(supplierName || '', 160),
    guestRepName: sanitizeOpsText(guestRepName || '', 120),
    checkIn: String(checkIn || '').slice(0, 10),
    checkOut: cleanCheckOut,
    roomName: sanitizeOpsText(roomName || '', 120),
    gmailThreadId,
    lastRfcMessageId: String(lastRfcMessageId || ''),
    references: String(references || ''),
    to: sanitizeOpsText(Array.isArray(to) ? to.join(', ') : String(to || ''), 300),
    cc: Array.isArray(cc) ? cc.slice(0, 20) : normalizeEmailList(cc),
    senderCompanyEmail,
    supplierCode,
    pendingAttach: Boolean(pendingAttach),
    simulated: Boolean(simulated),
    watchStatus: 'waiting_reply',
    lastPolledAt: '',
    lastProcessedMessageId: '',
    lastProcessedInternalDateMs: 0,
    processedMessageIds: [],
    watchExpiresAt: computePostConfirmWatchExpiresAt(cleanCheckOut),
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

/**
 * Best-effort watch index write (OUTSIDE any Gmail send transaction). NEVER throws; logs + retries once.
 */
async function writeGasWatchIndexBestEffort(env, saToken, fetcher, watchInput) {
  const doc = buildWatchDoc({ ...watchInput, nowIso: watchInput.nowIso || new Date().toISOString() });
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await fsPatchDoc(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, doc.docId, doc, null, fetcher);
      return true;
    } catch (err) {
      console.warn(
        `[ops-email] writeGasWatchIndexBestEffort failed (attempt ${attempt}/2, docId=${doc.docId}, orderCode=${doc.orderCode}):`,
        err?.message || String(err)
      );
    }
  }
  return false;
}

function buildLightWatchPatch(dataEnv, threadDocId, fields) {
  const env = dataEnv === 'live' ? 'live' : 'pilot';
  const data = {
    docId: buildGasWatchIndexDocId(env, threadDocId),
    kind: 'booking_thread_watch',
    dataEnv: env,
    threadDocId,
    ...fields
  };
  return { collection: OPS_COLLECTIONS.LOOKUP_INDEX, docId: data.docId, data, mask: Object.keys(data) };
}

const INTERNAL_VOUCHER_CODE_RE = /^(?:TIMES(?:BK|DVL|STD)[A-Z0-9]*|PT\d+|PC\d+|PTC\d+|DNC\d+|VOUCHER[A-Z0-9\-/]*|VC\d+|UNC[A-Z0-9\-]*|GD\d+|BG\d+|NCC-?\d+|HD\d+)$/i;

/**
 * Strictly filter supplier CODE candidates for an exact service item:
 *   - Reject internal/voucher codes (TIMESBK*, PT*, PC*, DNC*, VOUCHER*, UNC*, attached voucher numbers)
 *   - Detect explicit cross-order mismatch (e.g. reply cites a different TIMESBK orderCode)
 *   - Verify strict context binding against exact itemId / NCC / guest / CI-CO / room
 */
export function filterSupplierCodeSuggestionForItem(rawSuggestion = {}, combinedInboundText = '', { order = null, item = null, thread = null } = {}) {
  const text = String(combinedInboundText || '');
  const orderCode = String(order?.orderCode || thread?.orderCode || '').trim().toUpperCase();
  const attachedVoucherSet = new Set();
  const rawVouchers = [
    ...(Array.isArray(item?.supplierVouchers) ? item.supplierVouchers : []),
    ...(Array.isArray(item?.attachedSupplierVouchers) ? item.attachedSupplierVouchers : []),
    ...(Array.isArray(item?.supplierVoucherCodes) ? item.supplierVoucherCodes : [])
  ];
  for (const v of rawVouchers) {
    const codeStr = typeof v === 'string' ? v : (v?.code || v?.voucherCode || v?.voucherNumber || '');
    const norm = String(codeStr || '').trim().toUpperCase();
    if (norm) attachedVoucherSet.add(norm);
  }

  const rawCandidates = Array.isArray(rawSuggestion.candidates) ? rawSuggestion.candidates : [];
  const filtered = [];
  const rejected = [];
  for (const rawCand of rawCandidates) {
    const cand = String(rawCand || '').trim(); // Preserve EXACT casing & leading zeros!
    const candUpper = cand.toUpperCase();
    if (!cand) continue;
    if (
      candUpper === orderCode
      || INTERNAL_VOUCHER_CODE_RE.test(candUpper)
      || /^OTA\d+$/i.test(candUpper)
      || /^TET\d+$/i.test(candUpper)
      || /^SWIFT/i.test(candUpper)
      || /^BANK[A-Z0-9]{2,}$/i.test(candUpper)
      || attachedVoucherSet.has(candUpper)
    ) {
      rejected.push(cand);
      continue;
    }
    if (!filtered.includes(cand)) filtered.push(cand);
  }

  const mentionedOrders = (text.match(/\bTIMES(?:BK|DVL|STD)\d{3,10}\b/gi) || []).map((x) => x.toUpperCase());
  const uniqueMentionedOrders = [...new Set(mentionedOrders)];
  let contextMismatch = false;
  let mismatchReason = '';
  if (orderCode && uniqueMentionedOrders.length > 0 && !uniqueMentionedOrders.includes(orderCode)) {
    contextMismatch = true;
    mismatchReason = 'DIFFERENT_ORDER_CODE';
  }

  const itemCheckIn = String(item?.checkIn || thread?.checkIn || order?.checkIn || '').slice(0, 10);
  if (!contextMismatch && detectExplicitCheckInDateMismatch(text, itemCheckIn)) {
    contextMismatch = true;
    mismatchReason = 'CHECKIN_DATE_MISMATCH';
  }

  const existingCode = String(item?.supplierCodeRef || '').trim();
  const hasAmbiguousCue = rawSuggestion.confirmationClarity === 'ambiguous' && rawCandidates.length === 1 && filtered.length === 1;
  const bestCode = !contextMismatch && filtered.length === 1 ? filtered[0] : '';
  const isClear = Boolean(bestCode) && !hasAmbiguousCue && !contextMismatch;

  return {
    candidates: filtered,
    rejectedCandidates: rejected,
    bestCode,
    confidence: isClear ? 'high' : (filtered.length > 0 ? 'ambiguous' : 'none'),
    confirmationClarity: isClear ? 'clear' : (filtered.length > 0 || contextMismatch ? 'ambiguous' : 'none'),
    multipleFound: filtered.length > 1,
    conflictWithManual: Boolean(existingCode && filtered.length > 0 && !filtered.includes(existingCode)),
    conflictWithExisting: Boolean(existingCode && filtered.length > 0 && !filtered.includes(existingCode)),
    contextMismatch,
    mismatchReason
  };
}

function buildCodeVerificationBellNotificationDoc({
  dataEnv,
  orderCode,
  itemId,
  suggestedCode,
  supplierName = '',
  targetSalesEmail = '',
  branchCode = '',
  actor = null,
  nowIso = new Date().toISOString(),
  isConflictWithExisting = false,
  existingCode = ''
}) {
  const targetEmail = normalizeValidEmail(targetSalesEmail);
  const cleanOrder = cleanOpsDocId(orderCode || '', 40).toUpperCase();
  const cleanItem = cleanOpsDocId(itemId || '', 96);
  const cleanCode = sanitizeOpsText(suggestedCode || '', 40).trim(); // Preserve exact casing & leading zeros!
  if (!targetEmail || !cleanOrder || !cleanCode) return null;

  const eventId = cleanOpsDocId(`${cleanOrder}_${cleanItem || 'item'}_${cleanCode}`, 48);
  const notificationId = buildDeterministicNotificationId(eventId, targetEmail, 'code_verification');
  const cleanSupplier = sanitizeOpsText(supplierName || '', 120);
  const title = isConflictWithExisting
    ? `NCC gửi CODE khác · ${cleanOrder}`
    : `CODE NCC gợi ý · ${cleanOrder}`;
  const message = isConflictWithExisting
    ? `${cleanSupplier ? `${cleanSupplier}: ` : ''}NCC vừa phản hồi mã ${cleanCode} (khác CODE hiện tại${existingCode ? ` ${existingCode}` : ''}) — giữ nguyên CODE cũ, bấm để kiểm tra đơn ${cleanOrder}.`
    : `${cleanSupplier ? `${cleanSupplier}: ` : ''}Đã tự điền CODE gợi ý ${cleanCode} — bấm để kiểm tra và gửi khách đơn ${cleanOrder}.`;

  return {
    notificationId,
    dataEnv: dataEnv === 'live' ? 'live' : 'pilot',
    eventId,
    type: 'code_verification',
    kind: 'code_verification',
    audience: 'internal',
    internalOnly: true,
    orderCode: cleanOrder,
    itemId: cleanItem,
    serviceItemId: cleanItem,
    suggestedCode: cleanCode,
    existingCode: sanitizeOpsText(existingCode || '', 40),
    isConflictWithExisting: Boolean(isConflictWithExisting),
    supplierName: cleanSupplier,
    title: sanitizeOpsText(title, 140),
    message: sanitizeOpsText(message, 320),
    targetEmail,
    targetRole: '',
    branchCode: sanitizeOpsText(branchCode || '', 16),
    actorEmail: String(actor?.email || '').trim().toLowerCase(),
    actorName: sanitizeOpsText(actor?.name || actor?.email || 'Hệ thống Email', 80),
    isRead: false,
    readBy: [],
    linkUrl: `/KLV?order=${encodeURIComponent(cleanOrder)}${cleanItem ? `&item=${encodeURIComponent(cleanItem)}` : ''}`,
    createdAt: nowIso
  };
}

function buildCodeCancelAlertBellNotificationDoc({
  dataEnv,
  orderCode,
  itemId,
  messageId = '',
  supplierName = '',
  targetSalesEmail = '',
  branchCode = '',
  actor = null,
  snippet = '',
  nowIso = new Date().toISOString()
}) {
  const targetEmail = normalizeValidEmail(targetSalesEmail);
  const cleanOrder = cleanOpsDocId(orderCode || '', 40).toUpperCase();
  const cleanItem = cleanOpsDocId(itemId || '', 96);
  if (!targetEmail || !cleanOrder) return null;
  const eventId = cleanOpsDocId(`cancel_${cleanOrder}_${cleanItem || 'item'}_${messageId || 'msg'}`, 48);
  const notificationId = buildDeterministicNotificationId(eventId, targetEmail, 'code_cancel_review');
  const cleanSupplier = sanitizeOpsText(supplierName || '', 120);
  return {
    notificationId,
    dataEnv: dataEnv === 'live' ? 'live' : 'pilot',
    eventId,
    type: 'code_cancel_review',
    kind: 'code_cancel_review',
    audience: 'internal',
    internalOnly: true,
    orderCode: cleanOrder,
    itemId: cleanItem,
    serviceItemId: cleanItem,
    supplierName: cleanSupplier,
    title: sanitizeOpsText(`NCC báo hủy/bảo lưu · ${cleanOrder}`, 140),
    message: sanitizeOpsText(
      `${cleanSupplier ? `${cleanSupplier}: ` : ''}NCC gửi thư yêu cầu hủy/đổi ngày/bảo lưu (${String(snippet || '').slice(0, 120)}) — giữ nguyên CODE cũ, bấm để kiểm tra đơn ${cleanOrder}.`,
      320
    ),
    targetEmail,
    targetRole: '',
    branchCode: sanitizeOpsText(branchCode || '', 16),
    actorEmail: String(actor?.email || '').trim().toLowerCase(),
    actorName: sanitizeOpsText(actor?.name || actor?.email || 'Hệ thống Email', 80),
    isRead: false,
    readBy: [],
    linkUrl: `/KLV?order=${encodeURIComponent(cleanOrder)}${cleanItem ? `&item=${encodeURIComponent(cleanItem)}` : ''}`,
    createdAt: nowIso
  };
}

function appendSupplierCodeHistoryEntry(existingHistory = [], entry = {}) {
  const prev = Array.isArray(existingHistory) ? existingHistory : [];
  return [...prev, entry].slice(-30);
}

function buildAiCodeSuggestionCommentDocId(orderCode, itemId, messageId, code) {
  const oc = cleanOpsDocId(orderCode || '', 24).toUpperCase();
  const iid = cleanOpsDocId(itemId || '', 24);
  const mid = cleanOpsDocId(messageId || 'nomsg', 28);
  const c = cleanOpsDocId(code || '', 24);
  return cleanOpsDocId(`AICMT_${oc}_${iid}_${mid}_${c}`, 120);
}

const AI_SYSTEM_ACTOR_NAME = 'AI hệ thống';
const AI_CODE_SUGGESTION_BADGE = 'AI gợi ý';

/**
 * M19.1 #3 & #5 SAFE transaction for supplier CODE suggestion:
 *   - NEVER auto-mutates itemStatus to CONFIRMED (keeps existing itemStatus untouched!)
 *   - NEVER auto-deducts Commit fund (0 touch ops_supplier_commits!)
 *   - NEVER uppercases CODE (preserves exact TEXT casing, leading zeros, hyphens/slashes, "Party 1234567")
 *   - NEVER overwrites an existing/Sales-edited supplierCodeRef!
 *     If a newer NCC email brings a different CODE (e.g. 111111 -> 222222), keeps 111111,
 *     records codeConflictAlert + supplierCodeHistory, and notifies Sales (Đề 17).
 *   - Keeps watchStatus = 'post_confirm_watch' until checkOut + 3 days so Đề 11 & Đề 17 remain detectable!
 */
async function autoConfirmItemInTx({
  env,
  saToken,
  actor,
  fetcher,
  thread,
  itemId,
  orderCode,
  dataEnv,
  suggestion,
  emailCodeSuggestion,
  latestInbound,
  nowIso,
  processedMessageIds = [],
  lastProcessedInternalDateMs = 0
}) {
  return runFirestoreTransaction(env, saToken, async (tx) => {
    // CRITICAL: Preserve EXACT casing & leading zeros — NEVER call .toUpperCase()!
    const code = sanitizeOpsText(suggestion.bestCode, 40).trim();
    const msgId = String(latestInbound?.gmailMessageId || emailCodeSuggestion?.sourceMessageId || '');
    const aiCommentId = code ? buildAiCodeSuggestionCommentDocId(orderCode, itemId, msgId, code) : '';
    const itemName = fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, itemId);
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const aiCommentName = aiCommentId ? fsDocName(env, OPS_COLLECTIONS.ORDER_COMMENTS, aiCommentId) : '';
    const first = await tx.batchGet([itemName, orderName, ...(aiCommentName ? [aiCommentName] : [])]);
    const itemSnap = first.get(itemName);
    const orderSnap = first.get(orderName);
    const aiCommentExists = Boolean(aiCommentName && first.get(aiCommentName)?.exists);
    if (!itemSnap?.exists || !itemSnap.data || !orderSnap?.exists || !orderSnap.data) {
      return { replyCheckStatus: REPLY_CHECK_STATUSES.SYNC_ERROR, error: 'ITEM_OR_ORDER_NOT_FOUND' };
    }
    const item = { itemId, ...itemSnap.data };
    const order = { orderCode, ...orderSnap.data };

    const existingCode = String(item.supplierCodeRef || '').trim();
    const existingSource = resolveItemCodeSource(item);
    const targetSalesEmail = normalizeValidEmail(
      order.salesEmail || thread.salesEmail || order.createdByEmail || thread.actualActorLoginEmail || ''
    );
    const supplierName = sanitizeOpsText(item.supplierName || item.title || thread.supplierName || '', 140);
    const watchExpiresAt = computePostConfirmWatchExpiresAt(item.checkOut || thread.checkOut || order.checkOut || '');
    const msgFrom = sanitizeOpsText(latestInbound?.from || emailCodeSuggestion?.verifiedSenderEmail || '', 200);
    const msgSnippet = sanitizeOpsText(emailCodeSuggestion?.evidenceSnippet || latestInbound?.snippet || '', 260);
    const replyAt = latestInbound?.internalDateMs ? new Date(latestInbound.internalDateMs).toISOString() : nowIso;
    const sourceThreadId = String(
      latestInbound?.gmailThreadId
      || emailCodeSuggestion?.sourceThreadId
      || thread.gmailThreadId
      || ''
    ).trim();
    const sourceGmailWebUrl = String(
      emailCodeSuggestion?.gmailWebUrl
      || buildGmailWebUrl(sourceThreadId)
      || buildGmailWebUrl(thread.gmailThreadId)
      || ''
    ).trim();

    // NEVER overwrite an existing supplierCodeRef (whether manual or previously suggested)!
    if (existingCode) {
      let bellNotificationId = '';
      let conflictAlert = null;
      if (code && code !== existingCode) {
        const conflictSuggestion = {
          ...emailCodeSuggestion,
          bestCode: code,
          receivedAt: emailCodeSuggestion?.receivedAt || replyAt,
          suggestedAt: emailCodeSuggestion?.suggestedAt || emailCodeSuggestion?.extractedAt || nowIso,
          appliedAt: '',
          appliedBy: '',
          conflictWithExisting: true,
          keepExistingCode: existingCode,
          recommendedAction: 'ALERT_CONFLICT_KEEP_EXISTING'
        };
        conflictAlert = {
          active: true,
          existingCode,
          incomingCode: code,
          messageId: msgId,
          from: msgFrom,
          subject: sanitizeOpsText(latestInbound?.subject || '', 240),
          snippet: msgSnippet,
          detectedAt: nowIso
        };
        const nextHistory = appendSupplierCodeHistoryEntry(item.supplierCodeHistory, {
          action: 'incoming_code_conflict',
          previousCode: existingCode,
          incomingCode: code,
          keptCode: existingCode,
          source: 'email_conflict',
          messageId: msgId,
          from: msgFrom,
          evidenceSnippet: msgSnippet,
          receivedAt: conflictSuggestion.receivedAt,
          suggestedAt: conflictSuggestion.suggestedAt,
          appliedAt: '',
          appliedBy: '',
          at: nowIso
        });
        tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, {
          suggestedSupplierCode: code,
          emailCodeSuggestion: conflictSuggestion,
          codeSuggestionPending: true,
          codeConflictAlert: conflictAlert,
          supplierCodeHistory: nextHistory,
          lastSupplierReplyAt: replyAt,
          updatedAt: nowIso
        }, {
          updateMask: [
            'suggestedSupplierCode',
            'emailCodeSuggestion',
            'codeSuggestionPending',
            'codeConflictAlert',
            'supplierCodeHistory',
            'lastSupplierReplyAt',
            'updatedAt'
          ]
        });

        const bellDoc = buildCodeVerificationBellNotificationDoc({
          dataEnv,
          orderCode,
          itemId,
          suggestedCode: code,
          existingCode,
          supplierName,
          targetSalesEmail,
          branchCode: order.branchCode || thread.branchCode || '',
          actor,
          nowIso,
          isConflictWithExisting: true
        });
        if (bellDoc) {
          tx.set(OPS_COLLECTIONS.NOTIFICATIONS, bellDoc.notificationId, bellDoc);
          bellNotificationId = bellDoc.notificationId;
        }
      }
      const watch = buildLightWatchPatch(dataEnv, thread.threadDocId, {
        watchStatus: 'post_confirm_watch',
        replyCheckStatus: existingSource === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED,
        lastPolledAt: nowIso,
        lastProcessedMessageId: msgId || thread.lastProcessedMessageId || '',
        lastProcessedInternalDateMs: lastProcessedInternalDateMs || thread.lastProcessedInternalDateMs || 0,
        processedMessageIds,
        watchExpiresAt,
        updatedAt: nowIso
      });
      tx.set(watch.collection, watch.docId, watch.data, { updateMask: watch.mask });
      return {
        replyCheckStatus: existingSource === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED,
        recommendedAction: code && code !== existingCode ? 'ALERT_CONFLICT_KEEP_EXISTING' : 'SUGGEST_CODE',
        codeSource: existingSource || 'manual',
        supplierCodeRef: existingCode,
        suggestedSupplierCode: (code && code !== existingCode) ? code : (item.suggestedSupplierCode || existingCode),
        codeSuggestionPending: Boolean(code && code !== existingCode),
        codeConflictAlert: conflictAlert,
        itemStatus: item.itemStatus,
        commitDeduction: item.commitDeduction || null,
        bellNotificationId,
        salesAlertEmail: bellNotificationId ? targetSalesEmail : '',
        wrote: Boolean(code && code !== existingCode)
      };
    }

    if (
      order.isLocked === true
      || order.isDeleted === true
      || order.status === 'deleted'
      || order.status === 'cancelled'
      || item.isDeleted === true
      || item.itemStatus === OPS_ITEM_STATUSES.CANCELLED
    ) {
      return { replyCheckStatus: REPLY_CHECK_STATUSES.NEEDS_REVIEW, recommendedAction: 'HOLD_PENDING', reason: 'ORDER_OR_ITEM_NOT_OPEN' };
    }

    // Pre-read any sibling order items BEFORE writing so order-level code summaries stay 100% in sync!
    const siblingIds = (Array.isArray(order.itemIds) ? order.itemIds : [])
      .map((id) => cleanOpsDocId(id, 96))
      .filter((id) => id && id !== itemId);
    const siblingItems = [];
    if (siblingIds.length > 0) {
      const siblingNames = siblingIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
      const sibMap = await tx.batchGet(siblingNames);
      for (const sid of siblingIds) {
        const sSnap = sibMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, sid));
        if (sSnap?.exists && sSnap.data) {
          siblingItems.push({ itemId: sid, ...sSnap.data });
        }
      }
    }

    const suggestedAt = emailCodeSuggestion?.suggestedAt || emailCodeSuggestion?.extractedAt || nowIso;
    const aiSuggestedAt = emailCodeSuggestion?.aiSuggestedAt || suggestedAt;
    const receivedAt = emailCodeSuggestion?.receivedAt || replyAt;
    const enrichedEmailCodeSuggestion = {
      ...(emailCodeSuggestion || {}),
      gmailWebUrl: sourceGmailWebUrl,
      sourceThreadId,
      sourceMessageId: msgId,
      codeSuggestionBadge: AI_CODE_SUGGESTION_BADGE,
      aiActorName: AI_SYSTEM_ACTOR_NAME,
      aiSuggestedAt,
      receivedAt,
      suggestedAt,
      appliedAt: nowIso,
      appliedBy: actor.email
    };

    const nextHistory = appendSupplierCodeHistoryEntry(item.supplierCodeHistory, {
      action: 'email_code_suggested',
      previousCode: '',
      newCode: code,
      source: 'email_suggested',
      messageId: msgId,
      sourceThreadId,
      gmailWebUrl: sourceGmailWebUrl,
      from: msgFrom,
      evidenceSnippet: msgSnippet,
      aiActorName: AI_SYSTEM_ACTOR_NAME,
      aiSuggestedAt,
      receivedAt,
      suggestedAt,
      appliedAt: nowIso,
      appliedBy: actor.email,
      at: nowIso
    });

    // CRITICAL: Keep item.itemStatus UNCHANGED and commitDeduction UNCHANGED!
    const nextItem = {
      ...item,
      supplierCodeRef: code,
      supplierCodes: code ? [code] : [],
      suggestedSupplierCode: code,
      supplierCodeSource: 'email_suggested',
      codeSource: 'email_suggested',
      codeSuggestionBadge: AI_CODE_SUGGESTION_BADGE,
      aiActorName: AI_SYSTEM_ACTOR_NAME,
      aiSuggestedAt,
      gmailWebUrl: sourceGmailWebUrl,
      sourceThreadId,
      sourceMessageId: msgId,
      codeSuggestionPending: false,
      supplierCodeUpdatedBy: actor.email,
      supplierCodeUpdatedAt: nowIso,
      confirmedByEmailAt: nowIso,
      replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      emailCodeSuggestion: enrichedEmailCodeSuggestion,
      supplierCodeHistory: nextHistory,
      lastSupplierReplyAt: replyAt,
      itemStatus: item.itemStatus,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, nextItem);

    // Deduped internal AI comment per (itemId, messageId, code) — re-polling NEVER duplicates!
    let writtenAiCommentId = '';
    if (aiCommentId && !aiCommentExists) {
      const commentBody = `AI hệ thống gợi ý CODE NCC (${supplierName || 'dịch vụ'}): (trống) → ${code}${sourceGmailWebUrl ? ` · Email NCC: ${sourceGmailWebUrl}` : ''}`;
      tx.set(OPS_COLLECTIONS.ORDER_COMMENTS, aiCommentId, {
        commentId: aiCommentId,
        orderCode,
        dataEnv,
        commentType: 'ai_code_suggestion',
        changeSource: 'ai_suggested',
        body: sanitizeOpsText(commentBody, 1200),
        changedFields: [`CODE NCC: (trống) → ${code}`],
        previousCode: '',
        suggestedCode: code,
        itemId,
        serviceName: supplierName,
        sourceThreadId,
        sourceMessageId: msgId,
        gmailWebUrl: sourceGmailWebUrl,
        verifiedSenderEmail: sanitizeOpsText(emailCodeSuggestion?.verifiedSenderEmail || msgFrom, 200),
        authorEmail: 'ai-system@timestravel.vn',
        authorName: AI_SYSTEM_ACTOR_NAME,
        authorRole: 'system_ai',
        aiActorName: AI_SYSTEM_ACTOR_NAME,
        aiSuggestedAt,
        dedupKey: `${itemId}::${msgId}::${code}`,
        readBy: [],
        createdAt: nowIso
      });
      writtenAiCommentId = aiCommentId;
    }

    // Rebuild order-level supplier code summary fields from all active items WITHOUT mutating order.status!
    const orderedItems = (Array.isArray(order.itemIds) && order.itemIds.length > 0)
      ? order.itemIds
        .map((id) => {
          const cid = cleanOpsDocId(id, 96);
          if (cid === itemId) return nextItem;
          return siblingItems.find((s) => s.itemId === cid) || null;
        })
        .filter(Boolean)
      : [nextItem];
    if (!orderedItems.some((it) => it.itemId === itemId)) orderedItems.unshift(nextItem);

    const activeItemsForSummary = orderedItems.filter((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED);
    const nextServiceCodeSummaries = activeItemsForSummary.map((it) => {
      const rawCodes = Array.isArray(it.supplierCodes) && it.supplierCodes.length > 0
        ? it.supplierCodes
        : (it.supplierCodeRef ? [it.supplierCodeRef] : []);
      const codes = Array.from(new Set(rawCodes.map((c) => sanitizeOpsText(c, 40).trim()).filter(Boolean)));
      const codeRef = codes.join(', ') || sanitizeOpsText(it.supplierCodeRef || '', 40).trim();
      return {
        itemId: it.itemId || '',
        supplierName: sanitizeOpsText(it.supplierName || it.title || '', 100),
        serviceType: String(it.serviceType || 'hotel').toLowerCase(),
        checkIn: String(it.checkIn || '').slice(0, 10),
        checkOut: String(it.checkOut || '').slice(0, 10),
        itemStatus: String(it.itemStatus || OPS_ITEM_STATUSES.DRAFT_UNSENT),
        supplierCodes: codes,
        supplierCodeRef: codeRef,
        supplierCodeSource: String(it.supplierCodeSource || ''),
        codeReturnedToCtv: it.codeReturnedToCtv === true || it.codeReturnedToCustomer === true,
        dismissedAiSuggestionIds: Array.isArray(it.dismissedAiSuggestionIds) ? it.dismissedAiSuggestionIds : []
      };
    });
    const codedRefs = nextServiceCodeSummaries.map((s) => s.supplierCodeRef).filter(Boolean);
    const nextMissingCodeCount = nextServiceCodeSummaries.filter((s) => !s.supplierCodeRef).length;
    const nextSupplierCodeStatus = nextServiceCodeSummaries.length > 0 && nextMissingCodeCount === 0
      ? 'ready'
      : (codedRefs.length > 0 ? 'partial' : 'pending');
    const nextPrimarySupplierCodeRef = sanitizeOpsText(codedRefs[0] || order.primarySupplierCodeRef || code, 64);
    const nextOrderSupplierCodes = nextServiceCodeSummaries[0]?.supplierCodes?.length
      ? nextServiceCodeSummaries[0].supplierCodes
      : (Array.isArray(order.supplierCodes) && order.supplierCodes.length > 0 ? order.supplierCodes : (code ? [code] : []));

    // Sync primarySupplierCodeRef + supplierCodes + supplierCodeStatus + missingCodeCount + serviceCodeSummaries on order & sharded index WITHOUT mutating order.status!
    await syncOrderAndIndexInTx(tx, env, {
      ...order,
      primarySupplierCodeRef: nextPrimarySupplierCodeRef,
      supplierCodes: nextOrderSupplierCodes,
      supplierCodeStatus: nextSupplierCodeStatus,
      missingCodeCount: nextMissingCodeCount,
      serviceCodeSummaries: nextServiceCodeSummaries
    });

    let bellNotificationId = '';
    const bellDoc = buildCodeVerificationBellNotificationDoc({
      dataEnv,
      orderCode,
      itemId,
      suggestedCode: code,
      supplierName,
      targetSalesEmail,
      branchCode: order.branchCode || thread.branchCode || '',
      actor,
      nowIso,
      isConflictWithExisting: false
    });
    if (bellDoc) {
      tx.set(OPS_COLLECTIONS.NOTIFICATIONS, bellDoc.notificationId, bellDoc);
      bellNotificationId = bellDoc.notificationId;
    }

    tx.set(OPS_COLLECTIONS.EMAIL_THREADS, thread.threadDocId, {
      lastReplyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      lastProcessedMessageId: msgId || thread.lastProcessedMessageId || '',
      lastProcessedInternalDateMs: lastProcessedInternalDateMs || thread.lastProcessedInternalDateMs || 0,
      processedMessageIds,
      updatedAt: nowIso
    }, { updateMask: ['lastReplyCheckStatus', 'lastProcessedMessageId', 'lastProcessedInternalDateMs', 'processedMessageIds', 'updatedAt'] });

    // POST-CONFIRM WATCH: Keep thread in post_confirm_watch until checkOut + 3 days!
    const watch = buildLightWatchPatch(dataEnv, thread.threadDocId, {
      watchStatus: 'post_confirm_watch',
      replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      lastPolledAt: nowIso,
      lastProcessedMessageId: msgId || thread.lastProcessedMessageId || '',
      lastProcessedInternalDateMs: lastProcessedInternalDateMs || thread.lastProcessedInternalDateMs || 0,
      processedMessageIds,
      watchExpiresAt,
      updatedAt: nowIso
    });
    tx.set(watch.collection, watch.docId, watch.data, { updateMask: watch.mask });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'supplier_reply_code_suggested',
      entityType: 'order_item',
      entityId: itemId,
      dataEnv,
      detail: {
        orderCode,
        itemId,
        threadDocId: thread.threadDocId,
        code,
        codeSuggestionBadge: AI_CODE_SUGGESTION_BADGE,
        aiActorName: AI_SYSTEM_ACTOR_NAME,
        aiSuggestedAt,
        sourceThreadId,
        sourceMessageId: msgId,
        gmailWebUrl: sourceGmailWebUrl,
        aiCommentId: writtenAiCommentId || aiCommentId,
        bellNotificationId,
        salesAlertEmail: bellNotificationId ? targetSalesEmail : '',
        itemStatusMutated: false,
        commitDeducted: false,
        codeIsPaymentConfirmation: false
      }
    });

    return {
      replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      recommendedAction: 'SUGGEST_CODE',
      codeSource: 'email_suggested',
      supplierCodeSource: 'email_suggested',
      codeSuggestionBadge: AI_CODE_SUGGESTION_BADGE,
      aiActorName: AI_SYSTEM_ACTOR_NAME,
      aiSuggestedAt,
      gmailWebUrl: sourceGmailWebUrl,
      sourceThreadId,
      sourceMessageId: msgId,
      aiCommentId: writtenAiCommentId || aiCommentId,
      supplierCodeRef: code,
      suggestedSupplierCode: code,
      emailCodeSuggestion: enrichedEmailCodeSuggestion,
      lastSupplierReplyAt: replyAt,
      itemStatus: nextItem.itemStatus,
      orderStatus: order.status,
      commitDeduction: nextItem.commitDeduction || null,
      bellNotificationId,
      salesAlertEmail: bellNotificationId ? targetSalesEmail : '',
      wrote: true
    };
  }, { fetcher });
}

/**
 * Auto-suggest CODE on a PENDING-ATTACH thread (no order yet): stores confirmedCode preserving exact casing,
 * NEVER auto-deducts Commit fund (Commit is only deducted by Sales/accounting explicit action).
 */
async function autoConfirmPendingThreadInTx({ env, saToken, actor, fetcher, thread, dataEnv, suggestion, emailCodeSuggestion, nowIso, processedMessageIds = [], lastProcessedInternalDateMs = 0 }) {
  return runFirestoreTransaction(env, saToken, async (tx) => {
    const threadName = fsDocName(env, OPS_COLLECTIONS.EMAIL_THREADS, thread.threadDocId);
    const first = await tx.batchGet([threadName]);
    const cur = first.get(threadName)?.exists ? first.get(threadName).data : null;
    if (!cur) return { replyCheckStatus: REPLY_CHECK_STATUSES.SYNC_ERROR, error: 'THREAD_NOT_FOUND' };
    if (cur.attachedOrderCode || cur.pendingAttach !== true) {
      return { replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED, codeSource: 'email_suggested', skipped: true };
    }
    const code = sanitizeOpsText(suggestion.bestCode, 40).trim();
    if (String(cur.confirmedCode || '').trim()) {
      return {
        replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
        codeSource: 'email_suggested',
        supplierCodeRef: cur.confirmedCode,
        commitDeduction: cur.commitDeduction || null
      };
    }
    tx.set(OPS_COLLECTIONS.EMAIL_THREADS, thread.threadDocId, {
      confirmedCode: code,
      codeSource: 'email_suggested',
      emailCodeSuggestion,
      lastReplyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      confirmedByEmailAt: nowIso,
      processedMessageIds,
      lastProcessedInternalDateMs,
      updatedAt: nowIso
    }, { updateMask: ['confirmedCode', 'codeSource', 'emailCodeSuggestion', 'lastReplyCheckStatus', 'confirmedByEmailAt', 'processedMessageIds', 'lastProcessedInternalDateMs', 'updatedAt'] });
    const watch = buildLightWatchPatch(dataEnv, thread.threadDocId, {
      watchStatus: 'post_confirm_watch',
      replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      processedMessageIds,
      lastProcessedInternalDateMs,
      watchExpiresAt: computePostConfirmWatchExpiresAt(cur.checkOut || ''),
      updatedAt: nowIso
    });
    tx.set(watch.collection, watch.docId, watch.data, { updateMask: watch.mask });
    appendOpsAuditInTx(tx, {
      actor,
      action: 'supplier_reply_code_suggested_pending',
      entityType: 'email_thread',
      entityId: thread.threadDocId,
      dataEnv,
      detail: {
        threadDocId: thread.threadDocId,
        code,
        commitDeducted: false,
        codeIsPaymentConfirmation: false
      }
    });
    return {
      replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      codeSource: 'email_suggested',
      supplierCodeRef: code,
      commitDeduction: cur.commitDeduction || null,
      wrote: true
    };
  }, { fetcher });
}

/**
 * Shared 6-stage pipeline for sync_supplier_replies (Sales button), gas_poll_active_threads (M1) and gas_push_reply (M2).
 * Enforces:
 *   - Strict NCC sender & thread verification (Đề 16)
 *   - Single newest unprocessed inbound message ONLY (never concatenated whole thread; Đề 09/11/17)
 *   - Message-ID deduplication & chronological timestamp ordering (Đề 17/18)
 *   - 3-Tier Zero-Storage Attachment PDF/OCR Relay (Đề 14)
 *   - Post-confirm watch until checkOut + 3 days (Đề 11/17)
 *   - Clear Gmail Auth Loss error & starvation-free recovery (Đề 18)
 */
const FALLBACK_INBOX_MAX_MESSAGES_PER_THREAD = 6;
const FALLBACK_INBOX_MAX_TOTAL_SUBREQUESTS = 12;

function buildCrossThreadInboxSearchQuery({ orderCode = '', supplier = null, item = null, thread = null, mailboxEmail = '' } = {}) {
  const clauses = [];
  const cleanOrder = String(orderCode || '').trim().toUpperCase();
  if (cleanOrder) {
    clauses.push(cleanOrder);
  }
  const { allowedEmails, allowedDomains } = collectAllowedSupplierIdentities({ supplier, item, thread });
  const domainClauses = [...allowedDomains].slice(0, 3).map((d) => `from:@${d}`);
  const emailClauses = [...allowedEmails]
    .filter((em) => {
      const dom = em.split('@')[1] || '';
      return !dom || !allowedDomains.has(dom);
    })
    .slice(0, 3)
    .map((em) => `from:${em}`);
  const senderClauses = [...domainClauses, ...emailClauses].slice(0, 4);
  clauses.push(...senderClauses);
  if (clauses.length === 0) return '';
  const scopeExpr = clauses.length > 1 ? `(${clauses.join(' OR ')})` : clauses[0];
  const excludeSelf = mailboxEmail ? ` -from:${mailboxEmail}` : '';
  return `${scopeExpr} newer_than:14d${excludeSelf}`;
}

async function processSupplierReplyThreads({
  env,
  saToken,
  actor,
  fetcher,
  threads,
  injectedByThread = new Map(),
  simulateSpec = null,
  maxConfirmJobs = SYNC_MAX_CONFIRM_JOBS_PER_CALL,
  isGasPoll = false
}) {
  const nowIso = new Date().toISOString();
  const results = [];
  const lightWrites = [];
  const confirmJobs = [];
  let confirmedWrites = 0;
  let fallbackSubrequestsRemaining = FALLBACK_INBOX_MAX_TOTAL_SUBREQUESTS;

  const itemThreads = threads.filter((t) => (t.serviceItemId || t.itemId) && !isPendingAttachThread(t));
  const uniqueOrderCodes = [...new Set(itemThreads.map((t) => String(t.orderCode || '').trim().toUpperCase()).filter(Boolean))];
  const itemDocNames = itemThreads.map((t) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, t.serviceItemId || t.itemId));
  const orderDocNames = uniqueOrderCodes.map((oc) => fsDocName(env, OPS_COLLECTIONS.ORDERS, oc));
  const uniqueThreadDocIds = [...new Set(threads.map((t) => String(t.threadDocId || '').trim()).filter(Boolean))];
  const threadDocNames = uniqueThreadDocIds.map((tid) => fsDocName(env, OPS_COLLECTIONS.EMAIL_THREADS, tid));

  const preloadMap = (itemDocNames.length || orderDocNames.length || threadDocNames.length)
    ? await fsBatchGetDocs(env, saToken, [...itemDocNames, ...orderDocNames, ...threadDocNames], null, fetcher)
    : new Map();
  const itemSnapMap = preloadMap;
  const orderSnapMap = preloadMap;

  // Preload sibling items of any multi-item orders in ONE batchGet for fail-closed service/ambiguity checks
  const missingSiblingDocNames = [];
  for (const oc of uniqueOrderCodes) {
    const oSnap = orderSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, oc));
    const itemIds = Array.isArray(oSnap?.data?.itemIds) ? oSnap.data.itemIds : [];
    for (const rawSid of itemIds) {
      const sid = cleanOpsDocId(rawSid, 96);
      if (!sid) continue;
      const docName = fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, sid);
      if (!itemSnapMap.has(docName) && !missingSiblingDocNames.includes(docName)) {
        missingSiblingDocNames.push(docName);
      }
    }
  }
  if (missingSiblingDocNames.length > 0) {
    const sibSnapMap = await fsBatchGetDocs(env, saToken, missingSiblingDocNames.slice(0, 60), null, fetcher)
      .catch(() => new Map());
    for (const [k, v] of sibSnapMap.entries()) {
      itemSnapMap.set(k, v);
    }
  }

  // Collect canonical supplier codes to preload verified ops_suppliers docs for strict NCC sender check (Đề 16)
  const supplierCodeSet = new Set();
  for (const t of threads) {
    const sc1 = cleanOpsDocId(t.supplierCode || '', 40).toUpperCase();
    if (sc1) supplierCodeSet.add(sc1);
    const eid = String(t.serviceItemId || t.itemId || '').trim();
    const itSnap = eid ? itemSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, eid)) : null;
    const sc2 = cleanOpsDocId(itSnap?.data?.supplierCode || '', 40).toUpperCase();
    if (sc2) supplierCodeSet.add(sc2);
  }
  const supplierSnapMap = supplierCodeSet.size > 0
    ? await fsBatchGetDocs(
      env,
      saToken,
      [...supplierCodeSet].map((sc) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, sc)),
      null,
      fetcher
    )
    : new Map();

  // Build active order/item candidate list across this batch for cross-order ambiguity protection
  const batchActiveCandidates = [];
  for (const rawT of threads) {
    if (isPendingAttachThread(rawT)) continue;
    const eid = String(rawT.serviceItemId || rawT.itemId || '').trim();
    const oc = String(rawT.orderCode || '').trim().toUpperCase();
    const iSnap = eid ? itemSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, eid)) : null;
    const oSnap = oc ? orderSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, oc)) : null;
    const cItem = iSnap?.exists ? { itemId: eid, ...iSnap.data } : null;
    const cOrder = oSnap?.exists ? { orderCode: oc, ...oSnap.data } : null;
    const cSupCode = cleanOpsDocId(cItem?.supplierCode || rawT.supplierCode || '', 40).toUpperCase();
    const cSupSnap = cSupCode ? supplierSnapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, cSupCode)) : null;
    const cSupplier = cSupSnap?.exists && cSupSnap.data ? { supplierCode: cSupCode, ...cSupSnap.data } : null;
    if (cItem) {
      batchActiveCandidates.push({ item: cItem, order: cOrder, thread: rawT, supplier: cSupplier });
    }
  }

  const needsGmail = threads.filter((t) => !isSimulatedThread(t) && !injectedByThread.has(t.threadDocId));
  const uniqueMailboxes = [...new Set(needsGmail.map((t) => String(t.senderCompanyEmail || '').trim().toLowerCase()).filter(Boolean))];
  const credSnapMap = uniqueMailboxes.length
    ? await fsBatchGetDocs(env, saToken, uniqueMailboxes.map((m) => fsDocName(env, OPS_COLLECTIONS.MAIL_CREDENTIALS, m)), null, fetcher)
    : new Map();
  const tokenCache = new Map();

  for (const rawThread of threads) {
    const storedThreadSnap = rawThread.threadDocId
      ? preloadMap.get(fsDocName(env, OPS_COLLECTIONS.EMAIL_THREADS, rawThread.threadDocId))
      : null;
    const thread = storedThreadSnap?.exists && storedThreadSnap.data
      ? { ...storedThreadSnap.data, ...rawThread, threadDocId: rawThread.threadDocId }
      : rawThread;
    // Merge persisted to/cc/processedMessageIds from stored thread doc when watchDoc is lighter
    if (storedThreadSnap?.exists && storedThreadSnap.data) {
      if (!thread.to && storedThreadSnap.data.to) thread.to = storedThreadSnap.data.to;
      if ((!Array.isArray(thread.cc) || thread.cc.length === 0) && Array.isArray(storedThreadSnap.data.cc)) {
        thread.cc = storedThreadSnap.data.cc;
      }
      const mergedProcessed = [
        ...(Array.isArray(storedThreadSnap.data.processedMessageIds) ? storedThreadSnap.data.processedMessageIds : []),
        ...(Array.isArray(rawThread.processedMessageIds) ? rawThread.processedMessageIds : []),
        ...(storedThreadSnap.data.lastProcessedMessageId ? [storedThreadSnap.data.lastProcessedMessageId] : []),
        ...(rawThread.lastProcessedMessageId ? [rawThread.lastProcessedMessageId] : [])
      ].filter(Boolean);
      thread.processedMessageIds = [...new Set(mergedProcessed)].slice(-40);
      thread.lastProcessedInternalDateMs = Math.max(
        Number(storedThreadSnap.data.lastProcessedInternalDateMs) || 0,
        Number(rawThread.lastProcessedInternalDateMs) || 0
      );
    }

    const dataEnv = thread.dataEnv === 'live' ? 'live' : 'pilot';
    const pending = isPendingAttachThread(thread);
    const simulated = isSimulatedThread(thread);
    const effectiveItemId = String(thread.serviceItemId || thread.itemId || '').trim();
    const effectiveOrderCode = String(thread.orderCode || '').trim().toUpperCase();
    const itemSnap = !pending && effectiveItemId ? itemSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, effectiveItemId)) : null;
    const item = itemSnap?.exists ? { itemId: effectiveItemId, ...itemSnap.data } : null;
    const orderSnap = !pending && effectiveOrderCode ? orderSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, effectiveOrderCode)) : null;
    const order = orderSnap?.exists ? { orderCode: effectiveOrderCode, ...orderSnap.data } : null;
    const supCode = cleanOpsDocId(item?.supplierCode || thread.supplierCode || '', 40).toUpperCase();
    const supSnap = supCode ? supplierSnapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, supCode)) : null;
    const supplier = supSnap?.exists && supSnap.data ? { supplierCode: supCode, ...supSnap.data } : null;

    const base = {
      orderCode: effectiveOrderCode,
      itemId: effectiveItemId,
      serviceItemId: effectiveItemId,
      threadDocId: thread.threadDocId,
      pendingAttach: pending,
      simulated,
      gmailThreadId: thread.gmailThreadId || '',
      gmailWebUrl: buildGmailWebUrl(thread.gmailThreadId)
    };
    const mailboxEmail = String(thread.senderCompanyEmail || '').trim().toLowerCase();
    const watchExpiresAt = computePostConfirmWatchExpiresAt(item?.checkOut || thread.checkOut || order?.checkOut || '');

    // ---- 1. Collect inbound supplier messages (sorted ascending by internalDateMs) ----
    let inbound = [];
    let parsedMessages = [];
    let fetchError = '';
    let fetchErrorStatus = 0;
    let activeAccessToken = '';

    if (injectedByThread.has(thread.threadDocId)) {
      inbound = [...(injectedByThread.get(thread.threadDocId) || [])].sort(
        (a, b) => (Number(a.internalDateMs) || 0) - (Number(b.internalDateMs) || 0)
      );
    } else if (simulated) {
      let stored = normalizeStoredInboundMessages(thread);
      if (simulateSpec && dataEnv === 'pilot' && (stored.length === 0 || simulateSpec.force === true)) {
        const simMsg = buildSimulatedPilotReply(thread, simulateSpec, nowIso);
        const prev = Array.isArray(thread.messages) ? thread.messages : [];
        thread.messages = [...prev, simMsg].slice(-40);
        lightWrites.push({
          collection: OPS_COLLECTIONS.EMAIL_THREADS,
          docId: thread.threadDocId,
          data: {
            messages: thread.messages,
            messageCount: thread.messages.length,
            lastInboundAt: nowIso,
            lastInboundSnippet: sanitizeOpsText(simMsg.snippet, 300),
            updatedAt: nowIso
          },
          mask: ['messages', 'messageCount', 'lastInboundAt', 'lastInboundSnippet', 'updatedAt']
        });
        stored = normalizeStoredInboundMessages(thread);
      }
      inbound = [...stored].sort((a, b) => (Number(a.internalDateMs) || 0) - (Number(b.internalDateMs) || 0));
    } else {
      const credSnap = credSnapMap.get(fsDocName(env, OPS_COLLECTIONS.MAIL_CREDENTIALS, mailboxEmail));
      if (!credSnap?.exists || !credSnap.data?.encryptedTokens) {
        fetchError = 'skipped_no_mailbox_cred';
        fetchErrorStatus = 401;
      } else {
        let accessToken = tokenCache.get(mailboxEmail);
        if (!accessToken) {
          try {
            const refreshed = await getRefreshedMailboxAccessToken(env, saToken, { companyEmail: mailboxEmail, ...credSnap.data }, fetcher);
            accessToken = refreshed.accessToken;
            tokenCache.set(mailboxEmail, accessToken);
          } catch (err) {
            fetchError = err?.code || err?.message || 'TOKEN_ERROR';
            fetchErrorStatus = Number(err?.status) || 401;
          }
        }
        if (accessToken) {
          activeAccessToken = accessToken;
          try {
            const threadJson = await gmailGetThread(accessToken, thread.gmailThreadId, { format: 'full' }, fetcher);
            parsedMessages = extractMessagesFromGmailThread(threadJson);
            inbound = parsedMessages.filter((m) => {
              const fromLower = String(m.from || '').toLowerCase();
              return fromLower && !fromLower.includes(mailboxEmail) && !fromLower.includes(COMPANY_DOMAIN);
            });
          } catch (err) {
            fetchError = err?.code || err?.message || 'GMAIL_GET_THREAD_FAILED';
            fetchErrorStatus = Number(err?.status) || 502;
          }
        }
      }
    }

    if (fetchError) {
      const authLost = isAuthLossErrorCode(fetchError, fetchErrorStatus);
      const errorCode = authLost ? 'GMAIL_REAUTH_REQUIRED' : fetchError;
      const errorMessage = authLost
        ? 'Mất kết nối quyền Gmail — vui lòng kết nối lại hộp thư @timestravel.vn.'
        : `Lỗi đồng bộ Gmail (${fetchError}).`;
      if (isGasPoll) {
        // Đề 18: On auth loss, DO NOT overwrite lastPolledAt so thread recovers immediately upon re-auth!
        const errWatchPatch = authLost
          ? {
              replyCheckStatus: REPLY_CHECK_STATUSES.SYNC_ERROR,
              authStatus: 'reauth_required',
              lastAuthErrorAt: nowIso,
              lastError: sanitizeOpsText(errorCode, 120),
              updatedAt: nowIso
            }
          : {
              replyCheckStatus: REPLY_CHECK_STATUSES.SYNC_ERROR,
              lastPolledAt: nowIso,
              lastError: sanitizeOpsText(errorCode, 120),
              updatedAt: nowIso
            };
        lightWrites.push(buildLightWatchPatch(dataEnv, thread.threadDocId, errWatchPatch));
      }
      results.push({
        ...base,
        replyCheckStatus: REPLY_CHECK_STATUSES.SYNC_ERROR,
        recommendedAction: 'SYNC_ERROR',
        status: fetchError === 'skipped_no_mailbox_cred' ? 'skipped_no_mailbox_cred' : 'sync_error',
        error: errorCode,
        errorCode,
        errorMessage,
        authLost,
        codeSource: resolveItemCodeSource(item),
        supplierCodeRef: item?.supplierCodeRef || '',
        emailCodeSuggestion: item?.emailCodeSuggestion || thread.emailCodeSuggestion || null,
        commitDeduction: item?.commitDeduction || thread.commitDeduction || null
      });
      continue;
    }

    const itemSource = resolveItemCodeSource(item);
    const existingItemCode = String(item?.supplierCodeRef || '').trim(); // EXACT casing!
    const pendingConfirmed = pending && String(thread.confirmedCode || '').trim();
    const latestMsg = parsedMessages[parsedMessages.length - 1] || null;
    const processedSet = new Set(
      [
        ...(Array.isArray(thread.processedMessageIds) ? thread.processedMessageIds : []),
        ...(thread.lastProcessedMessageId ? [thread.lastProcessedMessageId] : [])
      ].filter(Boolean)
    );
    const prevLastInternalMs = Number(thread.lastProcessedInternalDateMs) || 0;

    // Collect preloaded sibling items of this order for strict service disambiguation
    const siblingItems = [];
    if (order && Array.isArray(order.itemIds)) {
      for (const rawSid of order.itemIds) {
        const sid = cleanOpsDocId(rawSid, 96);
        if (!sid || sid === effectiveItemId) continue;
        const sSnap = itemSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, sid));
        if (sSnap?.exists && sSnap.data) {
          siblingItems.push({ itemId: sid, ...sSnap.data });
        }
      }
    }

    // ---- 1b. Bounded Gmail Inbox Fallback (subject change / CC reply detection) ----
    // When gmailGetThread has NO new unprocessed inbound reply for an active thread, run a
    // strictly scoped, budget-bounded gmailListMessages + gmailGetMessage search.
    let isCrossThreadFallbackMatch = false;
    let crossThreadAmbiguousHit = null;
    const initialUnprocessed = inbound.filter((m) => !m.gmailMessageId || !processedSet.has(m.gmailMessageId));
    const canRunInboxFallback = Boolean(
      initialUnprocessed.length === 0
      && !pending
      && !simulated
      && !injectedByThread.has(thread.threadDocId)
      && activeAccessToken
      && typeof gmailListMessages === 'function'
      && typeof gmailGetMessage === 'function'
      && fallbackSubrequestsRemaining >= 2
      && (!item || isServiceItemOpenForMatch(item))
      && (!order || isOrderOpenForMatch(order))
      && ((!existingItemCode && !pendingConfirmed) || !isGasPoll)
    );
    if (canRunInboxFallback) {
      const searchQ = buildCrossThreadInboxSearchQuery({
        orderCode: effectiveOrderCode,
        supplier,
        item,
        thread,
        mailboxEmail
      });
      if (searchQ) {
        try {
          const maxList = Math.min(FALLBACK_INBOX_MAX_MESSAGES_PER_THREAD, Math.max(1, fallbackSubrequestsRemaining - 1));
          fallbackSubrequestsRemaining -= 1;
          const listed = await gmailListMessages(activeAccessToken, { q: searchQ, maxResults: maxList }, fetcher);
          const knownMsgIds = new Set([
            ...processedSet,
            ...parsedMessages.map((m) => m.gmailMessageId).filter(Boolean)
          ]);
          const candidatesToFetch = (listed?.messages || []).filter((m) => m?.id && !knownMsgIds.has(m.id));
          const verifiedCrossThread = [];
          for (const stub of candidatesToFetch) {
            if (fallbackSubrequestsRemaining <= 0) break;
            fallbackSubrequestsRemaining -= 1;
            try {
              const rawMsg = await gmailGetMessage(activeAccessToken, stub.id, { format: 'full' }, fetcher);
              const parsed = extractMessagesFromGmailThread({
                id: rawMsg?.threadId || stub.threadId || '',
                messages: [rawMsg]
              })[0];
              if (!parsed) continue;
              const fromLower = String(parsed.from || '').toLowerCase();
              if (!fromLower || fromLower.includes(mailboxEmail) || fromLower.includes(COMPANY_DOMAIN)) continue;
              const check = verifySupplierInboundSenderAndThread(parsed, {
                thread,
                supplier,
                item,
                order,
                dataEnv,
                allowCrossThreadMatch: true,
                siblingItems,
                activeOrderItems: batchActiveCandidates
              });
              if (check.verified) {
                verifiedCrossThread.push(parsed);
              } else if (
                check.reason === 'AMBIGUOUS_CROSS_THREAD_MATCH'
                || check.reason === 'CROSS_THREAD_SERVICE_MISMATCH'
              ) {
                if (!crossThreadAmbiguousHit || (Number(parsed.internalDateMs) || 0) >= (Number(crossThreadAmbiguousHit.msg.internalDateMs) || 0)) {
                  crossThreadAmbiguousHit = { msg: parsed, check };
                }
              }
            } catch {
              // Individual message fetch error is non-fatal in fallback
            }
          }
          if (verifiedCrossThread.length > 0) {
            verifiedCrossThread.sort((a, b) => (Number(a.internalDateMs) || 0) - (Number(b.internalDateMs) || 0));
            inbound = verifiedCrossThread;
            isCrossThreadFallbackMatch = true;
          }
        } catch {
          // Non-fatal: fallback search failure must never break normal thread sync
        }
      }
    }

    if (crossThreadAmbiguousHit && !isCrossThreadFallbackMatch && initialUnprocessed.length === 0) {
      const ambMsg = crossThreadAmbiguousHit.msg;
      const ambCheck = crossThreadAmbiguousHit.check;
      const ambMsgId = String(ambMsg.gmailMessageId || '');
      const ambThreadId = String(ambMsg.gmailThreadId || thread.gmailThreadId || '').trim();
      const ambWebUrl = buildGmailWebUrl(ambThreadId) || base.gmailWebUrl;
      const ambReplyAt = ambMsg.internalDateMs ? new Date(ambMsg.internalDateMs).toISOString() : nowIso;
      const ambSuggestion = {
        candidates: [],
        bestCode: '',
        confidence: 'ambiguous',
        confirmationClarity: 'ambiguous',
        multipleFound: false,
        conflictWithManual: false,
        conflictWithExisting: false,
        contextMismatch: true,
        mismatchReason: ambCheck.reason,
        recommendedAction: 'HOLD_PENDING',
        verifiedSenderEmail: ambCheck.senderEmail || extractSingleEmailFromHeader(ambMsg.from || ''),
        sourceThreadId: ambThreadId,
        sourceMessageId: ambMsgId,
        gmailWebUrl: ambWebUrl,
        codeSuggestionBadge: AI_CODE_SUGGESTION_BADGE,
        aiActorName: AI_SYSTEM_ACTOR_NAME,
        aiSuggestedAt: nowIso,
        evidenceSnippet: sanitizeOpsText(ambMsg.snippet || ambMsg.bodyText || '', 220),
        receivedAt: ambReplyAt,
        suggestedAt: nowIso,
        extractedAt: nowIso,
        syncedBy: actor.email
      };
      if (!pending && item) {
        lightWrites.push({
          collection: OPS_COLLECTIONS.ORDER_ITEMS,
          docId: effectiveItemId,
          data: {
            emailCodeSuggestion: ambSuggestion,
            replyCheckStatus: existingItemCode
              ? (itemSource === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED)
              : REPLY_CHECK_STATUSES.NEEDS_REVIEW,
            lastSupplierReplyAt: ambReplyAt,
            updatedAt: nowIso
          },
          mask: ['emailCodeSuggestion', 'replyCheckStatus', 'lastSupplierReplyAt', 'updatedAt']
        });
      }
      if (isGasPoll) {
        lightWrites.push(buildLightWatchPatch(dataEnv, thread.threadDocId, {
          watchStatus: existingItemCode ? 'post_confirm_watch' : 'waiting_reply',
          replyCheckStatus: REPLY_CHECK_STATUSES.NEEDS_REVIEW,
          lastPolledAt: nowIso,
          watchExpiresAt,
          updatedAt: nowIso
        }));
      }
      results.push({
        ...base,
        gmailWebUrl: ambWebUrl,
        sourceThreadId: ambThreadId,
        sourceMessageId: ambMsgId,
        inboundCount: 1,
        replyCheckStatus: existingItemCode
          ? (itemSource === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED)
          : REPLY_CHECK_STATUSES.NEEDS_REVIEW,
        recommendedAction: 'HOLD_PENDING',
        mismatchReason: ambCheck.reason,
        emailCodeSuggestion: ambSuggestion,
        codeSource: itemSource,
        supplierCodeRef: existingItemCode,
        suggestedSupplierCode: item?.suggestedSupplierCode || '',
        codeSuggestionBadge: item?.codeSuggestionBadge || '',
        commitDeduction: item?.commitDeduction || thread.commitDeduction || null,
        status: 'cross_thread_hold_pending',
        codeIsPaymentConfirmation: false
      });
      continue;
    }

    // ---- 2. Message-ID Deduplication & Chronological Ordering (Đề 17 & Đề 18) ----
    if (inbound.length === 0) {
      const waitWatchStatus = existingItemCode || pendingConfirmed ? 'post_confirm_watch' : 'waiting_reply';
      const waitReplyStatus = existingItemCode
        ? (itemSource === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED)
        : REPLY_CHECK_STATUSES.WAITING;
      if (isGasPoll) {
        lightWrites.push(buildLightWatchPatch(dataEnv, thread.threadDocId, {
          watchStatus: waitWatchStatus,
          replyCheckStatus: waitReplyStatus,
          lastPolledAt: nowIso,
          watchExpiresAt,
          updatedAt: nowIso
        }));
      }
      results.push({
        ...base,
        inboundCount: 0,
        replyCheckStatus: waitReplyStatus,
        recommendedAction: 'HOLD_PENDING',
        codeSource: itemSource,
        supplierCodeRef: existingItemCode,
        suggestedSupplierCode: item?.suggestedSupplierCode || '',
        codeSuggestionBadge: item?.codeSuggestionBadge || '',
        commitDeduction: item?.commitDeduction || thread.commitDeduction || null,
        status: 'no_inbound_reply',
        codeIsPaymentConfirmation: false
      });
      continue;
    }

    const unprocessedInbound = inbound.filter((m) => !m.gmailMessageId || !processedSet.has(m.gmailMessageId));
    if (unprocessedInbound.length === 0) {
      // Đề 18: Same messageId scanned repeatedly -> SKIP cleanly (0 duplicate notifications, preserves isRead!)
      const existingReplyStatus = existingItemCode
        ? (itemSource === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED)
        : (item?.replyCheckStatus || REPLY_CHECK_STATUSES.NEEDS_REVIEW);
      if (isGasPoll) {
        lightWrites.push(buildLightWatchPatch(dataEnv, thread.threadDocId, {
          watchStatus: existingItemCode || pendingConfirmed ? 'post_confirm_watch' : 'waiting_reply',
          replyCheckStatus: existingReplyStatus,
          lastPolledAt: nowIso,
          watchExpiresAt,
          updatedAt: nowIso
        }));
      }
      results.push({
        ...base,
        inboundCount: inbound.length,
        dedupSkipped: true,
        recommendedAction: 'DEDUP_SKIP',
        replyCheckStatus: existingReplyStatus,
        codeSource: itemSource,
        supplierCodeRef: existingItemCode,
        suggestedSupplierCode: item?.suggestedSupplierCode || '',
        codeSuggestionBadge: item?.codeSuggestionBadge || '',
        emailCodeSuggestion: item?.emailCodeSuggestion || thread.emailCodeSuggestion || null,
        commitDeduction: item?.commitDeduction || thread.commitDeduction || null,
        status: 'dedup_skipped',
        codeIsPaymentConfirmation: false
      });
      continue;
    }

    // Process ONLY the SINGLE newest unprocessed inbound message (NEVER concatenated thread!)
    const latestInbound = unprocessedInbound[unprocessedInbound.length - 1];
    const latestInboundMs = Number(latestInbound?.internalDateMs) || 0;
    const latestMsgId = String(latestInbound?.gmailMessageId || '');

    // Đề 17/18 out-of-order guard: If an older stale message arrives AFTER a newer processed message
    // AND item already has a CODE, ignore the older stale message so it NEVER triggers stale conflict/overwrite!
    if (
      existingItemCode
      && prevLastInternalMs > 0
      && latestInboundMs > 0
      && latestInboundMs < prevLastInternalMs
    ) {
      const nextProcessedIds = latestMsgId
        ? [...new Set([...processedSet, latestMsgId])].slice(-40)
        : [...processedSet].slice(-40);
      lightWrites.push({
        collection: OPS_COLLECTIONS.EMAIL_THREADS,
        docId: thread.threadDocId,
        data: { processedMessageIds: nextProcessedIds, updatedAt: nowIso },
        mask: ['processedMessageIds', 'updatedAt']
      });
      if (isGasPoll) {
        lightWrites.push(buildLightWatchPatch(dataEnv, thread.threadDocId, {
          watchStatus: 'post_confirm_watch',
          lastPolledAt: nowIso,
          processedMessageIds: nextProcessedIds,
          watchExpiresAt,
          updatedAt: nowIso
        }));
      }
      results.push({
        ...base,
        inboundCount: inbound.length,
        dedupSkipped: true,
        staleOutOfOrderSkipped: true,
        recommendedAction: 'DEDUP_SKIP',
        replyCheckStatus: itemSource === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED,
        codeSource: itemSource,
        supplierCodeRef: existingItemCode,
        suggestedSupplierCode: item?.suggestedSupplierCode || '',
        commitDeduction: item?.commitDeduction || thread.commitDeduction || null,
        status: 'stale_message_skipped',
        codeIsPaymentConfirmation: false
      });
      continue;
    }

    const nextProcessedIds = latestMsgId
      ? [...new Set([...processedSet, latestMsgId])].slice(-40)
      : [...processedSet].slice(-40);
    const nextLastInternalMs = Math.max(prevLastInternalMs, latestInboundMs);
    const lastSupplierReplyAt = latestInboundMs ? new Date(latestInboundMs).toISOString() : nowIso;

    // ---- 3. Strict NCC Sender & Thread Verification (Đề 16 + Cross-Thread Strict Proof) ----
    const senderCheck = verifySupplierInboundSenderAndThread(latestInbound, {
      thread,
      supplier,
      item,
      order,
      dataEnv,
      allowCrossThreadMatch: isCrossThreadFallbackMatch,
      siblingItems,
      activeOrderItems: batchActiveCandidates
    });
    if (!senderCheck.verified) {
      const untrustedSuggestion = {
        candidates: [],
        bestCode: '',
        confidence: 'none',
        confirmationClarity: 'none',
        multipleFound: false,
        conflictWithManual: false,
        conflictWithExisting: false,
        contextMismatch: true,
        mismatchReason: senderCheck.reason,
        untrustedSender: true,
        untrustedFrom: senderCheck.senderEmail || sanitizeOpsText(latestInbound.from || '', 200),
        recommendedAction: 'REJECT_UNTRUSTED_SENDER',
        sourceMessageId: latestMsgId,
        evidenceSnippet: sanitizeOpsText(latestInbound.snippet || latestInbound.bodyText || '', 220),
        extractedAt: nowIso,
        syncedBy: actor.email
      };
      if (!pending && item) {
        lightWrites.push({
          collection: OPS_COLLECTIONS.ORDER_ITEMS,
          docId: effectiveItemId,
          data: {
            emailCodeSuggestion: untrustedSuggestion,
            replyCheckStatus: existingItemCode
              ? (itemSource === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED)
              : REPLY_CHECK_STATUSES.NEEDS_REVIEW,
            lastSupplierReplyAt,
            updatedAt: nowIso
          },
          mask: ['emailCodeSuggestion', 'replyCheckStatus', 'lastSupplierReplyAt', 'updatedAt']
        });
      }
      lightWrites.push({
        collection: OPS_COLLECTIONS.EMAIL_THREADS,
        docId: thread.threadDocId,
        data: {
          processedMessageIds: nextProcessedIds,
          lastProcessedMessageId: latestMsgId || thread.lastProcessedMessageId || '',
          lastProcessedInternalDateMs: nextLastInternalMs,
          updatedAt: nowIso
        },
        mask: ['processedMessageIds', 'lastProcessedMessageId', 'lastProcessedInternalDateMs', 'updatedAt']
      });
      if (isGasPoll) {
        lightWrites.push(buildLightWatchPatch(dataEnv, thread.threadDocId, {
          watchStatus: existingItemCode || pendingConfirmed ? 'post_confirm_watch' : 'waiting_reply',
          replyCheckStatus: REPLY_CHECK_STATUSES.NEEDS_REVIEW,
          lastPolledAt: nowIso,
          lastProcessedMessageId: latestMsgId || thread.lastProcessedMessageId || '',
          lastProcessedInternalDateMs: nextLastInternalMs,
          processedMessageIds: nextProcessedIds,
          watchExpiresAt,
          updatedAt: nowIso
        }));
      }
      results.push({
        ...base,
        inboundCount: inbound.length,
        replyCheckStatus: REPLY_CHECK_STATUSES.NEEDS_REVIEW,
        recommendedAction: 'REJECT_UNTRUSTED_SENDER',
        untrustedSender: true,
        untrustedReason: senderCheck.reason,
        emailCodeSuggestion: untrustedSuggestion,
        codeSource: itemSource,
        supplierCodeRef: existingItemCode,
        commitDeduction: item?.commitDeduction || thread.commitDeduction || null,
        status: 'untrusted_sender_rejected',
        codeIsPaymentConfirmation: false
      });
      continue;
    }

    // ---- 4. 6-Stage Analysis of ONLY the Newest Unprocessed Message ----
    let suggestion = analyzeSupplierInboundMessage(latestInbound, {
      order,
      item,
      thread,
      supplier
    });

    // ---- 5. Đề 14 — 3-Tier Zero-Storage Attachment Pipeline (Pure-JS PDF -> GAS OCR Relay -> Fail-Closed) ----
    let ocrQueuedJobId = '';
    let attachmentSourceMeta = null;
    const eligibleAtts = filterConfirmationAttachments(latestInbound.attachments || []);
    if (
      !suggestion.bestCode
      && suggestion.intent !== SUPPLIER_EMAIL_INTENTS.CANCEL_OR_HOLD
      && suggestion.intent !== SUPPLIER_EMAIL_INTENTS.PAYMENT_RECEIPT
      && eligibleAtts.length > 0
    ) {
      for (const att of eligibleAtts) {
        // Tier 1: Pure-JS PDF text extraction (FlateDecode + /Encrypt guard)
        if (att.isPdf) {
          let pdfBytes = null;
          if (att.inlineDataBase64) {
            try {
              const cleanB64 = String(att.inlineDataBase64).replace(/-/g, '+').replace(/_/g, '/');
              const binStr = atob(cleanB64);
              pdfBytes = new Uint8Array(binStr.length);
              for (let bi = 0; bi < binStr.length; bi += 1) pdfBytes[bi] = binStr.charCodeAt(bi);
            } catch {
              pdfBytes = null;
            }
          } else if (att.attachmentId && activeAccessToken) {
            try {
              const fetchedAtt = await gmailGetAttachment(
                activeAccessToken,
                latestMsgId,
                att.attachmentId,
                { maxBytes: OCR_JOB_MAX_BYTES },
                fetcher
              );
              pdfBytes = fetchedAtt.bytes;
            } catch (attErr) {
              attachmentSourceMeta = {
                filename: att.filename,
                mimeType: att.mimeType,
                page: 0,
                status: 'fetch_failed',
                errorCode: attErr?.code || 'ATTACHMENT_FETCH_FAILED'
              };
              continue;
            }
          }

          if (pdfBytes && pdfBytes.byteLength > 0) {
            const pdfRes = await extractTextFromPdfBytesPureJs(pdfBytes);
            if (pdfRes.encrypted) {
              // Tier 1 /Encrypt guard -> Fail-Closed Chờ CODE immediately!
              attachmentSourceMeta = {
                filename: att.filename,
                mimeType: att.mimeType,
                page: 0,
                status: 'encrypted_locked',
                errorCode: 'PDF_ENCRYPTED'
              };
              suggestion = {
                ...suggestion,
                bestCode: '',
                recommendedAction: 'HOLD_PENDING',
                confirmationClarity: 'ambiguous',
                mismatchReason: 'PDF_ENCRYPTED',
                sourceAttachment: attachmentSourceMeta
              };
              break;
            }
            if (pdfRes.ok && !pdfRes.needsOcr && pdfRes.text.trim()) {
              const pdfAnalysis = analyzeSupplierInboundMessage(
                {
                  ...latestInbound,
                  bodyText: pdfRes.text,
                  bodyHtml: ''
                },
                {
                  order,
                  item,
                  thread,
                  supplier,
                  sourceAttachment: {
                    filename: att.filename,
                    mimeType: att.mimeType,
                    page: 1,
                    pageCount: pdfRes.pageCount || 1,
                    method: 'pure_js_pdf',
                    status: 'extracted'
                  }
                }
              );
              attachmentSourceMeta = pdfAnalysis.sourceAttachment;
              if (pdfAnalysis.bestCode) {
                suggestion = pdfAnalysis;
                break;
              }
            }
            // Scanned PDF (pdfRes.needsOcr === true) falls through to Tier 2 OCR Relay below!
          }
        }

        // Tier 2: Enqueue Zero-Storage OCR Job (metadata ONLY in ops_ocr_jobs, 0 binary stored!)
        if (att.attachmentId && (att.size === 0 || att.size <= OCR_JOB_MAX_BYTES)) {
          const jobId = cleanOpsDocId(
            `ocr_${dataEnv}_${thread.threadDocId}_${latestMsgId}_${att.partId || '0'}`,
            120
          );
          ocrQueuedJobId = jobId;
          attachmentSourceMeta = {
            filename: att.filename,
            mimeType: att.mimeType,
            sizeBytes: att.size || 0,
            page: 0,
            method: 'gas_drive_ocr',
            status: 'ocr_queued',
            jobId
          };
          lightWrites.push({
            collection: OPS_OCR_JOBS_COLLECTION,
            docId: jobId,
            data: {
              jobId,
              dataEnv,
              threadDocId: thread.threadDocId,
              orderCode: effectiveOrderCode,
              itemId: effectiveItemId,
              serviceItemId: effectiveItemId,
              mailboxEmail,
              gmailThreadId: thread.gmailThreadId || '',
              gmailMessageId: latestMsgId,
              attachmentId: att.attachmentId,
              filename: sanitizeOpsText(att.filename, 180),
              mimeType: sanitizeOpsText(att.mimeType, 80),
              sizeBytes: att.size || 0,
              senderEmail: senderCheck.senderEmail,
              subject: sanitizeOpsText(latestInbound.subject || '', 240),
              status: 'pending',
              attempts: 0,
              maxAttempts: OCR_JOB_MAX_ATTEMPTS,
              leaseUntilMs: 0,
              createdAt: nowIso,
              updatedAt: nowIso
            },
            mask: [
              'jobId', 'dataEnv', 'threadDocId', 'orderCode', 'itemId', 'serviceItemId',
              'mailboxEmail', 'gmailThreadId', 'gmailMessageId', 'attachmentId', 'filename',
              'mimeType', 'sizeBytes', 'senderEmail', 'subject', 'status', 'attempts',
              'maxAttempts', 'leaseUntilMs', 'createdAt', 'updatedAt'
            ]
          });
          suggestion = {
            ...suggestion,
            recommendedAction: 'HOLD_PENDING',
            sourceAttachment: attachmentSourceMeta
          };
          break;
        } else if (att.size > OCR_JOB_MAX_BYTES) {
          // Tier 3: Oversize attachment -> Fail-Closed Chờ CODE
          attachmentSourceMeta = {
            filename: att.filename,
            mimeType: att.mimeType,
            sizeBytes: att.size,
            page: 0,
            status: 'oversize_skipped',
            errorCode: 'ATTACHMENT_TOO_LARGE_FOR_OCR'
          };
          suggestion = {
            ...suggestion,
            recommendedAction: 'HOLD_PENDING',
            mismatchReason: 'ATTACHMENT_TOO_LARGE_FOR_OCR',
            sourceAttachment: attachmentSourceMeta
          };
        }
      }
    }

    const resolvedSourceThreadId = String(latestInbound?.gmailThreadId || thread.gmailThreadId || '').trim();
    const resolvedGmailWebUrl = buildGmailWebUrl(resolvedSourceThreadId) || base.gmailWebUrl;
    const emailCodeSuggestion = {
      intent: suggestion.intent,
      recommendedAction: suggestion.recommendedAction,
      candidates: suggestion.candidates,
      rejectedCandidates: suggestion.rejectedCandidates || [],
      bestCode: suggestion.bestCode,
      confidence: suggestion.confidence,
      confirmationClarity: suggestion.confirmationClarity,
      multipleFound: suggestion.multipleFound,
      conflictWithManual: suggestion.conflictWithManual,
      conflictWithExisting: Boolean(suggestion.conflictWithExisting),
      keepExistingCode: suggestion.keepExistingCode || '',
      contextMismatch: Boolean(suggestion.contextMismatch),
      mismatchReason: suggestion.mismatchReason || '',
      conditionalConfirmation: Boolean(suggestion.conditionalConfirmation),
      conditionalNote: suggestion.conditionalNote || '',
      evidenceSnippet: suggestion.evidenceSnippet || sanitizeOpsText(latestInbound.snippet || '', 240),
      verifiedSenderEmail: senderCheck.senderEmail,
      sourceThreadId: resolvedSourceThreadId,
      sourceMessageId: latestMsgId,
      gmailWebUrl: resolvedGmailWebUrl,
      codeSuggestionBadge: AI_CODE_SUGGESTION_BADGE,
      aiActorName: AI_SYSTEM_ACTOR_NAME,
      aiSuggestedAt: nowIso,
      crossThreadMatched: Boolean(senderCheck.crossThread),
      crossThreadProof: senderCheck.crossThreadProof || '',
      sourceAttachment: suggestion.sourceAttachment || attachmentSourceMeta || null,
      ocrPending: Boolean(ocrQueuedJobId),
      ocrJobId: ocrQueuedJobId,
      receivedAt: lastSupplierReplyAt,
      suggestedAt: nowIso,
      appliedAt: '',
      appliedBy: '',
      extractedAt: nowIso,
      syncedBy: actor.email
    };

    const metaPatches = [];
    if (!pending && item) {
      metaPatches.push({
        collection: OPS_COLLECTIONS.ORDER_ITEMS,
        docId: effectiveItemId,
        data: {
          emailCodeSuggestion,
          gmailWebUrl: resolvedGmailWebUrl,
          sourceThreadId: resolvedSourceThreadId,
          sourceMessageId: latestMsgId,
          lastSupplierReplyAt,
          updatedAt: nowIso
        },
        mask: ['emailCodeSuggestion', 'gmailWebUrl', 'sourceThreadId', 'sourceMessageId', 'lastSupplierReplyAt', 'updatedAt']
      });
    }
    const threadMetaData = {
      processedMessageIds: nextProcessedIds,
      lastProcessedMessageId: latestMsgId || thread.lastProcessedMessageId || '',
      lastProcessedInternalDateMs: nextLastInternalMs,
      lastInboundAt: lastSupplierReplyAt,
      lastInboundSnippet: sanitizeOpsText(latestInbound?.snippet || '', 300),
      updatedAt: nowIso
    };
    if (latestMsg) {
      const allRefs = parsedMessages.map((m) => m.rfcMessageId).filter(Boolean).join(' ');
      threadMetaData.lastGmailMessageId = latestMsg.gmailMessageId || thread.lastGmailMessageId || '';
      threadMetaData.lastRfcMessageId = latestMsg.rfcMessageId || thread.lastRfcMessageId || '';
      threadMetaData.references = allRefs || thread.references || '';
      threadMetaData.messageCount = parsedMessages.length;
    }
    metaPatches.push({
      collection: OPS_COLLECTIONS.EMAIL_THREADS,
      docId: thread.threadDocId,
      data: threadMetaData,
      mask: Object.keys(threadMetaData)
    });

    const result = {
      ...base,
      gmailWebUrl: resolvedGmailWebUrl,
      sourceThreadId: resolvedSourceThreadId,
      sourceMessageId: latestMsgId,
      crossThreadMatched: Boolean(senderCheck.crossThread),
      crossThreadProof: senderCheck.crossThreadProof || '',
      inboundCount: inbound.length,
      intent: suggestion.intent,
      recommendedAction: suggestion.recommendedAction,
      emailCodeSuggestion,
      verifiedSenderEmail: senderCheck.senderEmail,
      ocrQueuedJobId,
      sourceAttachment: emailCodeSuggestion.sourceAttachment,
      codeSource: itemSource,
      supplierCodeRef: existingItemCode,
      suggestedSupplierCode: item?.suggestedSupplierCode || '',
      codeSuggestionBadge: item?.codeSuggestionBadge || '',
      itemStatus: item?.itemStatus,
      commitDeduction: item?.commitDeduction || thread.commitDeduction || null,
      status: 'synced',
      codeIsPaymentConfirmation: false
    };

    const pushWatch = (watchStatus, replyCheckStatus) => {
      if (!isGasPoll) return;
      lightWrites.push(buildLightWatchPatch(dataEnv, thread.threadDocId, {
        watchStatus,
        replyCheckStatus,
        lastPolledAt: nowIso,
        lastProcessedMessageId: latestMsgId || thread.lastProcessedMessageId || '',
        lastProcessedInternalDateMs: nextLastInternalMs,
        processedMessageIds: nextProcessedIds,
        watchExpiresAt,
        updatedAt: nowIso
      }));
    };
    const pushItemStatus = (replyCheckStatus) => {
      if (!pending && item && item.replyCheckStatus !== replyCheckStatus) {
        lightWrites.push({
          collection: OPS_COLLECTIONS.ORDER_ITEMS,
          docId: effectiveItemId,
          data: { replyCheckStatus, updatedAt: nowIso },
          mask: ['replyCheckStatus', 'updatedAt']
        });
      }
    };
    const targetSalesEmail = normalizeValidEmail(
      order?.salesEmail || thread.salesEmail || order?.createdByEmail || thread.actualActorLoginEmail || ''
    );

    // ---- 6. Intent-based action routing ----
    // A) Đề 11: CANCEL_OR_HOLD -> keep existing CODE untouched, record codeCancelAlert & alert Sales!
    if (suggestion.intent === SUPPLIER_EMAIL_INTENTS.CANCEL_OR_HOLD) {
      result.replyCheckStatus = REPLY_CHECK_STATUSES.NEEDS_REVIEW;
      result.recommendedAction = suggestion.recommendedAction || 'ALERT_CANCEL_REVIEW';
      const cancelAlert = {
        active: true,
        intent: suggestion.intent,
        messageId: latestMsgId,
        from: senderCheck.senderEmail,
        subject: sanitizeOpsText(latestInbound.subject || '', 240),
        snippet: emailCodeSuggestion.evidenceSnippet,
        detectedAt: nowIso
      };
      result.codeCancelAlert = cancelAlert;
      lightWrites.push(...metaPatches);
      if (!pending && item) {
        lightWrites.push({
          collection: OPS_COLLECTIONS.ORDER_ITEMS,
          docId: effectiveItemId,
          data: {
            codeCancelAlert: cancelAlert,
            replyCheckStatus: REPLY_CHECK_STATUSES.NEEDS_REVIEW,
            updatedAt: nowIso
          },
          mask: ['codeCancelAlert', 'replyCheckStatus', 'updatedAt']
        });
        const cancelBell = buildCodeCancelAlertBellNotificationDoc({
          dataEnv,
          orderCode: effectiveOrderCode,
          itemId: effectiveItemId,
          messageId: latestMsgId,
          supplierName: item.supplierName || item.title || thread.supplierName || '',
          targetSalesEmail,
          branchCode: order?.branchCode || thread.branchCode || '',
          actor,
          snippet: emailCodeSuggestion.evidenceSnippet,
          nowIso
        });
        if (cancelBell) {
          lightWrites.push({
            collection: OPS_COLLECTIONS.NOTIFICATIONS,
            docId: cancelBell.notificationId,
            data: cancelBell,
            mask: Object.keys(cancelBell)
          });
          result.bellNotificationId = cancelBell.notificationId;
          result.salesAlertEmail = targetSalesEmail;
        }
      }
      pushWatch('post_confirm_watch', REPLY_CHECK_STATUSES.NEEDS_REVIEW);
      results.push(result);
      continue;
    }

    // B) Đề 09 & Đề 10: PAYMENT_RECEIPT ONLY -> never create new CODE, keep existing state!
    if (suggestion.intent === SUPPLIER_EMAIL_INTENTS.PAYMENT_RECEIPT) {
      result.replyCheckStatus = existingItemCode
        ? (itemSource === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED)
        : REPLY_CHECK_STATUSES.WAITING;
      result.recommendedAction = 'IGNORE_PAYMENT_ONLY';
      lightWrites.push(...metaPatches);
      pushWatch(existingItemCode || pendingConfirmed ? 'post_confirm_watch' : 'waiting_reply', result.replyCheckStatus);
      results.push(result);
      continue;
    }

    // C) Existing CODE present (manual or email_suggested) -> NEVER overwrite!
    //    If newer email brings a DIFFERENT clear CODE (Đề 17), record conflict alert + history + Sales bell!
    if (existingItemCode || pendingConfirmed) {
      const keptCode = existingItemCode || String(thread.confirmedCode || '').trim();
      result.replyCheckStatus = itemSource === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED;
      result.supplierCodeRef = keptCode;
      if (!pending && item && suggestion.confirmationClarity === 'clear' && suggestion.bestCode && suggestion.bestCode !== keptCode) {
        const incomingCode = suggestion.bestCode;
        const conflictAlert = {
          active: true,
          existingCode: keptCode,
          incomingCode,
          messageId: latestMsgId,
          from: senderCheck.senderEmail,
          subject: sanitizeOpsText(latestInbound.subject || '', 240),
          snippet: emailCodeSuggestion.evidenceSnippet,
          detectedAt: nowIso
        };
        const nextHistory = appendSupplierCodeHistoryEntry(item.supplierCodeHistory, {
          action: 'incoming_code_conflict',
          previousCode: keptCode,
          incomingCode,
          keptCode,
          source: 'email_conflict',
          messageId: latestMsgId,
          from: senderCheck.senderEmail,
          evidenceSnippet: emailCodeSuggestion.evidenceSnippet,
          receivedAt: lastSupplierReplyAt,
          suggestedAt: nowIso,
          appliedAt: '',
          appliedBy: '',
          at: nowIso
        });
        lightWrites.push({
          collection: OPS_COLLECTIONS.ORDER_ITEMS,
          docId: effectiveItemId,
          data: {
            suggestedSupplierCode: incomingCode,
            codeSuggestionPending: true,
            codeConflictAlert: conflictAlert,
            supplierCodeHistory: nextHistory,
            updatedAt: nowIso
          },
          mask: ['suggestedSupplierCode', 'codeSuggestionPending', 'codeConflictAlert', 'supplierCodeHistory', 'updatedAt']
        });
        result.recommendedAction = 'ALERT_CONFLICT_KEEP_EXISTING';
        result.suggestedSupplierCode = incomingCode;
        result.codeSuggestionPending = true;
        result.codeConflictAlert = conflictAlert;
        const bellDoc = buildCodeVerificationBellNotificationDoc({
          dataEnv,
          orderCode: effectiveOrderCode,
          itemId: effectiveItemId,
          suggestedCode: incomingCode,
          existingCode: keptCode,
          supplierName: item.supplierName || item.title || thread.supplierName || '',
          targetSalesEmail,
          branchCode: order?.branchCode || thread.branchCode || '',
          actor,
          nowIso,
          isConflictWithExisting: true
        });
        if (bellDoc) {
          lightWrites.push({
            collection: OPS_COLLECTIONS.NOTIFICATIONS,
            docId: bellDoc.notificationId,
            data: bellDoc,
            mask: Object.keys(bellDoc)
          });
          result.bellNotificationId = bellDoc.notificationId;
          result.salesAlertEmail = targetSalesEmail;
        }
      }
      lightWrites.push(...metaPatches);
      pushItemStatus(result.replyCheckStatus);
      // POST-CONFIRM WATCH: keep polling until checkOut + 3 days!
      pushWatch('post_confirm_watch', result.replyCheckStatus);
      results.push(result);
      continue;
    }

    // D) Empty CODE, not clear (ambiguous / no code / OCR queued / encrypted PDF) -> Chờ CODE!
    const isClear = suggestion.confirmationClarity === 'clear' && Boolean(suggestion.bestCode);
    if (!isClear) {
      result.replyCheckStatus = REPLY_CHECK_STATUSES.NEEDS_REVIEW;
      result.recommendedAction = 'HOLD_PENDING';
      lightWrites.push(...metaPatches);
      if (pending) {
        lightWrites.push({
          collection: OPS_COLLECTIONS.EMAIL_THREADS,
          docId: thread.threadDocId,
          data: { emailCodeSuggestion, lastReplyCheckStatus: result.replyCheckStatus, updatedAt: nowIso },
          mask: ['emailCodeSuggestion', 'lastReplyCheckStatus', 'updatedAt']
        });
      } else {
        pushItemStatus(result.replyCheckStatus);
      }
      pushWatch('waiting_reply', result.replyCheckStatus);
      results.push(result);
      continue;
    }

    if (confirmJobs.length >= maxConfirmJobs) {
      result.replyCheckStatus = REPLY_CHECK_STATUSES.WAITING;
      result.deferred = true;
      results.push(result);
      continue;
    }

    const resultIndex = results.length;
    results.push(result);
    confirmJobs.push({
      resultIndex,
      thread,
      pending,
      dataEnv,
      suggestion,
      emailCodeSuggestion,
      latestInbound,
      processedMessageIds: nextProcessedIds,
      lastProcessedInternalDateMs: nextLastInternalMs,
      metaPatches
    });
  }

  // ---- 7. Execute CODE suggestion jobs (1 safe transaction each; 0 itemStatus/Commit mutation) ----
  for (const job of confirmJobs) {
    const target = results[job.resultIndex];
    let out;
    try {
      out = job.pending
        ? await autoConfirmPendingThreadInTx({
          env,
          saToken,
          actor,
          fetcher,
          thread: job.thread,
          dataEnv: job.dataEnv,
          suggestion: job.suggestion,
          emailCodeSuggestion: job.emailCodeSuggestion,
          nowIso,
          processedMessageIds: job.processedMessageIds,
          lastProcessedInternalDateMs: job.lastProcessedInternalDateMs
        })
        : await autoConfirmItemInTx({
          env,
          saToken,
          actor,
          fetcher,
          thread: job.thread,
          itemId: job.thread.serviceItemId || job.thread.itemId,
          orderCode: String(job.thread.orderCode || '').toUpperCase(),
          dataEnv: job.dataEnv,
          suggestion: job.suggestion,
          emailCodeSuggestion: job.emailCodeSuggestion,
          latestInbound: job.latestInbound,
          nowIso,
          processedMessageIds: job.processedMessageIds,
          lastProcessedInternalDateMs: job.lastProcessedInternalDateMs
        });
    } catch (err) {
      out = { replyCheckStatus: REPLY_CHECK_STATUSES.SYNC_ERROR, error: err?.code || err?.message || 'AUTO_CONFIRM_FAILED' };
    }
    if (out.wrote) confirmedWrites += 1;
    Object.assign(target, {
      replyCheckStatus: out.replyCheckStatus,
      recommendedAction: out.recommendedAction || target.recommendedAction,
      codeSource: out.codeSource ?? target.codeSource,
      supplierCodeSource: out.supplierCodeSource ?? target.supplierCodeSource,
      codeSuggestionBadge: out.codeSuggestionBadge ?? target.codeSuggestionBadge,
      aiActorName: out.aiActorName ?? target.aiActorName,
      aiSuggestedAt: out.aiSuggestedAt ?? target.aiSuggestedAt,
      gmailWebUrl: out.gmailWebUrl || target.gmailWebUrl || '',
      sourceThreadId: out.sourceThreadId || target.sourceThreadId || '',
      sourceMessageId: out.sourceMessageId || target.sourceMessageId || '',
      aiCommentId: out.aiCommentId || target.aiCommentId || '',
      supplierCodeRef: out.supplierCodeRef ?? target.supplierCodeRef,
      suggestedSupplierCode: out.suggestedSupplierCode ?? target.suggestedSupplierCode,
      emailCodeSuggestion: out.emailCodeSuggestion ?? target.emailCodeSuggestion,
      lastSupplierReplyAt: out.lastSupplierReplyAt ?? target.lastSupplierReplyAt,
      codeSuggestionPending: out.codeSuggestionPending ?? target.codeSuggestionPending,
      codeConflictAlert: out.codeConflictAlert ?? target.codeConflictAlert,
      bellNotificationId: out.bellNotificationId || target.bellNotificationId || '',
      salesAlertEmail: out.salesAlertEmail || target.salesAlertEmail || '',
      commitDeduction: out.commitDeduction ?? target.commitDeduction,
      itemStatus: out.itemStatus ?? target.itemStatus,
      error: out.error || undefined,
      reason: out.reason || undefined
    });
    if (out.replyCheckStatus === REPLY_CHECK_STATUSES.CONFIRMED && !out.skipped) {
      lightWrites.push(...job.metaPatches.filter((p) => p.collection === OPS_COLLECTIONS.EMAIL_THREADS));
    } else {
      lightWrites.push(...job.metaPatches);
      if (isGasPoll && out.replyCheckStatus !== REPLY_CHECK_STATUSES.SYNC_ERROR) {
        lightWrites.push(buildLightWatchPatch(job.dataEnv, job.thread.threadDocId, {
          watchStatus: out.replyCheckStatus === REPLY_CHECK_STATUSES.MANUAL_KEPT ? 'post_confirm_watch' : 'waiting_reply',
          replyCheckStatus: out.replyCheckStatus,
          lastPolledAt: nowIso,
          processedMessageIds: job.processedMessageIds,
          lastProcessedInternalDateMs: job.lastProcessedInternalDateMs,
          updatedAt: nowIso
        }));
      }
    }
  }

  // ---- 8. Light patches: ONE transaction (begin + commit only) ----
  let updatedCount = confirmedWrites;
  if (lightWrites.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const w of lightWrites) {
        tx.set(w.collection, w.docId, w.data, { updateMask: w.mask });
      }
    }, { fetcher }).catch(() => null);
    updatedCount += lightWrites.filter((w) => w.collection === OPS_COLLECTIONS.ORDER_ITEMS).length;
  }

  // ---- 9. Bump per-recipient notification stamp for inbound NCC bell notifications (Web + Bell ONLY, 0 duplicate email) ----
  const envByThreadDocId = new Map();
  for (const t of threads) {
    if (t?.threadDocId) envByThreadDocId.set(t.threadDocId, t.dataEnv === 'live' ? 'live' : 'pilot');
  }
  const stampEmailsByEnv = new Map();
  for (const r of results) {
    if (!r?.bellNotificationId || !r?.salesAlertEmail) continue;
    const envKey = envByThreadDocId.get(r.threadDocId) || 'pilot';
    if (!stampEmailsByEnv.has(envKey)) stampEmailsByEnv.set(envKey, new Set());
    stampEmailsByEnv.get(envKey).add(String(r.salesAlertEmail).trim().toLowerCase());
  }
  for (const [envKey, emailSet] of stampEmailsByEnv.entries()) {
    const recipientIdentities = Array.from(emailSet).filter(Boolean).map((email) => ({ email }));
    if (recipientIdentities.length > 0) {
      await bumpNotifStamp(
        env,
        saToken,
        {
          dataEnv: envKey,
          recipientIdentities,
          includeFounderRole: true,
          eventType: 'supplier_reply_bell'
        },
        fetcher
      ).catch(() => null);
    }
  }

  return { results, updatedCount };
}

async function handleSyncSupplierReplies({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const maxThreads = Math.min(
    OPS_CONSTANTS.MAX_EMAIL_SYNC_THREADS,
    Math.max(1, Math.floor(Number(body.maxThreads) || OPS_CONSTANTS.MAX_EMAIL_SYNC_THREADS))
  );
  const filterOrderCode = cleanOpsDocId(body.orderCode || '', 40).toUpperCase();
  const filterItemIds = new Set(
    (Array.isArray(body.itemIds) ? body.itemIds : []).concat(body.itemId ? [body.itemId] : [])
      .map((id) => cleanOpsDocId(id, 96)).filter(Boolean)
  );
  const filterThreadDocIds = new Set(
    (Array.isArray(body.threadDocIds) ? body.threadDocIds : []).concat(body.threadDocId ? [body.threadDocId] : [])
      .map((id) => cleanOpsDocId(id, 128)).filter(Boolean)
  );
  const pendingAttachOnly = body.pendingAttachOnly === true;
  const targetDataEnv = body.dataEnv === 'live' ? 'live' : config.activeDataEnv;

  const simulateRaw = body.simulatePilotReply;
  const wantsSimulation = Boolean(simulateRaw);
  if (wantsSimulation && targetDataEnv !== 'pilot') {
    return jsonResponse({
      ok: false,
      error: 'PILOT_ONLY_SIMULATION',
      message: 'Mô phỏng NCC phản hồi chỉ được phép chạy trên môi trường Pilot.'
    }, 403, corsHeaders);
  }
  const simulateSpec = wantsSimulation ? (simulateRaw === true ? {} : (typeof simulateRaw === 'object' ? simulateRaw : {})) : null;
  const hasScopeFilter = Boolean(filterOrderCode || filterItemIds.size > 0 || filterThreadDocIds.size > 0);

  let rawThreadDocs = [];
  if (filterThreadDocIds.size > 0) {
    const docNames = [...filterThreadDocIds].map((id) => fsDocName(env, OPS_COLLECTIONS.EMAIL_THREADS, id));
    const snapMap = await fsBatchGetDocs(env, saToken, docNames, null, fetcher).catch(() => new Map());
    for (const id of filterThreadDocIds) {
      const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.EMAIL_THREADS, id));
      if (snap?.exists && snap.data) {
        rawThreadDocs.push({ id, data: snap.data });
      }
    }
  } else if (filterOrderCode) {
    const seenIds = new Set();
    if (filterItemIds.size > 0) {
      const directIds = [...filterItemIds].map((iid) => buildThreadDocId(filterOrderCode, iid));
      const directNames = directIds.map((id) => fsDocName(env, OPS_COLLECTIONS.EMAIL_THREADS, id));
      const snapMap = await fsBatchGetDocs(env, saToken, directNames, null, fetcher).catch(() => new Map());
      for (const id of directIds) {
        const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.EMAIL_THREADS, id));
        if (snap?.exists && snap.data) {
          seenIds.add(id);
          rawThreadDocs.push({ id, data: snap.data });
        }
      }
    }
    if (rawThreadDocs.length === 0 || filterItemIds.size === 0 || rawThreadDocs.length < filterItemIds.size) {
      const qRes = await fsRunQuery(
        env,
        saToken,
        OPS_COLLECTIONS.EMAIL_THREADS,
        { fieldPath: 'orderCode', op: 'EQUAL', value: filterOrderCode, limit: 100 },
        fetcher
      ).catch(() => ({ docs: [] }));
      for (const doc of (qRes.docs || [])) {
        if (!doc?.id || seenIds.has(doc.id)) continue;
        seenIds.add(doc.id);
        rawThreadDocs.push(doc);
      }
    }
  } else if (filterItemIds.size > 0) {
    const qRes = await fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.EMAIL_THREADS,
      { fieldPath: 'itemId', op: 'IN', values: [...filterItemIds], limit: 100 },
      fetcher
    ).catch(() => ({ docs: [] }));
    rawThreadDocs = qRes.docs || [];
  } else {
    const listed = await fsListCollection(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, { pageSize: 200 }, fetcher);
    rawThreadDocs = listed.docs || [];
  }

  const needsSyncBranchLookup = isBranchScopedManager(actor)
    && rawThreadDocs.some((d) => isPendingAttachThread(d?.data) && !formatCanonicalBranchCode(d?.data?.branchCode || d?.data?.branch || ''));
  const syncStaffBranchByEmail = needsSyncBranchLookup
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  const allCandidates = [];
  for (const doc of rawThreadDocs) {
    const t = { threadDocId: doc.id, ...(doc.data || {}) };
    if (!t.gmailThreadId) continue;
    const pending = isPendingAttachThread(t);
    if (pending) {
      if (!canActorAccessPendingThread(actor, t, { staffBranchByEmail: syncStaffBranchByEmail })) continue;
      if (filterOrderCode || filterItemIds.size > 0) continue;
      if (filterThreadDocIds.size > 0 && !filterThreadDocIds.has(t.threadDocId)) continue;
      if (simulateSpec && !hasScopeFilter && String(t.salesEmail || t.actualActorLoginEmail || '').toLowerCase() !== actor.email) continue;
    } else {
      if (!t.itemId || !t.orderCode) continue;
      if (pendingAttachOnly) continue;
      if (filterThreadDocIds.size > 0 && !filterThreadDocIds.has(t.threadDocId)) continue;
      if (filterOrderCode && String(t.orderCode).toUpperCase() !== filterOrderCode) continue;
      if (filterItemIds.size > 0 && !filterItemIds.has(t.itemId)) continue;
      if (simulateSpec && !hasScopeFilter && String(t.actualActorLoginEmail || '').toLowerCase() !== actor.email) continue;
    }
    if (isSimulatedThread(t)) {
      // Simulated Pilot threads are ONLY processed on Pilot (never touch Gmail)
      if (targetDataEnv !== 'pilot') continue;
    }
    if (t.dataEnv && t.dataEnv !== targetDataEnv) continue;
    allCandidates.push(t);
  }

  // Strictly enforce <= MAX_EMAIL_SYNC_THREADS (8) per call to stay well inside Cloudflare 50-subrequest ceiling
  const batch = allCandidates.slice(0, maxThreads);
  const remainingCount = Math.max(0, allCandidates.length - batch.length);

  if (!batch.length) {
    return jsonResponse({
      ok: true,
      scannedCount: 0,
      updatedCount: 0,
      remainingCount: 0,
      hasMore: false,
      maxThreads: OPS_CONSTANTS.MAX_EMAIL_SYNC_THREADS,
      results: []
    });
  }

  const { results, updatedCount } = await processSupplierReplyThreads({
    env,
    saToken,
    actor,
    fetcher,
    threads: batch,
    simulateSpec,
    maxConfirmJobs: SYNC_MAX_CONFIRM_JOBS_PER_CALL
  });

  return jsonResponse({
    ok: true,
    scannedCount: batch.length,
    updatedCount,
    remainingCount,
    hasMore: remainingCount > 0,
    maxThreads: OPS_CONSTANTS.MAX_EMAIL_SYNC_THREADS,
    results
  });
}

const ACTIVE_WATCH_STATUSES = new Set(['waiting_reply', 'post_confirm_watch', 'confirmed', 'manual_kept']);

function compareWatchDocsByPriority(a, b) {
  const prioA = String(a?.data?.watchStatus || a?.watchStatus || '') === 'waiting_reply' ? 0 : 1;
  const prioB = String(b?.data?.watchStatus || b?.watchStatus || '') === 'waiting_reply' ? 0 : 1;
  if (prioA !== prioB) return prioA - prioB;
  const pollA = String(a?.data?.lastPolledAt || a?.lastPolledAt || '');
  const pollB = String(b?.data?.lastPolledAt || b?.lastPolledAt || '');
  return pollA.localeCompare(pollB);
}

export async function listGasWatchCandidates(env, saToken, fetcher, scanLimit = 80) {
  const safeLimit = Math.max(1, Math.min(300, Number(scanLimit) || 80));
  const runWatchQuery = async (where, limit) => {
    const res = await fetcher(`${fsBaseUrl(env)}:runQuery`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: OPS_COLLECTIONS.LOOKUP_INDEX }],
          where,
          limit
        }
      })
    });
    if (!res?.ok) return null;
    const rows = await res.json();
    const docs = [];
    for (const row of (Array.isArray(rows) ? rows : [])) {
      if (!row?.document?.name) continue;
      docs.push({ id: String(row.document.name).split('/').pop(), data: parseFirestoreDoc(row.document) });
    }
    return docs;
  };

  try {
    // Tier 1: Strictly prioritize waiting_reply threads FIRST so old post_confirm_watch threads NEVER starve new bookings!
    const waitingDocs = await runWatchQuery(
      {
        fieldFilter: {
          field: { fieldPath: 'watchStatus' },
          op: 'EQUAL',
          value: { stringValue: 'waiting_reply' }
        }
      },
      safeLimit
    );
    if (Array.isArray(waitingDocs)) {
      waitingDocs.sort(compareWatchDocsByPriority);
      const seen = new Set(waitingDocs.map((d) => d.id));
      const remaining = Math.max(0, safeLimit - waitingDocs.length);
      let secondaryDocs = [];
      if (remaining > 0) {
        const secRes = await runWatchQuery(
          {
            fieldFilter: {
              field: { fieldPath: 'watchStatus' },
              op: 'IN',
              value: {
                arrayValue: {
                  values: [
                    { stringValue: 'post_confirm_watch' },
                    { stringValue: 'confirmed' },
                    { stringValue: 'manual_kept' }
                  ]
                }
              }
            }
          },
          remaining
        );
        if (Array.isArray(secRes)) {
          secondaryDocs = secRes.filter((d) => d?.id && !seen.has(d.id));
          secondaryDocs.sort(compareWatchDocsByPriority);
        }
      }
      return [...waitingDocs, ...secondaryDocs];
    }
  } catch {
    // fall through to bounded list fallback
  }
  const listed = await fsListCollection(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }));
  const filtered = (listed.docs || []).filter(
    (d) => String(d.id || '').startsWith('watch__') && ACTIVE_WATCH_STATUSES.has(String(d.data?.watchStatus || ''))
  );
  filtered.sort(compareWatchDocsByPriority);
  return filtered.slice(0, safeLimit);
}

function watchDocToThread(doc) {
  const d = doc.data || {};
  const itemId = String(d.serviceItemId || d.itemId || '');
  return {
    threadDocId: String(d.threadDocId || ''),
    orderCode: String(d.orderCode || ''),
    itemId,
    serviceItemId: itemId,
    salesEmail: String(d.salesEmail || ''),
    supplierName: String(d.supplierName || ''),
    guestRepName: String(d.guestRepName || ''),
    checkIn: String(d.checkIn || ''),
    checkOut: String(d.checkOut || ''),
    roomName: String(d.roomName || ''),
    gmailThreadId: String(d.gmailThreadId || ''),
    lastRfcMessageId: String(d.lastRfcMessageId || ''),
    references: String(d.references || ''),
    to: String(d.to || ''),
    cc: Array.isArray(d.cc) ? d.cc : [],
    senderCompanyEmail: String(d.senderCompanyEmail || ''),
    supplierCode: String(d.supplierCode || ''),
    pendingAttach: d.pendingAttach === true,
    dataEnv: d.dataEnv === 'live' ? 'live' : 'pilot',
    deliveryMode: d.simulated === true ? 'PILOT_SIMULATED' : '',
    watchStatus: String(d.watchStatus || 'waiting_reply'),
    lastPolledAt: String(d.lastPolledAt || ''),
    lastProcessedMessageId: String(d.lastProcessedMessageId || ''),
    lastProcessedInternalDateMs: Number(d.lastProcessedInternalDateMs) || 0,
    processedMessageIds: Array.isArray(d.processedMessageIds) ? d.processedMessageIds : [],
    watchExpiresAt: String(d.watchExpiresAt || '')
  };
}

/**
 * Đề 14 Tier 2 — Claim pending or lease-expired OCR jobs (120s lease, max 3 attempts, 0 binary stored).
 */
async function handleGasClaimOcrJobs({ env, saToken, body, fetcher }) {
  const limit = Math.min(3, Math.max(1, Math.floor(Number(body?.limit) || 2)));
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const leaseUntilMs = nowMs + OCR_JOB_LEASE_MS;

  const listed = await fsListCollection(env, saToken, OPS_OCR_JOBS_COLLECTION, { pageSize: 100 }, fetcher).catch(() => ({ docs: [] }));
  const eligible = [];
  for (const doc of (listed.docs || [])) {
    const d = doc?.data;
    if (!d || typeof d !== 'object') continue;
    const status = String(d.status || '');
    const attempts = Math.max(0, Number(d.attempts) || 0);
    const maxAttempts = Math.max(1, Number(d.maxAttempts) || OCR_JOB_MAX_ATTEMPTS);
    if (attempts >= maxAttempts) continue;
    const isPending = status === 'pending';
    const isExpiredLease = status === 'leased' && (Number(d.leaseUntilMs) || 0) < nowMs;
    if (isPending || isExpiredLease) {
      eligible.push({ jobId: doc.id, ...d });
    }
  }
  eligible.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const picked = eligible.slice(0, limit);
  if (!picked.length) {
    return jsonResponse({ ok: true, jobs: [], count: 0 });
  }

  const claimed = [];
  await runFirestoreTransaction(env, saToken, async (tx) => {
    const snaps = await tx.batchGet(picked.map((j) => fsDocName(env, OPS_OCR_JOBS_COLLECTION, j.jobId)));
    for (const j of picked) {
      const snap = snaps.get(fsDocName(env, OPS_OCR_JOBS_COLLECTION, j.jobId));
      const cur = snap?.exists ? snap.data : null;
      if (!cur) continue;
      const curAttempts = Math.max(0, Number(cur.attempts) || 0);
      const curMax = Math.max(1, Number(cur.maxAttempts) || OCR_JOB_MAX_ATTEMPTS);
      const canClaim = curAttempts < curMax && (cur.status === 'pending' || (cur.status === 'leased' && (Number(cur.leaseUntilMs) || 0) < nowMs));
      if (!canClaim) continue;
      const nextAttempts = curAttempts + 1;
      tx.set(OPS_OCR_JOBS_COLLECTION, j.jobId, {
        status: 'leased',
        attempts: nextAttempts,
        leaseUntilMs,
        leasedAt: nowIso,
        updatedAt: nowIso
      }, { updateMask: ['status', 'attempts', 'leaseUntilMs', 'leasedAt', 'updatedAt'] });
      claimed.push({
        jobId: j.jobId,
        filename: cur.filename || '',
        mimeType: cur.mimeType || 'application/pdf',
        sizeBytes: Number(cur.sizeBytes) || 0,
        attempts: nextAttempts,
        leaseUntilMs
      });
    }
  }, { fetcher });

  return jsonResponse({ ok: true, jobs: claimed, count: claimed.length, leaseMs: OCR_JOB_LEASE_MS });
}

/**
 * Đề 14 Tier 2 — Stream attachment binary directly from Gmail to GAS (HMAC + leased jobId, ZERO permanent storage).
 */
async function handleGasFetchOcrBlob({ env, saToken, body, fetcher }) {
  const jobId = cleanOpsDocId(body?.jobId || '', 120);
  if (!jobId) {
    return jsonResponse({ ok: false, error: 'OCR_JOB_ID_REQUIRED' }, 400);
  }
  const jobSnap = await fsGetDoc(env, saToken, OPS_OCR_JOBS_COLLECTION, jobId, fetcher).catch(() => null);
  const job = jobSnap?.data;
  if (!job) {
    return jsonResponse({ ok: false, error: 'OCR_JOB_NOT_FOUND' }, 404);
  }
  const nowMs = Date.now();
  if (job.status !== 'leased' || (Number(job.leaseUntilMs) || 0) < nowMs) {
    return jsonResponse({ ok: false, error: 'OCR_JOB_LEASE_INVALID' }, 409);
  }

  const mailboxEmail = String(job.mailboxEmail || '').trim().toLowerCase();
  const credSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.MAIL_CREDENTIALS, mailboxEmail, fetcher).catch(() => null);
  if (!credSnap?.data?.encryptedTokens) {
    return jsonResponse({ ok: false, error: 'MAILBOX_CREDENTIAL_MISSING' }, 404);
  }
  const refreshed = await getRefreshedMailboxAccessToken(env, saToken, { companyEmail: mailboxEmail, ...credSnap.data }, fetcher);
  const attRes = await gmailGetAttachment(
    refreshed.accessToken,
    job.gmailMessageId,
    job.attachmentId,
    { maxBytes: OCR_JOB_MAX_BYTES },
    fetcher
  );

  if (String(body?.responseFormat || '').toLowerCase() === 'json') {
    let bin = '';
    for (let i = 0; i < attRes.bytes.length; i += 1) bin += String.fromCharCode(attRes.bytes[i]);
    return jsonResponse({
      ok: true,
      jobId,
      filename: job.filename || '',
      mimeType: job.mimeType || 'application/octet-stream',
      sizeBytes: attRes.bytes.byteLength,
      dataBase64: btoa(bin)
    });
  }

  return new Response(attRes.bytes, {
    status: 200,
    headers: {
      'Content-Type': job.mimeType || 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'X-TT-Ocr-Job-Id': jobId,
      'X-TT-Ocr-Filename': sanitizeOpsText(job.filename || 'attachment', 160),
      'X-TT-Ocr-MimeType': sanitizeOpsText(job.mimeType || 'application/octet-stream', 80)
    }
  });
}

/**
 * Đề 14 Tier 2/3 — Receive extracted OCR text from GAS Drive REST v3, re-read ops_order_items fresh
 * (anti-race against Sales manual edit during OCR wait!), extract CODE or Fail-Closed to Chờ CODE.
 */
async function handleGasSubmitOcrText({ env, saToken, body, fetcher }) {
  const jobId = cleanOpsDocId(body?.jobId || '', 120);
  if (!jobId) {
    return jsonResponse({ ok: false, error: 'OCR_JOB_ID_REQUIRED' }, 400);
  }
  const jobSnap = await fsGetDoc(env, saToken, OPS_OCR_JOBS_COLLECTION, jobId, fetcher).catch(() => null);
  const job = jobSnap?.data;
  if (!job) {
    return jsonResponse({ ok: false, error: 'OCR_JOB_NOT_FOUND' }, 404);
  }

  const nowIso = new Date().toISOString();
  const dataEnv = job.dataEnv === 'live' ? 'live' : 'pilot';
  const orderCode = String(job.orderCode || '').trim().toUpperCase();
  const itemId = String(job.serviceItemId || job.itemId || '').trim();
  const threadDocId = String(job.threadDocId || '').trim();

  const [orderSnap, itemSnap, threadSnap] = await Promise.all([
    orderCode ? fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher).catch(() => null) : Promise.resolve(null),
    itemId ? fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, itemId, fetcher).catch(() => null) : Promise.resolve(null),
    threadDocId ? fsGetDoc(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, fetcher).catch(() => null) : Promise.resolve(null)
  ]);

  const order = orderSnap?.data ? { orderCode, ...orderSnap.data } : null;
  const item = itemSnap?.data ? { itemId, ...itemSnap.data } : null;
  const thread = threadSnap?.data ? { threadDocId, ...threadSnap.data } : { threadDocId, orderCode, itemId, gmailThreadId: job.gmailThreadId || '' };
  const supCode = cleanOpsDocId(item?.supplierCode || thread.supplierCode || '', 40).toUpperCase();
  const supplier = supCode ? await resolveCanonicalSupplier(env, saToken, supCode, fetcher) : null;

  const ocrOk = body?.ok !== false && body?.blurry !== true;
  const ocrText = String(body?.ocrText || '').trim();
  const pageCount = Math.max(1, Math.floor(Number(body?.pageCount) || 1));

  // Tier 3 Fail-Closed: unreadable / blurry / empty OCR text -> Chờ CODE, preserve source file metadata for Sales!
  if (!ocrOk || ocrText.length < 4) {
    const errCode = sanitizeOpsText(body?.errorCode || (body?.blurry ? 'OCR_BLURRY' : 'OCR_UNREADABLE'), 80);
    const sourceAttachment = {
      filename: job.filename || '',
      mimeType: job.mimeType || '',
      page: pageCount,
      method: 'gas_drive_ocr',
      status: 'unreadable_or_blurry',
      errorCode: errCode,
      jobId
    };
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_OCR_JOBS_COLLECTION, jobId, {
        status: 'failed_unreadable',
        errorCode: errCode,
        completedAt: nowIso,
        updatedAt: nowIso
      }, { updateMask: ['status', 'errorCode', 'completedAt', 'updatedAt'] });
      if (item) {
        tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, {
          emailCodeSuggestion: {
            ...(item.emailCodeSuggestion || {}),
            bestCode: '',
            confidence: 'none',
            confirmationClarity: 'none',
            recommendedAction: 'HOLD_PENDING',
            ocrPending: false,
            ocrStatus: 'unreadable_or_blurry',
            sourceAttachment,
            extractedAt: nowIso
          },
          replyCheckStatus: String(item.supplierCodeRef || '').trim()
            ? (resolveItemCodeSource(item) === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED)
            : REPLY_CHECK_STATUSES.NEEDS_REVIEW,
          updatedAt: nowIso
        }, { updateMask: ['emailCodeSuggestion', 'replyCheckStatus', 'updatedAt'] });
      }
    }, { fetcher });

    return jsonResponse({
      ok: true,
      jobId,
      recommendedAction: 'HOLD_PENDING',
      replyCheckStatus: REPLY_CHECK_STATUSES.NEEDS_REVIEW,
      bestCode: '',
      supplierCodeRef: String(item?.supplierCodeRef || '').trim(),
      sourceAttachment,
      itemStatusUnchanged: true
    });
  }

  // Analyze OCR text through the exact same 6-stage extractor
  const sourceAttachment = {
    filename: job.filename || '',
    mimeType: job.mimeType || '',
    page: 1,
    pageCount,
    method: 'gas_drive_ocr',
    status: 'extracted',
    jobId
  };
  const suggestion = analyzeSupplierInboundMessage(
    {
      gmailMessageId: job.gmailMessageId || '',
      gmailThreadId: job.gmailThreadId || '',
      from: job.senderEmail || '',
      subject: job.subject || '',
      bodyText: ocrText,
      bodyHtml: '',
      snippet: ocrText.slice(0, 220)
    },
    { order, item, thread, supplier, sourceAttachment }
  );

  const ocrReceivedAt = String(thread.lastInboundAt || item?.lastSupplierReplyAt || job.createdAt || nowIso);
  const emailCodeSuggestion = {
    intent: suggestion.intent,
    recommendedAction: suggestion.recommendedAction,
    candidates: suggestion.candidates,
    rejectedCandidates: suggestion.rejectedCandidates || [],
    bestCode: suggestion.bestCode,
    confidence: suggestion.confidence,
    confirmationClarity: suggestion.confirmationClarity,
    multipleFound: suggestion.multipleFound,
    conflictWithManual: suggestion.conflictWithManual,
    conflictWithExisting: Boolean(suggestion.conflictWithExisting),
    keepExistingCode: suggestion.keepExistingCode || '',
    contextMismatch: Boolean(suggestion.contextMismatch),
    mismatchReason: suggestion.mismatchReason || '',
    evidenceSnippet: suggestion.evidenceSnippet,
    verifiedSenderEmail: job.senderEmail || '',
    sourceMessageId: job.gmailMessageId || '',
    sourceAttachment,
    ocrPending: false,
    ocrStatus: suggestion.bestCode ? 'extracted_code' : 'no_code_found',
    ocrJobId: jobId,
    receivedAt: ocrReceivedAt,
    suggestedAt: nowIso,
    appliedAt: '',
    appliedBy: '',
    extractedAt: nowIso,
    syncedBy: GAS_SYSTEM_ACTOR.email
  };

  if (suggestion.confirmationClarity !== 'clear' || !suggestion.bestCode) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_OCR_JOBS_COLLECTION, jobId, {
        status: 'completed_no_code',
        completedAt: nowIso,
        updatedAt: nowIso
      }, { updateMask: ['status', 'completedAt', 'updatedAt'] });
      if (item) {
        tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, {
          emailCodeSuggestion,
          replyCheckStatus: String(item.supplierCodeRef || '').trim()
            ? (resolveItemCodeSource(item) === 'manual' ? REPLY_CHECK_STATUSES.MANUAL_KEPT : REPLY_CHECK_STATUSES.CONFIRMED)
            : REPLY_CHECK_STATUSES.NEEDS_REVIEW,
          updatedAt: nowIso
        }, { updateMask: ['emailCodeSuggestion', 'replyCheckStatus', 'updatedAt'] });
      }
    }, { fetcher });
    return jsonResponse({
      ok: true,
      jobId,
      recommendedAction: 'HOLD_PENDING',
      replyCheckStatus: REPLY_CHECK_STATUSES.NEEDS_REVIEW,
      bestCode: '',
      supplierCodeRef: String(item?.supplierCodeRef || '').trim(),
      sourceAttachment
    });
  }

  // Clear CODE from OCR -> run safe autoConfirmItemInTx (re-reads ops_order_items fresh inside TX!
  // NEVER overwrites Sales manual edit made during the 1-5 min OCR wait, NEVER mutates itemStatus/Commit!)
  const existingProcessed = Array.isArray(thread.processedMessageIds) ? thread.processedMessageIds : [];
  const nextProcessed = job.gmailMessageId
    ? [...new Set([...existingProcessed, job.gmailMessageId])].slice(-40)
    : existingProcessed;

  const out = await autoConfirmItemInTx({
    env,
    saToken,
    actor: GAS_SYSTEM_ACTOR,
    fetcher,
    thread,
    itemId,
    orderCode,
    dataEnv,
    suggestion,
    emailCodeSuggestion,
    latestInbound: {
      gmailMessageId: job.gmailMessageId || '',
      from: job.senderEmail || '',
      subject: job.subject || '',
      snippet: suggestion.evidenceSnippet,
      internalDateMs: Date.now()
    },
    nowIso,
    processedMessageIds: nextProcessed,
    lastProcessedInternalDateMs: Number(thread.lastProcessedInternalDateMs) || Date.now()
  });

  if (out.bellNotificationId && out.salesAlertEmail) {
    await bumpNotifStamp(
      env,
      saToken,
      {
        dataEnv,
        recipientIdentities: [{ email: String(out.salesAlertEmail).trim().toLowerCase() }],
        includeFounderRole: true,
        eventType: 'supplier_reply_bell'
      },
      fetcher
    ).catch(() => null);
  }

  await fsPatchDoc(
    env,
    saToken,
    OPS_OCR_JOBS_COLLECTION,
    jobId,
    {
      status: 'completed',
      extractedCode: suggestion.bestCode,
      completedAt: nowIso,
      updatedAt: nowIso
    },
    ['status', 'extractedCode', 'completedAt', 'updatedAt'],
    fetcher
  ).catch(() => null);

  return jsonResponse({
    ok: true,
    jobId,
    recommendedAction: out.recommendedAction || suggestion.recommendedAction,
    replyCheckStatus: out.replyCheckStatus,
    bestCode: suggestion.bestCode,
    supplierCodeRef: out.supplierCodeRef || '',
    suggestedSupplierCode: out.suggestedSupplierCode || '',
    codeConflictAlert: out.codeConflictAlert || null,
    itemStatus: out.itemStatus,
    sourceAttachment,
    bellNotificationId: out.bellNotificationId || ''
  });
}

async function handleGasPollActiveThreads({ env, saToken, body = {}, fetcher }) {
  const rawCfg = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const envKill = String(env?.OPS_GAS_AUTO_POLL_ENABLED ?? '').trim().toLowerCase() === 'false';
  if (envKill || rawCfg?.data?.gasAutoPollEnabled === false) {
    return jsonResponse({ ok: true, skipped: true, reason: 'GAS_AUTO_POLL_DISABLED', scannedCount: 0, results: [] });
  }

  const safeCeiling = Math.max(OPS_CONSTANTS.MAX_GAS_POLL_THREADS || 4, Math.min(8, OPS_CONSTANTS.MAX_EMAIL_SYNC_THREADS || 8));
  const reqMax = Number(body?.maxThreads ?? rawCfg?.data?.gasPollMaxThreads);
  const maxThreads = Number.isFinite(reqMax) && reqMax >= 1
    ? Math.min(safeCeiling, Math.floor(reqMax))
    : safeCeiling;
  const nowMs = Date.now();
  const candidates = (await listGasWatchCandidates(env, saToken, fetcher))
    .map(watchDocToThread)
    .filter((t) => t.threadDocId && t.gmailThreadId && !t.gmailThreadId.startsWith('pilot_thr_') && t.dataEnv)
    .filter((t) => !(t.watchExpiresAt && Date.parse(t.watchExpiresAt) < nowMs));
  candidates.sort(compareWatchDocsByPriority);
  const batch = candidates.slice(0, maxThreads);

  if (!batch.length) {
    return jsonResponse({ ok: true, scannedCount: 0, updatedCount: 0, maxThreads, results: [] });
  }

  const { results, updatedCount } = await processSupplierReplyThreads({
    env,
    saToken,
    actor: GAS_SYSTEM_ACTOR,
    fetcher,
    threads: batch,
    maxConfirmJobs: GAS_MAX_CONFIRM_JOBS_PER_POLL,
    isGasPoll: true
  });
  return jsonResponse({
    ok: true,
    scannedCount: batch.length,
    updatedCount,
    remainingCount: Math.max(0, candidates.length - batch.length),
    maxThreads,
    results
  });
}

async function handleGasPushReply({ env, saToken, body, fetcher }) {
  const threadDocId = cleanOpsDocId(body.threadDocId || '', 128);
  const gmailThreadId = String(body.gmailThreadId || '').trim();
  const replyText = String(body.replyText || body.bodyText || '').trim();
  if ((!threadDocId && !gmailThreadId) || !replyText) {
    return jsonResponse({ ok: false, error: 'THREAD_AND_REPLY_TEXT_REQUIRED' }, 400);
  }

  let thread = null;
  if (threadDocId) {
    const snap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, fetcher).catch(() => null);
    if (snap?.data) thread = { threadDocId, ...snap.data };
  } else {
    const listed = await fsListCollection(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, { pageSize: 200 }, fetcher);
    const hit = (listed.docs || []).find((d) => String(d.data?.gmailThreadId || '') === gmailThreadId);
    if (hit) thread = { threadDocId: hit.id, ...hit.data };
  }
  if (!thread) return jsonResponse({ ok: false, error: 'THREAD_NOT_FOUND' }, 404);
  if (isSimulatedThread(thread)) {
    return jsonResponse({ ok: false, error: 'SIMULATED_THREAD_NOT_PUSHABLE' }, 409);
  }

  const internalMs = Number(body.internalDateMs) || Date.now();
  const messageId = String(body.messageId || body.gmailMessageId || `gas_push_${internalMs}`).slice(0, 120);
  const injected = [{
    gmailMessageId: messageId,
    from: String(body.from || 'supplier@external.invalid').slice(0, 200),
    subject: String(body.subject || '').slice(0, 300),
    bodyText: replyText.slice(0, 20000),
    snippet: replyText.slice(0, 300),
    internalDateMs: internalMs
  }];

  const { results, updatedCount } = await processSupplierReplyThreads({
    env,
    saToken,
    actor: GAS_SYSTEM_ACTOR,
    fetcher,
    threads: [thread],
    injectedByThread: new Map([[thread.threadDocId, injected]]),
    maxConfirmJobs: 1,
    isGasPoll: false
  });
  return jsonResponse({ ok: true, scannedCount: 1, updatedCount, results });
}

/* ==================== v6.8.13 (#13): PENDING-ATTACH EMAIL (no TIMESBK code is ever minted) ==================== */

function buildPendingThreadDocId() {
  const rand = Math.random().toString(36).slice(2, 8);
  return cleanOpsDocId(`PENDING_${Date.now()}_${rand}`, 128);
}

async function handleSendPendingAttachEmail({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;

  // UI sends a create_quick-like payload ({ item: {...}, guestRepName, to, cc, supplierNote, idempotencyKey }); flat bodies are accepted too
  const src = (body.item && typeof body.item === 'object') ? { ...body, ...body.item } : body;
  const rawSupCode = cleanOpsDocId(src.supplierCode || '', 40).toUpperCase();
  if (!rawSupCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED', message: 'Cần chọn khách sạn / NCC để gửi email.' }, 400, corsHeaders);
  }
  const supplier = await resolveCanonicalSupplier(env, saToken, rawSupCode, fetcher);
  const canonicalCode = supplier?.supplierCode || rawSupCode;
  const supplierName = sanitizeOpsText(src.supplierName || supplier?.name || supplier?.supplierName || canonicalCode, 160);
  const guestRepName = sanitizeOpsText(body.guestRepName || src.guestRepName || '', 120);
  const checkIn = /^\d{4}-\d{2}-\d{2}/.test(String(src.checkIn || '')) ? String(src.checkIn).slice(0, 10) : '';
  const checkOut = /^\d{4}-\d{2}-\d{2}/.test(String(src.checkOut || '')) ? String(src.checkOut).slice(0, 10) : '';
  if (!checkIn || !checkOut) {
    return jsonResponse({ ok: false, error: 'STAY_DATES_REQUIRED', message: 'Cần nhập ngày nhận và trả phòng.' }, 400, corsHeaders);
  }
  const nights = Math.max(1, Math.floor(Number(src.nights) || diffIsoNights(checkIn, checkOut) || 1));
  const rawRoomLines = Array.isArray(src.roomLines) ? normalizeRoomLinesForPreview(src.roomLines) : [];
  const linesQtySum = rawRoomLines.reduce((s, r) => s + Math.max(0, Number(r.qty) || 0), 0);
  const roomsCount = Math.max(1, Math.floor(linesQtySum || Number(src.roomsCount) || 1));
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const nowIso = new Date().toISOString();
  const roomName = sanitizeOpsText(src.roomName || rawRoomLines[0]?.roomName || '', 120);

  const idemRaw = cleanOpsDocId(String(body.idempotencyKey || '').trim(), 80);
  const threadDocId = idemRaw ? cleanOpsDocId(`PENDING_${idemRaw}`, 128) : buildPendingThreadDocId();
  if (idemRaw) {
    const priorThread = await fsGetDoc(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, fetcher).catch(() => null);
    if (priorThread?.data && String(priorThread.data.salesEmail || '').toLowerCase() === actor.email) {
      return jsonResponse({
        ok: true,
        sent: true,
        duplicate: true,
        pendingAttach: true,
        orderCode: '',
        threadDocId,
        gmailThreadId: priorThread.data.gmailThreadId || '',
        deliveryMode: priorThread.data.deliveryMode || '',
        simulated: isSimulatedThread(priorThread.data),
        supplierCode: priorThread.data.supplierCode || canonicalCode,
        message: 'Email này đã được gửi trước đó (chống gửi trùng).'
      }, 200, corsHeaders);
    }
  }

  const verifiedRec = evaluateVerifiedSupplierRecipient(supplier);
  const syntheticOrder = { orderCode: '', guestRepName };
  const syntheticItem = {
    serviceType: 'hotel',
    supplierName,
    checkIn,
    checkOut,
    nights,
    roomsCount,
    adults: src.adults,
    children: src.children,
    infants: src.infants,
    childAgesText: src.childAgesText,
    childAgesRaw: String(src.childAgesRaw || '').trim().slice(0, 240),
    roomLines: rawRoomLines.length
      ? rawRoomLines
      : [{ roomName: roomName || 'Theo yêu cầu', qty: roomsCount, nights }],
    bookingEmailOverride: normalizeValidEmail(Array.isArray(body.to) ? body.to[0] : body.to) || (verifiedRec.verified ? verifiedRec.to : ''),
    verifiedSupplierEmail: verifiedRec.verified ? verifiedRec.to : ''
  };
  const builtBase = buildBookingEmailPayload({
    order: syntheticOrder,
    item: syntheticItem,
    urgent: body.urgent === true,
    customNote: body.customNote || body.supplierNote || src.supplierNote || '',
    ccList: body.cc || (verifiedRec.verified ? verifiedRec.supplierCc : [])
  });
  const built = { ...builtBase, bodyText: applyChildrenEmailLineToBody(builtBase.bodyText, syntheticItem) };

  const toList = normalizeEmailList(body.to || built.to);
  const toEmail = toList[0] || '';
  if (!toEmail) {
    return jsonResponse({ ok: false, error: 'MISSING_RECIPIENT_EMAIL', message: 'Thiếu email người nhận hợp lệ.' }, 400, corsHeaders);
  }
  const forcedCc = enforceMandatoryCc(body.cc !== undefined ? body.cc : built.cc);
  const subject = sanitizeOpsText(normalizeUrgentSubject(body.subject || built.subject, typeof body.urgent === 'boolean' ? body.urgent : undefined), 500);
  const bodyText = String(body.bodyText ?? built.bodyText);
  const outboxId = buildOutboxId('PENDING', threadDocId, 'pending_attach');
  const sendMode = config.gmailSendMode;

  let deliveryMode = 'GMAIL';
  let gmailThreadId = '';
  let gmailMessageId = '';
  let senderCompanyEmail = '';
  let delegationMode = '';
  let sendStatus = 'sent';
  let tokenHealthWarning = false;

  let useSimulation = false;
  let cred = null;
  if (sendMode === 'preview_only') {
    if (dataEnv !== 'pilot') {
      // Live + preview_only: strict draft-blocking guard (no Gmail call, no pending thread)
      return jsonResponse({
        ok: true,
        sent: false,
        mode: 'preview_only',
        sendStatus: 'preview_blocked',
        message: 'Hệ thống đang ở chế độ Xem trước (preview_only). Chưa gửi email thật ra ngoài.'
      }, 200, corsHeaders);
    }
    useSimulation = true;
  } else if (sendMode === 'live') {
    const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
    if (ksBlocked) return ksBlocked;
    enforcePilotFirewall(dataEnv, 'send_live_gmail');
    enforcePilotFirewall(config.activeDataEnv, 'send_live_gmail');
  } else if (sendMode === 'pilot_allowlist') {
    if (dataEnv === 'pilot') {
      const pilotCred = await resolveSenderMailboxCredential(env, saToken, actor, body.senderCompanyEmail, fetcher).catch(() => null);
      if (!pilotCred || !pilotCred.encryptedTokens || !config.hasOauthMasterKey) useSimulation = true;
    }
    if (!useSimulation) {
      const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
      if (ksBlocked) return ksBlocked;
      const allowlist = Array.isArray(config.pilotEmailAllowlist) ? config.pilotEmailAllowlist : [];
      const disallowed = [toEmail, ...forcedCc].filter((addr) => addr && !allowlist.includes(addr));
      if (disallowed.length > 0) {
        return jsonResponse({ ok: false, error: 'PILOT_ALLOWLIST_BLOCKED', to: toEmail, disallowedRecipients: disallowed }, 403, corsHeaders);
      }
    }
  } else {
    return jsonResponse({ ok: false, error: 'UNSUPPORTED_GMAIL_SEND_MODE', mode: sendMode }, 400, corsHeaders);
  }

  if (!useSimulation) {
    cred = await resolveSenderMailboxCredential(env, saToken, actor, body.senderCompanyEmail, fetcher);
  }

  if (useSimulation) {
    deliveryMode = 'PILOT_SIMULATED';
    sendStatus = 'pilot_simulated_sent';
    gmailThreadId = `pilot_thr_${threadDocId}`;
    gmailMessageId = `pilot_msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const optCred = await resolveSenderMailboxCredential(env, saToken, actor, body.senderCompanyEmail, fetcher).catch(() => null);
    senderCompanyEmail = optCred?.companyEmail || sanitizeOpsText(body.senderCompanyEmail || '', 120).toLowerCase() || actor.email;
    delegationMode = optCred ? resolveDelegationMode(optCred, actor) : 'pilot_simulated';
  } else {
    if (!cred) {
      return jsonResponse({
        ok: false,
        error: 'MAILBOX_NOT_AUTHORIZED',
        message: 'Tài khoản đăng nhập chưa được cấp quyền gửi từ hộp thư @timestravel.vn đã xác minh.'
      }, 403, corsHeaders);
    }
    senderCompanyEmail = cred.companyEmail;
    delegationMode = resolveDelegationMode(cred, actor);
    const refreshed = await getRefreshedMailboxAccessToken(env, saToken, cred, fetcher);
    tokenHealthWarning = Boolean(refreshed.tokenHealth?.isTestingModeWarning);
    const senderFrom = await resolveSenderFromHeader({
      env,
      saToken,
      cred,
      actor,
      accessToken: refreshed.accessToken,
      grantedScope: refreshed.storedScope,
      fetcher
    });
    const tetPendingHtml = wrapPlainEmailWithTetHeaderHtml(bodyText);
    const composedPending = await composeEmailWithSalesSignature({
      env,
      saToken,
      actor,
      bodyText,
      bodyHtml: tetPendingHtml,
      extraInlineImages: [getTetEmailHeaderInlineImage()],
      fetcher
    });
    const builtMime = buildRfc2822RawEmail({
      from: senderFrom.fromHeader,
      to: toEmail,
      cc: forcedCc,
      subject,
      bodyText: composedPending.bodyText,
      bodyHtml: composedPending.bodyHtml,
      inlineImages: composedPending.inlineImages
    });
    try {
      const gmailResult = await gmailSendRawMessage(refreshed.accessToken, { raw: builtMime.raw }, fetcher);
      gmailThreadId = gmailResult.threadId;
      gmailMessageId = gmailResult.id;
    } catch (sendErr) {
      const errMsg = sanitizeOpsText(sendErr?.message || 'GMAIL_SEND_FAILED', 240);
      return jsonResponse({ ok: false, error: 'EMAIL_SEND_FAILED', message: errMsg }, 502, corsHeaders);
    }
  }

  const simulated = deliveryMode === 'PILOT_SIMULATED';
  const outboundMessage = {
    direction: 'outbound',
    kind: 'booking_pending_attach',
    deliveryMode,
    simulated,
    gmailMessageId,
    gmailThreadId,
    from: senderCompanyEmail,
    to: toEmail,
    cc: forcedCc,
    subject,
    bodyText,
    actualActorLoginEmail: actor.email,
    senderCompanyEmail,
    sentAt: nowIso
  };

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
      outboxId,
      dataEnv,
      kind: 'booking_pending_attach',
      orderCode: '',
      itemId: '',
      threadDocId,
      supplierCode: canonicalCode,
      to: toEmail,
      cc: forcedCc,
      subject,
      bodyText,
      sendMode: simulated ? 'pilot_simulated' : sendMode,
      deliveryMode,
      simulated,
      sendStatus,
      gmailMessageId,
      gmailThreadId,
      actualActorLoginEmail: actor.email,
      senderCompanyEmail,
      delegationMode,
      createdAt: nowIso,
      updatedAt: nowIso
    });
    tx.set(OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, {
      threadDocId,
      dataEnv,
      pendingAttach: true,
      attachedOrderCode: '',
      orderCode: '',
      itemId: '',
      supplierCode: canonicalCode,
      supplierName,
      guestRepName,
      checkIn,
      checkOut,
      roomsCount,
      nights,
      roomName,
      salesEmail: actor.email,
      salesName: actor.name || '',
      branch: actor.branch || '',
      branchCode: actor.branchCode || '',
      gmailThreadId,
      lastGmailMessageId: gmailMessageId,
      lastRfcMessageId: `<${gmailMessageId}@${simulated ? 'pilot.timestravel.vn' : 'mail.gmail.com'}>`,
      references: `<${gmailMessageId}@${simulated ? 'pilot.timestravel.vn' : 'mail.gmail.com'}>`,
      subject,
      to: toEmail,
      cc: forcedCc,
      senderCompanyEmail,
      actualActorLoginEmail: actor.email,
      delegationMode,
      deliveryMode,
      simulated,
      confirmedCode: '',
      commitDeduction: null,
      messages: [outboundMessage],
      messageCount: 1,
      lastOutboundAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso
    });
    const sentSupCode = canonicalCode;
    if (sentSupCode && toEmail) {
      const historyDocId = buildSenderHistoryDocId(dataEnv, actor.email, sentSupCode);
      tx.set(OPS_COLLECTIONS.SENDER_RECIPIENT_HISTORY, historyDocId, {
        historyDocId,
        dataEnv,
        salesEmail: actor.email,
        salesName: actor.name || '',
        supplierCode: sentSupCode,
        to: toEmail,
        supplierCc: extractSupplierCcEmails(forcedCc || [], toEmail),
        lastOrderCode: '',
        lastItemId: '',
        mode: simulated ? 'pilot_simulated' : sendMode,
        lastSentAt: nowIso,
        updatedAt: nowIso
      });
    }
    appendOpsAuditInTx(tx, {
      actor,
      action: simulated ? 'email_sent_pending_attach_pilot_simulated' : 'email_sent_pending_attach',
      entityType: 'email_thread',
      entityId: threadDocId,
      dataEnv,
      detail: { threadDocId, supplierCode: canonicalCode, to: toEmail, deliveryMode, outboxId, actualActorLoginEmail: actor.email, senderCompanyEmail }
    });
  }, { fetcher });

  const watchWritten = await writeGasWatchIndexBestEffort(env, saToken, fetcher, {
    dataEnv,
    threadDocId,
    gmailThreadId,
    senderCompanyEmail,
    supplierCode: canonicalCode,
    pendingAttach: true,
    simulated,
    nowIso
  });

  return jsonResponse({
    ok: true,
    sent: true,
    simulated,
    deliveryMode,
    mode: simulated ? 'pilot_simulated' : sendMode,
    sendStatus,
    pendingAttach: true,
    orderCode: '',
    threadDocId,
    threadId: gmailThreadId,
    gmailThreadId,
    gmailMessageId,
    outboxId,
    supplierCode: canonicalCode,
    supplierName,
    to: toEmail,
    cc: forcedCc,
    subject,
    senderCompanyEmail,
    actualActorLoginEmail: actor.email,
    delegationMode,
    watchIndexed: watchWritten,
    tokenHealthWarning,
    message: 'Đã gửi email và lưu vào mục Chờ gắn đơn (chưa cấp mã đơn).'
  }, 200, corsHeaders);
}

async function handleListPendingAttachThreads({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  const targetDataEnv = body.dataEnv === 'live' ? 'live' : config.activeDataEnv;
  const listed = await fsListCollection(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, { pageSize: 300 }, fetcher);
  const needsPendingBranchLookup = isBranchScopedManager(actor)
    && (listed.docs || []).some((d) => d?.data?.pendingAttach === true && !d?.data?.attachedOrderCode && !formatCanonicalBranchCode(d?.data?.branchCode || d?.data?.branch || ''));
  const pendingStaffBranchByEmail = needsPendingBranchLookup
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  const threads = [];
  for (const doc of (listed.docs || [])) {
    const t = { threadDocId: doc.id, ...(doc.data || {}) };
    if (t.pendingAttach !== true || t.attachedOrderCode) continue;
    if ((t.dataEnv === 'live' ? 'live' : 'pilot') !== targetDataEnv) continue;
    if (!canActorAccessPendingThread(actor, t, { staffBranchByEmail: pendingStaffBranchByEmail })) continue;
    const mark = t.commitDeduction && typeof t.commitDeduction === 'object' ? t.commitDeduction : null;
    threads.push({
      threadDocId: t.threadDocId,
      dataEnv: t.dataEnv || targetDataEnv,
      supplierCode: t.supplierCode || '',
      supplierName: t.supplierName || '',
      guestRepName: t.guestRepName || '',
      checkIn: t.checkIn || '',
      checkOut: t.checkOut || '',
      roomsCount: Number(t.roomsCount) || 0,
      nights: Number(t.nights) || 0,
      roomName: t.roomName || '',
      salesEmail: t.salesEmail || '',
      salesName: t.salesName || '',
      subject: t.subject || '',
      to: t.to || '',
      deliveryMode: t.deliveryMode || '',
      simulated: isSimulatedThread(t),
      gmailThreadId: t.gmailThreadId || '',
      gmailWebUrl: buildGmailWebUrl(t.gmailThreadId),
      lastOutboundAt: t.lastOutboundAt || '',
      createdAt: t.createdAt || '',
      confirmedCode: t.confirmedCode || '',
      codeSource: t.confirmedCode ? (t.codeSource || 'email_suggested') : '',
      emailCodeSuggestion: t.emailCodeSuggestion || null,
      replyCheckStatus: t.lastReplyCheckStatus || (t.lastInboundAt ? REPLY_CHECK_STATUSES.NEEDS_REVIEW : REPLY_CHECK_STATUSES.WAITING),
      commitDeduction: mark,
      commitStatus: mark?.commitStatus || '',
      matchingFunds: Array.isArray(mark?.matchingFunds) ? mark.matchingFunds : []
    });
  }
  threads.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return jsonResponse({ ok: true, dataEnv: targetDataEnv, count: threads.length, threads }, 200, corsHeaders);
}

async function handleGetThread({ env, saToken, actor, body, fetcher }) {
  const { order, targetItem } = await loadOrderAndItems(env, saToken, body.orderCode, body.itemId, fetcher);
  if (!order) return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404);
  const threadStaffBranchByEmail = isBranchScopedManager(actor)
    && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  if (!canActorAccessOrder(actor, order, { staffBranchByEmail: threadStaffBranchByEmail })) return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);

  const itemId = targetItem?.itemId || cleanOpsDocId(body.itemId, 96);
  const threadDocId = targetItem?.emailThreadDocId || buildThreadDocId(order.orderCode, itemId);
  const threadDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, threadDocId, fetcher).catch(() => null);

  return jsonResponse({
    ok: true,
    orderCode: order.orderCode,
    itemId,
    threadDocId,
    thread: threadDoc?.data || null
  });
}

export function extractCustomerDisplayOverrides(body = {}, guardCtx = null) {
  const src = body?.displayOverrides && typeof body.displayOverrides === 'object' ? body.displayOverrides : {};
  const out = {};
  const keys = [
    'guestRepName',
    'supplierName',
    'hotelAddress',
    'hotelPublicPhone',
    'publicHotelPhone',
    'code',
    'stayDatesText',
    'checkInTime',
    'checkOutTime',
    'roomInfoText',
    'guestCountText',
    'entitlementsText',
    'specialRequestText',
    'greeting',
    'editableIntro',
    'customIntro',
    'closingWish',
    'destination',
    'region',
    'footerNote',
    'paymentAmountVnd',
    'transferContent'
  ];
  for (const k of keys) {
    if (src[k] !== undefined) out[k] = src[k];
    else if (body && body[k] !== undefined) out[k] = body[k];
  }
  return sanitizeCustomerDisplayOverrides(out, guardCtx || {});
}

async function fetchPortalVaultHotelBestEffort(env, saToken, catalogHotelId, fetcher) {
  const cleanId = cleanOpsDocId(catalogHotelId || '', 120);
  if (!cleanId) return null;
  const vaultKey = String(env?.CATALOG_VAULT_KEY || 'default').trim() || 'default';
  try {
    const docUrl = `${fsBaseUrl(env)}/portal_vault/${encodeURIComponent(vaultKey)}/hotels/${encodeURIComponent(cleanId)}`;
    const res = await fetcher(docUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${saToken}` }
    });
    if (!res.ok) return null;
    const rawJson = await res.json().catch(() => null);
    if (!rawJson) return null;
    const parsedDoc = rawJson.fields ? parseFirestoreDoc(rawJson) : rawJson;
    if (parsedDoc && typeof parsedDoc.productJson === 'string') {
      try {
        const product = JSON.parse(parsedDoc.productJson);
        return {
          address: String(product?.address || parsedDoc.address || '').trim(),
          hotline: String(product?.hotline || product?.publicHotelPhone || parsedDoc.hotline || '').trim(),
          province: String(product?.province || parsedDoc.province || '').trim()
        };
      } catch {
        // fall through to direct fields
      }
    }
    return {
      address: String(parsedDoc?.address || '').trim(),
      hotline: String(parsedDoc?.hotline || parsedDoc?.publicHotelPhone || '').trim(),
      province: String(parsedDoc?.province || '').trim()
    };
  } catch {
    return null;
  }
}

async function hydrateHotelPublicMetaForCustomerEmail({ env, saToken, order = {}, items = [], targetItem = null, fetcher }) {
  const activeItems = Array.isArray(items)
    ? items.filter((it) => it && typeof it === 'object' && String(it.itemStatus || '').toLowerCase() !== 'cancelled')
    : [];
  const primary = targetItem || activeItems[0] || {};
  const supCodes = [...new Set(
    [primary, ...activeItems]
      .map((it) => cleanOpsDocId(it?.supplierCode || '', 40).toUpperCase())
      .filter(Boolean)
  )];

  const [supMapEntries, staffListRes] = await Promise.all([
    Promise.all(
      supCodes.slice(0, 6).map(async (sc) => [sc, await resolveCanonicalSupplier(env, saToken, sc, fetcher).catch(() => null)])
    ),
    fsListCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 100 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  const supplierByCode = new Map(supMapEntries.filter(([, s]) => Boolean(s)));
  const staffDirectory = (staffListRes?.docs || []).map((d) => d?.data).filter(Boolean);

  // Hydrate portal_vault hotels (best-effort, capped to 4 unique catalog IDs)
  const vaultByHotelId = new Map();
  const catIds = [...new Set(
    [primary, ...activeItems].map((it) => {
      const sc = cleanOpsDocId(it?.supplierCode || '', 40).toUpperCase();
      const sup = supplierByCode.get(sc);
      return cleanOpsDocId(sup?.catalogHotelId || sup?.facilityId || it?.catalogHotelId || it?.facilityId || '', 120);
    }).filter(Boolean)
  )].slice(0, 4);

  if (catIds.length > 0) {
    const vaultResults = await Promise.all(
      catIds.map(async (cid) => [cid, await fetchPortalVaultHotelBestEffort(env, saToken, cid, fetcher)])
    );
    for (const [cid, vh] of vaultResults) {
      if (vh) vaultByHotelId.set(cid, vh);
    }
  }

  const enrichItem = (it) => {
    if (!it || typeof it !== 'object') return it;
    const sc = cleanOpsDocId(it.supplierCode || '', 40).toUpperCase();
    const sup = supplierByCode.get(sc) || null;
    const cid = cleanOpsDocId(sup?.catalogHotelId || sup?.facilityId || it.catalogHotelId || it.facilityId || '', 120);
    const vh = cid ? (vaultByHotelId.get(cid) || null) : null;
    return {
      ...it,
      supplier: sup,
      vaultHotel: vh,
      hotelAddress: it.hotelAddress || it.supplierAddress || sup?.address || vh?.address || '',
      // STRICT ANTI-LEAK: NEVER pull sup.phone / sup.phoneRawText (internal booking rep mobile)!
      hotelPublicPhone: it.hotelPublicPhone || it.publicHotelPhone || sup?.publicHotelPhone || sup?.hotelPublicPhone || vh?.hotline || '',
      hotelRegion: it.hotelRegion || it.supplierRegion || sup?.region || sup?.area || vh?.province || ''
    };
  };

  const hydratedItems = (Array.isArray(items) ? items : []).map(enrichItem);
  const hydratedTargetItem = enrichItem(primary);
  const primarySupplier = hydratedTargetItem?.supplier || null;
  const primaryVaultHotel = hydratedTargetItem?.vaultHotel || null;

  const guardCtx = {
    order,
    item: hydratedTargetItem,
    supplier: primarySupplier || {},
    vaultHotel: primaryVaultHotel || {},
    staffDirectory,
    accountingNote: order?.accountingNote || ''
  };

  return {
    supplier: primarySupplier,
    vaultHotel: primaryVaultHotel,
    hydratedItems,
    hydratedTargetItem,
    guardCtx
  };
}

async function handlePreviewCustomerEmail({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  if (isCtvOrPilotCtvActor(actor)) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN', message: 'Tài khoản CTV không có quyền gửi email khách hàng hoặc tạo mã QR.' }, 403, corsHeaders);
  }
  const { order, items } = await loadOrderAndItems(env, saToken, body.orderCode, '', fetcher);
  if (!order) return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404, corsHeaders);
  const staffBranchByEmail = isBranchScopedManager(actor)
    && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  if (!canActorAccessOrder(actor, order, { staffBranchByEmail })) {
    return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403, corsHeaders);
  }

  const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
  const hasSell = hasValidSellPrice(order);
  const totalReceivable = hasSell ? Math.max(0, Math.round(Number(order.totalReceivable) || 0)) : null;
  const actualReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const customerRefundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const remainingReceivable = hasSell
    ? Math.max(0, totalReceivable - Math.max(0, actualReceived - customerRefundPaid))
    : 0;
  const pricingStatus = String(order.pricingStatus || (hasSell ? ORDER_PRICING_STATUSES.COMPLETE : ORDER_PRICING_STATUSES.PENDING_PRICE)).toUpperCase();
  const canAttachQr = Boolean(hasSell && remainingReceivable > 0 && pricingStatus !== ORDER_PRICING_STATUSES.PENDING_PRICE);

  const requestedItemId = cleanOpsDocId(body.itemId || body.serviceItemId || '', 96);
  const targetItem = (requestedItemId && items.find((it) => it && it.itemId === requestedItemId))
    || items.find((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED)
    || items[0]
    || {};

  const rawTemplateModePreview = String(body.templateMode || '').trim().toLowerCase();
  const wantsPaymentTemplate = body.includePayment === true
    || rawTemplateModePreview === 'payment'
    || rawTemplateModePreview === 'confirm_payment'
    || body.includeQr === true;
  let includeQr = body.includeQr === true && canAttachQr;
  let qrAmount = 0;
  let requestedAmount = 0;
  if (wantsPaymentTemplate && canAttachQr) {
    const rawReq = body.requestedAmount ?? body.qrAmount;
    const reqAmt = rawReq !== undefined && rawReq !== null && String(rawReq).trim() !== ''
      ? Math.round(Number(rawReq) || 0)
      : remainingReceivable;
    if (reqAmt <= 0) {
      return jsonResponse({ ok: false, error: 'INVALID_QR_AMOUNT', message: 'Số tiền yêu cầu thanh toán phải lớn hơn 0đ.' }, 400, corsHeaders);
    }
    if (reqAmt > remainingReceivable) {
      return jsonResponse({ ok: false, error: 'AMOUNT_EXCEEDS_REMAINING', message: 'Số tiền yêu cầu thanh toán không được vượt quá số còn phải thu.' }, 400, corsHeaders);
    }
    requestedAmount = reqAmt;
    if (includeQr) qrAmount = reqAmt;
  } else if (body.includeQr === true) {
    includeQr = false;
  }

  const [mailboxes, sigRec, preferred, hotelMeta] = await Promise.all([
    listAuthorizedMailboxes(env, saToken, actor, fetcher),
    loadStaffEmailSignatureRecord({ env, saToken, staffId: resolveActorStaffId(actor), actor, fetcher }).catch(() => null),
    resolveActorPreferredSenderMailbox(env, saToken, actor, fetcher),
    hydrateHotelPublicMetaForCustomerEmail({ env, saToken, order, items, targetItem, fetcher })
  ]);
  const mailboxPreview = buildSenderMailboxesPreview(mailboxes, actor, preferred);

  const previewDisplayOverrides = extractCustomerDisplayOverrides(body, hotelMeta.guardCtx);
  const built = buildCustomerConfirmationEmail({
    order: stripAccountingNote(order),
    items: hotelMeta.hydratedItems,
    targetItem: hotelMeta.hydratedTargetItem,
    supplier: hotelMeta.supplier,
    vaultHotel: hotelMeta.vaultHotel,
    guardCtx: hotelMeta.guardCtx,
    includePayment: wantsPaymentTemplate && requestedAmount > 0,
    requestedAmount,
    includeQr: false,
    qrVerified: false,
    editableIntro: body.editableIntro || body.customIntro || '',
    customNote: body.footerNote !== undefined ? body.footerNote : (body.customNote || ''),
    destination: body.destination || '',
    displayOverrides: previewDisplayOverrides
  });
  const safeCustomerBody = scrubCustomerEmailForbiddenContent(
    stripAccountingNoteFromEmailText(
      stripSupplierVoucherLinesFromCustomerText(built.bodyText),
      order?.accountingNote
    ),
    { accountingNote: order?.accountingNote }
  );
  const toEmail = normalizeValidEmail(body.to || order.customerEmail || order.ctvEmail || '');
  // Customer email internal CC is OPTIONAL (no forced founder@ when unchecked)
  const ccList = normalizeEmailList([
    ...(Array.isArray(body.selectedInternalCc) ? body.selectedInternalCc : []),
    ...(Array.isArray(body.cc) ? body.cc : (body.cc ? String(body.cc).split(/[,;]/) : []))
  ]).filter((addr) => addr !== toEmail);

  return jsonResponse({
    ok: true,
    orderCode: order.orderCode,
    itemId: targetItem?.itemId || '',
    dataEnv,
    to: toEmail,
    cc: ccList,
    mandatoryCc: [],
    internalCcOptions: [...OPS_DEFAULT_CC],
    subject: built.subject,
    bodyText: safeCustomerBody,
    bodyHtml: built.bodyHtml,
    templateType: built.templateType,
    hasConfirmedCode: built.hasConfirmedCode,
    supplierCodeRef: built.supplierCodeRef,
    includePayment: built.paymentIncluded,
    requestedAmount: built.paymentAmount,
    pricingStatus,
    totalReceivable,
    actualReceived,
    remainingReceivable,
    canAttachQr,
    includeQr,
    qrAmount,
    qrBankAccount: { ...OFFICIAL_COMPANY_PAYMENT_ACCOUNT },
    hasSalesSignature: Boolean(sigRec?.signature?.enabled && sigRec?.signature?.html),
    salesSignatureHtml: sigRec?.signature?.enabled ? sigRec.signature.html : '',
    salesSignatureImages: sigRec?.signature?.enabled ? (sigRec.signature.images || []) : [],
    tetHeaderIncluded: true,
    preferredMailboxEmail: mailboxPreview.preferredMailboxEmail,
    senderMailboxes: mailboxPreview.senderMailboxes,
    gmailSendMode: config.gmailSendMode
  }, 200, corsHeaders);
}

async function handleSendCustomerEmail({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (isCtvOrPilotCtvActor(actor)) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN', message: 'Tài khoản CTV không có quyền gửi email khách hàng hoặc tạo mã QR.' }, 403, corsHeaders);
  }
  const { order, items } = await loadOrderAndItems(env, saToken, body.orderCode, '', fetcher);
  if (!order) return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404, corsHeaders);
  const staffBranchByEmail = isBranchScopedManager(actor)
    && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  if (!canActorAccessOrder(actor, order, { staffBranchByEmail })) {
    return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403, corsHeaders);
  }
  enforceOrderNotLocked(order);

  // Fail-closed attachment validation BEFORE touching Gmail or Firestore
  let validatedAttachments = [];
  try {
    validatedAttachments = validateEmailAttachments(body.attachments).attachments;
  } catch (attErr) {
    return jsonResponse({
      ok: false,
      error: attErr?.code || 'INVALID_ATTACHMENT',
      message: attErr?.message || 'Tệp đính kèm không hợp lệ.'
    }, attErr?.status || 400, corsHeaders);
  }
  const attachmentNames = validatedAttachments.map((a) => a.filename);

  const toList = normalizeEmailList(body.to || order.customerEmail || '');
  if (!toList.length) {
    return jsonResponse({ ok: false, error: 'MISSING_RECIPIENT_EMAIL', message: 'Vui lòng nhập email khách hàng hợp lệ.' }, 400, corsHeaders);
  }
  const toEmail = toList[0];

  // v6.9: Customer email internal CC is OPTIONAL — honor selectedInternalCc + custom cc;
  // NEVER force founder@timestravel.vn if user unchecked all 3!
  const customerCc = normalizeEmailList([
    ...(Array.isArray(body.selectedInternalCc) ? body.selectedInternalCc : []),
    ...(Array.isArray(body.cc) ? body.cc : (body.cc ? String(body.cc).split(/[,;]/) : []))
  ]).filter((addr) => addr !== toEmail);

  const requestedItemId = cleanOpsDocId(body.itemId || body.serviceItemId || '', 96);
  const targetItem = (requestedItemId && items.find((it) => it && it.itemId === requestedItemId))
    || items.find((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED)
    || items[0]
    || {};

  const hasSell = hasValidSellPrice(order);
  const totalReceivable = hasSell ? Math.max(0, Math.round(Number(order.totalReceivable) || 0)) : null;
  const actualReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const customerRefundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const remainingReceivable = hasSell
    ? Math.max(0, totalReceivable - Math.max(0, actualReceived - customerRefundPaid))
    : 0;
  const pricingStatus = String(order.pricingStatus || (hasSell ? ORDER_PRICING_STATUSES.COMPLETE : ORDER_PRICING_STATUSES.PENDING_PRICE)).toUpperCase();
  const canAttachQr = Boolean(hasSell && remainingReceivable > 0 && pricingStatus !== ORDER_PRICING_STATUSES.PENDING_PRICE);

  const rawSendTemplateMode = String(body.templateMode || '').trim().toLowerCase();
  const wantsQr = body.includeQr === true;
  const wantsPayment = body.includePayment === true
    || rawSendTemplateMode === 'payment'
    || rawSendTemplateMode === 'confirm_payment'
    || wantsQr;

  const hotelMeta = await hydrateHotelPublicMetaForCustomerEmail({
    env,
    saToken,
    order,
    items,
    targetItem,
    fetcher
  });
  const sendDisplayOverrides = extractCustomerDisplayOverrides(body, hotelMeta.guardCtx);
  const effectiveTransferContent = scrubCustomerEmailForbiddenContent(
    String(sendDisplayOverrides.transferContent || body.transferContent || ''),
    { accountingNote: order?.accountingNote }
  ).replace(/[\r\n]+/g, ' ').trim().slice(0, 80) || order.orderCode;
  sendDisplayOverrides.transferContent = effectiveTransferContent;

  if (wantsQr && !canAttachQr) {
    const errCode = !hasSell || pricingStatus === ORDER_PRICING_STATUSES.PENDING_PRICE
      ? 'ORDER_PENDING_PRICE'
      : 'ORDER_ALREADY_PAID';
    return jsonResponse({
      ok: false,
      error: errCode,
      message: errCode === 'ORDER_PENDING_PRICE'
        ? 'Đơn hàng chưa có giá bán nên không thể đính kèm mã QR thanh toán.'
        : 'Đơn hàng đã thu đủ (còn phải thu 0đ), không tạo thêm mã QR.'
    }, 400, corsHeaders);
  }

  let requestedAmount = 0;
  if (wantsPayment) {
    const rawReqAmt = body.requestedAmount !== undefined && body.requestedAmount !== null && String(body.requestedAmount).trim() !== ''
      ? Math.round(Number(body.requestedAmount) || 0)
      : (body.qrAmount !== undefined && body.qrAmount !== null && String(body.qrAmount).trim() !== ''
        ? Math.round(Number(body.qrAmount) || 0)
        : remainingReceivable);
    if (!Number.isSafeInteger(rawReqAmt) || rawReqAmt <= 0) {
      return jsonResponse({ ok: false, error: 'INVALID_QR_AMOUNT', message: 'Số tiền yêu cầu thanh toán phải lớn hơn 0đ.' }, 400, corsHeaders);
    }
    if (hasSell && rawReqAmt > remainingReceivable) {
      return jsonResponse({ ok: false, error: 'AMOUNT_EXCEEDS_REMAINING', message: 'Số tiền tạo mã QR không được vượt quá số còn phải thu.' }, 400, corsHeaders);
    }
    requestedAmount = rawReqAmt;
  }

  let qrAmount = 0;
  let qrPngBytes = null;
  let qrEmvPayload = '';
  let qrVerified = false;
  if (wantsQr) {
    const rawQrAmt = body.qrAmount !== undefined && body.qrAmount !== null && String(body.qrAmount).trim() !== ''
      ? Math.round(Number(body.qrAmount) || 0)
      : requestedAmount;
    if (!Number.isSafeInteger(rawQrAmt) || rawQrAmt <= 0) {
      return jsonResponse({ ok: false, error: 'INVALID_QR_AMOUNT', message: 'Số tiền tạo mã QR phải lớn hơn 0đ.' }, 400, corsHeaders);
    }
    if (rawQrAmt > remainingReceivable) {
      return jsonResponse({ ok: false, error: 'AMOUNT_EXCEEDS_REMAINING', message: 'Số tiền tạo mã QR không được vượt quá số còn phải thu.' }, 400, corsHeaders);
    }
    // Fail closed if QR amount does not match requestedAmount or verified qrMeta
    if (requestedAmount > 0 && rawQrAmt !== requestedAmount) {
      return jsonResponse({
        ok: false,
        error: 'QR_AMOUNT_MISMATCH',
        message: 'Số tiền trên mã QR không khớp với số tiền yêu cầu thanh toán. Vui lòng tạo lại mã QR trước khi gửi.'
      }, 400, corsHeaders);
    }
    if (body.qrMeta && typeof body.qrMeta === 'object') {
      if (body.qrMeta.amount !== undefined && Math.round(Number(body.qrMeta.amount) || 0) !== rawQrAmt) {
        return jsonResponse({
          ok: false,
          error: 'QR_AMOUNT_MISMATCH',
          message: 'Mã QR đang gắn không khớp số tiền yêu cầu thanh toán mới. Vui lòng cập nhật QR trước khi gửi.'
        }, 400, corsHeaders);
      }
      if (body.qrMeta.orderCode && String(body.qrMeta.orderCode).trim().toUpperCase() !== order.orderCode) {
        return jsonResponse({
          ok: false,
          error: 'QR_ORDER_MISMATCH',
          message: 'Mã QR không khớp mã đơn hàng hiện tại.'
        }, 400, corsHeaders);
      }
      if (body.qrMeta.transferContent && String(body.qrMeta.transferContent).trim().toUpperCase() !== effectiveTransferContent.toUpperCase()) {
        return jsonResponse({
          ok: false,
          error: 'QR_TRANSFER_CONTENT_MISMATCH',
          message: 'Nội dung chuyển khoản trên mã QR không khớp nội dung hiện tại. Vui lòng tạo lại mã QR trước khi gửi.'
        }, 400, corsHeaders);
      }
    }
    qrAmount = rawQrAmt;
    // Server-authoritative ONLY: ALWAYS generate VietQR from hardcoded MB 9991995119999 (ignore any client QR/STK!)
    qrEmvPayload = buildCompanyVietQrPayloadEdge({ amount: qrAmount, purpose: effectiveTransferContent });
    qrPngBytes = renderQrPngBytesEdge(qrEmvPayload, { moduleSize: 5, quietModules: 4 });
    qrVerified = Boolean(qrEmvPayload && qrPngBytes && qrPngBytes.byteLength > 0);
    if (!qrVerified) {
      return jsonResponse({
        ok: false,
        error: 'QR_GENERATION_FAILED',
        message: 'Không thể tạo ảnh mã QR thanh toán hợp lệ. Hệ thống từ chối đính kèm QR lỗi.'
      }, 500, corsHeaders);
    }
  }

  const qrCid = 'tt-payment-qr@timestravel.vn';
  const builtTpl = buildCustomerConfirmationEmail({
    order: stripAccountingNote(order),
    items: hotelMeta.hydratedItems,
    targetItem: hotelMeta.hydratedTargetItem,
    supplier: hotelMeta.supplier,
    vaultHotel: hotelMeta.vaultHotel,
    guardCtx: hotelMeta.guardCtx,
    includePayment: wantsPayment,
    requestedAmount,
    includeQr: wantsQr,
    qrVerified,
    qrCid: qrVerified ? qrCid : '',
    editableIntro: body.editableIntro || body.customIntro || '',
    customNote: body.footerNote !== undefined ? body.footerNote : (body.customNote || ''),
    destination: body.destination || '',
    displayOverrides: sendDisplayOverrides
  });

  const subject = scrubCustomerEmailForbiddenContent(
    stripAccountingNoteFromEmailText(sanitizeOpsText(body.subject || builtTpl.subject, 500), order?.accountingNote),
    { accountingNote: order?.accountingNote }
  );
  const bodyText = scrubCustomerEmailForbiddenContent(
    stripAccountingNoteFromEmailText(
      stripSupplierVoucherLinesFromCustomerText(String(body.bodyText ?? builtTpl.bodyText)),
      order?.accountingNote
    ),
    { accountingNote: order?.accountingNote }
  );

  const extraInlineImages = [getTetEmailHeaderInlineImage()];
  if (wantsQr && qrVerified && qrPngBytes) {
    extraInlineImages.push({
      cid: qrCid,
      mimeType: 'image/png',
      bytes: qrPngBytes,
      filename: `vietqr_${order.orderCode}.png`
    });
  }

  // Always use the verified CHOT HTML body template (scrubbed of forbidden content) with unified gold Tet frame
  const htmlBody = applyTetGoldFrameBorderToCustomerHtml(builtTpl.bodyHtml);

  const composed = await composeEmailWithSalesSignature({
    env,
    saToken,
    actor,
    bodyText,
    bodyHtml: htmlBody,
    extraInlineImages,
    fetcher
  });

  const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
  const sendMode = config.gmailSendMode;
  const nowIso = new Date().toISOString();
  const outboxId = buildOutboxId(order.orderCode, 'customer', 'customer_email');

  const previewSenderFrom = await resolveSenderFromHeader({
    env,
    saToken,
    cred: null,
    actor,
    fetcher
  });
  const builtMimePreview = buildRfc2822RawEmail({
    from: previewSenderFrom.fromHeader || actor.email,
    to: toEmail,
    cc: customerCc,
    replyTo: actor.email,
    subject,
    bodyText: composed.bodyText,
    bodyHtml: composed.bodyHtml,
    inlineImages: composed.inlineImages,
    attachments: validatedAttachments,
    enforceFounderCc: false
  });

  const shouldSimulatePilot = (sendMode === 'preview_only' && dataEnv === 'pilot')
    || (sendMode === 'pilot_allowlist' && dataEnv === 'pilot' && !(await resolveSenderMailboxCredential(env, saToken, actor, body.senderCompanyEmail, fetcher).catch(() => null))?.encryptedTokens);

  if (shouldSimulatePilot || (sendMode === 'preview_only' && dataEnv === 'live')) {
    const isPilotSim = shouldSimulatePilot;
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
        outboxId,
        dataEnv,
        kind: 'customer_email',
        orderCode: order.orderCode,
        itemId: targetItem?.itemId || '',
        to: toEmail,
        cc: customerCc,
        subject,
        bodyText: composed.bodyText,
        templateType: builtTpl.templateType,
        includePayment: wantsPayment,
        requestedAmount,
        includeQr: wantsQr,
        qrAmount,
        qrAccountNumber: wantsQr ? OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber : '',
        qrPngByteLength: qrPngBytes ? qrPngBytes.byteLength : 0,
        inlineImageCount: builtMimePreview.inlineImageCount,
        attachmentCount: attachmentNames.length,
        attachmentNames,
        signatureApplied: composed.signatureApplied,
        sendMode: isPilotSim ? 'pilot_simulated' : 'preview_only',
        sendStatus: isPilotSim ? 'pilot_simulated_sent' : 'preview_blocked',
        actualActorLoginEmail: actor.email,
        createdAt: nowIso,
        updatedAt: nowIso
      });
      // CRITICAL: NEVER mutate itemStatus to waiting_supplier when sending customer email!
      appendOpsAuditInTx(tx, {
        actor,
        action: isPilotSim ? 'customer_email_pilot_simulated' : 'customer_email_preview_blocked',
        entityType: 'order',
        entityId: order.orderCode,
        dataEnv,
        detail: {
          outboxId,
          to: toEmail,
          cc: customerCc,
          templateType: builtTpl.templateType,
          includePayment: wantsPayment,
          requestedAmount,
          includeQr: wantsQr,
          qrAmount,
          qrAccountNumber: wantsQr ? OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber : '',
          inlineImageCount: builtMimePreview.inlineImageCount,
          attachmentCount: attachmentNames.length,
          signatureApplied: composed.signatureApplied
        }
      });
    }, { fetcher });

    return jsonResponse({
      ok: true,
      sent: isPilotSim,
      simulated: isPilotSim,
      deliveryMode: isPilotSim ? 'PILOT_SIMULATED' : 'PREVIEW_ONLY',
      sendStatus: isPilotSim ? 'pilot_simulated_sent' : 'preview_blocked',
      outboxId,
      orderCode: order.orderCode,
      to: toEmail,
      cc: customerCc,
      subject,
      bodyHtml: builtTpl.bodyHtml,
      templateType: builtTpl.templateType,
      includePayment: wantsPayment,
      requestedAmount,
      transferContent: effectiveTransferContent,
      includeQr: wantsQr,
      qrAmount,
      qrAccountNumber: wantsQr ? OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber : '',
      qrPngByteLength: qrPngBytes ? qrPngBytes.byteLength : 0,
      inlineImageCount: builtMimePreview.inlineImageCount,
      attachmentCount: attachmentNames.length,
      attachmentNames,
      signatureApplied: composed.signatureApplied,
      itemStatusMutated: false,
      message: isPilotSim
        ? 'Đã ghi nhận gửi email khách hàng trên Pilot (PILOT_SIMULATED, 0 Gmail thật, không thay đổi trạng thái dịch vụ NCC).'
        : 'Hệ thống đang ở chế độ Xem trước (preview_only). Đã lưu bản nháp email khách hàng.'
    }, 200, corsHeaders);
  }

  if (sendMode === 'live') {
    const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
    if (ksBlocked) return ksBlocked;
    enforcePilotFirewall(dataEnv, 'send_live_gmail');
    enforcePilotFirewall(config.activeDataEnv, 'send_live_gmail');
  } else if (sendMode === 'pilot_allowlist') {
    const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
    if (ksBlocked) return ksBlocked;
    const allowlist = Array.isArray(config.pilotEmailAllowlist) ? config.pilotEmailAllowlist : [];
    const disallowed = [toEmail, ...customerCc].filter((addr) => addr && !allowlist.includes(addr));
    if (disallowed.length > 0) {
      return jsonResponse({
        ok: false,
        error: 'PILOT_ALLOWLIST_BLOCKED',
        message: 'Có địa chỉ người nhận hoặc CC không nằm trong danh sách cho phép thử nghiệm (pilotEmailAllowlist).',
        disallowedRecipients: disallowed
      }, 403, corsHeaders);
    }
  } else {
    return jsonResponse({ ok: false, error: 'UNSUPPORTED_GMAIL_SEND_MODE', mode: sendMode }, 400, corsHeaders);
  }

  const cred = await resolveSenderMailboxCredential(env, saToken, actor, body.senderCompanyEmail, fetcher);
  if (!cred) {
    return jsonResponse({
      ok: false,
      error: 'MAILBOX_NOT_AUTHORIZED',
      message: 'Tài khoản đăng nhập chưa được cấp quyền gửi từ hộp thư @timestravel.vn đã xác minh.'
    }, 403, corsHeaders);
  }

  const delegationMode = resolveDelegationMode(cred, actor);
  const refreshed = await getRefreshedMailboxAccessToken(env, saToken, cred, fetcher);
  const senderFrom = await resolveSenderFromHeader({
    env,
    saToken,
    cred,
    actor,
    accessToken: refreshed.accessToken,
    grantedScope: refreshed.storedScope,
    fetcher
  });
  const builtMime = buildRfc2822RawEmail({
    from: senderFrom.fromHeader,
    to: toEmail,
    cc: customerCc,
    replyTo: actor.email || cred.companyEmail,
    subject,
    bodyText: composed.bodyText,
    bodyHtml: composed.bodyHtml,
    inlineImages: composed.inlineImages,
    attachments: validatedAttachments,
    enforceFounderCc: false
  });

  const gmailResult = await gmailSendRawMessage(refreshed.accessToken, { raw: builtMime.raw }, fetcher);

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
      outboxId,
      dataEnv,
      kind: 'customer_email',
      orderCode: order.orderCode,
      itemId: targetItem?.itemId || '',
      to: toEmail,
      cc: builtMime.cc,
      subject: builtMime.subject,
      bodyText: composed.bodyText,
      templateType: builtTpl.templateType,
      includePayment: wantsPayment,
      requestedAmount,
      transferContent: effectiveTransferContent,
      includeQr: wantsQr,
      qrAmount,
      qrAccountNumber: wantsQr ? OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber : '',
      qrPngByteLength: qrPngBytes ? qrPngBytes.byteLength : 0,
      inlineImageCount: builtMime.inlineImageCount,
      attachmentCount: attachmentNames.length,
      attachmentNames,
      signatureApplied: composed.signatureApplied,
      gmailMessageId: gmailResult.id,
      gmailThreadId: gmailResult.threadId,
      sendMode,
      sendStatus: 'sent',
      actualActorLoginEmail: actor.email,
      senderCompanyEmail: cred.companyEmail,
      delegationMode,
      sentAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso
    });
    // CRITICAL: NEVER touch ops_order_items or change itemStatus to waiting_supplier!
    appendOpsAuditInTx(tx, {
      actor,
      action: 'customer_email_sent',
      entityType: 'order',
      entityId: order.orderCode,
      dataEnv,
      detail: {
        outboxId,
        gmailMessageId: gmailResult.id,
        gmailThreadId: gmailResult.threadId,
        to: toEmail,
        cc: builtMime.cc,
        templateType: builtTpl.templateType,
        includePayment: wantsPayment,
        requestedAmount,
        includeQr: wantsQr,
        qrAmount,
        qrAccountNumber: wantsQr ? OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber : '',
        inlineImageCount: builtMime.inlineImageCount,
        attachmentCount: attachmentNames.length,
        signatureApplied: composed.signatureApplied
      }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    sent: true,
    deliveryMode: 'GMAIL',
    sendStatus: 'sent',
    outboxId,
    gmailMessageId: gmailResult.id,
    gmailThreadId: gmailResult.threadId,
    orderCode: order.orderCode,
    to: toEmail,
    cc: builtMime.cc,
    subject: builtMime.subject,
    bodyHtml: builtTpl.bodyHtml,
    templateType: builtTpl.templateType,
    includePayment: wantsPayment,
    requestedAmount,
    includeQr: wantsQr,
    qrAmount,
    qrAccountNumber: wantsQr ? OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber : '',
    qrPngByteLength: qrPngBytes ? qrPngBytes.byteLength : 0,
    inlineImageCount: builtMime.inlineImageCount,
    attachmentCount: attachmentNames.length,
    attachmentNames,
    signatureApplied: composed.signatureApplied,
    itemStatusMutated: false
  }, 200, corsHeaders);
}

async function handleGetEmailSignature({ env, saToken, actor, body, fetcher, corsHeaders }) {
  if (isCtvOrPilotCtvActor(actor)) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN', message: 'Tài khoản CTV không có quyền xem cấu hình chữ ký nhân sự.' }, 403, corsHeaders);
  }
  const targetStaffId = resolveActorStaffId(actor, body.staffId);
  const authz = assertSignatureImageWriteAuthorized(actor, targetStaffId);
  if (!authz.ok) {
    return jsonResponse({ ok: false, error: authz.error, reason: authz.reason, message: authz.message }, authz.status, corsHeaders);
  }
  const isSelf = authz.targetStaffId === resolveActorStaffId(actor);
  const loaded = await loadStaffEmailSignatureRecord({
    env,
    saToken,
    staffId: authz.targetStaffId,
    actor: isSelf ? actor : null,
    fetcher
  });
  const canEditCompanyTemplate = Boolean(actor.isSuperAdmin || actor.isAdmin || actor.isFounder || actor.isFounderViewer);
  return jsonResponse({
    ok: true,
    staffId: loaded.staffId,
    signature: loaded.signature,
    companyTemplate: loaded.companyTemplate,
    canEditCompanyTemplate
  }, 200, corsHeaders);
}

async function handleSaveEmailSignature({ env, saToken, actor, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const saveAsCompany = body.saveAsCompanyTemplate === true || String(body.staffId || '').trim().toUpperCase() === 'COMPANY';
  const targetStaffId = saveAsCompany ? 'COMPANY' : resolveActorStaffId(actor, body.staffId);
  const authz = assertSignatureImageWriteAuthorized(actor, targetStaffId);
  if (!authz.ok) {
    return jsonResponse({ ok: false, error: authz.error, reason: authz.reason, message: authz.message }, authz.status, corsHeaders);
  }

  const rawHtml = String(body.html || '');
  if (rawHtml.length > MAX_RAW_SIGNATURE_HTML_CHARS) {
    return jsonResponse({
      ok: false,
      error: 'SIGNATURE_HTML_TOO_LONG',
      message: `Nội dung chữ ký HTML gốc vượt quá giới hạn cho phép (${MAX_RAW_SIGNATURE_HTML_CHARS.toLocaleString('en-US')} ký tự).`
    }, 400, corsHeaders);
  }
  const cleanMeta = sanitizeEmailSignatureHtmlWithMeta(rawHtml);
  if (cleanMeta.truncated || cleanMeta.html.length > MAX_CLEAN_SIGNATURE_HTML_CHARS) {
    return jsonResponse({
      ok: false,
      error: 'SIGNATURE_HTML_TOO_LONG',
      message: `Nội dung chữ ký HTML sau khi làm sạch vượt quá giới hạn cho phép (${MAX_CLEAN_SIGNATURE_HTML_CHARS.toLocaleString('en-US')} ký tự).`
    }, 400, corsHeaders);
  }
  const cleanHtml = cleanMeta.html;
  const plainText = sanitizeOpsText(body.plainText || stripHtmlToPlainText(cleanHtml), 1200);
  const enabled = body.enabled !== false;
  const explicitlyDisabled = !enabled;

  const rawImages = Array.isArray(body.images) ? body.images : [];
  if (rawImages.length > 2) {
    return jsonResponse({ ok: false, error: 'TOO_MANY_SIGNATURE_IMAGES', message: 'Chữ ký email chỉ được gắn tối đa 2 ảnh/logo.' }, 400, corsHeaders);
  }
  const cleanImages = [];
  const seenSlots = new Set();
  for (const img of rawImages) {
    const slot = Number(img?.slot);
    if ((slot !== 1 && slot !== 2) || seenSlots.has(slot)) {
      return jsonResponse({ ok: false, error: 'INVALID_SIGNATURE_SLOT', message: 'Chỉ hỗ trợ tối đa 2 vị trí ảnh chữ ký (slot 1 hoặc slot 2).' }, 400, corsHeaders);
    }
    const r2Key = String(img?.r2Key || '').trim();
    const keyCheck = assertSignatureImageWriteAuthorized(actor, authz.targetStaffId, { r2Key });
    if (!keyCheck.ok) {
      return jsonResponse({ ok: false, error: keyCheck.error, reason: keyCheck.reason, message: keyCheck.message }, keyCheck.status, corsHeaders);
    }
    seenSlots.add(slot);
    cleanImages.push({
      slot,
      r2Key,
      mimeType: sanitizeOpsText(img?.mimeType || 'image/png', 40).toLowerCase(),
      cid: `tt-sig-${slot}@timestravel.vn`,
      alt: sanitizeOpsText(img?.alt || `Logo ${slot}`, 80),
      width: Math.max(0, Math.min(480, Math.round(Number(img?.width) || 0))),
      height: Math.max(0, Math.min(240, Math.round(Number(img?.height) || 0)))
    });
  }

  const nowIso = new Date().toISOString();
  const payloadToSave = {
    enabled,
    explicitlyDisabled,
    html: cleanHtml,
    plainText,
    images: cleanImages,
    updatedAt: nowIso,
    updatedBy: actor.email
  };

  if (saveAsCompany) {
    await fsPatchDoc(
      env,
      saToken,
      OPS_COLLECTIONS.SYSTEM_CONFIG,
      'default',
      { companyEmailSignatureTemplate: payloadToSave, updatedAt: nowIso },
      ['companyEmailSignatureTemplate', 'updatedAt'],
      fetcher
    );
    return jsonResponse({ ok: true, staffId: 'COMPANY', savedAsCompanyTemplate: true, signature: payloadToSave }, 200, corsHeaders);
  }

  // Persist directly on ops_staff_profiles/{staffId}.emailSignature (ZERO new Firestore collections!)
  const existingStaff = await fsGetDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, authz.targetStaffId, fetcher).catch(() => null);
  if (existingStaff?.data) {
    await fsPatchDoc(
      env,
      saToken,
      OPS_COLLECTIONS.STAFF_PROFILES,
      authz.targetStaffId,
      { emailSignature: payloadToSave, updatedAt: nowIso },
      ['emailSignature', 'updatedAt'],
      fetcher
    );
  } else {
    await fsPatchDoc(
      env,
      saToken,
      OPS_COLLECTIONS.STAFF_PROFILES,
      authz.targetStaffId,
      {
        staffId: authz.targetStaffId,
        email: actor.email,
        name: actor.name || '',
        emailSignature: payloadToSave,
        updatedAt: nowIso
      },
      null,
      fetcher
    );
  }

  return jsonResponse({
    ok: true,
    staffId: authz.targetStaffId,
    signature: {
      ...payloadToSave,
      images: cleanImages.map((im) => ({ ...im, previewUrl: `/api/media-img?k=${encodeURIComponent(im.r2Key)}&v=${encodeURIComponent(nowIso)}` }))
    }
  }, 200, corsHeaders);
}

async function handleUploadSignatureImage({ env, actor, body, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;

  const slot = Number(body.slot);
  if (slot !== 1 && slot !== 2) {
    return jsonResponse({ ok: false, error: 'INVALID_SIGNATURE_SLOT', message: 'Chỉ hỗ trợ tối đa 2 ảnh chữ ký (slot 1 hoặc slot 2).' }, 400, corsHeaders);
  }

  const targetStaffId = resolveActorStaffId(actor, body.staffId);
  const preAuthz = assertSignatureImageWriteAuthorized(actor, targetStaffId);
  if (!preAuthz.ok) {
    return jsonResponse({ ok: false, error: preAuthz.error, reason: preAuthz.reason, message: preAuthz.message }, preAuthz.status, corsHeaders);
  }

  const rl = await checkSignatureUploadRateLimit(env, preAuthz.targetStaffId);
  if (!rl.allowed) {
    return jsonResponse({
      ok: false,
      error: 'SIGNATURE_UPLOAD_RATE_LIMITED',
      message: `Bạn đã vượt giới hạn tải ảnh chữ ký (${rl.limit} lần/giờ). Vui lòng thử lại sau.`,
      limit: rl.limit
    }, 429, corsHeaders);
  }

  const bytes = decodeBase64ToBytes(body.dataBase64 || body.base64 || '');
  if (!bytes || bytes.byteLength === 0) {
    return jsonResponse({ ok: false, error: 'INVALID_IMAGE_DATA', message: 'Dữ liệu ảnh chữ ký không hợp lệ.' }, 400, corsHeaders);
  }
  if (bytes.byteLength > SIGNATURE_MAX_IMAGE_BYTES) {
    return jsonResponse({
      ok: false,
      error: 'SIGNATURE_IMAGE_TOO_LARGE',
      message: 'Mỗi ảnh/logo chữ ký phải nhỏ hơn hoặc bằng 300 KB.',
      maxBytes: SIGNATURE_MAX_IMAGE_BYTES,
      actualBytes: bytes.byteLength
    }, 400, corsHeaders);
  }

  const magicCheck = validateImageMagicBytes(bytes, { declaredMime: body.mimeType || '' });
  if (!magicCheck.ok) {
    return jsonResponse({
      ok: false,
      error: 'INVALID_IMAGE_SIGNATURE',
      reason: magicCheck.error || 'MAGIC_BYTES_REJECTED',
      message: 'Định dạng tệp ảnh không hợp lệ (chỉ chấp nhận PNG, JPG, WebP, GIF thật; cấm SVG/HTML).'
    }, 400, corsHeaders);
  }

  const slotAuthz = assertSignatureImageWriteAuthorized(actor, preAuthz.targetStaffId, { slot, ext: magicCheck.ext });
  if (!slotAuthz.ok) {
    return jsonResponse({ ok: false, error: slotAuthz.error, reason: slotAuthz.reason, message: slotAuthz.message }, slotAuthz.status, corsHeaders);
  }
  const r2Key = slotAuthz.r2Key || buildSignatureImageR2Key(preAuthz.targetStaffId, slot, magicCheck.ext);
  if (!r2Key) {
    return jsonResponse({ ok: false, error: 'INVALID_SIGNATURE_R2_KEY' }, 400, corsHeaders);
  }

  const r2 = env?.TT_MEDIA_R2;
  if (!r2 || typeof r2.put !== 'function') {
    return jsonResponse({ ok: false, error: 'MEDIA_STORAGE_NOT_CONFIGURED', message: 'Kho lưu trữ ảnh R2 chưa được cấu hình.' }, 503, corsHeaders);
  }

  await r2.put(r2Key, bytes, {
    httpMetadata: {
      contentType: magicCheck.mime,
      cacheControl: 'public, max-age=31536000, immutable'
    },
    customMetadata: {
      staffId: preAuthz.targetStaffId,
      slot: String(slot),
      uploadedBy: actor.email,
      uploadedAt: new Date().toISOString()
    }
  });

  return jsonResponse({
    ok: true,
    staffId: preAuthz.targetStaffId,
    slot,
    r2Key,
    cid: `tt-sig-${slot}@timestravel.vn`,
    mimeType: magicCheck.mime,
    ext: magicCheck.ext,
    byteLength: bytes.byteLength,
    previewUrl: `/api/media-img?k=${encodeURIComponent(r2Key)}&v=${Date.now()}`
  }, 200, corsHeaders);
}

async function handleSendTestSignatureEmail({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const targetStaffId = resolveActorStaffId(actor, body.staffId);
  const authz = assertSignatureImageWriteAuthorized(actor, targetStaffId);
  if (!authz.ok) {
    return jsonResponse({ ok: false, error: authz.error, reason: authz.reason, message: authz.message }, authz.status, corsHeaders);
  }

  const toList = normalizeEmailList(body.to || actor.email || '');
  if (!toList.length) {
    return jsonResponse({ ok: false, error: 'MISSING_RECIPIENT_EMAIL', message: 'Vui lòng nhập email nhận thư thử chữ ký.' }, 400, corsHeaders);
  }
  const toEmail = toList[0];
  const forcedCc = ensureFounderInCc([]);
  const subject = sanitizeOpsText(body.subject || `[GỬI THỬ TỪ WEB] ${actor.name || actor.email} · Times Travel`, 240);
  const customBodyText = sanitizeOpsText(body.bodyText || '', 4000).trim();
  const sampleBodyText = customBodyText || 'Đây là email gửi thử kiểm tra chữ ký cá nhân (bao gồm ảnh logo CID và Reply-To) từ Hệ thống Times Travel.';

  const tetTestHtml = wrapPlainEmailWithTetHeaderHtml(sampleBodyText);
  const composed = await composeEmailWithSalesSignature({
    env,
    saToken,
    actor: { ...actor, staffId: authz.targetStaffId },
    bodyText: sampleBodyText,
    bodyHtml: tetTestHtml,
    extraInlineImages: [getTetEmailHeaderInlineImage()],
    fetcher
  });

  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const sendMode = config.gmailSendMode;
  const cred = await resolveSenderMailboxCredential(env, saToken, actor, body.senderCompanyEmail, fetcher).catch(() => null);
  const testReplyTo = cred?.companyEmail || actor.email;

  const allowlist = Array.isArray(config.pilotEmailAllowlist) ? config.pilotEmailAllowlist : [];
  const actorLower = String(actor.email || '').trim().toLowerCase();
  const isSafeSelfTestRecipient = Boolean(
    toEmail === actorLower
    || toEmail === String(cred?.companyEmail || '').trim().toLowerCase()
    || toEmail.endsWith(COMPANY_DOMAIN)
    || allowlist.includes(toEmail)
  );
  const canSendReal = Boolean(
    cred && cred.encryptedTokens && config.hasOauthMasterKey
    && (sendMode !== 'preview_only' || isSafeSelfTestRecipient)
  );
  if (!canSendReal) {
    const simSenderFrom = await resolveSenderFromHeader({ env, saToken, cred, actor, fetcher });
    const builtMimeSim = buildRfc2822RawEmail({
      from: simSenderFrom.fromHeader || cred?.companyEmail || actor.email,
      to: toEmail,
      cc: forcedCc,
      replyTo: testReplyTo,
      subject,
      bodyText: composed.bodyText,
      bodyHtml: composed.bodyHtml,
      inlineImages: composed.inlineImages
    });
    return jsonResponse({
      ok: true,
      sent: dataEnv === 'pilot',
      simulated: true,
      deliveryMode: dataEnv === 'pilot' ? 'PILOT_SIMULATED' : 'PREVIEW_ONLY',
      to: toEmail,
      cc: builtMimeSim.cc,
      replyTo: builtMimeSim.replyTo,
      subject: builtMimeSim.subject,
      signatureApplied: composed.signatureApplied,
      inlineImageCount: builtMimeSim.inlineImageCount,
      hasMultipartAlternative: builtMimeSim.mimeText.includes('multipart/alternative'),
      hasMultipartRelated: builtMimeSim.mimeText.includes('multipart/related'),
      message: 'Đã kiểm thử đóng gói MIME chữ ký CID thành công trên Pilot (chưa kết nối Gmail OAuth cá nhân nên chưa gửi thư thật ra ngoài).'
    }, 200, corsHeaders);
  }

  const ksBlocked = await checkRealEmailKillSwitch(env, saToken, config, fetcher, corsHeaders);
  if (ksBlocked) return ksBlocked;

  if (sendMode === 'pilot_allowlist' && !isSafeSelfTestRecipient) {
    const disallowed = [toEmail].filter((addr) => addr && !allowlist.includes(addr) && !addr.endsWith(COMPANY_DOMAIN));
    if (disallowed.length > 0) {
      return jsonResponse({
        ok: false,
        error: 'PILOT_ALLOWLIST_BLOCKED',
        message: 'Email nhận thử chưa có trong danh sách cho phép Pilot (pilotEmailAllowlist).',
        disallowedRecipients: disallowed
      }, 403, corsHeaders);
    }
  }

  const refreshed = await getRefreshedMailboxAccessToken(env, saToken, cred, fetcher);
  const senderFrom = await resolveSenderFromHeader({
    env,
    saToken,
    cred,
    actor,
    accessToken: refreshed.accessToken,
    grantedScope: refreshed.storedScope,
    fetcher
  });
  const builtMime = buildRfc2822RawEmail({
    from: senderFrom.fromHeader,
    to: toEmail,
    cc: forcedCc,
    replyTo: testReplyTo,
    subject,
    bodyText: composed.bodyText,
    bodyHtml: composed.bodyHtml,
    inlineImages: composed.inlineImages
  });
  const gmailResult = await gmailSendRawMessage(refreshed.accessToken, { raw: builtMime.raw }, fetcher);
  return jsonResponse({
    ok: true,
    sent: true,
    simulated: false,
    deliveryMode: 'GMAIL',
    from: cred.companyEmail,
    fromHeader: senderFrom.fromHeader,
    ...(senderFrom.sendAsConsentHint ? { sendAsConsentHint: true } : {}),
    gmailMessageId: gmailResult.id,
    gmailThreadId: gmailResult.threadId,
    to: toEmail,
    cc: builtMime.cc,
    replyTo: builtMime.replyTo,
    subject: builtMime.subject,
    signatureApplied: composed.signatureApplied,
    inlineImageCount: builtMime.inlineImageCount,
    message: `Đã gửi email thật thành công từ ${cred.companyEmail} tới ${toEmail} (Gmail ID: ${gmailResult.id}).`
  }, 200, corsHeaders);
}

async function handleOAuthStart({ request, env, actor, body, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorConnectMailbox(actor)) {
    return jsonResponse({ ok: false, error: 'OAUTH_CONNECT_FORBIDDEN' }, 403);
  }
  const masterKey = requireOAuthMasterKey(env);
  if (!env?.GOOGLE_OAUTH_CLIENT_ID || !env?.GOOGLE_OAUTH_CLIENT_SECRET) {
    return jsonResponse({ ok: false, error: 'GOOGLE_OAUTH_NOT_CONFIGURED' }, 503);
  }

  const mailboxScope = body.mailboxScope === 'shared_desk' ? 'shared_desk' : 'personal';
  const allowedLoginEmails = normalizeEmailList([
    actor.email,
    ...(Array.isArray(body.allowedLoginEmails) ? body.allowedLoginEmails : [])
  ]);
  const nowSec = Math.floor(Date.now() / 1000);
  const nonceBytes = crypto.getRandomValues(new Uint8Array(12));
  const nonce = Array.from(nonceBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  const state = await signHmacToken(
    {
      purpose: 'ops_gmail_oauth',
      actorEmail: actor.email,
      actorName: actor.name,
      mailboxScope,
      allowedLoginEmails,
      nonce,
      iat: nowSec,
      exp: nowSec + 600
    },
    masterKey
  );

  const redirectUri = getOAuthCallbackUrl(request, env);
  const authorizeUrl = buildGoogleOAuthAuthorizeUrl(env, {
    state,
    redirectUri,
    loginHint: sanitizeOpsText(body.loginHint || '', 120)
  });

  return jsonResponse({
    ok: true,
    authorizeUrl,
    redirectUri,
    stateExpiresInSec: 600
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  const corsHeaders = buildCorsHeaders(origin);

  // v6.11.99 (#10): Read request.text() ONCE (single stream read, no stream cloning) so Cloudflare Workers/Pages
  // Cron HMAC calls NEVER silently fall through to 401 MISSING_AUTH_TOKEN.
  let rawBodyText = '';
  let parsedBody = null;
  try {
    if (typeof request.text === 'function') {
      rawBodyText = await request.text();
      parsedBody = JSON.parse(rawBodyText);
    } else if (typeof request.json === 'function') {
      parsedBody = await request.json();
      rawBodyText = JSON.stringify(parsedBody);
    } else {
      return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
    }
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }
  if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const action = String(parsedBody.action || '').trim();

  // v6.8.13 (#2) + v6.11.99 (#10): Apps Script / Cron Worker webhook actions are authenticated by HMAC BEFORE resolveOpsActor
  if (GAS_WEBHOOK_ACTIONS.has(action)) {
    const verdict = await verifyGasWebhookSignature({ env, request, rawBody: rawBodyText, body: parsedBody });
    if (!verdict.ok) {
      const reason = String(verdict.reason || verdict.error || 'GAS_SIGNATURE_INVALID');
      console.warn('ops_email_gas_hmac_rejected:', JSON.stringify({
        action,
        status: verdict.status,
        reason
      }));
      return jsonResponse({ ok: false, error: verdict.error, reason }, verdict.status);
    }
    try {
      const gasSaToken = await getSaToken(env, fetcher);
      if (action === 'gas_poll_active_threads') {
        return await handleGasPollActiveThreads({ env, saToken: gasSaToken, body: parsedBody, fetcher });
      }
      if (action === 'gas_claim_ocr_jobs') {
        return await handleGasClaimOcrJobs({ env, saToken: gasSaToken, body: parsedBody, fetcher });
      }
      if (action === 'gas_fetch_ocr_blob') {
        return await handleGasFetchOcrBlob({ env, saToken: gasSaToken, body: parsedBody, fetcher });
      }
      if (action === 'gas_submit_ocr_text') {
        return await handleGasSubmitOcrText({ env, saToken: gasSaToken, body: parsedBody, fetcher });
      }
      return await handleGasPushReply({ env, saToken: gasSaToken, body: parsedBody, fetcher });
    } catch (err) {
      const status = Number(err?.status) || 500;
      const code = err?.code || err?.message || 'GAS_WEBHOOK_ERROR';
      return jsonResponse({ ok: false, error: code, message: err?.message || code }, status);
    }
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, corsHeaders);
  }

  const body = parsedBody;
  if (!action) {
    return jsonResponse({ ok: false, error: 'MISSING_ACTION' }, 400, corsHeaders);
  }

  const normalizedAction = action.toLowerCase();
  if (!EMAIL_READ_ONLY_ACTIONS.has(normalizedAction)) {
    const roBlock = assertNotReadOnlyPersona(auth.actor, corsHeaders);
    if (roBlock) return roBlock;
  }

  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    const ctx = { request, env, saToken: auth.saToken, actor: auth.actor, config, body, fetcher, corsHeaders };

    if (action === 'preview_booking_email') return await handlePreviewBookingEmail(ctx);
    if (action === 'preview_customer_email') return await handlePreviewCustomerEmail(ctx);
    if (action === 'send_customer_email') return await handleSendCustomerEmail(ctx);
    if (action === 'get_email_signature') return await handleGetEmailSignature(ctx);
    if (action === 'save_email_signature') return await handleSaveEmailSignature(ctx);
    if (action === 'upload_signature_image') return await handleUploadSignatureImage(ctx);
    if (action === 'send_test_signature_email') return await handleSendTestSignatureEmail(ctx);
    if (action === 'get_last_sender_recipient') return await handleGetLastSenderRecipient(ctx);
    if (action === 'get_mail_connection_status') return await handleGetMailConnectionStatus(ctx);
    if (action === 'set_preferred_mailbox') return await handleSetPreferredMailbox(ctx);
    if (action === 'simulate_pilot_send') return await handleSimulatePilotSend(ctx);
    if (action === 'send_item_email') return await handleSendItemEmail(ctx);
    if (action === 'reply_supplier_thread') return await handleReplySupplierThread(ctx);
    if (action === 'send_cancel_reply_all') return await handleSendCancelReplyAll(ctx);
    if (action === 'sync_supplier_replies') return await handleSyncSupplierReplies(ctx);
    if (action === 'send_pending_attach_email') return await handleSendPendingAttachEmail(ctx);
    if (action === 'list_pending_attach_threads') return await handleListPendingAttachThreads(ctx);
    if (action === 'get_thread') return await handleGetThread(ctx);
    if (action === 'oauth_start') return await handleOAuthStart(ctx);

    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const code = err?.code || err?.message || 'OPS_EMAIL_ERROR';
    return jsonResponse({ ok: false, error: code, message: err?.message || code }, status);
  }
}

function escapeOAuthHtml(raw) {
  return String(raw ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function buildOAuthCallbackErrorResponse({
  request,
  status = 400,
  code = 'OAUTH_CALLBACK_FAILED',
  message = '',
  detail = '',
  email = ''
}) {
  const wantsJson = String(request?.headers?.get('Accept') || '').includes('application/json');
  if (wantsJson) {
    return jsonResponse({
      ok: false,
      error: code,
      ...(message ? { message } : {}),
      ...(detail ? { detail } : {}),
      ...(email ? { email } : {})
    }, status);
  }

  const normalizedDetail = sanitizeOpsText(detail || '', 240);
  const detailLower = normalizedDetail.toLowerCase();
  const codeLower = String(code || '').trim().toLowerCase();

  let titleVi = 'Không thể kết nối hộp thư Gmail công ty';
  let reasonVi = sanitizeOpsText(message || '', 300) || 'Quá trình xác thực Google OAuth gặp sự cố.';
  let guideVi = 'Vui lòng đóng cửa sổ này, quay lại Khu làm việc Times Travel và bấm kết nối lại bằng đúng tài khoản Google Workspace @timestravel.vn.';

  if (code === 'OAUTH_USER_DENIED') {
    if (detailLower.includes('org_internal')) {
      titleVi = 'Tài khoản không thuộc tổ chức Google Workspace @timestravel.vn';
      reasonVi = 'Google đã chặn đăng nhập vì tài khoản bạn chọn nằm ngoài tổ chức Google Workspace timestravel.vn.';
      guideVi = 'Vui lòng đóng cửa sổ này, bấm kết nối lại và chọn đúng tài khoản công ty @timestravel.vn trong Google Workspace (không chọn @gmail.com cá nhân).';
    } else if (detailLower.includes('access_denied')) {
      titleVi = 'Google từ chối hoặc bạn đã hủy cấp quyền';
      reasonVi = 'Quá trình cấp quyền Gmail đã bị hủy hoặc tài khoản vừa chọn chưa được phép kết nối.';
      guideVi = 'Vui lòng đóng cửa sổ này, bấm kết nối lại, chọn đúng tài khoản @timestravel.vn trong Google Workspace và bấm Cho phép.';
    } else if (detailLower.includes('admin_policy_enforced')) {
      titleVi = 'Chính sách Google Workspace đang chặn ứng dụng';
      reasonVi = 'Quản trị viên Google Workspace chưa bật quyền truy cập cho ứng dụng kết nối Gmail này.';
      guideVi = 'Vui lòng báo Quản trị viên kiểm tra App Access Control trong Google Admin Console cho miền timestravel.vn.';
    } else {
      titleVi = 'Google trả về lỗi xác thực OAuth';
      reasonVi = `Google trả về mã lỗi xác thực: ${normalizedDetail || 'unknown_error'}.`;
      guideVi = 'Vui lòng đóng cửa sổ này, bấm kết nối lại và chọn đúng tài khoản @timestravel.vn trong Google Workspace.';
    }
  } else if (code === 'INVALID_COMPANY_MAILBOX') {
    titleVi = 'Chỉ cho phép kết nối hộp thư công ty @timestravel.vn';
    reasonVi = email
      ? `Tài khoản ${email} không thuộc miền công ty @timestravel.vn nên hệ thống đã từ chối lưu kết nối.`
      : 'Chỉ cho phép kết nối hộp thư công ty @timestravel.vn.';
    guideVi = 'Vui lòng đóng cửa sổ này, bấm kết nối lại và chọn đúng tài khoản @timestravel.vn trong Google Workspace (không chọn hộp thư cá nhân).';
  } else if (code === 'MISSING_REFRESH_TOKEN_FROM_GOOGLE') {
    titleVi = 'Google không cấp mã làm mới phiên (Refresh Token)';
    reasonVi = 'Tài khoản này đã từng cấp quyền trước đó nên Google không gửi lại Refresh Token mới để duy trì kết nối lâu dài.';
    guideVi = 'Vui lòng mở trang Bảo mật tài khoản Google (Quyền truy cập của bên thứ ba), gỡ quyền ứng dụng Times Travel, sau đó quay lại bấm Kết nối lại và chọn Cho phép.';
  } else if (
    code === 'GOOGLE_OAUTH_EXCHANGE_FAILED'
    || codeLower === 'invalid_grant'
    || codeLower === 'redirect_uri_mismatch'
    || codeLower === 'invalid_client'
  ) {
    titleVi = 'Không thể đổi mã xác thực với Google';
    reasonVi = codeLower === 'redirect_uri_mismatch'
      ? 'Đường dẫn Redirect URI cấu hình trên Google Cloud không khớp với địa chỉ hệ thống.'
      : 'Mã xác thực từ Google đã hết hạn, đã được dùng lại hoặc không thể trao đổi token với máy chủ Google.';
    guideVi = 'Vui lòng đóng cửa sổ này và bấm nút Kết nối Gmail công ty lại từ đầu bằng tài khoản @timestravel.vn. Nếu lỗi lặp lại, hãy báo Quản trị viên kiểm tra cấu hình Google OAuth.';
  } else if (code === 'INVALID_OAUTH_STATE') {
    titleVi = 'Phiên kết nối đã hết hạn hoặc không hợp lệ';
    reasonVi = 'Mã xác thực phiên (state) đã hết hiệu lực quá 10 phút hoặc bạn đang mở lại một đường dẫn cũ.';
    guideVi = 'Vui lòng đóng cửa sổ này, quay lại Khu làm việc Times Travel và bấm nút Kết nối lại để tạo phiên mới.';
  } else if (code === 'MISSING_OAUTH_CODE_OR_STATE') {
    titleVi = 'Thiếu tham số xác thực từ Google';
    reasonVi = 'Đường dẫn phản hồi từ Google thiếu mã xác thực (code) hoặc mã phiên (state).';
    guideVi = 'Vui lòng không truy cập trực tiếp đường dẫn này; hãy bấm nút Kết nối hộp thư trong Khu làm việc Times Travel.';
  }

  const safeTitle = escapeOAuthHtml(titleVi);
  const safeReason = escapeOAuthHtml(reasonVi);
  const safeGuide = escapeOAuthHtml(guideVi);
  const safeCode = escapeOAuthHtml(code);
  const safeDetail = normalizedDetail ? escapeOAuthHtml(normalizedDetail) : '';
  const safeEmail = email ? escapeOAuthHtml(email) : '';
  const emailBlock = safeEmail
    ? `<p style="margin:8px 0 0;font-size:13px;color:#6b7280;">Tài khoản vừa chọn: <strong>${safeEmail}</strong></p>`
    : '';
  const detailBlock = safeDetail
    ? `<p style="margin:8px 0 0;font-size:13px;color:#6b7280;">Chi tiết từ Google: <code>${safeDetail}</code></p>`
    : '';

  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title></head><body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:24px;color:#111827;background:#f9fafb;margin:0;"><main style="max-width:560px;margin:24px auto;background:#ffffff;border:1px solid #fecaca;border-radius:12px;padding:24px;box-shadow:0 4px 14px rgba(0,0,0,0.05);"><div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#fef2f2;color:#b91c1c;font-size:12px;font-weight:700;letter-spacing:0.02em;">LỖI KẾT NỐI GMAIL (${safeCode})</div><h2 style="margin:12px 0 8px;font-size:20px;color:#991b1b;">${safeTitle}</h2><p style="margin:0 0 12px;line-height:1.55;color:#1f2937;">${safeReason}</p>${emailBlock}${detailBlock}<div style="margin-top:16px;padding:12px 14px;border-radius:8px;background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;font-size:14px;line-height:1.5;"><strong>Cách khắc phục:</strong> ${safeGuide}</div><p style="margin-top:18px;"><button type="button" onclick="window.close()" style="padding:10px 18px;border:0;border-radius:8px;background:#0f766e;color:#fff;font-size:14px;font-weight:600;cursor:pointer;">Đóng cửa sổ</button></p></main></body></html>`;

  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const url = new URL(request.url);
  const action = String(url.searchParams.get('action') || '').trim();

  if (action !== 'oauth_callback') {
    return jsonResponse({ ok: false, error: 'UNSUPPORTED_GET_ACTION' }, 400);
  }

  const oauthError = url.searchParams.get('error');
  if (oauthError) {
    const oauthErrDesc = url.searchParams.get('error_description') || '';
    const detailText = sanitizeOpsText(
      oauthErrDesc ? `${oauthError}: ${oauthErrDesc}` : oauthError,
      200
    );
    return buildOAuthCallbackErrorResponse({
      request,
      status: 400,
      code: 'OAUTH_USER_DENIED',
      detail: detailText
    });
  }

  const code = String(url.searchParams.get('code') || '').trim();
  const state = String(url.searchParams.get('state') || '').trim();
  if (!code || !state) {
    return buildOAuthCallbackErrorResponse({
      request,
      status: 400,
      code: 'MISSING_OAUTH_CODE_OR_STATE'
    });
  }

  try {
    const masterKey = requireOAuthMasterKey(env);
    const statePayload = await verifyHmacToken(state, masterKey);
    if (!statePayload || statePayload.purpose !== 'ops_gmail_oauth' || !statePayload.actorEmail) {
      return buildOAuthCallbackErrorResponse({
        request,
        status: 400,
        code: 'INVALID_OAUTH_STATE'
      });
    }

    const redirectUri = getOAuthCallbackUrl(request, env);
    const exchanged = await exchangeGoogleOAuthCode(env, { code, redirectUri }, fetcher);
    const profile = await gmailGetProfile(exchanged.accessToken, fetcher);
    const companyEmail = profile.emailAddress;

    if (!companyEmail.endsWith(COMPANY_DOMAIN)) {
      return buildOAuthCallbackErrorResponse({
        request,
        status: 403,
        code: 'INVALID_COMPANY_MAILBOX',
        message: 'Chỉ cho phép kết nối hộp thư công ty @timestravel.vn.',
        email: companyEmail
      });
    }

    const saToken = await getSaToken(env, fetcher);
    const existingDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.MAIL_CREDENTIALS, companyEmail, fetcher).catch(() => null);
    let refreshTokenToStore = exchanged.refreshToken;
    if (!refreshTokenToStore && existingDoc?.data?.encryptedTokens) {
      const prev = await decryptSecretPayloadWithMeta(existingDoc.data.encryptedTokens, env).catch(() => null);
      refreshTokenToStore = String(prev?.payload?.refreshToken || '');
    }
    if (!refreshTokenToStore) {
      return buildOAuthCallbackErrorResponse({
        request,
        status: 400,
        code: 'MISSING_REFRESH_TOKEN_FROM_GOOGLE'
      });
    }

    const encryptedTokens = await encryptSecretPayload(
      {
        refreshToken: refreshTokenToStore,
        accessToken: exchanged.accessToken,
        expiresAt: exchanged.expiresAt,
        scope: exchanged.scope
      },
      env
    );

    const nowIso = new Date().toISOString();
    const mailboxScope = statePayload.mailboxScope === 'shared_desk' ? 'shared_desk' : 'personal';
    const allowedLoginEmails = normalizeEmailList([
      ...(Array.isArray(existingDoc?.data?.allowedLoginEmails) ? existingDoc.data.allowedLoginEmails : []),
      ...(Array.isArray(statePayload.allowedLoginEmails) ? statePayload.allowedLoginEmails : []),
      statePayload.actorEmail,
      companyEmail
    ]);

    const oauthSendAsName = await fetchGmailSendAsDisplayName(exchanged.accessToken, companyEmail, fetcher);
    const oauthResolvedSender = await resolveSenderFromHeader({
      env,
      saToken,
      cred: {
        companyEmail,
        mailboxScope,
        ownerLoginEmail: mailboxScope === 'personal' ? statePayload.actorEmail : '',
        sendAsDisplayName: oauthSendAsName || existingDoc?.data?.sendAsDisplayName || '',
        displayName: existingDoc?.data?.displayName || ''
      },
      actor: { email: statePayload.actorEmail, name: statePayload.actorName || '' },
      accessToken: '',
      fetcher
    });

    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.MAIL_CREDENTIALS, companyEmail, {
        companyEmail,
        displayName: oauthResolvedSender.displayName || '',
        sendAsDisplayName: oauthSendAsName || (isUsableSenderDisplayName(existingDoc?.data?.sendAsDisplayName, companyEmail) ? sanitizeSenderDisplayName(existingDoc.data.sendAsDisplayName) : ''),
        mailboxScope,
        ownerLoginEmail: mailboxScope === 'personal' ? statePayload.actorEmail : '',
        allowedLoginEmails,
        encryptedTokens,
        oauthScope: String(exchanged.scope || ''),
        tokenHealth: exchanged.tokenHealth,
        active: true,
        verified: true,
        connectedBy: statePayload.actorEmail,
        connectedAt: existingDoc?.data?.connectedAt || nowIso,
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor: { email: statePayload.actorEmail, name: statePayload.actorName || '', staffRole: 'staff' },
        action: 'gmail_oauth_connected',
        entityType: 'mail_credential',
        entityId: companyEmail,
        dataEnv: 'shared',
        detail: {
          companyEmail,
          mailboxScope,
          isTestingModeWarning: Boolean(exchanged.tokenHealth?.isTestingModeWarning)
        }
      });
    }, { fetcher });

    const oauthActorEmail = String(statePayload.actorEmail || '').trim().toLowerCase();
    if (oauthActorEmail) {
      await fsPatchDoc(
        env,
        saToken,
        'portal_admins',
        oauthActorEmail,
        {
          preferredSenderMailbox: companyEmail,
          preferredSenderMailboxUpdatedAt: nowIso
        },
        ['preferredSenderMailbox', 'preferredSenderMailboxUpdatedAt'],
        fetcher
      ).catch(() => null);
    }

    const wantsJson = String(request.headers.get('Accept') || '').includes('application/json');
    if (wantsJson) {
      return jsonResponse({
        ok: true,
        companyEmail,
        mailboxScope,
        tokenHealth: exchanged.tokenHealth
      });
    }

    const safeEmailHtml = escapeOAuthHtml(companyEmail);
    const safeEmailJs = JSON.stringify(String(companyEmail || '')).replace(/</g, '\\u003c');
    const warnLine = exchanged.tokenHealth?.isTestingModeWarning
      ? '<p style="color:#b45309;font-weight:600;">Cảnh báo: Ứng dụng Google OAuth đang ở chế độ Testing (hết hạn sau ~7 ngày). Hãy chuyển sang Internal hoặc Production.</p>'
      : '';
    const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Kết nối hộp thư thành công</title></head><body style="font-family:system-ui,sans-serif;padding:24px;color:#111827;max-width:560px;margin:0 auto;"><h2>Đã kết nối hộp thư ${safeEmailHtml}</h2>${warnLine}<p>Hộp thư này đã được đặt làm hộp thư gửi mặc định cho tài khoản của bạn. Bạn có thể đóng cửa sổ này và quay lại Khu làm việc Times Travel.</p><p style="margin-top:16px;"><button type="button" onclick="window.close()" style="padding:10px 18px;border:0;border-radius:8px;background:#0f766e;color:#fff;font-size:14px;font-weight:600;cursor:pointer;">Đóng cửa sổ</button></p><script>try{localStorage.setItem('tt_gmail_oauth_connected',JSON.stringify({companyEmail:${safeEmailJs},ts:Date.now()}));}catch(_){}</script></body></html>`;
    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  } catch (err) {
    const status = Number(err?.status) || 500;
    const code = err?.code || err?.message || 'OAUTH_CALLBACK_FAILED';
    const detail = sanitizeOpsText(
      err?.detail || (err?.message && err.message !== code ? err.message : ''),
      240
    );
    return buildOAuthCallbackErrorResponse({
      request,
      status,
      code,
      message: err?.message || code,
      detail
    });
  }
}
