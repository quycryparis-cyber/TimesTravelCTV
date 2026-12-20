/**
 * Times Travel CTV v6.8.5 — Zero-Trust 4-Layer Sheet Bridge API (functions/api/ops-sheet-bridge.js)
 * Receives signed batches from Google Apps Script (OpsEdgeSheetBridge.gs) with ZERO Service Account keys on Sheets:
 *   1. Fail-Closed 503 MISSING_BRIDGE_HMAC_SECRET when env.TT_BRIDGE_HMAC_SECRET is missing
 *   2. Exact rawBody byteLength <= 512_000 (defeats Transfer-Encoding: chunked bypass -> 413)
 *   3. X-TT-Timestamp <= 300s skew (401 TIMESTAMP_EXPIRED)
 *   4. X-TT-Signature HMAC-SHA256 over `ts\nnonce\ndomain\nworkbookId\nsha256Hex(rawBody)` via timingSafeEqualStr (401)
 *   5. FORBIDDEN_PRICE_SHEET_ID & FORBIDDEN_PRICE_SHEET_SHA256 wall (403 FORBIDDEN_PRICE_SHEET_BLOCKED)
 *   6. X-TT-Nonce anti-replay via TT_SEC_KV or ops_idempotency/bridge_nonce_* (409 NONCE_REPLAY)
 *   7. Workbook-Domain Allowlist (env.OPS_BRIDGE_WORKBOOK_ALLOWLIST / ops_system_config/default -> 403)
 *   8. Required column header signature validation (400)
 *   9. Zero-Wipe > 50% drop guard against ops_system_config/bridge_cursor_<domain> (409 ABORT_SUSPECTED_WIPE)
 *  10. Chunked Firestore writes <= 180 writes/tx for 5 domains:
 *      supplier_emails | supplier_funds | kpi_targets | reconcile_import | staff_roster_staging
 */
import {
  FORBIDDEN_PRICE_SHEET_ID,
  hmacSha256HexEdge,
  isAllowedOrigin,
  isForbiddenTargetSheetId,
  jsonResponse,
  sha256HexEdge,
  timingSafeEqualStr
} from '../_lib/edgeAuth.js';
import {
  COMMIT_2027_SHEET_ID,
  FORBIDDEN_PRICE_SHEET_SHA256,
  OPS_COLLECTIONS,
  cleanOpsDocId,
  formatCanonicalBranchCode,
  isValidSupplierCodeV684,
  normalizeCommit2027Category,
  normalizeCommit2027Unit,
  parseNullableCommitNumber,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  buildCanonicalTxFingerprints,
  computeFundLedgerDelta,
  mergeKpiRowsPreservingValid,
  normalizeKpiTargetRow
} from '../_lib/opsFinanceSchema.js';
import {
  appendOpsAuditInTx,
  fsBatchGetDocs,
  fsDocName,
  fsDrainCollection,
  fsGetDoc,
  getSaToken,
  loadOpsSystemConfig,
  runFirestoreTransaction
} from '../_lib/opsFirestore.js';
import {
  normalizeFundGroupFilter,
  normalizeSupplierCcList,
  parseIntegratedEmailRows
} from './ops-suppliers.js';

export const MAX_BRIDGE_BODY_BYTES = 512_000;
export const BRIDGE_TIMESTAMP_MAX_SKEW_SEC = 300;
export const BRIDGE_CHUNK_SIZE = 180;
export const BRIDGE_DOMAINS = Object.freeze([
  'supplier_emails',
  'supplier_funds',
  'kpi_targets',
  'reconcile_import',
  'staff_roster_staging'
]);

const BRIDGE_DOMAIN_SET = new Set(BRIDGE_DOMAINS);
const AMBIGUOUS_QUEUE_DOC_ID = 'ambiguous_sync_queue';
const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NONCE_RE = /^[a-zA-Z0-9._:-]{8,128}$/;

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-TT-Signature, X-TT-Timestamp, X-TT-Nonce, X-TT-Domain, X-TT-Workbook-Id',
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
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function normalizeEmail(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  return s && STRICT_EMAIL_RE.test(s) ? s : '';
}

function isVerifiedStatusText(rawStatus) {
  const f = foldVi(rawStatus || '');
  return f === 'da xac minh' || f === 'verified';
}

export function buildBridgeCanonicalString({ timestamp, nonce, domain, workbookId, bodySha256 }) {
  return [
    String(timestamp || '').trim(),
    String(nonce || '').trim(),
    String(domain || '').trim().toLowerCase(),
    String(workbookId || '').trim(),
    String(bodySha256 || '').trim().toLowerCase()
  ].join('\n');
}

export async function verifyBridgeSignature({ timestamp, nonce, domain, workbookId, rawBody, signature, secret }) {
  const bodySha256 = await sha256HexEdge(rawBody);
  const canonical = buildBridgeCanonicalString({ timestamp, nonce, domain, workbookId, bodySha256 });
  const expected = await hmacSha256HexEdge(canonical, secret);
  const provided = String(signature || '').trim().toLowerCase();
  return {
    ok: Boolean(provided && timingSafeEqualStr(provided, expected)),
    bodySha256,
    expected
  };
}

export function parseWorkbookAllowlist(envVal, configObj = null) {
  const map = new Map();
  const addEntry = (domainKey, wbId) => {
    const dom = String(domainKey || '').trim().toLowerCase();
    const id = String(wbId || '').trim();
    if (!dom || !id || !BRIDGE_DOMAIN_SET.has(dom)) return;
    if (!map.has(dom)) map.set(dom, new Set());
    map.get(dom).add(id);
  };

  const ingestObject = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) {
      if (Array.isArray(v)) {
        for (const item of v) addEntry(k, item);
      } else if (typeof v === 'string') {
        for (const item of v.split(/[;,]/)) addEntry(k, item);
      }
    }
  };

  if (envVal && typeof envVal === 'object') {
    ingestObject(envVal);
  } else if (typeof envVal === 'string' && envVal.trim()) {
    const trimmed = envVal.trim();
    if (trimmed.startsWith('{')) {
      try {
        ingestObject(JSON.parse(trimmed));
      } catch {
        // Ignore malformed JSON string -> fails closed
      }
    } else {
      for (const pair of trimmed.split(/[;,]/)) {
        const idx = pair.indexOf(':');
        if (idx > 0) {
          addEntry(pair.slice(0, idx), pair.slice(idx + 1));
        }
      }
    }
  }

  if (configObj && typeof configObj === 'object') {
    ingestObject(configObj.bridgeWorkbookAllowlist);
    ingestObject(configObj.workbookAllowlist);
  }

  return map;
}

const DOMAIN_HEADER_SIGNATURES = Object.freeze({
  supplier_emails: [
    ['ma ncc', 'suppliercode', 'ma co so', 'code'],
    ['email', 'bookingemail', 'email chinh', 'to'],
    ['facilityid', 'id co so', 'id co so cong ctv', 'hotelid']
  ],
  supplier_funds: [
    ['ma ncc', 'suppliercode', 'facilityid', 'id co so', 'ma sp', 'productcode'],
    ['nhom quy', 'fundgroup', 'fundgroups', 'quy om', 'commit', 'don vi']
  ],
  kpi_targets: [
    ['ma nv', 'ma nhan vien', 'staffid', 'nhan vien', 'email'],
    ['thang', 'ym', 'month', 'ky']
  ],
  reconcile_import: [
    ['ngay', 'txdate', 'date'],
    ['so tien', 'amount', 'thu', 'chi']
  ],
  staff_roster_staging: [
    ['email', 'ho ten', 'fullname', 'ma nv', 'staffid']
  ]
});

export function validateBridgeHeaders(domain, headers) {
  if (headers === undefined || headers === null) return { ok: true, missingGroups: [] };
  if (!Array.isArray(headers) || headers.length === 0) {
    return { ok: false, missingGroups: ['EMPTY_HEADERS'] };
  }
  const requiredGroups = DOMAIN_HEADER_SIGNATURES[domain] || [];
  const foldedHeaders = headers.map((h) => foldVi(h));
  const missingGroups = [];
  for (const synonyms of requiredGroups) {
    const matched = synonyms.some((syn) => foldedHeaders.some((fh) => fh.includes(syn)));
    if (!matched) missingGroups.push(synonyms[0]);
  }
  return { ok: missingGroups.length === 0, missingGroups };
}

