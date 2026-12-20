/**
 * Times Travel CTV v6.8.1 — Ops Suppliers & Immutable Facility Mapping API (functions/api/ops-suppliers.js)
 * Actions:
 *   - list: list ops_suppliers + ambiguousSyncQueue (filter by q, serviceType, emailVerified)
 *   - seed_facilities: idempotent 1-to-1 seeding of NCC-000001.. via immutable ops_facilities/{facilityId}
 *   - create: Product/Admin creates supplier & NCC code ahead of Sheet (hotel/flight/car/ticket/landtour/restaurant/other)
 *   - update: updates supplier profile, bookingEmail & emailVerified
 *   - resolve_ambiguous: resolves an ambiguousSyncQueue entry to a supplierCode
 * Guards:
 *   - Blocks FORBIDDEN_PRICE_SHEET_ID on all inputs
 *   - Never matches or deduplicates suppliers by name or sheet row index
 */
import {
  isAllowedOrigin,
  isForbiddenTargetSheetId,
  normalizeVnPhone,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_SERVICE_TYPES,
  cleanOpsDocId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  fsGetDoc,
  fsListCollection,
  fsDocName,
  runFirestoreTransaction,
  appendOpsAuditInTx
} from '../_lib/opsFirestore.js';

const SUPPLIER_COUNTER_ID = 'global_NCC';
const AMBIGUOUS_QUEUE_DOC_ID = 'ambiguous_sync_queue';
const SEED_CHUNK_SIZE = 200; // <= 200 * 2 + 3 = 403 writes per Firestore transaction (< 500 cap)

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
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

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function formatSupplierCode(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `NCC-${String(n).padStart(6, '0')}`;
}

function normalizeServiceType(raw, fallback = 'hotel') {
  const v = String(raw || '').trim().toLowerCase();
  if (OPS_SERVICE_TYPES.includes(v)) return v;
  return fallback;
}

function normalizeEmail(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  return s && s.includes('@') ? s : '';
}

function canManageSuppliers(actor) {
  return Boolean(actor?.isSuperAdmin || actor?.isManager || actor?.isProduct);
}

function canUpdateSuppliers(actor) {
  return Boolean(actor?.isSuperAdmin || actor?.isManager || actor?.isProduct || actor?.isOperator);
}

async function assertNoForbiddenPriceSheet(body) {
  const candidates = [];
  const collectFromObj = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const key of ['sheetId', 'sourceSheetId', 'targetSheetId', 'priceSheetId', 'spreadsheetId', 'spreadsheetUrl', 'sourceUrl']) {
      if (obj[key]) candidates.push(obj[key]);
    }
  };
  collectFromObj(body);
  collectFromObj(body?.supplier);
  collectFromObj(body?.patch);
  if (Array.isArray(body?.facilities)) {
    for (const f of body.facilities) collectFromObj(f);
  }
  for (const val of candidates) {
    if (await isForbiddenTargetSheetId(val)) {
      throw Object.assign(new Error('Khong duoc phep dong bo hoac ghi vao bang tinh BAO GIA TOAN QUOC.'), {
        status: 403,
        code: 'FORBIDDEN_PRICE_SHEET'
      });
    }
  }
}

function buildAmbiguousEntryId(item, idx) {
  const fid = cleanOpsDocId(item?.facilityId || item?.id || '', 48);
  const nameSlug = foldVi(item?.name || item?.hotelName || item?.facilityName || `row_${idx}`)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleanOpsDocId(`amb_${fid || 'noid'}_${nameSlug || idx}`, 96);
}

