/**
 * Times Travel CTV v6.8.2 — Invoice Requests & MST Lookup Edge API (functions/api/ops-invoices.js)
 * Actions:
 *   - list: list ops_invoice_requests scoped by dataEnv & RBAC (Sales own, Manager branch, Accountant/SuperAdmin all)
 *   - request: Sales/Admin upserts 1-1 VAT-<orderCode> for orderCode (independent of commission lock, blocks Sales edits after issued with 409 INVOICE_ALREADY_ISSUED, savedInvoiceCompanies reuse/save, syncOrderAndIndexInTx)
 *   - lookup_mst: configurable MST lookup adapter (default VietQR public API) with strict format validation, safe timeout, graceful fallback
 *   - verify_or_issue: Accountant/SuperAdmin only — transition request to verified, issued, or rejected with immutable audit log
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  buildVatDocId,
  cleanOpsDocId,
  formatCanonicalBranchCode,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsListCollection,
  fsDocName,
  runFirestoreTransaction,
  canActorViewScopedRecord,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  isPilotPersonaReadOnly,
  assertNotReadOnlyPersona
} from '../_lib/opsFirestore.js';
import { INVOICE_STATUSES } from '../_lib/opsFinanceSchema.js';

const DEFAULT_MST_LOOKUP_URL = 'https://api.vietqr.io/v2/business/{taxCode}';
const ALLOWED_VERIFY_STATUSES = new Set([
  INVOICE_STATUSES.VERIFIED,
  INVOICE_STATUSES.ISSUED,
  INVOICE_STATUSES.REJECTED
]);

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

function normalizeEmail(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  return s && s.includes('@') ? s : '';
}

function normalizeIsoDate(raw) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || '').trim());
  return m ? m[1] : '';
}

function normalizeTaxCode(raw) {
  return String(raw || '').trim().replace(/\s+/g, '');
}

function isValidTaxCode(raw) {
  const cleaned = normalizeTaxCode(raw);
  if (cleaned.length < 10 || cleaned.length > 14) return false;
  if (!/^[0-9-]+$/.test(cleaned)) return false;
  if (cleaned.startsWith('-') || cleaned.endsWith('-') || cleaned.includes('--')) return false;
  const digits = cleaned.replace(/-/g, '');
  if (digits.length < 10 || digits.length > 14) return false;
  return /^\d{10}(?:-\d{1,3}|\d{1,4})?$/.test(cleaned);
}

function isBranchScopedManager(actor) {
  return Boolean(
    actor
    && actor.isManager
    && !actor.isSuperAdmin
    && !actor.isAccountant
    && !actor.isFounderViewer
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
    const email = normalizeEmail(rec.email || rec.loginEmail || (String(doc?.id || '').includes('@') ? doc.id : ''));
    const bc = formatCanonicalBranchCode(rec.branchCode || rec.branch || rec.office || '');
    if (email && bc) map[email] = bc;
  }
  return map;
}

function canActorViewOrderOrRequest(actor, rec, opts = {}) {
  if (!actor || !rec) return false;
  if (actor.isFounderViewer) return true;
  const normalized = {
    ...rec,
    createdByEmail: rec.createdByEmail || rec.requestedBy || rec.createdBy || ''
  };
  return canActorViewScopedRecord(actor, normalized, opts);
}

function canActorVerifyOrIssueInvoice(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  return Boolean(actor?.isSuperAdmin || actor?.isAccountant);
}

async function listCollectionBounded(env, saToken, collection, fetcher, maxPages = 5, pageSize = 500) {
  const all = [];
  let pageToken = '';
  for (let i = 0; i < maxPages; i++) {
    const page = await fsListCollection(env, saToken, collection, { pageSize, pageToken }, fetcher);
    const docs = Array.isArray(page?.docs) ? page.docs : [];
    all.push(...docs);
    pageToken = String(page?.nextPageToken || '').trim();
    if (!pageToken) break;
  }
  return all;
}

/* ==================== ACTION HANDLERS ==================== */