async function isForbiddenWorkbookInput(val) {
  const raw = String(val || '').trim();
  if (!raw) return false;
  if (timingSafeEqualStr(raw, FORBIDDEN_PRICE_SHEET_ID)) return true;
  if (timingSafeEqualStr(raw.toLowerCase(), FORBIDDEN_PRICE_SHEET_SHA256)) return true;
  if (await isForbiddenTargetSheetId(raw)) return true;
  const h = await sha256HexEdge(raw);
  return timingSafeEqualStr(h, FORBIDDEN_PRICE_SHEET_SHA256);
}

async function assertNoForbiddenSheetInBridge(workbookId, body) {
  const candidates = [
    workbookId,
    body?.workbookId,
    body?.sheetId,
    body?.sourceSheetId,
    body?.targetSheetId,
    body?.spreadsheetId,
    body?.spreadsheetUrl,
    body?.meta?.workbookId,
    body?.meta?.sourceSheetId,
    body?.meta?.spreadsheetId,
    body?.meta?.spreadsheetUrl
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (await isForbiddenWorkbookInput(candidate)) {
      return true;
    }
  }
  return false;
}

async function claimBridgeNonce({ env, saToken, nonce, domain, workbookId, nowSec, fetcher }) {
  const cleanNonce = cleanOpsDocId(nonce, 128);
  const kvKey = `bridge_nonce:${cleanNonce}`;
  if (env?.TT_SEC_KV && typeof env.TT_SEC_KV.get === 'function' && typeof env.TT_SEC_KV.put === 'function') {
    const existing = await env.TT_SEC_KV.get(kvKey);
    if (existing !== null && existing !== undefined && existing !== '') {
      return { ok: false, error: 'NONCE_REPLAY' };
    }
    await env.TT_SEC_KV.put(kvKey, JSON.stringify({ domain, workbookId, ts: nowSec }), { expirationTtl: 600 });
    return { ok: true, store: 'kv' };
  }

  const docId = cleanOpsDocId(`bridge_nonce_${cleanNonce}`, 128);
  const nowIso = new Date().toISOString();
  try {
    const claimed = await runFirestoreTransaction(env, saToken, async (tx) => {
      const docName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, docId);
      const snapMap = await tx.batchGet([docName]);
      if (snapMap.get(docName)?.exists) {
        return false;
      }
      tx.set(OPS_COLLECTIONS.IDEMPOTENCY, docId, {
        nonce: cleanNonce,
        domain,
        workbookId,
        createdAt: nowIso,
        expiresAtSec: nowSec + 600
      });
      return true;
    }, { fetcher });
    if (!claimed) return { ok: false, error: 'NONCE_REPLAY' };
    return { ok: true, store: 'firestore' };
  } catch (err) {
    if (err?.status === 409) return { ok: false, error: 'NONCE_REPLAY' };
    throw err;
  }
}

async function checkZeroWipeGuard({ env, saToken, domain, incomingValidCount, forceAllowShrink, fetcher }) {
  const cursorId = `bridge_cursor_${domain}`;
  const cursorDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, cursorId, fetcher).catch(() => null);
  const previousRowCount = Math.max(
    0,
    Math.floor(Number(cursorDoc?.data?.previousRowCount ?? cursorDoc?.data?.lastValidRowCount ?? 0) || 0)
  );
  if (previousRowCount > 0 && incomingValidCount < previousRowCount * 0.5 && !forceAllowShrink) {
    const dropPct = Math.round(((previousRowCount - incomingValidCount) / previousRowCount) * 1000) / 10;
    return {
      blocked: true,
      cursorId,
      previousRowCount,
      incomingValidCount,
      dropPct
    };
  }
  return {
    blocked: false,
    cursorId,
    previousRowCount,
    incomingValidCount,
    dropPct: previousRowCount > 0
      ? Math.max(0, Math.round(((previousRowCount - incomingValidCount) / previousRowCount) * 1000) / 10)
      : 0
  };
}

function makeBridgeActor(domain, workbookId) {
  return {
    email: `bridge-gas+${domain}@timestravel.vn`,
    name: `Sheet Bridge (${workbookId.slice(0, 12)})`,
    staffRole: 'system_bridge'
  };
}

async function saveBridgeCursorAndAudit({ env, saToken, cursorId, domain, workbookId, validCount, nonce, detail, dataEnv, fetcher }) {
  const nowIso = new Date().toISOString();
  const bridgeActor = makeBridgeActor(domain, workbookId);
  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, cursorId, {
      cursorId,
      domain,
      workbookId,
      previousRowCount: validCount,
      lastValidRowCount: validCount,
      lastNonce: nonce,
      lastSyncAt: nowIso,
      updatedAt: nowIso
    });
    appendOpsAuditInTx(tx, {
      actor: bridgeActor,
      action: `sheet_bridge_${domain}`,
      entityType: 'sheet_bridge',
      entityId: cursorId,
      dataEnv: dataEnv || 'shared',
      detail: { workbookId, validCount, ...detail }
    });
  }, { fetcher });
}

/* ==================== DOMAIN PROCESSORS (ALL <= 180 WRITES / TX) ==================== */

