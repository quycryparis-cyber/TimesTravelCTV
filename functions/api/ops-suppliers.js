/**
 * Times Travel CTV v6.8.4 — Ops Suppliers (Scheme C KS..KHAC), Pilot 3-Col Email Import & Commit/LOCK API
 * (functions/api/ops-suppliers.js)
 * Actions:
 *   - list: full fsDrainCollection (328/328, filters isAliasRedirect) + 3 counters (totalFacilities, codedCount, missingBookingEmailCount)
 *   - seed_facilities: idempotent 1-to-1 seeding of KS0001..KHAC0001 via immutable ops_facilities/{facilityId}
 *   - create: Product/Admin creates supplier & Scheme C code ahead of Sheet via 6 independent type counters
 *   - update: updates supplier profile, bookingEmail, emailVerified & roomTypeNames
 *   - resolve_ambiguous: resolves an ambiguousSyncQueue entry to a supplierCode
 *   - migrate_codes_v684: chunked (MIGRATE_CHUNK_SIZE=100, <= 310 writes/tx) legacy NCC-000xxx -> KS0001..KHAC0001 migration with alias redirects
 *   - import_pilot_emails: 3-col Pilot email importer (Ma NCC | Ten co so | Email dat phong) with dryRun preview, no duplicate facilities, keeps preview_only
 *   - get_commit_board: reads ops_supplier_commits/{supplierCode} + ops_order_items and runs 3-tier reconcileSupplierCommitPool
 *   - upsert_commit: Product/Admin updates Commit quota (room/villa/voucher), validFrom/validTo & LOCK batches
 *   - approve_commit: Founder/authorized delegate approves or rejects Commit quota change + audit log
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
  SUPPLIER_TYPE_PREFIXES,
  prefixForSupplierType,
  formatSupplierCodeByType,
  isValidSupplierCodeV684,
  cleanOpsDocId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  reconcileSupplierCommitPool
} from '../_lib/opsFinanceSchema.js';
import {
  resolveOpsActor,
  fsGetDoc,
  fsBatchGetDocs,
  fsDrainCollection,
  listCollectionBounded,
  fsDocName,
  allocatePaddedCounterInTx,
  loadOpsSystemConfig,
  runFirestoreTransaction,
  appendOpsAuditInTx
} from '../_lib/opsFirestore.js';

export const MIGRATE_CHUNK_SIZE = 100; // <= 100 * 3 + 6 + 1 = 307 writes/tx (strictly <= 310 < 500)
const AMBIGUOUS_QUEUE_DOC_ID = 'ambiguous_sync_queue';
const SEED_CHUNK_SIZE = 180; // <= 180 * 2 + 6 + 2 = 368 writes/tx (< 500 cap)
const IMPORT_CHUNK_SIZE = 180; // <= 180 + 1 = 181 writes/tx (< 500 cap)
const VALID_COMMIT_UNITS = new Set(['room', 'villa', 'voucher']);
const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const LEGACY_NCC_RE = /^NCC-\d{3,8}$/i;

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

function normalizeServiceType(raw, fallback = 'hotel') {
  const v = String(raw || '').trim().toLowerCase();
  if (OPS_SERVICE_TYPES.includes(v)) return v;
  return fallback;
}

function counterIdForPrefix(prefix) {
  const clean = String(prefix || SUPPLIER_TYPE_PREFIXES.other).trim().toUpperCase();
  return `global_${clean}`;
}

function normalizeEmail(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  return s && STRICT_EMAIL_RE.test(s) ? s : '';
}

function normalizeIsoDate(raw) {
  const s = String(raw || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function normalizeRoomTypeNames(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const clean = sanitizeOpsText(typeof item === 'string' ? item : (item?.roomName || item?.name || ''), 120);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 60) break;
  }
  return out;
}

function canManageSuppliers(actor) {
  return Boolean(actor?.isSuperAdmin || actor?.isManager || actor?.isProduct);
}

function canUpdateSuppliers(actor) {
  return Boolean(actor?.isSuperAdmin || actor?.isManager || actor?.isProduct || actor?.isOperator);
}

function canApproveCommitContract(actor) {
  if (!actor) return false;
  const role = String(actor.staffRole || '').toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true
    || role === 'founder'
    || role === 'director'
    || role === 'agm'
    || actor.permissions?.ops_commit_approve === true
  );
}

function normalizeCommitUnit(raw) {
  const u = String(raw || 'room').trim().toLowerCase();
  if (VALID_COMMIT_UNITS.has(u)) return u;
  if (u === 'phòng' || u === 'phong') return 'room';
  return 'room';
}

function sanitizeLockBatches(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seen = new Set();
  for (let i = 0; i < rawList.length && out.length < 100; i++) {
    const b = rawList[i];
    if (!b || typeof b !== 'object') continue;
    const codeRef = sanitizeOpsText(b.codeRef || b.supplierCodeRef || '', 40).toUpperCase();
    const rooms = Math.max(0, Math.floor(Number(b.rooms ?? b.qty ?? 0) || 0));
    const checkIn = normalizeIsoDate(b.checkIn);
    const checkOut = normalizeIsoDate(b.checkOut);
    if (!codeRef && !checkIn && !checkOut && rooms <= 0) continue;
    let lockId = cleanOpsDocId(b.lockId || b.id || `lock_${Date.now()}_${i + 1}`, 64);
    if (!lockId || seen.has(lockId)) lockId = `lock_${Date.now()}_${i + 1}`;
    seen.add(lockId);
    const rawSt = String(b.status || 'active').trim().toLowerCase();
    const status = ['active', 'released', 'cancelled'].includes(rawSt) ? rawSt : 'active';
    out.push({
      lockId,
      codeRef,
      roomName: sanitizeOpsText(b.roomName || b.roomType || '', 120),
      rooms,
      checkIn,
      checkOut,
      status,
      confirmed: b.confirmed !== false,
      note: sanitizeOpsText(b.note || '', 300)
    });
  }
  return out;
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
  collectFromObj(body?.contract);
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

/**
 * Parse 3-column Pilot supplier email rows:
 * Supports structured body.rows ([{ supplierCode, name, bookingEmail }] or [[code, name, email]])
 * as well as pasted TSV / pipe / CSV text in body.rawText.
 */
