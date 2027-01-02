/**
 * Times Travel CTV v6.11.34 (Thẻ 31 — Wave 0 Shared Core: functions/_lib/ctvRequestsCore.js)
 * Complete CTV Request & Support Ticket Core (M04.1, M04.2, M04.3):
 *   - list_ctv_requests, claim_ctv_request / claim_and_reply, respond_ctv_request / reply / internal_note,
 *     update_ctv_request_meta / assign / status, convert_ctv_request (with orderDraft -> TIMESBK only on Save),
 *     respond_ctv_inquiry, check_overdue_ctv_requests_30m, support ticket claim/respond/resolve,
 *     ctv self-read actions (zero-leak whitelist projection),
 *     get_ctv_reply_templates / save_ctv_reply_templates (Founder-only at ops_system_config/ctv_reply_templates_${dataEnv}),
 *     backfill_ctv_request_short_codes (Founder-only chunked by createdAt asc: GIA/HT/BS, urgent_support -> HT, legacyRequestId hidden).
 *   - M04.3 [4.4] routing: routes ONLY to CTV's assigned support staff or Founder (0 auto-route IT/Product).
 */
import {
  getGoogleSaAccessToken,
  normalizeVnPhone,
  jsonResponse,
  sha256HexEdge,
  timingSafeEqualStr,
  getClientIp,
  checkRateLimit,
  recordRateLimitHit
} from './edgeAuth.js';
import {
  dispatchCtvRequest3ChannelNotification,
  hashTrackToken
} from './opsCtvNotificationBridge.js';
import {
  OPS_COLLECTIONS,
  OPS_ITEM_STATUSES,
  OPS_LOYALTY_STATES,
  OPS_ORDER_TYPES,
  CRM_CUSTOMER_SOURCE_LABELS,
  CTV_REQUEST_CATEGORIES,
  DEFAULT_ROOM_BED_TYPE,
  DEFAULT_CTV_REPLY_TEMPLATES,
  cleanOpsDocId,
  sanitizeOpsText,
  normalizeOrderType,
  normalizeCtvRequestCategory,
  normalizeAccountingNote,
  prefixForOrderType,
  isValidInternalOrderCode,
  diffIsoNights,
  computeOrderNetAndProfit,
  deriveOrderStatusFromItems,
  formatCanonicalBranchCode,
  buildLookupIndexDocId,
  buildDeterministicNotificationId,
  isYcRequestCode,
  parseUnifiedRequestCode,
  getVnDateParts,
  resolveCtvRequestShortPrefix,
  formatCtvRequestShortCode,
  sanitizeCtvReplyTemplate,
  resolveCtvRequestAssignee,
  canActorActAsFounder,
  normalizeCanonicalStaffId
} from './opsSchema.js';
import {
  verifyStrictFirebaseBearer,
  isCtvRequestVisibleToSales,
  stampImmutableBookingDate
} from './opsPolicyGuards.js';
import {
  normalizeSupportRequestEnv,
  isSupportRequestInEnv,
  projectCtvSafeRequestRecord
} from './ctvRequestSanitizer.js';
import {
  SUPER_ADMIN_EMAIL,
  loadOpsSystemConfig,
  fsGetDoc,
  fsBatchGetDocs,
  fsPatchDoc,
  fsListCollection,
  fsDocName,
  runFirestoreTransaction,
  nextOpsCounterInTx,
  allocateBookingOrderCodeInTx,
  stripActualPaidForActor,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  enforcePilotFirewall,
  writeDeterministicNotificationInTx
} from './opsFirestore.js';
import {
  DEFAULT_TIERS,
  buildCanonicalLoyaltyKey,
  buildPilotIsolatedDocId,
  resolveTierForPointsV6813,
  resolveEffectiveLoyaltyTiersByDate,
  resolveCtvPointRateForOrder
} from './loyaltyCore.js';

export const CTV_REQUEST_SHORT_CODE_RE = /^(GIA|HT|BS)\d{4,}$/;
export const OVERDUE_CTV_REQUEST_MS = 30 * 60_000;

export const INQUIRY_RESULT_LABELS = Object.freeze({
  CON_PHONG: 'Còn phòng',
  HET_PHONG: 'Hết phòng',
  CO_THAY_DOI: 'Có thay đổi'
});

export const CTV_SELF_READ_ACTIONS = new Set([
  'ctv_list_my_requests',
  'list_my_ctv_requests',
  'ctv_request_detail',
  'get_my_ctv_request'
]);

export const CTV_PUBLIC_REQUEST_ACTIONS = new Set([
  'ctv_confirm_request',
  'ctv_reply_request',
  'get_public_track_request'
]);

export const CTV_CUSTOMER_CONFIRMED_STATUS = 'Khách đã chốt — chờ Sales xử lý';

export const CTV_REQUEST_CORE_ACTIONS = new Set([
  'list_ctv_requests',
  'claim_ctv_request',
  'claim_and_reply',
  'respond_ctv_request',
  'reply_ctv_request',
  'add_ctv_request_internal_note',
  'assign_ctv_request',
  'update_ctv_request_status',
  'update_ctv_request_meta',
  'convert_ctv_request',
  'convert_ctv_request_to_order',
  'respond_ctv_inquiry',
  'check_overdue_ctv_requests_30m',
  'claim_support',
  'claim_support_ticket',
  'respond_support',
  'reply_support_ticket',
  'resolve_support',
  'resolve_support_ticket',
  'get_ctv_reply_templates',
  'save_ctv_reply_templates',
  'backfill_ctv_request_short_codes'
]);

function normalizeEmail(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  return s && s.includes('@') ? s : '';
}

function normalizeIsoDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return '';
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function foldSearchText(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

export function buildCtvReplyTemplatesDocId(dataEnv = 'pilot') {
  return `ctv_reply_templates_${dataEnv === 'live' ? 'live' : 'pilot'}`;
}

export function buildCtvShortCodeCounterId(dataEnv = 'pilot', prefix = 'GIA') {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const pfx = resolveCtvRequestShortPrefix(prefix);
  return `ctv_req_seq_${envTag}_${pfx}`;
}

/**
 * Atomic sequential short-code allocator (`GIA0001..GIA9999..GIA10000`, `HT0001..`, `BS0001..`).
 * Never resets across years; 3 completely independent counters.
 */
export async function allocateCtvRequestShortCodeInTx(tx, env, dataEnv, prefixOrType) {
  const pfx = resolveCtvRequestShortPrefix(prefixOrType);
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const counterId = buildCtvShortCodeCounterId(envTag, pfx);
  const docName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
  const map = await tx.batchGet([docName]);
  const existing = map.get(docName);
  const cur = existing?.exists ? existing.data : {};
  const prevSeq = Number(cur.currentSeq);
  const nextSeq = Number.isFinite(prevSeq) && prevSeq >= 1 ? prevSeq + 1 : 1;
  const nowIso = new Date().toISOString();
  tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv: envTag,
    prefix: pfx,
    startNumber: 1,
    currentSeq: nextSeq,
    neverResetYearly: true,
    updatedAt: nowIso
  });
  return formatCtvRequestShortCode(pfx, nextSeq);
}

export function buildPilotClaimLockDocId(requestId) {
  return cleanOpsDocId(`claim_req__pilot__${cleanOpsDocId(requestId, 96)}`, 120);
}

export function buildPilotInquiryResponseDocId(requestId) {
  return cleanOpsDocId(`inq_resp__pilot__${cleanOpsDocId(requestId, 96)}`, 120);
}

export function buildConvertLockDocId(dataEnv, requestId) {
  const envKey = dataEnv === 'live' ? 'live' : 'pilot';
  return cleanOpsDocId(`conv_lock__${envKey}__${cleanOpsDocId(requestId, 90)}`, 120);
}

export function buildPilotReplyOverlayDocId(requestId) {
  return cleanOpsDocId(`req_reply__pilot__${cleanOpsDocId(requestId, 96)}`, 120);
}

export function resolveCtvRequestKind(rec = {}) {
  const raw = String(rec?.requestKind || rec?.intent || '').trim().toUpperCase();
  if (raw === 'ROOM_INQUIRY' || raw === 'INQUIRY' || raw === 'CHECK_ROOM') return 'ROOM_INQUIRY';
  return 'CONFIRM_BOOKING';
}

export function resolveCtvRequestType3(rec = {}, sourceCollection = '') {
  const rawType = String(rec?.requestType || rec?.type || '').trim().toLowerCase();
  if (rawType === 'urgent_support' || rawType === 'urgent') return 'urgent_support';
  if (rawType === 'feedback_support' || rawType === 'support_feedback') return 'feedback_support';
  if (rawType === 'booking_inquiry' || rawType === 'quote_booking' || rawType === 'booking_request' || rawType === 'room_inquiry') {
    return 'booking_inquiry';
  }
  const cat = String(rec?.category || rec?.requestCategory || '').trim().toLowerCase();
  const code = String(rec?.requestCode || rec?.requestId || rec?.id || '').trim().toUpperCase();
  const isSupport = sourceCollection === 'portal_support_requests'
    || rec?.requestKind === 'SUPPORT_FEEDBACK'
    || cat === 'support'
    || cat === 'support_feedback'
    || /^TT-/i.test(code)
    || /^(HT|BS)\d{4,}$/i.test(code);
  if (isSupport) {
    const prio = String(rec?.priority || rec?.urgency || '').trim().toLowerCase();
    const tid = String(rec?.typeId || rec?.topic || '').trim().toLowerCase();
    if (prio === 'urgent' || prio === 'high' || /(?:urgent|checkin|emergency|gap)/i.test(tid)) {
      return 'urgent_support';
    }
    return 'feedback_support';
  }
  return 'booking_inquiry';
}

export function normalizeAvailabilityOutcome(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (key === 'available' || key === 'con_phong') {
    return { outcome: 'available', inquiryResult: 'CON_PHONG', label: 'Còn phòng', defaultStatus: 'Chờ khách chốt' };
  }
  if (key === 'sold_out' || key === 'het_phong') {
    return { outcome: 'sold_out', inquiryResult: 'HET_PHONG', label: 'Hết phòng', defaultStatus: 'Đã phản hồi' };
  }
  if (key === 'changed' || key === 'co_thay_doi') {
    return { outcome: 'changed', inquiryResult: 'CO_THAY_DOI', label: 'Có thay đổi', defaultStatus: 'Chờ khách chốt' };
  }
  if (key === 'custom') {
    return { outcome: 'custom', inquiryResult: '', label: 'Phản hồi', defaultStatus: '' };
  }
  return { outcome: '', inquiryResult: '', label: '', defaultStatus: '' };
}

export function computeRequestLifecycleAndOverdue(rec = {}, nowMs = Date.now()) {
  const isSupport = rec.requestKind === 'SUPPORT_FEEDBACK' || rec.category === CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK;
  const stRaw = String(rec.status || '').trim();
  const stUpper = stRaw.toUpperCase();
  const linkedCode = String(rec.linkedOrderCode || rec.linkedOpsOrderCode || '').trim();
  const claimedBy = normalizeEmail(rec.claimedBySalesEmail || rec.claimedByEmail || rec.linkedOpsBy || '');
  const assignedBy = normalizeEmail(rec.assignedSalesEmail || rec.assignedOwnerEmail || rec.salesEmail || '');
  const publicReplies = Array.isArray(rec.publicReplies) ? rec.publicReplies : [];
  const hasInquiryResult = Boolean(String(rec.inquiryResult || '').trim() || String(rec.inquiryRespondedAt || '').trim());
  const isDoneStatus = rec.markedDone === true
    || stRaw === 'Đã hủy'
    || stRaw === 'Hoàn thành'
    || stRaw === 'Đã xử lý'
    || stRaw === 'Đã kiểm phòng'
    || stUpper === 'DONE'
    || stUpper === 'RESOLVED'
    || stUpper === 'CLOSED'
    || stUpper === 'CANCELLED';

  const isDone = isSupport
    ? isDoneStatus
    : Boolean(isDoneStatus || linkedCode);

  const isInProgress = !isDone && Boolean(
    claimedBy
    || hasInquiryResult
    || publicReplies.length > 0
    || stRaw === 'Đang xử lý'
    || stUpper === 'IN_PROGRESS'
    || String(rec.lastRespondedAt || '').trim()
  );

  const lifecycleStatus = isDone ? 'done' : (isInProgress ? 'in_progress' : 'pending');
  const isPending = lifecycleStatus === 'pending';
  const isActionable = lifecycleStatus !== 'done';
  const isUnassigned = !assignedBy && !claimedBy;

  const createdAtMs = Date.parse(String(rec.createdAt || ''));
  const elapsedMs = Number.isFinite(createdAtMs) ? (nowMs - createdAtMs) : NaN;
  const isOverdue30m = Boolean(isPending && Number.isFinite(elapsedMs) && elapsedMs >= OVERDUE_CTV_REQUEST_MS);
  const overdueMinutes = isOverdue30m ? Math.floor(elapsedMs / 60_000) : 0;

  return {
    lifecycleStatus,
    isPending,
    isActionable,
    isUnassigned,
    isOverdue30m,
    overdueMinutes
  };
}

export function matchesUnifiedRequestSearch(item, rawSearch) {
  const q = String(rawSearch || '').trim();
  if (!q) return true;
  const parsedQ = parseUnifiedRequestCode(q);
  const itemCode = String(item.shortCode || item.requestCode || '').trim().toUpperCase();
  const itemId = String(item.requestId || '').trim().toUpperCase();
  const itemParsed = parseUnifiedRequestCode(itemCode || itemId);

  if (parsedQ.isYc && itemParsed.isYc && parsedQ.normalized === itemParsed.normalized) {
    return true;
  }
  if (parsedQ.isTt && itemParsed.isTt && parsedQ.normalized === itemParsed.normalized) {
    return true;
  }
  const haystack = [
    item.shortCode,
    item.requestCode,
    item.requestId,
    item.legacyRequestId,
    item.quoteCode,
    item.linkedOrderCode,
    item.linkedOpsOrderCode,
    item.hotelName,
    item.title,
    item.roomName,
    item.ctvName,
    item.ctvPhone,
    item.ctvZalo,
    item.ctvEmail,
    item.guestRepName,
    item.summary
  ].filter(Boolean).join(' ');
  const hayUpper = haystack.toUpperCase();
  if (hayUpper.includes(q.toUpperCase())) return true;
  for (const tok of parsedQ.searchTokens) {
    if (tok && hayUpper.includes(tok.toUpperCase())) return true;
  }
  return foldSearchText(haystack).includes(foldSearchText(q));
}

function isFounderOrAllRequestsViewer(actor) {
  if (!actor || typeof actor !== 'object') return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || canActorActAsFounder(actor)
  );
}

function isSupportVisibleToActor(doc, actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isFounderOrAllRequestsViewer(actor)) return true;
  if (actor.isManager || actor.isOperator || actor.canViewAllBranches) return true;
  const actorEmail = normalizeEmail(actor.email || '');
  const actorStaffId = normalizeCanonicalStaffId(actor.staffId || '');
  if (!actorEmail && !actorStaffId) return false;
  const assignedOwnerEmail = normalizeEmail(doc.assignedOwnerEmail || doc.assignedSalesEmail || '');
  const claimedByEmail = normalizeEmail(doc.claimedByEmail || doc.claimedBySalesEmail || '');
  const assignedStaffId = normalizeCanonicalStaffId(doc.assignedSalesStaffId || doc.ownerStaffId || '');
  const claimedStaffId = normalizeCanonicalStaffId(doc.claimedBySalesStaffId || '');
  if (claimedByEmail || claimedStaffId) {
    if (claimedStaffId && actorStaffId) return claimedStaffId === actorStaffId;
    return Boolean(claimedByEmail && actorEmail && claimedByEmail === actorEmail);
  }
  return Boolean(
    (assignedStaffId && actorStaffId && assignedStaffId === actorStaffId)
    || (assignedOwnerEmail && actorEmail && assignedOwnerEmail === actorEmail)
  );
}

async function resolveRequestIdByCodeIfNeeded(env, saToken, dataEnv, rawId, fetcher) {
  const cleanId = cleanOpsDocId(rawId || '', 128);
  if (!cleanId) return '';
  const isShort = CTV_REQUEST_SHORT_CODE_RE.test(cleanId.toUpperCase());
  if (!isYcRequestCode(cleanId) && !isShort) return cleanId;
  const primaryCol = dataEnv === 'pilot' ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS : 'portal_orders';
  const direct = await fsGetDoc(env, saToken, primaryCol, cleanId, fetcher).catch(() => null);
  if (direct?.data) return cleanId;
  if (dataEnv === 'pilot') {
    const liveDirect = await fsGetDoc(env, saToken, 'portal_orders', cleanId, fetcher).catch(() => null);
    if (liveDirect?.data) return cleanId;
  }
  const [listedPrimary, listedSupport] = await Promise.all([
    fsListCollection(env, saToken, primaryCol, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    isShort
      ? fsListCollection(env, saToken, 'portal_support_requests', { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }))
      : Promise.resolve({ docs: [] })
  ]);
  const targetUpper = cleanId.toUpperCase();
  const targetNorm = parseUnifiedRequestCode(cleanId).normalized;
  for (const d of [...(listedPrimary?.docs || []), ...(listedSupport?.docs || [])]) {
    const sc = String(d?.data?.shortCode || '').trim().toUpperCase();
    const rc = String(d?.data?.requestCode || '').trim().toUpperCase();
    if (isShort && (sc === targetUpper || rc === targetUpper)) {
      return cleanOpsDocId(d.id, 128);
    }
    const code = parseUnifiedRequestCode(d?.data?.requestCode || d?.id || '').normalized;
    if (code === targetNorm) return cleanOpsDocId(d.id, 128);
  }
  return cleanId;
}

export async function resolveCtvRequestDocInTx(tx, env, dataEnv, requestId) {
  const cleanId = cleanOpsDocId(requestId || '', 128);
  if (!cleanId) return { exists: false, sourceCollection: '', docData: null };
  if (dataEnv === 'pilot') {
    const pilotName = fsDocName(env, OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, cleanId);
    const liveName = fsDocName(env, 'portal_orders', cleanId);
    const snapMap = await tx.batchGet([pilotName, liveName]);
    const pilotSnap = snapMap.get(pilotName);
    if (pilotSnap?.exists && pilotSnap.data) {
      return { exists: true, sourceCollection: OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, docData: pilotSnap.data };
    }
    const liveSnap = snapMap.get(liveName);
    if (liveSnap?.exists && liveSnap.data) {
      if (String(liveSnap.data.dataEnv || '').trim().toLowerCase() === 'live') {
        return { exists: false, sourceCollection: '', docData: null };
      }
      return { exists: true, sourceCollection: 'portal_orders', docData: liveSnap.data };
    }
    return { exists: false, sourceCollection: '', docData: null };
  }
  const liveName = fsDocName(env, 'portal_orders', cleanId);
  const snapMap = await tx.batchGet([liveName]);
  const liveSnap = snapMap.get(liveName);
  if (!liveSnap?.exists || !liveSnap.data) {
    return { exists: false, sourceCollection: '', docData: null };
  }
  const d = liveSnap.data;
  if (d.dataEnv === 'pilot' || d.isPilotTest === true) {
    return { exists: false, sourceCollection: '', docData: null };
  }
  return { exists: true, sourceCollection: 'portal_orders', docData: d };
}

export async function resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId) {
  const primary = await resolveCtvRequestDocInTx(tx, env, dataEnv, requestId);
  if (primary.exists) return primary;
  const cleanId = cleanOpsDocId(requestId || '', 128);
  if (!cleanId) return { exists: false, sourceCollection: '', docData: null };
  const supName = fsDocName(env, 'portal_support_requests', cleanId);
  const supMap = await tx.batchGet([supName]);
  const supSnap = supMap.get(supName);
  if (!supSnap?.exists || !supSnap.data) {
    return { exists: false, sourceCollection: '', docData: null };
  }
  const d = supSnap.data;
  if (!isSupportRequestInEnv(d, dataEnv)) {
    return { exists: false, sourceCollection: '', docData: null };
  }
  return { exists: true, sourceCollection: 'portal_support_requests', docData: d };
}

function resolveCtvItemServiceType(src = {}, ctvReq = {}) {
  const raw = String(
    src?.serviceType
    || ctvReq?.serviceType
    || ctvReq?.itemServiceType
    || ctvReq?.productType
    || ''
  ).trim().toLowerCase();
  if (raw) {
    if (['ticket', 've', 'vé', 've_vui_choi', 'amusement_ticket', 'cable_car', 'cap_treo', 'attraction'].includes(raw)) {
      return 'ticket';
    }
    if (['tour', 'landtour', 'land_tour'].includes(raw)) return 'tour';
    if (['car', 'xe', 'transfer', 'shuttle'].includes(raw)) return 'car';
    if (['flight', 've_may_bay', 'air'].includes(raw)) return 'flight';
    if (['combo'].includes(raw)) return 'combo';
    if (['hotel', 'khach_san', 'resort', 'villa', 'homestay'].includes(raw)) return 'hotel';
    return raw;
  }
  const hasExplicitTicketFields = Boolean(
    src?.ticketQty !== undefined
    || ctvReq?.ticketQty !== undefined
    || (Array.isArray(ctvReq?.tickets) && ctvReq.tickets.length > 0)
    || (Array.isArray(ctvReq?.ticketItems) && ctvReq.ticketItems.length > 0)
    || String(ctvReq?.ticketName || src?.ticketName || '').trim()
  );
  if (hasExplicitTicketFields) return 'ticket';
  return 'hotel';
}

function resolveCtvTicketQty(src = {}, ctvReq = {}) {
  const raw = src?.ticketQty
    ?? src?.quantity
    ?? src?.qty
    ?? ctvReq?.ticketQty
    ?? ctvReq?.quantity
    ?? ctvReq?.qty;
  if (raw !== undefined && raw !== null && String(raw).trim() !== '' && Number.isFinite(Number(raw))) {
    return Math.max(1, Math.floor(Number(raw)));
  }
  const paxSum = (Number(src?.adults ?? ctvReq?.adults ?? 0) || 0) + (Number(src?.children ?? ctvReq?.children ?? 0) || 0);
  return Math.max(1, Math.floor(paxSum || 1));
}

function defaultNormalizeItemInput(raw = {}, { orderCode = '', itemId = '', nowIso = new Date().toISOString() } = {}) {
  const serviceType = resolveCtvItemServiceType(raw, {});
  const isHotel = serviceType === 'hotel';
  const checkIn = normalizeIsoDate(raw.checkIn || raw.fromDate || raw.serviceDate || '');
  const checkOut = normalizeIsoDate(raw.checkOut || raw.toDate || '');
  const nights = isHotel ? Math.max(1, Number(raw.nights) || diffIsoNights(checkIn, checkOut) || 1) : Math.max(1, Number(raw.nights) || 1);
  const roomsCount = isHotel ? Math.max(1, Math.floor(Number(raw.roomsCount ?? raw.rooms ?? 1) || 1)) : 0;
  const ticketQty = !isHotel ? resolveCtvTicketQty(raw, {}) : 0;
  const roomLines = isHotel
    ? (Array.isArray(raw.roomLines) && raw.roomLines.length > 0
      ? raw.roomLines
      : [{
          roomName: sanitizeOpsText(raw.roomName || raw.roomSummary || 'Theo yêu cầu', 120),
          qty: roomsCount,
          nights,
          bedType: raw.bedType || DEFAULT_ROOM_BED_TYPE,
          unitNet: raw.unitNet ?? null
        }])
    : (Array.isArray(raw.roomLines) ? raw.roomLines : []);
  const defaultSummary = serviceType === 'ticket' ? `${ticketQty} vé` : '';
  return {
    ...raw,
    orderCode,
    itemId,
    serviceType,
    supplierCode: cleanOpsDocId(raw.supplierCode || '', 40).toUpperCase(),
    supplierName: sanitizeOpsText(raw.supplierName || raw.ticketName || raw.hotelName || raw.title || (serviceType === 'ticket' ? 'Vé vui chơi' : 'Khách sạn'), 160),
    title: sanitizeOpsText(raw.title || raw.ticketName || raw.hotelName || raw.supplierName || 'Dịch vụ', 160),
    checkIn,
    checkOut,
    serviceDate: normalizeIsoDate(raw.serviceDate || checkIn || ''),
    nights,
    roomsCount,
    ...(isHotel ? {} : {
      ticketQty,
      quantity: ticketQty,
      qty: ticketQty,
      roomSummary: sanitizeOpsText(raw.roomSummary || defaultSummary, 160)
    }),
    adults: Math.max(0, Number(raw.adults ?? (isHotel ? 2 : 0)) || 0),
    children: Math.max(0, Number(raw.children ?? 0) || 0),
    roomLines,
    surcharges: Array.isArray(raw.surcharges) ? raw.surcharges : [],
    itemStatus: String(raw.itemStatus || OPS_ITEM_STATUSES.WAITING_SUPPLIER),
    createdAt: raw.createdAt || nowIso,
    updatedAt: nowIso
  };
}

function defaultBuildOrderWithSummary(baseOrder = {}, items = []) {
  const fin = computeOrderNetAndProfit(baseOrder, items);
  const status = baseOrder.status || deriveOrderStatusFromItems(fin.computedItems || items);
  const first = (fin.computedItems || items)[0] || {};
  return {
    order: {
      ...baseOrder,
      status,
      itemIds: (fin.computedItems || items).map((it) => it.itemId).filter(Boolean),
      itemCount: (fin.computedItems || items).length,
      serviceType: String(first.serviceType || baseOrder.serviceType || '').trim().toLowerCase(),
      roomSummary: sanitizeOpsText(first.roomSummary || baseOrder.roomSummary || '', 200),
      ...(first.ticketQty !== undefined ? { ticketQty: Math.max(0, Math.floor(Number(first.ticketQty) || 0)) } : {}),
      ...(first.quantity !== undefined ? { quantity: Math.max(0, Math.floor(Number(first.quantity) || 0)) } : {}),
      primaryServiceName: sanitizeOpsText(baseOrder.primaryServiceName || first.supplierName || first.title || '', 120),
      primarySupplierCode: cleanOpsDocId(baseOrder.primarySupplierCode || first.supplierCode || '', 40).toUpperCase(),
      totalReceivable: fin.totalReceivable,
      actualReceived: fin.actualReceived,
      remainingReceivable: fin.remainingReceivable,
      totalNet: fin.totalNet,
      totalPayable: fin.totalPayable,
      netMissingCount: fin.netMissingCount,
      hasCompleteNet: fin.hasCompleteNet,
      orderProfit: fin.orderProfit,
      totalRooms: fin.totalRooms,
      totalRoomNights: fin.totalRoomNights
    },
    items: fin.computedItems || items
  };
}

async function defaultLoadOrderItemsFromSnap(env, saToken, orderObj, fetcher, tx) {
  const ids = Array.isArray(orderObj?.itemIds) ? orderObj.itemIds.filter(Boolean) : [];
  if (!ids.length) return [];
  const docNames = ids.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
  const map = tx ? await tx.batchGet(docNames) : await fsBatchGetDocs(env, saToken, docNames, null, fetcher);
  const out = [];
  for (let i = 0; i < ids.length; i += 1) {
    const snap = map.get(docNames[i]);
    if (snap?.exists && snap.data) out.push({ itemId: ids[i], ...snap.data });
  }
  return out;
}

