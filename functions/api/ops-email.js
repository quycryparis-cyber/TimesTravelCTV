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
 *     and ONLY patches emailCodeSuggestion via updateMask (NEVER touches manual supplierCodeRef)
 */
import {
  jsonResponse,
  signHmacToken,
  verifyHmacToken
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_DEFAULT_CC,
  OPS_ITEM_STATUSES,
  buildBookingEmailPayload,
  buildSenderHistoryDocId,
  cleanOpsDocId,
  deriveOrderStatusFromItems,
  enforceMandatoryCc,
  extractSupplierCodeSuggestion,
  normalizeBedType,
  normalizeChildAgesText,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  appendOpsAuditInTx,
  assertNotReadOnlyPersona,
  enforceOrderNotLocked,
  enforcePilotFirewall,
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

const COMPANY_DOMAIN = '@timestravel.vn';
const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MANDATORY_CC_SET = new Set(OPS_DEFAULT_CC.map((addr) => String(addr).trim().toLowerCase()));
const EMAIL_READ_ONLY_ACTIONS = new Set([
  'preview_booking_email',
  'get_last_sender_recipient',
  'get_thread'
]);

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona',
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

function normalizeBranch(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function canActorAccessOrder(actor, order) {
  if (!actor || !order) return false;
  if (actor.isSuperAdmin || actor.isAccountant || actor.canViewAllBranches) return true;
  const actorEmail = String(actor.email || '').toLowerCase();
  const salesEmail = String(order.salesEmail || '').toLowerCase();
  const createdByEmail = String(order.createdBy || order.createdByEmail || '').toLowerCase();
  if (actorEmail && (actorEmail === salesEmail || actorEmail === createdByEmail)) {
    return true;
  }
  if (actor.isManager || actor.isOperator || actor.isProduct) {
    const actorBranch = normalizeBranch(actor.branch);
    const orderBranch = normalizeBranch(order.branch);
    if (!orderBranch || (actorBranch && actorBranch === orderBranch)) {
      return true;
    }
  }
  return false;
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
  if (!canActorAccessOrder(actor, order)) return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);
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

  const built = buildBookingEmailPayload({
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
    if (!canActorAccessOrder(actor, order)) return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);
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
  const subject = sanitizeOpsText(body.subject || '[PILOT SIMULATION]', 500);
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
  if (!canActorAccessOrder(actor, order)) return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);
  if (!targetItem) return jsonResponse({ ok: false, error: 'ORDER_ITEM_NOT_FOUND' }, 404);

  enforceOrderNotLocked(order);

  const fallbackBuilt = buildBookingEmailPayload({
    order,
    item: targetItem,
    urgent: body.urgent === true,
    customNote: body.customNote || '',
    ccList: body.cc || []
  });

  const toList = normalizeEmailList(body.to || fallbackBuilt.to);
  if (!toList.length) {
    return jsonResponse({ ok: false, error: 'MISSING_RECIPIENT_EMAIL', message: 'Thiếu email người nhận hợp lệ.' }, 400);
  }
  const toEmail = toList[0];
  const forcedCc = body.cc !== undefined ? ensureFounderInCc(body.cc) : enforceMandatoryCc([]);
  const subject = sanitizeOpsText(body.subject || fallbackBuilt.subject, 500);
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
  if (!canActorAccessOrder(actor, order)) return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);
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
    enforcePilotFirewall(dataEnv, 'send_live_gmail');
    enforcePilotFirewall(config.activeDataEnv, 'send_live_gmail');
  } else if (sendMode === 'pilot_allowlist') {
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

async function handleSyncSupplierReplies({ env, saToken, actor, config, body, fetcher, corsHeaders }) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const maxThreads = Math.min(
    OPS_CONSTANTS.MAX_EMAIL_SYNC_THREADS,
    Math.max(1, Math.floor(Number(body.maxThreads) || OPS_CONSTANTS.MAX_EMAIL_SYNC_THREADS))
  );
  const filterOrderCode = cleanOpsDocId(body.orderCode || '', 40).toUpperCase();
  const filterItemIds = new Set(
    (Array.isArray(body.itemIds) ? body.itemIds : []).map((id) => cleanOpsDocId(id, 96)).filter(Boolean)
  );
  const targetDataEnv = body.dataEnv === 'live' ? 'live' : config.activeDataEnv;

  const listed = await fsListCollection(env, saToken, OPS_COLLECTIONS.EMAIL_THREADS, { pageSize: 200 }, fetcher);
  const allCandidates = [];
  for (const doc of (listed.docs || [])) {
    const t = { threadDocId: doc.id, ...(doc.data || {}) };
    if (!t.gmailThreadId || !t.itemId || !t.orderCode) continue;
    if (t.deliveryMode === 'PILOT_SIMULATED' || String(t.gmailThreadId).startsWith('pilot_thr_')) continue;
    if (t.dataEnv && t.dataEnv !== targetDataEnv) continue;
    if (filterOrderCode && String(t.orderCode).toUpperCase() !== filterOrderCode) continue;
    if (filterItemIds.size > 0 && !filterItemIds.has(t.itemId)) continue;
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

  // Batch-read all target ops_order_items (1 subrequest) and unique ops_mail_credentials (1 subrequest)
  const itemDocNames = batch.map((t) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, t.itemId));
  const itemSnapMap = await fsBatchGetDocs(env, saToken, itemDocNames, null, fetcher);

  const uniqueMailboxes = [...new Set(batch.map((t) => String(t.senderCompanyEmail || '').trim().toLowerCase()).filter(Boolean))];
  const credDocNames = uniqueMailboxes.map((m) => fsDocName(env, OPS_COLLECTIONS.MAIL_CREDENTIALS, m));
  const credSnapMap = credDocNames.length
    ? await fsBatchGetDocs(env, saToken, credDocNames, null, fetcher)
    : new Map();

  const tokenCache = new Map();
  const results = [];
  let updatedCount = 0;
  const nowIso = new Date().toISOString();

  for (const thread of batch) {
    const mailboxEmail = String(thread.senderCompanyEmail || '').trim().toLowerCase();
    const credSnap = credSnapMap.get(fsDocName(env, OPS_COLLECTIONS.MAIL_CREDENTIALS, mailboxEmail));
    if (!credSnap?.exists || !credSnap.data?.encryptedTokens) {
      results.push({
        orderCode: thread.orderCode,
        itemId: thread.itemId,
        threadDocId: thread.threadDocId,
        status: 'skipped_no_mailbox_cred'
      });
      continue;
    }

    let accessToken = tokenCache.get(mailboxEmail);
    if (!accessToken) {
      try {
        const refreshed = await getRefreshedMailboxAccessToken(
          env,
          saToken,
          { companyEmail: mailboxEmail, ...credSnap.data },
          fetcher
        );
        accessToken = refreshed.accessToken;
        tokenCache.set(mailboxEmail, accessToken);
      } catch (err) {
        results.push({
          orderCode: thread.orderCode,
          itemId: thread.itemId,
          threadDocId: thread.threadDocId,
          status: 'token_error',
          error: err?.code || err?.message || 'TOKEN_ERROR'
        });
        continue;
      }
    }

    let threadJson;
    try {
      threadJson = await gmailGetThread(accessToken, thread.gmailThreadId, { format: 'full' }, fetcher);
    } catch (err) {
      results.push({
        orderCode: thread.orderCode,
        itemId: thread.itemId,
        threadDocId: thread.threadDocId,
        status: 'gmail_fetch_error',
        error: err?.code || err?.message || 'GMAIL_GET_THREAD_FAILED'
      });
      continue;
    }

    const parsedMessages = extractMessagesFromGmailThread(threadJson);
    const inboundMessages = parsedMessages.filter((m) => {
      const fromLower = String(m.from || '').toLowerCase();
      return fromLower && !fromLower.includes(mailboxEmail) && !fromLower.includes(COMPANY_DOMAIN);
    });
    const combinedInboundText = inboundMessages.map((m) => `${m.subject || ''}\n${m.bodyText || ''}`).join('\n\n');
    const latestMsg = parsedMessages[parsedMessages.length - 1] || null;
    const latestInbound = inboundMessages[inboundMessages.length - 1] || null;

    const itemSnap = itemSnapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, thread.itemId));
    const existingItem = itemSnap?.exists ? itemSnap.data : null;
    const existingManualCode = String(existingItem?.supplierCodeRef || '').trim();

    const suggestion = extractSupplierCodeSuggestion(combinedInboundText, {
      orderCode: thread.orderCode,
      existingManualCode
    });

    const emailCodeSuggestion = {
      candidates: suggestion.candidates,
      bestCode: suggestion.bestCode,
      confidence: suggestion.confidence,
      multipleFound: suggestion.multipleFound,
      conflictWithManual: suggestion.conflictWithManual,
      sourceMessageId: latestInbound?.gmailMessageId || '',
      extractedAt: nowIso,
      syncedBy: actor.email
    };

    // CRITICAL INVARIANT: ONLY patch emailCodeSuggestion via explicit updateMask;
    // NEVER touch or overwrite manual supplierCodeRef!
    if (existingItem && inboundMessages.length > 0) {
      await fsPatchDoc(
        env,
        saToken,
        OPS_COLLECTIONS.ORDER_ITEMS,
        thread.itemId,
        {
          emailCodeSuggestion,
          lastSupplierReplyAt: latestInbound?.internalDateMs
            ? new Date(latestInbound.internalDateMs).toISOString()
            : nowIso,
          updatedAt: nowIso
        },
        ['emailCodeSuggestion', 'lastSupplierReplyAt', 'updatedAt'],
        fetcher
      );
      updatedCount += 1;
    }

    // Update thread metadata (RFC Message-ID for future #HUY Reply All + inbound snippet)
    if (latestMsg) {
      const allRefs = parsedMessages.map((m) => m.rfcMessageId).filter(Boolean).join(' ');
      await fsPatchDoc(
        env,
        saToken,
        OPS_COLLECTIONS.EMAIL_THREADS,
        thread.threadDocId,
        {
          lastGmailMessageId: latestMsg.gmailMessageId || thread.lastGmailMessageId || '',
          lastRfcMessageId: latestMsg.rfcMessageId || thread.lastRfcMessageId || '',
          references: allRefs || thread.references || '',
          messageCount: parsedMessages.length,
          lastInboundAt: latestInbound?.internalDateMs
            ? new Date(latestInbound.internalDateMs).toISOString()
            : (thread.lastInboundAt || ''),
          lastInboundSnippet: sanitizeOpsText(latestInbound?.snippet || '', 300),
          updatedAt: nowIso
        },
        ['lastGmailMessageId', 'lastRfcMessageId', 'references', 'messageCount', 'lastInboundAt', 'lastInboundSnippet', 'updatedAt'],
        fetcher
      ).catch(() => null);
    }

    results.push({
      orderCode: thread.orderCode,
      itemId: thread.itemId,
      threadDocId: thread.threadDocId,
      inboundCount: inboundMessages.length,
      emailCodeSuggestion,
      status: inboundMessages.length > 0 ? 'synced' : 'no_inbound_reply'
    });
  }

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

async function handleGetThread({ env, saToken, actor, body, fetcher }) {
  const { order, targetItem } = await loadOrderAndItems(env, saToken, body.orderCode, body.itemId, fetcher);
  if (!order) return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404);
  if (!canActorAccessOrder(actor, order)) return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);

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