export function parsePilotEmailRows(body = {}) {
  const out = [];
  const pushRow = (code, name, email, rowIndex) => {
    const cleanCode = cleanOpsDocId(String(code || '').trim().toUpperCase(), 40).toUpperCase();
    const cleanName = sanitizeOpsText(name || '', 160);
    const rawEmail = sanitizeOpsText(email || '', 200).toLowerCase();
    // Skip blank lines and obvious header rows
    if (!cleanCode && !cleanName && !rawEmail) return;
    const codeFold = foldVi(cleanCode);
    const emailFold = foldVi(rawEmail);
    if ((codeFold === 'mancc' || codeFold === 'ma_ncc' || codeFold === 'suppliercode') && (emailFold.includes('email') || !rawEmail)) {
      return;
    }
    out.push({
      rowNumber: rowIndex + 1,
      inputCode: cleanCode,
      inputName: cleanName,
      rawEmail
    });
  };

  if (Array.isArray(body.rows) && body.rows.length > 0) {
    body.rows.forEach((r, idx) => {
      if (Array.isArray(r)) {
        pushRow(r[0], r[1], r[2], idx);
      } else if (r && typeof r === 'object') {
        pushRow(
          r.supplierCode ?? r.code ?? r.maNcc ?? r.ma_ncc ?? '',
          r.name ?? r.facilityName ?? r.supplierName ?? r.tenCoSo ?? '',
          r.bookingEmail ?? r.email ?? r.emailDatPhong ?? '',
          idx
        );
      }
    });
    return out;
  }

  const rawText = String(body.rawText || body.text || '').trim();
  if (!rawText) return out;
  const lines = rawText.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let cols;
    if (trimmed.includes('\t')) cols = trimmed.split('\t');
    else if (trimmed.includes('|')) cols = trimmed.split('|');
    else if (trimmed.includes(';')) cols = trimmed.split(';');
    else cols = trimmed.split(',');
    const trimmedCols = cols.map((c) => c.trim().replace(/^["']|["']$/g, '').trim());
    if (trimmedCols.length >= 3) {
      pushRow(trimmedCols[0], trimmedCols[1], trimmedCols[2], idx);
    } else if (trimmedCols.length === 2) {
      pushRow(trimmedCols[0], '', trimmedCols[1], idx);
    } else {
      pushRow(trimmedCols[0], '', '', idx);
    }
  });
  return out;
}

async function resolveCanonicalSupplierDoc(env, saToken, rawCode, fetcher) {
  const code = cleanOpsDocId(rawCode || '', 40).toUpperCase();
  if (!code) return null;
  const snap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SUPPLIERS, code, fetcher);
  if (!snap || !snap.data) return null;
  if (snap.data.isAliasRedirect === true && snap.data.supersededByCode) {
    const nextCode = cleanOpsDocId(snap.data.supersededByCode, 40).toUpperCase();
    const targetSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SUPPLIERS, nextCode, fetcher);
    if (targetSnap && targetSnap.data) {
      return { supplierCode: nextCode, ...targetSnap.data };
    }
  }
  return { supplierCode: code, ...snap.data };
}

/* ==================== ACTION HANDLERS ==================== */

