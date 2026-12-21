/**
 * (5) Anti-Spam Ticket, Room Inquiry & Confirm Booking Gateway (functions/api/submit-ticket.js)
 * - Protects Firebase Spark 20k writes/day quota (closes SEC-2)
 * - Rate limit: max 5 requests / 10 minutes per IP in TT_SEC_KV
 * - Strict payload size <= 8 KB + field schema validation
 * - v6.8.12 (#7): Strictly splits 2 independent CTV lanes:
 *     * intent='ROOM_INQUIRY' ('Hỏi phòng Sales'): writes portal_orders (status='Chờ kiểm phòng'),
 *       sends ONLY 1 web bell notification (ops_notifications), NEVER sends email, NEVER allocates TIMESBK.
 *     * intent='CONFIRM_BOOKING' ('Chốt đơn & gửi Sales'): writes portal_orders (status='Mới nhận', quoteCode='BG...'),
 *       sends 1 web bell notification + optional work email (if configured) to assigned Sales (or Admin queue if missing/departed).
 */
import {
  isAllowedOrigin,
  getClientIp,
  sha256HexEdge,
  checkRateLimit,
  recordRateLimitHit,
  verifyTurnstile,
  getGoogleSaAccessToken,
  toFirestoreValue,
  b64uDecodeJson,
  normalizeVnPhone,
  assertNotLoginLockedEdge,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  cleanOpsDocId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  SUPER_ADMIN_EMAIL,
  fsGetDoc,
  fsPatchDoc,
  loadOpsSystemConfig
} from '../_lib/opsFirestore.js';

const MAX_TICKET_BYTES = 8192;

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona',
    Vary: 'Origin'
  };
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

function normalizeTicketIntent(body = {}) {
  const raw = String(body?.intent || body?.requestKind || body?.orderIntent || '').trim().toUpperCase();
  if (raw === 'ROOM_INQUIRY' || raw === 'INQUIRY' || raw === 'ASK_SALES') return 'ROOM_INQUIRY';
  if (raw === 'CONFIRM_BOOKING' || raw === 'BOOKING' || raw === 'CONFIRM') return 'CONFIRM_BOOKING';
  return '';
}

function isDepartedOrInactiveAdmin(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (rec.active === false || rec.departed === true) return true;
  const st = String(rec.status || '').trim().toUpperCase();
  return st === 'INACTIVE' || st === 'DEPARTED' || st === 'REVOKED' || st === 'LEFT';
}