async function processSupplierEmailsDomain({ env, saToken, body, workbookId, nonce, forceAllowShrink, fetcher }) {
  const parsedRows = parseIntegratedEmailRows({ rows: body.rows });
  const [supplierDocs, facilityDocs, queueDoc] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.FACILITIES, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => []),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, fetcher).catch(() => null)
  ]);

  const byCode = new Map();
  for (const d of (Array.isArray(supplierDocs) ? supplierDocs : [])) {
    const code = cleanOpsDocId(d.id || d.data?.supplierCode || '', 40).toUpperCase();
    if (code) byCode.set(code, { supplierCode: code, ...(d.data || {}) });
  }
  const facilityOwnerById = new Map();
  for (const fd of (Array.isArray(facilityDocs) ? facilityDocs : [])) {
    const fid = cleanOpsDocId(fd.id || fd.data?.facilityId || '', 96);
    const owner = cleanOpsDocId(fd.data?.supplierCode || '', 40).toUpperCase();
    if (fid && owner) facilityOwnerById.set(fid, owner);
  }
  for (const sup of byCode.values()) {
    if (sup.isAliasRedirect === true) continue;
    const fid = cleanOpsDocId(sup.facilityId || '', 96);
    if (fid && !facilityOwnerById.has(fid)) facilityOwnerById.set(fid, sup.supplierCode);
  }

  const matched = [];
  const ambiguousEntries = [];
  const warnings = [];
  const nowIso = new Date().toISOString();

  for (const row of parsedRows) {
    if (!row.inputCode) {
      ambiguousEntries.push({
        entryId: cleanOpsDocId(`amb_br_mail_nocode_${row.facilityId || 'nofid'}_${row.rowNumber}`, 96),
        supplierCode: '',
        facilityId: row.facilityId,
        facilityName: row.supplierName || `Row #${row.rowNumber}`,
        reason: 'MISSING_SUPPLIER_CODE',
        source: 'ops_sheet_bridge',
        status: 'pending',
        createdAt: nowIso
      });
      continue;
    }

    let doc = byCode.get(row.inputCode);
    if (doc?.isAliasRedirect === true && doc.supersededByCode) {
      doc = byCode.get(cleanOpsDocId(doc.supersededByCode, 40).toUpperCase());
    }
    if (!doc || doc.isAliasRedirect === true) {
      ambiguousEntries.push({
        entryId: cleanOpsDocId(`amb_br_mail_${row.inputCode}_${row.rowNumber}`, 96),
        supplierCode: row.inputCode,
        facilityId: row.facilityId,
        facilityName: row.supplierName || row.inputCode,
        reason: 'UNKNOWN_SUPPLIER_CODE_NO_AUTOCREATE',
        source: 'ops_sheet_bridge',
        status: 'pending',
        createdAt: nowIso
      });
      continue;
    }

    const canonicalCode = doc.supplierCode;
    const existingFacId = cleanOpsDocId(doc.facilityId || '', 96);
    const rowFacId = row.facilityId;
    const isHotel = String(doc.serviceType || 'hotel').toLowerCase() === 'hotel';

    if (rowFacId) {
      const owner = facilityOwnerById.get(rowFacId);
      if ((existingFacId && existingFacId !== rowFacId) || (owner && owner !== canonicalCode)) {
        ambiguousEntries.push({
          entryId: cleanOpsDocId(`amb_br_mail_${canonicalCode}_${rowFacId}`, 96),
          supplierCode: canonicalCode,
          facilityId: rowFacId,
          expectedFacilityId: existingFacId,
          facilityName: doc.name || row.supplierName || canonicalCode,
          reason: 'FACILITY_ID_MISMATCH',
          source: 'ops_sheet_bridge',
          status: 'pending',
          createdAt: nowIso
        });
        continue;
      }
    } else if (existingFacId || isHotel) {
      ambiguousEntries.push({
        entryId: cleanOpsDocId(`amb_br_mail_${canonicalCode}_nofid`, 96),
        supplierCode: canonicalCode,
        facilityId: '',
        expectedFacilityId: existingFacId,
        facilityName: doc.name || row.supplierName || canonicalCode,
        reason: 'MISSING_FACILITY_ID_CROSSCHECK',
        source: 'ops_sheet_bridge',
        status: 'pending',
        createdAt: nowIso
      });
      continue;
    }

    const validTo = normalizeEmail(row.rawTo);
    if (row.rawTo && !validTo) {
      warnings.push({ rowNumber: row.rowNumber, supplierCode: canonicalCode, code: 'INVALID_TO_EMAIL', value: row.rawTo });
    }
    const { ccList, warnings: ccWarns } = normalizeSupplierCcList(row.rawCc, validTo);
    for (const w of ccWarns) warnings.push({ rowNumber: row.rowNumber, supplierCode: canonicalCode, ...w });

    const wantsVerified = isVerifiedStatusText(row.emailVerifiedStatus);
    const emailVerified = Boolean(wantsVerified && validTo);
    const emailVerifiedStatus = emailVerified
      ? 'Đã xác minh'
      : (row.emailVerifiedStatus && !wantsVerified ? row.emailVerifiedStatus : (validTo ? 'Chờ xác minh' : 'Chưa có email'));

    matched.push({
      supplierCode: canonicalCode,
      facilityId: rowFacId || existingFacId,
      ttksId: row.ttksId || doc.ttksId || '',
      bookingEmail: validTo,
      bookingCcEmails: ccList,
      emailVerified,
      emailVerifiedStatus,
      emailStatus: emailVerifiedStatus
    });
  }

  const wipeCheck = await checkZeroWipeGuard({
    env,
    saToken,
    domain: 'supplier_emails',
    incomingValidCount: matched.length,
    forceAllowShrink,
    fetcher
  });
  if (wipeCheck.blocked) {
    return { status: 409, payload: { ok: false, error: 'ABORT_SUSPECTED_WIPE', domain: 'supplier_emails', ...wipeCheck } };
  }

  const chunkLimit = Math.min(175, BRIDGE_CHUNK_SIZE);
  let writtenCount = 0;
  for (let i = 0; i < matched.length; i += chunkLimit) {
    const chunk = matched.slice(i, i + chunkLimit);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const item of chunk) {
        tx.set(OPS_COLLECTIONS.SUPPLIERS, item.supplierCode, {
          bookingEmail: item.bookingEmail,
          bookingCcEmails: item.bookingCcEmails,
          emailVerified: item.emailVerified,
          emailVerifiedStatus: item.emailVerifiedStatus,
          emailStatus: item.emailStatus,
          ttksId: item.ttksId,
          facilityId: item.facilityId,
          emailImportSource: 'ops_sheet_bridge',
          updatedBy: `bridge:${workbookId}`,
          updatedAt: nowIso
        }, {
          updateMask: [
            'bookingEmail',
            'bookingCcEmails',
            'emailVerified',
            'emailVerifiedStatus',
            'emailStatus',
            'ttksId',
            'facilityId',
            'emailImportSource',
            'updatedBy',
            'updatedAt'
          ]
        });
      }
    }, { fetcher });
    writtenCount += chunk.length;
  }

  if (ambiguousEntries.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const qName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID);
      const snap = await tx.batchGet([qName]);
      const prev = Array.isArray(snap.get(qName)?.data?.entries)
        ? snap.get(qName).data.entries.slice()
        : (Array.isArray(queueDoc?.data?.entries) ? queueDoc.data.entries.slice() : []);
      const seen = new Set(prev.map((e) => e?.entryId).filter(Boolean));
      let added = 0;
      for (const a of ambiguousEntries) {
        if (seen.has(a.entryId)) continue;
        seen.add(a.entryId);
        prev.push(a);
        added += 1;
      }
      if (added > 0) {
        tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, { entries: prev, updatedAt: nowIso });
      }
    }, { fetcher });
  }

  await saveBridgeCursorAndAudit({
    env,
    saToken,
    cursorId: wipeCheck.cursorId,
    domain: 'supplier_emails',
    workbookId,
    validCount: matched.length,
    nonce,
    detail: { writtenCount, ambiguousCount: ambiguousEntries.length, warningCount: warnings.length },
    dataEnv: 'shared',
    fetcher
  });

  return {
    status: 200,
    payload: {
      ok: true,
      domain: 'supplier_emails',
      workbookId,
      writtenCount,
      ambiguousCount: ambiguousEntries.length,
      warningCount: warnings.length,
      warnings: warnings.slice(0, 200),
      previousRowCount: wipeCheck.previousRowCount
    }
  };
}

function parseCommitSheetInt(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : null;
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—' || s === '–' || s.toLowerCase() === 'n/a') return null;
  let cleaned = s.replace(/[^\d.,-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === ',') return null;
  if (/^-?\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '');
  } else if (/^-?\d{1,3}(,\d{3})+$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, '');
  } else {
    cleaned = cleaned.replace(/,/g, '');
  }
  return parseNullableCommitNumber(cleaned);
}