async function defaultResolveOrderLoyaltySnapshotInTx(tx, env, {
  dataEnv = 'live',
  ctvUid = '',
  sourceChannel = '',
  sourceCtvRequestId = '',
  bookingDate = '',
  createdAt = '',
  nowMs = Date.now()
} = {}) {
  const explicitChannel = String(sourceChannel || '').trim().toLowerCase();
  const effectiveChannel = explicitChannel || (sourceCtvRequestId ? 'web' : 'outside_web');
  try {
    const envTag = dataEnv === 'pilot' ? 'pilot' : 'live';
    const cleanUid = cleanOpsDocId(ctvUid || '', 128);
    const opsCfgName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, 'loyalty_config');
    const portalCfgName = fsDocName(env, 'portal_loyalty_config', 'default');
    const rewardDocId = (cleanUid && !cleanUid.startsWith('ctv_code_'))
      ? buildPilotIsolatedDocId(cleanUid, envTag)
      : '';
    const rewardDocName = rewardDocId ? fsDocName(env, 'portal_ctv_rewards', rewardDocId) : '';
    const readNames = [opsCfgName, portalCfgName];
    if (rewardDocName) readNames.push(rewardDocName);
    const snapMap = await tx.batchGet(readNames);

    const portalCfg = snapMap.get(portalCfgName)?.data || {};
    const opsCfg = snapMap.get(opsCfgName)?.data || {};
    const loyaltyCfg = { ...portalCfg, ...opsCfg };
    const effectiveSchedule = resolveEffectiveLoyaltyTiersByDate(loyaltyCfg, nowMs);
    const tiers = Array.isArray(effectiveSchedule?.activeTiers) && effectiveSchedule.activeTiers.length
      ? effectiveSchedule.activeTiers
      : DEFAULT_TIERS;
    const rewardData = rewardDocName ? (snapMap.get(rewardDocName)?.data || {}) : {};
    const recognizedFloor = String(rewardData.recognizedMinTierKey || rewardData.tierKey || '').trim().toUpperCase();
    const tier = resolveTierForPointsV6813(Number(rewardData.tierPoints) || 0, tiers, { recognizedMinTierKey: recognizedFloor });
    const rateInfo = resolveCtvPointRateForOrder({
      order: {
        sourceChannel: effectiveChannel,
        sourceCtvRequestId,
        bookingDate: bookingDate || effectiveSchedule?.todayVnIso || createdAt,
        createdAt,
        loyaltyTierSnapshot: tier.key
      },
      config: loyaltyCfg,
      sourceChannel: effectiveChannel,
      nowMs
    });
    return {
      sourceChannel: rateInfo.sourceChannel,
      loyaltyTierSnapshot: tier.key,
      loyaltyTierScheduleSnapshot: effectiveSchedule?.activeSchedule || 'POLICY_2027',
      loyaltyTierPointsPerRoomNightSnapshot: rateInfo.tierRatePerNight,
      loyaltyPointsPerRoomNightSnapshot: rateInfo.usableRatePerNight,
      loyaltyPolicyVersion: rateInfo.policyVersion
    };
  } catch {
    return {
      sourceChannel: effectiveChannel,
      loyaltyTierSnapshot: 'SILVER',
      loyaltyTierScheduleSnapshot: 'FALLBACK_SAFE',
      loyaltyTierPointsPerRoomNightSnapshot: 1,
      loyaltyPointsPerRoomNightSnapshot: effectiveChannel === 'outside_web' ? 1 : 5,
      loyaltyPolicyVersion: 'fallback'
    };
  }
}

export function buildDefaultItemsFromCtvRequest(ctvReq = {}, bodyOrDraft = {}) {
  const src = bodyOrDraft && typeof bodyOrDraft === 'object' ? bodyOrDraft : {};
  if (Array.isArray(src.items) && src.items.length > 0) return src.items;
  if (src.item && typeof src.item === 'object') return [src.item];
  if (Array.isArray(ctvReq.items) && ctvReq.items.length > 0) return ctvReq.items;

  const rawTicketsList = Array.isArray(ctvReq.tickets) && ctvReq.tickets.length > 0
    ? ctvReq.tickets
    : (Array.isArray(ctvReq.ticketItems) && ctvReq.ticketItems.length > 0 ? ctvReq.ticketItems : null);
  if (rawTicketsList) {
    return rawTicketsList.map((t) => {
      const qty = resolveCtvTicketQty(t, ctvReq);
      const serviceDate = normalizeIsoDate(t?.serviceDate || t?.useDate || t?.checkIn || ctvReq.serviceDate || ctvReq.checkIn || ctvReq.fromDate || '');
      return {
        serviceType: 'ticket',
        supplierCode: t?.supplierCode || ctvReq.supplierCode || '',
        facilityId: t?.facilityId || t?.ticketId || ctvReq.facilityId || '',
        supplierName: t?.supplierName || t?.parkName || t?.ticketName || ctvReq.supplierName || ctvReq.ticketName || 'Vé vui chơi',
        title: t?.title || t?.ticketName || t?.productTitle || ctvReq.ticketName || ctvReq.productTitle || 'Vé vui chơi',
        checkIn: serviceDate,
        checkOut: '',
        serviceDate,
        nights: 1,
        roomsCount: 0,
        ticketQty: qty,
        quantity: qty,
        qty,
        unitLabel: 'vé',
        roomSummary: sanitizeOpsText(t?.roomSummary || `${qty} vé`, 160),
        adults: Number(t?.adults ?? ctvReq.adults ?? 0) || 0,
        children: Number(t?.children ?? ctvReq.children ?? 0) || 0,
        roomLines: [],
        sellingAmount: Math.max(0, Math.round(Number(t?.sellingAmount ?? t?.totalVnd ?? t?.amount ?? 0) || 0)),
        supplierNote: t?.supplierNote || ctvReq.summary || ctvReq.note || ''
      };
    });
  }

  if (Array.isArray(ctvReq.hotels) && ctvReq.hotels.length > 0) {
    return ctvReq.hotels.map((h) => {
      const itemSvcType = resolveCtvItemServiceType(h, ctvReq);
      const checkIn = normalizeIsoDate(h?.checkIn || h?.fromDate || ctvReq.checkIn || ctvReq.fromDate || '');
      const checkOut = normalizeIsoDate(h?.checkOut || h?.toDate || ctvReq.checkOut || ctvReq.toDate || '');
      if (itemSvcType !== 'hotel') {
        const qty = resolveCtvTicketQty(h, ctvReq);
        const serviceDate = normalizeIsoDate(h?.serviceDate || checkIn || '');
        return {
          serviceType: itemSvcType,
          supplierCode: h?.supplierCode || '',
          facilityId: h?.facilityId || h?.hotelId || '',
          supplierName: h?.supplierName || h?.ticketName || h?.hotelName || (itemSvcType === 'ticket' ? 'Vé vui chơi' : 'Dịch vụ'),
          title: h?.title || h?.ticketName || h?.hotelName || 'Dịch vụ từ yêu cầu CTV',
          checkIn: serviceDate,
          checkOut: '',
          serviceDate,
          nights: 1,
          roomsCount: 0,
          ticketQty: qty,
          quantity: qty,
          qty,
          unitLabel: itemSvcType === 'ticket' ? 'vé' : '',
          roomSummary: sanitizeOpsText(h?.roomSummary || (itemSvcType === 'ticket' ? `${qty} vé` : ''), 160),
          adults: Number(h?.adults ?? ctvReq.adults ?? 0) || 0,
          children: Number(h?.children ?? ctvReq.children ?? 0) || 0,
          roomLines: [],
          supplierNote: h?.supplierNote || ctvReq.summary || ctvReq.note || ''
        };
      }
      const nights = Math.max(1, Number(h?.nights) || diffIsoNights(checkIn, checkOut) || 1);
      const rawRooms = Array.isArray(h?.roomLines) && h.roomLines.length > 0
        ? h.roomLines
        : [{
            roomName: sanitizeOpsText(h?.roomName || h?.roomSummary || 'Theo yêu cầu', 120),
            qty: Math.max(1, Number(h?.roomsCount || h?.rooms || 1) || 1),
            nights,
            bedType: DEFAULT_ROOM_BED_TYPE
          }];
      return {
        serviceType: 'hotel',
        supplierCode: h?.supplierCode || '',
        facilityId: h?.facilityId || h?.hotelId || '',
        supplierName: h?.supplierName || h?.hotelName || 'Khách sạn',
        title: h?.title || h?.hotelName || 'Dịch vụ từ yêu cầu CTV',
        checkIn,
        checkOut,
        nights,
        roomsCount: Math.max(1, Number(h?.roomsCount || h?.rooms || 1) || 1),
        adults: Number(h?.adults ?? ctvReq.adults ?? 2) || 2,
        children: Number(h?.children ?? ctvReq.children ?? 0) || 0,
        roomLines: rawRooms,
        supplierNote: h?.supplierNote || ctvReq.summary || ctvReq.note || ''
      };
    });
  }

  const resolvedServiceType = resolveCtvItemServiceType(src, ctvReq);
  const checkIn = normalizeIsoDate(src.checkIn || ctvReq.checkIn || ctvReq.fromDate || src.serviceDate || ctvReq.serviceDate || '');
  const checkOut = normalizeIsoDate(src.checkOut || ctvReq.checkOut || ctvReq.toDate || '');

  // Thẻ 33 (08.3): Respect ticket / non-hotel serviceType (e.g. 2 vé cáp treo Sa Pa 1.328.000đ -> roomsCount=0, qty=2, NEVER '1 phòng'!)
  if (resolvedServiceType !== 'hotel') {
    const ticketQty = resolveCtvTicketQty(src, ctvReq);
    const serviceDate = normalizeIsoDate(src.serviceDate || ctvReq.serviceDate || checkIn || '');
    const defaultLabel = resolvedServiceType === 'ticket' ? `${ticketQty} vé` : '';
    const sellingAmount = Math.max(
      0,
      Math.round(Number(src.sellingAmount ?? ctvReq.sellingAmount ?? ctvReq.baseCtvTotal ?? ctvReq.totalReceivable ?? 0) || 0)
    );
    return [{
      serviceType: resolvedServiceType,
      supplierCode: src.supplierCode || ctvReq.supplierCode || '',
      facilityId: src.facilityId || ctvReq.facilityId || ctvReq.ticketId || ctvReq.hotelId || '',
      supplierName: src.supplierName || ctvReq.supplierName || ctvReq.ticketName || ctvReq.productTitle || ctvReq.hotelName || (resolvedServiceType === 'ticket' ? 'Vé vui chơi' : 'Dịch vụ'),
      title: src.title || ctvReq.title || ctvReq.ticketName || ctvReq.productTitle || ctvReq.hotelName || 'Dịch vụ từ yêu cầu CTV',
      checkIn: serviceDate,
      checkOut: resolvedServiceType === 'ticket' ? '' : checkOut,
      serviceDate,
      nights: 1,
      roomsCount: 0,
      ticketQty,
      quantity: ticketQty,
      qty: ticketQty,
      unitLabel: resolvedServiceType === 'ticket' ? 'vé' : '',
      roomSummary: sanitizeOpsText(src.roomSummary || ctvReq.roomSummary || defaultLabel, 160),
      adults: Number(src.adults ?? ctvReq.adults ?? 0) || 0,
      children: Number(src.children ?? ctvReq.children ?? 0) || 0,
      roomLines: [],
      surcharges: src.surcharges,
      sellingAmount,
      netAmount: src.netAmount,
      unitNet: src.unitNet,
      bookingEmailOverride: src.bookingEmailOverride || '',
      supplierNote: src.supplierNote || ctvReq.summary || ctvReq.note || ''
    }];
  }

  const nights = Math.max(1, Number(src.nights || ctvReq.nights) || diffIsoNights(checkIn, checkOut) || 1);
  const roomsQty = Math.max(1, Number(src.roomsCount || ctvReq.roomsCount || ctvReq.rooms || 1) || 1);
  const roomLines = Array.isArray(src.roomLines) && src.roomLines.length > 0
    ? src.roomLines
    : (Array.isArray(ctvReq.roomLines) && ctvReq.roomLines.length > 0
      ? ctvReq.roomLines
      : [{
          roomName: sanitizeOpsText(src.roomName || ctvReq.roomName || ctvReq.roomSummary || 'Theo yêu cầu', 120),
          qty: roomsQty,
          nights,
          bedType: DEFAULT_ROOM_BED_TYPE
        }]);

  return [{
    serviceType: 'hotel',
    supplierCode: src.supplierCode || ctvReq.supplierCode || '',
    facilityId: src.facilityId || ctvReq.facilityId || ctvReq.hotelId || '',
    supplierName: src.supplierName || ctvReq.hotelName || 'Khách sạn',
    title: src.title || ctvReq.hotelName || 'Dịch vụ từ yêu cầu CTV',
    checkIn,
    checkOut,
    nights,
    roomsCount: roomsQty,
    adults: Number(src.adults ?? ctvReq.adults ?? 2) || 2,
    children: Number(src.children ?? ctvReq.children ?? 0) || 0,
    roomLines,
    surcharges: src.surcharges,
    netAmount: src.netAmount,
    unitNet: src.unitNet,
    bookingEmailOverride: src.bookingEmailOverride || '',
    supplierNote: src.supplierNote || ctvReq.summary || ctvReq.note || ''
  }];
}

/* ==================== 1. LIST CTV REQUESTS ==================== */
export async function handleListCtvRequests(env, saToken, actor, body, config, fetcher, corsHeaders, contextNowMs = Date.now()) {
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : contextNowMs;
  const isUnified = body?.unified === true;
  const rawStatusFilter = String(body?.statusFilter || body?.status || (isUnified ? 'actionable' : 'pending')).trim().toLowerCase();
  const statusFilter = rawStatusFilter === 'needs_action' ? 'actionable' : rawStatusFilter;
  const kindFilter = String(body?.requestKind || 'all').trim().toUpperCase();
  const rawCategory = String(body?.category || '').trim().toLowerCase();
  const searchQuery = String(body?.search ?? body?.q ?? body?.query ?? '').trim();
  const isYcBookingFilter = rawCategory === 'yc_booking' || rawCategory === 'yc' || rawCategory === 'booking' || rawCategory === 'gia';
  const isTtSupportFilter = rawCategory === 'tt' || rawCategory === 'tt_support' || rawCategory === 'support_feedback' || rawCategory === 'ht' || rawCategory === 'bs';
  const categoryFilter = isTtSupportFilter
    ? CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK
    : (rawCategory && rawCategory !== 'all' && !isYcBookingFilter
      ? normalizeCtvRequestCategory(rawCategory, '')
      : '');
  const includeSupport = Boolean(
    isUnified
    || body?.includeSupport === true
    || categoryFilter === CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK
    || rawCategory === 'all'
    || Boolean(searchQuery)
  );
  const limit = Math.min(500, Math.max(1, Math.floor(Number(body?.limit) || 200)));

  const primaryCollection = dataEnv === 'pilot'
    ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS
    : 'portal_orders';

  const [listedPrimary, listedSupport] = await Promise.all([
    fsListCollection(env, saToken, primaryCollection, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    includeSupport
      ? fsListCollection(env, saToken, 'portal_support_requests', { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }))
      : Promise.resolve({ docs: [] })
  ]);

  const rawDocs = (Array.isArray(listedPrimary?.docs) ? listedPrimary.docs : []).filter((doc) => {
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) return false;
    if (dataEnv === 'live') {
      return d.dataEnv !== 'pilot' && d.isPilotTest !== true;
    }
    return !d.dataEnv || d.dataEnv === 'pilot' || d.isPilotTest === true;
  });

  rawDocs.sort((a, b) => String(b?.data?.createdAt || '').localeCompare(String(a?.data?.createdAt || '')));

  const pilotOverlayMap = new Map();
  if (dataEnv === 'pilot' && rawDocs.length > 0) {
    const allIds = rawDocs.map((d) => cleanOpsDocId(d?.id || '', 128)).filter(Boolean);
    for (let i = 0; i < allIds.length; i += 30) {
      const chunkIds = allIds.slice(i, i + 30);
      const overlayDocNames = [];
      for (const rid of chunkIds) {
        overlayDocNames.push(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotClaimLockDocId(rid)));
        overlayDocNames.push(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotInquiryResponseDocId(rid)));
        overlayDocNames.push(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotReplyOverlayDocId(rid)));
      }
      const oMap = overlayDocNames.length
        ? await fsBatchGetDocs(env, saToken, overlayDocNames, null, fetcher).catch(() => new Map())
        : new Map();
      for (const rid of chunkIds) {
        const claimSnap = oMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotClaimLockDocId(rid)));
        const inqSnap = oMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotInquiryResponseDocId(rid)));
        const replySnap = oMap.get(fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, buildPilotReplyOverlayDocId(rid)));
        if (claimSnap?.exists || inqSnap?.exists || replySnap?.exists) {
          pilotOverlayMap.set(rid, {
            claim: claimSnap?.exists ? claimSnap.data : null,
            inquiry: inqSnap?.exists ? inqSnap.data : null,
            reply: replySnap?.exists ? replySnap.data : null
          });
        }
      }
    }
  }

  let pendingCount = 0;
  let inquiryPendingCount = 0;
  let bookingPendingCount = 0;
  let supportPendingCount = 0;
  let actionableCount = 0;
  let unassignedCount = 0;
  let overdue30mCount = 0;
  let ycCount = 0;
  let ttCount = 0;
  const typeCounts = { all: 0, booking_inquiry: 0, urgent_support: 0, feedback_support: 0 };
  const shortPrefixCounts = { GIA: 0, HT: 0, BS: 0 };
  const allVisible = [];

  for (const doc of rawDocs) {
    const requestId = cleanOpsDocId(doc?.id || '', 128);
    if (!requestId) continue;
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    const overlay = pilotOverlayMap.get(requestId) || null;
    const claimOv = overlay?.claim || null;
    const inqOv = overlay?.inquiry || null;
    const replyOv = overlay?.reply || null;

    const requestKind = resolveCtvRequestKind(d);
    const category = normalizeCtvRequestCategory(
      d.category || d.requestCategory || (requestKind === 'ROOM_INQUIRY' ? CTV_REQUEST_CATEGORIES.ROOM_INQUIRY : CTV_REQUEST_CATEGORIES.BOOKING_REQUEST)
    );
    const linkedOpsOrderCode = String(claimOv?.linkedOrderCode || claimOv?.linkedOpsOrderCode || d.linkedOrderCode || d.linkedOpsOrderCode || '').trim().toUpperCase();
    const claimedBySalesEmail = normalizeEmail(claimOv?.claimedBySalesEmail || d.claimedBySalesEmail || d.linkedOpsBy || '');
    const claimedBySalesName = sanitizeOpsText(claimOv?.claimedBySalesName || d.claimedBySalesName || '', 80);
    const claimedAt = String(claimOv?.claimedAt || d.claimedAt || d.linkedOpsOrderAt || '');
    const inquiryResult = String(inqOv?.inquiryResult || d.inquiryResult || '').trim().toUpperCase();
    const inquiryResultLabel = sanitizeOpsText(
      inqOv?.inquiryResultLabel || d.inquiryResultLabel || INQUIRY_RESULT_LABELS[inquiryResult] || '',
      60
    );
    const inquiryNote = sanitizeOpsText(inqOv?.inquiryNote || d.inquiryNote || '', 1000);
    const inquiryRespondedBy = normalizeEmail(inqOv?.inquiryRespondedBy || d.inquiryRespondedBy || '');
    const inquiryRespondedAt = String(inqOv?.inquiryRespondedAt || d.inquiryRespondedAt || '');
    const publicReplies = Array.isArray(replyOv?.publicReplies)
      ? replyOv.publicReplies
      : (Array.isArray(d.publicReplies) ? d.publicReplies : []);
    const internalNotes = Array.isArray(replyOv?.internalNotes)
      ? replyOv.internalNotes
      : (Array.isArray(d.internalNotes) ? d.internalNotes : []);
    const markedDone = Boolean(replyOv?.markedDone === true || d.markedDone === true);
    const status = sanitizeOpsText(
      replyOv?.status || claimOv?.status || inqOv?.status || d.status || (requestKind === 'ROOM_INQUIRY' ? 'Chờ kiểm phòng' : 'Mới nhận'),
      60
    );

    const assignedSalesEmail = normalizeEmail(claimOv?.assignedSalesEmail || d.assignedSalesEmail || d.salesEmail || '');
    const assignedSalesStaffId = normalizeCanonicalStaffId(
      claimOv?.assignedSalesStaffId || d.assignedSalesStaffId || d.ownerStaffId || ''
    );
    const claimedBySalesStaffId = normalizeCanonicalStaffId(
      claimOv?.claimedBySalesStaffId || d.claimedBySalesStaffId || ''
    );
    const visibilityDoc = {
      ...d,
      assignedSalesEmail,
      assignedSalesStaffId,
      claimedBySalesEmail,
      claimedBySalesStaffId,
      branchCode: d.branchCode || d.branch || ''
    };
    // M04.3 [4.4]: Founder ALWAYS sees all requests; Sales sees ONLY assigned/claimed requests
    if (!isFounderOrAllRequestsViewer(actor) && !isCtvRequestVisibleToSales(visibilityDoc, actor)) {
      continue;
    }

    const lifecycle = computeRequestLifecycleAndOverdue({
      requestKind,
      category,
      status,
      linkedOrderCode: linkedOpsOrderCode,
      linkedOpsOrderCode,
      claimedBySalesEmail,
      assignedSalesEmail,
      publicReplies,
      inquiryResult,
      inquiryRespondedAt,
      markedDone,
      lastRespondedAt: replyOv?.lastRespondedAt || d.lastRespondedAt || '',
      createdAt: d.createdAt || ''
    }, nowMs);

    if (lifecycle.isPending) {
      pendingCount += 1;
      if (requestKind === 'ROOM_INQUIRY') inquiryPendingCount += 1;
      else bookingPendingCount += 1;
    }
    if (lifecycle.isActionable) actionableCount += 1;
    if (lifecycle.isActionable && lifecycle.isUnassigned) unassignedCount += 1;
    if (lifecycle.isOverdue30m) overdue30mCount += 1;
    ycCount += 1;
    const requestType = resolveCtvRequestType3(d, primaryCollection);
    typeCounts.all += 1;
    typeCounts[requestType] = (typeCounts[requestType] || 0) + 1;

    const shortPrefix = resolveCtvRequestShortPrefix({ ...d, requestType, category, requestKind, sourceCollection: primaryCollection });
    shortPrefixCounts[shortPrefix] = (shortPrefixCounts[shortPrefix] || 0) + 1;
    const shortCode = sanitizeOpsText(d.shortCode || '', 24).toUpperCase();
    const requestCode = shortCode || sanitizeOpsText(d.requestCode || requestId, 40);
    const ctvPhone = normalizeVnPhone(d.ctvPhone || d.phone || '');
    const ctvZalo = sanitizeOpsText(d.ctvZalo || d.zalo || ctvPhone, 32);

    allVisible.push({
      requestId,
      legacyRequestId: sanitizeOpsText(d.legacyRequestId || requestId, 80),
      shortCode,
      shortPrefix,
      requestCode,
      codeKind: parseUnifiedRequestCode(requestCode).kind,
      category,
      requestCategory: category,
      requestType,
      priority: sanitizeOpsText(d.priority || 'normal', 24),
      requestKind,
      channel: sanitizeOpsText(d.channel || d.lastChannel || 'web', 24),
      dataEnv,
      status,
      lifecycleStatus: lifecycle.lifecycleStatus,
      isPending: lifecycle.isPending,
      isActionable: lifecycle.isActionable,
      isUnassigned: lifecycle.isUnassigned,
      isOverdue30m: lifecycle.isOverdue30m,
      overdueMinutes: lifecycle.overdueMinutes,
      quoteCode: cleanOpsDocId(d.quoteCode || d.sourceQuoteCode || '', 32).toUpperCase(),
      relatedOrderCode: cleanOpsDocId(d.relatedOrderCode || linkedOpsOrderCode || '', 40).toUpperCase(),
      hotelName: sanitizeOpsText(d.hotelName || d.ticketName || d.productTitle || '', 160),
      serviceType: resolveCtvItemServiceType({}, d),
      roomName: sanitizeOpsText(d.roomName || d.roomSummary || (resolveCtvItemServiceType({}, d) === 'ticket' ? `${resolveCtvTicketQty({}, d)} vé` : ''), 160),
      checkIn: normalizeIsoDate(d.checkIn || d.fromDate || d.serviceDate || ''),
      checkOut: normalizeIsoDate(d.checkOut || d.toDate || ''),
      roomsCount: resolveCtvItemServiceType({}, d) === 'hotel' ? Math.max(1, Number(d.roomsCount || d.rooms || 1) || 1) : 0,
      ...(resolveCtvItemServiceType({}, d) === 'ticket' ? { ticketQty: resolveCtvTicketQty({}, d), quantity: resolveCtvTicketQty({}, d) } : {}),
      adults: Math.max(0, Number(d.adults ?? 2) || 0),
      children: Math.max(0, Number(d.children ?? 0) || 0),
      guestRepName: sanitizeOpsText(d.guestRepName || d.guestName || d.customerName || '', 120),
      guestPhone: normalizeVnPhone(d.guestPhone || ''),
      ctvUid: cleanOpsDocId(d.ctvUid || '', 128),
      ctvName: sanitizeOpsText(d.ctvName || d.name || '', 120),
      ctvProfileCode: cleanOpsDocId(d.ctvProfileCode || '', 32).toUpperCase(),
      ctvEmail: normalizeEmail(d.ctvEmail || d.email || ''),
      ctvPhone,
      ctvZalo,
      assignedSalesEmail,
      assignedSalesName: sanitizeOpsText(claimOv?.assignedSalesName || d.assignedSalesName || '', 80),
      assignedSalesStaffId,
      sourceType: String(d.sourceType || (d.ctvUid ? 'CTV' : 'RETAIL')).toUpperCase() === 'RETAIL' ? 'RETAIL' : 'CTV',
      sourceLabel: String(d.sourceLabel || (String(d.sourceType || (d.ctvUid ? 'CTV' : 'RETAIL')).toUpperCase() === 'RETAIL' ? 'Khách lẻ' : 'CTV')),
      customerConfirmed: Boolean(replyOv?.customerConfirmed === true || d.customerConfirmed === true),
      customerConfirmedAt: String(replyOv?.customerConfirmedAt || d.customerConfirmedAt || ''),
      deliveryLog: replyOv?.lastDeliveryLog || d.lastDeliveryLog || d.deliveryLog || null,
      baseCtvTotal: Math.max(0, Math.round(Number(d.baseCtvTotal ?? d.totalReceivable ?? d.totalVnd ?? 0) || 0)),
      clientSellingTotal: Math.max(0, Math.round(Number(d.clientSellingTotal ?? d.quotedClientSellingTotal ?? 0) || 0)),
      summary: sanitizeOpsText(d.summary || d.note || d.notes || '', 600),
      linkedOrderCode: linkedOpsOrderCode,
      linkedOpsOrderCode,
      claimedByEmail: claimedBySalesEmail,
      claimedByName: claimedBySalesName,
      claimedBySalesEmail,
      claimedBySalesName,
      claimedBySalesStaffId,
      claimedAt,
      availabilityOutcome: sanitizeOpsText(replyOv?.availabilityOutcome || d.availabilityOutcome || '', 32),
      replyTemplateKey: sanitizeOpsText(replyOv?.replyTemplateKey || d.replyTemplateKey || '', 40),
      inquiryResult,
      inquiryResultLabel,
      inquiryNote,
      inquiryRespondedBy,
      inquiryRespondedAt,
      publicReplies,
      internalNotes,
      markedDone,
      createdAt: String(d.createdAt || ''),
      updatedAt: String(replyOv?.updatedAt || claimOv?.updatedAt || d.updatedAt || '')
    });
  }

  if (includeSupport) {
    const supportDocs = Array.isArray(listedSupport?.docs) ? listedSupport.docs : [];
    for (const sDoc of supportDocs) {
      const rid = cleanOpsDocId(sDoc?.id || '', 128);
      if (!rid) continue;
      const d = sDoc?.data && typeof sDoc.data === 'object' ? sDoc.data : {};
      if (d.isDeleted === true) continue;
      if (!isSupportRequestInEnv(d, dataEnv)) continue;
      const recEnv = normalizeSupportRequestEnv(d);

      // M04.3 [4.4]: NO auto-route to Product/IT; Founder sees all, Sales sees own assigned/claimed
      if (!isSupportVisibleToActor(d, actor)) continue;

      const assignedOwnerEmail = normalizeEmail(d.assignedOwnerEmail || d.assignedSalesEmail || '');
      const claimedByEmail = normalizeEmail(d.claimedByEmail || d.claimedBySalesEmail || '');
      const publicReplies = Array.isArray(d.publicReplies) ? d.publicReplies : [];
      const internalNotes = Array.isArray(d.internalNotes) ? d.internalNotes : [];
      const requestType = resolveCtvRequestType3(d, 'portal_support_requests');
      const shortPrefix = resolveCtvRequestShortPrefix({ ...d, requestType, sourceCollection: 'portal_support_requests' });
      const lifecycle = computeRequestLifecycleAndOverdue({
        requestKind: 'SUPPORT_FEEDBACK',
        category: CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK,
        status: d.status || 'NEW',
        claimedByEmail,
        assignedOwnerEmail,
        publicReplies,
        markedDone: d.markedDone === true,
        lastRespondedAt: d.lastRespondedAt || '',
        createdAt: d.createdAt || ''
      }, nowMs);

      if (lifecycle.isPending) {
        pendingCount += 1;
        supportPendingCount += 1;
      }
      if (lifecycle.isActionable) actionableCount += 1;
      if (lifecycle.isActionable && lifecycle.isUnassigned) unassignedCount += 1;
      if (lifecycle.isOverdue30m) overdue30mCount += 1;
      ttCount += 1;
      typeCounts.all += 1;
      typeCounts[requestType] = (typeCounts[requestType] || 0) + 1;
      shortPrefixCounts[shortPrefix] = (shortPrefixCounts[shortPrefix] || 0) + 1;

      const shortCode = sanitizeOpsText(d.shortCode || '', 24).toUpperCase();
      const requestCode = shortCode || sanitizeOpsText(d.requestCode || rid, 40);
      const ctvPhone = normalizeVnPhone(d.ctvPhone || d.phone || '');
      const ctvZalo = sanitizeOpsText(d.ctvZalo || d.zalo || ctvPhone, 32);

      allVisible.push({
        requestId: rid,
        legacyRequestId: sanitizeOpsText(d.legacyRequestId || rid, 80),
        shortCode,
        shortPrefix,
        requestCode,
        codeKind: parseUnifiedRequestCode(requestCode).kind,
        category: CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK,
        requestCategory: 'SUPPORT',
        requestType,
        priority: sanitizeOpsText(d.priority || (requestType === 'urgent_support' ? 'urgent' : 'normal'), 24),
        requestKind: 'SUPPORT_FEEDBACK',
        typeId: sanitizeOpsText(d.typeId || 'other_support', 40),
        channel: sanitizeOpsText(d.channel || 'web', 24),
        dataEnv: recEnv,
        status: sanitizeOpsText(d.status || 'NEW', 40),
        statusLabel: sanitizeOpsText(d.statusLabel || d.status || 'Mới nhận', 60),
        lifecycleStatus: lifecycle.lifecycleStatus,
        isPending: lifecycle.isPending,
        isActionable: lifecycle.isActionable,
        isUnassigned: lifecycle.isUnassigned,
        isOverdue30m: lifecycle.isOverdue30m,
        overdueMinutes: lifecycle.overdueMinutes,
        title: sanitizeOpsText(d.title || d.subject || '', 160),
        hotelName: sanitizeOpsText(d.hotelName || d.title || '', 160),
        relatedOrderCode: cleanOpsDocId(d.relatedOrderCode || d.orderCode || '', 40).toUpperCase(),
        ctvUid: cleanOpsDocId(d.ctvUid || '', 128),
        ctvName: sanitizeOpsText(d.ctvName || d.name || '', 120),
        ctvEmail: normalizeEmail(d.ctvEmail || d.email || ''),
        ctvPhone,
        ctvZalo,
        ownerTeam: sanitizeOpsText(d.ownerTeam || (assignedOwnerEmail ? 'sales' : 'founder'), 40),
        ownerLabel: sanitizeOpsText(d.ownerLabel || '', 80),
        assignedOwnerEmail,
        assignedSalesEmail: assignedOwnerEmail,
        assignedSalesName: sanitizeOpsText(d.assignedSalesName || d.ownerLabel || '', 80),
        sourceType: String(d.sourceType || (d.ctvUid ? 'CTV' : 'RETAIL')).toUpperCase() === 'RETAIL' ? 'RETAIL' : 'CTV',
        sourceLabel: String(d.sourceLabel || (String(d.sourceType || (d.ctvUid ? 'CTV' : 'RETAIL')).toUpperCase() === 'RETAIL' ? 'Khách lẻ' : 'CTV')),
        customerConfirmed: Boolean(d.customerConfirmed === true),
        customerConfirmedAt: String(d.customerConfirmedAt || ''),
        deliveryLog: d.lastDeliveryLog || d.deliveryLog || null,
        claimedByEmail,
        claimedBySalesEmail: claimedByEmail,
        claimedByName: sanitizeOpsText(d.claimedByName || d.claimedBySalesName || '', 80),
        claimedAt: String(d.claimedAt || ''),
        linkedOrderCode: '',
        linkedOpsOrderCode: '',
        slaMinutes: Number(d.slaMinutes || 0) || 0,
        slaDueAt: String(d.slaDueAt || ''),
        publicReplies,
        internalNotes,
        markedDone: lifecycle.lifecycleStatus === 'done',
        summary: sanitizeOpsText(d.summary || d.message || d.notes || '', 600),
        createdAt: String(d.createdAt || ''),
        updatedAt: String(d.updatedAt || '')
      });
    }
  }

  let filtered = allVisible;
  if (statusFilter === 'actionable') {
    filtered = filtered.filter((r) => r.isActionable);
  } else if (statusFilter === 'unassigned') {
    filtered = filtered.filter((r) => r.isUnassigned && r.isActionable);
  } else if (statusFilter === 'overdue_30m') {
    filtered = filtered.filter((r) => r.isOverdue30m);
  } else if (statusFilter === 'waiting_confirm') {
    filtered = filtered.filter((r) => /chờ khách chốt|chờ ctv/i.test(String(r.status || r.statusLabel || '')));
  } else if (statusFilter === 'claimed') {
    filtered = filtered.filter((r) => Boolean(r.claimedBySalesEmail) || r.lifecycleStatus === 'in_progress');
  } else if (statusFilter === 'pending') {
    filtered = filtered.filter((r) => r.lifecycleStatus === 'pending');
  } else if (statusFilter === 'in_progress') {
    filtered = filtered.filter((r) => r.lifecycleStatus === 'in_progress');
  } else if (statusFilter === 'done') {
    filtered = filtered.filter((r) => r.lifecycleStatus === 'done');
  }

  if (kindFilter === 'ROOM_INQUIRY' || kindFilter === 'CONFIRM_BOOKING' || kindFilter === 'SUPPORT_FEEDBACK') {
    filtered = filtered.filter((r) => r.requestKind === kindFilter);
  }
  const shortPrefixFilter = String(body?.shortPrefix || '').trim().toUpperCase();
  if (shortPrefixFilter === 'GIA' || shortPrefixFilter === 'HT' || shortPrefixFilter === 'BS') {
    filtered = filtered.filter((r) => r.shortPrefix === shortPrefixFilter);
  }
  const typeFilterRaw = String(body?.requestType || body?.typeFilter || '').trim().toLowerCase();
  if (typeFilterRaw === 'booking_inquiry' || typeFilterRaw === 'quote_booking') {
    filtered = filtered.filter((r) => r.requestType === 'booking_inquiry');
  } else if (typeFilterRaw === 'urgent_support') {
    filtered = filtered.filter((r) => r.requestType === 'urgent_support');
  } else if (typeFilterRaw === 'feedback_support') {
    filtered = filtered.filter((r) => r.requestType === 'feedback_support');
  }
  if (isYcBookingFilter) {
    filtered = filtered.filter((r) => r.requestKind !== 'SUPPORT_FEEDBACK');
  } else if (categoryFilter) {
    filtered = filtered.filter((r) => r.category === categoryFilter);
  }
  const assigneeFilter = String(body?.assignee || body?.assignedSalesEmail || '').trim().toLowerCase();
  if (assigneeFilter && assigneeFilter !== 'all') {
    if (assigneeFilter === 'unassigned') {
      filtered = filtered.filter((r) => r.isUnassigned);
    } else {
      filtered = filtered.filter((r) => (
        String(r.assignedSalesEmail || '').toLowerCase() === assigneeFilter
        || String(r.claimedBySalesEmail || '').toLowerCase() === assigneeFilter
        || String(r.assignedOwnerEmail || '').toLowerCase() === assigneeFilter
      ));
    }
  }
  if (searchQuery) {
    filtered = filtered.filter((r) => matchesUnifiedRequestSearch(r, searchQuery));
  }

  filtered.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || b.requestId.localeCompare(a.requestId));
  const sliced = filtered.slice(0, limit);

  return jsonResponse({
    ok: true,
    dataEnv,
    items: sliced,
    requests: sliced,
    total: filtered.length,
    pendingCount,
    inquiryPendingCount,
    bookingPendingCount,
    supportPendingCount,
    counts: {
      actionableCount,
      unassignedCount,
      overdue30mCount,
      ycCount,
      ttCount,
      totalCount: allVisible.length,
      ...shortPrefixCounts
    },
    typeCounts,
    shortPrefixCounts
  }, 200, corsHeaders);
}