async function handleList(env, saToken, body, fetcher, corsHeaders) {
  const [allDocs, queueDoc] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, fetcher).catch(() => null)
  ]);

  const qFold = foldVi(body?.q || '');
  const svcFilter = String(body?.serviceType || '').trim().toLowerCase();
  const hasEmailVerifiedFilter = body?.emailVerified !== undefined && body?.emailVerified !== null && body?.emailVerified !== '';
  const wantEmailVerified = body?.emailVerified === true || body?.emailVerified === 'true';
  const includeInactive = body?.includeInactive === true;

  const normalizedAll = (Array.isArray(allDocs) ? allDocs : []).map((d) => ({
    supplierCode: String(d.id || d.data?.supplierCode || '').trim().toUpperCase(),
    ...(d.data || {})
  }));

  // Exclude alias redirects from active 328 facility directory
  const activeDirectory = normalizedAll.filter((s) => s.isAliasRedirect !== true && s.active !== false);

  const totalFacilities = activeDirectory.length;
  const schemeCCount = activeDirectory.filter((s) => isValidSupplierCodeV684(s.supplierCode)).length;
  const legacyCodeCount = activeDirectory.filter((s) => LEGACY_NCC_RE.test(s.supplierCode)).length;
  const codedCount = activeDirectory.filter((s) => isValidSupplierCodeV684(s.supplierCode) || LEGACY_NCC_RE.test(s.supplierCode)).length;
  const missingBookingEmailCount = activeDirectory.filter((s) => !normalizeEmail(s.bookingEmail)).length;
  const verifiedEmailCount = activeDirectory.filter((s) => s.emailVerified === true && Boolean(normalizeEmail(s.bookingEmail))).length;

  let suppliers = normalizedAll.filter((s) => {
    if (s.isAliasRedirect === true) return false;
    if (!includeInactive && s.active === false) return false;
    if (svcFilter && svcFilter !== 'all' && String(s.serviceType || '').toLowerCase() !== svcFilter) return false;
    if (hasEmailVerifiedFilter && Boolean(s.emailVerified) !== wantEmailVerified) return false;
    if (qFold) {
      const hay = foldVi([
        s.supplierCode,
        s.legacySupplierCode,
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
    totalFacilities,
    codedCount,
    schemeCCount,
    legacyCodeCount,
    missingBookingEmailCount,
    verifiedEmailCount,
    nextPageToken: '',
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

    if (seenInputIds.has(facilityId)) return;
    seenInputIds.add(facilityId);
    const email = normalizeEmail(raw?.bookingEmail || raw?.email || '');
    validItems.push({
      facilityId,
      name: name || facilityId,
      region: sanitizeOpsText(raw?.region || raw?.location || '', 80),
      serviceType: normalizeServiceType(raw?.serviceType, 'hotel'),
      bookingEmail: email,
      emailVerified: Boolean(raw?.emailVerified === true && email),
      phone: normalizeVnPhone(raw?.phone || ''),
      contactName: sanitizeOpsText(raw?.contactName || '', 120),
      bankInfo: sanitizeOpsText(raw?.bankInfo || '', 300),
      paymentTerms: sanitizeOpsText(raw?.paymentTerms || '', 200),
      roomTypeNames: normalizeRoomTypeNames(raw?.roomTypeNames || raw?.roomTypes || []),
      notes: sanitizeOpsText(raw?.notes || '', 600)
    });
  });

  const created = [];
  const skippedExisting = [];
  const ambiguousAdded = [];

  const totalChunks = Math.max(1, Math.ceil(validItems.length / SEED_CHUNK_SIZE));
  for (let c = 0; c < totalChunks; c++) {
    const chunk = validItems.slice(c * SEED_CHUNK_SIZE, (c + 1) * SEED_CHUNK_SIZE);
    const isLastChunk = c === totalChunks - 1;
    const chunkAmbiguous = isLastChunk ? ambiguousInputs : [];
    if (chunk.length === 0 && chunkAmbiguous.length === 0) continue;

    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const prefixesUsed = Array.from(new Set(chunk.map((it) => prefixForSupplierType(it.serviceType))));
      const counterDocNames = prefixesUsed.map((p) => fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIdForPrefix(p)));
      const queueName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID);
      const facilityNames = chunk.map((it) => fsDocName(env, OPS_COLLECTIONS.FACILITIES, it.facilityId));
      const toRead = [...counterDocNames, ...facilityNames];
      if (chunkAmbiguous.length > 0) toRead.push(queueName);

      const snapMap = await tx.batchGet(toRead);
      const seqByPrefix = {};
      const mutatedPrefixes = new Set();
      for (const p of prefixesUsed) {
        const cName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIdForPrefix(p));
        const cData = snapMap.get(cName)?.data || {};
        seqByPrefix[p] = Math.max(0, Number(cData.currentSeq) || 0);
      }

      const chunkCreated = [];
      const chunkSkipped = [];

      for (const item of chunk) {
        const facDocName = fsDocName(env, OPS_COLLECTIONS.FACILITIES, item.facilityId);
        const existingFac = snapMap.get(facDocName);
        if (existingFac?.exists && existingFac.data?.supplierCode) {
          // Strict 1-to-1 immutability: NEVER allocate a second supplier code for an existing facilityId
          chunkSkipped.push({
            facilityId: item.facilityId,
            supplierCode: existingFac.data.supplierCode,
            name: existingFac.data.facilityName || item.name
          });
          continue;
        }

        const prefix = prefixForSupplierType(item.serviceType);
        seqByPrefix[prefix] = (seqByPrefix[prefix] || 0) + 1;
        mutatedPrefixes.add(prefix);
        const supplierCode = formatSupplierCodeByType(item.serviceType, seqByPrefix[prefix]);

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
          roomTypeNames: item.roomTypeNames,
          notes: item.notes,
          source: 'facility_seed',
          isAliasRedirect: false,
          active: true,
          createdBy: actor.email,
          createdAt: nowIso,
          updatedAt: nowIso
        });

        chunkCreated.push({ facilityId: item.facilityId, supplierCode, name: item.name });
      }

      for (const p of mutatedPrefixes) {
        const cid = counterIdForPrefix(p);
        tx.set(OPS_COLLECTIONS.COUNTERS, cid, {
          counterId: cid,
          dataEnv: 'global',
          prefix: p,
          startNumber: 1,
          currentSeq: seqByPrefix[p],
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
  const prefix = prefixForSupplierType(serviceType);
  const facilityId = cleanOpsDocId(src?.facilityId || '', 96);
  const customCode = cleanOpsDocId(src?.supplierCode || '', 40).toUpperCase();
  if (customCode && !isValidSupplierCodeV684(customCode)) {
    return jsonResponse(
      { ok: false, error: 'INVALID_SUPPLIER_CODE', message: 'Ma NCC phai theo dinh dang KS/XE/VE/MB/LT/KHAC + toi thieu 4 chu so (VD: KS0001).' },
      400,
      corsHeaders
    );
  }

  const bookingEmail = normalizeEmail(src?.bookingEmail || '');
  const emailVerified = Boolean(src?.emailVerified === true && bookingEmail);
  const roomTypeNames = normalizeRoomTypeNames(src?.roomTypeNames || src?.roomTypes || []);
  const nowIso = new Date().toISOString();

  const supplier = await runFirestoreTransaction(env, saToken, async (tx) => {
    const toRead = [];
    const facName = facilityId ? fsDocName(env, OPS_COLLECTIONS.FACILITIES, facilityId) : '';
    if (facName) toRead.push(facName);
    const customDocName = customCode ? fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, customCode) : '';
    if (customDocName) toRead.push(customDocName);

    if (toRead.length > 0) {
      const snapMap = await tx.batchGet(toRead);
      if (facName && snapMap.get(facName)?.exists) {
        const existingCode = snapMap.get(facName)?.data?.supplierCode || '';
        throw Object.assign(new Error(`Co so ${facilityId} da co ma NCC ${existingCode}.`), {
          status: 409,
          code: 'FACILITY_ALREADY_MAPPED'
        });
      }
      if (customDocName && snapMap.get(customDocName)?.exists) {
        throw Object.assign(new Error(`Ma NCC ${customCode} da ton tai.`), {
          status: 409,
          code: 'SUPPLIER_CODE_EXISTS'
        });
      }
    }

    const supplierCode = customCode || await allocatePaddedCounterInTx(
      tx,
      env,
      'shared',
      prefix,
      { minDigits: 4, defaultStart: 1, globalScope: true }
    );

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
      roomTypeNames,
      allotmentEnabled: src?.allotmentEnabled === true,
      notes: sanitizeOpsText(src?.notes || '', 800),
      source: 'manual_pre_sheet',
      isAliasRedirect: false,
      active: true,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso
    };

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
      detail: { name, serviceType, prefix, facilityId, hasBookingEmail: Boolean(bookingEmail), emailVerified }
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

  const requestedCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  if (!requestedCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const patch = (body?.patch && typeof body.patch === 'object') ? body.patch : {};
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    let targetCode = requestedCode;
    let docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, targetCode);
    let snapMap = await tx.batchGet([docName]);
    let existing = snapMap.get(docName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
    }
    if (existing.data.isAliasRedirect === true && existing.data.supersededByCode) {
      targetCode = cleanOpsDocId(existing.data.supersededByCode, 40).toUpperCase();
      docName = fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, targetCode);
      snapMap = await tx.batchGet([docName]);
      existing = snapMap.get(docName);
      if (!existing?.exists || !existing.data) {
        throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
      }
    }

    const cur = existing.data;
    const next = { ...cur, supplierCode: targetCode };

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
    if (patch.roomTypeNames !== undefined) next.roomTypeNames = normalizeRoomTypeNames(patch.roomTypeNames);
    if (patch.allotmentEnabled !== undefined) next.allotmentEnabled = Boolean(patch.allotmentEnabled);
    if (patch.active !== undefined && canManageSuppliers(actor)) next.active = Boolean(patch.active);

    const emailChanged = patch.bookingEmail !== undefined
      && sanitizeOpsText(patch.bookingEmail, 200).toLowerCase() !== String(cur.bookingEmail || '').toLowerCase();
    if (patch.bookingEmail !== undefined) {
      const rawMail = sanitizeOpsText(patch.bookingEmail, 200).toLowerCase();
      if (rawMail && !STRICT_EMAIL_RE.test(rawMail)) {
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
        if (!next.bookingEmail || !STRICT_EMAIL_RE.test(next.bookingEmail)) {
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

    tx.set(OPS_COLLECTIONS.SUPPLIERS, targetCode, next);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'update_supplier',
      entityType: 'supplier',
      entityId: targetCode,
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

/**
 * Chunked migration from legacy NCC-000xxx -> Scheme C (KS0001..KHAC0001).
 * Strictly caps writes at MIGRATE_CHUNK_SIZE=100 (<= 307 writes/tx <= 310 < 500 Firestore limit).
 * Marks legacy NCC-000xxx doc as { active: false, isAliasRedirect: true, supersededByCode: newCode }.
 */
async function handleMigrateCodesV684(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen chuan hoa ma NCC.' },
      403,
      corsHeaders
    );
  }

  const allDocs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher);
  const legacyDocs = (Array.isArray(allDocs) ? allDocs : [])
    .filter((d) => {
      const data = d.data || {};
      const code = String(d.id || data.supplierCode || '').trim().toUpperCase();
      if (data.isAliasRedirect === true) return false;
      if (isValidSupplierCodeV684(code)) return false;
      return LEGACY_NCC_RE.test(code);
    })
    .sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));

  const dryRun = body?.dryRun === true;
  if (dryRun) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      migratedCount: 0,
      remainingCount: legacyDocs.length,
      hasMore: legacyDocs.length > 0,
      chunkSize: MIGRATE_CHUNK_SIZE
    }, 200, corsHeaders);
  }

  const reqChunk = Math.floor(Number(body?.chunkSize) || MIGRATE_CHUNK_SIZE);
  const effectiveChunkSize = Math.min(MIGRATE_CHUNK_SIZE, Math.max(1, reqChunk));
  const chunk = legacyDocs.slice(0, effectiveChunkSize);

  if (chunk.length === 0) {
    return jsonResponse({
      ok: true,
      migratedCount: 0,
      remainingCount: 0,
      hasMore: false,
      chunkSize: MIGRATE_CHUNK_SIZE,
      migrated: []
    }, 200, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
    const prefixesNeeded = Array.from(new Set(
      chunk.map((d) => prefixForSupplierType(normalizeServiceType(d.data?.serviceType, 'hotel')))
    ));
    const counterNames = prefixesNeeded.map((p) => fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIdForPrefix(p)));
    const supNames = chunk.map((d) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, String(d.id)));
    const facIds = chunk
      .map((d) => cleanOpsDocId(d.data?.facilityId || '', 96))
      .filter(Boolean);
    const facNames = Array.from(new Set(facIds)).map((fid) => fsDocName(env, OPS_COLLECTIONS.FACILITIES, fid));

    // Read counters, legacy supplier docs, and facilities inside tx (<= 6 + 100 + 100 = 206 reads)
    const snapMap = await tx.batchGet([...counterNames, ...supNames, ...facNames]);
    const seqByPrefix = {};
    const mutatedPrefixes = new Set();
    for (const p of prefixesNeeded) {
      const cName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIdForPrefix(p));
      const cData = snapMap.get(cName)?.data || {};
      seqByPrefix[p] = Math.max(0, Number(cData.currentSeq) || 0);
    }

    const migrated = [];
    for (const d of chunk) {
      const oldCode = String(d.id || d.data?.supplierCode || '').trim().toUpperCase();
      const liveSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, oldCode));
      const cur = liveSnap?.exists && liveSnap.data ? liveSnap.data : (d.data || {});
      if (cur.isAliasRedirect === true && cur.supersededByCode) continue;

      const serviceType = normalizeServiceType(cur.serviceType, 'hotel');
      const prefix = prefixForSupplierType(serviceType);
      seqByPrefix[prefix] = (seqByPrefix[prefix] || 0) + 1;
      mutatedPrefixes.add(prefix);
      const newCode = formatSupplierCodeByType(serviceType, seqByPrefix[prefix]);

      // Write 1: Canonical Scheme C supplier doc
      tx.set(OPS_COLLECTIONS.SUPPLIERS, newCode, {
        ...cur,
        supplierCode: newCode,
        legacySupplierCode: oldCode,
        migratedFromCode: oldCode,
        serviceType,
        isAliasRedirect: false,
        active: cur.active !== false,
        migratedAt: nowIso,
        migratedBy: actor.email,
        updatedAt: nowIso
      });

      // Write 2: Mark legacy NCC-000xxx doc as hidden alias redirect (preserves order history links)
      tx.set(OPS_COLLECTIONS.SUPPLIERS, oldCode, {
        ...cur,
        supplierCode: oldCode,
        active: false,
        isAliasRedirect: true,
        supersededByCode: newCode,
        migratedAt: nowIso,
        migratedBy: actor.email,
        updatedAt: nowIso
      });

      // Write 3 (optional): Update immutable ops_facilities/{facilityId} pointer to newCode
      const facId = cleanOpsDocId(cur.facilityId || '', 96);
      if (facId) {
        const facSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.FACILITIES, facId));
        const facCur = facSnap?.exists && facSnap.data ? facSnap.data : {};
        tx.set(OPS_COLLECTIONS.FACILITIES, facId, {
          ...facCur,
          facilityId: facId,
          supplierCode: newCode,
          legacySupplierCode: oldCode,
          facilityName: facCur.facilityName || cur.name || facId,
          serviceType,
          active: cur.active !== false,
          updatedAt: nowIso
        });
      }

      migrated.push({ oldCode, newCode, name: cur.name || '', serviceType });
    }

    for (const p of mutatedPrefixes) {
      const cid = counterIdForPrefix(p);
      tx.set(OPS_COLLECTIONS.COUNTERS, cid, {
        counterId: cid,
        dataEnv: 'global',
        prefix: p,
        startNumber: 1,
        currentSeq: seqByPrefix[p],
        updatedAt: nowIso
      });
    }

    if (migrated.length > 0) {
      appendOpsAuditInTx(tx, {
        actor,
        action: 'migrate_codes_v684',
        entityType: 'supplier_batch',
        entityId: `migrate_${Date.now()}`,
        dataEnv: 'shared',
        detail: {
          migratedCount: migrated.length,
          firstCode: migrated[0]?.newCode || '',
          lastCode: migrated[migrated.length - 1]?.newCode || ''
        }
      });
    }

    return { migrated };
  }, { fetcher });

  const remainingCount = Math.max(0, legacyDocs.length - chunk.length);
  return jsonResponse({
    ok: true,
    migratedCount: txOut.migrated.length,
    remainingCount,
    hasMore: remainingCount > 0,
    chunkSize: MIGRATE_CHUNK_SIZE,
    migrated: txOut.migrated
  }, 200, corsHeaders);
}