function parseNullableCommitDecimal(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—' || s === '–' || s.toLowerCase() === 'n/a') return null;
  let cleaned = s.replace(/[^\d.,-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === ',') return null;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d+,\d+$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.');
  } else {
    cleaned = cleaned.replace(/,/g, '');
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function normalizeCommit2027SnapshotPayload(body, rows, workbookId, nowIso) {
  const commitSnapIn = body?.meta?.commitSnapshot && typeof body.meta.commitSnapshot === 'object'
    ? body.meta.commitSnapshot
    : {};
  const rawSummary = Array.isArray(commitSnapIn.summaryRows) && commitSnapIn.summaryRows.length > 0
    ? commitSnapIn.summaryRows
    : (Array.isArray(rows) ? rows : []);

  const summaryRows = [];
  const seenSp = new Set();
  for (const r of rawSummary) {
    if (!r || typeof r !== 'object') continue;
    const productCode = sanitizeOpsText(r.productCode || r.maSp || '', 64).toUpperCase();
    const hotelName = sanitizeOpsText(r.hotelName || r.supplierName || r.name || productCode, 160);
    if (!productCode || productCode === 'MÃ SP' || productCode === 'MA SP') continue;
    if (seenSp.has(productCode)) continue;
    seenSp.add(productCode);

    const rawCommit = parseCommitSheetInt(r.commitAmount);
    const soldAmount = parseCommitSheetInt(r.soldAmount);
    const remainingAmount = parseCommitSheetInt(r.remainingAmount);
    const contractStatus = sanitizeOpsText(r.contractStatus || '', 80);
    const sourceLabel = sanitizeOpsText(r.sourceLabel || '', 80);
    const note = sanitizeOpsText(r.note || '', 300);
    const unit = normalizeCommit2027Unit(r.unit || '') || 'Đêm';
    const category = normalizeCommit2027Category(
      r.category || r.fundCategory || '',
      rawCommit,
      `${note} ${sourceLabel} ${unit}`,
      contractStatus
    );
    const isTopAcc = category === 'top_acc';
    const canonicalCodeRaw = cleanOpsDocId(r.supplierCode || '', 40).toUpperCase();
    const canonicalSupplierCode = isValidSupplierCodeV684(canonicalCodeRaw) ? canonicalCodeRaw : '';

    summaryRows.push({
      productCode,
      hotelName,
      supplierName: hotelName,
      tourkitCode: sanitizeOpsText(r.tourkitCode || '', 64).toUpperCase(),
      canonicalSupplierCode,
      category,
      unit,
      commitAmount: isTopAcc ? null : rawCommit,
      soldAmount,
      remainingAmount: isTopAcc ? null : remainingAmount,
      contractStatus,
      sourceLabel,
      note
    });
  }

  const rawMonthly = Array.isArray(commitSnapIn.monthlyRows)
    ? commitSnapIn.monthlyRows
    : (Array.isArray(commitSnapIn.monthly) ? commitSnapIn.monthly : []);
  const monthlyRows = [];
  for (const m of rawMonthly) {
    if (!m || typeof m !== 'object') continue;
    const productCode = sanitizeOpsText(m.productCode || m.maSp || '', 64).toUpperCase();
    if (!productCode || productCode === 'MÃ SP' || productCode === 'MA SP') continue;
    const monthsIn = m.monthsByStayDate && typeof m.monthsByStayDate === 'object' ? m.monthsByStayDate : {};
    const monthsByStayDate = {};
    for (let idx = 1; idx <= 12; idx++) {
      const k = `T${idx}`;
      monthsByStayDate[k] = parseCommitSheetInt(monthsIn[k]);
    }
    monthlyRows.push({
      productCode,
      hotelName: sanitizeOpsText(m.hotelName || m.supplierName || productCode, 160),
      soldYear: parseCommitSheetInt(m.soldYear),
      unit: normalizeCommit2027Unit(m.unit || '') || 'Đêm',
      monthsByStayDate
    });
  }

  const rawMilestones = Array.isArray(commitSnapIn.milestones) ? commitSnapIn.milestones : [];
  const milestones = [];
  for (const ms of rawMilestones) {
    if (!ms || typeof ms !== 'object') continue;
    const hotelName = sanitizeOpsText(ms.hotelName || ms.supplierName || '', 160);
    if (!hotelName) continue;
    milestones.push({
      hotelName,
      period: sanitizeOpsText(ms.period || '', 80),
      baseTargetMillion: parseNullableCommitDecimal(ms.baseTargetMillion),
      carryShortfallMillion: parseNullableCommitDecimal(ms.carryShortfallMillion),
      effectiveTargetMillion: parseNullableCommitDecimal(ms.effectiveTargetMillion),
      soldMillion: parseNullableCommitDecimal(ms.soldMillion),
      projectedGapMillion: parseNullableCommitDecimal(ms.projectedGapMillion),
      hotelReconciledVnd: parseCommitSheetInt(ms.hotelReconciledVnd),
      postReconcileGapMillion: parseNullableCommitDecimal(ms.postReconcileGapMillion)
    });
  }

  return {
    snapshotId: 'commit_2027_snapshot',
    sourceSheetId: sanitizeOpsText(commitSnapIn.sourceSheetId || workbookId || COMMIT_2027_SHEET_ID, 128),
    source: 'ops_sheet_bridge',
    syncedAt: nowIso,
    lastSyncedAt: nowIso,
    summaryRows,
    monthlyRows,
    milestones,
    summaryCount: summaryRows.length,
    monthlyCount: monthlyRows.length,
    milestoneCount: milestones.length,
    updatedAt: nowIso
  };
}

async function processSupplierFundsDomain({ env, saToken, body, workbookId, nonce, forceAllowShrink, fetcher }) {
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const hasCommitSnapshotMeta = Boolean(body?.meta?.commitSnapshot && typeof body.meta.commitSnapshot === 'object');
  const isCommit2027Source = Boolean(hasCommitSnapshotMeta || workbookId === COMMIT_2027_SHEET_ID);
  const nowIso = new Date().toISOString();

  if (isCommit2027Source) {
    const [supplierDocs, mappingsDoc, prevSnapshotDoc] = await Promise.all([
      fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher),
      fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'commit_2027_mappings', fetcher).catch(() => null),
      fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'commit_2027_snapshot', fetcher).catch(() => null)
    ]);

    const snapshot = normalizeCommit2027SnapshotPayload(body, rows, workbookId, nowIso);
    const prevSummaryCount = Array.isArray(prevSnapshotDoc?.data?.summaryRows)
      ? prevSnapshotDoc.data.summaryRows.length
      : 0;

    // Zero-Wipe guard: NEVER overwrite existing snapshot when incoming source is empty or drops > 50%
    if (snapshot.summaryRows.length === 0) {
      if (prevSummaryCount > 0 && !forceAllowShrink) {
        return {
          status: 409,
          payload: {
            ok: false,
            error: 'ABORT_SUSPECTED_WIPE',
            domain: 'supplier_funds',
            previousRowCount: prevSummaryCount,
            incomingValidCount: 0,
            dropPct: 100
          }
        };
      }
      return {
        status: 200,
        payload: {
          ok: true,
          domain: 'supplier_funds',
          workbookId,
          snapshotSaved: false,
          reason: 'EMPTY_SOURCE_PRESERVED_EXISTING',
          summaryCount: 0,
          monthlyCount: 0,
          milestoneCount: 0,
          writtenCount: 0,
          previousRowCount: prevSummaryCount
        }
      };
    }

    const wipeCheck = await checkZeroWipeGuard({
      env,
      saToken,
      domain: 'supplier_funds',
      incomingValidCount: snapshot.summaryRows.length,
      forceAllowShrink,
      fetcher
    });
    if (wipeCheck.blocked) {
      return { status: 409, payload: { ok: false, error: 'ABORT_SUSPECTED_WIPE', domain: 'supplier_funds', ...wipeCheck } };
    }

    const byCode = new Map();
    const byFacId = new Map();
    for (const d of (Array.isArray(supplierDocs) ? supplierDocs : [])) {
      if (d.data?.isAliasRedirect === true) continue;
      const code = cleanOpsDocId(d.id || d.data?.supplierCode || '', 40).toUpperCase();
      const fid = cleanOpsDocId(d.data?.facilityId || '', 96);
      if (code) byCode.set(code, { supplierCode: code, ...(d.data || {}) });
      if (fid && code) byFacId.set(fid, code);
    }

    const rawMappings = mappingsDoc?.data?.mappings && typeof mappingsDoc.data.mappings === 'object'
      ? mappingsDoc.data.mappings
      : (mappingsDoc?.data?.byProductCode && typeof mappingsDoc.data.byProductCode === 'object' ? mappingsDoc.data.byProductCode : {});

    // STRICT matching ONLY by explicit ops_system_config/commit_2027_mappings OR canonical Scheme C supplierCode.
    // NEVER auto-match by supplier name or Tourkit code!
    const matchedSuppliers = new Map();
    let unmappedCount = 0;
    for (const item of snapshot.summaryRows) {
      let sup = null;
      const exp = rawMappings[item.productCode] || null;
      if (exp && typeof exp === 'object') {
        const mappedCode = cleanOpsDocId(exp.supplierCode || '', 40).toUpperCase();
        const mappedFac = cleanOpsDocId(exp.facilityId || '', 96);
        if (mappedCode && byCode.has(mappedCode)) {
          sup = byCode.get(mappedCode);
        } else if (mappedFac && byFacId.has(mappedFac)) {
          sup = byCode.get(byFacId.get(mappedFac)) || null;
        }
      }
      if (!sup && item.canonicalSupplierCode && isValidSupplierCodeV684(item.canonicalSupplierCode) && byCode.has(item.canonicalSupplierCode)) {
        sup = byCode.get(item.canonicalSupplierCode);
      }

      if (sup) {
        matchedSuppliers.set(sup.supplierCode, sup);
      } else {
        unmappedCount += 1;
      }
    }

    // 1. Save full 3-tab Commit 2027 snapshot intact (preserving Đêm / Voucher / VND & Top ACC null commitAmount)
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'commit_2027_snapshot', snapshot);
    }, { fetcher });

    // 2. Update hasCommitVoucher: true ONLY on explicitly matched / canonical suppliers, preserving quy_om untouched!
    const matchedList = Array.from(matchedSuppliers.values());
    const chunkLimit = Math.min(175, BRIDGE_CHUNK_SIZE);
    let writtenCount = 0;
    for (let i = 0; i < matchedList.length; i += chunkLimit) {
      const chunk = matchedList.slice(i, i + chunkLimit);
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const sup of chunk) {
          const existingHasQuyOm = Boolean(
            sup.hasQuyOm === true
            || sup.allotmentEnabled === true
            || (Array.isArray(sup.fundGroups) && sup.fundGroups.includes('quy_om'))
          );
          const nextFundGroups = existingHasQuyOm ? ['commit_voucher', 'quy_om'] : ['commit_voucher'];
          tx.set(OPS_COLLECTIONS.SUPPLIERS, sup.supplierCode, {
            fundGroups: nextFundGroups,
            hasCommitVoucher: true,
            fundSyncUpdatedAt: nowIso,
            updatedAt: nowIso
          }, {
            updateMask: ['fundGroups', 'hasCommitVoucher', 'fundSyncUpdatedAt', 'updatedAt']
          });
        }
      }, { fetcher });
      writtenCount += chunk.length;
    }

    await saveBridgeCursorAndAudit({
      env,
      saToken,
      cursorId: wipeCheck.cursorId,
      domain: 'supplier_funds',
      workbookId,
      validCount: snapshot.summaryRows.length,
      nonce,
      detail: {
        mode: 'commit_2027_snapshot',
        summaryCount: snapshot.summaryRows.length,
        monthlyCount: snapshot.monthlyRows.length,
        milestoneCount: snapshot.milestones.length,
        mappedCount: matchedList.length,
        unmappedCount,
        writtenCount
      },
      dataEnv: 'shared',
      fetcher
    });

    return {
      status: 200,
      payload: {
        ok: true,
        domain: 'supplier_funds',
        workbookId,
        snapshotSaved: true,
        summaryCount: snapshot.summaryRows.length,
        monthlyCount: snapshot.monthlyRows.length,
        milestoneCount: snapshot.milestones.length,
        mappedCount: matchedList.length,
        unmappedCount,
        writtenCount,
        previousRowCount: wipeCheck.previousRowCount
      }
    };
  }

  const supplierDocs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.SUPPLIERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher);
  const byCode = new Map();
  const byFacId = new Map();
  for (const d of (Array.isArray(supplierDocs) ? supplierDocs : [])) {
    if (d.data?.isAliasRedirect === true) continue;
    const code = cleanOpsDocId(d.id || d.data?.supplierCode || '', 40).toUpperCase();
    const fid = cleanOpsDocId(d.data?.facilityId || '', 96);
    if (code) byCode.set(code, { supplierCode: code, ...(d.data || {}) });
    if (fid && code) byFacId.set(fid, code);
  }

  const groupedByCode = new Map();
  const ambiguous = [];

  rows.forEach((r, idx) => {
    const code = cleanOpsDocId(r?.supplierCode ?? r?.code ?? r?.maNcc ?? '', 40).toUpperCase();
    const fid = cleanOpsDocId(r?.facilityId ?? r?.hotelId ?? r?.idCoSo ?? '', 96);
    const groups = normalizeFundGroupFilter(r?.fundGroups ?? r?.fundGroup ?? []);
    if (r?.hasCommitVoucher === true && !groups.includes('commit_voucher')) groups.push('commit_voucher');
    if ((r?.hasQuyOm === true || r?.allotmentEnabled === true) && !groups.includes('quy_om')) groups.push('quy_om');

    const sup = code ? byCode.get(code) : (fid && byFacId.has(fid) ? byCode.get(byFacId.get(fid)) : null);
    if (!sup) {
      ambiguous.push({
        entryId: cleanOpsDocId(`amb_fund_${code || 'nocode'}_${fid || 'nofid'}_${idx + 1}`, 96),
        supplierCode: code,
        facilityId: fid,
        facilityName: sanitizeOpsText(r?.supplierName || r?.name || `Fund Row #${idx + 1}`, 140),
        reason: 'FUND_SUPPLIER_NOT_MATCHED',
        source: 'ops_sheet_bridge_funds',
        status: 'pending',
        createdAt: nowIso
      });
      return;
    }
    if (fid && sup.facilityId && sup.facilityId !== fid) {
      ambiguous.push({
        entryId: cleanOpsDocId(`amb_fund_mismatch_${sup.supplierCode}_${fid}`, 96),
        supplierCode: sup.supplierCode,
        facilityId: fid,
        expectedFacilityId: sup.facilityId,
        facilityName: sup.name || sup.supplierCode,
        reason: 'FACILITY_ID_MISMATCH',
        source: 'ops_sheet_bridge_funds',
        status: 'pending',
        createdAt: nowIso
      });
      return;
    }

    const prevSet = groupedByCode.get(sup.supplierCode) || new Set();
    for (const g of groups) prevSet.add(g);
    groupedByCode.set(sup.supplierCode, prevSet);
  });

  const validUpdates = Array.from(groupedByCode.entries()).map(([supplierCode, set]) => ({
    supplierCode,
    fundGroups: ['commit_voucher', 'quy_om'].filter((g) => set.has(g))
  }));

  const wipeCheck = await checkZeroWipeGuard({
    env,
    saToken,
    domain: 'supplier_funds',
    incomingValidCount: validUpdates.length,
    forceAllowShrink,
    fetcher
  });
  if (wipeCheck.blocked) {
    return { status: 409, payload: { ok: false, error: 'ABORT_SUSPECTED_WIPE', domain: 'supplier_funds', ...wipeCheck } };
  }

  const chunkLimit = Math.min(175, BRIDGE_CHUNK_SIZE);
  let writtenCount = 0;
  for (let i = 0; i < validUpdates.length; i += chunkLimit) {
    const chunk = validUpdates.slice(i, i + chunkLimit);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const item of chunk) {
        const hasCommitVoucher = item.fundGroups.includes('commit_voucher');
        const hasQuyOm = item.fundGroups.includes('quy_om');
        tx.set(OPS_COLLECTIONS.SUPPLIERS, item.supplierCode, {
          fundGroups: item.fundGroups,
          hasCommitVoucher,
          hasQuyOm,
          allotmentEnabled: hasQuyOm,
          fundSyncUpdatedAt: nowIso,
          updatedAt: nowIso
        }, {
          updateMask: ['fundGroups', 'hasCommitVoucher', 'hasQuyOm', 'allotmentEnabled', 'fundSyncUpdatedAt', 'updatedAt']
        });
      }
    }, { fetcher });
    writtenCount += chunk.length;
  }

  if (ambiguous.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const qName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID);
      const snap = await tx.batchGet([qName]);
      const prev = Array.isArray(snap.get(qName)?.data?.entries) ? snap.get(qName).data.entries.slice() : [];
      const seen = new Set(prev.map((e) => e?.entryId).filter(Boolean));
      let added = 0;
      for (const a of ambiguous) {
        if (seen.has(a.entryId)) continue;
        seen.add(a.entryId);
        prev.push(a);
        added += 1;
      }
      if (added > 0) {
        tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, AMBIGUOUS_QUEUE_DOC_ID, { entries: prev, updatedAt: nowIso });
      }
    }, { fetcher });
  }

  await saveBridgeCursorAndAudit({
    env,
    saToken,
    cursorId: wipeCheck.cursorId,
    domain: 'supplier_funds',
    workbookId,
    validCount: validUpdates.length,
    nonce,
    detail: { writtenCount, ambiguousCount: ambiguous.length },
    dataEnv: 'shared',
    fetcher
  });

  return {
    status: 200,
    payload: {
      ok: true,
      domain: 'supplier_funds',
      workbookId,
      writtenCount,
      ambiguousCount: ambiguous.length,
      previousRowCount: wipeCheck.previousRowCount
    }
  };
}