/* ==================== 2. CLAIM CTV REQUEST ==================== */
export async function handleClaimCtvRequest(
  env,
  saToken,
  actor,
  body,
  config,
  fetcher,
  corsHeaders,
  nowMs = Date.now(),
  { isClaimAndReply = false, deps = {} } = {}
) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const rawRequestId = cleanOpsDocId(body?.requestId || body?.sourceCtvRequestId || body?.requestCode || '', 128);
  if (!rawRequestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED', message: 'Thiếu mã yêu cầu CTV (requestId).' }, 400, corsHeaders);
  }
  if (body?.forceWriteLive === true) {
    enforcePilotFirewall(dataEnv, 'write_live_portal_orders');
  }
  const requestId = await resolveRequestIdByCodeIfNeeded(env, saToken, dataEnv, rawRequestId, fetcher);
  const claimOnly = isClaimAndReply
    || body?.claimOnly === true
    || String(body?.mode || '').trim().toLowerCase() === 'claim_only';
  const rawInitialPublicReply = isClaimAndReply
    ? sanitizeOpsText(body?.publicReply ?? body?.replyText ?? '', 2000)
    : '';
  const initialReplyCheck = rawInitialPublicReply
    ? sanitizeCtvReplyTemplate(rawInitialPublicReply, body?.templateVars || {})
    : { ok: true, text: '', unresolvedTokens: [] };
  if (rawInitialPublicReply && !initialReplyCheck.ok) {
    return jsonResponse({
      ok: false,
      error: 'UNRESOLVED_TEMPLATE_PLACEHOLDERS',
      unresolvedTokens: initialReplyCheck.unresolvedTokens,
      message: `Nội dung phản hồi còn biến chưa thay: ${initialReplyCheck.unresolvedTokens.join(', ')}`
    }, 400, corsHeaders);
  }
  const initialPublicReply = initialReplyCheck.text;
  const initialInternalNote = isClaimAndReply
    ? sanitizeOpsText(body?.internalNote ?? '', 2000)
    : '';
  const initialOutcome = isClaimAndReply
    ? normalizeAvailabilityOutcome(body?.availabilityOutcome || '')
    : { outcome: '', inquiryResult: '', label: '', defaultStatus: '' };
  const initialMarkDone = isClaimAndReply && body?.markDone === true;

  const bookingDateStamp = stampImmutableBookingDate(nowMs);
  const bookingDate = bookingDateStamp.bookingDate;
  const nowIso = bookingDateStamp.bookedAt;
  const pilotLockDocId = buildPilotClaimLockDocId(requestId);
  const convertLockDocId = buildConvertLockDocId(dataEnv, requestId);

  const normalizeItemInputFn = deps.normalizeItemInput || defaultNormalizeItemInput;
  const buildOrderWithSummaryFn = deps.buildOrderWithSummary || defaultBuildOrderWithSummary;
  const resolveOrderLoyaltySnapshotFn = deps.resolveOrderLoyaltySnapshotInTx || defaultResolveOrderLoyaltySnapshotInTx;

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId);
    if (!resolvedReq.exists || !resolvedReq.docData) {
      throw Object.assign(new Error('CTV_REQUEST_NOT_FOUND'), { status: 404, code: 'CTV_REQUEST_NOT_FOUND' });
    }
    const ctvReq = resolvedReq.docData;
    const reqCodeDisplay = sanitizeOpsText(ctvReq.shortCode || ctvReq.requestCode || requestId, 40);
    const reqType3 = resolveCtvRequestType3(ctvReq, resolvedReq.sourceCollection);

    if (resolvedReq.sourceCollection === 'portal_support_requests') {
      const existingClaimer = normalizeEmail(
        ctvReq.claimedByEmail || ctvReq.claimedBySalesEmail || ctvReq.assignedSalesEmail || ''
      );
      const existingClaimerName = sanitizeOpsText(
        ctvReq.claimedByName || ctvReq.claimedBySalesName || ctvReq.assignedSalesName || existingClaimer || 'Sales khác',
        80
      );
      const existingClaimedAt = String(ctvReq.claimedAt || '').trim();
      if (existingClaimer && existingClaimer !== actor.email) {
        throw Object.assign(
          new Error(`Yêu cầu đã được ${existingClaimerName} tiếp nhận.`),
          {
            status: 409,
            code: 'ALREADY_CLAIMED_BY_SALES',
            extra: {
              claimedByName: existingClaimerName,
              claimedByEmail: existingClaimer,
              claimedBySalesEmail: existingClaimer,
              claimedAt: existingClaimedAt
            }
          }
        );
      }
      const publicReplies = Array.isArray(ctvReq.publicReplies) ? ctvReq.publicReplies.slice() : [];
      const internalNotes = Array.isArray(ctvReq.internalNotes) ? ctvReq.internalNotes.slice() : [];
      let newReplyId = '';
      if (initialPublicReply) {
        newReplyId = `pub_${publicReplies.length + 1}`;
        publicReplies.push({
          replyId: newReplyId,
          body: initialPublicReply,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          visibleToCtv: true,
          createdAt: nowIso
        });
      }
      if (initialInternalNote) {
        internalNotes.push({
          noteId: `int_${internalNotes.length + 1}`,
          body: initialInternalNote,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          internalOnly: true,
          visibleToCtv: false,
          createdAt: nowIso
        });
      }
      let nextStatus = String(ctvReq.status || 'NEW').toUpperCase() === 'NEW' ? 'IN_PROGRESS' : String(ctvReq.status || 'IN_PROGRESS');
      let nextStatusLabel = nextStatus === 'IN_PROGRESS' ? 'Đang xử lý' : String(ctvReq.statusLabel || 'Đang xử lý');
      if (initialMarkDone) {
        nextStatus = 'RESOLVED';
        nextStatusLabel = 'Đã xử lý';
      }
      const nextClaimedAt = ctvReq.claimedAt || nowIso;
      tx.set('portal_support_requests', requestId, {
        ...ctvReq,
        status: nextStatus,
        statusLabel: nextStatusLabel,
        markedDone: initialMarkDone || ctvReq.markedDone === true,
        claimedByEmail: actor.email,
        claimedBySalesEmail: actor.email,
        claimedBySalesStaffId: normalizeCanonicalStaffId(actor.staffId || ''),
        claimedByName: actor.name || actor.email,
        claimedBySalesName: actor.name || actor.email,
        claimedAt: nextClaimedAt,
        assignedOwnerEmail: actor.email,
        assignedSalesEmail: actor.email,
        assignedSalesStaffId: normalizeCanonicalStaffId(actor.staffId || '') || normalizeCanonicalStaffId(ctvReq.assignedSalesStaffId || ''),
        assignedSalesName: actor.name || actor.email,
        publicReplies,
        internalNotes,
        ...(initialPublicReply ? { latestReply: initialPublicReply, latestReplyAt: nowIso, lastRespondedAt: nowIso, lastRespondedBy: actor.email } : {}),
        updatedAt: nowIso
      });
      const ctvEmail = normalizeEmail(ctvReq.ctvEmail || ctvReq.email || '');
      const ctvUid = cleanOpsDocId(ctvReq.ctvUid || '', 128);
      let ctvNotif = null;
      if (ctvEmail || ctvUid) {
        ctvNotif = writeDeterministicNotificationInTx(tx, {
          dataEnv,
          eventId: initialPublicReply ? `${requestId}_${newReplyId}` : `${requestId}_claimed`,
          recipientKey: ctvEmail || ctvUid,
          eventType: initialPublicReply ? 'ctv_request_reply' : 'ctv_request_claimed',
          targetEmail: ctvEmail,
          targetRole: 'ctv',
          audience: 'ctv',
          internalOnly: false,
          requestId,
          title: initialPublicReply ? `Phản hồi yêu cầu ${reqCodeDisplay}` : `Đã tiếp nhận yêu cầu ${reqCodeDisplay}`,
          message: sanitizeOpsText(
            initialPublicReply
              ? `${actor.name || 'Sales Times Travel'}: ${initialPublicReply}`
              : `${actor.name || 'Sales Times Travel'} đã tiếp nhận xử lý yêu cầu ${reqCodeDisplay}.`,
            240
          ),
          linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
          actor,
          nowIso
        });
      }
      appendOpsAuditInTx(tx, {
        actor,
        action: isClaimAndReply ? 'claim_and_reply' : 'claim_ctv_request',
        entityType: 'support_ticket',
        entityId: requestId,
        dataEnv,
        detail: {
          requestId,
          requestCode: reqCodeDisplay,
          assignedSalesEmail: actor.email,
          claimOnly: true,
          publicReplySaved: Boolean(initialPublicReply),
          internalNoteSaved: Boolean(initialInternalNote)
        }
      });
      return {
        httpStatus: 200,
        dataEnv,
        pilotIsolated: dataEnv === 'pilot',
        requestId,
        requestCode: reqCodeDisplay,
        requestType: reqType3,
        status: nextStatus,
        statusLabel: nextStatusLabel,
        claimedByEmail: actor.email,
        claimedByName: actor.name || actor.email,
        claimedAt: nextClaimedAt,
        assignedSalesEmail: actor.email,
        assignedSalesName: actor.name || actor.email,
        publicReplies,
        internalNotes,
        ctvBellNotified: Boolean(ctvNotif?.notificationId),
        ctvNotificationId: ctvNotif?.notificationId || ''
      };
    }

    const pilotLockDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotLockDocId);
    const pilotReplyDocId = buildPilotReplyOverlayDocId(requestId);
    const pilotReplyDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId);
    const convertLockDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, convertLockDocId);
    const lockReadNames = [convertLockDocName];
    if (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders') {
      lockReadNames.push(pilotLockDocName, pilotReplyDocName);
    }
    const lockMap = await tx.batchGet(lockReadNames);
    const convertLockData = lockMap.get(convertLockDocName)?.exists ? lockMap.get(convertLockDocName).data : null;
    const pilotLockData = (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders')
      ? (lockMap.get(pilotLockDocName)?.data || null)
      : null;
    const pilotReplyData = (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders')
      ? (lockMap.get(pilotReplyDocName)?.data || null)
      : null;

    const existingOrderCode = String(
      convertLockData?.linkedOrderCode
      || convertLockData?.linkedOpsOrderCode
      || pilotLockData?.linkedOrderCode
      || pilotLockData?.linkedOpsOrderCode
      || ctvReq.linkedOrderCode
      || ctvReq.linkedOpsOrderCode
      || ''
    ).trim().toUpperCase();
    const existingClaimedBy = normalizeEmail(
      pilotLockData?.claimedBySalesEmail
      || pilotLockData?.claimedByEmail
      || ctvReq.claimedBySalesEmail
      || ctvReq.claimedByEmail
      || ctvReq.linkedOpsBy
      || ''
    );
    const existingAssignedBy = normalizeEmail(
      pilotLockData?.assignedSalesEmail
      || ctvReq.assignedSalesEmail
      || ''
    );
    const existingOwnerEmail = existingClaimedBy || (existingAssignedBy && existingAssignedBy !== actor.email ? existingAssignedBy : '');
    const existingOwnerName = sanitizeOpsText(
      pilotLockData?.claimedBySalesName
      || pilotLockData?.assignedSalesName
      || ctvReq.claimedBySalesName
      || ctvReq.claimedByName
      || ctvReq.assignedSalesName
      || existingOwnerEmail
      || 'Sales khác',
      80
    );
    const existingClaimedAt = String(
      pilotLockData?.claimedAt
      || ctvReq.claimedAt
      || ctvReq.linkedOpsOrderAt
      || ''
    ).trim();

    if (existingOrderCode || existingClaimedBy || (existingAssignedBy && existingAssignedBy !== actor.email)) {
      if (claimOnly && !existingOrderCode && existingClaimedBy === actor.email && !initialPublicReply && !initialInternalNote) {
        return {
          httpStatus: 200,
          idempotent: true,
          dataEnv,
          pilotIsolated: dataEnv === 'pilot',
          requestId,
          requestCode: reqCodeDisplay,
          requestType: reqType3,
          status: sanitizeOpsText(pilotLockData?.status || ctvReq.status || 'Đang xử lý', 60),
          claimedByEmail: actor.email,
          claimedByName: actor.name || actor.email,
          claimedAt: existingClaimedAt || nowIso,
          assignedSalesEmail: actor.email,
          assignedSalesName: actor.name || actor.email,
          ctvBellNotified: false
        };
      }
      if (!(claimOnly && !existingOrderCode && existingClaimedBy === actor.email)) {
        throw Object.assign(
          new Error(`Yêu cầu đã được ${existingOwnerName} tiếp nhận${existingOrderCode ? ` (${existingOrderCode})` : ''}.`),
          {
            status: 409,
            code: 'ALREADY_CLAIMED_BY_SALES',
            extra: {
              linkedOrderCode: existingOrderCode,
              linkedOpsOrderCode: existingOrderCode,
              claimedByName: existingOwnerName,
              claimedByEmail: existingOwnerEmail || existingClaimedBy,
              claimedBySalesEmail: existingOwnerEmail || existingClaimedBy,
              claimedAt: existingClaimedAt
            }
          }
        );
      }
    }

    if (claimOnly) {
      const publicReplies = Array.isArray(pilotReplyData?.publicReplies)
        ? pilotReplyData.publicReplies.slice()
        : (Array.isArray(ctvReq.publicReplies) ? ctvReq.publicReplies.slice() : []);
      const internalNotes = Array.isArray(pilotReplyData?.internalNotes)
        ? pilotReplyData.internalNotes.slice()
        : (Array.isArray(ctvReq.internalNotes) ? ctvReq.internalNotes.slice() : []);
      let newReplyId = '';
      if (initialPublicReply) {
        newReplyId = `pub_${publicReplies.length + 1}`;
        publicReplies.push({
          replyId: newReplyId,
          body: initialPublicReply,
          availabilityOutcome: initialOutcome.outcome || '',
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          visibleToCtv: true,
          createdAt: nowIso
        });
      }
      if (initialInternalNote) {
        internalNotes.push({
          noteId: `int_${internalNotes.length + 1}`,
          body: initialInternalNote,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          internalOnly: true,
          visibleToCtv: false,
          createdAt: nowIso
        });
      }
      const nextStatus = initialMarkDone
        ? 'Hoàn thành'
        : (body?.keepInProgress === true ? 'Đang xử lý' : (initialOutcome.defaultStatus || 'Đang xử lý'));
      const nextClaimedAt = ctvReq.claimedAt || nowIso;

      if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
        tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, {
          ...ctvReq,
          claimedByEmail: actor.email,
          claimedBySalesEmail: actor.email,
          claimedBySalesStaffId: normalizeCanonicalStaffId(actor.staffId || ''),
          claimedByName: actor.name || actor.email,
          claimedBySalesName: actor.name || actor.email,
          claimedAt: nextClaimedAt,
          claimedVia: isClaimAndReply ? 'claim_and_reply' : 'claim_only',
          assignedSalesEmail: actor.email,
          assignedSalesStaffId: normalizeCanonicalStaffId(actor.staffId || '') || normalizeCanonicalStaffId(ctvReq.assignedSalesStaffId || ''),
          assignedSalesName: actor.name || actor.email,
          assignmentStatus: 'ASSIGNED',
          status: nextStatus,
          markedDone: initialMarkDone || ctvReq.markedDone === true,
          publicReplies,
          internalNotes,
          ...(initialOutcome.outcome ? {
            availabilityOutcome: initialOutcome.outcome,
            ...(initialOutcome.inquiryResult ? {
              inquiryResult: initialOutcome.inquiryResult,
              inquiryResultLabel: initialOutcome.label,
              inquiryRespondedBy: actor.email,
              inquiryRespondedAt: nowIso
            } : {})
          } : {}),
          ...(initialPublicReply ? { latestReply: initialPublicReply, latestReplyAt: nowIso, lastRespondedAt: nowIso, lastRespondedBy: actor.email } : {}),
          updatedAt: nowIso
        });
      } else if (dataEnv === 'live') {
        const livePatch = {
          claimedByEmail: actor.email,
          claimedBySalesEmail: actor.email,
          claimedBySalesStaffId: normalizeCanonicalStaffId(actor.staffId || ''),
          claimedByName: actor.name || actor.email,
          claimedBySalesName: actor.name || actor.email,
          claimedAt: nextClaimedAt,
          claimedVia: isClaimAndReply ? 'claim_and_reply' : 'claim_only',
          assignedSalesEmail: actor.email,
          assignedSalesStaffId: normalizeCanonicalStaffId(actor.staffId || '') || normalizeCanonicalStaffId(ctvReq.assignedSalesStaffId || ''),
          assignedSalesName: actor.name || actor.email,
          assignmentStatus: 'ASSIGNED',
          status: nextStatus,
          updatedAt: nowIso
        };
        if (initialPublicReply || initialInternalNote || initialMarkDone) {
          livePatch.publicReplies = publicReplies;
          livePatch.internalNotes = internalNotes;
          livePatch.markedDone = initialMarkDone || ctvReq.markedDone === true;
          if (initialOutcome.outcome) livePatch.availabilityOutcome = initialOutcome.outcome;
          if (initialPublicReply) {
            livePatch.latestReply = initialPublicReply;
            livePatch.latestReplyAt = nowIso;
            livePatch.lastRespondedAt = nowIso;
            livePatch.lastRespondedBy = actor.email;
          }
        }
        tx.set('portal_orders', requestId, livePatch, { updateMask: Object.keys(livePatch) });
      } else {
        tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotLockDocId, {
          ...(pilotLockData || {}),
          lockId: pilotLockDocId,
          requestId,
          dataEnv: 'pilot',
          action: isClaimAndReply ? 'claim_and_reply' : 'claim_ctv_request',
          claimedVia: isClaimAndReply ? 'claim_and_reply' : 'claim_only',
          claimedByEmail: actor.email,
          claimedBySalesEmail: actor.email,
          claimedBySalesStaffId: normalizeCanonicalStaffId(actor.staffId || ''),
          claimedByName: actor.name || actor.email,
          claimedBySalesName: actor.name || actor.email,
          claimedAt: nextClaimedAt,
          assignedSalesEmail: actor.email,
          assignedSalesStaffId: normalizeCanonicalStaffId(actor.staffId || '') || normalizeCanonicalStaffId(ctvReq.assignedSalesStaffId || ''),
          assignedSalesName: actor.name || actor.email,
          status: nextStatus,
          createdAt: pilotLockData?.createdAt || nowIso,
          updatedAt: nowIso
        });
        if (initialPublicReply || initialInternalNote || initialMarkDone || initialOutcome.outcome) {
          tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId, {
            ...(pilotReplyData || {}),
            overlayId: pilotReplyDocId,
            requestId,
            dataEnv: 'pilot',
            action: isClaimAndReply ? 'claim_and_reply' : 'claim_ctv_request',
            status: nextStatus,
            markedDone: initialMarkDone || pilotReplyData?.markedDone === true,
            publicReplies,
            internalNotes,
            ...(initialOutcome.outcome ? {
              availabilityOutcome: initialOutcome.outcome,
              ...(initialOutcome.inquiryResult ? {
                inquiryResult: initialOutcome.inquiryResult,
                inquiryResultLabel: initialOutcome.label,
                inquiryRespondedBy: actor.email,
                inquiryRespondedAt: nowIso
              } : {})
            } : {}),
            ...(initialPublicReply ? {
              latestReply: initialPublicReply,
              latestReplyAt: nowIso,
              firstRespondedAt: pilotReplyData?.firstRespondedAt || ctvReq.firstRespondedAt || nowIso,
              lastRespondedAt: nowIso,
              lastRespondedBy: actor.email
            } : {}),
            createdAt: pilotReplyData?.createdAt || nowIso,
            updatedAt: nowIso
          });
        }
      }

      const ctvEmail = normalizeEmail(body?.ctvEmail || ctvReq.ctvEmail || '');
      const ctvUid = cleanOpsDocId(body?.ctvUid || ctvReq.ctvUid || '', 128);
      let ctvNotif = null;
      if (ctvEmail || ctvUid) {
        ctvNotif = writeDeterministicNotificationInTx(tx, {
          dataEnv,
          eventId: initialPublicReply ? `${requestId}_${newReplyId}` : `${requestId}_claimed`,
          recipientKey: ctvEmail || ctvUid,
          eventType: initialPublicReply ? 'ctv_request_reply' : 'ctv_request_claimed',
          targetEmail: ctvEmail,
          targetRole: 'ctv',
          audience: 'ctv',
          internalOnly: false,
          requestId,
          title: initialPublicReply ? `Phản hồi yêu cầu ${reqCodeDisplay}` : `Đã tiếp nhận yêu cầu ${reqCodeDisplay}`,
          message: sanitizeOpsText(
            initialPublicReply
              ? `${actor.name || 'Sales Times Travel'}: ${initialPublicReply}`
              : `${actor.name || 'Sales Times Travel'} đã tiếp nhận xử lý yêu cầu ${reqCodeDisplay}.`,
            240
          ),
          linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
          actor,
          nowIso
        });
      }

      appendOpsAuditInTx(tx, {
        actor,
        action: isClaimAndReply ? 'claim_and_reply' : 'claim_ctv_request',
        entityType: 'ctv_request',
        entityId: requestId,
        dataEnv,
        detail: {
          requestId,
          requestCode: reqCodeDisplay,
          claimOnly: true,
          assignedSalesEmail: actor.email,
          publicReplySaved: Boolean(initialPublicReply),
          internalNoteSaved: Boolean(initialInternalNote),
          ctvNotificationId: ctvNotif?.notificationId || ''
        }
      });

      return {
        httpStatus: 200,
        dataEnv,
        pilotIsolated: dataEnv === 'pilot',
        requestId,
        requestCode: reqCodeDisplay,
        requestType: reqType3,
        status: nextStatus,
        claimedByEmail: actor.email,
        claimedByName: actor.name || actor.email,
        claimedAt: nextClaimedAt,
        assignedSalesEmail: actor.email,
        assignedSalesName: actor.name || actor.email,
        publicReplies,
        internalNotes,
        ctvBellNotified: Boolean(ctvNotif?.notificationId),
        ctvNotificationId: ctvNotif?.notificationId || ''
      };
    }

    if (reqType3 === 'urgent_support' || reqType3 === 'feedback_support') {
      throw Object.assign(
        new Error('Yêu cầu Thông tin gấp hoặc Góp ý & hỗ trợ chỉ xử lý phản hồi và hoàn tất, tuyệt đối không sinh Booking.'),
        { status: 400, code: 'SUPPORT_REQUEST_NO_BOOKING', extra: { requestId, requestType: reqType3 } }
      );
    }

    const reqKind = resolveCtvRequestKind(ctvReq);
    if (reqKind === 'ROOM_INQUIRY' && body?.forceClaim !== true) {
      throw Object.assign(
        new Error('Yêu cầu hỏi phòng chỉ xử lý bằng phản hồi Còn phòng / Hết phòng / Có thay đổi, không tự sinh mã TIMESBK.'),
        { status: 400, code: 'INQUIRY_CANNOT_BE_CLAIMED_AS_ORDER' }
      );
    }

    const rawItemsInput = buildDefaultItemsFromCtvRequest(ctvReq, body);
    const supplierCodes = Array.from(new Set(
      rawItemsInput.map((it) => cleanOpsDocId(it?.supplierCode || '', 40).toUpperCase()).filter(Boolean)
    ));
    const sourceQuoteCode = cleanOpsDocId(body?.sourceQuoteCode || ctvReq.quoteCode || ctvReq.sourceQuoteCode || '', 32).toUpperCase();
    const quoteIdxDocId = sourceQuoteCode ? buildLookupIndexDocId('bg', sourceQuoteCode) : '';
    const extraReadNames = supplierCodes.map((sc) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, sc));
    const quoteIdxDocName = quoteIdxDocId ? fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, quoteIdxDocId) : '';
    if (quoteIdxDocName) extraReadNames.push(quoteIdxDocName);
    const extraMap = extraReadNames.length ? await tx.batchGet(extraReadNames) : new Map();

    const supplierLookup = new Map();
    for (const sc of supplierCodes) {
      const snap = extraMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, sc));
      if (snap?.exists && snap.data) supplierLookup.set(sc, snap.data);
    }

    const orderType = normalizeOrderType(body?.orderType, rawItemsInput);
    const orderCode = orderType === OPS_ORDER_TYPES.BOOKING
      ? await allocateBookingOrderCodeInTx(tx, env, dataEnv, nowMs)
      : await nextOpsCounterInTx(tx, env, dataEnv, prefixForOrderType(orderType));
    const canonicalLoyaltyKey = buildCanonicalLoyaltyKey(requestId, orderCode);

    const guestRepName = sanitizeOpsText(
      body?.guestRepName || ctvReq.guestRepName || ctvReq.customerName || 'Khách đại diện',
      120
    );
    const normalizedItems = rawItemsInput.map((raw, idx) => {
      const itemId = cleanOpsDocId(raw?.itemId || `${orderCode}_i${idx + 1}`, 96);
      return normalizeItemInputFn(raw, { orderCode, itemId, supplierLookup, nowIso });
    });

    const branch = sanitizeOpsText(body?.branch || actor.branch || 'Đà Nẵng', 40);
    const branchCode = formatCanonicalBranchCode(body?.branchCode || branch || actor.branchCode || '');
    const preservedCheckIn = normalizeIsoDate(body?.checkIn || ctvReq.checkIn || ctvReq.fromDate || normalizedItems[0]?.checkIn || '');
    const preservedCheckOut = normalizeIsoDate(body?.checkOut || ctvReq.checkOut || ctvReq.toDate || normalizedItems[0]?.checkOut || '');
    const totalReceivable = Math.max(0, Math.round(Number(body?.totalReceivable ?? ctvReq.baseCtvTotal ?? ctvReq.totalReceivable ?? 0) || 0));
    const claimCtvUid = cleanOpsDocId(body?.ctvUid || ctvReq.ctvUid || '', 128);
    const claimCtvId = cleanOpsDocId(body?.ctvId || ctvReq.ctvId || ctvReq.ctvProfileCode || claimCtvUid || '', 64);
    const claimOwnerStaffId = sanitizeOpsText(
      body?.ownerStaffId || ctvReq.ownerStaffId || ctvReq.assignedSalesStaffId || actor.staffId || '',
      16
    ).toUpperCase();
    const claimCreatedBy = normalizeEmail(body?.createdBy || ctvReq.createdBy || '') || actor.email;
    const claimCreatedByName = sanitizeOpsText(
      body?.createdByName || ctvReq.createdByName || (claimCreatedBy === actor.email ? actor.name : (ctvReq.ctvName || claimCreatedBy)),
      120
    );
    const claimLoyaltySnap = await resolveOrderLoyaltySnapshotFn(tx, env, {
      dataEnv,
      ctvUid: claimCtvUid,
      sourceChannel: body?.sourceChannel || ctvReq.sourceChannel || 'web',
      sourceCtvRequestId: requestId,
      bookingDate: bookingDate || bookingDateStamp.bookedDate,
      createdAt: nowIso,
      nowMs
    });

    const baseOrder = {
      orderCode,
      dataEnv,
      orderType,
      guestRepName,
      guestPhone: normalizeVnPhone(body?.guestPhone || ctvReq.guestPhone || ''),
      customerId: cleanOpsDocId(body?.customerId || '', 64),
      customerType: 'CTV',
      ctvId: claimCtvId,
      ctvUid: claimCtvUid,
      ctvName: sanitizeOpsText(body?.ctvName || ctvReq.ctvName || '', 120),
      ctvEmail: normalizeEmail(body?.ctvEmail || ctvReq.ctvEmail || ''),
      ctvPhone: normalizeVnPhone(body?.ctvPhone || ctvReq.ctvPhone || ''),
      salesEmail: actor.email,
      salesName: actor.name,
      salesStaffId: normalizeCanonicalStaffId(
        body?.salesStaffId || ctvReq.assignedSalesStaffId || ctvReq.ownerStaffId || actor.staffId || ''
      ) || sanitizeOpsText(actor.staffId || '', 16).toUpperCase(),
      ownerStaffId: claimOwnerStaffId,
      branch,
      branchCode,
      checkIn: preservedCheckIn,
      checkOut: preservedCheckOut,
      bookingDate,
      bookedDate: bookingDateStamp.bookedDate,
      bookedAt: bookingDateStamp.bookedAt,
      bookedDateTimeVn: bookingDateStamp.bookedDateTimeVn,
      totalReceivable,
      originalReceivableVnd: totalReceivable,
      actualReceived: 0,
      actualPaid: 0,
      internalNote: sanitizeOpsText(body?.internalNote || ctvReq.summary || '', 1200),
      accountingNote: normalizeAccountingNote(body?.accountingNote || ''),
      sourceCtvRequestId: requestId,
      sourceRequestCollection: resolvedReq.sourceCollection,
      canonicalLoyaltyKey,
      ...claimLoyaltySnap,
      loyaltySyncState: OPS_LOYALTY_STATES.NONE,
      loyaltyCycle: 1,
      isLocked: false,
      commissionStatus: 'pending',
      deleteRequested: false,
      isDeleted: false,
      cancelHistory: [],
      hasPendingCancelRequest: false,
      createdBy: claimCreatedBy,
      createdByName: claimCreatedByName,
      convertedBy: actor.email,
      convertedByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const { order: computedOrder, items: computedItems } = buildOrderWithSummaryFn(baseOrder, normalizedItems);
    for (const item of computedItems) {
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, item.itemId, item);
    }
    const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: true });

    const convertingLock = { lockedBy: actor.email, orderCode, lockedAt: nowIso };
    tx.set(OPS_COLLECTIONS.IDEMPOTENCY, convertLockDocId, {
      lockId: convertLockDocId,
      requestId,
      dataEnv,
      action: 'claim_ctv_request',
      convertedVia: 'claim_ctv_request',
      convertingLock,
      linkedOrderCode: orderCode,
      linkedOpsOrderCode: orderCode,
      claimedBySalesEmail: actor.email,
      createdAt: nowIso,
      updatedAt: nowIso
    });

    if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, {
        ...ctvReq,
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        linkedOpsOrderAt: nowIso,
        linkedOpsBy: actor.email,
        convertingLock,
        claimedVia: 'claim_ctv_request',
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: nowIso,
        assignedSalesEmail: actor.email,
        assignedSalesName: actor.name,
        status: 'Đã tạo booking',
        updatedAt: nowIso
      });
    } else if (dataEnv === 'pilot') {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotLockDocId, {
        lockId: pilotLockDocId,
        requestId,
        dataEnv: 'pilot',
        action: 'claim_ctv_request',
        claimedVia: 'claim_ctv_request',
        convertingLock,
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: nowIso,
        status: 'Đã tạo booking',
        createdAt: nowIso,
        updatedAt: nowIso
      });
    } else if (dataEnv === 'live') {
      const liveClaimPatch = {
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        linkedOpsOrderAt: nowIso,
        linkedOpsBy: actor.email,
        convertingLock,
        claimedVia: 'claim_ctv_request',
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: nowIso,
        assignedSalesEmail: actor.email,
        assignedSalesName: actor.name,
        status: 'Đã tạo booking',
        updatedAt: nowIso
      };
      tx.set('portal_orders', requestId, liveClaimPatch, { updateMask: Object.keys(liveClaimPatch) });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'claim_ctv_request',
      entityType: 'order',
      entityId: orderCode,
      dataEnv,
      detail: { requestId, orderCode, sourceCollection: resolvedReq.sourceCollection }
    });

    return {
      httpStatus: 201,
      dataEnv,
      pilotIsolated: dataEnv === 'pilot',
      requestId,
      requestCode: reqCodeDisplay,
      orderCode,
      linkedOrderCode: orderCode,
      order: stripActualPaidForActor(finalOrder, actor),
      items: computedItems
    };
  }, { fetcher });

  const { httpStatus, ...payload } = txOut;
  return jsonResponse({ ok: true, ...payload }, httpStatus || 201, corsHeaders);
}