async function handleList(env, saToken, body, fetcher, corsHeaders) {
  const pageSize = Math.min(1000, Math.max(50, Math.floor(Number(body?.pageSize) || 500)));
  const [listRes, queueDoc] = await Promise.all([
    fsListCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize, pageToken: String(body?.pageToken || '') }, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, fetcher).catch(() => null)
  ]);

  const qFold = foldVi(body?.q || '');
  const svcFilter = String(body?.serviceType || '').trim().toLowerCase();
  const hasEmailVerifiedFilter = body?.emailVerified !== undefined && body?.emailVerified !== null && body?.emailVerified !== '';
  const wantEmailVerified = body?.emailVerified === true || body?.emailVerified === 'true';
  const includeInactive = body?.includeInactive === true;

  let suppliers = (listRes?.docs || []).map((d) => ({
    supplierCode: d.id,
    ...(d.data || {})
  }));

  suppliers = suppliers.filter((s) => {
    if (!includeInactive && s.active === false) return false;
    if (svcFilter && svcFilter !== 'all' && String(s.serviceType || '').toLowerCase() !== svcFilter) return false;
    if (hasEmailVerifiedFilter && Boolean(s.emailVerified) !== wantEmailVerified) return false;
    if (qFold) {
      const hay = foldVi([
        s.supplierCode,
        s.name,
        s.facilityId,
        s.region,
        s.bookingEmail,
        s.phone,
        s.contactName,
        s.notes
      ].join(' '));
      if (!hay.includes(qFold)) return false;
    }
    return true;
  });

  suppliers.sort((a, b) => String(a.supplierCode || '').localeCompare(String(b.supplierCode || '')));

  const rawQueue = Array.isArray(queueDoc?.data?.entries) ? queueDoc.data.entries : [];
  const includeResolved = body?.includeResolved === true;
  const ambiguousSyncQueue = includeResolved
    ? rawQueue
    : rawQueue.filter((e) => e && e.status !== 'resolved');

  return jsonResponse({
    ok: true,
    suppliers,
    total: suppliers.length,
    nextPageToken: listRes?.nextPageToken || '',
    ambiguousSyncQueue,
    pendingAmbiguousCount: rawQueue.filter((e) => e && e.status !== 'resolved').length
  }, 200, corsHeaders);
}