/**
 * 3-Column Pilot Supplier Email Importer (Ma NCC | Ten co so | Email dat phong).
 * - Supports dryRun: true preview mode (matched / missing / invalid email counts)
 * - Writes verified booking emails ONLY to matched suppliers without duplicating facilities
 * - Preserves gmailSendMode: 'preview_only'
 */
async function handleImportPilotEmails(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen nhap email NCC Pilot.' },
      403,
      corsHeaders
    );
  }

  const parsedRows = parsePilotEmailRows(body);
  if (parsedRows.length === 0) {
    return jsonResponse(
      { ok: false, error: 'EMPTY_IMPORT_ROWS', message: 'Chua co dong du lieu nao (can 3 cot: Ma NCC | Ten co so | Email dat phong).' },
      400,
      corsHeaders
    );
  }
  if (parsedRows.length > 1000) {
    return jsonResponse(
      { ok: false, error: 'IMPORT_TOO_LARGE', message: 'Toi da 1000 dong moi lan nhap email NCC.' },
      400,
      corsHeaders
    );
  }

  const dryRun = body?.dryRun === true;
  const [allDocs, sysConfig] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ gmailSendMode: 'preview_only' }))
  ]);

  const byCode = new Map();
  for (const d of (Array.isArray(allDocs) ? allDocs : [])) {
    const code = String(d.id || d.data?.supplierCode || '').trim().toUpperCase();
    if (!code) continue;
    byCode.set(code, { supplierCode: code, ...(d.data || {}) });
  }

  const matchedMap = new Map();
  const missingRows = [];
  const invalidRows = [];

  for (const row of parsedRows) {
    if (!row.inputCode) {
      missingRows.push({ ...row, reason: 'MISSING_SUPPLIER_CODE' });
      continue;
    }

    let doc = byCode.get(row.inputCode);
    if (doc && doc.isAliasRedirect === true && doc.supersededByCode) {
      const target = byCode.get(String(doc.supersededByCode).trim().toUpperCase());
      if (target) doc = target;
    }

    if (!doc || doc.isAliasRedirect === true) {
      missingRows.push({ ...row, reason: 'SUPPLIER_NOT_FOUND' });
      continue;
    }

    if (!row.rawEmail || !STRICT_EMAIL_RE.test(row.rawEmail)) {
      invalidRows.push({
        ...row,
        supplierCode: doc.supplierCode,
        supplierName: doc.name || '',
        reason: row.rawEmail ? 'INVALID_EMAIL_FORMAT' : 'EMPTY_EMAIL'
      });
      continue;
    }

    matchedMap.set(doc.supplierCode, {
      rowNumber: row.rowNumber,
      inputCode: row.inputCode,
      supplierCode: doc.supplierCode,
      supplierName: doc.name || row.inputName || doc.supplierCode,
      inputName: row.inputName,
      previousEmail: doc.bookingEmail || '',
      bookingEmail: row.rawEmail,
      changed: String(doc.bookingEmail || '').toLowerCase() !== row.rawEmail || doc.emailVerified !== true
    });
  }

  const matchedRows = Array.from(matchedMap.values());
  const gmailSendMode = sysConfig?.gmailSendMode === 'live' ? 'live' : 'preview_only';

  if (dryRun) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      totalParsed: parsedRows.length,
      matchedCount: matchedRows.length,
      missingCount: missingRows.length,
      invalidCount: invalidRows.length,
      updatedCount: 0,
      gmailSendMode,
      matchedRows: matchedRows.slice(0, 400),
      missingRows: missingRows.slice(0, 200),
      invalidRows: invalidRows.slice(0, 200)
    }, 200, corsHeaders);
  }

  let updatedCount = 0;
  const nowIso = new Date().toISOString();
  const totalChunks = Math.ceil(matchedRows.length / IMPORT_CHUNK_SIZE);

  for (let c = 0; c < totalChunks; c++) {
    const chunk = matchedRows.slice(c * IMPORT_CHUNK_SIZE, (c + 1) * IMPORT_CHUNK_SIZE);
    if (!chunk.length) continue;

    const written = await runFirestoreTransaction(env, saToken, async (tx) => {
      const docNames = chunk.map((r) => fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, r.supplierCode));
      const snapMap = await tx.batchGet(docNames);
      let count = 0;

      for (const r of chunk) {
        const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.SUPPLIERS, r.supplierCode));
        if (!snap?.exists || !snap.data || snap.data.isAliasRedirect === true) continue;
        tx.set(OPS_COLLECTIONS.SUPPLIERS, r.supplierCode, {
          ...snap.data,
          supplierCode: r.supplierCode,
          bookingEmail: r.bookingEmail,
          emailVerified: true,
          emailVerifiedBy: actor.email,
          emailVerifiedAt: nowIso,
          emailImportSource: 'pilot_3col_import',
          updatedBy: actor.email,
          updatedAt: nowIso
        });
        count += 1;
      }

      if (count > 0) {
        appendOpsAuditInTx(tx, {
          actor,
          action: 'import_pilot_emails',
          entityType: 'supplier_batch',
          entityId: `import_emails_c${c + 1}`,
          dataEnv: 'shared',
          detail: {
            updatedCount: count,
            missingCount: missingRows.length,
            invalidCount: invalidRows.length,
            gmailSendMode
          }
        });
      }
      return count;
    }, { fetcher });

    updatedCount += written;
  }

  return jsonResponse({
    ok: true,
    dryRun: false,
    totalParsed: parsedRows.length,
    matchedCount: matchedRows.length,
    missingCount: missingRows.length,
    invalidCount: invalidRows.length,
    updatedCount,
    gmailSendMode,
    matchedRows: matchedRows.slice(0, 400),
    missingRows: missingRows.slice(0, 200),
    invalidRows: invalidRows.slice(0, 200)
  }, 200, corsHeaders);
}

