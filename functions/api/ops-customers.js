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
  cleanOpsDocId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsListCollection,
  fsDocName,
  runFirestoreTransaction,
  appendOpsAuditInTx
} from '../_lib/opsFirestore.js';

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

function normalizeCustomerType(raw) {
  return String(raw || '').trim().toUpperCase() === 'CTV' ? 'CTV' : 'RETAIL';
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
  const typeFilter = body?.customerType ? String(body.customerType).trim().toUpperCase() : '';
  const qRaw = String(body?.q || '').trim();
  const qFold = foldVi(qRaw);
  const qDigits = normalizeVnPhone(qRaw).replace(/\D/g, '');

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

    const customer = {
      customerId: d.customerId || row.id,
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
        customer.ctvUid
      ].join(' '));
      const phoneDigits = normalizeVnPhone(customer.phone).replace(/\D/g, '');
      const textHit = nameHay.includes(qFold);
      const phoneHit = Boolean(qDigits.length >= 3 && phoneDigits.includes(qDigits));
      if (!textHit && !phoneHit) continue;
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

  const nowIso = new Date().toISOString();
  const customerId = generateCustomerId();

  const customer = await runFirestoreTransaction(env, saToken, async (tx) => {
    const doc = {
      customerId,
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
    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_customer',
      entityType: 'customer',
      entityId: customerId,
      dataEnv,
      detail: { customerType, defaultGuestRepName, ctvName, hasPhone: Boolean(phone), hasEmail: Boolean(email) }
    });

    return doc;
  }, { fetcher });

  return jsonResponse({ ok: true, customer }, 201, corsHeaders);
}

async function handleUpdate(env, saToken, actor, body, config, fetcher, corsHeaders) {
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

    tx.set(OPS_COLLECTIONS.CUSTOMERS, customerId, next);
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