async function handleSeedFacilities(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen khoi tao danh muc NCC.' },
      403,
      corsHeaders
    );
  }

  const facilities = Array.isArray(body?.facilities) ? body.facilities : null;
  if (!facilities || facilities.length === 0) {
    return jsonResponse({ ok: false, error: 'FACILITIES_REQUIRED', message: 'Can truyen mang facilities de khoi tao NCC.' }, 400, corsHeaders);
  }
  if (facilities.length > 600) {
    return jsonResponse({ ok: false, error: 'BATCH_TOO_LARGE', message: 'Toi da 600 co so moi lan khoi tao.' }, 400, corsHeaders);
  }

  const validItems = [];
  const ambiguousInputs = [];
  const seenInputIds = new Set();
  const nowIso = new Date().toISOString();

  facilities.forEach((raw, idx) => {
    const facilityId = cleanOpsDocId(raw?.facilityId || raw?.id || raw?.hotelId || raw?.publicId || '', 96);
    const name = sanitizeOpsText(raw?.name || raw?.hotelName || raw?.facilityName || '', 160);
    const candidateIds = Array.isArray(raw?.candidateIds) ? raw.candidateIds.filter(Boolean) : [];
    const isAmbiguous = Boolean(
      !facilityId
      || raw?.ambiguous === true
      || raw?.matchStatus === 'ambiguous'
      || candidateIds.length > 1
    );

    if (isAmbiguous) {
      ambiguousInputs.push({
        entryId: buildAmbiguousEntryId(raw, idx),
        facilityId,
        facilityName: name || `Co so #${idx + 1}`,
        region: sanitizeOpsText(raw?.region || raw?.location || '', 80),
        serviceType: normalizeServiceType(raw?.serviceType, 'hotel'),
        reason: !facilityId ? 'MISSING_FACILITY_ID' : 'AMBIGUOUS_MATCH',
        candidateIds: candidateIds.slice(0, 10),
        status: 'pending',
        createdAt: nowIso
      });
      return;
    }

    if (seenInputIds.has(facilityId)) {
      return;
    }
    seenInputIds.add(facilityId);
    validItems.push({
      facilityId,
      name: name || facilityId,
      region: sanitizeOpsText(raw?.region || raw?.location || '', 80),
      serviceType: normalizeServiceType(raw?.serviceType, 'hotel'),
      bookingEmail: normalizeEmail(raw?.bookingEmail || raw?.email || ''),
      emailVerified: Boolean(raw?.emailVerified === true && normalizeEmail(raw?.bookingEmail || raw?.email || '')),
      phone: normalizeVnPhone(raw?.phone || ''),
      contactName: sanitizeOpsText(raw?.contactName || '', 120),
      bankInfo: sanitizeOpsText(raw?.bankInfo || '', 300),
      paymentTerms: sanitizeOpsText(raw?.paymentTerms || '', 200),
      notes: sanitizeOpsText(raw?.notes || '', 600)
    });
  });

  const created = [];
  const skippedExisting = [];
  const ambiguousAdded = [];

  // Process valid items in chunks of <= 200 to stay well within Firestore 500 writes/tx cap
  const totalChunks = Math.max(1, Math.ceil(validItems.length / SEED_CHUNK_SIZE));
  for (let c = 0; c < totalChunks; c++) {
    const chunk = validItems.slice(c * SEED_CHUNK_SIZE, (c + 1) * SEED_CHUNK_SIZE);
    const isLastChunk = c === totalChunks - 1;
    const chunkAmbiguous = isLastChunk ? ambiguousInputs : [];
    if (chunk.length === 0 && chunkAmbiguous.length === 0) continue;

    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, SUPPLIER_COUNTER_ID);
      const queueName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID);
      const facilityNames = chunk.map((it) => fsDocName(env, OPS_COLLECTIONS.FACILITIES, it.facilityId));
      const toRead = [counterName, ...facilityNames];
      if (chunkAmbiguous.length > 0) toRead.push(queueName);

      const snapMap = await tx.batchGet(toRead);
      const counterData = snapMap.get(counterName)?.data || {};
      let seq = Math.max(0, Number(counterData.currentSeq) || 0);
      const chunkCreated = [];
      const chunkSkipped = [];

      for (const item of chunk) {
        const facDocName = fsDocName(env, OPS_COLLECTIONS.FACILITIES, item.facilityId);
        const existingFac = snapMap.get(facDocName);
        if (existingFac?.exists && existingFac.data?.supplierCode) {
          // Strict 1-to-1 idempotency: NEVER allocate a second NCC code for an existing facilityId
          chunkSkipped.push({
            facilityId: item.facilityId,
            supplierCode: existingFac.data.supplierCode,
            name: existingFac.data.facilityName || item.name
          });
          continue;
        }

        seq += 1;
        const supplierCode = formatSupplierCode(seq);

        tx.set(OPS_COLLECTIONS.FACILITIES, item.facilityId, {
          facilityId: item.facilityId,
          supplierCode,
          facilityName: item.name,
          region: item.region,
          serviceType: item.serviceType,
          active: true,
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        });

        tx.set(OPS_COLLECTIONS.SUPPLIERS, supplierCode, {
          supplierCode,
          facilityId: item.facilityId,
          name: item.name,
          serviceType: item.serviceType,
          region: item.region,
          bookingEmail: item.bookingEmail,
          emailVerified: item.emailVerified,
          emailVerifiedBy: item.emailVerified ? actor.email : '',
          emailVerifiedAt: item.emailVerified ? nowIso : '',
          phone: item.phone,
          contactName: item.contactName,
          bankInfo: item.bankInfo,
          paymentTerms: item.paymentTerms,
          notes: item.notes,
          source: 'facility_seed',
          active: true,
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        });

        chunkCreated.push({ facilityId: item.facilityId, supplierCode, name: item.name });
      }

      if (chunkCreated.length > 0) {
        tx.set(OPS_COLLECTIONS.COUNTERS, SUPPLIER_COUNTER_ID, {
          counterId: SUPPLIER_COUNTER_ID,
          prefix: 'NCC-',
          startNumber: 1,
          currentSeq: seq,
          updatedAt: nowIso
        });
      }

      const chunkAmbAdded = [];
      if (chunkAmbiguous.length > 0) {
        const prevQueueData = snapMap.get(queueName)?.data || {};
        const prevEntries = Array.isArray(prevQueueData.entries) ? prevQueueData.entries.slice() : [];
        const existingEntryIds = new Set(prevEntries.map((e) => e?.entryId).filter(Boolean));
        for (const amb of chunkAmbiguous) {
          if (existingEntryIds.has(amb.entryId)) continue;
          existingEntryIds.add(amb.entryId);
          prevEntries.push(amb);
          chunkAmbAdded.push(amb);
        }
        if (chunkAmbAdded.length > 0) {
          tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, {
            entries: prevEntries,
            updatedAt: nowIso
          });
        }
      }

      if (chunkCreated.length > 0 || chunkAmbAdded.length > 0) {
        appendOpsAuditInTx(tx, {
          actor,
          action: 'seed_facilities',
          entityType: 'supplier_batch',
          entityId: `chunk_${c + 1}`,
          dataEnv: 'shared',
          detail: {
            createdCount: chunkCreated.length,
            skippedExistingCount: chunkSkipped.length,
            ambiguousAddedCount: chunkAmbAdded.length
          }
        });
      }

      return { chunkCreated, chunkSkipped, chunkAmbAdded };
    }, { fetcher });

    created.push(...txOut.chunkCreated);
    skippedExisting.push(...txOut.chunkSkipped);
    ambiguousAdded.push(...txOut.chunkAmbAdded);
  }

  return jsonResponse({
    ok: true,
    createdCount: created.length,
    skippedExistingCount: skippedExisting.length,
    ambiguousCount: ambiguousAdded.length,
    created,
    skippedExisting,
    ambiguousAdded
  }, 200, corsHeaders);
}