function extractExistingKpiTargetsList(docData) {
  const raw = docData?.targets;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    return Object.entries(raw).map(([sid, val]) => {
      if (val && typeof val === 'object') {
        return { staffId: String(val.staffId ?? sid).trim().toUpperCase(), ...val };
      }
      return { staffId: String(sid).trim().toUpperCase(), kpiTargetVnd: val, targetProfitVnd: val };
    });
  }
  return [];
}

async function processKpiTargetsDomain({ env, saToken, body, workbookId, nonce, dataEnv, fetcher }) {
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const nowIso = new Date().toISOString();

  // Preserve leading zeros in staffId (e.g. '003', '012', 'NV003') and unify alias keys
  const incomingMetaByKey = new Map();
  const candidateMonthsSet = new Set();
  const normalizedInputRows = rows.map((raw) => {
    if (Array.isArray(raw)) {
      const obj = {
        ym: String(raw[0] ?? '').trim(),
        staffId: String(raw[1] ?? '').trim(),
        branchCode: String(raw[2] ?? '').trim(),
        kpiTargetVnd: raw[3]
      };
      const probe = normalizeKpiTargetRow(obj);
      if (probe.ok) candidateMonthsSet.add(probe.ym);
      return obj;
    }
    if (!raw || typeof raw !== 'object') return {};
    const rawYm = String(raw.ym ?? raw.period ?? raw.month ?? raw.thang ?? '').trim();
    const ymMatch = /^(\d{4})[-/]?(\d{2})$/.exec(rawYm);
    const ym = ymMatch ? `${ymMatch[1]}-${ymMatch[2]}` : rawYm;
    const staffId = String(raw.staffId ?? raw.staffCode ?? raw.maNhanVien ?? raw.maNv ?? '').trim();
    const mapped = {
      ...raw,
      ym,
      staffId,
      branchCode: raw.branchCode ?? raw.branch ?? raw.office ?? '',
      kpiTargetVnd: raw.kpiTargetVnd,
      targetProfitVnd: raw.targetProfitVnd ?? raw.profitTarget,
      targetProfit: raw.targetProfit,
      targetRevenue: raw.targetRevenue ?? raw.revenueTarget
    };
    const probe = normalizeKpiTargetRow(mapped);
    if (probe.ok) {
      candidateMonthsSet.add(probe.ym);
      const rawOrders = raw.targetOrdersCount ?? raw.targetOrders ?? raw.ordersTarget;
      const hasOrders = rawOrders !== undefined && rawOrders !== null && String(rawOrders).trim() !== '';
      incomingMetaByKey.set(`${probe.ym}__${probe.staffId}`, {
        staffName: sanitizeOpsText(raw.staffName || raw.name || '', 80),
        staffEmail: normalizeEmail(raw.staffEmail || raw.email || ''),
        targetOrdersCount: hasOrders ? Math.max(0, Math.round(Number(rawOrders) || 0)) : null,
        note: sanitizeOpsText(raw.note || '', 200)
      });
    }
    return mapped;
  });

  const candidateMonths = Array.from(candidateMonthsSet).sort();
  const existingDocsByYm = {};
  const existingRawDocsByYm = {};
  const existingTargetsMetaByYm = {};

  if (candidateMonths.length > 0) {
    const docNames = candidateMonths.map((ym) =>
      fsDocName(env, OPS_COLLECTIONS.KPI_TARGETS, cleanOpsDocId(`${dataEnv}_${ym}`, 48))
    );
    const snapMap = await fsBatchGetDocs(env, saToken, docNames, null, fetcher);
    for (const ym of candidateMonths) {
      const docId = cleanOpsDocId(`${dataEnv}_${ym}`, 48);
      const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.KPI_TARGETS, docId));
      const data = snap?.exists && snap.data ? snap.data : {};
      existingRawDocsByYm[ym] = data;
      const arr = extractExistingKpiTargetsList(data);
      existingDocsByYm[ym] = { ...data, ym, targets: arr };
      const metaMap = {};
      for (const item of arr) {
        const sid = String(item?.staffId || '').trim().toUpperCase();
        if (sid) metaMap[sid] = item;
      }
      existingTargetsMetaByYm[ym] = metaMap;
    }
  }

  // Zero-Wipe merge: duplicate keys, empty, negative or malformed rows NEVER overwrite existing valid KPI targets
  const merged = mergeKpiRowsPreservingValid(normalizedInputRows, existingDocsByYm);

  const cursorId = 'bridge_cursor_kpi_targets';
  const cursorDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, cursorId, fetcher).catch(() => null);
  const previousRowCount = Math.max(
    0,
    Math.floor(Number(cursorDoc?.data?.previousRowCount ?? cursorDoc?.data?.lastValidRowCount ?? 0) || 0)
  );

  const chunkLimit = Math.min(175, BRIDGE_CHUNK_SIZE);
  let writtenMonthsCount = 0;
  for (let i = 0; i < merged.syncedMonths.length; i += chunkLimit) {
    const monthChunk = merged.syncedMonths.slice(i, i + chunkLimit);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const ym of monthChunk) {
        const docId = cleanOpsDocId(`${dataEnv}_${ym}`, 48);
        const prevDoc = existingRawDocsByYm[ym] || {};
        const prevMeta = existingTargetsMetaByYm[ym] || {};
        const nextArr = Array.isArray(merged.nextDocsByYm[ym]?.targets) ? merged.nextDocsByYm[ym].targets : [];
        const targetsMap = {};
        for (const t of nextArr) {
          const prevRec = prevMeta[t.staffId] || {};
          const inMeta = incomingMetaByKey.get(`${ym}__${t.staffId}`) || {};
          targetsMap[t.staffId] = {
            ym,
            staffId: t.staffId,
            staffName: inMeta.staffName || prevRec.staffName || '',
            staffEmail: inMeta.staffEmail || prevRec.staffEmail || '',
            branchCode: t.branchCode || prevRec.branchCode || '',
            branch: t.branch || prevRec.branch || t.branchCode || '',
            kpiTargetVnd: t.kpiTargetVnd,
            targetProfitVnd: t.targetProfitVnd,
            targetOrdersCount: inMeta.targetOrdersCount !== null && inMeta.targetOrdersCount !== undefined
              ? inMeta.targetOrdersCount
              : (prevRec.targetOrdersCount ?? null),
            note: inMeta.note ? inMeta.note : (prevRec.note || ''),
            updatedAt: nowIso
          };
        }
        tx.set(OPS_COLLECTIONS.KPI_TARGETS, docId, {
          ...prevDoc,
          docId,
          dataEnv,
          ym,
          targets: targetsMap,
          targetCount: Object.keys(targetsMap).length,
          sourceWorkbookId: workbookId,
          source: 'ops_sheet_bridge',
          updatedBy: `bridge:${workbookId}`,
          updatedAt: nowIso
        });
      }
    }, { fetcher });
    writtenMonthsCount += monthChunk.length;
  }

  await saveBridgeCursorAndAudit({
    env,
    saToken,
    cursorId,
    domain: 'kpi_targets',
    workbookId,
    validCount: Math.max(previousRowCount, merged.totalValidRows),
    nonce,
    detail: {
      writtenMonthsCount,
      syncedMonths: merged.syncedMonths,
      totalValidRows: merged.totalValidRows,
      rejectedCount: merged.rejectedRows.length
    },
    dataEnv,
    fetcher
  });

  return {
    status: 200,
    payload: {
      ok: true,
      domain: 'kpi_targets',
      workbookId,
      dataEnv,
      writtenCount: writtenMonthsCount,
      totalValidRows: merged.totalValidRows,
      syncedMonths: merged.syncedMonths,
      rejectedCount: merged.rejectedRows.length,
      rejectedRows: merged.rejectedRows.slice(0, 200),
      previousRowCount
    }
  };
}