/**
 * Commit & LOCK 3-Tier Board for a Hotel Supplier (Issue #6).
 */
async function handleGetCommitBoard(env, saToken, actor, body, fetcher, corsHeaders) {
  const rawCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  if (!rawCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const supplier = await resolveCanonicalSupplierDoc(env, saToken, rawCode, fetcher);
  if (!supplier) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_NOT_FOUND' }, 404, corsHeaders);
  }
  const canonicalCode = supplier.supplierCode;

  const [commitDoc, allOrderItems, sysConfig] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SUPPLIER_COMMITS, canonicalCode, fetcher).catch(() => null),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, { maxPages: 4, pageSize: 300, maxDocs: 1200 }, fetcher),
    loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }))
  ]);

  const targetDataEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : (sysConfig?.activeDataEnv || 'pilot'));

  const acceptedCodes = new Set([canonicalCode]);
  if (supplier.legacySupplierCode) acceptedCodes.add(String(supplier.legacySupplierCode).trim().toUpperCase());
  if (supplier.migratedFromCode) acceptedCodes.add(String(supplier.migratedFromCode).trim().toUpperCase());

  const candidateItems = (Array.isArray(allOrderItems) ? allOrderItems : [])
    .map((d) => ({ itemId: d.id, ...(d.data || {}) }))
    .filter((it) => {
      if (String(it.serviceType || 'hotel').toLowerCase() !== 'hotel') return false;
      const itemSupCode = String(it.supplierCode || '').trim().toUpperCase();
      return Boolean(itemSupCode && acceptedCodes.has(itemSupCode));
    });

  // Enrich items with parent ops_orders metadata (guestRepName, status, isDeleted, dataEnv)
  const uniqueOrderCodes = Array.from(new Set(candidateItems.map((it) => cleanOpsDocId(it.orderCode || '', 40)).filter(Boolean)));
  const ordersMap = new Map();
  for (let i = 0; i < uniqueOrderCodes.length; i += 60) {
    const batchCodes = uniqueOrderCodes.slice(i, i + 60);
    const docNames = batchCodes.map((oc) => fsDocName(env, OPS_COLLECTIONS.ORDERS, oc));
    const snapMap = await fsBatchGetDocs(env, saToken, docNames, null, fetcher).catch(() => new Map());
    for (const oc of batchCodes) {
      const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, oc));
      if (snap?.exists && snap.data) {
        ordersMap.set(oc, snap.data);
      }
    }
  }

  const enrichedItems = [];
  for (const it of candidateItems) {
    const oc = cleanOpsDocId(it.orderCode || '', 40);
    const parent = oc ? ordersMap.get(oc) : null;
    if (parent) {
      const ordEnv = parent.dataEnv === 'live' ? 'live' : 'pilot';
      if (ordEnv !== targetDataEnv) continue;
      if (parent.isDeleted === true || parent.status === 'deleted' || parent.status === 'cancelled') continue;
    } else if (it.dataEnv && String(it.dataEnv) !== targetDataEnv) {
      continue;
    }
    enrichedItems.push({
      ...it,
      supplierCode: canonicalCode,
      guestRepName: it.guestRepName || parent?.guestRepName || '',
      orderStatus: it.orderStatus || parent?.status || '',
      isDeleted: Boolean(it.isDeleted === true || parent?.isDeleted === true || parent?.status === 'deleted')
    });
  }

  const rawContract = commitDoc?.data || {};
  const contract = {
    supplierCode: canonicalCode,
    hasCommitContract: Boolean(
      rawContract.hasCommitContract === true
      || Number(rawContract.totalCommitQuota || 0) > 0
      || (Array.isArray(rawContract.lockBatches) && rawContract.lockBatches.length > 0)
    ),
    totalCommitQuota: Math.max(0, Math.round(Number(rawContract.totalCommitQuota) || 0)),
    unit: normalizeCommitUnit(rawContract.unit || 'room'),
    validFrom: normalizeIsoDate(rawContract.validFrom || ''),
    validTo: normalizeIsoDate(rawContract.validTo || ''),
    notes: sanitizeOpsText(rawContract.notes || '', 800),
    lockBatches: sanitizeLockBatches(rawContract.lockBatches || []),
    approvalStatus: String(rawContract.approvalStatus || (rawContract.hasCommitContract ? 'approved' : 'none')),
    approvedBy: rawContract.approvedBy || '',
    approvedByName: rawContract.approvedByName || '',
    approvedAt: rawContract.approvedAt || '',
    approvalNote: rawContract.approvalNote || '',
    updatedBy: rawContract.updatedBy || '',
    updatedAt: rawContract.updatedAt || ''
  };

  const reconciliation = reconcileSupplierCommitPool(contract, enrichedItems, {
    monthFilter: sanitizeOpsText(body?.monthFilter || '', 12),
    yearFilter: sanitizeOpsText(body?.yearFilter || '', 8)
  });

  return jsonResponse({
    ok: true,
    supplier,
    contract,
    reconciliation,
    dataEnv: targetDataEnv,
    canEditCommit: canManageSuppliers(actor),
    canApproveCommit: canApproveCommitContract(actor)
  }, 200, corsHeaders);
}