/* ==================== 3. RESPOND CTV REQUEST ==================== */
export async function handleRespondCtvRequest(
  env,
  saToken,
  actor,
  body,
  config,
  fetcher,
  corsHeaders,
  contextNowMs = Date.now(),
  { internalOnlyMode = false, waitUntil = null } = {}
) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const rawRequestId = cleanOpsDocId(body?.requestId || body?.requestCode || body?.sourceCtvRequestId || '', 128);
  if (!rawRequestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED', message: 'Thiếu mã yêu cầu (requestId).' }, 400, corsHeaders);
  }
  const rawPublicReply = internalOnlyMode
    ? ''
    : sanitizeOpsText(body?.publicReply ?? body?.replyText ?? '', 2000);
  const replyCheck = rawPublicReply
    ? sanitizeCtvReplyTemplate(rawPublicReply, body?.templateVars || {})
    : { ok: true, text: '', unresolvedTokens: [] };
  if (rawPublicReply && !replyCheck.ok) {
    return jsonResponse({
      ok: false,
      error: 'UNRESOLVED_TEMPLATE_PLACEHOLDERS',
      unresolvedTokens: replyCheck.unresolvedTokens,
      message: `Nội dung phản hồi còn biến chưa thay: ${replyCheck.unresolvedTokens.join(', ')}`
    }, 400, corsHeaders);
  }
  const publicReplyText = replyCheck.text;
  const internalNoteText = sanitizeOpsText(
    body?.internalNote ?? (internalOnlyMode ? (body?.note ?? body?.text ?? '') : ''),
    2000
  );
  const outcomeInfo = internalOnlyMode
    ? { outcome: '', inquiryResult: '', label: '', defaultStatus: '' }
    : normalizeAvailabilityOutcome(body?.availabilityOutcome || '');
  const replyTemplateKey = sanitizeOpsText(body?.replyTemplateKey || outcomeInfo.outcome || '', 40);
  const explicitNextStatus = sanitizeOpsText(body?.nextStatus || '', 60);
  const markDone = !internalOnlyMode && body?.markDone === true;
  const keepInProgress = body?.keepInProgress === true;

  if (!publicReplyText && !internalNoteText && !markDone) {
    return jsonResponse(
      { ok: false, error: 'REPLY_CONTENT_REQUIRED', message: 'Vui lòng nhập phản hồi gửi CTV, ghi chú nội bộ hoặc chọn hoàn tất.' },
      400,
      corsHeaders
    );
  }

  const requestId = await resolveRequestIdByCodeIfNeeded(env, saToken, dataEnv, rawRequestId, fetcher);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : contextNowMs;
  const nowIso = new Date(nowMs).toISOString();
  const pilotReplyDocId = buildPilotReplyOverlayDocId(requestId);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId);
    if (!resolvedReq.exists || !resolvedReq.docData) {
      throw Object.assign(new Error('CTV_REQUEST_NOT_FOUND'), { status: 404, code: 'CTV_REQUEST_NOT_FOUND' });
    }
    const cur = resolvedReq.docData;
    const isSupport = resolvedReq.sourceCollection === 'portal_support_requests';

    if (!isSupport) {
      const visibilityDoc = {
        ...cur,
        assignedSalesEmail: normalizeEmail(cur.assignedSalesEmail || cur.salesEmail || ''),
        claimedBySalesEmail: normalizeEmail(cur.claimedBySalesEmail || cur.linkedOpsBy || ''),
        branchCode: cur.branchCode || cur.branch || ''
      };
      if (!isFounderOrAllRequestsViewer(actor) && !isCtvRequestVisibleToSales(visibilityDoc, actor)) {
        throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
      }
    } else if (!isSupportVisibleToActor(cur, actor)) {
      throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
    }

    let pilotReplyOverlay = null;
    if (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders') {
      const ovName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId);
      const ovMap = await tx.batchGet([ovName]);
      pilotReplyOverlay = ovMap.get(ovName)?.exists ? ovMap.get(ovName).data : null;
    }

    const basePublicReplies = Array.isArray(pilotReplyOverlay?.publicReplies)
      ? pilotReplyOverlay.publicReplies
      : (Array.isArray(cur.publicReplies) ? cur.publicReplies : []);
    const baseInternalNotes = Array.isArray(pilotReplyOverlay?.internalNotes)
      ? pilotReplyOverlay.internalNotes
      : (Array.isArray(cur.internalNotes) ? cur.internalNotes : []);

    const publicReplies = basePublicReplies.slice();
    const internalNotes = baseInternalNotes.slice();
    let newReplyId = '';

    if (publicReplyText) {
      newReplyId = `pub_${publicReplies.length + 1}`;
      publicReplies.push({
        replyId: newReplyId,
        body: publicReplyText,
        availabilityOutcome: outcomeInfo.outcome || '',
        replyTemplateKey,
        authorEmail: actor.email,
        authorName: actor.name || actor.email,
        authorRole: actor.staffRole || '',
        visibleToCtv: true,
        createdAt: nowIso
      });
    }
    if (internalNoteText) {
      internalNotes.push({
        noteId: `int_${internalNotes.length + 1}`,
        body: internalNoteText,
        authorEmail: actor.email,
        authorName: actor.name || actor.email,
        authorRole: actor.staffRole || '',
        internalOnly: true,
        visibleToCtv: false,
        createdAt: nowIso
      });
    }

    let nextStatus = sanitizeOpsText(pilotReplyOverlay?.status || cur.status || (isSupport ? 'NEW' : 'Mới nhận'), 60);
    let nextStatusLabel = sanitizeOpsText(cur.statusLabel || nextStatus, 60);
    if (markDone) {
      nextStatus = isSupport ? 'RESOLVED' : 'Hoàn thành';
      nextStatusLabel = isSupport ? 'Đã xử lý' : 'Hoàn thành';
    } else if (explicitNextStatus) {
      nextStatus = explicitNextStatus;
      nextStatusLabel = explicitNextStatus;
    } else if (keepInProgress) {
      nextStatus = isSupport ? 'IN_PROGRESS' : 'Đang xử lý';
      nextStatusLabel = 'Đang xử lý';
    } else if (outcomeInfo.defaultStatus) {
      nextStatus = outcomeInfo.defaultStatus;
      nextStatusLabel = outcomeInfo.defaultStatus;
    } else if (nextStatus === 'NEW' || nextStatus === 'Mới nhận' || nextStatus === 'Chờ kiểm phòng') {
      nextStatus = isSupport ? 'IN_PROGRESS' : 'Đang xử lý';
      nextStatusLabel = 'Đang xử lý';
    }

    const requestCode = sanitizeOpsText(cur.shortCode || cur.requestCode || requestId, 40);
    const outcomePatch = outcomeInfo.outcome
      ? {
          availabilityOutcome: outcomeInfo.outcome,
          replyTemplateKey,
          ...(outcomeInfo.inquiryResult ? {
            inquiryResult: outcomeInfo.inquiryResult,
            inquiryResultLabel: outcomeInfo.label,
            inquiryRespondedBy: actor.email,
            inquiryRespondedAt: nowIso
          } : {})
        }
      : (replyTemplateKey ? { replyTemplateKey } : {});
    const latestReplyPatch = publicReplyText
      ? { latestReply: publicReplyText, latestReplyAt: nowIso }
      : {};

    if (resolvedReq.sourceCollection === 'portal_support_requests') {
      tx.set('portal_support_requests', requestId, {
        ...cur,
        status: nextStatus,
        statusLabel: nextStatusLabel,
        markedDone: markDone || cur.markedDone === true,
        publicReplies,
        internalNotes,
        ...outcomePatch,
        ...latestReplyPatch,
        firstRespondedAt: cur.firstRespondedAt || nowIso,
        lastRespondedAt: nowIso,
        lastRespondedBy: actor.email,
        ...(markDone ? { resolvedByEmail: actor.email, resolvedByName: actor.name || actor.email, resolvedAt: nowIso } : {}),
        updatedAt: nowIso,
        updatedBy: actor.email
      });
    } else if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, {
        ...cur,
        status: nextStatus,
        markedDone: markDone || cur.markedDone === true,
        publicReplies,
        internalNotes,
        ...outcomePatch,
        ...latestReplyPatch,
        firstRespondedAt: cur.firstRespondedAt || nowIso,
        lastRespondedAt: nowIso,
        lastRespondedBy: actor.email,
        ...(markDone ? { doneAt: nowIso, doneByEmail: actor.email } : {}),
        updatedAt: nowIso
      });
    } else if (dataEnv === 'live') {
      const liveReplyPatch = {
        status: nextStatus,
        markedDone: markDone || cur.markedDone === true,
        publicReplies,
        internalNotes,
        ...outcomePatch,
        ...latestReplyPatch,
        firstRespondedAt: cur.firstRespondedAt || nowIso,
        lastRespondedAt: nowIso,
        lastRespondedBy: actor.email,
        ...(markDone ? { doneAt: nowIso, doneByEmail: actor.email } : {}),
        updatedAt: nowIso
      };
      tx.set('portal_orders', requestId, liveReplyPatch, { updateMask: Object.keys(liveReplyPatch) });
    } else {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId, {
        overlayId: pilotReplyDocId,
        requestId,
        dataEnv: 'pilot',
        action: 'respond_ctv_request',
        status: nextStatus,
        markedDone: markDone || pilotReplyOverlay?.markedDone === true,
        publicReplies,
        internalNotes,
        ...outcomePatch,
        ...latestReplyPatch,
        firstRespondedAt: pilotReplyOverlay?.firstRespondedAt || cur.firstRespondedAt || nowIso,
        lastRespondedAt: nowIso,
        lastRespondedBy: actor.email,
        createdAt: pilotReplyOverlay?.createdAt || nowIso,
        updatedAt: nowIso
      });
    }

    let ctvNotif = null;
    const ctvEmail = normalizeEmail(cur.ctvEmail || cur.email || '');
    const ctvUid = cleanOpsDocId(cur.ctvUid || '', 128);
    if (publicReplyText && (ctvEmail || ctvUid)) {
      ctvNotif = writeDeterministicNotificationInTx(tx, {
        dataEnv,
        eventId: `${requestId}_${newReplyId}`,
        recipientKey: ctvEmail || ctvUid,
        eventType: 'ctv_request_reply',
        targetEmail: ctvEmail,
        targetRole: 'ctv',
        audience: 'ctv',
        internalOnly: false,
        requestId,
        title: `Phản hồi yêu cầu ${requestCode}`,
        message: sanitizeOpsText(`${actor.name || 'Sales Times Travel'}: ${publicReplyText}`, 240),
        linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'respond_ctv_request',
      entityType: isSupport ? 'support_ticket' : 'ctv_request',
      entityId: requestId,
      dataEnv,
      detail: {
        requestId,
        requestCode,
        status: nextStatus,
        publicReplySaved: Boolean(publicReplyText),
        internalNoteSaved: Boolean(internalNoteText),
        markDone,
        ctvNotificationId: ctvNotif?.notificationId || ''
      }
    });

    return {
      dataEnv,
      requestId,
      requestCode,
      status: nextStatus,
      availabilityOutcome: outcomeInfo.outcome || '',
      replyTemplateKey,
      publicReplySaved: Boolean(publicReplyText),
      internalNoteSaved: Boolean(internalNoteText),
      ctvBellNotified: Boolean(ctvNotif?.notificationId),
      ctvNotificationId: ctvNotif?.notificationId || '',
      publicReplies,
      internalNotes,
      _notifyMeta: {
        newReplyId,
        ctvEmail,
        ctvUid,
        ctvName: sanitizeOpsText(cur.ctvName || cur.guestRepName || cur.name || '', 100),
        hotelName: sanitizeOpsText(cur.hotelName || cur.productTitle || cur.title || 'Yêu cầu dịch vụ', 160),
        linkedOrderCode: sanitizeOpsText(cur.linkedOrderCode || cur.linkedOpsOrderCode || '', 48),
        sourceType: String(cur.sourceType || (ctvUid ? 'CTV' : 'RETAIL')).toUpperCase()
      }
    };
  }, { fetcher });

  const { _notifyMeta, ...publicTxOut } = txOut;
  let deliveryLog = null;
  if (publicReplyText && (_notifyMeta?.ctvEmail || _notifyMeta?.ctvUid)) {
    const rawSrc = _notifyMeta.sourceType === 'RETAIL' ? 'guest' : 'ctv';
    const dispatchRes = await dispatchCtvRequest3ChannelNotification(
      env,
      saToken,
      {
        dataEnv,
        config,
        eventKind: 'replied',
        eventId: cleanOpsDocId(`${requestId}_${_notifyMeta.newReplyId || 'reply'}_sales`, 64),
        requestId,
        shortCode: publicTxOut.requestCode,
        sourceType: rawSrc,
        pushSourceType: rawSrc,
        serviceTitle: _notifyMeta.hotelName || 'Yêu cầu dịch vụ',
        hotelName: _notifyMeta.hotelName || 'Yêu cầu dịch vụ',
        summaryText: `${actor.name || 'Sales Times Travel'}: ${publicReplyText}`,
        linkedOrderCode: _notifyMeta.linkedOrderCode || '',
        recipient: {
          uid: _notifyMeta.ctvUid || '',
          email: _notifyMeta.ctvEmail || '',
          name: _notifyMeta.ctvName || ''
        },
        includeFounderRole: false,
        skipBellWrite: Boolean(publicTxOut.ctvBellNotified),
        actorEmail: actor.email || '',
        actorName: actor.name || 'Sales Times Travel',
        pushActorName: actor.name || 'Sales Times Travel',
        nowIso
      },
      { fetcher, waitUntil }
    ).catch(() => null);
    deliveryLog = dispatchRes?.deliveryLog || null;
  }

  return jsonResponse({
    ok: true,
    ...publicTxOut,
    ...(deliveryLog ? { deliveryLog } : {})
  }, 200, corsHeaders);
}

