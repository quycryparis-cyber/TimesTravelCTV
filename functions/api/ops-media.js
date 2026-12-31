/**
 * Times Travel CTV v6.8.1 — Private UNC Proof Media Proxy (/api/ops-media)
 * Endpoints:
 *   POST /api/ops-media  { action: 'upload_unc', orderCode, itemId, fileName, mimeType, dataBase64 }
 *   GET  /api/ops-media?orderCode=...&fileId=...
 *
 * Security invariants:
 *   - RS256 Firebase ID Token + server-side portal_admins RBAC via resolveOpsActor
 *   - Strict order-level authorization (CTV & out-of-scope Sales blocked with 403)
 *   - Hard Order Lock enforcement on upload (409 ORDER_LOCKED)
 *   - File size <= 4 MB (OPS_CONSTANTS.MAX_UNC_BYTES)
 *   - Real Magic Bytes inspection (%PDF-, PNG, JPEG, WebP); rejects HTML/SVG/spoofed files with 400 INVALID_MAGIC_BYTES
 *   - Zero public links: dual private driver (gdrive_gas_private | r2_private) proxied with
 *     Cache-Control: private, no-store and X-Content-Type-Options: nosniff
 */
import {
  b64uDecodeBytes,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  cleanOpsDocId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  appendOpsAuditInTx,
  assertNotReadOnlyPersona,
  enforceOrderNotLocked,
  fsBatchGetDocs,
  fsDocName,
  fsGetDoc,
  fsListCollection,
  loadOpsSystemConfig,
  resolveOpsActor,
  runFirestoreTransaction
} from '../_lib/opsFirestore.js';

function normalizeBranch(raw) {
  return String(raw || '').trim().toLowerCase();
}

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

export function canActorAccessOrderForMedia(actor, order) {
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

/**
 * Decode standard or URL-safe base64 (also accepts data:<mime>;base64,... prefix).
 */
export function decodeBase64Payload(rawInput) {
  let str = String(rawInput || '').trim();
  if (!str) return null;
  const dataUrlIdx = str.indexOf(';base64,');
  if (str.startsWith('data:') && dataUrlIdx > 0) {
    str = str.slice(dataUrlIdx + 8);
  }
  const compact = str.replace(/\s+/g, '');
  if (!compact || !/^[A-Za-z0-9+/_=-]+$/.test(compact)) {
    return null;
  }
  try {
    const b64u = compact.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return {
      bytes: b64uDecodeBytes(b64u),
      cleanBase64: compact.replace(/-/g, '+').replace(/_/g, '/')
    };
  } catch {
    return null;
  }
}

/**
 * Inspect actual binary Magic Bytes (never trusts extension or client mimeType).
 * Allowed formats:
 *   - PDF:  25 50 44 46 2D (%PDF-)
 *   - PNG:  89 50 4E 47
 *   - JPEG: FF D8 FF
 *   - WebP: 52 49 46 46 .... 57 45 42 50 (RIFF....WEBP)
 */
export function detectAllowedUncMagicBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return null;

  // PDF: %PDF- (25 50 44 46 2D)
  if (
    bytes.length >= 5
    && bytes[0] === 0x25
    && bytes[1] === 0x50
    && bytes[2] === 0x44
    && bytes[3] === 0x46
    && bytes[4] === 0x2D
  ) {
    return { mime: 'application/pdf', ext: 'pdf' };
  }

  // PNG: 89 50 4E 47
  if (
    bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4E
    && bytes[3] === 0x47
  ) {
    return { mime: 'image/png', ext: 'png' };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12
    && bytes[0] === 0x52
    && bytes[1] === 0x49
    && bytes[2] === 0x46
    && bytes[3] === 0x46
    && bytes[8] === 0x57
    && bytes[9] === 0x45
    && bytes[10] === 0x42
    && bytes[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }

  return null;
}

function sanitizeSafeFileName(rawName, ext) {
  const base = String(rawName || 'unc')
    .replace(/^.*[\\/]/, '')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '_')
    .slice(0, 64) || 'unc';
  return `${base}.${ext}`;
}

async function loadOrderItemsForOrder(env, saToken, order, explicitItemId, fetcher) {
  const itemIds = Array.isArray(order.itemIds)
    ? order.itemIds.map((id) => cleanOpsDocId(id, 96)).filter(Boolean)
    : [];
  const cleanItemId = cleanOpsDocId(explicitItemId, 96);
  if (cleanItemId && !itemIds.includes(cleanItemId)) {
    itemIds.push(cleanItemId);
  }

  if (itemIds.length > 0) {
    const names = itemIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
    const snapMap = await fsBatchGetDocs(env, saToken, names, null, fetcher);
    const out = [];
    for (const id of itemIds) {
      const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
      if (snap?.exists && snap.data) {
        out.push({ itemId: id, ...snap.data });
      }
    }
    return out;
  }

  // Fallback when order.itemIds is not populated: scan order items for matching orderCode
  const listed = await fsListCollection(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, { pageSize: 200 }, fetcher)
    .catch(() => ({ docs: [] }));
  return (listed.docs || [])
    .filter((d) => String(d.data?.orderCode || '').toUpperCase() === order.orderCode)
    .map((d) => ({ itemId: d.id, ...d.data }));
}

