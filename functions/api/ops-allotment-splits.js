/**
 * Times Travel CTV v6.8.31 — Batch 4 (The 19 #5) Quy Om Parent-Child Nightly Ledger & Rooming List Edge API
 * (functions/api/ops-allotment-splits.js)
 *
 * Actions:
 *   - ingest_event: email/manual Quy Om ingestion (4 trigger keywords + 'Tach tu CODE:'), strictly blocks
 *     auto mail-watcher when quyOmMailWatcherEnabled !== true (OFF by default).
 *   - propose_split: records Sales split proposal (PROPOSED / PENDING_INCOMPLETE) WITHOUT deducting confirmed stock.
 *   - confirm_split: atomic Firestore transaction (tx.batchGet <= 31 nights) with anti-oversell guard & per-NCC TBA policy.
 *   - cancel_split: 'pending' flags PENDING_CANCEL_CONFIRMATION without releasing stock; 'confirmed' returns stock
 *     strictly to exact original parent CODE & night (CONFIRMED_CANCELLED).
 *   - update_guest_names: optimistic lock (expectedVersion -> 409 VERSION_CONFLICT), bumps roomingVersion with 0 stock change;
 *     also supports atomic guest transfer between splits.
 *   - get_rooming_list: Staff gets full filtered rooming list + versionHash + clean supplier text + auditLog;
 *     CTV gets ONLY public available summary (0 internal codes / 0 NET / 0 other guests / 0 audit logs).
 *   - record_rooming_copy: checks clientVersionHash vs live versionHash (409 STALE_VERSION_WARNING on mismatch),
 *     records honest COPIED_NO_EMAIL_PROOF status (NEVER falsely marks email sent without proof).
 *
 * Strictly isolated to Quy Om (NEVER touches Commit / Voucher / Top Account funds). Zero Unicode Emoji.
 */
import {
  SESSION_COOKIE_NAME,
  isAllowedOrigin,
  jsonResponse,
  parseCookies,
  verifyHmacToken
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  QUY_OM_TRIGGER_KEYWORDS,
  buildAllotmentEventDedupKey,
  buildAllotmentNightKey,
  cleanOpsDocId,
  detectQuyOmKeywords,
  extractParentSplitCode,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  appendOpsAuditInTx,
  assertNotReadOnlyPersona,
  fsDocName,
  fsGetDoc,
  getSaToken,
  listCollectionBounded,
  loadOpsSystemConfig,
  resolveOpsActor,
  runFirestoreTransaction
} from '../_lib/opsFirestore.js';
import {
  QUY_OM_COPY_STATUSES,
  QUY_OM_SPLIT_STATUSES,
  buildQuyOmCtvPublicSummary,
  computeRoomingVersionHash,
  evaluateCommercialVsPhysicalRooms,
  evaluateRoomingCopyAttempt,
  formatCleanRoomingListForSupplier,
  isNonQuyOmFundType,
  listStayDates,
  normalizeGuestSlots,
  normalizeNullableAmountVnd,
  normalizeNullableInt,
  normalizeNullableText,
  parseQuyOmEmailEvidence,
  validateQuyOmGuestPolicy
} from '../../src/AllotmentEngine.js';

const MAX_TX_NIGHTS = 31;

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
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