async function handleCreateSupplier(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen tao ho so NCC.' },
      403,
      corsHeaders
    );
  }

  const src = (body?.supplier && typeof body.supplier === 'object') ? body.supplier : body;
  const name = sanitizeOpsText(src?.name || '', 160);
  if (!name) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_NAME_REQUIRED', message: 'Vui long nhap ten nha cung cap.' }, 400, corsHeaders);
  }

  const serviceType = normalizeServiceType(src?.serviceType, 'hotel');
  const facilityId = cleanOpsDocId(src?.facilityId || '', 96);
  const bookingEmail = normalizeEmail(src?.bookingEmail || '');
  const emailVerified = Boolean(src?.emailVerified === true && bookingEmail);
  const nowIso = new Date().toISOString();

  const supplier = await runFirestoreTransaction(env, saToken, async (tx) => {
    const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, SUPPLIER_COUNTER_ID);
    const toRead = [counterName];
    const facName = facilityId ? fsDocName(env, OPS_COLLECTIONS.FACILITIES, facilityId) : '';
    if (facName) toRead.push(facName);

    const snapMap = await tx.batchGet(toRead);
    if (facName && snapMap.get(facName)?.exists) {
      const existingCode = snapMap.get(facName)?.data?.supplierCode || '';
      throw Object.assign(new Error(`Co so ${facilityId} da co ma NCC ${existingCode}.`), {
        status: 409,
        code: 'FACILITY_ALREADY_MAPPED'
      });
    }

    const counterData = snapMap.get(counterName)?.data || {};
    const nextSeq = Math.max(0, Number(counterData.currentSeq) || 0) + 1;
    const supplierCode = formatSupplierCode(nextSeq);

    const doc = {
      supplierCode,
      facilityId,
      name,
      serviceType,
      region: sanitizeOpsText(src?.region || '', 80),
      bookingEmail,
      emailVerified,
      emailVerifiedBy: emailVerified ? actor.email : '',
      emailVerifiedAt: emailVerified ? nowIso : '',
      phone: normalizeVnPhone(src?.phone || ''),
      contactName: sanitizeOpsText(src?.contactName || '', 120),
      bankInfo: sanitizeOpsText(src?.bankInfo || '', 300),
      paymentTerms: sanitizeOpsText(src?.paymentTerms || '', 200),
      allotmentEnabled: src?.allotmentEnabled === true,
      notes: sanitizeOpsText(src?.notes || '', 800),
      source: 'manual_pre_sheet',
      active: true,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.COUNTERS, SUPPLIER_COUNTER_ID, {
      counterId: SUPPLIER_COUNTER_ID,
      prefix: 'NCC-',
      startNumber: 1,
      currentSeq: nextSeq,
      updatedAt: nowIso
    });
    tx.set(OPS_COLLECTIONS.SUPPLIERS, supplierCode, doc);
    if (facilityId) {
      tx.set(OPS_COLLECTIONS.FACILITIES, facilityId, {
        facilityId,
        supplierCode,
        facilityName: name,
        region: doc.region,
        serviceType,
        active: true,
        createdBy: actor.email,
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_supplier',
      entityType: 'supplier',
      entityId: supplierCode,
      dataEnv: 'shared',
      detail: { name, serviceType, facilityId, hasBookingEmail: Boolean(bookingEmail), emailVerified }
    });

    return doc;
  }, { fetcher });

  return jsonResponse({ ok: true, supplier }, 201, corsHeaders);
}