function resolveUncDriver(env, config) {
  const explicit = String(env?.OPS_UNC_DRIVER || config?.uncDriver || '').trim().toLowerCase();
  if (explicit) return explicit;
  if (env?.TT_MEDIA_R2 && typeof env.TT_MEDIA_R2.put === 'function') return 'r2_private';
  return 'gdrive_gas_private';
}

function bytesToStandardBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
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

  const roBlock = assertNotReadOnlyPersona(auth.actor, corsHeaders);
  if (roBlock) return roBlock;

  const contentType = String(request.headers.get('Content-Type') || '').toLowerCase();
  const isMultipart = contentType.includes('multipart/form-data');

  let action = '';
  let orderCode = '';
  let itemId = '';
  let rawFileName = '';
  let multipartFile = null;
  let jsonBody = null;

  if (isMultipart) {
    let form;
    try {
      form = await request.formData();
    } catch {
      return jsonResponse({ ok: false, error: 'INVALID_MULTIPART_FORM' }, 400, corsHeaders);
    }
    action = String(form.get('action') || 'upload_unc').trim();
    orderCode = cleanOpsDocId(form.get('orderCode') || '', 40).toUpperCase();
    itemId = cleanOpsDocId(form.get('itemId') || '', 96);
    multipartFile = form.get('file');
    rawFileName = String(form.get('fileName') || multipartFile?.name || 'unc');
  } else {
    try {
      jsonBody = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
    }
    action = String(jsonBody?.action || '').trim();
    orderCode = cleanOpsDocId(jsonBody?.orderCode || '', 40).toUpperCase();
    itemId = cleanOpsDocId(jsonBody?.itemId || '', 96);
    rawFileName = String(jsonBody?.fileName || 'unc');
  }

  if (action !== 'upload_unc') {
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  }

  if (!orderCode || !itemId) {
    return jsonResponse({ ok: false, error: 'MISSING_ORDER_OR_ITEM_ID' }, 400, corsHeaders);
  }

  try {
    const { saToken, actor } = auth;
    const orderDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher);
    if (!orderDoc?.data) {
      return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404, corsHeaders);
    }
    const order = { orderCode, ...orderDoc.data };
    if (!canActorAccessOrderForMedia(actor, order)) {
      return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403, corsHeaders);
    }

    enforceOrderNotLocked(order);

    const itemDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, itemId, fetcher);
    if (!itemDoc?.data) {
      return jsonResponse({ ok: false, error: 'ORDER_ITEM_NOT_FOUND' }, 404, corsHeaders);
    }
    const item = { itemId, ...itemDoc.data };
    if (item.orderCode && String(item.orderCode).toUpperCase() !== orderCode) {
      return jsonResponse({ ok: false, error: 'ITEM_ORDER_MISMATCH' }, 400, corsHeaders);
    }

    // 1. Read binary bytes (multipart zero-decode or legacy JSON base64) & enforce <= 4 MB limit
    let rawBytes = null;
    let cleanBase64 = '';
    if (isMultipart) {
      if (!multipartFile || typeof multipartFile.arrayBuffer !== 'function') {
        return jsonResponse({ ok: false, error: 'MISSING_FILE' }, 400, corsHeaders);
      }
      const buf = await multipartFile.arrayBuffer();
      rawBytes = new Uint8Array(buf || new ArrayBuffer(0));
      if (rawBytes.length === 0) {
        return jsonResponse({ ok: false, error: 'INVALID_MAGIC_BYTES' }, 400, corsHeaders);
      }
    } else {
      const decoded = decodeBase64Payload(jsonBody.dataBase64 || jsonBody.dataUrl || '');
      if (!decoded || decoded.bytes.length === 0) {
        return jsonResponse({ ok: false, error: 'INVALID_BASE64_PAYLOAD' }, 400, corsHeaders);
      }
      rawBytes = decoded.bytes;
      cleanBase64 = decoded.cleanBase64;
    }

    if (rawBytes.length > OPS_CONSTANTS.MAX_UNC_BYTES) {
      return jsonResponse({
        ok: false,
        error: 'FILE_TOO_LARGE',
        maxBytes: OPS_CONSTANTS.MAX_UNC_BYTES,
        actualBytes: rawBytes.length
      }, 413, corsHeaders);
    }

    // 2. Strict binary Magic Bytes check (rejects .html, .svg, scripts, spoofed headers)
    const detected = detectAllowedUncMagicBytes(rawBytes);
    if (!detected) {
      return jsonResponse({
        ok: false,
        error: 'INVALID_MAGIC_BYTES',
        message: 'Chỉ chấp nhận tệp UNC định dạng PDF, PNG, JPEG hoặc WebP hợp lệ.'
      }, 400, corsHeaders);
    }

    const config = await loadOpsSystemConfig(env, saToken, fetcher);
    const driver = resolveUncDriver(env, config);
    const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
    const rand = Math.random().toString(36).slice(2, 8);
    const fileId = cleanOpsDocId(`unc_${Date.now()}_${rand}`, 64);
    const safeFileName = sanitizeSafeFileName(rawFileName, detected.ext);

    let storageRef = '';

    if (driver === 'gdrive_gas_private') {
      const webhookSecret = String(env?.OPS_UNC_WEBHOOK_SECRET || '').trim();
      const gasUrl = String(env?.OPS_UNC_GAS_URL || env?.GAS_WEB_APP_URL || '').trim();
      if (!webhookSecret || !gasUrl) {
        return jsonResponse({
          ok: false,
          error: 'UNC_VAULT_NOT_CONFIGURED',
          message: 'Kho lưu chứng từ UNC riêng tư (OPS_UNC_WEBHOOK_SECRET / GAS URL) chưa được cấu hình.'
        }, 503, corsHeaders);
      }

      const b64ForGas = cleanBase64 || bytesToStandardBase64(rawBytes);
      const gasRes = await fetcher(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({
          action: 'uploadPrivateUnc',
          webhookSecret,
          dataEnv,
          orderCode,
          itemId,
          fileId,
          fileName: safeFileName,
          mimeType: detected.mime,
          dataBase64: b64ForGas,
          privateOnly: true
        })
      });
      const gasData = await gasRes.json().catch(() => null);
      const driveFileId = String(
        gasData?.driveFileId
        || gasData?.fileId
        || gasData?.result?.driveFileId
        || gasData?.result?.fileId
        || ''
      ).trim();
      if (!gasRes.ok || !gasData?.ok || !driveFileId) {
        return jsonResponse({
          ok: false,
          error: gasData?.error || 'UNC_GDRIVE_UPLOAD_FAILED',
          message: 'Không thể lưu tệp UNC vào kho Google Drive riêng tư.'
        }, 502, corsHeaders);
      }
      storageRef = driveFileId;
    } else if (driver === 'r2_private') {
      if (!env?.TT_MEDIA_R2 || typeof env.TT_MEDIA_R2.put !== 'function') {
        return jsonResponse({
          ok: false,
          error: 'UNC_VAULT_NOT_CONFIGURED',
          message: 'Kho R2 riêng tư (TT_MEDIA_R2) chưa được cấu hình.'
        }, 503, corsHeaders);
      }
      const objectKey = `ops-unc/${dataEnv}/${orderCode}/${itemId}/${fileId}.${detected.ext}`;
      await env.TT_MEDIA_R2.put(objectKey, rawBytes, {
        httpMetadata: {
          contentType: detected.mime,
          cacheControl: 'private, no-store'
        },
        customMetadata: {
          orderCode,
          itemId,
          fileId,
          uploadedBy: actor.email
        }
      });
      storageRef = objectKey;
    } else {
      return jsonResponse({ ok: false, error: 'UNC_VAULT_NOT_CONFIGURED', driver }, 503, corsHeaders);
    }

    const nowIso = new Date().toISOString();
    // Private metadata ONLY — ZERO public links stored or returned
    const fileMeta = {
      fileId,
      orderCode,
      itemId,
      fileName: safeFileName,
      mimeType: detected.mime,
      sizeBytes: rawBytes.length,
      driver,
      storageRef,
      uploadedBy: actor.email,
      uploadedByName: actor.name,
      uploadedAt: nowIso
    };

    const prevUncFiles = Array.isArray(item.uncFiles) ? item.uncFiles : [];
    const nextUncFiles = [...prevUncFiles, fileMeta];

    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.ORDER_ITEMS, itemId, {
        ...item,
        uncFiles: nextUncFiles,
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'unc_uploaded',
        entityType: 'order_item',
        entityId: itemId,
        dataEnv,
        detail: {
          orderCode,
          fileId,
          fileName: safeFileName,
          mimeType: detected.mime,
          sizeBytes: rawBytes.length,
          driver
        }
      });
    }, { fetcher });

    return jsonResponse({
      ok: true,
      orderCode,
      itemId,
      file: fileMeta,
      uncFiles: nextUncFiles
    }, 200, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const code = err?.code || err?.message || 'OPS_MEDIA_UPLOAD_ERROR';
    return jsonResponse({ ok: false, error: code, message: err?.message || code }, status, corsHeaders);
  }
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status);
  }

  const url = new URL(request.url);
  const orderCode = cleanOpsDocId(url.searchParams.get('orderCode') || '', 40).toUpperCase();
  const fileId = cleanOpsDocId(url.searchParams.get('fileId') || '', 64);
  if (!orderCode || !fileId) {
    return jsonResponse({ ok: false, error: 'MISSING_ORDER_OR_FILE_ID' }, 400);
  }

  try {
    const { saToken, actor } = auth;
    const orderDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ORDERS, orderCode, fetcher);
    if (!orderDoc?.data) {
      return jsonResponse({ ok: false, error: 'ORDER_NOT_FOUND' }, 404);
    }
    const order = { orderCode, ...orderDoc.data };
    if (!canActorAccessOrderForMedia(actor, order)) {
      return jsonResponse({ ok: false, error: 'ORDER_ACCESS_DENIED' }, 403);
    }

    const items = await loadOrderItemsForOrder(env, saToken, order, '', fetcher);
    let fileMeta = null;
    for (const it of items) {
      const files = Array.isArray(it.uncFiles) ? it.uncFiles : [];
      const hit = files.find((f) => f && f.fileId === fileId);
      if (hit) {
        fileMeta = hit;
        break;
      }
    }
    if (!fileMeta) {
      return jsonResponse({ ok: false, error: 'UNC_FILE_NOT_FOUND' }, 404);
    }

    const driver = String(fileMeta.driver || 'gdrive_gas_private').toLowerCase();
    const mimeType = sanitizeOpsText(fileMeta.mimeType || 'application/octet-stream', 64);
    const safeName = sanitizeSafeFileName(
      fileMeta.fileName || fileId,
      mimeType === 'application/pdf' ? 'pdf' : (mimeType === 'image/png' ? 'png' : (mimeType === 'image/webp' ? 'webp' : 'jpg'))
    );

    const responseHeaders = {
      'Content-Type': mimeType,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `inline; filename="${safeName}"`
    };

    if (driver === 'r2_private') {
      if (!env?.TT_MEDIA_R2 || typeof env.TT_MEDIA_R2.get !== 'function') {
        return jsonResponse({ ok: false, error: 'UNC_VAULT_NOT_CONFIGURED' }, 503);
      }
      const obj = await env.TT_MEDIA_R2.get(fileMeta.storageRef);
      if (!obj) {
        return jsonResponse({ ok: false, error: 'UNC_BLOB_MISSING' }, 404);
      }
      const bodyStream = obj.body !== undefined ? obj.body : await obj.arrayBuffer();
      return new Response(bodyStream, { status: 200, headers: responseHeaders });
    }

    if (driver === 'gdrive_gas_private') {
      const webhookSecret = String(env?.OPS_UNC_WEBHOOK_SECRET || '').trim();
      const gasUrl = String(env?.OPS_UNC_GAS_URL || env?.GAS_WEB_APP_URL || '').trim();
      if (!webhookSecret || !gasUrl) {
        return jsonResponse({ ok: false, error: 'UNC_VAULT_NOT_CONFIGURED' }, 503);
      }

      const gasRes = await fetcher(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({
          action: 'fetchPrivateUnc',
          webhookSecret,
          orderCode,
          fileId,
          driveFileId: fileMeta.storageRef
        })
      });
      if (!gasRes.ok) {
        return jsonResponse({ ok: false, error: 'UNC_GDRIVE_FETCH_FAILED' }, 502);
      }
      const ct = String(gasRes.headers.get('Content-Type') || '').toLowerCase();
      if (ct.includes('application/json') || ct.includes('text/plain')) {
        const gasData = await gasRes.json().catch(() => null);
        const b64 = gasData?.dataBase64 || gasData?.result?.dataBase64 || '';
        const decoded = decodeBase64Payload(b64);
        if (!gasData?.ok || !decoded) {
          return jsonResponse({ ok: false, error: gasData?.error || 'UNC_GDRIVE_FETCH_FAILED' }, 502);
        }
        return new Response(decoded.bytes, { status: 200, headers: responseHeaders });
      }
      const buf = await gasRes.arrayBuffer();
      return new Response(buf, { status: 200, headers: responseHeaders });
    }

    return jsonResponse({ ok: false, error: 'UNC_VAULT_NOT_CONFIGURED' }, 503);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const code = err?.code || err?.message || 'OPS_MEDIA_GET_ERROR';
    return jsonResponse({ ok: false, error: code, message: err?.message || code }, status);
  }
}