function foldAscii(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function fnv1aShort(input) {
  const s = String(input || '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

async function resolveCallerRole(request, env, fetcher = fetch) {
  const authHdr = request.headers.get('Authorization') || '';
  if (authHdr.startsWith('Bearer ')) {
    const staffAuth = await resolveOpsActor(request, env, fetcher);
    if (staffAuth.ok) {
      return { ok: true, roleScope: 'staff', actor: staffAuth.actor, saToken: staffAuth.saToken };
    }
    return {
      ok: false,
      status: staffAuth.status || 401,
      error: staffAuth.error || 'AUTH_REQUIRED',
      message: staffAuth.message || ''
    };
  }

  // Fallback: verify signed CTV session cookie (read-only public summary only!)
  const cookies = parseCookies(request.headers.get('Cookie') || '');
  const rawToken = cookies[SESSION_COOKIE_NAME] || '';
  const hmacSecret = String(env?.SESSION_HMAC_SECRET || env?.FB_SA_PRIVATE_KEY || '');
  if (rawToken && hmacSecret) {
    const sess = await verifyHmacToken(rawToken, hmacSecret);
    if (sess && sess.uid) {
      const saToken = await getSaToken(env, fetcher);
      const grp = String(sess.group || 'ctv').toLowerCase();
      return {
        ok: true,
        roleScope: 'ctv',
        actor: {
          uid: String(sess.uid),
          email: String(sess.email || ''),
          group: grp,
          isCtv: true
        },
        saToken
      };
    }
  }

  return { ok: false, status: 401, error: 'AUTH_REQUIRED' };
}

function assertQuyOmOnlyPayload(body, corsHeaders) {
  if (isNonQuyOmFundType(body?.fundType) || isNonQuyOmFundType(body?.fundGroup)) {
    return jsonResponse({
      ok: false,
      error: 'NON_QUY_OM_FUND_FORBIDDEN',
      message: 'API Tách CODE & Rooming List chỉ áp dụng cho Quỹ Ôm, tuyệt đối không chạm Quỹ Commit / Voucher.'
    }, 400, corsHeaders);
  }
  return null;
}

function buildNormalizedNightSources(payload = {}, existing = null) {
  if (Array.isArray(payload.nightSources) && payload.nightSources.length > 0) {
    return payload.nightSources.map((ns) => ({
      supplierCode: cleanOpsDocId(String(ns.supplierCode || payload.supplierCode || existing?.supplierCode || '').toUpperCase(), 32),
      batchId: cleanOpsDocId(String(ns.batchId || payload.batchId || existing?.batchId || 'DEFAULT').toUpperCase(), 32),
      parentCode: normalizeNullableText(ns.parentCode, 32)?.toUpperCase() || null,
      roomType: normalizeNullableText(ns.roomType || payload.roomType || existing?.roomType, 120),
      isoDate: String(ns.isoDate || '').slice(0, 10),
      roomsCount: normalizeNullableInt(ns.roomsCount ?? payload.roomsCount ?? existing?.roomsCount),
      verified: ns.verified !== false && Boolean(ns.parentCode)
    }));
  }
  const checkIn = normalizeNullableText(payload.checkIn ?? existing?.checkIn, 16);
  const checkOut = normalizeNullableText(payload.checkOut ?? existing?.checkOut, 16);
  const dates = Array.isArray(payload.stayDates) && payload.stayDates.length
    ? payload.stayDates.map((d) => String(d || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    : ((checkIn && checkOut) ? listStayDates(checkIn, checkOut) : (payload.isoDate ? [String(payload.isoDate).slice(0, 10)] : []));
  const supplierCode = cleanOpsDocId(String(payload.supplierCode || existing?.supplierCode || '').toUpperCase(), 32);
  const batchId = cleanOpsDocId(String(payload.batchId || existing?.batchId || 'DEFAULT').toUpperCase(), 32);
  const parentCode = normalizeNullableText(payload.parentCode ?? existing?.parentCode, 32)?.toUpperCase() || null;
  const roomType = normalizeNullableText(payload.roomType ?? existing?.roomType, 120);
  const roomsCount = normalizeNullableInt(payload.roomsCount ?? existing?.roomsCount);
  return dates.map((isoDate) => ({
    supplierCode,
    batchId,
    parentCode,
    roomType,
    isoDate,
    roomsCount,
    verified: Boolean(parentCode)
  }));
}

async function handleIngestEvent(body, { env, saToken, actor, dataEnv, fetcher, corsHeaders }) {
  const sourceType = String(body.sourceType || 'manual').trim().toLowerCase();
  const isMailWatcher = sourceType === 'mail_watcher' || body.isAutoMailWatcher === true;

  // Hard Guard: live auto mail watcher is strictly OFF unless explicitly enabled in ops_system_config/default
  if (isMailWatcher) {
    const rawCfg = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
    const watcherEnabled = rawCfg?.data?.quyOmMailWatcherEnabled === true;
    if (!watcherEnabled) {
      return jsonResponse({
        ok: false,
        error: 'QUY_OM_MAIL_WATCHER_DISABLED',
        message: 'Bộ canh email Quỹ Ôm tự động đang TẮT mặc định. Chỉ cho phép nhập sự kiện thủ công hoặc dữ liệu kiểm thử.'
      }, 403, corsHeaders);
    }
  }

  const combinedText = `${String(body.subject || '')}\n${String(body.body || body.rawText || '')}`;
  const kwRes = detectQuyOmKeywords(combinedText);
  const extractedParent = extractParentSplitCode(combinedText);
  const parsed = parseQuyOmEmailEvidence({
    ...body,
    parentCode: body.parentCode || extractedParent || undefined
  });

  const eventType = cleanOpsDocId(String(body.eventType || (body.isParentFund ? 'PARENT_FUND_INIT' : 'EMAIL_INGEST')).toUpperCase(), 32);
  const dedupKey = body.dedupKey || buildAllotmentEventDedupKey({
    supplierCode: parsed.supplierCode || 'SUP',
    eventType,
    code: parsed.childCode || parsed.parentCode || body.splitId || 'NOCODE',
    isoDate: parsed.checkIn || body.isoDate || 'NODATE',
    fingerprint: body.fingerprint || fnv1aShort(`${sourceType}|${combinedText.slice(0, 240)}|${parsed.roomsCount ?? ''}|${parsed.totalAmountVnd ?? ''}`)
  });

  const nowIso = new Date().toISOString();
  const datesToSeed = Array.isArray(body.dates) && body.dates.length
    ? body.dates.map((d) => String(d || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    : parsed.stayDates;
  if (datesToSeed.length > MAX_TX_NIGHTS) {
    return jsonResponse({
      ok: false,
      error: 'MAX_31_NIGHTS_EXCEEDED',
      message: `Tối đa ${MAX_TX_NIGHTS} đêm mỗi giao dịch nguyên tử.`
    }, 400, corsHeaders);
  }

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const evtName = fsDocName(env, OPS_COLLECTIONS.ALLOTMENT_EVENTS, dedupKey);
    const nightKeys = [];
    const isParentPoolEvent = eventType === 'PARENT_FUND_INIT' || eventType === 'PARENT_FUND_MANUAL' || eventType === 'FUND_HOLD_CONFIRMED';
    if (isParentPoolEvent && parsed.supplierCode && parsed.batchId && parsed.parentCode && parsed.roomType) {
      for (const dt of datesToSeed) {
        const nk = buildAllotmentNightKey({
          supplierCode: parsed.supplierCode,
          batchId: parsed.batchId,
          parentCode: parsed.parentCode,
          roomKey: parsed.roomType,
          isoDate: dt
        });
        if (nk) nightKeys.push({ isoDate: dt, nightKey: nk, docName: fsDocName(env, OPS_COLLECTIONS.ALLOTMENT_NIGHTS, nk) });
      }
    }

    const toRead = [evtName, ...nightKeys.map((n) => n.docName)];
    const snapMap = await tx.batchGet(toRead);
    if (snapMap.get(evtName)?.exists) {
      return { duplicate: true, dedupKey, updatedNightKeys: [] };
    }

    const updatedNightKeys = [];
    const quota = normalizeNullableInt(body.totalQuota ?? body.roomsCount);
    for (const nkItem of nightKeys) {
      const prev = snapMap.get(nkItem.docName)?.data || null;
      const prevDeducted = Number(prev?.confirmedDeducted || 0);
      const prevQuota = normalizeNullableInt(prev?.totalQuota);
      const nextQuota = quota !== null ? (prevQuota === null ? quota : Math.max(prevQuota, quota)) : prevQuota;
      const nextAvail = nextQuota === null ? null : Math.max(0, nextQuota - prevDeducted);
      const sourceTags = Array.isArray(prev?.sourceTags) ? prev.sourceTags.slice() : [];
      if (!sourceTags.includes(sourceType)) sourceTags.push(sourceType);
      tx.set(OPS_COLLECTIONS.ALLOTMENT_NIGHTS, nkItem.nightKey, {
        nightKey: nkItem.nightKey,
        dataEnv,
        supplierCode: parsed.supplierCode,
        hotelName: sanitizeOpsText(body.hotelName || prev?.hotelName || '', 160),
        batchId: parsed.batchId,
        batchLabel: sanitizeOpsText(body.batchLabel || prev?.batchLabel || parsed.batchId, 80),
        parentCode: parsed.parentCode,
        roomType: parsed.roomType,
        isoDate: nkItem.isoDate,
        totalQuota: nextQuota,
        confirmedDeducted: prevDeducted,
        available: nextAvail,
        proposedPending: Number(prev?.proposedPending || 0),
        sourceTags,
        ctvVisible: body.ctvVisible !== undefined ? body.ctvVisible !== false : (prev?.ctvVisible !== false),
        updatedAt: nowIso
      });
      updatedNightKeys.push(nkItem.nightKey);
    }

    tx.set(OPS_COLLECTIONS.ALLOTMENT_EVENTS, dedupKey, {
      dedupKey,
      dataEnv,
      sourceType,
      eventType,
      supplierCode: parsed.supplierCode || '',
      batchId: parsed.batchId || '',
      parentCode: parsed.parentCode || '',
      childCode: parsed.childCode || '',
      matchedKeywords: kwRes.keywords,
      extractedParentCode: extractedParent,
      missingFields: parsed.missingFields,
      canComputeInventory: parsed.canComputeInventory,
      updatedNightKeys,
      actorEmail: actor.email || '',
      createdAt: nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'quyom_ingest_event',
      entityType: 'allotment_event',
      entityId: dedupKey,
      dataEnv,
      detail: { eventType, sourceType, updatedNightKeys, matchedKeywords: kwRes.keywords }
    });

    return { duplicate: false, dedupKey, updatedNightKeys };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    ...txResult,
    triggerKeywordsChecked: QUY_OM_TRIGGER_KEYWORDS,
    matchedKeywords: kwRes.keywords,
    extractedParentCode: extractedParent,
    parsed
  }, 200, corsHeaders);
}

async function handleProposeSplit(body, { env, saToken, actor, dataEnv, fetcher, corsHeaders }) {
  const splitId = cleanOpsDocId(String(body.splitId || body.childCode || `PROP_${Date.now()}`), 64);
  const supplierCode = cleanOpsDocId(String(body.supplierCode || '').toUpperCase(), 32);
  const batchId = cleanOpsDocId(String(body.batchId || 'DEFAULT').toUpperCase(), 32);
  if (!supplierCode) {
    return jsonResponse({ ok: false, error: 'MISSING_SUPPLIER_CODE' }, 400, corsHeaders);
  }

  const nightSources = buildNormalizedNightSources(body);
  if (nightSources.length > MAX_TX_NIGHTS) {
    return jsonResponse({ ok: false, error: 'MAX_31_NIGHTS_EXCEEDED' }, 400, corsHeaders);
  }

  const roomType = normalizeNullableText(body.roomType, 120);
  const roomsCount = normalizeNullableInt(body.roomsCount);
  const missingFields = [];
  if (!roomType) missingFields.push('roomType');
  if (roomsCount === null) missingFields.push('roomsCount');
  if (!nightSources.length) missingFields.push('stayDates');
  const isIncomplete = missingFields.length > 0;
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const splitDocName = fsDocName(env, OPS_COLLECTIONS.ALLOTMENT_SPLITS, splitId);
    const nightChecks = [];
    if (!isIncomplete) {
      for (const ns of nightSources) {
        if (!ns.parentCode || ns.verified === false) continue;
        const nk = buildAllotmentNightKey({
          supplierCode: ns.supplierCode,
          batchId: ns.batchId,
          parentCode: ns.parentCode,
          roomKey: ns.roomType,
          isoDate: ns.isoDate
        });
        if (nk) nightChecks.push({ ns, nightKey: nk, docName: fsDocName(env, OPS_COLLECTIONS.ALLOTMENT_NIGHTS, nk) });
      }
    }

    const snapMap = await tx.batchGet([splitDocName, ...nightChecks.map((n) => n.docName)]);
    const existing = snapMap.get(splitDocName)?.data || null;

    let wouldExceedAvailable = false;
    for (const nc of nightChecks) {
      const nData = snapMap.get(nc.docName)?.data || null;
      if (nData) {
        const avail = normalizeNullableInt(nData.available);
        if (avail !== null && nc.ns.roomsCount > avail) {
          wouldExceedAvailable = true;
        }
        // NOTE: NEVER deduct confirmedDeducted or available on propose_split!
        tx.set(OPS_COLLECTIONS.ALLOTMENT_NIGHTS, nc.nightKey, {
          ...nData,
          proposedPending: Number(nData.proposedPending || 0) + Number(nc.ns.roomsCount || 0),
          updatedAt: nowIso
        });
      }
    }

    const splitDoc = {
      ...(existing || {}),
      splitId,
      dataEnv,
      supplierCode,
      hotelName: sanitizeOpsText(body.hotelName || existing?.hotelName || '', 160),
      batchId,
      batchLabel: sanitizeOpsText(body.batchLabel || existing?.batchLabel || batchId, 80),
      parentCode: normalizeNullableText(body.parentCode ?? existing?.parentCode, 32)?.toUpperCase() || null,
      childCode: normalizeNullableText(body.childCode ?? existing?.childCode ?? splitId, 32)?.toUpperCase() || null,
      internalOrderCode: normalizeNullableText(body.internalOrderCode ?? existing?.internalOrderCode, 40)?.toUpperCase() || null,
      roomType,
      roomsCount,
      adults: normalizeNullableInt(body.adults ?? existing?.adults),
      children: normalizeNullableInt(body.children ?? existing?.children),
      checkIn: normalizeNullableText(body.checkIn ?? existing?.checkIn, 16),
      checkOut: normalizeNullableText(body.checkOut ?? existing?.checkOut, 16),
      nightSources,
      commercialRoomLines: Array.isArray(body.commercialRoomLines) ? body.commercialRoomLines : (existing?.commercialRoomLines || []),
      physicalRooms: Array.isArray(body.physicalRooms) ? body.physicalRooms : (existing?.physicalRooms || []),
      guests: normalizeGuestSlots(body.guests ?? existing?.guests ?? [], Number(body.adults ?? existing?.adults ?? 0)),
      status: isIncomplete ? QUY_OM_SPLIT_STATUSES.PENDING_INCOMPLETE : QUY_OM_SPLIT_STATUSES.PROPOSED,
      inventoryDeducted: false,
      deductedNightKeys: existing?.deductedNightKeys || [],
      missingFields,
      wouldExceedAvailable,
      roomingVersion: Number(existing?.roomingVersion || 1),
      hotelNote: normalizeNullableText(body.hotelNote ?? existing?.hotelNote, 300),
      salesEmail: actor.email || existing?.salesEmail || '',
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.ALLOTMENT_SPLITS, splitId, splitDoc);

    const evtKey = buildAllotmentEventDedupKey({
      supplierCode,
      eventType: 'SPLIT_PROPOSED',
      code: splitDoc.childCode || splitId,
      isoDate: splitDoc.checkIn || 'NODATE',
      fingerprint: fnv1aShort(`${splitId}|${roomsCount ?? 'null'}|${roomType || 'null'}`)
    });
    tx.set(OPS_COLLECTIONS.ALLOTMENT_EVENTS, evtKey, {
      dedupKey: evtKey,
      dataEnv,
      eventType: 'SPLIT_PROPOSED',
      splitId,
      status: splitDoc.status,
      inventoryDeducted: false,
      wouldExceedAvailable,
      actorEmail: actor.email || '',
      createdAt: nowIso
    });
    appendOpsAuditInTx(tx, {
      actor,
      action: 'quyom_propose_split',
      entityType: 'allotment_split',
      entityId: splitId,
      dataEnv,
      detail: { status: splitDoc.status, roomsCount, roomType, wouldExceedAvailable }
    });
    return { split: splitDoc, wouldExceedAvailable };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txResult }, 200, corsHeaders);
}

async function handleConfirmSplit(body, { env, saToken, actor, dataEnv, fetcher, corsHeaders }) {
  const splitId = cleanOpsDocId(String(body.splitId || body.childCode || ''), 64);
  if (!splitId) {
    return jsonResponse({ ok: false, error: 'MISSING_SPLIT_ID' }, 400, corsHeaders);
  }
  const nowIso = new Date().toISOString();

  // Pre-read split doc if caller only passed splitId so we know exact nightKeys for single tx.batchGet
  const preSplit = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ALLOTMENT_SPLITS, splitId, fetcher).catch(() => null);
  const seed = preSplit?.data || {};
  const nightSources = buildNormalizedNightSources(body, seed);
  if (nightSources.length > MAX_TX_NIGHTS) {
    return jsonResponse({ ok: false, error: 'MAX_31_NIGHTS_EXCEEDED' }, 400, corsHeaders);
  }

  const roomType = normalizeNullableText(body.roomType ?? seed.roomType, 120);
  const roomsCount = normalizeNullableInt(body.roomsCount ?? seed.roomsCount);
  const guests = normalizeGuestSlots(body.guests ?? seed.guests ?? [], Number(body.adults ?? seed.adults ?? 0));
  const physicalRooms = Array.isArray(body.physicalRooms) ? body.physicalRooms : (seed.physicalRooms || []);
  const commercialRoomLines = Array.isArray(body.commercialRoomLines) ? body.commercialRoomLines : (seed.commercialRoomLines || []);
  const supplierPolicy = (body.supplierPolicy && typeof body.supplierPolicy === 'object')
    ? body.supplierPolicy
    : (seed.supplierPolicy || {});

  // Per-NCC guest-name policy check (Case 6 & Case 16)
  const policyEval = validateQuyOmGuestPolicy({ guests, physicalRooms, adults: body.adults ?? seed.adults }, supplierPolicy);
  if (!policyEval.allowed) {
    return jsonResponse({
      ok: false,
      error: policyEval.code,
      message: policyEval.message,
      policyEval
    }, 422, corsHeaders);
  }

  // Missing required fields check (NEVER coerce missing to 0!)
  const missingFields = [];
  if (!roomType && !commercialRoomLines.length) missingFields.push('roomType');
  if (roomsCount === null && !commercialRoomLines.length) missingFields.push('roomsCount');
  if (!nightSources.length) missingFields.push('stayDates');
  if (missingFields.length > 0) {
    return jsonResponse({
      ok: false,
      error: 'MISSING_REQUIRED_FIELDS',
      missingFields,
      message: 'Thiếu dữ kiện hạng phòng / số phòng / ngày ở — không được phép trừ tồn quỹ.'
    }, 422, corsHeaders);
  }

  const commVsPhys = evaluateCommercialVsPhysicalRooms({
    commercialRoomLines,
    physicalRooms,
    nightsCount: nightSources.length,
    deductionBasis: body.deductionBasis || seed.deductionBasis || null,
    hasParentFundLink: Boolean(body.parentCode || seed.parentCode || nightSources.some((ns) => ns.parentCode))
  });
  if (commVsPhys.inventoryChangeBlocked) {
    return jsonResponse({
      ok: false,
      error: 'INVENTORY_BASIS_UNRESOLVED',
      requiredBeforeInventoryUpdate: commVsPhys.requiredBeforeInventoryUpdate,
      commercialVsPhysical: commVsPhys
    }, 422, corsHeaders);
  }

  const verifiedSources = nightSources.filter((ns) => ns.parentCode && ns.verified !== false && ns.roomsCount > 0 && ns.roomType && ns.isoDate);
  if (verifiedSources.length > MAX_TX_NIGHTS) {
    return jsonResponse({ ok: false, error: 'MAX_31_NIGHTS_EXCEEDED' }, 400, corsHeaders);
  }

  try {
    const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
      const splitDocName = fsDocName(env, OPS_COLLECTIONS.ALLOTMENT_SPLITS, splitId);
      const targets = verifiedSources.map((ns) => {
        const nk = buildAllotmentNightKey({
          supplierCode: ns.supplierCode,
          batchId: ns.batchId,
          parentCode: ns.parentCode,
          roomKey: ns.roomType,
          isoDate: ns.isoDate
        });
        return { ns, nightKey: nk, docName: fsDocName(env, OPS_COLLECTIONS.ALLOTMENT_NIGHTS, nk) };
      });

      const snapMap = await tx.batchGet([splitDocName, ...targets.map((t) => t.docName)]);
      const curSplit = snapMap.get(splitDocName)?.data || seed || {};

      // Idempotency: already confirmed -> return cleanly without double deduction!
      if (curSplit.status === QUY_OM_SPLIT_STATUSES.CONFIRMED && curSplit.inventoryDeducted === true) {
        return { alreadyConfirmed: true, split: curSplit };
      }

      // Atomic anti-oversell check across ALL verified nights
      for (const t of targets) {
        const nSnap = snapMap.get(t.docName);
        if (!nSnap?.exists || !nSnap.data) {
          throw Object.assign(new Error('PARENT_NIGHT_NOT_FOUND'), { status: 404, code: 'PARENT_NIGHT_NOT_FOUND', nightKey: t.nightKey });
        }
        const avail = normalizeNullableInt(nSnap.data.available);
        if (avail === null || avail < t.ns.roomsCount) {
          throw Object.assign(new Error('OVERSELL_PREVENTED'), {
            status: 409,
            code: 'OVERSELL_PREVENTED',
            nightKey: t.nightKey,
            requested: t.ns.roomsCount,
            available: avail
          });
        }
      }

      const deductedNightKeys = [];
      const wasProposed = curSplit.status === QUY_OM_SPLIT_STATUSES.PROPOSED;
      for (const t of targets) {
        const nData = snapMap.get(t.docName).data;
        const nextConfirmed = Number(nData.confirmedDeducted || 0) + Number(t.ns.roomsCount);
        const totalQuota = Number(nData.totalQuota || 0);
        const nextAvail = Math.max(0, totalQuota - nextConfirmed);
        const nextProposed = wasProposed
          ? Math.max(0, Number(nData.proposedPending || 0) - Number(t.ns.roomsCount))
          : Number(nData.proposedPending || 0);
        tx.set(OPS_COLLECTIONS.ALLOTMENT_NIGHTS, t.nightKey, {
          ...nData,
          confirmedDeducted: nextConfirmed,
          available: nextAvail,
          proposedPending: nextProposed,
          updatedAt: nowIso
        });
        deductedNightKeys.push({
          nightKey: t.nightKey,
          roomsCount: t.ns.roomsCount,
          parentCode: t.ns.parentCode,
          isoDate: t.ns.isoDate
        });
      }

      const supplierCode = cleanOpsDocId(String(body.supplierCode || curSplit.supplierCode || verifiedSources[0]?.supplierCode || '').toUpperCase(), 32);
      const batchId = cleanOpsDocId(String(body.batchId || curSplit.batchId || verifiedSources[0]?.batchId || 'DEFAULT').toUpperCase(), 32);
      const finalSplit = {
        ...curSplit,
        splitId,
        dataEnv,
        supplierCode,
        hotelName: sanitizeOpsText(body.hotelName || curSplit.hotelName || '', 160),
        batchId,
        batchLabel: sanitizeOpsText(body.batchLabel || curSplit.batchLabel || batchId, 80),
        parentCode: normalizeNullableText(body.parentCode ?? curSplit.parentCode ?? verifiedSources[0]?.parentCode, 32)?.toUpperCase() || null,
        childCode: normalizeNullableText(body.childCode ?? curSplit.childCode ?? splitId, 32)?.toUpperCase() || null,
        internalOrderCode: normalizeNullableText(body.internalOrderCode ?? curSplit.internalOrderCode, 40)?.toUpperCase() || null,
        roomType,
        roomsCount,
        adults: normalizeNullableInt(body.adults ?? curSplit.adults),
        children: normalizeNullableInt(body.children ?? curSplit.children),
        checkIn: normalizeNullableText(body.checkIn ?? curSplit.checkIn, 16),
        checkOut: normalizeNullableText(body.checkOut ?? curSplit.checkOut, 16),
        nightSources,
        commercialRoomLines,
        physicalRooms,
        guests,
        supplierPolicy,
        status: QUY_OM_SPLIT_STATUSES.CONFIRMED,
        inventoryDeducted: true,
        deductedNightKeys,
        verifiedNightsCount: verifiedSources.length,
        unverifiedNightsCount: nightSources.length - verifiedSources.length,
        roomingVersion: Number(curSplit.roomingVersion || 1),
        totalAmountVnd: normalizeNullableAmountVnd(body.totalAmountVnd ?? curSplit.totalAmountVnd),
        hotelNote: normalizeNullableText(body.hotelNote ?? curSplit.hotelNote, 300),
        confirmedByEmail: actor.email || '',
        confirmedAt: nowIso,
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.ALLOTMENT_SPLITS, splitId, finalSplit);

      const evtKey = buildAllotmentEventDedupKey({
        supplierCode,
        eventType: 'SPLIT_CONFIRMED',
        code: finalSplit.childCode || splitId,
        isoDate: finalSplit.checkIn || 'NODATE',
        fingerprint: fnv1aShort(`${splitId}|${deductedNightKeys.map((d) => `${d.nightKey}:${d.roomsCount}`).join(',')}`)
      });
      tx.set(OPS_COLLECTIONS.ALLOTMENT_EVENTS, evtKey, {
        dedupKey: evtKey,
        dataEnv,
        eventType: 'SPLIT_CONFIRMED',
        splitId,
        deductedNightKeys,
        actorEmail: actor.email || '',
        createdAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'quyom_confirm_split',
        entityType: 'allotment_split',
        entityId: splitId,
        dataEnv,
        detail: { deductedNightKeys, roomsCount, roomType }
      });

      return { alreadyConfirmed: false, split: finalSplit, deductedNightKeys };
    }, { fetcher });

    return jsonResponse({ ok: true, ...txResult }, 200, corsHeaders);
  } catch (err) {
    if (err?.code === 'OVERSELL_PREVENTED' || err?.status === 409) {
      return jsonResponse({
        ok: false,
        error: err.code || 'OVERSELL_PREVENTED',
        nightKey: err.nightKey || '',
        requested: err.requested ?? null,
        available: err.available ?? null,
        message: 'Không đủ tồn quỹ để xác nhận tách CODE (chặn bán quá quỹ).'
      }, 409, corsHeaders);
    }
    if (err?.code === 'PARENT_NIGHT_NOT_FOUND') {
      return jsonResponse({
        ok: false,
        error: 'PARENT_NIGHT_NOT_FOUND',
        nightKey: err.nightKey || ''
      }, 404, corsHeaders);
    }
    throw err;
  }
}