async function handleList(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const statusFilter = body?.status && String(body.status).toUpperCase() !== 'ALL'
    ? String(body.status).trim().toLowerCase()
    : '';
  const orderCodeFilter = body?.orderCode ? cleanOpsDocId(body.orderCode, 40).toUpperCase() : '';
  const taxCodeFilter = normalizeTaxCode(body?.taxCode || '');
  const qFold = foldVi(body?.q || '');
  const limit = Math.min(300, Math.max(1, Math.floor(Number(body?.limit) || 100)));

  const rows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher);
  const needsBranchLookup = isBranchScopedManager(actor)
    && rows.some((r) => !formatCanonicalBranchCode(r?.data?.branchCode || r?.data?.branch || ''));
  const staffBranchByEmail = needsBranchLookup
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  const summary = {
    requested: 0,
    verified: 0,
    issued: 0,
    rejected: 0
  };
  const matched = [];

  for (const row of rows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const reqObj = {
      ...d,
      requestId: d.requestId || row.id,
      dataEnv: recEnv,
      status: String(d.status || INVOICE_STATUSES.REQUESTED).toLowerCase()
    };
    if (reqObj.status === 'voided' && body?.includeVoided !== true) continue;
    if (!canActorViewOrderOrRequest(actor, reqObj, { staffBranchByEmail })) continue;

    if (reqObj.status in summary) {
      summary[reqObj.status] += 1;
    }

    if (statusFilter && reqObj.status !== statusFilter) continue;
    if (orderCodeFilter && String(reqObj.orderCode || '').toUpperCase() !== orderCodeFilter) continue;
    if (taxCodeFilter && normalizeTaxCode(reqObj.taxCode) !== taxCodeFilter) continue;
    if (qFold) {
      const hay = foldVi([
        reqObj.requestId,
        reqObj.orderCode,
        reqObj.taxCode,
        reqObj.companyName,
        reqObj.buyerEmail,
        reqObj.invoiceNumber,
        reqObj.guestRepName,
        reqObj.salesName
      ].join(' '));
      if (!hay.includes(qFold)) continue;
    }
    matched.push(reqObj);
  }

  matched.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));

  const pendingVatCount = summary.requested + summary.verified;

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    canVerifyOrIssue: canActorVerifyOrIssueInvoice(actor),
    requests: matched.slice(0, limit),
    total: matched.length,
    pendingVatCount,
    summary: {
      ...summary,
      pendingVatCount
    }
  }, 200, corsHeaders);
}

async function handleInvoiceSummary(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher);
  const needsBranchLookup = isBranchScopedManager(actor)
    && rows.some((r) => !formatCanonicalBranchCode(r?.data?.branchCode || r?.data?.branch || ''));
  const staffBranchByEmail = needsBranchLookup
    ? await loadStaffBranchByEmail(env, saToken, fetcher)
    : null;
  const summary = {
    requested: 0,
    verified: 0,
    issued: 0,
    rejected: 0
  };
  for (const row of rows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const st = String(d.status || INVOICE_STATUSES.REQUESTED).toLowerCase();
    if (st === 'voided') continue;
    if (!canActorViewOrderOrRequest(actor, d, { staffBranchByEmail })) continue;
    if (st in summary) summary[st] += 1;
  }
  const pendingVatCount = summary.requested + summary.verified;
  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    canVerifyOrIssue: canActorVerifyOrIssueInvoice(actor),
    pendingVatCount,
    summary: {
      ...summary,
      pendingVatCount
    }
  }, 200, corsHeaders);
}