async function handleUpdateSupplier(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canUpdateSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Ban khong co quyen cap nhat ho so nha cung cap.' },
      403,
      corsHeaders
    );
  }

  const supplierCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  if (!supplierCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const patch = (body?.patch && typeof body.patch === 'object') ? body.patch : {};
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, supplierCode);
    const snapMap = await tx.batchGet([docName]);
    const existing = snapMap.get(docName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
    }

    const cur = existing.data;
    const next = { ...cur };

    if (patch.name !== undefined) {
      const cleanedName = sanitizeOpsText(patch.name, 160);
      if (!cleanedName) throw Object.assign(new Error('SUPPLIER_NAME_REQUIRED'), { status: 400, code: 'SUPPLIER_NAME_REQUIRED' });
      next.name = cleanedName;
    }
    if (patch.serviceType !== undefined) next.serviceType = normalizeServiceType(patch.serviceType, cur.serviceType || 'hotel');
    if (patch.region !== undefined) next.region = sanitizeOpsText(patch.region, 80);
    if (patch.phone !== undefined) next.phone = normalizeVnPhone(patch.phone);
    if (patch.contactName !== undefined) next.contactName = sanitizeOpsText(patch.contactName, 120);
    if (patch.bankInfo !== undefined) next.bankInfo = sanitizeOpsText(patch.bankInfo, 300);
    if (patch.paymentTerms !== undefined) next.paymentTerms = sanitizeOpsText(patch.paymentTerms, 200);
    if (patch.notes !== undefined) next.notes = sanitizeOpsText(patch.notes, 800);
    if (patch.allotmentEnabled !== undefined) next.allotmentEnabled = Boolean(patch.allotmentEnabled);
    if (patch.active !== undefined && canManageSuppliers(actor)) next.active = Boolean(patch.active);

    const emailChanged = patch.bookingEmail !== undefined
      && normalizeEmail(patch.bookingEmail) !== String(cur.bookingEmail || '').toLowerCase();
    if (patch.bookingEmail !== undefined) {
      const rawMail = sanitizeOpsText(patch.bookingEmail, 200).toLowerCase();
      if (rawMail && !rawMail.includes('@')) {
        throw Object.assign(new Error('INVALID_BOOKING_EMAIL'), { status: 400, code: 'INVALID_BOOKING_EMAIL' });
      }
      next.bookingEmail = rawMail;
      if (!rawMail) {
        next.emailVerified = false;
        next.emailVerifiedBy = '';
        next.emailVerifiedAt = '';
      } else if (emailChanged && patch.emailVerified !== true) {
        next.emailVerified = false;
      }
    }

    if (patch.emailVerified !== undefined) {
      if (patch.emailVerified === true) {
        if (!next.bookingEmail || !next.bookingEmail.includes('@')) {
          throw Object.assign(new Error('BOOKING_EMAIL_REQUIRED_FOR_VERIFY'), {
            status: 400,
            code: 'BOOKING_EMAIL_REQUIRED_FOR_VERIFY'
          });
        }
        next.emailVerified = true;
        next.emailVerifiedBy = actor.email;
        next.emailVerifiedAt = nowIso;
      } else {
        next.emailVerified = false;
        next.emailVerifiedBy = '';
        next.emailVerifiedAt = '';
      }
    }

    next.updatedBy = actor.email;
    next.updatedAt = nowIso;

    tx.set(OPS_COLLECTIONS.SUPPLIERS, supplierCode, next);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'update_supplier',
      entityType: 'supplier',
      entityId: supplierCode,
      dataEnv: 'shared',
      detail: {
        changedKeys: Object.keys(patch),
        bookingEmail: next.bookingEmail,
        emailVerified: next.emailVerified
      }
    });

    return next;
  }, { fetcher });

  return jsonResponse({ ok: true, supplier: updated }, 200, corsHeaders);
}