async function processReconcileImportDomain({ env, saToken, body, workbookId, nonce, forceAllowShrink, dataEnv, fetcher }) {
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const nowIso = new Date().toISOString();
  const occurrenceCounters = new Map();
  const validTxs = [];
  const reviewItems = [];
  const ledgerItems = [];

  rows.forEach((r, idx) => {
    const amount = Math.max(0, Math.round(Number(r?.amount ?? 0) || 0));
    const txDate = String(r?.txDate || r?.date || '').slice(0, 10);
    if (!amount || !/^\d{4}-\d{2}-\d{2}$/.test(txDate)) return;
    const direction = String(r?.direction || 'IN').trim().toUpperCase() === 'OUT' ? 'OUT' : 'IN';
    const orderCode = cleanOpsDocId(r?.orderCode || '', 40).toUpperCase();
    const sourceType = sanitizeOpsText(r?.sourceType || body?.meta?.sourceType || 'reconcile_sheet', 40).toLowerCase();
    const statusColumnLabel = sanitizeOpsText(r?.statusColumnLabel || r?.tinhTrang || r?.fundStatus || '', 120);

    const occBase = `${sourceType}:${txDate}:${direction}:${amount}:${orderCode || 'NONE'}`;
    const occIdx = occurrenceCounters.get(occBase) || 0;
    occurrenceCounters.set(occBase, occIdx + 1);

    const fps = buildCanonicalTxFingerprints({
      bankTxRef: r?.bankTxRef || r?.txRef || '',
      sourceType,
      txDate,
      direction,
      amount,
      orderCode
    }, occIdx);

    const rawId = cleanOpsDocId(r?.txId || r?.canonicalCode || `${dataEnv}_${fps.tier1RefKey || fps.tier2BatchKey}`, 96);
    const hasAmbiguousOrder = Boolean(r?.ambiguousOrderCode === true || (!orderCode && !statusColumnLabel));
    if (hasAmbiguousOrder) {
      reviewItems.push({
        reviewId: cleanOpsDocId(`rev_${dataEnv}_${rawId}_${idx + 1}`, 96),
        dataEnv,
        sourceType,
        sourceWorkbookId: workbookId,
        txDate,
        direction,
        amount,
        orderCode,
        statusColumnLabel,
        description: sanitizeOpsText(r?.description || r?.memo || '', 300),
        fingerprints: fps,
        reason: r?.ambiguousOrderCode ? 'AMBIGUOUS_ORDER_CODE' : 'MISSING_ORDER_CODE_AND_FUND_STATUS',
        status: 'pending_review',
        createdAt: nowIso,
        updatedAt: nowIso
      });
      return;
    }

    validTxs.push({
      txId: rawId,
      dataEnv,
      sourceType,
      sourceWorkbookId: workbookId,
      txDate,
      direction,
      amount,
      orderCode,
      bankTxRef: sanitizeOpsText(r?.bankTxRef || r?.txRef || '', 80),
      accountGroup: sanitizeOpsText(r?.accountGroup || '', 40),
      statusColumnLabel,
      description: sanitizeOpsText(r?.description || r?.memo || '', 300),
      fingerprints: fps,
      allocatedAmount: 0,
      unallocatedAmount: amount,
      status: 'unallocated',
      createdAt: nowIso,
      updatedAt: nowIso
    });

    if (statusColumnLabel) {
      const delta = computeFundLedgerDelta({ direction, amount, statusColumnLabel });
      if (delta.fundKey) {
        ledgerItems.push({
          ledgerId: cleanOpsDocId(`fld_${dataEnv}_${delta.fundKey}_${rawId}`, 96),
          dataEnv,
          fundKey: delta.fundKey,
          fundLabel: delta.fundLabel,
          direction: delta.direction,
          amount: delta.amount,
          signedDelta: delta.signedDelta,
          txId: rawId,
          orderCode,
          txDate,
          sourceType,
          sourceWorkbookId: workbookId,
          createdAt: nowIso,
          updatedAt: nowIso
        });
      }
    }
  });

  const wipeCheck = await checkZeroWipeGuard({
    env,
    saToken,
    domain: 'reconcile_import',
    incomingValidCount: validTxs.length + reviewItems.length,
    forceAllowShrink,
    fetcher
  });
  if (wipeCheck.blocked) {
    return { status: 409, payload: { ok: false, error: 'ABORT_SUSPECTED_WIPE', domain: 'reconcile_import', ...wipeCheck } };
  }

  // Write in chunks strictly <= 180 writes/tx
  const ops = [
    ...validTxs.map((t) => ({ col: OPS_COLLECTIONS.BANK_TRANSACTIONS, id: t.txId, data: t })),
    ...ledgerItems.map((l) => ({ col: OPS_COLLECTIONS.FUND_LEDGERS, id: l.ledgerId, data: l })),
    ...reviewItems.map((rv) => ({ col: OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, id: rv.reviewId, data: rv }))
  ];
  const chunkLimit = Math.min(175, BRIDGE_CHUNK_SIZE);
  for (let i = 0; i < ops.length; i += chunkLimit) {
    const chunk = ops.slice(i, i + chunkLimit);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const op of chunk) {
        tx.set(op.col, op.id, op.data);
      }
    }, { fetcher });
  }

  await saveBridgeCursorAndAudit({
    env,
    saToken,
    cursorId: wipeCheck.cursorId,
    domain: 'reconcile_import',
    workbookId,
    validCount: validTxs.length + reviewItems.length,
    nonce,
    detail: { txCount: validTxs.length, ledgerCount: ledgerItems.length, reviewCount: reviewItems.length },
    dataEnv,
    fetcher
  });

  return {
    status: 200,
    payload: {
      ok: true,
      domain: 'reconcile_import',
      workbookId,
      txCount: validTxs.length,
      ledgerCount: ledgerItems.length,
      reviewCount: reviewItems.length,
      previousRowCount: wipeCheck.previousRowCount
    }
  };
}