async function handleRequestInvoice(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return jsonResponse(
      { ok: false, error: 'ORDER_CODE_REQUIRED', message: 'Vui long cung cap ma don hang.' },
      400,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const explicitCustomerId = cleanOpsDocId(body?.customerId || '', 96);

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const requestId = buildVatDocId(orderCode);
    const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const vatDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const initialReads = [orderDocName, vatDocName];
    if (explicitCustomerId) {
      initialReads.push(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, explicitCustomerId));
    }
    const snapMap = await tx.batchGet(initialReads);
    const orderSnap = snapMap.get(orderDocName);
    if (!orderSnap?.exists || !orderSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }

    const order = { ...orderSnap.data, orderCode };
    const reqStaffBranchByEmail = isBranchScopedManager(actor)
      && !formatCanonicalBranchCode(order.branchCode || order.branch || '')
      ? await loadStaffBranchByEmail(env, saToken, fetcher)
      : null;
    if (!canActorViewOrderOrRequest(actor, order, { staffBranchByEmail: reqStaffBranchByEmail })) {
      throw Object.assign(new Error('ORDER_FORBIDDEN'), { status: 403, code: 'ORDER_FORBIDDEN' });
    }
    // VAT request is independent of commission lock (order.isLocked); block ONLY cancelled or deleted orders
    if (order.isDeleted === true || order.status === 'deleted' || order.status === 'cancelled') {
      throw Object.assign(
        new Error('Không thể yêu cầu hóa đơn VAT cho đơn hàng đã hủy hoặc đã xóa.'),
        { status: 409, code: 'ORDER_NOT_ELIGIBLE_FOR_INVOICE' }
      );
    }

    const existingVatSnap = snapMap.get(vatDocName);
    const existingVat = existingVatSnap?.exists && existingVatSnap.data ? existingVatSnap.data : null;
    const existingStatus = String(existingVat?.status || '').toLowerCase();
    if (existingStatus === INVOICE_STATUSES.ISSUED && !canActorVerifyOrIssueInvoice(actor)) {
      throw Object.assign(
        new Error('Hóa đơn VAT cho đơn hàng này đã được Kế toán phát hành, không thể chỉnh sửa.'),
        { status: 409, code: 'INVOICE_ALREADY_ISSUED' }
      );
    }

    const customerId = explicitCustomerId || cleanOpsDocId(order.customerId || '', 96);
    let customerSnap = customerId ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, customerId)) : null;
    if (customerId && !customerSnap) {
      const custDocName = fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, customerId);
      const custMap = await tx.batchGet([custDocName]);
      customerSnap = custMap.get(custDocName) || null;
    }

    const customerData = customerSnap?.exists && customerSnap.data ? customerSnap.data : null;
    const savedList = Array.isArray(customerData?.savedInvoiceCompanies) ? customerData.savedInvoiceCompanies : [];

    // Resolve saved company selection if requested
    let selectedSaved = null;
    if (body?.savedCompanyIndex !== undefined && body.savedCompanyIndex !== null && body.savedCompanyIndex !== '') {
      const idx = Number(body.savedCompanyIndex);
      if (Number.isInteger(idx) && idx >= 0 && idx < savedList.length) {
        selectedSaved = savedList[idx];
      }
    }
    if (!selectedSaved && (body?.savedCompanyId || body?.savedCompanyTaxCode)) {
      const targetId = String(body.savedCompanyId || '').trim();
      const targetTax = normalizeTaxCode(body.savedCompanyTaxCode || '');
      selectedSaved = savedList.find((c) => (
        (targetId && String(c?.id || c?.companyId || '').trim() === targetId)
        || (targetTax && normalizeTaxCode(c?.taxCode || '') === targetTax)
      )) || null;
    }

    const taxCode = normalizeTaxCode(body?.taxCode ?? selectedSaved?.taxCode ?? '');
    const companyName = sanitizeOpsText(body?.companyName ?? selectedSaved?.companyName ?? '', 200);
    const companyAddress = sanitizeOpsText(body?.companyAddress ?? selectedSaved?.companyAddress ?? '', 320);
    const rawBuyerEmail = sanitizeOpsText(body?.buyerEmail ?? selectedSaved?.buyerEmail ?? '', 200).toLowerCase();
    const note = sanitizeOpsText(body?.note || '', 600);

    if (!taxCode || !companyName) {
      throw Object.assign(
        new Error('Vui long nhap Ma so thue va Ten cong ty xuat hoa don.'),
        { status: 400, code: 'INVOICE_COMPANY_REQUIRED' }
      );
    }
    if (!isValidTaxCode(taxCode)) {
      throw Object.assign(
        new Error('Ma so thue khong dung dinh dang (10-14 ky tu so hoac dau gach ngang).'),
        { status: 400, code: 'INVALID_TAX_CODE' }
      );
    }
    if (rawBuyerEmail && !rawBuyerEmail.includes('@')) {
      throw Object.assign(
        new Error('Email nhan hoa don khong hop le.'),
        { status: 400, code: 'INVALID_BUYER_EMAIL' }
      );
    }
    const buyerEmail = normalizeEmail(rawBuyerEmail);

    const dataEnv = order.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot');
    const isUpdate = Boolean(existingVat);
    const preserveIssued = existingStatus === INVOICE_STATUSES.ISSUED && canActorVerifyOrIssueInvoice(actor);

    const requestDoc = {
      ...(existingVat || {}),
      requestId,
      dataEnv,
      orderCode,
      customerId: customerId || existingVat?.customerId || '',
      salesEmail: String(order.salesEmail || actor.email || '').toLowerCase(),
      salesName: sanitizeOpsText(order.salesName || actor.name || '', 80),
      branch: sanitizeOpsText(order.branch || actor.branch || '', 40),
      branchCode: formatCanonicalBranchCode(order.branchCode || order.branch || actor.branchCode || actor.branch || ''),
      guestRepName: sanitizeOpsText(order.guestRepName || '', 120),
      totalReceivable: Math.max(0, Math.round(Number(order.totalReceivable) || 0)),
      taxCode,
      companyName,
      companyAddress,
      buyerEmail,
      note,
      status: preserveIssued ? INVOICE_STATUSES.ISSUED : INVOICE_STATUSES.REQUESTED,
      invoiceNumber: preserveIssued ? String(existingVat?.invoiceNumber || '') : '',
      issuedDate: preserveIssued ? String(existingVat?.issuedDate || '') : '',
      vatRateApplied: preserveIssued ? (existingVat?.vatRateApplied ?? null) : null,
      requestedBy: existingVat?.requestedBy || actor.email,
      requestedByName: existingVat?.requestedByName || actor.name,
      requestedAt: existingVat?.requestedAt || nowIso,
      createdAt: existingVat?.createdAt || nowIso,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, requestDoc);

    // Persist new company profile into ops_customers.savedInvoiceCompanies if customer exists and MST not yet saved
    let savedCompanyAdded = false;
    if (customerId && customerData) {
      const existsInSaved = savedList.some((c) => normalizeTaxCode(c?.taxCode || '') === taxCode);
      if (!existsInSaved) {
        const nextSaved = [
          ...savedList,
          {
            taxCode,
            companyName,
            companyAddress,
            buyerEmail,
            savedAt: nowIso,
            savedBy: actor.email
          }
        ].slice(-20);
        tx.set(OPS_COLLECTIONS.CUSTOMERS, customerId, {
          ...customerData,
          savedInvoiceCompanies: nextSaved,
          updatedBy: actor.email,
          updatedAt: nowIso
        });
        savedCompanyAdded = true;
      }
    }

    const nextOrder = {
      ...order,
      needsInvoice: true,
      invoiceRequestId: requestId,
      invoiceStatus: requestDoc.status,
      invoiceTaxCode: taxCode,
      invoiceCompanyName: companyName,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);

    appendOpsAuditInTx(tx, {
      actor,
      action: isUpdate ? 'update_invoice_request' : 'request_invoice',
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv,
      detail: {
        orderCode,
        customerId,
        taxCode,
        companyName,
        isUpdate,
        savedCompanyAdded
      }
    });

    return { request: requestDoc, order: syncedOrder, savedCompanyAdded, isUpdate };
  }, { fetcher });

  return jsonResponse({
    ok: true,
    request: txResult.request,
    order: txResult.order,
    savedCompanyAdded: txResult.savedCompanyAdded,
    isUpdate: txResult.isUpdate
  }, txResult.isUpdate ? 200 : 201, corsHeaders);
}

