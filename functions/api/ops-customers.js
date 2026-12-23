/**
 * Times Travel CTV v6.8.1 — Ops Customer & CTV Profile API (functions/api/ops-customers.js)
 * Actions:
 *   - search: search by name, phone, email (NEVER auto-merges two people sharing the same name)
 *   - create: inline creation of customer profile (RETAIL | CTV) with audit log
 *   - update: update customer profile with immutable audit log
 */
import {
  isAllowedOrigin,
  normalizeVnPhone,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  buildLookupIndexDocId,
  cleanOpsDocId,
  formatCustomerDisplayCode,
  formatCtvDisplayCode,
  normalizeCustomerTypeV6812,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  formatCanonicalCdkCode,
  isCanonicalCdkCode
} from '../_lib/loyaltyCore.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsListCollection,
  fsDrainCollection,
  fsDocName,
  runFirestoreTransaction,
  appendOpsAuditInTx,
  assertNotReadOnlyPersona
} from '../_lib/opsFirestore.js';

const BACKFILL_CHUNK_SIZE = 100;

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

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function normalizeCustomerType(raw) {
  return normalizeCustomerTypeV6812(raw);
}

function extractPhoneDigits(raw) {
  return normalizeVnPhone(raw || '').replace(/\D/g, '');
}

function cdkPrefixForCustomerType(rawType) {
  const norm = normalizeCustomerType(rawType);
  if (norm === 'CTV') return 'C';
  if (norm === 'AGENCY') return 'D';
  return 'K';
}

function collectLegacyCustomerCodes(existingList = [], extraCandidates = []) {
  const out = [];
  const seen = new Set();
  const pushVal = (v) => {
    const clean = String(v || '').trim().toUpperCase();
    if (clean && !isCanonicalCdkCode(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  };
  for (const x of (Array.isArray(existingList) ? existingList : [])) pushVal(x);
  for (const x of (Array.isArray(extraCandidates) ? extraCandidates : [extraCandidates])) pushVal(x);
  return out;
}

async function allocateCanonicalCdkCodeInTx(tx, env, dataEnv, customerType) {
  const normType = normalizeCustomerType(customerType);
  const pfxLetter = cdkPrefixForCustomerType(normType);
  const counterPrefix = `PROFILE_${pfxLetter}`;
  const counterId = `${dataEnv}_${counterPrefix}`;
  const docName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
  const snap = await tx.batchGet([docName]);
  const cur = snap.get(docName)?.exists ? snap.get(docName).data : {};
  const startNum = Math.max(1, Number(cur.startNumber) || 1);
  const prevSeq = Number(cur.currentSeq);
  const nextSeq = Number.isFinite(prevSeq) && prevSeq >= startNum ? prevSeq + 1 : startNum;
  const nowIso = new Date().toISOString();
  tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv,
    prefix: counterPrefix,
    startNumber: startNum,
    currentSeq: nextSeq,
    isLockedByAccountant: Boolean(cur.isLockedByAccountant),
    updatedAt: nowIso
  });
  return formatCanonicalCdkCode(normType, nextSeq);
}

async function upsertPhoneLookupIndexInTx(tx, env, dataEnv, customerDoc, nowIso) {
  const normalizedPhone = normalizeVnPhone(customerDoc?.phone || '');
  const phoneDigits = extractPhoneDigits(normalizedPhone);
  if (phoneDigits.length < 8) return;
  const phIdxId = buildLookupIndexDocId('ph', phoneDigits);
  const canonicalPhoneIdxId = `phone__${normalizedPhone}`;
  const phDocName = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, phIdxId);
  const canonDocName = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, canonicalPhoneIdxId);
  const phSnap = await tx.batchGet([phDocName, canonDocName]);
  const existing = phSnap.get(phDocName)?.exists ? phSnap.get(phDocName).data : null;
  const existingCanon = phSnap.get(canonDocName)?.exists ? phSnap.get(canonDocName).data : null;
  const prevProfiles = Array.isArray(existing?.profiles) ? existing.profiles.slice(0, 19) : [];
  const profileCode = customerDoc.profileCode || customerDoc.customerCode || '';
  const entry = {
    customerId: customerDoc.customerId,
    ctvUid: customerDoc.ctvUid || '',
    profileCode,
    customerCode: customerDoc.customerCode || profileCode,
    customerType: normalizeCustomerTypeV6812(customerDoc.customerType),
    defaultGuestRepName: customerDoc.defaultGuestRepName || '',
    ctvName: customerDoc.ctvName || '',
    phone: normalizedPhone,
    dataEnv
  };
  const nextProfiles = [
    ...prevProfiles.filter((p) => p && p.customerId !== customerDoc.customerId),
    entry
  ];
  const isDuplicate = nextProfiles.length > 1;
  tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, phIdxId, {
    indexId: phIdxId,
    kind: 'ph',
    phoneDigits,
    phone: normalizedPhone,
    dataEnv,
    primaryCustomerId: existing?.primaryCustomerId || customerDoc.customerId,
    primaryProfileCode: existing?.primaryProfileCode || profileCode,
    customerIds: nextProfiles.map((p) => p.customerId),
    profiles: nextProfiles,
    updatedAt: nowIso
  });
  tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, canonicalPhoneIdxId, {
    indexId: canonicalPhoneIdxId,
    kind: 'phone',
    normalizedPhone,
    phone: normalizedPhone,
    dataEnv,
    customerId: existingCanon?.customerId || customerDoc.customerId,
    ctvUid: existingCanon?.ctvUid || customerDoc.ctvUid || '',
    profileCode: existingCanon?.profileCode || profileCode,
    customerCode: existingCanon?.customerCode || profileCode,
    customerType: normalizeCustomerTypeV6812(customerDoc.customerType),
    active: true,
    quarantineStatus: isDuplicate ? 'DUPLICATE_PHONE_REVIEW' : String(existingCanon?.quarantineStatus || ''),
    quarantineReason: isDuplicate ? 'DUPLICATE_PHONE' : String(existingCanon?.quarantineReason || ''),
    duplicateCount: nextProfiles.length,
    customerIds: nextProfiles.map((p) => p.customerId),
    profiles: nextProfiles,
    createdAt: existingCanon?.createdAt || nowIso,
    updatedAt: nowIso
  });
}

function normalizeEmail(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  return s && s.includes('@') ? s : '';
}