async function handleCancelSplit(body, { env, saToken, actor, dataEnv, fetcher, corsHeaders }) {
  const splitId = cleanOpsDocId(String(body.splitId || body.childCode || ''), 64);
  if (!splitId) return jsonResponse({ ok: false, error: 'MISSING_SPLIT_ID' }, 400, corsHeaders);
  const cancelStage = String(body.cancelStage || 'pending').trim().toLowerCase() === 'confirmed' ? 'confirmed' : 'pending';
  const nowIso = new Date().toISOString();

  const preSplit = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ALLOTMENT_SPLITS, splitId, fetcher).catch(() => null);
  if (!preSplit?.data) {
    return jsonResponse({ ok: false, error: 'SPLIT_NOT_FOUND' }, 404, corsHeaders);
  }
  const preDeducted = Array.isArray(preSplit.data.deductedNightKeys) ? preSplit.data.deductedNightKeys : [];
  if (preDeducted.length > MAX_TX_NIGHTS) {
    return jsonResponse({ ok: false, error: 'MAX_31_NIGHTS_EXCEEDED' }, 400, corsHeaders);
  }

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const splitDocName = fsDocName(env, OPS_COLLECTIONS.ALLOTMENT_SPLITS, splitId);
    const nightTargets = cancelStage === 'confirmed'
      ? preDeducted.map((d) => ({ ...d, docName: fsDocName(env, OPS_COLLECTIONS.ALLOTMENT_NIGHTS, d.nightKey) }))
      : [];
    const snapMap = await tx.batchGet([splitDocName, ...nightTargets.map((n) => n.docName)]);
    const curSplit = snapMap.get(splitDocName)?.data;
    if (!curSplit) throw Object.assign(new Error('SPLIT_NOT_FOUND'), { status: 404 });

    if (cancelStage === 'pending') {
      const updated = {
        ...curSplit,
        status: QUY_OM_SPLIT_STATUSES.PENDING_CANCEL_CONFIRMATION,
        cancelPendingWarning: 'Đang chờ NCC xác nhận hủy',
        cancelRequestedAt: nowIso,
        cancelRequestedBy: actor.email || '',
        updatedAt: nowIso
      };
      tx.set(OPS_COLLECTIONS.ALLOTMENT_SPLITS, splitId, updated);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'quyom_cancel_split_pending',
        entityType: 'allotment_split',
        entityId: splitId,
        dataEnv,
        detail: { stockReleased: false }
      });
      return { split: updated, stockReleased: false, returnedNights: [] };
    }

    // Confirmed cancel -> return stock strictly to exact original parent CODE & nights
    if (curSplit.status === QUY_OM_SPLIT_STATUSES.CONFIRMED_CANCELLED) {
      return { alreadyCancelled: true, split: curSplit, stockReleased: false, returnedNights: [] };
    }

    const returnedNights = [];
    if (curSplit.inventoryDeducted === true && Array.isArray(curSplit.deductedNightKeys)) {
      for (const entry of curSplit.deductedNightKeys) {
        const docName = fsDocName(env, OPS_COLLECTIONS.ALLOTMENT_NIGHTS, entry.nightKey);
        const nData = snapMap.get(docName)?.data;
        if (nData) {
          const nextConfirmed = Math.max(0, Number(nData.confirmedDeducted || 0) - Number(entry.roomsCount || 0));
          const totalQuota = Number(nData.totalQuota || 0);
          const nextAvail = Math.max(0, totalQuota - nextConfirmed);
          tx.set(OPS_COLLECTIONS.ALLOTMENT_NIGHTS, entry.nightKey, {
            ...nData,
            confirmedDeducted: nextConfirmed,
            available: nextAvail,
            updatedAt: nowIso
          });
          returnedNights.push({
            nightKey: entry.nightKey,
            parentCode: entry.parentCode || nData.parentCode || '',
            isoDate: entry.isoDate || nData.isoDate || '',
            returnedRooms: Number(entry.roomsCount || 0),
            availableAfter: nextAvail
          });
        }
      }
    }

    const cancelledSplit = {
      ...curSplit,
      status: QUY_OM_SPLIT_STATUSES.CONFIRMED_CANCELLED,
      inventoryDeducted: false,
      cancelPendingWarning: null,
      cancelledAt: nowIso,
      cancelledBy: actor.email || '',
      returnedNights,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.ALLOTMENT_SPLITS, splitId, cancelledSplit);

    const evtKey = buildAllotmentEventDedupKey({
      supplierCode: curSplit.supplierCode || 'SUP',
      eventType: 'CANCEL_CONFIRMED',
      code: curSplit.childCode || splitId,
      isoDate: curSplit.checkIn || 'NODATE',
      fingerprint: fnv1aShort(`${splitId}|cancelled|${returnedNights.length}`)
    });
    tx.set(OPS_COLLECTIONS.ALLOTMENT_EVENTS, evtKey, {
      dedupKey: evtKey,
      dataEnv,
      eventType: 'CANCEL_CONFIRMED',
      splitId,
      returnedNights,
      actorEmail: actor.email || '',
      createdAt: nowIso
    });
    appendOpsAuditInTx(tx, {
      actor,
      action: 'quyom_cancel_split_confirmed',
      entityType: 'allotment_split',
      entityId: splitId,
      dataEnv,
      detail: { returnedNights }
    });
    return { split: cancelledSplit, stockReleased: returnedNights.length > 0, returnedNights };
  }, { fetcher });

  return jsonResponse({ ok: true, ...txResult }, 200, corsHeaders);
}