/* ==================== 4. UPDATE CTV REQUEST META ==================== */
export async function handleUpdateCtvRequestMeta(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs = Date.now(), { waitUntil = null } = {}) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const rawRequestId = cleanOpsDocId(body?.requestId || body?.requestCode || '', 128);
  if (!rawRequestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }
  const requestId = await resolveRequestIdByCodeIfNeeded(env, saToken, dataEnv, rawRequestId, fetcher);
  const canReassign = Boolean(actor.isSuperAdmin || actor.isManager || actor.isFounderViewer || actor.isOperator || actor.canViewAllBranches);
  let nextAssigneeEmail = body?.assignedSalesEmail !== undefined ? normalizeEmail(body.assignedSalesEmail) : undefined;
  let nextAssigneeName = body?.assignedSalesName !== undefined ? sanitizeOpsText(body.assignedSalesName, 80) : undefined;
  let nextAssigneeStaffId = body?.assignedSalesStaffId !== undefined ? normalizeCanonicalStaffId(body.assignedSalesStaffId) : undefined;
  const nextStatus = body?.status !== undefined ? sanitizeOpsText(body.status, 60) : undefined;
  if ((nextAssigneeEmail !== undefined || nextAssigneeStaffId !== undefined) && !canReassign) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN', message: 'Chỉ Quản lý hoặc Admin mới được phân công lại người phụ trách.' }, 403, corsHeaders);
  }

  // Hydrate staff profile if assigned by staffId without email (or vice-versa)
  let hydratedAssigneeUid = '';
  let hydratedBranchCode = '';
  if (nextAssigneeStaffId && !nextAssigneeEmail) {
    const sp = await fsGetDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, nextAssigneeStaffId, fetcher).catch(() => null);
    if (sp?.data) {
      nextAssigneeEmail = normalizeEmail(sp.data.klvEmail || sp.data.loginEmail || sp.data.email || sp.data.workEmail || '');
      if (!nextAssigneeName) nextAssigneeName = sanitizeOpsText(sp.data.fullName || sp.data.name || '', 80);
      hydratedAssigneeUid = String(sp.data.uid || (Array.isArray(sp.data.linkedUids) ? sp.data.linkedUids[0] : '') || '').trim();
      hydratedBranchCode = sanitizeOpsText(sp.data.branchCode || sp.data.branch || '', 24);
    }
  } else if (nextAssigneeEmail && !nextAssigneeStaffId) {
    const adm = await fsGetDoc(env, saToken, 'portal_admins', nextAssigneeEmail, fetcher).catch(() => null);
    if (adm?.data) {
      nextAssigneeStaffId = normalizeCanonicalStaffId(adm.data.staffId || '');
      if (!nextAssigneeName) nextAssigneeName = sanitizeOpsText(adm.data.name || adm.data.displayName || '', 80);
      hydratedAssigneeUid = String(adm.data.uid || '').trim();
      hydratedBranchCode = sanitizeOpsText(adm.data.branchCode || adm.data.branch || '', 24);
    }
  }

  const nowIso = new Date(nowMs).toISOString();

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId);
    if (!resolvedReq.exists || !resolvedReq.docData) {
      throw Object.assign(new Error('CTV_REQUEST_NOT_FOUND'), { status: 404, code: 'CTV_REQUEST_NOT_FOUND' });
    }
    const cur = resolvedReq.docData;
    const isSupport = resolvedReq.sourceCollection === 'portal_support_requests';
    if (!canReassign) {
      const owner = normalizeEmail(cur.claimedBySalesEmail || cur.claimedByEmail || cur.assignedSalesEmail || cur.assignedOwnerEmail || '');
      if (owner && owner !== actor.email) {
        throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
      }
    }
    const prevAssigneeEmail = normalizeEmail(cur.assignedSalesEmail || cur.assignedOwnerEmail || '');
    const prevAssigneeStaffId = normalizeCanonicalStaffId(cur.assignedSalesStaffId || '');

    const patch = { updatedAt: nowIso, updatedBy: actor.email };
    const isReassignRequested = nextAssigneeEmail !== undefined || nextAssigneeStaffId !== undefined;
    if (isReassignRequested) {
      const effEmail = nextAssigneeEmail !== undefined ? nextAssigneeEmail : '';
      const effStaffId = nextAssigneeStaffId !== undefined ? nextAssigneeStaffId : '';
      patch.assignedSalesEmail = effEmail;
      patch.assignedSalesName = nextAssigneeName || (effEmail ? effEmail : (effStaffId || 'Chưa phân công'));
      patch.assignedSalesStaffId = effStaffId;
      patch.assignmentStatus = (effEmail || effStaffId) ? 'ASSIGNED' : 'UNASSIGNED';
      patch.routedToFounder = !(effEmail || effStaffId);
      patch.ownerTeam = (effEmail || effStaffId) ? 'sales' : 'founder';
      if (isSupport) patch.assignedOwnerEmail = effEmail;
    }
    if (nextStatus !== undefined && nextStatus) {
      patch.status = nextStatus;
      patch.statusLabel = nextStatus;
      if (/hoàn tất|hoàn thành|đã xử lý|resolved|done/i.test(nextStatus)) {
        patch.markedDone = true;
      }
    }

    const isPilotDocInPortalOrders = resolvedReq.sourceCollection === 'portal_orders'
      && (cur.dataEnv === 'pilot' || cur.isPilotTest === true);

    if (resolvedReq.sourceCollection === 'portal_support_requests') {
      tx.set('portal_support_requests', requestId, { ...cur, ...patch });
    } else if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, { ...cur, ...patch });
    } else if (dataEnv === 'live' || isPilotDocInPortalOrders) {
      tx.set('portal_orders', requestId, patch, { updateMask: Object.keys(patch) });
    } else {
      const pilotReplyDocId = buildPilotReplyOverlayDocId(requestId);
      const ovName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId);
      const ovMap = await tx.batchGet([ovName]);
      const existingOv = ovMap.get(ovName)?.exists ? ovMap.get(ovName).data : {};
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId, {
        ...existingOv,
        overlayId: pilotReplyDocId,
        requestId,
        dataEnv: 'pilot',
        ...patch
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'update_ctv_request_meta',
      entityType: isSupport ? 'support_ticket' : 'ctv_request',
      entityId: requestId,
      dataEnv,
      detail: patch
    });

    const newEmail = isReassignRequested ? (patch.assignedSalesEmail || '') : '';
    const newStaffId = isReassignRequested ? (patch.assignedSalesStaffId || '') : '';
    const assigneeChangedToNewSales = Boolean(
      isReassignRequested
      && (newEmail || newStaffId)
      && (
        (newEmail && newEmail !== prevAssigneeEmail)
        || (newStaffId && newStaffId !== prevAssigneeStaffId)
      )
    );

    const curSourceType = String(cur.sourceType || (cur.ctvUid ? 'CTV' : 'RETAIL')).toUpperCase();
    const curCheckIn = sanitizeOpsText(cur.checkIn || cur.fromDate || cur.useDate || '', 24);
    const curCheckOut = sanitizeOpsText(cur.checkOut || cur.toDate || '', 24);
    const curDateRange = (!curCheckIn && !curCheckOut) ? sanitizeOpsText(cur.stayDates || '', 64) : '';
    const curRoomsCount = cur.roomsCount ?? cur.roomCount ?? '';
    const curCtvName = curSourceType === 'CTV' ? sanitizeOpsText(cur.ctvName || '', 100) : '';
    const curCustomerName = curSourceType === 'RETAIL'
      ? sanitizeOpsText(cur.guestRepName || cur.guestName || cur.name || '', 100)
      : '';
    return {
      dataEnv,
      requestId,
      requestCode: sanitizeOpsText(cur.shortCode || cur.requestCode || requestId, 48),
      sourceType: curSourceType,
      serviceTitle: sanitizeOpsText(cur.hotelName || cur.title || cur.productTitle || 'Yêu cầu khách hàng', 160),
      summaryText: sanitizeOpsText(cur.summary || cur.notes || cur.message || '', 300),
      linkedOrderCode: sanitizeOpsText(cur.linkedOrderCode || cur.linkedOpsOrderCode || '', 48),
      branchCode: sanitizeOpsText(hydratedBranchCode || cur.branchCode || '', 24),
      pushMeta: {
        hotelName: sanitizeOpsText(cur.hotelName || cur.productTitle || cur.title || '', 160),
        checkIn: curCheckIn,
        checkOut: curCheckOut,
        dateRange: curDateRange,
        roomCount: curRoomsCount,
        ctvName: curCtvName,
        customerName: curCustomerName
      },
      assigneeChangedToNewSales,
      ...patch
    };
  }, { fetcher });

  let reassignmentDeliveryLog = null;
  if (txOut.assigneeChangedToNewSales) {
    const recHash = (await sha256HexEdge(txOut.assignedSalesEmail || txOut.assignedSalesStaffId || 'sales')).slice(0, 8);
    const assignEventId = cleanOpsDocId(`${requestId}_assign_${txOut.assignedSalesStaffId || recHash}_${Math.floor(nowMs / 1000)}`, 64);
    const bridgeSource = txOut.sourceType === 'RETAIL' ? 'guest' : 'ctv';
    const pm = txOut.pushMeta || {};
    const dispatchRes = await dispatchCtvRequest3ChannelNotification(
      env,
      saToken,
      {
        dataEnv,
        config,
        eventKind: 'created',
        eventId: assignEventId,
        requestId,
        shortCode: txOut.requestCode,
        sourceType: bridgeSource,
        pushSourceType: bridgeSource,
        serviceTitle: txOut.serviceTitle,
        hotelName: pm.hotelName || '',
        checkIn: pm.checkIn || '',
        checkOut: pm.checkOut || '',
        dateRange: pm.dateRange || '',
        roomCount: pm.roomCount ?? '',
        summaryText: `Phân công xử lý bởi ${actor.name || actor.email}${txOut.summaryText ? ` · ${txOut.summaryText}` : ''}`,
        linkedOrderCode: txOut.linkedOrderCode,
        recipient: {
          uid: hydratedAssigneeUid,
          email: txOut.assignedSalesEmail || '',
          staffId: txOut.assignedSalesStaffId || '',
          name: txOut.assignedSalesName || '',
          branchCode: txOut.branchCode || ''
        },
        includeFounderRole: false,
        actorEmail: actor.email,
        actorName: actor.name || actor.email,
        pushActorName: bridgeSource === 'guest' ? (pm.customerName || '') : (pm.ctvName || ''),
        ctvName: pm.ctvName || '',
        customerName: pm.customerName || '',
        nowIso
      },
      { fetcher, waitUntil }
    ).catch(() => null);
    reassignmentDeliveryLog = dispatchRes?.deliveryLog || null;
  }

  const { assigneeChangedToNewSales, serviceTitle, summaryText, linkedOrderCode, branchCode, pushMeta: _omitPushMeta, ...publicOut } = txOut;
  return jsonResponse({
    ok: true,
    ...publicOut,
    reassignmentNotified: Boolean(assigneeChangedToNewSales),
    ...(reassignmentDeliveryLog ? { deliveryLog: reassignmentDeliveryLog, reassignmentDeliveryLog } : {})
  }, 200, corsHeaders);
}

/* ==================== 5. CONVERT CTV REQUEST -> BOOKING (M04.2 orderDraft) ==================== */
export async function handleConvertCtvRequest(
  env,
  saToken,
  actor,
  body,
  config,
  fetcher,
  corsHeaders,
  nowMs = Date.now(),
  deps = {}
) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const draft = body?.orderDraft && typeof body.orderDraft === 'object'
    ? { ...body, ...body.orderDraft }
    : (body || {});
  const rawRequestId = cleanOpsDocId(body?.requestId || body?.sourceCtvRequestId || body?.requestCode || draft?.requestId || '', 128);
  if (!rawRequestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }
  const requestId = await resolveRequestIdByCodeIfNeeded(env, saToken, dataEnv, rawRequestId, fetcher);

  if (body?.forceWriteLive === true) {
    enforcePilotFirewall(dataEnv, 'write_live_portal_orders');
  }

  const requestedCode = draft?.orderCode ? cleanOpsDocId(draft.orderCode, 32).toUpperCase() : '';
  if (requestedCode && !isValidInternalOrderCode(requestedCode)) {
    return jsonResponse({ ok: false, error: 'INVALID_ORDER_CODE' }, 400, corsHeaders);
  }
  const cleanIdemKey = cleanOpsDocId(body?.idempotencyKey || draft?.idempotencyKey || '', 96);
  const idemDocId = cleanIdemKey ? cleanOpsDocId(`${dataEnv}_${cleanIdemKey}`, 120) : '';
  const bookingDateStamp = stampImmutableBookingDate(nowMs);
  const bookingDate = bookingDateStamp.bookingDate;
  const nowIso = bookingDateStamp.bookedAt;
  const pilotLockDocId = buildPilotClaimLockDocId(requestId);
  const convertLockDocId = buildConvertLockDocId(dataEnv, requestId);

  const normalizeItemInputFn = deps.normalizeItemInput || defaultNormalizeItemInput;
  const buildOrderWithSummaryFn = deps.buildOrderWithSummary || defaultBuildOrderWithSummary;
  const loadOrderItemsFn = deps.loadOrderItemsFromSnap || defaultLoadOrderItemsFromSnap;
  const validateItemsRoomsFn = deps.validateItemsRoomsCountOrError || null;
  const resolveOrderLoyaltySnapshotFn = deps.resolveOrderLoyaltySnapshotInTx || defaultResolveOrderLoyaltySnapshotInTx;

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId);
    const bodyVoucherId = cleanOpsDocId(draft?.voucherGrantId || draft?.voucherId || '', 128);
    const convertLockDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, convertLockDocId);
    const toRead = [convertLockDocName];
    if (bodyVoucherId) toRead.push(fsDocName(env, 'voucher_grants', bodyVoucherId));
    if (requestedCode) toRead.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, requestedCode));
    const idemDocName = idemDocId ? fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, idemDocId) : '';
    if (idemDocName) toRead.push(idemDocName);
    const pilotLockDocName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotLockDocId);
    if (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders') {
      toRead.push(pilotLockDocName);
    }

    const snapMap = toRead.length ? await tx.batchGet(toRead) : new Map();

    if (idemDocName) {
      const idemSnap = snapMap.get(idemDocName);
      if (idemSnap?.exists && idemSnap.data?.orderCode) {
        const existingCode = cleanOpsDocId(idemSnap.data.orderCode, 40).toUpperCase();
        const exName = fsDocName(env, OPS_COLLECTIONS.ORDERS, existingCode);
        const exMap = await tx.batchGet([exName]);
        const exOrd = exMap.get(exName)?.data ? { orderCode: existingCode, ...exMap.get(exName).data } : { orderCode: existingCode };
        const exItems = exMap.get(exName)?.data ? await loadOrderItemsFn(env, saToken, exOrd, fetcher, tx) : [];
        return {
          idempotent: true,
          alreadyConverted: true,
          dataEnv,
          pilotIsolated: dataEnv === 'pilot',
          requestId,
          requestCode: sanitizeOpsText(resolvedReq.docData?.shortCode || resolvedReq.docData?.requestCode || requestId, 40),
          orderCode: existingCode,
          linkedOrderCode: existingCode,
          order: exOrd,
          items: exItems
        };
      }
    }

    if (!resolvedReq.exists || !resolvedReq.docData) {
      throw Object.assign(new Error('CTV_REQUEST_NOT_FOUND'), { status: 404, code: 'CTV_REQUEST_NOT_FOUND' });
    }
    const ctvReq = resolvedReq.docData;

    const reqType3 = resolveCtvRequestType3(ctvReq, resolvedReq.sourceCollection);
    const shortPrefix = resolveCtvRequestShortPrefix({ ...ctvReq, requestType: reqType3, sourceCollection: resolvedReq.sourceCollection });
    if (
      resolvedReq.sourceCollection === 'portal_support_requests'
      || reqType3 === 'urgent_support'
      || reqType3 === 'feedback_support'
      || shortPrefix === 'HT'
      || shortPrefix === 'BS'
    ) {
      throw Object.assign(
        new Error('Yêu cầu Hỗ trợ (HT) hoặc Bổ sung bảng giá (BS) chỉ xử lý phản hồi và hoàn tất, tuyệt đối không sinh Booking.'),
        { status: 400, code: 'SUPPORT_REQUEST_NO_BOOKING', extra: { requestId, requestType: reqType3, shortPrefix } }
      );
    }

    const convertLockData = snapMap.get(convertLockDocName)?.exists ? snapMap.get(convertLockDocName).data : null;
    const pilotLockData = (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders')
      ? (snapMap.get(pilotLockDocName)?.data || null)
      : null;
    const lockedOrderCode = String(
      convertLockData?.linkedOrderCode
      || convertLockData?.linkedOpsOrderCode
      || pilotLockData?.linkedOrderCode
      || pilotLockData?.linkedOpsOrderCode
      || ctvReq.linkedOrderCode
      || ctvReq.linkedOpsOrderCode
      || ''
    ).trim().toUpperCase();
    const hasConvertingLock = Boolean(
      convertLockData?.convertingLock
      || pilotLockData?.convertingLock
      || ctvReq.convertingLock
    );
    const lockedClaimedBy = normalizeEmail(
      pilotLockData?.claimedBySalesEmail
      || ctvReq.claimedBySalesEmail
      || ctvReq.claimedByEmail
      || ctvReq.linkedOpsBy
      || convertLockData?.convertingLock?.lockedBy
      || ''
    );
    const lockedClaimedName = sanitizeOpsText(
      pilotLockData?.claimedBySalesName
      || ctvReq.claimedBySalesName
      || ctvReq.claimedByName
      || ctvReq.assignedSalesName
      || lockedClaimedBy
      || 'Sales khác',
      80
    );
    const lockedClaimedAt = String(
      pilotLockData?.claimedAt
      || ctvReq.claimedAt
      || ctvReq.linkedOpsOrderAt
      || ''
    ).trim();
    const claimedVia = String(pilotLockData?.claimedVia || ctvReq.claimedVia || '');

    const lockedClaimedStaffId = normalizeCanonicalStaffId(
      pilotLockData?.claimedBySalesStaffId || ctvReq.claimedBySalesStaffId || ''
    );
    const actorStaffIdNorm = normalizeCanonicalStaffId(actor.staffId || '');
    const isClaimedBySameActor = Boolean(
      (lockedClaimedStaffId && actorStaffIdNorm && lockedClaimedStaffId === actorStaffIdNorm)
      || (lockedClaimedBy && lockedClaimedBy === actor.email)
    );

    if (lockedOrderCode || hasConvertingLock) {
      if (claimedVia === 'claim_ctv_request' && (lockedClaimedBy || lockedClaimedStaffId) && !isClaimedBySameActor) {
        throw Object.assign(
          new Error(`Yêu cầu đã được ${lockedClaimedName} tiếp nhận${lockedOrderCode ? ` (${lockedOrderCode})` : ''}.`),
          {
            status: 409,
            code: 'ALREADY_CLAIMED_BY_SALES',
            extra: {
              linkedOrderCode: lockedOrderCode,
              linkedOpsOrderCode: lockedOrderCode,
              claimedByName: lockedClaimedName,
              claimedByEmail: lockedClaimedBy,
              claimedBySalesEmail: lockedClaimedBy,
              claimedAt: lockedClaimedAt
            }
          }
        );
      }
      throw Object.assign(
        new Error(`Yêu cầu này đã được chuyển thành booking${lockedOrderCode ? ` (${lockedOrderCode})` : ''}.`),
        {
          status: 409,
          code: 'ALREADY_CONVERTED',
          extra: {
            linkedOrderCode: lockedOrderCode,
            linkedOpsOrderCode: lockedOrderCode,
            claimedByName: lockedClaimedName,
            claimedByEmail: lockedClaimedBy,
            claimedBySalesEmail: lockedClaimedBy,
            claimedAt: lockedClaimedAt
          }
        }
      );
    }

    if ((lockedClaimedBy || lockedClaimedStaffId) && !isClaimedBySameActor) {
      throw Object.assign(
        new Error(`Yêu cầu đã được ${lockedClaimedName} tiếp nhận.`),
        {
          status: 409,
          code: 'ALREADY_CLAIMED_BY_SALES',
          extra: {
            linkedOrderCode: '',
            linkedOpsOrderCode: '',
            claimedByName: lockedClaimedName,
            claimedByEmail: lockedClaimedBy,
            claimedBySalesEmail: lockedClaimedBy,
            claimedAt: lockedClaimedAt
          }
        }
      );
    }

    const reqKind = resolveCtvRequestKind(ctvReq);
    // Allow converting ROOM_INQUIRY when orderDraft is explicitly saved via M04.2 or forceConvertInquiry === true
    const hasExplicitDraftSave = Boolean(body?.orderDraft && typeof body.orderDraft === 'object');
    if (reqKind === 'ROOM_INQUIRY' && body?.forceConvertInquiry !== true && !hasExplicitDraftSave) {
      throw Object.assign(
        new Error('Yêu cầu hỏi phòng (ROOM_INQUIRY) chỉ xử lý phản hồi kiểm phòng, không tự chuyển thành đơn Chốt phòng.'),
        { status: 400, code: 'INQUIRY_CANNOT_BE_CONVERTED_AS_ORDER' }
      );
    }

    if (requestedCode && snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, requestedCode))?.exists) {
      throw Object.assign(new Error(`Ma don ${requestedCode} da ton tai.`), {
        status: 409,
        code: 'ORDER_CODE_ALREADY_EXISTS'
      });
    }

    const voucherGrantId = bodyVoucherId || cleanOpsDocId(ctvReq.voucherGrantId || ctvReq.voucherId || '', 128);
    let voucherSnap = voucherGrantId ? snapMap.get(fsDocName(env, 'voucher_grants', voucherGrantId)) : null;
    if (voucherGrantId && !voucherSnap) {
      const vMap = await tx.batchGet([fsDocName(env, 'voucher_grants', voucherGrantId)]);
      voucherSnap = vMap.get(fsDocName(env, 'voucher_grants', voucherGrantId));
    }

    if (dataEnv === 'live' && voucherGrantId && voucherSnap?.exists && voucherSnap.data) {
      const vStatus = String(voucherSnap.data.status || '').trim();
      if (vStatus === 'Đã dùng' || vStatus.toUpperCase() === 'USED') {
        throw Object.assign(new Error('Voucher CTV nay da duoc su dung cho don khac.'), {
          status: 409,
          code: 'VOUCHER_ALREADY_USED'
        });
      }
    }

    const rawItemsInput = buildDefaultItemsFromCtvRequest(ctvReq, draft);
    if (validateItemsRoomsFn) {
      const roomsErr = validateItemsRoomsFn(rawItemsInput, corsHeaders);
      if (roomsErr) {
        throw Object.assign(new Error('Số phòng phải là số nguyên dương lớn hơn 0.'), {
          status: 400,
          code: 'INVALID_ROOMS_COUNT'
        });
      }
    }

    const orderType = normalizeOrderType(draft?.orderType, rawItemsInput);
    // M04.2: TIMESBK is allocated ONLY right here upon formal Save!
    const orderCode = requestedCode || (
      orderType === OPS_ORDER_TYPES.BOOKING
        ? await allocateBookingOrderCodeInTx(tx, env, dataEnv, nowMs)
        : await nextOpsCounterInTx(tx, env, dataEnv, prefixForOrderType(orderType))
    );
    const canonicalLoyaltyKey = buildCanonicalLoyaltyKey(requestId, orderCode);

    const guestRepName = sanitizeOpsText(
      draft?.guestRepName || ctvReq.guestRepName || ctvReq.customerName || 'Khach dai dien',
      120
    );

    const normalizedItems = rawItemsInput.map((raw, idx) => {
      const itemId = cleanOpsDocId(raw?.itemId || `${orderCode}_i${idx + 1}`, 96);
      return normalizeItemInputFn(raw, { orderCode, itemId, nowIso });
    });

    const salesEmail = normalizeEmail(draft?.salesEmail || ctvReq.assignedSalesEmail || '') || actor.email;
    const salesName = sanitizeOpsText(draft?.salesName || ctvReq.assignedSalesName || actor.name, 80);
    const branch = sanitizeOpsText(draft?.branch || actor.branch || 'Đà Nẵng', 40);
    const branchCode = formatCanonicalBranchCode(draft?.branchCode || branch || actor.branchCode || '');
    const preservedCheckIn = normalizeIsoDate(draft?.checkIn || ctvReq.checkIn || ctvReq.fromDate || normalizedItems[0]?.checkIn || '');
    const preservedCheckOut = normalizeIsoDate(draft?.checkOut || ctvReq.checkOut || ctvReq.toDate || normalizedItems[0]?.checkOut || '');

    const convCtvUid = cleanOpsDocId(draft?.ctvUid || ctvReq.ctvUid || '', 128);
    const convCtvId = cleanOpsDocId(draft?.ctvId || ctvReq.ctvId || ctvReq.ctvProfileCode || convCtvUid || '', 64);
    const convSalesStaffId = normalizeCanonicalStaffId(
      draft?.salesStaffId || ctvReq.assignedSalesStaffId || ctvReq.ownerStaffId || draft?.ownerStaffId || actor.staffId || ''
    ) || sanitizeOpsText(
      draft?.salesStaffId || ctvReq.assignedSalesStaffId || ctvReq.ownerStaffId || draft?.ownerStaffId || actor.staffId || '',
      16
    ).toUpperCase();
    const convOwnerStaffId = normalizeCanonicalStaffId(
      draft?.ownerStaffId || ctvReq.ownerStaffId || ctvReq.assignedSalesStaffId || convSalesStaffId || actor.staffId || ''
    ) || convSalesStaffId;
    const convCreatedBy = normalizeEmail(draft?.createdBy || ctvReq.createdBy || '') || actor.email;
    const convCreatedByName = sanitizeOpsText(
      draft?.createdByName || ctvReq.createdByName || (convCreatedBy === actor.email ? actor.name : (ctvReq.ctvName || convCreatedBy)),
      120
    );
    const convLoyaltySnap = await resolveOrderLoyaltySnapshotFn(tx, env, {
      dataEnv,
      ctvUid: convCtvUid,
      sourceChannel: draft?.sourceChannel || ctvReq.sourceChannel || 'web',
      sourceCtvRequestId: requestId,
      bookingDate: bookingDate || bookingDateStamp.bookedDate,
      createdAt: nowIso,
      nowMs
    });

    const totalReceivable = Math.max(0, Math.round(Number(draft?.totalReceivable ?? ctvReq.baseCtvTotal ?? ctvReq.totalReceivable ?? 0) || 0));
    const baseOrder = {
      orderCode,
      dataEnv,
      orderType,
      guestRepName,
      guestPhone: normalizeVnPhone(draft?.guestPhone || ctvReq.guestPhone || ''),
      customerId: cleanOpsDocId(draft?.customerId || ctvReq.customerId || '', 64),
      customerType: 'CTV',
      customerSource: 'online_web',
      customerSourceLabel: CRM_CUSTOMER_SOURCE_LABELS.online_web,
      ctvId: convCtvId,
      ctvUid: convCtvUid,
      ctvName: sanitizeOpsText(draft?.ctvName || ctvReq.ctvName || '', 120),
      ctvEmail: normalizeEmail(draft?.ctvEmail || ctvReq.ctvEmail || ''),
      ctvPhone: normalizeVnPhone(draft?.ctvPhone || ctvReq.ctvPhone || ''),
      salesEmail,
      salesName,
      salesStaffId: convSalesStaffId,
      ownerStaffId: convOwnerStaffId,
      branch,
      branchCode,
      checkIn: preservedCheckIn,
      checkOut: preservedCheckOut,
      bookingDate,
      bookedDate: bookingDateStamp.bookedDate,
      bookedAt: bookingDateStamp.bookedAt,
      bookedDateTimeVn: bookingDateStamp.bookedDateTimeVn,
      totalReceivable,
      originalReceivableVnd: totalReceivable,
      actualReceived: Math.max(0, Math.round(Number(draft?.actualReceived ?? 0) || 0)),
      actualPaid: 0,
      allotmentTag: sanitizeOpsText(draft?.allotmentTag || '', 40),
      internalNote: sanitizeOpsText(draft?.internalNote || ctvReq.summary || '', 1200),
      accountingNote: normalizeAccountingNote(draft?.accountingNote || ''),
      sourceCtvRequestId: requestId,
      sourceCtvShortCode: sanitizeOpsText(ctvReq.shortCode || '', 24).toUpperCase(),
      sourceRequestCollection: resolvedReq.sourceCollection,
      canonicalLoyaltyKey,
      ...convLoyaltySnap,
      voucherGrantId,
      loyaltySyncState: OPS_LOYALTY_STATES.NONE,
      loyaltyCycle: 1,
      isLocked: false,
      commissionStatus: 'pending',
      deleteRequested: false,
      isDeleted: false,
      cancelHistory: [],
      hasPendingCancelRequest: false,
      ...(dataEnv === 'pilot' ? {
        pilotSimulatedLink: {
          sourceCtvRequestId: requestId,
          sourceCollection: resolvedReq.sourceCollection,
          voucherGrantId,
          voucherSimulatedStatus: voucherGrantId ? 'Da dung (mo phong Pilot)' : '',
          livePortalTouched: false,
          liveVoucherTouched: false
        }
      } : {}),
      createdBy: convCreatedBy,
      createdByName: convCreatedByName,
      convertedBy: actor.email,
      convertedByName: actor.name,
      createdAt: nowIso,
      createdDateVn: getVnDateParts(Date.parse(nowIso) || Date.now()).isoDate,
      updatedAt: nowIso
    };

    const { order: computedOrder, items: computedItems } = buildOrderWithSummaryFn(baseOrder, normalizedItems);
    for (const item of computedItems) {
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, item.itemId, item);
    }

    const finalOrder = await syncOrderAndIndexInTx(tx, env, computedOrder, { isNew: true });

    if (idemDocId) {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, idemDocId, {
        idempotencyKey: cleanIdemKey,
        dataEnv,
        orderCode,
        action: 'convert_ctv_request',
        sourceCtvRequestId: requestId,
        createdBy: actor.email,
        createdAt: nowIso
      });
    }

    const convertingLock = { lockedBy: actor.email, orderCode, lockedAt: nowIso };
    tx.set(OPS_COLLECTIONS.IDEMPOTENCY, convertLockDocId, {
      lockId: convertLockDocId,
      requestId,
      dataEnv,
      action: 'convert_ctv_request',
      convertedVia: 'convert_ctv_request',
      convertingLock,
      linkedOrderCode: orderCode,
      linkedOpsOrderCode: orderCode,
      claimedBySalesEmail: actor.email,
      createdAt: nowIso,
      updatedAt: nowIso
    });

    // Update linkedOrderCode on the SAME GIA request record (never duplicates row on CTV Portal!)
    if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, {
        ...ctvReq,
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        linkedOpsOrderAt: nowIso,
        linkedOpsBy: actor.email,
        convertingLock,
        convertedVia: 'convert_ctv_request',
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: ctvReq.claimedAt || nowIso,
        assignedSalesEmail: ctvReq.assignedSalesEmail || actor.email,
        assignedSalesName: ctvReq.assignedSalesName || actor.name,
        status: 'Đã tạo booking',
        updatedAt: nowIso
      });
    } else if (dataEnv === 'pilot') {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotLockDocId, {
        lockId: pilotLockDocId,
        requestId,
        dataEnv: 'pilot',
        action: 'convert_ctv_request',
        convertedVia: 'convert_ctv_request',
        convertingLock,
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: nowIso,
        status: 'Đã tạo booking',
        createdAt: nowIso,
        updatedAt: nowIso
      });
    } else if (dataEnv === 'live') {
      const liveConvPatch = {
        linkedOrderCode: orderCode,
        linkedOpsOrderCode: orderCode,
        linkedOpsOrderAt: nowIso,
        linkedOpsBy: actor.email,
        convertingLock,
        convertedVia: 'convert_ctv_request',
        claimedBySalesEmail: actor.email,
        claimedBySalesName: actor.name,
        claimedAt: ctvReq.claimedAt || nowIso,
        assignedSalesEmail: ctvReq.assignedSalesEmail || actor.email,
        assignedSalesName: ctvReq.assignedSalesName || actor.name,
        status: ctvReq.status === 'Mới nhận' ? 'Đang xử lý' : (ctvReq.status || 'Đang xử lý'),
        updatedAt: nowIso
      };
      tx.set('portal_orders', requestId, liveConvPatch, { updateMask: Object.keys(liveConvPatch) });

      if (voucherGrantId && voucherSnap?.exists) {
        tx.set('voucher_grants', voucherGrantId, {
          status: 'Đã dùng',
          usedAt: nowIso,
          usedByOrderCode: orderCode,
          usedByActor: actor.email,
          updatedAt: nowIso
        }, { updateMask: ['status', 'usedAt', 'usedByOrderCode', 'usedByActor', 'updatedAt'] });
      }
    }

    const reqCodeDisplay = sanitizeOpsText(ctvReq.shortCode || ctvReq.requestCode || requestId, 40);
    const ctvEmail = normalizeEmail(draft?.ctvEmail || ctvReq.ctvEmail || '');
    const ctvUid = cleanOpsDocId(draft?.ctvUid || ctvReq.ctvUid || '', 128);
    let ctvNotif = null;
    if (ctvEmail || ctvUid) {
      ctvNotif = writeDeterministicNotificationInTx(tx, {
        dataEnv,
        eventId: `${requestId}_converted`,
        recipientKey: ctvEmail || ctvUid,
        eventType: 'ctv_booking_converted',
        targetEmail: ctvEmail,
        targetRole: 'ctv',
        audience: 'ctv',
        internalOnly: false,
        orderCode,
        requestId,
        title: `Yêu cầu ${reqCodeDisplay} đã tạo booking ${orderCode}`,
        message: sanitizeOpsText(`${actor.name || 'Sales Times Travel'} đã chuyển yêu cầu ${reqCodeDisplay} thành đơn booking ${orderCode}.`, 240),
        linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
        actor,
        nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'convert_ctv_request',
      entityType: 'order',
      entityId: orderCode,
      dataEnv,
      detail: {
        sourceCtvRequestId: requestId,
        requestCode: reqCodeDisplay,
        sourceCollection: resolvedReq.sourceCollection,
        canonicalLoyaltyKey,
        voucherGrantId,
        ctvNotificationId: ctvNotif?.notificationId || '',
        pilotIsolated: dataEnv === 'pilot'
      }
    });

    return {
      idempotent: false,
      dataEnv,
      pilotIsolated: dataEnv === 'pilot',
      requestId,
      requestCode: reqCodeDisplay,
      orderCode,
      linkedOrderCode: orderCode,
      ctvBellNotified: Boolean(ctvNotif?.notificationId),
      ctvNotificationId: ctvNotif?.notificationId || '',
      order: stripActualPaidForActor(finalOrder, actor),
      items: computedItems
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, txOut.idempotent ? 200 : 201, corsHeaders);
}