async function resolveAssignedSalesRouting(env, saToken, body, ctvUid, fetcher) {
  let candidateEmail = sanitizeOpsText(body?.assignedSalesEmail || '', 160).toLowerCase();
  let candidateName = sanitizeOpsText(body?.assignedSalesName || '', 100);
  let branchCode = '';

  if (!candidateEmail && ctvUid) {
    const userDoc = await fsGetDoc(env, saToken, 'portal_users', ctvUid, fetcher).catch(() => null);
    if (userDoc?.data?.assignedSalesEmail) {
      candidateEmail = sanitizeOpsText(userDoc.data.assignedSalesEmail, 160).toLowerCase();
      if (!candidateName && userDoc.data.assignedSalesName) {
        candidateName = sanitizeOpsText(userDoc.data.assignedSalesName, 100);
      }
    } else {
      const ctvDoc = await fsGetDoc(env, saToken, 'portal_ctv_accounts', ctvUid, fetcher).catch(() => null);
      if (ctvDoc?.data?.assignedSalesEmail) {
        candidateEmail = sanitizeOpsText(ctvDoc.data.assignedSalesEmail, 160).toLowerCase();
        if (!candidateName && ctvDoc.data.assignedSalesName) {
          candidateName = sanitizeOpsText(ctvDoc.data.assignedSalesName, 100);
        }
      }
    }
  }

  if (candidateEmail && candidateEmail.includes('@')) {
    const adminDoc = await fsGetDoc(env, saToken, 'portal_admins', candidateEmail, fetcher).catch(() => null);
    if (adminDoc?.data) {
      if (isDepartedOrInactiveAdmin(adminDoc.data)) {
        return {
          assignedSalesEmail: '',
          assignedSalesName: 'Chờ Quản trị phân công',
          assignmentStatus: 'UNASSIGNED',
          salesOverrideMode: 'SALES_DEPARTED_ADMIN_REASSIGN',
          targetEmail: '',
          targetRole: 'admin',
          emailTarget: SUPER_ADMIN_EMAIL,
          branchCode: sanitizeOpsText(adminDoc.data.branchCode || '', 16)
        };
      }
      branchCode = sanitizeOpsText(adminDoc.data.branchCode || '', 16);
      if (!candidateName) {
        candidateName = sanitizeOpsText(adminDoc.data.name || adminDoc.data.displayName || candidateEmail, 100);
      }
    }
    return {
      assignedSalesEmail: candidateEmail,
      assignedSalesName: candidateName || candidateEmail,
      assignmentStatus: 'ASSIGNED',
      salesOverrideMode: 'ASSIGNED',
      targetEmail: candidateEmail,
      targetRole: '',
      emailTarget: candidateEmail,
      branchCode
    };
  }

  return {
    assignedSalesEmail: '',
    assignedSalesName: 'Chờ Quản trị phân công',
    assignmentStatus: 'UNASSIGNED',
    salesOverrideMode: 'NEEDS_ADMIN_ASSIGN',
    targetEmail: '',
    targetRole: 'admin',
    emailTarget: SUPER_ADMIN_EMAIL,
    branchCode: ''
  };
}