async function handleResolveAmbiguous(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen xu ly hang doi khop mo ho.' },
      403,
      corsHeaders
    );
  }

  const entryId = cleanOpsDocId(body?.entryId || '', 96);
  const supplierCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  const dismiss = body?.dismiss === true;
  if (!entryId) {
    return jsonResponse({ ok: false, error: 'ENTRY_ID_REQUIRED' }, 400, corsHeaders);
  }
  if (!dismiss && !supplierCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const result = await runFirestoreTransaction(env, saToken, async (tx) => {
    const queueName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID);
    const toRead = [queueName];
    const supName = supplierCode ? fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, supplierCode) : '';
    if (supName) toRead.push(supName);

    const snapMap = await tx.batchGet(toRead);
    const queueData = snapMap.get(queueName)?.data || {};
    const entries = Array.isArray(queueData.entries) ? queueData.entries.slice() : [];
    const idx = entries.findIndex((e) => e && e.entryId === entryId);
    if (idx < 0) {
      throw Object.assign(new Error('AMBIGUOUS_ENTRY_NOT_FOUND'), { status: 404, code: 'AMBIGUOUS_ENTRY_NOT_FOUND' });
    }

    let supplierDoc = null;
    if (!dismiss) {
      const supSnap = snapMap.get(supName);
      if (!supSnap?.exists || !supSnap.data) {
        throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
      }
      supplierDoc = supSnap.data;
    }

    const entry = {
      ...entries[idx],
      status: 'resolved',
      resolution: dismiss ? 'dismissed' : 'linked',
      resolvedSupplierCode: dismiss ? '' : supplierCode,
      resolvedBy: actor.email,
      resolvedAt: nowIso
    };
    entries[idx] = entry;

    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, {
      entries,
      updatedAt: nowIso
    });

    const targetFacilityId = cleanOpsDocId(body?.facilityId || entry.facilityId || '', 96);
    if (!dismiss && targetFacilityId) {
      const facCheckMap = await tx.batchGet([fsDocName(env, OPS_COLLECTIONS.FACILITIES, targetFacilityId)]);
      const existingFac = facCheckMap.get(fsDocName(env, OPS_COLLECTIONS.FACILITIES, targetFacilityId));
      if (existingFac?.exists && existingFac.data?.supplierCode && existingFac.data.supplierCode !== supplierCode) {
        throw Object.assign(
          new Error(`Co so ${targetFacilityId} da lien ket voi ${existingFac.data.supplierCode}.`),
          { status: 409, code: 'FACILITY_ALREADY_MAPPED' }
        );
      }
      tx.set(OPS_COLLECTIONS.FACILITIES, targetFacilityId, {
        facilityId: targetFacilityId,
        supplierCode,
        facilityName: entry.facilityName || supplierDoc.name || targetFacilityId,
        region: entry.region || supplierDoc.region || '',
        serviceType: entry.serviceType || supplierDoc.serviceType || 'hotel',
        active: true,
        linkedBy: actor.email,
        updatedAt: nowIso
      });
      if (!supplierDoc.facilityId) {
        tx.set(OPS_COLLECTIONS.SUPPLIERS, supplierCode, {
          ...supplierDoc,
          facilityId: targetFacilityId,
          updatedBy: actor.email,
          updatedAt: nowIso
        });
      }
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'resolve_ambiguous_supplier',
      entityType: 'supplier',
      entityId: supplierCode || entryId,
      dataEnv: 'shared',
      detail: { entryId, supplierCode: dismiss ? '' : supplierCode, dismiss, facilityId: targetFacilityId }
    });

    return { entry, supplierCode: dismiss ? '' : supplierCode };
  }, { fetcher });

  return jsonResponse({ ok: true, ...result }, 200, corsHeaders);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, corsHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();
  try {
    await assertNoForbiddenPriceSheet(body);

    if (action === 'list') {
      return await handleList(env, auth.saToken, body, fetcher, corsHeaders);
    }
    if (action === 'seed_facilities') {
      return await handleSeedFacilities(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'create') {
      return await handleCreateSupplier(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'update') {
      return await handleUpdateSupplier(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'resolve_ambiguous') {
      return await handleResolveAmbiguous(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
