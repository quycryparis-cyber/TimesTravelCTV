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
  buildBookingEmailPayload,
  buildGasWatchIndexDocId,
  buildSenderHistoryDocId,
  cleanOpsDocId,
  deriveOrderStatusFromItems,
  diffIsoNights,
  enforceMandatoryCc,
  extractSupplierCodeSuggestion,
  formatCanonicalBranchCode,
  normalizeBedType,
  normalizeChildAgesText,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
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
  getSaToken,
  loadOpsSystemConfig,
  resolveOpsActor,
  runFirestoreTransaction,
  syncOrderAndIndexInTx
} from '../_lib/opsFirestore.js';
import {
  buildGoogleOAuthAuthorizeUrl,
  buildRfc2822RawEmail,
  decryptSecretPayloadWithMeta,
  encryptSecretPayload,
  ensureFounderInCc,
  exchangeGoogleOAuthCode,
  extractMessagesFromGmailThread,
  gmailGetProfile,
  gmailGetThread,
  gmailSendRawMessage,
  normalizeEmailList,
  refreshGmailAccessToken
} from '../_lib/opsGmailAdapter.js';
import {
  applyCommitDeductionInTx,
  buildCommitDeductionMark,
  buildCommitDocIdCandidates,
  computeItemRoomNights
} from './ops-suppliers.js';
import { assertRealEmailSendAllowed } from '../_lib/opsFinanceSchema.js';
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
  'get_last_sender_recipient',
  'get_thread',
  'list_pending_attach_threads'
]);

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
    ? rawList.flatMap((x) => String(x ?? '').split(/[;,]/))
    : String(rawList ?? '').split(/[;,]/);
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    const email = normalizeValidEmail(part);
    if (!email) continue;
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
    return { verified: false, to: '', supplierCc: [], status: 'Chưa có email' };
  }
  const rawStatus = sanitizeOpsText(supplier.emailVerifiedStatus || supplier.emailStatus || '', 60);
  const hasExplicitStatus = Boolean(rawStatus);
  const statusVerified = hasExplicitStatus
    ? (foldVi(rawStatus) === 'da xac minh' || rawStatus.toLowerCase() === 'verified')
    : supplier.emailVerified === true;
  const validTo = normalizeValidEmail(supplier.bookingEmail);
  if (statusVerified && validTo) {
    const supplierCc = extractSupplierCcEmails(supplier.bookingCcEmails ?? supplier.bookingCc ?? [], validTo);
    return {
      verified: true,
      to: validTo,
      supplierCc,
      status: rawStatus || 'Đã xác minh'
    };
  }
  return {
    verified: false,
    to: '',
    supplierCc: [],
    status: rawStatus || (validTo ? 'Chờ xác minh' : 'Chưa có email')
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
  if (actor?.permissions?.ops_email_send === false) return false;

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

function toSafeMailboxSummary(cred, actor) {
  return {
    companyEmail: String(cred.companyEmail || '').trim().toLowerCase(),
    displayName: sanitizeOpsText(cred.displayName || cred.companyEmail || '', 80),
    mailboxScope: String(cred.mailboxScope || 'personal'),
    delegationMode: resolveDelegationMode(cred, actor),
    tokenHealthWarning: Boolean(cred.tokenHealth?.isTestingModeWarning),
    tokenHealthMessage: String(cred.tokenHealth?.warningMessage || '')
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
  const ownPersonal = all.find((c) => c.mailboxScope === 'personal' && String(c.companyEmail).toLowerCase() === actor.email);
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
  const [supplier, mailboxes] = await Promise.all([
    rawSupCode ? resolveCanonicalSupplier(env, saToken, rawSupCode, fetcher) : Promise.resolve(null),
    listAuthorizedMailboxes(env, saToken, actor, fetcher)
  ]);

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
  const builtBase = buildBookingEmailPayload({
    order,
    item: {
      ...targetItem,
      roomLines: previewRoomLines,
      childAgesText: previewChildAgesText,
      bookingEmailOverride: finalTo,
      verifiedSupplierEmail: verifiedRec.verified ? verifiedRec.to : ''
    },
    urgent: body.urgent === true,
    customNote: body.customNote || '',
    ccList: mergedSupplierCc
  });
  const built = {
    ...builtBase,
    bodyText: applyChildrenEmailLineToBody(builtBase.bodyText, {
      ...targetItem,
      childAgesText: previewChildAgesText,
      childAgesRaw: previewChildAgesRaw,
      childAgesEntries: previewChildAgesEntries
    })
  };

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
    templateApproved: built.templateApproved,
    guestRepName: built.guestRepName,
    senderMailboxes: mailboxes.map((m) => toSafeMailboxSummary(m, actor)),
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
  let targetItem = null;
  if (body.orderCode) {
    const loaded = await loadOrderAndItems(env, saToken, body.orderCode, body.itemId, fetcher);
    order = loaded.order;
    targetItem = loaded.targetItem;
    if (!order) return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404);
    const simStaffBranchByEmail = isBranchScopedManager(actor)
      && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
      ? await loadStaffBranchByEmail(env, saToken, fetcher)
      : null;
    if (!canActorAccessOrder(actor, order, { staffBranchByEmail: simStaffBranchByEmail })) return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);
    if (order.dataEnv === 'live') {
      return jsonResponse({ ok: false, error: 'PILOT_ONLY_SIMULATION', message: 'Không được mô phỏng trên đơn Live.' }, 403);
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
    supplierCode: canonicalCode,
    to: toEmail,
    supplierCc,
    cc: mergedCc,
    mandatoryCc: [...OPS_DEFAULT_CC],
    outboxId,
    message: isSuccess
      ? 'Mô phỏng gửi thành công (Pilot, 0 gửi Gmail thật). Đã lưu lịch sử người nhận riêng của bạn cho nút "Dùng email lần trước".'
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
  return refreshed;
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
    bodyText,
    actualActorLoginEmail: actor.email,
    senderCompanyEmail,
    sentAt: nowIso
  };

  const updatedItem = {
    ...targetItem,
    itemStatus: OPS_ITEM_STATUSES.WAITING_SUPPLIER,
    emailThreadDocId: threadDocId,
    gmailThreadId: simThreadId,
    lastSentAt: nowIso,
    lastSentBy: actor.email,
    lastSenderMailbox: senderCompanyEmail,
    lastDeliveryMode: 'PILOT_SIMULATED',
    lastSendError: '',
    updatedAt: nowIso
  };

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.OUTBOUND_OUTBOX, outboxId, {
      outboxId,
      dataEnv: 'pilot',
      kind: 'booking',
      orderCode: order.orderCode,
      itemId: targetItem.itemId,
      to: toEmail,
      cc: forcedCc,
      subject,
      bodyText,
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
      gmailThreadId: simThreadId,
      lastGmailMessageId: simMessageId,
      lastRfcMessageId: existingThreadDoc?.data?.lastRfcMessageId || `<${simMessageId}@pilot.timestravel.vn>`,
      references: existingThreadDoc?.data?.references || `<${simMessageId}@pilot.timestravel.vn>`,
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
    gmailThreadId: simThreadId,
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
    itemStatus: OPS_ITEM_STATUSES.WAITING_SUPPLIER,
    item: updatedItem,
    to: toEmail,
    cc: forcedCc,
    subject,
    senderCompanyEmail,
    actualActorLoginEmail: actor.email,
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

  const fallbackBase = buildBookingEmailPayload({
    order,
    item: targetItem,
    urgent: body.urgent === true,
    customNote: body.customNote || '',
    ccList: body.cc || []
  });
  const fallbackBuilt = { ...fallbackBase, bodyText: applyChildrenEmailLineToBody(fallbackBase.bodyText, targetItem) };

  const toList = normalizeEmailList(body.to || fallbackBuilt.to);
  if (!toList.length) {
    return jsonResponse({ ok: false, error: 'MISSING_RECIPIENT_EMAIL', message: 'Thiếu email người nhận hợp lệ.' }, 400);
  }
  const toEmail = toList[0];
  const forcedCc = body.cc !== undefined ? ensureFounderInCc(body.cc) : enforceMandatoryCc([]);
  const subject = sanitizeOpsText(normalizeUrgentSubject(body.subject || fallbackBuilt.subject, typeof body.urgent === 'boolean' ? body.urgent : undefined), 500);
  const bodyText = String(body.bodyText ?? fallbackBuilt.bodyText);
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
  const builtMime = buildRfc2822RawEmail({
    from: cred.companyEmail,
    to: toEmail,
    cc: forcedCc,
    subject,
    bodyText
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
    actualActorLoginEmail: actor.email,
    senderCompanyEmail: cred.companyEmail,
    sentAt: nowIso
  };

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
      gmailThreadId: gmailResult.threadId,
      lastGmailMessageId: gmailResult.id,
      lastRfcMessageId: existingThreadDoc?.data?.lastRfcMessageId || `<${gmailResult.id}@mail.gmail.com>`,
      references: existingThreadDoc?.data?.references || `<${gmailResult.id}@mail.gmail.com>`,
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
    gmailThreadId: gmailResult.threadId,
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
    itemStatus: OPS_ITEM_STATUSES.WAITING_SUPPLIER,
    gmailMessageId: gmailResult.id,
    gmailThreadId: gmailResult.threadId,
    to: toEmail,
    cc: builtMime.cc,
    senderCompanyEmail: cred.companyEmail,
    actualActorLoginEmail: actor.email,
    delegationMode,
    tokenHealthWarning: Boolean(refreshed.tokenHealth?.isTestingModeWarning)
  });
}

async function handleSendCancelReplyAll({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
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
  const builtMime = buildRfc2822RawEmail({
    from: cred.companyEmail,
    to: toEmail,
    cc: mergedCc,
    subject,
    bodyText,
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
    gmailThreadId: gmailResult.threadId,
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

/* ==================== v6.8.13 (#2): SUPPLIER REPLY PIPELINE (5 statuses + auto CODE + atomic Commit deduction) ==================== */

const GAS_WEBHOOK_ACTIONS = new Set(['gas_poll_active_threads', 'gas_push_reply']);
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
    return { ok: false, status: 401, error: 'GAS_SIGNATURE_MISSING' };
  }

  const tsNum = Number(tsRaw);
  if (!Number.isFinite(tsNum) || tsNum <= 0) return { ok: false, status: 401, error: 'GAS_TIMESTAMP_INVALID' };
  const tsSec = tsNum > 1e12 ? Math.floor(tsNum / 1000) : Math.floor(tsNum);
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - tsSec) > GAS_REPLAY_WINDOW_SEC) {
    return { ok: false, status: 401, error: 'GAS_TIMESTAMP_EXPIRED' };
  }

  const expected = await hmacSha256Hex(secret, message);
  const normalized = provided.toLowerCase().replace(/^sha256=/, '');
  if (!timingSafeEqualStr(expected, normalized)) {
    return { ok: false, status: 401, error: 'GAS_SIGNATURE_INVALID' };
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

function buildWatchDoc({ dataEnv, threadDocId, orderCode = '', itemId = '', gmailThreadId = '', senderCompanyEmail = '', supplierCode = '', pendingAttach = false, simulated = false, nowIso }) {
  const env = dataEnv === 'live' ? 'live' : 'pilot';
  return {
    docId: buildGasWatchIndexDocId(env, threadDocId),
    kind: 'booking_thread_watch',
    dataEnv: env,
    threadDocId,
    orderCode,
    itemId,
    gmailThreadId,
    senderCompanyEmail,
    supplierCode,
    pendingAttach: Boolean(pendingAttach),
    simulated: Boolean(simulated),
    watchStatus: 'waiting_reply',
    lastPolledAt: '',
    lastProcessedMessageId: '',
    watchExpiresAt: new Date(Date.now() + GAS_WATCH_TTL_MS).toISOString(),
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

/**
 * Best-effort watch index write (OUTSIDE any Gmail send transaction). NEVER throws.
 */
async function writeGasWatchIndexBestEffort(env, saToken, fetcher, watchInput) {
  try {
    const doc = buildWatchDoc({ ...watchInput, nowIso: watchInput.nowIso || new Date().toISOString() });
    await fsPatchDoc(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, doc.docId, doc, null, fetcher);
    return true;
  } catch {
    return false;
  }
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

/**
 * Auto-confirm ONE order item from a CLEAR supplier reply, inside ONE transaction:
 * item -> confirmed + supplierCodeRef (only when no manual code), order status re-derive, atomic Commit deduction.
 * Never overwrites a manual supplierCodeRef; never treats CODE as a payment confirmation.
 */
async function autoConfirmItemInTx({ env, saToken, actor, fetcher, thread, itemId, orderCode, dataEnv, suggestion, emailCodeSuggestion, latestInbound, nowIso, supplierCodeHint }) {
  return runFirestoreTransaction(env, saToken, async (tx) => {
    const itemName = fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, itemId);
    const orderName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const commitNames = buildCommitDocIdCandidates(dataEnv, supplierCodeHint)
      .map((id) => fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, id));
    const first = await tx.batchGet([itemName, orderName, ...commitNames]);
    const itemSnap = first.get(itemName);
    const orderSnap = first.get(orderName);
    if (!itemSnap?.exists || !itemSnap.data || !orderSnap?.exists || !orderSnap.data) {
      return { replyCheckStatus: REPLY_CHECK_STATUSES.SYNC_ERROR, error: 'ITEM_OR_ORDER_NOT_FOUND' };
    }
    const item = { itemId, ...itemSnap.data };
    const order = { orderCode, ...orderSnap.data };

    const existingSource = resolveItemCodeSource(item);
    if (existingSource === 'manual') {
      return { replyCheckStatus: REPLY_CHECK_STATUSES.MANUAL_KEPT, codeSource: 'manual', supplierCodeRef: item.supplierCodeRef };
    }
    if (existingSource === 'email_suggested') {
      return {
        replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
        codeSource: 'email_suggested',
        supplierCodeRef: item.supplierCodeRef,
        commitDeduction: item.commitDeduction || null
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
      return { replyCheckStatus: REPLY_CHECK_STATUSES.NEEDS_REVIEW, reason: 'ORDER_OR_ITEM_NOT_OPEN' };
    }

    const code = sanitizeOpsText(suggestion.bestCode, 40).toUpperCase();
    const orderItemIds = (Array.isArray(order.itemIds) ? order.itemIds : [])
      .map((id) => cleanOpsDocId(id, 96)).filter(Boolean);
    const otherNames = orderItemIds.filter((id) => id !== itemId).map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
    const rest = otherNames.length ? await tx.batchGet(otherNames) : new Map();

    const nextItem = {
      ...item,
      supplierCodeRef: code,
      supplierCodeSource: 'email_suggested',
      codeSource: 'email_suggested',
      supplierCodeUpdatedBy: actor.email,
      supplierCodeUpdatedAt: nowIso,
      confirmedByEmailAt: nowIso,
      replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      emailCodeSuggestion,
      lastSupplierReplyAt: latestInbound?.internalDateMs ? new Date(latestInbound.internalDateMs).toISOString() : nowIso,
      itemStatus: item.itemStatus === OPS_ITEM_STATUSES.COMPLETED ? OPS_ITEM_STATUSES.COMPLETED : OPS_ITEM_STATUSES.CONFIRMED,
      updatedAt: nowIso
    };

    let deduction = null;
    if (String(item.serviceType || 'hotel').toLowerCase() === 'hotel') {
      deduction = await applyCommitDeductionInTx(tx, env, {
        dataEnv,
        supplierCode: item.supplierCode,
        anchorId: itemId,
        qtyRoomNights: computeItemRoomNights(item),
        checkIn: item.checkIn,
        checkOut: item.checkOut,
        confirmationCode: code,
        actor,
        source: 'email_auto',
        preloaded: first
      });
      nextItem.commitDeduction = buildCommitDeductionMark(deduction);
    }
    tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, nextItem);

    const nextItems = orderItemIds.map((id) => {
      if (id === itemId) return nextItem;
      const snap = rest.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
      return snap?.exists && snap.data ? { itemId: id, ...snap.data } : null;
    }).filter(Boolean);
    if (!nextItems.some((it) => it.itemId === itemId)) nextItems.push(nextItem);
    const nextOrderStatus = deriveOrderStatusFromItems(order, nextItems);
    await syncOrderAndIndexInTx(tx, env, {
      ...order,
      status: nextOrderStatus,
      primarySupplierCodeRef: order.primarySupplierCodeRef || code
    });

    tx.set(OPS_COLLECTIONS.EMAIL_THREADS, thread.threadDocId, {
      lastReplyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      updatedAt: nowIso
    }, { updateMask: ['lastReplyCheckStatus', 'updatedAt'] });
    const watch = buildLightWatchPatch(dataEnv, thread.threadDocId, { watchStatus: 'confirmed', replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED, updatedAt: nowIso });
    tx.set(watch.collection, watch.docId, watch.data, { updateMask: watch.mask });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'supplier_reply_auto_confirmed',
      entityType: 'order_item',
      entityId: itemId,
      dataEnv,
      detail: {
        orderCode,
        itemId,
        threadDocId: thread.threadDocId,
        code,
        commitStatus: deduction?.commitStatus || 'not_applicable',
        fundId: deduction?.fundId || '',
        qtyRoomNights: deduction?.qtyRoomNights || 0,
        codeIsPaymentConfirmation: false
      }
    });

    return {
      replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      codeSource: 'email_suggested',
      supplierCodeRef: code,
      itemStatus: nextItem.itemStatus,
      orderStatus: nextOrderStatus,
      commitDeduction: nextItem.commitDeduction || null,
      wrote: true
    };
  }, { fetcher });
}

/**
 * Auto-confirm a PENDING-ATTACH thread (no order yet): stores confirmedCode on the thread and deducts the Commit fund
 * anchored at the threadDocId (later attach_pending_thread carries the mark over WITHOUT a second deduction).
 */
async function autoConfirmPendingThreadInTx({ env, saToken, actor, fetcher, thread, dataEnv, suggestion, emailCodeSuggestion, nowIso }) {
  return runFirestoreTransaction(env, saToken, async (tx) => {
    const threadName = fsDocName(env, OPS_COLLECTIONS.EMAIL_THREADS, thread.threadDocId);
    const commitNames = buildCommitDocIdCandidates(dataEnv, thread.supplierCode)
      .map((id) => fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, id));
    const first = await tx.batchGet([threadName, ...commitNames]);
    const cur = first.get(threadName)?.exists ? first.get(threadName).data : null;
    if (!cur) return { replyCheckStatus: REPLY_CHECK_STATUSES.SYNC_ERROR, error: 'THREAD_NOT_FOUND' };
    if (cur.attachedOrderCode || cur.pendingAttach !== true) {
      return { replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED, codeSource: 'email_suggested', skipped: true };
    }
    if (String(cur.confirmedCode || '').trim()) {
      return {
        replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
        codeSource: 'email_suggested',
        supplierCodeRef: cur.confirmedCode,
        commitDeduction: cur.commitDeduction || null
      };
    }
    const code = sanitizeOpsText(suggestion.bestCode, 40).toUpperCase();
    const nights = Math.max(0, Math.floor(Number(cur.nights) || diffIsoNights(cur.checkIn, cur.checkOut) || 0));
    const rooms = Math.max(1, Math.floor(Number(cur.roomsCount) || 1));
    const deduction = await applyCommitDeductionInTx(tx, env, {
      dataEnv,
      supplierCode: cur.supplierCode,
      anchorId: thread.threadDocId,
      qtyRoomNights: rooms * nights,
      checkIn: cur.checkIn,
      checkOut: cur.checkOut,
      confirmationCode: code,
      actor,
      source: 'email_auto',
      preloaded: first
    });
    const mark = buildCommitDeductionMark(deduction);
    tx.set(OPS_COLLECTIONS.EMAIL_THREADS, thread.threadDocId, {
      confirmedCode: code,
      codeSource: 'email_suggested',
      emailCodeSuggestion,
      lastReplyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      commitDeduction: mark,
      confirmedByEmailAt: nowIso,
      updatedAt: nowIso
    }, { updateMask: ['confirmedCode', 'codeSource', 'emailCodeSuggestion', 'lastReplyCheckStatus', 'commitDeduction', 'confirmedByEmailAt', 'updatedAt'] });
    const watch = buildLightWatchPatch(dataEnv, thread.threadDocId, { watchStatus: 'confirmed', replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED, updatedAt: nowIso });
    tx.set(watch.collection, watch.docId, watch.data, { updateMask: watch.mask });
    appendOpsAuditInTx(tx, {
      actor,
      action: 'supplier_reply_auto_confirmed_pending',
      entityType: 'email_thread',
      entityId: thread.threadDocId,
      dataEnv,
      detail: {
        threadDocId: thread.threadDocId,
        code,
        commitStatus: deduction.commitStatus,
        fundId: deduction.fundId || '',
        qtyRoomNights: deduction.qtyRoomNights || 0,
        codeIsPaymentConfirmation: false
      }
    });
    return {
      replyCheckStatus: REPLY_CHECK_STATUSES.CONFIRMED,
      codeSource: 'email_suggested',
      supplierCodeRef: code,
      commitDeduction: mark,
      wrote: true
    };
  }, { fetcher });
}

/**
 * Shared pipeline for sync_supplier_replies (Sales button), gas_poll_active_threads (M1) and gas_push_reply (M2).
 */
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

  const itemThreads = threads.filter((t) => t.itemId && !isPendingAttachThread(t));
  const itemSnapMap = itemThreads.length
    ? await fsBatchGetDocs(env, saToken, itemThreads.map((t) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, t.itemId)), null, fetcher)
    : new Map();

  const needsGmail = threads.filter((t) => !isSimulatedThread(t) && !injectedByThread.has(t.threadDocId));
  const uniqueMailboxes = [...new Set(needsGmail.map((t) => String(t.senderCompanyEmail || '').trim().toLowerCase()).filter(Boolean))];
  const credSnapMap = uniqueMailboxes.length
    ? await fsBatchGetDocs(env, saToken, uniqueMailboxes.map((m) => fsDocName(env, OPS_COLLECTIONS.MAIL_CREDENTIALS, m)), null, fetcher)
    : new Map();
  const tokenCache = new Map();

  for (const thread of threads) {
    const dataEnv = thread.dataEnv === 'live' ? 'live' : 'pilot';
    const pending = isPendingAttachThread(thread);
    const simulated = isSimulatedThread(thread);
    const itemSnap = !pending && thread.itemId ? itemSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, thread.itemId)) : null;
    const item = itemSnap?.exists ? { itemId: thread.itemId, ...itemSnap.data } : null;
    const base = {
      orderCode: thread.orderCode || '',
      itemId: thread.itemId || '',
      threadDocId: thread.threadDocId,
      pendingAttach: pending,
      simulated,
      gmailThreadId: thread.gmailThreadId || '',
      gmailWebUrl: buildGmailWebUrl(thread.gmailThreadId)
    };
    const mailboxEmail = String(thread.senderCompanyEmail || '').trim().toLowerCase();

    // ---- 1. Collect inbound supplier messages ----
    let inbound = [];
    let parsedMessages = [];
    let fetchError = '';
    if (injectedByThread.has(thread.threadDocId)) {
      inbound = injectedByThread.get(thread.threadDocId);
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
      inbound = stored;
    } else {
      const credSnap = credSnapMap.get(fsDocName(env, OPS_COLLECTIONS.MAIL_CREDENTIALS, mailboxEmail));
      if (!credSnap?.exists || !credSnap.data?.encryptedTokens) {
        fetchError = 'skipped_no_mailbox_cred';
      } else {
        let accessToken = tokenCache.get(mailboxEmail);
        if (!accessToken) {
          try {
            const refreshed = await getRefreshedMailboxAccessToken(env, saToken, { companyEmail: mailboxEmail, ...credSnap.data }, fetcher);
            accessToken = refreshed.accessToken;
            tokenCache.set(mailboxEmail, accessToken);
          } catch (err) {
            fetchError = err?.code || err?.message || 'TOKEN_ERROR';
          }
        }
        if (accessToken) {
          try {
            const threadJson = await gmailGetThread(accessToken, thread.gmailThreadId, { format: 'full' }, fetcher);
            parsedMessages = extractMessagesFromGmailThread(threadJson);
            inbound = parsedMessages.filter((m) => {
              const fromLower = String(m.from || '').toLowerCase();
              return fromLower && !fromLower.includes(mailboxEmail) && !fromLower.includes(COMPANY_DOMAIN);
            });
          } catch (err) {
            fetchError = err?.code || err?.message || 'GMAIL_GET_THREAD_FAILED';
          }
        }
      }
    }

    if (fetchError) {
      if (isGasPoll) {
        lightWrites.push(buildLightWatchPatch(dataEnv, thread.threadDocId, {
          replyCheckStatus: REPLY_CHECK_STATUSES.SYNC_ERROR,
          lastPolledAt: nowIso,
          lastError: sanitizeOpsText(fetchError, 120),
          updatedAt: nowIso
        }));
      }
      results.push({
        ...base,
        replyCheckStatus: REPLY_CHECK_STATUSES.SYNC_ERROR,
        status: fetchError === 'skipped_no_mailbox_cred' ? 'skipped_no_mailbox_cred' : 'sync_error',
        error: fetchError,
        codeSource: resolveItemCodeSource(item),
        emailCodeSuggestion: item?.emailCodeSuggestion || thread.emailCodeSuggestion || null,
        commitDeduction: item?.commitDeduction || thread.commitDeduction || null
      });
      continue;
    }

    // ---- 2. Analyse ----
    const latestInbound = inbound[inbound.length - 1] || null;
    const latestMsg = parsedMessages[parsedMessages.length - 1] || null;
    const hasInbound = inbound.length > 0;
    const itemSource = resolveItemCodeSource(item);
    const pendingConfirmed = pending && String(thread.confirmedCode || '').trim();
    const existingManualCode = itemSource === 'manual' ? String(item.supplierCodeRef || '') : '';
    const combinedInboundText = inbound.map((m) => `${m.subject || ''}\n${m.bodyText || ''}`).join('\n\n');
    const suggestion = hasInbound
      ? extractSupplierCodeSuggestion(combinedInboundText, { orderCode: thread.orderCode || '', existingManualCode })
      : { candidates: [], bestCode: '', confidence: 'none', confirmationClarity: 'none', multipleFound: false, conflictWithManual: false };
    const emailCodeSuggestion = {
      candidates: suggestion.candidates,
      bestCode: suggestion.bestCode,
      confidence: suggestion.confidence,
      confirmationClarity: suggestion.confirmationClarity,
      multipleFound: suggestion.multipleFound,
      conflictWithManual: suggestion.conflictWithManual,
      sourceMessageId: latestInbound?.gmailMessageId || '',
      extractedAt: nowIso,
      syncedBy: actor.email
    };
    const lastSupplierReplyAt = latestInbound?.internalDateMs ? new Date(latestInbound.internalDateMs).toISOString() : nowIso;

    const metaPatches = [];
    if (!pending && item && hasInbound) {
      metaPatches.push({
        collection: OPS_COLLECTIONS.ORDER_ITEMS,
        docId: thread.itemId,
        data: { emailCodeSuggestion, lastSupplierReplyAt, updatedAt: nowIso },
        mask: ['emailCodeSuggestion', 'lastSupplierReplyAt', 'updatedAt']
      });
    }
    if (latestMsg) {
      const allRefs = parsedMessages.map((m) => m.rfcMessageId).filter(Boolean).join(' ');
      metaPatches.push({
        collection: OPS_COLLECTIONS.EMAIL_THREADS,
        docId: thread.threadDocId,
        data: {
          lastGmailMessageId: latestMsg.gmailMessageId || thread.lastGmailMessageId || '',
          lastRfcMessageId: latestMsg.rfcMessageId || thread.lastRfcMessageId || '',
          references: allRefs || thread.references || '',
          messageCount: parsedMessages.length,
          lastInboundAt: latestInbound?.internalDateMs ? new Date(latestInbound.internalDateMs).toISOString() : (thread.lastInboundAt || ''),
          lastInboundSnippet: sanitizeOpsText(latestInbound?.snippet || '', 300),
          updatedAt: nowIso
        },
        mask: ['lastGmailMessageId', 'lastRfcMessageId', 'references', 'messageCount', 'lastInboundAt', 'lastInboundSnippet', 'updatedAt']
      });
    }

    const result = {
      ...base,
      inboundCount: inbound.length,
      emailCodeSuggestion,
      codeSource: itemSource,
      supplierCodeRef: item?.supplierCodeRef || '',
      commitDeduction: item?.commitDeduction || thread.commitDeduction || null,
      status: hasInbound ? 'synced' : 'no_inbound_reply',
      codeIsPaymentConfirmation: false
    };

    const pushWatch = (watchStatus, replyCheckStatus) => {
      if (!isGasPoll) return;
      lightWrites.push(buildLightWatchPatch(dataEnv, thread.threadDocId, {
        watchStatus,
        replyCheckStatus,
        lastPolledAt: nowIso,
        lastProcessedMessageId: latestInbound?.gmailMessageId || thread.lastProcessedMessageId || '',
        updatedAt: nowIso
      }));
    };
    const pushItemStatus = (replyCheckStatus) => {
      if (!pending && item && item.replyCheckStatus !== replyCheckStatus) {
        lightWrites.push({
          collection: OPS_COLLECTIONS.ORDER_ITEMS,
          docId: thread.itemId,
          data: { replyCheckStatus, updatedAt: nowIso },
          mask: ['replyCheckStatus', 'updatedAt']
        });
      }
    };

    if (itemSource === 'manual') {
      result.replyCheckStatus = REPLY_CHECK_STATUSES.MANUAL_KEPT;
      lightWrites.push(...metaPatches);
      pushItemStatus(result.replyCheckStatus);
      pushWatch('manual_kept', result.replyCheckStatus);
      results.push(result);
      continue;
    }

    if (itemSource === 'email_suggested' || pendingConfirmed) {
      result.replyCheckStatus = REPLY_CHECK_STATUSES.CONFIRMED;
      result.codeSource = 'email_suggested';
      if (pendingConfirmed) {
        result.supplierCodeRef = thread.confirmedCode;
        result.commitDeduction = thread.commitDeduction || null;
      }
      lightWrites.push(...metaPatches);
      pushWatch('confirmed', result.replyCheckStatus);
      results.push(result);
      continue;
    }

    if (!hasInbound) {
      result.replyCheckStatus = REPLY_CHECK_STATUSES.WAITING;
      lightWrites.push(...metaPatches);
      pushItemStatus(result.replyCheckStatus);
      pushWatch('waiting_reply', result.replyCheckStatus);
      results.push(result);
      continue;
    }

    const isClear = suggestion.confirmationClarity === 'clear' && Boolean(suggestion.bestCode);
    if (!isClear) {
      result.replyCheckStatus = REPLY_CHECK_STATUSES.NEEDS_REVIEW;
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
      // Deferred to the next call (keeps oldest lastPolledAt so it is picked first next time)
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
      supplierCodeHint: item?.supplierCode || thread.supplierCode || '',
      metaPatches
    });
  }

  // ---- 3. Execute confirm jobs (1 transaction each; keeps order-index writes isolated) ----
  for (const job of confirmJobs) {
    const target = results[job.resultIndex];
    let out;
    try {
      out = job.pending
        ? await autoConfirmPendingThreadInTx({
          env, saToken, actor, fetcher, thread: job.thread, dataEnv: job.dataEnv, suggestion: job.suggestion, emailCodeSuggestion: job.emailCodeSuggestion, nowIso
        })
        : await autoConfirmItemInTx({
          env,
          saToken,
          actor,
          fetcher,
          thread: job.thread,
          itemId: job.thread.itemId,
          orderCode: String(job.thread.orderCode || '').toUpperCase(),
          dataEnv: job.dataEnv,
          suggestion: job.suggestion,
          emailCodeSuggestion: job.emailCodeSuggestion,
          latestInbound: job.latestInbound,
          nowIso,
          supplierCodeHint: job.supplierCodeHint
        });
    } catch (err) {
      out = { replyCheckStatus: REPLY_CHECK_STATUSES.SYNC_ERROR, error: err?.code || err?.message || 'AUTO_CONFIRM_FAILED' };
    }
    if (out.wrote) confirmedWrites += 1;
    Object.assign(target, {
      replyCheckStatus: out.replyCheckStatus,
      codeSource: out.codeSource ?? target.codeSource,
      supplierCodeRef: out.supplierCodeRef ?? target.supplierCodeRef,
      commitDeduction: out.commitDeduction ?? target.commitDeduction,
      itemStatus: out.itemStatus || undefined,
      error: out.error || undefined,
      reason: out.reason || undefined
    });
    if (out.replyCheckStatus === REPLY_CHECK_STATUSES.CONFIRMED && !out.skipped) {
      lightWrites.push(...job.metaPatches.filter((p) => p.collection === OPS_COLLECTIONS.EMAIL_THREADS));
    } else {
      lightWrites.push(...job.metaPatches);
      if (isGasPoll && out.replyCheckStatus !== REPLY_CHECK_STATUSES.SYNC_ERROR) {
        lightWrites.push(buildLightWatchPatch(job.dataEnv, job.thread.threadDocId, {
          watchStatus: out.replyCheckStatus === REPLY_CHECK_STATUSES.MANUAL_KEPT ? 'manual_kept' : 'waiting_reply',
          replyCheckStatus: out.replyCheckStatus,
          lastPolledAt: nowIso,
          updatedAt: nowIso
        }));
      }
    }
  }

  // ---- 4. Light patches: ONE transaction (begin + commit only) ----
  let updatedCount = confirmedWrites;
  if (lightWrites.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const w of lightWrites) {
        tx.set(w.collection, w.docId, w.data, { updateMask: w.mask });
      }
    }, { fetcher }).catch(() => null);
    updatedCount += lightWrites.filter((w) => w.collection === OPS_COLLECTIONS.ORDER_ITEMS).length;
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

  const listed = await fsListCollection(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, { pageSize: 200 }, fetcher);
  const needsSyncBranchLookup = isBranchScopedManager(actor)
    && (listed.docs || []).some((d) => isPendingAttachThread(d?.data) && !formatCanonicalBranchCode(d?.data?.branchCode || d?.data?.branch || ''));
  const syncStaffBranchByEmail = needsSyncBranchLookup
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  const allCandidates = [];
  for (const doc of (listed.docs || [])) {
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

async function listGasWatchCandidates(env, saToken, fetcher, scanLimit = 60) {
  const out = [];
  try {
    const res = await fetcher(`${fsBaseUrl(env)}:runQuery`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: OPS_COLLECTIONS.LOOKUP_INDEX }],
          where: { fieldFilter: { field: { fieldPath: 'watchStatus' }, op: 'EQUAL', value: { stringValue: 'waiting_reply' } } },
          limit: scanLimit
        }
      })
    });
    if (res.ok) {
      const rows = await res.json();
      for (const row of (Array.isArray(rows) ? rows : [])) {
        if (!row?.document?.name) continue;
        out.push({ id: String(row.document.name).split('/').pop(), data: parseFirestoreDoc(row.document) });
      }
      return out;
    }
  } catch {
    // fall through to bounded list fallback
  }
  const listed = await fsListCollection(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }));
  return (listed.docs || []).filter((d) => String(d.id || '').startsWith('watch__') && d.data?.watchStatus === 'waiting_reply');
}