function resolveConfirmEmailWebhookUrl(env) {
  const candidates = [
    env?.OPS_BOOKING_ALERT_WEBHOOK_URL,
    env?.GAS_WEB_APP_URL,
    env?.WEB_APP_URL
  ];
  for (const raw of candidates) {
    const s = String(raw || '').trim();
    if (s && /^https?:\/\//i.test(s)) return s;
  }
  return '';
}

async function dispatchConfirmBookingEmail(env, payload, fetcher) {
  const webhookUrl = resolveConfirmEmailWebhookUrl(env);
  if (!webhookUrl) {
    return { sent: false, reason: 'EMAIL_NOT_CONFIGURED' };
  }
  try {
    const res = await fetcher(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'notifySalesConfirmBooking',
        ...payload
      })
    });
    return { sent: Boolean(res?.ok), reason: res?.ok ? '' : `EMAIL_HTTP_${res?.status || 0}` };
  } catch (err) {
    return { sent: false, reason: err?.message || 'EMAIL_NETWORK_ERROR' };
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  const rawText = await request.text();
  if (rawText.length > MAX_TICKET_BYTES) {
    return jsonResponse({ ok: false, error: 'TICKET_TOO_LARGE', maxBytes: MAX_TICKET_BYTES }, 413, corsHeaders);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const ip = getClientIp(request);
  const ipHash = (await sha256HexEdge(ip)).slice(0, 24);
  const rlKey = `rl:ticket:${ipHash}`;

  // 1. KV rate-limit: 5 tickets per 10 minutes per IP
  const rl = await checkRateLimit(env.TT_SEC_KV, rlKey, { maxAttempts: 5, windowSec: 600 });
  if (!rl.allowed) {
    return jsonResponse(
      { ok: false, error: 'RATE_LIMITED', message: 'Bạn gửi quá nhanh (tối đa 5 yêu cầu / 10 phút). Vui lòng đợi ít phút.' },
      429,
      { ...corsHeaders, 'Retry-After': '600' }
    );
  }

  // 2. Verify Turnstile unless caller presents a valid Bearer ID token (and block locked accounts immediately)
  const authHdr = request.headers.get('Authorization') || '';
  let jwtPayload = null;
  if (!authHdr.startsWith('Bearer ')) {
    const ts = await verifyTurnstile(body?.turnstileToken, ip, env.TURNSTILE_SECRET_KEY, fetcher);
    if (!ts.ok) {
      return jsonResponse({ ok: false, error: 'TURNSTILE_FAILED' }, 403, corsHeaders);
    }
  } else {
    const bearer = authHdr.slice(7).trim();
    if (bearer.split('.').length === 3 && env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY) {
      try { jwtPayload = b64uDecodeJson(bearer.split('.')[1]); } catch {}
      if (jwtPayload && (jwtPayload.email || jwtPayload.sub)) {
        const lockCheck = await assertNotLoginLockedEdge(
          env,
          { email: jwtPayload.email, uid: jwtPayload.sub, iatSec: jwtPayload.iat, bypassCache: true },
          fetcher
        );
        if (lockCheck.locked) {
          return jsonResponse(
            { ok: false, error: 'ACCOUNT_LOGIN_LOCKED', message: lockCheck.reason },
            403,
            { ...corsHeaders, 'Set-Cookie': lockCheck.clearCookieHeader }
          );
        }
      }
    }
  }

  const intent = normalizeTicketIntent(body);
  const contactName = sanitizeOpsText(body?.name || body?.ctvName || body?.guestName || jwtPayload?.name || '', 80);
  const phone = normalizeVnPhone(body?.phone || body?.ctvPhone || '');
  const notes = sanitizeOpsText(body?.notes || body?.description || body?.summary || '', 1200);

  if (intent === 'ROOM_INQUIRY' || intent === 'CONFIRM_BOOKING') {
    const hotelName = sanitizeOpsText(body?.hotelName || '', 160);
    const hasBearer = authHdr.startsWith('Bearer ');
    if (!contactName && !hotelName) {
      return jsonResponse(
        { ok: false, error: 'INVALID_REQUEST', message: 'Vui lòng cung cấp tên liên hệ hoặc thông tin khách sạn.' },
        400,
        corsHeaders
      );
    }
    if (!hasBearer && phone.length < 8) {
      return jsonResponse(
        { ok: false, error: 'INVALID_CONTACT', message: 'Vui lòng nhập tên và số điện thoại hợp lệ.' },
        400,
        corsHeaders
      );
    }

    await recordRateLimitHit(env.TT_SEC_KV, rlKey, { windowSec: 600 });

    const saToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    const sysCfg = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
    const dataEnv = sysCfg?.activeDataEnv === 'live' ? 'live' : 'pilot';

    const nowIso = new Date().toISOString();
    const clientRequestId = cleanOpsDocId(body?.clientRequestId || body?.idempotencyKey || '', 80);
    const orderId = clientRequestId || `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const ctvUid = cleanOpsDocId(body?.ctvUid || jwtPayload?.sub || '', 128);
    const ctvEmail = sanitizeOpsText(body?.ctvEmail || body?.email || jwtPayload?.email || '', 160).toLowerCase();
    const ctvName = sanitizeOpsText(body?.ctvName || contactName || ctvEmail, 100);
    const rawBg = cleanOpsDocId(body?.quoteCode || '', 32).toUpperCase();
    const quoteCode = /^BG\d{6,}$/.test(rawBg) ? rawBg : '';
    const quoteVersion = Math.max(1, Math.floor(Number(body?.quoteVersion || 1) || 1));
    const roomName = sanitizeOpsText(body?.roomName || '', 160);
    const checkIn = sanitizeOpsText(body?.checkIn || body?.fromDate || '', 24);
    const checkOut = sanitizeOpsText(body?.checkOut || body?.toDate || '', 24);
    const roomsCount = Math.max(1, Math.min(50, Math.floor(Number(body?.roomsCount ?? body?.roomCount ?? body?.rooms ?? 1) || 1)));
    const nightsCount = Math.max(0, Math.min(90, Math.floor(Number(body?.nightsCount ?? body?.nights ?? 0) || 0)));
    const quotedRoomNights = Math.max(0, Math.floor(Number(body?.quotedRoomNights ?? (roomsCount * nightsCount)) || 0));
    const adults = Math.max(1, Math.min(200, Math.floor(Number(body?.adults || 2) || 2)));
    const children = Math.max(0, Math.min(100, Math.floor(Number(body?.children || 0) || 0)));
    const childAges = sanitizeOpsText(
      Array.isArray(body?.childAges || body?.childrenAges)
        ? (body.childAges || body.childrenAges).join(',')
        : (body?.childAges || ''),
      80
    );

    const routing = await resolveAssignedSalesRouting(env, saToken, body, ctvUid, fetcher);
    const isInquiry = intent === 'ROOM_INQUIRY';
    const statusLabel = isInquiry ? 'Chờ kiểm phòng' : 'Mới nhận';

    const portalOrderDoc = {
      orderId,
      clientRequestId: clientRequestId || orderId,
      requestKind: intent,
      intent,
      status: statusLabel,
      quoteCode,
      quoteVersion,
      orderCode: '',
      linkedOpsOrderCode: '',
      ctvType: ctvUid ? 'REGISTERED' : 'ACCESS_CODE',
      ctvUid,
      ctvEmail,
      ctvName,
      ctvPhone: phone,
      name: contactName || ctvName,
      phone,
      hotelId: sanitizeOpsText(body?.hotelId || body?.hotelPublicId || '', 96),
      hotelPublicId: sanitizeOpsText(body?.hotelPublicId || body?.hotelId || '', 96),
      hotelName,
      roomName,
      roomsCount,
      nightsCount,
      quotedRoomNights,
      checkIn,
      checkOut,
      adults,
      children,
      childAges,
      summary: sanitizeOpsText(body?.summary || notes || body?.quoteText || '', 2000),
      notes,
      quoteText: sanitizeOpsText(body?.quoteText || '', 3000),
      assignedSalesEmail: routing.assignedSalesEmail,
      assignedSalesName: routing.assignedSalesName,
      assignmentStatus: routing.assignmentStatus,
      salesOverrideMode: routing.salesOverrideMode,
      dataEnv,
      createdAt: nowIso,
      updatedAt: nowIso,
      ipHash
    };

    try {
      await fsPatchDoc(env, saToken, 'portal_orders', orderId, portalOrderDoc, null, fetcher);
    } catch {
      return jsonResponse({ ok: false, error: 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
    }

    // Write exactly 1 web bell notification in ops_notifications
    const notificationId = cleanOpsDocId(`ntf_${Date.now()}_${orderId.slice(-8)}_${Math.random().toString(36).slice(2, 6)}`, 96);
    const notifTitle = isInquiry
      ? `Hỏi phòng Sales · ${hotelName || 'Khách sạn'}`
      : `Chốt đơn & gửi Sales${quoteCode ? ` · ${quoteCode}` : ''}${hotelName ? ` · ${hotelName}` : ''}`;
    const notifMessage = isInquiry
      ? `${ctvName || 'CTV'} hỏi quỹ phòng ${hotelName || ''}${roomName ? ` (${roomName})` : ''}${checkIn && checkOut ? ` · ${checkIn} - ${checkOut}` : ''}.`
      : `${ctvName || 'CTV'} gửi chốt đơn${quoteCode ? ` mã ${quoteCode}` : ''} · ${hotelName || ''}${roomsCount ? ` (${roomsCount} phòng)` : ''}.`;

    const notifDoc = {
      notificationId,
      dataEnv,
      type: isInquiry ? 'ctv_room_inquiry' : 'ctv_confirm_booking',
      requestKind: intent,
      requestId: orderId,
      orderCode: '',
      quoteCode,
      title: sanitizeOpsText(notifTitle, 120),
      message: sanitizeOpsText(notifMessage, 280),
      targetEmail: routing.targetEmail,
      targetRole: routing.targetRole,
      branchCode: routing.branchCode,
      actorEmail: ctvEmail,
      actorName: ctvName || contactName,
      isRead: false,
      readBy: [],
      linkUrl: `/KLV?tab=ctv_requests&requestId=${encodeURIComponent(orderId)}`,
      createdAt: nowIso
    };

    await fsPatchDoc(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, notificationId, notifDoc, null, fetcher).catch(() => null);

    // Strict lane separation:
    // - ROOM_INQUIRY: NEVER sends email, NEVER generates TIMESBK
    // - CONFIRM_BOOKING: sends 1 work email if configured to assigned Sales (or Admin if missing/departed)
    let emailSent = false;
    let emailReason = isInquiry ? 'ROOM_INQUIRY_NO_EMAIL' : '';
    if (!isInquiry) {
      const emailRes = await dispatchConfirmBookingEmail(env, {
        to: routing.emailTarget,
        requestId: orderId,
        requestKind: 'CONFIRM_BOOKING',
        quoteCode,
        quoteVersion,
        hotelName,
        roomName,
        checkIn,
        checkOut,
        roomsCount,
        nightsCount,
        quotedRoomNights,
        ctvName,
        ctvEmail,
        ctvPhone: phone,
        assignmentStatus: routing.assignmentStatus,
        assignedSalesEmail: routing.assignedSalesEmail,
        subject: `[TimesTravel] Chốt đơn mới${quoteCode ? ` ${quoteCode}` : ''} - ${hotelName || 'Khách sạn'}`,
        textBody: notifMessage
      }, fetcher);
      emailSent = emailRes.sent;
      emailReason = emailRes.reason;
    }

    return jsonResponse({
      ok: true,
      id: orderId,
      requestId: orderId,
      requestKind: intent,
      status: statusLabel,
      quoteCode,
      orderCode: '',
      linkedOpsOrderCode: '',
      assignedSalesEmail: routing.assignedSalesEmail,
      assignedSalesName: routing.assignedSalesName,
      assignmentStatus: routing.assignmentStatus,
      notificationId,
      emailSent,
      emailTarget: emailSent ? routing.emailTarget : '',
      emailReason,
      createdAt: nowIso
    }, 201, corsHeaders);
  }

  // 3. Legacy support/room_check ticket path (portal_support_requests) — preserved 100% backward compatible
  const kind = ['room_check', 'support', 'ctv_enroll'].includes(body?.kind) ? body.kind : 'room_check';
  if (!contactName || phone.length < 8) {
    return jsonResponse({ ok: false, error: 'INVALID_CONTACT', message: 'Vui lòng nhập tên và số điện thoại hợp lệ.' }, 400, corsHeaders);
  }

  await recordRateLimitHit(env.TT_SEC_KV, rlKey, { windowSec: 600 });

  const projectId = env.FB_PROJECT_ID || env.FIREBASE_PROJECT_ID || 'timestravelctv';
  const saToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  const docId = `tk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const nowIso = new Date().toISOString();

  const record = {
    id: docId,
    kind,
    status: 'NEW',
    name: contactName,
    phone,
    zalo: String(body?.zalo || '').trim().slice(0, 24),
    email: String(body?.email || '').trim().slice(0, 160),
    hotelPublicId: String(body?.hotelPublicId || '').trim().slice(0, 80),
    hotelName: String(body?.hotelName || '').trim().slice(0, 160),
    roomName: String(body?.roomName || '').trim().slice(0, 160),
    checkIn: String(body?.checkIn || '').trim().slice(0, 20),
    checkOut: String(body?.checkOut || '').trim().slice(0, 20),
    rooms: Math.max(1, Math.min(50, Number(body?.rooms || 1) || 1)),
    adults: Math.max(1, Math.min(100, Number(body?.adults || 2) || 2)),
    notes,
    createdAt: nowIso,
    ipHash
  };

  const fields = {};
  for (const [k, v] of Object.entries(record)) fields[k] = toFirestoreValue(v);

  const fsRes = await fetcher(
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/portal_support_requests?documentId=${encodeURIComponent(docId)}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields })
    }
  );
  if (!fsRes.ok) {
    return jsonResponse({ ok: false, error: 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
  }

  return jsonResponse({ ok: true, id: docId, createdAt: nowIso }, 201, corsHeaders);
}