async function handleUpdateGuestNames(body, { env, saToken, actor, dataEnv, fetcher, corsHeaders }) {
  const splitId = cleanOpsDocId(String(body.splitId || body.childCode || ''), 64);
  if (!splitId) return jsonResponse({ ok: false, error: 'MISSING_SPLIT_ID' }, 400, corsHeaders);
  const expectedVersion = normalizeNullableInt(body.expectedVersion);
  if (expectedVersion === null) {
    return jsonResponse({
      ok: false,
      error: 'MISSING_EXPECTED_VERSION',
      message: 'Bắt buộc truyền expectedVersion (khóa lạc quan) khi cập nhật tên khách.'
    }, 400, corsHeaders);
  }
  const transferToSplitId = cleanOpsDocId(String(body.transferToSplitId || ''), 64);
  const nowIso = new Date().toISOString();

  try {
    const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
      const splitDocName = fsDocName(env, OPS_COLLECTIONS.ALLOTMENT_SPLITS, splitId);
      const toRead = [splitDocName];
      const targetDocName = transferToSplitId ? fsDocName(env, OPS_COLLECTIONS.ALLOTMENT_SPLITS, transferToSplitId) : '';
      if (targetDocName) toRead.push(targetDocName);

      const snapMap = await tx.batchGet(toRead);
      const curSplit = snapMap.get(splitDocName)?.data;
      if (!curSplit) {
        throw Object.assign(new Error('SPLIT_NOT_FOUND'), { status: 404, code: 'SPLIT_NOT_FOUND' });
      }
      const curVersion = Number(curSplit.roomingVersion || 1);
      if (expectedVersion !== curVersion) {
        throw Object.assign(new Error('VERSION_CONFLICT'), {
          status: 409,
          code: 'VERSION_CONFLICT',
          currentVersion: curVersion,
          currentVersionHash: computeRoomingVersionHash([curSplit])
        });
      }

      const prevGuests = normalizeGuestSlots(curSplit.guests || []);
      let nextGuests = body.guests !== undefined
        ? normalizeGuestSlots(body.guests, Number(curSplit.adults || 0))
        : prevGuests.slice();
      const nextPhysical = Array.isArray(body.physicalRooms)
        ? body.physicalRooms.map((p, idx) => ({
            physicalRoomId: String(p.physicalRoomId || curSplit.physicalRooms?.[idx]?.physicalRoomId || `PR${idx + 1}`),
            roomType: normalizeNullableText(p.roomType || curSplit.physicalRooms?.[idx]?.roomType, 120),
            bedType: normalizeNullableText(p.bedType || curSplit.physicalRooms?.[idx]?.bedType, 40),
            connectingGroupId: normalizeNullableText(p.connectingGroupId ?? curSplit.physicalRooms?.[idx]?.connectingGroupId, 40),
            isConnecting: Boolean(p.isConnecting === true || p.connectingGroupId || curSplit.physicalRooms?.[idx]?.connectingGroupId),
            guests: normalizeGuestSlots(p.guests || [])
          }))
        : (curSplit.physicalRooms || []);

      // Optional atomic guest transfer to another child CODE (Case 19)
      let transferredGuest = null;
      let targetSplitUpdated = null;
      if (transferToSplitId && targetDocName) {
        const targetCur = snapMap.get(targetDocName)?.data;
        if (!targetCur) {
          throw Object.assign(new Error('TARGET_SPLIT_NOT_FOUND'), { status: 404, code: 'TARGET_SPLIT_NOT_FOUND' });
        }
        const slotId = String(body.transferGuestSlotId || '').trim();
        const guestName = String(body.transferGuestName || '').trim();
        const idx = nextGuests.findIndex((g) => (slotId && g.guestSlotId === slotId) || (guestName && g.fullName === guestName));
        if (idx >= 0) {
          transferredGuest = nextGuests.splice(idx, 1)[0];
          const targetGuests = normalizeGuestSlots(targetCur.guests || []);
          targetGuests.push({ ...transferredGuest, transferredFrom: splitId });
          targetSplitUpdated = {
            ...targetCur,
            guests: targetGuests,
            roomingVersion: Number(targetCur.roomingVersion || 1) + 1,
            updatedAt: nowIso
          };
          tx.set(OPS_COLLECTIONS.ALLOTMENT_SPLITS, transferToSplitId, targetSplitUpdated);
        }
      }

      const nextVersion = curVersion + 1;
      const auditTrail = Array.isArray(curSplit.auditTrail) ? curSplit.auditTrail.slice(-24) : [];
      auditTrail.push({
        action: transferredGuest ? 'GUEST_TRANSFERRED' : 'GUEST_NAMES_UPDATED',
        actorEmail: actor.email || '',
        fromVersion: curVersion,
        toVersion: nextVersion,
        beforeGuests: prevGuests.map((g) => g.fullName),
        afterGuests: nextGuests.map((g) => g.fullName),
        transferredGuest: transferredGuest ? transferredGuest.fullName : null,
        transferToSplitId: transferredGuest ? transferToSplitId : null,
        at: nowIso
      });

      const updatedSplit = {
        ...curSplit,
        guests: nextGuests,
        physicalRooms: nextPhysical,
        roomingVersion: nextVersion,
        auditTrail,
        updatedAt: nowIso
      };
      // IMPORTANT: NEVER touch ops_allotment_nights here -> 0 extra inventory deduction!
      tx.set(OPS_COLLECTIONS.ALLOTMENT_SPLITS, splitId, updatedSplit);

      appendOpsAuditInTx(tx, {
        actor,
        action: transferredGuest ? 'quyom_transfer_guest' : 'quyom_update_guest_names',
        entityType: 'allotment_split',
        entityId: splitId,
        dataEnv,
        detail: {
          fromVersion: curVersion,
          toVersion: nextVersion,
          inventoryDeductedDelta: 0,
          transferToSplitId: transferredGuest ? transferToSplitId : ''
        }
      });

      return {
        split: updatedSplit,
        targetSplit: targetSplitUpdated,
        versionHash: computeRoomingVersionHash([updatedSplit]),
        inventoryChanged: false
      };
    }, { fetcher });

    return jsonResponse({ ok: true, ...txResult }, 200, corsHeaders);
  } catch (err) {
    if (err?.code === 'VERSION_CONFLICT') {
      return jsonResponse({
        ok: false,
        error: 'VERSION_CONFLICT',
        currentVersion: err.currentVersion,
        currentVersionHash: err.currentVersionHash,
        message: `Xung đột phiên bản (hiện tại v${err.currentVersion}). Vui lòng tải lại trước khi lưu.`
      }, 409, corsHeaders);
    }
    if (err?.status === 404) {
      return jsonResponse({ ok: false, error: err.code || 'SPLIT_NOT_FOUND' }, 404, corsHeaders);
    }
    throw err;
  }
}