async function handleUpsertCommit(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canManageSuppliers(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Phong San pham hoac Quan tri moi co quyen cap nhat hop dong Commit/LOCK.' },
      403,
      corsHeaders
    );
  }

  const rawCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  if (!rawCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const supplier = await resolveCanonicalSupplierDoc(env, saToken, rawCode, fetcher);
  if (!supplier) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_NOT_FOUND' }, 404, corsHeaders);
  }
  const canonicalCode = supplier.supplierCode;
  const src = (body?.contract && typeof body.contract === 'object') ? body.contract : body;

  const lockBatches = sanitizeLockBatches(src?.lockBatches || []);
  const totalCommitQuota = Math.max(0, Math.round(Number(src?.totalCommitQuota) || 0));
  const explicitHas = src?.hasCommitContract;
  const hasCommitContract = explicitHas === false && totalCommitQuota === 0 && lockBatches.length === 0
    ? false
    : Boolean(explicitHas === true || totalCommitQuota > 0 || lockBatches.length > 0);
  const unit = normalizeCommitUnit(src?.unit || 'room');
  const validFrom = normalizeIsoDate(src?.validFrom || '');
  const validTo = normalizeIsoDate(src?.validTo || '');
  const notes = sanitizeOpsText(src?.notes || '', 800);
  const nowIso = new Date().toISOString();

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const commitName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, canonicalCode);
    const snapMap = await tx.batchGet([commitName]);
    const cur = snapMap.get(commitName)?.data || {};

    const quotaChanged = Number(cur.totalCommitQuota || 0) !== totalCommitQuota
      || Boolean(cur.hasCommitContract) !== hasCommitContract;
    const isApprover = canApproveCommitContract(actor);

    let approvalStatus = String(cur.approvalStatus || 'none');
    let approvedBy = cur.approvedBy || '';
    let approvedByName = cur.approvedByName || '';
    let approvedAt = cur.approvedAt || '';

    if (!hasCommitContract) {
      approvalStatus = 'none';
    } else if (quotaChanged || approvalStatus === 'none' || approvalStatus === 'rejected') {
      if (isApprover && src?.autoApprove === true) {
        approvalStatus = 'approved';
        approvedBy = actor.email;
        approvedByName = actor.name;
        approvedAt = nowIso;
      } else {
        approvalStatus = 'pending_approval';
      }
    }

    const nextDoc = {
      supplierCode: canonicalCode,
      supplierName: supplier.name || '',
      hasCommitContract,
      totalCommitQuota,
      unit,
      validFrom,
      validTo,
      notes,
      lockBatches,
      approvalStatus,
      approvedBy,
      approvedByName,
      approvedAt,
      approvalNote: cur.approvalNote || '',
      previousQuota: quotaChanged ? Number(cur.totalCommitQuota || 0) : Number(cur.previousQuota || 0),
      updatedBy: actor.email,
      updatedByName: actor.name,
      updatedAt: nowIso,
      createdAt: cur.createdAt || nowIso
    };

    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, canonicalCode, nextDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'upsert_supplier_commit',
      entityType: 'supplier_commit',
      entityId: canonicalCode,
      dataEnv: 'shared',
      detail: {
        hasCommitContract,
        totalCommitQuota,
        unit,
        validFrom,
        validTo,
        lockBatchCount: lockBatches.length,
        approvalStatus
      }
    });

    return nextDoc;
  }, { fetcher });

  return jsonResponse({ ok: true, contract: saved }, 200, corsHeaders);
}

