/**
 * (5) Anti-Spam Ticket & Room-Check Gateway (functions/api/submit-ticket.js)
 * - Protects Firebase Spark 20k writes/day quota (closes SEC-2)
 * - Rate limit: max 5 requests / 10 minutes per IP in TT_SEC_KV
 * - Strict payload size <= 8 KB + field schema validation
 */
import {
  getClientIp,
  sha256HexEdge,
  checkRateLimit,
  recordRateLimitHit,
  verifyTurnstile,
  getGoogleSaAccessToken,
  toFirestoreValue,
  b64uDecodeJson,
  assertNotLoginLockedEdge,
  jsonResponse
} from '../_lib/edgeAuth.js';

const MAX_TICKET_BYTES = 8192;

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;

  const rawText = await request.text();
  if (rawText.length > MAX_TICKET_BYTES) {
    return jsonResponse({ ok: false, error: 'TICKET_TOO_LARGE', maxBytes: MAX_TICKET_BYTES }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400);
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
      { 'Retry-After': '600' }
    );
  }

  // 2. Verify Turnstile unless caller presents a valid Bearer ID token (and block locked accounts immediately)
  const authHdr = request.headers.get('Authorization') || '';
  if (!authHdr.startsWith('Bearer ')) {
    const ts = await verifyTurnstile(body?.turnstileToken, ip, env.TURNSTILE_SECRET_KEY, fetcher);
    if (!ts.ok) {
      return jsonResponse({ ok: false, error: 'TURNSTILE_FAILED' }, 403);
    }
  } else {
    const bearer = authHdr.slice(7).trim();
    if (bearer.split('.').length === 3 && env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY) {
      let jwtPayload = null;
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
            { 'Set-Cookie': lockCheck.clearCookieHeader }
          );
        }
      }
    }
  }

  // 3. Validate required fields strictly
  const kind = ['room_check', 'support', 'ctv_enroll'].includes(body?.kind) ? body.kind : 'room_check';
  const contactName = String(body?.name || '').trim().slice(0, 80);
  const phone = String(body?.phone || '').trim().slice(0, 24);
  const notes = String(body?.notes || body?.description || '').trim().slice(0, 1200);
  if (!contactName || phone.length < 8) {
    return jsonResponse({ ok: false, error: 'INVALID_CONTACT', message: 'Vui lòng nhập tên và số điện thoại hợp lệ.' }, 400);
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
    return jsonResponse({ ok: false, error: 'FIRESTORE_WRITE_FAILED' }, 502);
  }

  return jsonResponse({ ok: true, id: docId, createdAt: nowIso }, 201);
}