function filterRoomingRecords(splits = [], nights = [], filters = {}) {
  const supFilter = cleanOpsDocId(String(filters.supplierCode || '').toUpperCase(), 32);
  const batchFilter = cleanOpsDocId(String(filters.batchId || '').toUpperCase(), 32);
  const roomFilter = foldAscii(filters.roomType || '');
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(String(filters.fromDate || '').slice(0, 10))
    ? String(filters.fromDate).slice(0, 10)
    : '';
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(String(filters.toDate || '').slice(0, 10))
    ? String(filters.toDate).slice(0, 10)
    : '';

  const filteredNights = nights.filter((n) => {
    if (!n) return false;
    if (supFilter && String(n.supplierCode || '').toUpperCase() !== supFilter) return false;
    if (batchFilter && String(n.batchId || '').toUpperCase() !== batchFilter) return false;
    if (roomFilter && !foldAscii(n.roomType).includes(roomFilter)) return false;
    if (fromDate && String(n.isoDate || '') < fromDate) return false;
    if (toDate && String(n.isoDate || '') >= toDate) return false;
    return true;
  });

  const filteredSplits = splits.filter((s) => {
    if (!s) return false;
    if (supFilter && String(s.supplierCode || '').toUpperCase() !== supFilter) return false;
    if (batchFilter && String(s.batchId || '').toUpperCase() !== batchFilter) return false;
    if (roomFilter) {
      const matchMain = foldAscii(s.roomType).includes(roomFilter);
      const matchPhys = Array.isArray(s.physicalRooms) && s.physicalRooms.some((p) => foldAscii(p.roomType).includes(roomFilter));
      const matchComm = Array.isArray(s.commercialRoomLines) && s.commercialRoomLines.some((c) => foldAscii(c.roomType).includes(roomFilter));
      if (!matchMain && !matchPhys && !matchComm) return false;
    }
    if (fromDate && s.checkOut && String(s.checkOut) <= fromDate) return false;
    if (toDate && s.checkIn && String(s.checkIn) >= toDate) return false;
    return true;
  });

  return { filteredNights, filteredSplits };
}