/* ==================== 6. CHECK OVERDUE 30M ==================== */
export async function handleCheckOverdueCtvRequests30m(env, saToken, actor, body, config, fetcher, corsHeaders, contextNowMs = Date.now()) {
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : contextNowMs;
  const nowIso = new Date(nowMs).toISOString();

  const primaryCollection = dataEnv === 'pilot'
    ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS
    : 'portal_orders';

  const [listedPrimary, listedSupport, listedAdmins] = await Promise.all([
    fsListCollection(env, saToken, primaryCollection, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, 'portal_support_requests', { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, 'portal_admins', { pageSize: 150 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  const activeManagersAndFounders = [];
  for (const admDoc of (Array.isArray(listedAdmins?.docs) ? listedAdmins.docs : [])) {
    const d = admDoc?.data && typeof admDoc.data === 'object' ? admDoc.data : {};
    if (d.active === false || d.departed === true) continue;
    const email = normalizeEmail(d.email || admDoc?.id || '');
    if (!email) continue;
    const role = String(d.staffRole || d.role || '').trim().toLowerCase();
    const isTop = role === 'super_admin' || role === 'admin' || role === 'founder' || email === SUPER_ADMIN_EMAIL;
    const isMgr = role === 'manager' || role === 'ops_manager' || role === 'sales_manager';
    if (isTop || isMgr) {
      activeManagersAndFounders.push({
        email,
        role: isTop ? 'super_admin' : 'manager',
        isTop,
        branchCode: formatCanonicalBranchCode(d.branchCode || d.branch || '')
      });
    }
  }
  if (activeManagersAndFounders.length === 0) {
    activeManagersAndFounders.push({ email: SUPER_ADMIN_EMAIL, role: 'super_admin', isTop: true, branchCode: '' });
  }

  const overdueRequests = [];
  for (const doc of (Array.isArray(listedPrimary?.docs) ? listedPrimary.docs : [])) {
    const requestId = cleanOpsDocId(doc?.id || '', 128);
    if (!requestId) continue;
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (dataEnv === 'live' && (d.dataEnv === 'pilot' || d.isPilotTest === true)) continue;
    if (dataEnv === 'pilot' && d.dataEnv && d.dataEnv !== 'pilot' && d.isPilotTest !== true) continue;
    const requestKind = resolveCtvRequestKind(d);
    const lifecycle = computeRequestLifecycleAndOverdue({
      requestKind,
      category: d.category || d.requestCategory,
      status: d.status,
      linkedOrderCode: d.linkedOrderCode || d.linkedOpsOrderCode,
      linkedOpsOrderCode: d.linkedOpsOrderCode,
      claimedBySalesEmail: d.claimedBySalesEmail || d.linkedOpsBy,
      assignedSalesEmail: d.assignedSalesEmail || d.salesEmail,
      publicReplies: d.publicReplies,
      inquiryResult: d.inquiryResult,
      inquiryRespondedAt: d.inquiryRespondedAt,
      markedDone: d.markedDone,
      lastRespondedAt: d.lastRespondedAt,
      createdAt: d.createdAt
    }, nowMs);
    if (lifecycle.isOverdue30m) {
      overdueRequests.push({
        requestId,
        requestCode: sanitizeOpsText(d.shortCode || d.requestCode || requestId, 40),
        hotelName: sanitizeOpsText(d.hotelName || d.productTitle || 'Dịch vụ', 120),
        ctvName: sanitizeOpsText(d.ctvName || d.name || 'CTV', 80),
        branchCode: formatCanonicalBranchCode(d.branchCode || d.branch || ''),
        overdueMinutes: lifecycle.overdueMinutes
      });
    }
  }

  for (const doc of (Array.isArray(listedSupport?.docs) ? listedSupport.docs : [])) {
    const requestId = cleanOpsDocId(doc?.id || '', 128);
    if (!requestId) continue;
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (!isSupportRequestInEnv(d, dataEnv)) continue;
    const lifecycle = computeRequestLifecycleAndOverdue({
      requestKind: 'SUPPORT_FEEDBACK',
      category: CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK,
      status: d.status || 'NEW',
      claimedByEmail: d.claimedByEmail || d.claimedBySalesEmail,
      assignedOwnerEmail: d.assignedOwnerEmail || d.assignedSalesEmail,
      publicReplies: d.publicReplies,
      markedDone: d.markedDone,
      lastRespondedAt: d.lastRespondedAt,
      createdAt: d.createdAt
    }, nowMs);
    if (lifecycle.isOverdue30m) {
      overdueRequests.push({
        requestId,
        requestCode: sanitizeOpsText(d.shortCode || d.requestCode || requestId, 40),
        hotelName: sanitizeOpsText(d.title || d.hotelName || 'Hỗ trợ CTV', 120),
        ctvName: sanitizeOpsText(d.ctvName || d.name || 'CTV', 80),
        branchCode: formatCanonicalBranchCode(d.branchCode || d.branch || ''),
        overdueMinutes: lifecycle.overdueMinutes
      });
    }
  }

  const overdueRequestCodes = overdueRequests.map((r) => r.requestCode);
  const candidatePlans = [];
  for (const req of overdueRequests) {
    const recipients = activeManagersAndFounders.filter((m) => (
      m.isTop || !req.branchCode || !m.branchCode || m.branchCode === req.branchCode
    ));
    const uniqueTargets = recipients.length ? recipients : [activeManagersAndFounders[0]];
    for (const target of uniqueTargets) {
      const notificationId = buildDeterministicNotificationId(req.requestId, target.email, 'ctv_request_overdue_30m');
      candidatePlans.push({
        req,
        target,
        notificationId,
        docName: fsDocName(env, OPS_COLLECTIONS.NOTIFICATIONS, notificationId)
      });
    }
  }

  const existingNotifIds = new Set();
  for (let i = 0; i < candidatePlans.length; i += 80) {
    const chunk = candidatePlans.slice(i, i + 80);
    const snapMap = await fsBatchGetDocs(env, saToken, chunk.map((c) => c.docName), null, fetcher).catch(() => new Map());
    for (const item of chunk) {
      if (snapMap.get(item.docName)?.exists) {
        existingNotifIds.add(item.notificationId);
      }
    }
  }

  const missingPlans = candidatePlans.filter((p) => !existingNotifIds.has(p.notificationId));
  const newlyNotifiedManagerSet = new Set();

  if (missingPlans.length > 0) {
    const toWrite = missingPlans.slice(0, 400);
    try {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const plan of toWrite) {
          writeDeterministicNotificationInTx(tx, {
            dataEnv,
            eventId: plan.req.requestId,
            recipientKey: plan.target.email,
            eventType: 'ctv_request_overdue_30m',
            targetEmail: plan.target.email,
            targetRole: plan.target.role,
            audience: 'internal',
            internalOnly: true,
            requestId: plan.req.requestId,
            title: `Quá hạn 30 phút chưa phản hồi · ${plan.req.requestCode}`,
            message: sanitizeOpsText(
              `Yêu cầu ${plan.req.requestCode} của ${plan.req.ctvName} (${plan.req.hotelName}) đã chờ ${plan.req.overdueMinutes} phút chưa có Sales phản hồi.`,
              260
            ),
            linkUrl: `/KLV?tab=ctv_requests&requestId=${encodeURIComponent(plan.req.requestId)}`,
            branchCode: plan.req.branchCode,
            actor,
            nowIso
          });
          newlyNotifiedManagerSet.add(plan.target.email);
        }
      }, { fetcher });
    } catch (txErr) {
      if (txErr?.status === 404 && String(txErr?.message || '').startsWith('FS_BEGIN_TX_FAILED')) {
        for (const plan of toWrite) {
          await fsPatchDoc(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, plan.notificationId, {
            notificationId: plan.notificationId,
            dataEnv,
            eventId: plan.req.requestId,
            type: 'ctv_request_overdue_30m',
            kind: 'ctv_request_overdue_30m',
            audience: 'internal',
            internalOnly: true,
            requestId: plan.req.requestId,
            title: `Quá hạn 30 phút chưa phản hồi · ${plan.req.requestCode}`,
            message: sanitizeOpsText(
              `Yêu cầu ${plan.req.requestCode} của ${plan.req.ctvName} (${plan.req.hotelName}) đã chờ ${plan.req.overdueMinutes} phút chưa có Sales phản hồi.`,
              260
            ),
            targetEmail: plan.target.email,
            targetRole: plan.target.role,
            branchCode: plan.req.branchCode,
            actorEmail: actor.email,
            actorName: actor.name || actor.email,
            isRead: false,
            readBy: [],
            linkUrl: `/KLV?tab=ctv_requests&requestId=${encodeURIComponent(plan.req.requestId)}`,
            createdAt: nowIso
          }, null, fetcher).catch(() => null);
          newlyNotifiedManagerSet.add(plan.target.email);
        }
      } else {
        throw txErr;
      }
    }
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    overdueCount: overdueRequests.length,
    notifiedManagerIds: Array.from(newlyNotifiedManagerSet),
    overdueRequestCodes,
    newlyNotifiedCount: missingPlans.length,
    alreadyNotifiedCount: existingNotifIds.size
  }, 200, corsHeaders);
}

/* ==================== 7. RESPOND CTV INQUIRY ==================== */
export async function handleRespondCtvInquiry(env, saToken, actor, body, config, fetcher, corsHeaders, { waitUntil = null } = {}) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const requestId = cleanOpsDocId(body?.requestId || body?.sourceCtvRequestId || '', 128);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED', message: 'Thiếu mã yêu cầu hỏi phòng (requestId).' }, 400, corsHeaders);
  }
  const rawResult = String(body?.result || body?.inquiryResult || '').trim().toUpperCase();
  if (!Object.prototype.hasOwnProperty.call(INQUIRY_RESULT_LABELS, rawResult)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_INQUIRY_RESULT', message: 'Kết quả kiểm phòng chỉ nhận: CON_PHONG, HET_PHONG hoặc CO_THAY_DOI.' },
      400,
      corsHeaders
    );
  }
  const resultLabel = INQUIRY_RESULT_LABELS[rawResult];
  const note = sanitizeOpsText(body?.note || body?.responseNote || '', 1000);
  const nowIso = new Date().toISOString();
  const pilotRespDocId = buildPilotInquiryResponseDocId(requestId);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveCtvRequestDocInTx(tx, env, dataEnv, requestId);
    if (!resolvedReq.exists || !resolvedReq.docData) {
      throw Object.assign(new Error('CTV_REQUEST_NOT_FOUND'), { status: 404, code: 'CTV_REQUEST_NOT_FOUND' });
    }
    const ctvReq = resolvedReq.docData;

    if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, {
        ...ctvReq,
        inquiryResult: rawResult,
        inquiryResultLabel: resultLabel,
        inquiryNote: note,
        inquiryRespondedBy: actor.email,
        inquiryRespondedByName: actor.name,
        inquiryRespondedAt: nowIso,
        status: 'Đã kiểm phòng',
        updatedAt: nowIso
      });
    } else if (dataEnv === 'live') {
      const liveInqPatch = {
        inquiryResult: rawResult,
        inquiryResultLabel: resultLabel,
        inquiryNote: note,
        inquiryRespondedBy: actor.email,
        inquiryRespondedByName: actor.name,
        inquiryRespondedAt: nowIso,
        status: 'Đã kiểm phòng',
        updatedAt: nowIso
      };
      tx.set('portal_orders', requestId, liveInqPatch, { updateMask: Object.keys(liveInqPatch) });
    } else {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotRespDocId, {
        responseId: pilotRespDocId,
        requestId,
        dataEnv: 'pilot',
        action: 'respond_ctv_inquiry',
        inquiryResult: rawResult,
        inquiryResultLabel: resultLabel,
        inquiryNote: note,
        inquiryRespondedBy: actor.email,
        inquiryRespondedByName: actor.name,
        inquiryRespondedAt: nowIso,
        status: 'Đã kiểm phòng',
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }

    const ctvEmail = normalizeEmail(ctvReq.ctvEmail || '');
    const hotelLabel = sanitizeOpsText(ctvReq.hotelName || 'Khách sạn', 100);
    const notif = writeDeterministicNotificationInTx(tx, {
      dataEnv,
      eventId: requestId,
      recipientKey: ctvEmail || cleanOpsDocId(ctvReq.ctvUid || 'ctv', 64),
      eventType: 'ctv_inquiry_response',
      targetEmail: ctvEmail,
      targetRole: 'ctv',
      audience: 'ctv',
      internalOnly: false,
      requestId,
      title: `Phản hồi kiểm phòng: ${resultLabel}`,
      message: sanitizeOpsText(`${hotelLabel} — ${resultLabel}${note ? `: ${note}` : ''}`, 240),
      linkUrl: '/?tab=ctv-requests',
      actor,
      nowIso
    });
    const notificationId = notif?.notificationId || '';

    appendOpsAuditInTx(tx, {
      actor,
      action: 'respond_ctv_inquiry',
      entityType: 'ctv_request',
      entityId: requestId,
      dataEnv,
      detail: {
        requestId,
        sourceCollection: resolvedReq.sourceCollection,
        result: rawResult,
        resultLabel,
        note,
        notificationId,
        orderCodeCreated: false
      }
    });

    return {
      dataEnv,
      requestId,
      result: rawResult,
      resultLabel,
      note,
      status: 'Đã kiểm phòng',
      respondedBy: actor.email,
      respondedAt: nowIso,
      notificationId,
      orderCodeCreated: false,
      _notifyMeta: {
        requestCode: sanitizeOpsText(ctvReq.shortCode || ctvReq.requestCode || requestId, 48),
        ctvEmail,
        ctvUid: cleanOpsDocId(ctvReq.ctvUid || '', 128),
        ctvName: sanitizeOpsText(ctvReq.ctvName || ctvReq.guestRepName || ctvReq.name || '', 100),
        hotelLabel,
        linkedOrderCode: sanitizeOpsText(ctvReq.linkedOrderCode || ctvReq.linkedOpsOrderCode || '', 48),
        sourceType: String(ctvReq.sourceType || (ctvReq.ctvUid ? 'CTV' : 'RETAIL')).toUpperCase()
      }
    };
  }, { fetcher });

  const { _notifyMeta, ...publicTxOut } = txOut;
  let deliveryLog = null;
  if (_notifyMeta?.ctvEmail || _notifyMeta?.ctvUid) {
    const rawSrc = _notifyMeta.sourceType === 'RETAIL' ? 'guest' : 'ctv';
    const dispatchRes = await dispatchCtvRequest3ChannelNotification(
      env,
      saToken,
      {
        dataEnv,
        config,
        eventKind: 'replied',
        eventId: cleanOpsDocId(`${requestId}_inq_${rawResult}`, 64),
        requestId,
        shortCode: _notifyMeta.requestCode || requestId,
        sourceType: rawSrc,
        pushSourceType: rawSrc,
        serviceTitle: _notifyMeta.hotelLabel || 'Khách sạn',
        hotelName: _notifyMeta.hotelLabel || 'Khách sạn',
        summaryText: `${_notifyMeta.hotelLabel || 'Khách sạn'} — ${resultLabel}${note ? `: ${note}` : ''}`,
        linkedOrderCode: _notifyMeta.linkedOrderCode || '',
        recipient: {
          uid: _notifyMeta.ctvUid || '',
          email: _notifyMeta.ctvEmail || '',
          name: _notifyMeta.ctvName || ''
        },
        includeFounderRole: false,
        skipBellWrite: Boolean(publicTxOut.notificationId),
        actorEmail: actor.email || '',
        actorName: actor.name || 'Sales Times Travel',
        pushActorName: actor.name || 'Sales Times Travel',
        nowIso
      },
      { fetcher, waitUntil }
    ).catch(() => null);
    deliveryLog = dispatchRes?.deliveryLog || null;
  }

  return jsonResponse({
    ok: true,
    ...publicTxOut,
    ...(deliveryLog ? { deliveryLog } : {})
  }, 200, corsHeaders);
}

/* ==================== 8. SUPPORT TICKET ACTIONS ==================== */
export async function handleSupportTicketAction(env, saToken, actor, body, config, mode, fetcher, corsHeaders) {
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const requestId = cleanOpsDocId(body?.requestId || body?.requestCode || body?.ticketId || '', 128);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED', message: 'Thiếu mã yêu cầu hỗ trợ (requestId).' }, 400, corsHeaders);
  }
  const publicReplyText = sanitizeOpsText(body?.publicReply ?? body?.replyText ?? body?.reply ?? body?.message ?? body?.note ?? '', 2000);
  const internalNoteText = sanitizeOpsText(body?.internalNote ?? '', 2000);
  if (mode === 'respond' && !publicReplyText && !internalNoteText) {
    return jsonResponse(
      { ok: false, error: 'REPLY_CONTENT_REQUIRED', message: 'Vui lòng nhập nội dung phản hồi hoặc ghi chú nội bộ.' },
      400,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, 'portal_support_requests', requestId);
    const snapMap = await tx.batchGet([docName]);
    const snap = snapMap.get(docName);
    if (!snap?.exists || !snap.data) {
      throw Object.assign(new Error('SUPPORT_TICKET_NOT_FOUND'), { status: 404, code: 'SUPPORT_TICKET_NOT_FOUND' });
    }
    const cur = snap.data;
    if (!isSupportRequestInEnv(cur, dataEnv)) {
      throw Object.assign(new Error('SUPPORT_TICKET_NOT_FOUND'), { status: 404, code: 'SUPPORT_TICKET_NOT_FOUND' });
    }
    const ticketEnv = normalizeSupportRequestEnv(cur);

    const publicReplies = Array.isArray(cur.publicReplies) ? cur.publicReplies.slice() : [];
    const internalNotes = Array.isArray(cur.internalNotes) ? cur.internalNotes.slice() : [];
    let nextStatus = String(cur.status || 'NEW').toUpperCase();
    let nextStatusLabel = String(cur.statusLabel || 'Mới nhận');
    let claimedByEmail = normalizeEmail(cur.claimedByEmail || cur.claimedBySalesEmail || '');
    let claimedByName = sanitizeOpsText(cur.claimedByName || cur.claimedBySalesName || '', 80);
    let claimedAt = String(cur.claimedAt || '');
    const assignedOwnerEmail = normalizeEmail(cur.assignedOwnerEmail || cur.assignedSalesEmail || '');
    const existingOwner = claimedByEmail || assignedOwnerEmail;
    const canActSupport = Boolean(
      isSupportVisibleToActor(cur, actor)
      || (!existingOwner && (actor.isSales || actor.isOperator))
    );
    let ctvNotif = null;

    if (mode === 'claim') {
      if (existingOwner && existingOwner !== actor.email) {
        const ownerName = claimedByName || sanitizeOpsText(cur.assignedOwnerName || cur.assignedSalesName || existingOwner || 'Sales khác', 80);
        throw Object.assign(
          new Error(`Yêu cầu đã được ${ownerName} tiếp nhận.`),
          {
            status: 409,
            code: 'ALREADY_CLAIMED_BY_SALES',
            extra: {
              claimedByName: ownerName,
              claimedByEmail: existingOwner,
              claimedBySalesEmail: existingOwner,
              claimedAt
            }
          }
        );
      }
      if (!claimedByEmail) {
        claimedByEmail = actor.email;
        claimedByName = actor.name || actor.email;
        claimedAt = nowIso;
      }
      if (nextStatus === 'NEW') {
        nextStatus = 'IN_PROGRESS';
        nextStatusLabel = 'Đang xử lý';
      }
    } else if (mode === 'respond') {
      if (!canActSupport) {
        throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
      }
      if (!claimedByEmail) {
        claimedByEmail = actor.email;
        claimedByName = actor.name || actor.email;
        claimedAt = nowIso;
      }
      if (nextStatus === 'NEW') {
        nextStatus = 'IN_PROGRESS';
        nextStatusLabel = 'Đang xử lý';
      }
      if (publicReplyText) {
        const replyId = `rep_${publicReplies.length + 1}`;
        publicReplies.push({
          replyId,
          body: publicReplyText,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          createdAt: nowIso
        });
        const ctvEmail = normalizeEmail(cur.ctvEmail || cur.email || '');
        if (ctvEmail || cur.ctvUid) {
          ctvNotif = writeDeterministicNotificationInTx(tx, {
            dataEnv: ticketEnv,
            eventId: `${requestId}_${replyId}`,
            recipientKey: ctvEmail || cleanOpsDocId(cur.ctvUid || 'ctv', 64),
            eventType: 'ctv_support_reply',
            targetEmail: ctvEmail,
            targetRole: 'ctv',
            audience: 'ctv',
            internalOnly: false,
            requestId,
            title: `Phản hồi yêu cầu ${cur.shortCode || cur.requestCode || requestId}`,
            message: sanitizeOpsText(`${actor.name || 'Times Travel'}: ${publicReplyText}`, 240),
            linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
            actor,
            nowIso
          });
        }
      }
      if (internalNoteText) {
        internalNotes.push({
          noteId: `int_${internalNotes.length + 1}`,
          body: internalNoteText,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          internalOnly: true,
          createdAt: nowIso
        });
      }
    } else if (mode === 'resolve') {
      if (!canActSupport) {
        throw Object.assign(new Error('FORBIDDEN'), { status: 403, code: 'FORBIDDEN' });
      }
      if (!claimedByEmail) {
        claimedByEmail = actor.email;
        claimedByName = actor.name || actor.email;
        claimedAt = nowIso;
      }
      nextStatus = 'RESOLVED';
      nextStatusLabel = 'Đã xử lý';
      if (publicReplyText) {
        publicReplies.push({
          replyId: `rep_${publicReplies.length + 1}`,
          body: publicReplyText,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          createdAt: nowIso
        });
      }
      if (internalNoteText) {
        internalNotes.push({
          noteId: `int_${internalNotes.length + 1}`,
          body: internalNoteText,
          authorEmail: actor.email,
          authorName: actor.name || actor.email,
          authorRole: actor.staffRole || '',
          internalOnly: true,
          createdAt: nowIso
        });
      }
      const ctvEmail = normalizeEmail(cur.ctvEmail || cur.email || '');
      if (ctvEmail || cur.ctvUid) {
        ctvNotif = writeDeterministicNotificationInTx(tx, {
          dataEnv: ticketEnv,
          eventId: `${requestId}_resolved`,
          recipientKey: ctvEmail || cleanOpsDocId(cur.ctvUid || 'ctv', 64),
          eventType: 'ctv_support_resolved',
          targetEmail: ctvEmail,
          targetRole: 'ctv',
          audience: 'ctv',
          internalOnly: false,
          requestId,
          title: `Đã hoàn tất yêu cầu ${cur.shortCode || cur.requestCode || requestId}`,
          message: sanitizeOpsText(publicReplyText || 'Yêu cầu hỗ trợ của bạn đã được xử lý xong.', 240),
          linkUrl: `/?tab=ctv-requests&requestId=${encodeURIComponent(requestId)}`,
          actor,
          nowIso
        });
      }
    }

    const nextDoc = {
      ...cur,
      status: nextStatus,
      statusLabel: nextStatusLabel,
      claimedByEmail,
      claimedByName,
      claimedAt,
      publicReplies,
      internalNotes,
      ...(mode === 'resolve' ? { resolvedByEmail: actor.email, resolvedByName: actor.name || actor.email, resolvedAt: nowIso } : {}),
      updatedAt: nowIso,
      updatedBy: actor.email
    };
    tx.set('portal_support_requests', requestId, nextDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: `${mode}_support_ticket`,
      entityType: 'support_ticket',
      entityId: requestId,
      dataEnv: ticketEnv,
      detail: {
        requestId,
        status: nextStatus,
        hasPublicReply: Boolean(publicReplyText),
        hasInternalNote: Boolean(internalNoteText),
        ctvNotificationId: ctvNotif?.notificationId || ''
      }
    });

    return {
      dataEnv: ticketEnv,
      requestId,
      requestCode: nextDoc.shortCode || nextDoc.requestCode || requestId,
      status: nextStatus,
      statusLabel: nextStatusLabel,
      ticket: nextDoc,
      ctvNotificationId: ctvNotif?.notificationId || '',
      ctvBellNotified: Boolean(ctvNotif?.notificationId)
    };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txOut }, 200, corsHeaders);
}