function generateCustomerId() {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return cleanOpsDocId(`CUS_${ts}_${rand}`, 64);
}

async function handleSearch(env, saToken, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const limit = Math.min(200, Math.max(1, Math.floor(Number(body?.limit) || 50)));
  const typeFilterRaw = body?.customerType ? String(body.customerType).trim().toUpperCase() : '';
  const typeFilter = typeFilterRaw && typeFilterRaw !== 'ALL' ? normalizeCustomerType(typeFilterRaw) : typeFilterRaw;
  const qRaw = String(body?.q || '').trim();
  const qFold = foldVi(qRaw);
  const qDigits = extractPhoneDigits(qRaw);
  const qCode = qRaw.replace(/\s+/g, '').toUpperCase();

  const listRes = await fsListCollection(
    env,
    saToken,
    OPS_COLLECTIONS.CUSTOMERS,
    { pageSize: 500, pageToken: String(body?.pageToken || '') },
    fetcher
  );

  // IMPORTANT: Never auto-merge two customers who share the same name.
  // Every document keeps its own unique customerId, phone, email, and notes.
  const matched = [];
  for (const row of (listRes?.docs || [])) {
    const d = row?.data || {};
    if (d.active === false && body?.includeInactive !== true) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : (d.dataEnv === 'pilot' ? 'pilot' : targetEnv);
    if (recEnv !== targetEnv) continue;
    if (typeFilter && typeFilter !== 'ALL' && normalizeCustomerType(d.customerType) !== typeFilter) continue;

    const resolvedCode = String(d.profileCode || d.customerCode || '').trim().toUpperCase();
    const customer = {
      customerId: d.customerId || row.id,
      profileCode: resolvedCode,
      customerCode: String(d.customerCode || resolvedCode || '').trim().toUpperCase(),
      legacyCustomerCodes: Array.isArray(d.legacyCustomerCodes) ? d.legacyCustomerCodes : [],
      quarantineStatus: String(d.quarantineStatus || ''),
      quarantineReason: String(d.quarantineReason || ''),
      customerType: normalizeCustomerType(d.customerType),
      defaultGuestRepName: d.defaultGuestRepName || d.name || '',
      phone: d.phone || '',
      email: d.email || '',
      ctvUid: d.ctvUid || '',
      ctvName: d.ctvName || '',
      companyName: d.companyName || '',
      taxCode: d.taxCode || '',
      notes: d.notes || '',
      dataEnv: recEnv,
      createdAt: d.createdAt || '',
      updatedAt: d.updatedAt || ''
    };

    if (qFold) {
      const nameHay = foldVi([
        customer.defaultGuestRepName,
        customer.ctvName,
        customer.companyName,
        customer.email,
        customer.customerId,
        customer.customerCode,
        customer.profileCode,
        customer.legacyCustomerCodes.join(' '),
        customer.ctvUid
      ].join(' '));
      const phoneDigits = extractPhoneDigits(customer.phone);
      const textHit = nameHay.includes(qFold);
      const phoneHit = Boolean(qDigits.length >= 3 && phoneDigits.includes(qDigits));
      const codeHit = Boolean(
        qCode.length >= 2 && (
          (customer.profileCode && customer.profileCode.includes(qCode))
          || (customer.customerCode && customer.customerCode.includes(qCode))
          || customer.legacyCustomerCodes.some((lc) => String(lc || '').toUpperCase().includes(qCode))
        )
      );
      if (!textHit && !phoneHit && !codeHit) continue;
    }

    matched.push(customer);
  }

  matched.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
  const customers = matched.slice(0, limit);

  // Informational flag only (never merges records)
  const nameCounts = new Map();
  for (const c of customers) {
    const k = foldVi(c.defaultGuestRepName || c.ctvName);
    if (!k) continue;
    nameCounts.set(k, (nameCounts.get(k) || 0) + 1);
  }
  const hasDuplicateNames = Array.from(nameCounts.values()).some((n) => n > 1);

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    customers,
    total: matched.length,
    hasDuplicateNames,
    nextPageToken: listRes?.nextPageToken || ''
  }, 200, corsHeaders);
}