async function handleGetRoomingList(body, { env, saToken, roleScope, dataEnv, fetcher, corsHeaders }) {
  const rawNights = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ALLOTMENT_NIGHTS, { maxPages: 3, pageSize: 300, maxDocs: 900 }, fetcher).catch(() => []);
  const nightsAll = rawNights
    .map((d) => d.data)
    .filter((d) => d && (!d.dataEnv || d.dataEnv === dataEnv));

  // STRICT CTV RBAC: return ONLY public available summary (0 internal codes / 0 NET / 0 guests / 0 audit logs!)
  if (roleScope === 'ctv') {
    const { filteredNights } = filterRoomingRecords([], nightsAll, body);
    const summary = buildQuyOmCtvPublicSummary(filteredNights);
    return jsonResponse({
      ok: true,
      roleScope: 'ctv',
      summary
    }, 200, corsHeaders);
  }

  const rawSplits = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ALLOTMENT_SPLITS, { maxPages: 3, pageSize: 300, maxDocs: 900 }, fetcher).catch(() => []);
  const splitsAll = rawSplits
    .map((d) => d.data)
    .filter((d) => d && (!d.dataEnv || d.dataEnv === dataEnv));

  const { filteredNights, filteredSplits } = filterRoomingRecords(splitsAll, nightsAll, body);

  // Build dropdown facet lists from all active Quy Om records
  const hotelMap = new Map();
  const batchMap = new Map();
  const roomSet = new Set();
  for (const n of nightsAll) {
    if (n.supplierCode && !hotelMap.has(n.supplierCode)) {
      hotelMap.set(n.supplierCode, { supplierCode: n.supplierCode, hotelName: n.hotelName || n.supplierCode });
    }
    if (n.supplierCode && n.batchId) {
      const bKey = `${n.supplierCode}__${n.batchId}__${n.parentCode || ''}`;
      if (!batchMap.has(bKey)) {
        batchMap.set(bKey, {
          compositeBatchKey: bKey,
          supplierCode: n.supplierCode,
          batchId: n.batchId,
          batchLabel: n.batchLabel || n.batchId,
          parentCode: n.parentCode || ''
        });
      }
    }
    if (n.roomType) roomSet.add(n.roomType);
  }
  for (const s of splitsAll) {
    if (s.supplierCode && !hotelMap.has(s.supplierCode)) {
      hotelMap.set(s.supplierCode, { supplierCode: s.supplierCode, hotelName: s.hotelName || s.supplierCode });
    }
    if (s.roomType) roomSet.add(s.roomType);
  }

  const cleanRoomingList = formatCleanRoomingListForSupplier(filteredSplits, {
    policyBySupplier: body.policyBySupplier || {}
  });
  const auditLog = filteredSplits.flatMap((s) =>
    (Array.isArray(s.auditTrail) ? s.auditTrail : []).map((a) => ({ ...a, splitId: s.splitId }))
  );

  return jsonResponse({
    ok: true,
    roleScope: 'staff',
    versionHash: cleanRoomingList.versionHash,
    roomingVersionMax: cleanRoomingList.roomingVersionMax,
    hotels: Array.from(hotelMap.values()),
    batches: Array.from(batchMap.values()),
    roomTypes: Array.from(roomSet).sort((a, b) => a.localeCompare(b, 'vi')),
    nights: filteredNights,
    splits: filteredSplits,
    cleanRoomingList,
    auditLog
  }, 200, corsHeaders);
}