/* ==================== 9. CTV SELF READ (ZERO-LEAK) ==================== */
export async function handleCtvSelfReadRequests(request, env, body, action, fetcher, corsHeaders) {
  const auth = await verifyStrictFirebaseBearer(request, env, { fetcher, bypassLockCache: true });
  if (!auth.ok) {
    const errHeaders = auth.clearCookieHeader ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader } : corsHeaders;
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
  }
  const saToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  const config = await loadOpsSystemConfig(env, saToken, fetcher);
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const primaryCollection = dataEnv === 'pilot'
    ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS
    : 'portal_orders';

  const [listedPrimary, listedSupport] = await Promise.all([
    fsListCollection(env, saToken, primaryCollection, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, 'portal_support_requests', { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  const myUid = String(auth.uid || '').trim();
  const myEmail = normalizeEmail(auth.email || '');
  const targetId = cleanOpsDocId(body?.requestId || body?.requestCode || '', 128);
  const limit = Math.min(200, Math.max(1, Math.floor(Number(body?.limit) || 100)));

  const safeList = [];
  for (const doc of (Array.isArray(listedPrimary?.docs) ? listedPrimary.docs : [])) {
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (dataEnv === 'live' && (d.dataEnv === 'pilot' || d.isPilotTest === true)) continue;
    if (dataEnv === 'pilot' && d.dataEnv && !isSupportRequestInEnv(d, 'pilot')) continue;
    const rUid = String(d.ctvUid || '').trim();
    const rEmail = normalizeEmail(d.ctvEmail || d.email || '');
    if (!((myUid && rUid && rUid === myUid) || (myEmail && rEmail && rEmail === myEmail))) continue;
    const safe = projectCtvSafeRequestRecord({
      ...d,
      id: doc.id,
      requestId: d.requestId || doc.id,
      requestCode: d.shortCode || d.requestCode || doc.id,
      requestType: resolveCtvRequestType3(d, primaryCollection),
      dataEnv
    });
    if (safe) {
      const rawSrcType = String(d.sourceType || (d.ctvUid ? 'CTV' : 'RETAIL')).trim().toUpperCase();
      safe.sourceType = rawSrcType === 'RETAIL' ? 'RETAIL' : 'CTV';
      safe.sourceLabel = sanitizeOpsText(d.sourceLabel || (safe.sourceType === 'RETAIL' ? 'Khách lẻ' : 'CTV'), 40);
      safe.customerConfirmed = Boolean(d.customerConfirmed === true || d.customerConfirmedAt || d.status === CTV_CUSTOMER_CONFIRMED_STATUS);
      safe.customerConfirmedAt = String(d.customerConfirmedAt || '');
      safeList.push(safe);
    }
  }
  for (const doc of (Array.isArray(listedSupport?.docs) ? listedSupport.docs : [])) {
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (!isSupportRequestInEnv(d, dataEnv)) continue;
    const rUid = String(d.ctvUid || '').trim();
    const rEmail = normalizeEmail(d.ctvEmail || d.email || '');
    if (!((myUid && rUid && rUid === myUid) || (myEmail && rEmail && rEmail === myEmail))) continue;
    const safe = projectCtvSafeRequestRecord({
      ...d,
      id: doc.id,
      requestId: d.requestId || doc.id,
      requestCode: d.shortCode || d.requestCode || doc.id,
      requestType: resolveCtvRequestType3(d, 'portal_support_requests'),
      dataEnv: normalizeSupportRequestEnv(d)
    });
    if (safe) {
      const rawSrcType = String(d.sourceType || (d.ctvUid ? 'CTV' : 'RETAIL')).trim().toUpperCase();
      safe.sourceType = rawSrcType === 'RETAIL' ? 'RETAIL' : 'CTV';
      safe.sourceLabel = sanitizeOpsText(d.sourceLabel || (safe.sourceType === 'RETAIL' ? 'Khách lẻ' : 'CTV'), 40);
      safe.customerConfirmed = Boolean(d.customerConfirmed === true || d.customerConfirmedAt || d.status === CTV_CUSTOMER_CONFIRMED_STATUS);
      safe.customerConfirmedAt = String(d.customerConfirmedAt || '');
      safeList.push(safe);
    }
  }

  safeList.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(b.requestId || '').localeCompare(String(a.requestId || '')));

  if (action === 'ctv_request_detail' || action === 'get_my_ctv_request') {
    const found = safeList.find((r) => r.requestId === targetId || r.id === targetId || r.requestCode === targetId);
    if (!found) {
      return jsonResponse({ ok: false, error: 'CTV_REQUEST_NOT_FOUND' }, 404, corsHeaders);
    }
    return jsonResponse({ ok: true, dataEnv, request: found }, 200, corsHeaders);
  }

  const sliced = safeList.slice(0, limit);
  return jsonResponse({ ok: true, dataEnv, items: sliced, requests: sliced, total: sliced.length }, 200, corsHeaders);
}

/* ==================== 10. FOUNDER-ONLY CTV REPLY TEMPLATES (M04.3) ==================== */
export async function handleGetCtvReplyTemplates(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const docId = buildCtvReplyTemplatesDocId(dataEnv);
  const doc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, docId, fetcher).catch(() => null);
  const stored = doc?.data?.templates && typeof doc.data.templates === 'object' ? doc.data.templates : {};
  const templates = {
    available: sanitizeOpsText(stored.available || DEFAULT_CTV_REPLY_TEMPLATES.available, 2000),
    sold_out: sanitizeOpsText(stored.sold_out || DEFAULT_CTV_REPLY_TEMPLATES.sold_out, 2000),
    changed: sanitizeOpsText(stored.changed || DEFAULT_CTV_REPLY_TEMPLATES.changed, 2000)
  };
  return jsonResponse({
    ok: true,
    dataEnv,
    docId,
    templates,
    canEdit: isFounderOrAllRequestsViewer(actor),
    updatedAt: String(doc?.data?.updatedAt || ''),
    updatedBy: String(doc?.data?.updatedBy || '')
  }, 200, corsHeaders);
}

export async function handleSaveCtvReplyTemplates(env, saToken, actor, body, config, fetcher, corsHeaders) {
  if (!isFounderOrAllRequestsViewer(actor)) {
    return jsonResponse({
      ok: false,
      error: 'FOUNDER_ONLY_TEMPLATES',
      message: 'Chỉ Founder mới có quyền chỉnh sửa kịch bản phản hồi CTV chung.'
    }, 403, corsHeaders);
  }
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawTemplates = body?.templates && typeof body.templates === 'object' ? body.templates : {};
  const templates = {
    available: sanitizeOpsText(rawTemplates.available ?? DEFAULT_CTV_REPLY_TEMPLATES.available, 2000),
    sold_out: sanitizeOpsText(rawTemplates.sold_out ?? DEFAULT_CTV_REPLY_TEMPLATES.sold_out, 2000),
    changed: sanitizeOpsText(rawTemplates.changed ?? DEFAULT_CTV_REPLY_TEMPLATES.changed, 2000)
  };
  if (!templates.available || !templates.sold_out || !templates.changed) {
    return jsonResponse({
      ok: false,
      error: 'TEMPLATE_TEXT_REQUIRED',
      message: 'Cần nhập đầy đủ 3 mẫu kịch bản: Còn phòng, Hết phòng và Có thay đổi.'
    }, 400, corsHeaders);
  }
  const docId = buildCtvReplyTemplatesDocId(dataEnv);
  const nowIso = new Date().toISOString();

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, docId, {
      docId,
      dataEnv,
      templates,
      updatedBy: actor.email,
      updatedByName: actor.name || actor.email,
      updatedAt: nowIso
    });
    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_ctv_reply_templates',
      entityType: 'system_config',
      entityId: docId,
      dataEnv,
      detail: { docId, keys: Object.keys(templates) }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv,
    docId,
    templates,
    updatedAt: nowIso,
    updatedBy: actor.email
  }, 200, corsHeaders);
}

/* ==================== 11. CHUNKED BACKFILL SHORT CODES GIA/HT/BS (M04.1) ==================== */
export async function handleBackfillCtvRequestShortCodes(env, saToken, actor, body, config, fetcher, corsHeaders) {
  if (!isFounderOrAllRequestsViewer(actor)) {
    return jsonResponse({
      ok: false,
      error: 'FOUNDER_ONLY_BACKFILL',
      message: 'Chỉ Founder mới có quyền chạy cấp hồi tố mã ngắn GIA/HT/BS.'
    }, 403, corsHeaders);
  }
  const dataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const dryRun = body?.dryRun !== false;
  const chunkSize = Math.max(1, Math.min(25, Math.floor(Number(body?.chunkSize) || 15)));
  const cursor = String(body?.cursor || body?.lastDocId || '').trim();
  const primaryCollection = dataEnv === 'pilot'
    ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS
    : 'portal_orders';

  const [listedPrimary, listedSupport, cGiaDoc, cHtDoc, cBsDoc] = await Promise.all([
    fsListCollection(env, saToken, primaryCollection, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, 'portal_support_requests', { pageSize: 500 }, fetcher).catch(() => ({ docs: [] })),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.COUNTERS, buildCtvShortCodeCounterId(dataEnv, 'GIA'), fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.COUNTERS, buildCtvShortCodeCounterId(dataEnv, 'HT'), fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.COUNTERS, buildCtvShortCodeCounterId(dataEnv, 'BS'), fetcher).catch(() => null)
  ]);

  const allCandidates = [];
  for (const doc of (Array.isArray(listedPrimary?.docs) ? listedPrimary.docs : [])) {
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (dataEnv === 'live' && (d.dataEnv === 'pilot' || d.isPilotTest === true)) continue;
    if (dataEnv === 'pilot' && d.dataEnv && d.dataEnv !== 'pilot' && d.isPilotTest !== true) continue;
    allCandidates.push({ collection: primaryCollection, id: doc.id, data: d });
  }
  for (const doc of (Array.isArray(listedSupport?.docs) ? listedSupport.docs : [])) {
    const d = doc?.data && typeof doc.data === 'object' ? doc.data : {};
    if (d.isDeleted === true) continue;
    if (!isSupportRequestInEnv(d, dataEnv)) continue;
    allCandidates.push({ collection: 'portal_support_requests', id: doc.id, data: d });
  }

  // Sort globally by createdAt ascending (chronological backfill per M04.1)
  allCandidates.sort((a, b) => (
    String(a.data?.createdAt || '').localeCompare(String(b.data?.createdAt || ''))
    || String(a.id || '').localeCompare(String(b.id || ''))
  ));

  const seqByPrefix = {
    GIA: Math.max(0, Math.floor(Number(cGiaDoc?.data?.currentSeq) || 0)),
    HT: Math.max(0, Math.floor(Number(cHtDoc?.data?.currentSeq) || 0)),
    BS: Math.max(0, Math.floor(Number(cBsDoc?.data?.currentSeq) || 0))
  };

  // Detect any already-assigned shortCodes to avoid collisions and keep counters monotonic
  for (const cand of allCandidates) {
    const existingCode = String(cand.data?.shortCode || '').trim().toUpperCase();
    const m = /^(GIA|HT|BS)(\d{4,})$/.exec(existingCode);
    if (m) {
      const pfx = m[1];
      const num = Number(m[2]);
      if (num > seqByPrefix[pfx]) seqByPrefix[pfx] = num;
    }
  }

  const needsBackfill = allCandidates.filter((c) => !CTV_REQUEST_SHORT_CODE_RE.test(String(c.data?.shortCode || '').trim().toUpperCase()));
  let startIdx = 0;
  if (cursor) {
    const foundIdx = needsBackfill.findIndex((c) => `${c.collection}/${c.id}` === cursor || c.id === cursor);
    if (foundIdx >= 0) startIdx = foundIdx + 1;
  }
  const batch = needsBackfill.slice(startIdx, startIdx + chunkSize);
  const nextCursor = (startIdx + batch.length) < needsBackfill.length && batch.length > 0
    ? `${batch[batch.length - 1].collection}/${batch[batch.length - 1].id}`
    : '';

  const assignments = [];
  for (const item of batch) {
    const reqType = resolveCtvRequestType3(item.data, item.collection);
    // Merge urgent_support into HT; better_price into GIA; add_price into BS
    const pfx = resolveCtvRequestShortPrefix({ ...item.data, requestType: reqType, sourceCollection: item.collection });
    seqByPrefix[pfx] += 1;
    const shortCode = formatCtvRequestShortCode(pfx, seqByPrefix[pfx]);
    assignments.push({
      collection: item.collection,
      requestId: item.id,
      legacyRequestId: sanitizeOpsText(item.data?.legacyRequestId || item.data?.requestCode || item.id, 80),
      createdAt: String(item.data?.createdAt || ''),
      shortPrefix: pfx,
      shortCode
    });
  }

  if (!dryRun && assignments.length > 0) {
    const nowIso = new Date().toISOString();
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const counterIds = ['GIA', 'HT', 'BS'].map((pfx) => ({
        pfx,
        id: buildCtvShortCodeCounterId(dataEnv, pfx),
        docName: fsDocName(env, OPS_COLLECTIONS.COUNTERS, buildCtvShortCodeCounterId(dataEnv, pfx))
      }));
      const cMap = await tx.batchGet(counterIds.map((c) => c.docName));

      for (const a of assignments) {
        const patch = {
          shortCode: a.shortCode,
          shortPrefix: a.shortPrefix,
          requestCode: a.shortCode,
          legacyRequestId: a.legacyRequestId,
          updatedAt: nowIso
        };
        tx.set(a.collection, a.requestId, patch, { updateMask: Object.keys(patch) });
      }
      for (const c of counterIds) {
        const curSeq = Math.max(0, Math.floor(Number(cMap.get(c.docName)?.data?.currentSeq) || 0));
        const nextSeq = Math.max(curSeq, seqByPrefix[c.pfx]);
        if (nextSeq > curSeq) {
          tx.set(OPS_COLLECTIONS.COUNTERS, c.id, {
            counterId: c.id,
            dataEnv,
            prefix: c.pfx,
            startNumber: 1,
            currentSeq: nextSeq,
            neverResetYearly: true,
            updatedAt: nowIso
          });
        }
      }
      appendOpsAuditInTx(tx, {
        actor,
        action: 'backfill_ctv_request_short_codes',
        entityType: 'ctv_requests_backfill',
        entityId: `${dataEnv}_${Date.now()}`,
        dataEnv,
        detail: { count: assignments.length, counters: seqByPrefix }
      });
    }, { fetcher });
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    dryRun,
    totalScanned: allCandidates.length,
    totalPendingBackfill: needsBackfill.length,
    processedCount: assignments.length,
    remainingCount: Math.max(0, needsBackfill.length - (startIdx + batch.length)),
    nextCursor,
    countersAfter: seqByPrefix,
    assignments
  }, 200, corsHeaders);
}

/* ==================== 12. M34.01 PUBLIC TRACK, CONFIRM & 2-WAY REPLY ==================== */

function projectPublicTrackSafeRequest(rawDoc = {}, requestId = '') {
  const base = projectCtvSafeRequestRecord({
    ...rawDoc,
    id: requestId || rawDoc.id || rawDoc.requestId || '',
    requestId: rawDoc.requestId || requestId || rawDoc.id || '',
    requestCode: rawDoc.shortCode || rawDoc.requestCode || requestId || rawDoc.id || ''
  }) || {};
  const rawSourceType = String(rawDoc.sourceType || (rawDoc.ctvUid ? 'CTV' : 'RETAIL')).trim().toUpperCase();
  const sourceType = rawSourceType === 'RETAIL' ? 'RETAIL' : 'CTV';
  const sourceLabel = sanitizeOpsText(rawDoc.sourceLabel || (sourceType === 'RETAIL' ? 'Khách lẻ' : 'CTV'), 40);
  const rawReplies = Array.isArray(rawDoc.publicReplies) ? rawDoc.publicReplies : [];
  const allowedReplyRoles = new Set(['ctv', 'customer', 'guest', 'staff']);
  const safeReplies = rawReplies
    .filter((entry) => entry && typeof entry === 'object' && entry.internalOnly !== true && entry.isInternal !== true && entry.visibleToCtv !== false)
    .map((entry) => {
      const rawAuthorRole = String(entry.authorRole || '').trim().toLowerCase();
      const rawSenderType = String(entry.senderType || entry.senderRole || entry.role || '').trim().toLowerCase();
      const authorRole = allowedReplyRoles.has(rawAuthorRole)
        ? rawAuthorRole
        : (rawAuthorRole === 'retail' || rawAuthorRole === 'client'
          ? 'guest'
          : (allowedReplyRoles.has(rawSenderType)
            ? rawSenderType
            : (rawSenderType === 'retail' || rawSenderType === 'client' ? 'guest' : 'staff')));
      const senderType = allowedReplyRoles.has(rawSenderType)
        ? rawSenderType
        : (rawSenderType === 'retail' || rawSenderType === 'client'
          ? 'customer'
          : authorRole);
      const isCustomerSide = authorRole !== 'staff' || senderType !== 'staff';
      return {
        replyId: sanitizeOpsText(entry.replyId || '', 64),
        body: sanitizeOpsText(entry.body || entry.message || '', 2000),
        authorRole: sanitizeOpsText(authorRole, 24),
        senderType: sanitizeOpsText(senderType, 24),
        authorName: sanitizeOpsText(entry.authorName || (isCustomerSide ? 'Khách hàng' : 'Times Travel'), 80),
        createdAt: String(entry.createdAt || '')
      };
    });
  const statusStr = sanitizeOpsText(rawDoc.status || rawDoc.statusLabel || 'Mới nhận', 80);
  const linkedCode = cleanOpsDocId(rawDoc.linkedOrderCode || rawDoc.linkedOpsOrderCode || '', 48).toUpperCase();
  const isClosed = Boolean(
    rawDoc.markedDone === true
    || linkedCode
    || /^(?:đã hủy|hoàn thành|đã xử lý|cancelled|closed|resolved|done)$/i.test(statusStr)
  );
  const isAlreadyConfirmed = Boolean(
    rawDoc.customerConfirmed === true
    || statusStr === CTV_CUSTOMER_CONFIRMED_STATUS
  );
  return {
    ...base,
    id: requestId || rawDoc.id || rawDoc.requestId || '',
    requestId: rawDoc.requestId || requestId || rawDoc.id || '',
    requestCode: sanitizeOpsText(rawDoc.shortCode || rawDoc.requestCode || requestId || rawDoc.id || '', 48),
    status: statusStr,
    statusLabel: sanitizeOpsText(rawDoc.statusLabel || statusStr, 80),
    sourceType,
    sourceLabel,
    hotelName: sanitizeOpsText(rawDoc.hotelName || rawDoc.productTitle || rawDoc.title || '', 160),
    productTitle: sanitizeOpsText(rawDoc.productTitle || rawDoc.hotelName || rawDoc.title || '', 160),
    roomName: sanitizeOpsText(rawDoc.roomName || rawDoc.roomSummary || '', 160),
    checkIn: sanitizeOpsText(rawDoc.checkIn || rawDoc.fromDate || '', 24),
    checkOut: sanitizeOpsText(rawDoc.checkOut || rawDoc.toDate || '', 24),
    useDate: sanitizeOpsText(rawDoc.useDate || '', 32),
    stayDates: sanitizeOpsText(rawDoc.stayDates || '', 64),
    roomsCount: Math.max(0, Math.floor(Number(rawDoc.roomsCount || rawDoc.rooms || 0) || 0)),
    adults: Math.max(0, Math.floor(Number(rawDoc.adults || 0) || 0)),
    children: Math.max(0, Math.floor(Number(rawDoc.children || 0) || 0)),
    totalVnd: Number.isFinite(Number(rawDoc.totalVnd)) && Number(rawDoc.totalVnd) > 0 ? Math.round(Number(rawDoc.totalVnd)) : null,
    priceDisplay: sanitizeOpsText(rawDoc.priceDisplay || '', 60),
    quoteCode: cleanOpsDocId(rawDoc.quoteCode || rawDoc.sourceQuoteCode || '', 48).toUpperCase(),
    summary: sanitizeOpsText(rawDoc.summary || rawDoc.notes || rawDoc.message || '', 1000),
    assignedSalesName: sanitizeOpsText(rawDoc.assignedSalesName || rawDoc.ownerLabel || 'Times Travel', 80),
    publicReplies: safeReplies,
    customerConfirmed: isAlreadyConfirmed,
    customerConfirmedAt: String(rawDoc.customerConfirmedAt || ''),
    canConfirm: !isClosed && !isAlreadyConfirmed,
    createdAt: String(rawDoc.createdAt || ''),
    updatedAt: String(rawDoc.updatedAt || '')
  };
}

function resolveNotificationRecipientFromRequestDoc(docData = {}) {
  const claimedEmail = normalizeEmail(docData.claimedBySalesEmail || docData.claimedByEmail || '');
  const assignedEmail = normalizeEmail(docData.assignedSalesEmail || docData.assignedOwnerEmail || docData.salesEmail || '');
  const targetEmail = claimedEmail || assignedEmail;
  const targetStaffId = normalizeCanonicalStaffId(
    (claimedEmail ? docData.claimedBySalesStaffId : '')
    || docData.assignedSalesStaffId
    || docData.ownerStaffId
    || ''
  );
  const targetUid = String(docData.assignedSalesUid || docData.claimedBySalesUid || '').trim();
  const targetName = sanitizeOpsText(
    (claimedEmail ? (docData.claimedBySalesName || docData.claimedByName) : '')
    || docData.assignedSalesName
    || docData.ownerLabel
    || '',
    80
  );
  const unassigned = !targetEmail && !targetStaffId && !targetUid;
  return {
    recipient: {
      uid: targetUid,
      email: unassigned ? SUPER_ADMIN_EMAIL : targetEmail,
      staffId: targetStaffId,
      name: targetName || (unassigned ? 'Founder' : targetEmail),
      branchCode: sanitizeOpsText(docData.branchCode || '', 24)
    },
    includeFounderRole: unassigned || docData.routedToFounder === true
  };
}

async function resolvePublicOrCtvCallerAuth(request, env, body, { fetcher = fetch, requireRateLimitKind = 'read' } = {}) {
  const ip = getClientIp(request);
  const ipHash = (await sha256HexEdge(ip)).slice(0, 24);
  const rlKey = requireRateLimitKind === 'write'
    ? `rl:pub_track_w:${ipHash}`
    : `rl:pub_track_r:${ipHash}`;
  const rl = await checkRateLimit(env?.TT_SEC_KV, rlKey, {
    maxAttempts: requireRateLimitKind === 'write' ? 20 : 30,
    windowSec: 600
  });
  if (!rl.allowed) {
    return {
      ok: false,
      status: 429,
      error: 'RATE_LIMITED',
      message: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.',
      retryAfter: '600'
    };
  }

  const rawTrackToken = String(body?.trackToken ?? body?.t ?? body?.token ?? '').trim();
  const authHdr = request?.headers?.get?.('Authorization') || '';

  if (rawTrackToken) {
    const tokenHash = await hashTrackToken(rawTrackToken);
    return {
      ok: true,
      mode: 'track_token',
      tokenHash,
      uid: '',
      email: '',
      name: sanitizeOpsText(body?.customerName || body?.guestName || body?.name || 'Khách hàng', 80),
      rlKey
    };
  }

  if (authHdr.startsWith('Bearer ')) {
    const auth = await verifyStrictFirebaseBearer(request, env, { fetcher, bypassLockCache: true });
    if (!auth.ok) {
      return {
        ok: false,
        status: auth.status || 401,
        error: auth.error || 'AUTH_REQUIRED',
        message: auth.message || 'Phiên đăng nhập không hợp lệ.',
        clearCookieHeader: auth.clearCookieHeader
      };
    }
    return {
      ok: true,
      mode: 'ctv_bearer',
      tokenHash: '',
      uid: String(auth.uid || '').trim(),
      email: normalizeEmail(auth.email || ''),
      name: sanitizeOpsText(auth.verified?.name || auth.email || 'CTV', 80),
      rlKey
    };
  }

  return {
    ok: false,
    status: 403,
    error: 'INVALID_TRACK_TOKEN',
    message: 'Thiếu mã xác thực theo dõi hồ sơ hoặc phiên đăng nhập.'
  };
}