const DEFAULT_ALLOWED_MST_HOSTS = ['api.vietqr.io'];

function getAllowedMstHosts(env) {
  const hosts = new Set(DEFAULT_ALLOWED_MST_HOSTS);
  const extra = String(env?.OPS_MST_ALLOWED_HOSTS || '').trim();
  if (extra) {
    for (const part of extra.split(',')) {
      const h = part.trim().toLowerCase();
      if (h && /^[a-z0-9.-]+$/.test(h) && !/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
        hosts.add(h);
      }
    }
  }
  return hosts;
}

export function buildMstLookupUrl(templateUrl, taxCode, env = null) {
  const raw = String(templateUrl || '').trim();
  if (!raw) return '';
  if (raw.toLowerCase() === 'disabled' || raw.toLowerCase() === 'off') return '';
  const encoded = encodeURIComponent(taxCode);
  const candidate = raw.includes('{taxCode}')
    ? raw.replace(/\{taxCode\}/g, encoded)
    : (raw.includes('{mst}') ? raw.replace(/\{mst\}/g, encoded) : `${raw.replace(/\/+$/, '')}/${encoded}`);
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    if (parsed.port && parsed.port !== '443') return '';
    const host = parsed.hostname.toLowerCase();
    // Block IP literals & non-allowlisted hosts to prevent SSRF
    if (/^\[.*\]$/.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host === 'localhost') return '';
    const allowedHosts = getAllowedMstHosts(env);
    if (!allowedHosts.has(host)) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

async function handleLookupMst(env, body, config, fetcher, corsHeaders) {
  const taxCode = normalizeTaxCode(body?.taxCode ?? body?.mst ?? '');
  if (!isValidTaxCode(taxCode)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_TAX_CODE',
        message: 'Ma so thue phai gom 10-14 chu so (co the co dau gach ngang).'
      },
      400,
      corsHeaders
    );
  }

  const templateUrl = String(
    env?.OPS_MST_LOOKUP_URL
    || config?.financeLiveConfig?.mstLookupUrl
    || DEFAULT_MST_LOOKUP_URL
  ).trim();

  const targetUrl = buildMstLookupUrl(templateUrl, taxCode, env);
  if (!targetUrl) {
    return jsonResponse({
      ok: true,
      taxCode,
      found: false,
      manualRequired: true,
      reason: 'LOOKUP_DISABLED'
    }, 200, corsHeaders);
  }

  const timeoutMs = Math.min(8000, Math.max(500, Number(env?.OPS_MST_TIMEOUT_MS) || 5000));
  const hasAbort = typeof AbortController === 'function';
  const controller = hasAbort ? new AbortController() : null;
  let timer = null;

  try {
    if (controller) {
      timer = setTimeout(() => {
        try { controller.abort(); } catch {}
      }, timeoutMs);
    }

    const fetchOpts = {
      method: 'GET',
      headers: { Accept: 'application/json' }
    };
    if (controller) fetchOpts.signal = controller.signal;

    const res = await fetcher(targetUrl, fetchOpts);
    if (!res || !res.ok) {
      return jsonResponse({
        ok: true,
        taxCode,
        found: false,
        manualRequired: true,
        reason: 'LOOKUP_UPSTREAM_ERROR'
      }, 200, corsHeaders);
    }

    const payload = await res.json().catch(() => null);
    if (!payload || typeof payload !== 'object') {
      return jsonResponse({
        ok: true,
        taxCode,
        found: false,
        manualRequired: true,
        reason: 'LOOKUP_INVALID_PAYLOAD'
      }, 200, corsHeaders);
    }

    const dataObj = (payload.data && typeof payload.data === 'object') ? payload.data : payload;
    const companyName = sanitizeOpsText(
      dataObj.name || dataObj.companyName || dataObj.ten || '',
      200
    );
    const companyAddress = sanitizeOpsText(
      dataObj.address || dataObj.companyAddress || dataObj.diaChi || '',
      320
    );
    const shortName = sanitizeOpsText(
      dataObj.shortName || dataObj.internationalName || '',
      160
    );

    if (!companyName) {
      return jsonResponse({
        ok: true,
        taxCode,
        found: false,
        manualRequired: true,
        reason: 'NOT_FOUND'
      }, 200, corsHeaders);
    }

    return jsonResponse({
      ok: true,
      taxCode,
      found: true,
      manualRequired: false,
      company: {
        taxCode: normalizeTaxCode(dataObj.id || dataObj.taxCode || taxCode) || taxCode,
        companyName,
        companyAddress,
        shortName
      }
    }, 200, corsHeaders);
  } catch {
    return jsonResponse({
      ok: true,
      taxCode,
      found: false,
      manualRequired: true,
      reason: 'LOOKUP_UNAVAILABLE'
    }, 200, corsHeaders);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function handleVerifyOrIssue(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return roBlock;
  if (!canActorVerifyOrIssueInvoice(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVOICE_PERMISSION_DENIED',
        message: 'Chi Ke toan hoac SuperAdmin moi co quyen xac minh / phat hanh / tu choi hoa don.'
      },
      403,
      corsHeaders
    );
  }

  const orderCodeFallback = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const requestId = cleanOpsDocId(body?.requestId || body?.reqId || (orderCodeFallback ? buildVatDocId(orderCodeFallback) : ''), 96);
  if (!requestId) {
    return jsonResponse({ ok: false, error: 'INVOICE_REQUEST_ID_REQUIRED' }, 400, corsHeaders);
  }

  const nextStatus = String(body?.status || body?.nextStatus || '').trim().toLowerCase();
  if (!ALLOWED_VERIFY_STATUSES.has(nextStatus)) {
    return jsonResponse(
      {
        ok: false,
        error: 'INVALID_INVOICE_STATUS',
        message: 'Trang thai hoa don chi chap nhan: verified, issued, rejected.'
      },
      400,
      corsHeaders
    );
  }

  const invoiceNumber = sanitizeOpsText(body?.invoiceNumber || '', 80);
  const rawIssuedDate = String(body?.issuedDate || '').trim();
  const note = sanitizeOpsText(body?.note ?? body?.reason ?? '', 600);

  if (nextStatus === INVOICE_STATUSES.ISSUED && !invoiceNumber) {
    return jsonResponse(
      { ok: false, error: 'INVOICE_NUMBER_REQUIRED', message: 'Bat buoc nhap so hoa don khi phat hanh.' },
      400,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();
  const issuedDate = nextStatus === INVOICE_STATUSES.ISSUED
    ? (normalizeIsoDate(rawIssuedDate) || nowIso.slice(0, 10))
    : '';

  let vatRateApplied = null;
  if (body?.vatRateApplied !== undefined && body.vatRateApplied !== null && body.vatRateApplied !== '') {
    const parsedVat = Number(body.vatRateApplied);
    if (!Number.isFinite(parsedVat) || parsedVat < 0 || parsedVat > 100) {
      return jsonResponse({ ok: false, error: 'INVALID_VAT_RATE' }, 400, corsHeaders);
    }
    vatRateApplied = parsedVat;
  } else if (nextStatus === INVOICE_STATUSES.ISSUED && Number.isFinite(Number(config?.financeLiveConfig?.vatRate))) {
    const rawVatRate = Number(config.financeLiveConfig.vatRate);
    vatRateApplied = (rawVatRate > 0 && rawVatRate <= 1) ? Math.round(rawVatRate * 10000) / 100 : rawVatRate;
  }

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const reqDocName = fsDocName(env, OPS_COLLECTIONS.INVOICE_REQUESTS, requestId);
    const snapMap = await tx.batchGet([reqDocName]);
    const reqSnap = snapMap.get(reqDocName);
    if (!reqSnap?.exists || !reqSnap.data) {
      throw Object.assign(new Error('INVOICE_REQUEST_NOT_FOUND'), { status: 404, code: 'INVOICE_REQUEST_NOT_FOUND' });
    }

    const cur = reqSnap.data;
    const nextReq = {
      ...cur,
      requestId,
      status: nextStatus,
      note: note || cur.note || '',
      updatedBy: actor.email,
      updatedByName: actor.name,
      updatedAt: nowIso
    };

    if (nextStatus === INVOICE_STATUSES.VERIFIED) {
      nextReq.verifiedBy = actor.email;
      nextReq.verifiedByName = actor.name;
      nextReq.verifiedAt = nowIso;
    } else if (nextStatus === INVOICE_STATUSES.ISSUED) {
      nextReq.invoiceNumber = invoiceNumber;
      nextReq.issuedDate = issuedDate;
      nextReq.vatRateApplied = vatRateApplied;
      nextReq.issuedBy = actor.email;
      nextReq.issuedByName = actor.name;
      nextReq.issuedAt = nowIso;
    } else if (nextStatus === INVOICE_STATUSES.REJECTED) {
      nextReq.rejectedBy = actor.email;
      nextReq.rejectedByName = actor.name;
      nextReq.rejectedAt = nowIso;
    }

    tx.set(OPS_COLLECTIONS.INVOICE_REQUESTS, requestId, nextReq);

    const orderCode = cleanOpsDocId(cur.orderCode || '', 40).toUpperCase();
    if (orderCode) {
      const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
      const orderMap = await tx.batchGet([orderDocName]);
      const orderSnap = orderMap.get(orderDocName);
      if (orderSnap?.exists && orderSnap.data) {
        const nextOrder = {
          ...orderSnap.data,
          orderCode,
          invoiceRequestId: requestId,
          invoiceStatus: nextStatus,
          invoiceNumber: nextStatus === INVOICE_STATUSES.ISSUED ? invoiceNumber : (orderSnap.data.invoiceNumber || ''),
          invoiceIssuedDate: nextStatus === INVOICE_STATUSES.ISSUED ? issuedDate : (orderSnap.data.invoiceIssuedDate || ''),
          updatedAt: nowIso
        };
        await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });
      }
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: `invoice_${nextStatus}`,
      entityType: 'invoice_request',
      entityId: requestId,
      dataEnv: cur.dataEnv === 'live' ? 'live' : (config.activeDataEnv === 'live' ? 'live' : 'pilot'),
      detail: {
        orderCode,
        previousStatus: cur.status || '',
        status: nextStatus,
        invoiceNumber: nextReq.invoiceNumber || '',
        issuedDate: nextReq.issuedDate || '',
        vatRateApplied: nextReq.vatRateApplied,
        note: nextReq.note || ''
      }
    });

    return nextReq;
  }, { fetcher });

  return jsonResponse({ ok: true, request: updated }, 200, corsHeaders);
}

/* ==================== ENTRYPOINT ==================== */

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
    if (action === 'list') {
      return await handleList(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'request') {
      return await handleRequestInvoice(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'lookup_mst') {
      return await handleLookupMst(env, body, config, fetcher, corsHeaders);
    }
    if (action === 'verify_or_issue') {
      return await handleVerifyOrIssue(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'finance_hub_summary' || action === 'summary') {
      return await handleInvoiceSummary(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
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