async function handleCreate(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const src = (body?.customer && typeof body.customer === 'object') ? body.customer : body;
  const dataEnv = config.activeDataEnv === 'live' ? 'live' : 'pilot';
  const customerType = normalizeCustomerType(src?.customerType);
  const defaultGuestRepName = sanitizeOpsText(src?.defaultGuestRepName || src?.name || '', 120);
  const ctvName = sanitizeOpsText(src?.ctvName || '', 120);
  const ctvUid = cleanOpsDocId(src?.ctvUid || '', 128);
  const phone = normalizeVnPhone(src?.phone || '');
  const emailRaw = sanitizeOpsText(src?.email || '', 200).toLowerCase();
  if (emailRaw && !emailRaw.includes('@')) {
    return jsonResponse({ ok: false, error: 'INVALID_EMAIL', message: 'Email khach hang khong hop le.' }, 400, corsHeaders);
  }
  const email = normalizeEmail(emailRaw);

  if (!defaultGuestRepName && !ctvName) {
    return jsonResponse(
      { ok: false, error: 'CUSTOMER_NAME_REQUIRED', message: 'Vui long nhap ten khach dai dien hoac ten CTV.' },
      400,
      corsHeaders
    );
  }

  // Issue #14: Check duplicate normalized phone BEFORE creating (NEVER auto-merge!)
  const phoneDigits = extractPhoneDigits(phone);
  const confirmDuplicatePhone = body?.confirmDuplicatePhone === true || src?.confirmDuplicatePhone === true;
  if (phoneDigits.length >= 8) {
    const seenDupIds = new Set();
    const existingCustomers = [];
    const pushDup = (rec, fallbackId = '') => {
      if (!rec || typeof rec !== 'object') return;
      if (rec.active === false) return;
      const recEnv = rec.dataEnv === 'live' ? 'live' : (rec.dataEnv === 'pilot' ? 'pilot' : dataEnv);
      if (recEnv !== dataEnv) return;
      if (extractPhoneDigits(rec.phone) !== phoneDigits) return;
      const cid = String(rec.customerId || fallbackId || '');
      if (!cid || seenDupIds.has(cid)) return;
      seenDupIds.add(cid);
      const code = String(rec.profileCode || rec.customerCode || '').trim().toUpperCase();
      existingCustomers.push({
        customerId: cid,
        profileCode: code,
        customerCode: String(rec.customerCode || code || '').trim().toUpperCase(),
        customerType: normalizeCustomerType(rec.customerType),
        defaultGuestRepName: rec.defaultGuestRepName || rec.name || '',
        ctvName: rec.ctvName || '',
        phone: rec.phone || '',
        email: rec.email || '',
        companyName: rec.companyName || ''
      });
    };

    const phIdxId = buildLookupIndexDocId('ph', phoneDigits);
    const canonPhoneIdxId = `phone__${phone}`;
    const [phIdxDoc, canonIdxDoc] = await Promise.all([
      fsGetDoc(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, phIdxId, fetcher).catch(() => null),
      fsGetDoc(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, canonPhoneIdxId, fetcher).catch(() => null)
    ]);
    if (Array.isArray(phIdxDoc?.data?.profiles)) {
      for (const p of phIdxDoc.data.profiles) pushDup(p, p?.customerId);
    }
    if (Array.isArray(canonIdxDoc?.data?.profiles)) {
      for (const p of canonIdxDoc.data.profiles) pushDup(p, p?.customerId);
    } else if (canonIdxDoc?.data?.customerId) {
      pushDup(canonIdxDoc.data, canonIdxDoc.data.customerId);
    }

    const listed = await fsListCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 500 }, fetcher).catch(() => ({ docs: [] }));
    for (const row of (listed?.docs || [])) {
      pushDup(row?.data, row?.id);
    }

    if (existingCustomers.length > 0) {
      const incomingNameFold = foldVi(defaultGuestRepName || ctvName);
      const allSameName = Boolean(incomingNameFold)
        && existingCustomers.every((ex) => foldVi(ex.defaultGuestRepName || ex.ctvName) === incomingNameFold);
      if (!(allSameName && confirmDuplicatePhone)) {
        const namesPreview = existingCustomers
          .slice(0, 3)
          .map((ex) => `${ex.defaultGuestRepName || ex.ctvName || 'Khách hàng'} (${ex.profileCode || ex.customerCode || ex.customerId})`)
          .join(', ');
        return jsonResponse(
          {
            ok: false,
            error: 'DUPLICATE_PHONE_REVIEW',
            hasDifferentName: !allSameName,
            existingCustomers,
            message: allSameName
              ? `Số điện thoại ${phone} đã tồn tại trên hồ sơ ${namesPreview}. Vui lòng chọn hồ sơ sẵn có hoặc xác nhận tạo mới rõ ràng.`
              : `Số điện thoại ${phone} đang gắn với hồ sơ khác tên: ${namesPreview}. Hệ thống không tự gộp — vui lòng kiểm tra lại.`
          },
          409,
          corsHeaders
        );
      }
    }
  }

  const nowIso = new Date().toISOString();
  const customerId = generateCustomerId();
  const legacyCustomerCodes = collectLegacyCustomerCodes(
    src?.legacyCustomerCodes,
    [src?.legacyCode, src?.legacyCustomerCode, src?.oldCustomerCode]
  );

  const customer = await runFirestoreTransaction(env, saToken, async (tx) => {
    const profileCode = await allocateCanonicalCdkCodeInTx(tx, env, dataEnv, customerType);
    const doc = {
      customerId,
      profileCode,
      customerCode: profileCode,
      legacyCustomerCodes,
      dataEnv,
      customerType,
      defaultGuestRepName,
      phone,
      email,
      ctvUid,
      ctvName,
      companyName: sanitizeOpsText(src?.companyName || '', 160),
      taxCode: sanitizeOpsText(src?.taxCode || '', 32),
      notes: sanitizeOpsText(src?.notes || '', 1000),
      active: true,
      createdBy: actor.email,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.CUSTOMERS, customerId, doc);
    await upsertPhoneLookupIndexInTx(tx, env, dataEnv, doc, nowIso);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_customer',
      entityType: 'customer',
      entityId: customerId,
      dataEnv,
      detail: {
        profileCode,
        customerCode: profileCode,
        customerType,
        defaultGuestRepName,
        ctvName,
        hasPhone: Boolean(phone),
        hasEmail: Boolean(email),
        confirmDuplicatePhone
      }
    });

    return doc;
  }, { fetcher });

  return jsonResponse({ ok: true, customer }, 201, corsHeaders);
}

async function handleUpdate(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const customerId = cleanOpsDocId(body?.customerId || '', 96);
  if (!customerId) {
    return jsonResponse({ ok: false, error: 'CUSTOMER_ID_REQUIRED' }, 400, corsHeaders);
  }
  const patch = (body?.patch && typeof body.patch === 'object') ? body.patch : {};
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, customerId);
    const snapMap = await tx.batchGet([docName]);
    const existing = snapMap.get(docName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('CUSTOMER_NOT_FOUND'), { status: 404, code: 'CUSTOMER_NOT_FOUND' });
    }

    const cur = existing.data;
    const next = { ...cur };

    if (patch.customerType !== undefined) next.customerType = normalizeCustomerType(patch.customerType);
    if (patch.defaultGuestRepName !== undefined) next.defaultGuestRepName = sanitizeOpsText(patch.defaultGuestRepName, 120);
    if (patch.phone !== undefined) next.phone = normalizeVnPhone(patch.phone);
    if (patch.email !== undefined) {
      const rawMail = sanitizeOpsText(patch.email, 200).toLowerCase();
      if (rawMail && !rawMail.includes('@')) {
        throw Object.assign(new Error('INVALID_EMAIL'), { status: 400, code: 'INVALID_EMAIL' });
      }
      next.email = rawMail;
    }
    if (patch.ctvUid !== undefined) next.ctvUid = cleanOpsDocId(patch.ctvUid, 128);
    if (patch.ctvName !== undefined) next.ctvName = sanitizeOpsText(patch.ctvName, 120);
    if (patch.companyName !== undefined) next.companyName = sanitizeOpsText(patch.companyName, 160);
    if (patch.taxCode !== undefined) next.taxCode = sanitizeOpsText(patch.taxCode, 32);
    if (patch.notes !== undefined) next.notes = sanitizeOpsText(patch.notes, 1000);
    if (patch.active !== undefined && (actor.isSuperAdmin || actor.isManager)) next.active = Boolean(patch.active);

    next.updatedBy = actor.email;
    next.updatedAt = nowIso;
    if (!next.profileCode && next.customerCode) {
      next.profileCode = next.customerCode;
    }

    tx.set(OPS_COLLECTIONS.CUSTOMERS, customerId, next);
    if (patch.phone !== undefined || patch.defaultGuestRepName !== undefined || patch.ctvName !== undefined) {
      await upsertPhoneLookupIndexInTx(tx, env, next.dataEnv || config.activeDataEnv, next, nowIso);
    }
    appendOpsAuditInTx(tx, {
      actor,
      action: 'update_customer',
      entityType: 'customer',
      entityId: customerId,
      dataEnv: next.dataEnv || config.activeDataEnv,
      detail: { changedKeys: Object.keys(patch) }
    });

    return next;
  }, { fetcher });

  return jsonResponse({ ok: true, customer: updated }, 200, corsHeaders);
}