function authorizeCallerAgainstRequestDoc(caller, docData) {
  if (!caller?.ok || !docData || typeof docData !== 'object') {
    return { ok: false, status: 403, error: 'INVALID_TRACK_TOKEN' };
  }
  if (caller.mode === 'track_token') {
    const storedHash = String(docData.publicTrackTokenHash || '').trim().toLowerCase();
    if (!storedHash || !caller.tokenHash || !timingSafeEqualStr(caller.tokenHash.toLowerCase(), storedHash)) {
      return {
        ok: false,
        status: 403,
        error: 'INVALID_TRACK_TOKEN',
        message: 'Đường dẫn theo dõi không hợp lệ hoặc đã hết hạn.'
      };
    }
    return { ok: true };
  }
  const docUid = String(docData.ctvUid || '').trim();
  const docEmail = normalizeEmail(docData.ctvEmail || docData.email || '');
  const uidMatch = Boolean(caller.uid && docUid && caller.uid === docUid);
  const emailMatch = Boolean(caller.email && docEmail && caller.email === docEmail);
  if (!uidMatch && !emailMatch) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message: 'Bạn không có quyền thao tác trên hồ sơ của người khác.'
    };
  }
  return { ok: true };
}

async function resolvePublicRequestIdAndCollection(env, saToken, dataEnv, rawIdOrCode, fetcher) {
  const cleanRaw = cleanOpsDocId(rawIdOrCode || '', 128);
  if (!cleanRaw) return '';
  // First check direct lookups across pilot/live collections
  const colsToTry = dataEnv === 'pilot'
    ? [OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, 'portal_orders', 'portal_support_requests']
    : ['portal_orders', 'portal_support_requests'];
  for (const col of colsToTry) {
    const direct = await fsGetDoc(env, saToken, col, cleanRaw, fetcher).catch(() => null);
    if (direct?.data) return cleanRaw;
  }
  // Scan by shortCode / requestCode across active collections
  const targetUpper = cleanRaw.toUpperCase();
  const targetNorm = parseUnifiedRequestCode(cleanRaw).normalized;
  const listedAll = await Promise.all(
    colsToTry.map((col) => fsListCollection(env, saToken, col, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })))
  );
  for (const res of listedAll) {
    for (const d of (res?.docs || [])) {
      const data = d?.data || {};
      const sc = String(data.shortCode || '').trim().toUpperCase();
      const rc = String(data.requestCode || '').trim().toUpperCase();
      if (sc === targetUpper || rc === targetUpper || String(d.id || '').toUpperCase() === targetUpper) {
        return cleanOpsDocId(d.id, 128);
      }
      if (targetNorm && parseUnifiedRequestCode(rc || d.id || '').normalized === targetNorm) {
        return cleanOpsDocId(d.id, 128);
      }
    }
  }
  return cleanRaw;
}

/**
 * M34.01: Secure guest/CTV read-only tracking endpoint (?track=<requestCode>&t=<rawToken>).
 * Zero internal leak (no NET, no internalNotes, no accountingNote, no publicTrackTokenHash).
 */
export async function handleGetPublicTrackRequest(request, env, body, fetcher = fetch, corsHeaders = {}, { nowMs = Date.now() } = {}) {
  const caller = await resolvePublicOrCtvCallerAuth(request, env, body, { fetcher, requireRateLimitKind: 'read' });
  if (!caller.ok) {
    const errHeaders = {
      ...corsHeaders,
      ...(caller.clearCookieHeader ? { 'Set-Cookie': caller.clearCookieHeader } : {}),
      ...(caller.retryAfter ? { 'Retry-After': caller.retryAfter } : {})
    };
    return jsonResponse({ ok: false, error: caller.error, message: caller.message || caller.error }, caller.status, errHeaders);
  }
  await recordRateLimitHit(env?.TT_SEC_KV, caller.rlKey, { windowSec: 600 }).catch(() => {});

  const rawId = cleanOpsDocId(body?.requestId || body?.requestCode || body?.track || '', 128);
  if (!rawId) {
    return jsonResponse({ ok: false, error: 'REQUEST_CODE_REQUIRED', message: 'Thiếu mã hồ sơ cần tra cứu.' }, 400, corsHeaders);
  }

  const saToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  const config = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
  const dataEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
  const requestId = await resolvePublicRequestIdAndCollection(env, saToken, dataEnv, rawId, fetcher);

  let foundDoc = null;
  const colsToTry = dataEnv === 'pilot'
    ? [OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, 'portal_orders', 'portal_support_requests']
    : ['portal_orders', 'portal_support_requests'];
  for (const col of colsToTry) {
    const snap = await fsGetDoc(env, saToken, col, requestId, fetcher).catch(() => null);
    if (snap?.data) {
      if (col === 'portal_orders') {
        if (dataEnv === 'live' && (snap.data.dataEnv === 'pilot' || snap.data.isPilotTest === true)) continue;
        if (dataEnv === 'pilot' && String(snap.data.dataEnv || '').toLowerCase() === 'live') continue;
      }
      if (col === 'portal_support_requests' && !isSupportRequestInEnv(snap.data, dataEnv)) continue;
      foundDoc = snap.data;
      break;
    }
  }

  if (!foundDoc || foundDoc.isDeleted === true) {
    const errCode = caller.mode === 'track_token' ? 'INVALID_TRACK_TOKEN' : 'CTV_REQUEST_NOT_FOUND';
    const errStatus = caller.mode === 'track_token' ? 403 : 404;
    return jsonResponse({ ok: false, error: errCode, message: 'Không tìm thấy hồ sơ hoặc đường dẫn theo dõi không hợp lệ.' }, errStatus, corsHeaders);
  }

  const authz = authorizeCallerAgainstRequestDoc(caller, foundDoc);
  if (!authz.ok) {
    return jsonResponse({ ok: false, error: authz.error, message: authz.message || authz.error }, authz.status, corsHeaders);
  }

  const safeReq = projectPublicTrackSafeRequest(foundDoc, requestId);
  return jsonResponse({
    ok: true,
    dataEnv,
    checkedAt: new Date(nowMs).toISOString(),
    request: safeReq
  }, 200, corsHeaders);
}

/**
 * M34.01: Customer/CTV confirms booking on EXISTING request (NEVER creates new request, NEVER auto-creates TIMESBK).
 * Idempotent by clientRequestId / alreadyConfirmed; fires 3-channel "KHÁCH CHỐT ĐƠN" | [Mã hồ sơ].
 */
export async function handleCtvConfirmRequest(
  request,
  env,
  body,
  fetcher = fetch,
  corsHeaders = {},
  { nowMs = Date.now(), waitUntil = null } = {}
) {
  const caller = await resolvePublicOrCtvCallerAuth(request, env, body, { fetcher, requireRateLimitKind: 'write' });
  if (!caller.ok) {
    const errHeaders = {
      ...corsHeaders,
      ...(caller.clearCookieHeader ? { 'Set-Cookie': caller.clearCookieHeader } : {}),
      ...(caller.retryAfter ? { 'Retry-After': caller.retryAfter } : {})
    };
    return jsonResponse({ ok: false, error: caller.error, message: caller.message || caller.error }, caller.status, errHeaders);
  }
  await recordRateLimitHit(env?.TT_SEC_KV, caller.rlKey, { windowSec: 600 }).catch(() => {});

  const rawId = cleanOpsDocId(body?.requestId || body?.requestCode || body?.track || '', 128);
  if (!rawId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED', message: 'Thiếu mã hồ sơ cần chốt đơn.' }, 400, corsHeaders);
  }
  const clientRequestId = cleanOpsDocId(body?.clientRequestId || body?.idempotencyKey || '', 80);
  const confirmNote = sanitizeOpsText(body?.note ?? body?.message ?? '', 1000);
  const nowIso = new Date(nowMs).toISOString();

  const saToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  const config = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
  const dataEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
  const requestId = await resolvePublicRequestIdAndCollection(env, saToken, dataEnv, rawId, fetcher);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId);
    if (!resolvedReq.exists || !resolvedReq.docData || resolvedReq.docData.isDeleted === true) {
      const code = caller.mode === 'track_token' ? 'INVALID_TRACK_TOKEN' : 'CTV_REQUEST_NOT_FOUND';
      throw Object.assign(new Error(code), { status: caller.mode === 'track_token' ? 403 : 404, code });
    }
    const cur = resolvedReq.docData;
    const authz = authorizeCallerAgainstRequestDoc(caller, cur);
    if (!authz.ok) {
      throw Object.assign(new Error(authz.message || authz.error), { status: authz.status, code: authz.error });
    }

    const reqCode = sanitizeOpsText(cur.shortCode || cur.requestCode || requestId, 48);
    const prevConfirmKeys = Array.isArray(cur.confirmIdempotencyKeys) ? cur.confirmIdempotencyKeys : [];
    const alreadyConfirmed = Boolean(
      (clientRequestId && prevConfirmKeys.includes(clientRequestId))
      || cur.customerConfirmed === true
      || String(cur.status || '').trim() === CTV_CUSTOMER_CONFIRMED_STATUS
    );
    if (alreadyConfirmed) {
      return {
        idempotentReplay: true,
        alreadyConfirmed: true,
        requestId,
        requestCode: reqCode,
        sourceCollection: resolvedReq.sourceCollection,
        docAfter: cur
      };
    }

    const nextConfirmKeys = clientRequestId
      ? Array.from(new Set([...prevConfirmKeys.slice(-19), clientRequestId]))
      : prevConfirmKeys;
    const publicReplies = Array.isArray(cur.publicReplies) ? cur.publicReplies.slice() : [];
    if (confirmNote) {
      publicReplies.push({
        replyId: `cust_confirm_${publicReplies.length + 1}`,
        body: confirmNote,
        senderType: caller.mode === 'ctv_bearer' ? 'ctv' : 'customer',
        authorEmail: caller.email || '',
        authorName: caller.name || cur.ctvName || cur.name || 'Khách hàng',
        authorRole: caller.mode === 'ctv_bearer' ? 'ctv' : 'guest',
        kind: 'customer_confirm',
        ...(clientRequestId ? { clientRequestId } : {}),
        visibleToCtv: true,
        createdAt: nowIso
      });
    }

    const patch = {
      status: CTV_CUSTOMER_CONFIRMED_STATUS,
      statusLabel: CTV_CUSTOMER_CONFIRMED_STATUS,
      customerConfirmed: true,
      customerConfirmedAt: nowIso,
      customerConfirmedBy: caller.email || caller.name || 'guest_track_token',
      confirmIdempotencyKeys: nextConfirmKeys,
      publicReplies,
      updatedAt: nowIso
    };
    const nextDoc = { ...cur, ...patch };
    const isPilotDocInPortalOrders = resolvedReq.sourceCollection === 'portal_orders'
      && (cur.dataEnv === 'pilot' || cur.isPilotTest === true);

    if (resolvedReq.sourceCollection === 'portal_support_requests') {
      tx.set('portal_support_requests', requestId, nextDoc);
    } else if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, nextDoc);
    } else if (dataEnv === 'live' || isPilotDocInPortalOrders) {
      tx.set('portal_orders', requestId, patch, { updateMask: Object.keys(patch) });
    } else {
      const pilotReplyDocId = buildPilotReplyOverlayDocId(requestId);
      const ovName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId);
      const ovMap = await tx.batchGet([ovName]);
      const existingOv = ovMap.get(ovName)?.exists ? ovMap.get(ovName).data : {};
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId, {
        ...existingOv,
        overlayId: pilotReplyDocId,
        requestId,
        dataEnv: 'pilot',
        ...patch
      });
    }

    return {
      idempotentReplay: false,
      alreadyConfirmed: false,
      requestId,
      requestCode: reqCode,
      sourceCollection: resolvedReq.sourceCollection,
      docAfter: nextDoc
    };
  }, { fetcher });

  let deliveryLog = null;
  if (!txOut.idempotentReplay) {
    const docAfter = txOut.docAfter || {};
    const { recipient, includeFounderRole } = resolveNotificationRecipientFromRequestDoc(docAfter);
    const rawSourceType = String(docAfter.sourceType || (docAfter.ctvUid ? 'CTV' : 'RETAIL')).toUpperCase();
    const bridgeSource = docAfter.quoteShareToken ? 'quote_share' : (rawSourceType === 'RETAIL' ? 'guest' : 'ctv');
    const confirmEventId = cleanOpsDocId(`${requestId}_confirm`, 64);
    const explicitConfirmCallerName = caller.mode === 'ctv_bearer'
      ? sanitizeOpsText(caller.name || '', 100)
      : sanitizeOpsText(body?.customerName || body?.guestName || body?.name || '', 100);
    const confirmCustomerName = sanitizeOpsText(
      docAfter.guestRepName || docAfter.guestName || (rawSourceType === 'RETAIL' ? docAfter.name : '') || explicitConfirmCallerName || docAfter.ctvName || '',
      100
    );
    const confirmHotelName = sanitizeOpsText(docAfter.hotelName || docAfter.productTitle || docAfter.title || '', 160);
    const confirmCheckIn = sanitizeOpsText(docAfter.checkIn || docAfter.fromDate || docAfter.useDate || '', 24);
    const confirmCheckOut = sanitizeOpsText(docAfter.checkOut || docAfter.toDate || '', 24);
    const confirmDateRange = (!confirmCheckIn && !confirmCheckOut) ? sanitizeOpsText(docAfter.stayDates || '', 64) : '';
    const dispatchRes = await dispatchCtvRequest3ChannelNotification(
      env,
      saToken,
      {
        dataEnv,
        config,
        eventKind: 'confirmed',
        eventId: confirmEventId,
        requestId,
        shortCode: txOut.requestCode,
        sourceType: bridgeSource,
        pushSourceType: rawSourceType === 'RETAIL' ? 'guest' : 'ctv',
        serviceTitle: confirmHotelName || 'Yêu cầu dịch vụ',
        hotelName: confirmHotelName,
        checkIn: confirmCheckIn,
        checkOut: confirmCheckOut,
        dateRange: confirmDateRange,
        summaryText: confirmNote || `${caller.name || docAfter.ctvName || 'Khách hàng'} xác nhận chốt đơn — chờ Sales xử lý.`,
        linkedOrderCode: sanitizeOpsText(docAfter.linkedOrderCode || docAfter.linkedOpsOrderCode || '', 48),
        recipient,
        includeFounderRole,
        actorEmail: caller.email || '',
        actorName: caller.name || docAfter.ctvName || docAfter.name || 'Khách hàng',
        pushActorName: confirmCustomerName,
        customerName: confirmCustomerName,
        guestName: confirmCustomerName,
        nowIso
      },
      { fetcher, waitUntil }
    ).catch(() => null);
    deliveryLog = dispatchRes?.deliveryLog || null;
    if (deliveryLog) {
      const targetCol = txOut.sourceCollection;
      const canPatchDirectly = targetCol === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS
        || targetCol === 'portal_support_requests'
        || (targetCol === 'portal_orders' && (dataEnv === 'live' || docAfter.dataEnv === 'pilot' || docAfter.isPilotTest === true));
      if (canPatchDirectly) {
        await fsPatchDoc(env, saToken, targetCol, requestId, { lastDeliveryLog: deliveryLog, updatedAt: nowIso }, ['lastDeliveryLog', 'updatedAt'], fetcher).catch(() => null);
      }
    }
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    idempotentReplay: txOut.idempotentReplay,
    alreadyConfirmed: txOut.alreadyConfirmed,
    requestId,
    requestCode: txOut.requestCode,
    status: CTV_CUSTOMER_CONFIRMED_STATUS,
    statusLabel: CTV_CUSTOMER_CONFIRMED_STATUS,
    orderCodeCreated: false,
    linkedOrderCode: cleanOpsDocId(txOut.docAfter?.linkedOrderCode || txOut.docAfter?.linkedOpsOrderCode || '', 48).toUpperCase(),
    notified: !txOut.idempotentReplay,
    ...(deliveryLog ? { deliveryLog } : {}),
    request: projectPublicTrackSafeRequest(txOut.docAfter, requestId)
  }, 200, corsHeaders);
}

/**
 * M34.01: Customer/CTV appends a 2-way reply onto EXISTING request.
 * Idempotent by clientRequestId, while EVERY genuinely new reply fires 3-channel "PHẢN HỒI MỚI" | [Mã hồ sơ]!
 */
export async function handleCtvReplyRequest(
  request,
  env,
  body,
  fetcher = fetch,
  corsHeaders = {},
  { nowMs = Date.now(), waitUntil = null } = {}
) {
  const caller = await resolvePublicOrCtvCallerAuth(request, env, body, { fetcher, requireRateLimitKind: 'write' });
  if (!caller.ok) {
    const errHeaders = {
      ...corsHeaders,
      ...(caller.clearCookieHeader ? { 'Set-Cookie': caller.clearCookieHeader } : {}),
      ...(caller.retryAfter ? { 'Retry-After': caller.retryAfter } : {})
    };
    return jsonResponse({ ok: false, error: caller.error, message: caller.message || caller.error }, caller.status, errHeaders);
  }
  await recordRateLimitHit(env?.TT_SEC_KV, caller.rlKey, { windowSec: 600 }).catch(() => {});

  const rawId = cleanOpsDocId(body?.requestId || body?.requestCode || body?.track || '', 128);
  if (!rawId) {
    return jsonResponse({ ok: false, error: 'REQUEST_ID_REQUIRED', message: 'Thiếu mã hồ sơ cần phản hồi.' }, 400, corsHeaders);
  }
  const messageText = sanitizeOpsText(body?.message ?? body?.replyText ?? body?.body ?? body?.text ?? '', 2000);
  if (!messageText) {
    return jsonResponse({ ok: false, error: 'REPLY_CONTENT_REQUIRED', message: 'Vui lòng nhập nội dung phản hồi.' }, 400, corsHeaders);
  }
  const clientRequestId = cleanOpsDocId(body?.clientRequestId || body?.idempotencyKey || '', 80);
  const nowIso = new Date(nowMs).toISOString();

  const saToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  const config = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
  const dataEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
  const requestId = await resolvePublicRequestIdAndCollection(env, saToken, dataEnv, rawId, fetcher);

  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const resolvedReq = await resolveUnifiedRequestDocInTx(tx, env, dataEnv, requestId);
    if (!resolvedReq.exists || !resolvedReq.docData || resolvedReq.docData.isDeleted === true) {
      const code = caller.mode === 'track_token' ? 'INVALID_TRACK_TOKEN' : 'CTV_REQUEST_NOT_FOUND';
      throw Object.assign(new Error(code), { status: caller.mode === 'track_token' ? 403 : 404, code });
    }
    const cur = resolvedReq.docData;
    const authz = authorizeCallerAgainstRequestDoc(caller, cur);
    if (!authz.ok) {
      throw Object.assign(new Error(authz.message || authz.error), { status: authz.status, code: authz.error });
    }

    const reqCode = sanitizeOpsText(cur.shortCode || cur.requestCode || requestId, 48);
    const isPilotDocInPortalOrders = resolvedReq.sourceCollection === 'portal_orders'
      && (cur.dataEnv === 'pilot' || cur.isPilotTest === true);

    let pilotOverlay = null;
    const pilotReplyDocId = buildPilotReplyOverlayDocId(requestId);
    if (dataEnv === 'pilot' && resolvedReq.sourceCollection === 'portal_orders' && !isPilotDocInPortalOrders) {
      const ovName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId);
      const ovMap = await tx.batchGet([ovName]);
      pilotOverlay = ovMap.get(ovName)?.exists ? ovMap.get(ovName).data : null;
    }

    const baseReplies = Array.isArray(pilotOverlay?.publicReplies)
      ? pilotOverlay.publicReplies
      : (Array.isArray(cur.publicReplies) ? cur.publicReplies : []);

    if (clientRequestId) {
      const existingDup = baseReplies.find((r) => r && r.clientRequestId === clientRequestId);
      if (existingDup) {
        return {
          idempotentReplay: true,
          requestId,
          requestCode: reqCode,
          reply: existingDup,
          sourceCollection: resolvedReq.sourceCollection,
          docAfter: { ...cur, publicReplies: baseReplies }
        };
      }
    }

    const replyId = `cust_rep_${baseReplies.length + 1}`;
    const newReply = {
      replyId,
      body: messageText,
      senderType: caller.mode === 'ctv_bearer' ? 'ctv' : 'customer',
      authorEmail: caller.email || '',
      authorName: caller.name || cur.ctvName || cur.name || 'Khách hàng',
      authorRole: caller.mode === 'ctv_bearer' ? 'ctv' : 'guest',
      ...(clientRequestId ? { clientRequestId } : {}),
      visibleToCtv: true,
      createdAt: nowIso
    };
    const publicReplies = [...baseReplies, newReply];
    const patch = {
      publicReplies,
      latestCustomerReply: messageText,
      latestCustomerReplyAt: nowIso,
      updatedAt: nowIso
    };
    const nextDoc = { ...cur, ...patch };

    if (resolvedReq.sourceCollection === 'portal_support_requests') {
      tx.set('portal_support_requests', requestId, nextDoc);
    } else if (resolvedReq.sourceCollection === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS) {
      tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, nextDoc);
    } else if (dataEnv === 'live' || isPilotDocInPortalOrders) {
      tx.set('portal_orders', requestId, patch, { updateMask: Object.keys(patch) });
    } else {
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, pilotReplyDocId, {
        ...(pilotOverlay && typeof pilotOverlay === 'object' ? pilotOverlay : {}),
        overlayId: pilotReplyDocId,
        requestId,
        dataEnv: 'pilot',
        ...patch
      });
    }

    return {
      idempotentReplay: false,
      requestId,
      requestCode: reqCode,
      reply: newReply,
      sourceCollection: resolvedReq.sourceCollection,
      docAfter: nextDoc
    };
  }, { fetcher });

  let deliveryLog = null;
  if (!txOut.idempotentReplay) {
    const docAfter = txOut.docAfter || {};
    const { recipient, includeFounderRole } = resolveNotificationRecipientFromRequestDoc(docAfter);
    const rawSourceType = String(docAfter.sourceType || (docAfter.ctvUid ? 'CTV' : 'RETAIL')).toUpperCase();
    const bridgeSource = docAfter.quoteShareToken ? 'quote_share' : (rawSourceType === 'RETAIL' ? 'guest' : 'ctv');
    // Unique eventId per genuine reply so repeat replies on the SAME requestCode ALWAYS notify 3 channels!
    const replyEventId = cleanOpsDocId(`${requestId}_${txOut.reply.replyId}`, 64);
    const replyHotelName = sanitizeOpsText(docAfter.hotelName || docAfter.productTitle || docAfter.title || '', 160);
    const explicitReplyCallerName = caller.mode === 'ctv_bearer'
      ? sanitizeOpsText(caller.name || '', 100)
      : sanitizeOpsText(body?.customerName || body?.guestName || body?.name || '', 100);
    const replyActorName = sanitizeOpsText(
      explicitReplyCallerName
      || (rawSourceType === 'RETAIL'
        ? (docAfter.guestRepName || docAfter.guestName || docAfter.name || '')
        : (docAfter.ctvName || docAfter.name || '')),
      100
    );
    const dispatchRes = await dispatchCtvRequest3ChannelNotification(
      env,
      saToken,
      {
        dataEnv,
        config,
        eventKind: 'replied',
        eventId: replyEventId,
        requestId,
        shortCode: txOut.requestCode,
        sourceType: bridgeSource,
        pushSourceType: rawSourceType === 'RETAIL' ? 'guest' : 'ctv',
        serviceTitle: replyHotelName || 'Yêu cầu dịch vụ',
        hotelName: replyHotelName,
        summaryText: `${txOut.reply.authorName}: ${messageText}`,
        linkedOrderCode: sanitizeOpsText(docAfter.linkedOrderCode || docAfter.linkedOpsOrderCode || '', 48),
        recipient,
        includeFounderRole,
        actorEmail: caller.email || '',
        actorName: txOut.reply.authorName,
        pushActorName: replyActorName,
        ctvName: rawSourceType === 'CTV' ? replyActorName : '',
        customerName: rawSourceType === 'RETAIL' ? replyActorName : '',
        nowIso
      },
      { fetcher, waitUntil }
    ).catch(() => null);
    deliveryLog = dispatchRes?.deliveryLog || null;
    if (deliveryLog) {
      const targetCol = txOut.sourceCollection;
      const canPatchDirectly = targetCol === OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS
        || targetCol === 'portal_support_requests'
        || (targetCol === 'portal_orders' && (dataEnv === 'live' || docAfter.dataEnv === 'pilot' || docAfter.isPilotTest === true));
      if (canPatchDirectly) {
        await fsPatchDoc(env, saToken, targetCol, requestId, { lastDeliveryLog: deliveryLog, updatedAt: nowIso }, ['lastDeliveryLog', 'updatedAt'], fetcher).catch(() => null);
      }
    }
  }

  const safeReq = projectPublicTrackSafeRequest(txOut.docAfter, requestId);
  return jsonResponse({
    ok: true,
    dataEnv,
    idempotentReplay: txOut.idempotentReplay,
    requestId,
    requestCode: txOut.requestCode,
    reply: txOut.reply,
    publicReplies: safeReq.publicReplies,
    notified: !txOut.idempotentReplay,
    ...(deliveryLog ? { deliveryLog } : {}),
    request: safeReq
  }, 200, corsHeaders);
}

/**
 * Thin dispatcher helper for `functions/api/ops-orders.js` (0% route breakage).
 */
export async function dispatchCtvRequestAction(action, {
  env,
  saToken,
  actor,
  body,
  config,
  fetcher = fetch,
  corsHeaders = {},
  nowMs = Date.now(),
  deps = {},
  waitUntil = null
} = {}) {
  const act = String(action || '').trim().toLowerCase();
  if (act === 'list_ctv_requests') {
    return handleListCtvRequests(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs);
  }
  if (act === 'claim_ctv_request' || act === 'claim_and_reply') {
    return handleClaimCtvRequest(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs, {
      isClaimAndReply: act === 'claim_and_reply',
      deps
    });
  }
  if (act === 'respond_ctv_request' || act === 'reply_ctv_request' || act === 'add_ctv_request_internal_note') {
    return handleRespondCtvRequest(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs, {
      internalOnlyMode: act === 'add_ctv_request_internal_note',
      waitUntil
    });
  }
  if (act === 'assign_ctv_request' || act === 'update_ctv_request_status' || act === 'update_ctv_request_meta') {
    return handleUpdateCtvRequestMeta(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs, { waitUntil });
  }
  if (act === 'convert_ctv_request' || act === 'convert_ctv_request_to_order') {
    return handleConvertCtvRequest(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs, deps);
  }
  if (act === 'respond_ctv_inquiry') {
    return handleRespondCtvInquiry(env, saToken, actor, body, config, fetcher, corsHeaders, { waitUntil });
  }
  if (act === 'check_overdue_ctv_requests_30m') {
    return handleCheckOverdueCtvRequests30m(env, saToken, actor, body, config, fetcher, corsHeaders, nowMs);
  }
  if (act === 'claim_support' || act === 'claim_support_ticket') {
    return handleSupportTicketAction(env, saToken, actor, body, config, 'claim', fetcher, corsHeaders);
  }
  if (act === 'respond_support' || act === 'reply_support_ticket') {
    return handleSupportTicketAction(env, saToken, actor, body, config, 'respond', fetcher, corsHeaders);
  }
  if (act === 'resolve_support' || act === 'resolve_support_ticket') {
    return handleSupportTicketAction(env, saToken, actor, body, config, 'resolve', fetcher, corsHeaders);
  }
  if (act === 'get_ctv_reply_templates') {
    return handleGetCtvReplyTemplates(env, saToken, actor, body, config, fetcher, corsHeaders);
  }
  if (act === 'save_ctv_reply_templates') {
    return handleSaveCtvReplyTemplates(env, saToken, actor, body, config, fetcher, corsHeaders);
  }
  if (act === 'backfill_ctv_request_short_codes') {
    return handleBackfillCtvRequestShortCodes(env, saToken, actor, body, config, fetcher, corsHeaders);
  }
  return null;
}

export { resolveCtvRequestAssignee, projectPublicTrackSafeRequest };