async function processStaffRosterStagingDomain({ env, saToken, body, workbookId, nonce, forceAllowShrink, dataEnv, fetcher }) {
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const staged = [];
  for (const r of rows) {
    const fullName = sanitizeOpsText(r?.fullName || r?.name || '', 120);
    const email = normalizeEmail(r?.email || r?.workEmail || '');
    const staffId = cleanOpsDocId(r?.staffId || r?.maNv || '', 16).toUpperCase();
    if (!fullName && !email && !staffId) continue;
    staged.push({
      staffId,
      fullName,
      email,
      branchCode: formatCanonicalBranchCode(r?.branchCode || r?.branch || ''),
      role: sanitizeOpsText(r?.role || r?.staffRole || 'sales', 40).toLowerCase(),
      status: sanitizeOpsText(r?.status || 'ACTIVE', 32).toUpperCase()
    });
  }

  const wipeCheck = await checkZeroWipeGuard({
    env,
    saToken,
    domain: 'staff_roster_staging',
    incomingValidCount: staged.length,
    forceAllowShrink,
    fetcher
  });
  if (wipeCheck.blocked) {
    return { status: 409, payload: { ok: false, error: 'ABORT_SUSPECTED_WIPE', domain: 'staff_roster_staging', ...wipeCheck } };
  }

  const nowIso = new Date().toISOString();
  // Strictly stage for Admin 4-bucket approval; NEVER mutate portal_admins directly
  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'staff_roster_staging', {
      dataEnv,
      workbookId,
      rowCount: staged.length,
      rows: staged.slice(0, 400),
      requiresAdmin4BucketApproval: true,
      stagedAt: nowIso,
      updatedAt: nowIso
    });
  }, { fetcher });

  await saveBridgeCursorAndAudit({
    env,
    saToken,
    cursorId: wipeCheck.cursorId,
    domain: 'staff_roster_staging',
    workbookId,
    validCount: staged.length,
    nonce,
    detail: { stagedCount: staged.length },
    dataEnv,
    fetcher
  });

  return {
    status: 200,
    payload: {
      ok: true,
      domain: 'staff_roster_staging',
      workbookId,
      stagedCount: staged.length,
      requiresAdmin4BucketApproval: true,
      previousRowCount: wipeCheck.previousRowCount
    }
  };
}