function parseCodeSeq(raw, prefix) {
  const re = new RegExp(`^${prefix}(\\d{4,})$`, 'i');
  const m = re.exec(String(raw || '').trim());
  return m ? Number(m[1]) : 0;
}

async function handleBackfillDisplayCodes(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!actor.isSuperAdmin && !actor.isManager && !actor.isAccountant) {
    return jsonResponse(
      { ok: false, error: 'BACKFILL_FORBIDDEN', message: 'Chi Quan ly, Ke toan hoac SuperAdmin moi duoc chay chuan hoa ma KH/CTV.' },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const chunkSize = Math.min(BACKFILL_CHUNK_SIZE, Math.max(1, Math.floor(Number(body?.chunkSize) || BACKFILL_CHUNK_SIZE)));
  const dryRun = body?.dryRun === true;
  const includeCustomers = body?.includeCustomers !== false;
  const includeCtvs = body?.includeCtvs !== false;

  const [customerDocs, ctvDocs] = await Promise.all([
    includeCustomers
      ? fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
      : Promise.resolve([]),
    includeCtvs
      ? fsDrainCollection(env, saToken, 'portal_ctv_accounts', { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
      : Promise.resolve([])
  ]);

  let maxKhSeq = 0;
  let skippedCustomers = 0;
  const missingCustomers = [];
  for (const row of customerDocs) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const rawCode = String(d.profileCode || d.customerCode || '').trim().toUpperCase();
    const seq = parseCodeSeq(d.customerCode, 'KH');
    const hasShortCode = /^[CDK]\d{4,}$/.test(rawCode);
    if (seq > 0 || hasShortCode) {
      if (seq > maxKhSeq) maxKhSeq = seq;
      skippedCustomers += 1;
    } else {
      missingCustomers.push({ id: row.id, createdAt: d.createdAt || '', customerId: d.customerId || row.id });
    }
  }
  missingCustomers.sort((a, b) => String(a.createdAt || a.id).localeCompare(String(b.createdAt || b.id)));

  let maxCtvSeq = 0;
  let skippedCtvs = 0;
  const missingCtvs = [];
  for (const row of ctvDocs) {
    const d = row?.data || {};
    const seq = parseCodeSeq(d.ctvCode, 'CTV');
    if (seq > 0) {
      if (seq > maxCtvSeq) maxCtvSeq = seq;
      skippedCtvs += 1;
    } else {
      missingCtvs.push({ id: row.id, createdAt: d.createdAt || '', uid: d.uid || row.id });
    }
  }
  missingCtvs.sort((a, b) => String(a.createdAt || a.id).localeCompare(String(b.createdAt || b.id)));

  const custChunk = missingCustomers.slice(0, chunkSize);
  const ctvChunk = missingCtvs.slice(0, chunkSize);
  const sampleCustomers = [];
  const sampleCtvs = [];
  const nowIso = new Date().toISOString();

  if (!dryRun && custChunk.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const counterId = `${targetEnv}_KH`;
      const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
      const cMap = await tx.batchGet([counterName]);
      const cur = cMap.get(counterName)?.exists ? cMap.get(counterName).data : {};
      let seq = Math.max(Number(cur.currentSeq) || 0, maxKhSeq);
      for (const item of custChunk) {
        seq += 1;
        const code = formatCustomerDisplayCode(seq);
        tx.set(
          OPS_COLLECTIONS.CUSTOMERS,
          item.id,
          { customerCode: code, updatedAt: nowIso },
          { updateMask: ['customerCode', 'updatedAt'] }
        );
        if (sampleCustomers.length < 10) {
          sampleCustomers.push({ customerId: item.customerId, customerCode: code });
        }
      }
      tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
        counterId,
        dataEnv: targetEnv,
        prefix: 'KH',
        startNumber: Math.max(1, Number(cur.startNumber) || 1),
        currentSeq: seq,
        isLockedByAccountant: Boolean(cur.isLockedByAccountant),
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'backfill_customer_codes',
        entityType: 'customer',
        entityId: counterId,
        dataEnv: targetEnv,
        detail: { updatedCount: custChunk.length, lastSeq: seq }
      });
    }, { fetcher });
  } else if (dryRun) {
    let seq = maxKhSeq;
    for (const item of custChunk.slice(0, 10)) {
      seq += 1;
      sampleCustomers.push({ customerId: item.customerId, customerCode: formatCustomerDisplayCode(seq) });
    }
  }

  if (!dryRun && ctvChunk.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const counterId = 'global_CTV';
      const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
      const cMap = await tx.batchGet([counterName]);
      const cur = cMap.get(counterName)?.exists ? cMap.get(counterName).data : {};
      let seq = Math.max(Number(cur.currentSeq) || 0, maxCtvSeq);
      for (const item of ctvChunk) {
        seq += 1;
        const code = formatCtvDisplayCode(seq);
        tx.set(
          'portal_ctv_accounts',
          item.id,
          { ctvCode: code, updatedAt: nowIso },
          { updateMask: ['ctvCode', 'updatedAt'] }
        );
        if (sampleCtvs.length < 10) {
          sampleCtvs.push({ uid: item.uid, ctvCode: code });
        }
      }
      tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
        counterId,
        dataEnv: 'global',
        prefix: 'CTV',
        startNumber: Math.max(1, Number(cur.startNumber) || 1),
        currentSeq: seq,
        isLockedByAccountant: Boolean(cur.isLockedByAccountant),
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'backfill_ctv_codes',
        entityType: 'ctv_account',
        entityId: counterId,
        dataEnv: targetEnv,
        detail: { updatedCount: ctvChunk.length, lastSeq: seq }
      });
    }, { fetcher });
  } else if (dryRun) {
    let seq = maxCtvSeq;
    for (const item of ctvChunk.slice(0, 10)) {
      seq += 1;
      sampleCtvs.push({ uid: item.uid, ctvCode: formatCtvDisplayCode(seq) });
    }
  }

  const remainingCustomers = Math.max(0, missingCustomers.length - custChunk.length);
  const remainingCtvs = Math.max(0, missingCtvs.length - ctvChunk.length);

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    dryRun,
    chunkSize,
    updatedCustomers: custChunk.length,
    updatedCtvs: ctvChunk.length,
    skippedCustomers,
    skippedCtvs,
    remainingCustomers,
    remainingCtvs,
    hasMore: remainingCustomers > 0 || remainingCtvs > 0,
    sampleCustomers,
    sampleCtvs
  }, 200, corsHeaders);
}