async function handleApproveCommit(env, saToken, actor, body, fetcher, corsHeaders) {
  if (!canApproveCommitContract(actor)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN', message: 'Chi Founder hoac nguoi duoc uy quyen moi co quyen duyet quy Commit.' },
      403,
      corsHeaders
    );
  }

  const rawCode = cleanOpsDocId(body?.supplierCode || '', 40).toUpperCase();
  if (!rawCode) {
    return jsonResponse({ ok: false, error: 'SUPPLIER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const supplier = await resolveCanonicalSupplierDoc(env, saToken, rawCode, fetcher);
  const canonicalCode = supplier ? supplier.supplierCode : rawCode;
  const decision = String(body?.decision || 'approve').trim().toLowerCase() === 'reject' ? 'reject' : 'approve';
  const note = sanitizeOpsText(body?.note || body?.reason || '', 400);
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const commitName = fsDocName(env, OPS_COLLECTIONS.SUPPLIER_COMMITS, canonicalCode);
    const snapMap = await tx.batchGet([commitName]);
    const existing = snapMap.get(commitName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('COMMIT_CONTRACT_NOT_FOUND'), { status: 404, code: 'COMMIT_CONTRACT_NOT_FOUND' });
    }

    const cur = existing.data;
    const nextDoc = {
      ...cur,
      supplierCode: canonicalCode,
      approvalStatus: decision === 'reject' ? 'rejected' : 'approved',
      approvedBy: actor.email,
      approvedByName: actor.name,
      approvedAt: nowIso,
      approvalNote: note,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.SUPPLIER_COMMITS, canonicalCode, nextDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'approve_supplier_commit',
      entityType: 'supplier_commit',
      entityId: canonicalCode,
      dataEnv: 'shared',
      detail: {
        decision,
        totalCommitQuota: nextDoc.totalCommitQuota,
        unit: nextDoc.unit,
        note
      }
    });

    return nextDoc;
  }, { fetcher });

  return jsonResponse({ ok: true, contract: updated }, 200, corsHeaders);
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
    const headers = auth.clearCookieHeader
      ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader }
      : corsHeaders;
    return jsonResponse({ ok: false, error: auth.error, message: auth.message }, auth.status, headers);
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
    if (action === 'migrate_codes_v684') {
      return await handleMigrateCodesV684(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'import_pilot_emails') {
      return await handleImportPilotEmails(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'get_commit_board') {
      return await handleGetCommitBoard(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'upsert_commit') {
      return await handleUpsertCommit(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
    }
    if (action === 'approve_commit') {
      return await handleApproveCommit(env, auth.saToken, auth.actor, body, fetcher, corsHeaders);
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