/* ==================== MAIN POST ENTRYPOINT ==================== */

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  // 1. Fail-Closed if HMAC secret is not configured
  const secret = String(env?.TT_BRIDGE_HMAC_SECRET || '').trim();
  if (!secret) {
    return jsonResponse(
      { ok: false, error: 'MISSING_BRIDGE_HMAC_SECRET', message: 'Chưa cấu hình khóa bí mật TT_BRIDGE_HMAC_SECRET (Fail-Closed).' },
      503,
      corsHeaders
    );
  }

  // 2. Read rawBody text and enforce <= 512_000 bytes (defeats Transfer-Encoding: chunked bypass)
  let rawBody = '';
  try {
    rawBody = await request.text();
  } catch {
    return jsonResponse({ ok: false, error: 'BODY_READ_FAILED' }, 400, corsHeaders);
  }
  const actualBytes = new TextEncoder().encode(rawBody).length;
  if (actualBytes > MAX_BRIDGE_BODY_BYTES) {
    return jsonResponse(
      { ok: false, error: 'PAYLOAD_TOO_LARGE', maxBytes: MAX_BRIDGE_BODY_BYTES, actualBytes },
      413,
      corsHeaders
    );
  }

  // 3. Parse JSON body & validate headers
  let body;
  try {
    body = JSON.parse(rawBody || '{}');
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }
  if (!body || typeof body !== 'object') {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const tsRaw = String(request.headers.get('X-TT-Timestamp') || '').trim();
  const tsSec = Number(tsRaw);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!tsRaw || !Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > BRIDGE_TIMESTAMP_MAX_SKEW_SEC) {
    return jsonResponse(
      { ok: false, error: 'TIMESTAMP_EXPIRED', maxSkewSec: BRIDGE_TIMESTAMP_MAX_SKEW_SEC },
      401,
      corsHeaders
    );
  }

  const nonce = String(request.headers.get('X-TT-Nonce') || '').trim();
  if (!nonce || !NONCE_RE.test(nonce)) {
    return jsonResponse({ ok: false, error: 'INVALID_NONCE' }, 401, corsHeaders);
  }

  const hdrDomain = String(request.headers.get('X-TT-Domain') || '').trim().toLowerCase();
  const bodyDomain = String(body.domain || '').trim().toLowerCase();
  const domain = hdrDomain || bodyDomain;
  if (hdrDomain && bodyDomain && hdrDomain !== bodyDomain) {
    return jsonResponse({ ok: false, error: 'DOMAIN_HEADER_MISMATCH' }, 400, corsHeaders);
  }
  if (!domain || !BRIDGE_DOMAIN_SET.has(domain)) {
    return jsonResponse({ ok: false, error: 'UNSUPPORTED_BRIDGE_DOMAIN', domain }, 400, corsHeaders);
  }

  const hdrWorkbookId = String(request.headers.get('X-TT-Workbook-Id') || '').trim();
  const bodyWorkbookId = String(body.workbookId || '').trim();
  const workbookId = hdrWorkbookId || bodyWorkbookId;
  if (hdrWorkbookId && bodyWorkbookId && hdrWorkbookId !== bodyWorkbookId) {
    return jsonResponse({ ok: false, error: 'WORKBOOK_HEADER_MISMATCH' }, 400, corsHeaders);
  }
  if (!workbookId) {
    return jsonResponse({ ok: false, error: 'MISSING_WORKBOOK_ID' }, 400, corsHeaders);
  }

  // 4. Verify 5-component HMAC-SHA256 signature via constant-time comparison
  const providedSig = String(request.headers.get('X-TT-Signature') || '').trim();
  const sigCheck = await verifyBridgeSignature({
    timestamp: tsRaw,
    nonce,
    domain,
    workbookId,
    rawBody,
    signature: providedSig,
    secret
  });
  if (!sigCheck.ok) {
    return jsonResponse({ ok: false, error: 'INVALID_SIGNATURE' }, 401, corsHeaders);
  }

  // 5. Absolute Firewall: Block FORBIDDEN_PRICE_SHEET_ID & FORBIDDEN_PRICE_SHEET_SHA256
  if (await assertNoForbiddenSheetInBridge(workbookId, body)) {
    return jsonResponse(
      { ok: false, error: 'FORBIDDEN_PRICE_SHEET_BLOCKED', message: 'Tuyệt đối cấm đồng bộ từ/vào bảng tính BÁO GIÁ TOÀN QUỐC.' },
      403,
      corsHeaders
    );
  }

  try {
    const saToken = await getSaToken(env, fetcher);

    // 6. Anti-Replay Nonce check (KV or Firestore ops_idempotency)
    const nonceClaim = await claimBridgeNonce({ env, saToken, nonce, domain, workbookId, nowSec, fetcher });
    if (!nonceClaim.ok) {
      return jsonResponse({ ok: false, error: 'NONCE_REPLAY', message: 'Nonce đã được sử dụng (chống phát lại).' }, 409, corsHeaders);
    }

    // 7. Workbook-Domain Allowlist check (env + ops_system_config/default)
    const [rawSysDoc, sysConfig] = await Promise.all([
      fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null),
      loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }))
    ]);
    const allowlistMap = parseWorkbookAllowlist(env?.OPS_BRIDGE_WORKBOOK_ALLOWLIST, rawSysDoc?.data || null);
    const allowedForDomain = allowlistMap.get(domain);
    if (!allowedForDomain || !allowedForDomain.has(workbookId)) {
      return jsonResponse(
        { ok: false, error: 'WORKBOOK_NOT_ALLOWLISTED', domain, workbookId },
        403,
        corsHeaders
      );
    }

    // 8. Validate required header signature & rows array
    const hdrCheck = validateBridgeHeaders(domain, body.headers);
    if (!hdrCheck.ok) {
      return jsonResponse(
        { ok: false, error: 'INVALID_HEADER_SIGNATURE', domain, missingGroups: hdrCheck.missingGroups },
        400,
        corsHeaders
      );
    }
    if (!Array.isArray(body.rows)) {
      return jsonResponse({ ok: false, error: 'ROWS_ARRAY_REQUIRED' }, 400, corsHeaders);
    }

    const forceAllowShrink = body.forceAllowShrink === true || body.meta?.forceAllowShrink === true;
    const dataEnv = sysConfig?.activeDataEnv === 'live' && body.dataEnv === 'live' ? 'live' : 'pilot';

    // 9. Dispatch domain processor (includes Zero-Wipe > 50% Guard + <= 180 writes/tx)
    let result;
    if (domain === 'supplier_emails') {
      result = await processSupplierEmailsDomain({ env, saToken, body, workbookId, nonce, forceAllowShrink, fetcher });
    } else if (domain === 'supplier_funds') {
      result = await processSupplierFundsDomain({ env, saToken, body, workbookId, nonce, forceAllowShrink, fetcher });
    } else if (domain === 'kpi_targets') {
      result = await processKpiTargetsDomain({ env, saToken, body, workbookId, nonce, forceAllowShrink, dataEnv, fetcher });
    } else if (domain === 'reconcile_import') {
      result = await processReconcileImportDomain({ env, saToken, body, workbookId, nonce, forceAllowShrink, dataEnv, fetcher });
    } else {
      result = await processStaffRosterStagingDomain({ env, saToken, body, workbookId, nonce, forceAllowShrink, dataEnv, fetcher });
    }

    return jsonResponse(result.payload, result.status, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'BRIDGE_INTERNAL_ERROR', message: err?.message || 'BRIDGE_INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