async function handleRecordRoomingCopy(body, { env, saToken, actor, dataEnv, fetcher, corsHeaders }) {
  const clientVersionHash = String(body.clientVersionHash || '').trim();
  const rawSplits = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ALLOTMENT_SPLITS, { maxPages: 3, pageSize: 300, maxDocs: 900 }, fetcher).catch(() => []);
  const splitsAll = rawSplits
    .map((d) => d.data)
    .filter((d) => d && (!d.dataEnv || d.dataEnv === dataEnv));
  const { filteredSplits } = filterRoomingRecords(splitsAll, [], body);
  const currentFormatted = formatCleanRoomingListForSupplier(filteredSplits, {
    policyBySupplier: body.policyBySupplier || {}
  });

  const evalRes = evaluateRoomingCopyAttempt({
    currentVersionHash: currentFormatted.versionHash,
    clientVersionHash,
    hasRealEmailProof: false, // Copy action NEVER has real Gmail send proof!
    previousSnapshotRows: Array.isArray(body.previousSnapshotRows) ? body.previousSnapshotRows : null,
    currentSnapshotRows: currentFormatted.rows
  });

  if (!evalRes.ok && evalRes.stale) {
    return jsonResponse({
      ok: false,
      error: 'STALE_VERSION_WARNING',
      stale: true,
      copyStatus: QUY_OM_COPY_STATUSES.STALE_VERSION_BLOCKED,
      emailSent: false,
      clientVersionHash,
      currentVersionHash: currentFormatted.versionHash,
      diff: evalRes.diff,
      cleanRoomingList: currentFormatted,
      message: evalRes.message
    }, 409, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const evtKey = buildAllotmentEventDedupKey({
    supplierCode: body.supplierCode || 'ALL',
    eventType: 'ROOMING_COPIED',
    code: currentFormatted.versionHash,
    isoDate: nowIso.slice(0, 10),
    fingerprint: fnv1aShort(`${actor.email}|${Date.now()}`)
  });

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.ALLOTMENT_EVENTS, evtKey, {
      dedupKey: evtKey,
      dataEnv,
      eventType: 'ROOMING_COPIED',
      supplierCode: String(body.supplierCode || ''),
      batchId: String(body.batchId || ''),
      versionHash: currentFormatted.versionHash,
      copyStatus: QUY_OM_COPY_STATUSES.COPIED_NO_EMAIL_PROOF,
      emailSent: false,
      rowCount: currentFormatted.rows.length,
      actorEmail: actor.email || '',
      createdAt: nowIso
    });
    appendOpsAuditInTx(tx, {
      actor,
      action: 'quyom_record_rooming_copy',
      entityType: 'allotment_rooming',
      entityId: currentFormatted.versionHash,
      dataEnv,
      detail: {
        copyStatus: QUY_OM_COPY_STATUSES.COPIED_NO_EMAIL_PROOF,
        emailSent: false,
        rowCount: currentFormatted.rows.length
      }
    });
  }, { fetcher });

  return jsonResponse({
    ok: true,
    copyStatus: QUY_OM_COPY_STATUSES.COPIED_NO_EMAIL_PROOF,
    emailSent: false,
    versionHash: currentFormatted.versionHash,
    rowCount: currentFormatted.rows.length,
    message: evalRes.message
  }, 200, corsHeaders);
}