function parseCdkSeq(raw) {
  const m = /^([CDK])(\d{4,})$/i.exec(String(raw || '').trim().toUpperCase());
  if (!m) return null;
  return { prefix: m[1], seq: Number(m[2]) };
}

/**
 * Batch 3 (v6.8.30 #3.2/#3.3): Idempotent canonical C/D/K legacy migration + phone lookup index +
 * DUPLICATE_PHONE_REVIEW Quarantine (never merges blindly, never overwrites canonical codes or breaks links).
 */
async function handleMigrateCdkCodes(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!actor.isSuperAdmin && !actor.isManager && !actor.isAccountant) {
    return jsonResponse(
      { ok: false, error: 'MIGRATE_FORBIDDEN', message: 'Chi Quan ly, Ke toan hoac SuperAdmin moi duoc chay chuan hoa ma C/D/K.' },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const dryRun = body?.dryRun === true
    ? true
    : (body?.apply === true ? false : (body?.dryRun === false ? false : true));
  const chunkSize = Math.min(BACKFILL_CHUNK_SIZE, Math.max(1, Math.floor(Number(body?.chunkSize) || BACKFILL_CHUNK_SIZE)));
  const includeCustomers = body?.includeCustomers !== false;
  const includeCtvs = body?.includeCtvs !== false;

  const [customerDocs, ctvDocs, existingLookupDocs] = await Promise.all([
    includeCustomers
      ? fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
      : Promise.resolve([]),
    includeCtvs
      ? fsDrainCollection(env, saToken, 'portal_ctv_accounts', { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
      : Promise.resolve([]),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
  ]);

  const existingPhoneIndexMap = new Map();
  for (const row of existingLookupDocs) {
    if (String(row?.id || '').startsWith('phone__')) {
      existingPhoneIndexMap.set(row.id, row.data || {});
    }
  }

  // 1. Scan highest existing canonical C/D/K sequences across ALL records (active + inactive) to guarantee 0 collisions
  const maxSeq = { C: 0, D: 0, K: 0 };
  const recordMaxCode = (raw) => {
    const parsed = parseCdkSeq(raw);
    if (parsed && parsed.seq > maxSeq[parsed.prefix]) {
      maxSeq[parsed.prefix] = parsed.seq;
    }
  };

  const activeCustomers = [];
  for (const row of customerDocs) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : (d.dataEnv === 'pilot' ? 'pilot' : targetEnv);
    if (recEnv !== targetEnv) continue;
    recordMaxCode(d.profileCode);
    recordMaxCode(d.customerCode);
    if (d.active === false) continue;
    activeCustomers.push({ id: row.id, data: d });
  }

  const activeCtvs = [];
  for (const row of ctvDocs) {
    const d = row?.data || {};
    if (d.dataEnv && d.dataEnv !== targetEnv) continue;
    recordMaxCode(d.profileCode);
    recordMaxCode(d.ctvCode);
    recordMaxCode(d.customerCode);
    if (d.active === false) continue;
    if (String(d.approvalStatus || '').trim().toUpperCase() === 'REJECTED') continue;
    activeCtvs.push({ id: row.id, data: d });
  }

  // 2. Partition active profiles into already-canonical vs missing-canonical
  let skippedAlreadyCanonical = 0;
  const missingCustomers = [];
  const resolvedCustomerState = new Map();
  for (const row of activeCustomers) {
    const d = row.data;
    const customerType = normalizeCustomerType(d.customerType);
    const prefix = cdkPrefixForCustomerType(customerType);
    const candProfile = String(d.profileCode || '').trim().toUpperCase();
    const candCust = String(d.customerCode || '').trim().toUpperCase();
    const existingCanonical = isCanonicalCdkCode(candProfile)
      ? candProfile
      : (isCanonicalCdkCode(candCust) ? candCust : '');
    if (existingCanonical) {
      skippedAlreadyCanonical += 1;
      resolvedCustomerState.set(row.id, {
        id: row.id,
        customerId: d.customerId || row.id,
        ctvUid: String(d.ctvUid || '').trim(),
        customerType,
        prefix,
        canonicalCode: existingCanonical,
        legacyCustomerCodes: collectLegacyCustomerCodes(d.legacyCustomerCodes, [candProfile, candCust]),
        phone: normalizeVnPhone(d.phone || ''),
        email: String(d.email || '').trim().toLowerCase(),
        displayName: String(d.defaultGuestRepName || d.ctvName || d.name || '').trim(),
        quarantineStatus: String(d.quarantineStatus || ''),
        quarantineReason: String(d.quarantineReason || ''),
        needsCodeMigration: false,
        data: d
      });
    } else {
      const legacyList = collectLegacyCustomerCodes(d.legacyCustomerCodes, [candProfile, candCust, d.legacyCode]);
      const item = {
        id: row.id,
        customerId: d.customerId || row.id,
        ctvUid: String(d.ctvUid || '').trim(),
        customerType,
        prefix,
        canonicalCode: '',
        legacyCustomerCodes: legacyList,
        phone: normalizeVnPhone(d.phone || ''),
        email: String(d.email || '').trim().toLowerCase(),
        displayName: String(d.defaultGuestRepName || d.ctvName || d.name || '').trim(),
        quarantineStatus: String(d.quarantineStatus || ''),
        quarantineReason: String(d.quarantineReason || ''),
        createdAt: String(d.createdAt || ''),
        needsCodeMigration: true,
        data: d
      };
      missingCustomers.push(item);
      resolvedCustomerState.set(row.id, item);
    }
  }
  missingCustomers.sort((a, b) => String(a.createdAt || a.id).localeCompare(String(b.createdAt || b.id)));

  const missingCtvs = [];
  const resolvedCtvState = new Map();
  for (const row of activeCtvs) {
    const d = row.data;
    const candProfile = String(d.profileCode || '').trim().toUpperCase();
    const candCtv = String(d.ctvCode || '').trim().toUpperCase();
    const existingCanonical = isCanonicalCdkCode(candProfile)
      ? candProfile
      : (isCanonicalCdkCode(candCtv) ? candCtv : '');
    if (existingCanonical) {
      skippedAlreadyCanonical += 1;
      resolvedCtvState.set(row.id, {
        id: row.id,
        uid: String(d.uid || row.id).trim(),
        customerType: 'CTV',
        prefix: 'C',
        canonicalCode: existingCanonical,
        legacyCustomerCodes: collectLegacyCustomerCodes(d.legacyCustomerCodes, [candProfile, candCtv]),
        phone: normalizeVnPhone(d.phone || ''),
        email: String(d.email || '').trim().toLowerCase(),
        displayName: String(d.fullName || d.name || '').trim(),
        quarantineStatus: String(d.quarantineStatus || ''),
        quarantineReason: String(d.quarantineReason || ''),
        needsCodeMigration: false,
        data: d
      });
    } else {
      const legacyList = collectLegacyCustomerCodes(d.legacyCustomerCodes, [candProfile, candCtv, d.legacyCode]);
      const item = {
        id: row.id,
        uid: String(d.uid || row.id).trim(),
        customerType: 'CTV',
        prefix: 'C',
        canonicalCode: '',
        legacyCustomerCodes: legacyList,
        phone: normalizeVnPhone(d.phone || ''),
        email: String(d.email || '').trim().toLowerCase(),
        displayName: String(d.fullName || d.name || '').trim(),
        quarantineStatus: String(d.quarantineStatus || ''),
        quarantineReason: String(d.quarantineReason || ''),
        createdAt: String(d.createdAt || ''),
        needsCodeMigration: true,
        data: d
      };
      missingCtvs.push(item);
      resolvedCtvState.set(row.id, item);
    }
  }
  missingCtvs.sort((a, b) => String(a.createdAt || a.id).localeCompare(String(b.createdAt || b.id)));

  const custChunk = missingCustomers.slice(0, chunkSize);
  const ctvChunk = missingCtvs.slice(0, chunkSize);

  // 3. Plan canonical code allocations (used in dryRun preview; authoritative tx reads counters on apply)
  const simSeq = { C: maxSeq.C, D: maxSeq.D, K: maxSeq.K };
  const plannedCustomerMigrations = [];
  for (const item of custChunk) {
    simSeq[item.prefix] += 1;
    const code = formatCanonicalCdkCode(item.customerType, simSeq[item.prefix]);
    item.plannedCode = code;
    if (dryRun) item.canonicalCode = code;
    plannedCustomerMigrations.push({
      customerId: item.customerId,
      customerType: item.customerType,
      profileCode: code,
      legacyCustomerCodes: item.legacyCustomerCodes
    });
  }
  const plannedCtvMigrations = [];
  for (const item of ctvChunk) {
    simSeq.C += 1;
    const code = formatCanonicalCdkCode('CTV', simSeq.C);
    item.plannedCode = code;
    if (dryRun) item.canonicalCode = code;
    plannedCtvMigrations.push({
      uid: item.uid,
      ctvCode: code,
      legacyCustomerCodes: item.legacyCustomerCodes
    });
  }

  // 4. Build phone groups across ALL active profiles (ops_customers + portal_ctv_accounts)
  const buildPhoneGroups = () => {
    const groups = new Map();
    const addEntry = (normalizedPhone, entry) => {
      if (extractPhoneDigits(normalizedPhone).length < 8) return;
      if (!groups.has(normalizedPhone)) {
        groups.set(normalizedPhone, { normalizedPhone, entries: [], entityKeys: new Set() });
      }
      const grp = groups.get(normalizedPhone);
      grp.entries.push(entry);
      grp.entityKeys.add(entry.entityKey);
    };
    for (const item of resolvedCustomerState.values()) {
      addEntry(item.phone, {
        collection: OPS_COLLECTIONS.CUSTOMERS,
        docId: item.id,
        entityKey: item.ctvUid ? `ctv:${item.ctvUid}` : `cust:${item.customerId}`,
        customerId: item.customerId,
        ctvUid: item.ctvUid,
        profileCode: item.canonicalCode || item.plannedCode || '',
        customerType: item.customerType,
        displayName: item.displayName,
        email: item.email,
        legacyCustomerCodes: item.legacyCustomerCodes,
        item
      });
    }
    for (const item of resolvedCtvState.values()) {
      addEntry(item.phone, {
        collection: 'portal_ctv_accounts',
        docId: item.id,
        entityKey: `ctv:${item.uid}`,
        customerId: '',
        ctvUid: item.uid,
        profileCode: item.canonicalCode || item.plannedCode || '',
        customerType: 'CTV',
        displayName: item.displayName,
        email: item.email,
        legacyCustomerCodes: item.legacyCustomerCodes,
        item
      });
    }
    return groups;
  };

  const nowIso = new Date().toISOString();
  let migratedCustomers = 0;
  let migratedCtvs = 0;
  let newlyQuarantinedCount = 0;
  let phoneIndexesWritten = 0;
  const appliedCustomerMigrations = [];
  const appliedCtvMigrations = [];

  if (!dryRun) {
    const hasAnyCodeToAllocate = custChunk.length > 0 || ctvChunk.length > 0;
    const preGroups = buildPhoneGroups();
    const needsAnyQuarantine = [];
    for (const grp of preGroups.values()) {
      if (grp.entityKeys.size >= 2) {
        for (const e of grp.entries) {
          if (e.item.quarantineStatus !== 'DUPLICATE_PHONE_REVIEW' || e.item.quarantineReason !== 'DUPLICATE_PHONE') {
            needsAnyQuarantine.push(e);
          }
        }
      }
    }

    const computePhoneIndexPayload = (grp) => {
      const isDup = grp.entityKeys.size >= 2;
      const primary = grp.entries[0] || {};
      const profilesSummary = grp.entries.map((e) => ({
        collection: e.collection,
        docId: e.docId,
        customerId: e.customerId,
        ctvUid: e.ctvUid,
        profileCode: e.item.canonicalCode || e.profileCode || '',
        customerType: e.customerType,
        displayName: e.displayName,
        email: e.email,
        legacyCustomerCodes: e.legacyCustomerCodes
      }));
      return {
        indexId: `phone__${grp.normalizedPhone}`,
        kind: 'phone',
        normalizedPhone: grp.normalizedPhone,
        phone: grp.normalizedPhone,
        dataEnv: targetEnv,
        customerId: primary.customerId || '',
        ctvUid: primary.ctvUid || '',
        profileCode: primary.item?.canonicalCode || primary.profileCode || '',
        customerCode: primary.item?.canonicalCode || primary.profileCode || '',
        ctvCode: grp.entries.find((e) => e.ctvUid)?.item?.canonicalCode || '',
        customerType: primary.customerType || 'RETAIL',
        active: true,
        quarantineStatus: isDup ? 'DUPLICATE_PHONE_REVIEW' : '',
        quarantineReason: isDup ? 'DUPLICATE_PHONE' : '',
        duplicateCount: grp.entityKeys.size,
        profiles: profilesSummary
      };
    };

    const isSamePhoneIndex = (existing, next) => {
      if (!existing || typeof existing !== 'object') return false;
      if (existing.indexId !== next.indexId) return false;
      if (existing.normalizedPhone !== next.normalizedPhone) return false;
      if (String(existing.profileCode || '') !== String(next.profileCode || '')) return false;
      if (String(existing.ctvUid || '') !== String(next.ctvUid || '')) return false;
      if (String(existing.customerId || '') !== String(next.customerId || '')) return false;
      if (String(existing.quarantineStatus || '') !== String(next.quarantineStatus || '')) return false;
      if (String(existing.quarantineReason || '') !== String(next.quarantineReason || '')) return false;
      if (Number(existing.duplicateCount || 0) !== Number(next.duplicateCount || 0)) return false;
      const prevList = Array.isArray(existing.profiles) ? existing.profiles : [];
      if (prevList.length !== next.profiles.length) return false;
      for (let i = 0; i < next.profiles.length; i++) {
        if (prevList[i]?.docId !== next.profiles[i]?.docId) return false;
        if (prevList[i]?.profileCode !== next.profiles[i]?.profileCode) return false;
      }
      return true;
    };

    const dirtyPhoneIndexesPreCheck = [];
    for (const grp of preGroups.values()) {
      const payload = computePhoneIndexPayload(grp);
      if (!isSamePhoneIndex(existingPhoneIndexMap.get(payload.indexId), payload)) {
        dirtyPhoneIndexesPreCheck.push(grp.normalizedPhone);
      }
    }

    const dupDocKeySet = new Set();
    for (const grp of preGroups.values()) {
      if (grp.entityKeys.size >= 2) {
        for (const e of grp.entries) {
          dupDocKeySet.add(`${e.collection}/${e.docId}`);
        }
      }
    }

    if (hasAnyCodeToAllocate || needsAnyQuarantine.length > 0 || dirtyPhoneIndexesPreCheck.length > 0) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        // A. Allocate canonical C/D/K codes atomically using counters (ONLY when missing!)
        // Combine quarantine fields into the same write when a migrated doc is also duplicate-phone (1 write/doc/commit).
        if (hasAnyCodeToAllocate) {
          const neededPrefixes = new Set();
          for (const item of custChunk) neededPrefixes.add(item.prefix);
          if (ctvChunk.length > 0) neededPrefixes.add('C');

          const counterIds = {};
          const counterDocNames = [];
          for (const pfx of neededPrefixes) {
            const cid = `${targetEnv}_PROFILE_${pfx}`;
            counterIds[pfx] = cid;
            counterDocNames.push(fsDocName(env, OPS_COLLECTIONS.COUNTERS, cid));
          }
          const cMap = await tx.batchGet(counterDocNames);
          const seqState = {};
          const counterCur = {};
          for (const pfx of neededPrefixes) {
            const name = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIds[pfx]);
            const cur = cMap.get(name)?.exists ? cMap.get(name).data : {};
            counterCur[pfx] = cur;
            seqState[pfx] = Math.max(Number(cur.currentSeq) || 0, maxSeq[pfx]);
          }

          for (const item of custChunk) {
            seqState[item.prefix] += 1;
            const code = formatCanonicalCdkCode(item.customerType, seqState[item.prefix]);
            item.canonicalCode = code;
            const isDupItem = dupDocKeySet.has(`${OPS_COLLECTIONS.CUSTOMERS}/${item.id}`);
            const needsQ = isDupItem && (item.quarantineStatus !== 'DUPLICATE_PHONE_REVIEW' || item.quarantineReason !== 'DUPLICATE_PHONE');
            const patchObj = {
              profileCode: code,
              customerCode: code,
              legacyCustomerCodes: item.legacyCustomerCodes,
              ...(needsQ ? { quarantineStatus: 'DUPLICATE_PHONE_REVIEW', quarantineReason: 'DUPLICATE_PHONE' } : {}),
              updatedBy: actor.email,
              updatedAt: nowIso
            };
            tx.set(OPS_COLLECTIONS.CUSTOMERS, item.id, patchObj, { updateMask: Object.keys(patchObj) });
            if (needsQ) {
              item.quarantineStatus = 'DUPLICATE_PHONE_REVIEW';
              item.quarantineReason = 'DUPLICATE_PHONE';
              newlyQuarantinedCount += 1;
            }
            migratedCustomers += 1;
            appliedCustomerMigrations.push({
              customerId: item.customerId,
              customerType: item.customerType,
              profileCode: code,
              legacyCustomerCodes: item.legacyCustomerCodes
            });
          }

          for (const item of ctvChunk) {
            seqState.C += 1;
            const code = formatCanonicalCdkCode('CTV', seqState.C);
            item.canonicalCode = code;
            const isDupItem = dupDocKeySet.has(`portal_ctv_accounts/${item.id}`);
            const needsQ = isDupItem && (item.quarantineStatus !== 'DUPLICATE_PHONE_REVIEW' || item.quarantineReason !== 'DUPLICATE_PHONE');
            const patchObj = {
              ctvCode: code,
              profileCode: code,
              customerCode: code,
              legacyCustomerCodes: item.legacyCustomerCodes,
              ...(needsQ ? { quarantineStatus: 'DUPLICATE_PHONE_REVIEW', quarantineReason: 'DUPLICATE_PHONE' } : {}),
              updatedAt: nowIso
            };
            tx.set('portal_ctv_accounts', item.id, patchObj, { updateMask: Object.keys(patchObj) });
            if (needsQ) {
              item.quarantineStatus = 'DUPLICATE_PHONE_REVIEW';
              item.quarantineReason = 'DUPLICATE_PHONE';
              newlyQuarantinedCount += 1;
            }
            migratedCtvs += 1;
            appliedCtvMigrations.push({
              uid: item.uid,
              ctvCode: code,
              legacyCustomerCodes: item.legacyCustomerCodes
            });
          }

          for (const pfx of neededPrefixes) {
            const cur = counterCur[pfx] || {};
            tx.set(OPS_COLLECTIONS.COUNTERS, counterIds[pfx], {
              counterId: counterIds[pfx],
              dataEnv: targetEnv,
              prefix: `PROFILE_${pfx}`,
              startNumber: Math.max(1, Number(cur.startNumber) || 1),
              currentSeq: seqState[pfx],
              isLockedByAccountant: Boolean(cur.isLockedByAccountant),
              updatedAt: nowIso
            });
          }
        }

        // B. Quarantine duplicate-phone profiles (NEVER merge blindly; preserve all links & legacy codes!)
        const postGroups = buildPhoneGroups();
        for (const grp of postGroups.values()) {
          const isDup = grp.entityKeys.size >= 2;
          if (isDup) {
            for (const e of grp.entries) {
              if (e.item.quarantineStatus !== 'DUPLICATE_PHONE_REVIEW' || e.item.quarantineReason !== 'DUPLICATE_PHONE') {
                const qPatch = {
                  quarantineStatus: 'DUPLICATE_PHONE_REVIEW',
                  quarantineReason: 'DUPLICATE_PHONE',
                  updatedAt: nowIso
                };
                tx.set(e.collection, e.docId, qPatch, { updateMask: Object.keys(qPatch) });
                e.item.quarantineStatus = 'DUPLICATE_PHONE_REVIEW';
                e.item.quarantineReason = 'DUPLICATE_PHONE';
                newlyQuarantinedCount += 1;
              }
            }
          }

          // C. Write ops_lookup_index/phone__{normalizedPhone} idempotently
          const nextIdx = computePhoneIndexPayload(grp);
          const prevIdx = existingPhoneIndexMap.get(nextIdx.indexId);
          if (!isSamePhoneIndex(prevIdx, nextIdx)) {
            tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, nextIdx.indexId, {
              ...nextIdx,
              createdAt: String(prevIdx?.createdAt || nowIso),
              updatedAt: nowIso
            });
            phoneIndexesWritten += 1;
          }
        }

        if (migratedCustomers > 0 || migratedCtvs > 0 || newlyQuarantinedCount > 0 || phoneIndexesWritten > 0) {
          appendOpsAuditInTx(tx, {
            actor,
            action: 'migrate_cdk_codes',
            entityType: 'customer',
            entityId: `${targetEnv}_cdk_migration`,
            dataEnv: targetEnv,
            detail: {
              migratedCustomers,
              migratedCtvs,
              newlyQuarantinedCount,
              phoneIndexesWritten
            }
          });
        }
      }, { fetcher });
    }
  }

  const finalGroups = buildPhoneGroups();
  const duplicatePhones = [];
  const quarantinedProfiles = [];
  for (const grp of finalGroups.values()) {
    if (grp.entityKeys.size >= 2) {
      duplicatePhones.push(grp.normalizedPhone);
      for (const e of grp.entries) {
        quarantinedProfiles.push({
          collection: e.collection,
          docId: e.docId,
          customerId: e.customerId,
          ctvUid: e.ctvUid,
          profileCode: e.item.canonicalCode || e.profileCode || '',
          legacyCustomerCodes: e.legacyCustomerCodes,
          normalizedPhone: grp.normalizedPhone,
          quarantineStatus: 'DUPLICATE_PHONE_REVIEW',
          quarantineReason: 'DUPLICATE_PHONE'
        });
      }
    }
  }

  const remainingCustomers = Math.max(0, missingCustomers.length - custChunk.length);
  const remainingCtvs = Math.max(0, missingCtvs.length - ctvChunk.length);
  const idempotentNoOp = Boolean(
    !dryRun
    && migratedCustomers === 0
    && migratedCtvs === 0
    && newlyQuarantinedCount === 0
    && phoneIndexesWritten === 0
  );

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    dryRun,
    applied: !dryRun,
    idempotentNoOp,
    migratedCustomers: dryRun ? plannedCustomerMigrations.length : migratedCustomers,
    migratedCtvs: dryRun ? plannedCtvMigrations.length : migratedCtvs,
    skippedAlreadyCanonical,
    remainingCustomers,
    remainingCtvs,
    hasMore: remainingCustomers > 0 || remainingCtvs > 0,
    phoneIndexesChecked: finalGroups.size,
    phoneIndexesWritten: dryRun ? 0 : phoneIndexesWritten,
    duplicatePhones,
    quarantinedPhoneCount: duplicatePhones.length,
    quarantinedCount: quarantinedProfiles.length,
    newlyQuarantinedCount,
    quarantinedProfiles,
    migrations: {
      customers: dryRun ? plannedCustomerMigrations : appliedCustomerMigrations,
      ctvs: dryRun ? plannedCtvMigrations : appliedCtvMigrations
    }
  }, 200, corsHeaders);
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
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if (action === 'search') {
      return await handleSearch(env, auth.saToken, body, config, fetcher, corsHeaders);
    }
    if (action === 'create') {
      return await handleCreate(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'update') {
      return await handleUpdate(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'backfill_display_codes') {
      return await handleBackfillDisplayCodes(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'migrate_cdk_codes') {
      return await handleMigrateCdkCodes(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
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