function watchDocToThread(doc) {
  const d = doc.data || {};
  return {
    threadDocId: String(d.threadDocId || ''),
    orderCode: String(d.orderCode || ''),
    itemId: String(d.itemId || ''),
    gmailThreadId: String(d.gmailThreadId || ''),
    senderCompanyEmail: String(d.senderCompanyEmail || ''),
    supplierCode: String(d.supplierCode || ''),
    pendingAttach: d.pendingAttach === true,
    dataEnv: d.dataEnv === 'live' ? 'live' : 'pilot',
    deliveryMode: d.simulated === true ? 'PILOT_SIMULATED' : '',
    lastPolledAt: String(d.lastPolledAt || ''),
    lastProcessedMessageId: String(d.lastProcessedMessageId || ''),
    watchExpiresAt: String(d.watchExpiresAt || '')
  };
}

async function handleGasPollActiveThreads({ env, saToken, fetcher }) {
  const rawCfg = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  const envKill = String(env?.OPS_GAS_AUTO_POLL_ENABLED ?? '').trim().toLowerCase() === 'false';
  if (envKill || rawCfg?.data?.gasAutoPollEnabled === false) {
    return jsonResponse({ ok: true, skipped: true, reason: 'GAS_AUTO_POLL_DISABLED', scannedCount: 0, results: [] });
  }

  const maxThreads = OPS_CONSTANTS.MAX_GAS_POLL_THREADS;
  const nowMs = Date.now();
  const candidates = (await listGasWatchCandidates(env, saToken, fetcher))
    .map(watchDocToThread)
    .filter((t) => t.threadDocId && t.gmailThreadId && !t.gmailThreadId.startsWith('pilot_thr_') && t.dataEnv)
    .filter((t) => !(t.watchExpiresAt && Date.parse(t.watchExpiresAt) < nowMs));
  candidates.sort((a, b) => String(a.lastPolledAt || '').localeCompare(String(b.lastPolledAt || '')));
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
  const forcedCc = body.cc !== undefined ? ensureFounderInCc(body.cc) : enforceMandatoryCc(built.cc);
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
    const builtMime = buildRfc2822RawEmail({ from: cred.companyEmail, to: toEmail, cc: forcedCc, subject, bodyText });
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

async function handleOAuthStart({ request, env, actor, body, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const canConnect = actor.isSuperAdmin
    || actor.isManager
    || actor.permissions?.ai_email_connect === true
    || actor.permissions?.ops_email_send === true;
  if (!canConnect) {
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

  // v6.8.13 (#2): Apps Script 0d webhook actions are authenticated by HMAC BEFORE resolveOpsActor (no Firebase actor involved)
  let gasPeek = null;
  try {
    if (typeof request.clone === 'function') {
      const rawText = await request.clone().text();
      const parsed = JSON.parse(rawText);
      if (GAS_WEBHOOK_ACTIONS.has(String(parsed?.action || '').trim())) gasPeek = { rawText, parsed };
    }
  } catch {
    gasPeek = null;
  }
  if (gasPeek) {
    const verdict = await verifyGasWebhookSignature({ env, request, rawBody: gasPeek.rawText, body: gasPeek.parsed });
    if (!verdict.ok) {
      return jsonResponse({ ok: false, error: verdict.error }, verdict.status);
    }
    try {
      const gasSaToken = await getSaToken(env, fetcher);
      const gasAction = String(gasPeek.parsed.action).trim();
      if (gasAction === 'gas_poll_active_threads') {
        return await handleGasPollActiveThreads({ env, saToken: gasSaToken, fetcher });
      }
      return await handleGasPushReply({ env, saToken: gasSaToken, body: gasPeek.parsed, fetcher });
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

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const action = String(body?.action || '').trim();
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
    if (action === 'get_last_sender_recipient') return await handleGetLastSenderRecipient(ctx);
    if (action === 'simulate_pilot_send') return await handleSimulatePilotSend(ctx);
    if (action === 'send_item_email') return await handleSendItemEmail(ctx);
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
    return jsonResponse({ ok: false, error: 'OAUTH_USER_DENIED', detail: sanitizeOpsText(oauthError, 120) }, 400);
  }

  const code = String(url.searchParams.get('code') || '').trim();
  const state = String(url.searchParams.get('state') || '').trim();
  if (!code || !state) {
    return jsonResponse({ ok: false, error: 'MISSING_OAUTH_CODE_OR_STATE' }, 400);
  }

  try {
    const masterKey = requireOAuthMasterKey(env);
    const statePayload = await verifyHmacToken(state, masterKey);
    if (!statePayload || statePayload.purpose !== 'ops_gmail_oauth' || !statePayload.actorEmail) {
      return jsonResponse({ ok: false, error: 'INVALID_OAUTH_STATE' }, 400);
    }

    const redirectUri = getOAuthCallbackUrl(request, env);
    const exchanged = await exchangeGoogleOAuthCode(env, { code, redirectUri }, fetcher);
    const profile = await gmailGetProfile(exchanged.accessToken, fetcher);
    const companyEmail = profile.emailAddress;

    if (!companyEmail.endsWith(COMPANY_DOMAIN)) {
      return jsonResponse({
        ok: false,
        error: 'INVALID_COMPANY_MAILBOX',
        message: 'Chỉ cho phép kết nối hộp thư công ty @timestravel.vn.',
        email: companyEmail
      }, 403);
    }

    const saToken = await getSaToken(env, fetcher);
    const existingDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.MAIL_CREDENTIALS, companyEmail, fetcher).catch(() => null);
    let refreshTokenToStore = exchanged.refreshToken;
    if (!refreshTokenToStore && existingDoc?.data?.encryptedTokens) {
      const prev = await decryptSecretPayloadWithMeta(existingDoc.data.encryptedTokens, env).catch(() => null);
      refreshTokenToStore = String(prev?.payload?.refreshToken || '');
    }
    if (!refreshTokenToStore) {
      return jsonResponse({ ok: false, error: 'MISSING_REFRESH_TOKEN_FROM_GOOGLE' }, 400);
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

    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.MAIL_CREDENTIALS, companyEmail, {
        companyEmail,
        displayName: existingDoc?.data?.displayName || companyEmail,
        mailboxScope,
        ownerLoginEmail: mailboxScope === 'personal' ? statePayload.actorEmail : '',
        allowedLoginEmails,
        encryptedTokens,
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

    const wantsJson = String(request.headers.get('Accept') || '').includes('application/json');
    if (wantsJson) {
      return jsonResponse({
        ok: true,
        companyEmail,
        mailboxScope,
        tokenHealth: exchanged.tokenHealth
      });
    }

    const warnLine = exchanged.tokenHealth?.isTestingModeWarning
      ? '<p style="color:#b45309;font-weight:600;">Cảnh báo: Ứng dụng Google OAuth đang ở chế độ Testing (hết hạn sau ~7 ngày). Hãy chuyển sang Internal hoặc Production.</p>'
      : '';
    const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Kết nối hộp thư thành công</title></head><body style="font-family:system-ui,sans-serif;padding:24px;color:#111827;"><h2>Đã kết nối hộp thư ${companyEmail}</h2>${warnLine}<p>Bạn có thể đóng cửa sổ này và quay lại Khu làm việc Times Travel.</p></body></html>`;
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
    return jsonResponse({ ok: false, error: code, message: err?.message || code }, status);
  }
}