export async function onRequestGet(context) {
  const { request, env, fetcher = fetch } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);
  const auth = await resolveCallerRole(request, env, fetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || '' }, auth.status, corsHeaders);
  }
  const url = new URL(request.url);
  const sysCfg = await loadOpsSystemConfig(env, auth.saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
  const dataEnv = url.searchParams.get('dataEnv') === 'live' && sysCfg.activeDataEnv === 'live' ? 'live' : sysCfg.activeDataEnv;
  const queryBody = {
    supplierCode: url.searchParams.get('supplierCode') || '',
    batchId: url.searchParams.get('batchId') || '',
    roomType: url.searchParams.get('roomType') || '',
    fromDate: url.searchParams.get('fromDate') || '',
    toDate: url.searchParams.get('toDate') || ''
  };
  return handleGetRoomingList(queryBody, { env, saToken: auth.saToken, roleScope: auth.roleScope, dataEnv, fetcher, corsHeaders });
}

export async function onRequestPost(context) {
  const { request, env, fetcher = fetch } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  const auth = await resolveCallerRole(request, env, fetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || '' }, auth.status, corsHeaders);
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const nonQuyOmResp = assertQuyOmOnlyPayload(body, corsHeaders);
  if (nonQuyOmResp) return nonQuyOmResp;

  const action = String(body.action || '').trim().toLowerCase();
  const sysCfg = await loadOpsSystemConfig(env, auth.saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
  const dataEnv = body.dataEnv === 'live' && sysCfg.activeDataEnv === 'live' ? 'live' : sysCfg.activeDataEnv;

  if (action === 'get_rooming_list') {
    return handleGetRoomingList(body, { env, saToken: auth.saToken, roleScope: auth.roleScope, dataEnv, fetcher, corsHeaders });
  }

  // All remaining actions are strictly Staff-only!
  if (auth.roleScope !== 'staff') {
    return jsonResponse({
      ok: false,
      error: 'STAFF_ONLY_ACTION',
      message: 'Tài khoản CTV không được phép thao tác quản lý Quỹ Ôm nội bộ.'
    }, 403, corsHeaders);
  }

  const personaBlocked = assertNotReadOnlyPersona(auth.actor, corsHeaders);
  if (personaBlocked) return personaBlocked;

  const ctx = { env, saToken: auth.saToken, actor: auth.actor, dataEnv, fetcher, corsHeaders };
  if (action === 'ingest_event') return handleIngestEvent(body, ctx);
  if (action === 'propose_split') return handleProposeSplit(body, ctx);
  if (action === 'confirm_split') return handleConfirmSplit(body, ctx);
  if (action === 'cancel_split') return handleCancelSplit(body, ctx);
  if (action === 'update_guest_names') return handleUpdateGuestNames(body, ctx);
  if (action === 'record_rooming_copy') return handleRecordRoomingCopy(body, ctx);

  return jsonResponse({ ok: false, error: 'UNSUPPORTED_ACTION', action }, 400, corsHeaders);
}
